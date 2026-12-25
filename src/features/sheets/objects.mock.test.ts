/**
 * Sheet charts and the filter on the browser mock (parity with emp-sheets `objects.rs` and its tests): detection,
 * persistence through workbook_get, undo, structural edits, live filtering and the xlsx parts.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { SheetChartSpec } from '@/backend/types';
import { unzip } from './engine/xlsx';
import { BookBuilder } from './engine/templates';
import { notFoundNote } from './objects/objectActions';

const visible = { r0: 0, c0: 0, r1: 99, c1: 25 };

async function table() {
  const { api, backend } = await mockApi();
  const ws = backend.ctx.workspaceId();
  const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: ws, parentId: null, title: 'Chart test' });
  const sheetId = sheets[0].id;
  const rows = [
    ['Month', 'Sales', 'Costs'],
    ['Jan', '10', '4'],
    ['Feb', '12', '5'],
    ['Mar', '15', '7'],
  ];
  await api.sheet.setCells({ sheetId, visible, edits: rows.flatMap((row, r) => row.map((input, c) => ({ row: r, col: c, input }))) });
  const meta = async () => (await api.sheet.workbookGet({ id: page.id })).sheets.find((s) => s.id === sheetId)!;
  return { api, backend, workbookId: page.id, sheetId, meta };
}

/** A table far taller than the grid's 256-row tiles: Item / Amount, then 1,000 rows. */
async function bigTable() {
  const { api, backend } = await mockApi();
  const ws = backend.ctx.workspaceId();
  const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: ws, parentId: null, title: 'Big table' });
  const sheetId = sheets[0].id;
  const edits = [{ row: 0, col: 0, input: 'Item' }, { row: 0, col: 1, input: 'Amount' }];
  for (let r = 1; r <= 1000; r++) edits.push({ row: r, col: 0, input: `Item ${r}` }, { row: r, col: 1, input: String(r) });
  await api.sheet.setCells({ sheetId, visible, edits });
  return { api, workbookId: page.id, sheetId };
}

