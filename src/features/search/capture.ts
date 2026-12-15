/**
 * Capture grammar (PROGRAMME-v3 K4 "⌘K hub", Flow r2 §2.7). In ⌘K it is prefix-only: plain text without a prefix is
 * never parsed (it is a search). Home's capture field passes `{ plain: true }` (1.0 brief §2.6): there plain text is
 * a task (in Tasks when it is installed, else a to-do in today's note), taken as written (no date guessing). So an
 * ordinary sentence stays a task, plain mode only takes the prefixes nobody writes by accident: `t …` / `n …`,
 * `task: …` / `note: …` with a colon, an amount with its sign (`−12.50 coffee`), and `spent 12.50 …` only when the
 * Money app is installed (`{ money: true }`). "Note to self buy milk" is a task titled exactly that.
 * A prefix can still begin a page title ("Task list", "note to self"); as Flow r2 §2.7 specifies, ⌘K then shows the
 * capture row first and the page second, so the page is one ↓ away and typing without the prefix finds it directly.
 *
 *   t …  / task …        a task (parseNatural: dates, "every monday", "30 min", !high/med/low, #tag) → Tasks (a real
 *                        task: due date, repeat rule, estimate, priority; a #tag sets the Context, Area or List of
 *                        that name, and one that names none stays in the title), else a to-do in today's note
 *   n …  / note …        a paragraph appended to today's note
 *   −12.50 coffee        an expense (+250 refund is income); optional trailing date word and #category (matched to
 *                        Money's categories by name or the start of one: #dining is "Dining out") → Money
 *   spent 12.50 coffee   the same expense, written as a verb (only with a number after "spent")
 *
 * Amounts read either decimal mark (EE-15): "7,50" and "7.50" are both 7.50, "1.234,50" and "1,234.50" are 1234.50,
 * and a lone separator before three digits follows the region ("1.234" is 1234 in Germany). Dates read day/month
 * order from the region ("1/12" is 1 December where people write it that way).
 *
 * `parseCapture` is pure (table-driven tests in capture.test.ts); `commitCapture` writes through existing commands.
 */
import { api } from "@/backend";
import type { CellValue, DbSchema, Id, TipTapDoc, TipTapNode } from "@/backend/types";
import { getFormatLocale } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { describeRecurrence, parseNatural, type Priority, type Recurrence } from "@/lib/nlp";
import { selectBaseCurrency, useSettings } from "@/stores/settings";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { dayAndTime } from "@/features/calendar/clock";
import { parseTypedDate, regionDayFirst } from "./dayFirst";

export type Capture =
  | { kind: "task"; title: string; due?: Date; hasTime: boolean; priority?: Priority; tags: string[]; recurrence?: Recurrence; minutes?: number }
  | { kind: "note"; text: string }
  | { kind: "money"; amount: string; payee: string; date: Date; category?: string }
  | { kind: "error"; target: "task" | "note" | "money"; message: string; text: string };

const TASK = /^(?:t|task)\s+(.*)$/is;
const NOTE = /^(?:n|note)\s+(.*)$/is;
/** Plain mode (Home): the one-letter prefixes, or the word with a colon ("Task list for Monday" stays a task). */
const TASK_PLAIN = /^(?:t\s+|task:\s*)(.*)$/is;
const NOTE_PLAIN = /^(?:n\s+|note:\s*)(.*)$/is;
const MONEY = /^([−‒–+-])\s*(.*)$/s;
/** Plain mode: a sign counts only with a number after it ("- call the bank" is a task). */
const MONEY_PLAIN = /^([−‒–+-])\s*(\d.*)$/s;
const SPENT = /^spent\s+(\d[\d.,]*(?:\s.*)?)$/is;

function localNoon(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
}

/** The region's decimal mark ("." or ","). */
export function regionDecimal(): "." | "," {
  try {
    return new Intl.NumberFormat(getFormatLocale()).formatToParts(1.5).find((p) => p.type === "decimal")?.value === "," ? "," : ".";
  } catch {
    return ".";
  }
}

export { regionDayFirst };

/**
 * A typed amount as a decimal string ("7,50" → "7.50", "1.234,5" → "1234.5"), or null. With both marks the last one is
 * the decimal mark; a mark that repeats groups thousands; a single mark before exactly three digits groups thousands
 * unless it is the region's decimal mark; otherwise it is the decimal mark.
 */
