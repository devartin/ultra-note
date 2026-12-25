/**
 * The Calendar writes only what the person changed (finding home-calendar 1), into the column the Calendar reads, and
 * drops nothing that was typed. Run against the preview's backend, as the page does.
 */
import { describe, expect, test, vi } from 'vitest';
import type { CalendarEvent, DbSchema, Id } from '@/backend/types';
import { mockApi } from '@/test/helpers';
import { databaseTints, eventsDbOf, sourceKey, tintOf, withEventsDb } from './prefs';
import { addEvent, addTask, editEvent, ensureEventsDb, moveRow, updateEvent } from './store';
import { draftOf, newDraft, setEnd, setStart } from './when';

// A whole preview backend is built for each test: slow when the machine is busy.
vi.setConfig({ testTimeout: 30_000 });

async function setup() {
  const { api, backend } = await mockApi();
  const ws = backend.ctx.workspaceId();
  const db = await ensureEventsDb(api, ws);
  const find = async (title: string): Promise<CalendarEvent[]> => (await api.calendar.events({ from: '2026-11-01', to: '2026-12-31' })).filter((e) => e.title === title);
  const stored = async (rowId: Id) => {
    const r = await api.db.query({ databaseId: db, window: { offset: 0, limit: 200 }, reqId: 1 });
    if (!('rows' in r)) throw new Error('no rows');
    return r.rows.find((x) => x.id === rowId)!.values;
  };
  return { api, ws, db, find, stored };
}
const byName = (s: DbSchema, name: string) => s.properties.find((p) => p.name === name)!;
const iso = (day: string, h: number) => new Date(`${day}T${String(h).padStart(2, '0')}:00`).toISOString();

describe('editing', () => {
  test('changing the place of a three-day event leaves its dates alone', async () => {
    const { api, db, find } = await setup();
    const trip = setEnd(setEnd(setStart({ ...newDraft('2026-11-24', '09:00'), title: 'Conf Trip' }, {}), { endDay: '2026-11-26' }), { end: '17:00' });
    const id = await addEvent(api, db, trip);
    const [before] = await find('Conf Trip');
    expect([before.start, before.end]).toEqual([iso('2026-11-24', 9), iso('2026-11-26', 17)]);
    const form = draftOf(before);
    expect(await updateEvent(api, db, id, form, { ...form, location: 'Lisbon' })).toBe(true);
    const [after] = await find('Conf Trip');
    expect([after.start, after.end, after.location]).toEqual([before.start, before.end, 'Lisbon']);
  });

  test('saving without a change writes nothing, and bold notes stay bold when the title changes', async () => {
    const { api, db, find, stored } = await setup();
    const id = await addEvent(api, db, { ...newDraft('2026-11-24', '09:00'), title: 'Lunch', notes: 'Bring card' });
    const notes = byName(await api.db.getSchema({ id: db }), 'Notes').id;
    const bold = { t: 'text' as const, v: [{ text: 'Bring card', b: true }] };
    await api.db.rowsUpdate({ updates: [{ id, values: { [notes]: bold } }] });
    const form = draftOf((await find('Lunch'))[0]);
    expect(await updateEvent(api, db, id, form, { ...form })).toBe(false);
    await updateEvent(api, db, id, form, { ...form, title: 'Late lunch' });
    expect((await stored(id))[notes]).toEqual(bold);
  });

  test('taking an edit back restores the cells as they were, and nothing else', async () => {
    const { api, db, find, stored } = await setup();
    const id = await addEvent(api, db, { ...newDraft('2026-11-24', '09:00'), title: 'Lunch', notes: 'Bring card' });
    const notes = byName(await api.db.getSchema({ id: db }), 'Notes').id;
    const bold = { t: 'text' as const, v: [{ text: 'Bring card', b: true }] };
    await api.db.rowsUpdate({ updates: [{ id, values: { [notes]: bold } }] });
    const was = await stored(id);
    const form = draftOf((await find('Lunch'))[0]);
    const edit = await editEvent(api, db, id, form, setStart({ ...form, title: 'Late lunch', notes: 'No card' }, { start: '13:00' }));
    expect((await find('Late lunch'))[0].start).toBe(iso('2026-11-24', 13));
    await edit!.undo();
    expect(await stored(id)).toEqual(was);
    await edit!.redo();
    expect((await find('Late lunch'))[0].start).toBe(iso('2026-11-24', 13));
    expect(await editEvent(api, db, id, form, form)).toBeNull();
  });

  test('a renamed notes column is still written, and a deleted place column comes back when it is needed', async () => {
    const { api, db, find } = await setup();
    const schema = await api.db.getSchema({ id: db });
    await api.db.propertyUpdate({ id: byName(schema, 'Notes').id, patch: { name: 'Details' } });
    await api.db.propertyDelete({ id: byName(schema, 'Location').id });
    await addEvent(api, db, { ...newDraft('2026-11-24', '09:00'), title: 'Dentist', location: 'Main St 5', notes: 'Bring card' });
    const [e] = await find('Dentist');
    expect([e.location, e.description]).toEqual(['Main St 5', 'Bring card']);
  });

  test('a second date column does not take the event over', async () => {
    const { api, db, find } = await setup();
    const schema = await api.db.getSchema({ id: db });
    const booked = await api.db.propertyCreate({ databaseId: db, name: 'Booked on', type: 'date' });
    await api.db.propertyReorder({ id: booked.id, beforeId: byName(schema, 'When').id }).catch(() => undefined);
    await addEvent(api, db, { ...newDraft('2026-11-24', '09:00'), title: 'Flight' });
    expect((await find('Flight'))[0]?.start).toBe(iso('2026-11-24', 9));
  });
});

