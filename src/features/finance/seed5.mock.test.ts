/**
 * r5-fin-seed: the browser preview's finance sample data behaves as desktop's (crates/emp-store/src/lifeapps/sample.rs
 * and the tax-organizer.json `prior-return` row):
 * - Money's sample accounts are sample data, so "Remove sample data" takes them away and leaves the answers' accounts;
 * - the sample set names last year's return as desktop does ("Last year’s tax return"), so a setup with sample data
 *   lists it once;
 * - a Taxes setup writes no Taxes profile (the hub opens on its own answers); only the demo keeps one, as the app's own
 *   `profile:<instance>`, never the shared `profile`;
 * - Taxes' tables are for the tax year the answers name.
 */
import { describe, expect, test } from "vitest";
import { mockApi } from "@/test/helpers";

type Api = Awaited<ReturnType<typeof mockApi>>["api"];

async function fresh() {
  const { api } = await mockApi({ seed: "empty" });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, ws: ws.id };
}

/** The app's database whose title (without a US "Tax 2026 · " prefix) is `title`. */
async function dbOf(api: Api, ws: string, instanceId: string, title: string) {
  const page = (await api.workspace.open({ id: ws })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title.replace(/^Tax \d{4} · /, "") === title);
  if (!page) throw new Error(`no ${title}`);
  return page;
}

/** Each row's title and whether it is sample data. */
async function rows(api: Api, dbId: string) {
  const schema = await api.db.getSchema({ id: dbId });
  const r = await api.db.query({ databaseId: dbId, window: { offset: 0, limit: 500 }, reqId: 1 });
  return ("rows" in r ? r.rows : []).map((row) => {
    const v = row.values[schema.database.primaryPropId];
    return { title: v?.t === "text" ? v.v.map((x) => x.text).join("") : "", sample: !!(row as { sample?: boolean }).sample };
  });
}

const MONEY = {
  accounts: [{ name: "Joint Checking", type: "checking", balance: 2100, onBudget: true }],
  data: { source: "sample" },
};
const TAX = (year: number) => ({ jurisdiction: { country: "US", region: "CA", year, residency: "resident" }, income: ["employment", "interest"] });

describe("finance sample data in the browser preview, as desktop (r5-fin-seed)", () => {
  test("Money's sample accounts are sample data: removing the sample data leaves the accounts you entered", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const money = (await (await api.lifeapp.install({ appId: "money-hq", answers: MONEY, mode: "guided", disabledKeys: [], workspaceId: ws, sampleData: true })).result).instanceId;
    const accounts = (await dbOf(api, ws, money, "Accounts")).id;
    const before = await rows(api, accounts);
    expect(before.filter((r) => r.title === "Joint Checking")).toEqual([{ title: "Joint Checking", sample: false }]);
    const sample = before.filter((r) => r.sample).map((r) => r.title);
    // The sample set's accounts (the finance seed flags them itself, as desktop's sample rows are flagged).
    expect(sample).toEqual(expect.arrayContaining(["Everyday Checking", "High-Yield Savings", "Sapphire Rewards Card"]));
    expect(before.filter((r) => !r.sample).map((r) => r.title)).toEqual(["Joint Checking"]);
    const { rows: removed } = await api.lifeapp.sampleData({ instanceId: money, on: false });
    expect(removed).toBeGreaterThan(sample.length);
    expect(await rows(api, accounts)).toEqual([{ title: "Joint Checking", sample: false }]);
  });

  test("Taxes with sample data lists last year’s return once, writes no profile, and is for the answers' tax year", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    // The clock is 2026-11-26 (so the default tax year would be 2026): the answers name 2025.
    const tax = (await (await api.lifeapp.install({ appId: "tax-organizer", answers: TAX(2025), mode: "guided", disabledKeys: [], workspaceId: ws, sampleData: true })).result).instanceId;
    const made = (await api.workspace.open({ id: ws })).pages.filter((p) => p.appInstanceId === tax && p.kind === "database" && !p.deletedAt).map((p) => p.title);
    expect(made).toEqual(expect.arrayContaining(["Tax 2025 · Document checklist", "Tax 2025 · Deductions & credits"]));
    expect(made.filter((t) => t.includes("2026"))).toEqual([]);
    const docs = await rows(api, (await dbOf(api, ws, tax, "Document checklist")).id);
    expect(docs.filter((r) => /last year|prior-year/i.test(r.title))).toEqual([{ title: "Last year’s tax return", sample: false }]);
    // A setup owns no profile until the wizard saves its answers: neither the shared one nor this app's.
    expect(await api.kv.get({ ns: "ui.tax", key: "profile" })).toBeNull();
    expect(await api.kv.get({ ns: "ui.tax", key: `profile:${tax}` })).toBeNull();
    // With the sample data gone, the answers' row stays.
    await api.lifeapp.sampleData({ instanceId: tax, on: false });
    const left = await rows(api, (await dbOf(api, ws, tax, "Document checklist")).id);
    expect(left.filter((r) => r.title === "Last year’s tax return")).toHaveLength(1);
    expect(left.every((r) => !r.sample)).toBe(true);
  });

  test("the demo keeps its Taxes profile as the app's own and its ledger's accounts are its answers' (others sample)", { timeout: 60_000 }, async () => {
    const { api } = await mockApi({ seed: "demo" });
    const [ws] = await api.workspace.list();
    const insts = await api.lifeapp.instances({ workspaceId: ws.id });
    const tax = insts.find((i) => i.appId === "tax-organizer")!.id;
    const money = insts.find((i) => i.appId === "money-hq")!.id;
    expect(await api.kv.get({ ns: "ui.tax", key: "profile" })).toBeNull();
    expect(await api.kv.get({ ns: "ui.tax", key: `profile:${tax}` })).toMatchObject({ filingStatus: "single", withheld: "15890", estimatedPaid: "2700", pullPortfolio: true });
    const docs = await rows(api, (await dbOf(api, ws.id, tax, "Document checklist")).id);
    expect(docs.filter((r) => /last year|prior-year/i.test(r.title))).toEqual([{ title: "Last year’s tax return", sample: false }]);
    const accounts = await rows(api, (await dbOf(api, ws.id, money, "Accounts")).id);
    expect(accounts.filter((r) => !r.sample).map((r) => r.title).sort()).toEqual(["Everyday Checking", "High-Yield Savings", "Sapphire Rewards Card"]);
    expect(accounts.filter((r) => r.sample).length).toBeGreaterThan(0);
  });

  test("Taxes labels its records in the currency its Deductions keep, after the base currency changes (r5-fin-taxother)", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    await api.settings.setVault({ patch: { baseCurrency: "EUR" } });
    const answers = { jurisdiction: { country: "OTHER", year: 2026, residency: "resident" }, income: ["employment"] };
    const tax = (await (await api.lifeapp.install({ appId: "tax-organizer", answers, mode: "guided", disabledKeys: [], workspaceId: ws, sampleData: false })).result).instanceId;
    expect((await api.tax.records({ instanceId: tax, year: 2026 })).currency).toBe("EUR");
    await api.settings.setVault({ patch: { baseCurrency: "GBP" } });
    await api.tax.deductionAdd({ instanceId: tax, desc: "Food bank", date: "2026-05-01", category: "charity", amount: "250", year: 2026 });
    const r = await api.tax.records({ instanceId: tax, year: 2026 });
    expect(r.currency).toBe("EUR");
    expect(r.deductions.map((d) => d.amount)).toEqual(["250.00"]);
  });
});
