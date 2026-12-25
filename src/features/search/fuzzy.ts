/**
 * Fuzzy matching for the command palette (§5.9): every query character must appear in order. Scoring favours
 * a whole-title prefix, word starts (including camelCase and after separators), consecutive runs and short
 * titles; matched ranges drive the weight-600 highlight. Returns `match` in roughly 0..1 so palette ranking can
 * apply `score = match × (1 + 0.3·recency + 0.2·frequency + 0.1·favorite)`.
 */

export interface FuzzyResult {
  /** 0 < match ≤ 1 */
  match: number;
  /** Matched character ranges [start, end) in the original text. */
  ranges: [number, number][];
}

function foldRaw(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Folded strings by original (1.0 brief §5 "palette title folding cached"): the palette matches every page title on
 * every keystroke, and folding (NFKD, accent strip, lower case) was most of that cost — 2–3 ms per keystroke at
 * 5,000 titles uncached, ~0.1–0.3 ms cached. Bounded: cleared when it grows past the limit (titles change rarely).
 */
const folded = new Map<string, string>();
const FOLD_CACHE_MAX = 20_000;

/** The words of a folded title, kept like the folded title itself. */
const split = new Map<string, readonly string[]>();
function wordsOf(title: string): readonly string[] {
  let w = split.get(title);
  if (!w) {
    w = fold(title).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (split.size >= FOLD_CACHE_MAX) split.clear();
    split.set(title, w);
  }
  return w;
}

export function fold(s: string): string {
  let f = folded.get(s);
  if (f === undefined) {
    f = foldRaw(s);
    if (folded.size >= FOLD_CACHE_MAX) folded.clear();
    folded.set(s, f);
  }
  return f;
}

const isWordStart = (text: string, i: number): boolean => {
  if (i === 0) return true;
  const prev = text[i - 1];
  const cur = text[i];
  if (/[\s\-_/.,:;()[\]→>·—–]/.test(prev)) return true;
  return prev === prev.toLowerCase() && cur !== cur.toLowerCase() && /[a-z]/i.test(cur);
};

function toRanges(idx: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const i of idx) {
    const last = out[out.length - 1];
    if (last && last[1] === i) last[1] = i + 1;
    else out.push([i, i + 1]);
  }
  return out;
}

