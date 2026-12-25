/**
 * Markdown shortcuts and typography replacements (§7.2). TipTap input rules never fire inside code, inline code, during
 * IME composition or on paste. ⌘Z / Backspace right after a rule reverts just the conversion (`undoInputRule`).
 */
import { Extension, InputRule, markInputRule } from '@tiptap/core';
import type { NodeType, ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { useSettings } from '@/stores/settings';
import { isTextContent } from '../lib/blockTypes';
import { normaliseHref } from '../lib/links';
import { blockFromResolved, emptyParagraphBlock, nextSibling, rebuildContainer, infoAt } from '../lib/blocks';

const setting = (k: 'typography' | 'markdownShortcuts'): boolean => useSettings.getState().vault?.[k] !== false;

type Make = (m: RegExpMatchArray) => { type: string; attrs?: Record<string, unknown> } | null;

/** Block-level rule: only at the very start of a text block. */
function blockRule(find: RegExp, make: Make): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range, match }) => {
      if (!setting('markdownShortcuts')) return null;
      const $from = state.doc.resolve(range.from);
      const info = blockFromResolved($from);
      if (!info || !isTextContent(info.content) || $from.parent !== info.content) return null;
      if (range.from !== info.contentPos + 1) return null;
      const target = make(match);
      if (!target) return null;
      const { schema } = state;
      const type: NodeType | undefined = schema.nodes[target.type];
      if (!type) return null;
      const tr = state.tr;
      tr.delete(range.from, range.to);
      const blk = infoAt(tr.doc, info.pos);
      if (!blk) return null;
      if (type.name === 'divider' || type.name === 'mathBlock') {
        const node = type.create(target.attrs ?? null);
        const rebuilt = rebuildContainer(schema, blk, node, null);
        tr.replaceWith(blk.pos, blk.end, rebuilt);
        if (blk.group) tr.insert(blk.pos + rebuilt.nodeSize, blk.group.content);
        const placed = infoAt(tr.doc, blk.pos);
        if (!placed) return null;
        if (type.name === 'divider') {
          let next = nextSibling(tr.doc, placed);
          if (!next) {
            tr.insert(placed.end, emptyParagraphBlock(schema));
            next = infoAt(tr.doc, placed.end);
          }
          if (next) tr.setSelection(TextSelection.near(tr.doc.resolve(next.contentPos + 1)));
        } else {
          tr.setSelection(NodeSelection.create(tr.doc, placed.contentPos));
        }
        return;
      }
      if (type.name === 'codeBlock') {
        const text = blk.content.textContent;
        tr.replaceWith(blk.contentPos, blk.contentEnd, type.create(target.attrs ?? null, text ? schema.text(text) : null));
        tr.setSelection(TextSelection.create(tr.doc, blk.contentPos + 1));
        return;
      }
      tr.setNodeMarkup(blk.contentPos, type, target.attrs ?? null);
    },
  });
}

/** The word being typed is an address: "--", "..." or "->" in it are part of it. */
function inAddress($at: ResolvedPos): boolean {
  const before = $at.parent.textBetween(0, $at.parentOffset, undefined, ' ');
  const word = before.slice(before.search(/\S*$/));
  return word.includes('://') || /^(www\.|mailto:)/i.test(word);
}

function typo(find: RegExp, replace: string): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range }) => {
      if (!setting('typography')) return null;
      const $from = state.doc.resolve(range.from);
      if ($from.parent.type.spec.code || inAddress(state.doc.resolve(range.to))) return null;
      state.tr.insertText(replace, range.from, range.to);
    },
  });
}

/** ==marked==, with no space just inside the marks ("a == b == c" is a sentence about equality). */
export const HIGHLIGHT_TYPED = /(?:^|\s)(==(?![\s=])([^=]+)(?<!\s)==)$/;

export const MarkdownShortcuts = Extension.create({
  name: 'empInputRules',
  priority: 120,
  addInputRules() {
    const { schema } = this.editor;
    return [
      // There are three sizes of heading: "#### " to "###### " are the smallest.
      blockRule(/^(#{1,6})\s$/, (m) => ({ type: 'heading', attrs: { level: Math.min(3, m[1].length), toggle: false, collapsed: false } })),
      blockRule(/^[-*+]\s$/, () => ({ type: 'bulletItem' })),
      // "3. " starts the list at 3 (Markdown's rule); letters and roman numerals start at the beginning.
      blockRule(/^(\d{1,3}(?=[.)])|[a-z](?=\.)|(?:i{1,3}|iv|v)(?=\.))[.)]\s$/, (m) => ({ type: 'numberedItem', attrs: { start: /^\d+$/.test(m[1]) && Number(m[1]) !== 1 ? Number(m[1]) : null } })),
      blockRule(/^\[( ?)\]\s$/, () => ({ type: 'todoItem', attrs: { checked: false } })),
      blockRule(/^\[[xX]\]\s$/, () => ({ type: 'todoItem', attrs: { checked: true } })),
      blockRule(/^>\s$/, () => ({ type: 'toggle', attrs: { collapsed: false } })),
      blockRule(/^["“]\s$/, () => ({ type: 'quote' })),
      blockRule(/^(?:---|—-)$/, () => ({ type: 'divider' })),
      blockRule(/^```([\w+#.-]*)\s$/, (m) => ({ type: 'codeBlock', attrs: { language: m[1] ? m[1].toLowerCase() : 'plain', wrap: false, caption: '' } })),
      blockRule(/^\$\$\s$/, () => ({ type: 'mathBlock', attrs: { latex: '' } })),
      markInputRule({ find: /(?:^|\s)(~~(?!\s)([^~]+)(?<!\s)~~)$/, type: schema.marks.strike }),
      markInputRule({ find: /(?:^|\s)(~(?!\s)([^~]+)(?<!\s)~)$/, type: schema.marks.strike }),
      markInputRule({ find: HIGHLIGHT_TYPED, type: schema.marks.highlight }),
      // [text](address)
      new InputRule({
        find: /(?<!!)\[([^[\]\n]+)\]\((\S+)\)$/,
        handler: ({ state, range, match }) => {
          if (!setting('markdownShortcuts')) return null;
          const href = normaliseHref(match[2]);
          // "(…Foo_(bar" is not closed yet.
          if (!href || match[2].split('(').length !== match[2].split(')').length) return null;
          state.tr.replaceWith(range.from, range.to, schema.text(match[1], [schema.marks.link.create({ href })])).removeStoredMark(schema.marks.link);
        },
      }),
      new InputRule({
        find: /\$\$([^$\n]+)\$\$$/,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.spec.code) return null;
          const latex = match[1].trim();
          if (!latex) return null;
          state.tr.replaceWith(range.from, range.to, schema.nodes.mathInline.create({ latex }));
        },
      }),
      typo(/<->$/, '↔'),
      typo(/←>$/, '↔'),
      typo(/->$/, '→'),
      typo(/<-$/, '←'),
      typo(/>=$/, '≥'),
      typo(/<=$/, '≤'),
      typo(/!=$/, '≠'),
      typo(/(?<=[^\s-])--$/, '—'),
      // Between two words the dash comes with the space after it: "run --version" keeps its two dashes.
      new InputRule({
        find: /(^|\s)--\s$/,
        handler: ({ state, range, match }) => {
          if (!setting('typography')) return null;
          if (state.doc.resolve(range.from).parent.type.spec.code) return null;
          state.tr.insertText(`${match[1]}— `, range.from, range.to);
        },
      }),
      typo(/\.\.\.$/, '…'),
      typo(/\([cC]\)$/, '©'),
    ];
  },
});
