/**
 * What the Import dialog does with files, one or many: which app takes each kind, running the importers one after the
 * other, one result for all of them and one way back. No UI here.
 */
import { api, errorMessage, hasCode } from "@/backend";
import type { FileGrant, Id, ImportKind } from "@/backend/types";
import { useTree } from "@/stores/tree";

/** A file and what it is. `kind` null: it could not be read (`why`). */
export interface Found {
  grant: FileGrant;
  kind: ImportKind | null;
  details?: Record<string, unknown>;
  why?: string;
}

export type Fate =
  /** Becomes pages, a database, a spreadsheet or events. */
  | "import"
  /** A bank file: Money reads it, account by account. */
  | "money"
  /** Restored from Settings, never mixed with what is here. */
  | "backup"
  | "no";

const HERE = new Set<ImportKind>(["markdown", "document", "markdown_folder", "notion_zip", "csv", "xlsx", "ics"]);
const BANK = new Set<ImportKind>(["ofx", "qfx", "qif"]);

export function fateOf(f: Pick<Found, "kind">): Fate {
  if (!f.kind) return "no";
  if (HERE.has(f.kind)) return "import";
  if (BANK.has(f.kind)) return "money";
  return f.kind === "empbackup" ? "backup" : "no";
}

/** "1 row", "3 rows". */
export const count = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What one file became. */
export interface Made {
  pages: number;
  databases: number;
  rows: number;
  sheets: number;
  events: number;
  attachments: number;
  warnings: string[];
  /** The one thing it made, to open. */
  openId?: Id;
  title?: string;
  /** Takes it back; returns how many things went. */
  undo: () => Promise<number>;
}

const NOTHING = { pages: 0, databases: 0, rows: 0, sheets: 0, events: 0, attachments: 0, warnings: [] as string[] };

type OnProgress = (done: number, total: number, label?: string) => void;

/** Runs the importer for one file. `parentId`: the project it goes into, or null for the top level. */
export async function importOne(grant: FileGrant, kind: ImportKind, where: { workspaceId: Id; parentId: Id | null }, progress: OnProgress): Promise<Made> {
  const onEvent = (e: { kind: string; done?: number; total?: number; label?: string }) => {
    if (e.kind === "progress") progress(e.done ?? 0, e.total ?? 0, e.label);
  };
  const undoJob = (importJobId: Id) => async () => (await api.import.undo({ importJobId })).removed;
  // A database or a spreadsheet of its own goes to Trash, where it waits like anything deleted.
  const toTrash = (id: Id) => async () => {
    await api.page.delete({ ids: [id] });
    return 1;
  };
  const { grantId } = grant;
  switch (kind) {
    case "markdown":
    case "document":
    case "markdown_folder": {
      const job = await api.import.markdown({ grantId, ...where, onEvent });
      const r = await job.result;
      // One file makes one page: its name comes from the file's first heading.
      const openId = r.rootIds?.length === 1 ? r.rootIds[0] : undefined;
      const title = openId ? await api.page.getMeta({ ids: [openId] }).then((m) => m[0]?.title, () => undefined) : undefined;
      return { ...NOTHING, pages: r.pages, databases: r.databases ?? 0, rows: r.rows ?? 0, sheets: r.sheets ?? 0, warnings: r.warnings, openId, title, undo: undoJob(job.jobId) };
    }
    case "notion_zip": {
      const job = await api.import.notion({ grantId, ...where, onEvent });
      const r = await job.result;
      const lost = r.unresolved;
      const unresolved = lost.length ? [`${count(lost.length, "link", "links")} couldn’t be matched: ${lost.slice(0, 3).map((u) => u.title).join(", ")}${lost.length > 3 ? "…" : ""}`] : [];
      return { ...NOTHING, pages: r.pages, databases: r.databases, rows: r.rows, attachments: r.assets, warnings: [...unresolved, ...r.warnings], undo: undoJob(job.jobId) };
    }
    case "ics": {
      const job = await api.import.ics({ grantId, target: "calendar", onEvent });
      const r = await job.result;
      return { ...NOTHING, events: r.events, undo: undoJob(job.jobId) };
    }
    case "csv": {
      const title = grant.displayName.replace(/\.[^.]+$/, "") || "Imported data";
      const job = await api.db.importCsv({ grantId, target: { ...where, title }, onEvent });
      const r = await job.result;
      // Rust's warnings as worded ("2 values couldn’t be converted and were left empty."), r4-sh-csvwarn.
      return { ...NOTHING, databases: 1, rows: r.inserted, warnings: r.warnings ?? [], openId: r.databaseId, title, undo: toTrash(r.databaseId) };
    }
    case "xlsx": {
      const job = await api.sheet.importFile({ grantId, ...where, asDatabase: false, onEvent });
      const r = await job.result;
      useTree.getState().upsert([r.page]);
      return { ...NOTHING, sheets: 1, warnings: r.warnings, openId: r.page.id, title: r.page.title || "Untitled", undo: toTrash(r.page.id) };
    }
    default:
      throw new Error(`Nothing imports ${kind}`);
  }
}

