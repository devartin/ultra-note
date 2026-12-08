import { describe, expect, it } from "vitest";
import type { GenerationPlan, PlanDiff } from "@/backend/types";
import { tuneupGone, tuneupLines, tuneupRows } from "./tuneupSummary";

const plan = (items: [string, string][]) => ({ items: items.map(([key, title]) => ({ key, title })) }) as unknown as GenerationPlan;
const diff = (d: Partial<PlanDiff>) => ({ add: [], update: [], keep: [], ...d }) as PlanDiff;

describe("tune-up done rows name what changed (fv-ee#8)", () => {
  const p = plan([
    ["mileage", "Mileage log"],
    ["daily", "Daily planning"],
    ["weekly", "Weekly review"],
  ]);

  it("one row per kind of change, by title", () => {
    const rows = tuneupRows(
      diff({
        add: [{ key: "mileage", title: "Mileage log" }] as PlanDiff["add"],
        update: [
          { key: "daily", fields: ["content"], conflict: false },
          { key: "weekly", fields: ["content"], conflict: true },
        ],
      }),
      p,
    );
    expect(rows).toEqual(["Added Mileage log", "Updated Daily planning", "Kept your edits to Weekly review"]);
  });

  it("lists two names, then counts the rest", () => {
    const add = ["A", "B", "C", "D"].map((t) => ({ key: t, title: t })) as PlanDiff["add"];
    expect(tuneupRows(diff({ add: add.slice(0, 2) }), p)).toEqual(["Added A and B"]);
    expect(tuneupRows(diff({ add: add.slice(0, 3) }), p)).toEqual(["Added A, B and C"]);
    expect(tuneupRows(diff({ add }), p)).toEqual(["Added A, B and 2 more"]);
  });

  it("says when nothing needed changing, and never shows a key", () => {
    expect(tuneupRows(diff({}), p)).toEqual(["Nothing needed changing"]);
    expect(tuneupRows(diff({ update: [{ key: "hub_x", fields: ["title"], conflict: false }] }), p)).toEqual(["Updated a page set up earlier"]);
    expect(tuneupRows(null, p)).toEqual([]);
  });
});

describe("a tune-up says what it takes away and what it leaves (fix2c-apps r2 #3)", () => {
  const p = plan([
    ["documents", "Document checklist"],
    ["deadlines", "Deadlines"],
  ]);
  const item = (key: string, kind: string, title: string, parentKey?: string) => ({ key, kind, title, parentKey, optional: false, enabled: true });
  const usToCanada = diff({
    remove: [
      item("estimator", "page", "Estimator"),
      item("estimates", "database", "Estimated payments"),
      item("documents.row:w_2", "row", "W-2", "documents"),
      ...["q1", "q2", "q3"].map((q) => item(`deadlines.row:${q}`, "row", `Estimated payment ${q}`, "deadlines")),
      ...[0, 1, 2, 3].map((n) => item(`reminder:deadline_first:${n}`, "reminder", "Deadline reminders", "deadline_first")),
    ] as PlanDiff["add"],
    stay: [item("year_end", "page", "My year-end list"), item("documents.row:1099_int", "row", "1099-INT", "documents")] as PlanDiff["add"],
  });

  it("pages go to the Trash by title; rows by their database; reminders once with a count", () => {
    expect(tuneupGone(usToCanada, p).map((g) => [g.tag, g.title])).toEqual([
      ["trash", "Estimator"],
      ["trash", "Estimated payments"],
      ["delete", "W-2 from Document checklist"],
      ["delete", "3 rows from Deadlines"],
      ["delete", "Deadline reminders (4)"],
      ["stay", "My year-end list"],
      ["stay", "1099-INT in Document checklist"],
    ]);
  });

  it("the done screen names them too (reminders on a row of their own), and an older backend without them reads as before", () => {
    expect(tuneupRows(usToCanada, p)).toEqual([
      "Removed Estimator, Estimated payments and 2 more",
      "Removed Deadline reminders (4)",
      "Left My year-end list and 1099-INT in Document checklist as they were",
    ]);
    expect(tuneupGone(diff({}), p)).toEqual([]);
    expect(tuneupRows(diff({ stay: [item("year_end", "page", "Year-end list")] as PlanDiff["add"] }), p)).toEqual(["Left Year-end list as it was"]);
  });
});

