/** The Calendar's own commands for the palette. Each asks the Calendar (focus.ts), which does it once it is open. */
import type { AppCommand } from "@/app/commands";
import { navigate } from "@/app/router";
import { useVault } from "@/stores/vault";
import { askCalendar, type CalendarIntent } from "./focus";

const open = () => useVault.getState().phase === "shell";
const ask = (intent: CalendarIntent) => () => {
  askCalendar(intent);
  navigate({ t: "calendar" });
};
const command = (id: string, title: string, icon: string, intent: CalendarIntent, keywords: string[], shortcut?: string): AppCommand => ({
  id: `calendar.${id}`,
  title,
  section: "Calendar",
  scope: "calendar",
  icon,
  keywords,
  searchOnly: true,
  when: open,
  run: ask(intent),
  ...(shortcut ? { shortcut } : {}),
});

export const commands: AppCommand[] = [
  command("month", "Calendar: month", "calendar", { kind: "view", view: "month" }, ["month view"], "m"),
  command("week", "Calendar: week", "calendar", { kind: "view", view: "week" }, ["week view", "hours"], "w"),
  command("agenda", "Calendar: agenda", "calendar", { kind: "view", view: "agenda" }, ["agenda view", "upcoming events", "list of events"], "a"),
  command("today", "Go to today", "calendar-days", { kind: "today" }, ["calendar today", "this week", "this month"], "t"),
  command("goto", "Go to a date", "calendar-days", { kind: "goto" }, ["jump to a day", "calendar date"], "g"),
  command("calendars", "Show or hide calendars", "calendar", { kind: "calendars" }, ["list of calendars", "calendar colors", "rename a calendar", "hidden calendars"], "c"),
  command("reminders", "Show reminders", "calendar-days", { kind: "reminders" }, ["reminder list", "due reminders", "snooze"]),
  command("repeat", "New repeating event", "repeat", { kind: "new", repeat: true }, ["recurring event", "weekly event", "every week", "event that repeats", "birthday"]),
  command("plan", "Plan my week", "calendar-check", { kind: "plan" }, ["tasks to place", "schedule tasks", "time blocking", "drag tasks", "plan the day"]),
  command("bills", "Show bills on the calendar", "wallet", { kind: "bills" }, ["bills", "rent day", "due bills", "paydays", "subscriptions"]),
  command("import", "Import a calendar file", "calendar-plus", { kind: "import" }, ["ics", "ical", "outlook calendar", "apple calendar"]),
  command("export", "Export your events", "file-down", { kind: "export" }, ["ics", "ical", "save calendar"]),
  command("table", "Open your events as a table", "table-2", { kind: "table" }, ["events table", "events page", "events database", "list of my events"]),
  command("sync", "Sync Google Calendar", "calendar", { kind: "sync" }, ["google", "refresh calendar"]),
];
