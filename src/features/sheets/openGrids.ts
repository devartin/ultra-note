/**
 * The spreadsheets on screen (the page, one open at the side) and the one that commands act on: the one that last had
 * the keyboard. Also the switch for the toolbar with every tool in it.
 */
import { useSyncExternalStore } from 'react';
import type { GridController } from './GridController';
import type { GridKeyUi } from './keys';

export interface SheetUi extends GridKeyUi {
  /** Color rules, beside the More key or, asked for with a right-click, beside the cell. */
  openCondFormat(at?: 'cell'): void;
  openNames(): void;
  /** The dropdown list of the selected cells. */
  openList(): void;
  /** A summary of the table around the selection, on a new sheet. */
  openSummary(): void;
  /** The versions of the spreadsheet. */
  openHistory(): void;
  /** Starts renaming the current sheet's tab. */
  renameTab(): void;
}

export interface OpenGrid {
  pageId: string;
  ctrl: GridController;
  ui: SheetUi;
}

const open: OpenGrid[] = [];

/** Adds a spreadsheet to the ones on screen; the result takes it out again. */
export function mountGrid(g: OpenGrid): () => void {
  open.push(g);
  return () => {
    const i = open.indexOf(g);
    if (i >= 0) open.splice(i, 1);
  };
}

/** The spreadsheet got the keyboard: commands act on it from now on. */
export function touchGrid(g: OpenGrid): void {
  const i = open.indexOf(g);
  if (i >= 0 && i < open.length - 1) open.push(...open.splice(i, 1));
}

export const activeGrid = (): OpenGrid | null => open[open.length - 1] ?? null;

/** The sheet shown in an open spreadsheet ("“Budget” as CSV" in the page menu). */
export function openSheetOf(workbookId: string): { sheetId: string; name: string } | null {
  const g = open.find((o) => o.ctrl.workbookId === workbookId);
  return g?.ctrl.sheet ? { sheetId: g.ctrl.sheetId, name: g.ctrl.sheet.name } : null;
}

// ── "Show every tool"

const KEY = 'emp.sheet.allTools';
const watchers = new Set<() => void>();
let all: boolean | null = null;

export function allTools(): boolean {
  if (all === null) {
    try {
      all = window.localStorage.getItem(KEY) === '1';
    } catch {
      all = false;
    }
  }
  return all;
}

export function setAllTools(on: boolean): void {
  all = on;
  try {
    if (on) window.localStorage.setItem(KEY, '1');
    else window.localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: it holds until the window closes */
  }
  watchers.forEach((w) => w());
}

const watch = (fn: () => void) => {
  watchers.add(fn);
  return () => watchers.delete(fn);
};

export const useAllTools = (): boolean => useSyncExternalStore(watch, allTools, () => false);
