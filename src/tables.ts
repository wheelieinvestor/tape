import type { DataTable, Row, Scalar } from "./provider";
import { oneLine, type Report } from "./model";

export const views = [
  "line",
  "area",
  "bar",
  "candle",
  "stack",
  "rank",
  "histogram",
  "scatter",
  "heatmap",
  "table",
] as const;
export type View = (typeof views)[number];
export type ChartOptions = {
  correlation?: boolean;
  chart?: string;
  x?: string;
  y?: string;
  by?: string;
  where?: string[];
  bucket?: string;
  aggregate?: string;
  sort?: string;
  top?: number;
  transform?: string;
  bins?: number;
  title?: string;
  unit?: string;
  calc?: string[];
  select?: string;
  fields?: boolean;
  label?: string;
  group?: string;
  moving?: string;
};
export interface Figure {
  table: DataTable;
  view: View;
  x: string;
  y: string[];
  fields: string[];
  bins: number;
  page?: number;
  offset?: number;
  label?: string;
  moving?: number[];
}
export const columns = (rows: Row[]) => {
  const result = new Set<string>();
  for (const row of rows)
    for (const field of Object.keys(row)) result.add(field);
  return [...result];
};
const plain =
  /^[+-]?\$? ?[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)? ?%?$/;
export function numeric(v: unknown): number | null {
  if (typeof v === "number")
    return Number.isFinite(v) && Math.abs(v) <= 1e100 ? v : null;
  if (typeof v !== "string") return null;
  let s = v.trim().replace(/^\u2212/, "-");
  // Statements print losses as (1,234) or ($1,234).
  const loss = /^\(([^()+-]+)\)( ?%?)$/.exec(s);
  if (loss) s = "-" + loss[1].trim() + loss[2];
  if (!plain.test(s) || /[+-]\$? ?[+-]/.test(s)) return null;
  const n = Number(s.replace(/[$,% ]/g, ""));
  return Number.isFinite(n) && Math.abs(n) <= 1e100 ? n : null;
}
// How text writes its numbers, so 5% and $5 keep their meaning.
export function notation(rows: Row[], key: string) {
  const seen = new Set<string>();
  for (const row of rows) {
    const v = row[key],
      n = numeric(v);
    if (n === null || (n === 0 && !/[$%]/.test(String(v)))) continue;
    seen.add(
      typeof v !== "string" ? "" : /%/.test(v) ? "%" : /\$/.test(v) ? "$" : "",
    );
  }
  return seen.has("%") && seen.size > 1
    ? "mixed"
    : seen.has("%")
      ? "%"
      : seen.has("$")
        ? "$"
        : "";
}
type Instant = {
  at: number;
  nano: number;
  wall: number;
  size: "year" | "month" | "day" | "time";
};
const stamp =
  /^(\d{4})(?:([-/])(\d\d)(?:\2(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d{1,9}))?)?)?)?)?\s*(Z|[+-]\d\d(?::?\d\d)?)?$/i;
// Date.parse reads a time without an offset in the computer's own zone and
// rolls February 30 into March. Here such times are UTC and bad dates fail.
export function instant(v: unknown): Instant | null {
  if (typeof v !== "string") return null;
  const m = stamp.exec(v.trim());
  if (!m || (m[9] && !m[5])) return null;
  const [year, month, day, hour, minute, second] = [
    m[1],
    m[3] ?? 1,
    m[4] ?? 1,
    m[5] ?? 0,
    m[6] ?? 0,
    m[7] ?? 0,
  ].map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const back = new Date(wall);
  if (
    year < 1000 ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return null;
  const zone = /^([+-])(\d\d):?(\d\d)?$/.exec(m[9] ?? "");
  const offset = zone
    ? (zone[1] === "-" ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3] ?? 0))
    : 0;
  return {
    at: wall - offset * 60_000,
    nano: Number((m[8] ?? "").padEnd(9, "0")),
    wall,
    size: m[5] ? "time" : m[4] ? "day" : m[3] ? "month" : "year",
  };
}
export function value(row: Row, key: string) {
  return numeric(row[key]);
}
export function coordinate(v: Scalar) {
  if (typeof v === "string" && /^\d{4}[-/]\d\d/.test(v)) {
    const t = instant(v);
    return t && t.at + t.nano / 1e6;
  }
  return numeric(v);
}
// Numbers sort before dates and dates before text. Missing values and labels
// such as "n/a" stay last in either direction.
function order(a: Scalar, b: Scalar, down = false) {
  const kind = (v: Scalar) =>
    v == null || v === "" ? 3 : numeric(v) !== null ? 0 : instant(v) ? 1 : 2;
  const k = kind(a),
    gap = k - kind(b);
  return gap || k === 3 ? gap : cmp(a, b) * (down ? -1 : 1);
}
function cmp(a: Scalar, b: Scalar): number {
  const u = numeric(a),
    v = numeric(b);
  if (u !== null && v !== null) {
    // Nanosecond times and order IDs exceed exact doubles.
    if (u === v && /^\d{16,}$/.test(String(a)) && /^\d{16,}$/.test(String(b)))
      return Number(BigInt(String(a)) - BigInt(String(b)));
    return u - v;
  }
  const x = instant(a),
    y = instant(b);
  if (x && y) return x.at - y.at || x.nano - y.nano;
  return String(a ?? "").localeCompare(String(b ?? ""), "en", {
    numeric: true,
  });
}
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
function label(v: Scalar) {
  const s = String(v).trim();
  const date = instant(s);
  if (date) return date.at + date.nano / 1e6;
  const q = /^(\d{4})[ -]?Q([1-4])$/i.exec(s),
    r = /^Q([1-4])[ -]?(\d{4})$/i.exec(s);
  if (q) return Date.UTC(+q[1], +q[2] * 3 - 3);
  if (r) return Date.UTC(+r[2], +r[1] * 3 - 3);
  const m =
    /^(?:(\d{1,2})[ -])?([a-z]{3,9})\.?[ -](?:(\d{1,2}),? )?(\d{4})$/i.exec(s);
  const at = m ? months.indexOf(m[2].slice(0, 3).toLowerCase()) : -1;
  return m && at >= 0 ? Date.UTC(+m[4], at, +(m[1] ?? m[3] ?? 1)) : null;
}
function clock(v: Scalar) {
  const m = /^(\d{1,2}):(\d\d)(?::(\d\d(?:\.\d+)?))?$/.exec(String(v).trim());
  return m && +m[1] < 24 && +m[2] < 60
    ? +m[1] * 3600 + +m[2] * 60 + Number(m[3] ?? 0)
    : null;
}
const monthName = (v: Scalar) => {
  const s = String(v).trim().toLowerCase();
  const at = /^[a-z]{3,9}\.?$/.test(s) ? months.indexOf(s.slice(0, 3)) : -1;
  return at < 0 ? null : at;
};
const slashed = (v: Scalar) =>
  /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(String(v).trim());
