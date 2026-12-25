/**
 * "Tasks to place", beside the week: open tasks without an hour. Drag one onto an hour (or a day), or press Enter to type
 * when. Closed at first, with how many there are; it stays as you left it. A task's block dropped here loses its hour.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Id } from "@/backend/types";
import { useDbEvents } from "@/features/lifeapps/data";
import { WhenDialog } from "@/features/lifeapps/apps/WhenDialog";
import { dayLabel } from "@/features/lifeapps/tasks";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { Caret, Collapse } from "@/ui/Disclosure";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { dayAndTime } from "./clock";
import { useDrag } from "./drag";
import { asEvent, placeTask, planTask, tasksDb, tickTask, waitingTasks, type Waiting } from "./taskMoves";
import { shortDay } from "./when";

export interface PlaceTasksProps {
  databaseId: Id;
  from: string;
  to: string;
  today: string;
  open: boolean;
  onOpen: (open: boolean) => void;
}

const fail = (e: unknown) => notify.fromError(e, "Couldn’t update the task");

export function PlaceTasks({ databaseId, from, to, today, open, onOpen }: PlaceTasksProps) {
  const drag = useDrag();
  const [got, setGot] = useState<{ list: Waiting[]; total: number } | null>(null);
  const [picking, setPicking] = useState<Waiting | null>(null);
  const seq = useRef(0);
  const load = useCallback(() => {
    const n = ++seq.current;
    tasksDb(databaseId)
      .then((db) => waitingTasks(db, from, to, today))
      .then((r) => n === seq.current && setGot(r))
      .catch(() => undefined);
  }, [databaseId, from, to, today]);
  useEffect(load, [load]);
  useDbEvents(databaseId, load, 120);
  const list = got?.list ?? [];
  const byId = (id: string) => list.find((t) => t.id === id);
  const rows = useRowKeys({
    ids: open ? list.map((t) => t.id) : [],
    onOpen: (id) => setPicking(byId(id) ?? null),
    onToggle: (id) => {
      const t = byId(id);
      if (t) void tickTask({ calendarId: databaseId, link: { t: "row", id }, title: t.title }, true).catch(fail);
    },
    onPeek: (id) => useUi.getState().openPeek({ t: "row", id }),
  });
  // Nothing waits: no heading for an empty list, unless it is open (a block can still be dropped on it).
  if (!got || (!got.total && !open)) return null;
  return (
    <section className="cal-place" data-unplan="" data-over={drag?.over === "" ? "" : undefined}>
      <button type="button" className="cal-place-fold" aria-expanded={open} onClick={() => onOpen(!open)}>
        <Caret open={open} /> Tasks to place <span className="cal-place-n tabular">{got.total}</span>
      </button>
      <Collapse open={open}>
        {list.length ? (
          <ul className="cal-place-list" {...rows.list} aria-label="Tasks to place. Enter picks a time, Space ticks.">
            {list.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="cal-place-row"
                  {...rows.row(t.id)}
                  data-draggable={drag ? "" : undefined}
                  data-dragging={drag?.dragging === t.id ? "" : undefined}
                  title={`${t.title}. ${drag ? "Drag it onto an hour, or click to pick one" : "Click to pick a time"}`}
                  onPointerDown={(ev) => drag?.start(ev, { e: asEvent(t, databaseId), key: t.id, color: "blue", mode: "place", day: today })}
                  onClick={() => setPicking(t)}
                >
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  <span className={cn("cal-place-when tabular", t.late && "is-late")}>{t.late ? "Late" : t.minutes ? `${t.minutes} min` : t.day ? dayLabel(t.day, today).replace(/,.*/, "") : null}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-1 text-caption text-tertiary">Every task has its time.</p>
        )}
        {got.total > list.length ? <p className="py-1 text-caption text-tertiary">{got.total - list.length} more in Tasks</p> : null}
      </Collapse>
      <WhenDialog
        target={picking ? { title: picking.title, day: picking.day, minutes: picking.minutes ?? 30 } : null}
        today={today}
        onClose={() => setPicking(null)}
        onDay={(day) => {
          if (picking) void placeTask(databaseId, picking.id, { day }, () => `Moved to ${shortDay(day)}`).catch(fail);
          setPicking(null);
        }}
        onPlan={(start, end) => {
          if (picking) void planTask(databaseId, picking.id, start, end, `Planned for ${dayAndTime(shortDay(start.toLocaleDateString("en-CA")), start)}`).catch(fail);
          setPicking(null);
        }}
      />
    </section>
  );
}
