/** "Move to…" (brief §2.2): where a page can go from its menu, so no move needs a drag. */
import { describe, expect, test } from "vitest";
import type { Id, PageMeta } from "@/backend/types";
import { appIndexOf } from "@/stores/tree";
import { moveTargets } from "./targets";

let n = 0;
const page = (id: Id, p: Partial<PageMeta> = {}): PageMeta =>
  ({ id, workspaceId: "w", parentId: null, kind: "doc", sortKey: `a${String(++n).padStart(3, "0")}`, title: id, createdAt: 0, updatedAt: 0, rev: 1, flags: {}, hasChildren: false, ...p }) as PageMeta;
const pages = [
  page("trip", { flags: { project: true } }),
  page("packing", { parentId: "trip" }),
  page("notes"),
  page("ideas", { parentId: "notes" }),
  page("deep", { parentId: "ideas" }),
  page("crm", { kind: "database" }),
  page("costs", { kind: "sheet" }),
  page("letter", { flags: { template: true } }),
  page("gone", { deletedAt: 5 }),
  page("hub", { kind: "dashboard", appInstanceId: "i" }),
  page("guide", { parentId: "hub", appInstanceId: "i" }),
];
const byId = new Map(pages.map((p) => [p.id, p]));
const children = new Map<Id | null, Id[]>();
for (const p of pages) children.set(p.parentId, [...(children.get(p.parentId) ?? []), p.id]);
const apps = appIndexOf([{ id: "i", appId: "habits", rootPageId: "hub", detached: false }]);
const of = (id: Id) => {
  const t = moveTargets({ byId, children }, id, apps);
  return { top: t.top, projects: t.projects.map((p) => p.id), documents: t.documents.map((p) => p.id) };
};

describe("moveTargets", () => {
  test("projects first, then every document that can hold it", () => {
    expect(of("crm")).toEqual({ top: false, projects: ["trip"], documents: ["notes", "packing", "ideas", "deep"] });
  });
  test("the top level only for a page that is inside something", () => {
    expect(of("packing").top).toBe(true);
    expect(of("notes").top).toBe(false);
  });
  test("never itself, anything inside it, a template, a deleted page or a page an app made", () => {
    expect(of("notes").documents).toEqual(["packing"]);
    expect(of("trip")).toMatchObject({ projects: [], documents: ["notes", "ideas", "deep"] });
  });
  test("an app moves into a project, not into a document", () => {
    expect(of("hub")).toEqual({ top: false, projects: ["trip"], documents: [] });
  });
});
