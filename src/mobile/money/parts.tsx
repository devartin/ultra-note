/** What the Money, Investments, Markets and Taxes screens are made of: a figure with its words, amounts, colour marks. */
import { Eye, EyeOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { hueOf } from '@/charts/hue';
import { Amount } from '@/ui/Amount';
import { toMoney } from '@/features/finance/shared/format';
import { formatDate, formatDayLabel } from '@/lib/dates';
import { usePrivacy } from '@/stores/privacy';
import type { NavAction } from '../kit';
import './money.css';

/** The one figure of a screen: what it is, the number, one sentence, and at most one picture under it. */
export function Figure({ label, children, tone, line, picture }: { label: ReactNode; children: ReactNode; tone?: 'over'; line?: ReactNode; picture?: ReactNode }) {
  return (
    <div className="ph-money-hero">
      <p className="ph-money-label">{label}</p>
      <p className="ph-money-figure" data-tone={tone}>
        {children}
      </p>
      {line ? <p className="ph-money-line">{line}</p> : null}
      {picture}
    </div>
  );
}

/** An amount in whole units (headlines, budgets, balances at a glance), hidden with Hide numbers. */
export function Whole({ value, currency, signed }: { value: number; currency?: string; signed?: boolean }) {
  return <Amount value={toMoney(value, currency || undefined)} noCents signed={signed} />;
}

/** One figure that stands for itself: whole, but under a hundred it keeps its cents, so $4.50 never reads as $5. */
export function Told({ value, currency }: { value: number; currency?: string }) {
  return Math.abs(value) < 100 ? <Exact value={value} currency={currency} /> : <Whole value={value} currency={currency} />;
}

/** An exact amount; without cents when there are none ("$2,150", "$17.99"). */
export function Exact({ value, currency, always }: { value: number; currency?: string; always?: boolean }) {
  return <Amount value={toMoney(value, currency || undefined)} noCents={!always && Math.abs(value * 100 - Math.round(value) * 100) < 0.5} />;
}

/** One transaction's amount: money in is green with a plus, money out is plain. */
export function TxnAmount({ value, currency }: { value: number; currency?: string }) {
  return (
    <span className="ph-money-amt" data-in={value > 0 ? '' : undefined}>
      <Amount value={toMoney(value, currency || undefined)} signed={value > 0} align="end" />
    </span>
  );
}

/** A small square in a category's own colour (`color` is the name it is stored with). */
export function Mark({ color }: { color?: string }) {
  return <i className="ph-money-mark" data-c={color ? (hueOf(color) ?? 'slate') : 'none'} aria-hidden />;
}

/** The eye in the nav bar: hides every amount in the app, or shows them again. */
export function useEye(): NavAction {
  const hidden = usePrivacy((s) => s.hidden);
  return { icon: hidden ? EyeOff : Eye, label: hidden ? 'Show numbers' : 'Hide numbers', onPress: () => usePrivacy.getState().toggleHidden() };
}

/** "Dec 1", "26/11/2026": the date the way the person set it. */
export const day = (iso: string): string => formatDate(iso);
/** "Today", "Yesterday", else the weekday and date ("Mon, Nov 23"). */
export function dayHead(iso: string): string {
  const near = formatDayLabel(iso);
  if (near === 'Today' || near === 'Yesterday' || near === 'Tomorrow') return near;
  const [y, m, d] = iso.split('-').map(Number);
  return `${new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short' })}, ${formatDate(iso)}`;
}
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long' });
}
