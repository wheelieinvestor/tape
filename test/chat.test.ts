import { test, expect } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  readFileSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  discover,
  chart,
  change,
  asTable,
  inspectRows,
  chartSchema,
  loadChart,
  summary,
} from "../src/chat";
import { ChartSession } from "../src/chat-session";
import { chartId } from "../src/chat";
import { appResource } from "../src/chat-output";
import { replay } from "../src/stories";

function temp() {
  return mkdtempSync(join(tmpdir(), "tape-mcp-test-"));
}
const sample = {
  title: "A and B closes",
  source: "Test data",
  x: "date",
  y: ["A", "B"],
  units: { A: "USD", B: "USD" },
  rows: [
    { date: "2026-01-01", A: 50, B: 100 },
    { date: "2026-01-02", A: 100, B: 50 },
    { date: "2026-01-03", A: 75, B: 150 },
  ],
};
test("natural follow-up removes stale title, unit, and notes and always uses the original observations", () => {
  const original = chart({ base: sample, defaults: { transform: "index" } });
  const id = crypto.randomUUID();
  expect(original.report.title).toContain("Indexed to 100");
  expect(summary(original.report).measures[0].unit).toBe("index");
  expect(inspectRows(original, { chart_id: id }).rows[2].A).toBe(150);
  const next = change(original, {
    chart_id: id,
    view: { transform: "drawdown" },
  });
  expect(summary(next.report).title).toMatch(/drawdown/i);
  expect(summary(next.report).measures[0].unit).toBe("%");
  expect(JSON.stringify([next.report.title, next.report.notes])).not.toMatch(
    /index/i,
  );
  expect(asTable(next.report).rows.map((r) => r.A)).toEqual([0, 0, -25]);
  expect(asTable(next.report).rows.map((r) => r.B)).toEqual([0, -50, 0]);
  expect(
    inspectRows(next, { chart_id: id, original: true, limit: 2 }).next,
  ).toBe(2);
  expect(
    inspectRows(next, { chart_id: id, original: true, offset: 2 }).rows[0].A,
  ).toBe(75);
  const reset = change(next, { chart_id: id, reset: true });
  expect(asTable(reset.report).units?.A).toBe("USD");
  expect(asTable(reset.report).rows[2].A).toBe(75);
  expect(discover({ source: "public", resource: "compare" })).toMatchObject({
    description: expect.stringContaining("100"),
  });
});
test("catalog retains zero-network discovery, explicit replays and credential boundaries", async () => {
  expect(discover({ query: "correlation" })).toMatchObject({
    results: expect.arrayContaining([
      expect.objectContaining({ resource: "correlate" }),
    ]),
  });
  expect(discover({ source: "fd", resource: "income" })).toMatchObject({
    resource: "financials/income-statements",
    access: "metered with key",
  });
  expect(discover({ source: "db", resource: "ohlcv-1m" })).toMatchObject({
    access: "cost estimate first",
  });
  expect(discover({ source: "public", resource: "holdings" })).toMatchObject({
    access: expect.stringContaining("private"),
  });
  for (const resource of [
    "holdings",
    "orders",
    "account",
    "tax-lots",
    "cash-flow",
  ])
    await expect(loadChart({ source: "public", resource })).rejects.toThrow(
      /explicit/,
    );
  await expect(
    loadChart({
      source: "public",
      resource: "bars",
      params: { api_key: "invalid" },
    }),
  ).rejects.toThrow();
  await expect(
    loadChart({ source: "history", question: "ipo" }),
  ).rejects.toThrow(/replay/);
  await expect(
    loadChart({
      source: "db",
      resource: "security-master",
      params: { license: "confirmed" },
    }),
  ).rejects.toThrow();
  expect(
    chartSchema.safeParse({ source: "public", resource: "quotes", run: true })
      .success,
  ).toBeFalse();
  expect(
    chartSchema.safeParse({ source: "inline", path: "/etc/passwd" }).success,
  ).toBeFalse();
  expect(
    chartSchema.safeParse({
      source: "inline",
      view: { chart: "area", moving_averages: [-1] },
    }).success,
  ).toBeFalse();
  expect(chartId.safeParse("../config").success).toBeFalse();
  const sample = chart(await loadChart({ source: "replay", resource: "ipo" }));
  expect(summary(sample.report).reconstructed).toBeTrue();
  expect(
    summary(
      change(sample, {
        chart_id: crypto.randomUUID(),
        view: { chart: "table" },
      }).report,
    ).reconstructed,
  ).toBeTrue();
});
test("nonprivate edits survive reconnection, account snapshots stay in memory, tickets work once", () => {
  const dir = temp();
  try {
    const first = new ChartSession(dir),
      second = new ChartSession(dir);
    const ordinary = first.put(chart({ base: sample }));
    expect(second.get(ordinary).report.title).toBe(sample.title);
    const before = readdirSync(join(dir, ".sessions"));
    const personal = first.put(chart({ base: sample, personal: true }));
    expect(first.get(personal).personal).toBeTrue();
    expect(readdirSync(join(dir, ".sessions"))).toEqual(before);
    expect(() => second.get(personal)).toThrow();
    const ticket = first.put(
      chart({ base: sample, quote: { source: "db", resource: "trades" } }),
    );
    expect(second.redeem(ticket).resource).toBe("trades");
    expect(() => first.redeem(ticket)).toThrow();
    expect(() => first.redeem(ordinary)).toThrow();
    expect(() => second.get("../../package")).toThrow();
    utimesSync(
      join(dir, ".sessions", ordinary + ".json"),
      new Date(0),
      new Date(0),
    );
    expect(() => first.get(ordinary)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("MCP Apps resource has no recording payload or external scripts", async () => {
  const app = await appResource();
  expect(app).toContain('id="charts">[]');
  expect(app).not.toContain(replay("ipo").question);
  expect(app).not.toMatch(/<script[^>]+src=/i);
});
test("stdio client discovers tools and runs an entire conversation without user commands or API keys", async () => {
  const dir = temp();
  const client = new Client(
    { name: "Tape test", version: "1" },
    {
      capabilities: {
        extensions: {
          "io.modelcontextprotocol/ui": {
            mimeTypes: ["text/html;profile=mcp-app"],
          },
        },
      },
    },
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--no-env-file", resolve(import.meta.dir, "../src/mcp.ts")],
    cwd: dir,
    env: { TAPE_NO_CONNECTIONS: "1", TAPE_CHAT_DIR: dir },
  });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name).sort()).toEqual([
      "tape_catalog",
      "tape_chart",
      "tape_data",
      "tape_download",
      "tape_edit",
    ]);
    const resource = (await client.listResources()).resources[0];
    expect(resource.mimeType).toBe("text/html;profile=mcp-app");
    const app = await client.readResource({ uri: resource.uri });
    expect(app.contents[0]).toHaveProperty("text");
    const c = await client.callTool({
      name: "tape_chart",
      arguments: {
        source: "inline",
        rows: sample.rows,
        view: { y: ["A", "B"], chart: "line", title: "</script><script>bad()" },
      },
    });
    if (!("content" in c)) throw Error("Unexpected multipart response.");
    expect(c.isError).toBeFalsy();
    expect(c._meta).toHaveProperty("tape");
    expect(c.content[1]).toMatchObject({
      type: "image",
      mimeType: "image/png",
    });
    const initial = c.structuredContent as Record<string, unknown>;
    const id = initial.chart_id as string;
    expect(id).toBeString();
    const files = initial.files as Record<string, string>;
    expect(readFileSync(files.png).subarray(1, 4).toString()).toBe("PNG");
    expect(readFileSync(files.html, "utf8")).not.toContain(
      "</script><script>bad()",
    );
    const edit = await client.callTool({
      name: "tape_edit",
      arguments: { chart_id: id, view: { transform: "drawdown" } },
    });
    if (!("content" in edit)) throw Error("Missing rechart.");
    const edited = edit.structuredContent as Record<string, unknown>;
    expect(edited.title).toMatch(/drawdown/i);
    const values = await client.callTool({
      name: "tape_data",
      arguments: { chart_id: edited.chart_id, fields: ["A"], offset: 2 },
    });
    if (!("content" in values)) throw Error("Missing data.");
    expect((values.structuredContent as Record<string, unknown>).rows).toEqual([
      { A: -25 },
    ]);
    const invalid = await client.callTool({
      name: "tape_download",
      arguments: { quote_id: id, max_cost_usd: 0 },
    });
    expect(invalid).toMatchObject({ isError: true });
  } finally {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 15000);

test("chart revisions can leave a correlation matrix without carrying the previous measure", () => {
  const id = crypto.randomUUID();
  const base = chart({ base: sample, defaults: { transform: "index" } });
  const matrix = change(base, { chart_id: id, view: { correlation: true } });
  expect(matrix.report.figure?.view).toBe("heatmap");
  expect(matrix.report.title).toMatch(/return correlations/i);
  const follow = change(matrix, {
    chart_id: id,
    view: { transform: "drawdown" },
  });
  expect(follow.report.figure?.view).toBe("line");
  expect(asTable(follow.report).rows[2].A).toBe(-25);
});
test("a sensitive inline chart and its edits stay private", async () => {
  const data = await loadChart({
    source: "inline",
    personal: true,
    rows: sample.rows,
  });
  const next = change(chart(data), {
    chart_id: crypto.randomUUID(),
    view: { chart: "bar" },
  });
  expect(next.personal).toBeTrue();
  const dir = temp();
  try {
    const id = new ChartSession(dir).put(next);
    expect(() => new ChartSession(dir).get(id)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
