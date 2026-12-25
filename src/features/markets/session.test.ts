import { describe, expect, it } from 'vitest';
import { marketDay, moveLabel, priceFrom, pricesFrom, priceState } from './session';

const at = (s: string) => Date.parse(s);
/** Thursday Dec 24, 2026, 10:40 in New York. */
const NOW = at('2026-12-24T15:40:00Z');
/** The close before: 16:00 in New York on Dec 23. */
const CLOSE = at('2026-12-23T21:00:00Z');

describe('when a price is from', () => {
  it('yesterday’s close is never called today, even while the market is open', () => {
    expect(moveLabel({ asOf: CLOSE }, NOW)).toBe('on Dec 23');
    expect(moveLabel({ asOf: NOW - 60_000 }, NOW)).toBe('today');
    expect(pricesFrom(CLOSE, NOW)).toBe('Dec 23');
  });
  it('says one thing about a price: what it is, or that the market is not open', () => {
    // A price that moves has its mark (live, 15m delayed) and nothing else.
    expect(priceState({ marketState: 'open', freshness: 'delayed' })).toBeNull();
    expect(priceState({ marketState: 'open', freshness: 'live' })).toBeNull();
    // One that does not is said in words, without a mark.
    expect(priceState({ marketState: 'closed', freshness: 'eod' })).toBe('market closed');
    expect(priceState({ marketState: 'closed', freshness: 'delayed' })).toBe('market closed');
    expect(priceState({ marketState: 'post', freshness: 'delayed' })).toBe('after hours');
    expect(priceState({ marketState: 'pre', freshness: 'eod' })).toBe('before the market opens');
    expect(priceState({ marketState: 'open', freshness: 'eod' })).toBe('last close');
    // A coin, a currency or an index has no opening hours here.
    expect(priceState({ marketState: 'closed', freshness: 'live' }, false)).toBeNull();
    expect(priceState({ marketState: 'closed', freshness: 'eod' }, false)).toBe('last close');
  });
  it('today’s close has its time, in New York', () => {
    expect(priceFrom({ asOf: CLOSE })).toMatch(/^Dec 23, 4:00\sPM in New York$/);
  });
  it('the day is New York’s, and another year is named', () => {
    expect(marketDay(at('2026-12-24T03:00:00Z'))).toBe('2026-12-23');
    expect(moveLabel({ asOf: at('2025-12-31T21:00:00Z') }, at('2026-01-02T16:00:00Z'))).toBe('on Dec 31, 2025');
  });
});
