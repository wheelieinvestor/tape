import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as db from "../src/databento";
import * as fd from "../src/financial";
import * as pub from "../src/public";
import { join as merge, local, parseTable } from "../src/input";
import type { DataTable, Row } from "../src/provider";
import { replay } from "../src/stories";
import { draw } from "../src/plot";
import {
  coordinate,
  correlation,
  describe,
  normalize,
  numeric,
  plotted,
  replot,
  transform,
} from "../src/tables";

// Every fixture is invented. Nothing here reaches a network.
const realFetch = globalThis.fetch;
const names = [
  "PUBLIC_API_SECRET",
  "PUBLIC_ACCOUNT_ID",
  "DATABENTO_API_KEY",
  "FINANCIAL_DATASETS_API_KEY",
];
const saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
beforeEach(() => {
  process.env.PUBLIC_API_SECRET = "test-secret-value";
  process.env.PUBLIC_ACCOUNT_ID = "ACCT12345";
  process.env.DATABENTO_API_KEY = "db-" + "x".repeat(29);
  process.env.FINANCIAL_DATASETS_API_KEY = "test-key";
  globalThis.fetch = (() => {
    throw new Error("unexpected request");
  }) as unknown as typeof fetch;
});
afterEach(() => {
  setSystemTime();
  globalThis.fetch = realFetch;
  for (const k of names)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});
const respond = (reply: (url: URL, init: RequestInit) => unknown) => {
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/access-tokens"))
      return Response.json({ accessToken: "token" });
    const value = await reply(url, init);
    return value instanceof Response ? value : Response.json(value);
  }) as unknown as typeof fetch;
};
const table = (rows: Row[], more: Partial<DataTable> = {}): DataTable => ({
  title: "Sample",
  source: "Test",
  rows,
  ...more,
});
const notes = (t: { notes?: string[] }) => (t.notes ?? []).join(" ");

// ------------------------------------------------------------------ numbers

test("printed numbers keep their sign, and words are not numbers", () => {
  const cases: [unknown, number | null][] = [
    ["(1,234)", -1234],
    ["($1,234.50)", -1234.5],
    ["(3.5%)", -3.5],
    ["\u221212", -12],
    ["$.50", 0.5],
    ["$ 5", 5],
    ["-$5", -5],
    ["$-5", -5],
    ["5.", 5],
    ["1e-5", 0.00001],
    ["0", 0],
    ["12,34", null],
    ["--5", null],
    ["(-5)", null],
    ["1.2M", null],
    ["2024-01", null],
    ["N/A", null],
    ["", null],
    [Infinity, null],
  ];
  for (const [text, want] of cases)
    expect([text, numeric(text)]).toEqual([text, want]);
});
test("text inside a measure is reported instead of vanishing", () => {
  const f = normalize(
    table([
      { date: "2024-01-01", sales: "10" },
      { date: "2024-01-02", sales: "1.2M" },
      { date: "2024-01-03", sales: "n/a" },
    ]),
    { y: "sales" },
  );
  expect(f.table.notes![0]).toContain("1 value that are not numbers");
  expect(f.table.notes![0]).toContain("1.2M");
  expect(describe(f.table).rows[1].type).toBe("mixed");
});
test("percent and dollar signs become units, and mixed columns are not drawn", () => {
  const rows: Row[] = [
    { date: "2024-01-01", rate: "5%", cost: "$1,000", odd: "5%" },
    { date: "2024-01-02", rate: "(2%)", cost: "($20)", odd: "0.05" },
  ];
  const f = normalize(table(rows), { y: "rate" });
  expect(f.table.units!.rate).toBe("%");
  expect(normalize(table(rows), { y: "cost" }).table.units!.cost).toBe("$");
  expect(() =>
    normalize(table(rows), { y: "rate,cost", chart: "line" }),
  ).toThrow(/matching units/);
  expect(() => normalize(table(rows), { y: "odd", chart: "line" })).toThrow(
    /mixes percentages/,
  );
  expect(normalize(table(rows), { y: "odd" }).view).toBe("table");
});
test("a measure without a unit never borrows its neighbour's", () => {
  const rows = [1, 2, 3].map((i) => ({
    date: "2024-01-0" + i,
    close: 100 + i,
    volume: 1e6 * i,
  }));
  const data = table(rows, { units: { close: "USD" } });
  expect(() => normalize(data, { y: "close,volume", chart: "line" })).toThrow(
    /matching units/,
  );
  const f = normalize(data);
  expect(f.view).toBe("table");
  expect(f.table.units!.volume).toBe("");
});

// -------------------------------------------------------------------- dates

