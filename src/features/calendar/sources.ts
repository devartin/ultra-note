/**
 * The list of calendars, in an order that never jumps: your Events, Google, imported files, Tasks, Deadlines, Bills, then the
 * databases of your own that have a calendar. A calendar is listed whether or not it has something in the range you are
 * looking at, so it can always be found and switched on or off.
 */
import { useEffect, useMemo, useState } from "react";
import { api } from "@/backend";
import type { CalendarEvent, DbSchema, GoogleCalendarInfo, Id, LocalCalendar, PageMeta } from "@/backend/types";
import { eventDate, roleProp } from "./engine/props";
import { databaseOf, incomeOf, kindOf, tintOf, type Tints } from "./prefs";

export interface CalendarSource {
  key: string;
  label: string;
  color: string;
  group: "calendars" | "databases";
  /** An imported file: it can be renamed and removed. */
  local?: LocalCalendar;
}

export interface DatedDatabase {
  id: Id;
  kind: "task" | "deadline" | "bill" | "database";
}

/** What a database is on the Calendar, or null when it does not show there (as both backends decide it). */
export function datedKind(schema: DbSchema): DatedDatabase["kind"] | null {
  const dated = (role: string) => roleProp(schema, role)?.type === "date";
  if (dated("task.scheduled") || dated("task.due")) return "task";
  if (dated("deadline.date")) return "deadline";
  if (schema.database.appInstanceId && roleProp(schema, "rec.schedule")?.type === "recurrence") return "bill";
  if (schema.database.appInstanceId) return null;
  return schema.views.some((v) => v.calendar) && eventDate(schema) ? "database" : null;
}

/** At most this many databases are looked at for the list (the ones with events in view are always there). */
const MAX_LOOK = 200;

/** What each database was the last time it was looked at, so coming back lists (and colours) them at once. */
const seenKinds = new Map<Id, DatedDatabase["kind"] | null>();
const kindsOf = (ids: string[]) => ids.flatMap((id): DatedDatabase[] => (seenKinds.get(id) ? [{ id, kind: seenKinds.get(id)! }] : []));

/** The databases of this workspace that can place rows on the Calendar; looked up once its events are on screen. */
export function useDatedDatabases(byId: ReadonlyMap<Id, PageMeta>, wanted: boolean): DatedDatabase[] {
  const key = useMemo(() => [...byId.values()].filter((p) => p.kind === "database" && !p.deletedAt).map((p) => p.id).sort().slice(0, MAX_LOOK).join(" "), [byId]);
  const ids = useMemo(() => (key ? key.split(" ") : []), [key]);
  const [looked, setLooked] = useState(0);
  useEffect(() => {
    if (!wanted || !ids.length) return;
    let live = true;
    const look = (id: Id) =>
      api.db
        .getSchema({ id })
        .then((s) => void seenKinds.set(id, datedKind(s)))
        .catch(() => undefined);
    void Promise.all(ids.map(look)).then(() => live && setLooked((n) => n + 1));
    return () => {
      live = false;
    };
  }, [ids, wanted]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => kindsOf(ids), [ids, looked]);
}

export interface SourceInput {
  google: GoogleCalendarInfo[];
  locals: LocalCalendar[];
  events: CalendarEvent[];
  databases: DatedDatabase[];
  eventsDb?: Id;
  tints: Tints;
  /** A database's title. */
  titleOf: (id: Id) => string | undefined;
}

export function listSources({ google, locals, events, databases, eventsDb, tints, titleOf }: SourceInput): CalendarSource[] {
  const seen = new Set<string>();
  const out: CalendarSource[] = [];
  const add = (source: CalendarEvent["source"], id: string, label: string, color: string, more: Partial<CalendarSource> = {}) => {
    const key = `${source}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, label, color: tintOf({ source, calendarId: id, color }, tints, eventsDb), group: "calendars", ...more });
  };
  if (eventsDb) add("db", eventsDb, titleOf(eventsDb) || "Events", "gray");
  for (const c of google.filter((x) => x.selected)) add("google", c.id, c.summary, c.color);
  // Events kept from an account that is no longer connected still have a row of their own.
  for (const e of events) if (e.source === "google") add("google", e.calendarId, "Google Calendar", e.color);
  for (const c of locals) add("ics", c.id, c.name, c.color, { local: c });
  const known = new Map(databases.map((d) => [d.id, d.kind] as const));
  for (const e of events) {
    const id = databaseOf(e.calendarId);
    if (e.source !== "db" || known.has(id)) continue;
    const kind = kindOf(e, eventsDb);
    if (kind === "task" || kind === "deadline" || kind === "bill" || kind === "database") known.set(id, kind);
  }
  const of = (kind: DatedDatabase["kind"]) =>
    [...known]
      .filter(([, k]) => k === kind)
      .map(([id]) => ({ id, title: titleOf(id) || (kind === "task" ? "Tasks" : kind === "deadline" ? "Deadlines" : "Untitled") }))
      .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  for (const d of of("task")) add("db", d.id, d.title, "blue");
  for (const d of of("deadline")) add("db", d.id, d.title, "yellow");
  for (const d of of("bill")) {
    add("db", d.id, "Bills", "purple");
    add("db", incomeOf(d.id), "Income and transfers", "purple");
  }
  for (const d of of("database")) add("db", d.id, d.title, "gray", { group: "databases" });
  return out;
}

/**
 * Events of the open workspace: database rows of another one never show (the backend reads them all). `loaded`: its
 * pages are known (a new workspace has none, which is not the same).
 */
export function inWorkspace(events: CalendarEvent[], byId: ReadonlyMap<Id, unknown>, loaded: boolean): CalendarEvent[] {
  if (!loaded) return events;
  return events.filter((e) => e.source !== "db" || byId.has(databaseOf(e.calendarId)));
}
