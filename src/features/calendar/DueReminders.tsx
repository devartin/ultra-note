/**
 * Reminders that have come and were not answered yet, first on Home: also the ones that came due while the app was
 * closed. Each stays until it is done or snoozed. Nothing is drawn while there is none.
 */
import { BellRing, Check } from "lucide-react";
import { useEffect, useState } from "react";
import { api, listen } from "@/backend";
import type { Reminder } from "@/backend/types";
import { navigate } from "@/app/router";
import { isoDay } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { IconButton } from "@/ui/IconButton";
import { clockText } from "./clock";
import { askCalendar } from "./focus";
import { formatWhen, openReminderTarget, removeReminder, REMINDERS_CHANGED, SnoozeMenu } from "./reminders";

const WEEK = 7 * 86_400_000;
/** More than this say how many more there are; the Calendar lists them all. */
const FEW = 3;

function useDue(): Reminder[] {
  const ws = useWorkspace((s) => s.workspace?.id);
  const [list, setList] = useState<Reminder[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => {
      const now = Date.now();
      void api.reminder
        .list({ from: now - WEEK, to: now, ...(ws ? { workspaceId: ws } : {}) })
        .then((l) => live && setList(l.filter((r) => r.fired).sort((a, b) => b.fireAt - a.fireAt)))
        .catch(() => undefined);
    };
    load();
    const off = listen("reminder:due", load);
    window.addEventListener(REMINDERS_CHANGED, load);
    return () => {
      live = false;
      off();
      window.removeEventListener(REMINDERS_CHANGED, load);
    };
  }, [ws]);
  return list;
}

export default function DueReminders() {
  const due = useDue();
  if (!due.length) return null;
  const today = isoDay(new Date());
  const more = due.length - FEW;
  return (
    <section className="hm-section" aria-label="Reminders">
      <h2 className="sr-only">Reminders</h2>
      <ul className="hm-list">
        {due.slice(0, more === 1 ? FEW + 1 : FEW).map((r) => (
          <li key={r.id} className="hm-row hm-todo" data-reminder="" onClick={(e) => !(e.target as HTMLElement).closest("button, [role=menu]") && openReminderTarget(r)}>
            <span className="hm-time tabular">{isoDay(new Date(r.fireAt)) === today ? clockText(new Date(r.fireAt)) : formatWhen(r.fireAt).split(" · ")[0]}</span>
            <BellRing size={16} className="hm-row-icon" aria-hidden />
            <button type="button" data-home-item="" className="hm-row-title hm-todo-title" onClick={() => openReminderTarget(r)}>
              {r.text || "Reminder"}
            </button>
            <SnoozeMenu r={r} />
            <IconButton icon={Check} size="xs" label="Done" onClick={() => void removeReminder(r, "Reminder done").catch((e) => notify.fromError(e, "Couldn’t remove the reminder"))} />
          </li>
        ))}
      </ul>
      {more > 1 ? (
        <div className="hm-list-foot">
          <button
            type="button"
            className="hm-quiet-link"
            onClick={() => {
              askCalendar({ kind: "reminders" });
              navigate({ t: "calendar" });
            }}
          >
            {more} more reminders
          </button>
        </div>
      ) : null}
    </section>
  );
}
