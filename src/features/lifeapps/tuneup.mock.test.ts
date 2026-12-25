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
    expect(await rowHits("wage statement")).toEqual([]);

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
    expect(await rowHits("wage statement")).toEqual(["Your wage statement (W-2) from your employer is due"]);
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
    expect([fifty["Rent / Mortgage"], fifty.Groceries, fifty["Dining out"], fifty.Entertainment, fifty.Paycheck, fifty["Emergency fund"]]).toEqual(["Needs", "Needs", "Wants", "Wants", "Income", "Savings & Debt"]);
    // You moved one category yourself: the tune-up says it keeps your choice unless you accept the change.
    const schema = await api.db.getSchema({ id: categoriesDb.id });
    const group = schema.properties.find((p) => p.role === "cat.group")!;
    const r = await api.db.query({ databaseId: categoriesDb.id, window: { offset: 0, limit: 100 }, reqId: 1 });
    const travel = ("rows" in r ? r.rows : []).find((row) => { const t = row.values[schema.database.primaryPropId]; return t?.t === "text" && t.v.map((x) => x.text).join("") === "Travel"; })!;
    await api.db.rowsUpdate({ updates: [{ id: travel.id, values: { [group.id]: { t: "select", v: "needs" } } }] });

    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: { method: "zero_based" } });
    const rowKeys = diff.update.filter((u) => u.key.startsWith("categories.row:"));
    // As Rust: the hub, then one update per category the method regroups (16 on desktop, one of them the one you moved).
    expect(diff.update.filter((u) => !u.key.includes(".row:")).map((u) => u.key)).toEqual(["hq"]);
    expect(rowKeys.filter((u) => !u.conflict)).toHaveLength(15);
    expect(rowKeys.filter((u) => u.conflict).map((u) => u.key)).toEqual(["categories.row:Travel"]);
    expect(shape(diff.add).map(([k, t]) => [k, t])).toEqual([["page", "How your budget works"]]);
    expect(shape(diff.remove).map(([k, t]) => [k, t])).toEqual([["page", "How your budget works"]]);
    const plan = await api.lifeapp.preview({ appId: "money-hq", answers: { method: "zero_based" }, mode: "guided", disabledKeys: [] });
    expect(tuneupLines(diff, plan).map((l) => `${l.tag}:${l.title}`)).toEqual(["update:Money", "update:15 rows in Categories", "conflict:A row in Categories", "replace:How your budget works"]);
    expect(tuneupRows(diff, plan)).toEqual(["Updated Money and 15 rows in Categories", "Kept your edits to a row in Categories", "Replaced How your budget works"]);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { method: "zero_based" }, acceptConflicts: [] })).result;
    const zb = await groups();
    expect([zb["Rent / Mortgage"], zb.Groceries, zb["Dining out"], zb.Entertainment, zb.Paycheck, zb["Emergency fund"], zb.Travel]).toEqual(["Bills", "Everyday", "Fun", "Fun", "Income", "Savings & Debt", "Needs"]);
    // The preview's budget follows the method, as the answers do on desktop.
    const month = await api.finance.budgetMonth({ instanceId, month: new Date().toISOString().slice(0, 7) });
    expect(month.method).toBe("zero_based");
    // Nothing left to regroup but the row you changed; back to 50/30/20 regroups the rest again.
    expect((await api.lifeapp.tuneupPreview({ instanceId, answers: { method: "zero_based" } })).update.filter((u) => u.key.includes(".row:"))).toEqual([]);
    const back = await api.lifeapp.tuneupPreview({ instanceId, answers: { method: "fifty_thirty_twenty" } });
    expect(back.update.filter((u) => u.key.includes(".row:") && !u.conflict)).toHaveLength(15);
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
    expect(all).toEqual(expect.arrayContaining(["Last year’s tax return", "Bank interest statement", "Laptop for client work", "Property tax installment"]));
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
    expect((await titles(api, docs)).filter((t) => t === "W-2" || t === "Last year’s tax return").sort()).toEqual(["Last year’s tax return", "W-2"]);
    await nothing(api, tax, "tax-organizer with sample data");
    // Self-employment adds its forms and payment periods, as desktop lists them.
    const se = await api.lifeapp.tuneupPreview({ instanceId: tax, answers: { ...US, income: ["employment", "self_employment"] } });
    expect(shape(se.add).filter((l) => l.startsWith("row:"))).toEqual(["row:documents:1099-NEC", "row:documents:1099-K", "row:estimates:Q1", "row:estimates:Q2", "row:estimates:Q3", "row:estimates:Q4"]);

    // "Remove sample data" leaves the rows the answers made, as on desktop.
    for (const id of [money, tax]) await api.lifeapp.sampleData({ instanceId: id, on: false });
    expect(await titles(api, goals)).toEqual(["Emergency fund"]);
    expect(await titles(api, accounts)).toContain("Checking");
    expect(await titles(api, docs)).toEqual(["W-2", "Last year’s tax return"]);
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

