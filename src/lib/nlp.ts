/**
 * Natural-language date parsing for capture and live chips (§15.8; Rust `nlp_dates::parse` mirrors it).
 * Supports "today", "tomorrow", "next fri", "in 3 weeks", "Dec 3 3pm", "eom", "every weekday", "every 2 weeks",
 * "for 45m", plus tokens `#tag` and `!high|!med|!low`. 1.0 (EE-23): "every monday" also gives the first date;
 * day/month order follows the region (`dayFirst`: "1/12" is 1 December); dotted dates ("25.12.", "25.12.2026");
 * parts of the day ("tonight" 20:00, "tomorrow morning" 9:00); a bare "at 5" means 5 pm; and a bare length
 * ("30 min", "1h", "2 hours") is a duration. Ordinary words stay words: a one-letter unit counts only written onto
 * its number ("45m", not "3 m cable"), a dotted number after "section", "page", "step"… is not a date ("section
 * 3.2."), and an impossible date ("31.02.") stays in the title. A word that only looks like a date is one only where a
 * date can stand ("buy sun cream", "Ask April", "Watch Friday Night Lights", "today's report" keep every word), and the
 * word that joins a date to the sentence goes with it ("Finish report by Friday" is "Finish report").
 *
 * Words of the region's own language ("morgen", "jeden Montag", "24. Dezember") are read as the English ones (localWords.ts).
 *
 * The repeat is read before any date, with everything that belongs to it: which day ("last friday of every month",
 * "every 1st and 15th", "every 2nd tuesday"), where it ends ("until march", "for 2 weeks", "10 times") and how it counts
 * ("every 3 days after completion"). Its words never reach the date reader, which took "for 2 weeks" for a day two weeks
 * away and "until march" for a task that lasts until March. A repeat starts on its first day from today on, never before.
 */
import * as chrono from "chrono-node";
import { endOfMonth } from "date-fns";
import { dayText } from "./dates";
import { inEnglish } from "./localWords";

export type Priority = "high" | "med" | "low";
export interface Recurrence {
  freq: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  byDay?: ("MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU")[];
  /** With one `byDay`, monthly: the first (1) to fourth (4) or the last (-1) of them in the month. */
  nth?: number;
  /** Monthly: the days of the month (-1 is the last one). */
  monthDays?: number[];
  /** The last day it can fall on (`YYYY-MM-DD`). "10 times" and "for 2 weeks" are counted out to one. */
  until?: string;
  /** Counted from the day it is ticked, not from its schedule ("every 3 days after completion"). */
  afterDone?: true;
}
export interface NlpSpan {
  index: number;
  length: number;
  kind: "date" | "recurrence" | "duration" | "tag" | "priority";
}
export interface NlpResult {
  /** Text with recognised tokens removed and whitespace collapsed. */
  title: string;
  start?: Date;
  end?: Date;
  hasTime: boolean;
  recurrence?: Recurrence;
  durationMinutes?: number;
  tags: string[];
  priority?: Priority;
  spans: NlpSpan[];
}

const DAYS: Record<string, NonNullable<Recurrence["byDay"]>[number]> = {
  mon: "MO", monday: "MO", tue: "TU", tues: "TU", tuesday: "TU", wed: "WE", wednesday: "WE", thu: "TH", thur: "TH", thurs: "TH",
  thursday: "TH", fri: "FR", friday: "FR", sat: "SA", saturday: "SA", sun: "SU", sunday: "SU",
};

export interface NlpOptions {
  /** Read "1/12" as 1 December (day first), as most regions write it. */
  dayFirst?: boolean;
  /** Whose words for days and months are read besides the English ones; the region of Settings without it. */
  locale?: string;
}

type ByDay = NonNullable<Recurrence["byDay"]>;
const WEEKDAYS: ByDay = ["MO", "TU", "WE", "TH", "FR"];
const WEEKEND: ByDay = ["SA", "SU"];

const DAY_WORD = "(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
/** "every monday", "every mon, wed and fri", "every 2 weeks", "every other day", "every weekday", "every morning". */
const EVERY = new RegExp(
  String.raw`\bevery\s+(?:(\d+)\s+|(other)\s+)?(?:(day|week|fortnight|month|quarter|year)s?|(weekday|weekend)s?|(morning|afternoon|evening|night)|(${DAY_WORD}(?:(?:\s*,\s*and\s+|\s*[,&/+]\s*|\s+and\s+)${DAY_WORD})*))\b`,
  "gi",
);
/** "daily" and the like, only as the last word or before its time: "Write weekly report" is a report, not a repeat. */
const ADVERB =
  /(?<!\b(?:the|a|an|my|our|this)\s+)\b(daily|weekly|fortnightly|biweekly|monthly|quarterly|yearly|annually)\b(?=[\s.,;!?)]*$|\s+(?:at|from|starting)\s+(?:\d|noon|midnight|today|tomorrow)|\s+(?:until|till)\s|\s+for\s+\d)/gi;
