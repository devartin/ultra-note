/**
 * What Home knows about a new workspace: whether first run finished here, what was put away or done, and whether the apps
 * picked in first run are still building. Hooks only; what they show is drawn in GettingStarted.tsx, which a workspace
 * that is past all this never loads.
 *
 * The state lives in the workspace (kv ui.home, ui.gettingStarted), next to Home's own settings: the blocks put away, whether
 * Recent is open, and today's ticks.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api, listen } from "@/backend";
import type { PageMeta } from "@/backend/types";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { useSetup } from "@/features/vault/Onboarding/setup";
import { firstReadKey, takeFirstRead } from "@/app/firstReads";
import { isBlock, type HomeBlock } from "./blocks";
import { HOME_KEYS, isNewWorkspace, readyApps } from "./checklist";
import { HOME_NS, readFirstRun, type FirstRunReads } from "./prime";

/** Start here retires once the workspace has this many pages of its own (not the tour, not app pages). */
export const START_HERE_RETIRE_AT = 3;

// ───────────────────────────────────────────────────────────────────────────── state

export interface FirstRunState {
  /** First run finished in this workspace (Start here and the checklist are for new workspaces only). */
  isNew: boolean;
  startHere: "show" | "hidden" | "retired";
  checklist: "show" | "hidden" | "done";
  /** Getting Started items done (`ui.gettingStarted/<key>`). */
  done: Record<string, boolean>;
  /** Blocks put away. */
  hidden: ReadonlySet<HomeBlock>;
  /** Recent is open. */
  recentOpen: boolean;
  /** Today's ticks as stored when Home opened (doneMarks.ts reads them). */
  marks: unknown;
}

/** What Home may change; each key is one kv value. */
export type HomePatch = Partial<Pick<FirstRunState, "startHere" | "checklist" | "hidden" | "recentOpen">>;

/** Loads the first-run state and Home's settings; reloads when the palette or the import dialog closes and when data changes. */
export function useFirstRun(): [FirstRunState | null, (patch: HomePatch) => void] {
  const [state, setState] = useState<FirstRunState | null>(null);
  const paletteOpen = useUi((s) => s.paletteOpen);
  const importOpen = useUi((s) => s.importOpen);
  const load = useCallback(() => {
    // The first answer may have been asked ahead, while the shell rendered (prime.ts).
    (takeFirstRead<FirstRunReads>(firstReadKey.firstRun()) ?? readFirstRun())
      .then(({ onboarding, home, got, onPage }) => {
        setState((was) => ({
          isNew: isNewWorkspace(onboarding),
          startHere: home.startHere === "hidden" || home.startHere === "retired" ? home.startHere : "show",
          checklist: home.checklist === "hidden" || home.checklist === "done" ? home.checklist : "show",
          done: Object.fromEntries(HOME_KEYS.map((k) => [k, !!got[k] || onPage.has(k)])),
          // Only Home changes these: a reload after a write elsewhere never puts back what was just changed here.
          hidden: was?.hidden ?? new Set(Array.isArray(home.hidden) ? home.hidden.filter(isBlock) : []),
          recentOpen: was?.recentOpen ?? home.recentOpen === true,
          marks: was ? was.marks : (home.done ?? null),
        }));
      })
      .catch(() => setState((was) => was ?? { isNew: false, startHere: "hidden", checklist: "hidden", done: {}, hidden: new Set(), recentOpen: false, marks: null }));
  }, []);
  useEffect(() => {
    if (!paletteOpen && !importOpen) load();
  }, [load, paletteOpen, importOpen]);
  useEffect(() => {
    // A write and the events after it (relation fan-out, app upkeep) reload the checklist once (3c perf M3).
    let t: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (t) clearTimeout(t);
      t = setTimeout(load, 300);
    };
    const offs = [listen("db:changed", (e) => !e.dependent && soon()), listen("page:changed", soon)];
    window.addEventListener("emp:captured", load);
    // Backups were set up in Settings, over Home (settings/sections/Backups.tsx).
    window.addEventListener("emp:backed-up", load);
    return () => {
      offs.forEach((off) => off());
      if (t) clearTimeout(t);
      window.removeEventListener("emp:captured", load);
      window.removeEventListener("emp:backed-up", load);
    };
  }, [load]);
  const set = useCallback((patch: HomePatch) => {
    setState((s) => (s ? { ...s, ...patch } : s));
    for (const [key, value] of Object.entries(patch)) void api.kv.set({ ns: HOME_NS, key, value: value instanceof Set ? [...value] : value }).catch(() => undefined);
  }, []);
  return [state, set];
}

