import { describe, expect, it } from 'vitest';
import type { AutoLock, LockTriggers } from '@/backend/types';
import { lockWhen, triggersChecking } from './lockTip';

const lock = (over: Partial<AutoLock> = {}): AutoLock => ({ idleMinutes: null, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null, ...over });
const none: LockTriggers = { sleep: 'unavailable', screenLock: 'unavailable' };
const both: LockTriggers = { sleep: 'available', screenLock: 'available' };
const tip = (autoLock: AutoLock, lockTriggers?: LockTriggers, minutesLeft: number | null = null, secondsLeft: number | null = null) =>
  lockWhen({ autoLock, lockTriggers, minutesLeft, secondsLeft });

describe('lock button tooltip names only a trigger that can fire (fv-ee#1 / FV-18)', () => {
  it('the idle lock leads, with its countdown', () => {
    expect(tip(lock({ idleMinutes: 15 }), none, 12)).toBe('Locks in 12 min');
    expect(tip(lock({ idleMinutes: 15 }), none, 12, 41)).toBe('Locks in 41s');
    expect(tip(lock({ idleMinutes: 5 }), both)).toBe('Locks in 5 min');
  });

  it('with idle off and no sleep or screen-lock watcher, it never promises a sleep lock', () => {
    expect(tip(lock(), none)).toBe('Locks only when you lock it');
    expect(tip(lock(), none)).not.toMatch(/sleep|screen/);
  });

  it('names sleep and the screen lock only when they are on and this computer reports them', () => {
    expect(tip(lock(), both)).toBe('Locks when your computer sleeps or you lock your screen');
    expect(tip(lock(), { sleep: 'available', screenLock: 'unavailable' })).toBe('Locks when your computer sleeps');
    expect(tip(lock(), { sleep: 'unavailable', screenLock: 'available' })).toBe('Locks when you lock your screen');
    expect(tip(lock({ onSleep: false }), both)).toBe('Locks when you lock your screen');
    expect(tip(lock({ onSleep: false, onScreenLock: false }), both)).toBe('Locks only when you lock it');
  });

  it('an older backend without lockTriggers counts as reporting both', () => {
    expect(tip(lock({ onScreenLock: false }))).toBe('Locks when your computer sleeps');
  });

  it('falls back to the background and long-session locks', () => {
    expect(tip(lock({ onBlurMinutes: 0 }), none)).toBe('Locks when you switch to another app');
    expect(tip(lock({ onBlurMinutes: 5 }), none)).toBe('Locks after 5 min in the background');
    expect(tip(lock({ maxSessionHours: 8 }), none)).toBe('Locks 8 hours after you unlock');
    expect(tip(lock({ maxSessionHours: 72 }), none)).toBe('Locks 3 days after you unlock');
  });

  it('knows when a watcher is still starting', () => {
    expect(triggersChecking({ sleep: 'checking', screenLock: 'unavailable' })).toBe(true);
    expect(triggersChecking(none)).toBe(false);
    expect(triggersChecking(undefined)).toBe(false);
  });
});
