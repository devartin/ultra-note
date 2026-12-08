/**
 * A Taxes tune-up from the United States to Canada in the browser preview, held to the desktop rules
 * (crates/emp-store/tests/apps_round2c.rs `a_tune_up_to_another_country_takes_away_the_us_records`, fix2c-apps r2 #3):
 * the review lists what goes (US pages to the Trash, the W-2 and US deadlines, the deadline reminders), applying takes
 * it away, a renamed page stays, and a tune-up back brings it all again.
 */
import { describe, expect, test } from "vitest";
import { mockApi } from "@/test/helpers";
import { tuneupLines, tuneupRows } from "./tuneupSummary";

const US = { jurisdiction: { country: "US", year: 2026 }, income: ["employment"] };
const CA = { jurisdiction: { country: "CA", year: 2026 }, income: ["employment"] };

async function fresh() {
  const { api } = await mockApi({ seed: "empty" });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, ws };
}

describe("Taxes tune-up to another country (browser preview)", () => {
  test("takes away the US records, leaves a renamed page, and brings them back", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const job = await api.lifeapp.install({ appId: "tax-organizer", answers: US, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false });
    const { instanceId } = await job.result;
    const appPages = async () => (await api.workspace.open({ id: ws.id })).pages.filter((p) => p.appInstanceId === instanceId);
    // The finance preview names its databases by year ("Tax 2026 · Document checklist"); Rust plainly.
    const byTitle = async () => new Map((await appPages()).map((p) => [p.title.replace(/^Tax \d{4} · /, ""), p]));
    const live = async () => [...(await byTitle())].filter(([, p]) => !p.deletedAt).map(([t]) => t);
    const ours = async () => (await api.reminder.list({ from: 0, to: Number.MAX_SAFE_INTEGER })).length;
    const before = await byTitle();
    for (const t of ["Estimator", "Quarterly payments", "Year-end planning checklist", "Deadlines", "Document checklist"]) expect(before.has(t), t).toBe(true);
    const reminders = await ours();
    expect(reminders).toBeGreaterThan(0);
    await api.page.updateMeta({ id: before.get("Year-end planning checklist")!.id, patch: { title: "My year-end list" } });

    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: CA });
    const removed = (diff.remove ?? []).map((i) => `${i.kind}:${i.title}`);
    for (const r of ["page:Estimator", "page:Quarterly payments", "row:W-2"]) expect(removed).toContain(r);
    expect(removed.some((r) => r.startsWith("reminder:"))).toBe(true);
    expect((diff.stay ?? []).map((i) => i.title)).toEqual(["My year-end list"]);

    await (await api.lifeapp.tuneupApply({ instanceId, answers: CA, acceptConflicts: [] })).result;
    const after = await live();
    expect(after).not.toContain("Estimator");
    expect(after).not.toContain("Quarterly payments");
    expect(after).toEqual(expect.arrayContaining(["My year-end list", "Deadlines", "Document checklist"]));
    expect(await ours()).toBe(0);
    expect((await api.lifeapp.tuneupPreview({ instanceId, answers: CA })).remove ?? []).toEqual([]);

    // Search no longer finds the deadline rows it deleted (r3 #1; the preview searches live rows).
    const rowHits = async (q: string) => (await api.search.query({ q, limit: 10, reqId: 1 })).hits.filter((h) => h.kind === "row").map((h) => h.title);
    expect(await rowHits("Employers furnish")).toEqual([]);

    const back = await api.lifeapp.tuneupPreview({ instanceId, answers: US });
    expect(back.add.map((a) => a.title)).toEqual(expect.arrayContaining(["Estimator", "W-2"]));
    // fix2c-apps r3 #2: the review names the reminders it sets again, one item each under its template, as Rust.
    const rem = back.add.filter((a) => a.kind === "reminder");
    expect(rem).toHaveLength(reminders);
    expect([...new Set(rem.map((r) => `${r.parentKey}:${r.title}`))]).toEqual(["deadline_first:Deadline reminders", "deadline_second:Final deadline reminders"]);
    expect(tuneupLines(back, null).filter((l) => l.tag === "add" && l.reminders).map((l) => l.title)).toEqual([`Deadline reminders (${reminders / 2})`, `Final deadline reminders (${reminders / 2})`]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: US, acceptConflicts: [] })).result;
    expect(await live()).toEqual(expect.arrayContaining(["Estimator", "Quarterly payments", "My year-end list"]));
    expect(await ours()).toBe(reminders);
    expect(await rowHits("Employers furnish")).toEqual(["Employers furnish Form W-2"]);
  });

  test("a Taxes set up outside the US and tuned up to the US says it sets the deadline reminders, and sets them", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "tax-organizer", answers: CA, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const ours = async () => (await api.reminder.list({ from: 0, to: Number.MAX_SAFE_INTEGER })).length;
    expect(await ours()).toBe(0);
    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: US });
    const rem = diff.add.filter((a) => a.kind === "reminder");
    expect(rem.length).toBeGreaterThan(0);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: US, acceptConflicts: [] })).result;
    expect(await ours()).toBe(rem.length);
  });
});

