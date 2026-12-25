/**
 * Data hooks shared by the finance hubs. Server state lives in component state fed by commands (the backend's
 * compact views: `finance_ledger`, `portfolio_book`, `tax_records`, …) and refreshed by `db:changed` events
 * (§13.1 — no TanStack Query). The hubs never read whole databases or generated option ids.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { errorMessage, listen } from "@/backend";
import type { Id } from "@/backend/types";
import { selectBaseCurrency, useSettings } from "@/stores/settings";
import { useTree } from "@/stores/tree";
import { isReducedMotion } from "@/ui/motion/useReducedEffects";

export interface AsyncState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => void;
  /** Replace the data optimistically. */
  set: (fn: (prev: T | undefined) => T | undefined) => void;
}

// ───────────────────────────────────────────────────────────────────────────── read cache

/**
 * Finance reads remembered for the next visit (stale-while-revalidate, 3c perf: Money Overview took three or four
 * renders as its eight reads came back). A screen that opens again shows them on its first frame and still asks
 * again, replacing them only when the answer differs. A change to an app's database (or to one the page tree does
 * not know yet) empties the cache: finance figures are read from app databases only, so an edit in an ordinary
 * table or document keeps them (3c perf: it used to send Money's next visit back to eight cold reads). An entry
 * lives at most READ_TTL_MS, and never past the day it was read on (figures relative to today). Memory only:
 * locking reloads the page.
 */
const reads = new Map<string, { at: number; v: unknown }>();
/** Reads under way (a prefetch), joined by a screen that asks the same while they run instead of asking twice. */
const inflight = new Map<string, { gen: number; p: Promise<unknown> }>();
const READ_TTL_MS = 30 * 60_000;
/** A screen shown from remembered reads asks again this long after it mounted. */
const REVALIDATE_AFTER_MS = 300;
/**
 * A read answered this recently is not asked again by a screen that shows it: anything that moves a finance figure in
 * the meantime empties the cache (a change to an app's database) or reloads the screen itself (`useDbChanged`). Home
 * asks the Overview's first-frame reads moments before a visit right after it; asking them again 300 ms into that visit
 * only repeated them (3d M1 review: no duplicate reads).
 */
const FRESH_READ_MS = 5_000;
/**
 * A screen shown from a just-read answer checks this long after mounting whether a change emptied the cache meanwhile
 * (after its own `useDbChanged` debounce, which reloads it when its listener was already in place).
 */
const SETTLE_CHECK_MS = 700;
let readGen = 0;
let readsWired = false;

function wireReads(): void {
  if (readsWired) return;
  readsWired = true;
  const forget = () => {
    reads.clear();
    inflight.clear();
    readGen += 1;
  };
  listen("db:changed", (e) => {
    if (e.dependent || !movesFinance(e.databaseId)) return;
    forget();
  });
  // The workspace currency decides whether Investments counts in net worth: the remembered figures are out of date.
  useSettings.subscribe((s, prev) => {
    if (selectBaseCurrency(s) !== selectBaseCurrency(prev)) forget();
  });
}

/** Whether a change to `databaseId` can move a finance read: it belongs to an app, or the tree does not know it. */
export function movesFinance(databaseId: Id): boolean {
  const node = useTree.getState().byId.get(databaseId);
  return !node || !!node.appInstanceId;
}

/** The remembered answer of `key`, if fresh. */
export function cachedRead<T>(key: string): T | undefined {
  const e = reads.get(key);
  if (!e) return undefined;
  if (Date.now() - e.at > READ_TTL_MS || new Date(e.at).toDateString() !== new Date().toDateString()) {
    reads.delete(key);
    return undefined;
  }
  return e.v as T;
}

/** Whether the remembered answer of `key` was read moments ago (`FRESH_READ_MS`): a screen shows it without asking again. */
export function justRead(key: string): boolean {
  const e = reads.get(key);
  return !!e && Date.now() - e.at < FRESH_READ_MS && cachedRead(key) !== undefined;
}

function rememberRead(key: string, v: unknown, gen: number): void {
  wireReads();
  // Asked before a change that emptied the cache: the answer may already be out of date.
  if (gen !== readGen) return;
  if (reads.size > 200) reads.clear();
  reads.set(key, { at: Date.now(), v });
}

