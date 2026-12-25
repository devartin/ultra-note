/** An account whose balance nobody entered is never shown as money you have (newcomers, 2026-12-24). */
import { describe, expect, it } from "vitest";
import { mockApi } from "@/test/helpers";
import { needsBalance, toAccount } from "./ledger";

const NOW = Date.parse("2026-12-24T15:00:00Z");

async function money() {
  const { api } = await mockApi({ seed: "empty", freeze: NOW });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  const { instanceId } = await (await api.lifeapp.install({ appId: "money-hq", answers: {}, mode: "guided", disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
  const { id } = await api.finance.accountCreate({ instanceId, name: "Main", type: "checking" });
  const account = async () => toAccount((await api.finance.ledger({ instanceId })).accounts.find((a) => a.id === id)!);
  const add = (payee: string, amount: string) => api.finance.txnCreate({ instanceId, date: "2026-12-20", payee, amount, accountId: id });
  return { api, instanceId, id, account, add };
}

describe("an account nobody gave a balance", () => {
  it("still needs one after rows came in, whichever way they add up", async () => {
    const m = await money();
    expect(needsBalance(await m.account())).toBe(true);
    await m.add("Coffee", "-4.50");
    expect(needsBalance(await m.account())).toBe(true);
    await m.add("Client invoice", "3880");
    expect(needsBalance(await m.account())).toBe(true);
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: m.id, balanceToday: "5200" });
    expect(needsBalance(await m.account())).toBe(false);
  });

  it("an answer that needs no opening balance is an answer too: nothing in it, or just what the rows add up to", async () => {
    const m = await money();
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: m.id, balanceToday: "0" });
    expect(await m.account()).toMatchObject({ opening: 0, reconciled: "2026-12-24" });
    expect(needsBalance(await m.account())).toBe(false);
  });
});
