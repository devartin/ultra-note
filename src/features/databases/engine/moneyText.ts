/**
 * Numbers and amounts of money the way people write them: the port of crates/emp-store/src/query/amount.rs, used by the
 * browser preview's table import and type changes (tableImport.ts), by typing into a number or money cell and by pasting.
 *
 * `1,200.50`, `1.200,50`, `1 200,50`, `1'200.50` and `1,20,000.50` are all one number in some country, and `1.234` is two
 * different ones. So a value is never read by dropping its separators: the decimal mark is settled first (the column's
 * own values for an import, the format setting for typing), then the value either fits that mark, with groups of three
 * (or the Indian 2-2-3), or is refused. A value holding both marks says itself which one is the decimal.
 *
 * - A currency sign or code stands beside the number (`$5`, `12 €`, `USD 5`); `(12)` is −12, as is a leading `-`, `−`,
 *   `‒` or `–`; a leading `+` is positive.
 * - `45%` is 0.45 and `1e3` is 1,000 as numbers; neither is an amount of money.
 * - Anything else (`12abc`, `1,23`, `1 2`) is refused: `null`.
 *
 * Money is stored as `check_money` allows: at most 8 decimal places, below 10^15, written with the scale it was typed
 * with, leading zeros dropped and no sign on zero.
 */

const MONEY_MAX_SCALE = 8;

/** What a sign or code beside an amount says about its currency (`Mark` in amount.rs). */
export type CurrencyMark = { code: string } | 'dollar' | 'yen' | 'rupee' | 'krone' | 'other';

const code = (c: string): CurrencyMark => ({ code: c });
/** Signs, longest first where one ends another. */
const SIGNS: [string, CurrencyMark][] = [
  ['US$', code('USD')], ['CA$', code('CAD')], ['AU$', code('AUD')], ['NZ$', code('NZD')], ['HK$', code('HKD')], ['NT$', code('TWD')], ['MX$', code('MXN')],
  ['R$', code('BRL')], ['C$', code('CAD')], ['A$', code('AUD')], ['S$', code('SGD')], ['$', 'dollar'], ['€', code('EUR')], ['£', code('GBP')], ['¥', 'yen'],
  ['￥', 'yen'], ['₹', code('INR')], ['₩', code('KRW')], ['₽', code('RUB')], ['₺', code('TRY')], ['₪', code('ILS')], ['₫', code('VND')], ['₱', code('PHP')],
  ['₴', code('UAH')], ['₦', code('NGN')], ['₿', code('BTC')], ['฿', code('THB')], ['zł', code('PLN')], ['Kč', code('CZK')], ['Ft', code('HUF')],
  ['lei', code('RON')], ['SFr.', code('CHF')], ['Fr.', code('CHF')], ['Rs.', 'rupee'], ['Rs', 'rupee'], ['kr.', 'krone'], ['kr', 'krone'],
];
/** Codes read beside an amount (`USD 12`, `12 EUR`). */
const CODES = (
  'USD EUR GBP CAD AUD NZD CHF JPY CNY HKD SGD INR SEK NOK DKK ISK PLN CZK HUF RON BGN MXN BRL ARS CLP COP PEN ZAR KRW TWD ILS AED SAR EGP TRY RUB UAH THB ' +
  'PHP IDR MYR VND NGN KES PKR LKR NPR BTC ETH'
).split(' ');

