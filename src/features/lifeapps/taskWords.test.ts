/** The panel of a task says what its row and its menu say (design-mac 8: "Recurrence", "Estimate (min)", "3 · Soon"). */
import { expect, test, vi } from "vitest";
import { mockApi } from "@/test/helpers";
import type { Property } from "@/backend/types";
import { inTaskWords, partName, timeNeeded } from "./taskWords";

vi.setConfig({ testTimeout: 30_000 });

async function tasks(): Promise<(role: string) => Property> {
  const { api, backend } = await mockApi();
  const { pages } = await api.workspace.open({ id: backend.ctx.workspaceId() });
  for (const p of pages.filter((x) => x.kind === "database" && !x.deletedAt)) {
    const { properties } = await api.db.getSchema({ id: p.id });
    if (properties.some((x) => x.role === "task.status")) return (role) => properties.find((x) => x.role === role)!;
  }
  throw new Error("no tasks");
}

test("the parts of a task are said in plain words, and only on its panel", async () => {
  const of = await tasks();
  expect(partName(of("task.recurrence"))).toBe("Repeats");
  expect(partName(of("task.estimate"))).toBe("Time needed");
  expect(partName(of("task.due"))).toBe("Due");
  const prio = of("task.priority");
  const names = (p: Property) => (p.config.options as { name: string }[]).map((o) => o.name);
  expect(names(inTaskWords(prio))).toEqual(["High", "Medium", "Normal", "Low"]);
  expect(names(prio)[0]).toBe("1 · Today");
});

test("a name you gave is kept, with its number as it is", async () => {
  const mine = { ...(await tasks())("task.estimate"), name: "Hours" };
  expect(partName(mine)).toBe("Hours");
  expect(timeNeeded(mine, { t: "number", v: 3 })).toBeNull();
});

test("minutes are said as time", async () => {
  const p = (await tasks())("task.estimate");
  expect([10, 60, 90].map((v) => timeNeeded(p, { t: "number", v }))).toEqual(["10 min", "1 h", "1 h 30 min"]);
  expect(timeNeeded(p, { t: "number", v: null })).toBeNull();
});
