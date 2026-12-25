/** Choose a category: the likely ones first, then every category in its group. */
import { Check as CheckIcon } from 'lucide-react';
import { useMemo } from 'react';
import type { Id } from '@/backend/types';
import { isIncomeGroup } from '@/backend/figures';
import type { Category } from '@/features/finance/MoneyHQ/ledger';
import { haptic, Icon, PhoneSheet, Row, Section } from '../kit';
import { Mark } from './parts';

export interface CategorySheetProps {
  categories: readonly Category[];
  value: Id | null;
  /** Money coming in: the income categories come first. */
  income: boolean;
  onPick(id: Id | null): void;
  onClose(): void;
}

export function CategorySheet({ categories, value, income, onPick, onClose }: CategorySheetProps) {
  const groups = useMemo(() => {
    const m = new Map<string, Category[]>();
    for (const c of categories) m.set(c.group, [...(m.get(c.group) ?? []), c]);
    return [...m.entries()].sort(([a], [b]) => (isIncomeGroup(a) === isIncomeGroup(b) ? 0 : isIncomeGroup(a) === income ? -1 : 1));
  }, [categories, income]);
  const pick = (id: Id | null) => {
    haptic('tick');
    onClose();
    if (id !== value) onPick(id);
  };
  return (
    <PhoneSheet open onClose={onClose} title="Category" area="money" detents={['medium', 'large']}>
      {groups.map(([g, list]) => (
        <Section key={g} title={g}>
          {list.map((c) => (
            <Row key={c.id} leading={<Mark color={c.color} />} title={c.name} label={c.id === value ? `${c.name}, chosen` : undefined} trailing={c.id === value ? <Icon icon={CheckIcon} /> : undefined} onPress={() => pick(c.id)} />
          ))}
        </Section>
      ))}
      {value ? (
        <Section>
          <Row leading={<Mark />} title="No category" onPress={() => pick(null)} />
        </Section>
      ) : null}
    </PhoneSheet>
  );
}
