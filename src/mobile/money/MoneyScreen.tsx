/**
 * Money: can I spend this? One figure with the month as a bar in the categories' own colours, what waits for a look,
 * the three places, and the next bills. Everything else is one named step away (calm plan §3).
 */
import { ArrowLeftRight, ChartLine, ChevronRight, Ellipsis, Landmark, ListChecks, PiggyBank, ReceiptText } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import type { Id } from '@/backend/types';
import { api } from '@/backend';
import { allSpending } from '@/features/finance/shared/definitions';
import { hueOf } from '@/charts/hue';
import { num, todayIso } from '@/features/finance/shared/format';
import { readKey, useAsync } from '@/features/finance/shared/hooks';
import { needsBalance } from '@/features/finance/MoneyHQ/ledger';
import { monthDays } from '@/features/finance/MoneyHQ/txnView';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, Empty, Icon, openCapture, openSheet, Row, RowsLoading, Screen, Section, type MenuAction } from '../kit';
import { preloadScreen } from '../nav/screens';
import { usePhoneNav } from '../nav/store';
import { BalanceSheet } from './BalanceSheet';
import { useMoneyBook, type MoneyBook } from './data';
import { comingUp, headline, monthBar, mostOver, restOfMonth, type Segment } from './figures';
import { clearFind } from './find';
import { day, Exact, Figure, Mark, monthName, Told, useEye, Whole } from './parts';

const MAC = 'On your Mac: import, rules, reconcile, debts, goals, forecast, tune up';

export default function MoneyScreen({ instanceId }: { instanceId: Id }) {
  const book = useMoneyBook(instanceId);
  const eye = useEye();
  const apps = useWorkspace((s) => s.lifeapps);
  const more = () => {
    const to = (appId: string, label: string, icon: MenuAction['icon']): MenuAction[] => {
      const id = apps.find((a) => a.appId === appId && !a.detached)?.id;
      return id ? [{ label, icon, onPress: () => usePhoneNav.getState().open({ t: 'app', instanceId: id }) }] : [];
    };
    actionSheet({ actions: [...to('portfolio', 'Investments', ChartLine), ...to('tax-organizer', 'Taxes', ReceiptText)], note: MAC, cancelLabel: 'Close' });
  };
  // The three doors and Review open without a wait.
  useEffect(() => {
    for (const tab of ['transactions', 'review', 'budget', 'accounts']) preloadScreen({ t: 'app', instanceId, tab });
  }, [instanceId]);

  const ready = book.ledger && book.overview ? { ledger: book.ledger, overview: book.overview } : null;
  return (
    <Screen title="Money" area="money" actions={[eye, { icon: Ellipsis, label: 'More', onPress: more }]} busy={!ready && !book.error}>
      {ready ? (
        <Body instanceId={instanceId} book={{ ...book, ...ready }} />
      ) : book.error ? (
        <Empty title="Money didn’t open" body={book.error} action={{ label: 'Try again', onPress: book.retry }} />
      ) : (
        <RowsLoading />
      )}
    </Screen>
  );
}

