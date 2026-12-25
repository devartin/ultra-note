/**
 * Writing check-ins: ordinary rows of the habit log, one per habit and day. Today's shows at once (the counts with it)
 * and is put back if the write fails; other days show with the refresh that follows. Every change is in the app's undo
 * history (⌘Z), and taking back a check-in that held an amount offers Undo on screen too, since the amount goes with it.
 */
import { useCallback, useRef } from "react";
import { api } from "@/backend";
import type { CellValue, HabitLogStatus, HabitsView, HabitView, Id, RowDTO } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { undoable, useUndo } from "@/stores/undo";
import { markUserEdit } from "@/ui/motion/RollingNumber";
import { keyOf, optionFor, read, write } from "./cells";
import type { AppDb } from "./data";
import { patchHabit, withEntry, type HabitEntry } from "./habits";

export interface DayLog {
  status: HabitLogStatus;
  value?: number | null;
}

const STATUSES = ["done", "partial", "skipped", "missed", "frozen"] as const satisfies readonly HabitLogStatus[];
const RANK: Record<HabitLogStatus, number> = { done: 5, partial: 4, frozen: 3, skipped: 2, missed: 1 };

let reqSeq = 0;

/** The check-ins of `habitId` on `day`, the one that counts first (as `habits_view` picks it). */
export async function readDay(log: AppDb, habitId: Id, day: string): Promise<{ rowId: Id; status: HabitLogStatus; value: number | null }[]> {
  const habit = log.p("log.habit");
  const date = log.p("log.date");
  if (!habit || !date) return [];
  const res = await api.db.query({
    databaseId: log.id,
    override: { filter: { and: [{ prop: habit.id, op: "contains", value: [habitId] }, { prop: date.id, op: "eq", value: day }] } },
    window: { offset: 0, limit: 20 },
    reqId: ++reqSeq,
  });
  if ("notModified" in res) return [];
  const status = (r: RowDTO) => (keyOf(read.opt(r, log.p("log.status")), STATUSES) as HabitLogStatus | null) ?? "done";
  return res.rows.map((r) => ({ rowId: r.id, status: status(r), value: read.num(r, log.p("log.value")) })).sort((a, b) => RANK[b.status] - RANK[a.status]);
}

/** The cells of a check-in. */
function logCells(log: AppDb, h: Pick<HabitView, "id" | "name">, day: string, next: DayLog): Record<Id, CellValue | null> {
  const out: Record<Id, CellValue | null> = {};
  const title = log.schema.properties.find((p) => p.id === log.schema.database.primaryPropId);
  if (title) out[title.id] = write.text(`${h.name} · ${day}`);
  const date = log.p("log.date");
  if (date) out[date.id] = write.date(day);
  const habit = log.p("log.habit");
  if (habit) out[habit.id] = write.rel([h.id]);
  const status = log.p("log.status");
  const id = optionFor(status, next.status);
  if (status && id) out[status.id] = status.type === "status" ? write.status(id) : write.select(id);
  const value = log.p("log.value");
  if (value && next.value !== undefined) out[value.id] = next.value === null ? null : write.num(next.value);
  return out;
}

export interface Checkins {
  /** Sets what `day` says of `h`, or clears it (`null`). */
  set: (h: HabitView, day: string, next: DayLog | null) => Promise<void>;
}

export function useCheckins(opts: { log: AppDb | undefined; today: string; setView: (fn: (v: HabitsView) => HabitsView) => void; refresh: () => void }): Checkins {
  const { log, today, setView, refresh } = opts;
  /** Habit days with a check-in being written: further clicks wait for it. */
  const saving = useRef(new Set<string>());
  /**
   * A new check-in's row id, remembered as soon as it is known: a click can land before the screen has re-rendered with
   * it, and a second click must never try to undo a row it has no id for.
   */
  const created = useRef(new Map<string, Id>());

  const set = useCallback(
    async (h: HabitView, day: string, next: DayLog | null) => {
      const key = `${h.id}|${day}`;
      if (!log || saving.current.has(key)) return;
      saving.current.add(key);
      const isToday = day === today;
      const before = isToday ? h.today : null;
      const show = (entry: HabitEntry) => isToday && setView((v) => patchHabit(v, h.id, (x) => withEntry(x, entry)));
      markUserEdit();
      try {
        // Today's row is known from the view (or from the write that made it); another day's is looked up.
        const known = isToday && before ? before.rowId || created.current.get(key) : null;
        const rows = known && before ? [{ rowId: known, status: before.status, value: before.value }] : isToday && !before ? [] : await readDay(log, h.id, day);
        const old = rows[0];
        if (!next) {
          show(null);
          created.current.delete(key);
          if (!rows.length) return;
          const ids = rows.map((r) => r.rowId);
          const clear = async () => {
            markUserEdit();
            show(null);
            await api.db.rowsDelete({ ids });
          };
          const withAmount = rows.some((r) => r.value !== null);
          await undoable(
            {
              label: "Clear check-in",
              do: clear,
              undo: async () => {
                markUserEdit();
                created.current.delete(key);
                await api.db.rowsRestore({ ids });
                refresh();
              },
            },
            withAmount ? { toast: `${h.name}: check-in removed` } : {},
          );
          return;
        }
        const value = next.value !== undefined ? next.value : (old?.value ?? null);
        show({ rowId: old?.rowId ?? "", status: next.status, value });
        const cells = logCells(log, h, day, next);
        if (old) {
          const write = (to: DayLog) => api.db.rowsUpdate({ updates: [{ id: old.rowId, values: logCells(log, h, day, to) }] });
          await api.db.rowsUpdate({ updates: [{ id: old.rowId, values: cells }] });
          useUndo.getState().push({ label: "Check in", do: () => write({ ...next, value }), undo: () => write({ status: old.status, value: old.value }) });
        } else {
          const values = Object.fromEntries(Object.entries(cells).filter((e): e is [string, CellValue] => e[1] !== null));
          const row = await api.db.rowCreate({ databaseId: log.id, values });
          created.current.set(key, row.id);
          show({ rowId: row.id, status: next.status, value });
          useUndo.getState().push({
            label: "Check in",
            do: () => api.db.rowsRestore({ ids: [row.id] }),
            undo: async () => {
              created.current.delete(key);
              await api.db.rowsDelete({ ids: [row.id] });
            },
          });
        }
      } catch (e) {
        show(before);
        if (before?.rowId) created.current.set(key, before.rowId);
        else created.current.delete(key);
        notify.fromError(e, "Couldn’t save the check-in");
        refresh();
      } finally {
        saving.current.delete(key);
      }
    },
    [log, today, setView, refresh],
  );
  return { set };
}
