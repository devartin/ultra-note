/**
 * A code-split part of a hub that shows on the first frame once its code is there. `React.lazy` suspends on its first
 * render even when the module is already in memory, and React then holds the reveal for 300 ms: every tab of Money and
 * Investments went blank the first time it was opened. This renders the component directly once loaded, and the
 * placeholder only while it really is not.
 */
import { useEffect, useReducer, useState, type ComponentType, type ReactNode } from "react";

export interface ReadyLazy<P> {
  C: ComponentType<P>;
  /** Fetches the code ahead (at idle). Only this makes the first opening instant. */
  load: () => Promise<void>;
}

export function readyLazy<P extends object = object>(get: () => Promise<{ default: ComponentType<P> }>, fallback: ReactNode = null): ReadyLazy<P> {
  let Loaded: ComponentType<P> | null = null;
  let loading: Promise<void> | null = null;
  const load = () =>
    (loading ??= get().then(
      (m) => void (Loaded = m.default),
      (e: unknown) => {
        loading = null; // a failed download can be tried again
        throw e;
      },
    ));
  function C(props: P) {
    const [, arrived] = useReducer((n: number) => n + 1, 0);
    const [error, setError] = useState<unknown>(null);
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      load().then(
        () => live && arrived(),
        (e: unknown) => live && setError(e ?? new Error("Couldn’t load this part")),
      );
      return () => {
        live = false;
      };
    }, []);
    if (error) throw error;
    return Loaded ? <Loaded {...props} /> : fallback;
  }
  return { C, load };
}