const ADVERB_RULE: Record<string, Pick<Recurrence, "freq" | "interval">> = {
  daily: { freq: "daily", interval: 1 },
  weekly: { freq: "weekly", interval: 1 },
  fortnightly: { freq: "weekly", interval: 2 },
  biweekly: { freq: "weekly", interval: 2 },
  monthly: { freq: "monthly", interval: 1 },
  quarterly: { freq: "monthly", interval: 3 },
  yearly: { freq: "yearly", interval: 1 },
  annually: { freq: "yearly", interval: 1 },
};
const ORDINAL: Record<string, number> = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, last: -1 };
const ORD = "(first|1st|second|2nd|third|3rd|fourth|4th|last)";
/** What may follow a repeat that ends in a number or a day: nothing, its time, its start or its end. */
const REPEAT_GOES_ON = String.raw`(?=[\s.,;!?)]*$|\s+(?:at|from|starting|until|till?|through|for|after|\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b|#|!))`;
/** "last friday of every month", "first monday of the month", "every month on the last friday". */
const NTH_WEEKDAY = new RegExp(
  String.raw`\b(?:(?:on\s+)?(?:the\s+|every\s+)?${ORD}\s+(${DAY_WORD})\s+(?:(?:of|in)\s+(?:the|each|every)\s+month|(?:each|every)\s+month|monthly)|(?:every\s+month|monthly)\s+on\s+(?:the\s+)?${ORD}\s+(${DAY_WORD}))\b`,
  "gi",
);
/** "every second day", "every 3rd week". */
const EVERY_NTH_UNIT = /\bevery\s+(second|2nd|third|3rd|fourth|4th)\s+(day|week|month|year)\b/gi;
/** "every 2nd tuesday" is every second one, as "every other tuesday"; "every first / last friday" is once a month. */
const EVERY_NTH = new RegExp(String.raw`\bevery\s+${ORD}\s+(${DAY_WORD})\b`, "gi");
const NUMBERED_DAYS = String.raw`(\d{1,2}(?:st|nd|rd|th)(?:(?:\s*,\s*|\s*(?:and|&)\s+)(?:the\s+)?\d{1,2}(?:st|nd|rd|th))*)`;
/** "every 1st", "every 1st and 15th", "on the 1st of every month", "the last day of every month". */
const EVERY_DATE = new RegExp(
  String.raw`\b(?:(?:on\s+)?(?:the\s+|every\s+)?(?:${NUMBERED_DAYS}|(first|last)(?:\s+day)?|(end))\s+(?:of\s+)?(?:each|every)\s+month|every\s+${NUMBERED_DAYS}(?:\s+of\s+the\s+month)?)\b${REPEAT_GOES_ON}`,
  "gi",
);
const AFTER_DONE = /\s+after\s+(?:completion|completing(?:\s+it)?|finishing(?:\s+it)?|(?:i\s+(?:finish|complete|do)|i(?:['’]ve)\s+(?:finished|completed|done))(?:\s+it)?|(?:it(?:['’]s|\s+is)\s+)?(?:done|completed|finished))\b/i;
const COUNT_WORD: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const FOR_A_WHILE = new RegExp(String.raw`\s+for\s+(?:the\s+next\s+)?(\d{1,3}|${Object.keys(COUNT_WORD).join("|")})\s+(day|week|month|year)s?\b`, "i");
const TIMES = /\s+(?:for\s+)?(\d{1,3})\s+times\b/i;
const UNTIL = /\s+(?:until|till?|through|thru|up\s+to|ending(?:\s+on)?)\s+(?=[\p{L}\d])/iu;
const PART_HOUR: Record<string, number> = { morning: 9, afternoon: 14, evening: 19, night: 20 };

/** "on the 1st", "by the 15th of the month": a day of the month, where nothing it could belong to follows it. */
const DAY_OF_MONTH = /\b(?:(?:due\s+)?(?:on|by)|before|until|till|due)\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b(?:\s+of\s+(?:the|each|every)\s+month\b)?(?=[\s.,;!?)]*$|\s+at\s+\d)/gi;