// Position in time for every present label, or null when any is unreadable.
function timeline(values: Scalar[]): (number | null)[] | "ambiguous" | null {
  const every = (read: (v: Scalar) => number | null) => {
    const keys = values.map((v) => (v == null || v === "" ? null : read(v)));
    return keys.every((k, i) => k !== null || values[i] == null || !values[i])
      ? keys
      : null;
  };
  const known =
    every(numeric) ?? every(label) ?? every(clock) ?? every(monthName);
  if (known || !values.some((v) => slashed(v))) return known;
  // 3/4/2024 is March or April. Accept it only when the file settles which.
  const as = (first: boolean) =>
    every((v) => {
      const m = slashed(v);
      if (!m) return null;
      const [month, day] = first ? [+m[1], +m[2]] : [+m[2], +m[1]];
      const at = Date.UTC(+m[3], month - 1, day);
      return month <= 12 && new Date(at).getUTCDate() === day ? at : null;
    });
  const us = as(true),
    other = as(false);
  if (!us || !other) return us ?? other;
  const rank = (keys: (number | null)[]) =>
    keys
      .map((_, i) => i)
      .sort((a, b) => (keys[a] ?? Infinity) - (keys[b] ?? Infinity) || a - b)
      .join();
  return rank(us) === rank(other) ? us : "ambiguous";
}
function column(names: string[], q: string) {
  const key =
    names.find((x) => x === q) ||
    names.find((x) => x.toLowerCase() === q.toLowerCase());
  if (!key)
    throw new Error(
      "No field “" +
        oneLine(q) +
        "”. Try --fields. Available · " +
        names.slice(0, 12).join(", "),
    );
  return key;
}
const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
function predicate(names: string[], text: string) {
  const parts = /^(.+?)\s*(>=|<=|!=|=|<|>|~)\s*(.+)$/.exec(text);
  if (!parts)
    throw new Error("Use --where 'volume>=1000' or --where 'name~chip'.");
  const key = column(names, parts[1].trim()),
    op = parts[2],
    ref = parts[3];
  const limit = numeric(ref);
  const day = instant(ref),
    from = day && day.at;
  // A date covers its whole period, so date<=2024-12-31 keeps that afternoon.
  const until =
    day && day.size !== "time"
      ? Date.UTC(
          new Date(day.wall).getUTCFullYear() + Number(day.size === "year"),
          new Date(day.wall).getUTCMonth() + Number(day.size === "month"),
          new Date(day.wall).getUTCDate() + Number(day.size === "day"),
        )
      : null;
  return (row: Row) => {
    const x = row[key];
    if (ref === "null" && (op === "=" || op === "!="))
      return (x == null) === (op === "=");
    if (x == null) return false;
    if (op === "~") return String(x).toLowerCase().includes(ref.toLowerCase());
    const when = limit !== null && numeric(x) !== null ? null : instant(x);
    let d: number;
    if (when && from !== null) {
      if (until === null) d = cmp(x, ref);
      else d = when.wall < from ? -1 : when.wall >= until ? 1 : 0;
    } else if (limit !== null && numeric(x) === null) return op === "!=";
    else if (
      limit === null &&
      op.length === 1 + Number(op === "!=") &&
      /=/.test(op)
    )
      return (String(x).normalize() === ref.normalize()) === (op === "=");
    else d = cmp(x, ref);
    return op === "="
      ? d === 0
      : op === "!="
        ? d !== 0
        : op === ">"
          ? d > 0
          : op === "<"
            ? d < 0
            : op === ">="
              ? d >= 0
              : d <= 0;
  };
}
function bucket(val: Scalar, unit: string) {
  const time = instant(String(val));
  if (!time) throw new Error("Time buckets need an ISO date or timestamp.");
  // Buckets are UTC. Local midnight marks a daily bar, so it keeps its own date.
  const daily =
    !/^(hour|minute)$/.test(unit) && time.wall % 86_400_000 === 0 && !time.nano;
  const date = new Date(daily ? time.wall : time.at),
    iso = date.toISOString();
  switch (unit) {
    case "year":
      return iso.slice(0, 4);
    case "quarter":
      return iso.slice(0, 4) + " Q" + (1 + Math.floor(date.getUTCMonth() / 3));
    case "month":
      return iso.slice(0, 7);
    case "week":
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      return date.toISOString().slice(0, 10);
    case "day":
      return iso.slice(0, 10);
    case "hour":
      return iso.slice(0, 13) + ":00";
    case "minute":
      return iso.slice(0, 16);
    default:
      throw new Error(
        "Choose minute, hour, day, week, month, quarter or year.",
      );
  }
}
function aggregate(values: (number | null)[], method: string) {
  const v = values.filter((x) => x != null);
  if (method === "count") return v.length;
  if (!v.length) return null;
  switch (method) {
    case "min":
      return Math.min(...v);
    case "max":
      return Math.max(...v);
    case "sum":
      return v.reduce((s, x) => s + x, 0);
    case "mean":
    case "avg":
      return v.reduce((s, x) => s + x, 0) / v.length;
    case "first":
      return v[0];
    case "last":
      return v.at(-1)!;
    case "median":
      v.sort((a, b) => a - b);
      return (
        (v[Math.floor(v.length / 2)] + v[Math.floor((v.length - 1) / 2)]) / 2
      );
    default:
      throw new Error(
        "Choose sum, mean, min, max, first, last, count or median.",
      );
  }
}
// Binary expressions only. Input is data and never executed as code.
function derive(rows: Row[], spec: string) {
  const names = columns(rows);
  const m = /^([\w.]+)\s*=\s*([\w.]+)\s*([-+*/])\s*([\w.]+)$/.exec(spec);
  if (!m || names.includes(m[1]) || m[1] in Object.prototype)
    throw new Error("Use --calc 'spread=ask-bid' with a new output name.");
  const operand = (s: string) => {
    // A column named 2024 outranks the number 2024.
    const n = names.includes(s) ? null : numeric(s);
    if (n !== null) return () => n;
    const k = column(names, s);
    return (r: Row) => value(r, k);
  };
  const left = operand(m[2]),
    right = operand(m[4]);
  return rows.map((r) => {
    const a = left(r),
      b = right(r);
    const result =
      a === null || b === null
        ? null
        : m[3] === "+"
          ? a + b
          : m[3] === "-"
            ? a - b
            : m[3] === "*"
              ? a * b
              : b === 0
                ? null
                : a / b;
    return { ...r, [m[1]]: Number.isFinite(result) ? result : null };
  });
}
type Moments = { n: number; mean: number; ss: number };
const none: Moments = { n: 0, mean: 0, ss: 0 };
const merge = (a: Moments, b: Moments): Moments => {
  if (!a.n || !b.n) return a.n ? a : b;
  const n = a.n + b.n,
    d = b.mean - a.mean;
  return {
    n,
    mean: a.mean + (d * b.n) / n,
    ss: a.ss + b.ss + (d * d * a.n * b.n) / n,
  };
};
// Each window joins the tail of one block to the head of the next. Nothing is
// subtracted, so a past spike leaves no residue in later windows.
function rolling(vals: (number | null)[], window: number): Moments[] {
  const one = (v: number | null | undefined) =>
    v == null ? none : { n: 1, mean: v, ss: 0 };
  const tail: Moments[] = Array(vals.length),
    head: Moments[] = Array(vals.length);
  for (let i = 0; i < vals.length; i++)
    head[i] = i % window ? merge(head[i - 1], one(vals[i])) : one(vals[i]);
  for (let i = vals.length - 1; i >= 0; i--)
    tail[i] =
      (i + 1) % window && i + 1 < vals.length
        ? merge(one(vals[i]), tail[i + 1])
        : one(vals[i]);
  return vals.map((_, i) => {
    const from = i - window + 1;
    return from < 0
      ? none
      : from % window
        ? merge(tail[from], head[i])
        : head[i];
  });
}
export function transform(vals: (number | null)[], spec: string) {
  const [method, p] = spec.split(":");
  const window = Number(
    p ?? (method === "change" || method === "return" ? 1 : 20),
  );
  if (!Number.isInteger(window) || window < 1 || window > 5000)
    throw new Error("The observation window must be 1–5000.");
  let first = vals.find((v) => v !== null),
    high = -Infinity,
    total = 0,
    ema: number | null = null;
  if (method === "index" && first != null && first <= 0)
    throw new Error("Cannot index a series starting at zero or below.");
  const moments = /^(sma|std|zscore)$/.test(method)
    ? rolling(vals, window)
    : [];
  return vals.map((v, i): number | null => {
    if (method === "sma" || method === "std" || method === "zscore") {
      const { n: size, mean, ss } = moments[i];
      if (size < window || v === null) return null;
      if (method === "sma") return mean;
      const sigma = Math.sqrt(Math.max(0, ss) / size);
      return method === "std" ? sigma : sigma ? (v - mean) / sigma : null;
    }
    if (v == null) {
      ema = null;
      return null;
    }
    high = Math.max(v, high);
    total += v;
    const prev = vals[i - window];
    switch (method) {
      case "index":
        return first ? (v / first) * 100 : null;
      case "return":
        // A percentage of a loss has the wrong sign, so leave it empty.
        return prev != null && prev > 0 ? (v / prev - 1) * 100 : null;
      case "change":
        return prev != null ? v - prev : null;
      case "drawdown":
        return high > 0 ? (v / high - 1) * 100 : null;
      case "cumulative":
        return total;
      case "ema":
        ema = ema == null ? v : ema + ((v - ema) * 2) / (window + 1);
        return ema;
      default:
        throw new Error(
          "Use index, return, change, drawdown, cumulative, sma:N, ema:N, std:N or zscore:N.",
        );
    }
  });
}
export function describe(data: DataTable): DataTable {
  const rows = columns(data.rows).map((field) => {
    const observations = data.rows
      .map((r) => r[field])
      .filter((x) => x != null && x !== "");
    const count = observations.length;
    return {
      field,
      type: !count
        ? "empty"
        : observations.every((v) => numeric(v) !== null)
          ? "number"
          : observations.every((v) => typeof v === "boolean")
            ? "boolean"
            : observations.every((v) => instant(v))
              ? "date"
              : observations.some((v) => numeric(v) !== null)
                ? "mixed"
                : "text",
      present: count,
      missing: data.rows.length - count,
      unit: data.units?.[field] || notation(data.rows, field),
    };
  });
  return {
    ...data,
    title: data.title + " · fields",
    rows,
    x: "field",
    y: [],
    chart: "table",
  };
}
// A pair uses only observations where both measurements are present.
export function correlation(rows: Row[], keys: string[]) {
  if (keys.length < 2 || keys.length > 32)
    throw new Error(
      "Choose 2–32 numeric fields for a correlation matrix with --y.",
    );
  const axis = keys.includes("series") ? "_series" : "series";
  if (keys.includes(axis))
    throw new Error("Rename the series column for correlation.");
  const columns = keys.map((k) => rows.map((r) => value(r, k)));
  const pairs: number[] = [];
  const result = keys.map((k) => ({ [axis]: k }) as Row);
  for (let i = 0; i < keys.length; i++)
    for (let j = i; j < keys.length; j++) {
      let n = 0,
        mx = 0,
        my = 0,
        vx = 0,
        vy = 0,
        cov = 0;
      for (let z = 0; z < rows.length; z++) {
        const x = columns[i][z],
          y = columns[j][z];
        if (x == null || y == null) continue;
        n++;
        const dx = x - mx,
          dy = y - my;
        mx += dx / n;
        my += dy / n;
        vx += dx * (x - mx);
        vy += dy * (y - my);
        cov += dx * (y - my);
      }
      const rho =
        n >= 2 && vx > 0 && vy > 0
          ? i === j
            ? 1
            : Math.max(-1, Math.min(1, cov / Math.sqrt(vx) / Math.sqrt(vy)))
          : null;
      result[i][keys[j]] = result[j][keys[i]] = rho;
      if (i !== j) pairs.push(n);
    }
  const lo = Math.min(...pairs),
    hi = Math.max(...pairs);
  return { rows: result, axis, n: lo === hi ? String(lo) : lo + "–" + hi };
}
const temporal =
  /^(date|datetime|timestamp|time|ts_event|ts_recv|year|month|day|period|report_period)$/i;
