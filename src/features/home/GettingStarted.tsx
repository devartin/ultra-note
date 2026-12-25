/**
 * Home for a new workspace (1.0 brief §2.5 and §2.6), loaded only by one:
 *
 *   RecoveryReminder     an encrypted workspace whose recovery key was never recorded as saved
 *   GettingStartedBlock  "First steps" (the page beside it is called Getting Started): one invitation at a time
 *     SetupProgress      the apps picked in first run, building in the background with real progress: the whole block
 *                        while they build; once they are all built, one line ("Your apps are ready") with a link to each
 *     the invitation     the next thing to try: what, why in one sentence, and one button
 *     All steps          opens in place: the short checklist and the Start here shortcuts (New document, spreadsheet,
 *                        project, Add an app, Import; they retire once the workspace has a few pages of its own). Each
 *                        step ticks itself when done. It is the same list as the Getting Started page
 *                        (crates/emp-store/src/repo/tour.rs ITEMS): a to-do ticked by hand on that page counts here too
 *   "Hide" puts the whole block away; Home's "…" menu brings it back.
 */
import { AlertTriangle, Check, ChevronDown, FilePlus2, FolderPlus, KeyRound, LayoutGrid, RefreshCw, Sheet, Upload, type LucideIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { createPageAndOpen, createProjectAndOpen, createSheetAndOpen, openPaletteHeld, runCommand } from "@/app/commands";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { shortcutLabel } from "@/lib/platform";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { useVault } from "@/stores/vault";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Collapse } from "@/ui/Disclosure";
import { Section } from "@/ui/Section";
import { motionOutMs, motionSeconds } from "@/ui/motion/register";
import { ease } from "@/ui/motion/tokens";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { appName } from "@/features/lifeapps/identity";
import { retrySetup, useSetup } from "@/features/vault/Onboarding/setup";
import { RecoveryKeyDialog } from "@/features/vault/RecoveryKeyDialog";
import { checklistCounter, type HomeKey } from "./checklist";
import { useAppsReadyShown, useReadyApps, useSetupShown, useStartHere, type FirstRunState, type HomePatch } from "./firstRun";

/** A section that enters with a short fade and leaves the same way (160 ms; instant under reduced motion). */
function Fade({ id, children }: { id: string; children: ReactNode }) {
  const reduced = useReducedMotionPref();
  return (
    <m.div
      key={id}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: motionSeconds("rowInsert", reduced) } }}
      exit={{ opacity: 0, transition: { duration: motionOutMs("rowRemove", reduced) / 1000 } }}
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

/**
 * The apps picked in first run. While they build: a row each with real progress (and Open once built). Once every one
 * is built: one line, "Your apps are ready", with a link to each app the workspace has, the first-run ones first and
 * any added since after them (VIS-08: no list of five Open rows).
 */
function SetupProgress() {
  const { rows, active, running } = useSetup(useShallow((s) => ({ rows: s.rows, active: s.active, running: s.running })));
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
                  <button type="button" data-home-item="" data-app-open={r.appId} className="emp-link" onClick={() => navigate({ t: "app", instanceId: id })}>
                    {appName(r.appId)}
                  </button>
                ) : (
                  appName(r.appId)
                )}
              </span>
            );
          })}
        </p>
      </div>
    );
  }
  return (
    <div className="hm-setup" aria-label="Setting up your apps" aria-busy={running || undefined}>
      <div className="hm-setup-head">
        <span className="hm-setup-title">Setting up your apps</span>
        <span className="hm-row-meta tabular">{finished} of {rows.length}</span>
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
                  <m.i initial={false} animate={{ scaleX: r.state === "pending" ? 0 : r.progress }} transition={{ duration: motionSeconds("chartMorph", reduced), ease: [...ease.out] }} />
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
  key: HomeKey;
  /** The row in the list. */
  label: string;
  /** The invitation: what, why in one sentence, and the button. */
  title: string;
  body: string;
  cta: string;
  run: () => void;
}

const newDocument = () => void createPageAndOpen(null).catch(fail("Couldn’t create the document"));

/**
 * The same items, in the same order, as the Getting Started page (repo/tour.rs ITEMS, then LOCK_ITEM). Without a password there
 * is nothing to lock, and no automatic backup either: the last step is a safe copy instead.
 */
