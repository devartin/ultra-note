/**
 * The agenda: the days ahead that have something. A project of another database that is already running is said once,
 * above the days; what lasts several days is listed on its first day; and in each day your own plans come before rows of
 * other databases (layout.ts). Two weeks are drawn, and more as you scroll towards the end.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CalendarEvent } from "@/backend/types";
import { cn } from "@/lib/cn";
import { dayText } from "@/lib/dates";
import { Button } from "@/ui/Button";
import { EmptyState } from "@/ui/EmptyState";
import { dotStyle, useLook, type OpenEvent } from "./chip";
import { agendaDays, agendaTime, ongoing } from "./layout";
import { dayOf, isBar, longDay, parseDay, shiftDay } from "./when";

/** Days with something drawn at first, and added each time the end comes into view. */
const PAGE = 14;

export interface AgendaViewProps {
  days: Date[];
  today: string;
  events: CalendarEvent[];
  loading: boolean;
  onOpen: OpenEvent;
  calName: (e: CalendarEvent) => string;
  onNew: () => void;
  onImport: () => void;
  /** Absent when Google is connected already. */
  onConnect?: () => void;
  /** The time (ms): what is on now is the raised row, what is over steps back. */
  now: number;
}

export function AgendaView({ days, today, events, loading, onOpen, calName, onNew, onImport, onConnect, now }: AgendaViewProps) {
  const { tint, eventsDb } = useLook();
  const keys = useMemo(() => days.map(dayOf), [days]);
  const list = useMemo(() => agendaDays(keys, events, { eventsDb }), [keys, events, eventsDb]);
  const running = useMemo(() => ongoing(keys[0], events, { eventsDb }), [keys, events, eventsDb]);
  const [allRunning, setAllRunning] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const box = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const more = list.length > shown;
  useEffect(() => {
    const el = end.current;
    if (!more || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((l) => l.some((x) => x.isIntersecting) && setShown((n) => n + PAGE), { root: box.current, rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more, shown]);
  if (loading) return <div className="cal-agenda" aria-busy="true" />;
  if (!list.length && !running.length) {
    return (
      <div className="cal-agenda">
        <EmptyState
          title="Nothing in the next six weeks"
          body="Events you add, calendar files you import and tasks with a day are listed here."
          actions={
            <>
              <Button variant="secondary" onClick={onNew}>New event</Button>
              <Button variant="ghost" onClick={onImport}>Import a calendar file</Button>
              {onConnect ? <Button variant="ghost" onClick={onConnect}>Connect Google Calendar</Button> : null}
            </>
          }
        />
      </div>
    );
  }
  const state = (e: CalendarEvent) => {
    if (e.allDay || isBar(e)) return undefined;
    const from = Date.parse(e.start);
    const to = Math.max(from, Date.parse(e.end));
    return to <= now ? "over" : from <= now ? "now" : undefined;
  };
  const row = (e: CalendarEvent, day: string) => (
    <li key={e.id}>
      <button type="button" className="cal-agenda-row" data-state={e.done ? "over" : state(e)} data-done={e.done ? "" : undefined} data-event-id={e.id} title={calName(e)} onClick={(ev) => onOpen(e, ev.currentTarget)}>
        <span className="cal-agenda-time tabular">{agendaTime(e, day)}</span>
        <span className="cal-mark" style={dotStyle(tint(e))} />
        <span className="cal-agenda-title truncate">{e.title}</span>
        {e.location ? <span className="cal-agenda-place truncate">{e.location}</span> : null}
      </button>
    </li>
  );
  return (
    <div className="cal-agenda" ref={box}>
      {running.length ? (
        <div className="cal-agenda-ongoing">
          <button type="button" className="cal-agenda-more" aria-expanded={allRunning} onClick={() => setAllRunning(!allRunning)}>
            Ongoing: {running.slice(0, 2).map((e) => e.title).join(", ")}
            {running.length > 2 ? ` and ${running.length - 2} more` : ""}
          </button>
          {allRunning ? <ul className="cal-agenda-list">{running.map((e) => row(e, keys[0]))}</ul> : null}
        </div>
      ) : null}
      {/* No staggered arrival (1.0 brief §4): the agenda arrives with the view's own transition, all at once. */}
      {list.slice(0, shown).map(({ day, items }) => {
        const near = day === today ? "Today" : day === shiftDay(today, 1) ? "Tomorrow" : dayText(parseDay(day), { weekday: "long" });
        return (
          <section key={day} className="cal-agenda-day" aria-label={longDay(day)}>
            <h2 className={cn("cal-agenda-date", day === today && "is-today")}>
              {near}
              <span>{dayText(parseDay(day), { month: "long", day: "numeric" })}</span>
            </h2>
            <ul className="cal-agenda-list">{items.map((e) => row(e, day))}</ul>
          </section>
        );
      })}
      {more ? <div ref={end} className="cal-agenda-end" /> : null}
    </div>
  );
}
