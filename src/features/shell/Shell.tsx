/**
 * App shell (LOOK.md §1 and §5): the window is a dark chassis with the sidebar in it (240, resizable 200 to 420,
 * hide/show, hover-peek); the page is a raised sheet 8px inside it, which holds the top bar (44px), the content and the
 * optional right panel (320, 280 to 480). Above them the shell-level overlays (side peek, command palette, shortcuts,
 * templates, import, project pickers, link confirmation). Below 900px the sidebar becomes an overlay.
 */
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { routeKey, routePageId, useRoute, type AppRoute } from "@/app/router";
import { entry } from "@/app/entry";
import { CommandPaletteEntry, RouteOutlet } from "@/app/routes";
import { registerLatePreload } from "@/app/boot";
import { useWizard } from "@/features/lifeapps/wizardStore";
import { guardTables } from "@/features/calendar/eventsTable";
import { askTrashTables, useProjectDialogs } from "@/features/projects/dialogs";
import { isPhone } from "@/lib/phone";
import { useReauthStore } from "@/features/settings/reauthStore";
import { writeLockIdentity } from "@/features/vault/identity";
import { usePrivacy } from "@/stores/privacy";
import { useTree } from "@/stores/tree";
import { useCompactWindow, useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { BarSlot } from "./barSlot";
import { loadIconSet } from "./icons";
import { startNeeds } from "./needs";
import { OpenExternalPrompt } from "./OpenExternalPrompt";
import { ScrollThumb } from "./ScrollThumb";
import { SidebarFrame } from "./Sidebar/Sidebar";
import { SidePeek } from "./SidePeek";
import { Topbar } from "./Topbar";
import { useWorkspaceDialog } from "./workspaces";
import { SIDEBAR_MS, SIDEBAR_OUT_MS, flipX, useShellMotion } from "./shellMotion";
import "./shell.css";

/** --sheet-inset: the chassis shows this much round the sheet (its left margin while the sidebar is hidden). */
const SHEET_INSET = 8;

const SENSITIVE_APPS = new Set(["money-hq", "portfolio", "tax-organizer"]);

const CommandPalette = CommandPaletteEntry.C;

/**
 * A dialog whose code comes the first time it is wanted, not with Home's first render (3c perf P1-8); in an idle moment
 * after that all of them are fetched, so the first opening waits for nothing. Once mounted it stays mounted, so its close
 * animation and its state work as if it had always been there.
 */
function onDemand(load: () => Promise<{ default: ComponentType }>, useWanted: () => boolean) {
  const e = entry(load);
  if (!isPhone) registerLatePreload(e.load);
  return function OnDemand() {
    const wanted = useWanted();
    const [mounted, setMounted] = useState(wanted);
    if (wanted && !mounted) setMounted(true);
    return mounted || wanted ? <e.C /> : null;
  };
}

const LazyImportDialog = onDemand(
  () => import("./ImportDialog").then((m) => ({ default: m.ImportDialog })),
  () => useUi((s) => s.importOpen || !!s.droppedFiles?.grants.length),
);
const LazyShortcutsDialog = onDemand(
  () => import("./ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })),
  () => useUi((s) => s.shortcutsOpen),
);
const LazyTemplatesDialog = onDemand(
  () => import("./TemplatesDialog").then((m) => ({ default: m.TemplatesDialog })),
  () => useUi((s) => s.templatesOpen),
);
const LazyWorkspaceDialog = onDemand(
  () => import("./WorkspaceDialog").then((m) => ({ default: m.WorkspaceDialog })),
  () => useWorkspaceDialog((s) => s.mode !== null),
);
/** The project pickers, and an app's set-up opened over a page. */
const LazyProjectDialogs = onDemand(
  () => import("@/features/projects/ProjectDialogs").then((m) => ({ default: m.ProjectDialogs })),
  () => [useProjectDialogs((s) => s.dialog !== null), useWizard((s) => s.open)].some(Boolean),
);
const LazyRightPanel = onDemand(
  () => import("./RightPanel").then((m) => ({ default: m.RightPanel })),
  () => useUi((s) => s.rightPanelOpen),
);
/** The "Confirm it’s you" dialog for re-auth asked outside Settings (a page export in an encrypted workspace). Settings
 *  mounts its own host; the most recent host shows the dialog. */
const LazyReauthHost = onDemand(
  () => import("@/features/settings/reauth").then((m) => ({ default: m.ReauthHost })),
  () => useReauthStore((s) => !!s.pending),
);

export default function Shell() {
  const compact = useCompactWindow();
  const collapsed = useUi((s) => s.sidebarCollapsed);
  const motion = useShellMotion();
  const hidden = collapsed || compact;
  const scrollRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  // Where a screen's own "…" menu goes (barSlot.tsx): set before the first paint, once.
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null);
  // The main column moves over as the sidebar slides (a FLIP: its margin changes at once, the transform glides back
  // to rest). The resting position is the margin, so a dropped animation never leaves it out of place.
  const wasHidden = useRef(hidden);
  useLayoutEffect(() => {
    if (wasHidden.current === hidden) return;
    wasHidden.current = hidden;
    if (!motion) return;
    const w = useUi.getState().sidebarWidth - SHEET_INSET;
    flipX(mainRef.current, hidden ? w : -w, hidden ? SIDEBAR_OUT_MS : SIDEBAR_MS);
  }, [hidden, motion]);
  // The committed sidebar width is written imperatively: subscribing would re-render the whole shell (and the
  // route under it) at the end of every resize drag.
  useLayoutEffect(() => {
    const apply = (w: number) => shellRef.current?.style.setProperty("--sb-w", `${w}px`);
    apply(useUi.getState().sidebarWidth);
    return useUi.subscribe((st, prev) => {
      if (st.sidebarWidth !== prev.sidebarWidth) apply(st.sidebarWidth);
    });
  }, []);
  const [scrolled, setScrolled] = useState(false);
  const route = useRoute();
  const workspace = useWorkspace((s) => s.workspace);
  const lifeapps = useWorkspace((s) => s.lifeapps);

  // Lock screen identity (name + emoji only).
  useEffect(() => {
    if (workspace) writeLockIdentity(workspace);
  }, [workspace?.name, workspace?.icon]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sensitive views blur when the window loses focus (§9.23).
  useEffect(() => {
    const inst = route.t === "app" ? lifeapps.find((i) => i.id === route.instanceId) : undefined;
    usePrivacy.getState().setSensitiveView(!!inst && SENSITIVE_APPS.has(inst.appId));
    // An app inside a project (or any page) shows as selected in the sidebar: open its parents.
    if (inst) useTree.getState().reveal(inst.rootPageId);
  }, [route, lifeapps]);

  const onRouteChange = useCallback((r: AppRoute) => {
    const el = scrollRef.current;
    if (el && !(r.t === "page" && r.blockId)) el.scrollTop = 0;
    setScrolled(false);
    const id = routePageId(r);
    if (id) {
      useWorkspace.getState().touchRecent(id);
      // The page you are on is visible in the sidebar (its parents open), wherever it was created from.
      useTree.getState().reveal(id);
    }
    // Focus follows the route (N-FL4): when the element that had focus left with the old route, the content region
    // takes it, so the keyboard keeps working. A route that focuses its own input (Life OS) keeps that focus.
    requestAnimationFrame(() => {
      const ae = document.activeElement;
      if (!ae || ae === document.body || !ae.isConnected) el?.focus({ preventScroll: true });
    });
  }, []);

  // The full glyph set (page and app icons) loads once the shell is idle.
  useEffect(() => {
    const ric = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 300));
    ric(() => void loadIconSet());
  }, []);

  // What the apps need from you, and the next event: read once the first route has settled and the page is idle.
  useEffect(() => startNeeds(), []);
  useEffect(() => guardTables(askTrashTables), []);

  // The chassis itself drags the window too, above and beside the sheet: a bare attribute counts only where that element is hit.
  return (
    <div ref={shellRef} className="emp-shell" data-tauri-drag-region="">
      {/* First focusable element: keyboard users skip the sidebar and top bar. A button, not a #fragment link,
          because the router owns the hash. */}
      <button
        type="button"
        className="emp-skip-link"
        onClick={() => {
          const el = scrollRef.current;
          const target = el?.querySelector<HTMLElement>("h1") ?? null;
          if (target && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
          (target ?? el)?.focus();
        }}
      >
        Skip to content
      </button>
      <SidebarFrame compact={compact} />
      <main ref={mainRef} className="emp-main" style={{ marginLeft: hidden ? "var(--sheet-inset)" : "var(--sb-live-w, var(--sb-w))" }} data-route-key={routeKey(route)}>
        <Topbar sidebarHidden={hidden} scrolled={scrolled} menuSlot={setBarSlot} />
        <div className="emp-content-row">
          <div
            ref={scrollRef}
            className="emp-content"
            data-region="content"
            tabIndex={-1}
            onScroll={(e) => {
              const s = e.currentTarget.scrollTop > 8;
              setScrolled((cur) => (cur === s ? cur : s));
            }}
          >
            <BarSlot.Provider value={barSlot}>
              <RouteOutlet onRouteChange={onRouteChange} />
            </BarSlot.Provider>
          </div>
          <ScrollThumb scrollRef={scrollRef} className="emp-content-thumb" />
          <LazyRightPanel />
        </div>
      </main>
      <SidePeek />
      <LazyShortcutsDialog />
      <LazyTemplatesDialog />
      <LazyImportDialog />
      <LazyReauthHost />
      <OpenExternalPrompt />
      <LazyProjectDialogs />
      <LazyWorkspaceDialog />
      <Suspense fallback={null}>
        <CommandPalette />
      </Suspense>
    </div>
  );
}
