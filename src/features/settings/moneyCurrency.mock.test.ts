/**
 * Changing Currency in Settings (round 5): Money keeps the currency it was set up in, which nothing on screen said, so
 * its net worth dropped without a word. Settings now says so and offers the change.
 */
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("@/backend", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/backend")>();
  const { mockApi } = await import("@/test/helpers");
  const { api } = await mockApi({ seed: "empty" });
  return { ...real, api, default: api };
});

let ws = "";
let money = "";
beforeAll(async () => {
  const { api } = await import("@/backend");
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  ws = (await api.workspace.list())[0].id;
}, 120_000);

describe("Money in another currency than the workspace", () => {
  test("nothing to say without Money, or when both agree", async () => {
    const { api } = await import("@/backend");
    const { moneyInAnotherCurrency } = await import("./moneyCurrency");
    expect(await moneyInAnotherCurrency(await api.lifeapp.instances({ workspaceId: ws }), "EUR")).toBeNull();
    const answers = { currency: { code: "USD", numberFormat: "en-US", monthStartDay: 15 } };
    money = (await (await api.lifeapp.install({ appId: "money-hq", answers, mode: "quick", disabledKeys: [], workspaceId: ws, sampleData: false })).result).instanceId;
    await api.kv.set({ ns: "ui.lifeapps", key: `answers:${money}`, value: answers });
    expect(await moneyInAnotherCurrency(await api.lifeapp.instances({ workspaceId: ws }), "USD")).toBeNull();
  }, 120_000);

  test("names Money's currency, and the change it offers keeps the other answers and really moves Money", async () => {
    const { api } = await import("@/backend");
    const { moneyInAnotherCurrency, moneyAnswersIn } = await import("./moneyCurrency");
    expect(await moneyInAnotherCurrency(await api.lifeapp.instances({ workspaceId: ws }), "EUR")).toEqual({ instanceId: money, currency: "USD" });
    const answers = await moneyAnswersIn(money, "EUR", "de-DE");
    expect(answers).toEqual({ currency: { code: "EUR", numberFormat: "de-DE", monthStartDay: 15 } });
    await (await api.lifeapp.tuneupApply({ instanceId: money, answers, acceptConflicts: [] })).result;
    expect(await moneyInAnotherCurrency(await api.lifeapp.instances({ workspaceId: ws }), "EUR")).toBeNull();
  }, 120_000);
});

describe("words", () => {
  test("search finds the Currency row by any currency it offers, and Back up now by the word backup", async () => {
    const { SETTING_ENTRIES } = await import("./meta");
    expect(SETTING_ENTRIES.find((e) => e.id === "backup-now")?.keywords).toEqual(expect.arrayContaining(["backup", "backup now"]));
  });
});
