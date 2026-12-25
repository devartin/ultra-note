/**
 * Sidebar (LOOK.md §5 and §6). Top to bottom: a strip that drags the window (the Mac's traffic lights stand in it), Search
 * and New side by side, Home and Calendar, then Apps (what the product does, so always in view), Favorites (only when there
 * are any), Projects, Documents and Spreadsheets (at most five rows each at rest, then "8 more"), and the footer: the
 * workspace (its name and where it lives, with its menu), Trash and Settings.
 * An app's row says something only when the app needs you (needs.ts); the current row is raised, its glyph filled in.
 *
 * `SidebarFrame` handles docking, hide/show (a 200ms transform), the left-edge hover peek and resizing (200–420,
 * double-click resets). Its resting position is CSS keyed by `data-state`, never the end of an animation: a hide or
 * show that happens while the window is hidden (WebKitGTK runs no frames then) still lands in place (shellMotion.ts).
 */
import { ArrowDown, ArrowUp, ArrowUpDown, Calendar, Check, Eye, EyeOff, House, Lock, LockOpen, PanelLeft, PanelLeftOpen, Plus, Search, Settings, ShieldCheck, SquarePen, Star, Trash2, TrendingUp, WifiOff } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode, type RefObject } from "react";
import { useShallow } from "zustand/react/shallow";
import { areaOfApp, type Area } from "@/app/area";
import { createPageAndOpen, createProjectAndOpen, createSheetAndOpen, openPaletteHeld, runCommand } from "@/app/commands";
import { navigate, routePageId, routesEqual, useRoute, type AppRoute } from "@/app/router";
import { preloadRoute } from "@/app/routes";
import type { Id, PageMeta } from "@/backend/types";
import { cn } from "@/lib/cn";
import { isMac, shortcutLabel } from "@/lib/platform";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { appIndexOf, rootSectionOf, selectInsideRows, selectSectionRows, useTree, type AppIndex, type SidebarSection } from "@/stores/tree";
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useUi } from "@/stores/ui";
import { usePrivacy } from "@/stores/privacy";
import { useVault } from "@/stores/vault";
import { useWorkspace } from "@/stores/workspace";
import { useNav } from "@/stores/nav";
import { ROUTE_READY_EVENT } from "@/app/routeReady";
import { cancelIdle, requestIdle } from "@/lib/idle";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/ui/ContextMenu";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { Resizable } from "@/ui/Resizable";
import { Tooltip } from "@/ui/Tooltip";
import { PageIcon } from "../PageIcon";
import { PageContextItems, PageMenuItems, pageActions } from "../PageMenu";
import { LockIndicator } from "../LockIndicator";
import { ScrollThumb } from "../ScrollThumb";
import { useNeeds } from "../needs";
import { SIDEBAR_MS, useShellMotion } from "../shellMotion";
import { useTrafficLights } from "../trafficLights";
import { openWorkspaceDialog, switchWorkspace } from "../workspaces";
import { setPaletteOrigin } from "@/features/search/origin";
import { FilledGlyph } from "./FilledGlyph";
import { useSetup } from "@/features/vault/Onboarding/setup";
import { hubActions } from "./hubActions";
import { lifeAppIdentity } from "./lifeAppIdentity";
import { NewMenu } from "./NewMenu";
import { AddInside, LazyMenu, PageTree, RenameInput, RowChevron, RowValue, addPageInside, isTrashKey, openRowMenu, withinRow } from "./PageTree";
import { setSidebarPref, useSidebarPref } from "./prefs";
import { setSectionOrder, useSectionOrder, useUsedAt } from "./recentOrder";
import { Section, SectionEmpty, SectionMore } from "./Section";
import { listedTwice, sectionView, type SectionOrder } from "./sectionView";
import { useTreeDrag } from "./useTreeDrag";
import type { SortableBits } from "./FavoritesDnd";

// Favourites reordering (@dnd-kit) is not part of Home's first render (3c perf P1-8). The rows render the same without
// drag handles until FavoritesDnd arrives: once Home is ready and the main thread is idle, or when a pointer enters
// Favorites (before a drag can start: the sensor needs 4 px of movement).
type FavDnd = typeof import("./FavoritesDnd");
let favDnd: FavDnd | null = null;
let favDndLoading: Promise<FavDnd> | null = null;
const favDndListeners = new Set<() => void>();
function loadFavDnd(): Promise<FavDnd> {
  favDndLoading ??= import("./FavoritesDnd").then((m) => {
    favDnd = m;
    for (const f of favDndListeners) f();
    return m;
  });
  return favDndLoading;
}
const subscribeFavDnd = (f: () => void) => {
  favDndListeners.add(f);
  return () => void favDndListeners.delete(f);
};
function useFavDnd(): FavDnd | null {
  const mod = useSyncExternalStore(subscribeFavDnd, () => favDnd);
  useEffect(() => {
    if (favDnd) return;
    let idle = 0;
    const start = () => {
      window.removeEventListener(ROUTE_READY_EVENT, start);
      window.clearTimeout(cap);
      idle = requestIdle(() => void loadFavDnd(), { timeout: 2000 });
    };
    window.addEventListener(ROUTE_READY_EVENT, start);
    const cap = window.setTimeout(start, 4000);
    return () => {
      window.removeEventListener(ROUTE_READY_EVENT, start);
      window.clearTimeout(cap);
      if (idle) cancelIdle(idle);
    };
  }, []);
  return mod;
}

