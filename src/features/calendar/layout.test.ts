/**
 * Where events go in the month, week and agenda (findings home-calendar 2, 7, 8 and 22): an event of several days is
 * one bar per week, today's meetings come before background projects, and nothing is dropped without being counted.
 */
import { describe, expect, test } from 'vitest';
import type { CalendarEvent } from '@/backend/types';
import { agendaDays, agendaTime, blockPlace, blocksOn, dayItems, LINE, ongoing, packBars, packSpans, packWeek } from './layout';
import { shiftDay } from './when';

const WEEK = Array.from({ length: 7 }, (_, i) => shiftDay('2026-11-22', i)); // Sun Nov 22 – Sat Nov 28
let n = 0;
const make = (p: Partial<CalendarEvent> & { title: string }): CalendarEvent => {
  n += 1;
  return { id: `e${n}`, source: 'db', calendarId: 'projects', start: '2026-11-26', end: p.start ?? '2026-11-26', allDay: true, color: 'gray', recurring: false, ...p };
};
const timed = (title: string, day: string, h: number, len = 1, p: Partial<CalendarEvent> = {}) => {
  const s = new Date(`${day}T00:00:00`);
  s.setHours(h);
  return make({ title, source: 'google', calendarId: 'work', color: 'purple', allDay: false, start: s.toISOString(), end: new Date(s.getTime() + len * 3_600_000).toISOString(), ...p });
};
const project = (title: string, start: string, end: string) => make({ title, start, end });
const titles = (l: { title: string }[]) => l.map((e) => e.title);
const OWN = { eventsDb: 'events' };

