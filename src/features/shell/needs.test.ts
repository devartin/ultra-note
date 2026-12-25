import { describe, expect, test } from "vitest";
import type { CalendarEvent } from "@/backend/types";
import { nextEvent, timedEvents } from "./needs";

const ev = (title: string, start: string, o: Partial<CalendarEvent> = {}): CalendarEvent => ({ id: title, source: "google", calendarId: "work", title, start, end: start, allDay: false, color: "blue", recurring: false, ...o });

const pages = new Map<string, { appInstanceId?: string }>([["tasks-db", { appInstanceId: "tasks" }], ["my-events", {}]]);

describe("the next event today (top bar)", () => {
  test("timed calendar events only: no all-day ones, no tasks, nothing from another workspace", () => {
    const list = [
      ev("Dinner", "2026-11-26T16:00:00-05:00"),
      ev("Holiday", "2026-11-26", { allDay: true }),
      ev("A task with a time", "2026-11-26T13:30:00-05:00", { source: "db", calendarId: "tasks-db" }),
      ev("Elsewhere", "2026-11-26T12:00:00-05:00", { source: "db", calendarId: "other-workspace" }),
      ev("Mine", "2026-11-26T11:00:00-05:00", { source: "db", calendarId: "my-events" }),
    ];
    expect(timedEvents(list, pages).map((e) => e.title)).toEqual(["Mine", "Dinner"]);
  });

  test("a calendar switched off in the Calendar is off here too", () => {
    const list = [ev("Work call", "2026-11-26T11:00:00-05:00"), ev("Mine", "2026-11-26T12:00:00-05:00", { source: "db", calendarId: "my-events" })];
    expect(timedEvents(list, pages, ["google:work"]).map((e) => e.title)).toEqual(["Mine"]);
    expect(timedEvents(list, pages, ["db:my-events"]).map((e) => e.title)).toEqual(["Work call"]);
  });

  test("the first one that has not started, or none", () => {
    const list = [ev("Stand-up", "2026-11-26T09:30:00-05:00"), ev("Sync", "2026-11-26T15:30:00-05:00")];
    expect(nextEvent(list, Date.parse("2026-11-26T10:30:00-05:00"))?.title).toBe("Sync");
    expect(nextEvent(list, Date.parse("2026-11-26T15:30:00-05:00"))).toBeNull();
  });
});
