/**
 * The two first-run screens (1.0 brief §2.5): the heading, the choices, what a choice needs, and one key at the foot,
 * which stays in sight on a small window. Plain copy: what the screen does, no coaching, no jargon (§1).
 */
import { Check, FileText, LockKeyhole, LockOpen, type LucideIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { identity } from "@/features/lifeapps/identity";
import { isMac } from "@/lib/platform";
import { Button } from "@/ui/Button";
import { Input } from "@/ui/Input";
import { Progress } from "@/ui/Progress";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { NewPasswordFields } from "../NewPasswordFields";
import { RecoveryCeremony } from "../RecoveryCeremony";
import { useNewPassword } from "../newPassword";
import { USE_CARDS, type Draft, type PrivacyChoice } from "./model";

const here = isMac ? "on this Mac" : "on this computer";

// ───────────────────────────────────────────────────────────────────────────── shared

export function StepHeading({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Focus moves to the screen's heading, unless a field on the screen asked for autofocus.
    const t = window.setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body && ref.current?.closest(".onb-panel")?.contains(active)) return;
      ref.current?.focus({ preventScroll: true });
    }, 30);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <>
      <h1 ref={ref} tabIndex={-1} className="onb-title">
        {title}
      </h1>
      {sub ? <p className="onb-sub">{sub}</p> : null}
    </>
  );
}

/** The foot of a screen: the key across the column, and the way back as a quiet word under it. */
export function Footer({ back, children }: { back?: (() => void) | null; children: ReactNode }) {
  return (
    <>
      <div className="onb-foot">{children}</div>
      {back !== undefined ? (
        <p className="onb-aside">
          <button type="button" className="onb-link" disabled={!back} onClick={() => back?.()}>
            Back
          </button>
        </p>
      ) : null}
    </>
  );
}

/** A height + opacity reveal (160 ms; instant under reduced motion). */
function Reveal({ show, children, id }: { show: boolean; children: ReactNode; id: string }) {
  const reduced = useReducedMotionPref();
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <m.div
          key={id}
          className="onb-reveal"
          initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
          // motion: sectionExpand
          animate={reduced ? { opacity: 1, transition: { duration: 0.08 } } : { opacity: 1, height: "auto", transition: { duration: 0.16, ease: [0.2, 0, 0, 1] } }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.06 } } : { opacity: 0, height: 0, transition: { duration: 0.12 } }}
        >
          {children}
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}

// ───────────────────────────────────────────────────────────────────────────── 1 · welcome

export function WelcomeStep({ draft, update, next, onBackup }: { draft: Draft; update: (p: Partial<Draft>) => void; next: () => void; onBackup: () => void }) {
  const picks = new Set(draft.picks);
  const toggle = (appId: string) => {
    const set = new Set(picks);
    if (set.has(appId)) set.delete(appId);
    else set.add(appId);
    update({ picks: USE_CARDS.flatMap((c) => (c.appId && set.has(c.appId) ? [c.appId] : [])) });
  };
  const askId = useId();
  return (
    <div className="onb-screen">
      <StepHeading title="Welcome to Ultranote" sub={`Notes, plans and money, in one private place ${here}.`} />
      <div className="onb-field">
        <Input
          label={
            <span className="onb-label">
              Your first name <span className="onb-section-note">Optional</span>
            </span>
          }
          wrapperClassName="emp-input-xl"
          value={draft.name}
          maxLength={60}
          autoComplete="given-name"
          onChange={(e) => update({ name: e.currentTarget.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              next();
            }
          }}
          autoFocus
        />
      </div>
      <div className="onb-ask">
        <h2 id={askId} className="onb-section">
          What will you use it for?
        </h2>
        <p className="onb-section-note">Change this any time</p>
      </div>
      <div className="onb-cards" role="group" aria-labelledby={askId}>
        {USE_CARDS.map((c) => (
          <Choice
            key={c.key}
            role="checkbox"
            icon={c.appId ? identity(c.appId).icon : FileText}
            title={c.label}
            description={c.detail}
            selected={c.appId === null || picks.has(c.appId)}
            fixed={c.appId === null}
            onSelect={() => c.appId && toggle(c.appId)}
          />
        ))}
      </div>
      <Footer>
        <Button variant="primary" size="xl" className="onb-go" onClick={next}>
          Continue
        </Button>
      </Footer>
      <p className="onb-aside">
        Used Ultranote before?{" "}
        <button type="button" className="onb-link" onClick={onBackup}>
          Open a backup…
        </button>
      </p>
    </div>
  );
}

/** One line of a list of choices: what it is, a few quiet words, and its tick. */
function Choice({ role, icon: Icon, title, description, selected, fixed, stacked, onSelect }: { role: "checkbox" | "radio"; icon: LucideIcon; title: string; description: string; selected: boolean; fixed?: boolean; stacked?: boolean; onSelect: () => void }) {
  return (
    <button type="button" role={role} aria-checked={selected} disabled={fixed} className="onb-card" data-stacked={stacked ? "" : undefined} data-fixed={fixed ? "" : undefined} onClick={onSelect}>
      <Icon className="onb-card-icon" aria-hidden />
      <span className="emp-choice-title">{title}</span>
      <span className="emp-choice-desc">{description}</span>
      {fixed ? (
        <Check className="onb-card-kept" aria-hidden />
      ) : (
        <span className="emp-check" data-shape={role === "radio" ? "round" : undefined} data-state={selected ? "checked" : "unchecked"} aria-hidden>
          <span className="emp-check-cap" />
          <span className="emp-check-ind">
            <svg viewBox="0 0 12 12" fill="none">
              <path className="emp-check-tick" pathLength={1} d="M2.5 6.4 4.9 8.7 9.6 3.6" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </span>
      )}
    </button>
  );
}

