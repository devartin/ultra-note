/** `==words==` in imported Markdown is highlighted text: Rust `highlights` in emp-store/src/import/markdown.rs. */
import type { TipTapNode } from '../../types';

/** Stands before a `=` that was written `\=` until {@link highlightAll} has read the text. */
export const ESCAPED = '\u{E00F}';

const plain = (n: TipTapNode) => n.type === 'text' && !n.marks?.some((m) => m.type === 'code');
const space = (c: string | undefined) => c === undefined || /\p{White_Space}/u.test(c);

function highlights(nodes: TipTapNode[]): TipTapNode[] {
  if (!nodes.some((n) => plain(n) && (n.text?.includes('==') || n.text?.includes(ESCAPED)))) return nodes;
  // The text as one row of characters, each knowing its node; anything else is one character that closes nothing.
  const row = nodes.flatMap((n, i) => (plain(n) ? [...(n.text ?? '')] : [n.type === 'hardBreak' ? '\n' : '￼']).map((c) => ({ c, i })));
  const at = (i: number) => row[i]?.c;
  const pair = (i: number) => at(i) === '=' && at(i + 1) === '=' && at(i + 2) !== '=' && at(i - 1) !== '=' && at(i - 1) !== ESCAPED;
  const lit = row.map(() => false);
  const gone = row.map(() => false);
  for (let i = 0; i < row.length; ) {
    if (!pair(i) || space(at(i + 2))) {
      i++;
      continue;
    }
    let end = i + 3;
    while (end < row.length && at(end) !== '\n' && at(end) !== '=') end++;
    if (!pair(end) || space(at(end - 1))) {
      i += 2;
      continue;
    }
    for (const k of [i, i + 1, end, end + 1]) gone[k] = true;
    lit.fill(true, i + 2, end);
    i = end + 2;
  }
  const out: TipTapNode[] = [];
  let k = 0;
  nodes.forEach((node, n) => {
    const from = k;
    while (k < row.length && row[k].i === n) k++;
    if (!plain(node)) return void out.push(node);
    for (let j = from; j < k; ) {
      const on = lit[j];
      let text = '';
      for (; j < k && (gone[j] || lit[j] === on); j++) if (!gone[j] && row[j].c !== ESCAPED) text += row[j].c;
      if (!text) continue;
      const marks = [...(node.marks ?? []), ...(on ? [{ type: 'highlight', attrs: { color: 'yellow' } }] : [])];
      const { marks: _old, ...rest } = node;
      out.push({ ...rest, text, ...(marks.length ? { marks } : {}) } as TipTapNode);
    }
  });
  return out;
}

/** In every line of a document, code left as it is. */
export function highlightAll(nodes: TipTapNode[]): TipTapNode[] {
  return highlights(nodes).map((n) => (n.type !== 'codeBlock' && n.content ? { ...n, content: highlightAll(n.content) } : n));
}
