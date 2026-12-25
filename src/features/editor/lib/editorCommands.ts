/**
 * Editor actions shared by the slash menu, block menu, bubble toolbar and palette: block creation (text types, atoms,
 * tables, columns, sub-pages, databases, spreadsheets), mentions, move-to-page.
 */
import type { Editor } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import { api } from '@/backend';
import type { DateValue, Id, Layout, TipTapDoc, TipTapNode } from '@/backend/types';
import { navigate } from '@/app/router';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { isTextContent, type TurnIntoTarget } from './blockTypes';
import {
  cloneWithNewIds,
  currentBlock,
  deleteBlocks,
  infoAt,
  insertBlock,
  isEmptyParagraph,
  makeContainer,
  targetAttrs,
  turnInto,
  type BlockInfo,
  placeAsset,
} from './blocks';
import { moveDateReminders } from './dateReminders';
import { editorContext } from './context';
import { starterProperties, starterView } from './databaseStarters';
import { rememberPage } from './pageInfo';
import { normaliseDocJson } from './normalize';
import { openSheetRange } from './sheetRangeOverlay';

const dispatchOf = (editor: Editor) => (tr: Parameters<Editor['view']['dispatch']>[0]) => editor.view.dispatch(tr);

/** Text-type targets convert the current text block; otherwise a new block is inserted below. */
export function applyTextType(editor: Editor, t: TurnIntoTarget): void {
  const info = currentBlock(editor.state);
  const type = editor.schema.nodes[t.type];
  if (!type) return;
  if (info && (isTextContent(info.content) || info.content.type.name === 'codeBlock')) {
    turnInto(editor.state, dispatchOf(editor), [info], t);
    editor.view.focus();
    return;
  }
  const node = type.create(targetAttrs(t, null));
  insertBlock(editor.state, dispatchOf(editor), node, { focus: 'inside' });
  editor.view.focus();
}

export function insertAtom(editor: Editor, name: string, attrs: Record<string, unknown> | null = null, focus: 'node' | 'after' = 'node'): number | null {
  const type = editor.schema.nodes[name];
  if (!type) return null;
  const pos = insertBlock(editor.state, dispatchOf(editor), type.create(attrs), { replaceEmpty: true, focus });
  editor.view.focus();
  return pos;
}

/**
 * A photo or file was chosen for the empty block at `pos`: show it and go on writing under it. The file window takes
 * the focus with it, so without this the next words went nowhere. Someone who is writing elsewhere by then stays there.
 */
export function fillAsset(editor: Editor, pos: number, attrs: Record<string, unknown>): void {
  const { state, view } = editor;
  const sel = state.selection;
  const at = document.activeElement;
  const block = view.nodeDOM(pos);
  const elsewhere = view.hasFocus() ? !(sel instanceof NodeSelection && sel.from === pos) : !!at && at !== document.body && !(block instanceof HTMLElement && block.contains(at));
  const tr = placeAsset(state, pos, attrs, !elsewhere);
  if (!tr) return;
  view.dispatch(tr);
  if (!elsewhere) view.focus();
}

export function insertTable(editor: Editor, rows = 3, cols = 3): void {
  const { schema } = editor;
  const table = schema.nodes.table.create(
    { headerRow: true, headerCol: false, colWidths: Array.from({ length: cols }, () => 160), cellColors: {} },
    Array.from({ length: rows }, () => schema.nodes.tableRow.create(null, Array.from({ length: cols }, () => schema.nodes.tableCell.create()))),
  );
  insertBlock(editor.state, dispatchOf(editor), table, { replaceEmpty: true, focus: 'inside' });
  editor.view.focus();
}

export function insertColumns(editor: Editor, n: number): void {
  const { schema } = editor;
  const count = Math.max(2, Math.min(5, n));
  const cols = Array.from({ length: count }, () =>
    schema.nodes.column.create(null, schema.nodes.blockGroup.create(null, makeContainer(schema, schema.nodes.paragraph.create()))),
  );
  const list = schema.nodes.columnList.create({ widths: Array.from({ length: count }, () => Math.round((1 / count) * 1000) / 1000) }, cols);
  const pos = insertBlock(editor.state, dispatchOf(editor), list, { replaceEmpty: true, focus: 'node' });
  if (pos != null) {
    // Caret into the first column.
    const $p = editor.state.doc.resolve(pos + 1);
    const sel = TextSelection.near(editor.state.doc.resolve($p.pos + 4));
    editor.view.dispatch(editor.state.tr.setSelection(sel));
  }
  editor.view.focus();
}

