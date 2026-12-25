/**
 * The rules of the Tasks app (tasks.ts) on the demo data: Today holds the same tasks as Home, the header's counts and
 * Rust's `lifeos_today`; Scheduled goes by the day a row shows; a typed task keeps its repeat and its day; moving a
 * task to another day keeps its time.
 */
import { describe, expect, test } from "vitest";
import type { CellValue, DbSchema, Id, RowDTO } from "@/backend/types";
import { parseNatural } from "@/lib/nlp";
import { mockApi } from "@/test/helpers";
import { dayOf, keyOf, optionFor, read, write } from "./cells";
import type { AppDb } from "./data";
import { readTab } from "./apps/LifeOS";
import { byWhen, dayCells, landsIn, LANES, laneQuery, listQuery, nextMonday, noDayCells, STATUS_KEYS, todayParts, typedTaskCells, whenLabels, type LaneKey } from "./tasks";

const TODAY = "2026-11-26";
const NOW = new Date(`${TODAY}T10:00:00`);

async function setup() {
  const { api } = await mockApi({ freeze: NOW.getTime() });
  const [ws] = await api.workspace.list();
  const id = (await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.appId === "life-os")!.id;
  const view = () => api.lifeos.today({ instanceId: id, today: TODAY });
  const schema: DbSchema = await api.db.getSchema({ id: (await view()).tasksDatabaseId! });
  const db: AppDb = { id: schema.database.id, title: "Tasks", schema, p: (role) => schema.properties.find((p) => p.role === role) };
  const query = async (override: ReturnType<typeof laneQuery>): Promise<RowDTO[]> => {
    const r = await api.db.query({ databaseId: db.id, override: override!, window: { offset: 0, limit: 500 }, reqId: 1 });
    return "notModified" in r ? [] : r.rows;
  };
  const lane = (l: LaneKey) => query(laneQuery(db, l, TODAY));
  const add = async (values: Record<Id, CellValue>) => (await api.db.rowCreate({ databaseId: db.id, values })).id;
  const row = async (rowId: Id) => (await api.db.rowGet({ id: rowId })).row;
  const type = (text: string, opts?: Parameters<typeof typedTaskCells>[2]) => add(typedTaskCells(db, parseNatural(text, NOW), opts));
  const title = (r: RowDTO) => read.text(r, db.p("task.title"));
  const status = (r: RowDTO) => keyOf(read.opt(r, db.p("task.status")), STATUS_KEYS);
  return { api, id, view, db, query, lane, add, row, type, title, status };
}

describe("what each list shows", () => {
  test("Today is Home's list and the header's counts: late, due, planned and Top 3", async () => {
    const t = await setup();
    const v = await t.view();
    const rows = await t.lane("today");
    expect(rows.length).toBe(v.todosTotal);
    expect(new Set(rows.map((r) => r.id))).toEqual(new Set(v.todos.map((x) => x.id)));
    expect(v.overdue).toBeGreaterThan(0);
    expect(rows.filter((r) => whenLabels(r, t.db, TODAY).some((l) => l.tone === "late")).length).toBe(v.overdue);
    expect(rows.every((r) => t.status(r) !== "done")).toBe(true);
  });

  test("every open task is in one status list, and the lists add up to the open count", async () => {
    const t = await setup();
    const v = await t.view();
    let n = 0;
    for (const l of LANES) if (l.key !== "today" && l.key !== "done") n += (await t.lane(l.key)).length;
    expect(n).toBe(v.open);
  });

  test("Scheduled goes by the day a row shows, whether it is planned or due", async () => {
    const t = await setup();
    const p = (role: string) => t.db.p(role)!.id;
    const scheduled: CellValue = { t: "status", v: (t.db.p("task.status")!.config.options as { id: Id; name: string }[]).find((o) => o.name === "Scheduled")!.id };
    await t.add({ [p("task.title")]: write.text("water plants"), [p("task.status")]: scheduled, [p("task.due")]: write.date("2026-11-30") });
    await t.add({ [p("task.title")]: write.text("planned before it is due"), [p("task.status")]: scheduled, [p("task.scheduled")]: write.date("2026-11-27"), [p("task.due")]: write.date("2026-12-24") });
    const rows = byWhen(t.db, await t.lane("scheduled"));
    const day = (r: RowDTO) => [read.date(r, t.db.p("task.scheduled")), read.date(r, t.db.p("task.due"))].map((v) => dayOf(v)).filter((d): d is string => !!d).sort()[0];
    expect(rows.map(day)).toEqual([...rows.map(day)].sort());
    expect(rows.length).toBeGreaterThan(4);
    // Every row says a day, not only a time.
    for (const r of rows) expect(whenLabels(r, t.db, TODAY)[0].text, t.title(r)).toMatch(/Today|Tomorrow|Yesterday|days ago|days? late|[A-Z][a-z]{2}, /);
    const both = rows.find((r) => t.title(r) === "planned before it is due")!;
    expect(whenLabels(both, t.db, TODAY).map((l) => l.text)).toEqual(["Tomorrow", "due Thu, Dec 24"]);
  });

  test("Done starts with what was just finished and says when", async () => {
    const t = await setup();
    const id = await t.type("Post the parcel");
    await t.api.db.rowsUpdate({ updates: [{ id, values: { [t.db.p("task.status")!.id]: write.status(optionFor(t.db.p("task.status"), "done")), [t.db.p("task.completed")!.id]: write.date(TODAY) } }] });
    const rows = await t.lane("done");
    expect(rows[0].id).toBe(id);
    expect(whenLabels(rows[0], t.db, TODAY)).toEqual([{ text: "Today" }]);
  });

  test("a list's tasks are the ones its card counts", async () => {
    const t = await setup();
    const lists = await t.api.lifeos.lists({ instanceId: t.id });
    for (const l of lists) {
      expect((await t.query(listQuery(t.db, l.id, true))).length, l.name).toBe(l.done);
      expect((await t.query(listQuery(t.db, l.id, false))).length, l.name).toBe(l.total - l.done);
    }
  });
});

