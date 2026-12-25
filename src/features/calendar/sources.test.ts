/** The list of calendars (finding home-calendar 13) and a second workspace's rows (finding shell 3). */
import { describe, expect, test, vi } from 'vitest';
import type { CalendarEvent, GoogleCalendarInfo, LocalCalendar } from '@/backend/types';
import { mockApi } from '@/test/helpers';
import { chipStyle } from './chip';
import { tintOf, type Tints } from './prefs';
import { datedKind, inWorkspace, listSources, type DatedDatabase } from './sources';

vi.setConfig({ testTimeout: 30_000 });

const ev = (p: Partial<CalendarEvent>): CalendarEvent => ({ id: 'x', source: 'db', calendarId: 'content', title: 'x', start: '2026-11-26', end: '2026-11-26', allDay: true, color: 'gray', recurring: false, ...p });
const titles: Record<string, string> = { events: 'Events', tasks: 'Tasks', content: 'Content calendar', projects: 'Project tracker', due: 'Deadlines' };
const databases: DatedDatabase[] = [{ id: 'projects', kind: 'database' }, { id: 'due', kind: 'deadline' }, { id: 'content', kind: 'database' }, { id: 'tasks', kind: 'task' }];
const google: GoogleCalendarInfo[] = [{ id: 'primary', summary: 'Personal', color: 'blue', primary: true, selected: true }, { id: 'off', summary: 'Off', color: 'red', primary: false, selected: false }];
const locals: LocalCalendar[] = [{ id: 'race', name: 'Race calendar', color: 'orange', events: 4, importedAt: 0 }];
const input = { google, locals, databases, eventsDb: 'events', tints: {}, titleOf: (id: string) => titles[id] };

describe('the list of calendars', () => {
  test('one order, whatever is in view, and calendars without events are listed', () => {
    const want = ['Events', 'Personal', 'Race calendar', 'Tasks', 'Deadlines', 'Content calendar', 'Project tracker'];
    expect(listSources({ ...input, events: [] }).map((s) => s.label)).toEqual(want);
    expect(listSources({ ...input, events: [ev({ calendarId: 'projects' }), ev({ calendarId: 'tasks', color: 'blue' }), ev({ calendarId: 'content' })] }).map((s) => s.label)).toEqual(want);
    expect(listSources({ ...input, events: [] }).filter((s) => s.group === 'databases').map((s) => s.label)).toEqual(['Content calendar', 'Project tracker']);
  });

  test('a calendar with events in view is never missing, known or not', () => {
    const l = listSources({ ...input, databases: [], events: [ev({ calendarId: 'content' }), ev({ source: 'google', calendarId: 'old', color: 'green' })] });
    expect(l.map((s) => s.label)).toEqual(['Events', 'Personal', 'Google Calendar', 'Race calendar', 'Content calendar']);
  });
});

test('rows of another workspace do not show; Google and imported events are shared', () => {
  const mine = ev({ calendarId: 'tasks' });
  const theirs = ev({ calendarId: 'elsewhere' });
  const shared = ev({ source: 'google', calendarId: 'primary' });
  expect(inWorkspace([mine, theirs, shared], new Map([['tasks', 1]]), true)).toEqual([mine, shared]);
  expect(inWorkspace([mine, theirs, shared], new Map(), true)).toEqual([shared]);
  // Before the page tree is loaded nothing is known to be elsewhere.
  expect(inWorkspace([mine, theirs], new Map(), false)).toHaveLength(2);
});

test('the databases the list looks for are the ones the backend puts on the calendar', async () => {
  const { api, backend } = await mockApi();
  const { pages } = await api.workspace.open({ id: backend.ctx.workspaceId() });
  const dbs = pages.filter((p) => p.kind === 'database' && !p.deletedAt);
  const kinds = new Map((await Promise.all(dbs.map(async (p) => [p.id, datedKind(await api.db.getSchema({ id: p.id }))] as const))).filter(([, k]) => k));
  const shown = new Set((await api.calendar.events({ from: '2026-06-01', to: '2027-06-01', sources: ['db'] })).map((e) => e.calendarId));
  expect(shown.size).toBeGreaterThan(1);
  for (const id of shown) expect(kinds.has(id)).toBe(true);
});

/** design-mac 13: Thanksgiving was coral, the colour of what is late, and the loudest thing in the month. */
describe('public holidays', () => {
  const days = 'en.usa#holiday@group.v.calendar.google.com';
  const day = ev({ source: 'google', calendarId: days, color: 'red' });
  const info: GoogleCalendarInfo = { id: days, summary: 'Holidays in United States', color: 'red', primary: false, selected: true };
  const colorIn = (tints: Tints) => listSources({ ...input, tints, google: [info], events: [day] }).find((s) => s.label === info.summary)?.color;

  test('are quiet, in the grid and in the list, whatever Google says', () => {
    expect(tintOf(day, {})).toBe('gray');
    expect(colorIn({})).toBe('gray');
    expect(tintOf(ev({ source: 'google', calendarId: 'primary', color: 'red' }), {})).toBe('red');
  });

  test('keep the colour you chose', () => {
    const tints = { colors: { [`google:${days}`]: 'pink' } };
    expect(tintOf(day, tints)).toBe('pink');
    expect(colorIn(tints)).toBe('pink');
  });
});

test('a coral calendar has a coral mark and ink words: coral words mean late', () => {
  const css = chipStyle('red') as Record<string, string>;
  expect(css['--c-mark']).toBe('var(--c-coral)');
  expect(css['--c-fg']).toBe('var(--text-primary)');
  expect((chipStyle('green') as Record<string, string>)['--c-fg']).toBe('var(--c-green-text)');
});
