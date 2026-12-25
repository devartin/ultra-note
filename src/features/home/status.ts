/**
 * Home's one headline: what now? Worked out from today's events, what is due and what
 * got done; never filler. Pure, so every case has a test (status.test.ts), and it says when it will next read
 * differently, so Home can wake for that moment and otherwise stay still.
 */
import { clockText } from "@/features/calendar/clock";
import { EVENING_HOUR } from "./hours";

export interface StatusEvent {
  title: string;
  /** Instants, ms (end exclusive). */
  start: number;
  end: number;
}

export interface StatusInput {
  now: number;
  /** Local midnight at the start and the end of today, ms. */
  from: number;
  to: number;
  /** Today's timed events. */
  events: readonly StatusEvent[];
  /** Open tasks due today, and overdue ones. */
  due: number;
  late: number;
  /** Tasks just added without a day: Tasks keeps them in its Inbox. */
  inbox?: number;
  /** Habits still to check in today. */
  habitsLeft: number;
  /** Things finished today. */
  finished: number;
  /** Tomorrow's first event, when it is known (asked for in the evening). */
  tomorrow?: StatusEvent | null;
  /** A workspace with nothing in it yet. */
  fresh?: boolean;
  /** The first name given at the start; said once, while the workspace is new. */
  name?: string;
}

export interface Status {
  /** The part that matters, with its own punctuation ("33 minutes left in Copy review,"). */
  lead: string;
  /** What comes after, quieter ("then free until 3:30"). */
  then?: string;
  /** When this will read differently (ms), if nothing else changes. */
  changesAt: number | null;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Under this gap one event simply follows the other. */
const BREATHER = 10 * MIN;
/** An event further away than this is a time, not a countdown. */
const SOON = HOUR;
/** More than this left in an event: when it ends says more than how long that is. */
const LONG = 3 * HOUR;

/** Titles are as long as people make them; the sentence is not. */
function short(title: string, max = 44): string {
  const t = title.trim() || "an event";
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const space = /[\s\p{P}]/u.test(t[max]) ? max : cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/u, "")}…`;
}

/** A time in a sentence: "3:30", "noon", "15:30"; with AM or PM only when it is half a day away. */
export function timeWord(at: number, now: number): string {
  const t = clockText(at);
  if (!/[AP]M$/i.test(t)) return t;
  if (/^12:00 PM$/i.test(t)) return "noon";
  return at - now < 12 * HOUR ? t.replace(/\s*[AP]M$/i, "") : t;
}

/** "33 minutes", "1 hour", "1 hour 20 minutes". */
export function span(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / MIN));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const part = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? "" : "s"}` : "");
  return [part(h, "hour"), part(m, "minute")].filter(Boolean).join(" ");
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** When a countdown to `at` next shows another number. */
const nextMinute = (at: number, now: number) => now + ((at - now) % MIN || MIN);

export function statusFor(i: StatusInput): Status {
  const { now } = i;
  // An event that covers the whole day is the day's backdrop, not something you are "in".
  const events = i.events.filter((e) => e.end > e.start && !(e.start <= i.from && e.end >= i.to));
  const live = events.filter((e) => e.start <= now && e.end > now).sort((a, b) => a.end - b.end || b.start - a.start)[0];
  const ahead = events.filter((e) => e.start > now).sort((a, b) => a.start - b.start || a.end - b.end);

  if (live) {
    const left = live.end - now;
    const overnight = live.end > i.to;
    const counts = left <= LONG && !overnight;
    const lead = counts ? `${span(left)} left in ${short(live.title)}` : `In ${short(live.title)} until ${timeWord(live.end, now)}`;
    // Changes with each minute while it counts down, else when it starts to.
    const changesAt = counts ? nextMinute(live.end, now) : overnight ? null : live.end - LONG;
    if (overnight) return { lead, changesAt };
    const during = events.filter((e) => e !== live && e.start <= live.end && e.end > live.end).sort((a, b) => a.end - b.end)[0];
    const next = ahead.find((e) => e.start > live.end);
    const then = during
      ? `then ${short(during.title, 32)} until ${timeWord(during.end, now)}`
      : !next
        ? "then free for the rest of the day"
        : next.start - live.end < BREATHER
          ? `then ${short(next.title, 32)}`
          : `then free until ${timeWord(next.start, now)}`;
    return { lead: `${lead},`, then, changesAt };
  }

  const next = ahead[0];
  if (next) {
    const wait = next.start - now;
    if (wait <= SOON) return { lead: wait <= MIN ? `${short(next.title)} starts now` : `${short(next.title)} starts in ${span(wait)}`, changesAt: nextMinute(next.start, now) };
    return { lead: `Free until ${timeWord(next.start, now)},`, then: `then ${short(next.title)}`, changesAt: next.start - SOON };
  }

  // A workspace with nothing in it yet says where to start, at any hour: "Nothing else today" is no first sentence.
  if (i.fresh && !events.length && !i.due && !i.late && !i.finished && !i.inbox && !i.tomorrow) return { lead: i.name?.trim() ? `Nothing planned yet, ${short(i.name, 24)}.` : "Nothing planned yet.", then: "Start with one thing below.", changesAt: null };

  // Nothing more on the calendar: what is left to do, then what is next.
  const at = new Date(now);
  const evening = at.getHours() >= EVENING_HOUR;
  const changesAt = evening ? null : new Date(at.getFullYear(), at.getMonth(), at.getDate(), EVENING_HOUR).getTime();
  const open = i.due + i.late;
  const say = (lead: string, then?: string): Status => ({ lead: then ? `${lead},` : lead, then, changesAt });
  if (open) {
    const lateOnes = i.late === open ? (open === 1 ? "and it is late" : "all of them late") : i.late ? `${i.late} of them late` : undefined;
    if (evening) return say(`${count(open, "thing")} left today`, lateOnes);
    if (events.length) return say("Free for the rest of the day", `with ${count(open, "thing")} to do`);
    if (i.late) return say(i.late === 1 ? "1 task is late" : `${i.late} tasks are late`, i.due ? `and ${i.due === 1 ? "1 is" : `${i.due} are`} due today` : undefined);
    return say(`${count(open, "thing")} to do today`, "and nothing on the calendar");
  }
  if (i.inbox && !events.length && !i.finished) return say("Nothing due today", `${i.inbox} in your Inbox`);
  if (evening && i.habitsLeft) return say(`${count(i.habitsLeft, "habit")} left today`);
  if (evening) {
    const lead = i.finished ? "All done for today" : "Nothing else today";
    return i.tomorrow ? { lead: `${lead}.`, then: `Tomorrow starts at ${timeWord(i.tomorrow.start, now)} with ${short(i.tomorrow.title, 32)}`, changesAt } : say(lead);
  }
  if (events.length || i.finished) return say("Free for the rest of the day");
  return say("Nothing planned today");
}
