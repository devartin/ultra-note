/** Two blocks pasted into a line used to nest the second under the first. */
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import { schemaExtensions } from '../schema';
import { pasteBlocks } from './pasteBlocks';

const schema = getSchema(schemaExtensions());
let n = 0;
const block = (type: string, text: string, attrs = {}, kids: PMNode[] = []) =>
  schema.nodes.blockContainer.create({ id: `b${++n}` }, [schema.nodes[type].create(attrs, text ? schema.text(text) : null), ...(kids.length ? [schema.nodes.blockGroup.create(null, kids)] : [])]);
const state = (text: string, caret: number, to = caret) => {
  const doc = schema.nodes.doc.create(null, schema.nodes.blockGroup.create(null, [block('paragraph', text), block('paragraph', 'Next')]));
  const s = EditorState.create({ doc });
  return s.apply(s.tr.setSelection(TextSelection.create(doc, 3 + caret, 3 + to)));
};
const out = (doc: PMNode) => {
  const lines: string[] = [];
  const walk = (g: PMNode, depth: number) => g.forEach((b) => {
    lines.push(`${'>'.repeat(depth)}${b.firstChild!.type.name} ${b.firstChild!.textContent}`);
    if (b.childCount > 1) walk(b.child(1), depth + 1);
  });
  walk(doc.firstChild!, 0);
  return lines;
};
const paste = (s: EditorState, ...blocks: PMNode[]) => {
  const tr = pasteBlocks(s, blocks)!;
  tr.doc.check();
  return { lines: out(tr.doc), before: tr.selection.$from.parent.textBetween(0, tr.selection.$from.parentOffset) };
};

describe('several blocks pasted into a line', () => {
  test('two blocks stay beside each other', () =>
    expect(paste(state('Hello ', 6), block('paragraph', 'a'), block('heading', 'b', { level: 2 }))).toEqual({ lines: ['paragraph Hello a', 'heading b', 'paragraph Next'], before: 'b' }));
  test('what stood after the caret goes behind the last', () =>
    expect(paste(state('Hello world', 6), block('paragraph', 'a'), block('paragraph', 'b'))).toEqual({ lines: ['paragraph Hello a', 'paragraph bworld', 'paragraph Next'], before: 'b' }));
  test('a selection is replaced', () => expect(paste(state('Hello world', 0, 5), block('paragraph', 'a'), block('paragraph', 'b')).lines).toEqual(['paragraph a', 'paragraph b world', 'paragraph Next']));
  test('what was under the first or the last block is kept', () =>
    expect(paste(state('Hello world', 6), block('bulletItem', 'a', {}, [block('bulletItem', 'a1')]), block('bulletItem', 'b', {}, [block('bulletItem', 'b1')])).lines).toEqual([
      'paragraph Hello a', 'bulletItem a1', 'bulletItem b', '>bulletItem b1', 'paragraph world', 'paragraph Next',
    ]));
  test('nothing that is not a line of text joins one', () => expect(paste(state('Hello', 5), schema.nodes.blockContainer.create({ id: 'd' }, schema.nodes.divider.create()), block('paragraph', 'b')).lines).toEqual(['paragraph Hello', 'divider ', 'paragraph b', 'paragraph Next']));
  test('an empty bullet takes the first one', () => {
    const doc = schema.nodes.doc.create(null, schema.nodes.blockGroup.create(null, [block('bulletItem', '')]));
    expect(paste(EditorState.create({ doc, selection: TextSelection.create(doc, 3) }), block('paragraph', 'a'), block('paragraph', 'b')).lines).toEqual(['bulletItem a', 'paragraph b']);
  });
  test('one block, or an empty line, is not this case', () => {
    expect(pasteBlocks(state('Hello', 5), [block('paragraph', 'a')])).toBeNull();
    expect(pasteBlocks(state('', 0), [block('paragraph', 'a'), block('paragraph', 'b')])).toBeNull();
  });
});
