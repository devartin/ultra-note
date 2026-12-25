/**
 * Dragging in the Calendar: move an event to another day (month, all-day strip) or another day and time (week, in
 * 15-minute steps), and drag a block's bottom edge to change when it ends. An event moves by as far as it was dragged,
 * wherever it was picked up, so a trip grabbed in its middle does not start on the day it is dropped. Esc puts it back.
 * A task from "Tasks to place" (`mode: "place"`) goes to the hour it is dropped on, or to a day; a task's block dropped on
 * that list (`data-unplan`) loses its time.
 */
import { m, useMotionValue, type MotionValue } from "motion/react";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CalendarEvent } from "@/backend/types";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/dates";
import { swallowDragClick } from "@/lib/swallowClick";
import { spring } from "@/ui/motion/tokens";
import { chipStyle } from "./chip";
import { dayOf, daysBetween, isBar, shiftEvent, shortDay } from "./when";

/** Height of an hour in the week view, px. */
export const HPX = 48;
/** Times are dragged in steps of this many minutes. */
export const STEP = 15;
const DAY_MIN = 24 * 60;
const snap = (m: number) => Math.round(m / STEP) * STEP;

export interface Grab {
  e: CalendarEvent;
  /** The element that fades while its card is dragged. */
  key: string;
  color: string;
  mode: "month" | "week" | "place";
  /** The day it is picked up on, and (week blocks) the minute its top is at. */
  day: string;
  minute?: number;
}
interface Target {
  day: string;
  /** Week view: the minute of the dragged block's top. */
  minute?: number;
  /** Over the list of tasks to place: it loses its time. */
  unplan?: true;
}
interface DragState extends Grab {
  w: number;
  h: number;
  ox: number;
  oy: number;
  target: Target | null;
}
/** How far an event was dragged. */
export interface Move {
  days: number;
  minutes: number;
}
export interface DragApi {
  canDrag: (e: CalendarEvent) => boolean;
  canResize: (e: CalendarEvent) => boolean;
  start: (ev: React.PointerEvent<HTMLElement>, grab: Grab) => void;
  /** Drags the end of a week block; `to` is the minute it ends at now. */
  resize: (ev: React.PointerEvent<HTMLElement>, grab: Grab & { minute: number }, to: number) => void;
  dragging: string | null;
  /** The block being resized and the minute its end is at. */
  resizing: { key: string; to: number } | null;
  over: string | null;
  /** The event that just landed (or was just added): it settles once. */
  landed: string | null;
}
export const DragCtx = createContext<DragApi | null>(null);
export const useDrag = () => useContext(DragCtx);

/**
 * The day under a point. Every element under the pointer is checked, top first, so a floating layer that is not part of
 * the grid (the event details, a toast, the dragged card, a bar over several days) never hides the day beneath it.
 */
function dayUnder(cx: number, cy: number): HTMLElement | null {
  for (const el of document.elementsFromPoint(cx, cy)) {
    const hit = el.closest<HTMLElement>("[data-day]");
    if (hit) return hit;
  }
  return null;
}

/**
 * Follows a pointer from a press until it is released, Esc is pressed or the press is cancelled. `onStart` runs once it
 * has moved 5px (before that it is a click). The click that ends a drag, or follows Esc, is swallowed.
 */
