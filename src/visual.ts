import { Grid, blocks, shorten } from "./grid";
import { color as c, type Value } from "./model";
import type { Row, Scalar } from "./provider";
import { value, numeric, coordinate, transform, type Figure } from "./tables";
import {
  axisTicks,
  clamp,
  clusters,
  columnFormat,
  contrast,
  explain,
  fmt,
  type Format,
  isPercent,
  limits,
  midnight,
  mix,
  moment,
  niceTicks,
  plain,
  stamp,
  stepFormat,
  symbolUnit,
  type Tick,
  unitWord,
} from "./visual-scale";
import { recordTrace } from "./strokes";
import { recordHits } from "./visual-hits";
export { fmt } from "./visual-scale";

// The reference hues come first. The others only appear from a fourth series on.
const palette = [c.lime, c.blue, c.red, c.white, c.amber, "#c28cff"];
const averages = [c.blue, c.white, c.amber];
const hairline = "#262626",
  panel = "#161616";
const label = (v: Scalar | undefined) =>
  v == null || v === "" ? "—" : String(v);
const plural = (n: number, s: string) =>
  n.toLocaleString("en-US") + " " + s + (n === 1 ? "" : "s");
const ease = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3;
const title = (s: string) => {
  const text = s.replaceAll("_", " ").trim();
  return (
    /^[a-z]/.test(text) ? text[0].toUpperCase() + text.slice(1) : text
  ).replace(/\biv\b/gi, "IV");
};
// Playback redraws one figure many times. Its rows never change in between.
const saved = new WeakMap<Figure, Map<string, unknown>>();
function once<T>(f: Figure, key: string, make: () => T): T {
  const all = saved.get(f) ?? new Map<string, unknown>();
  saved.set(f, all);
  if (!all.has(key)) all.set(key, make());
  return all.get(key) as T;
}
/** What a chart reports back to the shared header. */
type Result = { count?: string; more?: string };
type Area = { top: number; bottom: number; t: number; media: boolean };
type Item = { name: string; tone?: string; value?: string };

// ---------------------------------------------------------------- Legend
function rowsOf(items: Item[], width: number) {
  const lines: Item[][] = [[]];
  let used = 0;
  for (const item of items) {
    const size =
      item.name.length +
      (item.tone ? 2 : 0) +
      (item.value ? item.value.length + 1 : 0);
    if (used && used + 3 + size > width) {
      lines.push([]);
      used = 0;
    }
    lines.at(-1)!.push(item);
    used += (used ? 3 : 0) + size;
  }
  return lines;
}
function legend(
  g: Grid,
  y: number,
  items: Item[],
  tag: string,
  date: string,
  amount = "",
) {
  const left = indent(g);
  if (items.length === 1) {
    const [item] = items;
    let edge = g.w;
    if (amount) edge = g.right(y, amount, c.white, true) - 2;
    const name = shorten(item.name, Math.max(6, edge - left - 3));
    let x = left;
    if (item.tone) x = g.put(x, y, "■", item.tone) + 1;
    x = g.put(x, y, name, c.white, true) + 2;
    if (date && x + date.length + 1 <= edge) {
      edge -= date.length;
      g.put(edge, y, date, c.gray);
    }
    if (tag && edge - x - 2 >= Math.min(tag.length, 10))
      g.put(x, y, shorten(tag, edge - x - 2), c.gray);
    return y + 1;
  }
  const lines = rowsOf(items, g.w - left);
  const end = lines[0].reduce(
    (x, d) =>
      x +
      3 +
      d.name.length +
      (d.tone ? 2 : 0) +
      (d.value ? d.value.length + 1 : 0),
    left,
  );
  let room = g.w;
  if (date && end + date.length <= g.w) {
    room = g.right(y, date, c.gray);
  }
  if (tag && end + tag.length + 2 <= room) g.put(end, y, tag, c.gray);
  lines.forEach((line, j) => {
    let x = left;
    for (const d of line) {
      if (d.tone) x = g.put(x, y + j, "■", d.tone) + 1;
      x = g.put(x, y + j, shorten(d.name, g.w - x), c.white, true);
      if (d.value) x = g.put(x + 1, y + j, d.value);
      x += 3;
    }
  });
  return y + lines.length;
}
const indent = (g: Grid) => (g.w >= 64 ? 2 : 0);

// ---------------------------------------------------------------- Axes
function gutter(g: Grid, texts: string[]) {
  return indent(g) + Math.max(1, ...texts.map((s) => s.length)) + 2;
}
function scaleLabels(g: Grid, left: number, rows: [number, string][]) {
  const seen = new Set<number>();
  for (const [y, text] of rows) {
    if (seen.has(y)) continue;
    seen.add(y);
    g.put(left - 2 - text.length, y, text, c.gray);
  }
}
function bottomAxis(
  g: Grid,
  y: number,
  ticks: Tick[],
  at: (i: number) => number,
  left: number,
  stop = Infinity,
) {
  let next = left;
  for (const { i, text } of ticks) {
    if (i > stop) break;
    const x = clamp(at(i), left, Math.max(left, g.w - text.length));
    if (x < next) continue;
    next = g.put(x, y, text, c.gray) + 2;
  }
}
function mark(g: Grid, x: number, y: number, text: string, from: number) {
  const start = clamp(x - Math.floor(text.length / 2), from, g.w - text.length);
  if (
    !g.cells[y]
      ?.slice(start, start + text.length)
      .every((d) => d.ch === " " || d.ch === "─")
  )
    return false;
  g.put(start, y, text, c.white, true);
  return true;
}
/** The frame's position, with enough lead for the final marks to settle. */
const progress = (t: number, n: number) => {
  const lag = Math.max(1, Math.min(4, n * 0.12));
  return (j: number) => (t >= 1 ? 1 : ease((t * (n + lag) - j) / lag));
};

