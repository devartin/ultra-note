/**
 * How many rows Today's list shows at rest (calm plan §3): as many as leave the habits, and on all but the smallest
 * iPhone the money sentence, in the first screenful. The numbers are the heights in today.css at the standard text size.
 */
import { atRest, type ListItem, type Shown } from '@/features/home/today';

export interface Fits {
  /** Inside the safe areas and above the tab bar. */
  height: number;
  scale: number;
  habits: boolean;
  /** More habits than fit one line of keys: a second one. */
  habitLines?: number;
  money: boolean;
  notice: boolean;
}

const ROW = 50;
/** Nav bar, two lines of the sentence, the strip and its hours, the "10 more" row, the space between them. */
const FIXED = 44 + 54 + 80 + 16 + 44;
/** The head, and a line of keys with names on up to two lines. */
const HABITS_HEAD = 46;
const HABIT_LINE = 100;
/** The figure and its bar. */
const MONEY = 74;
const NOTICE = 64;
const LEAST = 3;
const MOST = 7;

export function rowCap(f: Fits): number {
  const habits = f.habits ? HABITS_HEAD + HABIT_LINE * (f.habitLines ?? 1) : 0;
  const rows = (money: number) => Math.floor((f.height / f.scale - FIXED - habits - money - (f.notice ? NOTICE : 0)) / ROW);
  const all = rows(f.money ? MONEY : 0);
  // Money waits below the fold before the list gets shorter than four rows.
  const n = all >= LEAST + 1 ? all : Math.min(LEAST + 1, rows(0));
  return Math.min(MOST, Math.max(LEAST, n));
}

/** `atRest` always keeps two late tasks: given less room than that it would count backwards. */
const ROOM = 2;

/**
 * The rows at rest. What is on now, and the next event, which the sentence above the list names, are in sight however few
 * rows there are; the others share what is left of `cap`.
 */
export function rowsAtRest<T extends ListItem>(all: readonly T[], ticked: ReadonlySet<string>, cap: number): Shown<T> {
  const ahead = all.find((i) => i.kind === 'event' && !i.added && i.at !== null)?.key;
  const held = all.filter((i) => i.key === ahead || (i.kind === 'event' && i.added)).length;
  const rest = atRest(ahead ? all.map((i) => (i.key === ahead ? { ...i, added: true } : i)) : all, ticked, Math.max(ROOM, cap - held));
  const kept = new Set(rest.rows.map((i) => i.key));
  return { ...rest, rows: all.filter((i) => kept.has(i.key)) };
}
