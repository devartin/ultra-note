/**
 * Reads asked ahead for the first route's first frame (r5-perf-unlock: unlock → Home ≤ 1.5 s, brief §5).
 *
 * `enterShell` asks Home's reads as soon as the workspace is open, before the shell's first render, so they run in
 * Rust while the shell and Home render instead of leaving from Home's effects behind its first long frames (on the
 * desktop every request waits for the page's main thread). The hook that asks the same question takes the answer:
 *
 *   primeFirstRead(firstReadKey.lifeosToday(id, today), () => api.lifeos.today({ instanceId: id, today }));   // boot
 *   …
 *   (takeFirstRead<LifeOsToday>(firstReadKey.lifeosToday(id, today)) ?? api.lifeos.today({ instanceId: id, today }))  // hook
 *
 * An answer is taken at most once, and only while it is fresh: within FRESH_MS of being asked and before the first
 * `emp:route-ready` (the route has its data by then; every later read asks Rust as before). A key nobody takes costs
 * nothing more than the read itself. The key names the command and every argument that changes its answer.
 */
import type { Id } from '@/backend/types';
import { ROUTE_READY_EVENT } from './routeReady';

const FRESH_MS = 3000;

/** The keys Home's first-frame reads are asked under (the command and every argument that changes the answer). */
export const firstReadKey = {
  firstRun: () => 'home:first-run',
  events: (today: string) => `calendar_events|${today}|${today}`,
  lifeosToday: (instanceId: Id, today: string) => `lifeos_today|${instanceId}|${today}`,
  habitsView: (instanceId: Id, today: string, heatDays: number) => `habits_view|${instanceId}|${today}|${heatDays}`,
  glance: (instanceId: Id) => `finance_glance|${instanceId}`,
  page: (id: Id) => `page_get|${id}`,
};

interface Asked {
  at: number;
  answer: Promise<unknown>;
}

const asked = new Map<string, Asked>();
let watching = false;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Ask `read` now; the first `takeFirstRead(key)` while it is fresh gets its answer instead of asking again. Returns
 * the answer (already guarded against an unhandled rejection).
 */
export function primeFirstRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  let answer: Promise<T>;
  try {
    answer = read();
  } catch (e) {
    answer = Promise.reject(e);
  }
  // Nobody may take it: a failure must not surface as an unhandled rejection (the taker sees it if it takes it).
  answer.catch(() => undefined);
  asked.set(key, { at: now(), answer });
  if (!watching && typeof window !== 'undefined') {
    watching = true;
    window.addEventListener(
      ROUTE_READY_EVENT,
      () => {
        watching = false;
        asked.clear();
      },
      { once: true },
    );
  }
  return answer;
}

/** The answer asked ahead under `key`, once and while fresh; `undefined` means: ask it yourself. */
export function takeFirstRead<T>(key: string): Promise<T> | undefined {
  const a = asked.get(key);
  if (!a) return undefined;
  asked.delete(key);
  return now() - a.at <= FRESH_MS ? (a.answer as Promise<T>) : undefined;
}

/** Forget every answer asked ahead (a lock, a workspace switch). */
export function dropFirstReads(): void {
  asked.clear();
  // The next boot watches for its own first route-ready (a listener left from this one only clears early, and once).
  watching = false;
}
