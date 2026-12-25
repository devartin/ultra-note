/**
 * Project view (brief §2.2): a `page` route whose meta has `flags.project`. The page's own header (icon and title,
 * editable as on any document) comes first, then **Contents**: what is inside in a few words, an **Add** key, and one list
 * (icon, title, last edited; a click opens). Documents, then spreadsheets, databases and apps; only a long list gets a
 * head for each kind. Below them the project's notes in the normal editor. An empty project shows one sentence and the four add buttons.
 *
 * With the Tasks app, a project has tasks of its own (ProjectTasks.tsx): they stand first, once there is one.
 *
 * The notes are the ordinary `PageView`; the contents render through a portal into a slot placed between the page
 * header and the editor column, so the title, icon, cover, history and autosave stay exactly the document's.
 */
import { AppWindow, CircleCheck, Database, Ellipsis, FileText, FolderInput, Plus, Sheet } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { entry, Waiting } from "@/app/entry";
import { navigate, type AppRoute } from "@/app/router";
import { preloadRoute } from "@/app/routes";
import type { Id, PageMeta } from "@/backend/types";
import PageView from "@/features/editor/PageView";
import { PageIcon } from "@/features/shell/PageIcon";
import { PageMenuItems, pageActions, routeForPage, type PageAction } from "@/features/shell/PageMenu";
import { hubActions } from "@/features/shell/Sidebar/hubActions";
import { lifeAppIdentity } from "@/features/shell/Sidebar/lifeAppIdentity";
import { useLifeOsLists } from "@/features/lifeapps/views";
import { dayText, formatRelative } from "@/lib/dates";
import { appIndexOf, isProject, isTreeVisible, useTree, type AppHub } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { createInProject } from "./actions";
import { loadAppCatalog } from "./catalog";
import { openAddApp, openMoveHere } from "./dialogs";
import { ensureList, followName, linkOf } from "./projectList";
import { onProjectRequest } from "./request";
import { CONTENT_GROUPS, contentsSummary, type ContentGroup } from "./summary";
import "./projects.css";

export interface ProjectPageProps {
  pageId: Id;
  blockId?: string;
}

export default function ProjectPage({ pageId, blockId }: ProjectPageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const slot = useContentsSlot(hostRef, pageId);
  // "Add an app…" opens with its list: fetch the catalogue while the project is on screen.
  useEffect(() => {
    void loadAppCatalog().catch(() => undefined);
  }, []);
  return (
    <div ref={hostRef} className="emp-project" data-project-id={pageId}>
      <PageView pageId={pageId} blockId={blockId} />
      {slot ? createPortal(<ProjectContents projectId={pageId} />, slot) : null}
    </div>
  );
}

/**
 * A slot element between the document's header and its editor column (`.emp-page-body`), kept in place while the
 * page view re-renders or reloads. Removed on unmount.
 */
function useContentsSlot(hostRef: RefObject<HTMLDivElement | null>, pageId: Id): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const el = document.createElement("div");
    el.className = "emp-page-column emp-project-slot";
    const place = () => {
      const body = host.querySelector<HTMLElement>(".emp-page-body");
      if (!body?.parentElement) {
        if (el.isConnected) el.remove();
        setSlot(null);
        return;
      }
      if (el.nextElementSibling !== body) body.parentElement.insertBefore(el, body);
      setSlot(el);
    };
    // Watch only the page view's root and its direct children (not the editor's subtree, which changes on every
    // keystroke): the column appears when the page has loaded and goes when it reloads.
    let root: Element | null = null;
    const mo = new MutationObserver(() => {
      const next = host.firstElementChild;
      if (next !== root) {
        root = next;
        if (root) mo.observe(root, { childList: true });
      }
      place();
    });
    mo.observe(host, { childList: true });
    root = host.firstElementChild;
    if (root) mo.observe(root, { childList: true });
    place();
    return () => {
      mo.disconnect();
      el.remove();
    };
  }, [hostRef, pageId]);
  return slot;
}

type Group = Exclude<ContentGroup, "tasks">;
const GROUPS = CONTENT_GROUPS.filter((g): g is typeof g & { id: Group } => g.id !== "tasks");
/** The rows and the field of the Tasks app come with their own chunk, only where a project has tasks. */
const Tasks = entry(() => import("./ProjectTasks"));