describe("a tune-up back says what it adds again, reminders included (fix2c-apps r3 #2)", () => {
  const p = plan([["deadlines", "Deadlines"]]);
  const item = (key: string, kind: string, title: string, parentKey?: string) => ({ key, kind, title, parentKey, optional: false, enabled: true });
  const canadaToUs = diff({
    add: [
      item("estimator", "page", "Estimator"),
      item("deadlines.row:w_2", "row", "Employers furnish Form W-2", "deadlines"),
      ...[0, 1, 2, 3, 4].map((n) => item(`reminder:deadline_first:${n}`, "reminder", "Deadline reminders", "deadline_first")),
      ...[0, 1, 2, 3, 4].map((n) => item(`reminder:deadline_second:${n}`, "reminder", "Final deadline reminders", "deadline_second")),
    ] as PlanDiff["add"],
    update: [{ key: "deadlines", fields: ["title"], conflict: false }],
  });

  it("lists reminders once per template with a count, after the pages and rows", () => {
    expect(tuneupLines(canadaToUs, p).map((l) => [l.tag, l.title])).toEqual([
      ["add", "Estimator"],
      ["add", "Employers furnish Form W-2"],
      ["add", "Deadline reminders (5)"],
      ["add", "Final deadline reminders (5)"],
      ["update", "Deadlines"],
    ]);
  });

  it("the done screen has a row for them, so they never hide in 'and N more'", () => {
    expect(tuneupRows(canadaToUs, p)).toEqual(["Added Estimator and Employers furnish Form W-2", "Added Deadline reminders (5) and Final deadline reminders (5)", "Updated Deadlines"]);
  });

  it("one reminder line with a count (an older backend) still counts", () => {
    const d = diff({ add: [{ ...item("deadline_first", "reminder", "Deadline reminders"), count: 5 }] as PlanDiff["add"] });
    expect(tuneupLines(d, p).map((l) => l.title)).toEqual(["Deadline reminders (5)"]);
  });
});

describe("a page made again under the same title is one Replace line (fix2c-apps r3 #3)", () => {
  const p = plan([]);
  const item = (key: string, kind: string, title: string) => ({ key, kind, title, optional: false, enabled: true });
  it("Money's budget guide: not 'Add' next to 'To Trash'", () => {
    const d = diff({
      add: [item("how_zero_based", "page", "How your budget works")] as PlanDiff["add"],
      remove: [item("how", "page", "How your budget works"), item("budgets", "database", "Budgets")] as PlanDiff["add"],
    });
    expect(tuneupLines(d, p).map((l) => [l.tag, l.title])).toEqual([
      ["replace", "How your budget works"],
      ["trash", "Budgets"],
    ]);
    expect(tuneupGone(d, p).map((g) => g.title)).toEqual(["Budgets"]);
    expect(tuneupRows(d, p)).toEqual(["Replaced How your budget works", "Removed Budgets"]);
  });

  it("rows an update changes read once per database, not one 'A page set up earlier' line each", () => {
    const p2 = plan([["hq", "Money"], ["categories", "Categories"]]);
    const rows = ["groceries", "rent", "dining"].map((k) => ({ key: `categories.row:${k}`, fields: ["props"], conflict: false }));
    const d = diff({
      update: [{ key: "hq", fields: ["content"], conflict: false }, ...rows, { key: "categories.row:gym", fields: ["props"], conflict: true }, { key: "other.row:x", fields: ["props"], conflict: false }],
    });
    expect(tuneupLines(d, p2).map((l) => [l.tag, l.title])).toEqual([
      ["update", "Money"],
      ["update", "3 rows in Categories"],
      ["conflict", "A row in Categories"],
      ["update", "A row set up earlier"],
    ]);
    expect(tuneupRows(d, p2)).toEqual(["Updated Money, 3 rows in Categories and a row set up earlier", "Kept your edits to a row in Categories"]);
  });

  it("a different kind or title is not a replacement; your edited copy that stays is the current version", () => {
    const d = diff({
      add: [item("how_zero_based", "page", "How your budget works"), item("budgets2", "page", "Budgets")] as PlanDiff["add"],
      remove: [item("budgets", "database", "Budgets")] as PlanDiff["add"],
      stay: [item("how", "page", "How your budget works")] as PlanDiff["add"],
    });
    expect(tuneupLines(d, p).map((l) => [l.tag, l.title])).toEqual([
      ["add", "How your budget works (new version)"],
      ["add", "Budgets"],
      ["trash", "Budgets"],
      ["stay", "How your budget works (current version)"],
    ]);
  });
});

