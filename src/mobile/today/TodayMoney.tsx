/** Money on Today: what is left this month, the month as one bar, and at most one thing that needs a look. */
import { lazy, Suspense } from 'react';
import { restOfMonth } from '@/features/home/data';
import { dayText, formatDate, toDate } from '@/lib/dates';
import { Amount } from '@/ui/Amount';
import { Section } from '../kit';
import { usePhoneNav } from '../nav/store';
import { BudgetRow } from './BudgetRow';
import { noBudget } from './noBudget';
import { useMonth, type Glance } from './data';

const TodayBar = lazy(() => import('./TodayBar'));

/** Whole, but a small amount keeps its cents: $4.50 is not $5. */
const SMALL = 100;
const whole = (n: number, currency: string) => (Math.abs(n) < SMALL ? exact(String(n), currency) : <Amount value={{ amount: String(Math.round(Math.abs(n))), currency }} noCents />);
/** An alert names one exact amount; whole amounts stay whole. */
const exact = (n: string, currency: string) => {
  const cents = Math.round(Math.abs(Number(n)) * 100);
  return <Amount value={{ amount: (cents / 100).toFixed(2), currency }} noCents={cents % 100 === 0} />;
};

export default function TodayMoney({ glance, today }: { glance: Glance; today: string }) {
  const { g, instanceId } = glance;
  const month = useMonth(glance);
  const left = g.left === undefined ? null : Number(g.left);
  const open = (tab?: string) => usePhoneNav.getState().open({ t: 'app', instanceId, ...(tab ? { tab } : {}) });
  const { daysLeft, until } = restOfMonth(today);
  const a = g.alert;
  const alert = !a ? null : a.kind === 'over' ? (
    <button type="button" className="ph-today-alert" onClick={() => open('budget')}>
      {a.name} is <b>{exact(a.amount, g.currency)} over</b>
    </button>
  ) : (
    <button type="button" className="ph-today-alert" onClick={() => open()}>
      {a.name}, {exact(a.amount, g.currency)}, is due {!a.due || a.due === today ? 'today' : dayText(a.due, { weekday: 'long' })}
    </button>
  );
  const bare = noBudget(g);
  if (left === null && !alert && !bare)
    return (
      <Section>
        <BudgetRow instanceId={instanceId} />
      </Section>
    );
  return (
    <section className="ph-section" aria-label="Money">
      <button type="button" className="ph-today-money" onClick={() => open()}>
        {bare ? (
          <span className="ph-today-money-line">
            <b>{whole(Number(g.spent), g.currency)}</b>
            <span>spent in {dayText(today, { month: 'long' })}</span>
          </span>
        ) : left === null ? (
          <span className="ph-today-money-line">Set a budget to see what is left this month</span>
        ) : (
          <>
            <span className="ph-today-money-line">
              <b data-over={left < 0 ? '' : undefined}>{whole(left, g.currency)}</b>
              <span>
                {left < 0 ? (
                  `over budget in ${dayText(today, { month: 'long' })}`
                ) : daysLeft > 0 ? (
                  <>
                    left, {whole(Math.floor(left / daysLeft), g.currency)} a day until {formatDate(toDate(until))}
                  </>
                ) : (
                  'left for today'
                )}
              </span>
            </span>
            <span className="ph-today-bar" aria-hidden>
              {month && left !== null ? (
                <Suspense fallback={null}>
                  <TodayBar month={month} left={left} />
                </Suspense>
              ) : null}
            </span>
          </>
        )}
      </button>
      {alert}
    </section>
  );
}
