/** How much of a habit was done: a number with a key on each side, and what the target is, with one
 * key for all of it. Zero takes the check-in back. */
import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import type { HabitView, Id } from '@/backend/types';
import { checkedIn } from '@/features/lifeapps/habits';
import { haptic, PhoneSheet } from '../kit';
import { parseAmountText } from '../kit/Fields';
import { useHabits, useHabitsApp, type Habits } from './data';
import './habits.css';

export default function HabitAmountSheet({ habitId, day, onClose }: { habitId: Id; /** `YYYY-MM-DD`; today when left out. */ day?: string; onClose(): void }) {
  const app = useHabits(useHabitsApp(), 0);
  const h = app.view?.habits.find((x) => x.id === habitId);
  // The view answers in a moment; the sheet comes up with it.
  return h ? <Amount h={h} app={app} day={day ?? app.today} onClose={onClose} /> : <PhoneSheet open={false} onClose={onClose}>{null}</PhoneSheet>;
}

/** One press of plus: a glass, five minutes, five hundred steps. */
export function stepOf(h: Pick<HabitView, 'target' | 'type'>): number {
  const t = h.target ?? 0;
  if (h.type === 'duration') return 5;
  if (t <= 20) return 1;
  const raw = t / 10;
  const size = 10 ** Math.floor(Math.log10(raw));
  return (raw / size >= 5 ? 5 : raw / size >= 2 ? 2 : 1) * size;
}

function Amount({ h, app, day, onClose }: { h: HabitView; app: Habits; day: string; onClose(): void }) {
  const [text, setText] = useState(() => (checkedIn(h.today) && day === app.today && h.today?.value !== null && h.today?.value !== undefined ? String(h.today.value) : ''));
  const step = stepOf(h);
  const value = Number(text.replace(',', '.')) || 0;
  const add = (n: number) => {
    haptic('tick');
    const next = Math.max(0, Math.round((value + n) * 100) / 100);
    setText(next ? String(next) : '');
  };
  const [was] = useState(text);
  const log = (n: number) => {
    app.logAmount(h, day, n);
    haptic('success');
    onClose();
  };
  const save = () => log(value);
  return (
    <PhoneSheet open onClose={onClose} title={h.name} primary={{ label: 'Save', onPress: save, disabled: !value && !was }}>
      <div className="ph-hab-amount">
        <button type="button" onClick={() => add(-step)} disabled={!value} aria-label={`${step} less`}>
          <Minus size={22} strokeWidth={1.75} aria-hidden />
        </button>
        <label>
          <input
            inputMode="decimal"
            value={text}
            placeholder="0"
            aria-label={`Amount${h.unit ? ` in ${h.unit}` : ''}`}
            enterKeyHint="done"
            onChange={(e) => {
              const next = parseAmountText(e.target.value, 2);
              if (next) setText(next.text);
            }}
            onKeyDown={(e) => e.key === 'Enter' && (value || was) && save()}
          />
          <span>{h.target ? `of ${h.target.toLocaleString()} ${h.unit}`.trim() : h.unit}</span>
        </label>
        <button type="button" onClick={() => add(step)} aria-label={`${step} more`}>
          <Plus size={22} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {h.target && value < h.target ? (
        <button type="button" className="ph-hab-all" onClick={() => log(h.target as number)}>
          {`All ${h.target.toLocaleString()} ${h.unit}`.trim()}
        </button>
      ) : null}
    </PhoneSheet>
  );
}
