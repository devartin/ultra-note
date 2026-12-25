/**
 * Habits (calm plan §3): check in. One list in the order of the day; each row is the habit's key, its name with this week
 * under it, and the streak. The name opens the amount, the last thirty days and its settings. Parts of the day are named
 * from nine habits on.
 */
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import type { HabitView, Id } from '@/backend/types';
import { habitLine, isDone, TIME_LABEL, TIMES } from '@/features/lifeapps/habits';
import { getWeekStart } from '@/lib/dates';
import { notify } from '@/stores/toasts';
import { actionSheet, Empty, openSheet, Row, RowsLoading, Screen, Section } from '../kit';
import { usePhoneNav } from '../nav/store';
import { useScreen } from '../nav/screenContext';
import { inDayOrder, streakLine, useHabits, weekMarks, type Habits } from './data';
import { HabitKey } from './HabitKey';
import { HabitSheet } from './HabitSheet';
import { Marks } from './Marks';
import { addHabit, openAmount } from './open';
import { habitHue } from './tint';
import './habits.css';

/** From this many on the list has headings. */
const GROUPS = 9;

export default function HabitsScreen({ instanceId }: { instanceId: Id }) {
  const app = useHabits(instanceId);
  const { root } = useScreen();
  const { view, db, missing } = app;
  const [weekStart] = useState(getWeekStart);
  if (missing)
    return (
      <Screen title="Habits" large>
        <Empty title="Your habits are missing" body="The list of habits or its check-ins were deleted or moved to Trash." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }) }} />
      </Screen>
    );
  const all = inDayOrder(view?.habits ?? []);
  const due = all.filter((h) => h.due);
  const rest = all.filter((h) => !h.due);
  const left = due.filter((h) => !isDone(h.today)).length;
  const row = (h: HabitView) => <HabitRow key={h.id} h={h} app={app} weekStart={weekStart} />;
  const subtitle = !view ? undefined : !all.length ? undefined : !due.length ? 'None due today' : left ? `${left} left today` : 'All done today';
  return (
    <Screen
      title="Habits"
      large
      subtitle={subtitle}
      actions={
        all.length
          ? [
              {
                icon: Ellipsis,
                label: 'More',
                onPress: () =>
                  actionSheet({
                    actions: [
                      { label: 'Add a habit', onPress: addHabit },
                      ...(db ? [{ label: 'All habits, also paused ones', onPress: () => usePhoneNav.getState().open({ t: 'db', id: db.id }) }] : []),
                    ],
                    note: 'On your Mac: charts, long history, tune up',
                  }),
              },
            ]
          : undefined
      }
      onPullSearch={root ? () => usePhoneNav.getState().open({ t: 'search' }) : undefined}
      busy={!view}
    >
      {!view ? (
        <RowsLoading count={6} />
      ) : !all.length ? (
        <Empty title="No habits yet" body="Pick something small to do most days. You tick it here and on Today." action={{ label: 'Add a habit', onPress: addHabit }} />
      ) : (
        <div className="ph-hab-list">
          {due.length < GROUPS ? (
            due.length ? <Section>{due.map(row)}</Section> : null
          ) : (
            TIMES.filter((t) => due.some((h) => h.time === t)).map((t) => (
              <Section key={t} title={TIME_LABEL[t]}>
                {due.filter((h) => h.time === t).map(row)}
              </Section>
            ))
          )}
          {rest.length ? <Section title="Not due today">{rest.map(row)}</Section> : null}
        </div>
      )}
    </Screen>
  );
}

function HabitRow({ h, app, weekStart }: { h: HabitView; app: Habits; weekStart: number }) {
  const { today, toggle } = app;
  const dow = (new Date(`${today}T12:00:00`).getDay() - weekStart + 7) % 7;
  const press = () => {
    if (h.type === 'quantity') return openAmount(h.id);
    const done = !isDone(h.today);
    toggle(h, today, h.today);
    const amount = habitLine({ ...h, schedule: 'daily', cue: '' }, null);
    if (done && amount) notify.success(`${h.name}: ${amount}`, { id: 'ph-habit', duration: 5000, action: { label: 'Change', onClick: () => openAmount(h.id) } });
  };
  const marks = weekMarks(h, today, weekStart, app.view?.grace);
  const n = marks.filter((m) => m === 'done').length;
  return (
    <Row
      leading={<HabitKey habit={h} onPress={press} />}
      title={h.name}
      label={h.name}
      meta={<Marks marks={marks} color={habitHue(h)} today={dow} label={`${n} done this week`} />}
      detail={streakLine(h) || undefined}
      onPress={() => openSheet((close) => <HabitSheet habitId={h.id} onClose={close} />)}
    />
  );
}
