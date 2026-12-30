import { drawFigure } from "./visual";
import { Grid, shorten } from "./grid";
import {
  type Demo,
  type Report,
  type Value,
  color as c,
  num,
  money,
  quarter,
  pct,
  month,
} from "./model";
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * clamp(t);
const ease = (t: number) => 1 - (1 - clamp(t)) ** 2;
const AHEAD_IPO = 4;
const year = (s: string) => s.slice(0, 4);
const fmtBillions = (v: Value) =>
  v === null
    ? "—"
    : v > 0 && v < 1e8
      ? money(v)
      : "$" + (v / 1e9).toFixed(1) + "B";
// Timings read from the five recordings, in milliseconds. `path` holds the
// position of the leading edge, in periods. `ready` is when the title appears.
type Clip = {
  ready: number;
  notes: [number, number];
  path: [number, number][];
};
const clips: Record<Demo, Clip> = {
  ipo: {
    ready: 83,
    notes: [6350, 6500],
    // Completed quarters. The largest listings then arrive one at a time.
    path: [
      [100, -AHEAD_IPO],
      [317, 3],
      [1000, 21.6],
      [2000, 45.6],
      [2800, 59.6],
      [3000, 62.4],
      [3150, 64.2],
      [3250, 65],
      [3550, 65.02],
      [4000, 65.359],
      [4150, 65.479],
      [4350, 65.678],
      [4733, 65.95],
      [4950, 66],
      [5120, 67],
      [5317, 67.3],
      [5567, 67.7],
      [5733, 67.91],
      [5920, 68],
    ],
  },
  guidance: {
    ready: 0,
    notes: [4950, 5100],
    // The recording opens mid-sweep. Start from zero and join it at 0.5s.
    path: [
      [0, 0],
      [500, 10.4],
      [1000, 15.2],
      [2000, 23.7],
      [2500, 27.6],
      [3500, 33.8],
      [3800, 37.7],
    ],
  },
  banks: {
    ready: 0,
    notes: [5750, 5917],
    path: [
      [0, 0.5],
      [500, 9.9],
      [1000, 18.2],
      [2000, 34.5],
      [3000, 49.1],
      [4000, 61.7],
      [4500, 66.4],
      [5000, 72.1],
    ],
  },
  hedges: {
    ready: 417,
    notes: [5483, 5633],
    path: [
      [400, 0.3],
      [1000, 4.2],
      [1500, 7.6],
      [2000, 10.8],
      [3000, 16.5],
      [4000, 21.2],
      [4500, 24],
    ],
  },
  fair: {
    ready: 550,
    notes: [5750, 5900],
    path: [
      [550, 0],
      [900, 0.85],
      [1200, 2.8],
      [1600, 6.8],
      [2000, 12],
      [3000, 26],
      [4200, 41.1],
      [4500, 43.6],
      [4800, 47],
    ],
  },
};
const clip = (r: Report) =>
  r.replay && r.kind in clips ? clips[r.kind as Demo] : undefined;
