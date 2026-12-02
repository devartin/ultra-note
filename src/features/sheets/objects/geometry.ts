/**
 * Chart geometry over the grid. A chart is anchored to whole cells (its `anchor`, inclusive) and moves and sizes with
 * them, as Excel's default ("move and size with cells"): it is drawn where its cells are on screen, and rows the filter
 * hides take no space. So a filter shrinks a chart whose rows it hides, and one too short to read (or wholly hidden)
 * is not drawn, as in Excel, until the filter shows its rows again. That mapping keeps the order of rows and columns,
 * so two charts whose cells don't meet never meet on screen: nothing is laid out or pushed. Moves and resizes snap to
 * the edges of rows and columns that show, count rows that show, and only ever change the chart being moved.
 * Pure functions over the two axes, shared by the objects layer and its tests.
 */
import type { Rect } from '@/backend/types';
import type { Axis } from '../axis';

export interface Axes {
  rows: Axis;
  cols: Axis;
}

/** Which pane a cell range sits in: frozen rows / columns stay put while the rest scrolls. */
export type Pane = 'main' | 'top' | 'left' | 'corner';

export const MIN_CHART_COLS = 2;
export const MIN_CHART_ROWS = 3;
/** A chart less tall or wide than this on screen (its rows filtered out) is not drawn, as in Excel. */
export const MIN_DRAWN = 48;
const MAX_ROW = 1_048_575;
const MAX_COL = 16_383;
/** The most cells a chart covers (as the backend checks anchors). */
const MAX_SPAN_ROWS = 2_000;
const MAX_SPAN_COLS = 500;

export function paneOf(r0: number, c0: number, fr: number, fc: number): Pane {
  const top = r0 < fr;
  const left = c0 < fc;
  return top && left ? 'corner' : top ? 'top' : left ? 'left' : 'main';
}

/**
 * Where a dragged chart's top-left goes along one axis, in content pixels: `local` is the pointer's offset from the
 * cells' origin (past the headings), `grab` where it holds the box. Over the frozen part nothing scrolls, so the chart
 * lands in the frozen cells; over the scrolling part it lands in the cells scrolled there, never under the frozen ones.
 */
export function pointerContent(local: number, frozen: number, scroll: number, grab: number): number {
  return local < frozen ? local - grab : Math.max(frozen, local + scroll - grab);
}

/** A box in content pixels (from the sheet's top-left, headers excluded). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a chart is drawn, in content pixels: over its cells, the rows the filter hides counting nothing. */
export function anchorBox(a: Rect, ax: Axes): Box {
  const x = ax.cols.offset(a.c0);
  const y = ax.rows.offset(a.r0);
  return { x, y, w: Math.max(0, ax.cols.end(a.c1) - x), h: Math.max(0, ax.rows.end(a.r1) - y) };
}

/** Whether a chart's box is drawn: big enough to read (not filtered down to a sliver, or out). */
export const isDrawn = (b: Box) => b.h >= MIN_DRAWN && b.w >= MIN_DRAWN;

/** The cell edge nearest to content offset `px` (as the index of the cell starting there). */
export function nearestEdge(axis: Axis, px: number, max: number): number {
  if (px <= 0) return 0;
  const i = Math.min(axis.indexAt(px), max);
  const start = axis.offset(i);
  return px - start > axis.size(i) / 2 ? Math.min(i + 1, max) : i;
}

// ── indices that show (rows the filter hides are skipped; with none hidden these are plain arithmetic)

/** The first index of a..b that shows; null when none does. */
function firstShown(axis: Axis, a: number, b: number): number | null {
  if (!axis.hiddenCount) return a <= b ? a : null;
  for (let i = a; i <= b; i++) if (!axis.isHidden(i)) return i;
  return null;
}

/** The last index of a..b that shows; null when none does. */
function lastShown(axis: Axis, a: number, b: number): number | null {
  if (!axis.hiddenCount) return a <= b ? b : null;
  for (let i = b; i >= a; i--) if (!axis.isHidden(i)) return i;
  return null;
}

