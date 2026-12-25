/**
 * One habit: today and yesterday to tick, the last thirty days, how it is going in words. Its settings, a rest day, pause
 * and delete are in More.
 */
import { useState } from 'react';
import { api } from '@/backend';
import type { HabitView, Id } from '@/backend/types';
import { write } from '@/features/lifeapps/cells';
import { checkedIn, couldYesterday, formOf, graceText, habitLine, isDone, isRest, scheduleLabel, wantsAmount, yesterdayEntry } from '@/features/lifeapps/habits';
import { addDays } from '@/features/lifeapps/tasks';
import { notify } from '@/stores/toasts';
import { undoable } from '@/stores/undo';
import { Check, Fact, haptic, MoreButton, openSheet, PhoneSheet, Row, Section, type MenuAction } from '../kit';
import { DAYS, markOf, streakWords, useHabits, useHabitsApp, type Habits } from './data';
import { HabitFormSheet } from './HabitForm';
import { Marks } from './Marks';
import { openAmount } from './open';
import { habitHue } from './tint';

export function HabitSheet({ habitId, onClose }: { habitId: Id; onClose(): void }) {
  const app = useHabits(useHabitsApp());
  const h = app.view?.habits.find((x) => x.id === habitId);
  // Paused or deleted from its own menu: the sheet leaves with what it last showed.
  const [last, setLast] = useState<HabitView | null>(null);
  if (h && h !== last) setLast(h);
  const shown = h ?? last;
  return shown ? <Body h={shown} app={app} onClose={onClose} /> : <PhoneSheet open={false} onClose={onClose}>{null}</PhoneSheet>;
}

function Body({ h, app, onClose }: { h: HabitView; app: Habits; onClose(): void }) {
  const { today, view, db } = app;
  const grace = view?.grace ?? 'never_miss_twice';
  const yesterday = addDays(today, -1);
  const was = yesterdayEntry(h);
  const amount = (day: string) => openAmount(h.id, day);
  const setActive = async (on: boolean) => {
    const p = db?.p('habit.active');
    if (!p) return;
    const put = (v: boolean) => api.db.rowsUpdate({ updates: [{ id: h.id, values: { [p.id]: write.check(v) } }] });
    try {
      await undoable({ label: 'Pause habit', do: () => put(on), undo: () => put(!on) }, { toast: `${h.name} paused` });
      onClose();
    } catch (e) {
      notify.fromError(e, 'Couldn’t pause the habit');
    }
  };
  const remove = async () => {
    try {
      await undoable({ label: 'Delete habit', do: () => api.db.rowsDelete({ ids: [h.id] }), undo: () => api.db.rowsRestore({ ids: [h.id] }) }, { toast: `${h.name} deleted` });
      haptic('warning');
      onClose();
    } catch (e) {
      notify.fromError(e, 'Couldn’t delete the habit');
    }
  };
  const more: MenuAction[] = [
    { label: 'Change this habit', onPress: () => openSheet((close) => <HabitFormSheet id={h.id} form={formOf(h)} onClose={close} />) },
    // Offered only where a rest day keeps the streak (the rule chosen when Habits was set up).
    ...(isRest(h.today) || (grace === 'skip_days' && !checkedIn(h.today)) ? [{ label: isRest(h.today) ? 'Take the rest day back' : 'Rest today', onPress: () => app.skip(h) }] : []),
    { label: 'Pause', onPress: () => void setActive(false) },
    { label: 'Delete', destructive: true, onPress: () => void remove() },
  ];
  const days = Array.from({ length: Math.min(DAYS, h.heat.length) }, (_, i) => markOf(h, h.heat.length - Math.min(DAYS, h.heat.length) + i, grace));
  const kept = days.filter((m) => m === 'done').length;
  const could = days.filter((m) => m !== 'off' && m !== 'rest' && m !== 'open').length;
  const best = streakWords(h, h.best);
  return (
    <PhoneSheet open onClose={onClose} title={h.name} action={<MoreButton label={`More for ${h.name}`} actions={more} />}>
      <Section>
        <Row leading={<Check checked={isDone(h.today)} onChange={() => app.toggle(h, today, h.today)} label={`${h.name}, today`} />} title="Today" detail={habitLine({ ...h, cue: '' }, h.today) || undefined} onPress={wantsAmount(h) ? () => amount(today) : undefined} />
        {couldYesterday(h) ? <Row leading={<Check checked={isDone(was)} onChange={() => app.toggle(h, yesterday, was)} label={`${h.name}, yesterday`} />} title="Yesterday" onPress={wantsAmount(h) ? () => amount(yesterday) : undefined} /> : null}
      </Section>
      <Section title="Last 30 days" note={could ? `${kept} of ${could}` : undefined}>
        <div className="ph-hab-month">
          <Marks marks={days} color={habitHue(h)} today={days.length - 1} label={`${kept} of ${could} days done`} />
        </div>
      </Section>
      <Section>
        <Fact label="How often" value={scheduleLabel(h)} />
        {h.schedule === 'x_per_week' ? <Fact label="This week" value={`${h.weekDone} of ${h.perWeek}`} /> : null}
        {h.cue ? <Fact label="When" value={h.cue} /> : null}
        <Fact label="Streak" value={h.streak ? `${streakWords(h)}${h.best > h.streak ? `, the best was ${best}` : h.best > 1 ? ', your best yet' : ''}` : h.best ? `None now, the best was ${best}` : 'Starts with your first day'} />
        <p className="ph-hab-grace">{graceText(grace, h.schedule === 'x_per_week')}</p>
      </Section>
    </PhoneSheet>
  );
}
