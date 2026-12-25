/** Where the cursor of a list goes (useRowKeys.ts): pure, so every edge has a test. */

/** The row `step` further, kept inside the list; from nowhere, the first or the last. */
export function moveBy(ids: readonly string[], from: string | null, step: number): string | null {
  if (!ids.length) return null;
  const i = from === null ? -1 : ids.indexOf(from);
  if (i < 0) return step > 0 ? ids[0] : ids[ids.length - 1];
  return ids[Math.max(0, Math.min(ids.length - 1, i + step))];
}

/**
 * The row that takes the place of `gone` once `after` is the list: the next one that is still there, else the one before.
 * `gone` itself does not count, also when it is still in the list somewhere else (a ticked task that moved to Done).
 */
export function placeOf(gone: string, before: readonly string[], after: readonly string[]): string | null {
  const left = new Set(after);
  left.delete(gone);
  const at = before.indexOf(gone);
  if (at < 0) return after.find((id) => id !== gone) ?? null;
  for (let i = at + 1; i < before.length; i++) if (left.has(before[i])) return before[i];
  for (let i = at - 1; i >= 0; i--) if (left.has(before[i])) return before[i];
  // Nothing of the old list is left: whatever stands there now.
  const rest = after.filter((id) => id !== gone);
  return rest[Math.min(at, rest.length - 1)] ?? null;
}

/** The rows from one to the other, both included, in the order of the list. */
export function rangeOf(ids: readonly string[], a: string, b: string): string[] {
  const i = ids.indexOf(a);
  const j = ids.indexOf(b);
  if (i < 0 || j < 0) return j < 0 ? [] : [b];
  return ids.slice(Math.min(i, j), Math.max(i, j) + 1);
}
