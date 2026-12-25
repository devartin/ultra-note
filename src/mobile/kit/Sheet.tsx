/**
 * A sheet for quick, finishable things: capture, one task, one transaction, a picker (IPHONE.md §2.2).
 *
 *   openSheet((close) => (
 *     <PhoneSheet open onClose={close} title="Reminder" detents={['medium', 'large']} primary={{ label: 'Save', onPress }}>
 *       …
 *     </PhoneSheet>
 *   ))
 *
 * Detents: `fit` its content, `medium` 55% of the screen, `large` up to the status bar. Drag the top, or the content
 * once it is scrolled to its top, between them; past the lowest it closes. The panel keeps the height of its largest
 * detent and only ever moves by transform; the footer is moved back by the same amount, so the main button stays at the
 * bottom of the screen the whole way. Layout runs once, when it has settled.
 */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { motionMs, motionOutMs } from '@/ui/motion/register';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';
import { haptic } from '../native';
import { glide, settleMs, Velocity } from './drag';
import { rememberFocus } from './focus';
import { dismissKeyboard, keyboardHeight, useKeyboard } from './keyboard';
import { actionSheet, sheetShown } from './overlays';
import { PhoneButton } from './PhoneButton';
import { ScrollContext } from './scrollContext';

export type Detent = 'fit' | 'medium' | 'large';

export interface PhoneSheetProps {
  open: boolean;
  onClose(): void;
  title?: string;
  /** The square of the thing the sheet is about, before its title. */
  mark?: ReactNode;
  /** Its name for a screen reader when it has no title of its own (the content starts with one). */
  label?: string;
  /** Lowest first; it opens at the first. Default `['fit']`. */
  detents?: Detent[];
  /** The one main button, at the bottom, above the keyboard. */
  primary?: { label: string; onPress(): void; disabled?: boolean; busy?: boolean };
  /** At the right of the title: one quiet thing ("Edit", a More icon button). */
  action?: ReactNode;
  /** True when closing would lose something typed: it asks first. */
  guard?: () => boolean;
  /** Above the primary button, or in its place. */
  footer?: ReactNode;
  /** No longer drawn: places have no colour (LOOK.md §1). Leave it out of new sheets. */
  area?: 'writing' | 'money' | 'doing';
  children: ReactNode;
}

/** Set by PhoneHost around a sheet from `openSheet`: it is told to leave, and says when it has. */
export const HostedContext = createContext<{ closing: boolean; gone(): void } | null>(null);

const MEDIUM = 0.55;
const FLICK = 0.5;
const y = (v: number) => `translate3d(0, ${v}px, 0)`;

export function PhoneSheet(props: PhoneSheetProps) {
  const host = useContext(HostedContext);
  const open = props.open && !host?.closing;
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  if (!mounted) return null;
  return createPortal(
    <Panel
      {...props}
      open={open}
      onGone={() => {
        setMounted(false);
        host?.gone();
      }}
    />,
    document.body,
  );
}

