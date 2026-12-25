/**
 * Dropdown lists on cells for the browser backend, the same rules as Rust `workbook/lists.rs`: the choices are written
 * down or read from cells, a strict list refuses anything else, and lists move with their cells.
 */
import type { Rect, SheetList } from '@/backend/types';
import { MAX_COLS, MAX_ROWS, parseRect, quoteSheet, rectIntersection, rectName, rectUnion, splitSheetRef } from './addr';
import type { Calc, SheetData } from './calc';
import { adjustSpan, adjustFormula, moveFormula, renameSheetRefs, type StructuralEdit } from './refs';
import { listAt } from './listAt';
import type { CellMove } from './moves';
import { movedRect } from './moves';
import { parseNumberText } from './values';

export const MAX_LISTS = 2_000;
export const MAX_CHOICES = 5_000;

type ListInput = Omit<SheetList, 'rect'>;

/** `rect` without `hole`, as up to four rectangles. */
function without(rect: Rect, hole: Rect): Rect[] {
  const h = rectIntersection(rect, hole);
  if (!h) return [rect];
  const out: Rect[] = [];
  if (h.r0 > rect.r0) out.push({ ...rect, r1: h.r0 - 1 });
  if (h.r1 < rect.r1) out.push({ ...rect, r0: h.r1 + 1 });
  if (h.c0 > rect.c0) out.push({ r0: h.r0, r1: h.r1, c0: rect.c0, c1: h.c0 - 1 });
  if (h.c1 < rect.c1) out.push({ r0: h.r0, r1: h.r1, c0: h.c1 + 1, c1: rect.c1 });
  return out;
}

export const clearLists = (lists: SheetList[], hole: Rect): SheetList[] => lists.flatMap((l) => without(l.rect, hole).map((rect) => ({ ...l, rect })));

/** Joins lists that are the same and lie edge to edge. */
export function joinLists(input: SheetList[]): SheetList[] {
  const lists = [...input];
  const key = (l: SheetList) => JSON.stringify([l.values ?? null, l.range ?? null, l.strict]);
  for (let i = 0; i < lists.length; ) {
    let grew = false;
    for (let j = i + 1; j < lists.length; ) {
      const a = lists[i].rect;
      const b = lists[j].rect;
      const stacked = a.c0 === b.c0 && a.c1 === b.c1 && (a.r1 + 1 === b.r0 || b.r1 + 1 === a.r0);
      const beside = a.r0 === b.r0 && a.r1 === b.r1 && (a.c1 + 1 === b.c0 || b.c1 + 1 === a.c0);
      if ((stacked || beside) && key(lists[i]) === key(lists[j])) {
        lists[i] = { ...lists[i], rect: rectUnion(a, b) };
        lists.splice(j, 1);
        grew = true;
      } else j++;
    }
    if (!grew) i++;
  }
  return lists;
}

/** A list as it is kept: choices trimmed and each once, a range with its sheet. Throws a plain sentence. */
export function normalizeList(calc: Calc, own: string, list: ListInput): ListInput {
  if (list.range !== undefined) {
    const text = list.range.trim().replace(/^=/, '');
    const { sheet, ref } = splitSheetRef(text);
    const rect = parseRect(ref.replace(/\$/g, ''));
    if (!rect) {
      const name = calc.wb.namedRanges.find((n) => n.name.toLowerCase() === text.toLowerCase());
      if (!name) throw new Error('the choices must be in a range of cells');
      return { range: name.name, strict: list.strict };
    }
    const on = sheet === undefined ? own : calc.sheetByName(sheet)?.data.name;
    if (!on) throw new Error('the choices must be in a range of cells');
    return { range: `${quoteSheet(on)}!${ref.includes('$') ? ref.toUpperCase() : rectName(rect)}`, strict: list.strict };
  }
  const seen = new Set<string>();
  const values = (list.values ?? [])
    .map((v) => v.trim().slice(0, 255))
    .filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()))
    .slice(0, MAX_CHOICES);
  if (!values.length) throw new Error('a list needs at least one choice');
  return { values, strict: list.strict };
}

export function setLists(lists: SheetList[], rects: Rect[], list: ListInput | null): SheetList[] {
  let next = lists;
  for (const rect of rects) {
    next = clearLists(next, rect);
    if (list) next = [...next, { rect, ...list }];
  }
  return joinLists(next);
}

export { listAt } from './listAt';

