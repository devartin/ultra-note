/**
 * Natural-language date parsing for capture and live chips (§15.8; Rust `nlp_dates::parse` mirrors it).
 * Supports "today", "tomorrow", "next fri", "in 3 weeks", "Dec 3 3pm", "eom", "every weekday", "every 2 weeks",
 * "for 45m", plus tokens `#tag` and `!high|!med|!low`. 1.0 (EE-23): "every monday" also gives the first date;
 * day/month order follows the region (`dayFirst`: "1/12" is 1 December); dotted dates ("25.12.", "25.12.2026");
 * parts of the day ("tonight" 20:00, "tomorrow morning" 9:00); a bare "at 5" means 5 pm; and a bare length
 * ("30 min", "1h", "2 hours") is a duration. Ordinary words stay words: a one-letter unit counts only written onto
 * its number ("45m", not "3 m cable"), a dotted number after "section", "page", "step"… is not a date ("section
 * 3.2."), and an impossible date ("31.02.") stays in the title.
 */
import * as chrono from "chrono-node";
import { endOfMonth } from "date-fns";

export type Priority = "high" | "med" | "low";
export interface Recurrence {
  freq: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  byDay?: ("MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU")[];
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
}

const JS_DAY: Record<NonNullable<Recurrence["byDay"]>[number], number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** The first day on or after `ref` that is one of `days` (noon, local). */
function firstOn(days: NonNullable<Recurrence["byDay"]>, ref: Date): Date {
  const want = new Set(days.map((d) => JS_DAY[d]));
  const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), 12);
  for (let i = 0; i < 7 && !want.has(d.getDay()); i++) d.setDate(d.getDate() + 1);
  return d;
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

export function parseNatural(input: string, ref: Date = new Date(), opts: NlpOptions = {}): NlpResult {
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
  take(/\bevery\s+(?:(\d+)\s+)?(day|days|week|weeks|month|months|year|years|weekday|weekdays|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi, "recurrence", (m) => {
    const interval = m[1] ? Math.max(1, parseInt(m[1], 10)) : 1;
    const unit = m[2].toLowerCase();
    if (unit.startsWith("weekday")) recurrence = { freq: "weekly", interval: 1, byDay: ["MO", "TU", "WE", "TH", "FR"] };
    else if (unit.startsWith("day")) recurrence = { freq: "daily", interval };
    else if (unit.startsWith("week")) recurrence = { freq: "weekly", interval };
    else if (unit.startsWith("month")) recurrence = { freq: "monthly", interval };
    else if (unit.startsWith("year")) recurrence = { freq: "yearly", interval };
    else if (DAYS[unit]) recurrence = { freq: "weekly", interval, byDay: [DAYS[unit]] };
  });
  take(/\beom\b/gi, "date", () => {
    start = endOfMonth(ref);
  });
  // Dotted day.month dates ("25.12.", "25.12.2026"): day first everywhere they are written. Not a numbered part
  // ("section 3.2.", "page 4.1.") and not an impossible date ("31.02."): those stay in the title.
  if (!start) {
    take(/(?<!\b(?:sections?|chapters?|ch|steps?|pages?|pp?|parts?|items?|versions?|ver|v|no|nr|numbers?|figures?|fig|tables?|clauses?|rules?|points?|paragraphs?|para|art|sec)\.?\s*)(?<![\d.§])(\d{1,2})\.(\d{1,2})\.(?:(\d{4}|\d{2})\b)?(?![\d])/gi, "date", (m) => {
      if (start) return false;
      const day = Number(m[1]);
      const month = Number(m[2]) - 1;
      const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : ref.getFullYear();
      const d = new Date(year, month, day, 12);
      if (d.getMonth() !== month || d.getDate() !== day) return false;
      start = m[3] ? d : settleYear(d, ref);
    });
  }

  if (!start) {
    // Mask already-consumed spans so chrono doesn't re-read them.
    const masked = maskSpans(input, spans);
    const parser = opts.dayFirst ? chrono.en.GB : chrono;
    // A bare number with a unit letter ("3 m cable", "2 h") is not "3 minutes from now": only "in 3 m" is.
    const results = parser.parse(masked, ref, { forwardDate: true }).filter((x) => !BARE_UNIT.test(x.text.trim()));
    const r = results[0];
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
      spans.push({ index: r.index, length: r.text.length, kind: "date" });
      const part = PART_OF_DAY.find(([re]) => re.test(r.text));
      if (part && !hasTime) {
        start = new Date(start.getFullYear(), start.getMonth(), start.getDate(), part[1], 0);
        hasTime = true;
      } else if (hasTime && !r.start.isCertain("meridiem") && start.getHours() >= 1 && start.getHours() <= 7 && start.getMinutes() % 5 === 0) {
        // "at 5" means 5 pm: nobody schedules a task for 5 am without saying so.
        const pm = new Date(start);
        pm.setHours(start.getHours() + 12);
        if (!r.start.isCertain("day")) {
          const sameDay = new Date(pm);
          sameDay.setDate(sameDay.getDate() - 1);
          start = sameDay > ref ? sameDay : pm;
        } else start = pm;
      }
    }
  }
  // "every monday" starts on the next Monday (today when it is one); "every weekday" on the next weekday.
  if (!start && recurrence?.byDay?.length) start = firstOn(recurrence.byDay, ref);
  if (start && durationMinutes && !end) end = new Date(start.getTime() + durationMinutes * 60_000);

  const title = maskSpans(input, spans).replace(/\s+/g, " ").trim();
  spans.sort((a, b) => a.index - b.index);
  return { title, start, end, hasTime, recurrence, durationMinutes, tags, priority, spans };
}

function maskSpans(s: string, spans: NlpSpan[]): string {
  let out = s;
  for (const sp of [...spans].sort((a, b) => b.index - a.index)) {
    out = out.slice(0, sp.index) + " ".repeat(sp.length) + out.slice(sp.index + sp.length);
  }
  return out;
}

/** Human label for a recurrence ("Every weekday", "Every 2 weeks on Mon"). */
export function describeRecurrence(r: Recurrence): string {
  if (r.byDay && r.byDay.join() === "MO,TU,WE,TH,FR") return "Every weekday";
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[r.freq];
  const base = r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  if (r.byDay?.length) {
    const names = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };
    return `${base} on ${r.byDay.map((d) => names[d]).join(", ")}`;
  }
  return base;
}