// ───────────────────────────────────────────────────────────────────────────── 2 · keep it private?

export interface PrivateStepProps {
  draft: Draft;
  update: (p: Partial<Draft>) => void;
  back: (() => void) | null;
  creating: boolean;
  opening: boolean;
  error: string | null;
  onCreate: () => void;
  onStart: () => void;
}

export function PrivateStep(props: PrivateStepProps) {
  const { draft } = props;
  // Once the encrypted workspace exists, the screen turns into its recovery key.
  if (draft.vaultCreated && draft.recoveryWords) return <RecoveryPart {...props} words={draft.recoveryWords} />;
  return <ChoosePart {...props} />;
}

function ChoosePart({ draft, update, back, creating, opening, error, onCreate, onStart }: PrivateStepProps) {
  // A press on the card moves on to the password; the arrow keys stay on the cards.
  const [toPassword, setToPassword] = useState(false);
  const cards = useRef<HTMLDivElement>(null);
  const withPassword = draft.privacy === "password";
  const chosen = useNewPassword(draft.password, draft.confirm);

  /** Continue, or Enter in a password field. */
  const submit = async () => {
    if (!creating && draft.password && (await chosen.check())) onCreate();
  };

  const choose = (privacy: PrivacyChoice, focusPassword: boolean) => {
    setToPassword(focusPassword);
    update({ privacy });
    if (focusPassword) chosen.passwordRef.current?.focus();
  };
  // Arrows move between the two, as in any pair of radio buttons; Enter on "Not now" once it is chosen goes on.
  const onCardKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const radios = [...(cards.current?.querySelectorAll<HTMLButtonElement>("[role=radio]") ?? [])];
    const at = radios.indexOf(e.target as HTMLButtonElement);
    if (at < 0) return;
    if (e.key === "Enter" && at === 1 && draft.privacy === "none") {
      e.preventDefault();
      onStart();
    } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      radios[1 - at]?.focus();
      choose(at === 0 ? "none" : "password", false);
    }
  };

  return (
    <div className="onb-screen">
      <StepHeading title="Keep it private?" sub={`Everything stays ${here}. A password also keeps it from anyone else who uses it.`} />
      <div ref={cards} className="onb-cards" role="radiogroup" aria-label="Keep it private?" onKeyDown={onCardKey}>
        <Choice role="radio" stacked icon={LockKeyhole} title="Lock with a password" description="Encrypted. You type it to open Ultranote." selected={withPassword} onSelect={() => choose("password", true)} />
        <Choice role="radio" stacked icon={LockOpen} title="Not now" description="You can add a password any time in Settings." selected={draft.privacy === "none"} onSelect={() => choose("none", false)} />
      </div>
      <div className="onb-form">
        <Reveal show={withPassword} id="pw">
          <div className="onb-secret">
            <NewPasswordFields password={draft.password} confirm={draft.confirm} onChange={update} chosen={chosen} onEnter={() => void submit()} autoFocus={toPassword} />
            <p className="onb-note">Nobody can reset a forgotten password. Next you get a recovery key, the only other way in.</p>
          </div>
        </Reveal>
        {error ? (
          <p className="emp-helper mt-4" data-invalid="" role="alert">
            <span>{error}</span>
          </p>
        ) : null}
      </div>
      <Footer back={creating || opening ? null : back}>
        {withPassword ? (
          <Button variant="primary" size="xl" className="onb-go" onClick={() => void submit()} disabled={!draft.password} loading={creating}>
            Continue
          </Button>
        ) : (
          <Button variant="primary" size="xl" className="onb-go" onClick={onStart} disabled={draft.privacy !== "none"} loading={opening}>
            Start using Ultranote
          </Button>
        )}
      </Footer>
      {/* Under the button: above it, the words pushed the button away from the click on its way (newcomer). */}
      <Reveal show={draft.privacy === "none"} id="none">
        <p className="onb-note">Anyone who can use your account {here} can open your files. Backups stay off until you turn them on in Settings.</p>
      </Reveal>
      <AnimatePresence>
        {creating && withPassword ? (
          <m.div
            key="securing"
            className="onb-forge"
            initial={{ opacity: 0 }}
            // motion: vaultUnlock (part of setting up the lock)
            animate={{ opacity: 1, transition: { duration: 0.18 } }}
            exit={{ opacity: 0, transition: { duration: 0.24, delay: 0.1 } }}
            role="status"
            aria-live="polite"
          >
            <span className="onb-forge-label">Encrypting your workspace…</span>
            <Progress indeterminate aria-label="Encrypting your workspace" />
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function RecoveryPart({ words, opening, error, onStart }: PrivateStepProps & { words: string[] }) {
  return (
    <RecoveryCeremony
      intro={<StepHeading title="Save your recovery key" sub="If you ever forget your password, these 24 words are the only other way in." />}
      words={words}
      allowSkip={false}
      continueLabel="Start using Ultranote"
      busy={opening}
      problem={error}
      onDone={() => onStart()}
    />
  );
}
