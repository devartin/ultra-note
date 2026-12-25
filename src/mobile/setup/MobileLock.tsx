/**
 * The lock on the iPhone (calm plan, "Lock"): the date and Face ID, nothing else. The password shows when Face ID is off,
 * did not work or was turned down; the recovery words are one press further. Nothing from the workspace is on screen but
 * its name.
 *
 * Unlocking only sets the vault's status: boot.ts sees that and opens the app.
 */
import { Fingerprint, ScanFace } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, hasCode, isApiError } from '@/backend';
import { readLockIdentity } from '@/features/vault/identity';
import { dayText } from '@/lib/dates';
import { notify } from '@/stores/toasts';
import { useVault } from '@/stores/vault';
import { motionMs } from '@/ui/motion/register';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';
import { haptic, native } from '../native';
import { Icon } from '../kit/icon';
import { dismissKeyboard, primeKeyboard } from '../kit/keyboard';
import { PhoneButton } from '../kit/PhoneButton';
import { useOpenBackup } from '../settings/openBackup';
import { NewPasswordFields, useNewPasswordForm } from './NewPassword';
import { PasswordInput } from './PasswordInput';
import { Stage } from './Stage';
import { biometryName, useBiometry } from './useBiometry';
import { fmtWait, useCountdown } from './wait';
import { WordsInput, wordsIn } from './WordsInput';

type Mode = 'asking' | 'face' | 'password' | 'words' | 'renew';

/** What a try told us: how long to wait, and a sentence when it was not simply a wrong password. */
const waitOf = (e: unknown): number => (isApiError(e) ? (e.details?.retryAfterMs ?? 0) : 0);

