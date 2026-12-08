/**
 * React side of heldOrder.ts: a short list whose ticked rows keep their place while the tick and strike draw, leave
 * with a 160 ms fade + 4 px, and then let the list re-sort with the moved rows gliding (FLIP) and new rows fading in.
 *
 *   const order = useHeldOrder(rows, (r) => r.key);
 *   <ul ref={order.listRef}>{order.items.map((r) => <li key={r.key} data-key={r.key}>…)}</ul>
 *   onCheckedChange={(v) => { order.touch(r.key); r.toggle(v); }}
 *
 * One timer runs only while a row is held; nothing runs when nothing changes. Reduced motion: the order is the data's,
 * at once. The animations are WAAPI on the list's `[data-key]` children (register rowRemove out, rowInsert in).
 */
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from "react";
import { HELD_ORDER_TIMINGS, HeldOrder } from "./heldOrder";
import { REGISTER } from "./register";
import { css } from "./tokens";
import { useReducedMotionPref } from "./useReducedEffects";

const NONE: ReadonlySet<string> = new Set();
/** Rows that move glide to their new place over the same 160 ms as the exit (register rowRemove). */
const GLIDE_MS = REGISTER.rowRemove.out;

export interface HeldOrderState<T> {
  /** The rows in display order (null while `items` is null). */
  items: T[] | null;
  /** Keys of rows playing their exit. */
  leaving: ReadonlySet<string>;
  /** Call from the row's tick handler, before the data changes. */
  touch: (key: string) => void;
  /** The list element; its rows carry `data-key`. */
  listRef: RefObject<HTMLUListElement | null>;
}

export function useHeldOrder<T>(items: readonly T[] | null, keyOf: (t: T) => string): HeldOrderState<T> {
  const reduced = useReducedMotionPref();
  const keyRef = useRef(keyOf);
  keyRef.current = keyOf;
  const ctl = useRef<HeldOrder<T> | null>(null);
  ctl.current ??= new HeldOrder<T>((t) => keyRef.current(t), HELD_ORDER_TIMINGS);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  /** Row tops recorded just before held rows were released (FLIP "first"). */
  const flip = useRef<Map<string, number> | null>(null);
  const released = useRef<ReadonlySet<string>>(NONE);
  const exits = useRef(new Map<string, Animation>());

  const arranged = items && !reduced ? ctl.current.arrange(items, performance.now()) : null;
  const shown = arranged ? arranged.items : items ? [...items] : null;
  const leaving = arranged?.leaving ?? NONE;
  const next = arranged?.next ?? null;

  const rows = useCallback((): HTMLElement[] => (listRef.current ? [...listRef.current.querySelectorAll<HTMLElement>(":scope > [data-key]")] : []), []);

  useLayoutEffect(() => {
    if (shown) ctl.current?.commit(shown.map((t) => keyRef.current(t)));
    if (!leaving.size && !flip.current && !released.current.size) return;
    const els = rows();
    // Released rows stop their exit wherever they are now (at their new place, or gone).
    for (const k of released.current) {
      exits.current.get(k)?.cancel();
      exits.current.delete(k);
      const el = els.find((e) => e.dataset.key === k);
      if (el) el.style.pointerEvents = "";
    }
    released.current = NONE;
    for (const el of els) {
      const k = el.dataset.key ?? "";
      if (!leaving.has(k) || exits.current.has(k)) continue;
      // The exit: fade and lift 4 px where the row was (register rowRemove out); a leaving row takes no clicks.
      el.style.pointerEvents = "none";
      exits.current.set(
        k,
        el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-4px)" }], {
          duration: HELD_ORDER_TIMINGS.leaveMs,
          easing: css.easeOut,
          fill: "forwards",
        }),
      );
    }
    const from = flip.current;
    if (!from) return;
    flip.current = null;
    for (const el of els) {
      const k = el.dataset.key ?? "";
      if (leaving.has(k)) continue;
      const top = from.get(k);
      if (top === undefined) {
        // New here (the released row at its new place, or a row that came into view): fade in and settle 4 px.
        el.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: REGISTER.rowInsert.in, easing: css.easeOut, fill: "backwards" });
        continue;
      }
      const dy = top - el.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: GLIDE_MS, easing: css.easeOut });
    }
  });

  // One timer while a row is held: the next phase change (exit starts, row released).
  useEffect(() => {
    if (next === null) return;
    const id = window.setTimeout(
      () => {
        const c = ctl.current;
        if (!c) return;
        const due = c.due(performance.now());
        if (due.length) {
          const tops = new Map<string, number>();
          for (const el of rows()) {
            const k = el.dataset.key ?? "";
            if (!due.includes(k)) tops.set(k, el.getBoundingClientRect().top);
          }
          flip.current = tops;
          released.current = new Set(due);
          c.release(due);
        }
        bump();
      },
      Math.max(0, next - performance.now()),
    );
    return () => window.clearTimeout(id);
  }, [next, rows]);

  const touch = useCallback(
    (key: string) => {
      if (!reduced) ctl.current?.touch(key, performance.now());
    },
    [reduced],
  );

  return { items: shown, leaving, touch, listRef };
}
