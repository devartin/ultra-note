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
