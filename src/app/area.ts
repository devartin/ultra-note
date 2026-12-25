/**
 * Which place a screen belongs to (ALMANAC §1 "Area inks"): `writing`, `money` or `doing`, or none (Home, settings,
 * Trash, the app gallery). The route container carries it as `data-area` (routes.tsx, the side peek, a sidebar row),
 * and everything inside reads only the roles `--area`, `--area-text`, `--area-wash` and `--on-area`.
 */
import type { LifeAppInstance, PageMeta } from "@/backend/types";
import type { AppRoute } from "./router";

export type Area = "writing" | "money" | "doing";

const APP_AREA: Record<string, Area> = {
  "money-hq": "money",
  portfolio: "money",
  "tax-organizer": "money",
  "spreadsheet-studio": "writing",
  "life-os": "doing",
  habits: "doing",
};

export function areaOfApp(appId: string | undefined): Area | undefined {
  return appId ? APP_AREA[appId] : undefined;
}

type Instances = readonly Pick<LifeAppInstance, "id" | "appId" | "detached">[];

/** A page belongs to the app that made it (Money's Transactions table is still Money), else it is writing. */
export function areaOfPage(page: Pick<PageMeta, "appInstanceId"> | undefined, apps: Instances): Area {
  const owner = page?.appInstanceId ? apps.find((i) => i.id === page.appInstanceId && !i.detached) : undefined;
  return areaOfApp(owner?.appId) ?? "writing";
}

/** The area of a route; `page` is the open page's meta when the route has one. */
export function areaOfRoute(route: AppRoute, apps: Instances, page?: Pick<PageMeta, "appInstanceId">): Area | undefined {
  switch (route.t) {
    case "page":
    case "row":
    case "db":
    case "sheet":
      return areaOfPage(page, apps);
    case "app":
      return areaOfApp(apps.find((i) => i.id === route.instanceId)?.appId);
    case "markets":
      return "money";
    case "calendar":
      return "doing";
    default:
      return undefined;
  }
}