export function followPointer(ev: React.PointerEvent<HTMLElement>, on: { start: () => void; move: (pe: PointerEvent) => void; end: (done: boolean) => void }): void {
  const { clientX: sx, clientY: sy, pointerId } = ev;
  let active = false;
  let cancelled = false;
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("keydown", key, true);
    document.documentElement.style.cursor = "";
  };
  const move = (pe: PointerEvent) => {
    if (pe.pointerId !== pointerId) return;
    if (!active) {
      if (Math.hypot(pe.clientX - sx, pe.clientY - sy) < 5) return;
      active = true;
      window.addEventListener("keydown", key, true);
      on.start();
    }
    on.move(pe);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    cancelled = true;
    stop();
    on.end(false);
    // The button is still down: its release (below) swallows the click that follows.
  };
  const up = (pe: PointerEvent) => {
    if (pe.pointerId !== pointerId) return;
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    stop();
    if (!active) return;
    swallowDragClick();
    if (!cancelled) on.end(pe.type === "pointerup");
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

export function useEventDrag(o: {
  canDrag: (e: CalendarEvent) => boolean;
  canResize: (e: CalendarEvent) => boolean;
  onMove: (e: CalendarEvent, by: Move) => void;
  onResize: (e: CalendarEvent, minutes: number) => void;
  /** A task from the list, dropped on a day, at a minute of it when it was an hour. */
  onPlace?: (e: CalendarEvent, day: string, minute?: number) => void;
  canUnplan?: (e: CalendarEvent) => boolean;
  onUnplan?: (e: CalendarEvent) => void;
  /** Moving an event closes its details (they would describe the old time, and cover the grid). */
  onStart?: () => void;
}) {
  const [st, setSt] = useState<DragState | null>(null);
  const [resizing, setResizing] = useState<DragApi["resizing"]>(null);
  const [landed, setLanded] = useState<string | null>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const opts = useRef(o);
  opts.current = o;
  const live = useRef<DragState | null>(null);

  const land = useCallback((id: string) => {
    setLanded(id);
    window.setTimeout(() => setLanded((cur) => (cur === id ? null : cur)), 520);
  }, []);

  const start = useCallback(
    (ev: React.PointerEvent<HTMLElement>, grab: Grab) => {
      if (ev.button !== 0 || (grab.mode !== "place" && !opts.current.canDrag(grab.e))) return;
      const r = ev.currentTarget.getBoundingClientRect();
      // From the list it takes the size of what it becomes, still under the pointer.
      const wide = grab.mode === "place" ? Math.min(150, r.width) : r.width;
      const ox = Math.min(ev.clientX - r.left, wide - 12);
      const oy = ev.clientY - r.top;
      // A bar over several days is picked up on the day under the pointer.
      const day = dayUnder(ev.clientX, ev.clientY)?.dataset.day ?? grab.day;
      const targetAt = (cx: number, cy: number): Target | null => {
        if (grab.mode !== "place" && opts.current.canUnplan?.(grab.e) && document.elementsFromPoint(cx, cy).some((x) => x.closest("[data-unplan]"))) return { day: "", unplan: true };
        const hit = dayUnder(cx, cy);
        if (!hit?.dataset.day) return null;
        if (grab.mode === "place") {
          if (hit.dataset.col === undefined) return { day: hit.dataset.day };
          // The hour under the pointer, not under the edge of the card: the card is as wide as the list it came from.
          const at = Math.floor(((cy - hit.getBoundingClientRect().top) / HPX) * (60 / STEP)) * STEP;
          return { day: hit.dataset.day, minute: Math.max(0, Math.min(DAY_MIN - STEP, at)) };
        }
        if (grab.minute === undefined || hit.dataset.col === undefined) return { day: hit.dataset.day };
        const top = ((cy - oy - hit.getBoundingClientRect().top) / HPX) * 60;
        // Whole steps from where it was, so an event at 9:10 dragged sideways stays at 9:10.
        const minute = grab.minute + snap(top - grab.minute);
        return { day: hit.dataset.day, minute: Math.max(0, Math.min(DAY_MIN - STEP, minute)) };
      };
      followPointer(ev, {
        start: () => {
          x.set(ev.clientX - ox);
          y.set(r.top);
          live.current = { ...grab, day, w: wide, h: r.height, ox, oy, target: null };
          setSt(live.current);
          document.documentElement.style.cursor = "grabbing";
          opts.current.onStart?.();
        },
        move: (pe) => {
          const cur = live.current;
          if (!cur) return;
          x.set(pe.clientX - ox);
          y.set(pe.clientY - oy);
          const t = targetAt(pe.clientX, pe.clientY);
          if (t?.day === cur.target?.day && t?.minute === cur.target?.minute && t?.unplan === cur.target?.unplan) return;
          live.current = { ...cur, target: t };
          setSt(live.current);
        },
        end: (done) => {
          const cur = live.current;
          live.current = null;
          setSt(null);
          if (!done || !cur?.target) return;
          if (cur.target.unplan) return opts.current.onUnplan?.(cur.e);
          if (cur.mode === "place") {
            land(cur.e.id);
            return opts.current.onPlace?.(cur.e, cur.target.day, cur.target.minute);
          }
          const by = moveOf(cur);
          if (!by.days && !by.minutes) return;
          land(cur.e.id);
          opts.current.onMove(cur.e, by);
        },
      });
    },
    [land, x, y],
  );

  const resize = useCallback((ev: React.PointerEvent<HTMLElement>, grab: Grab & { minute: number }, to: number) => {
    if (ev.button !== 0 || !opts.current.canResize(grab.e)) return;
    ev.stopPropagation();
    const sy = ev.clientY;
    let end = to;
    followPointer(ev, {
      start: () => {
        document.documentElement.style.cursor = "ns-resize";
        opts.current.onStart?.();
      },
      move: (pe) => {
        end = Math.max(grab.minute + STEP, Math.min(DAY_MIN, to + snap(((pe.clientY - sy) / HPX) * 60)));
        setResizing({ key: grab.key, to: end });
      },
      end: (done) => {
        setResizing(null);
        if (done && end !== to) opts.current.onResize(grab.e, end - to);
      },
    });
  }, []);

  const api: DragApi = { canDrag: o.canDrag, canResize: o.canResize, start, resize, dragging: st?.key ?? null, resizing, over: st?.target?.day ?? null, landed };
  return { api, land, state: st, x, y };
}

function moveOf(st: DragState): Move {
  const t = st.target;
  if (!t) return { days: 0, minutes: 0 };
  return { days: daysBetween(st.day, t.day), minutes: t.minute !== undefined && st.minute !== undefined ? t.minute - st.minute : 0 };
}

/** The lifted card that follows the pointer while dragging (transform-only; a portal above everything). */
export function DragGhost({ st, x, y }: { st: DragState; x: MotionValue<number>; y: MotionValue<number> }) {
  const { e } = st;
  const by = moveOf(st);
  const said = (t: Target): string => {
    if (t.unplan) return "Without a time";
    if (st.mode === "place") return t.minute === undefined ? shortDay(t.day) : formatTime(new Date(2026, 0, 1, 0, t.minute));
    const { start } = shiftEvent(e, by.days, by.minutes);
    return t.minute !== undefined ? formatTime(start) : shortDay(e.allDay ? start : dayOf(new Date(start)));
  };
  const when = st.target ? said(st.target) : null;
  return createPortal(
    <m.div className="cal-ghost" style={ghostStyle(st, x, y)} data-mode={st.mode} aria-hidden>
      {/* Lifted for the drag (register dragDrop): a 2% scale, no tilt (brief §4, DESIGN §7 retires tilt). */}
      <m.div className={cn("cal-ghost-card", isBar(e) ? "is-allday" : "is-timed")} initial={{ scale: 1 }} animate={{ scale: 1.02 }} transition={spring.release}>
        {!isBar(e) && st.mode === "month" ? <span className="cal-chip-dot" /> : null}
        <span className="truncate">{e.title}</span>
      </m.div>
      {when ? <span className="cal-ghost-when tabular">{when}</span> : null}
    </m.div>,
    document.body,
  );
}

const ghostStyle = (st: DragState, x: MotionValue<number>, y: MotionValue<number>) => ({ x, y, width: st.w, height: st.h, ...chipStyle(st.color) });