test("times without an offset are UTC on every computer", () => {
  // Date.parse would read these in the local zone and move them a month.
  const rows = [
    { time: "2024-01-31 22:00", n: 1 },
    { time: "2024-01-31T02:00", n: 2 },
  ];
  expect(
    normalize(table(rows), { bucket: "month", y: "n" }).table.rows,
  ).toEqual([{ time: "2024-01", n: 3 }]);
  expect(coordinate("2024-01-31 22:00")).toBe(Date.UTC(2024, 0, 31, 22));
  expect(coordinate("2024-02-30")).toBeNull();
  expect(() =>
    normalize(table([{ date: "2024-02-30", n: 1 }]), { bucket: "day", y: "n" }),
  ).toThrow(/ISO date/);
});
test("a daily bar stamped at local midnight stays in its own month", () => {
  const rows = [
    { timestamp: "2024-02-01T00:00:00+09:00", n: 1 },
    { timestamp: "2024-01-31T00:00:00-05:00", n: 2 },
  ];
  expect(
    normalize(table(rows), { bucket: "month", y: "n" }).table.rows,
  ).toEqual([
    { timestamp: "2024-01", n: 2 },
    { timestamp: "2024-02", n: 1 },
  ]);
});
test("time order survives offsets, nanoseconds, quarters and month names", () => {
  const sorted = (key: string, values: string[]) =>
    normalize(table(values.map((v, n) => ({ [key]: v, n }))), {
      x: key,
      y: "n",
    }).table.rows.map((r) => r[key]);
  // The clocks go back. 01:30 happens twice.
  expect(
    sorted("timestamp", [
      "2026-11-01T01:00:00-05:00",
      "2026-11-01T01:30:00-04:00",
    ]),
  ).toEqual(["2026-11-01T01:30:00-04:00", "2026-11-01T01:00:00-05:00"]);
  expect(
    sorted("ts_event", [
      "2026-01-01T00:00:00.5Z",
      "2026-01-01T00:00:00.123456789Z",
      "2026-01-01T00:00:00.123456788Z",
    ]),
  ).toEqual([
    "2026-01-01T00:00:00.123456788Z",
    "2026-01-01T00:00:00.123456789Z",
    "2026-01-01T00:00:00.5Z",
  ]);
  expect(sorted("period", ["Q1 2025", "Q4 2024", "Q2 2025"])).toEqual([
    "Q4 2024",
    "Q1 2025",
    "Q2 2025",
  ]);
  expect(sorted("month", ["Mar", "Jan", "Feb"])).toEqual(["Jan", "Feb", "Mar"]);
  expect(sorted("date", ["1/15/2024", "12/31/2023"])).toEqual([
    "12/31/2023",
    "1/15/2024",
  ]);
  // Any column of months counts, whatever it is called.
  expect(sorted("fiscal_end", ["2024-06", "2024-03"])).toEqual([
    "2024-03",
    "2024-06",
  ]);
});
test("ambiguous or unreadable dates are never silently reordered", () => {
  const unclear = table([
    { date: "3/4/2024", n: 1 },
    { date: "2/5/2024", n: 2 },
  ]);
  expect(normalize(unclear, { y: "n" }).view).toBe("table");
  expect(() => normalize(unclear, { y: "n", transform: "return" })).toThrow(
    /YYYY-MM-DD/,
  );
  // Both readings of this file give the same order, so it can be drawn.
  const settled = table([
    { date: "1/1/2024", n: 1 },
    { date: "2/1/2024", n: 2 },
  ]);
  expect(normalize(settled, { y: "n" }).view).toBe("line");
  const words = normalize(
    table([
      { date: "2024-02-01", n: 1 },
      { date: "Total", n: 3 },
      { date: "2024-01-01", n: 2 },
    ]),
    { y: "n" },
  );
  expect(words.table.rows.map((r) => r.n)).toEqual([1, 3, 2]);
  expect(notes(words.table)).toContain("source order");
});
test("rows without a date neither lead a series nor get drawn", () => {
  const f = normalize(
    table([
      { date: null, n: 900 },
      { date: "2024-01-02", n: 20 },
      { date: "2024-01-01", n: 10 },
    ]),
    { y: "n", transform: "return" },
  );
  expect(f.table.rows).toEqual([
    { date: "2024-01-01", n: null },
    { date: "2024-01-02", n: 100 },
  ]);
  expect(f.table.notes![0]).toContain("1 row without date");
});
test("date filters cover the whole period they name", () => {
  const data = table([
    { at: "2024-12-30T00:00:00-05:00", n: 1 },
    { at: "2024-12-31T20:30:00-05:00", n: 2 },
    { at: "2025-01-01T09:00:00-05:00", n: 3 },
  ]);
  const kept = (rule: string) =>
    normalize(data, { where: [rule], chart: "table" }).table.rows.map(
      (r) => r.n,
    );
  expect(kept("at<=2024-12-31")).toEqual([1, 2]);
  expect(kept("at>2024-12-31")).toEqual([3]);
  expect(kept("at=2024-12")).toEqual([1, 2]);
  expect(kept("at>=2025")).toEqual([3]);
  expect(kept("at!=2024-12-31")).toEqual([1, 3]);
});
test("filters compare like with like", () => {
  const data = table([
    { name: "a1", v: "5" },
    { name: "a01", v: "N/A" },
    { name: "b", v: "20" },
  ]);
  const kept = (rule: string) =>
    normalize(data, { where: [rule], chart: "table" }).table.rows.map(
      (r) => r.name,
    );
  expect(kept("v>10")).toEqual(["b"]);
  expect(kept("name=a1")).toEqual(["a1"]);
  expect(kept("name!=a1")).toEqual(["a01", "b"]);
});
test("sorting keeps missing values and labels last in both directions", () => {
  const data = table([
    { k: "a", v: "n/a" },
    { k: "b", v: 9 },
    { k: "c", v: null },
    { k: "d", v: 10 },
  ]);
  const by = (sort: string) =>
    normalize(data, { sort, chart: "table" }).table.rows.map((r) => r.k);
  expect(by("v")).toEqual(["b", "d", "a", "c"]);
  expect(by("-v")).toEqual(["d", "b", "a", "c"]);
});

