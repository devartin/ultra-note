/**
 * Table imports (CSV, TSV, Excel into a database) and text pasted into a table (clipboard.ts), read the way the desktop
 * app reads them so the mock infers the same column types, makes the same columns and options, stores the same values and counts the same "couldn’t be
 * converted" warnings.
 *
 * Ports of crates/emp-store:
 * - import/table.rs `infer_type` (1,000 sampled rows) and `specs_for` (column names, options) for new databases;
 * - query/cells.rs `from_text_order` followed by `validate`, as `import_rows` applies them to every cell: blank text,
 *   read-only properties and secrets are skipped silently; text the property can't hold is left empty and counted;
 * - repo/databases.rs `convert_value` (fix round 5) for "Change type": values go through `cells::display` and the same
 *   `from_text_order`, so a text column becomes dates, money or check boxes exactly as an import would read it.
 *
 * Rust semantics kept on purpose: `str::trim` (Unicode White_Space, which leaves U+FEFF and strips U+0085), ASCII-only
 * case folding for option names, check boxes and tickers, UTF-8 byte limits (link 4,096, email 320, phone 64,
 * ticker 32), code-point limits (text 200,000), and chrono's date grammar (`NaiveDate::parse_from_str`,
 * `DateTime::parse_from_rfc3339` / `to_rfc3339`). crates/emp-store/tests/fixtures/import_parity.json holds the cases
 * with the outputs Rust gives; src/backend/mock/importParity.test.ts checks this file against them.
 */
import type { BlockColor, CellValue, DateValue, Id, PropType, Property } from '@/backend/types';
import { amountMoney, amountNumber, markCurrency, parseNumberText, readAmount, readStrict, type CurrencyMark } from './moneyText';
import { isReadOnlyType, optionsOf, plainText, rt } from './values';

export type ImportCell = { value: CellValue } | 'skip' | 'bad';

/** Rust `SAMPLE_ROWS`, `MAX_COLUMNS`, `MAX_SELECT_DISTINCT`, `MAX_TEXT_CHARS`, `MONEY_MAX_SCALE`. */
export const SAMPLE_ROWS = 1_000;
export const MAX_COLUMNS = 200;
const MAX_SELECT_DISTINCT = 50;
const MAX_TEXT_CHARS = 200_000;
const MONEY_MAX_SCALE = 8;
/** Rust `OPTION_PALETTE` (repo/databases.rs). */
export const OPTION_PALETTE: BlockColor[] = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];

// ───────────────────────────────────────────────────────────────────────────── Rust string semantics

/** `char::is_whitespace` (Unicode White_Space); all of them are single UTF-16 units. */
function isWs(c: number): boolean {
  return (
    (c >= 0x09 && c <= 0x0d) ||
    c === 0x20 ||
    c === 0x85 ||
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000
  );
}

/** `str::trim_start`. */
export function rustTrimStart(s: string): string {
  let i = 0;
  while (i < s.length && isWs(s.charCodeAt(i))) i++;
  return i ? s.slice(i) : s;
}

/** `str::trim`. */
export function rustTrim(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && isWs(s.charCodeAt(a))) a++;
  while (b > a && isWs(s.charCodeAt(b - 1))) b--;
  return a === 0 && b === s.length ? s : s.slice(a, b);
}

/** `to_ascii_lowercase` / `to_ascii_uppercase` / `eq_ignore_ascii_case`: only A-Z and a-z change. */
export const asciiLower = (s: string) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());
const asciiUpper = (s: string) => s.replace(/[a-z]+/g, (m) => m.toUpperCase());
export const eqIgnoreAsciiCase = (a: string, b: string) => a.length === b.length && asciiLower(a) === asciiLower(b);