/** A project's tasks: its list in the Tasks app, which is made with the first of them. */
function useProjectTasks(projectId: Id, title: string) {
  const app = useWorkspace((s) => s.lifeapps.find((i) => i.appId === "life-os" && !i.detached));
  const { lists, refresh } = useLifeOsLists(app?.id);
  const [link, setLink] = useState<Awaited<ReturnType<typeof linkOf>>>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    setLink(null);
    setAdding(false);
    let live = true;
    if (app) void linkOf(projectId).then((l) => live && setLink(l));
    return () => {
      live = false;
    };
  }, [projectId, app?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onProjectRequest(projectId, () => setAdding(true)), [projectId]);
  const list = (link && lists?.find((l) => l.id === link.listId)) ?? null;
  const appId = app?.id;
  useEffect(() => {
    if (!appId || !link || !list) return;
    // Typing a title saves it letter by letter: the list follows once it rests.
    const t = window.setTimeout(() => void followName(appId, projectId, title, link, list).then((l) => l !== link && setLink(l)).catch(() => undefined), 1_000);
    return () => window.clearTimeout(t);
  }, [appId, projectId, title, link, list]);
  const ensure = async (): Promise<Id> => {
    if (!appId) throw new Error("Add the Tasks app first");
    const id = await ensureList(appId, projectId, title, lists ?? []);
    setLink(await linkOf(projectId));
    refresh();
    return id;
  };
  return { appId, lists, list, ensure, adding, setAdding, shown: !!appId && (adding || !!list?.total) };
}
/** From this many things inside, each kind stands under a head of its own; fewer read better as one list. */
const LONG = 9;

interface Item {
  meta: PageMeta;
  hub?: AppHub;
}

function groupOf(item: Item): Group {
  if (item.hub) return "apps";
  if (item.meta.kind === "sheet") return "sheets";
  if (item.meta.kind === "database") return "databases";
  return "documents";
}