// ------------------------------------------------------------- calculations

const long = table([
  { symbol: "A", date: "2024-01-01", close: 10 },
  { symbol: "A", date: "2024-01-02", close: 11 },
  { symbol: "B", date: "2024-01-01", close: 500 },
  { symbol: "B", date: "2024-01-02", close: 400 },
]);
test("one line never joins two symbols", () => {
  const auto = normalize(long);
  expect([auto.view, auto.x]).toEqual(["table", "date"]);
  expect(auto.table.notes![0]).toContain("mix 2 symbol values");
  for (const o of [
    { transform: "return", y: "close" },
    { moving: "2", y: "close", chart: "line" },
    { chart: "line", y: "close" },
    { bucket: "month", aggregate: "last", y: "close" },
  ])
    expect(() => normalize(long, o)).toThrow(/--by symbol/);
  const wide = normalize(long, {
    by: "symbol",
    y: "close",
    transform: "return",
  });
  expect(wide.view).toBe("line");
  expect(wide.table.rows[1].A).toBeCloseTo(10, 10);
  expect(wide.table.rows[1].B).toBeCloseTo(-20, 10);
  expect(
    normalize(long, { where: ["symbol=A"], chart: "line" }).table.rows,
  ).toHaveLength(2);
  // Two symbols in one month is not one candle.
  const bars = table(
    long.rows.map((r) => ({
      ...r,
      open: r.close,
      high: r.close,
      low: r.close,
    })),
  );
  expect(() => normalize(bars, { bucket: "month" })).toThrow(/--by symbol/);
  expect(() => normalize(bars, { chart: "candle" })).toThrow(/--by symbol/);
});
test("a snapshot of symbols on one date is ranked by symbol", () => {
  const f = normalize(
    table([
      { date: "2024-01-01", symbol: "A", gain: 1 },
      { date: "2024-01-01", symbol: "B", gain: 3 },
    ]),
  );
  expect([f.x, f.view]).toEqual(["symbol", "rank"]);
});
test("pivots and groups report rows they collapse or leave out", () => {
  const f = normalize(
    table([
      ...long.rows,
      { symbol: "A", date: "2024-01-02", close: 99 },
      { symbol: null, date: "2024-01-02", close: 7 },
    ]),
    { by: "symbol", y: "close" },
  );
  expect(f.table.rows[1]).toEqual({ date: "2024-01-02", A: 99, B: 400 });
  expect(f.table.notes![0]).toContain("1 row repeated a date and symbol");
  expect(notes(f.table)).toContain("1 row had no date or symbol");
  const g = normalize(
    table([
      { region: "EU", sales: 5 },
      { region: "EU", sales: null },
    ]),
    { group: "region", y: "sales" },
  );
  expect(g.table.rows).toEqual([{ region: "EU", sales: 5 }]);
  expect(notes(g.table)).toContain("1 missing value left out");
});
test("a category does not inherit the unit of a column with its name", () => {
  const f = normalize(
    table(
      [
        { date: "2024-01-01", kind: "volume", amount: 4, volume: 1 },
        { date: "2024-01-02", kind: "volume", amount: 5, volume: 1 },
      ],
      { units: { volume: "shares" } },
    ),
    { by: "kind", y: "amount" },
  );
  expect(f.table.units!.volume).toBe("");
});
test("rates are not added up by default", () => {
  const data = table(
    [
      { date: "2024-01-01", rate: 4 },
      { date: "2024-01-02", rate: 5 },
    ],
    { units: { rate: "%" } },
  );
  expect(() => normalize(data, { bucket: "month", y: "rate" })).toThrow(
    /no meaning/,
  );
  expect(
    normalize(data, { bucket: "month", y: "rate", aggregate: "mean" }).table
      .rows[0].rate,
  ).toBe(4.5);
});
test("percentages are not compounded a second time", () => {
  const data = table(
    [
      { date: "2024-01-01", A: 0 },
      { date: "2024-01-02", A: 4 },
      { date: "2024-01-03", A: 5 },
    ],
    { units: { A: "percent" }, y: ["A"] },
  );
  for (const method of ["return", "drawdown", "index"])
    expect(() => normalize(data, { transform: method })).toThrow(
      /already a percentage/,
    );
  const f = normalize(data, { transform: "change" });
  expect(f.table.rows.map((r) => r.A)).toEqual([null, 4, 1]);
  expect(f.table.units!.A).toBe("pp");
});
test("returns from a loss are empty, not reversed", () => {
  // From -100 to 50 is an improvement. The plain ratio says -150%.
  expect(transform([-100, 50, 75], "return")).toEqual([null, null, 50]);
  expect(() => transform([-5, 5], "index")).toThrow(/zero or below/);
  const f = normalize(
    table([
      { year: "2023", income: -100 },
      { year: "2024", income: 50 },
      { year: "2025", income: 75 },
    ]),
    { transform: "return" },
  );
  expect(f.table.notes![0]).toContain("1 return from a zero or negative base");
});
test("rolling statistics match a direct calculation after a spike", () => {
  expect(transform([1e9, 1, 1, 1], "std:3")[3]).toBe(0);
  expect(transform([1e9, 1, 1, 1], "zscore:3")[3]).toBeNull();
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const vals = Array.from({ length: 400 }, () => {
    const r = random();
    return r < 0.05 ? null : r > 0.97 ? r * 1e8 : r * 10;
  });
  for (const n of [1, 2, 7, 50, 400]) {
    const got = transform(vals, "std:" + n),
      average = transform(vals, "sma:" + n);
    vals.forEach((_, i) => {
      const w = vals.slice(Math.max(0, i - n + 1), i + 1);
      if (w.length < n || w.includes(null)) {
        expect([got[i], average[i]]).toEqual([null, null]);
        return;
      }
      const v = w as number[],
        m = v.reduce((a, b) => a + b, 0) / n,
        sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / n);
      expect(Math.abs(average[i]! - m)).toBeLessThan(1e-9 * (1 + Math.abs(m)));
      expect(Math.abs(got[i]! - sd)).toBeLessThan(1e-7 * (1 + sd));
    });
  }
});
test("calculations prefer a column over the number it looks like", () => {
  const f = normalize(
    table([{ company: "A", "2023": 10, "2024": 14 }], {
      units: { "2023": "USD", "2024": "USD" },
    }),
    { calc: ["growth=2024-2023"], chart: "table" },
  );
  expect(f.table.rows[0].growth).toBe(4);
  expect(f.table.units!.growth).toBe("USD");
  // Repeating a field must not transform it twice.
  expect(
    normalize(
      table([
        { date: "2024-01-01", v: 100 },
        { date: "2024-01-02", v: 110 },
      ]),
      { y: "v,v", transform: "change" },
    ).table.rows[1].v,
  ).toBe(10);
});
test("indexed series with different starting dates say so", () => {
  const f = normalize(
    table([
      { date: "2024-01-01", A: 10, B: null },
      { date: "2024-01-02", A: 20, B: 5 },
      { date: "2024-01-03", A: 30, B: 10 },
    ]),
    { y: "A,B", transform: "index" },
  );
  expect(f.table.notes![0]).toContain("own first date");
});
test("moving averages need time order, and trimmed rows are counted", () => {
  const data = table([
    { date: "2024-01-01", v: 1 },
    { date: "2024-01-02", v: 3 },
    { date: "2024-01-03", v: 2 },
  ]);
  expect(() =>
    normalize(data, { y: "v", moving: "2", chart: "line", sort: "-v" }),
  ).toThrow(/time order/);
  expect(notes(normalize(data, { y: "v", top: 2 }).table)).toContain(
    "First 2 of 3 rows",
  );
});
test("a series correlates with itself at exactly one", () => {
  const rows = [0.1, 0.7, 0.3, 0.9, 0.2].map((a, i) => ({
    a: a / 3,
    b: i / 7,
  }));
  const m = correlation(rows, ["a", "b"]).rows;
  expect([m[0].a, m[1].b]).toEqual([1, 1]);
});