function Body({ instanceId, book }: { instanceId: Id; book: MoneyBook & { ledger: NonNullable<MoneyBook['ledger']>; overview: NonNullable<MoneyBook['overview']> } }) {
  const { ledger, overview } = book;
  const today = todayIso();
  const month = today.slice(0, 7);
  const head = headline(overview, today);
  const bills = useMemo(() => comingUp(overview, ledger.recurring, today), [overview, ledger, today]);
  const span = monthDays(month);
  const spentReq = { instanceId, ...span, by: 'category' as const };
  const spent = useAsync(() => api.finance.spendingBreakdown(spentReq), [instanceId, month, book.rev], { enabled: head.kind === 'spent', cacheKey: readKey('finance_spending_breakdown', spentReq) });

  if (!ledger.view.dbs.transactions) return <Empty title="Money’s records are missing" body="They may be in Trash, where you can restore them." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }) }} />;
  const currency = ledger.view.currency || overview.netWorth.currency;
  const go = (tab: string) => usePhoneNav.getState().open({ t: 'app', instanceId, tab });
  const counts = ledger.view.counts;
  if (counts.txns === 0) return <FirstSteps instanceId={instanceId} book={{ ledger }} currency={currency} go={go} />;

  const toReview = ledger.view.hasReviewed ? (counts.toReview ?? 0) : overview.uncategorized;
  const over = mostOver(overview);
  const tba = num(overview.toBeAssigned?.amount);
  const name = monthName(month);
  const { daysLeft, until } = restOfMonth(today);
  return (
    <>
      {head.kind === 'left' ? (
        head.amount < 0 ? (
          <Figure label={`Over budget in ${name}`} tone="over" line={daysLeft > 0 ? `The next month starts ${day(until)}` : undefined} picture={<MonthBar {...monthBar(overview, 0)} />}>
            <Told value={-head.amount} currency={currency} />
          </Figure>
        ) : (
          <Figure
            label={`Left to spend in ${name}`}
            line={
              head.perDay !== null ? (
                <>
                  <Whole value={head.perDay} currency={currency} /> a day until {day(until)}
                </>
              ) : (
                'For today'
              )
            }
            picture={<MonthBar {...monthBar(overview, head.amount)} />}
          >
            <Told value={head.amount} currency={currency} />
          </Figure>
        )
      ) : head.kind === 'assign' ? (
        <Figure label="To be assigned" tone={head.amount < 0 ? 'over' : undefined} line={head.amount < 0 ? 'More assigned than you have' : 'Give it to your categories in Budget'}>
          <Told value={head.amount} currency={currency} />
        </Figure>
      ) : (
        <Figure label={`Spent in ${name}`} line="Set a budget to see what is left">
          {spent.data ? <Told value={allSpending(spent.data)} currency={currency} /> : ' '}
        </Figure>
      )}

      {toReview > 0 ? (
        <button type="button" className="ph-money-ask" onClick={() => go('review')}>
          <Icon icon={ListChecks} />
          <span>{ledger.view.hasReviewed ? `${toReview} to review` : `${toReview} without a category`}</span>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
        </button>
      ) : null}

      <Section>
        <Row
          leading={<Icon icon={ArrowLeftRight} />}
          title="Transactions"
          chevron
          onPress={() => {
            clearFind();
            go('transactions');
          }}
        />
        <Row
          leading={<Icon icon={PiggyBank} />}
          title="Budget"
          detail={
            over ? (
              <>
                {over.name} <Whole value={over.amount} currency={currency} /> over
              </>
            ) : Math.abs(tba) >= 0.5 ? (
              <>
                <Whole value={tba} currency={currency} /> to assign
              </>
            ) : undefined
          }
          detailTone={over ? 'now' : undefined}
          chevron
          onPress={() => go('budget')}
        />
        <Row leading={<Icon icon={Landmark} />} title="Accounts" detail={ledger.accounts.some(needsBalance) ? 'Add your balance' : <Told value={num(overview.netWorth.amount)} currency={overview.netWorth.currency} />} chevron onPress={() => go('accounts')} />
      </Section>

      {bills.length ? (
        <Section title="Coming up">
          {bills.map((b) => {
            const rec = ledger.recurring.find((r) => r.id === b.rowId);
            return (
              <Row
                key={b.rowId + b.due}
                leading={<Mark color={rec?.categoryId ? ledger.cat.get(rec.categoryId)?.color : undefined} />}
                title={
                  <span className="ph-money-bill">
                    <span>{b.name}</span>
                    <span>{day(b.due)}</span>
                  </span>
                }
                label={`${b.name}, ${day(b.due)}`}
                detail={
                  <span className="ph-money-amt">
                    <Exact value={b.amount} currency={currency} />
                  </span>
                }
                onPress={() => usePhoneNav.getState().open({ t: 'row', id: b.rowId })}
              />
            );
          })}
        </Section>
      ) : null}
    </>
  );
}

/** This month, as wide as the money there was: each category's piece in its colour, then what is left. */
function MonthBar({ segments, left, total }: { segments: Segment[]; left: number; total: number }) {
  if (total <= 0 || !segments.length) return null;
  return (
    <div className="ph-money-bar" aria-hidden>
      {segments.map((s) => (
        <i key={s.key} data-c={hueOf(s.color) ?? 'slate'} style={share(s.amount / total)} />
      ))}
      {left > 0 ? <i data-left="" style={share(left / total)} /> : null}
    </div>
  );
}
const share = (part: number) => ({ flexGrow: part * 1000, flexBasis: 0 });

/** Nothing has been written down yet: what the account holds comes first, then the first expense. */
function FirstSteps({ instanceId, book, currency, go }: { instanceId: Id; book: { ledger: NonNullable<MoneyBook['ledger']> }; currency: string; go(tab: string): void }) {
  const open = book.ledger.accounts.filter((a) => !a.closed);
  const ask = open.find(needsBalance);
  const filled = open.find((a) => Math.abs(a.balance) > 0.004);
  // The places are there from the start: nobody has to answer first.
  const doors = (
    <Section>
      <Row leading={<Icon icon={PiggyBank} />} title="Budget" chevron onPress={() => go('budget')} />
      <Row leading={<Icon icon={Landmark} />} title="Accounts" detail={filled ? <Told value={filled.balance} currency={filled.currency || currency} /> : undefined} chevron onPress={() => go('accounts')} />
    </Section>
  );
  return (
    <>
      {!filled && ask ? (
        <Empty
          title={`What is in ${ask.name} today?`}
          body="Look it up in your bank’s app. Everything else starts from it."
          action={{ label: 'Enter the balance', onPress: () => openSheet((close) => <BalanceSheet instanceId={instanceId} account={ask} currency={currency} onClose={close} />) }}
        />
      ) : (
        <Empty title="Now write down what you spend" body="One amount and who it went to is enough. Money adds up the rest." action={{ label: 'Add an expense', onPress: () => openCapture('expense') }} />
      )}
      {doors}
    </>
  );
}
