/**
 * The days to choose from: one week at rest, the month when it is open. A finger drags to the week or month beside it; the
 * neighbours are drawn only while it does. Small marks under a day are the colours of what is planned on it.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { dayText } from '@/lib/dates';
import { haptic } from '../native';
import { glide, settleMs, Velocity } from '../kit/drag';
import type { ContentColor } from '../kit/Check';
import { page, weekOf, weeksOf, type WeekStart } from './model';
import './ph-calendar.css';

/** The colour of a calendar, or the quiet mark of a day that only holds tasks. */
export type DayColor = ContentColor | 'quiet';

export interface DaysProps {
  day: string;
  today: string;
  weekStart: WeekStart;
  /** The whole month. */
  open: boolean;
  colors: ReadonlyMap<string, readonly DayColor[]>;
  onDay(day: string): void;
  onOpen(open: boolean): void;
}

const START = 10;
/** The left edge belongs to swipe back. */
const EDGE = 24;
const FLICK = 0.35;
const x3 = (v: number) => `translate3d(${v}px, 0, 0)`;

export function Days(p: DaysProps) {
  const { day, today, weekStart, open, onDay, onOpen } = p;
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const unit = open ? 'month' : 'week';
  const live = useRef({ day, today, unit, onDay, onOpen, open } as const);
  (live as { current: unknown }).current = { day, today, unit, onDay, onOpen, open };

  const turn = useCallback((dir: -1 | 1) => {
    const s = live.current;
    s.onDay(page(s.day, dir, s.unit as 'week' | 'month', s.today));
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let from: { x: number; y: number } | null = null;
    let axis: 'x' | 'y' | null = null;
    let at = 0;
    let v = new Velocity();
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      from = e.touches.length === 1 && t.clientX > EDGE ? { x: t.clientX, y: t.clientY } : null;
      axis = null;
      at = 0;
      v = new Velocity();
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const dx = e.touches[0].clientX - from.x;
      const dy = e.touches[0].clientY - from.y;
      if (!axis) {
        if (Math.hypot(dx, dy) < START) return;
        axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (axis === 'x') setDragging(true);
      }
      if (axis === 'y') {
        // Pulled down: the whole month. Pushed up: one week again.
        if ((dy > 24 && !live.current.open) || (dy < -24 && live.current.open)) {
          live.current.onOpen(dy > 0);
          haptic('press');
          from = null;
        }
        e.preventDefault();
        return;
      }
      e.preventDefault();
      at = dx;
      v.add(dx);
      if (track.current) track.current.style.transform = x3(dx);
    };
    const end = () => {
      const was = axis;
      from = null;
      axis = null;
      if (was !== 'x' || !track.current) return;
      const w = el.clientWidth;
      const speed = v.at();
      const dir = Math.abs(speed) > FLICK && Math.sign(speed) === Math.sign(at) ? -Math.sign(at) : Math.abs(at) > w * 0.35 ? -Math.sign(at) : 0;
      const to = -dir * w;
      glide(track.current, x3(at), x3(to), settleMs('phoneSwipe', to - at, speed), () => {
        if (track.current) track.current.style.transform = '';
        setDragging(false);
        if (dir) {
          haptic('tick');
          turn(dir as -1 | 1);
        }
      });
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [turn]);

  const beside = (dir: -1 | 1) => page(day, dir, unit, today);
  const letters = weekOf(day, weekStart).map((d) => dayText(d, { weekday: 'narrow' }));
  return (
    <div className="ph-cal-days" ref={box}>
      <div className="ph-cal-letters" aria-hidden>
        {letters.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
      <div className="ph-cal-track" ref={track}>
        {dragging ? <Grid {...p} day={beside(-1)} chosen={null} side={-1} /> : null}
        <Grid {...p} chosen={day} />
        {dragging ? <Grid {...p} day={beside(1)} chosen={null} side={1} /> : null}
      </div>
    </div>
  );
}

const Grid = memo(function Grid({ day, today, weekStart, open, colors, onDay, chosen, side }: DaysProps & { chosen: string | null; side?: -1 | 1 }) {
  const weeks = open ? weeksOf(day, weekStart) : [weekOf(day, weekStart)];
  const month = day.slice(0, 7);
  return (
    <div className="ph-cal-grid" data-side={side} role={side ? undefined : 'group'} aria-label={side ? undefined : 'Days'} aria-hidden={side ? true : undefined}>
      {weeks.flat().map((d) => {
        const marks = colors.get(d) ?? [];
        return (
          <button
            key={d}
            type="button"
            className="ph-cal-day"
            tabIndex={side ? -1 : undefined}
            aria-pressed={d === chosen}
            aria-current={d === today ? 'date' : undefined}
            aria-label={`${dayText(d, { weekday: 'long', month: 'long', day: 'numeric' })}${marks[0] === 'quiet' ? ', has tasks' : marks.length ? ', has plans' : ''}`}
            data-out={open && !d.startsWith(month) ? '' : undefined}
            onClick={() => onDay(d)}
          >
            <span>{Number(d.slice(8))}</span>
            <i aria-hidden>
              {marks.map((c) => (
                <u key={c} data-color={c} />
              ))}
            </i>
          </button>
        );
      })}
    </div>
  );
});

/** What stands under the days moves with them when the month opens or folds, instead of jumping. */
export function useGlideWith(open: boolean): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const top = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = el.offsetTop;
    const was = top.current;
    top.current = now;
    if (was === null || was === now) return;
    glide(el, `translate3d(0, ${was - now}px, 0)`, 'translate3d(0, 0, 0)', settleMs('phoneSwipe', was - now, 0), () => (el.style.transform = ''));
  }, [open]);
  return ref;
}
