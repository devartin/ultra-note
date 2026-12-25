/**
 * A block of cells in a table: dragged over, or grown with Shift. Its corners belong to rows (ids), as the cursor does
 * (tableRows.ts), so a sort or a filter that takes a corner away ends the block instead of moving it onto other rows.
 */
import type { Id } from '@/backend/types';

export interface Corner {
  id: Id;
  group?: string;
  /** Column: 0 is the title. */
  c: number;
  index: number;
}

export interface CellBlock {
  /** Where it began: the cursor's cell. */
  from: Corner;
  to: Corner;
}

/** First and last drawn row and column. */
export interface BlockRect {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

/** The rectangle between two corners, given where their rows are drawn now; null when one of them is gone. */
export function blockRect(b: CellBlock | null, whereIs: (at: Corner) => number): BlockRect | null {
  if (!b) return null;
  const [a, z] = [whereIs(b.from), whereIs(b.to)];
  if (a < 0 || z < 0) return null;
  return { r0: Math.min(a, z), r1: Math.max(a, z), c0: Math.min(b.from.c, b.to.c), c1: Math.max(b.from.c, b.to.c) };
}

export const cellsIn = (b: BlockRect): number => (b.r1 - b.r0 + 1) * (b.c1 - b.c0 + 1);

/** What row `r` draws of the block: "first column:last column:is the top row, is the bottom row", or nothing. */
export function blockOnRow(b: BlockRect | null, r: number): string | undefined {
  return b && r >= b.r0 && r <= b.r1 ? `${b.c0}:${b.c1}:${r === b.r0 ? 't' : ''}${r === b.r1 ? 'b' : ''}` : undefined;
}

/** The sides of cell `c` that lie on the block's outline ("tl", "", …), or null when it is not in the block. */
export function blockEdges(on: string | undefined, c: number): string | null {
  if (!on) return null;
  const [c0, c1, sides] = on.split(':');
  if (c < Number(c0) || c > Number(c1)) return null;
  return `${sides}${c === Number(c0) ? 'l' : ''}${c === Number(c1) ? 'r' : ''}`;
}

/**
 * Copied cells for a block of `rows` by `cols`: repeated when the block is a whole number of times as large (one value
 * fills it all, one line fills every row), as in a spreadsheet; as they are otherwise.
 */
export function tiled<T>(cells: readonly (readonly T[])[], rows: number, cols: number): T[][] {
  const h = cells.length;
  const w = Math.max(0, ...cells.map((l) => l.length));
  if (!h || !w || rows % h || cols % w) return cells.map((l) => [...l]);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => cells[r % h][c % w]));
}
