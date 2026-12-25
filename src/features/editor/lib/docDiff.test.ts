import { describe, expect, it } from 'vitest';
import type { TipTapDoc } from '@/backend/types';
import { differingLines, docLines } from './docDiff';

const doc = (...lines: string[]): TipTapDoc =>
  ({ type: 'doc', content: [{ type: 'blockGroup', content: lines.map((t) => ({ type: 'blockContainer', content: [{ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : undefined }] })) }] }) as unknown as TipTapDoc;

describe('what differs between two versions', () => {
  it('reads one line per block, without empty ones', () => {
    expect(docLines(doc('a', '', 'b'))).toEqual(['a', 'b']);
    expect(docLines(null)).toEqual([]);
  });
  it('skips the same beginning and the same ending', () => {
    expect(differingLines(doc('a', 'mine', 'z'), doc('a', 'theirs', 'more', 'z'))).toEqual({ mine: ['mine'], theirs: ['theirs', 'more'] });
  });
  it('says nothing for a side that only lacks the text', () => {
    expect(differingLines(doc('a', 'b'), doc('a'))).toEqual({ mine: ['b'], theirs: [] });
  });
  it('shows at most four lines of each', () => {
    expect(differingLines(doc('1', '2', '3', '4', '5'), doc('x')).mine).toHaveLength(4);
  });
});
