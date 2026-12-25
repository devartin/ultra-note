/**
 * The browser preview writes an app's amounts the way desktop does (crates/emp-store/tests/apps_round5.rs,
 * r5-apps-currency): a one-argument `fmt_money` in pages and insights uses the currency the person chose for the app,
 * else the workspace's base currency, with Rust's digits rule; a currency-only tune-up rewrites the pages that show
 * amounts and keeps a "Before tune-up" version of each.
 */
import { describe, expect, test } from "vitest";
import { mockApi } from "@/test/helpers";
import { evalExpr, fmtMoney, fmtMonths, fmtPct, interpolate } from "./engine/expr";
import { noteAppCurrency } from "@/features/finance/shared/currency";
import { fmtWhole } from "@/features/finance/shared/format";
import { describeCapture, parseCapture } from "@/features/search/capture";
import { useNav } from "@/stores/nav";

async function fresh() {
  const { api, backend } = await mockApi({ seed: "empty" });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, backend, ws };
}
type Api = Awaited<ReturnType<typeof fresh>>["api"];

/** The app page titled `title`, and its document as JSON text. */
async function pageText(api: Api, wsId: string, instanceId: string, title: string): Promise<{ id: string; text: string }> {
  const page = (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "doc" && !p.deletedAt && p.title === title);
  if (!page) throw new Error(`${title} was not made`);
  return { id: page.id, text: JSON.stringify((await api.page.get({ id: page.id })).doc) };
}

