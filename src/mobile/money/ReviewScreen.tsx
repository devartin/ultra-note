/**
 * Review: one transaction at a time, with the categories it most likely belongs to. A category answers it and brings the
 * next one; so does Looks right. Skip leaves it for later, Undo takes the last answer back.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import type { Id } from '@/backend/types';
import { toTxn, type Txn, type TxnPatch } from '@/features/finance/MoneyHQ/ledger';
import { readKey, useAsync } from '@/features/finance/shared/hooks';
import { css } from '@/ui/motion/tokens';
import { motionMs } from '@/ui/motion/register';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';
import { Empty, haptic, openSheet, PhoneButton, RowsLoading, Screen } from '../kit';
import { usePhoneNav } from '../nav/store';
import { CategorySheet } from './CategorySheet';
import { categoryPatch, undoOf, useMoneyBook, writeTxn, type LedgerView } from './data';
import { bankText, likelyCategories } from './figures';
import { day, Mark, TxnAmount } from './parts';
import { openTxn, whatFor } from './TxnRow';

/** Asked at a time; the next ones are read when these are nearly through. */
const BATCH = 60;

interface Answer {
  txn: Txn;
  /** What puts it back; null when it was only skipped. */
  back: TxnPatch | null;
}

export default function ReviewScreen({ instanceId }: { instanceId: Id }) {
  const book = useMoneyBook(instanceId);
  const { ledger } = book;
  const lane = ledger?.view.hasReviewed === false ? 'uncategorized' : 'review';
  const [queue, setQueue] = useState<Txn[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [tick, setTick] = useState(0);
  // The latest transactions, to know which categories this payee and this person use.
  const pastReq = { instanceId, filter: 'all' as const, offset: 0, limit: 300 };
  const past = useAsync(async () => (await api.finance.txnsQuery(pastReq)).rows.map(toTxn), [instanceId], { cacheKey: readKey('finance_txns_query', pastReq) });

  // The queue is read once and then only shortened here, so the card in front never changes under a finger.
  useEffect(() => {
    if (!ledger) return;
    let live = true;
    api.finance
      .txnsQuery({ instanceId, filter: lane, offset: 0, limit: BATCH })
      .then((p) => {
        if (!live) return;
        setQueue(p.rows.map(toTxn));
        setTotal(p.total);
        setAnswers([]);
        setError(null);
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : 'Something went wrong'));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, !ledger, lane, tick]);

  const now = queue?.[answers.length];
  const skipped = answers.filter((a) => !a.back).length;
  const answered = answers.length - skipped;
  const toGo = Math.max(0, total - answered);

  const answer = (t: Txn, p: TxnPatch) => {
    haptic('tick');
    setAnswers((a) => [...a, { txn: t, back: undoOf(t, p) }]);
    void writeTxn(instanceId, t, p).then((ok) => {
      if (!ok) setAnswers((a) => a.filter((x) => x.txn.id !== t.id));
    });
  };
  const choose = (t: Txn, id: Id | null) => id && answer(t, categoryPatch(t, id));
  const undo = () => {
    const last = answers[answers.length - 1];
    if (!last) return;
    setAnswers((a) => a.slice(0, -1));
    if (last.back) void writeTxn(instanceId, last.txn, last.back);
  };

  const done = queue && !now;
  return (
    <Screen title="Review" area="money" subtitle={now ? `${toGo.toLocaleString()} to go` : undefined} busy={!queue && !error}>
      {error && !queue ? (
        <Empty title="These didn’t load" body={error} action={{ label: 'Try again', onPress: () => setTick((n) => n + 1) }} />
      ) : !queue || !ledger ? (
        <RowsLoading count={3} />
      ) : now ? (
        <>
          <Card key={now.id} instanceId={instanceId} t={now} ledger={ledger} past={past.data ?? ledger.recent} onChoose={(id) => choose(now, id)} onRight={() => answer(now, now.reviewed === null ? {} : { reviewed: true })} />
          <div className="ph-money-after">
            <PhoneButton variant="text" onPress={() => setAnswers((a) => [...a, { txn: now, back: null }])}>
              Skip
            </PhoneButton>
            {answers.length ? (
              <PhoneButton variant="text" onPress={undo}>
                Undo
              </PhoneButton>
            ) : null}
          </div>
        </>
      ) : done && toGo > 0 ? (
        <Empty title={skipped && toGo === skipped ? `${toGo.toLocaleString()} left for later` : `${toGo.toLocaleString()} more to go`} body="They stay here until you have looked at them." action={{ label: 'Go on', onPress: () => setTick((n) => n + 1) }} />
      ) : (
        <>
          <Empty title="All reviewed" body={answered ? 'Your categories and budget are up to date.' : 'New transactions wait here for a look.'} action={{ label: 'Done', onPress: () => usePhoneNav.getState().pop() }} />
          {answers.length ? (
            <PhoneButton variant="text" onPress={undo}>
              Undo
            </PhoneButton>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Card({ instanceId, t, ledger, past, onChoose, onRight }: { instanceId: Id; t: Txn; ledger: LedgerView; past: readonly Txn[]; onChoose(id: Id | null): void; onRight(): void }) {
  const box = useRef<HTMLDivElement>(null);
  // The next one comes in from the right, short and small; it can be answered from its first frame.
  useLayoutEffect(() => {
    const ms = motionMs('rowInsert', isReducedMotion());
    // motion: rowInsert
    if (ms) box.current?.animate?.([{ opacity: 0, transform: 'translate3d(16px, 0, 0)' }, { opacity: 1, transform: 'none' }], { duration: ms, easing: css.easeOut });
  }, []);
  const likely = useMemo(() => likelyCategories(t, past, ledger.categories), [t, past, ledger.categories]);
  const fixed = !!t.transferId || t.splits.length > 0;
  const account = t.accountId ? ledger.acct.get(t.accountId) : undefined;
  const raw = bankText(t);
  const right = fixed || !!t.categoryId;
  return (
    <div ref={box} className="ph-money-card">
      <p className="ph-money-figure">
        <TxnAmount value={t.amount} currency={account?.currency || ledger.view.currency} />
      </p>
      <button type="button" className="ph-money-payee" onClick={() => openTxn(instanceId, t)} aria-label={`${t.payee || 'No payee'}: change the transaction`}>
        {t.payee || 'No payee'}
      </button>
      <p className="ph-money-facts">
        {[day(t.date), account?.name].filter(Boolean).join(', ')}
        {raw ? <span className="ph-money-raw">{raw}</span> : null}
        {fixed ? <span>{whatFor(t, ledger).text}</span> : null}
      </p>
      {fixed ? null : (
        <div className="ph-money-picks" role="radiogroup" aria-label="Category">
          {likely.map((id) => {
            const c = ledger.cat.get(id);
            return c ? (
              <button key={id} type="button" role="radio" aria-checked={id === t.categoryId} className="ph-chip" onClick={() => onChoose(id)}>
                <Mark color={c.color} />
                {c.name}
              </button>
            ) : null;
          })}
          <button type="button" className="ph-chip" onClick={() => openSheet((close) => <CategorySheet categories={ledger.categories} value={t.categoryId} income={t.amount > 0} onPick={onChoose} onClose={close} />)}>
            All
          </button>
        </div>
      )}
      {right ? <PhoneButton onPress={onRight}>Looks right</PhoneButton> : null}
    </div>
  );
}
