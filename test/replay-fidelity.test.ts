import { test, expect } from "bun:test";
import { draw, place, screen } from "../src/plot";
import { layout, page, renderCanvas } from "../src/raster";
import { replay, specialized } from "../src/stories";
import { color, demos, type Demo, type Report } from "../src/model";
import type { Cell } from "../src/grid";

const kinds = Object.keys(demos) as Demo[];
const at = (kind: Demo, seconds: number, w?: number, h?: number) => {
  const r = replay(kind),
    [W, H] = screen(r);
  return draw(r, w ?? W, h ?? H, (seconds * 1000) / r.duration);
};
const line = (row: Cell[]) => row.map((cell) => cell.ch).join("");
// Lengths of the filled runs directly above the axis.
const runs = (row: Cell[]) =>
  line(row)
    .split(/[^▁▂▃▄▅▆▇█●]+/)
    .filter(Boolean)
    .map((s) => s.length);

test("exports use the terminal size of each recording", () => {
  const size = (kind: Demo) => screen(replay(kind));
  expect(size("ipo")).toEqual([96, 34]);
  expect(size("guidance")).toEqual([98, 32]);
  expect(size("banks")).toEqual([86, 31]);
  // Extra rows only appear when a note wraps.
  expect(size("hedges")).toEqual([85, 30]);
  expect(size("fair")).toEqual([88, 28]);
  expect(screen({ ...replay("fair"), replay: false })).toEqual([96, 33]);
});
test("bars land on the same columns as the recordings", () => {
  const rows = (kind: Demo) =>
    draw(replay(kind), ...screen(replay(kind))).cells;
  const row = (kind: Demo, label: string) => {
    const cells = rows(kind),
      y = cells.findIndex((r) => line(r).trimStart().startsWith(label));
    return cells[y - 1];
  };
  expect(runs(row("fair", "'16"))).toEqual(Array(43).fill(1));
  expect(runs(row("banks", "'10"))).toEqual([...Array(16).fill(4), 3]);
  expect(runs(row("hedges", "'21"))).toEqual(Array(21).fill(3));
  const ipo = line(row("ipo", "'10")).trimEnd();
  expect([ipo.search(/\S/), ipo.length]).toEqual([2, 86]);
  expect(place(replay("guidance").dates, 0, 98, "pair").at(-1)).toEqual({
    x: 96,
    w: 2,
  });
});
test("every period has the same width and stays inside the chart", () => {
  const dates = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      new Date(Date.UTC(2001, 3 * i + 2, 1)).toISOString().slice(0, 7),
    );
  for (const group of ["year", "single", "pair", "dot"] as const)
    for (const n of [1, 2, 5, 21, 33, 43, 67, 150])
      for (let w = 40; w <= 150; w++) {
        const slots = place(dates(n), 2, w, group);
        expect(new Set(slots.map((s) => s.w)).size).toBe(1);
        expect(slots[0].x).toBe(2);
        expect(slots.at(-1)!.x + slots[0].w).toBeLessThanOrEqual(w);
        if (n <= w - 2)
          for (let i = 1; i < n; i++)
            expect(slots[i].x).toBeGreaterThanOrEqual(
              slots[i - 1].x + slots[0].w,
            );
        // Guided and reported need equal halves.
        if (group === "pair" && slots[0].w > 1) expect(slots[0].w % 2).toBe(0);
      }
});
test("readouts follow the recordings while white bars run ahead", () => {
  const checks: [Demo, number, string[]][] = [
    ["ipo", 1.65, ["Q1 '19  1,494 IPOs"]],
    ["ipo", 3.15, ["Q4 '25  2,757 IPOs"]],
    ["ipo", 5.5, ["Q2 '26  2,828 IPOs"]],
    ["guidance", 0.65, ["Oct '20  $4.4B → $4.7B", "Oct '20  +7.4%"]],
    ["guidance", 3.48, ["Apr '26  $78.0B → $81.6B"]],
    ["banks", 4.483, ["Q2 '25  $4.3B", "Q2 '25  $3.2B"]],
    ["hedges", 1.65, ["Q4 '22   $11.4B", "Q4 '22    $0.4B"]],
    ["fair", 1.483, ["Q2 '16    $130B", "Q2 '16   $24.7B"]],
  ];
  for (const [kind, seconds, labels] of checks) {
    const grid = at(kind, seconds);
    for (const label of labels) expect(grid.text()).toContain(label);
    expect(
      grid.cells
        .flat()
        .some((c) => c.ink === color.flash && /[▁-█●]/.test(c.ch)),
    ).toBeTrue();
  }
  for (const kind of kinds)
    expect(
      at(kind, 60)
        .cells.flat()
        .some((c) => c.ink === color.flash),
    ).toBeFalse();
});
test("replays that open on a request still say that they are replays", () => {
  for (const kind of ["hedges", "fair"] as const) {
    const text = at(kind, 0.2).text();
    expect(text).toContain("Fetching");
    expect(text).toContain("replay");
    expect(text).not.toContain("quarters");
  }
  for (const kind of kinds)
    for (const [w, h] of [
      [42, 16],
      [60, 20],
      [80, 24],
      [96, 33],
      [144, 42],
    ])
      for (const t of [0, 0.03, 0.5, 1])
        expect(draw(replay(kind), w, h, t).text()).toMatch(/replay/i);
});
test("dots are never cut off and keep the stated unit", () => {
  const r = replay("hedges");
  for (const [w, h] of [
    [42, 16],
    [60, 20],
    [80, 24],
    [85, 31],
    [144, 42],
  ]) {
    const grid = draw(r, w, h),
      text = grid.text();
    const unit = Number(/\$([\d.]+)B (?:of contracts|per dot)/.exec(text)![1]);
    const legend = grid.cells.findIndex((row) =>
      line(row).includes("Commodities"),
    );
    const dots = grid.cells
      .slice(legend + 1)
      .flatMap((row) => row.slice(1))
      .filter((c) => c.ch === "●").length;
    const expected = r.rows
      .flatMap((row) => row.values)
      .reduce<number>((s, v) => s + Math.round(v! / 1e9 / unit), 0);
    // Without an indent the first column can hold dots or the note bullet.
    if (w >= 64) expect(dots).toBe(expected);
    else expect(dots).toBeLessThanOrEqual(expected);
  }
});
test("panels are equally tall and sit on the axis at any height", () => {
  for (let h = 21; h <= 42; h++) {
    const cells = draw(replay("fair"), 96, h).cells;
    const heads = cells.flatMap((row, y) => (row[2].ch === "■" ? [y] : []));
    expect(heads).toHaveLength(3);
    expect(heads[2] - heads[1]).toBe(heads[1] - heads[0]);
    const axis = cells.findIndex((row) => line(row).startsWith("  '16"));
    expect(cells[axis - 1][2].ch).toBe("█");
  }
});
test("missing periods stay empty and all-missing data does not crash", () => {
  const dates = ["2024-03", "2024-06", "2024-09", "2024-12"];
  const some = [1e9, null, 3e9, null],
    none = [null, null, null, null];
  for (const kind of ["guidance", "banks", "hedges", "fair"] as const)
    for (const rows of [
      [some, some, some, [1, null, -1, null]],
      [none, none, none, none],
    ]) {
      const report = specialized(kind, { dates, series: rows }, "TEST");
      for (const t of [0, 0.02, 0.4, 0.8, 1])
        for (const [w, h] of [
          [42, 16],
          [96, 33],
        ])
          expect(draw(report, w, h, t).text()).not.toMatch(
            /NaN|undefined|Infinity/,
          );
    }
});

