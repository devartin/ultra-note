/** What a command can ask of an app's screen, or of the Apps page, once it is open (search/appRequest.ts). */
import { appRequest } from "@/features/search/appRequest";

export type TasksAction = { do: "newList" };
export const tasksRequest = appRequest<TasksAction>("life-os");

export type HabitsAction = { do: "new" } | { do: "grids" } | { do: "remind" };
export const habitsRequest = appRequest<HabitsAction>("habits");

/** The question before an app goes is asked on the Apps page, wherever it was asked for. */
export type AppsAction = { do: "leave"; appId: string; how: "uninstall" | "detach" } | { do: "setup"; appId: string };
export const appsRequest = appRequest<AppsAction>(() => ({ t: "lifeapps" }));