describe("Money tune-up of the budget method (fix2c-apps r3 #3)", () => {
  test("the guide made again under the same title reads as one Replace line, and the old one goes to the Trash", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "money-hq", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: { method: "zero_based" } });
    // Both backends send the pair (the old guide leaves, the new one comes); the review joins them.
    expect(diff.add.map((a) => a.title)).toContain("How your budget works");
    expect((diff.remove ?? []).map((r) => r.title)).toContain("How your budget works");
    const lines = tuneupLines(diff, null);
    expect(lines.filter((l) => l.title === "How your budget works").map((l) => l.tag)).toEqual(["replace"]);
    expect(tuneupRows(diff, null)).toContain("Replaced How your budget works");
    // Every line names something once (rows an update changes read once per database).
    const titles = tuneupLines(diff, null).map((l) => `${l.tag}:${l.title}`);
    expect(new Set(titles).size, JSON.stringify(titles)).toBe(titles.length);
    const guides = async () => (await api.workspace.open({ id: ws.id })).pages.filter((p) => p.appInstanceId === instanceId && p.title === "How your budget works");
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { method: "zero_based" }, acceptConflicts: [] })).result;
    const after = await guides();
    expect(after.filter((p) => !p.deletedAt)).toHaveLength(1);
  });
});

/**
 * The browser preview's reviews held to the desktop ones (crates/emp-store/tests/apps_round3.rs, r3-apps#2): Habits'
 * weekly reflection turned off and back on (the page and its repeating reminder, and the hub brought up to date), Money's
 * budget method (the hub, and the guide replaced), and Taxes' US-only deduction categories (r3-x-taxdeduct).
 */
