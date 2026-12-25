/**
 * A screen in its own chunk. Once the chunk is in, the screen renders directly: `lazy()` alone suspends for a frame even
 * then, which would show the placeholder during a push (the desktop's routes.tsx does the same, MOT-13).
 */
import { lazy, useState, type ComponentType } from 'react';

export interface LazyScreen<P> {
  C: ComponentType<P>;
  load(): Promise<unknown>;
}

export function lazyScreen<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): LazyScreen<P> {
  let ready: ComponentType<P> | null = null;
  let promise: Promise<{ default: ComponentType<P> }> | null = null;
  const get = () =>
    (promise ??= load().then(
      (m) => {
        ready = m.default;
        return m;
      },
      (e: unknown) => {
        promise = null; // a failed download can be tried again
        throw e;
      },
    ));
  const Lazy = lazy(get) as unknown as ComponentType<P>;
  function Screen(props: P) {
    const [Comp] = useState<ComponentType<P>>(() => ready ?? Lazy);
    return <Comp {...props} />;
  }
  return { C: Screen, load: get };
}
