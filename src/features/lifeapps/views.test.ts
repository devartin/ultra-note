/**
 * The browser-preview twins of Rust's Tasks and Habits views (`lifeos_today`, `lifeos_lists`, `habits_view`;
 * crates/emp-store/src/lifeapps/views.rs, held by crates/emp-store/tests/lifeapps_views.rs) follow the same rules on
 * the demo data: counts equal what the raw rows say, Home's to-dos come Top 3 first, then overdue, list progress
 * counts each list's tasks, heatmaps are `heatDays` long and end today, and requests are validated the same way.
 */
import { describe, expect, test } from "vitest";
import type { Id, RowDTO } from "@/backend/types";
import { setDatePrefs } from "@/lib/dates";
import { expectCode, mockApi } from "@/test/helpers";
import { keyOf, read, write } from "./cells";

const TODAY = "2026-11-26";

async function setup() {
  const { api } = await mockApi({ freeze: Date.parse(`${TODAY}T10:00:00Z`) });
  const [ws] = await api.workspace.list();
  const inst = await api.lifeapp.instances({ workspaceId: ws.id });
  const lo = inst.find((i) => i.appId === "life-os")!.id;
  const hb = inst.find((i) => i.appId === "habits")!.id;
  return { api, lo, hb };
}

async function allRows(api: Awaited<ReturnType<typeof setup>>["api"], databaseId: Id): Promise<RowDTO[]> {
  const out: RowDTO[] = [];
  for (let offset = 0; ; offset += 500) {
    const r = await api.db.query({ databaseId, window: { offset, limit: 500 }, reqId: offset + 1 });
    if ("notModified" in r) break;
    out.push(...r.rows);
    if (out.length >= r.total || !r.rows.length) break;
  }
  return out;
}

