/**
 * One event: your own to edit, in a sheet or (from a link or a reminder) as a screen; Google's and imported ones to
 * read; and the sheet for a new one. At rest: title, day, all day, times. What is empty is offered in one line,
 * "Add: Place, Notes, Reminder".
 */
import { Ellipsis, MapPin } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, errorMessage } from '@/backend';
import type { CalendarEvent, Id } from '@/backend/types';
import type { RemindTarget } from '@/features/calendar/reminders';
import { focusCalendar } from '@/features/calendar/focus';
import { EVENT_REPEATS, type EventRepeat, type Scope } from '@/features/calendar/series';
import { dayOf, longDay, setAllDay, setEnd, setStart, shiftDay, spanOf, timeRange, whenText, type Draft } from '@/features/calendar/when';
import { AddFields } from '../kit/Facts';
import { DateField, SelectField, SwitchRow, TextField, TimeField } from '../kit/Fields';
import { Empty, RowsLoading } from '../kit/Empty';
import { Growing } from '../kit/Growing';
import { Icon } from '../kit/icon';
import { primeKeyboard } from '../kit/keyboard';
import { MoreButton, Section } from '../kit/List';
import { actionSheet } from '../kit/overlays';
import { PhoneButton } from '../kit/PhoneButton';
import { Screen } from '../kit/Screen';
import { PhoneSheet } from '../kit/Sheet';
import type { RowDetailProps } from '../nav/RowDispatch';
import { chosenDay } from './day';
import { Mark } from './EventRow';
import { deleteEvent, eventOfRow, hasTasks, useEventForm, type EventForm } from './form';
import ReminderField, { ReminderRow } from './ReminderField';
import { askReminder, chooseReminder, useReminder } from './remind';
import './ph-calendar.css';

const RecordScreen = lazy(() => import('../records/RecordScreen'));

// ───────────────────────────────────────────────────────────────────────────── the form

type Extra = 'place' | 'notes' | 'lastDay' | 'calendar' | 'repeat' | 'until';

/** Deleting: at once, or for a repeating event after asking how much of it. */
function askDelete(event: CalendarEvent, gone: () => void): void {
  const go = (scope: Scope) => () => void deleteEvent(event, scope).then((ok) => ok && gone());
  if (!event.series) return go('all')();
  actionSheet({
    title: `${event.title} repeats`,
    actions: [
      { label: 'Delete only this one', destructive: true, onPress: go('one') },
      { label: 'Delete this and later ones', destructive: true, onPress: go('later') },
      { label: 'Delete every one', destructive: true, onPress: go('all') },
    ],
  });
}

function EventFields({ form }: { form: EventForm }) {
  const { draft, set, before } = form;
  const [added, setAdded] = useState<Extra | null>(null);
  const [open, setOpen] = useState<ReadonlySet<Extra>>(() => new Set());
  const show = (x: Extra, filled: boolean) => filled || open.has(x);
  const add = (x: Extra, types = false) => () => {
    if (types) primeKeyboard();
    setAdded(x);
    setOpen((s) => new Set(s).add(x));
  };
  const reminder = useReminder(before ? draft.rowId : undefined);
  const several = show('lastDay', draft.endDay !== draft.day && !draft.overnight);
  const task = draft.target === 'task';
  // One day of a series has no repeat of its own.
  const one = !!draft.series && draft.scope === 'one';
  const repeating = !one && show('repeat', draft.repeat !== 'never' || !!draft.series);
  const until = repeating && draft.repeat !== 'never' && show('until', !!draft.until);
  const place = !task && show('place', !!before?.location || !!draft.location);
  const notes = show('notes', !!before?.notes || !!draft.notes);
  const choose = () =>
    void chooseReminder(form.target(), {
      current: form.reminder ? { when: form.reminder.label, onRemove: () => form.setReminder(null) } : undefined,
      onChoose: form.setReminder,
    });
  const offers = [
    ...(place || task ? [] : [{ label: 'Place', onAdd: add('place', true) }]),
    ...(notes ? [] : [{ label: 'Notes', onAdd: add('notes', true) }]),
    ...((before ? reminder === null : !form.reminder) ? [{ label: 'Reminder', onAdd: before ? () => void askReminder(form.target()) : choose }] : []),
    ...(repeating || one ? [] : [{ label: 'Repeat', onAdd: () => (set({ ...draft, repeat: 'week' }), add('repeat')()) }]),
    ...(repeating && draft.repeat !== 'never' && !until ? [{ label: 'Repeat until', onAdd: () => (set({ ...draft, until: shiftDay(draft.day, 28) }), add('until')()) }] : []),
    ...(several ? [] : [{ label: 'Last day', onAdd: add('lastDay') }]),
    ...(before || !hasTasks() || show('calendar', task) ? [] : [{ label: 'Calendar', onAdd: add('calendar') }]),
  ];
  return (
    <>
      <TitleField value={draft.title} onChange={(title) => set({ ...draft, title })} autoFocus={!before} />
      <Section>
        {draft.series ? (
          <SelectField
            label="Change"
            value={draft.scope}
            onChange={(scope: Draft['scope']) => set({ ...draft, scope })}
            options={[
              { value: 'one', label: 'Only this one' },
              { value: 'all', label: 'Every one' },
            ]}
          />
        ) : null}
        <DateField label={several ? 'First day' : 'Day'} value={draft.day} onChange={(day) => set(setStart(draft, { day }))} />
        {several ? <DateField label="Last day" value={draft.endDay} min={draft.day} onChange={(endDay) => set(setEnd(draft, { endDay }))} error={form.problem || undefined} /> : null}
        <SwitchRow label="All day" checked={draft.allDay} onChange={(v) => set(setAllDay(draft, v))} />
        {draft.allDay ? null : (
          <>
            <TimeField label="Starts" value={draft.start} onChange={(start) => set(setStart(draft, { start }))} />
            <TimeField label="Ends" value={draft.end} onChange={(end) => set(setEnd(draft, { end }))} hint={draft.overnight ? 'The next day' : undefined} error={several ? undefined : form.problem || undefined} />
          </>
        )}
        {repeating ? <SelectField label="Repeat" value={draft.repeat} onChange={(repeat: EventRepeat) => set({ ...draft, repeat })} options={draft.repeat === 'other' ? [...EVENT_REPEATS, { value: 'other' as const, label: 'As it was set' }] : EVENT_REPEATS} /> : null}
        {until ? <DateField label="Until" value={draft.until} min={draft.day} onChange={(d) => set({ ...draft, until: d })} /> : null}
        {place ? <TextField label="Place" value={draft.location} onChange={(location) => set({ ...draft, location })} autoFocus={added === 'place'} /> : null}
        {before && draft.rowId ? <ReminderField target={form.target()} /> : form.reminder ? <ReminderRow when={form.reminder.label} onPress={choose} /> : null}
        {show('calendar', task) ? (
          <SelectField
            label="Add to"
            value={draft.target}
            onChange={(target: Draft['target']) => set({ ...draft, target })}
            options={[
              { value: 'events', label: 'Events' },
              { value: 'task', label: 'Tasks' },
            ]}
          />
        ) : null}
        {notes ? <NotesField value={draft.notes} onChange={(v) => set({ ...draft, notes: v })} autoFocus={added === 'notes'} /> : null}
      </Section>
      <AddFields items={offers} />
    </>
  );
}

