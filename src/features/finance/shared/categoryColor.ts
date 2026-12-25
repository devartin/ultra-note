/**
 * The colour of a budget category (docs/design/LOOK.md §1): the same one in the months chart, the budget rows, a
 * transaction's mark and the table. A category keeps the colour it was saved with. Setup gives a whole group one colour
 * (or none; under 50/30/20 two or three colours land in one group): nobody chose those, and five equal bars say nothing,
 * so they take turns through the content colours in the order of the list instead. The order never depends on the month, so a category never changes colour.
 */
import { hueOf, type Hue } from "@/charts/hue";
import { isIncomeGroup } from "./figures";

/** A colour this many categories of a group share came with the group; two alike can be someone's choice. */
const GROUPS_OWN = 3;

/** Neighbours in a list stay easy to tell apart. Neither grey, which is what has no category yet, nor coral, which is over. */
const TURN: readonly Hue[] = ["blue", "green", "amber", "teal", "rose"];

export interface ColoredCategory {
  id: string;
  group: string;
  color?: string | null;
}

/** Each category's colour name. */
export function categoryHues(categories: readonly ColoredCategory[]): Map<string, Hue> {
  const groups = new Map<string, ColoredCategory[]>();
  for (const c of categories) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  const chosen = new Set<string>();
  for (const list of groups.values()) {
    const uses = new Map<string, number>();
    for (const c of list) uses.set(c.color || "", (uses.get(c.color || "") ?? 0) + 1);
    // One colour for a group of several is the group's, not the category's own.
    if (uses.size === 1 && list.length > 1) continue;
    for (const c of list) if (hueOf(c.color) && uses.get(c.color!)! < GROUPS_OWN) chosen.add(c.id);
  }
  const out = new Map<string, Hue>();
  let turn = 0;
  for (const c of categories) {
    if (isIncomeGroup(c.group)) out.set(c.id, "green");
    else out.set(c.id, chosen.has(c.id) ? hueOf(c.color)! : TURN[turn++ % TURN.length]);
  }
  return out;
}
