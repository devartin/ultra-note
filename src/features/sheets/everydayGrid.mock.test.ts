/**
 * The grid itself on everyday jobs (audit of 1.0): what a key press or a menu item sends and what is selected after it.
 * The backend's side of the same jobs is in `everyday.mock.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Rect } from '@/backend/types';
import type { CellData, GridController } from './GridController';

vi.setConfig({ testTimeout: 30_000 });

const said: { title: string; action?: { label: string; onClick: () => void } }[] = [];

vi.mock('@/backend', async (orig) => {
  const real = await orig<typeof import('@/backend')>();
  const { mockApi } = await import('@/test/helpers');
  const { api } = await mockApi();
  return { ...real, api, default: api };
});
vi.mock('@/stores/toasts', () => {
  const say = (title: string, o: object = {}) => {
    said.push({ title, ...o });
    return 'id';
  };
  return { notify: { success: say, info: say, warning: say, error: say, fromError: (e: Error, t: string) => say(`${t}: ${e.message}`), undo: say, dismiss: () => 'id' } };
});

const visible = { r0: 0, c0: 0, r1: 99, c1: 25 };
const rect = (r0: number, c0: number, r1: number, c1: number): Rect => ({ r0, c0, r1, c1 });

async function open(rows: string[][]) {
  const { api } = await import('@/backend');
  const { GridController: Grid } = await import('./GridController');
  const [ws] = await api.workspace.list();
  const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: ws.id, parentId: null, title: 'Grid' });
  const sheetId = sheets[0].id;
  const edits = rows.flatMap((row, r) => row.flatMap((v, c) => (v === '' ? [] : [{ row: r, col: c, input: v }])));
  if (edits.length) await api.sheet.setCells({ sheetId, visible, edits });
  const ctrl = new Grid(page.id, sheetId);
  await ctrl.load();
  await vi.waitFor(() => expect(ctrl.isLoaded(0, 0)).toBe(true));
  const input = async (r: number, c: number) => (await api.sheet.getCell({ sheetId, row: r, col: c })).input;
  const col = async (c: number, n: number) => Promise.all(Array.from({ length: n }, (_, r) => api.sheet.getCell({ sheetId, row: r, col: c }).then((x) => x.display)));
  return { api, ctrl, sheetId, input, col };
}

const type = (ctrl: GridController, text: string) => ctrl.beginEdit({ mode: 'enter', text });

/** A copy (or cut) as the browser's clipboard event does it, once the backend has answered. */
async function copy(ctrl: GridController, r: Rect, cut = false) {
  ctrl.selectRect(r);
  const data = new Map<string, string>();
  ctrl.onCopy({ clipboardData: { setData: (k: string, v: string) => data.set(k, v) }, preventDefault: () => undefined } as unknown as ClipboardEvent, cut);
  await vi.waitFor(() => expect(ctrl.hasInternalClip()).toBe(true));
  return data.get('text/plain') ?? '';
}

async function filtered() {
  const g = await open([['Name', 'City', 'Amt'], ['a', 'Rome', '1'], ['b', 'Oslo', '2'], ['c', 'Rome', '4'], ['d', 'Oslo', '8'], ['e', 'Rome', '16']]);
  await g.api.sheet.filterSet({ sheetId: g.sheetId, filter: { rect: rect(0, 0, 5, 2), cols: [{ col: 1, hidden: ['Oslo'] }] } });
  await g.ctrl.refreshMeta();
  expect(g.ctrl.rows.isFiltered(2)).toBe(true);
  return g;
}

beforeEach(() => void said.splice(0));

