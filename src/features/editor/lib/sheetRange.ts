/**
 * Sheet / range helpers for blocks that read a spreadsheet (chart and key number sources, the spreadsheet embed). Pure,
 * so they are tested without the editor (walk-plain#12, SH-31).
 */
import type { Id, PageMeta, SheetMeta } from '@/backend/types';
import { colName, parseRect, quoteSheet, splitSheetRef } from '@/features/sheets/engine/addr';

export interface SheetPick {
  workbookId: Id | null;
  /** The chosen sheet (null: not resolved yet; the fields pick `sheetName` or the first visible sheet). */
  sheetId: Id | null;
  /** The chosen sheet's name; while `sheetId` is null, the sheet to look for (a stored `'Sheet 2'!A1:B5`). */
  sheetName?: string | null;
  /** The chosen sheet is not the spreadsheet's first, so a chart's stored range names it. */
  other?: boolean;
  /** A1 range on that sheet, without a sheet prefix ('' = the whole used range). */
  range: string;
  /** The chosen sheet's used range ("A1:B5"). */
  used?: string;
  /** The person typed a range: a new sheet or spreadsheet no longer replaces it. */
  touched?: boolean;
}

/** The sheets a person can pick (hidden sheets are left out unless there is nothing else). */
export function visibleSheets(sheets: SheetMeta[]): SheetMeta[] {
  const shown = sheets.filter((s) => !s.hidden);
  return shown.length ? shown : sheets;
}

/** The used range of a sheet: "A1:B5" for two columns and five rows of data. */
export function usedRange(sheet: SheetMeta | undefined | null): string {
  if (!sheet) return 'A1:B10';
  return `A1:${colName(Math.max(0, sheet.maxCol))}${Math.max(0, sheet.maxRow) + 1}`;
}

/** The range a chart source stores for a pick: plain on the first sheet, `'Sheet name'!A1:B5` on any other. */
export function pickRange(pick: SheetPick): string {
  const ref = (pick.range.trim() || pick.used || '').toUpperCase();
  return pick.other && pick.sheetName ? `${quoteSheet(pick.sheetName)}!${ref}` : ref;
}

/**
 * The sheet a stored range points at, and the range without its sheet prefix: the sheet it was chosen on (`sheetId`,
 * which follows a rename), else the sheet its prefix names, else (a plain range saved without a sheet) the first
 * visible sheet. A sheet that was removed, or renamed before sources kept its id, is not swapped for another one:
 * `sheet` is undefined and `missing` names it ('' when the range did not), so the block can say so.
 */
export function resolveRange(sheets: SheetMeta[], range: string, sheetId?: Id | null): { sheet: SheetMeta | undefined; ref: string; missing?: string } {
  const { sheet: name, ref } = splitSheetRef(range || '');
  const byId = sheetId ? sheets.find((s) => s.id === sheetId) : undefined;
  if (byId) return { sheet: byId, ref };
  if (name) {
    const byName = sheets.find((s) => s.name.toLowerCase() === name.toLowerCase());
    return byName ? { sheet: byName, ref } : { sheet: undefined, ref, missing: name };
  }
  if (sheetId) return { sheet: undefined, ref, missing: '' };
  return { sheet: visibleSheets(sheets)[0], ref };
}

/** Whether `ref` is a range a chart can read ("A1:B5"; a single cell or whole columns are not). */
export function isBoxRange(ref: string): boolean {
  return /^\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+$/i.test(ref.trim()) && !!parseRect(ref.replace(/\$/g, ''));
}

/** The series named in a caption: all of them up to three, else the first two and how many more. */
export function captionSeries(labels: string[]): string {
  if (labels.length <= 3) return labels.join(', ');
  return `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`;
}

/**
 * Why a spreadsheet embed has nothing to show, in words, with the button that fixes it: its spreadsheet is in Trash or
 * deleted (`meta` null), or the sheet it showed was removed; it never quietly shows another sheet instead. Null when
 * it can show its range; undefined while the page or its sheets are still read.
 */
export function embedProblem(meta: PageMeta | null | undefined, sheets: SheetMeta[] | null, range: string, sheetId: Id | null): { text: string; action: string } | null | undefined {
  if (meta === undefined) return undefined;
  if (meta === null) return { text: 'The spreadsheet shown here was deleted.', action: 'Change source' };
  if (meta.deletedAt) return { text: `“${meta.title || 'Untitled spreadsheet'}” is in Trash. Restore it to show it here.`, action: 'Change source' };
  // No sheet chosen: the first sheet, whichever it is.
  if (!sheetId && !splitSheetRef(range || '').sheet) return null;
  if (!sheets) return undefined;
  const { missing } = resolveRange(sheets, range, sheetId);
  if (missing == null) return null;
  return { text: missing ? `The sheet “${missing}” isn’t in this spreadsheet any more.` : 'The sheet shown here isn’t in the spreadsheet any more.', action: 'Choose a sheet' };
}
