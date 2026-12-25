/** A block of cells: its rectangle, its outline, and what copy, paste, clear and fill do with it. */
import { describe, expect, it, vi } from 'vitest';
import type { CellValue, DbSchema, Id, Property, RowDTO } from '@/backend/types';
import { clearCells, copyRows, fillCells, pasteText } from '../clipboard';
import { blockEdges, blockOnRow, blockRect, cellsIn, tiled, type Corner } from './cellBlock';

vi.mock('@/backend', () => ({ api: {}, default: {}, listen: () => () => undefined }));

const prop = (id: string, type: Property['type'], config: Record<string, unknown> = {}): Property => ({ id, name: id, type, config, hidden: false, sortKey: id }) as unknown as Property;
const text = (s: string): CellValue => ({ t: 'text', v: [{ text: s }] });
const num = (v: number): CellValue => ({ t: 'number', v });
const NAME = prop('name', 'title');
const OWNER = prop('owner', 'text');
const UNITS = prop('units', 'number');
const SHARE = prop('share', 'number');
const MADE = prop('made', 'created_time');
const row = (n: number): RowDTO => ({ id: `r${n}`, rev: 1, sortKey: `a${n}`, createdAt: 0, updatedAt: 0, hasBody: false, values: { name: text(`Deal ${n}`), owner: text(`P${n}`), units: num(n) } }) as unknown as RowDTO;
const rows = [1, 2, 3, 4].map(row);

type Update = { id: Id; values: Record<Id, CellValue | null> };
function book() {
  const calls: { added: unknown[]; also: Update[]; before: Update[] }[] = [];
  const controller = {
    createMany: async (added: unknown[], _label: string, opts: { also?: Update[]; before?: Update[] }) => {
      calls.push({ added, also: opts.also ?? [], before: opts.before ?? [] });
      return true;
    },
    updateCells: async (id: Id, values: Update['values']) => void calls.push({ added: [], also: [{ id, values }], before: [] }),
  };
  return { calls, controller: controller as never };
}
const paste = (t: string, props: Property[], block: { rows: number; cols: number } | undefined, controller: never) =>
  pasteText({ text: t, props, schema: { database: { id: 'db' } } as DbSchema, controller, block, rows: async (n) => rows.slice(1, 1 + n), newRow: {} });

describe('a block of cells', () => {
  const at = (index: number, c: number): Corner => ({ id: `r${index}`, index, c });
  const here = (x: Corner) => x.index;

  it('is the rectangle between its corners, whichever came first, and ends when a corner leaves the view', () => {
    const b = blockRect({ from: at(5, 3), to: at(2, 1) }, here)!;
    expect(b).toEqual({ r0: 2, r1: 5, c0: 1, c1: 3 });
    expect(cellsIn(b)).toBe(12);
    expect(blockRect({ from: at(5, 3), to: at(2, 1) }, (x) => (x.index === 2 ? -1 : x.index))).toBeNull();
  });

  it('outlines its outer cells only', () => {
    const b = { r0: 2, r1: 4, c0: 1, c1: 2 };
    expect(blockOnRow(b, 1)).toBeUndefined();
    expect(blockEdges(blockOnRow(b, 2), 1)).toBe('tl');
    expect(blockEdges(blockOnRow(b, 3), 2)).toBe('r');
    expect(blockEdges(blockOnRow(b, 4), 2)).toBe('br');
    expect(blockEdges(blockOnRow(b, 3), 3)).toBeNull();
    expect(blockEdges(blockOnRow({ r0: 3, r1: 3, c0: 1, c1: 3 }, 3), 2)).toBe('tb');
  });

  it('copies its own columns: three rows of two are three lines of two', () => {
    expect(copyRows(rows.slice(1), [OWNER, UNITS])).toBe('P2\t2\nP3\t3\nP4\t4');
  });

  it('is filled by one value and by one line; other shapes stay as they are', () => {
    expect(tiled([['x']], 2, 3)).toEqual([['x', 'x', 'x'], ['x', 'x', 'x']]);
    expect(tiled([['a', 'b']], 2, 2)).toEqual([['a', 'b'], ['a', 'b']]);
    expect(tiled([['a', 'b'], ['c', 'd']], 3, 2)).toEqual([['a', 'b'], ['c', 'd']]);
    expect(tiled([], 3, 2)).toEqual([]);
  });

  it('one pasted value goes into every cell, in one step', async () => {
    const { calls, controller } = book();
    await paste('7', [UNITS, SHARE, OWNER], { rows: 3, cols: 2 }, controller);
    expect(calls).toHaveLength(1);
    expect(calls[0].added).toEqual([]);
    expect(calls[0].also).toEqual(['r2', 'r3', 'r4'].map((id) => ({ id, values: { units: num(7), share: num(7) } })));
    expect(calls[0].before[0]).toEqual({ id: 'r2', values: { units: num(2), share: null } });
  });

  it('is cleared in one step; names and computed columns stay', async () => {
    const { calls, controller } = book();
    await clearCells(rows, [NAME, OWNER, UNITS, SHARE, MADE], controller);
    expect(calls).toHaveLength(1);
    expect(calls[0].also[0]).toEqual({ id: 'r1', values: { owner: null, units: null } });
    expect(calls[0].before[3]).toEqual({ id: 'r4', values: { owner: text('P4'), units: num(4) } });
  });

  it('fills the first row down and the first column right, in one step', async () => {
    const { calls, controller } = book();
    await fillCells(rows, [OWNER, UNITS], 'down', controller);
    expect(calls[0].also).toEqual(['r2', 'r3', 'r4'].map((id) => ({ id, values: { owner: text('P1'), units: num(1) } })));
    await fillCells(rows.slice(0, 2), [UNITS, SHARE], 'right', controller);
    expect(calls[1].also).toEqual([{ id: 'r1', values: { share: num(1) } }, { id: 'r2', values: { share: num(2) } }]);
    // Words do not fit a number column: nothing is written there.
    await fillCells(rows.slice(0, 1), [OWNER, UNITS], 'right', controller);
    expect(calls).toHaveLength(2);
  });
});
