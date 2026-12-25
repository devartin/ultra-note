/**
 * What the keys above the keyboard show and do. Pure over the editor's state, so a test can hold it; EditorBar.tsx only
 * draws it.
 *
 * The two keys in the middle follow the caret (calm plan, Note): plain text has Photo and Mention, a line of a list
 * Outdent and Indent, a selection or a link Bold and Link, a table its rows. Everything is always in the Aa panel too.
 */
import type { Editor } from '@tiptap/core';
import { redoDepth, undoDepth } from '@tiptap/pm/history';
import type { EditorState } from '@tiptap/pm/state';
import { currentTarget, isTextContent, TURN_INTO, type TurnIntoTarget } from '@/features/editor/lib/blockTypes';
import { blockFromResolved, currentBlock, indent, infoAt, outdent, parentOf, prevSibling, turnInto, turnIntoNeedsConfirm, type BlockInfo } from '@/features/editor/lib/blocks';
import { applyTextType, insertAtom } from '@/features/editor/lib/editorCommands';
import { markTried } from '@/stores/checklist';
import { cellAt, changeTable, columnCount, type TableOp } from '@/features/editor/lib/tables';

/** The kinds of block a phone can make, by their TURN_INTO key; `divider` is one of its own. */
export type BlockKey = 'paragraph' | 'h1' | 'h2' | 'h3' | 'todo' | 'bullet' | 'numbered' | 'toggle' | 'quote' | 'callout' | 'code' | 'divider';

export type Middle = 'text' | 'list' | 'marks' | 'table';

export interface BarState {
  middle: Middle;
  /** The kind of every selected block, null when they differ. */
  block: BlockKey | null;
  bold: boolean;
  /** The address of the link at the caret or in the selection. */
  link: string | null;
  /** Text is selected. */
  selected: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canIndent: boolean;
  canOutdent: boolean;
  /** In a block of code nothing has marks, links or mentions. */
  code: boolean;
}

const LISTS = new Set(['bulletItem', 'numberedItem', 'todoItem', 'toggle']);

/** Blocks whose own text the selection touches, in document order. */
export function selectedBlocksOf(state: EditorState): BlockInfo[] {
  const { from, to, $from } = state.selection;
  const out: BlockInfo[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== 'blockContainer') return true;
    const info = infoAt(state.doc, pos);
    // A container is touched by its children too: only those whose own line is in the selection count.
    if (info && info.contentEnd > from && info.contentPos < to && (isTextContent(info.content) || info.content.type.name === 'codeBlock')) out.push(info);
    return true;
  });
  if (out.length) return out;
  const one = blockFromResolved($from);
  return one && (isTextContent(one.content) || one.content.type.name === 'codeBlock') ? [one] : [];
}

function linkAt(state: EditorState): string | null {
  const type = state.schema.marks.link;
  const { from, to, empty, $from } = state.selection;
  if (empty) return ($from.marks().find((m) => m.type === type)?.attrs.href as string | undefined) ?? null;
  let href: string | null = null;
  state.doc.nodesBetween(from, to, (n) => {
    href ??= (n.marks.find((m) => m.type === type)?.attrs.href as string | undefined) ?? null;
    return href === null;
  });
  return href;
}

function boldOn(state: EditorState): boolean {
  const type = state.schema.marks.bold;
  if (!type) return false;
  const { from, to, empty, $from } = state.selection;
  return empty ? !!type.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, type);
}

export function barState(state: EditorState): BarState {
  const { selection } = state;
  const blocks = selectedBlocksOf(state);
  const keys = new Set(blocks.map((b) => currentTarget(b.content)?.key ?? null));
  const here = currentBlock(state);
  const parent = here ? parentOf(state.doc, here) : null;
  const before = here ? prevSibling(state.doc, here) : null;
  const code = selection.$from.parent.type.name === 'codeBlock';
  const selected = !selection.empty && blocks.length > 0 && !code;
  const link = code ? null : linkAt(state);
  const inTable = !!cellAt(selection.$from);
  const inList = !!here && (LISTS.has(here.content.type.name) || !!parent);
  return {
    middle: selected || link ? 'marks' : inTable ? 'table' : inList ? 'list' : 'text',
    block: keys.size === 1 ? ([...keys][0] as BlockKey | null) : null,
    bold: !code && boldOn(state),
    link,
    selected,
    canUndo: undoDepth(state) > 0,
    canRedo: redoDepth(state) > 0,
    canIndent: !!before && isTextContent(before.content) && before.content.type.name !== 'heading' && !inTable,
    canOutdent: !!parent && !inTable,
    code,
  };
}

const target = (key: string): TurnIntoTarget => TURN_INTO.find((t) => t.key === key) ?? TURN_INTO[0];
const dispatchOf = (editor: Editor) => (tr: Parameters<Editor['view']['dispatch']>[0]) => editor.view.dispatch(tr);

/**
 * Make the selected lines this kind of block; pressed again they are plain text, as every list key does. Returns true
 * when lines inside a block were flattened, which is worth saying.
 */
export function applyBlock(editor: Editor, key: BlockKey): boolean {
  // "Add a heading or a list" on the Getting Started page.
  markTried('try_slash');
  if (key === 'divider') {
    insertAtom(editor, 'divider', null, 'after');
    return false;
  }
  const blocks = selectedBlocksOf(editor.state);
  const on = blocks.length > 0 && blocks.every((b) => currentTarget(b.content)?.key === key);
  const to = target(on ? 'paragraph' : key);
  if (!blocks.length) {
    applyTextType(editor, to);
    return false;
  }
  const flattens = turnIntoNeedsConfirm(blocks, to);
  turnInto(editor.state, dispatchOf(editor), blocks, to);
  return flattens;
}

export function shiftBlock(editor: Editor, dir: 1 | -1): void {
  const all = selectedBlocksOf(editor.state);
  const tops = all.filter((b) => !all.some((o) => o !== b && o.pos < b.pos && o.end >= b.end));
  (dir > 0 ? indent : outdent)(editor.state, dispatchOf(editor), tops.length ? tops : undefined);
}

/** Change the table around the caret: `at` is worked out from the cell. */
export function changeTableHere(editor: Editor, op: Exclude<TableOp['op'], 'sort'>, shift = 0): boolean {
  const c = cellAt(editor.state.selection.$from);
  if (!c) return false;
  const line = op.endsWith('Row') ? c.row : c.col;
  const change: TableOp = op === 'moveRow' || op === 'moveColumn' ? { op, from: line, to: line + shift } : { op, at: line + shift };
  const tr = changeTable(editor.state, c.tablePos, change, { row: c.row, col: c.col });
  if (!tr) return false;
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function tableSize(editor: Editor): { rows: number; cols: number } {
  const c = cellAt(editor.state.selection.$from);
  return c ? { rows: c.table.childCount, cols: columnCount(c.table) } : { rows: 0, cols: 0 };
}

/** Type "@" where the caret is, so the list of pages and dates opens; it needs a space before it. */
export function startMention(editor: Editor): void {
  const { view } = editor;
  const { $from } = view.state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
  if (before && !/[\s(]$/.test(before)) view.dispatch(view.state.tr.insertText(' '));
  const { from, to } = view.state.selection;
  const taken = view.someProp('handleTextInput', (f) => f(view, from, to, '@', () => view.state.tr.insertText('@', from, to)));
  if (!taken) view.dispatch(view.state.tr.insertText('@', from, to));
}
