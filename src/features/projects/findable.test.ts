/** What a project can do is found by name in the palette. */
import { expect, test } from "vitest";
import { expectFindable } from "@/features/search/findable";
import { commands } from "./commands";

test("a project's tasks, by the words people type", () => {
  expectFindable([["add a task to this project", "project.addTask"], ["project task", "project.addTask"]], { commands });
});

test("asking for it is not taken for a task of that name", async () => {
  const { parseCapture } = await import("@/features/search/capture");
  expect(parseCapture("add a task to this project")).toBeNull();
  expect(parseCapture("add a task to the list of guests")).toMatchObject({ kind: "task" });
});
