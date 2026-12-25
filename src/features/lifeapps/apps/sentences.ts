/** The one sentence under the title of Tasks and Habits, by tab. Pure (sentences.test.ts); never a zero, never filler. */
import type { HabitsView, LifeOsList, LifeOsToday } from "@/backend/types";
import { dayText } from "@/lib/dates";

export interface Sentence {
  /** Said in the colour of late things. */
  late?: string;
  rest?: string;
}

/** "2 late, 5 for today": the two add up to the rows of Today. */
export function tasksSentence(v: Pick<LifeOsToday, "open" | "overdue" | "todosTotal" | "inbox">): Sentence {
  const today = Math.max(0, v.todosTotal - v.overdue);
  const late = v.overdue ? `${v.overdue} late` : undefined;
  if (late) return { late, rest: today ? `${today} for today` : undefined };
  if (today) return { rest: `${today} for today` };
  if (!v.open) return { rest: "No open tasks" };
  return { rest: v.inbox ? `Nothing for today, ${v.inbox} in your Inbox` : "Nothing for today" };
}

/** A list is moving when it is active and has a next task; the ones put away say nothing. */
export const isActive = (l: Pick<LifeOsList, "status">): boolean => !l.status || /^(active|planned|in progress)$/i.test(l.status.name);
export function listsSentence(lists: readonly LifeOsList[]): Sentence | null {
  const stuck = lists.filter((l) => isActive(l) && !l.next && l.done < Math.max(1, l.total)).length;
  return stuck ? { rest: stuck === 1 ? "1 list has no next task" : `${stuck} lists have no next task` } : null;
}

export function reviewSentence(days: number | null, today: string): Sentence {
  if (days === null) return { rest: "No review yet" };
  if (days <= 0) return { rest: "Reviewed today" };
  const d = new Date(`${today}T12:00:00`);
  d.setDate(d.getDate() - days);
  return { rest: `Last review ${days === 1 ? "yesterday" : `${days} days ago`}, on ${dayText(d, { month: "short", day: "numeric" })}` };
}

export function habitsSentence(v: Pick<HabitsView, "due" | "done"> & { habits: readonly unknown[] }): Sentence | null {
  if (!v.habits.length) return null;
  if (!v.due) return { rest: "Nothing due today" };
  const left = v.due - v.done;
  return { rest: left > 0 ? `${left} to go today` : "All done for today" };
}
