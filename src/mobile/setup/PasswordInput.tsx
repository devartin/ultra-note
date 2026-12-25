/**
 * A password on the phone: its own line, so a long one can be read, an eye that shows it, and (for a new one) how hard
 * it is to guess. What counts as strong enough is `features/vault/strength.ts`, the same rule Rust enforces.
 */
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { api, latestRequest } from '@/backend';
import type { PasswordStrength } from '@/backend/types';
import { LEVEL_LABEL, guessTime, strengthLevel, strengthTip } from '@/features/vault/strength';
import './setup.css';

export interface PasswordInputProps {
  label: string;
  value: string;
  onChange(v: string): void;
  error?: string;
  hint?: ReactNode;
  /** A password being chosen, not typed again from memory. */
  fresh?: boolean;
  /** Say how hard it is to guess. */
  strength?: boolean;
  /** Show the label as the placeholder: one field that is alone on its screen. */
  bare?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  enter?: HTMLAttributes<HTMLInputElement>['enterKeyHint'];
  onEnter?(): void;
  inputRef?: Ref<HTMLInputElement>;
}

export function PasswordInput({ label, value, onChange, error, hint, fresh, strength, bare, disabled, autoFocus, enter = 'done', onEnter, inputRef }: PasswordInputProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const note = error ?? hint;
  return (
    <div className="ph-setup-field" data-error={error ? '' : undefined}>
      <label htmlFor={id} className={bare ? 'ph-sr' : undefined}>
        {label}
      </label>
      <div className="ph-setup-well">
        <input
          ref={inputRef}
          id={id}
          type={shown ? 'text' : 'password'}
          value={value}
          placeholder={bare ? label : undefined}
          disabled={disabled}
          autoFocus={autoFocus}
          autoCapitalize="none"
          autoComplete={fresh ? 'new-password' : 'current-password'}
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={enter}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? `${id}-note` : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (onEnter) onEnter();
            else e.currentTarget.blur();
          }}
        />
        <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onPointerDown={(e) => e.preventDefault()} onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={20} strokeWidth={1.75} aria-hidden /> : <Eye size={20} strokeWidth={1.75} aria-hidden />}
        </button>
      </div>
      {note ? (
        <p id={`${id}-note`} role={error ? 'alert' : undefined}>
          {note}
        </p>
      ) : strength && value ? (
        <Meter password={value} />
      ) : null}
    </div>
  );
}

const STEPS = [0, 1, 2, 3];

function Meter({ password }: { password: string }) {
  const s = useStrength(password);
  const chars = [...password].length;
  const level = s ? strengthLevel(s, chars) : 0;
  const tip = s ? strengthTip(s, chars) : undefined;
  return (
    <div className="ph-setup-meter" data-level={s ? level : undefined} role="status">
      <span aria-hidden>
        {STEPS.map((i) => (
          <i key={i} data-on={s && i < Math.max(1, level) ? '' : undefined} />
        ))}
      </span>
      <p>
        {s ? (
          <>
            <b>{LEVEL_LABEL[level]}</b> {s.common ? 'On lists of leaked passwords' : level < 2 && tip ? tip : guessTime(s)}
          </>
        ) : (
          ' '
        )}
      </p>
    </div>
  );
}

/** `password_strength`, a moment after the last key; answers that arrive late are dropped. */
function useStrength(password: string): PasswordStrength | null {
  const [res, setRes] = useState<PasswordStrength | null>(null);
  const latest = useMemo(() => latestRequest(), []);
  useEffect(() => {
    const req = latest.next();
    const t = window.setTimeout(() => {
      api.password.strength({ password }).then(
        (r) => latest.isLatest(req) && setRes(r),
        () => undefined,
      );
    }, 90);
    return () => window.clearTimeout(t);
  }, [password, latest]);
  return res;
}