describe("a typed task", () => {
  test("keeps its repeat and its first day", async () => {
    const t = await setup();
    const rent = await t.row(await t.type("Pay rent every month"));
    expect([t.title(rent), t.status(rent), dayOf(read.date(rent, t.db.p("task.due")))]).toEqual(["Pay rent", "scheduled", TODAY]);
    expect(rent.values[t.db.p("task.recurrence")!.id]).toEqual({ t: "recurrence", v: { rrule: "FREQ=MONTHLY", dtstart: TODAY, mode: "schedule" } });
    const gym = await t.row(await t.type("Gym every mon and wed at 6pm"));
    expect([t.title(gym), dayOf(read.date(gym, t.db.p("task.due")))]).toEqual(["Gym", "2026-11-30"]);
    expect(gym.values[t.db.p("task.recurrence")!.id]).toMatchObject({ v: { rrule: "FREQ=WEEKLY;BYDAY=MO,WE", dtstart: "2026-11-30" } });
  });
  test("a #word that names nothing stays in the title; one that names a context sets it", async () => {
    const t = await setup();
    const milk = await t.row(await t.type("buy milk #shop tomorrow"));
    expect([t.title(milk), dayOf(read.date(milk, t.db.p("task.due")))]).toEqual(["buy milk #shop", "2026-11-27"]);
    const call = await t.row(await t.type("ring the bank #calls #urgent"));
    expect(t.title(call)).toBe("ring the bank #urgent");
    expect(read.multi(call, t.db.p("task.context")).map((o) => o.name)).toEqual(["@calls"]);
  });
  test("without a day goes to the list on screen, else the Inbox; on Today it is planned for today and never late", async () => {
    const t = await setup();
    const milk = await t.row(await t.type("buy sun cream", { lane: "today", today: TODAY }));
    expect([t.status(milk), dayOf(read.date(milk, t.db.p("task.scheduled"))), read.date(milk, t.db.p("task.due"))]).toEqual(["scheduled", TODAY, null]);
    expect((await t.lane("today")).map((r) => r.id)).toContain(milk.id);
    expect(whenLabels(milk, t.db, "2026-11-28", "today")).toEqual([{ text: "2 days ago" }]);
    expect(t.status(await t.row(await t.type("Sort the shed", { lane: "inbox" })))).toBe("inbox");
    expect(t.status(await t.row(await t.type("Reply from the landlord", { lane: "waiting" })))).toBe("waiting");
    expect(t.status(await t.row(await t.type("Learn to sail tomorrow", { lane: "someday" })))).toBe("scheduled");
  });
});

