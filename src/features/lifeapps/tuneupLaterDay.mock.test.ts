/**
 * A tune-up on a later day in the browser preview, held to the desktop rules (crates/emp-store/tests/apps_round5.rs,
 * r5-apps-today): with the same answers it lists nothing and changes nothing, and one that changes something else never
 * re-stamps a habit's Started or a bill's schedule start. A repeating reminder that fired and was re-armed is still as
 * the app made it, so changing its time later is a plain update, never a conflict.
 */
import { describe, expect, test } from "vitest";
import { mockApi } from "@/test/helpers";
import { tick } from "@/backend/mock/commands/reminder";

const DAY = 86_400_000;
const p2 = (n: number) => String(n).padStart(2, "0");
const dayOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

async function fresh() {
  const { api, backend } = await mockApi({ seed: "empty" });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, backend, ws };
}
type Api = Awaited<ReturnType<typeof fresh>>["api"];

const keys = (d: { update: { key: string; conflict: boolean }[]; add: { key: string }[]; remove?: { key: string }[] }) => ({
  update: d.update.map((u) => `${u.key}${u.conflict ? " (conflict)" : ""}`).sort(),
  add: d.add.map((a) => a.key).sort(),
  remove: (d.remove ?? []).map((r) => r.key).sort(),
});
const NOTHING = { update: [], add: [], remove: [] };

/** `[title, cell]` per row of the app's database `title`: a date's day, a schedule as `rule@start`, else its text. */
async function column(api: Api, wsId: string, instanceId: string, title: string, prop: string): Promise<[string, string][]> {
  const db = (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title === title)!;
  const schema = await api.db.getSchema({ id: db.id });
  const pid = schema.properties.find((x) => x.name === prop)!.id;
  const r = await api.db.query({ databaseId: db.id, window: { offset: 0, limit: 500 }, reqId: 1 });
  const rows = "rows" in r ? r.rows : [];
  return rows
    .map((row): [string, string] => {
      const t = ((row.values[schema.database.primaryPropId] as { v?: { text: string }[] } | undefined)?.v ?? []).map((x) => x.text).join("");
      const v = row.values[pid] as { t: string; v: unknown } | undefined;
      if (!v || v.v === null || v.v === undefined) return [t, ""];
      if (v.t === "date") return [t, (v.v as { start: string }).start];
      if (v.t === "recurrence") return [t, `${(v.v as { rrule: string }).rrule}@${(v.v as { dtstart: string }).dtstart}`];
      if (v.t === "text") return [t, (v.v as { text: string }[]).map((x) => x.text).join("")];
      return [t, String(v.v)];
    })
    .sort((a, b) => a[0].localeCompare(b[0]));
}

async function rowIdOf(api: Api, wsId: string, instanceId: string, title: string, name: string) {
  const db = (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title === title)!;
  const schema = await api.db.getSchema({ id: db.id });
  const r = await api.db.query({ databaseId: db.id, window: { offset: 0, limit: 500 }, reqId: 2 });
  const row = ("rows" in r ? r.rows : []).find((x) => ((x.values[schema.database.primaryPropId] as { v?: { text: string }[] } | undefined)?.v ?? []).map((y) => y.text).join("") === name)!;
  return { rowId: row.id, schema };
}

const PICK = [
  { name: "Walk 8k steps", type: "count", schedule: "daily", target: 8000, unit: "steps", cue: "After lunch", twoMinute: "Walk around the block", timeOfDay: "afternoon", reminder: "07:00" },
  { name: "Floss", type: "yes_no", schedule: "daily", cue: "After brushing", twoMinute: "One tooth", timeOfDay: "evening" },
];
const MONEY = {
  bills: [{ name: "Phone", amount: 40, schedule: "FREQ=MONTHLY;BYMONTHDAY=20", autopay: false }],
  income: { items: [{ name: "Salary", amount: 2000, frequency: "biweekly", net: true }] },
  rituals: { billDays: 3 },
};

