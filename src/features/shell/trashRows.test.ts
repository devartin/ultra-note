/**
 * Rows in Trash, in the browser backend (parity with `crates/emp-store/tests/trash_rows.rs`): what a person deletes from
 * a database is listed, found by name, comes back whole with one step and leaves after the chosen days.
 */
import { describe, expect, it, vi } from "vitest";
import { api } from "@/backend";
import type { CellValue, Id } from "@/backend/types";
import { nameOf, purgeRows, restoreRows, rowsAgain, thingsOf, wordFor } from "./trashActions";

interface Prop {
  id: Id;
  databaseId: Id;
  role?: string;
}
interface Table {
  filter: (f: (p: Prop) => boolean) => Prop[];
  update: (id: Id, f: (p: Prop) => void) => unknown;
}
const mock = vi.hoisted(() => ({ pass: (_ms: number): void => undefined, table: (_name: string): Table => ({ filter: () => [], update: () => undefined }) }));
vi.mock("@/backend", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/backend")>();
  const { mockApi } = await import("@/test/helpers");
  const { api, backend } = await mockApi();
  mock.pass = (ms) => backend.ctx.clock.advance(ms);
  mock.table = (name) => backend.ctx.db.table<Prop>(name);
  return { ...real, api, default: api };
});

const text = (s: string): CellValue => ({ t: "text", v: [{ text: s }] });

async function setup() {
  const ws = (await api.workspace.create({ name: "Trash" })).id;
  const db = await api.db.create({ workspaceId: ws, parentId: null, title: "Tasks", inline: false });
  const id = db.page.id;
  const title = db.schema.database.primaryPropId;
  const add = async (name: string) => (await api.db.rowCreate({ databaseId: id, values: { [title]: text(name) } })).id;
  return { ws, id, title, add };
}

describe("deleted rows", () => {
  it("are in Trash, are found, and come back as they were", async () => {
    const { ws, id, add } = await setup();
    const row = await add("Call the lawyer about the lease");
    await add("Tidy up");
    await api.page.saveDoc({ ownerId: row, ownerKind: "row", doc: { type: "doc", attrs: { schemaVersion: 1 }, content: [{ type: "paragraph", content: [{ type: "text", text: "Ask about the deposit" }] }] }, baseRev: 0 });
    const before = await api.db.rowGet({ id: row });
    await api.db.rowsDelete({ ids: [row] });
    const [t, ...rest] = await thingsOf(ws, "");
    expect(rest).toEqual([]);
    expect(nameOf(t)).toBe("Call the lawyer about the lease");
    expect(t.rows).toMatchObject({ ids: [row], count: 1, databaseId: id, databaseTitle: "Tasks" });
    expect(await thingsOf(ws, "LEASE")).toHaveLength(1);
    expect(await thingsOf(ws, "dentist")).toHaveLength(0);
    await restoreRows(t.rows!.ids);
    expect(await thingsOf(ws, "")).toHaveLength(0);
    const after = await api.db.rowGet({ id: row });
    expect(after.row.values).toEqual(before.row.values);
    expect(after.row.sortKey).toBe(before.row.sortKey);
    expect(after.doc).toEqual(before.doc);
  });

  it("deleted in one go are one line above twenty, and one step puts them back in Trash", async () => {
    const { ws, add } = await setup();
    const ids: Id[] = [];
    for (let i = 0; i < 43; i++) ids.push(await add(`Shop ${i}`));
    await api.db.rowsDelete({ ids });
    const all = await thingsOf(ws, "");
    expect(all).toHaveLength(1);
    expect(wordFor(all)).toBe("43 rows");
    expect(nameOf(all[0])).toBe("Tasks");
    expect((await thingsOf(ws, "shop 42")).map(nameOf)).toEqual(["Shop 42"]);
    await restoreRows(all[0].rows!.ids);
    await rowsAgain([all[0].rows!]);
    expect(await thingsOf(ws, "")).toHaveLength(1);
  });

  it("stand among deleted pages, newest first, and a database shows its own only", async () => {
    const { ws, id, add } = await setup();
    const row = await add("Water plants");
    const page = (await api.page.create({ workspaceId: ws, parentId: null, kind: "doc", title: "Old plan" })).meta.id;
    await api.page.delete({ ids: [page] });
    mock.pass(60_000);
    await api.db.rowsDelete({ ids: [row] });
    const all = await thingsOf(ws, "");
    expect(all.map(nameOf)).toEqual(["Water plants", "Old plan"]);
    expect(wordFor(all)).toBe("2 things");
    expect((await thingsOf(ws, "", id)).map(nameOf)).toEqual(["Water plants"]);
  });

  it("leave after the chosen days", async () => {
    const { ws, add } = await setup();
    const [old, fresh] = [await add("Old"), await add("New")];
    await api.db.rowsDelete({ ids: [old] });
    mock.pass(20 * 86_400_000);
    await api.db.rowsDelete({ ids: [fresh] });
    mock.pass(11 * 86_400_000);
    expect((await thingsOf(ws, "")).map(nameOf)).toEqual(["New"]);
  });

  it("leave out a new row nobody named, and a habit's tick taken back", async () => {
    const { ws, id, add } = await setup();
    const blank = (await api.db.rowCreate({ databaseId: id })).id;
    const log = await api.db.create({ workspaceId: ws, parentId: null, title: "Habit log", inline: false });
    const props = mock.table("db_properties");
    const first = props.filter((p) => p.databaseId === log.page.id)[0];
    props.update(first.id, (p) => void (p.role = "log.habit"));
    const tick = (await api.db.rowCreate({ databaseId: log.page.id, values: { [log.schema.database.primaryPropId]: text("Dec 24") } })).id;
    await api.db.rowsDelete({ ids: [blank, tick, await add("Water plants")] });
    expect((await thingsOf(ws, "")).map(nameOf)).toEqual(["Water plants"]);
  });

  it("go for good by hand, never while they are live, and with their database", async () => {
    const { ws, id, add } = await setup();
    const [a, b] = [await add("A"), await add("B")];
    await expect(purgeRows([a])).rejects.toMatchObject({ code: "INVALID" });
    await api.db.rowsDelete({ ids: [a, b] });
    await purgeRows([a]);
    expect((await thingsOf(ws, "")).map(nameOf)).toEqual(["B"]);
    await expect(api.db.rowGet({ id: a })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await api.page.delete({ ids: [id] });
    expect((await thingsOf(ws, "")).map(nameOf)).toEqual(["Tasks"]);
    const job = await api.trash.empty({ workspaceId: ws, onEvent: () => undefined });
    await job.result;
    expect(await thingsOf(ws, "")).toHaveLength(0);
  });
});
