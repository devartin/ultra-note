/**
 * The tasks of a project are an ordinary list of the Tasks app: made with the first task, under the project's name, and
 * remembered both ways (kv `ui.projects`), so the project finds its list and the list's menu finds the project.
 */
import { api } from "@/backend";
import type { CellValue, Id, LifeOsList } from "@/backend/types";
import { optionFor, write } from "@/features/lifeapps/cells";
import { appDbOf, type AppDb } from "@/features/lifeapps/data";
import { statusCell } from "@/features/lifeapps/tasks";
import { useTree } from "@/stores/tree";

const NS = "ui.projects" as const;
/** `name`: what the list was called when it last followed the project: a list you renamed yourself keeps your name. */
interface Link {
  listId: Id;
  name: string;
}

const isLink = (v: unknown): v is Link => !!v && typeof v === "object" && typeof (v as Link).listId === "string" && typeof (v as Link).name === "string";

export async function linkOf(projectId: Id): Promise<Link | null> {
  const v = await api.kv.get({ ns: NS, key: `project:${projectId}` }).catch(() => null);
  return isLink(v) ? v : null;
}

/** The project a list belongs to, if it is still there. */
export async function projectOfList(listId: Id): Promise<Id | null> {
  const v = await api.kv.get({ ns: NS, key: `list:${listId}` }).catch(() => null);
  const page = typeof v === "string" ? useTree.getState().byId.get(v) : undefined;
  return page && !page.deletedAt && page.flags.project ? page.id : null;
}

async function remember(projectId: Id, link: Link): Promise<Link> {
  await api.kv.set({ ns: NS, key: `project:${projectId}`, value: link });
  await api.kv.set({ ns: NS, key: `list:${link.listId}`, value: projectId });
  return link;
}

/** The table of lists of a Tasks app. */
export async function listsDb(instanceId: Id): Promise<AppDb | null> {
  for (const p of useTree.getState().byId.values()) {
    if (p.kind !== "database" || p.appInstanceId !== instanceId || p.deletedAt) continue;
    const db = appDbOf(await api.db.getSchema({ id: p.id }));
    if (db.p("project.status") && db.p("project.name")) return db;
  }
  return null;
}

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** The project's list; without one, a list that already has its name becomes it, else one is made. */
export async function ensureList(instanceId: Id, projectId: Id, title: string, lists: readonly LifeOsList[]): Promise<Id> {
  const link = await linkOf(projectId);
  if (link && lists.some((l) => l.id === link.listId)) return link.listId;
  const name = title.trim() || "Untitled";
  for (const l of lists) if (same(l.name, name) && !(await projectOfList(l.id))) return (await remember(projectId, { listId: l.id, name: l.name })).listId;
  const db = await listsDb(instanceId);
  const nameProp = db?.p("project.name");
  if (!db || !nameProp) throw new Error("Open Tasks once to finish setting it up, then try again");
  const values: Record<Id, CellValue> = { [nameProp.id]: write.text(name) };
  const status = db.p("project.status");
  const active = optionFor(status, "active");
  if (status && active) values[status.id] = statusCell(status, active);
  const { id } = await api.db.rowCreate({ databaseId: db.id, values });
  return (await remember(projectId, { listId: id, name })).listId;
}

/** Renaming the project renames its list, unless the list has been given a name of its own. */
export async function followName(instanceId: Id, projectId: Id, title: string, link: Link, list: Pick<LifeOsList, "id" | "name">): Promise<Link> {
  const name = title.trim();
  if (!name || name === link.name || list.name !== link.name) return link;
  const nameProp = (await listsDb(instanceId))?.p("project.name");
  if (!nameProp) return link;
  await api.db.rowsUpdate({ updates: [{ id: list.id, values: { [nameProp.id]: write.text(name) } }] });
  return remember(projectId, { listId: list.id, name });
}
