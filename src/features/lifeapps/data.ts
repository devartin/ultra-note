/**
 * Data hooks for life-app screens. Server state lives in component state fed by commands and kept fresh by events
 * (§13.1 — no query library). Listeners refresh only for `db:changed` of the databases they read (an app's own
 * databases), and skip events whose revisions they already saw. Tasks and Habits read compact views computed in Rust
 * (`lifeos_today`, `lifeos_lists`, `habits_view`) and page task rows through the windowed `db_query`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api, listen } from "@/backend";
import type { DbSchema, Id, Insight, LifeAppInstance, LifeAppManifest, LifeAppMetric, Property, RowDTO } from "@/backend/types";
import { zonedDay } from "@/lib/dates";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";

export function useInstance(instanceId: Id | null | undefined): LifeAppInstance | undefined {
  return useWorkspace(useShallow((s) => (instanceId ? s.lifeapps.find((i) => i.id === instanceId) : undefined)));
}

const manifestCache = new Map<string, Promise<LifeAppManifest>>();
export function loadManifest(appId: string): Promise<LifeAppManifest> {
  let p = manifestCache.get(appId);
  if (!p) {
    p = api.lifeapp.manifest({ id: appId });
    p.catch(() => manifestCache.delete(appId));
    manifestCache.set(appId, p);
  }
  return p;
}

export function useManifest(appId: string | null | undefined): LifeAppManifest | null {
  const [m, setM] = useState<LifeAppManifest | null>(null);
  useEffect(() => {
    if (!appId) return;
    let live = true;
    loadManifest(appId).then((x) => live && setM(x)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [appId]);
  return appId ? m : null;
}

/** Calls `fn` (debounced) whenever any database changes. */
export function useDbChanged(fn: (databaseId: Id) => void, delay = 250): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    let last: Id = "";
    const off = listen("db:changed", (e) => {
      last = e.databaseId;
      if (t) clearTimeout(t);
      t = setTimeout(() => ref.current(last), delay);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [delay]);
}

/**
 * The databases of one app instance (live, from the page tree), or of every installed app when `instanceId` is
 * omitted (Home's insights). Stable while the set does not change.
 */
export function useInstanceDbIds(instanceId?: Id | null): ReadonlySet<Id> {
  const key = useTree((s) => {
    const out: Id[] = [];
    for (const p of s.byId.values()) {
      if (p.kind !== "database" || p.deletedAt || !p.appInstanceId) continue;
      if (instanceId === undefined || p.appInstanceId === instanceId) out.push(p.id);
    }
    return out.sort().join(",");
  });
  return useMemo(() => new Set(key ? key.split(",") : []), [key]);
}

/**
 * Calls `fn` (debounced) after `db:changed` of one of `ids`, once per new revision: an event whose data and schema
 * revisions were already seen for that database (a repeated or fanned-out notification) is skipped. `hold()` may
 * return a time (performance.now()) before which the call waits, e.g. while a completed row plays its exit.
 */
