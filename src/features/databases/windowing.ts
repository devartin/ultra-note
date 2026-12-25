/**
 * Row windowing for flat database views (§13.2), kept pure so it can be tested: which rows a scroll position shows,
 * which 100-row pages a view asks the backend for, and how those pages are batched into `db_query` windows.
 *
 * The rows on screen are asked for first, in one request, so they arrive in one commit; the neighbouring pages (one
 * before, one after, two after when scrolling down) follow once they are in. Fetching everything at once made a
 * jump through a 10,000-row table wait for three windows and render three times before its rows were complete
 * (r5-perf-scroll).
 */

export const PAGE = 100;
/** Prefetch windows: contiguous neighbour pages are batched up to this many rows. */
export const WINDOW = 200;
/** The visible rows' window may be larger (tall windows, small rows); `db_query` takes at most 500 rows. */
export const NEED_WINDOW = 500;

/**
 * The rows a fixed-height list shows at `scrollTop` in a `viewport`-tall scroller, widened by `overscan` rows either
 * side and clamped to `[0, count)` — the range `@tanstack/react-virtual` renders for the same inputs. `null` when the
 * list is empty.
 */
export function visibleRows(scrollTop: number, viewport: number, rowH: number, count: number, overscan: number): [number, number] | null {
  if (count <= 0 || !(rowH > 0)) return null;
  const top = Math.max(0, scrollTop);
  const a = Math.min(count - 1, Math.floor(top / rowH));
  const b = Math.min(count - 1, Math.max(a, Math.ceil((top + Math.max(0, viewport)) / rowH) - 1));
  return [Math.max(0, a - overscan), Math.min(count - 1, b + overscan)];
}

export interface PagePlan {
  /** Pages holding rows `start..end` that are not loaded yet. */
  need: number[];
  /** Neighbouring pages not loaded yet: one before, one after (two after when scrolling down). */
  prefetch: number[];
}

/**
 * The pages to fetch for rows `start..end`. `total` bounds the pages when it is known (`null` before the first
 * response); `have` says a page is loaded or already in flight.
 */
export function planPages(start: number, end: number, dir: 1 | -1, total: number | null, have: (page: number) => boolean): PagePlan {
  const lo = Math.max(0, Math.floor(start / PAGE));
  const hi = Math.max(lo, Math.floor(end / PAGE));
  const first = Math.max(0, Math.floor((start - PAGE) / PAGE));
  const last = Math.floor((end + PAGE) / PAGE) + (dir > 0 ? 1 : 0);
  const need: number[] = [];
  const prefetch: number[] = [];
  for (let p = first; p <= last; p++) {
    if (total !== null && p * PAGE >= total) break;
    if (have(p)) continue;
    (p >= lo && p <= hi ? need : prefetch).push(p);
  }
  return { need, prefetch };
}

/** Ascending pages batched into contiguous windows of at most `maxRows` rows, as `[offset, limit]` pairs. */
export function pageWindows(pages: number[], maxRows: number): [number, number][] {
  const per = Math.max(1, Math.floor(maxRows / PAGE));
  const out: [number, number][] = [];
  let a = -1;
  let b = -1;
  for (const p of pages) {
    if (a >= 0 && p === b + 1 && b - a + 1 < per) {
      b = p;
      continue;
    }
    if (a >= 0) out.push([a * PAGE, (b - a + 1) * PAGE]);
    a = b = p;
  }
  if (a >= 0) out.push([a * PAGE, (b - a + 1) * PAGE]);
  return out;
}

/**
 * How long a jump to rows that are still loading keeps the table's last rows (now out of view) instead of mounting
 * placeholders. A placeholder frame cost as much to paint as the real rows, and the request for the rows only left
 * after it (the isolation IPC hop waits for the frame): holding skips that frame, so the rows arrive sooner and paint
 * once. Past this, placeholders show as before (a slow query, a busy disk).
 */
export const HOLD_MS = 100;
/**
 * How long the rows on screen must have stayed put before a jump may hold. A scrollbar thumb dragged fast jumps on
 * every frame: holding each of those kept rows that were already out of view for up to HOLD_MS at a time, so the body
 * showed nothing, flickering between empty and full, until the drag slowed (review of r5-perf-scroll). A jump made
 * from rest (a click on the track, Ctrl+End, a link to a row) still holds.
 */
export const REST_MS = 250;

/** A flat table's hold between renders (see `holdRows`). */
export interface HoldState {
  /** When the current hold began; `null` when not holding. */
  since: number | null;
  /** The range the current hold waits for. */
  target: [number, number] | null;
  /** When the range on screen last changed. */
  movedAt: number;
}

