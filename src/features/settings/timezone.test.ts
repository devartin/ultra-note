/** "Today" and the clock never disagree after a flight (everything-else#4): what happens when the computer's zone is not the saved one. */
import { describe, expect, test } from 'vitest';
import { sameClock, zoneName, zoneStep } from './timezone';

const DEC = Date.UTC(2026, 11, 24, 23, 25);

describe('two names, one clock', () => {
  test('old and new names of a place are the same clock; places that only agree half the year are not', () => {
    expect(sameClock('Europe/Kiev', 'Europe/Kyiv', DEC)).toBe(true);
    expect(sameClock('UTC', 'Etc/UTC', DEC)).toBe(true);
    expect(sameClock('Europe/London', 'UTC', DEC)).toBe(false); // the same in December, an hour apart in June
    expect(sameClock('America/New_York', 'Asia/Tokyo', DEC)).toBe(false);
    expect(sameClock('Mars/Olympus', 'UTC', DEC)).toBe(false);
  });
  test('names read as places', () => {
    expect(zoneName('America/New_York')).toBe('New York');
    expect(zoneName('UTC')).toBe('UTC');
  });
});

describe('after a flight', () => {
  const step = (o: Partial<Parameters<typeof zoneStep>[0]>) => zoneStep({ saved: 'America/New_York', here: 'Asia/Tokyo', now: DEC, ...o });
  test('a workspace that follows the computer goes with it', () => expect(step({ follow: true })).toBe('follow'));
  test('nobody chose yet: the first start at home remembers "same as this computer"', () => {
    expect(step({ here: 'America/New_York' })).toBe('remember');
    expect(step({ here: 'America/New_York', follow: true })).toBe('nothing');
  });
  test('a zone kept on purpose is asked about once per place', () => {
    expect(step({ follow: false })).toBe('ask');
    expect(step({ follow: false, kept: 'Asia/Tokyo' })).toBe('nothing');
    expect(step({ follow: false, kept: 'Europe/Paris' })).toBe('ask');
  });
  test('an older workspace whose zone is not the computer’s is asked, never changed behind its back', () => expect(step({})).toBe('ask'));
});
