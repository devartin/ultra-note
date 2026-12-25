/**
 * The week: a strip of bars for what lasts all day or several days, over seven columns of hours. An evening that ends
 * after midnight is drawn on both days. Click an empty hour to choose it, drag to choose from when to when, drag a
 * block to move it and its bottom edge to change its end.
 */
import { Check } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CalendarEvent, Id } from "@/backend/types";
import { cn } from "@/lib/cn";
import { dayText, formatTime } from "@/lib/dates";
import { chipStyle, isLater, SpanBar, useLook, type OpenEvent } from "./chip";
import { followPointer, HPX, STEP, useDrag } from "./drag";
import { blockPlace, blocksOn, packBars, type Block } from "./layout";
import { dayOf, isBar, longDay, pad, parseDay } from "./when";

const HOURS = 24;
/** Bars above the hours at rest: your own, and the thin ones of background projects. "N more" under "All day" shows all. */
const STRIP = { maxLanes: 3, maxThin: 2 };
const EVERY = { maxLanes: 99, maxThin: 99 };
/** Opened once, the strip stays open for the session. */
let stripOpen = false;

/** A stretch of a day chosen in the hour grid, in minutes from midnight. */
export interface Slot {
  day: string;
  from: number;
  to: number;
}
export const clock = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
const clockWords = (m: number) => formatTime(new Date(2026, 0, 1, 0, m));

const px = (minutes: number) => (minutes / 60) * HPX;
const blockHeight = (b: Block, to: number) => Math.max(20, px(to - b.from) - 2);
/** `order`: later events lie over earlier ones. */
const blockStyle = (b: Block, to: number, color: string, order: number): React.CSSProperties => ({
  ...chipStyle(color),
  top: px(b.from),
  height: blockHeight(b, to),
  left: `calc(${blockPlace(b).left}% + 2px)`,
  width: `calc(${blockPlace(b).width}% - 4px)`,
  zIndex: 2 + order,
});
const slotStyle = (s: Slot): React.CSSProperties => ({ top: px(s.from), height: px(s.to - s.from) - 2 });
const stripStyle = (px: number): React.CSSProperties => ({ ["--strip" as string]: `${px}px` });
const topStyle = (minutes: number): React.CSSProperties => ({ top: px(minutes) });

export interface WeekViewProps {
  days: Date[];
  today: string;
  events: CalendarEvent[];
  pinned: Id | null;
  selected: string | null;
  slot: Slot | null;
  onSlot: (s: Slot | null) => void;
  onSelect: (day: string) => void;
  /** Opens New event for a stretch of time. */
  onNew: (s: Slot) => void;
  onOpen: OpenEvent;
  onDay: (day: string, el: HTMLElement) => void;
  /** While tasks are being placed: how full each day is, beside its date. */
  load?: boolean;
}

/** The hours of a day that are taken, two things at the same time counted once: "5 h 30". */
export function takenOn(blocks: Pick<Block, "from" | "to">[]): string {
  let sum = 0;
  let end = 0;
  for (const b of [...blocks].sort((a, z) => a.from - z.from)) {
    sum += Math.max(0, b.to - Math.max(end, b.from));
    end = Math.max(end, b.to);
  }
  const [h, m] = [Math.floor(sum / 60), Math.round(sum % 60)];
  return !sum ? "" : !h ? `${m} min` : m ? `${h} h ${m}` : `${h} h`;
}

