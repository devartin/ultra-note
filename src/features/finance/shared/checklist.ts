/**
 * Getting-started checklist moments of Money, Investments and Taxes (`lifeapp_event`): the backend ticks the items
 * listening for the event (manifest `autoTick.event`). Best effort: nothing waits on it, and a failure is silent.
 */
import { api } from "@/backend";
import { useWorkspace } from "@/stores/workspace";

export type ChecklistEvent =
  | "budget.assigned"
  | "subscriptions.reviewed"
  | "ritual.weekly_done"
  | "ips.signed"
  | "rebalance.checked"
  | "tax.status_confirmed"
  | "tax.quarterly_reviewed";

const sent = new Set<string>();

/** Reports `event` once per session (later reports would tick nothing new). */
export function checklistEvent(event: ChecklistEvent): void {
  if (sent.has(event)) return;
  sent.add(event);
  void api.lifeapp
    .event({ event })
    .then((ticked) => {
      if (ticked.length) void useWorkspace.getState().refreshLifeapps();
    })
    .catch(() => sent.delete(event));
}
