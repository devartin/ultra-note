/**
 * Getting started on Home (1.0 brief §2.6): whole from the first settled frame after a first run left on its last
 * screen (fix1 e2e-a#6); the counter counts the rows it shows and "Your apps are ready" names every app the workspace
 * has, apps added later too (fix1 walk-plain#13).
 */
import { describe, expect, test, vi } from "vitest";

vi.mock("@/backend", () => ({ api: {}, default: {} }));

describe("Getting started", () => {
  test("a saved first-run plan makes the workspace new before first run marks itself complete", async () => {
    const { isNewWorkspace } = await import("./checklist");
    expect(isNewWorkspace({})).toBe(false);
    expect(isNewWorkspace({ plan: { apps: ["life-os", "habits"] } })).toBe(true);
    expect(isNewWorkspace({ completedAt: 1_780_000_000_000 })).toBe(true);
    expect(isNewWorkspace({ completedAt: null, plan: null })).toBe(false);
  });

  test("the counter counts the ticked apps line as one of its rows", async () => {
    const { checklistCounter } = await import("./checklist");
    // Five items, none ticked, apps built: "1 of 6" beside the ticked line, never "0 of 5".
    expect(checklistCounter(0, 5, true)).toEqual({ done: 1, total: 6 });
    // While the apps build, their rows have their own counter: the checklist counts only its items.
    expect(checklistCounter(2, 4, false)).toEqual({ done: 2, total: 4 });
  });

  test("the apps line names the first-run apps, then the apps added since (not detached ones)", async () => {
    const { readyApps } = await import("./checklist");
    const rows = [{ appId: "habits", instanceId: "i-h" }];
    const installed = [
      { appId: "habits", id: "i-h" },
      { appId: "money-hq", id: "i-m" },
      { appId: "life-os", id: "i-t", detached: true },
      { appId: "tax-organizer", id: "i-x" },
    ];
    expect(readyApps(rows, installed)).toEqual([
      { appId: "habits", instanceId: "i-h" },
      { appId: "money-hq", instanceId: "i-m" },
      { appId: "tax-organizer", instanceId: "i-x" },
    ]);
    // A first-run app that is still building has no instance yet; it keeps its place.
    expect(readyApps([{ appId: "life-os" }], [], true).map((a) => a.appId)).toEqual(["life-os"]);
  });

  test("the apps line leaves out first-run apps removed or detached since, and links a re-added one anew (r1-apps-r4#1)", async () => {
    const { readyApps } = await import("./checklist");
    const rows = [
      { appId: "life-os", instanceId: "i-t-old" },
      { appId: "habits", instanceId: "i-h" },
      { appId: "money-hq", instanceId: "i-m" },
    ];
    // Tasks was removed and set up again (new instance), Habits detached, Money removed.
    const installed = [
      { appId: "life-os", id: "i-t-new" },
      { appId: "habits", id: "i-h", detached: true },
    ];
    expect(readyApps(rows, installed)).toEqual([{ appId: "life-os", instanceId: "i-t-new" }]);
    expect(readyApps(rows, [])).toEqual([]);
  });

  test("Home has one step the page has not: a safe copy, for a workspace whose backups are off (newcomer#2)", async () => {
    const { CHECK_KEYS, HOME_KEYS } = await import("./checklist");
    expect(HOME_KEYS.filter((k) => !(CHECK_KEYS as readonly string[]).includes(k))).toEqual(["backup"]);
  });
});
