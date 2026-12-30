import type { Value } from "./model";
import type { Scalar } from "./provider";

export const clamp = (v: number, a: number, b: number) =>
  Math.min(b, Math.max(a, v));
const suffix = ["", "K", "M", "B", "T"];
// Building a formatter costs far more than using one.
const numbers = new Map<number, Intl.NumberFormat>();
function digitsOf(n: number, min: number, max: number) {
  const key = min * 32 + max;
  let format = numbers.get(key);
  if (!format) {
    format = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: min,
      maximumFractionDigits: max,
    });
    numbers.set(key, format);
  }
  return format.format(n);
}
const isMoney = (u: string) => /^(usd|dollars?|\$)$/i.test(u);
export const isPercent = (u: string) => /^(%|percent|pct|ratio)$/i.test(u);

export function fmt(v: Value, u = "", digits = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (u === "ratio") return fmt(v * 100, "%", digits);
  const n = Math.abs(v);
  let exp = n >= 1e3 ? Math.min(4, Math.floor(Math.log10(n) / 3)) : 0;
  // 999,999.7 is $1M, never $1,000K.
  if (exp < 4 && Number((n / 1000 ** exp).toFixed(digits)) >= 1000) exp++;
  const money = isMoney(u);
  const number =
    n > 0 && (n < 0.0001 || n >= 1e16)
      ? n.toExponential(2)
      : digitsOf(
          n / 1000 ** exp,
          money && !exp ? Math.min(2, digits) : 0,
          n < 0.01 ? 5 : digits,
        ) + suffix[exp];
  return (
    (v < 0 ? "−" : "") +
    (money ? "$" : "") +
    number +
    (isPercent(u) ? "%" : money || !u || u === "number" ? "" : " " + u)
  );
}
export type Format = (v: Value) => string;
// The unit belongs in the legend when it is a word. Symbols stay on the number.
export const unitWord = (u = "") =>
  !u || u === "number" || isMoney(u) || isPercent(u) ? "" : u;
export const symbolUnit = (u = "") => (unitWord(u) ? "" : u);

