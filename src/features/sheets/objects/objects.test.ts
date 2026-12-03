/** Chart geometry, chart data shaping and hidden rows on the grid axis (objects layer, pure parts). */
import { describe, expect, it } from 'vitest';
import type { Rect, SheetChart, SheetChartData } from '@/backend/types';
import { Axis } from '../axis';
import { categoryLabel, chartRows, chartSummary, dataSummary, emptyReason, hasPoints, pieLayout, pieSlices, scatterPoints, snapZero, truncatedNote, valueFormat } from './chartModel';
import { anchorBox, chartFit, isDrawn, MIN_DRAWN, movedAnchor, nearestEdge, nudged, nudgedAnchor, paneOf, pointerContent, resizedAnchor, sameRect, type Axes, type Box, type Nudge } from './geometry';
import { valueAxisFits } from './ChartBody';
import { chartSlot } from './objectActions';

const axes = () => ({ rows: new Axis(20, 1000), cols: new Axis(100, 100) });

describe('chart geometry', () => {
  it('boxes an anchor in content pixels and snaps to the nearest edge', () => {
    const ax = axes();
    ax.cols.set(1, 160);
    expect(anchorBox({ r0: 2, c0: 1, r1: 4, c1: 2 }, ax)).toEqual({ x: 100, y: 40, w: 260, h: 60 });
    expect(nearestEdge(ax.cols, 140, 99)).toBe(1);
    expect(nearestEdge(ax.cols, 190, 99)).toBe(2);
    expect(nearestEdge(ax.cols, -5, 99)).toBe(0);
  });

  it('moves keeping the size, resizes keeping a minimum and nudges by a cell', () => {
    const ax = axes();
    const a = { r0: 2, c0: 2, r1: 9, c1: 5 };
    expect(movedAnchor(a, 140, -25, ax)).toEqual({ r0: 1, c0: 3, r1: 8, c1: 6 });
    expect(movedAnchor(a, -1000, -1000, ax)).toEqual({ r0: 0, c0: 0, r1: 7, c1: 3 });
    expect(resizedAnchor(a, 'se', 100, 40, ax)).toEqual({ r0: 2, c0: 2, r1: 11, c1: 6 });
    // Never smaller than 2 × 3 cells.
    expect(resizedAnchor(a, 'nw', 2000, 2000, ax)).toEqual({ r0: 7, c0: 4, r1: 9, c1: 5 });
    expect(nudgedAnchor(a, 'ArrowRight', false, ax)).toEqual({ r0: 2, c0: 3, r1: 9, c1: 6 });
    expect(nudgedAnchor(a, 'ArrowUp', true, ax)).toEqual({ r0: 2, c0: 2, r1: 8, c1: 5 });
    expect(nudgedAnchor({ r0: 0, c0: 0, r1: 2, c1: 1 }, 'ArrowLeft', false, ax)).toEqual({ r0: 0, c0: 0, r1: 2, c1: 1 });
    // Shift+↑ never below 3 rows.
    expect(nudgedAnchor({ r0: 4, c0: 0, r1: 6, c1: 1 }, 'ArrowUp', true, ax)).toEqual({ r0: 4, c0: 0, r1: 6, c1: 1 });
    expect(sameRect(a, { ...a })).toBe(true);
  });

  it('puts a chart in the pane of its top-left cell', () => {
    expect(paneOf(0, 0, 2, 1)).toBe('corner');
    expect(paneOf(0, 3, 2, 1)).toBe('top');
    expect(paneOf(5, 0, 2, 1)).toBe('left');
    expect(paneOf(5, 3, 2, 1)).toBe('main');
  });

  it('drops a dragged chart where the pointer is: frozen cells over the frozen part, scrolled cells elsewhere', () => {
    // 2 frozen rows (40 px), scrolled down 400 px, the box held 10 px below its top.
    expect(pointerContent(30, 40, 400, 10)).toBe(20);
    expect(pointerContent(100, 40, 400, 10)).toBe(490);
    // Over the scrolling part, never under the frozen rows.
    expect(pointerContent(45, 40, 0, 30)).toBe(40);
    // Nothing frozen: plain scrolled content.
    expect(pointerContent(100, 0, 400, 10)).toBe(490);
  });
});

