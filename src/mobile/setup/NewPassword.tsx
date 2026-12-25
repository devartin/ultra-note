/**
 * Choosing a password, wherever that happens: first run, Settings, a change, after the recovery words. One password
 * typed twice, five words offered instead, and Face ID along with it when this iPhone has it.
 */
import { useState } from 'react';
import { api } from '@/backend';
import { useNewPassword } from '@/features/vault/newPassword';
import { MIN_PASSWORD_CHARS } from '@/features/vault/strength';
import { usePrivacy } from '@/stores/privacy';
import { SwitchRow } from '../kit/Fields';
import { PasswordInput } from './PasswordInput';
import { biometryName, type Biometry } from './useBiometry';

export interface NewPasswordForm {
  password: string;
  confirm: string;
  setPassword(v: string): void;
  setConfirm(v: string): void;
  chosen: ReturnType<typeof useNewPassword>;
  suggested: string | null;
  suggest(): Promise<void>;
  /** Something is typed that closing would lose. */
  dirty: boolean;
}

/** `current`: the password being replaced; the new one has to be another. */
export function useNewPasswordForm(current?: string): NewPasswordForm {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [suggested, setSuggested] = useState<string | null>(null);
  const chosen = useNewPassword(password, confirm, current);
  return {
    password,
    confirm,
    setPassword,
    setConfirm,
    chosen,
    suggested: suggested === password ? suggested : null,
    dirty: password !== '',
    async suggest() {
      const r = await api.password.generate().catch(() => null);
      if (!r) return;
      setSuggested(r.passphrase);
      setPassword(r.passphrase);
      setConfirm(r.passphrase);
    },
  };
}

export function NewPasswordFields({ form, label = 'Password', autoFocus, onEnter, face }: { form: NewPasswordForm; label?: string; autoFocus?: boolean; onEnter(): void; /** The Face ID switch; leave it out when the phone has none. */ face?: { kind: Biometry; on: boolean; set(on: boolean): void } }) {
  const { password, confirm, setPassword, setConfirm, chosen, suggested } = form;
  return (
    <div className="ph-setup-fields">
      <PasswordInput
        label={label}
        value={password}
        onChange={setPassword}
        fresh
        strength
        autoFocus={autoFocus}
        enter="next"
        inputRef={chosen.passwordRef}
        onEnter={() => chosen.confirmRef.current?.focus()}
        error={chosen.passwordError}
        hint={password ? undefined : `At least ${MIN_PASSWORD_CHARS} characters. Four unrelated words work well.`}
      />
      {suggested ? (
        <div className="ph-setup-suggested" role="status">
          <p className="ph-selectable" data-sensitive="">
            {suggested}
          </p>
          <p>Write it down or keep it in a password manager.</p>
          <button type="button" className="ph-setup-text" onClick={() => void usePrivacy.getState().copySensitive(suggested)}>
            Copy
          </button>
        </div>
      ) : null}
      <PasswordInput label="Type it again" value={confirm} onChange={setConfirm} fresh enter="done" inputRef={chosen.confirmRef} onEnter={onEnter} error={chosen.confirmError} />
      {password ? null : (
        <button type="button" className="ph-setup-text" onClick={() => void form.suggest()}>
          Suggest a password
        </button>
      )}
      {face && face.kind !== 'none' ? <SwitchRow label={`Also unlock with ${biometryName(face.kind)}`} checked={face.on} onChange={face.set} /> : null}
    </div>
  );
}
