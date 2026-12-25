/**
 * The words of a task's own screens for the parts of the Tasks database: its rows, its menu and the panel that opens
 * beside them say the same. The stored names stay (its table shows them), and a name you changed yourself is kept.
 */
import type { CellValue, Id, Property } from "@/backend/types";
import { keyOf } from "./cells";

/** Priority / quadrant option keys. The weight of the circle says it (no colour, no dot); its name is in the tooltip. */
export const PRIO_KEYS = ["p1", "p2", "p3", "p4", "do", "do_now", "schedule", "delegate", "drop"];
/** The built-in priorities in words: "1 · Today" is a priority that sounds like a list. */
const PRIO_WORD: Record<string, { made: RegExp; word: string }> = {
  p1: { made: /^(p?1\b.*|today|urgent)$/i, word: "High" },
  p2: { made: /^(p?2\b.*|this week|high)$/i, word: "Medium" },
  p3: { made: /^(p?3\b.*|soon|normal|medium)$/i, word: "Normal" },
  p4: { made: /^(p?4\b.*|later|low)$/i, word: "Low" },
};
export const prioName = (o: { id: Id; name: string }): string => {
  const w = PRIO_WORD[keyOf(o, PRIO_KEYS) ?? ""];
  return w?.made.test(o.name.trim()) ? w.word : o.name;
};

const PART: Record<string, { made: string; word: string }> = {
  "task.recurrence": { made: "Recurrence", word: "Repeats" },
  "task.estimate": { made: "Estimate (min)", word: "Time needed" },
};
export function partName(p: Property): string {
  const w = PART[p.role ?? ""];
  return w?.made === p.name ? w.word : p.name;
}

/** The property as the panel draws it: its name, and its priorities, in those words. */
export function inTaskWords(p: Property): Property {
  const options = p.role === "task.priority" ? (p.config.options as { id: Id; name: string }[] | undefined) : undefined;
  return { ...p, name: partName(p), ...(options ? { config: { ...p.config, options: options.map((o) => ({ ...o, name: prioName(o) })) } } : {}) };
}

/** "10 min", "1 h 30 min": the time a task needs, while its column still counts minutes. */
export function timeNeeded(p: Property, c: CellValue | null | undefined): string | null {
  if (p.role !== "task.estimate" || partName(p) === p.name || c?.t !== "number" || !c.v || c.v < 0) return null;
  const min = Math.round(c.v);
  const h = Math.floor(min / 60);
  return [h ? `${h} h` : "", min % 60 || !h ? `${min % 60} min` : ""].filter(Boolean).join(" ");
}
