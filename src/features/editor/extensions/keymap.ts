/**
 * Keyboard semantics (§7.3, §8.7 Formatting/Blocks): Enter/Backspace/Delete on nested blocks, Tab/⇧Tab, ⌘↵,
 * ⌘⇧↑/↓, ⌘D, ⌘⌥0–9, ⌘⌥T, ⌘A, ⌘⇧E, ⌘K (link), ⌘⌥H (last colour), ↑/↓ across atom blocks, tables and code.
 */
import { Extension, getMarkRange, type Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { api } from '@/backend';
import { navigate } from '@/app/router';
import { ATOM_TYPES, isTextContent, isToggleLike, TURN_INTO } from '../lib/blockTypes';
import {
  blockFromResolved,
  caretBelow,
  currentBlock,
  deleteBlocks,
  duplicateBlocks,
  emptyParagraphBlock,
  indent,
  infoAt,
  mergeBackward,
  mergeForward,
  moveBlocks,
  nextVisual,
  outdent,
  prevVisual,
  splitBlock,
  toggleAll,
  toggleBlockState,
  turnInto,
  turnIntoNeedsConfirm,
  type BlockInfo,
} from '../lib/blocks';
import { cellAt, clearAcrossCells, columnCount, selectCell } from '../lib/tables';
import { editorContext } from '../lib/context';
import { parseInternalHref, parseRowHref } from '../lib/links';
import { applyLastColor } from '../lib/lastColor';
import { setToggleCollapsed } from '../nodeviews/dom';
import { openOverlay } from '../menus/overlay';
import { setBlockSelection } from './blockSelection';

function dispatchOf(editor: Editor) {
  return (tr: Parameters<Editor['view']['dispatch']>[0]) => editor.view.dispatch(tr);
}

function cellDepth(editor: Editor): number | null {
  const $f = editor.state.selection.$from;
  for (let d = $f.depth; d > 0; d--) if ($f.node(d).type.name === 'tableCell') return d;
  return null;
}

function inCode(editor: Editor): boolean {
  return editor.state.selection.$from.parent.type.name === 'codeBlock';
}

function focusInfo(editor: Editor, info: BlockInfo, atEnd: boolean): void {
  const tr = editor.state.tr;
  if (isTextContent(info.content) || info.content.type.name === 'codeBlock') {
    tr.setSelection(TextSelection.create(tr.doc, atEnd ? info.contentEnd - 1 : info.contentPos + 1));
  } else if (ATOM_TYPES.has(info.content.type.name)) {
    tr.setSelection(NodeSelection.create(tr.doc, info.contentPos));
  } else {
    tr.setSelection(Selection.near(tr.doc.resolve(atEnd ? info.contentEnd - 1 : info.contentPos + 1), atEnd ? -1 : 1));
  }
  editor.view.dispatch(tr.scrollIntoView());
}

export function openHref(href: string): void {
  const internal = parseInternalHref(href);
  if (internal) {
    navigate(internal.blockId ? { t: 'page', id: internal.pageId, blockId: internal.blockId } : { t: 'page', id: internal.pageId });
    return;
  }
  const row = parseRowHref(href);
  if (row) return navigate({ t: 'row', id: row });
  void api.open.external({ url: href }).catch(async (e) => {
    const { notify } = await import('@/stores/toasts');
    notify.fromError(e, "Couldn’t open that link");
  });
}

/** "Nested blocks became lines of code · Undo" after a turn-into that flattened children. */
export async function notifyFlattened(editor: Editor): Promise<void> {
  const { notify } = await import('@/stores/toasts');
  notify.undo('Nested blocks became lines of code', () => void editor.commands.undo());
}

function turnIntoShortcut(editor: Editor, digit: number): boolean {
  const target = TURN_INTO.find((t) => t.shortcut === `mod+alt+${digit}`);
  const info = currentBlock(editor.state);
  if (!target || !info || !editor.isEditable) return true;
  if (target.type === '$page') {
    editorContext(editor).hooks.turnIntoPage?.([info.id]);
    return true;
  }
  const flattens = turnIntoNeedsConfirm([info], target);
  turnInto(editor.state, dispatchOf(editor), [info], target);
  // (No blocking confirm in the desktop webview: the change is made and can be undone in one step.)
  if (flattens) void notifyFlattened(editor);
  return true;
}

/** Leave a block downwards: the caret goes to the empty paragraph below it (a new one when there is none). */
function exitBelow(editor: Editor): boolean {
  const info = currentBlock(editor.state);
  if (!info) return false;
  editor.view.dispatch(caretBelow(editor.state.tr, info).scrollIntoView());
  return true;
}

/** Text selected across table cells is cleared cell by cell; true when that is what was selected. */
function clearCells(editor: Editor): boolean {
  const tr = clearAcrossCells(editor.state);
  if (tr) editor.view.dispatch(tr.scrollIntoView());
  return !!tr;
}

function modEnter(editor: Editor): boolean {
  const { state } = editor;
  const sel = state.selection;
  if (inCode(editor) || cellDepth(editor) != null) return exitBelow(editor);
  if (sel instanceof NodeSelection) {
    const n = sel.node;
    if ((n.type.name === 'pageRef' || n.type.name === 'pageLink') && n.attrs.pageId) {
      navigate({ t: 'page', id: String(n.attrs.pageId) });
      return true;
    }
    if (n.type.name === 'mention' && n.attrs.kind === 'page' && n.attrs.pageId) {
      navigate({ t: 'page', id: String(n.attrs.pageId) });
      return true;
    }
  }
  const link = sel.$from.marks().find((m) => m.type.name === 'link') ?? sel.$from.nodeAfter?.marks.find((m) => m.type.name === 'link');
  if (link?.attrs.href) {
    openHref(String(link.attrs.href));
    return true;
  }
  const info = currentBlock(state);
  if (!info) return true;
  if (isToggleLike(info.content)) {
    setToggleCollapsed(editor.view, info.contentPos, !info.content.attrs.collapsed);
    return true;
  }
  toggleBlockState(state, dispatchOf(editor), info);
  return true;
}

function selectAll(editor: Editor): boolean {
  const { state } = editor;
  const sel = state.selection;
  const info = currentBlock(state);
  if (!info) return false;
  const text = isTextContent(info.content) || info.content.type.name === 'codeBlock';
  const cell = cellDepth(editor);
  if (cell != null && sel instanceof TextSelection) {
    const $f = sel.$from;
    const from = $f.start(cell);
    const to = $f.end(cell);
    if (sel.from !== from || sel.to !== to) {
      editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
      return true;
    }
  } else if (text) {
    const from = info.contentPos + 1;
    const to = info.contentEnd - 1;
    if ((sel.from !== from || sel.to !== to) && to > from) {
      editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
      return true;
    }
  }
  const all: string[] = [];
  state.doc.firstChild?.forEach((c) => all.push(String(c.attrs.id)));
  setBlockSelection(editor.view, all);
  return true;
}

function arrowAcross(editor: Editor, dir: 'up' | 'down'): boolean {
  const { state } = editor;
  const sel = state.selection;
  if (sel instanceof NodeSelection && ATOM_TYPES.has(sel.node.type.name)) {
    const info = blockFromResolved(sel.$from);
    if (!info) return false;
    const target = dir === 'up' ? prevVisual(state.doc, info) : nextVisual(state.doc, info);
    if (!target) return true;
    focusInfo(editor, target, dir === 'up');
    return true;
  }
  if (!(sel instanceof TextSelection) || !sel.empty || !editor.view.endOfTextblock(dir)) return false;
  const info = currentBlock(state);
  if (!info) return false;
  const cell = cellAt(sel.$from);
  if (cell) {
    // The browser moves along the row; a table is read down the column.
    const row = cell.row + (dir === 'up' ? -1 : 1);
    if (row >= 0 && row < cell.table.childCount) {
      editor.view.dispatch(selectCell(state.tr, cell.tablePos, row, cell.col, dir === 'up').scrollIntoView());
      return true;
    }
    const out = dir === 'up' ? prevVisual(state.doc, info) : nextVisual(state.doc, info);
    if (out) focusInfo(editor, out, dir === 'up');
    else if (dir === 'down') exitBelow(editor);
    return true;
  }
  const target = dir === 'up' ? prevVisual(state.doc, info) : nextVisual(state.doc, info);
  if (target && ATOM_TYPES.has(target.content.type.name)) {
    editor.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, target.contentPos)).scrollIntoView());
    return true;
  }
  return false;
}