/**
 * Apps round 4 (r4-apps#1/#2/#3): the browser preview does with your answers exactly what desktop does. With sample
 * data, the rows your answers make hold your values (a sample row of the same name never stands in for them) and are
 * all that is left after "Remove sample data"; a tune-up that changes only a value of such a row (a bill's amount,
 * the emergency fund's months, an account's balance, a habit's target) lists that row and brings it up to date, a row
 * you edited being a conflict kept unless accepted; and the demo stores the answers it was set up with. The expected
 * keys and values are desktop's (crates/emp-store/src/repo/lifeapps.rs `diff`/`apply`, probed on the desktop build).
 */
describe("your answers, as desktop writes them (apps round 4)", () => {
  type Api = Awaited<ReturnType<typeof fresh>>["api"];
  type Cell = { t: string; v?: unknown; cur?: string };
  const dbOf = async (api: Api, wsId: string, instanceId: string, title: string) => (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title.replace(/^Tax \d{4} · /, "") === title)!;
  /** Each row as { title: { role or name: plain value } }, in order. */
  const table = async (api: Api, dbId: string) => {
    const schema = await api.db.getSchema({ id: dbId });
    const r = await api.db.query({ databaseId: dbId, window: { offset: 0, limit: 500 }, reqId: 1 });
    const plain = (v: Cell | null | undefined): unknown => {
      if (!v) return null;
      if (v.t === "text") return (v.v as { text: string }[]).map((x) => x.text).join("");
      if (v.t === "money") return Number(v.v);
      if (v.t === "date") return (v.v as { start: string } | null)?.start ?? null;
      return v.v ?? null;
    };
    return ("rows" in r ? r.rows : []).map((row) => {
      const out: Record<string, unknown> = { id: row.id, sample: !!(row as { sample?: boolean }).sample };
      for (const p of schema.properties) {
        const v = plain(row.values[p.id] as Cell | undefined);
        if (v !== null && v !== "") out[p.role || p.name] = v;
      }
      out.title = plain(row.values[schema.database.primaryPropId] as Cell | undefined);
      return out;
    });
  };
  const keys = (d: { update: { key: string; conflict: boolean }[] }) => d.update.map((u) => `${u.key}${u.conflict ? " (conflict)" : ""}`);

  test("r4-apps#1 Money with sample data: your account and emergency fund hold your values, and are what removing the sample data leaves", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const answers = { accounts: [{ name: "Everyday Checking", type: "checking", balance: 777, onBudget: true }], emergency: { current: 5000, months: 3, starter: 2000 } };
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const accounts = (await dbOf(api, ws.id, money, "Accounts")).id;
    const goals = (await dbOf(api, ws.id, money, "Goals")).id;
    // Desktop: Everyday Checking 777 (yours) next to the sample accounts, one of them also "Everyday Checking"; the
    // emergency fund 6000 target (3 months of 2000) with 5000 saved, next to the sample goals.
    const mine = (await table(api, accounts)).filter((r) => !r.sample);
    expect(mine.map((r) => [r.title, r["acct.opening"]])).toEqual([["Everyday Checking", 777]]);
    expect((await table(api, accounts)).filter((r) => r.sample).length).toBeGreaterThan(0);
    const ef = (await table(api, goals)).filter((r) => r.title === "Emergency fund");
    expect(ef.map((r) => [r.sample, r["goal.target"], r["goal.saved"]])).toEqual([[false, 6000, 5000]]);
    expect((await api.lifeapp.tuneupPreview({ instanceId: money, answers })).update).toEqual([]);

    await api.lifeapp.sampleData({ instanceId: money, on: false });
    // Desktop after "Remove sample data": only Everyday Checking 777 and the emergency fund 6000/5000.
    expect((await table(api, accounts)).map((r) => [r.title, r["acct.opening"]])).toEqual([["Everyday Checking", 777]]);
    expect((await table(api, goals)).map((r) => [r.title, r["goal.target"], r["goal.saved"]])).toEqual([["Emergency fund", 6000, 5000]]);
    const after = await api.lifeapp.tuneupPreview({ instanceId: money, answers });
    expect({ add: after.add, update: after.update, remove: after.remove ?? [], stay: after.stay ?? [] }).toEqual({ add: [], update: [], remove: [], stay: [] });
  });

  test("r4-apps#1 Taxes with sample data: the payment periods and forms your answers make, without the sample's payments, are what removing the sample data leaves", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const answers = { jurisdiction: { country: "US", year: 2026 }, income: ["employment", "self_employment"] };
    const tax = (await (await api.lifeapp.install({ appId: "tax-organizer", answers, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const est = (await dbOf(api, ws.id, tax, "Estimated payments")).id;
    const docs = (await dbOf(api, ws.id, tax, "Document checklist")).id;
    // Desktop: Q1-Q4 are the answers' rows only, due 2026-04-15, 06-15, 09-15 and 2027-01-15, nothing paid.
    const periods = async () => (await table(api, est)).map((r) => [r.title, r["taxpay.due"], r["taxpay.amount"] ?? null, r["taxpay.date"] ?? null, r.sample]);
    const desktop = [["Q1", "2026-04-15", null, null, false], ["Q2", "2026-06-15", null, null, false], ["Q3", "2026-09-15", null, null, false], ["Q4", "2027-01-15", null, null, false]];
    expect(await periods()).toEqual(desktop);
    // The forms the answers make, each once as yours, next to sample forms.
    const yours = async () => (await table(api, docs)).filter((r) => !r.sample).map((r) => r.title);
    expect(await yours()).toEqual(["W-2", "1099-NEC", "1099-K", "Last year’s tax return"]);
    expect((await table(api, docs)).some((r) => r.sample)).toBe(true);

    await api.lifeapp.sampleData({ instanceId: tax, on: false });
    expect(await periods()).toEqual(desktop);
    expect((await table(api, docs)).map((r) => r.title)).toEqual(["W-2", "1099-NEC", "1099-K", "Last year’s tax return"]);
    const after = await api.lifeapp.tuneupPreview({ instanceId: tax, answers });
    expect({ add: after.add, update: after.update, remove: after.remove ?? [], stay: after.stay ?? [] }).toEqual({ add: [], update: [], remove: [], stay: [] });
  });

  // parity-body.js / parity2-body.js on desktop: the update keys Rust lists and what its apply writes.
  const base = {
    bills: [{ name: "Phone", amount: 40, schedule: "FREQ=MONTHLY;BYMONTHDAY=1", autopay: false, account: "" }],
    goals: [{ name: "Car", target: 5000, priority: "medium" }],
    emergency: { current: 0, months: 6, starter: 1000 },
    accounts: [{ name: "Checking", type: "checking", balance: 100, onBudget: true }],
  };
  const moneyCases: { name: string; next: Record<string, unknown>; keys: string[]; lines: string[]; db: string; row: string; role: string; value: number }[] = [
    { name: "a bill's amount 40 to 45", next: { bills: [{ ...base.bills[0], amount: 45 }] }, keys: ["recurring.row:bill:Phone"], lines: ["update:A row in Recurring"], db: "Recurring", row: "Phone", role: "rec.amount", value: 45 },
    { name: "the emergency fund's months 6 to 3", next: { emergency: { ...base.emergency, months: 3 } }, keys: ["order", "ef_guide", "goals.row:emergency"], lines: ["update:Financial order of operations", "update:Your emergency fund", "update:A row in Goals"], db: "Goals", row: "Emergency fund", role: "goal.target", value: 3000 },
    { name: "an account's balance 100 to 250", next: { accounts: [{ ...base.accounts[0], balance: 250 }] }, keys: ["accounts.row:Checking"], lines: ["update:A row in Accounts"], db: "Accounts", row: "Checking", role: "acct.opening", value: 250 },
  ];
  for (const c of moneyCases) {
    test(`r4-apps#2 Money: ${c.name} lists that row, as desktop, and Apply writes it`, { timeout: 60_000 }, async () => {
      const { api, ws } = await fresh();
      const money = (await (await api.lifeapp.install({ appId: "money-hq", answers: base, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
      const next = { ...base, ...c.next };
      const diff = await api.lifeapp.tuneupPreview({ instanceId: money, answers: next });
      expect(keys(diff)).toEqual(c.keys);
      expect(diff.add).toEqual([]);
      const plan = await api.lifeapp.preview({ appId: "money-hq", answers: next, mode: "guided", disabledKeys: [] });
      expect(tuneupLines(diff, plan).map((l) => `${l.tag}:${l.title}`)).toEqual(c.lines);
      expect(tuneupRows(diff, plan)[0]).toMatch(/^Updated /);
      await (await api.lifeapp.tuneupApply({ instanceId: money, answers: next, acceptConflicts: [] })).result;
      const db = (await dbOf(api, ws.id, money, c.db)).id;
      expect((await table(api, db)).find((r) => r.title === c.row)?.[c.role]).toBe(c.value);
      // Brought up to date, the row is as the app made it: nothing more to list, and a later change is no conflict.
      expect((await api.lifeapp.tuneupPreview({ instanceId: money, answers: next })).update).toEqual([]);
      expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: base }))).toEqual(c.keys);
    });
  }

  test("r4-apps#2 Money: the emergency fund's pages read the new months after Apply, the old text kept as a version", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers: base, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const guide = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.appInstanceId === money && p.title === "Your emergency fund" && !p.deletedAt)!;
    const text = async () => JSON.stringify((await api.page.get({ id: guide.id })).doc);
    expect(await text()).toContain("6 months");
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: { ...base, emergency: { ...base.emergency, months: 3 } }, acceptConflicts: [] })).result;
    expect(await text()).toContain("3 months");
    expect(await text()).not.toContain("**6 months**");
  });

  test("r4-apps#2 Habits: a habit's target 8000 to 10000 lists that row, as desktop, and Apply writes it", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const pick = [{ name: "Walk 8k steps", type: "count", schedule: "daily", target: 8000, unit: "steps" }];
    const habits = (await (await api.lifeapp.install({ appId: "habits", answers: { pick }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const next = { pick: [{ ...pick[0], target: 10000 }] };
    const diff = await api.lifeapp.tuneupPreview({ instanceId: habits, answers: next });
    expect(keys(diff)).toEqual(["habits.row:Walk 8k steps"]);
    const plan = await api.lifeapp.preview({ appId: "habits", answers: next, mode: "guided", disabledKeys: [] });
    expect(tuneupLines(diff, plan).map((l) => `${l.tag}:${l.title}`)).toEqual(["update:A row in Habits"]);
    expect(tuneupRows(diff, plan)).toEqual(["Updated a row in Habits"]);
    await (await api.lifeapp.tuneupApply({ instanceId: habits, answers: next, acceptConflicts: [] })).result;
    const db = (await dbOf(api, ws.id, habits, "Habits")).id;
    const walk = (await table(api, db)).find((r) => r.title === "Walk 8k steps")!;
    expect(Object.entries(walk).find(([k]) => /target/i.test(k))?.[1]).toBe(10000);
  });

  test("r4-apps#2 a row you edited is a conflict: kept on Apply, overwritten only when accepted", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers: base, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const recurring = (await dbOf(api, ws.id, money, "Recurring")).id;
    const schema = await api.db.getSchema({ id: recurring });
    const amount = schema.properties.find((p) => p.role === "rec.amount")!;
    const phone = (await table(api, recurring)).find((r) => r.title === "Phone")!;
    await api.db.rowsUpdate({ updates: [{ id: phone.id as string, values: { [amount.id]: { t: "money", v: "42.00", cur: "USD" } } }] });
    const next = { ...base, bills: [{ ...base.bills[0], amount: 45 }] };
    const diff = await api.lifeapp.tuneupPreview({ instanceId: money, answers: next });
    expect(keys(diff)).toEqual(["recurring.row:bill:Phone (conflict)"]);
    const plan = await api.lifeapp.preview({ appId: "money-hq", answers: next, mode: "guided", disabledKeys: [] });
    expect(tuneupLines(diff, plan).map((l) => `${l.tag}:${l.title}`)).toEqual(["conflict:A row in Recurring"]);
    expect(tuneupRows(diff, plan)).toEqual(["Kept your edits to a row in Recurring"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: next, acceptConflicts: [] })).result;
    expect((await table(api, recurring)).find((r) => r.title === "Phone")?.["rec.amount"]).toBe(42);
    // Accepted, the answers' value replaces yours, as Rust overwrites an accepted conflict.
    const again = { ...base, bills: [{ ...base.bills[0], amount: 48 }] };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: again }))).toEqual(["recurring.row:bill:Phone (conflict)"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: again, acceptConflicts: ["recurring.row:bill:Phone"] })).result;
    expect((await table(api, recurring)).find((r) => r.title === "Phone")?.["rec.amount"]).toBe(48);
  });

  test("r4-apps#3 demo: every app's answers are stored as setup stores them, the Tune up from them lists nothing, and Taxes reads the same profile", { timeout: 60_000 }, async () => {
    const { api } = await mockApi({ seed: "demo" });
    const [ws] = await api.workspace.list();
    const { taxProfileFromAnswers } = await import("./taxProfile");
    for (const inst of await api.lifeapp.instances({ workspaceId: ws.id })) {
      const stored = (await api.kv.get({ ns: "ui.lifeapps", key: `answers:${inst.id}` })) as Record<string, unknown> | null;
      expect(stored, inst.appId).not.toBeNull();
      // What the wizard sends on Tune up (the stored answers): nothing to change.
      const d = await api.lifeapp.tuneupPreview({ instanceId: inst.id, answers: stored! });
      expect({ app: inst.appId, add: d.add, update: d.update, remove: d.remove ?? [], stay: d.stay ?? [] }).toEqual({ app: inst.appId, add: [], update: [], remove: [], stay: [] });
      if (inst.appId === "money-hq") expect((stored!.accounts as { name: string }[]).map((a) => a.name)).toContain("Everyday Checking");
      if (inst.appId === "tax-organizer") {
        // The Taxes hub lays the demo's own profile (`profile:<instance>`, r5-fin-seed) over these: they say what it
        // says, so no figure moves.
        const own = (await api.kv.get({ ns: "ui.tax", key: `profile:${inst.id}` })) as Record<string, unknown>;
        expect(await api.kv.get({ ns: "ui.tax", key: "profile" })).toBeNull();
        const fromSetup = taxProfileFromAnswers(stored!);
        for (const [k, v] of Object.entries(fromSetup)) if (k !== "country") expect([k, own[k]]).toEqual([k, v]);
        expect(fromSetup).toMatchObject({ filingStatus: "single", deductions: "auto", withheld: "15890", priorYearTax: "16420", priorYearAgi: "118300" });
      }
    }
  });
});