/** The id the toggles point their `aria-controls` at. */
export const SIDEBAR_ID = "emp-sidebar";

/** Hover dwell on the left edge before the sidebar peeks in (long enough that a pass-by doesn't open it). */
const PEEK_DWELL_MS = 160;

// ───────────────────────────────────────────────────────────────────────────── frame

export interface SidebarFrameProps {
  /** Compact window (< 900px): the sidebar is always an overlay. */
  compact: boolean;
}

export function SidebarFrame({ compact }: SidebarFrameProps) {
  const collapsedPref = useUi((s) => s.sidebarCollapsed);
  const width = useUi((s) => s.sidebarWidth);
  const peeking = useUi((s) => s.sidebarPeeking);
  const setPeeking = useUi((s) => s.setSidebarPeeking);
  const motion = useShellMotion();
  const collapsed = collapsedPref || compact;
  const [liveWidth, setLiveWidth] = useState(width);
  const enterTimer = useRef<number | undefined>(undefined);
  const asideRef = useRef<HTMLElement>(null);
  const leaveTimer = useRef<number | undefined>(undefined);

  useEffect(() => setLiveWidth(width), [width]);
  // The live (dragging) width goes on the main column only — `--sb-live-w` is registered as non-inherited
  // (shell.css @property), so a resize restyles one element instead of the whole document.
  useLayoutEffect(() => {
    const main = asideRef.current?.parentElement?.querySelector<HTMLElement>(":scope > .emp-main");
    main?.style.setProperty("--sb-live-w", `${liveWidth}px`);
  }, [liveWidth]);
  useEffect(() => {
    if (!collapsed) setPeeking(false);
  }, [collapsed, setPeeking]);
  useEffect(
    () => () => {
      window.clearTimeout(enterTimer.current);
      window.clearTimeout(leaveTimer.current);
    },
    [],
  );

  const scheduleLeave = () => {
    window.clearTimeout(enterTimer.current);
    window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => setPeeking(false), 300);
  };
  const cancelLeave = () => window.clearTimeout(leaveTimer.current);

  const floating = collapsed && peeking;
  const visible = !collapsed || peeking;
  const state = !collapsed ? "open" : peeking ? "peek" : "closed";
  // A peek slides out as the floating card it was, not as the docked sheet.
  const [leaving, setLeaving] = useState(false);
  const wasFloating = useRef(false);
  // A layout effect, so the card style never drops for a painted frame between the peek ending and the slide out.
  useLayoutEffect(() => {
    if (wasFloating.current && !floating && collapsed && motion) {
      setLeaving(true);
      const t = window.setTimeout(() => setLeaving(false), SIDEBAR_MS + 40);
      wasFloating.current = false;
      return () => window.clearTimeout(t);
    }
    wasFloating.current = floating;
    setLeaving(false);
  }, [floating, collapsed, motion]);

  // A peeking sidebar closes on outside press, Escape, or navigation.
  useEffect(() => {
    if (!floating) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (asideRef.current?.contains(t) || (t instanceof Element && t.closest("[data-sidebar-toggle], [role=menu], [role=dialog], [data-radix-popper-content-wrapper]"))) return;
      setPeeking(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setPeeking(false);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    const off = useNav.subscribe((s, prev) => s.route !== prev.route && setPeeking(false));
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
      off();
    };
  }, [floating, setPeeking]);

  return (
    <>
      {collapsed ? (
        <div
          className="emp-peek-zone"
          aria-hidden
          onPointerEnter={() => {
            cancelLeave();
            window.clearTimeout(enterTimer.current);
            enterTimer.current = window.setTimeout(() => setPeeking(true), PEEK_DWELL_MS);
          }}
          onPointerLeave={() => {
            window.clearTimeout(enterTimer.current);
            // Leaving the edge without going into the peeking sidebar closes it again.
            if (useUi.getState().sidebarPeeking) scheduleLeave();
          }}
        />
      ) : null}
      <aside
        ref={asideRef}
        id={SIDEBAR_ID}
        className="emp-sidebar"
        data-state={state}
        data-floating={floating || leaving ? "" : undefined}
        data-motion={motion ? "" : undefined}
        data-region="sidebar"
        aria-label="Sidebar"
        aria-hidden={!visible || undefined}
        inert={!visible || undefined}
        style={{ width: liveWidth }}
        onPointerEnter={floating ? cancelLeave : undefined}
        onPointerLeave={floating ? scheduleLeave : undefined}
      >
        <Resizable
          className="h-full"
          width={liveWidth}
          min={SIDEBAR_MIN}
          max={SIDEBAR_MAX}
          defaultWidth={SIDEBAR_DEFAULT}
          onWidthChange={setLiveWidth}
          onResizeEnd={(w) => useUi.getState().setSidebarWidth(w)}
          aria-label="Resize sidebar"
        >
          <div className="emp-sidebar-inner">
            <SidebarContent floating={floating} compact={compact} />
          </div>
        </Resizable>
      </aside>
    </>
  );
}

// ───────────────────────────────────────────────────────────────────────────── content

const SECTION_NAME: Record<SidebarSection, string> = { projects: "Projects", documents: "Documents", sheets: "Spreadsheets", apps: "Apps" };

/**
 * Markets, unless first run said this workspace is for other things: someone who picked Tasks and Habits finds no stock
 * prices in the sidebar (they stay on the Apps page and in search). Opening Markets or adding Investments lists it for good;
 * without a word from first run it is listed.
 */
