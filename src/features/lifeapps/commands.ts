/**
 * Tasks, Habits and what can be done with any app, by name in the command palette (Money registers its own setup). The
 * older words ("tune up", "detach", "stats") still find them. Dialogs live on their screens: each command goes there and
 * asks (request.ts).
 */
import { appInstalled, installedApp, type AppCommand } from "@/app/commands";
import { navigate } from "@/app/router";
import type { FeaturePlace } from "@/features/search/places";
import { APP_ORDER, appName, DETACHABLE_APPS, SAMPLE_APPS } from "./identity";
import { appsRequest, habitsRequest, tasksRequest } from "./request";

const tasks = () => appInstalled("life-os");
const habits = () => appInstalled("habits");
const ICON: Record<string, string> = { "life-os": "circle-check", habits: "repeat", "money-hq": "wallet", portfolio: "chart-pie", "tax-organizer": "receipt-text", "spreadsheet-studio": "sheet" };

const perApp = (id: string): AppCommand[] => {
  const name = appName(id);
  const base = { section: "Apps", scope: id as AppCommand["scope"], searchOnly: true, icon: ICON[id] };
  const there = () => appInstalled(id);
  const word = name.toLowerCase();
  return [
    { ...base, id: `app.add.${id}`, title: `Add ${name}`, scope: "apps", keywords: [`set up ${word}`, `install ${word}`], when: () => !there(), run: () => navigate({ t: "lifeapps", appId: id }) },
    ...(id === "money-hq" ? [] : [{ ...base, id: `app.setup.${id}`, title: `Change ${name} setup`, keywords: [`${word} setup`, "tune up", `${word} questions`], when: there, run: () => void appsRequest.ask({ do: "setup", appId: id }) }]),
    ...(SAMPLE_APPS.has(id)
      ? [
          { ...base, id: `app.sample.${id}`, title: () => (installedApp(id)?.hasSampleData ? `Remove sample data from ${name}` : `Add sample data to ${name}`), keywords: ["sample data", "example rows", `${word} sample`], when: there, run: () => void sample(id) },
        ]
      : []),
    ...(DETACHABLE_APPS.has(id)
      ? [{ ...base, id: `app.detach.${id}`, title: `Turn ${name} into plain pages`, keywords: ["detach", `detach ${word}`, "ordinary pages"], when: there, run: () => void appsRequest.ask({ do: "leave", appId: id, how: "detach" }) }]
      : []),
    { ...base, id: `app.uninstall.${id}`, title: `Uninstall ${name}`, keywords: [`remove ${word}`, `delete ${word}`], danger: true, when: there, run: () => void appsRequest.ask({ do: "leave", appId: id, how: "uninstall" }) },
  ];
};

async function sample(id: string): Promise<void> {
  const inst = installedApp(id);
  if (inst) await (await import("./sample")).setSampleData(inst, !inst.hasSampleData);
}

export const commands: AppCommand[] = [
  { id: "tasks.newList", title: "New list", section: "Tasks", scope: "life-os", icon: "list-plus", keywords: ["add a list", "task list", "new project of tasks"], when: tasks, run: () => void tasksRequest.ask({ do: "newList" }, "lists") },
  { id: "tasks.lateToday", title: "Move all late tasks to today", section: "Tasks", scope: "life-os", searchOnly: true, icon: "calendar-check", keywords: ["reschedule late tasks", "overdue tasks", "reschedule overdue", "catch up"], when: tasks, run: () => void import("./moveTasks").then((m) => m.moveLateToToday()) },
  { id: "tasks.review", title: "Finish weekly review", section: "Tasks", scope: "life-os", searchOnly: true, icon: "list-checks", keywords: ["log review", "weekly review", "tidy up tasks"], when: tasks, run: () => go("life-os", "review") },
  { id: "habits.new", title: "New habit", section: "Habits", scope: "habits", icon: "repeat", keywords: ["add a habit", "start a habit", "track a habit"], when: habits, run: () => void habitsRequest.ask({ do: "new" }) },
  { id: "habits.remind", title: "Remind me of a habit", section: "Habits", scope: "habits", searchOnly: true, icon: "bell", keywords: ["habit reminder", "nudge", "daily reminder", "habit time"], when: habits, run: () => void habitsRequest.ask({ do: "remind" }, "habits") },
  { id: "habits.grids", title: "Show every habit grid", section: "Habits", scope: "habits", searchOnly: true, icon: "grid-3x3", keywords: ["heatmap", "show every grid", "20 weeks"], when: habits, run: () => void habitsRequest.ask({ do: "grids" }, "habits") },
  ...APP_ORDER.flatMap(perApp),
];

function go(appId: string, tab: string): void {
  const id = installedApp(appId)?.id;
  if (id) navigate({ t: "app", instanceId: id, tab });
}

export const places: FeaturePlace[] = [
  { appId: "habits", tab: "yesterday", title: "Check in for yesterday", keywords: ["yesterday’s habits", "forgot a habit"] },
];
