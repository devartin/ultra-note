/**
 * Command palette and quick find (§5.9). Mounted once by the shell; opened through the ui store (⌘K all, ⌘P pages,
 * ⌘⇧P commands, ? shortcuts).
 *
 *   (none) pages, recent, actions      >  commands (the open page's first; with lists of their own: Theme →, Accent → …)
 *   #  databases and rows              @  dates (daily notes, calendar)
 *   $SYM quote with sparkline + delta  =  calculator (units, currency; ↵ copies)
 *   ?  shortcuts
 *
 * Pages are matched fuzzily on the client (instant, with highlights) and merged with the backend's content hits
 * (snippets). Ranking: score = match × (1 + 0.3·recency + 0.2·frequency + 0.1·favorite). ⇧↵ opens in side peek.
 * Commands, places and settings are found by name and by the words people use for them (names.ts); the open screen's own
 * come first. Highlighting a Theme/Accent/Density option previews it live; Esc restores.
 */
import * as RD from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import {
  ArrowRight, Calculator, CalendarDays, Check, ChevronDown, ChevronLeft, Database, FilePlus, FileSearch, Hash, Keyboard,
  LineChart, ListTodo, Plus, Search, Settings, SquareChevronRight, TextSearch,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { commandTitle, disabledReason, getCommands, isAvailable, isHere, openScopes, openTodayNote, runCommand, subscribeCommands, type AppCommand } from "@/app/commands";
import { navigate, useRoute, type AppRoute } from "@/app/router";
import { preloadRoute } from "@/app/routes";
import { keysOf, scopesOfScreen } from "@/app/shortcuts";
import { api, latestRequest } from "@/backend";
import type { Id, PageMeta, Quote, SearchFilters, SearchHit } from "@/backend/types";
import { dayAndTime } from "@/features/calendar/clock";
import { identity } from "@/features/lifeapps/identity";
import { showsMoney } from "@/features/shell/moneyScreens";
import { PageIcon } from "@/features/shell/PageIcon";
import { SECTIONS, SETTING_ENTRIES, settingAvailable } from "@/features/settings/meta";
import { Sparkline } from "@/charts/Sparkline";
import { cn } from "@/lib/cn";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { formatDate, isoDay } from "@/lib/dates";
import { dayOfStart, eventIdOfHit, focusCalendar } from "@/features/calendar/focus";
import { formatCurrency } from "@/lib/format";
import { useNav } from "@/stores/nav";
import { usePrivacy } from "@/stores/privacy";
import { useSearch } from "@/stores/search";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useUi, type PaletteMode } from "@/stores/ui";
import { useVault } from "@/stores/vault";
import { useWorkspace } from "@/stores/workspace";
import { Kbd } from "@/ui/Kbd";
import { keepOpenForTopLayer } from "@/ui/layer";
import { Spinner } from "@/ui/Spinner";
import { duration, ease } from "@/ui/motion/tokens";
import { motionMs, REGISTER } from "@/ui/motion/register";
import { steadyFade } from "@/ui/motion/steadyFade";
import { isReducedMotion } from "@/ui/motion/useReducedEffects";
import { calc, calcSync, isCurrencyQuery, type CalcResult } from "./calc";
import { CommandDialogs } from "./CommandDialogs";
import { fuzzy, looseTitleMatch, pageMatch } from "./fuzzy";
import { commandIcon } from "./icons";
import type { MoneyTarget, TaskTags } from "./capture";
import { takeHeldKeys } from "./keyBuffer";
import { parseTypedDate } from "./dayFirst";
import { asksToDelete, rankOf, searchNames, type Hit, type Named } from "./names";
import { NESTED, type NestedPage, type NestedId } from "./nested";
import { takePaletteList } from "./openList";
import { capResults, FIRST_ASK, FULL_ASK, hideAmounts, lastPages, narrowFilters, showAllLabel, sortHits, type Narrow } from "./results";
import { takePaletteOrigin } from "./origin";
import { ALL_SHORTCUTS, keyWords, SHORTCUT_SCOPES } from "./shortcutList";
import { loadExtras, useExtras } from "./useExtras";
import "./palette.css";

// ───────────────────────────────────────────────────────────────────────────── model

type Scope = "all" | "pages" | "commands" | "tags" | "dates" | "quote" | "calc" | "shortcuts";

interface Item {
  id: string;
  group: string;
  title: string;
  ranges?: [number, number][];
  subtitle?: string;
  snippet?: { text: string; ranges: [number, number][] };
  /** Words of the query a near match does not hold ("Without “booking”"). */
  missing?: string[];
  icon: ReactNode;
  shortcut?: string;
  hint?: string;
  checked?: boolean;
  route?: AppRoute;
  /** Live preview while highlighted (nested pages). */
  preview?: () => void;
  run: (opts: { peek: boolean }) => void | Promise<void>;
  /** Keep the palette open after running (pushes a nested page). */
  stay?: boolean;
  /** Has no route, but `run` can open it at the side (a day's note). */
  canPeek?: boolean;
  /** Why it can't be used right now: shown greyed, never selected. */
  disabled?: string;
  /** Deletes something nobody asked to delete: never the selected first row. */
  danger?: boolean;
  render?: ReactNode;
  score?: number;
}

const PREFIX: Record<string, Scope> = { ">": "commands", "#": "tags", "@": "dates", $: "quote", "=": "calc", "?": "shortcuts" };

const SCOPE_LABEL: Record<Scope, string> = {
  all: "",
  pages: "Pages",
  commands: "Commands",
  tags: "Databases",
  dates: "Dates",
  quote: "Quote",
  calc: "Calculator",
  shortcuts: "Shortcuts",
};

const PLACEHOLDER: Record<Scope, string> = {
  all: "Search, or type what you want to do",
  pages: "Find a page…",
  commands: "Run a command…",
  tags: "Find a database or row…",
  dates: "Try “tomorrow”, “next friday” or “dec 24”…",
  quote: "Symbol or company, e.g. NOVA",
  calc: "12 × 4.5 · 15% of 80 · 5 km in mi · 120 usd in eur",
  shortcuts: "Find a shortcut…",
};

const modeToScope = (m: PaletteMode): Scope => (m === "pages" ? "pages" : m === "commands" ? "commands" : m === "shortcuts" ? "shortcuts" : "all");

const DAY = 86_400_000;

function recency(updatedAt: number, now: number): number {
  return Math.exp(-(now - updatedAt) / (7 * DAY));
}

function pathOf(byId: Map<Id, PageMeta>, meta: PageMeta): string {
  const parts: string[] = [];
  let p = meta.parentId ? byId.get(meta.parentId) : undefined;
  let guard = 0;
  while (p && guard++ < 12) {
    parts.unshift(p.title || "Untitled");
    p = p.parentId ? byId.get(p.parentId) : undefined;
  }
  return parts.join(" / ");
}

function routeForPage(meta: Pick<PageMeta, "id" | "kind" | "appInstanceId">): AppRoute {
  if (meta.kind === "database") return { t: "db", id: meta.id };
  if (meta.kind === "sheet") return { t: "sheet", id: meta.id };
  if ((meta.kind === "app" || meta.kind === "dashboard") && meta.appInstanceId) return { t: "app", instanceId: meta.appInstanceId };
  return { t: "page", id: meta.id };
}

