/**
 * What people do in a sheet every day, on the browser backend: the same cases as the engine's own tests
 * (`crates/emp-sheets/tests/everyday.rs`), so both apps answer the same.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Rect } from '@/backend/types';
import { mockApi } from '@/test/helpers';
import { parseCell } from './engine/addr';

vi.setConfig({ testTimeout: 30_000 });

const visible = { r0: 0, c0: 0, r1: 99, c1: 25 };
const WHOLE = 1_048_575;

// One backend for the file (starting one takes a while); each test has its own spreadsheet.
let started: ReturnType<typeof mockApi> | null = null;

async function book(rows: string[][], opts: { dateFormat?: 'dmy' | 'mdy' } = {}) {
  const { api, backend } = await (started ??= mockApi());
  await api.settings.setVault({ patch: { dateFormat: opts.dateFormat ?? 'mdy' } });
  const { page, sheets } = await api.sheet.workbookCreate({ workspaceId: backend.ctx.workspaceId(), parentId: null, title: 'Everyday' });
  const sheetId = sheets[0].id;
  const put = async (at: string, values: string[][]) => {
    const o = parseCell(at)!;
    const edits = values.flatMap((row, r) => row.flatMap((v, c) => (v === '' ? [] : [{ row: o.r + r, col: o.c + c, input: v }])));
    if (!edits.length) return;
    const res = await api.sheet.setCells({ sheetId, edits, visible });
    expect(res.errors).toBeUndefined();
  };
  await put('A1', rows);
  const cell = (a1: string, id = sheetId) => {
    const p = parseCell(a1)!;
    return api.sheet.getCell({ sheetId: id, row: p.r, col: p.c });
  };
  const show = async (a1: string, id = sheetId) => (await cell(a1, id)).display;
  const input = async (a1: string, id = sheetId) => (await cell(a1, id)).input;
  const col = async (letter: string, from: number, to: number) => {
    const out: string[] = [];
    for (let r = from; r <= to; r++) out.push(await show(`${letter}${r}`));
    return out;
  };
  const typed = async (a1: string, text: string) => {
    await put(a1, [[text]]);
    return show(a1);
  };
  const undo = () => api.sheet.undo({ workbookId: page.id });
  return { api, page, sheetId, put, cell, show, input, col, typed, undo };
}

const rect = (r0: number, c0: number, r1: number, c1: number): Rect => ({ r0, c0, r1, c1 });

async function filtered() {
  const b = await book([
    ['Name', 'City', 'Amt'],
    ['a', 'Rome', '1'],
    ['b', 'Oslo', '2'],
    ['c', 'Rome', '4'],
    ['d', 'Oslo', '8'],
    ['e', 'Rome', '16'],
  ]);
  const meta = await b.api.sheet.filterSet({ sheetId: b.sheetId, filter: { rect: rect(0, 0, 5, 2), cols: [{ col: 1, hidden: ['Oslo'] }] } });
  expect(meta.filter?.hiddenRows).toEqual([[2, 2], [4, 4]]);
  return b;
}

describe('a filtered list: only the rows that show change or are copied', () => {
  it('clear, and one undo', async () => {
    const b = await filtered();
    await b.api.sheet.clear({ sheetId: b.sheetId, rects: [rect(1, 2, 5, 2)], what: 'contents' });
    expect(await b.col('C', 2, 6)).toEqual(['', '2', '', '8', '']);
    await b.undo();
    expect(await b.col('C', 2, 6)).toEqual(['1', '2', '4', '8', '16']);
  });

  it('styles', async () => {
    const b = await filtered();
    await b.api.sheet.setStyle({ sheetId: b.sheetId, rects: [rect(1, 2, 5, 2)], patch: { font: { b: true } } });
    const ids = await Promise.all(['C2', 'C3', 'C4', 'C5'].map(async (a) => (await b.cell(a)).styleId));
    expect(ids.map((x) => x !== 0)).toEqual([true, false, true, false]);
  });

  it('delete rows, in one undo step', async () => {
    const b = await filtered();
    await b.api.sheet.deleteSpan({ sheetId: b.sheetId, axis: 'rows', at: 1, count: 3 });
    expect(await b.col('A', 1, 5)).toEqual(['Name', 'b', 'd', 'e', '']);
    await b.undo();
    expect(await b.col('A', 1, 6)).toEqual(['Name', 'a', 'b', 'c', 'd', 'e']);
  });

  it('copy and paste, formulas from their own rows', async () => {
    const b = await filtered();
    const c = await b.api.sheet.copy({ sheetId: b.sheetId, rect: rect(1, 2, 5, 2) });
    expect(c.tsv.replace(/\r/g, '')).toBe('1\n4\n16');
    await b.api.sheet.paste({ sheetId: b.sheetId, at: { row: 0, col: 6 }, clip: c.clip, mode: 'all', visible });
    expect(await b.col('G', 1, 5)).toEqual(['1', '4', '16', '', '']);
    await b.put('D2', [['=C2*10'], ['=C3*10'], ['=C4*10'], ['=C5*10'], ['=C6*10']]);
    const f = await b.api.sheet.copy({ sheetId: b.sheetId, rect: rect(1, 3, 5, 3) });
    await b.api.sheet.paste({ sheetId: b.sheetId, at: { row: 10, col: 3 }, clip: f.clip, mode: 'all', visible });
    expect([await b.input('D11'), await b.input('D12'), await b.input('D13')]).toEqual(['=C11*10', '=C12*10', '=C13*10']);
  });

  it('fill', async () => {
    const b = await filtered();
    await b.api.sheet.fill({ sheetId: b.sheetId, source: rect(1, 2, 1, 2), target: rect(1, 2, 5, 2), mode: 'copy' });
    expect(await b.col('C', 2, 6)).toEqual(['1', '2', '1', '8', '1']);
    await b.put('D2', [['10'], [''], ['20']]);
    await b.api.sheet.fill({ sheetId: b.sheetId, source: rect(1, 3, 3, 3), target: rect(1, 3, 5, 3), mode: 'series' });
    expect(await b.col('D', 2, 6)).toEqual(['10', '', '20', '', '30']);
  });

  it('the status bar', async () => {
    const b = await filtered();
    const st = await b.api.sheet.selectionStats({ sheetId: b.sheetId, rects: [rect(1, 2, 5, 2)] });
    expect(st).toMatchObject({ sum: 21, count: 3, countA: 3, average: 7, max: 16 });
  });
});

describe('sorting keeps every row together', () => {
  const table = [['Name', 'Qty'], ['b', '2'], ['a', '5'], ['c', '1']];
  const by = (c: number, dir: 'asc' | 'desc' = 'asc') => [{ col: c, dir }];

  it('from a column header', async () => {
    const b = await book(table);
    const res = await b.api.sheet.sort({ sheetId: b.sheetId, rect: rect(0, 1, WHOLE, 1), keys: by(1), hasHeader: false });
    expect(await b.col('B', 1, 4)).toEqual(['Qty', '1', '2', '5']);
    expect(await b.col('A', 1, 4)).toEqual(['Name', 'c', 'b', 'a']);
    expect(res.sorted).toEqual(rect(1, 0, 3, 1));
  });

  it('with part of the table selected', async () => {
    const b = await book(table);
    await b.api.sheet.sort({ sheetId: b.sheetId, rect: rect(0, 1, 3, 1), keys: by(1), hasHeader: false });
    expect(await b.col('A', 1, 4)).toEqual(['Name', 'c', 'b', 'a']);
    const d = await book(table);
    await d.api.sheet.sort({ sheetId: d.sheetId, rect: rect(1, 1, 2, 1), keys: by(1, 'desc'), hasHeader: false });
    expect(await d.col('A', 1, 4)).toEqual(['Name', 'a', 'b', 'c']);
  });

  it('or only the column, when asked', async () => {
    const b = await book(table);
    await b.api.sheet.sort({ sheetId: b.sheetId, rect: rect(0, 1, WHOLE, 1), keys: by(1), hasHeader: false, only: true });
    expect(await b.col('B', 1, 4)).toEqual(['Qty', '1', '2', '5']);
    expect(await b.col('A', 1, 4)).toEqual(['Name', 'b', 'a', 'c']);
  });

  it('below a title', async () => {
    const b = await book([['My list', ''], ['', ''], ...table]);
    await b.api.sheet.sort({ sheetId: b.sheetId, rect: rect(0, 0, WHOLE, 0), keys: by(0), hasHeader: false });
    expect(await b.col('A', 1, 6)).toEqual(['My list', '', 'Name', 'a', 'b', 'c']);
    expect(await b.col('B', 3, 6)).toEqual(['Qty', '5', '2', '1']);
  });
});

describe('percent cells', () => {
  it('edit as a percentage and keep pasted numbers as they are', async () => {
    const b = await book([['6.25%', '0.055']]);
    expect(await b.input('A1')).toBe('6.25%');
    await b.api.sheet.setStyle({ sheetId: b.sheetId, rects: [rect(0, 1, 0, 1)], patch: { numFmt: '0.00%' } });
    expect(await b.input('B1')).toBe('5.5%');
    await b.api.sheet.paste({ sheetId: b.sheetId, at: { row: 0, col: 1 }, tsv: '0.055', mode: 'all', visible });
    expect(await b.show('B1')).toBe('5.50%');
  });

  it('replace takes percentages', async () => {
    const b = await book([['5%', '15']]);
    expect((await b.api.sheet.replace({ workbookId: b.page.id, query: '5', replacement: '7', matchCase: false, wholeCell: false })).count).toBe(2);
    expect([await b.show('A1'), await b.show('B1')]).toEqual(['7%', '17']);
    await b.api.sheet.replace({ workbookId: b.page.id, query: '7%', replacement: '9', matchCase: false, wholeCell: true });
    expect(await b.show('A1')).toBe('9%');
  });
});

describe('cut and paste moves', () => {
  const cut = async (b: Awaited<ReturnType<typeof book>>, from: Rect, at: { row: number; col: number }, to = b.sheetId) => {
    const c = await b.api.sheet.copy({ sheetId: b.sheetId, rect: from });
    await b.api.sheet.paste({ sheetId: to, at, clip: c.clip, mode: 'all', cutFrom: { sheetId: b.sheetId, rect: from }, visible });
  };

  it('the formula stays as it is and the ones that read it follow, in one undo step', async () => {
    const b = await book([['1', '2', '=A1+B1', '=C1*2']]);
    await cut(b, rect(0, 2, 0, 2), { row: 4, col: 4 });
    expect([await b.input('E5'), await b.show('E5')]).toEqual(['=A1+B1', '3']);
    expect([await b.input('D1'), await b.show('D1')]).toEqual(['=E5*2', '6']);
    expect(await b.input('C1')).toBe('');
    await b.undo();
    expect([await b.input('C1'), await b.input('E5'), await b.input('D1')]).toEqual(['=A1+B1', '', '=C1*2']);
  });

  it('to another sheet', async () => {
    const b = await book([['1', '2', '=A1+B1', '=C1*2'], ['10', '', '=SUM(A1:A2)']]);
    const s2 = await b.api.sheet.add({ workbookId: b.page.id });
    await cut(b, rect(0, 2, 0, 2), { row: 0, col: 0 }, s2.id);
    expect([await b.input('A1', s2.id), await b.show('A1', s2.id)]).toEqual(['=Sheet1!A1+Sheet1!B1', '3']);
    expect([await b.input('D1'), await b.show('D1')]).toEqual([`=${s2.name}!A1*2`, '6']);
    await cut(b, rect(0, 0, 1, 0), { row: 5, col: 1 }, s2.id);
    expect(await b.input('C2')).toBe(`=SUM(${s2.name}!B6:B7)`);
    expect(await b.input('A1', s2.id)).toBe('=B6+Sheet1!B1');
  });

  it('onto itself, one row down', async () => {
    const b = await book([['1'], ['2'], ['=A1+A2']]);
    await cut(b, rect(0, 0, 2, 0), { row: 1, col: 0 });
    expect([await b.input('A1'), await b.input('A2'), await b.input('A3'), await b.input('A4')]).toEqual(['', '1', '2', '=A2+A3']);
    expect(await b.show('A4')).toBe('3');
  });
});

describe('formats that follow a formula', () => {
  it('dates', async () => {
    const b = await book([['1/15/2026', '2/15/2026', '7']], { dateFormat: 'mdy' });
    const jan = await b.show('A1');
    expect(jan).toBe('1/15/2026');
    expect(await b.typed('D1', '=A1')).toBe(jan);
    expect(await b.typed('D2', '=A1+30')).toBe('2/14/2026');
    expect(await b.typed('D3', '=A1-C1')).toBe('1/8/2026');
    expect(await b.typed('D4', '=MAX(A1:B1)')).toBe('2/15/2026');
    expect(await b.typed('D5', '=IF(1,A1,B1)')).toBe(jan);
    expect(await b.typed('D6', '=B1-A1')).toBe('31');
  });

  it('money and percentages', async () => {
    const b = await book([['Rent', '$100.00', '50%', '3'], ['Food', '$25.00', '', '4']]);
    expect(await b.typed('F1', '=B1*2')).toBe('$200.00');
    expect(await b.typed('F2', '=SUM(B1:B2)')).toBe('$125.00');
    expect(await b.typed('F3', '=B1*C1')).toBe('$50.00');
    expect(await b.typed('F5', '=C1/2')).toBe('25%');
    expect(await b.typed('F7', '=VLOOKUP("Food",A1:B2,2,FALSE)')).toBe('$25.00');
    expect(await b.typed('F8', '=B1/B2')).toBe('4');
    expect(await b.typed('F9', '=D1*C1')).toBe('1.5');
    expect(await b.typed('F10', '=COUNT(B1:B2)')).toBe('2');
  });
});

describe('filling dates and quarters', () => {
  const fill = async (rows: string[], n: number) => {
    const b = await book(rows.map((r) => [r]), { dateFormat: 'mdy' });
    const last = rows.length - 1;
    await b.api.sheet.fill({ sheetId: b.sheetId, source: rect(0, 0, last, 0), target: rect(0, 0, last + n, 0), mode: 'series' });
    return Promise.all(Array.from({ length: n }, (_, i) => b.input(`A${last + 2 + i}`)));
  };

  it('stays on the same day of the month', async () => {
    expect(await fill(['1/1/2026', '2/1/2026'], 4)).toEqual(['2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01']);
    expect(await fill(['1/31/2026', '2/28/2026'], 3)).toEqual(['2026-03-31', '2026-04-30', '2026-05-31']);
    expect(await fill(['11/30/2026', '12/30/2026'], 3)).toEqual(['2027-01-30', '2027-02-28', '2027-03-30']);
    expect(await fill(['1/1/2026', '1/1/2027'], 3)).toEqual(['2028-01-01', '2029-01-01', '2030-01-01']);
    expect(await fill(['1/2/2026', '1/16/2026'], 3)).toEqual(['2026-01-30', '2026-02-13', '2026-02-27']);
    expect(await fill(['1/31/2026'], 1)).toEqual(['2026-02-01']);
  });

  it('quarters go round', async () => {
    expect(await fill(['Q3'], 3)).toEqual(['Q4', 'Q1', 'Q2']);
    expect(await fill(['Q1', 'Q2'], 3)).toEqual(['Q3', 'Q4', 'Q1']);
    expect(await fill(['Q7'], 2)).toEqual(['Q8', 'Q9']);
    expect(await fill(['Mon', 'Wed'], 2)).toEqual(['Fri', 'Sun']);
  });
});

describe('typed dates follow the date setting', () => {
  it('day first', async () => {
    const b = await book([['3/4/2026', '26/11/2026', '11/26/2026', '3/4']], { dateFormat: 'dmy' });
    expect(await Promise.all(['A1', 'B1', 'C1', 'D1'].map((a) => b.input(a)))).toEqual(['2026-04-03', '2026-11-26', '2026-11-26', '3/4']);
    expect(await b.show('A1')).toBe('3/4/2026');
    // A date already there keeps its day when the setting changes.
    await b.api.settings.setVault({ patch: { dateFormat: 'mdy' } });
    await b.put('A2', [['3/4/2026']]);
    expect([await b.input('A1'), await b.input('A2')]).toEqual(['2026-04-03', '2026-03-04']);
  });

  it('month names without a year', async () => {
    const b = await book([['Jan 5', '5 Jan', 'Nov 2026', 'May', 'Jan 45']]);
    expect(await Promise.all(['A1', 'B1', 'C1', 'D1', 'E1'].map((a) => b.input(a)))).toEqual(['2026-01-05', '2026-01-05', '2026-11-01', 'May', 'Jan 45']);
    expect(await Promise.all(['A1', 'B1', 'C1'].map((a) => b.show(a)))).toEqual(['Jan 5', '5 Jan', 'Nov 2026']);
  });
});

describe('one block over several times its size', () => {
  it('repeats, in one undo step', async () => {
    const b = await book([['1', '2', '=A1+B1', '=A1*B1'], ['3', '4'], ['5', '6'], ['7', '8']]);
    const c = await b.api.sheet.copy({ sheetId: b.sheetId, rect: rect(0, 2, 0, 3) });
    const res = await b.api.sheet.paste({ sheetId: b.sheetId, at: { row: 1, col: 2 }, clip: c.clip, over: rect(1, 2, 3, 3), mode: 'all', visible });
    expect(res.pasted).toEqual(rect(1, 2, 3, 3));
    expect(await b.col('C', 1, 4)).toEqual(['3', '7', '11', '15']);
    expect(await b.input('D4')).toBe('=A4*B4');
    await b.undo();
    expect(await b.col('C', 1, 4)).toEqual(['3', '', '', '']);
    const d = await b.api.sheet.copy({ sheetId: b.sheetId, rect: rect(0, 0, 1, 1) });
    const once = await b.api.sheet.paste({ sheetId: b.sheetId, at: { row: 0, col: 9 }, clip: d.clip, over: rect(0, 9, 4, 10), mode: 'all', visible });
    expect(once.pasted).toEqual(rect(0, 9, 1, 10));
  });
});

describe('totals, merges, codes and charts', () => {
  it('a number added above a total is in the total', async () => {
    const b = await book([['1'], ['2'], ['3'], ['=SUM(A1:A3)']]);
    await b.api.sheet.insert({ sheetId: b.sheetId, axis: 'rows', at: 3, count: 1 });
    await b.put('A4', [['10']]);
    expect([await b.input('A5'), await b.show('A5')]).toEqual(['=SUM(A1:A4)', '16']);
    await b.undo();
    expect([await b.input('A5'), await b.show('A4')]).toEqual(['=SUM(A1:A3)', '']);
    const gap = await book([['1'], ['2'], [''], [''], ['=SUM(A1:A2)']]);
    await gap.put('A4', [['10']]);
    expect(await gap.input('A5')).toBe('=SUM(A1:A2)');
  });

  it('merging keeps the first value only', async () => {
    const b = await book([['10', '20', '30', '', '=SUM(A1:C1)']]);
    await b.api.sheet.merge({ sheetId: b.sheetId, rect: rect(0, 0, 0, 2), merge: true });
    expect(await b.show('E1')).toBe('10');
    await b.undo();
    expect(await b.show('E1')).toBe('60');
  });

  it('ZIP codes and long numbers keep their digits when pasted', async () => {
    const b = await book([]);
    await b.api.sheet.paste({ sheetId: b.sheetId, at: { row: 0, col: 0 }, tsv: 'Zip\tCard\tAmount\n02134\t12345678901234567890\t0.5\n10001\t1\t0', mode: 'all', visible });
    expect(await b.col('A', 2, 3)).toEqual(['02134', '10001']);
    expect((await b.cell('A3')).kind).toBe(2);
    expect(await b.show('B2')).toBe('12345678901234567890');
    expect([(await b.cell('C2')).kind, (await b.cell('C3')).kind]).toEqual([1, 1]);
    expect(await b.typed('A5', '007')).toBe('7');
  });

  it('a chart leaves out a column of words', async () => {
    const all = [['Category', 'Group', 'Planned', 'Actual'], ['Rent', 'Needs', '1500', '1500'], ['Food', 'Needs', '450', '480'], ['Fun', 'Wants', '150', '110']];
    for (const n of [2, 3]) {
      const b = await book(all.slice(0, n + 1));
      const spec = await b.api.sheet.chartSuggest({ sheetId: b.sheetId, rect: rect(0, 0, n, 3) });
      const data = await b.api.sheet.chartData({ sheetId: b.sheetId, spec });
      expect(data.series.map((s) => s.name)).toEqual(['Planned', 'Actual']);
      expect(data.categories).toEqual(['Rent', 'Food', 'Fun'].slice(0, n));
    }
  });
});
