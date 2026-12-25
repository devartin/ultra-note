/**
 * Which results a typed search lists at once: groups in the order of their best match, the first with up to five rows
 * and every other with three, twelve in all. The rest is one line away ("Show all 30 results"), so a short word does
 * not answer with a wall. Then a few words narrow it ("Documents", "Items", "Events", "In this page"). Pure.
 */
import type { Id, PageMeta, SearchFilters, SearchHit } from "@/backend/types";
import { looseTitleMatch } from "./fuzzy";

/** What the index is asked for at first, and once everything is wanted (the most it answers with). */
export const FIRST_ASK = 60;
export const FULL_ASK = 200;

const BEST = 5;
const OTHERS = 3;
const MAX = 12;

export interface ResultGroup<T> {
  score: number;
  items: readonly T[];
}

export interface Shown<T> {
  items: T[];
  total: number;
  /** Results left out: 0, or at least two (a line that hides one row saves nothing). */
  hidden: number;
}

export function capResults<T>(groups: readonly ResultGroup<T>[], all: boolean): Shown<T> {
  const order = groups.filter((g) => g.items.length).sort((a, b) => b.score - a.score);
  const every = order.flatMap((g) => g.items);
  if (all) return { items: every, total: every.length, hidden: 0 };
  const items = order.flatMap((g, i) => g.items.slice(0, i ? OTHERS : BEST)).slice(0, MAX);
  if (every.length - items.length <= 1) return { items: every, total: every.length, hidden: 0 };
  return { items, total: every.length, hidden: every.length - items.length };
}

/** The line that opens the rest. `more`: the index had more than it was asked for, so the number is only what came. */
export const showAllLabel = (total: number, more: boolean): string => (more ? `Show all, ${total} or more` : `Show all ${total} results`);

/** What the list is narrowed to once everything is shown. */
export type Narrow = "all" | "documents" | "items" | "events" | "here";

export function narrowFilters(n: Narrow, here: Id | undefined): SearchFilters | undefined {
  switch (n) {
    case "documents":
      return { type: ["page", "database", "sheet"] };
    case "items":
      return { type: ["row"] };
    case "events":
      return { type: ["event"] };
    case "here":
      return here ? { in: here } : undefined;
    default:
      return undefined;
  }
}

/**
 * The index's answer by kind, uncut: what is shown of it is `capResults`' business, or a list of thirty would pass for
 * all four of them (power-docs-data#3). A title the query only fits as scattered letters is noise (fix1 walk-enc#10:
 * "lisbon" listed "Last day for 2026 IRA and HSA contributions"). `listed`: pages the title search shows already.
 */
export function sortHits(query: string, hits: readonly SearchHit[], listed: ReadonlySet<Id>) {
  const solid = hits.filter((h) => !!h.snippet || !!h.missing?.length || !looseTitleMatch(query, h.title || ""));
  const page = solid.filter((h) => h.kind !== "row" && h.kind !== "event" && h.kind !== "asset" && !listed.has(h.id));
  return {
    /** Found by its title in another form ("hotels" for "Hotel list"): listed with the pages. */
    titles: page.filter((h) => !h.snippet),
    text: page.filter((h) => !!h.snippet),
    items: solid.filter((h) => h.kind === "row"),
    events: solid.filter((h) => h.kind === "event"),
  };
}

/** ⌘P before anything is typed: where you were last, without the page that is open (Enter would go nowhere). */
export function lastPages(recents: readonly Id[], live: readonly PageMeta[], here: Id | undefined, limit = 12): PageMeta[] {
  const byId = new Map(live.map((p) => [p.id, p]));
  const order = [...recents.map((id) => byId.get(id)), ...[...live].sort((a, b) => b.updatedAt - a.updatedAt)];
  const seen = new Set<Id | undefined>([here]);
  return order.filter((p): p is PageMeta => !!p && !p.deletedAt && !p.flags.template && !seen.has(p.id) && !!seen.add(p.id)).slice(0, limit);
}

/**
 * With "Hide numbers" on, a row found by its amount does not show it: the fields of a row stand as "Bakery · 4.50 ·
 * 2 November 2026", and the ones that are only a number are drawn as dots. Dates and words stay.
 */
export function hideAmounts(snippet: NonNullable<SearchHit["snippet"]>): NonNullable<SearchHit["snippet"]> {
  const ranges: [number, number][] = [];
  let text = "";
  let at = 0;
  for (const [i, part] of snippet.text.split(" · ").entries()) {
    if (i) text += " · ";
    const hidden = /^…?[-−+]?(?:[A-Z]{3}\s?|\p{L}{0,3}\p{Sc}\s?)?[-−+]?\d[\d.,'’\s]*(?:[A-Z]{3}|\p{L}{0,3}\p{Sc})?…?$/u.test(part);
    const from = text.length;
    text += hidden ? "•••••" : part;
    if (!hidden) for (const [a, b] of snippet.ranges) if (a >= at && b <= at + part.length) ranges.push([a - at + from, b - at + from]);
    at += part.length + 3;
  }
  return { text, ranges };
}