/** `str::len`: UTF-8 bytes. */
function utf8Len(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/** `chars().count()`. */
function charCount(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/** import/mod.rs `clean_title`: control characters dropped, trimmed, at most 1,024 characters, "Untitled" when empty. */
export function cleanTitle(s: string): string {
  // eslint-disable-next-line no-control-regex
  const t = [...rustTrim(s.replace(/[\u0000-\u001f\u007f-\u009f]/g, ''))].slice(0, 1024).join('');
  return t || 'Untitled';
}

/** `f64::clamp` (keeps -0, unlike Math.max/min). */
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
/** `f64::round`: half away from zero. */
const roundHalfAway = (n: number) => (n < 0 ? -Math.round(-n) : Math.round(n));

// ───────────────────────────────────────────────────────────────────────────── cells.rs parsers

/** `split_list`: comma-separated, trimmed, empties dropped. */
export const splitList = (s: string) => s.split(',').map(rustTrim).filter(Boolean);

/** `parse_bool`: yes/no words (ASCII case); anything else isn't a checkbox value. */
export function parseBoolText(s: string): boolean | null {
  const t = asciiLower(rustTrim(s));
  if (['yes', 'true', '1', 'y', 'x', 'checked', '✓', '✔'].includes(t)) return true;
  if (['no', 'false', '0', 'n', '', 'unchecked'].includes(t)) return false;
  return null;
}

/** `parse_number` / `parse_number_mark` (moneyText.ts holds the port of Rust's amount.rs). */
export { parseNumberText };

/**
 * `check_money` on the digits, dots and minus signs of the text (rust_decimal's grammar for those characters): a
 * leading minus, at least one digit, one point; at most 8 places; below 10^15; printed with the scale it was written
 * with, leading zeros dropped and no sign on zero.
 */
export function checkMoney(s: string): string | null {
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || !(m[2] || m[3])) return null;
  const frac = m[3] ?? '';
  if (frac.length > MONEY_MAX_SCALE) return null;
  const int = m[2].replace(/^0+(?=\d)/, '') || '0';
  if (int.length > 15) return null;
  const zero = /^0*$/.test(int + frac);
  return `${m[1] && !zero ? '-' : ''}${int}${frac ? `.${frac}` : ''}`;
}

/** `url_allowed`. */
export const urlAllowed = (s: string) => /^(https?:\/\/|mailto:)/.test(asciiLower(rustTrim(s)));

// ───────────────────────────────────────────────────────────────────────────── chrono, as cells.rs uses it

type Fmt = ({ k: 'num'; f: 'Y' | 'm' | 'd' | 'H' | 'I' | 'M' | 'S' } | { k: 'month'; long: boolean } | { k: 'ampm' } | { k: 'lit'; s: string } | { k: 'sp' })[];

/** `StrftimeItems`: specifiers, runs of whitespace (match zero or more), literal runs (match exactly). */
function compile(fmt: string): Fmt {
  const out: Fmt = [];
  let i = 0;
  while (i < fmt.length) {
    if (fmt[i] === '%') {
      const f = fmt[i + 1];
      i += 2;
      if (f === 'B' || f === 'b') out.push({ k: 'month', long: f === 'B' });
      else if (f === 'p') out.push({ k: 'ampm' });
      else out.push({ k: 'num', f: f as 'Y' });
      continue;
    }
    let j = i;
    if (isWs(fmt.charCodeAt(i))) {
      while (j < fmt.length && isWs(fmt.charCodeAt(j))) j++;
      out.push({ k: 'sp' });
    } else {
      while (j < fmt.length && fmt[j] !== '%' && !isWs(fmt.charCodeAt(j))) j++;
      out.push({ k: 'lit', s: fmt.slice(i, j) });
    }
    i = j;
  }
  return out;
}

const fmtCache = new Map<string, Fmt>();
const fmtOf = (f: string) => fmtCache.get(f) ?? (fmtCache.set(f, compile(f)), fmtCache.get(f)!);

interface Parsed {
  year?: number;
  month?: number;
  day?: number;
  hourDiv12?: number;
  hourMod12?: number;
  minute?: number;
  second?: number;
}

/** `scan::number`: ASCII digits, at least `min`, at most `max`; past i64 is out of range. */
function scanNumber(s: string, min: number, max: number): [string, number] | null {
  let i = 0;
  let n = 0n;
  while (i < s.length && i < max && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57) {
    n = n * 10n + BigInt(s.charCodeAt(i) - 48);
    if (n > 9_223_372_036_854_775_807n) return null;
    i++;
  }
  return i < min ? null : [s.slice(i), Number(n)];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LONG_SUFFIX = ['uary', 'ruary', 'ch', 'il', '', 'e', 'y', 'ust', 'tember', 'ober', 'ember', 'ember'];

/** `set_*` with chrono's ranges; a field set twice must agree. */
function set(p: Parsed, key: keyof Parsed, v: number): boolean {
  if (p[key] !== undefined && p[key] !== v) return false;
  p[key] = v;
  return true;
}

/** `format::parse`: every item must match and nothing may be left over. */
function parseWith(s: string, fmt: string): Parsed | null {
  const p: Parsed = {};
  for (const it of fmtOf(fmt)) {
    if (it.k === 'lit') {
      if (!s.startsWith(it.s)) return null;
      s = s.slice(it.s.length);
    } else if (it.k === 'sp') {
      s = rustTrimStart(s);
    } else if (it.k === 'month') {
      const m = MONTHS.indexOf(asciiLower(s.slice(0, 3)));
      if (s.length < 3 || m < 0 || !/^[A-Za-z]{3}/.test(s)) return null;
      s = s.slice(3);
      const suffix = LONG_SUFFIX[m];
      if (it.long && suffix && asciiLower(s.slice(0, suffix.length)) === suffix) s = s.slice(suffix.length);
      if (!set(p, 'month', m + 1)) return null;
    } else if (it.k === 'ampm') {
      const a = asciiLower(s.slice(0, 2));
      if (a !== 'am' && a !== 'pm') return null;
      if (!set(p, 'hourDiv12', a === 'pm' ? 1 : 0)) return null;
      s = s.slice(2);
    } else {
      s = rustTrimStart(s);
      let v: number;
      if (it.f === 'Y' && (s[0] === '-' || s[0] === '+')) {
        const r = scanNumber(s.slice(1), 1, Infinity);
        if (!r) return null;
        [s, v] = [r[0], s[0] === '-' ? -r[1] : r[1]];
      } else {
        const r = scanNumber(s, 1, it.f === 'Y' ? 4 : 2);
        if (!r) return null;
        [s, v] = r;
      }
      const ok =
        it.f === 'Y'
          ? v >= -2_147_483_648 && v <= 2_147_483_647 && set(p, 'year', v)
          : it.f === 'm'
            ? v >= 1 && v <= 12 && set(p, 'month', v)
            : it.f === 'd'
              ? v >= 1 && v <= 31 && set(p, 'day', v)
              : it.f === 'H'
                ? v <= 23 && set(p, 'hourDiv12', v >= 12 ? 1 : 0) && set(p, 'hourMod12', v % 12)
                : it.f === 'I'
                  ? v >= 1 && v <= 12 && set(p, 'hourMod12', v % 12)
                  : it.f === 'M'
                    ? v <= 59 && set(p, 'minute', v)
                    : v <= 60 && set(p, 'second', v);
      if (!ok) return null;
    }
  }
  return s === '' ? p : null;
}

const leapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => [31, leapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

type Ymd = [number, number, number];
/** `to_naive_date` / `NaiveDate::from_ymd_opt` (years -262,143 to 262,142). */
function toDate(p: Parsed): Ymd | null {
  const { year: y, month: m, day: d } = p;
  if (y === undefined || m === undefined || d === undefined) return null;
  if (y < -262_143 || y > 262_142 || d > daysIn(y, m)) return null;
  return [y, m, d];
}

/** `to_naive_time`: seconds may be left out; 60 is a leap second. Returns [h, m, s] with s = 60 for a leap second. */
function toTime(p: Parsed): [number, number, number] | null {
  if (p.hourDiv12 === undefined || p.hourMod12 === undefined || p.minute === undefined) return null;
  return [p.hourDiv12 * 12 + p.hourMod12, p.minute, p.second ?? 0];
}

const p2 = (n: number) => String(n).padStart(2, '0');
/** chrono's `%Y`: four digits for 0-9999, otherwise signed and at least four digits. */
const fmtYear = (y: number) => (y >= 0 && y <= 9999 ? String(y).padStart(4, '0') : `${y < 0 ? '-' : '+'}${String(Math.abs(y)).padStart(4, '0')}`);
const fmtDate = ([y, m, d]: Ymd) => `${fmtYear(y)}-${p2(m)}-${p2(d)}`;

/** `NaiveDate::parse_from_str`. */
function naiveDate(s: string, fmt: string): Ymd | null {
  const p = parseWith(s, fmt);
  return p ? toDate(p) : null;
}

/** `DateTime::parse_from_rfc3339` then `to_rfc3339()`: strict RFC 3339, written back with `+HH:MM` and 0/3/6/9 places. */
export function rfc3339(s: string): string | null {
  if (s.length < 19) return null;
  const dig = (i: number) => {
    const c = s.charCodeAt(i) - 48;
    return c >= 0 && c <= 9 ? c : NaN;
  };
  const y = dig(0) * 1000 + dig(1) * 100 + dig(2) * 10 + dig(3);
  const mo = dig(5) * 10 + dig(6);
  const d = dig(8) * 10 + dig(9);
  const h = dig(11) * 10 + dig(12);
  const mi = dig(14) * 10 + dig(15);
  let sec = dig(17) * 10 + dig(18);
  if ([y, mo, d, h, mi, sec].some(Number.isNaN)) return null;
  if (s[4] !== '-' || s[7] !== '-' || !'tT '.includes(s[10]) || s[13] !== ':' || s[16] !== ':') return null;
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
  let nano = 0;
  if (sec === 60) [sec, nano] = [59, 1_000_000_000];
  let rest = s.slice(19);
  if (rest[0] === '.') {
    const r = /^[0-9]+/.exec(rest.slice(1));
    if (!r) return null;
    nano += Number(r[0].slice(0, 9).padEnd(9, '0'));
    rest = rest.slice(1 + r[0].length);
  }
  if (h >= 24 || mi >= 60 || sec >= 60 || (nano >= 1_000_000_000 && sec !== 59)) return null;
  // Offset: Z, or a sign (- + or U+2212), two digits, a colon and two digits (minutes 00-59); under 24 hours.
  let off: number;
  if (rest === 'Z' || rest === 'z') off = 0;
  else {
    const m = /^([+\-−])([0-9]{2}):([0-9]{2})$/.exec(rest);
    if (!m || Number(m[3]) > 59) return null;
    off = (Number(m[2]) * 60 + Number(m[3])) * (m[1] === '+' ? 1 : -1);
    if (Math.abs(off) >= 24 * 60) return null;
  }
  const leap = nano >= 1_000_000_000;
  const ns = nano % 1_000_000_000;
  // SecondsFormat::AutoSi: no fraction, or 3, 6 or 9 places.
  const places = ns === 0 ? 0 : ns % 1_000_000 === 0 ? 3 : ns % 1000 === 0 ? 6 : 9;
  const frac = places ? `.${String(ns).padStart(9, '0').slice(0, places)}` : '';
  const a = Math.abs(off);
  return `${fmtDate([y, mo, d])}T${p2(h)}:${p2(mi)}:${leap ? '60' : p2(sec)}${frac}${off < 0 ? '-' : '+'}${p2(Math.floor(a / 60))}:${p2(a % 60)}`;
}

/** How a column's text is read as numbers, money and dates (Rust `TextRules`). */
export interface TextRules {
  /** `3/12/2026` is 3 December (else 12 March). */
  dayFirst: boolean;
  /** The decimal mark is `,` and `.` groups thousands. */
  decimalComma?: boolean;
  /** The clock that times without a zone are read on (UTC when there is none). */
  tz?: string;
}
/** The workspace's rules for a table: its region's, and its currency (what `$`, `¥` and `kr` mean). */
export interface TableRules extends TextRules {
  currency: string;
}
const US: TableRules = { dayFirst: false, currency: 'USD' };

/** The rules for one column (Rust `TextRules::of_column`): its own values settle the decimal mark (`80,00` can only be a
 *  decimal comma) and the day/month order (`25/12/2026`) where they can, otherwise the workspace's rule stands. */
export function columnRules<T extends TextRules>(values: readonly string[], rules: T): T {
  let comma = 0;
  let day = 0;
  for (const v of values) {
    if (/[.,]/.test(v)) comma += +!!readStrict(v, true) - +!!readStrict(v, false);
    const m = /^\s*(\d{1,2})\/(\d{1,2})\/(?:\d{4}|\d{2}(?!\d))/.exec(v);
    if (m) day += +(+m[1] > 12 && +m[2] <= 12) - +(+m[2] > 12 && +m[1] <= 12);
  }
  return { ...rules, decimalComma: comma > 0 || (comma === 0 && !!rules.decimalComma), dayFirst: day > 0 || (day === 0 && rules.dayFirst) };
}

/** A date whose year may be shortened to two digits (Rust `full_year`). */
function fullYear([y, m, d]: Ymd): Ymd | null {
  const full = y >= 1000 ? y : y >= 0 && y <= 69 ? 2000 + y : y >= 70 && y <= 99 ? 1900 + y : null;
  return full === null || d > daysIn(full, m) ? null : [full, m, d];
}

/** A wall-clock time in `tz` as a stored UTC time; an hour the clocks skip in spring is read an hour later. */
function onTheClock([y, mo, d]: Ymd, [h, mi, s]: [number, number, number], tz?: string): string {
  const plain = `${fmtDate([y, mo, d])}T${p2(h)}:${p2(mi)}:${p2(s)}Z`;
  if (!tz || tz === 'UTC') return plain;
  const wall = Date.parse(plain);
  if (Number.isNaN(wall)) return plain;
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const offset = (at: number) => {
    const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
  };
  // The earlier of the two times an hour happens twice; a skipped hour has none, so the offset before it is used.
  const day = 86_400_000;
  const [before, after] = [offset(wall - day), offset(wall + day)];
  const at = [before, after].map((o) => wall - o).filter((t, i) => offset(t) === [before, after][i]);
  return new Date(at.length ? Math.min(...at) : wall - before).toISOString().replace('.000Z', 'Z');
}

const slashFormats = (dayFirst: boolean) => (dayFirst ? ['%d/%m/%Y', '%m/%d/%Y'] : ['%m/%d/%Y', '%d/%m/%Y']);

/**
 * `parse_date_text_rules`: day formats (the rules' day/month order first), RFC 3339, date-times without a zone on the
 * rules' clock, `A → B` ranges. A date that starts with the year writes all of it, others may shorten it (`3/12/26`).
 * Parsing only: `validate` (see `checkDateStr`) can still refuse what this returns.
 */
export function parseDateText(text: string, how: boolean | TextRules): DateValue | null {
  const rules: TextRules = typeof how === 'boolean' ? { dayFirst: how } : how;
  const s = rustTrim(text);
  if (!s) return null;
  const arrow = s.indexOf('→');
  if (arrow >= 0) {
    const a = parseDateText(s.slice(0, arrow), rules);
    const b = a && parseDateText(s.slice(arrow + 1), rules);
    return a && b ? { start: a.start, end: b.start, time: a.time && b.time } : null;
  }
  const yearFirst = /^[+-]*[0-9]{4}/.test(s);
  const slash = slashFormats(rules.dayFirst);
  for (const [f, iso] of [['%Y-%m-%d', true], [slash[0]], [slash[1]], ['%B %d, %Y'], ['%b %d, %Y'], ['%d.%m.%Y'], ['%Y/%m/%d', true]] as [string, boolean?][]) {
    if (iso && !yearFirst) continue;
    const d = naiveDate(s, f);
    if (!d) continue;
    const full = iso ? d : fullYear(d);
    return full && { start: fmtDate(full), time: false };
  }
  const instant = rfc3339(s);
  if (instant) return { start: instant, time: true };
  const timed: [string, boolean?][] = [['%B %d, %Y %I:%M %p'], ['%b %d, %Y %I:%M %p'], ['%Y-%m-%d %H:%M', true], ['%Y-%m-%dT%H:%M:%S', true], ['%Y-%m-%d %H:%M:%S', true]];
  for (const day of [...slash, '%d.%m.%Y']) for (const time of ['%H:%M', '%I:%M %p', '%H:%M:%S']) timed.push([`${day} ${time}`]);
  for (const [f, iso] of timed) {
    if (iso && !yearFirst) continue;
    const p = parseWith(s, f);
    const d = p && toDate(p);
    const t = p && toTime(p);
    if (!d || !t) continue;
    const full = iso ? d : fullYear(d);
    return full && { start: onTheClock(full, t, rules.tz), time: true };
  }
  return null;
}

/** `check_date_str`: timed values are RFC 3339 with an offset, all-day values `%Y-%m-%d`. */
function checkDateStr(s: string, time: boolean): boolean {
  return time ? rfc3339(s) !== null : naiveDate(s, '%Y-%m-%d') !== null;
}

// ───────────────────────────────────────────────────────────────────────────── one cell (import_rows)

/** The currency sign or code beside an amount, whichever decimal mark it is written with (Rust `mark_of`). */
function markOf(text: string): CurrencyMark | null {
  const m = (readAmount(text, false) ?? readAmount(text, true))?.mark ?? null;
  return m === 'other' ? null : m;
}

/** The currencies a column's amounts carry (Rust `column_currency`): the one most of them do, and whether there are more;
 *  `null` when no value has a sign, `'unclear'` when one doesn't say which (`kr` outside the Nordic countries). */
export function columnCurrency(values: readonly string[], usual: readonly string[]): { code: string; mixed: boolean } | null | 'unclear' {
  const seen = new Map<string, number>();
  for (const v of values) {
    const m = markOf(v);
    if (!m) continue;
    const c = markCurrency(m, usual);
    if (!c) return 'unclear';
    seen.set(c, (seen.get(c) ?? 0) + 1);
  }
  let best: [string, number] | null = null;
  for (const e of seen) if (!best || e[1] > best[1]) best = e;
  return best && { code: best[0], mixed: seen.size > 1 };
}

/**
 * Reads the text of one column into one property (Rust `ColumnReader`): by the column's own marks, then the workspace's.
 * An amount names its own currency, so a column that holds one currency can't take another one's (it is left out and
 * counted). `own`: the column had its currency before the text came. `whole` is false when some of a list was left out.
 */
export function columnReader(p: Property, values: readonly string[], rules: TableRules, own: boolean): (raw: string) => ImportCell | { value: CellValue; whole: boolean } {
  const text = columnRules(values, rules);
  const column = typeof p.config.currency === 'string' ? p.config.currency : 'USD';
  const usual = own ? [column, rules.currency] : [rules.currency];
  return (raw) => {
    const v = importCell(p, raw, text);
    if (typeof v === 'string') return v;
    const m = v.value.t === 'money' ? markOf(raw) : null;
    if (m && v.value.t === 'money') {
      const c = markCurrency(m, usual);
      if (c === v.value.cur) return v;
      return c && p.config.perRowCurrency ? { value: { ...v.value, cur: c } } : 'bad';
    }
    if (v.value.t !== 'multi') return v;
    return { ...v, whole: v.value.v.length >= new Set(splitList(raw).map(asciiLower)).size };
  };
}

/** `import_rows` on one cell: skipped, stored (`from_text_rules` + `validate`), or left empty and counted ('bad'). */
export function importCell(p: Property, raw: string, how: boolean | TextRules): ImportCell {
  const rules: TextRules = typeof how === 'boolean' ? { dayFirst: how } : how;
  if (isReadOnlyType(p.type) || p.type === 'secret' || !rustTrim(raw)) return 'skip';
  const v = fromText(p, raw, rules);
  return v ? { value: v } : 'bad';
}

function option(p: Property, name: string): Id | null {
  return optionsOf(p).find((o) => eqIgnoreAsciiCase(o.name, name))?.id ?? null;
}

function fromText(p: Property, s: string, rules: TextRules): CellValue | null {
  const t = rustTrim(s);
  const amount = () => readAmount(t, !!rules.decimalComma);
  const number = () => {
    const a = amount();
    return a && amountNumber(a);
  };
  switch (p.type) {
    case 'title':
    case 'text':
      return charCount(s) > MAX_TEXT_CHARS ? null : { t: 'text', v: rt(s) };
    case 'number': {
      const n = number();
      return n === null ? null : { t: 'number', v: n };
    }
    case 'money': {
      // Brackets are negative, currency signs, commas in threes and spaces are fine, anything else is refused (Rust
      // `parse_money_text`, fix round 5).
      const a = amount();
      const m = a && amountMoney(a);
      const own = typeof p.config.currency === 'string' ? p.config.currency : 'USD';
      const cur = (p.config.perRowCurrency === true && a ? markCurrency(a.mark, [own]) : null) ?? own;
      return m === null || !/^[A-Za-z0-9]{3,10}$/.test(cur) ? null : { t: 'money', v: m, cur: asciiUpper(cur) };
    }
    case 'select':
    case 'status': {
      const id = option(p, t);
      return id ? { t: p.type, v: id } : null;
    }
    case 'multi_select': {
      const ids = [...new Set(splitList(t).map((n) => option(p, n)).filter((x): x is Id => !!x))];
      return ids.length ? { t: 'multi', v: ids } : null;
    }
    case 'date': {
      const d = parseDateText(t, rules);
      return d && checkDateStr(d.start, d.time) && (d.end === undefined || checkDateStr(d.end, d.time)) ? { t: 'date', v: d } : null;
    }
    case 'checkbox': {
      const b = parseBoolText(t);
      return b === null ? null : { t: 'check', v: b };
    }
    case 'url':
      return urlAllowed(t) && utf8Len(t) <= 4096 ? { t: 'url', v: t } : null;
    case 'email':
      return utf8Len(t) <= 320 ? { t: 'email', v: t } : null;
    case 'phone':
      return utf8Len(t) <= 64 ? { t: 'phone', v: t } : null;
    case 'rating': {
      // Whole stars from 1 up to the maximum; anything outside is cleared, not moved to the nearest end (fix round 5).
      const n = number();
      if (n === null) return null;
      const v = roundHalfAway(n);
      // RatingConfig.max is a u32 (anything else reads as the default, 5), clamped to 1-10.
      const cfg = p.config.max;
      const max = clamp(typeof cfg === 'number' && Number.isInteger(cfg) && cfg >= 0 && cfg <= 4_294_967_295 ? cfg : 5, 1, 10);
      return v < 1 || v > max ? null : { t: 'rating', v };
    }
    case 'progress': {
      // `50%` and `0.5` are half done, a bare number above 1 is a percentage; outside 0-100% is cleared (Rust).
      const n = number();
      if (n === null) return null;
      const f = n > 1 && !t.endsWith('%') ? n / 100 : n;
      return f >= 0 && f <= 1 ? { t: 'progress', v: f } : null;
    }
    case 'ticker': {
      const v = asciiUpper(t);
      return utf8Len(v) <= 32 && /^[A-Za-z0-9:.\-^=]+$/.test(v) ? { t: 'ticker', v } : null;
    }
    default:
      // Files, relations and repeat rules have no text form (Rust's `_ => return None`).
      return null;
  }
}

// ───────────────────────────────────────────────────────────────────────────── new columns (table.rs)

/** A code with leading zeros (`02134`), or more digits than a number keeps: such a column stays text (Rust `is_code`). */
function isCode(s: string): boolean {
  const t = rustTrim(s).replace(/^[-+]/, '');
  return /^[0-9]*$/.test(t) && (t.length > 15 || (t.length > 1 && t.startsWith('0')));
}

/**
 * `infer_type` over a column's sampled values (the first 1,000 rows): check box, number or money, date (either
 * day/month order), link, email, multi-select, select, else text.
 */
export function inferColumnType(values: string[], rules: TableRules = US): PropType {
  const text = columnRules(values, rules);
  const vals = values.map(rustTrim).filter(Boolean);
  if (!vals.length) return 'text';
  if (vals.every((v) => ['yes', 'no', 'true', 'false'].includes(asciiLower(v)))) return 'checkbox';
  if (vals.every((v) => parseNumberText(v, text.decimalComma ? ',' : '.') !== null) && !vals.some(isCode)) {
    // "100 kr" where no krone is the workspace's own: the text keeps what a number would lose.
    const c = columnCurrency(vals, [rules.currency]);
    if (c !== 'unclear') return c ? 'money' : 'number';
  }
  if (vals.every((v) => parseDateText(v, text) !== null)) return 'date';
  if (vals.every((v) => urlAllowed(v) && !v.includes(' '))) return 'url';
  if (vals.every((v) => v.includes('@') && (v.split('@')[1] ?? '').includes('.') && !v.includes(' '))) return 'email';
  const distinct = new Set(vals.map((v) => v.toLowerCase()));
  const items = new Set(vals.flatMap(splitList).map((v) => v.toLowerCase()));
  const long = vals.some((v) => charCount(v) > 80);
  if (!long && vals.length >= 2) {
    if (vals.some((v) => v.includes(',')) && items.size <= MAX_SELECT_DISTINCT && items.size < vals.length * 2) return 'multi_select';
    if (distinct.size <= MAX_SELECT_DISTINCT && distinct.size < vals.length && vals.every((v) => charCount(v) <= 40)) return 'select';
  }
  return 'text';
}

export interface ImportSpec {
  name: string;
  type: PropType;
  config?: Record<string, unknown>;
}

/**
 * `specs_for`: the first 200 columns, named from the header (cleaned; an empty name past the first column is
 * "Column N"; ASCII-case duplicates get " 2", " 3"), select options from every row's distinct values in file order
 * (at most 200, palette colours in order), money in the currency its amounts carry (else the workspace's).
 */
export function importSpecs(header: string[], rows: string[][], types: PropType[], rules: TableRules = US): ImportSpec[] {
  const seen: string[] = [];
  return header.slice(0, MAX_COLUMNS).map((h, i) => {
    let name = cleanTitle(h);
    if (name === 'Untitled' && i > 0) name = `Column ${i + 1}`;
    const base = name;
    for (let n = 2; seen.some((x) => eqIgnoreAsciiCase(x, name)); n++) name = `${base} ${n}`;
    seen.push(name);
    const type = types[i] ?? 'text';
    if (type === 'select' || type === 'multi_select') {
      const opts: string[] = [];
      for (const r of rows) {
        const v = r[i] ?? '';
        for (const it of type === 'multi_select' ? splitList(v) : [rustTrim(v)]) {
          if (it && opts.length < 200 && !opts.some((o) => eqIgnoreAsciiCase(o, it))) opts.push(it);
        }
      }
      return { name, type, config: { options: opts.map((o, j) => ({ name: o, color: OPTION_PALETTE[j % OPTION_PALETTE.length] })) } };
    }
    if (type !== 'money') return { name, type };
    const c = columnCurrency(rows.map((r) => r[i] ?? ''), [rules.currency]);
    const found = c === 'unclear' ? null : c;
    return { name, type, config: { currency: found?.code ?? rules.currency, perRowCurrency: !!found?.mixed } };
  });
}

// ───────────────────────────────────────────────────────────────────────────── type conversions (repo/databases.rs)

/** Rust's `{}` for an `f64`: the shortest digits that read back (as JS's), never in exponent form. */
function rustF64(n: number): string {
  const s = String(n);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  const [, sign, lead, frac = '', e] = m;
  const digits = lead + frac;
  const exp = Number(e);
  if (exp < 0) return `${sign}0.${'0'.repeat(-exp - 1)}${digits}`;
  return sign + (digits.length > exp + 1 ? `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}` : digits + '0'.repeat(exp + 1 - digits.length));
}

/** `cells::fmt_num`: whole numbers below 10^15 without a fraction (`{:.0}`, which keeps the sign of -0), else `{}`. */
export function fmtNum(n: number): string {
  if (Number.isFinite(n) && Number.isInteger(n) && Math.abs(n) < 1e15) return Object.is(n, -0) ? '-0' : n.toFixed(0);
  const s = rustF64(n);
  return s === '-0' ? '0' : s;
}

/** `cells::display`: option names for choices, else `plain_text` (machine forms: `1234.5`, `2026-12-01 → 2026-12-05`). */
export function rustDisplay(c: CellValue, p: Property): string {
  switch (c.t) {
    case 'select':
    case 'status':
      return c.v ? (optionsOf(p).find((o) => o.id === c.v)?.name ?? '') : '';
    case 'multi': {
      const opts = optionsOf(p);
      return c.v
        .map((id) => opts.find((o) => o.id === id)?.name)
        .filter((n): n is string => n !== undefined)
        .join(', ');
    }
    case 'text':
      return plainText(c.v);
    case 'number':
    case 'rating':
    case 'progress':
      return c.v === null || c.v === undefined ? '' : fmtNum(c.v);
    case 'money':
      return c.v ?? '';
    case 'date':
      return c.v ? (c.v.end ? `${c.v.start} → ${c.v.end}` : c.v.start) : '';
    case 'check':
      return c.v ? 'Yes' : 'No';
    case 'url':
    case 'email':
    case 'phone':
    case 'ticker':
      return c.v ?? '';
    default:
      // Files, relations, ids, repeat rules, secrets and computed values have no conversion (convert.ts).
      return '';
  }
}

/** `cells::is_empty` for the values `from_text_order` makes (check boxes are never empty). */
function blank(v: CellValue): boolean {
  if (v.t === 'text') return !rustTrim(plainText(v.v));
  if (v.t === 'url' || v.t === 'email' || v.t === 'phone') return !rustTrim(v.v ?? '');
  if (v.t === 'multi') return v.v.length === 0;
  return false;
}

/**
 * `convert_value` (db_property_convert): one value of `from` as a value of `to`, or `null` to clear it. Choices keep
 * their option ids (a multi-select's first), numbers and money convert directly, everything else goes through its
 * text (`rustDisplay`), which the app wrote itself: numbers with a point, dates year first. (Text a person wrote is read
 * by `columnReader`.)
 */
export function convertValue(from: Property, to: Property, c: CellValue): CellValue | null {
  const id = c.t === 'select' || c.t === 'status' ? c.v : c.t === 'multi' ? (c.v[0] ?? null) : null;
  const options = optionsOf(to);
  const known = (x: string | null): x is string => x !== null && options.some((o) => o.id === x);
  if (from.type === 'number' && to.type === 'money') {
    if (c.t !== 'number' || c.v === null || c.v === undefined) return null;
    const m = checkMoney(fmtNum(c.v));
    const cur = typeof to.config.currency === 'string' ? to.config.currency : 'USD';
    return m === null || !/^[A-Za-z0-9]{3,10}$/.test(cur) ? null : { t: 'money', v: m, cur: asciiUpper(cur) };
  }
  if ((from.type === 'money' || from.type === 'rating' || from.type === 'progress') && to.type === 'number') {
    const n = c.t === 'money' ? (c.v === null ? null : Number(c.v)) : c.t === 'rating' || c.t === 'progress' ? c.v : null;
    return n === null || n === undefined || !Number.isFinite(n) ? null : { t: 'number', v: n };
  }
  const choice = from.type === 'select' || from.type === 'status' || from.type === 'multi_select';
  if (choice && (to.type === 'select' || to.type === 'status')) return known(id) ? { t: to.type, v: id } : null;
  if ((from.type === 'select' || from.type === 'status') && to.type === 'multi_select') return known(id) ? { t: 'multi', v: [id] } : null;
  const v = fromText(to, rustDisplay(c, from), { dayFirst: false });
  return v && !blank(v) ? v : null;
}

