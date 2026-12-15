/**
 * calendar_events (§11.3, §17.1 "Storage"), the same merge as Rust `calendar_events`: the Google event cache,
 * imported ICS calendars and dated database rows — tasks by role (`task.scheduled` blocks, else `task.due`; done tasks
 * are left out), tax deadlines (`deadline.date`), and every row of a person's own database with a calendar view (the
 * Calendar's "Events" database among them) with its Location / Notes. App databases show only through those roles.
 * All-day events end on the last day they cover (inclusive). Events are also search candidates (1.0, `kind: 'event'`).
 */
import { BackendError } from '../../errors';
import type { CalendarEvent, Id, Property, RowDTO } from '../../types';
import type { MockCtx, MockHandlers, SearchCandidate } from '../ctx';
import type { DbApi, DbRecord, ViewRecord } from './db';
import { G } from '@/features/integrations/mock/googleStore';

export interface IcsEventRecord {
  id: Id;
  calendarId: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  recurring: boolean;
  importId?: Id;
  /** The VEVENT UID (one series = one UID). */
  uid?: string;
}
export const icsEvents = (ctx: MockCtx) => ctx.db.table<IcsEventRecord>('ics_events');

/** An imported calendar (Rust: the `cal.ics` kv index). */
export interface IcsCalendarRecord {
  id: Id;
  name: string;
  color: string;
  importedAt: number;
}
export const icsCalendars = (ctx: MockCtx) => ctx.db.table<IcsCalendarRecord>('ics_calendars');

export const ICS_COLORS = ['blue', 'green', 'purple', 'orange', 'pink', 'yellow', 'red', 'brown', 'gray'];

const toMs = (s: string, endOfDay = false) => {
  if (s.length <= 10) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0).getTime();
  }
  return Date.parse(s);
};
const overlaps = (start: string, end: string, from: number, to: number) => toMs(start) <= to && toMs(end || start, true) >= from;

type Kind = 'scheduled' | 'due' | 'deadline' | 'event';
const ROLE_SOURCES: { role: string; kind: Kind; color: string }[] = [
  { role: 'task.scheduled', kind: 'scheduled', color: 'blue' },
  { role: 'task.due', kind: 'due', color: 'blue' },
  { role: 'deadline.date', kind: 'deadline', color: 'yellow' },
];
const LOCATION_NAMES = ['location', 'where', 'place'];
const NOTES_NAMES = ['notes', 'description', 'details'];

function text(r: RowDTO, p: Property | undefined): string {
  const v = p ? r.values[p.id] : undefined;
  return v && v.t === 'text' ? v.v.map((x) => x.text).join('') : '';
}

/** The Location / Notes text properties of an events database (by name, like Rust `EventProps::of`). */
export function eventProps(properties: Property[]): { location?: Property; notes?: Property } {
  const named = (names: string[]) => properties.find((p) => p.type === 'text' && names.includes(p.name.toLowerCase()));
  return { location: named(LOCATION_NAMES), notes: named(NOTES_NAMES) };
}

function dbEvents(ctx: MockCtx, from: number, to: number): CalendarEvent[] {
  const db = ctx.services.get<DbApi>('db.api');
  if (!db) return [];
  const out: CalendarEvent[] = [];
  for (const rec of ctx.db.table<DbRecord>('db_databases').all()) {
    const page = ctx.pages.get(rec.id);
    if (!page || page.deletedAt) continue;
    let schema;
    try {
      schema = db.schema(ctx, rec.id);
    } catch {
      continue;
    }
    const byId = new Map(schema.properties.map((p) => [p.id, p] as const));
    const role = (r: string) => (rec.roles[r] ? byId.get(rec.roles[r]) : undefined) ?? schema.properties.find((p) => p.role === r);
    const sources: { prop: Property; color: string; kind: Kind }[] = [];
    for (const s of ROLE_SOURCES) {
      const p = role(s.role);
      if (p && p.type === 'date') sources.push({ prop: p, color: s.color, kind: s.kind });
    }
    if (!sources.length) {
      if (rec.appInstanceId) continue;
      const view = ctx.db.table<ViewRecord>('db_views').filter((v) => v.databaseId === rec.id && !!v.calendar)[0];
      const p = view?.calendar ? byId.get(view.calendar.dateProp) : undefined;
      if (!p || p.type !== 'date') continue;
      sources.push({ prop: p, color: 'gray', kind: 'event' });
    }
    const title = byId.get(rec.primaryPropId);
    const status = role('task.status');
    const doneFlag = role('task.done');
    const doneIds = status ? ((status.config.options as { id: Id; group?: string }[]) ?? []).filter((o) => o.group === 'complete').map((o) => o.id) : [];
    const sched = sources.find((s) => s.kind === 'scheduled');
    const props = eventProps(schema.properties);
    for (const r of db.rows(ctx, rec.id)) {
      if (status) {
        const sv = r.values[status.id];
        if (sv && (sv.t === 'status' || sv.t === 'select') && sv.v && doneIds.includes(sv.v)) continue;
      }
      if (doneFlag) {
        const dv = r.values[doneFlag.id];
        if (dv && dv.t === 'check' && dv.v) continue;
      }
      for (const s of sources) {
        const v = r.values[s.prop.id];
        if (!v || v.t !== 'date' || !v.v) continue;
        // A task with a scheduled block doesn't also show its due date.
        if (s.kind === 'due' && sched) {
          const sv = r.values[sched.prop.id];
          if (sv && sv.t === 'date' && sv.v) continue;
        }
        const dv = v.v;
        const end = dv.end ?? dv.start;
        if (!overlaps(dv.start, end, from, to)) continue;
        const ev: CalendarEvent = {
          id: r.id,
          source: 'db',
          calendarId: rec.id,
          title: text(r, title) || 'Untitled',
          start: dv.start,
          end,
          allDay: !dv.time,
          color: s.color,
          recurring: false,
          link: { t: 'row', id: r.id },
        };
        if (dv.tz) ev.tz = dv.tz;
        if (s.kind === 'event') {
          const loc = text(r, props.location);
          const notes = text(r, props.notes);
          if (loc.trim()) ev.location = loc;
          if (notes.trim()) ev.description = notes;
        }
        if (s.kind === 'due') ev.description = 'Due';
        out.push(ev);
      }
    }
  }
  return out;
}

