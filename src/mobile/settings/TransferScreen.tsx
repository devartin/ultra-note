/**
 * Backups and moving data (IPHONE.md §6.1): one file carries the whole workspace. Two keys, what happened last, and the
 * other workspaces on this iPhone when there are any.
 */
import { ArrowDownToLine, Lock, LockOpen, Send } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/backend';
import type { VaultDirInfo } from '@/backend/types';
import { formatRelative } from '@/lib/dates';
import { flushAll } from '@/stores/flush';
import { notify } from '@/stores/toasts';
import { actionSheet, Icon, openSheet, Row, Screen, Section } from '../kit';
import { openBring } from './openBackup';
import { SendSheet } from './SendSheet';
import { lastSent, movedLine, openArrived, vaultTitle } from './transfer';
import './settings.css';

export default function TransferScreen() {
  const [vaults, setVaults] = useState<VaultDirInfo[]>([]);
  const [sent, setSent] = useState<number | null>(null);
  const load = useCallback(() => {
    api.backup.vaults().then(setVaults, () => undefined);
    void lastSent().then(setSent);
  }, []);
  useEffect(load, [load]);
  const others = vaults.filter((v) => !v.current);
  const line = movedLine(sent, vaults);

  const open = (v: VaultDirInfo) =>
    actionSheet({
      title: 'Open this workspace?',
      message: `${v.encrypted ? 'It asks for its password. ' : ''}The one you are in now stays on this iPhone, in this list.`,
      actions: [
        {
          label: 'Open it',
          onPress: () =>
            void (async () => {
              try {
                await flushAll(1500);
                await api.backup.vaultOpen({ dir: v.dir });
                await openArrived();
              } catch (e) {
                notify.fromError(e, 'Couldn’t open the workspace');
              }
            })(),
        },
      ],
    });

  return (
    <Screen title="Backups and moving data">
      <Section>
        <Row leading={<Icon icon={Send} />} title="Send to your Mac" meta="A backup file with everything in it" onPress={() => openSheet((close) => <SendSheet onClose={close} onSent={load} />)} />
        <Row leading={<Icon icon={ArrowDownToLine} />} title="Bring from your Mac" meta="Open a backup file here" onPress={() => openBring()} />
      </Section>
      {line ? <p className="ph-settings-foot">{line}</p> : null}
      {others.length ? (
        <Section title="Other workspaces on this iPhone">
          {others.map((v) => (
            <Row key={v.dir} leading={<Icon icon={v.encrypted ? Lock : LockOpen} />} title={vaultTitle(v)} meta={v.modifiedAt ? `Last changed ${formatRelative(v.modifiedAt)}` : v.encrypted ? 'Locked with a password' : 'Without a password'} onPress={() => open(v)} />
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}
