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
import { chartBoxAt, settledAnchors } from './geometry';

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
  const anchor = chartSlot(ctrl, rect);
  const id = newChartId();
  await writeChart(ctrl, { id, spec, anchor }, 'insert the chart', true);
  if (ctrl.sheetId !== sheetId || !ctrl.charts.some((c) => c.id === id)) return;
  ctrl.selectChart(id);
  // The whole chart on screen when it fits (its top-left corner when it doesn't), where it is drawn: below its last
  // row when the filter hides rows under it (a chart keeps its size), below a chart above it that reaches lower.
  const box = chartBoxAt(ctrl.charts, id, anchor, ctrl);
  ctrl.scrollIntoView?.(Math.max(anchor.r1, ctrl.rows.indexAt(box.y + box.h - 1)), anchor.c1);
  ctrl.scrollIntoView?.(ctrl.rows.indexAt(box.y), anchor.c0);
}

/** Where a new chart of `rect` goes: two columns right of it (or under it near the sheet's edge), about 480 × 288,
 *  clear of the charts already there, and out of the frozen rows and columns (a chart starting there stays put while
 *  the sheet scrolls under it). Beside a tall table scrolled past its top, it goes level with the rows on screen.
 *  Sizes are the rows' own (a chart keeps its size over rows the filter hides, see `anchorBox`), so beside a filtered
 *  table it is as tall on screen as anywhere else; one placed under another is drawn under it (`chartBoxes`). */
export function chartSlot(ctrl: Pick<GridController, 'rows' | 'cols' | 'charts' | 'frozen' | 'visible'>, rect: Rect): Rect {
  const W = 480;
  const H = 288;
  const span = (axis: Axis, from: number, px: number, max: number) => {
    let i = from;
    let acc = 0;
    while (i < max && acc + axis.storedSize(i) < px) acc += axis.storedSize(i++);
    return Math.min(i, max);
  };
  const { rows: fr, cols: fc } = ctrl.frozen;
  let c0 = Math.min(Math.max(rect.c1 + 2, fc), MAX_COLS - 8);
  // Off the first row: its top edge meets the column headings, which would cut the chart's top handles in half.
  const top = ctrl.visible().r0;
  let r0 = Math.min(Math.max(rect.r0 < top && rect.r1 >= top ? top : rect.r0, 1, fr), MAX_ROWS - 20);
  if (rect.c1 + 2 > MAX_COLS - 8) {
    c0 = Math.min(Math.max(rect.c0, fc), MAX_COLS - 8);
    r0 = Math.min(Math.max(rect.r1 + 2, fr), MAX_ROWS - 20);
  }
  for (let guard = 0; guard < 64; guard++) {
    const c1 = span(ctrl.cols, c0, W, MAX_COLS - 1);
    const r1 = span(ctrl.rows, r0, H, MAX_ROWS - 1);
    const box = { r0, c0, r1, c1 };
    if (!ctrl.charts.some((c) => rectsIntersect(c.anchor, box))) return box;
    r0 = Math.min(r1 + 2, MAX_ROWS - 20);
  }
  return { r0, c0, r1: span(ctrl.rows, r0, H, MAX_ROWS - 1), c1: span(ctrl.cols, c0, W, MAX_COLS - 1) };
}

/** Changes a chart (what it shows and / or where it sits). */
export async function updateChart(ctrl: GridController, id: string, patch: { spec?: SheetChartSpec; anchor?: Rect }): Promise<void> {
  const cur = ctrl.charts.find((c) => c.id === id);
  if (!cur) return;
  const next = { id, spec: patch.spec ?? cur.spec, anchor: patch.anchor ?? cur.anchor };
  if (JSON.stringify(next) === JSON.stringify(cur)) return;
  await writeChart(ctrl, next, patch.spec ? 'change the chart' : 'move the chart', !!patch.spec);
}

/** Moves or resizes a chart (drag, handles, arrows). While the filter hides rows the charts beside it are laid out
 *  together, the ones under it pushed along on screen, so their cells go there too (`settledAnchors`): every chart that
 *  moves is written at once, one undo step, and clearing the filter leaves them apart, as they were drawn. */
export async function moveChart(ctrl: GridController, id: string, anchor: Rect): Promise<void> {
  const moves = settledAnchors(ctrl.charts, id, anchor, ctrl);
  if (moves.length === 1) {
    await updateChart(ctrl, id, { anchor: moves[0].anchor });
    return;
  }
  const sheetId = ctrl.sheetId;
  const meta = ctrl.sheet;
  if (meta?.charts) {
    const to = new Map(moves.map((m) => [m.id, m.anchor]));
    ctrl.putMeta({ ...meta, charts: meta.charts.map((c) => (to.has(c.id) ? { ...c, anchor: to.get(c.id)! } : c)) });
  }
  ctrl.lastMutation = performance.now();
  ctrl.chartWrites++;
  try {
    await api.sheet.chartMove({ sheetId, moves });
    ctrl.lastMutation = performance.now();
  } catch (e) {
    writeFailed(e, 'Couldn’t move the charts');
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
  const ok = await writeChart(ctrl, { id, delete: true }, 'delete the chart', false);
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
 *  flags, a refused write rolled back). False when the write was refused (a toast says why). */
async function writeChart(ctrl: GridController, chart: { id: string; spec: SheetChartSpec; anchor: Rect } | { id: string; delete: true }, label: string, data: boolean): Promise<boolean> {
  const sheetId = ctrl.sheetId;
  const meta = ctrl.sheet;
  if (meta) {
    const before = meta.charts ?? [];
    const rest = before.filter((c) => c.id !== chart.id);
    if (!('delete' in chart)) {
      const i = before.findIndex((c) => c.id === chart.id);
      rest.splice(i < 0 ? rest.length : i, 0, chart);
    }
    ctrl.putMeta({ ...meta, charts: rest.length ? rest : undefined });
  }
  ctrl.lastMutation = performance.now();
  ctrl.chartWrites++;
  try {
    await api.sheet.chartSet({ sheetId, chart });
    ctrl.lastMutation = performance.now();
    if (data) ctrl.dataVersion++;
    return true;
  } catch (e) {
    writeFailed(e, `Couldn’t ${label}`);
    return false;
  } finally {
    ctrl.chartWrites--;
    void ctrl.refreshMetaQuiet();
  }
}

/** A refused chart write in a toast. A chart or sheet that is gone (deleted in another window) is said in a sentence,
 *  not as the backend's "chart not found"; the stored charts are shown again either way (`refreshMetaQuiet`). */
function writeFailed(e: unknown, title: string): void {
  if (hasCode(e, 'NOT_FOUND')) {
    const what = /^(chart|sheet|workbook)\b/i.exec(errorMessage(e))?.[1]?.toLowerCase() ?? 'chart';
    notify.error(title, { description: `This ${what === 'workbook' ? 'spreadsheet' : what} was deleted, maybe in another window.` });
    return;
  }
  notify.fromError(e, title);
}

/** A chart id (unique within its sheet; the store keeps ids ≤ 64 characters). */
function newChartId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return `c-${c.randomUUID()}`;
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
