/**
 * One cancellable Google run (sign-in, import or export) whose job handle arrives only after the request returns
 * (r3-x-gcancel). Cancel works at any moment: before the handle exists it ends the run at once (the screen goes back,
 * later progress and results are ignored) and the job is cancelled the moment its handle arrives.
 *
 *   const run = useRunGuard();
 *   const t = run.start();
 *   const h = await api.gdocs.import(...);
 *   if (!run.hold(t, h)) return;          // cancelled while starting: already cancelled for us
 *   const result = await h.result;
 *   if (!run.alive(t)) return;            // cancelled meanwhile
 *   …
 *   <Button onClick={() => { run.cancel(); setPhase({ t: "form" }); }}>Cancel</Button>
 */
import { useState } from "react";
import type { JobHandle } from "@/backend";

export interface RunGuard {
  /** Starts a run; returns its token. */
  start(): number;
  /** Whether run `t` is still the current one (not cancelled or replaced). */
  alive(t: number): boolean;
  /** Keeps run `t`'s job so Cancel can stop it, or cancels it at once when the run was cancelled meanwhile. */
  hold(t: number, job: JobHandle<unknown>): boolean;
  /** Ends the current run: its later events are ignored and its job, now or once known, is cancelled. */
  cancel(): void;
}

export function makeRunGuard(): RunGuard {
  let run = 0;
  let job: JobHandle<unknown> | null = null;
  const stop = (h: JobHandle<unknown>) => void h.cancel().catch(() => undefined);
  return {
    start() {
      job = null;
      run += 1;
      return run;
    },
    alive: (t) => t === run,
    hold(t, h) {
      if (t !== run) {
        stop(h);
        return false;
      }
      job = h;
      return true;
    },
    cancel() {
      run += 1;
      const h = job;
      job = null;
      if (h) stop(h);
    },
  };
}

/** A {@link RunGuard} that lives as long as the component. */
export function useRunGuard(): RunGuard {
  return useState(makeRunGuard)[0];
}