describe('sheet charts (mock)', () => {
  it('suggests a chart from one cell of a table and detects headers and labels', async () => {
    const { api, sheetId } = await table();
    const spec = await api.sheet.chartSuggest({ sheetId, rect: { r0: 1, c0: 1, r1: 1, c1: 1 } });
    expect(spec).toMatchObject({ type: 'bar', range: 'A1:C4', seriesIn: 'cols', headers: true, labels: true, legend: 'bottom' });
    const data = await api.sheet.chartData({ sheetId, spec });
    expect(data.categories).toEqual(['Jan', 'Feb', 'Mar']);
    expect(data.series).toEqual([
      { name: 'Sales', values: [10, 12, 15] },
      { name: 'Costs', values: [4, 5, 7] },
    ]);
    // One series names the chart.
    const one = await api.sheet.chartSuggest({ sheetId, rect: { r0: 0, c0: 0, r1: 3, c1: 1 } });
    expect(one.title).toBe('Sales');
  });

  it('stores, edits, undoes and deletes a chart; data follows the cells', async () => {
    const { api, workbookId, sheetId, meta } = await table();
    const spec: SheetChartSpec = { type: 'line', range: 'a1:c4' };
    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec, anchor: { r0: 1, c0: 5, r1: 14, c1: 11 } } });
    let m = await meta();
    expect(m.charts).toHaveLength(1);
    // The range is normalised and the flags left out are detected and stored.
    expect(m.charts![0].spec).toMatchObject({ type: 'line', range: 'A1:C4', seriesIn: 'cols', headers: true, labels: true });

    await api.sheet.setCells({ sheetId, visible, edits: [{ row: 2, col: 1, input: '40' }] });
    const data = await api.sheet.chartData({ sheetId, spec: m.charts![0].spec });
    expect(data.series[0].values).toEqual([10, 40, 15]);

    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec: { ...m.charts![0].spec, type: 'pie', title: '  Sales split  ' }, anchor: { r0: 2, c0: 6, r1: 15, c1: 12 } } });
    m = await meta();
    expect(m.charts![0]).toMatchObject({ spec: { type: 'pie', title: 'Sales split' }, anchor: { r0: 2, c0: 6 } });
    await api.sheet.undo({ workbookId });
    m = await meta();
    expect(m.charts![0]).toMatchObject({ spec: { type: 'line' }, anchor: { r0: 1, c0: 5 } });

    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', delete: true } });
    expect((await meta()).charts).toBeUndefined();
    await api.sheet.undo({ workbookId });
    expect((await meta()).charts).toHaveLength(1);
  });

  it('moves one chart or several in one undo step and refuses a bad move as a whole (Rust `move_charts`)', async () => {
    const { api, workbookId, sheetId, meta } = await table();
    const spec: SheetChartSpec = { type: 'bar', range: 'A1:C4' };
    await api.sheet.chartSet({ sheetId, chart: { id: 'top', spec, anchor: { r0: 1, c0: 3, r1: 12, c1: 7 } } });
    await api.sheet.chartSet({ sheetId, chart: { id: 'under', spec: { ...spec, type: 'line' }, anchor: { r0: 14, c0: 3, r1: 25, c1: 7 } } });
    const anchors = async () => (await meta()).charts!.map((c) => c.anchor);
    const placed = await anchors();
    const moved = [
      { r0: 11, c0: 3, r1: 22, c1: 7 },
      { r0: 23, c0: 3, r1: 34, c1: 7 },
    ];
    await api.sheet.chartMove({ sheetId, moves: [{ id: 'top', anchor: moved[0] }, { id: 'under', anchor: moved[1] }] });
    expect(await anchors()).toEqual(moved);
    expect((await meta()).charts![1].spec.type).toBe('line');
    await api.sheet.undo({ workbookId });
    expect(await anchors()).toEqual(placed);
    const far = { r0: 40, c0: 3, r1: 51, c1: 7 };
    // A chart that is gone is named as Rust names it (sheet_err keeps 'chart'), not as a missing sheet.
    await expect(api.sheet.chartMove({ sheetId, moves: [{ id: 'top', anchor: far }, { id: 'nope', anchor: far }] })).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'chart not found' });
    await expect(api.sheet.chartMove({ sheetId: 'sh_nope', moves: [{ id: 'top', anchor: far }] })).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'sheet not found' });
    await expect(api.sheet.chartMove({ sheetId, moves: [{ id: 'top', anchor: far }, { id: 'top', anchor: far }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(api.sheet.chartMove({ sheetId, moves: [{ id: 'top', anchor: { r0: 0, c0: 0, r1: 3000, c1: 4 } }] })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(api.sheet.chartMove({ sheetId, moves: [] })).rejects.toMatchObject({ code: 'INVALID' });
    expect(await anchors()).toEqual(placed);
  });

  it('never brings back a chart deleted elsewhere when it is moved; the toast names what is gone (fix round 2B)', async () => {
    const { api, backend, workbookId, sheetId, meta } = await table();
    const spec: SheetChartSpec = { type: 'bar', range: 'A1:C4' };
    await api.sheet.chartSet({ sheetId, chart: { id: 'a', spec, anchor: { r0: 1, c0: 4, r1: 12, c1: 8 } } });
    await api.sheet.chartSet({ sheetId, chart: { id: 'b', spec, anchor: { r0: 14, c0: 4, r1: 25, c1: 8 } } });
    // One move is its own undo step; nothing else moves.
    await api.sheet.chartMove({ sheetId, moves: [{ id: 'a', anchor: { r0: 2, c0: 4, r1: 13, c1: 8 } }] });
    expect((await meta()).charts!.map((c) => c.anchor.r0)).toEqual([2, 14]);
    await api.sheet.undo({ workbookId });
    expect((await meta()).charts!.map((c) => c.anchor.r0)).toEqual([1, 14]);
    // "Another window" deletes b; this window still shows it and moves it: refused, and b stays gone.
    await api.sheet.chartSet({ sheetId, chart: { id: 'b', delete: true } });
    const err = await api.sheet.chartMove({ sheetId, moves: [{ id: 'b', anchor: { r0: 15, c0: 4, r1: 26, c1: 8 } }] }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'NOT_FOUND', message: 'chart not found' });
    expect((await meta()).charts!.map((c) => c.id)).toEqual(['a']);
    expect(notFoundNote(err)).toBe('This chart was deleted, maybe in another window.');
    // Deleting it again is the same refusal (the UI takes it as done).
    await expect(api.sheet.chartSet({ sheetId, chart: { id: 'b', delete: true } })).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'chart not found' });
    expect(notFoundNote(await api.sheet.chartMove({ sheetId: 'sh_nope', moves: [{ id: 'a', anchor: { r0: 3, c0: 4, r1: 14, c1: 8 } }] }).catch((e: unknown) => e))).toBe('This sheet was deleted, maybe in another window.');
    // A spreadsheet in Trash still changes, as on desktop (r3-x-trashcode): its chart moves, and comes back with it.
    backend.ctx.pages.trash([workbookId]);
    await api.sheet.chartMove({ sheetId, moves: [{ id: 'a', anchor: { r0: 3, c0: 4, r1: 14, c1: 8 } }] });
    expect((await meta()).charts!.map((c) => c.anchor.r0)).toEqual([3]);
    expect(notFoundNote(new Error('boom'))).toBeNull();
    expect(notFoundNote(Object.assign(new Error('workbook not found'), { code: 'NOT_FOUND' }))).toBe('This spreadsheet was deleted, maybe in another window.');
  });

  it('a chart changed in its popover after it was deleted elsewhere stays deleted, as on desktop (docs-sheets r3)', async () => {
    const { api, workbookId, sheetId, meta } = await table();
    const anchor = { r0: 1, c0: 4, r1: 12, c1: 8 };
    const spec: SheetChartSpec = { type: 'bar', range: 'A1:C4' };
    // Changing a chart that is not there is refused (NOT_FOUND, Rust's words) and adds nothing.
    await expect(api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec, anchor, update: true } })).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'chart not found' });
    expect((await meta()).charts ?? []).toEqual([]);
    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec, anchor } });
    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec: { ...spec, type: 'line' }, anchor, update: true } });
    expect((await meta()).charts!.map((c) => c.spec.type)).toEqual(['line']);
    await api.sheet.undo({ workbookId });
    expect((await meta()).charts!.map((c) => c.spec.type)).toEqual(['bar']);
    // "Another window" deletes it; this window's popover changes it: refused, and it stays gone (checked before its cells).
    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', delete: true } });
    const err = await api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec: { ...spec, type: 'pie' }, anchor: { r0: 0, c0: 0, r1: 3000, c1: 4 }, update: true } }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'NOT_FOUND', message: 'chart not found' });
    expect(notFoundNote(err)).toBe('This chart was deleted, maybe in another window.');
    expect((await meta()).charts ?? []).toEqual([]);
  });

  it('a spreadsheet in Trash still changes, as on desktop: no "in Trash" refusal to match (r3-x-trashcode)', async () => {
    const { api, backend, workbookId, sheetId, meta } = await table();
    await api.page.delete({ ids: [workbookId] });
    expect(backend.ctx.pages.get(workbookId)?.deletedAt).toBeTruthy();
    // Rust refuses only a version of it (INVALID "the workbook is in the trash"); its cells and charts still change.
    await api.sheet.setCells({ sheetId, visible, edits: [{ row: 5, col: 0, input: 'later' }] });
    await api.sheet.chartSet({ sheetId, chart: { id: 'tr', spec: { type: 'bar', range: 'A1:C4' }, anchor: { r0: 1, c0: 4, r1: 12, c1: 8 } } });
    expect((await meta()).charts!.map((c) => c.id)).toEqual(['tr']);
  });

  it('refuses ranges on other sheets, bad ranges and anchors off the grid', async () => {
    const { api, sheetId } = await table();
    const anchor = { r0: 0, c0: 5, r1: 10, c1: 10 };
    await expect(api.sheet.chartSet({ sheetId, chart: { spec: { type: 'bar', range: 'Other!A1:B4' }, anchor } })).rejects.toMatchObject({ code: 'INVALID', message: expect.stringMatching(/own sheet/) });
    await expect(api.sheet.chartSet({ sheetId, chart: { spec: { type: 'bar', range: 'nonsense' }, anchor } })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(api.sheet.chartSet({ sheetId, chart: { spec: { type: 'bar', range: 'A1:B4' }, anchor: { r0: 0, c0: 0, r1: 3000, c1: 4 } } })).rejects.toMatchObject({ code: 'INVALID' });
    // Whole columns read the used part.
    const data = await api.sheet.chartData({ sheetId, spec: { type: 'bar', range: 'A:B' } });
    expect(data.series).toEqual([{ name: 'Sales', values: [10, 12, 15] }]);
  });

  it('moves charts with inserted rows and marks a deleted range #REF!', async () => {
    const { api, workbookId, sheetId, meta } = await table();
    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec: { type: 'bar', range: 'A1:C4' }, anchor: { r0: 5, c0: 0, r1: 18, c1: 6 } } });
    await api.sheet.insert({ sheetId, axis: 'rows', at: 0, count: 2 });
    let m = await meta();
    expect(m.charts![0].spec.range).toBe('A3:C6');
    expect(m.charts![0].anchor).toMatchObject({ r0: 7, r1: 20 });
    await api.sheet.deleteSpan({ sheetId, axis: 'rows', at: 2, count: 4 });
    m = await meta();
    expect(m.charts![0].spec.range).toBe('#REF!');
    const data = await api.sheet.chartData({ sheetId, spec: m.charts![0].spec });
    expect(data.error).toMatch(/deleted/);
    await api.sheet.undo({ workbookId });
    expect((await meta()).charts![0].spec.range).toBe('A3:C6');
  });
});

