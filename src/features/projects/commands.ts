/** What can be done with the open project, by name in the palette. */
import { appInstalled, type AppCommand } from "@/app/commands";
import { currentRoute } from "@/app/router";
import { isProject, useTree } from "@/stores/tree";
import { projectRequest } from "./request";

const openProject = () => {
  const r = currentRoute();
  const page = r.t === "page" ? useTree.getState().byId.get(r.id) : undefined;
  return page && isProject(page) ? page.id : null;
};

export const commands: AppCommand[] = [
  {
    id: "project.addTask",
    title: "New task in this project",
    section: "Project",
    scope: "project",
    icon: "circle-check",
    keywords: ["add a task to this project", "project task", "to-do for this project"],
    when: () => appInstalled("life-os") && !!openProject(),
    run: () => projectRequest(openProject()),
  },
];