describe("a tune-up on a later day, as desktop (r5-apps-today)", () => {
  test("with the same answers lists nothing and changes nothing; a later change never re-stamps a start", { timeout: 90_000 }, async () => {
    const { api, backend, ws } = await fresh();
    const installDay = dayOf(backend.ctx.clock.now());
    const install = async (appId: string, answers: Record<string, unknown>) =>
      (await (await api.lifeapp.install({ appId, answers, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const apps: [string, string, Record<string, unknown>][] = [
      ["habits", await install("habits", { pick: PICK }), { pick: PICK }],
      ["money-hq", await install("money-hq", MONEY), MONEY],
      ["portfolio", await install("portfolio", {}), {}],
      ["life-os", await install("life-os", {}), {}],
    ];
    const [habits, money] = [apps[0][1], apps[1][1]];
    const started0 = await column(api, ws.id, habits, "Habits", "Started");
    expect(started0).toEqual([["Floss", installDay], ["Walk 8k steps", installDay]]);
    const schedule0 = await column(api, ws.id, money, "Recurring", "Schedule");
    expect(schedule0.find(([n]) => n === "Phone")?.[1]).toBe(`FREQ=MONTHLY;BYMONTHDAY=20@${installDay}`);

    // Ten days later, every repeating reminder that came due fired and re-armed on the way.
    for (let i = 0; i < 10; i++) {
      backend.ctx.clock.advance(DAY);
      tick(backend.ctx);
    }
    for (const [label, id, answers] of apps) {
      expect({ label, ...keys(await api.lifeapp.tuneupPreview({ instanceId: id, answers })) }).toEqual({ label, ...NOTHING });
      const { changed } = await (await api.lifeapp.tuneupApply({ instanceId: id, answers, acceptConflicts: [] })).result;
      expect({ label, changed }).toEqual({ label, changed: [] });
    }
    expect(await column(api, ws.id, habits, "Habits", "Started")).toEqual(started0);
    expect(await column(api, ws.id, money, "Recurring", "Schedule")).toEqual(schedule0);

    // A later tune-up that changes something else: only that row, and its Started stays as it was.
    const pick2 = [{ ...PICK[0], target: 9000 }, PICK[1]];
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: habits, answers: { pick: pick2 } }))).toEqual({ ...NOTHING, update: ["habits.row:Walk 8k steps"] });
    await (await api.lifeapp.tuneupApply({ instanceId: habits, answers: { pick: pick2 }, acceptConflicts: [] })).result;
    expect(await column(api, ws.id, habits, "Habits", "Started")).toEqual(started0);
    expect((await column(api, ws.id, habits, "Habits", "Target")).find(([n]) => n === "Walk 8k steps")?.[1]).toBe("9000");

    // A bill whose schedule changes keeps its first day and takes the new rule.
    const money2 = { ...MONEY, bills: [{ ...MONEY.bills[0], schedule: "FREQ=MONTHLY;BYMONTHDAY=25" }] };
    const d = keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: money2 }));
    expect(d.update).toContain("recurring.row:bill:Phone");
    expect(d.update.filter((k) => k.includes("conflict"))).toEqual([]);
    expect([d.add, d.remove]).toEqual([[], []]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: money2, acceptConflicts: [] })).result;
    expect((await column(api, ws.id, money, "Recurring", "Schedule")).find(([n]) => n === "Phone")?.[1]).toBe(`FREQ=MONTHLY;BYMONTHDAY=25@${installDay}`);
    // And then nothing more to do.
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: habits, answers: { pick: pick2 } }))).toEqual(NOTHING);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: money2 }))).toEqual(NOTHING);
  });

  test("your Started stays when you accept a change, and a habit added later starts the day it is added", { timeout: 60_000 }, async () => {
    const { api, backend, ws } = await fresh();
    const pick = [{ name: "Walk 8k steps", type: "count", schedule: "daily", target: 8000, unit: "steps" }];
    const habits = (await (await api.lifeapp.install({ appId: "habits", answers: { pick }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const { rowId, schema } = await rowIdOf(api, ws.id, habits, "Habits", "Walk 8k steps");
    const started = schema.properties.find((p) => p.name === "Started")!.id;
    await api.db.rowsUpdate({ updates: [{ id: rowId, values: { [started]: { t: "date", v: { start: "2026-01-05", time: false } } } }] });
    backend.ctx.clock.advance(3 * DAY);
    const laterDay = dayOf(backend.ctx.clock.now());
    const pick2 = [{ ...pick[0], target: 9000 }, { name: "Floss", type: "yes_no", schedule: "daily" }];
    const d = keys(await api.lifeapp.tuneupPreview({ instanceId: habits, answers: { pick: pick2 } }));
    expect(d.update).toEqual(["habits.row:Walk 8k steps (conflict)"]);
    expect(d.add).toContain("habits.row:Floss");
    await (await api.lifeapp.tuneupApply({ instanceId: habits, answers: { pick: pick2 }, acceptConflicts: ["habits.row:Walk 8k steps"] })).result;
    expect(await column(api, ws.id, habits, "Habits", "Started")).toEqual([["Floss", laterDay], ["Walk 8k steps", "2026-01-05"]]);
    expect((await column(api, ws.id, habits, "Habits", "Target")).find(([n]) => n === "Walk 8k steps")?.[1]).toBe("9000");
    // A week on, the new habit is not listed either.
    backend.ctx.clock.advance(7 * DAY);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: habits, answers: { pick: pick2 } }))).toEqual(NOTHING);
  });

  test("a re-armed reminder whose time you change later is a plain update, and the yearly review keeps its first day", { timeout: 60_000 }, async () => {
    const { api, backend, ws } = await fresh();
    const habits = (await (await api.lifeapp.install({ appId: "habits", answers: { pick: PICK }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const portfolio = (await (await api.lifeapp.install({ appId: "portfolio", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const review = async () => (await api.reminder.list({ from: 0, to: Number.MAX_SAFE_INTEGER })).find((r) => r.text.includes("annual investing review"))!;
    const firstReview = dayOf((await review()).fireAt);
    for (let i = 0; i < 4; i++) {
      backend.ctx.clock.advance(DAY);
      tick(backend.ctx);
    }
    const pick2 = [{ ...PICK[0], reminder: "07:30" }, PICK[1]];
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: habits, answers: { pick: pick2 } }))).toEqual({ ...NOTHING, update: ["reminder:habit_reminders:0"] });
    await (await api.lifeapp.tuneupApply({ instanceId: habits, answers: { pick: pick2 }, acceptConflicts: [] })).result;
    const walk = (await api.reminder.list({ from: 0, to: Number.MAX_SAFE_INTEGER })).find((r) => r.text.startsWith("Walk 8k steps"))!;
    expect(new Date(walk.fireAt).getHours() * 60 + new Date(walk.fireAt).getMinutes()).toBe(7 * 60 + 30);
    expect(walk.fireAt).toBeGreaterThan(backend.ctx.clock.now());
    // The yearly review, retimed four days on, still first fires a year from the day it was set up.
    const later = { rituals: { review: { rrule: "FREQ=YEARLY", time: "11:00" } } };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: portfolio, answers: later }))).toEqual({ ...NOTHING, update: ["reminder:review_ritual"] });
    await (await api.lifeapp.tuneupApply({ instanceId: portfolio, answers: later, acceptConflicts: [] })).result;
    const r = await review();
    expect([dayOf(r.fireAt), new Date(r.fireAt).getHours()]).toEqual([firstReview, 11]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: portfolio, answers: later }))).toEqual(NOTHING);
  });
});
