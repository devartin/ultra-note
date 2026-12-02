/**
 * What a finished tune-up did, for the rows on its done screen (fv-ee#8). Built from the changes the review showed,
 * so every row names a page or database, never a backend step name.
 */
import type { GenerationPlan, PlanDiff } from "@/backend/types";

/** "Mileage log", "Mileage log and Weekly review", "Mileage log, Weekly review and 2 more". */
function namesOf(titles: string[]): string {
  if (titles.length <= 2) return titles.join(" and ");
  if (titles.length === 3) return `${titles[0]}, ${titles[1]} and ${titles[2]}`;
  return `${titles[0]}, ${titles[1]} and ${titles.length - 2} more`;
}

/**
 * What a finished tune-up did, one row per kind of change, naming the pages and databases (fv-ee#8): "Added Mileage
 * log", "Updated Daily planning", "Kept your edits to Weekly review", or that nothing needed changing.
 */
export function tuneupRows(diff: PlanDiff | null, plan: GenerationPlan | null): string[] {
  if (!diff) return [];
  const titleOf = (key: string) => plan?.items.find((i) => i.key === key)?.title;
  const added = diff.add.map((a) => a.title).filter(Boolean);
  const updated = diff.update.filter((u) => !u.conflict).map((u) => titleOf(u.key) ?? "a page set up earlier");
  const kept = diff.update.filter((u) => u.conflict).map((u) => titleOf(u.key) ?? "a page set up earlier");
  const rows: string[] = [];
  if (added.length) rows.push(`Added ${namesOf(added)}`);
  if (updated.length) rows.push(`Updated ${namesOf([...new Set(updated)])}`);
  if (kept.length) rows.push(`Kept your edits to ${namesOf([...new Set(kept)])}`);
  if (!rows.length) rows.push("Nothing needed changing");
  return rows;
}