export const listed = (parts: string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? ""));

/** "Imported 12 pages, 2 databases (340 rows) and 1 spreadsheet." */
export function summaryOf(all: readonly Made[]): string {
  const sum = (k: "pages" | "databases" | "rows" | "sheets" | "events" | "attachments") => all.reduce((n, m) => n + m[k], 0);
  if (all.length === 1) {
    const m = all[0];
    if (m.title && m.pages === 1 && !m.databases && !m.sheets) return `Imported “${m.title}”.`;
    if (m.title && m.databases === 1 && !m.pages && !m.sheets) return `Created “${m.title}” with ${count(m.rows, "row", "rows")}.`;
    if (m.title && m.sheets === 1 && !m.pages && !m.databases) return `Created “${m.title}”.`;
    if (m.events) return `Added ${count(m.events, "event", "events")} to your calendar.`;
  }
  const parts = [
    sum("pages") ? count(sum("pages"), "page", "pages") : "",
    sum("databases") ? `${count(sum("databases"), "database", "databases")} (${count(sum("rows"), "row", "rows")})` : "",
    sum("sheets") ? count(sum("sheets"), "spreadsheet", "spreadsheets") : "",
    sum("events") ? count(sum("events"), "event", "events") : "",
    sum("attachments") ? count(sum("attachments"), "attachment", "attachments") : "",
  ].filter(Boolean);
  return parts.length ? `Imported ${listed(parts)}.` : "There was nothing in it to import.";
}

export interface Outcome {
  made: Made[];
  /** Files that could not be imported, with the reason; the others are in all the same. */
  failed: { name: string; why: string }[];
  /** Stopped by the person: what was already in stays, and can be undone. */
  cancelled: boolean;
}

/** One after the other: a file that fails does not stop the next. */
export async function importAll(files: readonly Found[], where: { workspaceId: Id; parentId: Id | null }, progress: (at: number, done: number, total: number, label?: string) => void): Promise<Outcome> {
  const out: Outcome = { made: [], failed: [], cancelled: false };
  for (const [at, f] of files.entries()) {
    progress(at, 0, 0);
    try {
      if (f.kind) out.made.push(await importOne(f.grant, f.kind, where, (done, total, label) => progress(at, done, total, label)));
    } catch (e) {
      if (hasCode(e, "CANCELLED")) {
        out.cancelled = true;
        break;
      }
      out.failed.push({ name: f.grant.displayName, why: errorMessage(e) || "The import didn’t finish" });
    }
  }
  return out;
}

/** Takes everything of one import back, last first. */
export async function undoAll(made: readonly Made[]): Promise<number> {
  let n = 0;
  for (const m of [...made].reverse()) n += await m.undo();
  return n;
}

/** What each file is, asked one by one; a file that cannot be read is said to be so and does not stop the others. */
export async function findOut(grants: readonly FileGrant[]): Promise<Found[]> {
  return Promise.all(
    grants.map(async (grant): Promise<Found> => {
      try {
        const r = await api.import.detect({ grantId: grant.grantId });
        return { grant, kind: r.kind, details: r.details };
      } catch (e) {
        return { grant, kind: null, why: errorMessage(e) || "Couldn’t read that file" };
      }
    }),
  );
}
