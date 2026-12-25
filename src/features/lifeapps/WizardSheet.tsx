/**
 * The setup of an app (§6.5): one question at a time in a 560px sheet, then a summary. Only the `quick` questions are
 * asked; every other one is on the summary under "N more choices" with its default, one click away ("Done" goes back,
 * "Next choice" walks through them), and so is what gets made. Create (S6): the question compresses into the app tile,
 * the sheet closes and the build stage (BuildStage.tsx) builds the workspace in front of the person from the real install
 * job, then hands off to the new app page. "Undo {App} setup" is offered for 10 minutes once it lands.
 * Changing the setup of an app opens on the same summary with the answers it has, says what will change, and applies it.
 * A new app starts from the workspace's own currency and country (regionAnswers.ts). Answers not applied yet are kept
 * while the app runs, and once something was answered a click beside the sheet no longer closes it.
 *
 * Answers the frontend acts on after Create: Money's "Hide amounts" turns on Settings → Privacy "Hide numbers on
 * launch" (and hides them now); Spreadsheet Studio's "Import a file" lands on the hub with the import dialog open
 * (any other choice is made by the backend as an ordinary spreadsheet next to the hub).
 */
import { ArrowLeft } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, errorMessage } from "@/backend";
import type { GenerationPlan, LifeAppManifest, PlanDiff, Step } from "@/backend/types";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { isoDay } from "@/lib/dates";
import { formatCurrency } from "@/lib/format";
import { usePrivacy } from "@/stores/privacy";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useUndo } from "@/stores/undo";
import { useVault } from "@/stores/vault";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { Sheet } from "@/ui/Sheet";
import { Spinner } from "@/ui/Spinner";
import { celebrate } from "@/ui/motion/Celebrate";
import { spring } from "@/ui/motion/tokens";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { loadManifest } from "./data";
import { resolveWith, visibleStepsWith, type RecommendFor } from "./engine/plan";
import { identity, appVars } from "./identity";
import { AppTile } from "./AppTile";
import { BuildStage } from "./BuildStage";
import { beginHandoff } from "./handoff";
import { PlanPreview } from "./PlanPreview";
import { NumberStep, TextStep, ToggleStep } from "./steps/Basics";
import { ChoiceCards } from "./steps/ChoiceCards";
import { Connect } from "./steps/Connect";
import { DateStep } from "./steps/Date";
import { FileImport } from "./steps/FileImport";
import { Jurisdiction } from "./steps/Jurisdiction";
import { ListBuilder } from "./steps/ListBuilder";
import { Money } from "./steps/Money";
import { MultiChips } from "./steps/MultiChips";
import { Percent } from "./steps/Percent";
import { Recurrence } from "./steps/Recurrence";
import { Review } from "./steps/Review";
import { SliderStep } from "./steps/Slider";
import type { Recommendation, StepProps } from "./steps/types";
import { tuneupLines, tuneupRows, type TuneupLine } from "./tuneupSummary";
import { chosenCurrency } from "./engine/expr";
import { regionAnswers } from "./regionAnswers";
import { draftKey, keepDraft, readDraft, useWizard } from "./wizardStore";
import "./lifeapps.css";

const UNDO_WINDOW = 10 * 60_000;

type Phase = "loading" | "questions" | "installing" | "done" | "error";
interface BuildRow {
  label: string;
  done: boolean;
}

function StepBody(props: StepProps) {
  switch (props.step.kind) {
    case "choice_cards":
      return <ChoiceCards {...props} />;
    case "multi_chips":
      return <MultiChips {...props} />;
    case "money":
      return <Money {...props} />;
    case "percent":
      return <Percent {...props} />;
    case "slider":
      return <SliderStep {...props} />;
    case "date":
      return <DateStep {...props} />;
    case "recurrence":
      return <Recurrence {...props} />;
    case "list_builder":
      return <ListBuilder {...props} />;
    case "file_import":
      return <FileImport {...props} />;
    case "connect":
      return <Connect {...props} />;
    case "jurisdiction":
      return <Jurisdiction {...props} />;
    case "text":
      return <TextStep {...props} />;
    case "number":
      return <NumberStep {...props} />;
    default:
      return <ToggleStep {...props} />;
  }
}