function Highlight({ text, ranges }: { text: string; ranges?: [number, number][] }) {
  if (!ranges?.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([s, e], i) => {
    if (s > at) out.push(text.slice(at, s));
    out.push(
      <mark key={i} className="cmdk-hl">
        {text.slice(s, e)}
      </mark>,
    );
    at = e;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** Where a result is, or when, or what it is: one quiet fact at the right end of its row. A list's row says which list. */
function whereOf(it: Item): string | undefined {
  if (it.render) return it.hint;
  return it.id.startsWith("row:") ? it.hint : (it.subtitle ?? it.hint);
}

function IconTile({ children }: { children: ReactNode }) {
  return (
    <span className="cmdk-icon" aria-hidden>
      {children}
    </span>
  );
}

// ───────────────────────────────────────────────────────────────────────────── async sources

function useContentHits(q: string, enabled: boolean, filters?: SearchFilters, limit = FIRST_ASK) {
  const [state, setState] = useState<{ q: string; hits: SearchHit[]; loading: boolean; ready: boolean }>({ q: "", hits: [], loading: false, ready: true });
  const latest = useMemo(() => latestRequest(), []);
  const filterKey = JSON.stringify(filters ?? null);
  // The index builds after the first screen has settled (or when the palette opens): a query answered while it was
  // building ("Indexing…") runs again once `search:ready` says it is done.
  const indexReady = useSearch((s) => s.indexReady);
  useEffect(() => {
    const query = q.trim();
    if (!enabled || !query) {
      latest.next();
      setState({ q: "", hits: [], loading: false, ready: true });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    const t = window.setTimeout(() => {
      const reqId = latest.next();
      api.search
        .query({ q: query, workspaceId: useWorkspace.getState().workspace?.id, limit, reqId, filters })
        .then((res) => {
          if (!latest.isLatest(res.reqId)) return;
          setState({ q: query, hits: res.hits, loading: false, ready: res.indexReady });
        })
        .catch(() => latest.isLatest(reqId) && setState((s) => ({ ...s, loading: false })));
    }, 70);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, enabled, filterKey, limit, latest, indexReady]);
  return state;
}

interface QuoteRow {
  symbol: string;
  name: string;
  exchange: string;
  quote?: Quote;
  spark?: number[];
}

/**
 * Why a quote lookup returned nothing: offline (offline mode or no connection), the providers failed, or no provider
 * can search stocks (Finnhub and Tiingo need a free key; CoinGecko searches crypto only).
 */
type QuoteError = "offline" | "failed" | "nokey" | null;

/** Explains an empty quote search (the backend answers [] when it can't reach anyone). */
async function whyNoQuotes(): Promise<QuoteError> {
  if (useSettings.getState().vault?.offline || (typeof navigator !== "undefined" && navigator.onLine === false)) return "offline";
  try {
    const providers = await api.market.providers();
    const search = providers.filter((p) => p.enabled && p.caps.includes("search") && (!p.needsKey || p.configured));
    if (!search.some((p) => !p.caps.includes("crypto"))) return "nokey";
    if (search.length && search.every((p) => p.health === "down")) return "offline";
  } catch {
    return null;
  }
  return null;
}

function useQuotes(q: string, enabled: boolean): { rows: QuoteRow[] | null; error: QuoteError } {
  const [rows, setRows] = useState<QuoteRow[] | null>(null);
  const [error, setError] = useState<QuoteError>(null);
  const latest = useMemo(() => latestRequest(), []);
  useEffect(() => {
    const query = q.trim();
    if (!enabled) return;
    if (!query) {
      setRows(null);
      setError(null);
      return;
    }
    const t = window.setTimeout(async () => {
      const reqId = latest.next();
      try {
        const res = await api.market.search({ q: query, limit: 5, reqId });
        if (!latest.isLatest(reqId)) return;
        const base: QuoteRow[] = res.results.map((r) => ({ symbol: r.symbol, name: r.name, exchange: r.exchange }));
        const why = base.length ? null : await whyNoQuotes();
        if (!latest.isLatest(reqId)) return;
        setError(why);
        setRows(base);
        if (!base.length) return;
        const syms = base.map((r) => r.symbol);
        const to = isoDay();
        const from = isoDay(Date.now() - 45 * DAY);
        const [quotes, bars] = await Promise.all([
          api.market.quotes({ symbols: syms }).catch(() => [] as Quote[]),
          Promise.all(syms.map((s) => api.market.bars({ symbol: s, interval: "1d", from, to, adjusted: true }).catch(() => null))),
        ]);
        if (!latest.isLatest(reqId)) return;
        setRows(base.map((r, i) => ({ ...r, quote: quotes.find((x) => x.symbol === r.symbol), spark: bars[i]?.c.slice(-30) })));
      } catch (e) {
        if (!latest.isLatest(reqId)) return;
        const code = (e as { code?: string } | null)?.code;
        setError(code === "OFFLINE" || code === "NETWORK" ? "offline" : "failed");
        setRows([]);
      }
    }, 120);
    return () => window.clearTimeout(t);
  }, [q, enabled, latest]);
  return { rows, error };
}

function useCalc(q: string, enabled: boolean): { result: CalcResult | null; pending: boolean } {
  const sync = useMemo(() => (enabled ? calcSync(q) : null), [q, enabled]);
  const [asyncRes, setAsync] = useState<{ q: string; r: CalcResult | null } | null>(null);
  useEffect(() => {
    if (!enabled || sync || !q.trim()) return;
    let live = true;
    const t = window.setTimeout(() => {
      void calc(q).then((r) => live && setAsync({ q, r }));
    }, 120);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q, enabled, sync]);
  if (sync) return { result: sync, pending: false };
  if (asyncRes && asyncRes.q === q) return { result: asyncRes.r, pending: false };
  return { result: null, pending: enabled && !!q.trim() };
}

/** A command, or one of the palette's own lists, as it is found by name. */
type Action = Named & ({ kind: "command"; c: AppCommand } | { kind: "list"; id: NestedId; section: string });

const HERE = "This page";
/** The order of the resting list; the sections of the apps follow. */
const SECTION_ORDER = [HERE, "Create", "Go to", "View", "Privacy & security", "Preferences", "Help"];
const sectionOf = (a: Action): string => (a.here ? HERE : a.kind === "list" ? a.section : a.c.section === "Navigation" ? "Go to" : a.c.section);

/** The open screen's commands apart from the others, each best first. */
const splitHere = (hits: readonly Hit<Action>[]) => {
  const here = hits.filter((h) => h.item.here);
  const rest = hits.filter((h) => !h.item.here);
  return { here, rest, hereFirst: !!here[0] && (!rest[0] || rankOf(here[0]) >= rankOf(rest[0])) };
};

// ───────────────────────────────────────────────────────────────────────────── component

export default function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const mode = useUi((s) => s.paletteMode);
  const initialQuery = useUi((s) => s.paletteQuery);
  const close = useUi((s) => s.closePalette);
  /** Esc pops a nested page / scope first; the palette registers the handler here. */
  const escRef = useRef<(() => boolean) | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // S7: grow from the control that opened it (sidebar Search row), else drop from the top centre (⌘K).
  const origin = useMemo(() => (open ? takePaletteOrigin() : null), [open]);
  // What had focus (and where we were) when the palette opened, for focus restoration on close.
  // Captured on the closed → open transition (before the palette mounts, so activeElement is still the opener).
  const openedFrom = useRef<{ focus: HTMLElement | null; route: unknown }>({ focus: null, route: null });
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) openedFrom.current = { focus: document.activeElement instanceof HTMLElement ? document.activeElement : null, route: useNav.getState().route };
  wasOpen.current = open;
  const grow = useMemo(() => {
    if (!origin || typeof window === "undefined") return null;
    const w = Math.min(640, window.innerWidth - 32);
    const left = (window.innerWidth - w) / 2;
    const top = window.innerHeight * 0.14;
    return { ox: origin.left + origin.width / 2 - left, oy: origin.top + origin.height / 2 - top };
  }, [origin]);
  // Opened with the pointer (register palette, C2): the panel settles from .98 and fades over 180ms and the scrim fades
  // over 100ms, as WAAPI fades whose first painted frame is their start and that keep their frames through the long
  // first render (steadyFade.ts; MOT-13: a cold open used to show its first frame 90–115ms late, half faded in). Opened
  // with ⌘K (keyboardOverlay, C0): present at its first frame. Reduced motion: instant.
  const growRef = useRef(grow);
  growRef.current = grow;
  const entered = useRef(new WeakSet<Element>());
  const enter = useCallback((el: HTMLElement | null, frames: Keyframe[], ms: number) => {
    if (!el || !growRef.current || isReducedMotion() || entered.current.has(el)) return;
    entered.current.add(el);
    steadyFade(el, ms, frames);
  }, []);
  const setPanel = useCallback(
    (el: HTMLDivElement | null) => {
      panelRef.current = el;
      enter(el, [{ opacity: 0, transform: "scale(0.98)" }, { opacity: 1, transform: "none" }], motionMs("palette"));
    },
    [enter],
  );
  const setScrim = useCallback((el: HTMLDivElement | null) => enter(el, [{ opacity: 0 }, { opacity: 1 }], duration.fast * 1000), [enter]);
  // MOT-13: the first open costs what a later one does. Once the shell is idle, load what opening used to wait for
  // (the extras chunk with capture and places, which arrived mid-entrance and rendered the list again; the recents
  // and frequencies), then render the palette once, hidden and off screen, and drop it at the next idle moment: the
  // first real open then runs warm code (a cold first render took ~45ms more and its first frame came 80–115ms late).
  const [warm, setWarm] = useState(false);
  const warmEsc = useRef<(() => boolean) | null>(null);
  useEffect(() => {
    const id = requestIdle(
      () => {
        void loadExtras().catch(() => undefined);
        // Recents and frequencies only: asking the index status would start the post-unlock jobs (index build)
        // beside Money's ledger warm-up; the real open asks it.
        void useSearch.getState().load({ status: false });
        setWarm(true);
      },
      { timeout: 4000 },
    );
    return () => cancelIdle(id);
  }, []);
  useEffect(() => {
    if (!warm) return;
    const id = requestIdle(() => setWarm(false), { timeout: 2000 });
    return () => cancelIdle(id);
  }, [warm]);

  // modal={false}: a modal Radix dialog sets pointer-events:none (inherited) on <body> and locks scroll, which
  // restyled the whole document (~2,000 elements, twice) in the opening frame. The scrim already blocks the page,
  // outside presses / focus still dismiss, and the panel declares aria-modal and traps Tab itself.
  return (
    <>
    <CommandDialogs />
    <RD.Root open={open} onOpenChange={(o) => !o && close()} modal={false}>
      {warm && !open && typeof document !== "undefined"
        ? createPortal(
            <div className="cmdk-warm" aria-hidden inert>
              <div className="cmdk-panel layer-2">
                <Palette warm initialScope="all" initialQuery="" onClose={() => undefined} escRef={warmEsc} />
              </div>
            </div>,
            document.body,
          )
        : null}
      <AnimatePresence>
        {open ? (
          <RD.Portal forceMount key="cmdk">
            {/* Our own scrim (a non-modal Radix dialog renders no Overlay): it blocks the page, and a press on it is
                a press outside the panel, which dismisses. */}
            <m.div
              ref={setScrim}
              className="cmdk-scrim"
              aria-hidden
              initial={false}
              animate={{ opacity: 1, transition: { duration: 0 } }}
              exit={{ opacity: 0, transition: { duration: grow ? 0.1 : 0, ease: ease.in } }}
            />
            <div className="cmdk-pos">
              <RD.Content
                asChild
                forceMount
                aria-describedby={undefined}
                onOpenAutoFocus={(e) => e.preventDefault()}
                onCloseAutoFocus={(e) => {
                  // The palette has no Radix trigger and stays mounted through its exit, so Radix would drop focus on
                  // <body>. Restore it ourselves: after a navigation focus the content region; otherwise go back to
                  // whatever opened the palette. Never steal focus from something that already took it (a dialog the
                  // command opened, an editor that autofocused).
                  e.preventDefault();
                  const ae = document.activeElement;
                  if (ae && ae !== document.body && ae.isConnected) return;
                  const navigated = useNav.getState().route !== openedFrom.current.route;
                  const back = openedFrom.current.focus;
                  if (!navigated && back && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
                  else document.querySelector<HTMLElement>('.emp-content[data-region="content"]')?.focus({ preventScroll: true });
                }}
                onEscapeKeyDown={(e) => {
                  if (escRef.current?.()) e.preventDefault();
                }}
                // A press or focus in a toast is not outside the palette (ui/layer.ts, r3-sh-toastclick).
                onInteractOutside={keepOpenForTopLayer}
              >
                <m.div
                  ref={setPanel}
                  // Non-modal Radix dialog (see RD.Root): we declare the modality and keep Tab inside ourselves.
                  aria-modal="true"
                  onKeyDown={(e) => {
                    if (e.key !== "Tab" || !panelRef.current) return;
                    const f = [...panelRef.current.querySelectorAll<HTMLElement>('input, button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')].filter((el) => el.offsetParent !== null);
                    if (!f.length) return;
                    const i = f.indexOf(document.activeElement as HTMLElement);
                    const next = e.shiftKey ? (i <= 0 ? f[f.length - 1] : f[i - 1]) : i === f.length - 1 || i < 0 ? f[0] : f[i + 1];
                    e.preventDefault();
                    next.focus();
                  }}
                  className="cmdk-panel layer-2"
                  style={grow ? { transformOrigin: `${grow.ox}px ${grow.oy}px` } : undefined}
                  // Opened by keyboard (no origin) the palette is C0: present at its first frame, gone at once. Opened
                  // by pointer it is C2 (register palette): its entrance is setPanel's steadyFade (above), towards the
                  // control that opened it; the exit is motion's. Reduced motion: instant (MotionGlobalConfig).
                  initial={false}
                  animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0 } }}
                  exit={!grow ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.98, transition: { duration: REGISTER.palette.out / 1000, ease: ease.in } }}
                >
                  <RD.Title className="sr-only">Command palette</RD.Title>
                  <Palette initialScope={modeToScope(mode)} initialQuery={initialQuery} onClose={close} escRef={escRef} />
                </m.div>
              </RD.Content>
            </div>
          </RD.Portal>
        ) : null}
      </AnimatePresence>
    </RD.Root>
    </>
  );
}

