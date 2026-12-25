import { beforeEach, describe, expect, test } from 'vitest';
import type { PageMeta } from '@/backend/types';
import { useTree } from '@/stores/tree';
import { HIGHLIGHT_TYPED } from '../extensions/inputRules';
import { blocksToMarkdown, looksLikeMarkdown, markdownToBlocks, parseInline } from './markdown';

const page = (id: string, title: string) => ({ id, title, kind: 'doc', parentId: null, deletedAt: null, flags: {} }) as unknown as PageMeta;
const marks = (src: string) => parseInline(src).map((n) => [n.text ?? n.type, (n.marks ?? []).map((m) => m.type).join()]);
const first = (md: string) => markdownToBlocks(md).map((b) => [b.content?.[0]?.type, b.content?.[0]?.attrs?.level ?? b.content?.[0]?.attrs?.start ?? null]);

beforeEach(() => useTree.setState({ byId: new Map([page('p1', 'Reading list'), page('p2', 'Ideas'), page('p3', 'Ideas')].map((p) => [p.id, p])) }));

describe('Markdown as Obsidian and Notion write it', () => {
  test('==words== are highlighted, a comparison is not', () => {
    expect(marks('Buy ==milk== now')).toEqual([['Buy ', ''], ['milk', 'highlight'], [' now', '']]);
    expect(marks('a == b == c')).toEqual([['a == b == c', '']]);
    expect(marks('if x == 1')).toEqual([['if x == 1', '']]);
  });
  test('typed the same way', () => {
    expect('Buy ==milk=='.match(HIGHLIGHT_TYPED)?.[2]).toBe('milk');
    expect('a == b =='.match(HIGHLIGHT_TYPED)).toBeNull();
    expect('a ====='.match(HIGHLIGHT_TYPED)).toBeNull();
  });
  test('a highlight goes out as it came in', () => {
    const md = 'Buy ==milk== now';
    expect(blocksToMarkdown(markdownToBlocks(md)).trim()).toBe(md);
  });
  test('[[Page]] links to the one page of that name, else stays as written', () => {
    expect(parseInline('See [[reading list]]')[1]).toMatchObject({ type: 'mention', attrs: { pageId: 'p1' } });
    expect(parseInline('[[Reading list|my books]]')[0]).toMatchObject({ text: 'my books', marks: [{ type: 'link', attrs: { href: 'emp://page/p1' } }] });
    expect(marks('[[Ideas]] and [[Nowhere]]')).toEqual([['[[Ideas]] and [[Nowhere]]', '']]);
  });
  test('a pasted list keeps the number it starts with, 1) and 1. alike', () => {
    expect(first('3) three\n4) four')).toEqual([['numberedItem', 3], ['numberedItem', null]]);
    expect(first('1. one\n2. two')).toEqual([['numberedItem', null], ['numberedItem', null]]);
  });
  test('deeper headings are the smallest', () => expect(first('#### four\n\ntext')[0]).toEqual(['heading', 3]));
  test('one line of it is enough to be read as Markdown', () => expect(looksLikeMarkdown('Buy ==milk==\nand [[Reading list]]')).toBe(true));
});