describe('one cell of a big table (mock, parity with emp-sheets `a_cell_grows_to_the_whole_big_table`)', () => {
  const deep = { r0: 700, c0: 1, r1: 700, c1: 1 };

  it('charts, filters and sorts the whole table, not just the rows the grid has loaded', async () => {
    const { api, sheetId } = await bigTable();
    expect((await api.sheet.chartSuggest({ sheetId, rect: deep })).range).toBe('A1:B1001');
    expect((await api.sheet.chartSuggest({ sheetId, rect: { r0: 2, c0: 0, r1: 2, c1: 0 } })).range).toBe('A1:B1001');
    const on = await api.sheet.filterSet({ sheetId, filter: { rect: deep } });
    expect(on.filter!.rect).toEqual({ r0: 0, c0: 0, r1: 1000, c1: 1 });
    await api.sheet.filterSet({ sheetId, filter: null });

    // Sorting from one cell sorts every row under the heading, and the heading stays put.
    await api.sheet.sort({ sheetId, rect: deep, keys: [{ col: 1, dir: 'desc' }], hasHeader: false });
    expect((await api.sheet.getCell({ sheetId, row: 0, col: 1 })).display).toBe('Amount');
    expect((await api.sheet.getCell({ sheetId, row: 1, col: 1 })).display).toBe('1000');
    expect((await api.sheet.getCell({ sheetId, row: 1000, col: 0 })).display).toBe('Item 1');
  });

  it('refuses to filter a lone empty cell', async () => {
    const { api, sheetId } = await bigTable();
    await expect(api.sheet.filterSet({ sheetId, filter: { rect: { r0: 40, c0: 8, r1: 40, c1: 8 } } })).rejects.toMatchObject({ code: 'INVALID', message: 'Click inside a table to filter it.' });
  });
});

