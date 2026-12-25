/**
 * The Calendar and the other tools: finished tasks, later days of repeating ones and Money's bills on it; ticking, placing
 * and un-placing a task; the tasks that wait for an hour; and a project whose tasks are a list of Tasks.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { CalendarEvent, Id } from "@/backend/types";
import { mockApi } from "@/test/helpers";

const at = vi.hoisted(() => ({ api: null as unknown }));
vi.mock("@/backend", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: new Proxy({}, { get: (_t, k) => (at.api as Record<string, unknown>)[k as string] }),
}));

const { useWorkspace } = await import("@/stores/workspace");
const { useTree } = await import("@/stores/tree");
const { useUndo } = await import("@/stores/undo");
const { placeTask, planTask, tickTask, unplanTask, waitingTasks } = await import("./taskMoves");
const { tasksDbNow } = await import("@/features/lifeapps/moveTasks");
const { read, dayOf, optIs } = await import("@/features/lifeapps/cells");
const { readWhen } = await import("@/features/lifeapps/apps/WhenDialog");
const { takenOn } = await import("./WeekView");
const { databaseOf, isHidden, kindOf, sourceKey, withShown } = await import("./prefs");
const { inWorkspace, listSources } = await import("./sources");
const { ensureList, followName, linkOf, projectOfList } = await import("@/features/projects/projectList");
const { habitReminder, reminderAlong, reminderClock } = await import("@/features/lifeapps/habitReminder");
const { changeRow } = await import("@/features/lifeapps/undoRows");
const { tick: scheduler } = await import("@/backend/mock/commands/reminder");

const NOW = Date.parse("2026-11-26T15:30:00Z");
const TODAY = "2026-11-26";
let env: Awaited<ReturnType<typeof mockApi>>;
beforeEach(async () => {
  env = await mockApi({ freeze: NOW });
  at.api = env.api;
  const ws = (await env.api.workspace.list({}))[0];
  const open = await env.api.workspace.open({ id: ws.id });
  useWorkspace.setState({ workspace: open.workspace, lifeapps: open.lifeapps } as never);
  useTree.setState({ workspaceId: ws.id, byId: new Map(open.pages.map((p) => [p.id, p])) } as never);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

const events = (from: string, to: string, all = true) => env.api.calendar.events({ from, to, sources: ["db"], ...(all ? { include: ["done", "repeats", "bills"] as const } : {}) } as never) as Promise<CalendarEvent[]>;
async function task(title: string, cells: { due?: string; time?: boolean; repeat?: string; status?: string } = {}) {
  const db = (await tasksDbNow())!;
  const status = db.p("task.status")!;
  const row = await env.api.db.rowCreate({
    databaseId: db.id,
    values: {
      [db.p("task.title")!.id]: { t: "text", v: [{ text: title }] },
      [status.id]: { t: "status", v: (status.config.options as { id: Id; name: string }[]).find((o) => o.name === (cells.status ?? "Scheduled"))!.id },
      ...(cells.due ? { [db.p("task.due")!.id]: { t: "date" as const, v: { start: cells.due, time: !!cells.time } } } : {}),
      ...(cells.repeat ? { [db.p("task.recurrence")!.id]: { t: "recurrence" as const, v: { rrule: cells.repeat, dtstart: (cells.due ?? TODAY).slice(0, 10), mode: "schedule" as const } } } : {}),
    },
  });
  const now = async () => {
    const r = (await env.api.db.rowGet({ id: row.id })).row;
    const [due, planned] = [read.date(r, db.p("task.due")), read.date(r, db.p("task.scheduled"))];
    return { due, planned, done: optIs(read.opt(r, status), "done") };
  };
  const event = async () => (await events("2026-11-01", "2026-12-31")).find((e) => e.id === row.id)!;
  return { id: row.id, db, now, event };
}

describe("on the Calendar", () => {
  test("a repeating task is on every later day, at its time, and only there when it is asked for", async () => {
    await task("Stand up", { due: new Date(2026, 10, 27, 9, 30).toISOString(), time: true, repeat: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" });
    const mine = (await events("2026-11-27", "2026-12-04")).filter((e) => e.title === "Stand up");
    expect(mine.map((e) => [dayOf({ start: e.start, time: true }), e.recurring])).toEqual([["2026-11-27", false], ["2026-11-30", true], ["2026-12-01", true], ["2026-12-02", true], ["2026-12-03", true], ["2026-12-04", true]]);
    expect(mine.every((e) => new Date(e.start).getHours() === 9)).toBe(true);
    expect(new Set(mine.map((e) => e.id)).size).toBe(6);
    expect((await events("2026-11-27", "2026-12-04", false)).filter((e) => e.title === "Stand up")).toHaveLength(1);
  });

  test("a rule that ends shows nothing after its end", async () => {
    await task("Pills", { due: "2026-11-27", repeat: "FREQ=DAILY;UNTIL=20261129" });
    expect((await events("2026-11-27", "2026-12-04")).filter((e) => e.title === "Pills").map((e) => e.start)).toEqual(["2026-11-27", "2026-11-28", "2026-11-29"]);
  });

  test("bills are on their due days with what they cost; income is a calendar of its own, off until asked for", async () => {
    const all = (await events("2026-11-20", "2026-12-20")).filter((e) => kindOf(e) === "bill");
    expect(all.length).toBeGreaterThan(2);
    expect(all.every((e) => e.allDay && e.recurring && !!e.link)).toBe(true);
    expect(all.some((e) => e.amount && Number(e.amount.amount) > 0)).toBe(true);
    expect((await events("2026-11-20", "2026-12-20", false)).some((e) => kindOf(e) === "bill")).toBe(false);
    const income = all.find((e) => e.calendarId !== databaseOf(e.calendarId))!;
    const bill = all.find((e) => e.calendarId === databaseOf(e.calendarId))!;
    expect([isHidden({}, sourceKey(income)), isHidden({}, sourceKey(bill))]).toEqual([true, false]);
    expect(isHidden(withShown({}, sourceKey(income), true), sourceKey(income))).toBe(false);
    expect(isHidden(withShown(withShown({}, sourceKey(bill), false), sourceKey(bill), true), sourceKey(bill))).toBe(false);
    expect(inWorkspace([income, bill], useTree.getState().byId, true)).toHaveLength(2);
    const sources = listSources({ google: [], locals: [], events: [income, bill], databases: [], tints: {}, titleOf: () => "Recurring" });
    expect(sources.map((s) => s.label)).toEqual(["Bills", "Income and transfers"]);
  });

  test("ticking a task keeps it in sight, and one Undo opens it again", async () => {
    const t = await task("Submit report", { due: "2026-11-27" });
    await tickTask(await t.event(), true);
    expect((await t.now()).done).toBe(true);
    expect((await t.event()).done).toBe(true);
    expect((await events("2026-11-27", "2026-11-27", false)).some((e) => e.id === t.id)).toBe(false);
    await useUndo.getState().undo();
    expect((await t.now()).done).toBe(false);
    await tickTask(await t.event(), true);
    await tickTask(await t.event(), false);
    expect((await t.event()).done).toBeUndefined();
  });
});

describe("giving a task its hour", () => {
  test("dropped on an hour it is planned there, its due day stays, and it can go back", async () => {
    const t = await task("Write the talk", { due: "2026-11-30" });
    await placeTask(t.db.id, t.id, { day: "2026-11-27", minute: 13 * 60 + 15 }, () => "");
    const got = await t.now();
    expect(new Date(got.planned!.start)).toEqual(new Date(2026, 10, 27, 13, 15));
    expect(Date.parse(got.planned!.end!) - Date.parse(got.planned!.start)).toBe(30 * 60_000);
    expect(got.due!.start).toBe("2026-11-30");
    await unplanTask(await t.event(), "");
    expect((await t.now()).planned).toEqual({ start: "2026-11-27", time: false });
    await useUndo.getState().undo();
    await useUndo.getState().undo();
    expect((await t.now()).planned).toBeNull();
  });

  test("planned after the day it was due, the due day moves along: it is not late before its hour comes", async () => {
    const t = await task("Call the bank", { due: "2026-11-20" });
    await planTask(t.db.id, t.id, new Date(2026, 10, 27, 15), new Date(2026, 10, 27, 15, 45), "");
    expect((await t.now()).due!.start).toBe("2026-11-27");
  });

  test("the list holds what is late or in these days without an hour, and nothing that has one", async () => {
    const late = await task("Late one", { due: "2026-11-20" });
    const here = await task("This week", { due: "2026-11-28" });
    const timed = await task("Has a time", { due: new Date(2026, 10, 28, 9).toISOString(), time: true });
    const far = await task("Next month", { due: "2026-12-28" });
    const done = await task("Done", { due: "2026-11-28", status: "Done" });
    const ids = (await waitingTasks(late.db, "2026-11-22", "2026-11-28", TODAY)).list.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining([late.id, here.id]));
    for (const t of [timed, far, done]) expect(ids).not.toContain(t.id);
  });

  test("what can be typed", () => {
    const day = readWhen("friday", TODAY, 30);
    expect(day).toEqual({ day: "2026-11-27" });
    const timed = readWhen("fri 3pm for 45 min", TODAY, 30) as { start: Date; end: Date };
    expect([timed.start, timed.end]).toEqual([new Date(2026, 10, 27, 15), new Date(2026, 10, 27, 15, 45)]);
    const own = readWhen("tomorrow 9am", TODAY, 90) as { start: Date; end: Date };
    expect(own.end.getTime() - own.start.getTime()).toBe(90 * 60_000);
    expect([readWhen("", TODAY, 30), readWhen("lunch with Ann", TODAY, 30)]).toEqual([null, null]);
  });

  test("how full a day is counts two things at once only once", () => {
    expect(takenOn([])).toBe("");
    expect(takenOn([{ from: 540, to: 600 }, { from: 570, to: 630 }, { from: 700, to: 730 }])).toBe("2 h");
    expect(takenOn([{ from: 540, to: 570 }])).toBe("30 min");
    expect(takenOn([{ from: 0, to: 330 }])).toBe("5 h 30");
  });
});

describe("a project's tasks", () => {
  const setup = async (title: string) => {
    const inst = useWorkspace.getState().lifeapps.find((i) => i.appId === "life-os")!;
    const ws = useWorkspace.getState().workspace!;
    const { meta } = await env.api.page.create({ workspaceId: ws.id, parentId: null, kind: "doc", title, flags: { project: true } });
    useTree.setState((s) => ({ byId: new Map(s.byId).set(meta.id, meta) }));
    const lists = () => env.api.lifeos.lists({ instanceId: inst.id });
    return { inst, page: meta, lists };
  };

  test("the first task makes one list, found from both sides, that follows the project's name", async () => {
    const { inst, page, lists } = await setup("Kitchen remodel");
    const before = (await lists()).length;
    const id = await ensureList(inst.id, page.id, page.title, await lists());
    expect(await ensureList(inst.id, page.id, page.title, await lists())).toBe(id);
    expect((await lists()).length).toBe(before + 1);
    expect(await projectOfList(id)).toBe(page.id);
    const link = (await linkOf(page.id))!;
    const list = (await lists()).find((l) => l.id === id)!;
    const after = await followName(inst.id, page.id, "Kitchen 2027", link, list);
    expect((await lists()).find((l) => l.id === id)!.name).toBe("Kitchen 2027");
    // A list you named yourself keeps its name.
    const own = { id, name: "My kitchen list" };
    expect(await followName(inst.id, page.id, "Kitchen 2028", after, own)).toBe(after);
  });

  test("a list that already has the project's name becomes it, instead of a second one", async () => {
    const first = await setup("Something else");
    const had = (await first.lists())[0];
    const { inst, page, lists } = await setup(had.name.toUpperCase());
    expect(await ensureList(inst.id, page.id, page.title, await lists())).toBe(had.id);
    // It is taken now: another project of that name gets a list of its own.
    const other = await setup(had.name);
    expect(await ensureList(inst.id, other.page.id, other.page.title, await lists())).not.toBe(had.id);
  });
});

test("a habit's reminder is saved with the form, undone with it, and quiet once the habit is done", async () => {
  const inst = useWorkspace.getState().lifeapps.find((i) => i.appId === "habits")!;
  const view = await env.api.habits.view({ instanceId: inst.id, today: TODAY, heatDays: 0 });
  const done = view.habits.find((h) => h.today?.status === "done")!;
  const open = view.habits.find((h) => h.due && !h.today)!;
  for (const h of [done, open]) await changeRow(h.id, {}, "Edit habit", { along: reminderAlong(h.id, { name: h.name, schedule: "daily" }, "23:15", null, { schedule: "daily" }) });
  expect([reminderClock(await habitReminder(done.id)), reminderClock(await habitReminder(open.id))]).toEqual(["23:15", "23:15"]);
  const rang: string[] = [];
  env.backend.ctx.emit = ((name: string, e: { text: string }) => void (name === "reminder:due" && rang.push(e.text))) as never;
  const later = new Date(2026, 10, 26, 23, 16).getTime();
  env.backend.ctx.clock.now = () => later;
  scheduler(env.backend.ctx);
  expect(rang).toContain(open.name);
  expect(rang).not.toContain(done.name);
  await useUndo.getState().undo();
  expect(await habitReminder(open.id)).toBeNull();
});
