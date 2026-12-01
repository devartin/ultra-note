/** Typed dates in CSV imports follow the date format setting's day/month order, as Rust's `parse_date_text_order`. */
import { describe, expect, test } from 'vitest';
import { parseDateInput } from '@/features/databases/engine/csv';

describe('parseDateInput day/month order', () => {
  test('an ambiguous date reads in the setting order', () => {
    expect(parseDateInput('3/12/2026', true)?.start).toBe('2026-12-03');
    expect(parseDateInput('3/12/2026', false)?.start).toBe('2026-03-12');
    expect(parseDateInput('3/12/2026')?.start).toBe('2026-03-12');
  });
  test('an unambiguous date reads the same either way', () => {
    expect(parseDateInput('26/11/2026', false)?.start).toBe('2026-11-26');
    expect(parseDateInput('11/26/2026', true)?.start).toBe('2026-11-26');
  });
  test('impossible dates are not dates', () => {
    expect(parseDateInput('13/13/2026', true)).toBeNull();
    expect(parseDateInput('0/5/2026')).toBeNull();
  });
});
