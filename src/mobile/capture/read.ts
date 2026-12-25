/**
 * Capture without its screen: how a typed line, the day chosen by hand and the expense form become one `Capture`, and
 * the quiet line that says what Save will do (read.test.ts). The reading itself is Home's (`home/captureKind.ts` on
 * `search/capture.ts`), so a sentence means the same on both.
 */
import type { Id } from '@/backend/types';
import { readAs, type CaptureKind } from '@/features/home/captureKind';
import { dayLabel } from '../tasks/dayWords';
import type { Capture } from '@/features/search/capture';
import { clockText } from '@/features/calendar/clock';
import { localDay } from '@/features/lifeapps/cells';

export type { CaptureKind } from '@/features/home/captureKind';
export type Good = Exclude<Capture, { kind: 'error' }>;
export type TaskCapture = Extract<Capture, { kind: 'task' }>;
export type MoneyCapture = Extract<Capture, { kind: 'money' }>;

/** A day chosen by hand wins over the day in the sentence; `text` leaves the sentence as it was typed. */
export type DayPick = { t: 'day'; day: string; /** "15:00", when the hour was taken with the day. */ time?: string } | { t: 'none' } | { t: 'text' };

export interface Expense {
  /** "4.50", without a sign; "" for nothing yet. */
  amount: string;
  payee: string;
  category: Id | null;
  /** Money that came in. */
  income: boolean;
  /** `YYYY-MM-DD`; null is today. */
  day: string | null;
  account: Id | null;
}

export const NO_EXPENSE: Expense = { amount: '', payee: '', category: null, income: false, day: null, account: null };

type Parse = (text: string, opts: { dates: boolean }) => Capture | null;

const noon = (day: string) => new Date(`${day}T12:00:00`);

/** `c` on the day that was chosen by hand. A time read from the sentence stays. */
export function onPick(c: TaskCapture, pick: DayPick | null): TaskCapture {
  if (!pick || pick.t === 'text') return c;
  const { due, hasTime, recurrence, typed, ...rest } = c;
  void typed;
  if (pick.t === 'none') return { ...rest, hasTime: false };
  const at = pick.time ? new Date(`${pick.day}T${pick.time}:00`) : noon(pick.day);
  if (!pick.time && due && hasTime) at.setHours(due.getHours(), due.getMinutes(), 0, 0);
  return { ...rest, due: at, hasTime: !!pick.time || (!!due && hasTime), ...(recurrence ? { recurrence } : {}) };
}

const clock = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/** A day that was seen in the sentence, as the day chosen by hand it becomes when it is taken. */
export const pickOf = (seen: { due: Date; hasTime: boolean }): DayPick => ({ t: 'day', day: localDay(seen.due), ...(seen.hasTime ? { time: clock(seen.due) } : {}) });

/** "!high", "!1" at the end: a priority, with or without a day before it. */
const PRIORITY_MARK = /\s+!(high|medium|med|low|[123])\s*$/i;
const PRIORITY_OF: Record<string, TaskCapture['priority']> = { high: 'high', 1: 'high', medium: 'med', med: 'med', 2: 'med', low: 'low', 3: 'low' };

/** What the typed text is now. Null for nothing. */
export function readText(text: string, picked: CaptureKind | null, pick: DayPick | null, parse: Parse, money: boolean): Capture | null {
  // A task is one line; a pasted list of words with breaks in it still is.
  const line = picked === 'note' ? text : text.replace(/\s*\n\s*/g, ' ');
  const read = (t: string) => readAs(t, picked, (s) => parse(s, { dates: pick?.t !== 'text' }), money);
  const c = read(line);
  if (c?.kind !== 'task') return c;
  const mark = pick?.t === 'text' ? null : PRIORITY_MARK.exec(line);
  const marked = mark ? read(line.slice(0, mark.index)) : null;
  if (mark && marked?.kind === 'task') return onPick({ ...marked, priority: PRIORITY_OF[mark[1].toLowerCase()], typed: line.trim() }, pick);
  return onPick(c, pick);
}

/** The expense form as a capture; what is missing in words. */
export function readExpense(e: Expense, categoryName: string | null, today: string): Capture {
  const n = Number(e.amount);
  // The amount is enough: who it went to and what for can wait for Review.
  const payee = e.payee.trim() || categoryName || (e.income ? 'Money in' : 'Expense');
  if (!e.amount || !Number.isFinite(n) || n === 0) return { kind: 'error', target: 'money', message: 'Type an amount', text: '' };
  const abs = e.amount.replace(/^-/, '');
  return { kind: 'money', amount: e.income ? abs : `-${abs}`, payee, date: noon(e.day ?? today), ...(categoryName ? { category: categoryName } : {}) };
}

