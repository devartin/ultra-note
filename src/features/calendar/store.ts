/**
 * Reading and writing your own events and tasks from the Calendar. Every write names the exact column it changes:
 * the place of an event never touches its date, and a task moves by the date the Calendar shows it on.
 */
import type { api as Api } from "@/backend";
import type { CalendarEvent, CellValue, DateValue, DbSchema, Id, Property } from "@/backend/types";
import { write } from "@/features/lifeapps/cells";
import { eventDate, eventProps, roleProp, SKIPPED } from "./engine/props";
import { firstDay, readSkipped, ruleOf, splitUntil, withUntil, writeSkipped, type Scope } from "./series";
import { dateValue, daysBetween, draftChanges, draftValue, shiftDay, spanOf, type Draft } from "./when";

type Backend = Pick<typeof Api, "db"> & Partial<Pick<typeof Api, "reminder">>;
const date = (v: DateValue): CellValue => ({ t: "date", v });

/** The Events database of a workspace: `current` when it is still there, else a new one with a calendar view. */
export async function ensureEventsDb(api: Backend, workspaceId: Id, current?: Id): Promise<Id> {
  if (current) {
    const found = await api.db.getSchema({ id: current }).catch(() => null);
    if (found) return current;
  }
  const { page } = await api.db.create({
    workspaceId,
    parentId: null,
    title: "Events",
    inline: false,
    properties: [
      { name: "Name", type: "title" },
      { name: "When", type: "date" },
      { name: "Location", type: "text" },
      { name: "Notes", type: "text" },
    ],
  });
  // Without the view the database would not show on the Calendar at all: its failure is the event's failure.
  await api.db.viewCreate({ databaseId: page.id, name: "Calendar", layout: "calendar" });
  return page.id;
}

/** The column for a typed value, added when the database has none: a place or a note is never dropped silently. */
async function column(api: Backend, schema: DbSchema, found: Property | undefined, name: string, type: "text" | "date" | "recurrence"): Promise<Property> {
  return found ?? api.db.propertyCreate({ databaseId: schema.database.id, name, type });
}

const repeats = (rrule: string, first: string): CellValue => ({ t: "recurrence", v: { rrule, dtstart: first, mode: "schedule" } });
/** The form on another day, as long as before. */
const onto = (d: Draft, day: string): Draft => ({ ...d, day, endDay: shiftDay(d.endDay, daysBetween(d.day, day)) });
/** When a new event or task starts once it is saved ("weekdays" never starts on a Saturday), as it is stored. */
export const savedStart = (d: Draft): string => draftValue(onto(d, firstDay(d.repeat, d.day))).start;
const textOf = (v: CellValue | null | undefined): string => (v?.t === "text" ? v.v.map((x) => x.text).join("") : "");

/** Adds an event; returns its row id. */
export async function addEvent(api: Backend, databaseId: Id, d: Draft): Promise<Id> {
  const schema = await api.db.getSchema({ id: databaseId });
  const props = eventProps(schema.properties);
  const values: Record<Id, CellValue> = { [schema.database.primaryPropId]: write.text(d.title.trim()) };
  const first = firstDay(d.repeat, d.day);
  values[(await column(api, schema, eventDate(schema), "When", "date")).id] = date(draftValue(onto(d, first)));
  const rule = ruleOf(d.repeat, first, d.until);
  if (rule) values[(await column(api, schema, props.repeat, "Repeat", "recurrence")).id] = repeats(rule, first);
  if (d.location.trim()) values[(await column(api, schema, props.location, "Location", "text")).id] = write.text(d.location.trim());
  if (d.notes.trim()) values[(await column(api, schema, props.notes, "Notes", "text")).id] = write.text(d.notes.trim());
  return (await api.db.rowCreate({ databaseId, values })).id;
}

/** The reminder that rings before every time of a series, for a day that becomes an event of its own: as long before it. */
async function reminderAlong(api: Backend, rowId: Id, to: { id: Id; title: string; start: string }): Promise<void> {
  const now = Date.now();
  const list = (await api.reminder?.list({ from: now, to: now + 400 * 86_400_000 }).catch(() => null)) ?? [];
  const r = list.find((x) => x.targetId === rowId && !x.fired && !!x.anchor);
  if (!r?.anchor) return;
  const at = new Date(r.fireAt);
  if (to.start.length > 10 && r.anchor.length > 10) at.setTime(r.fireAt + Date.parse(to.start) - Date.parse(r.anchor));
  else at.setDate(at.getDate() + daysBetween(spanOf({ start: r.anchor, end: r.anchor, allDay: r.anchor.length <= 10 }).first, spanOf({ start: to.start, end: to.start, allDay: to.start.length <= 10 }).first));
  if (at.getTime() <= now) return;
  await api.reminder?.upsert({ fireAt: at.getTime(), targetKind: "row", targetId: to.id, text: to.title, anchor: to.start }).catch(() => undefined);
}

