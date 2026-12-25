/** Every feature of the Calendar is reached by name (ALMANAC section 0, layer 3; finding home-calendar 23). */
import { test, vi } from 'vitest';
import { expectFindable } from '@/features/search/findable';
import { commands } from './commands';

vi.setConfig({ testTimeout: 30_000 });

test('the Calendar’s features are found by the words people use', () => {
  expectFindable(
    [
      ['new event', 'event.new'],
      ['appointment', 'event.new'],
      ['week view', 'calendar.week'],
      ['agenda', 'calendar.agenda'],
      ['go to today', 'calendar.today'],
      ['go to a date', 'calendar.goto'],
      ['calendar colors', 'calendar.calendars'],
      ['show reminders', 'calendar.reminders'],
      ['import a calendar file', 'calendar.import'],
      ['ics', 'calendar.import'],
      ['export your events', 'calendar.export'],
      ['events as a table', 'calendar.table'],
      ['events page', 'calendar.table'],
      ['sync google calendar', 'calendar.sync'],
      ['plan my week', 'calendar.plan'],
      ['repeating event', 'calendar.repeat'],
      ['recurring event', 'calendar.repeat'],
      ['tasks to place', 'calendar.plan'],
      ['time blocking', 'calendar.plan'],
      ['show bills on the calendar', 'calendar.bills'],
      ['rent day', 'calendar.bills'],
    ],
    { commands },
  );
});