/** What a typed "−4.50 coffee" puts into the form; words without an amount are who it was paid to. */
export function expenseFrom(c: Capture | null, text: string, base: Expense, categories: readonly { id: Id; name: string }[], match: (items: readonly { id: Id; name: string }[], tag: string) => { id: Id } | null, today: string): Expense {
  if (c?.kind === 'money') {
    const day = localDay(c.date);
    return {
      ...base,
      amount: c.amount.replace(/^-/, ''),
      payee: c.payee,
      income: !c.amount.startsWith('-'),
      day: day === today ? null : day,
      category: (c.category ? match(categories, c.category)?.id : null) ?? base.category,
    };
  }
  // "−4.50" on its way to a payee: the amount is already there.
  const amount = /^\s*[−‒–+-]\s*(\d[\d.,]*)\s*$/.exec(text)?.[1];
  if (amount) return { ...base, amount: amount.replace(',', '.') };
  const words = text.trim();
  return words && !base.payee ? { ...base, payee: words } : base;
}

// ───────────────────────────────────────────────────────────────────────────── the line

/** "Tomorrow 3:00 PM", "Fri, Nov 27". */
export function whenWords(due: Date, hasTime: boolean, today: string): string {
  const day = dayLabel(localDay(due), today);
  return hasTime ? `${day} ${clockText(due)}` : day;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const PRIORITY = { high: 'high priority', med: 'medium priority', low: 'low priority' } as const;

export interface TaskWords {
  /** The Tasks app is set up. */
  tasks: boolean;
  today: string;
  repeat?: (r: NonNullable<TaskCapture['recurrence']>) => string;
  /** What a #tag sets ("Context @home"). */
  tag?: (tag: string) => string;
}

/** What will happen to a task, in one quiet line; also before anything is typed (`c` null). */
export function taskLine(c: Pick<TaskCapture, 'due' | 'hasTime' | 'recurrence' | 'priority' | 'tags' | 'minutes'> | null, w: TaskWords): string {
  const parts: string[] = [];
  if (c?.due) parts.push(whenWords(c.due, c.hasTime, w.today));
  if (c?.recurrence && w.repeat) parts.push(lower(w.repeat(c.recurrence)));
  if (c?.minutes) parts.push(`${c.minutes} min`);
  if (c?.priority) parts.push(PRIORITY[c.priority]);
  for (const t of c?.tags ?? []) parts.push(w.tag ? w.tag(t) : `#${t}`);
  // With a day, when says it all; "Scheduled" is a list nobody is looking at.
  const goes = w.tasks ? (c?.due ? '' : 'in your Inbox') : 'a to-do in today’s note';
  if (!parts.length) return w.tasks ? 'Goes to your Inbox' : 'Goes to today’s note as a to-do';
  const line = [...parts, goes].filter(Boolean).join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** What was done, for the toast (one line, so a full hour is "3 PM") and the sheet: when a task is for, or else where the item is. */
export function addedWords(c: Good, tasks: boolean, today: string): string {
  if (c.kind === 'money') return 'Added to Money';
  if (c.kind === 'note' || !tasks) return 'Added to today’s note';
  if (!c.due) return 'Added to Inbox';
  const day = dayLabel(localDay(c.due), today);
  return `Added for ${/^(Today|Tomorrow|Yesterday)$/.test(day) ? lower(day) : day}${c.hasTime ? `, ${clockText(c.due).replace(/:00(?=\s*[AP]M$)/i, '')}` : ''}`;
}

// ───────────────────────────────────────────────────────────────────────────── the draft

export interface Draft {
  text: string;
  picked: CaptureKind | null;
  pick: DayPick | null;
  expense: Expense;
}

export const NO_DRAFT: Draft = { text: '', picked: null, pick: null, expense: NO_EXPENSE };

/** Where a note goes: a line in today's note, or a document of its own named by its first line. */
export type NoteTo = 'today' | 'document';

export const isEmptyDraft = (d: Draft): boolean => !d.text.trim() && !d.expense.amount && !d.expense.payee.trim();

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** A stored draft; anything that is not one is no draft. */
export function toDraft(v: unknown): Draft | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const e = (o.expense && typeof o.expense === 'object' ? o.expense : {}) as Record<string, unknown>;
  const pick = o.pick as DayPick | null | undefined;
  const d: Draft = {
    text: str(o.text),
    picked: o.picked === 'task' || o.picked === 'note' || o.picked === 'money' ? o.picked : null,
    pick: pick?.t === 'none' || pick?.t === 'text' || (pick?.t === 'day' && typeof pick.day === 'string') ? pick : null,
    expense: { amount: str(e.amount), payee: str(e.payee), category: strOrNull(e.category), income: e.income === true, day: strOrNull(e.day), account: strOrNull(e.account) },
  };
  return isEmptyDraft(d) ? null : d;
}
