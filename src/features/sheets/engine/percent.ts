/** Percent cells show and take percentages. Kept apart from the engine: the desktop grid uses these too. */
import { numToText, parseNumberText } from './values';

/** The bare characters of a number format: quoted text, escapes and `[…]` left out. */
export const bareFormat = (code: string): string => code.replace(/"[^"]*"|\[[^\]]*\]|[\\_*]./g, '');

export const isPercentFormat = (code: string | undefined): boolean => !!code && bareFormat(code).includes('%');

/** A percent cell's number as it is typed: 0.0625 is "6.25%". */
export const percentText = (n: number): string => `${numToText(Number((n * 100).toPrecision(15)))}%`;

/** Text put into a cell by someone who sees a percentage there: a plain number is that many percent. */
export function percentEntry(text: string, numFmt: string | undefined): string {
  const t = text.trim();
  return isPercentFormat(numFmt) && /^[+-]?[\d,]*\.?\d+$/.test(t) && parseNumberText(t) ? `${t}%` : text;
}
