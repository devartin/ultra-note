/** New documents and projects, opened at once. */
import type { Id } from '@/backend/types';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { primeKeyboard } from '../kit/keyboard';
import { usePhoneNav } from '../nav/store';

let making = false;

async function make(o: { parentId?: Id | null; title?: string; project?: boolean }): Promise<void> {
  // Two quick presses are one document.
  if (making) return;
  making = true;
  // Inside the press: the title of the new page takes the keyboard over.
  if (!o.title) primeKeyboard();
  try {
    const page = await useTree.getState().createPage({ parentId: o.parentId ?? null, title: o.title, flags: o.project ? { project: true } : undefined });
    usePhoneNav.getState().open({ t: 'page', id: page.id });
  } catch (e) {
    notify.fromError(e, o.project ? 'Couldn’t make the project' : 'Couldn’t make the document');
  } finally {
    making = false;
  }
}

export const newDocument = (title?: string, parentId?: Id): Promise<void> => make({ title: title || undefined, parentId });
export const newProject = (): Promise<void> => make({ project: true });
