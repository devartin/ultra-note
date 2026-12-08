/**
 * Markdown export then import of blocks only Ultranote has (chart, key number, watchlist, contents): the browser
 * preview's exporter and importer keep them, nested ones included, as Rust does (r4#4), and a bare `emp-block` written
 * by earlier builds still imports as a block (x1). Markdown as the desktop app writes it (a blank line after a block
 * under an item, then more of the item) reads as Rust reads it (r2A-2 #1), and so does hand-written Markdown with
 * under-indented lines, soft line breaks and lazy lines (r2A-2 review).
 */
import { describe, expect, test } from 'vitest';
import { docToMarkdown } from '@/backend/mock/commands/export';
import { markdownToDoc, parseMarkdown } from '@/backend/mock/commands/import';
import type { TipTapDoc, TipTapNode } from '@/backend/types';

/** Block kinds, nested ones indented two spaces a level. */
function tree(doc: TipTapDoc): string[] {
  const out: string[] = [];
  const walk = (group: TipTapNode | undefined, depth: number) => {
    for (const c of group?.content ?? []) {
      if (c.type !== 'blockContainer') continue;
      out.push('  '.repeat(depth) + c.content?.[0]?.type);
      if (c.content?.[1]?.type === 'blockGroup') walk(c.content[1], depth + 1);
    }
  };
  for (const g of doc.content ?? []) walk(g, 0);
  return out;
}

/** Blocks with their text (a line break as ⏎), as Rust's `tree_text` test helper writes them. */
function treeText(doc: TipTapDoc): string[] {
  const out: string[] = [];
  const walk = (group: TipTapNode | undefined, depth: number) => {
    for (const c of group?.content ?? []) {
      if (c.type !== 'blockContainer') continue;
      const content = c.content?.[0];
      const text = (content?.content ?? []).map((t) => (t.type === 'text' ? (t.text ?? '') : t.type === 'hardBreak' ? '⏎' : '')).join('');
      out.push('  '.repeat(depth) + content?.type + (text && content?.type !== 'codeBlock' ? `:${text}` : ''));
      if (c.content?.[1]?.type === 'blockGroup') walk(c.content[1], depth + 1);
    }
  };
  for (const g of doc.content ?? []) walk(g, 0);
  return out;
}

let n = 0;
const C = (content: TipTapNode, kids?: TipTapNode[]): TipTapNode => ({ type: 'blockContainer', attrs: { id: `blk${String(n++).padStart(9, '0')}` }, content: kids ? [content, { type: 'blockGroup', content: kids }] : [content] });
const text = (t: string): TipTapNode[] => [{ type: 'text', text: t }];
const source = { kind: 'sheet', workbookId: 'wb1', range: 'Data!A1:B3', sheetId: 's1' };
const chart: TipTapNode = { type: 'chart', attrs: { source, spec: { type: 'bar', x: { prop: '$created' }, y: [{ agg: 'sum' }] } } };

