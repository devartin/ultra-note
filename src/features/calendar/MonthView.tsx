/**
 * The month: weeks of day cells with bars over them for what lasts several days. A day shows what fits, the person's
 * own plans first (layout.ts), and "N more" lists the rest. One day is in the tab order: arrows move by day and week,
 * Page Up / Down by month, Enter lists the day, N adds to it.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CalendarEvent, Id } from "@/backend/types";
import { cn } from "@/lib/cn";
import { dayText } from "@/lib/dates";
import { Chip, SpanBar, useLook, type OpenEvent } from "./chip";
import { useDrag } from "./drag";
import { LINE, packWeek } from "./layout";
import { dayOf, longDay, parseDay, shiftDay, spanOf } from "./when";

/** The weeks of a month grid that hold a day of the month (4–6), so the rows are as tall as they can be. */
export function monthWeeks(grid: Date[], month: number): Date[] {
  const out: Date[] = [];
  for (let w = 0; w * 7 < grid.length; w++) {
    const week = grid.slice(w * 7, w * 7 + 7);
    if (week.some((d) => d.getMonth() === month)) out.push(...week);
  }
  return out.length ? out : grid;
}

// Month cell budget (px): padding 4 + 4, the day's number 24 and a 2px gap; then lines of 22 (a 20px chip and its gap).
const CELL_CHROME = 34;
/** SPEC §5.11: a day is at least this tall. */
const MIN_CELL = 112;
const topStyle = (px: number): React.CSSProperties => ({ ["--top" as string]: `${px}px` });

export interface MonthViewProps {
  days: Date[];
  month: number;
  today: string;
  events: CalendarEvent[];
  loading: boolean;
  /** An event that must be in sight (the one just added). */
  pinned: Id | null;
  selected: string | null;
  onSelect: (day: string) => void;
  /** Moves the selection to a day that may be in another month; the cell takes the focus. */
  onGo: (day: string) => void;
  onStep: (months: number, day: string) => void;
  onNew: (day: string) => void;
  onOpen: OpenEvent;
  onDay: (day: string, el: HTMLElement) => void;
  /** The time (ms), for what is already over today. */
  now: number;
  /** The day whose cell should take the focus once it is drawn (after a move into another month). */
  focusDay: React.RefObject<string | null>;
}

export function MonthView({ days, month, today, events, loading, pinned, selected, onSelect, onGo, onStep, onNew, onOpen, onDay, now, focusDay }: MonthViewProps) {
  const drag = useDrag();
  const { eventsDb } = useLook();
  const cellsRef = useRef<HTMLDivElement>(null);
  const [cellH, setCellH] = useState(MIN_CELL);
  const keys = useMemo(() => days.map(dayOf), [days]);
  const rows = Math.max(1, Math.ceil(days.length / 7));
  useLayoutEffect(() => {
    const el = cellsRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => setCellH(Math.max(MIN_CELL, Math.floor(el.clientHeight / rows)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows]);
  // Every line a day has room for: bars, events and "N more" share them.
  const slots = (cellH - CELL_CHROME + 2) / LINE;
  const weeks = useMemo(
    () => Array.from({ length: rows }, (_, w) => keys.slice(w * 7, w * 7 + 7)).map((week) => ({ week, ...packWeek(week, events, { slots, eventsDb, pinned, now }) })),
    [rows, keys, events, slots, eventsDb, pinned, now],
  );
  const focusable = selected && keys.includes(selected) ? selected : keys.includes(today) ? today : keys.find((k) => parseDay(k).getMonth() === month) ?? keys[0];
  useLayoutEffect(() => {
    const day = focusDay.current;
    const el = day ? cellsRef.current?.querySelector<HTMLElement>(`.cal-cell[data-day="${day}"]`) : null;
    if (!el) return;
    focusDay.current = null;
    el.focus({ preventScroll: false });
  });

  const onKey = (ev: React.KeyboardEvent, day: string) => {
    if (ev.target !== ev.currentTarget || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key];
    const col = keys.indexOf(day) % 7;
    if (step !== undefined) onGo(shiftDay(day, step));
    else if (ev.key === "Home") onGo(shiftDay(day, -col));
    else if (ev.key === "End") onGo(shiftDay(day, 6 - col));
    else if (ev.key === "PageUp" || ev.key === "PageDown") onStep(ev.key === "PageUp" ? -1 : 1, day);
    else if (ev.key === "Enter" || ev.key === " ") onDay(day, ev.currentTarget as HTMLElement);
    else if (ev.key === "n" || ev.key === "N") onNew(day);
    else return;
    ev.preventDefault();
  };

  return (
    <div className="cal-month" role="grid" aria-label={dayText(parseDay(keys[7] ?? keys[0]), { month: "long", year: "numeric" })}>
      <div className="cal-dow" role="row">
        {days.slice(0, 7).map((d) => (
          <span key={d.getDay()} role="columnheader" aria-label={dayText(d, { weekday: "long" })}>
            {dayText(d, { weekday: "short" })}
          </span>
        ))}
      </div>
      <div className="cal-cells" ref={cellsRef} role="rowgroup">
        {weeks.map(({ week, bars, top, cells }) => (
          <div key={week[0]} className="cal-weekrow" role="row">
            {week.map((key, c) => {
              const d = parseDay(key);
              const isToday = key === today;
              const { rows: shown, hidden } = cells[c];
              const count = loading ? 0 : shown.length + hidden + bars.filter((s) => s.col <= c && c < s.col + s.span).length;
              return (
                <div
                  key={key}
                  role="gridcell"
                  tabIndex={key === focusable ? 0 : -1}
                  data-day={key}
                  data-over={drag?.over === key ? "" : undefined}
                  data-selected={key === selected ? "" : undefined}
                  aria-selected={key === selected}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${longDay(key)}, ${count === 1 ? "1 event" : `${count || "no"} events`}`}
                  className={cn("cal-cell", d.getMonth() !== month && "is-out", isToday && "is-today", key < today && "is-past", (d.getDay() === 0 || d.getDay() === 6) && "is-weekend")}
                  onClick={() => onSelect(key)}
                  onDoubleClick={() => onNew(key)}
                  onKeyDown={(ev) => onKey(ev, key)}
                >
                  <div className="cal-cell-head">
                    <span className={cn("cal-daynum tabular", isToday && "is-today")}>{d.getDate() === 1 ? dayText(d, { month: "short", day: "numeric" }) : d.getDate()}</span>
                    <button
                      type="button"
                      className="cal-add"
                      tabIndex={-1}
                      aria-label={`New event on ${longDay(key)}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onNew(key);
                      }}
                    >
                      +
                    </button>
                  </div>
                  <div className="cal-cell-list" style={topStyle(top[c])}>
                    {loading ? null : shown.map((e) => <Chip key={e.id} e={e} day={key} onOpen={onOpen} over={isToday && !e.allDay && spanOf(e).last === key && Math.max(Date.parse(e.end), Date.parse(e.start)) <= now} />)}
                    {!loading && hidden ? (
                      <button
                        type="button"
                        className="cal-more"
                        tabIndex={-1}
                        aria-label={`${hidden} more on ${longDay(key)}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onDay(key, ev.currentTarget);
                        }}
                      >
                        {hidden} more
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
            {loading ? null : bars.map((s) => <SpanBar key={s.e.id} s={s} day={week[s.col]} onOpen={onOpen} />)}
          </div>
        ))}
      </div>
    </div>
  );
}
