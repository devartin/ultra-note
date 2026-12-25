/**
 * The kit on one screen, for browser previews only: `/?seed=demo&phone=1#/lifeapps/kit`. No other build contains it
 * (nav/screens.tsx). Playwright drives rows, sheets, fields and a long list on it.
 */
import { BookOpen, Check as Done, Dumbbell, Footprints, GlassWater, Settings, Sunrise, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  actionSheet,
  AddFields,
  AmountField,
  Check,
  ChipRow,
  DateField,
  Fact,
  HabitCheck,
  MoreRow,
  openSheet,
  PhoneSheet,
  Row,
  Screen,
  Section,
  SelectField,
  SwitchRow,
  TextField,
  VirtualList,
} from '../kit';

const ROWS = Array.from({ length: 2000 }, (_, i) => ({ id: `r${i}`, title: `Row ${i + 1}` }));
const TASKS = ['Finalize homepage copy with Maya', 'Review case-study drafts', 'Book dentist check-up', 'Send invoice to Acme Bakery'];

function DemoSheet({ onClose }: { onClose(): void }) {
  const [title, setTitle] = useState('Book dentist check-up');
  const [date, setDate] = useState('2026-11-27');
  const [list, setList] = useState<'next' | 'later'>('next');
  const [amount, setAmount] = useState('');
  const [on, setOn] = useState(true);
  return (
    <PhoneSheet open onClose={onClose} title="Task" area="doing" detents={['medium', 'large']} guard={() => title === 'changed'} primary={{ label: 'Save', onPress: onClose }}>
      <TextField label="Title" value={title} onChange={setTitle} />
      <DateField label="Due" value={date} onChange={setDate} />
      <SelectField
        label="List"
        value={list}
        onChange={setList}
        options={[
          { value: 'next', label: 'Next' },
          { value: 'later', label: 'Someday' },
        ]}
      />
      <AmountField label="Amount" symbol="$" value={amount} onChange={setAmount} />
      <SwitchRow label="Remind me" checked={on} onChange={setOn} />
      <Fact label="Budget" value="$48,000" why="Worked out from other details" />
      <Fact label="Company" value="Acme Bakery and Coffee Roasters, Lisbon" onPress={onClose} />
      <AddFields
        items={[
          { label: 'Priority', onAdd: () => undefined },
          { label: 'Repeat', onAdd: () => undefined },
          { label: 'Reminder', onAdd: () => undefined },
        ]}
      />
      {Array.from({ length: 12 }, (_, i) => (
        <Row key={i} title={`Line ${i + 1}`} />
      ))}
    </PhoneSheet>
  );
}

export default function Demo() {
  const [done, setDone] = useState<string[]>([]);
  const [log, setLog] = useState('nothing yet');
  const [chip, setChip] = useState<'inbox' | 'next' | 'scheduled' | 'waiting' | 'someday' | 'done'>('next');
  const [habits, setHabits] = useState<string[]>(['Read', 'Water']);
  return (
    <Screen
      title="Kit"
      large
      area="doing"
      subtitle="2 late, 3 due today"
      actions={[{ icon: Settings, label: 'Settings', onPress: () => actionSheet({ title: 'Delete this page?', message: 'You can restore it from Trash.', actions: [{ label: 'Delete', destructive: true, icon: Trash2, onPress: () => setLog('deleted') }], note: 'On your Mac: import, rules' }) }]}
      onPullSearch={() => setLog('search')}
    >
      <ChipRow
        label="List"
        value={chip}
        onChange={setChip}
        options={[
          { value: 'inbox', label: 'Inbox' },
          { value: 'next', label: 'Next', count: 5 },
          { value: 'scheduled', label: 'Scheduled' },
          { value: 'waiting', label: 'Waiting' },
          { value: 'someday', label: 'Someday' },
          { value: 'done', label: 'Done' },
        ]}
      />
      <p id="demo-log" className="ph-sub">
        {log}
      </p>
      <Section title="To do" note="2 late" action={{ label: 'All', onPress: () => setLog('all') }}>
        {TASKS.map((t, i) => (
          <Row
            key={t}
            leading={<Check checked={done.includes(t)} onChange={(v) => setDone((d) => (v ? [...d, t] : d.filter((x) => x !== t)))} label={t} />}
            title={t}
            current={i === 1}
            detail={i === 2 ? '5 days late' : i === 1 ? 'until 11:15' : '9:30 AM'}
            detailTone={i === 2 ? 'now' : undefined}
            struck={done.includes(t)}
            onPress={() => openSheet((close) => <DemoSheet onClose={close} />)}
            leadingSwipe={{ label: 'Done', icon: Done, onAction: () => setLog(`done ${i}`) }}
            trailingSwipe={[
              { label: 'Tomorrow', icon: Sunrise, onAction: () => setLog(`tomorrow ${i}`) },
              { label: 'Delete', icon: Trash2, tone: 'danger', onAction: () => setLog(`delete ${i}`) },
            ]}
          />
        ))}
        <MoreRow onPress={() => setLog('more')}>6 more</MoreRow>
      </Section>
      <Section title="Habits">
        <div className="ph-habits">
          {[
            { n: 'Walk', i: Footprints, c: 'amber' as const },
            { n: 'Read', i: BookOpen, c: 'green' as const },
            { n: 'Strength', i: Dumbbell, c: 'coral' as const },
            { n: 'Water', i: GlassWater, c: 'blue' as const },
          ].map(({ n, i, c }) => (
            <HabitCheck key={n} icon={i} name={n} color={c} checked={habits.includes(n)} onPress={() => setHabits((h) => (h.includes(n) ? h.filter((x) => x !== n) : [...h, n]))} />
          ))}
        </div>
      </Section>
      <Section title="Two thousand rows">
        <VirtualList count={ROWS.length} at={(i) => ROWS[i]} keyOf={(r) => r.id} rowHeight={50} render={(r) => <Row title={r.title} onPress={() => setLog(r.title)} />} />
      </Section>
    </Screen>
  );
}
