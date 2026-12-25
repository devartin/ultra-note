/** One long job (a backup, a restore, encrypting): how far it is, in the backend's own words. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JobHandle } from '@/backend';
import type { JobEvent } from '@/backend/types';

export interface Progress {
  /** 0 to 1, or null while there is nothing to measure yet. */
  part: number | null;
  label: string;
}

export function useJob() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const handle = useRef<JobHandle<unknown> | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);

  /** Rejects as the job does; `progress` is back to null either way. */
  const run = useCallback(async <R>(first: string, start: (onEvent: (e: JobEvent) => void) => Promise<JobHandle<R>>): Promise<R> => {
    setProgress({ part: null, label: first });
    try {
      const h = await start((e) => {
        if (e.kind === 'progress' && live.current) setProgress((p) => ({ part: e.total > 0 ? Math.min(1, e.done / e.total) : null, label: e.label ?? p?.label ?? first }));
      });
      handle.current = h as JobHandle<unknown>;
      return await h.result;
    } finally {
      handle.current = null;
      if (live.current) setProgress(null);
    }
  }, []);

  const cancel = useCallback(() => void handle.current?.cancel().catch(() => undefined), []);
  return { progress, run, cancel };
}
