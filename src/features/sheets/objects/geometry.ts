/**
 * Chart geometry over the grid. A chart is anchored to whole cells (its `anchor`, inclusive) and moves and sizes with
 * them, as Excel's default ("move and size with cells"): it is drawn where its cells are on screen, and rows the filter
 * hides take no space. So a filter shrinks a chart whose rows it hides, and one too short to read (or wholly hidden)
 * is not drawn, as in Excel, until the filter shows its rows again. That mapping keeps the order of rows and columns,
 * so two charts whose cells don't meet never meet on screen: nothing is laid out or pushed. A move slides the chart's
 * cells together (it keeps its count of rows and columns, so a filter turned off shows it as big as before) to the edge
 * of a row or column that shows; resizes snap to such edges; and only the chart being moved ever changes.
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

/** How much of a chart its box has room for, by its height on screen (a filter shrinks a chart with its rows): `full`
 *  draws the title, the axes, the legend and the note; `compact` (under 140 px) the title and the axes, without the
 *  legend or the note; `tiny` (under 100 px, down to `MIN_DRAWN`) the shape alone, as a sparkline. In either of the
 *  first two the value axis shows only where its labels have room (ChartBody `valueAxisFits`), and nothing is drawn
 *  outside the box (fix round 2B r3). */
export type ChartFit = 'full' | 'compact' | 'tiny';
export const COMPACT_BELOW = 140;
export const TINY_BELOW = 100;
export const chartFit = (h: number): ChartFit => (h < TINY_BELOW ? 'tiny' : h < COMPACT_BELOW ? 'compact' : 'full');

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

/** The last shown index before `i`; -1 when none does. */
function shownBefore(axis: Axis, i: number): number {
  if (!axis.hiddenCount) return i - 1;
  for (let j = i - 1; j >= 0; j--) if (!axis.isHidden(j)) return j;
  return -1;
}

/** The first shown index after `i`; `max + 1` when none does. */
function shownAfter(axis: Axis, i: number, max: number): number {
  if (!axis.hiddenCount) return Math.min(i + 1, max + 1);
  for (let j = i + 1; j <= max; j++) if (!axis.isHidden(j)) return j;
  return max + 1;
}

/**
 * The shift that slides the span a..b, as it is, so its first shown index lands on `t` (an index that shows): its
 * cells move together, so it keeps its length (a filter turned off shows it as big as before). Hidden indices before
 * its first shown one stay with it as far as the hidden ones before `t` allow (no shown index comes in above `t`).
 */
function slideTo(axis: Axis, a: number, b: number, t: number): number {
  const lead = (firstShown(axis, a, b) ?? a) - a;
  return Math.max(t - lead, shownBefore(axis, t) + 1) - a;
}

/**
 * One axis of a drag: the span a..b, drawn from `from`, with its start going to `to` (content pixels). It keeps its
 * cells when its start snaps back where it is (a sideways drag keeps its rows); else it slides, as it is, to the shown
 * index at the edge nearest `to`, stopping at the sheet's last row (column).
 */
function movedSpan(axis: Axis, a: number, b: number, from: number, to: number, max: number): [number, number] {
  const edge = nearestEdge(axis, to, max);
  if (axis.offset(edge) === from) return [a, b];
  const d = Math.min(slideTo(axis, a, b, shownFrom(axis, edge, max)), max - b);
  return [a + d, b + d];
}

/** The anchor after dragging the chart by (dx, dy) content pixels: its cells slide together, its top-left to the edges
 *  of cells that show, so it keeps its cells' count; each axis keeps its cells when the drag doesn't move it along it. */
export function movedAnchor(a: Rect, dx: number, dy: number, ax: Axes): Rect {
  const box = anchorBox(a, ax);
  const [r0, r1] = movedSpan(ax.rows, a.r0, a.r1, box.y, box.y + dy, MAX_ROW);
  const [c0, c1] = movedSpan(ax.cols, a.c0, a.c1, box.x, box.x + dx, MAX_COL);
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

/**
 * One axis of arrow presses, `k` presses (back when negative) from the span a..b: it slides, as it is, by `k` indices
 * that show (its first shown one goes there); or, to resize, its end goes `k` shown indices on, the hidden ones after
 * its last shown one staying with it as far as the hidden ones there allow. At least `min` shown indices; null when it
 * can't go that far (past the sheet's edge, or too small).
 */
function nudgedSpan(axis: Axis, a: number, b: number, k: number, resize: boolean, min: number, max: number, maxSpan: number): [number, number] | null {
  if (!k) return [a, b];
  const first = firstShown(axis, a, b);
  const last = lastShown(axis, a, b);
  if (first === null || last === null) return null;
  if (resize) {
    const end = stepShown(axis, last, k, max);
    if (end === null) return null;
    const e = Math.min(end + (b - last), shownAfter(axis, end, max) - 1);
    if (e < a || e - a + 1 > maxSpan || shownCount(axis, a, e) < min) return null;
    return [a, e];
  }
  const t = stepShown(axis, first, k, max);
  if (t === null) return null;
  const d = slideTo(axis, a, b, t);
  return b + d > max ? null : [a + d, b + d];
}

/**
 * A run of arrow presses on a chart: the cells it started on and how many shown rows and columns it has gone since
 * (resizing its bottom-right corner, or moving it). Each press is worked out from where the run started, so ↓ then ↑
 * gives back exactly the cells it started on, hidden rows at its edges included.
 */
export interface Nudge {
  from: Rect;
  rows: number;
  cols: number;
  resize: boolean;
}

type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

/** Where a run of presses puts the chart; null when it can't go there. */
function nudgeAnchor(n: Nudge, ax: Axes): Rect | null {
  const a = n.from;
  const rows = nudgedSpan(ax.rows, a.r0, a.r1, n.rows, n.resize, MIN_CHART_ROWS, MAX_ROW, MAX_SPAN_ROWS);
  const cols = nudgedSpan(ax.cols, a.c0, a.c1, n.cols, n.resize, MIN_CHART_COLS, MAX_COL, MAX_SPAN_COLS);
  return rows && cols ? { r0: rows[0], c0: cols[0], r1: rows[1], c1: cols[1] } : null;
}

/**
 * Keyboard: arrows move the chart by a cell that shows, Shift + arrows grow or shrink it by one (bottom / right
 * edges), so every press moves it on screen; a press past the sheet's edge does nothing. A move that would leave the
 * chart too short to draw (its rows filtered out there) goes on to the next place it is drawn; a resize stops there.
 */
export function nudged(n: Nudge, key: ArrowKey, ax: Axes): { nudge: Nudge; anchor: Rect } | null {
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  const dir = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
  for (let k = (vertical ? n.rows : n.cols) + dir, tries = 0; tries < 256; k += dir, tries++) {
    const next = vertical ? { ...n, rows: k } : { ...n, cols: k };
    const anchor = nudgeAnchor(next, ax);
    if (!anchor) return null;
    if (isDrawn(anchorBox(anchor, ax))) return { nudge: next, anchor };
    if (n.resize) return null;
  }
  return null;
}

/** One press from `a` (a run of one): the cells it goes to, or `a` when it can't go. */
export function nudgedAnchor(a: Rect, key: ArrowKey, resize: boolean, ax: Axes): Rect {
  return nudged({ from: a, rows: 0, cols: 0, resize }, key, ax)?.anchor ?? a;
}

export const sameRect = (a: Rect, b: Rect) => a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1;
