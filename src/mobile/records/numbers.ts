/** Numbers typed into a record, in the person's own format. The same reading as the desktop's cells. Pure. */
import type { CellValue, Property } from '@/backend/types';
import { moneyCurrency, numberConfig } from '@/features/databases/engine/format';
import { amountMoney, amountNumber, markCurrency, readAmount } from '@/features/databases/engine/moneyText';
import { toTyped, typedDecimal } from '@/features/databases/engine/typed';

/** The value as it is typed: a percent without its sign, the person's decimal mark, no grouping. */
export function typedOf(cell: CellValue | undefined, p: Property): string {
  if (cell?.t === 'money') return cell.v ? toTyped(cell.v) : '';
  if (cell?.t === 'progress') return cell.v === null ? '' : toTyped(+(cell.v * 100).toFixed(4));
  if (cell?.t !== 'number' || cell.v === null) return '';
  return toTyped(numberConfig(p).format === 'percent' ? +(cell.v * 100).toFixed(6) : cell.v);
}

/** What was typed as a value; an empty field clears it; `null` when it is no number. */
export function readTyped(text: string, p: Property, cell: CellValue | undefined): CellValue | null {
  const t = text.trim();
  if (p.type === 'money') {
    const cur = moneyCurrency(p, cell);
    if (!t) return { t: 'money', v: null, cur };
    const a = readAmount(t, typedDecimal() === ',');
    const v = a && amountMoney(a);
    if (!a || v === null) return null;
    const typed = markCurrency(a.mark ?? null, [cur]) ?? cur;
    return typed === cur || p.config.perRowCurrency ? { t: 'money', v, cur: typed } : null;
  }
  const kind = p.type === 'progress' ? 'progress' : 'number';
  if (!t) return { t: kind, v: null };
  const percent = kind === 'progress' || numberConfig(p).format === 'percent';
  const a = readAmount(t, typedDecimal() === ',');
  const n = a && amountNumber(percent ? { ...a, percent: false } : a);
  if (n === null) return null;
  if (!percent) return { t: 'number', v: n };
  const share = +(n / 100).toPrecision(15);
  return kind === 'progress' ? { t: 'progress', v: Math.min(1, Math.max(0, share)) } : { t: 'number', v: share };
}

/** The decimal pad has no minus: one key turns the sign. */
export const flipSign = (text: string): string => (/^\s*[-−]/.test(text) ? text.replace(/^\s*[-−]\s*/, '') : `-${text.trimStart()}`);
