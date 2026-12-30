import { draw, screen } from "./plot";
import { layout, page as canvasSize, renderCanvas } from "./raster";
import {
  color as c,
  month,
  num,
  oneLine,
  pct,
  quarter,
  type Report,
  type Value,
} from "./model";
import { coordinate, transform, value, type Figure } from "./tables";
import type { Scalar } from "./provider";
import type { Cell } from "./grid";
import { hitsOf, type Hit } from "./visual-hits";
import { explain } from "./visual-scale";
import { sourceLabel } from "./visual";

const clean = (v: unknown) => oneLine(String(v ?? "—"));
const isMoney = (u = "") => /^(usd|dollars?|\$)$/i.test(u);
const isPercent = (u = "") => /^(%|percent|pct)$/i.test(u);

// Abbreviate only when nothing is lost. Otherwise print every digit.
export function exact(v: Value, unit = ""): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (unit === "ratio") return exact(v * 100, "%");
  const n = Math.abs(v),
    money = isMoney(unit);
  let text = "";
  for (const [size, mark] of [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
  ] as const) {
    if (n < size) continue;
    const short = Number((n / size).toFixed(3));
    if (Math.abs(short * size - n) <= n * 1e-12)
      text = short.toLocaleString("en-US", { maximumFractionDigits: 3 }) + mark;
    break;
  }
  if (!text)
    text =
      n > 0 && n < 1e-4
        ? n.toExponential(3)
        : n.toLocaleString("en-US", {
            minimumFractionDigits: money ? 2 : 0,
            maximumFractionDigits: Number.isInteger(n) ? 2 : n < 1 ? 6 : 4,
          });
  if (money) text = text.replace(/\.00$/, n >= 1e6 ? "" : ".00");
  const suffix = isPercent(unit)
    ? "%"
    : money || !unit || unit === "number"
      ? ""
      : " " + clean(unit);
  return (v < 0 ? "−" : "") + (money ? "$" : "") + text + suffix;
}
export function stamp(v: Scalar) {
  return clean(v)
    .replace(/^(\d{4}-\d\d-\d\d)T00:00:00(?:\.0+)?(?:Z|[+-]\d\d:\d\d)?$/, "$1")
    .replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d(?::\d\d(?:\.\d+)?)?)/, "$1 $2")
    .replace(/(:\d\d)(?:\.0+)?Z$/, "$1 UTC");
}
const reconstructed = (r: Report) =>
  !!r.replay || /^reconstruct/i.test(r.source);
const period = (r: Report, i: number) =>
  r.kind === "guidance"
    ? month(r.dates[i])
    : r.kind === "facts" || r.kind === "price"
      ? clean(r.dates[i])
      : quarter(r.dates[i]);
const unitOf = (r: Report) => (r.source === "Local CSV" ? "" : "USD");
const standing = (v: Value) =>
  v == null ? "—" : v > 0 ? "Above range" : v < 0 ? "Below range" : "In range";

// The renderer records where generic charts put each mark. The five story
// layouts are probed with stand-in values, so both follow the drawn chart.
export type Target = Hit;
export interface Hits {
  axis: "x" | "y" | "xy";
  targets: Target[];
  across?: number;
}
type Cells = Cell[][];
const cells = (r: Report): Cells => draw(r, ...screen(r), 1).cells;
const none: Hits = { axis: "x", targets: [] };
const text = (row: Cell[]) => row.map((v) => v.ch).join("");
const solid = (ch: string) => /[\u2581-\u2588●]/.test(ch);