/** The choices as the person sees them: in order, each once, empty cells left out. */
export function listValues(calc: Calc, list: SheetList): string[] {
  if (list.values) return list.values;
  let text = list.range ?? '';
  const name = calc.wb.namedRanges.find((n) => n.name.toLowerCase() === text.toLowerCase());
  if (name) text = name.ref.replace(/^=/, '');
  const { sheet, ref } = splitSheetRef(text);
  const rect = parseRect(ref.replace(/\$/g, ''));
  const on = sheet === undefined ? undefined : calc.sheetByName(sheet);
  if (!rect || !on) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of calc.cellsIn(on.id, rect).sort((a, b) => a.r - b.r || a.c - b.c)) {
    const t = v.d.trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    if (out.push(t) >= MAX_CHOICES) break;
  }
  return out;
}

/** What `text` becomes in a cell with a list: the choice as the list writes it. Throws why it is refused. */
export function acceptTyped(calc: Calc, sheet: SheetData, r: number, c: number, text: string, known: Map<SheetList, string[]>): string {
  const list = listAt(sheet.lists, r, c);
  const t = text.trim();
  if (!list || !t || t.startsWith('=')) return text;
  let choices = known.get(list);
  if (!choices) known.set(list, (choices = listValues(calc, list)));
  // A list whose cells are empty or gone must not lock the cells that use it.
  if (!choices.length) return text;
  const same = choices.find((x) => x.toLowerCase() === t.toLowerCase());
  if (same !== undefined) return same;
  const n = parseNumberText(t)?.n;
  if (n !== undefined && choices.some((x) => parseNumberText(x)?.n === n)) return text;
  if (!list.strict) return text;
  const shown = choices.slice(0, 6).join(', ');
  throw new Error(choices.length > 6 ? `Choose one of the ${choices.length} in the list: ${shown} and more.` : `Choose one of: ${shown}.`);
}

/** The lists after a block is repeated over `target` (fill): each column or row goes on with its nearest cell's. */
export function filledLists(lists: SheetList[], source: Rect, target: Rect): SheetList[] {
  if (!lists.length) return lists;
  const down = target.c0 >= source.c0 && target.c1 <= source.c1 && (target.r1 > source.r1 || target.r0 < source.r0);
  let next = lists;
  const [a, b] = down ? [source.c0, source.c1] : [source.r0, source.r1];
  for (let lane = a; lane <= b; lane++) {
    const list = down ? listAt(lists, target.r1 > source.r1 ? source.r1 : source.r0, lane) : listAt(lists, lane, target.c1 > source.c1 ? source.c1 : source.c0);
    const over = down ? { ...target, c0: lane, c1: lane } : { ...target, r0: lane, r1: lane };
    for (const rect of without(over, source)) {
      next = clearLists(next, rect);
      if (list) next = [...next, { ...list, rect }];
    }
  }
  return joinLists(next);
}

const ranged = (l: SheetList, fn: (formula: string) => string): SheetList => (l.range === undefined ? l : { ...l, range: fn(`=${l.range}`).slice(1) });

/** Rows or columns were put in or taken out on `edit.sheetName`. */
export function structuralLists(sheets: SheetData[], edit: StructuralEdit): void {
  for (const s of sheets) {
    if (!s.lists?.length) continue;
    let lists = s.lists.map((l) => ranged(l, (f) => adjustFormula(f, s.name, edit)));
    if (s.name.toLowerCase() === edit.sheetName.toLowerCase())
      lists = lists.flatMap((l) => {
        const rows = edit.axis === 'rows';
        const span = rows ? adjustSpan(l.rect.r0, l.rect.r1, edit.at, edit.count, MAX_ROWS) : adjustSpan(l.rect.c0, l.rect.c1, edit.at, edit.count, MAX_COLS);
        return span ? [{ ...l, rect: rows ? { ...l.rect, r0: span[0], r1: span[1] } : { ...l.rect, c0: span[0], c1: span[1] } }] : [];
      });
    s.lists = lists;
  }
}

export function renameInLists(sheets: SheetData[], old: string, name: string): void {
  for (const s of sheets) if (s.lists?.length) s.lists = s.lists.map((l) => ranged(l, (f) => renameSheetRefs(f, old, name)));
}

/** Cut and paste: lists go along with their cells, and a list keeps reading its choices where they went. */
export function moveLists(from: SheetData, to: SheetData, mv: CellMove, land: Rect): void {
  const going = (from.lists ?? []).flatMap((l) => {
    const part = rectIntersection(l.rect, mv.src);
    const rect = part && movedRect(mv, part);
    return rect ? [{ ...l, rect }] : [];
  });
  const follow = (lists: SheetList[]) => joinLists(lists.map((l) => ranged(l, (f) => moveFormula(f, '', '', mv))));
  const left = clearLists(from.lists ?? [], mv.src);
  const there = [...clearLists(from === to ? left : (to.lists ?? []), land), ...going];
  if (from !== to) from.lists = follow(left);
  to.lists = follow(there);
}
