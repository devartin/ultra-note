/**
 * Tasks › Review (loaded on first use): days since the last weekly review, the review steps, "Log review" (ticks
 * today's daily note, found by Rust's `lifeos_today`, never by paging every note) and the tasks completed in the last
 * 7 days by area (also from `lifeos_today`), each with its number.
 */
import { Check } from "lucide-react";
import { useState } from "react";
import { api } from "@/backend";
import type { CellValue, Id, LifeAppInstance, LifeOsToday } from "@/backend/types";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Progress } from "@/ui/Progress";
import { Skeleton } from "@/ui/Skeleton";
import { write } from "../cells";
import { useMetrics, type AppDb } from "../data";

export default function ReviewTab({ instance, view, dailyDb, today }: { instance: LifeAppInstance; view: LifeOsToday | null; dailyDb: AppDb | undefined; today: string }) {
  const { metrics } = useMetrics(instance.id);
  const days = Number(metrics?.days_since_review?.value ?? 0);
  const never = !metrics?.last_review_date?.value;
  const last = never ? "Not yet" : (metrics?.last_review_date?.display ?? "Not yet");
  const [busy, setBusy] = useState(false);
  const byArea = view?.doneByArea ?? [];
  const most = Math.max(1, ...byArea.map((a) => a.done));
  const doneWeek = byArea.reduce((n, a) => n + a.done, 0);
  /** Logging a review ticks "Weekly review done" on today's daily note (what the review metrics read). */
  const markDone = async () => {
    setBusy(true);
    try {
      const flag = dailyDb?.p("daily.weekly_review");
      const date = dailyDb?.p("daily.date");
      if (dailyDb && flag && date) {
        // Today's note comes from Rust (`lifeos_today`), not from paging every daily note.
        const existing = view?.dailyNoteId ?? null;
        if (existing) await api.db.rowsUpdate({ updates: [{ id: existing, values: { [flag.id]: write.check(true) } }] });
        else {
          const title = dailyDb.p("daily.title");
          const values: Record<Id, CellValue> = { [date.id]: write.date(today), [flag.id]: write.check(true) };
          if (title) values[title.id] = write.text(new Date(`${today}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }));
          await api.db.rowCreate({ databaseId: dailyDb.id, values });
        }
      }
      if (instance.checklist.some((c) => c.id === "review" && !c.done)) await api.lifeapp.checklistTick({ instanceId: instance.id, itemId: "review" }).catch(() => undefined);
      await useWorkspace.getState().refreshLifeapps();
      notify.success("Weekly review logged");
    } catch (e) {
      notify.fromError(e, "Couldn’t log the review");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lo-grid">
      <Card title="Weekly review" subtitle={`Last done: ${last}`}>
        <div className="flex items-center gap-4">
          {/* Neutral until a review is logged: no colour says "on track" before there is a track. */}
          <div className={cn("lo-days", !never && (days > 7 ? "is-late" : "is-ok"))}>{never ? "–" : days}</div>
          <p className="text-body-sm text-secondary">{never ? "No review logged yet" : days === 1 ? "day since your last review" : "days since your last review"}</p>
        </div>
        <ol className="mt-4 flex flex-col gap-2 text-body-sm">
          {["Clear the inbox", "Check calendar, lists and waiting", "Read the someday list", "Pick next week’s top 3"].map((s, i) => (
            <li key={s} className="flex items-center gap-3">
              <span className="lo-stepnum">{i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
        <div className="mt-5 flex gap-2">
          <Button variant="primary" icon={Check} onClick={markDone} loading={busy}>
            Log review
          </Button>
        </div>
      </Card>
      <Card title="Done this week" subtitle={byArea.length ? `${doneWeek} ${doneWeek === 1 ? "task" : "tasks"} by area` : "By area"}>
        {!view ? (
          <Skeleton height={220} radius={10} />
        ) : byArea.length ? (
          <ul className="flex flex-col gap-3" aria-label="Tasks completed this week by area">
            {byArea.map((a) => (
              <li key={a.area} className="flex items-center gap-3">
                <span className="w-32 flex-none truncate text-body-sm text-primary">{a.area}</span>
                <Progress value={a.done / most} size={8} color="var(--app)" className="flex-1" aria-label={`${a.area}: ${a.done} done`} />
                <span className="w-8 flex-none text-right text-body-sm tabular text-secondary">{a.done}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-10 text-center text-body-sm text-tertiary">Complete a task to see it here.</p>
        )}
      </Card>
    </div>
  );
}