/** The last setup's "… is ready" toast, which a tune-up of the same app opened right away dismisses. */
let readyToast: { id: string; instanceId: string } | null = null;

export function WizardSheet() {
  const { open, appId, tuneup, seed, express, step: firstStep, parentId, mode: initialMode, close } = useWizard();
  /** Display name from the app identity map (1.0 brief §1), not the manifest. */
  const appTitle = appId ? identity(appId).name : "App";
  const workspace = useWorkspace((s) => s.workspace);
  const encrypted = useVault((s) => s.status?.encrypted ?? true);
  const vaultCurrency = useSettings((s) => s.vault?.baseCurrency ?? "USD");
  const reduced = useReducedMotionPref();

  const [manifest, setManifest] = useState<LifeAppManifest | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [mode, setMode] = useState(initialMode);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  // Amounts asked for after the currency step (balances, budgets, bills) are in the currency chosen there.
  const currency = chosenCurrency(answers) ?? vaultCurrency;
  const [stored, setStored] = useState<Record<string, unknown> | null>(null);
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState(1);
  const [disabled, setDisabled] = useState<string[]>([]);
  const [plan, setPlan] = useState<GenerationPlan | null>(null);
  const [diff, setDiff] = useState<PlanDiff | null>(null);
  const [sample, setSample] = useState(false);
  /** The answers the sheet opened with: anything else is the person's, and worth keeping. */
  const opened = useRef("{}");
  const [restored, setRestored] = useState(false);
  /** Building without questions (`express`), until it lands or fails. */
  const [direct, setDirect] = useState(false);
  const [build, setBuild] = useState<BuildRow[]>([]);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ instanceId: string; rootPageId: string } | null>(null);
  const [label, setLabel] = useState("");
  /** Create pressed: the questions compress into the tile, then the sheet hands over to the build stage. */
  const [compressing, setCompressing] = useState(false);
  const [staged, setStaged] = useState(false);
  const [origin, setOrigin] = useState<DOMRect | null>(null);
  /** A question opened from the summary; "Done" goes back to it. */
  const [detour, setDetour] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef<HTMLSpanElement>(null);
  const notifyRef = useRef<(() => void) | null>(null);

  // ── open / reset
  useEffect(() => {
    if (!open || !appId) return;
    let live = true;
    setPhase("loading");
    setManifest(null);
    setAnswers(seed ?? {});
    setStored(null);
    setIndex(0);
    setDir(1);
    setDisabled([]);
    setPlan(null);
    setDiff(null);
    setBuild([]);
    setProgress(0);
    setError(null);
    setResult(null);
    setLabel("");
    setCompressing(false);
    setStaged(false);
    setOrigin(null);
    setMode(initialMode);
    setDetour(firstStep);
    setRestored(false);
    setDirect(express);
    // A tune-up opened right after setup: the "… is ready · Undo" toast has done its job and would sit over the
    // review (its Undo stays in the Undo history).
    if (tuneup && readyToast?.instanceId === tuneup) {
      notify.dismiss(readyToast.id);
      readyToast = null;
    }
    (async () => {
      try {
        const m = await loadManifest(appId);
        let prior: Record<string, unknown> | null = null;
        if (tuneup) prior = ((await api.kv.get({ ns: "ui.lifeapps", key: `answers:${tuneup}` }).catch(() => null)) as Record<string, unknown> | null) ?? {};
        if (!live) return;
        // A new app starts in the workspace's currency and country; what the opener passed wins.
        const first = express ? await import("@/features/vault/Onboarding/firstAnswers").then((x) => x.firstAnswers(appId, useSettings.getState().vault)) : null;
        const start = prior ?? first?.answers ?? regionAnswers(m, useSettings.getState().vault);
        if (!live) return;
        setManifest(m);
        setStored(prior);
        opened.current = JSON.stringify({ ...start, ...(seed ?? {}) });
        const draft = seed || express ? undefined : readDraft(draftKey(appId, tuneup));
        setAnswers(draft?.answers ?? { ...start, ...(seed ?? {}) });
        if (draft) {
          setIndex(draft.index);
          setMode(draft.mode);
        }
        setDisabled(draft?.disabled ?? first?.disabledKeys ?? []);
        setRestored(!!draft);
        const fileStep = m.steps.find((s) => s.kind === "file_import");
        setSample(!!(seed && fileStep && (seed[fileStep.id] as { source?: string } | undefined)?.source === "sample"));
        setPhase("questions");
      } catch (e) {
        if (!live) return;
        setError(errorMessage(e));
        setPhase("error");
      }
    })();
    return () => {
      live = false;
    };
  }, [open, appId, tuneup, seed, express, initialMode, firstStep]);

  // What was answered so far stays while the app runs (a click beside the sheet, Esc, another page).
  const dirty = phase === "questions" && JSON.stringify(answers) !== opened.current;
  useEffect(() => {
    if (!open || !appId || phase !== "questions" || direct || !manifest || manifest.id !== appId) return;
    keepDraft(draftKey(appId, tuneup), dirty ? { answers, index, mode, disabled } : null);
  }, [open, appId, tuneup, phase, direct, manifest, dirty, answers, index, mode, disabled]);
  const startOver = () => {
    setAnswers(JSON.parse(opened.current) as Record<string, unknown>);
    setDisabled([]);
    setIndex(0);
    setDir(-1);
    setRestored(false);
  };

  // Today in the Settings time zone, as the backend reads step conditions (never the UTC day).
  const today = useMemo(() => isoDay(), []);
  // Recommendations come from the backend's plan (Rust on desktop), so the steps shown, the values they start from
  // and what gets created all read the same recommendation.
  const planRecs = plan?.recommendations;
  const recOf = useCallback<RecommendFor>((id) => planRecs?.find((r) => r.stepId === id), [planRecs]);
  const steps = useMemo(() => {
    if (!manifest) return [] as Step[];
    let list = visibleStepsWith(manifest, answers, tuneup ? "guided" : mode, today, recOf);
    // Studio's first spreadsheet is picked once, at setup; afterwards the hub's template cards make more.
    if (tuneup && manifest.id === "spreadsheet-studio") list = list.filter((s) => s.id !== "intent");
    // No encryption step: the workspace's encryption was chosen at first run (1.0 brief §2.4) and lives in Settings,
    // Security. The review says so in plain words for apps that hold money, investment or tax details.
    return list;
  }, [manifest, answers, mode, tuneup, today, recOf]);
  // The questions that were not asked, by name on the summary.
  const extra = useMemo(() => {
    if (!manifest || tuneup || mode !== "quick") return [] as Step[];
    const asked = new Set(steps.map((s) => s.id));
    return visibleStepsWith(manifest, answers, "guided", today, recOf).filter((s) => !asked.has(s.id) && s.kind !== "review");
  }, [manifest, answers, mode, tuneup, today, recOf, steps]);
  const open1 = detour ? [...steps, ...extra].find((s) => s.id === detour) : undefined;
  // Changing a setup starts on the summary: all the answers, and one click to the one to change.
  const at = tuneup ? steps.length - 1 : Math.min(index, steps.length - 1);
  const step = open1 ?? steps[at];
  const isReview = step?.kind === "review";
  /** What "Next choice" goes to from the question opened from the summary: the following one in its group. */
  const after = useMemo(() => {
    if (!detour) return null;
    const group = extra.some((s) => s.id === detour) ? extra : tuneup ? steps.filter((s) => s.kind !== "review") : [];
    return group[group.findIndex((s) => s.id === detour) + 1]?.id ?? null;
  }, [detour, extra, steps, tuneup]);

  // ── live preview (debounced)
  useEffect(() => {
    if (!manifest || phase !== "questions") return;
    const h = setTimeout(() => {
      if (tuneup) {
        api.lifeapp.tuneupPreview({ instanceId: tuneup, answers }).then(setDiff).catch(() => undefined);
      }
      api.lifeapp
        .preview({ appId: manifest.id, answers, mode: tuneup ? "guided" : mode, disabledKeys: disabled })
        .then(setPlan)
        .catch(() => undefined);
    }, 180);
    return () => clearTimeout(h);
  }, [manifest, answers, mode, disabled, phase, tuneup]);

  const recFor = useCallback((s: Step): Recommendation | undefined => plan?.recommendations.find((r) => r.stepId === s.id), [plan]);

  /** The value shown for a step: explicit answer → recommendation (merged into object defaults) → default. */
  const valueFor = useCallback(
    (s: Step): unknown => {
      if (answers[s.id] !== undefined) return answers[s.id];
      const r = recFor(s);
      if (r) return s.default && typeof s.default === "object" && !Array.isArray(s.default) && r.value && typeof r.value === "object" && !Array.isArray(r.value) ? { ...(s.default as object), ...(r.value as object) } : r.value;
      return s.default;
    },
    [answers, recFor],
  );

  const resolved = useMemo(() => (manifest ? resolveWith(manifest, answers, today, recOf).answers : answers), [manifest, answers, today, recOf]);

  // Money keeps numbers, not values: another currency relabels every amount, and that has to be said before applying.
  const from = tuneup && manifest?.id === "money-hq" ? (chosenCurrency(stored ?? {}) ?? chosenCurrency(resolveWith(manifest, {}, today, recOf).answers)) : null;
  const converts = from && from !== currency ? `Amounts keep their numbers: ${formatCurrency(100, from, { maximumFractionDigits: 0 })} becomes ${formatCurrency(100, currency, { maximumFractionDigits: 0 })}. Nothing is converted.` : null;

  const go = (delta: number) => {
    setDir(delta);
    setIndex((i) => Math.max(0, Math.min(steps.length - 1, i + delta)));
  };
  useEffect(() => {
    if (phase === "questions") headingRef.current?.focus({ preventScroll: true });
  }, [index, phase, detour]);

  // ── install / tune-up
  const create = async () => {
    if (!manifest || !workspace) return;
    if (!tuneup) {
      // S6: compress into the tile, then the build stage takes over from the sheet.
      setOrigin(tileRef.current?.getBoundingClientRect() ?? null);
      setCompressing(true);
      if (reduced) setStaged(true);
    }
    setPhase("installing");
    setBuild([{ label: tuneup ? "Comparing with what you have" : `Preparing ${appTitle}`, done: false }]);
    // A tune-up's rows say what it changed (fv-ee#8), from the changes this sheet showed: not the backends' own step
    // names, which differ between them and repeat the first row.
    const changes = tuneup ? tuneupRows(diff, plan) : null;
    const onEvent = (e: { kind: string; done?: number; total?: number; label?: string }) => {
      if (e.kind !== "progress" || !e.total) return;
      setProgress(e.done! / e.total);
      if (e.label) setLabel(e.label);
      if (e.label && e.done !== e.total && !tuneup)
        setBuild((rows) => {
          if (rows.some((r) => r.label === e.label)) return rows;
          return [...rows.map((r) => ({ ...r, done: true })), { label: e.label!, done: e.done === e.total }];
        });
    };
    try {
      if (tuneup) {
        // Items you edited keep your edits, as the review says (both backends): none are passed as accepted conflicts.
        const job = await api.lifeapp.tuneupApply({ instanceId: tuneup, answers, acceptConflicts: [], onEvent });
        await job.result;
        // Taxes: the steps changed here reach the hub's profile; what was edited in the Estimator since stays.
        if (manifest.id === "tax-organizer") await import("./taxProfile").then((t) => t.saveTaxProfile(tuneup, answers, t.changedSteps(stored, answers))).catch(() => undefined);
        void api.kv.set({ ns: "ui.lifeapps", key: `answers:${tuneup}`, value: { ...(stored ?? {}), ...answers } }).catch(() => undefined);
        setResult({ instanceId: tuneup, rootPageId: "" });
      } else {
        // Warm the destination chunks so the hand-off lands on a rendered page.
        void import("./AppPage").catch(() => undefined);
        const fileStep = manifest.steps.find((s) => s.kind === "file_import");
        const wantsSample = sample || (fileStep ? (valueFor(fileStep) as { source?: string } | undefined)?.source === "sample" : false);
        const job = await api.lifeapp.install({ appId: manifest.id, answers, mode, disabledKeys: disabled, workspaceId: workspace.id, sampleData: wantsSample, ...(parentId ? { parentId } : {}), onEvent });
        const res = await job.result;
        // Taxes: the hub opens on the filing status, household, year and payments given here (before the hand-off).
        if (manifest.id === "tax-organizer") await import("./taxProfile").then((t) => t.saveTaxProfile(res.instanceId, resolved)).catch(() => undefined);
        setResult(res);
        void api.kv.set({ ns: "ui.lifeapps", key: `answers:${res.instanceId}`, value: resolved }).catch(() => undefined);
        // Money → Privacy: "Hide amounts on launch" is the app-wide setting of the same name.
        const privacy = resolved.privacy as { hideAmounts?: unknown } | undefined;
        if (manifest.id === "money-hq" && privacy?.hideAmounts === true) {
          await useSettings
            .getState()
            .setVault({ hideNumbersOnLaunch: true })
            .then(() => usePrivacy.getState().setHidden(true))
            .catch((e) => notify.fromError(e, "Couldn’t turn on Hide amounts"));
        }
        // Undo for 10 minutes (§13.4): inverse is lifeapp_uninstall {keepContent:false}. The toast follows the landing.
        const title = appTitle;
        const cmd = {
          label: `Undo ${title} setup`,
          expiresAt: Date.now() + UNDO_WINDOW,
          do: () => undefined,
          undo: async () => {
            await api.lifeapp.uninstall({ instanceId: res.instanceId, keepContent: false });
            await useWorkspace.getState().refreshLifeapps();
            navigate({ t: "lifeapps" });
            notify.info(`${title} setup undone`);
          },
        };
        useUndo.getState().push(cmd);
        // Set up inside a project: the app lives there in the sidebar, not under Apps.
        const project = parentId ? useTree.getState().byId.get(parentId)?.title.trim() || "Untitled" : null;
        notifyRef.current = () => {
          readyToast = {
            instanceId: res.instanceId,
            id: notify.success(`${title} is ready`, {
              description: project ? `Find it in “${project}” in the sidebar.` : "Find it under Apps in the sidebar.",
              duration: 10_000,
              action: { label: "Undo", onClick: () => void useUndo.getState().undoCommand(cmd) },
            }),
          };
        };
      }
      keepDraft(draftKey(manifest.id, tuneup), null);
      await useWorkspace.getState().refreshLifeapps();
      setBuild((rows) => [...rows.map((r) => ({ ...r, done: true })), ...(changes ?? []).map((label) => ({ label, done: true }))]);
      setProgress(1);
      setPhase("done");
      if (tuneup) requestAnimationFrame(() => doneRef.current && celebrate(doneRef.current));
    } catch (e) {
      setError(errorMessage(e));
      setPhase("error");
    }
  };

  // Building without questions: as soon as the plan (what will be made) is there.
  const started = useRef(false);
  useEffect(() => {
    if (!direct) started.current = false;
    else if (!started.current && phase === "questions" && plan) {
      started.current = true;
      setStaged(true);
      void create();
    }
    // `create` reads this render's answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [direct, phase, plan]);

  /** The stage finished: hand its veil + tile to the app page and land there. */
  const land = (stage: { rect: DOMRect; tile: HTMLElement | null }) => {
    const id = result?.instanceId;
    if (!id || !manifest) return close();
    beginHandoff({ tile: stage.tile, veil: { rect: stage.rect, app: "var(--accent-solid)" } });
    close();
    navigate({ t: "app", instanceId: id });
    const toast = notifyRef.current;
    notifyRef.current = null;
    if (toast) window.setTimeout(toast, 700);
    // Studio → "Import a file": the file is picked now, in the same import dialog the hub's Import button opens.
    if (manifest.id === "spreadsheet-studio" && resolved.intent === "import") window.setTimeout(() => useUi.getState().setImportOpen(true), 900);
  };

  const openApp = () => {
    const id = result?.instanceId;
    close();
    if (id) navigate({ t: "app", instanceId: id });
  };

  // A tune-up that would change nothing has nothing to apply.
  const unchanged = !!tuneup && !dirty && !!diff && !tuneupLines(diff, plan).length;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.ctrlKey || phase !== "questions") return;
    const t = e.target as HTMLElement;
    if (t.closest("textarea, button, [role=combobox], [role=listbox], input[type=time]")) return;
    e.preventDefault();
    if (isReview) void (tuneup && unchanged ? undefined : create());
    else if (detour) back();
    else go(1);
  };
  const back = () => {
    setDir(-1);
    setDetour(null);
  };

  const busy = phase === "installing";
  const total = steps.length;
  const title = manifest ? (tuneup ? `${appTitle} setup` : `Set up ${appTitle}`) : "App";

  const header = (
    <div className="la-wiz-header" style={appVars(appId ?? "")}>
      <AppTile ref={tileRef} appId={appId ?? ""} size="sm" style={{ visibility: staged ? "hidden" : undefined }} />
      <div className="min-w-0 flex-1 truncate pr-10 text-title text-primary">{title}</div>
    </div>
  );

  const footer =
    (phase === "questions" || (compressing && !tuneup)) && step ? (
      <div className="flex w-full items-center gap-2">
        {tuneup || detour ? null : (
          <span className="text-caption text-tertiary tabular">
            {Math.min(index + 1, total)} of {total}
          </span>
        )}
        {restored && dirty ? (
          <Button variant="link" size="sm" onClick={startOver}>
            Start over
          </Button>
        ) : null}
        {step.skippable && !isReview && !detour ? (
          <Button variant="link" size="sm" onClick={() => go(1)}>
            Skip
          </Button>
        ) : null}
        <span className="flex-1" />
        {detour ? (
          <>
            {after ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setDir(1);
                  setDetour(after);
                }}
              >
                Next choice
              </Button>
            ) : null}
            <Button variant="primary" onClick={back}>
              Done
            </Button>
          </>
        ) : (
          <>
            {index > 0 && !tuneup ? (
              <Button variant="ghost" icon={ArrowLeft} onClick={() => go(-1)}>
                Back
              </Button>
            ) : null}
            {isReview ? (
              tuneup ? (
                <Button variant="primary" onClick={create} disabled={!plan || !diff || unchanged}>
                  {unchanged ? "Nothing changed yet" : "Save changes"}
                </Button>
              ) : (
                <Button variant="primary" onClick={create} disabled={!plan || compressing}>
                  {`Create ${appTitle}`}
                </Button>
              )
            ) : (
              <Button variant="primary" onClick={() => go(1)}>
                Continue
              </Button>
            )}
          </>
        )}
      </div>
    ) : phase === "done" ? (
      <div className="flex w-full items-center justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
        <Button variant="primary" onClick={openApp}>
          Open {appTitle}
        </Button>
      </div>
    ) : phase === "error" ? (
      <div className="flex w-full items-center justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
        {manifest ? (
          <Button variant="primary" onClick={() => setPhase("questions")}>
            Back to setup
          </Button>
        ) : null}
      </div>
    ) : undefined;

  const why = step && (recFor(step) || step.why);

  return (
    <>
    <Sheet open={open && !staged && !direct} onOpenChange={(o) => !o && !busy && close()} size="wizard" header={header} footer={footer} dismissible={!busy} onInteractOutside={(e) => dirty && e.preventDefault()} bodyClassName="la-wiz-body" className="la-wiz">
      <div className="contents" onKeyDown={onKeyDown}>
        {phase === "loading" ? (
          <div className="flex h-full items-center justify-center">
            <Spinner size={20} label="Loading" />
          </div>
        ) : phase === "error" ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-10 text-center">
            <p className="text-title text-primary">Something went wrong</p>
            <p className="max-w-[360px] text-body-sm text-secondary">{error}</p>
          </div>
        ) : tuneup && (phase === "installing" || phase === "done") ? (
          <BuildView rows={build} done={phase === "done"} appTitle={manifest?.title ?? ""} appId={appId ?? ""} tuneup={!!tuneup} refEl={doneRef} />
        ) : manifest && step ? (
          <m.div
            className="la-wiz-one la-wiz-compress"
            style={appVars(appId ?? "")}
            initial={false}
            animate={compressing ? { opacity: 0, scale: 0.9, y: -16, filter: "blur(3px)" } : { opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
            transition={compressing ? { duration: 0.2, ease: [0.4, 0, 1, 1] } : { duration: 0 }}
            onAnimationComplete={() => compressing && setStaged(true)}
          >
            <div className="la-wiz-q">
              <AnimatePresence mode="wait" initial={false} custom={dir}>
                <m.div
                  key={step.id}
                  custom={dir}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, x: 28 * dir }}
                  animate={{ opacity: 1, x: 0, transition: reduced ? { duration: 0.08 } : { ...spring.settle, opacity: { duration: 0.18, ease: [0.2, 0, 0, 1] } } }}
                  exit={reduced ? { opacity: 0, transition: { duration: 0.08 } } : { opacity: 0, x: -20 * dir, transition: { duration: 0.12, ease: [0.4, 0, 1, 1] } }}
                  className="flex flex-col gap-5"
                >
                  <div className="flex flex-col gap-1.5">
                    <h2 ref={headingRef} tabIndex={-1} className="la-q-title">
                      {isReview ? (tuneup ? "How it is set up" : `Ready to make ${appTitle}`) : step.title}
                    </h2>
                    {!isReview && ((step.help && step.kind !== "connect") || why) ? (
                      <p className="text-body-sm text-secondary">
                        {step.kind !== "connect" ? step.help : null} {why ? <WhyChip text={recFor(step)?.why ?? step.why ?? ""} source={recFor(step)?.source} /> : null}
                      </p>
                    ) : null}
                    {isReview ? (
                      <p className="text-body-sm text-secondary">
                        {tuneup ? "Press an answer to change it." : "You can change all of this later."}
                        {manifest.sensitivity === "high" && !encrypted && !tuneup ? " This workspace isn’t encrypted; you can turn encryption on any time in Settings, Privacy & security." : null}
                      </p>
                    ) : null}
                  </div>
                  {isReview ? (
                    <Review
                      tuneup={!!tuneup}
                      note={converts}
                      manifest={manifest}
                      steps={steps}
                      extra={extra}
                      answers={Object.fromEntries([...steps, ...extra].map((s) => [s.id, valueFor(s)]))}
                      currency={currency}
                      sample={sample}
                      onSample={setSample}
                      onJump={(id) => {
                        setDir(1);
                        setDetour(id);
                      }}
                      made={plan ? plan.items.filter((i) => i.enabled && !disabled.includes(i.key)).length : null}
                      preview={tuneup ? null : <PlanPreview manifest={manifest} plan={plan} answers={resolved} disabled={disabled} onToggle={(key, on) => setDisabled((d) => (on ? d.filter((k) => k !== key) : [...d, key]))} currency={currency} />}
                      warnings={plan?.warnings ?? []}
                      changes={tuneup && diff ? <DiffPreview diff={diff} plan={plan} note={manifest.id === "spreadsheet-studio" ? "These answers shape the spreadsheets you make from now on; existing ones keep their sheets." : undefined} /> : null}
                      changed={tuneup && diff ? tuneupLines(diff, plan).length : 0}
                    />
                  ) : (
                    <>
                    {step.id === "currency" && converts ? <p className="text-body-sm text-warning-text">{converts}</p> : null}
                    <StepBody step={step} value={valueFor(step)} onChange={(v) => setAnswers((a) => ({ ...a, [step.id]: v }))} answers={answers} manifest={manifest} recommendation={recFor(step)} currency={currency} />
                    </>
                  )}
                </m.div>
              </AnimatePresence>
            </div>
          </m.div>
        ) : null}
      </div>
    </Sheet>
    {staged && manifest && !tuneup ? (
      <BuildStage
        appId={manifest.id}
        title={appTitle}
        items={(plan?.items ?? []).filter((i) => i.enabled && !disabled.includes(i.key))}
        progress={progress}
        label={label}
        done={phase === "done"}
        error={phase === "error" ? error : null}
        origin={origin}
        onLand={land}
        onBack={() => {
          setDirect(false);
          setStaged(false);
          setCompressing(false);
          setPhase("questions");
        }}
      />
    ) : null}
    </>
  );
}

