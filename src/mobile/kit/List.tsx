/**
 * Sections and rows (IPHONE.md §7.1, docs/design/LOOK.md §5 and §6).
 *
 *   <Section title="Today" note="5 left" action={{ label: 'All', onPress }}>
 *     <Row leading={<Check …/>} title="Finalize homepage copy" detail="9:30 AM" onPress={open} />
 *   </Section>
 *
 * At most two things beside a row's title (`detail` on the right, `meta` under it), and neither repeats what the
 * section already says. Swipe actions are also in the row's More menu: press and hold, or its VoiceOver button.
 */
import { ChevronRight, Ellipsis } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { swallowDragClick } from '@/lib/swallowClick';
import { haptic } from '../native';
import type { ContentColor } from './Check';
import { actionSheet } from './overlays';
import { SwipeRow, type SwipeAction } from './SwipeRow';
import type { IconComponent } from './icon';

export type { SwipeAction } from './SwipeRow';

export interface SectionProps {
  title?: string;
  /** The square of the thing the section is about, before its title. */
  mark?: ContentColor;
  /** Quiet: a count that matters, or a summary. At the right, or after the title when there is an action. */
  note?: ReactNode;
  /** One text action at the right. */
  action?: { label: string; onPress(): void };
  children: ReactNode;
}

export function Section({ title, mark, note, action, children }: SectionProps) {
  return (
    <section className="ph-section" data-plain={title ? undefined : ''} data-action={action ? '' : undefined}>
      {title ? (
        <header className="ph-section-head">
          <h2>
            {mark ? <Mark color={mark} /> : null}
            {title}
          </h2>
          {note ? <span className="ph-section-note">{note}</span> : null}
          {action ? (
            <button type="button" className="ph-link" onClick={action.onPress} aria-label={`${action.label}, ${title}`}>
              {action.label}
            </button>
          ) : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** The square in a thing's own colour, where a task has its circle: an event, a category. Decoration; the row says it in words. */
export function Mark({ color }: { color?: ContentColor }) {
  return <i className="ph-mark" data-color={color ?? 'slate'} aria-hidden />;
}

/** "6 more": opens the rest in place or goes to the full list. */
export function MoreRow({ children, onPress }: { children: ReactNode; onPress(): void }) {
  return (
    <button type="button" className="ph-more" onClick={onPress}>
      {children}
    </button>
  );
}

export interface MenuAction {
  label: string;
  icon?: IconComponent;
  destructive?: boolean;
  onPress(): void;
}

export interface RowProps {
  title: ReactNode;
  /** Under the title, quiet, one line. */
  meta?: ReactNode;
  /** At the right, quiet: a time, an amount. */
  detail?: ReactNode;
  /** `now`: late or over (coral). Never decoration. */
  detailTone?: 'now';
  /** What is happening now: the one raised row of the list. */
  current?: boolean;
  /** A check, or a 20 px icon (`<Icon icon={…} />`). */
  leading?: ReactNode;
  /** A control at the right. */
  trailing?: ReactNode;
  /** It goes somewhere (a push), as opposed to a sheet. */
  chevron?: boolean;
  /** Done: struck through and quiet. */
  struck?: boolean;
  onPress?(): void;
  leadingSwipe?: SwipeAction;
  trailingSwipe?: SwipeAction[];
  /** More for the press-and-hold menu, after the swipe actions and before what deletes. */
  menu?: MenuAction[];
  /** The row's name in words, when `title` is not a string. */
  label?: string;
}

/** Press and hold. */
const HOLD_MS = 450;

export function Row({ title, meta, detail, detailTone, current, leading, trailing, chevron, struck, onPress, leadingSwipe, trailingSwipe, menu, label }: RowProps) {
  const name = label ?? (typeof title === 'string' ? title : undefined);
  const swipes: MenuAction[] = [leadingSwipe, ...(trailingSwipe ?? [])].filter((a): a is SwipeAction => !!a).map((a) => ({ label: a.label, icon: a.icon, destructive: a.tone === 'danger', onPress: a.onAction }));
  // What deletes stands last.
  const more: MenuAction[] = [...swipes.filter((a) => !a.destructive), ...(menu ?? []), ...swipes.filter((a) => a.destructive)];
  const openMore = () => actionSheet({ title: name, actions: more });
  const hold = useHold(more.length ? openMore : undefined);
  const main = (
    <>
      <span className="ph-row-text">
        <span className="ph-row-title">
          <span>{title}</span>
        </span>
        {meta ? <span className="ph-row-meta">{meta}</span> : null}
      </span>
      {detail !== undefined && detail !== null ? (
        <span className="ph-row-detail" data-tone={detailTone}>
          {detail}
        </span>
      ) : null}
      {chevron ? <ChevronRight className="ph-row-chevron" size={16} strokeWidth={2} aria-hidden /> : null}
    </>
  );
  const row = (
    <div className="ph-row" data-two={meta ? '' : undefined} data-struck={struck ? '' : undefined} data-current={current ? '' : undefined} data-lead={leading ? '' : undefined} {...hold}>
      {leading ? <span className="ph-row-lead">{leading}</span> : null}
      {onPress ? (
        <button type="button" className="ph-row-main" onClick={onPress} aria-label={label}>
          {main}
        </button>
      ) : (
        <div className="ph-row-main">{main}</div>
      )}
      {trailing ? <span className="ph-row-trail">{trailing}</span> : null}
      {more.length ? (
        <button type="button" className="ph-sr" onClick={openMore}>
          {name ? `More for ${name}` : 'More'}
        </button>
      ) : null}
    </div>
  );
  if (!leadingSwipe && !trailingSwipe?.length) return row;
  return (
    <SwipeRow leading={leadingSwipe} trailing={trailingSwipe}>
      {row}
    </SwipeRow>
  );
}

/** Press and hold for 450 ms without moving. The click that would follow is dropped. */
export function useHold(run: (() => void) | undefined) {
  const s = useRef<{ t: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  if (!run) return {};
  const stop = () => {
    if (s.current) clearTimeout(s.current.t);
    s.current = null;
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      stop();
      s.current = {
        x: e.clientX,
        y: e.clientY,
        t: setTimeout(() => {
          s.current = null;
          haptic('press');
          window.addEventListener('pointerup', swallowDragClick, { once: true, capture: true });
          run();
        }, HOLD_MS),
      };
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (s.current && Math.hypot(e.clientX - s.current.x, e.clientY - s.current.y) > 8) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}

/** A quiet icon button that opens a More menu; for the nav bar use a `NavAction` with `Ellipsis`. */
export function MoreButton({ label = 'More', actions, note }: { label?: string; actions: MenuAction[]; note?: string }) {
  return (
    <button type="button" className="ph-icon" aria-label={label} onClick={() => actionSheet({ actions, note })}>
      <Ellipsis size={20} strokeWidth={1.75} aria-hidden />
    </button>
  );
}
