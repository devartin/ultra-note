/// <reference types="node" />
/**
 * Copy: a contraction or possessive in a shown string uses the curly apostrophe (’), never the straight one ('):
 * "Couldn’t upload", not "Couldn't upload". Zero-tolerance across all of src/ (tests and fixtures excepted, see
 * files.ts isTestFile): the browser mock's error and toast strings count as shown, because they reach the screen
 * just like the Rust messages they mirror.
 *
 * Every string literal counts, toast titles passed through helpers such as notify.fromError(e, `…`) included,
 * because the guard can't tell which helper argument ends up on screen. What is genuinely not copy is exempted
 * precisely below, each with its reason; never exempt a shown string.
 */
import { describe, expect, test } from 'vitest';
import { read, rustFiles, tsFiles } from './files';
import { rustStringSpans } from './rust-strings';
import { collectTs } from './tsx';

const SWEPT = ['src/'];
/** Whole files that hold no shown text, with the reason. */
const NOT_COPY = new Map<string, string>([
  // Developer notes, never shown: the motion register's `where` lines name files, selectors and functions.
  ['src/ui/motion/register.ts', 'motion register developer notes'],
]);
/** Strings that are syntax or data, not copy, with the reason. Matched against the whole string. */
const NOT_COPY_TEXT: { re: RegExp; why: string }[] = [
  // The statement-import date format code (an IPC value shared with Rust's DateFormat; the apostrophe is the format).
  { re: /^MM\/DD'YY$/, why: 'import date format code' },
];
/**
 * Rust strings that are syntax or data, not copy (exact text, with the reason). Log macro messages are skipped by
 * rustStringSpans (they reach the log, never the screen); test modules and tests/ folders are not scanned.
 */
const RUST_NOT_COPY = new Map<string, string>([
  // emp-finance import/dates.rs: `#[serde(rename = "MM/DD'YY")]`, the date format code the import wizard sends.
  ["MM/DD'YY", 'import date format code'],
]);
/** A straight apostrophe between two letters: don't, it's, Home's. */
const STRAIGHT = /\p{L}'\p{L}/u;

describe('copy guard: curly apostrophes', () => {
  test('shown strings use ’ for contractions and possessives', () => {
    const offenders: string[] = [];
    for (const f of tsFiles()) {
      if (!SWEPT.some((d) => f.startsWith(d)) || NOT_COPY.has(f)) continue;
      for (const s of collectTs(f, read(f)).strings) {
        if (s.inClass || !STRAIGHT.test(s.text) || NOT_COPY_TEXT.some((x) => x.re.test(s.text))) continue;
        offenders.push(`${f}:${s.line}  ${s.text.slice(0, 80)}`);
      }
    }
    expect(offenders, `Use ’ (U+2019) in these strings:\n${offenders.join('\n')}`).toEqual([]);
  }, 60_000);

  test('Rust strings that reach the screen (errors, notes, insights, tour text) use ’ too', () => {
    const offenders: string[] = [];
    for (const f of rustFiles()) {
      for (const s of rustStringSpans(read(f))) {
        if (s.inLog || RUST_NOT_COPY.has(s.text) || !STRAIGHT.test(s.text.replace(/\\'/g, "'"))) continue;
        offenders.push(`${f}:${s.line}  ${s.text.slice(0, 80)}`);
      }
    }
    expect(offenders, `Use ’ (U+2019) in these Rust strings:\n${offenders.join('\n')}`).toEqual([]);
  }, 60_000);

  test('the Rust scan skips comments, chars, lifetimes, log lines and test code, and sees the rest', () => {
    const q = "'";
    const src = [
      `// don${q}t: a comment`,
      `fn f<${q}a>(x: &${q}a str) -> char { ${q}\\${q}${q} }`,
      `fn g() -> Result<(), E> { tracing::warn!("couldn${q}t read {}", x); Err(E::msg("can${q}t open"))?; Ok(()) }`,
      `const T: &str = r#"Trash when you${q}re done"#;`,
      `#[cfg(test)]`,
      `mod tests { const X: &str = "isn${q}t shown"; }`,
      `const AFTER: &str = "it${q}s shown";`,
    ].join('\n');
    const hits = rustStringSpans(src).filter((s) => !s.inLog && STRAIGHT.test(s.text));
    expect(hits.map((s) => [s.line, s.text])).toEqual([
      [3, `can${q}t open`],
      [4, `Trash when you${q}re done`],
      [7, `it${q}s shown`],
    ]);
    expect(rustStringSpans(src).find((s) => s.text.startsWith('couldn'))?.inLog).toBe(true);
  });

  test('the check sees template literals passed to toast helpers', () => {
    const src = 'notify.fromError(e, `Couldn' + "'" + 't upload ${f.name}`);';
    const hits = collectTs('src/features/editor/x.ts', src).strings.filter((s) => STRAIGHT.test(s.text));
    expect(hits.length).toBe(1);
  });

  test('exemptions are precise: a shown string next to an exempt one is still caught', () => {
    const src = `const F = ["MM/DD'YY"]; toast("Couldn` + "'" + `t read MM/DD'YY");`;
    const strings = collectTs('src/features/finance/x.ts', src).strings.filter((s) => STRAIGHT.test(s.text));
    const caught = strings.filter((s) => !NOT_COPY_TEXT.some((x) => x.re.test(s.text)));
    expect(caught.map((s) => s.text)).toEqual(["Couldn't read MM/DD'YY"]);
  });
});