describe("tune-up reviews match desktop (apps round 3)", () => {
  const shape = (items: { kind: string; title: string; parentKey?: string }[] | undefined) => (items ?? []).map((i) => [i.kind, i.title, i.parentKey ?? null]);

  test("Habits: the weekly reflection off takes away the page and its reminder; back on brings both", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "habits", answers: { review: true }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const ritual = async () => (await api.reminder.list({ from: 0, to: Number.MAX_SAFE_INTEGER })).filter((r) => r.text === "Time for your weekly habit reflection");
    expect(await ritual()).toHaveLength(1);
    const off = await api.lifeapp.tuneupPreview({ instanceId, answers: { review: false } });
    expect(shape(off.remove)).toEqual([
      ["page", "Weekly habit review", null],
      ["reminder", "Weekly habit review", "weekly_ritual"],
    ]);
    expect(off.add).toEqual([]);
    expect(off.update.map((u) => u.key)).toEqual(["dashboard"]);
    expect(tuneupLines(off, null).map((l) => `${l.tag}:${l.title}`)).toEqual(["update:A page set up earlier", "trash:Weekly habit review", "delete:Weekly habit review reminder"]);
    const rowsOff = tuneupRows(off, null);
    expect(new Set(rowsOff).size).toBe(rowsOff.length);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { review: false }, acceptConflicts: [] })).result;
    expect(await ritual()).toEqual([]);

    const on = await api.lifeapp.tuneupPreview({ instanceId, answers: { review: true } });
    expect(shape(on.add).map(([k, t]) => [k, t])).toEqual([
      ["page", "Weekly habit review"],
      ["reminder", "Weekly habit review"],
    ]);
    const lines = tuneupLines(on, null);
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
    expect(lines.filter((l) => l.tag === "add").map((l) => l.title)).toEqual(["Weekly habit review", "Weekly habit review reminder"]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { review: true }, acceptConflicts: [] })).result;
    expect(await ritual()).toHaveLength(1);
    // Nothing left to change.
    const again = await api.lifeapp.tuneupPreview({ instanceId, answers: { review: true } });
    expect([...again.add, ...(again.remove ?? [])]).toEqual([]);
  });

  test("Money: the budget method updates the hub and replaces the guide, never a 'Categories' page", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "money-hq", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const categoriesDb = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && p.title.endsWith("Categories"))!;
    const groups = async () => {
      const schema = await api.db.getSchema({ id: categoriesDb.id });
      const title = schema.database.primaryPropId;
      const group = schema.properties.find((p) => p.role === "cat.group")!;
      const r = await api.db.query({ databaseId: categoriesDb.id, window: { offset: 0, limit: 100 }, reqId: 1 });
      const rows = "rows" in r ? r.rows : [];
      const name = (o: string) => (group.config.options as { id: string; name: string }[]).find((x) => x.id === o)?.name ?? o;
      return Object.fromEntries(rows.map((row) => { const t = row.values[title]; const g = row.values[group.id]; return [t?.t === "text" ? t.v.map((x) => x.text).join("") : "", g?.t === "select" && g.v ? name(g.v) : ""]; }));
    };
    // Set up for 50/30/20 (the default), its categories are needs and wants, as on desktop.
    const fifty = await groups();
    expect([fifty.Rent, fifty.Groceries, fifty["Dining out"], fifty.Hobbies, fifty.Paycheck, fifty["Emergency fund"]]).toEqual(["Needs", "Needs", "Wants", "Wants", "Income", "Savings & Debt"]);
    // You moved one category yourself: the tune-up says it keeps your choice unless you accept the change.
    const schema = await api.db.getSchema({ id: categoriesDb.id });
    const group = schema.properties.find((p) => p.role === "cat.group")!;
    const r = await api.db.query({ databaseId: categoriesDb.id, window: { offset: 0, limit: 100 }, reqId: 1 });
    const travel = ("rows" in r ? r.rows : []).find((row) => { const t = row.values[schema.database.primaryPropId]; return t?.t === "text" && t.v.map((x) => x.text).join("") === "Travel"; })!;
    await api.db.rowsUpdate({ updates: [{ id: travel.id, values: { [group.id]: { t: "select", v: "needs" } } }] });

    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: { method: "zero_based" } });
    const rowKeys = diff.update.filter((u) => u.key.startsWith("categories.row:"));
    // As Rust: the hub, then one update per category the method regroups ("16 rows in Categories" on desktop).
    expect(diff.update.filter((u) => !u.key.includes(".row:")).map((u) => u.key)).toEqual(["hq"]);
    expect(rowKeys.filter((u) => !u.conflict)).toHaveLength(16);
    expect(rowKeys.filter((u) => u.conflict).map((u) => u.key)).toEqual(["categories.row:Travel"]);
    expect(shape(diff.add).map(([k, t]) => [k, t])).toEqual([["page", "How your budget works"]]);
    expect(shape(diff.remove).map(([k, t]) => [k, t])).toEqual([["page", "How your budget works"]]);
    const plan = await api.lifeapp.preview({ appId: "money-hq", answers: { method: "zero_based" }, mode: "guided", disabledKeys: [] });
    expect(tuneupLines(diff, plan).map((l) => `${l.tag}:${l.title}`)).toEqual(["update:Money", "update:16 rows in Categories", "conflict:A row in Categories", "replace:How your budget works"]);
    expect(tuneupRows(diff, plan)).toEqual(["Updated Money and 16 rows in Categories", "Kept your edits to a row in Categories", "Replaced How your budget works"]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { method: "zero_based" }, acceptConflicts: [] })).result;
    const zb = await groups();
    expect([zb.Rent, zb.Groceries, zb["Dining out"], zb.Hobbies, zb.Paycheck, zb["Emergency fund"], zb.Travel]).toEqual(["Bills", "Everyday", "Everyday", "Fun", "Income", "Savings & Debt", "Needs"]);
    // The preview's budget follows the method, as the answers do on desktop.
    const month = await api.finance.budgetMonth({ instanceId, month: new Date().toISOString().slice(0, 7) });
    expect(month.method).toBe("zero_based");
    // Nothing left to regroup but the row you changed; back to 50/30/20 regroups the rest again.
    expect((await api.lifeapp.tuneupPreview({ instanceId, answers: { method: "zero_based" } })).update.filter((u) => u.key.includes(".row:"))).toEqual([]);
    const back = await api.lifeapp.tuneupPreview({ instanceId, answers: { method: "fifty_thirty_twenty" } });
    expect(back.update.filter((u) => u.key.includes(".row:") && !u.conflict)).toHaveLength(16);
  });

  test("Taxes: US-only deduction categories go when leaving the US (one in use stays) and come back", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "tax-organizer", answers: US, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const deductions = async () => (await api.workspace.open({ id: ws.id })).pages.find((p) => p.appInstanceId === instanceId && p.title.endsWith("Deductions & credits") && !p.deletedAt)!;
    const categories = async () => {
      const schema = await api.db.getSchema({ id: (await deductions()).id });
      const p = schema.properties.find((x) => x.role === "taxded.category")!;
      return (p.config.options as { id: string; name: string }[]).map((o) => o.name);
    };
    expect(await categories()).toHaveLength(11);
    // One deduction logged as an HSA contribution.
    const db = await deductions();
    const schema = await api.db.getSchema({ id: db.id });
    const cat = schema.properties.find((x) => x.role === "taxded.category")!;
    await api.db.rowCreate({ databaseId: db.id, values: { [schema.database.primaryPropId]: { t: "text", v: [{ text: "HSA top-up" }] }, [cat.id]: { t: "select", v: "hsa" } } });

    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: CA });
    expect(shape((diff.remove ?? []).filter((i) => i.kind === "option"))).toEqual([
      ["option", "State & local taxes", "deductions"],
      ["option", "Traditional IRA contribution", "deductions"],
    ]);
    expect(shape((diff.stay ?? []).filter((i) => i.kind === "option"))).toEqual([["option", "HSA contribution", "deductions"]]);
    // As Rust: the hub and the database whose choices change are brought up to date.
    expect(diff.update.map((u) => u.key).sort()).toEqual(["deductions", "hub"]);
    expect(tuneupLines(diff, null).filter((l) => l.title.includes("choice")).map((l) => `${l.tag}:${l.title}`)).toEqual([
      "delete:State & local taxes and Traditional IRA contribution (choices)",
      "stay:HSA contribution (a choice)",
    ]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: CA, acceptConflicts: [] })).result;
    const after = await categories();
    expect(after).toContain("HSA contribution");
    expect(after).not.toContain("State & local taxes");
    expect(after).not.toContain("Traditional IRA contribution");

    const back = await api.lifeapp.tuneupPreview({ instanceId, answers: US });
    expect(shape((back.add as { kind: string; title: string; parentKey?: string }[]).filter((i) => i.kind === "option")).map(([, t]) => t)).toEqual(["State & local taxes", "Traditional IRA contribution"]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: US, acceptConflicts: [] })).result;
    expect(await categories()).toEqual(["Charitable gifts", "Medical & dental", "State & local taxes", "Mortgage interest", "Home office", "Business expense", "Education", "Childcare", "HSA contribution", "Traditional IRA contribution", "Other"]);
  });

  test("Taxes outside the US: only generic categories, no Estimated payments, sample rows without US forms (r3-x-taxseed)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const before = new Set((await api.workspace.open({ id: ws.id })).pages.map((p) => p.id));
    const { instanceId } = await (await api.lifeapp.install({ appId: "tax-organizer", answers: CA, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result;
    const made = (await api.workspace.open({ id: ws.id })).pages.filter((p) => !before.has(p.id) && p.appInstanceId === instanceId && !p.deletedAt);
    const dbs = made.filter((p) => p.kind === "database").map((p) => p.title).sort();
    expect(dbs).toEqual(["Deadlines", "Deductions & credits", "Document checklist"]);
    const ded = made.find((p) => p.title === "Deductions & credits")!;
    const schema = await api.db.getSchema({ id: ded.id });
    const names = (schema.properties.find((x) => x.role === "taxded.category")!.config.options as { name: string }[]).map((o) => o.name);
    expect(names).toEqual(["Charitable gifts", "Medical & dental", "Mortgage interest", "Home office", "Business expense", "Education", "Childcare", "Other"]);
    const titles = async (id: string) => {
      const s = await api.db.getSchema({ id });
      const r = await api.db.query({ databaseId: id, window: { offset: 0, limit: 50 }, reqId: 1 });
      return "rows" in r ? r.rows.map((row) => { const v = row.values[s.database.primaryPropId]; return v?.t === "text" ? v.v.map((x) => x.text).join("") : ""; }) : [];
    };
    const all = [...(await titles(made.find((p) => p.title === "Document checklist")!.id)), ...(await titles(ded.id)), ...(await titles(made.find((p) => p.title === "Deadlines")!.id))];
    for (const us of ["W-2", "1099", "HSA", "IRS", "Form "]) expect(all.filter((t) => t.includes(us)), us).toEqual([]);
    expect(all).toEqual(expect.arrayContaining(["Last year's tax return", "Bank interest statement", "Laptop for client work", "Property tax installment"]));
  });

  test("Taxes for another country (no country code) is the same Generic organizer, as on desktop", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "tax-organizer", answers: { jurisdiction: { country: "OTHER", year: 2026 }, income: ["employment"] }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const made = (await api.workspace.open({ id: ws.id })).pages.filter((p) => p.appInstanceId === instanceId && !p.deletedAt);
    expect(made.filter((p) => p.kind === "database").map((p) => p.title).sort()).toEqual(["Deadlines", "Deductions & credits", "Document checklist"]);
    const ded = made.find((p) => p.title === "Deductions & credits")!;
    const schema = await api.db.getSchema({ id: ded.id });
    expect((schema.properties.find((x) => x.role === "taxded.category")!.config.options as { name: string }[]).map((o) => o.name)).toEqual(["Charitable gifts", "Medical & dental", "Mortgage interest", "Home office", "Business expense", "Education", "Childcare", "Other"]);
  });
});
