/** Files in and out of a spreadsheet: another file as a new spreadsheet, a CSV into the cells, Excel and CSV out. */
import { api, hasCode } from '@/backend';
import { navigate } from '@/app/router';
import { ensureReauth, withReauth } from '@/features/settings/reauthStore';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { cellName } from './engine/addr';
import type { GridController } from './GridController';

const safeName = (s: string) => (s || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120) || 'Untitled';
const REASON = 'save an unencrypted copy of this spreadsheet';

/** Saves the whole spreadsheet for Excel, or the sheet in view as CSV. */
export async function exportSheet(ctrl: GridController, format: 'xlsx' | 'csv'): Promise<void> {
  const base = safeName(useTree.getState().byId.get(ctrl.workbookId)?.title || 'Workbook');
  const sheetName = ctrl.sheet?.name ?? 'Sheet';
  const sheetId = ctrl.sheetId;
  try {
    // Encrypted workspace: the password first, then the save dialog (the exported file isn't encrypted).
    if (!(await ensureReauth(REASON))) return;
    const grant = await api.file.saveGrant({
      purpose: 'export',
      suggestedName: format === 'xlsx' ? `${base}.xlsx` : `${base} - ${safeName(sheetName)}.csv`,
      filters: [format === 'xlsx' ? { name: 'Excel workbook', extensions: ['xlsx'] } : { name: 'CSV', extensions: ['csv'] }],
    });
    if (!grant) return;
    const id = notify.info(format === 'xlsx' ? 'Exporting spreadsheet…' : `Exporting “${sheetName}”…`, { duration: Infinity });
    try {
      // Should the 5 minutes run out while the save dialog is up, the password is asked again and the same file is
      // written (as page exports do, r3-x-exportreauth).
      const done = await withReauth(REASON, async () => {
        const job = await api.sheet.export({ workbookId: ctrl.workbookId, format, sheetId: format === 'csv' ? sheetId : undefined, grantId: grant.grantId });
        return job.result;
      });
      notify.dismiss(id);
      if (done === null) return;
      notify.success('Export complete', { description: `Saved to ${grant.displayName}.` });
      // Ticks Spreadsheet Studio's "Export to Excel" step; nothing depends on the answer.
      if (format === 'xlsx') void api.lifeapp.event({ event: 'sheet.exported', data: { format } }).catch(() => undefined);
    } catch (e) {
      notify.dismiss(id);
      throw e;
    }
  } catch (e) {
    if (hasCode(e, 'REAUTH_REQUIRED')) {
      notify.warning('Confirm your password to export', { description: 'Exported files aren’t encrypted, so Ultranote asks for your password first. Try the export again.' });
      return;
    }
    notify.fromError(e, 'Couldn’t export');
  }
}

/** A file (CSV included) always becomes a spreadsheet here; the general Import dialog turns a CSV into a database. */
export async function importAsSpreadsheet(beside: string): Promise<void> {
  try {
    const meta = useTree.getState().byId.get(beside);
    const grants = await api.file.pick({ purpose: 'import', filters: [{ name: 'Spreadsheets', extensions: ['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'tsv'] }], multiple: false });
    const g = grants[0];
    if (!g || !meta) return;
    const id = notify.info(`Importing “${g.displayName}”…`, { duration: Infinity });
    try {
      const job = await api.sheet.importFile({ grantId: g.grantId, workspaceId: meta.workspaceId, parentId: meta.parentId ?? null, asDatabase: false });
      const r = await job.result;
      notify.dismiss(id);
      useTree.getState().upsert([r.page]);
      useTree.getState().reveal(r.page.id);
      navigate({ t: 'page', id: r.page.id });
      const made = `Created “${r.page.title || 'Untitled spreadsheet'}”`;
      // What did not come along stays on screen long enough to be read.
      const said = [...r.warnings.slice(0, 3), ...(r.warnings.length > 3 ? [`And ${r.warnings.length - 3} more like these.`] : [])].join(' ');
      if (said) notify.info(made, { description: said, duration: 20_000 });
      else notify.success(made);
    } catch (e) {
      notify.dismiss(id);
      throw e;
    }
  } catch (e) {
    notify.fromError(e, 'Couldn’t import that file');
  }
}

/** The file is read by the backend (a native file chooser on the desktop), so this works the same in both apps. */
export async function insertCsv(ctrl: GridController): Promise<void> {
  try {
    const grants = await api.file.pick({ purpose: 'import', filters: [{ name: 'CSV or TSV', extensions: ['csv', 'tsv', 'txt'] }], multiple: false });
    const g = grants[0];
    if (!g) return;
    const anchor = cellName(ctrl.primary.r0, ctrl.primary.c0);
    if (await ctrl.insertFile(g.grantId)) notify.success(`Inserted ${g.displayName}`, { description: `At ${anchor} on “${ctrl.sheet?.name ?? 'this sheet'}”.` });
  } catch (e) {
    notify.fromError(e, 'Couldn’t insert that file');
  }
}
