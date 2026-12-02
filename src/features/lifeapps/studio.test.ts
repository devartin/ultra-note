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
