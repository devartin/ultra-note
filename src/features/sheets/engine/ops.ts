/**
 * Data-level sheet operations used by the mock backend: structural edits (insert / delete rows and columns with
 * reference rewriting across the workbook), fill series, paste, sort, merge and TSV clipboard text.
 */
import type { CondFormatRule, Rect, SheetList } from '@/backend/types';
import { cellKey, keyCol, keyRow, MAX_COLS, MAX_ROWS, rectContains, rectsIntersect, splitSheetRef } from './addr';
import { parseLiteral, type Calc, type CellRec, type SheetData, type WorkbookData } from './calc';
import { inRuns, movedCell, movedRect, type CellMove } from './moves';
import { moveLists } from './lists';
import { adjustFormula, adjustSpan, isFormula, moveFormula, shiftFormula, type StructuralEdit } from './refs';
import { monthsApart, seriesOf, type SeriesAt } from './series';
import { compare, type Scalar } from './values';

export interface CellEdit {
  r: number;
  c: number;
  input: string | null;
  style?: number;
}

// ───────────────────────────────────────────────────────────────────────────── structural

/** Inserts (count > 0) or deletes (count < 0) rows / columns on `target`, rewriting every affected reference. */
export function applyStructural(wb: WorkbookData, sheets: SheetData[], target: SheetData, axis: 'rows' | 'cols', at: number, count: number): void {
  const edit: StructuralEdit = { sheetName: target.name, axis, at, count };
  const max = axis === 'rows' ? MAX_ROWS : MAX_COLS;
  // Move cells on the target sheet.
  const moved: Record<string, CellRec> = {};
  for (const [k, rec] of Object.entries(target.cells)) {
    const key = Number(k);
    let r = keyRow(key);
    let c = keyCol(key);
    const idx = axis === 'rows' ? r : c;
    let next = idx;
    if (count > 0) {
      if (idx >= at) next = idx + count;
    } else {
      const end = at - count - 1;
      if (idx >= at && idx <= end) continue;
      if (idx > end) next = idx + count;
    }
    if (next >= max) continue;
    if (axis === 'rows') r = next;
    else c = next;
    moved[String(cellKey(r, c))] = rec;
  }
  target.cells = moved;
  // Sizes.
  const sizes = axis === 'rows' ? target.rowHeights : target.colWidths;
  const nextSizes: Record<string, number> = {};
  for (const [k, v] of Object.entries(sizes)) {
    const idx = Number(k);
    if (count > 0) nextSizes[String(idx >= at ? idx + count : idx)] = v;
    else {
      const end = at - count - 1;
      if (idx >= at && idx <= end) continue;
      nextSizes[String(idx > end ? idx + count : idx)] = v;
    }
  }
  if (axis === 'rows') target.rowHeights = nextSizes;
  else target.colWidths = nextSizes;
  // Styles of whole rows / columns move with them.
  const styles = axis === 'rows' ? target.rowStyles : target.colStyles;
  if (styles) {
    const next = Object.fromEntries(
      Object.entries(styles).flatMap(([k, v]) => {
        const span = adjustSpan(Number(k), Number(k), at, count, max);
        return span ? [[String(span[0]), v]] : [];
      }),
    );
    if (axis === 'rows') target.rowStyles = next;
    else target.colStyles = next;
  }
  // Merges and conditional formats.
  const adjustRect = (rect: Rect): Rect | null => {
    const span = axis === 'rows' ? adjustSpan(rect.r0, rect.r1, at, count, MAX_ROWS) : adjustSpan(rect.c0, rect.c1, at, count, MAX_COLS);
    if (!span) return null;
    return axis === 'rows' ? { ...rect, r0: span[0], r1: span[1] } : { ...rect, c0: span[0], c1: span[1] };
  };
  target.merges = target.merges.map(adjustRect).filter((m): m is Rect => !!m && (m.r1 > m.r0 || m.c1 > m.c0));
  target.cf = target.cf
    .map((rule) => {
      const rect = adjustRect(rule.rect);
      if (!rect) return null;
      const next: CondFormatRule = { ...rule, rect };
      if (rule.formula) next.formula = adjustFormula(rule.formula.startsWith('=') ? rule.formula : `=${rule.formula}`, target.name, edit);
      return next;
    })
    .filter((r): r is CondFormatRule => !!r);
  if (axis === 'rows' && count < 0 && at < target.frozen.rows) target.frozen = { ...target.frozen, rows: Math.max(at, target.frozen.rows + count) };
  if (axis === 'cols' && count < 0 && at < target.frozen.cols) target.frozen = { ...target.frozen, cols: Math.max(at, target.frozen.cols + count) };
  if (axis === 'rows' && count > 0 && at < target.frozen.rows) target.frozen = { ...target.frozen, rows: target.frozen.rows + count };
  if (axis === 'cols' && count > 0 && at < target.frozen.cols) target.frozen = { ...target.frozen, cols: target.frozen.cols + count };
  // Formulas everywhere.
  for (const sh of sheets) {
    for (const rec of Object.values(sh.cells)) {
      if (isFormula(rec.i)) rec.i = adjustFormula(rec.i, sh.name, edit);
    }
  }
  const first = sheets[0]?.name ?? target.name;
  wb.namedRanges = wb.namedRanges.map((n) => {
    const { sheet } = splitSheetRef(n.ref);
    const out = adjustFormula(`=${n.ref.replace(/^=/, '')}`, sheet ?? first, edit).slice(1);
    return { ...n, ref: out };
  });
}

