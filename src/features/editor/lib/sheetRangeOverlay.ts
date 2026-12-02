/**
 * Opens a spreadsheet embed's settings (spreadsheet, sheet, range; SH-31). Its own small module: the embed's node view
 * is a lazy chunk, and importing the editor commands from it would split the editor's code into a shared chunk.
 */
import type { Editor } from '@tiptap/core';
import { openOverlay } from '../menus/overlay';

/**
 * The spreadsheet embed's settings (spreadsheet, sheet, range) for the embed at `pos` (block menu "Change range…").
 * `focus`: where the focus goes when they open (the button that opened them is gone): the spreadsheet picker
 * ('book', "Change source"), the Sheet field ('sheet', "Choose a sheet"), else the range.
 */
export function openSheetRange(editor: Editor, pos: number, focus?: 'book' | 'sheet'): void {
  if (editor.isDestroyed || editor.state.doc.nodeAt(pos)?.type.name !== 'sheetEmbed') return;
  const dom = editor.view.nodeDOM(pos);
  const r = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
  let rect = r ? { x: r.left + 12, y: r.top, width: 1, height: Math.min(r.height, 44) } : null;
  if (!rect) {
    try {
      const c = editor.view.coordsAtPos(pos);
      rect = { x: c.left, y: c.top, width: 1, height: c.bottom - c.top };
    } catch {
      return;
    }
  }
  openOverlay({ kind: 'sheetRange', editorId: editor.instanceId, pos, rect, ...(focus ? { data: { focus } } : {}) });
}
