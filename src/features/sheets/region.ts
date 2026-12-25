/**
 * Numbers in the signs of the person's region ("1.234,56", "85,00 €"). The workbook and its formulas always hold and
 * send points for decimals and commas for thousands, so a file means the same everywhere; only what a person types is
 * read by the region, at that moment, and only what is drawn is written by it. Cells already there are never read again.
 */
import { getFormatLocale, numberFormat } from '@/lib/format';
import { parseNumberText } from './engine/values';

interface Signs {
  decimal: string;
  group: string;
  /** The currency stands after the number ("85,00 €"). */
  after: boolean;
  /** Points and commas as the workbook has them: nothing to do. */
  same: boolean;
}

let known: { locale: string; signs: Signs } | null = null;

function signs(): Signs {
  const locale = getFormatLocale();
  if (known?.locale === locale) return known.signs;
  const parts = numberFormat({ useGrouping: true, minimumFractionDigits: 1 }).formatToParts(1234567.5);
  const of = (type: string, otherwise: string) => parts.find((p) => p.type === type)?.value ?? otherwise;
  const money = numberFormat({ style: 'currency', currency: 'EUR' }).formatToParts(1).map((p) => p.type);
  const s = { decimal: of('decimal', '.'), group: of('group', ','), after: money.indexOf('currency') > money.indexOf('integer'), same: false };
  s.same = s.decimal === '.' && s.group === ',' && !s.after;
  known = { locale, signs: s };
  return s;
}

const CURRENCY = '$€£¥₹₩₽₺₪฿₫';
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What was typed, as the workbook reads it: "1.095" is `1,095` and "85,00 €" is `€85.00` in Germany. Text, formulas and
 *  numbers written with a point ("12.5") stay as they are. */
export function regionInput(typed: string): string {
  const s = signs();
  if (s.same || !/\d/.test(typed) || /^['=]/.test(typed)) return typed;
  const m = new RegExp(`^(\\(?)([-+−]?)([${CURRENCY}]?)([-−]?)\\s*(.*?)\\s*([${CURRENCY}%]?)(\\)?)$`).exec(typed.trim());
  if (!m) return typed;
  const [, open, sign, before, inner, body, tail, close] = m;
  const isMoney = CURRENCY.includes(tail) && tail !== '';
  if (!!open !== !!close || (before && isMoney)) return typed;
  // A thousands space or apostrophe is typed as the plain one.
  const group = /\s/.test(s.group) ? '\\s' : /['’]/.test(s.group) ? "['’]" : esc(s.group);
  const n = new RegExp(`^(?:([1-9]\\d{0,2}(?:${group}\\d{3})+)|(\\d*))(?:${esc(s.decimal)}(\\d+))?([eE][+-]?\\d+)?$`).exec(body);
  if (!n || (!n[1] && !n[2] && !n[3])) return typed;
  const whole = n[1] ? n[1].replace(new RegExp(group, 'g'), ',') : n[2] || '0';
  return `${open}${sign}${isMoney ? tail : before}${inner}${whole}${n[3] ? `.${n[3]}` : ''}${n[4] ?? ''}${tail === '%' ? '%' : ''}${close}`;
}

/** The content of a cell as it is edited: `regionInput` of it is that content again. */
export function regionText(input: string): string {
  const s = signs();
  return !s.same && /^[-+]?\d*\.\d+(?:[eE][+-]?\d+)?%?$/.test(input) ? input.replace('.', s.decimal) : input;
}

/** A number the workbook has formatted, as it is drawn. Dates, fractions and text stay as they are. */
export function regionShown(text: string): string {
  const s = signs();
  if (s.same) return text;
  const m = /^([^\d.]*)(\d{1,3}(?:,\d{3})+|\d*)(\.\d*)?(E[+-]?\d+)?([^\d]*)$/.exec(text);
  if (!m || (!m[2] && !m[3])) return text;
  const [, lead, whole, dec = '', exp = '', tail] = m;
  const n = `${whole.replace(/,/g, s.group)}${dec && s.decimal + dec.slice(1)}${exp}`;
  const cur = s.after ? new RegExp(`^([-−(]?)([${CURRENCY}])([-−]?)$`).exec(lead) : null;
  return cur && (tail === '' || tail === ')') ? `${cur[1]}${cur[3]}${n}\u00a0${cur[2]}${tail}` : `${lead}${n}${tail}`;
}

/** A cell as the page draws it. A check of a ready-made sheet says whether it is right, not TRUE. */
export function cellShown(c: { d: string; k: number }, role?: string): string {
  if (c.k === 3 && role === 'check') return c.d === 'TRUE' ? 'OK' : 'Look again';
  return c.k === 1 ? regionShown(c.d) : c.d;
}

/** A choice of a cell's list as it is shown and typed: a number in the region's signs, any other text as it is. */
export const regionChoice = (text: string): string => (parseNumberText(text) ? regionShown(text) : text);