// ---------------------------------------------------------------- Bars
type Slots = { x: number[]; size: number; index: number[]; every: number };
function slots(
  names: Scalar[],
  left: number,
  w: number,
  series = 1,
  weight?: (i: number) => number,
): Slots {
  const n = names.length;
  const minimum = series > 1 ? series + 1 : 1;
  const every = n * minimum > w ? Math.ceil(n / Math.floor(w / minimum)) : 1;
  const count = Math.ceil(n / every);
  // Keep the largest bar of each interval, so sampling cannot hide a spike.
  const index = Array.from({ length: count }, (_, j) => {
    let best = Math.min(n - 1, (j + 1) * every - 1);
    if (weight)
      for (let i = best - 1; i >= j * every; i--)
        if (weight(i) > weight(best)) best = i;
    return best;
  });
  const pitch = w / count;
  if (pitch >= series + 1) {
    const cap = Math.max(2, Math.floor(12 / series));
    const size = clamp(Math.floor((pitch * 0.72) / series), 1, cap);
    return {
      x: index.map((_, j) =>
        Math.floor(left + (j + 0.5) * pitch - (size * series) / 2),
      ),
      size,
      index,
      every,
    };
  }
  // Too tight for a gap after every bar. Separate weeks, months or years instead.
  const room = w - count,
    starts = clusters(
      index.map((i) => names[i]),
      room,
    );
  const gaps = starts?.filter(Boolean).length ?? 0;
  let past = 0;
  return {
    x: index.map((_, j) => {
      if (starts?.[j]) past++;
      return (
        left +
        j +
        (gaps ? Math.floor((past * Math.min(room, gaps * 3)) / gaps) : 0)
      );
    }),
    size: 1,
    index,
    every,
  };
}
function stackColumn(
  g: Grid,
  x: number,
  base: number,
  size: number,
  parts: { units: number; tone: string }[],
) {
  // Eighths of a cell. A cell that holds a boundary shows both colors.
  const edges: { from: number; to: number; tone: string }[] = [];
  let sum = 0;
  for (const { units, tone } of parts) {
    const from = Math.round(sum);
    sum += units;
    if (Math.round(sum) > from) edges.push({ from, to: Math.round(sum), tone });
  }
  const total = edges.at(-1)?.to ?? 0;
  for (let a = 0; a < total; a += 8) {
    const inside = edges
      .map((e) => ({
        ...e,
        from: Math.max(e.from, a),
        to: Math.min(e.to, a + 8),
      }))
      .filter((e) => e.to > e.from);
    const [first] = inside;
    const upper = inside
      .slice(1)
      .sort((p, q) => q.to - q.from - (p.to - p.from))[0];
    const height = Math.min(total - a, 8);
    // The last cell can hold two segments and empty space. Keep the outline.
    const lower = upper && height === 8 ? first.to - a : height;
    const tone =
      upper && height < 8 && upper.to - upper.from > first.to - first.from
        ? upper.tone
        : first.tone;
    g.put(
      x,
      base - 1 - a / 8,
      blocks[lower].repeat(size),
      tone,
      false,
      upper && height === 8 ? upper.tone : c.black,
    );
  }
}
function bars(g: Grid, f: Figure, { top, bottom, t }: Area): Result {
  const { rows, units } = f.table;
  const stack = f.view === "stack",
    series = stack ? 1 : f.y.length;
  const unit = units?.[f.y[0]] ?? "";
  const vectors = f.y.map((k) => rows.map((r) => value(r, k)));
  const complete = rows.map((_, i) => vectors.every((v) => v[i] != null));
  const totals = stack
    ? rows.map((_, i) =>
        vectors.some((v) => v[i] != null)
          ? vectors.reduce((s, v) => s + (v[i] ?? 0), 0)
          : null,
      )
    : vectors[0];
  const names = rows.map((r) => r[f.x]);
  const weight = (i: number) =>
    Math.max(...(stack ? [totals] : vectors).map((v) => Math.abs(v[i] ?? 0)));
  const base = bottom - 1,
    H = base - top;
  let left = indent(g),
    place = slots(names, left, g.w - left, series, weight);
  const range = (s: Slots) =>
    limits([
      0,
      ...(stack ? [totals] : vectors).flatMap((v) => s.index.map((i) => v[i])),
    ]);
  let [lo, hi] = range(place);
  const direct = columnFormat(
    place.index.map((i) => totals[i]),
    unit,
  );
  // Values on the bars replace the scale whenever every one of them fits.
  const labels =
    series === 1 &&
    H >= 7 &&
    (!stack || complete.every(Boolean)) &&
    (g.w - left) / place.index.length >=
      Math.max(...place.index.map((i) => direct(totals[i]).length)) + 1;
  const head = labels && hi > 0 ? 1 : 0,
    foot = labels && lo < 0 ? 1 : 0;
  const span = H - head - foot;
  const { ticks, step } = niceTicks(lo, hi, H >= 14 ? 4 : H >= 7 ? 3 : 2);
  const name = stepFormat(step, Math.max(hi, -lo), unit);
  if (!labels) {
    left = gutter(g, ticks.map(name));
    place = slots(names, left, g.w - left, series, weight);
    [lo, hi] = range(place);
  }
  const below =
    lo < 0
      ? hi > 0
        ? clamp(Math.round((span * -lo) / (hi - lo)), 1, span - 1)
        : span
      : 0;
  const zero = top + head + span - below;
  const k = Math.min(
    hi > 0 ? (span - below) / hi : Infinity,
    lo < 0 ? below / -lo : Infinity,
  );
  const scale = Number.isFinite(k) ? k : 0;
  if (!labels)
    scaleLabels(
      g,
      left,
      ticks
        .filter((v) => v <= hi && v >= lo)
        .sort((a, b) => Math.abs(b) - Math.abs(a))
        .map((v) => [
          v < 0
            ? Math.min(base - 1, zero + Math.round(-v * scale) - 1)
            : v > 0
              ? Math.max(top, zero - Math.round(v * scale))
              : Math.max(top, zero - (lo < 0 && hi <= 0 ? 0 : 1)),
          name(v),
        ]),
    );
  const count = place.index.length,
    stage = progress(t, count);
  const wide = place.size * series;
  recordHits(g, () =>
    place.index.map((i, j) => ({
      from: i,
      to: i,
      x: place.x[j],
      y: top,
      w: wide,
      h: H,
    })),
  );
  place.index.forEach((i, j) => {
    const p = stage(j),
      x = place.x[j];
    if (p <= 0) return;
    if (stack)
      stackColumn(
        g,
        x,
        zero,
        place.size,
        vectors.map((v, m) => ({
          units: (v[i] ?? 0) * scale * 8 * p,
          tone: p < 0.95 ? c.flash : palette[m],
        })),
      );
    else
      vectors.forEach((vec, m) => {
        const v = vec[i],
          dx = x + m * place.size;
        if (v == null) return;
        const tone =
          p < 0.95 ? c.flash : v < 0 && series === 1 ? c.red : palette[m];
        if (v > 0) g.bar(dx, zero, place.size, v * scale * p, tone);
        else if (v < 0) g.negative(dx, zero, place.size, -v * scale * p, tone);
        // A reported zero is different from a blank.
        else g.put(dx, zero - 1, "▁".repeat(place.size), c.slate);
      });
    const v = totals[i];
    if (labels && v != null && p >= 0.6)
      mark(
        g,
        x + Math.floor(wide / 2),
        v < 0
          ? zero + Math.ceil(Math.max(1, Math.round(-v * scale * 8 * p)) / 8)
          : zero -
              1 -
              Math.ceil(Math.max(1, Math.round(v * scale * 8 * p)) / 8),
        direct(v),
        left,
      );
  });
  const at = (j: number) =>
    labels
      ? place.x[j] +
        Math.floor((wide - stamp(names[place.index[j]], false).length) / 2)
      : place.x[j];
  const shown = place.index.map((i) => names[i]);
  let marks = axisTicks(shown, (j) => place.x[j], g.w - left, units?.[f.x]);
  if (labels) {
    // Bars wide enough for a value usually have room for their own name too.
    const every = shown.map((v, i) => ({ i, text: stamp(v, false) }));
    const pitch = (g.w - left) / count;
    if (every.every((d) => d.text.length < pitch)) marks = every;
  }
  bottomAxis(g, bottom - 1, marks, at, left, stopAt(t, count));
  return place.every > 1 ? { count: `largest of every ${place.every}` } : {};
}
const stopAt = (t: number, n: number) => clamp(Math.ceil(t * n) - 1, 0, n - 1);

// ---------------------------------------------------------------- Histogram
function bins(f: Figure, width: number) {
  const values = f.table.rows
    .map((r) => value(r, f.y[0]))
    .filter((v) => v != null);
  const [a, b] = limits(values);
  const n = a === b ? 1 : clamp(f.bins, 1, Math.max(1, Math.floor(width / 2)));
  const step = (b - a) / n || 1;
  const counts = Array<number>(n).fill(0);
  for (const v of values) counts[Math.min(n - 1, Math.floor((v - a) / step))]++;
  return { counts, step, from: a, to: b };
}
function histogram(g: Grid, f: Figure, { top, bottom, t }: Area): Result {
  const unit = f.table.units?.[f.y[0]] ?? "";
  let left = indent(g);
  let data = bins(f, g.w - left);
  const base = bottom - 1,
    H = base - top;
  const most = Math.max(...data.counts),
    digits = most.toLocaleString("en-US").length;
  const labels =
    H >= 7 && Math.floor((g.w - left) / data.counts.length) > digits;
  const { ticks } = niceTicks(0, most, H >= 14 ? 4 : 3, true);
  if (!labels) {
    left = gutter(
      g,
      ticks.map((v) => v.toLocaleString("en-US")),
    );
    data = bins(f, g.w - left);
  }
  const { counts, step, from, to } = data,
    n = counts.length;
  const highest = Math.max(...counts);
  if (n === 1) left = Math.floor((g.w - 12) / 2);
  const pitch = Math.min(12, Math.floor((g.w - left) / n)),
    size = Math.max(1, pitch - 1);
  const scale = (H - (labels ? 1 : 0)) / highest;
  if (!labels)
    scaleLabels(
      g,
      left,
      ticks
        .filter((v) => v <= highest)
        .reverse()
        .map((v) => [
          v ? Math.max(top, base - Math.round(v * scale)) : base - 1,
          v.toLocaleString("en-US"),
        ]),
    );
  const stage = progress(t, n),
    signed = isPercent(unit) && from < 0 && to > 0;
  recordHits(g, () =>
    counts.map((_, j) => ({
      from: j,
      to: j,
      x: left + j * pitch,
      y: top,
      w: size,
      h: H,
    })),
  );
  counts.forEach((v, j) => {
    const p = stage(j),
      x = left + j * pitch;
    if (!v || p <= 0) return;
    const a = from + j * step,
      b = a + step;
    const tone =
      p < 0.95
        ? c.flash
        : signed
          ? b <= step * 1e-9
            ? c.red
            : a < 0
              ? c.gray
              : c.lime
          : c.lime;
    g.bar(x, base, size, v * scale * p, tone);
    if (labels && p >= 0.6)
      mark(
        g,
        x + Math.floor(size / 2),
        base - 1 - Math.ceil(Math.max(1, Math.round(v * scale * p * 8)) / 8),
        v.toLocaleString("en-US"),
        left,
      );
  });
  // Label the bin edges, since a center would understate the range.
  const edges = Array.from({ length: n + 1 }, (_, j) => from + j * step);
  const name =
    from === to ? columnFormat([from], unit) : columnFormat(edges, unit);
  if (from === to) {
    g.put(left, bottom - 1, name(from), c.gray);
    return { count: "1 bin" };
  }
  const longest = Math.max(...edges.map((v) => name(v).length)) + 4;
  const every = Math.ceil(longest / pitch);
  let next = left;
  for (let j = 0; j <= n; j += every) {
    const text = name(edges[j]);
    const x = clamp(
      left + j * pitch - (j ? Math.floor(text.length / 2) : 0),
      left,
      g.w - text.length,
    );
    if (x >= next) next = g.put(x, bottom - 1, text, c.gray) + 2;
  }
  return { count: plural(n, "bin") };
}

