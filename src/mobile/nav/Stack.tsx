/**
 * One tab's stack of screens (IPHONE.md §2.2, §7.1).
 *
 * Mounted: the root, the top two, and one that is leaving. Only the top one is painted at rest; the others keep their
 * state and scroll offset behind `visibility: hidden` and `inert`. Everything that moves is a transform on a whole
 * layer, so the compositor does the work:
 *   push        the new screen comes in from the right, the one below moves −28%   240 ms
 *   pop         the other way round                                                200 ms
 *   swipe back  starts within 24 px of the left edge and follows the finger with no delay; released past 35% of the
 *               width, or faster than 0.5 px/ms, it goes back, otherwise it returns
 * `touch-action: pan-y` on the scrollers (mobile.css) leaves sideways movement to us and scrolling to the browser, so no
 * listener ever holds up a scroll.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { watchRouteReady } from '@/app/routeReady';
import { motionMs, motionOutMs, REDUCED_FADE_MS } from '@/ui/motion/register';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';
import { glide, settleMs, Velocity } from '../kit/drag';
import { dismissKeyboard } from '../kit/keyboard';
import { RouteScreen } from './screens';
import { ScreenContext, type ScreenInfo } from './screenContext';
import { scrollKey } from './scrollMemory';
import { coversTabBar, phoneKey, type PhoneRoute, type TabId } from './routes';
import { usePhoneNav } from './store';

const PARALLAX = 28;
const EDGE = 24;
const COMMIT = 0.35;
const FLICK = 0.5;

const OFF = 'translate3d(100%, 0, 0)';
const HOME = 'translate3d(0, 0, 0)';
const UNDER = `translate3d(-${PARALLAX}%, 0, 0)`;

interface Entry {
  key: string;
  route: PhoneRoute;
  depth: number;
  /** It covers the tab bar, or a screen under it does: a screen opened from a note never brings the bar back. */
  over: boolean;
}
function entriesOf(tab: TabId, routes: PhoneRoute[]): Entry[] {
  let over = false;
  return routes.map((route, depth) => {
    over ||= depth > 0 && coversTabBar(route);
    return { key: scrollKey(tab, depth, route), route, depth, over };
  });
}

export const Stack = memo(function Stack({ tab, active }: { tab: TabId; active: boolean }) {
  const routes = usePhoneNav((s) => s.stacks[tab]);
  const entries = useMemo(() => entriesOf(tab, routes), [tab, routes]);
  const host = useRef<HTMLDivElement>(null);
  const layers = useRef(new Map<string, HTMLDivElement>());
  const stop = useRef<(() => void)[]>([]);

  // What changed since the last render decides what moves; the old top stays mounted while it leaves.
  const [seen, setSeen] = useState(entries);
  const [moving, setMoving] = useState<{ kind: 'push' | 'pop'; leaving: Entry | null } | null>(null);
  if (seen !== entries) {
    const { move } = usePhoneNav.getState();
    const was = seen[seen.length - 1];
    const now = entries[entries.length - 1];
    setSeen(entries);
    if (move.animate && active && was && now && was.key !== now.key) {
      const pop = entries.length < seen.length;
      setMoving({ kind: pop ? 'pop' : 'push', leaving: pop ? was : null });
    } else setMoving(null);
  }

  const n = entries.length;
  const shown = entries.filter((e) => e.depth === 0 || e.depth >= n - 2);
  if (moving?.leaving && !shown.some((e) => e.key === moving.leaving?.key)) shown.push(moving.leaving);
  const top = entries[n - 1];
  const below = entries[n - 2];

  useLayoutEffect(() => {
    const topEl = top && layers.current.get(top.key);
    for (const el of layers.current.values()) {
      el.style.transform = '';
      el.removeAttribute('data-peek');
    }
    if (!moving || !topEl) return;
    const reduced = isReducedMotion();
    const finish = () => setMoving(null);
    const other = moving.kind === 'push' ? below && layers.current.get(below.key) : moving.leaving && layers.current.get(moving.leaving.key);
    if (reduced) {
      const el = moving.kind === 'push' ? topEl : other;
      const a = el?.animate(moving.kind === 'push' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], { duration: REDUCED_FADE_MS });
      if (a) a.onfinish = finish;
      else finish();
      return () => a?.cancel();
    }
    const run =
      moving.kind === 'push'
        ? [other && glide(other, HOME, UNDER, motionMs('phonePush')), glide(topEl, OFF, HOME, motionMs('phonePush'), finish)]
        : [glide(topEl, UNDER, HOME, motionOutMs('phonePush')), other && glide(other, HOME, OFF, motionOutMs('phonePush'), finish)];
    stop.current = run.filter((f): f is () => void => !!f);
    return () => {
      for (const f of stop.current) f();
      stop.current = [];
    };
  }, [moving, top, below]);

  // Where the focus was on each screen, to give it back: a screen reader and a keyboard stay in step.
  const lastFocus = useRef(new Map<string, HTMLElement>());
  const topKey = top?.key;
  const first = useRef(true);
  useEffect(() => {
    if (!active || !topKey || moving) return;
    const layer = layers.current.get(topKey);
    if (first.current) {
      first.current = false;
      return;
    }
    if (!layer || layer.contains(document.activeElement)) return;
    const back = lastFocus.current.get(topKey);
    const target = back?.isConnected ? back : layer.querySelector<HTMLElement>('[data-ph-title]');
    target?.focus({ preventScroll: true });
  }, [active, topKey, moving]);

  useSwipeBack(host, active && n > 1 && !moving, () => (top && below ? { top: layers.current.get(top.key), under: layers.current.get(below.key) } : null));

  return (
    <div ref={host} className="ph-tab" data-active={active ? '' : undefined} inert={!active}>
      {shown.map((e) => {
        const isTop = e.key === top?.key;
        const leaving = e.key === moving?.leaving?.key;
        const under = e.key === below?.key && moving?.kind === 'push';
        return (
          <div
            key={e.key}
            ref={(el) => {
              if (el) layers.current.set(e.key, el);
              else layers.current.delete(e.key);
            }}
            className="ph-layer"
            data-state={isTop ? 'top' : leaving || under ? 'moving' : 'hidden'}
            data-over={e.over ? '' : undefined}
            data-pushed={e.depth > 0 ? '' : undefined}
            inert={!isTop}
            onFocusCapture={(ev) => lastFocus.current.set(e.key, ev.target as HTMLElement)}
          >
            <Layer entry={e} tab={tab} active={active && isTop} below={e.depth > 0 ? (entries[e.depth - 1]?.key ?? null) : null} />
          </div>
        );
      })}
    </div>
  );
});

