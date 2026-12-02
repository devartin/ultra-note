/**
 * Chart geometry over the grid: a chart is anchored to whole cells (its `anchor`, inclusive), so moves and resizes
 * snap to cell edges. Pure functions over the two axes, shared by the objects layer and its tests.
 *
 * A chart keeps its size when the filter hides rows under it (as in Google Sheets, and Excel's "move but don't size
 * with cells"): its top follows its first row on screen and its height is its rows' own heights, hidden or not. So a
 * filter never squashes a chart (or hides it), and one inserted beside a filtered table doesn't balloon when the filter
 * is cleared. Kept at full height, a chart reaches past its last row on screen, so the charts are laid out together
 * (`chartBoxes`): one below another stays below it, by the rows that show between them, and a filter never makes one
 * chart cover another.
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
const MAX_ROW = 1_048_575;
const MAX_COL = 16_383;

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

/** A chart's own box in content pixels: at its first row and column on screen, as tall as its rows are with none
 *  hidden. Where it is drawn is `chartBoxes` (which keeps it clear of the charts above it). */
export function anchorBox(a: Rect, ax: Axes): Box {
  const x = ax.cols.offset(a.c0);
  const y = ax.rows.offset(a.r0);
  return { x, y, w: Math.max(0, ax.cols.end(a.c1) - x), h: Math.max(0, ax.rows.storedSpan(a.r0, a.r1)) };
}

export const sameBox = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * Where each chart is drawn, by id. A chart sits at its own box (`anchorBox`) unless a chart above it — sharing a
 * column, its cells ending before this one's start — reaches too low on screen: then it goes below that chart, as far
 * below as their cells are apart (at most a row). With no row hidden every box is the chart's own (cells don't
 * overlap, so neither do boxes); with rows hidden, stacked charts stay stacked instead of covering each other, and a
 * chart well clear of the ones above keeps its own place. Charts whose cells overlap were put on each other on
 * purpose and are left as they are.
 */
export function chartBoxes(charts: readonly { id: string; anchor: Rect }[], ax: Axes): Map<string, Box> {
  const out = new Map<string, Box>();
  if (!ax.rows.hiddenCount) {
    for (const c of charts) out.set(c.id, anchorBox(c.anchor, ax));
    return out;
  }
  const order = charts.map((c, i) => ({ c, i })).sort((p, q) => p.c.anchor.r0 - q.c.anchor.r0 || p.c.anchor.c0 - q.c.anchor.c0 || p.i - q.i);
  const laid: { a: Rect; b: Box }[] = [];
  for (const { c } of order) {
    const a = c.anchor;
    const b = anchorBox(a, ax);
    for (const p of laid) {
      if (p.a.r1 >= a.r0 || p.a.c1 < a.c0 || p.a.c0 > a.c1) continue;
      b.y = Math.max(b.y, p.b.y + p.b.h + Math.min(ax.rows.storedSpan(p.a.r1 + 1, a.r0 - 1), ax.rows.def));
    }
    laid.push({ a, b });
    out.set(c.id, b);
  }
  return out;
}

/** Where chart `id` would be drawn with its cells at `anchor` (the others where they are). */
export function chartBoxAt(charts: readonly { id: string; anchor: Rect }[], id: string, anchor: Rect, ax: Axes): Box {
  if (!ax.rows.hiddenCount) return anchorBox(anchor, ax);
  const list = charts.some((c) => c.id === id) ? charts.map((c) => (c.id === id ? { id, anchor } : c)) : [...charts, { id, anchor }];
  return chartBoxes(list, ax).get(id) ?? anchorBox(anchor, ax);
}

/** The edge `px` below the top of index `from` nearest to it, every index at its stored size (hidden ones too), as
 *  the index of the one starting there. */
export function nearestStoredEdge(axis: Axis, from: number, px: number, max: number): number {
  const base = axis.storedOffset(from);
  const target = base + Math.max(0, px);
  let lo = from;
  let hi = max;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (axis.storedOffset(mid) <= target) lo = mid;
    else hi = mid - 1;
  }
  return target - axis.storedOffset(lo) > axis.storedSize(lo) / 2 ? Math.min(lo + 1, max) : lo;
}

/** The cell edge nearest to content offset `px` (as the index of the cell starting there). */
export function nearestEdge(axis: Axis, px: number, max: number): number {
  if (px <= 0) return 0;
  const i = Math.min(axis.indexAt(px), max);
  const start = axis.offset(i);
  return px - start > axis.size(i) / 2 ? Math.min(i + 1, max) : i;
}

