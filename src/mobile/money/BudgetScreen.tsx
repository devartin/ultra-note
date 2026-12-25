/**
 * Budget: what is left where. The month's own figure, then one line a category: its name, what is left of it, and a bar in
 * its colour. Press one to change what it gets this month and to see where it went.
 */
import { ArrowLeftRight, ChevronRight, Ellipsis } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '@/backend';
import type { Id } from '@/backend/types';
import { amountStr } from '@/features/finance/MoneyHQ/ledger';
import { toCover, undoOf, type Assignment } from '@/features/finance/MoneyHQ/budgetActions';
import { num, todayIso } from '@/features/finance/shared/format';
import { readKey, useAsync } from '@/features/finance/shared/hooks';
import { hueOf } from '@/charts/hue';
import { currencySymbol } from '@/lib/format';
import { currencyDecimals } from '@/lib/money';
import { notify } from '@/stores/toasts';
import { actionSheet, AmountField, Empty, Fact, haptic, openSheet, PhoneSheet, Row, RowsLoading, Screen, Section } from '../kit';
import { useMoneyBook } from './data';
import { budgetBar, budgetGroups, budgetHeadline, restOfMonth, type BudgetRowView } from './figures';
import { showTransactions } from './find';
import { Exact, Figure, Mark, monthName, useEye, Whole } from './parts';

const EPS = 0.004;

export default function BudgetScreen({ instanceId }: { instanceId: Id }) {
  const book = useMoneyBook(instanceId);
  const eye = useEye();
  const month = todayIso().slice(0, 7);
  const req = { instanceId, month };
  const bm = useAsync(() => api.finance.budgetMonth(req), [instanceId, month, book.rev], { cacheKey: readKey('finance_budget_month', req) });
  const { ledger } = book;
  const groups = useMemo(() => (bm.data && ledger ? budgetGroups(bm.data, ledger.categories) : null), [bm.data, ledger]);
  const rows = useMemo(() => groups?.flatMap((g) => g.rows) ?? [], [groups]);
  const error = book.error ?? (bm.data ? null : bm.error);
  const currency = bm.data?.currency || ledger?.view.currency || '';

  const write = async (items: Assignment[]) => {
    await api.finance.budgetAssignMany({ instanceId, month, items });
    bm.reload();
    book.retry();
  };
  /** Saves amounts and offers to put back what was there. */
  const assign = async (items: Assignment[], said: string): Promise<boolean> => {
    const back = undoOf(rows, items);
    try {
      await write(items);
      notify.undo(said, () => write(back));
      return true;
    } catch (e) {
      notify.fromError(e, 'Couldn’t change the budget');
      return false;
    }
  };

  const head = bm.data ? budgetHeadline(bm.data) : null;
  /** Without "to assign" a category nobody gave an amount has no limit to be over. */
  const unset = (r: BudgetRowView) => head?.kind === 'left' && Math.abs(r.assigned) <= EPS && r.carry <= EPS;
  /** As on the Mac: neither income nor a plan this month, so there is nothing to have left of. */
  const noIncome = head?.kind === 'left' && !!bm.data && bm.data.leftToSpend === undefined;
  const short = toCover(rows.filter((r) => !unset(r)));
  const more = () =>
    actionSheet({
      actions: [
        ...(short.length ? [{ label: short.length === 1 ? 'Cover the one that is over' : `Cover the ${short.length} that are over`, onPress: () => void assign(short, short.length === 1 ? 'Covered 1 category' : `Covered ${short.length} categories`) }] : []),
        { label: `${monthName(month)}’s transactions`, icon: ArrowLeftRight, onPress: () => showTransactions({ month }, instanceId) },
      ],
      note: 'On your Mac: categories, targets, other months, change plan',
      cancelLabel: 'Close',
    });

  return (
    <Screen title="Budget" actions={[eye, { icon: Ellipsis, label: 'More', onPress: more }]} busy={!groups && !error}>
      {groups && head ? (
        rows.length ? (
          <>
            {head.kind === 'assign' ? (
              <Figure label={head.amount < -EPS ? 'Assigned more than you have' : `To assign in ${monthName(month)}`} tone={head.amount < -EPS ? 'over' : undefined} line={head.amount > EPS ? 'Press a category to give it some.' : head.amount < -EPS ? 'Take some back from a category.' : 'Every bit has a place.'}>
                <Whole value={Math.abs(head.amount)} currency={currency} />
              </Figure>
            ) : noIncome ? (
              <Figure label={`Set aside in ${monthName(month)}`} line="Press a category to plan an amount.">
                <Whole value={num(bm.data?.totals?.assigned)} currency={currency} />
              </Figure>
            ) : (
              <Figure label={head.amount < -EPS ? `Over budget in ${monthName(month)}` : `Left to spend in ${monthName(month)}`} tone={head.amount < -EPS ? 'over' : undefined} line={daysWords(todayIso())}>
                <Whole value={Math.abs(head.amount)} currency={currency} />
              </Figure>
            )}
            {groups.map((g, i) => (
              // What the figures are, said once.
              <Section key={g.group} title={g.group} note={i ? undefined : 'Left'}>
                {g.rows.map((r) => (
                  <Line
                    key={r.id}
                    r={r}
                    none={unset(r)}
                    currency={currency}
                    onPress={() => openSheet((close) => <CategoryBudget r={r} none={unset(r)} month={month} currency={currency} instanceId={instanceId} onAssign={assign} onClose={close} />)}
                  />
                ))}
              </Section>
            ))}
          </>
        ) : (
          <Empty title="No categories yet" body="Categories are made on your Mac: Money, Budget, Add category." />
        )
      ) : error ? (
        <Empty
          title="The budget didn’t load"
          body={error}
          action={{
            label: 'Try again',
            onPress: () => {
              book.retry();
              bm.reload();
            },
          }}
        />
      ) : (
        <RowsLoading count={9} />
      )}
    </Screen>
  );
}

