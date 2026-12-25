/**
 * Breadcrumbs (§5.11, ALMANAC §4): where you are, in words. Icons stay with the pages themselves (the sidebar, the
 * "…" menu that takes the middle of a trail longer than 4). The current page's crumb opens an inline rename popover
 * (title + icon live in the editor too). An app's tab is not repeated here: its band says which one is open.
 *
 * A trail of one name says what the title right under it says, so it stays out of sight (and out of the keyboard's way)
 * until that title has scrolled away or the sidebar, which marks the place, is hidden: `always`.
 */
import { CalendarDays, ChartLine, ChevronRight, Ellipsis, House, LayoutGrid, Settings, Trash2, Calendar } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { navigate, routePageId, useRoute, type AppRoute } from "@/app/router";
import { api, listen } from "@/backend";
import type { Id, PageMeta } from "@/backend/types";
import { appIndexOf, selectAncestors, useTree, type AppIndex } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { Input } from "@/ui/Input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { PageIcon } from "./PageIcon";
import { lifeAppIdentity } from "./Sidebar/lifeAppIdentity";
import { SECTIONS, resolveTarget } from "@/features/settings/meta";

interface Crumb {
  key: string;
  label: string;
  icon: ReactNode;
  route?: AppRoute;
  meta?: PageMeta;
}

/** Database id + title of the open row page (the route only carries the row id). */
function useRowInfo(rowId: Id | null): { databaseId: Id; title: string } | null {
  const [info, setInfo] = useState<{ id: Id; databaseId: Id; title: string } | null>(null);
  useEffect(() => {
    if (!rowId) return;
    let live = true;
    let dbId: Id | null = null;
    const load = async () => {
      try {
        const r = await api.db.rowGet({ id: rowId });
        dbId = r.databaseId;
        const schema = await api.db.getSchema({ id: r.databaseId });
        const cell = r.row.values[schema.database.primaryPropId];
        const title = cell?.t === "text" && Array.isArray(cell.v) ? cell.v.map((x) => x?.text ?? "").join("") : "";
        if (live) setInfo({ id: rowId, databaseId: r.databaseId, title });
      } catch {
        if (live) setInfo(null);
      }
    };
    void load();
    // Only this row's database can rename the row (its title is the row's own value), and only a change that names
    // the row or does not say which rows changed; a burst of events (a write and the fan-out after it) loads once.
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = listen("db:changed", (e) => {
      if (e.dependent || (dbId && e.databaseId !== dbId) || (e.rowIds && !e.rowIds.includes(rowId))) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => void load(), 120);
    });
    return () => {
      live = false;
      off();
      if (t) clearTimeout(t);
    };
  }, [rowId]);
  return info && info.id === rowId ? info : null;
}

/**
 * A page the tree doesn't hold (a document in Trash opened from the Trash list, ED-23) and the pages above it that
 * are in Trash too (a sub-page of a deleted page reads "Trash / Garden plan / Tomatoes"), read once. Top first; the
 * page itself last.
 */
