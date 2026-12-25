/**
 * First run on the iPhone (calm plan, "Welcome"): what to use it for, private or not, Today. Three presses at most
 * without a password. The workspace, its apps and the region come from the same `setup.ts` as on the Mac; the apps build
 * on Today, in the background.
 *
 *   welcome   seven choices, Continue; or bring the workspace from the Mac
 *   private   two equal choices
 *   password  only when asked for, with Face ID beside it
 *   key       the 24 recovery words
 */
import { FileText, LockKeyhole, LockOpen } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, errorMessage } from '@/backend';
import { enterShell } from '@/app/boot';
import { AppMark } from '@/features/vault/AppMark';
import { identity } from '@/features/lifeapps/identity';
import { appsFor, DEFAULT_AUTO_LOCK, USE_CARDS } from '@/features/vault/Onboarding/model';
import { beginSetup, completeFirstRun } from '@/features/vault/Onboarding/setup';
import { notify } from '@/stores/toasts';
import { useVault } from '@/stores/vault';
import { haptic, native } from '../native';
import { Icon } from '../kit/icon';
import { dismissKeyboard, primeKeyboard } from '../kit/keyboard';
import { PhoneButton } from '../kit/PhoneButton';
import { LARGE, useTypeScale } from '../kit/typeScale';
import { expectApps } from '../nav/coming';
import { openBring, useOpenBackup } from '../settings/openBackup';
import { NewPasswordFields, useNewPasswordForm } from './NewPassword';
import { RecoveryWords, useRecoveryKeep } from './RecoveryWords';
import { Stage } from './Stage';
import { biometryName, useBiometry } from './useBiometry';

type Step = 'welcome' | 'private' | 'password' | 'key';

/** Ticked to start with: the ones the phone is used for every day. The rest is one press here, or later in Browse. */
const FIRST_PICKS = ['life-os', 'habits', 'money-hq'];

