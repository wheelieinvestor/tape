import { expect, test } from "bun:test";
import { color as c } from "../src/model";
import type { Grid } from "../src/grid";
import type { Row } from "../src/provider";
import { paintTraces, type StrokeSurface } from "../src/strokes";
import { normalize, views, type ChartOptions } from "../src/tables";
import { drawFigure, fmt, sourceLabel } from "../src/visual";
import { hitsOf } from "../src/visual-hits";
import {
  axisTicks,
  columnFormat,
  contrast,
  niceTicks,
  stamp,
  stepFormat,
} from "../src/visual-scale";

const sizes = [
  [42, 16],
  [80, 24],
  [96, 33],
  [150, 44],
] as const;
const day = (i: number) =>
  new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const figure = (rows: Row[], o: ChartOptions = {}, extra = {}) =>
  normalize({ title: "Test", source: "Local data", rows, ...extra }, o);
const rows = <T extends Row>(n: number, make: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => make(i));
const cells = (g: Grid) =>
  g.cells.flatMap((row, y) => row.map((d, x) => ({ ...d, x, y })));
const inked = (g: Grid, tone: string) =>
  cells(g).filter((d) => d.ch !== " " && d.ink === tone);
const legendRow = (g: Grid) =>
  g.cells.findIndex((r) => r.some((d) => d.ch === "■"));
const text = (g: Grid, y: number) => g.cells[y].map((d) => d.ch).join("");

const candles = rows(64, (i) => {
  const open = 100 + Math.sin(i / 9) * 12,
    close = open + Math.sin(i * 1.7) * 3;
  return {
    date: day(i),
    open,
    high: Math.max(open, close) + 1,
    low: Math.min(open, close) - 1,
    close,
    volume: 1e6 + (i % 7) * 1e5,
  };
});

test("every view stays in bounds with awkward data at four sizes and any time", () => {
  const shapes: Record<string, (i: number) => number | null> = {
    flat: () => 5,
    zero: () => 0,
    huge: (i) => (i === 7 ? 9e14 : i),
    tiny: (i) => i * 1e-7,
    sparse: (i) => (i % 5 ? null : i),
    mixed: (i) => Math.sin(i) * 40,
    negative: (i) => -i - 1,
  };
  for (const make of Object.values(shapes))
    for (const n of [1, 2, 13, 400])
      for (const chart of views) {
        if (chart === "candle") continue;
        const data = rows(n, (i) => ({
          date: day(i),
          a: make(i),
          b: make(i + 3),
          name: "Name " + i,
        }));
        const signed = data.some((r) => (r.a ?? 0) < 0 || (r.b ?? 0) < 0);
        if (chart === "stack" && signed) continue;
        const f = figure(data, {
          chart,
          x: chart === "rank" ? "name" : "date",
          y: chart === "rank" || chart === "histogram" ? "a" : "a,b",
          label: chart === "scatter" ? "name" : undefined,
        });
        for (const [w, h] of sizes)
          for (const t of [0, 0.4, 1]) {
            const g = drawFigure(f, w, h, t);
            expect(g.cells).toHaveLength(h);
            expect(g.cells.every((r) => r.length === w)).toBeTrue();
            expect(g.text()).not.toMatch(/undefined|NaN|Infinity|−0(?![.\d])/);
          }
      }
});

test("numbers roll over to the next suffix and axis labels stay distinct", () => {
  expect(fmt(999_999.7, "USD")).toBe("$1M");
  expect(fmt(-3.6, "USD")).toBe("−$3.60");
  expect(fmt(1500, "contracts")).toBe("1.5K contracts");
  const { ticks, step } = niceTicks(999_997, 1_000_003, 4);
  const labels = ticks.map(stepFormat(step, 1_000_003, "USD"));
  expect(new Set(labels).size).toBe(ticks.length);
  expect(labels.join()).toContain("$1,000,000");
  expect(niceTicks(-3, 9, 4).ticks.some((v) => Object.is(v, -0))).toBeFalse();
  const show = columnFormat([3e12, 1.5e12, 42e9], "USD");
  expect([3e12, 1.5e12, 42e9].map(show)).toEqual([
    "$3.00T",
    "$1.50T",
    "$42.0B",
  ]);
  // Nearby large values must not collapse into the same label.
  const near = columnFormat([428.57e9, 428.61e9], "USD");
  expect(near(428.57e9)).not.toBe(near(428.61e9));
  expect([0.86, -2.3].map(columnFormat([0.86, -2.3], "percent"))).toEqual([
    "+0.86%",
    "−2.30%",
  ]);
});

