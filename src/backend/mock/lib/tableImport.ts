/**
 * Text → cell for table imports (CSV, TSV, Excel into a database), read the way Rust reads it so the mock stores the
 * same values and counts the same "couldn’t be converted" warnings as the desktop app.
 *
 * Mirrors crates/emp-store/src/query/cells.rs `from_text_order` followed by `validate`, as
 * crates/emp-store/src/import/table.rs `db_import_table` applies them:
 * - blank text, read-only properties (formulas, rollups, timestamps, IDs, computed) and secrets are skipped silently;
 * - text the property can't hold is left empty and counted ('bad'): junk in number, money, date, checkbox, rating and
 *   progress columns, links without http://, https:// or mailto:, select and status names that aren't options,
 *   multi-select text with no known option, invalid tickers, and types text never converts to (files, relations,
 *   repeat rules).
 * Options: the caller decides which names resolve (Rust creates a new column's options from the file before the rows
 * go in; an existing column keeps the options it has).
 */
import type { CellValue, DateValue, Id, Property } from '../../types';
import { isReadOnlyType, rt } from '@/features/databases/engine/values';

export type ImportCell = { value: CellValue } | 'skip' | 'bad';

/** Rust `MAX_TEXT_CHARS`, `MONEY_MAX_SCALE`. */
const MAX_TEXT_CHARS = 200_000;
const MONEY_MAX_SCALE = 8;

export function importCell(p: Property, raw: string, dayFirst: boolean, option: (name: string) => Id | null): ImportCell {
  if (isReadOnlyType(p.type) || p.type === 'secret' || !raw.trim()) return 'skip';
  const v = fromText(p, raw, dayFirst, option);
  return v ? { value: v } : 'bad';
}

function fromText(p: Property, s: string, dayFirst: boolean, option: (name: string) => Id | null): CellValue | null {
  const t = s.trim();
  switch (p.type) {
    case 'title':
    case 'text':
      return [...s].length > MAX_TEXT_CHARS ? null : { t: 'text', v: rt(s) };
    case 'number': {
      const n = parseNumberText(t);
      return n === null ? null : { t: 'number', v: n };
    }
    case 'money': {
      const m = checkMoney([...t].filter((c) => /[0-9.-]/.test(c)).join(''));
      return m === null ? null : { t: 'money', v: m, cur: String(p.config.currency ?? 'USD') };
    }
    case 'select':
    case 'status': {
      const id = option(t);
      return id ? { t: p.type, v: id } : null;
    }
    case 'multi_select': {
      const ids = [...new Set(splitList(t).map(option).filter((x): x is Id => !!x))];
      return ids.length ? { t: 'multi', v: ids } : null;
    }
    case 'date': {
      const d = parseDateText(t, dayFirst);
      return d && dateShapeOk(d) ? { t: 'date', v: d } : null;
    }
    case 'checkbox': {
      const b = parseBoolText(t);
      return b === null ? null : { t: 'check', v: b };
    }
    case 'url':
      return urlAllowed(t) && t.length <= 4096 ? { t: 'url', v: t } : null;
    case 'email':
      return t.length <= 320 ? { t: 'email', v: t } : null;
    case 'phone':
      return t.length <= 64 ? { t: 'phone', v: t } : null;
    case 'rating': {
      const n = parseNumberText(t);
      if (n === null) return null;
      const v = Math.min(10, Math.max(1, Math.round(n)));
      const cfg = Number(p.config.max ?? 5);
      const max = Math.min(10, Math.max(1, Number.isFinite(cfg) ? Math.trunc(cfg) : 5));
      return v > max ? null : { t: 'rating', v };
    }
    case 'progress': {
      const n = parseNumberText(t);
      return n === null ? null : { t: 'progress', v: Math.min(1, Math.max(0, n > 1 ? n / 100 : n)) };
    }
    case 'ticker': {
      const v = t.toUpperCase();
      return v.length <= 32 && /^[A-Z0-9:.\-^=]+$/.test(v) ? { t: 'ticker', v } : null;
    }
    default:
      // Files, relations and repeat rules have no text form (Rust's `_ => return None`).
      return null;
  }
}