function newPageParent(editor: Editor): Id | null {
  return editorContext(editor).parentPageId;
}

/** "Page": create a sub-page, leave a `pageRef` block, open it. */
export async function createSubPage(editor: Editor, opts: { title?: string; open?: boolean; link?: 'ref' | 'mention' | 'pageLink' } = {}): Promise<Id | null> {
  try {
    const meta = await useTree.getState().createPage({ parentId: newPageParent(editor), title: opts.title ?? '' });
    rememberPage(meta);
    const how = opts.link ?? 'ref';
    if (how === 'mention') insertPageMention(editor, meta.id);
    else insertAtom(editor, how === 'pageLink' ? 'pageLink' : 'pageRef', { pageId: meta.id }, 'after');
    if (opts.open !== false) navigate({ t: 'page', id: meta.id });
    return meta.id;
  } catch (e) {
    notify.fromError(e, "Couldn’t create the page");
    return null;
  }
}

export function insertRowMention(editor: Editor, rowId: Id, title: string): void {
  const node = editor.schema.nodes.mention.create({ kind: 'row', rowId, label: title || 'Untitled' });
  editor.chain().focus().insertContent([node.toJSON(), { type: 'text', text: ' ' }]).run();
}

/** `at`: one heading of the page. */
export function insertPageMention(editor: Editor, pageId: Id, at?: { blockId: string; text: string }): void {
  const node = editor.schema.nodes.mention.create({ kind: 'page', pageId, date: null, reminderId: null, ...(at ? { blockId: at.blockId, heading: at.text } : {}) });
  editor.chain().focus().insertContent([node.toJSON(), { type: 'text', text: ' ' }]).run();
}

/** A template's blocks at the caret, as one step: in place of an empty line, else under the block the caret is in. */
export async function insertTemplate(editor: Editor, templateId: string): Promise<void> {
  try {
    const { doc } = await api.template.get({ templateId });
    if (editor.isDestroyed || !editor.isEditable) return;
    const blocks = (doc.content[0]?.content ?? []).map((n) => editor.schema.nodeFromJSON(n));
    if (!blocks.length) return void notify.info('That template is empty');
    const { state } = editor;
    const info = currentBlock(state);
    const tr = state.tr;
    const at = !info ? 1 : isEmptyParagraph(info) && !info.group ? info.pos : info.end;
    if (info && at === info.pos) tr.replaceWith(info.pos, info.end, blocks);
    else tr.insert(at, blocks);
    tr.setSelection(Selection.near(tr.doc.resolve(at + 1)));
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  } catch (e) {
    notify.fromError(e, 'Couldn’t insert the template');
  }
}

export function insertDateMention(editor: Editor, date: DateValue): void {
  const node = editor.schema.nodes.mention.create({ kind: 'date', pageId: null, date, reminderId: null });
  editor.chain().focus().insertContent([node.toJSON(), { type: 'text', text: ' ' }]).run();
}

/** Inline / full-page databases (slash "Table view" … "Database full page"). */
const LAYOUT_TITLES: Record<Layout, string> = { table: 'Table', board: 'Board', list: 'List', calendar: 'Calendar', gallery: 'Gallery', chart: 'Chart' };

