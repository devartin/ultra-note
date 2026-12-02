/**
 * Life-app route entry (`{t:'app'}` and app / dashboard pages). Money HQ, Portfolio and Tax Organizer render the
 * finance feature's hubs (same props); Spreadsheet Studio, Life OS and Habits render here. Generated dashboard pages
 * (e.g. Life OS "Today") open the hub on their tab. The wizard is mounted for tune-ups.
 */
import { LayoutGrid } from "lucide-react";
import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { useShallow } from "zustand/react/shallow";
import type { Id, PageMeta } from "@/backend/types";
import { navigate, useRoute } from "@/app/router";
import { PageIcon } from "@/features/shell/PageIcon";
import { RouteSkeleton } from "@/features/shell/RouteSkeleton";
import { isTreeVisible, useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { EmptyState } from "@/ui/EmptyState";
import { useInstance } from "./data";
import { claimHandoff, hasPendingHandoff } from "./handoff";
import { WizardSheet } from "./WizardSheet";
import "./lifeapps.css";

export interface AppPageProps {
  instanceId: Id;
  tab?: string;
}

type Hub = ComponentType<{ instanceId: Id; tab?: string }>;
const MoneyHQ = lazy(() => import("@/features/finance/MoneyHQ/MoneyHQ")) as unknown as Hub;
const PortfolioDashboard = lazy(() => import("@/features/portfolio/PortfolioDashboard")) as unknown as Hub;
const TaxHub = lazy(() => import("@/features/taxes/TaxHub")) as unknown as Hub;
const LifeOS = lazy(() => import("./apps/LifeOS"));
const Habits = lazy(() => import("./apps/Habits"));
const Studio = lazy(() => import("./apps/Studio"));

const FINANCE: Record<string, Hub> = { "money-hq": MoneyHQ, portfolio: PortfolioDashboard, "tax-organizer": TaxHub };

/** Generated dashboard pages map to hub tabs by their title. */
const PAGE_TABS: Record<string, Record<string, string>> = {
  "life-os": { today: "tasks" },
};

export default function AppPage({ instanceId, tab }: AppPageProps) {
  // `instanceId` may also be a page id when an app page has lost its instance link (detached / uninstalled). A
  // detached app still has its instance: find it by its hub page, so the hub opens from the sidebar as it does from
  // the app's own route.
  const route = useRoute();
  const byId = useInstance(instanceId);
  const byHub = useWorkspace((s) => (route.t === "page" ? s.lifeapps.find((i) => i.rootPageId === route.id) : undefined));
  const inst = byId ?? byHub;
  const anyLoaded = useWorkspace((s) => !!s.workspace);
  const pageTitle = useTree(useShallow((s) => (route.t === "page" ? s.byId.get(route.id)?.title ?? null : null)));
  const instId = inst?.id;

  // S6 landing: once the hub has painted (its header title exists, or the hub has had a moment to render), lift the
  // hand-off veil off this page. App headers carry no icon (DESIGN §5), so the build stage's tile fades where it is
  // (handoff.ts flies it only into a `[data-app-tile]` anchor, when a page has one).
  useEffect(() => {
    if (!instId || !hasPendingHandoff(instId)) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = () => {
      const ready = document.querySelector(".la-hero h1, .fh-head h1, [data-app-tile]") || performance.now() - t0 > 900;
      if (ready) {
        raf = requestAnimationFrame(() => claimHandoff(instId));
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [instId]);

  if (!inst) {
    if (!anyLoaded) return <RouteSkeleton variant="dashboard" label="Loading app" />;
    // A hub kept after its app was uninstalled ("Keep its pages"): an ordinary page now, listing what the app made.
    if (route.t === "page") return <KeptHub pageId={route.id} />;
    return (
      <div className="flex h-full min-h-[480px] items-center justify-center p-8">
        <EmptyState
          icon={LayoutGrid}
          title="This app isn’t set up"
          body="It may have been uninstalled. Its pages, if you kept them, are still in your sidebar."
          actions={
            <Button variant="primary" onClick={() => navigate({ t: "lifeapps" })}>
              Browse apps
            </Button>
          }
        />
      </div>
    );
  }

  const derivedTab = tab ?? (route.t === "page" && route.id !== inst.rootPageId && pageTitle ? PAGE_TABS[inst.appId]?.[pageTitle.trim().toLowerCase()] : undefined);
  const Finance = FINANCE[inst.appId];
  // A detached app's hub is an ordinary page now (1.0 brief §2.1: detached hubs never show as apps), listing what the
  // app made. Its screens read the app's databases through the app link that detaching removed, so they could only
  // say "Your task list is missing" (Tasks, Habits) or never load (Money, Investments, Taxes: only workspaces from
  // before 1.0 can hold a detached one; the app menu no longer offers it and Rust refuses it).
  // From the app's own route, open the hub page itself: a page-kind hub (Spreadsheet Studio's guide) is then the
  // document it is, an app-kind hub this list.
  if (inst.detached) return route.t === "page" ? <KeptHub pageId={route.id} detached /> : <OpenPage pageId={inst.rootPageId} />;
  let body;
  if (Finance) body = <Finance instanceId={inst.id} tab={derivedTab} />;
  else if (inst.appId === "life-os") body = <LifeOS instance={inst} tab={derivedTab} />;
  else if (inst.appId === "habits") body = <Habits instance={inst} tab={derivedTab} />;
  else if (inst.appId === "spreadsheet-studio") body = <Studio instance={inst} />;
  else
    body = (
      <div className="flex h-full min-h-[480px] items-center justify-center p-8">
        <EmptyState icon={LayoutGrid} title="Unknown app" body={`“${inst.appId}” isn’t available in this version of Ultranote.`} />
      </div>
    );

  return (
    <>
      {/* Life OS and Habits lead with a list, so their placeholder is a list (no stat-tile shapes). */}
      <Suspense fallback={<RouteSkeleton variant={inst.appId === "life-os" || inst.appId === "habits" ? "list" : "dashboard"} label="Loading app" />}>{body}</Suspense>
      <WizardSheet />
    </>
  );
}

/** Replaces the route with a page's own (a detached app's hub), showing the page skeleton meanwhile. */
function OpenPage({ pageId }: { pageId: Id }) {
  useEffect(() => navigate({ t: "page", id: pageId }, { replace: true }), [pageId]);
  return <RouteSkeleton variant="doc" label="Loading page" />;
}

/**
 * The hub page of an app that was uninstalled with its pages kept. Its tiles read the app's numbers, which are gone,
 * so it lists what the app made instead: each page and database opens like any other (they nest under it in the
 * sidebar too). Not an error: this is where the uninstall toast points.
 */
function KeptHub({ pageId, detached = false }: { pageId: Id; detached?: boolean }) {
  const meta = useTree((s) => s.byId.get(pageId));
  const kids = useTree(
    useShallow((s) =>
      (s.children.get(pageId) ?? [])
        .map((id) => s.byId.get(id))
        .filter((m): m is PageMeta => !!m && isTreeVisible(m)),
    ),
  );
  const title = meta?.title || "Untitled";
  return (
    <div className="la-kept" data-kept-hub="">
      <header className="la-hero">
        <div className="la-hero-inner">
          <div className="la-hero-row">
            <span className="la-hero-glyph">
              <PageIcon icon={meta?.icon} kind="doc" size={20} />
            </span>
            <h1 className="min-w-0 flex-1 truncate">{title}</h1>
          </div>
          <p className="la-kept-lede">
            {detached
              ? kids.length
                ? "This page was detached from the app that made it. What it made is still here: these pages and databases are ordinary ones now, so open and edit them like any other."
                : "This page was detached from the app that made it, and nothing it made is left here."
              : kids.length
                ? "The app that made this page isn’t installed any more. You kept what it made: these pages and databases are ordinary ones now, so open and edit them like any other."
                : "The app that made this page isn’t installed any more, and nothing it made is left here."}
          </p>
        </div>
      </header>
      <div className="la-hub-body">
        {kids.length ? (
          <ul className="la-kept-list" aria-label={`In ${title}`}>
            {kids.map((k) => (
              <li key={k.id}>
                <button type="button" onClick={() => navigate({ t: "page", id: k.id })}>
                  <span className="glyph">
                    <PageIcon icon={k.icon} kind={k.kind} size={16} />
                  </span>
                  <span className="title">{k.title || "Untitled"}</span>
                  <span className="kind">{KIND_WORD[k.kind] ?? "Page"}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="la-kept-actions">
          <Button variant="secondary" size="sm" onClick={() => navigate({ t: "lifeapps" })}>
            Browse apps
          </Button>
        </div>
      </div>
    </div>
  );
}

const KIND_WORD: Partial<Record<PageMeta["kind"], string>> = { doc: "Page", database: "Database", sheet: "Spreadsheet", dashboard: "Page", app: "Page" };
