import type { Grid } from "./grid";

/** Where one mark lands, in grid cells. Rows are inclusive table indexes. */
export interface Hit {
  from: number;
  to: number;
  series?: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
const marks = new WeakMap<Grid, () => Hit[]>();
/** Kept as a function, so frames nobody points at cost nothing. */
export const recordHits = (g: Grid, list: () => Hit[]) => marks.set(g, list);
/**
 * Every mark of a drawn chart, including any still to appear in playback.
 * Histogram hits index bins. Tables have none.
 */
export const hitsOf = (g: Grid): Hit[] => marks.get(g)?.() ?? [];
