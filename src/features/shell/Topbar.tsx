/**
 * Top bar: 44px at the top of the sheet; the whole of it drags the window. Left: "Show sidebar" (only while the sidebar is
 * hidden), back / forward (⌘[ / ⌘]), breadcrumbs (a trail that only repeats the title waits until the title has
 * scrolled away, Breadcrumbs.tsx). Right: "Saved" (3s, once per visit to a page), the next event today, then quiet
 * buttons: Hide numbers (only on screens that show money), Favorite, the right-panel toggle and one `…` menu: the
 * page's own, or the screen's (`menuSlot`, barSlot.tsx). Custom caption buttons on Windows.
 *
 * The Show button fades in (CSS, so it is at rest even if no frame runs) and the controls after it glide over with a
 * FLIP that never writes their style (shellMotion.ts).
 */
import { ChevronLeft, ChevronRight, Eye, EyeOff, PanelLeft, PanelRight } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { runCommand, showSidebar } from "@/app/commands";
import { navigate, routePageId, useRoute } from "@/app/router";
import { clockText } from "@/features/calendar/clock";
import { dayOfStart, focusCalendar } from "@/features/calendar/focus";
import { selectCanGoBack, selectCanGoForward, useNav } from "@/stores/nav";
import { usePrivacy } from "@/stores/privacy";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { IconButton } from "@/ui/IconButton";
import { Breadcrumbs } from "./Breadcrumbs";
import { selectNextEvent, useNeeds } from "./needs";
import { FavoriteButton, PageMoreMenu } from "./PageActions";
import { SIDEBAR_ID } from "./Sidebar/Sidebar";
import { SIDEBAR_MS, SIDEBAR_OUT_MS, flipX, useShellMotion } from "./shellMotion";
import { useTrafficLights } from "./trafficLights";
import { WindowControls } from "./WindowControls";
import { showsMoney } from "./moneyScreens";