export function WeekView({ days, today, events, pinned, selected, slot, onSlot, onSelect, onNew, onOpen, onDay, load }: WeekViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useDrag();
  const { eventsDb } = useLook();
  const keys = useMemo(() => days.map(dayOf), [days]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const h = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(h);
  }, []);
  // Opens an hour before now when today is in the week, else at the start of a working day.
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = (keys.includes(today) ? Math.max(0, Math.min(16, new Date().getHours() - 1.25)) : 7.75) * HPX;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [every, setEvery] = useState(stripOpen);
  const bars = useMemo(() => events.filter(isBar), [events]);
  const rest = useMemo(() => packBars(keys, bars, { ...STRIP, eventsDb, pinned }), [keys, bars, eventsDb, pinned]);
  const strip = useMemo(() => (every ? packBars(keys, bars, { ...EVERY, eventsDb, pinned }) : rest), [every, keys, bars, eventsDb, pinned, rest]);
  const tucked = new Set(rest.hidden.flat()).size;
  const blocks = useMemo(() => new Map(keys.map((k) => [k, blocksOn(events, k)] as const)), [keys, events]);
  const height = Math.max(...strip.top, 0);

  const minuteAt = (el: HTMLElement, clientY: number) => ((clientY - el.getBoundingClientRect().top) / HPX) * 60;
  // Press and drag on empty hours: from when to when, in quarter hours.
  const draw = (ev: React.PointerEvent<HTMLElement>, day: string) => {
    if (ev.button !== 0 || ev.pointerType === "touch" || ev.target !== ev.currentTarget) return;
    const col = ev.currentTarget;
    const a = Math.floor(minuteAt(col, ev.clientY) / STEP) * STEP;
    let cur: Slot = { day, from: a, to: a + STEP };
    followPointer(ev, {
      start: () => undefined,
      move: (pe) => {
        const b = Math.max(0, Math.min(HOURS * 60, Math.round(minuteAt(col, pe.clientY) / STEP) * STEP));
        cur = { day, from: Math.min(a, b), to: Math.max(b, a + STEP) };
        onSlot(cur);
      },
      end: (done) => (done ? onNew(cur) : onSlot(null)),
    });
  };
  const pick = (ev: React.MouseEvent<HTMLElement>, day: string) => {
    if (ev.target !== ev.currentTarget) return;
    const from = Math.min((HOURS - 1) * 60, Math.floor(minuteAt(ev.currentTarget, ev.clientY) / 30) * 30);
    onSlot({ day, from, to: from + 60 });
  };

  return (
    <div className="cal-week">
      <div className="cal-week-head">
        <span />
        {keys.map((k) => (
          <button key={k} type="button" className={cn("cal-week-day", k === today && "is-today")} data-selected={k === selected ? "" : undefined} aria-pressed={k === selected} aria-label={longDay(k)} title={(load && takenOn(blocks.get(k) ?? []) && `${takenOn(blocks.get(k) ?? [])} planned`) || undefined} onClick={(ev) => {
            onSelect(k);
            onDay(k, ev.currentTarget);
          }}>
            <span className="cal-week-dow">{dayText(parseDay(k), { weekday: "short" })}</span>
            <span className={cn("cal-daynum tabular", k === today && "is-today")}>{parseDay(k).getDate()}</span>
            {load ? <span className="cal-week-load tabular">{takenOn(blocks.get(k) ?? [])}</span> : null}
          </button>
        ))}
      </div>
      <div className="cal-week-allday" style={stripStyle(height)}>
        <div className="cal-week-allday-label">
          All day
          {tucked ? (
            <button
              type="button"
              className="cal-more"
              aria-expanded={every}
              aria-label={every ? "Show fewer all-day items" : `Show ${tucked} more all-day items`}
              onClick={() => {
                stripOpen = !every;
                setEvery(stripOpen);
              }}
            >
              {every ? "Fewer" : `${tucked} more`}
            </button>
          ) : null}
        </div>
        <div className="cal-strip">
          {keys.map((k) => (
            <div key={k} className="cal-week-allday-cell" data-day={k} data-over={drag?.over === k ? "" : undefined} />
          ))}
          {strip.bars.map((s) => (
            <SpanBar key={s.e.id} s={s} day={keys[s.col]} onOpen={onOpen} tabbable />
          ))}
        </div>
      </div>
      <div ref={ref} className="cal-week-scroll">
        <div className="cal-week-grid">
          <div className="cal-hourlines" aria-hidden>
            {Array.from({ length: HOURS }, (_, i) => (
              <span key={i} />
            ))}
          </div>
          <div className="cal-hours">
            {Array.from({ length: HOURS }, (_, i) => (
              <span key={i} style={topStyle(i * 60)}>
                {i === 0 ? "" : clockWords(i * 60)}
              </span>
            ))}
          </div>
          {keys.map((k) => (
            <div key={k} data-day={k} data-col="" data-over={drag?.over === k ? "" : undefined} className={cn("cal-col", k === today && "is-today")} onPointerDown={(ev) => draw(ev, k)} onClick={(ev) => pick(ev, k)}>
              {blocks.get(k)?.map((b, i) => (
                <WeekBlock key={b.e.id} b={b} order={i} day={k} now={now.getTime()} onOpen={onOpen} />
              ))}
              {slot?.day === k ? (
                <button
                  type="button"
                  className="cal-slot"
                  style={slotStyle(slot)}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onNew(slot);
                  }}
                >
                  <span className="cal-block-title truncate">New event</span>
                  {slot.to - slot.from >= 45 ? (
                    <span className="block truncate tabular">
                      {clockWords(slot.from)} – {clockWords(slot.to)}
                    </span>
                  ) : null}
                </button>
              ) : null}
              {k === today ? <div className="cal-now" style={topStyle(now.getHours() * 60 + now.getMinutes())} /> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Over, going on now, or still to come: how strong its colour is (LOOK.md §2). */
const timeOf = (e: CalendarEvent, now: number) => {
  const end = Math.max(Date.parse(e.end), Date.parse(e.start));
  return end <= now ? "is-past" : Date.parse(e.start) <= now ? "is-now" : undefined;
};

function WeekBlock({ b, order, day, now, onOpen }: { b: Block; order: number; day: string; now: number; onOpen: OpenEvent }) {
  const drag = useDrag();
  const { tint, eventsDb } = useLook();
  const { e } = b;
  const key = `${e.id}@${day}`;
  const color = tint(e);
  const can = !!drag?.canDrag(e);
  // Its end is on this day: the bottom edge changes it.
  const stretch = !!drag?.canResize(e) && !b.contBottom;
  const to = drag?.resizing?.key === key ? drag.resizing.to : b.to;
  const grab = { e, key, color, mode: "week" as const, day, minute: b.from };
  return (
    <button
      type="button"
      className={cn("cal-block", e.done && "is-done", isLater(e, eventsDb) && "is-later", b.contTop && "is-from-before", b.contBottom && "is-going-on", timeOf(e, now))}
      data-event-id={e.id}
      data-draggable={can ? "" : undefined}
      data-dragging={drag?.dragging === key ? "" : undefined}
      data-landed={drag?.landed === e.id ? "" : undefined}
      style={blockStyle(b, to, color, order)}
      onPointerDown={can ? (ev) => drag?.start(ev, grab) : undefined}
      onClick={(ev) => {
        ev.stopPropagation();
        onOpen(e, ev.currentTarget);
      }}
      title={e.title}
      aria-label={e.done ? `${e.title}, done` : undefined}
    >
      <span className="cal-block-title truncate">
        {e.done ? <Check size={11} strokeWidth={2.6} className="cal-tick" aria-hidden /> : null}
        {e.title}
      </span>
      {blockHeight(b, to) > 34 ? <span className="cal-block-when truncate tabular">{b.contTop ? `until ${formatTime(e.end)}` : to !== b.to ? `${clockWords(b.from)} – ${clockWords(to)}` : formatTime(e.start)}</span> : null}
      {e.location && blockHeight(b, to) > 52 ? <span className="cal-block-when truncate">{e.location}</span> : null}
      {stretch ? <span className="cal-stretch" aria-hidden onPointerDown={(ev) => drag?.resize(ev, grab, b.to)} /> : null}
    </button>
  );
}
