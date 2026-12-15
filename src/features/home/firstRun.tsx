/**
 * Home for a new workspace (1.0 brief §2.5–§2.6):
 *
 *   RecoveryReminder     an encrypted workspace whose recovery key was never recorded as saved
 *   GettingStartedBlock  one compact block after the day (VIS-08), "Getting started", with up to three parts:
 *     Start here         New document · New spreadsheet · New project · Add an app · Import, on one line. It retires by
 *                        itself once the workspace has a few pages of its own
 *     SetupProgress      the apps picked in first run, building in the background with real progress; once they are
 *                        all built, one line ("Your apps are ready") with a link to each
 *     the checklist      a short list of things this workspace can do; each item ticks itself when done. Its state
 *                        lives in the workspace (kv ui.home, ui.gettingStarted). It is the same list as the Getting
 *                        Started page (crates/emp-store/src/repo/tour.rs ITEMS): a to-do ticked by hand on that page
 *                        counts here too
 *   "Hide" puts the whole block away.
 */
import { AlertTriangle, Check, FilePlus2, FolderPlus, KeyRound, LayoutGrid, RefreshCw, Sheet, Upload, X, type LucideIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { api, listen } from "@/backend";
import type { PageMeta } from "@/backend/types";
import { createPageAndOpen, createProjectAndOpen, createSheetAndOpen, openPaletteHeld, runCommand } from "@/app/commands";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { shortcutLabel } from "@/lib/platform";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useVault } from "@/stores/vault";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { IconButton } from "@/ui/IconButton";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { appName } from "@/features/lifeapps/identity";
import { retrySetup, useSetup } from "@/features/vault/Onboarding/setup";
import { RecoveryKeyDialog } from "@/features/vault/RecoveryKeyDialog";
import { firstReadKey, takeFirstRead } from "@/app/firstReads";
import { CHECK_KEYS, checklistCounter, isNewWorkspace, readyApps, type CheckKey } from "./checklist";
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
}

/** Loads the first-run state; reloads when the palette or the import dialog closes and when data changes. */
export function useFirstRun(): [FirstRunState | null, (patch: { startHere?: FirstRunState["startHere"]; checklist?: FirstRunState["checklist"] }) => void] {
  const [state, setState] = useState<FirstRunState | null>(null);
  const paletteOpen = useUi((s) => s.paletteOpen);
  const importOpen = useUi((s) => s.importOpen);
  const load = useCallback(() => {
    // The first answer may have been asked ahead, while the shell rendered (prime.ts).
    (takeFirstRead<FirstRunReads>(firstReadKey.firstRun()) ?? readFirstRun())
      .then(({ onboarding, home, got, onPage }) => {
        setState({
          isNew: isNewWorkspace(onboarding),
          startHere: home.startHere === "hidden" || home.startHere === "retired" ? home.startHere : "show",
          checklist: home.checklist === "hidden" || home.checklist === "done" ? home.checklist : "show",
          done: Object.fromEntries(CHECK_KEYS.map((k) => [k, !!got[k] || onPage.has(k)])),
        });
      })
      .catch(() => setState({ isNew: false, startHere: "hidden", checklist: "hidden", done: {} }));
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
    return () => {
      offs.forEach((off) => off());
      if (t) clearTimeout(t);
      window.removeEventListener("emp:captured", load);
    };
  }, [load]);
  const set = useCallback((patch: { startHere?: FirstRunState["startHere"]; checklist?: FirstRunState["checklist"] }) => {
    setState((s) => (s ? { ...s, ...patch } : s));
    for (const [key, value] of Object.entries(patch)) void api.kv.set({ ns: HOME_NS, key, value }).catch(() => undefined);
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

// ───────────────────────────────────────────────────────────────────────────── pieces

/** A section that enters with a short fade and leaves the same way (160 ms; instant under reduced motion). */
function Fade({ id, children }: { id: string; children: ReactNode }) {
  const reduced = useReducedMotionPref();
  return (
    <m.div
      key={id}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduced ? 0 : 0.16 } }}
      exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.12 } }}
    >
      {children}
    </m.div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── recovery reminder

