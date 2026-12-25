/**
 * Where the Sum key puts its formula, and over which cells. It never lands on a number:
 *   - several cells selected: under them (beside them for a single row), over exactly those cells; a last selected cell
 *     that is empty is the place, as in Excel; several columns each get their own
 *   - one empty cell: over the numbers right above it, else right before it
 *   - one cell that holds a number: under the run of numbers it is in
 *   - nothing to add up: `=SUM()` with the caret between the brackets, so the next click picks the cells
 */
import type { Rect } from '@/backend/types';
import { cellName, rectName } from './engine/addr';

interface CellEdit {
  row: number;
  col: number;
  input: string;
}

export interface SumGrid {
  primary: Rect;
  active: { r: number; c: number };
  cell(r: number, c: number): { k: number } | undefined;
  /** The last row and column with anything in them. */
  extent: { r: number; c: number };
}

export type SumPlan = { at: { r: number; c: number }; text: string; caret: number } | { edits: CellEdit[]; rect: Rect };

export function planSum(g: SumGrid, fn = 'SUM'): SumPlan {
  const kind = (r: number, c: number) => g.cell(r, c)?.k ?? 0;
  const isNum = (r: number, c: number) => kind(r, c) === 1;
  const empty = (r: number, c: number) => kind(r, c) === 0;
  const over = (rect: Rect) => `=${fn}(${rectName(rect)})`;
  const one = (r: number, c: number, rect: Rect): SumPlan => {
    const text = over(rect);
    return { at: { r, c }, text, caret: text.length };
  };
  const p = g.primary;
  if (p.r1 > p.r0 || p.c1 > p.c0) {
    const r1 = Math.min(p.r1, Math.max(p.r0, g.extent.r));
    const c1 = Math.min(p.c1, Math.max(p.c0, g.extent.c));
    if (p.r0 === p.r1) {
      let end = c1;
      while (end > p.c0 && empty(p.r0, end)) end--;
      const src = { r0: p.r0, c0: p.c0, r1: p.r0, c1: end };
      let c = end + 1;
      while (!empty(p.r0, c)) c++;
      return one(p.r0, c, src);
    }
    const cols: { c: number; src: Rect }[] = [];
    let bottom = p.r0;
    for (let c = p.c0; c <= c1; c++) {
      let end = r1;
      while (end > p.r0 && empty(end, c)) end--;
      let any = false;
      for (let r = p.r0; r <= end && !any; r++) any = isNum(r, c);
      if (any) cols.push({ c, src: { r0: p.r0, c0: c, r1: end, c1: c } });
      bottom = Math.max(bottom, end);
    }
    // One row for all of them: the first under the cells that is free in every column.
    let r = bottom + 1;
    while (cols.some((x) => !empty(r, x.c))) r++;
    if (cols.length === 1) return one(r, cols[0].c, cols[0].src);
    if (cols.length) {
      return {
        edits: cols.map((x) => ({ row: r, col: x.c, input: over({ ...x.src, r1: bottom }) })),
        rect: { r0: r, c0: cols[0].c, r1: r, c1: cols[cols.length - 1].c },
      };
    }
  }
  const { r, c } = g.active;
  if (isNum(r, c)) {
    let top = r;
    let end = r;
    while (top > 0 && isNum(top - 1, c)) top--;
    while (isNum(end + 1, c)) end++;
    if (empty(end + 1, c)) return one(end + 1, c, { r0: top, c0: c, r1: end, c1: c });
  }
  if (r > 0 && isNum(r - 1, c)) {
    let top = r - 1;
    while (top > 0 && isNum(top - 1, c)) top--;
    return one(r, c, { r0: top, c0: c, r1: r - 1, c1: c });
  }
  if (c > 0 && isNum(r, c - 1)) {
    let left = c - 1;
    while (left > 0 && isNum(r, left - 1)) left--;
    return one(r, c, { r0: r, c0: left, r1: r, c1: c - 1 });
  }
  const text = `=${fn}()`;
  return { at: { r, c }, text, caret: text.length - 1 };
}

export const planName = (p: SumPlan) => ('at' in p ? `${cellName(p.at.r, p.at.c)} ${p.text}` : p.edits.map((e) => `${cellName(e.row, e.col)} ${e.input}`).join(' '));
