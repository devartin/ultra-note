/** Says what an account holds today (for a card or a loan, what is owed). Every balance after that counts from it. */
import { useState } from 'react';
import { api } from '@/backend';
import type { Id } from '@/backend/types';
import { amountStr, DEBT_TYPES, type Account } from '@/features/finance/MoneyHQ/ledger';
import { currencyDecimals } from '@/lib/money';
import { currencySymbol } from '@/lib/format';
import { notify } from '@/stores/toasts';
import { AmountField, haptic, PhoneSheet } from '../kit';

export function BalanceSheet({ instanceId, account, currency, onClose }: { instanceId: Id; account: Account; currency: string; onClose(): void }) {
  const debt = DEBT_TYPES.has(account.type);
  const code = account.currency || currency;
  const now = amountStr(debt ? 0 - account.balance : account.balance);
  const [value, setValue] = useState(Number(now) === 0 ? '' : now);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!value || busy) return;
    setBusy(true);
    try {
      await api.finance.accountUpdate({ instanceId, id: account.id, balanceToday: value });
      haptic('success');
      onClose();
    } catch (e) {
      notify.fromError(e, 'Couldn’t save the balance');
      setBusy(false);
    }
  };
  return (
    <PhoneSheet open onClose={onClose} title={account.name} area="money" primary={{ label: 'Save', onPress: () => void save(), disabled: !value, busy }}>
      <AmountField hero autoFocus label={debt ? 'What you owe today' : 'What is in it today'} symbol={currencySymbol(code)} decimals={currencyDecimals(code)} value={value} onChange={setValue} onEnter={() => void save()} hint={debt ? 'What you owe today' : 'What is in it today'} />
    </PhoneSheet>
  );
}