const Layer = memo(function Layer({ entry, tab, active, below }: { entry: Entry; tab: TabId; active: boolean; below: string | null }) {
  const info = useMemo<ScreenInfo>(
    () => ({ active, root: entry.depth === 0, depth: entry.depth, tab, id: entry.key, below, bar: !entry.over }),
    [active, entry.depth, entry.key, entry.over, tab, below],
  );
  const ref = useRef<HTMLDivElement>(null);
  // The same signal the desktop gives when a route has its data and has painted: boot's idle work waits for the first.
  useEffect(() => watchRouteReady(ref.current, phoneKey(entry.route)), [entry.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ScreenContext.Provider value={info}>
      <div ref={ref} className="ph-layer-body">
        <RouteScreen route={entry.route} />
      </div>
    </ScreenContext.Provider>
  );
});

/** True when a sideways pan there belongs to something else (a wide table, a row of chips). */
function pansSideways(el: Element | null, host: HTMLElement): boolean {
  for (let e = el; e && e !== host; e = e.parentElement) {
    if (e.hasAttribute('data-no-swipe')) return true;
    if (e.scrollWidth > e.clientWidth + 1 && e.scrollLeft > 0) return true;
  }
  return false;
}

function useSwipeBack(host: React.RefObject<HTMLDivElement | null>, enabled: boolean, pair: () => { top?: HTMLDivElement; under?: HTMLDivElement } | null) {
  const live = useRef({ enabled, pair });
  live.current = { enabled, pair };
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let id: number | null = null;
    let x0 = 0;
    let y0 = 0;
    let width = 1;
    let claimed = false;
    let x = 0;
    let speed = new Velocity();
    let topEl: HTMLDivElement | undefined;
    let underEl: HTMLDivElement | undefined;

    const place = (v: number) => {
      if (topEl) topEl.style.transform = `translate3d(${v}px, 0, 0)`;
      if (underEl) underEl.style.transform = `translate3d(${(v / width - 1) * PARALLAX}%, 0, 0)`;
    };
    const down = (e: PointerEvent) => {
      if (id !== null || !live.current.enabled || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const box = el.getBoundingClientRect();
      if (e.clientX - box.left > EDGE || pansSideways(e.target as Element, el)) return;
      const p = live.current.pair();
      topEl = p?.top;
      underEl = p?.under;
      if (!topEl) return;
      id = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      width = box.width || 1;
      claimed = false;
      x = 0;
      speed = new Velocity();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      if (!claimed) {
        if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
          id = null;
          return;
        }
        if (dx < 3 || dx < Math.abs(dy)) return;
        claimed = true;
        el.setPointerCapture(e.pointerId);
        dismissKeyboard();
        underEl?.setAttribute('data-peek', '');
        topEl?.setAttribute('data-peek', '');
      }
      x = Math.max(0, dx);
      speed.add(x, e.timeStamp);
      place(x);
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      if (!claimed || !topEl) return;
      const v = e.type === 'pointercancel' ? 0 : speed.at(e.timeStamp);
      const go = e.type !== 'pointercancel' && v > -FLICK / 2 && (v > FLICK || x > width * COMMIT);
      const ms = settleMs('phoneSwipe', go ? width - x : x, v);
      const at = `translate3d(${x}px, 0, 0)`;
      const underAt = `translate3d(${(x / width - 1) * PARALLAX}%, 0, 0)`;
      if (underEl) glide(underEl, underAt, go ? HOME : UNDER, ms);
      glide(topEl, at, go ? OFF : HOME, ms, () => {
        if (go) usePhoneNav.getState().pop({ animate: false });
        else for (const l of [topEl, underEl]) {
          if (!l) continue;
          l.style.transform = '';
          l.removeAttribute('data-peek');
        }
      });
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
    };
  }, [host]);
}