describe('bars over several days', () => {
  test('one bar per week, square where it continues', () => {
    const { spans } = packSpans(WEEK, [project('Relaunch', '2026-11-10', '2026-12-17'), project('Trip', '2026-11-24', '2026-11-26')], { maxLanes: 2, ...OWN });
    expect(spans).toHaveLength(2);
    expect(spans.find((s) => s.e.title === 'Relaunch')).toMatchObject({ col: 0, span: 7, contL: true, contR: true });
    expect(spans.find((s) => s.e.title === 'Trip')).toMatchObject({ col: 2, span: 3, contL: false, contR: false });
  });

  test('your own trip comes before background projects, and a bar without a lane is counted on each of its days', () => {
    const events = [project('A', '2026-11-01', '2026-12-10'), project('B', '2026-11-02', '2026-12-09'), project('C', '2026-11-22', '2026-11-23'), make({ title: 'Lisbon', calendarId: 'events', start: '2026-11-25', end: '2026-11-27' })];
    const { spans, hidden } = packSpans(WEEK, events, { maxLanes: 2, ...OWN });
    expect(titles(spans.filter((s) => s.lane === 0).map((s) => s.e))).toContain('Lisbon');
    // C shares Lisbon's lane: the two never overlap.
    expect(titles(spans.map((s) => s.e)).sort()).toEqual(['A', 'C', 'Lisbon']);
    expect(hidden.map((l) => l.length)).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  test('a timed event of a day or more is a bar, an evening past midnight is not', () => {
    const conf = timed('Conference', '2026-11-24', 9, 56);
    const party = timed('Party', '2026-11-26', 22, 3);
    const w = packWeek(WEEK, [conf, party], { slots: 4, ...OWN });
    expect(w.bars).toHaveLength(1);
    expect(w.bars[0]).toMatchObject({ col: 2, span: 3, thin: false });
    // The party is listed on the evening it starts, once.
    expect(w.cells.map((c) => titles(c.rows))).toEqual([[], [], [], [], ['Party'], [], []]);
  });
});

describe('projects in the background (D8)', () => {
  test('they are thin lines under your own bars, whatever starts first', () => {
    const trip = make({ title: 'Lisbon', calendarId: 'events', start: '2026-11-25', end: '2026-11-27' });
    const { bars, top, lines } = packBars(WEEK, [project('Relaunch', '2026-11-01', '2026-12-17'), trip], { maxLanes: 2, maxThin: 2, ...OWN });
    expect(bars.map((b) => [b.e.title, b.thin, b.y])).toEqual([['Lisbon', false, 0], ['Relaunch', true, LINE]]);
    // Only the trip is one of the day's lines; the project takes room but no line.
    expect(lines).toEqual([0, 0, 0, 1, 1, 1, 0]);
    expect(new Set(top).size).toBe(1);
  });

  test('two at most, and the others are counted', () => {
    const l = ['A', 'B', 'C', 'D'].map((t) => project(t, '2026-11-01', '2026-12-17'));
    const w = packWeek(WEEK, l, { slots: 6, ...OWN });
    expect(w.bars).toHaveLength(2);
    expect(w.cells.map((c) => c.hidden)).toEqual([2, 2, 2, 2, 2, 2, 2]);
  });
});

describe('a day in the month', () => {
  const busy = () => [
    ...['SOC 2 audit', 'Relaunch', 'Pilot', 'Checklist'].map((t, i) => project(t, `2026-11-0${i + 1}`, '2026-12-20')),
    make({ title: 'Year in review', calendarId: 'content' }),
    make({ title: 'Call the electrician', calendarId: 'tasks', color: 'blue' }),
    make({ title: 'Thanksgiving Day', source: 'google', calendarId: 'holidays', color: 'red' }),
    timed('Stand-up', '2026-11-26', 9),
    timed('Copy review', '2026-11-26', 10),
    timed('Dinner', '2026-11-26', 18),
  ];

  test('the holiday and the meetings come first, projects and other databases last', () => {
    const w = packWeek(WEEK, busy(), { slots: 12, maxLines: 12, ...OWN });
    expect(titles(w.cells[4].rows)).toEqual(['Thanksgiving Day', 'Stand-up', 'Copy review', 'Dinner', 'Call the electrician', 'Year in review']);
  });

  test('three things at rest however tall the day is, and the rest is counted', () => {
    const w = packWeek(WEEK, busy(), { slots: 30, ...OWN });
    const day = w.cells[4];
    expect(titles(day.rows)).toEqual(['Thanksgiving Day', 'Stand-up', 'Copy review']);
    const bars = w.bars.filter((s) => s.col <= 4 && s.col + s.span > 4).length;
    expect(day.rows.length + bars + day.hidden).toBe(busy().length);
  });

  test('a low day keeps two of its things in sight and still fits its room', () => {
    const w = packWeek(WEEK, busy(), { slots: 4, ...OWN });
    const day = w.cells[4];
    expect(titles(day.rows)).toEqual(['Thanksgiving Day', 'Stand-up']);
    expect(w.bars).toHaveLength(1);
    expect(w.top[4] / LINE + day.rows.length + 1).toBeLessThanOrEqual(4.1);
  });

  test('one more than three is shown, not called "1 more"', () => {
    const l = [9, 10, 11, 12].map((h) => timed(`At ${h}`, '2026-11-26', h));
    const day = packWeek(WEEK, l, { slots: 8, ...OWN }).cells[4];
    expect([day.rows.length, day.hidden]).toEqual([4, 0]);
  });

  test('a daily stand-up gives way to what makes the day different', () => {
    const standups = WEEK.slice(1, 6).map((d) => timed('Stand-up', d, 9));
    const l = [...standups, ...[11, 13, 15, 17].map((h) => timed(`At ${h}`, '2026-11-26', h))];
    const day = packWeek(WEEK, l, { slots: 8, ...OWN }).cells[4];
    expect(titles(day.rows)).toEqual(['At 11', 'At 13', 'At 15']);
    expect(day.hidden).toBe(2);
    // On its own it is there like anything else.
    expect(titles(packWeek(WEEK, l, { slots: 8, ...OWN }).cells[1].rows)).toEqual(['Stand-up']);
  });

  test('today, what is over gives way to what is still to come', () => {
    const l = [8, 9, 14, 16, 18].map((h) => timed(`At ${h}`, '2026-11-26', h));
    const now = new Date('2026-11-26T12:00:00').getTime();
    expect(titles(packWeek(WEEK, l, { slots: 8, now, ...OWN }).cells[4].rows)).toEqual(['At 14', 'At 16', 'At 18']);
    // Yesterday is not cleared: all of it is over.
    expect(titles(packWeek(WEEK, l, { slots: 8, now: now + 86_400_000, ...OWN }).cells[4].rows)).toEqual(['At 8', 'At 9', 'At 14']);
  });

  test('an event you just added is in sight however full the day is, in its own place', () => {
    const lunch = timed('Lunch', '2026-11-26', 23, 1, { source: 'db', calendarId: 'events', color: 'gray' });
    const w = packWeek(WEEK, [...busy(), lunch], { slots: 4, pinned: lunch.id, ...OWN });
    expect(titles(packWeek(WEEK, [...busy(), lunch], { slots: 4, ...OWN }).cells[4].rows)).not.toContain('Lunch');
    expect(titles(w.cells[4].rows)).toContain('Lunch');
    expect(w.cells[4].rows[0].title).toBe('Thanksgiving Day');
  });

  test('the whole day, for its list: all day, by time, and projects last', () => {
    const l = titles(dayItems(busy(), '2026-11-26', OWN));
    expect(l).toHaveLength(10);
    expect(l.slice(0, 5)).toEqual(['Thanksgiving Day', 'Call the electrician', 'Stand-up', 'Copy review', 'Dinner']);
    expect(l.slice(5).sort()).toEqual(['Checklist', 'Pilot', 'Relaunch', 'SOC 2 audit', 'Year in review']);
  });
});

describe('a day in the week', () => {
  test('an evening past midnight is drawn on both days', () => {
    const party = timed('Party', '2026-11-26', 22, 3);
    expect(blocksOn([party], '2026-11-26')).toMatchObject([{ from: 22 * 60, to: 24 * 60, contTop: false, contBottom: true }]);
    expect(blocksOn([party], '2026-11-27')).toMatchObject([{ from: 0, to: 60, contTop: true, contBottom: false }]);
    expect(blocksOn([party], '2026-11-28')).toEqual([]);
  });

  test('an event that ends at midnight has its full height', () => {
    expect(blocksOn([timed('Film', '2026-11-26', 21, 3)], '2026-11-26')).toMatchObject([{ from: 21 * 60, to: 24 * 60, contBottom: false }]);
  });

  test('events at the same time stand side by side', () => {
    const l = blocksOn([timed('A', '2026-11-26', 9, 2), timed('B', '2026-11-26', 10), timed('C', '2026-11-26', 12)], '2026-11-26');
    expect(l.map((b) => [b.e.title, b.lane, b.lanes])).toEqual([['A', 0, 2], ['B', 1, 2], ['C', 0, 1]]);
  });
});

test('blocks side by side reach over their neighbour, and never out of the day', () => {
  expect(blockPlace({ lane: 0, lanes: 1 })).toEqual({ left: 0, width: 100 });
  expect(blockPlace({ lane: 0, lanes: 2 })).toEqual({ left: 0, width: 85 });
  expect(blockPlace({ lane: 1, lanes: 2 })).toEqual({ left: 50, width: 50 });
  for (const lanes of [2, 3, 4, 7]) for (let lane = 0; lane < lanes; lane++) expect(blockPlace({ lane, lanes }).left + blockPlace({ lane, lanes }).width).toBeLessThanOrEqual(100.001);
});

describe('the agenda', () => {
  test('a project that is already running is said once above the list, one that starts in it on its first day', () => {
    const relaunch = project('Relaunch', '2026-11-10', '2026-12-17');
    const pilot = project('Pilot', '2026-11-27', '2026-12-17');
    const events = [relaunch, pilot, timed('Stand-up', '2026-11-26', 9), timed('Stand-up', '2026-11-28', 9)];
    const days = agendaDays(['2026-11-26', '2026-11-27', '2026-11-28'], events, OWN);
    expect(days.map((d) => [d.day, titles(d.items)])).toEqual([
      ['2026-11-26', ['Stand-up']],
      ['2026-11-27', ['Pilot']],
      ['2026-11-28', ['Stand-up']],
    ]);
    expect(titles(ongoing('2026-11-26', events, OWN))).toEqual(['Relaunch']);
    expect(agendaTime(relaunch, '2026-11-26')).toBe('until Dec 17');
  });

  test('your own trip that began yesterday is on the first day, not among the projects', () => {
    const trip = make({ title: 'Lisbon', calendarId: 'events', start: '2026-11-25', end: '2026-11-28' });
    expect(agendaDays(['2026-11-26', '2026-11-27'], [trip], OWN).map((d) => [d.day, titles(d.items)])).toEqual([['2026-11-26', ['Lisbon']]]);
  });
});

test('an event just added stands at its own time in the day, not above it (new-plain 13)', () => {
  const at = (title: string, clock: string) => make({ title, source: 'db', calendarId: 'events', start: `2026-11-26T${clock}:00`, end: `2026-11-26T${clock}:00`, allDay: false });
  const list = [at('Water plants', '20:49'), at('Call Helena', '20:47'), at('Lock the door', '20:51')];
  for (const pinned of [null, ...list.map((e) => e.id)]) {
    const w = packWeek(WEEK, list, { slots: 6, pinned, ...OWN });
    expect(w.cells[4].rows.map((e) => e.title)).toEqual(['Call Helena', 'Water plants', 'Lock the door']);
  }
});
