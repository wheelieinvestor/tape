import { expect, test } from "bun:test";
import { makePage, savePage } from "../src/export";
import {
  cellText,
  exact,
  hits,
  names,
  nearest,
  omitted,
  provenance,
  reader,
  sheet,
  sorted,
  stamp,
} from "../src/player";
import { draw, screen } from "../src/plot";
import { replay } from "../src/stories";
import { color, demos, type Demo, type Report } from "../src/model";
import { plotted } from "../src/tables";
import type { Row } from "../src/provider";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const kinds = Object.keys(demos) as Demo[];
const day = (i: number) =>
  new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
const chart = (
  rows: Row[],
  view: string,
  more = {},
  units: Record<string, string> = {},
) =>
  plotted(
    { title: "Test", source: "Test", rows, units },
    { chart: view, ...more },
  );
const drawn = (r: Report) => draw(r, ...screen(r), 1).cells;
const read = (r: Report, i: number) => {
  const { targets } = hits(r);
  return reader(r)(targets.at(i)!);
};

test("exact values are abbreviated only when no digits are lost", () => {
  expect(exact(1.77e12, "USD")).toBe("$1.77T");
  expect(exact(130_497_000_000, "USD")).toBe("$130.497B");
  expect(exact(153_839_221)).toBe("153,839,221");
  expect(exact(1_234_567, "USD")).toBe("$1,234,567");
  expect(exact(-86.8, "USD")).toBe("−$86.80");
  expect(exact(12, "USD")).toBe("$12.00");
  expect(exact(0.2588, "ratio")).toBe("25.88%");
  expect(exact(0.00001234)).toBe("1.234e-5");
  expect(exact(0)).toBe("0");
  expect(exact(null, "USD")).toBe("—");
  expect(exact(4, "contracts")).toBe("4 contracts");
  expect(cellText(-1234567.8912, true)).toBe("−1,234,567.8912");
  expect(cellText("0001045810", true)).toBe("0001045810");
  expect(cellText(null)).toBe("—");
  expect(stamp("2026-12-30T00:00:00Z")).toBe("2026-12-30");
  expect(stamp("2026-12-30T14:30:00.000Z")).toBe("2026-12-30 14:30:00 UTC");
});

test("every replay period has one hit area around its own bar", () => {
  for (const kind of kinds) {
    const r = replay(kind),
      hit = hits(r),
      grid = drawn(r);
    expect(hit.targets.map((t) => t.from)).toEqual(r.dates.map((_, i) => i));
    const used = new Set<number>();
    hit.targets.forEach((t, i) => {
      expect(nearest(hit, t.x + t.w / 2, 20)).toBe(i);
      const seen = grid
        .slice(t.y, t.y + t.h)
        .some((row) =>
          row.slice(t.x, t.x + t.w).some((v) => /[\u2581-\u2588●]/.test(v.ch)),
        );
      expect(seen).toBe(r.rows.some((row) => row.values[i]));
      for (let x = t.x; x < t.x + t.w; x++) used.add(x);
    });
    // No bar sits outside the areas, so the two cannot be misaligned.
    const area = grid.slice(12, 25).flat();
    area.forEach((v, i) => {
      if (/[\u2581-\u2588●]/.test(v.ch))
        expect(used.has(i % grid[0].length)).toBeTrue();
    });
  }
  const r = replay("ipo"),
    grid = drawn(r),
    spacex = hits(r).targets[65];
  expect(grid[14][spacex.x]).toMatchObject({ ch: "█", ink: color.blue });
});

test("replay readings match the data and label estimates", () => {
  const ipo = read(replay("ipo"), 65);
  expect(ipo.title).toBe("Q2 '26");
  expect(ipo.rows[0].value).toStartWith("≈ $1.9");
  expect(ipo.rows[1]).toEqual({
    name: "SpaceX",
    value: "$1.77T",
    tone: color.blue,
  });
  expect(ipo.note).toContain("estimated");
  const next = read(replay("guidance"), -1);
  expect(next.title).toBe("Jan '27");
  expect(next.rows.map((v) => v.value)).toEqual(["$130B", "Not reported"]);
  const ko = read(replay("hedges"), -1);
  expect(ko.rows.at(-1)).toMatchObject({ name: "Total", value: "$40.6B" });
  for (const kind of kinds)
    expect(provenance(replay(kind))).toStartWith("Reconstruction");
  const recharted = { ...replay("banks"), replay: undefined };
  recharted.source = "Reconstructed replay";
  expect(provenance(recharted)).toStartWith("Reconstruction");
});