function WhyChip({ text, source }: { text: string; source?: string }) {
  if (!text) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="lo-link" aria-label="Why this recommendation?">
          Why?
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="max-w-[300px]">
        <p className="text-body-sm text-primary">{text}</p>
        {source ? <p className="mt-2 text-caption text-tertiary">Source: {source}</p> : null}
      </PopoverContent>
    </Popover>
  );
}

function DiffPreview({ diff, plan, note }: { diff: PlanDiff; plan: GenerationPlan | null; note?: string }) {
  const conflicts = diff.update.filter((u) => u.conflict);
  // Every change by title, never by internal key: reminders once per template with a count (fix2c-apps r3 #2), a page
  // made again under the same title as one leaving as one "Replace" line (r3 #3), and what the new answers no longer
  // make, taken away as the app made it or left as you changed it (r2 #3).
  const lines = tuneupLines(diff, plan);
  const has = (tag: TuneupLine["tag"]) => lines.some((l) => l.tag === tag);
  const TAG: Record<TuneupLine["tag"], [string, string]> = {
    add: ["Add", "is-add"],
    update: ["Update", "is-update"],
    conflict: ["Edited by you", "is-conflict"],
    replace: ["Replace", "is-update"],
    trash: ["To Trash", "is-remove"],
    delete: ["Remove", "is-remove"],
    stay: ["Stays", "is-conflict"],
  };
  const trashes = has("trash");
  const deletes = has("delete");
  return (
    <div className="la-diff">
      <ul className="flex flex-col gap-1 text-body-sm">
        {lines.map((l) => (
          <li key={l.key} className="la-diff-line" data-diff-line={l.tag} {...(l.tag === "trash" || l.tag === "delete" || l.tag === "stay" ? { "data-diff-gone": l.tag } : {})}>
            <span className={cn("la-diff-tag", TAG[l.tag][1])}>{TAG[l.tag][0]}</span>
            {/* A long line (several choices of a property) wraps rather than hiding what it names. */}
            <span className="min-w-0 [overflow-wrap:anywhere]">{l.title}</span>
          </li>
        ))}
        {!lines.length ? <li className="text-tertiary">{note ?? "No changes yet."}</li> : null}
      </ul>
      {conflicts.length ? <p className="mt-2 text-caption text-warning-text">You edited {conflicts.length === 1 ? "this item" : "these items"}; applying keeps your edits and adds what’s new.</p> : null}
      {has("replace") ? <p className="mt-2 text-caption text-tertiary">Items marked Replace are made again for your new answers. The old version goes to the Trash, where you can restore it.</p> : null}
      {trashes || deletes ? (
        <p className="mt-2 text-caption text-tertiary">
          Your new answers no longer need these.
          {trashes ? " Pages and databases go to the Trash, where you can restore them." : null}
          {deletes ? " Rows, reminders and choices marked Remove are deleted." : null}
        </p>
      ) : null}
      {has("stay") ? <p className="mt-2 text-caption text-tertiary">Items marked Stays stay as they are because you changed them or other items use them.</p> : null}
    </div>
  );
}