/** `base`, or `base 2`, `base 3` … when a live page under the same parent already has that title. */
function uniqueChildTitle(parentId: Id | null, base: string): string {
  const taken = new Set<string>();
  for (const m of useTree.getState().byId.values()) if (m.parentId === parentId && !m.deletedAt) taken.add(m.title);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export async function insertDatabase(editor: Editor, layout: Layout, opts: { fullPage?: boolean } = {}): Promise<void> {
  const ctx = editorContext(editor);
  try {
    // An inline database is named after its layout ("Board", "Board 2" …) so pickers and search can tell this page's
    // databases apart (ED-N07); a full-page database starts untitled with its title focused.
    const title = opts.fullPage ? '' : uniqueChildTitle(ctx.parentPageId, LAYOUT_TITLES[layout]);
    const res = await api.db.create({ workspaceId: ctx.workspaceId, parentId: ctx.parentPageId, title, inline: !opts.fullPage, properties: starterProperties(layout) });
    useTree.getState().upsert([res.page]);
    rememberPage(res.page);
    if (opts.fullPage) {
      insertAtom(editor, 'pageRef', { pageId: res.page.id }, 'after');
      navigate({ t: 'page', id: res.page.id });
      return;
    }
    let viewId: Id | null = res.schema.views[0]?.id ?? null;
    if (layout !== 'table') {
      const name = LAYOUT_TITLES[layout];
      if (viewId) {
        const v = await api.db.viewUpdate({ id: viewId, patch: { layout, name, ...starterView(layout, res.schema) } }).catch(() => null);
        viewId = v?.id ?? viewId;
      } else {
        const v = await api.db.viewCreate({ databaseId: res.schema.database.id, name, layout });
        viewId = v.id;
      }
    }
    insertAtom(editor, 'databaseView', { databaseId: res.schema.database.id, viewId, linked: false, height: null }, 'after');
  } catch (e) {
    notify.fromError(e, "Couldn’t create the database");
  }
}

export function insertLinkedDatabase(editor: Editor, databaseId: Id, viewId: Id | null = null): void {
  insertAtom(editor, 'databaseView', { databaseId, viewId, linked: true, height: null }, 'after');
}

export async function insertSpreadsheet(editor: Editor): Promise<void> {
  const ctx = editorContext(editor);
  try {
    const res = await api.sheet.workbookCreate({ workspaceId: ctx.workspaceId, parentId: ctx.parentPageId, title: uniqueChildTitle(ctx.parentPageId, 'Spreadsheet') });
    useTree.getState().upsert([res.page]);
    rememberPage(res.page);
    insertAtom(editor, 'sheetEmbed', { workbookId: res.page.id, sheetId: res.sheets[0]?.id ?? null, range: '' }, 'after');
  } catch (e) {
    notify.fromError(e, "Couldn’t create the spreadsheet");
  }
}

/**
 * "/sheet" → an existing spreadsheet (SH-31): embed it (its first sheet, whole) and offer the sheet and range at once.
 */
export function insertExistingSpreadsheet(editor: Editor, workbookId: Id): void {
  const pos = insertAtom(editor, 'sheetEmbed', { workbookId, sheetId: null, range: '' }, 'after');
  const info = pos == null ? null : infoAt(editor.state.doc, pos);
  if (!info) return;
  const at = info.contentPos;
  // A frame later: the embed is laid out, so the settings open under its header.
  requestAnimationFrame(() => openSheetRange(editor, at));
}

/** Move blocks to the end of another page (block menu "Move to…"). */
export async function moveBlocksToPage(editor: Editor, blocks: BlockInfo[], targetId: Id): Promise<void> {
  if (!blocks.length) return;
  const copies = blocks.map((b) => cloneWithNewIds(b.node));
  const json = copies.map((n) => n.toJSON() as TipTapNode);
  try {
    const target = await api.page.get({ id: targetId });
    const doc = normaliseDocJson(target.doc);
    const group = doc.content[0];
    const existing = group.content ?? [];
    const onlyEmpty = existing.length === 1 && existing[0].content?.[0]?.type === 'paragraph' && !existing[0].content?.[0]?.content?.length;
    group.content = [...(onlyEmpty ? [] : existing), ...json];
    await api.page.saveDoc({ ownerId: targetId, ownerKind: 'page', doc: doc as TipTapDoc, baseRev: target.docRev });
    // This page's own inline databases go with their blocks (otherwise leaving this page would trash them).
    const ownerId = editorContext(editor).ownerId;
    const dbIds: Id[] = [];
    for (const b of blocks) {
      b.node.descendants((n) => {
        if (n.type.name === 'databaseView' && !n.attrs.linked && typeof n.attrs.databaseId === 'string') dbIds.push(n.attrs.databaseId);
        return true;
      });
    }
    const tree = useTree.getState();
    for (const id of dbIds) {
      const m = tree.byId.get(id);
      if (m?.flags.inline && m.parentId === ownerId) {
        const moved = await api.page.move({ id, parentId: targetId }).catch(() => null);
        if (moved) tree.upsert([moved]);
      }
    }
    await moveDateReminders(editor, copies, targetId);
    deleteBlocks(editor.state, dispatchOf(editor), blocks);
    const title = target.meta.title || 'Untitled';
    notify.success(`Moved to ${title}`, { action: { label: 'Open', onClick: () => navigate({ t: 'page', id: targetId }) } });
  } catch (e) {
    notify.fromError(e, "Couldn’t move those blocks");
  }
}

/** Replace the current (empty) block or insert after it, selecting a node block for configuration. */
export function selectNodeAt(editor: Editor, pos: number): void {
  try {
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
  } catch {
    /* not selectable */
  }
}

export function isOnEmptyLine(editor: Editor): boolean {
  return isEmptyParagraph(currentBlock(editor.state));
}

export function fragmentOf(nodes: PMNode[]): Fragment {
  return Fragment.from(nodes);
}
