/**
 * The tasks of a project, first in its Contents: up to seven open ones with their day, the rest behind "Show all", and one
 * line to add another. The rows, their menu and the field are those of the Tasks app (lifeapps/apps).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Id, LifeOsList, RowDTO } from "@/backend/types";
import { navigate } from "@/app/router";
import { TaskQuickAdd } from "@/features/lifeapps/apps/TaskQuickAdd";
import { TaskRows, type Added } from "@/features/lifeapps/apps/TaskRows";
import { useAppDatabases } from "@/features/lifeapps/data";
import { byWhen, listQuery } from "@/features/lifeapps/tasks";
import { useToday } from "@/features/lifeapps/views";
import { Button } from "@/ui/Button";
import "@/features/lifeapps/lifeapps.css";

/** This many stand here at rest. */
const FEW = 7;

export interface ProjectTasksProps {
  instanceId: Id;
  title: string;
  lists: LifeOsList[] | null;
  /** The project's list, once it has one. */
  list: LifeOsList | null;
  /** The list to file a new task in: made with the first one. */
  ensure: () => Promise<Id>;
  /** "Task" was chosen from Add: the field has the caret. */
  adding: boolean;
  onAdd: () => void;
  heads: boolean;
}

export default function ProjectTasks({ instanceId, title, lists, list, ensure, adding, onAdd, heads }: ProjectTasksProps) {
  const { byRole } = useAppDatabases(instanceId);
  const db = byRole("task.status");
  const today = useToday();
  const inputRef = useRef<HTMLInputElement>(null);
  const enter = useRef<(() => void) | null>(null);
  const holdUntil = useRef(0);
  const [added, setAdded] = useState<Added | null>(null);
  const [all, setAll] = useState(false);
  const query = useMemo(() => (list ? listQuery(db, list.id, false) : null), [db, list?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const arrange = useMemo(() => (db ? (rows: readonly RowDTO[]) => byWhen(db, rows) : null), [db]);
  useEffect(() => {
    if (adding) window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [adding]);
  const focusField = useCallback(() => inputRef.current?.focus(), []);
  const open = list ? list.total - list.done : 0;
  // A new project has no list yet: the field shows what it will be called.
  const inList = useMemo<LifeOsList>(() => list ?? { id: "", name: title, status: null, outcome: "", deadline: null, areaName: null, done: 0, total: 0, next: null }, [list, title]);
  return (
    <div className="emp-project-group emp-project-tasks" data-group="tasks" data-head={heads ? "" : undefined}>
      <h3 className={heads ? undefined : "sr-only"}>
        Tasks
        {heads && open ? <span className="count">{open}</span> : null}
      </h3>
      {query ? (
        <TaskRows
          db={db}
          query={query}
          arrange={arrange}
          label={`Open tasks in ${title || "this project"}`}
          today={today}
          lists={lists}
          inList
          max={all ? undefined : FEW}
          added={added}
          enter={enter}
          onTop={focusField}
          onTick={() => undefined}
          holdUntil={holdUntil}
          onSettled={() => undefined}
          empty={list?.done ? <p className="lo-none">Every task here is done.</p> : null}
        />
      ) : null}
      {adding ? (
        <TaskQuickAdd
          db={db}
          lists={lists}
          today={today}
          inList={inList}
          ensureList={ensure}
          inputRef={inputRef}
          placeholder="Add a task to this project"
          onAdded={(id) => setAdded({ id })}
          onLeave={() => (enter.current ? enter.current() : undefined)}
        />
      ) : null}
      <div className="emp-project-tasks-foot">
        {adding ? null : (
          <Button size="sm" variant="ghost" onClick={onAdd}>
            Add a task
          </Button>
        )}
        {open > FEW ? (
          <Button size="sm" variant="ghost" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? "Show fewer" : `Show all ${open.toLocaleString()}`}
          </Button>
        ) : null}
        {list ? (
          <Button size="sm" variant="ghost" onClick={() => navigate({ t: "app", instanceId, tab: `list:${list.id}` })}>
            Open in Tasks
          </Button>
        ) : null}
      </div>
    </div>
  );
}
