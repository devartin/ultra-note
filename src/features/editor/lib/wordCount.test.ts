/** Word count: scripts, joined words, lists and what is not text. */
import { describe, expect, it, vi } from 'vitest';
import type { TipTapNode } from '@/backend/types';
import { count, countSentence, countWords, readingTime, savedText } from './wordCount';

vi.mock('@/backend', () => ({ api: {}, default: {}, listen: () => () => undefined }));

const p = (...content: TipTapNode[]): TipTapNode => ({ type: 'blockContainer', attrs: { id: 'x' }, content: [{ type: 'paragraph', content }] });
const t = (text: string): TipTapNode => ({ type: 'text', text });

describe('word count', () => {
  it('counts words as a reader does', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('One two,  three.')).toBe(3);
    expect(countWords('L’été à Zürich, café crème')).toBe(5);
    expect(countWords('A well-known fact, 24/7')).toBe(4);
    expect(countWords('It costs $1,250.50 today')).toBe(4);
    expect(countWords('- - — …')).toBe(0);
    expect(countWords('東京に行きます')).toBeGreaterThan(1);
  });
  it('counts characters without line ends, an accent or an emoji as one', () => {
    expect(count('é👍\nab').characters).toBe(4);
  });
  it('reads a saved page: blocks never run together, databases are not words', () => {
    const doc: TipTapNode[] = [{ type: 'blockGroup', content: [p(t('First line')), p(t('second '), { type: 'text', text: 'bold', marks: [{ type: 'bold' }] }), { type: 'blockContainer', content: [{ type: 'databaseView', attrs: { databaseId: 'd' } }] }] }];
    expect(countWords(savedText(doc))).toBe(4);
  });
  it('says how long it takes to read', () => {
    expect(readingTime(60)).toBe('Under a minute');
    expect(readingTime(1430)).toBe('6 min');
    expect(countSentence({ words: 1430, characters: 8120 })).toBe('1,430 words, 8,120 characters. About 6 minutes to read.');
    expect(countSentence({ words: 1430, characters: 8120, selected: { words: 1, characters: 5 } })).toBe('1 word of 1,430 selected, 5 characters. Under a minute to read.');
  });
});
