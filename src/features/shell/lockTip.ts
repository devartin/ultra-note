/**
 * The "when does it lock" part of the lock button's tooltip (FV-18 / fv-ee#1). It names only a trigger that can fire:
 * the idle timer first (with its countdown), else the sleep and screen-lock signals the workspace listens for and this
 * computer reports (`VaultStatus.lockTriggers`; absent from older backends, so treated as working), else locking in
 * the background or after a long session, else nothing but the person.
 */
import type { AutoLock, LockTriggers } from "@/backend/types";

export interface LockTipInput {
  autoLock: AutoLock;
  lockTriggers: LockTriggers | undefined;
  /** Whole minutes until the idle lock (the button recomputes it when pointed at). */
  minutesLeft: number | null;
  /** Seconds left in the last-minute countdown (`vault:autolock-soon`), if it is running. */
  secondsLeft: number | null;
}

export function lockWhen({ autoLock: a, lockTriggers: t, minutesLeft, secondsLeft }: LockTipInput): string {
  if (secondsLeft !== null) return `Locks in ${secondsLeft}s`;
  if (a.idleMinutes !== null) return `Locks in ${minutesLeft ?? a.idleMinutes} min`;
  const sleep = a.onSleep && t?.sleep !== "unavailable";
  const screen = a.onScreenLock && t?.screenLock !== "unavailable";
  if (sleep && screen) return "Locks when your computer sleeps or you lock your screen";
  if (sleep) return "Locks when your computer sleeps";
  if (screen) return "Locks when you lock your screen";
  if (a.onBlurMinutes === 0) return "Locks when you switch to another app";
  if (a.onBlurMinutes !== null) return `Locks after ${a.onBlurMinutes} min in the background`;
  if (a.maxSessionHours !== null) {
    const h = a.maxSessionHours;
    return `Locks ${h >= 48 && h % 24 === 0 ? `${h / 24} days` : h === 1 ? "1 hour" : `${h} hours`} after you unlock`;
  }
  return "Locks only when you lock it";
}

/** Whether a trigger's support is still being found out (the button asks Rust again when pointed at). */
export function triggersChecking(t: LockTriggers | undefined): boolean {
  return t?.sleep === "checking" || t?.screenLock === "checking";
}
