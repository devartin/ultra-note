/** "Remind me to …" and a typed clock time really set a reminder, from each field that takes a task; tested through reminder_list. */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { mockApi } from "@/test/helpers";
import type { Id } from "@/backend/types";
import { tick } from "@/backend/mock/commands/reminder";

const at = vi.hoisted(() => ({ api: null as unknown }));
vi.mock("@/backend", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: new Proxy({}, { get: (_t, k) => (at.api as Record<string, unknown>)[k as string] }),
}));

const { commitCapture, parseCapture } = await import("@/features/search/capture");
const { useWorkspace } = await import("@/stores/workspace");
const { useTree } = await import("@/stores/tree");
const { remindTyped, setReminder } = await import("./reminders");
const { repeatFrom } = await import("./remindRules");
const { moveLate, tasksDbNow } = await import("@/features/lifeapps/moveTasks");
const { everyRow } = await import("@/features/lifeapps/taskWindow");
const { lateQuery } = await import("@/features/lifeapps/tasks");
const { useUndo } = await import("@/stores/undo");

const NOW = Date.parse("2026-11-26T10:00:00Z");
const DAY = 86_400_000;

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

const list = async (id: Id) => (await env.api.reminder.list({ from: NOW - DAY, to: NOW + 400 * DAY })).filter((r) => r.targetId === id);
async function capture(text: string, plain: boolean): Promise<{ id: Id; detail?: string; undo: () => Promise<void> }> {
  const c = parseCapture(text, new Date(), { plain });
  if (!c || c.kind === "error") throw new Error(`not read: ${text}`);
  let id = "";
  const done = await commitCapture(c, { view: (r) => void (id = r.id) });
  done.view();
  return { id, detail: done.detail, undo: done.undo };
}
const titleOf = async (id: Id) => {
  const { row, databaseId } = await env.api.db.rowGet({ id });
  const { database } = await env.api.db.getSchema({ id: databaseId });
  const v = row.values[database.primaryPropId];
  return v?.t === "text" ? v.v.map((x) => x.text).join("") : "";
};

describe("typed in Home and the palette", () => {
  test.each([true, false])("remind me to call mum tomorrow 5pm (Home: %s)", async (plain) => {
    const made = await capture("remind me to call mum tomorrow 5pm", plain);
    const got = await list(made.id);
    expect(got).toHaveLength(1);
    expect(new Date(got[0].fireAt)).toEqual(new Date(2026, 10, 27, 17));
    expect(got[0].text).toContain("call mum");
    expect(await titleOf(made.id)).not.toMatch(/remind me/i);
    expect(made.detail).toContain("reminds you");
    // Undo: the task is in the Trash and its reminder waits with it.
    await made.undo();
    expect(await list(made.id)).toEqual([]);
  });

  test("a clock time is enough; a day alone is not, unless it was asked for", async () => {
    expect(await list((await capture("call the bank tomorrow 3pm", true)).id)).toHaveLength(1);
    expect(await list((await capture("call the bank tomorrow", true)).id)).toHaveLength(0);
    const asked = await list((await capture("remind me to call the bank tomorrow", true)).id);
    expect(asked.map((r) => new Date(r.fireAt))).toEqual([new Date(2026, 10, 27, 9)]);
  });

  test("without the Tasks app the to-do in today's note reminds too, and Undo takes both back", async () => {
    useWorkspace.setState((s) => ({ lifeapps: s.lifeapps.filter((i) => i.appId !== "life-os") }) as never);
    const made = await capture("remind me to call mum tomorrow 5pm", true);
    const got = await list(made.id);
    expect(got.map((r) => [r.targetKind, new Date(r.fireAt)])).toEqual([["block", new Date(2026, 10, 27, 17)]]);
    expect(got[0].text).toContain("call mum");
    expect(made.detail).toContain("reminds you");
    await made.undo();
    expect(await list(made.id)).toEqual([]);
  });

  test("without a day the task is made and says what is missing", async () => {
    const made = await capture("remind me to buy milk", true);
    expect(await list(made.id)).toEqual([]);
    expect(made.detail).toContain("Add a day or time to be reminded");
  });
});