describe("Today", () => {
  test("says the hour, not the day; late says how late", async () => {
    const t = await setup();
    const said = Object.fromEntries((await t.lane("today")).map((r) => [t.title(r), whenLabels(r, t.db, TODAY, "today").map((l) => l.text)]));
    expect(said["Finalize homepage copy with Maya"]).toEqual(["9:30 AM"]);
    expect(said["Book dentist check-up"]).toEqual(["5 days late"]);
    expect(said["Pay the water bill"]).toEqual([]);
  });
  test("a bad week in two parts: together they are the whole of Today, and no task is in both", async () => {
    const t = await setup();
    for (let i = 1; i <= 7; i++) await t.type(`Old thing ${i} 2026-11-${10 + i}`);
    const parts = todayParts(t.db, TODAY)!;
    // Rust refuses a filter with more than three levels of groups (query/filter.rs MAX_FILTER_DEPTH); the preview does not.
    const depth = (f: unknown): number => (f && typeof f === "object" ? Math.max(0, ...["and", "or"].map((k) => ((f as Record<string, unknown[]>)[k] ? 1 + Math.max(0, ...(f as Record<string, unknown[]>)[k].map(depth)) : 0))) : 0);
    for (const q of [parts.late, parts.rest, laneQuery(t.db, "today", TODAY), listQuery(t.db, "x", false)]) expect(depth(q?.filter)).toBeLessThanOrEqual(3);
    const late = (await t.query(parts.late)).map((r) => r.id);
    const rest = (await t.query(parts.rest)).map((r) => r.id);
    expect(late.length).toBeGreaterThanOrEqual(7);
    expect(rest.length).toBeGreaterThan(0);
    expect([...late, ...rest].sort()).toEqual((await t.lane("today")).map((r) => r.id).sort());
  });
  test("what you type stays in the list you see, or is said to be elsewhere", () => {
    const tomorrow = { start: new Date("2026-11-27T12:00:00") };
    expect(landsIn({}, "today", TODAY)).toBe(true);
    expect(landsIn(tomorrow, "today", TODAY)).toBe(false);
    expect(landsIn({}, "waiting", TODAY)).toBe(true);
    expect(landsIn(tomorrow, "waiting", TODAY)).toBe(false);
    expect(landsIn(tomorrow, "scheduled", TODAY)).toBe(true);
    expect(landsIn({}, "done", TODAY)).toBe(false);
  });
});

describe("moving a task to another day", () => {
  test("a due time keeps its time; a task from the Inbox becomes scheduled", async () => {
    const t = await setup();
    const id = await t.type("Call the bank tomorrow 3pm");
    const row = await t.row(id);
    await t.api.db.rowsUpdate({ updates: [{ id, values: dayCells(row, t.db, "2026-12-01") }] });
    const due = read.date(await t.row(id), t.db.p("task.due"))!;
    expect([dayOf(due), due.time, new Date(due.start).getHours()]).toEqual(["2026-12-01", true, 15]);

    const inbox = await t.row(await t.type("Compare phone plans"));
    await t.api.db.rowsUpdate({ updates: [{ id: inbox.id, values: dayCells(inbox, t.db, TODAY) }] });
    const moved = await t.row(inbox.id);
    expect([t.status(moved), dayOf(read.date(moved, t.db.p("task.due")))]).toEqual(["scheduled", TODAY]);
    // Taking the day away puts it back in the Inbox.
    await t.api.db.rowsUpdate({ updates: [{ id: inbox.id, values: noDayCells(moved, t.db) }] });
    const back = await t.row(inbox.id);
    expect([t.status(back), read.date(back, t.db.p("task.due"))]).toEqual(["inbox", null]);
  });
  test("a task that is only planned moves its plan, times and all", async () => {
    const t = await setup();
    const run = (await t.lane("scheduled")).find((r) => t.title(r).startsWith("Long run"))!;
    const cells = dayCells(run, t.db, "2026-12-05");
    expect(Object.keys(cells)).toEqual([t.db.p("task.scheduled")!.id]);
    expect(cells[t.db.p("task.scheduled")!.id]).toMatchObject({ v: { start: "2026-12-05T08:00:00", end: "2026-12-05T09:30:00", time: true } });
  });
  test("next week is next Monday", () => {
    expect(nextMonday("2026-11-26")).toBe("2026-11-30");
    expect(nextMonday("2026-11-30")).toBe("2026-12-07");
    expect(nextMonday("2026-11-29")).toBe("2026-11-30");
  });
});

test("the address names the tab, the task list and one list", () => {
  expect(readTab(undefined)).toEqual({ tab: "tasks", lane: "today" });
  expect(readTab("tasks:waiting")).toEqual({ tab: "tasks", lane: "waiting" });
  expect(readTab("tasks:nonsense")).toEqual({ tab: "tasks", lane: "today" });
  expect(readTab("projects")).toEqual({ tab: "lists", lane: "today" });
  expect(readTab("list:01a")).toEqual({ tab: "lists", lane: "today", listId: "01a" });
  expect(readTab("review")).toEqual({ tab: "review", lane: "today" });
});
