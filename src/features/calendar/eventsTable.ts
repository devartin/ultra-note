/**
 * The table your own events are in. The Calendar makes it with the first event, so it is not listed among your documents
 * (stores/tree.ts `keepCalendarTables`): it opens from the Calendar's menu and from search. Throwing it away empties the
 * calendar, so that asks first (as it does for the tables of Tasks, Habits and Money); and while it is in Trash the Calendar says so and brings it back, instead of a second one.
 */
import { api } from "@/backend";
import type { Id, PageMeta } from "@/backend/types";
import { guardTrash, isCalendarTable, useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { identity } from "@/features/lifeapps/identity";
import type { CalPrefs } from "./prefs";

/** A table that a screen of its own lives on: whose it is, its title and how many rows go with it. */
export interface FeedTable {
  /** "Calendar", "Tasks", "Habits", "Money". */
  app: string;
  title: string;
  rows: number;
}

/** The tables of the Calendar and of installed apps among pages about to go to Trash: these pages, or inside them. */
function tablesIn(ids: Id[]): { app: string; page: PageMeta }[] {
  const { byId } = useTree.getState();
  const apps = new Map(useWorkspace.getState().lifeapps.filter((i) => !i.detached).map((i) => [i.id, i]));
  return [...byId.values()].flatMap((page) => {
    const app = page.appInstanceId ? apps.get(page.appInstanceId) : undefined;
    if (page.kind !== "database" || !(isCalendarTable(page.id) || app)) return [];
    for (let at: PageMeta | undefined = page, n = 0; at && n < 32; at = at.parentId ? byId.get(at.parentId) : undefined, n++) if (ids.includes(at.id)) return [{ app: app ? identity(app.appId).name : "Calendar", page }];
    return [];
  });
}

/** How many rows a table holds (an event that repeats counts once). */
async function rowsIn(id: Id): Promise<number> {
  const r = await api.db.query({ databaseId: id, window: { offset: 0, limit: 1 }, reqId: 0 });
  return "total" in r ? r.total : 0;
}

/** Asks `ask` before a table that the Calendar or an app reads goes to Trash; empty ones go without a word. */
export function guardTables(ask: (tables: FeedTable[]) => Promise<boolean>): () => void {
  return guardTrash(async (ids) => {
    const all = await Promise.all(tablesIn(ids).map(async ({ app, page }) => ({ app, title: page.title || "Untitled", rows: await rowsIn(page.id).catch(() => 1) })));
    const full = all.filter((t) => t.rows > 0);
    return !full.length || ask(full);
  });
}

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
/** What the question says. */
export function feedWords(tables: FeedTable[]): { title: string; description: string } {
  const [t] = tables;
  if (!t) return { title: "", description: "" };
  const same = tables.every((x) => x.app === t.app);
  if (tables.length > 1) {
    const rows = tables.reduce((n, x) => n + x.rows, 0);
    return { title: `Move what ${same ? t.app : "your apps"} ${same ? "works" : "work"} with to Trash?`, description: `${count(tables.length, "table")} with ${count(rows, "row")} and their reminders go too. Bring them back from Trash any time.` };
  }
  if (t.app === "Calendar") {
    const what = t.rows === 1 ? "calendar event" : `${t.rows.toLocaleString()} calendar events`;
    return { title: `Move your ${what} to Trash?`, description: `The Calendar keeps your own events in this table. ${t.rows === 1 ? "The event goes with its reminder" : "They go with their reminders"}, until you bring the table back from Trash.` };
  }
  return { title: `Move “${t.title}” to Trash?`, description: `${t.app} works with this table. Its ${count(t.rows, "row")} and their reminders go too, until you bring it back from Trash.` };
}

/** The table this workspace's events were in, when it is in Trash now. */
export async function eventsInTrash(prefs: CalPrefs, workspaceId: Id): Promise<PageMeta | null> {
  const id = prefs.eventsDbs?.[workspaceId] ?? prefs.eventsDb;
  if (!id || useTree.getState().byId.has(id)) return null;
  const [page] = await api.page.getMeta({ ids: [id] }).catch(() => []);
  return page?.deletedAt && page.workspaceId === workspaceId ? page : null;
}
