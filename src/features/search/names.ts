/**
 * Finding things by name in ⌘K: commands, places, settings and the palette's own lists (pages have fuzzy.ts). People type
 * the words they know, not ours, so a command is matched by its title and by its keywords ("bold", "merge cells", "dark
 * mode"), word by word, in any order, and a slip of the keys is forgiven. Pure and used by the palette and by
 * `expectFindable` (findable.ts), so a test sees exactly what a person sees.
 *
 * What an entry is matched against is folded and split once and kept, so 400 commands cost well under a millisecond
 * per keystroke (names.test.ts).
 */
import { editDistance, fold, type FuzzyResult } from "./fuzzy";

/** Anything found by name. */
export interface Named {
  title: string;
  keywords?: readonly string[];
  /** Belongs to the open screen: goes first when it matches well. */
  here?: boolean;
  /** Deletes something: last in its group unless the person asked for it (`asksToDelete`). */
  danger?: boolean;
}

export interface Hit<T> {
  item: T;
  /** 0 < match ≤ 1, comparable with `fuzzy` */
  match: number;
  ranges: [number, number][];
}

interface Part {
  text: string;
  words: { w: string; at: number }[];
}

const parts = new Map<string, Part>();
const PARTS_MAX = 20_000;

/** Folded text and its words. Positions are those of the folded text, which has the same length for our titles. */
function part(s: string): Part {
  let p = parts.get(s);
  if (!p) {
    const text = fold(s);
    const words = Array.from(text.matchAll(/[\p{L}\p{N}%]+/gu), (m) => ({ w: m[0], at: m.index }));
    p = { text, words };
    if (parts.size >= PARTS_MAX) parts.clear();
    parts.set(s, p);
  }
  return p;
}

/** Words that say nothing about what is meant: "delete the page", "how do I add an account". */
const FILLER = new Set(["a", "an", "the", "this", "that", "my", "me", "i", "to", "of", "for", "in", "on", "with", "how", "do", "can", "please", "and", "or"]);

export interface NameQuery {
  text: string;
  words: string[];
}

export function nameQuery(q: string): NameQuery {
  const text = fold(q.trim()).replace(/\s+/g, " ");
  const all = text.match(/[\p{L}\p{N}%]+/gu) ?? [];
  const meant = all.filter((w) => !FILLER.has(w));
  return { text, words: meant.length ? meant : all };
}

type Range = [number, number];

/** The first word at or after `from` that starts with `q`: the word itself before a longer one. -1 when there is none. */
function wordFrom(words: Part["words"], q: string, used: number): number {
  let longer = -1;
  for (let i = 0; i < words.length; i++) {
    if (used & (1 << i) || !words[i].w.startsWith(q)) continue;
    if (words[i].w.length === q.length) return i;
    if (longer < 0) longer = i;
  }
  return longer;
}

/** Does every word typed start a word of the text, each a different one? */
function hasWords(q: readonly string[], p: Part): boolean {
  let used = 0;
  for (const w of q) {
    const i = wordFrom(p.words, w, used);
    if (i < 0) return false;
    used |= 1 << i;
  }
  return true;
}

/** The parts of the text those words cover, in order; null when one has no place. */
function startsWords(q: readonly string[], p: Part): Range[] | null {
  if (!hasWords(q, p)) return null;
  let used = 0;
  const out = q.map((w): Range => {
    const i = wordFrom(p.words, w, used);
    used |= 1 << i;
    return [p.words[i].at, p.words[i].at + w.length];
  });
  return out.length > 1 ? out.sort((a, b) => a[0] - b[0]) : out;
}

/** The first letters of words, in order ("ndb": New database is not, "nd": New document is). */
function initials(q: string, p: Part): Range[] | null {
  const out: Range[] = [];
  let k = 0;
  for (const { w, at } of p.words) {
    if (k < q.length && w[0] === q[k]) {
      out.push([at, at + 1]);
      k++;
    }
  }
  return k === q.length ? out : null;
}

