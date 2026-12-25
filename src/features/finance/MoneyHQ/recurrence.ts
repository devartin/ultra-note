/** Client-side expansion of the RRULE subset Money HQ writes (FREQ, INTERVAL, BYDAY, BYMONTHDAY) — display only. */

const BYDAY: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
}
function diff(a: string, b: string): number {
  return Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000);
}

/** Days of the month as numbers, 31 standing for the last one (`-1`), earliest first. */
const daysOf = (v: string | undefined): number[] =>
  [...new Set((v ?? "").split(",").map(Number).filter((d) => d === -1 || (d >= 1 && d <= 31)).map((d) => (d === -1 ? 31 : d)))].sort((a, b) => a - b);

export function parseRule(rrule: string): { freq: string; interval: number; byday?: number; bymonthday?: number; monthDays: number[] } {
  const parts = Object.fromEntries(
    rrule
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((p) => p.split("="))
      .filter((p) => p.length === 2)
      .map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]),
  );
  return { freq: parts.FREQ ?? "MONTHLY", interval: Math.max(1, Number(parts.INTERVAL) || 1), byday: parts.BYDAY ? BYDAY[parts.BYDAY.split(",")[0]] : undefined, bymonthday: daysOf(parts.BYMONTHDAY)[0], monthDays: daysOf(parts.BYMONTHDAY) };
}

export function occurrences(rrule: string, dtstart: string, from: string, to: string, cap = 400): string[] {
  const r = parseRule(rrule);
  const out: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dtstart)) return out;
  if (r.freq === "WEEKLY" || r.freq === "DAILY") {
    const step = r.freq === "DAILY" ? r.interval : 7 * r.interval;
    let d = dtstart;
    if (r.freq === "WEEKLY" && r.byday !== undefined) while (new Date(`${d}T12:00:00`).getDay() !== r.byday) d = addDays(d, 1);
    if (d < from) d = addDays(d, Math.floor(diff(d, from) / step) * step);
    for (; d <= to && out.length < cap; d = addDays(d, step)) if (d >= from) out.push(d);
    return out;
  }
  const months = r.freq === "YEARLY" ? 12 * r.interval : r.interval;
  const dom = r.bymonthday ?? Number(dtstart.slice(8, 10));
  const start = new Date(`${dtstart.slice(0, 7)}-01T12:00:00`);
  for (let k = 0; k < 2400 && out.length < cap; k += months) {
    const d = new Date(start.getFullYear(), start.getMonth() + k, 1, 12);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    if (iso(d) > to) break;
    for (const day of new Set((r.monthDays.length > 1 ? r.monthDays : [dom]).map((x) => Math.min(x, last)))) {
      d.setDate(day);
      const s = iso(d);
      if (s <= to && s >= from && s >= dtstart && out.length < cap) out.push(s);
    }
  }
  return out;
}

export function nextDue(rrule: string, dtstart: string, after: string): string | null {
  return occurrences(rrule, dtstart, after, addDays(after, 800), 1)[0] ?? null;
}

/** Monthly-equivalent multiplier for a schedule. */
export function perMonth(rrule: string): number {
  const r = parseRule(rrule);
  switch (r.freq) {
    case "DAILY":
      return 30.44 / r.interval;
    case "WEEKLY":
      return 4.345 / r.interval;
    case "YEARLY":
      return 1 / (12 * r.interval);
    default:
      return Math.max(1, r.monthDays.length) / r.interval;
  }
}

/** "The 15th", "the last day". */
export const monthDayName = (d: number): string => {
  if (d >= 31) return "the last day";
  const end = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
  return `the ${d}${end}`;
};
/** Whether a rule falls on two days of every month. */
const twice = (r: ReturnType<typeof parseRule>): boolean => r.freq === "MONTHLY" && r.interval === 1 && r.monthDays.length === 2;

export function cadenceLabel(rrule: string): string {
  const r = parseRule(rrule);
  if (r.freq === "WEEKLY") return r.interval === 2 ? "Every 2 weeks" : r.interval === 1 ? "Weekly" : `Every ${r.interval} weeks`;
  if (twice(r)) return "Twice a month";
  if (r.freq === "MONTHLY") return r.interval === 3 ? "Quarterly" : r.interval === 1 ? "Monthly" : `Every ${r.interval} months`;
  if (r.freq === "YEARLY") return "Yearly";
  return r.interval === 1 ? "Daily" : `Every ${r.interval} days`;
}

/** The unit an amount on this schedule is paid in, for "$139.00/yr". */
export function cadenceUnit(rrule: string): string {
  const { freq, interval } = parseRule(rrule);
  if (twice(parseRule(rrule))) return "half month";
  const unit = freq === "DAILY" ? "day" : freq === "WEEKLY" ? "wk" : freq === "YEARLY" ? "yr" : interval === 3 ? "qtr" : "mo";
  return interval === 1 || unit === "qtr" ? unit : `${interval} ${unit}`;
}

/** The same in words, after an amount: "$17.99 a month", "$139.00 a year", "$10.00 every 2 weeks". */
export function cadenceWords(rrule: string): string {
  const { freq, interval } = parseRule(rrule);
  if (twice(parseRule(rrule))) return "twice a month";
  const unit = freq === "DAILY" ? "day" : freq === "WEEKLY" ? "week" : freq === "YEARLY" ? "year" : "month";
  return interval === 1 ? `a ${unit}` : `every ${interval} ${unit}s`;
}

/** What `amount` on this schedule comes to in a year. A month is a twelfth of it, whatever the schedule. */
export const perYear = (amount: number, rrule: string): number => amount * perMonth(rrule) * 12;

/** The cadence the Add and Edit dialogs offer that this rule is, or null for one they cannot show (every 6 months). */
export function cadenceOf(rrule: string): "weekly" | "biweekly" | "semimonthly" | "monthly" | "quarterly" | "yearly" | null {
  const { freq, interval, monthDays } = parseRule(rrule);
  if (twice(parseRule(rrule))) return "semimonthly";
  if (monthDays.length > 1) return null;
  if (freq === "WEEKLY") return interval === 1 ? "weekly" : interval === 2 ? "biweekly" : null;
  if (freq === "MONTHLY") return interval === 1 ? "monthly" : interval === 3 ? "quarterly" : null;
  return freq === "YEARLY" && interval === 1 ? "yearly" : null;
}
