/**
 * Formula assist popup shared by the cell editor and the formula bar: function / name autocomplete while typing an
 * identifier, otherwise signature help for the call around the caret. Rendered in a portal, anchored to the editor.
 */
import { AnimatePresence, m } from 'motion/react';
import { FunctionSquare, Tag } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { SheetFunctionInfo } from '@/backend/types';
import { cn } from '@/lib/cn';
import { GlideHighlight } from '@/ui/GlideHighlight';
import { Kbd } from '@/ui/Kbd';
import { transitions } from '@/ui/motion/presets';
import { callAt, cachedFunctions, completionAt, loadFunctions, rankFunctions } from './formula';
import { FunctionHelp } from './FunctionHelp';

export interface AssistItem {
  kind: 'fn' | 'name';
  name: string;
  info?: SheetFunctionInfo;
}

export interface AssistState {
  items: AssistItem[];
  index: number;
  ctx: { start: number; end: number; prefix: string } | null;
  call: { info: SheetFunctionInfo; argIndex: number } | null;
  /** The text and caret this state was worked out for (the last render's). */
  text?: string | null;
  caret?: number;
  /** The state for the editor's text as it is now: keys can come faster than renders (a fast typist, a key burst),
   *  and a key must act on what was typed, not on the list shown for an earlier prefix (r3-x-studioflake). */
  at?: (text: string, caret: number) => AssistState;
}

/** Computes completions / call help for text + caret. `dismissed` hides the list for one prefix (Esc). */
export function useAssist(text: string | null, caret: number, names: { name: string }[]): [AssistState, (i: number) => void, (dismiss: boolean) => void] {
  const [fns, setFns] = useState<SheetFunctionInfo[] | null>(() => cachedFunctions());
  const [index, setIndex] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);
  useEffect(() => {
    if (fns || text === null || !text.startsWith('=')) return;
    let live = true;
    void loadFunctions()
      .then((list) => live && setFns(list))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [fns, text]);
  const state = useMemo<AssistState>(() => {
    const work = (t: string | null, at: number, pick: number): AssistState => {
      if (t === null || !t.startsWith('=') || !fns) return { items: [], index: 0, ctx: null, call: null, text: t, caret: at };
      const ctx = completionAt(t, at);
      const key = ctx ? `${ctx.start}:${ctx.prefix}` : null;
      const items = ctx && key !== dismissedAt ? rankFunctions(fns, ctx.prefix, names) : [];
      const call = callAt(t, at);
      const info = call ? fns.find((f) => f.name === call.name) : undefined;
      return { items, index: Math.min(pick, Math.max(0, items.length - 1)), ctx, call: info && call ? { info, argIndex: call.argIndex } : null, text: t, caret: at };
    };
    const shown = work(text, caret, index);
    // Another text: the picked row only carries over when the prefix is the same one.
    shown.at = (t, at) => {
      if (t === text && at === caret) return shown;
      const next = work(t, at, 0);
      if (next.ctx && shown.ctx && next.ctx.start === shown.ctx.start && next.ctx.prefix === shown.ctx.prefix) next.index = Math.min(shown.index, Math.max(0, next.items.length - 1));
      return next;
    };
    return shown;
  }, [text, caret, fns, names, index, dismissedAt]);
  useEffect(() => setIndex(0), [state.ctx?.prefix]);
  // Esc closes the list for this formula, not for the next one that begins with the same letters.
  useEffect(() => {
    if (text === null) setDismissedAt(null);
  }, [text]);
  const dismiss = (on: boolean) => setDismissedAt(on && state.ctx ? `${state.ctx.start}:${state.ctx.prefix}` : null);
  return [state, setIndex, dismiss];
}

/** Applies a completion to the text. */
export function acceptCompletion(text: string, st: AssistState, item: AssistItem): { text: string; caret: number } {
  const ctx = st.ctx!;
  const insert = item.kind === 'fn' ? `${item.name}(` : item.name;
  const after = text.slice(ctx.end);
  const skipParen = item.kind === 'fn' && after.startsWith('(');
  const next = text.slice(0, ctx.start) + insert + (skipParen ? after.slice(1) : after);
  return { text: next, caret: ctx.start + insert.length };
}

export interface FormulaAssistProps {
  anchor: RefObject<HTMLElement | null>;
  state: AssistState;
  open: boolean;
  onPick: (item: AssistItem) => void;
  onHover: (i: number) => void;
}