test("dates read as in the recordings and ticks fall on calendar boundaries", () => {
  expect(stamp("2026-12-30T00:00:00-05:00")).toBe("Dec 30 '26");
  expect(stamp("2026-12-01T17:49:00.000Z")).toBe("Dec 1 '26 17:49 UTC");
  expect(stamp("2026 Q3")).toBe("Q3 '26");
  expect(stamp("2026")).toBe("2026");
  const months = rows(40, (i) => ({
    d: new Date(Date.UTC(2020, i * 3, 1)).toISOString().slice(0, 7),
  })).map((r) => r.d);
  const ticks = axisTicks(months, (i) => i * 2, 80);
  expect(ticks.map((d) => d.text).slice(0, 3)).toEqual(["'20", "'21", "'22"]);
  expect(ticks.every((d) => months[d.i].endsWith("-01"))).toBeTrue();
});

test("mixed signs share one zero line and one scale", () => {
  const f = figure(
    rows(8, (i) => ({ date: String(2018 + i), net: i % 2 ? -50 : 50 })),
    { y: "net", chart: "bar" },
  );
  for (const [w, h] of sizes) {
    const g = drawFigure(f, w, h, 1),
      start = legendRow(g) + 1;
    const up = inked(g, c.lime).filter((d) => d.y >= start && d.ch === "█"),
      down = inked(g, c.red).filter((d) => d.y >= start && d.ch === "█");
    const rise = new Set(up.map((d) => d.y)),
      fall = new Set(down.map((d) => d.y));
    expect(Math.max(...rise) + 1).toBe(Math.min(...fall));
    expect(Math.abs(rise.size - fall.size)).toBeLessThanOrEqual(1);
  }
});

test("a reported zero is drawn and a blank is not", () => {
  const f = figure(
    [
      { date: "2023", v: 8 },
      { date: "2024", v: 0 },
      { date: "2025", v: null },
    ],
    { y: "v", chart: "bar" },
  );
  const g = drawFigure(f, 96, 33, 1),
    hits = hitsOf(g);
  const at = (i: number) =>
    g.cells
      .slice(hits[i].y, hits[i].y + hits[i].h)
      .map((r) => r.slice(hits[i].x, hits[i].x + hits[i].w))
      .flat()
      .some((d) => d.ch !== " ");
  expect([0, 1, 2].map(at)).toEqual([true, true, false]);
  expect(g.text()).toContain("Blank: V 1 of 3 rows");
});

test("sampled bars keep the spike and say what was dropped", () => {
  const f = figure(
    rows(400, (i) => ({ date: day(i), v: i === 201 ? 9000 : 10 })),
    { y: "v", chart: "bar" },
  );
  for (const [w, h] of sizes) {
    const g = drawFigure(f, w, h, 1);
    expect(hitsOf(g).some((d) => d.from === 201)).toBeTrue();
    expect(g.text()).toMatch(/largest of every \d/);
    const top = legendRow(g) + 1;
    expect(
      inked(g, c.lime).some((d) => d.y === top && d.ch === "█"),
    ).toBeTrue();
  }
});

test("volume has its own rows and never overlaps the candles", () => {
  const f = figure(candles, { moving: "10" });
  for (const [w, h] of sizes) {
    const g = drawFigure(f, w, h, 1),
      start = legendRow(g) + 1;
    const price = cells(g).filter(
      (d) =>
        d.y >= start &&
        /[█━│┿┷┯╷╵]/.test(d.ch) &&
        [c.lime, c.red].includes(d.ink),
    );
    const volume = inked(g, c.slate);
    if (!volume.length) continue;
    // At least one blank row separates the two panels.
    expect(
      Math.min(...volume.map((d) => d.y)) - Math.max(...price.map((d) => d.y)),
    ).toBeGreaterThan(1);
    expect(g.text()).toContain("Up");
  }
  expect(inked(drawFigure(f, 96, 33, 1), c.slate).length).toBeGreaterThan(0);
});

