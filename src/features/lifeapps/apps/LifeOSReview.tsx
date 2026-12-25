/**
 * Tasks › Review (loaded on first use): a weekly tidy-up. Each step is a row that opens what it asks you to look at and is
 * ticked when it was opened or has nothing left; "Finish review" (never held back) ticks today's daily note, found by
 * Rust's `lifeos_today`, never by paging every note. Below, the tasks completed in the last 7 days by area, also from there.
 */
import { Check, ChevronRight } from "lucide-react";
import { useState } from "react";
import { api } from "@/backend";
import type { CellValue, Id, LifeAppInstance, LifeOsList, LifeOsToday } from "@/backend/types";
import { navigate, type AppRoute } from "@/app/router";
import { dayText } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Progress } from "@/ui/Progress";
import { Section } from "@/ui/Section";
import { Skeleton } from "@/ui/Skeleton";
import { write } from "../cells";
import { useAppPage, useMetrics, type AppDb } from "../data";
import { endVisit, lookedAt, useReviewVisit } from "./reviewVisit";
import { isActive } from "./sentences";

interface Step {
  key: string;
  text: string;
  to: string | AppRoute;
  /** What is waiting there; null for a step that is only a look. */
  left: number | null;
}

/** The steps of a review and where each is done. */
function stepsOf(view: LifeOsToday | null, lists: LifeOsList[] | null): Step[] {
  const n = (key: string) => (view ? (view.byStatus[key] ?? 0) : null);
  const stuck = lists ? lists.filter((l) => isActive(l) && !l.next && l.done < Math.max(1, l.total)).length : null;
  return [
    { key: "inbox", text: "Sort your Inbox", to: "tasks:inbox", left: view?.inbox ?? null },
    { key: "calendar", text: "Look ahead in the calendar", to: { t: "calendar" }, left: null },
    { key: "waiting", text: "Check what you are waiting for", to: "tasks:waiting", left: n("waiting") },
    { key: "lists", text: "Give every list a next task", to: "lists", left: stuck },
    { key: "someday", text: "Read your Someday list", to: "tasks:someday", left: n("someday") },
    { key: "next", text: "Pick next week’s top 3", to: "tasks:next", left: null },
  ];
}

export default function ReviewTab({ instance, view, lists, dailyDb, today }: { instance: LifeAppInstance; view: LifeOsToday | null; lists: LifeOsList[] | null; dailyDb: AppDb | undefined; today: string }) {
  const { refresh } = useMetrics(instance.id);
  const [busy, setBusy] = useState(false);
  const checklist = useAppPage(instance.id, "Weekly review");
  const visited = useReviewVisit(instance.id, today);
  const steps = stepsOf(view, lists);
  const open = (s: Step) => {
    lookedAt(instance.id, today, s.key);
    navigate(typeof s.to === "string" ? { t: "app", instanceId: instance.id, tab: s.to } : s.to);
  };
  const byArea = view?.doneByArea ?? [];
  const most = Math.max(1, ...byArea.map((a) => a.done));
  const doneWeek = byArea.reduce((n, a) => n + a.done, 0);
  /** Logging a review ticks "Weekly review done" on today's daily note (what the review metrics read). */
  const markDone = async () => {
    const flag = dailyDb?.p("daily.weekly_review");
    const date = dailyDb?.p("daily.date");
    if (!dailyDb || !flag || !date) {
      notify.error("Couldn’t finish the review", { description: dailyDb ? "The “Weekly review done” column is missing from Daily notes." : "The Daily notes database is missing." });
      return;
    }
    setBusy(true);
    try {
      // Today's note comes from Rust (`lifeos_today`), not from paging every daily note.
      const existing = view?.dailyNoteId ?? null;
      if (existing) await api.db.rowsUpdate({ updates: [{ id: existing, values: { [flag.id]: write.check(true) } }] });
      else {
        const title = dailyDb.p("daily.title");
        const values: Record<Id, CellValue> = { [date.id]: write.date(today), [flag.id]: write.check(true) };
        if (title) values[title.id] = write.text(dayText(`${today}T12:00:00`, { weekday: "long", month: "long", day: "numeric" }));
        await api.db.rowCreate({ databaseId: dailyDb.id, values });
      }
      if (instance.checklist.some((c) => c.id === "review" && !c.done)) await api.lifeapp.checklistTick({ instanceId: instance.id, itemId: "review" }).catch(() => undefined);
      await useWorkspace.getState().refreshLifeapps();
      endVisit(instance.id, today);
      refresh();
      notify.success("Review finished");
    } catch (e) {
      notify.fromError(e, "Couldn’t finish the review");
    } finally {
      setBusy(false);
    }
  };
  if (view && !view.open && !Object.values(view.byStatus).some(Boolean))
    return (
      <p className="lo-none">
        A weekly look at your tasks, so nothing slips. It helps once you have some.{" "}
        <button type="button" className="lo-link" onClick={() => navigate({ t: "app", instanceId: instance.id, tab: "tasks" })}>
          Add a task
        </button>
      </p>
    );
  return (
    <div className="lo-review">
      <div>
        <ol className="lo-steps">
          {steps.map((s) => {
            const done = visited.includes(s.key) || s.left === 0;
            return (
              <li key={s.key}>
                <button type="button" className="lo-step" data-done={done ? "" : undefined} onClick={() => open(s)}>
                  <span className="lo-stepmark">{done ? <Check size={12} strokeWidth={2.5} aria-label="Done" /> : null}</span>
                  <span className="min-w-0 flex-1 truncate">{s.text}</span>
                  {s.left ? <span className="lo-lane-n tabular">{s.left}</span> : null}
                  <ChevronRight size={14} aria-hidden className="lo-step-go" />
                </button>
              </li>
            );
          })}
        </ol>
        <div className="lo-review-end">
          <Button variant="primary" onClick={markDone} loading={busy}>
            Finish review
          </Button>
          {checklist ? (
            <Button variant="ghost" onClick={() => navigate({ t: "page", id: checklist })}>
              Open the full checklist
            </Button>
          ) : null}
        </div>
      </div>
      {!view ? (
        <Skeleton height={180} radius={8} />
      ) : byArea.length ? (
        <Section title="Done this week" summary={`${doneWeek} ${doneWeek === 1 ? "task" : "tasks"}`}>
          <ul className="lo-areas" aria-label="Tasks completed this week by area">
            {byArea.map((a) => (
              <li key={a.area}>
                <span className="truncate">{a.area}</span>
                <Progress value={a.done / most} size={4} color="var(--text-tertiary)" aria-label={`${a.area}: ${a.done} done`} />
                <span className="tabular">{a.done}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