// -------------------------------------------------------------------- input

test("long integers keep every digit", () => {
  const text =
    '[{"id":1734273000123456789,"n":5,"s":"\\"1734273000123456789"},{"id":1734273000123456788,"n":6,"s":"x"}]';
  const rows = parseTable(text);
  expect(rows[0]).toEqual({
    id: "1734273000123456789",
    n: 5,
    s: '"1734273000123456789',
  });
  expect(
    normalize(table(rows), { sort: "id", chart: "table" }).table.rows[0].n,
  ).toBe(6);
});
test("inputs that would lose data are refused with a remedy", () => {
  expect(() =>
    parseTable('{"dates":["2024-01-01","2024-01-02"],"values":[1,2]}'),
  ).toThrow(/parallel lists/);
  expect(() => parseTable("date;close\n2024-01-01;1,5")).toThrow(/semicolons/);
  expect(parseTable('[{"a":" ","b":1}]')[0].a).toBeNull();
});
test("a joined file brings its units and reports misses", async () => {
  const path = join(tmpdir(), `tape-units-${process.pid}.csv`);
  try {
    await Bun.write(path, "id,cost,rate\nA,$5,3%\nB,$6,4%\n");
    expect((await local(path)).units).toEqual({ cost: "$", rate: "%" });
  } finally {
    await rm(path, { force: true });
  }
  const left = table([
    { id: "A", v: 1 },
    { id: "B", v: 2 },
    { id: "", v: 3 },
  ]);
  const right = table(
    [
      { id: "A", v: 9 },
      { id: "", v: 8 },
    ],
    { units: { v: "%" }, notes: ["From a file."] },
  );
  const j = merge(left, right, "id");
  expect(j.rows.map((r) => r["right.v"])).toEqual([9, null, null]);
  expect(j.units).toEqual({ "right.v": "%" });
  expect(notes(j)).toContain("1 matched rows · exact left join · 2 unmatched");
  expect(notes(j)).toContain("From a file.");
});
test("changing a chart keeps its caveats, exact dates and true units", () => {
  const guidance = replot(replay("guidance"), { chart: "table" }).figure!;
  expect(guidance.table.units).toEqual({
    Guided: "USD",
    Reported: "USD",
    Deviation: "%",
    Range: "",
  });
  const base = replay("banks");
  const report = replot(
    {
      ...base,
      replay: false,
      kind: "facts",
      notes: ["Fiscal periods, latest filings."],
      rows: base.rows.map((r) => ({
        ...r,
        dates: base.dates.map((d) => d + "-28"),
      })),
    },
    { chart: "table" },
  ).figure!;
  expect(report.table.notes).toContain("Fiscal periods, latest filings.");
  expect(report.table.rows[0]["GS period end"]).toBe(base.dates[0] + "-28");
  expect(report.y).toEqual(["GS", "MS", "JPM"]);
});
test("refused charts still render as bounded tables", () => {
  const text = draw(plotted(long), 80, 24, 1).text();
  expect(text).toContain("The rows mix 2 symbol values");
  expect(text).not.toMatch(/undefined|NaN/);
});

