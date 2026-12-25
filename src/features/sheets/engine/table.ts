/** The table around a selection and what its columns hold, for the browser backend (Rust `workbook/table.rs`). */
import type { Rect, SheetTableInfo } from '@/backend/types';
import { colName, MAX_ROWS, rectIntersection } from './addr';
import type { Calc } from './calc';
import { isDateFormat } from './numfmt';
import { currentRegion, looksLikeHeader, ObjectError, sheetCells } from './objects';

const LOOKED_AT = 1_000;
const ROOM = 1_000;

export function tableAt(calc: Calc, sheetId: string, rect: Rect): SheetTableInfo {
  const cells = sheetCells(calc, sheetId);
  const used = cells.used();
  const start = rect.r0 === rect.r1 && rect.c0 === rect.c1 ? currentRegion(cells, rect.r0, rect.c0) : rect;
  const cut = used && rectIntersection(start, used);
  if (!cut) throw new ObjectError('Click inside a table to summarize it.');
  const t = { ...cut };
  const empty = (r: number, c: number) => cells.value(r, c) === null;
  const filled = (r: number) => {
    let n = 0;
    for (let c = t.c0; c <= t.c1; c++) if (!empty(r, c)) n++;
    return n;
  };
  while (t.r1 > t.r0 + 1 && filled(t.r0) <= 1 && filled(t.r0 + 1) > 1) t.r0++;
  if (t.r1 === t.r0) throw new ObjectError('Click inside a table to summarize it.');
  const textRow = (r: number) => {
    for (let c = t.c0; c <= t.c1; c++) if (!empty(r, c) && typeof cells.value(r, c) !== 'string') return false;
    return true;
  };
  const heading = looksLikeHeader(cells, t, (r, c) => !!calc.style(calc.styleAt(sheetId, r, c)).font?.b) || (textRow(t.r0) && !textRow(t.r0 + 1));
  const body = { ...t, r0: heading ? t.r0 + 1 : t.r0 };
  const sums = (r: number, c: number) => /\b(SUM|SUBTOTAL|AGGREGATE|AVERAGE|COUNT|COUNTA)\s*\(/i.test(calc.input(sheetId, r, c).startsWith('=') ? calc.input(sheetId, r, c) : '');
  let total = false;
  if (body.r1 > body.r0) for (let c = body.c0; c <= body.c1 && !total; c++) total = sums(body.r1, c) && !sums(body.r1 - 1, c);
  if (total) body.r1--;
  let room = 0;
  if (!total) {
    const last = Math.min(body.r1 + ROOM, MAX_ROWS - 1);
    const below = calc.cellsIn(sheetId, { r0: body.r1 + 1, c0: body.c0, r1: last, c1: body.c1 }).filter((v) => v.k !== 0);
    const next = below.length ? Math.min(...below.map((v) => v.r)) : null;
    room = (next === null ? last : Math.max(body.r1, next - 2)) - body.r1;
  }
  const columns: SheetTableInfo['columns'] = [];
  for (let c = body.c0; c <= body.c1; c++) {
    let numbers = 0;
    let dates = 0;
    let looked = 0;
    let numFmt: string | undefined;
    const seen = new Set<string>();
    for (let r = body.r0; r <= body.r1 && looked < LOOKED_AT; r++) {
      const v = cells.value(r, c);
      if (v === null) continue;
      if (typeof v === 'number') {
        const code = cells.numFmt(r, c);
        if (code && isDateFormat(code)) dates++;
        else numbers++;
        numFmt ??= code;
      }
      looked++;
      seen.add(cells.display(r, c).toLowerCase());
    }
    const name = heading ? cells.display(body.r0 - 1, c).trim() : '';
    columns.push({
      name: name || `Column ${colName(c)}`,
      kind: looked === 0 ? 'empty' : dates * 2 > looked ? 'date' : numbers * 2 > looked ? 'number' : 'text',
      ...(numFmt ? { numFmt } : {}),
      distinct: seen.size,
    });
  }
  return { body, room, columns };
}
