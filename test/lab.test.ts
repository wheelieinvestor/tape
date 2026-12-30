import { test, expect } from "bun:test";
import { resolve } from "node:path";
import {
  catalog,
  parse,
  tokenize,
  inspect,
  reshape,
  search,
  providers,
  execute,
} from "../src/commands";
import { readVariable, withAuth } from "../src/auth";
import { join, parseTable } from "../src/input";
import {
  normalize,
  numeric,
  transform,
  correlation,
  plotted,
  describe,
  views,
} from "../src/tables";
import { draw } from "../src/plot";
import { fmt } from "../src/visual";
import { Explorer, example } from "../src/explore";
import type { DataTable, Row } from "../src/provider";
import { makePage } from "../src/export";

const source = (rows: Row[]): DataTable => ({
  title: "Results",
  source: "Test",
  rows,
});
const bars = source([
  { date: "2024-02-01", open: 12, high: 14, low: 11, close: 14, volume: 13 },
  { date: "2024-01-02", open: 10, high: 15, low: 9, close: 12, volume: 4 },
  { date: "2024-01-01", open: 8, high: 11, low: 7, close: 10, volume: 6 },
]);
const cmd = (text: string) => parse(tokenize(text));

test("all catalog entries are reachable and editable without granting download authority", () => {
  const seen = new Set<string>();
  for (const item of catalog()) {
    const key = item.provider + "/" + item.id;
    expect(seen.has(key)).toBeFalse();
    seen.add(key);
    if (item.provider === "ready" || item.provider === "replay") continue;
    const q = cmd(item.example);
    expect(q.provider).toBe(item.provider);
    expect(q.args[1]).toBe(item.id);
    const review = cmd(example(item));
    expect(review.v.run).toBeUndefined();
    expect(review.maxCost).toBeUndefined();
    expect(review.params.license).toBeUndefined();
  }
  expect(inspect(cmd("fd income"))?.id).toBe("financials/income-statements");
  expect(inspect(cmd("public bars NVDA"))?.chart).toBe("candle");
  expect(search("open interest").some((x) => x.provider === "db")).toBeTrue();
  expect(
    providers.fd.catalog.filter(
      (e) => providers.fd.describe(e.id).auth === "none",
    ).length,
  ).toBeGreaterThan(30);
});
test("catalog searches combine topic synonyms with fields and resource names", () => {
  for (const [phrase, id] of [
    ["annual buybacks", "financials/share-repurchases"],
    ["RPO contract liabilities", "financials/deferred-revenue"],
    ["pp&e depreciation", "financials/property-and-equipment"],
    ["level 2 transfers", "financials/fair-value"],
    ["intraday EOD", "prices"],
  ]) {
    expect(search(phrase, "fd").map((e) => e.id)).toContain(id);
  }
});
test("search fits a small terminal and passes from quick charts to all sources", () => {
  const app = new Explorer();
  app.find("quotes");
  expect(app.results.some((x) => x.id === "quotes")).toBeTrue();
  app.move(1000);
  app.tab(1);
  expect(app.cursor).toBe(0);
  for (const [w, h] of [
    [42, 16],
    [80, 24],
    [130, 40],
  ]) {
    const g = app.draw(w, h);
    expect(g.cells.every((row) => row.length === w)).toBeTrue();
    expect(g.text()).toContain("TAPE");
  }
  app.find("nonexistentsearch");
  expect(app.draw(95, 23).text()).toContain("No matches");
});
test("CLI flags keep secrets out of commands and bound numeric inputs", () => {
  expect(() => cmd("db trades --param api_key=anything")).toThrow(
    /credentials/,
  );
  expect(() => cmd("fd income --max-cost -1")).toThrow();
  expect(() => cmd("ipo --live --max-cost 0")).toThrow();
  expect(() => cmd("public bars --limit 50001")).toThrow();
  expect(() => cmd("data file.csv --video foo.mp4 --json")).toThrow();
  expect(() => cmd("data file.csv --join dim.csv")).toThrow();
  expect(tokenize(`tape data "my file.tsv" --where 'net>=10'`)).toEqual([
    "data",
    "my file.tsv",
    "--where",
    "net>=10",
  ]);
  expect(tokenize("Apple's revenue")).toEqual(["Apple's", "revenue"]);
});
test("references extract only a single literal and restore the environment on errors", async () => {
  expect(
    readVariable(
      "OTHER=a\nexport SELECTED='one two' # comment\nAFTER=z",
      "SELECTED",
    ),
  ).toBe("one two");
  expect(readVariable("SELECTED=$OTHER", "SELECTED")).toBe("");
  expect(readVariable("EMPTY=\nNEXT=one", "EMPTY")).toBe("");
  const before = process.env.DATABENTO_API_KEY;
  process.env.DATABENTO_API_KEY = "test";
  try {
    await expect(
      withAuth("db", async () => {
        process.env.DATABENTO_API_KEY = "mutated";
        throw Error("failed");
      }),
    ).rejects.toThrow("failed");
    expect(process.env.DATABENTO_API_KEY).toBe("test");
  } finally {
    if (before === undefined) delete process.env.DATABENTO_API_KEY;
    else process.env.DATABENTO_API_KEY = before;
  }
});
test("CSV handles quoted separators, line breaks, BOM, missing values and currency", () => {
  const rows = parseTable(
    '\uFEFFname,amount,rate\r\n"Hello,\n""Tape""","$1,210",3.5%\r\nnone,,0',
  );
  expect(rows[0].name).toBe('Hello,\n"Tape"');
  expect(numeric(rows[0].amount)).toBe(1210);
  expect(numeric(rows[0].rate)).toBe(3.5);
  expect(rows[1].amount).toBeNull();
  expect(parseTable("day\tprice\none\t")[0].price).toBeNull();
  expect(() => parseTable("a,a\n1,2")).toThrow(/unique/);
  expect(() => parseTable('a,b\n"oops,2')).toThrow();
  expect(() => parseTable("a,b\n1")).toThrow();
});
test("local JSON supports wrappers, NDJSON, path selection and nested columns", () => {
  expect(
    parseTable('{"results":[{"price":{"last":1},"count":2}]}')[0]["price.last"],
  ).toBe(1);
  expect(
    parseTable('{"data":{"points":[3,7]}}', "json", "data.points")[1],
  ).toEqual({ value: 7, row: 2 });
  expect(parseTable('{"v":2}\n{"v":4}', "ndjson")).toHaveLength(2);
  expect(() => parseTable('{"a.b":1,"a":{"b":2}}')).toThrow(/Ambiguous/);
  expect(() => parseTable("[1,2]", "json", "missing")).toThrow(/path/);
});
test("joining dimensions is an exact left join and refuses ambiguous matches", () => {
  const a = source([
      { ticker: "A", net: 2 },
      { ticker: "B", net: 3 },
    ]),
    b = source([{ symbol: "A", net: 4 }]);
  const j = join(a, b, "ticker=symbol");
  expect(j.rows).toEqual([
    { ticker: "A", net: 2, "right.net": 4 },
    { ticker: "B", net: 3, "right.net": null },
  ]);
  expect(() =>
    join(a, source([...b.rows, ...b.rows]), "ticker=symbol"),
  ).toThrow(/Duplicate/);
  expect(() => join(j, b, "ticker=symbol")).toThrow(/collision/);
});
test("calculated fields preserve missing and zero-denominator cases and reject executable expressions", () => {
  const a = source([
    { group: "one", net: 3, total: 4 },
    { group: "two", net: null, total: 2 },
    { group: "three", net: 2, total: 0 },
  ]);
  const calc = ["margin=net/total", "share=margin*100"];
  const f = normalize(a, { calc, chart: "table" });
  expect(f.table.rows.map((r) => r.share)).toEqual([75, null, null]);
  expect(
    normalize(a, {
      calc,
      where: ["share>=70", "group~on"],
      select: "group,share",
      chart: "table",
    }).table.rows,
  ).toEqual([{ group: "one", share: 75 }]);
  expect(() => normalize(a, { calc: ["run=eval(total)"] })).toThrow();
  expect(describe(f.table).rows.at(-1)?.missing).toBe(2);
});
test("OHLC keeps first open, extrema, final close and summed volume in UTC order", () => {
  const f = normalize(bars, { bucket: "month" });
  expect(f.view).toBe("candle");
  expect(f.table.rows[0]).toEqual({
    date: "2024-01",
    open: 8,
    high: 15,
    low: 7,
    close: 12,
    volume: 10,
  });
  expect(bars.rows[0].date).toBe("2024-02-01");
  expect(normalize(bars, { transform: "return" }).y).toEqual(["close"]);
  expect(() => normalize(source([{ ...bars.rows[0], high: 10 }]))).toThrow(
    /OHLC/,
  );
  expect(() =>
    normalize(bars, {
      chart: "stack",
      y: "open",
      calc: ["bad=low-high"],
      where: ["low<0"],
    }),
  ).toThrow(/matched/);
});
test("grouping, nulls, ranking, and pivoting preserve observation counts", () => {
  const data = source([
    { date: "2024-01-02", region: "EU", rev: 4 },
    { date: "2024-01-01", region: "US", rev: 1 },
    { date: "2024-01-01", region: "US", rev: 2 },
  ]);
  const f = normalize(data, { by: "region", y: "rev", aggregate: "sum" });
  expect(f.table.rows).toEqual([
    { date: "2024-01-01", US: 3, EU: null },
    { date: "2024-01-02", US: null, EU: 4 },
  ]);
  expect(
    normalize(data, {
      group: "region",
      aggregate: "count",
      chart: "rank",
      top: 1,
    }).table.rows,
  ).toEqual([{ region: "US", count: 2 }]);
  expect(
    normalize(data, {
      group: "region",
      aggregate: "median",
      y: "rev",
      sort: "-rev",
    }).table.rows[1].rev,
  ).toBe(1.5);
});
test("rolling indicators exclude bad windows, recover, and never replace gaps with zero", () => {
  const values = [2, 4, 6, null, 8, 10];
  expect(transform(values, "sma:2")).toEqual([null, 3, 5, null, null, 9]);
  expect(transform(values, "std:2")).toEqual([null, 1, 1, null, null, 1]);
  expect(transform(values, "zscore:2")).toEqual([null, 1, 1, null, null, 1]);
  expect(transform(values, "ema:3")).toEqual([2, 3, 4.5, null, 8, 9]);
  expect(transform(values, "change:2")).toEqual([null, null, 4, null, 2, null]);
  expect(transform([5, 10, 5], "drawdown")).toEqual([0, 0, -50]);
  expect(transform([0, 1], "return")).toEqual([null, null]);
  expect(() => transform([0, 2], "index")).toThrow();
  expect(transform([2, null, 3], "cumulative")).toEqual([2, null, 5]);
});
test("pairwise Pearson preserves undefined results, uses shared rows, and is symmetric", () => {
  const data = source([
    { a: 1, b: 4, c: 8 },
    { a: 2, b: 2, c: 8 },
    { a: 3, b: null, c: 8 },
    { a: 4, b: -2, c: 8 },
  ]);
  const result = correlation(data.rows, ["a", "b", "c"]);
  expect(result.n).toBe("3–4");
  expect(result.rows[0].b).toBeCloseTo(-1, 10);
  expect(result.rows[0].b).toBe(result.rows[1].a);
  expect(result.rows[2].a).toBeNull();
  expect(result.rows[2].c).toBeNull();
  expect(normalize(data, { y: "a,b,c", correlation: true }).view).toBe(
    "heatmap",
  );
});
test("all ten views render bounded frames, percent units, sparse data and control characters", () => {
  const data = source(
    bars.rows.map((row, i) => ({ ...row, tag: "\x1b]8;;evil\x07" + i })),
  );
  for (const chart of views) {
    const report = plotted(data, {
      chart,
      label: chart === "scatter" ? "tag" : undefined,
      y: chart === "stack" ? "high,low" : undefined,
    });
    for (const [w, h] of [
      [42, 16],
      [72, 23],
      [99, 36],
    ])
      for (const t of [0, 0.3, 1]) {
        const grid = draw(report, w, h, t);
        expect(grid.cells).toHaveLength(h);
        expect(grid.cells.every((r) => r.length === w)).toBeTrue();
        expect(grid.text()).not.toMatch(/\x1b|undefined|NaN|Infinity/);
      }
  }
  const wide = Array.from({ length: 20 }, (_, j) => "level" + j);
  const d = {
    ...source([
      {
        time: "12:00",
        ...Object.fromEntries(wide.map((field, i) => [field, i])),
      },
    ]),
    chart: "heatmap",
    y: wide,
  };
  expect(normalize(d).y).toHaveLength(20);
  expect(fmt(0.2588, "ratio")).toBe("25.88%");
  expect(fmt(25.88, "percent")).toBe("25.88%");
});
test("local recharting is independent of its source and never reruns the request", async () => {
  const base = plotted(bars);
  const next = reshape(
    base,
    cmd("view --y close --chart area --transform drawdown"),
  );
  expect(next.figure?.view).toBe("area");
  expect(base.figure?.view).toBe("candle");
  expect(base.figure?.table.rows[0].close).toBe(10);
  expect(() => reshape(base, cmd("view --run"))).toThrow();
  const page = await makePage([
    next,
    plotted(source([{ name: "</script><script>alert(1)</script>", n: 4 }])),
  ]);
  expect(page).not.toContain("</script><script>alert(1)");
  expect(page).not.toMatch(/<script src=/);
});
test("installed CLI handles piped data from an unrelated directory and emits valid JSON", async () => {
  const proc = Bun.spawn(
    [
      resolve(import.meta.dir, "../bin/tape"),
      "data",
      "-",
      "--y",
      "price",
      "--transform",
      "return",
      "--rows",
    ],
    {
      cwd: import.meta.dir,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, TAPE_NO_CONNECTIONS: "1" },
    },
  );
  proc.stdin.write("day,price\n2024-01-02,15\n2024-01-01,10\n");
  proc.stdin.end();
  expect(await proc.exited).toBe(0);
  const rows = JSON.parse(await new Response(proc.stdout).text());
  expect(rows.map((r: Row) => r.price)).toEqual([null, 50]);
  expect((await execute(cmd("replay banks --chart table"))).figure?.view).toBe(
    "table",
  );
});
