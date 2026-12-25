import { afterEach, describe, expect, it } from 'vitest';
import { getFormatLocale, setFormatLocale } from '@/lib/format';
import { parseNumberText } from './engine/values';
import { friendlyFormulaError } from './formula';
import { cellShown, regionChoice, regionInput, regionShown, regionText } from './region';

const was = getFormatLocale();
afterEach(() => setFormatLocale(was));
const read = (t: string) => parseNumberText(regionInput(t))?.n ?? null;

describe('numbers in the signs of the region', () => {
  it('reads what someone in Germany types', () => {
    setFormatLocale('de-DE');
    expect(['12,5', '1.095', '85,00', '85,00 €', '€ 85,00', '4,25', '1.234.567,89', '-3,5', '(40,5)', '6,25%', '6,25 %', ',5', '1,5E+3'].map(read)).toEqual([12.5, 1095, 85, 85, 85, 4.25, 1234567.89, -3.5, -40.5, 0.0625, 0.0625, 0.5, 1500]);
    // A point that parts no thousands is what it always was.
    expect(['12.5', '0.250', '1095'].map(read)).toEqual([12.5, 0.25, 1095]);
  });

  it('leaves text, dates and formulas alone', () => {
    setFormatLocale('de-DE');
    for (const t of ["'1,5", '=SUM(1,5)', '=A1*1.5', '10.01.2027', 'Zimmer 12,5', '12,5 kg', '2027-01-10', '', '€']) expect(regionInput(t)).toBe(t);
  });

  it('edits a stored number in the same signs and stores the same number again', () => {
    for (const loc of ['de-DE', 'fr-FR', 'de-CH', 'pt-BR', 'en-US', 'sv-SE']) {
      setFormatLocale(loc);
      for (const v of ['1.095', '-12.5', '1234567.891', '1095', '6.25%', '1.5E+20', '0.250', '2026-04-03', '=A1*1.5', 'Hotel']) expect(regionInput(regionText(v)), `${loc} ${v}`).toBe(v);
    }
    setFormatLocale('de-DE');
    expect(regionText('1.095')).toBe('1,095');
  });

  it('gives a picked list choice back as it was', () => {
    setFormatLocale('de-DE');
    for (const v of ['1,095', '1.5', '€85.00', '12%', 'Room 1.5', '1095', 'Yes']) expect(regionInput(regionChoice(v))).toBe(v);
    expect(regionChoice('1,095')).toBe('1.095');
  });

  it('draws numbers with the region, dates and text as they are', () => {
    setFormatLocale('de-DE');
    expect(regionShown('€1,062.50')).toBe('1.062,50\u00a0€');
    expect(regionShown('-€1,062.50')).toBe('-1.062,50\u00a0€');
    expect(regionShown('1,234.5')).toBe('1.234,5');
    expect(regionShown('12.5%')).toBe('12,5%');
    expect(regionShown('2.5 years')).toBe('2,5 years');
    for (const t of ['Jan 1, 2027', '2027-01-10', '1/2', '10:30 PM', 'Dec 2026', '1095']) expect(regionShown(t)).toBe(t);
    setFormatLocale('en-US');
    expect(regionShown('€1,062.50')).toBe('€1,062.50');
    expect(regionInput('1.095')).toBe('1.095');
  });
});

describe('a check of a ready-made sheet', () => {
  it('says OK instead of TRUE, and nothing else does', () => {
    expect(cellShown({ d: 'TRUE', k: 3 }, 'check')).toBe('OK');
    expect(cellShown({ d: 'FALSE', k: 3 }, 'check')).toBe('Look again');
    expect(cellShown({ d: 'TRUE', k: 3 })).toBe('TRUE');
  });
});

describe('a function under its name in another language', () => {
  it('says the name it has here', () => {
    expect(friendlyFormulaError('Unknown function or name.', '=SUMME(D2:D4)')).toBe('There is no function SUMME. Did you mean SUM?');
    expect(friendlyFormulaError('Unknown function or name.', '=1+zählenwenn(A1:A3;1)')).toContain('Did you mean COUNTIF?');
    expect(friendlyFormulaError('Unknown function or name.', '=FOO(1)')).toBe('There is no function or named range with that name. Check the spelling.');
  });
});
