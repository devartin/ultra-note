/** Every spreadsheet tool that left the toolbar is found in the palette by its own name and by Excel's word for it. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/features/settings/reauthStore', () => ({ ensureReauth: vi.fn(), withReauth: vi.fn() }));

import { expectFindable } from '@/features/search/findable';
import { commands } from './commands';

describe('spreadsheet commands', () => {
  it('are found by the words people use', () => {
    expectFindable(
      [
        ['strikethrough', 'sheet.font.s'],
        ['wrap text', 'sheet.wrap'],
        ['merge cells', 'sheet.merge'],
        ['align right', 'sheet.align.right'],
        ['conditional formatting', 'sheet.colorRules'],
        ['freeze panes', 'sheet.freezeTop'],
        ['freeze the first column', 'sheet.freezeFirst'],
        ['fewer decimals', 'sheet.fewerDecimals'],
        ['format as currency', 'sheet.format.currency'],
        ['autofilter', 'sheet.filter'],
        ['show all rows', 'sheet.showAllRows'],
        ['insert row above', 'sheet.rowAbove'],
        ['paste values', 'sheet.pasteValues'],
        ['borders all', 'sheet.border.all'],
        ['named ranges', 'sheet.names'],
        ['export to excel', 'sheet.exportExcel'],
        ['insert a csv', 'sheet.csv'],
        ['rename this sheet', 'sheet.rename'],
        ['show every tool', 'sheet.everyTool'],
        ['average', 'sheet.average'],
        ['autosum', 'sheet.sum'],
        ['hide this sheet', 'sheet.hide'],
        ['fit columns', 'sheet.fitCols'],
        ['dropdown list', 'sheet.list'],
        ['data validation', 'sheet.list'],
        ['pivot', 'sheet.summary'],
        ['summarize', 'sheet.summary'],
        ['total by category', 'sheet.summary'],
      ],
      { commands },
    );
  });
  it('keep few in the resting list, and never share an id', () => {
    expect(commands.filter((c) => !c.searchOnly).length).toBeLessThanOrEqual(5);
    expect(new Set(commands.map((c) => c.id)).size).toBe(commands.length);
  });
});