test("grouped candles keep the range and total volume and say how many rows", () => {
  const f = figure(
    rows(300, (i) => ({ ...candles[i % 64], date: day(i) })),
    {},
  );
  const g = drawFigure(f, 80, 24, 1),
    hits = hitsOf(g);
  expect(g.text()).toMatch(/300 rows, \d+ per candle/);
  expect(hits[0].from).toBe(0);
  expect(hits.at(-1)!.to).toBe(299);
  hits.slice(1).forEach((d, i) => expect(d.from).toBe(hits[i].to + 1));
});

test("up to three series use only the reference hues and no dotted rules", () => {
  const data = rows(60, (i) => ({
    date: day(i),
    a: Math.sin(i / 9) * 5,
    b: Math.cos(i / 9) * 5,
    d: i / 10,
  }));
  const allowed = new Set<string>([c.lime, c.blue, c.red]);
  const neutral = (s: string) => {
    const v = [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16));
    return Math.max(...v) - Math.min(...v) < 4;
  };
  for (const chart of ["line", "bar", "area"]) {
    const g = drawFigure(figure(data, { y: "a,b,d", chart }), 96, 33, 1);
    for (const d of cells(g).slice(96 * 4)) {
      if (d.ch !== " " && !neutral(d.ink))
        expect(allowed.has(d.ink)).toBeTrue();
      expect("┄┈").not.toContain(d.ch);
    }
  }
});

test("heatmap values are readable on every tint, including outliers and blanks", () => {
  const sets: ((i: number, j: number) => number | null)[] = [
    (i, j) => ((i * j) % 5 ? i * j : null),
    (i, j) => Math.sin(i * 3 + j) * 9,
    (i, j) => (i === 1 && j === 1 ? 65000 : 1 + i + j),
    () => 3,
  ];
  for (const at of sets) {
    const f = figure(
      rows(9, (i) => ({
        name: "R" + i,
        ...Object.fromEntries(
          rows(7, (j) => ({ j })).map(({ j }) => ["c" + j, at(i, j)]),
        ),
      })),
      { chart: "heatmap" },
    );
    for (const [w, h] of sizes)
      for (const d of cells(drawFigure(f, w, h, 1)))
        if (/[\d.,+%−—KMBT]/.test(d.ch))
          expect(contrast(d.ink, d.bg)).toBeGreaterThanOrEqual(4.5);
  }
});

test("an outlier does not flatten the rest of a heatmap", () => {
  const f = figure(
    rows(6, (i) => ({ name: "R" + i, a: i + 1, b: i === 5 ? 5000 : 7 + i })),
    { chart: "heatmap" },
  );
  const g = drawFigure(f, 96, 33, 1);
  const tints = new Set(
    hitsOf(g)
      .filter((d) => d.series === 0)
      .map((d) => g.cells[d.y][d.x].bg),
  );
  expect(tints.size).toBe(6);
  expect(g.text()).toContain("log color scale");
});

test("page keys can reach every row at any terminal height", () => {
  const data = rows(97, (i) => ({ name: "Row" + i + ".", v: 200 - i, u: i }));
  const notes = ["One note.", "PARTIAL: kept 97 of 500 rows.", "Another note."];
  for (const chart of ["rank", "table", "heatmap"])
    for (let height = 18; height <= 60; height += 3) {
      // The terminal draws two rows less and derives its last page from these.
      const per = height - (chart === "rank" ? 9 : 10);
      const seen = new Set<string>();
      for (let page = 0; page <= Math.floor((data.length - 1) / per); page++) {
        const f = figure(
          data,
          { chart, y: chart === "rank" ? "v" : undefined },
          { notes },
        );
        f.page = page;
        for (const m of drawFigure(f, 96, height - 2, 1)
          .text()
          .matchAll(/Row\d+\./g))
          seen.add(m[0]);
      }
      expect([chart, height, seen.size]).toEqual([chart, height, 97]);
    }
});

