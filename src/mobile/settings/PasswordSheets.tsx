/**
 * Everything about the password, one sheet each: lock with one, change it, take it away, a new recovery key, and Face ID.
 * The password that is asked for is typed in the sheet that needs it, so nothing is asked twice.
 */
import { useState } from 'react';
import { api, errorMessage, hasCode, isApiError } from '@/backend';
import { reauthWith } from '@/features/settings/reauthStore';
import { flushAll } from '@/stores/flush';
import { notify } from '@/stores/toasts';
import { useVault } from '@/stores/vault';
import { haptic, native, PhoneSheet } from '../kit';
import { primeKeyboard } from '../kit/keyboard';
import { NewPasswordFields, useNewPasswordForm } from '../setup/NewPassword';
import { PasswordInput } from '../setup/PasswordInput';
import { RecoveryWords, useRecoveryKeep } from '../setup/RecoveryWords';
import { biometryName, type Biometry } from '../setup/useBiometry';
import { fmtWait } from '../setup/wait';
import { ProgressLine } from './ProgressLine';
import { useJob } from './useJob';
import './settings.css';

/** Why a password was not taken, in one sentence. */
function passwordProblem(e: unknown): string {
  if (hasCode(e, 'BAD_PASSWORD')) return 'That password isn’t right.';
  if (hasCode(e, 'RATE_LIMITED')) {
    const wait = isApiError(e) ? (e.details?.retryAfterMs ?? 0) : 0;
    return wait ? `Too many tries. Try again in ${fmtWait(wait)}.` : 'Too many tries. Wait a moment, then try again.';
  }
  return errorMessage(e) || 'That did not work. Try again.';
}

/** The last step wherever a recovery key is new: it is seen once, so the sheet closes only when it is kept. */
function KeySheet({ words, onClose }: { words: string[]; onClose(): void }) {
  const keep = useRecoveryKeep(words);
  return (
    <PhoneSheet
      open
      onClose={onClose}
      title="Save your recovery key"
      detents={['large']}
      guard={() => !keep.kept}
      primary={{ label: 'Done', disabled: !keep.kept, busy: keep.busy, onPress: () => void keep.confirm().then((ok) => ok && (haptic('success'), onClose())) }}
    >
      <p className="ph-settings-say ph-settings-lead">If you forget your password, these 24 words are the only other way in.</p>
      <RecoveryWords words={words} keep={keep} />
    </PhoneSheet>
  );
}

/** Encrypt a workspace that has no password yet. */
export function LockSheet({ kind, onClose, onFace }: { kind: Biometry; onClose(): void; onFace(): void }) {
  const form = useNewPasswordForm();
  const [face, setFace] = useState(true);
  const [words, setWords] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useJob();
  const start = async () => {
    if (job.progress || !(await form.chosen.check())) return;
    setError(null);
    try {
      await flushAll(1500);
      const { recoveryWords } = await job.run('Encrypting your workspace', (onEvent) => api.vault.enableEncryption({ password: form.password, onEvent }));
      if (face && kind !== 'none') await native.setBiometric(true, form.password).then(onFace, () => notify.info(`${biometryName(kind)} is not on`, { description: 'Turn it on in Settings, Privacy.' }));
      await useVault.getState().refresh();
      haptic('success');
      setWords(recoveryWords);
    } catch (e) {
      if (!hasCode(e, 'CANCELLED')) setError(errorMessage(e) || 'That did not work. Nothing was changed.');
    }
  };
  if (words) return <KeySheet words={words} onClose={onClose} />;
  return (
    <PhoneSheet open onClose={() => (job.progress ? undefined : onClose())} title="Lock with a password" detents={['large']} guard={() => form.dirty && !job.progress} primary={{ label: 'Lock it', onPress: () => void start(), busy: !!job.progress, disabled: !form.password }}>
      {job.progress ? (
        <ProgressLine title="Encrypting your workspace" progress={job.progress} />
      ) : (
        <>
          <p className="ph-settings-say ph-settings-lead">Everything here is encrypted, and only this password opens it. Nobody can reset it for you. Next you get a recovery key.</p>
          <NewPasswordFields form={form} autoFocus onEnter={() => void start()} face={{ kind, on: face, set: setFace }} />
          {error ? (
            <p className="ph-setup-error" role="alert">
              {error}
            </p>
          ) : null}
        </>
      )}
    </PhoneSheet>
  );
}

