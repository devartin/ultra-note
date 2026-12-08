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

export interface Hold {
  /** Render the previous rows again rather than the new range. */
  hold: boolean;
  /** When the current hold began (`null` when not holding), to pass back on the next render. */
  since: number | null;
}

/**
 * Whether a flat table keeps showing `prev` (the index range it rendered last) while its virtualiser asks for `next`
 * (r5-perf-scroll). Only a jump holds — `next` shares no row with `prev`, as a scrollbar drag or Ctrl+End lands —
 * and only while some of `next` is not loaded (`missing`, asked lazily) and for at most `holdMs` from `since`. An
 * ordinary scroll overlaps what is on screen and never holds: its rows come from the prefetch, and a row that is
 * still loading shows its placeholder at once.
 */
export function holdRows(prev: [number, number] | null, next: [number, number], missing: () => boolean, since: number | null, now: number, holdMs = HOLD_MS): Hold {
  const jumped = !!prev && (next[0] > prev[1] || next[1] < prev[0]);
  if (!jumped || !missing()) return { hold: false, since: null };
  const start = since ?? now;
  return now - start < holdMs ? { hold: true, since: start } : { hold: false, since: null };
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
