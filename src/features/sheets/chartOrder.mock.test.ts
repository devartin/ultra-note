/**
 * Chart writes reach the backend in the order they were made (review r3 of fix round 2B: quick or held arrow keys on a
 * picked chart). The desktop backend runs commands side by side, so two `sheet_chart_move` calls sent at once could be
 * stored in either order and leave the chart on an earlier step than the one on screen. Here the mock backend is made
 * to answer later calls first, as the desktop one sometimes does; the controller must still store the last step, show
 * it after the meta refresh, and undo only after the moves already made.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Rect, SheetChartSpec } from '@/backend/types';

const calls: string[] = [];
/** `on`: moves answer slowly, later ones first. `readMs`: a workbook read answers that much later (with what it read
 *  when it was asked). */
const hold = { on: false, moveMs: null as number | null, readMs: 0 };

vi.mock('@/backend', async (orig) => {
  const real = await orig<typeof import('@/backend')>();
  const { mockApi } = await import('@/test/helpers');
  const { api } = await mockApi();
  const move = api.sheet.chartMove.bind(api.sheet);
  const get = api.sheet.workbookGet.bind(api.sheet);
  api.sheet.workbookGet = async (req) => {
    const out = await get(req);
    if (hold.readMs) await new Promise((r) => setTimeout(r, hold.readMs));
    return out;
  };
  let n = 0;
  // Each move waits less than the one before it, so without ordering the last press would be stored first.
  api.sheet.chartMove = async (req) => {
    const i = n++;
    calls.push(`start ${i}`);
    if (hold.on) await new Promise((r) => setTimeout(r, hold.moveMs ?? Math.max(2, 40 - 12 * (i % 4))));
    try {
      return await move(req);
    } finally {
      calls.push(`end ${i}`);
    }
  };
  return { ...real, api, default: api };
});
vi.mock('@/stores/toasts', () => {
  const quiet = () => 'id';
  return { notify: { success: quiet, info: quiet, warning: quiet, error: quiet, fromError: quiet, undo: quiet } };
});

const visible = { r0: 0, c0: 0, r1: 99, c1: 25 };
const spec: SheetChartSpec = { type: 'bar', range: 'A1:B5' };
const at = (r0: number): Rect => ({ r0, c0: 4, r1: r0 + 11, c1: 8 });
const settle = () => new Promise((r) => setTimeout(r, 400));

async function sheetWithChart() {
  const { api } = await import('@/backend');
  const { GridController } = await import('./GridController');
  const [ws] = await api.workspace.list();
  const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: ws.id, parentId: null, title: 'Order' });
  const sheetId = sheets[0].id;
  const rows = [['Month', 'Sales'], ['Jan', '1'], ['Feb', '2'], ['Mar', '3'], ['Apr', '4']];
  await api.sheet.setCells({ sheetId, visible, edits: rows.flatMap((row, r) => row.map((input, c) => ({ row: r, col: c, input }))) });
  await api.sheet.chartSet({ sheetId, chart: { id: 'k', spec, anchor: at(2) } });
  const ctrl = new GridController(page.id, sheetId);
  await ctrl.load();
  // The chart commands load on first use (the same cells: nothing is written).
  await ctrl.moveChart('k', at(2));
  const stored = async () => (await api.sheet.workbookGet({ id: page.id })).sheets.find((s) => s.id === sheetId)!.charts!.find((c) => c.id === 'k')!.anchor;
  const shown = () => ctrl.charts.find((c) => c.id === 'k')!.anchor;
  return { ctrl, stored, shown };
}

// Each test starts a mock workspace and loads the controller and the chart commands: seconds under a full, parallel run.
describe('chart writes in order (fix round 2B r3)', () => {
  it('stores the last of several quick moves, one at a time, and shows it after the refresh', { timeout: 30_000 }, async () => {
    const { ctrl, stored, shown } = await sheetWithChart();
    hold.on = true;
    calls.length = 0;
    // Four quick ↓ presses: each moves the chart on screen at once.
    const done = [3, 4, 5, 6].map((r0) => ctrl.moveChart('k', at(r0)));
    expect(shown()).toEqual(at(6));
    await Promise.all(done);
    await settle();
    // One move at a time: each starts after the one before it ended.
    expect(calls).toEqual(['start 0', 'end 0', 'start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3']);
    expect(await stored()).toEqual(at(6));
    expect(shown()).toEqual(at(6));
    // ↑ four times quickly: back on the starting cells, stored and shown.
    await Promise.all([5, 4, 3, 2].map((r0) => ctrl.moveChart('k', at(r0))));
    await settle();
    expect(await stored()).toEqual(at(2));
    expect(shown()).toEqual(at(2));
    hold.on = false;
    ctrl.dispose();
  });

  it('undoes after the moves already made, not between them', { timeout: 30_000 }, async () => {
    const { ctrl, stored, shown } = await sheetWithChart();
    hold.on = true;
    const moves = [3, 4, 5].map((r0) => ctrl.moveChart('k', at(r0)));
    // ⌘Z right after the third press: one step back from it.
    await ctrl.undo();
    await Promise.all(moves);
    await settle();
    expect(await stored()).toEqual(at(4));
    expect(shown()).toEqual(at(4));
    hold.on = false;
    ctrl.dispose();
  });

  it('keeps the chart on screen when a meta read that a move overlapped lands after it', { timeout: 30_000 }, async () => {
    const { ctrl, stored, shown } = await sheetWithChart();
    hold.on = true;
    hold.moveMs = 1;
    hold.readMs = 60;
    // A refresh reads the old cells, a move starts and is stored, then the refresh's answer comes back.
    const refresh = ctrl.refreshMeta();
    const move = ctrl.moveChart('k', at(9));
    await move;
    expect(await stored()).toEqual(at(9));
    await refresh;
    expect(shown()).toEqual(at(9));
    hold.readMs = 0;
    await settle();
    expect(shown()).toEqual(at(9));
    hold.on = false;
    hold.moveMs = null;
    ctrl.dispose();
  });
});
