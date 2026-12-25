/** Every feature the calm screens moved one step away is found by its name in ⌘K (decision D3). */
import { test } from "vitest";
import { expectFindable } from "@/features/search/findable";
import { commands, places } from "./commands";

test("Tasks, Habits and the apps, by the words people type", () => {
  expectFindable(
    [
      ["new list", "tasks.newList"],
      ["finish weekly review", "tasks.review"],
      ["log review", "tasks.review"],
      ["inbox", "life-os:tasks:inbox"],
      ["someday", "life-os:tasks:someday"],
      ["waiting", "life-os:tasks:waiting"],
      ["done tasks", "life-os:tasks:done"],
      ["move all late tasks to today", "tasks.lateToday"],
      ["reschedule overdue", "tasks.lateToday"],
      ["remind me of a habit", "habits.remind"],
      ["habit reminder", "habits.remind"],
      ["new habit", "habits.new"],
      ["all habits", "habits:habits"],
      ["habit trends", "habits:stats"],
      ["show every grid", "habits.grids"],
      ["check in for yesterday", "habits:yesterday"],
      ["change tasks setup", "app.setup.life-os"],
      ["change habits setup", "app.setup.habits"],
      ["uninstall habits", "app.uninstall.habits"],
      ["uninstall money", "app.uninstall.money-hq"],
      ["turn tasks into plain pages", "app.detach.life-os"],
      ["detach tasks", "app.detach.life-os"],
      ["add taxes", "app.add.tax-organizer"],
      ["sample data", "app.sample.life-os"],
    ].map(([a, b]) => [a, b] as const),
    { commands, places },
  );
});
