/**
 * Dropdown lists and summaries on the browser backend: the cases of `crates/emp-sheets/tests/lists.rs`, so both apps
 * answer the same.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Rect, SheetList } from '@/backend/types';
import { mockApi } from '@/test/helpers';
import { firstPlan, gridOf, previewFormulas, summarySheet } from './engine/summary';
import { listFor, matching } from './cellList';

vi.setConfig({ testTimeout: 30_000 });

let started: ReturnType<typeof mockApi> | null = null;
const visible = { r0: 0, c0: 0, r1: 99, c1: 25 };
const rect = (r0: number, c0: number, r1: number, c1: number): Rect => ({ r0, c0, r1, c1 });

async function book() {
  const { api, backend } = await (started ??= mockApi());
  const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: backend.ctx.workspaceId(), parentId: null, title: 'Lists' });
  const id = sheets[0].id;
  const type = async (row: number, col: number, input: string, sheetId = id) => (await api.sheet.setCells({ sheetId, edits: [{ row, col, input }], visible })).errors?.[0]?.message;
  const show = async (row: number, col: number, sheetId = id) => (await api.sheet.getCell({ sheetId, row, col })).display;
  const values = async (row: number, col: number, sheetId = id) => (await api.sheet.listValues({ sheetId, row, col }))?.values ?? [];
  const lists = async (sheetId = id): Promise<SheetList[]> => (await api.sheet.getRange({ sheetId, rect: rect(0, 0, 0, 0) })).lists ?? [];
  const set = (r: Rect, list: Omit<SheetList, 'rect'> | null) => api.sheet.listSet({ sheetId: id, rects: [r], list });
  const undo = () => api.sheet.undo({ workbookId: page.id });
  return { api, page, id, type, show, values, lists, set, undo };
}

describe('dropdown lists', () => {
  it('refuse what is not in them and write a choice their own way', async () => {
    const b = await book();
    await b.set(rect(1, 0, 9, 0), { values: ['Food', 'Rent', 'Fun'], strict: true });
    expect(await b.type(1, 0, 'food ')).toBeUndefined();
    expect(await b.show(1, 0)).toBe('Food');
    expect(await b.type(2, 0, 'Grocries')).toBe('Choose one of: Food, Rent, Fun.');
    expect(await b.show(2, 0)).toBe('');
    expect(await b.type(2, 0, '="x"&1')).toBeUndefined();
    await b.set(rect(1, 0, 9, 0), { values: ['Food'], strict: false });
    expect(await b.type(3, 0, 'Travel')).toBeUndefined();
    await b.set(rect(0, 3, 0, 3), { values: ['5', '10', '1,000'], strict: true });
    expect(await b.type(0, 3, '1000')).toBeUndefined();
    expect(await b.type(0, 3, '7')).toContain('Choose one of');
  });

  it('read their choices from cells and follow those cells', async () => {
    const b = await book();
    const l = await b.api.sheet.add({ workbookId: b.page.id, name: 'My lists' });
    for (const [i, t] of ['Food', 'Rent', '', 'rent', 'Fun'].entries()) if (t) await b.type(i + 1, 0, t, l.id);
    await b.set(rect(1, 1, 5, 1), { range: "'My lists'!$A$2:$A$6", strict: true });
    expect(await b.values(1, 1)).toEqual(['Food', 'Rent', 'Fun']);
    await b.type(3, 0, 'Travel', l.id);
    expect(await b.values(1, 1)).toEqual(['Food', 'Rent', 'Travel', 'Fun']);
    await b.api.sheet.insert({ sheetId: l.id, axis: 'rows', at: 0, count: 2 });
    await b.api.sheet.insert({ sheetId: b.id, axis: 'rows', at: 0, count: 1 });
    expect(await b.values(1, 1)).toEqual([]);
    expect(await b.values(6, 1)).toHaveLength(4);
    expect((await b.lists())[0].range).toBe("'My lists'!$A$4:$A$8");
    await b.undo();
    await b.undo();
    expect((await b.lists())[0]).toMatchObject({ rect: rect(1, 1, 5, 1), range: "'My lists'!$A$2:$A$6" });
    await expect(b.set(rect(0, 0, 0, 0), { range: 'Nowhere!A1:A3', strict: true })).rejects.toMatchObject({ code: 'INVALID' });
    await expect(b.set(rect(0, 0, 0, 0), { values: [' '], strict: true })).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('go along with copy, fill, cut and undo', async () => {
    const b = await book();
    await b.set(rect(0, 0, 0, 0), { values: ['Yes', 'No'], strict: true });
    await b.type(0, 0, 'Yes');
    await b.api.sheet.fill({ sheetId: b.id, source: rect(0, 0, 0, 0), target: rect(0, 0, 4, 0), mode: 'copy' });
    expect(await b.values(4, 0)).toEqual(['Yes', 'No']);
    expect(await b.lists()).toHaveLength(1);
    await b.undo();
    expect(await b.values(4, 0)).toEqual([]);
    const { clip } = await b.api.sheet.copy({ sheetId: b.id, rect: rect(0, 0, 0, 0) });
    await b.api.sheet.paste({ sheetId: b.id, at: { row: 0, col: 3 }, clip, mode: 'all', visible });
    expect(await b.values(0, 3)).toEqual(['Yes', 'No']);
    await b.undo();
    expect(await b.values(0, 3)).toEqual([]);
    await b.api.sheet.paste({ sheetId: b.id, at: { row: 7, col: 7 }, clip, cutFrom: { sheetId: b.id, rect: rect(0, 0, 0, 0) }, mode: 'all', visible });
    expect(await b.values(0, 0)).toEqual([]);
    expect(await b.values(7, 7)).toEqual(['Yes', 'No']);
    await b.set(rect(7, 7, 7, 7), null);
    expect(await b.lists()).toEqual([]);
  });

  it('offer what goes on with the typed letters, and never swap a new word in a free list', () => {
    expect(matching(['Rent', 'Current', 'Food'], 'ren')).toEqual(['Rent', 'Current']);
    expect(listFor(['Food', 'Fun'], true, 'fu', '', false)).toEqual({ shown: ['Fun'], index: 0 });
    expect(listFor(['Food', 'Fun'], false, 'fu', '', false)).toEqual({ shown: ['Fun'], index: -1 });
    expect(listFor(['Food', 'Fun'], true, 'Fun', 'Fun', true).index).toBe(1);
  });
});

describe('summary of a table', () => {
  const rows = [
    ['Date', 'Category', 'Amount'],
    ['2026-01-05', 'Food', '10'],
    ['2026-01-20', 'Rent', '500'],
    ['2026-02-03', 'Food', '20'],
    ['2026-02-03', '', '7'],
    ['2026-03-01', 'Fun', '5'],
  ];
  async function filled() {
    const b = await book();
    await b.api.sheet.setCells({ sheetId: b.id, edits: rows.flatMap((row, r) => row.map((input, c) => ({ row: r, col: c, input: input || null }))), visible });
    return b;
  }

  it('adds up by category and month, stays live and is one undo step', async () => {
    const b = await filled();
    const t = await b.api.sheet.tableAt({ sheetId: b.id, rect: rect(2, 1, 2, 1) });
    expect(t.body).toEqual(rect(1, 0, 5, 2));
    expect(t.columns.map((c) => [c.name, c.kind])).toEqual([['Date', 'date'], ['Category', 'text'], ['Amount', 'number']]);
    const plan = firstPlan(t);
    expect(plan).toEqual({ rows: { col: 1, by: 'value' }, cols: { col: 0, by: 'month' }, show: 'sum', value: 2 });
    const name = (await b.api.sheet.workbookGet({ id: b.page.id })).sheets[0].name;
    const s = await b.api.sheet.add({ workbookId: b.page.id, name: 'Summary', afterId: b.id, content: summarySheet(t, name, plan) });
    const grid = async () => {
      const { cells } = await b.api.sheet.getRange({ sheetId: s.id, rect: rect(3, 0, 12, 6) });
      const out: Record<string, string> = {};
      cells.r.forEach((r, i) => (out[`${r}:${cells.c[i]}`] = cells.d[i]));
      return out;
    };
    let g = await grid();
    expect([g['4:1'], g['5:0'], g['5:1'], g['6:0'], g['7:0'], g['7:1']]).toEqual(['542.00', 'Food', '30.00', 'Fun', 'Rent', '500.00']);
    expect([g['3:2'], g['3:3'], g['3:4'], g['5:2'], g['5:3'], g['4:3']]).toEqual(['Jan 2026', 'Feb 2026', 'Mar 2026', '10.00', '20.00', '27.00']);
    expect(await b.show(1, 0, s.id)).toBe('Without 7.00 on rows that have no Category');
    // A new row below the table, with a new category in a new month.
    await b.api.sheet.setCells({ sheetId: b.id, edits: [['2026-05-01', 0], ['Gifts', 1], ['100', 2]].map(([input, col]) => ({ row: 6, col: col as number, input: String(input) })), visible });
    g = await grid();
    expect([g['4:1'], g['7:0'], g['7:1'], g['3:5'], g['7:5']]).toEqual(['642.00', 'Gifts', '100.00', 'May 2026', '100.00']);
    await b.undo();
    await b.undo();
    expect((await b.api.sheet.workbookGet({ id: b.page.id })).sheets).toHaveLength(1);
  });

  it('shows in the preview what the sheet will hold', async () => {
    const b = await filled();
    const t = await b.api.sheet.tableAt({ sheetId: b.id, rect: rect(0, 0, 0, 0) });
    const name = (await b.api.sheet.workbookGet({ id: b.page.id })).sheets[0].name;
    const run = async (formula: string | null) => gridOf((await b.api.sheet.eval({ workbookId: b.page.id, sheetId: b.id, formula: formula! })).value);
    const f = previewFormulas(t, name, firstPlan(t));
    expect(await run(f.rows)).toEqual([['Food'], ['Fun'], ['Rent']]);
    expect(await run(f.both)).toEqual([[10, 20, 0], [0, 0, 5], [500, 0, 0]]);
    expect(await run(f.byRow)).toEqual([[30], [5], [500]]);
    const count = previewFormulas(t, name, { rows: { col: 0, by: 'year' }, cols: null, show: 'count', value: null });
    expect(await run(count.byRow)).toEqual([[5]]);
    const avg = previewFormulas(t, name, { rows: { col: 1, by: 'value' }, cols: null, show: 'average', value: 2 });
    expect(await run(avg.byRow)).toEqual([[15], [5], [500]]);
    // The desktop sends an array another way.
    expect(gridOf({ t: 'a', v: { rows: 1, cols: 2, data: [{ t: 'n', v: 1 }, { t: '0' }] } })).toEqual([[1, null]]);
  });
});