/** The shown row a chart starting at row `r` sits beside (`r` itself when it shows, or nothing is hidden). */
function shownRow(ax: Axes, r: number): number {
  return ax.rows.hiddenCount ? ax.rows.nextShown(r, 1, MAX_ROW) : r;
}

/** The anchor after dragging the chart by (dx, dy) content pixels from `box` (where it is drawn; its own box if left
 *  out): same number of cells, snapped to edges, starting on a row that shows. */
export function movedAnchor(a: Rect, dx: number, dy: number, ax: Axes, box: Box = anchorBox(a, ax)): Rect {
  const rows = a.r1 - a.r0;
  const cols = a.c1 - a.c0;
  const c0 = Math.min(nearestEdge(ax.cols, box.x + dx, MAX_COL), MAX_COL - cols);
  const r0 = Math.min(shownRow(ax, nearestEdge(ax.rows, box.y + dy, MAX_ROW)), MAX_ROW - rows);
  return { r0, c0, r1: r0 + rows, c1: c0 + cols };
}

/** Resize handles: the edges a handle moves (n / s / e / w and the corners). */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/**
 * The anchor after dragging `handle` by (dx, dy) content pixels, snapped to edges, at least 2 × 3 cells. `box` is
 * where the chart is drawn and `top` where it would be drawn starting on row r0 (both its own box when left out:
 * see `chartBoxes`).
 */
export function resizedAnchor(a: Rect, handle: Handle, dx: number, dy: number, ax: Axes, box: Box = anchorBox(a, ax), top: (r0: number) => number = (r) => ax.rows.offset(r)): Rect {
  let { r0, c0, r1, c1 } = a;
  if (handle.includes('w')) c0 = Math.min(nearestEdge(ax.cols, box.x + dx, MAX_COL), c1 - MIN_CHART_COLS + 1);
  if (handle.includes('e')) c1 = Math.max(nearestEdge(ax.cols, box.x + box.w + dx, MAX_COL + 1) - 1, c0 + MIN_CHART_COLS - 1);
  // Heights count hidden rows at their own size (see `anchorBox`): the bottom edge goes `box.h + dy` below the top
  // row, and the top edge moves on screen with the bottom staying where it is.
  if (handle.includes('n')) {
    r0 = Math.min(nearestEdge(ax.rows, box.y + dy, MAX_ROW), r1 - MIN_CHART_ROWS + 1);
    if (r0 !== a.r0) r1 = Math.max(nearestStoredEdge(ax.rows, r0, box.y + box.h - top(r0), MAX_ROW + 1) - 1, r0 + MIN_CHART_ROWS - 1);
  }
  if (handle.includes('s')) r1 = Math.max(nearestStoredEdge(ax.rows, r0, box.h + dy, MAX_ROW + 1) - 1, r0 + MIN_CHART_ROWS - 1);
  return { r0: Math.max(0, r0), c0: Math.max(0, c0), r1: Math.min(MAX_ROW, r1), c1: Math.min(MAX_COL, c1) };
}

/**
 * Keyboard: arrows move the chart one cell, Shift + arrows grow or shrink it by one (right / bottom edges; a chart's
 * height counts every row, so that always shows). Up and down go by rows that show: from the row at the chart's top on
 * screen (`top`, where it is drawn) to the next one that shows, so every press moves it on screen.
 */
export function nudgedAnchor(a: Rect, key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight', resize: boolean, ax?: Axes, top?: number): Rect {
  const dr = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
  const dc = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
  if (resize) {
    const r1 = Math.min(MAX_ROW, Math.max(a.r0 + MIN_CHART_ROWS - 1, a.r1 + dr));
    const c1 = Math.min(MAX_COL, Math.max(a.c0 + MIN_CHART_COLS - 1, a.c1 + dc));
    return { ...a, r1, c1 };
  }
  let to = a.r0 + dr;
  if (dr && ax?.rows.hiddenCount) {
    const y = top ?? ax.rows.offset(a.r0);
    const at = ax.rows.indexAt(y);
    if (dr > 0) to = ax.rows.nextShown(at + 1, 1, MAX_ROW);
    // Held below a chart above it (drawn lower than its first row): up is that chart, so it stays.
    else if (y > ax.rows.offset(a.r0) || at === 0) return a;
    else {
      to = ax.rows.nextShown(at - 1, -1, MAX_ROW);
      if (to >= at) return a;
    }
  }
  const r0 = Math.max(0, Math.min(MAX_ROW - (a.r1 - a.r0), to));
  const c0 = Math.max(0, Math.min(MAX_COL - (a.c1 - a.c0), a.c0 + dc));
  return { r0, c0, r1: r0 + (a.r1 - a.r0), c1: c0 + (a.c1 - a.c0) };
}

export const sameRect = (a: Rect, b: Rect) => a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1;
