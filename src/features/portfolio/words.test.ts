import { describe, expect, it } from 'vitest';
import { accountTypeOf, chartFullDay, chartMonth, emptyChart, returnSince, sayClasses, sayNotes, classList, ownPoints, splitOf, splitWords } from './words';

describe('a return in words', () => {
  it('is never a yearly rate in the first year', () => {
    // $2,000 bought yesterday and worth $2,030: 22,814% a year, and +1.5% so far.
    const annual = 1.015 ** 365 - 1;
    expect(annual).toBeGreaterThan(200);
    expect(returnSince(annual, '2026-12-23', '2026-12-24')).toEqual({ value: '+1.5%', yearly: false, note: 'Since Dec 23, 2026'.replace(/, 2026$/, new Date().getFullYear() === 2026 ? '' : ', 2026') });
    expect(returnSince(0.81, '2026-11-24', '2026-12-24').value).toBe('+5.0%');
    expect(returnSince(0.075, '2023-01-05', '2026-12-24')).toEqual({ value: '+7.5%', yearly: true, note: '' });
  });
  it('waits a day before it says anything', () => {
    expect(returnSince(undefined, '2026-12-24', '2026-12-24')).toEqual({ value: null, yearly: false, note: 'Your return appears tomorrow' });
    expect(returnSince(undefined, undefined, '2026-12-24').note).toBe('');
  });
  it('an empty chart says why', () => {
    const h = (price: number | null) => ({ price }) as never;
    expect(emptyChart({ since: '2026-12-24', holdings: [h(200)] }, '2026-12-24')).toBe('Your chart starts tomorrow.');
    expect(emptyChart({ since: '2026-12-01', holdings: [h(null)] }, '2026-12-24')).toContain('when market data can be reached');
    expect(emptyChart({ since: '2026-12-01', holdings: [h(200)] }, '2026-12-24')).not.toContain('market data');
  });
  it('chart days are the day they stand for, in every time zone', () => {
    expect(chartFullDay(Date.UTC(2026, 11, 24))).toBe('Dec 24, 2026');
    expect(chartMonth(Date.UTC(2023, 0, 1))).toBe('Jan 2023');
  });
});

describe("asset classes in a sentence", () => {
  it("reads as a sentence, whatever the number of them", () => {
    expect(classList(["Emerging", "Crypto"])).toBe("emerging markets and crypto");
    expect(classList(["US equity", "Bonds", "Cash"])).toBe("US stocks, bonds and cash");
    expect(classList(["Crypto"])).toBe("crypto");
  });
});

describe("the backend’s notes with class names in them", () => {
  it("says the classes as the screen does", () => {
    expect(sayClasses("Your 401(k) has no fund for Emerging, so that part is left for your other accounts")).toBe("Your 401(k) has no fund for emerging markets, so that part is left for your other accounts");
    expect(sayClasses("Your 401(k) has no fund for US equity, so")).toBe("Your 401(k) has no fund for US stocks, so");
    expect(sayClasses("Lower the smallest trade")).toBe("Lower the smallest trade");
  });
  it("says once what an account has no fund for", () => {
    const none = (c: string) => `Your 401(k) has no fund for ${c}, so that part is left for your other accounts`;
    expect(sayNotes(["Includes the cash already in Harbor", none("Emerging"), none("REIT"), none("Crypto")])).toEqual([
      "Includes the cash already in Harbor",
      "Your 401(k) has no fund for emerging markets, real estate funds and crypto, so those parts are left for your other accounts",
    ]);
    expect(sayNotes([none("Bonds")])).toEqual(["Your 401(k) has no fund for bonds, so that part is left for your other accounts"]);
  });
});

describe('a split in words', () => {
  it('is the two numbers it was written with', () => {
    expect([10, 1.5, 0.33333333, 0.1, 1 / 15].map((r) => splitOf(r).join(' for '))).toEqual(['10 for 1', '3 for 2', '1 for 3', '1 for 10', '1 for 15']);
    expect(splitWords(10, 1)).toBe('10 new shares for every share');
    expect(splitWords(1, 3)).toBe('1 new share for every 3 shares');
  });
  it('divides the prices set before it', () => {
    const t = (date: string, type: string, x: { qty?: number; price?: number } = {}) => ({ id: date, date, type, symbol: 'P:XNAS', qty: null, price: null, ...x });
    const pts = ownPoints([t('2026-06-01', 'price', { price: 16 }), t('2026-04-15', 'split', { qty: 3 }), t('2026-03-31', 'price', { price: 45 }), t('2026-01-02', 'buy', { qty: 1, price: 40 })], 'P:XNAS');
    expect(pts.map((p) => [new Date(p.t).toISOString().slice(0, 10), p.price])).toEqual([['2026-03-31', 15], ['2026-06-01', 16]]);
  });
});

it('an account named in a file gets the type its name says', () => {
  expect(['ROTH IRA', 'Rollover IRA Z123', 'ACME 401(K) PLAN', 'Health Savings Account', 'Individual - TOD', 'MIRA Fund', ''].map(accountTypeOf)).toEqual(['roth_ira', 'ira', '401k', 'hsa', 'taxable', 'taxable', 'taxable']);
});
