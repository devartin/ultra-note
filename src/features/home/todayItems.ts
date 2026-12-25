/**
 * Everything to tick today, as rows of Home's one list: Tasks' read model (`lifeos_today`, computed in Rust: starred,
 * overdue and due-today tasks, at most 20, so Home never pages every task row, 3c perf), then the open to-dos of
 * today's note. A tick is an ordinary write plus a stroke in the day band.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "@/backend/types";
import { navigate } from "@/app/router";
import { clockText } from "@/features/calendar/clock";
import { useTodayTasks } from "@/features/lifeapps/views";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import type { Captured } from "@/features/search/runCapture";
import { useNoteTodos, useTodayNoteMeta } from "./data";
import type { TaskItem } from "./TodayList";
import { ticked } from "./tick";

/**
 * `value` once it has loaded (`null` means loading), else what it last loaded to: a part of Home that reloads (an app
 * finishing its setup after Home opened, the day turning) keeps showing what it showed instead of blinking out and
 * back in (fix1 e2e-a#6). `null` only before the first load. Values must be stable between renders (memoised).
 */
export function useLastLoaded<T>(value: T | null): T | null {
  const [last, setLast] = useState<T | null>(value);
  if (value !== null && value !== last) setLast(value);
  return value === null ? last : value;
}

/** A task added on this visit that the day's list does not carry (it has no day): it stays in sight until Home closes. */
interface Added {
  id: Id;
  title: string;
}

/** `emp:captured`: what the field or the palette just added, and what its Undo took back. */
function useAdded(): readonly Added[] {
  const [added, setAdded] = useState<readonly Added[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Captured | null>).detail;
      if (!d?.id || d.kind !== "task" || d.dated) return;
      const { id, title } = d;
      setAdded((list) => {
        const rest = list.filter((a) => a.id !== id);
        return d.undone ? rest : [...rest, { id, title: title ?? "" }];
      });
    };
    window.addEventListener("emp:captured", on);
    return () => window.removeEventListener("emp:captured", on);
  }, []);
  return added;
}

export interface TodayItems {
  items: TaskItem[];
  /** The Tasks app, when it is set up. */
  app: Id | undefined;
  /** Rows of Tasks listed here: their time blocks are not listed again as events. */
  ids: ReadonlySet<Id>;
  /** Due tasks beyond the ones listed. */
  beyond: number;
}

/** `null` while Tasks or the note loads for the first time. `mark` hears every tick (doneMarks.ts). */
export function useTodayItems(today: string, mark: (key: string, title: string, done: boolean) => void): TodayItems | null {
  const { instanceId, tasks, total, toggle } = useTodayTasks(today);
  const note = useTodayNoteMeta(today);
  const { todos, setChecked } = useNoteTodos(note);
  const added = useAdded();
  const kept = useRef(new Set<string>());
  // Undo and redo tick with what is on screen then, not with the rows of the moment the tick was made.
  const now = useRef({ toggle, setChecked });
  now.current = { toggle, setChecked };
  const noteId = note?.id ?? null;
  const value = useMemo((): TodayItems | null => {
    if (tasks === null || todos === null) return null;
    const ids = new Set(tasks.map((t) => t.id));
    const peek = (id: Id) => () => useUi.getState().openPeek({ t: "row", id });
    const tickTask = (t: Parameters<typeof toggle>[0]) => (v: boolean) => {
      const set = (done: boolean) => {
        mark(t.id, t.title, done);
        now.current.toggle(t, done);
      };
      set(v);
      ticked("task", v, set);
    };
    const fresh = new Set(added.map((a) => a.id));
    const items: TaskItem[] = tasks.map((t) => ({
      key: t.id,
      kind: "task",
      title: t.title || "Untitled task",
      // An overdue task's time is of another day: it stands with the late ones, not among today's hours.
      at: t.at && !t.late ? Date.parse(t.at) : null,
      when: t.late ? (t.daysLate === 1 ? "Yesterday" : `${t.daysLate} days late`) : t.at ? clockText(t.at) : "",
      note: t.listName ?? undefined,
      late: t.late,
      checked: t.checked,
      // Ticked, it is kept by Tasks' list too: it stays where it stood, among those without a day.
      added: fresh.has(t.id) && t.status === "inbox" && !t.due && !t.at,
      toggle: tickTask(t),
      open: peek(t.id),
    }));
    for (const { id, title } of added) {
      if (ids.has(id)) continue;
      const task = { id, title, status: "inbox", due: null, at: null, late: false, daysLate: 0, top3: false, listName: null, repeats: false };
      items.push({
        key: id,
        kind: "task",
        title: title || "Untitled task",
        at: null,
        when: "",
        note: "Inbox",
        checked: false,
        added: true,
        toggle: tickTask(task),
        open: peek(id),
      });
    }
    for (const t of todos) {
      if (t.checked && !kept.current.has(t.blockId)) continue;
      const key = `note:${t.blockId}`;
      items.push({
        key,
        kind: "task",
        title: t.text,
        at: null,
        when: "",
        note: "Today’s note",
        checked: t.checked,
        toggle: (v) => {
          const set = (done: boolean) => {
            kept.current.add(t.blockId);
            mark(key, t.text, done);
            void now.current.setChecked(t.blockId, done).catch((e) => notify.fromError(e, "Couldn’t update the to-do"));
          };
          set(v);
          ticked("todo", v, set);
        },
        open: () => noteId && navigate({ t: "page", id: noteId, blockId: t.blockId }),
      });
    }
    return { items, app: instanceId, ids, beyond: Math.max(0, total - tasks.filter((t) => !t.checked).length) };
  }, [tasks, todos, added, total, instanceId, noteId, mark]);
  // Tasks set up after Home opened (first-run setup) loads its first answer: Home keeps the last one meanwhile.
  return useLastLoaded(value);
}
