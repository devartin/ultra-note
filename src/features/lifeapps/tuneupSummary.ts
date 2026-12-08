/**
 * What a tune-up changes, for its review and for the rows on its done screen (fv-ee#8). Built from the diff both
 * backends return, so every line names a page, database, row or reminder template, never a backend step name or key.
 */
import type { GenerationPlan, PlanDiff, PlanDiffItem } from "@/backend/types";

/** "Mileage log", "Mileage log and Weekly review", "Mileage log, Weekly review and 2 more". */
function namesOf(titles: string[]): string {
  if (titles.length <= 2) return titles.join(" and ");
  if (titles.length === 3) return `${titles[0]}, ${titles[1]} and ${titles[2]}`;
  return `${titles[0]}, ${titles[1]} and ${titles.length - 2} more`;
}

/** One line of what a tune-up takes away or leaves (fix2c-apps r2 #3). */
export interface TuneupGone {
  key: string;
  /** `trash`: a page, database or spreadsheet moved to the Trash; `delete`: rows or reminders deleted; `stay`: left
   * as it is (changed by the user, or used by other items). */
  tag: "trash" | "delete" | "stay";
  title: string;
}

/** One line of a tune-up's review, in the order it shows them. */
export interface TuneupLine {
  key: string;
  /**
   * `add`: made new (a reminder line counts its reminders); `update`: brought up to date; `conflict`: changed by you,
   * so it keeps your edits; `replace`: made again for the new answers while the old version goes to the Trash (same
   * kind and title on both sides, fix2c-apps r3 #3); `trash`, `delete`, `stay`: as {@link TuneupGone}.
   */
  tag: "add" | "update" | "conflict" | "replace" | "trash" | "delete" | "stay";
  title: string;
  /** Reminders, whose lines the done screen lists apart from pages and rows. */
  reminders?: boolean;
}

type Item = PlanDiffItem;

/** Pages, dashboards, databases and spreadsheets: what a tune-up moves to the Trash rather than deletes. */
const PAGE_KINDS = new Set(["page", "dashboard", "database", "sheet", "workbook"]);
const kindOf = (k: string) => (k === "workbook" ? "sheet" : k);
const same = (a: Item, b: Item) => kindOf(a.kind) === kindOf(b.kind) && a.title.trim().toLowerCase() === b.title.trim().toLowerCase();

/**
 * A reminder template's line: its title when that already says reminder ("Deadline reminders (5)"), else the title
 * with "reminder" after it, so a repeating reminder never reads like the page it opens (r3-apps#1: Habits' "Weekly
 * habit review" page and its "Weekly habit review reminder").
 */
function reminderLine(title: string, n: number): string {
  const t = title.trim() || "A reminder";
  // One reminder of a template titled in the plural reads in the singular ("Estimated payment reminder").
  if (/\breminders?\b/i.test(t)) return n > 1 ? `${t} (${n})` : t.replace(/\b(reminder)s\b(?!.*\breminders?\b)/i, "$1");
  return n > 1 ? `${t} reminders (${n})` : `${t} reminder`;
}

/** Rows, choices or reminders, one line per database or reminder template: "W-2 from Document checklist", "5 rows
 * from Deadlines", "Deadline reminders (5)", "State & local taxes and HSA contribution (choices in Deductions &
 * credits)". */
function grouped(items: Item[], titleOf: (key: string | undefined) => string | undefined): { key: string; title: string; reminders: boolean }[] {
  const groups = new Map<string, { titles: string[]; kind: string; parent?: string }>();
  for (const r of items) {
    const g = `${r.kind}:${r.parentKey ?? r.title}`;
    const group = groups.get(g) ?? { titles: [], kind: r.kind, parent: r.parentKey };
    // A backend that sends one reminder line with a count (an older one) counts as that many.
    for (let i = 0; i < Math.max(1, r.kind === "reminder" ? (r.count ?? 1) : 1); i++) group.titles.push(r.title);
    groups.set(g, group);
  }
  const out: { key: string; title: string; reminders: boolean }[] = [];
  for (const [key, g] of groups) {
    const n = g.titles.length;
    if (g.kind === "reminder") {
      out.push({ key, title: reminderLine(g.titles[0] ?? "", n), reminders: true });
      continue;
    }
    const where = titleOf(g.parent);
    if (g.kind === "option") {
      // The choices of a select property the new answers turn on or off (r3-x-taxdeduct).
      const names = namesOf([...new Set(g.titles.filter(Boolean))]);
      out.push({ key, title: `${names} (${n === 1 ? "a choice" : "choices"}${where ? ` in ${where}` : ""})`, reminders: false });
      continue;
    }
    const what = n === 1 && g.titles[0] ? g.titles[0] : `${n} ${n === 1 ? "row" : "rows"}`;
    out.push({ key, title: where ? `${what} from ${where}` : what, reminders: false });
  }
  return out;
}

