import { describe, expect, test } from 'vitest';
import { fitGeneral } from './GridCanvas';

const fitsIn = (n: number) => (t: string) => t.length <= n;

describe('fitGeneral (General numbers that do not fit their column)', () => {
  test('drops decimals first', () => {
    expect(fitGeneral('0.333333333333333', fitsIn(11))).toBe('0.333333333');
    expect(fitGeneral('1234.5678', fitsIn(6))).toBe('1234.6');
  });
  test('falls back to scientific notation', () => {
    expect(fitGeneral('123456789012345678', fitsIn(11))).toBe('1.23457E+17');
    expect(fitGeneral('0.00000012', fitsIn(8))).toBe('1.2E-07');
  });
  test('leaves text and formatted values alone', () => {
    expect(fitGeneral('$1,234.00', fitsIn(3))).toBeNull();
    expect(fitGeneral('abc', fitsIn(1))).toBeNull();
  });
});

describe('plain text format (browser engine, same as desktop)', () => {
  test('numbers keep their value under "@"', async () => {
    const { formatValue } = await import('./engine/numfmt');
    expect(formatValue(42.5, '@').text).toBe('42.5');
    expect(formatValue(3, '@" kg"').text).toBe('3 kg');
  });
});
