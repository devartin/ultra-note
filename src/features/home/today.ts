/**
 * Home's one list: events and tasks together in time order, then tasks without a time, late
 * ones first; the late ones come before the hours once no event is left. At rest it shows at most seven rows: what is next and the longest-late tasks, never what is over. Pure
 * (today.test.ts); the rows themselves are drawn in TodayList.tsx.
 */
export interface ListItem {
  key: string;
  kind: "event" | "task";
  /** Where it stands in the day, ms; null without a time. */
  at: number | null;
  /** Events only: over already. */
  past?: boolean;
  /** All-day events stand above the hours. */
  allDay?: boolean;
  /** Tasks only. */
  late?: boolean;
  checked?: boolean;
  /** Typed on this visit: in sight, however full the day is. */
  added?: boolean;
}

/** Rows shown at rest. */
export const TODAY_ROWS = 7;
/** Late tasks always kept in sight, however full the day is. */
const LATE_ROWS = 2;
/** What was just added is shown beside the day's rows; of a burst, the newest ones. */
const ADDED_ROWS = 3;

const rank = (i: ListItem, lateFirst: boolean) => (i.allDay ? 0 : i.checked ? 5 : i.at !== null ? 2 : i.late ? (lateFirst ? 1 : 3) : 4);

/**
 * All-day events, then everything with a time, then late tasks, then the rest as given, then what was ticked here. The list
 * starts where the headline starts (status.ts): with no event on or to come that is the late tasks (`lateFirst`).
 */
export function inOrder<T extends ListItem>(items: readonly T[], lateFirst = false): T[] {
  return items
    .map((item, i) => ({ item, i, r: rank(item, lateFirst) }))
    .sort((a, b) => a.r - b.r || (a.r === 2 ? (a.item.at ?? 0) - (b.item.at ?? 0) || Number(a.item.kind === "task") - Number(b.item.kind === "task") : 0) || a.i - b.i)
    .map((x) => x.item);
}

export interface Shown<T> {
  rows: T[];
  /** What is not shown: still to come or to do, over already, ticked on this visit. */
  more: number;
  earlier: number;
  done: number;
}

/** The rows at rest, in the list's own order. A short day is shown whole. */
export function atRest<T extends ListItem>(items: readonly T[], held: ReadonlySet<string> = NONE, max = TODAY_ROWS): Shown<T> {
  if (items.length <= max) return { rows: [...items], more: 0, earlier: 0, done: 0 };
  // A row that was just ticked keeps its place until it has left (motion/heldOrder.ts).
  const open = items.filter((i) => held.has(i.key) || (!i.past && !i.checked));
  const fresh = new Set(open.filter((i) => i.added).slice(-ADDED_ROWS));
  const late = open.filter((i) => i.late && i.at === null && !fresh.has(i));
  const rest = open.filter((i) => !(i.late && i.at === null) && !fresh.has(i));
  const lateRows = Math.max(Math.min(late.length, LATE_ROWS), max - rest.length);
  const keep = new Set([...rest.slice(0, max - Math.min(late.length, lateRows)), ...late.slice(0, lateRows), ...fresh].map((i) => i.key));
  const out: Shown<T> = { rows: items.filter((i) => keep.has(i.key)), more: 0, earlier: 0, done: 0 };
  for (const i of items) {
    if (keep.has(i.key)) continue;
    if (i.checked) out.done++;
    else if (i.past) out.earlier++;
    else out.more++;
  }
  return out;
}

const NONE: ReadonlySet<string> = new Set();

/** The one line under the list: "6 more", "3 earlier", "2 done". `beyond` counts tasks the list was not given. */
export function moreLabel(s: Pick<Shown<unknown>, "more" | "earlier" | "done">, beyond = 0): string | null {
  const more = s.more + beyond;
  if (more) return `${more} more`;
  if (s.earlier) return `${s.earlier} earlier`;
  return s.done ? `${s.done} done` : null;
}
