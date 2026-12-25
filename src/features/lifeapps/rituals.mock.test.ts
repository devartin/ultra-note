/**
 * Planning rituals that first run leaves off (an empty rule) make no reminder and are not counted; giving one a rule in
 * a tune-up lists its reminder and makes it, and switching it off again takes it away.
 */
import { expect, test } from "vitest";
import { mockApi } from "@/test/helpers";

const NOW = Date.parse("2026-12-02T18:00:00Z");
const off = (time: string) => ({ rrule: "", time });

test("a ritual is off with an empty rule, on with one", { timeout: 60_000 }, async () => {
  const { api } = await mockApi({ seed: "empty", freeze: NOW });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  const quiet = { areas: ["work"], rituals: { daily: off("08:30"), shutdown: off("17:30"), weekly: off("16:00"), monthly: off("09:00") } };
  const plan = await api.lifeapp.preview({ appId: "life-os", answers: quiet, mode: "quick", disabledKeys: [] });
  expect(plan.counts.recurring).toBeUndefined();
  const id = (await (await api.lifeapp.install({ appId: "life-os", answers: quiet, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result).instanceId;
  const reminders = async () => (await api.reminder.list({ from: 0, to: NOW + 400 * 86_400_000 })).map((r) => r.text);
  expect(await reminders()).toEqual([]);
  expect((await api.lifeapp.tuneupPreview({ instanceId: id, answers: quiet })).add).toEqual([]);

  const weekly = { ...quiet, rituals: { ...quiet.rituals, weekly: { rrule: "FREQ=WEEKLY;BYDAY=FR", time: "16:00" } } };
  expect((await api.lifeapp.tuneupPreview({ instanceId: id, answers: weekly })).add.map((a) => a.kind)).toEqual(["reminder"]);
  await (await api.lifeapp.tuneupApply({ instanceId: id, answers: weekly, acceptConflicts: [] })).result;
  expect(await reminders()).toEqual(["Time for your weekly review"]);

  await (await api.lifeapp.tuneupApply({ instanceId: id, answers: quiet, acceptConflicts: [] })).result;
  expect(await reminders()).toEqual([]);
});
