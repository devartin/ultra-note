/**
 * What the sheet needs from the capture grammar, and from the date parser behind it (49 KB gzip), as a chunk of its own:
 * the sheet and its keyboard come up without waiting for it. Loading the sheet's chunk (at idle, MobileRoot) warms it.
 */
import { useEffect, useState } from 'react';

const load = () => import('./grammarParts');
export type Grammar = Awaited<ReturnType<typeof load>>;

let ready: Grammar | null = null;
let pending: Promise<Grammar> | null = null;

export function loadGrammar(): Promise<Grammar> {
  pending ??= load().then(
    (m) => (ready = m),
    (e: unknown) => {
      pending = null;
      throw e;
    },
  );
  return pending;
}

export function useGrammar(): Grammar | null {
  const [g, setG] = useState(ready);
  useEffect(() => {
    if (g) return;
    let live = true;
    loadGrammar().then(
      (m) => live && setG(m),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [g]);
  return g;
}

void loadGrammar().catch(() => undefined);
