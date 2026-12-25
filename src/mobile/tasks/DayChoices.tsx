/**
 * Which day, in place: Today, Tomorrow, Next week, Pick a day, No date. It opens under the line it changes (in the capture sheet
 * and in a task), so no second sheet comes up and the keyboard stays. "Pick a day" and the time are the iPhone's own
 * pickers, lying unseen over their keys.
 */
import type { ReactNode } from 'react';
import { clockText } from '@/features/calendar/clock';
import { localDay } from '@/features/lifeapps/cells';
import { haptic } from '../native';
import { dayLabel } from './dayWords';
import './tasks.css';

export interface DayChoicesProps {
  day: string | null;
  today: string;
  onDay(day: string | null): void;
  /** "15:00", or null for all day. Leave `onTime` out where there is no time to set. */
  time?: string | null;
  onTime?(time: string | null): void;
  /** "No date" is offered. */
  clearable?: boolean;
  /** More keys, after the days. */
  children?: ReactNode;
}

/** A press on a key must not take the keyboard away from the field above it. */
export const keepFocus = {
  onPointerDown: (e: React.PointerEvent) => {
    if (!(e.target as Element).closest('input, select')) e.preventDefault();
  },
  onMouseDown: (e: React.MouseEvent) => {
    if (!(e.target as Element).closest('input, select')) e.preventDefault();
  },
};

export function ChoiceKey({ label, on, onPress }: { label: string; on?: boolean; onPress(): void }) {
  return (
    <button
      type="button"
      className="ph-chip"
      role="radio"
      aria-checked={!!on}
      onClick={() => {
        haptic('tick');
        onPress();
      }}
    >
      {label}
    </button>
  );
}

/** A key that opens the iPhone's picker for a day, a time or one of a few names. */
export function PickerKey({ label, name, on, children }: { label: string; name: string; on?: boolean; children: (props: { className: string; 'aria-label': string }) => ReactNode }) {
  return (
    <span className="ph-chip ph-tasks-over" data-on={on ? '' : undefined}>
      <span aria-hidden>{label}</span>
      {children({ className: 'ph-tasks-native', 'aria-label': name })}
    </span>
  );
}

function shift(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
}

export function DayChoices({ day, today, onDay, time, onTime, clearable = true, children }: DayChoicesProps) {
  const tomorrow = shift(today, 1);
  // The same day as "next week" typed in a task.
  const week = shift(today, 7);
  const other = !!day && day !== today && day !== tomorrow && day !== week;
  return (
    <div className="ph-tasks-choices" role="radiogroup" aria-label="Day" {...keepFocus}>
      <ChoiceKey label="Today" on={day === today} onPress={() => onDay(today)} />
      <ChoiceKey label="Tomorrow" on={day === tomorrow} onPress={() => onDay(tomorrow)} />
      <ChoiceKey label="Next week" on={day === week} onPress={() => onDay(week)} />
      <PickerKey label={other && day ? dayLabel(day, today) : 'Pick a day'} name="Pick a day" on={other}>
        {(p) => <input {...p} type="date" value={day ?? ''} onChange={(e) => e.target.value && onDay(e.target.value)} />}
      </PickerKey>
      {onTime && day ? (
        <PickerKey label={time ? clockText(`${day}T${time}:00`) : 'Add a time'} name="Time" on={!!time}>
          {(p) => <input {...p} type="time" value={time ?? ''} onChange={(e) => onTime(e.target.value || null)} />}
        </PickerKey>
      ) : null}
      {onTime && time ? <ChoiceKey label="All day" onPress={() => onTime(null)} /> : null}
      {clearable ? <ChoiceKey label="No date" on={!day} onPress={() => onDay(null)} /> : null}
      {children}
    </div>
  );
}
