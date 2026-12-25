/**
 * Right panel (§6.1): 320 wide, resizable 280–480. A page has Outline (`page_outline`, refreshed on `page:changed`)
 * and Page info (dates, kind, what links here and where it is only mentioned: LinkedFrom.tsx); an app, and a page an app made, has the app's Guide: its setup checklist,
 * each item opening the screen where it is done. Only the tabs that apply are listed, and one alone is just a title.
 */
import { Check, ChevronRight, ListTree, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { navigate, routePageId, useRoute } from "@/app/router";
import { api, listen } from "@/backend";
import type { Id, LifeAppInstance, OutlineItem, PageMeta } from "@/backend/types";
import { readingTime, usePageCount } from "@/features/editor/lib/wordCount";
import { formatDateTime, formatRelative } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useCompactWindow, useUi, type RightPanelTab } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { EmptyState } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { Resizable } from "@/ui/Resizable";
import { Skeleton } from "@/ui/Skeleton";
import { Tabs } from "@/ui/Tabs";
import { spring } from "@/ui/motion/tokens";
import { LinkedFrom } from "./LinkedFrom";
import { lifeAppIdentity } from "./Sidebar/lifeAppIdentity";

/** The least a page keeps beside the panel; with less the panel lies over the page instead of squeezing it. */
const PAGE_MIN = 460;

function useNoRoomBeside(panel: number): boolean {
  const compact = useCompactWindow();
  const sidebar = useUi((s) => (s.sidebarCollapsed ? 0 : s.sidebarWidth));
  const inner = useSyncExternalStore(
    (f) => {
      window.addEventListener("resize", f);
      return () => window.removeEventListener("resize", f);
    },
    () => window.innerWidth,
  );
  return inner - (compact ? 0 : sidebar) - panel < PAGE_MIN;
}