function stories(r: Report): Target[] {
  const n = r.dates.length;
  const probe = (on: (i: number) => boolean) =>
    cells({
      ...r,
      marks: r.marks?.map((m) => ({ ...m, name: "", value: 0 })),
      rows: r.rows.map((row) => ({
        ...row,
        values: r.dates.map((_, i) => (on(i) ? 1e9 : null)),
      })),
    });
  // Legend markers appear in every probe, so subtract an empty chart.
  const empty = probe(() => false),
    H = empty.length;
  let top = 7,
    bottom = 8;
  while (top < 12 && empty[top].slice(0, 4).some((v) => /[■●]/.test(v.ch)))
    top++;
  const lit = (on: (i: number) => boolean) => {
    const grid = probe(on),
      out: number[] = [];
    for (let x = 0; x < grid[0].length; x++) {
      const ys: number[] = [];
      for (let y = 7; y < H; y++)
        if (solid(grid[y][x].ch) && !solid(empty[y][x].ch)) ys.push(y);
      if (ys.length < 2) continue;
      out.push(x);
      bottom = Math.max(bottom, ys.at(-1)! + 1);
    }
    return out;
  };
  const found = new Map<number, [number, number]>();
  if (r.kind === "ipo") {
    // Long IPO histories add quarters together. Light them one at a time.
    if (n > 400) return [];
    for (let i = 0; i < n; i++) {
      const xs = lit((j) => i === j);
      if (xs.length) found.set(i + 1, [xs[0], xs.at(-1)! + 1]);
    }
  } else {
    // Give every period a binary number and read it back per column.
    const codes = Array<number>(empty[0].length).fill(0);
    for (let bit = 1; bit <= n; bit *= 2)
      for (const x of lit((i) => ((i + 1) & bit) > 0)) codes[x] += bit;
    codes.forEach((id, x) => {
      if (id) found.set(id, [found.get(id)?.[0] ?? x, x + 1]);
    });
  }
  const targets: Target[] = [];
  for (const [id, [a, b]] of [...found].sort((p, q) => p[0] - q[0])) {
    const last = targets.at(-1);
    if (last && last.x === a) last.to = id - 1;
    else
      targets.push({
        from: id - 1,
        to: id - 1,
        x: a,
        w: b - a,
        y: top,
        h: bottom - top,
      });
  }
  return targets;
}

export function hits(r: Report): Hits {
  const f = r.figure;
  if (!f) return { axis: "x", targets: stories(r) };
  const targets = hitsOf(draw(r, ...screen(r), 1));
  if (f.view === "rank") return { axis: "y", targets };
  if (f.view === "scatter") return { axis: "xy", targets };
  if (f.view === "heatmap")
    return {
      axis: "xy",
      targets,
      across: targets.filter((t) => t.from === targets[0].from).length,
    };
  return { axis: "x", targets };
}
export function nearest({ axis, targets }: Hits, x: number, y: number) {
  let best = -1,
    score = Infinity;
  const away = (v: number, a: number, size: number) =>
    v < a ? a - v : v > a + size ? v - a - size : 0;
  targets.forEach((t, i) => {
    const dx = axis === "y" ? 0 : away(x, t.x, t.w),
      dy = axis === "x" ? 0 : 2 * away(y, t.y, t.h);
    const d = dx * dx + dy * dy;
    if (d < score) {
      score = d;
      best = i;
    }
  });
  return axis === "xy" && score > 16 ? -1 : best;
}
function histogram(r: Report) {
  const f = r.figure!,
    values = f.table.rows
      .map((row) => value(row, f.y[0]))
      .filter((v) => v != null);
  const lo = values.reduce((a, b) => Math.min(a, b), Infinity),
    hi = values.reduce((a, b) => Math.max(a, b), -Infinity);
  const bins = hitsOf(draw(r, ...screen(r), 1)).length;
  const n = lo === hi ? 1 : bins || f.bins,
    step = (hi - lo || 1) / n;
  const counts = Array<number>(n).fill(0);
  for (const v of values)
    counts[Math.min(n - 1, Math.floor((v - lo) / step))]++;
  return { lo, step, counts, total: values.length };
}

