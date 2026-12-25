/**
 * calendar_events (§11.3, §17.1 "Storage"), the same merge as Rust `calendar_events`: the Google event cache,
 * imported ICS calendars and dated database rows — tasks by role (`task.scheduled` blocks, else `task.due`; done tasks
 * are left out), tax deadlines (`deadline.date`), and every row of a person's own database with a calendar view (the
 * Calendar's "Events" database among them) with its Location / Notes. App databases show only through those roles.
 * `include` adds what only the Calendar shows: finished tasks, the later days of repeating ones, and Money's bills.
 * All-day events end on the last day they cover (inclusive). Events are also search candidates (1.0, `kind: 'event'`).
 */
import { BackendError } from '../../errors';
import type { CalendarEvent, CalendarInclude, DateValue, Id, Property, RowDTO } from '../../types';
import type { MockCtx, MockHandlers, SearchCandidate } from '../ctx';
import { vaultSettings } from '../lib/settings';
import type { DbApi, DbRecord, ViewRecord } from './db';
import { eventProps } from '@/features/calendar/engine/props';
import { readSkipped, splitUntil } from '@/features/calendar/series';
import { occurrences } from '@/features/finance/MoneyHQ/recurrence';
import { nextOccurrence } from '@/features/lifeapps/engine/recurrence';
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

/** Midnight at the start of `day` in a time zone, as an instant. */
function dayStart(day: string, timeZone: string): number {
  const utc = Date.parse(`${day}T00:00:00Z`);
  let parts: Intl.DateTimeFormat;
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  } catch {
    return utc;
  }
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(parts.formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t;
  };
  // Twice, for a day on which the clocks change.
  return utc - offsetAt(utc - offsetAt(utc));
}

/** The days asked for, in the time zone of Settings (as Rust): their dates, and the instants they start and end at. */
interface Range {
  first: string;
  last: string;
  from: number;
  /** Not included. */
  to: number;
}
function rangeOf(ctx: MockCtx, from: string, to: string): Range {
  const zone = vaultSettings(ctx).timezone;
  const day = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const whole = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  const a = whole(from) ? dayStart(from, zone) : Date.parse(from);
  const b = whole(to) ? dayStart(next(to), zone) : Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) throw new BackendError('INVALID', 'Choose a valid date range');
  return { first: whole(from) ? from : day(a), last: whole(to) ? to : day(b), from: a, to: b };
}

/** All-day events by their dates; timed ones by the time they take (a moment counts where it is). */
function overlaps(r: Range, start: string, end: string, allDay: boolean): boolean {
  if (allDay || start.length <= 10) return start.slice(0, 10) <= r.last && (end || start).slice(0, 10) >= r.first;
  const s = Date.parse(start);
  const e = Math.max(s, end ? Date.parse(end) : s);
  return s < r.to && (e > r.from || (e === s && s >= r.from));
}

