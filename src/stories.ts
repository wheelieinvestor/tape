import {
  color as c,
  demos,
  type Demo,
  type Report,
  type Mark,
  type Value,
  num,
  money,
  quarters,
  quarter,
  yearly,
  series,
} from "./model";
import samples from "../data/replays.json";
import type { Dataset, Ipo } from "./datasets";
const billion = 1e9;
const base = "https://x.com/virattt/status/";
export const posts: Record<Demo, string> = {
  ipo: base + "2138370849149501786",
  guidance: base + "2137660815683580238",
  banks: base + "2137234005321810405",
  hedges: base + "2136511002900345060",
  fair: base + "2134729131942109604",
};
// Pixel heights before the scale change at 3.38s, then the last three at 6.05s.
// These are visual estimates. Only the named callouts and visible counters
// were printed in the source. Skipped counter frames stay null.
const heights = [
  31, 35, 39, 150, 112, 115, 21, 80, 49, 205, 35, 55, 63, 101, 84, 236, 94, 224,
  416, 133, 24, 118, 39, 70, 4, 42, 48, 63, 94, 125, 35, 101, 112, 125, 143,
  125, 70, 314, 112, 73, 55, 150, 433, 338, 479, 552, 479, 503, 31, 24, 31, 39,
  21, 101, 142, 31, 63, 101, 67, 70, 220, 94, 213, 161, 112, 660, 16, 353,
];
const counter = [
  26,
  65,
  95,
  152,
  null,
  222,
  243,
  271,
  309,
  null,
  367,
  398,
  429,
  498,
  547,
  null,
  677,
  758,
  818,
  888,
  918,
  981,
  null,
  1038,
  1045,
  1076,
  1112,
  1146,
  1163,
  1211,
  1241,
  1289,
  1325,
  1383,
  1433,
  1474,
  1494,
  1554,
  1586,
  1625,
  1649,
  1686,
  1759,
  1827,
  1919,
  2017,
  2118,
  2203,
  2227,
  2252,
  2277,
  2288,
  2316,
  2344,
  2377,
  2402,
  2437,
  2479,
  2513,
  2558,
  2613,
  2662,
  2725,
  2757,
  2783,
  2828,
  null,
  2865,
];
const milestones: [number, string, number][] = [
  [9, "Facebook", 81],
  [18, "Alibaba", 168],
  [37, "Uber", 76],
  [47, "Rivian", 68],
  [65, "SpaceX", 1770],
  [67, "Anthropic", 1030],
];
function ipoChart(
  dates: string[],
  values: number[],
  counts: Value[],
  marks: Mark[],
  notes: string[],
  replay = false,
): Report {
  const first = dates[0].slice(0, 4),
    count = num(counts.at(-1)!);
  return {
    kind: "ipo",
    question: demos.ipo,
    replay,
    source: replay
      ? posts.ipo
      : "https://docs.financialdatasets.ai/api/ipos/valuations",
    subject: "US IPOs since " + first,
    api: "IPO Valuations",
    params: "filing_date_gte=" + first + "-01-01",
    span: yearly(dates),
    count: count + (count === "1" ? " IPO" : " IPOs"),
    title: "What US companies were worth at their IPO price, by quarter",
    dates,
    rows: [series("US IPOs", "IPO price × shares outstanding", c.lime, values)],
    marks,
    counts,
    notes,
    duration: replay ? 7983 : 6000,
  };
}
export function liveIpos(
  items: Ipo[],
  since: number,
  until: number,
  ticker?: string,
): Report {
  if (!items.length) throw new Error("No IPO valuations for that request.");
  const latest = items.reduce((a, b) => (a.date > b.date ? a : b));
  const n =
    (Math.min(until, Number(latest.date.slice(0, 4))) - since) * 4 +
    Math.ceil(Number(latest.date.slice(5, 7)) / 3);
  const dates = quarters(since, n);
  const totals = dates.map(() => 0),
    counts = dates.map(() => 0);
  const index = (x: Ipo) =>
    (Number(x.date.slice(0, 4)) - since) * 4 +
    Math.floor((Number(x.date.slice(5, 7)) - 1) / 3);
  const biggest = new Map<number, Ipo>();
  for (const x of items) {
    const i = index(x);
    if (i < 0 || i >= n) throw new Error("IPO filing outside requested range.");
    totals[i] += x.value;
    counts[i]++;
    if (x.value > (biggest.get(i)?.value ?? 0)) biggest.set(i, x);
  }
  for (let i = 1; i < n; i++) counts[i] += counts[i - 1];
  const leaders = [...biggest.values()].sort((a, b) => b.value - a.value);
  const marks = leaders.slice(0, 6).map((x, j) => ({
    i: index(x),
    tone: j % 2 ? c.red : c.blue,
    name: x.ticker || x.name.slice(0, 10),
    value: x.value,
  }));
  const top = leaders[0],
    peak = totals.indexOf(Math.max(...totals));
  const notes = [
    `${top.ticker || top.name} IPO · ${money(top.value)} in ${quarter(top.date)}${top.price == null ? "" : " at " + money(top.price) + " per share"}.`,
    ticker || items.length === 1
      ? top.stepUp === null
        ? "No comparable private-round price is available."
        : `The offer price was ${top.stepUp.toFixed(2)}× the split-adjusted price of the last comparable round${top.roundDate ? " (" + top.roundDate + ")" : ""}.`
      : `The largest quarter was ${quarter(dates[peak])}, with ${money(totals[peak])} of combined valuations.`,
  ];
  const report = ipoChart(dates, totals, counts, marks, notes);
  if (ticker && items.length === 1) {
    report.dates = [dates[peak]];
    report.counts = [1];
    report.marks![0].i = 0;
    report.rows[0].values = [totals[peak]];
    report.span = quarter(top.date);
  }
  if (ticker) {
    report.subject = top.name + " at IPO";
    report.params = "ticker=" + ticker;
    report.title = "Valuation at the IPO price";
    report.rows[0].name = ticker;
  }
  return report;
}
export function replay(kind: Demo): Report {
  if (kind === "ipo") {
    const values = heights.map(
      (h, i) => Math.round(h / (i < 65 ? 1.82 : 0.342)) * billion,
    );
    const marks = milestones.map(([i, name, v], j) => ({
      i,
      name,
      value: v * billion,
      tone: j % 2 ? c.red : c.blue,
    }));
    return ipoChart(
      quarters(2010, 68),
      values,
      counter,
      marks,
      [
        "At $1.77T, SpaceX alone topped the combined IPO valuations of 2021.",
        "Anthropic priced at $83, 1.4× its private round five months earlier.",
      ],
      true,
    );
  }
  const sample = samples[kind];
  const data = {
    dates: sample.dates,
    series: sample.series.map((values: Value[], j: number) =>
      values.map((v) =>
        v === null || (kind === "guidance" && j >= 2) ? v : v * billion,
      ),
    ),
  };
  return specialized(
    kind,
    data,
    { guidance: "NVDA", hedges: "KO", fair: "GS", banks: "" }[kind],
    true,
  );
}
const brands: Record<string, string> = {
  NVDA: "Nvidia",
  GS: "Goldman Sachs",
  KO: "Coca-Cola",
  MSFT: "Microsoft",
  AAPL: "Apple",
  AMZN: "Amazon",
  GOOGL: "Alphabet",
  TSLA: "Tesla",
  META: "Meta",
};
export function specialized(
  kind: Exclude<Demo, "ipo">,
  data: Dataset,
  ticker: string,
  replay = false,
): Report {
  const { dates, series: rows } = data,
    [a, b, d, classes] = rows,
    n = dates.length;
  if (n === 0 || rows.some((row) => row.length !== n))
    throw new Error("No aligned data available.");
  const name = brands[ticker] ?? ticker,
    owner = name + (name.endsWith("s") ? "'" : "'s");
  const common = {
    kind,
    question: demos[kind],
    replay,
    source: replay ? posts[kind] : "Financial Datasets",
    dates,
    span: yearly(dates),
    symbol: ticker,
    count: n + " quarters",
    params: "ticker=" + ticker + " period=quarterly",
    duration: 7983,
  };
  const last = quarter(dates.at(-1)!);
  if (kind === "guidance") {
    const classified = classes.filter((v) => v !== null);
    let streak = 0;
    for (let i = classified.length - 1; i >= 0 && classified[i] === 1; i--)
      streak++;
    const notes = [
      replay
        ? "Nvidia beat its range in 26 of 32 quarters, including the last 15 in a row."
        : classified.length
          ? `${name} beat its high estimate in ${classified.filter((v) => v === 1).length} of ${classified.length} comparable quarters. Current streak · ${streak}.`
          : "No completed quarters with comparable guidance ranges.",
      replay
        ? "Next up is January 2027, with guidance of $130.0B, plus or minus 3%."
        : `${dates.at(-1)} guidance was ${money(a.at(-1)!)}. ${b.at(-1) == null ? "Results are pending." : "Reported revenue was " + money(b.at(-1)!) + "."}`,
    ];
    return {
      ...common,
      duration: 7233,
      subject: owner + " revenue guidance and reported revenue",
      api: "Guidance",
      params: "metric_name=revenue revisions=true + Income Statements",
      title: `What ${name} guided before each quarter ended, and what it then reported`,
      rows: [
        series("Guided", "", c.blue, a),
        series("Reported", "", c.lime, b),
        series("Deviation", "%", c.lime, d),
        series("Range", "", c.gray, classes),
      ],
      notes,
    };
  }
  if (kind === "banks") {
    const names = ["Goldman Sachs", "Morgan Stanley", "JPMorgan"];
    const chart = names.map((x, i) =>
      series(x, ["GS", "MS", "JPM"][i], [c.blue, c.lime, c.red][i], rows[i]),
    );
    const aligned = dates.findLastIndex((_, i) =>
      rows.every((s) => s[i] != null),
    );
    const order = chart
      .slice()
      .sort((x, y) => Number(y.values[aligned]) - Number(x.values[aligned]));
    const notes = [
      aligned === -1
        ? "No common quarter for all three banks."
        : quarter(dates[aligned]) +
          " · " +
          order
            .map((x) => x.name + " " + money(x.values[aligned], 1))
            .join(", ") +
          ".",
      replay
        ? "Goldman's $7.4B in Q2 2026 matched all of 2019."
        : "The panels share a scale. Gaps indicate missing observations.",
    ];
    return {
      ...common,
      subject: "Company KPIs of Goldman Sachs, Morgan Stanley and JPMorgan",
      api: "Company KPIs",
      params: "metric_name=trading_revenue",
      count: num(rows.flat().filter((v) => v !== null).length) + " rows",
      title:
        "Equities (stock) trading revenue, every quarter since " +
        dates[0].slice(0, 4),
      shared: true,
      rows: chart,
      notes,
    };
  }
  if (kind === "hedges") {
    const total = rows.every((r) => r[n - 1] != null)
      ? money(
          rows.reduce((s, r) => s + r[n - 1]!, 0),
          1,
        )
      : null;
    return {
      ...common,
      duration: 6983,
      subject: owner + " derivatives",
      api: "Derivatives",
      span: quarter(dates[0]) + " to " + last,
      title: owner + " derivatives each quarter",
      rows: [
        series("Currencies", "moves in exchange rates", c.red, a),
        series("Interest rates", "moves in interest rates", c.blue, b),
        series("Commodities", "prices of materials and fuel", c.lime, d),
      ],
      notes: [
        total
          ? `${name} reported ${total} in notional exposure in ${last}.`
          : "Some categories were not disclosed for " + last + ".",
        replay
          ? "Currency hedges rose from $11.4B in Q4 2022 to $27.1B in Q3 2026."
          : "Notional amounts measure the size of contracts, not their fair value.",
      ],
    };
  }
  const peak = d.findIndex(
    (v) => v === Math.max(...d.map((x) => x ?? -Infinity)),
  );
  return {
    ...common,
    subject: owner + " assets at fair value",
    api: "Fair Value",
    span: quarter(dates[0]) + " to " + last,
    title:
      owner + " assets at fair value, by how each is priced (separate scales)",
    rows: [
      series("Market quotes", "Level 1", c.lime, a),
      series("Market inputs", "Level 2", c.blue, b),
      series("Its own models", "Level 3", c.red, d),
    ],
    notes: [
      d[n - 1] == null
        ? "No Level 3 value in the last period."
        : `${name} held ${money(d[n - 1])} in Level 3 assets in ${last}.`,
      replay
        ? "Level 3 assets peaked at $30.8B in Q1 2020."
        : peak === -1
          ? "No Level 3 values reported."
          : `Level 3 assets peaked at ${money(d[peak])} in ${quarter(dates[peak])} during this period.`,
    ],
  };
}
