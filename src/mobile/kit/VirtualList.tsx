/**
 * Long lists: thousands of rows, at most 40 in the DOM (IPHONE.md §5.3). Rows have one height, so where a row is needs
 * no measuring; the list renders again only when the window has moved by a few rows.
 *
 *   const w = useRowWindow({ databaseId, viewId });
 *   <VirtualList count={w.total ?? 0} at={w.rowAt} keyOf={(r) => r.id} rowHeight={48} onRange={w.ensureRange} render={…} />
 */
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useScroller } from './scrollContext';
import { closeSwipedRow } from './SwipeRow';
import { useTypeScale } from './typeScale';

export interface VirtualListProps<T> {
  count: number;
  /** The item at a position, or undefined while its page loads (a quiet blank row is shown). */
  at(i: number): T | undefined;
  keyOf(t: T): string;
  /** At the standard text size: 48 for one line, 62 for two. It grows with Dynamic Type. */
  rowHeight: number;
  /** The rows on screen changed (load them). */
  onRange?(first: number, last: number): void;
  render(t: T, i: number): ReactNode;
  /** Scrolls away above the rows. */
  header?: ReactNode;
}

const MAX_ROWS = 40;
/** The window moves in steps, so most scroll events render nothing. */
const STEP = 4;

/** First and last row to render for a scroll position. Pure, for the test. */
export function windowFor(top: number, view: number, row: number, count: number): { first: number; last: number } {
  if (count === 0) return { first: 0, last: -1 };
  const seen = Math.ceil(view / row) + 1;
  const spare = Math.max(2, Math.floor((MAX_ROWS - STEP - seen) / 2));
  const from = Math.floor(Math.max(0, top) / row / STEP) * STEP;
  const first = Math.min(Math.max(0, from - spare), Math.max(0, count - 1));
  const last = Math.min(count - 1, first + Math.min(MAX_ROWS, seen + STEP + spare * 2) - 1);
  return { first, last };
}

export function VirtualList<T>({ count, at, keyOf, rowHeight, onRange, render, header }: VirtualListProps<T>) {
  const scroller = useScroller();
  const box = useRef<HTMLDivElement>(null);
  const scale = useTypeScale();
  const h = Math.round(rowHeight * Math.max(1, scale));
  const [win, setWin] = useState(() => windowFor(0, typeof window === 'undefined' ? 800 : window.innerHeight, h, count));

  const measure = useRef(() => {});
  measure.current = () => {
    const s = scroller.current;
    const b = box.current;
    if (!s || !b) return;
    const next = windowFor(s.scrollTop - offset.current, s.clientHeight, h, count);
    setWin((w) => (w.first === next.first && w.last === next.last ? w : next));
  };
  /** Where the rows start in the scroller: read when layout can have changed, never while scrolling. */
  const offset = useRef(0);

  useLayoutEffect(() => {
    const s = scroller.current;
    const b = box.current;
    if (!s || !b) return;
    offset.current = b.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop;
    measure.current();
  });

  useEffect(() => {
    const s = scroller.current;
    if (!s) return;
    const onScroll = () => {
      closeSwipedRow();
      measure.current();
    };
    s.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => measure.current());
    ro.observe(s);
    return () => {
      s.removeEventListener('scroll', onScroll);
      ro.disconnect();
    };
  }, [scroller]);

  const range = useRef(onRange);
  range.current = onRange;
  useEffect(() => {
    if (win.last >= win.first) range.current?.(win.first, win.last);
  }, [win.first, win.last]);

  const rows: ReactNode[] = [];
  for (let i = win.first; i <= Math.min(win.last, count - 1); i++) {
    const t = at(i);
    rows.push(<VRow key={t === undefined ? `#${i}` : keyOf(t)} item={t} i={i} h={h} count={count} render={render as (t: unknown, i: number) => ReactNode} />);
  }
  return (
    <>
      {header}
      <div ref={box} className="ph-vlist" role="list" style={tall(count * h)}>
        {rows}
      </div>
    </>
  );
}

/**
 * While the list scrolls only its window changes, so `render` and the items are the same objects and the rows that stay
 * are skipped: a step costs the four rows that come in, not all forty.
 */
const VRow = memo(function VRow({ item, i, h, count, render }: { item: unknown; i: number; h: number; count: number; render: (t: unknown, i: number) => ReactNode }) {
  return (
    <div className="ph-vrow" role="listitem" aria-setsize={count} aria-posinset={i + 1} style={place(i * h, h)}>
      {item === undefined ? <span className="ph-vblank" aria-hidden /> : render(item, i)}
    </div>
  );
});

const place = (top: number, height: number) => ({ transform: `translateY(${top}px)`, height });
const tall = (height: number) => ({ height });