/** `warm`: the hidden idle render (see CommandPalette): no focus, no held keys, no loading. */
function Palette({ initialScope, initialQuery, onClose, escRef, warm = false }: { initialScope: Scope; initialQuery: string; onClose: () => void; escRef: { current: (() => boolean) | null }; warm?: boolean }) {
  const [scope, setScope] = useState<Scope>(() => {
    const p = PREFIX[initialQuery.charAt(0)];
    return p && initialScope === "all" ? p : initialScope;
  });
  const [input, setInput] = useState(() => (PREFIX[initialQuery.charAt(0)] && initialScope === "all" ? initialQuery.slice(1) : initialQuery));
  // Keys typed between ⌘K and this mount (keyBuffer.ts) are replayed into the input before the first paint.
  const held = useRef<string | null>(null);
  // A menu can ask for one of the palette's own lists straight away ("Remind me…": openList.ts).
  const [stack, setStack] = useState<NestedId[]>(() => {
    const list = warm ? null : takePaletteList();
    return list ? [list] : [];
  });
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<(() => void) | null>(null);

  // Re-sync when the store asks for another mode while open (⌘P while ⌘K is open).
  const opened = useRef(initialScope);
  useEffect(() => {
    if (opened.current === initialScope) return;
    opened.current = initialScope;
    setScope(initialScope);
    setStack([]);
  }, [initialScope]);

  useLayoutEffect(() => {
    if (warm) return;
    held.current = takeHeldKeys();
    inputRef.current?.focus();
    if (held.current) onInput(input + held.current);
    void useSearch.getState().load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore any live preview when unmounting without a choice.
  useEffect(() => () => restoreRef.current?.(), []);

  /** The query "Show all … results" was pressed for; the next keystroke folds the list again. */
  const [allFor, setAllFor] = useState<string | null>(null);
  const [narrowed, setNarrow] = useState<Narrow>("all");

  const nested: NestedPage | null = stack.length ? NESTED[stack[stack.length - 1]] : null;
  const q = input;
  const effectiveScope: Scope = nested ? "commands" : scope;

  const commands = useSyncExternalStore(subscribeCommands, getCommands, getCommands);
  const byId = useTree((s) => s.byId);
  const favorites = useWorkspace((s) => s.workspace?.favorites ?? []);
  const recents = useWorkspace((s) => s.recents);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const frequency = useSearch((s) => s.frequency);
  const encrypted = useVault((s) => !!s.status?.encrypted);
  const route = useRoute();

  // Capture (t / n / −12.50 …) and places load as their own chunk when the palette opens (useExtras.ts).
  const extras = useExtras();
  const capture = useMemo(() => (extras && !nested && scope === "all" ? extras.parseCapture(q) : null), [extras, q, nested, scope]);
  const hasLifeOs = lifeapps.some((a) => a.appId === "life-os" && !a.detached);
  const hasMoney = lifeapps.some((a) => a.appId === "money-hq" && !a.detached);
  /** An app that shows money (Money, Investments, Taxes): what "Hide numbers" is for. */
  const hasMoneyFigures = lifeapps.some((a) => !a.detached && (a.appId === "money-hq" || a.appId === "portfolio" || a.appId === "tax-organizer"));
  const [moneyTarget, setMoneyTarget] = useState<MoneyTarget | null>(null);
  const [account, setAccount] = useState<{ id: Id; name: string } | null>(null);
  const wantsMoney = capture?.kind === "money";
  useEffect(() => {
    if (!wantsMoney || moneyTarget || !hasMoney || !extras) return;
    let live = true;
    void extras.loadMoneyTarget().then(async (t) => {
      if (!live || !t) return;
      setMoneyTarget(t);
      setAccount(await extras.captureAccount(t));
    });
    return () => {
      live = false;
    };
  }, [wantsMoney, moneyTarget, hasMoney, extras]);
  // A task's #tags: Tasks' contexts, areas and lists, so the preview says what each one sets.
  const [taskTags, setTaskTags] = useState<TaskTags | null>(null);
  const wantsTags = capture?.kind === "task" && capture.tags.length > 0;
  useEffect(() => {
    if (!wantsTags || taskTags || !hasLifeOs || !extras) return;
    let live = true;
    void extras.loadTaskTags().then((t) => live && setTaskTags(t));
    return () => {
      live = false;
    };
  }, [wantsTags, taskTags, hasLifeOs, extras]);

  // What can be done, by name: read once per screen, not on every keystroke.
  const actions = useMemo<Action[]>(() => {
    const scopes = openScopes(route);
    const out: Action[] = [];
    for (const c of commands) {
      if (!c.hidden && isAvailable(c)) out.push({ kind: "command", c, title: commandTitle(c), keywords: c.keywords, here: isHere(c, scopes), danger: c.danger });
    }
    for (const id of Object.keys(NESTED) as NestedId[]) {
      const page = NESTED[id];
      if (!page.available || page.available()) out.push({ kind: "list", id, title: page.title, keywords: page.keywords, here: page.here, section: page.section ?? "Preferences" });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `when` and titles read these stores
  }, [commands, route, byId, lifeapps, favorites, encrypted]);

  const wantContent = !nested && (scope === "all" || scope === "pages" || scope === "tags") && q.trim().length > 0;
  /** Everything is listed (once asked for), and may be narrowed to one kind or to the open page. */
  const showAll = scope === "all" && !nested && !!q.trim() && allFor === q;
  const narrow: Narrow = showAll ? narrowed : "all";
  const openPage = route.t === "page" || route.t === "db" || route.t === "sheet" ? byId.get(route.id) : undefined;
  const contentLimit = showAll ? FULL_ASK : FIRST_ASK;
  const content = useContentHits(q, wantContent, scope === "tags" ? { type: ["database", "row"] } : narrowFilters(narrow, openPage?.id), contentLimit);
  const { rows: quotes, error: quoteError } = useQuotes(q, !nested && scope === "quote");
  const calcState = useCalc(q, !nested && scope === "calc");

  const finish = useCallback(
    (fn: () => void | Promise<void>) => {
      restoreRef.current = null;
      // Input never waits on motion: the palette closes and the choice runs at once.
      onClose();
      // Let the panel start its exit before heavy navigation work.
      window.setTimeout(() => {
        Promise.resolve()
          .then(fn)
          .catch((e) => notify.fromError(e, "That didn’t work"));
      }, 0);
    },
    [onClose],
  );

  const openRoute = useCallback(
    (r: AppRoute, peek: boolean, id?: Id) => {
      if (id) useSearch.getState().recordOpen(id);
      if (q.trim()) useSearch.getState().addRecent(q.trim());
      finish(() => (peek ? useUi.getState().openPeek(r) : navigate(r)));
    },
    [finish, q],
  );

  // ── items

  const numbersHidden = usePrivacy((s) => s.hidden);
  /** A database row hit (EE-25: plain search finds rows too). */
  const rowItem = useCallback(
    (h: SearchHit, group: string, query: string): Item => {
      const r: AppRoute = { t: "row", id: h.id };
      return {
        id: `row:${h.id}:${group}`,
        group,
        title: h.title || "Untitled",
        ranges: fuzzy(query, h.title || "")?.ranges,
        // Which list it is in stands at the right; where that list is, if it is inside something else, below. An app's
        // database often shares its hub's name ("Tasks / Tasks"): say it once.
        subtitle: h.path.filter((p, i) => p !== h.path[i - 1]).slice(0, -1).join(" / ") || undefined,
        // The fields of a row, not a place in its note.
        snippet: h.snippet && numbersHidden && !h.blockId ? hideAmounts(h.snippet) : h.snippet,
        missing: h.missing,
        icon: (
          <span className="cmdk-icon cmdk-icon-page" aria-hidden>
            <PageIcon icon={h.icon} kind="doc" size={18} />
          </span>
        ),
        hint: h.path[h.path.length - 1] || "Item",
        route: r,
        run: ({ peek }) => openRoute(r, peek, h.id),
      };
    },
    [openRoute, numbersHidden],
  );

  /** A calendar event hit (imported or Google): opens the Calendar on its day, with its details. */
  const eventItem = useCallback(
    (h: SearchHit, query: string): Item => {
      const start = h.start ?? "";
      const when = !start ? "" : start.length <= 10 ? formatDate(start, "full") : dayAndTime(formatDate(start, "full"), start);
      return {
        id: `event:${h.id}`,
        group: "Events",
        title: h.title || "Untitled event",
        ranges: fuzzy(query, h.title || "")?.ranges,
        // When and which calendar first; the matched words of its place or notes below (not a repeat of the title).
        subtitle: [when, h.path.join(" / ")].filter(Boolean).join(" · ") || undefined,
        snippet: h.snippet && h.snippet.text.trim() !== (h.title || "").trim() ? h.snippet : undefined,
        missing: h.missing,
        icon: (
          <IconTile>
            <CalendarDays size={16} strokeWidth={1.75} />
          </IconTile>
        ),
        hint: "Event",
        run: () =>
          finish(() => {
            if (start) focusCalendar({ day: dayOfStart(start), eventId: eventIdOfHit(h.id) });
            navigate({ t: "calendar" });
          }),
      };
    },
    [finish],
  );

  const pageItem = useCallback(
    (meta: PageMeta, group: string, match?: { ranges: [number, number][] }, hit?: Pick<SearchHit, "snippet" | "blockId" | "missing">): Item => {
      const blockId = hit?.blockId;
      const r = routeForPage(meta);
      const finalRoute: AppRoute = blockId && r.t === "page" ? { ...r, blockId } : r;
      return {
        id: `page:${meta.id}${blockId ? `:${blockId}` : ""}:${group}`,
        group,
        title: meta.title || "Untitled",
        ranges: match?.ranges,
        subtitle: pathOf(byId, meta) || undefined,
        snippet: hit?.snippet,
        missing: hit?.missing,
        icon: (
          <span className="cmdk-icon cmdk-icon-page" aria-hidden>
            <PageIcon page={meta} size={18} />
          </span>
        ),
        hint: meta.kind === "database" ? "Database" : meta.kind === "sheet" ? "Spreadsheet" : meta.kind === "app" || meta.kind === "dashboard" ? "App" : undefined,
        route: finalRoute,
        run: ({ peek }) => openRoute(finalRoute, peek, meta.id),
      };
    },
    [byId, openRoute],
  );

  const commandItem = useCallback(
    (c: AppCommand, group: string, ranges?: [number, number][]): Item => {
      const Icon = commandIcon(c.icon);
      const why = disabledReason(c);
      return {
        id: `cmd:${c.id}:${group}`,
        group,
        title: commandTitle(c),
        ranges,
        disabled: why ?? undefined,
        hint: why ?? undefined,
        icon: (
          <IconTile>
            <Icon size={16} strokeWidth={1.75} />
          </IconTile>
        ),
        shortcut: c.shortcut,
        run: () => finish(() => void runCommand(c.id)),
      };
    },
    [finish],
  );

  const nestedEntry = useCallback(
    (id: NestedId, group: string, ranges?: [number, number][]): Item => {
      const page = NESTED[id];
      const Icon = page.icon;
      return {
        id: `nest:${id}:${group}`,
        group,
        title: `${page.title}…`,
        ranges,
        icon: (
          <IconTile>
            <Icon size={16} strokeWidth={1.75} />
          </IconTile>
        ),
        hint: "→",
        stay: true,
        run: () => {
          setStack((s) => [...s, id]);
          setInput("");
        },
      };
    },
    [],
  );

  const allPlaces = useMemo(
    () => (extras?.placesFor(lifeapps, (inst) => byId.get(inst.rootPageId)?.title) ?? []).map((pl) => ({ ...pl, keywords: [...pl.keywords, `${pl.app} ${pl.title}`] })),
    [extras, lifeapps, byId],
  );
  const settingNames = useMemo(
    () => [
      ...SECTIONS.map((s) => ({ key: s.id as string, title: s.title, path: "Settings", keywords: s.keywords, icon: s.icon, section: s.id as string })),
      ...SETTING_ENTRIES.map((e) => ({
        key: e.id,
        title: e.title,
        // Rows that only exist once encryption is on still match, but say so (they land on the Encryption row).
        path: `Settings / ${SECTIONS.find((s) => s.id === e.section)?.title ?? ""}${settingAvailable(e, encrypted) ? "" : " · comes with encryption"}`,
        keywords: e.keywords ?? [],
        icon: SECTIONS.find((s) => s.id === e.section)?.icon,
        section: `${e.section}:${e.id}`,
      })),
    ],
    [encrypted],
  );

  const actionItem = useCallback(
    (h: Hit<Action>, group: string, askedToDelete: boolean): Item => {
      const it = h.item.kind === "command" ? commandItem(h.item.c, group, h.ranges) : nestedEntry(h.item.id, group, h.ranges);
      return h.item.danger && !askedToDelete ? { ...it, danger: true } : it;
    },
    [commandItem, nestedEntry],
  );

  const now = Date.now();
  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    const query = q.trim();
    const livePages = Array.from(byId.values()).filter((p) => !p.deletedAt && !p.flags.template && !p.flags.inline);
    const rankPage = (p: PageMeta, match: number) => {
      const f = frequency[p.id] ?? 0;
      const freq = f > 0 ? Math.min(1, Math.log2(1 + f) / 4) : 0;
      return match * (1 + 0.3 * recency(p.updatedAt, now) + 0.2 * freq + 0.1 * (favorites.includes(p.id) ? 1 : 0));
    };
    const fuzzyPages = (limit: number, filter: (p: PageMeta) => boolean = () => true) => {
      const scored: { p: PageMeta; ranges: [number, number][]; s: number }[] = [];
      for (const p of livePages) {
        if (!filter(p)) continue;
        // Very scattered matches on short queries are noise ("lis" → "Life OS"), unless the query is a typo of a title
        // word ("taxs" → Taxes, "mony" → Money).
        const r = pageMatch(query, p.title || "Untitled");
        if (r) scored.push({ p, ranges: r.ranges, s: rankPage(p, r.match) });
      }
      scored.sort((a, b) => b.s - a.s);
      // Past the first few only titles that really hold the words: scattered letters would make "Show all" a long way
      // to nothing.
      return scored.filter((x, i) => i < 7 || !looseTitleMatch(query, x.p.title || "")).slice(0, limit);
    };
    /** Hits on pages as rows; the ones the title search lists already are left out. */
    const pageHits = (hits: readonly SearchHit[], group: string) =>
      hits.flatMap((h) => {
        const meta = byId.get(h.id);
        return meta ? [() => pageItem(meta, group, { ranges: fuzzy(query, h.title || "")?.ranges ?? [] }, h)] : [];
      });

    // ── nested page (Theme →, Accent → …)
    if (nested) {
      for (const opt of nested.options()) {
        const r = query ? searchNames(query, [opt])[0] : { match: 1, ranges: [] as [number, number][] };
        if (!r) continue;
        out.push({
          id: `opt:${nested.id}:${opt.value}`,
          group: nested.title,
          title: opt.title,
          ranges: r.ranges,
          subtitle: opt.subtitle,
          icon: opt.icon,
          checked: opt.checked,
          preview: opt.preview,
          stay: opt.insert !== undefined,
          hint: opt.hint,
          run: () => {
            // "What you can type": choosing an example types it, so the next line shows what it does.
            if (opt.insert !== undefined) {
              setStack([]);
              const p = PREFIX[opt.insert.charAt(0)];
              setScope(p ?? "all");
              setInput(p ? opt.insert.slice(1) : opt.insert);
              inputRef.current?.focus();
              return;
            }
            const apply = opt.apply;
            restoreRef.current = null;
            const origin = listRef.current?.querySelector<HTMLElement>("[data-selected='true'] .cmdk-icon");
            finish(() => apply?.(origin ?? null));
          },
        });
      }
      return out;
    }

    // Lists of where you were leave out the page that is open: ⌘K or ⌘P, then Enter, goes back to the one before.
    const here = "id" in route ? route.id : route.t === "app" ? lifeapps.find((a) => a.id === route.instanceId)?.rootPageId : undefined;
    switch (effectiveScope) {
      case "all": {
        if (!query) {
          const recentPages = recents.map((id) => byId.get(id)).filter((p): p is PageMeta => !!p && !p.deletedAt && p.id !== here).slice(0, 5);
          for (const p of recentPages) out.push(pageItem(p, "Recent"));
          // Three commands that fit the screen behind (fv-ee#3: only what this workspace has). Everything else is one
          // row away in All commands, and by name.
          const onPage = route.t === "page" || route.t === "db" || route.t === "sheet";
          const inMoney = hasMoneyFigures && showsMoney(route, lifeapps, onPage ? byId.get((route as { id: Id }).id)?.appInstanceId : undefined);
          const suggested = onPage ? ["page.new", "page.copyLink", "daily.today"] : route.t === "calendar" ? ["event.new", "page.new", "daily.today"] : inMoney && route.t !== "home" ? ["txn.add", "import.statement", "privacy.toggle"] : ["page.new", "task.add", "daily.today"];
          for (const id of suggested) {
            const c = commands.find((x) => x.id === id);
            if (c && isAvailable(c)) out.push(commandItem(c, "Suggested"));
          }
          out.push({
            id: "mode:commands",
            group: "More",
            title: "All commands",
            icon: (
              <IconTile>
                <SquareChevronRight size={16} strokeWidth={1.75} />
              </IconTile>
            ),
            hint: ">",
            stay: true,
            run: () => {
              setScope("commands");
              setInput("");
              inputRef.current?.focus();
            },
          });
          out.push(nestedEntry("typing", "More"));
          break;
        }
        // A capture prefix puts its row first; a page whose title starts the same way ("Task list") is the next row,
        // one ↓ away (Flow r2 §2.7: prefix grammar, capture row first, the page second).
        let captureRow: Item | null = null;
        if (capture && extras) {
          const d = extras.describeCapture(capture, { lifeOs: hasLifeOs, money: hasMoney, account: account?.name, categories: moneyTarget?.categories, currency: moneyTarget?.currency, taskTags });
          const failed = capture.kind === "error";
          captureRow = {
            id: "capture:row",
            group: "Add",
            title: d.title,
            subtitle: d.meta.join(" · ") || (failed ? (capture.target === "money" ? "Type an amount, then who it was paid to" : undefined) : undefined),
            icon: (
              <IconTile>
                <Plus size={16} strokeWidth={1.75} />
              </IconTile>
            ),
            hint: failed ? undefined : capture.kind === "money" && moneyTarget && moneyTarget.accounts.length > 1 ? "Tab: account" : "Add",
            stay: failed && !(capture.target === "money" && hasMoney),
            run: () => {
              if (capture.kind !== "error") return finish(() => void extras.runCapture(capture, account?.id));
              // A money line that can't be read opens Money's transactions, where the full form lives.
              const money = lifeapps.find((a) => a.appId === "money-hq" && !a.detached);
              if (capture.target === "money" && money) finish(() => navigate({ t: "app", instanceId: money.id, tab: "transactions" }));
            },
          };
        }
        const lower = query.toLowerCase();
        if (captureRow) out.push(captureRow);
        // Groups are ordered by their best match so an exact command or setting beats a weak content hit.
        // Rows are made only once it is known which are shown: a letter can match hundreds of pages.
        const groupsOut: { score: number; items: (() => Item)[] }[] = [];
        const made = (rows: Item[]) => rows.map((row) => () => row);
        const places = searchNames(query, allPlaces)
          .filter((h) => h.match > 0.4)
          .slice(0, 6)
          .map((h) => ({ pl: h.item, r: h }));
        groupsOut.push({
          // An exact place name ("Estimator", "Accounts") goes to the hub tab ahead of a page with the same title.
          score: (places[0]?.r.match ?? 0) >= 0.95 ? 1.7 : (places[0]?.r.match ?? 0) * 1.06,
          items: places.map(({ pl, r }) => () => {
            const Icon = identity(pl.appId).icon;
            return {
              id: `place:${pl.id}`,
              group: "Places",
              title: pl.title,
              ranges: r.ranges,
              subtitle: pl.app,
              icon: (
                <IconTile>
                  <Icon size={16} strokeWidth={1.75} />
                </IconTile>
              ),
              route: pl.route,
              run: ({ peek }: { peek: boolean }) => openRoute(pl.route, peek),
            } satisfies Item;
          }),
        });
        // The open page's own pages when the list is narrowed to it.
        const inHere = (p: PageMeta) => {
          for (let up = p.parentId, i = 0; up && i < 32; up = byId.get(up)?.parentId ?? null, i++) if (up === openPage?.id) return true;
          return false;
        };
        const pages = fuzzyPages(FULL_ASK, narrow === "here" ? inHere : undefined);
        const hits = sortHits(query, content.hits, new Set(pages.map((x) => x.p.id)));
        const titled = pageHits(hits.titles, "Pages");
        groupsOut.push({ score: Math.max((pages[0]?.s ?? 0) * 1.02, titled.length ? 0.6 : 0), items: [...pages.map(({ p, ranges }) => () => pageItem(p, "Pages", { ranges })), ...titled] });
        groupsOut.push({ score: 0.55, items: pageHits(hits.text, "In page content") });
        // Database rows and calendar events from the backend index (EE-25), ranked by how well the title matches.
        const rowHits = hits.items;
        const titleMatch = (h: SearchHit) => fuzzy(query, h.title || "")?.match ?? 0;
        groupsOut.push({ score: Math.max(0.5, ...rowHits.map(titleMatch)) * 0.98, items: rowHits.map((h) => () => rowItem(h, "Items", query)) });
        const eventHits = hits.events;
        groupsOut.push({ score: Math.max(0.5, ...eventHits.map(titleMatch)) * 0.97, items: eventHits.map((h) => () => eventItem(h, query)) });
        const askedToDelete = asksToDelete(query);
        const byName = splitHere(searchNames(query, actions).filter((h) => h.match > 0.3));
        // A verb whose title starts with what was typed ("check in" → Check in habits) beats a place that only partly
        // matches, and even an exactly named place (1.7). The open page's commands come before the others that fit alike.
        const words = (t: string) => t.toLowerCase().replace(/[-‐]/g, " ");
        const scoreOf = (hits: readonly Hit<Action>[], verb: number) =>
          !hits.length ? 0 : lower.length >= 3 && hits.some((h) => !h.item.danger && words(h.item.title).startsWith(words(lower))) ? verb : rankOf(hits[0]) * 0.95;
        groupsOut.push({ score: scoreOf(byName.here, byName.hereFirst ? 1.73 : 1.71), items: made(byName.here.slice(0, 8).map((h) => actionItem(h, HERE, askedToDelete))) });
        groupsOut.push({ score: scoreOf(byName.rest, 1.72), items: made(byName.rest.slice(0, 8).map((h) => actionItem(h, "Commands", askedToDelete))) });
        const settings = searchNames(query, settingNames)
          .filter((h) => h.match > 0.4)
          .slice(0, 5)
          .map((h) => ({ s: h.item, r: h }));
        groupsOut.push({
          score: (settings[0]?.r?.match ?? 0) * 0.9,
          items: settings.map(({ s, r }) => () => {
            const Icon = s.icon ?? Settings;
            const rt: AppRoute = { t: "settings", section: s.section };
            return {
              id: `set:${s.key}`,
              group: "Settings",
              title: s.title,
              ranges: r?.ranges,
              subtitle: s.path,
              icon: (
                <IconTile>
                  <Icon size={16} strokeWidth={1.75} />
                </IconTile>
              ),
              route: rt,
              run: ({ peek }: { peek: boolean }) => openRoute(rt, peek),
            } satisfies Item;
          }),
        });
        // Plain words can always be a task, said in so many words; words that start like one ("todo call mom") put it first.
        const taskWords = query.replace(/^(?:to-?do|to do)\b[\s:,-]*/i, "");
        const task = !capture && extras && taskWords ? extras.parseCapture(`t ${taskWords}`) : null;
        const addTask: Item | null =
          task && task.kind === "task"
            ? {
                id: "create:task",
                group: "Create",
                title: `Add task “${taskWords}”`,
                icon: (
                  <IconTile>
                    <ListTodo size={16} strokeWidth={1.75} />
                  </IconTile>
                ),
                run: () => finish(() => void extras?.runCapture(task)),
              }
            : null;
        const taskFirst = !!addTask && taskWords !== query;
        if (addTask && taskFirst) out.push({ ...addTask, group: "Add" });
        if (narrow !== "all") {
          // Narrowed: only what was asked for, in the same order.
          const kinds: Record<Exclude<Narrow, "all">, string[]> = { documents: ["Pages", "In page content"], items: ["Items"], events: ["Events"], here: ["Pages", "In page content", "Items"] };
          out.push(...capResults(groupsOut, true).items.map((row) => row()).filter((i) => kinds[narrow].includes(i.group)));
          break;
        }
        const found = capResults(groupsOut, showAll);
        out.push(...found.items.map((row) => row()));
        if (found.hidden)
          out.push({
            id: "results:all",
            group: "",
            title: showAllLabel(found.total, content.hits.length >= FIRST_ASK || pages.length >= FULL_ASK),
            icon: (
              <IconTile>
                <ChevronDown size={16} strokeWidth={1.75} />
              </IconTile>
            ),
            stay: true,
            run: () => {
              setNarrow("all");
              setAllFor(q);
              inputRef.current?.focus();
            },
          });
        // Nothing found: a new document is the likelier wish, and neither runs until it is chosen (`nothing` below).
        const taskLast = !!addTask && !taskFirst && !found.total;
        if (addTask && !taskFirst && !taskLast) out.push(addTask);
        out.push({
          id: "create:page",
          group: "Create",
          title: `New document “${query}”`,
          icon: (
            <IconTile>
              <FilePlus size={16} strokeWidth={1.75} />
            </IconTile>
          ),
          run: () =>
            finish(async () => {
              const meta = await useTree.getState().createPage({ parentId: null, title: query.slice(0, 200) });
              navigate({ t: "page", id: meta.id });
            }),
        });
        if (addTask && taskLast) out.push(addTask);
        break;
      }
      case "pages": {
        if (!query) {
          for (const p of lastPages(recents, livePages, here)) out.push(pageItem(p, "Recently opened"));
          break;
        }
        const pages = fuzzyPages(24);
        const hits = sortHits(query, content.hits, new Set(pages.map((x) => x.p.id)));
        for (const { p, ranges } of pages) out.push(pageItem(p, "Pages", { ranges }));
        out.push(...[...pageHits(hits.titles, "Pages"), ...pageHits(hits.text, "In page content").slice(0, 24)].map((row) => row()));
        break;
      }
      case "commands": {
        if (!query) {
          // At rest: the open page's own, then the general ones, then those of the apps. The rare ones (`searchOnly`) are
          // found by typing.
          const sections = new Map<string, Action[]>(SECTION_ORDER.map((name) => [name, []]));
          for (const x of actions) {
            if (x.kind === "command" && x.c.searchOnly) continue;
            const name = sectionOf(x);
            const list = sections.get(name);
            if (list) list.push(x);
            else sections.set(name, [x]);
          }
          for (const [name, list] of sections) {
            list.sort((x, y) => Number(!!x.danger) - Number(!!y.danger));
            for (const item of list) out.push(actionItem({ item, match: 1, ranges: [] }, name, false));
          }
          break;
        }
        const asked = asksToDelete(query);
        const found = splitHere(searchNames(query, actions));
        const here = found.here.map((h) => actionItem(h, HERE, asked));
        const rest = found.rest.map((h) => actionItem(h, "Commands", asked));
        out.push(...(found.hereFirst ? [...here, ...rest] : [...rest, ...here]));
        break;
      }
      case "tags": {
        const dbs = livePages.filter((p) => p.kind === "database");
        const scored = dbs
          .map((p) => ({ p, r: query ? fuzzy(query, p.title || "Untitled") : { match: 1, ranges: [] as [number, number][] } }))
          .filter((x) => !!x.r)
          .sort((a, b) => (b.r?.match ?? 0) - (a.r?.match ?? 0) || b.p.updatedAt - a.p.updatedAt)
          .slice(0, query ? 8 : 12);
        for (const { p, r } of scored) out.push(pageItem(p, "Databases", { ranges: r?.ranges ?? [] }));
        for (const h of sortHits(query, content.hits, new Set()).items) out.push(rowItem(h, "Items", query));
        break;
      }
      case "dates": {
        const base = new Date();
        const picks: { label: string; date: Date }[] = [];
        if (query) {
          // Day/month order as in capture ("3/12" is 3 December where the day comes first).
          const d = parseTypedDate(query, base);
          if (d) picks.push({ label: query, date: d });
        }
        if (!query || !picks.length) {
          const add = (n: number, label: string) => picks.push({ label, date: new Date(base.getTime() + n * DAY) });
          add(0, "Today");
          add(1, "Tomorrow");
          add(-1, "Yesterday");
          const nextMon = (8 - base.getDay()) % 7 || 7;
          add(nextMon, "Next Monday");
        }
        for (const { label, date } of picks) {
          const day = isoDay(date);
          const pretty = formatDate(date, "full");
          out.push({
            id: `date:note:${day}:${label}`,
            group: query ? "Date" : "Jump to a day",
            title: `Daily note · ${pretty}`,
            subtitle: label !== pretty ? label : undefined,
            icon: (
              <IconTile>
                <CalendarDays size={16} strokeWidth={1.75} />
              </IconTile>
            ),
            canPeek: day !== isoDay(),
            run: ({ peek }) =>
              finish(async () => {
                const meta = day === isoDay() ? null : await api.daily.noteOpen({ date: day });
                if (!meta) return void (await openTodayNote());
                useTree.getState().upsert([meta]);
                if (peek) useUi.getState().openPeek({ t: "page", id: meta.id });
                else navigate({ t: "page", id: meta.id });
              }),
          });
        }
        if (picks[0]) {
          out.push({
            id: "date:calendar",
            group: query ? "Date" : "Jump to a day",
            title: "Open the calendar",
            subtitle: formatDate(picks[0].date, "full"),
            icon: (
              <IconTile>
                <ArrowRight size={16} strokeWidth={1.75} />
              </IconTile>
            ),
            run: () =>
              finish(() => {
                focusCalendar({ day: isoDay(picks[0].date) });
                navigate({ t: "calendar" });
              }),
          });
        }
        break;
      }
      case "quote": {
        for (const row of quotes ?? []) {
          const r: AppRoute = { t: "markets", symbol: row.symbol };
          const ticker = row.symbol.split(":")[0];
          out.push({
            id: `q:${row.symbol}`,
            group: "Quotes",
            title: ticker,
            subtitle: `${row.name} · ${row.exchange}`,
            icon: (
              <IconTile>
                <LineChart size={16} strokeWidth={1.75} />
              </IconTile>
            ),
            route: r,
            render: (
              <span className="cmdk-quote">
                {row.spark && row.spark.length > 1 ? (
                  <span className="cmdk-spark">
                    <Sparkline data={row.spark} width={64} height={20} endDot={false} area={false} />
                  </span>
                ) : (
                  <span className="cmdk-spark" />
                )}
                <span className="cmdk-price tabular" data-sensitive="">
                  {row.quote ? formatCurrency(row.quote.price, row.quote.currency) : "—"}
                </span>
                {row.quote ? <span className={cn("cmdk-delta tabular", row.quote.changePct < 0 ? "text-loss-text" : "text-gain-text")}>{`${row.quote.changePct < 0 ? "−" : "+"}${Math.abs(row.quote.changePct * 100).toFixed(2)}%`}</span> : null}
              </span>
            ),
            run: ({ peek }) => openRoute(r, peek),
          });
        }
        break;
      }
      case "calc": {
        const res = calcState.result;
        const pair = !res && calcState.pending ? isCurrencyQuery(query) : null;
        if (pair) {
          // A rate can take a moment (or fail offline): say what's happening instead of an empty list (EE-24).
          out.push({
            id: "calc:pending",
            group: "Result",
            title: `${pair.from} → ${pair.to}`,
            subtitle: "Looking up the exchange rate…",
            icon: null,
            stay: true,
            render: (
              <span className="cmdk-calc">
                <span className="cmdk-calc-value tabular">{`${pair.from} → ${pair.to}`}</span>
                <span className="cmdk-calc-detail">Looking up the exchange rate…</span>
              </span>
            ),
            run: () => undefined,
          });
        }
        if (res) {
          out.push({
            id: "calc:result",
            group: "Result",
            title: res.display,
            subtitle: res.detail,
            icon: null,
            render: (
              <span className="cmdk-calc">
                <CalcValue display={res.display} />
                <span className="cmdk-calc-detail">{res.detail}</span>
              </span>
            ),
            run: () =>
              finish(async () => {
                if (!res.copy) return;
                await navigator.clipboard.writeText(res.copy);
                notify.success("Copied", { description: res.copy });
              }),
          });
        }
        break;
      }
      case "shortcuts": {
        const mine = new Set(scopesOfScreen(route));
        const scopeOf = new Map(SHORTCUT_SCOPES.map((x) => [x.id, x]));
        const rows = ALL_SHORTCUTS.filter((d) => d.id !== "region.prev").map((d) => ({ d, title: d.description, here: mine.has(d.scope), keywords: query ? [...keyWords(d), ...(d.words ?? []), scopeOf.get(d.scope)?.title ?? ""] : undefined }));
        // At rest the groups of the open screen come right after the keys that work everywhere.
        const order = (r: (typeof rows)[number]) => (r.d.scope === "app" ? 0 : r.here ? 1 : 2);
        const list = query ? searchNames(query, rows) : rows.sort((a, b) => order(a) - order(b)).map((item) => ({ item, match: 1, ranges: [] as [number, number][] }));
        for (const { item, ranges } of list) {
          const s = item.d;
          const runnable = s.scope === "app" && s.id !== "hub.tab";
          out.push({
            id: `sc:${s.id}`,
            group: query ? "Shortcuts" : (scopeOf.get(s.scope)?.title ?? ""),
            title: s.description,
            ranges,
            icon: (
              <IconTile>
                <Keyboard size={16} strokeWidth={1.75} />
              </IconTile>
            ),
            shortcut: keysOf(s)[0],
            hint: query && s.scope !== "app" ? scopeOf.get(s.scope)?.where : undefined,
            stay: !runnable,
            run: () => (runnable ? finish(() => void runCommand(s.command ?? s.id)) : undefined),
          });
        }
        break;
      }
    }
    return out;
    // `now` is captured per render on purpose; ranking only needs minute precision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, effectiveScope, nested, byId, recents, favorites, frequency, commands, actions, allPlaces, settingNames, actionItem, lifeapps, content.hits, quotes, calcState.result, encrypted, route, pageItem, rowItem, eventItem, commandItem, nestedEntry, openRoute, finish, capture, hasLifeOs, hasMoney, hasMoneyFigures, account, moneyTarget, taskTags, extras, showAll, narrow, openPage]);

  // A new query (or scope / nested level) always selects the first result, so ↵ runs the best match. Otherwise
  // (async content hits arriving, live updates) keep the current selection while it is still listed.
  // A search that found nothing says so and selects nothing: Enter on "zebra" must not quietly add a task called zebra.
  const nothing = effectiveScope === "all" && !nested && !!q.trim() && items.length > 0 && items.every((i) => i.group === "Create");
  const firstId = nothing ? "" : (items.find((i) => !i.danger && !i.disabled)?.id ?? "");
  const queryKey = `${effectiveScope}\u0000${nested?.title ?? ""}\u0000${q}`;
  const lastQueryKey = useRef(queryKey);
  /** The user moved the selection (arrows / pointer) since the query last changed. */
  const picked = useRef(false);
  useEffect(() => {
    if (lastQueryKey.current !== queryKey) picked.current = false;
    lastQueryKey.current = queryKey;
    setValue((cur) => (picked.current && items.some((i) => i.id === cur) ? cur : firstId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstId, items.length, queryKey]);

  const selected = items.find((i) => i.id === value);

  // Preload the highlighted route's chunk; live-preview nested options.
  useEffect(() => {
    if (warm) return;
    if (selected?.route) preloadRoute(selected.route);
    if (selected?.preview) selected.preview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Snapshot what nested previews might change so Esc / close restores it.
  useEffect(() => {
    if (!nested) return;
    const root = document.documentElement;
    const before = { theme: root.getAttribute("data-theme"), accent: root.getAttribute("data-accent"), density: root.getAttribute("data-density") };
    restoreRef.current = () => {
      if (before.theme) root.setAttribute("data-theme", before.theme);
      if (before.accent) root.setAttribute("data-accent", before.accent);
      if (before.density) root.setAttribute("data-density", before.density);
    };
    return () => {
      restoreRef.current?.();
      restoreRef.current = null;
    };
  }, [nested]);

  const popLevel = (): boolean => {
    if (stack.length) {
      setStack((s) => s.slice(0, -1));
      setInput("");
      return true;
    }
    if (scope !== "all" && scope !== initialScope) {
      setScope("all");
      return true;
    }
    if (scope !== "all" && initialScope !== "all" && !input) {
      setScope("all");
      return true;
    }
    return false;
  };

  escRef.current = () => (stack.length || (scope !== "all" && scope !== initialScope) ? popLevel() : false);

  const onInput = (v: string) => {
    if (!nested && scope === "all" && v.length >= 1 && PREFIX[v.charAt(0)]) {
      setScope(PREFIX[v.charAt(0)]);
      setInput(v.slice(1).trimStart());
      return;
    }
    setInput(v);
  };

  // The rows render from a deferred copy of the results: the palette's opening frame paints just the panel and the
  // input (the rows rise in on the next, interruptible render, inside the S7 grow), and fast typing never blocks
  // the input on rendering a list that is about to be replaced.
  const listItems = useDeferredValue(items);
  const listPending = listItems !== items;
  const groups = useMemo(() => {
    const g: { name: string; items: Item[] }[] = [];
    for (const it of listItems) {
      const last = g[g.length - 1];
      if (last && last.name === it.group) last.items.push(it);
      else g.push({ name: it.group, items: [it] });
    }
    return g;
  }, [listItems]);

  const chip = nested ? nested.title : SCOPE_LABEL[effectiveScope];
  const loading = (wantContent && content.loading) || (scope === "quote" && !!q.trim() && quotes === null) || (scope === "calc" && calcState.pending && !isCurrencyQuery(q));
  const enterLabel = effectiveScope === "calc" ? "Copy" : nested ? "Apply" : selected?.id === "capture:row" ? "Add" : selected?.stay ? "Open" : selected?.route ? "Open" : "Run";

  return (
    <Command
      label="Command palette"
      shouldFilter={false}
      loop
      value={value}
      onValueChange={(v) => {
        // cmdk selects a first row by itself; with nothing found, only the arrows or the pointer choose one.
        // So does a command that deletes something nobody asked to delete.
        if (picked.current || (!nothing && !items.find((i) => i.id === v)?.danger)) setValue(v);
      }}
      className="cmdk-root"
      onPointerMoveCapture={(e) => {
        if ((e.target as Element).closest(".cmdk-item")) picked.current = true;
      }}
      onKeyDown={(e) => {
        // "?" is typed text here (the shortcuts mode, or part of a search), not the app's "?" shortcut sheet.
        if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
        if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End" || e.key === "PageDown" || e.key === "PageUp" || (e.ctrlKey && (e.key === "j" || e.key === "k" || e.key === "n" || e.key === "p"))) picked.current = true;
        if (e.key === "Tab" && !e.shiftKey && capture?.kind === "money" && moneyTarget && moneyTarget.accounts.length > 1) {
          e.preventDefault();
          e.stopPropagation();
          const i = moneyTarget.accounts.findIndex((a) => a.id === account?.id);
          setAccount(moneyTarget.accounts[(i + 1) % moneyTarget.accounts.length]);
          return;
        }
        if (e.key === "Enter" && e.shiftKey && (selected?.route || selected?.canPeek)) {
          e.preventDefault();
          void selected.run({ peek: true });
          return;
        }
        if (e.key === "Backspace" && !input && (stack.length || scope !== "all")) {
          e.preventDefault();
          if (!popLevel()) setScope("all");
        }
      }}
    >
      <div className="cmdk-input-row">
        {nested || scope !== initialScope ? (
          <button type="button" className="cmdk-back" aria-label="Back" onClick={() => (popLevel() || setScope("all"), inputRef.current?.focus())}>
            <ChevronLeft size={18} aria-hidden />
          </button>
        ) : (
          <Search size={18} className="cmdk-search-icon" aria-hidden />
        )}
        {chip ? <span className="cmdk-chip">{chip}</span> : null}
        <Command.Input
          ref={inputRef}
          value={input}
          onValueChange={onInput}
          placeholder={nested ? nested.placeholder : PLACEHOLDER[scope]}
          className="cmdk-input"
          autoComplete="off"
          spellCheck={false}
        />
        {loading ? <Spinner size={14} className="cmdk-spinner" label="Searching" /> : null}
        {!content.ready && wantContent ? <span className="cmdk-indexing">Indexing…</span> : null}
      </div>
      {showAll ? (
        <div
          className="cmdk-narrow"
          role="group"
          aria-label="Show only"
          onKeyDown={(e) => {
            // The list behind takes Enter and the arrows for its own rows.
            if (e.key === "Tab" || e.key === "Escape") return;
            e.stopPropagation();
            if (e.key === "ArrowDown") inputRef.current?.focus();
          }}
        >
          {([["all", "All"], ["documents", "Documents"], ["items", "Items"], ["events", "Events"], ...(openPage ? [["here", openPage.flags.project ? "In this project" : "In this page"]] : [])] as [Narrow, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={narrow === id} onClick={() => setNarrow(id)}>
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <Command.List ref={listRef} className="cmdk-list">
        {!items.length && !loading && !listPending ? <EmptyResults scope={effectiveScope} query={q} quoteError={quoteError} /> : null}
        {nothing && !loading && !listPending ? (
          <p className="cmdk-none" role="status">
            Nothing called “{q.trim()}”.
          </p>
        ) : null}
        {groups.map((g) => (
          <Command.Group key={g.name || "all"} heading={g.name || undefined}>
            {g.items.map((it) => (
              <Command.Item
                key={it.id}
                value={it.id}
                disabled={!!it.disabled}
                onSelect={() => void it.run({ peek: false })}
                className={cn("cmdk-item", (it.snippet || it.missing?.length || (it.render && it.subtitle)) && "has-sub", it.render && effectiveScope === "calc" && "is-calc")}
              >
                {it.icon}
                {effectiveScope === "calc" && it.render ? (
                  it.render
                ) : (
                  <span className="cmdk-text">
                    <span className="cmdk-title">
                      <Highlight text={it.title} ranges={it.ranges} />
                    </span>
                    {/* One line per result; a second one only for the words that matched inside a page (or a quote's name). */}
                    {it.snippet || it.missing?.length ? (
                      <span className="cmdk-sub">
                        {it.missing?.length ? `Without “${it.missing.join(" ")}”${it.snippet ? " · " : ""}` : null}
                        {it.snippet ? <Highlight text={it.snippet.text} ranges={it.snippet.ranges} /> : null}
                      </span>
                    ) : it.render && it.subtitle ? (
                      <span className="cmdk-sub">{it.subtitle}</span>
                    ) : null}
                  </span>
                )}
                {effectiveScope !== "calc" && it.render ? it.render : null}
                <span className="cmdk-trail">
                  {it.checked ? <Check size={14} className="cmdk-check" aria-label="Current" /> : null}
                  {it.hint === "→" ? <ArrowRight size={14} className="cmdk-arrow" aria-hidden /> : it.hint && it.id.startsWith("mode:") ? <kbd className="cmdk-prefix-key">{it.hint}</kbd> : whereOf(it) ? <span className="cmdk-hint">{whereOf(it)}</span> : null}
                  {it.shortcut ? <Kbd keys={it.shortcut} size="xs" /> : null}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        ))}
        {showAll && content.hits.length >= FULL_ASK ? <p className="cmdk-none">These are the {FULL_ASK} best. Add a word to find the others.</p> : null}
      </Command.List>
      <div className="cmdk-footer">
        <span aria-hidden>
          <Kbd size="xs">↵</Kbd> {enterLabel}
        </span>
        {selected?.route || selected?.canPeek ? (
          <span aria-hidden>
            <Kbd keys="shift+enter" size="xs" /> Open at the side
          </span>
        ) : null}
        <span className="cmdk-footer-end">
          {scope === "all" && !nested ? (
            <button
              type="button"
              className="cmdk-tips"
              onClick={() => {
                setScope("shortcuts");
                setInput("");
                inputRef.current?.focus();
              }}
            >
              Shortcuts
            </button>
          ) : (
            <span aria-hidden>
              <Kbd keys="escape" size="xs" /> {nested || scope !== initialScope ? "Back" : "Close"}
            </span>
          )}
        </span>
      </div>
    </Command>
  );
}

function EmptyResults({ scope, query, quoteError }: { scope: Scope; query: string; quoteError?: QuoteError }) {
  const q = query.trim();
  let icon = <FileSearch size={24} strokeWidth={1.25} absoluteStrokeWidth aria-hidden />;
  let title = q ? `No results for “${q}”` : "Nothing here yet";
  let body = "Try fewer words, or another spelling.";
  if (scope === "calc") {
    icon = <Calculator size={24} strokeWidth={1.25} absoluteStrokeWidth aria-hidden />;
    title = q ? "That doesn’t compute" : "Type a calculation";
    body = "Arithmetic, percentages, units (5 km in mi) and currency (120 usd in eur).";
  } else if (scope === "quote") {
    icon = <LineChart size={24} strokeWidth={1.25} absoluteStrokeWidth aria-hidden />;
    title = q ? `No symbol matches “${q}”` : "Look up a quote";
    body = "Type a ticker or company name.";
    // EE-24: an offline lookup says so instead of "No symbol matches".
    if (q && quoteError === "offline") {
      title = "Quotes aren’t available offline";
      body = "Connect to the internet (or turn off Offline mode in Settings) to look up prices.";
    } else if (q && quoteError === "failed") {
      title = "Couldn’t look up quotes";
      body = "The market data provider didn’t answer. Try again in a moment, or check Settings → Connections.";
    } else if (q && quoteError === "nokey") {
      title = `No results for “${q}”`;
      body = "Looking up stocks needs a free Finnhub or Tiingo key (Settings → Connections). Crypto works without one.";
    }
  } else if (scope === "tags") {
    icon = <Database size={24} strokeWidth={1.25} absoluteStrokeWidth aria-hidden />;
    body = "Databases and their rows appear here.";
  } else if (scope === "dates") {
    icon = <CalendarDays size={24} strokeWidth={1.25} absoluteStrokeWidth aria-hidden />;
    title = "Couldn’t read that date";
    body = "Try “friday”, “in 3 days” or “2026-12-24”.";
  } else if (scope === "commands") {
    icon = <Hash size={24} strokeWidth={1.25} absoluteStrokeWidth aria-hidden />;
    body = "Commands depend on where you are. Open a page for page actions.";
  } else if (scope === "pages") {
    icon = <TextSearch size={24} strokeWidth={1.25} absoluteStrokeWidth aria-hidden />;
  }
  return (
    <div className="cmdk-empty" role="status">
      <span className="cmdk-empty-icon">{icon}</span>
      <p className="cmdk-empty-title">{title}</p>
      <p className="cmdk-empty-body">{body}</p>
    </div>
  );
}


/** The calculator's big figure rolls its digits as the expression changes (S7); non-numeric results just swap. */
function CalcValue({ display }: { display: string }) {
  const m = /^(-?)([\d,]*\.?\d+)(.*)$/.exec(display);
  if (!m) return <span className="cmdk-calc-value tabular">{display}</span>;
  const [, sign, num, rest] = m;
  const frac = num.includes(".") ? num.split(".")[1].length : 0;
  const grouped = num.includes(",");
  const value = Number(`${sign}${num.replace(/,/g, "")}`);
  if (!Number.isFinite(value)) return <span className="cmdk-calc-value tabular">{display}</span>;
  const format = (n: number) =>
    `${n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: frac, maximumFractionDigits: frac, useGrouping: grouped })}${rest}`;
  return <span className="cmdk-calc-value tabular">{format(value)}</span>;
}
