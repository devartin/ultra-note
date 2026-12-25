import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import { monthsApart, seriesOf } from './series';

describe('a single date goes on as it shows (mock = crates/emp-sheets/src/workbook/fill.rs)', () => {
  it('by month, by year, by day', () => {
    expect([monthsApart('mmm yyyy'), monthsApart('yyyy'), monthsApart('yyyy-mm-dd'), monthsApart('h:mm'), monthsApart('0.00')]).toEqual([1, 12, 0, 0, null]);
    const jan31 = '2026-01-31';
    expect(seriesOf(['46053'], 1)?.(1)).toBe('46081'); // Feb 28
    expect(seriesOf(['46053'], 0)?.(1)).toBe('46054');
    expect(seriesOf([jan31], null)).toBeDefined();
  });
});

describe('loan and return functions take a format of their own', () => {
  it('cents, or the money of what they read; percent for rates', async () => {
    const { api, backend } = await mockApi();
    const wb = await api.sheet.workbookCreate({ workspaceId: backend.ctx.workspaceId(), parentId: null, title: 'Loan' });
    const sheetId = wb.sheets[0].id;
    const visible = { r0: 0, c0: 0, r1: 9, c1: 4 };
    const put = (row: number, col: number, input: string) => api.sheet.setCells({ sheetId, visible, edits: [{ row, col, input }] });
    await put(0, 0, '$300,000.00');
    for (const [r, v] of ['-100', '60', '70'].entries()) await put(r, 2, v);
    await put(0, 1, '=PMT(0.05/12,360,-300000)');
    await put(1, 1, '=PMT(5%/12,360,-A1)');
    await put(2, 1, '=IRR(C1:C3)');
    const show = async (row: number) => (await api.sheet.getCell({ sheetId, row, col: 1 })).display;
    expect([await show(0), await show(1), await show(2)]).toEqual(['1,610.46', '$1,610.46', '18.88%']);
  });
});
