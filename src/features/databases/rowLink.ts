/** "Copy link" of a row: a task, a client, a payment. Pasted into a document it becomes a mention with the row's title. */
import type { Id } from '@/backend/types';
import { rowHref } from '@/features/editor/lib/links';
import { notify } from '@/stores/toasts';

export async function copyRowLink(id: Id): Promise<void> {
  try {
    await navigator.clipboard.writeText(rowHref(id));
    notify.success('Link copied', { description: 'Paste it into any Ultranote page' });
  } catch {
    notify.error('Couldn’t copy the link');
  }
}
