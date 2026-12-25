/** The wait after five wrong passwords, counted down in the key itself. */
import { useEffect, useState } from 'react';

/** Seconds until `untilMs`. Wakes when the shown number changes and not after it has reached zero. */
export function useCountdown(untilMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (untilMs <= Date.now()) return;
    let t = 0;
    const tick = () => {
      const n = Date.now();
      setNow(n);
      if (n < untilMs) t = window.setTimeout(tick, ((untilMs - n) % 1000 || 1000) + 5);
    };
    tick();
    return () => window.clearTimeout(t);
  }, [untilMs]);
  return Math.max(0, Math.ceil((untilMs - now) / 1000));
}

/** 30 → "0:30" */
export const fmtWait = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
