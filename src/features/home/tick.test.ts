/** ⌘Z on Home takes back the last tick (newcomer: it brought back a deleted page instead). */
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/ui/Toast", () => ({ toast: Object.assign(() => "t", { dismiss: () => undefined, error: () => "e" }) }));

import { useUndo } from "@/stores/undo";
import { ticked } from "./tick";

describe("a tick on Home", () => {
  beforeEach(() => useUndo.getState().clear());

  test("is the last thing ⌘Z takes back, and ⇧⌘Z ticks it again", async () => {
    const restore = vi.fn();
    useUndo.getState().push({ label: "Move to Trash", do: () => undefined, undo: restore });
    let done = true;
    ticked("task", true, (v) => void (done = v));
    expect(useUndo.getState().last()).toBe("Complete task");
    await useUndo.getState().undo();
    expect(done).toBe(false);
    expect(restore).not.toHaveBeenCalled();
    await useUndo.getState().redo();
    expect(done).toBe(true);
  });

  test("unticking is a change of its own", async () => {
    let done = false;
    ticked("habit", false, (v) => void (done = v));
    expect(useUndo.getState().last()).toBe("Uncheck habit");
    await useUndo.getState().undo();
    expect(done).toBe(true);
  });
});
