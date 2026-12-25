/** After a toolbar key or a menu, the keyboard goes back to the cells: typing, arrows and ⌘Z work at once. */
import { useEffect, useRef, type RefObject } from 'react';
import type { GridController } from './GridController';

/** Gives the keyboard back to the grid, unless something else asked for it (a dialog, a chart, the formula bar). */
export function backToGrid(ctrl: GridController): void {
  if (ctrl.selectedChart || ctrl.edit) return;
  const a = document.activeElement;
  if (!a || a === document.body || a.closest('.emp-sheet-toolbar, .emp-sheet-scroll, .emp-sheet-tab-wrap, .emp-menu, .emp-cf-pop, .emp-swatch-pop')) ctrl.focusGrid?.();
}

/**
 * Goes inside a menu's content. Once the menu has gone (its focus scope with it, or it would close a popover opened
 * before that) it runs what the chosen item asked for (`run.current`), else gives the keyboard back to the grid.
 */
export function AfterMenu({ ctrl, run }: { ctrl: GridController; run?: RefObject<(() => void) | null> }) {
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      window.setTimeout(() => {
        // Still there: React only ran the effect again (development), the menu has not closed.
        if (open.current) return;
        const fn = run?.current ?? null;
        if (run) run.current = null;
        if (fn) fn();
        else backToGrid(ctrl);
      }, 0);
    };
  }, [ctrl, run]);
  return null;
}
