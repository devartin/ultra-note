/** A transaction opened by its row (Search, a link, Today). Money's own lists hand `TxnSheet` the transaction itself. */
import { useEffect, useState } from 'react';
import { api } from '@/backend';
import type { Id } from '@/backend/types';
import type { Txn } from '@/features/finance/MoneyHQ/ledger';
import { PhoneSheet, RowsLoading, Screen } from '../kit';
import type { RowDetailProps } from '../nav/RowDispatch';
import { findTxn, moneyOf } from './data';
import { TxnGone, TxnSheet } from './TxnSheet';

export default function TxnDetail({ rowId, initial, variant, onClose }: RowDetailProps) {
  const [found, setFound] = useState<{ instanceId: Id; txn: Txn } | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const row = initial ?? (await api.db.rowGet({ id: rowId }));
        const instanceId = moneyOf(row.databaseId);
        const { database, properties } = await api.db.getSchema({ id: row.databaseId });
        const dateProp = database.roles['txn.date'] ?? properties.find((p) => p.role === 'txn.date')?.id;
        const v = dateProp ? row.row.values[dateProp] : undefined;
        const date = v?.t === 'date' && v.v ? v.v.start.slice(0, 10) : '';
        const txn = instanceId && date ? await findTxn(instanceId, rowId, date) : null;
        if (live) setFound(instanceId && txn ? { instanceId, txn } : null);
      } catch {
        if (live) setFound(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [rowId, initial]);

  if (found) return <TxnSheet instanceId={found.instanceId} txn={found.txn} variant={variant} onClose={onClose} />;
  if (found === null) return <TxnGone variant={variant} onClose={onClose} />;
  return variant === 'screen' ? (
    <Screen title="Transaction" area="money" busy>
      <RowsLoading />
    </Screen>
  ) : (
    <PhoneSheet open onClose={onClose} title="Transaction" area="money" detents={['large']}>
      <RowsLoading />
    </PhoneSheet>
  );
}