/** The keys of the list are shown the first five times it opens on this computer; by then the hands know them. */
const HINTS = 'emp.sheet.assistHints';
function useKeyHints(open: boolean): boolean {
  const [show, setShow] = useState(true);
  useEffect(() => {
    if (!open) return;
    try {
      const seen = Number(window.localStorage.getItem(HINTS) ?? 0) || 0;
      setShow(seen < 5);
      if (seen < 5) window.localStorage.setItem(HINTS, String(seen + 1));
    } catch {
      /* storage blocked: the hints stay */
    }
  }, [open]);
  return show;
}

export function FormulaAssist({ anchor, state, open, onPick, onHover }: FormulaAssistProps) {
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean; maxH: number } | null>(null);
  const showList = open && state.items.length > 0;
  const showHelp = open && !showList && !!state.call;
  useLayoutEffect(() => {
    if (!showList && !showHelp) return;
    const el = anchor.current;
    if (!el) return;
    const place = () => {
      const r = el.getBoundingClientRect();
      const below = window.innerHeight - r.bottom;
      // The list, the help under it and the keys: about 400px (the help alone: 240).
      const above = below < (showList ? 400 : 240) && r.top > below;
      setPos({ left: Math.min(Math.max(8, r.left), window.innerWidth - 380), top: above ? r.top - 6 : r.bottom + 6, above, maxH: Math.max(160, (above ? r.top : below) - 24) });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [anchor, showList, showHelp, state.ctx?.start, state.call?.info.name]);
  const hints = useKeyHints(showList);
  if (typeof document === 'undefined') return null;
  const active = state.items[state.index];
  return createPortal(
    <AnimatePresence>
      {(showList || showHelp) && pos ? (
        <m.div
          key={showList ? 'list' : `help-${state.call?.info.name}`}
          className="emp-fa"
          style={pos.above ? { left: pos.left, bottom: window.innerHeight - pos.top, transformOrigin: 'bottom left' } : { left: pos.left, top: pos.top, transformOrigin: 'top left' }}
          // Opened by typing a formula (register keyboardOverlay, C0): present at its first frame, in place; it
          // leaves with an 80ms fade.
          initial={false}
          exit={{ opacity: 0, transition: transitions.menuOut }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {showList ? (
            <div className="emp-fa-list-wrap layer-1">
              <ul className="emp-fa-list" role="listbox" aria-label="Functions" style={{ maxHeight: Math.max(120, Math.min(pos.maxH - 170, 300)) }}>
                <GlideHighlight selector='[aria-selected="true"]' tone="ghost" attributes={['aria-selected']} />
                {state.items.map((it, i) => (
                  <li
                    key={`${it.kind}:${it.name}`}
                    role="option"
                    aria-selected={i === state.index}
                    className={cn('emp-fa-item', i === state.index && 'is-active')}
                    onMouseEnter={() => onHover(i)}
                    onClick={() => onPick(it)}
                  >
                    {it.kind === 'fn' ? <FunctionSquare size={14} aria-hidden /> : <Tag size={14} aria-hidden />}
                    <span className="emp-fa-name">
                      <b>{it.name.slice(0, state.ctx?.prefix.length ?? 0)}</b>
                      {it.name.slice(state.ctx?.prefix.length ?? 0)}
                    </span>
                    <span className="emp-fa-meta">{it.kind === 'fn' ? it.info?.category : 'Named range'}</span>
                  </li>
                ))}
              </ul>
              {active?.info ? (
                <div className="emp-fa-detail">
                  <FunctionHelp info={active.info} argIndex={-1} />
                </div>
              ) : null}
              {hints ? <div className="emp-fa-foot">
                <Kbd keys="arrowup" size="xs" />
                <Kbd keys="arrowdown" size="xs" />
                <span>to choose</span>
                <span className="emp-fa-dot" aria-hidden>·</span>
                <Kbd keys="tab" size="xs" />
                <span>to insert</span>
                <span className="emp-fa-dot" aria-hidden>·</span>
                <Kbd keys="esc" size="xs" />
                <span>to dismiss</span>
              </div> : null}
            </div>
          ) : state.call ? (
            <div className="emp-fa-help layer-1">
              <FunctionHelp info={state.call.info} argIndex={state.call.argIndex} />
            </div>
          ) : null}
        </m.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
