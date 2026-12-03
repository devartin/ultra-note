import { describe, expect, test } from 'vitest';
import { calcSync, prettyExpr } from './calc';
import { fuzzy, looseTitleMatch, pageMatch } from './fuzzy';

describe('fuzzy', () => {
  test('prefix beats word start beats scattered', () => {
    const a = fuzzy('lis', 'Lisbon in March')!;
    const b = fuzzy('lis', 'Reading list')!;
    const c = fuzzy('lis', 'Life OS')!;
    expect(a.match).toBeGreaterThan(b.match);
    expect(b.match).toBeGreaterThan(c.match);
    expect(a.ranges).toEqual([[0, 3]]);
  });
  test('non-matches return null; multi-word matches any order', () => {
    expect(fuzzy('xyz', 'Lisbon')).toBeNull();
    expect(fuzzy('march lis', 'Lisbon in March')).not.toBeNull();
  });
});

describe('looseTitleMatch (search rows by title)', () => {
  test('a scattered subsequence across words is loose', () => {
    expect(looseTitleMatch('lisbon', 'Last day for 2026 IRA and HSA contributions')).toBe(true);
  });
  test('real matches stay: whole words, prefixes, initials, several words, stemmed full-text hits', () => {
    expect(looseTitleMatch('lisbon', 'Move to Lisbon')).toBe(false);
    expect(looseTitleMatch('suit', 'Pack the suitcase')).toBe(false);
    expect(looseTitleMatch('hsa', 'Health Savings Account')).toBe(false);
    expect(looseTitleMatch('lisbon move', 'Move to Lisbon')).toBe(false);
    expect(looseTitleMatch('moving costs', 'Moving cost')).toBe(false);
  });
  test('a typo of a title word stays, as for pages (fix1 r2): one wrong, missing, extra or swapped letter', () => {
    const ira = 'Last day for 2026 IRA and HSA contributions';
    expect(looseTitleMatch('contributons', ira)).toBe(false);
    expect(looseTitleMatch('contributios', ira)).toBe(false);
    expect(looseTitleMatch('ira contributons', ira)).toBe(false);
    expect(looseTitleMatch('dentst', 'Dentist')).toBe(false);
    expect(looseTitleMatch('mortage', 'Mortgage payment')).toBe(false);
    expect(looseTitleMatch('estimted', 'Estimated payments')).toBe(false);
    expect(looseTitleMatch('contribtu', ira)).toBe(false);
    // still loose: scattered letters that are no title word, typo or not
    expect(looseTitleMatch('lisbon', ira)).toBe(true);
    expect(looseTitleMatch('lisbn', ira)).toBe(true);
  });
});

describe('pageMatch (palette pages, apps lane fix1 r4)', () => {
  test('a short typo of an app or page name finds it', () => {
    expect(pageMatch('taxs', 'Taxes')).not.toBeNull();
    expect(pageMatch('mony', 'Money')).not.toBeNull();
    expect(pageMatch('txaes', 'Taxes')).not.toBeNull();
    expect(pageMatch('invesments', 'Investments')).not.toBeNull();
    expect(pageMatch('estimted payment', 'Estimated payments')).not.toBeNull();
  });
  test('clean matches keep their ranges and outrank a typo', () => {
    expect(pageMatch('tax', 'Taxes')!.ranges).toEqual([[0, 3]]);
    expect(pageMatch('taxes', 'Taxes')!.match).toBeGreaterThan(pageMatch('taxs', 'Taxes')!.match);
  });
  test('scattered short noise stays out', () => {
    expect(pageMatch('lis', 'Life OS')).toBeNull();
    expect(pageMatch('mony', 'Life OS')).toBeNull();
    expect(pageMatch('taxs', 'Travel checklist')).toBeNull();
  });
});

describe('calculator', () => {
  test('arithmetic, percent of, units and temperature', () => {
    expect(calcSync('= 12 * 4.5')?.copy).toBe('54');
    expect(calcSync('15% of 80')?.copy).toBe('12');
    expect(Number(calcSync('5 km in mi')?.copy)).toBeCloseTo(3.10686, 4);
    expect(Number(calcSync('212 f to c')?.copy)).toBeCloseTo(100, 6);
    expect(calcSync('5 km in kg')).toBeNull();
    expect(calcSync('hello world')).toBeNull();
  });
});

describe('calculator echo', () => {
  test('binary operators are evenly spaced with thin spaces; unary minus stays attached', () => {
    const t = '\u2009';
    expect(prettyExpr('1200*12+340')).toBe(`1200${t}×${t}12${t}+${t}340`);
    expect(prettyExpr('1200 × 12+340')).toBe(`1200${t}×${t}12${t}+${t}340`);
    expect(prettyExpr('-3*(2-1)')).toBe(`−3${t}×${t}(2${t}−${t}1)`);
    expect(prettyExpr('15% of 80')).toBe('15% of 80');
  });
});
