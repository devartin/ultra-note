/**
 * One transaction: amount, payee, category, date and account; a note when there is one, or a word to add it. Changes are
 * saved together and can be taken back. What a transfer or a split may not change here says why.
 */
import { ArrowDownLeft, ArrowUpRight, CheckCheck, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Id } from '@/backend/types';
import { usePrivacy } from '@/ui/motion/useReducedEffects';
import { currencyDecimals } from '@/lib/money';
import { currencySymbol, MINUS } from '@/lib/format';
import type { Txn, TxnPatch } from '@/features/finance/MoneyHQ/ledger';
import { AddFields, AmountField, DateField, Empty, Fact, haptic, MoreButton, openSheet, PhoneButton, PhoneSheet, RowsLoading, Screen, Section, SelectField, TextField, type MenuAction } from '../kit';
import { CategorySheet } from './CategorySheet';
import { categoryPatch, deleteTxn, saveTxn, useMoneyBook, type LedgerView } from './data';
import { bankText } from './figures';
import { Mark, TxnAmount } from './parts';

export interface TxnSheetProps {
  instanceId: Id;
  txn: Txn;
  onClose(): void;
  /** A sheet over the list, or a whole screen (opened from Search or a link). */
  variant?: 'sheet' | 'screen';
}

export function TxnSheet(props: TxnSheetProps) {
  const { ledger } = useMoneyBook(props.instanceId);
  if (ledger) return <Form {...props} ledger={ledger} />;
  return props.variant === 'screen' ? (
    <Screen title="Transaction" area="money" busy>
      <RowsLoading />
    </Screen>
  ) : (
    <PhoneSheet open onClose={props.onClose} title="Transaction" area="money" detents={['large']}>
      <RowsLoading />
    </PhoneSheet>
  );
}

const plain = (n: number) => (Math.round(Math.abs(n) * 100) / 100).toFixed(2);