function record(report: Report, t = 1) {
  const rects: { ink: string; box: number[] }[] = [],
    letters: { text: string; x: number; y: number }[] = [];
  const ctx = {
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    beginPath() {},
    arc() {},
    fill() {},
    fillRect(...box: number[]) {
      rects.push({ ink: this.fillStyle, box });
    },
    fillText(text: string, x: number, y: number) {
      letters.push({ text, x, y });
    },
  };
  renderCanvas(ctx as unknown as CanvasRenderingContext2D, report, t);
  return { rects, letters };
}
test("the page keeps its size and the drawing stays inside it", () => {
  expect(page).toEqual({ width: 1728, height: 1188 });
  for (const kind of kinds) {
    const r = replay(kind),
      { columns, rows, cw, ch, left, top } = layout(r);
    expect([columns, rows]).toEqual(screen(r));
    expect(left * 2 + columns * cw).toBeWithin(page.width - 1, page.width + 1);
    expect(top * 2 + rows * ch).toBeWithin(page.height - 1, page.height + 1);
    const { rects, letters } = record(r);
    for (const {
      box: [x, y, w, h],
    } of rects) {
      expect(w > 0 && h > 0 && x >= 0 && y >= 0).toBeTrue();
      expect(x + w).toBeLessThanOrEqual(page.width);
      expect(y + h).toBeLessThanOrEqual(page.height);
    }
    // Block and rule characters are shapes. Fonts never draw them.
    expect(letters.some(({ text }) => /[▁-█●■⎿─│]/.test(text))).toBeFalse();
  }
  const plain = { ...replay("banks"), replay: false };
  expect(layout(plain)).toEqual({
    columns: 96,
    rows: 33,
    cw: 18,
    ch: 36,
    left: 0,
    top: 0,
  });
});
