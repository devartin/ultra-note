/**
 * Which line of an option or row picker the keyboard is on. Enter opens a picker, so a second Enter must never change
 * what the cell holds: a picker with one value opens on that value, one with several opens on no line at all.
 */
export function startLine(ids: readonly string[], value: readonly string[], opts: { several: boolean; typed: boolean }): number {
  if (opts.typed || !value.length) return 0;
  return opts.several ? -1 : Math.max(0, ids.indexOf(value[0]));
}

/** What Enter does on a line: pick it, or only close (no line, or the value the cell already has). */
export function enterOn(id: string | undefined, value: readonly string[], several: boolean): 'pick' | 'close' {
  if (id === undefined) return 'close';
  return !several && value[0] === id ? 'close' : 'pick';
}
