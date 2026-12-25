/**
 * What the chart and filter commands do (toolbar, keys, palette, menus, the objects layer). Loaded on first use, so the
 * first paint of a spreadsheet doesn't carry it; the controller's `insertChart`, `toggleFilter`, … call in here and
 * keep the state (charts and filter in the sheet meta, the picked chart, optimistic writes).
 */
import { api, errorMessage, hasCode } from '@/backend';
import type { Rect, SheetChartSpec, SheetFilter, SheetFilterColumn } from '@/backend/types';
import { notify } from '@/stores/toasts';
import type { Axis } from '../axis';
import { MAX_COLS, MAX_ROWS, parseRect, rectsIntersect } from '../engine/addr';
import type { GridController } from '../GridController';
import { sameRect } from './geometry';

/** ⌘⇧F / the toolbar: turns the filter on for the table around the selection, or off. One cell goes to the backend as
 *  it is: it grows it to the whole table (every row, not just the tiles on screen). */
export async function toggleFilter(ctrl: GridController): Promise<void> {
  if (ctrl.edit) await ctrl.commitEdit(null);
  if (ctrl.filter) {
    await setFilter(ctrl, null, 'remove the filter');
    return;
  }
  const rect = ctrl.tableAroundSelection();
  if (!rect) {
    notify.info('Click inside a table to filter it', { description: 'The filter goes on the cells around the one you pick, with their first row as the headings.' });
    return;
  }
  await setFilter(ctrl, { rect }, 'add a filter');
}

/** Hides the rows whose `col` shows one of `hidden` (an empty list shows them all). */
export async function setFilterColumn(ctrl: GridController, col: number, hidden: string[]): Promise<void> {
  const f = ctrl.filter;
  if (!f) return;
  const cols: SheetFilterColumn[] = f.cols.filter((c) => c.col !== col);
  if (hidden.length) cols.push({ col, hidden });
  cols.sort((a, b) => a.col - b.col);
  await setFilter(ctrl, { rect: f.rect, cols }, 'filter the rows');
}

/** Shows every row again and keeps the filter. */
export async function clearFilterConditions(ctrl: GridController): Promise<void> {
  const f = ctrl.filter;
  if (!f || !f.cols.length) return;
  await setFilter(ctrl, { rect: f.rect, cols: [] }, 'clear the filter');
}

/** A chart of the selection (or the table around the active cell, which the backend finds), placed beside it, picked
 *  and scrolled to. */
export async function insertChart(ctrl: GridController): Promise<void> {
  if (ctrl.edit) await ctrl.commitEdit(null);
  const pick = ctrl.tableAroundSelection();
  const nothing = () => notify.info('Select the cells to chart first', { description: 'Pick a table of numbers, with its headings, and choose Insert chart again.' });
  if (!pick) {
    nothing();
    return;
  }
  if (ctrl.charts.length >= 64) {
    notify.info('This sheet has as many charts as it can hold', { description: 'Delete a chart to add another.' });
    return;
  }
  const sheetId = ctrl.sheetId;
  let spec: SheetChartSpec;
  try {
    spec = await api.sheet.chartSuggest({ sheetId, rect: pick });
  } catch (e) {
    notify.fromError(e, 'Couldn’t insert the chart');
    return;
  }
  if (ctrl.sheetId !== sheetId) return;
  // The table the chart reads (a lone cell grown by the backend): the chart goes beside it.
  const rect = parseRect(spec.range) ?? pick;
  if (rect.r0 === rect.r1 && rect.c0 === rect.c1 && (ctrl.cell(rect.r0, rect.c0)?.k ?? 0) === 0) {
    nothing();
    return;
  }
  // Beside the table's last column, not its last charted one: the totals the chart leaves out stay readable.
  const beside = { ...rect };
  const filled = (c: number) => {
    for (let r = rect.r0; r <= Math.min(rect.r1, rect.r0 + 100); r++) if ((ctrl.cell(r, c)?.k ?? 0) !== 0) return true;
    return false;
  };
  while (beside.c1 < (ctrl.sheet?.maxCol ?? 0) && filled(beside.c1 + 1)) beside.c1++;
  const anchor = chartSlot(ctrl, beside);
  const id = newChartId();
  await writeChart(ctrl, { id, spec, anchor }, 'insert the chart', true);
  if (ctrl.sheetId !== sheetId || !ctrl.charts.some((c) => c.id === id)) return;
  ctrl.selectChart(id);
  // The whole chart on screen when it fits (its top-left corner when it doesn't).
  ctrl.scrollIntoView?.(anchor.r1, anchor.c1);
  ctrl.scrollIntoView?.(anchor.r0, anchor.c0);
}

/** Where a new chart of `rect` goes: two columns right of it (or under it near the sheet's edge), about 480 × 288,
 *  clear of the charts already there, and out of the frozen rows and columns (a chart starting there stays put while
 *  the sheet scrolls under it). Beside a tall table scrolled past its top, it goes level with the rows on screen. It
 *  spans rows that show (a chart moves and sizes with its cells), so beside a filtered table it is as tall on screen
 *  as anywhere else, and it grows over the hidden rows when the filter shows them. */