// --------------------------------------------------------------- Public.com

const ask = (
  resource: string,
  params: Record<string, string>,
  more: object = {},
) => pub.load({ resource, params, limit: 100, run: true, ...more });
const quote = (symbol: string, type: string, more = {}) => ({
  instrument: { symbol, type },
  last: "10",
  bid: "9",
  ask: "11",
  previousClose: "9.5",
  oneDayChange: { change: "0.5", percentChange: "5.26" },
  ...more,
});
test("small prices keep their digits, and an empty book has no midpoint", async () => {
  respond(() => ({
    quotes: [
      quote("SHIB", "CRYPTO", { bid: "0.00000812", ask: "0.00000815" }),
      quote("BTC", "CRYPTO", { bid: "95000.11", ask: "95000.12" }),
      quote("XYZ", "EQUITY", { bid: "0", ask: "0" }),
    ],
  }));
  const t = await ask("quotes", { symbol: "CRYPTO:SHIB,CRYPTO:BTC,XYZ" });
  expect(t.rows.map((r) => [r.mid, r.spread])).toEqual([
    [0.000008135, 3e-8],
    [95000.115, 0.01],
    [null, null],
  ]);
});
test("index levels are points, and mixed quotes claim no currency", async () => {
  respond(() => ({ quotes: [quote("SPX", "INDEX")] }));
  const one = await ask("quotes", { symbol: "INDEX:SPX" });
  expect(one.units!.last).toBe("points");
  respond(() => ({ quotes: [quote("SPX", "INDEX"), quote("A", "EQUITY")] }));
  const two = await ask("quotes", { symbol: "INDEX:SPX,A" });
  expect(two.units!.last).toBe("");
});
test("quotes explain a last price that disagrees with the daily change", async () => {
  // Shape seen in a saved after-hours snapshot.
  respond(() => ({
    quotes: [
      quote("XLF", "EQUITY", {
        last: "55.517",
        previousClose: "55.97",
        oneDayChange: { change: "-0.54", percentChange: "-0.96" },
      }),
      quote("OK", "EQUITY"),
    ],
  }));
  expect(notes(await ask("quotes", { symbol: "XLF,OK" }))).toContain(
    "For 1 of 2, last minus previous close differs",
  );
});
const bar = (timestamp: string, close: string, more = {}) => ({
  timestamp,
  open: close,
  high: close,
  low: close,
  close,
  volume: 5,
  ...more,
});
test("bars state what gain means, where history starts and the period's end", async () => {
  respond(() => ({
    previousClosePrice: "100",
    totalGainLoss: "8",
    regularMarket: {
      bars: [
        bar("2026-11-01T01:00:00-05:00", "110", { gainAmount: "8" }),
        bar("2026-11-01T01:30:00-04:00", "104", { gainAmount: "4" }),
      ],
    },
  }));
  const t = await ask("bars", {
    symbol: "XYZ",
    start: "2026-10-01",
    period: "3M",
  });
  expect(t.rows.map((r) => r.close)).toEqual([104, 110]);
  expect(notes(t)).toContain("bars begin 2026-11-01, after the requested");
  expect(notes(t)).toContain("They are not changes per bar");
  expect(t.meta).toMatchObject({ period_gain: 8, close_change_percent: 10 });
});
test("damaged provider rows are errors, not gaps", async () => {
  respond(() => ({ quotes: [quote("A", "EQUITY"), null] }));
  await expect(ask("quotes", { symbol: "A,B" })).rejects.toThrow("damaged");
  respond(() => ({ regularMarket: { bars: [{ close: "4" }] } }));
  await expect(ask("bars", { symbol: "A" })).rejects.toThrow("no time");
});
test("closing price comparisons mark index points and dropped sessions", async () => {
  respond((url) => ({
    regularMarket: {
      bars: url.pathname.includes("/SPX/")
        ? [bar("2026-01-02T00:00:00-05:00", "6000")]
        : [
            bar("2026-01-02T00:00:00-05:00", "10"),
            bar("2026-01-05T00:00:00-05:00", "11"),
          ],
    },
  }));
  const t = await ask("compare", { symbol: "INDEX:SPX,A", basis: "close" });
  expect(t.units).toEqual({ SPX: "points", A: "USD" });
  expect(notes(t)).toContain("Left out 1 times not shared");
  expect(() => normalize(t, { chart: "line" })).toThrow(/matching units/);
});
const contract = (
  root: string,
  side: "C" | "P",
  strike: number,
  iv: string,
  delta: string | null,
  interest = 1,
) =>
  quote(
    `${root}270115${side}${String(strike * 1000).padStart(8, "0")}`,
    "OPTION",
    {
      openInterest: interest,
      optionDetails: {
        strikePrice: String(strike),
        greeks: { impliedVolatility: iv, delta },
      },
    },
  );