function useOutsideChain(pageId: Id | null, wanted: boolean): PageMeta[] {
  const [chain, setChain] = useState<PageMeta[]>([]);
  useEffect(() => {
    if (!pageId || !wanted) return;
    let live = true;
    (async () => {
      const out: PageMeta[] = [];
      let id: Id | null = pageId;
      // A handful of levels at most: deeper trashed parents still show the page and its nearest ones.
      for (let depth = 0; id && depth < 6; depth++) {
        const m: PageMeta | undefined = (await api.page.getMeta({ ids: [id] })).find((x) => x.id === id);
        if (!m || (depth > 0 && !m.deletedAt)) break;
        out.unshift(m);
        id = m.parentId && !useTree.getState().byId.has(m.parentId) ? m.parentId : null;
      }
      if (live) setChain(out);
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pageId, wanted]);
  return chain.length && chain[chain.length - 1].id === pageId ? chain : [];
}

/**
 * One crumb per page of the real parent chain (brief §2.3): a project's contents show the project, and an app's
 * pages show the app (by its display name, opening the app) and whatever holds it.
 */
function pageCrumb(m: PageMeta, apps: AppIndex, current: boolean): Crumb {
  const hub = apps.hubs.get(m.id);
  if (hub) {
    const id = lifeAppIdentity(hub.appId);
    const Glyph = id.icon;
    return { key: m.id, label: id.name, icon: <Glyph size={15} className="text-tertiary" aria-hidden />, route: { t: "app", instanceId: hub.instanceId } };
  }
  return { key: m.id, label: m.title || "Untitled", icon: <PageIcon page={m} size={16} />, route: { t: "page", id: m.id }, meta: current ? m : undefined };
}

function useCrumbs(): Crumb[] {
  const route = useRoute();
  const row = useRowInfo(route.t === "row" ? route.id : null);
  const pageId = routePageId(route) ?? (route.t === "row" ? (row?.databaseId ?? null) : null);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  const chain = useTree(
    useShallow((s) => {
      if (!pageId) return [] as PageMeta[];
      const cur = s.byId.get(pageId);
      return cur ? [...selectAncestors(s, pageId), cur] : [];
    }),
  );
  const app = lifeapps.find((i) => route.t === "app" && i.id === route.instanceId);
  // An app's hub can live inside a project (or any page): those come first.
  const appParents = useTree(useShallow((s) => (app ? selectAncestors(s, app.rootPageId) : ([] as PageMeta[]))));
  const outsideChain = useOutsideChain(pageId, !!pageId && !chain.length && route.t === "page");
  const outside = outsideChain[outsideChain.length - 1];

  if (pageId) {
    if (!chain.length) {
      // A page in Trash: "Trash / <title>" (Trash opens the list it was opened from).
      if (outside?.deletedAt)
        return [
          { key: "trash", label: "Trash", icon: <Trash2 size={15} className="text-tertiary" aria-hidden />, route: { t: "trash" } },
          // Trashed pages above it open read-only too; the page itself is the last crumb.
          ...outsideChain.map((m, i): Crumb => ({ key: m.id, label: m.title || "Untitled", icon: <PageIcon page={m} size={16} />, route: i < outsideChain.length - 1 ? { t: "page", id: m.id } : undefined })),
        ];
      return [{ key: "loading", label: "…", icon: null }];
    }
    const pages = chain.map((m, i) => pageCrumb(m, apps, route.t !== "row" && i === chain.length - 1));
    return route.t === "row" ? [...pages, { key: "row", label: row?.title || "Untitled", icon: null }] : pages;
  }
  const ic = (I: typeof House) => <I size={15} className="text-tertiary" aria-hidden />;
  switch (route.t) {
    case "home":
      return [{ key: "home", label: "Home", icon: ic(House) }];
    case "today":
      return [{ key: "today", label: "Today", icon: ic(CalendarDays) }];
    case "calendar":
      return [{ key: "calendar", label: "Calendar", icon: ic(Calendar) }];
    case "trash":
      return [{ key: "trash", label: "Trash", icon: ic(Trash2) }];
    case "markets":
      return [
        { key: "markets", label: "Markets", icon: ic(ChartLine), route: { t: "markets" } },
        ...(route.symbol ? [{ key: route.symbol, label: route.symbol.split(":")[0], icon: null }] : []),
      ];
    case "lifeapps":
      return [{ key: "lifeapps", label: "Apps", icon: ic(LayoutGrid), route: { t: "lifeapps" } }];
    case "settings":
      return [
        { key: "settings", label: "Settings", icon: ic(Settings), route: { t: "settings", section: "general" } },
        // The section's own title. Old section ids, anchored links (`security:integrity`) and bare anchors (`timezone`)
        // resolve the way the dialog does, so the crumb names the section it shows.
        { key: "settings-section", label: SECTIONS.find((x) => x.id === resolveTarget(route.section).section)?.title ?? "General", icon: null },
      ];
    case "app": {
      const id = app ? lifeAppIdentity(app.appId) : null;
      return [
        ...appParents.map((m) => pageCrumb(m, apps, false)),
        {
          key: "app",
          label: id?.name || "App",
          icon: ic(id?.icon ?? LayoutGrid),
          route: { t: "app", instanceId: route.instanceId },
        },
        ...(route.tab?.startsWith("holding:") ? [{ key: route.tab, label: holdingLabel(route.tab), icon: null }] : []),
      ];
    }
    case "row":
      return [{ key: "row", label: row?.title || "…", icon: null }];
    default:
      return [];
  }
}

export function Breadcrumbs({ always }: { always: boolean }) {
  const crumbs = useCrumbs();
  if (!crumbs.length) return null;
  const repeats = !always && crumbs.length === 1;
  const collapse = crumbs.length > 4;
  const visible = collapse ? [crumbs[0], null, ...crumbs.slice(-2)] : crumbs;
  const hidden = collapse ? crumbs.slice(1, -2) : [];
  return (
    <nav className="emp-crumbs no-drag" aria-label="Breadcrumbs" data-repeats={repeats ? "" : undefined} inert={repeats || undefined}>
      {/* Route changes are C0: the trail is simply the new trail, with no slide or stagger. */}
      {visible.map((c, i) => (
          <span key={c?.key ?? "more"} className="emp-crumb-slot">
            {i > 0 ? <ChevronRight className="emp-crumb-sep" size={13} strokeWidth={2} aria-hidden /> : null}
            {c === null ? (
              <Menu>
                <MenuTrigger asChild>
                  <button type="button" className="emp-crumb" aria-label={`${hidden.length} more`}>
                    <Ellipsis size={15} aria-hidden />
                  </button>
                </MenuTrigger>
                <MenuContent>
                  {hidden.map((h) => (
                    <MenuItem key={h.key} icon={h.icon} onSelect={() => h.route && navigate(h.route)}>
                      {h.label}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>
            ) : i === visible.length - 1 && c.meta ? (
              <CurrentCrumb crumb={c} meta={c.meta} />
            ) : (
              <button
                type="button"
                className="emp-crumb"
                aria-current={i === visible.length - 1 ? "page" : undefined}
                onClick={() => c.route && navigate(c.route)}
                disabled={!c.route}
              >
                <span>{c.label}</span>
              </button>
            )}
          </span>
        ))}
    </nav>
  );
}

function CurrentCrumb({ crumb, meta }: { crumb: Crumb; meta: PageMeta }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(meta.title);
  useEffect(() => {
    if (open) setTitle(meta.title);
  }, [open, meta.title]);
  const commit = () => {
    const next = title.trim();
    if (next !== meta.title) void useTree.getState().rename(meta.id, next.slice(0, 1024));
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={(o) => (o ? setOpen(true) : commit())}>
      <PopoverTrigger asChild>
        <button type="button" className="emp-crumb" aria-current="page" aria-label={`${crumb.label}, rename`}>
          <span>{crumb.label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[320px] !p-2" align="start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            commit();
          }}
        >
          <Input
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
            placeholder="Untitled"
            aria-label="Page title"
            icon={<PageIcon page={meta} size={16} />}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
          />
        </form>
      </PopoverContent>
    </Popover>
  );
}

export default Breadcrumbs;

/** A holding page (`holding:<SYMBOL>:<MIC>`, or `holding:<SYMBOL>`) is named by its ticker, as the page itself is. */
function holdingLabel(tab: string): string {
  return tab.slice(8).split(":")[0] || "Holding";
}
