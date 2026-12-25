/**
 * ICS (§17.3): `ics_export` (database rows with a date, or pages; Location / Notes become LOCATION / DESCRIPTION) and
 * `import_ics` (VEVENT → an imported calendar or rows of a database). Limits follow §9.16 (5,000 events, 5 MiB).
 * Imported calendars (1.0): `ics_calendar_list` / `_rename` / `_remove`, like Rust's `cal.ics` index (named by
 * X-WR-CALNAME, else the file name). As in Rust, `events` counts the file's events (a repeating series is one event,
 * however many times it occurs), a database gets one row per event (a series at its first date), and VTODOs are not
 * imported.
 */
import { BackendError } from '../../errors';
import type { CellValue, Id, Property } from '../../types';
import type { MockHandlers } from '../ctx';
import type { DbApi } from './db';
import { ICS_COLORS, icsCalendars, icsEvents } from './calendar';
import { reminders } from './reminder';
import { expand, parseIcs, writeIcs, type IcsEvent } from '@/features/calendar/engine/ics';
import { eventProps } from '@/features/calendar/engine/props';
import { readSkipped } from '@/features/calendar/series';
import { vaultSettings } from '../lib/settings';

const MAX_BYTES = 5 * 1024 * 1024;

export const handlers: MockHandlers = {
  ics_calendar_list: (_req, ctx) =>
    icsCalendars(ctx)
      .all()
      .sort((a, b) => a.importedAt - b.importedAt)
      .map((c) => ({ id: c.id, name: c.name, color: c.color, events: new Set(icsEvents(ctx).filter((e) => e.calendarId === c.id).map((e) => e.uid ?? e.id)).size, importedAt: c.importedAt })),
  ics_calendar_rename: (req, ctx) => {
    const name = (req.name ?? '').trim();
    if (!name) throw new BackendError('INVALID', 'Give the calendar a name', { field: 'name' });
    if (name.length > 1024) throw new BackendError('INVALID', 'That name is too long', { field: 'name' });
    if (!icsCalendars(ctx).get(req.id)) throw new BackendError('NOT_FOUND', 'calendar not found');
    icsCalendars(ctx).update(req.id, (c) => {
      c.name = name;
    });
  },
  ics_calendar_remove: (req, ctx) => {
    if (!icsCalendars(ctx).delete(req.id)) throw new BackendError('NOT_FOUND', 'calendar not found');
    const gone = new Set<string>();
    for (const e of icsEvents(ctx).filter((x) => x.calendarId === req.id)) {
      icsEvents(ctx).delete(e.id);
      gone.add(e.id);
    }
    // Reminders on its events go with it (as in Rust).
    for (const r of reminders(ctx).filter((x) => x.targetKind === 'event' && gone.has(x.targetId))) reminders(ctx).delete(r.id);
  },

  ics_export: (req, ctx) => {
    // The .ics file is not encrypted: an encrypted workspace needs the password first, as Rust's export commands do
    // (r3-x-icsreauth). Checked before the save grant is written.
    ctx.vault.requireReauth();
    const db = ctx.services.get<DbApi>('db.api');
    const events: IcsEvent[] = [];
    let name = 'Ultranote';
    if ('databaseId' in req.source) {
      if (!db) throw new BackendError('INTERNAL', 'Databases are not available');
      const schema = db.schema(ctx, req.source.databaseId);
      name = schema.database.title || 'Ultranote';
      const dateProp = schema.properties.find((p) => p.id === (req.source as { dateProp: Id }).dateProp);
      if (!dateProp || dateProp.type !== 'date') throw new BackendError('INVALID', 'Pick a date property to export', { field: 'dateProp' });
      const title = schema.properties.find((p) => p.id === schema.database.primaryPropId) as Property;
      const props = eventProps(schema.properties);
      const plain = (r: (typeof rows)[number], p: Property | undefined) => {
        const c = p ? r.values[p.id] : undefined;
        const t = c && c.t === 'text' ? c.v.map((x) => x.text).join('') : '';
        return t.trim() ? t : undefined;
      };
      const rows = db.rows(ctx, req.source.databaseId);
      for (const r of rows) {
        const v = r.values[dateProp.id];
        if (!v || v.t !== 'date' || !v.v) continue;
        const t = r.values[title.id];
        // Timed values without an end last an hour (as in Rust).
        const end = v.v.end ?? (v.v.time ? new Date(Date.parse(v.v.start) + 3_600_000).toISOString() : v.v.start);
        const rec = props.repeat ? r.values[props.repeat.id] : undefined;
        const rrule = rec && rec.t === 'recurrence' ? rec.v?.rrule : undefined;
        const series = rrule ? { rrule, tz: v.v.tz ?? vaultSettings(ctx).timezone, skipped: readSkipped(plain(r, props.skipped) ?? '') } : {};
        events.push({ ...series, uid: `${r.id}@emp.local`, kind: 'event', title: t && t.t === 'text' ? t.v.map((x) => x.text).join('') || 'Untitled' : 'Untitled', start: v.v.start, end, allDay: !v.v.time, location: plain(r, props.location), description: plain(r, props.notes) });
      }
    } else {
      for (const id of req.source.pageIds) {
        const p = ctx.pages.require(id);
        const day = new Date(p.createdAt).toISOString().slice(0, 10);
        events.push({ uid: `${p.id}@emp.local`, kind: 'event', title: p.title || 'Untitled', start: day, end: day, allDay: true });
      }
    }
    ctx.grants.write(req.grantId, writeIcs(events, name, new Date(ctx.clock.now())), 'text/calendar');
    return { events: events.length };
  },

  import_ics: async (req, ctx) => {
    const file = ctx.grants.read(req.grantId);
    if (file.size > MAX_BYTES) throw new BackendError('TOO_LARGE', 'Calendar files up to 5 MB can be imported');
    ctx.progress(1, 3, 'Reading the calendar file');
    const text = await file.text();
    let parsed;
    try {
      parsed = parseIcs(text);
    } catch (e) {
      throw new BackendError('INVALID', e instanceof Error ? e.message : 'This isn’t an iCalendar file');
    }
    ctx.checkCancelled();
    ctx.progress(2, 3, `Adding ${parsed.events.length} items`);
    const now = new Date(ctx.clock.now());
    const from = new Date(now.getTime() - 90 * 86_400_000).toISOString().slice(0, 10);
    const to = new Date(now.getTime() + 365 * 86_400_000).toISOString().slice(0, 10);
    const calName = (parsed.calendarName || file.name.replace(/\.ics$/i, '')).trim() || 'Calendar';
    const importId = ctx.id();
    let n = 0;
    const db = ctx.services.get<DbApi>('db.api');
    if (req.target === 'calendar') {
      if (icsCalendars(ctx).all().length >= 64) throw new BackendError('INVALID', 'At most 64 calendar files can be imported', { field: 'target' });
      const calId = ctx.id();
      icsCalendars(ctx).insert({ id: calId, name: calName.slice(0, 1024), color: ICS_COLORS[icsCalendars(ctx).all().length % ICS_COLORS.length], importedAt: ctx.clock.now() });
      for (const ev of parsed.events.filter((e) => e.kind === 'event')) {
        for (const occ of expand(ev, from, to)) {
          icsEvents(ctx).insert({ id: ctx.id(), uid: ev.uid, calendarId: calId, title: occ.title, start: occ.start, end: occ.end, allDay: occ.allDay, location: occ.location, description: occ.description, recurring: !!ev.rrule, importId });
        }
        n += 1;
      }
    } else {
      if (!db) throw new BackendError('INTERNAL', 'Databases are not available');
      const target = req.target.databaseId;
      const schema = db.schema(ctx, target);
      const date = schema.properties.find((p) => p.type === 'date');
      if (!date) throw new BackendError('INVALID', 'That database has no date property');
      const props = eventProps(schema.properties);
      for (const ev of parsed.events.filter((e) => e.kind === 'event')) {
        const values: Record<Id, CellValue> = {
          [schema.database.primaryPropId]: { t: 'text', v: [{ text: ev.title }] },
          [date.id]: { t: 'date', v: { start: ev.start, end: ev.end !== ev.start ? ev.end : undefined, time: !ev.allDay } },
        };
        if (props.location && ev.location) values[props.location.id] = { t: 'text', v: [{ text: ev.location }] };
        if (props.notes && ev.description) values[props.notes.id] = { t: 'text', v: [{ text: ev.description }] };
        db.createRow(ctx, target, { values, silent: true });
        n += 1;
      }
      db.emitChanged(ctx, target);
    }
    ctx.progress(3, 3, 'Done');
    return { events: n };
  },
};
