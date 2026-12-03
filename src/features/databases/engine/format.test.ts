import { afterEach, describe, expect, it } from 'vitest';
import type { Property } from '@/backend/types';
import { setDatePrefs } from '@/lib/dates';
import { formatDateCell, formatTimestamp, formulaCurrency } from './format';

const prop = (id: string, name: string, type: Property['type'], config: Record<string, unknown> = {}): Property =>
  ({ id, name, type, config, hidden: false, sortKey: 'a' }) as Property;

describe('formula currency (DB-26)', () => {
  const props = [prop('p1', 'Price', 'money', { currency: 'EUR' }), prop('p2', 'Qty', 'number'), prop('p3', 'Budget', 'money', { currency: 'EUR' })];
  const fx = (expression: string) => prop('f', 'F', 'formula', { expression });
  it('keeps the currency of the money a formula scales or adds', () => {
    expect(formulaCurrency(fx('prop("#p1") * 2'), props)).toBe('EUR');
    expect(formulaCurrency(fx('prop("Price") * prop("Qty")'), props)).toBe('EUR');
    expect(formulaCurrency(fx('prop("#p1") / 2'), props)).toBe('EUR');
  });
  it('treats a division by money as a ratio and plain numbers as numbers', () => {
    expect(formulaCurrency(fx('prop("#p1") / prop("#p3")'), props)).toBeNull();
    expect(formulaCurrency(fx('prop("Qty") * 2'), props)).toBeNull();
    expect(formulaCurrency(prop('x', 'X', 'number'), props)).toBeNull();
  });
});

describe('dates follow Settings unless the property has its own format', () => {
  afterEach(() => setDatePrefs({ dateFormat: 'full', clock: 12 }));
  const at = { start: '2026-11-26T15:30:00', time: true };
  it('uses the 24-hour clock and date style from Settings', () => {
    setDatePrefs({ dateFormat: 'ymd', clock: 24 });
    expect(formatDateCell(at, prop('d', 'When', 'date'))).toBe('2026-11-26 15:30');
    expect(formatTimestamp(new Date(2026, 10, 26, 9, 5).getTime(), prop('c', 'Created', 'created_time'))).toBe('2026-11-26 09:05');
  });
  it('keeps a format chosen on the property', () => {
    setDatePrefs({ dateFormat: 'ymd', clock: 24 });
    expect(formatDateCell(at, prop('d', 'When', 'date', { format: 'full', clock: 12 }))).toBe('Nov 26, 2026 3:30 PM');
    // "As in Settings" is stored as null.
    expect(formatDateCell(at, prop('d', 'When', 'date', { format: null, clock: null }))).toBe('2026-11-26 15:30');
  });
});
