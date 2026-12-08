/**
 * Which property types change in place to which (SPEC §8.2, widened in fix round 5): the "Change type" menu offers
 * exactly these, the browser preview converts exactly these, and Rust (`repo::databases::conversion_targets`) accepts
 * exactly these. crates/emp-store/tests/fixtures/type_convert.json checks the table and the converted values on both
 * sides (crates/emp-store/tests/type_convert.rs, src/backend/mock/typeConvert.test.ts).
 *
 * Every value type reads as text; text reads as every value type the way a table import reads it; numbers become
 * money, choices, ratings or progress; choices move between select, multi-select and status keeping their options.
 * Files, relations, computed types, repeat rules, secrets and the title have no in-place conversion: a new property
 * does that job.
 */
import type { PropType } from '@/backend/types';

const TARGETS: Partial<Record<PropType, readonly PropType[]>> = {
  text: ['number', 'money', 'select', 'multi_select', 'status', 'date', 'checkbox', 'url', 'email', 'phone', 'rating', 'progress', 'ticker'],
  number: ['text', 'money', 'select', 'rating', 'progress'],
  money: ['text', 'number'],
  select: ['text', 'multi_select', 'status'],
  multi_select: ['text', 'select', 'status'],
  status: ['text', 'select', 'multi_select'],
  rating: ['text', 'number'],
  progress: ['text', 'number'],
  date: ['text'],
  checkbox: ['text'],
  url: ['text'],
  email: ['text'],
  phone: ['text'],
  ticker: ['text'],
};

/** The types `from` can change to, in the order Rust lists them. */
export function conversionTargets(from: PropType): readonly PropType[] {
  return TARGETS[from] ?? [];
}

export function canConvert(from: PropType, to: PropType): boolean {
  return conversionTargets(from).includes(to);
}

/**
 * Whether every value survives (the menu says "keeps values"): anything to text, text or numbers to choices (the
 * options are made from the values), choices among themselves except many to one, money, ratings and progress to
 * numbers. Numbers to money is not one: more than 8 decimals, or a quadrillion and up, doesn't fit a money value.
 * Rust `conversion_keeps_values`.
 */
export function keepsValues(from: PropType, to: PropType): boolean {
  if (!canConvert(from, to)) return false;
  if (to === 'text') return true;
  switch (from) {
    case 'text':
      return to === 'select' || to === 'multi_select' || to === 'status';
    case 'number':
      return to === 'select';
    case 'select':
      return to === 'multi_select' || to === 'status';
    case 'status':
      return to === 'select' || to === 'multi_select';
    case 'money':
    case 'rating':
    case 'progress':
      return to === 'number';
    default:
      return false;
  }
}