/** Prefetches timed so far (see `timeRead`). */
let timedReads = 0;
/** At most this many are timed per page load: the first visits' reads, without an ever-growing timeline. */
const MAX_TIMED_READS = 64;

/**
 * Records a prefetched read as an `emp:read` user-timing entry (`detail.key`, from the ask to the answer): the perf
 * spec reads Rust's part of Money's first frame from these, since Home asks those reads before the visit starts.
 */
function timeRead(key: string, start: number): void {
  if (timedReads >= MAX_TIMED_READS || typeof performance === "undefined") return;
  timedReads += 1;
  try {
    performance.measure("emp:read", { start, end: performance.now(), detail: { key } });
  } catch {
    /* no user timing here */
  }
}

/** Asks `fn` now and remembers its answer under `key` (a screen prefetched so it opens with its figures). */
export async function prefetchRead<T>(key: string, fn: () => Promise<T>): Promise<void> {
  wireReads();
  if (cachedRead(key) !== undefined || inflight.has(key)) return;
  const gen = readGen;
  const start = typeof performance === "undefined" ? 0 : performance.now();
  const p = fn();
  inflight.set(key, { gen, p });
  try {
    const v = await p;
    timeRead(key, start);
    rememberRead(key, v, gen);
  } catch {
    /* the screen asks again itself */
  } finally {
    if (inflight.get(key)?.p === p) inflight.delete(key);
  }
}

/**
 * `fn()`, or the same read already under way in this generation (a prefetch, or another screen's first ask); a read
 * started here is registered too, so a prefetch that comes later joins it instead of asking again.
 */
function joinOrRun<T>(key: string | undefined, fn: () => Promise<T>): Promise<T> {
  const running = key ? inflight.get(key) : undefined;
  if (running && running.gen === readGen) return running.p as Promise<T>;
  const p = fn();
  if (key) {
    wireReads();
    inflight.set(key, { gen: readGen, p });
    const drop = () => {
      if (inflight.get(key)?.p === p) inflight.delete(key);
    };
    p.then(drop, drop);
  }
  return p;
}

/** The cache key of a read: its command and request. */
export const readKey = (command: string, req: unknown): string => `${command}:${JSON.stringify(req)}`;

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Run `fn` when `deps` change; keep the previous data while reloading (no flashes on refresh). With `cacheKey`, the
 * read is remembered (see `cachedRead`): a remembered answer is shown at once and replaced only when the new one
 * differs (`same`, JSON equality by default — pass it when `T` is not plain JSON).
 */