/**
 * Every line of a tune-up's review: what it adds (rows by title, reminders once per template with a count), updates,
 * keeps your edits to, replaces, takes away and leaves. A page the new answers make again under the same title as one
 * they take away reads as one "Replace" line, not "Add" next to "To Trash" (fix2c-apps r3 #3: Money's budget guide);
 * one they make while yours stays reads as a new version next to your current one.
 */
export function tuneupLines(diff: PlanDiff | null, plan: GenerationPlan | null): TuneupLine[] {
  if (!diff) return [];
  const titleOf = (key: string | undefined) => (key ? plan?.items.find((i) => i.key === key)?.title : undefined);
  const isGroup = (k: string) => k === "row" || k === "reminder" || k === "option";
  // `add` holds rows and choices too (`PlanDiffItem` kinds), as `remove` and `stay` do.
  const added = diff.add as Item[];
  const adds = added.filter((a) => a.kind !== "reminder" && a.kind !== "option");
  const remove = [...(diff.remove ?? [])];
  const stay = [...(diff.stay ?? [])];
  const replaced: Item[] = [];
  const versions = new Set<Item>();
  for (const a of adds) {
    if (!PAGE_KINDS.has(a.kind)) continue;
    const old = remove.findIndex((r) => PAGE_KINDS.has(r.kind) && same(r, a));
    if (old >= 0) {
      remove.splice(old, 1);
      replaced.push(a);
      continue;
    }
    const kept = stay.find((s) => PAGE_KINDS.has(s.kind) && same(s, a));
    if (kept) {
      versions.add(a);
      versions.add(kept);
    }
  }
  // Every line is keyed by what it does and what it names (r3-apps#1: a page and a reminder of the same template
  // shared a key, and React warned about two children with the same key).
  const out: TuneupLine[] = [];
  for (const a of adds) {
    if (replaced.includes(a)) continue;
    out.push({ key: `add:${a.kind}:${a.key}`, tag: "add", title: versions.has(a) ? `${a.title} (new version)` : a.title || "A page" });
  }
  for (const g of grouped(added.filter((a) => a.kind === "option"), titleOf)) out.push({ key: `add:${g.key}`, tag: "add", title: g.title });
  for (const g of grouped(added.filter((a) => a.kind === "reminder"), titleOf)) out.push({ key: `add:${g.key}`, tag: "add", title: g.title, reminders: true });
  // Rows an update changes (Money's categories when the budget method changes) read once per database, "16 rows in
  // Categories", not one "A page set up earlier" line each: the diff names a row by key only. Reminders whose time or
  // text new answers change (`reminder:<template>:<item>`, `reminder:<template>`: a bill's reminder days, a habit's
  // reminder time) read once per template, "Bill reminder", "Habit reminders (2)".
  const rowUpdates = new Map<string, { db: string; conflict: boolean; n: number }>();
  const reminderUpdates = new Map<string, { template: string; conflict: boolean; n: number }>();
  for (const u of diff.update) {
    const template = /^reminder:([^:]+)(?::\d+)?$/.exec(u.key)?.[1];
    if (template) {
      const g = `${template}:${u.conflict ? 1 : 0}`;
      const r = reminderUpdates.get(g) ?? { template, conflict: u.conflict, n: 0 };
      r.n += 1;
      reminderUpdates.set(g, r);
      continue;
    }
    const db = /^(.+)\.row:/.exec(u.key)?.[1];
    if (db) {
      const g = `${db}:${u.conflict ? 1 : 0}`;
      const r = rowUpdates.get(g) ?? { db, conflict: u.conflict, n: 0 };
      r.n += 1;
      rowUpdates.set(g, r);
      continue;
    }
    out.push({ key: `update:${u.key}`, tag: u.conflict ? "conflict" : "update", title: titleOf(u.key) ?? "A page set up earlier" });
  }
  for (const [g, r] of rowUpdates) {
    const where = titleOf(r.db);
    const what = r.n === 1 ? "A row" : `${r.n} rows`;
    out.push({ key: `update:${g}`, tag: r.conflict ? "conflict" : "update", title: where ? `${what} in ${where}` : `${what} set up earlier` });
  }
  for (const [g, r] of reminderUpdates) {
    out.push({ key: `update:reminder:${g}`, tag: r.conflict ? "conflict" : "update", title: reminderLine(titleOf(r.template) ?? "", r.n), reminders: true });
  }
  for (const a of replaced) out.push({ key: `replace:${a.key}`, tag: "replace", title: a.title });
  for (const r of remove) {
    if (isGroup(r.kind)) continue;
    out.push({ key: `trash:${r.kind}:${r.key}`, tag: "trash", title: r.title || "A page set up earlier" });
  }
  for (const g of grouped(remove.filter((r) => isGroup(r.kind)), titleOf)) out.push({ key: `delete:${g.key}`, tag: "delete", title: g.title, ...(g.reminders ? { reminders: true } : {}) });
  for (const g of grouped(stay.filter((s) => s.kind === "option"), titleOf)) out.push({ key: `stay:${g.key}`, tag: "stay", title: g.title });
  // Rows that stay under one name in one database read as one line with their count (r3-apps#1: two "1099-NEC" rows
  // you changed were two identical "Stays" lines).
  const sameRows = new Map<string, Item[]>();
  for (const s of stay) {
    if (s.kind !== "row") continue;
    const g = `${s.parentKey ?? ""}\u0000${s.title.trim().toLowerCase()}`;
    sameRows.set(g, [...(sameRows.get(g) ?? []), s]);
  }
  for (const s of stay) {
    if (s.kind === "option") continue;
    const twins = s.kind === "row" ? (sameRows.get(`${s.parentKey ?? ""}\u0000${s.title.trim().toLowerCase()}`) ?? [s]) : [s];
    if (twins[0] !== s) continue;
    const where = s.kind === "row" ? titleOf(s.parentKey) : undefined;
    const name = s.title || (s.kind === "row" ? "A row" : "A page set up earlier");
    const title = twins.length > 1 ? `${twins.length} rows named “${name}”` : name;
    out.push({ key: `stay:${s.kind}:${s.key}`, tag: "stay", title: versions.has(s) ? `${title} (current version)` : where ? `${title} in ${where}` : title });
  }
  return uniqueKeys(out);
}

