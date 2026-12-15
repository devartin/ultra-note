/**
 * Page actions shared by the sidebar row context menu, its `…` button and the top bar's page menu. One list of
 * descriptors, rendered with either the dropdown or the context-menu parts (same skin, §5.6).
 */
import { Copy, CornerUpLeft, FilePlus2, FileText, FolderInput, FolderKanban, LayoutTemplate, Link, PanelRight, Pencil, Star, StarOff, Trash2 } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { navigate } from "@/app/router";
import { api } from "@/backend";
import type { Id, PageMeta } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { appIndexOf, isAppOwned, useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { setProject } from "@/features/projects/actions";
import { openMoveToProject } from "@/features/projects/dialogs";
import { ContextMenuItem, ContextMenuSeparator } from "@/ui/ContextMenu";
import { MenuItem, MenuSeparator } from "@/ui/Menu";
import type { IconComponent } from "@/ui/Button";

export type PageAction =
  | { kind: "item"; id: string; icon: IconComponent; label: string; shortcut?: string; destructive?: boolean; run: () => void | Promise<void> }
  | { kind: "sep"; id: string };

/**
 * Favourites follow the page tree: a page that leaves it (moved to Trash, deleted) leaves the in-memory favourites too.
 * The backend already drops it from the stored list when the page is trashed; without this the workspace store keeps
 * the stale id, and the next favourite toggle (which writes the whole list) would put it back. Only pages seen leaving
 * the tree count, so a tree that is (re)loading never empties the list.
 */
useTree.subscribe((next, prev) => {
  if (next.byId === prev.byId || next.workspaceId !== prev.workspaceId) return;
  const ws = useWorkspace.getState().workspace;
  if (!ws || ws.id !== next.workspaceId || !ws.favorites.length) return;
  const favorites = ws.favorites.filter((id) => !(prev.byId.has(id) && !next.byId.has(id)));
  if (favorites.length !== ws.favorites.length) useWorkspace.setState({ workspace: { ...ws, favorites } });
});

export function routeForPage(meta: Pick<PageMeta, "id" | "kind">) {
  return { t: "page" as const, id: meta.id };
}

export async function copyPageLink(id: Id): Promise<void> {
  try {
    await navigator.clipboard.writeText(`emp://page/${id}`);
    notify.success("Link copied");
  } catch {
    notify.error("Couldn’t copy the link");
  }
}

export function pageActions(meta: PageMeta, opts: { onRename?: () => void; current?: boolean } = {}): PageAction[] {
  const ws = useWorkspace.getState();
  const fav = ws.isFavorite(meta.id);
  const out: PageAction[] = [];
  if (!opts.current) {
    // Opened once the menu has closed: the menu hands focus back to its trigger, which would dismiss a peek opened earlier.
    out.push({ kind: "item", id: "peek", icon: PanelRight, label: "Open in side peek", shortcut: "shift+enter", run: () => void setTimeout(() => useUi.getState().openPeek(routeForPage(meta)), 60) });
  }
  out.push({
    kind: "item",
    id: "fav",
    icon: fav ? StarOff : Star,
    label: fav ? "Remove from Favorites" : "Add to Favorites",
    run: () => ws.toggleFavorite(meta.id),
  });
  out.push({ kind: "sep", id: "s1" });
  if (meta.kind === "doc" || meta.kind === "dashboard") {
    out.push({
      kind: "item",
      id: "child",
      icon: FilePlus2,
      label: "New sub-page",
      run: async () => {
        const child = await useTree.getState().createPage({ parentId: meta.id });
        navigate({ t: "page", id: child.id });
      },
    });
  }
  if (opts.onRename) out.push({ kind: "item", id: "rename", icon: Pencil, label: "Rename", shortcut: "f2", run: opts.onRename });
  const appsIdx = appIndexOf(ws.lifeapps);
  // Documents, databases and spreadsheets duplicate with everything inside them; an app's hub can't (one per app).
  if (!appsIdx.hubs.has(meta.id)) {
    out.push({
      kind: "item",
      id: "dup",
      icon: Copy,
      label: "Duplicate",
      run: async () => {
        const copy = await useTree.getState().duplicate(meta.id, true);
        if (copy) {
          useTree.getState().reveal(copy.id);
          notify.success(`Duplicated “${meta.title || "Untitled"}”`);
        }
      },
    });
  }
  // Templates (New → From a template…): any document can become one, and back.
  if (meta.kind === "doc" && !isAppOwned(meta, appsIdx) && !appsIdx.hubs.has(meta.id)) {
    const on = !!meta.flags.template;
    out.push({
      kind: "item",
      id: "template",
      icon: on ? FileText : LayoutTemplate,
      label: on ? "Stop using as template" : "Use as template",
      run: async () => {
        try {
          const next = await api.page.setTemplate({ id: meta.id, template: !on });
          useTree.getState().upsert([next]);
          if (on) notify.success(`“${meta.title || "Untitled"}” is a document again`);
          else notify.success(`“${meta.title || "Untitled"}” is now a template`, { description: "Start a page from it with New, From a template…" });
        } catch (e) {
          notify.fromError(e, "Couldn’t change the template");
        }
      },
    });
  }
  out.push({ kind: "item", id: "link", icon: Link, label: "Copy link", shortcut: opts.current ? "mod+l" : undefined, run: () => copyPageLink(meta.id) });
  if (meta.parentId) {
    out.push({
      kind: "item",
      id: "root",
      icon: CornerUpLeft,
      label: "Move to top level",
      run: () => useTree.getState().move(meta.id, null),
    });
  }
  // Projects (brief §2.2): any document can become a project and back; any page can move into one. Not a page an app
  // generated (it is reached from the app, which moves as one row) and not a template; an app's hub moves but stays an app.
  const apps = appIndexOf(ws.lifeapps);
  if (!isAppOwned(meta, apps) && !meta.flags.template) {
    if (meta.kind === "doc" && !apps.hubs.has(meta.id)) {
      out.push(
        meta.flags.project
          ? { kind: "item", id: "project-off", icon: FileText, label: "Turn back into a document", run: () => setProject(meta, false) }
          : { kind: "item", id: "project-on", icon: FolderKanban, label: "Turn into project", run: () => setProject(meta, true) },
      );
    }
    out.push({ kind: "item", id: "move-project", icon: FolderInput, label: "Move to project…", run: () => openMoveToProject(meta.id) });
  }
  out.push({ kind: "sep", id: "s2" });
  out.push({
    kind: "item",
    id: "trash",
    icon: Trash2,
    label: "Move to Trash",
    shortcut: "delete",
    destructive: true,
    run: async () => {
      const parent = meta.parentId;
      await useTree.getState().trash([meta.id]);
      if (opts.current) navigate(parent ? { t: "page", id: parent } : { t: "home" }, { replace: true });
    },
  });
  return out;
}

type ItemComp = ComponentType<{ icon?: IconComponent | ReactNode; children: ReactNode; shortcut?: string; destructive?: boolean; onSelect?: (e: Event) => void }>;

function render(actions: PageAction[], Item: ItemComp, Sep: ComponentType) {
  return actions.map((a, i) => {
    if (a.kind === "sep") {
      if (i === 0 || i === actions.length - 1 || actions[i - 1]?.kind === "sep") return null;
      return <Sep key={a.id} />;
    }
    return (
      <Item key={a.id} icon={a.icon} shortcut={a.shortcut} destructive={a.destructive} onSelect={() => void Promise.resolve(a.run()).catch((e) => notify.fromError(e))}>
        {a.label}
      </Item>
    );
  });
}

export function PageMenuItems({ actions }: { actions: PageAction[] }) {
  return <>{render(actions, MenuItem as ItemComp, MenuSeparator)}</>;
}

export function PageContextItems({ actions }: { actions: PageAction[] }) {
  return <>{render(actions, ContextMenuItem as ItemComp, ContextMenuSeparator)}</>;
}
