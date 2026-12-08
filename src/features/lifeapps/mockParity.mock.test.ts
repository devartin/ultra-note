/**
 * The browser preview's setups and tune-ups list and apply what desktop does (r5-apps-mockparity). The expected lines
 * are the desktop's own, read from the real app by the lane's parity probe: Tasks always has Priority, Quadrant and the
 * "Urgent and important" board; an app's front page is a dashboard; a budget method change rewrites category values;
 * a shared household adds the Shared category; Investments lists target and account rows; a currency-only tune-up
 * moves the money columns (and their amounts) of every database that holds amounts, a column whose currency you chose
 * yourself being a conflict; and applying tells every app database it changed.
 */
import { describe, expect, test } from "vitest";
import { mockApi } from "@/test/helpers";
import type { EventMap } from "@/backend/types";

async function fresh() {
  const { api, backend } = await mockApi({ seed: "empty" });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, backend, ws };
}
type Api = Awaited<ReturnType<typeof fresh>>["api"];
/** Another workspace (an app is set up once per workspace). */
const newWs = async (api: Api, name: string) => (await api.workspace.create({ name })).id;
type Diff = Awaited<ReturnType<Api["lifeapp"]["tuneupPreview"]>>;

const install = async (api: Api, wsId: string, appId: string, answers: Record<string, unknown>) =>
  (await (await api.lifeapp.install({ appId, answers, mode: "quick", disabledKeys: [], workspaceId: wsId, sampleData: false })).result).instanceId;
const stored = async (api: Api, wsId: string, id: string) =>
  ((await api.lifeapp.instances({ workspaceId: wsId })).find((i) => i.id === id) as unknown as { answers?: Record<string, unknown> }).answers ?? {};
/** A preview as the probe prints it: `key[fields]`, `kind:key`, sorted. */
const lines = (d: Diff) => ({
  update: d.update.map((u) => `${u.key}[${u.fields.join("+")}]${u.conflict ? " (conflict)" : ""}`).sort(),
  add: d.add.map((a) => `${a.kind}:${a.key}`).sort(),
  remove: (d.remove ?? []).map((a) => `${a.kind}:${a.key}`).sort(),
});
const dbOf = async (api: Api, wsId: string, instanceId: string, title: string) => {
  const page = (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === instanceId && p.kind === "database" && !p.deletedAt && p.title === title);
  if (!page) throw new Error(`${title} was not made`);
  return page.id;
};
/** The rows of a database as `title|col…`, select cells by option name, sorted. */
async function rows(api: Api, dbId: string, cols: string[] = []): Promise<string[]> {
  const sc = await api.db.getSchema({ id: dbId });
  const q = await api.db.query({ databaseId: dbId, window: { offset: 0, limit: 500 }, reqId: 1 });
  const cell = (name: string, r: { values: Record<string, unknown> }) => {
    const p = sc.properties.find((x) => x.name === name);
    const v = p ? (r.values[p.id] as { t: string; v: unknown } | undefined) : undefined;
    if (!v || v.v == null) return "";
    if (v.t === "select") return ((p!.config.options as { id: string; name: string }[] | undefined) ?? []).find((o) => o.id === v.v)?.name ?? String(v.v);
    if (v.t === "text") return (v.v as { text: string }[]).map((x) => x.text).join("");
    return String(v.v);
  };
  return ("rows" in q ? q.rows : []).map((r) => [cell(sc.properties.find((p) => p.id === sc.database.primaryPropId)!.name, r), ...cols.map((c) => cell(c, r))].join("|")).sort();
}

