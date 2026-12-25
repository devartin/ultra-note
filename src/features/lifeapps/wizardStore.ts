/**
 * App wizard launcher (§6.5 entry points). Any feature can open the wizard:
 *
 *   openWizard('money-hq')                         // fresh install
 *   openWizard('habits', { parentId: projectId })  // install with the hub inside a project (1.0 brief §2.2)
 *   openWizard('life-os', { tuneup: instanceId })  // tune-up with stored answers pre-filled
 *   openWizard('habits', { express: true })        // no questions: built with what first run would answer
 *
 * Routes work too: `navigate({ t: 'lifeapps', appId: 'tax-organizer' })` opens the gallery with that wizard open,
 * which is how the palette ("Set up taxes") and onboarding hand over.
 */
import { create } from "zustand";
import type { Id, LifeAppMode } from "@/backend/types";

interface WizardState {
  open: boolean;
  appId: string | null;
  mode: LifeAppMode;
  /** Tune-up of an installed instance. */
  tuneup: Id | null;
  /** Answers to pre-fill (tune-up, onboarding hand-off). */
  seed: Record<string, unknown> | null;
  /** Build at once with first run's answers (the gallery's "Set up" for Tasks and Habits); the questions show only if that fails. */
  express: boolean;
  /** The question to open first, instead of the summary (Budget's "change plan" opens the plan). */
  step: string | null;
  /** Document or project the new app's hub is created in (`lifeapp_install.parentId`). */
  parentId: Id | null;
  openWizard(appId: string, opts?: { mode?: LifeAppMode; tuneup?: Id; answers?: Record<string, unknown>; parentId?: Id; express?: boolean; step?: string }): void;
  close(): void;
}

export const useWizard = create<WizardState>()((set) => ({
  open: false,
  appId: null,
  mode: "quick",
  tuneup: null,
  seed: null,
  express: false,
  step: null,
  parentId: null,
  openWizard: (appId, opts) => set({ open: true, appId, mode: opts?.mode ?? (opts?.tuneup ? "guided" : "quick"), tuneup: opts?.tuneup ?? null, seed: opts?.answers ?? null, express: !!opts?.express, step: opts?.step ?? null, parentId: opts?.parentId ?? null }),
  close: () => set({ open: false }),
}));

/** Answers given and not applied yet, so closing the sheet by accident loses nothing. Kept in memory only. */
export interface WizardDraft {
  answers: Record<string, unknown>;
  index: number;
  mode: LifeAppMode;
  disabled: string[];
}
const drafts = new Map<string, WizardDraft>();
export const draftKey = (appId: string, tuneup: Id | null) => `${appId}:${tuneup ?? "new"}`;
export const readDraft = (key: string): WizardDraft | undefined => drafts.get(key);
export function keepDraft(key: string, draft: WizardDraft | null): void {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
}

export const openWizard = (appId: string, opts?: Parameters<WizardState["openWizard"]>[1]) => useWizard.getState().openWizard(appId, opts);
