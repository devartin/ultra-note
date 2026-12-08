import { describe, expect, test } from 'vitest';
import type { PageMeta, SheetMeta } from '@/backend/types';
import { embedProblem, isBoxRange, pickRange, resolveRange, usedRange, visibleSheets } from './sheetRange';

const sheet = (id: string, name: string, maxRow: number, maxCol: number, hidden = false): SheetMeta => ({ id, name, hidden, frozen: { rows: 0, cols: 0 }, maxRow, maxCol, sortKey: id });

describe('spreadsheet sources name their data (walk-plain#12, SH-31)', () => {
  test('the used range covers the data: two columns and five rows → A1:B5', () => {
    expect(usedRange(sheet('a', 'Sales', 4, 1))).toBe('A1:B5');
    expect(usedRange(sheet('a', 'Empty', 0, 0))).toBe('A1:A1');
    expect(usedRange(sheet('a', 'Wide', 9, 27))).toBe('A1:AB10');
  });

  test('a range on the first sheet is stored plain; on another sheet it names the sheet', () => {
    expect(pickRange({ workbookId: 'w', sheetId: 'a', sheetName: 'Sales', range: 'a1:b5' })).toBe('A1:B5');
    expect(pickRange({ workbookId: 'w', sheetId: 'b', sheetName: 'Q2 plan', other: true, range: 'A1:C9' })).toBe("'Q2 plan'!A1:C9");
    // An empty field reads the used range.
    expect(pickRange({ workbookId: 'w', sheetId: 'b', sheetName: 'Costs', other: true, range: '', used: 'A1:B4' })).toBe('Costs!A1:B4');
  });

  test('a stored range finds its sheet by name, else the first visible sheet', () => {
    const sheets = [sheet('h', 'Hidden', 3, 1, true), sheet('a', 'Sales', 4, 1), sheet('b', 'Q2 plan', 9, 2)];
    expect(visibleSheets(sheets).map((s) => s.id)).toEqual(['a', 'b']);
    expect(resolveRange(sheets, "'Q2 plan'!A1:C9")).toEqual({ sheet: sheets[2], ref: 'A1:C9' });
    expect(resolveRange(sheets, 'A1:B5')).toEqual({ sheet: sheets[1], ref: 'A1:B5' });
  });

  test('a renamed sheet is found by its id; a removed or renamed-away sheet is never swapped for another', () => {
    const sheets = [sheet('a', 'Sheet1', 4, 1), sheet('b', 'Q2', 9, 2)];
    // Chosen on 'Q2 plan' (id b), since renamed to 'Q2': still that sheet.
    expect(resolveRange(sheets, "'Q2 plan'!A1:B3", 'b')).toEqual({ sheet: sheets[1], ref: 'A1:B3' });
    // Saved before sources kept the id: the name no longer matches, so it is missing, not Sheet1.
    expect(resolveRange(sheets, "'Q2 plan'!A1:B3")).toEqual({ sheet: undefined, ref: 'A1:B3', missing: 'Q2 plan' });
    // Removed: missing by name, or without a name when it was the first sheet.
    expect(resolveRange(sheets, 'Gone!A1:B5', 'z')).toEqual({ sheet: undefined, ref: 'A1:B5', missing: 'Gone' });
    expect(resolveRange(sheets, 'A1:B5', 'z')).toEqual({ sheet: undefined, ref: 'A1:B5', missing: '' });
    // A plain range saved without a sheet still reads the first sheet.
    expect(resolveRange(sheets, 'A1:B5').sheet).toBe(sheets[0]);
  });

  test('only a box range is a chart range', () => {
    for (const ok of ['A1:B5', 'a1:b5', '$A$1:$B$5', 'B2:AA100']) expect(isBoxRange(ok)).toBe(true);
    for (const bad of ['', 'A1', 'A:B', '1:5', 'A1:', 'Sheet1!A1:B2', 'hello']) expect(isBoxRange(bad)).toBe(false);
  });
});

describe('a spreadsheet embed says why it has nothing to show (review r3)', () => {
  const meta = (over: Partial<PageMeta> = {}): PageMeta => ({ id: 'w', title: 'Embed book', kind: 'sheet', parentId: null, ...over }) as PageMeta;
  const sheets = [sheet('a', 'Sheet1', 4, 1), sheet('b', 'Second', 2, 1)];

  test('a removed sheet is said, never swapped for the first sheet', () => {
    expect(embedProblem(meta(), sheets, 'A1:B2', 'b')).toBeNull();
    expect(embedProblem(meta(), sheets.slice(0, 1), 'A1:B2', 'b')).toEqual({ text: 'The sheet shown here isn’t in the spreadsheet any more.', action: 'Choose a sheet' });
    expect(embedProblem(meta(), sheets.slice(0, 1), 'Second!A1:B2', null)).toEqual({ text: 'The sheet “Second” isn’t in this spreadsheet any more.', action: 'Choose a sheet' });
    // Still reading the sheets: nothing is said yet.
    expect(embedProblem(meta(), null, 'A1:B2', 'b')).toBeUndefined();
    // No sheet chosen: the first sheet shows, without reading the sheets first.
    expect(embedProblem(meta(), null, '', null)).toBeNull();
  });

  test('a spreadsheet in Trash or deleted is said in words', () => {
    expect(embedProblem(undefined, null, '', null)).toBeUndefined();
    expect(embedProblem(null, null, 'A1:B2', 'b')).toEqual({ text: 'The spreadsheet shown here was deleted.', action: 'Change source' });
    expect(embedProblem(meta({ deletedAt: 1_796_000_000_000 }), null, 'A1:B2', 'b')).toEqual({ text: '“Embed book” is in Trash. Restore it to show it here.', action: 'Change source' });
  });
});
