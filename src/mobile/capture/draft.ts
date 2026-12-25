/**
 * What was typed and not saved. Dragging the sheet down keeps it (it never asks "Discard?"), and so does iOS ending the
 * app: it is in the workspace (kv `ui.phone`/`capture`), and in memory for the next press.
 */
import { phoneKv } from '../nav/bridge';
import { isEmptyDraft, toDraft, type Draft } from './read';

const KEY = 'capture';
/** Undefined until it has been read once. Locking reloads the page, so this never outlives an unlocked workspace. */
let memory: Draft | null | undefined;
let photo: File | null = null;
let written = 'null';

export const draftNow = (): Draft | null | undefined => memory;

export async function readDraft(): Promise<Draft | null> {
  if (memory !== undefined) return memory;
  const stored = toDraft(await phoneKv.get(KEY).catch(() => null));
  // Something may have been typed while it was read.
  if (memory === undefined) {
    memory = stored;
    written = JSON.stringify(stored);
  }
  return memory;
}

export function keepDraft(d: Draft | null): Promise<void> {
  memory = d && !isEmptyDraft(d) ? d : null;
  const json = JSON.stringify(memory);
  if (json === written) return Promise.resolve();
  written = json;
  return phoneKv.set(KEY, memory).catch(() => undefined);
}

/** A photo that was chosen and not saved: kept while the app runs, never written before Save. */
export const photoNow = (): File | null => photo;
export const keepPhoto = (f: File | null): void => void (photo = f);
