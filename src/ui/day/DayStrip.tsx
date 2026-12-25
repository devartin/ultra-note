/**
 * The day as a slot (docs/design/LOOK.md §6): a well with today's events in their calendars' colours. Colour strength says when:
 * full now, softer later, faint once over. A full-ink line marks the present with the time under it, longer events show their
 * name, and all-day ones run as a thin line along the top. The Mac and the iPhone use the same component.
 *
 *   <DayStrip day="2026-11-26" now={Date.now()} events={events} onOpen={(id) => open(id)} />
 *   <DayStrip size="phone" … />
 *
 * It fills the width it is given and never measures itself: every position is a percentage and what fits is decided by the
 * stylesheet, so a new `now` changes a few custom properties. Point at an event, drag a finger along the strip or move with the
 * arrow keys to read it; click, tap or Enter opens it.
 */
import { memo, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { hue } from "@/charts/hue";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/dates";
import { bandRange, blockAt, blocks, dayStart, fraction, hourMarks, minuteOf, type DaySpan } from "./band";
import "./day.css";

export interface DayStripProps {
  /** 'YYYY-MM-DD'. */
  day: string;
  /** The present, ms; null for a day that is not today (no line, every event in the "later" strength). */
  now: number | null;
  events: readonly DaySpan[];
  /** Opens an event: click, tap or Enter. Without it the strip can still be read. */
  onOpen?: (id: string) => void;
  /** The phone's strip is 36px high instead of 40 and easier to hit. */
  size?: "md" | "phone";
  /** What a screen reader hears; by default the hours shown, the time and how many events there are. */
  label?: string;
  className?: string;
}

/** How far from an event, in px, pointing still finds it. */
const SLACK = { md: 6, phone: 14 } as const;
/** All-day lines drawn; the last one stands for the rest. */
const ALL_DAY_LINES = 2;
/** A finger that moved this far was reading, not tapping. */
const DRAG = 8;

const pct = (v: number) => `${Math.round(v * 10_000) / 100}%`;
// Computed positions, so custom properties rather than classes.
const at = (vars: Record<`--${string}`, string | number | undefined>) => vars as CSSProperties;

/** "9 AM", "Noon", "21:00". */
function hourName(day: string, hour: number): string {
  const t = formatTime(dayStart(day) + hour * 3_600_000);
  return /^12 ?PM$/i.test(t) ? "Noon" : t;
}
/** The time under the line: "10:42", the half of the day is plain from where it stands. */
const shortTime = (t: number) => {
  const words = formatTime(t);
  // On the hour a bare "9" is no time.
  return words.includes(":") ? words.replace(/\s?[AP]\.?M\.?$/i, "") : words;
};

const STATE = { past: "over", now: "now", next: "" } as const;

const Hours = memo(function Hours({ from, to }: { from: number; to: number }) {
  const n = (to - from) / 60;
  return (
    <svg className="day-lines" viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" aria-hidden focusable="false">
      <path vectorEffect="non-scaling-stroke" d={Array.from({ length: n - 1 }, (_, i) => `M${i + 1} 0v1`).join("")} />
    </svg>
  );
});

export const DayStrip = memo(function DayStrip({ day, now, events, onOpen, size = "md", label, className }: DayStripProps) {
  // The hours shown move only when something falls outside them, never with every minute.
  const wide = bandRange(day, now, events);
  const range = useMemo(() => ({ from: wide.from, to: wide.to }), [wide.from, wide.to]);
  const list = useMemo(() => blocks(day, range, events, now), [day, range, events, now]);
  const allDay = useMemo(() => events.filter((e) => e.allDay), [events]);
  const byId = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const x = now === null ? null : fraction(range, minuteOf(day, now));
  const marks = useMemo(() => hourMarks(range, x), [range, x]);
  const order = useMemo(() => [...allDay.map((e) => e.id), ...list.map((b) => b.id)], [allDay, list]);
  const lines = Math.min(ALL_DAY_LINES, allDay.length);

  const well = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<string | null>(null);
  const [tab, setTab] = useState<string | null>(null);
  const press = useRef<{ x: number; dragged: boolean } | null>(null);
  // One tab stop: the event last visited, else the one happening now, else the next one.
  const stop = tab !== null && order.includes(tab) ? tab : (list.find((b) => b.state !== "past")?.id ?? order[0]);

  const find = (e: { clientX: number; clientY: number }): string | null => {
    const box = well.current?.getBoundingClientRect();
    if (!box?.width) return null;
    const py = e.clientY - box.top;
    const head = 5 + lines * 5;
    if (lines && py >= -2 && py < head) return allDay[Math.min(lines - 1, Math.max(0, Math.floor((py - 4) / 5)))].id;
    return blockAt(list, (e.clientX - box.left) / box.width, SLACK[size] / box.width, (py - head) / Math.max(1, box.height - head - 5))?.id ?? null;
  };
  const point = (e: PointerEvent) => {
    if (press.current && Math.abs(e.clientX - press.current.x) > DRAG) press.current.dragged = true;
    const id = find(e);
    setOn((was) => (was === id ? was : id));
  };
  const key = (e: KeyboardEvent) => {
    const i = order.indexOf((e.target as HTMLElement).dataset.event ?? "");
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? order.length - 1 : -1;
    if (e.key === "Escape" && on !== null) {
      e.stopPropagation();
      setOn(null);
    }
    if (i < 0 || to < 0 || to >= order.length || to === i) return;
    e.preventDefault();
    e.stopPropagation();
    well.current?.querySelector<HTMLElement>(`[data-event="${CSS.escape(order[to])}"]`)?.focus();
  };

  const timed = events.length - allDay.length;
  const text =
    label ??
    `The day from ${hourName(day, range.from / 60)} to ${range.to === 1440 ? "midnight" : hourName(day, range.to / 60)}${now === null ? "" : `, now ${formatTime(now)}`}: ${timed === 0 ? "no events" : timed === 1 ? "1 event" : `${timed} events`}${allDay.length ? `, ${allDay.length} all day` : ""}`;
  const words = (e: DaySpan) => (e.allDay ? "All day" : `${formatTime(e.start)} to ${formatTime(e.end)}`);
  const button = (id: string, spoken: string) => ({
    type: "button" as const,
    "data-event": id,
    "data-on": on === id ? "" : undefined,
    tabIndex: id === stop ? 0 : -1,
    "aria-label": spoken,
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      setTab(id);
      if (e.currentTarget.matches(":focus-visible")) setOn(id);
    },
    onBlur: () => setOn(null),
    // The keyboard and assistive tech press the event itself; a pointer presses the slot, which finds the nearest one.
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      onOpen?.(id);
    },
  });

  const shown = on === null ? undefined : byId.get(on);
  const block = shown && list.find((b) => b.id === shown.id);
  const tipX = shown?.allDay ? 0.5 : block ? block.x + block.w / 2 : 0;
  const more = shown?.allDay && allDay.length > lines && allDay.indexOf(shown) >= lines - 1 ? allDay.length - lines : 0;

  return (
    <div className={cn("day-strip", className)} data-size={size} style={at({ "--lines": lines, "--now-x": x === null ? undefined : pct(x), "--now-at": x === null ? undefined : `${Math.round(x * 10_000) / 100}cqw` })}>
      <div
        ref={well}
        className="day-well"
        role={order.length ? "group" : "img"}
        aria-label={text}
        data-open={on !== null && onOpen ? "" : undefined}
        onKeyDown={key}
        onPointerDown={(e) => {
          press.current = { x: e.clientX, dragged: false };
          if (e.pointerType !== "mouse") point(e);
        }}
        onPointerMove={point}
        onPointerLeave={() => setOn(null)}
        onPointerUp={(e) => {
          if (e.pointerType !== "mouse" && press.current?.dragged) setOn(null);
        }}
        onPointerCancel={() => setOn(null)}
        onClick={(e) => {
          const hit = onOpen && !press.current?.dragged ? find(e) : null;
          if (hit) onOpen?.(hit);
        }}
      >
        {x !== null ? <span className="day-past" /> : null}
        <Hours from={range.from} to={range.to} />
        {allDay.map((e, i) => (
          <button key={e.id} className="day-all" style={at({ "--c": hue(e.color, "blue"), "--line": Math.min(i, lines - 1) })} {...button(e.id, `${e.title}, all day`)} />
        ))}
        {list.map((b) => {
          const e = byId.get(b.id);
          if (!e) return null;
          const state = STATE[b.state];
          return (
            <button
              key={b.id}
              className="day-event"
              data-state={b.state}
              style={at({ "--c": hue(e.color, "blue"), "--x": pct(b.x), "--w": pct(b.w), "--lane": b.lane, "--lanes": b.lanes, "--in": b.state === "now" && x !== null && b.w > 0 ? pct((x - b.x) / b.w) : undefined })}
              {...button(b.id, `${e.title}, ${words(e)}${state ? `, ${state}` : ""}`)}
            >
              {b.lanes === 1 && b.state !== "past" ? (
                <span className="day-name">
                  <span>{e.title}</span>
                </span>
              ) : null}
            </button>
          );
        })}
        {x !== null ? <span className="day-now" /> : null}
      </div>
      <div className="day-hours" aria-hidden="true">
        {marks.map((m) => (
          <span key={m.hour} data-near={m.near} style={at({ "--x": pct(m.x) })}>
            {hourName(day, m.hour)}
          </span>
        ))}
        {now !== null ? <span className="day-time">{shortTime(now)}</span> : null}
      </div>
      {shown ? (
        <div className="day-tip" aria-hidden="true" style={at({ "--at": `${Math.round(tipX * 10_000) / 100}cqw` })}>
          <b>{shown.title}</b>
          <span>
            {words(shown)}
            {more ? `, and ${more} more` : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
});
