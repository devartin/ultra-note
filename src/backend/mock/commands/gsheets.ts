/** Google Sheets import / export (§17.1), as Rust does them: link and permission checks first, plain errors, progress. */
import { BackendError } from '../../errors';
import type { MockHandlers } from '../ctx';
import type { DbApi } from './db';
import { createWorkbook } from './sheet';
import { gLog, requireFeature, requireLink, requireOnline } from '@/features/integrations/mock/googleStore';

const ROWS: [string, string, number, number][] = [
  ['Flights', 'Travel', 864.4, 3],
  ['Hotel, 5 nights', 'Travel', 742.15, 3],
  ['Dinner at Taberna', 'Food', 126.8, 3],
  ['Tram passes', 'Transport', 48.6, 2],
  ['Sintra day trip', 'Activities', 154, 3],
];

export const handlers: MockHandlers = {
  gsheets_import: async (req, ctx) => {
    requireLink(req.url, 'sheet');
    requireFeature(ctx, req.accountId, 'sheets_import');
    ctx.progress(0, 2, 'Reading the spreadsheet from Google');
    requireOnline(ctx);
    gLog(ctx, 'GET', 'sheets.googleapis.com', '/v4/spreadsheets/{id}', 200, 6_400);
    gLog(ctx, 'GET', 'sheets.googleapis.com', '/v4/spreadsheets/{id}/values:batchGet', 200, 21_800);
    gLog(ctx, 'GET', 'sheets.googleapis.com', '/v4/spreadsheets/{id}/values:batchGet', 200, 18_300);
    await ctx.sleep(600, ctx.signal);
    ctx.checkCancelled();
    ctx.progress(1, 2, req.asDatabase ? 'Creating the database' : 'Filling in the sheets');
    if (req.asDatabase) {
      const db = ctx.services.get<DbApi>('db.api');
      if (!db) throw new BackendError('INTERNAL', 'Databases are not available');
      const res = db.createDatabase(ctx, {
        workspaceId: req.workspaceId,
        parentId: req.parentId,
        title: 'Trip expenses',
        icon: { t: 'lucide', v: 'luggage' },
        properties: [{ name: 'Item', type: 'title' }, { name: 'Category', type: 'select', config: { options: [{ name: 'Travel' }, { name: 'Food' }, { name: 'Transport' }, { name: 'Activities' }] } }, { name: 'Amount', type: 'money', config: { currency: 'USD' } }, { name: 'People', type: 'number' }],
      });
      const schema = db.schema(ctx, res.db.id);
      const p = Object.fromEntries(schema.properties.map((x) => [x.name, x]));
      const opt = (name: string) => ((p.Category.config.options as { id: string; name: string }[]) ?? []).find((o) => o.name === name)?.id ?? null;
      for (const [item, cat, amt, people] of ROWS) db.createRow(ctx, res.db.id, { values: { [p.Item.id]: { t: 'text', v: [{ text: item }] }, [p.Category.id]: { t: 'select', v: opt(cat) }, [p.Amount.id]: { t: 'money', v: amt.toFixed(2), cur: 'USD' }, [p.People.id]: { t: 'number', v: people } } });
      ctx.progress(2, 2, 'Done');
      return { page: res.page, warnings: [] };
    }
    const wb = createWorkbook(ctx, {
      workspaceId: req.workspaceId,
      parentId: req.parentId,
      title: 'Trip expenses',
      icon: { t: 'lucide', v: 'luggage' },
      build: (b) => {
        const sh = b.sheet('Expenses');
        sh.row('A1', ['Item', 'Category', 'Amount', 'People', 'Per person'], { font: { b: true }, fill: '#F1F1F0' });
        ROWS.forEach(([item, cat, amt, people], i) => {
          sh.row(`A${i + 2}`, [item, cat, amt, people]);
          sh.set(`E${i + 2}`, `=C${i + 2}/D${i + 2}`, { numFmt: '$#,##0.00' });
        });
        sh.set('A8', 'EUR → USD');
        sh.set('C8', '1.08', { numFmt: '0.0000' });
        sh.freeze(1, 0).width('A', 180);
      },
    });
    ctx.progress(2, 2, 'Done');
    return { page: wb.page, warnings: ['Sheet "Expenses": GOOGLETRANSLATE isn’t supported here, so those cells keep the values they had in Google Sheets.'] };
  },
  gsheets_export: async (req, ctx) => {
    requireFeature(ctx, req.accountId, 'export');
    ctx.progress(0, 2, 'Preparing the data');
    const src = req.source as { workbookId?: string; databaseId?: string };
    const id = src.workbookId ?? src.databaseId;
    if (!id) throw new BackendError('INVALID', 'Choose a spreadsheet or a database to export.', { field: 'source' });
    const page = ctx.pages.require(id);
    if (page.kind !== (src.workbookId ? 'sheet' : 'database')) throw new BackendError('NOT_FOUND', src.workbookId ? 'Spreadsheet not found' : 'database not found');
    requireOnline(ctx);
    await ctx.sleep(300, ctx.signal);
    ctx.progress(1, 2, 'Uploading to Google Sheets');
    gLog(ctx, 'POST', 'sheets.googleapis.com', '/v4/spreadsheets', 200, 640);
    gLog(ctx, 'POST', 'sheets.googleapis.com', '/v4/spreadsheets/{id}/values:batchUpdate', 200, 2_100);
    if (src.databaseId) gLog(ctx, 'POST', 'sheets.googleapis.com', '/v4/spreadsheets/{id}:batchUpdate', 200, 480);
    await ctx.sleep(300, ctx.signal);
    const fileId = `1${ctx.id().replace(/-/g, '').slice(0, 32)}`;
    ctx.progress(2, 2, 'Done');
    return { fileId, webViewLink: `https://docs.google.com/spreadsheets/d/${fileId}/edit` };
  },
};