/** Rows 24 px, columns 100 px; `hide` hides those rows (as a filter does). */
const sheet = (hide: [number, number][] = []): Axes => {
  const ax = { rows: new Axis(24, 12_000), cols: new Axis(100, 50) };
  ax.rows.setHidden(hide);
  return ax;
};
/** Every other row hidden from `from` to `to` (a filter hiding North and South beside a table). */
const everyOther = (from: number, to: number): [number, number][] => {
  const runs: [number, number][] = [];
  for (let r = from; r <= to; r += 2) runs.push([r, r]);
  return runs;
};
const overlap = (p: Box, q: Box) => Math.min(p.x + p.w, q.x + q.w) > Math.max(p.x, q.x) && Math.min(p.y + p.h, q.y + q.h) > Math.max(p.y, q.y);
const meets = (p: Rect, q: Rect) => p.r0 <= q.r1 && q.r0 <= p.r1 && p.c0 <= q.c1 && q.c0 <= p.c1;

describe('charts move and size with cells (fix round 2B)', () => {
  it('a filter shrinks a chart over the rows it hides; one too short to read, or wholly hidden, is not drawn', () => {
    const a = { r0: 1, c0: 3, r1: 12, c1: 7 };
    expect(anchorBox(a, sheet())).toEqual({ x: 300, y: 24, w: 500, h: 288 });
    // Half its rows hidden: half as tall, still drawn.
    const half = anchorBox(a, sheet(everyOther(2, 12)));
    expect(half).toEqual({ x: 300, y: 24, w: 500, h: 144 });
    expect(isDrawn(half)).toBe(true);
    // Its first rows hidden: it starts at the first that shows.
    expect(anchorBox(a, sheet([[1, 4]]))).toEqual({ x: 300, y: 24, w: 500, h: 192 });
    // One row left (24 px): too short to read, not drawn; every row hidden: not drawn.
    expect(isDrawn(anchorBox(a, sheet([[2, 12]])))).toBe(false);
    expect(isDrawn(anchorBox(a, sheet([[1, 12]])))).toBe(false);
    expect(anchorBox(a, sheet([[1, 12]])).h).toBe(0);
    // Two rows (48 px) are enough.
    expect(isDrawn(anchorBox(a, sheet([[3, 12]])))).toBe(true);
    expect(MIN_DRAWN).toBe(48);
  });

  it('a chart a filter shrank leaves out what it has no room for, down to the smallest drawn box', () => {
    // 48-99 px: the shape alone; 100-139 px: title and category labels; 140 px and taller: everything.
    expect([MIN_DRAWN, 72, 96, 99].map(chartFit)).toEqual(['tiny', 'tiny', 'tiny', 'tiny']);
    expect([100, 120, 139.5].map(chartFit)).toEqual(['compact', 'compact', 'compact']);
    expect([140, 240, 480].map(chartFit)).toEqual(['full', 'full', 'full']);
  });

  it('draws a value axis only where its labels have room', () => {
    // The kit keeps 8 px over the plot and 24 px under it for the category labels; 11 px labels need 14 px apart.
    const five = [100, 120, 140, 160, 180];
    expect(valueAxisFits(100, five)).toBe(true); // 68 px for 4 gaps: 17 px each
    expect(valueAxisFits(78, five)).toBe(false); // a 144 px box under a title and a legend: 11.5 px each
    expect(valueAxisFits(78, [0, 100, 200])).toBe(true);
    expect(valueAxisFits(16, [5])).toBe(true);
  });

  it('charts whose cells do not meet never meet on screen, whatever the filter hides', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 200; round++) {
      const hide: [number, number][] = [];
      for (let k = rnd(12); k > 0; k--) {
        const r = rnd(120);
        hide.push([r, r + rnd(8)]);
      }
      const ax = sheet(hide);
      const charts: Rect[] = [];
      for (let k = 0; k < 6; k++) {
        const r0 = rnd(100);
        const c0 = rnd(10);
        const a = { r0, c0, r1: r0 + 2 + rnd(14), c1: c0 + 1 + rnd(4) };
        if (!charts.some((c) => meets(c, a))) charts.push(a);
      }
      for (let i = 0; i < charts.length; i++)
        for (let j = i + 1; j < charts.length; j++) {
          const p = anchorBox(charts[i], ax);
          const q = anchorBox(charts[j], ax);
          if (isDrawn(p) && isDrawn(q)) expect(overlap(p, q), `${JSON.stringify([charts[i], charts[j], hide])}`).toBe(false);
        }
    }
  });

  it('Insert chart beside a filtered table spans rows that show: full size now, taller when the filter shows the rest', () => {
    const ax = sheet();
    const slot = (rect: Rect, top = 0, charts: SheetChart[] = []) => chartSlot({ ...ax, charts, frozen: { rows: 0, cols: 0 }, visible: () => ({ r0: top, c0: 0, r1: top + 30, c1: 12 }) }, rect);
    const table = { r0: 0, c0: 0, r1: 10_000, c1: 1 };
    const plain = slot(table);
    expect(plain).toEqual({ r0: 1, c0: 3, r1: 12, c1: 7 });
    expect(anchorBox(plain, ax)).toEqual({ x: 300, y: 24, w: 500, h: 288 });
    // The filter hides every other row (and a run of 500): the slot spans the rows that show, 288 px tall on screen.
    const runs = everyOther(2, 5998);
    runs.push([6001, 6500]);
    ax.rows.setHidden(runs);
    const filtered = slot(table);
    expect(filtered.r0).toBe(1);
    expect(anchorBox(filtered, ax)).toEqual({ x: 300, y: 24, w: 500, h: 288 });
    expect(ax.rows.isHidden(filtered.r1)).toBe(false);
    // A second chart goes under it, a row that shows between them, also 288 px.
    const under = slot(table, 0, [{ id: 'a', anchor: filtered, spec: {} as SheetChart['spec'] }]);
    expect(meets(under, filtered)).toBe(false);
    expect(anchorBox(under, ax).y).toBe(anchorBox(filtered, ax).y + 288 + 24);
    expect(anchorBox(under, ax).h).toBe(288);
    // Scrolled deep into the table: level with the rows on screen, over the hidden run, 288 px tall.
    const top = ax.rows.indexAt(ax.rows.offset(5990));
    const deep = slot(table, top);
    expect(deep.r0).toBe(top);
    expect(anchorBox(deep, ax).h).toBe(288);
    // The filter off: the chart covers its rows, hidden ones too (as in Excel).
    ax.rows.setHidden([]);
    expect(anchorBox(filtered, ax).h).toBe((filtered.r1 - filtered.r0 + 1) * 24);
    expect(anchorBox(filtered, ax).h).toBeGreaterThan(288);
  });

  it('arrows move a chart by a row that shows (every press 24 px on screen), Shift+arrows size it so; nothing else moves', () => {
    // The review's three charts beside a filtered table: A, B and C in D:H, every other row hidden.
    const ax = sheet(everyOther(1, 80));
    const A = { r0: 22, c0: 3, r1: 33, c1: 7 };
    const B = { r0: 34, c0: 3, r1: 45, c1: 7 };
    const C = { r0: 46, c0: 3, r1: 57, c1: 7 };
    const boxes = [A, B, C].map((a) => anchorBox(a, ax));
    expect(boxes.map((b) => b.h)).toEqual([144, 144, 144]);
    expect(boxes[1].y).toBe(boxes[0].y + 144);
    expect(boxes[2].y).toBe(boxes[1].y + 144);
    // ↓ on B: 24 px down, the same height; it now reaches over C (as the user placed it), which stays put.
    let b = B;
    for (let i = 1; i <= 3; i++) {
      const next = nudgedAnchor(b, 'ArrowDown', false, ax);
      expect(anchorBox(next, ax)).toEqual({ ...boxes[1], y: boxes[1].y + 24 * i });
      expect(ax.rows.isHidden(next.r0)).toBe(false);
      b = next;
    }
    expect(anchorBox(C, ax)).toEqual(boxes[2]);
    // ↑ back, press by press.
    for (let i = 2; i >= 0; i--) {
      b = nudgedAnchor(b, 'ArrowUp', false, ax);
      expect(anchorBox(b, ax).y).toBe(boxes[1].y + 24 * i);
    }
    // Shift+↓ grows it by a row that shows, Shift+↑ shrinks it; never below 3 rows that show.
    expect(anchorBox(nudgedAnchor(B, 'ArrowDown', true, ax), ax).h).toBe(168);
    expect(anchorBox(nudgedAnchor(B, 'ArrowUp', true, ax), ax).h).toBe(120);
    const small = { r0: 34, c0: 3, r1: 38, c1: 7 }; // 34, 36, 38 show
    expect(nudgedAnchor(small, 'ArrowUp', true, ax)).toEqual(small);
    // Shift+↓ then Shift+↑ gives back the same cells, hidden rows at its end included (the desktop run's case).
    const tail = { r0: 14, c0: 3, r1: 25, c1: 7 }; // 25 is hidden
    const grown = nudgedAnchor(tail, 'ArrowDown', true, ax);
    expect(anchorBox(grown, ax).h).toBe(anchorBox(tail, ax).h + 24);
    expect(nudgedAnchor(grown, 'ArrowUp', true, ax)).toEqual(tail);
    // At the top of the sheet ↑ does nothing.
    expect(nudgedAnchor({ r0: 0, c0: 3, r1: 11, c1: 7 }, 'ArrowUp', false, ax)).toEqual({ r0: 0, c0: 3, r1: 11, c1: 7 });
  });

  it('drags move by rows that show and keep the rows when sideways; handles count rows that show', () => {
    const ax = sheet(everyOther(1, 80));
    const B = { r0: 34, c0: 3, r1: 45, c1: 7 };
    const box = anchorBox(B, ax);
    // Down 30 px is a row (24 px), 100 px four; up the same; the size never changes.
    for (const [dy, rows] of [[30, 1], [100, 4], [-30, -1], [-100, -4], [5, 0], [-11, 0]] as const) {
      const to = anchorBox(movedAnchor(B, 0, dy, ax), ax);
      expect(to.y, `drag ${dy}`).toBe(box.y + 24 * rows);
      expect(to.h, `drag ${dy}`).toBe(box.h);
    }
    // Sideways: its rows stay exactly (hidden ones under it too).
    expect(movedAnchor(B, 200, 4, ax)).toEqual({ r0: 34, c0: 5, r1: 45, c1: 9 });
    const leadHidden = { r0: 33, c0: 3, r1: 45, c1: 7 };
    expect(movedAnchor(leadHidden, 100, 0, ax)).toEqual({ ...leadHidden, c0: 4, c1: 8 });
    // The bottom handle 48 px down: two rows that show more; the top stays.
    const tall = resizedAnchor(B, 's', 0, 48, ax);
    expect(tall.r0).toBe(B.r0);
    expect(anchorBox(tall, ax)).toEqual({ ...box, h: box.h + 48 });
    // The top handle 24 px up: a row more on top; the bottom stays.
    const up = resizedAnchor(B, 'n', 0, -24, ax);
    expect(anchorBox(up, ax)).toEqual({ ...box, y: box.y - 24, h: box.h + 24 });
    expect(up.r1).toBe(B.r1);
    // Pulled far in, it keeps 3 rows that show (72 px).
    expect(anchorBox(resizedAnchor(B, 'n', 0, 1000, ax), ax).h).toBe(72);
    expect(anchorBox(resizedAnchor(B, 's', 0, -1000, ax), ax).h).toBe(72);
    expect(resizedAnchor(B, 'w', 1000, 0, ax)).toEqual({ ...B, c0: 6 });
    // A handle let go where it was changes nothing.
    expect(resizedAnchor(B, 'se', 3, 4, ax)).toEqual(B);
  });

  it('a move keeps the cells’ count, however many rows the filter hides there; a resize stays within 2,000 rows', () => {
    // Rows 0-100 show, then one row in 500.
    const hide: [number, number][] = [];
    for (let r = 101; r < 11_000; r += 500) hide.push([r, r + 498]);
    const ax = sheet(hide);
    const a = { r0: 70, c0: 0, r1: 89, c1: 4 };
    const moved = movedAnchor(a, 0, 24 * 25, ax);
    expect(moved).toEqual({ r0: 95, c0: 0, r1: 114, c1: 4 });
    // Dragged past the sheet's last row it ends there, its size kept.
    const end = movedAnchor(a, 0, 24 * 5_000, ax);
    expect(end.r1 - end.r0).toBe(a.r1 - a.r0);
    expect(end.r1).toBeLessThanOrEqual(1_048_575);
    const grown = nudgedAnchor({ r0: 90, c0: 0, r1: 1600, c1: 4 }, 'ArrowDown', true, ax);
    expect(grown).toEqual({ r0: 90, c0: 0, r1: 1600, c1: 4 });
  });
});