export default function MobileOnboarding() {
  useOpenBackup();
  const large = useTypeScale() >= LARGE;
  const [step, setStep] = useState<Step>('welcome');
  const [picks, setPicks] = useState<string[]>(FIRST_PICKS);
  const [words, setWords] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [face] = useBiometry();
  const [useFace, setUseFace] = useState(true);
  const form = useNewPasswordForm();
  const keep = useRecoveryKeep(words);
  const made = useRef(false);

  const go = (to: Step) => {
    setError(null);
    setStep(to);
  };

  /** Make the workspace. The plan is saved with it, so an app that is closed now goes on where it was. */
  const create = async (password?: string): Promise<string[]> => {
    const res = await api.vault.create({ password, profile: 'standard', autoLock: DEFAULT_AUTO_LOCK, startNew: useVault.getState().status?.state === 'unavailable' || undefined });
    made.current = true;
    const apps = appsFor({ picks });
    expectApps(apps);
    await beginSetup({ apps, name: '' }).catch(() => undefined);
    if (password && useFace && face && face.kind !== 'none') {
      await native.setBiometric(true, password).catch(() => notify.info(`${biometryName(face.kind)} is not on`, { description: 'Turn it on in Settings, Privacy.' }));
    }
    useVault.getState().setStatus(res.status);
    return res.recoveryWords ?? [];
  };

  const attempt = async (run: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (e) {
      setError(errorMessage(e) || 'Your workspace could not be made. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const open = async () => {
    await completeFirstRun().catch(() => undefined);
    await enterShell({ route: { t: 'home' } });
  };

  const withoutPassword = () =>
    attempt(async () => {
      if (!made.current) await create();
      await open();
    });

  const withPassword = () =>
    attempt(async () => {
      if (!(await form.chosen.check())) return;
      dismissKeyboard();
      setWords(await create(form.password));
      form.setPassword('');
      form.setConfirm('');
      setStep('key');
    });

  const finish = () => attempt(async () => void ((await keep.confirm()) && (await open())));

  const problem = error ? (
    <p className="ph-setup-error" role="alert">
      {error}
    </p>
  ) : null;

  if (step === 'private') {
    return (
      <Stage step={step} title="Keep it private?" sub="Everything stays on this iPhone. A password also keeps out anyone who picks it up." onBack={busy ? undefined : () => go('welcome')}>
        <div className="ph-setup-choices">
          <button
            type="button"
            className="ph-setup-choice"
            disabled={busy}
            onClick={() => {
              primeKeyboard();
              go('password');
            }}
          >
            <Icon icon={LockKeyhole} size={22} />
            <span>
              <b>Lock with a password</b>
              <span>{face && face.kind !== 'none' ? `Encrypted, and opens with ${biometryName(face.kind)}` : 'Encrypted, and only you can open it'}</span>
            </span>
          </button>
          <button type="button" className="ph-setup-choice" disabled={busy} aria-busy={busy || undefined} onClick={() => void withoutPassword()}>
            <Icon icon={LockOpen} size={22} />
            <span>
              <b>Not now</b>
              <span>{busy ? 'Opening Ultranote' : 'Start right away. Settings has it later.'}</span>
            </span>
          </button>
        </div>
        {problem}
      </Stage>
    );
  }

  if (step === 'password') {
    return (
      <Stage
        step={step}
        title="Choose a password"
        sub="Nobody can reset it for you. Next you get a recovery key, the only other way in."
        onBack={busy ? undefined : () => go('private')}
        foot={
          <PhoneButton onPress={() => void withPassword()} disabled={!form.password} busy={busy}>
            {busy ? 'Encrypting your workspace' : 'Continue'}
          </PhoneButton>
        }
      >
        <NewPasswordFields form={form} autoFocus onEnter={() => void withPassword()} face={face ? { kind: face.kind, on: useFace, set: setUseFace } : undefined} />
        {problem}
      </Stage>
    );
  }

  if (step === 'key') {
    return (
      <Stage
        step={step}
        title="Save your recovery key"
        sub="If you forget your password, these 24 words are the only other way in."
        foot={
          <PhoneButton onPress={() => void finish()} disabled={!keep.kept} busy={busy}>
            Start using Ultranote
          </PhoneButton>
        }
      >
        <RecoveryWords words={words} keep={keep} />
        {problem}
      </Stage>
    );
  }

  const toggle = (appId: string) => {
    haptic('tick');
    setPicks((p) => (p.includes(appId) ? p.filter((x) => x !== appId) : [...p, appId]));
  };
  const bring = (
    <PhoneButton variant="text" wide onPress={() => openBring()}>
      Bring your workspace from your Mac
    </PhoneButton>
  );
  // With large text the question and its answers are the screen: the picture and the second line give way to them.
  return (
    <Stage
      step={step}
      title={
        <>
          {large ? null : <AppMark size={44} className="ph-setup-mark" />}
          Welcome to Ultranote
        </>
      }
      sub={large ? undefined : 'Notes, plans and money, in one private place.'}
      foot={
        <div className="ph-setup-keys" data-large={large ? '' : undefined}>
          <PhoneButton onPress={() => go('private')}>Continue</PhoneButton>
          {large ? null : bring}
        </div>
      }
    >
      <h2 id="ph-setup-ask" className="ph-setup-ask">
        What will you use it for?
      </h2>
      <div className="ph-setup-picks" role="group" aria-labelledby="ph-setup-ask">
        {USE_CARDS.map((c) => {
          const on = c.appId === null || picks.includes(c.appId);
          const inner = (
            <>
              <Icon icon={c.appId ? identity(c.appId).icon : FileText} />
              <span>{c.label}</span>
            </>
          );
          return c.appId === null ? (
            <div key={c.key} className="ph-setup-pick" data-on="" data-fixed="">
              {inner}
              <em>Always here</em>
            </div>
          ) : (
            <button key={c.key} type="button" role="checkbox" aria-checked={on} className="ph-setup-pick" data-on={on ? '' : undefined} onClick={() => toggle(c.appId as string)}>
              {inner}
              <i aria-hidden>
                <svg viewBox="0 0 22 22" width={22} height={22} fill="none">
                  <path pathLength={1} d="M6 11.4l3.2 3.2L16 7.8" />
                </svg>
              </i>
            </button>
          );
        })}
      </div>
      {large ? bring : null}
    </Stage>
  );
}