// ───────────────────────────────────────────────────────────────────────────── fill

/** Whether a row is hidden by the filter. */
export type Hidden = (r: number) => boolean;
export const NONE_HIDDEN: Hidden = () => false;

const span = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Fill handle / ⌘D / ⌘R: extends `source` over `target` (which contains it). Rows a filter hides are neither read nor
 *  written, and a series counts the rows that show (Rust `Workbook::fill`). */
export function fillEdits(calc: Calc, sheetId: string, source: Rect, target: Rect, mode: 'series' | 'copy', hidden: Hidden = NONE_HIDDEN): CellEdit[] {
  const vertical = target.c0 >= source.c0 && target.c1 <= source.c1 && (target.r1 > source.r1 || target.r0 < source.r0);
  const shown = span(Math.min(source.r0, target.r0), Math.max(source.r1, target.r1)).filter((r) => !hidden(r));
  const srcRows = span(source.r0, source.r1).filter((r) => !hidden(r));
  if (!srcRows.length) return [];
  const at = new Map(shown.map((r, i) => [r, i]));
  const origin = at.get(srcRows[0])!;
  const mod = (n: number, m: number) => ((n % m) + m) % m;
  const width = source.c1 - source.c0 + 1;
  const line = (cells: [number, number][]): SeriesAt | null => {
    if (mode === 'copy') return null;
    const [r, c] = cells[cells.length - 1];
    return seriesOf(cells.map(([rr, cc]) => calc.input(sheetId, rr, cc)), monthsApart(calc.style(calc.styleAt(sheetId, r, c)).numFmt));
  };
  const lines = vertical ? span(source.c0, source.c1).map((c) => line(srcRows.map((r) => [r, c]))) : srcRows.map((r) => line(span(source.c0, source.c1).map((c) => [r, c])));
  const edits: CellEdit[] = [];
  for (const r of shown) {
    if (r < target.r0 || r > target.r1) continue;
    const down = at.get(r)! - origin;
    const rowAt = mod(down, srcRows.length);
    const sr = srcRows[rowAt];
    for (let c = target.c0; c <= target.c1; c++) {
      if (rectContains(source, r, c)) continue;
      const right = c - source.c0;
      const sc = source.c0 + mod(right, width);
      const src = calc.input(sheetId, sr, sc);
      const next = src === '' ? null : (vertical ? lines[sc - source.c0] : lines[rowAt])?.(vertical ? down : right);
      const input = next ?? (isFormula(src) ? shiftFormula(src, r - sr, c - sc) : src);
      edits.push({ r, c, input: input || null, style: calc.styleAt(sheetId, sr, sc) });
    }
  }
  return edits;
}

// ───────────────────────────────────────────────────────────────────────────── clipboard

/** Excel-compatible TSV: cells containing tabs, newlines or quotes are quoted. */
export { toTSV } from './tsv';