test("two contract roots at one strike add interest but never mix volatility", async () => {
  respond(() => ({
    calls: [
      contract("SPX", "C", 100, "0.9", "0.5", 7),
      contract("SPXW", "C", 100, "0.2", "0.5", 5),
      contract("SPXW", "C", 110, "0.21", "0.3", 2),
    ],
    puts: [],
  }));
  const params = { symbol: "INDEX:SPX", expiry: "2027-01-15" };
  const oi = await ask("open-interest", params);
  expect(oi.rows.map((r) => r.call_open_interest)).toEqual([12, 2]);
  const smile = await ask("volatility-smile", params);
  expect(smile.rows.map((r) => r.call_iv)).toEqual([0.2, 0.21]);
  expect(notes(smile)).toContain("Several contract roots");
});
test("a surface drops options that stopped trading today", async () => {
  respond((url) =>
    url.pathname.endsWith("option-expirations")
      ? { expirations: ["2026-12-30", "2027-01-15"] }
      : {
          calls: [contract("SPY", "C", 700, "0.2", "0.5")],
          puts: [contract("SPY", "P", 700, "0.3", null)],
        },
  );
  // 5:49 PM in New York, when expired contracts reported 650% volatility.
  setSystemTime(new Date("2026-12-30T22:49:00Z"));
  const late = await ask("volatility-surface", { symbol: "SPY" });
  expect(late.y).toEqual(["2027-01-15"]);
  expect(notes(late)).toContain("Left out 2026-12-30");
  expect(notes(late)).toContain("1 cells are empty because a delta");
  setSystemTime(new Date("2026-12-30T18:00:00Z"));
  const open = await ask("volatility-term", { symbol: "SPY" });
  expect(open.rows.map((r) => r.expiry)).toEqual(["2026-12-30", "2027-01-15"]);
});
test("Greeks and event contracts name what is missing", async () => {
  respond(() => ({
    greeks: [{ symbol: "XYZ270115C00100000", greeks: { delta: "0.5" } }],
  }));
  expect(
    notes(
      await ask("greeks", { symbol: "XYZ270115C00100000,XYZ270115P00100000" }),
    ),
  ).toContain("No Greeks returned for XYZ270115P00100000");
  respond((url) =>
    url.pathname.includes("/details/")
      ? {
          outcomes: Array.from({ length: 10 }, (_, i) => ({
            title: "Outcome " + i,
            contracts: [{ predictedOutcome: "YES", symbol: "K.E-" + i }],
          })),
        }
      : { charts: [{ symbol: "K.E-0-EVENTCONTRACT", bars: [bar("t1", "1")] }] },
  );
  expect(notes(await ask("event-bars", { symbol: "K.E" }))).toContain("2 more");
});
test("bond pages drop repeats and admit when more remain", async () => {
  respond((url) => ({
    last: false,
    content: [
      { cusip: "SAME" },
      { cusip: "P" + url.searchParams.get("pageNumber") },
    ],
  }));
  const t = await ask("bonds", {}, { maxPages: 2 });
  expect(t.rows.map((r) => r.cusip)).toEqual(["SAME", "P0", "P1"]);
  expect(notes(t)).toContain("More bonds are available");
  expect(notes(t)).toContain("Removed 1 bonds repeated");
  expect(t.meta!.partial).toBe(true);
  respond(() => ({ last: true, content: [{ cusip: "ONE" }] }));
  expect((await ask("bonds", {})).meta!.partial).toBe(false);
});
test("cash flow with withdrawals gets a chart that can show them", async () => {
  const move = (subType: string, direction: string) => ({
    type: "MONEY_MOVEMENT",
    subType,
    direction,
    netAmount: "5",
    timestamp: "2026-12-02T00:00:00Z",
  });
  respond(() => ({
    transactions: [move("DEPOSIT", "INCOMING"), move("WITHDRAWAL", "OUTGOING")],
  }));
  const t = await ask("cash-flow", {});
  expect([t.chart, t.y]).toEqual(["bar", ["deposits", "withdrawals"]]);
  expect(normalize(t).view).toBe("bar");
});