/** The currency a mark means where `usual` are the usual ones (a column's own, then the workspace's); null: it doesn't say. */
export function markCurrency(mark: CurrencyMark | null, usual: readonly string[]): string | null {
  const own = (set: string[]) => usual.map((u) => u.toUpperCase()).find((u) => set.includes(u));
  if (!mark || mark === 'other') return null;
  if (typeof mark === 'object') return mark.code;
  if (mark === 'dollar') return own(['USD', 'CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'TWD', 'MXN', 'ARS', 'CLP', 'COP']) ?? 'USD';
  if (mark === 'yen') return own(['CNY', 'JPY']) ?? 'JPY';
  if (mark === 'rupee') return own(['INR', 'PKR', 'LKR', 'NPR']) ?? 'INR';
  return own(['SEK', 'NOK', 'DKK', 'ISK']) ?? null;
}

const WS = /\p{White_Space}/u;
const trim = (s: string) => s.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
const LETTER = /\p{Alphabetic}/u;
const DIGITS = /^\d*$/;

/** Takes a currency sign or code off one end of `s`. */
function takeMark(s: string, front: boolean): [string, CurrencyMark] | null {
  const cut = (m: string) => (front ? (s.startsWith(m) ? s.slice(m.length) : null) : s.endsWith(m) ? s.slice(0, s.length - m.length) : null);
  // A word (`kr`, `USD`) stands by itself: the character beside it is not a letter.
  const apart = (rest: string) => {
    const chars = [...rest];
    const beside = front ? chars[0] : chars[chars.length - 1];
    return !beside || !LETTER.test(beside);
  };
  for (const c of CODES) {
    const rest = cut(c);
    if (rest !== null && apart(rest)) return [trim(rest), code(c)];
  }
  for (const [sign, mark] of SIGNS) {
    const rest = cut(sign);
    const end = [...sign].pop()!;
    if (rest !== null && ((!LETTER.test(end) && end !== '.') || apart(rest))) return [trim(rest), mark];
  }
  const c = front ? s[0] : s[s.length - 1];
  if (c === '¤' || (c >= '₠' && c <= '⃏')) return [trim(front ? s.slice(1) : s.slice(0, -1)), 'other'];
  return null;
}

/** Takes the marks off both ends (`$5 USD`); a code says more than a sign. */
function stripMarks(s: string, mark: CurrencyMark | null): [string, CurrencyMark | null] {
  let t = trim(s);
  let m = mark;
  for (const front of [true, false]) {
    const hit = takeMark(t, front);
    if (!hit) continue;
    t = hit[0];
    if (m === null || ((m === 'dollar' || m === 'other') && typeof hit[1] === 'object')) m = hit[1];
  }
  return [t, m];
}

/** A number read from text. */
export interface TextAmount {
  neg: boolean;
  /** Digits with `.` as the decimal mark, no separators, at least one digit. */
  plain: string;
  /** `e3`, `E-05`, or empty. */
  exponent: string;
  percent: boolean;
  /** The currency sign or code beside it. */
  mark: CurrencyMark | null;
}

/** Reads one number whose decimal mark is `.` or, with `decimalComma`, `,`. `null` when it isn't one. */
export function readAmount(s: string, decimalComma: boolean): TextAmount | null {
  const both = s.includes('.') && s.includes(',');
  return readWithMark(s, both ? s.lastIndexOf(',') > s.lastIndexOf('.') : decimalComma);
}

/** `readAmount` by one mark only, even when both are there: what a value says about its column's mark (Rust
 *  `decimal_evidence`). */
export const readStrict = (s: string, decimalComma: boolean): TextAmount | null => readWithMark(s, decimalComma);

function readWithMark(s: string, decimalComma: boolean): TextAmount | null {
  let [t, mark] = stripMarks(s, null);
  let neg = false;
  if (t.length >= 2 && t.startsWith('(') && t.endsWith(')')) {
    neg = true;
    [t, mark] = stripMarks(t.slice(1, -1), mark);
  }
  if (/^[-+−‒–]/.test(t)) {
    if (neg) return null;
    neg = t[0] !== '+';
    [t, mark] = stripMarks(t.slice(1), mark);
  }
  let percent = false;
  if (t.endsWith('%')) [t, percent] = [trim(t.slice(0, -1)), true];
  else if (t.startsWith('%')) [t, percent] = [trim(t.slice(1)), true];
  const e = t.search(/[eE]/);
  const body = e < 0 ? t : t.slice(0, e);
  const exponent = e < 0 ? '' : t.slice(e);
  if (exponent && (!/^[eE][+-]?\d+$/.test(exponent) || !/^[\d.,]*$/.test(body))) return null;
  const plain = plainDecimal(body, decimalComma);
  return plain === null ? null : { neg, plain, exponent, percent, mark };
}

/** `1.200,50` (decimal comma) or `1,200.50` as `1200.50`. */
function plainDecimal(body: string, decimalComma: boolean): string | null {
  const at = body.indexOf(decimalComma ? ',' : '.');
  const whole = at < 0 ? body : body.slice(0, at);
  const frac = at < 0 ? '' : body.slice(at + 1);
  if (!DIGITS.test(frac) || (!whole && !frac)) return null;
  const int = ungroup(whole, decimalComma ? '.' : ',');
  return int === null ? null : !int ? `0.${frac}` : frac ? `${int}.${frac}` : int;
}

/** The digits of a whole number, its groups checked: the group mark, white space or apostrophes, one kind only. */
function ungroup(int: string, group: string): string | null {
  if (DIGITS.test(int)) return int;
  const kind = (c: string) => (c === group ? 0 : WS.test(c) ? 1 : c === "'" || c === '’' ? 2 : null);
  const sep = [...int].map(kind).find((k) => k !== null);
  if (sep === undefined) return null;
  const parts = [''];
  for (const c of int) {
    if (c >= '0' && c <= '9') parts[parts.length - 1] += c;
    else if (kind(c) === sep) parts.push('');
    else return null;
  }
  const head = parts[0];
  const last = parts[parts.length - 1];
  const middle = parts.slice(1, -1);
  const threes = head.length >= 1 && head.length <= 3 && middle.every((g) => g.length === 3);
  const lakhs = group === ',' && sep === 0 && head.length >= 1 && head.length <= 2 && middle.every((g) => g.length === 2);
  return parts.length > 1 && last.length === 3 && !head.startsWith('0') && (threes || lakhs) ? parts.join('') : null;
}

/** As a number (`45%` is 0.45). */
export function amountNumber(a: TextAmount): number | null {
  const n = Number(a.plain + a.exponent) / (a.percent ? 100 : 1);
  return Number.isFinite(n) ? (a.neg ? -n : n) : null;
}

/** As a stored amount of money: no percentages or exponents, 8 decimal places, below 10^15. */
export function amountMoney(a: TextAmount): string | null {
  if (a.percent || a.exponent) return null;
  const [int, frac = ''] = a.plain.split('.');
  if (frac.length > MONEY_MAX_SCALE) return null;
  const whole = int.replace(/^0+(?=\d)/, '') || '0';
  if (whole.length > 15) return null;
  const zero = /^0*$/.test(whole + frac);
  return `${a.neg && !zero ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** Reads `text` as money; `decimal` is the decimal mark. `null` when refused. */
export function parseMoneyText(text: string, decimal: '.' | ',' = '.'): string | null {
  const a = readAmount(text, decimal === ',');
  return a && amountMoney(a);
}

/** Reads `text` as a number; `decimal` is the decimal mark. `null` when refused. */
export function parseNumberText(text: string, decimal: '.' | ',' = '.'): number | null {
  const a = readAmount(text, decimal === ',');
  return a && amountNumber(a);
}
