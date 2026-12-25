/**
 * New event and Edit event: the state of the form and what saving does. The rules (the end follows the start, an end
 * before the start is the next day, only what changed is written) are the desktop's features/calendar/when.ts and store.ts.
 */
import { useRef, useState } from 'react';
import { api } from '@/backend';
import type { CalendarEvent, DbRowGetResult, DbSchema, Id } from '@/backend/types';
import { eventDate, eventProps } from '@/features/calendar/engine/props';
import { eventsInTrash } from '@/features/calendar/eventsTable';
import type { Scope } from '@/features/calendar/series';
import { addEvent, addTask, deletion, ensureEventsDb, updateEvent } from '@/features/calendar/store';
import { draftChanges, draftError, draftOf, draftValue, newDraft, pad, shortDay, type Draft } from '@/features/calendar/when';
import type { RemindTarget } from '@/features/calendar/reminders';
import { read } from '@/features/lifeapps/cells';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { haptic } from '../native';
import { keepEventsDb, ownEventsDb, readPrefs } from './data';
import { rules, type ReminderChoice } from './remind';

/** The next half hour on today, ten in the morning on any other day. */
export function startFor(day: string, today: string, now = new Date()): string {
  if (day !== today) return '10:00';
  const half = Math.min(23 * 60, Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30);
  return `${pad(Math.floor(half / 60))}:${pad(half % 60)}`;
}

/** An event as the calendar would list it, from its row (opened by a link, a mention or a reminder). */
export function eventOfRow(schema: DbSchema, { row, databaseId }: Pick<DbRowGetResult, 'row' | 'databaseId'>): CalendarEvent | null {
  const props = eventProps(schema.properties);
  const date = read.date(row, eventDate(schema));
  if (!date) return null;
  const { start, end, time, tz } = date;
  const rule = props.repeat ? row.values[props.repeat.id] : undefined;
  const rrule = rule?.t === 'recurrence' ? rule.v?.rrule : undefined;
  return {
    id: row.id,
    source: 'db',
    calendarId: databaseId,
    title: read.text(row, schema.properties.find((p) => p.id === schema.database.primaryPropId)),
    start,
    end: end ?? start,
    allDay: !time,
    ...(tz ? { tz } : {}),
    location: read.text(row, props.location) || undefined,
    description: read.text(row, props.notes) || undefined,
    color: 'gray',
    // Opened by a link, a repeating event is its first day.
    recurring: !!rrule,
    ...(rrule ? { series: { rrule, start } } : {}),
    link: { t: 'row', id: row.id },
  };
}

export interface EventForm {
  draft: Draft;
  set(d: Draft): void;
  /** The event as it was opened; null for a new one. */
  before: Draft | null;
  dirty: boolean;
  /** What is wrong with the dates, in words. */
  problem: string | null;
  canSave: boolean;
  busy: boolean;
  /** For a new event: set once it is saved. */
  reminder: ReminderChoice | null;
  setReminder(c: ReminderChoice | null): void;
  /** True once it is written; what failed stays in the form. */
  save(): Promise<boolean>;
  target(): RemindTarget;
}

export function useEventForm(init: { event: CalendarEvent; databaseId: Id } | { day: string; today: string }): EventForm {
  const [first] = useState(() => ('event' in init ? draftOf(init.event) : newDraft(init.day, startFor(init.day, init.today))));
  const databaseId = 'event' in init ? init.databaseId : null;
  const [draft, set] = useState(first);
  const [reminder, setReminder] = useState<ReminderChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const before = databaseId ? first : null;
  const problem = draftError(draft);
  const dirty = before ? Object.keys(problem === null ? draftChanges(before, draft) : { x: 1 }).length > 0 : !!(draft.title.trim() || draft.location.trim() || draft.notes.trim());
  const canSave = !!draft.title.trim() && problem === null && (!before || dirty);

  const target = (id: Id = draft.rowId ?? ''): RemindTarget => {
    const ok = draftError(draft) === null;
    return { kind: 'row', id, title: draft.title.trim() || 'Event', allDay: draft.allDay, start: ok ? draftValue(draft).start : undefined };
  };

  const save = async (): Promise<boolean> => {
    if (!canSave || running.current) return false;
    running.current = true;
    setBusy(true);
    try {
      if (before && databaseId && draft.rowId) {
        await updateEvent(api, databaseId, draft.rowId, before, draft);
        // Reminders set from its start follow it.
        void rules().then((m) => m.remindersChanged());
      } else {
        const id = await create(draft);
        if (reminder) await remind(target(id), reminder);
      }
      haptic('success');
      notify.success(before ? 'Event saved' : draft.target === 'task' ? 'Task added' : 'Event added', { description: `${draft.title.trim()} · ${shortDay(draft.day)}` });
      return true;
    } catch (e) {
      notify.fromError(e, before ? 'Couldn’t save the event' : 'Couldn’t add the event');
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { draft, set, before, dirty, problem, canSave, busy, reminder, setReminder, save, target };
}

const tasksApp = () => useWorkspace.getState().lifeapps.find((i) => i.appId === 'life-os' && !i.detached);
/** Tasks is installed: a new event can be a task instead. */
export const hasTasks = (): boolean => !!tasksApp();

async function create(draft: Draft): Promise<Id> {
  const app = tasksApp();
  if (draft.target === 'task' && app) {
    const databases = [...useTree.getState().byId.values()].filter((p) => p.kind === 'database' && p.appInstanceId === app.id && !p.deletedAt).map((p) => p.id);
    return (await addTask(api, databases, draft)).id;
  }
  const ws = useWorkspace.getState().workspace;
  if (!ws) throw new Error('No workspace is open');
  const prefs = await readPrefs();
  // The table the events were in is in Trash: it comes back with them, instead of a second one beside it.
  const gone = ownEventsDb(prefs) ? null : await eventsInTrash(prefs, ws.id);
  if (gone) {
    useTree.getState().upsert(await api.page.restore({ ids: [gone.id] }));
    notify.info('Your earlier events are back from Trash');
  }
  const db = await ensureEventsDb(api, ws.id, ownEventsDb(prefs));
  await keepEventsDb(ws.id, db);
  return addEvent(api, db, draft);
}

/** The event is there by now: a reminder that fails says so and does not undo it. */
async function remind(target: RemindTarget, c: ReminderChoice): Promise<void> {
  try {
    const m = await rules();
    const at = m.reminderPresets(target.start, target.allDay).find((p) => p.key === c.key)?.at ?? c.at;
    await m.setReminder(target, at, null, c.anchored);
  } catch (e) {
    notify.fromError(e, 'Couldn’t set the reminder');
  }
}

/** To Trash, with Undo; its reminders wait there with it. Of a repeating event: one day, that day and the later ones, or all. */
export async function deleteEvent(event: CalendarEvent, scope: Scope = 'all'): Promise<boolean> {
  const changed = () => void rules().then((m) => m.remindersChanged());
  try {
    const gone = await deletion(api, event, scope);
    await gone.redo();
    haptic('warning');
    changed();
    notify.undo(scope === 'all' ? 'Event deleted' : scope === 'one' ? 'Only this one deleted' : 'This and the later ones deleted', async () => {
      await gone.undo();
      changed();
    });
    return true;
  } catch (e) {
    notify.fromError(e, 'Couldn’t delete the event');
    return false;
  }
}
