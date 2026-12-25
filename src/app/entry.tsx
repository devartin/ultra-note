/**
 * A component whose code comes in a chunk of its own, without `React.lazy`: use it for a screen, a tab or a dialog.
 *
 *   const Budget = entry(() => import("./Budget"));                      // default export
 *   const Goals = entry(() => import("./Goals").then((m) => ({ default: m.Goals })));
 *
 *   <Waiting.Provider value={<MySkeleton />}><Budget.C month={m} /></Waiting.Provider>
 *   onPointerEnter={() => void Budget.load()}                            // or registerLatePreload(Budget.load) (boot.ts)
 */
import { createContext, useContext, useLayoutEffect, useState, type ComponentType, type ReactNode } from "react";

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;
export interface Entry<P> {
  load: Loader<P>;
  /**
   * The route's component. With its chunk loaded (preloaded on idle or on hover) it renders at once; without, it shows the
   * route's skeleton until the chunk is in and then renders in the next commit. It never suspends: a `lazy()` component
   * commits the Suspense fallback and React then holds the reveal for ~300 ms, however soon the code came (perf#1). A chunk
   * that fails to load is thrown to the route's error boundary, and "Try again" really asks again.
   */
  C: ComponentType<P>;
  /** The loaded component, once the chunk is in. */
  ready: ComponentType<P> | null;
}

/** What an entry shows while its code arrives: the route's skeleton (RouteView), the shell's (App), or nothing (a dialog). */
export const Waiting = createContext<ReactNode>(null);

export function entry<P extends object>(load: Loader<P>): Entry<P> {
  let promise: Promise<{ default: ComponentType<P> }> | null = null;
  const e: Entry<P> = {
    load: () =>
      (promise ??= load().then(
        (m) => {
          e.ready = m.default;
          return m;
        },
        (err) => {
          promise = null; // allow a retry after a failed chunk download
          throw err;
        },
      )),
    C: () => null,
    ready: null,
  };
  e.C = function Route(props: P) {
    // Chosen once per mount, so a component never switches type (and loses its state) when its chunk arrives.
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => e.ready);
    const [failed, setFailed] = useState<{ err: unknown } | null>(null);
    const waiting = useContext(Waiting);
    // A layout effect: a chunk that is already on its way in resolves before the skeleton has been on screen for a frame.
    useLayoutEffect(() => {
      if (Comp) return;
      let live = true;
      e.load().then(
        (m) => live && setComp(() => m.default),
        (err: unknown) => live && setFailed({ err }),
      );
      return () => {
        live = false;
      };
    }, [Comp]);
    if (failed) throw failed.err;
    if (!Comp) return <>{waiting}</>;
    // What waits is for this entry only, not for entries inside it.
    return (
      <Waiting.Provider value={null}>
        <Comp {...props} />
      </Waiting.Provider>
    );
  };
  return e;
}
