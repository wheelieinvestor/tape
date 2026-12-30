import { color as c } from "./model";

export interface Cell {
  ch: string;
  ink: string;
  bold: boolean;
  bg: string;
}
export const blocks = " ▁▂▃▄▅▆▇█";
const empty: Cell = { ch: " ", ink: c.white, bold: false, bg: c.black };
// One terminal cell per character. Avoid wide or invisible input shifting
// later columns or injecting cursor/OSC control sequences.
export const narrow = (s: string) =>
  s.replace(
    /[^\x20-\x7e\u00a1-\u0250\u2000-\u2027\u2030-\u2060\u2190-\u28ff]/gu,
    "?",
  );
export const shorten = (s: string, width: number) =>
  s.length <= width
    ? s
    : width < 2
      ? ""
      : s.slice(0, width - 1).trimEnd() + "…";
export class Grid {
  cells: Cell[][];
  constructor(
    public w: number,
    public h: number,
  ) {
    this.cells = Array.from({ length: h }, () => Array<Cell>(w).fill(empty));
  }
  put(
    x: number,
    y: number,
    s: string,
    ink = c.white,
    bold = false,
    bg = c.black,
  ) {
    const row = this.cells[y];
    if (!row) return x;
    for (const ch of narrow(s)) {
      if (x >= 0 && x < this.w) row[x] = { ch, ink, bold, bg };
      x++;
    }
    return x;
  }
  right(y: number, text: string, ink = c.white, bold = false) {
    this.put(this.w - text.length, y, text, ink, bold);
    return this.w - text.length;
  }
  free(x: number, y: number, w: number, h: number) {
    if (x < 0 || x + w > this.w || y < 0 || y + h > this.h) return false;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++)
        if (this.cells[y + j][x + i].ch !== " ") return false;
    return true;
  }
  bar(
    x: number,
    base: number,
    width: number,
    height: number,
    ink: string,
    lower = 0,
    bottomColor = c.black,
  ) {
    // A partial boundary between two stacked series uses both foreground and background.
    const units = Math.max(height > 0 ? 1 : 0, Math.round(height * 8)),
      low = Math.round(lower * 8);
    for (let a = 0; a < units; a += 8) {
      const top = Math.min(units - a, 8),
        split = Math.max(0, Math.min(low - a, 8));
      let fg = ink,
        bg = c.black,
        part = top;
      if (split === 8) {
        fg = bottomColor;
      } else if (split > 0 && top === 8) {
        fg = bottomColor;
        bg = ink;
        part = split;
      }
      this.put(x, base - 1 - a / 8, blocks[part].repeat(width), fg, false, bg);
    }
  }
  // Light the top cell of a bar that is still growing.
  cap(x: number, base: number, width: number, height: number) {
    const y = base - Math.ceil(Math.max(1, Math.round(height * 8)) / 8);
    for (let i = x; i < x + width; i++) {
      const cell = this.cells[y]?.[i];
      if (cell) this.cells[y][i] = { ...cell, ink: c.flash, bg: c.black };
    }
  }
  negative(
    x: number,
    base: number,
    width: number,
    height: number,
    ink: string,
  ) {
    const units = Math.max(height > 0 ? 1 : 0, Math.round(height * 8));
    for (let a = 0; a < units; a += 8) {
      const top = Math.min(units - a, 8);
      this.put(
        x,
        base + a / 8,
        blocks[top === 8 ? 8 : 8 - top].repeat(width),
        top === 8 ? ink : c.black,
        false,
        top === 8 ? c.black : ink,
      );
    }
  }
  text() {
    return this.cells
      .map((row) =>
        row
          .map((cell) => cell.ch)
          .join("")
          .trimEnd(),
      )
      .join("\n")
      .trimEnd();
  }
}
