/**
 * The example day the welcome screen shows beside its two questions (LOOK.md §6): a few ordinary things, and only those that
 * come with what is ticked. Pure data for Home's own components; nothing of it is ever saved.
 */
import { addDays } from "date-fns";
import type { CalendarEvent, HabitView } from "@/backend/types";
import type { TaskItem } from "@/features/home/TodayList";
import type { MoneyGlance } from "@/features/home/data";
import { countryOf } from "@/lib/region";
import { isoDay, toDate } from "@/lib/dates";
import { selectBaseCurrency, useSettings } from "@/stores/settings";

const nothing = () => undefined;

/** The example is always mid-morning: something behind, something on, something ahead. */
export const EXAMPLE_HOUR = 10;
const at = (day: string, h: number, m = 0) => {
  const d = toDate(day);
  d.setHours(h, m, 0, 0);
  return d;
};
export const exampleNow = (day: string): number => at(day, EXAMPLE_HOUR, 42).getTime();

const event = (day: string, id: string, title: string, color: string, from: [number, number], to: [number, number], location?: string): CalendarEvent => ({
  id,
  calendarId: "example",
  source: "google",
  title,
  start: at(day, ...from).toISOString(),
  end: at(day, ...to).toISOString(),
  allDay: false,
  color,
  location,
  recurring: false,
});

export function exampleEvents(day: string): CalendarEvent[] {
  return [
    event(day, "coffee", "Coffee with Ana", "teal", [10, 30], [11, 15]),
    event(day, "dentist", "Dentist", "rose", [14, 0], [14, 45]),
    event(day, "dinner", "Dinner with Leo", "amber", [18, 30], [20, 0]),
  ];
}

export function exampleTasks(day: string, clock: (at: number) => string): TaskItem[] {
  const task = (key: string, title: string, h: number | null, checked = false): TaskItem => {
    const when = h === null ? null : at(day, h).getTime();
    return { key, kind: "task", title, at: when, when: when === null ? "" : clock(when), checked, toggle: nothing, open: nothing };
  };
  return [task("plumber", "Call the plumber", 12), task("invoice", "Send the invoice", 16), task("gift", "Choose a birthday gift for Leo", null)];
}

/** Six days of check-ins, oldest first, and today. Codes as in `HabitView.heat`. */
const habit = (name: string, week: number[], done: boolean): HabitView => ({
  id: name,
  name,
  type: "yes_no",
  schedule: "daily",
  perWeek: 7,
  everyN: null,
  time: "anytime",
  target: null,
  unit: "",
  cue: "",
  due: true,
  weekDone: 0,
  today: done ? { rowId: name, status: "done", value: null } : null,
  streak: 0,
  best: 0,
  rate30: 0,
  heat: [...week, done ? 5 : 1],
});

export const EXAMPLE_HABITS: HabitView[] = [
  habit("Read 20 minutes", [5, 5, 5, 1, 5, 5], true),
  habit("Go for a walk", [5, 1, 5, 5, 5, 5], false),
  habit("Drink water", [5, 5, 5, 5, 1, 5], true),
  habit("Stretch", [1, 5, 5, 1, 5, 1], false),
];

/** What people pay with where they live. */
const EURO = new Set(["AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK"]);
const OWN: Readonly<Record<string, string>> = { GB: "GBP", CA: "CAD", AU: "AUD", NZ: "NZD", CH: "CHF", IN: "INR", JP: "JPY", SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", CZ: "CZK", BR: "BRL", MX: "MXN", ZA: "ZAR", SG: "SGD" };
export function exampleCurrency(locale: string): string {
  const country = countryOf(locale) ?? "";
  return EURO.has(country) ? "EUR" : (OWN[country] ?? selectBaseCurrency(useSettings.getState())); // the example only; the app takes the region's own from Rust
}

export function exampleMoney(day: string, currency: string): MoneyGlance {
  const today = toDate(day);
  const month = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const days = Math.round((month.getTime() - today.getTime()) / 86_400_000);
  const length = Math.round((month.getTime() - new Date(today.getFullYear(), today.getMonth(), 1).getTime()) / 86_400_000);
  // Spent in step with the month, so the example adds up on the 1st as on the 30th.
  const budget = 2400;
  const left = Math.max(180, Math.round(((budget * days) / length) * 1.12));
  return {
    instanceId: "example",
    currency,
    month: "",
    left,
    spent: budget - Math.min(budget, left),
    gone: 1 - (days - 1) / length,
    toReview: 0,
    reviewLabel: "to review",
    daysLeft: Math.max(1, days - 1),
    until: isoDay(addDays(today, days)),
    importedDaysAgo: null,
    alert: null,
  };
}