// ---------------------------------------------------------------- Lines
const bits = [
  [1, 2, 4, 64],
  [8, 16, 32, 128],
];
// A two by four dot grid makes narrow price moves visible in a terminal. A cell
// has one ink, so where series cross it takes the color with the most dots.
function canvas(g: Grid) {
  const cells = new Map<number, Map<string, number>>();
  return {
    dot(x: number, y: number, tone: string) {
      const px = x >> 1,
        py = y >> 2;
      if (px < 0 || px >= g.w || py < 0 || py >= g.h) return;
      const at = py * g.w + px,
        cell = cells.get(at) ?? new Map<string, number>();
      cell.set(tone, (cell.get(tone) ?? 0) | bits[x & 1][y & 3]);
      cells.set(at, cell);
    },
    flush() {
      const count = (n: number) => n.toString(2).replaceAll("0", "").length;
      for (const [at, cell] of cells) {
        const x = at % g.w,
          y = Math.floor(at / g.w);
        let tone = "",
          all = 0,
          most = 0;
        for (const [ink, mask] of cell) {
          all |= mask;
          // Later entries are earlier series, which win a tie.
          if (count(mask) >= most) {
            most = count(mask);
            tone = ink;
          }
        }
        g.put(
          x,
          y,
          String.fromCharCode(0x2800 + all),
          tone,
          true,
          g.cells[y][x].bg,
        );
      }
    },
  };
}
function segment(
  [x, y]: number[],
  [x1, y1]: number[],
  visit: (x: number, y: number) => void,
) {
  const n = Math.max(1, Math.abs(x1 - x), Math.abs(y1 - y));
  for (let i = 0; i <= n; i++)
    visit(
      Math.round(x + ((x1 - x) * i) / n),
      Math.round(y + ((y1 - y) * i) / n),
    );
}
function trace(
  vec: Value[],
  last: number,
  px: (i: number) => number,
  py: (v: number) => number,
  visit: (x: number, y: number) => void,
) {
  let prev: number[] | undefined;
  for (let j = 0; j <= last; j++) {
    const v = vec[j];
    if (v == null) {
      prev = undefined;
      continue;
    }
    const next = [px(j), py(v)];
    if (prev) segment(prev, next, visit);
    else if (vec[j + 1] == null) {
      // A lone observation between gaps still needs to be visible.
      const y = next[1] - (next[1] % 4 === 3 ? 1 : 0);
      for (const [a, b] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ])
        visit(next[0] - (next[0] % 2) + a, y + b);
    } else visit(next[0], next[1]);
    prev = next;
  }
}
function measures(f: Figure) {
  const { rows, units } = f.table;
  const keys = f.view === "candle" ? [f.y[3]] : f.y;
  const vectors = keys.map((k) => rows.map((r) => value(r, k)));
  const items = keys.map((key, i) => ({
    name: title(key),
    key,
    values: vectors[i],
    unit: units?.[key] ?? "",
  }));
  for (const span of f.moving ?? [])
    items.push({
      name: "MA" + span,
      key: "MA" + span,
      values: transform(vectors[0], "sma:" + span),
      unit: units?.[keys[0]] ?? "",
    });
  return items;
}
function domain(lo: number, hi: number) {
  if (lo !== hi) return [lo, hi];
  const pad = Math.abs(hi) * 0.05 || 1;
  return [lo - pad, hi + pad];
}
function lines(g: Grid, f: Figure, { top, bottom, t, media }: Area): Result {
  const series = once(f, "measures", () => measures(f)),
    names = f.table.rows.map((r) => r[f.x]),
    n = names.length;
  const area = f.view === "area",
    single = series.length === 1,
    unit = series[0].unit;
  const base = bottom - 1,
    H = base - top;
  const [min, max] = limits(series.flatMap((s) => s.values));
  let [lo, hi] = domain(min, max);
  // An area is measured from zero when that still leaves the shape readable.
  if (area && min > 0 && min < max * 0.4) lo = 0;
  if (area && max < 0 && max > min * 0.4) hi = 0;
  const annotate = single && H >= 9 && min !== max;
  const head = annotate && hi !== 0 ? 1.2 : 0.25,
    foot = annotate && lo !== 0 ? 1.2 : lo === 0 ? 0 : 0.25;
  const per = (hi - lo) / Math.max(1, H - head - foot);
  hi += head * per;
  lo -= foot * per;
  const { ticks, step } = niceTicks(lo, hi, H >= 14 ? 5 : H >= 8 ? 4 : 3);
  const name = stepFormat(
    step,
    Math.max(Math.abs(lo), Math.abs(hi)),
    unit,
    isPercent(unit) && min < 0 && max > 0,
  );
  const left = gutter(g, ticks.map(name)),
    w = g.w - left;
  const level = (v: number) =>
    clamp(((hi - v) / (hi - lo)) * (H * 4 - 1), 0, H * 4 - 1);
  const column = (i: number) => (n === 1 ? w : (i / (n - 1)) * (w * 2 - 1));
  const py = (v: number) => Math.round(level(v)),
    px = (i: number) => Math.round(column(i));
  if (!media)
    for (const v of ticks) {
      const y = top + Math.floor(py(v) / 4);
      g.put(left, y, "─".repeat(w), v === 0 && min < 0 ? c.slate : hairline);
    }
  scaleLabels(
    g,
    left,
    ticks.map((v) => [top + Math.floor(py(v) / 4), name(v)]),
  );
  const last = stopAt(t, n);
  const falling = area && single && max <= 0;
  if (area && !media) {
    // Shade toward zero, or to the floor when zero is outside the range.
    const curve = new Map<number, [number, number]>();
    trace(series[0].values, last, px, py, (x, y) => {
      const at = curve.get(x >> 1) ?? [y, y];
      curve.set(x >> 1, [Math.min(at[0], y), Math.max(at[1], y)]);
    });
    const zero = Math.floor(py(clamp(0, lo, hi)) / 4);
    const shadeRows = (x: number, a: number, b: number, tone: string) => {
      for (let y = a; y <= b; y++)
        g.put(left + x, top + y, " ", c.black, false, mix(c.black, tone, 0.24));
    };
    for (const [x, [upper, lower]] of curve) {
      const from = Math.floor(upper / 4),
        to = Math.floor(lower / 4);
      if (max > 0) shadeRows(x, from + 1, zero, c.lime);
      if (min < 0)
        shadeRows(
          x,
          max > 0 ? zero + 1 : zero,
          to - 1,
          single ? c.red : palette[0],
        );
    }
  }
  const ink = canvas(g);
  for (let i = series.length - 1; i >= 0; i--) {
    const tone = falling ? c.red : palette[i];
    if (media)
      recordTrace(
        g,
        series[i].values,
        last,
        (j) => left * 2 + column(j),
        (v) => top * 4 + level(v),
        tone,
        i === 0
          ? {
              ticks: ticks.map((v) => ({
                value: v,
                color: v === 0 && min < 0 ? c.slate : hairline,
              })),
              left,
              right: g.w,
              fill: area
                ? { above: c.lime, below: single ? c.red : palette[0] }
                : undefined,
            }
          : undefined,
      );
    else
      trace(series[i].values, last, px, py, (x, y) =>
        ink.dot(left * 2 + x, top * 4 + y, tone),
      );
  }
  ink.flush();
  if (t < 1)
    series.forEach((s) => {
      const v = s.values[last];
      if (v != null)
        g.put(left + (px(last) >> 1), top + (py(v) >> 2), "●", c.flash);
    });
  if (annotate) {
    const text = precise(unit, min, max);
    const peak = (v: number, side: number) => {
      const i = series[0].values.indexOf(v);
      if (i <= last && v !== 0)
        mark(
          g,
          left + (px(i) >> 1),
          clamp(top + (py(v) >> 2) + side, top, base - 1),
          text(v),
          left,
        );
    };
    peak(max, -1);
    peak(min, 1);
  }
  recordHits(g, () =>
    names.map((_, i) => ({
      from: i,
      to: i,
      x: left + column(i) / 2,
      y: top,
      w: 0,
      h: H,
    })),
  );
  const at = (i: number) => left + (px(i) >> 1);
  bottomAxis(
    g,
    bottom - 1,
    once(f, `axis ${left} ${w}`, () =>
      axisTicks(names, at, w, f.table.units?.[f.x]),
    ),
    at,
    left,
    last,
  );
  return {};
}
/** Extra digits when the whole range would otherwise round to one number. */
function precise(unit: string, min: number, max: number): Format {
  const size = Math.max(Math.abs(min), Math.abs(max)),
    span = max - min;
  const plus = isPercent(unit) && min < 0 && max > 0;
  if (size >= 1e3 && span > 0 && span < size * 0.02)
    return stepFormat(10 ** Math.floor(Math.log10(span / 50)), size, unit);
  return (v) =>
    (plus && v != null && v > 0 ? "+" : "") + fmt(v, symbolUnit(unit));
}

