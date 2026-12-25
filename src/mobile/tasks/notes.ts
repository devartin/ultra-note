/**
 * A task's notes as plain text. Notes are a document (the same one the Mac's editor writes); one of ordinary lines can be
 * typed here, one with headings, lists or pictures in it is shown and opened in its own screen, so nothing is flattened.
 */
import type { TipTapDoc, TipTapNode } from '@/backend/types';
import { newBlockId, paragraph } from '../capture/photo';

/** A node's words. */
function wordsOf(n: TipTapNode): string {
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'mention') return String(n.attrs?.label ?? '');
  return (n.content ?? []).map(wordsOf).join(n.type === 'blockContainer' || n.type === 'blockGroup' ? '\n' : '');
}

const isLine = (n: TipTapNode | undefined): boolean => n?.type === 'paragraph' && (n.content ?? []).every((x) => (x.type === 'text' && !x.marks?.length) || x.type === 'hardBreak');

export interface PlainNotes {
  text: string;
  /** Ordinary lines only: it can be typed as text without losing anything. */
  plain: boolean;
}

export function readNotes(doc: TipTapDoc | null | undefined): PlainNotes {
  // The store keeps a document's blocks in one group; one just typed here has them at the top.
  const blocks = (doc?.content ?? []).flatMap((b) => (b.type === 'blockGroup' ? (b.content ?? []) : [b]));
  const plain = blocks.every((b) => (b.type === 'blockContainer' ? b.content?.length === 1 && isLine(b.content[0]) : isLine(b)));
  return { text: blocks.map(wordsOf).join('\n').replace(/\n+$/, ''), plain };
}

/** The document of typed notes: one block for each line. */
export function notesDoc(text: string): TipTapDoc {
  const lines = text.replace(/\s+$/, '').split('\n');
  return { type: 'doc', attrs: { schemaVersion: 1 }, content: lines.map((l) => ({ type: 'blockContainer', attrs: { id: newBlockId(), color: null, bg: null, dir: 'auto' }, content: [paragraph(l)] })) };
}