// ---------------------------------------------------------------- Databento

const stream = (...rows: object[]) =>
  new Response(rows.map((r) => JSON.stringify(r) + "\n").join(""));
const databento = (records: object[]) =>
  respond((url) =>
    url.pathname.endsWith("get_range")
      ? stream(...records)
      : url.pathname.endsWith("get_cost")
        ? 0.01
        : records.length,
  );
const pull = (resource: string, params: Record<string, string>) =>
  db.load({ resource, params, limit: 100, run: true, maxCost: 1 });
const span = { start: "2026-12-15", end: "2026-12-16" };
test("a withdrawn open interest value is not reported", async () => {
  const stat = (symbol: string, quantity: string, update_action: number) => ({
    hd: { ts_event: "2026-12-15T11:00:00Z", publisher_id: 1, instrument_id: 1 },
    symbol,
    stat_type: 9,
    quantity,
    update_action,
  });
  databento([
    stat("SPY   261218C00680000", "50", 1),
    stat("SPY   261218C00690000", "70", 1),
    stat("SPY   261218C00690000", "70", 2),
  ]);
  const t = await pull("open-interest", { symbol: "SPY", ...span });
  expect(t.rows).toEqual([{ strike: 680, calls: 50, puts: null }]);
  expect(Date.parse(String(t.meta!.retrieved_at))).not.toBeNaN();
});
test("only prices are labelled in dollars", async () => {
  const stat = (stat_type: number, price: string) => ({
    ts_recv: "2026-12-15T11:00:00Z",
    hd: { publisher_id: 1, instrument_id: 1 },
    symbol: "A",
    stat_type,
    price,
  });
  const params = { symbol: "A", dataset: "XNAS.ITCH", ...span };
  databento([stat(14, "0.25")]);
  const vol = await pull("statistics", { ...params, stat: "volatility" });
  expect(vol.units!.price).toBeUndefined();
  databento([stat(11, "9")]);
  const close = await pull("statistics", { ...params, stat: "close_price" });
  expect(close.units!.price).toBe("USD");
});
test("depth from two symbols is not one heatmap", async () => {
  databento(
    ["A", "B"].map((symbol, i) => ({
      ts_recv: "2026-12-15T11:00:0" + i + "Z",
      hd: { publisher_id: 1, instrument_id: i },
      symbol,
      levels: [{ bid_px: "0.1", ask_px: "0.2", bid_sz: 1, ask_sz: 2 }],
    })),
  );
  const t = await pull("mbp-10", {
    symbol: "A,B",
    dataset: "XNAS.ITCH",
    ...span,
  });
  expect(t.chart).toBe("table");
  expect(t.rows[0].mid).toBe(0.15);
});
test("rescinded factors and several listings are not charted together", async () => {
  const factor = (exchange: string, status: string) => ({
    ex_date: "2026-01-02",
    symbol: "A",
    exchange,
    isin: "X",
    factor: 0.5,
    status,
  });
  const params = { symbol: "A", license: "confirmed", ...span };
  respond(() => stream(factor("Q", "A"), factor("Q", "R")));
  const voided = await pull("adjustment-factors", params);
  expect([voided.chart, notes(voided).includes("status=A")]).toEqual([
    "table",
    true,
  ]);
  respond(() => stream(factor("Q", "A"), factor("N", "A")));
  expect(notes(await pull("adjustment-factors", params))).toContain(
    "2 listings",
  );
});