export function parseDelimited(text: string, delim = '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  let i = 0;
  const src = text.replace(/\r\n?/g, '\n');
  while (i < src.length) {
    const ch = src[i];
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i += 2;
          continue;
        }
        q = false;
        i++;
        continue;
      }
      cur += ch;
      i++;
      continue;
    }
    if (ch === '"' && cur === '') {
      q = true;
      i++;
      continue;
    }
    if (ch === delim) {
      row.push(cur);
      cur = '';
      i++;
      continue;
    }
    if (ch === '\n') {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
      i++;
      continue;
    }
    cur += ch;
    i++;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    rows.push(row);
  }
  // Excel appends a trailing newline: drop a final empty row.
  while (rows.length && rows[rows.length - 1].every((v) => v === '')) rows.pop();
  return rows;
}

export interface ClipPayload {
  v: 1;
  workbookId: string;
  sheetId: string;
  rect: Rect;
  /** `r` counts from `rect.r0` past the rows a filter hid; `from` is the cell's own row. */
  cells: { r: number; c: number; i: string; s: number; d: string; from?: number }[];
  merges: Rect[];
  lists?: SheetList[];
}

/** Paste edits for an internal clip (formulas shift relative to the destination). */
export function pasteClipEdits(clip: ClipPayload, at: { row: number; col: number }, mode: 'all' | 'values' | 'formats' | 'formulas', calc: Calc, sheetId: string): CellEdit[] {
  const dc = at.col - clip.rect.c0;
  const h = clip.rect.r1 - clip.rect.r0 + 1;
  const w = clip.rect.c1 - clip.rect.c0 + 1;
  const byKey = new Map(clip.cells.map((x) => [cellKey(x.r, x.c), x]));
  const edits: CellEdit[] = [];
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const src = byKey.get(cellKey(clip.rect.r0 + r, clip.rect.c0 + c));
      const tr = at.row + r;
      const tc = at.col + c;
      if (tr >= MAX_ROWS || tc >= MAX_COLS) continue;
      const curStyle = calc.styleAt(sheetId, tr, tc);
      if (mode === 'formats') {
        edits.push({ r: tr, c: tc, input: calc.input(sheetId, tr, tc) || null, style: src?.s ?? 0 });
        continue;
      }
      let input = src?.i ?? '';
      if (isFormula(input)) input = mode === 'values' ? valueInput(src!.d) : shiftFormula(input, tr - (src!.from ?? src!.r), dc);
      edits.push({ r: tr, c: tc, input: input || null, style: mode === 'all' ? src?.s ?? 0 : curStyle });
    }
  return edits;
}

/** A displayed value turned back into an input that keeps it as-is (numbers as numbers, text as text). */
function valueInput(display: string): string {
  if (display === '') return '';
  const lit = parseLiteral(display);
  return typeof lit === 'string' && lit !== display ? `'${display}` : display;
}

export function pasteTextEdits(rows: string[][], at: { row: number; col: number }, calc: Calc, sheetId: string): CellEdit[] {
  const edits: CellEdit[] = [];
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      const tr = at.row + r;
      const tc = at.col + c;
      if (tr >= MAX_ROWS || tc >= MAX_COLS) return;
      edits.push({ r: tr, c: tc, input: v === '' ? null : v.length > 32_767 ? v.slice(0, 32_767) : v, style: calc.styleAt(sheetId, tr, tc) });
    }),
  );
  return edits;
}

/** Cut and paste: the cells move with their formulas as they are, the source is left empty, and every formula, name,
 *  merge and chart that read them follows (Rust `Workbook::move_range`). Returns each sheet's edits. */
