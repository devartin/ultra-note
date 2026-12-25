/**
 * Lock screen (SPEC §6.3, §9.9, §9.10): whose workspace it is, why it is locked, the password. No app content is
 * mounted. A wrong password shakes the field; Caps Lock shows a chip; backoff shows a live countdown inside the disabled
 * button; the KDF shows a moving line. On success the vault store flips to unlocked and boot.ts enters the shell (App
 * animates the hand-off).
 *
 * Motion (register vaultUnlock, C3): the screen is all there from the first frame, ready for typing; on success the mark
 * opens while the stage fades, done within 440ms. Reduced motion: opacity only, ≤ 80ms.
 */
import { ArrowLeft } from "lucide-react";
import { AnimatePresence, m, useAnimationControls, useIsPresent } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { hasCode, isApiError, errorMessage } from "@/backend";
import { preloadShell } from "@/app/boot";
import { WindowControls } from "@/features/shell/WindowControls";
import { useVault } from "@/stores/vault";
import { Button } from "@/ui/Button";
import { shake } from "@/ui/motion/presets";
import { REDUCED_FADE_MS } from "@/ui/motion/register";
import { ease } from "@/ui/motion/tokens";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { AppMark } from "./AppMark";
import { PasswordField } from "./PasswordField";
import { RecoveryUnlock } from "./RecoveryUnlock";
import { readLockIdentity } from "./identity";
import "./vault.css";

/**
 * Why the lock screen is showing. The reason survives the desktop reload that follows a lock (boot.ts keeps it in
 * sessionStorage); a fresh launch has no reason and says nothing about locking automatically.
 */
export function captionFor(reason: string | null, idleMinutes: number | null): string {
  const idle = idleMinutes === null ? null : idleMinutes >= 60 ? `${idleMinutes / 60} hour${idleMinutes === 60 ? "" : "s"}` : `${idleMinutes} minute${idleMinutes === 1 ? "" : "s"}`;
  switch (reason) {
    case "manual":
      return "You locked Ultranote";
    case "idle":
      return idle ? `Locked automatically after ${idle} without use` : "Locked automatically";
    case "sleep":
      return "Locked when your computer went to sleep";
    case "screen":
      return "Locked when your screen locked";
    case "blur":
      return "Locked while Ultranote was in the background";
    case "session_max":
      return "Locked at the end of the session limit";
    case "panic":
      return "Locked";
    default:
      return "Your workspace is encrypted";
  }
}

/** A sentence for an unlock that failed for a reason other than a wrong password or a lockout. */
function friendlyUnlockError(e: unknown): string {
  const msg = errorMessage(e);
  if (!msg) return "Ultranote couldn’t unlock. Try again.";
  return /^[a-z]/.test(msg) ? msg.charAt(0).toUpperCase() + msg.slice(1) : msg;
}

/**
 * Seconds left in a lockout. Wakes once per displayed second (at the moment the shown number changes) and stops at
 * zero: no 4 Hz interval, nothing left running after the wait ends.
 */
function useCountdown(untilMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (untilMs <= Date.now()) return;
    let t = 0;
    const tick = () => {
      const n = Date.now();
      setNow(n);
      if (n >= untilMs) return;
      t = window.setTimeout(tick, ((untilMs - n) % 1000 || 1000) + 5);
    };
    tick();
    return () => window.clearTimeout(t);
  }, [untilMs]);
  return Math.max(0, Math.ceil((untilMs - now) / 1000));
}

