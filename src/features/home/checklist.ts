/**
 * The one Getting Started checklist (1.0 brief §2.6): Home lists the same items, in the same order, as the Getting
 * Started page (`ITEMS` + `LOCK_ITEM` in crates/emp-store/src/repo/tour.rs; `GS_ITEMS` in the mock seed). An item is
 * done when the store recorded it (`ui.gettingStarted/<key>`) or when its to-do on the page is ticked, by the store
 * or by hand. The page and its item → to-do block map are published at `ui.gettingStarted/tour`.
 */
import { api } from "@/backend";
import type { Id, TipTapNode } from "@/backend/types";

/** The checklist's items, in the Getting Started page's order ("lock" only in an encrypted workspace). */
export const CHECK_KEYS = ["create_page", "try_slash", "capture", "open_palette", "lock"] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];

/**
 * "Keep a safe copy" is on Home only: a workspace without a password has no automatic backups until somebody turns them on, and
 * nothing else says so (newcomer#2). Settings, Backups & data ticks it (`ui.gettingStarted/backup`). With a password they are on.
 */
export const HOME_KEYS = [...CHECK_KEYS, "backup"] as const;
export type HomeKey = (typeof HOME_KEYS)[number];

/** `ui.gettingStarted/tour`: the Getting Started page and its item → to-do block map (written when the tour is made). */
export interface TourMap {
  pageId: Id;
  items: Partial<Record<string, string>>;
}

/** Items whose to-do is ticked on the Getting Started page. Nothing for a missing, deleted or unreadable page. */
export async function tickedOnPage(tour: unknown): Promise<Set<string>> {
  const t = tour as TourMap | null;
  const out = new Set<string>();
  if (!t || typeof t.pageId !== "string" || !t.items || typeof t.items !== "object") return out;
  const page = await api.page.get({ id: t.pageId }).catch(() => null);
  if (!page?.doc || page.meta.deletedAt) return out;
  const checked = new Set<string>();
  const visit = (n: TipTapNode) => {
    const first = n.content?.[0];
    if (n.type === "blockContainer" && first?.type === "todoItem" && first.attrs?.checked === true) checked.add(String(n.attrs?.id ?? ""));
    for (const c of n.content ?? []) visit(c);
  };
  page.doc.content.forEach(visit);
  for (const [key, block] of Object.entries(t.items)) if (block && checked.has(block)) out.add(key);
  return out;
}

/**
 * Whether Home treats this workspace as new (Start here and the checklist show). First run marks itself complete
 * (`ui.onboarding/completedAt`) once Home is up after a first run left on its last screen (setup.ts resumeSetup), so
 * the saved first-run plan counts too: Getting started is whole from Home's first settled frame (fix1 e2e-a#6).
 */
export function isNewWorkspace(onboarding: { completedAt?: unknown; plan?: unknown }): boolean {
  return !!onboarding.completedAt || !!onboarding.plan;
}

/**
 * The apps "Your apps are ready" names, each with the instance its link opens: the ones picked in first run, in their
 * order, then every app added since (fix1 walk-plain#13). Only apps the workspace still has, attached (r1-apps-r4#1):
 * a first-run app removed or detached since is left out, and one set up again links to its new instance, not the
 * stale one first run recorded. While setup is still `building`, a row whose app list entry has not arrived yet keeps
 * its place with the instance the build returned.
 */
export function readyApps<R extends { appId: string; instanceId?: string }>(
  rows: readonly R[],
  installed: readonly { appId: string; id: string; detached?: boolean }[],
  building = false,
): { appId: string; instanceId?: string }[] {
  const live = installed.filter((a) => !a.detached);
  const out: { appId: string; instanceId?: string }[] = [];
  for (const r of rows) {
    if (out.some((o) => o.appId === r.appId)) continue;
    const hit = live.find((a) => a.id === r.instanceId) ?? live.find((a) => a.appId === r.appId);
    if (hit) out.push({ appId: r.appId, instanceId: hit.id });
    else if (building) out.push({ appId: r.appId, instanceId: r.instanceId });
  }
  for (const a of live) if (!out.some((o) => o.appId === a.appId)) out.push({ appId: a.appId, instanceId: a.id });
  return out;
}

/** Getting started's counter counts the rows it sits over: the ticked "Your apps are ready" line is one of them. */
export function checklistCounter(ticked: number, items: number, appsReady: boolean): { done: number; total: number } {
  return { done: ticked + (appsReady ? 1 : 0), total: items + (appsReady ? 1 : 0) };
}
