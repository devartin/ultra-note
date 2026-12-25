import { describe, expect, it } from 'vitest';
import { marketState, instrument } from './market';
import { marketClose, marketHoliday } from './marketDays';

const day = (s: string) => Date.parse(`${s}T00:00:00Z`);

describe('US market days (as crates/emp-integrations/src/market/session.rs)', () => {
  it('closes on the exchanges’ holidays, and on no other federal one', () => {
    for (const d of ['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25', '2026-11-28']) expect([d, marketHoliday(day(d))]).toEqual([d, true]);
    for (const d of ['2026-10-12', '2026-11-11', '2026-11-27', '2026-12-24', '2027-12-31']) expect([d, marketHoliday(day(d))]).toEqual([d, false]);
  });
  it('ends at one on half days', () => {
    expect(marketClose(day('2026-11-27'))).toBe(780);
    expect(marketClose(day('2026-12-24'))).toBe(780);
    expect(marketClose(day('2026-11-25'))).toBe(960);
  });
  it('is not open on Thanksgiving, nor on the afternoon of Christmas Eve', () => {
    const stock = instrument('EMPX:XNAS')!;
    expect(marketState(stock, Date.parse('2026-11-26T15:30:00Z'))).toBe('closed');
    expect(marketState(stock, Date.parse('2026-12-24T15:30:00Z'))).toBe('open');
    expect(marketState(stock, Date.parse('2026-12-24T19:00:00Z'))).toBe('post');
    expect(marketState(instrument('BTC:CRYPTO')!, Date.parse('2026-11-26T15:30:00Z'))).toBe('open');
  });
});