/** One precision and one suffix, so labels on the same axis stay distinct. */
export function stepFormat(step: number, max: number, unit = "", plus = false) {
  const times = unit === "ratio" ? 100 : 1,
    size = Math.abs(max * times),
    s = Math.abs(step * times) || 1;
  if (size >= 1e16 || size < 1e-4) return ((v) => fmt(v, unit)) as Format;
  let exp = size >= 1e4 ? Math.min(4, Math.floor(Math.log10(size) / 3)) : 0;
  const places = (e: number) => {
    const x = s / 1000 ** e;
    for (let d = 0; d < 9; d++)
      if (Math.abs(x * 10 ** d - Math.round(x * 10 ** d)) < 1e-6 * x * 10 ** d)
        return d;
    return clamp(Math.ceil(-Math.log10(x)) + 1, 0, 9);
  };
  while (exp && places(exp) > 2) exp--;
  let d = places(exp);
  if (isMoney(unit) && !exp && d === 1) d = 2;
  return ((v) => {
    if (v == null) return "—";
    const n = v * times,
      text = digitsOf(Math.abs(n) / 1000 ** exp, d, d);
    const zero = !/[1-9]/.test(text);
    return (
      (zero ? "" : n < 0 ? "−" : plus ? "+" : "") +
      (isMoney(unit) ? "$" : "") +
      (zero ? "0" : text + suffix[exp]) +
      (isPercent(unit) ? "%" : "")
    );
  }) as Format;
}
/** Three significant digits above a thousand and matching decimals below. */
export function columnFormat(values: Value[], unit = "", most = 2): Format {
  const times = unit === "ratio" ? 100 : 1,
    all = values.filter((v) => v != null).map((v) => v * times);
  const plus = isPercent(unit) && all.some((v) => v < 0);
  const small = all.filter((v) => Math.abs(v) < 1000);
  let d = 0;
  while (
    d < most &&
    small.some((v) => Math.abs(v - Number(v.toFixed(d))) > 1e-9)
  )
    d++;
  if (isMoney(unit) && d) d = 2;
  // Drop the decimals of $3.00T only when every large value is round.
  const round = all.every((v) => {
    if (Math.abs(v) < 1000) return true;
    const x =
      Math.abs(v) /
      1000 ** Math.min(4, Math.floor(Math.log10(Math.abs(v)) / 3));
    return x >= 99.95 || Math.abs(x - Math.round(x)) < 0.005;
  });
  const short: Format = (v) => {
    if (v == null) return "—";
    const n = v * times,
      size = Math.abs(n);
    if (size > 0 && size < 0.5 * 10 ** -d)
      return (plus && n > 0 ? "+" : "") + fmt(v, symbolUnit(unit));
    if (size >= 1e15) return fmt(v, symbolUnit(unit));
    let exp = size < 1000 ? 0 : Math.min(4, Math.floor(Math.log10(size) / 3));
    let x = size / 1000 ** exp;
    if (exp && exp < 4 && x >= 999.5) x = size / 1000 ** ++exp;
    const digits = exp ? (round || x >= 99.95 ? 0 : x >= 9.995 ? 1 : 2) : d;
    return (
      (n < 0 ? "−" : plus && n > 0 ? "+" : "") +
      (isMoney(unit) ? "$" : "") +
      digitsOf(x, digits, digits) +
      suffix[exp] +
      (isPercent(unit) ? "%" : "")
    );
  };
  const distinct = new Set(all.filter((v) => Math.abs(v) >= 1000));
  if (new Set([...distinct].map((v) => short(v / times))).size < distinct.size)
    return (v) =>
      (plus && v != null && v > 0 ? "+" : "") + fmt(v, symbolUnit(unit));
  return short;
}
export function limits(vals: Iterable<Value>): [number, number] {
  let min = Infinity,
    max = -Infinity;
  for (const x of vals) {
    if (x == null) continue;
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  return min <= max ? [min, max] : [0, 0];
}
/** Round values within a range. The data keeps its own limits. */
export function niceTicks(
  lo: number,
  hi: number,
  count: number,
  whole = false,
) {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return { step: 1, ticks: [lo] };
  const raw = span / Math.max(1, count),
    mag = 10 ** Math.floor(Math.log10(raw));
  let step =
    ([1, 2, 2.5, 5, 10].find((n) => n * mag >= raw * 0.85) ?? 10) * mag;
  if (whole) step = Math.max(1, Math.round(step));
  const ticks: number[] = [];
  for (
    let i = Math.ceil(lo / step - 1e-9);
    i * step <= hi + step * 1e-9 && ticks.length < 50;
    i++
  )
    ticks.push(i * step + 0);
  return { step, ticks };
}

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export interface Moment {
  year: number;
  month?: number;
  day?: number;
  time?: string;
  zone?: string;
  quarter?: number;
}
export function moment(v: Scalar | undefined): Moment | null {
  const m =
    /^(\d{4})(?: Q([1-4])|-(\d\d)(?:-(\d\d)(?:[T ](\d\d:\d\d)(?::(\d\d)(?:\.\d+)?)?\s*(Z|[+-]\d\d:?\d\d)?)?)?)?$/.exec(
      String(v ?? ""),
    );
  if (!m || +m[1] < 1000) return null;
  const month = m[3] ? +m[3] : undefined;
  if (month !== undefined && (month < 1 || month > 12)) return null;
  const seconds = m[6] && m[6] !== "00" ? ":" + m[6] : "";
  const time = m[5] ? m[5] + seconds : undefined;
  return {
    year: +m[1],
    month: m[2] ? +m[2] * 3 - 2 : month,
    day: m[4] ? +m[4] : undefined,
    time,
    zone:
      m[7] === "Z" || /^[+-]00:?00$/.test(m[7] ?? "")
        ? "UTC"
        : (m[7]?.replace("-", "−") ?? ""),
    quarter: m[2] ? +m[2] : undefined,
  };
}
const yy = (n: number) => "'" + String(n).slice(2);
export const midnight = (m: Moment) => !m.time || m.time === "00:00";
export function stamp(v: Scalar | undefined, clock = true, unit = "") {
  const m = moment(v);
  if (!m) {
    if (typeof v === "number") return plain(v, unit);
    return v == null || v === "" ? "—" : String(v);
  }
  if (m.quarter) return `Q${m.quarter} ${yy(m.year)}`;
  if (!m.month) return String(m.year);
  if (!m.day) return `${months[m.month - 1]} ${yy(m.year)}`;
  const date = `${months[m.month - 1]} ${m.day} ${yy(m.year)}`;
  // Daily bars carry a midnight that says nothing about the observation.
  return clock && !midnight(m)
    ? `${date} ${m.time}${m.zone ? " " + m.zone : ""}`
    : date;
}
/** An axis value in full, for example a strike. */
export function plain(v: number, unit = "") {
  const n = Number(v.toPrecision(12));
  if (unit === "ratio" || Math.abs(n) >= 1e6) return fmt(v, symbolUnit(unit));
  return (
    (n < 0 ? "−" : "") +
    (isMoney(unit) ? "$" : "") +
    Math.abs(n) +
    (isPercent(unit) ? "%" : "")
  );
}
export type Tick = { i: number; text: string };
/** Calendar boundaries for dates, evenly spaced observations for anything else. */
export function axisTicks(
  values: Scalar[],
  at: (i: number) => number,
  width: number,
  unit = "",
): Tick[] {
  const n = values.length;
  const parsed = values.map(moment);
  if (n > 1 && parsed.every((m) => m)) {
    const ms = parsed as Moment[];
    const hasDay = ms.every((m) => m.day),
      hasMonth = ms.every((m) => m.month);
    const clock = hasDay && ms.some((m) => !midnight(m));
    const dayKey = (m: Moment) => m.year * 372 + m.month! * 31 + m.day!;
    const minutes = (m: Moment) =>
      m.time ? +m.time.slice(0, 2) * 60 + +m.time.slice(3, 5) : 0;
    type Level = [(m: Moment) => number, (m: Moment, first: boolean) => string];
    const levels: Level[] = [];
    const oneDay = hasDay && dayKey(ms[0]) === dayKey(ms.at(-1)!);
    if (clock)
      for (const k of [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720])
        levels.push([
          (m) => dayKey(m) * 1440 + Math.floor(minutes(m) / k) * k,
          (m) => (m.time ?? "00:00").slice(0, 5),
        ]);
    if (hasDay && !oneDay) {
      const label = (m: Moment) => `${months[m.month! - 1]} ${m.day}`;
      levels.push([dayKey, label]);
      levels.push([
        (m) =>
          Math.floor((Date.UTC(m.year, m.month! - 1, m.day!) / 864e5 + 3) / 7),
        label,
      ]);
    }
    if (hasMonth)
      for (const k of [1, 2, 3, 6])
        levels.push([
          (m) => Math.floor((m.year * 12 + m.month! - 1) / k),
          (m, first) => months[m.month! - 1] + (first ? " " + yy(m.year) : ""),
        ]);
    for (const k of [1, 2, 5, 10, 20, 50])
      levels.push([(m) => Math.floor(m.year / k), (m) => yy(m.year)]);
    let best: Tick[] = [];
    for (const [key, name] of levels) {
      let ticks: Tick[] = [];
      for (let i = 0; i < n; i++)
        if (!i || key(ms[i]) !== key(ms[i - 1])) ticks.push({ i, text: "" });
      if (ticks.length > width / 3) continue;
      // A partial opening period should not crowd the first full one.
      if (
        ticks.length > 2 &&
        at(ticks[1].i) - at(0) < name(ms[0], true).length + 2
      )
        ticks = ticks.slice(1);
      let shown = -1;
      ticks.forEach((t, j) => {
        const m = ms[t.i];
        t.text = name(m, !j || ms[ticks[j - 1].i].year !== m.year);
        if (clock && !oneDay && t.text.includes(":") && dayKey(m) !== shown)
          t.text = `${months[m.month! - 1]} ${m.day}`;
        if (hasDay) shown = dayKey(m);
      });
      const fits = ticks.every(
        (t, j) =>
          !j ||
          at(t.i) - at(ticks[j - 1].i) >=
            Math.max(ticks[j - 1].text.length + 2, 6),
      );
      if (fits && ticks.length > 1) return ticks;
      if (fits && !best.length) best = ticks;
    }
    if (best.length) return best;
  }
  const names = values.map((v) => {
    const s = stamp(v, false, unit);
    return s;
  });
  const longest = Math.min(14, Math.max(...names.map((s) => s.length)));
  const count = clamp(Math.floor(width / (longest + 3)), 1, Math.min(n, 9));
  // Categories are labelled in full when they fit, or thinned at an even stride.
  if (count >= n)
    return names.map((s, i) => ({ i, text: s.slice(0, longest) }));
  const every = Math.ceil(n / count);
  return names
    .map((s, i) => ({ i, text: s.slice(0, longest) }))
    .filter((_, i) => i % every === 0);
}
/** Calendar groups used for one-column gaps between adjacent marks. */
export function clusters(values: Scalar[], room: number): boolean[] | null {
  const ms = values.map(moment);
  if (!ms.every((m) => m) || values.length < 4) return null;
  const all = ms as Moment[];
  const week = (m: Moment) =>
    Math.floor((Date.UTC(m.year, m.month! - 1, m.day!) / 864e5 + 3) / 7);
  const keys: ((m: Moment) => string | number)[] = [];
  if (all.every((m) => m.day)) {
    if (all.some((m) => !midnight(m)))
      keys.push((m) => m.year * 372 + m.month! * 31 + m.day!);
    keys.push(week);
  }
  if (all.every((m) => m.month)) keys.push((m) => m.year * 12 + m.month!);
  keys.push((m) => m.year);
  for (const key of keys) {
    const starts = all.map((m, i) => i > 0 && key(m) !== key(all[i - 1]));
    const count = starts.filter(Boolean).length;
    if (count && count <= room && count < values.length / 1.8) return starts;
  }
  return null;
}
const spelled: Record<string, (n: number) => string> = {
  return: (n) =>
    "Percent change from " +
    (n === 1 ? "the previous row" : n + " rows earlier"),
  change: (n) =>
    "Difference from " + (n === 1 ? "the previous row" : n + " rows earlier"),
  index: () => "Indexed to 100 at the first value",
  drawdown: () => "Percent below the running high",
  cumulative: () => "Running total",
  sma: (n) => n + "-row simple average",
  ema: (n) => n + "-row exponential average",
  std: (n) => n + "-row standard deviation",
  zscore: (n) => "Standard deviations from the " + n + "-row average",
};
/** Notes carry terse transform names. Say what was calculated. */
export function explain(note: string) {
  const [method, p] = note.split(":");
  if (!Object.hasOwn(spelled, method) || (p && !/^\d+$/.test(p))) return note;
  return spelled[method](
    Number(p ?? (method === "return" || method === "change" ? 1 : 20)),
  );
}
export const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((k) => {
    const v = parseInt(hex.slice(k, k + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
export const mix = (a: string, b: string, t: number) =>
  "#" +
  [1, 3, 5]
    .map((k) =>
      Math.round(
        parseInt(a.slice(k, k + 2), 16) * (1 - t) +
          parseInt(b.slice(k, k + 2), 16) * t,
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