export function ChangePasswordSheet({ kind, faceOn, onClose }: { kind: Biometry; faceOn: boolean; onClose(): void }) {
  const [old, setOld] = useState('');
  const form = useNewPasswordForm(old);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy || !old || !(await form.chosen.check())) return;
    setBusy(true);
    setError(undefined);
    try {
      await reauthWith(old);
      const status = await api.vault.changePassword({ oldPassword: old, newPassword: form.password });
      useVault.getState().setStatus(status);
      // Face ID opens it with the password it was given: give it the new one.
      if (faceOn) await native.setBiometric(true, form.password).catch(() => notify.info(`${biometryName(kind)} is off now`, { description: 'Turn it on again in Privacy.' }));
      haptic('success');
      notify.success('Password changed', { description: 'Your recovery key still works.' });
      onClose();
    } catch (e) {
      haptic('warning');
      setError(passwordProblem(e));
      setBusy(false);
    }
  };
  return (
    <PhoneSheet open onClose={onClose} title="Change password" detents={['large']} guard={() => old !== '' || form.dirty} primary={{ label: 'Change password', onPress: () => void save(), busy, disabled: !old || !form.password }}>
      <div className="ph-setup-fields">
        <PasswordInput
          label="Password now"
          value={old}
          autoFocus
          enter="next"
          error={error}
          onChange={(v) => {
            setOld(v);
            setError(undefined);
          }}
          onEnter={() => form.chosen.passwordRef.current?.focus()}
        />
      </div>
      <NewPasswordFields form={form} label="New password" onEnter={() => void save()} />
    </PhoneSheet>
  );
}

type Ask = 'face' | 'key' | 'remove';
const ASKS: Record<Ask, { title: string; say: (face: string) => string; key: (face: string) => string }> = {
  face: { title: 'Turn on', say: (f) => `${f} then opens Ultranote. Your password always works too.`, key: (f) => `Turn on ${f}` },
  key: { title: 'New recovery key', say: () => 'You get 24 new words. The old ones stop working.', key: () => 'Make a new key' },
  remove: { title: 'Remove the password', say: () => 'Your workspace is no longer encrypted, and opens without asking. Anyone with this iPhone unlocked can read it.', key: () => 'Remove the password' },
};

/** The three that need only the password: Face ID on, a new recovery key, no password any more. */
export function ConfirmSheet({ ask, kind, onClose, onDone }: { ask: Ask; kind: Biometry; onClose(): void; onDone?(): void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string[] | null>(null);
  const job = useJob();
  const face = biometryName(kind);
  const a = ASKS[ask];
  const go = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (ask === 'face') await native.setBiometric(true, password);
      else {
        await reauthWith(password);
        if (ask === 'key') {
          const r = await api.vault.recoveryRegenerate();
          await useVault.getState().refresh();
          return setWords(r.words);
        }
        await flushAll(1500);
        await job.run('Decrypting your workspace', (onEvent) => api.vault.disableEncryption({ password, confirm: 'DECRYPT', onEvent }));
        await native.setBiometric(false).catch(() => undefined);
        await useVault.getState().refresh();
      }
      haptic('success');
      onDone?.();
      onClose();
    } catch (e) {
      haptic('warning');
      if (!hasCode(e, 'CANCELLED')) setError(passwordProblem(e));
    } finally {
      setBusy(false);
    }
  };
  if (words) return <KeySheet words={words} onClose={onClose} />;
  return (
    <PhoneSheet open onClose={() => (job.progress ? undefined : onClose())} title={ask === 'face' ? `Turn on ${face}` : a.title} primary={{ label: a.key(face), onPress: () => void go(), busy, disabled: !password }}>
      {job.progress ? (
        <ProgressLine title="Taking the password away" progress={job.progress} />
      ) : (
        <>
          <p className="ph-settings-say ph-settings-lead">{a.say(face)}</p>
          <PasswordInput
            label="Your password"
            value={password}
            autoFocus
            enter="go"
            error={error}
            onChange={(v) => {
              setPassword(v);
              setError(undefined);
            }}
            onEnter={() => void go()}
          />
        </>
      )}
    </PhoneSheet>
  );
}

/** Before a sheet that starts with a field: the keyboard comes up inside the press. */
export const withKeyboard = (run: () => void) => () => {
  primeKeyboard();
  run();
};