const MONTH_WORD = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i;
/** Months that are also names or ordinary words: a bare one is a date only after "in", "by", "next" … */
const NAME_MONTH = /^(?:jan|mar(?:ch)?|apr(?:il)?|may|june?|august)$/i;
/** Short weekdays that are also words ("sat down", "sun cream"), and chrono's "second". */
const WORD_DAY = /^(?:sat|sun|wed|second|a second)$/i;
/** Weekday, month and part-of-day words only: what a title in capitals is made of ("Friday Night Lights"). */
const NAME_WORDS = new RegExp(`^(?:${DAY_WORD}|night|morning|evening|afternoon|${MONTH_WORD.source.slice(1, -1)}|\\s)+$`, "i");
/** Days with a name of their own: "Black Friday deals" is not about this Friday. */
const NAMED_DAY = /\b(?:black|good|cyber|easter|palm|ash|fat|shrove|giving|super|whit)\s+$/i;
/** Words a bare day or month can follow and be a date. */
const LEADS_DATE = /\b(?:on|by|next|this|last|until|till|before|after|due|from|in|since|early|mid|late)\s+$/i;
/** The words that join a date to the sentence before it; they leave the title with it. */
const JOINS_DATE = /\b(?:due(?:\s+(?:on|by|at))?|by|on|before|until|till|starting)\s+$/i;
const JOINS_TIME = /\b(?:due\s+at|at)\s+$/i;
const AFTER_ALL = /^[\s.,;!?)]*$/;

