/**
 * r3-x-gcancel: Cancel works at every moment of a Google run, including before the job handle exists (while Google is
 * still opening): the run ends at once and its job is cancelled the moment the handle arrives.
 */
import { describe, expect, test, vi } from "vitest";
import type { JobHandle } from "@/backend";
import { makeRunGuard } from "./runGuard";

const job = () => {
  const cancel = vi.fn(() => Promise.resolve());
  return { handle: { jobId: "j", result: new Promise(() => undefined), cancel } as unknown as JobHandle<unknown>, cancel };
};

describe("a cancellable Google run", () => {
  test("Cancel before the job exists ends the run and cancels the job as soon as it arrives", () => {
    const run = makeRunGuard();
    const t = run.start();
    run.cancel();
    expect(run.alive(t)).toBe(false);
    const j = job();
    expect(run.hold(t, j.handle)).toBe(false);
    expect(j.cancel).toHaveBeenCalledTimes(1);
  });

  test("Cancel after the job arrived cancels it once; a new run is not affected", () => {
    const run = makeRunGuard();
    const t = run.start();
    const j = job();
    expect(run.hold(t, j.handle)).toBe(true);
    expect(run.alive(t)).toBe(true);
    run.cancel();
    run.cancel();
    expect(j.cancel).toHaveBeenCalledTimes(1);
    expect(run.alive(t)).toBe(false);
    const t2 = run.start();
    const k = job();
    expect(run.hold(t2, k.handle)).toBe(true);
    expect(k.cancel).not.toHaveBeenCalled();
    expect(run.alive(t2)).toBe(true);
  });

  test("a run replaced by a newer one never takes over its job", () => {
    const run = makeRunGuard();
    const old = run.start();
    const fresh = run.start();
    const j = job();
    expect(run.hold(old, j.handle)).toBe(false);
    expect(j.cancel).toHaveBeenCalledTimes(1);
    expect(run.alive(fresh)).toBe(true);
  });
});