// ---------------------------------------------------------------- Candles
type Candle = {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  first: number;
  last: number;
};
function candles(f: Figure, width: number): { all: Candle[]; every: number } {
  const { rows } = f.table,
    [o, h, l, cl, v] = f.y;
  const every =
    rows.length <= width
      ? 1
      : Math.ceil(rows.length / Math.max(1, Math.floor(width / 2)));
  const all: Candle[] = [];
  for (let i = 0; i < rows.length; i += every) {
    const group = rows.slice(i, i + every);
    const sizes = v ? group.map((r) => value(r, v)) : [];
    all.push({
      open: value(group[0], o)!,
      close: value(group.at(-1)!, cl)!,
      high: Math.max(...group.map((r) => value(r, h)!)),
      low: Math.min(...group.map((r) => value(r, l)!)),
      volume: sizes.some((x) => x != null)
        ? sizes.reduce<number>((s, x) => s + (x ?? 0), 0)
        : null,
      first: i,
      last: i + group.length - 1,
    });
  }
  return { all, every };
}
const candleTone = (d: Candle) => (d.close >= d.open ? c.lime : c.red);
function candle(g: Grid, f: Figure, { top, bottom, t, media }: Area): Result {
  const { rows, units } = f.table,
    n = rows.length,
    unit = units?.[f.y[3]] ?? "";
  const names = rows.map((r) => r[f.x]);
  const averaged = once(f, "measures", () => measures(f)).slice(1);
  const space = bottom - top;
  const [min, max] = [
    limits(rows.map((r) => value(r, f.y[2])))[0],
    limits(rows.map((r) => value(r, f.y[1])))[1],
  ];
  const traded = !!f.y[4] && rows.some((r) => (value(r, f.y[4]) ?? 0) > 0);
  // Volume has its own panel with a blank row above. It never shares price rows.
  const titled = traded && space >= 20;
  const depth =
    traded && space >= 10 ? clamp(Math.round(space * 0.16), 2, 6) : 0;
  const base = bottom - 1 - depth - (depth ? (titled ? 2 : 1) : 0),
    H = base - top;
  const annotate = H >= 9 && min !== max;
  let [lo, hi] = domain(min, max);
  const room = annotate ? 1.1 : 0.2,
    per = (hi - lo) / Math.max(1, H - 2 * room);
  hi += room * per;
  lo -= room * per;
  const { ticks, step } = niceTicks(lo, hi, H >= 12 ? 5 : H >= 7 ? 4 : 2);
  const name = stepFormat(step, Math.max(Math.abs(lo), Math.abs(hi)), unit);
  const left = gutter(g, ticks.map(name)),
    w = g.w - left;
  const { all, every } = candles(f, w);
  const place = slots(
    all.map((d) => names[d.first]),
    left,
    w,
  );
  // An odd body keeps the wick in the middle.
  const size = Math.min(5, place.size - (place.size % 2 ? 0 : 1));
  const x = all.map((_, j) =>
    place.size > 1
      ? Math.floor(left + ((j + 0.5) * w) / all.length - size / 2)
      : place.x[j],
  );
  const mid = Math.floor(size / 2);
  const py = (v: number) => clamp(((hi - v) / (hi - lo)) * H, 0, H);
  const rowAt = (v: number) => top + Math.min(H - 1, Math.floor(py(v)));
  for (const v of ticks) g.put(left, rowAt(v), "─".repeat(w), hairline);
  scaleLabels(
    g,
    left,
    ticks.map((v) => [rowAt(v), name(v)]),
  );
  const last = stopAt(t, all.length);
  // Averages are drawn first, so a candle is never hidden behind one.
  const center = rows.map((_, i) => {
    const j = Math.floor(i / every),
      inside = (i - all[j].first + 0.5) / (all[j].last - all[j].first + 1);
    const from = x[j] + mid;
    return every === 1 ? from * 2 + 1 : (from - 1 + inside * 2) * 2;
  });
  const through = all[Math.min(last, all.length - 1)].last;
  const ink = canvas(g);
  for (let i = averaged.length - 1; i >= 0; i--) {
    const values = averaged[i].values.map((v) =>
      v != null && (v < lo || v > hi) ? null : v,
    );
    const level = (v: number) => (py(v) / H) * (H * 4 - 1);
    if (media)
      recordTrace(
        g,
        values,
        through,
        (j) => center[j],
        (v) => top * 4 + level(v),
        averages[i],
      );
    else
      trace(
        values,
        through,
        (j) => Math.round(center[j]),
        (v) => Math.round(level(v)),
        (dx, dy) => ink.dot(dx, top * 4 + dy, averages[i]),
      );
  }
  ink.flush();
  recordHits(g, () =>
    all.map((d, j) => ({
      from: d.first,
      to: d.last,
      x: x[j],
      y: top,
      w: size,
      h: bottom - 1 - top,
    })),
  );
  all.forEach((d, j) => {
    if (j > last) return;
    const tone = candleTone(d);
    const [high, low] = [py(d.high), py(d.low)];
    const a = py(Math.max(d.open, d.close)),
      b = py(Math.min(d.open, d.close));
    let from = Math.round(a),
      to = Math.round(b);
    const doji = b - a < 0.35;
    if (doji) to = from = Math.min(H - 1, Math.floor((a + b) / 2));
    else if (from === to) {
      from = Math.min(H - 1, Math.floor((a + b) / 2));
      to = from + 1;
    }
    const start = Math.min(from, Math.round(high * 2) / 2),
      end = Math.max(to, Math.round(low * 2) / 2);
    for (let r = Math.floor(start); r < Math.ceil(end); r++) {
      if (r >= from && r < to) continue;
      if (doji && r === from) continue;
      g.put(
        x[j] + mid,
        top + r,
        r + 0.5 === start ? "╷" : r + 0.5 === end ? "╵" : "│",
        tone,
      );
    }
    if (doji) {
      const above = high < from + 0.25,
        under = low > from + 0.75;
      g.put(x[j], top + from, "━".repeat(size), tone);
      g.put(
        x[j] + mid,
        top + from,
        above && under ? "┿" : above ? "┷" : under ? "┯" : "━",
        tone,
      );
    } else
      for (let r = from; r < to; r++)
        g.put(x[j], top + r, "█".repeat(size), tone);
  });
  if (annotate) {
    const text = precise(unit, min, max);
    const high = all.findIndex((d) => d.high === max),
      low = all.findIndex((d) => d.low === min);
    if (high <= last)
      mark(g, x[high] + mid, Math.max(top, rowAt(max) - 1), text(max), left);
    if (low <= last)
      mark(
        g,
        x[low] + mid,
        Math.min(base - 1, rowAt(min) + 1),
        text(min),
        left,
      );
  }
  if (depth) {
    const most = Math.max(...all.map((d) => d.volume ?? 0));
    const now = all[Math.min(last, all.length - 1)];
    if (titled) {
      const show = columnFormat([now.volume, most], "");
      legend(
        g,
        base + 1,
        [{ name: title(f.y[4]), tone: c.slate }],
        "Peak " + show(most),
        "",
        show(now.volume),
      );
    }
    all.forEach((d, j) => {
      if (j <= last && d.volume)
        g.bar(x[j], bottom - 1, size, (depth * d.volume) / most, c.slate);
    });
  }
  bottomAxis(
    g,
    bottom - 1,
    axisTicks(
      all.map((d) => names[d.first]),
      (j) => x[j],
      w,
    ),
    (j) => x[j],
    left,
    last,
  );
  return every > 1 ? { count: `${every} per candle` } : {};
}

