/** Finding the thing a typed `#tag` names (a context, an area, a list, a category). */

const norm = (v: string) => v.toLowerCase().replace(/^[@#]/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The item a typed `#tag` names: the same name, else the one name that starts with it, else the one with a word that
 * starts with it ("#dining" → "Dining out", "#home" → "@home"). Null when nothing (or more than one) matches.
 */
export function matchName<T extends { name: string }>(items: readonly T[], tag: string): T | null {
  const t = norm(tag);
  if (!t) return null;
  const tiers: ((n: string) => boolean)[] = [(n) => n === t, (n) => n.startsWith(t), (n) => n.split(" ").some((w) => w.startsWith(t))];
  for (const test of tiers) {
    const hits = items.filter((i) => test(norm(i.name)));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return null;
  }
  return null;
}
