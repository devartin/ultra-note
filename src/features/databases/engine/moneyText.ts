/**
 * An amount of money the way a person writes it (Rust `cells::parse_money_text`, fix round 5 r5-db-moneyparse): the
 * desktop app's table import, the browser preview's (src/backend/mock/lib/tableImport.ts) and typing into a money cell
 * all read money with these rules, so `(12)` is −12 everywhere and `1e3` is refused everywhere rather than stored as 13.
 *
 * - Currency signs (`$`, `£`, `¤`, `¥` and the Currency Symbols block: `€`, `₹`, `₽`, …) and white space anywhere are
 *   ignored: `$ 1 234` is 1234.
 * - `(12)` is negative; so is a leading `-` (or `−`, `‒`, `–`); a leading `+` is positive. A sign inside brackets is
 *   refused.
 * - The decimal mark is `.` and commas group the whole part in threes (`1,234.50`). Typing in a locale whose decimal
 *   mark is a comma swaps the two (`1.234,50`).
 * - Anything else (`1e3`, `12abc`, `5%`, `1,23`) is refused: `null`.
 *
 * The result is `check_money`'s: at most 8 decimal places, below 10^15, written with the scale it was written with,
 * leading zeros dropped and no sign on zero.
 */

const MONEY_MAX_SCALE = 8;

const isCurrencySign = (c: string) => c === '$' || c === '£' || c === '¤' || c === '¥' || (c >= '₠' && c <= '⃏');
const WHITE = /\p{White_Space}/u;
const DIGITS = /^\d*$/;

/** `check_money` on a plain decimal (`-1234.50`): the stored string, or `null` past 8 places or 10^15. */
function checkPlain(neg: boolean, int: string, frac: string): string | null {
  if (frac.length > MONEY_MAX_SCALE) return null;
  const whole = int.replace(/^0+(?=\d)/, '') || '0';
  if (whole.length > 15) return null;
  const zero = /^0*$/.test(whole + frac);
  return `${neg && !zero ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** Reads `text` as money; `decimal` is the decimal mark (`,` swaps the roles of `.` and `,`). `null` when refused. */
export function parseMoneyText(text: string, decimal: '.' | ',' = '.'): string | null {
  let t = '';
  for (const ch of text) {
    if (WHITE.test(ch) || isCurrencySign(ch)) continue;
    const c = ch === '−' || ch === '‒' || ch === '–' ? '-' : ch;
    // In a comma-decimal locale `.` groups and `,` is the decimal mark: read it as the other way round.
    t += decimal === ',' ? (c === '.' ? ',' : c === ',' ? '.' : c) : c;
  }
  let neg = false;
  let body = t;
  if (body.length >= 2 && body.startsWith('(') && body.endsWith(')')) {
    neg = true;
    body = body.slice(1, -1);
  }
  if (body.startsWith('-') || body.startsWith('+')) {
    if (neg) return null;
    neg = body.startsWith('-');
    body = body.slice(1);
  }
  const at = body.indexOf('.');
  const int = at < 0 ? body : body.slice(0, at);
  const frac = at < 0 ? '' : body.slice(at + 1);
  const grouped = (x: string) => {
    const [head, ...rest] = x.split(',');
    return head.length >= 1 && head.length <= 3 && DIGITS.test(head) && rest.every((g) => g.length === 3 && DIGITS.test(g));
  };
  const intOk = int.includes(',') ? grouped(int) : DIGITS.test(int);
  if (!intOk || !DIGITS.test(frac) || (!int && !frac)) return null;
  return checkPlain(neg, int.replace(/,/g, ''), frac);
}