describe('a filtered list', () => {
  it('⌘↵ and Delete leave the hidden rows alone, and Copy leaves them out', async () => {
    const g = await filtered();
    expect(await copy(g.ctrl, rect(1, 2, 5, 2))).toBe('1\r\n4\r\n16');
    g.ctrl.selectRect(rect(1, 2, 5, 2));
    type(g.ctrl, '7');
    await g.ctrl.commitEdit(null, { fillSelection: true });
    expect(await g.col(2, 6)).toEqual(['Amt', '7', '2', '7', '8', '7']);
    g.ctrl.selectRect(rect(1, 2, 5, 2));
    const cleared = g.ctrl.clear('contents');
    // The hidden cells aren't even blanked on screen meanwhile.
    expect(g.ctrl.cell(2, 2)?.d).toBe('2');
    await cleared;
    expect(await g.col(2, 6)).toEqual(['Amt', '', '2', '', '8', '']);
    expect(g.ctrl.rowsIn(rect(1, 0, 5, 0))).toBe(3);
  });

  it('merging over hidden rows is refused, in words', async () => {
    const g = await filtered();
    g.ctrl.selectRect(rect(1, 2, 5, 2));
    await g.ctrl.merge(true);
    expect(said.map((s) => s.title)).toEqual(['Turn the filter off to merge these cells']);
    expect(g.ctrl.mergeAsk).toBeNull();
  });
});

describe('sorting from a column header', () => {
  it('keeps the rows together, says so, and offers to sort only the column', async () => {
    const g = await open([['Name', 'Qty'], ['b', '2'], ['a', '5'], ['c', '1']]);
    g.ctrl.selectCols(1, 1);
    await g.ctrl.sort('asc');
    expect(await g.col(0, 4)).toEqual(['Name', 'c', 'b', 'a']);
    expect(await g.col(1, 4)).toEqual(['Qty', '1', '2', '5']);
    expect(said[0]?.title).toBe('Sorted the whole table by “Qty”');
    expect(said[0]?.action?.label).toBe('Sort only this column');
    said[0]?.action?.onClick();
    await vi.waitFor(async () => expect(await g.col(0, 4)).toEqual(['Name', 'b', 'a', 'c']));
    await vi.waitFor(async () => expect(await g.col(1, 4)).toEqual(['Qty', '1', '2', '5']));
  });

  it('says nothing when the whole table or one cell was selected', async () => {
    const g = await open([['Name', 'Qty'], ['b', '2'], ['a', '5']]);
    g.ctrl.selectRect(rect(0, 0, 2, 1), { r: 0, c: 1 });
    await g.ctrl.sort('desc');
    g.ctrl.select({ r: 1, c: 1 });
    await g.ctrl.sort('asc');
    expect(await g.col(0, 3)).toEqual(['Name', 'b', 'a']);
    expect(said).toEqual([]);
  });
});

describe('percent cells', () => {
  it('5.5 typed over 6.25% is 5.5%, for each cell of a filled selection too', async () => {
    const g = await open([['6.25%', '10']]);
    expect(g.ctrl.activeStyle.numFmt).toContain('%');
    type(g.ctrl, '5.5');
    await g.ctrl.commitEdit('right');
    expect(await g.input(0, 0)).toBe('5.5%');
    g.ctrl.selectRect(rect(0, 0, 0, 1));
    type(g.ctrl, '7');
    await g.ctrl.commitEdit(null, { fillSelection: true });
    expect([await g.input(0, 0), await g.input(0, 1)]).toEqual(['7%', '7']);
    // A formula, and a percentage written out, are taken as they are.
    g.ctrl.select({ r: 0, c: 0 });
    type(g.ctrl, '0.5%');
    await g.ctrl.commitEdit(null);
    expect(await g.input(0, 0)).toBe('0.5%');
  });
});