/** Whether chrono's `r` is a date in the sentence `s` (recognised tokens already blanked), not just a word in it. */
function isDate(s: string, r: chrono.ParsedResult): boolean {
  const word = r.text.trim();
  const before = s.slice(0, r.index);
  const after = s.slice(r.index + r.text.length);
  const alone = !before.trim() && AFTER_ALL.test(after);
  if (alone) return true;
  // A bare number with a unit letter ("3 m cable", "2 h") is not "3 minutes from now": only "in 3 m" is.
  if (BARE_UNIT.test(word)) return false;
  // "Book a hotel for 2 weeks" says how long, not when (chrono reads a day two weeks from now).
  if (/^for\s/i.test(word)) return false;
  // "today's report", "Monday's slides"
  if (/^['’]s\b/i.test(after)) return false;
  if (NAMED_DAY.test(before)) return false;
  // "Watch Friday Night Lights": a name in capitals that goes on
  if (before.trim() && NAME_WORDS.test(word) && /^\p{Lu}/u.test(word) && /^\s+\p{Lu}/u.test(after)) return false;
  const leads = LEADS_DATE.test(before);
  const ends = AFTER_ALL.test(after);
  if (WORD_DAY.test(word)) return leads || (ends && word.toLowerCase() !== "a second" && !/\b(?:the|a|an|my|your|his|her|our|their|to|some)\s+$/i.test(before));
  if (MONTH_WORD.test(word)) return leads || (ends && !NAME_MONTH.test(word));
  // "Read notes from Friday" is about last Friday; a range ("from Dec 3 to Dec 5") is a date
  if (/\bfrom\s+$/i.test(before) && !r.end && new RegExp(`^${DAY_WORD}$`, "i").test(word)) return false;
  return true;
}

/** Where the date starts once the word that joins it is counted in ("by Friday", "at noon", "in March"). */
function joinedFrom(s: string, r: chrono.ParsedResult, repeats: boolean): number {
  const before = s.slice(0, r.index);
  const clock = /^(?:\d|noon|midnight)/i.test(r.text);
  const m =
    JOINS_DATE.exec(before) ??
    (clock ? JOINS_TIME.exec(before) : null) ??
    (MONTH_WORD.test(r.text.trim()) ? /\bin\s+$/i.exec(before) : null) ??
    (r.end || repeats || /^(?:today|tomorrow|now)/i.test(r.text) ? /\bfrom\s+$/i.exec(before) : null);
  return m ? m.index : r.index;
}

const JS_DAY: Record<NonNullable<Recurrence["byDay"]>[number], number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

const noon = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
const addDay = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const monthLength = (d: Date) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
/** The day `n` months on, or null where that month has no such day (30 February). */
const addMonth = (d: Date, n: number) => {
  const x = new Date(d.getFullYear(), d.getMonth() + n, d.getDate(), 12);
  return x.getDate() === d.getDate() ? x : null;
};
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Whether the rule names its days itself ("every friday", "every 1st"), so its first day is not simply today. */
const namesDays = (r: Recurrence) => !!(r.byDay?.length || r.monthDays?.length);

function fallsOn(r: Recurrence, d: Date): boolean {
  if (r.byDay?.length && !r.byDay.some((x) => JS_DAY[x] === d.getDay())) return false;
  if (r.nth !== undefined && r.nth > 0 && Math.ceil(d.getDate() / 7) !== r.nth) return false;
  if (r.nth === -1 && d.getDate() + 7 <= monthLength(d)) return false;
  if (r.monthDays?.length && !r.monthDays.some((n) => (n > 0 ? n : monthLength(d) + n + 1) === d.getDate())) return false;
  return true;
}

/** The first day on or after `from` the rule can fall on (noon, local); `from` itself when it names no days. */
function firstDay(r: Recurrence, from: Date): Date {
  let d = noon(from);
  // At most two months away, or four for a day only some months have ("every 31st").
  for (let i = 0; i < 130 && !fallsOn(r, d); i++) d = addDay(d, 1);
  return d;
}

/** The next occurrence after `d` of a rule that started on `start`. */
function nextDay(r: Recurrence, start: Date, d: Date): Date {
  if (!namesDays(r)) {
    if (r.freq === "daily" || r.freq === "weekly") return addDay(d, r.interval * (r.freq === "daily" ? 1 : 7));
    const by = r.interval * (r.freq === "yearly" ? 12 : 1);
    for (let i = 1; i <= 50; i++) {
      const x = addMonth(d, by * i);
      if (x) return x;
    }
    return addDay(d, 366);
  }
  const monday = (x: Date) => addDay(x, -((x.getDay() + 6) % 7));
  const gap = (x: Date) =>
    r.freq === "weekly"
      ? Math.round((monday(x).getTime() - monday(start).getTime()) / (7 * 86_400_000))
      : (x.getFullYear() - start.getFullYear()) * 12 + x.getMonth() - start.getMonth();
  let x = addDay(d, 1);
  for (let i = 0; i < 3_700 && !(fallsOn(r, x) && gap(x) % r.interval === 0); i++) x = addDay(x, 1);
  return x;
}

type Ending = { kind: "until"; text: string } | { kind: "for"; n: number; unit: string } | { kind: "times"; n: number };

/** The last day an ending means, for a repeat that starts on `start`; null when it is over before it begins. */
function lastDay(e: Ending, r: Recurrence, start: Date, opts: NlpOptions): string | null {
  if (e.kind === "until") {
    const d = untilDay(e.text, start, opts)?.day;
    return d && isoDay(d) >= isoDay(start) ? isoDay(d) : null;
  }
  if (e.kind === "for") {
    // "For 2 weeks" from Thursday ends on the Wednesday: 14 days, not 15.
    const months = e.unit === "month" ? e.n : e.unit === "year" ? e.n * 12 : 0;
    const end = months ? new Date(start.getFullYear(), start.getMonth() + months, start.getDate(), 12) : addDay(start, e.n * (e.unit === "week" ? 7 : 1));
    return isoDay(addDay(end, -1));
  }
  let d = noon(start);
  for (let i = 1; i < e.n; i++) d = nextDay(r, start, d);
  return isoDay(d);
}

/** The day at the start of `text` ("march", "the end of march", "the 15th", "jan 7", "2028"), and how much of it was read. */
function untilDay(text: string, ref: Date, opts: NlpOptions): { day: Date; length: number } | null {
  let m = /^(?:the\s+)?end\s+of\s+(?:(?:the|this)\s+)?(month|year)\b|^eom\b/i.exec(text);
  if (m) return { day: m[1]?.toLowerCase() === "year" ? new Date(ref.getFullYear(), 11, 31, 12) : noon(endOfMonth(ref)), length: m[0].length };
  m = /^(20\d\d)\b(?![-./]\d)/.exec(text);
  if (m) return { day: new Date(Number(m[1]), 0, 1, 12), length: m[0].length };
  m = /^the\s+(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i.exec(text);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31) return { day: firstDay({ freq: "monthly", interval: 1, monthDays: [Number(m[1])] }, ref), length: m[0].length };
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?(?!\d)/.exec(text);
  if (m) {
    const at = (y: number) => new Date(y, Number(m![2]) - 1, Number(m![1]), 12);
    const d = at(m[3] ? Number(m[3]) : ref.getFullYear());
    if (d.getDate() !== Number(m[1])) return null;
    return { day: !m[3] && isoDay(d) < isoDay(ref) ? at(ref.getFullYear() + 1) : d, length: m[0].length };
  }
  const end = /^(?:the\s+)?end\s+of\s+/i.exec(text)?.[0].length ?? 0;
  const r = (opts.dayFirst ? chrono.en.GB : chrono.en.casual).parse(text.slice(end), ref, { forwardDate: true })[0];
  // "until 5pm" is an hour of the day, not the end of a repeat.
  if (!r || r.index !== 0 || !(r.start.isCertain("day") || r.start.isCertain("weekday") || r.start.isCertain("month"))) return null;
  const day = noon(r.start.date());
  return { day: end && !r.start.isCertain("day") ? noon(endOfMonth(day)) : day, length: end + r.text.length };
}

/** Parts of the day and the hour they mean (chrono's own choices, 6:00 for "morning", are too early for tasks). */
const PART_OF_DAY: [RegExp, number][] = [
  [/\btonight\b/i, 20],
  [/\b(?:evening)\b/i, 19],
  [/\b(?:afternoon)\b/i, 14],
  [/\b(?:morning)\b/i, 9],
];

const BARE_UNIT = /^\d+(?:\.\d+)?\s*(?:s|secs?|m|mins?|h|hrs?|d|w|mo|y|yrs?)$/i;

/** A day and month typed without a year that passed at most this many days ago means this year's (Rust `RECENT_PAST_DAYS`). */
export const RECENT_PAST_DAYS = 31;

/**
 * The year a day and month typed without one stands for (fv-ee#5): this year's date when it is today or later, or when
 * it passed at most `RECENT_PAST_DAYS` ago ("1/12" on 2 December is yesterday, overdue, not a year away); otherwise
 * next year's. `d` carries the day, month and time of day; any year. Mirrors Rust `nlp_dates::resolve_md`.
 */
export function settleYear(d: Date, ref: Date): Date {
  const at = (y: number) => new Date(y, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const thisYear = at(ref.getFullYear());
  // 29 February in a year without one rolls into March: look for the next year that has the day.
  if (thisYear.getMonth() !== d.getMonth()) {
    for (let y = ref.getFullYear() + 1; y <= ref.getFullYear() + 8; y++) if (at(y).getMonth() === d.getMonth()) return at(y);
    return d;
  }
  const day = new Date(thisYear.getFullYear(), thisYear.getMonth(), thisYear.getDate());
  const ago = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (ago <= RECENT_PAST_DAYS) return thisYear;
  const next = at(ref.getFullYear() + 1);
  return next.getMonth() === d.getMonth() ? next : thisYear;
}

/** Reads the date, repeat, length, tags and priority of a sentence, in English or with the region's own date words. */
export function parseNatural(input: string, ref: Date = new Date(), opts: NlpOptions = {}): NlpResult {
  const own = inEnglish(input, opts.locale);
  if (!own) return readEnglish(input, ref, opts);
  const r = readEnglish(own.text, ref, opts);
  const spans = r.spans.map((s) => ({ ...s, ...own.back(s.index, s.length) }));
  return { ...r, title: titleOf(input, spans), spans };
}

function readEnglish(input: string, ref: Date, opts: NlpOptions): NlpResult {
  const spans: NlpSpan[] = [];
  const tags: string[] = [];
  let priority: Priority | undefined;
  let recurrence: Recurrence | undefined;
  let durationMinutes: number | undefined;
  let start: Date | undefined;
  let end: Date | undefined;
  let hasTime = false;

  /** Consumes each match of `re` as a `kind` span, unless `fn` returns false (the text then stays in the title). */
  const take = (re: RegExp, kind: NlpSpan["kind"], fn: (m: RegExpExecArray) => boolean | void) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(input))) {
      if (fn(m) === false) continue;
      spans.push({ index: m.index, length: m[0].length, kind });
    }
  };

  take(/(^|\s)#([\p{L}\p{N}_-]+)/gu, "tag", (m) => void tags.push(m[2]));
  take(/(^|\s)!(high|med|medium|low)\b/gi, "priority", (m) => {
    const p = m[2].toLowerCase();
    priority = p === "medium" ? "med" : (p as Priority);
  });
  take(/\bfor (\d+(?:\.\d+)?)\s*(m|min|mins|minutes|h|hr|hrs|hours)\b/gi, "duration", (m) => {
    const n = parseFloat(m[1]);
    durationMinutes = Math.round(m[2].toLowerCase().startsWith("h") ? n * 60 : n);
  });
  // A bare length ("30 min", "1h", "2 hours"), but not "in 30 min" (a time) or "every 2 hours". A one-letter unit
  // counts only written onto the number ("45m"): "3 m cable" is three metres of cable, not a 3-minute task.
  if (durationMinutes === undefined) {
    take(/(?<!\b(?:in|every|for)\s+)(?<![\d.:])\b(\d+(?:\.\d+)?)(?:\s*(min|mins|minutes|hr|hrs|hours?)|(m|h))\b/gi, "duration", (m) => {
      if (durationMinutes !== undefined) return false;
      const n = parseFloat(m[1]);
      const unit = (m[2] ?? m[3]).toLowerCase();
      durationMinutes = Math.round(unit.startsWith("h") ? n * 60 : n);
    });
  }
  let partHour: number | undefined;
  const nth = (word: string, day: string): Recurrence => ({ freq: "monthly", interval: 1, byDay: [DAYS[day.toLowerCase()]], nth: ORDINAL[word.toLowerCase()] });
  take(NTH_WEEKDAY, "recurrence", (m) => {
    if (recurrence) return false;
    recurrence = nth(m[1] ?? m[3], m[2] ?? m[4]);
  });
  if (!recurrence)
    take(EVERY_DATE, "recurrence", (m) => {
      if (recurrence) return false;
      const days = (m[1] ?? m[4])?.match(/\d+/g)?.map(Number) ?? [m[2]?.toLowerCase() === "first" ? 1 : -1];
      if (days.some((d) => d === 0 || d > 31)) return false;
      // Every month has a last day; "every 31st" would pass over five of them.
      recurrence = { freq: "monthly", interval: 1, monthDays: [...new Set(days.map((d) => (d === 31 ? -1 : d)))] };
    });
  if (!recurrence)
    take(EVERY_NTH, "recurrence", (m) => {
      if (recurrence) return false;
      const n = ORDINAL[m[1].toLowerCase()];
      recurrence = n === 1 || n === -1 ? nth(m[1], m[2]) : { freq: "weekly", interval: n, byDay: [DAYS[m[2].toLowerCase()]] };
    });
  if (!recurrence)
    take(EVERY_NTH_UNIT, "recurrence", (m) => {
      if (recurrence) return false;
      recurrence = { freq: ({ day: "daily", week: "weekly", month: "monthly", year: "yearly" } as const)[m[2].toLowerCase() as "day"], interval: ORDINAL[m[1].toLowerCase()] };
    });
  if (!recurrence)
    take(EVERY, "recurrence", (m) => {
      if (recurrence) return false;
      const interval = m[2] ? 2 : m[1] ? Math.max(1, parseInt(m[1], 10)) : 1;
      if (m[3]) {
        const [freq, times] = ({ day: ["daily", 1], week: ["weekly", 1], fortnight: ["weekly", 2], month: ["monthly", 1], quarter: ["monthly", 3], year: ["yearly", 1] } as const)[m[3].toLowerCase() as "day"];
        recurrence = { freq, interval: interval * times };
      } else if (m[4]) recurrence = { freq: "weekly", interval, byDay: m[4].toLowerCase() === "weekday" ? WEEKDAYS : WEEKEND };
      else if (m[5]) {
        recurrence = { freq: "daily", interval };
        partHour = PART_HOUR[m[5].toLowerCase()];
      } else {
        const named = new Set((m[6].match(new RegExp(DAY_WORD, "gi")) ?? []).map((d) => DAYS[d.toLowerCase()]));
        recurrence = { freq: "weekly", interval, byDay: [...WEEKDAYS, ...WEEKEND].filter((d) => named.has(d)) };
      }
    });
  if (!recurrence) {
    // Read with the tokens already found blanked out: "Stretch daily #health" ends in "daily".
    const rest = maskSpans(input, spans);
    for (const m of rest.matchAll(ADVERB)) {
      recurrence = { ...ADVERB_RULE[m[1].toLowerCase()] };
      spans.push({ index: m.index, length: m[0].length, kind: "recurrence" });
      break;
    }
  }
  let ending: Ending | undefined;
  if (recurrence) {
    // How it counts and where it ends stand after it. What cannot be read stays in the title.
    const said = spans[spans.length - 1];
    const from = said.index + said.length;
    const find = (re: RegExp) => re.exec(maskSpans(input, spans).slice(from));
    const claim = (m: RegExpExecArray, length = m[0].length) => {
      const lead = /^\s*/.exec(m[0])![0].length;
      spans.push({ index: from + m.index + lead, length: length - lead, kind: "recurrence" });
    };
    let m = find(AFTER_DONE);
    if (m) {
      recurrence.afterDone = true;
      claim(m);
    }
    if ((m = find(UNTIL))) {
      const text = maskSpans(input, spans).slice(from + m.index + m[0].length);
      const hit = untilDay(text, ref, opts);
      if (hit && isoDay(hit.day) >= isoDay(ref)) {
        ending = { kind: "until", text: text.slice(0, hit.length) };
        claim(m, m[0].length + hit.length);
      }
    }
    if (!ending && (m = find(FOR_A_WHILE))) {
      ending = { kind: "for", n: COUNT_WORD[m[1].toLowerCase()] ?? Number(m[1]), unit: m[2].toLowerCase() };
      claim(m);
    }
    if (!ending && (m = find(TIMES)) && Number(m[1]) > 0) {
      ending = { kind: "times", n: Number(m[1]) };
      claim(m);
    }
  }
  take(/\beom\b/gi, "date", () => {
    start = endOfMonth(ref);
  });
  // Dotted day.month dates ("25.12.", "25.12.2026"): day first everywhere they are written. Not a numbered part
  // ("section 3.2.", "page 4.1.") and not an impossible date ("31.02."): those stay in the title.
  if (!start) {
    take(/(?<!\b(?:sections?|chapters?|ch|steps?|pages?|pp?|parts?|items?|versions?|ver|v|no|nr|numbers?|figures?|fig|tables?|clauses?|rules?|points?|paragraphs?|para|art|sec)\.?\s*)(?<![\d.§])(?:\b(?:due\s+)?(?:on|by|due|before|until|till)\s+)?(\d{1,2})\.(\d{1,2})\.(?:(\d{4}|\d{2})\b)?(?![\d])/gi, "date", (m) => {
      if (start) return false;
      const day = Number(m[1]);
      const month = Number(m[2]) - 1;
      const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : ref.getFullYear();
      const d = new Date(year, month, day, 12);
      if (d.getMonth() !== month || d.getDate() !== day) return false;
      start = m[3] ? d : settleYear(d, ref);
    });
  }

  // "Pay rent on the 1st": the next day of the month with that number (a month that has none is passed over).
  let monthDay: Date | undefined;
  if (!start) {
    for (const m of maskSpans(input, spans).matchAll(DAY_OF_MONTH)) {
      const n = Number(m[1]);
      if (n < 1 || n > 31) continue;
      for (let i = n >= ref.getDate() ? 0 : 1; !monthDay; i++) {
        const d = new Date(ref.getFullYear(), ref.getMonth() + i, n, 12);
        if (d.getDate() === n) monthDay = d;
      }
      start = monthDay;
      spans.push({ index: m.index, length: m[0].length, kind: "date" });
      break;
    }
  }

  if (!start || monthDay) {
    // Mask already-consumed spans so chrono doesn't re-read them.
    const masked = maskSpans(input, spans);
    const parser = opts.dayFirst ? chrono.en.GB : chrono.en.casual;
    const r = parser.parse(masked, ref, { forwardDate: true }).find((x) => isDate(masked, x) && (!monthDay || (x.start.isCertain("hour") && !x.start.isCertain("day"))));
    if (r) {
      start = r.start.date();
      hasTime = r.start.isCertain("hour");
      if (r.end) end = r.end.date();
      // A day and month without a year ("1/12", "Dec 1"): chrono's forward dates roll a day that just passed to next
      // year; it stays in this one (fv-ee#5).
      if (r.start.isCertain("day") && r.start.isCertain("month") && !r.start.isCertain("year")) {
        const settled = settleYear(start, ref);
        const shift = settled.getFullYear() - start.getFullYear();
        start = settled;
        if (end && shift) end = new Date(end.getFullYear() + shift, end.getMonth(), end.getDate(), end.getHours(), end.getMinutes());
      }
      const from = joinedFrom(masked, r, !!recurrence);
      spans.push({ index: from, length: r.index + r.text.length - from, kind: "date" });
      const part = PART_OF_DAY.find(([re]) => re.test(r.text));
      if (part && !hasTime) {
        start = new Date(start.getFullYear(), start.getMonth(), start.getDate(), part[1], 0);
        hasTime = true;
      } else if (hasTime && !r.start.isCertain("meridiem") && start.getHours() >= 1 && start.getHours() <= 7 && start.getMinutes() % 5 === 0) {
        // "at 5" means 5 pm: nobody schedules a task for 5 am without saying so.
        const pm = new Date(start);
        pm.setHours(start.getHours() + 12);
        // "Friday at 3" names its day as well as "tomorrow at 3" does; only a bare "at 3" can still be today.
        if (!r.start.isCertain("day") && !r.start.isCertain("weekday")) {
          const sameDay = new Date(pm);
          sameDay.setDate(sameDay.getDate() - 1);
          start = sameDay > ref ? sameDay : pm;
        } else start = pm;
      }
      // Only a time was typed: it belongs to the day of the month, or to the first day of the repeat ("every mon and
      // wed at 6pm" starts on a Monday or a Wednesday, whatever today is).
      const onlyTime = hasTime && !r.start.isCertain("day") && !r.start.isCertain("weekday");
      if (monthDay || (onlyTime && recurrence && namesDays(recurrence) && !/\b(?:today|tonight|tomorrow|in|after)\b/i.test(r.text))) {
        const time = start;
        const long = end && end > start ? end.getTime() - start.getTime() : 0;
        const put = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), time.getHours(), time.getMinutes());
        const day = monthDay ?? firstDay(recurrence!, ref);
        start = put(day);
        if (!monthDay && start < ref) start = put(firstDay(recurrence!, addDay(ref, 1)));
        end = long ? new Date(start.getTime() + long) : undefined;
      }
    }
  }
  // A repeat has a first day: "every monday" the next Monday (today when it is one), "every weekday" the next weekday,
  // "every morning" the next morning, and "every month" today.
  if (!start && recurrence) {
    const first = firstDay(recurrence, ref);
    if (partHour !== undefined) {
      first.setHours(partHour);
      if (first < ref) first.setDate(first.getDate() + 1);
      hasTime = true;
    }
    start = first;
  }
  if (start && recurrence) {
    // On a day it names ("every friday from jan 4"), and never one that has passed ("every year on 10 dec").
    let first = firstDay(recurrence, start);
    for (let i = 0; i < 800 && isoDay(first) < isoDay(ref); i++) first = nextDay(recurrence, start, first);
    if (isoDay(first) !== isoDay(start)) {
      const shift = first.getTime() - noon(start).getTime();
      start = new Date(first.getFullYear(), first.getMonth(), first.getDate(), start.getHours(), start.getMinutes());
      if (end) end = new Date(end.getTime() + shift);
    }
    const until = ending ? lastDay(ending, recurrence, start, opts) : null;
    if (until) recurrence.until = until;
  }
  if (start && durationMinutes && !end) end = new Date(start.getTime() + durationMinutes * 60_000);

  spans.sort((a, b) => a.index - b.index);
  return { title: titleOf(input, spans), start, end, hasTime, recurrence, durationMinutes, tags, priority, spans };
}

