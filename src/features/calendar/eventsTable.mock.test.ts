/** The table behind your own calendar: not among your documents, never thrown away without a question, brought back from Trash (new-plain 1). */
import { beforeEach, expect, test, vi } from "vitest";
import type { Id } from "@/backend/types";
import { mockApi } from "@/test/helpers";

const at = vi.hoisted(() => ({ api: null as unknown }));
vi.mock("@/backend", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  api: new Proxy({}, { get: (_t, k) => (at.api as Record<string, unknown>)[k as string] }),
}));
const { EMPTY_APPS, keepCalendarTables, rootSectionOf, selectSectionRows, useTree } = await import("@/stores/tree");
const { useWorkspace } = await import("@/stores/workspace");
const { eventsInTrash, feedWords, guardTables } = await import("./eventsTable");
const { eventsDbOf, withEventsDb } = await import("./prefs");
const { addEvent, ensureEventsDb } = await import("./store");
const { newDraft } = await import("./when");

let api: Awaited<ReturnType<typeof mockApi>>["api"];
let ws: Id;
let db: Id;
const has = (id: Id) => useTree.getState().byId.has(id);
const load = async () => {
  const { pages } = await api.workspace.open({ id: ws });
  useTree.getState().load(ws, pages);
};
const documents = () => selectSectionRows(useTree.getState(), "documents", EMPTY_APPS).map((r) => r.id);

beforeEach(async () => {
  ({ api } = await mockApi());
  at.api = api;
  ws = (await api.workspace.list({}))[0].id;
  db = await ensureEventsDb(api, ws);
  keepCalendarTables({});
  await load();
});

test("it is not listed as a document, and any other table is", async () => {
  expect(documents()).toContain(db);
  keepCalendarTables(withEventsDb({}, ws, db));
  expect(documents()).not.toContain(db);
  expect(rootSectionOf(useTree.getState().byId.get(db)!, EMPTY_APPS)).toBeNull();
  // An older table that the Calendar no longer writes to is a page like any other.
  keepCalendarTables({ eventsDb: db, eventsDbs: { [ws]: "another" } });
  expect(documents()).toContain(db);
});

test("with events in it, Trash asks first, and no means no", async () => {
  const prefs = withEventsDb({}, ws, db);
  keepCalendarTables(prefs);
  const asked: [string, number][] = [];
  let answer = false;
  const off = guardTables((t) => (asked.push(...t.map((x): [string, number] => [x.app, x.rows])), Promise.resolve(answer)));
  await addEvent(api, db, { ...newDraft("2026-11-27", "18:00"), title: "Flight" });
  await useTree.getState().trash([db]);
  expect([asked, has(db)]).toEqual([[["Calendar", 1]], true]);
  answer = true;
  await useTree.getState().trash([db]);
  expect([asked, has(db)]).toEqual([[["Calendar", 1], ["Calendar", 1]], false]);
  // The Calendar knows where they went, and one restore has them back.
  expect((await eventsInTrash(prefs, ws))?.id).toBe(db);
  useTree.getState().upsert(await api.page.restore({ ids: [db] }));
  expect(await eventsInTrash(prefs, ws)).toBeNull();
  expect(eventsDbOf(prefs, ws, has)).toBe(db);
  off();
});

test("an empty one goes without a question, and so does any other page", async () => {
  keepCalendarTables(withEventsDb({}, ws, db));
  const ask = vi.fn(() => Promise.resolve(false));
  const off = guardTables(ask);
  const other = documents()[0];
  await useTree.getState().trash([other]);
  await useTree.getState().trash([db]);
  expect([ask.mock.calls.length, has(other), has(db)]).toEqual([0, false, false]);
  off();
});

test("a table that Tasks works with asks too, and says whose it is and what goes", async () => {
  const { lifeapps, pages } = await api.workspace.open({ id: ws });
  useWorkspace.setState({ lifeapps } as never);
  const app = lifeapps.find((i) => i.appId === "life-os")!;
  const table = pages.find((p) => p.appInstanceId === app.id && p.kind === "database" && p.title === "Tasks")!;
  const said: string[] = [];
  const off = guardTables((t) => (said.push(`${feedWords(t).title} ${feedWords(t).description}`), Promise.resolve(false)));
  await useTree.getState().trash([table.id]);
  expect(has(table.id)).toBe(true);
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(/^Move “Tasks” to Trash\? Tasks works with this table\. Its \d+ rows and their reminders go too/);
  off();
});
