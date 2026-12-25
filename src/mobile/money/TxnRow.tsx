/** One transaction in a list: who, how much, and its category. Category and Delete are behind a swipe, a hold and the sheet. */
import { Tag, Trash2 } from 'lucide-react';
import { memo } from 'react';
import type { Id } from '@/backend/types';
import type { Txn } from '@/features/finance/MoneyHQ/ledger';
import { openSheet, Row } from '../kit';
import { CategorySheet } from './CategorySheet';
import { categoryPatch, deleteTxn, saveTxn, type LedgerView } from './data';
import { dayHead, Mark, TxnAmount } from './parts';
import { TxnSheet } from './TxnSheet';

/** What a transaction is for, in words: its transfer, its split, its category, or that it needs one. */
export function whatFor(t: Txn, ledger: Pick<LedgerView, 'cat' | 'acct'>): { text: string; color?: string; missing?: boolean } {
  if (t.transferId) {
    const other = t.transferAccountId ? ledger.acct.get(t.transferAccountId)?.name : undefined;
    return { text: other ? `${t.amount < 0 ? 'To' : 'From'} ${other}` : 'Transfer', color: 'gray' };
  }
  if (t.splits.length) return { text: `Split in ${t.splits.length}`, color: 'gray' };
  const c = t.categoryId ? ledger.cat.get(t.categoryId) : undefined;
  return c ? { text: c.name, color: c.color } : { text: 'Choose a category', missing: true };
}

export function pickCategory(instanceId: Id, t: Txn, ledger: LedgerView): void {
  openSheet((close) => (
    <CategorySheet
      categories={ledger.categories}
      value={t.categoryId}
      income={t.amount > 0}
      onClose={close}
      onPick={(id) => void saveTxn(instanceId, t, categoryPatch(t, id), id ? `${t.payee || 'Transaction'} is in ${ledger.cat.get(id)?.name}` : 'Category taken off')}
    />
  ));
}

export const openTxn = (instanceId: Id, t: Txn): void => void openSheet((close) => <TxnSheet instanceId={instanceId} txn={t} onClose={close} />);

export const TxnRow = memo(function TxnRow({ instanceId, t, ledger }: { instanceId: Id; t: Txn; ledger: LedgerView }) {
  const w = whatFor(t, ledger);
  const fixed = !!t.transferId || t.splits.length > 0;
  const currency = (t.accountId && ledger.acct.get(t.accountId)?.currency) || ledger.view.currency;
  return (
    <Row
      title={t.payee || 'No payee'}
      meta={
        <span className="ph-money-cat">
          <Mark color={w.color} />
          <span>{w.text}</span>
        </span>
      }
      detail={<TxnAmount value={t.amount} currency={currency} />}
      onPress={() => openTxn(instanceId, t)}
      trailingSwipe={[
        ...(fixed ? [] : [{ label: 'Category', icon: Tag, onAction: () => pickCategory(instanceId, t, ledger) }]),
        { label: 'Delete', icon: Trash2, tone: 'danger' as const, onAction: () => void deleteTxn(instanceId, t) },
      ]}
    />
  );
});

export function DayHead({ date }: { date: string }) {
  return <h3 className="ph-money-day">{dayHead(date)}</h3>;
}
