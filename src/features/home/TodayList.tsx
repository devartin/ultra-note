/**
 * Today: one list. Events and tasks together in time order, then tasks without a time, late ones first. A column of times on
 * the left says when; a small square in its calendar's colour marks an event, a circle a task; what is happening now is the
 * one raised row. At rest it shows seven rows and one line that opens the rest in place.
 */
import { CalendarDays, ListChecks } from "lucide-react";
import { memo, useMemo, useState } from "react";
import type { CalendarEvent, Id } from "@/backend/types";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { clockText } from "@/features/calendar/clock";
import { dayOfStart, focusCalendar } from "@/features/calendar/focus";
import { useUi } from "@/stores/ui";
import { hue } from "@/charts/hue";
import { Checkbox } from "@/ui/Checkbox";
import { MenuItem } from "@/ui/Menu";
import { useHeldOrder } from "@/ui/motion/useHeldOrder";
import { Section } from "@/ui/Section";
import { BlockMenu, openNote } from "./blocks";
import { atRest, inOrder, moreLabel, type ListItem } from "./today";

export interface TaskItem extends ListItem {
  kind: "task";
  title: string;
  /** The column of times: "9:30 AM", "5 days late", or nothing. */
  when: string;
  /** Where it comes from, when that is not Tasks ("Today’s note", "Inbox"). */
  note?: string;
  toggle: (checked: boolean) => void;
  open: () => void;
}

export interface EventItem extends ListItem {
  kind: "event";
  event: CalendarEvent;
}

type Item = TaskItem | EventItem;

/** Opens an event: its row beside Home when it has one, else its details on the Calendar. */
export function openEvent(e: CalendarEvent): void {
  if (e.link) {
    useUi.getState().openPeek(e.link);
    return;
  }
  focusCalendar({ day: dayOfStart(e.start), eventId: e.id });
  navigate({ t: "calendar" });
}

const keyOf = (i: Item) => i.key;

/** "45 min", "1 hr", "1 hr 30 min": how long an event lasts. */
function lasts(e: CalendarEvent): string {
  const min = Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60_000);
  if (!(min > 0)) return "";
  const h = Math.floor(min / 60);
  return [h ? `${h} hr` : "", min % 60 ? `${min % 60} min` : ""].filter(Boolean).join(" ");
}

const EventRow = memo(function EventRow({ e, state, current }: { e: CalendarEvent; state: "past" | "now" | "next"; current: boolean }) {
  const live = state === "now";
  return (
    <button type="button" data-home-item="" data-state={state} data-current={current ? "" : undefined} className="hm-row hm-event" onClick={() => openEvent(e)}>
      <span className="hm-time tabular">{e.allDay ? "All day" : live ? "Now" : clockText(e.start)}</span>
      <span className="hm-mark" aria-hidden style={{ ["--c" as string]: hue(e.color, "blue") }} />
      <span className="hm-row-title">{e.title || "Untitled event"}</span>
      {/* One more fact at most: when it ends while it is on, else where it is, else how long it takes. */}
      <span className="hm-row-meta tabular">{live ? `until ${clockText(e.end)}` : e.location || (e.allDay ? "" : lasts(e))}</span>
    </button>
  );
});

export interface TodayListProps {
  events: readonly CalendarEvent[];
  tasks: readonly TaskItem[];
  now: number;
  /** Tasks app, when it is set up. */
  tasksApp?: Id;
  /** Due tasks beyond the ones listed (the read model sends at most 20). */
  beyond: number;
  /** The tasks just added without a day, under the name Tasks has for them. */
  inbox?: boolean;
  onHide: () => void;
}

