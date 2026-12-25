/** Several files at once: every one is accounted for, one result, one way back (everything-else#7 and #10). */
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { FileGrant } from "@/backend/types";

const calls: [string, unknown][] = [];
vi.mock("@/backend", () => {
  const job = (name: string, id: string, result: unknown, req: unknown) => {
    calls.push([name, req]);
    return Promise.resolve({ jobId: id, result: result instanceof Error ? Promise.reject(result) : Promise.resolve(result) });
  };
  return {
    errorMessage: (e: Error) => e.message,
    hasCode: () => false,
    api: {
      import: {
        detect: ({ grantId }: { grantId: string }) => (grantId === "locked" ? Promise.reject(new Error("Couldn’t open it")) : Promise.resolve({ kind: { md: "markdown", csv: "csv", ofx: "ofx", dir: "markdown_folder", exe: "unknown", bad: "xlsx", bak: "empbackup" }[grantId.split(".").pop()!], details: {} })),
        markdown: (req: { grantId: string }) => job("markdown", `job:${req.grantId}`, { pages: req.grantId.endsWith("dir") ? 12 : 1, warnings: [], rootIds: req.grantId.endsWith("dir") ? ["a", "b"] : ["page"] }, req),
        undo: (req: unknown) => (calls.push(["undo", req]), Promise.resolve({ removed: 3 })),
      },
      db: { importCsv: (req: unknown) => job("csv", "job:csv", { databaseId: "db", inserted: 340, warnings: ["2 values were left empty."] }, req) },
      sheet: { importFile: (req: unknown) => job("xlsx", "job:x", new Error("The file is damaged"), req) },
      page: { getMeta: () => Promise.resolve([{ title: "Trip notes" }]), delete: (req: unknown) => (calls.push(["delete", req]), Promise.resolve()) },
    },
  };
});

const { fateOf, findOut, importAll, summaryOf, undoAll } = await import("./importRun");
const file = (id: string): FileGrant => ({ grantId: id, displayName: id, size: 1 });
const where = { workspaceId: "w", parentId: "kitchen" };

beforeEach(() => void calls.splice(0));

describe("a drop of several files", () => {
  test("each is read and has a place: in here, into Money, in Settings, or nowhere, and one that can’t be read says why", async () => {
    const found = await findOut(["m1.md", "m2.csv", "notes.dir", "may.ofx", "old.bak", "setup.exe", "locked"].map(file));
    expect(found.map(fateOf)).toEqual(["import", "import", "import", "money", "backup", "no", "no"]);
    expect(found[6].why).toBe("Couldn’t open it");
  });

  test("all of them go in, where the open project is; one that fails does not stop the others", async () => {
    const found = await findOut(["m1.md", "broken.bad", "m2.csv", "notes.dir"].map(file));
    const seen: number[] = [];
    const out = await importAll(found, where, (at) => void seen.push(at));
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(out.failed).toEqual([{ name: "broken.bad", why: "The file is damaged" }]);
    expect(summaryOf(out.made)).toBe("Imported 13 pages and 1 database (340 rows).");
    expect(calls.map(([name]) => name)).toEqual(["markdown", "xlsx", "csv", "markdown"]);
    expect(calls[0][1]).toMatchObject(where);
    expect(calls[2][1]).toMatchObject({ target: { ...where, title: "m2" } });
    // One Undo takes it all back, last first; the database waits in Trash.
    calls.splice(0);
    expect(await undoAll(out.made)).toBe(7);
    expect(calls).toEqual([["undo", { importJobId: "job:notes.dir" }], ["delete", { ids: ["db"] }], ["undo", { importJobId: "job:m1.md" }]]);
  });

  test("one file says what it became by name", async () => {
    const one = async (id: string) => summaryOf((await importAll(await findOut([file(id)]), where, () => undefined)).made);
    expect(await one("m1.md")).toBe("Imported “Trip notes”.");
    expect(await one("m2.csv")).toBe("Created “m2” with 340 rows.");
    expect(await one("notes.dir")).toBe("Imported 12 pages.");
  });
});