function TitleField({ value, onChange, autoFocus }: { value: string; onChange(v: string): void; autoFocus?: boolean }) {
  return (
    <div className="ph-cal-title">
      <Mark color="green" />
      <Growing label="Title" value={value} onChange={onChange} autoFocus={autoFocus} enterDone />
    </div>
  );
}

function NotesField({ value, onChange, autoFocus }: { value: string; onChange(v: string): void; autoFocus?: boolean }) {
  return (
    <div className="ph-cal-notes">
      <Growing label="Notes" value={value} onChange={onChange} autoFocus={autoFocus} />
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── your own events

/** `event`: as the calendar has it, so the sheet needs no loading. */
export default function EventDetail(props: RowDetailProps & { event?: CalendarEvent }) {
  const { rowId, initial, event, variant, onClose } = props;
  const [state, setState] = useState<{ event: CalendarEvent | null } | { failed: string } | null>(event ? { event } : null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (event) return;
    let live = true;
    void (async () => {
      try {
        const row = initial ?? (await api.db.rowGet({ id: rowId }));
        const found = eventOfRow(await api.db.getSchema({ id: row.databaseId }), row);
        if (live) setState({ event: found });
      } catch (e) {
        if (live) setState({ failed: errorMessage(e) });
      }
    })();
    return () => {
      live = false;
    };
  }, [rowId, initial, event, attempt]);

  if (state && 'event' in state && state.event) return variant === 'sheet' ? <EditSheet event={state.event} onClose={onClose} /> : <EditScreen event={state.event} onClose={onClose} />;
  // A row without a date is not on the calendar: shown as the record it is.
  if (state && 'event' in state && variant === 'screen') {
    return (
      <Suspense fallback={<Screen title="Event" busy />}>
        <RecordScreen rowId={rowId} initial={initial} />
      </Suspense>
    );
  }
  const body = state ? <Empty title="This event didn’t open" body={'failed' in state ? state.failed : 'It has no date.'} action={{ label: 'Try again', onPress: () => setAttempt((n) => n + 1) }} /> : <RowsLoading count={4} />;
  if (variant === 'screen')
    return (
      <Screen title="Event" area="doing" busy={!state}>
        {body}
      </Screen>
    );
  return (
    <PhoneSheet open onClose={onClose} title="Event" area="doing">
      {body}
    </PhoneSheet>
  );
}

const databaseOf = (e: CalendarEvent): Id => e.calendarId;

function EditSheet({ event, onClose }: { event: CalendarEvent; onClose(): void }) {
  const form = useEventForm({ event, databaseId: databaseOf(event) });
  const save = async () => {
    if (await form.save()) onClose();
  };
  return (
    <PhoneSheet
      open
      onClose={onClose}
      title="Event"
      area="doing"
      guard={() => form.dirty}
      action={<MoreButton label="More for this event" actions={[{ label: 'Delete', destructive: true, onPress: () => askDelete(event, onClose) }]} />}
      primary={form.dirty ? { label: 'Save', onPress: () => void save(), disabled: !form.canSave, busy: form.busy } : undefined}
    >
      <EventFields form={form} />
    </PhoneSheet>
  );
}

function EditScreen({ event, onClose }: { event: CalendarEvent; onClose(): void }) {
  const form = useEventForm({ event, databaseId: databaseOf(event) });
  // Swiping back never loses what was typed: it is saved on the way out. Back asks first, as the sheet does.
  const leave = useRef<(() => void) | null>(null);
  leave.current = form.canSave ? () => void form.save() : null;
  useEffect(() => () => leave.current?.(), []);
  const drop = () => {
    leave.current = null;
    onClose();
  };
  const back = () => {
    if (!form.dirty) return onClose();
    actionSheet({ title: 'Discard your changes?', actions: [{ label: 'Discard', destructive: true, onPress: drop }], cancelLabel: 'Keep editing' });
  };
  const more = () => actionSheet({ title: event.title, actions: [{ label: 'Delete', destructive: true, onPress: () => askDelete(event, drop) }] });
  const save = async () => {
    if (await form.save()) drop();
  };
  return (
    <Screen
      title="Event"
      area="doing"
      onBack={back}
      actions={[{ icon: Ellipsis, label: 'More for this event', onPress: more }]}
      footer={
        form.dirty ? (
          <PhoneButton onPress={() => void save()} disabled={!form.canSave} busy={form.busy}>
            Save
          </PhoneButton>
        ) : undefined
      }
    >
      <EventFields form={form} />
    </Screen>
  );
}

// ───────────────────────────────────────────────────────────────────────────── a new one

export function NewEvent({ day, onClose }: { day?: string; onClose(): void }) {
  const [today] = useState(() => dayOf(new Date()));
  const form = useEventForm({ day: day ?? today, today });
  const task = form.draft.target === 'task';
  const save = async () => {
    if (!(await form.save())) return;
    // The Calendar behind it goes to the day it was added on.
    if (chosenDay() && chosenDay() !== form.draft.day) focusCalendar({ day: form.draft.day });
    onClose();
  };
  return (
    <PhoneSheet
      open
      onClose={onClose}
      title={task ? 'New task' : 'New event'}
      area="doing"
      guard={() => form.dirty}
      primary={{ label: task ? 'Add task' : 'Add event', onPress: () => void save(), disabled: !form.canSave, busy: form.busy }}
    >
      <EventFields form={form} />
    </PhoneSheet>
  );
}

// ───────────────────────────────────────────────────────────────────────────── Google's and imported ones

/** The name of the calendar an event is in, once it is known. */
function useCalendarName(e: CalendarEvent): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      if (e.source === 'ics') return (await api.ics.calendarList()).find((c) => c.id === e.calendarId)?.name;
      const { accounts } = await api.google.status();
      const lists = await Promise.all(accounts.map((a) => api.gcal.calendars({ accountId: a.id }).catch(() => [])));
      return lists.flat().find((c) => c.id === e.calendarId)?.summary;
    })()
      .then((n) => live && setName(n ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [e]);
  return name;
}

