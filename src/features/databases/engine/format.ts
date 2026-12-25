/**
 * Display formatting for database cells (§8.1 configs): number formats, money, dates, options, recurrence.
 * Used by cells, cards, CSV export and the mock's aggregation strings, so every surface reads the same.
 */
import Decimal from 'decimal.js-light';
import { differenceInCalendarDays, format as dfmt, formatDistanceStrict, isValid } from 'date-fns';
import type { CellValue, Property, RecurrenceValue } from '@/backend/types';
import { formatDate as wsDate, formatTime as wsTime } from '@/lib/dates';
import { formatCurrency, formatNumber, MINUS } from '@/lib/format';
import { cellNumber, optionById, parseDateString, plainText } from './values';

export type NumberFormat = 'number' | 'comma' | 'percent';
export type DateFormat = 'full' | 'mdy' | 'dmy' | 'ymd' | 'relative';

export interface NumberConfig {
  format?: NumberFormat;
  decimals?: number;
  display?: 'number' | 'bar' | 'ring';
  divideBy?: number;
}

export function numberConfig(p: Property | undefined): NumberConfig {
  const c = (p?.config ?? {}) as Record<string, unknown>;
  return {
    format: (c.format as NumberFormat) ?? 'number',
    decimals: typeof c.decimals === 'number' ? c.decimals : undefined,
    display: (c.display as NumberConfig['display']) ?? 'number',
    divideBy: typeof c.divideBy === 'number' && c.divideBy > 0 ? c.divideBy : undefined,
  };
}

/** Format a number with a property's number config. */
export function formatNumberValue(n: number, cfg: NumberConfig = {}): string {
  if (!Number.isFinite(n)) return '';
  const d = cfg.decimals;
  const opts: Intl.NumberFormatOptions = d === undefined ? { maximumFractionDigits: 8 } : { minimumFractionDigits: d, maximumFractionDigits: d };
  switch (cfg.format) {
    case 'percent':
      return formatNumber(n * 100, { ...opts, maximumFractionDigits: d ?? 2 }) + '%';
    case 'comma':
      return formatNumber(n, { ...opts, useGrouping: true });
    default:
      return formatNumber(n, { ...opts, useGrouping: false });
  }
}

export function moneyCurrency(p: Property | undefined, c?: CellValue | null): string {
  if (c && c.t === 'money' && c.cur) return c.cur;
  return String(p?.config?.currency ?? 'USD');
}

/**
 * The currency of a formula's number (DB-26): the formula uses money properties of one currency and divides only by
 * plain numbers, so `prop("Price") * 2` or `prop("Price") - prop("Discount")` is money, `prop("Spent") / prop("Budget")`
 * is a ratio. Null when the result is not money.
 */
