/**
 * Which events a range returns (finding home-calendar 3; Rust `calendar_events` has the same rule): a day is a day in
 * the time zone of Settings, an evening event belongs to its own evening, and an all-day event to exactly its days.
 */
import { describe, expect, test, vi } from 'vitest';
import { mockApi } from '@/test/helpers';

// A whole preview backend is built for each test: slow when the machine is busy.
vi.setConfig({ testTimeout: 30_000 });

describe.each(['America/Los_Angeles', 'Asia/Tokyo', 'UTC'])('a day in %s', (timezone) => {
  test('has the events of that day, and no others', async () => {
    const { api, backend } = await mockApi();
    await api.settings.setVault({ patch: { timezone } });
    const { page, schema } = await api.db.create({ workspaceId: backend.ctx.workspaceId(), parentId: null, title: 'Plans', inline: false, properties: [{ name: 'When', type: 'date' }] });
    await api.db.viewCreate({ databaseId: page.id, name: 'Calendar', layout: 'calendar' });
    const when = schema.properties.find((p) => p.type === 'date')!.id;
    // Offsets on these days: Los Angeles −8, Tokyo +9.
    const at = (day: string, time: string) => new Date(`${day}T${time}:00${{ 'America/Los_Angeles': '-08:00', 'Asia/Tokyo': '+09:00', UTC: 'Z' }[timezone]}`).toISOString();
    const add = (title: string, start: string, end: string | undefined, time: boolean) =>
      api.db.rowCreate({ databaseId: page.id, values: { [schema.database.primaryPropId]: { t: 'text', v: [{ text: title }] }, [when]: { t: 'date', v: { start, ...(end ? { end } : {}), time } } } });
    await add('Late film', at('2026-12-10', '21:00'), at('2026-12-10', '22:30'), true);
    await add('Night train', at('2026-12-10', '01:00'), at('2026-12-10', '02:00'), true);
    await add('Until midnight', at('2026-12-10', '23:00'), at('2026-12-11', '00:00'), true);
    await add('Midnight alarm', at('2026-12-11', '00:00'), undefined, true);
    await add('Day off', '2026-12-10', undefined, false);
    await add('Trip', '2026-12-09', '2026-12-10', false);
    const on = async (day: string) => (await api.calendar.events({ from: day, to: day, sources: ['db'] })).filter((e) => e.calendarId === page.id).map((e) => e.title).sort();
    expect(await on('2026-12-09')).toEqual(['Trip']);
    expect(await on('2026-12-10')).toEqual(['Day off', 'Late film', 'Night train', 'Trip', 'Until midnight']);
    expect(await on('2026-12-11')).toEqual(['Midnight alarm']);
  });
});

test('search has a repeating Google event once, at its next time', async () => {
  const { api, backend } = await mockApi();
  const hits = (await api.search.query({ q: 'daily stand-up', limit: 20, reqId: 1 })).hits.filter((h) => h.kind === 'event');
  expect(hits).toHaveLength(1);
  const id = hits[0].id.slice(hits[0].id.indexOf('|') + 1);
  const now = backend.ctx.clock.now();
  const next = (await api.calendar.events({ from: '2026-11-26', to: '2026-12-10', sources: ['google'] })).filter((e) => e.title === 'Daily stand-up' && Date.parse(e.start) >= now)[0];
  expect(next.id).toBe(id);
});