/** The root page both backends file today's notes under (`daily_note_open`). */
const JOURNAL = "Journal";

/**
 * Pages the person made: not the Getting Started tour, not app pages, not templates, and not the Journal or its
 * daily notes (one click on "Today's note", or a capture without Tasks, makes both by itself).
 */
export function useOwnPageCount(): number {
  return useTree(
    useShallow((s) => {
      const root = (p: PageMeta): PageMeta => {
        let cur: PageMeta = p;
        for (let i = 0; cur.parentId && i < 32; i++) {
          const up = s.byId.get(cur.parentId);
          if (!up) break;
          cur = up;
        }
        return cur;
      };
      let n = 0;
      for (const p of s.byId.values()) {
        if (p.deletedAt || p.appInstanceId || p.flags.template || p.flags.inline) continue;
        if (p.kind !== "doc" && p.kind !== "sheet" && p.kind !== "database") continue;
        const top = root(p);
        if (!top.parentId && top.title === "Getting Started") continue;
        if (!p.parentId && p.title === JOURNAL) continue;
        if (p.parentId && s.byId.get(p.parentId)?.title === JOURNAL && !s.byId.get(p.parentId)?.parentId) continue;
        n++;
      }
      return n;
    }),
  );
}

// ───────────────────────────────────────────────────────────────────────────── start here

/** Start here retires once the workspace has a few pages of its own; returns whether the shortcuts still show. */
export function useStartHere(state: FirstRunState, set: ReturnType<typeof useFirstRun>[1]): boolean {
  const own = useOwnPageCount();
  const retire = state.isNew && state.startHere === "show" && own >= START_HERE_RETIRE_AT;
  useEffect(() => {
    if (retire) set({ startHere: "retired" });
  }, [retire, set]);
  return state.isNew && state.startHere === "show" && !retire;
}

// ───────────────────────────────────────────────────────────────────────────── setup progress

/** Apps with a part on Home's day: Tasks (To do), Habits (its line in To do) and Money (its line). */
const HOME_APPS = new Set(["life-os", "habits", "money-hq"]);
const NO_ROWS: readonly { appId: string; state: string }[] = [];

/**
 * Whether first-run setup is still to land an app that adds a part to Home's day: being built, or built and not yet in
 * the workspace's app list, or (just after the unlock) not yet known because the shell is still checking for a build
 * cut short. Home's settle waits on it (bounded by its landing cap), so a first run resumed on relaunch comes up whole
 * instead of growing To do and the habits line after it settled (fix1 e2e-a#6). Apps without a part on Home
 * (Investments, Taxes, Spreadsheet Studio) build in the background without holding anything.
 */
export function useSetupLandingOnHome(): boolean {
  const checking = useSetup((s) => s.checking);
  const rows = useSetup((s) => (s.active && s.running ? s.rows : NO_ROWS));
  const installed = useWorkspace((s) => s.lifeapps);
  return checking || rows.some((r) => HOME_APPS.has(r.appId) && r.state !== "error" && (r.state !== "done" || !installed.some((a) => a.appId === r.appId && !a.detached)));
}

/**
 * Once every app picked in first run is built: the apps "Your apps are ready" names, those the workspace still has
 * (r1-apps-r4#1). Null while setup is not active or an app is still building or failed.
 */
export function useReadyApps(): { appId: string; instanceId?: string }[] | null {
  const { rows, active, running } = useSetup(useShallow((s) => ({ rows: s.rows, active: s.active, running: s.running })));
  const apps = useWorkspace((s) => s.lifeapps);
  return useMemo(() => (active && rows.length && rows.every((r) => r.state === "done") ? readyApps(rows, apps, running) : null), [rows, active, running, apps]);
}
/**
 * Whether the apps picked in first run are still on Home (building, failed, or built and not yet put away). Built,
 * it is the "Your apps are ready" line, which goes when none of those apps is left.
 */
export function useSetupShown(): boolean {
  const building = useSetup((s) => s.active && s.rows.length > 0 && !s.rows.every((r) => r.state === "done"));
  const ready = useReadyApps();
  return building || !!ready?.length;
}
/** Whether that part is the one ticked line "Your apps are ready" (every app built, and one of them still here). */
export const useAppsReadyShown = () => !!useReadyApps()?.length;

// ───────────────────────────────────────────────────────────────────────────── getting started

/** Whether First steps has something to say now (the empty Today list waits until it is gone). */
export function useGettingStartedShown(state: FirstRunState | null): boolean {
  const setup = useSetupShown();
  return !!state && (setup || (state.isNew && state.checklist === "show"));
}