export function chartSlot(ctrl: Pick<GridController, 'rows' | 'cols' | 'charts' | 'frozen' | 'visible'>, rect: Rect): Rect {
  const W = 480;
  const H = 288;
  /** The last index from `from` (which shows) that the size reaches, counting what shows, within a chart's span. */
  const span = (axis: Axis, from: number, px: number, max: number, most: number) => {
    let i = from;
    let acc = 0;
    const last = Math.min(max, from + most - 1);
    while (i < last && acc + axis.size(i) < px) acc += axis.size(i++);
    return axis.nextShown(i, -1, max);
  };
  const shown = (r: number) => ctrl.rows.nextShown(r, 1, MAX_ROWS - 1);
  const { rows: fr, cols: fc } = ctrl.frozen;
  let c0 = Math.min(Math.max(rect.c1 + 2, fc), MAX_COLS - 8);
  // Off the first row: its top edge meets the column headings, which would cut the chart's top handles in half.
  const top = ctrl.visible().r0;
  let r0 = shown(Math.min(Math.max(rect.r0 < top && rect.r1 >= top ? top : rect.r0, 1, fr), MAX_ROWS - 20));
  if (rect.c1 + 2 > MAX_COLS - 8) {
    c0 = Math.min(Math.max(rect.c0, fc), MAX_COLS - 8);
    r0 = shown(Math.min(Math.max(rect.r1 + 2, fr), MAX_ROWS - 20));
  }
  const slot = () => ({ r0, c0, r1: span(ctrl.rows, r0, H, MAX_ROWS - 1, 2_000), c1: span(ctrl.cols, c0, W, MAX_COLS - 1, 500) });
  for (let guard = 0; guard < 64; guard++) {
    const box = slot();
    if (!ctrl.charts.some((c) => rectsIntersect(c.anchor, box))) return box;
    // Under it, a row that shows between them.
    r0 = shown(Math.min(shown(box.r1 + 1) + 1, MAX_ROWS - 20));
  }
  return slot();
}

/** Changes a chart (what it shows and / or where it sits). Only a chart that is there changes: one deleted meanwhile
 *  (in another window) is refused, not brought back; the stored charts show again (its popover closes) and a toast
 *  says it was deleted, as for moves (docs-sheets r3). */
export async function updateChart(ctrl: GridController, id: string, patch: { spec?: SheetChartSpec; anchor?: Rect }): Promise<void> {
  const cur = ctrl.charts.find((c) => c.id === id);
  if (!cur) return;
  if (!patch.spec) {
    if (patch.anchor) await moveChart(ctrl, id, patch.anchor);
    return;
  }
  const next = { id, spec: patch.spec, anchor: patch.anchor ?? cur.anchor };
  if (JSON.stringify(next) === JSON.stringify(cur)) return;
  await writeChart(ctrl, { ...next, update: true }, 'change the chart', true);
}

/** Moves or resizes a chart (drag, handles, arrows, or new cells from a command): its new cells, one undo step, and
 *  nothing else moves. A chart deleted meanwhile (in another window) is not brought back: the move is refused and a
 *  toast says why. */
export async function moveChart(ctrl: GridController, id: string, anchor: Rect): Promise<void> {
  const cur = ctrl.charts.find((c) => c.id === id);
  if (!cur || sameRect(cur.anchor, anchor)) return;
  const sheetId = ctrl.sheetId;
  const meta = ctrl.sheet;
  if (meta?.charts) ctrl.putMeta({ ...meta, charts: meta.charts.map((c) => (c.id === id ? { ...c, anchor } : c)) });
  ctrl.lastMutation = performance.now();
  ctrl.chartWrites++;
  try {
    await inOrder(ctrl, () => api.sheet.chartMove({ sheetId, moves: [{ id, anchor }] }));
    ctrl.lastMutation = performance.now();
  } catch (e) {
    writeFailed(e, 'Couldn’t move the chart');
  } finally {
    ctrl.chartWrites--;
    void ctrl.refreshMetaQuiet();
  }
}

/** Deletes a chart (⌘Z, or Undo on the toast, brings it back). */
export async function deleteChart(ctrl: GridController, id: string): Promise<void> {
  const cur = ctrl.charts.find((c) => c.id === id);
  if (!cur) return;
  const sheetId = ctrl.sheetId;
  if (ctrl.selectedChart === id) ctrl.selectChart(null);
  // Already gone (deleted in another window) is what was asked for: no error.
  const ok = await writeChart(ctrl, { id, delete: true }, 'delete the chart', false, (e) => hasCode(e, 'NOT_FOUND') && /^chart\b/i.test(errorMessage(e)));
  ctrl.focusGrid?.();
  if (!ok) return;
  notify.undo('Chart deleted', async () => {
    if (ctrl.sheetId !== sheetId) await ctrl.setSheet(sheetId);
    await writeChart(ctrl, { id: cur.id, spec: cur.spec, anchor: cur.anchor }, 'bring the chart back', true);
    if (ctrl.sheetId === sheetId) ctrl.selectChart(cur.id);
  });
}