function BuildView({ rows, done, appTitle, appId, tuneup, refEl }: { rows: BuildRow[]; done: boolean; appTitle: string; appId: string; tuneup: boolean; refEl: React.RefObject<HTMLDivElement | null> }) {
  const doneCount = rows.filter((r) => r.done).length;
  return (
    <div className="la-build" style={appVars(appId)}>
      <div className="la-build-hero">
        <div ref={refEl} className="mb-2">
          <AppTile appId={appId} size="xl" />
        </div>
        <h2 className="text-h3 text-primary" aria-live="polite">
          {done ? (tuneup ? `${appTitle} is up to date` : `${appTitle} is ready`) : tuneup ? `Changing ${appTitle}…` : `Building ${appTitle}…`}
        </h2>
        <p className="text-body-sm text-secondary">{done ? "Everything is on this device. Nothing was sent anywhere." : "Updating pages, databases and dashboards for you."}</p>
      </div>
      <div className="la-groove la-build-groove" aria-hidden>
        {/* motion: lifeAppBuild */}
        <i style={{ transform: `scaleX(${done ? 1 : Math.max(0.06, (doneCount + 0.5) / Math.max(rows.length + 1, 2))})`, transition: "transform 320ms var(--ease-out)" }} />
      </div>
      <ul className="la-build-list" aria-label="Progress">
        <AnimatePresence initial={false}>
          {rows.map((r, i) => (
            // Rows are only ever appended, so the place keeps each key stable even if two rows read alike (r3-apps#1).
            <m.li key={`${i}:${r.label}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: spring.settle }} className={cn("la-build-row", !r.done && "is-live")}>
              <span className="la-build-ico">
                {r.done ? (
                  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                    <circle cx="12" cy="12" r="10" fill="var(--app)" />
                    <m.path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="var(--accent-contrast)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }} />
                  </svg>
                ) : (
                  <Spinner size={14} />
                )}
              </span>
              <span className={cn("text-body-sm", r.done ? "text-secondary" : "text-primary")}>{r.label}</span>
            </m.li>
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}

export default WizardSheet;
