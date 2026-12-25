/**
 * Every phone screen (IPHONE.md §2.2, LOOK.md): a 44 pt nav bar under the status bar, the large title in the scroll
 * content, the content, and an optional footer that rides on the keyboard.
 *
 *   <Screen title="Tasks" area="doing" subtitle="2 late, 3 due today" actions={[{ icon: Plus, label: 'New task', onPress }]}>
 *     <Section>…</Section>
 *   </Screen>
 *
 * The large title is on by default for a tab's first screen. When it scrolls away, the small one fades in and the bar
 * gets its hairline (an IntersectionObserver, so scrolling runs no layout). `hero` puts your own lockup in its place
 * (Today's date); `title` is still what the bar and Back say.
 */
import { ChevronLeft } from 'lucide-react';
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { Icon, type IconComponent } from './icon';
import { onTabToTop, usePhoneNav } from '../nav/store';
import { screenTitle, setScreenTitle, useScreen } from '../nav/screenContext';
import { rememberScroll, scrollFor } from '../nav/scrollMemory';
import { dismissKeyboard, keyboardOpen, primeKeyboard } from './keyboard';
import { ScrollContext } from './scrollContext';
import { glide, settleMs } from './drag';
import { haptic } from '../native';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';

export interface NavAction {
  /** Without an icon the label itself is the button ("Edit", "Done"). */
  icon?: IconComponent;
  label: string;
  onPress(): void;
  disabled?: boolean;
}

export type Area = 'writing' | 'money' | 'doing';

export interface ScreenProps {
  title: string;
  /** No longer drawn: places have no colour (LOOK.md §1). Leave it out of new screens. */
  area?: Area;
  /** Large title. Default: on a tab's first screen. */
  large?: boolean;
  /** The one useful sentence under the title. */
  subtitle?: ReactNode;
  /** Your own title block in place of the large title. */
  hero?: ReactNode;
  /** Quiet words at the left of the bar in place of the centred title: the date, on Today. Only on a tab's first screen. */
  lead?: ReactNode;
  /** At most two. */
  actions?: NavAction[];
  /** Data is still loading: a quiet word for screen readers, and boot waits for it. */
  busy?: boolean;
  /** Pull the content down 64 pt and let go. */
  onPullSearch?: () => void;
  /** Stays at the bottom, above the keyboard while it is up. */
  footer?: ReactNode;
  scrollRef?: Ref<HTMLDivElement>;
  /** Dragging the content down puts the keyboard away. Default true; a document editor turns it off. */
  dismissOnDrag?: boolean;
  /** Replaces Back (a screen with something unsaved). */
  onBack?: () => void;
  children?: ReactNode;
}

const PULL = 64;
/** WebKit on the iPhone stretches the content by itself; other engines get the same picture from a transform. */
const RUBBER = typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none');