type Kind = 'scheduled' | 'due' | 'deadline' | 'event';
const ROLE_SOURCES: { role: string; kind: Kind; color: string }[] = [
  { role: 'task.scheduled', kind: 'scheduled', color: 'blue' },
  { role: 'task.due', kind: 'due', color: 'blue' },
  { role: 'deadline.date', kind: 'deadline', color: 'yellow' },
];
function text(r: RowDTO, p: Property | undefined): string {
  const v = p ? r.values[p.id] : undefined;
  return v && v.t === 'text' ? v.v.map((x) => x.text).join('') : '';
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (s: string) => {
  if (s.length <= 10) return s;
  const d = new Date(s);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** `v` as many days later, at the same time of day. */
function daysLater(v: DateValue, days: number): { start: string; end: string } {
  const at = (s: string) => {
    if (!v.time) return plusDays(s.slice(0, 10), days);
    const d = new Date(s);
    d.setDate(d.getDate() + days);
    return d.toISOString();
  };
  return { start: at(v.start), end: at(v.end ?? v.start) };
}

/** The later days of a task that repeats (Rust `task_repeats`): what completing the one before each will make. */
function taskRepeats(rule: string, base: string, shown: DateValue, range: Range): { day: string; start: string; end: string }[] {
  const out: { day: string; start: string; end: string }[] = [];
  let day = nextOccurrence(rule, base);
  for (let i = 0; day && i < 5_000 && day <= plusDays(range.last, 31); i++) {
    const moved = daysLater(shown, Math.round((Date.parse(day) - Date.parse(base)) / 86_400_000));
    if (overlaps(range, moved.start, moved.end, !shown.time)) out.push({ day, ...moved });
    day = nextOccurrence(rule, day);
  }
  return out;
}

/** The days of a repeating event of your own (Rust `series_days`): its first day, then the days of its rule. */
export function seriesDays(rrule: string, base: string, from: string, to: string): string[] {
  const { rule, until } = splitUntil(rrule);
  const last = until && until < to ? until : to;
  const out: string[] = [];
  let day: string | null = base;
  for (let i = 0; day && day <= last && i < 20_000; i++) {
    if (day >= from) out.push(day);
    day = nextOccurrence(rule, day);
  }
  return out;
}

/** Money's bills (Rust `bill_events`): every due day; income and transfers are a calendar of their own. */
function billEvents(rows: RowDTO[], dbId: Id, title: Property | undefined, role: (r: string) => Property | undefined, range: Range): CalendarEvent[] {
  const [schedule, amount, kind] = ['rec.schedule', 'rec.amount', 'rec.kind'].map(role);
  const kinds = (kind?.config.options as { id: Id; name: string }[] | undefined) ?? [];
  return rows.flatMap((r) => {
    const s = schedule ? r.values[schedule.id] : undefined;
    if (!s || s.t !== 'recurrence' || !s.v) return [];
    const k = kind ? r.values[kind.id] : undefined;
    const id = k && (k.t === 'select' || k.t === 'status') ? k.v : null;
    const name = (kinds.find((o) => o.id === id)?.name ?? '').toLowerCase();
    const a = amount ? r.values[amount.id] : undefined;
    const until = /UNTIL=(\d{4})(\d{2})(\d{2})/i.exec(s.v.rrule);
    const last = until ? `${until[1]}-${until[2]}-${until[3]}` : range.last;
    return occurrences(s.v.rrule, s.v.dtstart.slice(0, 10), range.first, last < range.last ? last : range.last).map(
      (day): CalendarEvent => ({
        id: `${r.id}@${day}`,
        source: 'db',
        calendarId: ['income', 'transfer', 'savings'].includes(name) ? `${dbId}#income` : dbId,
        title: text(r, title) || 'Untitled',
        start: day,
        end: day,
        allDay: true,
        color: 'purple',
        recurring: true,
        ...(a && a.t === 'money' && a.v ? { amount: { amount: a.v.replace(/^-/, ''), currency: a.cur } } : {}),
        link: { t: 'row', id: r.id },
      }),
    );
  });
}

function dbEvents(ctx: MockCtx, range: Range, include: readonly CalendarInclude[] = []): CalendarEvent[] {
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
      if (rec.appInstanceId) {
        if (include.includes('bills') && role('rec.schedule')) out.push(...billEvents(db.rows(ctx, rec.id), rec.id, byId.get(rec.primaryPropId), role, range));
        continue;
      }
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
    const rule = include.includes('repeats') ? role('task.recurrence') : undefined;
    const due = sources.find((s) => s.kind === 'due');
    for (const r of db.rows(ctx, rec.id)) {
      const sv = status ? r.values[status.id] : undefined;
      const flag = doneFlag ? r.values[doneFlag.id] : undefined;
      const done = !!(sv && (sv.t === 'status' || sv.t === 'select') && sv.v && doneIds.includes(sv.v)) || !!(flag && flag.t === 'check' && flag.v);
      if (done && !include.includes('done')) continue;
      const rv = rule ? r.values[rule.id] : undefined;
      if (rv && rv.t === 'recurrence' && rv.v && rv.v.mode !== 'completion' && !done) {
        const date = (p: Property | undefined) => {
          const v = p ? r.values[p.id] : undefined;
          return v && v.t === 'date' ? v.v : null;
        };
        const shown = date(sched?.prop) ?? date(due?.prop);
        if (shown)
          for (const n of taskRepeats(rv.v.rrule, localDay((date(due?.prop) ?? shown).start), shown, range))
            out.push({ id: `${r.id}@${n.day}`, source: 'db', calendarId: rec.id, title: text(r, title) || 'Untitled', start: n.start, end: n.end, allDay: !shown.time, color: 'blue', recurring: true, link: { t: 'row', id: r.id } });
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
        const series = s.kind === 'event' && props.repeat ? r.values[props.repeat.id] : undefined;
        if (series && series.t === 'recurrence' && series.v) {
          const { rrule } = series.v;
          const base = localDay(dv.start);
          const skipped = new Set(readSkipped(text(r, props.skipped)));
          const length = Math.round((Date.parse(localDay(end)) - Date.parse(base)) / 86_400_000);
          const [loc, notes] = [text(r, props.location), text(r, props.notes)];
          for (const day of seriesDays(rrule, base, plusDays(range.first, -length - 1), plusDays(range.last, 1))) {
            const at = daysLater(dv, Math.round((Date.parse(day) - Date.parse(base)) / 86_400_000));
            if (skipped.has(day) || !overlaps(range, at.start, at.end, !dv.time)) continue;
            out.push({
              id: day === base ? r.id : `${r.id}@${day}`,
              source: 'db',
              calendarId: rec.id,
              title: text(r, title) || 'Untitled',
              ...at,
              allDay: !dv.time,
              ...(dv.tz ? { tz: dv.tz } : {}),
              ...(loc.trim() ? { location: loc } : {}),
              ...(notes.trim() ? { description: notes } : {}),
              color: s.color,
              recurring: true,
              series: { rrule, start: dv.start },
              link: { t: 'row', id: r.id },
            });
          }
          continue;
        }
        if (!overlaps(range, dv.start, end, !dv.time)) continue;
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
        if (done) ev.done = true;
        out.push(ev);
      }
    }
  }
  return out;
}

function googleEvents(ctx: MockCtx, range: Range): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const calColor = new Map(G.calendars(ctx).all().map((c) => [`${c.accountId}|${c.calId}`, c] as const));
  const selected = new Map(G.sync(ctx).all().map((s) => [s.id, new Set(s.calendarIds)] as const));
  for (const e of G.events(ctx).values()) {
    if (!selected.get(e.accountId)?.has(e.calId)) continue;
    if (!overlaps(range, e.start, e.end, e.allDay)) continue;
    const cal = calColor.get(`${e.accountId}|${e.calId}`);
    out.push({ id: e.id, source: 'google', calendarId: e.calId, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description, color: cal?.color ?? 'blue', recurring: e.recurring });
  }
  return out;
}

