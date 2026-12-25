/** Saves the rows of a view as a CSV or Excel file. */
import { api, hasCode } from '@/backend';
import type { Id, View } from '@/backend/types';
import { ensureReauth, withReauth } from '@/features/settings/reauthStore';
import { notify } from '@/stores/toasts';

export async function exportView({ databaseId, title, view, format }: { databaseId: Id; title: string; view: View; format: 'csv' | 'xlsx' }): Promise<void> {
  try {
    const name = `${title || 'Database'}${view.name ? ' – ' + view.name : ''}.${format}`;
    // Encrypted workspace: the password first, then the save dialog (the exported file isn't encrypted).
    if (!(await ensureReauth('save an unencrypted copy of this database'))) return;
    const grant = await api.file.saveGrant({ purpose: 'export', suggestedName: name, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
    if (!grant) return;
    // Should the 5 minutes run out while the save dialog is up, the password is asked again and the same file is
    // written (as page exports do, r3-x-exportreauth).
    const r = await withReauth('save an unencrypted copy of this database', async () => {
      const job = await api.db.export({ databaseId, viewId: view.id, format, grantId: grant.grantId });
      return job.result;
    });
    if (!r) return;
    notify.success(`Exported ${r.rows} ${r.rows === 1 ? 'row' : 'rows'}`, { description: name });
  } catch (e) {
    if (hasCode(e, 'REAUTH_REQUIRED')) {
      notify.warning('Confirm your password to export', { description: 'Exported files aren’t encrypted, so Ultranote asks for your password first. Try the export again.' });
      return;
    }
    notify.fromError(e, 'Couldn’t export');
  }
}