/** Lines keyed apart even when a backend sends two items under one key, so React never sees two children alike. */
function uniqueKeys(lines: TuneupLine[]): TuneupLine[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const n = seen.get(l.key) ?? 0;
    seen.set(l.key, n + 1);
    return n ? { ...l, key: `${l.key}#${n + 1}` } : l;
  });
}

/**
 * What a tune-up takes away and what it leaves, one line each (fix2c-apps r2 #3): pages and databases by title,
 * rows by their database ("W-2 from Document checklist", "5 rows from Deadlines"), reminders by the template that set
 * them ("Deadline reminders (4)"). A page made again under the same title is a replacement, not listed here.
 */
export function tuneupGone(diff: PlanDiff | null, plan: GenerationPlan | null): TuneupGone[] {
  return tuneupLines(diff, plan).flatMap((l) => (l.tag === "trash" || l.tag === "delete" || l.tag === "stay" ? [{ key: l.key, tag: l.tag, title: l.title }] : []));
}

/**
 * What a finished tune-up did, one row per kind of change, naming the pages and databases (fv-ee#8): "Added Mileage
 * log", "Added Deadline reminders (5)", "Updated Daily planning and 16 rows in Categories", "Kept your edits to
 * Weekly review", "Replaced How your budget works", "Removed Estimator and W-2 from Document checklist", "Left
 * Year-end planning checklist as it was", or that nothing needed changing. Reminders get rows of their own, so they
 * never hide in "and 5 more".
 */
export function tuneupRows(diff: PlanDiff | null, plan: GenerationPlan | null): string[] {
  if (!diff) return [];
  const lines = tuneupLines(diff, plan);
  const titles = (pick: (l: TuneupLine) => boolean) => [...new Set(lines.filter(pick).map((l) => l.title).filter(Boolean))];
  const rows: string[] = [];
  const push = (verb: string, list: string[], tail = "") => {
    if (list.length) rows.push(`${verb} ${namesOf(list)}${tail}`);
  };
  push("Added", titles((l) => l.tag === "add" && !l.reminders));
  push("Added", titles((l) => l.tag === "add" && !!l.reminders));
  // "A page set up earlier", "A row in Categories" read mid-sentence in lower case.
  const lower = (t: string) => (/^A (page|row)\b/.test(t) ? `a${t.slice(1)}` : t);
  push("Updated", titles((l) => l.tag === "update" && !l.reminders).map(lower));
  push("Updated", titles((l) => l.tag === "update" && !!l.reminders));
  push("Kept your edits to", titles((l) => l.tag === "conflict" && !l.reminders).map(lower));
  push("Kept your edits to", titles((l) => l.tag === "conflict" && !!l.reminders));
  push("Replaced", titles((l) => l.tag === "replace"));
  push("Removed", titles((l) => (l.tag === "trash" || l.tag === "delete") && !l.reminders));
  push("Removed", titles((l) => l.tag === "delete" && !!l.reminders));
  const left = titles((l) => l.tag === "stay");
  push("Left", left, ` as ${left.length === 1 ? "it was" : "they were"}`);
  if (!rows.length) rows.push("Nothing needed changing");
  // One row per wording: the done screen keys its rows by them.
  return [...new Set(rows)];
}