function ProjectContents({ projectId }: { projectId: Id }) {
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  const project = useTree((s) => s.byId.get(projectId));
  const kids = useTree(
    useShallow((s) =>
      (s.children.get(projectId) ?? [])
        .map((id) => s.byId.get(id))
        .filter((m): m is PageMeta => !!m && isTreeVisible(m)),
    ),
  );
  const groups = useMemo(() => {
    const out: Record<Group, Item[]> = { documents: [], sheets: [], databases: [], apps: [] };
    for (const meta of kids) {
      const item: Item = { meta, hub: apps.hubs.get(meta.id) };
      out[groupOf(item)].push(item);
    }
    return out;
  }, [kids, apps]);
  const tasks = useProjectTasks(projectId, project?.title ?? "");
  if (!project || !isProject(project)) return null;
  const counts = { tasks: tasks.list ? tasks.list.total - tasks.list.done : 0, documents: groups.documents.length, sheets: groups.sheets.length, databases: groups.databases.length, apps: groups.apps.length };
  const deadline = tasks.list?.deadline && tasks.list.done < tasks.list.total ? `due ${dayText(`${tasks.list.deadline}T12:00:00`, { month: "short", day: "numeric", ...(tasks.list.deadline.slice(0, 4) !== String(new Date().getFullYear()) ? { year: "numeric" as const } : {}) })}` : "";
  const summary = [contentsSummary(counts), deadline].filter(Boolean).join(" · ");
  const empty = !summary && !tasks.shown;
  const addTask = tasks.appId ? () => tasks.setAdding(true) : undefined;
  const heads = kids.length >= LONG;

  return (
    <section className="emp-project-contents" aria-label="Contents" data-empty={empty ? "" : undefined}>
      {empty ? (
        <div className="emp-project-empty">
          <p>Nothing in this project yet. Add a document, {addTask ? "a task, " : ""}a spreadsheet, a database or an app to keep the work together.</p>
          <div className="emp-project-empty-actions">
            <Button size="sm" variant="secondary" icon={FileText} onClick={() => void createInProject(projectId, "doc")}>
              New document
            </Button>
            {addTask ? (
              <Button size="sm" variant="secondary" icon={CircleCheck} onClick={addTask}>
                Add a task
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" icon={Sheet} onClick={() => void createInProject(projectId, "sheet")}>
              New spreadsheet
            </Button>
            <Button size="sm" variant="secondary" icon={Database} onClick={() => void createInProject(projectId, "database")}>
              New database
            </Button>
            <Button size="sm" variant="secondary" icon={AppWindow} onClick={() => openAddApp(projectId)}>
              Add an app…
            </Button>
          </div>
          <Button className="emp-project-empty-move" size="sm" variant="link" icon={FolderInput} onClick={() => openMoveHere(projectId)}>
            Move an existing page here…
          </Button>
        </div>
      ) : (
        <>
          <div className="emp-project-head">
            <h2>Contents</h2>
            <span className="emp-project-summary" data-testid="project-summary">
              {summary}
            </span>
            <AddMenu projectId={projectId} onTask={addTask} />
          </div>
          {tasks.shown && tasks.appId ? (
            <Waiting.Provider value={null}>
              <Tasks.C instanceId={tasks.appId} title={project.title} lists={tasks.lists} list={tasks.list} ensure={tasks.ensure} adding={tasks.adding} onAdd={() => tasks.setAdding(true)} heads={heads} />
            </Waiting.Provider>
          ) : null}
          {GROUPS.map((g) =>
            groups[g.id].length ? (
              <div key={g.id} className="emp-project-group" data-group={g.id} data-head={heads ? "" : undefined}>
                <h3 className={heads ? undefined : "sr-only"}>
                  {g.title}
                  {heads ? <span className="count">{groups[g.id].length}</span> : null}
                </h3>
                <ul>
                  {groups[g.id].map((item) => (
                    <ContentRow key={item.meta.id} item={item} />
                  ))}
                </ul>
              </div>
            ) : null,
          )}
          <h2 className="emp-project-notes-head">Notes</h2>
        </>
      )}
    </section>
  );
}

function AddMenu({ projectId, onTask }: { projectId: Id; onTask?: () => void }) {
  /** "Task" gives the caret to the field: the closing menu must not hand the focus back to its button. */
  const [toField, setToField] = useState(false);
  return (
    <Menu onOpenChange={(open) => open && setToField(false)}>
      <MenuTrigger asChild>
        <Button size="sm" variant="secondary" icon={Plus} className="emp-project-add">
          Add
        </Button>
      </MenuTrigger>
      <MenuContent align="end" width={272} noReturnFocus={toField}>
        {onTask ? (
          <MenuItem icon={CircleCheck} onSelect={() => {
            setToField(true);
            window.setTimeout(onTask, 60);
          }}>
            Task
          </MenuItem>
        ) : null}
        <MenuItem icon={FileText} onSelect={() => void createInProject(projectId, "doc")}>
          New document
        </MenuItem>
        <MenuItem icon={Sheet} onSelect={() => void createInProject(projectId, "sheet")}>
          New spreadsheet
        </MenuItem>
        <MenuItem icon={Database} onSelect={() => void createInProject(projectId, "database")}>
          New database
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={AppWindow} onSelect={() => openAddApp(projectId)}>
          Add an app…
        </MenuItem>
        <MenuItem icon={FolderInput} onSelect={() => openMoveHere(projectId)}>
          Move an existing page here…
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function ContentRow({ item }: { item: Item }) {
  const { meta, hub } = item;
  const [menuOpen, setMenuOpen] = useState(false);
  const app = hub ? lifeAppIdentity(hub.appId) : null;
  const title = app ? app.name : meta.title || "Untitled";
  const route: AppRoute = hub ? { t: "app", instanceId: hub.instanceId } : routeForPage(meta);
  const Glyph: ComponentType<{ "aria-hidden"?: boolean }> | null = app ? app.icon : null;
  const actions = (): PageAction[] => (hub ? hubActions(meta, hub) : pageActions(meta));
  return (
    <li className="emp-project-row" data-id={meta.id} data-menu-open={menuOpen ? "" : undefined}>
      <button type="button" className="emp-project-open" onClick={() => navigate(route)} onPointerEnter={() => preloadRoute(route)}>
        <span className="glyph">{Glyph ? <Glyph aria-hidden /> : <PageIcon page={meta} size={16} />}</span>
        <span className="title">{title}</span>
        {hub ? null : <span className="edited">Edited {formatRelative(Math.min(meta.updatedAt, Date.now()))}</span>}
      </button>
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <MenuTrigger asChild>
          <button type="button" className="emp-project-more" aria-label={`Actions for ${title}`}>
            <Ellipsis aria-hidden />
          </button>
        </MenuTrigger>
        {menuOpen ? (
          <MenuContent align="end" width={264}>
            <PageMenuItems actions={actions()} />
          </MenuContent>
        ) : null}
      </Menu>
    </li>
  );
}