/** Greedy-with-lookahead subsequence match: prefers word-start positions for each query character. */
export function fuzzy(query: string, text: string): FuzzyResult | null {
  const q = fold(query.trim());
  if (!q) return { match: 1, ranges: [] };
  const t = fold(text);
  if (!t) return null;

  // Fast paths
  const direct = t.indexOf(q);
  if (direct === 0) return { match: 1 - Math.min(0.2, (t.length - q.length) / 200), ranges: [[0, q.length]] };
  if (direct > 0 && isWordStart(text, direct)) return { match: 0.9 - Math.min(0.2, direct / 120), ranges: [[direct, direct + q.length]] };

  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    // Multi-word: every token must match somewhere (any order).
    let total = 0;
    const ranges: [number, number][] = [];
    for (const tok of tokens) {
      const r = fuzzy(tok, text);
      if (!r) return null;
      total += r.match;
      ranges.push(...r.ranges);
    }
    ranges.sort((a, b) => a[0] - b[0]);
    return { match: (total / tokens.length) * 0.92, ranges: mergeRanges(ranges) };
  }

  if (direct > 0) return { match: 0.68 - Math.min(0.2, direct / 150), ranges: [[direct, direct + q.length]] };

  const idx: number[] = [];
  let ti = 0;
  let score = 0;
  let run = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    let found = -1;
    // Prefer the next word start that has this character; fall back to the next occurrence.
    for (let k = ti; k < t.length; k++) {
      if (t[k] === ch && isWordStart(text, k)) {
        found = k;
        break;
      }
    }
    const plain = t.indexOf(ch, ti);
    if (plain === -1) return null;
    if (found === -1 || (idx.length && plain === idx[idx.length - 1] + 1)) found = plain;
    const consecutive = idx.length > 0 && found === idx[idx.length - 1] + 1;
    run = consecutive ? run + 1 : 0;
    score += 1 + (isWordStart(text, found) ? 1.6 : 0) + run * 0.9 - Math.min(0.8, (found - ti) * 0.04);
    idx.push(found);
    ti = found + 1;
  }
  const best = q.length * (1 + 1.6 + 0.9 * (q.length - 1) / 2) || 1;
  const coverage = q.length / Math.max(q.length, t.length);
  const match = Math.max(0.05, Math.min(0.6, (score / best) * 0.55 + coverage * 0.15));
  return { match, ranges: toRanges(idx) };
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const r of ranges) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Best match of the title, or of a keyword (keywords score lower and don't highlight). */
export function fuzzyAny(query: string, title: string, keywords: readonly string[] = []): FuzzyResult | null {
  const main = fuzzy(query, title);
  let best = main;
  for (const k of keywords) {
    const r = fuzzy(query, k);
    if (r && (!best || r.match * 0.82 > best.match)) best = { match: r.match * 0.82, ranges: main?.ranges ?? [] };
  }
  return best;
}

/**
 * Optimal string alignment distance (Damerau–Levenshtein with adjacent swaps), stopping early past `max`. `prefix`: the
 * distance to the nearest start of `b` instead of all of it (one pass, not one per length).
 */
export function editDistance(a: string, b: string, max: number, prefix = false): number {
  if (prefix) b = b.slice(0, a.length + max);
  if (prefix ? a.length - b.length > max : Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      cur.push(d);
      rowMin = Math.min(rowMin, d);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prefix ? Math.min(...prev.slice(1)) : prev[b.length];
}

/**
 * Whether a typed word is a slip of the keys away from a word of the title, or from the start of one (one wrong,
 * missing, extra or swapped letter; two in words of eight letters or more): "contributons" → "contributions",
 * "dentst" → "Dentist", "mortage" → "Mortgage", "contribtu" → "contributions" while still typing.
 */
function nearWord(token: string, words: readonly string[]): boolean {
  if (token.length < 4) return false;
  const max = token.length >= 8 ? 2 : 1;
  const [a, b] = token;
  return words.some((w) => {
    // A slip leaves one of the first two letters where it was, or next to it: most words are out without comparing them
    // letter by letter (2,000 titles took 12 ms of a keystroke before, 1 to 4 ms now).
    return (a === w[0] || b === w[1] || a === w[1] || b === w[0]) && editDistance(token, w, max, true) <= max;
  });
}

/**
 * A title the query names with a slip of the keys: every typed word has four letters or more and is a letter or two
 * away from a word of the title or its start ("taxs" → Taxes, "mony" → Money, "txaes" → Taxes, "estimted payment" →
 * Estimated payments). The palette keeps these pages although the letters alone read as a scattered short match, or
 * as no match at all; they rank below a clean match.
 */
export function typoMatch(query: string, title: string): FuzzyResult | null {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length || tokens.some((t) => t.length < 4)) return null;
  const words = wordsOf(title);
  if (!words.length || !tokens.every((t) => nearWord(t, words))) return null;
  return { match: 0.5, ranges: [] };
}

/**
 * How the palette matches a page title: the fuzzy match, except that a very scattered match on a short query is noise
 * ("lis" → "Life OS") unless the query is a typo of a title word ("taxs" → Taxes, "mony" → Money). A typo also finds a
 * title the letters alone miss ("txaes" → Taxes). Null when the page should not be listed.
 */
export function pageMatch(query: string, title: string): FuzzyResult | null {
  const r = fuzzy(query, title);
  if (r && !(r.ranges.length > 1 && query.trim().length <= 4 && r.match < 0.45)) return r;
  const typo = typoMatch(query, title);
  return typo ? { match: Math.max(typo.match, r?.match ?? 0), ranges: r?.ranges ?? [] } : null;
}

/**
 * A title that matches the query only as a loose subsequence: a weak score, more matched pieces than words typed, and
 * some piece starting mid-word ("lisbon" → "Last day for 2026 IRA and HSA contributions" picks l·i·s·b·o·n out of
 * five words). Search results the backend found by title alone (no content snippet) drop these. Initials stay
 * ("hsa" → Health Savings Account: every piece starts a word), and so does a title that does not hold the query as a
 * subsequence at all (a stemmed full-text match: "moving costs" → "Moving cost"). So does a typo: every typed word
 * is within a letter or two of a title word ("contributons" → "IRA contributions"), as pages are matched.
 */
export function looseTitleMatch(query: string, title: string): boolean {
  const r = fuzzy(query, title);
  if (!r || r.match >= 0.45) return false;
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (r.ranges.length <= tokens.length || r.ranges.every(([start]) => isWordStart(title, start))) return false;
  const words = wordsOf(title);
  return !tokens.every((t) => nearWord(t, words));
}
