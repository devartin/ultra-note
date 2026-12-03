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
import type { PageMeta } from "@/backend/types";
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
