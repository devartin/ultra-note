/** Which pages show an app's set-up themselves. Everywhere else the shell shows it over the page (ProjectDialogs). */
import type { AppRoute } from "@/app/router";
import type { LifeAppInstance, PageMeta } from "@/backend/types";

/** Apps with screens of their own (app/routes.tsx APP_HUBS), which do not. */
const OWN_SCREENS = new Set(["money-hq", "portfolio", "tax-organizer"]);

export function pageHostsWizard(route: AppRoute, page: Pick<PageMeta, "kind" | "appInstanceId"> | undefined, lifeapps: readonly Pick<LifeAppInstance, "id" | "appId">[]): boolean {
  if (route.t === "lifeapps") return true;
  const hub = page && (page.kind === "app" || page.kind === "dashboard");
  if (route.t !== "app" && !hub) return false;
  const id = route.t === "app" ? route.instanceId : page?.appInstanceId;
  const appId = lifeapps.find((i) => i.id === id)?.appId;
  return !!appId && !OWN_SCREENS.has(appId);
}
