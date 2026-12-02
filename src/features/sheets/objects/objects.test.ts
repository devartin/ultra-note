/** Chart geometry, chart data shaping and hidden rows on the grid axis (objects layer, pure parts). */
import { describe, expect, it } from 'vitest';
import type { Rect, SheetChartData } from '@/backend/types';
import { Axis } from '../axis';
import { categoryLabel, chartRows, chartSummary, dataSummary, emptyReason, hasPoints, pieLayout, pieSlices, scatterPoints, snapZero, truncatedNote, valueFormat } from './chartModel';
import { anchorBox, chartBoxAt, chartBoxes, movedAnchor, nearestEdge, nudgedAnchor, paneOf, pointerContent, resizedAnchor, sameRect, settledAnchors, type Box } from './geometry';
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
    expect(nudgedAnchor(a, 'ArrowRight', false)).toEqual({ r0: 2, c0: 3, r1: 9, c1: 6 });
    expect(nudgedAnchor(a, 'ArrowUp', true)).toEqual({ r0: 2, c0: 2, r1: 8, c1: 5 });
    expect(nudgedAnchor({ r0: 0, c0: 0, r1: 2, c1: 1 }, 'ArrowLeft', false)).toEqual({ r0: 0, c0: 0, r1: 2, c1: 1 });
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