/** The desktop review's layout (fix round 2B r2): an 80-row table whose filter shows two rows in four (rows 2, 3, 6,
 *  7, …; the heading row 0 shows), and three charts in D:H that were placed with the filter off. */
const review = () => {
  const hide: [number, number][] = [];
  for (let r = 1; r <= 80; r++) if (r % 4 === 0 || r % 4 === 1) hide.push([r, r]);
  return sheet(hide);
};
const A = { r0: 1, c0: 3, r1: 12, c1: 7 }; // row 1 hidden above, row 12 below
const B = { r0: 14, c0: 3, r1: 25, c1: 7 }; // 24, 25 hidden below
const C = { r0: 28, c0: 3, r1: 39, c1: 7 }; // 28, 29 hidden above
/** Presses `keys` as one run from `a` (as the chart's keyboard does), giving the cells after each. */
const presses = (a: Rect, keys: ('ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight')[], ax: Axes, resize = false): Rect[] => {
  let run: Nudge = { from: a, rows: 0, cols: 0, resize };
  let at = a;
  return keys.map((k) => {
    const next = nudged(run, k, ax);
    if (next) {
      run = next.nudge;
      at = next.anchor;
    }
    return at;
  });
};
const rowsOf = (a: Rect) => a.r1 - a.r0 + 1;