// Periods that grow together, in white, ahead of the last completed one.
const spread = (n: number) => Math.min(5, 2 + n * 0.045);
// Reported revenue follows guidance by about a period.
const LAG = 1.15;
export function frameIndex(r: Report, t: number) {
  const n = r.dates.length,
    end = r.kind === "ipo" ? n : n + spread(n) + LAG;
  if (t >= 1) return end;
  const path = clip(r)?.path;
  if (path) {
    const ms = t * r.duration;
    for (let j = 1; j < path.length; j++) {
      const [a, i] = path[j - 1],
        [b, k] = path[j];
      if (ms <= b) return lerp(i, k, (ms - a) / (b - a));
    }
    return end;
  }
  const x = clamp((t - 0.02) / 0.74),
    from = r.kind === "ipo" ? -AHEAD_IPO : 0;
  return from + (end - from) * (1 - (1 - x) ** 1.25);
}
type Slot = { x: number; w: number };
// Every period gets the same width. Leftover columns stay empty at the right,
// because stretching some of the bars to fill them would distort the chart.
export function place(
  dates: string[],
  left: number,
  right: number,
  group: "year" | "single" | "pair" | "dot",
  most = 12,
): Slot[] {
  const n = dates.length,
    available = right - left,
    years = dates.filter((s, i) => i && year(s) !== year(dates[i - 1])).length;
  const even = (w: number) => (group === "pair" && w > 1 ? w - (w % 2) : w);
  const least = group === "pair" ? 2 : 1;
  if (group !== "year") {
    const stride = Math.floor((available + 1) / n);
    if (stride > least) {
      const margin = group === "single" ? Math.round(stride / 5) : 1;
      const w = Math.min(most, even(stride - Math.max(1, margin)));
      const step = w + Math.min(stride - w, group === "dot" ? 2 : w);
      return dates.map((_, i) => ({ x: left + i * step, w }));
    }
  }
  // Too narrow for a gap after each bar, so separate the years instead.
  let w = Math.min(most, even(Math.floor((available - years) / n))),
    gap = 1;
  if (w < least) {
    w = Math.min(most, even(Math.floor(available / n)));
    gap = 0;
  }
  if (w < 1)
    return dates.map((_, i) => ({
      x: left + Math.floor((i * available) / n),
      w: 1,
    }));
  if (w === 1 && n + years <= available) gap = 1;
  if (gap && n * w + years * 2 <= available) gap = 2;
  let gaps = 0;
  return dates.map((d, i) => {
    if (i && year(d) !== year(dates[i - 1])) gaps += gap;
    return { x: left + i * w + gaps, w };
  });
}
// Line the readouts up with the last bar, unless that leaves no room for them.
function edge(g: Grid, slots: Slot[], reserve = 0) {
  const last = slots.at(-1)!,
    end = Math.max(last.x + last.w + reserve, Math.min(g.w, 64));
  return end >= g.w - 1 ? g.w : end;
}
const clampIndex = (i: number, n: number) => Math.min(n - 1, Math.max(0, i));
function axis(
  g: Grid,
  slots: Slot[],
  dates: string[],
  y: number,
  stop: number,
) {
  let previous = -9;
  const uniqueYears = new Set(dates.map(year)).size;
  for (let i = 0; i < dates.length && i < stop; i++) {
    if (uniqueYears > 1 && i && year(dates[i]) === year(dates[i - 1])) continue;
    if (
      uniqueYears === 1 &&
      i > 0 &&
      dates[i].slice(0, 7) === dates[i - 1].slice(0, 7)
    )
      continue;
    const label =
      uniqueYears > 1 || dates[i].length === 4
        ? "'" + dates[i].slice(2, 4)
        : month(dates[i]).slice(0, 3);
    const x = Math.min(g.w - label.length, slots[i].x);
    if (x < previous + 4) continue;
    g.put(x, y, label, c.gray);
    previous = x;
  }
}
function legend(
  g: Grid,
  y: number,
  left: number,
  right: number,
  title: string,
  sub: string,
  tone: string,
  date: string,
  value: string,
  symbol = "■",
  // Reserve the widest value so that dates align and do not move during play.
  widest = value.length,
  gap = 2,
) {
  g.put(right - value.length, y, value, c.white, true);
  const split = right - Math.max(widest, value.length);
  const room = split - gap - date.length;
  const fits = room >= left + title.length + 3;
  if (fits) g.put(room, y, date, c.gray);
  const limit = (fits ? room : split) - left - 3;
  g.put(left, y, symbol, tone);
  const ends = g.put(left + 2, y, shorten(title, limit), c.white, true);
  if (limit - title.length > 5)
    g.put(ends + 2, y, shorten(sub, limit - title.length - 2), c.gray);
}
function measure(labels: string[]) {
  const sizes = labels.filter((s) => s !== "—").map((s) => s.length);
  const widest = Math.max(1, ...sizes);
  return { widest, gap: sizes.some((n) => n !== widest) ? 3 : 2 };
}
function ipo(g: Grid, r: Report, head: number, bottom: number, pos: number) {
  const n = r.dates.length,
    // Leave a blank line under the legend when the window is tall enough.
    h = bottom - head - (g.h >= 34 ? 2 : 1),
    left = g.w >= 64 ? 2 : 0;
  const labels = r.marks ?? [],
    endLabel = labels.some((x) => x.i > n - 3);
  const right = g.w - (endLabel && g.w - left >= n + 10 ? 10 : 0);
  const factor = n > right - left ? Math.ceil(n / (right - left)) : 1;
  const dates = r.dates.filter((_, i) => i % factor === 0);
  const slots = place(dates, left, right, "year");
  if (n === 1) slots[0] = { x: Math.floor(g.w / 2) - 4, w: 8 };
  // Hold the previous readout where the recording skipped a counter.
  let at = Math.min(n, Math.floor(pos)) - 1;
  while (at > 0 && r.counts![at] == null) at--;
  const count = r.counts![at];
  // The closing listings enter one by one, the others in a sweep.
  const last = r.replay ? 65 : n,
    lead = Math.max(pos, Math.min(last, pos + AHEAD_IPO));
  legend(
    g,
    head,
    left,
    edge(g, slots, g.w - right),
    r.rows[0].name,
    factor === 1 ? r.rows[0].tag : "Grouped ×" + factor + " quarters",
    c.lime,
    at < 0 ? "" : quarter(r.dates[at]),
    count == null ? "" : num(count) + (count === 1 ? " IPO" : " IPOs"),
  );
  const totals = dates.map(() => 0),
    growing = dates.map(() => false);
  const parts = r.rows[0].values;
  for (let i = 0; i < Math.min(n, Math.ceil(lead)); i++) {
    const j = Math.floor(i / factor);
    // White sweep across the historic bars. Hold on the last two outliers
    // while the vertical domain expands, as in the IPO recording.
    const stage =
      i < last ? ease((pos + AHEAD_IPO - i) / AHEAD_IPO) : clamp(pos - i);
    const val = stage * (parts[i] ?? 0);
    totals[j] += val;
    if (i > at) growing[j] = true;
  }
  const displayMax = Math.max(1, ...totals);
  let scale = (h - Math.min(3.5, h * 0.22)) / displayMax;
  if (r.replay) {
    const early = Math.max(
      ...dates.map((_, j) =>
        parts
          .slice(j * factor, Math.min(65, (j + 1) * factor))
          .reduce<number>((s, x) => s + (x ?? 0), 0),
      ),
    );
    scale = Math.min((h - Math.min(3.5, h * 0.22)) / early, h / displayMax);
  }
  const active = new Map<number, (typeof labels)[number]>();
  for (const mark of labels) {
    const j = Math.floor(mark.i / factor);
    if (
      pos <= mark.i + (r.replay && mark.i >= 65 ? 0.02 : 0.95) ||
      (active.get(j)?.value ?? 0) > mark.value
    )
      continue;
    active.set(j, mark);
  }
  for (let j = 0; j < dates.length; j++) {
    const { x, w } = slots[j],
      v = totals[j],
      mark = active.get(j);
    if (v <= 0) continue;
    let tint = growing[j] ? c.flash : c.lime;
    if (mark) tint = mark.tone;
    const amount = mark ? Math.min(1, pos - mark.i) * mark.value : 0;
    g.bar(
      x,
      bottom,
      w,
      v * scale,
      tint,
      mark ? Math.max(0, v - amount) * scale : 0,
      c.lime,
    );
    if (mark && growing[j]) g.cap(x, bottom, w, v * scale);
  }
  const sorted = [...active.entries()].sort((a, b) => b[1].value - a[1].value);
  for (const [j, m] of sorted) {
    const { x, w } = slots[j],
      v = totals[j];
    const amount =
      r.replay && m.i >= 65 ? m.value * Math.min(1, pos - m.i) : m.value;
    const s = money(amount, amount >= 1e12 ? 2 : 0),
      width = Math.max(m.name.length, s.length);
    const center = x + Math.floor((w - width) / 2);
    const above = bottom - Math.ceil(v * scale - 1e-6) - 2;
    const sideY = Math.max(head + 1, above + 2);
    const options = [
      [center, above],
      [center, above - 1],
      [center, above - 2],
      [x - width - 1, sideY],
      [x + w + 1, sideY],
      [x - width - 1, above],
      [x + w + 1, above],
    ];
    for (const [a, b] of options) {
      if (b < head + 1 || b + 1 >= bottom || !g.free(a, b, width, 2)) continue;
      if (
        (a > 0 && !g.free(a - 1, b, 1, 2)) ||
        (a + width < g.w && !g.free(a + width, b, 1, 2))
      )
        continue;
      // Beside a bar, both lines start or end next to it.
      const inset = (text: string) =>
        a > x
          ? 0
          : a + width <= x
            ? width - text.length
            : Math.floor((width - text.length) / 2);
      g.put(a + inset(m.name), b, m.name, m.tone, true);
      g.put(a + inset(s), b + 1, s, c.white, true);
      break;
    }
  }
  axis(g, slots, dates, bottom, Math.ceil(lead / factor));
}
// Equal panels keep a shared scale comparable. Unused lines go below the chart.
function stack(rows: number, head: number, bottom: number) {
  const gap = bottom - head >= rows * 5 ? 1 : 0;
  const size = Math.max(2, Math.floor((bottom - head + gap) / rows));
  return { gap, size, bottom: Math.min(bottom, head + size * rows - gap) };
}
function panels(
  g: Grid,
  r: Report,
  head: number,
  { gap, size, bottom }: ReturnType<typeof stack>,
  pos: number,
) {
  const { dates, rows } = r,
    n = dates.length,
    left = g.w >= 64 ? 2 : 0;
  const style = r.kind === "fair" || r.annual ? "single" : "year";
  const slots = place(dates, left, g.w, style);
  const window = spread(n),
    at = clampIndex(Math.ceil(pos) - 1, n),
    done = Math.min(n - 1, Math.floor(pos - window));
  const right = edge(g, slots);
  const format =
    r.source === "Local CSV"
      ? (v: Value) => (v == null ? "—" : num(v))
      : r.kind === "banks"
        ? fmtBillions
        : (v: Value) => money(v);
  const { widest, gap: space } = measure(
    rows.flatMap((row) => row.values.map(format)),
  );
  const extrema = (series: Value[]) => {
    const points = series.filter((x) => x !== null);
    return [Math.max(0, ...points), Math.max(0, ...points.map((x) => -x))];
  };
  const all = extrema(rows.flatMap((x) => x.values));
  rows.forEach((row, k) => {
    const y = head + size * k,
      end = y + size - gap;
    const h = end - y - 1;
    const label =
      done < 0
        ? ""
        : r.kind === "facts" || r.kind === "price"
          ? row.dates?.[done] || dates[done]
          : quarter(dates[done]);
    legend(
      g,
      y,
      left,
      right,
      row.name,
      row.tag,
      row.tone,
      label,
      done < 0 ? "" : format(row.values[done]),
      "■",
      widest,
      space,
    );
    const [high, low] = r.shared ? all : extrema(row.values);
    const below =
      low > 0
        ? high === 0
          ? h
          : Math.max(1, Math.min(h - 1, Math.round((h * low) / (high + low))))
        : 0;
    const zero = end - below;
    const scale = Math.min(
      high > 0 ? (h - below) / high : Infinity,
      low > 0 ? below / low : Infinity,
    );
    for (let i = 0; i <= at; i++) {
      const { x, w } = slots[i],
        value = row.values[i];
      if (i < at && slots[i + 1].x === x) continue;
      if (value === null) continue;
      const t = ease((pos - i) / window);
      const ink = i > done ? c.flash : row.tone;
      if (value > 0) g.bar(x, zero, w, scale * value * t, ink);
      else if (value < 0) g.negative(x, zero, w, -scale * value * t, ink);
      else if (h > 0) g.put(x, Math.min(zero, end - 1), "─".repeat(w), c.slate);
    }
  });
  axis(g, slots, dates, bottom, Math.ceil(pos));
}
function guidance(
  g: Grid,
  r: Report,
  head: number,
  bottom: number,
  pos: number,
) {
  const [guided, reported, delta, classes] = r.rows.map((row) => row.values),
    n = r.dates.length;
  const window = spread(n),
    at = clampIndex(Math.ceil(pos) - 1, n),
    done = Math.min(n - 1, Math.floor(pos - window - LAG));
  const avail = bottom - head,
    mid = head + Math.ceil(avail / 2);
  const height = mid - head - (avail > 10 ? 2 : 1);
  const slots = place(r.dates, 0, g.w, "pair");
  const plotTop = mid + 1,
    range = bottom - plotTop;
  const positive = Math.max(0, ...delta.map((v) => v ?? 0)),
    negative = Math.max(0, ...delta.map((v) => -(v ?? 0)));
  const baseline =
    plotTop +
    Math.max(
      1,
      Math.min(
        range - 1,
        Math.round((range * positive) / (positive + negative || 1)),
      ),
    );
  // Keep one line of air between the largest deviations and the labels.
  const relScale = Math.min(
    (baseline - plotTop) / (positive || 1),
    (bottom - baseline) / (negative || 1),
    Math.max(1, range - 1) / (positive + negative || 1),
  );
  const max = Math.max(1, ...[...guided, ...reported].map((x) => x ?? 0));
  const right = edge(g, slots),
    narrow = right < 64;
  let x = right;
  if (done >= 0) {
    const first = fmtBillions(guided[done]),
      second = reported[done] == null ? "?" : fmtBillions(reported[done]);
    x -= second.length;
    g.put(x, head, second, c.lime, true);
    x = g.put(x - 3, head, " → ", c.gray) - 3 - first.length;
    g.put(x, head, first, c.blue, true);
    if (x >= 35) g.put(x - 9, head, month(r.dates[done]), c.gray);
  }
  g.put(0, head, "■", c.blue);
  g.put(2, head, "Guided", c.white, true);
  g.put(10, head, "■", c.lime);
  g.put(12, head, "Reported", c.white, true);
  if (!narrow) g.put(22, head, "revenue, " + r.symbol, c.gray);
  let current = Math.max(0, done);
  while (current > 0 && delta[current] === null) current--;
  const tone = (i: number) =>
    classes[i] == null
      ? c.gray
      : classes[i] === 1
        ? c.lime
        : classes[i] === -1
          ? c.red
          : c.gray;
  const change = done < 0 ? "" : pct(delta[current]);
  x = right - change.length;
  g.put(x, mid, change, tone(current), true);
  if (change && x >= 34) g.put(x - 9, mid, month(r.dates[current]), c.gray);
  x = g.put(
    0,
    mid,
    right > 78 ? "Reported vs. middle of its range" : "vs. guidance midpoint",
    c.white,
    true,
  );
  if (right >= 72)
    for (const [title, ink] of [
      [right >= 91 ? "above the range" : "above", c.lime],
      ["inside", c.gray],
      ["below", c.red],
    ]) {
      g.put(x + 2, mid, "■", ink);
      x = g.put(x + 4, mid, title, c.gray);
    }
  for (let i = 0; i <= at; i++) {
    const { x, w } = slots[i],
      cut = Math.floor(w / 2),
      stage = ease((pos - i) / window),
      later = ease((pos - LAG - i) / window),
      ink = (tone: string) => (i > done ? c.flash : tone);
    if (i < at && slots[i + 1].x === x) continue;
    const a = guided[i],
      b = reported[i],
      d = delta[i];
    if (w === 1) {
      // When compressed to a single column put the larger value behind the smaller.
      const v = Math.max(a ?? 0, b ?? 0);
      g.bar(
        x,
        head + 1 + height,
        1,
        (v / max) * height * stage,
        ink((a ?? 0) > (b ?? 0) ? c.blue : c.lime),
        (Math.min(a ?? 0, b ?? 0) / max) * height * stage,
        ink((a ?? 0) > (b ?? 0) ? c.lime : c.blue),
      );
    } else {
      if (a !== null)
        g.bar(
          x,
          head + 1 + height,
          cut,
          (a / max) * height * stage,
          stage < 1 ? c.flash : c.blue,
        );
      if (b !== null)
        g.bar(
          x + cut,
          head + 1 + height,
          w - cut,
          (b / max) * height * later,
          ink(c.lime),
        );
    }
    if (d !== null) {
      if (d >= 0) g.bar(x, baseline, w, d * relScale * later, ink(tone(i)));
      else g.negative(x, baseline, w, -d * relScale * later, ink(tone(i)));
    }
  }
  axis(g, slots, r.dates, bottom, Math.ceil(pos));
}
function dots(
  g: Grid,
  r: Report,
  head: number,
  bottom: number,
  pos: number,
  unit: number,
  slots: Slot[],
) {
  const rows = r.rows,
    n = r.dates.length,
    window = spread(n),
    at = clampIndex(Math.ceil(pos) - 1, n),
    done = Math.min(n - 1, Math.floor(pos - window));
  const { widest, gap } = measure(
    rows.flatMap((row) => row.values.map(fmtBillions)),
  );
  rows.forEach((row, j) =>
    legend(
      g,
      head + j,
      g.w >= 64 ? 2 : 0,
      edge(g, slots),
      row.name,
      row.tag,
      row.tone,
      done < 0 ? "" : quarter(r.dates[done]),
      done < 0 ? "" : fmtBillions(row.values[done]),
      "●",
      widest,
      gap,
    ),
  );
  for (let i = 0; i <= at; i++) {
    let seen = 0;
    const { x, w } = slots[i];
    if (i < at && slots[i + 1].x === x) continue;
    const stage = ease((pos - i) / window);
    for (const row of rows.slice().reverse()) {
      const q = Math.round(((row.values[i] ?? 0) / unit) * stage);
      for (let j = 0; j < q; j++, seen++) {
        const y = bottom - 1 - Math.floor(seen / w);
        if (y >= head + 3)
          g.put(x + (seen % w), y, "●", i > done ? c.flash : row.tone);
      }
    }
  }
  axis(g, slots, r.dates, bottom, Math.ceil(pos));
}

