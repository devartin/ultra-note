/// <reference types="node" />
/**
 * Copy: a contraction or possessive in a shown string uses the curly apostrophe (’), never the straight one ('):
 * "Couldn’t upload", not "Couldn't upload". Zero-tolerance in the areas whose copy sweep is done (the editor and the
 * shell lane's folders, plus the database import dialog); other folders join the list once their sweep closes.
 *
 * Every string literal counts, toast titles passed through helpers such as notify.fromError(e, `…`) included,
 * because the guard can't tell which helper argument ends up on screen.
 */
import { describe, expect, test } from 'vitest';
import { read, tsFiles } from './files';
import { collectTs } from './tsx';

const SWEPT = [
  'src/features/editor/',
  'src/features/shell/',
  'src/features/settings/',
  'src/features/vault/',
  'src/features/projects/',
  'src/app/',
  'src/ui/',
  'src/stores/',
  // The database import dialog (the shell lane's CSV import path); the rest of src/features/databases/ is not swept yet.
  'src/features/databases/ImportDialog.tsx',
];
/** Developer notes, never shown: the motion register's `where` lines name files and selectors. */
const NOT_COPY = new Set(['src/ui/motion/register.ts']);
/** A straight apostrophe between two letters: don't, it's, Home's. */
const STRAIGHT = /\p{L}'\p{L}/u;

describe('copy guard: curly apostrophes', () => {
  test('shown strings in swept folders use ’ for contractions and possessives', () => {
    const offenders: string[] = [];
    for (const f of tsFiles()) {
      if (!SWEPT.some((d) => f.startsWith(d)) || NOT_COPY.has(f)) continue;
      for (const s of collectTs(f, read(f)).strings) {
        if (!s.inClass && STRAIGHT.test(s.text)) offenders.push(`${f}:${s.line}  ${s.text.slice(0, 80)}`);
      }
    }
    expect(offenders, `Use ’ (U+2019) in these strings:\n${offenders.join('\n')}`).toEqual([]);
  }, 60_000);

  test('the check sees template literals passed to toast helpers', () => {
    const src = 'notify.fromError(e, `Couldn' + "'" + 't upload ${f.name}`);';
    const hits = collectTs('src/features/editor/x.ts', src).strings.filter((s) => STRAIGHT.test(s.text));
    expect(hits.length).toBe(1);
  });
});
