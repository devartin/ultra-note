/** After "/" something is inserted: one undo takes it back with the slash, and what is typed after a photo is kept. */
import { getSchema } from '@tiptap/core';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { history, redo, undo } from '@tiptap/pm/history';
import { EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { seen } from '../extensions/keymap';
import { consumeTr } from '../extensions/suggest';
import { schemaExtensions } from '../schema';
import { insertBlock, placeAsset } from './blocks';

const schema: Schema = getSchema(schemaExtensions());
const block = (type: string, text = '', attrs: Record<string, unknown> = {}) => ({
  type: 'blockContainer',
  attrs: { id: Math.random().toString(36).slice(2, 14).padEnd(12, '0') },
  content: [{ type, attrs, content: text ? [{ type: 'text', text }] : undefined }],
});
const docOf = (...blocks: unknown[]): PMNode => schema.nodeFromJSON({ type: 'doc', content: [{ type: 'blockGroup', content: blocks }] });
const kinds = (doc: PMNode) => {
  const out: string[] = [];
  doc.firstChild?.forEach((c) => void out.push(`${c.firstChild!.type.name}:${c.firstChild!.textContent}`));
  return out;
};

/** A stand-in for the editor: its state, and time that passes between two actions. */
function desk(doc: PMNode) {
  let clock = 1000;
  const e = {
    state: EditorState.create({ doc, plugins: [history({ newGroupDelay: 500 })] }),
    dispatch(tr: Transaction) {
      e.state = e.state.apply(tr.setTime(clock));
    },
    type(text: string, pause = 0) {
      for (const ch of text) {
        clock += 50 + pause;
        e.dispatch(e.state.tr.insertText(ch));
      }
    },
    wait: (ms: number) => void (clock += ms),
    undo: () => seen(e, () => undo(e.state, e.dispatch)),
    redo: () => seen(e, () => redo(e.state, e.dispatch)),
  };
  return e;
}

describe('undo after the "/" menu', () => {
  for (const [name, pause, before] of [['typed quickly', 0, 0], ['typed slowly', 700, 700], ['chosen after a while', 0, 5000]] as const) {
    it(`takes the slash back with what was inserted (${name})`, () => {
      const e = desk(docOf(block('paragraph', 'Hello'), block('paragraph')));
      e.dispatch(e.state.tr.setSelection(TextSelection.atEnd(e.state.doc)));
      e.type('Bye');
      e.wait(2000);
      const from = e.state.selection.from;
      e.type(' /tab', pause);
      e.wait(before);
      e.dispatch(consumeTr(e.state, { kind: 'slash', from: from + 1, to: e.state.selection.from }));
      insertBlock(e.state, e.dispatch, schema.nodes.divider.create(), { focus: 'after' });
      expect(kinds(e.state.doc)).toEqual(['paragraph:Hello', 'paragraph:Bye ', 'divider:', 'paragraph:']);
      expect(e.undo()).toBe(true);
      expect(kinds(e.state.doc)).toEqual(['paragraph:Hello', 'paragraph:Bye ']);
      e.redo();
      expect(kinds(e.state.doc)).toEqual(['paragraph:Hello', 'paragraph:Bye ', 'divider:', 'paragraph:']);
      e.undo();
      // The next one changes something again; no key press is spent on the slash that is gone.
      expect(e.undo()).toBe(true);
      expect(kinds(e.state.doc)[1]).not.toContain('/');
      expect(kinds(e.state.doc)[1]).not.toBe('paragraph:Bye ');
    });
  }
});

describe('a photo or file put into its empty block', () => {
  const empty = () => {
    const doc = docOf(block('paragraph', 'Before'), block('image'));
    let pos = -1;
    doc.descendants((n, p) => void (n.type.name === 'image' && (pos = p)));
    const s = EditorState.create({ doc, plugins: [history()] });
    return { pos, state: s.apply(s.tr.setSelection(NodeSelection.create(doc, pos))) };
  };

  it('leaves the caret on an empty line under it, so the next words are written', () => {
    const { state, pos } = empty();
    const tr = placeAsset(state, pos, { assetId: 'a1', pendingUrl: null }, true)!;
    const after = state.apply(tr);
    expect(after.doc.nodeAt(pos)?.attrs.assetId).toBe('a1');
    expect(kinds(after.apply(after.tr.insertText('Miradouro')).doc)).toEqual(['paragraph:Before', 'image:', 'paragraph:Miradouro']);
  });

  it('uses the empty line that is there', () => {
    const doc = docOf(block('image'), block('paragraph'));
    const s = EditorState.create({ doc });
    const after = s.apply(placeAsset(s, 2, { assetId: 'a1' }, true)!);
    expect(kinds(after.doc)).toEqual(['image:', 'paragraph:']);
  });

  it('leaves the caret of someone who writes elsewhere', () => {
    const { state, pos } = empty();
    const there = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
    const after = there.apply(placeAsset(there, pos, { assetId: 'a1' }, false)!);
    expect(after.selection.from).toBe(5);
    expect(after.doc.childCount).toBe(1);
  });
});
