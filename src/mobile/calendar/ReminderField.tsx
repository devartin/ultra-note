/**
 * The reminder of a task, an event or a page, as a row of its sheet. It is there when a reminder is set; without one it
 * draws nothing, and the sheet offers "Reminder" in its `<AddFields>`:
 *
 *   <ReminderField target={target} />
 *   <AddFields items={[...(useReminder(id) === null ? [{ label: 'Reminder', onAdd: () => askReminder(target) }] : [])]} />
 */
import { useId, useState } from 'react';
import type { RemindTarget } from '@/features/calendar/reminders';
import { isoDay } from '@/lib/dates';
import { DateField, TimeField } from '../kit/Fields';
import { Section } from '../kit/List';
import { PhoneSheet } from '../kit/Sheet';
import { askReminder, useReminder } from './remind';
import './ph-calendar.css';

export default function ReminderField({ target }: { target: RemindTarget }) {
  const set = useReminder(target.id);
  return set ? <ReminderRow when={set.when} onPress={() => void askReminder(target)} /> : null;
}

export function ReminderRow({ when, onPress }: { when: string; onPress(): void }) {
  const id = useId();
  return (
    <div className="ph-field">
      <label htmlFor={id}>Reminder</label>
      <div className="ph-field-control">
        <button id={id} type="button" className="ph-input" onClick={onPress}>
          {when}
        </button>
      </div>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "Another time": a day and a time. */
export function PickTime({ start, onPick, onClose }: { start: number; onPick(at: Date): void; onClose(): void }) {
  const [first] = useState(() => new Date(start));
  const [day, setDay] = useState(isoDay(first));
  const [time, setTime] = useState(`${pad(first.getHours())}:${pad(first.getMinutes())}`);
  const at = day && time ? new Date(`${day}T${time}:00`) : null;
  const past = !!at && at.getTime() <= Date.now();
  return (
    <PhoneSheet
      open
      onClose={onClose}
      title="Remind me"
      primary={{
        label: 'Set reminder',
        disabled: !at || past,
        onPress: () => {
          if (at) onPick(at);
          onClose();
        },
      }}
    >
      <Section>
        <DateField label="Day" value={day} onChange={setDay} min={isoDay(new Date())} />
        <TimeField label="Time" value={time} onChange={setTime} error={past ? 'That time has passed' : undefined} />
      </Section>
    </PhoneSheet>
  );
}