describe('charts and the filter together (mock)', () => {
  it('leave out the rows the filter hides, as Excel and Google Sheets draw them', async () => {
    const { api, sheetId } = await table();
    const spec: SheetChartSpec = { type: 'bar', range: 'A1:C4' };
    await api.sheet.filterSet({ sheetId, filter: { rect: { r0: 0, c0: 0, r1: 3, c1: 2 }, cols: [{ col: 0, hidden: ['Feb'] }] } });
    const data = await api.sheet.chartData({ sheetId, spec });
    expect(data.categories).toEqual(['Jan', 'Mar']);
    expect(data.series[0]).toEqual({ name: 'Sales', values: [10, 15] });
    expect(data.allHidden).toBeUndefined();
    // Every month hidden: nothing to draw, and the data says the filter is why (Rust `all_hidden`).
    await api.sheet.filterSet({ sheetId, filter: { rect: { r0: 0, c0: 0, r1: 3, c1: 2 }, cols: [{ col: 0, hidden: ['Jan', 'Feb', 'Mar'] }] } });
    const none = await api.sheet.chartData({ sheetId, spec });
    expect(none.categories).toEqual([]);
    expect(none.allHidden).toBe(true);
    expect((await api.sheet.chartData({ sheetId, spec: { type: 'bar', range: 'A1:A4' } })).allHidden).toBeUndefined();
    await api.sheet.filterSet({ sheetId, filter: null });
    const back = await api.sheet.chartData({ sheetId, spec });
    expect(back.categories).toEqual(['Jan', 'Feb', 'Mar']);
    expect(back.allHidden).toBeUndefined();
  });
});

