/**
 * "Turn into database" and "Turn into spreadsheet" for a simple table (block menu, and the chip after pasting a grid).
 * The table is only replaced once everything it holds is stored; one undo brings it back.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { api } from '@/backend';
import type { CellValue, DbSchema, Id, PageMeta, PropType, RichText } from '@/backend/types';
import { columnReader, importSpecs, inferColumnType, type TableRules } from '@/features/databases/engine/tableImport';
import { typedDecimal } from '@/features/databases/engine/typed';
import { baseCurrency } from '@/features/databases/store';
import { regionDayFirst } from '@/features/search/dayOrder';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { editorContext } from './context';
import { pageInfo } from './pageInfo';
import { columnCount } from './tables';

/** What each cell says: words, with the names of the pages it mentions and its line breaks. */
export function tableText(table: PMNode, pageTitle: (id: Id) => string = (id) => pageInfo(id)?.title ?? ''): string[][] {
  const cols = columnCount(table);
  const rows: string[][] = [];
  table.forEach((row) => {
    const out: string[] = [];
    row.forEach((cell) => {
      let t = '';
      cell.descendants((n) => {
        if (n.isText) t += n.text;
        else if (n.type.name === 'hardBreak') t += '\n';
        else if (n.type.name === 'emoji') t += String(n.attrs.native ?? '');
        else if (n.type.name === 'mathInline') t += String(n.attrs.latex ?? '');
        else if (n.type.name === 'mention') t += n.attrs.kind === 'date' ? ((n.attrs.date as { start?: string } | null)?.start ?? '') : pageTitle(String(n.attrs.pageId));
        return true;
      });
      out.push(t.trim());
    });
    rows.push([...out, ...Array.from({ length: cols - out.length }, () => '')]);
  });
  return rows;
}

const KEPT = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'link', 'textColor', 'highlight']);

/** The same cells with their bold words and links, for columns that hold text. */
export function tableRich(table: PMNode): RichText[][] {
  const plain = tableText(table);
  const rows: RichText[][] = [];
  table.forEach((row, _o, r) => {
    const out: RichText[] = [];
    row.forEach((cell, _p, c) => {
      const runs: RichText = [];
      let words = true;
      cell.forEach((n) => {
        const marks = n.marks.filter((m) => KEPT.has(m.type.name)).map((m) => ({ type: m.type.name, attrs: m.attrs }) as NonNullable<RichText[number]['marks']>[number]);
        if (n.isText) runs.push({ text: n.text ?? '', ...(marks.length ? { marks } : {}) });
        else words = false;
      });
      // A mention, a break or maths in it: its words, without the looks.
      out.push(words ? runs : plain[r][c] ? [{ text: plain[r][c] }] : []);
    });
    rows.push(out);
  });
  return rows;
}

/** The type each column gets: what an import would give it, as long as not one cell would be lost; else text. */
export function columnTypes(body: string[][], cols: number, rules: TableRules): PropType[] {
  return Array.from({ length: cols }, (_, i): PropType => {
    if (i === 0) return 'title';
    const values = body.map((r) => r[i] ?? '');
    return values.filter(Boolean).length < 2 ? 'text' : inferColumnType(values, rules);
  });
}

const rulesHere = (): TableRules => ({ dayFirst: regionDayFirst(), decimalComma: typedDecimal() === ',', tz: Intl.DateTimeFormat().resolvedOptions().timeZone, currency: baseCurrency() });

type Made = { page: PageMeta; schema: DbSchema };


