import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { markCurrency, parseMoneyText, parseNumberText, readAmount } from './moneyText';

type Case = [string, unknown];
const parity = JSON.parse(
  readFileSync(new URL('../../../../crates/emp-store/tests/fixtures/import_parity.json', import.meta.url), 'utf8'),
) as { cells: { type: string; decimalComma?: boolean; cases: Case[] }[] };

describe('parseMoneyText (crates/emp-store/src/query/amount.rs)', () => {
  it('reads brackets, signs, currency signs, grouping and spaces', () => {
    expect(parseMoneyText('(12)')).toBe('-12');
    expect(parseMoneyText('($1,234.50)')).toBe('-1234.50');
    expect(parseMoneyText('( $7.25 )')).toBe('-7.25');
    expect(parseMoneyText('$ 1 234')).toBe('1234');
    expect(parseMoneyText('1 000')).toBe('1000');
    expect(parseMoneyText('12 €')).toBe('12');
    expect(parseMoneyText('₹100')).toBe('100');
    expect(parseMoneyText('−5')).toBe('-5');
    expect(parseMoneyText('-$5')).toBe('-5');
    expect(parseMoneyText('+5')).toBe('5');
    expect(parseMoneyText('5.')).toBe('5');
    expect(parseMoneyText('.5')).toBe('0.5');
    expect(parseMoneyText('-0.00')).toBe('0.00');
    expect(parseMoneyText('007')).toBe('7');
  });

  it('refuses stray characters instead of keeping the digits', () => {
    for (const s of ['1e3', '12abc', '5%', '0x10', 'ABC 5', '1 2', '1,23', '12,50', '$1,2345', '(-5)', '-(5)', '(7', '7)', '--1', '1-2', '.', '', '(', '()']) {
      expect(parseMoneyText(s), s).toBeNull();
    }
  });

  it('keeps check_money’s limits', () => {
    expect(parseMoneyText('1.12345678')).toBe('1.12345678');
    expect(parseMoneyText('1.123456789')).toBeNull();
    expect(parseMoneyText('999999999999999.99')).toBe('999999999999999.99');
    expect(parseMoneyText('1000000000000000')).toBeNull();
  });

  it('swaps the marks for a comma-decimal locale', () => {
    expect(parseMoneyText('1.234,50', ',')).toBe('1234.50');
    expect(parseMoneyText('12,5', ',')).toBe('12.5');
    expect(parseMoneyText('(12,00 €)', ',')).toBe('-12.00');
    expect(parseMoneyText('12.50', ',')).toBeNull();
    expect(parseMoneyText('1e3', ',')).toBeNull();
  });

  it('reads groups as each country writes them (round 5: “1,00,000” and “1’234.50” were refused)', () => {
    expect(parseMoneyText('1,00,000')).toBe('100000');
    expect(parseMoneyText('12,34,567.5')).toBe('1234567.5');
    expect(parseMoneyText('1’234.50')).toBe('1234.50');
    expect(parseMoneyText("1'234.50")).toBe('1234.50');
    expect(parseMoneyText('1\u202f234,50', ',')).toBe('1234.50');
    expect(parseMoneyText('1.234,50')).toBe('1234.50');
    expect(parseMoneyText('1.23.456', ',')).toBeNull();
  });

  it('reads numbers with the mark of the format setting, never by dropping it', () => {
    expect(parseNumberText('12,5', ',')).toBe(12.5);
    expect(parseNumberText('1.234', ',')).toBe(1234);
    expect(parseNumberText('1.234,5', ',')).toBe(1234.5);
    expect(parseNumberText('1 234,5', ',')).toBe(1234.5);
    expect(parseNumberText('12.5', ',')).toBeNull();
    expect(parseNumberText('12,5')).toBeNull();
    expect(parseNumberText('1,234.5')).toBe(1234.5);
    expect(parseNumberText('1e3')).toBe(1000);
    expect(parseNumberText('1.5e+21')).toBe(1.5e21);
    expect(parseNumberText('45%')).toBe(0.45);
    expect(parseNumberText('0.123456789012')).toBe(0.123456789012);
    expect(parseNumberText('−3')).toBe(-3);
    expect(parseNumberText('')).toBeNull();
  });

  it('keeps the currency beside an amount', () => {
    const cur = (s: string, usual = 'USD') => markCurrency(readAmount(s, false)!.mark, [usual]);
    expect(cur('€5')).toBe('EUR');
    expect(cur('$5', 'CAD')).toBe('CAD');
    expect(cur('$5', 'EUR')).toBe('USD');
    expect(cur('5 kr', 'NOK')).toBe('NOK');
    expect(cur('5 kr')).toBeNull();
    expect(cur('$5 AUD')).toBe('AUD');
    expect(cur('5')).toBeNull();
    for (const s of ['5 USDX', 'XUSD 5', 'mkr 5', 'TOP 10']) expect(readAmount(s, false), s).toBeNull();
  });

  it('gives what Rust’s parse_money_text gives on every money case of the shared import fixture', () => {
    const groups = parity.cells.filter((g) => g.type === 'money');
    let n = 0;
    for (const g of groups) {
      for (const [input, want] of g.cases) {
        if (want === 'skip') continue;
        const got = parseMoneyText(input, g.decimalComma ? ',' : '.');
        if (want === 'bad') expect(got, input).toBeNull();
        else expect(got, input).toBe((want as { v: string }).v);
        n++;
      }
    }
    expect(n).toBeGreaterThan(40);
  });
});