export interface Reading {
  title: string;
  rows: { name: string; value: string; tone?: string }[];
  note?: string;
}
export function reader(r: Report): (t: Target) => Reading {
  const f = r.figure;
  if (!f) {
    const usd = unitOf(r);
    return ({ from, to }) => {
      const title = period(r, from) + (to > from ? " to " + period(r, to) : "");
      if (r.kind === "ipo") {
        const total = r.rows[0].values
          .slice(from, to + 1)
          .reduce<number>((s, v) => s + (v ?? 0), 0);
        const marks = (r.marks ?? []).filter((m) => m.i >= from && m.i <= to);
        return {
          title,
          rows: [
            {
              name: "Total valuation",
              value: r.replay
                ? "≈ " + exact(Number(total.toPrecision(3)), usd)
                : exact(total, usd),
              tone: c.lime,
            },
            ...marks.map((m) => ({
              name: clean(m.name),
              value: exact(m.value, usd),
              tone: m.tone,
            })),
            ...(r.counts?.[to] == null
              ? []
              : [{ name: "IPOs to date", value: num(r.counts[to]!) }]),
          ],
          note: r.replay ? "Total estimated from bar height" : undefined,
        };
      }
      if (r.kind === "guidance") {
        const [a, b, d, range] = r.rows.map((row) => row.values[from]);
        return {
          title,
          rows: [
            { name: "Guided", value: exact(a, usd), tone: c.blue },
            {
              name: "Reported",
              value: b == null ? "Not reported" : exact(b, usd),
              tone: c.lime,
            },
            ...(d == null ? [] : [{ name: "vs midpoint", value: pct(d) }]),
            ...(range == null
              ? []
              : [
                  {
                    name: "Result",
                    value: standing(range),
                    tone: range > 0 ? c.lime : range < 0 ? c.red : c.slate,
                  },
                ]),
          ],
        };
      }
      const rows = r.rows.map((row) => {
        const date = row.dates?.[from];
        return {
          name:
            clean(row.name) +
            (date && date !== r.dates[from] ? "  " + clean(date) : ""),
          value: exact(row.values[from], usd),
          tone: row.tone,
        };
      });
      const all = r.rows.map((row) => row.values[from]);
      if (r.kind === "hedges" && all.every((v) => v != null))
        rows.push({
          name: "Total",
          value: exact(
            all.reduce<number>((s, v) => s + v!, 0),
            usd,
          ),
          tone: "",
        });
      return { title, rows };
    };
  }
  const { rows, units } = f.table;
  const at = (i: number, k: string) => exact(value(rows[i], k), units?.[k]);
  const name = (k: string) => clean(k.replaceAll("_", " "));
  // The legend is drawn in series order, so its swatches carry the right tones.
  const tones = cells(r)
    .slice(3, 8)
    .flatMap((row) => row.filter((v) => v.ch === "■").map((v) => v.ink));
  if (f.view === "histogram") {
    const { lo, step, counts, total } = histogram(r),
      u = units?.[f.y[0]];
    const edge = (v: number) => exact(Number(v.toPrecision(4)), u);
    return ({ from }) => ({
      title: edge(lo + from * step) + " to " + edge(lo + (from + 1) * step),
      rows: [
        { name: "Observations", value: num(counts[from]), tone: tones[0] },
        {
          name: "Share",
          value: ((100 * counts[from]) / (total || 1)).toFixed(1) + "%",
        },
      ],
    });
  }
  if (f.view === "heatmap" || f.view === "rank")
    return ({ from, series = 0 }) => ({
      title: stamp(rows[from][f.x]),
      rows: [{ name: name(f.y[series]), value: at(from, f.y[series]) }],
    });
  if (f.view === "scatter") {
    const label =
      f.label ??
      f.fields.find(
        (k) => k !== f.x && /^\d{4}-\d\d/.test(String(rows[0][k] ?? "")),
      );
    return ({ from, series = 0 }) => ({
      title: label ? stamp(rows[from][label]) : "Row " + (from + 1),
      rows: [
        {
          name: name(f.x),
          value:
            value(rows[from], f.x) == null
              ? stamp(rows[from][f.x])
              : at(from, f.x),
        },
        {
          name: name(f.y[series]),
          value: at(from, f.y[series]),
          tone: tones[series],
        },
      ],
    });
  }
  const main = f.view === "candle" ? f.y[3] : f.y[0];
  const averages = (f.moving ?? []).map((n) => ({
    n,
    values: transform(
      rows.map((row) => value(row, main)),
      "sma:" + n,
    ),
  }));
  const extra = (i: number, first: number) =>
    averages.map(({ n, values }, j) => ({
      name: n + "-period average",
      value: exact(values[i], units?.[main]),
      tone: tones[first + j],
    }));
  if (f.view === "candle")
    return ({ from, to }) => {
      const part = rows.slice(from, to + 1);
      const pick = (k: string) =>
        part.map((row) => value(row, k)).filter((v) => v != null);
      const [open, high, low, close, volume] = f.y;
      const first = value(part[0], open)!,
        last = value(part.at(-1)!, close)!;
      return {
        title:
          stamp(rows[from][f.x]) +
          (to > from ? " to " + stamp(rows[to][f.x]) : ""),
        rows: [
          { name: "Open", value: exact(first, units?.[open]) },
          {
            name: "High",
            value: exact(Math.max(...pick(high)), units?.[high]),
          },
          { name: "Low", value: exact(Math.min(...pick(low)), units?.[low]) },
          {
            name: "Close",
            value: exact(last, units?.[close]),
            tone: last >= first ? c.lime : c.red,
          },
          ...(volume && pick(volume).length
            ? [
                {
                  name: "Volume",
                  value: exact(
                    pick(volume).reduce((s, v) => s + v, 0),
                    units?.[volume],
                  ),
                },
              ]
            : []),
          ...extra(to, 2),
        ],
        note: to > from ? `${to - from + 1} bars combined` : undefined,
      };
    };
  return ({ from }) => {
    const out: Reading["rows"] = f.y.map((k, j) => ({
      name: name(k),
      value: at(from, k),
      tone: tones[j],
    }));
    const all = f.y.map((k) => value(rows[from], k));
    if (f.view === "stack" && all.length > 1 && all.every((v) => v != null))
      out.push({
        name: "Total",
        value: exact(
          all.reduce<number>((s, v) => s + v!, 0),
          units?.[f.y[0]],
        ),
      });
    return {
      title: stamp(rows[from][f.x]),
      rows: [...out, ...extra(from, f.y.length)],
    };
  };
}

