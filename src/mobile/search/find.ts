/** What Search found, in the order it is shown. Pure over the backend's hits and the page tree, for the tests. */
import type { Id, PageMeta, SearchHit } from '@/backend/types';
import { pageMatch } from '@/features/search/fuzzy';

export interface FoundPage {
  id: Id;
  meta: PageMeta;
  match: number;
  /** The line the words are in, when they are not in the title. */
  line?: string;
  blockId?: string;
  missing?: string;
}
export interface FoundRecord {
  id: Id;
  title: string;
  /** The database it is in. */
  where: string;
  match: number;
  /** How many records of that database have this same name. */
  count: number;
  missing?: string;
}
export interface FoundEvent {
  hit: SearchHit;
  match: number;
}

/** What a near match lacks, so that it is not taken for the thing itself: "Without “booking”". */
export const lacks = (h: Pick<SearchHit, 'missing'>): string | undefined => (h.missing?.length ? `Without “${h.missing.join(' ')}”` : undefined);

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Pages by title at once, then the ones the words are inside. */
export function findPages(q: string, pages: Iterable<PageMeta>, hits: readonly SearchHit[], recentAt: Readonly<Record<Id, number>>): FoundPage[] {
  const found = new Map<Id, FoundPage>();
  const byId = new Map<Id, PageMeta>();
  for (const p of pages) {
    if (p.deletedAt || p.flags.template || p.flags.inline) continue;
    byId.set(p.id, p);
    const r = pageMatch(q, p.title || 'Untitled');
    if (r) found.set(p.id, { id: p.id, meta: p, match: r.match });
  }
  const titled = [...found.values()].sort((a, b) => b.match - a.match || (recentAt[b.id] ?? b.meta.updatedAt) - (recentAt[a.id] ?? a.meta.updatedAt));
  const inside: FoundPage[] = [];
  for (const h of hits) {
    if (h.kind === 'row' || h.kind === 'event' || h.kind === 'asset') continue;
    const meta = byId.get(h.id);
    if (!meta || found.has(h.id)) continue;
    const page: FoundPage = { id: h.id, meta, match: 0.5, line: h.snippet ? clean(h.snippet.text) : undefined, blockId: h.blockId, missing: lacks(h) };
    found.set(h.id, page);
    inside.push(page);
  }
  return [...titled, ...inside];
}

/** Records, the same name in the same database once ("Northline Fuel", seventeen payments). */
export function findRecords(q: string, hits: readonly SearchHit[]): FoundRecord[] {
  const out = new Map<string, FoundRecord>();
  for (const h of hits) {
    if (h.kind !== 'row') continue;
    const title = clean(h.title) || 'Untitled';
    const where = h.path[h.path.length - 1] ?? '';
    const key = `${where}\n${title.toLowerCase()}`;
    const was = out.get(key);
    if (was) was.count += 1;
    else out.set(key, { id: h.id, title, where, match: pageMatch(q, title)?.match ?? 0.4, count: 1, missing: lacks(h) });
  }
  return [...out.values()].sort((a, b) => (b.match >= 0.6 ? 1 : 0) - (a.match >= 0.6 ? 1 : 0) || 0);
}

/** One line for a repeating event: its next day. */
export function findEvents(q: string, hits: readonly SearchHit[], today: string): FoundEvent[] {
  const out = new Map<string, FoundEvent>();
  const events = hits.filter((h) => h.kind === 'event' && h.start);
  const ahead = (h: SearchHit) => (h.start as string).slice(0, 10) >= today;
  events.sort((a, b) => Number(ahead(b)) - Number(ahead(a)) || (ahead(a) ? (a.start as string).localeCompare(b.start as string) : (b.start as string).localeCompare(a.start as string)));
  for (const hit of events) {
    const key = `${hit.path.join('/')}\n${hit.title.toLowerCase()}`;
    if (!out.has(key)) out.set(key, { hit, match: pageMatch(q, hit.title)?.match ?? 0.4 });
  }
  return [...out.values()];
}
