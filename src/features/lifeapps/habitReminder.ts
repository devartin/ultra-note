/**
 * The reminder of a habit: a clock time, every day the habit is meant for. Both backends keep quiet on a day it is done,
 * resting or not scheduled, so the rule only has to be right about weekdays (repo/reminders.rs `habit_wants`).
 */
import { api } from "@/backend";
import type { Id, Reminder } from "@/backend/types";
import { reminderOf, restoreReminder, setReminder, settingsZone } from "@/features/calendar/reminders";
import { clockOf, nextClock, repeatFrom } from "@/features/calendar/remindRules";
import type { HabitForm } from "./habits";
import type { Along } from "./undoRows";

const DAY = 86_400_000;

/** The reminder a habit has now. */
export async function habitReminder(id: Id): Promise<Reminder | null> {
  const now = Date.now();
  return reminderOf(await api.reminder.list({ from: now - DAY, to: now + 400 * DAY }), id);
}

/** Its clock time, `HH:MM`. */
export const reminderClock = (r: Reminder | null): string | null => (r?.repeat ? clockOf(r.repeat, settingsZone()) : null);

/** What a new reminder starts at, by the part of the day the habit is for. */
export const START_CLOCK: Record<HabitForm["time"], string> = { morning: "08:00", afternoon: "13:00", evening: "19:00", anytime: "09:00" };

async function remove(id: Id): Promise<void> {
  await api.reminder.delete({ id });
  (await import("@/features/calendar/reminders")).remindersChanged();
}

/** Sets, moves or removes the reminder of a habit that is there. */
export async function setHabitReminder(id: Id, form: Pick<HabitForm, "name" | "schedule">, clock: string | null, was: Reminder | null): Promise<void> {
  if (!clock) {
    if (was) await remove(was.id);
    return;
  }
  const first = repeatFrom(form.schedule === "weekdays" ? "weekdays" : "day", nextClock(clock), settingsZone());
  if (first) await setReminder({ kind: "row", id, title: form.name.trim() }, first.at, was, false, first.repeat);
}

/** The same as a part of saving the form, so one Undo takes back both. Null when nothing about it changes. */
export function reminderAlong(id: Id, form: Pick<HabitForm, "name" | "schedule">, clock: string | null, was: Reminder | null, before: Pick<HabitForm, "schedule">): Along | undefined {
  if (clock === reminderClock(was) && (!clock || (form.schedule === "weekdays") === (before.schedule === "weekdays"))) return undefined;
  return {
    do: () => setHabitReminder(id, form, clock, was),
    undo: async () => {
      if (was) return restoreReminder(was);
      const made = await habitReminder(id);
      if (made) await remove(made.id);
    },
  };
}
