/**
 * A hub's app menu by instance id (AppHeader for Tasks, Habits and Spreadsheet Studio; the finance hubs' headers).
 * The menu itself (AppMenu: sample data, detach, uninstall and their dialogs) loads on first render, so the hubs'
 * chunks don't carry it, and the shared dialog and menu code stays in its own chunks (scripts/bundle-budget.mjs).
 */
import { lazy, Suspense, type ReactNode } from "react";
import type { Id } from "@/backend/types";
import { useWorkspace } from "@/stores/workspace";

const AppMenu = lazy(() => import("./AppMenu"));

/** `extra`: the hub's own menu items, listed first (MenuItems from `@/ui/Menu`). */
export function AppMenuFor({ instanceId, title, extra }: { instanceId: Id; title: string; extra?: ReactNode }) {
  const instance = useWorkspace((s) => s.lifeapps.find((i) => i.id === instanceId));
  if (!instance) return null;
  // The button's own size while it loads, so the header doesn't shift.
  return (
    <Suspense fallback={<span aria-hidden className="inline-block size-[var(--control-sm)] shrink-0" />}>
      <AppMenu instance={instance} title={title} extra={extra} />
    </Suspense>
  );
}

export default AppMenuFor;