describe('hidden rows on the axis', () => {
  it('take no space, keep their size and are skipped by moves', () => {
    const rows = new Axis(20, 100);
    rows.set(3, 40);
    const rev = rows.rev;
    expect(rows.setHidden([[2, 4]])).toBe(true);
    expect(rows.rev).toBeGreaterThan(rev);
    expect(rows.setHidden([[2, 4]])).toBe(false);
    expect(rows.size(3)).toBe(0);
    expect(rows.storedSize(3)).toBe(40);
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

  it('places a new chart 288 px tall beside a filtered table too, and a filter never squashes it (review r2 #1)', () => {
    const ax = { rows: new Axis(24, 12_000), cols: new Axis(100, 50) };
    const slot = (rect: { r0: number; c0: number; r1: number; c1: number }, top = 0) => chartSlot({ ...ax, charts: [], frozen: { rows: 0, cols: 0 }, visible: () => ({ r0: top, c0: 0, r1: top + 30, c1: 12 }) }, rect);
    const table = { r0: 0, c0: 0, r1: 10_000, c1: 1 };
    const plain = slot(table);
    expect(plain).toEqual({ r0: 1, c0: 3, r1: 12, c1: 7 });
    expect(anchorBox(plain, ax)).toEqual({ x: 300, y: 24, w: 500, h: 288 });
    // A filter hides every other row (and a run of 500): the same slot, still 288 px tall on screen.
    const runs: [number, number][] = [];
    for (let r = 2; r < 6000; r += 2) runs.push([r, r]);
    runs.push([6001, 6500]);
    ax.rows.setHidden(runs);
    const filtered = slot(table);
    expect(filtered).toEqual(plain);
    expect(anchorBox(filtered, ax)).toEqual({ x: 300, y: 24, w: 500, h: 288 });
    // Scrolled deep into the table: level with the rows on screen, over the hidden run, 288 px tall.
    const top = ax.rows.indexAt(ax.rows.offset(5990));
    const deep = slot(table, top);
    expect(deep.r0).toBe(top);
    expect(anchorBox(deep, ax).h).toBe(288);
    expect(anchorBox(deep, ax).y).toBe(ax.rows.offset(top));
    // Every row under a chart hidden: still drawn whole where its first row would be.
    expect(anchorBox({ r0: 6100, c0: 3, r1: 6111, c1: 7 }, ax)).toEqual({ x: 300, y: ax.rows.offset(6501), w: 500, h: 288 });
    // Resizing over hidden rows follows the pointer: 48 px more is two more rows, hidden or not.
    expect(resizedAnchor(plain, 's', 0, 48, ax)).toEqual({ ...plain, r1: 14 });
    expect(anchorBox(resizedAnchor(plain, 's', 0, 48, ax), ax).h).toBe(336);
    // The top handle keeps the bottom where it is.
    const up = resizedAnchor({ r0: 4, c0: 3, r1: 15, c1: 7 }, 'n', 0, -24, ax);
    const box = anchorBox({ r0: 4, c0: 3, r1: 15, c1: 7 }, ax);
    const b2 = anchorBox(up, ax);
    expect(up.r0).toBeLessThan(4);
    expect(b2.y + b2.h).toBe(box.y + box.h);
  });

  it('keeps charts stacked one under another when the filter hides rows beside them (review r4 #1)', () => {
    // Insert chart twice beside a 60-row table: D2:H13 and D15:H26, 288 px each, 24 px apart.
    const ax = { rows: new Axis(24, 1000), cols: new Axis(100, 50) };
    const charts = [
      { id: 'a', anchor: { r0: 1, c0: 3, r1: 12, c1: 7 } },
      { id: 'b', anchor: { r0: 14, c0: 3, r1: 25, c1: 7 } },
      // Beside them (no column in common) and far below: never moved by the others.
      { id: 'side', anchor: { r0: 3, c0: 9, r1: 14, c1: 13 } },
    ];
    const overlap = (p: Box, q: Box) => (Math.min(p.x + p.w, q.x + q.w) > Math.max(p.x, q.x) ? Math.max(0, Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)) : 0);
    const plain = chartBoxes(charts, ax);
    for (const c of charts) expect(plain.get(c.id)).toEqual(anchorBox(c.anchor, ax));
    expect(overlap(plain.get('a')!, plain.get('b')!)).toBe(0);
    // The filter hides every other row of the table: each chart keeps 288 px, the second stays under the first.
    const runs: [number, number][] = [];
    for (let r = 2; r <= 60; r += 2) runs.push([r, r]);
    ax.rows.setHidden(runs);
    const boxes = chartBoxes(charts, ax);
    const a = boxes.get('a')!;
    const b = boxes.get('b')!;
    expect(a).toEqual(anchorBox(charts[0].anchor, ax));
    expect(a.h).toBe(288);
    expect(b.h).toBe(288);
    expect(overlap(a, b)).toBe(0);
    // Row 14 (between them) shows: one row apart, as without the filter.
    expect(b.y).toBe(a.y + a.h + 24);
    expect(boxes.get('side')).toEqual(anchorBox(charts[2].anchor, ax));
    // A chart's own place when it's clear of the one above; one put on another goes under it while rows are hidden.
    expect(chartBoxAt(charts, 'b', { r0: 40, c0: 3, r1: 51, c1: 7 }, ax)).toEqual(anchorBox({ r0: 40, c0: 3, r1: 51, c1: 7 }, ax));
    const onTop = chartBoxAt(charts, 'b', { r0: 5, c0: 4, r1: 16, c1: 8 }, ax);
    expect(onTop.y).toBe(a.y + a.h);
    // With no row hidden they are where their cells are, on each other.
    ax.rows.setHidden([]);
    expect(chartBoxAt(charts, 'b', { r0: 5, c0: 4, r1: 16, c1: 8 }, ax)).toEqual(anchorBox({ r0: 5, c0: 4, r1: 16, c1: 8 }, ax));
    ax.rows.setHidden(runs);
    // Three in a column: each under the one before.
    const three = [...charts.slice(0, 2), { id: 'c', anchor: { r0: 27, c0: 2, r1: 38, c1: 6 } }];
    const t = chartBoxes(three, ax);
    expect(overlap(t.get('b')!, t.get('c')!)).toBe(0);
    expect(t.get('c')!.y).toBeGreaterThanOrEqual(t.get('b')!.y + t.get('b')!.h);
  });

  it('moving or resizing the top chart over hidden rows pushes the one under it along, never under it (review r5 #1)', () => {
    // The spec's stack: D2:H13 and D15:H26 beside a 60-row table whose North and South rows (r % 4 is 0 or 1) are hidden.
    const ax = { rows: new Axis(24, 1000), cols: new Axis(100, 50) };
    const runs: [number, number][] = [];
    for (let r = 1; r <= 60; r++) if (r % 4 < 2) runs.push([r, r]);
    ax.rows.setHidden(runs);
    const a0 = { r0: 1, c0: 3, r1: 12, c1: 7 };
    const b0 = { r0: 14, c0: 3, r1: 25, c1: 7 };
    const overlap = (p: Box, q: Box) => (Math.min(p.x + p.w, q.x + q.w) > Math.max(p.x, q.x) ? Math.max(0, Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)) : 0);
    const lay = (a: Rect, b: Rect, extra: { id: string; anchor: Rect }[] = []) => chartBoxes([{ id: 'a', anchor: a }, { id: 'b', anchor: b }, ...extra], ax);
    const start = lay(a0, b0);
    const A = start.get('a')!;
    const B = start.get('b')!;
    expect(B.y).toBe(A.y + A.h + 24);
    // One arrow press: the top chart's cells now reach the next one's first row (stored), yet that one stays under it.
    const down = nudgedAnchor(a0, 'ArrowDown', false, ax, A.y);
    expect(down.r1).toBeGreaterThanOrEqual(b0.r0);
    const d = lay(down, b0);
    expect(d.get('a')!.y).toBe(A.y + 24);
    expect(d.get('b')!.y).toBe(B.y);
    expect(overlap(d.get('a')!, d.get('b')!)).toBe(0);
    // Every further press moves the top chart a row and pushes the other along (it never jumps up over it).
    let a = down;
    let prev = d;
    for (let i = 0; i < 4; i++) {
      a = nudgedAnchor(a, 'ArrowDown', false, ax, prev.get('a')!.y);
      const n = lay(a, b0);
      expect(n.get('a')!.y - prev.get('a')!.y).toBe(24);
      expect(n.get('b')!.y).toBeGreaterThanOrEqual(prev.get('b')!.y);
      expect(overlap(n.get('a')!, n.get('b')!)).toBe(0);
      prev = n;
    }
    // Past the other chart's first row they swap places: no overlap either way.
    const past = lay({ ...b0, r0: b0.r0 + 2, r1: b0.r1 + 2 }, b0);
    expect(past.get('a')!.y).toBe(past.get('b')!.y + past.get('b')!.h);
    // Shift+↓ twice: the top chart grows a row each time, the other is pushed, they never overlap.
    let g = a0;
    let gy = B.y;
    for (let i = 0; i < 2; i++) {
      g = nudgedAnchor(g, 'ArrowDown', true, ax);
      const n = lay(g, b0);
      expect(n.get('a')!.h).toBe(A.h + 24 * (i + 1));
      expect(overlap(n.get('a')!, n.get('b')!)).toBe(0);
      expect(n.get('b')!.y).toBeGreaterThanOrEqual(gy);
      gy = n.get('b')!.y;
    }
    // A 30 px drag down from where it is drawn: one row on screen, the other stays under it.
    const dragged = movedAnchor(a0, 0, 30, ax, A);
    const m = lay(dragged, b0);
    expect(m.get('a')!.y).toBe(A.y + 24);
    expect(m.get('b')!.y).toBe(B.y);
    // The bottom handle dragged 48 px: the same.
    const tall = resizedAnchor(a0, 's', 0, 48, ax, A);
    const r = lay(tall, b0);
    expect(r.get('a')!.h).toBe(A.h + 48);
    expect(overlap(r.get('a')!, r.get('b')!)).toBe(0);
    // Sharing only some columns (G:K under D:H and J:N) works the same, and one beside them (no column in common) keeps
    // its own place.
    const side = { id: 'c', anchor: { r0: 14, c0: 8, r1: 25, c1: 9 } };
    const part = lay(down, { r0: 14, c0: 6, r1: 25, c1: 10 }, [{ id: 'a2', anchor: { r0: 1, c0: 9, r1: 20, c1: 13 } }, side]);
    expect(overlap(part.get('a')!, part.get('b')!)).toBe(0);
    expect(overlap(part.get('a2')!, part.get('b')!)).toBe(0);
    expect(part.get('b')!.y).toBeGreaterThanOrEqual(part.get('a2')!.y + part.get('a2')!.h);
    const lone = chartBoxes([{ id: 'a', anchor: a0 }, side], ax);
    expect(lone.get('c')).toEqual(anchorBox(side.anchor, ax));
    // With the filter off every chart is at its own cells again: the press pushed the other's cells along too (see
    // the next test), so they are apart.
    const pushed = settledAnchors([{ id: 'a', anchor: a0 }, { id: 'b', anchor: b0 }], 'a', down, ax).find((m) => m.id === 'b')?.anchor;
    expect(pushed?.r0).toBe(down.r1 + 1);
    ax.rows.setHidden([]);
    const off = lay(down, pushed ?? b0);
    expect(off.get('a')).toEqual(anchorBox(down, ax));
    expect(off.get('b')).toEqual(anchorBox(pushed ?? b0, ax));
    expect(overlap(off.get('a')!, off.get('b')!)).toBe(0);
  });

  it('a move over hidden rows pushes the cells of the charts under it too, so clearing the filter leaves them apart (review r6 #1)', () => {
    // The spec's stack again: D2:H13 over D15:H26, North and South rows hidden (r % 4 is 0 or 1).
    const ax = { rows: new Axis(24, 1000), cols: new Axis(100, 50) };
    const runs: [number, number][] = [];
    for (let r = 1; r <= 60; r++) if (r % 4 < 2) runs.push([r, r]);
    const hide = () => ax.rows.setHidden(runs);
    hide();
    const a0 = { r0: 1, c0: 3, r1: 12, c1: 7 };
    const b0 = { r0: 14, c0: 3, r1: 25, c1: 7 };
    const meets = (p: Rect, q: Rect) => p.r0 <= q.r1 && q.r0 <= p.r1 && p.c0 <= q.c1 && q.c0 <= p.c1;
    const overlap = (p: Box, q: Box) => (Math.min(p.x + p.w, q.x + q.w) > Math.max(p.x, q.x) ? Math.max(0, Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)) : 0);
    type C = { id: string; anchor: Rect };
    const apply = (list: C[], moves: C[]) => list.map((c) => moves.find((m) => m.id === c.id) ?? c);
    /** Moves `id` to `to` the way the objects layer does; returns the charts after, with what was drawn while filtered
     *  and what shows once the filter is off. */
    const move = (list: C[], id: string, to: Rect) => {
      const moves = settledAnchors(list, id, to, ax);
      expect(moves[0].id).toBe(id);
      const after = apply(list, moves);
      const shown = chartBoxes(after, ax);
      // As drawn before the cells were settled: the moved chart doesn't jump, nothing is covered.
      const unsettled = chartBoxes(apply(list, [{ id, anchor: to }]), ax);
      expect(shown.get(id)!.y).toBe(unsettled.get(id)!.y);
      ax.rows.setHidden([]);
      const off = chartBoxes(after, ax);
      hide();
      return { after, moves, shown, off };
    };
    const noOverlap = (boxes: Map<string, Box>) => {
      const ids = [...boxes.keys()];
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) expect(overlap(boxes.get(ids[i])!, boxes.get(ids[j])!), `${ids[i]} / ${ids[j]}`).toBe(0);
    };
    const start: C[] = [
      { id: 'a', anchor: a0 },
      { id: 'b', anchor: b0 },
    ];
    // ↓ five times on the top chart: every press pushes the other chart's cells along, never into them.
    let list = start;
    for (let i = 0; i < 5; i++) {
      const y = chartBoxes(list, ax).get('a')!.y;
      const r = move(list, 'a', nudgedAnchor(list[0].anchor, 'ArrowDown', false, ax, y));
      expect(r.shown.get('a')!.y).toBe(y + 24);
      noOverlap(r.shown);
      noOverlap(r.off);
      expect(meets(r.after[0].anchor, r.after[1].anchor)).toBe(false);
      list = r.after;
    }
    // The review's case: after five presses the top chart is at D12:H23; the other went down to D24:H35 (it was
    // D15:H26, covered by 9 rows once the filter was off).
    expect(list[0].anchor).toEqual({ r0: 11, c0: 3, r1: 22, c1: 7 });
    expect(list[1].anchor).toEqual({ r0: 23, c0: 3, r1: 34, c1: 7 });
    // Shift+↓ twice, a 30 px drag and a 48 px resize: the top chart's last row never reaches the other's first.
    let g = start;
    for (let i = 0; i < 2; i++) {
      const r = move(g, 'a', nudgedAnchor(g[0].anchor, 'ArrowDown', true, ax));
      noOverlap(r.off);
      g = r.after;
    }
    expect(g[0].anchor.r1).toBe(14);
    expect(g[1].anchor.r0).toBe(15);
    const A = chartBoxes(start, ax).get('a')!;
    for (const to of [movedAnchor(a0, 0, 30, ax, A), resizedAnchor(a0, 's', 0, 48, ax, A)]) {
      const r = move(start, 'a', to);
      noOverlap(r.shown);
      noOverlap(r.off);
      expect(r.after[1].anchor.r0).toBeGreaterThan(r.after[0].anchor.r1);
    }
    // Dropped into the rows of the chart above it, the lower chart lands under it, as drawn.
    const drop = move(start, 'b', { r0: 5, c0: 3, r1: 16, c1: 7 });
    expect(drop.moves).toEqual([{ id: 'b', anchor: { r0: 13, c0: 3, r1: 24, c1: 7 } }]);
    noOverlap(drop.off);
    // A push carries on down the stack, and a chart in other columns stays where it is.
    const three: C[] = [...start, { id: 'c', anchor: { r0: 27, c0: 5, r1: 38, c1: 9 } }, { id: 'side', anchor: { r0: 13, c0: 9, r1: 24, c1: 12 } }];
    const chain = move(three, 'a', { r0: 9, c0: 3, r1: 20, c1: 7 });
    expect(chain.moves.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    noOverlap(chain.shown);
    noOverlap(chain.off);
    // Charts put on each other on purpose stay so; a move that reaches no other chart changes only itself.
    const onPurpose: C[] = [
      { id: 'a', anchor: a0 },
      { id: 'b', anchor: { r0: 6, c0: 5, r1: 17, c1: 9 } },
    ];
    expect(settledAnchors(onPurpose, 'a', nudgedAnchor(a0, 'ArrowDown', false, ax, chartBoxes(onPurpose, ax).get('a')!.y), ax)).toHaveLength(1);
    expect(settledAnchors(start, 'a', { ...a0, c0: 20, c1: 24 }, ax)).toEqual([{ id: 'a', anchor: { ...a0, c0: 20, c1: 24 } }]);
    // With no row hidden charts are where their cells are (on each other if put there): nothing is pushed.
    ax.rows.setHidden([]);
    expect(settledAnchors(start, 'a', { r0: 5, c0: 3, r1: 16, c1: 7 }, ax)).toEqual([{ id: 'a', anchor: { r0: 5, c0: 3, r1: 16, c1: 7 } }]);
  });

  it('a chart held below another moves with the pointer: never down when dragged up, sideways keeps its rows (fix2b r2 #1)', () => {
    // The review's stack: D23:H34 over D35:H46 beside an 80-row table whose North and South rows (r % 4 is 0 or 1) are
    // hidden. The lower chart is held under the upper one's drawn bottom, 144 px below its own first row.
    const ax = { rows: new Axis(24, 1000), cols: new Axis(100, 50) };
    const runs: [number, number][] = [];
    for (let r = 1; r <= 80; r++) if (r % 4 < 2) runs.push([r, r]);
    const hide = () => ax.rows.setHidden(runs);
    hide();
    const a0 = { r0: 22, c0: 3, r1: 33, c1: 7 };
    const b0 = { r0: 34, c0: 3, r1: 45, c1: 7 };
    const charts = [
      { id: 'a', anchor: a0 },
      { id: 'b', anchor: b0 },
    ];
    const top = (to: Rect) => chartBoxAt(charts, 'b', to, ax).y;
    const at = (to: Rect) => chartBoxAt(charts, 'b', to, ax);
    const A = chartBoxes(charts, ax).get('a')!;
    const B = chartBoxes(charts, ax).get('b')!;
    expect(B.y).toBe(A.y + A.h);
    expect(B.y).toBeGreaterThan(anchorBox(b0, ax).y);
    // Dragged up (30, 60 or 100 px, the other chart in the way): it stays, cells and all (it went 5-9 rows down).
    for (const dy of [-1, -12, -30, -60, -100, -150]) expect(movedAnchor(b0, 0, dy, ax, B, top), `up ${dy}`).toEqual(b0);
    // Dragged sideways (still under the other chart): the same rows, drawn where it was (it went 12 rows down).
    for (const dy of [0, 1, -1, 5]) expect(movedAnchor(b0, 200, dy, ax, B, top), `sideways ${dy}`).toEqual({ ...b0, c0: 5, c1: 9 });
    // Sideways out from under it: no longer held, so it goes to the rows beside where it is drawn (no jump up).
    const out = movedAnchor(b0, 600, 0, ax, B, top);
    expect(out.c0).toBe(9);
    expect(at(out).y).toBe(B.y);
    expect(at(movedAnchor(b0, 600, -60, ax, B, top)).y).toBe(B.y - 72);
    // Dragged down: a row on screen for 24 px, as before.
    expect(at(movedAnchor(b0, 0, 30, ax, B, top)).y).toBe(B.y + 24);
    expect(at(movedAnchor(b0, 0, 100, ax, B, top)).y).toBe(B.y + 96);
    // Up past the other chart's top: it goes above it (the other is pushed under it when it lands).
    const over = movedAnchor(b0, 0, -(B.y - A.y) - 12, ax, B, top);
    expect(over.r0).toBeLessThan(a0.r0);
    expect(Math.abs(at(over).y - (A.y - 12))).toBeLessThanOrEqual(12);
    // The top handle pulled up 60, 100 or 150 px: the top stays under the other chart (it went down and shrank).
    for (const dy of [-12, -60, -100, -150]) expect(resizedAnchor(b0, 'n', 0, dy, ax, B, top), `n ${dy}`).toEqual(b0);
    expect(resizedAnchor(b0, 'nw', 0, -60, ax, B, top)).toEqual(b0);
    // Pulled down 30 or 100 px: the top follows on screen and the bottom stays; pulled past it, it stops 3 rows above
    // (the top stopped 24 px down: the stored rows were counted, not where the chart is drawn).
    const nDown = resizedAnchor(b0, 'n', 0, 30, ax, B, top);
    expect(at(nDown).y).toBe(B.y + 24);
    expect(at(nDown).y + at(nDown).h).toBe(B.y + B.h);
    const nDown100 = resizedAnchor(b0, 'n', 0, 100, ax, B, top);
    expect(at(nDown100).y).toBe(B.y + 96);
    expect(at(nDown100).y + at(nDown100).h).toBe(B.y + B.h);
    const nPast = resizedAnchor(b0, 'n', 0, 1000, ax, B, top);
    expect(at(nPast).h).toBe(72);
    expect(at(nPast).y + at(nPast).h).toBe(B.y + B.h);
    // Pulled up past the other chart's top: the top goes there, the bottom stays (the other is pushed when it lands).
    const nOver = resizedAnchor(b0, 'n', 0, -(B.y - A.y) - 12, ax, B, top);
    expect(at(nOver).y).toBeLessThan(A.y);
    expect(at(nOver).y + at(nOver).h).toBe(B.y + B.h);
    // Whatever lands is settled the way the objects layer does it: nothing overlaps, filtered or not.
    const overlap = (p: Box, q: Box) => (Math.min(p.x + p.w, q.x + q.w) > Math.max(p.x, q.x) ? Math.max(0, Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)) : 0);
    for (const to of [nDown, nDown100, nPast, nOver, over, movedAnchor(b0, 0, 30, ax, B, top)]) {
      const moves = settledAnchors(charts, 'b', to, ax);
      const after = charts.map((c) => moves.find((m) => m.id === c.id) ?? c);
      const shown = chartBoxes(after, ax);
      expect(overlap(shown.get('a')!, shown.get('b')!)).toBe(0);
      ax.rows.setHidden([]);
      const off = chartBoxes(after, ax);
      hide();
      expect(overlap(off.get('a')!, off.get('b')!)).toBe(0);
    }
    // The upper chart (not held) moves as before: a row for 30 px either way.
    const topA = (to: Rect) => chartBoxAt(charts, 'a', to, ax).y;
    expect(chartBoxAt(charts, 'a', movedAnchor(a0, 0, 30, ax, A, topA), ax).y).toBe(A.y + 24);
    expect(chartBoxAt(charts, 'a', movedAnchor(a0, 0, -30, ax, A, topA), ax).y).toBe(A.y - 24);
  });

  it('nudges by rows that show, so every press moves the chart on screen (review r4 #4)', () => {
    const ax = { rows: new Axis(24, 2000), cols: new Axis(100, 50) };
    const runs: [number, number][] = [];
    for (let r = 2; r <= 600; r += 2) runs.push([r, r]);
    ax.rows.setHidden(runs);
    let a = { r0: 351, c0: 3, r1: 362, c1: 7 };
    const ys = [anchorBox(a, ax).y];
    for (let i = 0; i < 4; i++) {
      a = nudgedAnchor(a, 'ArrowDown', false, ax);
      ys.push(anchorBox(a, ax).y);
    }
    expect(ys.slice(1).map((y, i) => y - ys[i])).toEqual([24, 24, 24, 24]);
    expect(a.r0).toBe(359);
    expect(a.r1 - a.r0).toBe(11);
    const up = nudgedAnchor(a, 'ArrowUp', false, ax);
    expect(anchorBox(up, ax).y).toBe(ys[3]);
    // A first row the filter hides: from the shown row the chart sits beside.
    const h = { r0: 352, c0: 3, r1: 363, c1: 7 };
    expect(anchorBox(nudgedAnchor(h, 'ArrowDown', false, ax), ax).y - anchorBox(h, ax).y).toBe(24);
    expect(anchorBox(h, ax).y - anchorBox(nudgedAnchor(h, 'ArrowUp', false, ax), ax).y).toBe(24);
    // Held below a chart above it: up stays put (that chart is in the way), down moves it.
    const charts = [
      { id: 'a', anchor: { r0: 301, c0: 3, r1: 312, c1: 7 } },
      { id: 'b', anchor: { r0: 314, c0: 3, r1: 325, c1: 7 } },
    ];
    const held = chartBoxAt(charts, 'b', charts[1].anchor, ax);
    expect(held.y).toBeGreaterThan(anchorBox(charts[1].anchor, ax).y);
    expect(nudgedAnchor(charts[1].anchor, 'ArrowUp', false, ax, held.y)).toEqual(charts[1].anchor);
    const down = nudgedAnchor(charts[1].anchor, 'ArrowDown', false, ax, held.y);
    expect(chartBoxAt(charts, 'b', down, ax).y).toBeGreaterThan(held.y);
    // Dragged onto a hidden row, a chart starts on the row that shows there.
    const moved = movedAnchor({ r0: 351, c0: 3, r1: 362, c1: 7 }, 0, 24, ax);
    expect(ax.rows.isHidden(moved.r0)).toBe(false);
    expect(anchorBox(moved, ax).y).toBe(anchorBox({ r0: 351, c0: 3, r1: 362, c1: 7 }, ax).y + 24);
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