export function formulaCurrency(p: Property, props: readonly Property[]): string | null {
  if (p.type !== 'formula') return null;
  const expr = String(p.config.expression ?? '');
  if (!expr) return null;
  const currencies = new Set<string>();
  const refs = expr.matchAll(/prop\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g);
  for (const m of refs) {
    const ref = m[1].replace(/\\"/g, '"');
    const target = ref.startsWith('#') ? props.find((x) => x.id === ref.slice(1)) : props.find((x) => x.name === ref);
    if (target?.type === 'money') currencies.add(moneyCurrency(target));
  }
  if (currencies.size !== 1) return null;
  // Division by anything but a number literal makes a ratio.
  if (/\/(?!\s*[0-9.]+(?![\w(]))/.test(expr.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) return null;
  return [...currencies][0];
}

export function formatMoneyValue(amount: string | number, currency: string, decimals?: number): string {
  let n: number;
  try {
    n = new Decimal(amount).toNumber();
  } catch {
    return '';
  }
  const opts: Intl.NumberFormatOptions = decimals === undefined ? {} : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  return formatCurrency(n, currency, opts);
}

const DATE_PATTERNS: Record<Exclude<DateFormat, 'relative'>, string> = {
  full: 'MMM d, yyyy',
  mdy: 'MM/dd/yyyy',
  dmy: 'dd/MM/yyyy',
  ymd: 'yyyy-MM-dd',
};

export function formatDay(ts: number, fmt: DateFormat = 'full', now = Date.now()): string {
  const d = new Date(ts);
  if (!isValid(d)) return '';
  if (fmt === 'relative') {
    const diff = differenceInCalendarDays(d, new Date(now));
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    if (diff > 1 && diff < 7) return dfmt(d, 'EEEE');
    if (diff < -1 && diff > -7) return 'Last ' + dfmt(d, 'EEEE');
    return dfmt(d, d.getFullYear() === new Date(now).getFullYear() ? 'MMM d' : 'MMM d, yyyy');
  }
  return dfmt(d, DATE_PATTERNS[fmt] ?? DATE_PATTERNS.full);
}

export function formatClock(ts: number, clock: 12 | 24 = 12): string {
  const d = new Date(ts);
  return clock === 24 ? dfmt(d, 'HH:mm') : dfmt(d, d.getMinutes() === 0 ? 'h a' : 'h:mm a');
}

/**
 * A date, created-time or edited-time property without its own format follows Settings (Region, Date format, Clock;
 * `@/lib/dates`); a format or clock set on the property wins.
 */
function propDateFormat(p?: Property): DateFormat | null {
  const f = p?.config?.format;
  return typeof f === 'string' && f ? (f as DateFormat) : null;
}

function propClock(p?: Property): 12 | 24 | null {
  const c = Number(p?.config?.clock);
  return c === 12 || c === 24 ? c : null;
}

function dayIn(ts: number, fmt: DateFormat | null, now: number): string {
  return fmt ? formatDay(ts, fmt, now) : wsDate(ts);
}

function clockIn(ts: number, clock: 12 | 24 | null): string {
  return clock ? formatClock(ts, clock) : wsTime(ts);
}

export function formatDateCell(
  v: { start: string; end?: string; time: boolean } | null,
  p?: Property,
  now = Date.now(),
): string {
  if (!v) return '';
  const fmt = propDateFormat(p);
  const clock = propClock(p);
  const one = (s: string) => {
    const ts = parseDateString(s);
    if (ts === null) return '';
    return v.time ? `${dayIn(ts, fmt, now)} ${clockIn(ts, clock)}` : dayIn(ts, fmt, now);
  };
  return v.end && v.end !== v.start ? `${one(v.start)} → ${one(v.end)}` : one(v.start);
}

export function formatTimestamp(ts: number, p?: Property, now = Date.now()): string {
  if (!ts) return '';
  const fmt = propDateFormat(p);
  if (fmt === 'relative') {
    const diff = now - ts;
    if (Math.abs(diff) < 60_000) return 'Just now';
    if (diff > 0 && diff < 7 * 86_400_000) return formatDistanceStrict(ts, now) + ' ago';
  }
  return `${dayIn(ts, fmt === 'relative' ? 'full' : fmt, now)} ${clockIn(ts, propClock(p))}`;
}

const FREQ_LABEL: Record<string, [string, string]> = {
  DAILY: ['day', 'days'],
  WEEKLY: ['week', 'weeks'],
  MONTHLY: ['month', 'months'],
  YEARLY: ['year', 'years'],
};
const DAY_NAMES: Record<string, string> = { MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat', SU: 'Sun' };

const NTH: Record<string, string> = { '1': 'First', '2': 'Second', '3': 'Third', '4': 'Fourth', '-1': 'Last' };

/** "Every 2 weeks on Mon, Thu", "Last Fri of every month", "Every day until Mar 1" from an RRULE string. */
export function describeRRule(r: RecurrenceValue | null | undefined): string {
  if (!r?.rrule) return '';
  const parts = Object.fromEntries(
    r.rrule
      .replace(/^RRULE:/i, '')
      .split(';')
      .map((kv) => kv.split('=') as [string, string])
      .filter((kv) => kv.length === 2)
      .map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]),
  ) as Record<string, string>;
  const freq = FREQ_LABEL[parts.FREQ];
  if (!freq) return 'Custom';
  const n = Number(parts.INTERVAL ?? 1) || 1;
  let s = n === 1 ? `Every ${freq[0]}` : `Every ${n} ${freq[1]}`;
  if (parts.BYDAY) {
    const days = parts.BYDAY.split(',').map((d) => DAY_NAMES[d.slice(-2)] ?? d);
    const nth = NTH[parts.BYDAY.slice(0, -2)];
    if (nth) s = `${nth} ${days[0]} of ${n === 1 ? 'every month' : `every ${n} months`}`;
    else if (days.length === 5 && !days.includes('Sat') && !days.includes('Sun')) s = n === 1 ? 'Every weekday' : `${s} on weekdays`;
    else s += ` on ${days.join(', ')}`;
  }
  if (parts.BYMONTHDAY) s += parts.BYMONTHDAY === '-1' ? ' on the last day' : ` on day ${parts.BYMONTHDAY.split(',').join(' and ')}`;
  if (r.mode === 'completion') s += ' after completion';
  const until = /^(\d{4})(\d{2})(\d{2})/.exec(parts.UNTIL ?? '');
  if (until) s += ` until ${wsDate(`${until[1]}-${until[2]}-${until[3]}`)}`;
  return s;
}

export function tickerLabel(sym: string | null | undefined): string {
  if (!sym) return '';
  return sym.split(':')[0] ?? sym;
}

export interface FormatOptions {
  /** Titles for relation ids (UI); defaults to the count. */
  relationTitle?: (id: string) => string | undefined;
  now?: number;
}

/** Plain-text display of a cell (cards, CSV, aggregates, sort fallback). */
export function formatCell(c: CellValue | null | undefined, p: Property | undefined, o: FormatOptions = {}): string {
  if (!c) return '';
  const now = o.now ?? Date.now();
  switch (c.t) {
    case 'text':
      return plainText(c.v);
    case 'number': {
      if (c.v === null || c.v === undefined) return '';
      const cfg = numberConfig(p);
      return formatNumberValue(cfg.divideBy ? c.v / cfg.divideBy : c.v, cfg);
    }
    case 'money':
      return c.v === null || c.v === '' ? '' : formatMoneyValue(c.v, moneyCurrency(p, c), typeof p?.config?.decimals === 'number' ? (p.config.decimals as number) : undefined);
    case 'select':
    case 'status':
      return optionById(p, c.v)?.name ?? '';
    case 'multi':
      return (c.v ?? []).map((id) => optionById(p, id)?.name).filter(Boolean).join(', ');
    case 'date':
      return formatDateCell(c.v, p, now);
    case 'check':
      return c.v ? 'Yes' : 'No';
    case 'url':
    case 'email':
    case 'phone':
      return c.v ?? '';
    case 'files':
      return (c.v ?? []).map((f) => f.name).join(', ');
    case 'relation':
      return (c.v ?? []).map((id) => o.relationTitle?.(id) ?? '').filter(Boolean).join(', ') || (c.v?.length ? `${c.v.length} linked` : '');
    case 'uid':
      return c.v ?? '';
    case 'rating':
      return c.v ? `${c.v}/${Number(p?.config?.max ?? 5)}` : '';
    case 'progress':
      return c.v === null || c.v === undefined ? '' : `${Math.round(c.v * 100)}%`;
    case 'ticker':
      return tickerLabel(c.v);
    case 'recurrence':
      return describeRRule(c.v);
    case 'secret':
      return c.v?.masked ?? '';
    case 'computed':
      return c.v?.display ?? '';
    case 'ts':
      return formatTimestamp(c.v, p, now);
    default:
      return '';
  }
}

/** Machine-friendly value for CSV export (ISO dates, raw numbers). */
export function exportCell(c: CellValue | null | undefined, p: Property | undefined, o: FormatOptions = {}): string {
  if (!c) return '';
  switch (c.t) {
    case 'number':
      return c.v === null ? '' : String(c.v);
    case 'money':
      return c.v ?? '';
    case 'date':
      return c.v ? (c.v.end ? `${c.v.start}/${c.v.end}` : c.v.start) : '';
    case 'ts':
      return c.v ? new Date(c.v).toISOString() : '';
    case 'progress':
      return c.v === null ? '' : String(c.v);
    case 'rating':
      return c.v === null ? '' : String(c.v);
    case 'secret':
      return '';
    case 'ticker':
      return c.v ?? '';
    case 'computed': {
      const v = c.v?.value;
      if ((c.v?.kind === 'number' || c.v?.kind === 'money') && typeof v === 'number') return String(Math.round(v * 1e8) / 1e8);
      return c.v?.display ?? '';
    }
    default:
      return formatCell(c, p, o);
  }
}

/** Compact signed money/number for chips. */
export function signed(n: number): string {
  return n < 0 ? MINUS + Math.abs(n) : String(n);
}

export function cellNumericDisplay(c: CellValue | null | undefined, p: Property | undefined): string {
  const n = cellNumber(c);
  if (n === null) return '';
  return formatCell(c, p);
}