const titleOf = (input: string, spans: NlpSpan[]) => maskSpans(input, spans).replace(/\s+/g, " ").trim();
function maskSpans(s: string, spans: NlpSpan[]): string {
  let out = s;
  for (const sp of [...spans].sort((a, b) => b.index - a.index)) {
    out = out.slice(0, sp.index) + " ".repeat(sp.length) + out.slice(sp.index + sp.length);
  }
  return out;
}

const LONG_DAY: Record<ByDay[number], string> = { MO: "Monday", TU: "Tuesday", WE: "Wednesday", TH: "Thursday", FR: "Friday", SA: "Saturday", SU: "Sunday" };

const NTH_WORD: Record<number, string> = { 1: "First", 2: "Second", 3: "Third", 4: "Fourth", [-1]: "Last" };
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

function describeDays(r: Recurrence): string {
  const days = r.byDay ?? [];
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[r.freq];
  const base = r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  if (r.nth !== undefined && days.length) return `${NTH_WORD[r.nth]} ${LONG_DAY[days[0]]} of every ${r.interval === 1 ? "month" : `${r.interval} months`}`;
  if (r.monthDays?.length) {
    const names = r.monthDays.map((n) => (n < 0 ? "last day" : ordinal(n)));
    return `${base} on the ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]}`;
  }
  if (r.interval === 1 && days.join() === WEEKDAYS.join()) return "Every weekday";
  if (r.interval === 1 && days.join() === WEEKEND.join()) return "Every weekend";
  if (r.interval === 1 && days.length === 1) return `Every ${LONG_DAY[days[0]]}`;
  const names = days.map((d) => LONG_DAY[d].slice(0, 3)).join(", ");
  if (r.interval === 1 && names) return `Every ${names}`;
  return names ? `${base} on ${names}` : base;
}

