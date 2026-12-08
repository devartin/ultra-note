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

  test("rows the answers make: a new habit, area, tax form or payment period is a row to add, one taken away stays when linked", { timeout: 60_000 }, async () => {
    // As crates/emp-store/tests/apps_round3.rs `tune_up_rows_the_answers_make`.
    const { api, ws } = await fresh();
    const pick = [{ name: "Walk 8k steps", type: "count", schedule: "daily", target: 8000, unit: "steps" }];
    const h = (await (await api.lifeapp.install({ appId: "habits", answers: { pick }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const more = await api.lifeapp.tuneupPreview({ instanceId: h, answers: { pick: [...pick, { name: "Read 20 pages", type: "check", schedule: "daily" }] } });
    expect(shape(more.add)).toEqual([["row", "Read 20 pages", "habits"]]);
    expect(more.update).toEqual([]);
    expect(tuneupLines(more, null).map((l) => `${l.tag}:${l.title}`)).toEqual(["add:Read 20 pages"]);
    const none = await api.lifeapp.tuneupPreview({ instanceId: h, answers: { pick: [] } });
    expect([none.update, none.remove ?? []]).toEqual([[], []]);
    expect(shape(none.stay)).toEqual([["row", "Walk 8k steps", "habits"]]);
    await (await api.lifeapp.tuneupApply({ instanceId: h, answers: { pick: [...pick, { name: "Read 20 pages", type: "check", schedule: "daily" }] }, acceptConflicts: [] })).result;
    expect((await api.lifeapp.tuneupPreview({ instanceId: h, answers: { pick: [...pick, { name: "Read 20 pages", type: "check", schedule: "daily" }] } })).add).toEqual([]);

    const l = (await (await api.lifeapp.install({ appId: "life-os", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const areas = await api.lifeapp.tuneupPreview({ instanceId: l, answers: { areas: ["work", "health", "learning"] } });
    expect(shape(areas.add)).toEqual([["row", "Learning", "areas"]]);
    expect(areas.update).toEqual([]);
    expect(shape(areas.stay)).toEqual([["row", "Home", "areas"]]);

    const t = (await (await api.lifeapp.install({ appId: "tax-organizer", answers: US, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const se = await api.lifeapp.tuneupPreview({ instanceId: t, answers: { income: ["employment", "self_employment"] } });
    expect(se.update.map((u) => u.key)).toEqual([]);
    expect(shape(se.add).filter(([k]) => k === "row")).toEqual([
      ["row", "1099-NEC", "documents"],
      ["row", "1099-K", "documents"],
      ["row", "Q1", "estimates"],
      ["row", "Q2", "estimates"],
      ["row", "Q3", "estimates"],
      ["row", "Q4", "estimates"],
    ]);
    expect(shape(se.add).filter(([k]) => k === "database").map(([, title]) => title)).toEqual(["Mileage log"]);
    await (await api.lifeapp.tuneupApply({ instanceId: t, answers: { income: ["employment", "self_employment"] }, acceptConflicts: [] })).result;
    // Applied: the forms and periods are there, and nothing is left to add.
    const after = await api.lifeapp.tuneupPreview({ instanceId: t, answers: { income: ["employment", "self_employment"] } });
    expect(after.add.filter((a) => (a as { kind: string }).kind === "row")).toEqual([]);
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

/**
 * Round 3 review of the browser preview (r3-apps#1/#2): the rows the answers make are found by their key, as Rust finds
 * them by template (crates/emp-store/tests/apps_round3.rs `tune_up_money_rows_and_renamed_rows`), so a row you renamed
 * is still listed, two rows with one title never make two identical lines or two children with one key, a new area is
 * written as setup writes it, and the review and what a tune-up does always agree.
 */
describe("tune-up rows by key (apps round 3 review)", () => {
  const shape = (items: { kind: string; title: string; parentKey?: string }[] | undefined) => (items ?? []).map((i) => [i.kind, i.title, i.parentKey ?? null]);
  type Api = Awaited<ReturnType<typeof fresh>>["api"];
  const dbOf = async (api: Api, wsId: string, instanceId: string, title: string) => (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title.replace(/^Tax \d{4} · /, "") === title)!;
  const rowsOf = async (api: Api, dbId: string) => {
    const schema = await api.db.getSchema({ id: dbId });
    const r = await api.db.query({ databaseId: dbId, window: { offset: 0, limit: 200 }, reqId: 1 });
    return ("rows" in r ? r.rows : []).map((row) => { const v = row.values[schema.database.primaryPropId]; return { id: row.id, title: v?.t === "text" ? v.v.map((x) => x.text).join("") : "", icon: row.icon, values: row.values }; });
  };
  const rename = async (api: Api, dbId: string, rowId: string, title: string) => {
    const schema = await api.db.getSchema({ id: dbId });
    await api.db.rowsUpdate({ updates: [{ id: rowId, values: { [schema.database.primaryPropId]: { t: "text", v: [{ text: title }] } } }] });
  };

  test("a renamed form stays under its new name; your own row of the same name is yours and not listed", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "tax-organizer", answers: US, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const docs = await dbOf(api, ws.id, instanceId, "Document checklist");
    const w2 = (await rowsOf(api, docs.id)).find((r) => r.title === "W-2")!;
    await rename(api, docs.id, w2.id, "W-2 from Acme");
    const schema = await api.db.getSchema({ id: docs.id });
    // A second "W-2" of your own (the app made one; this one is yours).
    await api.db.rowCreate({ databaseId: docs.id, values: { [schema.database.primaryPropId]: { t: "text", v: [{ text: "W-2" }] } } });
    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: CA });
    // As desktop: "Stays W-2 from Acme in Document checklist".
    expect(shape(diff.stay).filter(([k]) => k === "row")).toEqual([["row", "W-2 from Acme", "documents"]]);
    expect((diff.remove ?? []).filter((i) => i.kind === "row" && i.parentKey === "documents")).toEqual([]);
    const lines = tuneupLines(diff, null);
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: CA, acceptConflicts: [] })).result;
    expect((await rowsOf(api, docs.id)).map((r) => r.title).filter((t) => t.startsWith("W-2")).sort()).toEqual(["W-2", "W-2 from Acme"]);
  });

  test("demo: two edited 1099-NEC rows make no repeated line and no repeated key", { timeout: 60_000 }, async () => {
    const { api } = await mockApi({ seed: "demo" });
    const [ws] = await api.workspace.list();
    const tax = (await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.appId === "tax-organizer")!;
    const docs = await dbOf(api, ws.id, tax.id, "Document checklist");
    const schema = await api.db.getSchema({ id: docs.id });
    const notes = schema.properties.find((p) => p.role === "taxdoc.notes")!;
    const nec = (await rowsOf(api, docs.id)).filter((r) => r.title === "1099-NEC");
    expect(nec).toHaveLength(2);
    await api.db.rowsUpdate({ updates: nec.map((r) => ({ id: r.id, values: { [notes.id]: { t: "text", v: [{ text: "checked" }] } } })) });
    const diff = await api.lifeapp.tuneupPreview({ instanceId: tax.id, answers: CA });
    const plan = await api.lifeapp.preview({ appId: "tax-organizer", answers: CA, mode: "guided", disabledKeys: [] });
    const lines = tuneupLines(diff, plan);
    expect(new Set(lines.map((l) => l.key)).size, JSON.stringify(lines)).toBe(lines.length);
    expect(new Set(lines.map((l) => `${l.tag}:${l.title}`)).size, JSON.stringify(lines)).toBe(lines.length);
    // One of the two is the answers' 1099-NEC (the demo set up with sample data: the first sample row of that name is
    // the answers' row), edited, so it stays and is listed once; the other is a sample row, which a tune-up leaves alone.
    expect(shape((diff.stay ?? []).filter((i) => i.title === "1099-NEC"))).toEqual([["row", "1099-NEC", "documents"]]);
  });

  test("two rows that stay under one name read as one line with their count", () => {
    const row = (key: string, title: string) => ({ key, kind: "row", title, parentKey: "documents", optional: false, enabled: true });
    const diff = { add: [], update: [], keep: [], remove: [], stay: [row("documents.row:a", "1099-NEC"), row("documents.row:b", "1099-NEC"), row("documents.row:b", "W-2")] };
    const lines = tuneupLines(diff as never, { items: [{ key: "documents", kind: "database", title: "Document checklist", optional: false, enabled: true }] } as never);
    expect(lines.map((l) => l.title)).toEqual(["2 rows named “1099-NEC” in Document checklist", "W-2 in Document checklist"]);
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
  });

  test("Tasks: a new area is 'Learning' with its icon, made once; off it stays, on again adds nothing", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "life-os", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const areas = await dbOf(api, ws.id, instanceId, "Areas");
    const titles = async () => (await rowsOf(api, areas.id)).map((r) => r.title);
    expect(await titles()).toEqual(["Work", "Health", "Home"]);
    const on = { areas: ["work", "health", "home", "learning"] };
    const off = { areas: ["work", "health", "home"] };
    const add = await api.lifeapp.tuneupPreview({ instanceId, answers: on });
    expect(shape(add.add)).toEqual([["row", "Learning", "areas"]]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: on, acceptConflicts: [] })).result;
    expect(await titles()).toEqual(["Work", "Health", "Home", "Learning"]);
    expect((await rowsOf(api, areas.id)).find((r) => r.title === "Learning")!.icon).toEqual({ t: "lucide", v: "library" });
    // Tasks' lists relate to Areas, so an area the answers drop stays (as on desktop) and is listed.
    const drop = await api.lifeapp.tuneupPreview({ instanceId, answers: off });
    expect(shape(drop.stay)).toEqual([["row", "Learning", "areas"]]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: off, acceptConflicts: [] })).result;
    const again = await api.lifeapp.tuneupPreview({ instanceId, answers: on });
    expect(again.add).toEqual([]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: on, acceptConflicts: [] })).result;
    expect(await titles()).toEqual(["Work", "Health", "Home", "Learning"]);
  });

  test("Tasks set up with Learning: off then on lists nothing to add and makes no second area", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const on = { areas: ["work", "health", "home", "learning"] };
    const { instanceId } = await (await api.lifeapp.install({ appId: "life-os", answers: on, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const areas = await dbOf(api, ws.id, instanceId, "Areas");
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { areas: ["work", "health", "home"] }, acceptConflicts: [] })).result;
    expect((await api.lifeapp.tuneupPreview({ instanceId, answers: on })).add).toEqual([]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: on, acceptConflicts: [] })).result;
    expect((await rowsOf(api, areas.id)).map((r) => r.title)).toEqual(["Work", "Health", "Home", "Learning"]);
  });

  test("Habits: a renamed habit stays under its new name", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const pick = [{ name: "Walk 8k steps", type: "count", schedule: "daily", target: 8000, unit: "steps" }];
    const { instanceId } = await (await api.lifeapp.install({ appId: "habits", answers: { pick }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const habits = await dbOf(api, ws.id, instanceId, "Habits");
    const walk = (await rowsOf(api, habits.id)).find((r) => r.title === "Walk 8k steps")!;
    await rename(api, habits.id, walk.id, "Walk 10k steps");
    const none = await api.lifeapp.tuneupPreview({ instanceId, answers: { pick: [] } });
    expect(shape(none.stay)).toEqual([["row", "Walk 10k steps", "habits"]]);
  });

  test("Money: setup makes your accounts and the emergency fund; a tune-up lists accounts, bills and goals row by row", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const { instanceId } = await (await api.lifeapp.install({ appId: "money-hq", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const accounts = await dbOf(api, ws.id, instanceId, "Accounts");
    const goals = await dbOf(api, ws.id, instanceId, "Goals");
    const recurring = await dbOf(api, ws.id, instanceId, "Recurring");
    // money-hq.json's default account and the emergency fund, as on desktop.
    expect((await rowsOf(api, accounts.id)).map((r) => r.title)).toEqual(["Checking"]);
    expect((await rowsOf(api, goals.id)).map((r) => r.title)).toEqual(["Emergency fund"]);
    const two = [{ name: "Checking", type: "checking", balance: 0, onBudget: true }, { name: "Savings", type: "savings", balance: 500, onBudget: true }];
    const more = await api.lifeapp.tuneupPreview({ instanceId, answers: { accounts: two } });
    expect(shape(more.add)).toEqual([["row", "Savings", "accounts"]]);
    expect(more.update).toEqual([]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { accounts: two }, acceptConflicts: [] })).result;
    expect((await rowsOf(api, accounts.id)).map((r) => r.title)).toEqual(["Checking", "Savings"]);
    const ledger = await api.finance.ledger({ instanceId });
    expect(ledger.accounts.find((a) => a.name === "Savings")?.type).toBe("savings");
    // Transactions relate to Accounts: an account the answers drop stays, as on desktop.
    const fewer = await api.lifeapp.tuneupPreview({ instanceId, answers: { accounts: [two[1]] } });
    expect(shape(fewer.stay)).toEqual([["row", "Checking", "accounts"]]);
    expect(fewer.remove ?? []).toEqual([]);
    const extras = { bills: [{ name: "Internet", amount: 60 }], goals: [{ name: "Vacation", target: 2000 }] };
    const bill = await api.lifeapp.tuneupPreview({ instanceId, answers: extras });
    expect(shape(bill.add)).toEqual([["row", "Internet", "recurring"], ["row", "Vacation", "goals"]]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: extras, acceptConflicts: [] })).result;
    expect((await rowsOf(api, recurring.id)).map((r) => r.title)).toEqual(["Internet"]);
    expect((await rowsOf(api, goals.id)).map((r) => r.title)).toEqual(["Emergency fund", "Vacation"]);
    // Nothing relates to Recurring or Goals: unchanged ones the answers drop are deleted.
    const gone = await api.lifeapp.tuneupPreview({ instanceId, answers: { bills: [], goals: [] } });
    expect(shape(gone.remove)).toEqual([["row", "Internet", "recurring"], ["row", "Vacation", "goals"]]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { bills: [], goals: [] }, acceptConflicts: [] })).result;
    expect((await rowsOf(api, recurring.id)).map((r) => r.title)).toEqual([]);
    expect((await rowsOf(api, goals.id)).map((r) => r.title)).toEqual(["Emergency fund"]);
  });
});

