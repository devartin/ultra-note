/** Where two versions of a document start to differ, as text: what the conflict sheet shows of each. */
import type { TipTapDoc, TipTapNode } from '@/backend/types';

/** The document's text, one line per block that holds text (table cells and line breaks included). */
export function docLines(doc: TipTapDoc | null | undefined): string[] {
  const out: string[] = [];
  const inline = (n: TipTapNode): string => {
    if (n.type === 'text') return n.text ?? '';
    if (n.type === 'hardBreak') return ' ';
    if (n.type === 'emoji') return String(n.attrs?.native ?? '');
    if (n.type === 'mathInline') return String(n.attrs?.latex ?? '');
    if (n.type === 'mention') return `@${String(n.attrs?.label ?? '')}`;
    return '';
  };
  const walk = (n: TipTapNode) => {
    const kids = n.content ?? [];
    if (kids.some((c) => ['text', 'hardBreak', 'emoji', 'mathInline', 'mention'].includes(c.type))) {
      const line = kids.map(inline).join('').trim();
      if (line) out.push(line);
      return;
    }
    kids.forEach(walk);
  };
  (doc?.content ?? []).forEach((n) => walk(n as TipTapNode));
  return out;
}

/** The first lines that differ, up to `max` on each side; a side that says nothing there is empty. */
export function differingLines(mine: TipTapDoc, theirs: TipTapDoc, max = 4): { mine: string[]; theirs: string[] } {
  const a = docLines(mine);
  const b = docLines(theirs);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  // Only what differs in the middle: the same ending on both sides says nothing.
  let ea = a.length;
  let eb = b.length;
  while (ea > i && eb > i && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  return { mine: a.slice(i, Math.min(ea, i + max)), theirs: b.slice(i, Math.min(eb, i + max)) };
}
