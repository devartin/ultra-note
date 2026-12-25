/** Changing workspace leaves the old one's history, side peek and undo behind. */
import { beforeEach, describe, expect, test, vi } from "vitest";

const { calls, open, remove, state } = vi.hoisted(() => {
  const calls: string[] = [];
  const open = vi.fn(async (id: string) => void calls.push(`open ${id}`));
  const remove = vi.fn(async ({ id }: { id: string }) => void calls.push(`delete ${id}`));
  return { calls, open, remove, state: { workspace: { id: "w1" }, workspaces: [{ id: "w1", name: "Home" }, { id: "w2", name: "Work" }], open } };
});
vi.mock("@/stores/workspace", () => ({ useWorkspace: { getState: () => state, setState: (f: (s: typeof state) => object) => Object.assign(state, f(state)) } }));
vi.mock("@/backend", () => ({ api: { workspace: { delete: remove } }, hasCode: () => false, isApiError: () => false, errorMessage: () => "no" }));
const { closePeek } = vi.hoisted(() => ({ closePeek: vi.fn() }));
vi.mock("@/stores/ui", () => ({ useUi: { getState: () => ({ closePeek }) } }));
vi.mock("@/ui/Toast", () => ({ toast: Object.assign(() => "t", { error: vi.fn(() => "e"), dismiss: () => undefined }) }));

import { useNav } from "@/stores/nav";
import { useUndo } from "@/stores/undo";
import { deleteWorkspace, switchWorkspace } from "./workspaces";

describe("switchWorkspace", () => {
  beforeEach(() => {
    useUndo.getState().clear();
    useNav.setState({ route: { t: "page", id: "old" }, back: [{ t: "home" }], forward: [] });
  });

  test("⌘Z and Back never reach into the workspace you left", async () => {
    useUndo.getState().push({ label: "Move to Trash", do: () => undefined, undo: () => undefined });
    expect(await switchWorkspace("w2")).toBe(true);
    expect(useUndo.getState().last()).toBeNull();
    expect(useNav.getState()).toMatchObject({ route: { t: "home" }, back: [], forward: [] });
    expect(closePeek).toHaveBeenCalled();
  });

  test("one that can't be opened changes nothing", async () => {
    open.mockRejectedValueOnce(new Error("no"));
    useUndo.getState().push({ label: "Move to Trash", do: () => undefined, undo: () => undefined });
    expect(await switchWorkspace("w2")).toBe(false);
    expect(useUndo.getState().last()).toBe("Move to Trash");
    expect(useNav.getState().route).toEqual({ t: "page", id: "old" });
  });
});

describe("deleteWorkspace", () => {
  beforeEach(() => {
    calls.length = 0;
    state.workspace = { id: "w1" };
    state.workspaces = [{ id: "w1", name: "Home" }, { id: "w2", name: "Work" }];
  });

  test("the open one: goes to another first, so nothing on screen belongs to what is being deleted", async () => {
    expect(await deleteWorkspace("w1")).toBe(true);
    expect(calls).toEqual(["open w2", "delete w1"]);
    expect(state.workspaces.map((w) => w.id)).toEqual(["w2"]);
  });

  test("another one: stays where you are", async () => {
    expect(await deleteWorkspace("w2")).toBe(true);
    expect(calls).toEqual(["delete w2"]);
  });

  test("never the only one, and a failure keeps it in the list", async () => {
    state.workspaces = [{ id: "w1", name: "Home" }];
    expect(await deleteWorkspace("w1")).toBe(false);
    expect(calls).toEqual([]);
    state.workspaces = [{ id: "w1", name: "Home" }, { id: "w2", name: "Work" }];
    remove.mockRejectedValueOnce(new Error("no"));
    expect(await deleteWorkspace("w2")).toBe(false);
    expect(state.workspaces).toHaveLength(2);
  });
});
