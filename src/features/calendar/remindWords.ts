/**
 * "Remind me to call mum at 5pm": the words that ask for a reminder, when a typed task then reminds, and how that is said
 * before and after Enter. Pure (remindWords.test.ts); shared by Home, the palette, Tasks and a project's tasks.
 */
import { parseNatural } from "@/lib/nlp";
import { clockText } from "./clock";

const DAY = 86_400_000;
const HALF_HOUR = 1_800_000;

/** "remind me to …", "remind me about …"; "remind me about this" is the palette's own command. */
const LEAD = /^\s*(?:please\s+)?remind\s+me\s+(?:to|about(?!\s+(?:this|it)\s*$)|that)(?:\s+|$)/i;
/** "remind me tomorrow at 5 to …": the time first. */
const TIME_FIRST = /^\s*(?:please\s+)?remind\s+me\s+(.+?)\s+to\s+(\S.*)$/is;

/** The sentence without the words that ask for a reminder, or null when it does not ask for one. */
export function readRemind(text: string, ref: Date = new Date()): string | null {
  const m = LEAD.exec(text);
  if (m) return text.slice(m[0].length);
  const t = TIME_FIRST.exec(text);
  if (!t) return null;
  // Only when all of it is a time: "remind me what to buy" is not one.
  const when = parseNatural(t[1], ref);
  return when.start && !when.title.trim() ? `${t[2].trim()} ${t[1].trim()}` : null;
}

export interface TypedTime {
  start?: Date;
  hasTime: boolean;
  /** The sentence asked for a reminder. */
  remind?: boolean;
}

/**
 * When a typed task reminds: at its time; on a day without a time only if it was asked for, at nine (later today: within
 * the hour, on the half hour). Null: it does not.
 */
export function remindAt(t: TypedTime, now: Date = new Date()): Date | null {
  if (!t.start) return null;
  if (t.hasTime) return t.start > now ? t.start : null;
  if (!t.remind) return null;
  const nine = new Date(t.start.getFullYear(), t.start.getMonth(), t.start.getDate(), 9);
  if (nine > now) return nine;
  if (now.getTime() - nine.getTime() >= DAY) return null;
  return new Date(Math.ceil((now.getTime() + HALF_HOUR) / HALF_HOUR) * HALF_HOUR);
}

/** What the preview and the confirmation say about it: "reminds you", "reminds you at 9:00 AM", or what is missing. */
export function remindNote(t: TypedTime, now: Date = new Date()): string | null {
  const at = remindAt(t, now);
  if (at) return t.hasTime ? "reminds you" : `reminds you at ${clockText(at)}`;
  if (!t.remind) return null;
  return t.start ? "That time has passed, no reminder" : "Add a day or time to be reminded";
}
