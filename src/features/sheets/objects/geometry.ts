/**
 * Chart geometry over the grid: a chart is anchored to whole cells (its `anchor`, inclusive), so moves and resizes
 * snap to cell edges. Pure functions over the two axes, shared by the objects layer and its tests.
 *
 * A chart keeps its size when the filter hides rows under it (as in Google Sheets, and Excel's "move but don't size
 * with cells"): its top follows its first row on screen and its height is its rows' own heights, hidden or not. So a
 * filter never squashes a chart (or hides it), and one inserted beside a filtered table doesn't balloon when the filter
 * is cleared. Kept at full height, a chart reaches past its last row on screen, so with rows hidden the charts are laid
 * out together (`chartBoxes`): charts that share a column stack like blocks, each below the ones that start above it,
 * so a filter never makes one chart cover another, and moving or resizing one pushes the ones under it along — their
 * cells too (`settledAnchors`), so clearing the filter leaves them where they were drawn, not on each other.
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
 * Where each chart is drawn, by id. With no row hidden every chart is at its own box (`anchorBox`): charts are where
 * their cells are, and may be put on each other there. With rows hidden, charts that share a column stack like blocks,
 * in the order of their first rows (then columns): each is drawn at its own box or below every such chart before it,
 * whichever is lower, as far below as their cells are apart (at most a row; none when their cells overlap). So:
 *  - a filter never makes one chart cover another, even ones put on each other (they stack while rows are hidden);
 *  - moving or resizing a chart over hidden rows pushes the ones under it along, never under it: an arrow press
 *    steps by rows that show (several stored rows), and a chart's cells reaching into the next chart's still leave
 *    that chart below it (and the move pushes its cells down too: `settledAnchors`);
 *  - a chart well clear of the ones above keeps its own place, and the order only changes when a chart's first row
 *    passes another's (they swap places).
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
      if (p.a.c1 < a.c0 || p.a.c0 > a.c1) continue;
      // The rows between them (none when their cells overlap), at most one default row.
      const gap = Math.min(ax.rows.storedSpan(p.a.r1 + 1, a.r0 - 1), ax.rows.def);
      b.y = Math.max(b.y, p.b.y + p.b.h + gap);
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

/** Whether two anchors share a cell. */
const meets = (p: Rect, q: Rect) => p.r0 <= q.r1 && q.r0 <= p.r1 && p.c0 <= q.c1 && q.c0 <= p.c1;

/**
 * Where the charts' cells go when chart `id` moves (or is resized) to `anchor` while rows are hidden: what
 * `chartBoxes` draws, stored. Laid out together, a chart is drawn below the charts above it that share a column, even
 * where its cells reach into theirs; stored that way, clearing the filter would put them on each other. So a chart
 * whose cells the move made reach into another's (they didn't before) goes down to the row under that one's cells —
 * the lower of the two, by first row as `chartBoxes` orders them: the charts under the moved one are pushed along,
 * and one dropped into the rows of a chart above it lands under that chart, as drawn. Pushes carry on down the stack.
 * Charts put on each other on purpose stay so, and with no row hidden nothing is pushed (charts are drawn where their
 * cells are, on each other or not). Every chart whose cells change, the moved one first.
 */
