/**
 * A row that slides sideways to its actions (IPHONE.md §7.1): right for the one leading action, left for up to two
 * trailing ones. Past 60% of the width the first action runs by itself, with a tick when that is reached. One row is
 * open at a time; a touch anywhere else closes it. It starts after 10 px of sideways travel and never within 24 px of
 * the left edge, which is swipe back. The buttons are in the DOM only while a finger needs them.
 *
 * No action may live only here: `Row` also offers them in a More menu (press and hold, and for VoiceOver a button).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { swallowDragClick } from '@/lib/swallowClick';
import { haptic } from '../native';
import { glide, settleMs, Velocity } from './drag';
import { Icon, type IconComponent } from './icon';

export interface SwipeAction {
  label: string;
  icon: IconComponent;
  tone?: 'ink' | 'danger';
  onAction(): void;
}

const WIDE = 76;
const START = 10;
const EDGE = 24;
const FULL = 0.6;
const FLICK = 0.4;
const x3 = (v: number) => `translate3d(${v}px, 0, 0)`;

let closeOpen: (() => void) | null = null;
/** Close the row that is open, if one is (scrolling, leaving a screen). */
export const closeSwipedRow = (): void => closeOpen?.();

export function SwipeRow({ leading, trailing, children }: { leading?: SwipeAction; trailing?: SwipeAction[]; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<'lead' | 'trail' | null>(null);
  const [full, setFull] = useState(false);
  const live = useRef({ leading, trailing });
  live.current = { leading, trailing };
  const at = useRef(0);

  const rest = useCallback((v: number, speed = 0) => {
    const el = body.current;
    if (!el) return;
    const from = at.current;
    at.current = v;
    if (v === 0 && closeOpen === closeRef.current) closeOpen = null;
    glide(el, x3(from), x3(v), settleMs('phoneSwipe', v - from, speed), () => {
      if (v !== 0) return;
      el.style.transform = '';
      setSide(null);
      setFull(false);
    });
  }, []);
  const closeRef = useRef(() => rest(0));

  const run = useCallback(
    (a: SwipeAction) => {
      rest(0);
      a.onAction();
    },
    [rest],
  );

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let id: number | null = null;
    let x0 = 0;
    let y0 = 0;
    let base = 0;
    let width = 1;
    let claimed = false;
    let armed = false;
    let speed = new Velocity();
    const closeThis = closeRef.current;

    const reveal = () => (at.current > 0 ? WIDE : WIDE * (live.current.trailing?.length ?? 0));
    const down = (e: PointerEvent) => {
      if (id !== null || !e.isPrimary || e.clientX <= EDGE || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if ((e.target as Element).closest('.ph-swipe-acts')) return;
      id = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      base = at.current;
      claimed = false;
      armed = false;
      speed = new Velocity();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      if (!claimed) {
        if (Math.abs(dy) > START && Math.abs(dy) > Math.abs(dx)) {
          id = null;
          if (base) closeThis();
          return;
        }
        if (Math.abs(dx) < START || Math.abs(dx) < Math.abs(dy)) return;
        const can = base !== 0 || (dx > 0 ? !!live.current.leading : !!live.current.trailing?.length);
        if (!can) {
          id = null;
          return;
        }
        claimed = true;
        x0 = e.clientX;
        width = el.offsetWidth || 1;
        el.setPointerCapture(e.pointerId);
        if (closeOpen && closeOpen !== closeThis) closeOpen();
        setSide((base || dx) > 0 ? 'lead' : 'trail');
        window.getSelection()?.removeAllRanges();
      }
      let v = base + e.clientX - x0;
      const s = live.current;
      if (v > 0 && (!s.leading || base < 0)) v = Math.sqrt(v);
      if (v < 0 && (!s.trailing?.length || base > 0)) v = -Math.sqrt(-v);
      at.current = v;
      speed.add(v, e.timeStamp);
      if (body.current) body.current.style.transform = x3(v);
      const now = Math.abs(v) > width * FULL;
      if (now !== armed) {
        armed = now;
        setFull(now);
        if (now) haptic('tick');
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      if (!claimed) return;
      const v = speed.at(e.timeStamp);
      const lead = at.current > 0;
      const s = live.current;
      const first = lead ? s.leading : s.trailing?.[0];
      if (e.type !== 'pointercancel' && armed && first) {
        // Off to the side, then the list does the rest; a row that stays comes back.
        const el2 = body.current;
        const from = at.current;
        const to = lead ? width : -width;
        at.current = to;
        if (el2)
          glide(el2, x3(from), x3(to), settleMs('phoneSwipe', to - from, v), () => {
            first.onAction();
            requestAnimationFrame(() => el2.isConnected && rest(0));
          });
        return;
      }
      const open = reveal();
      const stay = e.type !== 'pointercancel' && open > 0 && (Math.abs(at.current) > open / 2 || (lead ? v > FLICK : v < -FLICK)) && !(lead ? v < -FLICK : v > FLICK);
      if (stay) closeOpen = closeThis;
      rest(stay ? (lead ? open : -open) : 0, v);
    };
    // A touch somewhere else puts an open row back, and does nothing else (as in Mail).
    const outside = (e: PointerEvent) => {
      if (closeOpen !== closeThis || el.contains(e.target as Node)) return;
      closeThis();
      window.addEventListener('pointerup', swallowDragClick, { once: true, capture: true });
    };
    // A tap on the row itself while it is open closes it and does nothing else.
    const click = (e: MouseEvent) => {
      if (at.current === 0 || (e.target as Element).closest('.ph-swipe-acts')) return;
      e.preventDefault();
      e.stopPropagation();
      closeThis();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('click', click, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      if (closeOpen === closeThis) closeOpen = null;
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('click', click, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [rest]);

  const acts = side === 'lead' ? (leading ? [leading] : []) : side === 'trail' ? (trailing ?? []).slice(0, 2) : [];
  return (
    <div ref={host} className="ph-swipe">
      {side ? (
        <div className="ph-swipe-acts" data-side={side} data-full={full ? '' : undefined}>
          {(side === 'trail' ? [...acts].reverse() : acts).map((a) => (
            <button key={a.label} type="button" data-tone={a.tone ?? 'ink'} data-first={a === acts[0] ? '' : undefined} onClick={() => run(a)}>
              <Icon icon={a.icon} />
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div ref={body} className="ph-swipe-body">
        {children}
      </div>
    </div>
  );
}
