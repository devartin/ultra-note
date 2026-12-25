/**
 * The two ways to tick something off (docs/design/LOOK.md §6): a 22 px circle for tasks, a 56 px key with its icon for
 * habits. A key stands proud until it is done, then it stays down with its icon filled in the habit's colour. Both answer
 * at once with a tick you feel, and both have a target of at least 44 pt.
 */
import { memo } from 'react';
import { haptic } from '../native';
import { Icon, type IconComponent } from './icon';

export interface CheckProps {
  checked: boolean;
  onChange(v: boolean): void;
  /** What is ticked, in words: the task's title. */
  label: string;
  disabled?: boolean;
}

const press = (v: boolean, onChange: (v: boolean) => void) => () => {
  if (!v) haptic('tick');
  onChange(!v);
};

export const Check = memo(function Check({ checked, onChange, label, disabled }: CheckProps) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} disabled={disabled} className="ph-check" onClick={press(checked, onChange)}>
      <span aria-hidden>
        <svg viewBox="0 0 22 22" width={22} height={22} fill="none">
          <path pathLength={1} d="M6.6 11.4l3 3 5.8-6.4" />
        </svg>
      </span>
    </button>
  );
});

/** The seven colours a person's own things can have (LOOK.md §2). */
export type ContentColor = 'blue' | 'teal' | 'green' | 'amber' | 'coral' | 'rose' | 'slate';

export interface HabitCheckProps {
  /** Null: the first letter of the name stands in. */
  icon: IconComponent | null;
  name: string;
  checked: boolean;
  onPress(): void;
  /** The habit's own colour, the same one everywhere it appears. */
  color?: ContentColor;
  /** Said after the name: "3 of 8 glasses". */
  note?: string;
  /** Begun, not done ("2 of 8"): the key still stands, its icon in the habit's colour, and this is said under the name. */
  part?: string;
  /** The key alone, 44 px: the name stands beside it. */
  compact?: boolean;
}

export const HabitCheck = memo(function HabitCheck({ icon, name, checked, onPress, color, note, part, compact }: HabitCheckProps) {
  return (
    <button type="button" aria-pressed={part ? 'mixed' : checked} aria-label={[name, part ?? note].filter(Boolean).join(', ')} className="ph-habit" data-color={color} data-compact={compact ? '' : undefined} onClick={press(checked, onPress)}>
      <span aria-hidden>
        {icon ? <Icon icon={icon} size={22} /> : <b>{[...name.trim()][0]?.toUpperCase()}</b>}
      </span>
      {compact ? null : (
        <em aria-hidden data-part={part ? '' : undefined}>
          {name}
          {part ? <small>{part}</small> : null}
        </em>
      )}
    </button>
  );
});
