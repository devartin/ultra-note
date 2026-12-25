/**
 * The 24 recovery words, a way to keep them (copy, or the share sheet: Files, Notes, a password manager) and the one
 * tick that says they are kept. The key of the screen or sheet around it calls `confirm()`.
 */
import { useState } from 'react';
import { api, errorMessage } from '@/backend';
import { usePrivacy } from '@/stores/privacy';
import { notify } from '@/stores/toasts';
import { Check } from '../kit/Check';
import { PhoneButton } from '../kit/PhoneButton';
import './setup.css';

/** Rust compares three of the words; the person has them on screen, so which three does not matter. */
const ASKED = [0, 11, 23];

export interface RecoveryKeep {
  kept: boolean;
  setKept(v: boolean): void;
  busy: boolean;
  error: string | null;
  /** Record that the key is saved. False when that did not work (`error` says why). */
  confirm(): Promise<boolean>;
}

export function useRecoveryKeep(words: readonly string[]): RecoveryKeep {
  const [kept, setKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    kept,
    setKept,
    busy,
    error,
    async confirm() {
      setBusy(true);
      setError(null);
      try {
        const { confirmed } = await api.vault.recoveryConfirm({ positions: ASKED, words: ASKED.map((i) => words[i] ?? '') });
        if (!confirmed) setError('That did not work. Try again.');
        return confirmed;
      } catch (e) {
        setError(errorMessage(e) || 'That did not work. Try again.');
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}

export function RecoveryWords({ words, keep }: { words: readonly string[]; keep: RecoveryKeep }) {
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const r = await api.vault.recoverySaveFile({ words: [...words] });
      if (r.saved) keep.setKept(true);
    } catch (e) {
      notify.fromError(e, 'Couldn’t save the recovery key');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="ph-setup-recovery">
      <ol className="ph-setup-words" aria-label="Recovery key, 24 words" data-sensitive="">
        {words.map((w, i) => (
          <li key={i} aria-label={`${i + 1}, ${w}`}>
            <span aria-hidden>{i + 1}</span>
            <span aria-hidden>{w}</span>
          </li>
        ))}
      </ol>
      <div className="ph-setup-pair">
        <PhoneButton variant="quiet" onPress={() => void save()} busy={saving}>
          Save
        </PhoneButton>
        <PhoneButton variant="quiet" onPress={() => void usePrivacy.getState().copySensitive(words.join(' '))}>
          Copy
        </PhoneButton>
      </div>
      <div className="ph-setup-kept">
        <Check checked={keep.kept} onChange={keep.setKept} label="I’ve saved my recovery key" />
        <button type="button" tabIndex={-1} aria-hidden onClick={() => keep.setKept(!keep.kept)}>
          I’ve saved my recovery key
        </button>
      </div>
      <p className="ph-setup-note">Without your password and without this key, nobody can open your workspace, not even Ultranote.</p>
      {keep.error ? (
        <p className="ph-setup-error" role="alert">
          {keep.error}
        </p>
      ) : null}
    </div>
  );
}
