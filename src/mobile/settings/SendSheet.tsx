/**
 * "Send to your Mac": one sheet, one key. It writes the whole workspace into an encrypted file and hands that to the
 * iPhone's share sheet. An encrypted workspace needs nothing typed; an open one gets a password for the file.
 */
import { useState } from 'react';
import { api, errorMessage, hasCode } from '@/backend';
import { flushAll } from '@/stores/flush';
import { useVault } from '@/stores/vault';
import { native, haptic } from '../native';
import { PhoneSheet } from '../kit/Sheet';
import { PasswordInput } from '../setup/PasswordInput';
import { ProgressLine } from './ProgressLine';
import { BACKUP_PASSWORD_MIN, markSent, sendGrant, TWO_COPIES } from './transfer';
import { useJob } from './useJob';
import './settings.css';

export function SendSheet({ onClose, onSent }: { onClose(): void; onSent?(): void }) {
  const encrypted = useVault((s) => !!s.status?.encrypted);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [wrong, setWrong] = useState<{ field: 'password' | 'again' | 'job'; text: string } | null>(null);
  const [state, setState] = useState<'ask' | 'sent' | 'closed'>('ask');
  const job = useJob();

  const send = async () => {
    if (!encrypted) {
      if ([...password].length < BACKUP_PASSWORD_MIN) return setWrong({ field: 'password', text: `Use at least ${BACKUP_PASSWORD_MIN} characters.` });
      if (password !== again) return setWrong({ field: 'again', text: 'The passwords don’t match' });
    }
    setWrong(null);
    try {
      await flushAll(1500);
      const to = await sendGrant();
      if (!to) return;
      await job.run('Saving your changes', (onEvent) => api.backup.create({ grantId: to.grantId, password: encrypted ? undefined : password, onEvent }));
      const shared = to.share ? await native.share(to.grantId) : true;
      if (shared) {
        await markSent();
        haptic('success');
        onSent?.();
      }
      setState(shared ? 'sent' : 'closed');
    } catch (e) {
      if (!hasCode(e, 'CANCELLED')) setWrong({ field: 'job', text: errorMessage(e) || 'The file could not be made. Nothing left this iPhone.' });
    }
  };

  if (state === 'sent') {
    return (
      <PhoneSheet open onClose={onClose} title="Sent" primary={{ label: 'Done', onPress: onClose }}>
        <p className="ph-settings-say">On your Mac, open Settings, Backups & data, and choose Restore from a backup. {encrypted ? 'It opens with your workspace password.' : 'It opens with the password you just chose.'}</p>
      </PhoneSheet>
    );
  }
  return (
    <PhoneSheet
      open
      onClose={() => {
        job.cancel();
        onClose();
      }}
      title="Send to your Mac"
      guard={() => !job.progress && password !== ''}
      primary={{ label: state === 'closed' ? 'Try again' : 'Send', onPress: () => void send(), busy: !!job.progress }}
    >
      {job.progress ? (
        <ProgressLine title="Making the file" progress={job.progress} />
      ) : (
        <>
          <p className="ph-settings-say">{state === 'closed' ? 'Nothing was sent. The file was removed from this iPhone.' : TWO_COPIES}</p>
          {encrypted ? (
            state === 'closed' ? null : (
              <p className="ph-settings-quiet">The file is encrypted. It opens with your workspace password.</p>
            )
          ) : (
            <div className="ph-setup-fields">
              <PasswordInput
                label="Password for the file"
                value={password}
                onChange={(v) => {
                  setPassword(v);
                  setWrong(null);
                }}
                fresh
                enter="next"
                error={wrong?.field === 'password' ? wrong.text : undefined}
                hint={`You type it on your Mac. At least ${BACKUP_PASSWORD_MIN} characters.`}
              />
              <PasswordInput
                label="Type it again"
                value={again}
                onChange={(v) => {
                  setAgain(v);
                  setWrong(null);
                }}
                fresh
                enter="send"
                onEnter={() => void send()}
                error={wrong?.field === 'again' ? wrong.text : undefined}
              />
            </div>
          )}
        </>
      )}
      {wrong?.field === 'job' ? (
        <p className="ph-setup-error" role="alert">
          {wrong.text}
        </p>
      ) : null}
    </PhoneSheet>
  );
}
