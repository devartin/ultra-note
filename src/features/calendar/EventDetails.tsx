/** The details of an event (a popover beside it), and the list of a whole day behind "N more". */
import { MapPin, Pencil, Trash2 } from "lucide-react";
import type { CalendarEvent, Reminder, Route } from "@/backend/types";
import { useUi } from "@/stores/ui";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { dotStyle, isLater, useLook, type OpenEvent } from "./chip";
import { agendaTime, dayItems } from "./layout";
import { kindOf } from "./prefs";
import { RemindMe } from "./reminders";
import { EVENT_REPEATS, repeatOf } from "./series";
import { dayOf, isBar, longDay, shortDay, spanOf, whenText } from "./when";

export interface EventDetailsProps {
  e: CalendarEvent;
  calName: string;
  reminders: Reminder[] | null;
  onClose: () => void;
  onDelete?: () => void;
  onEdit?: () => void;
  /** A task: ticks it, or takes the tick away. Not for a later day of one that repeats. */
  onDone?: (done: boolean) => void;
  /** A task without an hour: asks for one. */
  onTime?: () => void;
  /** Its calendar is switched off (it was opened from search, Home or a reminder): switches it on. */
  onShowCalendar?: () => void;
}

/** "every week until Mar 1" */
function repeatWords({ rrule, start }: { rrule: string; start: string }): string {
  const { repeat, until } = repeatOf(rrule, start.length > 10 ? dayOf(new Date(start)) : start);
  const often = (EVENT_REPEATS.find((r) => r.value === repeat)?.label ?? "Repeats").toLowerCase();
  return until ? `${often} until ${shortDay(until)}` : often;
}

export function EventDetails({ e, calName, onDelete, onEdit, onDone, onTime, onClose, onShowCalendar, reminders }: EventDetailsProps) {
  const { tint, eventsDb } = useLook();
  const isTask = kindOf(e, eventsDb) === "task";
  const isDue = isTask && e.description === "Due";
  const isBill = kindOf(e, eventsDb) === "bill";
  const later = isLater(e, eventsDb);
  const row = e.link?.t === "row" ? e.link.id : null;
  // Your rows follow their date; imported and Google events (read-only) get a reminder at a fixed time.
  const target = later || isBill || e.done
    ? null
    : row
    ? ({ kind: "row", id: row, title: e.title, start: e.start, allDay: e.allDay, repeats: !!e.series } as const)
    : e.source !== "db"
      ? ({ kind: "event", id: e.id, title: e.title, start: e.start, allDay: e.allDay } as const)
      : null;
  // One quiet line instead of badges: which calendar, whether it repeats, and where it can be changed.
  const about = `${calName}${e.series ? `, ${repeatWords(e.series)}` : e.recurring ? ", repeats" : ""}${later ? ". Its day comes when the one before is done." : ""}${e.source === "google" ? ". Change it in Google Calendar." : e.source === "ics" ? ", from a file you imported." : ""}`;
  return (
    <div className="cal-details flex flex-col gap-3">
      <div className="flex items-start gap-2.5">
        <span className="cal-mark mt-1.5" style={dotStyle(tint(e))} />
        {/* Focus lands here when the details open, never on Delete (EE-26). */}
        <div className="min-w-0 flex-1 outline-none" tabIndex={-1} data-autofocus="">
          <div className="text-title text-primary">{e.title}</div>
          <div className="text-body-sm text-secondary tabular">
            {isDue || isBill ? "Due " : ""}
            {whenText(e)}
            {e.done ? ", done" : ""}
          </div>
          {e.amount ? (
            <div className="text-body-sm text-secondary tabular">
              <Amount value={e.amount} />
            </div>
          ) : null}
        </div>
      </div>
      {e.location ? (
        <div className="flex items-center gap-2 text-body-sm text-secondary">
          <MapPin size={14} className="flex-none text-tertiary" aria-hidden />
          <span className="min-w-0 break-words">{e.location}</span>
        </div>
      ) : null}
      {e.description && !isDue ? <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words text-body-sm text-secondary">{e.description}</p> : null}
      <p className="text-caption text-tertiary">
        {about}
        {onShowCalendar ? (
          <>
            {" "}
            Its calendar is hidden.{" "}
            <button type="button" className="cal-show" onClick={onShowCalendar}>
              Show it
            </button>
          </>
        ) : null}
      </p>
      {onDone || onTime || target ? (
        <div className="flex flex-wrap items-center gap-2">
          {onDone ? (
            <Button size="sm" variant="secondary" onClick={() => onDone(!e.done)}>
              {e.done ? "Not done" : "Mark done"}
            </Button>
          ) : null}
          {onTime ? (
            <Button size="sm" variant="secondary" onClick={onTime}>
              Pick a time
            </Button>
          ) : null}
          {target ? <RemindMe target={target} reminders={reminders} /> : null}
        </div>
      ) : null}
      {e.link || onDelete ? (
        <div className="flex items-center gap-2 border-t border-subtle pt-3">
          {onDelete ? (
            <Button size="sm" variant="destructive-ghost" icon={Trash2} onClick={onDelete}>
              Delete
            </Button>
          ) : null}
          <span className="flex-1" />
          {onEdit ? (
            <Button size="sm" variant="ghost" icon={Pencil} onClick={onEdit}>
              Edit
            </Button>
          ) : null}
          {e.link ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                useUi.getState().openPeek(e.link as Route);
              }}
            >
              {isTask ? "Open task" : isBill ? "Open bill" : "Open"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Everything on one day: all-day first, then by time. */
export function DayList({ day, events, onOpen, onNew, onWeek }: { day: string; events: CalendarEvent[]; onOpen: OpenEvent; onNew: () => void; onWeek?: () => void }) {
  const { tint, eventsDb } = useLook();
  const items = dayItems(events, day, { eventsDb });
  return (
    <div className="cal-day-pop">
      <h2 className="cal-day-pop-title" tabIndex={-1} data-autofocus="">
        {longDay(day)}
      </h2>
      {items.length ? (
        <ul className="cal-day-pop-list">
          {items.map((e) => (
            <li key={e.id}>
              <button type="button" className="cal-day-row" data-event-id={e.id} onClick={(ev) => onOpen(e, ev.currentTarget)}>
                <span className="cal-mark" style={dotStyle(tint(e))} />
                <span className="min-w-0 flex-1 truncate">{e.title}</span>
                {isBar(e) && spanOf(e).last <= day ? null : <span className="cal-day-when tabular">{agendaTime(e, day)}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-1 text-body-sm text-tertiary">Nothing planned.</p>
      )}
      <div className="flex items-center gap-2 border-t border-subtle pt-2">
        <Button size="sm" variant="ghost" onClick={onNew}>
          New event
        </Button>
        {onWeek ? (
          <Button size="sm" variant="ghost" onClick={onWeek}>
            See the week
          </Button>
        ) : null}
      </div>
    </div>
  );
}
