/** `==words==` imports as a highlight and is exported as one, as `highlight_tests` in emp-store/src/import/markdown.rs. */
import { describe, expect, it } from 'vitest';
import type { TipTapNode } from '../types';
import { escapeMd } from './commands/export';
import { markdownToDoc } from './commands/import';

function marked(md: string): [string, boolean][] {
  const out: [string, boolean][] = [];
  const walk = (n: TipTapNode) => {
    if (n.type === 'text') {
      const lit = !!n.marks?.some((m) => m.type === 'highlight');
      const last = out[out.length - 1];
      if (last && last[1] === lit) last[0] += n.text ?? '';
      else out.push([n.text ?? '', lit]);
    }
    n.content?.forEach(walk);
  };
  markdownToDoc(md).content.forEach(walk);
  return out;
}

describe('highlights in Markdown', () => {
  it('two equals signs mark one, also around bold, in a list and in a table', () => {
    expect(marked('Say ==Important== twice')).toEqual([['Say ', false], ['Important', true], [' twice', false]]);
    expect(marked('- ==**Bold** and plain== after')).toEqual([['Bold and plain', true], [' after', false]]);
    expect(marked('| a |\n|---|\n| ==b== |')).toEqual([['a', false], ['b', true]]);
  });
  it('sums, code and escaped signs stay text', () => {
    for (const text of ['a == b == c', 'x ==', '== y==', '=====', 'if a==b', '`==code==`']) expect(marked(text).every(([, lit]) => !lit), text).toBe(true);
    expect(marked('\\==word==')).toEqual([['==word==', false]]);
    expect(escapeMd('==word== and a == b')).toBe('\\==word== and a == b');
  });
});