function icsEventsBetween(ctx: MockCtx, range: Range): CalendarEvent[] {
  const color = new Map(icsCalendars(ctx).all().map((c) => [c.id, c.color] as const));
  const out: CalendarEvent[] = [];
  for (const e of icsEvents(ctx).values()) {
    if (!overlaps(range, e.start, e.end, e.allDay)) continue;
    out.push({ id: e.id, source: 'ics', calendarId: e.calendarId, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, description: e.description, color: color.get(e.calendarId) ?? 'orange', recurring: e.recurring });
  }
  return out;
}

export function eventsBetween(ctx: MockCtx, fromIso: string, toIso: string, sources?: ('google' | 'ics' | 'db')[], include?: CalendarInclude[]): CalendarEvent[] {
  const range = rangeOf(ctx, fromIso, toIso);
  if (range.to - range.from > 401 * 86_400_000) throw new BackendError('TOO_LARGE', 'Ask for at most about a year of events at a time');
  const want = new Set(sources?.length ? sources : ['google', 'ics', 'db']);
  const out: CalendarEvent[] = [];
  if (want.has('google')) out.push(...googleEvents(ctx, range));
  if (want.has('ics')) out.push(...icsEventsBetween(ctx, range));
  if (want.has('db')) out.push(...dbEvents(ctx, range, include));
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/** When an event starts (an all-day one at midnight here). */
const startMs = (s: string) => Date.parse(s.length <= 10 ? `${s}T00:00:00` : s);

/** Search candidates for imported and Google events (Rust `ics::search_docs` / `google::search_docs`). */
function eventCandidates(ctx: MockCtx): SearchCandidate[] {
  const now = ctx.clock.now();
  const names = new Map(icsCalendars(ctx).all().map((c) => [c.id, c.name] as const));
  const gNames = new Map(G.calendars(ctx).all().map((c) => [c.calId, c.summary] as const));
  const all = [
    ...icsEvents(ctx).all().map((e) => ({ ...e, cal: names.get(e.calendarId) ?? 'Calendar', series: `${e.calendarId}|${e.uid ?? e.id}` })),
    ...googleEvents(ctx, { first: '0000', last: '9999', from: now - 400 * 86_400_000, to: now + 400 * 86_400_000 }).map((e) => ({ ...e, cal: gNames.get(e.calendarId) ?? 'Google Calendar', series: e.recurring ? `${e.calendarId}|${e.title}` : e.id })),
  ];
  // One candidate per series: its next instance, else its latest.
  const best = new Map<string, (typeof all)[number]>();
  for (const e of all) {
    const cur = best.get(e.series);
    const at = startMs(e.start);
    const c = cur ? startMs(cur.start) : NaN;
    if (!cur || (at >= now && (c < now || at < c)) || (at < now && c < now && at > c)) best.set(e.series, e);
  }
  return [...best.values()].map((e) => ({
    id: `ev:${e.calendarId}|${e.id}`,
    kind: 'event' as const,
    title: e.title,
    path: [e.cal],
    updatedAt: Math.min(now, startMs(e.start)),
    start: e.start,
    text: [e.location, e.description].filter(Boolean).join('\n') || undefined,
  }));
}

export function setup(ctx: MockCtx): void {
  ctx.search.register('calendar.events', () => eventCandidates(ctx));
}

export const handlers: MockHandlers = {
  calendar_events: (req, ctx) => eventsBetween(ctx, req.from, req.to, req.sources, req.include),
};