/** Writes the filter (null: off) and shows the stored one, with the rows it hides. */
async function setFilter(ctrl: GridController, filter: { rect: Rect; cols?: SheetFilterColumn[] } | null, label: string): Promise<void> {
  const sheetId = ctrl.sheetId;
  const meta = await ctrl.run(label, () => api.sheet.filterSet({ sheetId, filter }), { reload: 'none' });
  if (meta && ctrl.sheetId === sheetId) ctrl.putMeta(meta);
}

/** Sorts the filtered table by one of its columns (its header row stays on top). */
export async function sortFilterColumn(ctrl: GridController, col: number, dir: 'asc' | 'desc'): Promise<void> {
  const f: SheetFilter | undefined = ctrl.filter;
  if (!f || f.rect.r1 <= f.rect.r0) return;
  const sheetId = ctrl.sheetId;
  await ctrl.run('sort', () => api.sheet.sort({ sheetId, rect: f.rect, keys: [{ col, dir }], hasHeader: true }));
}

/** Writes one chart — optimistic: the layer shows it at once — then reconciles with the stored meta (detected series
 *  flags, a refused write rolled back). False when the write was refused (a toast says why), unless `fine` takes the
 *  refusal as done. */
async function writeChart(
  ctrl: GridController,
  chart: { id: string; spec: SheetChartSpec; anchor: Rect; update?: true } | { id: string; delete: true },
  label: string,
  data: boolean,
  fine?: (e: unknown) => boolean,
): Promise<boolean> {
  const sheetId = ctrl.sheetId;
  const meta = ctrl.sheet;
  if (meta) {
    const before = meta.charts ?? [];
    const rest = before.filter((c) => c.id !== chart.id);
    if (!('delete' in chart)) {
      const i = before.findIndex((c) => c.id === chart.id);
      rest.splice(i < 0 ? rest.length : i, 0, { id: chart.id, spec: chart.spec, anchor: chart.anchor });
    }
    ctrl.putMeta({ ...meta, charts: rest.length ? rest : undefined });
  }
  ctrl.lastMutation = performance.now();
  ctrl.chartWrites++;
  try {
    await inOrder(ctrl, () => api.sheet.chartSet({ sheetId, chart }));
    ctrl.lastMutation = performance.now();
    if (data) ctrl.dataVersion++;
    return true;
  } catch (e) {
    if (fine?.(e)) return true;
    writeFailed(e, `Couldn’t ${label}`);
    return false;
  } finally {
    ctrl.chartWrites--;
    void ctrl.refreshMetaQuiet();
  }
}

/** Sends a chart write after the ones already sent have finished, so they are stored in the order they were made:
 *  the backend runs commands side by side, and two moves sent at once (quick or held arrow keys) could otherwise be
 *  stored in either order, leaving the chart on an earlier step than the one on screen. The chart on screen moves at
 *  once either way (optimistic); a meta read that overlaps a write keeps it (`GridController.chartEpoch`). */
export function inOrder<T>(ctrl: Pick<GridController, 'chartQueue' | 'chartEpoch'>, write: () => Promise<T>): Promise<T> {
  ctrl.chartEpoch++;
  const done = ctrl.chartQueue.then(write);
  ctrl.chartQueue = done.then(
    () => undefined,
    () => undefined,
  );
  return done;
}

/** A refused chart write in a toast. A chart, sheet or spreadsheet that is gone (deleted in another window) is said in
 *  a sentence, not as the backend's "chart not found"; the stored charts are shown again either way
 *  (`refreshMetaQuiet`). */
function writeFailed(e: unknown, title: string): void {
  const description = notFoundNote(e);
  // One toast, not one per queued arrow press of a chart that is gone.
  if (description) notify.error(title, { id: 'chart-write-gone', description });
  else notify.fromError(e, title);
}

/** What a chart write refused with `NOT_FOUND` says: the thing that is gone, named as both backends name it ("chart not
 *  found", "sheet not found", "workbook not found"); null for any other error. A spreadsheet in Trash is no refusal:
 *  its charts still change, on desktop and in the preview alike (r3-x-trashcode). */
export function notFoundNote(e: unknown): string | null {
  if (!hasCode(e, 'NOT_FOUND')) return null;
  const what = /^(chart|sheet|workbook) not found$/i.exec(errorMessage(e).trim())?.[1]?.toLowerCase() ?? 'chart';
  const name = what === 'workbook' ? 'spreadsheet' : what;
  return `This ${name} was deleted, maybe in another window.`;
}

/** A chart id (unique within its sheet; the store keeps ids ≤ 64 characters). */
function newChartId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return `c-${c.randomUUID()}`;
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