/** How many indices of a..b show. */
function shownCount(axis: Axis, a: number, b: number): number {
  if (!axis.hiddenCount) return Math.max(0, b - a + 1);
  let n = 0;
  for (let i = a; i <= b; i++) if (!axis.isHidden(i)) n++;
  return n;
}

/** The index `k` shown indices on from `i` (back when negative); null past the sheet's edge (0 or `max`). */
function stepShown(axis: Axis, i: number, k: number, max: number): number | null {
  if (!axis.hiddenCount) return i + k < 0 || i + k > max ? null : i + k;
  const dir = Math.sign(k);
  let j = i;
  for (let left = Math.abs(k); left > 0; ) {
    j += dir;
    if (j < 0 || j > max) return null;
    if (!axis.isHidden(j)) left--;
  }
  return j;
}

/** The shown index at an edge: the one starting there, or the next that shows (hidden ones start there too). */
const shownFrom = (axis: Axis, edge: number, max: number) => axis.nextShown(edge, 1, max);

/**
 * One axis of a move: the span a..b, drawn from `from`, with its start going to `to` (content pixels). It keeps its
 * cells when its start snaps back where it is (a sideways drag keeps its rows); else it starts at the shown index at
 * the edge nearest `to` and covers as many shown indices as it did, so it keeps its size on screen.
 */
function movedSpan(axis: Axis, a: number, b: number, from: number, to: number, max: number, maxSpan: number): [number, number] {
  const edge = nearestEdge(axis, to, max);
  if (axis.offset(edge) === from) return [a, b];
  const n = Math.max(1, shownCount(axis, a, b));
  let s = shownFrom(axis, edge, max);
  let e = stepShown(axis, s, n - 1, max);
  if (e === null) {
    // Past the sheet's last row (column): it ends there instead.
    e = max;
    s = stepShown(axis, e, -(n - 1), max) ?? 0;
  }
  if (e - s + 1 > maxSpan) e = lastShown(axis, s, s + maxSpan - 1) ?? s;
  return [s, e];
}

/** The anchor after dragging the chart by (dx, dy) content pixels: snapped to the edges of cells that show, the same
 *  number of them (so the same size on screen); each axis keeps its cells when the drag doesn't move it along it. */
export function movedAnchor(a: Rect, dx: number, dy: number, ax: Axes): Rect {
  const box = anchorBox(a, ax);
  const [r0, r1] = movedSpan(ax.rows, a.r0, a.r1, box.y, box.y + dy, MAX_ROW, MAX_SPAN_ROWS);
  const [c0, c1] = movedSpan(ax.cols, a.c0, a.c1, box.x, box.x + dx, MAX_COL, MAX_SPAN_COLS);
  return { r0, c0, r1, c1 };
}

/** Resize handles: the edges a handle moves (n / s / e / w and the corners). */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** The span's start (top or left edge) dragged from `from` to `to`, the end `b` staying: at least `min` shown indices
 *  and `MIN_DRAWN` pixels. */
function startEdge(axis: Axis, a: number, b: number, from: number, to: number, min: number, max: number, maxSpan: number): number {
  const edge = nearestEdge(axis, to, max);
  if (axis.offset(edge) === from) return a;
  const last = lastShown(axis, a, b) ?? b;
  // In by at most as far as leaves `min` indices that show (none, when it has fewer already), and a box that's drawn.
  const most = Math.max(stepShown(axis, last, -(min - 1), max) ?? 0, firstShown(axis, a, b) ?? a);
  let s = Math.min(shownFrom(axis, edge, max), most);
  while (axis.end(b) - axis.offset(s) < MIN_DRAWN && s > 0) s = stepShown(axis, s, -1, max) ?? 0;
  return Math.max(s, b - maxSpan + 1, 0);
}