function MarketsRow() {
  const pref = useSidebarPref(MARKETS_KEY);
  const here = useRoute().t === "markets";
  const invests = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "portfolio" && !a.detached));
  const elsewhere = useSetup((s) => s.active && s.rows.length > 0 && !s.rows.some((r) => r.appId === "portfolio"));
  const next = pref === "0" ? (here || invests ? "1" : null) : pref === null && elsewhere && !invests && !here ? "0" : null;
  useEffect(() => {
    if (next) setSidebarPref(MARKETS_KEY, next);
  }, [next]);
  if ((next ?? pref) === "0") return null;
  return <NavRow icon={TrendingUp} label="Markets" area="money" route={{ t: "markets" }} match={(r) => r.t === "markets"} />;
}
const MARKETS_KEY = "emp.sb.markets";

/** A page was dragged to a place of its own: from now on the section keeps that order (and says so, once). */
function keepOwnOrder(section: SidebarSection, was: SectionOrder) {
  setSectionOrder(section, "own");
  if (was === "recent")
    notify.info(`${SECTION_NAME[section]} now keep your order`, { id: "sb-order", action: { label: "Most recent first", onClick: () => setSectionOrder(section, "recent") } });
}

// Memoised: the frame re-renders on every resize pointermove; the content must not.
const SidebarContent = memo(function SidebarContent({ floating, compact }: { floating: boolean; compact: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const getScroll = useCallback(() => scrollRef.current, []);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  const appsRef = useRef(apps);
  appsRef.current = apps;
  const getApps = useCallback(() => appsRef.current, []);
  // Which order each section shows, for the drop that turns "most recent first" into the person's own order.
  const orders = useRef<Partial<Record<SidebarSection, SectionOrder>>>({});
  const drag = useTreeDrag(getScroll, getApps, (section) => section !== "apps" && keepOwnOrder(section, orders.current[section] ?? "own"));
  const trafficLights = useTrafficLights() && !floating;
  const dropEnd = (section: SidebarSection) => drag.drag?.target?.zone === "end" && drag.drag.target.section === section;
  const hasFavorites = useFavoriteCount() > 0;
  const tree = { apps, scrollEl: getScroll, drag, orders };

  return (
    <div className="emp-sb-frame">
      <div className="emp-sb-head-strip drag-region" data-tauri-drag-region="deep">
        {trafficLights ? null : <span className="emp-sb-wordmark">Ultranote</span>}
        <span data-sidebar-toggle="" className="no-drag flex">
          <SidebarToggle floating={floating} compact={compact} />
        </span>
      </div>
      <div className="emp-sb-top">
        <FindRow />
        <PrimaryRows />
        {/* While a row is dragged and there are no favourites yet, Favorites is a drop target laid over the rows above
            the sections, so nothing below moves under the pointer. */}
        {drag.drag && !hasFavorites ? <FavoritesDropZone active={!!drag.drag.favorites} /> : null}
      </div>
      <SidebarScroll scrollRef={scrollRef}>
        <TreeSection {...tree} section="apps" title="Apps" addLabel="Add an app" onAdd={() => navigate({ t: "lifeapps" })} empty="Add an app" emptyHint="Apps are ready-made tools: tasks, habits, money, investments and taxes" dropEnd={dropEnd("apps")}>
          <MarketsRow />
        </TreeSection>
        <FavoritesSection {...tree} dropActive={!!drag.drag?.favorites} />
        <TreeSection
          {...tree}
          section="projects"
          title="Projects"
          addLabel="New project"
          onAdd={() => void createProjectAndOpen(null)}
          empty="Add a project"
          emptyHint="A project keeps the documents, spreadsheets and apps for one goal together"
          dropEnd={dropEnd("projects")}
        />
        <TreeSection
          {...tree}
          section="documents"
          title="Documents"
          addLabel="New document"
          addShortcut="mod+n"
          onAdd={() => void createPageAndOpen(null)}
          empty="Add a document"
          emptyHint="Documents hold notes, plans and databases"
          dropEnd={dropEnd("documents")}
        />
        <TreeSection
          {...tree}
          section="sheets"
          title="Spreadsheets"
          addLabel="New spreadsheet"
          onAdd={() => void createSheetAndOpen(null)}
          empty="Add a spreadsheet"
          emptyHint="Spreadsheets are for budgets, numbers and lists"
          dropEnd={dropEnd("sheets")}
        />
      </SidebarScroll>
      <SidebarFooter />
      {drag.drag ? <DragGhost x={drag.drag.x} y={drag.drag.y} meta={drag.drag.meta} apps={apps} /> : null}
    </div>
  );
});

/**
 * The sections' scroll area. The scrollbar takes no width: it is a thin thumb in the rows' gutter while the pointer is in
 * the sidebar (ScrollThumb). A hairline at the top and at the bottom say there is more.
 */
function SidebarScroll({ scrollRef, children }: { scrollRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const edges = useCallback((top: number, over: number) => {
    wrap.current?.toggleAttribute("data-scrolled", top > 2);
    wrap.current?.toggleAttribute("data-more", over - top > 2);
  }, []);
  return (
    <div ref={wrap} className="emp-sb-scrollwrap">
      <div ref={scrollRef} className="emp-sidebar-scroll">
        <div className="emp-sb-body">{children}</div>
      </div>
      <ScrollThumb scrollRef={scrollRef} className="emp-sb-thumb" onSync={edges} />
    </div>
  );
}

function DragGhost({ x, y, meta, apps }: { x: number; y: number; meta: PageMeta; apps: AppIndex }) {
  const hub = apps.hubs.get(meta.id);
  const app = hub ? lifeAppIdentity(hub.appId) : null;
  const Glyph = app?.icon;
  return (
    <div className="emp-drag-ghost" style={{ left: x + 14, top: y + 12 }} aria-hidden>
      {Glyph ? <Glyph size={16} aria-hidden /> : <PageIcon page={meta} size={16} />}
      <span className="truncate">{app ? app.name : meta.title || "Untitled"}</span>
    </div>
  );
}

/** The open page as the tree knows it: the page itself, or the hub page of the app that is open. */
function useCurrentPageId(apps: AppIndex): Id | null {
  const route = useRoute();
  if (route.t !== "app") return routePageId(route);
  for (const [id, hub] of apps.hubs) if (hub.instanceId === route.instanceId) return id;
  return null;
}

/** The favourites that exist (not in Trash), as a set; the same one until they change. */
function useFavoriteSet(): ReadonlySet<Id> {
  const ids = useWorkspace(useShallow((s) => s.workspace?.favorites ?? []));
  return useMemo(() => new Set(ids), [ids]);
}

/** What each app needs from you; nothing while numbers are hidden. */
function useNeedValues(): Readonly<Record<string, string>> | undefined {
  const values = useNeeds((s) => s.apps);
  return usePrivacy((s) => s.hidden) ? undefined : values;
}

interface SharedTreeProps {
  apps: AppIndex;
  scrollEl: () => HTMLElement | null;
  drag: ReturnType<typeof useTreeDrag>;
  orders: RefObject<Partial<Record<SidebarSection, SectionOrder>>>;
}

interface TreeSectionProps extends SharedTreeProps {
  section: SidebarSection;
  title: string;
  addLabel: string;
  addShortcut?: string;
  onAdd: () => void;
  /** The one quiet line shown when the section has nothing at the top level: how to add one and what goes there (a
   *  click adds one). */
  empty: string;
  /** What goes in the section, as the empty line's tooltip. */
  emptyHint: string;
  dropEnd: boolean;
  /** Fixed rows after the tree (Markets under Apps). */
  children?: ReactNode;
}

function TreeSection({ section, title, addLabel, addShortcut, onAdd, empty, emptyHint, apps, scrollEl, drag, orders, dropEnd, children }: TreeSectionProps) {
  const listed = useTree((s) => selectSectionRows(s, section, apps));
  // While first run builds its apps, a page of an app that is not in yet is not a document: it is about to be that app's row.
  const building = useSetup((s) => s.active && s.running);
  const all = useMemo(() => {
    if (!building || section === "apps") return listed;
    const known = new Set(useWorkspace.getState().lifeapps.map((i) => i.id));
    return listed.filter((r) => !r.meta.appInstanceId || known.has(r.meta.appInstanceId));
  }, [listed, building, section]);
  const currentId = useCurrentPageId(apps);
  const favorites = useFavoriteSet();
  const favoritesOpen = useSidebarPref("emp.sb.favorites") !== "0";
  const usedAt = useUsedAt();
  const order = useSectionOrder(section, all);
  const allKey = `emp.sb.all.${section}`;
  const showAll = useSidebarPref(allKey) === "1";
  const values = useNeedValues();
  // Every app is always listed, in its own order; the page sections show their first few.
  const isApps = section === "apps";
  const view = useMemo(
    () => sectionView(all, { order: isApps ? "own" : order, usedAt, favorites: favoritesOpen ? favorites : null, all: showAll || isApps, keep: currentId }),
    [all, isApps, order, usedAt, favorites, favoritesOpen, showAll, currentId],
  );
  useEffect(() => {
    if (orders.current) orders.current[section] = order;
  }, [orders, section, order]);
  const elsewhere = favoritesOpen && !!currentId && favorites.has(currentId);
  const menu =
    !isApps && all.length > 1 ? (
      <MenuRadioGroup value={order} onValueChange={(v) => setSectionOrder(section, v as SectionOrder)}>
        <MenuLabel>Order</MenuLabel>
        <MenuRadioItem value="recent">Most recent first</MenuRadioItem>
        <MenuRadioItem value="own">My order</MenuRadioItem>
      </MenuRadioGroup>
    ) : null;
  return (
    <Section id={section} title={title} onAdd={onAdd} addLabel={addLabel} addShortcut={addShortcut} menu={menu}>
      <PageTree section={section} label={title} rows={view.rows} currentId={elsewhere ? null : currentId} values={values} scrollEl={scrollEl} drag={drag} />
      {view.foldable && !isApps ? <SectionMore more={view.more} title={title} onToggle={() => setSidebarPref(allKey, view.more ? "1" : "0")} /> : null}
      {all.length ? null : <SectionEmpty label={empty} hint={emptyHint} onClick={onAdd} section={section} drop={dropEnd} />}
      {children}
    </Section>
  );
}

// ───────────────────────────────────────────────────────────────────────────── rows

interface NavRowProps {
  icon: ComponentType<{ className?: string; size?: number; "aria-hidden"?: boolean }>;
  label: string;
  route: AppRoute;
  /** The place it opens (the ink of its block while it is the current row). */
  area?: Area;
  match?: (r: AppRoute) => boolean;
}

function NavRow({ icon: Icon, label, route, area, match }: NavRowProps) {
  const current = useRoute();
  const active = match ? match(current) : routesEqual(route, current);
  return (
    <button
      type="button"
      className="emp-sb-row"
      data-area={area ?? "none"}
      aria-current={active ? "page" : undefined}
      onClick={(e) => (e.shiftKey ? useUi.getState().openPeek(route) : navigate(route))}
      onKeyDown={(e) => e.key === "F10" && e.shiftKey && (e.preventDefault(), openRowMenu(e.currentTarget))} onPointerEnter={() => preloadRoute(route)}>
      <span className="ico">{active ? <FilledGlyph icon={Icon} /> : <Icon aria-hidden />}</span>
      <span className="label">{label}</span>
    </button>
  );
}

// Search, Home and Calendar can be hidden, and Home and Calendar reordered (PROGRAMME-v3 K4). The layout is a
// per-device preference, kept beside the sections' collapse state.
type PrimaryId = "search" | "home" | "calendar";
const PRIMARY_IDS: PrimaryId[] = ["search", "home", "calendar"];
const PRIMARY_LABEL: Record<PrimaryId, string> = { search: "Search", home: "Home", calendar: "Calendar" };
const PRIMARY_KEY = "emp.sb.primary";

interface PrimaryLayout {
  order: PrimaryId[];
  hidden: PrimaryId[];
}

function readPrimary(): PrimaryLayout {
  try {
    const raw = JSON.parse(localStorage.getItem(PRIMARY_KEY) ?? "null") as Partial<PrimaryLayout> | null;
    const known = (xs: unknown): PrimaryId[] => (Array.isArray(xs) ? xs.filter((x): x is PrimaryId => PRIMARY_IDS.includes(x as PrimaryId)) : []);
    const order = known(raw?.order);
    return { order: [...new Set([...order, ...PRIMARY_IDS])], hidden: known(raw?.hidden) };
  } catch {
    return { order: PRIMARY_IDS, hidden: [] };
  }
}

let primaryState: PrimaryLayout | null = null;
const primaryListeners = new Set<() => void>();

function setPrimary(next: PrimaryLayout) {
  primaryState = next;
  try {
    localStorage.setItem(PRIMARY_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: the change lasts for this session */
  }
  primaryListeners.forEach((l) => l());
}

function usePrimaryLayout(): PrimaryLayout {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    primaryListeners.add(l);
    return () => void primaryListeners.delete(l);
  }, []);
  return currentPrimary();
}

function movePrimary(id: PrimaryId, dir: -1 | 1) {
  const cur = currentPrimary();
  const visible = cur.order.filter((x) => x !== "search" && !cur.hidden.includes(x));
  const i = visible.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= visible.length) return;
  const swap = visible[j];
  const order = [...cur.order];
  const a = order.indexOf(id);
  const b = order.indexOf(swap);
  [order[a], order[b]] = [order[b], order[a]];
  setPrimary({ ...cur, order });
}