export function useAsync<T>(
  fn: () => Promise<T>,
  deps: unknown[],
  opts: { enabled?: boolean; cacheKey?: string; same?: (a: T, b: T) => boolean } = {},
): AsyncState<T> {
  const key = opts.cacheKey;
  const [data, setData] = useState<T | undefined>(() => (key ? cachedRead<T>(key) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !(key && cachedRead(key) !== undefined));
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const enabled = opts.enabled ?? true;
  const same = opts.same ?? sameJson;
  useEffect(() => {
    if (!enabled) return;
    const id = ++seq.current;
    const hit = key ? cachedRead<T>(key) : undefined;
    // A remembered answer shows at once; the fresh one replaces it below only if it differs.
    if (hit !== undefined) setData((prev) => (prev !== undefined && same(prev, hit) ? prev : hit));
    else setLoading(true);
    const gen = readGen;
    // The first ask joins a prefetch of the same read still under way (Money opened while Home's warm-up runs).
    const run = (first: boolean) =>
      (first ? joinOrRun(key, fn) : fn())
        .then((v) => {
          if (id !== seq.current) return;
          if (key) rememberRead(key, v, gen);
          setData((prev) => (key && prev !== undefined && same(prev, v) ? prev : v));
          setError(null);
        })
        .catch((e) => {
          if (id !== seq.current) return;
          setError(errorMessage(e) || "Something went wrong");
        })
        .finally(() => {
          if (id === seq.current) setLoading(false);
        });
    // Shown from memory: ask again once the screen has painted, not while its first frames are being laid out.
    if (hit === undefined || tick > 0) {
      void run(tick === 0);
      return;
    }
    // Read moments ago (Home's prefetch for a visit right after it): the answer on screen is the current one, unless
    // a change lands while the screen is still subscribing (`useDbChanged` listens asynchronously, so a write made just
    // before the visit empties the cache without reaching it): ask again once if the cache moved on since this effect.
    if (key && justRead(key)) {
      setLoading(false);
      const t = window.setTimeout(() => {
        if (readGen !== gen) void run(false);
      }, SETTLE_CHECK_MS);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => void run(false), REVALIDATE_AFTER_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const set = useCallback((f: (prev: T | undefined) => T | undefined) => setData((p) => f(p)), []);
  return { data, error, loading, reload, set };
}

/** Call `onChange` (debounced) whenever any of the databases changes. */
export function useDbChanged(dbIds: (Id | undefined)[], onChange: () => void, delay = 180): void {
  const key = dbIds.filter(Boolean).join("|");
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!key) return;
    const ids = new Set(key.split("|"));
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = listen("db:changed", (e) => {
      if (!ids.has(e.databaseId)) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => cb.current(), delay);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [key, delay]);
}

/** Re-render every `ms` (relative times, countdowns). */
export function useNow(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useStableMemo<T>(fn: () => T, deps: unknown[]): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(fn, deps);
}

// ───────────────────────────────────────────────────────────────────────────── chart scrub

export interface ScrubStore {
  get: () => number | null;
  set: (i: number | null) => void;
  subscribe: (fn: () => void) => () => void;
  hostRef: (el: HTMLElement | null) => void;
}

/** Scrub index outside React state: subscribers re-render, the owner (and its chart) does not. Mirrors
 * `data-scrub` on the hero host for CSS. */
export function useScrubStore(): ScrubStore {
  const [store] = useState<ScrubStore>(() => {
    let idx: number | null = null;
    let host: HTMLElement | null = null;
    const subs = new Set<() => void>();
    return {
      get: () => idx,
      set: (i) => {
        if (i === idx) return;
        idx = i;
        if (host) {
          if (i === null) host.removeAttribute("data-scrub");
          else host.setAttribute("data-scrub", "");
        }
        subs.forEach((fn) => fn());
      },
      subscribe: (fn) => {
        subs.add(fn);
        return () => subs.delete(fn);
      },
      hostRef: (el) => {
        host = el;
      },
    };
  });
  return store;
}

export function useScrubIdx(store: ScrubStore): number | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

// ───────────────────────────────────────────────────────────────────────────── disclosure glide (FLIP)

const GLIDE = { duration: 240, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/**
 * Siblings displaced by a disclosure glide into place on the compositor instead of the disclosure animating `height`
 * (DESIGN §5.4 rule 5). When `dep` changes, the children's offsets are read once during render (the DOM still shows
 * the previous commit), again after the commit, and each moved child plays a `translate` FLIP (`translate` composes
 * with any transform the element already has). Pair with `AnimatePresence mode="popLayout"` so exits leave the flow in
 * the same commit. `ref` targets the container; pass `self` to glide the element itself instead of its children.
 */
export function useFlip<T extends HTMLElement>(dep: unknown, opts: { self?: boolean } = {}) {
  const ref = useRef<T>(null);
  const last = useRef(dep);
  const before = useRef<Map<HTMLElement, number> | null>(null);
  const targets = (): HTMLElement[] => {
    const host = ref.current;
    if (!host) return [];
    return opts.self ? [host] : (Array.from(host.children) as HTMLElement[]);
  };
  if (last.current !== dep) {
    last.current = dep;
    before.current = new Map(targets().map((el) => [el, el.offsetTop]));
  }
  useLayoutEffect(() => {
    const prev = before.current;
    before.current = null;
    if (!prev || isReducedMotion()) return;
    for (const el of targets()) {
      const b = prev.get(el);
      if (b === undefined) continue;
      const dy = b - el.offsetTop;
      if (Math.abs(dy) < 0.5) continue;
      el.animate?.([{ translate: `0 ${dy}px` }, { translate: "0 0" }], GLIDE);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dep]);
  return ref;
}
