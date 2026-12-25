/**
 * US market days, as `emp-integrations/src/market/session.rs` has them: the exchanges' own holidays (closed on Good Friday,
 * open on Columbus and Veterans Day) and the half days that end at 13:00. The preview's Thanksgiving read "Market open".
 */
const DAY = 86_400_000;
const at = (y: number, m: number, d: number): number => Date.UTC(y, m - 1, d);
const weekday = (t: number): number => new Date(t).getUTCDay();

/** The `n`th weekday (0 = Sunday) of a month. */
function nth(y: number, m: number, wd: number, n: number): number {
  const first = at(y, m, 1);
  return first + (((wd - weekday(first) + 7) % 7) + (n - 1) * 7) * DAY;
}

/** Easter Sunday (Gregorian; Meeus/Jones/Butcher). */
function easter(y: number): number {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const x = h + l - 7 * m + 114;
  return at(y, Math.floor(x / 31), (x % 31) + 1);
}

/** Friday when it falls on a Saturday, Monday when on a Sunday. */
function observed(y: number, m: number, d: number): number {
  const t = at(y, m, d);
  return weekday(t) === 6 ? t - DAY : weekday(t) === 0 ? t + DAY : t;
}

/** Whether US stock markets are closed all day; `day` is midnight UTC of the calendar day. */
export function marketHoliday(day: number): boolean {
  if (weekday(day) === 0 || weekday(day) === 6) return true;
  const y = new Date(day).getUTCFullYear();
  const lastMay = nth(y, 5, 1, 5);
  const days = [nth(y, 1, 1, 3), nth(y, 2, 1, 3), easter(y) - 2 * DAY, new Date(lastMay).getUTCMonth() === 4 ? lastMay : lastMay - 7 * DAY, observed(y, 7, 4), nth(y, 9, 1, 1), nth(y, 11, 4, 4), observed(y, 12, 25)];
  if (y >= 2022) days.push(observed(y, 6, 19));
  // New Year's Day on a Saturday is not made up for.
  const newYear = observed(y, 1, 1);
  if (new Date(newYear).getUTCFullYear() === y) days.push(newYear);
  return days.includes(day);
}

/** Minutes after midnight in New York when the session ends: 16:00, or 13:00 on half days. */
export function marketClose(day: number): number {
  const d = new Date(day);
  const [y, m, n] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  const half = !marketHoliday(day) && ((m === 12 && n === 24) || (m === 7 && n === 3 && [1, 2, 3, 4, 5].includes(weekday(day + DAY))) || day === nth(y, 11, 4, 4) + DAY);
  return half ? 780 : 960;
}
