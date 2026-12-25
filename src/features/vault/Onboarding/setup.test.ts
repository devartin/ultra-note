/**
 * First-run setup (1.0 brief §2.5) against the mock backend: the plan is saved at vault creation, the picked apps
 * build with progress, a resumed build skips what exists (an app installed meanwhile is success, not an error), and
 * the workspace is named after the person.
 */
import { describe, expect, test, vi } from "vitest";

vi.mock("@/backend", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/backend")>();
  const { mockApi } = await import("@/test/helpers");
  const { api } = await mockApi({ seed: "empty" });
  return { ...real, api, default: api };
});

describe("first-run setup", () => {
  test("plan, region and name are saved; apps build once and resume cleanly", { timeout: 30_000 }, async () => {
    const { api } = (await import("@/backend")) as typeof import("@/backend");
    const { beginSetup, completeFirstRun, resumeSetup, useSetup, workspaceNameFor } = await import("./setup");
    const autoLock = { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null };
    await api.vault.create({ profile: "standard", autoLock });
    const [ws] = await api.workspace.list();

    await beginSetup({ apps: ["life-os", "habits"], name: " Sam " });
    expect(await api.kv.get({ ns: "ui.onboarding", key: "plan" })).toMatchObject({ apps: ["life-os", "habits"], name: "Sam" });
    expect((await api.workspace.list())[0].name).toBe(workspaceNameFor("Sam"));
    const settings = await api.settings.get();
    expect(settings.vault?.profileName).toBe("Sam");
    expect([0, 1, 6]).toContain(settings.vault?.weekStart);
    expect(settings.vault?.timezone).toBeTruthy();

    // Habits gets installed before the build runs (another window, or a build that finished just before quitting).
    const job = await api.lifeapp.install({ appId: "habits", answers: {}, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false });
    await job.result;

    await resumeSetup(ws.id);
    const rows = useSetup.getState().rows;
    expect(rows.map((r) => [r.appId, r.state])).toEqual([
      ["life-os", "done"],
      ["habits", "done"],
    ]);
    expect(rows.every((r) => r.progress === 1 && !!r.instanceId)).toBe(true);
    expect(await api.kv.get({ ns: "ui.onboarding", key: "built" })).toEqual(["life-os"]);
    // First run counts as finished from here on, even when it was cut short before "Start using Ultranote".
    expect(await api.kv.get({ ns: "ui.onboarding", key: "completedAt" })).toBeTruthy();

    // Nothing left to do: a second call changes nothing and installs nothing twice.
    const before = (await api.lifeapp.instances({ workspaceId: ws.id })).length;
    await resumeSetup(ws.id);
    expect((await api.lifeapp.instances({ workspaceId: ws.id })).length).toBe(before);
    expect(before).toBe(2);
    await completeFirstRun();
  });
});

describe("resuming first-run setup says what really exists (r3-x-resume)", () => {
  test("an app built earlier but no longer in the workspace is neither shown as done nor built again", { timeout: 30_000 }, async () => {
    const { api } = (await import("@/backend")) as typeof import("@/backend");
    const { resumeSetup, useSetup } = await import("./setup");
    const [ws] = await api.workspace.list();
    const instances = async () => (await api.lifeapp.instances({ workspaceId: ws.id })).filter((i) => !i.detached).map((i) => i.appId).sort();
    // The first test left Tasks and Habits installed. Habits is removed by the person; Money is still to build.
    const habits = (await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.appId === "habits")!;
    await api.lifeapp.uninstall({ instanceId: habits.id, keepContent: false });
    await api.kv.set({ ns: "ui.onboarding", key: "plan", value: { apps: ["life-os", "habits", "money-hq"], name: "Sam", at: Date.now() } });
    await api.kv.set({ ns: "ui.onboarding", key: "built", value: ["life-os", "habits"] });

    await resumeSetup(ws.id);
    const rows = useSetup.getState().rows;
    expect(rows.map((r) => [r.appId, r.state])).toEqual([
      ["life-os", "done"],
      ["money-hq", "done"],
    ]);
    expect(rows.every((r) => !!r.instanceId)).toBe(true);
    expect(await instances()).toEqual(["life-os", "money-hq"]);
  });
});

describe("Home knows when a relaunch is still checking for a cut-short build (fix1 e2e-a#6)", () => {
  test("checking is on from the call until the rows are up, and off at once when nothing is left", { timeout: 30_000 }, async () => {
    const { api } = (await import("@/backend")) as typeof import("@/backend");
    const { resumeSetup, useSetup } = await import("./setup");
    const [ws] = await api.workspace.list();

    // Everything built: the check answers from the plan alone.
    await api.kv.set({ ns: "ui.onboarding", key: "built", value: ["life-os", "habits", "money-hq"] });
    const quiet = resumeSetup(ws.id);
    expect(useSetup.getState().checking).toBe(true);
    await quiet;
    expect(useSetup.getState().checking).toBe(false);

    // Habits (removed earlier) is still to build: the rows replace the check in one step.
    await api.kv.set({ ns: "ui.onboarding", key: "plan", value: { apps: ["life-os", "habits"], name: "Sam", at: Date.now() } });
    await api.kv.set({ ns: "ui.onboarding", key: "built", value: ["life-os"] });
    const seen: { checking: boolean; running: boolean; rows: number }[] = [];
    const stop = useSetup.subscribe((s) => seen.push({ checking: s.checking, running: s.running, rows: s.rows.length }));
    const build = resumeSetup(ws.id);
    expect(useSetup.getState().checking).toBe(true);
    await build;
    stop();
    expect(seen.some((s) => s.checking && s.running)).toBe(false);
    expect(seen.find((s) => s.running)).toMatchObject({ checking: false, rows: 2 });
    expect(useSetup.getState()).toMatchObject({ checking: false, running: false });
    expect(useSetup.getState().rows.map((r) => [r.appId, r.state])).toEqual([
      ["life-os", "done"],
      ["habits", "done"],
    ]);
  });
});