export function moveEdits(calc: Calc, wb: WorkbookData, from: SheetData, to: SheetData, mv: CellMove): Map<SheetData, CellEdit[]> {
  const out = new Map<SheetData, CellEdit[]>();
  const push = (s: SheetData, e: CellEdit) => {
    const list = out.get(s);
    if (list) list.push(e);
    else out.set(s, [e]);
  };
  const src: CellEdit[] = [];
  const landed: CellEdit[] = [];
  const written = new Set<number>();
  for (const v of calc.inputs(from.id)) {
    const p = movedCell(mv, v.r, v.c);
    if (!p) continue;
    if (p.r >= MAX_ROWS || p.c >= MAX_COLS) throw new RangeError('the cells don’t fit there');
    src.push({ r: v.r, c: v.c, input: null, style: 0 });
    landed.push({ r: p.r, c: p.c, input: moveFormula(v.input, from.name, to.name, mv) || null, style: v.style });
    written.add(cellKey(p.r, p.c));
  }
  const ext = calc.extent(from.id);
  const last = { r: Math.max(mv.src.r0, Math.min(mv.src.r1, ext.r)), c: Math.max(mv.src.c0, Math.min(mv.src.c1, ext.c)) };
  let height = 0;
  for (let r = mv.src.r0; r <= last.r; r++) if (!inRuns(mv.hidden, r)) height++;
  if (!height) return out;
  const land: Rect = { r0: mv.at.row, c0: mv.at.col, r1: mv.at.row + height - 1, c1: mv.at.col + last.c - mv.src.c0 };
  const leaves = (s: SheetData, r: number, c: number) => s === from && movedCell(mv, r, c) !== null;
  for (const e of src) push(from, e);
  for (const v of [...calc.inputs(to.id)]) if (rectContains(land, v.r, v.c) && !leaves(to, v.r, v.c) && !written.has(cellKey(v.r, v.c))) push(to, { r: v.r, c: v.c, input: null, style: 0 });
  // Formulas elsewhere that read the moved cells.
  for (const s of calc.sheetList()) {
    for (const v of [...calc.inputs(s.id)]) {
      if (!isFormula(v.input) || leaves(s, v.r, v.c) || (s === to && rectContains(land, v.r, v.c))) continue;
      const next = moveFormula(v.input, s.name, s.name, mv);
      if (next !== v.input) push(s, { r: v.r, c: v.c, input: next, style: v.style });
    }
  }
  for (const e of landed) push(to, e);
  wb.namedRanges = wb.namedRanges.map((n) => ({ ...n, ref: moveFormula(`=${n.ref.replace(/^=/, '')}`, from.name, from.name, mv).slice(1) }));
  const goes = from.merges.filter((m) => movedRect(mv, m));
  const moved = goes.map((m) => movedRect(mv, m)!);
  if (from !== to) from.merges = from.merges.filter((m) => !goes.includes(m));
  if (from.lists?.length || to.lists?.length) moveLists(from, to, mv, land);
  to.merges = [...to.merges.filter((m) => !(from === to && goes.includes(m)) && !rectsIntersect(m, land)), ...moved];
  return out;
}

// ───────────────────────────────────────────────────────────────────────────── sort

export function sortEdits(calc: Calc, sheetId: string, rect: Rect, keys: { col: number; dir: 'asc' | 'desc' }[], hasHeader: boolean): CellEdit[] {
  const r0 = hasHeader ? rect.r0 + 1 : rect.r0;
  if (r0 > rect.r1) return [];
  const rows: { r: number; vals: Scalar[] }[] = [];
  for (let r = r0; r <= rect.r1; r++) rows.push({ r, vals: keys.map((k) => calc.value(sheetId, r, k.col)) });
  const sorted = [...rows].sort((a, b) => {
    for (let i = 0; i < keys.length; i++) {
      const x = a.vals[i];
      const y = b.vals[i];
      // Blanks always sort last.
      if (x === null && y === null) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const c = compare(x, y) * (keys[i].dir === 'desc' ? -1 : 1);
      if (c) return c;
    }
    return a.r - b.r;
  });
  const edits: CellEdit[] = [];
  sorted.forEach((src, i) => {
    const tr = r0 + i;
    for (let c = rect.c0; c <= rect.c1; c++) {
      const input = calc.input(sheetId, src.r, c);
      edits.push({ r: tr, c, input: (isFormula(input) ? shiftFormula(input, tr - src.r, 0) : input) || null, style: calc.styleAt(sheetId, src.r, c) });
    }
  });
  return edits;
}

// ───────────────────────────────────────────────────────────────────────────── merges

export function mergeRects(merges: Rect[], rect: Rect, merge: boolean): Rect[] {
  const rest = merges.filter((m) => !rectsIntersect(m, rect));
  if (merge && (rect.r1 > rect.r0 || rect.c1 > rect.c0)) rest.push(rect);
  return rest;
}

/** The merge containing (r, c), if any. */
export function mergeAt(merges: Rect[], r: number, c: number): Rect | undefined {
  return merges.find((m) => rectContains(m, r, c));
}
