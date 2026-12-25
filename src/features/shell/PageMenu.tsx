/**
 * Page actions shared by the sidebar row context menu, its `…` button and the top bar's page menu. One list of
 * descriptors, rendered with either the dropdown or the context-menu parts (same skin, §5.6).
 */
import { Copy, FilePlus2, FileText, FolderInput, FolderKanban, History, LayoutTemplate, Link, PanelRight, Pencil, Replace, Star, StarOff, Trash2 } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { navigate } from "@/app/router";
import { api } from "@/backend";
import type { Id, PageMeta } from "@/backend/types";
import { isMac } from "@/lib/platform";
import { notify } from "@/stores/toasts";
import { appIndexOf, isAppOwned, useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { setProject } from "@/features/projects/actions";
import { openMoveToProject } from "@/features/projects/dialogs";
import { ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/ui/ContextMenu";
import { MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger } from "@/ui/Menu";
import { openDeletedRows } from "./trashActions";
import type { IconComponent } from "@/ui/Button";

export type PageAction =
  | PageItem
  /** One row that opens a short list of its own. */
  | { kind: "sub"; id: string; icon: IconComponent; label: string; items: PageItem[] }
  | { kind: "sep"; id: string };

export interface PageItem {
  kind: "item";
  id: string;
  icon: IconComponent;
  label: string;
  shortcut?: string;
  destructive?: boolean;
  run: () => void | Promise<void>;
}

/** The action `id`, wherever it stands in the menu. */
export function findAction(actions: readonly PageAction[], id: string): PageItem | undefined {
  for (const a of actions) {
    if (a.kind === "item" && a.id === id) return a;
    const inside = a.kind === "sub" ? a.items.find((i) => i.id === id) : undefined;
    if (inside) return inside;
  }
  return undefined;
}

export function routeForPage(meta: Pick<PageMeta, "id" | "kind">) {
  return { t: "page" as const, id: meta.id };
}

/** Copies the page's link (`blockId`: to one block). It opens in Ultranote only, so the toast says where to paste it. */
export async function copyPageLink(id: Id, blockId?: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(`emp://page/${id}${blockId ? `#${blockId}` : ""}`);
    notify.success("Link copied", { description: "Paste it into any Ultranote page" });
  } catch {
    notify.error("Couldn’t copy the link");
  }
}

export function pageActions(meta: PageMeta, opts: { onRename?: () => void; current?: boolean; trashKey?: boolean } = {}): PageAction[] {
  const ws = useWorkspace.getState();
  const fav = ws.isFavorite(meta.id);
  const out: PageAction[] = [];
  if (!opts.current) {
    // Opened once the menu has closed: the menu hands focus back to its trigger, which would dismiss a peek opened earlier.
    out.push({ kind: "item", id: "peek", icon: PanelRight, label: "Open at the side", shortcut: "shift+enter", run: () => void setTimeout(() => useUi.getState().openPeek(routeForPage(meta)), 60) });
  }
  if (opts.onRename) out.push({ kind: "item", id: "rename", icon: Pencil, label: "Rename", shortcut: "f2", run: opts.onRename });
  out.push({
    kind: "item",
    id: "fav",
    icon: fav ? StarOff : Star,
    label: fav ? "Remove from Favorites" : "Add to Favorites",
    run: () => ws.toggleFavorite(meta.id),
  });
  out.push({ kind: "item", id: "link", icon: Link, label: "Copy link", shortcut: opts.current ? "mod+l" : undefined, run: () => copyPageLink(meta.id) });
  out.push({ kind: "sep", id: "s1" });
  if (meta.kind === "doc" || meta.kind === "dashboard") {
    out.push({
      kind: "item",
      id: "child",
      icon: FilePlus2,
      label: "New page inside",
      run: async () => {
        const child = await useTree.getState().createPage({ parentId: meta.id });
        navigate({ t: "page", id: child.id });
      },
    });
  }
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
  // Projects (brief §2.2): any page can move, into a project or inside a document, and back out; not a page an app
  // generated (it is reached from the app, which moves as one row) and not a template. An app's hub stays an app, so it
  // moves only into projects.
  const hub = appsIdx.hubs.has(meta.id);
  const movable = !isAppOwned(meta, appsIdx) && !meta.flags.template;
  if (movable) out.push({ kind: "item", id: "move", icon: FolderInput, label: hub ? "Move to project…" : "Move to…", run: () => openMoveToProject(meta.id) });
  // What a document can become is one row; what a project or template goes back to is a plain one.
  if (meta.kind === "doc" && !hub && !isAppOwned(meta, appsIdx)) {
    const title = meta.title || "Untitled";
    const setTemplate = async (template: boolean) => {
      try {
        const next = await api.page.setTemplate({ id: meta.id, template });
        useTree.getState().upsert([next]);
        if (template) notify.success(`“${title}” is now a template`, { description: "Start a page from it with New, From a template…" });
        else notify.success(`“${title}” is a document again`);
      } catch (e) {
        notify.fromError(e, "Couldn’t change the template");
      }
    };
    if (meta.flags.template) out.push({ kind: "item", id: "template", icon: FileText, label: "Stop using as template", run: () => setTemplate(false) });
    else if (meta.flags.project) out.push({ kind: "item", id: "project-off", icon: FileText, label: "Turn back into a document", run: () => setProject(meta, false) });
    else
      out.push({
        kind: "sub",
        id: "turn",
        icon: Replace,
        label: "Turn into",
        items: [
          { kind: "item", id: "project-on", icon: FolderKanban, label: "Project", run: () => setProject(meta, true) },
          { kind: "item", id: "template", icon: LayoutTemplate, label: "Template", run: () => setTemplate(true) },
        ],
      });
  }
  if (meta.kind === "database") {
    out.push({ kind: "item", id: "deleted-rows", icon: History, label: "Deleted rows", run: () => openDeletedRows(meta.id, meta.title) });
  }
  out.push({ kind: "sep", id: "s2" });
  out.push({
    kind: "item",
    id: "trash",
    icon: Trash2,
    label: "Move to Trash",
    // Only where the key works: on a focused sidebar row (PageTree isTrashKey).
    shortcut: opts.trashKey ? (isMac ? "mod+backspace" : "delete") : undefined,
    destructive: true,
    run: async () => {
      const parent = meta.parentId;
      await useTree.getState().trash([meta.id]);
      if (opts.current && !useTree.getState().byId.has(meta.id)) navigate(parent ? { t: "page", id: parent } : { t: "home" }, { replace: true });
    },
  });
  return out;
}

type ItemComp = ComponentType<{ icon?: IconComponent | ReactNode; children: ReactNode; shortcut?: string; destructive?: boolean; onSelect?: (e: Event) => void }>;

interface Parts {
  Item: ItemComp;
  Sep: ComponentType;
  Sub: ComponentType<{ children?: ReactNode }>;
  SubTrigger: ComponentType<{ icon?: IconComponent | ReactNode; children: ReactNode }>;
  SubContent: ComponentType<{ children: ReactNode }>;
}

function render(actions: readonly PageAction[], p: Parts): ReactNode {
  return actions.map((a, i) => {
    if (a.kind === "sep") {
      if (i === 0 || i === actions.length - 1 || actions[i - 1]?.kind === "sep") return null;
      return <p.Sep key={a.id} />;
    }
    if (a.kind === "sub")
      return (
        <p.Sub key={a.id}>
          <p.SubTrigger icon={a.icon}>{a.label}</p.SubTrigger>
          <p.SubContent>{render(a.items, p)}</p.SubContent>
        </p.Sub>
      );
    return (
      <p.Item key={a.id} icon={a.icon} shortcut={a.shortcut} destructive={a.destructive} onSelect={() => void Promise.resolve(a.run()).catch((e) => notify.fromError(e))}>
        {a.label}
      </p.Item>
    );
  });
}

const MENU: Parts = { Item: MenuItem as ItemComp, Sep: MenuSeparator, Sub: MenuSub, SubTrigger: MenuSubTrigger as Parts["SubTrigger"], SubContent: MenuSubContent as Parts["SubContent"] };
const CONTEXT: Parts = { Item: ContextMenuItem as ItemComp, Sep: ContextMenuSeparator, Sub: ContextMenuSub, SubTrigger: ContextMenuSubTrigger as Parts["SubTrigger"], SubContent: ContextMenuSubContent as Parts["SubContent"] };

export function PageMenuItems({ actions }: { actions: readonly PageAction[] }) {
  return <>{render(actions, MENU)}</>;
}

export function PageContextItems({ actions }: { actions: readonly PageAction[] }) {
  return <>{render(actions, CONTEXT)}</>;
}
