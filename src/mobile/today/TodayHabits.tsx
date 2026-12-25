/**
 * Today's habits as raised keys (LOOK.md §6): press one and it stays down, its icon in the habit's own colour. A habit
 * measured in an amount (Water, 8 glasses) asks for it; one with a target is done at the target, and the toast offers to
 * change it. The order never changes while the screen is open.
 */
import { HeartPulse } from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import type { HabitView, Id } from '@/backend/types';
import { isDone } from '@/features/lifeapps/habits';
import { useLucide } from '@/features/shell/icons';
import { notify } from '@/stores/toasts';
import { HabitCheck, Icon, Row, Section, useTypeScale } from '../kit';
import { partOf } from '../habits/data';
import { addHabit, openAmount } from '../habits/open';
import { habitGlyph, habitHue } from '../habits/tint';
import { usePhoneNav } from '../nav/store';

/** Keys in the first line when there are more habits than fit it: the last place says how many more. */
const LINE = 5;
const SIX = 6;

const amount = (h: HabitView) => (h.target !== null && h.type !== 'yes_no' && h.type !== 'avoid' ? `${h.target.toLocaleString()} ${h.unit}`.trim() : '');

const Key = memo(function Key({ habit: h, onPress }: { habit: HabitView; onPress(h: HabitView): void }) {
  const icon = useLucide(habitGlyph(h));
  return <HabitCheck icon={icon} name={h.name} checked={isDone(h.today)} color={habitHue(h)} note={amount(h) || undefined} part={partOf(h)} onPress={() => onPress(h)} />;
});

export const AddHabitRow = () => <Row leading={<Icon icon={HeartPulse} />} title="Add your first habit" chevron onPress={addHabit} />;

/** It stays open until the app is started again. */
let opened = false;

export interface TodayHabitsProps {
  instanceId: Id;
  /** Due today, in the app's order. */
  due: readonly HabitView[];
  /** Every active habit. */
  total: number;
  toggle(h: HabitView): void;
}

export const TodayHabits = memo(function TodayHabits({ due, total, instanceId, toggle }: TodayHabitsProps) {
  const [all, setAll] = useState(opened);
  const scale = useTypeScale();
  const left = due.filter((h) => !isDone(h.today)).length;
  const app = () => usePhoneNav.getState().open({ t: 'app', instanceId });
  const press = useCallback(
    (h: HabitView) => {
      if (h.type === 'quantity') return openAmount(h.id);
      const done = !isDone(h.today);
      toggle(h);
      if (done && amount(h)) notify.success(`${h.name}: ${amount(h)}`, { id: 'ph-habit', duration: 5000, action: { label: 'Change', onClick: () => openAmount(h.id) } });
    },
    [toggle],
  );
  // An app with nothing in it says its first step, in its own place.
  if (!total)
    return (
      <Section>
        <AddHabitRow />
      </Section>
    );
  if (!due.length)
    return (
      <Section title="Habits" action={{ label: 'All', onPress: app }}>
        <p className="ph-today-line">None due today</p>
      </Section>
    );
  // Six names fit side by side at the standard text size only.
  const most = scale > 1.05 ? LINE : SIX;
  const folds = due.length > most && !all;
  const shown = folds ? due.slice(0, LINE - 1) : due;
  return (
    <section className="ph-section">
      <button type="button" className="ph-today-head" onClick={app}>
        <h2>Habits</h2>
        <span className="ph-section-note">{left ? `${left} left today` : 'All done today'}</span>
      </button>
      <div className="ph-habits" role="group" aria-label="Today’s habits" data-six={due.length === SIX && most === SIX ? '' : undefined}>
        {shown.map((h) => (
          <Key key={h.id} habit={h} onPress={press} />
        ))}
        {folds ? (
          <button
            type="button"
            className="ph-habit"
            data-more=""
            onClick={() => {
              opened = true;
              setAll(true);
            }}
            aria-label={`${due.length - shown.length} more habits`}
          >
            <span aria-hidden>
              <b>+{due.length - shown.length}</b>
            </span>
            <em aria-hidden>More</em>
          </button>
        ) : null}
      </div>
    </section>
  );
});
