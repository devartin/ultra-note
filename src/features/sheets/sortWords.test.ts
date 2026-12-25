import { describe, expect, it, vi } from 'vitest';

vi.mock('@/features/settings/reauthStore', () => ({ ensureReauth: vi.fn(), withReauth: vi.fn() }));

import type { GridController } from './GridController';
import { sortWordsOf } from './sheetActions';

/** A column of cells: numbers, "text", or [number, format]; the whole column is picked unless a row is given. */
function column(cells: (number | string | null | [number, string])[], row?: number): GridController {
  const formats = ['', ...cells.flatMap((c) => (Array.isArray(c) ? [c[1]] : []))];
  return {
    active: { r: row ?? 0, c: 0 },
    primary: { r0: row ?? 0, c0: 0, r1: row ?? 1_048_575, c1: 0 },
    cell: (r: number) => {
      const c = cells[r];
      if (c === undefined || c === null) return undefined;
      return Array.isArray(c) ? { d: '', k: 1, f: 0, s: formats.indexOf(c[1]) } : { d: '', k: typeof c === 'number' ? 1 : 2, f: 0, s: 0 };
    },
    style: (s: number) => ({ numFmt: formats[s] || undefined }),
  } as unknown as GridController;
}

describe('the words of the sort pair', () => {
  it('fit what the column holds, also under titles, gaps and a heading that is a date', () => {
    expect(sortWordsOf(column(['Qty', 2, 5, 1])).asc).toBe('Smallest first');
    expect(sortWordsOf(column(['Name', 'b', 'a'])).asc).toBe('A to Z');
    expect(sortWordsOf(column([null, null, null, [46054, 'mmm'], null, 6850, 1569, 38])).asc).toBe('Smallest first');
    expect(sortWordsOf(column(['Date', [46023, 'yyyy-mm-dd'], [46024, 'yyyy-mm-dd']], 1)).asc).toBe('Oldest first');
    expect(sortWordsOf(column([])).asc).toBe('A to Z');
  });
});