// ---------------------------------------------------------------- Scatter
function scatter(g: Grid, f: Figure, { top, bottom, t }: Area): Result {
  const { rows, units } = f.table,
    unit = units?.[f.y[0]] ?? "";
  const { points, dates } = once(f, "points", () => {
    const xs = rows.map((r) => coordinate(r[f.x]));
    return {
      dates: rows.some((r, i) => xs[i] != null && value(r, f.x) == null),
      points: f.y
        .flatMap((k, s) =>
          rows.map((r, i) => ({ i, s, x: xs[i], y: value(r, k) })),
        )
        .filter(
          (p): p is { i: number; s: number; x: number; y: number } =>
            p.x != null && p.y != null,
        ),
    };
  });
  const base = bottom - 1,
    H = base - top;
  const widen = (lo: number, hi: number, part: number) => {
    const [a, b] = domain(lo, hi),
      pad = (b - a) * part;
    return [a - pad, b + pad];
  };
  const [min, max] = limits(points.map((p) => p.y));
  const [lo, hi] = widen(min, max, 0.6 / H);
  const { ticks, step } = niceTicks(lo, hi, H >= 14 ? 5 : H >= 8 ? 4 : 3);
  const name = stepFormat(
    step,
    Math.max(Math.abs(lo), Math.abs(hi)),
    unit,
    isPercent(unit) && min < 0 && max > 0,
  );
  const left = gutter(g, ticks.map(name)),
    w = g.w - left;
  const [first, final] = limits(points.map((p) => p.x));
  const [a, b] = widen(first, final, 1.5 / w);
  const px = (v: number) =>
    left + clamp(Math.round(((v - a) / (b - a)) * (w - 1)), 0, w - 1);
  const py = (v: number) =>
    top + clamp(Math.round(((hi - v) / (hi - lo)) * (H - 1)), 0, H - 1);
  for (const v of ticks)
    g.put(left, py(v), "─".repeat(w), v === 0 && min < 0 ? c.slate : hairline);
  scaleLabels(
    g,
    left,
    ticks.map((v) => [py(v), name(v)]),
  );
  recordHits(g, () =>
    points.map((p) => ({
      from: p.i,
      to: p.i,
      series: p.s,
      x: px(p.x),
      y: py(p.y),
      w: 1,
      h: 1,
    })),
  );
  const last = stopAt(t, rows.length),
    used = new Set<number>();
  for (const p of points.slice().reverse()) {
    if (p.i > last) continue;
    const x = px(p.x),
      y = py(p.y);
    used.add(y * g.w + x);
    g.put(x, y, "●", t < 1 && p.i === last ? c.flash : palette[p.s]);
  }
  // Text can sit on a gridline, but never on a point or another name.
  const clear = (x: number, y: number, size: number) =>
    x >= left &&
    x + size <= g.w &&
    y >= top &&
    y < base &&
    g.cells[y]
      .slice(Math.max(left, x - 1), x + size + 1)
      .every(
        (d, i) =>
          d.ch === " " ||
          d.ch === "─" ||
          (d.ch === "●" && (i === 0 || i === size + 1) && size > 0 && false),
      );
  if (f.label)
    for (const p of points) {
      if (p.i > last || p.s) continue;
      const text = shorten(label(rows[p.i][f.label]), 16);
      if (text === "—") continue;
      const x = px(p.x),
        y = py(p.y),
        half = Math.floor(text.length / 2);
      for (const [dx, dy] of [
        [x + 2, y],
        [x - text.length - 1, y],
        [x - half, y - 1],
        [x - half, y + 1],
      ])
        if (
          clear(dx === x + 2 ? dx + 0 : dx, dy, text.length) ||
          (dy === y && beside(g, dx, dy, text.length, x, left, base, top))
        ) {
          g.put(dx, dy, text, c.white);
          break;
        }
    }
  if (dates) {
    const count = clamp(Math.floor(w / 16), 2, 6);
    const at = Array.from({ length: count }, (_, j) =>
      new Date(first + ((final - first) * j) / (count - 1 || 1)).toISOString(),
    );
    const clock = final - first < 3 * 864e5;
    bottomAxis(
      g,
      bottom - 1,
      at.map((v, i) => ({
        i,
        text: clock ? stamp(v).slice(0, -7) : stamp(v, false),
      })),
      (j) => px(Date.parse(at[j])) - (j ? 5 : 0),
      left,
    );
  } else {
    const xu = units?.[f.x] ?? "",
      marks = niceTicks(a, b, clamp(Math.floor(w / 12), 2, 7));
    const text = stepFormat(marks.step, Math.max(Math.abs(a), Math.abs(b)), xu);
    bottomAxis(
      g,
      bottom - 1,
      marks.ticks.map((v, i) => ({ i, text: text(v) })),
      (j) => px(marks.ticks[j]) - Math.floor(text(marks.ticks[j]).length / 2),
      left,
    );
  }
  const hidden = points.filter((p) => p.i <= last).length - used.size;
  return t >= 1 && hidden ? { count: `${hidden} overlapping` } : {};
}
function beside(
  g: Grid,
  x: number,
  y: number,
  size: number,
  point: number,
  left: number,
  base: number,
  top: number,
) {
  if (x < left || x + size > g.w || y < top || y >= base) return false;
  for (let i = x - 1; i <= x + size; i++) {
    const ch = g.cells[y][i]?.ch ?? " ";
    if (i !== point && i !== x - 1 + (x > point ? 0 : size + 1))
      if (ch !== " " && ch !== "─") return false;
  }
  return true;
}

// ---------------------------------------------------------------- Rank
const pages = (rows: number, room: number, page = 0) =>
  Math.min(Math.floor((rows - 1) / room), page) * room;
const showing = (from: number, size: number, total: number, word = "rows") =>
  size === total
    ? undefined
    : `${word} ${from + 1}–${from + size} of ${total.toLocaleString("en-US")}`;
function rank(g: Grid, f: Figure, { top, bottom, t }: Area): Result {
  const rows = f.table.rows,
    key = f.y[0],
    unit = f.table.units?.[key] ?? "";
  const h = bottom - top,
    from = pages(rows.length, h, f.page);
  const slice = rows.slice(from, from + h);
  const left = indent(g);
  const values = slice.map((r) => value(r, key));
  const show = once(f, "format", () =>
    columnFormat(
      rows.map((r) => value(r, key)),
      unit,
    ),
  );
  const tagged =
    key !== "last" && slice.some((r) => value(r, "last") != null) && g.w >= 64;
  const price = columnFormat(
    slice.map((r) => value(r, "last")),
    f.table.units?.last,
  );
  const names = slice.map((r) => stamp(r[f.x], true, f.table.units?.[f.x]));
  const long = Math.min(
    Math.max(...names.map((s) => s.length)),
    Math.floor(g.w * 0.32),
  );
  const quoted = tagged
    ? Math.max(...slice.map((r) => price(value(r, "last")).length))
    : 0;
  const right = Math.max(...values.map((v) => show(v).length));
  const start = left + long + (quoted ? quoted + 2 : 0) + 2,
    w = g.w - start - right - 2;
  const [lo, hi] = limits([0, ...rows.map((r) => value(r, key))]);
  // Two rows of bar and one of space when it fits, as in a printed table.
  const stride = clamp(Math.floor((h + 1) / slice.length), 1, 3),
    thick = stride === 3 ? 2 : 1;
  const span = hi - lo || 1;
  const below =
    lo < 0 ? (hi > 0 ? clamp(Math.round((-lo / span) * w), 1, w - 1) : w) : 0;
  const scale = Math.min(
    hi > 0 ? (w - below) / hi : Infinity,
    lo < 0 ? below / -lo : Infinity,
  );
  const zero = start + below,
    stage = progress(t, slice.length);
  recordHits(g, () =>
    slice.map((_, i) => ({
      from: from + i,
      to: from + i,
      x: 0,
      y: top + i * stride,
      w: g.w,
      h: thick,
    })),
  );
  slice.forEach((r, i) => {
    const y = top + i * stride,
      v = values[i],
      p = stage(i);
    if (p <= 0) return;
    g.put(left, y, shorten(names[i], long), c.white, true);
    if (quoted)
      g.put(
        left + long + 2,
        y,
        price(value(r, "last")).padStart(quoted),
        c.gray,
      );
    if (v) {
      const size = Math.max(1, Math.round(Math.abs(v) * scale * p));
      for (let j = 0; j < thick; j++)
        g.put(
          zero - (v < 0 ? size : 0),
          y + j,
          "█".repeat(size),
          p < 0.95 ? c.flash : v < 0 ? c.red : c.lime,
        );
    } else if (v === 0) g.put(zero, y, "▏", c.gray);
    g.right(y, show(v), v == null ? c.gray : c.white, true);
  });
  const count = showing(from, slice.length, rows.length);
  return count ? { count, more: "[ ] pages" } : {};
}