function Form({ instanceId, txn: t, onClose, variant = 'sheet', ledger }: TxnSheetProps & { ledger: LedgerView }) {
  const transfer = !!t.transferId;
  const split = t.splits.length > 0;
  const [payee, setPayee] = useState(t.payee);
  const [amount, setAmount] = useState(plain(t.amount));
  const [out, setOut] = useState(t.amount < 0);
  const [date, setDate] = useState(t.date);
  const [account, setAccount] = useState(t.accountId ?? '');
  const [category, setCategory] = useState(t.categoryId);
  const [memo, setMemo] = useState(t.memo);
  const [note, setNote] = useState(!!t.memo);
  const [busy, setBusy] = useState(false);
  const hidden = usePrivacy();
  const [shown, setShown] = useState(false);

  const value = (out ? -1 : 1) * Number(amount || 0);
  const patch: TxnPatch = {};
  if (payee.trim() !== t.payee) patch.payee = payee.trim();
  if (!split && Math.abs(value - t.amount) >= 0.005) patch.amount = value;
  if (date !== t.date) patch.date = date;
  if (!transfer && account && account !== t.accountId) patch.accountId = account;
  if (!transfer && !split && category !== t.categoryId) Object.assign(patch, categoryPatch(t, category));
  if (memo !== t.memo) patch.memo = memo;
  const dirty = Object.keys(patch).length > 0;
  const valid = (!!payee.trim() || !t.payee) && Number(amount) > 0 && !!date;

  const save = async () => {
    if (!dirty || !valid || busy) return;
    setBusy(true);
    const ok = await saveTxn(instanceId, t, patch, 'Transaction changed');
    setBusy(false);
    if (!ok) return;
    haptic('success');
    onClose();
  };
  const cat = category ? ledger.cat.get(category) : undefined;
  const code = (account && ledger.acct.get(account)?.currency) || ledger.view.currency;
  const symbol = currencySymbol(code);
  const other = t.transferAccountId ? ledger.acct.get(t.transferAccountId)?.name : undefined;
  const raw = bankText(t);

  const menu: MenuAction[] = [
    ...(transfer || split ? [] : [{ label: out ? 'This is money in' : 'This is money out', icon: out ? ArrowDownLeft : ArrowUpRight, onPress: () => setOut(!out) }]),
    ...(t.reviewed === false ? [{ label: 'Mark as reviewed', icon: CheckCheck, onPress: () => void saveTxn(instanceId, t, { reviewed: true }, 'Marked as reviewed').then((ok) => ok && onClose()) }] : []),
    {
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      onPress: () => {
        haptic('warning');
        void deleteTxn(instanceId, t).then((ok) => ok && onClose());
      },
    },
  ];
  const more = <MoreButton actions={menu} note="On your Mac: split it, or link a transfer" />;
  const primary = { label: 'Save', onPress: () => void save(), disabled: !valid, busy };

  const body = (
    <>
      {hidden && !shown ? (
        // Hide numbers covers the field too, until it is asked for.
        <button type="button" className="ph-money-covered" onClick={() => setShown(true)} aria-label="Show the amount">
          <TxnAmount value={t.amount} currency={code} />
        </button>
      ) : (
        <AmountField hero label={out ? 'Amount, money out' : 'Amount, money in'} symbol={out ? `${MINUS}${symbol}` : `+${symbol}`} decimals={currencyDecimals(code)} value={amount} onChange={setAmount} disabled={split} error={amount && Number(amount) > 0 ? undefined : 'Enter an amount'} />
      )}
      <div className="ph-money-form">
      <Section>
        <TextField label="Payee" value={payee} onChange={setPayee} placeholder="Who was it?" autoCapitalize="words" />
        {transfer ? (
          <Fact label="Transfer" value={other ? `${t.amount < 0 ? 'To' : 'From'} ${other}` : 'Between your accounts'} why="The other side follows a new amount or day. Change the accounts on your Mac." />
        ) : split ? (
          t.splits.map((s) => (
            <Fact key={s.id} label={(s.categoryId && ledger.cat.get(s.categoryId)?.name) || 'No category'} value={<TxnAmount value={s.amount} currency={code} />} why="Change how it is split on your Mac." />
          ))
        ) : (
          <Fact
            label="Category"
            value={
              <span className="ph-money-cat">
                <Mark color={cat?.color} />
                <span>{cat?.name ?? 'Choose one'}</span>
              </span>
            }
            onPress={() => openSheet((close) => <CategorySheet categories={ledger.categories} value={category} income={!out} onPick={setCategory} onClose={close} />)}
          />
        )}
        <DateField label="Date" value={date} onChange={(v) => v && setDate(v)} />
        {transfer ? (
          <Fact label="Account" value={ledger.acct.get(t.accountId ?? '')?.name ?? '—'} why="A transfer stays between its two accounts. Delete it and add it again to move it." />
        ) : (
          <SelectField label="Account" value={account} onChange={setAccount} placeholder="Choose one" options={ledger.accounts.filter((a) => !a.closed || a.id === t.accountId).map((a) => ({ value: a.id, label: a.name }))} />
        )}
        {note ? <TextField label="Note" value={memo} onChange={setMemo} autoFocus={!t.memo} /> : null}
      </Section>
      </div>
      {note ? null : <AddFields items={[{ label: 'Note', onAdd: () => setNote(true) }]} />}
      {raw ? <p className="ph-money-foot">Your bank calls it {raw}</p> : null}
    </>
  );
  return (
    <Shell variant={variant} onClose={onClose} more={more} dirty={dirty} primary={primary} menu={menu}>
      {body}
    </Shell>
  );
}

function Shell({ variant, onClose, more, dirty, primary, children }: { variant: 'sheet' | 'screen'; onClose(): void; more: ReactNode; menu: MenuAction[]; dirty: boolean; primary: { label: string; onPress(): void; disabled: boolean; busy: boolean }; children: ReactNode }) {
  if (variant === 'sheet')
    return (
      <PhoneSheet open onClose={onClose} title="Transaction" area="money" detents={['large']} action={more} guard={() => dirty} primary={dirty ? primary : undefined}>
        {children}
      </PhoneSheet>
    );
  return (
    <Screen
      title="Transaction"
      area="money"
      footer={
        dirty ? (
          <PhoneButton onPress={primary.onPress} disabled={primary.disabled} busy={primary.busy}>
            {primary.label}
          </PhoneButton>
        ) : undefined
      }
    >
      <div className="ph-money-corner">{more}</div>
      {children}
    </Screen>
  );
}

/** Shown when the transaction is not there any more. */
export function TxnGone({ onClose, variant }: { onClose(): void; variant: 'sheet' | 'screen' }) {
  const body = <Empty title="This transaction isn’t here any more" body="It may have been deleted. Look in Trash." />;
  return variant === 'screen' ? (
    <Screen title="Transaction" area="money">
      {body}
    </Screen>
  ) : (
    <PhoneSheet open onClose={onClose} title="Transaction" area="money">
      {body}
    </PhoneSheet>
  );
}