function EditedIndicator({ pageId }: { pageId: string }) {
  const updatedAt = useTree((s) => s.byId.get(pageId)?.updatedAt);
  const [visibleUntil, setVisibleUntil] = useState(0);
  const [, force] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  /** Said once per visit: that writing is kept is news the first time, and a flicker after every pause later. */
  const said = useRef<string | null>(null);
  const reveal = useCallback(() => {
    if (said.current === pageId) return;
    said.current = pageId;
    setVisibleUntil(Date.now() + 3000);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => force((n) => n + 1), 3050);
  }, [pageId]);
  useEffect(() => {
    setVisibleUntil(0);
    said.current = null;
    return () => window.clearTimeout(timer.current);
  }, [pageId]);
  // Every edit that moves the page's edited time while it is open (a document, spreadsheet or database save, a
  // rename) shows it: both backends send the page's new meta (`tree:changed`) before `page:changed`, so the tree
  // already has the new time. A change the app makes on its own (Getting Started ticking an item) keeps the time and
  // shows nothing (review fix1-shell r4 #2).
  const seen = useRef<{ id: string; at: number } | null>(null);
  useEffect(() => {
    if (updatedAt === undefined) return;
    const prev = seen.current;
    seen.current = { id: pageId, at: updatedAt };
    if (prev && prev.id === pageId && updatedAt > prev.at) reveal();
  }, [pageId, updatedAt, reveal]);
  const show = visibleUntil > Date.now();
  return (
    <AnimatePresence>
      {show ? (
        <m.span
          key="edited"
          className="emp-edited"
          initial={{ opacity: 0 }}
          // motion: rowInsert ("Saved" fades in and out)
          animate={{ opacity: 1, transition: { duration: 0.16 } }}
          exit={{ opacity: 0, transition: { duration: 0.16 } }}
          aria-live="polite"
        >
          Saved
        </m.span>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * The next event today, in words ("3:30 PM Website relaunch sync"): nothing when there is none, and nothing below
 * 1000px (CSS). Not on Home and Calendar, which show the day themselves. A click opens it on the Calendar.
 */
function NextEvent() {
  const next = useNeeds(selectNextEvent);
  if (!next) return null;
  const at = clockText(next.start);
  return (
    <button
      type="button"
      className="emp-next"
      aria-label={`Next today: ${next.title}, ${at}. Open in Calendar`}
      onClick={() => {
        focusCalendar({ day: dayOfStart(next.start), eventId: next.id });
        navigate({ t: "calendar" });
      }}
    >
      <span className="tabular">{at}</span>
      <span className="what">{next.title}</span>
    </button>
  );
}

export interface TopbarProps {
  /** The sidebar is collapsed or the window is compact. */
  sidebarHidden: boolean;
  scrolled: boolean;
  /** The element a screen's own "…" menu is put in (barSlot.tsx). */
  menuSlot: (el: HTMLElement | null) => void;
}

export function Topbar({ sidebarHidden, scrolled, menuSlot }: TopbarProps) {
  const route = useRoute();
  const canBack = useNav(selectCanGoBack);
  const canForward = useNav(selectCanGoForward);
  const pageId = routePageId(route);
  const meta = useTree((s) => (pageId ? s.byId.get(pageId) : undefined));
  const hidden = usePrivacy((s) => s.hidden);
  const rightOpen = useUi((s) => s.rightPanelOpen);
  const hasPanel = !!meta || route.t === "app";
  const trafficLights = useTrafficLights() && sidebarHidden;
  const showsDay = route.t === "home" || route.t === "today" || route.t === "calendar";
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const owner = meta?.appInstanceId;
  // Home keeps "Hide numbers" in its own menu; while numbers are hidden the sign (and the way back) is on every screen.
  const money = hidden || (route.t !== "home" && showsMoney(route, lifeapps, owner));
  const motion = useShellMotion();
  const navRef = useRef<HTMLSpanElement>(null);
  const crumbsRef = useRef<HTMLDivElement>(null);
  const wasHidden = useRef(sidebarHidden);
  // The Show button (28px + 2px gap) arrives or leaves: the controls after it glide over instead of jumping.
  useLayoutEffect(() => {
    if (wasHidden.current === sidebarHidden) return;
    wasHidden.current = sidebarHidden;
    if (!motion) return;
    const dx = sidebarHidden ? -30 : 30;
    const ms = sidebarHidden ? SIDEBAR_OUT_MS : SIDEBAR_MS;
    flipX(navRef.current, dx, ms);
    flipX(crumbsRef.current, dx, ms);
  }, [sidebarHidden, motion]);

  return (
    /* "deep": the whole bar drags the window (its empty middle is a child), except its buttons and links. */
    <header className="emp-topbar drag-region" data-region="topbar" data-scrolled={scrolled ? "" : undefined} data-tauri-drag-region="deep" data-traffic-lights={trafficLights ? "" : undefined}>
      <div className="no-drag flex items-center gap-0.5">
        {sidebarHidden ? (
          <span data-sidebar-toggle="" className="emp-sb-show flex" data-motion={motion ? "" : undefined}>
            <IconButton
              size="sm"
              icon={PanelLeft}
              label="Show sidebar"
              shortcut="mod+\"
              aria-controls={SIDEBAR_ID}
              aria-expanded={false}
              onClick={() => {
                showSidebar();
                // The button goes away: focus moves to the sidebar's own toggle.
                window.setTimeout(() => document.querySelector<HTMLElement>('aside.emp-sidebar [data-sidebar-toggle] button')?.focus({ preventScroll: true }), 0);
              }}
            />
          </span>
        ) : null}
        <span ref={navRef} className="flex items-center gap-0.5">
          <IconButton size="sm" icon={ChevronLeft} label="Back" shortcut="mod+[" disabled={!canBack} onClick={() => void useNav.getState().goBack()} />
          <IconButton size="sm" icon={ChevronRight} label="Forward" shortcut="mod+]" disabled={!canForward} onClick={() => void useNav.getState().goForward()} />
        </span>
      </div>
      <div ref={crumbsRef} className="ml-1 min-w-0 flex-shrink">
        <Breadcrumbs always={sidebarHidden || scrolled} />
      </div>
      <div className="grow" />
      <div className="no-drag flex items-center gap-0.5">
        {meta ? <EditedIndicator pageId={meta.id} /> : null}
        {showsDay ? null : <NextEvent />}
        {money ? <IconButton size="sm" icon={hidden ? EyeOff : Eye} active={hidden} label={hidden ? "Show numbers" : "Hide numbers"} shortcut="mod+shift+h" onClick={() => runCommand("privacy.toggle")} /> : null}
        {meta ? <FavoriteButton meta={meta} /> : null}
        {hasPanel ? (
          <IconButton size="sm" icon={PanelRight} active={rightOpen} label={rightOpen ? "Hide panel" : "Show panel"} onClick={() => runCommand("panel.toggle")} />
        ) : null}
        {meta ? <PageMoreMenu meta={meta} /> : null}
        <span ref={menuSlot} className="flex empty:hidden" />
      </div>
      <WindowControls className="-mr-2 ml-1" />
    </header>
  );
}

export default Topbar;
