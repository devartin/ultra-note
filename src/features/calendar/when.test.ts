/**
 * An event's days and the New / Edit event form (findings home-calendar 1 and 10): editing one field of an event that
 * spans several days never shortens it, an evening that ends after midnight is an ordinary event, and moving the
 * start keeps the length.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import type { CalendarEvent } from '@/backend/types';
import { setDatePrefs } from '@/lib/dates';
import { daysIn, draftChanges, draftError, draftOf, draftValue, newDraft, setAllDay, setEnd, setStart, shiftEvent, spanOf, timeRange, whenText } from './when';

const local = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
const ev = (p: Partial<CalendarEvent>): CalendarEvent => ({ id: 'r1', source: 'db', calendarId: 'events', title: 'Conf Trip', start: '2026-11-24', end: '2026-11-24', allDay: true, color: 'gray', recurring: false, link: { t: 'row', id: 'r1' }, ...p });
const trip = () => ev({ start: local(2026, 11, 24, 9), end: local(2026, 11, 26, 17), allDay: false });

beforeEach(() => setDatePrefs({ clock: 12, dateFormat: 'full', locale: 'en-US' }));

describe('the days an event covers', () => {
  test('all-day ends are inclusive, timed ends are not', () => {
    expect(spanOf(ev({ end: '2026-11-26' }))).toEqual({ first: '2026-11-24', last: '2026-11-26' });
    expect(spanOf(trip())).toEqual({ first: '2026-11-24', last: '2026-11-26' });
    expect(spanOf(ev({ start: local(2026, 11, 24, 20), end: local(2026, 11, 25), allDay: false }))).toEqual({ first: '2026-11-24', last: '2026-11-24' });
    // a point in time at midnight belongs to the day it starts
    expect(spanOf(ev({ start: local(2026, 11, 25), end: local(2026, 11, 25), allDay: false }))).toEqual({ first: '2026-11-25', last: '2026-11-25' });
    // an end before the start (a hand-edited row) is the start day, never nothing
    expect(spanOf(ev({ start: '2026-11-24', end: '2026-11-20' }))).toEqual({ first: '2026-11-24', last: '2026-11-24' });
  });

  test('a project longer than two months still shows in its last weeks', () => {
    const project = ev({ start: '2026-08-01', end: '2026-12-20' });
    expect(daysIn(project, '2026-12-14', '2026-12-27')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(daysIn(project, '2026-12-21', '2026-12-27')).toEqual([]);
  });
});

describe('editing an event', () => {
  test('changing only the place writes only the place', () => {
    const before = draftOf(trip());
    expect(draftChanges(before, { ...before, location: 'Lisbon' })).toEqual({ location: 'Lisbon' });
  });

  test('an unchanged draft of a multi-day event is the same event', () => {
    const e = trip();
    expect(draftValue(draftOf(e))).toEqual({ start: e.start, end: e.end, time: true });
    expect(draftValue(draftOf(ev({ end: '2026-11-26' })))).toEqual({ start: '2026-11-24', end: '2026-11-26', time: false });
    expect(draftValue(draftOf(ev({})))).toEqual({ start: '2026-11-24', time: false });
  });

  test('a longer all-day event is not cut at 60 days', () => {
    expect(draftValue(draftOf(ev({ start: '2026-08-01', end: '2026-12-20' })))).toEqual({ start: '2026-08-01', end: '2026-12-20', time: false });
  });

  test('something at one moment stays that, and can be saved', () => {
    const e = ev({ start: local(2026, 11, 24, 17), end: local(2026, 11, 24, 17), allDay: false });
    const d = draftOf(e);
    expect(draftError(d)).toBeNull();
    expect(draftValue(d)).toEqual({ start: e.start, time: true });
  });

  test('its time zone is kept', () => {
    const e = { ...trip(), tz: 'Europe/Lisbon' };
    expect(draftValue(draftOf(e)).tz).toBe('Europe/Lisbon');
  });

  test('moving the first day moves the last day with it', () => {
    const d = setStart(draftOf(trip()), { day: '2026-12-01' });
    expect([d.day, d.start, d.endDay, d.end]).toEqual(['2026-12-01', '09:00', '2026-12-03', '17:00']);
  });
});

describe('the start and end fields', () => {
  test('a later start keeps the length, past midnight too', () => {
    const d = setStart(newDraft('2026-11-26', '10:00'), { start: '22:00' });
    expect([d.endDay, d.end]).toEqual(['2026-11-26', '23:00']);
    const late = setStart(d, { start: '23:30' });
    expect([late.endDay, late.end]).toEqual(['2026-11-27', '00:30']);
    expect(draftError(late)).toBeNull();
  });

  test('an end time before the start means the next day, and back', () => {
    const party = setEnd(setStart(newDraft('2026-11-26', '10:00'), { start: '22:00' }), { end: '01:00' });
    expect([party.endDay, draftError(party)]).toEqual(['2026-11-27', null]);
    expect(draftValue(party)).toEqual({ start: local(2026, 11, 26, 22), end: local(2026, 11, 27, 1), time: true });
    // typing "11:00 PM" passes through "11:00 AM": the day comes back
    expect(setEnd(party, { end: '23:00' }).endDay).toBe('2026-11-26');
  });

  test('a half-typed field does not lose the length', () => {
    const typing = setStart(newDraft('2026-11-26', '10:00'), { start: '' });
    expect(draftError(typing)).not.toBeNull();
    expect(setStart(typing, { start: '14:00' }).end).toBe('15:00');
    const day = setStart(setStart(draftOf(trip()), { day: '' }), { day: '2026-12-08' });
    expect(day.endDay).toBe('2026-12-10');
  });

  test('an end day chosen by hand before the start is an error', () => {
    expect(draftError(setEnd(newDraft('2026-11-26', '10:00'), { endDay: '2026-11-25' }))).toBe('Ends before it starts');
    expect(draftError(setEnd(setAllDay(newDraft('2026-11-26', '10:00'), true), { endDay: '2026-11-25' }))).toBe('Ends before it starts');
  });

  test('a week off', () => {
    const d = setEnd(newDraft('2026-12-21'), { endDay: '2026-12-27' });
    expect(d.allDay).toBe(true);
    expect(draftValue(d)).toEqual({ start: '2026-12-21', end: '2026-12-27', time: false });
  });

  test('ending at midnight does not add a day when it becomes all-day', () => {
    const d = setEnd(newDraft('2026-11-26', '20:00'), { end: '00:00' });
    expect(d.endDay).toBe('2026-11-27');
    expect(draftValue(setAllDay(d, true))).toEqual({ start: '2026-11-26', time: false });
  });
});

describe('moving an event', () => {
  test('all-day by days, whatever its length', () => {
    expect(shiftEvent(ev({ start: '2026-08-01', end: '2026-12-20' }), 3)).toEqual({ start: '2026-08-04', end: '2026-12-23' });
  });
  test('timed by days and minutes, keeping the length', () => {
    expect(shiftEvent(trip(), 1, 45)).toEqual({ start: local(2026, 11, 25, 9, 45), end: local(2026, 11, 27, 17, 45) });
  });
  test('a moment stays a moment', () => {
    const e = ev({ start: local(2026, 11, 24, 17), end: local(2026, 11, 24, 17), allDay: false });
    expect(shiftEvent(e, 1)).toEqual({ start: local(2026, 11, 25, 17), end: local(2026, 11, 25, 17) });
  });
});

describe('dates and times in words', () => {
  test('a time range names the half of the day once', () => {
    const r = (h1: number, m1: number, h2: number, m2: number) => timeRange(ev({ start: local(2026, 11, 24, h1, m1), end: local(2026, 11, 24, h2, m2), allDay: false }));
    expect(r(10, 30, 11, 15)).toBe('10:30 – 11:15 AM');
    expect(r(11, 0, 13, 0)).toBe('11 AM – 1 PM');
    expect(r(17, 0, 17, 0)).toBe('5 PM');
    setDatePrefs({ clock: 24 });
    expect(r(14, 0, 15, 0)).toBe('14:00 – 15:00');
  });

  test('an event over several days names both ends', () => {
    expect(whenText(trip())).toBe('Tue, Nov 24, 9 AM – Thu, Nov 26, 5 PM');
    expect(whenText(ev({ end: '2026-11-26' }))).toBe('Tue, Nov 24 – Thu, Nov 26');
    expect(whenText(ev({ start: local(2026, 11, 24, 9), end: local(2026, 11, 24, 10), allDay: false }))).toBe('Tuesday, November 24 · 9 – 10 AM');
    expect(whenText(ev({}))).toBe('Tuesday, November 24');
  });

  test('an evening that ends after midnight reads as one evening', () => {
    expect(whenText(ev({ start: local(2026, 11, 26, 22), end: local(2026, 11, 27, 1), allDay: false }))).toBe('Thu, Nov 26, 10 PM – Fri, Nov 27, 1 AM');
  });
});