describe('pasting', () => {
  it('a cut moves the formula and what reads it; one undo brings it back', async () => {
    const g = await open([['1', '2', '=A1+B1', '=C1*2']]);
    const tsv = await copy(g.ctrl, rect(0, 2, 0, 2), true);
    g.ctrl.select({ r: 4, c: 4 });
    await g.ctrl.pasteText(tsv, undefined);
    expect([await g.input(4, 4), await g.input(0, 3), await g.input(0, 2)]).toEqual(['=A1+B1', '=E5*2', '']);
    await g.ctrl.undo();
    expect([await g.input(4, 4), await g.input(0, 3), await g.input(0, 2)]).toEqual(['', '=C1*2', '=A1+B1']);
  });

  it('a copied row fills every selected row', async () => {
    const g = await open([['1', '2', '=A1+B1', '=A1*B1'], ['3', '4'], ['5', '6'], ['7', '8']]);
    const tsv = await copy(g.ctrl, rect(0, 2, 0, 3));
    g.ctrl.selectRect(rect(1, 2, 3, 3));
    await g.ctrl.pasteText(tsv, undefined);
    expect(await g.col(2, 4)).toEqual(['3', '7', '11', '15']);
    expect(await g.input(3, 3)).toBe('=A4*B4');
    expect(g.ctrl.primary).toEqual(rect(1, 2, 3, 3));
    await g.ctrl.undo();
    expect(await g.col(2, 4)).toEqual(['3', '', '', '']);
  });
});

describe('merging', () => {
  it('asks when values would go, and not when only the first is filled', async () => {
    const g = await open([['Title', 'x', 'y'], ['Only', '', '']]);
    g.ctrl.selectRect(rect(0, 0, 0, 2));
    await g.ctrl.merge(true);
    expect(g.ctrl.mergeAsk).toMatchObject({ lost: 2 });
    await g.ctrl.answerMerge(false);
    expect(await g.input(0, 1)).toBe('x');
    await g.ctrl.merge(true);
    await g.ctrl.answerMerge(true);
    expect(await g.input(0, 1)).toBe('');
    g.ctrl.selectRect(rect(1, 0, 1, 2));
    await g.ctrl.merge(true);
    expect(g.ctrl.mergeAsk).toBeNull();
    await vi.waitFor(() => expect(g.ctrl.mergeAt(1, 1)).toEqual(rect(1, 0, 1, 2)));
  });
});

describe('hiding rows and columns', () => {
  it('hides, steps over them, and shows them again from beside them', async () => {
    const g = await open([['a', 'b', 'c', 'd']]);
    g.ctrl.selectCols(1, 2);
    await g.ctrl.hide('cols');
    expect([0, 1, 2, 3].map((c) => g.ctrl.cols.size(c) > 0)).toEqual([true, false, false, true]);
    g.ctrl.select({ r: 0, c: 0 });
    g.ctrl.move(0, 1);
    expect(g.ctrl.active).toEqual({ r: 0, c: 3 });
    // They are still hidden after a reload, and the column beside them offers them.
    await g.ctrl.reloadSheet();
    expect(g.ctrl.cols.isFolded(1)).toBe(true);
    g.ctrl.selectCols(3, 3);
    expect(g.ctrl.hiddenNear('cols')).toEqual([1, 2]);
    await g.ctrl.unhide('cols');
    expect(g.ctrl.cols.foldedCount).toBe(0);
    expect(g.ctrl.hiddenNear('cols')).toEqual([]);
  });

  it('never hides everything', async () => {
    const g = await open([['a']]);
    g.ctrl.selectCols(0, 16_383);
    await g.ctrl.hide('cols');
    expect(g.ctrl.cols.foldedCount).toBe(0);
    expect(said).toHaveLength(1);
  });
});

