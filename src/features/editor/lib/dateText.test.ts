import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { setDatePrefs } from '@/lib/dates';
import { mentionDateText, readableSnippet } from './dateText';

// A day far from today, so "Today" / "Tomorrow" never apply whatever day the suite runs on.
beforeAll(() => setDatePrefs({ dateFormat: 'full', clock: 12, timeZone: null, locale: 'en-US' }));
afterAll(() => setDatePrefs({ dateFormat: 'full', clock: 12, timeZone: null, locale: 'en-US' }));

describe('backlink snippets read dates as the page does (ed-db#3)', () => {
  test('a timed date mention', () => {
    const out = readableSnippet('See @Plan at @2031-12-05T15:00');
    expect(out).toBe(`See @Plan at ${mentionDateText({ start: '2031-12-05T15:00', time: true })}`);
    expect(out).not.toMatch(/2031-12-05/);
    expect(out).toMatch(/^See @Plan at Fri, Dec 5, 2031, 3(:00)?\s?PM$/);
  });

  test('a whole-day mention and a full ISO instant', () => {
    expect(readableSnippet('Due @2031-12-05.')).toBe(`Due ${mentionDateText({ start: '2031-12-05', time: false })}.`);
    expect(readableSnippet('at @2031-12-05T15:00:00.000Z')).not.toMatch(/T15:00/);
  });

  test('a date range reads both ends, as the page shows it', () => {
    const out = readableSnippet('…and @2031-03-10→2031-03-12 em…');
    expect(out).toBe(`…and ${mentionDateText({ start: '2031-03-10', end: '2031-03-12', time: false })} em…`);
    expect(out).toMatch(/^…and Mon, Mar 10, 2031 → Wed, Mar 12, 2031 em…$/);
    expect(out).not.toMatch(/2031-03/);
    const timed = readableSnippet('at @2031-03-10T09:00→2031-03-10T11:30.');
    expect(timed).toBe(`at ${mentionDateText({ start: '2031-03-10T09:00', end: '2031-03-10T11:30', time: true })}.`);
    // The snippet cut the end short: the start and the arrow, then the ellipsis.
    expect(readableSnippet('from @2031-03-10→2031-0…')).toBe(`from ${mentionDateText({ start: '2031-03-10', time: false })} →…`);
  });

  test('text without a date mention is unchanged', () => {
    for (const s of ['See @Plan and @Notes', 'mail me@2031-12-05x', 'version 2031-12-05', '…cut @2031-12', '']) expect(readableSnippet(s)).toBe(s);
  });
});
