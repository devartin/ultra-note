/**
 * What the tools, the menus and the palette do to a spreadsheet, said once: they all call these, so a name never means
 * two things.
 */
import type { CellData, GridController } from './GridController';
import type { SheetUi } from './openGrids';

/** Runs a tool: a cell being typed in is saved first, then the keyboard goes back to the cells, so typing, arrows and
 *  ⌘Z work at once (and Enter doesn't press the key again). */
export function runTool(ctrl: GridController, fn: () => unknown): void {
  if (ctrl.edit) void ctrl.commitEdit(null).then((ok) => (ok ? fn() : undefined));
  else void fn();
  ctrl.focusGrid?.();
}

/** Opens the cell for typing with `text` in it, once the menu that asked has gone. */
export function typeInto(ctrl: GridController, text: string): void {
  window.setTimeout(() => {
    ctrl.focusGrid?.();
    ctrl.beginEdit({ mode: 'enter', text });
  }, 30);
}

const two = (n: number) => String(n).padStart(2, '0');
export const todayText = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const insertToday = (ctrl: GridController) => typeInto(ctrl, todayText());
export const insertNow = (ctrl: GridController) => typeInto(ctrl, new Date().toTimeString().slice(0, 5));

export type SortWords = { asc: string; desc: string };
export const SORT_WORDS: Record<'text' | 'number' | 'date', SortWords> = {
  text: { asc: 'A to Z', desc: 'Z to A' },
  number: { asc: 'Smallest first', desc: 'Largest first' },
  date: { asc: 'Oldest first', desc: 'Newest first' },
};
const DATEISH = /[ymdhs]/i;

function numberWords(ctrl: GridController, cd: CellData): SortWords {
  const fmt = ctrl.style(cd.s).numFmt ?? '';
  return DATEISH.test(fmt.replace(/"[^"]*"|\[[^\]]*\]/g, '')) ? SORT_WORDS.date : SORT_WORDS.number;
}

/** The sort pair in words that fit the active column: the first value under its heading decides, "A to Z" when it is not
 *  on screen or says nothing. */
export function sortWordsOf(ctrl: GridController, col = ctrl.active.c): SortWords {
  const p = ctrl.primary;
  const from = p.r1 > p.r0 && p.r0 > 0 ? p.r0 : ctrl.active.r;
  for (const r of [from, from + 1, from - 1, from + 2, 1, 2]) {
    if (r < 0) continue;
    const cd = ctrl.cell(r, col);
    if (cd?.k === 1) return numberWords(ctrl, cd);
  }
  // A column picked by its letter starts with titles and gaps: what most of its first rows hold decides.
  const seen = new Map<SortWords, number>();
  let best: SortWords = SORT_WORDS.text;
  for (let r = 0; r < 60; r++) {
    const cd = ctrl.cell(r, col);
    const words = cd?.k === 1 ? numberWords(ctrl, cd) : cd?.k === 2 ? SORT_WORDS.text : null;
    if (!words) continue;
    seen.set(words, (seen.get(words) ?? 0) + 1);
    if ((seen.get(words) ?? 0) > (seen.get(best) ?? 0)) best = words;
  }
  return best;
}

export const sortBy = (ctrl: GridController, dir: 'asc' | 'desc') => runTool(ctrl, () => ctrl.sort(dir));
export const setFormat = (ctrl: GridController, code: string | null) => runTool(ctrl, () => ctrl.setNumFmt(code));

/** Rows and columns the selection covers, or the active one. */
export function linesOf(ctrl: GridController, axis: 'rows' | 'cols'): number[] {
  const full = ctrl.selectedIndices(axis);
  if (full.length) return full;
  const p = ctrl.primary;
  const [a, b] = axis === 'rows' ? [p.r0, Math.min(p.r1, p.r0 + 2_000)] : [p.c0, Math.min(p.c1, p.c0 + 500)];
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}
export const fitToData = (ctrl: GridController, axis: 'rows' | 'cols') => runTool(ctrl, () => ctrl.resize(axis, linesOf(ctrl, axis), 'auto'));

/** How many rows a filter hides of how many it covers; null while it hides none. */
export function filteredRows(ctrl: GridController): { shown: number; of: number } | null {
  const f = ctrl.filter;
  const hidden = ctrl.rows.filteredCount;
  if (!f || !hidden) return null;
  const of = f.rect.r1 - f.rect.r0;
  return { shown: Math.max(0, of - hidden), of };
}

/** The current sheet moves one place among the visible tabs. */
export function moveSheet(ctrl: GridController, id: string, by: -1 | 1): Promise<void> | void {
  const ids = ctrl.sheets.filter((s) => !s.hidden).map((s) => s.id);
  const to = ids.indexOf(id) + by;
  if (to < 0 || to >= ids.length) return;
  return by < 0 ? ctrl.reorderSheet(id, ids[to]) : ctrl.reorderSheet(id, undefined, ids[to]);
}

export type { SheetUi };

/** A new file nobody has typed into: one sheet, no cell, no chart. */
export const isBlankFile = (c: GridController): boolean =>
  c.sheets.length === 1 && !c.edit && !c.charts.length && (c.sheet?.maxRow ?? 0) === 0 && (c.sheet?.maxCol ?? 0) === 0 && c.isLoaded(0, 0) && !c.cell(0, 0)?.k && !c.used;
