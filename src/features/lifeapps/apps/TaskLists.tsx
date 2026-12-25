/**
 * Tasks › Lists: every list on one line, the ones that need something first, with its next task and how far it is; and
 * one list opened on its tasks (tab `list:<id>`): what it is for, a field that files what you type in it, its open tasks
 * and the finished ones. A list's menu (the "…", or right-click) opens it, shows its details, puts it away or deletes it.
 */
import { ArrowLeft, CircleDot, FolderKanban, FolderOpen, MoreHorizontal, PanelRight, Trash2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { api } from "@/backend";
import type { CellValue, Id, LifeOsList, RowDTO } from "@/backend/types";
import { navigate } from "@/app/router";
import { cn } from "@/lib/cn";
import { projectOfList } from "@/features/projects/projectList";
import { PageIcon } from "@/features/shell/PageIcon";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { undoable } from "@/stores/undo";
import { Button } from "@/ui/Button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "@/ui/ContextMenu";
import { Caret, Collapse } from "@/ui/Disclosure";
import { EmptyState } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { useScreenKeys } from "@/ui/lists/useScreenKeys";
import { Progress } from "@/ui/Progress";
import { Skeleton } from "@/ui/Skeleton";
import { optionFor, write } from "../cells";
import type { AppDb } from "../data";
import { QuickField } from "../QuickField";
import { byWhen, dayLabel, lateLabel, listQuery, statusCell } from "../tasks";
import { isActive } from "./sentences";
import { addRow } from "../undoRows";
import { TaskQuickAdd } from "./TaskQuickAdd";
import { TaskRows, type Added } from "./TaskRows";

function NewList({ db, onClose }: { db: AppDb; onClose?: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const title = name.trim();
    const nameProp = db.p("project.name");
    if (!title || !nameProp || busy) return;
    setBusy(true);
    try {
      const values: Record<Id, CellValue> = { [nameProp.id]: write.text(title) };
      const st = db.p("project.status");
      const active = optionFor(st, "active");
      if (st && active) values[st.id] = statusCell(st, active);
      await addRow(db.id, values, "Add list", { toast: `${title} added` });
      setName("");
    } catch (e) {
      notify.fromError(e, "Couldn’t add the list");
    } finally {
      setBusy(false);
    }
  };
  return (
    <QuickField
      id="lo-newlist"
      value={name}
      onChange={setName}
      onSubmit={() => void add()}
      onLeave={onClose}
      busy={busy}
      land
      placeholder="Name of the list, like Plan the move"
      label="New list"
      ready={!!name.trim()}
      help={null}
    />
  );
}

const daysTo = (day: string, today: string) => Math.round((new Date(`${day}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / 86_400_000);
/** A deadline is news from two weeks before it. */
const NEAR = 14;
const progress = (l: LifeOsList) => (l.total ? `${l.done} of ${l.total} done` : "No tasks yet");

/** Late, then without a next task, then the nearest deadline, then by name. */
function byNeed(today: string) {
  const rank = (l: LifeOsList) => (l.deadline && l.deadline < today ? 0 : !l.next && l.done < Math.max(1, l.total) ? 1 : 2);
  return (a: LifeOsList, b: LifeOsList) => rank(a) - rank(b) || (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || a.name.localeCompare(b.name);
}

function ListRow({ l, today, onOpen, keys }: { l: LifeOsList; today: string; onOpen: () => void; keys: object }) {
  const left = l.deadline ? daysTo(l.deadline, today) : null;
  const near = isActive(l) && left !== null && left <= NEAR;
  const more = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
  };
  return (
    <li className="lo-list" data-list={l.id}>
      <button type="button" className="lo-list-open" {...keys} onClick={onOpen}>
        <PageIcon icon={l.icon} kind="doc" size={16} />
        <span className="lo-list-name truncate">{l.name || "Untitled"}</span>
        {isActive(l) ? (
          <span className={cn("lo-list-next truncate", !l.next && l.done < Math.max(1, l.total) && "is-missing")}>{l.next ? l.next.title : l.total && l.done >= l.total ? "All done" : "No next task"}</span>
        ) : (
          <span className="lo-list-next truncate" />
        )}
        <span className="lo-list-end tabular" title={left === null ? progress(l) : `${progress(l)}, deadline ${dayLabel(l.deadline!, today)}`}>
          {!isActive(l) ? (
            l.status?.name
          ) : near ? (
            <span className={cn(left! < 0 && "lo-due-over")}>{left! < 0 ? lateLabel(l.deadline!, today) : left === 0 ? "Due today" : `${left} ${left === 1 ? "day" : "days"} left`}</span>
          ) : (
            <Progress value={l.total ? l.done / l.total : 0} size={4} color="var(--text-tertiary)" className="w-16" aria-label={progress(l)} />
          )}
        </span>
      </button>
      <IconButton size="xs" icon={MoreHorizontal} label={`Options for ${l.name || "Untitled"}`} aria-haspopup="menu" className="lo-more" tabIndex={-1} onClick={more} />
    </li>
  );
}

/** One menu for every list drawn inside it (`data-list`): open, details, put away, delete. */
function ListMenu({ lists, db, onOpen, children }: { lists: LifeOsList[]; db: AppDb | undefined; onOpen: (id: Id) => void; children: ReactNode }) {
  const [id, setId] = useState<Id | null>(null);
  /** The project this list is the tasks of. */
  const [project, setProject] = useState<Id | null>(null);
  const l = lists.find((x) => x.id === id);
  const status = db?.p("project.status");
  const options = (status?.config.options as { id: Id; name: string }[] | undefined) ?? [];
  const setStatus = async (to: Id) => {
    if (!l || !status) return;
    const put = async (v: Id | null) => {
      await api.db.rowsUpdate({ updates: [{ id: l.id, values: { [status.id]: statusCell(status, v) } }] });
    };
    const before = l.status?.id ?? null;
    try {
      await undoable({ label: "Change list", do: () => put(to), undo: () => put(before) }, { toast: `${l.name || "List"}: ${options.find((o) => o.id === to)?.name ?? ""}` });
    } catch (e) {
      notify.fromError(e, "Couldn’t change the list");
    }
  };
  const remove = async () => {
    if (!l) return;
    const ids = [l.id];
    try {
      await undoable({ label: "Delete list", do: async () => void (await api.db.rowsDelete({ ids })), undo: async () => void (await api.db.rowsRestore({ ids })) }, { toast: `${l.name || "List"} deleted. Its tasks stay.` });
    } catch (e) {
      notify.fromError(e, "Couldn’t delete the list");
    }
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => {
          const el = (e.target as Element).closest<HTMLElement>("[data-list]");
          if (!el?.dataset.list) return e.preventDefault();
          const list = el.dataset.list;
          setId(list);
          setProject(null);
          void projectOfList(list).then(setProject);
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent width={200}>
        {l ? (
          <>
            <ContextMenuItem icon={FolderOpen} onSelect={() => onOpen(l.id)}>
              Open
            </ContextMenuItem>
            <ContextMenuItem icon={PanelRight} onSelect={() => useUi.getState().openPeek({ t: "row", id: l.id })}>
              Details
            </ContextMenuItem>
            {project ? (
              <ContextMenuItem icon={FolderKanban} onSelect={() => navigate({ t: "page", id: project })}>
                Open project
              </ContextMenuItem>
            ) : null}
            {options.length ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger icon={CircleDot}>Status</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  <ContextMenuRadioGroup value={l.status?.id ?? ""} onValueChange={(v) => void setStatus(v)}>
                    {options.map((o) => (
                      <ContextMenuRadioItem key={o.id} value={o.id}>
                        {o.name}
                      </ContextMenuRadioItem>
                    ))}
                  </ContextMenuRadioGroup>
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : null}
            <ContextMenuSeparator />
            <ContextMenuItem icon={Trash2} destructive onSelect={() => void remove()}>
              Delete
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export interface TaskListsProps {
  instanceId: Id;
  db: AppDb | undefined;
  lists: LifeOsList[] | null;
  today: string;
  /** The New list field is open. */
  naming: boolean;
  onNaming: (on: boolean) => void;
}

/** Opened by hand, once a session. */
let awayOpen = false;

export function ListsTab({ instanceId, db, lists, today, naming, onNaming }: TaskListsProps) {
  const open = (id: Id) => navigate({ t: "app", instanceId, tab: `list:${id}` });
  const [showAway, setShowAway] = useState(awayOpen);
  const active = useMemo(() => (lists ?? []).filter(isActive).sort(byNeed(today)), [lists, today]);
  const away = useMemo(() => (lists ?? []).filter((l) => !isActive(l)), [lists]);
  useScreenKeys({ n: () => onNaming(true) });
  const rows = useRowKeys({ ids: [...active, ...(showAway ? away : [])].map((l) => l.id), onOpen: open });
  if (!lists || !db)
    return (
      <div data-route-busy="">
        <Skeleton height={240} radius={8} />
      </div>
    );
  const row = (l: LifeOsList) => <ListRow key={l.id} l={l} today={today} onOpen={() => open(l.id)} keys={rows.row(l.id)} />;
  return (
    <div className="la-main">
      {naming || !lists.length ? <NewList db={db} onClose={lists.length ? () => onNaming(false) : undefined} /> : null}
      {!lists.length ? <p className="lo-none">A list groups tasks that lead to one result, like Plan the move.</p> : null}
      <ListMenu lists={lists} db={db} onOpen={open}>
        <div>
          <div {...rows.list}>
            <ul className="lo-lists" aria-label="Lists">
              {active.map(row)}
            </ul>
            {away.length ? (
              <section className="lo-away">
                <button
                  type="button"
                  className="lo-fold"
                  aria-expanded={showAway}
                  onClick={() => {
                    awayOpen = !showAway;
                    setShowAway(awayOpen);
                  }}
                >
                  <Caret open={showAway} /> Not active <span className="lo-lane-n tabular">{away.length}</span>
                </button>
                <Collapse open={showAway}>
                  <ul className="lo-lists">{away.map(row)}</ul>
                </Collapse>
              </section>
            ) : null}
          </div>
        </div>
      </ListMenu>
    </div>
  );
}

export interface ListViewProps {
  instanceId: Id;
  listId: Id;
  tasksDb: AppDb | undefined;
  lists: LifeOsList[] | null;
  today: string;
  onTick: (row: RowDTO, done: boolean, db: AppDb, list: string | null) => void;
  holdUntil: RefObject<number>;
  onSettled: () => void;
}

/** One list, opened: its tasks. The list's own properties (area, outcome, deadline, notes) are behind Details. */
export function ListView({ instanceId, listId, tasksDb, lists, today, onTick, holdUntil, onSettled }: ListViewProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const enter = useRef<(() => void) | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const [showDone, setShowDone] = useState(false);
  const list = lists?.find((l) => l.id === listId);
  const open = useMemo(() => listQuery(tasksDb, listId, false), [tasksDb, listId]);
  const done = useMemo(() => listQuery(tasksDb, listId, true), [tasksDb, listId]);
  // By the day each row shows, the earlier of its plan and its due date (as in Scheduled).
  const arrange = useMemo(() => (tasksDb ? (list: readonly RowDTO[]) => byWhen(tasksDb, list) : null), [tasksDb]);
  const back = useCallback(() => navigate({ t: "app", instanceId, tab: "lists" }), [instanceId]);
  if (!lists)
    return (
      <div data-route-busy="">
        <Skeleton height={240} radius={8} />
      </div>
    );
  if (!list)
    return (
      <EmptyState
        icon={FolderKanban}
        title="This list isn’t here any more"
        body="It may have been deleted. You can restore it from the Trash."
        actions={
          <Button size="sm" variant="secondary" onClick={back}>
            All lists
          </Button>
        }
      />
    );
  const rows = { db: tasksDb, today, lists, inList: true, onTick, holdUntil, onSettled };
  const left = list.deadline ? daysTo(list.deadline, today) : null;
  return (
    <div className="la-main">
      <div className="lo-list-head">
        <Button size="sm" variant="ghost" icon={ArrowLeft} className="-ml-2 self-start" onClick={back}>
          All lists
        </Button>
        <div className="flex items-center gap-2">
          <PageIcon icon={list.icon} kind="doc" size={18} />
          <h2 className="min-w-0 flex-1 truncate">{list.name || "Untitled"}</h2>
          <Button size="sm" variant="ghost" onClick={() => useUi.getState().openPeek({ t: "row", id: list.id })}>
            Details
          </Button>
        </div>
        {list.outcome ? <p>{list.outcome}</p> : null}
        <p className="tabular text-tertiary">
          {progress(list)}
          {left !== null && list.done < list.total ? (
            <>
              , <span className={cn(left < 0 && "lo-due-over")}>{left < 0 ? lateLabel(list.deadline!, today) : left === 0 ? "due today" : `${left} ${left === 1 ? "day" : "days"} left`}</span>
            </>
          ) : null}
        </p>
      </div>
      <TaskQuickAdd db={tasksDb} lists={lists} today={today} inList={list} autoFocus inputRef={inputRef} onAdded={(id) => setAdded({ id })} onLeave={() => enter.current?.()} />
      <TaskRows {...rows} query={open} arrange={arrange} label={`Open tasks in ${list.name || "this list"}`} added={added} enter={enter} onTop={() => inputRef.current?.focus()} empty={<p className="lo-none">{list.done ? "Everything here is done." : "No tasks in this list yet."}</p>} />
      {list.done ? (
        <section className="lo-away">
          <button type="button" className="lo-fold" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
            <Caret open={showDone} /> Done <span className="lo-lane-n tabular">{list.done}</span>
          </button>
          <Collapse open={showDone}>
            <TaskRows {...rows} query={done} label={`Finished tasks in ${list.name || "this list"}`} empty={null} />
          </Collapse>
        </section>
      ) : null}
    </div>
  );
}