export function Screen({ title, area, large, subtitle, hero, lead, actions, busy, onPullSearch, footer, scrollRef, dismissOnDrag = true, onBack, children }: ScreenProps) {
  const info = useScreen();
  const big = large ?? info.root;
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  useImperativeHandle(scrollRef, () => scroller.current as HTMLDivElement, []);
  if (title && info.id) setScreenTitle(info.id, title);

  // Where this screen was scrolled to, before deeper screens took its place. Content may still be loading.
  useLayoutEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    const want = scrollFor(info.id);
    if (!el || !inner || !want) return;
    const place = () => {
      el.scrollTop = want;
      return el.scrollTop >= want - 1;
    };
    if (place()) return;
    const ro = new ResizeObserver(() => place() && ro.disconnect());
    ro.observe(inner);
    const stop = () => ro.disconnect();
    el.addEventListener('touchstart', stop, { once: true, passive: true });
    return () => {
      stop();
      el.removeEventListener('touchstart', stop);
    };
  }, [info.id]);

  useEffect(() => {
    const el = scroller.current;
    const host = root.current;
    const top = el?.querySelector('.ph-edge');
    const head = el?.querySelector('.ph-head');
    if (!el || !host || !top) return;
    const onScroll = () => rememberScroll(info.id, el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });
    const io = new IntersectionObserver(
      (list) => {
        for (const e of list) host.toggleAttribute(e.target === top ? 'data-scrolled' : 'data-collapsed', !e.isIntersecting && e.boundingClientRect.top < (e.rootBounds?.bottom ?? 0));
      },
      { root: el },
    );
    io.observe(top);
    if (head) io.observe(head);
    return () => {
      el.removeEventListener('scroll', onScroll);
      io.disconnect();
    };
  }, [info.id, big, !!hero]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stack.tsx puts the focus on the title of a pushed screen. When that was the placeholder of a chunk still loading, the
  // real screen takes the focus over, so a screen reader does not fall back to the top of the page.
  useEffect(() => {
    if (!info.active || info.root || (document.activeElement && document.activeElement !== document.body)) return;
    root.current?.querySelector<HTMLElement>('[data-ph-title]')?.focus({ preventScroll: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The selected tab pressed again at its root: back to the top.
  useEffect(() => {
    if (!info.root) return;
    return onTabToTop((tab) => {
      if (tab === info.tab) scroller.current?.scrollTo({ top: 0, behavior: isReducedMotion() ? 'auto' : 'smooth' });
    });
  }, [info.root, info.tab]);

  const pull = useRef(onPullSearch);
  pull.current = onPullSearch;
  const pulls = !!onPullSearch;
  useEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner || (!pulls && !dismissOnDrag)) return;
    let y0: number | null = null;
    let at = 0;
    let armed = false;
    const show = (v: number) => {
      at = v;
      if (!RUBBER) inner.style.transform = v ? `translate3d(0, ${v}px, 0)` : '';
      if (hint.current) hint.current.style.opacity = String(Math.min(1, v / PULL));
      if (v >= PULL === armed) return;
      armed = v >= PULL;
      hint.current?.toggleAttribute('data-armed', armed);
      if (armed) haptic('tick');
    };
    const start = (e: TouchEvent) => {
      y0 = e.touches.length === 1 ? e.touches[0].clientY : null;
    };
    const move = (e: TouchEvent) => {
      if (y0 === null) return;
      const dy = e.touches[0].clientY - y0;
      if (dismissOnDrag && dy > 12 && keyboardOpen()) dismissKeyboard();
      if (!pulls) return;
      if (dy <= 0 || el.scrollTop > 0) {
        if (at) show(0);
        if (el.scrollTop > 0) y0 = e.touches[0].clientY;
        return;
      }
      // The browser's own stretch when it says so, else the finger, damped the way it would.
      show(el.scrollTop < 0 ? -el.scrollTop : dy * 0.5);
    };
    const end = () => {
      y0 = null;
      if (!at) return;
      const from = at;
      const go = armed;
      show(0);
      if (!RUBBER) glide(inner, `translate3d(0, ${from}px, 0)`, 'translate3d(0, 0, 0)', settleMs('phoneSwipe', from, 0), () => (inner.style.transform = ''));
      if (!go) return;
      primeKeyboard();
      pull.current?.();
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [pulls, dismissOnDrag]);

  const goBack = useCallback(() => usePhoneNav.getState().pop(), []);
  const from = screenTitle(info.below);
  const led = info.root && lead !== undefined;

  return (
    <div ref={root} className="ph-screen" data-area={area} data-large={big ? '' : undefined} data-bar={info.bar ? '' : undefined} aria-busy={busy || undefined}>
      <header className="ph-nav" data-lead={led ? '' : undefined}>
        <div className="ph-nav-side">
          {led ? <span className="ph-nav-lead">{lead}</span> : null}
          {info.root ? null : (
            <button type="button" className="ph-back" onClick={onBack ?? goBack} aria-label={from ? `Back to ${from}` : 'Back'}>
              <ChevronLeft size={24} strokeWidth={1.75} aria-hidden />
              <span>{from || 'Back'}</span>
            </button>
          )}
        </div>
        {led ? null : big ? (
          <span className="ph-nav-title" aria-hidden>
            {title}
          </span>
        ) : (
          <h1 className="ph-nav-title" data-ph-title="" tabIndex={-1}>
            {title}
          </h1>
        )}
        <div className="ph-nav-side" data-end="">
          {actions?.map((a) => (
            <NavButton key={a.label} {...a} />
          ))}
        </div>
      </header>
      <div ref={scroller} className="ph-scroll" data-ph-scroll="">
        <div ref={content} className="ph-content">
          <span className="ph-edge" aria-hidden />
          {pulls ? (
            <div ref={hint} className="ph-pull" aria-hidden>
              Search
            </div>
          ) : null}
          {big ? (
            <div className="ph-head">
              {hero ?? null}
              <h1 className={hero ? 'ph-sr' : 'ph-large'} data-ph-title="" tabIndex={-1}>
                {title}
              </h1>
            </div>
          ) : null}
          {subtitle ? <div className="ph-sub">{subtitle}</div> : null}
          <ScrollContext.Provider value={scroller}>{children}</ScrollContext.Provider>
        </div>
      </div>
      {footer ? <div className="ph-footer">{footer}</div> : null}
    </div>
  );
}

function NavButton({ icon, label, onPress, disabled }: NavAction) {
  return icon ? (
    <button type="button" className="ph-icon" onClick={onPress} disabled={disabled} aria-label={label}>
      <Icon icon={icon} />
    </button>
  ) : (
    <button type="button" className="ph-text-btn" onClick={onPress} disabled={disabled}>
      {label}
    </button>
  );
}

/** What a screen looks like for the moment its code is loading: the bar and the title, nothing that pretends. */
export function ScreenSkeleton({ title }: { title: string }) {
  return <Screen title={title} busy />;
}
