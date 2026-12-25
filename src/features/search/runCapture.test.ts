/** What a capture leaves behind (⌘K and Home's field): one undo, whichever way it is asked for, and word to Home. */
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";

const rows = new Set<string>();
let n = 0;
vi.mock("./capture", () => ({
  commitCapture: async (c: { due?: Date }, o: { view: (r: { t: "row"; id: string }) => void }) => {
    const id = `row${++n}`;
    rows.add(id);
    return { title: "Added to Tasks", detail: c.due ? "Fri, Nov 27" : undefined, view: () => o.view({ t: "row", id }), undo: async () => void rows.delete(id) };
  },
}));
const toasts: { title: string; undo: () => void }[] = [];
vi.mock("@/ui/Toast", () => {
  const toast = (o: { title: string; action?: { onClick: () => void } }) => {
    toasts.push({ title: o.title, undo: () => o.action?.onClick() });
    return `t${toasts.length}`;
  };
  return { toast: Object.assign(toast, { dismiss: () => undefined, error: () => "e" }) };
});
vi.mock("@/app/router", () => ({ navigate: vi.fn() }));
vi.mock("@/stores/ui", () => ({ useUi: { getState: () => ({ openPeek: vi.fn() }) } }));

const bus = new EventTarget();
vi.stubGlobal("window", bus);
afterAll(() => vi.unstubAllGlobals());

import { useUndo } from "@/stores/undo";
import { runCapture } from "./runCapture";

const settle = () => new Promise((r) => setTimeout(r, 0));
const milk = { kind: "task" as const, title: "buy milk", hasTime: false, tags: [] };

describe("runCapture", () => {
  const heard: unknown[] = [];
  bus.addEventListener("emp:captured", (e) => heard.push((e as CustomEvent).detail));
  beforeEach(() => {
    rows.clear();
    n = 0;
    heard.length = 0;
    toasts.length = 0;
    useUndo.getState().clear();
  });

  test("⌘Z right after adding a task takes that task back", async () => {
    expect(await runCapture(milk)).toBe(true);
    expect([...rows]).toEqual(["row1"]);
    expect(await useUndo.getState().undo()).toBe(true);
    expect(rows.size).toBe(0);
  });

  test("done again, then taken back again: always the task that is there now", async () => {
    await runCapture(milk);
    await useUndo.getState().undo();
    await useUndo.getState().redo();
    expect([...rows]).toEqual(["row2"]);
    await useUndo.getState().undo();
    expect(rows.size).toBe(0);
  });

  test("the toast's Undo uses the same command, so ⌘Z after it does nothing more", async () => {
    await runCapture(milk);
    toasts[0].undo();
    await settle();
    expect(rows.size).toBe(0);
    expect(await useUndo.getState().undo()).toBe(false);
  });

  test("Home hears which task was added and when it is taken back, so it stays in sight until then", async () => {
    await runCapture(milk);
    await useUndo.getState().undo();
    await runCapture({ ...milk, due: new Date(2026, 10, 27) });
    expect(heard).toEqual([
      { kind: "task", id: "row1", title: "buy milk", dated: false },
      { kind: "task", id: "row1", title: "buy milk", dated: false, undone: true },
      { kind: "task", id: "row2", title: "buy milk", dated: true },
    ]);
  });
});