export function parseAmount(raw: string, decimal: "." | "," = regionDecimal()): string | null {
  const s = raw.trim().replace(/[\s\u00a0\u202f']/g, "");
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const dots = (s.match(/\./g) ?? []).length;
  const commas = (s.match(/,/g) ?? []).length;
  let out: string;
  if (dots && commas) {
    const mark = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ",";
    const group = mark === "." ? "," : ".";
    if ((mark === "." ? dots : commas) > 1) return null;
    out = s.split(group).join("").replace(mark, ".");
  } else if (dots || commas) {
    const mark = dots ? "." : ",";
    const n = dots || commas;
    const tail = s.slice(s.lastIndexOf(mark) + 1);
    if (n > 1 || (tail.length === 3 && mark !== decimal)) {
      // Thousands only: every group after the first has three digits.
      if (!s.split(mark).slice(1).every((g) => g.length === 3)) return null;
      out = s.split(mark).join("");
    } else out = s.replace(mark, ".");
  } else out = s;
  if (!/^\d*\.?\d+$|^\d+\.?$/.test(out)) return null;
  const n = Number(out);
  if (!Number.isFinite(n)) return null;
  return out.replace(/\.$/, "").replace(/^\./, "0.");
}

/** Splits "12.50 coffee yesterday #dining" into an amount, a payee, a date word and a category. */
function parseMoneyRest(sign: 1 | -1, rest: string, ref: Date, dayFirst?: boolean): Capture {
  const text = rest.trim();
  if (!text) return { kind: "error", target: "money", message: "Type an amount, then who it was paid to", text };
  const m = /^([\d.,]+)(?:\s+(.*))?$/s.exec(text);
  const amount = m ? parseAmount(m[1]) : null;
  if (!m || amount === null || Number(amount) === 0) return { kind: "error", target: "money", message: "Couldn’t read an amount", text };
  let payee = (m[2] ?? "").trim();
  let category: string | undefined;
  payee = payee.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_all, _s: string, c: string) => {
    category = c;
    return " ";
  });
  let date = localNoon(ref);
  // Only a date word at the end counts ("coffee yesterday"), so a payee like "May's bakery" stays intact.
  const words = payee.trim().split(/\s+/).filter(Boolean);
  for (let n = Math.min(3, words.length - 1); n >= 1; n--) {
    const tail = words.slice(-n).join(" ");
    const d = parseTypedDate(tail, ref, { forwardDate: false, dayFirst });
    if (d) {
      date = localNoon(d);
      words.splice(-n, n);
      break;
    }
  }
  payee = words.join(" ").trim();
  if (!payee) return { kind: "error", target: "money", message: "Add who it was paid to", text };
  const signed = sign < 0 ? `-${amount.replace(/^-/, "")}` : amount.replace(/^-/, "");
  return { kind: "money", amount: signed, payee, date, category };
}

/**
 * The capture a query asks for, or null when it has no capture prefix. With `plain`, text without a prefix is a
 * task titled exactly as typed, and only unmistakable prefixes count (see the header); `money` says the Money app is
 * installed, which is what makes "spent 12.50 lunch" an expense there.
 */
export function parseCapture(input: string, ref: Date = new Date(), opts: { plain?: boolean; money?: boolean; dayFirst?: boolean } = {}): Capture | null {
  const s = input.replace(/^\s+/, "");
  let m = (opts.plain ? TASK_PLAIN : TASK).exec(s);
  if (m) {
    const body = m[1].trim();
    if (!body) return { kind: "error", target: "task", message: "Type the task after t", text: body };
    const r = parseNatural(body, ref, { dayFirst: opts.dayFirst ?? regionDayFirst() });
    const title = r.title.trim();
    if (!title) return { kind: "error", target: "task", message: "Type the task after t", text: body };
    const c: Capture = { kind: "task", title, due: r.start, hasTime: r.hasTime, priority: r.priority, tags: r.tags };
    if (r.recurrence) c.recurrence = r.recurrence;
    if (r.durationMinutes) c.minutes = r.durationMinutes;
    return c;
  }
  m = (opts.plain ? NOTE_PLAIN : NOTE).exec(s);
  if (m) {
    const text = m[1].trim();
    return text ? { kind: "note", text } : { kind: "error", target: "note", message: "Type the note after n", text };
  }
  m = opts.plain && !opts.money ? null : SPENT.exec(s);
  if (m) return parseMoneyRest(-1, m[1], ref, opts.dayFirst);
  m = (opts.plain ? MONEY_PLAIN : MONEY).exec(s);
  if (m) {
    // "-" alone, or "- coffee": a money capture that can't be read (never a page search).
    const sign = m[1] === "+" ? 1 : -1;
    return parseMoneyRest(sign, m[2], ref, opts.dayFirst);
  }
  if (opts.plain) {
    const title = s.trim();
    if (title) return { kind: "task", title, hasTime: false, tags: [] };
  }
  return null;
}