function currentPrimary(): PrimaryLayout {
  primaryState ??= readPrimary();
  return primaryState;
}

/** "Search", "Search and Home", "Search, Home and Calendar". */
function listNames(ids: PrimaryId[]): string {
  const n = ids.map((id) => PRIMARY_LABEL[id]);
  return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}` : n.join("");
}

const hidePrimary = (id: PrimaryId) => {
  const cur = currentPrimary();
  setPrimary({ ...cur, hidden: [...cur.hidden, id] });
};

/** Search, as the field it opens, and the New key beside it. */
function FindRow() {
  const layout = usePrimaryLayout();
  return (
    <div className="emp-sb-find">
      {layout.hidden.includes("search") ? null : (
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <button
              type="button"
              className="emp-sb-search"
              onClick={(e) => {
                setPaletteOrigin(e.currentTarget);
                openPaletteHeld("all");
              }}
            >
              <Search aria-hidden />
              <span className="label">Search</span>
              <span className="keys" aria-hidden>
                {shortcutLabel("mod+k")}
              </span>
            </button>
          </ContextMenuTrigger>
          <ContextMenuContent width={200}>
            <ContextMenuItem icon={EyeOff} onSelect={() => hidePrimary("search")}>
              Hide search
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      )}
      <NewMenu />
    </div>
  );
}

function PrimaryRows() {
  const layout = usePrimaryLayout();
  const visible = layout.order.filter((id) => id !== "search" && !layout.hidden.includes(id));
  const [ctx, setCtx] = useState<PrimaryId | null>(null);
  const at = ctx ? visible.indexOf(ctx) : -1;
  if (!visible.length) return null;
  return (
    <ContextMenu onOpenChange={(o) => !o && setCtx(null)}>
      <ContextMenuTrigger asChild>
        <nav
          className="emp-sb-primary"
          aria-label="Main"
          onContextMenu={(e) => {
            const i = [...e.currentTarget.children].findIndex((el) => el.contains(e.target as Node));
            if (i < 0) e.preventDefault();
            else setCtx(visible[i]);
          }}
        >
          {visible.map((id) =>
            id === "home" ? <NavRow key={id} icon={House} label="Home" route={{ t: "home" }} /> : <NavRow key={id} icon={Calendar} label="Calendar" area="doing" route={{ t: "calendar" }} />,
          )}
        </nav>
      </ContextMenuTrigger>
      {ctx ? (
        <ContextMenuContent width={200}>
          <ContextMenuItem icon={ArrowUp} disabled={at <= 0} onSelect={() => movePrimary(ctx, -1)}>
            Move up
          </ContextMenuItem>
          <ContextMenuItem icon={ArrowDown} disabled={at >= visible.length - 1} onSelect={() => movePrimary(ctx, 1)}>
            Move down
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem icon={EyeOff} onSelect={() => hidePrimary(ctx)}>
            Hide {PRIMARY_LABEL[ctx]}
          </ContextMenuItem>
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  );
}

/** How many favourites are listed (live, not in Trash). */
function useFavoriteCount(): number {
  const ids = useWorkspace(useShallow((s) => s.workspace?.favorites ?? []));
  return useTree((s) => ids.reduce((n, id) => (s.byId.get(id) && !s.byId.get(id)?.deletedAt ? n + 1 : n), 0));
}

/** Favorites as a drop target while there are none yet (see SidebarContent): laid over the rows, never in the flow. */
function FavoritesDropZone({ active }: { active: boolean }) {
  return (
    <div className="emp-sb-favdrop" data-drop-favorites="" data-active={active ? "" : undefined} aria-hidden>
      <Star aria-hidden />
      <span>Drop here to add to Favorites</span>
    </div>
  );
}

// Favorites — sortable (dnd-kit; the reorder is the C2 220ms ease-out) and a drop target for tree rows. Shown only
// when there are favourites (while there are none, a dragged row drops on FavoritesDropZone). While it is open its
// pages leave the top level of their own section, so a row here does what a row there does: it opens the pages inside
// it, renames, takes a page dropped on it, and goes to Trash with the same keys.
interface FavoritesSectionProps extends SharedTreeProps {
  dropActive: boolean;
}

function FavoritesSection({ dropActive, apps, ...tree }: FavoritesSectionProps) {
  const ids = useWorkspace(useShallow((s) => s.workspace?.favorites ?? []));
  const metas = useTree(useShallow((s) => ids.map((id) => s.byId.get(id)).filter((m): m is PageMeta => !!m && !m.deletedAt)));
  const dnd = useFavDnd();
  const [ctxId, setCtxId] = useState<Id | null>(null);
  const [renaming, setRenaming] = useState<Id | null>(null);
  const ctxMeta = ctxId ? metas.find((m) => m.id === ctxId) : undefined;
  if (!metas.length) return null;
  const actionsFor = (meta: PageMeta) => {
    const hub = apps.hubs.get(meta.id);
    return hub ? hubActions(meta, hub) : pageActions(meta, { onRename: () => setRenaming(meta.id), trashKey: true });
  };
  const row = (meta: PageMeta, sortable?: SortableBits) => (
    <FavoriteRow
      key={meta.id}
      meta={meta}
      ctxOpen={ctxId === meta.id}
      renaming={renaming === meta.id}
      onRename={(on) => setRenaming(on ? meta.id : null)}
      apps={apps}
      actions={() => actionsFor(meta)}
      sortable={sortable}
      {...tree}
    />
  );
  return (
    <Section id="favorites" title="Favorites" data-drop-favorites="" className={dropActive ? "emp-sb-drop" : undefined}>
      {/* One shared context menu for the list (not a Radix menu root per row); the row comes from the event target. A
          page open under a favourite has its own (PageTree). */}
      <ContextMenu onOpenChange={(o) => !o && setCtxId(null)}>
        <ContextMenuTrigger asChild disabled={!!renaming}>
          <div
            className="flex flex-col"
            onContextMenu={(e) => {
              if (e.defaultPrevented) return;
              const id = (e.target as HTMLElement).closest<HTMLElement>("[data-fav-id]")?.dataset.favId;
              if (!id) e.preventDefault();
              else setCtxId(id);
            }}
            onPointerEnter={dnd ? undefined : () => void loadFavDnd()}
          >
            {dnd ? (
              <dnd.SortableList items={metas} order={ids} onReorder={(next) => void useWorkspace.getState().reorderFavorites(next)}>
                {(meta, sortable) => row(meta, sortable)}
              </dnd.SortableList>
            ) : (
              metas.map((meta) => row(meta))
            )}
          </div>
        </ContextMenuTrigger>
        {ctxMeta ? (
          <ContextMenuContent width={264}>
            <PageContextItems actions={actionsFor(ctxMeta)} />
          </ContextMenuContent>
        ) : null}
      </ContextMenu>
    </Section>
  );
}

interface FavoriteRowProps extends SharedTreeProps {
  meta: PageMeta;
  ctxOpen: boolean;
  renaming: boolean;
  onRename: (on: boolean) => void;
  actions: () => ReturnType<typeof pageActions>;
  sortable?: SortableBits;
}

function FavoriteRow({ meta, ctxOpen, renaming, onRename, apps, scrollEl, drag, actions, sortable }: FavoriteRowProps) {
  const currentId = useCurrentPageId(apps);
  const favorites = useFavoriteSet();
  const values = useNeedValues();
  const hub = apps.hubs.get(meta.id);
  const app = hub ? lifeAppIdentity(hub.appId) : null;
  const target: AppRoute = hub ? { t: "app", instanceId: hub.instanceId } : { t: "page", id: meta.id };
  const inside = useTree((s) => (hub ? NO_ROWS : selectInsideRows(s, meta.id, apps)));
  const section = rootSectionOf({ ...meta, parentId: null }, apps) ?? "documents";
  // One place opens and lights the pages inside it: its own section, when that lists it too.
  const twice = useTree((s) => !hub && listedTwice(meta, selectSectionRows(s, section, apps).flatMap((r) => (r.depth ? [] : r.id)), favorites));
  const inTree = useTree((s) => !hub && s.expanded.has(meta.id));
  const [openHere, setOpenHere] = useState(false);
  const expanded = (twice ? openHere : inTree) && inside.length > 0;
  const setExpanded = (on: boolean) => (twice ? setOpenHere(on) : useTree.getState().setExpanded(meta.id, on));
  const active = currentId === meta.id;
  const [menuOpen, setMenuOpen] = useState(false);
  const [armed, setArmed] = useState(false);
  const title = app ? app.name : meta.title || "Untitled";
  const Glyph = app?.icon;
  const value = hub ? values?.[hub.appId] : undefined;
  const open = (peek: boolean) => (peek ? useUi.getState().openPeek(target) : navigate(target));
  return (
    <div ref={sortable?.ref} style={sortable?.style} data-fav-dragging={sortable?.dragging ? "" : undefined}>
      <div
        {...(renaming ? undefined : sortable?.props)}
        role="link"
        tabIndex={0}
        className="emp-sb-row"
        data-fav-id={meta.id}
        data-area={hub ? (areaOfApp(hub.appId) ?? "writing") : "writing"}
        aria-label={title}
        aria-describedby={value ? `fav-need-${meta.id}` : undefined}
        aria-expanded={inside.length ? expanded : undefined}
        aria-current={active ? "page" : undefined}
        data-menu-open={menuOpen || ctxOpen ? "" : undefined}
        data-drop={drag.drag?.target?.id === meta.id && drag.drag.target.zone === "inside" ? "inside" : undefined}
        // Only the row's own presses and keys open it: its "…" menu is portaled, and React passes the menu's events up
        // to here too (withinRow).
        onClick={(e) => !renaming && withinRow(e) && open(e.shiftKey || e.metaKey || e.ctrlKey)}
        onDoubleClick={(e) => {
          if (hub || !withinRow(e)) return;
          e.preventDefault();
          onRename(true);
        }}
        onKeyDown={(e) => {
          if (renaming || e.target !== e.currentTarget) return;
          if (e.key === "Enter") open(e.shiftKey);
          else if (e.key === "F10" && e.shiftKey) openRowMenu(e.currentTarget);
          else if (hub) return;
          else if (e.key === "F2") onRename(true);
          else if (e.key === "ArrowRight" && inside.length) setExpanded(true);
          else if (e.key === "ArrowLeft" && inside.length) setExpanded(false);
          else if (isTrashKey(e)) {
            void useTree.getState().trash([meta.id]);
            if (active) navigate(meta.parentId ? { t: "page", id: meta.parentId } : { t: "home" }, { replace: true });
          } else return;
          e.preventDefault();
        }}
        onFocus={() => setArmed(true)}
        onPointerEnter={() => {
          preloadRoute(target);
          setArmed(true);
        }}
      >
        <span className="emp-sb-glyph">
          <span className={cn("ico", inside.length > 0 && "swap-on-hover")}>{Glyph ? active ? <FilledGlyph icon={Glyph} /> : <Glyph aria-hidden /> : <PageIcon page={meta} size={18} />}</span>
          {inside.length ? <RowChevron id={meta.id} expanded={expanded} onToggle={() => setExpanded(!expanded)} /> : null}
        </span>
        {renaming ? <RenameInput meta={meta} onDone={() => onRename(false)} /> : <span className="label">{title}</span>}
        {value ? <RowValue id={`fav-need-${meta.id}`} text={value} /> : null}
        {renaming ? null : (
          <span className="trail hover-only">
            <LazyMenu armed={armed} open={menuOpen} onOpenChange={setMenuOpen} label={`Actions for ${title}`}>
              <PageMenuItems actions={actions()} />
            </LazyMenu>
            {!hub && (meta.kind === "doc" || meta.kind === "dashboard") ? <AddInside title={title} onAdd={() => void addPageInside(meta.id)} /> : null}
          </span>
        )}
      </div>
      {expanded ? (
        <PageTree section={section} label={`Inside ${title}`} rows={inside} currentId={twice || (currentId && favorites.has(currentId)) ? null : currentId} scrollEl={scrollEl} drag={drag} />
      ) : null}
    </div>
  );
}

const NO_ROWS: ReturnType<typeof selectInsideRows> = [];

// ───────────────────────────────────────────────────────────────────────────── header

/**
 * The header's sidebar button. Docked: "Hide sidebar". Peeking over the page: "Keep sidebar open" docks it (in a
 * compact window, where it can only be an overlay, it closes the overlay instead).
 */
function SidebarToggle({ floating, compact }: { floating: boolean; compact: boolean }) {
  if (!floating)
    return (
      <IconButton
        icon={PanelLeft}
        label="Hide sidebar"
        shortcut="mod+\"
        size="sm"
        aria-controls={SIDEBAR_ID}
        aria-expanded
        onClick={() => {
          runCommand("sidebar.toggle");
          // The button goes with the sidebar: focus moves to its counterpart in the top bar.
          window.setTimeout(() => document.querySelector<HTMLElement>('.emp-topbar [aria-label="Show sidebar"]')?.focus({ preventScroll: true }), 0);
        }}
      />
    );
  if (compact)
    return <IconButton icon={PanelLeft} label="Close sidebar" shortcut="mod+\" size="sm" aria-controls={SIDEBAR_ID} aria-expanded onClick={() => useUi.getState().setSidebarPeeking(false)} />;
  return <IconButton icon={PanelLeftOpen} label="Keep sidebar open" shortcut="mod+\" size="sm" aria-controls={SIDEBAR_ID} aria-expanded onClick={() => useUi.getState().setSidebarCollapsed(false)} />;
}

// ───────────────────────────────────────────────────────────────────────────── footer

/** What the footer says about this workspace: where it lives, whether it is encrypted, and whether the app is offline. */
function useWorkspaceState(): { words: string; tip: string; Glyph: typeof Lock | null; pulsing: boolean } {
  const encrypted = useVault((s) => !!s.status?.encrypted);
  const offline = useSettings((s) => s.vault?.offline ?? false);
  const pulse = useUi((s) => s.netPulse?.at);
  const [pulsing, setPulsing] = useState(false);
  useEffect(() => {
    if (!pulse) return;
    setPulsing(true);
    const t = window.setTimeout(() => setPulsing(false), 1600);
    return () => window.clearTimeout(t);
  }, [pulse]);
  const here = isMac ? "on this Mac" : "on this computer";
  const safe = encrypted ? "Encrypted. Everything stays" : "Everything stays";
  return {
    words: offline ? "offline" : here,
    tip: offline ? `${encrypted ? "Encrypted. " : ""}Offline mode is on: nothing is sent or fetched` : `${safe} ${here}${encrypted ? "" : ". Not encrypted"}`,
    // Only a state that is out of the ordinary gets a sign; the lock has a button of its own beside it.
    Glyph: offline ? WifiOff : pulsing ? ArrowUpDown : null,
    pulsing,
  };
}

/** The workspace: its name, where it lives, and its menu; then the lock, Trash and Settings. */
function SidebarFooter() {
  const route = useRoute();
  const ws = useWorkspace((s) => s.workspace);
  const workspaces = useWorkspace((s) => s.workspaces);
  const encrypted = useVault((s) => !!s.status?.encrypted);
  const primary = usePrimaryLayout();
  const state = useWorkspaceState();
  const name = ws?.name ?? "Workspace";
  return (
    <footer className="emp-sb-footer">
      <Menu>
        <MenuTrigger asChild>
          <button type="button" className="emp-ws-button" aria-label={`Workspace: ${name}, ${state.words}. Switch workspace`} title={`${name}. ${state.tip}`}>
            <span className="emp-ws-initial" aria-hidden>
              {[...name][0]?.toUpperCase()}
            </span>
            <span className="names" aria-hidden>
              <span className="name">{name}</span>
              <span className="where">, {state.words}</span>
            </span>
            {state.Glyph ? <state.Glyph className="state" data-pulse={state.pulsing ? "" : undefined} aria-hidden /> : null}
          </button>
        </MenuTrigger>
        <MenuContent width={260} side="top" align="start">
          <MenuLabel>Workspaces</MenuLabel>
          {workspaces.map((w) => (
            <MenuItem
              key={w.id}
              icon={<span className="emp-ws-initial">{[...w.name][0]?.toUpperCase()}</span>}
              trailing={w.id === ws?.id ? <Check size={14} aria-hidden /> : undefined}
              onSelect={() => {
                if (w.id !== ws?.id) void switchWorkspace(w.id);
              }}
            >
              {w.name}
            </MenuItem>
          ))}
          <MenuItem icon={Plus} onSelect={() => openWorkspaceDialog("new")}>
            New workspace…
          </MenuItem>
          <MenuSeparator />
          {primary.hidden.length ? (
            <MenuItem icon={Eye} onSelect={() => setPrimary({ ...primary, hidden: [] })}>
              Show {listNames(primary.hidden)} in the sidebar
            </MenuItem>
          ) : null}
          <MenuItem icon={SquarePen} onSelect={() => openWorkspaceDialog("rename")}>
            Rename workspace…
          </MenuItem>
          {workspaces.length > 1 ? (
            <MenuItem icon={Trash2} destructive onSelect={() => openWorkspaceDialog("delete")}>
              Delete workspace…
            </MenuItem>
          ) : null}
          <MenuSeparator />
          {encrypted ? (
            <>
              <MenuItem icon={ShieldCheck} onSelect={() => navigate({ t: "settings", section: "security" })}>
                Privacy and security
              </MenuItem>
              <MenuItem icon={Lock} shortcut="mod+shift+l" onSelect={() => runCommand("vault.lock")}>
                Lock Ultranote
              </MenuItem>
            </>
          ) : (
            <MenuItem icon={LockOpen} onSelect={() => navigate({ t: "settings", section: "security" })}>
              Turn on encryption…
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      <LockIndicator />
      <FootKey icon={Trash2} label="Trash" current={route.t === "trash"} onClick={() => navigate({ t: "trash" })} preload={{ t: "trash" }} />
      <FootKey icon={Settings} label="Settings" shortcut="mod+," onClick={() => runCommand("settings.open")} preload={{ t: "settings", section: "general" }} />
    </footer>
  );
}

/** A footer icon that keeps its name in the text (for screen readers and for finding it by name). */
function FootKey({ icon: Icon, label, shortcut, current, onClick, preload }: { icon: ComponentType<{ "aria-hidden"?: boolean }>; label: string; shortcut?: string; current?: boolean; onClick: () => void; preload: AppRoute }) {
  return (
    <Tooltip content={label} shortcut={shortcut} side="top">
      <button type="button" className="emp-sb-foot-link" aria-current={current ? "page" : undefined} onClick={onClick} onPointerEnter={() => preloadRoute(preload)}>
        <Icon aria-hidden />
        <span className="sr-only">{label}</span>
      </button>
    </Tooltip>
  );
}
