/**
 * How a fill goes on: numbers, dates (by days or whole months), day and month names, text ending in a number and
 * quarters. A port of `emp-sheets` `workbook/fill.rs`; `at` counts cells from the first source cell (negative before
 * it), rows a filter hides not counted.
 */
import { parseLiteral } from './calc';
import { isDateFormat } from './numfmt';
import { bareFormat } from './percent';
import { isFormula } from './refs';
import { dateToSerial, numToText, serialToDate } from './values';

const NAMES = [
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
  ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
];

/** The input of the cell `at` cells from the first source cell; null repeats the source. */
export type SeriesAt = (at: number) => string | null;

const mod = (n: number, m: number) => ((n % m) + m) % m;
const monthLen = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Dates on the same day of the month a whole number of months apart (Jan 1, Feb 1; Jan 31, Feb 28; 2026, 2027). */
function months(vals: number[], single: number): SeriesAt | null {
  const time = vals[0] % 1;
  if ((vals.length < 2 && !single) || vals.some((v) => Math.abs((v % 1) - time) > 1e-9)) return null;
  const ymd = vals.map(serialToDate);
  const index = (d: { y: number; m: number }) => d.y * 12 + d.m - 1;
  const step = ymd[1] ? index(ymd[1]) - index(ymd[0]) : single;
  if (!step || ymd.some((d, i) => i > 0 && index(d) - index(ymd[i - 1]) !== step)) return null;
  // Month ends stay month ends; the 30th is cut short in February only.
  const day = ymd.every((d) => d.d === monthLen(d.y, d.m)) ? 31 : Math.max(...ymd.map((d) => d.d));
  if (!ymd.every((d) => d.d === Math.min(day, monthLen(d.y, d.m)))) return null;
  return (at) => {
    const i = index(ymd[0]) + step * at;
    const y = Math.floor(i / 12);
    const m = mod(i, 12) + 1;
    return numToText(dateToSerial(y, m, Math.min(day, monthLen(y, m))) + time);
  };
}

const nameAt = (s: string): [number, number] | null => {
  const t = s.trim().toLowerCase();
  for (let l = 0; l < NAMES.length; l++) {
    const i = NAMES[l].indexOf(t);
    if (i >= 0) return [l, i];
  }
  return null;
};

/** Months from one date to the next when a single one is filled: a cell that shows `Jan 2026` goes on with Feb, one that
 *  shows `2026` with 2027, any other date (0) with the next day; null: no dates (Rust `Dates`). */
export function monthsApart(code: string | undefined): number | null {
  if (!code || !isDateFormat(code)) return null;
  const c = bareFormat(code).toLowerCase();
  return /[dhs]/.test(c) ? 0 : c.includes('m') ? 1 : c.includes('y') ? 12 : 0;
}

/** What one line of source inputs makes (null: repeat them). `dates`: `monthsApart` of their format. */
export function seriesOf(inputs: string[], dates: number | null): SeriesAt | null {
  if (!inputs.length || inputs.some((s) => s === '' || isFormula(s))) return null;
  const vals = inputs.map(parseLiteral);
  if (vals.every((v): v is number => typeof v === 'number')) {
    const byMonth = dates === null ? null : months(vals, dates);
    if (byMonth) return byMonth;
    const step = vals.length === 1 ? 1 : (vals[vals.length - 1] - vals[0]) / (vals.length - 1);
    return (at) => numToText(Number((vals[0] + step * at).toPrecision(15)));
  }
  if (!vals.every((v): v is string => typeof v === 'string')) return null;
  const names = vals.map(nameAt);
  const first = names[0];
  if (first && names.every((x) => x?.[0] === first[0])) {
    const list = NAMES[first[0]];
    const step = names[1] ? mod(names[1][1] - first[1], list.length) : 1;
    if (step && names.every((x, i) => i === 0 || mod(x![1] - names[i - 1]![1], list.length) === step)) {
      const t = vals[0].trim();
      const write = t === t.toUpperCase() ? (n: string) => n.toUpperCase() : t[0] === t[0].toUpperCase() ? (n: string) => n[0].toUpperCase() + n.slice(1) : (n: string) => n;
      return (at) => write(list[mod(first[1] + step * at, list.length)]);
    }
  }
  const nums = vals.map((s) => /^(.*?)(\d{1,15})$/s.exec(s));
  const n0 = nums[0];
  if (n0 && nums.every((m) => m && m[1] === n0[1])) {
    const ns = nums.map((m) => Number(m![2]));
    const step = ns.length > 1 ? ns[1] - ns[0] : 1;
    if (ns.every((n, i) => i === 0 || n - ns[i - 1] === step)) {
      const quarters = (n0[1] === 'Q' || n0[1] === 'Quarter ') && ns.every((n) => n >= 1 && n <= 4);
      const width = n0[2].startsWith('0') ? n0[2].length : 0;
      return (at) => {
        const n = ns[0] + step * at;
        if (quarters) return `${n0[1]}${mod(n - 1, 4) + 1}`;
        return n < 0 ? null : `${n0[1]}${String(n).padStart(width, '0')}`;
      };
    }
  }
  return null;
}
