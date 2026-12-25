/**
 * Words, characters and reading time of a document: of the open editor as it is typed (300 ms after the last key, and
 * only while somebody looks), of the selection when there is one, else of the saved page. Databases, spreadsheets and
 * pictures shown in the page are not its words.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { useEffect, useState } from 'react';
import { api } from '@/backend';
import type { Id, TipTapNode } from '@/backend/types';

export interface Counted {
  words: number;
  characters: number;
}
export interface PageCount extends Counted {
  /** Words and characters of the selection, while something is selected. */
  selected?: Counted;
}

const PER_MINUTE = 230;

let segmenter: Intl.Segmenter | null | undefined;
/** Words as a reader counts them, in any script: "l’été" is one, 日本語の文章 is three. */
export function countWords(text: string): number {
  if (segmenter === undefined) segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
  if (!segmenter) return text.match(/[\p{L}\p{N}]+(?:['’\-.,][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  let n = 0;
  let joined = false;
  let last = '';
  for (const s of segmenter.segment(text)) {
    // "well-known" and "24/7" are one word to a person; the segmenter ends a word at the sign between.
    if (s.isWordLike) {
      if (!joined) n++;
      joined = false;
    } else joined = (s.segment === '-' || s.segment === '/') && last === 'word' ? true : false;
    last = s.isWordLike ? 'word' : s.segment;
  }
  return n;
}

/** Characters as a person sees them, line ends left out. */
export const countCharacters = (text: string): number => [...text.replace(/\n/g, '')].length;
export const count = (text: string): Counted => ({ words: countWords(text), characters: countCharacters(text) });

/** "Under a minute", "6 min". */
export function readingTime(words: number): string {
  const min = Math.round(words / PER_MINUTE);
  return words === 0 ? '0 min' : min < 1 ? 'Under a minute' : `${min.toLocaleString()} min`;
}

const leaf = (n: PMNode): string => (n.type.name === 'hardBreak' ? '\n' : n.type.name === 'mention' ? String(n.attrs.label ?? n.attrs.heading ?? 'x') : '');
export const editorText = (editor: Editor, from = 0, to = editor.state.doc.content.size): string => editor.state.doc.textBetween(from, to, '\n', leaf);

/** The text of a saved document. */
export function savedText(nodes: readonly TipTapNode[] | undefined): string {
  return (nodes ?? [])
    .map((n) => (n.type === 'text' ? (n.text ?? '') : n.type === 'hardBreak' ? '\n' : n.type === 'mention' ? String(n.attrs?.label ?? 'x') : savedText(n.content) + (n.content && n.type !== 'text' ? '\n' : '')))
    .join('');
}

// ───────────────────────────────────────────────────────────────────────────── the open editors

const open = new Map<Id, Editor>();
const watchers = new Set<() => void>();
/** The page `id` is shown in this editor from now until the returned function runs. */
export function editorOpened(id: Id, editor: Editor): () => void {
  open.set(id, editor);
  watchers.forEach((f) => f());
  return () => {
    if (open.get(id) === editor) open.delete(id);
    watchers.forEach((f) => f());
  };
}

export async function countPage(id: Id): Promise<PageCount> {
  const editor = open.get(id);
  if (!editor || editor.isDestroyed) return count(savedText((await api.page.get({ id })).doc?.content));
  const { from, to, empty } = editor.state.selection;
  return { ...count(editorText(editor)), ...(empty ? {} : { selected: count(editorText(editor, from, to)) }) };
}

/** Follows the page while the component that asks is on screen. */
export function usePageCount(id: Id): PageCount | null {
  const [n, setN] = useState<PageCount | null>(null);
  useEffect(() => {
    let live = true;
    let timer = 0;
    let editor: Editor | undefined;
    const read = () => void countPage(id).then((c) => live && setN(c)).catch(() => undefined);
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 300);
    };
    const follow = () => {
      editor?.off('transaction', soon);
      editor = open.get(id);
      editor?.on('transaction', soon);
      read();
    };
    follow();
    watchers.add(follow);
    return () => {
      live = false;
      window.clearTimeout(timer);
      watchers.delete(follow);
      editor?.off('transaction', soon);
    };
  }, [id]);
  return n;
}

const words = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`;
/** The answer in one line, for the command "Word count". */
export function countSentence(c: PageCount): string {
  const of = c.selected ?? c;
  const time = readingTime(of.words);
  return `${words(of.words)}${c.selected ? ` of ${c.words.toLocaleString()} selected` : ''}, ${of.characters.toLocaleString()} ${of.characters === 1 ? 'character' : 'characters'}. ${time === 'Under a minute' || of.words === 0 ? 'Under a minute to read.' : `About ${time.replace('min', of.words < PER_MINUTE * 1.5 ? 'minute' : 'minutes')} to read.`}`;
}
