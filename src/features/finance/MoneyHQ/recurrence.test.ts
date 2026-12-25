/** Recurring amounts say the period they are for (P0: "$139.00/mo" beside "$139/yr"). */
import { describe, expect, it } from 'vitest';
import { cadenceLabel, cadenceOf, cadenceUnit, cadenceWords, perYear, monthDayName, occurrences } from './recurrence';

const RULES = {
  weekly: 'FREQ=WEEKLY;BYDAY=TU',
  biweekly: 'FREQ=WEEKLY;INTERVAL=2',
  monthly: 'FREQ=MONTHLY;BYMONTHDAY=6',
  quarterly: 'FREQ=MONTHLY;INTERVAL=3',
  yearly: 'FREQ=YEARLY;BYMONTHDAY=6',
} as const;

describe('recurring amounts', () => {
  it('name the period they are paid for', () => {
    expect(Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, cadenceUnit(r)]))).toEqual({ weekly: 'wk', biweekly: '2 wk', monthly: 'mo', quarterly: 'qtr', yearly: 'yr' });
    expect(cadenceUnit('FREQ=MONTHLY;INTERVAL=6')).toBe('6 mo');
  });
  it('add up to the year they cost', () => {
    expect(perYear(139, RULES.yearly)).toBeCloseTo(139, 6);
    expect(perYear(30, RULES.quarterly)).toBeCloseTo(120, 6);
    expect(perYear(10, RULES.monthly)).toBe(120);
    expect(perYear(10, RULES.weekly)).toBeCloseTo(521.4, 1);
    // A price rise of 2.50 on a yearly plan is 2.50 a year, not 30.
    expect(perYear(2.5, RULES.yearly)).toBeCloseTo(2.5, 6);
  });
  it('round-trip through the five choices of the dialog', () => {
    for (const [k, r] of Object.entries(RULES)) expect(cadenceOf(r)).toBe(k);
    expect(cadenceOf('FREQ=MONTHLY;INTERVAL=6')).toBeNull();
    expect(cadenceLabel('FREQ=MONTHLY;INTERVAL=6')).toBe('Every 6 months');
  });
});

describe("twice a month", () => {
  const rule = "FREQ=MONTHLY;BYMONTHDAY=15,-1";
  it("falls on its two days, the last one whatever the month", () => {
    expect(occurrences(rule, "2026-12-31", "2026-12-24", "2027-03-24")).toEqual(["2026-12-31", "2027-01-15", "2027-01-31", "2027-02-15", "2027-02-28", "2027-03-15"]);
  });
  it("counts 24 times a year and has its own name", () => {
    expect(perYear(2600, rule)).toBeCloseTo(62400, 6);
    expect([cadenceOf(rule), cadenceLabel(rule), cadenceWords(rule)]).toEqual(["semimonthly", "Twice a month", "twice a month"]);
    expect([1, 2, 3, 11, 15, 22, 31].map(monthDayName)).toEqual(["the 1st", "the 2nd", "the 3rd", "the 11th", "the 15th", "the 22nd", "the last day"]);
  });
});

describe("a price in words", () => {
  it("names its own schedule, never a month for a yearly plan", () => {
    expect(["FREQ=MONTHLY", "FREQ=YEARLY", "FREQ=WEEKLY", "FREQ=WEEKLY;INTERVAL=2", "FREQ=MONTHLY;INTERVAL=3"].map(cadenceWords)).toEqual(["a month", "a year", "a week", "every 2 weeks", "every 3 months"]);
  });
});