// ------------------------------------------------------- Financial Datasets

const fetchFd = (resource: string, params: Record<string, string>) =>
  fd.load({ resource, params, limit: 10, run: true });
const item = (ticker: string, report_period: string, currency: string) => ({
  ticker,
  report_period,
  period: "annual",
  currency,
  revenue: 100,
});
test("pivoted companies keep their own currencies", async () => {
  respond(() => ({
    search_results: [
      item("AAPL", "2025-12-31", "USD"),
      item("TSM", "2025-12-31", "TWD"),
      item("AAPL", "2024-12-31", "USD"),
      item("TSM", "2024-12-31", "TWD"),
    ],
  }));
  const t = await fetchFd("line-items", {
    tickers: "AAPL,TSM",
    line_items: "revenue",
    pivot: "ticker",
  });
  expect(t.units).toEqual({ AAPL: "USD", TSM: "TWD" });
  expect(notes(t)).toContain("different units: AAPL USD, TSM TWD");
  expect(normalize(t).view).toBe("table");
  expect(normalize(t, { transform: "index", chart: "line" }).view).toBe("line");
});
test("two central banks that never share a date are not one line", async () => {
  respond(() => ({
    [fd.describe("macro/interest-rates").root[0]]: [
      { bank: "FED", date: "2025-01-29", rate: 4.5 },
      { bank: "ECB", date: "2025-02-05", rate: 2.75 },
      { bank: "FED", date: "2025-03-19", rate: 4.5 },
      { bank: "ECB", date: "2025-03-12", rate: 2.5 },
    ],
  }));
  const t = await fetchFd("macro/interest-rates", { bank: "FED" });
  expect(t.chart).toBe("table");
  expect(notes(t)).toContain("The rows mix 2 bank values");
});
test("share counts are not dollars, and every measure has its unit", async () => {
  respond(() => ({
    income_statements: [
      {
        ...item("AAPL", "2025-09-27", "USD"),
        gross_profit: 40,
        weighted_average_shares: 15e9,
      },
    ],
  }));
  const t = await fetchFd("income", { ticker: "AAPL", period: "annual" });
  expect(t.units).toMatchObject({
    revenue: "USD",
    gross_profit: "USD",
    weighted_average_shares: "shares",
  });
  expect(Date.parse(String(t.meta!.retrieved_at))).not.toBeNaN();
});