describe('template charts (mock, parity with Rust `set_charts` / `default_anchor`)', () => {
  it('go right of the data and below the frozen rows, so they scroll with the sheet', () => {
    let n = 0;
    const b = new BookBuilder('wb', () => `s${++n}`);
    const sh = b.sheet('Calculations');
    for (let r = 0; r < 30; r++) sh.at(r, 0, String(r)).at(r, 3, String(r * 2));
    sh.freeze(7, 1);
    sh.chart({ type: 'area', range: 'Calculations!$D$7:$D$2000', title: 'Balance' });
    sh.chart({ type: 'bar', range: 'B7:C2000', stacked: true });
    sh.chart({ type: 'line', range: 'Other!A1:B4' });
    expect(sh.data.charts).toEqual([
      { id: 'c1', spec: { type: 'area', range: 'D7:D2000', title: 'Balance' }, anchor: { r0: 7, c0: 5, r1: 21, c1: 10 } },
      { id: 'c2', spec: { type: 'bar', range: 'B7:C2000', stacked: true }, anchor: { r0: 24, c0: 5, r1: 38, c1: 10 } },
    ]);
  });

  it('keep an anchor the manifest gives them (Rust `chart_from_value`), and ignore one outside the grid', () => {
    let n = 0;
    const b = new BookBuilder('wb', () => `s${++n}`);
    const sh = b.sheet('Calculations');
    for (let r = 0; r < 30; r++) sh.at(r, 0, String(r)).at(r, 3, String(r * 2));
    sh.chart({ type: 'area', range: 'D1:D30', anchor: { r0: 7, c0: 5, r1: 21, c1: 8 } });
    sh.chart({ type: 'line', range: 'D1:D30', anchor: { r0: 3, c0: 9, r1: 2, c1: 12 } });
    sh.chart({ type: 'line', range: 'D1:D30', anchor: { r0: -1, c0: 0, r1: 4, c1: 4 } });
    expect(sh.data.charts?.map((c) => c.anchor)).toEqual([
      { r0: 7, c0: 5, r1: 21, c1: 8 },
      { r0: 18, c0: 5, r1: 32, c1: 10 },
      { r0: 35, c0: 5, r1: 49, c1: 10 },
    ]);
  });
});

