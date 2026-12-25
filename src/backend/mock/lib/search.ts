/**
 * In-memory search (§11.3 search_query): titles + document text, recency boost, ±60-character snippets with highlight
 * ranges, and the `in:` `type:` `db:` `edited:` operators. Matching follows Rust `SearchIndex::query`: every word of the
 * query, as a beginning, in its other plural form, as a number in any spelling, or (when nothing else holds it) one slip
 * of the keys away; when fewer than three items hold every word, those that miss one follow and say which.
 * Other namespaces contribute candidates (rows, assets …) through `ctx.search.register`.
 */
import type { Id, SearchFilters, SearchHit, SearchHitKind } from '../../types';
import type { MockCtx, PageRecord, SearchCandidate, SearchProvider, SearchService } from '../ctx';
import { editDistance } from '@/features/search/fuzzy';
import { walkBlocks } from './doc';

const KINDS: SearchHitKind[] = ['page', 'row', 'database', 'sheet', 'block', 'asset', 'event'];
const DAY = 86_400_000;

export function fold(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Words; a number keeps the marks inside it ("14,250", "482.15"), as Rust's tokenizer does. */
export function tokenize(s: string): string[] {
  return fold(s).match(/\p{N}+(?:[.,'’]\p{N}+)+(?![\p{L}\p{N}])|\$(?=\p{L})[\p{L}\p{N}]+|[\p{L}\p{N}]+/gu) ?? [];
}

/** Rust `number_forms`: "14,250" is also 14250, "482,15" is 482.15, "30.12.2026" is its three parts. */
export function numberForms(term: string): string[] {
  if (!/^\d+(?:[.,'’]\d+)+$/.test(term)) return [];
  const parts = term.split(/[.,'’]/);
  if (parts.length === 3 && parts[0].length <= 2 && parts[1].length <= 2 && parts[2].length === 4) return [parts[0].padStart(2, '0'), parts[1].padStart(2, '0'), parts[2]];
  const marks = term.replace(/\d/g, '');
  const last = marks[marks.length - 1];
  const tail = parts[parts.length - 1];
  const decimal = marks.length === 1 ? tail.length !== 3 || parts[0].length > 3 || parts[0] === '0' : !marks.slice(0, -1).includes(last);
  const groups = decimal ? parts.slice(0, -1) : parts;
  if (groups.slice(1).some((g) => g.length !== 3)) return [];
  const cents = decimal ? tail.replace(/0+$/, '') : '';
  return [groups.join('') + (cents ? `.${cents}` : '')];
}

/** Rust `plural_forms`: the same word with another English plural ending. */
export function pluralForms(term: string): string[] {
  if (term.length < 4 || !/^\p{L}+$/u.test(term)) return [];
  const out: string[] = [];
  if (term.endsWith('ies')) out.push(`${term.slice(0, -3)}y`);
  else if (term.endsWith('y')) out.push(`${term.slice(0, -1)}ies`);
  if (/[^s]s$/.test(term)) {
    out.push(term.slice(0, -1));
    if (term.endsWith('es') && term.length > 4) out.push(term.slice(0, -2));
  }
  return out;
}

/** Fewer full matches than this, and near ones follow (Rust `ENOUGH_FULL`); at most `MAX_NEAR` of them. */
const ENOUGH_FULL = 3;
const MAX_NEAR = 8;
const MAX_SLIPS = 32;

/** What a word of the query looks for: whole words, and beginnings of words. */
interface Look {
  whole: string[];
  starts: string[];
}
const lookFor = (term: string, last: boolean): Look => {
  const forms = numberForms(term);
  const words = [term, ...(forms.length === 1 ? forms : [])];
  return { whole: [...words, ...pluralForms(term)], starts: last || term.length >= 3 ? words : [] };
};
const holdsAny = (text: string, looks: Look[]) => looks.some((l) => holds(text, l));
const holds = (text: string, l: Look) => l.starts.some((w) => text.includes(` ${w}`)) || l.whole.some((w) => text.includes(` ${w} `));
/** A text as " word word " with every number also in its plain form, kept per text: typing asks for it on every key. */
const plainTexts = new Map<string, string>();
function plainWords(text: string): string {
  let p = plainTexts.get(text);
  if (p === undefined) {
    if (plainTexts.size > 20_000) plainTexts.clear();
    p = ` ${tokenize(text).flatMap((t) => [t, ...numberForms(t)]).join(' ')} `;
    plainTexts.set(text, p);
  }
  return p;
}

export interface ParsedQuery {
  terms: string[];
  raw: string;
  filters: SearchFilters;
  inTitle?: string;
  dbTitle?: string;
}

/** Splits `in:` `type:` `db:` `edited:` operators out of the query text. */
export function parseQuery(q: string, base: SearchFilters = {}, now = Date.now()): ParsedQuery {
  const filters: SearchFilters = { ...base };
  let inTitle: string | undefined;
  let dbTitle: string | undefined;
  const rest: string[] = [];
  const re = /(\w+):(?:"([^"]*)"|(\S+))|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    if (m[4] !== undefined) {
      rest.push(m[4]);
      continue;
    }
    const op = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? '';
    if (op === 'in') {
      if (/^[0-9a-f]{8}-/i.test(val)) filters.in = val;
      else inTitle = val;
    } else if (op === 'type') {
      const types = val
        .split(',')
        .map((v) => v.toLowerCase().replace(/s$/, ''))
        .map((v) => (v === 'doc' ? 'page' : v === 'db' ? 'database' : v)) as SearchHitKind[];
      filters.type = types.filter((tp) => KINDS.includes(tp));
    } else if (op === 'db') {
      if (/^[0-9a-f]{8}-/i.test(val)) filters.db = val;
      else dbTitle = val;
    } else if (op === 'edited') {
      const v = val.toLowerCase();
      const startOfToday = new Date(now);
      startOfToday.setHours(0, 0, 0, 0);
      const t0 = startOfToday.getTime();
      const rel = /^(\d+)([dwmy])$/.exec(v);
      if (v === 'today') filters.edited = { from: t0 };
      else if (v === 'yesterday') filters.edited = { from: t0 - DAY, to: t0 };
      else if (v === 'week') filters.edited = { from: now - 7 * DAY };
      else if (v === 'month') filters.edited = { from: now - 30 * DAY };
      else if (rel) {
        const n = Number(rel[1]);
        const unit = { d: DAY, w: 7 * DAY, m: 30 * DAY, y: 365 * DAY }[rel[2] as 'd' | 'w' | 'm' | 'y'];
        filters.edited = { from: now - n * unit };
      } else {
        const range = /^(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(v);
        if (range) {
          const from = new Date(`${range[1]}T00:00:00`).getTime();
          const to = range[2] ? new Date(`${range[2]}T23:59:59`).getTime() : from + DAY;
          filters.edited = { from, to };
        } else rest.push(m[0]);
      }
    } else rest.push(m[0]);
  }
  const raw = rest.join(' ');
  const terms = tokenize(raw).flatMap((t) => {
    const forms = numberForms(t);
    return forms.length > 1 ? forms : [t];
  });
  return { terms: [...new Set(terms)], raw, filters, inTitle, dbTitle };
}

export interface Snippet {
  text: string;
  ranges: [number, number][];
}

/** ±60 characters around the first match, with highlight ranges for every term inside the window. */
export function makeSnippet(text: string, terms: string[], radius = 60): Snippet | undefined {
  if (!text || !terms.length) return undefined;
  const folded = fold(text);
  let first = -1;
  for (const term of terms) {
    const i = folded.indexOf(term);
    if (i >= 0 && (first < 0 || i < first)) first = i;
  }
  if (first < 0) return undefined;
  let start = Math.max(0, first - radius);
  let end = Math.min(text.length, first + radius + terms[0].length);
  // Snap to word boundaries.
  if (start > 0) {
    const sp = text.indexOf(' ', start);
    if (sp >= 0 && sp < first) start = sp + 1;
  }
  if (end < text.length) {
    const sp = text.lastIndexOf(' ', end);
    if (sp > first) end = sp;
  }
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  const body = text.slice(start, end).replace(/\s+/g, ' ');
  const windowFolded = fold(body);
  const ranges: [number, number][] = [];
  for (const term of terms) {
    let from = 0;
    while (from < windowFolded.length) {
      const i = windowFolded.indexOf(term, from);
      if (i < 0) break;
      ranges.push([i + prefix.length, i + prefix.length + term.length]);
      from = i + term.length;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return { text: prefix + body + suffix, ranges: merged };
}

function pageKind(p: PageRecord): SearchHitKind {
  return p.kind === 'database' ? 'database' : p.kind === 'sheet' ? 'sheet' : 'page';
}

export interface SearchEngine extends SearchService {
  /** `workspaceId`: only its pages and the rows of its databases, plus calendar events. */
  query(q: string, filters: SearchFilters | undefined, limit: number, workspaceId?: Id): SearchHit[];
  docCount(): number;
}

export function createSearchEngine(ctx: MockCtx): SearchEngine {
  const providers = new Map<string, SearchProvider>();

  const pageCandidates = (): SearchCandidate[] => {
    const pages = ctx.db.table<PageRecord>('pages');
    const live = pages.filter((p) => !p.deletedAt && !p.flags.template);
    const byId = new Map(live.map((p) => [p.id, p]));
    const pathCache = new Map<Id, { titles: string[]; ids: Id[] }>();
    const pathOf = (p: PageRecord): { titles: string[]; ids: Id[] } => {
      const cached = pathCache.get(p.id);
      if (cached) return cached;
      const parent = p.parentId ? byId.get(p.parentId) : undefined;
      const res = parent
        ? (() => {
            const pp = pathOf(parent);
            return { titles: [...pp.titles, parent.title || 'Untitled'], ids: [...pp.ids, parent.id] };
          })()
        : { titles: [], ids: [] };
      pathCache.set(p.id, res);
      return res;
    };
    return live.map((p) => {
      const path = pathOf(p);
      const c: SearchCandidate = {
        id: p.id,
        kind: pageKind(p),
        title: p.title || 'Untitled',
        path: path.titles,
        updatedAt: p.updatedAt,
        ancestorIds: path.ids,
        text: p.kind === 'doc' || p.kind === 'dashboard' ? ctx.docs.text(p.id) : undefined,
      };
      if (p.icon) c.icon = p.icon;
      if (p.kind === 'database') c.databaseId = p.id;
      return c;
    });
  };

  const resolveTitle = (title: string): Id | undefined => {
    const f = fold(title);
    const pages = ctx.db.table<PageRecord>('pages').filter((p) => !p.deletedAt);
    return (pages.find((p) => fold(p.title) === f) ?? pages.find((p) => fold(p.title).startsWith(f)))?.id;
  };

  /** The block that best matches (most terms, then earliest). */
  const findBlock = (pageId: Id, looks: Look[]): { id: string; text: string } | undefined => {
    const doc = ctx.docs.get(pageId)?.doc;
    let best: { id: string; text: string; n: number } | undefined;
    walkBlocks(doc, (v) => {
      const f = plainWords(v.text);
      const n = looks.filter((l) => holds(f, l)).length;
      if (n > 0 && (!best || n > best.n)) best = { id: v.id, text: v.text, n };
      if (best && best.n === looks.length) return false;
    });
    return best ? { id: best.id, text: best.text } : undefined;
  };

  return {
    register(name, provider) {
      providers.set(name, provider);
    },
    docCount() {
      return ctx.db.table<PageRecord>('pages').filter((p) => !p.deletedAt).length;
    },
    query(q, baseFilters, limit, workspaceId) {
      const now = ctx.clock.now();
      const parsed = parseQuery(q, baseFilters ?? {}, now);
      const filters = parsed.filters;
      if (parsed.inTitle) filters.in = resolveTitle(parsed.inTitle) ?? '__none__';
      if (parsed.dbTitle) filters.db = resolveTitle(parsed.dbTitle) ?? '__none__';

      let candidates = pageCandidates();
      for (const provider of providers.values()) {
        try {
          candidates = candidates.concat(provider(parsed.raw, filters));
        } catch (err) {
          console.error('[emp mock] search provider failed', err);
        }
      }

      type Found = SearchCandidate & { score: number; missing: string[] };
      const out: Found[] = [];
      const near: (Found & { held: boolean[] })[] = [];
      const { terms } = parsed;
      const phrase = fold(parsed.raw.trim());
      const open = candidates.filter((c) => {
        if (workspaceId && c.kind !== 'event' && ctx.pages.get(c.databaseId ?? c.id)?.workspaceId !== workspaceId) return false;
        if (filters.type?.length && !filters.type.includes(c.kind)) return false;
        if (filters.in && (c.id === filters.in || !c.ancestorIds?.includes(filters.in))) return false;
        if (filters.db && c.databaseId !== filters.db) return false;
        if (filters.edited?.from && c.updatedAt < filters.edited.from) return false;
        return !(filters.edited?.to && c.updatedAt > filters.edited.to);
      });
      const textOf = (c: SearchCandidate) => (c.text ? plainWords(c.text) : '') + (c.hiddenText ? plainWords(c.hiddenText) : '');
      const typing = !/\s$/.test(q);
      const inItems = terms.map(() => 0);
      const looks = terms.map((term, i) => {
        const last = typing && i === terms.length - 1;
        const look = lookFor(term, last);
        if (term.length < 5 || /\d/.test(term) || candidates.some((c) => holds(plainWords(c.title), look) || holds(textOf(c), look))) return look;
        // Nothing holds it: the words one slip of the keys away.
        const slips = new Set<string>();
        for (const c of candidates) {
          for (const w of `${plainWords(c.title)}${textOf(c)}`.split(' ')) {
            if (slips.size < MAX_SLIPS && w[0] === term[0] && editDistance(term, w, 1, last) <= 1) slips.add(w);
          }
        }
        return { whole: [...slips], starts: [] };
      });
      for (const c of open) {
        const recency = 1 + 0.3 * Math.exp(-(now - c.updatedAt) / (14 * DAY));
        // Events match by their words only, as in Rust (no listing every event for an empty query).
        if (c.kind === 'event' && !terms.length) continue;
        if (!terms.length) {
          out.push({ ...c, score: recency, missing: [] });
          continue;
        }
        const title = plainWords(c.title);
        const body = textOf(c);
        let score = 0;
        const held = terms.map((term, i) => {
          if (title.includes(` ${term} `)) score += 4;
          else if (holds(title, looks[i])) score += 3;
          else if (holds(body, looks[i])) score += 1;
          else return false;
          inItems[i]++;
          return true;
        });
        const folded = fold(c.title);
        if (folded === phrase) score += 6;
        else if (folded.startsWith(phrase)) score += 2.5;
        if (body && phrase.length > 2 && body.includes(phrase)) score += 1;
        // Shorter titles are more specific matches.
        score += 1 / (1 + title.trim().split(' ').length);
        const missing = terms.filter((_, i) => !held[i]);
        if (!missing.length) out.push({ ...c, score: score * recency, missing });
        else if (missing.length === 1 && terms.length > 1) near.push({ ...c, score: score * recency * 0.5, missing, held });
      }
      const byScore = (a: Found, b: Found) => b.score - a.score || b.updatedAt - a.updatedAt;
      out.sort(byScore);
      if (terms.length > 1 && out.length < ENOUGH_FULL) {
        // Of two words only the more common one may be missing, and what is left must say something ("what's new").
        const rarer = !inItems[0] ? 1 : !inItems[1] ? 0 : inItems[1] < inItems[0] ? 1 : 0;
        const says = terms.length > 2 || terms[rarer].length >= 4 || /\d/.test(terms[rarer]);
        out.push(...near.filter((c) => says && (terms.length > 2 || c.held[rarer])).sort(byScore).slice(0, MAX_NEAR));
      }
      const words = looks.flatMap((l) => [...l.starts, ...l.whole]);
      return out.slice(0, limit).map((c) => {
        const hit: SearchHit = {
          id: c.id,
          kind: c.kind,
          title: c.title,
          path: c.path,
          score: Math.round(c.score * 1000) / 1000,
          updatedAt: c.updatedAt,
        };
        if (c.icon) hit.icon = c.icon;
        if (c.blockId) hit.blockId = c.blockId;
        if (c.start) hit.start = c.start;
        if (terms.length && c.text) {
          const block = c.kind === 'page' ? findBlock(c.id, looks) : undefined;
          const text = block?.text ?? c.text;
          // "14250" is marked where the text says "14,250".
          const shown = [...words, ...tokenize(text).filter((t) => numberForms(t).some((f) => words.some((w) => f.startsWith(w))))];
          const sn = holdsAny(plainWords(text), looks) ? makeSnippet(text, shown) : undefined;
          if (sn) hit.snippet = sn;
          if (block && sn) hit.blockId = block.id;
        }
        if (c.missing.length) hit.missing = c.missing;
        return hit;
      });
    },
  };
}