/** Not holding, and at rest since forever. */
export const NO_HOLD: HoldState = { since: null, target: null, movedAt: -Infinity };

export interface Hold {
  /** Render the previous rows again rather than the new range. */
  hold: boolean;
  /** The state to pass back on the next render. */
  state: HoldState;
}

const sameRange = (a: [number, number] | null, b: [number, number] | null) => !!a && !!b && a[0] === b[0] && a[1] === b[1];

/**
 * Whether a flat table keeps showing `prev` (the index range it rendered last) while its virtualiser asks for `next`
 * (r5-perf-scroll). Only a jump from rest holds: `next` shares no row with `prev` (a click on the scrollbar track,
 * Ctrl+End) and the rows on screen had not changed for `restMs`. The hold lasts while some of `next` is not loaded
 * (`missing`, asked lazily), for at most `holdMs`, and only while the scroll stays where it landed: a range that moves
 * on during the hold (a thumb drag) ends it at once and shows the new range, its loading rows as placeholders, and
 * the jumps that follow straight after do not hold. An ordinary scroll overlaps what is on screen and never holds: its
 * rows come from the prefetch, and a row that is still loading shows its placeholder at once.
 */
export function holdRows(
  prev: [number, number] | null,
  next: [number, number],
  missing: () => boolean,
  state: HoldState,
  now: number,
  holdMs = HOLD_MS,
  restMs = REST_MS,
): Hold {
  if (state.since !== null) {
    if (sameRange(state.target, next) && now - state.since < holdMs && missing()) return { hold: true, state };
    // The rows landed, the wait ran out, or the scroll moved on: the new range shows from now.
    return { hold: false, state: { since: null, target: null, movedAt: now } };
  }
  const jumped = !!prev && (next[0] > prev[1] || next[1] < prev[0]);
  if (jumped && now - state.movedAt >= restMs && missing()) return { hold: true, state: { since: now, target: next, movedAt: state.movedAt } };
  return { hold: false, state: sameRange(prev, next) ? state : { since: null, target: null, movedAt: now } };
}

/** Spare row slots beyond the most rows a table has rendered at once (see `rowSlots`). */
export const SLOT_SPARE = 6;

/**
 * The size of a flat table's pool of row elements: it only grows, to the most rows rendered at once plus
 * `SLOT_SPARE`. Rows are keyed by `index % slots`, so consecutive rows never share a key, a jump reuses at least
 * `rendered - SLOT_SPARE` of the row elements already in the DOM (new text in place of a fresh subtree), and an
 * ordinary scroll still mounts the row coming into view and drops the one leaving (r5-perf-scroll).
 */
export function rowSlots(current: number, rendered: number): number {
  return rendered > current ? rendered + SLOT_SPARE : current;
}

// ───────────────────────────────────────────────────────────────────────────── the sparse index (index → row id)

/**
 * The index of a flat view holds only the windows in memory, so its keys have gaps. These two keep every key at its
 * real position; packing the keys (`0, 1, 2, …`) moved rows by as many places as there were rows not loaded.
 */

/** Row ids after `gone` are deleted: every later key moves up by the number of deleted keys before it. */
export function removeFromIndex<T extends string>(index: ReadonlyMap<number, T>, gone: ReadonlySet<string>): Map<number, T> {
  const out = new Map<number, T>();
  let removed = 0;
  for (const k of [...index.keys()].sort((a, b) => a - b)) {
    const id = index.get(k)!;
    if (gone.has(id)) removed++;
    else out.set(k - removed, id);
  }
  return out;
}

/**
 * Moves the row at `from` to be at `to` (its index afterwards), with the rows it lands between. `null` when there is
 * nothing to do or neither neighbour is loaded, so there is no telling where it would go.
 */
export function moveInIndex<T extends string>(index: ReadonlyMap<number, T>, from: number, to: number): { index: Map<number, T>; beforeId?: T; afterId?: T } | null {
  const id = index.get(from);
  if (id === undefined || from === to || to < 0) return null;
  const down = to > from;
  const beforeId = index.get(down ? to + 1 : to);
  const afterId = index.get(down ? to : to - 1);
  if (beforeId === undefined && afterId === undefined) return null;
  const next = new Map(index);
  const put = (k: number, v: T | undefined) => (v === undefined ? next.delete(k) : next.set(k, v));
  if (down) for (let k = from + 1; k <= to; k++) put(k - 1, index.get(k));
  else for (let k = from - 1; k >= to; k--) put(k + 1, index.get(k));
  next.set(to, id);
  return { index: next, beforeId, afterId };
}
