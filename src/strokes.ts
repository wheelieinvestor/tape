import type { Grid } from "./grid";
import type { Value } from "./model";
type Axis = (n: number) => number;
type Background = {
  ticks: { value: number; color: string }[];
  left: number;
  right: number;
  fill?: { above: string; below: string };
};
type Trace = {
  values: Value[];
  last: number;
  x: Axis;
  y: Axis;
  tone: string;
  background?: Background;
};
const paths = new WeakMap<Grid, Trace[]>();

// A terminal cell can only carry one foreground color. Retain the original
// samples and their projection so higher-resolution media can show intersections.
export function recordTrace(
  g: Grid,
  values: Value[],
  last: number,
  x: Axis,
  y: Axis,
  tone: string,
  background?: Background,
) {
  const list = paths.get(g) ?? [];
  list.push({ values, last, x, y, tone, background });
  paths.set(g, list);
}
export type StrokeSurface = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "beginPath"
  | "stroke"
  | "moveTo"
  | "lineTo"
  | "lineJoin"
  | "lineCap"
  | "strokeStyle"
  | "lineWidth"
  | "fillStyle"
  | "fill"
  | "fillRect"
  | "createLinearGradient"
  | "globalAlpha"
>;
export function paintTraces(
  ctx: StrokeSurface,
  g: Grid,
  left: number,
  top: number,
  cw: number,
  ch: number,
) {
  const lines = paths.get(g);
  if (!lines) return;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  function path(series: Trace, baseline?: number) {
    ctx.beginPath();
    let open = false,
      previous = 0;
    function end() {
      if (open && baseline !== undefined) ctx.lineTo(previous, baseline);
      open = false;
    }
    for (let i = 0; i <= series.last; i++) {
      const value = series.values[i];
      if (value == null || !Number.isFinite(value)) {
        end();
        continue;
      }
      const x = left + ((series.x(i) + 0.5) * cw) / 2,
        y = top + ((series.y(value) + 0.5) * ch) / 4;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        end();
        continue;
      }
      if (!open) {
        ctx.moveTo(x, baseline ?? y);
        ctx.lineTo(x, baseline === undefined ? y + 0.01 : y); // round cap for an isolated observation
        open = true;
      } else ctx.lineTo(x, y);
      previous = x;
    }
    end();
  }
  for (const series of lines) {
    const bg = series.background;
    if (!bg) continue;
    const y = (v: number) => top + ((series.y(v) + 0.5) * ch) / 4;
    for (const tick of bg.ticks) {
      ctx.fillStyle = tick.color;
      ctx.fillRect(
        left + cw * bg.left,
        Math.round(y(tick.value)),
        cw * (bg.right - bg.left),
        1.5,
      );
    }
    if (bg.fill) {
      const baseline = y(0);
      // The axis clamps zero to the plot edge when only one sign is visible.
      const tint = ctx.createLinearGradient(
        0,
        baseline - 0.5,
        0,
        baseline + 0.5,
      );
      tint.addColorStop(0, bg.fill.above);
      tint.addColorStop(1, bg.fill.below);
      ctx.fillStyle = tint;
      ctx.globalAlpha = 0.24;
      path(series, baseline);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  ctx.lineWidth = cw * 0.25;
  for (const series of lines) {
    ctx.strokeStyle = series.tone;
    path(series);
    ctx.stroke();
  }
  ctx.restore();
}