/** Why it cannot be changed here, in one line. */
const origin = (e: CalendarEvent, name: string | null): string =>
  e.source === 'google' ? `From ${name ? `“${name}” in Google Calendar` : 'Google Calendar'}. Change it there.` : e.source === 'ics' ? `From a calendar file${name ? `, “${name}”` : ''}. It can’t be changed.` : 'It can’t be changed here.';

export function EventInfo({ event: e, onClose }: { event: CalendarEvent; onClose(): void }) {
  const name = useCalendarName(e);
  const target: RemindTarget = { kind: 'event', id: e.id, title: e.title, start: e.start, allDay: e.allDay };
  const reminder = useReminder(e.id);
  const { first, last } = spanOf(e);
  const oneDay = !e.allDay && first === last;
  return (
    <PhoneSheet open onClose={onClose} title={e.title} area="doing">
      <div className="ph-cal-info">
        <p className="ph-cal-when">
          {oneDay ? (
            <>
              <span>{longDay(first)}</span>
              <span>{timeRange(e)}</span>
            </>
          ) : (
            <>
              <span>{whenText(e)}</span>
              {e.allDay ? <span>All day</span> : null}
            </>
          )}
        </p>
        {e.location ? (
          <Line icon={<Icon icon={MapPin} size={18} />}>{e.location}</Line>
        ) : null}
        {e.description ? <p className="ph-cal-text ph-selectable">{e.description}</p> : null}
        <Section>
          <ReminderField target={target} />
        </Section>
        {reminder === null ? <AddFields items={[{ label: 'Reminder', onAdd: () => void askReminder(target) }]} /> : null}
        <p className="ph-cal-origin">{origin(e, name)}</p>
      </div>
    </PhoneSheet>
  );
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="ph-cal-line ph-selectable">
      {icon}
      <span>{children}</span>
    </p>
  );
}