export function settledAnchors(charts: readonly { id: string; anchor: Rect }[], id: string, anchor: Rect, ax: Axes): { id: string; anchor: Rect }[] {
  if (!ax.rows.hiddenCount) return [{ id, anchor }];
  const before = new Map(charts.map((c) => [c.id, c.anchor]));
  const now = new Map(before);
  now.set(id, anchor);
  const index = new Map([...now.keys()].map((k, i) => [k, i]));
  const ids = [...now.keys()];
  // Each round pushes one chart strictly down, so this ends; the guard only bounds a sheet of 64 charts.
  for (let guard = 0; guard < 4096; guard++) {
    const order = ids.slice().sort((p, q) => now.get(p)!.r0 - now.get(q)!.r0 || now.get(p)!.c0 - now.get(q)!.c0 || index.get(p)! - index.get(q)!);
    let hit: [string, string] | null = null;
    for (let j = 1; j < order.length && !hit; j++) {
      const q = now.get(order[j])!;
      for (let i = 0; i < j; i++) {
        const p = now.get(order[i])!;
        if (!meets(p, q)) continue;
        const pb = before.get(order[i]);
        const qb = before.get(order[j]);
        if (pb && qb && meets(pb, qb)) continue;
        hit = [order[i], order[j]];
        break;
      }
    }
    if (!hit) break;
    const p = now.get(hit[0])!;
    const q = now.get(hit[1])!;
    const rows = q.r1 - q.r0;
    const r0 = Math.min(p.r1 + 1, MAX_ROW - rows);
    if (r0 <= q.r0) break; // at the sheet's last rows: nowhere lower to go
    now.set(hit[1], { ...q, r0, r1: r0 + rows });
  }
  const out = [{ id, anchor: now.get(id)! }];
  for (const c of charts) if (c.id !== id && !sameRect(now.get(c.id)!, c.anchor)) out.push({ id: c.id, anchor: now.get(c.id)! });
  return out;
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

/** Where a chart with cells at an anchor is drawn, top edge (`chartBoxes`: below the charts above it). */
export type TopOf = (anchor: Rect) => number;

/**
 * The first row for a chart's top edge going to `want` (content pixels): `r`, the row edge nearest to it, or the
 * chart's own first row `own` (`at` builds the anchor for a first row) — whichever is drawn nearer to `want`, its own
 * row on a tie. With rows hidden a chart can be held below a chart above it, drawn lower than its first row: there the
 * row edge under the pointer is not where the chart goes (it is held lower, or pushed on a row), so a pointer that
 * hasn't left the place it is held in keeps its cells (as ↑ does), and one dragged sideways keeps its rows.
 */
function nearerRow(ax: Axes, own: number, r: number, want: number, top: TopOf, at: (r0: number) => Rect): number {
  if (r === own || !ax.rows.hiddenCount) return r;
  return Math.abs(top(at(r)) - want) < Math.abs(top(at(own)) - want) ? r : own;
}

/** The anchor after dragging the chart by (dx, dy) content pixels from `box` (where it is drawn; its own box if left
 *  out): same number of cells, snapped to edges, starting on a row that shows. `top` is where it would be drawn with
 *  other cells (its own row's top when left out: see `nearerRow`). */
export function movedAnchor(a: Rect, dx: number, dy: number, ax: Axes, box: Box = anchorBox(a, ax), top: TopOf = (to) => ax.rows.offset(to.r0)): Rect {
  const rows = a.r1 - a.r0;
  const cols = a.c1 - a.c0;
  const c0 = Math.min(nearestEdge(ax.cols, box.x + dx, MAX_COL), MAX_COL - cols);
  const at = (r0: number): Rect => ({ r0, c0, r1: r0 + rows, c1: c0 + cols });
  const r = Math.min(shownRow(ax, nearestEdge(ax.rows, box.y + dy, MAX_ROW)), MAX_ROW - rows);
  return at(nearerRow(ax, a.r0, r, box.y + dy, top, at));
}

/** Resize handles: the edges a handle moves (n / s / e / w and the corners). */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/**
 * The anchor after dragging `handle` by (dx, dy) content pixels, snapped to edges, at least 2 × 3 cells. `box` is
 * where the chart is drawn and `top` where it would be drawn with other cells (both its own box when left out: see
 * `chartBoxes`).
 */
export function resizedAnchor(a: Rect, handle: Handle, dx: number, dy: number, ax: Axes, box: Box = anchorBox(a, ax), top: TopOf = (to) => ax.rows.offset(to.r0)): Rect {
  let { r0, c0, r1, c1 } = a;
  if (handle.includes('w')) c0 = Math.min(nearestEdge(ax.cols, box.x + dx, MAX_COL), c1 - MIN_CHART_COLS + 1);
  if (handle.includes('e')) c1 = Math.max(nearestEdge(ax.cols, box.x + box.w + dx, MAX_COL + 1) - 1, c0 + MIN_CHART_COLS - 1);
  // Heights count hidden rows at their own size (see `anchorBox`): the bottom edge goes `box.h + dy` below the top
  // row, and the top edge moves on screen with the bottom staying where it is, down to 3 rows above it (on screen:
  // where a chart is drawn isn't always beside its first row). A chart held below the one above it keeps its top
  // there until the pointer leaves that place (`nearerRow`).
  if (handle.includes('n')) {
    const at = (n: number): Rect => ({ r0: n, c0, r1: Math.max(a.r1, n + MIN_CHART_ROWS - 1), c1 });
    const bottom = box.y + box.h;
    const fits = (n: number) => top(at(n)) + ax.rows.storedSpan(n, n + MIN_CHART_ROWS - 1) <= bottom;
    let n = nearerRow(ax, a.r0, Math.min(nearestEdge(ax.rows, box.y + dy, MAX_ROW), MAX_ROW - MIN_CHART_ROWS + 1), box.y + dy, top, at);
    if (n > a.r0 && !fits(n)) {
      // The lowest first row that still fits (its own does: a chart is at least 3 rows).
      let lo = a.r0;
      let hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (fits(mid)) lo = mid;
        else hi = mid - 1;
      }
      n = lo;
    }
    r0 = n;
    if (r0 !== a.r0) r1 = Math.max(nearestStoredEdge(ax.rows, r0, bottom - top(at(r0)), MAX_ROW + 1) - 1, r0 + MIN_CHART_ROWS - 1);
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
