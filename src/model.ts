export const color = {
  lime: "#8cee08",
  blue: "#68b2fa",
  red: "#f14e60",
  green: "#52ff35",
  deep: "#2a8a1c",
  white: "#eeeeee",
  flash: "#ffffff",
  gray: "#8a8a8a",
  charcoal: "#303030",
  black: "#000000",
  slate: "#565656",
  amber: "#e8963a",
};
export const demos = {
  ipo: "How big were the 2026 IPOs compared with every year since 2010?",
  guidance:
    "Backtest Nvidia's revenue guidance. Does Nvidia beat its own numbers?",
  banks: "Which Wall Street bank makes the most from stock trading?",
  hedges: "What is Coca-Cola hedging with derivatives, and how much?",
  fair: "Which of Goldman Sachs' assets are priced with its own models, not market rates?",
};
export type Demo = keyof typeof demos;
export type Value = number | null;
export interface Series {
  name: string;
  tag: string;
  tone: string;
  values: Value[];
  dates?: string[];
}
export interface Mark {
  i: number;
  name: string;
  value: number;
  tone: string;
}
export interface Report {
  kind: Demo | "facts" | "price" | "chart";
  figure?: import("./tables").Figure;
  question: string;
  tabLabel?: string;
  source: string;
  replay?: boolean;
  subject: string;
  api: string;
  params: string;
  count: string;
  span: string;
  title: string;
  dates: string[];
  rows: Series[];
  notes: string[];
  marks?: Mark[];
  counts?: Value[];
  annual?: boolean;
  shared?: boolean;
  symbol?: string;
  duration: number;
}
export function num(n: number) {
  return n.toLocaleString("en-US");
}
export function money(n: Value, digits?: number) {
  if (n == null) return "—";
  const value = Math.abs(n);
  const exp = value < 1000 ? 0 : Math.min(4, Math.floor(Math.log10(value) / 3));
  const scaled = value / 1000 ** exp;
  const decimals =
    digits ?? (exp === 0 ? 2 : exp === 4 ? 2 : scaled < 100 ? 1 : 0);
  return (
    (n < 0 ? "−" : "") +
    "$" +
    scaled.toFixed(decimals) +
    ["", "K", "M", "B", "T"][exp]
  );
}
export function pct(n: Value) {
  return n === null ? "—" : (n > 0 ? "+" : "") + n.toFixed(1) + "%";
}
export function quarter(date: string) {
  return (
    "Q" + Math.ceil(Number(date.slice(5, 7)) / 3) + " '" + date.slice(2, 4)
  );
}
export function month(date: string) {
  return (
    "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[
      Number(date.slice(5, 7)) - 1
    ] +
    " '" +
    date.slice(2, 4)
  );
}
export function quarters(from: number, count: number, first = 1) {
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(from, 3 * (i + first) - 1, 1)).toISOString().slice(0, 7),
  );
}
export function yearly(dates: string[]) {
  return dates[0].slice(0, 4) + " to " + dates.at(-1)!.slice(0, 4);
}
export function series(
  name: string,
  tag: string,
  tone: string,
  values: Value[],
): Series {
  return { name, tag, tone, values };
}
export function oneLine(s: string) {
  return s
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim();
}
