/** A reminder on a repeating event rings before every one of its times (the cases of crates/emp-store/tests/reminders_series.rs). */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CalendarEvent, Id } from "@/backend/types";
import { tick } from "@/backend/mock/commands/reminder";
import { mockApi } from "@/test/helpers";

const at = vi.hoisted(() => ({ api: null as unknown }));
vi.mock("@/backend", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: new Proxy({}, { get: (_t, k) => (at.api as Record<string, unknown>)[k as string] }),
}));
const { setReminder } = await import("./reminders");
const { addEvent, deletion, editEvent, ensureEventsDb } = await import("./store");
const { draftOf, newDraft, setStart } = await import("./when");

const time = (day: string, clock = "18:00") => new Date(`${day}T${clock}:00`).getTime();
let env: Awaited<ReturnType<typeof mockApi>>;
let db: Id;
let row: Id;
const clock = (ms: number) => {
  vi.setSystemTime(ms);
  env.backend.ctx.clock.now = () => ms;
};

const events = async (): Promise<CalendarEvent[]> => (await env.api.calendar.events({ from: "2026-11-01", to: "2027-03-01", sources: ["db"] })).filter((e) => e.calendarId === db);
const on = async (day: string) => (await events()).find((e) => new Date(e.start).toLocaleDateString("en-CA") === day)!;
const open = async (id = row) => (await env.api.reminder.list({ from: 0, to: time("2027-12-01") })).filter((r) => r.targetId === id && !r.fired);
/** The day and time the next reminder is for: it rings ten minutes before. */
const next = async (id = row) => {
  const r = (await open(id))[0];
  return r ? new Date(r.fireAt + 600_000).toLocaleString("sv").slice(0, 16) : null;
};
const remind = (e: CalendarEvent, once = false) => setReminder({ kind: "row", id: row, title: e.title, start: e.start, allDay: e.allDay, once }, new Date(Date.parse(e.start) - 600_000), null, true);
const rings: string[] = [];
const ring = (ms: number) => {
  clock(ms);
  rings.length = 0;
  tick(env.backend.ctx);
  tick(env.backend.ctx);
  return rings.length;
};

beforeEach(async () => {
  vi.useFakeTimers({ now: time("2026-11-26", "09:00"), toFake: ["Date"] });
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  env = await mockApi({ freeze: time("2026-11-26", "09:00") });
  at.api = env.api;
  const emit = env.backend.ctx.emit.bind(env.backend.ctx);
  env.backend.ctx.emit = ((name: string, p: { text?: string }) => {
    if (name === "reminder:due" && p.text?.startsWith("Club")) rings.push(p.text);
    return (emit as (n: string, x: unknown) => void)(name, p);
  }) as typeof env.backend.ctx.emit;
  db = await ensureEventsDb(env.api, (await env.api.workspace.list({}))[0].id);
  row = await addEvent(env.api, db, { ...newDraft("2026-11-27", "18:00", "19:00"), title: "Club", repeat: "week" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("it rings before every time, whichever one it was set on", async () => {
  await remind(await on("2026-12-11"));
  expect(await next()).toBe("2026-11-27 18:00");
  for (const [day, then] of [["2026-11-27", "2026-12-04 18:00"], ["2026-12-04", "2026-12-11 18:00"], ["2026-12-11", "2026-12-18 18:00"]]) {
    expect(ring(time(day, "17:51")), day).toBe(1);
    expect(await next()).toBe(then);
  }
});

test("days taken out, moves of the series and its end are followed", async () => {
  await remind(await on("2026-11-27"));
  await (await deletion(env.api, await on("2026-11-27"), "one")).redo();
  expect(await next()).toBe("2026-12-04 18:00");
  const before = { ...draftOf(await on("2026-12-04")), scope: "all" as const };
  await editEvent(env.api, db, row, before, setStart(before, { day: "2026-12-05", start: "20:00" }));
  expect(await next()).toBe("2026-12-05 20:00");
  await (await deletion(env.api, await on("2026-12-12"), "later")).redo();
  expect(ring(time("2026-12-05", "19:55"))).toBe(1);
  expect(await open()).toEqual([]);
  expect(ring(time("2026-12-12", "20:00"))).toBe(0);
});

test("one day moved by itself takes its reminder along; the others keep theirs", async () => {
  await remind(await on("2026-11-27"));
  const before = draftOf(await on("2026-12-04"));
  await editEvent(env.api, db, row, before, setStart(before, { day: "2026-12-03", start: "12:00" }));
  const own = (await on("2026-12-03")).link!;
  expect(await next((own as { id: Id }).id)).toBe("2026-12-03 12:00");
  expect(ring(time("2026-11-27", "17:55"))).toBe(1);
  expect(await next()).toBe("2026-12-11 18:00");
});

test("this one only rings once, on its day", async () => {
  await remind(await on("2026-12-04"), true);
  expect(ring(time("2026-11-27", "17:55"))).toBe(0);
  expect(ring(time("2026-12-04", "17:55"))).toBe(1);
  expect(await open()).toEqual([]);
});

test("a snoozed one comes back, then the next time has its own", async () => {
  const id = await remind(await on("2026-11-27"));
  expect(ring(time("2026-11-27", "17:50"))).toBe(1);
  await env.api.reminder.snooze({ id, minutes: 5 });
  expect(ring(time("2026-11-27", "17:55"))).toBe(1);
  expect(await next()).toBe("2026-12-04 18:00");
});

test("an event that begins to repeat keeps its reminder for every time", async () => {
  const solo = await addEvent(env.api, db, { ...newDraft("2026-11-28", "10:00", "11:00"), title: "Club two" });
  const start = new Date(time("2026-11-28", "10:00")).toISOString();
  await setReminder({ kind: "row", id: solo, title: "Club two", start }, new Date(Date.parse(start) - 600_000), null, true);
  const before = draftOf(await on("2026-11-28"));
  await editEvent(env.api, db, solo, before, { ...before, repeat: "day" });
  expect(ring(time("2026-11-28", "09:51"))).toBe(1);
  expect(await next(solo)).toBe("2026-11-29 10:00");
});