export function RightPanel() {
  const open = useUi((s) => s.rightPanelOpen);
  const tab = useUi((s) => s.rightPanelTab);
  const width = useUi((s) => s.rightPanelWidth);
  const [live, setLive] = useState(width);
  useEffect(() => setLive(width), [width]);
  const route = useRoute();
  const pageId = routePageId(route);
  const meta = useTree((s) => (pageId ? s.byId.get(pageId) : undefined));
  const instance = useWorkspace((s) =>
    route.t === "app" ? s.lifeapps.find((i) => i.id === route.instanceId) : meta?.appInstanceId ? s.lifeapps.find((i) => i.id === meta.appInstanceId) : undefined,
  );
  const tabs: { value: RightPanelTab; label: string }[] = [
    // Headings are a document's: a spreadsheet or a database has none to outline.
    ...(meta?.kind === "doc" ? ([{ value: "outline", label: "Outline" }] as const) : []),
    ...(meta ? ([{ value: "info", label: "Page info" }] as const) : []),
    ...(instance ? ([{ value: "guide", label: "Setup guide" }] as const) : []),
  ];
  const available = tabs.length > 0;
  const over = useNoRoomBeside(width);
  const shown = tabs.find((t) => t.value === tab) ?? tabs[0];

  return (
    <AnimatePresence initial={false}>
      {open && available ? (
        <m.div
          key="rp"
          className="emp-rpanel-slot"
          data-over={over ? "" : undefined}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0, transition: spring.ui }}
          // motion: sidePeek
          exit={{ opacity: 0, x: 16, transition: { duration: 0.12 } }}
        >
          <Resizable side="left" width={live} min={280} max={480} defaultWidth={320} onWidthChange={setLive} onResizeEnd={(w) => useUi.getState().setRightPanelWidth(w)} className="h-full" aria-label="Resize panel">
            <aside className="emp-rpanel" data-region="panel" aria-label="Page panel">
              <div className="flex items-center gap-1 px-3 pt-1.5">
                {tabs.length > 1 ? (
                  <Tabs<RightPanelTab> className="min-w-0 flex-1" aria-label="Panel" value={shown.value} onValueChange={(t) => useUi.getState().setRightPanelTab(t)} items={tabs} />
                ) : (
                  <h2 className="t-section min-w-0 flex-1 truncate py-1.5">{shown.label}</h2>
                )}
                <IconButton size="xs" icon={X} label="Close panel" onClick={() => useUi.getState().toggleRightPanel()} />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 pt-3">
                {shown.value === "outline" && meta ? <OutlineTab meta={meta} /> : null}
                {shown.value === "info" && meta ? <InfoTab meta={meta} /> : null}
                {shown.value === "guide" && instance ? <Checklist inst={instance} /> : null}
              </div>
            </aside>
          </Resizable>
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}

function useRefreshOn(pageId: Id): number {
  const [n, setN] = useState(0);
  useEffect(() => listen("page:changed", (e) => e.id === pageId && setN((x) => x + 1)), [pageId]);
  return n;
}

function OutlineTab({ meta }: { meta: PageMeta }) {
  const [items, setItems] = useState<OutlineItem[] | null>(null);
  const bump = useRefreshOn(meta.id);
  useEffect(() => {
    let live = true;
    api.page
      .outline({ id: meta.id })
      .then((r) => live && setItems(r))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [meta.id, bump]);
  if (!items) return <PanelSkeleton />;
  if (!items.length) {
    return <EmptyState icon={ListTree} title="No headings yet" body="Add headings to this page and they’ll appear here as an outline." className="!py-8" />;
  }
  return (
    <nav aria-label="Outline" className="flex flex-col gap-px">
      {items.map((it) => (
        <button
          key={it.blockId}
          type="button"
          className="emp-outline-item"
          style={{ paddingLeft: 8 + (it.level - 1) * 14, fontWeight: it.level === 1 ? 500 : 400, color: it.level === 1 ? "var(--text-primary)" : undefined }}
          onClick={() => navigate({ t: "page", id: meta.id, blockId: it.blockId }, { replace: true })}
        >
          {it.text || "Untitled heading"}
        </button>
      ))}
    </nav>
  );
}

/** Words and reading time of a document, or of what is selected in it. */
function WordRows({ id }: { id: Id }) {
  const n = usePageCount(id);
  const of = n?.selected ?? n;
  return (
    <>
      <div className="emp-info-row">
        <dt>Words</dt>
        <dd className="tabular" title={of ? `${of.characters.toLocaleString()} characters` : undefined}>
          {!n ? "" : n.selected ? `${n.selected.words.toLocaleString()} of ${n.words.toLocaleString()}` : n.words.toLocaleString()}
        </dd>
      </div>
      <div className="emp-info-row">
        <dt>Reading time</dt>
        <dd className="tabular">{of ? readingTime(of.words) : ""}</dd>
      </div>
    </>
  );
}

function InfoTab({ meta }: { meta: PageMeta }) {
  const bump = useRefreshOn(meta.id);
  const children = useTree((s) => s.children.get(meta.id)?.length ?? 0);
  const kind = meta.kind === "doc" && meta.flags.project ? "Project" : { doc: "Document", database: "Database", sheet: "Spreadsheet", app: "App", dashboard: "Dashboard" }[meta.kind];
  return (
    <div className="flex flex-col gap-6">
      <dl>
        <div className="emp-info-row">
          <dt>Type</dt>
          <dd>{kind}</dd>
        </div>
        <div className="emp-info-row">
          <dt>Created</dt>
          <dd title={formatDateTime(meta.createdAt)}>{formatRelative(meta.createdAt)}</dd>
        </div>
        <div className="emp-info-row">
          <dt>Last edited</dt>
          <dd title={formatDateTime(meta.updatedAt)}>{formatRelative(meta.updatedAt)}</dd>
        </div>
        {meta.kind === "doc" ? <WordRows id={meta.id} /> : null}
        <div className="emp-info-row">
          <dt>Pages inside</dt>
          <dd className="tabular">{children}</dd>
        </div>
        {meta.flags.locked ? (
          <div className="emp-info-row">
            <dt>Editing</dt>
            <dd>Locked</dd>
          </div>
        ) : null}
      </dl>
      <LinkedFrom meta={meta} bump={bump} skeleton={<PanelSkeleton rows={2} />} />
    </div>
  );
}

/**
 * Where each checklist item is done, by app and item id: the tab it opens. An item ticks itself when the work happens
 * (`autoTick` in the manifests), so pressing one goes there. The two that nothing in the app can notice are ticked by
 * hand.
 */
const DONE_IN: Record<string, Record<string, string>> = {
  "money-hq": { import: "transactions", categorize: "transactions", weekly: "transactions", budget: "budget", ef_goal: "plan", subscriptions: "plan" },
  portfolio: { accounts: "holdings", positions: "holdings", targets: "rebalance", rebalance: "rebalance", ips: "ips" },
  "tax-organizer": { status: "estimator", documents: "documents", deduction: "deductions", quarterly: "quarterly" },
  "life-os": { capture: "tasks", inbox: "tasks", project: "lists", review: "review" },
};
const BY_HAND: Record<string, string> = { "tax-organizer": "preparer", "spreadsheet-studio": "checks" };

function Checklist({ inst }: { inst: LifeAppInstance }) {
  const id = lifeAppIdentity(inst.appId);
  const done = inst.checklist.filter((c) => c.done).length;
  const tick = async (itemId: string) => {
    useWorkspace.setState((s) => ({
      lifeapps: s.lifeapps.map((i) => (i.id === inst.id ? { ...i, checklist: i.checklist.map((c) => (c.id === itemId ? { ...c, done: true } : c)) } : i)),
    }));
    try {
      await api.lifeapp.checklistTick({ instanceId: inst.id, itemId });
    } catch (e) {
      notify.fromError(e, "Couldn’t update the checklist");
      void useWorkspace.getState().refreshLifeapps();
    }
  };
  if (!inst.checklist.length) return <p className="text-body-sm text-tertiary">Nothing to set up.</p>;
  return (
    <section aria-label={`${id.name} guide`}>
      <p className="mb-2 text-body-sm text-secondary">{done === inst.checklist.length ? `${id.name} is all set up.` : `${done} of ${inst.checklist.length} done.`}</p>
      <ul className="flex flex-col">
        {inst.checklist.map((c) => {
          const byHand = BY_HAND[inst.appId] === c.id;
          const tab = DONE_IN[inst.appId]?.[c.id] ?? (inst.appId === "habits" ? "checkin" : undefined);
          return (
            <li key={c.id}>
              <button
                type="button"
                role={byHand ? "checkbox" : undefined}
                aria-checked={byHand ? c.done : undefined}
                disabled={c.done && byHand}
                onClick={() => (byHand ? void tick(c.id) : navigate({ t: "app", instanceId: inst.id, tab }))}
                className="emp-guide-item"
                data-done={c.done ? "" : undefined}
              >
                <span className="mark" aria-hidden>
                  {c.done ? <Check size={11} strokeWidth={3} /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  {c.label}
                  {c.done && !byHand ? <span className="sr-only"> (done)</span> : null}
                </span>
                {byHand ? null : <ChevronRight className="go" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PanelSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 px-2 py-1" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} width={`${80 - ((i * 13) % 35)}%`} height={10} />
      ))}
    </div>
  );
}

export default RightPanel;
