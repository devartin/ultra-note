import { describe, expect, test } from 'vitest';
import { changedSteps, countryName, organizerNote, taxProfileFromAnswers } from './taxProfile';

describe('the Taxes profile from the setup wizard (fix1 r4: the hub said Single after "Married filing jointly")', () => {
  const answers = {
    jurisdiction: { country: 'US', year: 2026 },
    household: { dependents: 2, filingStatus: 'mfj', seniorOrBlind: 1 },
    income: ['employment'],
    deductions: 'not_sure',
    payments: { estimatesPaid: 0, expectEstimated: false, priorAgi: 98000, priorTax: 11250.5, withholdingRemaining: 1500, withholdingYtd: 9000.1 },
  };
  test('filing status, household, year, deductions and payments (keys in any order)', () => {
    expect(taxProfileFromAnswers(answers)).toEqual({
      country: 'US',
      year: 2026,
      packId: 'us-federal-2026',
      filingStatus: 'mfj',
      dependents: 2,
      age65OrBlind: 1,
      deductions: 'auto',
      withheld: '10500.1',
      priorYearTax: '11250.5',
      priorYearAgi: '98000',
    });
  });
  test('another country is the Generic organizer, never the US pack (r1-apps-r4#2); missing steps say nothing', () => {
    expect(taxProfileFromAnswers({ jurisdiction: { country: 'CA', year: 2025 } })).toEqual({ country: 'CA', packId: 'generic', year: 2025 });
    expect(taxProfileFromAnswers({ jurisdiction: { country: 'gb' } })).toEqual({ country: 'GB', packId: 'generic' });
    expect(taxProfileFromAnswers({})).toEqual({});
  });
  test('a tune-up writes only the steps it changed', () => {
    const before = { household: { filingStatus: 'single', dependents: 0 }, payments: { priorTax: 1 } };
    const after = { household: { filingStatus: 'hoh', dependents: 0 }, payments: { priorTax: 1 } };
    const only = changedSteps(before, after);
    expect([...only]).toEqual(['household']);
    expect(taxProfileFromAnswers(after, only)).toEqual({ filingStatus: 'hoh', dependents: 0 });
  });
});

describe('the organizer names the country, never a raw code (fix2c-apps r2)', () => {
  test('a real country gets its name; "Another country" and unknown codes get none', () => {
    expect(countryName('CA')).not.toBe('');
    expect(countryName('ca')).toBe(countryName('CA'));
    for (const code of ['OTHER', 'XX', 'ZZ', '', undefined, '419']) expect(countryName(code)).toBe('');
  });
  test('the footer says "your tax return" without a code for another country', () => {
    expect(organizerNote('OTHER')).toMatch(/^An organizer for your tax return:/);
    expect(organizerNote('OTHER')).not.toMatch(/OTHER/);
    expect(organizerNote('CA')).toContain(`your ${countryName('CA')} tax return`);
  });
});