/** Rust `split_list`: comma-separated, trimmed, empties dropped. */
const splitList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Rust `parse_bool`: yes/no words; anything else isn't a checkbox value. */
export function parseBoolText(s: string): boolean | null {
  const t = s.trim().toLowerCase();
  if (['yes', 'true', '1', 'y', 'x', 'checked', '✓', '✔'].includes(t)) return true;
  if (['no', 'false', '0', 'n', '', 'unchecked'].includes(t)) return false;
  return null;
}

/** Rust `parse_number`: `1,234.5`, `$12`, `45%`, `(3)`. */
export function parseNumberText(s: string): number | null {
  let t = s.trim();
  if (!t) return null;
  const neg = t.startsWith('(') && t.endsWith(')');
  if (neg) t = t.slice(1, -1);
  const pct = t.endsWith('%');
  const cleaned = t.replace(/[, $€£¥% ]/g, '');
  // Rust's f64 grammar: no hex, no empty string, no stray signs ("inf"/"nan" parse but aren't finite).
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  const v = pct ? n / 100 : n;
  return neg ? -v : v;
}

/** Rust `check_money` on the digits, dots and minus signs of the text: a decimal, at most 8 places, below 10^15. */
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

/** Rust `url_allowed`. */
export const urlAllowed = (s: string) => /^(https?:\/\/|mailto:)/i.test(s.trim());

// ───────────────────────────────────────────────────────────────────────────── dates (Rust parse_date_text_order)

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** chrono's `%b`/`%B` when parsing: the three-letter name or the full name, any case. */
function monthOf(name: string): number | null {
  const l = name.toLowerCase();
  const i = MONTHS.findIndex((m) => l === m || l === m.slice(0, 3));
  return i < 0 ? null : i + 1;
}

