/**
 * A choice as people see it at rest (LOOK.md §2, §6): its word in ink with one small mark in its colour. A state has a
 * circle that fills as the work moves on (dotted, quarter, half, three quarters, full with a tick); anything else a dot.
 */
import { memo } from 'react';
import type { Property } from '@/backend/types';
import { hue } from '@/charts/hue';
import { cn } from '@/lib/cn';
import { NO_VALUE } from '../engine/group';
import { optionsOf, STATUS_GROUPS, type SelectOption } from '../engine/values';

const PIE = 3.25;

/** How full a state's circle is: 0 dotted, 1 done, else where it stands among the states in progress. */
export function statusFill(opt: Pick<SelectOption, 'id' | 'group'>, options: readonly SelectOption[]): number {
  const g = opt.group ?? 'todo';
  if (g === 'todo') return 0;
  if (g === 'complete') return 1;
  const doing = options.filter((o) => o.group === 'in_progress');
  return (doing.findIndex((o) => o.id === opt.id) + 1) / (doing.length + 1);
}

export function StatusCircle({ fill, color, off, size = 14 }: { fill: number; color: string; /** Closed without success (Lost, Cancelled): a cross, not a tick. */ off?: boolean; size?: number }) {
  const a = 2 * Math.PI * fill;
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" className="edb-state" style={{ ['--mark' as string]: color }} aria-hidden>
      {fill >= 1 ? (
        <>
          <circle cx="7" cy="7" r="6.25" fill="currentColor" />
          <path d={off ? 'M5 5l4 4M9 5l-4 4' : 'M4.4 7.2l1.8 1.8 3.4-3.7'} stroke="var(--bg-canvas)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.5" strokeDasharray={fill ? undefined : '1.4 2.05'} />
          {fill ? <path d={`M7 7V${7 - PIE}A${PIE} ${PIE} 0 ${fill > 0.5 ? 1 : 0} 1 ${7 + PIE * Math.sin(a)} ${7 - PIE * Math.cos(a)}Z`} fill="currentColor" /> : null}
        </>
      )}
    </svg>
  );
}

/** One option: its mark and its name. */
export const OptionMark = memo(function OptionMark({ prop, opt, strong }: { prop: Property; opt: SelectOption; strong?: boolean }) {
  return (
    <span className={cn('edb-opt', strong && 'is-strong')}>
      {prop.type === 'status' ? <StatusCircle fill={statusFill(opt, optionsOf(prop))} color={hue(opt.color)} off={opt.group === 'complete' && opt.color === 'red'} /> : <i style={{ ['--mark' as string]: hue(opt.color) }} aria-hidden />}
      <span className="truncate">{opt.name}</span>
    </span>
  );
});

/** The head of a group or a board column: the option it stands for, or its plain name. */
export function GroupLabel({ prop, group }: { prop: Property | undefined; group: { key: string; label: string; color?: string } }) {
  const opt = prop ? optionsOf(prop).find((o) => o.id === group.key) : undefined;
  if (prop && opt) return <OptionMark prop={prop} opt={opt} strong />;
  const state = prop?.type === 'status' ? STATUS_GROUPS.findIndex((g) => g.id === group.key) : -1;
  if (group.key === NO_VALUE) return <span className="edb-opt is-strong text-tertiary">{prop ? `No ${prop.name.toLowerCase()}` : group.label}</span>;
  return (
    <span className="edb-opt is-strong">
      {state >= 0 ? <StatusCircle fill={state / 2} color="var(--text-secondary)" /> : group.color ? <i style={{ ['--mark' as string]: hue(group.color) }} aria-hidden /> : null}
      <span className="truncate">{group.label}</span>
    </span>
  );
}