/** How well a name fits what was typed; null when it does not. */
export function matchName(q: NameQuery, title: string, keywords: readonly string[] = []): FuzzyResult | null {
  if (!q.text) return { match: 1, ranges: [] };
  const t = part(title);
  const n = q.text.length;
  if (t.text === q.text) return { match: 1, ranges: [[0, n]] };
  if (t.text.startsWith(q.text)) return { match: 0.97 - Math.min(0.07, (t.text.length - n) / 500), ranges: [[0, n]] };
  let best: FuzzyResult | null = null;
  const inTitle = startsWords(q.words, t);
  if (inTitle) best = { match: (inTitle[0]?.[0] === 0 ? 0.9 : 0.86) - Math.min(0.06, t.words.length / 200), ranges: inTitle };
  // The very word stands in the name you see ("csv" in "Export as CSV…"): that beats a keyword nobody sees.
  if (inTitle && n >= 3 && t.words.some((x) => x.w === q.text)) best = { match: 0.96 - Math.min(0.02, t.words.length / 200), ranges: inTitle };
  for (const k of keywords) {
    const p = part(k);
    let match = 0;
    if (p.text === q.text) match = 0.93;
    // One or two letters say too little to go by the start of a word nobody sees.
    else if (n < 3) continue;
    else if (p.text.startsWith(q.text)) match = 0.84 - Math.min(0.08, (p.text.length - n) / 150);
    else if ((!best || best.match < 0.78) && hasWords(q.words, p)) match = 0.78;
    if (match > (best?.match ?? 0)) best = { match, ranges: inTitle ?? [] };
  }
  if (n < 3) return best;
  if (best) return best;
  // The words are spread over the title and the keywords: "export spreadsheet", "add bank".
  if (q.words.length > 1) {
    const inT = q.words.filter((w) => wordFrom(t.words, w, 0) >= 0);
    if (q.words.every((w) => inT.includes(w) || keywords.some((k) => wordFrom(part(k).words, w, 0) >= 0))) return { match: inT.length ? 0.7 : 0.66, ranges: startsWords(inT, t) ?? [] };
  }
  // Letters inside a word ("book" in Workbook), or the first letters of its words.
  const at = t.text.indexOf(q.text);
  if (at > 0) return { match: 0.55, ranges: [[at, at + n]] };
  const first = q.words.length === 1 && n <= t.words.length ? initials(q.text, t) : null;
  return first ? { match: 0.5, ranges: first } : null;
}

/**
 * One letter wrong, missing, extra or swapped (two from eight letters on), and one of the first two letters right. A word of
 * four letters is compared with whole words only: "bold" is not a slip of "Holdings", "mony" is one of "Money".
 */
function slip(typed: string, word: string): boolean {
  if (typed.length < 4 || !(typed[0] === word[0] || (typed[0] === word[1] && typed[1] === word[0]) || (typed.length > 4 && typed[1] === word[1]))) return false;
  const max = typed.length >= 8 ? 2 : 1;
  if (editDistance(typed, word, max) <= max) return true;
  // Still typing: against the start of a longer word.
  return typed.length > 4 && word.length > typed.length && editDistance(typed, word.slice(0, typed.length), max) <= max;
}

/** A slip of the keys away from the title or a keyword ("delte page", "calender"): only asked when nothing else fits. */
export function nearName(q: NameQuery, title: string, keywords: readonly string[] = []): FuzzyResult | null {
  if (!q.words.some((w) => w.length >= 4)) return null;
  const fits = (p: Part) => q.words.every((w) => p.words.some((x) => x.w.startsWith(w) || slip(w, x.w)));
  if (fits(part(title))) return { match: 0.5, ranges: [] };
  return keywords.some((k) => fits(part(k))) ? { match: 0.45, ranges: [] } : null;
}

const DELETE_WORDS = ["trash", "delete", "remove", "empty", "uninstall", "erase", "discard"];
/** The person typed a word that asks for deleting; "move" alone is not enough. */
export function asksToDelete(query: string): boolean {
  return nameQuery(query).words.some((w) => w.length >= 3 && DELETE_WORDS.some((d) => d.startsWith(w)));
}

/** How much belonging to the open screen counts: more than a better wording, less than a better kind of match. */
const HERE = 0.12;
export const rankOf = (h: Hit<Named>): number => h.match + (h.item.here && h.match >= 0.6 ? HERE : 0);

/**
 * The entries that fit, best first. The open screen's own come before others that fit about as well; one that deletes
 * goes last unless it was asked for. With no good match at all, slips of the keys are tried.
 */
export function searchNames<T extends Named>(query: string, items: readonly T[]): Hit<T>[] {
  const q = nameQuery(query);
  if (!q.text) return items.map((item) => ({ item, match: 1, ranges: [] }));
  let hits: Hit<T>[] = [];
  for (const item of items) {
    const r = matchName(q, item.title, item.keywords);
    if (r) hits.push({ item, ...r });
  }
  if (!hits.some((h) => h.match >= 0.6)) {
    const have = new Set(hits.map((h) => h.item));
    for (const item of items) {
      const r = have.has(item) ? null : nearName(q, item.title, item.keywords);
      if (r) hits.push({ item, ...r });
    }
  }
  const asked = asksToDelete(query);
  const last = (h: Hit<T>) => (h.item.danger && !asked ? 1 : 0);
  hits = hits.sort((a, b) => last(a) - last(b) || rankOf(b) - rankOf(a));
  return hits;
}