/** The last day as the region writes it, with its year only when it is not within the next eleven months. */
function describeUntil(iso: string, now: Date): string {
  const [y, m, d] = iso.split("-").map(Number);
  const day = new Date(y, m - 1, d, 12);
  const far = day.getTime() - now.getTime() > 335 * 86_400_000;
  return dayText(day, { month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}) });
}

/** Human label for a recurrence ("Every weekday", "Every Mon, Wed", "Every 2 days until Mar 1", "Last Friday of every month"). */
export function describeRecurrence(r: Recurrence, now: Date = new Date()): string {
  return `${describeDays(r)}${r.afterDone ? " after it’s done" : ""}${r.until ? ` until ${describeUntil(r.until, now)}` : ""}`;
}

/** An RFC 5545 rule for a parsed repeat ("every friday" is `FREQ=WEEKLY;BYDAY=FR`). `UNTIL` is a day on the person's calendar. */
export function toRrule(r: Recurrence): string {
  const parts = [`FREQ=${r.freq.toUpperCase()}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.byDay?.length) parts.push(`BYDAY=${r.byDay.map((d) => `${r.nth ?? ""}${d}`).join(",")}`);
  if (r.monthDays?.length) parts.push(`BYMONTHDAY=${r.monthDays.join(",")}`);
  if (r.until) parts.push(`UNTIL=${r.until.replaceAll("-", "")}`);
  return parts.join(";");
}

/** Whether the rule counts from its schedule or from the day it is ticked. */
export const repeatMode = (r: Recurrence): "schedule" | "completion" => (r.afterDone ? "completion" : "schedule");