function Panel({ open, onClose, onGone, title, mark, label, detents = ['fit'], primary, action, guard, footer, area, children }: PhoneSheetProps & { onGone(): void }) {
  const titleId = useId();
  const kb = useKeyboard();
  const [returnFocus] = useState(rememberFocus);
  const scrim = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  /** How far down from its full height the panel sits now. */
  const at = useRef(0);
  const detent = useRef<Detent>(detents[0]);
  const stop = useRef<(() => void) | null>(null);
  const live = useRef({ onClose, onGone, guard, detents });
  live.current = { onClose, onGone, guard, detents };
  const tallest = detents[detents.length - 1];

  /** Far enough down to be gone: past the space the keyboard leaves too. */
  const full = () => (panel.current?.offsetHeight ?? 0) + keyboardHeight();
  /** The offset of a detent: 0 at the tallest. */
  const offsetOf = useCallback((d: Detent): number => {
    const p = panel.current;
    if (!p || d === live.current.detents[live.current.detents.length - 1]) return 0;
    const h = p.offsetHeight;
    if (d === 'medium') return Math.max(0, h - Math.round(window.innerHeight * MEDIUM));
    if (d === 'large') return 0;
    const chrome = h - (body.current?.clientHeight ?? 0);
    return Math.max(0, h - chrome - (inner.current?.offsetHeight ?? 0));
  }, []);

  const paint = useCallback((v: number) => {
    at.current = v;
    if (panel.current) panel.current.style.transform = y(v);
    const rest = Math.max(0, ...live.current.detents.map(offsetOf));
    // Above the lowest detent the footer stays at the bottom of the screen; below it, it leaves with the panel.
    if (foot.current) foot.current.style.transform = y(-Math.min(v, rest));
    if (scrim.current) scrim.current.style.opacity = String(1 - Math.max(0, v - rest) / Math.max(1, full() - rest));
  }, [offsetOf]);

  /** Everything the content must stay clear of at this detent, once it has settled. */
  const settle = useCallback((v: number) => {
    body.current?.style.setProperty('--ph-hidden', `${v}px`);
  }, []);

  const moveTo = useCallback(
    (v: number, ms: number, done?: () => void) => {
      stop.current?.();
      const from = at.current;
      const rest = Math.max(0, ...live.current.detents.map(offsetOf));
      if (v < from) settle(v);
      const p = panel.current;
      if (!p) return;
      const stops = [
        glide(p, y(from), y(v), ms, () => {
          at.current = v;
          settle(v);
          done?.();
        }),
      ];
      if (foot.current) stops.push(glide(foot.current, y(-Math.min(from, rest)), y(-Math.min(v, rest)), ms));
      const s = scrim.current;
      if (s) {
        const o = (x: number) => String(1 - Math.max(0, x - rest) / Math.max(1, full() - rest));
        s.style.opacity = o(v);
        // motion: phoneSheet
        if (ms) s.animate([{ opacity: o(from) }, { opacity: o(v) }], { duration: ms });
      }
      at.current = v;
      stop.current = () => {
        for (const f of stops) f();
        // Where it was stopped, so the finger takes it from there.
        const m = new DOMMatrixReadOnly(getComputedStyle(p).transform);
        paint(m.m42);
        stop.current = null;
      };
    },
    [offsetOf, paint, settle],
  );

  const close = useCallback(() => {
    if (!live.current.guard?.()) return live.current.onClose();
    // Back to where it was while the question is up.
    moveTo(offsetOf(detent.current), motionMs('phoneSheet', isReducedMotion()));
    actionSheet({ title: 'Discard what you typed?', actions: [{ label: 'Discard', destructive: true, onPress: () => live.current.onClose() }], cancelLabel: 'Keep editing' });
  }, [moveTo, offsetOf]);

  // Esc on a connected keyboard, also when what had the focus is gone: the sheet on top closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || (document.activeElement && document.activeElement !== document.body)) return;
      const top = [...document.querySelectorAll('.ph-sheet[data-open]')].pop();
      if (top && top === panel.current?.closest('.ph-sheet')) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  // In and out. `open` false plays the exit from wherever the finger left it.
  useLayoutEffect(() => {
    const p = panel.current;
    if (!p) return;
    const reduced = isReducedMotion();
    if (open) {
      sheetShown(1);
      const to = offsetOf(detent.current);
      at.current = full();
      moveTo(to, motionMs('phoneSheet', reduced));
      return () => sheetShown(-1);
    }
    moveTo(full(), motionOutMs('phoneSheet', reduced), () => {
      live.current.onGone();
      returnFocus();
    });
    return undefined;
  }, [open, moveTo, offsetOf, returnFocus]);

  // The first field that asks for the focus gets it; otherwise the sheet itself, for screen readers.
  useEffect(() => {
    if (open && panel.current && !panel.current.contains(document.activeElement)) panel.current.focus({ preventScroll: true });
  }, [open]);

  // The keyboard moved the bottom of the screen (CSS); slide there instead of jumping.
  const lift = useRef(kb.height);
  useLayoutEffect(() => {
    const d = lift.current - kb.height;
    lift.current = kb.height;
    const p = panel.current;
    if (!d || !open || !p) return;
    const to = offsetOf(detent.current);
    paint(to);
    settle(to);
    const ms = motionMs('phoneSheet', isReducedMotion());
    // motion: phoneSheet
    if (ms) p.animate([{ transform: y(to - d) }, { transform: y(to) }], { duration: ms, easing: 'ease-out' });
  }, [kb.height, open, offsetOf, paint, settle]);

  // Content that grows or shrinks a `fit` detent under a taller one.
  useEffect(() => {
    if (!open || !inner.current || detents.length < 2) return;
    const ro = new ResizeObserver(() => {
      if (stop.current && at.current !== offsetOf(detent.current)) return;
      const to = offsetOf(detent.current);
      paint(to);
      settle(to);
    });
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, [open, detents.length, offsetOf, paint, settle]);

  useSheetDrag(panel, body, {
    start: () => stop.current?.(),
    from: () => at.current,
    canRise: () => at.current > 0.5,
    paint,
    release(v) {
      const stops = live.current.detents.map((d) => ({ d, o: offsetOf(d) })).sort((a, b) => a.o - b.o);
      const low = stops[stops.length - 1];
      const now = at.current;
      const past = now - low.o;
      if (past > 0 && (v > FLICK || past > (full() - low.o) * 0.35)) return close();
      let next = stops.reduce((a, b) => (Math.abs(b.o - now) < Math.abs(a.o - now) ? b : a));
      if (v > FLICK) next = stops.find((s) => s.o > now + 1) ?? low;
      else if (v < -FLICK) next = [...stops].reverse().find((s) => s.o < now - 1) ?? stops[0];
      if (next.d !== detent.current) haptic('press');
      detent.current = next.d;
      if (next.o > now) dismissKeyboard();
      moveTo(next.o, Math.max(settleMs('phoneSwipe', next.o - now, v), 0));
    },
  });

  return (
    <div className="ph-sheet" data-open={open ? '' : undefined} data-area={area} inert={!open}>
      <div ref={scrim} className="ph-scrim" onClick={close} aria-hidden />
      <div
        ref={panel}
        className="ph-panel"
        data-size={tallest}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : label}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          close();
        }}
      >
        <div className="ph-grab" aria-hidden />
        {title || action ? (
          <header className="ph-sheet-head">
            <h2 id={titleId} className="ph-sheet-title">
              {mark}
              {title}
            </h2>
            {action}
          </header>
        ) : null}
        <div ref={body} className="ph-sheet-body" data-ph-scroll="">
          <div ref={inner} className="ph-sheet-inner">
            <ScrollContext.Provider value={body}>{children}</ScrollContext.Provider>
          </div>
        </div>
        {footer || primary ? (
          <div ref={foot} className="ph-sheet-foot">
            {footer}
            {primary ? (
              <PhoneButton onPress={primary.onPress} disabled={primary.disabled} busy={primary.busy}>
                {primary.label}
              </PhoneButton>
            ) : null}
          </div>
        ) : null}
        <button type="button" className="ph-sr" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

