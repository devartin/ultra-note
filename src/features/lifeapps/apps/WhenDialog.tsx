/**
 * When a task is for: a line to type it in ("fri 3pm for 45 min") above the month to click in. A day moves the task there;
 * a time plans it (tasks.ts `planCells`). What Enter will do is said before it is done.
 */
import { useState } from "react";
import { clockText } from "@/features/calendar/clock";
import { regionDayFirst } from "@/features/search/dayOrder";
import { dayText, isoDay } from "@/lib/dates";
import { parseNatural } from "@/lib/nlp";
import { Button } from "@/ui/Button";
import { Calendar } from "@/ui/DatePicker";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { readFrom } from "../quickAdd";

export interface WhenTarget {
  /** The task's title, or "5 tasks". */
  title: string;
  /** The day it has now. */
  day?: string;
  /** How long it is planned for when the line does not say. */
  minutes: number;
  /** Several tasks only take a day: they can't all be at three. */
  many?: boolean;
}

/** What a typed line means: a day, a day with a time, or nothing. */
export function readWhen(text: string, today: string, minutes: number): { day: string } | { start: Date; end: Date } | null {
  if (!text.trim()) return null;
  const r = parseNatural(text, readFrom(text, today), { dayFirst: regionDayFirst() });
  // Words that are no day ("lunch with Ann") mean this was not one.
  if (!r.start || r.title.trim()) return null;
  if (!r.hasTime) return { day: isoDay(r.start) };
  const ms = r.durationMinutes ? r.durationMinutes * 60_000 : r.end && r.end > r.start ? r.end.getTime() - r.start.getTime() : minutes * 60_000;
  return { start: r.start, end: new Date(r.start.getTime() + ms) };
}

export function WhenDialog({ target, today, onClose, onDay, onPlan }: { target: WhenTarget | null; today: string; onClose: () => void; onDay: (day: string) => void; onPlan: (start: Date, end: Date) => void }) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()} size="sm" title={target?.many ? "Pick a day" : "Pick a day and time"} description={target?.title}>
      {target ? <WhenForm key={target.title} target={target} today={today} onDay={onDay} onPlan={onPlan} /> : null}
    </Dialog>
  );
}

function WhenForm({ target, today, onDay, onPlan }: { target: WhenTarget; today: string; onDay: (day: string) => void; onPlan: (start: Date, end: Date) => void }) {
  const [text, setText] = useState("");
  const read = target.many ? null : readWhen(text, today, target.minutes);
  const day = read ? ("day" in read ? read.day : isoDay(read.start)) : (target.day ?? today);
  const say = (d: string) => dayText(`${d}T12:00:00`, { weekday: "short", month: "short", day: "numeric", ...(d.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" as const } : {}) });
  const said = !read ? null : "day" in read ? say(read.day) : `${say(isoDay(read.start))} · ${clockText(read.start)} to ${clockText(read.end)}`;
  const go = () => {
    if (!read) return;
    if ("day" in read) onDay(read.day);
    else onPlan(read.start, read.end);
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      {target.many ? null : (
        <div className="lo-when">
          <Input
            aria-label="Day and time"
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            placeholder="fri 3pm for 45 min"
            autoFocus
            helper={<span className="tabular">{said ?? (text.trim() ? "That doesn’t read as a day or a time yet" : "Type it, or click a day")}</span>}
          />
          <Button type="submit" variant="primary" disabled={!read}>
            Set
          </Button>
        </div>
      )}
      <Calendar key={day.slice(0, 7)} className="self-center" value={new Date(`${day}T12:00:00`)} onSelect={(d) => onDay(isoDay(d))} />
    </form>
  );
}
