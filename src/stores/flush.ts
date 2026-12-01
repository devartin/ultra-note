/**
 * Pending-save registry (autosave): editors and sheets register a flush for their unsaved changes; it runs before a
 * lock (`useVault.lock`, `vault:will-lock`) and when the window closes. `app/boot.ts` re-exports both functions.
 */
type Flusher = () => void | Promise<void>;
const flushers = new Set<Flusher>();

/** Editors/sheets register a flush for pending saves; called before lock and on close. */
export function registerFlush(fn: Flusher): () => void {
  flushers.add(fn);
  return () => flushers.delete(fn);
}

/** Run every flusher, giving up after `timeoutMs` (Rust allows 1.5 s after `vault:will-lock`). */
export async function flushAll(timeoutMs = 1500): Promise<void> {
  const all = Promise.allSettled(Array.from(flushers, (fn) => Promise.resolve().then(fn)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([all, new Promise((r) => (timer = setTimeout(r, timeoutMs)))]);
  if (timer !== undefined) clearTimeout(timer);
}