describe('moving', () => {
  test('an event keeps its length, and Undo puts it back', async () => {
    const { api, db, find } = await setup();
    await addEvent(api, db, setEnd({ ...newDraft('2026-11-24'), title: 'Holiday' }, { endDay: '2026-11-27' }));
    const [e] = await find('Holiday');
    const undo = await moveRow(api, e, { start: '2026-12-01', end: '2026-12-04' });
    expect((await find('Holiday')).map((x) => [x.start, x.end])).toEqual([['2026-12-01', '2026-12-04']]);
    await undo();
    expect((await find('Holiday')).map((x) => [x.start, x.end])).toEqual([['2026-11-24', '2026-11-27']]);
  });

  test('a task due on a day moves by its due date', async () => {
    const { api } = await setup();
    const due = (await api.calendar.events({ from: '2026-11-01', to: '2026-12-31', sources: ['db'] })).find((e) => e.description === 'Due' && e.allDay)!;
    await moveRow(api, due, { start: '2026-12-09', end: '2026-12-09' });
    const now = (await api.calendar.events({ from: '2026-12-09', to: '2026-12-09', sources: ['db'] })).find((e) => e.id === due.id);
    expect(now).toMatchObject({ start: '2026-12-09', description: 'Due' });
  });
});

test('a task from the Calendar is scheduled in Tasks', async () => {
  const { api, find } = await setup();
  const { page } = await api.db.create({ workspaceId: (await api.workspace.list({}))[0].id, parentId: null, title: 'Unrelated', inline: false });
  const task = (await api.calendar.events({ from: '2026-11-01', to: '2026-12-31', sources: ['db'] })).find((e) => e.color === 'blue')!;
  await addTask(api, [page.id, task.calendarId], { ...newDraft('2026-11-26', '16:00'), title: 'Plan the trip' });
  expect((await find('Plan the trip')).map((e) => [e.start, e.calendarId])).toEqual([[iso('2026-11-26', 16), task.calendarId]]);
});

describe('which calendar', () => {
  test('each workspace has its own Events database', () => {
    const first = withEventsDb({}, 'home', 'db1');
    const both = withEventsDb(first, 'work', 'db2');
    expect(eventsDbOf(both, 'home', (id) => id === 'db1')).toBe('db1');
    expect(eventsDbOf(both, 'work', (id) => id === 'db2')).toBe('db2');
    // Before 1.0 only one id was kept: it counts where that database is, and not once it is in Trash.
    expect(eventsDbOf({ eventsDb: 'db1' }, 'home', (id) => id === 'db1')).toBe('db1');
    expect(eventsDbOf({ eventsDb: 'db1' }, 'home', () => false)).toBeUndefined();
  });

  test('your own events never look like background data', () => {
    const e = { source: 'db' as const, calendarId: 'events', color: 'gray' };
    expect(tintOf(e, {}, 'events')).toBe('green');
    expect(tintOf({ ...e, calendarId: 'projects' }, {}, 'events')).not.toBe(tintOf(e, {}, 'events'));
    const databases = databaseTints(['projects', 'content', 'trips', 'books']);
    expect(new Set(databases.values()).size).toBe(4);
    expect(databaseTints(['books', 'trips', 'content', 'projects'])).toEqual(databases);
    expect(tintOf({ ...e, calendarId: 'projects' }, { databases }, 'events')).toBe(databases.get('projects'));
    expect(tintOf({ ...e, color: 'blue' }, {}, 'other')).toBe('blue');
    expect(tintOf(e, { colors: { [sourceKey(e)]: 'pink' } }, 'events')).toBe('pink');
  });
});
