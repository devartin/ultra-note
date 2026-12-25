/** A date property: the days people mean most are one press; any other day, a time or an end are in the fields below. */
import { addDays, format } from 'date-fns';
import { useState } from 'react';
import type { DateValue } from '@/backend/types';
import { zonedDay } from '@/lib/dates';
import { AddFields, ChipRow, DateField, PhoneSheet, Section, TimeField, haptic } from '../kit';
import { fromDraft, moveToDay, toDraft } from './dateDraft';

export function DateSheet({ title, value, onSave, onClose }: { title: string; value: DateValue | null; onSave(v: DateValue | null): void; onClose(): void }) {
  const [d, setD] = useState(() => toDraft(value));
  const [hasTime, setHasTime] = useState(!!d.time);
  const [hasEnd, setHasEnd] = useState(!!d.endDay);
  const today = zonedDay();
  const near = (n: number) => format(addDays(new Date(`${today}T00:00`), n), 'yyyy-MM-dd');
  const days = [
    { value: near(-1), label: 'Yesterday' },
    { value: today, label: 'Today' },
    { value: near(1), label: 'Tomorrow' },
    { value: near(7), label: 'In a week' },
  ];
  const next = fromDraft({ day: d.day, time: hasTime ? d.time || '09:00' : '', endDay: hasEnd ? d.endDay : '', endTime: hasEnd ? d.endTime : '' });
  const wrong = next === 'order';
  const done = (v: DateValue | null) => {
    haptic('tick');
    onSave(v);
    onClose();
  };
  return (
    <PhoneSheet
      open
      onClose={onClose}
      title={title}
      area="writing"
      primary={{ label: 'Save', disabled: wrong || next === null, onPress: () => next !== 'order' && done(next) }}
      action={
        value ? (
          <button type="button" className="ph-text-btn" onClick={() => done(null)}>
            Clear
          </button>
        ) : undefined
      }
    >
      <ChipRow label="Day" options={days} value={days.find((x) => x.value === d.day)?.value ?? null} onChange={(day) => done(moveToDay(value, day))} />
      <Section>
        <DateField label="Day" value={d.day} onChange={(day) => setD({ ...d, day })} />
        {hasTime ? <TimeField label="Time" value={d.time || '09:00'} onChange={(time) => setD({ ...d, time })} /> : null}
        {hasEnd ? <DateField label="Ends" value={d.endDay} min={d.day || undefined} error={wrong ? 'It ends before it starts.' : undefined} onChange={(endDay) => setD({ ...d, endDay })} /> : null}
        {hasEnd && hasTime ? <TimeField label="End time" value={d.endTime || d.time || '09:00'} onChange={(endTime) => setD({ ...d, endTime })} /> : null}
      </Section>
      <AddFields
        items={[
          ...(hasTime ? [] : [{ label: 'Time', onAdd: () => setHasTime(true) }]),
          ...(hasEnd ? [] : [{ label: 'End', onAdd: () => (setHasEnd(true), setD({ ...d, endDay: d.endDay || d.day })) }]),
        ]}
      />
    </PhoneSheet>
  );
}
