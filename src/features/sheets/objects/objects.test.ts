/** Chart geometry, chart data shaping and hidden rows on the grid axis (objects layer, pure parts). */
import { describe, expect, it } from 'vitest';
import type { SheetChartData } from '@/backend/types';
import { Axis } from '../axis';
import { categoryLabel, chartRows, chartSummary, dataSummary, emptyReason, hasPoints, pieLayout, pieSlices, scatterPoints, snapZero, truncatedNote, valueFormat } from './chartModel';
import { anchorBox, chartBoxAt, chartBoxes, movedAnchor, nearestEdge, nudgedAnchor, paneOf, pointerContent, resizedAnchor, sameRect, type Box } from './geometry';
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
    // A chart's own place when it's clear of the one above, and charts put on each other stay so.
    expect(chartBoxAt(charts, 'b', { r0: 40, c0: 3, r1: 51, c1: 7 }, ax)).toEqual(anchorBox({ r0: 40, c0: 3, r1: 51, c1: 7 }, ax));
    const onTop = chartBoxAt(charts, 'b', { r0: 5, c0: 4, r1: 16, c1: 8 }, ax);
    expect(onTop).toEqual(anchorBox({ r0: 5, c0: 4, r1: 16, c1: 8 }, ax));
    // Three in a column: each under the one before.
    const three = [...charts.slice(0, 2), { id: 'c', anchor: { r0: 27, c0: 2, r1: 38, c1: 6 } }];
    const t = chartBoxes(three, ax);
    expect(overlap(t.get('b')!, t.get('c')!)).toBe(0);
    expect(t.get('c')!.y).toBeGreaterThanOrEqual(t.get('b')!.y + t.get('b')!.h);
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