export const TodayList = memo(function TodayList({ events, tasks, now, tasksApp, beyond, inbox = false, onHide }: TodayListProps) {
  const [open, setOpen] = useState(false);
  const items = useMemo(() => {
    const rows = events.map((e): EventItem => ({ key: `event:${e.id}`, kind: "event", at: Date.parse(e.start), allDay: e.allDay, past: !e.allDay && Date.parse(e.end) <= now, event: e }));
    return inOrder<Item>([...rows, ...tasks], rows.every((e) => e.allDay || e.past));
  }, [events, tasks, now]);
  // A ticked row keeps its place while its tick and strike draw, leaves with a 160 ms fade + 4 px, and only then does
  // the list re-sort, the rows that move gliding (motion/heldOrder.ts; MOT-06).
  const order = useHeldOrder(items, keyOf);
  const all = order.items ?? [];
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NONE);
  const rest = atRest(all, ticked);
  const shown = open ? all : rest.rows;
  const label = moreLabel(rest, beyond);
  // Of the events that are on, the one raised row is the one the headline counts down: it ends first.
  const live = shown.filter((i): i is EventItem => i.kind === "event" && !i.past && !i.allDay && (i.at ?? 0) <= now);
  const current = live.reduce<EventItem | null>((a, b) => (a && Date.parse(a.event.end) <= Date.parse(b.event.end) ? a : b), null)?.key;
  const toTasks = () => tasksApp && navigate({ t: "app", instanceId: tasksApp });
  return (
    <Section
      className="hm-section hm-today"
      title={inbox ? "Inbox" : "Today"}
      aria-label={inbox ? "Inbox" : "Today"}
      data-reveal=""
      action={
        inbox ? (
          <button type="button" className="hm-quiet-link" onClick={() => tasksApp && navigate({ t: "app", instanceId: tasksApp, tab: "tasks:inbox" })}>
            Open in Tasks
          </button>
        ) : (
          <>
            <BlockMenu block="today" onHide={onHide}>
              <MenuItem icon={CalendarDays} onSelect={() => navigate({ t: "calendar" })}>
                Open calendar
              </MenuItem>
              {tasksApp ? (
                <MenuItem icon={ListChecks} onSelect={toTasks}>
                  Open Tasks
                </MenuItem>
              ) : null}
            </BlockMenu>
            <button type="button" className="hm-quiet-link" onClick={openNote}>
              Open today’s note
            </button>
          </>
        )
      }
    >
      <ul className="hm-list" ref={order.listRef} data-untimed={shown.some((i) => i.kind === "event" || i.when) ? undefined : ""}>
        {shown.map((i) =>
          i.kind === "event" ? (
            <li key={i.key} data-key={i.key}>
              <EventRow e={i.event} state={i.past ? "past" : !i.allDay && (i.at ?? 0) <= now ? "now" : "next"} current={i.key === current} />
            </li>
          ) : (
            // The whole row opens the task; its title is the control the keyboard and assistive tech use.
            <li key={i.key} data-key={i.key} className={cn("hm-row hm-todo", i.checked && "is-done")} onClick={(e) => !(e.target as HTMLElement).closest("button, .emp-check-hit") && i.open()}>
              <span className={cn("hm-time tabular", i.late && !i.checked && "is-late")}>{i.when}</span>
              <Checkbox
                shape="round"
                checked={!!i.checked}
                onCheckedChange={(v) => {
                  order.touch(i.key);
                  setTicked((s) => new Set(s).add(i.key));
                  i.toggle(v);
                }}
                aria-label={i.checked ? `Mark “${i.title}” not done` : `Complete “${i.title}”`}
              />
              <button type="button" data-home-item="" data-toggle="" className="hm-row-title hm-todo-title" onClick={i.open} aria-keyshortcuts="x">
                {i.title}
              </button>
              <span className="hm-row-meta">{(!inbox && i.note) || ""}</span>
            </li>
          ),
        )}
      </ul>
      {all.length ? null : (
        <p className="hm-empty-line" data-home-empty="">
          Nothing due today. Type above to add something.
        </p>
      )}
      {label || open ? (
        <div className="hm-list-foot">
          {open ? (
            <button type="button" data-home-item="" className="hm-quiet-link" aria-expanded onClick={() => setOpen(false)}>
              Show less
            </button>
          ) : label ? (
            <button type="button" data-home-item="" className="hm-quiet-link tabular" aria-expanded={false} onClick={() => setOpen(true)}>
              {label}
            </button>
          ) : null}
          {open && beyond > 0 && tasksApp ? (
            <button type="button" data-home-item="" className="hm-quiet-link tabular" onClick={toTasks}>
              See {beyond} more in Tasks
            </button>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
});

const NONE: ReadonlySet<string> = new Set();