/** Writes what changed between two states of the form; false when nothing did. */
export const updateEvent = async (api: Backend, databaseId: Id, rowId: Id, before: Draft, after: Draft): Promise<boolean> => (await editEvent(api, databaseId, rowId, before, after)) !== null;

export interface Edit {
  /** The cells as they were, exactly (bold notes stay bold), and as they were written. */
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

/** The same, returning how to take it back; null when nothing changed. */
export async function editEvent(api: Backend, databaseId: Id, rowId: Id, before: Draft, after: Draft): Promise<Edit | null> {
  const c = draftChanges(before, after);
  if (!Object.keys(c).length) return null;
  const schema = await api.db.getSchema({ id: databaseId });
  const props = eventProps(schema.properties);
  const values: Record<Id, CellValue | null> = {};
  const series = before.series;
  if (series && after.scope === "one") {
    // One day of the series becomes an event of its own, with everything the row holds; the series leaves that day out.
    const row = (await api.db.rowGet({ id: rowId })).row.values;
    const own: Record<Id, CellValue> = Object.fromEntries(Object.entries(row).filter(([k, v]) => v && k !== props.repeat?.id && k !== props.skipped?.id && writable(schema, k))) as Record<Id, CellValue>;
    own[schema.database.primaryPropId] = write.text(after.title.trim());
    own[(await column(api, schema, eventDate(schema), "When", "date")).id] = date(draftValue(after));
    if (c.location !== undefined) own[(await column(api, schema, props.location, "Location", "text")).id] = write.text(c.location);
    if (c.notes !== undefined) own[(await column(api, schema, props.notes, "Notes", "text")).id] = write.text(c.notes);
    const { id } = await api.db.rowCreate({ databaseId, values: own });
    await reminderAlong(api, rowId, { id, title: after.title.trim(), start: draftValue(after).start });
    const skip = await skipDay(api, schema, rowId, series.day);
    await skip.redo();
    return {
      undo: async () => {
        await api.db.rowsDelete({ ids: [id] });
        await skip.undo();
      },
      redo: async () => {
        await api.db.rowsRestore({ ids: [id] });
        await skip.redo();
      },
    };
  }
  if (series ? c.date || c.repeat : c.repeat) {
    // The form shows one day of the series; the row holds its first. Both move by the same number of days.
    const by = daysBetween(before.day, after.day);
    const day = firstDay(after.repeat, series && after.repeat !== "never" ? shiftDay(series.first, by) : after.day);
    const rule = ruleOf(after.repeat, day, after.until, series?.rrule);
    values[(await column(api, schema, props.repeat, "Repeat", "recurrence")).id] = rule ? repeats(rule, day) : null;
    c.date = draftValue(onto(after, day));
    if (props.skipped && series) {
      const skipped = readSkipped(textOf((await api.db.rowGet({ id: rowId })).row.values[props.skipped.id]));
      if (skipped.length) values[props.skipped.id] = rule ? write.text(writeSkipped(skipped.map((x) => shiftDay(x, by)))) : null;
    }
  }
  if (c.title !== undefined) values[schema.database.primaryPropId] = write.text(c.title);
  if (c.date) values[(await column(api, schema, eventDate(schema), "When", "date")).id] = date(c.date);
  if (c.location !== undefined) values[(await column(api, schema, props.location, "Location", "text")).id] = c.location ? write.text(c.location) : null;
  if (c.notes !== undefined) values[(await column(api, schema, props.notes, "Notes", "text")).id] = c.notes ? write.text(c.notes) : null;
  const old = (await api.db.rowGet({ id: rowId })).row.values;
  const back = Object.fromEntries(Object.keys(values).map((k) => [k, old[k] ?? null]));
  const put = async (v: Record<Id, CellValue | null>) => {
    await api.db.rowsUpdate({ updates: [{ id: rowId, values: v }] });
  };
  await put(values);
  return { undo: () => put(back), redo: () => put(values) };
}

/** Columns a person fills in (a copy of a row never writes the calculated ones). */
const FIXED = new Set(["formula", "rollup", "created_time", "updated_time", "created_by", "updated_by", "unique_id"]);
const writable = (schema: DbSchema, id: Id) => !FIXED.has(schema.properties.find((p) => p.id === id)?.type ?? "formula");

/** Leaves one day out of a series; nothing is written until `redo` runs. */
async function skipDay(api: Backend, schema: DbSchema, rowId: Id, day: string): Promise<Edit> {
  const prop = await column(api, schema, eventProps(schema.properties).skipped, SKIPPED, "text");
  const old = (await api.db.rowGet({ id: rowId })).row.values[prop.id] ?? null;
  const put = async (v: CellValue | null) => {
    await api.db.rowsUpdate({ updates: [{ id: rowId, values: { [prop.id]: v } }] });
  };
  return { redo: () => put(write.text(writeSkipped([...readSkipped(textOf(old)), day]))), undo: () => put(old) };
}

/** Deletes an event, one day of a repeating one, or that day and all after it. Nothing is written until `redo` runs. */
export async function deletion(api: Backend, e: Pick<CalendarEvent, "calendarId" | "link" | "series" | "start" | "end" | "allDay">, scope: Scope): Promise<Edit> {
  if (e.link?.t !== "row") throw new Error("This event can’t be deleted here");
  const ids = [e.link.id];
  const whole: Edit = { redo: async () => void (await api.db.rowsDelete({ ids })), undo: async () => void (await api.db.rowsRestore({ ids })) };
  if (!e.series || scope === "all") return whole;
  const day = spanOf(e).first;
  const first = spanOf({ start: e.series.start, end: e.series.start, allDay: e.series.start.length <= 10 }).first;
  const schema = await api.db.getSchema({ id: e.calendarId });
  if (scope === "one") return skipDay(api, schema, ids[0], day);
  if (day <= first) return whole;
  const prop = eventProps(schema.properties).repeat;
  if (!prop) return whole;
  const old = (await api.db.rowGet({ id: ids[0] })).row.values[prop.id] ?? null;
  const put = async (v: CellValue | null) => {
    await api.db.rowsUpdate({ updates: [{ id: ids[0], values: { [prop.id]: v } }] });
  };
  return { redo: () => put(repeats(withUntil(splitUntil(e.series!.rrule).rule, shiftDay(day, -1)), first)), undo: () => put(old) };
}

/** Adds a scheduled task to Tasks. `databases`: that app's databases. */
export async function addTask(api: Backend, databases: Id[], d: Draft): Promise<{ id: Id; databaseId: Id }> {
  for (const id of databases) {
    const schema = await api.db.getSchema({ id }).catch(() => null);
    const status = schema ? roleProp(schema, "task.status") : undefined;
    if (!schema || !status) continue;
    const values: Record<Id, CellValue> = { [schema.database.primaryPropId]: write.text(d.title.trim()) };
    const when = roleProp(schema, "task.scheduled") ?? roleProp(schema, "task.due");
    const first = firstDay(d.repeat, d.day);
    if (when) values[when.id] = date(draftValue(onto(d, first)));
    const [rule, rec] = [ruleOf(d.repeat, first, d.until), roleProp(schema, "task.recurrence")];
    if (rule && rec) values[rec.id] = repeats(rule, first);
    // Option ids are the manifest keys (1.0); older names still match by name.
    const options = (status.config.options as { id: Id; name: string }[] | undefined) ?? [];
    const scheduled = (options.find((o) => o.id === "scheduled") ?? options.find((o) => o.name === "Scheduled"))?.id;
    if (scheduled) values[status.id] = status.type === "select" ? write.select(scheduled) : write.status(scheduled);
    // A task has no place of its own: one typed before switching to Tasks is kept as the first line of its notes.
    const text = [d.location, d.notes].map((x) => x.trim()).filter(Boolean).join("\n");
    const notes = roleProp(schema, "task.notes");
    if (notes && text) values[notes.id] = write.text(text);
    return { id: (await api.db.rowCreate({ databaseId: id, values })).id, databaseId: id };
  }
  throw new Error("Open Tasks once to finish setting it up, then try again");
}

/** Moves an event or task of yours to new times; returns what puts it back. */
export async function moveRow(api: Backend, e: CalendarEvent, to: { start: string; end: string }): Promise<() => Promise<void>> {
  if (e.link?.t !== "row") throw new Error("This event can’t be moved here");
  const rowId = e.link.id;
  const schema = await api.db.getSchema({ id: e.calendarId });
  // A task shows on its scheduled time, else on the day it is due (`description` says which).
  const prop = roleProp(schema, "task.status") ? roleProp(schema, e.description === "Due" ? "task.due" : "task.scheduled") : eventDate(schema);
  if (!prop) throw new Error("This calendar has no date to change");
  const set = async (start: string, end: string) => {
    await api.db.rowsUpdate({ updates: [{ id: rowId, values: { [prop.id]: date(dateValue(start, end, e.allDay, e.tz)) } }] });
  };
  await set(to.start, to.end);
  return () => set(e.start, e.end);
}
