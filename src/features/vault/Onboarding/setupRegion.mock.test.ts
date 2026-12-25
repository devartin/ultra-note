/**
 * First run outside the United States: the apps it builds are in the person's own currency and country (round 5: Money
 * in dollars, Taxes on US federal rules for someone in Berlin), and hold nothing the person did not ask for.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DbSchema } from "@/backend/types";

vi.mock("@/backend", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/backend")>();
  const { mockApi } = await import("@/test/helpers");
  const { api } = await mockApi({ seed: "empty" });
  return { ...real, api, default: api };
});

const APPS = ["life-os", "habits", "money-hq", "portfolio", "tax-organizer", "spreadsheet-studio"];
const answersOf = async (instanceId: string) => {
  const { api } = await import("@/backend");
  return (await api.kv.get({ ns: "ui.lifeapps", key: `answers:${instanceId}` })) as Record<string, unknown> | null;
};
const byApp: Record<string, string> = {};
let ws = "";

beforeAll(async () => {
  // What the webview reports on a German computer whose language list has no country in it.
  vi.stubGlobal("navigator", { language: "de", languages: ["de"] });
  const { api } = await import("@/backend");
  const { beginSetup, resumeSetup } = await import("./setup");
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  ws = (await api.workspace.list())[0].id;
  await beginSetup({ apps: APPS, name: "Lena" });
  await resumeSetup(ws);
  for (const i of await api.lifeapp.instances({ workspaceId: ws })) byApp[i.appId] = i.id;
}, 120_000);
afterAll(() => vi.unstubAllGlobals());

describe("first run in Germany", () => {
  test("the region is saved with its country and currency", async () => {
    const { api } = await import("@/backend");
    expect((await api.settings.get()).vault).toMatchObject({ locale: "de-DE", baseCurrency: "EUR", weekStart: 1, clock: 24 });
  });

  test("Money is in euros: its answer, its figures and every amount column", async () => {
    const { api } = await import("@/backend");
    const { month } = await api.finance.glance({ instanceId: byApp["money-hq"] });
    expect((await api.finance.overview({ instanceId: byApp["money-hq"], month })).netWorth.currency).toBe("EUR");
    // What a later "Tune up" starts from: without it the wizard would offer dollars again.
    expect(await answersOf(byApp["money-hq"])).toMatchObject({ currency: { code: "EUR", numberFormat: "de-DE", monthStartDay: 1 } });
    const { pages } = await api.workspace.open({ id: ws });
    for (const p of pages.filter((x) => x.appInstanceId === byApp["money-hq"] && x.kind === "database")) {
      const schema: DbSchema = await api.db.getSchema({ id: p.id });
      for (const c of schema.properties) {
        const currency = (c.config as { currency?: string }).currency;
        if (currency) expect(currency, `${p.title} · ${c.name}`).toBe("EUR");
      }
    }
  });

  test("Investments' account is in euros", async () => {
    expect(await answersOf(byApp.portfolio)).toMatchObject({ accounts: [{ name: "Brokerage", currency: "EUR" }] });
  });

  test("Taxes is set up for Germany, not on US federal rules", async () => {
    const { api } = await import("@/backend");
    expect(await answersOf(byApp["tax-organizer"])).toMatchObject({ jurisdiction: { country: "DE" } });
    const { openProfile } = await import("@/features/taxes/data");
    expect(await openProfile(api, byApp["tax-organizer"], new Date())).toMatchObject({ country: "DE", packId: "generic" });
  });

  test("nothing the person did not ask for: no habit, no spreadsheet file", async () => {
    const { api } = await import("@/backend");
    const { pages } = await api.workspace.open({ id: ws });
    expect(pages.filter((p) => p.kind === "sheet" && !p.deletedAt).map((p) => p.title)).toEqual([]);
    expect((await api.habits.view({ instanceId: byApp.habits, today: "2026-12-24", heatDays: 7 })).habits).toEqual([]);
  });

  test("no repeating reminder nobody asked for, not even once a year (home-calendar#15)", async () => {
    const { api } = await import("@/backend");
    const now = Date.now();
    const all = await api.reminder.list({ from: now - 86_400_000, to: now + 800 * 86_400_000 });
    expect(all.map((r) => r.text)).toEqual([]);
  });
});