describe('chart moves keep the chart’s cells (fix round 2B r2)', () => {
  it('↓ then ↑ gives back the same cells, hidden ones at the edges included; every press is a row on screen', () => {
    const ax = review();
    for (const a of [A, B, C]) {
      const box = anchorBox(a, ax);
      expect(box.h).toBe(144);
      const [down, back] = presses(a, ['ArrowDown', 'ArrowUp'], ax);
      expect(anchorBox(down, ax), JSON.stringify(down)).toEqual({ ...box, y: box.y + 24 });
      expect(rowsOf(down)).toBe(rowsOf(a));
      expect(back).toEqual(a);
      // Six down, six up: each a row on screen, back on the same cells.
      const run = presses(a, [...Array(6).fill('ArrowDown'), ...Array(6).fill('ArrowUp')], ax);
      run.slice(0, 6).forEach((r, i) => expect(anchorBox(r, ax).y).toBe(box.y + 24 * (i + 1)));
      run.slice(6).forEach((r, i) => expect(anchorBox(r, ax).y).toBe(box.y + 24 * (5 - i)));
      expect(run.every((r) => rowsOf(r) === rowsOf(a))).toBe(true);
      expect(run[11]).toEqual(a);
      // Sideways and back, and Shift+↓ then Shift+↑: the same cells.
      expect(presses(a, ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'], ax)[3]).toEqual(a);
      expect(presses(a, ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp'], ax, true)[3]).toEqual(a);
    }
    // The review's runs: A 1-12 → 3-14, B 14-25 → 15-26, C 28-39 → 31-42 (12 rows each), and back.
    expect(presses(A, ['ArrowDown'], ax)[0]).toEqual({ ...A, r0: 3, r1: 14 });
    expect(presses(B, ['ArrowDown'], ax)[0]).toEqual({ ...B, r0: 15, r1: 26 });
    expect(presses(C, ['ArrowDown'], ax)[0]).toEqual({ ...C, r0: 31, r1: 42 });
  });

  it('with the filter off a moved chart is as big as before', () => {
    const ax = review();
    const down = presses(B, ['ArrowDown'], ax)[0];
    const dragged = movedAnchor(B, 0, 60, ax);
    ax.rows.setHidden([]);
    for (const m of [down, dragged]) expect(anchorBox(m, ax).h).toBe(anchorBox(B, ax).h);
  });

  it('drags slide the cells together: 12, 30 and 60 px move 0, 1 and 2 rows on screen; the count of cells stays', () => {
    const ax = review();
    const box = anchorBox(B, ax);
    for (const [dy, shown] of [[12, 0], [30, 1], [60, 2], [-30, -1], [300, 12]] as const) {
      const m = movedAnchor(B, 0, dy, ax);
      expect(anchorBox(m, ax).y, `drag ${dy}`).toBe(box.y + 24 * shown);
      expect(rowsOf(m), `drag ${dy}`).toBe(12);
      expect(anchorBox(m, ax).h, `drag ${dy}`).toBe(144);
    }
    expect(movedAnchor(B, 0, 60, ax)).toEqual({ ...B, r0: 18, r1: 29 });
    // Back where it started: the same cells.
    expect(movedAnchor(B, 0, 0, ax)).toEqual(B);
  });

  it('any filter, any chart: a run of presses there and back gives the same cells; every move keeps the count', () => {
    let seed = 11;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const keys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
    const back = { ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp', ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' } as const;
    let checked = 0;
    for (let round = 0; round < 300; round++) {
      const hide: [number, number][] = [];
      for (let k = rnd(14); k > 0; k--) {
        const r = 1 + rnd(120);
        hide.push([r, r + rnd(4)]);
      }
      const ax = sheet(hide);
      const r0 = 4 + rnd(80);
      const c0 = 1 + rnd(20);
      const a = { r0, c0, r1: r0 + 2 + rnd(14), c1: c0 + 1 + rnd(5) };
      if (!isDrawn(anchorBox(a, ax))) continue;
      const there = Array.from({ length: 1 + rnd(5) }, () => keys[rnd(4)]);
      const run = presses(a, [...there, ...[...there].reverse().map((k) => back[k])], ax);
      const ctx = JSON.stringify({ a, hide, there });
      // Unless a press found nowhere to go (the sheet's edge), the run ends on the cells it started on.
      if (run.every((r, i) => !sameRect(r, i ? run[i - 1] : a))) {
        expect(run[run.length - 1], ctx).toEqual(a);
        checked++;
      }
      for (const r of run) {
        expect(rowsOf(r), ctx).toBe(rowsOf(a));
        expect(isDrawn(anchorBox(r, ax)), ctx).toBe(true);
      }
      const dragged = movedAnchor(a, rnd(400) - 200, rnd(400) - 200, ax);
      expect(rowsOf(dragged), ctx).toBe(rowsOf(a));
      expect(dragged.c1 - dragged.c0, ctx).toBe(a.c1 - a.c0);
    }
    expect(checked).toBeGreaterThan(200);
  });

  it('a press that would leave a chart too short to draw goes on to where it is drawn, and back', () => {
    const ax = review();
    const small = { r0: 2, c0: 3, r1: 4, c1: 7 }; // rows 2 and 3 show: 48 px
    const [down, back] = presses(small, ['ArrowDown', 'ArrowUp'], ax);
    // 3-5 would show one row (24 px): it goes on to 6-8 (rows 6 and 7).
    expect(down).toEqual({ ...small, r0: 6, r1: 8 });
    expect(isDrawn(anchorBox(down, ax))).toBe(true);
    expect(back).toEqual(small);
    // Shift+↑ that would make it too short does nothing.
    expect(nudgedAnchor({ r0: 2, c0: 3, r1: 6, c1: 7 }, 'ArrowUp', true, ax)).toEqual({ r0: 2, c0: 3, r1: 6, c1: 7 });
  });
});

describe('hidden rows on the axis', () => {
  it('take no space, keep their size and are skipped by moves', () => {
    const rows = new Axis(20, 100);
    rows.set(3, 40);
    const rev = rows.rev;
    expect(rows.setHidden([[2, 4]])).toBe(true);
    expect(rows.rev).toBeGreaterThan(rev);
    expect(rows.setHidden([[2, 4]])).toBe(false);
    expect(rows.size(3)).toBe(0);
    expect(rows.offset(5)).toBe(40);
    expect(rows.indexAt(45)).toBe(5);
    expect(rows.hiddenCount).toBe(3);
    expect(rows.nextShown(2, 1, 99)).toBe(5);
    expect(rows.nextShown(4, -1, 99)).toBe(1);
    rows.setHidden([[97, 99]]);
    expect(rows.nextShown(98, 1, 99)).toBe(96);
    rows.setHidden([]);
    expect(rows.offset(5)).toBe(120);
  });
});

const data = (over: Partial<SheetChartData> = {}): SheetChartData => ({
  categories: ['Jan', 'Feb', 'Mar'],
  series: [
    { name: 'Sales', values: [10, null, 15] },
    { name: 'Costs', values: [-4, 5, 7] },
  ],
  seriesIn: 'cols',
  headers: true,
  labels: true,
  truncated: false,
  ...over,
});

describe('chart model', () => {
  it('shapes rows, slices and points', () => {
    expect(chartRows(data())).toEqual([
      { x: '0', s0: 10, s1: -4 },
      { x: '1', s0: null, s1: 5 },
      { x: '2', s0: 15, s1: 7 },
    ]);
    // Repeated labels stay separate points; the axis shows the label.
    const twice = { ...data(), categories: ['Feb', 'Feb', 'Mar'] };
    expect(new Set(chartRows(twice).map((r) => r.x)).size).toBe(3);
    expect(chartRows(twice).map((r) => categoryLabel(twice)(r.x))).toEqual(['Feb', 'Feb', 'Mar']);
    expect(pieSlices(data()).map((s) => s.value)).toEqual([10, 15]);
    expect(scatterPoints(data({ xs: [1, 2, 4] }))[1]).toEqual([
      { x: 1, y: -4, label: 'Jan' },
      { x: 2, y: 5, label: 'Feb' },
      { x: 4, y: 7, label: 'Mar' },
    ]);
    expect(scatterPoints(data())[0].map((p) => p.x)).toEqual([1, 3]);
  });

  it('formats like the cells, summarises and explains an empty chart', () => {
    expect(valueFormat('$#,##0.00')(1234.5)).toBe('$1,234.50');
    expect(valueFormat(undefined)(0.5)).toBe('0.5');
    expect(hasPoints('pie', data({ series: [{ name: 'A', values: [-1, 0, null] }] }))).toBe(false);
    expect(hasPoints('bar', data())).toBe(true);
    expect(hasPoints('bar', data({ error: 'gone' }))).toBe(false);
    expect(chartSummary({ type: 'bar', range: 'A1:C4', title: 'Q1' }, data())).toBe('Q1, column chart of A1:C4: 2 series over 3 points');
    expect(emptyReason('pie', data())).toMatch(/positive/);
    expect(emptyReason('bar', data({ error: 'x' }))).toMatch(/deleted/);
    // Every row with a number hidden by the filter: the filter is why, not empty cells (review r2 #2).
    const hidden = data({ categories: [], series: [{ name: 'Sales', values: [] }], allHidden: true });
    expect(hasPoints('bar', hidden)).toBe(false);
    expect(emptyReason('bar', hidden)).toBe('The filter hides every row this chart shows. Show some rows again in the filter to see it.');
    expect(emptyReason('pie', hidden)).toMatch(/^The filter hides every row/);
    expect(dataSummary({ type: 'line', range: 'A1:C7', title: 'Sales' }, hidden, valueFormat(undefined))).toBe('Sales: The filter hides every row this chart shows. Show some rows again in the filter to see it.');
    // One full stop at the end, whichever reason (review r4 #3).
    expect(dataSummary({ type: 'bar', range: 'A1:C7' }, data({ error: 'gone' }), valueFormat(undefined))).toBe('Chart: The cells this chart showed were deleted. Pick new cells in Edit chart.');
  });

  it('draws a computed near-zero as 0 (no negative axis step for a loan’s last balance)', () => {
    expect(snapZero(-3e-10, 300_000)).toBe(0);
    expect(snapZero(-0.01, 300_000)).toBe(-0.01);
    const loan = data({ categories: ['1', '2', '3'], series: [{ name: 'Balance', values: [300_000, 150_000, -2.3e-10] }] });
    expect(chartRows(loan).map((r) => r.s0)).toEqual([300_000, 150_000, 0]);
  });

  it('describes the numbers, not shares of a time series, and says why an empty chart is empty', () => {
    const fmt = valueFormat('#,##0.00');
    const stacked = dataSummary({ type: 'bar', range: 'B7:C367', title: 'Interest vs principal', stacked: true }, data({ categories: ['1', '2', '3', '4'], series: [{ name: 'Interest', values: [1250, 1249, 1248, 1247] }, { name: 'Principal', values: [330, 331, 332, 333.17] }] }), fmt);
    expect(stacked).toBe('Interest vs principal: Interest from 1,250.00 (1) to 1,247.00 (4), low 1,247.00, high 1,250.00; Principal from 330.00 (1) to 333.17 (4), low 330.00, high 333.17.');
    expect(stacked).not.toMatch(/%/);
    const text = data({ categories: ['a', 'c'], series: [{ name: 'b', values: [null, null] }] });
    expect(dataSummary({ type: 'bar', range: 'A1:B3' }, text, fmt)).toBe('Chart: Add numbers to the chart’s cells to see it.');
    expect(chartSummary({ type: 'bar', range: 'A1:B3' }, text)).toBe('Untitled chart, column chart of A1:B3: nothing to show yet');
    expect(dataSummary({ type: 'pie', range: 'A1:B4', title: 'Spend' }, data(), fmt)).toBe('Spend: total 25.00. Largest: Mar 15.00 (60%), Jan 10.00 (40%).');
    expect(dataSummary({ type: 'pie', range: 'A1:B4' }, data(), fmt)).toMatch(/^Sales: total 25\.00\./);
  });

  it('says when a chart reads only part of its cells', () => {
    expect(truncatedNote(data())).toBeNull();
    const many = Array.from({ length: 5_000 }, (_, i) => String(i));
    const wide = Array.from({ length: 24 }, (_, i) => ({ name: `S${i}`, values: [1] }));
    expect(truncatedNote(data({ truncated: true, categories: many }))).toBe('Shows the first 5,000 rows of these cells');
    expect(truncatedNote(data({ truncated: true, series: wide }))).toBe('Shows the first 24 columns of these cells');
    expect(truncatedNote(data({ truncated: true, seriesIn: 'rows', categories: many, series: wide }))).toBe('Shows the first 5,000 columns and 24 rows of these cells');
    expect(chartSummary({ type: 'line', range: 'A:ALL' }, data({ truncated: true, series: wide }))).toMatch(/Shows the first 24 columns of these cells$/);
  });

  it('fits a pie and its legend in the box: never a dot, never a list past the edge', () => {
    // Insert chart's default box (legend at the bottom) with six slices: the list goes beside the ring.
    expect(pieLayout(456, 230, 6, 'bottom')).toEqual({ size: 230, legend: 'right' });
    // A tall box keeps it under the ring, and the ring plus the list fit the height.
    const tall = pieLayout(300, 520, 4, 'bottom');
    expect(tall.legend).toBe('bottom');
    expect(tall.size + 4 * 28 + 12).toBeLessThanOrEqual(520);
    // Asked for on the right but too narrow: under the ring if it fits there.
    expect(pieLayout(240, 520, 3, 'right').legend).toBe('bottom');
    // Neither fits (a tiny box): the ring alone.
    expect(pieLayout(160, 120, 8, 'right')).toEqual({ size: 120, legend: false });
    expect(pieLayout(456, 230, 6, 'none')).toEqual({ size: 230, legend: false });
    // Beside the ring, every legend row fits the height.
    const r = pieLayout(456, 230, 12, 'right');
    expect(r.legend).toBe('right');
    expect(8 * 28).toBeLessThanOrEqual(230);
  });
});
