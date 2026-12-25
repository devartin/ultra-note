/**
 * "Go to that screen and do this there": a command or a menu elsewhere asks, the screen takes it when it is mounted (or at
 * once when it is open already). Each request is handed over exactly once. Used by the commands of apps whose dialogs
 * live in their own screens:
 *
 *   export const moneyRequest = appRequest<MoneyAction>("money-hq");
 *   moneyRequest.ask({ do: "addAccount" }, "accounts");             // from a command
 *   moneyRequest.useRequest(instanceId, (a) => …);                  // once, in the app's hub
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { installedApp } from "@/app/commands";
import { navigate, type AppRoute } from "@/app/router";
import type { Id } from "@/backend/types";

export interface AppRequest<A> {
  /** Opens the screen (an app on `tab`) and leaves the request. False, with the app's page in Apps opened, if it is not there. */
  ask(action: A, tab?: string): boolean;
  /** Runs `take` for what was asked: on mount, and whenever something is asked while the screen is open. */
  useRequest(instanceId: Id | null, take: (action: A) => void): void;
  /** The request without React (tests). */
  take(instanceId: Id | null): A | null;
}

/** A request nobody took (the screen failed to open) must not go off when the app is opened much later. */
const STALE_MS = 30_000;

export function appRequest<A>(target: string | (() => AppRoute)): AppRequest<A> {
  let pending: { instanceId: Id | null; action: A; at: number } | null = null;
  const subs = new Set<() => void>();
  const changed = () => subs.forEach((f) => f());
  const subscribe = (f: () => void) => {
    subs.add(f);
    return () => void subs.delete(f);
  };
  const now = () => pending;
  const take = (instanceId: Id | null): A | null => {
    if (!pending || pending.instanceId !== instanceId) return null;
    const { action, at } = pending;
    pending = null;
    changed();
    return Date.now() - at < STALE_MS ? action : null;
  };
  return {
    ask(action, tab) {
      if (typeof target === "function") {
        pending = { instanceId: null, action, at: Date.now() };
        navigate(target());
        changed();
        return true;
      }
      const inst = installedApp(target);
      if (!inst) {
        navigate({ t: "lifeapps", appId: target });
        return false;
      }
      pending = { instanceId: inst.id, action, at: Date.now() };
      navigate({ t: "app", instanceId: inst.id, ...(tab ? { tab } : null) });
      changed();
      return true;
    },
    take,
    useRequest(instanceId, run) {
      const waiting = useSyncExternalStore(subscribe, now, now);
      const latest = useRef(run);
      latest.current = run;
      useEffect(() => {
        const action = waiting && take(instanceId);
        if (action) latest.current(action);
      }, [waiting, instanceId]);
    },
  };
}
