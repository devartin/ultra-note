/** The Sum key (reported: with four amounts selected it opened `=SUM()` over the first one, and Enter kept it). */
import { describe, expect, it } from 'vitest';
import { cellName, parseRect } from './engine/addr';
import { planName, planSum } from './autoSum';

function grid(cells: Record<string, string>, selected: string) {
  const rect = parseRect(selected)!;
  let r = 0;
  let c = 0;
  for (const k of Object.keys(cells)) {
    const p = parseRect(k)!;
    r = Math.max(r, p.r0);
    c = Math.max(c, p.c0);
  }
  return {
    primary: rect,
    active: { r: rect.r0, c: rect.c0 },
    extent: { r, c },
    cell: (rr: number, cc: number) => {
      const v = cells[cellName(rr, cc)];
      return v === undefined ? undefined : { k: /^[\d.]+$/.test(v) ? 1 : 2 };
    },
  };
}
const plan = (cells: Record<string, string>, selected: string, fn?: string) => planName(planSum(grid(cells, selected), fn));
const amounts = { B11: 'Expenses', B12: '2150', B13: '210', B14: '680', B15: '320' };

describe('Sum', () => {
  it('goes under the selected cells, never over a number', () => {
    expect(plan(amounts, 'B12:B15')).toBe('B16 =SUM(B12:B15)');
    expect(plan({ ...amounts, B16: 'note' }, 'B12:B15')).toBe('B17 =SUM(B12:B15)');
    expect(plan(amounts, 'B12:B16')).toBe('B16 =SUM(B12:B15)');
    expect(plan(amounts, 'B12:B14', 'AVERAGE')).toBe('B16 =AVERAGE(B12:B14)');
  });
  it('goes beside a selected row, and under each selected column', () => {
    expect(plan({ A1: '1', B1: '2', C1: '3' }, 'A1:C1')).toBe('D1 =SUM(A1:C1)');
    expect(plan({ A1: '1', B1: '2', A2: '3', B2: '4' }, 'A1:B2')).toBe('A3 =SUM(A1:A2) B3 =SUM(B1:B2)');
    expect(plan({ A1: 'Rent', B1: '2', A2: 'Food', B2: '4' }, 'A1:B2')).toBe('B3 =SUM(B1:B2)');
  });
  it('from one cell adds up the numbers above it, or before it', () => {
    expect(plan(amounts, 'B16')).toBe('B16 =SUM(B12:B15)');
    expect(plan({ A1: '1', B1: '2' }, 'C1')).toBe('C1 =SUM(A1:B1)');
    expect(plan(amounts, 'B13')).toBe('B16 =SUM(B12:B15)');
  });
  it('with nothing near, waits between the brackets for the cells', () => {
    expect(planSum(grid({}, 'D5'))).toEqual({ at: { r: 4, c: 3 }, text: '=SUM()', caret: 5 });
  });
});
