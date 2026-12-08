/**
 * Spreadsheet Studio in the browser preview, held to the desktop rules (crates/emp-store/tests/lifeapps_upkeep.rs):
 * Quick setup with no answer makes the default (blank) spreadsheet and the preview lists it (fix1 walk-enc#1);
 * dates read in the workspace's date format (fix1 walk-plain#18). Also: ritual names come from the app's own
 * recurring items, in their order (fix1 walk-plain#8).
 */
import { describe, expect, test } from "vitest";
import type { LifeAppManifest } from "@/backend/types";
import { mockApi } from "@/test/helpers";
import lifeOs from "../../../crates/emp-store/lifeapps/life-os.json";
import moneyHq from "../../../crates/emp-store/lifeapps/money-hq.json";
import { ritualNames } from "./steps/Recurrence";
import { sheetDateFormat } from "./mock/workbooks";
import { manifestById } from "./engine/manifests";
import { describeCounts } from "./engine/plan";

async function fresh() {
  const { api } = await mockApi({ seed: "empty" });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, ws };
}

describe("Spreadsheet Studio (browser preview)", () => {
  test("Quick setup with no answer previews and makes the blank spreadsheet; Import makes none", { timeout: 30_000 }, async () => {
    const { api, ws } = await fresh();
    const plan = await api.lifeapp.preview({ appId: "spreadsheet-studio", answers: {}, mode: "quick", disabledKeys: [] });
    expect(plan.items.filter((i) => i.kind === "sheet").map((i) => i.title)).toEqual(["Spreadsheet"]);
    const none = await api.lifeapp.preview({ appId: "spreadsheet-studio", answers: { intent: "import" }, mode: "quick", disabledKeys: [] });
    expect(none.items.some((i) => i.kind === "sheet")).toBe(false);
    const job = await api.lifeapp.install({ appId: "spreadsheet-studio", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false });
    await job.result;
    const { pages } = await api.workspace.open({ id: ws.id });
    expect(pages.filter((p) => p.kind === "sheet" && !p.deletedAt).map((p) => p.title)).toEqual(["Spreadsheet"]);
  });

  test("sensitive apps preview no encryption upsell (an unencrypted workspace is a choice)", { timeout: 30_000 }, async () => {
    const { api } = await fresh();
    for (const appId of ["money-hq", "portfolio", "tax-organizer"]) {
      const plan = await api.lifeapp.preview({ appId, answers: {}, mode: "quick", disabledKeys: [] });
      expect(plan.warnings.filter((w) => /encrypt/i.test(w))).toEqual([]);
    }
  });

  test("spreadsheet date formats follow the date format setting", () => {
    expect(sheetDateFormat("full")).toBe("mmm d, yyyy");
    expect(sheetDateFormat("mdy")).toBe("mm/dd/yyyy");
    expect(sheetDateFormat("dmy")).toBe("dd/mm/yyyy");
    expect(sheetDateFormat("ymd")).toBe("yyyy-mm-dd");
  });
});

describe("ritual names", () => {
  test("named by the app's recurring items, in their order", () => {
    const manifest = {
      id: "x",
      templates: [
        { key: "weekly_ritual", kind: "recurring", optional: true, spec: { title: "Weekly review", rrule: "${answers.rituals.weekly.rrule}" } },
        { key: "daily_plan", kind: "recurring", optional: true, spec: { title: "Daily planning", rrule: "${answers.rituals.daily.rrule}" } },
        { key: "other", kind: "recurring", optional: true, spec: { title: "Not a ritual", rrule: "FREQ=DAILY" } },
      ],
    } as unknown as Parameters<typeof ritualNames>[0];
    expect([...ritualNames(manifest, "rituals")]).toEqual([
      ["weekly", "Weekly review"],
      ["daily", "Daily planning"],
    ]);
    expect(ritualNames(manifest, "hours").size).toBe(0);
  });

  test("the browser preview names the rituals as desktop does, and makes one reminder per ritual (fix1 r2)", { timeout: 30_000 }, async () => {
    for (const [id, desktop] of [["life-os", lifeOs], ["money-hq", moneyHq]] as const) {
      expect([...ritualNames(manifestById(id), "rituals")]).toEqual([...ritualNames(desktop as unknown as LifeAppManifest, "rituals")]);
    }
    const { api, ws } = await fresh();
    const plan = await api.lifeapp.preview({ appId: "money-hq", answers: {}, mode: "guided", disabledKeys: [] });
    expect(plan.items.filter((i) => i.kind === "recurring").map((i) => i.title)).toEqual(["Weekly check-in", "Monthly review"]);
    const job = await api.lifeapp.install({ appId: "life-os", answers: {}, mode: "quick", disabledKeys: ["shutdown"], workspaceId: ws.id, sampleData: false });
    await job.result;
    const texts = (await api.reminder.list({ from: 0, to: Date.now() + 400 * 86_400_000 })).map((r) => r.text).sort();
    expect(texts).toEqual(["Monthly reset: review areas and lists", "Plan your day: pick today’s top 3", "Time for your weekly review"]);
  });

  test("the desktop manifests name their rituals as their previews do", () => {
    expect([...ritualNames(lifeOs as unknown as LifeAppManifest, "rituals")]).toEqual([
      ["daily", "Daily planning"],
      ["shutdown", "Shutdown"],
      ["weekly", "Weekly review"],
      ["monthly", "Monthly reset"],
    ]);
    expect([...ritualNames(moneyHq as unknown as LifeAppManifest, "rituals")]).toEqual([
      ["weekly", "Weekly check-in"],
      ["monthly", "Monthly review"],
    ]);
  });
});

describe("What gets created", () => {
  test("counts are keyed by item kind on both backends and read in plain words (fix1 r2)", { timeout: 30_000 }, async () => {
    // Rust `plan::preview` keys counts by item kind (crates/emp-store/tests/lifeapps.rs asserts counts["dashboard"]).
    expect(describeCounts({ page: 6, database: 9, dashboard: 2, reminder: 14 })).toBe("6 pages · 9 databases · 2 dashboards · 14 reminders");
    expect(describeCounts({ page: 1, sheet: 1 })).toBe("1 page · 1 spreadsheet");
    expect(describeCounts({ dashboard: 1, recurring: 1, goal: 0 })).toBe("1 dashboard · 1 recurring item");
    const { api } = await fresh();
    const studio = await api.lifeapp.preview({ appId: "spreadsheet-studio", answers: {}, mode: "quick", disabledKeys: [] });
    expect(studio.counts.sheet).toBe(1);
    expect(describeCounts(studio.counts)).toMatch(/1 spreadsheet/);
    const tasks = await api.lifeapp.preview({ appId: "life-os", answers: {}, mode: "quick", disabledKeys: [] });
    expect(Object.keys(tasks.counts).every((k) => ["page", "database", "view", "dashboard", "reminder", "recurring", "sheet", "rule", "goal"].includes(k))).toBe(true);
    expect(describeCounts(tasks.counts)).toMatch(/databases/);
  });
});