export default function MobileLock() {
  useOpenBackup();
  const status = useVault((s) => s.status);
  const unlocking = useVault((s) => s.unlocking);
  const [name] = useState(() => readLockIdentity().workspaceName);
  const [face] = useBiometry();
  const [mode, setMode] = useState<Mode>('asking');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [tried, setTried] = useState(false);
  const [until, setUntil] = useState(() => (status?.retryAfterMs ? Date.now() + status.retryAfterMs : 0));
  const wait = useCountdown(until);
  const field = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLDivElement>(null);

  // ── Face ID: asked for once each time the phone shows this screen, never right after "Lock now".
  const asked = useRef(false);
  const askFace = useCallback(async () => {
    asked.current = true;
    try {
      const next = await native.unlockBiometric();
      if (!next) return;
      haptic('success');
      useVault.getState().setStatus(next);
    } catch (e) {
      setError(hasCode(e, 'AUTH_REQUIRED') && errorMessage(e) ? `${errorMessage(e)}.` : undefined);
      setMode('password');
    }
  }, []);

  useEffect(() => {
    if (!face) return;
    if (!face.enabled) return setMode('password');
    setMode('face');
    const ask = () => {
      if (document.visibilityState === 'hidden') asked.current = false;
      else if (!asked.current) void askFace();
    };
    if (useVault.getState().lastLockReason === 'manual') asked.current = true;
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => document.removeEventListener('visibilitychange', ask);
  }, [face, askFace]);

  // ── the password
  const unlock = async () => {
    if (!password || unlocking || wait > 0) return;
    setError(undefined);
    try {
      await useVault.getState().unlock(password);
      haptic('success');
    } catch (e) {
      if (waitOf(e)) setUntil(Date.now() + waitOf(e));
      haptic('warning');
      setTried(true);
      if (hasCode(e, 'BAD_PASSWORD')) {
        setPassword('');
        setError('That password isn’t right.');
        // motion: shake
        if (!isReducedMotion()) form.current?.animate([{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: motionMs('shake') });
        field.current?.focus();
      } else if (!hasCode(e, 'RATE_LIMITED')) setError(errorMessage(e) || 'Ultranote couldn’t unlock. Try again.');
    }
  };

  // ── the recovery key
  const [words, setWords] = useState('');
  const renew = useNewPasswordForm();
  const list = wordsIn(words);
  const recover = async () => {
    if (unlocking || !(await renew.chosen.check())) return;
    setError(undefined);
    dismissKeyboard();
    try {
      await useVault.getState().unlockWithRecovery(list, renew.password);
      haptic('success');
      notify.success('Password changed', { description: 'Your recovery key still works.' });
    } catch (e) {
      haptic('warning');
      if (waitOf(e)) setUntil(Date.now() + waitOf(e));
      if (hasCode(e, 'RATE_LIMITED')) setError('Too many tries. Wait a moment, then try again.');
      else if (hasCode(e, 'CRYPTO', 'BAD_PASSWORD') || (hasCode(e, 'INVALID') && isApiError(e) && e.details?.field !== 'newPassword')) {
        setError('Those words don’t match. Check their order and spelling, and use the newest key if you made more than one.');
        setMode('words');
      } else setError(errorMessage(e) || 'Ultranote couldn’t unlock. Try again.');
    }
  };

  const to = (next: Mode) => {
    setError(undefined);
    setMode(next);
  };
  const toPassword = () => {
    primeKeyboard();
    to('password');
  };

  if (mode === 'words' || mode === 'renew') {
    const onWords = mode === 'words';
    return (
      <Stage
        step={mode}
        look="lock"
        title={onWords ? 'Use your recovery key' : 'Choose a new password'}
        sub={onWords ? undefined : 'It replaces the one you forgot.'}
        onBack={unlocking ? undefined : () => to(onWords ? 'password' : 'words')}
        foot={
          onWords ? (
            <PhoneButton
              disabled={list.length !== 24}
              onPress={() => {
                primeKeyboard();
                to('renew');
              }}
            >
              Continue
            </PhoneButton>
          ) : (
            <PhoneButton onPress={() => void recover()} busy={unlocking} disabled={wait > 0 || !renew.password}>
              {wait > 0 ? `Try again in ${fmtWait(wait)}` : unlocking ? 'Unlocking' : 'Unlock'}
            </PhoneButton>
          )
        }
      >
        {onWords ? (
          <WordsInput
            value={words}
            onChange={(v) => {
              setWords(v);
              setError(undefined);
            }}
            error={error}
            autoFocus
          />
        ) : (
          <>
            <NewPasswordFields form={renew} label="New password" autoFocus onEnter={() => void recover()} />
            {error ? (
              <p className="ph-setup-error" role="alert">
                {error}
              </p>
            ) : null}
          </>
        )}
      </Stage>
    );
  }

  return (
    <Stage
      // The same screen with Face ID and with the password: the date stays where it is.
      step="lock"
      look="lock"
      title={dayText(new Date(), { weekday: 'long', month: 'long', day: 'numeric' })}
      sub={name}
      foot={
        mode === 'face' && face ? (
          <div className="ph-setup-face">
            <button type="button" aria-label={`Unlock with ${biometryName(face.kind)}`} onClick={() => void askFace()}>
              <Icon icon={face.kind === 'touch' ? Fingerprint : ScanFace} size={30} />
            </button>
            <PhoneButton variant="text" onPress={toPassword}>
              Use password
            </PhoneButton>
          </div>
        ) : mode === 'password' ? (
          <div ref={form} className="ph-setup-unlock">
            <PasswordInput
              bare
              label="Password"
              value={password}
              onChange={(v) => {
                setPassword(v);
                setError(undefined);
              }}
              inputRef={field}
              autoFocus={!!face?.enabled}
              disabled={wait > 0}
              enter="go"
              onEnter={() => void unlock()}
              error={error}
            />
            <PhoneButton onPress={() => void unlock()} busy={unlocking} disabled={wait > 0 || !password}>
              {wait > 0 ? `Try again in ${fmtWait(wait)}` : unlocking ? 'Unlocking' : 'Unlock'}
            </PhoneButton>
            <PhoneButton
              variant="text"
              wide
              onPress={() => {
                primeKeyboard();
                to('words');
              }}
            >
              {tried ? 'Use your recovery key' : 'Trouble unlocking?'}
            </PhoneButton>
          </div>
        ) : null
      }
    />
  );
}
