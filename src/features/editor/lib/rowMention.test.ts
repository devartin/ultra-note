/** Mentions of rows and of headings: their links, what the clipboard says, and "Page#heading" typed in the menu. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TipTapNode } from '@/backend/types';
import { isAllowedHref, parseInternalHref, parseRowHref, rowHref } from './links';
import { inlineToMarkdown } from './markdown';
import { headingBlock, headingOf, rowInfo, splitHeading, subscribeRowInfo } from './rowInfo';

const fake = vi.hoisted(() => ({ rows: new Map<string, { title: string; done?: boolean; deletedAt?: number }>(), changed: [] as ((e: unknown) => void)[], reads: 0 }));
vi.mock('@/backend', () => {
  const text = (s: string) => ({ t: 'text', v: [{ text: s }] });
  const api = {
    db: {
      rowGet: async ({ id }: { id: string }) => {
        fake.reads++;
        const r = fake.rows.get(id);
        if (!r) throw new Error('gone');
        return { row: { id, values: { name: text(r.title), done: { t: 'check', v: !!r.done } } }, databaseId: 'db', deletedAt: r.deletedAt };
      },
      getSchema: async () => ({ database: { primaryPropId: 'name' }, properties: [{ id: 'name', type: 'title', name: 'Task', config: {} }, { id: 'done', type: 'checkbox', name: 'Done', role: 'task.done', config: {} }] }),
    },
    page: { getMeta: async () => [{ id: 'db', title: 'Tasks', kind: 'database', flags: {} }], outline: async () => [{ blockId: 'b1', level: 1, text: 'Budget 2027' }] },
  };
  return { api, default: api, listen: (name: string, f: (e: unknown) => void) => (name === 'db:changed' && fake.changed.push(f), () => undefined) };
});

const settle = () => new Promise((r) => setTimeout(r, 5));
const mention = (attrs: Record<string, unknown>): TipTapNode => ({ type: 'mention', attrs });

describe('links to rows', () => {
  it('are links of this app, apart from page links', () => {
    expect(rowHref('0190-ab')).toBe('emp://row/0190-ab');
    expect(isAllowedHref('emp://row/0190-ab')).toBe(true);
    expect(parseRowHref('emp://row/0190-ab')).toBe('0190-ab');
    expect(parseInternalHref('emp://row/0190-ab')).toBeNull();
    expect(parseRowHref('emp://page/0190-ab')).toBeNull();
    expect(isAllowedHref('emp://row/../x')).toBe(false);
  });
  it('"Lisbon#bud" is a page and a heading; "#bud" a heading of this page', () => {
    expect(splitHeading('Lisbon#bud')).toEqual({ page: 'Lisbon', heading: 'bud' });
    expect(splitHeading('#')).toEqual({ page: '', heading: '' });
    expect(splitHeading('Lisbon')).toBeNull();
  });
});

describe('a heading', () => {
  it('reads as it is called now, and one named in imported text is found by its words', async () => {
    expect(headingOf({ pageId: 'p', heading: 'Budget' })).toBe('Budget');
    expect(headingOf({ pageId: 'p', blockId: 'b1', heading: 'Budget' })).toBe('Budget');
    await settle();
    expect(headingOf({ pageId: 'p', blockId: 'b1', heading: 'Budget' })).toBe('Budget 2027');
    expect(headingOf({ pageId: 'p', blockId: 'gone', heading: 'Budget' })).toBe('Budget');
    expect(await headingBlock({ pageId: 'p', heading: 'budget 2027' })).toBe('b1');
    expect(await headingBlock({ pageId: 'p', heading: 'Nothing like it' })).toBeUndefined();
    expect(await headingBlock({ pageId: 'p' })).toBeUndefined();
  });
});

describe('what a mentioned row reads', () => {
  beforeEach(() => fake.rows.clear());
  it('its title and tick now, once however often it is mentioned; deleted, nothing', async () => {
    fake.rows.set('r', { title: 'Water plants' });
    let told = 0;
    const off = subscribeRowInfo(() => told++);
    expect(rowInfo('r')).toBeUndefined();
    expect(rowInfo('r')).toBeUndefined();
    await settle();
    expect(rowInfo('r')).toMatchObject({ title: 'Water plants', done: false });
    expect(fake.reads).toBe(1);
    fake.rows.set('r', { title: 'Water the plants', done: true });
    fake.changed.forEach((f) => f({ databaseId: 'db', rowIds: ['r'] }));
    await settle();
    expect(rowInfo('r')).toMatchObject({ title: 'Water the plants', done: true });
    fake.changed.forEach((f) => f({ databaseId: 'db', rowIds: ['other'] }));
    await settle();
    expect(fake.reads).toBe(2);
    expect(inlineToMarkdown([mention({ kind: 'row', rowId: 'r', label: 'Water plants' })])).toBe('[Water the plants](emp://row/r)');
    fake.rows.set('r', { title: 'Water the plants', deletedAt: 1 });
    fake.changed.forEach((f) => f({ databaseId: 'db' }));
    await settle();
    expect(rowInfo('r')).toBeNull();
    // The clipboard still says what it was.
    expect(inlineToMarkdown([mention({ kind: 'row', rowId: 'r', label: 'Water plants' })])).toBe('[Water plants](emp://row/r)');
    expect(told).toBeGreaterThanOrEqual(3);
    off();
  });
});