describe("mock setups and tune-ups match desktop (r5-apps-mockparity)", () => {
  test("#4 Tasks has Priority, Quadrant and the Urgent and important board whatever the method", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    for (const priority of ["eisenhower", "p1_p4", "top3"]) {
      const wsId = priority === "eisenhower" ? ws.id : await newWs(api, `Tasks ${priority}`);
      const id = await install(api, wsId, "life-os", { style: "simple", areas: ["work"], priority });
      const sc = await api.db.getSchema({ id: await dbOf(api, wsId, id, "Tasks") });
      const props = sc.properties.map((p) => `${p.name}:${p.type}`);
      // As desktop's Tasks (life-os.json), property for property.
      expect(props.sort(), priority).toEqual(
        ["Area:relation", "Completed at:date", "Context:multi_select", "Done:checkbox", "Due:date", "Energy:select", "Estimate (min):number", "List:relation", "Priority:select", "Quadrant:select", "Recurrence:recurrence", "Scheduled:date", "Source:text", "Status:status", "Title:title", "Top 3:checkbox", "Waiting on:text"].sort(),
      );
      expect(sc.views.map((v) => v.name).sort(), priority).toEqual(["Board", "Completed", "Due", "Inbox", "Someday", "Upcoming", "Urgent and important", "Waiting"]);
      const quadrant = sc.properties.find((p) => p.name === "Quadrant")!;
      expect(quadrant.role).toBe("task.quadrant");
      expect(sc.properties.find((p) => p.name === "Priority")!.role).toBe("task.priority");
      expect(sc.views.find((v) => v.name === "Urgent and important")?.groupBy?.prop).toBe(quadrant.id);
    }
  });

  test("#5 an app's front page is a dashboard, as desktop makes it", { timeout: 30_000 }, async () => {
    const { api, ws } = await fresh();
    for (const appId of ["money-hq", "life-os"]) {
      const id = await install(api, ws.id, appId, {});
      const inst = (await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.id === id)!;
      const root = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.id === inst.rootPageId);
      expect(root?.kind, appId).toBe("dashboard");
    }
  });

  test("#1 a budget method change rewrites category values (not a 'group' field)", { timeout: 30_000 }, async () => {
    const { api, ws } = await fresh();
    const id = await install(api, ws.id, "money-hq", {});
    const d = lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: { method: "zero_based" } }));
    const rowsChanged = d.update.filter((u) => u.startsWith("categories.row:"));
    expect(rowsChanged.length).toBeGreaterThan(0);
    for (const u of rowsChanged) expect(u).toMatch(/\[values\]$/);
  });

  test("#2 a shared household adds the Shared category, at setup and in a tune-up", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const joint = { household: { mode: "partner_joint", dependents: 0, splitPct: 50 } };
    const a = await install(api, ws.id, "money-hq", joint);
    expect(await rows(api, await dbOf(api, ws.id, a, "Categories"), ["Group"])).toContain("Shared|Needs");
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: a, answers: await stored(api, ws.id, a) })).add).toEqual([]);

    const ws2 = await newWs(api, "Single");
    const b = await install(api, ws2, "money-hq", {});
    const cats = await dbOf(api, ws2, b, "Categories");
    expect((await rows(api, cats)).filter((r) => r === "Shared")).toEqual([]);
    const next = { ...(await stored(api, ws2, b)), ...joint };
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: b, answers: next })).add).toContain("row:categories.row:Shared");
    await (await api.lifeapp.tuneupApply({ instanceId: b, answers: next, acceptConflicts: [] })).result;
    expect((await rows(api, cats, ["Group"])).filter((r) => r.startsWith("Shared|"))).toEqual(["Shared|Needs"]);
    // Made once: the next tune-up lists nothing more for it.
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: b, answers: next })).add).toEqual([]);
  });

  test("#3 Investments lists target rows for a preset or band change, and account rows for a new account", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const acc = [{ name: "Brokerage", broker: "", currency: "USD", type: "taxable", taxTreatment: "taxable" }];
    const p0 = { accounts: acc, targets: { preset: "sixty_forty", age: 40, custom: [] }, rebalance: { mode: "hybrid", calendar: "annual", bandAbs: 7.5, bandRel: 20, cashFlowFirst: true, avoidTaxableSells: true, minTrade: 50 } };
    const id = await install(api, ws.id, "portfolio", p0);
    const targets = await dbOf(api, ws.id, id, "Target allocation");
    // portfolio.json's 60/40 rows, named and weighted as desktop makes them.
    expect((await rows(api, targets, ["Target %"])).map((r) => r.split("|").slice(0, 2).join("|"))).toEqual(["Bonds|40", "International|20", "US equity|40"]);
    const saved = await stored(api, ws.id, id);
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: saved }))).toEqual({ update: [], add: [], remove: [] });

    const preset = lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: { ...saved, targets: { preset: "three_fund", age: 40, custom: [] } } }));
    expect(preset.add).toEqual(["row:targets.row:three_fund:bonds", "row:targets.row:three_fund:intl_developed", "row:targets.row:three_fund:us_equity"]);
    expect(preset.remove).toEqual(["row:targets.row:sixty_forty:bonds", "row:targets.row:sixty_forty:intl_developed", "row:targets.row:sixty_forty:us_equity"]);

    const band = lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: { ...saved, rebalance: { ...p0.rebalance, bandAbs: 5 } } }));
    expect(band.update).toEqual(expect.arrayContaining(["targets.row:sixty_forty:bonds[values]", "targets.row:sixty_forty:intl_developed[values]", "targets.row:sixty_forty:us_equity[values]"]));

    const roth = { name: "Roth", broker: "", currency: "USD", type: "roth_ira", taxTreatment: "free" };
    const more = { ...saved, accounts: [...acc, roth] };
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: more })).add).toEqual(["row:inv_accounts.row:Roth"]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: more, acceptConflicts: [] })).result;
    expect(await rows(api, await dbOf(api, ws.id, id, "Investment accounts"), ["Type"])).toEqual(expect.arrayContaining(["Brokerage|Taxable", "Roth|Roth IRA"]));
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: more }))).toEqual({ update: [], add: [], remove: [] });

    // Applying a band change writes the new bands into the rows.
    const banded = { ...more, rebalance: { ...p0.rebalance, bandAbs: 5 } };
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: banded, acceptConflicts: [] })).result;
    expect(await rows(api, targets, ["Band (pp)"])).toEqual(["Bonds|5", "International|5", "US equity|5"]);
  });

  test("#6 a currency-only tune-up moves the money columns, and their amounts, of every database that holds amounts; #7 every app database hears it", { timeout: 60_000 }, async () => {
    const { api, backend, ws } = await fresh();
    const cur = (code: string, numberFormat: string) => ({ code, numberFormat, monthStartDay: 1 });
    // With sample data, as desktop's parity probe sets it up (r5-apps-currency): the sample ledger is in pounds too.
    const id = (await (await api.lifeapp.install({ appId: "money-hq", answers: { currency: cur("GBP", "en-GB") }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const amountsIn = async (titles: string[], code: string, when: string) => {
      for (const title of titles) {
        const dbId = await dbOf(api, ws.id, id, title);
        const sc = await api.db.getSchema({ id: dbId });
        const money = sc.properties.filter((p) => p.type === "money");
        expect(money.length, `${title} has money columns`).toBeGreaterThan(0);
        for (const p of money) expect((p.config as { currency?: string }).currency, `${when}: ${title} · ${p.name}`).toBe(code);
        const q = await api.db.query({ databaseId: dbId, window: { offset: 0, limit: 500 }, reqId: 1 });
        for (const r of "rows" in q ? q.rows : []) {
          for (const p of money) {
            const v = r.values[p.id] as { t: string; cur?: string } | undefined;
            if (v?.t === "money") expect(v.cur, `${when}: an amount in ${title} · ${p.name}`).toBe(code);
          }
        }
      }
    };
    // Money's figures are in the chosen currency (r5-apps-currency D1): Home's glance and the overview.
    const figuresIn = async (code: string, when: string) => {
      const g = await api.finance.glance({ instanceId: id });
      expect(g.currency, `${when}: Home's glance`).toBe(code);
      const o = await api.finance.overview({ instanceId: id, month: g.month });
      for (const [k, m] of Object.entries({ netWorth: o.netWorth, assets: o.assets, liabilities: o.liabilities, netWorthDelta30d: o.netWorthDelta30d })) expect(m.currency, `${when}: overview ${k}`).toBe(code);
    };
    const titles = ["Accounts", "Transactions", "Budgets", "Goals", "Net worth snapshots"];
    await amountsIn(titles, "GBP", "setup");
    await figuresIn("GBP", "setup");

    const eur = { ...(await stored(api, ws.id, id)), currency: cur("EUR", "de-DE") };
    const d = lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: eur }));
    // Desktop's list for this change (parity probe m6_gbp_eur): each database by its schema, none a conflict.
    expect(d.update.filter((u) => u.includes("[schema]"))).toEqual(["accounts", "budgets", "categories", "goals", "networth", "recurring", "subscriptions", "transactions"].map((k) => `${k}[schema]`));

    const inst = (await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.id === id)!;
    const appDbs = (await api.workspace.open({ id: ws.id })).pages.filter((p) => p.appInstanceId === inst.id && p.kind === "database" && !p.deletedAt).map((p) => p.id);
    await new Promise((r) => setTimeout(r, 20));
    const seen: EventMap["db:changed"][] = [];
    const off = backend.listen("db:changed", (e) => seen.push(e));
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: eur, acceptConflicts: [] })).result;
    await new Promise((r) => setTimeout(r, 20));
    off();
    const heard = new Set(seen.filter((e) => !e.dependent).map((e) => e.databaseId));
    for (const db of appDbs) expect(heard.has(db), `db:changed for ${db}`).toBe(true);
    await amountsIn(titles, "EUR", "after the tune-up to euros");
    await figuresIn("EUR", "after the tune-up to euros");
    // Nothing is left to do, and the moved amounts are not taken for your edits.
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: eur })).update).toEqual([]);

    // You rename a money column: a tune-up back to pounds moves its currency, keeps your name, no conflict.
    const accounts = await dbOf(api, ws.id, id, "Accounts");
    const opening = (await api.db.getSchema({ id: accounts })).properties.find((p) => p.name === "Opening balance")!;
    await api.db.propertyUpdate({ id: opening.id, patch: { name: "Starting balance" } });
    const gbp = { ...eur, currency: cur("GBP", "en-GB") };
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: gbp })).update.filter((u) => u.includes("(conflict)"))).toEqual([]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: gbp, acceptConflicts: [] })).result;
    await amountsIn(titles, "GBP", "after the tune-up back to pounds");
    expect((await api.db.getSchema({ id: accounts })).properties.some((p) => p.name === "Starting balance"), "your column name stays").toBe(true);
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: gbp })).update).toEqual([]);

    // You set a money column's currency yourself: that database is a conflict, kept unless you take the app's version.
    const goals = await dbOf(api, ws.id, id, "Goals");
    const target = (await api.db.getSchema({ id: goals })).properties.find((p) => p.type === "money")!;
    await api.db.propertyUpdate({ id: target.id, patch: { config: { currency: "JPY" } } });
    const conflicts = (dd: Diff) => dd.update.filter((u) => u.conflict).map((u) => u.key);
    expect(conflicts(await api.lifeapp.tuneupPreview({ instanceId: id, answers: eur }))).toEqual(["goals"]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: eur, acceptConflicts: [] })).result;
    await amountsIn(["Accounts", "Transactions", "Budgets"], "EUR", "after a tune-up with a declined conflict");
    const kept = (await api.db.getSchema({ id: goals })).properties.find((p) => p.id === target.id)!;
    expect((kept.config as { currency?: string }).currency, "your currency stays").toBe("JPY");
    // The declined change is offered again, still as a conflict, until you take it.
    expect(conflicts(await api.lifeapp.tuneupPreview({ instanceId: id, answers: eur }))).toEqual(["goals"]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: eur, acceptConflicts: ["goals"] })).result;
    await amountsIn(titles, "EUR", "after taking the app's version");
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: eur })).update).toEqual([]);
  });

  test("r5-apps-sample: sample data never takes over your account; a sample account of its name becomes yours", { timeout: 60_000 }, async () => {
    const { api, ws } = await fresh();
    const accounts = [
      { name: "roth IRA", broker: "My Broker", currency: "USD", type: "roth_ira", taxTreatment: "free" },
      { name: "Brokerage", broker: "", currency: "USD", type: "taxable", taxTreatment: "taxable" },
    ];
    const id = (await (await api.lifeapp.install({ appId: "portfolio", answers: { accounts }, mode: "quick", disabledKeys: [], workspaceId: ws.id, sampleData: true })).result).instanceId;
    const acctDb = await dbOf(api, ws.id, id, "Investment accounts");
    const sc = await api.db.getSchema({ id: acctDb });
    const all = async () => {
      const q = await api.db.query({ databaseId: acctDb, window: { offset: 0, limit: 500 }, reqId: 1 });
      return ("rows" in q ? q.rows : []).map((r) => {
        const t = r.values[sc.database.primaryPropId] as { t: string; v: { text: string }[] } | undefined;
        const broker = r.values[sc.properties.find((p) => p.name === "Broker")!.id] as { t: string; v: { text: string }[] } | undefined;
        return { id: r.id, name: t?.t === "text" ? t.v.map((x) => x.text).join("") : "", broker: broker?.t === "text" ? broker.v.map((x) => x.text).join("") : "", sample: !!r.sample };
      });
    };
    const rowsNow = await all();
    const lower = rowsNow.map((r) => r.name.toLowerCase());
    expect(new Set(lower).size, `one account per name: ${rowsNow.map((r) => r.name).join(", ")}`).toBe(lower.length);
    const roth = rowsNow.find((r) => r.name.toLowerCase() === "roth ira")!;
    // Yours as you typed it, with your broker, and not sample data.
    expect(roth).toMatchObject({ name: "roth IRA", broker: "My Broker", sample: false });
    // The sample trades meant for the sample Roth IRA are on yours.
    const txDb = await dbOf(api, ws.id, id, "Investment transactions");
    const txSc = await api.db.getSchema({ id: txDb });
    const acctProp = txSc.properties.find((p) => p.type === "relation" && (p.config as { targetDatabaseId?: string }).targetDatabaseId === acctDb)!;
    const tq = await api.db.query({ databaseId: txDb, window: { offset: 0, limit: 1000 }, reqId: 2 });
    const onRoth = ("rows" in tq ? tq.rows : []).filter((r) => ((r.values[acctProp.id] as { v?: string[] } | undefined)?.v ?? []).includes(roth.id));
    expect(onRoth.length, "sample trades in your Roth IRA").toBeGreaterThan(0);
    // Removing sample data keeps your accounts.
    await api.lifeapp.sampleData({ instanceId: id, on: false });
    const left = (await all()).map((r) => r.name).sort();
    expect(left).toEqual(["Brokerage", "roth IRA"]);
  });
});