function useChecklistItems(): CheckItem[] {
  const encrypted = useVault((s) => !!s.status?.encrypted);
  return useMemo(() => {
    const find = shortcutLabel("mod+k");
    const lock = shortcutLabel("mod+shift+l");
    const list: CheckItem[] = [
      { key: "create_page", label: "Write a document", title: "Write your first document", body: "A plan, a list, a letter. It saves by itself.", cta: "New document", run: newDocument },
      { key: "try_slash", label: "Add a heading, list or table: type / in a document", title: "Add a heading, a list or a table", body: "Type / on an empty line in a document to see everything it can hold.", cta: "New document", run: newDocument },
      {
        key: "capture",
        label: "Add a task or a note in the field above",
        title: "Add a task or a note",
        body: "Type it in the field above and press Enter. It finds its own place.",
        cta: "Go to the field",
        run: () => document.querySelector<HTMLInputElement>(".hm-capture-input")?.focus(),
      },
      { key: "open_palette", label: `Find anything with ${find}`, title: "Find anything", body: `Press ${find} and type: pages, tasks, settings, anything the app can do.`, cta: "Open search", run: () => openPaletteHeld("all") },
    ];
    if (encrypted)
      list.push({
        key: "lock",
        label: `Lock Ultranote with ${lock} when you step away`,
        title: "Lock it when you step away",
        body: `Press ${lock}. Your password opens it again.`,
        cta: "Lock now",
        run: () => void runCommand("vault.lock"),
      });
    else
      list.push({
        key: "backup",
        label: "Keep a safe copy of your work",
        title: "Keep a safe copy",
        body: "Your work is only on this computer. Turn on a daily backup, and choose where it goes.",
        cta: "Set up backups",
        run: () => navigate({ t: "settings", section: "data:snapshots" }),
      });
    return list;
  }, [encrypted]);
}

/** Getting started: one invitation at a time. Returns nothing once all of its parts are gone. */
export function GettingStartedBlock({ state, set }: { state: FirstRunState; set: (patch: HomePatch) => void }) {
  const items = useChecklistItems();
  const start = useStartHere(state, set);
  const setupShown = useSetupShown();
  const appsReady = useAppsReadyShown();
  const dismissSetup = useSetup((s) => s.dismiss);
  const [all, setAll] = useState(false);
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
  const building = setupShown && !appsReady;
  const next = list ? items.find((i) => !state.done[i.key]) : undefined;
  const hide = () => {
    set({ ...(state.startHere === "show" ? { startHere: "hidden" as const } : {}), ...(state.checklist === "show" ? { checklist: "hidden" as const } : {}) });
    if (!useSetup.getState().running) dismissSetup();
  };
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <Fade id="getting-started">
          <Section
            className="hm-section hm-checklist"
            title="First steps"
            aria-label="First steps"
            summary={
              list && !building ? (
                <span className="hm-count tabular" aria-label={`${shownDone} of ${shownTotal} done`}>
                  {complete ? "All done" : `${shownDone} of ${shownTotal}`}
                </span>
              ) : undefined
            }
            action={
              <button type="button" className="hm-quiet-link" onClick={hide}>
                Hide
              </button>
            }
          >
            <SetupProgress />
            {list && !building ? (
              <div className="hm-invite">
                <h3 className="hm-invite-title">{next ? next.title : "That was the last step"}</h3>
                <p>{next ? next.body : "New and Search, at the top left, have the rest."}</p>
                <div className="hm-invite-acts">
                  {next ? (
                    <Button variant="primary" data-home-item="" onClick={next.run}>
                      {next.cta}
                    </Button>
                  ) : null}
                  <button type="button" data-home-item="" className="hm-quiet-link hm-steps-toggle" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                    {all ? "Fewer steps" : "All steps"}
                    <ChevronDown size={14} className="emp-caret" data-flip="" data-open={all ? "" : undefined} aria-hidden />
                  </button>
                </div>
              </div>
            ) : null}
            <Collapse open={!building && (all || (start && !list))}>
              {start ? <StartRow /> : null}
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
            </Collapse>
          </Section>
        </Fade>
      ) : null}
    </AnimatePresence>
  );
}
