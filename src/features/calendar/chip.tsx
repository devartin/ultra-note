/** An event as a line in the month and in the all-day strip of the week: a chip in its day, or a bar over several. */
import { Check } from "lucide-react";
import { createContext, useContext } from "react";
import type { CalendarEvent, Id } from "@/backend/types";
import { cn } from "@/lib/cn";
import { useSettings } from "@/stores/settings";
import { useDrag } from "./drag";
import type { Bar } from "./layout";
import { kindOf } from "./prefs";
import { isBar, timeRange, whenText } from "./when";

export type OpenEvent = (e: CalendarEvent, el: HTMLElement) => void;

/** What every event needs to be drawn: its colour, and which database is your own. */
export interface EventLook {
  tint: (e: CalendarEvent) => string;
  eventsDb?: Id;
}
export const LookCtx = createContext<EventLook>({ tint: (e) => e.color });
export const useLook = () => useContext(LookCtx);

/** The stored colour names on the seven content colours of LOOK.md §2. */
const HUE: Record<string, string> = { gray: "slate", brown: "amber", orange: "amber", yellow: "amber", green: "green", blue: "blue", purple: "teal", pink: "rose", red: "coral" };
const hue = (color: string) => HUE[color] ?? "slate";
/** `--c-mark` a mark or a block, `--c-fg` words on its tint, `--c-bg` the tint itself. Coral words mean late, so on coral they are ink. */
export function chipStyle(color: string): React.CSSProperties {
  const h = hue(color);
  return { ["--c-mark" as string]: `var(--c-${h})`, ["--c-bg" as string]: `var(--c-${h}-wash)`, ["--c-fg" as string]: h === "coral" ? "var(--text-primary)" : `var(--c-${h}-text)` };
}
export const dotStyle = (color: string): React.CSSProperties => ({ background: `var(--c-${hue(color)})` });

/** "14:00" with the 24-hour clock (EE-26), else "2p" / "9:30a": compact enough for 96px cells. */
export function shortTime(iso: string, clock: 12 | 24): string {
  const d = new Date(iso);
  const h = d.getHours();
  const mm = d.getMinutes();
  if (clock === 24) return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  const hh = ((h + 11) % 12) + 1;
  return `${hh}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "a" : "p"}`;
}

/** What a screen reader hears: the title, its time or its length. */
const spoken = (e: CalendarEvent) => `${e.title}, ${e.allDay ? "all day" : timeRange(e)}${e.done ? ", done" : ""}`;

/** A later day of a task that repeats: it is not there to be done yet. */
export const isLater = (e: CalendarEvent, eventsDb?: Id) => e.recurring && kindOf(e, eventsDb) === "task";
/** The mark of an event, or the tick of a task that is done. */
const Dot = ({ e }: { e: CalendarEvent }) => (e.done ? <Check size={11} strokeWidth={2.6} className="cal-tick" aria-hidden /> : <span className="cal-chip-dot" />);

/** Only what fills the whole day in a calendar (a holiday, a birthday, a trip) is tinted; tasks and rows are not. */
const fills = (e: CalendarEvent, eventsDb?: Id) => isBar(e) && ["own", "google", "ics"].includes(kindOf(e, eventsDb));

/**
 * One line of a day: a mark in its calendar's colour, the title, and the time at the right where there is room for it.
 */
export function Chip({ e, day, onOpen, tabbable, over }: { e: CalendarEvent; day: string; onOpen: OpenEvent; tabbable?: boolean; over?: boolean }) {
  const drag = useDrag();
  const { tint, eventsDb } = useLook();
  const filled = fills(e, eventsDb);
  const clock = useSettings((st) => st.vault?.clock ?? 12);
  const key = `${e.id}@${day}`;
  const can = !!drag?.canDrag(e);
  const time = isBar(e) ? "" : shortTime(e.start, clock);
  return (
    <button
      type="button"
      className={cn("cal-chip", filled ? "is-allday" : "is-timed", over && "is-over", e.done && "is-done", isLater(e, eventsDb) && "is-later")}
      style={chipStyle(tint(e))}
      tabIndex={tabbable ? undefined : -1}
      data-event-id={e.id}
      data-draggable={can ? "" : undefined}
      data-dragging={drag?.dragging === key ? "" : undefined}
      data-landed={drag?.landed === e.id ? "" : undefined}
      onPointerDown={can ? (ev) => drag?.start(ev, { e, key, color: tint(e), mode: "month", day }) : undefined}
      onClick={(ev) => {
        ev.stopPropagation();
        onOpen(e, ev.currentTarget);
      }}
      onDoubleClick={(ev) => ev.stopPropagation()}
      title={time ? `${time} ${e.title}` : e.title}
      aria-label={spoken(e)}
    >
      {filled ? null : <Dot e={e} />}
      <span className="cal-chip-title truncate">{e.title}</span>
      {time ? <span className="cal-chip-time tabular">{time}</span> : null}
    </button>
  );
}

const barStyle = (s: Bar, color: string): React.CSSProperties => ({ ...chipStyle(color), ["--col" as string]: s.col, ["--span" as string]: s.span, ["--y" as string]: `${s.y}px` });

/**
 * One bar over the days an event covers in this week; its edges are square where it goes on. A project of another
 * database is its name and a thin line instead (D8).
 */
export function SpanBar({ s, day, onOpen, tabbable }: { s: Bar; day: string; onOpen: OpenEvent; tabbable?: boolean }) {
  const drag = useDrag();
  const { tint, eventsDb } = useLook();
  const { e } = s;
  const plain = !s.thin && s.span === 1 && !fills(e, eventsDb);
  const key = `${e.id}@${day}`;
  const can = !!drag?.canDrag(e);
  return (
    <button
      type="button"
      className={cn("cal-chip is-span", s.thin ? "is-thin" : plain ? "is-timed" : "is-allday", s.contL && "is-from-before", s.contR && "is-going-on", e.done && "is-done", isLater(e, eventsDb) && "is-later")}
      style={barStyle(s, tint(e))}
      tabIndex={tabbable ? undefined : -1}
      data-event-id={e.id}
      data-draggable={can ? "" : undefined}
      data-dragging={drag?.dragging === key ? "" : undefined}
      data-landed={drag?.landed === e.id ? "" : undefined}
      onPointerDown={can ? (ev) => drag?.start(ev, { e, key, color: tint(e), mode: "month", day }) : undefined}
      onClick={(ev) => {
        ev.stopPropagation();
        onOpen(e, ev.currentTarget);
      }}
      onDoubleClick={(ev) => ev.stopPropagation()}
      title={`${e.title}, ${whenText(e)}`}
      aria-label={spoken(e)}
    >
      {plain ? <Dot e={e} /> : null}
      <span className="truncate">{e.title}</span>
    </button>
  );
}
