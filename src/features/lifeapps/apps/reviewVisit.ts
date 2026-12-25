/**
 * A weekly review under way: which of its steps were looked at today, by app. Every step leaves the Review tab, so this
 * lives outside it: the ticks are still there when you come back, and the place a step opened offers the way back.
 */
import { create } from "zustand";

const useVisits = create<{ seen: Readonly<Record<string, readonly string[]>> }>()(() => ({ seen: {} }));
const keyOf = (instanceId: string, today: string) => `${instanceId}|${today}`;
const NONE: readonly string[] = [];

export const useReviewVisit = (instanceId: string, today: string): readonly string[] => useVisits((s) => s.seen[keyOf(instanceId, today)] ?? NONE);
export function lookedAt(instanceId: string, today: string, step: string): void {
  const k = keyOf(instanceId, today);
  useVisits.setState((s) => ((s.seen[k] ?? NONE).includes(step) ? s : { seen: { ...s.seen, [k]: [...(s.seen[k] ?? NONE), step] } }));
}
export function endVisit(instanceId: string, today: string): void {
  useVisits.setState((s) => ({ seen: { ...s.seen, [keyOf(instanceId, today)]: NONE } }));
}