function googleEvents(ctx: MockCtx, from: number, to: number): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const calColor = new Map(G.calendars(ctx).all().map((c) => [`${c.accountId}|${c.calId}`, c] as const));
  const selected = new Map(G.sync(ctx).all().map((s) => [s.id, new Set(s.calendarIds)] as const));
  for (const e of G.events(ctx).values()) {
    if (!selected.get(e.accountId)?.has(e.calId)) continue;
    if (!overlaps(e.start, e.end, from, to)) continue;
    const cal = calColor.get(`${e.accountId}|${e.calId}`);
    out.push({ id: e.id, source: 'google', calendarId: e.calId, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description, color: cal?.color ?? 'blue', recurring: e.recurring });
  }
  return out;
}

function icsEventsBetween(ctx: MockCtx, from: number, to: number): CalendarEvent[] {
  const color = new Map(icsCalendars(ctx).all().map((c) => [c.id, c.color] as const));
  const out: CalendarEvent[] = [];
  for (const e of icsEvents(ctx).values()) {
    if (!overlaps(e.start, e.end, from, to)) continue;
    out.push({ id: e.id, source: 'ics', calendarId: e.calendarId, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description, color: color.get(e.calendarId) ?? 'orange', recurring: e.recurring });
  }
  return out;
}

export function eventsBetween(ctx: MockCtx, fromIso: string, toIso: string, sources?: ('google' | 'ics' | 'db')[]): CalendarEvent[] {
  const from = toMs(fromIso);
  const to = toMs(toIso, true);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) throw new BackendError('INVALID', 'Choose a valid date range');
  if (to - from > 400 * 86_400_000) throw new BackendError('TOO_LARGE', 'Ask for at most about a year of events at a time');
  const want = new Set(sources?.length ? sources : ['google', 'ics', 'db']);
  const out: CalendarEvent[] = [];
  if (want.has('google')) out.push(...googleEvents(ctx, from, to));
  if (want.has('ics')) out.push(...icsEventsBetween(ctx, from, to));
  if (want.has('db')) out.push(...dbEvents(ctx, from, to));
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/** Search candidates for imported and Google events (Rust `ics::search_docs` / `google::search_docs`). */
function eventCandidates(ctx: MockCtx): SearchCandidate[] {
  const now = ctx.clock.now();
  const names = new Map(icsCalendars(ctx).all().map((c) => [c.id, c.name] as const));
  const gNames = new Map(G.calendars(ctx).all().map((c) => [c.calId, c.summary] as const));
  const all = [
    ...icsEvents(ctx).all().map((e) => ({ ...e, cal: names.get(e.calendarId) ?? 'Calendar', series: `${e.calendarId}|${e.uid ?? e.id}` })),
    ...googleEvents(ctx, now - 400 * 86_400_000, now + 400 * 86_400_000).map((e) => ({ ...e, cal: gNames.get(e.calendarId) ?? 'Google Calendar', series: e.id })),
  ];
  // One candidate per series: its next instance, else its latest.
  const best = new Map<string, (typeof all)[number]>();
  for (const e of all) {
    const cur = best.get(e.series);
    const at = toMs(e.start);
    const c = cur ? toMs(cur.start) : NaN;
    if (!cur || (at >= now && (c < now || at < c)) || (at < now && c < now && at > c)) best.set(e.series, e);
  }
  return [...best.values()].map((e) => ({
    id: `ev:${e.calendarId}|${e.id}`,
    kind: 'event' as const,
    title: e.title,
    path: [e.cal],
    updatedAt: Math.min(now, toMs(e.start)),
    start: e.start,
    text: [e.location, e.description].filter(Boolean).join('\n') || undefined,
  }));
}

export function setup(ctx: MockCtx): void {
  ctx.search.register('calendar.events', () => eventCandidates(ctx));
}

export const handlers: MockHandlers = {
  calendar_events: (req, ctx) => eventsBetween(ctx, req.from, req.to, req.sources),
};