describe('emp-block fences', () => {
  test('chart, key number, watchlist and contents survive export and import, nested ones under their item', () => {
    const doc: TipTapDoc = {
      type: 'doc',
      attrs: { schemaVersion: 1 },
      content: [
        {
          type: 'blockGroup',
          content: [
            C({ type: 'paragraph', content: text('Before') }),
            C(chart, [C({ type: 'paragraph', content: text('Under the chart') })]),
            C({ type: 'kpi', attrs: { source, agg: 'sum', label: 'Total', format: 'number' } }),
            C({ type: 'watchlist', attrs: { watchlistId: null } }),
            C({ type: 'toc', attrs: {} }),
            C({ type: 'bulletItem', content: text('Item with a chart') }, [C(chart)]),
            C({ type: 'bulletItem', content: text('Next item') }, [C({ type: 'bulletItem', content: text('Deeper') }, [C(chart)])]),
            C({ type: 'paragraph', content: text('After') }),
          ],
        },
      ],
    };
    const back = markdownToDoc(docToMarkdown(doc));
    // A chart cannot own blocks: as in Rust's import (its `normalize`), what was under it follows it.
    expect(tree(back)).toEqual(['paragraph', 'chart', 'paragraph', 'kpi', 'watchlist', 'toc', 'bulletItem', '  chart', 'bulletItem', '  bulletItem', '    chart', 'paragraph']);
    expect(JSON.stringify(back)).toContain('"label":"Total"');
  });

  test('a bare block from an earlier export imports as a block, with a fresh id', () => {
    const md = [
      'Before',
      '',
      '```emp-block',
      '{"type":"chart","attrs":{"source":null,"spec":null}}',
      '```',
      '',
      '- Item',
      '  ```emp-block',
      '  {"type":"kpi","attrs":{"label":"Net"}}',
      '  ```',
      '',
      '```emp-block',
      '{"type":"toc"}',
      '```',
      '',
      'After',
    ].join('\n');
    let id = 0;
    const parsed = parseMarkdown(md, {}, { blockId: () => `new${String(id++).padStart(9, '0')}` });
    const doc: TipTapDoc = { type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: parsed.blocks }] };
    expect(tree(doc)).toEqual(['paragraph', 'chart', 'bulletItem', '  kpi', 'toc', 'paragraph']);
    const kpi = parsed.blocks[2].content?.[1]?.content?.[0];
    expect(kpi?.type).toBe('blockContainer');
    expect(String(kpi?.attrs?.id)).toMatch(/^new\d{9}$/);
    expect(kpi?.content?.[0]?.attrs?.label).toBe('Net');
  });

  test('an emp-block that is not a block stays code', () => {
    const doc = markdownToDoc('```emp-block\n{"type":"text","text":"x"}\n```\n\n```emp-block\nnot json\n```\n');
    expect(tree(doc)).toEqual(['codeBlock', 'codeBlock']);
  });

  test('blocks under a numbered item stay under it, also past item 9', () => {
    const items = Array.from({ length: 10 }, (_, i) =>
      C({ type: 'numberedItem', content: text(`item ${i + 1}`) }, i === 0 || i === 9 ? [C({ type: 'bulletItem', content: text('inner') }), C({ type: 'toc', attrs: {} })] : undefined),
    );
    const doc: TipTapDoc = { type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: items }] };
    const md = docToMarkdown(doc);
    expect(md).toContain('10. item 10\n    - inner\n');
    const kinds = tree(markdownToDoc(md));
    expect(kinds.filter((k) => k === 'numberedItem')).toHaveLength(10);
    expect(kinds.slice(0, 3)).toEqual(['numberedItem', '  bulletItem', '  toc']);
    expect(kinds.slice(-3)).toEqual(['numberedItem', '  bulletItem', '  toc']);
  });

  test('Markdown as the desktop app writes it: what follows a block under an item after a blank line stays in the item', () => {
    // Rust writes a blank line after every emp-block fence, nested ones too, and before a paragraph under an item; a
    // blank line ends no item whose text the next line still reaches (CommonMark, as Rust's importer reads it).
    const fenced = (pad: string, block: TipTapNode) => [`${pad}\`\`\`emp-block`, pad + JSON.stringify(C(block)), `${pad}\`\`\``, ''];
    const md = [
      'Top',
      '',
      '- Item A',
      ...fenced('  ', chart),
      '  - Sub after chart',
      '- Item B',
      '- [ ] Task',
      ...fenced('  ', { type: 'kpi', attrs: { source, agg: 'sum', label: 'Total', format: 'number' } }),
      'Between',
      '',
      '9. Step 9',
      '',
      '   Note under nine',
      '',
      '10. Step 10',
      ...fenced('    ', { type: 'watchlist', attrs: { watchlistId: null } }),
      '- Level 1',
      '  - Level 2',
      ...fenced('    ', chart),
      '  - Back at level 2',
      '- Code holder',
      '  ```js',
      '  let x = 1;',
      '  ```',
      '',
      '  > Quote in the item',
      '',
      'End',
    ].join('\n');
    const doc = markdownToDoc(md);
    expect(tree(doc)).toEqual([
      'paragraph',
      'bulletItem', '  chart', '  bulletItem',
      'bulletItem',
      'todoItem', '  kpi',
      'paragraph',
      'numberedItem', '  paragraph',
      'numberedItem', '  watchlist',
      'bulletItem', '  bulletItem', '    chart', '  bulletItem',
      'bulletItem', '  codeBlock', '  quote',
      'paragraph',
    ]);
    const nine = doc.content[0].content?.[5];
    expect(nine?.content?.[0]?.content).toEqual(text('Step 9'));
    expect(nine?.content?.[1]?.content?.[0]?.content?.[0]?.content).toEqual(text('Note under nine'));
  });

  test('a paragraph under an item and a sub-list after a block under it survive export and import', () => {
    const doc: TipTapDoc = {
      type: 'doc',
      attrs: { schemaVersion: 1 },
      content: [
        {
          type: 'blockGroup',
          content: [
            C({ type: 'bulletItem', content: text('Item A') }, [C(chart), C({ type: 'bulletItem', content: text('Sub after chart') })]),
            C({ type: 'numberedItem', content: [...text('Step 1'), { type: 'hardBreak' }, ...text('second line')] }, [C({ type: 'paragraph', content: text('Note under one') })]),
            C({ type: 'numberedItem', content: text('Step 2') }),
            C({ type: 'paragraph', content: text('After') }),
          ],
        },
      ],
    };
    const md = docToMarkdown(doc);
    expect(md).toContain('1. Step 1\\\n   second line\n\n   Note under one\n');
    const back = markdownToDoc(md);
    expect(tree(back)).toEqual(['bulletItem', '  chart', '  bulletItem', 'numberedItem', '  paragraph', 'numberedItem', 'paragraph']);
    expect(back.content[0].content?.[1]?.content?.[0]?.content).toEqual([...text('Step 1'), { type: 'hardBreak' }, ...text('second line')]);
  });

  test('front matter: the page’s own title, id and dates are not shown again; other keys are, a line each, as in Rust', () => {
    const own = parseMarkdown('---\ntitle: "Trip"\nid: 01a2\ncreated: 2026-12-02T13:55:48Z\nupdated: 2026-12-02T13:55:48Z\n---\n\n# Trip\n\nBody\n', {}, { takeTitle: true });
    expect(own.title).toBe('Trip');
    expect(own.blocks.map((c) => c.content?.[0]?.type)).toEqual(['paragraph']);
    const other = parseMarkdown('---\ntitle: Trip\nauthor: Sam\nstatus: draft\n---\nBody\n', {}, { takeTitle: true });
    expect(other.blocks[0].content?.[0]?.type).toBe('callout');
    expect(other.blocks[0].content?.[0]?.content).toEqual([...text('author: Sam'), { type: 'hardBreak' }, ...text('status: draft')]);
  });

  test('a code block indented under a list item stays under it', () => {
    const doc = markdownToDoc('- Steps\n  ```sh\n  npm test\n  ```\n- Done\n');
    expect(tree(doc)).toEqual(['bulletItem', '  codeBlock', 'bulletItem']);
  });
  test('hand-written Markdown reads as Rust reads it: under-indented lines, soft breaks, lazy lines, quote paragraphs', () => {
    // The same text and tree as Rust's `under_indented_lines_soft_breaks_and_lazy_lines_read_as_commonmark`
    // (crates/emp-store/src/import/markdown.rs). A block or a sub-list is under an item only when it reaches the item's
    // text column, not just past its marker (r2A-2 review: "1. Step one" then "  - sub" is a list of its own).
    const md =
      '1. Step one\n  - two-space sub\n2. Step two\n  ```js\n  two-space fence\n  ```\n3. Step three\n  > two-space quote\n\n- Bullet\n ```js\n one-space fence\n ```\n\n- Lazy item\ncontinues lazily\n- Item with  \n  a hard break\n- C\n      six-space line\n\nPara\n    four-space continuation\n\nHard  \nbreak\n\n> Quote line one\n> line two  \n> after a break\n>\n> Second quote paragraph\n\n- a\n  ```js\n  let x = 1;\n  ```\n  More of a\n  - b\n   - c\n\n10. Ten\n   - three-space bullet\n\nEnd\n';
    expect(treeText(markdownToDoc(md))).toEqual([
      'numberedItem:Step one',
      'bulletItem:two-space sub',
      'numberedItem:Step two',
      'codeBlock',
      'numberedItem:Step three',
      'quote:two-space quote',
      'bulletItem:Bullet',
      'codeBlock',
      'bulletItem:Lazy item continues lazily',
      'bulletItem:Item with⏎a hard break',
      'bulletItem:C six-space line',
      'paragraph:Para four-space continuation',
      'paragraph:Hard⏎break',
      'quote:Quote line one line two⏎after a break',
      '  paragraph:Second quote paragraph',
      'bulletItem:a',
      '  codeBlock',
      '  paragraph:More of a',
      '  bulletItem:b',
      '  bulletItem:c',
      'numberedItem:Ten',
      'bulletItem:three-space bullet',
      'paragraph:End',
    ]);
  });

  test('the review file: under-indented children of numbered and bullet items stay at the top', () => {
    const md = '# Edge numbered\n\n1. Step one\n  - two-space sub under numbered\n2. Step two\n  ```js\n  two-space fence under numbered\n  ```\n3. Step three\n  > two-space quote under numbered\n\n- Bullet\n ```js\n one-space fence under bullet\n ```\n\nEnd\n';
    const parsed = parseMarkdown(md, {}, { takeTitle: true });
    expect(parsed.title).toBe('Edge numbered');
    expect(tree({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: parsed.blocks }] })).toEqual([
      'numberedItem',
      'bulletItem',
      'numberedItem',
      'codeBlock',
      'numberedItem',
      'quote',
      'bulletItem',
      'codeBlock',
      'paragraph',
    ]);
  });
});
