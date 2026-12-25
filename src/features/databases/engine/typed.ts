/** Typing numbers in the person's own format: which decimal mark they use, and stored values written with it. */
import { formatNumber, numberFormat } from '@/lib/format';

/** The decimal mark of the format setting (`,` in de-DE, fr-FR, …). */
export function typedDecimal(): '.' | ',' {
  return numberFormat({}).formatToParts(1.5).find((p) => p.type === 'decimal')?.value === ',' ? ',' : '.';
}

/** A stored number (`1234.5`) as it is typed: the person's decimal mark, no grouping, so it reads back unchanged. */
export function toTyped(plain: string | number): string {
  const s = String(plain);
  return typedDecimal() === ',' ? s.replace('.', ',') : s;
}

/** Two examples for a refused value, written the way that would be accepted: "1.234,5 or −12". */
export function typedExamples(money: boolean): string {
  return `${formatNumber(1234.5, money ? { minimumFractionDigits: 2 } : {})} or ${formatNumber(-12)}`;
}
