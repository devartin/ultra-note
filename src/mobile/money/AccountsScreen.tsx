/**
 * Accounts: what do I have, what do I owe? Net worth with its month and its year (the one chart in Money), then every
 * account with what is in it. Press one for its balance and its transactions.
 */
import { ArrowLeftRight, Ellipsis, PencilLine } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '@/backend';
import type { FinanceOverview, Id } from '@/backend/types';
import { ACCOUNT_TYPE_LABEL, DEBT_TYPES, needsBalance, type Account } from '@/features/finance/MoneyHQ/ledger';
import { fmtPct, fmtWhole, num } from '@/features/finance/shared/format';
import { readKey, useAsync } from '@/features/finance/shared/hooks';
import { usePrivacy } from '@/stores/privacy';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, Empty, Fact, MoreRow, openSheet, PhoneButton, PhoneSheet, Row, RowsLoading, Screen, Section } from '../kit';
import { usePhoneNav } from '../nav/store';
import { BalanceSheet } from './BalanceSheet';
import { useMoneyBook, type LedgerView } from './data';
import { showTransactions } from './find';
import { day, Exact, Figure, Told, useEye, Whole } from './parts';
import { Trend } from './Trend';

const YEAR = '1y' as const;
/** Kinds in the order people look for them: what can be spent first, what is owed last. */
const ORDER = ['checking', 'cash', 'savings', 'investment', 'other_asset'];
const rank = (a: Account) => (DEBT_TYPES.has(a.type) ? 20 : (ORDER.indexOf(a.type) + 1 || 10));

export default function AccountsScreen({ instanceId }: { instanceId: Id }) {
  const book = useMoneyBook(instanceId);
  const eye = useEye();
  const { ledger, overview } = book;
  const more = () => actionSheet({ actions: [{ label: 'Transactions', icon: ArrowLeftRight, onPress: () => showTransactions({}, instanceId) }], note: 'On your Mac: add an account, reconcile, debts, goals', cancelLabel: 'Close' });
  return (
    <Screen title="Accounts" actions={[eye, { icon: Ellipsis, label: 'More', onPress: more }]} busy={!(ledger && overview) && !book.error}>
      {ledger && overview ? (
        <Body instanceId={instanceId} ledger={ledger} overview={overview} rev={book.rev} />
      ) : book.error ? (
        <Empty title="Your accounts didn’t load" body={book.error} action={{ label: 'Try again', onPress: book.retry }} />
      ) : (
        <RowsLoading />
      )}
    </Screen>
  );
}

function Body({ instanceId, ledger, overview, rev }: { instanceId: Id; ledger: LedgerView; overview: FinanceOverview; rev: number }) {
  const base = overview.netWorth.currency || ledger.view.currency;
  const req = { instanceId, range: YEAR };
  const series = useAsync(() => api.finance.networthSeries(req), [instanceId, rev], { cacheKey: readKey('finance_networth_series', req) });
  const hidden = usePrivacy((s) => s.hidden);
  const [at, setAt] = useState<number | null>(null);
  const [closedToo, setClosedToo] = useState(false);

  const invested = overview.investments ? num(overview.investments.amount) : null;
  const firstInvestment = ledger.accounts.find((a) => a.type === 'investment' && !a.closed)?.id;
  /** The Investments app values these accounts together; the total is on the first one, as on the Mac. */
  const worth = (a: Account): number | null => (a.type === 'investment' && invested !== null ? (a.id === firstInvestment ? invested : null) : a.balance);
  const open = useMemo(() => ledger.accounts.filter((a) => !a.closed).sort((a, b) => rank(a) - rank(b)), [ledger.accounts]);
  const have = open.filter((a) => !DEBT_TYPES.has(a.type));
  const owe = open.filter((a) => DEBT_TYPES.has(a.type));
  const closed = ledger.accounts.filter((a) => a.closed);

  if (!ledger.accounts.length) return <Empty title="No accounts yet" body="Accounts are added on your Mac: Money, Accounts, Add an account." />;

  // The sum of what was spent is not what somebody has: no total before every account has its balance.
  const unknown = open.filter(needsBalance);
  const s = series.data;
  const read = s && at !== null ? { t: s.t[at], net: s.net[at] } : null;
  const moved = num(overview.netWorthDelta30d.amount);
  const row = (a: Account) => {
    const v = worth(a);
    const code = a.currency || base;
    return (
      <Row
        key={a.id}
        title={a.name}
        detail={v === null ? 'In the total above' : needsBalance(a) ? 'Enter the balance' : <Told value={DEBT_TYPES.has(a.type) ? 0 - v : v} currency={code} />}
        onPress={() => openSheet((close) => <AccountSheet instanceId={instanceId} id={a.id} value={v} base={base} onClose={close} />)}
      />
    );
  };
  return (
    <>
      <Figure
        label={read ? `Net worth on ${day(read.t)}` : 'Net worth'}
        line={
          unknown.length ? (
            `Enter what is in ${unknown.length === 1 ? unknown[0].name : 'your accounts'}, and it adds up here.`
          ) : Math.abs(moved) >= 0.5 ? (
            <>
              <Whole value={moved} currency={base} signed /> in 30 days
            </>
          ) : (
            'About the same as 30 days ago'
          )
        }
        picture={
          unknown.length ? null : s && s.net.length > 1 ? (
            <Trend
              values={s.net}
              from={day(s.t[0])}
              to="Today"
              at={at}
              onRead={hidden ? undefined : setAt}
              summary={hidden ? 'Net worth over the last year' : `Net worth over the last year, from ${fmtWhole(s.net[0], { currency: base })} to ${fmtWhole(s.net[s.net.length - 1], { currency: base })}`}
            />
          ) : s || series.error ? null : (
            // The line keeps its place while it is on its way.
            <div className="ph-money-trend" aria-hidden>
              <div className="ph-money-plot" />
            </div>
          )
        }
      >
        {unknown.length ? 'Not known yet' : <Told value={read ? read.net : num(overview.netWorth.amount)} currency={base} />}
      </Figure>
      {have.length ? <Section title={owe.length ? 'What you have' : undefined}>{have.map(row)}</Section> : null}
      {owe.length ? <Section title="What you owe">{owe.map(row)}</Section> : null}
      {closed.length ? closedToo ? <Section title="Closed">{closed.map(row)}</Section> : <MoreRow onPress={() => setClosedToo(true)}>{closed.length === 1 ? '1 closed account' : `${closed.length} closed accounts`}</MoreRow> : null}
    </>
  );
}