describe('row heights follow the text', () => {
  // Stands in for the canvas: 10 px a character, 20 px a line.
  const measure = (cd: CellData, w: number) => {
    const lines = cd.d.split('\n').reduce((n, t) => n + Math.max(1, Math.ceil((t.length * 10) / w)), 0);
    return lines > 1 ? lines * 20 + 8 : 0;
  };

  it('grows for wrapped and multi-line text, shrinks back, and leaves a height someone set', async () => {
    const g = await open([['This is a long note that should wrap'], ['line1\nline2'], ['short']]);
    g.ctrl.textHeight = measure;
    g.ctrl.refitRows();
    expect([0, 1, 2].map((r) => g.ctrl.rows.size(r))).toEqual([24, 48, 24]);
    g.ctrl.select({ r: 0, c: 0 });
    await g.ctrl.applyStyle({ align: { wrap: true } });
    expect(g.ctrl.rows.size(0)).toBe(4 * 20 + 8);
    // A wider column needs fewer lines.
    await g.ctrl.resize('cols', [0], 200);
    expect(g.ctrl.rows.size(0)).toBe(2 * 20 + 8);
    // A height someone set stays, also when it is the usual one.
    await g.ctrl.resize('rows', [0], 24);
    g.ctrl.refitRows();
    expect(g.ctrl.rows.size(0)).toBe(24);
    await g.ctrl.resize('rows', [0], 'auto');
    expect(g.ctrl.rows.size(0)).toBe(2 * 20 + 8);
    type(g.ctrl, 'x');
    await g.ctrl.commitEdit(null);
    expect(g.ctrl.rows.size(0)).toBe(24);
  });

  it('keeps the row at the top of the view in place when a row above it grows', async () => {
    const g = await open([['a'], ['b'], ...Array.from({ length: 60 }, (_, i) => [String(i)])]);
    let top = 480;
    g.ctrl.scrollTo = (_l, t) => void (top = t);
    g.ctrl.setViewport({ width: 800, height: 400, scrollTop: 480 });
    g.ctrl.textHeight = measure;
    const { api } = g;
    await api.sheet.setCells({ sheetId: g.sheetId, visible, edits: [{ row: 0, col: 0, input: 'one\ntwo\nthree' }] });
    g.ctrl.invalidate(rect(0, 0, 0, 0));
    await vi.waitFor(() => expect(g.ctrl.rows.size(0)).toBe(68));
    await vi.waitFor(() => expect(top).toBe(480 + 44));
  });
});

describe('what a screen reader hears', () => {
  it('value, formula, empty, error, range', async () => {
    const { selectionText } = await import('./cellText');
    const g = await open([['$1,200.50', '', '', '=1/0']]);
    g.ctrl.select({ r: 0, c: 1 });
    type(g.ctrl, '=A1*2');
    await g.ctrl.commitEdit(null);
    const at = async (r: Rect) => {
      g.ctrl.selectRect(r);
      await g.ctrl.refreshActive();
      return selectionText(g.ctrl);
    };
    expect(await at(rect(0, 0, 0, 0))).toBe('A1, $1,200.50');
    expect(await at(rect(0, 1, 0, 1))).toMatch(/^B1, \$2,401(\.00)?, formula$/);
    expect(await at(rect(0, 2, 0, 2))).toBe('C1, empty');
    expect(await at(rect(0, 3, 0, 3))).toMatch(/^D1, error #DIV\/0!, The formula divides by zero/);
    expect(await at(rect(0, 0, 3, 1))).toBe('A1 to B4, 8 cells, A1, $1,200.50');
    g.ctrl.selectCols(1, 1);
    await g.ctrl.refreshActive();
    expect(selectionText(g.ctrl)).toMatch(/^Column B, B1, /);
  });
});

describe('the Currency key', () => {
  it('uses the workspace’s own currency', async () => {
    const { currencyFormat, isCurrencyFormat } = await import('./numberEntry');
    const { formatValue } = await import('./engine/numfmt');
    expect(currencyFormat('USD')).toBe('$#,##0.00');
    expect(formatValue(20, currencyFormat('EUR')).text).toBe('€20.00');
    expect(formatValue(1500, currencyFormat('JPY')).text).toBe('¥1,500');
    expect(formatValue(20, currencyFormat('CHF')).text).toBe('CHF 20.00');
    for (const c of ['USD', 'EUR', 'GBP', 'CHF', 'INR']) expect(isCurrencyFormat(currencyFormat(c))).toBe(true);
    expect(isCurrencyFormat('0.00%')).toBe(false);
    expect(isCurrencyFormat('[$-409]d-mmm-yy')).toBe(false);
  });
});