describe("Tasks and Habits views (mock twins of the Rust read models)", () => {
  test("lifeos_today counts what the rows say, and orders Home's to-dos", async () => {
    const { api, lo } = await setup();
    const v = await api.lifeos.today({ instanceId: lo, today: TODAY });
    expect(v.tasksDatabaseId).toBeTruthy();
    const schema = await api.db.getSchema({ id: v.tasksDatabaseId! });
    const p = (role: string) => schema.properties.find((x) => x.role === role);
    const rows = await allRows(api, v.tasksDatabaseId!);
    const status = (r: RowDTO) => keyOf(read.opt(r, p("task.status")), ["inbox", "next", "scheduled", "waiting", "someday", "done"]);
    const open = rows.filter((r) => status(r) !== "done");
    const due = (r: RowDTO) => read.date(r, p("task.due"))?.start?.slice(0, 10);
    expect(v.open).toBe(open.length);
    // Due today, or planned for today or before, without the ones already counted as overdue.
    const planned = (r: RowDTO) => read.date(r, p("task.scheduled"))?.start?.slice(0, 10);
    const late = (r: RowDTO) => (due(r) ?? "9999") < TODAY;
    expect(v.dueToday).toBe(open.filter((r) => !late(r) && (due(r) === TODAY || (planned(r) ?? "9999") <= TODAY)).length);
    expect(v.dueToday + v.overdue).toBeLessThanOrEqual(v.todosTotal);
    expect(v.overdue).toBe(open.filter((r) => (due(r) ?? "9999") < TODAY).length);
    expect(v.inbox).toBe(open.filter((r) => status(r) === "inbox").length);
    expect(Object.values(v.byStatus).reduce((a, b) => a + b, 0)).toBe(rows.length);
    expect(v.todos.length).toBeLessThanOrEqual(20);
    expect(v.todosTotal).toBeGreaterThanOrEqual(v.todos.length);
    // Top 3 first, then overdue, then the rest.
    const rank = v.todos.map((t) => (t.top3 ? 0 : t.late ? 1 : 2));
    expect([...rank].sort((a, b) => a - b)).toEqual(rank);
    for (const t of v.todos) expect(t.status).not.toBe("done");
    expect(v.doneByArea.every((a, i, all) => i === 0 || all[i - 1].done >= a.done)).toBe(true);
  });

  test("lifeos_lists counts each list's tasks and finds its next one", async () => {
    const { api, lo } = await setup();
    const lists = await api.lifeos.lists({ instanceId: lo });
    expect(lists.length).toBeGreaterThan(0);
    const v = await api.lifeos.today({ instanceId: lo, today: TODAY });
    const schema = await api.db.getSchema({ id: v.tasksDatabaseId! });
    const project = schema.properties.find((x) => x.role === "task.project");
    const rows = await allRows(api, v.tasksDatabaseId!);
    for (const l of lists) {
      expect(l.total).toBe(rows.filter((r) => read.rel(r, project).includes(l.id)).length);
      expect(l.done).toBeLessThanOrEqual(l.total);
    }
  });

  test("habits_view: heatmaps end today, today's check-in and the counts agree", async () => {
    const { api, hb } = await setup();
    const v = await api.habits.view({ instanceId: hb, today: TODAY, heatDays: 30 });
    expect(v.habits.length).toBeGreaterThan(0);
    // Up to 12 weeks; none before the first expected check-in.
    expect(v.weekly.length).toBeGreaterThan(0);
    expect(v.weekly.length).toBeLessThanOrEqual(12);
    for (const h of v.habits) {
      expect(h.heat).toHaveLength(30);
      expect(h.heat.every((c) => c >= 0 && c <= 6)).toBe(true);
      if (h.today?.status === "done") expect(h.heat[29]).toBe(5);
      expect(h.best).toBeGreaterThanOrEqual(h.streak);
    }
    // Days before a habit started are their own state (6, "Before you started"), never "not scheduled" (0), and come
    // only before every other state (fix1 e2e-b#9, Rust views.rs).
    const year = await api.habits.view({ instanceId: hb, today: TODAY, heatDays: 366 });
    expect(year.habits.some((h) => h.heat[0] === 6)).toBe(true);
    for (const h of year.habits) {
      const first = h.heat.findIndex((c) => c !== 6);
      expect(h.heat.slice(first === -1 ? h.heat.length : first).includes(6)).toBe(false);
    }
    expect(v.done).toBe(v.habits.filter((h) => h.due && h.today?.status === "done").length);
    expect(v.due).toBe(v.habits.filter((h) => h.due).length);
    // Home asks for no heatmap.
    const home = await api.habits.view({ instanceId: hb, today: TODAY, heatDays: 0 });
    expect(home.weekly).toEqual([]);
    expect(home.habits.every((h) => h.heat.length === 0)).toBe(true);
    expect(home.due).toBe(v.due);
  });

  test("requests are validated as in Rust", async () => {
    const { api, lo, hb } = await setup();
    await expectCode(api.habits.view({ instanceId: hb, today: TODAY, heatDays: 400 }), "INVALID");
    await expectCode(api.habits.view({ instanceId: lo, today: TODAY, heatDays: 10 }), "INVALID");
    await expectCode(api.lifeos.today({ instanceId: hb, today: TODAY }), "INVALID");
    await expectCode(api.lifeos.today({ instanceId: lo, today: "26/11/2026" }), "INVALID");
    // The same codes, fields and messages as Rust's `ViewReq`.
    const err = async (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; details?: { field?: string }; message?: string }) => ({ code: e.code, field: e.details?.field, message: e.message }));
    expect(await err(api.lifeos.today({ instanceId: lo, today: "2026-02-30" }))).toEqual({ code: "INVALID", field: "today", message: "must be a date (YYYY-MM-DD)" });
    expect(await err(api.lifeos.today({ instanceId: lo } as never))).toMatchObject({ code: "INVALID", field: "today" });
    expect(await err(api.habits.view({ instanceId: hb, today: TODAY, heatDays: -1 }))).toEqual({ code: "INVALID", field: "heatDays", message: "must be a whole number of days from 0 to 366" });
    expect(await err(api.habits.view({ instanceId: hb, today: TODAY, heatDays: 1.5 }))).toMatchObject({ code: "INVALID", field: "heatDays" });
    expect(await err(api.lifeos.lists({ instanceId: lo, extra: 1 } as never))).toEqual({ code: "INVALID", field: "extra", message: "unknown field" });
    expect(await err(api.lifeos.lists({ instanceId: "Not An Id" }))).toMatchObject({ code: "INVALID", field: "instanceId" });
    expect(await err(api.lifeos.lists({ instanceId: "00000000-0000-0000-0000-000000000000" }))).toMatchObject({ code: "NOT_FOUND", message: "app not found" });
  });

  test("a timed due date counts on its day in the Settings time zone", async () => {
    const { api, lo } = await setup();
    setDatePrefs({ timeZone: "America/Los_Angeles" });
    try {
      const before = await api.lifeos.today({ instanceId: lo, today: TODAY });
      const schema = await api.db.getSchema({ id: before.tasksDatabaseId! });
      const p = (role: string) => schema.properties.find((x) => x.role === role)!;
      // 11 PM on Nov 26 in Los Angeles is Nov 27 in UTC.
      await api.db.rowCreate({
        databaseId: before.tasksDatabaseId!,
        values: { [p("task.title").id]: write.text("Pay rent"), [p("task.due").id]: write.date("2026-11-27T07:00:00.000Z", undefined, true) },
      });
      const after = await api.lifeos.today({ instanceId: lo, today: TODAY });
      expect(after.dueToday).toBe(before.dueToday + 1);
      expect(after.overdue).toBe(before.overdue);
      expect(after.todos.find((t) => t.title === "Pay rent")?.due).toBe(TODAY);
    } finally {
      setDatePrefs({ timeZone: null });
    }
  });

  // The same cases as crates/emp-store/tests/lifeapps_views.rs, with the same figures.
  describe("habits_view: what counts as due, done and missed", () => {
    // Monday, 23 November 2026.
    const day = (n: number) => new Date(Date.UTC(2026, 10, 23 + n)).toISOString().slice(0, 10);
    async function habitsOf(pick: Record<string, unknown>[], grace: string) {
      const { api } = await mockApi({ seed: "empty", freeze: Date.parse(`${day(4)}T10:00:00Z`) });
      await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
      const [ws] = await api.workspace.list();
      const id = (await (await api.lifeapp.install({ appId: "habits", answers: { pick, grace }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
      const v = await api.habits.view({ instanceId: id, today: day(4), heatDays: 0 });
      const habitsDb = await api.db.getSchema({ id: v.habitsDatabaseId! });
      const logDb = await api.db.getSchema({ id: v.logDatabaseId! });
      const p = (s: typeof logDb, role: string) => s.properties.find((x) => x.role === role)!;
      const idOf = (name: string) => v.habits.find((h) => h.name === name)!.id;
      return {
        view: (n: number, heatDays = 7) => api.habits.view({ instanceId: id, today: day(n), heatDays }),
        start: (name: string, n: number) => api.db.rowsUpdate({ updates: [{ id: idOf(name), values: { [p(habitsDb, "habit.started").id]: write.date(day(n)) } }] }),
        log: async (name: string, n: number, status = "done") => {
          const st = p(logDb, "log.status");
          const key = (st.config.options as { id: string; name: string }[]).find((o) => o.id === status || o.name.toLowerCase() === status)!.id;
          await api.db.rowCreate({ databaseId: logDb.database.id, values: { [p(logDb, "log.date").id]: write.date(day(n)), [p(logDb, "log.habit").id]: write.rel([idOf(name)]), [st.id]: st.type === "status" ? write.status(key) : write.select(key) } });
        },
      };
    }
    const GYM = { name: "Gym", type: "yes_no", schedule: "x_per_week", perWeek: 3 };
    const READ = { name: "Read", type: "yes_no", schedule: "daily" };

    test("a new habit is not blamed for the days before it", async () => {
      const h = await habitsOf([READ, GYM], "never_miss_twice");
      for (const n of ["Read", "Gym"]) await h.start(n, 3);
      expect(await h.view(3)).toMatchObject({ due: 2, done: 0, week: null });
      for (const n of ["Read", "Gym"]) await h.log(n, 3);
      const v = await h.view(3);
      expect(v).toMatchObject({ due: 2, done: 2, week: 1 });
      expect(v.weekly.at(-1)?.pct).toBe(100);
      const next = await h.view(4);
      expect(next).toMatchObject({ done: 0, week: 1 });
      expect(next.habits.find((x) => x.name === "Read")?.rate30).toBe(1);
    });

    test("a weekly habit has a trend of its own and never hides another habit's misses", async () => {
      const a = await habitsOf([GYM], "never_miss_twice");
      await a.start("Gym", -35);
      for (let w = 1; w <= 5; w++) for (const d of [0, 2, 4]) await a.log("Gym", d - 7 * w);
      expect((await a.view(0)).weekly.map((w) => w.pct)).toEqual([100, 100, 100, 100, 100]);

      const b = await habitsOf([GYM, READ], "never_miss_twice");
      await b.start("Gym", 0);
      await b.start("Read", 1);
      for (let d = 0; d < 5; d++) await b.log("Gym", d);
      expect((await b.view(4)).week).toBe(0.5);
    });

    test("a weekly habit is not due again once its target is met", async () => {
      const h = await habitsOf([GYM], "never_miss_twice");
      await h.start("Gym", -7);
      await h.log("Gym", 0);
      await h.log("Gym", 1);
      const seen = async (n: number) => ((v) => [v.due, v.done, v.habits[0].weekDone, v.habits[0].due])(await h.view(n, 0));
      expect(await seen(2)).toEqual([1, 0, 2, true]);
      await h.log("Gym", 2);
      expect(await seen(2)).toEqual([1, 1, 3, true]);
      expect(await seen(3)).toEqual([0, 0, 3, false]);
      expect(await seen(7)).toEqual([1, 0, 0, true]);
    });

    test("a partial day keeps the streak but is not done, and a skipped day asks for nothing", async () => {
      const h = await habitsOf([{ name: "Water", type: "quantity", schedule: "daily", target: 8, unit: "glasses" }], "skip_days");
      await h.start("Water", 0);
      await h.log("Water", 0);
      await h.log("Water", 1, "partial");
      const v = await h.view(1);
      expect([v.due, v.done, v.week, v.habits[0].streak]).toEqual([1, 0, 1, 2]);
      const next = await h.view(2);
      expect([next.week, next.habits[0].rate30, next.weekly.at(-1)?.pct]).toEqual([0.75, 0.75, 75]);
      await h.log("Water", 2, "skipped");
      const rest = await h.view(2);
      expect([rest.due, rest.done, rest.week, rest.grace, rest.habits[0].streak, rest.habits[0].today?.status]).toEqual([0, 0, 0.75, "skip_days", 2, "skipped"]);
      expect((await h.view(3)).week).toBe(0.75);
    });
  });
});