const holder = /^(symbol|ticker|raw_symbol|series|series_id)$/i;
const counted =
  /(^|_)(volume|quantity|shares|size|count|contracts|trades|records|open_interest)$/i;
const rate = /^(%|percent|pct|pp|ratio|bps|x|index|points)$|\bper\b/i;
const blank = (v: Scalar | undefined) => v == null || v === "";
const some = (n: number, word: string) =>
  n.toLocaleString("en-US") + " " + word + (n === 1 ? "" : "s");
const distinct = (rows: Row[], k: string) =>
  new Set(rows.map((r) => r[k]).filter((v) => !blank(v))).size;
export function normalize(input: DataTable, o: ChartOptions = {}): Figure {
  let rows = input.rows;
  if (!rows.length) throw new Error("This query returned no rows.");
  if (rows.length > 50000) throw new Error("Select at most 50,000 rows.");
  const notes = [...(input.notes ?? [])];
  // Problems that change how a chart reads. These go before other notes.
  const alerts: string[] = [];
  let units: Record<string, string> = Object.assign(
    Object.create(null),
    input.units,
  );
  for (const formula of o.calc ?? []) {
    rows = derive(rows, formula);
    const m = /^([\w.]+)\s*=\s*([\w.]+)\s*([-+*/])\s*([\w.]+)$/.exec(formula)!;
    const all = columns(rows),
      field = (q: string) =>
        all.find((k) => k === q) ??
        all.find((k) => k.toLowerCase() === q.toLowerCase());
    const [a, b] = [field(m[2]), field(m[4])],
      [u, v] = [a && units[a], b && units[b]];
    if (/[-+]/.test(m[3]) && a && b && (u || v)) {
      if (u === v) units[m[1]] = u!;
      else if (u && v)
        alerts.push(m[1] + " combines " + u + " with " + v + ".");
    } else if (u && !b && !rate.test(u) && m[3] !== "+" && m[3] !== "-")
      units[m[1]] = u;
  }
  const names = columns(rows);
  if (names.length > 1024) throw new Error("Select fewer than 1,025 fields.");
  for (const f of o.where ?? []) rows = rows.filter(predicate(names, f));
  if (!rows.length) throw new Error("No rows matched the filter.");
  const key = (s: string) => column(names, s);
  let fields = o.select ? list(o.select).map(key) : names;
  const match = (s: string) => names.find((k) => k.toLowerCase() === s);
  const ohlc = ["open", "high", "low", "close"].map(match);
  const candle = ohlc.every(Boolean);
  const preferred = o.x || o.group || input.x;
  const looksNumeric = (k: string) => rows.some((r) => value(r, k) != null);
  const labelled = names.find((k) => /^(symbol|name|category)$/i.test(k));
  const dated = names.find(
    (k) => temporal.test(k) && !rows.every((r) => blank(r[k])),
  );
  // Prices listed as symbol,date,close run over dates. One date with many
  // symbols is a snapshot of those symbols.
  let x = preferred
    ? key(preferred)
    : dated &&
        !(labelled && distinct(rows, dated) < 2 && distinct(rows, labelled) > 1)
      ? dated
      : labelled || names.find((k) => !looksNumeric(k)) || names[0];
  const by = o.by ? key(o.by) : undefined;
  const explicit = o.chart && o.chart !== "auto" ? o.chart : undefined;
  const hint =
    explicit ??
    (o.y ||
    by ||
    o.calc ||
    o.group ||
    o.aggregate ||
    o.transform ||
    o.bucket ||
    o.correlation
      ? undefined
      : input.chart);
  const mostly = (k: string) => {
    const seen = rows.filter((r) => !blank(r[k]));
    return seen.filter((r) => value(r, k) != null).length * 2 >= seen.length;
  };
  let y = o.y
    ? [...new Set(list(o.y).map(key))]
    : o.calc?.length
      ? [o.calc.at(-1)!.split("=")[0].trim()]
      : (input.y?.filter((k) => names.includes(k) && looksNumeric(k)) ?? []);
  if (!y.length && !input.y?.length)
    y = fields.filter(
      (k) =>
        k !== x &&
        k !== by &&
        looksNumeric(k) &&
        mostly(k) &&
        !/(^id|_id|timestamp|^cik)$/.test(k),
    );
  if (!y.length && !input.y?.length && looksNumeric(x) && names.length === 1)
    y = [x];
  if (!y.length && !o.y && !o.aggregate && !o.chart && input.y?.length)
    notes.unshift(
      "The suggested fields are blank. Choose another measure with --y.",
    );

  if (
    candle &&
    !o.y &&
    !o.calc &&
    !by &&
    (o.transform || (explicit && !["table", "candle"].includes(explicit)))
  )
    y = [ohlc[3]!];
  if (o.y && !list(o.y).length)
    throw new Error("Specify one or more numeric fields with --y.");
  if (
    candle &&
    o.aggregate &&
    o.aggregate !== "ohlc" &&
    o.aggregate !== "count" &&
    !o.y
  )
    throw new Error(
      "Choose one or more --y columns to aggregate OHLC data, or use --aggregate ohlc.",
    );
  if (o.aggregate === "ohlc" && (!candle || by || o.y))
    throw new Error(
      "Use OHLC grouping on a single candle series without --by or --y.",
    );
  if (
    hint === "candle" ||
    (candle &&
      !o.y &&
      (!o.aggregate || o.aggregate === "ohlc") &&
      !o.transform &&
      !by &&
      !o.calc &&
      (!hint || (o.bucket && hint === "table")))
  )
    y = [
      ...ohlc.filter((z): z is string => !!z),
      ...(match("volume") ? [match("volume")!] : []),
    ];
  if (o.aggregate === "count" && !o.y) y = [];
  if (!rows.length || !fields.length)
    throw new Error("Select some rows and fields.");
  const explicitView = explicit !== undefined && explicit !== "table";
  const derived = Boolean(
    o.transform || o.moving || o.correlation || o.bucket || o.aggregate,
  );
  let forced = false;
  // A chart nobody asked for becomes a table. A requested one is an error.
  const refuse = (problem: string, fix: string, always = false) => {
    if (explicitView || derived || always) throw new Error(problem + " " + fix);
    forced = true;
    alerts.push(problem + " " + fix);
  };
  let ordered = false;
  const at = rows.map((r) => r[x]);
  const named =
    /^(ts_event|ts_recv|date|datetime|time|day|month|year|report_period|timestamp|filing_date)$/i.test(
      x,
    );
  const isoAxis =
    at.some((v) => !blank(v)) &&
    at.every(
      (v) =>
        blank(v) ||
        (/^(?:\d{4}[-/ ]?(?:\d\d|Q\d)|Q\d)/i.test(String(v)) &&
          label(v) !== null),
    );
  if (o.bucket || named || isoAxis) {
    const keys = timeline(at);
    if (keys && keys !== "ambiguous") {
      // Rows without a date go last, so they never start a series.
      const index = rows.map((row, i) => ({ row, at: keys[i] }));
      rows = index
        .sort((a, b) =>
          a.at === null || b.at === null
            ? Number(a.at === null) - Number(b.at === null)
            : a.at - b.at || cmp(a.row[x], b.row[x]),
        )
        .map((v) => v.row);
      ordered = true;
    } else if (keys)
      refuse(
        `Dates in ${x} can be read as month first or day first.`,
        "Use YYYY-MM-DD.",
      );
    else if (at.some((v) => !blank(v)))
      alerts.push(
        `Some ${x} values are not dates Tape can read, so rows keep their source order.`,
      );
  }
  const who = names.find(
    (k) => holder.test(k) && k !== x && k !== by && distinct(rows, k) > 1,
  );
  if (who && ordered && !by) {
    const n = distinct(rows, who),
      problem = `The rows mix ${n} ${who} values.`,
      fix = `Use --by ${who}, or --where '${who}=${String(rows.find((r) => !blank(r[who]))![who])}'.`;
    const groups = Boolean(o.bucket || o.group || o.aggregate);
    const sequence =
      Boolean(o.moving) ||
      /^(return|change|drawdown|cumulative|index|sma|ema|std|zscore)/.test(
        o.transform ?? "",
      );
    const collapses =
      (o.aggregate && /^(ohlc|first|last)$/.test(o.aggregate)) ||
      (candle && o.bucket && !o.aggregate && !o.y);
    if (collapses || (sequence && !groups)) refuse(problem, fix, true);
    if (!groups && rows.filter((r) => !blank(r[who])).length > n) {
      const kind = explicit ?? hint;
      if (!kind || /^(line|area|candle)$/.test(kind)) refuse(problem, fix);
    }
  }
  for (const k of y) {
    const style = units[k] ? "" : notation(rows, k);
    if (style === "mixed")
      refuse(
        `${k} mixes percentages with plain numbers.`,
        "Give every row the same units.",
      );
    else if (style) units[k] = style;
    const words = rows.filter(
      (r) =>
        !blank(r[k]) &&
        value(r, k) === null &&
        !/^(n\/?[am]|#n\/a|nan|null|none|nil|[-–—.]+)$/i.test(
          String(r[k]).trim(),
        ),
    );
    if (words.length && (hint !== "table" || o.y))
      alerts.push(
        `${k} has ${some(words.length, "value")} that are not numbers, such as “${oneLine(String(words[0][k])).slice(0, 24)}”. They count as missing.`,
      );
  }
  if (o.bucket || o.group || by || o.aggregate) {
    const method =
      o.aggregate ?? (candle && !o.y && !by ? "ohlc" : by ? "last" : "sum");
    if (!y.length && method !== "count")
      throw new Error("Choose a numeric --y or --aggregate count.");
    const groups = new Map<Scalar, Map<string, Row[]>>(),
      categories = new Set<string>();
    let unplaced = 0,
      absent = 0,
      repeated = 0;
    for (const row of rows) {
      if (blank(row[x]) || (by && blank(row[by]))) {
        unplaced++;
        continue;
      }
      const label = o.bucket ? bucket(row[x], o.bucket) : row[x],
        category = by ? String(row[by]) : "";
      if (!groups.has(label)) groups.set(label, new Map());
      const group = groups.get(label)!;
      if (!group.has(category)) group.set(category, []);
      group.get(category)!.push(row);
      categories.add(category);
    }
    if (!groups.size) throw new Error("No non-empty grouping values.");
    if (categories.size > 100)
      throw new Error("Too many categories. Narrow the rows with --where.");
    if (by && y.length > 1)
      throw new Error(
        "Specify one --y measure with --by, or use --aggregate count.",
      );
    if (method === "ohlc" && !candle)
      throw new Error("OHLC aggregation needs open, high, low and close.");
    if (by && categories.has(x))
      throw new Error("A category conflicts with the x-axis name.");
    const loose = y.find((k) => rate.test(units[k] ?? ""));
    if (
      loose &&
      method === "sum" &&
      !o.aggregate &&
      [...groups.values()].some((g) =>
        [...g.values()].some((r) => r.length > 1),
      )
    )
      throw new Error(
        `Adding ${units[loose]} values has no meaning. Choose --aggregate mean, median or last.`,
      );
    const labels: Record<string, string> = Object.create(null);
    rows = [...groups].map(([label, group]) => {
      const row: Row = Object.create(null);
      row[x] = label;
      for (const category of categories) {
        const records = group.get(category) ?? [];
        for (const name of y.length ? y : ["count"]) {
          const out = by ? category : name;
          if (out === x)
            throw new Error("Choose a different value and group field.");
          const how =
            method === "ohlc"
              ? ((
                  {
                    open: "first",
                    high: "max",
                    low: "min",
                    close: "last",
                    volume: "sum",
                  } as Record<string, string>
                )[name.toLowerCase()] ?? "last")
              : method;
          if (records.length > 1 && how === "last" && by && !o.bucket)
            repeated += records.length - 1;
          if (how !== "count" && y.length)
            absent += records.filter((r) => value(r, name) === null).length;
          row[out] = !records.length
            ? null
            : method === "count" && !y.length
              ? records.length
              : aggregate(
                  records.map((r) => value(r, name)),
                  how,
                );
          labels[out] = method === "count" ? "" : (units[name] ?? "");
        }
      }
      return row;
    });
    y = by ? [...categories] : y.length ? y : ["count"];
    fields = [x, ...y];
    units = Object.assign(
      Object.create(null),
      units[x] && { [x]: units[x] },
      labels,
    );
    if (repeated)
      alerts.push(
        `${some(repeated, "row")} repeated a ${x} and ${by}. Only the last value is kept.`,
      );
    notes.push(
      method +
        " by " +
        (o.bucket ? o.bucket + " UTC" : x) +
        (by ? " × " + by : ""),
    );
    if (unplaced)
      notes.push(
        some(unplaced, "row") + " had no " + x + (by ? " or " + by : "") + ".",
      );
    if (absent)
      notes.push(some(absent, "missing value") + " left out of the groups.");
  }
  if (o.transform) {
    if (!y.length)
      throw new Error("Choose a numeric field for this transform.");
    rows = rows.map((row) => ({ ...row }));
    const starts = new Set<number>();
    let unsigned = 0;
    const percent = y.find((k) => /^(%|percent|pct|pp)$/i.test(units[k] ?? ""));
    if (percent && /^(return|drawdown|index)/.test(o.transform))
      throw new Error(
        `${percent} is already a percentage. Use --transform change, or start from prices.`,
      );
    for (const name of y) {
      const before = rows.map((r) => value(r, name));
      starts.add(before.findIndex((v) => v !== null));
      const series = transform(before, o.transform);
      const lag = Number(o.transform.split(":")[1] ?? 1);
      if (/^return/.test(o.transform))
        unsigned += before.filter(
          (v, i) => v !== null && (before[i - lag] ?? 1) <= 0,
        ).length;
      rows.forEach((r, i) => (r[name] = series[i]));
      if (/^(return|drawdown)/.test(o.transform)) units[name] = "%";
      if (/^(index|zscore)/.test(o.transform)) units[name] = "";
      if (/^change/.test(o.transform) && /^(%|percent|pct)$/i.test(units[name]))
        units[name] = "pp";
    }
    if (unsigned)
      alerts.push(
        some(unsigned, "return") + " from a zero or negative base left empty.",
      );
    if (/^index/.test(o.transform) && starts.size > 1)
      alerts.push(
        "Each series starts at 100 on its own first date, and those dates differ.",
      );
    notes.push(o.transform);
  }
  if (o.correlation) {
    if (o.chart && !["auto", "table", "heatmap"].includes(o.chart))
      throw new Error("Use heatmap or table with --correlation.");
    const matrix = correlation(rows, y);
    return normalize(
      {
        title: o.title || "Correlation · " + input.title,
        source: input.source,
        meta: { ...input.meta, statistic: "Pearson" },
        rows: matrix.rows,
        x: matrix.axis,
        y,
        notes: [
          ...alerts,
          "Pearson · " +
            matrix.n +
            " paired observations" +
            (o.transform ? " · " + o.transform : ""),
          ...notes.filter((n) => n !== o.transform),
        ],
      },
      { chart: o.chart === "table" ? "table" : "heatmap", y: y.join(",") },
    );
  }
  if (o.unit !== undefined) for (const name of y) units[name] = o.unit;
  const axis = rows.map((r) => r[x]).find((a) => a != null);
  const time =
    ordered ||
    (typeof axis === "string" && /^\d{4}([-T /]|$)/.test(axis)) ||
    /date|timestamp|ts_event|^year$|^time$/i.test(x);
  const categorical = !time && numeric(axis) == null;
  let view = (
    !y.length && !explicit
      ? "table"
      : (hint ??
        (candle &&
        !o.y &&
        y.includes(ohlc[0]!) &&
        !o.transform &&
        (!o.aggregate || o.aggregate === "ohlc")
          ? "candle"
          : !y.length
            ? "table"
            : y.length > 6
              ? "heatmap"
              : categorical && y.length === 1
                ? "rank"
                : time || rows.length > 12
                  ? "line"
                  : "bar"))
  ) as View;
  if (!views.includes(view))
    throw new Error("Choose a chart · " + views.join(", "));
  if (forced) view = "table";
  if (view !== "table" && !y.length)
    throw new Error("Choose a numeric --y field, or --chart table.");
  if (y.length > 6 && view !== "heatmap" && view !== "table")
    throw new Error("Select up to six measures or use a heatmap or table.");
  if (
    view === "candle" &&
    (!candle || o.transform || by || !ohlc.every((k) => fields.includes(k!)))
  )
    throw new Error("Candles require open, high, low and close on each row.");
  if (view === "candle") {
    y = [
      ...(ohlc as string[]),
      ...(match("volume") && fields.includes(match("volume")!)
        ? [match("volume")!]
        : []),
    ];
    for (const row of rows) {
      const [a, h, l, b] = y.map((k) => value(row, k));
      if (
        a == null ||
        h == null ||
        l == null ||
        b == null ||
        l > Math.min(a, b) ||
        h < Math.max(a, b)
      )
        throw new Error(
          "Missing or inconsistent OHLC data. Use --chart table to inspect.",
        );
    }
  }
  if ((view === "histogram" || view === "rank") && y.length > 1) {
    if (o.y) throw new Error("Choose one --y for " + view + ".");
    y = y.slice(0, 1);
  }
  // Blank would otherwise borrow the unit of the first measure.
  for (const k of y) units[k] ??= "";
  const kinds = new Set(
    y
      .map((k) =>
        units[k]
          ? units[k]
              .replace(/^(usd|dollars?)$/i, "$")
              .replace(/^(percent|pct)$/i, "%")
          : counted.test(k)
            ? "count"
            : "",
      )
      .filter(Boolean),
  );
  if (
    !o.unit &&
    y.length > 1 &&
    /^(bar|stack|line|area|heatmap|scatter)$/.test(view) &&
    input.meta?.statistic !== "Pearson"
  ) {
    const unknown = y.filter((k) => !units[k] && !counted.test(k));
    if (kinds.size > 1) {
      if (!explicit && !o.y) {
        view = "table";
        alerts.push("Mixed units. Select fields with --y.");
      } else
        throw new Error(
          "Select fields with matching units or normalize them with --transform index.",
        );
    } else if (kinds.size && unknown.length)
      alerts.push(
        "No unit is known for " + unknown.slice(0, 4).join(", ") + ".",
      );
  }
  if (ordered && /^(line|area|bar|stack|candle)$/.test(view)) {
    const dates = rows.filter((r) => !blank(r[x]));
    if (dates.length < rows.length) {
      alerts.push(
        some(rows.length - dates.length, "row") +
          " without " +
          x +
          " left out.",
      );
      rows = dates;
    }
  }
  if (
    view === "scatter" &&
    !rows.some((r) => coordinate(r[x]) != null && value(r, y[0]) != null)
  )
    throw new Error(
      "Scatter needs a numeric or ISO date --x and a numeric --y.",
    );
  if (
    view !== "table" &&
    input.meta?.statistic !== "Pearson" &&
    !y.some((k) => rows.some((r) => value(r, k) != null))
  )
    throw new Error(
      "No numeric observations. Check --y or the transform window.",
    );
  if (o.sort || view === "rank") {
    const spec = o.sort || "-" + y[0],
      desc = spec.startsWith("-"),
      field = column(fields, spec.replace(/^[-+]/, ""));
    if (o.moving && ordered && (desc || field !== x))
      throw new Error("Moving averages need rows in time order. Drop --sort.");
    rows = rows.slice().sort((a, b) => order(a[field], b[field], desc));
  }
  if (o.top && o.top < rows.length) {
    notes.push(`First ${o.top} of ${rows.length} rows.`);
    rows = rows.slice(0, o.top);
  }
  if (o.select) {
    rows = rows.map((row) =>
      Object.fromEntries(fields.map((k) => [k, row[k] ?? null])),
    );
    if (view === "table") {
      if (!fields.includes(x)) x = fields[0];
      const visible = fields.filter((k) => y.includes(k));
      y = visible;
    }
  }
  if (
    o.select &&
    view !== "table" &&
    ![x, ...y].every((k) => fields.includes(k))
  )
    throw new Error("Include all chart fields in --select.");
  const moving = o.moving ? list(o.moving).map(Number) : undefined;
  if (
    moving &&
    (moving.length > 3 ||
      !moving.length ||
      moving.some((n) => !Number.isInteger(n) || n < 2 || n > 5000))
  )
    throw new Error("Choose up to three moving averages between 2 and 5000.");
  if (moving && y.length + moving.length > 6 && view !== "candle")
    throw new Error("Choose up to six lines including averages.");
  if (moving && !["line", "area", "candle"].includes(view))
    throw new Error("Use --ma on a line, area or candle chart.");
  if (o.label && view !== "scatter")
    throw new Error("Use --label with --chart scatter.");
  if (
    view === "stack" &&
    rows.some((r) => y.some((k) => (value(r, k) ?? 0) < 0))
  )
    throw new Error("Stacked bars require nonnegative data.");
  return {
    table: {
      ...input,
      title: o.title || input.title + (o.transform ? " · " + o.transform : ""),
      rows,
      units,
      notes: [...new Set([...alerts, ...notes])],
      x,
      y,
      chart: view,
    },
    view,
    x,
    y,
    fields,
    bins: o.bins ?? 16,
    label: o.label ? column(fields, o.label) : undefined,
    moving,
  };
}
export function plotted(data: DataTable, o: ChartOptions = {}): Report {
  const figure = normalize(
    o.fields ? describe(data) : data,
    o.fields ? { chart: "table" } : o,
  );
  const { table, view, x } = figure;
  return {
    kind: "chart",
    figure,
    subject: table.title,
    title: table.title,
    question: table.title,
    source: table.source,
    api: table.source,
    params: view,
    dates: [],
    rows: [],
    count: table.rows.length + " rows",
    span: x,
    notes: table.notes ?? [],
    duration: view === "table" ? 900 : 4700,
  };
}
export function replot(r: Report, o: ChartOptions) {
  if (r.figure) return plotted(r.figure.table, o);
  const y: string[] = [];
  for (const row of r.rows) {
    const name = row.tag && r.kind === "facts" ? row.tag : row.name;
    y.push(
      y.includes(name) || name === "date" ? name + " " + (y.length + 1) : name,
    );
  }
  // Fiscal periods share a calendar label. Keep the date each one ended.
  const ends = r.rows.map((row) =>
    r.dates.map((d, i) =>
      row.dates?.[i] && row.dates[i] !== d ? row.dates[i] : null,
    ),
  );
  return plotted(
    {
      title: r.question,
      source: r.replay ? "Reconstructed replay" : r.source,
      rows: r.dates.map((date, i) =>
        Object.fromEntries([
          ["date", date],
          ...r.rows.map((row, j) => [y[j], row.values[i]]),
          ...ends.flatMap((e, j) =>
            e.some(Boolean) ? [[y[j] + " period end", e[i]]] : [],
          ),
        ]),
      ),
      x: "date",
      y: r.kind === "guidance" ? y.slice(0, 2) : y,
      // The guidance range is -1, 0 or 1. A local CSV states no currency.
      units: Object.fromEntries(
        y.map((k, i) => [
          k,
          r.rows[i].tag === "%"
            ? "%"
            : r.source === "Local CSV" || (r.kind === "guidance" && i === 3)
              ? ""
              : "USD",
        ]),
      ),
      notes: r.replay ? ["Reconstructed from the recorded example."] : r.notes,
    },
    o,
  );
}