test("partial results are disclosed at every size and before playback ends", () => {
  const f = figure(
    rows(30, (i) => ({ date: day(i), v: i })),
    { y: "v", chart: "line" },
    {
      notes: [
        "A long description of the method that could take the only free row on a small screen.",
        "Another remark.",
        "PARTIAL: kept 30 of 500 rows. Raise --limit.",
      ],
    },
  );
  for (const [w, h] of sizes)
    for (const t of [0, 0.5, 1])
      expect(drawFigure(f, w, h, t).text()).toContain(
        "PARTIAL: kept 30 of 500",
      );
  expect(drawFigure(f, 42, 16, 1).text()).toMatch(/\+\d notes?/);
  // A provider flag without a note is still reported.
  const flagged = figure(
    [{ date: "2025", v: 1 }],
    { chart: "table" },
    { meta: { truncated: true } },
  );
  expect(drawFigure(flagged, 42, 16, 1).text()).toContain("Partial result");
});

test("only completed requests are called fetched", () => {
  const says = (extra: object) =>
    text(
      drawFigure(
        figure([{ date: "2025", v: 1 }], { chart: "table" }, extra),
        96,
        33,
        1,
      ),
      2,
    );
  expect(says({ source: "Databento", meta: { quote: true } })).not.toContain(
    "Fetched",
  );
  expect(says({ source: "Databento", meta: { quote: false } })).toContain(
    "Fetched from Databento",
  );
  expect(says({ source: "Local data" })).toContain("Loaded local data");
  expect(
    says({
      source: "Public.com",
      meta: { retrieved_at: "2026-12-30T22:44:00Z" },
    }),
  ).toContain("Dec 30 '26 22:44 UTC");
});

test("lines leave gaps for blanks and expose vector paths and pointer marks", () => {
  const f = figure(
    rows(40, (i) => ({ date: day(i), v: i > 12 && i < 27 ? null : i })),
    { y: "v", chart: "line" },
  );
  const g = drawFigure(f, 96, 33, 1),
    hits = hitsOf(g);
  const media = drawFigure(f, 96, 33, 1, true);
  const paths: number[][] = [];
  const pen = {
    save() {},
    restore() {},
    beginPath() {},
    stroke() {},
    fillRect() {},
    moveTo(x: number) {
      paths.push([x]);
    },
    lineTo(x: number) {
      paths.at(-1)!.push(x);
    },
  };
  paintTraces(pen as unknown as StrokeSurface, media, 0, 0, 2, 4);
  expect(paths).toHaveLength(2);
  expect(paths[0].at(-1)!).toBeLessThan(hits[14].x * 2);
  expect(paths[1][0]).toBeGreaterThan(hits[25].x * 2);
  expect(hits).toHaveLength(40);
  const dots = inked(g, c.lime).filter(
    (d) => d.ch >= "\u2800" && d.ch <= "\u28ff",
  );
  expect(dots.some((d) => d.x > hits[14].x && d.x < hits[25].x)).toBeFalse();
  expect(dots.length).toBeGreaterThan(20);
});

test("an area is shaded toward zero on both sides", () => {
  const f = figure(
    rows(80, (i) => ({ date: day(i), v: Math.sin(i / 12) * 10 })),
    { y: "v", chart: "area" },
  );
  const shaded = cells(drawFigure(f, 96, 33, 1)).filter(
    (d) => d.y > 5 && d.bg !== c.black && d.bg !== c.charcoal,
  );
  const byTone = Map.groupBy(shaded, (d) => d.bg);
  expect(byTone.size).toBe(2);
  const [upper, lower] = [...byTone.values()]
    .map((list) => list.map((d) => d.y))
    .sort((a, b) => Math.min(...a) - Math.min(...b));
  expect(Math.max(...upper)).toBeLessThan(Math.min(...lower));
});

test("offline data does not inherit a network attribution in captions", () => {
  const f = figure([{ date: "2025-01-01", value: 42 }], { chart: "line" });
  f.table.source = "Simulated data";
  expect(sourceLabel(f)).toEqual(["", "Simulated data"]);
  f.table.source = "Public.com";
  f.table.meta = { retrieved_at: "2026-10-10T00:00:00Z" };
  expect(sourceLabel(f)).toEqual(["Fetched", "from Public.com"]);
});