interface DragTarget {
  start(): void;
  from(): number;
  /** The panel is below its full height, so an upward drag moves it instead of scrolling. */
  canRise(): boolean;
  paint(v: number): void;
  release(velocity: number): void;
}

/**
 * Touch events with `preventDefault` on the first move, because the content scrolls the same way the sheet moves: the
 * choice between the two is made once per gesture. Only sheets do this; screens never hold up a scroll.
 */
function useSheetDrag(panel: React.RefObject<HTMLDivElement | null>, body: React.RefObject<HTMLDivElement | null>, target: DragTarget) {
  const live = useRef(target);
  live.current = target;
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    let y0 = 0;
    let x0 = 0;
    let base = 0;
    let mode: 'idle' | 'maybe' | 'drag' | 'scroll' = 'idle';
    let speed = new Velocity();
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        mode = mode === 'drag' ? 'drag' : 'idle';
        return;
      }
      y0 = e.touches[0].clientY;
      x0 = e.touches[0].clientX;
      mode = 'maybe';
    };
    const move = (e: TouchEvent) => {
      if (mode === 'idle' || mode === 'scroll') return;
      const t = e.touches[0];
      const dy = t.clientY - y0;
      if (mode === 'maybe') {
        const dx = t.clientX - x0;
        if (Math.abs(dy) < 4 && Math.abs(dx) < 4) return;
        const inBody = !!body.current?.contains(e.target as Node);
        const scrollable = !!body.current && body.current.scrollHeight > body.current.clientHeight + 1;
        const atTop = (body.current?.scrollTop ?? 0) <= 0;
        const mine = Math.abs(dy) >= Math.abs(dx) && (!inBody || !scrollable || (dy > 0 && atTop) || (dy < 0 && live.current.canRise()));
        if (!mine) {
          mode = 'scroll';
          return;
        }
        mode = 'drag';
        live.current.start();
        base = live.current.from();
        y0 = t.clientY;
        speed = new Velocity();
      }
      if (e.cancelable) e.preventDefault();
      const v = base + t.clientY - y0;
      speed.add(t.clientY);
      // Past the top it gives a little, like paper held at an edge.
      live.current.paint(v >= 0 ? v : -Math.sqrt(-v));
    };
    const end = () => {
      if (mode === 'drag') live.current.release(speed.at());
      mode = 'idle';
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [panel, body]);
}
