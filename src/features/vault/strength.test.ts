import { sendsPassword } from "./newPassword";
import { describe, expect, it } from 'vitest';
import type { PasswordStrength } from '@/backend/types';
import { handlers, MIN_GUESSES_LOG10 as MOCK_FLOOR } from '@/backend/mock/commands/password';
import { LEVEL_LABEL, LEVEL_STARTS_SECONDS, MIN_GUESSES_LOG10, levelForSeconds, guessTime, refusalFor, strengthAccepted, strengthLevel, strengthTip } from './strength';

const res = (p: Partial<PasswordStrength>): PasswordStrength => ({ score: 3, crackTime: 'x', suggestions: [], common: false, ...p });
const YEAR = 365.25 * 86_400;

describe('password meter words (walk-enc#9)', () => {
  it('one scale of time to guess: the word and the time always agree', () => {
    expect(LEVEL_LABEL).toEqual(['Very weak', 'Weak', 'Fair', 'Good', 'Strong']);
    expect(levelForSeconds(10)).toBe(0);
    expect(levelForSeconds(120)).toBe(0); // "Summer2026!!", 2 minutes
    expect(levelForSeconds(3_600)).toBe(1);
    expect(levelForSeconds(12 * 86_400)).toBe(1); // "Tr0ub4dor&3x", 12 days
    expect(levelForSeconds(31 * 86_400)).toBe(2);
    expect(levelForSeconds(5 * YEAR)).toBe(2); // "correct horse battery"
    expect(levelForSeconds(116 * YEAR)).toBe(3); // 4 random dictionary words
    expect(levelForSeconds(585_000 * YEAR)).toBe(4); // a suggested 5-word passphrase
    expect(LEVEL_STARTS_SECONDS.length).toBe(4);
  });

  it('the policy floor is the start of Fair, a month at 10^6 guesses a second, as in Rust and the mock', () => {
    expect(MIN_GUESSES_LOG10).toBeCloseTo(6 + Math.log10(LEVEL_STARTS_SECONDS[1]), 9);
    expect(MIN_GUESSES_LOG10).toBeCloseTo(12.4278, 3); // emp-crypto min_guesses_log10
    expect(MOCK_FLOOR).toBeCloseTo(MIN_GUESSES_LOG10, 9);
    // Past About's "8 lowercase letters, ~2–3 days" (26^8 guesses).
    expect(MIN_GUESSES_LOG10).toBeGreaterThan(8 * Math.log10(26));
  });

  it('a password Continue accepts is Fair, Good or Strong; a refused one is never above Weak', () => {
    // "BlueKettle42": zxcvbn 3 but 56 minutes; refused, and Very weak.
    expect(strengthAccepted(12, res({ score: 3, guessesLog10: 9.52 }))).toBe(false);
    expect(LEVEL_LABEL[strengthLevel(res({ score: 3, guessesLog10: 9.52 }), 12)]).toBe('Very weak');
    // "Tr0ub4dor&3x": 12 days; refused, Weak.
    expect(LEVEL_LABEL[strengthLevel(res({ score: 4, guessesLog10: 12.0 }), 12)]).toBe('Weak');
    // "correct horse battery": 5 years; accepted, Fair.
    expect(strengthAccepted(21, res({ score: 4, guessesLog10: 14.18 }))).toBe(true);
    expect(LEVEL_LABEL[strengthLevel(res({ score: 4, guessesLog10: 14.18 }), 21)]).toBe('Fair');
    expect(LEVEL_LABEL[strengthLevel(res({ score: 4, guessesLog10: 15.6 }), 20)]).toBe('Good');
    expect(LEVEL_LABEL[strengthLevel(res({ score: 4, guessesLog10: 19.27 }), 32)]).toBe('Strong');
    // Too short or leaked: refused whatever the estimate.
    expect(strengthLevel(res({ score: 4, guessesLog10: 17 }), 9)).toBe(1);
    expect(strengthLevel(res({ score: 4, common: true, guessesLog10: 14 }), 12)).toBe(0);
    expect(strengthAccepted(9, res({ score: 4, guessesLog10: 17 }))).toBe(false);
    expect(strengthAccepted(10, res({ score: 2, guessesLog10: 13 }))).toBe(false);
    // A backend without the estimate is taken at its score's floor: never accepted on the score alone.
    expect(strengthAccepted(12, res({ score: 4 }))).toBe(false);
  });

  it('a refused password is told why, and an accepted one is not (P2: Continue was greyed out without a word)', () => {
    expect(refusalFor(res({ score: 3, guessesLog10: 17 }), 9)).toBe('Use at least 10 characters.');
    expect(refusalFor(res({ common: true, guessesLog10: 14 }), 12)).toMatch(/leaked passwords/);
    // "SunnyDays2024!": 2 days.
    expect(refusalFor(res({ score: 4, guessesLog10: 11.2 }), 14)).toBe('This one is too easy to guess. Add another word.');
    expect(refusalFor(res({ score: 0, crackTime: 'n/a', warning: 'Passwords are limited to 1,024 bytes' }), 2000)).toBe('Passwords are limited to 1,024 bytes.');
    expect(refusalFor(res({ score: 4, guessesLog10: 14.18 }), 21)).toBeNull();
    // Refused and accepted never overlap.
    for (const g of [5, 9, 12, 12.42, 12.43, 13, 18]) for (const n of [8, 10, 20]) expect(refusalFor(res({ guessesLog10: g }), n) === null).toBe(strengthAccepted(n, res({ guessesLog10: g })));
  });

  it('the time to guess warns below the floor and reassures above it', () => {
    expect(guessTime(res({ crackTime: '2 days', guessesLog10: 11.2 }))).toBe('Could be guessed in 2 days');
    expect(guessTime(res({ crackTime: '8 months', guessesLog10: 13.3 }))).toBe('Would take 8 months to guess');
  });

  it('tells you what to do next', () => {
    expect(strengthTip(res({ score: 3, guessesLog10: 9.5 }), 8)).toBe('Use at least 10 characters.');
    expect(strengthTip(res({ score: 3, guessesLog10: 9.5, warning: 'Avoid dates' }), 12)).toBe('Avoid dates');
    expect(strengthTip(res({ score: 3, guessesLog10: 9.5 }), 12)).toBe('Add another word or a few more characters.');
    expect(strengthTip(res({ score: 4, guessesLog10: 14.2 }), 20)).toBe('Another word makes it stronger.');
    expect(strengthTip(res({ score: 4, guessesLog10: 19 }), 30)).toBeUndefined();
  });

  it('the browser mock reports the same time and estimate as the desktop app (10^6 guesses a second)', async () => {
    const r = (await handlers.password_strength!({ password: 'BlueKettle42' }, undefined as never)) as PasswordStrength;
    expect(r.guessesLog10).toBeGreaterThan(8);
    expect(r.guessesLog10).toBeLessThan(MIN_GUESSES_LOG10);
    expect(r.crackTime).toMatch(/minutes?$|hours?$/);
    expect(LEVEL_LABEL[strengthLevel(r, 12)]).toBe('Very weak');
    const ok = (await handlers.password_strength!({ password: 'correct horse battery' }, undefined as never)) as PasswordStrength;
    expect(LEVEL_LABEL[strengthLevel(ok, 21)]).toBe('Fair');
    expect(ok.crackTime).toMatch(/years?$/);
  });
});

describe("Enter in a password field", () => {
  it("sends it once: not again when the key comes up, not while it is held (the lock was made twice)", () => {
    const key = (type: string, key = "Enter", repeat = false) => sendsPassword({ type, key, repeat });
    expect(key("keydown")).toBe(true);
    expect(key("keyup")).toBe(false);
    expect(key("keydown", "Enter", true)).toBe(false);
    expect(key("keydown", "a")).toBe(false);
  });
});