describe("app amounts in the currency you chose", () => {
  test("fmt_money follows Rust's digits rule and symbols", () => {
    expect(fmtMoney(1000, "GBP")).toBe("£1,000");
    expect(fmtMoney(1234.5, "EUR")).toBe("€1,234.50");
    expect(fmtMoney(12.996, "USD")).toBe("$13");
    expect(fmtMoney(12.5, "USD")).toBe("$12.50");
    expect(fmtMoney(-12.5, "EUR")).toBe("-€12.50");
    expect(fmtMoney(-0.001, "USD")).toBe("$0");
    expect(fmtMoney(1234, "SEK")).toBe("1,234 SEK");
    expect(fmtMoney(25_000.4, "USD")).toBe("$25,000.40");
    expect(fmtPct(0.123)).toBe("12.3%");
    expect(fmtPct(0.5)).toBe("50%");
    expect(fmtMonths(1)).toBe("1 month");
    expect(fmtMonths(2.46)).toBe("2.5 months");
    // One argument takes the scope's currency; two take the one named.
    expect(evalExpr("fmt_money(1500)", { currency: "GBP" })).toBe("£1,500");
    expect(evalExpr('fmt_money(1500, "eur")', { currency: "GBP" })).toBe("€1,500");
    expect(interpolate("{{fmt_money(metrics.x)}}", { metrics: { x: 9.5 } })).toBe("$9.50");
  });

  // crates/emp-store/tests/app_settings.rs every_account_follows_the_currency: an account left in the old currency would
  // drop out of net worth; one in a third currency is what it says.
  test("every account follows the currency, yours too", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const usd = { currency: { code: "USD", numberFormat: "en-US", monthStartDay: 1 } };
    const m = (await (await api.lifeapp.install({ appId: "money-hq", answers: usd, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const { dbs, accounts } = await api.finance.ledger({ instanceId: m });
    const accountsDbId = dbs.accounts!;
    const schema = await api.db.getSchema({ id: accountsDbId });
    const cur = schema.properties.find((p) => p.role === "acct.currency")!;
    expect(accounts.length).toBeGreaterThan(1);
    const add = (title: string, code: string) => api.db.rowCreate({ databaseId: accountsDbId, values: { [schema.database.primaryPropId]: { t: "text", v: [{ text: title }] }, [cur.id]: { t: "text", v: [{ text: code }] } } });
    await add("Cash", "USD");
    await add("Tokyo", "JPY");
    await (await api.lifeapp.tuneupApply({ instanceId: m, answers: { currency: { code: "EUR", numberFormat: "de-DE", monthStartDay: 1 } }, acceptConflicts: [] })).result;
    const q = await api.db.query({ databaseId: accountsDbId, window: { offset: 0, limit: 100 }, reqId: 1 });
    if (!("rows" in q)) throw new Error("no rows");
    const text = (v: unknown) => ((v as { v?: { text: string }[] } | undefined)?.v ?? []).map((x) => x.text).join("");
    const by = Object.fromEntries(q.rows!.map((r) => [text(r.values[schema.database.primaryPropId]), text(r.values[cur.id])]));
    expect(by).toMatchObject({ Cash: "EUR", Tokyo: "JPY" });
    expect(Object.entries(by).filter(([name, code]) => name !== "Tokyo" && code !== "EUR" && code !== "")).toEqual([]);
  });

  test("pages, insights and a currency-only tune-up use your currency", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const gbp = { currency: { code: "GBP", numberFormat: "en-GB", monthStartDay: 1 } };
    const m = (await (await api.lifeapp.install({ appId: "money-hq", answers: gbp, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const pages = ["Financial order of operations", "Your emergency fund"];
    for (const title of pages) {
      const { text } = await pageText(api, ws.id, m, title);
      expect(text, title).toContain("£1,000");
      expect(text, title).not.toContain("$");
    }
    // The preview's own advisor rules print no amounts in their text; their figures are in pounds.
    const ef = (await api.lifeapp.insights({ instanceId: m })).find((i) => i.ruleId === "ef-below-target");
    expect(ef?.math?.find((l) => l.label === "essential monthly spend")?.value).toBe("£0");
    for (const i of await api.lifeapp.insights({ instanceId: m })) for (const line of i.math ?? []) expect(line.value).not.toContain("$");

    const saved = ((await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.id === m) as unknown as { answers?: Record<string, unknown> }).answers ?? {};
    const eur = { ...saved, currency: { code: "EUR", numberFormat: "de-DE", monthStartDay: 1 } };
    const d = await api.lifeapp.tuneupPreview({ instanceId: m, answers: eur });
    const updates = d.update.map((u) => u.key);
    expect(updates).toEqual(expect.arrayContaining(["order", "ef_guide"]));
    await (await api.lifeapp.tuneupApply({ instanceId: m, answers: eur, acceptConflicts: [] })).result;
    for (const title of pages) {
      const { id, text } = await pageText(api, ws.id, m, title);
      expect(text, title).toContain("€1,000");
      expect(text, title).not.toContain("£");
      const versions = await api.version.list({ targetId: id, targetKind: "page_doc" });
      expect(versions.some((v) => v.reason === "pre_lifeapp"), `${title} keeps a Before tune-up version`).toBe(true);
    }
    expect((await api.lifeapp.insights({ instanceId: m })).find((i) => i.ruleId === "ef-below-target")?.math?.find((l) => l.label === "essential monthly spend")?.value).toBe("€0");
    expect((await api.lifeapp.tuneupPreview({ instanceId: m, answers: eur })).update.map((u) => u.key)).toEqual([]);

    // An app without a currency answer writes in the workspace's base currency.
    await api.settings.setVault({ patch: { baseCurrency: "EUR" } });
    const p = (await (await api.lifeapp.install({ appId: "portfolio", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const { text } = await pageText(api, ws.id, p, "Rebalance planner");
    expect(text).toContain("€50");
    expect(text).not.toContain("$");
  });

  test("Investments count in Money only in their own currency", { timeout: 60_000 }, async () => {
    // Rust `portfolio_instance_for`: Investments values holdings in the workspace's base currency and no exchange rates
    // are kept, so Money set up in pounds leaves the dollar portfolio out of its net worth rather than adding it.
    const { api, ws } = await fresh();
    const gbp = { currency: { code: "GBP", numberFormat: "en-GB", monthStartDay: 1 } };
    const m = (await (await api.lifeapp.install({ appId: "money-hq", answers: gbp, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    await (await api.lifeapp.install({ appId: "portfolio", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result;
    const { month } = await api.finance.glance({ instanceId: m });
    const pounds = await api.finance.overview({ instanceId: m, month });
    expect(pounds.netWorth.currency).toBe("GBP");
    expect(pounds.investments, "dollar holdings counted in a pound net worth").toBeUndefined();

    const saved = ((await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.id === m) as unknown as { answers?: Record<string, unknown> }).answers ?? {};
    const usd = { ...saved, currency: { code: "USD", numberFormat: "en-US", monthStartDay: 1 } };
    await (await api.lifeapp.tuneupApply({ instanceId: m, answers: usd, acceptConflicts: [] })).result;
    const dollars = await api.finance.overview({ instanceId: m, month });
    expect(dollars.netWorth.currency).toBe("USD");
    expect(dollars.investments?.currency, "Money in the base currency counts Investments").toBe("USD");
  });
  test("Money's screens and quick capture show the app's currency", { timeout: 60_000 }, async () => {
    // The figures Money's screens add up themselves (Assets, Debts, budget lines) and the capture preview used the
    // workspace's base currency: "$21,594" beside a "£7,344" net worth on desktop (r5-apps-currency).
    const { api, ws } = await fresh();
    const gbp = { currency: { code: "GBP", numberFormat: "en-GB", monthStartDay: 1 } };
    const m = (await (await api.lifeapp.install({ appId: "money-hq", answers: gbp, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
    const { month } = await api.finance.glance({ instanceId: m });
    noteAppCurrency(m, (await api.finance.overview({ instanceId: m, month })).netWorth.currency);
    try {
      useNav.getState().reset({ t: "app", instanceId: m });
      expect(fmtWhole(21594)).toBe("£21,594");
      useNav.getState().reset({ t: "app", instanceId: "another-app" });
      expect(fmtWhole(21594), "another app keeps the base currency").toBe("$21,594");
      useNav.getState().reset({ t: "home" });
      expect(fmtWhole(21594)).toBe("$21,594");
    } finally {
      useNav.getState().reset({ t: "home" });
    }
    const c = parseCapture("-12.50 coffee", new Date(2026, 10, 26, 15, 30));
    if (c?.kind !== "money") throw new Error(String(c?.kind));
    expect(describeCapture(c, { lifeOs: false, money: true, account: "Current account", currency: "GBP" }).title).toBe("−£12.50 coffee");
  });
});
