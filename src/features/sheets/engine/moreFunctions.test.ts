/** The same cases as Rust (`crates/emp-sheets/tests/functions/more.toml`): both apps answer alike. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCell } from './addr';
import { Calc, type SheetData } from './calc';
import { toPlain } from './values';

const text = readFileSync(new URL('../../../../crates/emp-sheets/tests/functions/more.toml', import.meta.url), 'utf8');
const [setup, ...cases] = text.split('[[case]]');
const str = (s: string) => (s.startsWith("'") || s.startsWith('"""') ? s.replace(/^('|""")|('|""")$/g, '') : (JSON.parse(s) as string));

function calc(): Calc {
  const sheet = (id: string, name: string): SheetData => ({ id, workbookId: 'w', name, hidden: false, frozen: { rows: 0, cols: 0 }, sortKey: id, cells: {}, colWidths: {}, rowHeights: {}, merges: [], cf: [] });
  const c = new Calc({ id: 'w', styles: {}, nextStyleId: 1, namedRanges: [], calc: { iterative: false, date1904: false } }, [sheet('a', 'Sheet1'), sheet('b', 'Data')], { now: () => 0, rand: () => 0.5 });
  for (const line of setup.split('\n')) {
    const m = /^(\w+) = (.*)$/.exec(line);
    if (!m) continue;
    const p = parseCell(m[1])!;
    c.setInputs('a', [{ r: p.r, c: p.c, input: m[2].startsWith('"') ? str(m[2]) : m[2] }]);
  }
  return c;
}

describe('functions from Excel files and Google Sheets', () => {
  const book = calc();
  it.each(cases.map((c) => [str(/^f = (.*)$/m.exec(c)![1]), JSON.parse(/^[ve] = (.*)$/m.exec(c)![1]) as string | number | boolean]))('%s', (f, want) => {
    const v = toPlain(book.evalFormula('a', f));
    const got = Array.isArray(v) ? (v as unknown[][])[0][0] : v;
    if (typeof want === 'number') expect(got).toBeCloseTo(want, 9);
    else expect(got).toBe(want);
  });
});