/**
 * Apps round 3 review #2: an app set up with sample data (the demo, or "Add sample data" in the wizard) has the rows its
 * answers make, as desktop always makes them; the preview's sample sets already hold rows of some of those names (the
 * emergency fund, a W-2, Q1), and such a row is the answer row. A tune-up with nothing changed lists nothing and makes
 * no second row, and removing the sample data leaves the answers' rows (crates/emp-store/tests/apps_round3.rs).
 */
describe("set up with sample data (apps round 3 review #2)", () => {
  type Api = Awaited<ReturnType<typeof fresh>>["api"];
  type Item = { kind: string; title: string; parentKey?: string };
  const shape = (items: Item[] | undefined) => (items ?? []).map((i) => `${i.kind}:${i.parentKey ?? ""}:${i.title}`);
  const dbOf = async (api: Api, wsId: string, instanceId: string, title: string) => (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title.replace(/^Tax \d{4} · /, "") === title)!;
  const titles = async (api: Api, dbId: string) => {
    const schema = await api.db.getSchema({ id: dbId });
    const r = await api.db.query({ databaseId: dbId, window: { offset: 0, limit: 500 }, reqId: 1 });
    return ("rows" in r ? r.rows : []).map((row) => { const v = row.values[schema.database.primaryPropId]; return v?.t === "text" ? v.v.map((x) => x.text).join("") : ""; });
  };
  const nothing = async (api: Api, instanceId: string, label: string) => {
    const d = await api.lifeapp.tuneupPreview({ instanceId, answers: {} });
    expect({ label, add: shape(d.add), update: d.update, remove: shape(d.remove), stay: shape(d.stay) }).toEqual({ label, add: [], update: [], remove: [], stay: [] });
  };

  test("demo: a tune-up with nothing changed lists nothing for any app, and applying it makes no second row", { timeout: 60_000 }, async () => {
    const { api } = await mockApi({ seed: "demo" });
    const [ws] = await api.workspace.list();
    const insts = await api.lifeapp.instances({ workspaceId: ws.id });
    expect(insts.map((i) => i.appId).sort()).toEqual(["habits", "life-os", "money-hq", "portfolio", "spreadsheet-studio", "tax-organizer"]);
    for (const inst of insts) await nothing(api, inst.id, inst.appId);
    const money = insts.find((i) => i.appId === "money-hq")!.id;
    const tax = insts.find((i) => i.appId === "tax-organizer")!.id;
    const tables: [string, string][] = [[money, "Accounts"], [money, "Goals"], [money, "Recurring"], [tax, "Document checklist"], [tax, "Estimated payments"]];
    const snapshot = async () => Promise.all(tables.map(async ([inst, t]) => [t, (await titles(api, (await dbOf(api, ws.id, inst, t)).id)).sort()] as const));
    const before = await snapshot();
    expect(Object.fromEntries(before)["Goals"].filter((t) => t === "Emergency fund")).toHaveLength(1);
    expect(Object.fromEntries(before)["Estimated payments"]).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    for (const id of [money, tax]) await (await api.lifeapp.tuneupApply({ instanceId: id, answers: {}, acceptConflicts: [] })).result;
    expect(await snapshot()).toEqual(before);
  });

  test("the wizard's sample data: the answers' rows are made once, nothing changed lists nothing, removing the sample data leaves them", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const accounts = (await dbOf(api, ws.id, money, "Accounts")).id;
    const goals = (await dbOf(api, ws.id, money, "Goals")).id;
    // As on desktop: money-hq.json's default account and the emergency fund next to the sample accounts and goals.
    expect((await titles(api, accounts)).filter((t) => t === "Checking")).toHaveLength(1);
    expect((await titles(api, accounts)).length).toBeGreaterThan(1);
    expect((await titles(api, goals)).filter((t) => t === "Emergency fund")).toHaveLength(1);
    await nothing(api, money, "money-hq with sample data");

    const tax = (await (await api.lifeapp.install({ appId: "tax-organizer", answers: US, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const docs = (await dbOf(api, ws.id, tax, "Document checklist")).id;
    expect((await titles(api, docs)).filter((t) => t === "W-2" || t === "Last year's tax return").sort()).toEqual(["Last year's tax return", "W-2"]);
    await nothing(api, tax, "tax-organizer with sample data");
    // Self-employment adds its forms and payment periods, as desktop lists them.
    const se = await api.lifeapp.tuneupPreview({ instanceId: tax, answers: { ...US, income: ["employment", "self_employment"] } });
    expect(shape(se.add).filter((l) => l.startsWith("row:"))).toEqual(["row:documents:1099-NEC", "row:documents:1099-K", "row:estimates:Q1", "row:estimates:Q2", "row:estimates:Q3", "row:estimates:Q4"]);

    // "Remove sample data" leaves the rows the answers made, as on desktop.
    for (const id of [money, tax]) await api.lifeapp.sampleData({ instanceId: id, on: false });
    expect(await titles(api, goals)).toEqual(["Emergency fund"]);
    expect(await titles(api, accounts)).toContain("Checking");
    expect(await titles(api, docs)).toEqual(["W-2", "Last year's tax return"]);
    await nothing(api, money, "money-hq after removing the sample data");
    await nothing(api, tax, "tax-organizer after removing the sample data");
  });

  test("Money: a scheduled bill nobody touched goes when the answers drop it, one you changed stays, as desktop", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const bills = [{ name: "Phone", amount: 40, schedule: "FREQ=MONTHLY;BYMONTHDAY=1" }, { name: "Rent", amount: 1500, schedule: "FREQ=MONTHLY;BYMONTHDAY=1" }];
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers: { bills }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const recurring = (await dbOf(api, ws.id, money, "Recurring")).id;
    expect(await titles(api, recurring)).toEqual(["Phone", "Rent"]);
    const schema = await api.db.getSchema({ id: recurring });
    const amount = schema.properties.find((p) => p.role === "rec.amount")!;
    const r = await api.db.query({ databaseId: recurring, window: { offset: 0, limit: 10 }, reqId: 1 });
    const rent = ("rows" in r ? r.rows : []).find((row) => { const v = row.values[schema.database.primaryPropId]; return v?.t === "text" && v.v[0]?.text === "Rent"; })!;
    await api.db.rowsUpdate({ updates: [{ id: rent.id, values: { [amount.id]: { t: "money", v: "1550.00", cur: "USD" } } }] });
    const d = await api.lifeapp.tuneupPreview({ instanceId: money, answers: { bills: [] } });
    expect(shape(d.remove).filter((l) => l.startsWith("row:"))).toEqual(["row:recurring:Phone"]);
    expect(shape(d.stay).filter((l) => l.startsWith("row:"))).toEqual(["row:recurring:Rent"]);
    expect(shape(d.remove).some((l) => l.startsWith("reminder:"))).toBe(true);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: { bills: [] }, acceptConflicts: [] })).result;
    expect(await titles(api, recurring)).toEqual(["Rent"]);
  });
});
