import { draw, screen } from "./plot";
import { type Report, color as c } from "./model";
import { blocks } from "./grid";
import { paintTraces, type StrokeSurface } from "./strokes";
type Surface = Pick<
  CanvasRenderingContext2D,
  | "fillStyle"
  | "fillRect"
  | "beginPath"
  | "arc"
  | "fill"
  | "fillText"
  | "font"
  | "textBaseline"
  | "textAlign"
> &
  Partial<StrokeSurface>;
export const page = { width: 1728, height: 1188 };
// Where the cells of a report land on the page. Whole pixels keep every bar the
// same width and every edge sharp. Viewers need this to map a pointer to a cell.
export function layout(report: Report) {
  const [columns, rows] = screen(report);
  const cell = Math.floor(
    Math.min(page.width / columns, page.height / rows / 2),
  );
  return {
    columns,
    rows,
    cw: cell,
    ch: cell * 2,
    left: Math.floor((page.width - columns * cell) / 2),
    top: Math.floor((page.height - rows * cell * 2) / 2),
  };
}
// Arms of box-drawing characters: left, right, up, down. 1 is light, 2 heavy.
// Text fonts leave gaps between these, and Andale Mono lacks most of them.
const box: Record<string, [number, number, number, number]> = {
  "─": [1, 1, 0, 0],
  "━": [2, 2, 0, 0],
  "│": [0, 0, 1, 1],
  "┃": [0, 0, 2, 2],
  "┌": [0, 1, 0, 1],
  "┐": [1, 0, 0, 1],
  "└": [0, 1, 1, 0],
  "┘": [1, 0, 1, 0],
  "├": [0, 1, 1, 1],
  "┤": [1, 0, 1, 1],
  "┬": [1, 1, 0, 1],
  "┴": [1, 1, 1, 0],
  "┼": [1, 1, 1, 1],
  "┿": [2, 2, 1, 1],
  "┯": [2, 2, 0, 1],
  "┷": [2, 2, 1, 0],
  "╋": [2, 2, 2, 2],
  "╵": [0, 0, 1, 0],
  "╷": [0, 0, 0, 1],
  "╹": [0, 0, 2, 0],
  "╻": [0, 0, 0, 2],
  "╽": [0, 0, 1, 2],
  "╿": [0, 0, 2, 1],
};
const dashes: Record<string, number> = { "┄": 3, "┈": 4 };
// Left-aligned blocks, in eighths of a cell, and shades as flat tints.
const partial = "▏▎▍▌▋▊▉";
const shades: Record<string, number> = { "░": 0.25, "▒": 0.5, "▓": 0.75 };
const blend = (a: string, b: string, t: number) =>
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
export function renderCanvas(ctx: Surface, report: Report, t: number) {
  const { columns, rows, cw, ch, left, top } = layout(report);
  const smooth = typeof ctx.stroke === "function";
  const grid = draw(report, columns, rows, t, smooth);
  ctx.fillStyle = c.black;
  ctx.fillRect(0, 0, page.width, page.height);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "center";
  const rect = (
    ink: string,
    x: number,
    y: number,
    width: number,
    height: number,
  ) => {
    ctx.fillStyle = ink;
    ctx.fillRect(x, y, width, height);
  };
  const circle = (ink: string, x: number, y: number, radius: number) => {
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  if (smooth) paintTraces(ctx as StrokeSurface, grid, left, top, cw, ch);
  grid.cells.forEach((row, j) => {
    const y = top + j * ch;
    // Draw equal neighbors as one shape. Separate cells show hairlines once
    // the canvas is scaled for video or a high-density display.
    for (let i = 0; i < row.length;) {
      const { ch: letter, ink, bg } = row[i],
        n = blocks.indexOf(letter),
        x = left + i * cw;
      let k = i + 1;
      const same = () =>
        row[k].bg === bg &&
        (n > 0
          ? row[k].ch === letter && row[k].ink === ink
          : blocks.indexOf(row[k].ch) <= 0);
      while (k < row.length && same()) k++;
      const joins = n > 0 && blocks.indexOf(row[k]?.ch) > 0 ? 0.5 : 0;
      const width = (k - i) * cw + joins,
        part = n > 0 ? (n * ch) / 8 : 0;
      if (bg !== c.black)
        rect(bg, x, y, width, ch - part + (ink === c.black ? 0 : 0.5));
      // One dark pixel between lines, as in the recordings.
      if (part && ink !== c.black) rect(ink, x, y + ch - part, width, part - 1);
      i = k;
    }
    row.forEach(({ ch: letter, ink, bold, bg }, i) => {
      if (letter === " " || blocks.includes(letter)) return;
      const x = left + i * cw,
        code = letter.charCodeAt(0);
      if (code >= 0x2800 && code < 0x2900) {
        for (let d = 0; d < 8; d++)
          if ((code - 0x2800) & (1 << d))
            circle(
              ink,
              x + (cw * ((d < 3 || d === 6 ? 0 : 1) + 0.5)) / 2,
              y + (ch * ((d >= 6 ? 3 : d % 3) + 0.5)) / 4,
              cw * 0.26,
            );
      } else if (letter === "●")
        // Message bullets fill the first column. Data dots are smaller.
        circle(ink, x + cw / 2, y + ch / 2, cw * (i ? 0.34 : 0.46));
      else if (letter === "■") rect(ink, x, y + ch / 2 - cw / 2, cw, cw);
      else if (letter === "⎿") {
        const thick = cw * 0.09;
        rect(ink, x + cw * 0.76, y, thick, ch * 0.86);
        rect(ink, x + cw * 0.76, y + ch * 0.86 - thick, cw * 0.94, thick);
      } else if (box[letter]) {
        const [l, r, u, d] = box[letter].map(
            (n) => n && Math.max(1, cw * (n === 2 ? 0.2 : 0.09)),
          ),
          cx = x + cw / 2,
          cy = y + ch / 2,
          across = Math.max(u, d) / 2,
          down = Math.max(l, r) / 2;
        // Each arm reaches past the center to close the corner.
        if (l) rect(ink, x, cy - l / 2, cw / 2 + across, l);
        if (r) rect(ink, cx - across, cy - r / 2, cw / 2 + across, r);
        if (u) rect(ink, cx - u / 2, y, u, ch / 2 + down);
        if (d) rect(ink, cx - d / 2, cy - down, d, ch / 2 + down);
      } else if (dashes[letter]) {
        const step = cw / dashes[letter];
        for (let d = 0; d < dashes[letter]; d++)
          rect(ink, x + (d + 0.25) * step, y + ch / 2, step / 2, cw * 0.09);
      } else if (partial.includes(letter)) {
        rect(ink, x, y, ((partial.indexOf(letter) + 1) * cw) / 8, ch);
      } else if (shades[letter]) {
        rect(blend(bg, ink, shades[letter]), x, y, cw + 0.5, ch);
      } else {
        ctx.fillStyle = ink;
        ctx.font = `${bold ? 700 : 400} ${cw * 1.7}px "Andale Mono", Menlo, "DejaVu Sans Mono", monospace`;
        ctx.fillText(letter, x + cw / 2, y + ch * 0.79, cw * 1.04);
        // Andale Mono has no bold face, so thicken the synthesized one.
        if (bold)
          ctx.fillText(
            letter,
            x + cw / 2 + cw * 0.04,
            y + ch * 0.79,
            cw * 1.04,
          );
      }
    });
  });
}
