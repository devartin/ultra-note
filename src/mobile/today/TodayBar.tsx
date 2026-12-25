/** The pieces of the month's bar, each in its category's colour. It comes a moment after the figure, with Money's arithmetic. */
import { useMemo, type CSSProperties } from 'react';
import type { FinanceOverview } from '@/backend/types';
import { hue } from '@/charts/hue';
import { monthBar } from '../money/figures';

export default function TodayBar({ month, left }: { month: FinanceOverview; left: number }) {
  const bar = useMemo(() => monthBar(month, left), [month, left]);
  return bar.segments.map((s) => <i key={s.key} style={{ '--w': `${(s.amount / bar.total) * 100}%`, '--c': hue(s.color) } as CSSProperties} />);
}
