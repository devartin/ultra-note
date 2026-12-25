/**
 * Pasting several blocks into a line of text. The first one joins the line, the others follow as blocks of their own, and
 * what stood after the caret ends up behind the last. (ProseMirror's own fitting made the second of two blocks a child of
 * the first: a heading and a paragraph from a web page came out nested.)
 */
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { blockFromResolved } from './blocks';
import { cellAt } from './tables';

const isLine = (n: PMNode | null | undefined): n is PMNode => !!n?.isTextblock && !n.type.spec.code;

/** A piece of a selection that began inside a nested block has no line of its own: that is for ProseMirror to fit. */
const whole = (b: PMNode): boolean => {
  try {
    b.check();
    return b.type.name === 'blockContainer';
  } catch {
    return false;
  }
};

/** Null when it is not that case: one block, a table cell, code, an empty paragraph (which the blocks replace whole). */
export function pasteBlocks(state: EditorState, blocks: readonly PMNode[]): Transaction | null {
  if (blocks.length < 2 || !blocks.every(whole)) return null;
  const tr = state.tr.deleteSelection();
  const { $from } = tr.selection;
  const line = $from.parent;
  const info = blockFromResolved($from);
  if (!info || !isLine(line) || info.content !== line || cellAt($from) || (!line.content.size && line.type.name === 'paragraph')) return null;
  const { schema } = state;
  const first = blocks[0].firstChild;
  const joins = isLine(first);
  // What was under the first block stays right after it.
  const under: PMNode[] = [];
  if (joins && blocks[0].childCount > 1) blocks[0].child(1).forEach((c) => under.push(c));
  const rest = [...(joins ? under : [blocks[0]]), ...blocks.slice(1)];
  const tail = line.content.cut($from.parentOffset);
  const lineEnd = $from.end();
  tr.replaceWith($from.pos, lineEnd, joins ? first.content : Fragment.empty);
  const last = rest[rest.length - 1];
  let caret = last.nodeSize;
  if (tail.size) {
    const words = last.firstChild;
    if (isLine(words) && last.childCount === 1) {
      rest[rest.length - 1] = last.copy(Fragment.from(words.copy(words.content.append(tail))));
      caret = 2 + words.content.size;
    } else rest.push(schema.nodes.blockContainer.create(null, schema.nodes.paragraph.create(null, tail)));
  } else if (isLine(last.firstChild) && last.childCount === 1) caret = 2 + last.firstChild.content.size;
  const at = tr.mapping.map(info.end);
  tr.insert(at, rest);
  const before = rest.slice(0, tail.size && !(isLine(last.firstChild) && last.childCount === 1) ? -2 : -1).reduce((n, b) => n + b.nodeSize, 0);
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + before + caret, tr.doc.content.size)), -1));
  return tr;
}