export interface Column {
  name: string;
  unit?: string;
  number?: boolean;
  get: (i: number) => Scalar;
  order?: (i: number) => Scalar;
}
export function sheet(r: Report): { length: number; columns: Column[] } {
  const f = r.figure;
  if (f) {
    const { rows, units } = f.table;
    const fields = [f.x, ...f.fields.filter((k) => k !== f.x)];
    return {
      length: rows.length,
      columns: fields.map((k) => ({
        name: k,
        unit: units?.[k],
        number:
          rows.some((row) => typeof row[k] === "number") &&
          (f.y.includes(k) || !!units?.[k]),
        get: (i) => rows[i][k] ?? null,
      })),
    };
  }
  const usd = unitOf(r);
  const lead: Column = {
    name: "Period",
    get: (i) => period(r, i),
    order: (i) => i,
  };
  const series = (row: Report["rows"][number], unit = usd): Column => ({
    name: row.name,
    unit,
    number: true,
    get: (i) => row.values[i] ?? null,
  });
  const out = [lead];
  if (r.kind === "ipo")
    out.push(
      {
        ...series(r.rows[0]),
        name: r.replay ? "Total valuation, estimated" : "Total valuation",
      },
      {
        name: "Labelled listings",
        get: (i) =>
          (r.marks ?? [])
            .filter((m) => m.i === i)
            .map((m) => m.name + " " + exact(m.value, usd))
            .join(", ") || null,
      },
      {
        name: "IPOs to date",
        number: true,
        get: (i) => r.counts?.[i] ?? null,
      },
    );
  else if (r.kind === "guidance") {
    const [a, b, d, range] = r.rows;
    out.push(
      series(a),
      series(b),
      { ...series(d, "%"), name: "vs midpoint" },
      {
        name: "Result",
        get: (i) =>
          range.values[i] == null ? null : standing(range.values[i]),
      },
    );
  } else
    for (const row of r.rows) {
      out.push(series(row));
      if (row.dates?.some((d, i) => d && d !== r.dates[i]))
        out.push({
          name: row.name + " period end",
          get: (i) => row.dates![i] || null,
        });
    }
  return { length: r.dates.length, columns: out };
}
export function cellText(v: Scalar, number = false) {
  if (v == null || v === "") return "—";
  if (!number || typeof v !== "number") return clean(v);
  const [whole, rest] = String(v).split(".");
  return /e/.test(whole)
    ? String(v)
    : whole.replace(/\B(?=(\d{3})+$)/g, ",").replace("-", "−") +
        (rest ? "." + rest : "");
}
export function sorted(
  { length, columns }: ReturnType<typeof sheet>,
  key: number,
  down: boolean,
) {
  const index = Array.from({ length }, (_, i) => i);
  if (key < 0) return index;
  const col = columns[key],
    get = col.order ?? col.get,
    collator = new Intl.Collator("en", { numeric: true });
  return index.sort((i, j) => {
    const a = get(i),
      b = get(j);
    if (a == null || b == null) return a == null ? (b == null ? i - j : 1) : -1;
    const d =
      typeof a === "number" && typeof b === "number"
        ? a - b
        : collator.compare(String(a), String(b));
    return (down ? -d : d) || i - j;
  });
}
// Short labels for the gallery. A repeated subject gets its chart type.
export function names(reports: Report[]) {
  const short = {
    chart: "Chart",
    ipo: "IPOs",
    guidance: "Guidance",
    banks: "Banks",
    hedges: "Hedges",
    fair: "Fair value",
    facts: "Financials",
    price: "Prices",
  };
  const base = reports.map((r) =>
    r.tabLabel
      ? clean(r.tabLabel)
      : r.replay
        ? short[r.kind]
        : clean(r.figure?.table.title ?? r.question).split(/\s+\/\s+/)[0],
  );
  return base.map((s, i) => {
    const view = reports[i].figure?.view ?? short[reports[i].kind];
    return base.filter((v) => v === s).length > 1 ? s + " · " + view : s;
  });
}
// The chart header already names the source and time of a fetched result.
export function provenance(r: Report) {
  if (r.kind === "ipo" && r.replay)
    return "Reconstruction. Quarterly totals are estimated from the recording.";
  if (reconstructed(r))
    return "Reconstruction. Values are rounded as shown in the recording.";
  return "";
}
// Notes the canvas shortened or left out. The rest are already on the chart.
export function omitted(r: Report) {
  const all = r.figure?.table.notes ?? r.notes;
  if (r.figure?.view === "table") return all.filter(Boolean);
  const flat = (s: string) => clean(s).replace(/\s+/g, " ");
  const drawn = flat(
    cells(r)
      .map((row) => text(row).replace(/^(?:● - | {2}- )/, ""))
      .join(" "),
  );
  return all.filter(
    (s) => s && !drawn.includes(flat(s)) && !drawn.includes(flat(explain(s))),
  );
}

