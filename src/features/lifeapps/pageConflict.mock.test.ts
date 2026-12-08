/**
 * Which edits of an app page make a tune-up's rewrite a conflict in the browser preview, held to desktop
 * (crates/emp-store/src/lifeapps/build.rs `fp::page`, repo/lifeapps.rs `diff`; probes rv9 case A and rv10 case F on the
 * desktop build, r5-apps-pageconflict): a page is fingerprinted by its title and its content apart, and only an edit of
 * what the app rewrites (the content) is a conflict. A rename or a new icon is not: the rewrite goes ahead, keeps your
 * title and the old content as a "Before tune-up" version.
 */
import { describe, expect, test } from "vitest";
import { mockApi } from "@/test/helpers";

async function fresh() {
  const { api } = await mockApi({ seed: "empty" });
  await api.vault.create({ profile: "standard", autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  return { api, ws };
}
type Api = Awaited<ReturnType<typeof fresh>>["api"];

const T0 = { style: "simple", areas: ["work"], priority: "p1_p4" };
const T1 = { ...T0, priority: "top3" };

type Node = { type?: string; text?: string; content?: Node[] };
const docText = (n: Node | undefined): string => (!n ? "" : n.type === "text" ? (n.text ?? "") : (n.content ?? []).map(docText).join(" "));
const lines = (d: { update: { key: string; conflict: boolean }[] }) => d.update.map((u) => `${u.key}${u.conflict ? " (conflict)" : ""}`).sort();

async function setup(api: Api, wsId: string) {
  const id = (await (await api.lifeapp.install({ appId: "life-os", answers: T0, mode: "quick", disabledKeys: [], workspaceId: wsId, sampleData: false })).result).instanceId;
  const page = (await api.workspace.open({ id: wsId })).pages.find((p) => p.appInstanceId === id && p.kind !== "database" && !p.deletedAt && p.title === "How Tasks works")!;
  return { id, page: page.id };
}

describe("an app page you renamed or gave an icon is no conflict, as desktop (r5-apps-pageconflict)", () => {
  test("A: a renamed page is rewritten, keeps its title and a version, and is not offered again", { timeout: 30_000 }, async () => {
    const { api, ws } = await fresh();
    const { id, page } = await setup(api, ws.id);
    await api.page.updateMeta({ id: page, patch: { title: "My method" } });
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: T1 }))).toEqual(["method"]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: T1, acceptConflicts: [] })).result;
    const got = await api.page.get({ id: page });
    expect(docText(got.doc as Node)).toContain("Top 3 per day");
    expect(got.meta.title).toBe("My method");
    expect((await api.version.list({ targetId: page, targetKind: "page_doc" })).filter((v) => v.reason === "pre_lifeapp")).toHaveLength(1);
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: T1 }))).toEqual([]);
    // The next change is no conflict either, and your title still stands.
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: T0 }))).toEqual(["method"]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: T0, acceptConflicts: [] })).result;
    expect((await api.page.get({ id: page })).meta.title).toBe("My method");
  });

  test("F: a new icon is not an edit of the page", { timeout: 30_000 }, async () => {
    const { api, ws } = await fresh();
    const { id, page } = await setup(api, ws.id);
    await api.page.updateMeta({ id: page, patch: { icon: { t: "emoji", v: "🧭" } } });
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: T1 }))).toEqual(["method"]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: T1, acceptConflicts: [] })).result;
    expect(docText((await api.page.get({ id: page })).doc as Node)).toContain("Top 3 per day");
  });

  test("an edit of the page's text is a conflict, and declining it keeps your text", { timeout: 30_000 }, async () => {
    const { api, ws } = await fresh();
    const { id, page } = await setup(api, ws.id);
    const g = await api.page.get({ id: page });
    const doc = structuredClone(g.doc) as Node;
    let done = false;
    const walk = (n: Node) => {
      if (done) return;
      if (n.type === "text" && (n.text ?? "").length > 10) {
        n.text += " MY NOTE";
        done = true;
        return;
      }
      for (const c of n.content ?? []) walk(c);
    };
    walk(doc);
    await api.page.saveDoc({ ownerId: page, ownerKind: "page", doc: doc as never, baseRev: g.docRev });
    expect(lines(await api.lifeapp.tuneupPreview({ instanceId: id, answers: T1 }))).toEqual(["method (conflict)"]);
    await (await api.lifeapp.tuneupApply({ instanceId: id, answers: T1, acceptConflicts: [] })).result;
    expect(docText((await api.page.get({ id: page })).doc as Node)).toContain("MY NOTE");
  });
});