function fmtWait(s: number): string {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export default function LockScreen() {
  const status = useVault((s) => s.status);
  const unlocking = useVault((s) => s.unlocking);
  const reason = useVault((s) => s.lastLockReason);
  const reduced = useReducedMotionPref();
  const identity = useMemo(readLockIdentity, []);
  const [mode, setMode] = useState<"password" | "recovery">("password");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lockoutUntil, setLockoutUntil] = useState(() => (status?.retryAfterMs ? Date.now() + status.retryAfterMs : 0));
  const wait = useCountdown(lockoutUntil);
  const controls = useAnimationControls();
  const inputRef = useRef<HTMLInputElement>(null);
  const present = useIsPresent();

  useEffect(() => {
    // Warm the shell while the user types (§12: preload shell chunks during the KDF).
    const t = window.setTimeout(() => void preloadShell(), 400);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (status?.retryAfterMs) setLockoutUntil((cur) => Math.max(cur, Date.now() + status.retryAfterMs));
  }, [status?.retryAfterMs]);

  useEffect(() => {
    if (wait === 0 && lockoutUntil) inputRef.current?.focus();
  }, [wait, lockoutUntil]);

  const attempts = status?.failedAttempts ?? 0;

  const submit = async () => {
    if (!password || unlocking || wait > 0) return;
    setError(null);
    void preloadShell();
    try {
      await useVault.getState().unlock(password);
    } catch (e) {
      const retry = isApiError(e) ? e.details?.retryAfterMs : undefined;
      if (retry) setLockoutUntil(Date.now() + retry);
      if (hasCode(e, "BAD_PASSWORD")) {
        const tries = Math.max(attempts + 1, useVault.getState().status?.failedAttempts ?? 0);
        setError(tries >= 3 ? `That password isn’t right. After 5 tries you’ll wait a little before trying again.` : "That password isn’t right. Try again.");
        setPassword("");
        if (!reduced) void controls.start(shake);
      } else if (hasCode(e, "RATE_LIMITED")) {
        setError(null);
      } else {
        setError(friendlyUnlockError(e));
      }
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const name = identity.workspaceName || "Ultranote";

  return (
    <m.div
      className="emp-stage emp-lock-stage"
      onScroll={(e) => e.currentTarget.scrollLeft && (e.currentTarget.scrollLeft = 0)}
      initial={{ opacity: 0 }}
      // motion: vaultUnlock
      animate={{ opacity: 1, transition: { duration: 0.2 } }}
      // motion: vaultUnlock (the stage leaves 200–440ms after success)
      exit={{ opacity: 0, transition: reduced ? { duration: REDUCED_FADE_MS / 1000 } : { duration: 0.24, delay: 0.2, ease: ease.out } }}
      style={{ pointerEvents: present ? undefined : "none" }}
    >
      <div className="emp-stage-drag drag-region" data-tauri-drag-region />
      <WindowControls className="absolute right-0 top-0" />
      <div className="emp-lock-card" data-wide={mode === "recovery" ? "" : undefined} role="dialog" aria-modal="true" aria-labelledby="lock-title">
        <AnimatePresence mode="wait" initial={false}>
          {mode === "password" ? (
            <m.div
              key="pw"
              initial={{ opacity: 0 }}
              // motion: vaultUnlock (back from the recovery panel)
              animate={{ opacity: 1, transition: { duration: 0.2, ease: ease.out } }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: ease.in } }}
            >
              <header className="emp-lock-head">
                <AppMark size={48} stage={present ? "rest" : "open"} />
                <h1 id="lock-title" className="emp-lock-name">
                  {name}
                </h1>
                <p className="emp-lock-why">{captionFor(reason, status?.autoLock.idleMinutes ?? 15)}</p>
              </header>
              <m.form
                className="emp-lock-form"
                aria-busy={unlocking || undefined}
                animate={controls}
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <PasswordField
                  inputRef={inputRef}
                  value={password}
                  onChange={(v) => {
                    setPassword(v);
                    if (error) setError(null);
                  }}
                  placeholder="Password"
                  aria-label="Password"
                  autoFocus
                  disabled={wait > 0}
                  error={error}
                  helper={!error && attempts >= 3 && wait === 0 ? `${attempts} wrong tries so far. After 5, each wait gets a little longer.` : undefined}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="xl"
                  block
                  className="relative overflow-hidden"
                  disabled={wait > 0 || !password}
                  onClick={(e) => {
                    if (unlocking) e.preventDefault();
                  }}
                >
                  {wait > 0 ? <span className="tabular">Try again in {fmtWait(wait)}</span> : unlocking ? "Unlocking…" : "Unlock"}
                  {unlocking ? <span className="emp-kdf-shimmer" aria-hidden /> : null}
                </Button>
                <Button variant="link" className="emp-lock-other" onClick={() => setMode("recovery")}>
                  Use recovery key
                </Button>
              </m.form>
            </m.div>
          ) : (
            <m.div
              key="rec"
              initial={{ opacity: 0 }}
              // motion: vaultUnlock (the recovery panel)
              animate={{ opacity: 1, transition: { duration: 0.2, ease: ease.out } }}
              exit={{ opacity: 0, transition: { duration: 0.12, ease: ease.in } }}
            >
              <Button variant="ghost" icon={ArrowLeft} className="-ml-3 mb-4" onClick={() => setMode("password")}>
                Back
              </Button>
              <RecoveryUnlock lockoutUntil={lockoutUntil} onLockout={(ms) => setLockoutUntil(Date.now() + ms)} />
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </m.div>
  );
}