describe('Spreadsheet Studio Loan charts (mock = desktop, review r2 #3)', () => {
  it('draw the whole 360-payment schedule: IPMT, PPMT and CUMPRINC over SEQUENCE spill', async () => {
    const { api, backend } = await mockApi();
    const inst = (await api.lifeapp.instances({ workspaceId: backend.ctx.workspaceId() })).find((i) => i.appId === 'spreadsheet-studio');
    expect(inst).toBeTruthy();
    const page = await api.lifeapp.addWorkbook({ instanceId: inst!.id, intent: 'loan' });
    const wb = await api.sheet.workbookGet({ id: page.id });
    const calc = wb.sheets.find((s) => s.name === 'Calculations')!;
    expect(calc.charts?.length).toBe(2);
    for (const ch of calc.charts ?? []) {
      const data = await api.sheet.chartData({ sheetId: calc.id, spec: ch.spec });
      expect({ title: ch.spec.title, points: data.categories.length }).toEqual({ title: ch.spec.title, points: 360 });
      for (const s of data.series) expect(s.values.every((v) => typeof v === 'number')).toBe(true);
    }
    const r = await api.sheet.getRange({ sheetId: calc.id, rect: { r0: 376, c0: 0, r1: 386, c1: 3 } });
    expect(r.cells.d.filter((d) => /^#/.test(String(d)))).toEqual([]);
  });

  it('sit in view above the schedule, not off to the right of it (review r4 #2)', async () => {
    const { api, backend } = await mockApi();
    const inst = (await api.lifeapp.instances({ workspaceId: backend.ctx.workspaceId() })).find((i) => i.appId === 'spreadsheet-studio');
    const page = await api.lifeapp.addWorkbook({ instanceId: inst!.id, intent: 'loan' });
    const wb = await api.sheet.workbookGet({ id: page.id });
    const calc = wb.sheets.find((s) => s.name === 'Calculations')!;
    // The summary stays frozen; the charts take rows 8-21, side by side; the schedule's header is row 23.
    expect(calc.frozen).toEqual({ rows: 6, cols: 0 });
    expect(calc.charts?.map((c) => [c.spec.title, c.anchor])).toEqual([
      ['Balance', { r0: 7, c0: 0, r1: 20, c1: 2 }],
      ['Interest vs principal', { r0: 7, c0: 3, r1: 20, c1: 6 }],
    ]);
    const range = await api.sheet.getRange({ sheetId: calc.id, rect: { r0: 0, c0: 0, r1: 24, c1: 6 } });
    const at = (r: number, c: number) => {
      const i = range.cells.r.findIndex((rr, k) => rr === r && range.cells.c[k] === c);
      return i < 0 ? '' : range.cells.d[i];
    };
    // Nothing under the charts.
    for (let r = 6; r <= 21; r++) for (let c = 0; c <= 6; c++) expect(at(r, c)).toBe('');
    expect([at(22, 0), at(22, 3), at(22, 6), at(23, 0), at(23, 3)]).toEqual(['Period', 'Balance', 'Balance with extra', '1', '$249,774.00']);
    expect(at(3, 1)).toBe('360');
    // Both charts fit in about 1,000 px of columns (A-G), so they show at 1440 px.
    const widths = new Map(range.colWidths);
    const right = [0, 1, 2, 3, 4, 5, 6].reduce((sum, c) => sum + (widths.get(c) ?? 100), 0);
    expect(right).toBeLessThanOrEqual(1000);
    // The checks still read the moved schedule.
    const checks = wb.sheets.find((s) => s.name === 'Checks')!;
    const cr = await api.sheet.getRange({ sheetId: checks.id, rect: { r0: 1, c0: 1, r1: 3, c1: 1 } });
    expect(cr.cells.d).toEqual(['TRUE', 'TRUE', 'TRUE']);
  });
});

describe('sheet filter (mock)', () => {
  it('turns on around a cell, lists values, hides rows live and turns off', async () => {
    const { api, workbookId, sheetId, meta } = await table();
    const on = await api.sheet.filterSet({ sheetId, filter: { rect: { r0: 2, c0: 1, r1: 2, c1: 1 } } });
    expect(on.filter).toEqual({ rect: { r0: 0, c0: 0, r1: 3, c1: 2 }, cols: [], hiddenRows: [] });
    const values = await api.sheet.filterValues({ sheetId, col: 0 });
    expect(values.values.map((v) => v.text)).toEqual(['Feb', 'Jan', 'Mar']);

    const set = await api.sheet.filterSet({ sheetId, filter: { rect: on.filter!.rect, cols: [{ col: 0, hidden: ['Feb', 'Feb'] }, { col: 9, hidden: ['x'] }] } });
    expect(set.filter!.cols).toEqual([{ col: 0, hidden: ['Feb'] }]);
    expect(set.filter!.hiddenRows).toEqual([[2, 2]]);
    // Other columns list only the rows still shown.
    expect((await api.sheet.filterValues({ sheetId, col: 1 })).values.map((v) => v.text)).toEqual(['10', '15']);
    // Editing a cell re-filters at once.
    await api.sheet.setCells({ sheetId, visible, edits: [{ row: 1, col: 0, input: 'Feb' }] });
    expect((await meta()).filter!.hiddenRows).toEqual([[1, 2]]);

    await api.sheet.filterSet({ sheetId, filter: null });
    expect((await meta()).filter).toBeUndefined();
    await api.sheet.undo({ workbookId });
    expect((await meta()).filter!.cols).toEqual([{ col: 0, hidden: ['Feb'] }]);
  });

  it('drops the filter when its header row is deleted and shifts filtered columns', async () => {
    const { api, sheetId, meta } = await table();
    await api.sheet.filterSet({ sheetId, filter: { rect: { r0: 0, c0: 0, r1: 3, c1: 2 }, cols: [{ col: 2, hidden: ['5'] }] } });
    await api.sheet.insert({ sheetId, axis: 'cols', at: 1, count: 1 });
    expect((await meta()).filter).toMatchObject({ rect: { c0: 0, c1: 3 }, cols: [{ col: 3, hidden: ['5'] }], hiddenRows: [[2, 2]] });
    await api.sheet.deleteSpan({ sheetId, axis: 'rows', at: 0, count: 1 });
    expect((await meta()).filter).toBeUndefined();
  });
});

describe('sheet objects in xlsx (mock)', () => {
  it('exports native charts and the autofilter', async () => {
    const { api, backend, workbookId, sheetId } = await table();
    await api.sheet.chartSet({ sheetId, chart: { id: 'c1', spec: { type: 'bar', range: 'A1:C4', title: 'Sales & costs' }, anchor: { r0: 1, c0: 5, r1: 14, c1: 11 } } });
    await api.sheet.filterSet({ sheetId, filter: { rect: { r0: 0, c0: 0, r1: 3, c1: 2 }, cols: [{ col: 0, hidden: ['Feb'] }] } });
    let written: Blob | string | undefined;
    vi.spyOn(backend.ctx.grants, 'write').mockImplementation((_id, data) => {
      written = data;
      return typeof data === 'string' ? data.length : data.size;
    });
    const grant = backend.ctx.grants.saveGrant('export', 'Chart test.xlsx');
    await (await api.sheet.export({ workbookId, format: 'xlsx', grantId: grant.grantId })).result;
    expect(written).toBeInstanceOf(Blob);
    const files = await unzip(new Uint8Array(await (written as Blob).arrayBuffer()));
    const text = (n: string) => new TextDecoder().decode(files.get(n));
    const chart = text('xl/charts/chart1.xml');
    expect(chart).toContain('<c:barChart>');
    expect(chart).toContain('<c:f>Sheet1!$B$2:$B$4</c:f>');
    expect(chart).toContain('<c:f>Sheet1!$A$2:$A$4</c:f>');
    expect(chart).toContain('Sales &amp; costs');
    expect(text('xl/drawings/drawing1.xml')).toContain('<xdr:col>5</xdr:col>');
    expect(text('[Content_Types].xml')).toContain('/xl/charts/chart1.xml');
    const sheet = text('xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<autoFilter ref="A1:C4"><filterColumn colId="0"><filters><filter val="Jan"/><filter val="Mar"/></filters></filterColumn></autoFilter>');
    expect(sheet).toMatch(/<row r="3"[^>]* hidden="1">/);
    expect(sheet).toContain('<drawing r:id="rId1"/>');
  });
});

describe('a suggested chart leaves the totals out (mock = desktop)', () => {
  it('by their headings, and by adding up what is before them', async () => {
    const { api, backend } = await mockApi();
    const wb = await api.sheet.workbookCreate({ workspaceId: backend.ctx.workspaceId(), parentId: null, title: 'Totals' });
    const sheetId = wb.sheets[0].id;
    const put = (rows: string[][], at: number) => api.sheet.setCells({ sheetId, visible: { r0: 0, c0: 0, r1: 20, c1: 8 }, edits: rows.flatMap((r, i) => r.map((input, c) => ({ row: at + i, col: c, input }))) });
    await put([['Category', 'Jan', 'Feb', 'Total', '% of budget'], ['Rent', '10', '11', '21', '1'], ['Food', '5', '6', '11', '1'], ['Total spent', '15', '17', '32', '1']], 0);
    const cell = (r: number, c: number) => ({ r0: r, c0: c, r1: r, c1: c });
    expect((await api.sheet.chartSuggest({ sheetId, rect: cell(1, 1) })).range).toBe('A1:C3');
    await put([['EXPENSES'], ['Rent', '100', '90', '95', '=SUM(C9:D9)', '=E9/2'], ['Food', '50', '40', '60', '=SUM(C10:D10)', '=E10/2'], ['Fun', '20', '5', '9', '=SUM(C11:D11)', '=E11/2']], 7);
    expect((await api.sheet.chartSuggest({ sheetId, rect: cell(9, 2) })).range).toBe('A9:D11');
  });
});