// ───────────────────────────────────────────────────────────────────────────── commit

export interface Committed {
  /** "Added to Tasks", "Added to today's note", "Added to Money". */
  title: string;
  /** Where the item lives, for the toast ("Fri, Nov 27 · Inbox"). */
  detail?: string;
  /** Opens the created item. */
  view: () => void;
  undo: () => Promise<void>;
}

function dayIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Wed, Dec 1", with the year when it is not this year's ("Wed, Dec 1, 2027"), so a date is never a year off unseen. */
export const shortDay = (d: Date, now: Date = new Date()) =>
  d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" as const } : {}) });

function instance(appId: string) {
  return useWorkspace.getState().lifeapps.find((i) => i.appId === appId && !i.detached);
}

/** The schema of the instance database that carries `role`. */
async function dbWithRole(instanceId: Id, role: string): Promise<DbSchema | null> {
  const ids: Id[] = [];
  for (const p of useTree.getState().byId.values()) if (p.kind === "database" && p.appInstanceId === instanceId && !p.deletedAt) ids.push(p.id);
  for (const id of ids) {
    const s = await api.db.getSchema({ id }).catch(() => null);
    if (s && (role in (s.database.roles ?? {}) || s.properties.some((p) => p.role === role))) return s;
  }
  return null;
}

function prop(s: DbSchema, role: string) {
  const id = s.database.roles?.[role];
  return s.properties.find((p) => p.id === id) ?? s.properties.find((p) => p.role === role);
}

/** An option by its manifest key (option ids are the keys since 1.0), else by its name (older workspaces). */
function option(s: DbSchema, role: string, key: string, name: string = key): Id | null {
  const opts = (prop(s, role)?.config.options as { id: Id; name: string }[] | undefined) ?? [];
  return (opts.find((o) => o.id === key) ?? opts.find((o) => o.name.toLowerCase() === name.toLowerCase()))?.id ?? null;
}

const RRULE_DAY: Record<string, string> = { MO: "MO", TU: "TU", WE: "WE", TH: "TH", FR: "FR", SA: "SA", SU: "SU" };

