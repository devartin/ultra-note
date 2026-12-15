import { describe, expect, test } from 'vitest';
import { HOLD_MS, NEED_WINDOW, NO_HOLD, PAGE, REST_MS, SLOT_SPARE, WINDOW, holdRows, pageWindows, planPages, rowSlots, visibleRows, type HoldState } from './windowing';

const none = () => false;

describe('visibleRows (what the virtualiser renders at a scroll position)', () => {
  test('top of a 10,000-row table: the rows in view plus overscan below', () => {
    // 33px rows in an 800px scroller: rows 0..24 are in view (row 24 is cut by the bottom edge).
    expect(visibleRows(0, 800, 33, 10_000, 8)).toEqual([0, 32]);
  });

  test('a jump to the middle widens by overscan on both sides', () => {
    const top = 5_000 * 33 + 10; // row 5000, scrolled 10px into it
    expect(visibleRows(top, 800, 33, 10_000, 8)).toEqual([4_992, 5_032]);
  });

  test('clamped to the table at the end', () => {
    expect(visibleRows(10_000 * 33 - 800, 800, 33, 10_000, 8)).toEqual([9_967, 9_999]);
    expect(visibleRows(99_999_999, 800, 33, 10_000, 8)).toEqual([9_991, 9_999]);
  });

  test('an empty table or unknown row height shows nothing', () => {
    expect(visibleRows(0, 800, 33, 0, 8)).toBeNull();
    expect(visibleRows(0, 800, 0, 100, 8)).toBeNull();
  });

  test('matches the virtualiser exactly at row boundaries', () => {
    // A row whose end touches the bottom edge is the last one shown (end < offset + size keeps counting).
    expect(visibleRows(0, 330, 33, 100, 0)).toEqual([0, 9]);
    expect(visibleRows(33, 330, 33, 100, 0)).toEqual([1, 10]);
    expect(visibleRows(1, 330, 33, 100, 0)).toEqual([0, 10]);
  });
});

describe('planPages (visible pages first, then the neighbours)', () => {
  test('a jump to the middle: the visible pages are the need, the neighbours are prefetched', () => {
    // rows 4992..5032 sit on pages 49 and 50; scrolling down prefetches 48 before and 51, 52 after.
    expect(planPages(4_992, 5_032, 1, 10_000, none)).toEqual({ need: [49, 50], prefetch: [48, 51, 52] });
  });

  test('scrolling up prefetches one page after, not two', () => {
    expect(planPages(4_992, 5_032, -1, 10_000, none)).toEqual({ need: [49, 50], prefetch: [48, 51] });
  });

  test('loaded or in-flight pages are skipped', () => {
    const have = (p: number) => p === 49 || p === 51;
    expect(planPages(4_992, 5_032, 1, 10_000, have)).toEqual({ need: [50], prefetch: [48, 52] });
  });

  test('ordinary wheel scrolling inside loaded pages only prefetches ahead', () => {
    const loaded = new Set([0, 1, 2]);
    expect(planPages(150, 190, 1, 10_000, (p) => loaded.has(p))).toEqual({ need: [], prefetch: [3] });
  });

  test('pages past the end are never asked for', () => {
    expect(planPages(9_960, 9_999, 1, 10_000, none)).toEqual({ need: [99], prefetch: [98] });
    expect(planPages(0, 40, 1, 150, none)).toEqual({ need: [0], prefetch: [1] });
    expect(planPages(0, 0, 1, 0, none)).toEqual({ need: [], prefetch: [] });
  });

  test('before the first response the total is unknown: the first screen and two pages after', () => {
    expect(planPages(0, 60, 1, null, none)).toEqual({ need: [0], prefetch: [1, 2] });
  });
});

describe('pageWindows (batching pages into db_query windows)', () => {
  test('contiguous pages share a window up to the row limit', () => {
    expect(pageWindows([48, 49, 50, 51, 52], WINDOW)).toEqual([
      [4_800, 200],
      [5_000, 200],
      [5_200, 100],
    ]);
  });

  test('the visible pages go in one request', () => {
    expect(pageWindows([49, 50], NEED_WINDOW)).toEqual([[4_900, 200]]);
    expect(pageWindows([0, 1, 2, 3, 4, 5], NEED_WINDOW)).toEqual([
      [0, 500],
      [500, 100],
    ]);
  });

  test('gaps start a new window', () => {
    expect(pageWindows([48, 50, 51], WINDOW)).toEqual([
      [4_800, PAGE],
      [5_000, 200],
    ]);
    expect(pageWindows([], WINDOW)).toEqual([]);
  });
});

