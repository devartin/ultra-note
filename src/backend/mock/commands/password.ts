/** password_strength (zxcvbn) and password_generate (5 EFF words, random separator, §9.10). */
import type { PasswordStrength } from '../../types';
import type { MockHandlers } from '../ctx';
import { EFF_SUBSET } from '../lib/words';

type Zxcvbn = typeof import('zxcvbn');
let zx: Promise<Zxcvbn> | null = null;
const loadZxcvbn = () => (zx ??= import('zxcvbn').then((m) => ((m as unknown as { default?: Zxcvbn }).default ?? m) as Zxcvbn));

const SEPARATORS = ['-', '.', '_', '/', ' '];
/** 5 × log2(7776) for the full EFF long list the desktop app uses. */
const PASSPHRASE_BITS = 64.6;
const MAX_BYTES = 1024;
/** The attacker speed the desktop app assumes (emp-crypto GUESSES_PER_SECOND_LOG10, SPEC §9.10 table). */
const GUESSES_PER_SECOND_LOG10 = 6;
/** emp-crypto `min_guesses_log10`: a new password takes at least a month (31 days) to guess at that speed. */
export const MIN_GUESSES_LOG10 = GUESSES_PER_SECOND_LOG10 + Math.log10(31 * 86_400);

/** emp-crypto `check_new_password`'s strength rule: zxcvbn ≥ 3 and the month floor (the caller checks the length). */
export async function strongEnough(password: string): Promise<boolean> {
  const zxcvbn = await loadZxcvbn();
  const r = zxcvbn(password.normalize('NFKC').slice(0, 256));
  return r.score >= 3 && r.guesses_log10 >= MIN_GUESSES_LOG10;
}

/** emp-crypto `humanize_log10_seconds`, so the mock shows the same "Would take … to guess offline" as the desktop app. */
export function humanizeLog10Seconds(log10: number): string {
  if (!Number.isFinite(log10) || log10 < 0) return 'less than a second';
  const s = 10 ** log10;
  const MIN = 60;
  const HOUR = 3600;
  const DAY = 86_400;
  const MONTH = DAY * 31;
  const YEAR = DAY * 365.25;
  const plural = (n: number, unit: string) => {
    const r = Math.max(1, Math.round(n));
    return r === 1 ? `1 ${unit}` : `${r} ${unit}s`;
  };
  if (s < MIN) return plural(s, 'second');
  if (s < HOUR) return plural(s / MIN, 'minute');
  if (s < DAY) return plural(s / HOUR, 'hour');
  if (s < MONTH) return plural(s / DAY, 'day');
  if (s < YEAR) return plural(s / MONTH, 'month');
  if (s < YEAR * 1e3) return plural(s / YEAR, 'year');
  if (s < YEAR * 1e6) return `${Math.max(1, Math.round(s / YEAR / 1e3))} thousand years`;
  if (s < YEAR * 1e9) return `${Math.max(1, Math.round(s / YEAR / 1e6))} million years`;
  return 'billions of years';
}

export const handlers: MockHandlers = {
  password_strength: async (req) => {
    const pw = (req.password ?? '').normalize('NFKC');
    if (new TextEncoder().encode(pw).length > MAX_BYTES) {
      return { score: 0, crackTime: 'n/a', warning: 'Passwords are limited to 1,024 bytes', suggestions: [], common: false };
    }
    if (!pw) return { score: 0, crackTime: 'instantly', suggestions: ['Use a few words that only you would put together.'], common: false };
    const zxcvbn = await loadZxcvbn();
    const r = zxcvbn(pw.slice(0, 256));
    const common = r.sequence.some(
      (m) => m.pattern === 'dictionary' && (m as { dictionary_name?: string }).dictionary_name === 'passwords' && (m.rank ?? Infinity) < 100_000 && m.token.length >= pw.length - 2,
    );
    const suggestions = [...r.feedback.suggestions];
    if (pw.length < 10) suggestions.unshift('Use at least 10 characters.');
    const out: PasswordStrength = {
      score: r.score as PasswordStrength['score'],
      crackTime: humanizeLog10Seconds(r.guesses_log10 - GUESSES_PER_SECOND_LOG10),
      suggestions,
      common,
      guessesLog10: r.guesses_log10,
    };
    if (r.feedback.warning) out.warning = r.feedback.warning;
    else if (common) out.warning = 'This is a commonly used password.';
    return out;
  },
  password_generate: (_req, ctx) => {
    const sep = ctx.rng.pick(SEPARATORS);
    const words = Array.from({ length: 5 }, () => ctx.rng.pick(EFF_SUBSET));
    return { passphrase: words.join(sep), bits: PASSPHRASE_BITS };
  },
};
