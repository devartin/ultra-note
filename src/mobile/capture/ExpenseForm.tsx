/** An expense: the figure first, who it was paid to, and the six categories used most. It takes the place of the field. */
import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Id } from '@/backend/types';
import { currencySymbol } from '@/lib/format';
import { currencyDecimals } from '@/lib/money';
import { selectBaseCurrency, useSettings } from '@/stores/settings';
import { AmountField, TextField } from '../kit/Fields';
import { actionSheet } from '../kit/overlays';
import { keepFocus } from '../tasks/DayChoices';
import type { MoneySetup } from './money';
import type { Expense } from './read';

const CHIPS = 6;

export interface ExpenseFormProps {
  value: Expense;
  onChange(next: Partial<Expense>): void;
  setup: MoneySetup | null | false;
  /** Return in "Paid to". */
  onReturn(): void;
  amountRef: React.Ref<HTMLInputElement>;
}

export function ExpenseForm({ value, onChange, setup, onReturn, amountRef }: ExpenseFormProps) {
  const base = useSettings(selectBaseCurrency);
  const currency = (setup && setup.target.currency) || base;
  const names = useMemo(() => new Map((setup ? setup.target.categories : []).map((c) => [c.id, c.name] as const)), [setup]);
  const order = setup ? (value.income ? setup.in : setup.out) : [];
  // The one chosen from "All" stands with the others until another is chosen.
  const top = order.slice(0, CHIPS);
  const shown = value.category && !top.includes(value.category) && names.has(value.category) ? [value.category, ...top.slice(0, CHIPS - 1)] : top;
  const row = useRef<HTMLDivElement>(null);
  // Chosen from "All", far to the right: the row comes back to the one that was chosen.
  useLayoutEffect(() => {
    const el = row.current;
    const on = el?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!el || !on) return;
    const gap = 20;
    const left = on.offsetLeft - gap;
    const right = on.offsetLeft + on.offsetWidth + gap - el.clientWidth;
    if (el.scrollLeft > left || el.scrollLeft < right) el.scrollLeft = left;
  }, [value.category]);
  const pick = (id: Id) => onChange({ category: id === value.category ? null : id });

  const rest = setup ? setup.target.categories.map((c) => c.id).filter((id) => !order.includes(id)) : [];
  const all = () =>
    actionSheet({
      title: 'Category',
      actions: [
        ...[...order, ...rest].map((id) => ({ label: names.get(id) || 'Untitled', onPress: () => onChange({ category: id }) })),
        ...(value.category ? [{ label: 'No category', onPress: () => onChange({ category: null }) }] : []),
      ],
    });

  return (
    <div className="ph-capture-expense">
      <AmountField hero label={value.income ? 'Amount that came in' : 'Amount'} symbol={currencySymbol(currency)} decimals={currencyDecimals(currency)} value={value.amount} onChange={(amount) => onChange({ amount })} autoFocus inputRef={amountRef} />
      <TextField label={value.income ? 'From' : 'Paid to'} value={value.payee} onChange={(payee) => onChange({ payee })} placeholder={value.income ? 'Client or employer' : 'Shop or person'} autoCapitalize="words" enter="next" onEnter={onReturn} />
      {/* The row keeps its height while Money is read, so nothing under it moves. */}
      <div ref={row} className="ph-capture-cats ph-chips" role="radiogroup" aria-label="Category" {...keepFocus}>
        {shown.map((id) => (
          <button key={id} type="button" className="ph-chip" role="radio" aria-checked={id === value.category} onClick={() => pick(id)}>
            {names.get(id) || 'Untitled'}
          </button>
        ))}
        {order.length > CHIPS ? (
          <button type="button" className="ph-chip" aria-label="All categories" onClick={all}>
            All
          </button>
        ) : null}
      </div>
    </div>
  );
}