// review-fix4-apps rv2/rv3/rv4 and fix4-apps rv5 on desktop: the keys Rust lists, the reminders it moves, what it keeps
// for a conflict you declined, and the sample habits it makes next to yours.
describe("reminders, declined conflicts and sample habits, as desktop (apps round 4 review)", () => {
  type Api = Awaited<ReturnType<typeof fresh>>["api"];
  const keys = (d: { update: { key: string; conflict: boolean }[] }) => d.update.map((u) => `${u.key}${u.conflict ? " (conflict)" : ""}`).sort();
  const p2 = (n: number) => String(n).padStart(2, "0");
  // The reminders read in local time: the app sets them at a local hour (9 AM for a bill, the habit's own time).
  const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const time = (ms: number) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const rems = async (api: Api, word: string, at: (ms: number) => string = day) =>
    (await api.reminder.list({ from: 0, to: Number.MAX_SAFE_INTEGER })).filter((r) => r.text.includes(word) && !r.fired).map((r) => `${at(r.fireAt)} ${r.text}`).sort();
  /** Each row of the app's database `title` by name: the cells named in `names`, plainly, and whether it is sample data. */
  const cells = async (api: Api, wsId: string, instanceId: string, title: string, names: string[]) => {
    const db = (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title === title)!;
    const schema = await api.db.getSchema({ id: db.id });
    const r = await api.db.query({ databaseId: db.id, window: { offset: 0, limit: 500 }, reqId: 1 });
    const rows = "rows" in r ? r.rows : [];
    return rows
      .map((row) => {
        const out: (string | number | boolean | null)[] = [!!(row as { sample?: boolean }).sample];
        for (const n of names) {
          const p = schema.properties.find((x) => x.name === n);
          const v = (p ? row.values[p.id] : undefined) as { t: string; v?: unknown } | undefined;
          out.push(!v ? null : v.t === "text" ? (v.v as { text: string }[]).map((x) => x.text).join("") : v.t === "money" ? Number(v.v) : v.t === "date" ? ((v.v as { start: string } | null)?.start ?? null) : (v.v as string | number | boolean));
        }
        return out;
      })
      .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  };
  /** Check-ins per habit, "Floss (sample habit)" for a sample habit's, every one of them sample data here. */
  const checkIns = async (api: Api, wsId: string, instanceId: string) => {
    const pages = (await api.workspace.open({ id: wsId })).pages.filter((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt);
    const habits = new Map<string, string>();
    const hdb = pages.find((p) => p.title === "Habits")!;
    const hs = await api.db.getSchema({ id: hdb.id });
    const hq = await api.db.query({ databaseId: hdb.id, window: { offset: 0, limit: 500 }, reqId: 2 });
    for (const row of "rows" in hq ? hq.rows : []) {
      const v = row.values[hs.database.primaryPropId] as { v: { text: string }[] } | undefined;
      habits.set(row.id, `${(v?.v ?? []).map((x) => x.text).join("")}${(row as { sample?: boolean }).sample ? " (sample habit)" : ""}`);
    }
    const log = pages.find((p) => p.title === "Habit log")!;
    const ls = await api.db.getSchema({ id: log.id });
    const rel = ls.properties.find((p) => p.name === "Habit")!;
    const lq = await api.db.query({ databaseId: log.id, window: { offset: 0, limit: 500 }, reqId: 3 });
    const out: Record<string, number> = {};
    for (const row of "rows" in lq ? lq.rows : []) {
      const id = ((row.values[rel.id] as { v: string[] } | undefined)?.v ?? [])[0] ?? "";
      const k = `${habits.get(id) ?? "?"}${(row as { sample?: boolean }).sample ? "" : " (yours)"}`;
      out[k] = (out[k] ?? 0) + 1;
    }
    return out;
  };

  test("a bill's reminder days or schedule move its reminder, listed as desktop lists it (D1)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const base = { bills: [{ name: "Phone", amount: 40, schedule: "FREQ=MONTHLY;BYMONTHDAY=20", autopay: false, account: "" }], emergency: { current: 0, months: 6, starter: 1000 }, rituals: { billDays: 3 } };
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers: base, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    expect(await rems(api, "Phone")).toEqual(["2026-12-17 09:00 Phone is due in 3 days"]);
    const b5 = { ...base, rituals: { billDays: 5 } };
    const diff = await api.lifeapp.tuneupPreview({ instanceId: money, answers: b5 });
    // Desktop: ['recurring.row:bill:Phone', 'reminder:bill_reminders:0'] (the row's reminder days, and its reminder).
    expect(keys(diff)).toEqual(["recurring.row:bill:Phone", "reminder:bill_reminders:0"]);
    const plan = await api.lifeapp.preview({ appId: "money-hq", answers: b5, mode: "guided", disabledKeys: [] });
    expect(tuneupLines(diff, plan).map((l) => `${l.tag}:${l.title}`)).toEqual(["update:A row in Recurring", "update:Bill reminder"]);
    expect(tuneupRows(diff, plan)).toEqual(["Updated a row in Recurring", "Updated Bill reminder"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: b5, acceptConflicts: [] })).result;
    expect(await rems(api, "Phone")).toEqual(["2026-12-15 09:00 Phone is due in 5 days"]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: b5 }))).toEqual([]);
    const b6 = { ...b5, bills: [{ ...base.bills[0], schedule: "FREQ=MONTHLY;BYMONTHDAY=25" }] };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: b6 }))).toEqual(["recurring.row:bill:Phone", "reminder:bill_reminders:0"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: b6, acceptConflicts: [] })).result;
    expect(await rems(api, "Phone")).toEqual(["2026-12-20 09:00 Phone is due in 5 days"]);
    expect((await cells(api, ws.id, money, "Recurring", ["Name", "Reminder days"])).map((r) => r.slice(1))).toEqual([["Phone", 5]]);
  });

  test("a bill taken away takes its reminder away, and the bills after it move up a place (D1, rv5 ws9)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const answers = { bills: [{ name: "Phone", amount: 40, schedule: "FREQ=MONTHLY;BYMONTHDAY=20", autopay: false, account: "" }, { name: "Water", amount: 30, schedule: "FREQ=MONTHLY;BYMONTHDAY=10", autopay: false, account: "" }], rituals: { billDays: 3 } };
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const both = async () => [...(await rems(api, "Phone")), ...(await rems(api, "Water"))];
    expect(await both()).toEqual(["2026-12-17 09:00 Phone is due in 3 days", "2026-12-07 09:00 Water is due in 3 days"]);
    const onlyPhone = { ...answers, bills: [answers.bills[0]] };
    const gone = await api.lifeapp.tuneupPreview({ instanceId: money, answers: onlyPhone });
    expect(keys(gone)).toEqual([]);
    expect((gone.remove ?? []).map((i) => `${i.kind}:${i.key}:${i.parentKey ?? ""}`).sort()).toEqual(["reminder:reminder:bill_reminders:1:bill_reminders", "row:recurring.row:bill:Water:recurring"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: onlyPhone, acceptConflicts: [] })).result;
    expect(await both()).toEqual(["2026-12-17 09:00 Phone is due in 3 days"]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: onlyPhone }))).toEqual([]);
    // Back again, then the first bill taken away: Water's reminder is now the first, and is brought up to date.
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers, acceptConflicts: [] })).result;
    expect(await both()).toEqual(["2026-12-17 09:00 Phone is due in 3 days", "2026-12-07 09:00 Water is due in 3 days"]);
    const onlyWater = { ...answers, bills: [answers.bills[1]] };
    const first = await api.lifeapp.tuneupPreview({ instanceId: money, answers: onlyWater });
    expect(keys(first)).toEqual(["reminder:bill_reminders:0"]);
    expect((first.remove ?? []).map((i) => `${i.kind}:${i.title}`).sort()).toEqual(["reminder:Bill reminders", "row:Phone"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: onlyWater, acceptConflicts: [] })).result;
    expect(await both()).toEqual(["2026-12-07 09:00 Water is due in 3 days"]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: onlyWater }))).toEqual([]);
  });

  test("a habit's reminder time or two-minute version moves or rewrites its reminder (D1, rv4 ws8)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const pick = [{ name: "Stretch", type: "yes_no", schedule: "daily", reminder: "07:00", twoMinute: "Touch your toes" }];
    const h = (await (await api.lifeapp.install({ appId: "habits", answers: { pick }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    expect(await rems(api, "Stretch", time)).toEqual(["07:00 Stretch: Touch your toes"]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: { pick } }))).toEqual([]);
    const later = { pick: [{ ...pick[0], reminder: "08:30" }] };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: later }))).toEqual(["reminder:habit_reminders:0"]);
    const smaller = { pick: [{ ...pick[0], twoMinute: "One stretch" }] };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: smaller }))).toEqual(["habits.row:Stretch", "reminder:habit_reminders:0"]);
    await (await api.lifeapp.tuneupApply({ instanceId: h, answers: later, acceptConflicts: [] })).result;
    expect(await rems(api, "Stretch", time)).toEqual(["08:30 Stretch: Touch your toes"]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: later }))).toEqual([]);
    await (await api.lifeapp.tuneupApply({ instanceId: h, answers: { pick: [{ ...later.pick[0], twoMinute: "One stretch" }] }, acceptConflicts: [] })).result;
    expect(await rems(api, "Stretch", time)).toEqual(["08:30 Stretch: One stretch"]);
  });

  test("a conflict you declined is offered again, and accepting it later writes the answers' values (D2, rv3 ws7)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const answers = {
      accounts: [{ name: "Checking", type: "checking", balance: 100, onBudget: true }],
      bills: [
        { name: "Phone", amount: 40, schedule: "FREQ=MONTHLY;BYMONTHDAY=20", autopay: false, account: "Checking" },
        { name: "Water", amount: 30, schedule: "FREQ=MONTHLY;BYMONTHDAY=10", autopay: false, account: "Checking" },
      ],
    };
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const bills = async () => (await cells(api, ws.id, money, "Recurring", ["Name", "Amount", "Autopay"])).map((r) => r.slice(1));
    expect(await bills()).toEqual([["Phone", 40, false], ["Water", 30, false]]);
    const recurring = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.appInstanceId === money && p.title === "Recurring" && p.kind === "database")!;
    const schema = await api.db.getSchema({ id: recurring.id });
    const autopay = schema.properties.find((p) => p.name === "Autopay")!;
    const q = await api.db.query({ databaseId: recurring.id, window: { offset: 0, limit: 50 }, reqId: 4 });
    const phone = ("rows" in q ? q.rows : []).find((r) => JSON.stringify(r.values[schema.database.primaryPropId]).includes("Phone"))!;
    await api.db.rowsUpdate({ updates: [{ id: phone.id, values: { [autopay.id]: { t: "check", v: true } } }] });
    const a45 = { ...answers, bills: [{ ...answers.bills[0], amount: 45 }, answers.bills[1]] };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: { ...answers, bills: [answers.bills[0], { ...answers.bills[1], amount: 35 }] } }))).toEqual(["recurring.row:bill:Water"]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: a45 }))).toEqual(["recurring.row:bill:Phone (conflict)"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: a45, acceptConflicts: [] })).result;
    expect(await bills()).toEqual([["Phone", 40, true], ["Water", 30, false]]);
    // Desktop keeps what it last wrote to Phone (40, no autopay), so the same answers offer the change again.
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: a45 }))).toEqual(["recurring.row:bill:Phone (conflict)"]);
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers: a45, acceptConflicts: ["recurring.row:bill:Phone"] })).result;
    expect(await bills()).toEqual([["Phone", 45, false], ["Water", 30, false]]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: money, answers: a45 }))).toEqual([]);
  });

  test("Habits with sample data: separate sample habits next to yours, which start today and are what removal leaves (D3, rv3 ws6)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const pick = [
      { name: "Walk 8k steps", type: "count", schedule: "daily", target: 9000, unit: "steps" },
      { name: "Meditate", type: "duration", schedule: "daily", target: 10, unit: "min" },
    ];
    const h = (await (await api.lifeapp.install({ appId: "habits", answers: { pick }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const today = "2026-11-26";
    // Desktop: your habits started today with your targets; Floss and "Read 20 min" are sample habits started 40 days ago.
    expect(await cells(api, ws.id, h, "Habits", ["Name", "Target", "Started"])).toEqual([
      [true, "Floss", null, "2026-10-17"],
      [false, "Meditate", 10, today],
      [true, "Read 20 min", 20, "2026-10-17"],
      [false, "Walk 8k steps", 9000, today],
    ]);
    // Desktop's sample check-ins, number for number (Rust's sample generator): Floss 40, Read 8, your Walk 25.
    expect(await checkIns(api, ws.id, h)).toEqual({ "Floss (sample habit)": 40, "Read 20 min (sample habit)": 8, "Walk 8k steps": 25 });
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: { pick } }))).toEqual([]);
    await api.lifeapp.sampleData({ instanceId: h, on: false });
    expect(await cells(api, ws.id, h, "Habits", ["Name", "Target", "Started"])).toEqual([
      [false, "Meditate", 10, today],
      [false, "Walk 8k steps", 9000, today],
    ]);
    expect(await checkIns(api, ws.id, h)).toEqual({});
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: { pick } }))).toEqual([]);
  });

  test("Habits with sample data picking the sample habits' names: no habit twice, their check-ins on yours (D3, rv5 ws10)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const pick = [
      { name: "Read 20 min", type: "duration", schedule: "daily", target: 20, unit: "min" },
      { name: "Floss", type: "yes_no", schedule: "daily" },
    ];
    const h = (await (await api.lifeapp.install({ appId: "habits", answers: { pick }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    expect((await cells(api, ws.id, h, "Habits", ["Name", "Started"])).map((r) => [r[0], r[1]])).toEqual([[false, "Floss"], [false, "Read 20 min"], [true, "Walk 8k steps"]]);
    expect(await checkIns(api, ws.id, h)).toEqual({ Floss: 40, "Read 20 min": 8, "Walk 8k steps (sample habit)": 25 });
    await api.lifeapp.sampleData({ instanceId: h, on: false });
    expect((await cells(api, ws.id, h, "Habits", ["Name"])).map((r) => r[1])).toEqual(["Floss", "Read 20 min"]);
  });
});

