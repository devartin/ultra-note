/** The dropdown list under a cell: the choices, filtered by what is typed. The keyboard stays in the cell (cellList.ts). */
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import type { ListState } from './cellList';

/** Rows drawn at once; typing finds the others. */
const DRAWN = 200;

export function CellListPop({ anchor, state, onPick, onHover }: { anchor: RefObject<HTMLElement | null>; state: ListState; onPick: (value: string) => void; onHover: (index: number) => void }) {
  const [pos, setPos] = useState<Record<'--x' | '--top' | '--bottom' | '--w' | '--h', string> | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  useLayoutEffect(() => {
    if (!state.open) return;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 12;
      const up = below < 160 && r.top > below;
      const width = Math.min(360, Math.max(180, r.width));
      setPos({
        '--x': `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`,
        '--w': `${width}px`,
        '--h': `${Math.min(280, up ? r.top - 12 : below)}px`,
        '--top': up ? 'auto' : `${r.bottom + 4}px`,
        '--bottom': up ? `${window.innerHeight - r.top + 4}px` : 'auto',
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor, state.open]);
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [state.index, pos]);
  if (!state.open || !pos) return null;
  const more = state.shown.length - DRAWN;
  return createPortal(
    <ul ref={listRef} className="emp-cell-list" role="listbox" aria-label="Choices" style={pos as CSSProperties} onMouseDown={(e) => e.preventDefault()}>
      {state.shown.slice(0, DRAWN).map((v, i) => (
        <li key={v} role="option" aria-selected={i === state.index} className={cn('emp-cell-list-row', i === state.index && 'is-active')} onMouseMove={() => i !== state.index && onHover(i)} onClick={() => onPick(v)}>
          {v}
        </li>
      ))}
      {more > 0 ? <li className="emp-cell-list-note">{more.toLocaleString()} more. Type to find them.</li> : null}
    </ul>,
    document.body,
  );
}