export function RecoveryReminder() {
  const needed = useVault((s) => !!s.status?.encrypted && s.status.state === "unlocked" && !s.status.recoveryConfirmed);
  const [open, setOpen] = useState(false);
  if (!needed && !open) return null;
  return (
    <>
      {needed ? (
        <div className="hm-reminder" role="note">
          <KeyRound size={16} className="hm-reminder-icon" aria-hidden />
          <p className="hm-reminder-text">
            <strong>Save your recovery key.</strong> If you forget your password, it’s the only way back in.
          </p>
          <Button size="sm" onClick={() => setOpen(true)}>
            Save it now
          </Button>
        </div>
      ) : null}
      <RecoveryKeyDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

// ───────────────────────────────────────────────────────────────────────────── start here

interface StartAction {
  key: string;
  label: string;
  /** The name a narrow column shows ("Document" for "New document"). */
  short: string;
  icon: LucideIcon;
  run: () => void | Promise<void>;
}

const fail = (title: string) => (e: unknown) => void notify.fromError(e, title);

const START_ACTIONS: StartAction[] = [
  { key: "doc", label: "New document", short: "Document", icon: FilePlus2, run: () => createPageAndOpen(null).catch(fail("Couldn’t create the document")) },
  { key: "sheet", label: "New spreadsheet", short: "Spreadsheet", icon: Sheet, run: () => createSheetAndOpen(null).catch(fail("Couldn’t create the spreadsheet")) },
  { key: "project", label: "New project", short: "Project", icon: FolderPlus, run: () => createProjectAndOpen(null).catch(fail("Couldn’t create the project")) },
  { key: "app", label: "Add an app", short: "App", icon: LayoutGrid, run: () => navigate({ t: "lifeapps" }) },
  { key: "import", label: "Import", short: "Import", icon: Upload, run: () => useUi.getState().setImportOpen(true) },
];

/** Start here retires once the workspace has a few pages of its own; returns whether the shortcuts still show. */
function useStartHere(state: FirstRunState, set: ReturnType<typeof useFirstRun>[1]): boolean {
  const own = useOwnPageCount();
  const retire = state.isNew && state.startHere === "show" && own >= START_HERE_RETIRE_AT;
  useEffect(() => {
    if (retire) set({ startHere: "retired" });
  }, [retire, set]);
  return state.isNew && state.startHere === "show" && !retire;
}

/** The five shortcuts on one line: a quiet "Start here" and a small key each. */
function StartRow() {
  return (
    <div className="hm-start" role="group" aria-label="Start here">
      <span className="hm-start-label">Start here</span>
      {START_ACTIONS.map((a) => (
        <button key={a.key} type="button" data-home-item="" className="hm-start-tile" onClick={() => void a.run()}>
          <a.icon size={14} strokeWidth={1.75} aria-hidden />
          {/* a narrow column shows the short names, so the five keys stay on one line (home.css, VIS-08) */}
          <span className="hm-start-full">{a.label}</span>
          <span className="hm-start-short">{a.short}</span>
        </button>
      ))}
    </div>
  );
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
function useReadyApps(): { appId: string; instanceId?: string }[] | null {
  const { rows, active, running } = useSetup(useShallow((s) => ({ rows: s.rows, active: s.active, running: s.running })));
  const apps = useWorkspace((s) => s.lifeapps);
  return useMemo(() => (active && rows.length && rows.every((r) => r.state === "done") ? readyApps(rows, apps, running) : null), [rows, active, running, apps]);
}
/**
 * Whether the apps picked in first run are still on Home (building, failed, or built and not yet put away). Built,
 * it is the "Your apps are ready" line, which goes when none of those apps is left.
 */
function useSetupShown(): boolean {
  const building = useSetup((s) => s.active && s.rows.length > 0 && !s.rows.every((r) => r.state === "done"));
  const ready = useReadyApps();
  return building || !!ready?.length;
}
/** Whether that part is the one ticked line "Your apps are ready" (every app built, and one of them still here). */
const useAppsReadyShown = () => !!useReadyApps()?.length;

/**
 * The apps picked in first run. While they build: a row each with real progress (and Open once built). Once every one
 * is built: one line, "Your apps are ready", with a link to each app the workspace has, the first-run ones first and
 * any added since after them (VIS-08: no list of five Open rows).
 */
function SetupProgress() {
  const { rows, active, running, dismiss } = useSetup(useShallow((s) => ({ rows: s.rows, active: s.active, running: s.running, dismiss: s.dismiss })));
  const apps = useWorkspace((s) => s.lifeapps);
  const ready = useReadyApps();
  const reduced = useReducedMotionPref();
  if (!active || !rows.length) return null;
  const finished = rows.filter((r) => r.state === "done").length;
  const failed = rows.some((r) => r.state === "error");
  const allDone = finished === rows.length;
  // A built row opens the instance the workspace has for it (a stale one from first run is never linked).
  const inst = (appId: string, id?: string) => (apps.find((a) => a.id === id && !a.detached) ?? apps.find((a) => a.appId === appId && !a.detached))?.id ?? (running ? id : undefined);
  if (allDone) {
    if (!ready?.length) return null;
    return (
      <div className="hm-setup hm-setup-done" aria-label="Your apps are ready">
        <span className="hm-check-mark" data-done="" aria-hidden>
          <Check size={11} strokeWidth={2.5} />
        </span>
        <p className="hm-setup-line">
          <span className="hm-setup-title">Your apps are ready</span>
          {ready.map((r, i) => {
            const id = r.instanceId;
            return (
              <span key={r.appId}>
                <span className="hm-dot">{i === 0 ? " · " : ", "}</span>
                {id ? (
                  <button type="button" data-home-item="" data-app-open={r.appId} className="hm-quiet-link is-underlined" onClick={() => navigate({ t: "app", instanceId: id })}>
                    {appName(r.appId)}
                  </button>
                ) : (
                  appName(r.appId)
                )}
              </span>
            );
          })}
        </p>
        {/* Hides this line only; "Hide" in the block's head puts all of Getting started away. */}
        <IconButton size="xs" label="Hide “Your apps are ready”" icon={<X size={14} aria-hidden />} onClick={dismiss} />
      </div>
    );
  }
  return (
    <div className="hm-setup" aria-label="Setting up your apps" aria-busy={running || undefined}>
      <div className="hm-setup-head">
        <span className="hm-setup-title">Setting up your apps</span>
        {failed && !running ? <IconButton size="xs" label="Hide “Setting up your apps”" icon={<X size={14} aria-hidden />} onClick={dismiss} /> : <span className="hm-row-meta tabular">{finished} of {rows.length}</span>}
      </div>
      <ul className="hm-list">
        {rows.map((r) => {
          const id = inst(r.appId, r.instanceId);
          return (
            <li key={r.appId} className="hm-setup-row" data-state={r.state}>
              <span className="hm-setup-mark" aria-hidden>
                {r.state === "done" ? (
                  <span className="hm-check-mark" data-done="">
                    <Check size={11} strokeWidth={2.5} />
                  </span>
                ) : r.state === "error" ? (
                  <AlertTriangle size={14} />
                ) : null}
              </span>
              <span className="hm-row-title">{appName(r.appId)}</span>
              {r.state === "running" || r.state === "pending" ? (
                <span className="hm-setup-bar" role="progressbar" aria-label={`Setting up ${appName(r.appId)}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(r.progress * 100)}>
                  <m.i initial={false} animate={{ scaleX: r.state === "pending" ? 0 : r.progress }} transition={{ duration: reduced ? 0 : 0.2, ease: [0.2, 0, 0, 1] }} />
                </span>
              ) : null}
              {r.state === "done" && id ? (
                <button type="button" data-home-item="" data-app-open={r.appId} className="hm-quiet-link" onClick={() => navigate({ t: "app", instanceId: id })}>
                  Open
                </button>
              ) : null}
              {r.state === "error" ? <span className="hm-row-meta is-late">{r.error ?? "Couldn’t set it up"}</span> : null}
            </li>
          );
        })}
      </ul>
      {failed && !running ? (
        <div className="mt-2">
          <Button size="sm" icon={RefreshCw} onClick={() => void retrySetup()}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────────── getting started

interface CheckItem {
  key: CheckKey;
  label: string;
  run: () => void;
}

/** The same items, in the same order, as the Getting Started page (repo/tour.rs ITEMS, then LOCK_ITEM). */
function useChecklistItems(): CheckItem[] {
  const encrypted = useVault((s) => !!s.status?.encrypted);
  return useMemo(() => {
    const list: CheckItem[] = [
      { key: "create_page", label: "Write a document", run: () => void createPageAndOpen(null).catch(fail("Couldn’t create the document")) },
      { key: "try_slash", label: "Add a heading, list or table: type / in a document", run: () => void createPageAndOpen(null).catch(fail("Couldn’t create the document")) },
      { key: "capture", label: "Add a task or a note in the field above", run: () => document.querySelector<HTMLInputElement>(".hm-capture-input")?.focus() },
      { key: "open_palette", label: `Find anything with ${shortcutLabel("mod+k")}`, run: () => openPaletteHeld("all") },
    ];
    if (encrypted) list.push({ key: "lock", label: `Lock Ultranote with ${shortcutLabel("mod+shift+l")} when you step away`, run: () => void runCommand("vault.lock") });
    return list;
  }, [encrypted]);
}

/** Getting started: one compact block after the day (VIS-08). Returns nothing once all of its parts are gone. */
export function GettingStartedBlock({ state, set }: { state: FirstRunState; set: ReturnType<typeof useFirstRun>[1] }) {
  const items = useChecklistItems();
  const start = useStartHere(state, set);
  const setupShown = useSetupShown();
  const appsReady = useAppsReadyShown();
  const dismissSetup = useSetup((s) => s.dismiss);
  const count = items.filter((i) => state.done[i.key]).length;
  const complete = count === items.length;
  const { done: shownDone, total: shownTotal } = checklistCounter(count, items.length, appsReady);
  // Finishing the list retires it (from the next visit); this visit shows the last tick.
  const [shownComplete] = useState(complete);
  useEffect(() => {
    if (complete && state.isNew && state.checklist === "show") set({ checklist: "done" });
  }, [complete, state.isNew, state.checklist, set]);
  const list = state.isNew && (state.checklist === "show" || (state.checklist === "done" && !shownComplete));
  const show = start || setupShown || list;
  const hide = () => {
    set({ ...(state.startHere === "show" ? { startHere: "hidden" as const } : {}), ...(state.checklist === "show" ? { checklist: "hidden" as const } : {}) });
    if (!useSetup.getState().running) dismissSetup();
  };
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <Fade id="getting-started">
          <section className="hm-section hm-checklist" aria-label="Getting started">
            <div className="hm-section-head">
              <h2 className="hm-section-title">Getting started</h2>
              {list ? (
                <span className="hm-row-meta tabular" aria-label={`${shownDone} of ${shownTotal} done`}>
                  {complete ? "All done" : `${shownDone} of ${shownTotal}`}
                </span>
              ) : null}
              <button type="button" className="hm-quiet-link" onClick={hide}>
                Hide
              </button>
            </div>
            {start ? <StartRow /> : null}
            <SetupProgress />
            {list ? (
              <ul className="hm-list">
                {items.map((i) => {
                  const done = !!state.done[i.key];
                  return (
                    <li key={i.key} className={cn("hm-row hm-check", done && "is-done")}>
                      <span className="hm-check-mark" data-done={done ? "" : undefined} aria-hidden>
                        {done ? <Check size={11} strokeWidth={2.5} /> : null}
                      </span>
                      <button type="button" data-home-item="" className="hm-row-title hm-todo-title" onClick={i.run} aria-label={`${i.label}${done ? ", done" : ""}`}>
                        {i.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        </Fade>
      ) : null}
    </AnimatePresence>
  );
}