const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
function validDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}
const p2 = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${p2(m)}-${p2(d)}`;

type Ymd = [number, number, number];
/** Day-only formats in Rust's order; each returns [y, m, d] or null. `%Y` reads 1-4 digits, `%m`/`%d` 1-2. */
const DATE_FORMATS: ((s: string, dayFirst: boolean) => Ymd | null)[] = [
  (s) => num3(/^(\d{1,4})-(\d{1,2})-(\d{1,2})$/.exec(s), 1, 2, 3),
  (s, df) => num3(/^(\d{1,2})\/(\d{1,2})\/(\d{1,4})$/.exec(s), 3, df ? 2 : 1, df ? 1 : 2),
  (s, df) => num3(/^(\d{1,2})\/(\d{1,2})\/(\d{1,4})$/.exec(s), 3, df ? 1 : 2, df ? 2 : 1),
  (s) => named(/^([A-Za-z]+)\s*(\d{1,2}),\s*(\d{1,4})$/.exec(s)),
  (s) => num3(/^(\d{1,2})\.(\d{1,2})\.(\d{1,4})$/.exec(s), 3, 2, 1),
  (s) => num3(/^(\d{1,4})\/(\d{1,2})\/(\d{1,2})$/.exec(s), 1, 2, 3),
];
function num3(m: RegExpExecArray | null, yi: number, mi: number, di: number): Ymd | null {
  return m ? [Number(m[yi]), Number(m[mi]), Number(m[di])] : null;
}
function named(m: RegExpExecArray | null): Ymd | null {
  const mo = m ? monthOf(m[1]) : null;
  return m && mo ? [Number(m[3]), mo, Number(m[2])] : null;
}

/** Naive date-times, read as UTC (Rust appends `Z`). */
const DATETIME_FORMATS: RegExp[] = [
  /^([A-Za-z]+)\s*(\d{1,2}),\s*(\d{1,4})\s*(\d{1,2}):(\d{1,2})\s*([AaPp][Mm])$/,
  /^(\d{1,4})-(\d{1,2})-(\d{1,2})\s*(\d{1,2}):(\d{1,2})$/,
  /^(\d{1,4})-(\d{1,2})-(\d{1,2})T(\d{1,2}):(\d{1,2}):(\d{1,2})$/,
  /^(\d{1,4})-(\d{1,2})-(\d{1,2})\s*(\d{1,2}):(\d{1,2}):(\d{1,2})$/,
  /^(\d{1,2})\/(\d{1,2})\/(\d{1,4})\s*(\d{1,2}):(\d{1,2})$/,
  /^(\d{1,2})\/(\d{1,2})\/(\d{1,4})\s*(\d{1,2}):(\d{1,2})\s*([AaPp][Mm])$/,
];
function naiveDateTime(s: string): string | null {
  for (const [i, re] of DATETIME_FORMATS.entries()) {
    const m = re.exec(s);
    if (!m) continue;
    let y: number, mo: number, d: number, h: number, mi: number, sec = 0;
    let ampm: string | undefined;
    if (i === 0) {
      const n = monthOf(m[1]);
      if (!n) continue;
      [y, mo, d, h, mi, ampm] = [Number(m[3]), n, Number(m[2]), Number(m[4]), Number(m[5]), m[6]];
    } else if (i >= 4) {
      [y, mo, d, h, mi, ampm] = [Number(m[3]), Number(m[1]), Number(m[2]), Number(m[4]), Number(m[5]), m[6]];
    } else {
      [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
      if (m[6] !== undefined) sec = Number(m[6]);
    }
    if (ampm !== undefined) {
      if (h < 1 || h > 12) continue;
      h = (h % 12) + (ampm.toLowerCase() === 'pm' ? 12 : 0);
    }
    if (!validDay(y, mo, d) || h > 23 || mi > 59 || sec > 59) continue;
    return `${ymd(y, mo, d)}T${p2(h)}:${p2(mi)}:${p2(sec)}Z`;
  }
  return null;
}

/** chrono `parse_from_rfc3339` → `to_rfc3339()` (Z reads as +00:00; fractions in 3, 6 or 9 digits). */
const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?([Zz]|[+-]\d{2}:\d{2})$/;
function rfc3339(s: string): string | null {
  const m = RFC3339.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(Number);
  if (!validDay(y, mo, d) || h > 23 || mi > 59 || sec > 60) return null;
  const off = /^[Zz]$/.test(m[8]) ? '+00:00' : m[8];
  if (off !== '+00:00' && (Number(off.slice(1, 3)) > 23 || Number(off.slice(4)) > 59)) return null;
  const nanos = (m[7] ?? '').slice(0, 9).padEnd(9, '0');
  const frac = /^0+$/.test(nanos) ? '' : nanos.endsWith('000000') ? nanos.slice(0, 3) : nanos.endsWith('000') ? nanos.slice(0, 6) : nanos;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${frac ? `.${frac}` : ''}${off}`;
}

/** Rust `parse_date_text_order`: day formats (the date setting's day/month order first), RFC 3339, naive date-times, `A → B` ranges. */
export function parseDateText(text: string, dayFirst: boolean): DateValue | null {
  const s = text.trim();
  if (!s) return null;
  const arrow = s.indexOf('→');
  if (arrow >= 0) {
    const a = parseDateText(s.slice(0, arrow), dayFirst);
    const b = a && parseDateText(s.slice(arrow + 1), dayFirst);
    return a && b ? { start: a.start, end: b.start, time: a.time && b.time } : null;
  }
  for (const f of DATE_FORMATS) {
    const r = f(s, dayFirst);
    if (r && validDay(...r)) return { start: ymd(...r), time: false };
  }
  const iso = rfc3339(s);
  if (iso) return { start: iso, time: true };
  const naive = naiveDateTime(s);
  return naive ? { start: naive, time: true } : null;
}

/** Rust `validate` on a date: all-day values are YYYY-MM-DD, timed ones RFC 3339 (a range mixing the two fails). */
function dateShapeOk(d: DateValue): boolean {
  return [d.start, d.end].every((x) => x === undefined || x.includes('T') === d.time);
}
