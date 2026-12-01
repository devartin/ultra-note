/**
 * Mock parity with Rust `repo/reminders.rs` `rearm_moved` (wave 3c): an anchored reminder that already fired is armed
 * again when its row's date moves so that its new time is ahead, and stays fired when the new time has passed.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('mock reminders: re-arming fired anchored reminders', () => {
  it('re-arms when the event moves ahead and keeps it fired when the new time has passed', async () => {
    const { api, backend } = await mockApi();
    const ws = (await api.workspace.list())[0].id;
    const { page, schema } = await api.db.create({
      workspaceId: ws,
      parentId: null,
      title: 'Appointments',
      inline: false,
      properties: [{ name: 'When', type: 'date' }],
    });
    const when = schema.properties.find((p) => p.name === 'When')!.id;
    const now = backend.ctx.clock.now();
    const start = now + 2 * HOUR;
    const iso = (ms: number) => new Date(ms).toISOString();
    const row = await api.db.rowCreate({ databaseId: page.id, values: { [when]: { t: 'date', v: { start: iso(start), time: true } } } });
    const { id } = await api.reminder.upsert({ fireAt: start - HOUR, targetKind: 'row', targetId: row.id, text: 'Dentist', anchor: iso(start) });
    const one = async () => (await api.reminder.list({ from: now - DAY, to: now + 30 * DAY })).find((r) => r.id === id)!;
    expect((await one()).fired).toBe(false);

    // It fires (as the scheduler would mark it).
    backend.ctx.db.table<{ id: string; fired: boolean }>('reminders').update(id, (r) => void (r.fired = true));
    expect((await one()).fired).toBe(true);

    // Dragged to next week: armed again, an hour before the new start.
    await api.db.rowsUpdate({ updates: [{ id: row.id, values: { [when]: { t: 'date', v: { start: iso(start + 7 * DAY), time: true } } } }] });
    let r = await one();
    expect(r.fired).toBe(false);
    expect(r.fireAt).toBe(start + 7 * DAY - HOUR);

    // Fired again, then moved so that its time has passed: it moves but stays fired.
    backend.ctx.db.table<{ id: string; fired: boolean }>('reminders').update(id, (x) => void (x.fired = true));
    await api.db.rowsUpdate({ updates: [{ id: row.id, values: { [when]: { t: 'date', v: { start: iso(now + 30 * 60_000), time: true } } } }] });
    r = await one();
    expect(r.fired).toBe(true);
    expect(r.fireAt).toBe(now - 30 * 60_000);
  });
});