function tableTab(editor: Editor, back: boolean): boolean {
  const d = cellDepth(editor);
  if (d == null) return false;
  const { state } = editor;
  const $f = state.selection.$from;
  const tableDepth = d - 2;
  const tableStart = $f.before(tableDepth);
  const tableEnd = $f.after(tableDepth);
  const found = back ? Selection.findFrom(state.doc.resolve($f.before(d)), -1, true) : Selection.findFrom(state.doc.resolve($f.after(d)), 1, true);
  if (found && found.from > tableStart && found.to < tableEnd) {
    const $c = found.$from;
    const cell = $c.node($c.depth);
    const tr = state.tr.setSelection(cell.content.size ? TextSelection.create(state.doc, $c.start(), $c.end()) : found);
    editor.view.dispatch(tr.scrollIntoView());
    return true;
  }
  if (back) return true;
  // Tab in the last cell adds a row.
  const cols = columnCount($f.node(tableDepth));
  const { schema } = state;
  const row = schema.nodes.tableRow.create(null, Array.from({ length: cols }, () => schema.nodes.tableCell.create()));
  const at = tableEnd - 1;
  const tr = state.tr.insert(at, row);
  tr.setSelection(TextSelection.create(tr.doc, at + 2));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

function tableEnter(editor: Editor): boolean {
  const { state } = editor;
  const cell = cellAt(state.selection.$from);
  if (!cell) return false;
  if (cell.row < cell.table.childCount - 1) {
    editor.view.dispatch(selectCell(state.tr, cell.tablePos, cell.row + 1, cell.col, false).scrollIntoView());
    return true;
  }
  const info = currentBlock(state);
  if (!info) return true;
  const next = nextVisual(state.doc, info);
  if (next) focusInfo(editor, next, false);
  else exitBelow(editor);
  return true;
}

function codeShiftTab(editor: Editor): boolean {
  const { state } = editor;
  const $f = state.selection.$from;
  const text = $f.parent.textContent;
  const lineStart = text.lastIndexOf('\n', $f.parentOffset - 1) + 1;
  const spaces = /^ {1,2}/.exec(text.slice(lineStart))?.[0].length ?? 0;
  if (!spaces) return true;
  const at = $f.start() + lineStart;
  editor.view.dispatch(state.tr.delete(at, at + spaces));
  return true;
}

function inlineEquation(editor: Editor): boolean {
  if (inCode(editor)) return false;
  clearCells(editor);
  const { state } = editor;
  const { from, to, empty } = state.selection;
  const latex = empty ? '' : state.doc.textBetween(from, to, ' ');
  const node = state.schema.nodes.mathInline.create({ latex });
  const tr = state.tr.replaceSelectionWith(node);
  const pos = tr.mapping.map(from, -1);
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  editor.view.dispatch(tr);
  if (!latex) {
    requestAnimationFrame(() => {
      const dom = editor.view.nodeDOM(pos) as HTMLElement | null;
      const r = dom?.getBoundingClientRect();
      if (r) openOverlay({ kind: 'mathInline', editorId: editor.instanceId, pos, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, data: { latex: '' } });
    });
  }
  return true;
}

/** ⌘↵ in a read-only page still follows links and page blocks. */
function modEnterReadOnly(editor: Editor): boolean {
  const sel = editor.state.selection;
  if (sel instanceof NodeSelection && (sel.node.type.name === 'pageRef' || sel.node.type.name === 'pageLink') && sel.node.attrs.pageId) {
    navigate({ t: 'page', id: String(sel.node.attrs.pageId) });
    return true;
  }
  const link = sel.$from.marks().find((m) => m.type.name === 'link');
  if (link?.attrs.href) {
    openHref(String(link.attrs.href));
    return true;
  }
  return false;
}

export function openLinkPopover(editor: Editor): boolean {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  if (empty || inCode(editor)) return false;
  const start = editor.view.coordsAtPos(from);
  const end = editor.view.coordsAtPos(to);
  // The link inside the selection: `$from.marks()` reads the text before `from`, so a selection that starts exactly
  // where the link starts (double-click, select the whole link) found no link and offered an empty field (ED-28).
  let link: string | undefined;
  state.doc.nodesBetween(from, to, (n) => {
    if (link) return false;
    const m = n.isText ? n.marks.find((x) => x.type === state.schema.marks.link) : undefined;
    if (m?.attrs.href) link = String(m.attrs.href);
    return true;
  });
  openOverlay({
    kind: 'link',
    editorId: editor.instanceId,
    pos: from,
    to,
    rect: { x: Math.min(start.left, end.left), y: start.top, width: Math.abs(end.right - start.left), height: start.bottom - start.top },
    data: { href: link ?? '' },
  });
  return true;
}

/**
 * Make room for what is about to be typed, where typing would otherwise take something with it:
 * - a selected block (an equation just made, a picture, a divider): the text goes to a line below it;
 * - a selected equation, mention or emoji in a line: the text goes after it;
 * - text selected across table cells: the cells are emptied and stay.
 * Backspace and Delete are how a selected block is removed.
 */
export function roomForTyping(state: EditorState): Transaction | null {
  const sel = state.selection;
  if (!(sel instanceof NodeSelection)) return clearAcrossCells(state);
  if (sel.node.isInline) return state.tr.setSelection(TextSelection.create(state.doc, sel.to));
  if (!ATOM_TYPES.has(sel.node.type.name)) return null;
  const info = blockFromResolved(sel.$from);
  return info ? caretBelow(state.tr, info) : null;
}

function makeRoom(view: EditorView): void {
  if (!view.editable) return;
  const tr = roomForTyping(view.state);
  if (tr) view.dispatch(tr);
}

/** Undo or redo until the text has changed: a step whose text is gone (a used "/table") would be a dead key press. */
export function seen(e: { state: EditorState }, step: () => boolean): boolean {
  const before = e.state.doc;
  while (step()) if (!e.state.doc.eq(before)) return true;
  return false;
}

/**
 * Undo in steps a person would expect: a new one starts after a sentence or a clause, and every few words of
 * text without a stop. (UndoRedo itself only starts one after half a second without typing.)
 */
const CHARS_PER_STEP = 20;
let typedSince = 0;
function stepForUndo(view: EditorView, from: number, text: string): void {
  typedSince += text.length;
  if (text !== ' ') return;
  const before = view.state.doc.resolve(from).nodeBefore;
  if (typedSince < CHARS_PER_STEP && !/[.!?,;:]$/.test(before?.text ?? '')) return;
  typedSince = 0;
  view.dispatch(closeHistory(view.state.tr));
}

/** Printable keys typed in the editor never reach app-level single-key shortcuts (e.g. `?` → cheat sheet). */
const containTyping = (editor: Editor) => new Plugin({
  key: new PluginKey('empContainTyping'),
  props: {
    handleTextInput(view, from, _to, text) {
      const tr = roomForTyping(view.state);
      if (!tr) {
        stepForUndo(view, from, text);
        return false;
      }
      view.dispatch(tr);
      view.dispatch(view.state.tr.insertText(text).scrollIntoView());
      return true;
    },
    /**
     * ⌘/Ctrl-click follows a link (a plain click does in read-only pages). A plain click in an editable page places the
     * caret as usual and shows the link card (address, Open, Edit, Remove), so a link is never a dead end (ED-08).
     */
    handleClick(view, pos, event) {
      const mod = event.metaKey || event.ctrlKey;
      const $pos = view.state.doc.resolve(pos);
      const linkType = view.state.schema.marks.link;
      const link = $pos.marks().find((m) => m.type === linkType) ?? $pos.nodeAfter?.marks.find((m) => m.type === linkType);
      if (!link?.attrs.href) return false;
      if (!mod && view.editable) {
        const range = getMarkRange($pos, linkType, link.attrs) ?? getMarkRange(view.state.doc.resolve(pos + 1), linkType, link.attrs);
        const anchor = event.target instanceof Element ? event.target.closest('a') : null;
        if (range && anchor) {
          const r = anchor.getBoundingClientRect();
          openOverlay({ kind: 'linkCard', editorId: editor.instanceId, pos: range.from, to: range.to, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, data: { href: String(link.attrs.href) } });
        }
        return false;
      }
      event.preventDefault();
      openHref(String(link.attrs.href));
      return true;
    },
    handleDOMEvents: {
      keydown(view, e) {
        if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
        // Accents and input methods write into the page themselves, without handleTextInput.
        if (!e.isComposing && (e.key === 'Dead' || e.keyCode === 229)) makeRoom(view);
        return false;
      },
      compositionstart(view) {
        makeRoom(view);
        return false;
      },
      /**
       * Links are opened by the handler above (through the confirm prompt). The click itself must not reach the
       * webview's own link handling, which would open the address without asking.
       */
      click(_view, e) {
        if (e.target instanceof Element && e.target.closest('a[href]')) e.preventDefault();
        return false;
      },
    },
  },
});

export const BlockKeymap = Extension.create({
  name: 'empKeymap',
  priority: 800,
  addProseMirrorPlugins() {
    return [containTyping(this.editor)];
  },
  addKeyboardShortcuts() {
    const e = this.editor;
    const shortcuts: Record<string, () => boolean> = {
      Enter: () => {
        if (inCode(e)) return e.commands.insertContent('\n');
        if (tableEnter(e)) return true;
        const sel = e.state.selection;
        if (sel instanceof NodeSelection && ATOM_TYPES.has(sel.node.type.name)) {
          const n = sel.node;
          if ((n.type.name === 'pageRef' || n.type.name === 'pageLink') && n.attrs.pageId) {
            navigate({ t: 'page', id: String(n.attrs.pageId) });
            return true;
          }
          const info = blockFromResolved(sel.$from);
          if (!info) return false;
          const tr = e.state.tr.insert(info.end, emptyParagraphBlock(e.state.schema));
          tr.setSelection(TextSelection.create(tr.doc, info.end + 2));
          e.view.dispatch(tr.scrollIntoView());
          return true;
        }
        return splitBlock(e.state, dispatchOf(e));
      },
      'Shift-Enter': () => {
        if (inCode(e)) return e.commands.insertContent('\n');
        clearCells(e);
        if (cellDepth(e) == null) return e.commands.setHardBreak();
        // TipTap's command refuses isolating nodes, and a cell is one.
        e.view.dispatch(e.state.tr.replaceSelectionWith(e.state.schema.nodes.hardBreak.create()).scrollIntoView());
        return true;
      },
      Backspace: () => {
        if (e.commands.undoInputRule()) return true;
        const sel = e.state.selection;
        if (sel instanceof NodeSelection && ATOM_TYPES.has(sel.node.type.name)) {
          const info = blockFromResolved(sel.$from);
          if (!info) return false;
          const prev = prevVisual(e.state.doc, info);
          deleteBlocks(e.state, dispatchOf(e), [info]);
          if (prev) {
            const p = infoAt(e.state.doc, prev.pos);
            if (p) focusInfo(e, p, true);
          }
          return true;
        }
        if (clearCells(e)) return true;
        if (cellDepth(e) != null && sel.empty && sel.$from.parentOffset === 0) return true;
        return mergeBackward(e.state, dispatchOf(e));
      },
      Delete: () => {
        const sel = e.state.selection;
        if (sel instanceof NodeSelection && ATOM_TYPES.has(sel.node.type.name)) {
          const info = blockFromResolved(sel.$from);
          if (!info) return false;
          deleteBlocks(e.state, dispatchOf(e), [info]);
          return true;
        }
        if (clearCells(e)) return true;
        if (cellDepth(e) != null && sel.empty && sel.$from.parentOffset === sel.$from.parent.content.size) return true;
        return mergeForward(e.state, dispatchOf(e));
      },
      Tab: () => {
        if (inCode(e)) return e.commands.insertContent('  ');
        if (tableTab(e, false)) return true;
        if (!e.isEditable) return true;
        return indent(e.state, dispatchOf(e)) || true;
      },
      'Shift-Tab': () => {
        if (inCode(e)) return codeShiftTab(e);
        if (tableTab(e, true)) return true;
        if (!e.isEditable) return true;
        return outdent(e.state, dispatchOf(e)) || true;
      },
      'Mod-Enter': () => modEnter(e),
      'Mod-Shift-ArrowUp': () => moveBlocks(e.state, (tr) => e.view.dispatch(closeHistory(tr)), -1),
      'Mod-Shift-ArrowDown': () => moveBlocks(e.state, (tr) => e.view.dispatch(closeHistory(tr)), 1),
      'Mod-d': () => {
        duplicateBlocks(e.state, dispatchOf(e));
        return true;
      },
      'Mod-Alt-t': () => {
        toggleAll(e.state, dispatchOf(e));
        return true;
      },
      'Mod-a': () => selectAll(e),
      ArrowUp: () => arrowAcross(e, 'up'),
      ArrowDown: () => arrowAcross(e, 'down'),
      'Mod-Shift-e': () => inlineEquation(e),
      'Mod-k': () => openLinkPopover(e),
      'Mod-Alt-h': () => applyLastColor(e),
      'Mod-z': () => e.commands.undoInputRule() || seen(e, () => e.commands.undo()),
      'Mod-Shift-z': () => seen(e, () => e.commands.redo()),
      'Mod-y': () => seen(e, () => e.commands.redo()),
      'Mod-f': () => {
        const h = editorContext(e).hooks.find;
        if (!h) return false;
        h(false);
        return true;
      },
      'Mod-Alt-f': () => {
        const h = editorContext(e).hooks.find;
        if (!h) return false;
        h(true);
        return true;
      },
    };
    for (let d = 0; d <= 9; d++) shortcuts[`Mod-Alt-${d}`] = () => turnIntoShortcut(e, d);
    // Read-only (locked pages, trash): only navigation-type keys run.
    const SAFE = new Set(['Mod-a', 'ArrowUp', 'ArrowDown', 'Mod-f', 'Mod-Alt-f']);
    for (const k of Object.keys(shortcuts)) {
      if (SAFE.has(k)) continue;
      const run = shortcuts[k];
      shortcuts[k] = () => {
        if (!e.isEditable) return k === 'Mod-Enter' ? modEnterReadOnly(e) : k === 'Tab' || k === 'Shift-Tab';
        return run();
      };
    }
    return shortcuts;
  },
});