const daysWords = (today: string): string => {
  const { daysLeft } = restOfMonth(today);
  return daysLeft === 0 ? 'Last day of the month' : daysLeft === 1 ? '1 day to go' : `${daysLeft} days to go`;
};

function Line({ r, none, currency, onPress }: { r: BudgetRowView; none: boolean; currency: string; onPress(): void }) {
  const bar = budgetBar(r);
  const over = !none && bar.tone === 'over';
  return (
    <button type="button" className="ph-money-budget" onClick={onPress}>
      <span>{r.name}</span>
      <span data-tone={over ? 'over' : none || r.available <= EPS ? 'none' : undefined}>
        {none ? (
          Math.abs(r.activity) > EPS ? (
            <>
              <Whole value={Math.abs(r.activity)} currency={currency} /> spent
            </>
          ) : (
            'No amount'
          )
        ) : over ? (
          <>
            <Whole value={-r.available} currency={currency} /> over
          </>
        ) : (
          <Whole value={r.available} currency={currency} />
        )}
      </span>
      {none ? null : (
        <span className="ph-money-track" aria-hidden>
          <i className="ph-money-fill" data-c={hueOf(r.color) ?? 'slate'} data-tone={bar.tone} style={filled(bar.ratio)} />
        </span>
      )}
    </button>
  );
}
const filled = (ratio: number) => ({ transform: `scaleX(${ratio})` });

/** One category this month: what it gets (the one thing to change here), where that went, and what is left. */
function CategoryBudget({ r, none, month, currency, instanceId, onAssign, onClose }: { r: BudgetRowView; none: boolean; month: string; currency: string; instanceId: Id; onAssign(items: Assignment[], said: string): Promise<boolean>; onClose(): void }) {
  const was = r.assigned ? amountStr(r.assigned) : '';
  const [value, setValue] = useState(was);
  const [busy, setBusy] = useState(false);
  const changed = Math.abs(Number(value || 0) - r.assigned) > EPS;
  const left = r.available - r.assigned + Number(value || 0);
  const save = async () => {
    if (!changed) return onClose();
    if (busy) return;
    setBusy(true);
    const ok = await onAssign([{ categoryId: r.id, amount: amountStr(Number(value || 0)) }], `${r.name} changed`);
    setBusy(false);
    if (!ok) return;
    haptic('success');
    onClose();
  };
  const spent = Math.max(0, -r.activity);
  return (
    <PhoneSheet open onClose={onClose} title={r.name} mark={<Mark color={r.color} />} guard={() => changed} primary={{ label: changed ? 'Save' : 'Done', onPress: () => void save(), busy }}>
      <AmountField hero label={`For ${r.name} in ${monthName(month)}`} symbol={currencySymbol(currency)} decimals={currencyDecimals(currency)} value={value} onChange={setValue} onEnter={() => void save()} hint={`Set aside in ${monthName(month)}`} />
      <div className="ph-money-form">
        <Section>
          {Math.abs(r.carry) > EPS ? <Fact label={r.carry > 0 ? 'Left from last month' : 'Over last month'} value={<Exact value={Math.abs(r.carry)} currency={currency} />} /> : null}
          <Row
            title={
              <span className="ph-money-opens">
                {r.saving ? 'Paid in' : 'Spent'}
                <ChevronRight size={16} strokeWidth={1.75} aria-hidden />
              </span>
            }
            label={r.saving ? 'Paid in' : 'Spent'}
            detail={<Exact value={spent} currency={currency} />}
            onPress={() => {
              onClose();
              showTransactions({ categoryId: r.id, month }, instanceId);
            }}
          />
          {none && !changed ? null : <Fact label={left < -EPS ? 'Over' : 'Left'} value={<Exact value={Math.abs(left)} currency={currency} />} />}
          {r.target > 0 ? <Fact label="Target each month" value={<Exact value={r.target} currency={currency} />} why="Targets are set on your Mac, in Budget" /> : null}
        </Section>
      </div>
    </PhoneSheet>
  );
}