describe("a page and a reminder that share a title (r3-apps#1)", () => {
  const item = (key: string, kind: string, title: string, parentKey?: string) => ({ key, kind, title, parentKey, optional: false, enabled: true });
  const p = plan([["dashboard", "Habits"], ["weekly", "Weekly habit review"], ["deductions", "Deductions & credits"]]);
  const page = item("weekly", "page", "Weekly habit review");
  const reminder = item("reminder:weekly_ritual", "reminder", "Weekly habit review", "weekly_ritual");

  it("reads as two different lines with unique keys, in the review and on the done screen", () => {
    const off = diff({ update: [{ key: "dashboard", fields: ["content"], conflict: false }], remove: [page, reminder] as PlanDiff["add"] });
    const lines = tuneupLines(off, p);
    expect(lines.map((l) => [l.tag, l.title])).toEqual([
      ["update", "Habits"],
      ["trash", "Weekly habit review"],
      ["delete", "Weekly habit review reminder"],
    ]);
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
    const rows = tuneupRows(off, p);
    expect(rows).toEqual(["Updated Habits", "Removed Weekly habit review", "Removed Weekly habit review reminder"]);
    expect(new Set(rows).size).toBe(rows.length);

    const on = diff({ add: [page, reminder] as PlanDiff["add"], update: [{ key: "dashboard", fields: ["content"], conflict: false }] });
    const back = tuneupLines(on, p);
    expect(back.map((l) => [l.tag, l.title])).toEqual([
      ["add", "Weekly habit review"],
      ["add", "Weekly habit review reminder"],
      ["update", "Habits"],
    ]);
    expect(new Set(back.map((l) => l.key)).size).toBe(back.length);
    expect(tuneupRows(on, p)).toEqual(["Added Weekly habit review", "Added Weekly habit review reminder", "Updated Habits"]);
  });

  it("repeating reminders count, and a title that says reminder is not doubled", () => {
    const two = diff({ add: [reminder, { ...reminder, key: "reminder:weekly_ritual:1" }] as PlanDiff["add"] });
    expect(tuneupLines(two, p).map((l) => l.title)).toEqual(["Weekly habit review reminders (2)"]);
    const habit = diff({ add: [item("reminder:habit_reminders:0", "reminder", "Habit reminders", "habit_reminders")] as PlanDiff["add"] });
    // One reminder of a template titled in the plural reads in the singular, never "reminder reminders".
    expect(tuneupLines(habit, p).map((l) => l.title)).toEqual(["Habit reminder"]);
  });

  it("choices a country tune-up adds, takes away and leaves read per database (r3-x-taxdeduct)", () => {
    const opt = (o: string, name: string) => item(`deductions.prop:category.opt:${o}`, "option", name, "deductions");
    const d = diff({
      remove: [opt("salt", "State & local taxes"), opt("ira", "Traditional IRA contribution")] as PlanDiff["add"],
      stay: [opt("hsa", "HSA contribution")] as PlanDiff["add"],
    });
    expect(tuneupLines(d, p).map((l) => [l.tag, l.title])).toEqual([
      ["delete", "State & local taxes and Traditional IRA contribution (choices in Deductions & credits)"],
      ["stay", "HSA contribution (a choice in Deductions & credits)"],
    ]);
    const back = diff({ add: [opt("salt", "State & local taxes")] as PlanDiff["add"] });
    expect(tuneupRows(back, p)).toEqual(["Added State & local taxes (a choice in Deductions & credits)"]);
  });
});

describe("reminder lines read in the right number (round 3 review nit)", () => {
  it("one reminder of a plural template reads in the singular; several keep the count", () => {
    const rem = (key: string, title: string) => ({ key, kind: "reminder", title, parentKey: "estimate_reminders", optional: false, enabled: true });
    const one = { add: [], update: [], keep: [], remove: [rem("reminder:a", "Estimated payment reminders")], stay: [] };
    expect(tuneupLines(one as never, null).map((l) => l.title)).toEqual(["Estimated payment reminder"]);
    const two = { ...one, remove: [rem("reminder:a", "Estimated payment reminders"), rem("reminder:b", "Estimated payment reminders")] };
    expect(tuneupLines(two as never, null).map((l) => l.title)).toEqual(["Estimated payment reminders (2)"]);
  });
});

describe("reminders a tune-up moves read once per template (apps round 4 review)", () => {
  it("bill and habit reminders whose time or text the answers change name the template, not a page", () => {
    const p2 = plan([["recurring", "Recurring"], ["bill_reminders", "Bill reminders"], ["habit_reminders", "Habit reminders"], ["weekly_ritual", "Weekly money check-in"]]);
    const d = diff({
      update: [
        { key: "recurring.row:bill:Phone", fields: ["values"], conflict: false },
        { key: "reminder:bill_reminders:0", fields: ["fireAt", "text"], conflict: false },
        { key: "reminder:habit_reminders:0", fields: ["fireAt"], conflict: false },
        { key: "reminder:habit_reminders:2", fields: ["fireAt"], conflict: false },
        { key: "reminder:weekly_ritual", fields: ["fireAt"], conflict: true },
      ],
    });
    const lines = tuneupLines(d, p2);
    expect(lines.map((l) => [l.tag, l.title, !!l.reminders])).toEqual([
      ["update", "A row in Recurring", false],
      ["update", "Bill reminder", true],
      ["update", "Habit reminders (2)", true],
      ["conflict", "Weekly money check-in reminder", true],
    ]);
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
    expect(tuneupRows(d, p2)).toEqual(["Updated a row in Recurring", "Updated Bill reminder and Habit reminders (2)", "Kept your edits to Weekly money check-in reminder"]);
  });
});