test("grouped IPO quarters report their range and sum", () => {
  const r = replay("ipo");
  r.replay = false;
  r.marks = [];
  r.dates = Array.from(
    { length: 200 },
    (_, i) =>
      1970 + Math.floor(i / 4) + "-" + String((i % 4) * 3 + 3).padStart(2, "0"),
  );
  r.rows[0].values = r.dates.map(() => 1e9);
  r.counts = r.dates.map((_, i) => i + 1);
  const { targets } = hits(r);
  expect(targets[0].from).toBe(0);
  expect(targets.at(-1)!.to).toBe(199);
  targets.slice(1).forEach((t, i) => expect(t.from).toBe(targets[i].to + 1));
  const first = targets[0];
  expect(reader(r)(first).rows[0].value).toBe(
    "$" + (first.to - first.from + 1) + "B",
  );
});

test("line, bar and stack hit areas resolve to rows, including sampled bars", () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({
    date: day(i),
    a: i + 1,
    b: 2 * i,
  }));
  const line = chart(rows, "line", { moving: "3" }),
    hit = hits(line);
  expect(hit.targets).toHaveLength(200);
  expect(nearest(hit, 0, 10)).toBe(0);
  expect(nearest(hit, 96, 10)).toBe(199);
  expect(read(line, 9)).toMatchObject({
    title: day(9),
    rows: [
      { name: "a", value: "10", tone: color.lime },
      { name: "b", value: "18", tone: color.blue },
      { name: "3-period average", value: "9" },
    ],
  });
  for (const view of ["bar", "stack"]) {
    const { targets } = hits(chart(rows, view));
    expect(targets.length).toBeGreaterThan(20);
    expect(targets.length).toBeLessThan(97);
    expect(targets.at(-1)!.from).toBe(199);
    for (const t of targets) expect(t.to).toBe(t.from);
    const xs = targets.map((t) => t.x);
    expect(xs).toEqual(xs.slice().sort((a, b) => a - b));
  }
  const missing = chart(
    [...rows.slice(0, 5), { date: day(5), a: null, b: 3 }],
    "stack",
  );
  expect(read(missing, 5).rows.map((v) => v.value)).toEqual(["—", "3"]);
  expect(hits(chart(rows.slice(0, 1), "line")).targets).toHaveLength(1);
});

test("a sampled spike is read from the bar that shows it", () => {
  const rows = Array.from({ length: 400 }, (_, i) => ({
    date: day(i),
    a: i === 201 ? 900 : 10 + (i % 3),
  }));
  const r = chart(rows, "bar"),
    grid = drawn(r),
    { targets } = hits(r);
  const spike = targets.find((t) => t.from === 201)!;
  const height = (x: number) =>
    grid.slice(4, 30).filter((row) => row[x].ch === "█").length;
  expect(height(spike.x)).toBeGreaterThan(10);
  for (const t of targets) if (t !== spike) expect(height(t.x)).toBeLessThan(3);
});

test("dense candles combine whole intervals without losing a bar", () => {
  const rows = Array.from({ length: 250 }, (_, i) => ({
    date: day(i),
    open: 10 + i,
    high: 13 + i,
    low: 8 + i,
    close: 11 + i,
    volume: 1,
  }));
  const r = chart(rows, "candle"),
    { targets } = hits(r);
  expect(targets[0].from).toBe(0);
  expect(targets.at(-1)!.to).toBe(249);
  targets.slice(1).forEach((t, i) => expect(t.from).toBe(targets[i].to + 1));
  const t = targets[3],
    out = reader(r)(t);
  expect(out.rows.map((v) => v.value)).toEqual(
    [10 + t.from, 13 + t.to, 8 + t.from, 11 + t.to, t.to - t.from + 1].map(
      String,
    ),
  );
  expect(out.note).toBe(t.to - t.from + 1 + " bars combined");
  expect(hits(chart(rows.slice(0, 20), "candle")).targets).toHaveLength(20);
});