/** The span's end (bottom or right edge) dragged from `from` to `to`, the start `a` staying (see `startEdge`). */
function endEdge(axis: Axis, a: number, b: number, from: number, to: number, min: number, max: number, maxSpan: number): number {
  const edge = nearestEdge(axis, to, max + 1);
  if (axis.offset(edge) === from) return b;
  const first = firstShown(axis, a, b) ?? a;
  const least = Math.min(stepShown(axis, first, min - 1, max) ?? max, lastShown(axis, a, b) ?? b);
  let e = Math.max(axis.nextShown(Math.max(0, edge - 1), -1, max), least);
  while (axis.end(e) - axis.offset(a) < MIN_DRAWN && e < max) e = stepShown(axis, e, 1, max) ?? max;
  return Math.min(e, a + maxSpan - 1, max);
}

/**
 * The anchor after dragging `handle` by (dx, dy) content pixels: the edges it moves snap to the edges of cells that
 * show; the others stay. At least 2 × 3 cells that show, and a box that is drawn.
 */
export function resizedAnchor(a: Rect, handle: Handle, dx: number, dy: number, ax: Axes): Rect {
  const box = anchorBox(a, ax);
  let { r0, c0, r1, c1 } = a;
  if (handle.includes('w')) c0 = startEdge(ax.cols, a.c0, a.c1, box.x, box.x + dx, MIN_CHART_COLS, MAX_COL, MAX_SPAN_COLS);
  if (handle.includes('e')) c1 = endEdge(ax.cols, a.c0, a.c1, box.x + box.w, box.x + box.w + dx, MIN_CHART_COLS, MAX_COL, MAX_SPAN_COLS);
  if (handle.includes('n')) r0 = startEdge(ax.rows, a.r0, a.r1, box.y, box.y + dy, MIN_CHART_ROWS, MAX_ROW, MAX_SPAN_ROWS);
  if (handle.includes('s')) r1 = endEdge(ax.rows, a.r0, a.r1, box.y + box.h, box.y + box.h + dy, MIN_CHART_ROWS, MAX_ROW, MAX_SPAN_ROWS);
  return { r0, c0, r1, c1 };
}

/** One axis of an arrow press: the span a..b one shown index on (`dir`), as many shown indices as it covers; or, to
 *  resize, its end one shown index on (grown to the next one that shows; shrunk to just before its last one that
 *  shows, so Shift+↓ then Shift+↑ gives back the same cells), keeping `min`. Null when it can't go that way. */
function nudgedSpan(axis: Axis, a: number, b: number, dir: 1 | -1, resize: boolean, min: number, max: number, maxSpan: number): [number, number] | null {
  const first = firstShown(axis, a, b);
  const last = lastShown(axis, a, b);
  if (first === null || last === null) return null;
  if (resize) {
    const e = dir > 0 ? stepShown(axis, last, 1, max) : last - 1;
    if (e === null || e < a || e - a + 1 > maxSpan || shownCount(axis, a, e) < min) return null;
    if (dir < 0 && axis.end(e) - axis.offset(a) < MIN_DRAWN) return null;
    return [a, e];
  }
  const s = stepShown(axis, first, dir, max);
  if (s === null) return null;
  const e = stepShown(axis, s, shownCount(axis, a, b) - 1, max);
  if (e === null || e - s + 1 > maxSpan) return null;
  return [s, e];
}

/**
 * Keyboard: arrows move the chart one cell, Shift + arrows grow or shrink it by one (bottom / right edges), counting
 * rows that show, so every press moves it on screen (a press past the sheet's edge does nothing).
 */
export function nudgedAnchor(a: Rect, key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight', resize: boolean, ax: Axes): Rect {
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  const dir = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
  const span = vertical
    ? nudgedSpan(ax.rows, a.r0, a.r1, dir, resize, MIN_CHART_ROWS, MAX_ROW, MAX_SPAN_ROWS)
    : nudgedSpan(ax.cols, a.c0, a.c1, dir, resize, MIN_CHART_COLS, MAX_COL, MAX_SPAN_COLS);
  if (!span) return a;
  return vertical ? { ...a, r0: span[0], r1: span[1] } : { ...a, c0: span[0], c1: span[1] };
}

export const sameRect = (a: Rect, b: Rect) => a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1;
