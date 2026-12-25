/**
 * Transactions by day. The magnifier opens a field with the choices beside it, in place; what Search, Budget or an
 * account asked for arrives the same way (`find.ts`).
 */
import { Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Id } from '@/backend/types';
import { emptyText, monthDays } from '@/features/finance/MoneyHQ/txnView';
import { num } from '@/features/finance/shared/format';
import { ChipRow, dismissKeyboard, Empty, openCapture, primeKeyboard, RowsLoading, Screen, SelectField, useTypeScale, VirtualList } from '../kit';
import { LARGE } from '../kit/typeScale';
import { useMoneyBook, useTxnList, type LedgerView, type TxnQuery } from './data';
import { byDay, type TxnItem } from './figures';
import { clearFind, useFind, type Find, type FindFilter } from './find';
import { monthName, Whole } from './parts';
import { DayHead, TxnRow } from './TxnRow';

const CHOICES: { value: FindFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'income', label: 'Money in' },
  { value: 'transfers', label: 'Transfers' },
];
/** Typing asks again after this short a rest. */
const REST_MS = 160;

export default function TransactionsScreen({ instanceId }: { instanceId: Id }) {
  const book = useMoneyBook(instanceId);
  const find = useFind();
  const [search, setSearch] = useState(find.q.trim());
  useEffect(() => {
    const t = setTimeout(() => setSearch(find.q.trim()), REST_MS);
    return () => clearTimeout(t);
  }, [find.q]);
  const query = useMemo<TxnQuery>(
    () => ({
      filter: find.filter,
      ...(search ? { search } : {}),
      ...(find.accountId ? { accountId: find.accountId } : {}),
      ...(find.categoryId ? { categoryId: find.categoryId } : {}),
      ...(find.month ? monthDays(find.month) : {}),
    }),
    [find.filter, search, find.accountId, find.categoryId, find.month],
  );
  const list = useTxnList(instanceId, query, book.rev);
  const items = useMemo(() => byDay(list.rows ?? []), [list.rows]);
  const { ledger } = book;
  const render = useCallback((it: TxnItem) => (it.kind === 'day' ? <DayHead date={it.date} /> : ledger ? <TxnRow instanceId={instanceId} t={it.txn} ledger={ledger} /> : null), [instanceId, ledger]);
  const { more } = list;
  const onRange = useCallback((_: number, last: number) => last >= items.length - 30 && more(), [items.length, more]);
  // Large text puts the amount on a line of its own.
  const large = useTypeScale() >= LARGE;
  const ready = !!ledger && !!list.rows;
  const error = book.error ?? (list.rows ? null : list.error);
  const looking = !!search || find.filter !== 'all' || !!find.accountId || !!find.categoryId || !!find.month;

  return (
    <Screen
      title="Transactions"
      area="money"
      busy={!ready && !error}
      actions={
        find.open
          ? [{ label: 'Cancel', onPress: () => { dismissKeyboard(); clearFind(); } }]
          : [
              {
                icon: Search,
                label: 'Find a transaction',
                onPress: () => {
                  primeKeyboard();
                  useFind.setState({ open: true, typing: true });
                },
              },
            ]
      }
    >
      {find.open ? <FindPanel find={find} ledger={ledger} total={looking && ready ? list.total : null} outflow={num(list.outflow)} inflow={num(list.inflow)} /> : null}
      {!ready ? (
        error ? (
          <Empty
            title="The transactions didn’t load"
            body={error}
            action={{
              label: 'Try again',
              onPress: () => {
                book.retry();
                list.retry();
              },
            }}
          />
        ) : (
          <RowsLoading count={9} />
        )
      ) : items.length ? (
        <VirtualList count={items.length} at={(i) => items[i]} keyOf={(it) => it.id} rowHeight={large ? 80 : 62} onRange={onRange} render={render} />
      ) : looking ? (
        <Empty title={emptyText({ filter: find.filter, search, month: find.month, categoryId: find.categoryId }, find.categoryId ? ledger?.cat.get(find.categoryId)?.name : undefined).title} action={{ label: 'Show all', onPress: clearFind }} />
      ) : (
        <Empty title="No transactions yet" body="Write down what you spend as it happens." action={{ label: 'Add an expense', onPress: () => openCapture('expense') }} />
      )}
    </Screen>
  );
}

function FindPanel({ find, ledger, total, outflow, inflow }: { find: Find; ledger: LedgerView | null; total: number | null; outflow: number; inflow: number }) {
  const cat = find.categoryId ? ledger?.cat.get(find.categoryId)?.name : undefined;
  const only = [cat, find.month ? monthName(find.month) : undefined].filter(Boolean).join(', ');
  const currency = ledger?.view.currency;
  return (
    <>
      <div className="ph-money-find">
        <Search size={18} strokeWidth={1.75} aria-hidden />
        <input
          type="search"
          value={find.q}
          autoFocus={find.typing}
          placeholder="Payee, amount or category"
          aria-label="Find a transaction"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => useFind.setState({ q: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {find.q ? (
          <button type="button" aria-label="Clear the field" onClick={() => useFind.setState({ q: '' })}>
            <X size={18} strokeWidth={1.75} aria-hidden />
          </button>
        ) : null}
      </div>
      {only ? (
        <div className="ph-money-picks" data-only="">
          <button type="button" className="ph-chip" aria-label={`${only}: show the others too`} onClick={() => useFind.setState({ categoryId: null, month: null })}>
            {only}
            <X size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      ) : (
        <ChipRow label="Show" options={CHOICES} value={find.filter} onChange={(filter) => useFind.setState({ filter })} />
      )}
      {ledger && ledger.accounts.length > 1 ? (
        <SelectField label="Account" value={find.accountId ?? ''} onChange={(v) => useFind.setState({ accountId: v || null })} options={[{ value: '', label: 'All accounts' }, ...ledger.accounts.map((a) => ({ value: a.id, label: a.name }))]} />
      ) : null}
      {total ? (
        <p className="ph-money-found" role="status">
          {total === 1 ? '1 transaction' : `${total.toLocaleString()} transactions`}
          {outflow ? (
            <>
              , <Whole value={outflow} currency={currency} /> out
            </>
          ) : null}
          {inflow ? (
            <>
              , <Whole value={inflow} currency={currency} /> in
            </>
          ) : null}
        </p>
      ) : null}
    </>
  );
}