function start() {
  const reports: Report[] = JSON.parse(
    document.getElementById("charts")!.textContent!,
  );
  const get = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  const root = document.documentElement;
  if (self === top) root.classList.add("page");
  if (!getComputedStyle(root).getPropertyValue("--foreground"))
    root.classList.add("own");
  const figure = document.querySelector("figure")!,
    main = document.querySelector("main")!,
    canvas = document.querySelector("canvas")!,
    footer = document.querySelector("footer")!;
  const ctx = canvas.getContext("2d")!;
  const plot = get("plot"),
    stage = get("stage"),
    mark = get("mark"),
    tip = get("tip"),
    notes = get("notes"),
    data = get("data"),
    body = get("rows"),
    count = get("count"),
    pages = get("pages"),
    range = get<HTMLInputElement>("seek"),
    source = get<HTMLAnchorElement>("source");
  const button = (id: string) => get<HTMLButtonElement>(id);
  const play = button("play"),
    zoom = button("zoom"),
    toggle = button("toggle"),
    back = button("back"),
    ahead = button("ahead"),
    previous = button("previous"),
    next = button("next");
  const tabs = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[role=tab]"),
  );
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let report = reports[0],
    hit = none,
    read: (t: Target) => Reading,
    table = sheet(report),
    order: number[] = [];
  let t = 1,
    playing = false,
    last = 0,
    raf = 0,
    chosen = -1,
    page = 0,
    key = -1,
    down = false;

  const element = (tag: string, text = "", name = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (name) el.className = name;
    return el;
  };
  function paint() {
    renderCanvas(ctx, report, t);
    get("compact").style.visibility = t < 0.9 ? "hidden" : "visible";
    range.value = String(Math.round(t * 1000));
    range.style.setProperty("--at", t * 100 + "%");
    range.setAttribute("aria-valuetext", Math.round(t * 100) + "%");
    const label = playing ? "Pause" : t === 1 ? "Replay" : "Play";
    play.dataset.state = label;
    play.setAttribute("aria-label", label);
    play.title = label;
  }
  function tick(now: number) {
    if (!playing) return;
    // A hidden tab stops asking for frames. Resume instead of skipping ahead.
    t = Math.min(
      1,
      t + Math.min(100, Math.max(0, now - last)) / report.duration,
    );
    last = now;
    playing = t < 1;
    paint();
    if (playing) raf = requestAnimationFrame(tick);
    else inspect(-1);
  }
  function stop(at = t) {
    cancelAnimationFrame(raf);
    playing = false;
    t = at;
    paint();
  }
  function run() {
    if (playing) return stop();
    inspect(-1);
    if (t >= 1) t = 0;
    playing = true;
    last = performance.now();
    paint();
    raf = requestAnimationFrame(tick);
  }

  // The chart sits centered on the canvas in whole character cells.
  function area() {
    const { cw: cell, left, top } = layout(report),
      { width, height } = canvasSize;
    return {
      x: (v: number) => (left + v * cell) / width,
      y: (v: number) => (top + v * cell * 2) / height,
      column: (v: number) => (v * width - left) / cell,
      row: (v: number) => (v * height - top) / cell / 2,
    };
  }
  function inspect(i: number, pointer?: [number, number]) {
    chosen = i;
    const target = hit.targets[i];
    plot.classList.toggle("live", !!target);
    tip.hidden = !target;
    if (!target) return;
    const { title, rows, note } = read(target);
    tip.replaceChildren(element("b", title));
    for (const row of rows) {
      const line = element("div"),
        swatch = element("i");
      if (row.tone) swatch.style.background = row.tone;
      line.append(swatch, element("span", row.name), element("em", row.value));
      tip.append(line);
    }
    if (note) tip.append(element("small", note));
    plot.setAttribute("aria-valuenow", String(i + 1));
    plot.setAttribute(
      "aria-valuetext",
      [title, ...rows.map((v) => v.name + " " + v.value), note]
        .filter(Boolean)
        .join(", "),
    );
    const at = area(),
      x = at.x(target.x),
      y = at.y(target.y);
    mark.className = target.w ? "" : "line";
    mark.style.left = x * 100 + "%";
    mark.style.top = y * 100 + "%";
    mark.style.width = target.w
      ? (at.x(target.x + target.w) - x) * 100 + "%"
      : "";
    mark.style.height = (at.y(target.y + target.h) - y) * 100 + "%";
    const box = stage.getBoundingClientRect(),
      view = plot.getBoundingClientRect();
    const px =
        (pointer?.[0] ?? box.left + at.x(target.x + target.w / 2) * box.width) -
        view.left,
      py =
        (pointer?.[1] ??
          box.top + at.y(target.y + Math.min(4, target.h / 2)) * box.height) -
        view.top;
    const w = tip.offsetWidth,
      h = tip.offsetHeight;
    tip.style.left =
      Math.max(0, px + 18 + w > view.width ? px - w - 18 : px + 18) + "px";
    // Keep the legend above a time axis readable.
    const least = hit.axis === "x" ? box.top + y * box.height - view.top : 0;
    tip.style.top =
      Math.max(least, Math.min(view.height - h, py - h / 2)) + "px";
  }
  function point(e: PointerEvent) {
    if (playing || t < 1) return;
    const box = stage.getBoundingClientRect();
    inspect(
      nearest(
        hit,
        area().column((e.clientX - box.left) / box.width),
        area().row((e.clientY - box.top) / box.height),
      ),
      [e.clientX, e.clientY],
    );
  }
  plot.onpointermove = (e) => {
    if (e.pointerType === "mouse" || !plot.classList.contains("zoom")) point(e);
  };
  plot.onpointerleave = (e) => {
    if (e.pointerType === "mouse") inspect(-1);
  };
  plot.onclick = (e) => {
    if (t < 1) stop(1);
    point(e as PointerEvent);
  };
  document.addEventListener("pointerdown", (e) => {
    if (!plot.contains(e.target as Node) && chosen >= 0) inspect(-1);
  });
  plot.onblur = () => inspect(-1);
  plot.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === " ") {
      e.preventDefault();
      return run();
    }
    if (e.key === "Escape") return inspect(-1);
    const f = report.figure,
      turn = { "[": -1, "]": 1 }[e.key],
      slide = { ",": -1, ".": 1 }[e.key];
    if (turn) return flip(turn);
    if (slide && f?.view === "heatmap" && hit.across! < f.y.length) {
      f.offset = Math.max(
        0,
        Math.min(f.y.length - hit.across!, (f.offset ?? 0) + slide),
      );
      return load();
    }
    const n = hit.targets.length,
      line = hit.across ?? 1;
    const step = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: hit.axis === "x" ? 1 : -line,
      ArrowDown: hit.axis === "x" ? -1 : line,
      PageUp: hit.axis === "x" ? 10 : -10 * line,
      PageDown: hit.axis === "x" ? -10 : 10 * line,
      Home: -n,
      End: n,
    }[e.key];
    if (!n || !step) return;
    e.preventDefault();
    if (t < 1) stop(1);
    const from = chosen >= 0 ? chosen : hit.axis === "x" ? n : -1;
    inspect(
      chosen < 0 && e.key.startsWith("Arrow")
        ? hit.axis === "x"
          ? n - 1
          : 0
        : Math.max(0, Math.min(n - 1, from + step)),
    );
  };

  // Rank and heatmap views draw one page of rows at a time.
  const position = () => {
    const f = report.figure;
    if (!f || !hit.targets.length || !/rank|heatmap/.test(f.view)) return;
    const a = hit.targets[0].from,
      b = hit.targets.at(-1)!.to,
      n = f.table.rows.length;
    return b - a + 1 < n ? { a, b, n } : undefined;
  };
  function flip(by: number) {
    const at = position(),
      f = report.figure!;
    if (!at || (by < 0 ? at.a === 0 : at.b === at.n - 1)) return;
    f.page = Math.max(0, (f.page ?? 0) + by);
    load();
  }
  back.onclick = () => flip(-1);
  ahead.onclick = () => flip(1);

  // On a phone the question and notes need to wrap at reading size.
  // Keep the same canvas and hit coordinates, clipping only the rows whose
  // text is repeated in the caption. Enlarge restores the complete frame.
  function compactText() {
    if (report.figure?.view === "table") return;
    const grid = cells(report).map(text);
    const start = report.figure ? 4 : 6;
    const end = grid.findIndex((line) => line.startsWith("● - "));
    const { top, ch } = layout(report);
    const percent = (n: number) => (-100 * n) / canvasSize.width + "%";
    stage.style.setProperty("--head", percent(top + (start + 0.5) * ch));
    stage.style.setProperty(
      "--foot",
      end < 0 ? "0%" : percent(canvasSize.height - top - end * ch),
    );
    const lines: string[] = [];
    for (const row of end < 0 ? [] : grid.slice(end)) {
      const s = row.slice(4).trim();
      if (!s) continue;
      if (row[2] === "-" || !lines.length) lines.push(s);
      else lines[lines.length - 1] += " " + s;
    }
    const compact = get("compact");
    compact.replaceChildren(
      ...lines
        .filter((s) => !s.includes("…") && !/\+\d+ notes?$/.test(s))
        .map((s) => element("li", s)),
    );
    compact.hidden = !compact.childElementCount;
  }
  function load() {
    compactText();
    try {
      hit = hits(report);
      read = reader(report);
    } catch {
      hit = none;
    }
    const at = position(),
      n = hit.targets.length;
    pages.hidden = !at;
    if (at) {
      pages.querySelector("span")!.textContent =
        `${at.a + 1}–${at.b + 1} of ${num(at.n)}`;
      back.disabled = at.a === 0;
      ahead.disabled = at.b === at.n - 1;
    }
    plot.tabIndex = n ? 0 : -1;
    if (n) {
      plot.setAttribute("role", "slider");
      plot.setAttribute("aria-valuemin", "1");
      plot.setAttribute("aria-valuemax", String(n));
    } else plot.removeAttribute("role");
    stop(1);
    inspect(-1);
  }
  function records() {
    if (data.hidden) return;
    const size = 15,
      from = page * size,
      shown = order.slice(from, from + size);
    // Wrap long text at a readable width. Dates, codes and numbers stay whole.
    const long = table.columns.map(({ get }) =>
      shown.some((i) => String(get(i) ?? "").length > 26) ? "long" : "",
    );
    const head = element("tr");
    table.columns.forEach(({ name, unit, number }, i) => {
      const th = element("th", "", number ? "n" : long[i]),
        b = element("button", clean(name.replaceAll("_", " ")));
      th.setAttribute("scope", "col");
      if (unit && unit !== "number")
        b.append(element("small", isMoney(unit) ? "USD" : clean(unit)));
      if (i === key)
        th.setAttribute("aria-sort", down ? "descending" : "ascending");
      b.onclick = () => {
        down = i === key ? !down : false;
        key = i;
        page = 0;
        order = sorted(table, key, down);
        records();
        body
          .querySelectorAll<HTMLButtonElement>("th button")
          [i].focus({ preventScroll: true });
      };
      th.append(b);
      head.append(th);
    });
    const thead = element("thead"),
      tbody = element("tbody");
    thead.append(head);
    for (const i of shown) {
      const tr = element("tr");
      table.columns.forEach(({ get, number }, j) => {
        const cell = element(
          j ? "td" : "th",
          j || number ? cellText(get(i), number) : stamp(get(i)),
          number ? "n" : long[j],
        );
        if (!j) cell.setAttribute("scope", "row");
        tr.append(cell);
      });
      tbody.append(tr);
    }
    const el = element("table");
    el.append(thead, tbody);
    const left = body.scrollLeft;
    body.replaceChildren(el);
    body.scrollTo(left, 0);
    const more = table.length > size,
      wide = body.scrollWidth > body.clientWidth + 1;
    count.textContent = [
      more
        ? `Rows ${num(from + 1)}–${num(from + shown.length)} of ${num(table.length)}`
        : "",
      wide ? `scroll for ${table.columns.length} columns` : "",
    ]
      .filter(Boolean)
      .join(", ");
    get("turn").hidden = !more && !wide;
    previous.hidden = next.hidden = !more;
    previous.disabled = page === 0;
    next.disabled = from + shown.length >= table.length;
  }
  previous.onclick = () => (page--, records());
  next.onclick = () => (page++, records());
  const open = (show: boolean) => {
    data.hidden = !show;
    toggle.setAttribute("aria-expanded", String(show));
    records();
  };
  toggle.onclick = () => open(data.hidden);
  function enlarge(on: boolean) {
    plot.classList.toggle("zoom", on);
    figure.classList.toggle("expanded", on);
    zoom.textContent = on ? "Fit" : "Enlarge";
    zoom.setAttribute("aria-pressed", String(on));
    inspect(-1);
    plot.scrollLeft = on && hit.axis === "x" ? plot.scrollWidth : 0;
  }
  zoom.onclick = () => enlarge(!plot.classList.contains("zoom"));

  function choose(i: number, animate: boolean) {
    report = reports[i];
    const flat = report.figure?.view === "table",
      replay = reconstructed(report),
      question = clean(report.figure?.table.title ?? report.question);
    figure.classList.toggle("flat", flat);
    footer.hidden = flat;
    (flat ? figure : main).append(data);
    get("ask").textContent = question;
    get("feed").textContent = clean(
      replay
        ? "Reconstructed " + (report.figure ? "values" : report.subject)
        : report.figure?.table.meta?.quote
          ? "Estimate from " + report.source
          : report.figure
            ? sourceLabel(report.figure).filter(Boolean).join(" ")
            : (report.source === "Local CSV" ? "Using " : "Fetched ") +
              report.subject,
    );
    get("size").textContent = report.figure
      ? num(report.figure.table.rows.length) +
        (report.figure.table.rows.length === 1 ? " row" : " rows") +
        (typeof report.figure.table.meta?.retrieved_at === "string"
          ? " · " +
            stamp(report.figure.table.meta.retrieved_at.slice(0, 16) + ":00Z")
          : "")
      : clean(report.count + " · " + report.span);
    const lead = get("lead");
    lead.textContent = report.figure ? "" : clean(report.title);
    lead.hidden = !!report.figure;
    notes.replaceChildren(
      ...omitted(report).map((s) => element("li", clean(s))),
    );
    notes.hidden = !notes.childElementCount;
    plot.setAttribute("aria-label", "Values in " + question);
    const origin = provenance(report);
    get("origin").textContent = origin;
    source.hidden = !/^https:\/\//.test(report.source);
    if (source.hidden) source.removeAttribute("href");
    else {
      source.href = report.source;
      source.textContent =
        (replay ? "Original post" : new URL(report.source).hostname) + " ↗";
    }
    get("about").hidden = !origin && source.hidden;
    tabs.forEach((b, j) => {
      b.setAttribute("aria-selected", String(i === j));
      b.tabIndex = i === j ? 0 : -1;
    });
    table = sheet(report);
    page = 0;
    key = -1;
    order = sorted(table, key, down);
    toggle.disabled = !table.length;
    load();
    enlarge(false);
    open(flat);
    if (animate && !flat && !still.matches) run();
  }
  const labels = names(reports);
  tabs.forEach((b, i) => {
    b.textContent = labels[i];
    b.title = clean(reports[i].figure?.table.title ?? reports[i].question);
    b.onclick = () => choose(i, true);
    b.onkeydown = (e) => {
      const n = tabs.length;
      const to = {
        ArrowLeft: (i + n - 1) % n,
        ArrowRight: (i + 1) % n,
        Home: 0,
        End: n - 1,
      }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      choose(to, false);
      tabs[to].focus();
    };
  });
  still.onchange = () => {
    if (still.matches && playing) stop(1);
  };
  play.onclick = run;
  range.oninput = () => {
    stop(Number(range.value) / 1000);
    inspect(-1);
  };
  choose(0, false);
}
if (typeof document !== "undefined") start();