/** An RFC 5545 rule for a parsed repeat ("every friday" → `FREQ=WEEKLY;BYDAY=FR`). */
export function toRrule(r: Recurrence): string {
  const parts = [`FREQ=${r.freq.toUpperCase()}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.byDay?.length) parts.push(`BYDAY=${r.byDay.map((d) => RRULE_DAY[d]).join(",")}`);
  return parts.join(";");
}

const text = (v: string): CellValue => ({ t: "text", v: v ? [{ text: v }] : [] });

// ── today's note

function blockId(): string {
  const a = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-";
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let id = "";
  for (const b of bytes) id += a[b & 63];
  return id;
}

function block(content: TipTapNode): TipTapNode {
  return { type: "blockContainer", attrs: { id: blockId(), color: null, bg: null, dir: "auto" }, content: [content] };
}

const nodeText = (n: TipTapNode | undefined): string => (n ? (n.text ?? "") + (n.content ?? []).map(nodeText).join("") : "");
/** A top-level block's own content node (heading, to-do, paragraph…). */
const head = (b: TipTapNode | undefined) => b?.content?.[0];
/** The heading text of a section heading ("focus", "notes"), or null for any other block. */
const headingOf = (b: TipTapNode) => (head(b)?.type === "heading" ? nodeText(head(b)).trim().toLowerCase() : null);
/** An empty `type` block without children (the daily note's blank to-dos and its blank line under Notes). */
const isBlank = (b: TipTapNode, type: string) => head(b)?.type === type && !nodeText(head(b)).trim() && b.content?.length === 1;

/**
 * Puts a captured block where a person expects it in today's note (fv-ee#2): a to-do fills the first blank to-do under
 * Focus, else goes after Focus's last to-do; a note fills the blank line under Notes, else goes at the end of Notes. So
 * nothing lands under "End of day" (the template's last block is that toggle). A note whose section heading was renamed
 * or removed takes an empty last line, else goes at the end. `list` is the note's top-level blocks; it is changed.
 * Returns the blank block the capture took the place of (null when it was inserted), so Undo can put it back.
 */
export function placeInDailyNote(list: TipTapNode[], b: TipTapNode): TipTapNode | null {
  const type = head(b)?.type ?? "paragraph";
  const start = list.findIndex((x) => headingOf(x) === (type === "todoItem" ? "focus" : "notes"));
  if (start >= 0) {
    let end = start + 1;
    while (end < list.length && headingOf(list[end]) === null) end++;
    for (let i = start + 1; i < end; i++) {
      if (isBlank(list[i], type)) {
        const blank = list[i];
        list[i] = b;
        return blank;
      }
    }
    // After the section's last block of the same kind (its last to-do; its last note), else right under the heading.
    let at = start + 1;
    for (let i = end - 1; i > start; i--) {
      if (head(list[i])?.type === type) {
        at = i + 1;
        break;
      }
    }
    list.splice(at, 0, b);
    return null;
  }
  const last = list[list.length - 1];
  if (last && isBlank(last, "paragraph")) {
    list[list.length - 1] = b;
    return last;
  }
  list.push(b);
  return null;
}

/**
 * Undo of a capture: takes block `id` out of `doc`, or puts back the blank block it filled (`blank`), so a capture
 * and its Undo leave the note's blank to-dos and its line under Notes as they were. Changes `doc`.
 */
export function takeBackBlock(doc: TipTapDoc, id: string, blank: TipTapNode | null): void {
  const visit = (n: TipTapNode): void => {
    if (!n.content) return;
    n.content = n.content.flatMap((c) => (c.type === "blockContainer" && c.attrs?.id === id ? (blank ? [blank] : []) : [c]));
    n.content.forEach(visit);
  };
  doc.content.forEach(visit);
}

/**
 * Adds one block to today's note (created if needed), where `placeInDailyNote` puts it. Returns the page and block
 * ids, and the blank block it filled (if any) for Undo.
 */
export async function appendToTodayNote(node: TipTapNode): Promise<{ pageId: Id; blockId: string; blank: TipTapNode | null }> {
  const meta = await api.daily.noteOpen({ date: dayIso(new Date()) });
  useTree.getState().upsert([meta]);
  const page = await api.page.get({ id: meta.id });
  const doc: TipTapDoc = page.doc ? structuredClone(page.doc) : { type: "doc", attrs: { schemaVersion: 1 }, content: [{ type: "blockGroup", content: [] }] };
  let group = doc.content.find((n) => n.type === "blockGroup");
  if (!group) {
    group = { type: "blockGroup", content: [] };
    doc.content.push(group);
  }
  const b = block(node);
  const blank = placeInDailyNote((group.content ??= []), b);
  await api.page.saveDoc({ ownerId: meta.id, ownerKind: "page", doc, baseRev: page.docRev });
  return { pageId: meta.id, blockId: b.attrs!.id as string, blank };
}

/** Undo of `appendToTodayNote`: removes the captured block, or restores the blank it filled. */
async function removeBlock(at: { pageId: Id; blockId: string; blank: TipTapNode | null }): Promise<void> {
  const page = await api.page.get({ id: at.pageId });
  if (!page.doc) return;
  const doc = structuredClone(page.doc);
  takeBackBlock(doc, at.blockId, at.blank);
  await api.page.saveDoc({ ownerId: at.pageId, ownerKind: "page", doc, baseRev: page.docRev });
}

// ── writers

// ── #tags on tasks and #categories on money

const norm = (v: string) => v.toLowerCase().replace(/^[@#]/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The item a typed `#tag` names: the same name, else the one name that starts with it, else the one with a word that
 * starts with it ("#dining" → "Dining out", "#home" → "@home"). Null when nothing (or more than one) matches.
 */
export function matchName<T extends { name: string }>(items: readonly T[], tag: string): T | null {
  const t = norm(tag);
  if (!t) return null;
  const tiers: ((n: string) => boolean)[] = [(n) => n === t, (n) => n.startsWith(t), (n) => n.split(" ").some((w) => w.startsWith(t))];
  for (const test of tiers) {
    const hits = items.filter((i) => test(norm(i.name)));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return null;
  }
  return null;
}

/** What a task's #tags can name in Tasks: its contexts, areas and lists. */
export interface TaskTags {
  contexts: { id: Id; name: string }[];
  areas: { id: Id; name: string }[];
  lists: { id: Id; name: string }[];
}

export type TagHit = { kind: "context" | "area" | "list"; id: Id; name: string };

/** The Context, Area or List a tag names (contexts first: they are what #tags are for). */
export function resolveTaskTag(t: TaskTags, tag: string): TagHit | null {
  const c = matchName(t.contexts, tag);
  if (c) return { kind: "context", ...c };
  const a = matchName(t.areas, tag);
  if (a) return { kind: "area", ...a };
  const l = matchName(t.lists, tag);
  return l ? { kind: "list", ...l } : null;
}

const titleOf = (s: DbSchema, values: Record<Id, CellValue>) => {
  const v = values[s.database.primaryPropId];
  return v && v.t === "text" ? v.v.map((x) => x.text).join("").trim() : "";
};

async function rowsNamed(databaseId: string): Promise<{ id: Id; name: string }[]> {
  if (!databaseId) return [];
  const s = await api.db.getSchema({ id: databaseId }).catch(() => null);
  if (!s) return [];
  const res = await api.db.query({ databaseId, window: { offset: 0, limit: 500 }, reqId: 0 }).catch(() => null);
  if (!res || "notModified" in res) return [];
  return res.rows.map((r) => ({ id: r.id, name: titleOf(s, r.values) })).filter((r) => r.name);
}

async function readTaskTags(s: DbSchema): Promise<TaskTags> {
  const ctx = prop(s, "task.context");
  const contexts = ((ctx?.config.options as { id: Id; name: string }[] | undefined) ?? []).map((o) => ({ id: o.id, name: o.name }));
  const target = (role: string) => String(prop(s, role)?.config.targetDatabaseId ?? "");
  const [areas, lists] = await Promise.all([rowsNamed(target("task.area")), rowsNamed(target("task.project"))]);
  return { contexts, areas, lists };
}

/** Tasks' contexts, areas and lists, for the capture preview. Never rejects: null without Tasks. */
export async function loadTaskTags(): Promise<TaskTags | null> {
  try {
    const lifeos = instance("life-os");
    const s = lifeos ? await dbWithRole(lifeos.id, "task.status") : null;
    seen.taskTags = s ? await readTaskTags(s) : null;
    return seen.taskTags;
  } catch {
    return null;
  }
}

/**
 * The last contexts, areas, lists and Money categories read (each palette or capture field load refreshes them), so a
 * preview whose caller passes none (Home's capture field) can still say what a #tag sets. Warmed on first need.
 */
const seen: { taskTags: TaskTags | null; categories: { id: Id; name: string }[] | null; currency: string | null; loading: Promise<unknown> | null } = {
  taskTags: null,
  categories: null,
  currency: null,
  loading: null,
};
function warm(load: () => Promise<unknown>): void {
  seen.loading ??= load().finally(() => {
    seen.loading = null;
  });
}

const TAG_KIND = { context: "Context", area: "Area", list: "List" } as const;

/** "Context @home", "Area Work", or "#xyz in the title" (a tag that names nothing stays in the title). */
export function describeTag(hit: TagHit | null, tag: string): string {
  return hit ? `${TAG_KIND[hit.kind]} ${hit.name}` : `#${tag} in the title`;
}

async function commitTask(c: Extract<Capture, { kind: "task" }>, view: (r: { t: "row"; id: Id } | { t: "page"; id: Id; blockId?: string }) => void): Promise<Committed> {
  const lifeos = instance("life-os");
  const s = lifeos ? await dbWithRole(lifeos.id, "task.status") : null;
  if (!s) {
    // Without the Tasks app a task is an unchecked to-do in today's note, with its date written out (and its #tags kept).
    const named = [c.title, ...c.tags.map((t) => `#${t}`)].join(" ");
    const label = c.due ? `${named} (${shortDay(c.due)}${c.recurrence ? `, ${describeRecurrence(c.recurrence).toLowerCase()}` : ""})` : named;
    const at = await appendToTodayNote({ type: "todoItem", attrs: { checked: false }, content: [{ type: "text", text: label }] });
    return { title: "Added to today’s note", detail: c.due ? shortDay(c.due) : undefined, view: () => view({ t: "page", id: at.pageId, blockId: at.blockId }), undo: () => removeBlock(at) };
  }
  const values: Record<Id, CellValue> = {};
  // #tags set the Context, Area or List they name; one that names none stays in the title, so nothing typed is lost.
  const hits: TagHit[] = [];
  const kept: string[] = [];
  if (c.tags.length) {
    const tags = await readTaskTags(s);
    for (const t of c.tags) {
      const h = resolveTaskTag(tags, t);
      if (h) hits.push(h);
      else kept.push(`#${t}`);
    }
  }
  const title = prop(s, "task.title") ?? s.properties.find((p) => p.id === s.database.primaryPropId);
  if (title) values[title.id] = text([c.title, ...kept].join(" "));
  const ctxProp = prop(s, "task.context");
  const ctxIds = [...new Set(hits.filter((h) => h.kind === "context").map((h) => h.id))];
  if (ctxProp && ctxIds.length) values[ctxProp.id] = { t: "multi", v: ctxIds };
  for (const [kind, role] of [["area", "task.area"], ["list", "task.project"]] as const) {
    const p = prop(s, role);
    const h = hits.find((x) => x.kind === kind);
    if (p && h) values[p.id] = { t: "relation", v: [h.id] };
  }
  const status = prop(s, "task.status");
  const st = c.due ? option(s, "task.status", "next", "Next") : option(s, "task.status", "inbox", "Inbox");
  if (status && st) values[status.id] = { t: status.type === "select" ? "select" : "status", v: st };
  const due = prop(s, "task.due");
  if (due && c.due) values[due.id] = { t: "date", v: c.hasTime ? { start: c.due.toISOString(), time: true } : { start: dayIso(c.due), time: false } };
  const prio = prop(s, "task.priority");
  const pKey = c.priority === "high" ? "p1" : c.priority === "med" ? "p2" : c.priority === "low" ? "p4" : null;
  const pid = pKey ? option(s, "task.priority", pKey, pKey.toUpperCase()) : null;
  if (prio && pid) values[prio.id] = { t: "select", v: pid };
  // Source is a text column on desktop (a select in older browser-preview data).
  const src = prop(s, "task.source");
  if (src?.type === "text") values[src.id] = text("Quick add");
  else {
    const sid = option(s, "task.source", "quick_add", "Quick add");
    if (src && sid) values[src.id] = { t: "select", v: sid };
  }
  const est = prop(s, "task.estimate");
  if (est && c.minutes) values[est.id] = { t: "number", v: c.minutes };
  const rec = prop(s, "task.recurrence");
  if (rec && c.recurrence) values[rec.id] = { t: "recurrence", v: { rrule: toRrule(c.recurrence), dtstart: dayIso(c.due ?? new Date()), mode: "schedule" } };
  const row = await api.db.rowCreate({ databaseId: s.database.id, values });
  const detail = [c.due ? shortDay(c.due) : "", ...hits.map((h) => describeTag(h, h.name))].filter(Boolean).join(" · ");
  return {
    title: "Added to Tasks",
    detail: detail || undefined,
    view: () => view({ t: "row", id: row.id }),
    undo: async () => {
      await api.db.rowsDelete({ ids: [row.id] });
    },
  };
}

async function commitNote(c: Extract<Capture, { kind: "note" }>, view: (r: { t: "page"; id: Id; blockId?: string }) => void): Promise<Committed> {
  const at = await appendToTodayNote({ type: "paragraph", content: [{ type: "text", text: c.text }] });
  return { title: "Added to today’s note", view: () => view({ t: "page", id: at.pageId, blockId: at.blockId }), undo: () => removeBlock(at) };
}

export interface MoneyTarget {
  instanceId: Id;
  txns: DbSchema;
  accounts: { id: Id; name: string }[];
  categories: { id: Id; name: string }[];
  /** The currency Money keeps its amounts in: the one chosen in its setup (the amount column's), else the vault's. */
  currency: string;
}

/** The currency of Money's amount column, else the workspace base currency. */
function amountCurrency(txns: DbSchema): string {
  const code = prop(txns, "txn.amount")?.config.currency;
  return typeof code === "string" && /^[A-Z]{3}$/.test(code) ? code : selectBaseCurrency(useSettings.getState());
}

/**
 * Money's transactions database plus open accounts and categories, for the capture preview and commit. Never
 * rejects (callers preview with it in effects): null when Money isn't there or can't be read.
 */
export async function loadMoneyTarget(): Promise<MoneyTarget | null> {
  try {
    const t = await readMoneyTarget();
    seen.categories = t?.categories ?? null;
    seen.currency = t?.currency ?? null;
    return t;
  } catch {
    return null;
  }
}

async function readMoneyTarget(): Promise<MoneyTarget | null> {
  const money = instance("money-hq");
  if (!money) return null;
  const [txns, accts, cats] = await Promise.all([dbWithRole(money.id, "txn.amount"), dbWithRole(money.id, "acct.type"), dbWithRole(money.id, "cat.group")]);
  if (!txns || !accts) return null;
  const rowsOf = async (s: DbSchema) => {
    const res = await api.db.query({ databaseId: s.database.id, window: { offset: 0, limit: 500 }, reqId: 0 });
    return "notModified" in res ? [] : res.rows;
  };
  const closed = prop(accts, "acct.closed");
  const accounts = (await rowsOf(accts))
    .filter((r) => !(closed && r.values[closed.id]?.t === "check" && r.values[closed.id]?.v === true))
    .map((r) => {
      const v = r.values[accts.database.primaryPropId];
      return { id: r.id, name: v && v.t === "text" ? v.v.map((x) => x.text).join("") || "Account" : "Account" };
    });
  const categories = cats
    ? (await rowsOf(cats)).map((r) => {
        const v = r.values[cats.database.primaryPropId];
        return { id: r.id, name: v && v.t === "text" ? v.v.map((x) => x.text).join("") : "" };
      })
    : [];
  return { instanceId: money.id, txns, accounts, categories, currency: amountCurrency(txns) };
}

const LAST_ACCOUNT = { ns: "ui.capture", key: "lastAccount" } as const;

/** The account a money capture lands in: the last one used, else the first open account. Never a made-up one. */
export async function captureAccount(t: MoneyTarget): Promise<{ id: Id; name: string } | null> {
  const last = (await api.kv.get(LAST_ACCOUNT).catch(() => null)) as string | null;
  return t.accounts.find((a) => a.id === last) ?? t.accounts[0] ?? null;
}

async function commitMoney(c: Extract<Capture, { kind: "money" }>, accountId: Id | null, view: (r: { t: "row"; id: Id }) => void): Promise<Committed> {
  const t = await readMoneyTarget();
  if (!t) throw new Error("Add the Money app to record expenses");
  const acct = (accountId ? t.accounts.find((a) => a.id === accountId) : null) ?? (await captureAccount(t));
  if (!acct) throw new Error("Add an account in Money first");
  const s = t.txns;
  const r = s.database.roles;
  const cat = c.category ? matchName(t.categories, c.category) : null;
  const values: Record<Id, CellValue> = {
    [s.database.primaryPropId]: text(c.payee),
    [r["txn.date"]]: { t: "date", v: { start: dayIso(c.date), time: false } },
    [r["txn.amount"]]: { t: "money", v: Number(c.amount).toFixed(2), cur: t.currency },
    [r["txn.account"]]: { t: "relation", v: [acct.id] },
  };
  if (cat && r["txn.category"]) values[r["txn.category"]] = { t: "relation", v: [cat.id] };
  // Option ids are the manifest keys (EE-04; older workspaces are upgraded when they open), names as a fallback.
  const cleared = option(s, "txn.cleared", "uncleared", "Uncleared");
  if (r["txn.cleared"] && cleared) values[r["txn.cleared"]] = { t: "status", v: cleared };
  const source = option(s, "txn.source", "manual", "Manual");
  if (r["txn.source"] && source) values[r["txn.source"]] = { t: "select", v: source };
  if (r["txn.reviewed"]) values[r["txn.reviewed"]] = { t: "check", v: false };
  const row = await api.db.rowCreate({ databaseId: s.database.id, values });
  void api.kv.set({ ...LAST_ACCOUNT, value: acct.id }).catch(() => undefined);
  return {
    title: "Added to Money",
    // A #category that names none of Money's categories is said, not silently dropped.
    detail: [acct.name, cat ? cat.name : c.category ? `no category “${c.category}”` : ""].filter(Boolean).join(" · "),
    view: () => view({ t: "row", id: row.id }),
    undo: async () => {
      await api.db.rowsDelete({ ids: [row.id] });
    },
  };
}

/** Writes a parsed capture. Throws with a readable message when it can't. */
export async function commitCapture(
  c: Exclude<Capture, { kind: "error" }>,
  opts: { view: (r: { t: "row"; id: Id } | { t: "page"; id: Id; blockId?: string }) => void; accountId?: Id | null },
): Promise<Committed> {
  const done = await (c.kind === "task" ? commitTask(c, opts.view) : c.kind === "note" ? commitNote(c, opts.view) : commitMoney(c, opts.accountId ?? null, opts.view));
  // Home's Getting started ticks "Add a task or a note" only once something was actually written (Home's field, the
  // palette's capture row, Ctrl+Shift+Space): a capture that failed (no Money, a write error) doesn't count.
  void api.kv.set({ ns: "ui.gettingStarted", key: "capture", value: Date.now() }).catch(() => undefined);
  return done;
}

/** One-line description of what Enter will do, for the capture row and the Home field. */
export function describeCapture(
  c: Capture,
  ctx: { lifeOs: boolean; money: boolean; account?: string | null; categories?: { id: Id; name: string }[]; currency?: string | null; taskTags?: TaskTags | null },
): { title: string; meta: string[] } {
  if (c.kind === "error") return { title: c.message, meta: [] };
  if (c.kind === "task") {
    const meta: string[] = [];
    if (c.due) meta.push(c.hasTime ? dayAndTime(shortDay(c.due), c.due) : shortDay(c.due));
    if (c.recurrence) meta.push(describeRecurrence(c.recurrence));
    if (c.minutes) meta.push(`${c.minutes} min`);
    if (c.priority) meta.push(`!${c.priority}`);
    // With Tasks' contexts, areas and lists loaded: what each tag will set (or that it stays in the title).
    const tags = ctx.taskTags ?? seen.taskTags;
    if (c.tags.length && ctx.lifeOs && !tags) warm(loadTaskTags);
    for (const t of c.tags) meta.push(ctx.lifeOs && tags ? describeTag(resolveTaskTag(tags, t), t) : `#${t}`);
    meta.push(ctx.lifeOs ? "Tasks" : "Today’s note");
    return { title: `Task: ${c.title}`, meta };
  }
  if (c.kind === "note") return { title: `Note: ${c.text}`, meta: ["Today’s note"] };
  const n = Number(c.amount);
  // Formatted the region's way ("−12,50 €" in Germany), not always in English (EE-15), in Money's currency.
  const currency = ctx.currency ?? seen.currency ?? selectBaseCurrency(useSettings.getState());
  const amt = formatMoney({ amount: c.amount.replace(/^-/, ""), currency });
  const meta = [shortDay(c.date)];
  if (c.category) {
    const cats = ctx.categories ?? seen.categories;
    const cat = cats ? matchName(cats, c.category) : null;
    meta.push(cat ? cat.name : cats ? `No category “${c.category}”` : `#${c.category}`);
  }
  meta.push(ctx.money ? (ctx.account ?? "No account") : "Money isn’t set up");
  return { title: `${n < 0 ? "−" : "+"}${amt} ${c.payee}`, meta };
}