describe("pages a tune-up rewrites, as desktop (apps round 4 review r3)", () => {
  type Api = Awaited<ReturnType<typeof fresh>>["api"];
  const keys = (d: { update: { key: string; conflict: boolean }[] }) => d.update.map((u) => `${u.key}${u.conflict ? " (conflict)" : ""}`).sort();
  const pageOf = async (api: Api, wsId: string, instanceId: string, title: string) => (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind !== "database" && p.title === title && !p.deletedAt)!;
  const text = async (api: Api, id: string) => JSON.stringify((await api.page.get({ id })).doc);
  const versions = async (api: Api, id: string) => (await api.version.list({ targetId: id, targetKind: "page_doc" })).length;

  test("Tasks: a ritual's time or rule lists only its reminder, and no page names the time; the way of prioritising rewrites the guide", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const rituals = {
      daily: { rrule: "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR", time: "08:30" },
      shutdown: { rrule: "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR", time: "17:30" },
      weekly: { rrule: "FREQ=WEEKLY;BYDAY=FR", time: "16:00" },
      monthly: { rrule: "FREQ=MONTHLY;BYMONTHDAY=1", time: "09:00" },
    };
    const a0 = { style: "simple", areas: ["work", "health"], priority: "p1_p4", rituals };
    const l = (await (await api.lifeapp.install({ appId: "life-os", answers: a0, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const weekly = await pageOf(api, ws.id, l, "Weekly review");
    expect(await text(api, weekly.id)).not.toMatch(/Friday|4:00/);
    const a1 = { ...a0, rituals: { ...rituals, daily: { ...rituals.daily, time: "07:30" } } };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: l, answers: a1 }))).toEqual(["reminder:daily_plan"]);
    const a2 = { ...a0, rituals: { ...rituals, weekly: { rrule: "FREQ=WEEKLY;BYDAY=SU", time: "16:00" } } };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: l, answers: a2 }))).toEqual(["reminder:weekly_ritual"]);
    // The way of prioritising is in "How Tasks works" (desktop `method[content]`), never an update of the Tasks database.
    const guide = await pageOf(api, ws.id, l, "How Tasks works");
    expect(await text(api, guide.id)).toContain("four priority levels");
    const top3 = { ...a0, priority: "top3" };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: l, answers: top3 }))).toEqual(["method"]);
    await (await api.lifeapp.tuneupApply({ instanceId: l, answers: top3, acceptConflicts: [] })).result;
    expect(await text(api, guide.id)).toContain("Top 3 per day");
    expect(await versions(api, guide.id)).toBe(1);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: l, answers: top3 }))).toEqual([]);
  });

  test("Habits: the identity line is on the dashboard and the streak rule in the guide; Apply writes both, the old text kept as a version", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const a0 = { pick: [{ name: "Journal", type: "yes_no", schedule: "daily" }], identity: "a calm person", grace: "never_miss_twice", review: true };
    const h = (await (await api.lifeapp.install({ appId: "habits", answers: a0, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const hub = await pageOf(api, ws.id, h, "Habits");
    const weekly = await pageOf(api, ws.id, h, "Weekly habit review");
    expect(await text(api, hub.id)).toContain("someone who a calm person");
    expect(await text(api, weekly.id)).not.toContain("becoming");
    const a1 = { ...a0, identity: "a reader" };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: a1 }))).toEqual(["dashboard"]);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: { ...a0, identity: "" } }))).toEqual(["dashboard"]);
    await (await api.lifeapp.tuneupApply({ instanceId: h, answers: a1, acceptConflicts: [] })).result;
    expect(await text(api, hub.id)).toContain("someone who a reader");
    expect(await versions(api, hub.id)).toBe(1);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: a1 }))).toEqual([]);
    const strict = { ...a1, grace: "strict" };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: strict }))).toEqual(["guide"]);
    const guide = await pageOf(api, ws.id, h, "How habits stick");
    await (await api.lifeapp.tuneupApply({ instanceId: h, answers: strict, acceptConflicts: [] })).result;
    expect(await text(api, guide.id)).toContain("any miss resets the count");
    expect(await versions(api, guide.id)).toBe(1);
    // The weekly review turned off takes its page and reminder away and brings the dashboard up to date (its link goes).
    const off = { ...strict, review: false };
    const d = await api.lifeapp.tuneupPreview({ instanceId: h, answers: off });
    expect(keys(d)).toEqual(["dashboard"]);
    expect((d.remove ?? []).map((r) => `${r.kind}:${r.title}`).sort()).toEqual(["page:Weekly habit review", "reminder:Weekly habit review"]);
    await (await api.lifeapp.tuneupApply({ instanceId: h, answers: off, acceptConflicts: [] })).result;
    expect(await text(api, hub.id)).not.toContain("Weekly habit review");
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: h, answers: off }))).toEqual([]);
  });

  test("Investments and Taxes: the bands rewrite the policy and the planner; the filing status the preparer packet", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const p0 = {
      experience: "beginner",
      accounts: [{ name: "Brokerage", broker: "", currency: "USD", type: "taxable", taxTreatment: "taxable" }],
      targets: { preset: "three_fund", age: 40, custom: [] },
    };
    const inv = (await (await api.lifeapp.install({ appId: "portfolio", answers: p0, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const rebalance = { mode: "hybrid", calendar: "annual", bandAbs: 5, bandRel: 25, cashFlowFirst: true, avoidTaxableSells: true, minTrade: 100 };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: inv, answers: { ...p0, rebalance } }))).toEqual(["rebalance"]);
    const risk = { horizon: "gt10", drop: "hold", income: "stable", goal: "growth" };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: inv, answers: { ...p0, risk } }))).toEqual(["ips"]);
    const t0 = { ...US, household: { filingStatus: "single", dependents: 0, seniorOrBlind: 0 } };
    const tax = (await (await api.lifeapp.install({ appId: "tax-organizer", answers: t0, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const mfj = { ...t0, household: { filingStatus: "mfj", dependents: 0, seniorOrBlind: 0 } };
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: tax, answers: mfj }))).toEqual(["packet"]);
    const packet = await pageOf(api, ws.id, tax, "Preparer packet");
    await (await api.lifeapp.tuneupApply({ instanceId: tax, answers: mfj, acceptConflicts: [] })).result;
    expect(await text(api, packet.id)).toContain("mfj");
    expect(await versions(api, packet.id)).toBe(1);
    expect(keys(await api.lifeapp.tuneupPreview({ instanceId: tax, answers: mfj }))).toEqual([]);
  });
});