describe("a task and its reminder", () => {
  const task = async (repeat?: string) => {
    const db = (await tasksDbNow())!;
    const start = new Date(2026, 10, 27, 9);
    const rec = db.p("task.recurrence")!;
    const row = await env.api.db.rowCreate({
      databaseId: db.id,
      values: {
        [db.p("task.title")!.id]: { t: "text", v: [{ text: "Stand up" }] },
        [db.p("task.due")!.id]: { t: "date", v: { start: start.toISOString(), time: true } },
        ...(repeat ? { [rec.id]: { t: "recurrence", v: { rrule: repeat, dtstart: "2026-11-27", mode: "schedule" } } } : {}),
      },
    });
    await remindTyped({ kind: "row", id: row.id, title: "Stand up" }, { start, hasTime: true });
    const status = db.p("task.status")!;
    const options = status.config.options as { id: Id; name: string }[];
    const set = (name: string) => env.api.db.rowsUpdate({ updates: [{ id: row.id, values: { [status.id]: { t: "status", v: options.find((o) => o.name === name)!.id } } }] });
    return { id: row.id, db, set, start };
  };

  test("a task that is done says nothing; reopened, it does again", async () => {
    const t = await task();
    expect(await list(t.id)).toHaveLength(1);
    await t.set("Done");
    expect(await list(t.id)).toEqual([]);
    await t.set("Next");
    expect(await list(t.id)).toHaveLength(1);
  });

  test("the next occurrence of a repeating task gets the reminder, at the same time of day", async () => {
    const t = await task("FREQ=DAILY");
    await t.set("Done");
    await vi.waitFor(async () => {
      const all = await env.api.reminder.list({ from: NOW, to: NOW + 10 * DAY });
      const next = all.find((r) => r.text.startsWith("Stand up"));
      expect(next && new Date(next.fireAt)).toEqual(new Date(2026, 10, 28, 9));
    });
  });
});

test("a repeating reminder moves on when it fires, with one Undo to bring it back", async () => {
  const page = [...useTree.getState().byId.values()].find((p) => p.kind === "doc" && !p.deletedAt)!;
  const first = repeatFrom("day", new Date(NOW + 3_600_000))!;
  await setReminder({ kind: "page", id: page.id, title: "Pills" }, first.at, null, false, first.repeat);
  const [before] = await list(page.id);
  expect(before).toMatchObject({ recurring: true, repeat: first.repeat, fired: false });
  const due: string[] = [];
  env.backend.ctx.emit = ((name: string, e: { text: string }) => void (name === "reminder:due" && due.push(e.text))) as never;
  env.backend.ctx.clock.now = () => first.at.getTime() + 1000;
  tick(env.backend.ctx);
  tick(env.backend.ctx);
  expect(due).toEqual(["Pills"]);
  expect((await list(page.id))[0].fireAt).toBe(new Date(first.at).setDate(first.at.getDate() + 1));
});

test("every late task moves in one step, and one Undo puts each back where it was", async () => {
  const db = (await tasksDbNow())!;
  const today = "2026-11-26";
  const due = db.p("task.due")!.id;
  for (const d of ["2026-11-02", "2026-11-20"])
    await env.api.db.rowCreate({ databaseId: db.id, values: { [db.p("task.title")!.id]: { t: "text", v: [{ text: `Late since ${d}` }] }, [due]: { t: "date", v: { start: d, time: false } } } });
  const late = await everyRow(db.id, lateQuery(db, today)!);
  expect(late.length).toBeGreaterThan(1);
  const past = useUndo.getState().past.length;
  expect(await moveLate(db, today, today)).toBe(late.length);
  expect(await everyRow(db.id, lateQuery(db, today)!)).toEqual([]);
  expect(useUndo.getState().past.length).toBe(past + 1);
  await useUndo.getState().undo();
  const back = await everyRow(db.id, lateQuery(db, today)!);
  expect(back.map((r) => [r.id, r.values[due]])).toEqual(late.map((r) => [r.id, r.values[due]]));
});