export function useDbEvents(ids: ReadonlySet<Id> | Id | null | undefined, fn: () => void, delay = 80, hold?: () => number): void {
  const ref = useRef(fn);
  ref.current = fn;
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const key = ids == null ? "" : typeof ids === "string" ? ids : [...ids].sort().join(",");
  useEffect(() => {
    if (!key) return;
    const want = new Set(key.split(","));
    const seen = new Map<Id, string>();
    let t: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      t = null;
      const wait = (holdRef.current?.() ?? 0) - performance.now();
      if (wait > 0) {
        t = setTimeout(fire, wait);
        return;
      }
      ref.current();
    };
    const off = listen("db:changed", (e) => {
      if (!want.has(e.databaseId)) return;
      const rev = `${e.dataRev}:${e.schemaRev}`;
      if (seen.get(e.databaseId) === rev) return;
      seen.set(e.databaseId, rev);
      if (t) clearTimeout(t);
      t = setTimeout(fire, delay);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [key, delay]);
}

export function useMetrics(instanceId: Id | null | undefined, names: string[] = []): { metrics: Record<string, LifeAppMetric> | null; refresh: () => void } {
  const [metrics, setMetrics] = useState<Record<string, LifeAppMetric> | null>(null);
  const key = names.join(",");
  const seq = useRef(0);
  const refresh = useCallback(() => {
    if (!instanceId) return;
    const n = ++seq.current;
    api.lifeapp
      .metrics({ instanceId, names })
      .then((m) => n === seq.current && setMetrics(m))
      .catch(() => n === seq.current && setMetrics((prev) => prev ?? {}));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, key]);
  useEffect(() => {
    setMetrics(null);
    refresh();
  }, [refresh]);
  // Only this app's databases move its metrics (the Rust cache answers repeats in a few ms anyway).
  useDbEvents(useInstanceDbIds(instanceId ?? null), refresh, 250);
  return { metrics, refresh };
}

export function useInsights(instanceId?: Id): { insights: Insight[] | null; refresh: () => void; dismiss: (i: Insight, until: number | null) => Promise<void> } {
  const [insights, setInsights] = useState<Insight[] | null>(null);
  const refresh = useCallback(() => {
    api.lifeapp
      .insights(instanceId ? { instanceId } : {})
      .then(setInsights)
      .catch(() => setInsights((p) => p ?? []));
  }, [instanceId]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useDbEvents(useInstanceDbIds(instanceId), refresh, 600);
  const dismiss = useCallback(async (i: Insight, until: number | null) => {
    setInsights((list) => (list ? list.filter((x) => x.id !== i.id) : list));
    try {
      await api.lifeapp.insightMute({ instanceId: i.appInstanceId, ruleId: i.ruleId, until });
    } catch {
      refresh();
    }
  }, [refresh]);
  return { insights, refresh, dismiss };
}

// ───────────────────────────────────────────────────────────────────────────── app databases by role

export interface AppDb {
  id: Id;
  title: string;
  schema: DbSchema;
  /** Property by role (falls back to name). */
  p(roleOrName: string): Property | undefined;
}

function toAppDb(schema: DbSchema): AppDb {
  const byRole = new Map<string, Property>();
  for (const p of schema.properties) if (p.role) byRole.set(p.role, p);
  for (const [role, pid] of Object.entries(schema.database.roles ?? {})) {
    const p = schema.properties.find((x) => x.id === pid);
    if (p && !byRole.has(role)) byRole.set(role, p);
  }
  const byName = new Map(schema.properties.map((p) => [p.name, p] as const));
  return { id: schema.database.id, title: schema.database.title, schema, p: (k) => byRole.get(k) ?? byName.get(k) };
}

/** Databases generated for an instance, keyed by a role they carry (e.g. 'task.status' → Tasks). */
export function useAppDatabases(instanceId: Id | null | undefined): { dbs: AppDb[] | null; byRole: (role: string) => AppDb | undefined; refresh: () => void } {
  const ids = useTree(useShallow((s) => {
    if (!instanceId) return [] as Id[];
    const out: Id[] = [];
    for (const p of s.byId.values()) if (p.kind === "database" && p.appInstanceId === instanceId && !p.deletedAt) out.push(p.id);
    return out.sort();
  }));
  const [dbs, setDbs] = useState<AppDb[] | null>(null);
  const key = ids.join(",");
  const load = useCallback(() => {
    if (!ids.length) {
      setDbs([]);
      return;
    }
    Promise.all(ids.map((id) => api.db.getSchema({ id }).then(toAppDb).catch(() => null))).then((list) => setDbs(list.filter((x): x is AppDb => !!x)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => load(), [load]);
  // A schema change (a property added or a role set, e.g. by the vault-open upgrade of an older install) reloads.
  const dbsRef = useRef(dbs);
  dbsRef.current = dbs;
  useEffect(() => {
    if (!ids.length) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = listen("db:changed", (e) => {
      const known = dbsRef.current?.find((d) => d.id === e.databaseId);
      if (!known || known.schema.database.schemaRev === e.schemaRev) return;
      if (t) clearTimeout(t);
      t = setTimeout(load, 80);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, load]);
  const byRole = useCallback((role: string) => dbs?.find((d) => d.schema.properties.some((p) => p.role === role) || role in (d.schema.database.roles ?? {})), [dbs]);
  return { dbs, byRole, refresh: load };
}

/**
 * Every row of a database (paged 500 at a time, up to 50,000), refetched on `db:changed` for it. Costs O(rows) over
 * IPC per change: the Tasks and Habits screens use the windowed query and the Rust views (views.ts) instead, and Home
 * reads `lifeos_today` / `habits_view`. Its only caller left is the unused habitData.ts; both are dead code (3c perf
 * cross-lane request: delete them).
 */
export function useRows(databaseId: Id | null | undefined): { rows: RowDTO[] | null; refresh: () => void; setRows: (fn: (rows: RowDTO[]) => RowDTO[]) => void } {
  const [rows, setRowsState] = useState<RowDTO[] | null>(null);
  const seq = useRef(0);
  const refresh = useCallback(() => {
    if (!databaseId) return;
    const n = ++seq.current;
    // Page through the whole database: hubs compute streaks and totals from every row (a habit log easily passes 500).
    const PAGE = 500;
    const load = async () => {
      const all: RowDTO[] = [];
      for (let page = 0; page < 100; page++) {
        const res = await api.db.query({ databaseId, window: { offset: all.length, limit: PAGE }, reqId: n });
        if (n !== seq.current || "notModified" in res) return;
        all.push(...res.rows);
        if (!res.rows.length || all.length >= res.total) break;
      }
      if (n === seq.current) setRowsState(all);
    };
    load().catch(() => n === seq.current && setRowsState((p) => p ?? []));
  }, [databaseId]);
  useEffect(() => {
    setRowsState(null);
    refresh();
  }, [refresh]);
  useEffect(() => {
    if (!databaseId) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = listen("db:changed", (e) => {
      if (e.databaseId !== databaseId) return;
      if (t) clearTimeout(t);
      t = setTimeout(refresh, 60);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [databaseId, refresh]);
  const setRows = useCallback((fn: (rows: RowDTO[]) => RowDTO[]) => setRowsState((r) => (r ? fn(r) : r)), []);
  return { rows, refresh, setRows };
}

/** Root + child pages of an instance (for "Pages" lists and dashboard routing). */
export function useAppPages(rootPageId: Id | null | undefined) {
  return useTree(useShallow((s) => {
    if (!rootPageId) return [];
    return (s.children.get(rootPageId) ?? []).map((id) => s.byId.get(id)).filter((p): p is NonNullable<typeof p> => !!p && !p.deletedAt);
  }));
}

/** The first instant after `now` whose day (in the Settings time zone) differs from `today` ('YYYY-MM-DD'). */
export function nextDayStart(today: string, now = Date.now()): number {
  let lo = now;
  let hi = now + 26 * 3_600_000;
  if (zonedDay(hi) === today) return hi;
  while (hi - lo > 1_000) {
    const mid = Math.floor((lo + hi) / 2);
    if (zonedDay(mid) === today) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * "Now" for a screen that shows the day and, loosely, the time of day (Home's agenda line). It never runs on an
 * interval: one timeout moves it at the next midnight (the Settings time zone), and it catches up, when it is more
 * than `intervalMs` old, as the window gets focus or becomes visible and on the next click or key press. A screen
 * left alone does no work at all. Screens that need only the day use `useToday()` (views.ts).
 */
export function useStableNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  const today = zonedDay(now);
  useEffect(() => {
    const at = now.getTime();
    const bump = () => setNow(new Date());
    const stale = () => {
      if (Date.now() - at >= intervalMs || zonedDay() !== today) bump();
    };
    const shown = () => {
      if (document.visibilityState === "visible") stale();
    };
    const t = window.setTimeout(bump, Math.max(1_000, nextDayStart(today, at) - Date.now() + 50));
    const opts = { capture: true, passive: true } as const;
    window.addEventListener("focus", stale);
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("pointerdown", stale, opts);
    window.addEventListener("keydown", stale, opts);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("focus", stale);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("pointerdown", stale, opts);
      window.removeEventListener("keydown", stale, opts);
    };
  }, [now, today, intervalMs]);
  return now;
}