test("histogram, rank, heatmap and scatter areas identify their own values", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    name: "N" + i,
    v: i,
    w: -i,
  }));
  const hist = chart(rows, "histogram", { y: "v", bins: 5 });
  const bins = hits(hist).targets.map((t) => reader(hist)(t).rows[0].value);
  expect(bins).toEqual(["6", "6", "6", "6", "6"]);
  const rank = chart(rows, "rank", { y: "v" }),
    grid = drawn(rank);
  expect(hits(rank).targets.length).toBeGreaterThan(20);
  for (const t of hits(rank).targets)
    expect(
      grid[t.y]
        .slice(0, 9)
        .map((v) => v.ch)
        .join(""),
    ).toContain(reader(rank)(t).title);
  rank.figure!.page = 1;
  expect(hits(rank).targets.at(-1)!.to).toBe(29);
  const heat = chart(rows.slice(0, 6), "heatmap", { y: "v,w" }),
    hit = hits(heat);
  expect(hit.targets).toHaveLength(12);
  expect(hit.across).toBe(2);
  expect(reader(heat)(hit.targets[7])).toMatchObject({
    title: "N3",
    rows: [{ name: "w", value: "−3" }],
  });
  const points = chart(
    [
      { x: 1, y: 5, tag: "low" },
      { x: 3, y: 9, tag: "high" },
      { x: 2, y: null, tag: "none" },
    ],
    "scatter",
    { x: "x", y: "y", label: "tag" },
  );
  const spots = hits(points),
    cells = drawn(points);
  expect(spots.targets).toHaveLength(2);
  for (const t of spots.targets) expect(cells[t.y][t.x].ch).toBe("●");
  expect(nearest(spots, 50, 1)).toBe(-1);
  expect(read(points, 1).title).toBe("high");
  points.figure!.label = undefined;
  expect(read(points, 1).title).toBe("Row 2");
});

test("tables cover replays, sort by value and keep missing cells last", () => {
  const guidance = sheet(replay("guidance"));
  expect(guidance.length).toBe(33);
  expect(guidance.columns.map((k) => k.name)).toEqual([
    "Period",
    "Guided",
    "Reported",
    "vs midpoint",
    "Result",
  ]);
  expect(sorted(guidance, 2, true).at(-1)).toBe(32);
  expect(sorted(guidance, 2, false).at(-1)).toBe(32);
  expect(sorted(guidance, 0, true)[0]).toBe(32);
  expect(sheet(replay("ipo")).columns[1].name).toContain("estimated");
  const wide = sheet(
    chart([{ cik: 1045810, name: "A", v: 1200 }], "table", { x: "name" }),
  );
  expect(wide.columns[0].name).toBe("name");
});

test("only notes missing from the drawing are added below it", () => {
  for (const kind of kinds) expect(omitted(replay(kind))).toEqual([]);
  const r = chart([{ date: "2024", a: 1 }], "bar"),
    long = "Partial result: the first rows only. ".repeat(20).trim();
  r.figure!.table.notes = ["Short note.", long, "return"];
  expect(omitted(r)).toContain(long);
  expect(omitted(r)).not.toContain("Short note.");
  expect(omitted(r)).not.toContain("return");
  expect(provenance(r)).toBe("");
});

test("a table view has no chart marks to inspect", () => {
  const r = chart([{ date: "2024", a: 1 }], "line");
  r.figure!.view = "table";
  expect(hits(r).targets).toEqual([]);
});

test("gallery labels separate repeated subjects", () => {
  const a = chart([{ date: "2024", a: 1 }], "bar"),
    b = chart([{ date: "2024", a: 1 }], "line");
  expect(names([replay("ipo"), a, b])).toEqual([
    "IPOs",
    "Test · bar",
    "Test · line",
  ]);
});

test("the page is self-contained, escaped and never overwrites a file", async () => {
  const r = replay("ipo");
  r.question = '</title><img src="x" onerror="alert(1)">\u202e';
  const page = await makePage([r]);
  expect(page).not.toContain("<img");
  expect(page.match(/<\/script>/g)).toHaveLength(2);
  expect(page).not.toMatch(/<(?:script|img|link|iframe)[^>]+(?:src|href)=/);
  expect(page).not.toMatch(
    /@import|url\(|\bfetch\(|XMLHttpRequest|\d(?:[sdl]?vh)\b/,
  );
  expect(page).not.toContain('role="tablist"');
  new Function(/<script>([^]+)<\/script><\/body>/.exec(page)![1]);
  expect(makePage([])).rejects.toThrow("at least one");
  const dir = await mkdtemp(join(tmpdir(), "tape-player-")),
    file = join(dir, "page.html");
  try {
    await savePage(file, [r, replay("banks")]);
    const saved = await readFile(file, "utf8");
    expect(saved.match(/role="tab"/g)).toHaveLength(2);
    expect(savePage(file, [r])).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe(saved);
  } finally {
    await rm(dir, { recursive: true });
  }
});
