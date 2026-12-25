/**
 * Home's agenda refetches only for databases that can put items on the calendar (3c perf M3: a Money edit made Home
 * ask for today's events again). The apps that do must match the manifests: Rust reads the `task.scheduled`,
 * `task.due` and `deadline.date` roles (src-tauri/src/commands/google.rs ROLE_SOURCES).
 */
/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import type { CalendarEvent, PageMeta } from "@/backend/types";
import { CALENDAR_APPS, feedsCalendar } from "./data";

const MANIFESTS = join(__dirname, "../../../crates/emp-store/lifeapps");
const CALENDAR_ROLES = ['"task.scheduled"', '"task.due"', '"deadline.date"'];

describe("Home agenda refetch", () => {
  it("lists exactly the apps whose manifests carry a calendar role", () => {
    const withRoles = readdirSync(MANIFESTS)
      .filter((f) => f.endsWith(".json"))
      .filter((f) => {
        const text = readFileSync(join(MANIFESTS, f), "utf8");
        return CALENDAR_ROLES.some((r) => text.includes(r));
      })
      .map((f) => (JSON.parse(readFileSync(join(MANIFESTS, f), "utf8")) as { id: string }).id)
      .sort();
    expect(withRoles).toEqual([...CALENDAR_APPS].sort());
  });

  it("skips databases of other apps and keeps standalone and unknown ones", () => {
    const meta = (id: string, appInstanceId?: string) => ({ id, kind: "database", appInstanceId }) as unknown as PageMeta;
    useTree.setState({
      byId: new Map([
        ["txns", meta("txns", "money-1")],
        ["tasks", meta("tasks", "los-1")],
        ["reading", meta("reading")],
      ]),
    } as never);
    useWorkspace.setState({
      lifeapps: [
        { id: "money-1", appId: "money-hq" },
        { id: "los-1", appId: "life-os" },
      ],
    } as never);
    expect(feedsCalendar("txns")).toBe(false);
    expect(feedsCalendar("tasks")).toBe(true);
    expect(feedsCalendar("reading")).toBe(true);
    expect(feedsCalendar("not-in-the-tree")).toBe(true);
  });
});

describe("Agenda now", () => {
  it("moves at the next start or end of a timed event, and not when none is left", async () => {
    const { nextAgendaChange } = await import("./data");
    const ev = (id: string, start: string, end: string, allDay = false) =>
      ({ id, source: "db", calendarId: "c", title: id, start, end, allDay, color: "gray", recurring: false }) as const;
    const events = [
      ev("day", "2026-12-01", "2026-12-01", true),
      ev("a", "2026-12-01T10:30:00Z", "2026-12-01T11:00:00Z"),
      ev("b", "2026-12-01T10:45:00Z", "2026-12-01T12:00:00Z"),
    ];
    const at = (s: string) => Date.parse(s);
    expect(nextAgendaChange(events, at("2026-12-01T10:00:00Z"))).toBe(at("2026-12-01T10:30:00Z"));
    expect(nextAgendaChange(events, at("2026-12-01T10:30:00Z"))).toBe(at("2026-12-01T10:45:00Z"));
    expect(nextAgendaChange(events, at("2026-12-01T10:50:00Z"))).toBe(at("2026-12-01T11:00:00Z"));
    expect(nextAgendaChange(events, at("2026-12-01T11:30:00Z"))).toBe(at("2026-12-01T12:00:00Z"));
    expect(nextAgendaChange(events, at("2026-12-01T12:00:00Z"))).toBeNull();
    expect(nextAgendaChange([], 0)).toBeNull();
  });
});

describe("What belongs on Home", () => {
  const ev = (over: object) => ({ id: "e", source: "db", calendarId: "tasks", title: "x", start: "2026-12-01", end: "2026-12-01", allDay: true, color: "gray", recurring: false, ...over }) as CalendarEvent;
  const apps: Record<string, string | null> = { tasks: "life-os", taxes: "tax-organizer", events: null, projects: null };
  const on = async (e: CalendarEvent, prefs = {}) => (await import("./data")).belongsOnHome(e, "2026-12-01", { eventsDb: "events", ...prefs }, (id) => apps[id]);

  it("keeps your own all-day events and tax deadlines, and leaves a task's due date to the list", async () => {
    expect(await on(ev({ calendarId: "events", start: "2026-11-30", end: "2026-12-02" }))).toBe(true);
    expect(await on(ev({ calendarId: "taxes" }))).toBe(true);
    expect(await on(ev({ calendarId: "tasks" }))).toBe(false);
    expect(await on(ev({ calendarId: "tasks", allDay: false, start: "2026-12-01T10:00:00Z", end: "2026-12-01T11:00:00Z" }))).toBe(true);
  });

  it("shows a project that runs for weeks only on the day it starts", async () => {
    expect(await on(ev({ calendarId: "projects", end: "2026-12-20" }))).toBe(true);
    expect(await on(ev({ calendarId: "projects", start: "2026-11-20", end: "2026-12-20" }))).toBe(false);
  });

  it("leaves out calendars hidden in the Calendar and other workspaces' databases, and keeps Google's", async () => {
    // The Calendar stores "source:id" (its sourceKey), never the bare id.
    expect(await on(ev({ calendarId: "events" }), { hidden: ["db:events"] })).toBe(false);
    expect(await on(ev({ source: "google", calendarId: "work", allDay: false }), { hidden: ["google:work"] })).toBe(false);
    expect(await on(ev({ source: "google", calendarId: "work", allDay: false }), { hidden: ["ics:work"] })).toBe(true);
    expect(await on(ev({ calendarId: "elsewhere" }))).toBe(false);
    expect(await on(ev({ calendarId: "elsewhere", allDay: false }))).toBe(false);
    expect(await on(ev({ source: "google", calendarId: "en.usa#holiday@group.v.calendar.google.com" }))).toBe(true);
  });

  it("knows a public holiday from a birthday", async () => {
    const { isHoliday } = await import("./data");
    expect(isHoliday(ev({ source: "google", calendarId: "en.usa#holiday@group.v.calendar.google.com" }))).toBe(true);
    expect(isHoliday(ev({ source: "google", calendarId: "family@group.calendar.google.com" }))).toBe(false);
    expect(isHoliday(ev({ calendarId: "events" }))).toBe(false);
  });
});

describe("The rest of the month", () => {
  it("counts the days after today and names the next first", async () => {
    const { restOfMonth } = await import("./data");
    expect(restOfMonth("2026-11-26")).toEqual({ daysLeft: 4, until: "2026-12-01" });
    expect(restOfMonth("2026-12-31")).toEqual({ daysLeft: 0, until: "2027-01-01" });
    expect(restOfMonth("2028-02-01")).toEqual({ daysLeft: 28, until: "2028-03-01" });
  });
});
