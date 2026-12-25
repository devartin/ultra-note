/**
 * A new habit, or the settings of one: a name and how often are enough; an amount, a time of day and a cue are offered in
 * one line. For a new one, a few suggestions fill the form. The cells are the desktop's (`lifeapps/habits.ts`).
 */
import { useMemo, useState } from 'react';
import { api } from '@/backend';
import type { HabitScheduleKey, HabitTimeKey, HabitTypeKey, Id } from '@/backend/types';
import { useAppDatabases, useManifest } from '@/features/lifeapps/data';
import { formOfOption, habitCells, NEW_HABIT, newHabitCells, TIME_LABEL, TIMES, TYPE_LABEL, wantsAmount, type HabitForm } from '@/features/lifeapps/habits';
import { useHabitsView, useToday } from '@/features/lifeapps/views';
import { notify } from '@/stores/toasts';
import { AddFields, AmountField, haptic, PhoneSheet, Section, SelectField, TextField } from '../kit';
import { useHabitsApp } from './data';
import './habits.css';

const OFTEN: { value: string; label: string; set: Partial<HabitForm> }[] = [
  { value: 'daily', label: 'Every day', set: { schedule: 'daily' } },
  { value: 'weekdays', label: 'Weekdays', set: { schedule: 'weekdays' } },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ value: `w${n}`, label: n === 1 ? 'Once a week' : n === 2 ? 'Twice a week' : `${n} times a week`, set: { schedule: 'x_per_week' as HabitScheduleKey, perWeek: n } })),
  ...[2, 3, 4, 7, 14].map((n) => ({ value: `n${n}`, label: n === 2 ? 'Every other day' : n === 7 ? 'Every 7 days' : `Every ${n} days`, set: { schedule: 'every_n_days' as HabitScheduleKey, everyN: n } })),
];
const oftenOf = (f: HabitForm): string => (f.schedule === 'x_per_week' ? `w${f.perWeek}` : f.schedule === 'every_n_days' ? `n${f.everyN}` : f.schedule);

const TYPES = (Object.keys(TYPE_LABEL) as HabitTypeKey[]).map((value) => ({ value, label: TYPE_LABEL[value] }));
const UNIT: Partial<Record<HabitTypeKey, string>> = { count: 'steps', duration: 'min', quantity: 'glasses' };

export function HabitFormSheet({ id, form, onClose }: { id?: Id; form?: HabitForm; onClose(): void }) {
  const instanceId = useHabitsApp();
  const { byRole } = useAppDatabases(instanceId);
  const db = byRole('habit.name');
  const today = useToday();
  const { view } = useHabitsView(id ? null : instanceId, today, 0);
  const [first] = useState<HabitForm>(form ?? NEW_HABIT);
  const [f, setF] = useState(first);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const change = (p: Partial<HabitForm>) => setF((x) => ({ ...x, ...p }));
  const show = (key: string, filled: boolean) => filled || open.has(key);
  const add = (key: string) => () => setOpen((s) => new Set(s).add(key));
  const manifest = useManifest(id ? null : 'habits');
  const ideas = useMemo(() => {
    const have = new Set((view?.habits ?? []).map((h) => h.name.toLowerCase()));
    return view ? (manifest?.steps.find((s) => s.id === 'pick')?.options ?? []).filter((o) => !have.has(o.label.toLowerCase())).slice(0, 6) : [];
  }, [manifest, view]);
  const counted = wantsAmount(f);
  const often = OFTEN.some((o) => o.value === oftenOf(f)) ? OFTEN : [...OFTEN, { value: oftenOf(f), label: f.schedule === 'x_per_week' ? `${f.perWeek} times a week` : `Every ${f.everyN} days`, set: {} }];

  const save = async () => {
    if (!f.name.trim() || !db || busy) return;
    setBusy(true);
    try {
      if (id) await api.db.rowsUpdate({ updates: [{ id, values: habitCells(db, f) }] });
      else await api.db.rowCreate({ databaseId: db.id, values: newHabitCells(db, f, today) });
      haptic('success');
      if (!id) notify.success(`${f.name.trim()} added`);
      onClose();
    } catch (e) {
      notify.fromError(e, id ? 'Couldn’t save the habit' : 'Couldn’t add the habit');
      setBusy(false);
    }
  };

  return (
    <PhoneSheet open onClose={onClose} title={id ? 'Change this habit' : 'New habit'} guard={() => f !== first && !!f.name.trim() && !busy} primary={{ label: id ? 'Save' : 'Add habit', onPress: () => void save(), disabled: !f.name.trim() || !db, busy }}>
      <Section>
        <TextField label="Name" value={f.name} onChange={(name) => change({ name })} placeholder="Read 10 pages" autoFocus={!id} />
        <SelectField label="How often" value={oftenOf(f)} onChange={(v: string) => change(often.find((o) => o.value === v)?.set ?? {})} options={often} />
        {show('track', f.type !== 'yes_no') ? <SelectField label="What you track" value={f.type} onChange={(type: HabitTypeKey) => change({ type, unit: f.unit || (UNIT[type] ?? '') })} options={TYPES} /> : null}
        {counted ? <AmountField label="Each time" value={f.target ? String(f.target) : ''} decimals={2} onChange={(v) => change({ target: v ? Number(v) : null })} /> : null}
        {counted ? <TextField label="Unit" value={f.unit} onChange={(unit) => change({ unit })} placeholder={UNIT[f.type]} autoCapitalize="none" /> : null}
        {show('time', f.time !== 'anytime') ? <SelectField label="Time of day" value={f.time} onChange={(time: HabitTimeKey) => change({ time })} options={TIMES.map((value) => ({ value, label: TIME_LABEL[value] }))} /> : null}
        {show('cue', !!f.cue) ? <TextField label="After what" value={f.cue} onChange={(cue) => change({ cue })} placeholder="After my morning coffee" /> : null}
      </Section>
      {!id && !f.name && ideas.length ? (
        <div className="ph-hab-ideas" role="group" aria-label="Ideas">
          {ideas.map((o) => (
            <button key={o.value} type="button" className="ph-chip" onClick={() => setF(formOfOption(o))}>
              {o.label}
            </button>
          ))}
        </div>
      ) : (
        <AddFields
          items={[
            ...(show('track', f.type !== 'yes_no') ? [] : [{ label: 'Amount', onAdd: () => change({ type: 'quantity', unit: f.unit || 'glasses' }) }]),
            ...(show('time', f.time !== 'anytime') ? [] : [{ label: 'Time of day', onAdd: add('time') }]),
            ...(show('cue', !!f.cue) ? [] : [{ label: 'Cue', onAdd: add('cue') }]),
          ]}
        />
      )}
    </PhoneSheet>
  );
}