describe('holdRows (a jump keeps the last rows until the new ones load)', () => {
  const yes = () => true;
  const no = () => false;
  /** At rest: the rows on screen last changed long ago. */
  const rest: HoldState = { since: null, target: null, movedAt: 0 };
  const holding = (since: number, target: [number, number]): HoldState => ({ since, target, movedAt: 0 });

  test('a jump from rest onto rows that are loading holds, from the first render of the jump', () => {
    expect(holdRows([0, 40], [5_000, 5_040], yes, rest, 1_000)).toEqual({ hold: true, state: holding(1_000, [5_000, 5_040]) });
    expect(holdRows([0, 40], [5_000, 5_040], yes, holding(1_000, [5_000, 5_040]), 1_030)).toEqual({ hold: true, state: holding(1_000, [5_000, 5_040]) });
    expect(holdRows([0, 40], [5_000, 5_040], yes, NO_HOLD, 1_000).hold).toBe(true);
  });

  test('the hold ends when the rows are in, and the new range counts as moved then', () => {
    expect(holdRows([0, 40], [5_000, 5_040], no, holding(1_000, [5_000, 5_040]), 1_020)).toEqual({ hold: false, state: { since: null, target: null, movedAt: 1_020 } });
  });

  test('a slow load shows placeholders after HOLD_MS', () => {
    expect(holdRows([0, 40], [5_000, 5_040], yes, holding(1_000, [5_000, 5_040]), 1_000 + HOLD_MS - 1).hold).toBe(true);
    expect(holdRows([0, 40], [5_000, 5_040], yes, holding(1_000, [5_000, 5_040]), 1_000 + HOLD_MS)).toEqual({ hold: false, state: { since: null, target: null, movedAt: 1_000 + HOLD_MS } });
  });

  test('a range that moves on during the hold (the thumb is still being dragged) ends it at once', () => {
    expect(holdRows([0, 40], [5_300, 5_340], yes, holding(1_000, [5_000, 5_040]), 1_016)).toEqual({ hold: false, state: { since: null, target: null, movedAt: 1_016 } });
  });

  test('a jump straight after the rows on screen changed does not hold; one after REST_MS of rest does', () => {
    const moved: HoldState = { since: null, target: null, movedAt: 1_000 };
    expect(holdRows([5_300, 5_340], [5_600, 5_640], yes, moved, 1_000 + REST_MS - 1)).toEqual({ hold: false, state: { since: null, target: null, movedAt: 1_000 + REST_MS - 1 } });
    expect(holdRows([5_300, 5_340], [5_600, 5_640], yes, moved, 1_000 + REST_MS).hold).toBe(true);
  });

  test('a fast scrollbar drag (a jump every frame) holds at most its first frame, and never leaves the body empty after it', () => {
    let state: HoldState = rest;
    let shown: [number, number] = [0, 40];
    const held: number[] = [];
    for (let f = 0; f < 60; f++) {
      const now = 10_000 + f * 16;
      const next: [number, number] = [(f + 1) * 150, (f + 1) * 150 + 40];
      const h = holdRows(shown, next, yes, state, now);
      state = h.state;
      if (h.hold) held.push(f);
      else shown = next;
    }
    expect(held).toEqual([0]);
  });

  test('jumps made from rest one after another each hold (a click on the track, then another)', () => {
    let state: HoldState = rest;
    let shown: [number, number] = [0, 40];
    for (const [i, next] of ([[5_000, 5_040], [2_500, 2_540], [7_500, 7_540]] as [number, number][]).entries()) {
      const t = 10_000 + i * 600;
      const a = holdRows(shown, next, yes, state, t);
      expect(a.hold).toBe(true);
      // The rows land 30 ms later.
      const b = holdRows(shown, next, no, a.state, t + 30);
      expect(b.hold).toBe(false);
      state = b.state;
      shown = next;
    }
  });

  test('a scroll that overlaps the rows on screen never holds, loaded or not', () => {
    const asked: string[] = [];
    const missing = () => (asked.push('asked'), true);
    expect(holdRows([0, 40], [3, 43], missing, rest, 1_000)).toEqual({ hold: false, state: { since: null, target: null, movedAt: 1_000 } });
    expect(holdRows([100, 140], [60, 100], missing, rest, 1_000).hold).toBe(false);
    expect(asked).toEqual([]);
  });

  test('a render of the same range keeps the state as it was', () => {
    const s: HoldState = { since: null, target: null, movedAt: 500 };
    expect(holdRows([0, 40], [0, 40], yes, s, 1_000).state).toBe(s);
  });

  test('upward jumps hold too; the first render (nothing shown yet) never does', () => {
    expect(holdRows([5_000, 5_040], [10, 50], yes, rest, 5_000).hold).toBe(true);
    expect(holdRows(null, [0, 40], yes, NO_HOLD, 0).hold).toBe(false);
  });
});

describe('rowSlots (pooled row keys)', () => {
  test('grows to the rows rendered plus spare, and never shrinks', () => {
    expect(rowSlots(0, 41)).toBe(41 + SLOT_SPARE);
    expect(rowSlots(47, 40)).toBe(47);
    expect(rowSlots(47, 47)).toBe(47);
    expect(rowSlots(47, 52)).toBe(52 + SLOT_SPARE);
  });

  test('consecutive rows never share a slot, and a jump reuses all but the spare slots', () => {
    const slots = rowSlots(0, 41);
    const keys = (a: number, n: number) => Array.from({ length: n }, (_, i) => (a + i) % slots);
    for (const start of [0, 5, 4_999, 9_960]) expect(new Set(keys(start, 41)).size).toBe(41);
    for (const [a, b] of [[0, 5_000], [123, 7_777], [9_959, 0]]) {
      const before = new Set(keys(a, 41));
      const reused = keys(b, 41).filter((k) => before.has(k)).length;
      expect(reused).toBeGreaterThanOrEqual(41 - SLOT_SPARE);
    }
  });
});