/** A database in the page from rows of text. Null (and nothing left behind) when it could not all be stored. */
export async function databaseFromRows(editor: Editor, title: string, header: string[], body: string[][], rich?: RichText[][]): Promise<Made | null> {
  const ctx = editorContext(editor);
  const rules = rulesHere();
  let made: Made | null = null;
  try {
    const types = columnTypes(body, header.length, rules);
    const make = (t: PropType[]) => importSpecs(header, body, t, rules);
    let specs = make(types);
    made = await api.db.create({ workspaceId: ctx.workspaceId, parentId: ctx.parentPageId, title, inline: true, properties: specs.slice(1).map((s) => ({ name: s.name, type: s.type, ...(s.config ? { config: s.config } : {}) })) });
    const props = made.schema.properties;
    const primary = made.schema.database.primaryPropId;
    // The first column names the rows; the others follow in order.
    await api.db.propertyUpdate({ id: primary, patch: { name: specs[0].name } }).catch(() => undefined);
    specs = specs.slice(1);
    const cols = specs.map((s) => props.find((p) => p.id !== primary && p.name === s.name) ?? null);
    const readers = cols.map((p, i) => (p ? columnReader(p, body.map((r) => r[i + 1] ?? ''), rules, true) : null));
    for (let i = 0; i < cols.length; i++) {
      const p = cols[i];
      if (!p || p.type === 'text') continue;
      const lost = body.some((r) => {
        const raw = (r[i + 1] ?? '').trim();
        const v = raw ? readers[i]?.(raw) : undefined;
        return !!raw && (typeof v !== 'object' || ('whole' in v && !v.whole));
      });
      if (!lost) continue;
      const text = await api.db.propertyCreate({ databaseId: made.schema.database.id, name: `${p.name} (text)`, type: 'text' });
      await api.db.propertyDelete({ id: p.id });
      cols[i] = text;
      readers[i] = columnReader(text, [], rules, true);
    }
    for (const [n, r] of body.entries()) {
      const words = (i: number): CellValue => ({ t: 'text', v: rich?.[n]?.[i] ?? (r[i] ? [{ text: r[i] }] : []) });
      const values: Record<Id, CellValue> = { [primary]: words(0) };
      cols.forEach((p, i) => {
        const raw = r[i + 1] ?? '';
        if (!p || !raw) return;
        if (p.type === 'text') values[p.id] = words(i + 1);
        else {
          const v = readers[i]?.(raw);
          if (typeof v === 'object') values[p.id] = v.value;
        }
      });
      await api.db.rowCreate({ databaseId: made.schema.database.id, values });
    }
    useTree.getState().upsert([made.page]);
    return made;
  } catch (e) {
    if (made) await api.page.delete({ ids: [made.page.id] }).catch(() => undefined);
    notify.fromError(e, "Couldn’t make a database of that table");
    return null;
  }
}

/** The heading above a block, for the name of what it becomes; else the page's own. */
export function headingAbove(doc: PMNode, pos: number): string {
  let title = '';
  doc.nodesBetween(0, pos, (n, p) => {
    if (n.type.name === 'heading' && p < pos && n.textContent.trim()) title = n.textContent.trim();
    return !n.isTextblock;
  });
  return title.slice(0, 200);
}

const nameFor = (editor: Editor, pos: number) => headingAbove(editor.state.doc, pos) || useTree.getState().byId.get(editorContext(editor).ownerId)?.title || 'Table';

/** Puts a block in the place of the table, when it is still the same table. */
function replaceTable(editor: Editor, blockId: string, was: PMNode, node: PMNode): boolean {
  let done = false;
  editor.state.doc.descendants((n, pos) => {
    if (done || n.type.name !== 'blockContainer' || n.attrs.id !== blockId) return !done;
    if (n.firstChild?.eq(was)) {
      editor.view.dispatch(editor.state.tr.replaceWith(pos + 1, pos + 1 + was.nodeSize, node));
      done = true;
    }
    return false;
  });
  return done;
}

export async function turnTableIntoDatabase(editor: Editor, blockId: string, table: PMNode, pos: number): Promise<void> {
  const rows = tableText(table);
  const headed = !!table.attrs.headerRow;
  const header = headed ? rows[0] : rows[0].map((_, i) => (i ? `Column ${i + 1}` : 'Name'));
  const rich = tableRich(table);
  const made = await databaseFromRows(editor, nameFor(editor, pos), header, headed ? rows.slice(1) : rows, headed ? rich.slice(1) : rich);
  if (!made) return;
  const ok = replaceTable(editor, blockId, table, editor.schema.nodes.databaseView.create({ databaseId: made.schema.database.id, viewId: made.schema.views[0]?.id ?? null, linked: false, height: null }));
  if (ok) return;
  await api.page.delete({ ids: [made.page.id] }).catch(() => undefined);
  notify.info('The table changed meanwhile, so it was left as it is', { description: 'Try again when nobody types in it.' });
}

export async function turnTableIntoSpreadsheet(editor: Editor, blockId: string, table: PMNode, pos: number): Promise<void> {
  const ctx = editorContext(editor);
  const rows = tableText(table);
  try {
    const res = await api.sheet.workbookCreate({ workspaceId: ctx.workspaceId, parentId: ctx.parentPageId, title: nameFor(editor, pos) });
    const sheet = res.sheets[0];
    if (sheet) await api.sheet.setCells({ sheetId: sheet.id, edits: rows.flatMap((r, row) => r.map((c, col) => ({ row, col, input: c || null }))), visible: { r0: 0, c0: 0, r1: rows.length, c1: rows[0].length } });
    useTree.getState().upsert([res.page]);
    if (!replaceTable(editor, blockId, table, editor.schema.nodes.sheetEmbed.create({ workbookId: res.page.id, sheetId: sheet?.id ?? null, range: '' }))) await api.page.delete({ ids: [res.page.id] }).catch(() => undefined);
  } catch (e) {
    notify.fromError(e, "Couldn’t make a spreadsheet of that table");
  }
}