// ---------------------------------------------------------------- Heatmap
function shade(f: Figure) {
  const vals = f.table.rows.flatMap((r) =>
    f.y.map((k) => value(r, k)).filter((v) => v != null),
  );
  const pearson = f.table.meta?.statistic === "Pearson";
  const [min, max] = pearson ? [-1, 1] : limits(vals);
  const mixed = min < 0;
  const plus = pearson || !mixed ? c.blue : c.lime;
  const size = Math.max(Math.abs(min), Math.abs(max)) || 1;
  // Values that span orders of magnitude would leave every small one alike.
  const log = !mixed && min > 0 && max / min > 20;
  const sorted = vals.map(Math.abs).sort((a, b) => a - b);
  const high = sorted[Math.floor((sorted.length - 1) * 0.9)] ?? size;
  const cap = !pearson && !log && high > 0 && size > high * 4 ? high : size;
  const level = (v: number) =>
    log
      ? Math.log(v / min) / Math.log(max / min)
      : mixed
        ? Math.abs(v) / cap
        : max === min
          ? 0.5
          : cap < size
            ? v / cap
            : (v - min) / (max - min);
  const tint = (v: number) =>
    mix(panel, v < 0 ? c.red : plus, 0.1 + 0.85 * clamp(level(v), 0, 1));
  const low = mixed ? (min < 0 && max > 0 ? -cap : min) : min;
  const top = mixed ? (max > 0 ? cap : 0) : cap < size ? cap : max;
  const steps = Array.from({ length: 9 }, (_, i) =>
    log ? min * (max / min) ** (i / 8) : low + ((top - low) * i) / 8,
  );
  return { tint, low, top, steps, log, capped: cap < size, mixed };
}
function heatmap(g: Grid, f: Figure, { top, bottom, t }: Area): Result {
  const { rows, units } = f.table,
    left = indent(g);
  // Columns that share a unit share one precision.
  const measured = (digits: number) => {
    const kinds = new Map<string, Format>();
    const show = new Map(
      f.y.map((k) => {
        const unit = units?.[k] ?? "";
        if (!kinds.has(unit))
          kinds.set(
            unit,
            columnFormat(
              f.y
                .filter((o) => (units?.[o] ?? "") === unit)
                .flatMap((o) => rows.map((r) => value(r, o))),
              unit,
              digits,
            ),
          );
        return [k, kinds.get(unit)!];
      }),
    );
    const longest = f.y.reduce(
      (s, k) =>
        rows.reduce((m, r) => Math.max(m, show.get(k)!(value(r, k)).length), s),
      0,
    );
    return { show, longest };
  };
  const formats = (digits: number) =>
    once(f, "cells " + digits, () => measured(digits));
  const names = once(f, "names", () =>
    rows.map((r) => stamp(r[f.x], true, units?.[f.x])),
  );
  const side = clamp(
    names.reduce((m, s) => Math.max(m, s.length), title(f.x).length) + 2,
    5,
    Math.floor(g.w * 0.3),
  );
  const heads = f.y.map((k) =>
    moment(k)?.month ? stamp(k, false) : k.replaceAll("_", " "),
  );
  const wide = g.w - left - side,
    name = Math.min(12, Math.max(...heads.map((s) => s.length)));
  const fitting = (digits: number) =>
    clamp(
      Math.floor(
        (wide + 1) / clamp(Math.max(name, formats(digits).longest) + 2, 6, 18),
      ),
      1,
      f.y.length,
    );
  // One decimal is enough when it brings every column onto the screen.
  const digits = fitting(2) < f.y.length && fitting(1) === f.y.length ? 1 : 2;
  const { show } = formats(digits),
    fit = fitting(digits);
  const offset = clamp(f.offset ?? 0, 0, f.y.length - 1);
  const fields = f.y.slice(offset, offset + fit);
  const size = Math.min(24, Math.floor((wide + 1) / fit));
  const h = bottom - top - 1,
    from = pages(rows.length, h, f.page);
  const slice = rows.slice(from, from + h);
  const stride = clamp(Math.floor(h / slice.length), 1, 3);
  const center = Math.floor((stride - 1) / 2);
  recordHits(g, () =>
    slice.flatMap((_, i) =>
      fields.map((_, j) => ({
        from: from + i,
        to: from + i,
        series: offset + j,
        x: left + side + j * size,
        y: top + 1 + i * stride,
        w: size - 1,
        h: stride,
      })),
    ),
  );
  const { tint } = once(f, "shade", () => shade(f));
  g.put(left, top, shorten(title(f.x), side - 1), c.gray);
  slice.forEach((_, i) =>
    g.put(
      left,
      top + 1 + i * stride + center,
      shorten(names[from + i], side - 1),
      c.white,
      true,
    ),
  );
  fields.forEach((field, j) => {
    const x = left + side + j * size,
      inner = size - 1;
    g.put(
      x,
      top,
      shorten(heads[offset + j], inner).padStart(inner - 1),
      c.gray,
    );
    slice.forEach((r, i) => {
      if (t < ((i + j) / (slice.length + fields.length)) * 0.9) return;
      const v = value(r, field);
      const bg = v == null ? c.black : tint(v);
      const ink =
        v == null
          ? c.gray
          : contrast(bg, c.flash) >= contrast(bg, c.black)
            ? c.flash
            : c.black;
      const text = shorten(show.get(field)!(v), inner);
      for (let k = 0; k < stride; k++)
        g.put(
          x,
          top + 1 + i * stride + k,
          k === center
            ? (text.padStart(inner - 1) + " ").slice(0, inner)
            : (stride === 2 && v != null ? "▄" : " ").repeat(inner),
          k === center ? ink : c.black,
          v != null,
          bg,
        );
    });
  });
  const parts = [
    showing(from, slice.length, rows.length),
    showing(offset, fields.length, f.y.length, "columns"),
  ].filter(Boolean);
  return parts.length
    ? {
        count: parts.join(", "),
        more: [
          slice.length < rows.length ? "[ ] pages" : "",
          fields.length < f.y.length ? ", . columns" : "",
        ]
          .filter(Boolean)
          .join("  "),
      }
    : {};
}
function ramp(g: Grid, f: Figure, y: number) {
  const { low, top, steps, tint, log, capped, mixed } = once(f, "shade", () =>
    shade(f),
  );
  const unit = f.table.units?.[f.y[0]] ?? "";
  const show = columnFormat([low, top], unit);
  const same = f.y.every((k) => (f.table.units?.[k] ?? "") === unit);
  const [a, b] = same
    ? [
        (capped && mixed ? "≤ " : "") + show(low),
        (capped ? "≥ " : "") + show(top),
      ]
    : ["low", "high"];
  let x = g.right(y, b, c.gray) - 1 - steps.length;
  steps.forEach((v, i) => g.put(x + i, y, " ", c.white, false, tint(v)));
  x -= a.length + 1;
  g.put(x, y, a, c.gray);
  const name =
    f.table.meta?.statistic === "Pearson"
      ? "Correlation"
      : f.y.length === 1
        ? title(f.y[0])
        : unitWord(unit)
          ? title(unitWord(unit))
          : isPercent(unit)
            ? "Percent"
            : "Value";
  const end = g.put(indent(g), y, name, c.white, true) + 2;
  const tag = log
    ? "log color scale"
    : capped
      ? "color stops at 90th percentile"
      : "";
  if (tag && end + tag.length + 2 <= x) g.put(end, y, tag, c.gray);
}

// ---------------------------------------------------------------- Table
function table(g: Grid, f: Figure, { top, bottom, t }: Area): Result {
  const { rows, units } = f.table,
    left = indent(g);
  const offset = clamp(f.offset ?? 0, 0, f.fields.length - 1);
  const h = bottom - top - 1,
    from = pages(rows.length, h, f.page);
  const slice = rows.slice(from, from + h);
  const room = g.w - left;
  const cells = f.fields.slice(offset).map((key) => {
    const filled = slice
      .map((r) => r[key])
      .filter((v) => v != null && v !== "");
    const number =
      filled.length > 0 && filled.every((v) => numeric(v) !== null);
    const dates = filled.map(moment);
    // A daily bar's midnight adds nothing. Any other time stays as provided.
    const daily =
      dates.length > 0 && dates.every((m) => m?.day && m.time && midnight(m));
    const text = slice.map((r) => {
      const v = r[key];
      if (daily && v != null) return String(v).slice(0, 10);
      return typeof v === "number" && !Number.isInteger(v)
        ? String(Number(v.toPrecision(12))).replace("-", "−")
        : typeof v === "number"
          ? String(v).replace("-", "−")
          : label(v);
    });
    const unit = units?.[key];
    const sign = !unit
      ? ""
      : /^(usd|dollars?|\$)$/i.test(unit)
        ? "$"
        : /^(%|percent|pct)$/i.test(unit)
          ? "%"
          : unit === "ratio" || unit === "number" || unit === key
            ? ""
            : unit;
    const name = key + (sign && sign.length < 10 ? " " + sign : "");
    return {
      key,
      name,
      text,
      number,
      size: Math.max(4, name.length, ...text.map((s) => s.length)),
    };
  });
  // Give short columns their full width before trimming long text.
  const natural = cells.reduce((s, d) => s + d.size + 2, -2);
  const cap = natural <= room ? Infinity : Math.max(14, Math.floor(room / 2.6));
  const shown: (typeof cells)[number][] = [];
  let used = 0;
  for (const d of cells) {
    const size = Math.min(d.size, cap, room);
    if (shown.length && used + size > room) {
      const rest = room - used;
      if (!d.number && rest >= 12) shown.push({ ...d, size: rest });
      break;
    }
    shown.push({ ...d, size });
    used += size + 2;
  }
  let spare = room - shown.reduce((s, d) => s + d.size + 2, -2);
  shown.forEach((d, i) => {
    const want = cells[i].size - d.size,
      add = clamp(want, 0, Math.max(0, spare));
    d.size += add;
    spare -= add;
  });
  let x = left;
  shown.forEach((d, column) => {
    const align = (s: string) =>
      d.number ? shorten(s, d.size).padStart(d.size) : shorten(s, d.size);
    g.put(x, top, align(d.name), c.gray);
    d.text.forEach((s, i) => {
      if (t < 1 && i > slice.length * t * 1.6) return;
      g.put(
        x,
        top + 1 + i,
        align(s),
        s === "—" ? c.gray : d.number && s.startsWith("−") ? c.red : c.white,
        column === 0 && s !== "—",
      );
    });
    x += d.size + 2;
  });
  const parts = [
    showing(from, slice.length, rows.length),
    showing(offset, shown.length, f.fields.length, "columns"),
  ].filter(Boolean);
  return parts.length
    ? {
        count: parts.join(", "),
        more: [
          slice.length < rows.length ? "[ ] pages" : "",
          shown.length < f.fields.length ? ", . columns" : "",
        ]
          .filter(Boolean)
          .join("  "),
      }
    : {};
}