/** One account: what is in it, what the bank has seen of it, and its transactions. */
function AccountSheet({ instanceId, id, value, base, onClose }: { instanceId: Id; id: Id; value: number | null; base: string; onClose(): void }) {
  const { ledger } = useMoneyBook(instanceId);
  const portfolio = useWorkspace((s) => s.lifeapps.find((a) => a.appId === 'portfolio' && !a.detached)?.id);
  const a = ledger?.acct.get(id);
  if (!a) return null;
  const debt = DEBT_TYPES.has(a.type);
  const code = a.currency || base;
  const valued = a.type === 'investment' && value !== a.balance;
  const now = valued ? value : a.balance;
  const pending = Math.abs(a.balance - a.cleared) >= 0.005;
  // Not again when the account is named after it ("Checking", "Auto Loan").
  const type = ACCOUNT_TYPE_LABEL[a.type] ?? '';
  const kind = a.name.toLowerCase().includes(type.toLowerCase()) ? '' : type;
  return (
    <PhoneSheet
      open
      onClose={onClose}
      title={a.name}
      footer={
        <PhoneButton
          onPress={() => {
            onClose();
            if (valued && portfolio) usePhoneNav.getState().open({ t: 'app', instanceId: portfolio });
            else showTransactions({ accountId: a.id }, instanceId);
          }}
        >
          {valued && portfolio ? 'See investments' : 'See transactions'}
        </PhoneButton>
      }
    >
      <Figure label={[debt ? 'Owed now' : valued ? 'All investment accounts' : 'In it now', kind].filter(Boolean).join(', ')}>{now === null ? 'In your investments' : <Exact value={debt ? 0 - now : now} currency={code} always />}</Figure>
      <div className="ph-money-form">
        <Section>
          {valued || !pending ? null : <Fact label="Cleared by the bank" value={<Exact value={debt ? 0 - a.cleared : a.cleared} currency={code} always />} />}
          {a.limit ? <Fact label="Limit" value={<Whole value={a.limit} currency={code} />} /> : null}
          {a.apr ? <Fact label="Interest" value={`${fmtPct(a.apr / 100, 2)} a year`} /> : null}
          {a.reconciled ? <Fact label="Last checked" value={day(a.reconciled)} /> : null}
          {!valued && needsBalance(a) ? (
            <Row title={debt ? 'Enter what you owe today' : 'Enter what is in it today'} trailing={<PencilLine size={18} strokeWidth={1.75} aria-hidden />} onPress={() => openSheet((close) => <BalanceSheet instanceId={instanceId} account={a} currency={base} onClose={close} />)} />
          ) : null}
        </Section>
      </div>
    </PhoneSheet>
  );
}
