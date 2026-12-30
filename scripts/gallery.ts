import { plotted, views } from "../src/tables";
import { makePage } from "../src/export";
import type { Report } from "../src/model";
import type { DataTable, Row } from "../src/provider";
import type { ChartOptions } from "../src/tables";
import { writeFileSync as write, mkdirSync } from "node:fs";
import { join } from "node:path";
// Build an offline release gallery using only seeded, fictional data.
const root = process.argv[2] ?? "tape-gallery";
const samples = join(root, "examples");
mkdirSync(root);
mkdirSync(samples);
const source = "Simulated data · Tape examples";
const reports: Report[] = [];
function add(
  tabLabel: string,
  table: Omit<DataTable, "source">,
  options: ChartOptions,
) {
  const r = plotted({ ...table, source }, options);
  reports.push({ ...r, tabLabel });
}
// Fixed seed for the same chart history on every run.
let state = 11077023;
const rng = () => {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  return state / 2 ** 32;
};
const normal = () =>
  Math.sqrt(-2 * Math.log(Math.max(1e-8, rng()))) *
  Math.cos(2 * Math.PI * rng());
const round = (n: number) => Math.round(n * 100) / 100;
const names = [
  "North",
  "Mesa",
  "Delta",
  "Harbor",
  "Pine",
  "Juniper",
  "Cedar",
  "Atlas",
];
const all: Row[] = [],
  bars: Row[] = [];
const dates: string[] = [];
const p = names.map(() => 100);
for (let i = 0; dates.length < 170; i++) {
  const d = new Date(Date.UTC(2025, 0, i + 2));
  if (d.getUTCDay() === 6 || !d.getUTCDay()) continue;
  dates.push(d.toISOString().slice(0, 10));
}
for (const [i, date] of dates.entries()) {
  const common =
    normal() * 0.008 -
    0.007 * (i > 52 && i < 76 ? 1 : 0) +
    0.004 * (i > 78 && i < 101 ? 1 : 0);
  const row: Row = { date };
  const prior = p[0];
  const drift = [
    0.0021, 0.0003, -0.0003, -0.0002, 0.0005, -0.0003, 0.0007, 0.0004,
  ];
  const sensitivity = [1.2, 1, 0.55, 0.1, 0.45, 1.7, -0.2, -0.7];
  for (let j = 0; j < names.length; j++) {
    const shock =
      (j === 2 && i > 72 && i < 110 ? 0.005 : 0) +
      (j === 1 && i > 120 ? 0.003 : 0);
    if (i > 0)
      p[j] *= Math.exp(
        sensitivity[j] * common + 0.012 * normal() + drift[j] + shock,
      );
    row[names[j]] = round(p[j]);
  }
  all.push(row);
  const open = round(prior * Math.exp(normal() * 0.003)),
    close = Number(row.North);
  bars.push({
    date,
    open,
    high: round(Math.max(open, close) * (1 + 0.01 * rng())),
    low: round(Math.min(open, close) * (1 - 0.01 * rng())),
    close,
    volume: Math.round(
      (1200000 + Math.abs(open - close) * 770000) * (0.5 + rng()),
    ),
  });
}
function csv(name: string, rows: Row[]) {
  const fields = Object.keys(rows[0]);
  write(
    join(samples, name + ".csv"),
    [
      fields.join(","),
      ...rows.map((r) => fields.map((k) => r[k]).join(",")),
    ].join("\n") + "\n",
  );
}
csv("prices", all);
csv("candles", bars);
const x = "date",
  y = names.slice(0, 3);
const units = Object.fromEntries(names.map((n) => [n, "USD"]));
const market = { rows: all, x, y, units };
add(
  "Lines",
  { ...market, title: "How did the three series compare?" },
  {
    chart: "line",
    transform: "index",
    title: "How did the three series compare?",
    unit: "index",
    select: "date,North,Mesa,Delta",
  },
);
add(
  "Drawdown",
  { ...market, title: "How far did North fall from its peak?" },
  {
    chart: "area",
    transform: "drawdown",
    y: "North",
    title: "How far did North fall from its peak?",
    select: "date,North",
  },
);
add(
  "Candles",
  {
    title: "North · the last 64 sessions with a 10-day moving average",
    rows: bars.slice(-64),
    x,
    units: { open: "USD", high: "USD", low: "USD", close: "USD" },
  },
  { chart: "candle", moving: "10" },
);
const mix = Array.from({ length: 16 }, (_, i) => ({
  date: String(2022 + Math.floor(i / 4)) + "-Q" + ((i % 4) + 1),
  Subscriptions: Math.round((0.98 + i * 0.16 + 0.35 * rng()) * 1e6),
  Services: Math.round((0.46 + i * 0.04 + 0.23 * rng()) * 1e6),
  Licensing: Math.round((0.3 + i * 0.025 + 0.22 * rng()) * 1e6),
}));
const segments = Object.keys(mix[0]).slice(1);
csv("segments", mix);
const unit2 = Object.fromEntries(segments.map((n) => [n, "USD"]));
add(
  "Stack",
  {
    title: "What drove quarterly revenue growth?",
    rows: mix,
    x,
    y: segments,
    units: unit2,
  },
  { chart: "stack" },
);
const rank = names.map((name) => ({
  series: name,
  change: round(Number(all.at(-1)![name]) - 100),
}));
csv("performance", rank);
add(
  "Rank",
  {
    title: "Which series gained the most?",
    rows: rank,
    x: "series",
    y: ["change"],
    units: { change: "%" },
  },
  { chart: "rank", sort: "-change" },
);
add(
  "Correlation",
  { ...market, y: names, title: "Co-movement between series" },
  {
    correlation: true,
    transform: "return",
    title: "Which daily returns moved together?",
  },
);
add(
  "Bars",
  { ...market, title: "Monthly closes" },
  {
    chart: "bar",
    bucket: "month",
    aggregate: "last",
    y: "North,Mesa",
    select: "date,North,Mesa",
    title: "North and Mesa · closing values by month",
  },
);
add(
  "Distribution",
  { ...market, title: "Frequency of daily returns" },
  {
    chart: "histogram",
    bins: 16,
    y: "North",
    transform: "return",
    title: "North · distribution of daily returns",
    select: "date,North",
  },
);
add(
  "Scatter",
  {
    title: "North · volume against closing price",
    x: "volume",
    y: ["close"],
    rows: bars,
    units: { close: "USD" },
  },
  { chart: "scatter", label: "date" },
);
add(
  "Table",
  {
    title: "Inspect the original observations",
    rows: bars,
    x,
    units: { open: "USD", high: "USD", low: "USD", close: "USD" },
  },
  { chart: "table" },
);
const used = new Set(reports.map((r) => r.figure!.view));
if (!views.every((v) => used.has(v)))
  throw Error("Missing view " + JSON.stringify([...used]));
const html = await makePage(reports);
write(join(root, "Tape-Demo.html"), html);
console.log(
  reports
    .map((r) =>
      [r.tabLabel, r.figure!.view, r.figure!.table.rows.length].join(" · "),
    )
    .join("\n"),
);