// ---------------------------------------------------------------- Words
type Line = { text: string; tone: string; late?: boolean };
const urgent = /partial|truncat|incomplete|\bfirst \d|stopped|limit|showing/i;
function findings(f: Figure): Line[] {
  const { rows, units, meta } = f.table,
    unit = units?.[f.y[0]] ?? "";
  const out: Line[] = [];
  const say = (text: string) => out.push({ text, tone: c.white, late: true });
  const where = (i: number) => {
    const v = rows[i][f.x],
      m = moment(v);
    if (m) return (m.day ? " on " : " in ") + stamp(v);
    return (
      (numeric(v) === null ? " for " : ` at ${f.x.replaceAll("_", " ")} `) +
      stamp(v, true, units?.[f.x])
    );
  };
  const extremes = (high: Value[], low: Value[]) => {
    const max = limits(high)[1],
      min = limits(low)[0],
      count = low.filter((v) => v != null).length;
    if (count < 2) return;
    const show = precise(unit, min, max);
    if (min === max) say(`Every value is ${show(max)}`);
    else if (max === 0 && isPercent(unit))
      say(`Lowest ${show(min)}${where(low.indexOf(min))}`);
    else
      say(
        `High ${show(max)}${where(high.indexOf(max))}, low ${show(min)}${where(low.indexOf(min))}`,
      );
  };
  const blank = (keys: string[]) => {
    const missing = keys
      .map((k) => [k, rows.filter((r) => value(r, k) == null).length] as const)
      .filter(([, n]) => n);
    if (missing.length)
      out.push({
        text:
          "Blank: " +
          missing
            .map(
              ([k, n]) => `${title(k)} ${n} of ${plural(rows.length, "row")}`,
            )
            .join(", "),
        tone: c.gray,
      });
  };
  const column = (k: string) => rows.map((r) => value(r, k));
  if (f.view === "candle") {
    extremes(column(f.y[1]), column(f.y[2]));
  } else if (f.view === "line" || f.view === "area" || f.view === "bar") {
    if (f.y.length === 1) extremes(column(f.y[0]), column(f.y[0]));
    else {
      const all = f.y.map((k) => limits(column(k)));
      const [min, max] = limits(all.flat());
      const show = precise(unit, min, max);
      say(
        "Range: " +
          f.y
            .map(
              (k, i) => `${title(k)} ${show(all[i][0])} to ${show(all[i][1])}`,
            )
            .join(", "),
      );
    }
    blank(f.y);
  } else if (f.view === "stack") {
    const totals = rows.map((r) =>
      f.y.every((k) => value(r, k) != null)
        ? f.y.reduce((s, k) => s + value(r, k)!, 0)
        : null,
    );
    const max = limits(totals)[1];
    if (totals.some((v) => v != null))
      say(
        `Largest complete total ${fmt(max, symbolUnit(unit))}${where(totals.indexOf(max))}`,
      );
    blank(f.y);
  } else if (f.view === "histogram") {
    const v = column(f.y[0])
      .filter((x) => x != null)
      .sort((a, b) => a - b);
    const show = columnFormat(
      [v[Math.floor(v.length / 2)], v[0], v.at(-1)!],
      unit,
    );
    const median =
      (v[Math.floor(v.length / 2)] + v[Math.floor((v.length - 1) / 2)]) / 2;
    const mean = v.reduce((s, x) => s + x, 0) / v.length;
    say(
      `${plural(v.length, "value")} from ${show(v[0])} to ${show(v.at(-1)!)}. Median ${show(median)}, mean ${show(mean)}`,
    );
    blank(f.y);
  } else if (f.view === "rank" && rows.length > 1) {
    const all = column(f.y[0]),
      [lo, hi] = limits(all),
      show = columnFormat(all, unit);
    if (lo !== hi) {
      const name = (v: number) =>
        stamp(rows[all.indexOf(v)][f.x], true, units?.[f.x]);
      say(
        `${name(hi)} is highest at ${show(hi)}, ${name(lo)} lowest at ${show(lo)}`,
      );
    }
    if (rows.every((r) => typeof r.last_at === "string")) {
      const at = rows.reduce(
        (s, r) => (String(r.last_at) > s ? String(r.last_at) : s),
        "",
      );
      out.push({ text: "Latest trade " + stamp(at), tone: c.gray });
    }
  } else if (f.view === "scatter") {
    const missing = rows.filter(
      (r) => coordinate(r[f.x]) == null || value(r, f.y[0]) == null,
    ).length;
    if (missing)
      out.push({
        text: `${plural(missing, "row")} without both values`,
        tone: c.gray,
      });
  }
  const spoken = (f.table.notes ?? []).filter(Boolean);
  const notes = spoken
    .filter((s) => explain(s) === s || f.y.length !== 1)
    .map((s) => ({
      text: explain(s),
      tone: urgent.test(s) ? c.white : c.gray,
      first: urgent.test(s),
    }));
  const cut =
    meta?.partial === true ||
    meta?.truncated === true ||
    meta?.complete === false;
  if (
    cut &&
    !spoken.some((s) =>
      /partial|truncat|incomplete|covers part|first /i.test(s),
    )
  )
    notes.unshift({
      text: "Partial result. More rows exist.",
      tone: c.white,
      first: true,
    });
  return [
    ...notes.filter((d) => d.first && /partial|incomplete/i.test(d.text)),
    ...out,
    ...notes.filter((d) => d.first && !/partial|incomplete/i.test(d.text)),
    ...notes.filter((d) => !d.first),
  ];
}
function wrap(text: string, width: number) {
  const out: string[] = [];
  while (text.length > width) {
    const space = text.lastIndexOf(" ", width),
      at = space < width * 0.4 ? width : space;
    out.push(text.slice(0, at));
    text = text.slice(at).trimStart();
  }
  return [...out, text];
}
/** Lay out the notes within a row budget and say how many did not fit. */
function footer(all: Line[], width: number, budget: number) {
  const out: (Line & { lead: boolean })[] = [];
  let hidden = 0;
  all.forEach((line, i) => {
    const room = budget - out.length;
    if (room <= 0) {
      hidden++;
      return;
    }
    // Later notes keep a row of their own before an earlier one wraps.
    const later = Math.min(all.length - i - 1, room - 1);
    let parts = wrap(line.text, width);
    const rows = Math.max(1, room - later);
    if (parts.length > rows)
      parts = [
        ...parts.slice(0, rows - 1),
        shorten(parts.slice(rows - 1).join(" "), width),
      ];
    parts.forEach((text, j) => out.push({ ...line, text, lead: !j }));
  });
  return { lines: out, hidden };
}
export function sourceLabel(f: Figure): [string, string] {
  const { source, meta } = f.table;
  if (/^local/i.test(source)) return ["Loaded", source.replace(/^L/, "l")];
  if (/replay/i.test(source))
    return ["Replay", "reconstructed from the recording"];
  // A quote or a built-in listing is not a download. Only claim what happened.
  const fetched =
    typeof meta?.retrieved_at === "string" ||
    meta?.quote === false ||
    Number(meta?.pages) > 0 ||
    /^(SEC EDGAR|Yahoo Finance)/.test(source);
  return fetched ? ["Fetched", "from " + source] : ["", source];
}
const viewName: Record<Figure["view"], string> = {
  line: "Line",
  area: "Area",
  bar: "Bars",
  candle: "Candles",
  stack: "Stacked bars",
  rank: "Ranking",
  histogram: "Histogram",
  scatter: "Scatter",
  heatmap: "Heatmap",
  table: "Table",
};
function head(g: Grid, f: Figure, y: number, tight: boolean, result: Result) {
  const { source, rows, units, meta } = f.table;
  const count = plural(rows.length, "row");
  const detail =
    result.count && /^(rows|columns) /.test(result.count)
      ? /^rows/.test(result.count)
        ? result.count
        : count + ", " + result.count
      : count + (result.count ? ", " + result.count : "");
  const [verb, subject] = sourceLabel(f);
  const asked =
    typeof meta?.retrieved_at === "string" ? stamp(meta.retrieved_at) : "";
  let edge = g.w;
  let aside = tight
    ? detail + (result.more && g.w >= 64 ? "   " + result.more : "")
    : asked;
  if (aside.length + 12 > g.w)
    aside = aside.replace(/(\d) of (\d)/g, "$1/$2").replace("columns", "cols");
  if (tight && aside.length + 12 > g.w) aside = result.count ?? count;
  if (aside.length + 12 <= g.w)
    edge = g.right(y, aside, tight ? c.white : c.gray) - 2;
  let x = g.put(0, y, "● ", c.green, true);
  if (verb) x = g.put(x, y, verb, c.green, true) + 1;
  g.put(x, y, shorten(subject, edge - x), c.green, !verb);
  if (tight) return;
  const inset = indent(g);
  g.put(inset, y + 1, "⎿", c.green);
  x = g.put(inset ? 5 : 2, y + 1, viewName[f.view], c.green) + 1;
  const first = moment(rows[0][f.x]) || numeric(rows[0][f.x]) !== null;
  const ends = [rows[0][f.x], rows.at(-1)![f.x]].map((v) =>
    typeof v === "number" ? plain(v, units?.[f.x]) : stamp(v, false),
  );
  const sorted = !["rank", "histogram", "scatter", "table"].includes(f.view);
  const span = sorted && first && ends[0] !== ends[1] ? ends.join(" to ") : "";
  const keys =
    f.view === "table"
      ? ""
      : f.view === "histogram"
        ? `y=${f.y[0]}`
        : `x=${f.x} y=${f.y.join(",")}`;
  let tail = detail + (span ? " · " + span : "");
  if (result.more && x + tail.length + result.more.length + 8 <= g.w)
    g.right(y + 1, result.more, c.gray);
  if (x + 2 + tail.length > g.w) tail = detail;
  const free =
    g.w - x - tail.length - 3 - (result.more ? result.more.length + 3 : 0);
  if (keys && free >= Math.min(keys.length, 12))
    x = g.put(x, y + 1, shorten(keys, free), c.gray) + 3;
  else x += 2;
  x = g.put(x, y + 1, shorten(detail, g.w - x));
  if (tail !== detail) {
    x = g.put(x, y + 1, " · ", c.deep);
    g.put(x, y + 1, span, c.deep);
  }
}
/** The legend for one frame. Shared by every measured chart. */
function key(f: Figure, t: number) {
  const { rows, units, notes } = f.table;
  const at = stopAt(t, rows.length);
  const changed =
    f.y.length === 1
      ? (notes ?? []).map(explain).find((s, i) => s !== notes![i])
      : undefined;
  const unit = units?.[f.y[0]] ?? "";
  const date = stamp(rows[at][f.x], true, units?.[f.x]);
  const tag = changed ?? unitWord(unit);
  if (f.view === "histogram")
    return {
      items: [{ name: title(f.y[0]), tone: c.lime }],
      tag: tag || "rows per bin",
      date: "",
      value: "",
    };
  if (f.view === "scatter")
    return {
      items: f.y.map((k, i) => ({ name: title(k), tone: palette[i] })),
      tag:
        (unitWord(unit) ? unitWord(unit) + " " : "") +
        "against " +
        f.x.replaceAll("_", " ") +
        (unitWord(units?.[f.x]) ? ", " + unitWord(units?.[f.x]) : ""),
      date: "",
      value: "",
    };
  if (f.view === "rank") {
    const all = rows.map((r) => value(r, f.y[0]));
    const falls = all.some((v) => v != null && v < 0),
      rises = all.some((v) => v != null && v > 0);
    return {
      items: [{ name: title(f.y[0]), tone: rises || !falls ? c.lime : c.red }],
      tag: [changed, unitWord(unit), "by " + f.x.replaceAll("_", " ")]
        .filter(Boolean)
        .join(", "),
      date: "",
      value: "",
    };
  }
  const list = once(f, "measures", () => measures(f));
  const [min, max] = limits(list.flatMap((s) => s.values));
  const show = precise(unit, min, max);
  const amount = (s: (typeof list)[number]) => show(s.values[at]);
  if (f.view === "candle") {
    return {
      items: [
        { name: "Up", tone: c.lime },
        { name: "Down", tone: c.red },
        ...list.slice(1).map((s, i) => ({
          name: s.name,
          tone: averages[i],
          value: amount(s),
        })),
      ],
      tag: "",
      date: "",
      value: "",
      close: { date, amount: amount(list[0]), row: at },
    };
  }
  if (list.length === 1)
    return {
      items: [
        {
          name: list[0].name,
          tone:
            f.view === "area" && max <= 0 && min < 0
              ? c.red
              : f.view === "bar" && max <= 0 && min < 0
                ? c.red
                : c.lime,
        },
      ],
      tag,
      date,
      value: amount(list[0]),
    };
  return {
    items: list.map((s, i) => ({
      name: s.name,
      tone: palette[i],
      value: amount(s),
    })),
    tag,
    date,
    value: "",
  };
}
export function drawFigure(
  f: Figure,
  w: number,
  h: number,
  time: number,
  media = false,
) {
  const g = new Grid(w, h),
    t = clamp(time / 0.91, 0, 1);
  if (w < 42 || h < 16) {
    g.put(0, 0, shorten("Widen to 42 × 16 to see the chart.", w), c.gray);
    return g;
  }
  const { view, table: data } = f;
  g.put(0, 0, " ".repeat(w), c.gray, false, c.charcoal);
  g.put(0, 0, " ❯ ", c.gray, true, c.charcoal);
  g.put(3, 0, shorten(data.title, w - 4), c.white, false, c.charcoal);
  const listing = view === "table" || view === "heatmap" || view === "rank";
  const tight = h < 21,
    roomy = h >= 26;
  const words = once(f, "findings", () => findings(f));
  // Paged views keep the row capacity that the terminal's page keys assume.
  const paged = listing && data.rows.length > h - (roomy ? 13 : 11);
  const { lines: foot, hidden } = footer(
    words,
    w - 4,
    paged || h < 23 ? 2 : h < 30 ? 3 : 4,
  );
  const start = tight ? 1 : 2;
  let top =
    start + (tight ? 1 : 2) + (roomy && (!paged || view === "table") ? 1 : 0);
  let bottom = h - foot.length - (foot.length && !tight ? 1 : 0);
  if (paged) {
    const fixed = top + (view === "table" || tight ? 0 : 1);
    if (bottom - fixed < h - 7) bottom = h - foot.length;
  } else if (view === "heatmap" && roomy) {
    // Spend the spacer on three-row cells, which center their values.
    const rows = bottom - top - 2,
      n = data.rows.length;
    if (Math.floor(rows / n) === 2 && Math.floor((rows + 1) / n) === 3) top--;
  }
  if (view === "heatmap" && !tight) {
    ramp(g, f, top);
    top += 1;
  } else if (view !== "table" && view !== "heatmap") {
    const {
      items,
      tag,
      date,
      value: amount,
      close,
    } = key(f, t) as ReturnType<typeof key> & {
      close?: { date: string; amount: string; row: number };
    };
    const y = top;
    top = legend(g, y, items, tag, close ? "" : date, amount);
    if (close) {
      const from = g.w - close.amount.length;
      const used = rowsOf(items, g.w - indent(g))[0].reduce(
        (x, d) => x + 5 + d.name.length + ((d as Item).value?.length ?? -1) + 1,
        indent(g),
      );
      if (used <= from) g.right(y, close.amount, c.white, true);
      if (used + close.date.length + 2 <= from)
        g.put(from - 2 - close.date.length, y, close.date, c.gray);
    }
    if (roomy && !paged && (view === "rank" || view === "scatter")) top += 1;
  }
  const area = { top, bottom, t, media };
  const draw = {
    line: lines,
    area: lines,
    bar: bars,
    stack: bars,
    histogram,
    candle,
    scatter,
    rank,
    heatmap,
    table,
  }[view];
  head(g, f, start, tight, draw(g, f, area));
  foot.forEach((line, i) => {
    if (line.late && t < 0.9) return;
    const y = h - foot.length + i;
    g.put(0, y, i ? (line.lead ? "  - " : "    ") : "● - ", c.white);
    g.put(4, y, line.text, line.tone);
  });
  if (hidden) {
    const text = "+" + plural(hidden, "note"),
      line = foot.at(-1)!;
    if (!line.late || t >= 0.9)
      g.put(
        4,
        h - 1,
        shorten(line.text, w - text.length - 6).padEnd(w - 4),
        line.tone,
      );
    g.right(h - 1, text, c.gray);
  }
  return g;
}
