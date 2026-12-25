/** Currency formats for the Currency key, ⌘⇧4 and the format menu: the workspace's own currency, not always dollars. */

/** How a currency is written in front of a number ("€", "CA$"; its code when it has no sign) and its usual decimals. */
function currencyParts(code: string): { sign: string; digits: number } {
  try {
    const f = new Intl.NumberFormat('en-US', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });
    const sign = f.formatToParts(0).find((p) => p.type === 'currency')?.value ?? code;
    return { sign: /^[A-Z]{3}$/.test(sign) ? `${sign} ` : sign, digits: f.resolvedOptions().maximumFractionDigits ?? 2 };
  } catch {
    return { sign: `${code} `, digits: 2 };
  }
}

/** The sign as a number format writes it: `$` as it is, anything else in quotes. */
export function currencySign(code: string): string {
  const { sign } = currencyParts(code);
  return sign === '$' ? '$' : `"${sign.replace(/"/g, '')}"`;
}

/** `$#,##0.00`, `"€"#,##0.00`, `"¥"#,##0` … (`decimals` left out: as the currency is usually written). */
export function currencyFormat(code: string, decimals?: number): string {
  const n = decimals ?? currencyParts(code).digits;
  return `${currencySign(code)}#,##0${n ? `.${'0'.repeat(n)}` : ''}`;
}

/** The Percent key, the menu and the shortcut: one format, so 6.5% never reads 7%. */
export const PERCENT_FORMAT = '0.00%';

/** Is this a currency format, in any currency? */
export function isCurrencyFormat(fmt: string | undefined): boolean {
  if (!fmt) return false;
  const code = fmt.replace(/\[\$-[^\]]*\]/g, '');
  return /[$€£¥₹₩₽₺₪฿₫₴₦₱]|"[A-Z]{3} ?"/.test(code);
}

/** Text sizes offered in the toolbar (px at the grid's scale; Normal is the default and stores nothing). */
export const TEXT_SIZES: { label: string; size: number | null }[] = [
  { label: 'Small', size: 11 },
  { label: 'Normal', size: null },
  { label: 'Large', size: 16 },
  { label: 'Title', size: 20 },
];
