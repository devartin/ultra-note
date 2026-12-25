/**
 * The password meter's word and bars, and the policy's floor, all from one number: zxcvbn's guesses estimate at
 * 10^6 guesses a second (emp-crypto `GUESSES_PER_SECOND_LOG10`, SPEC §9.10), the same number as the "Would take …
 * to guess offline" time beside the word. Settings › About's "How strong is my password?" table draws its bars from
 * this same scale (`levelForSeconds`), so the meter and the table always agree (fix round 1, walk-enc#9):
 *
 *   Very weak  under an hour (or a leaked password)      Leaked top 10 million, ~10 seconds
 *   Weak       an hour to a month                        8 lowercase letters, ~2–3 days
 *   Fair       a month to 10 years                       (the least a new password must reach)
 *   Good       10 to 10,000 years                        4 random dictionary words, ~100 years
 *   Strong     10,000 years or more                      10 random characters; 5 suggested words
 *
 * A new password needs at least "Fair" (about a month, emp-crypto `MIN_CRACK_SECONDS`), at least 10 characters, and
 * must not be a leaked one; zxcvbn ≥ 3 (§9.10) always holds past that floor. A refused password is never shown above
 * "Weak", so the words a newcomer sees on a password Continue accepts are Fair, Good or Strong.
 */
import type { PasswordStrength } from "@/backend/types";

export type StrengthLevel = 0 | 1 | 2 | 3 | 4;

export const LEVEL_LABEL = ["Very weak", "Weak", "Fair", "Good", "Strong"] as const;

/** §9.10 minimum length in characters. */
export const MIN_PASSWORD_CHARS = 10;
/** The attacker speed behind every time shown (emp-crypto `GUESSES_PER_SECOND_LOG10`). */
export const GUESSES_PER_SECOND_LOG10 = 6;

const HOUR = 3_600;
/** The month of the "Would take …" times (emp-crypto `humanize_log10_seconds`: 31 days). */
const MONTH = 31 * 86_400;
const YEAR = 365.25 * 86_400;

/** Seconds to guess at which Weak, Fair, Good and Strong start. */
export const LEVEL_STARTS_SECONDS = [HOUR, MONTH, 10 * YEAR, 10_000 * YEAR] as const;

/** The policy floor as log10 guesses: a month at 10^6 guesses a second (emp-crypto `min_guesses_log10`, ≈ 12.43). */
export const MIN_GUESSES_LOG10 = GUESSES_PER_SECOND_LOG10 + Math.log10(MONTH);

/** The level for a time to guess (seconds, at 10^6 guesses a second). */
export function levelForSeconds(seconds: number): StrengthLevel {
  let level = 0;
  for (const start of LEVEL_STARTS_SECONDS) if (seconds >= start) level++;
  return level as StrengthLevel;
}

/** zxcvbn's estimate as log10 guesses; a backend without it is taken at the floor of its score (never above it). */
function guessesLog10(s: PasswordStrength): number {
  return s.guessesLog10 ?? [0, 3, 6, 8, 10][s.score];
}

/** §9.10 and the 1.0 floor: ≥ 10 characters, not a leaked password, zxcvbn ≥ 3 and about a month or more to guess. */
export function strengthAccepted(chars: number, s: PasswordStrength | null): boolean {
  return chars >= MIN_PASSWORD_CHARS && !!s && s.score >= 3 && !s.common && guessesLog10(s) >= MIN_GUESSES_LOG10;
}

export function strengthLevel(s: PasswordStrength, chars: number): StrengthLevel {
  if (s.common) return 0;
  const level = levelForSeconds(10 ** (guessesLog10(s) - GUESSES_PER_SECOND_LOG10));
  return strengthAccepted(chars, s) ? level : (Math.min(level, 1) as StrengthLevel);
}

/** Why a new password is not accepted, in a sentence for its field; null when it is (the rule of `strengthAccepted`). */
export function refusalFor(s: PasswordStrength, chars: number): string | null {
  if (strengthAccepted(chars, s)) return null;
  if (chars < MIN_PASSWORD_CHARS) return `Use at least ${MIN_PASSWORD_CHARS} characters.`;
  if (s.common) return "This password is on lists of leaked passwords. Choose another.";
  // Longer than a password may be: the only case with no time to guess.
  if (s.crackTime === "n/a" && s.warning) return `${s.warning}.`;
  return "This one is too easy to guess. Add another word.";
}

/** The time to guess, said the way it matters: a warning below the floor, a reassurance above it. */
export function guessTime(s: PasswordStrength): string {
  return guessesLog10(s) < MIN_GUESSES_LOG10 ? `Could be guessed in ${s.crackTime}` : `Would take ${s.crackTime} to guess`;
}

/** The hint after the time: length first, then zxcvbn's own advice, then how to make it stronger. */
export function strengthTip(s: PasswordStrength, chars: number): string | undefined {
  if (chars < MIN_PASSWORD_CHARS) return `Use at least ${MIN_PASSWORD_CHARS} characters.`;
  const own = s.warning || s.suggestions[0];
  if (own) return own;
  const level = strengthLevel(s, chars);
  if (level <= 1) return "Add another word or a few more characters.";
  return level < 4 ? "Another word makes it stronger." : undefined;
}