function wrap(line: string, width: number) {
  const out: string[] = [];
  while (line.length > width) {
    const split = line.lastIndexOf(" ", width);
    const at = split < width * 0.4 ? width : split;
    out.push(line.slice(0, at));
    line = line.slice(at).trimStart();
  }
  out.push(line);
  return out;
}
const footnotes = (r: Report, w: number) =>
  r.notes.flatMap((s, i) =>
    wrap(s, w - 5).map((line, j) => (j ? "    " : i ? "  - " : "● - ") + line),
  );
// Terminal size of each recording. Exports use it so that bars, gaps and
// labels land on the same cells. Extra note lines extend the page downward.
const screens: Record<Demo, [number, number]> = {
  ipo: [96, 34],
  guidance: [98, 32],
  banks: [86, 31],
  hedges: [85, 30],
  fair: [88, 28],
};
export function screen(r: Report): [number, number] {
  if (r.figure || !clip(r)) return [96, 33];
  const [w, h] = screens[r.kind as Demo];
  return [w, h + Math.min(3, Math.max(0, footnotes(r, w).length - 2))];
}
const sparks = "·✢✶✻✽✻✶✢";
export function draw(r: Report, w: number, h: number, t = 1, media = false) {
  if (r.figure) return drawFigure(r.figure, w, h, t, media);
  const g = new Grid(w, h);
  if (w < 42 || h < 16) {
    g.put(0, 0, shorten("Widen to 42 × 16 to see the chart.", w), c.gray);
    return g;
  }
  const tight = h < 26,
    compact = h < 21;

  const y = tight ? 1 : 2;
  const at = compact ? 3 : tight ? 4 : 5,
    head = compact ? 4 : tight ? 5 : 7;
  const lines = footnotes(r, w);
  const budget = Math.max(
    2,
    Math.min(lines.length, h - head - (r.kind === "ipo" ? 10 : 11)),
  );
  let footer = h - budget,
    bottom = footer - (tight ? 1 : 2);
  const frame = ["ipo", "guidance", "hedges"].includes(r.kind)
    ? undefined
    : stack(r.rows.length, head, bottom);
  if (frame) {
    footer -= bottom - frame.bottom;
    bottom = frame.bottom;
  }
  g.put(0, 0, " ".repeat(w), c.gray, false, c.charcoal);
  g.put(0, 0, " ❯ ", c.gray, true, c.charcoal);
  g.put(3, 0, shorten(r.question, w - 4), c.white, false, c.charcoal);
  const badge = r.kind === "ipo" ? "≈ replay" : "replay";
  const markReplay = r.replay && w >= r.subject.length + badge.length + 13;
  const timing = clip(r),
    ms = t * r.duration;
  // Two recordings open while the request is still running.
  const loading = !!timing && timing.ready > 200 && ms < timing.ready && t < 1;
  const word =
    r.replay && !markReplay ? "Replay" : loading ? "Fetching" : "Fetched";
  if (markReplay) g.right(y, badge, c.gray);
  g.put(0, y, "● " + word, c.green, true);
  g.put(word.length + 3, y, shorten(r.subject, w - word.length - 3), c.green);
  const indent = w < 65 ? 0 : 2;
  if (loading) {
    g.put(indent, y + 1, "⎿", c.green);
    const x = indent ? 5 : 2;
    g.put(x, y + 1, sparks[Math.floor(ms / 110) % sparks.length], c.amber);
    g.put(x + 2, y + 1, shorten(r.api + "…", w - x - 2), c.deep);
    return g;
  }
  const tag = r.count + " · " + r.span;
  const full = r.api.length + r.params.length + tag.length + 4;
  g.put(indent, y + 1, "⎿", c.green);
  const start = !indent ? 2 : 5 + full <= w ? 5 : 4;
  const offset = g.put(start, y + 1, r.api, c.green);
  let detail = tag;
  if (offset + 2 + tag.length > w) detail = r.count;
  const args = shorten(r.params, w - offset - detail.length - 4);
  if (args) {
    g.put(offset + 1, y + 1, args, c.gray);
    // A second endpoint reads like the first.
    const join = args.indexOf(" + ");
    if (join >= 0)
      g.put(offset + 2 + join, y + 1, args.slice(join + 1), c.green);
  }
  const begin = Math.min(
    w - detail.length,
    offset + (args ? args.length + 4 : 2),
  );
  const end = g.put(begin, y + 1, r.count);
  if (detail === tag) g.put(end, y + 1, " · " + r.span, c.deep);
  if (t < 1 && (timing ? ms < timing.ready : t < 0.018)) return g;
  const position = frameIndex(r, t);
  let title = r.title;
  if (r.kind === "hedges") {
    const left = w >= 64 ? 2 : 0;
    // Leave a blank line under the three legends.
    const free = bottom - head - r.rows.length,
      lines = Math.max(1, free - (free > 4 ? 1 : 0));
    const maximum = Math.max(
      ...r.dates.map((_, i) =>
        r.rows.reduce((s, row) => s + (row.values[i] ?? 0), 0),
      ),
    );
    const fits = (unit: number, columns: number) =>
      r.dates.every(
        (_, i) =>
          r.rows.reduce(
            (s, row) => s + Math.round((row.values[i] ?? 0) / unit),
            0,
          ) <=
          lines * columns,
      );
    // Three dots across, or more when that is what a $1B dot needs.
    let slots = place(r.dates, left, w, "dot", 3),
      unit = 1e9;
    for (const most of [4, 5])
      if (!fits(unit, slots[0].w)) slots = place(r.dates, left, w, "dot", most);
    if (maximum < 1e10 || !fits(unit, slots[0].w)) {
      // Round the unit up until the tallest stack fits. No dot is cut off.
      const raw = maximum / lines / slots[0].w || 1;
      const mag = 10 ** Math.floor(Math.log10(raw));
      const steps = [1, 2, 2.5, 5, 10, 20, 25, 50].map((n) => n * mag);
      unit =
        steps.find((n) => n >= raw && fits(n, slots[0].w)) ?? steps.at(-1)!;
    }
    title =
      w > 70
        ? title +
          ". Each dot is " +
          money(unit, unit % 1e9 ? 1 : 0) +
          " of contracts"
        : "Notional · " + money(unit, unit % 1e9 ? 1 : 0) + " per dot";
    dots(g, r, head, bottom, position, unit, slots);
  } else if (r.kind === "ipo") ipo(g, r, head, bottom, position);
  else if (r.kind === "guidance") guidance(g, r, head, bottom, position);
  else panels(g, r, head, frame!, position);
  g.put(0, at, "● " + shorten(title, w - 3) + ":");
  const [first, second] = timing
    ? timing.notes.map((n) => n / r.duration)
    : [0.82, 0.86];
  if (t >= first) {
    if (lines.length <= budget)
      lines.forEach((s, i) => {
        if (!i || t >= second) g.put(0, footer + i, s);
      });
    else
      r.notes.forEach((s, i) => {
        if (!i || t >= second)
          g.put(0, footer + i, (i ? "  - " : "● - ") + shorten(s, w - 4));
      });
  }
  return g;
}
