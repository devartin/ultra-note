/**
 * Clipboard and drops (§7.7). Copy writes `application/x-emp-blocks` ({v:1, vaultId, blocks}), `text/html` (semantic,
 * plus the same JSON in `data-emp`) and `text/plain` (markdown). Paste tries internal JSON → sanitised HTML →
 * markdown → plain text; images and files go to the asset store; a lone URL becomes a link (internal links offer
 * "Paste as mention"); TSV/CSV grids offer table / database / spreadsheet. ⌘⇧V pastes plain text.
 */
import { Extension, type Editor } from '@tiptap/core';
import { DOMParser as PMDOMParser, Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { api } from '@/backend';
import type { TipTapNode } from '@/backend/types';
import { useVault } from '@/stores/vault';
import { notify } from '@/stores/toasts';
import { CONTAINER } from '../lib/blockTypes';
import { cloneWithNewIds, deleteBlocks, isEmptyParagraph, currentBlock } from '../lib/blocks';
import { editorContext } from '../lib/context';
import { blocksToHtml, extractEmpPayload, normalisePastedHtml } from '../lib/html';
import { isAllowedHref, normaliseHref, parseInternalHref, parseRowHref } from '../lib/links';
import { rowInfo } from '../lib/rowInfo';
import { blocksToMarkdown, gridToTable, looksLikeMarkdown, markdownToBlocks, parseGrid } from '../lib/markdown';
import { cellAt, cellsOf, clearAcrossCells, inlineOf, linesInline, parseTabGrid, pasteCells } from '../lib/tables';
import { uploadBlob } from '../lib/assets';
import { openOverlay } from '../menus/overlay';
import { normaliseDocJson } from '../lib/normalize';
import { pageInfo } from '../lib/pageInfo';
import { pasteBlocks } from '../lib/pasteBlocks';
import { blockSelectionKey, selectedBlocks } from './blockSelection';

export const EMP_MIME = 'application/x-emp-blocks';

interface Payload {
  v: 1;
  vaultId: string | null;
  blocks: TipTapNode[];
  openStart: number;
  openEnd: number;
}

const vaultId = () => useVault.getState().status?.vaultId ?? null;

let plainNext = false;
/** Called by the ⌘⇧V keydown so the following paste is treated as plain text. */
export function markPlainPaste(): void {
  plainNext = true;
  setTimeout(() => (plainNext = false), 500);
}

/** Containers inside a slice/fragment (the outermost ones). */
function containersIn(frag: Fragment): PMNode[] {
  const out: PMNode[] = [];
  const walk = (f: Fragment) =>
    f.forEach((n) => {
      if (n.type.name === CONTAINER) out.push(n);
      else if (!n.isTextblock && !n.isAtom) walk(n.content);
    });
  walk(frag);
  return out;
}

function sliceOfBlocks(blocks: PMNode[]): Slice {
  return new Slice(Fragment.from(blocks), 0, 0);
}

export function currentCopySlice(state: EditorState): { slice: Slice; blocks: PMNode[]; whole: boolean } | null {
  const sel = selectedBlocks(state);
  if (sel.length) return { slice: sliceOfBlocks(sel.map((b) => b.node)), blocks: sel.map((b) => b.node), whole: true };
  if (state.selection.empty) return null;
  const slice = state.selection.content();
  return { slice, blocks: containersIn(slice.content), whole: false };
}

export function writeClipboard(data: DataTransfer, state: EditorState): boolean {
  const c = currentCopySlice(state);
  if (!c) return false;
  const json = c.slice.toJSON() ?? { content: [] };
  const payload: Payload = { v: 1, vaultId: vaultId(), blocks: (json.content ?? []) as TipTapNode[], openStart: json.openStart ?? 0, openEnd: json.openEnd ?? 0 };
  const blocksJson = c.blocks.map((b) => b.toJSON() as TipTapNode);
  data.clearData();
  data.setData(EMP_MIME, JSON.stringify(payload));
  data.setData('text/html', blocksToHtml(blocksJson, payload));
  data.setData('text/plain', c.whole || c.blocks.length > 1 ? blocksToMarkdown(blocksJson) : state.doc.textBetween(state.selection.from, state.selection.to, '\n', ' '));
  return true;
}

/** Copy the given blocks as markdown text (block menu → Copy as Markdown). */
export async function copyAsMarkdown(blocks: PMNode[]): Promise<void> {
  const md = blocksToMarkdown(blocks.map((b) => b.toJSON() as TipTapNode));
  await navigator.clipboard.writeText(md);
  notify.success('Copied as Markdown');
}

// ───────────────────────────────────────────────────────────────────────────── paste

function regenerateSlice(slice: Slice): Slice {
  let frag = Fragment.empty;
  slice.content.forEach((n) => (frag = frag.addToEnd(regenerateTree(n))));
  return new Slice(frag, slice.openStart, slice.openEnd);
}

function regenerateTree(n: PMNode): PMNode {
  if (n.type.name === CONTAINER) return cloneWithNewIds(n);
  if (n.isText || n.isLeaf) return n;
  let frag = Fragment.empty;
  n.content.forEach((c) => (frag = frag.addToEnd(regenerateTree(c))));
  return n.copy(frag);
}

/** Pictures and files of another workspace file can't be resolved: replace them with a note (§7.7). */
function dropForeignAssets(nodes: TipTapNode[]): TipTapNode[] {
  const fix = (n: TipTapNode): TipTapNode => {
    if (n.type === 'image' || n.type === 'file') {
      return { type: 'paragraph', content: [{ type: 'text', text: n.type === 'image' ? '[Image from another workspace. Copy the picture itself to bring it here.]' : '[File from another workspace. Add the file itself to bring it here.]', marks: [{ type: 'italic' }] }] };
    }
    if (n.type === 'callout' && (n.attrs?.icon as { t?: string } | undefined)?.t === 'asset') return { ...n, attrs: { ...n.attrs, icon: { t: 'lucide', v: 'lightbulb' } } };
    return n.content ? { ...n, content: n.content.map(fix) } : n;
  };
  return nodes.map(fix);
}

function payloadToSlice(schema: Schema, p: Payload): Slice | null {
  try {
    const blocks = p.vaultId && p.vaultId === vaultId() ? p.blocks : dropForeignAssets(p.blocks);
    return regenerateSlice(Slice.fromJSON(schema, { content: blocks, openStart: p.openStart, openEnd: p.openEnd }));
  } catch {
    return null;
  }
}

function blocksSlice(schema: Schema, blocks: TipTapNode[]): Slice | null {
  if (!blocks.length) return null;
  try {
    const doc = normaliseDocJson({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: blocks }] });
    const nodes = (doc.content[0].content ?? []).map((b) => schema.nodeFromJSON(b));
    return new Slice(Fragment.from(nodes), 0, 0);
  } catch {
    return null;
  }
}

/**
 * Paste into a table cell, which holds text only. Copied cells go over the table from this cell on; anything else becomes
 * text in the cell, one line per block, and what is not text (pictures, files) goes below the table. False when the usual
 * paste is right (a plain line).
 */
function pasteIntoCell(view: EditorView, slice: Slice | null, text: string): boolean {
  const { state } = view;
  const { schema } = state;
  const cells = (slice && cellsOf(slice)) ?? (slice ? null : parseTabGrid(text)?.map((row) => row.map((v) => linesInline(schema, v)))) ?? null;
  const { tr } = state;
  if (cells && (cells.length > 1 || cells[0].length > 1)) {
    view.dispatch(pasteCells(state, tr, cells).setMeta('uiEvent', 'paste').scrollIntoView());
    return true;
  }
  const { inline, blocks } = slice ? inlineOf(slice) : { inline: linesInline(schema, text), blocks: [] };
  if (!inline.size && !blocks.length) return false;
  if (inline.size) {
    const { from, to } = tr.selection;
    tr.replaceWith(from, to, inline);
    tr.setSelection(TextSelection.create(tr.doc, from + inline.size));
  }
  const at = blocks.length ? cellAt(tr.selection.$from) : null;
  if (at) tr.insert(at.tablePos + at.table.nodeSize + 1, blocks);
  view.dispatch(tr.setMeta('uiEvent', 'paste').scrollIntoView());
  return true;
}

/** The clipboard's HTML as the editor would read it. */
function htmlSlice(schema: Schema, html: string): Slice | null {
  const holder = htmlHolder(html);
  return holder && PMDOMParser.fromSchema(schema).parseSlice(holder);
}

/** The same as whole blocks, each with an id of its own. (As a slice, a second block lost its container.) */
function htmlBlocks(schema: Schema, html: string): PMNode[] {
  const holder = htmlHolder(html);
  const group = holder && PMDOMParser.fromSchema(schema).parse(holder).firstChild;
  const blocks: PMNode[] = [];
  group?.forEach((b) => blocks.push(cloneWithNewIds(b)));
  return blocks;
}

function htmlHolder(html: string): HTMLElement | null {
  const clean = normalisePastedHtml(html);
  if (!clean) return null;
  // Not in the live document: a picture there would be fetched before anybody agreed to it.
  const holder = document.implementation.createHTMLDocument('').createElement('div');
  holder.innerHTML = clean;
  holder.querySelectorAll('br.Apple-interchange-newline').forEach((e) => e.remove());
  return holder;
}

/** Insert whole blocks: replaces an empty current block, otherwise goes after it. */
export function insertBlocksSlice(view: EditorView, slice: Slice): void {
  const state = view.state;
  const blocks = selectedBlocks(state);
  let tr = state.tr;
  if (blocks.length) {
    deleteBlocks(state, (t) => (tr = t), blocks);
    tr.setMeta(blockSelectionKey, { clear: true });
  }
  const st = state.apply(tr);
  const info = currentBlock(st);
  const onlyInline = slice.content.childCount === 1 && slice.openStart > 0;
  if (onlyInline || (!info && !slice.content.firstChild)) {
    view.dispatch(tr.replaceSelection(slice).scrollIntoView());
    return;
  }
  const allContainers = slice.content.firstChild?.type.name === CONTAINER;
  if (!info || !allContainers) {
    view.dispatch(tr.replaceSelection(slice).scrollIntoView());
    return;
  }
  // Text block with text: let ProseMirror merge the first/last blocks into the surrounding text. A table cell holds no
  // blocks (ProseMirror would split the table): they go below the table.
  if (!isEmptyParagraph(info) && !cellAt(st.selection.$from) && st.selection.$from.parent.isTextblock && st.selection.$from.parent.content.size) {
    view.dispatch(tr.replaceSelection(slice).scrollIntoView());
    return;
  }
  const at = isEmptyParagraph(info) ? info.pos : info.end;
  if (isEmptyParagraph(info) && !info.group) tr.replaceWith(tr.mapping.map(info.pos), tr.mapping.map(info.end), slice.content);
  else tr.insert(tr.mapping.map(at), slice.content);
  const end = tr.mapping.map(at) + slice.content.size;
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.max(0, Math.min(end - 2, tr.doc.content.size))), -1));
  } catch {
    /* keep */
  }
  view.dispatch(tr.scrollIntoView());
}

/** Several pasted blocks: beside each other from the line the caret is in. False when that is not what this is. */
function insertSeveral(view: EditorView, blocks: PMNode[]): boolean {
  if (blocks.length < 2) return false;
  if (!selectedBlocks(view.state).length) {
    const tr = pasteBlocks(view.state, blocks);
    if (tr) {
      view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView());
      return true;
    }
    if (!isEmptyParagraph(currentBlock(view.state)) || !view.state.selection.empty) return false;
  }
  insertBlocksSlice(view, sliceOfBlocks(blocks));
  return true;
}

function insertImageFiles(editor: Editor, files: File[], at?: number): void {
  const view = editor.view;
  const { schema } = view.state;
  const ws = editorContext(editor).workspaceId;
  const images = files.filter((f) => /^image\/(png|jpe?g|gif|webp|avif|svg\+xml)$/.test(f.type));
  const others = files.filter((f) => !images.includes(f));
  const nodes: PMNode[] = images.map((f) =>
    schema.nodes[CONTAINER].create(null, schema.nodes.image.create({ assetId: null, width: null, align: 'center', caption: '', pendingUrl: URL.createObjectURL(f) })),
  );
  if (nodes.length) {
    if (at != null) {
      const $at = view.state.doc.resolve(at);
      const info = currentBlock(view.state.apply(view.state.tr.setSelection(TextSelection.near($at))));
      const pos = info ? info.end : view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.insert(pos, Fragment.from(nodes)));
    } else insertBlocksSlice(view, sliceOfBlocks(nodes));
  }
  for (const f of others) {
    const toastId = notify.info(`Adding ${f.name}…`);
    void uploadBlob(ws, f, f.name)
      .then((asset) => {
        if (toastId) notify.dismiss(toastId);
        const node = schema.nodes[CONTAINER].create(null, schema.nodes.file.create({ assetId: asset.id }));
        insertBlocksSlice(editor.view, sliceOfBlocks([node]));
      })
      .catch((e) => {
        if (toastId) notify.dismiss(toastId);
        notify.fromError(e, `Couldn’t upload ${f.name}`);
      });
  }
}

function pasteUrl(editor: Editor, url: string): boolean {
  const view = editor.view;
  const { state } = view;
  const href = normaliseHref(url);
  if (!href) return false;
  const linkMark = state.schema.marks.link.create({ href });
  const { from, to, empty } = state.selection;
  if (!empty) {
    view.dispatch(state.tr.addMark(from, to, linkMark));
    return true;
  }
  // A row's link ("Copy link" of a task, a client, a payment) is that row at once: its title follows it.
  const row = parseRowHref(href);
  if (row) {
    view.dispatch(state.tr.replaceSelectionWith(state.schema.nodes.mention.create({ kind: 'row', rowId: row, label: rowInfo(row)?.title ?? null }), false));
    return true;
  }
  // A link to one of this workspace's pages ("Copy link") reads as the page's title, not as emp://page/<id> (ED-28).
  const internal = parseInternalHref(href);
  if (!internal) {
    view.dispatch(state.tr.replaceSelectionWith(state.schema.text(url.trim(), [linkMark]), false));
    return true;
  }
  const offerMention = (pos: number, text: string) =>
    requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      const c = view.coordsAtPos(pos);
      openOverlay({ kind: 'pastePrompt', editorId: editor.instanceId, pos, to: pos + text.length, rect: { x: c.left, y: c.bottom + 4, width: 0, height: 0 }, data: { mode: 'mention', pageId: internal.pageId, blockId: internal.blockId } });
    });
  const known = pageInfo(internal.pageId);
  const label = known ? known.title || 'Untitled' : 'Page';
  view.dispatch(state.tr.replaceSelectionWith(state.schema.text(label, [linkMark]), false));
  if (known) {
    offerMention(from, label);
    return true;
  }
  // Not in the sidebar: a page in the trash (pageInfo has no title for it) or one not loaded yet. Read its title, then
  // rename the link where it now is, unless it was edited meanwhile; an unknown page reads as mentions show it.
  let at = from;
  const follow = ({ transaction }: { transaction: Transaction }) => {
    at = transaction.mapping.map(at);
  };
  editor.on('transaction', follow);
  void api.page
    .getMeta({ ids: [internal.pageId] })
    .then((list) => list.find((m) => m.id === internal.pageId) ?? null)
    .catch(() => null)
    .then((meta) => {
      editor.off('transaction', follow);
      if (editor.isDestroyed) return;
      const text = meta ? meta.title || 'Untitled' : 'Deleted page';
      const cur = editor.view.state;
      const end = at + label.length;
      if (end > cur.doc.content.size || cur.doc.textBetween(at, end) !== label) return;
      const mark = cur.doc.resolve(at + 1).marks().find((m) => m.type === linkMark.type);
      if (mark?.attrs.href !== href) return;
      if (text !== label) editor.view.dispatch(cur.tr.replaceWith(at, end, cur.schema.text(text, [mark])));
      if (meta && !meta.deletedAt) offerMention(at, text);
    });
  return true;
}

function pasteGrid(editor: Editor, rows: string[][]): void {
  const view = editor.view;
  const slice = blocksSlice(view.state.schema, [gridToTable(rows)]);
  if (!slice) return;
  const before = view.state.selection.from;
  insertBlocksSlice(view, slice);
  requestAnimationFrame(() => {
    const c = view.coordsAtPos(Math.min(before, view.state.doc.content.size));
    openOverlay({ kind: 'pastePrompt', editorId: editor.instanceId, pos: before, rect: { x: c.left, y: c.top - 40, width: 0, height: 0 }, data: { mode: 'grid', rows } });
  });
}

export const Clipboard = Extension.create({
  name: 'empClipboard',
  priority: 950,
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-v': () => {
        markPlainPaste();
        return false;
      },
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('empClipboard'),
        props: {
          transformPastedHTML: (html) => normalisePastedHtml(html),
          transformPasted: (slice) => regenerateSlice(slice),
          clipboardTextSerializer: (slice) => {
            const blocks = containersIn(slice.content).map((b) => b.toJSON() as TipTapNode);
            return blocks.length > 1 ? blocksToMarkdown(blocks) : slice.content.textBetween(0, slice.content.size, '\n', ' ');
          },
          handleDOMEvents: {
            copy(view, e) {
              if (!e.clipboardData || !writeClipboard(e.clipboardData, view.state)) return false;
              e.preventDefault();
              return true;
            },
            cut(view, e) {
              if (!e.clipboardData || !editor.isEditable || !writeClipboard(e.clipboardData, view.state)) return false;
              e.preventDefault();
              const blocks = selectedBlocks(view.state);
              if (blocks.length) deleteBlocks(view.state, (tr) => view.dispatch(tr.setMeta(blockSelectionKey, { clear: true })), blocks);
              else view.dispatch((clearAcrossCells(view.state) ?? view.state.tr.deleteSelection()).scrollIntoView().setMeta('uiEvent', 'cut'));
              return true;
            },
          },
          handlePaste(view, event) {
            if (!editor.isEditable) return true;
            const data = event.clipboardData;
            if (!data) return false;
            const plain = plainNext;
            plainNext = false;
            const text = data.getData('text/plain');
            const html = data.getData('text/html');
            // Undoing a paste undoes the paste, not the words typed just before it.
            view.dispatch(closeHistory(view.state.tr));
            const cleared = text || html ? clearAcrossCells(view.state) : null;
            if (cleared) view.dispatch(cleared);
            const inCode = view.state.selection.$from.parent.type.spec.code;
            const inCell = !selectedBlocks(view.state).length && !!cellAt(view.state.selection.$from);
            if (inCode) {
              if (!text) return false;
              view.dispatch(view.state.tr.insertText(text.replace(/\r\n?/g, '\n')).scrollIntoView());
              return true;
            }
            if (plain && inCell) return pasteIntoCell(view, null, text) || true;
            if (plain) {
              if (!text.includes('\n')) view.dispatch(view.state.tr.insertText(text).scrollIntoView());
              else {
                const s = blocksSlice(view.state.schema, text.split(/\r?\n/).map((l) => ({ type: 'blockContainer', content: [l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' }] })));
                if (s) insertBlocksSlice(view, s);
              }
              return true;
            }
            // 1. Internal JSON (custom type, or embedded in HTML for WebKitGTK).
            const raw = data.getData(EMP_MIME);
            let payload: Payload | null = null;
            if (raw) {
              try {
                payload = JSON.parse(raw) as Payload;
              } catch {
                payload = null;
              }
            }
            if (!payload && html) payload = extractEmpPayload(html) as Payload | null;
            if (payload && payload.v === 1 && Array.isArray(payload.blocks)) {
              const slice = payloadToSlice(view.state.schema, payload);
              if (slice && inCell && pasteIntoCell(view, slice, text)) return true;
              if (slice) {
                if (slice.openStart === 0) insertBlocksSlice(view, slice);
                else if (!insertSeveral(view, containersIn(slice.content))) view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
                return true;
              }
            }
            // Files and images.
            const files = Array.from(data.files ?? []);
            if (files.length && !html) {
              insertImageFiles(editor, files);
              return true;
            }
            // Grids from Excel / Sheets / TSV on an empty line.
            const info = currentBlock(view.state);
            const emptyLine = isEmptyParagraph(info);
            if (text && emptyLine) {
              const grid = parseGrid(text);
              if (grid && (!html || /<table/i.test(html))) {
                pasteGrid(editor, grid);
                return true;
              }
            }
            // A lone URL → link.
            const trimmed = text.trim();
            if (trimmed && !/\s/.test(trimmed) && (isAllowedHref(trimmed) || /^www\./i.test(trimmed)) && (!html || /^<a[^>]*>[^<]*<\/a>$/i.test(html.replace(/<\/?(meta|span|html|body|head)[^>]*>/gi, '').trim()) || !/<(p|div|h\d|li|table)/i.test(html))) {
              if (pasteUrl(editor, trimmed)) return true;
            }
            if (inCell) {
              const slice = html ? htmlSlice(view.state.schema, html) : text && !parseTabGrid(text) && looksLikeMarkdown(text) ? blocksSlice(view.state.schema, markdownToBlocks(text)) : null;
              return pasteIntoCell(view, slice, text) || true;
            }
            // HTML: several blocks go in one after the other; the rest ProseMirror parses and fits (transformPastedHTML).
            if (html) {
              return insertSeveral(view, htmlBlocks(view.state.schema, html));
            }
            // Markdown.
            if (text && looksLikeMarkdown(text)) {
              const slice = blocksSlice(view.state.schema, markdownToBlocks(text));
              if (slice) {
                insertBlocksSlice(view, slice);
                return true;
              }
            }
            // Plain text: multiple lines become paragraphs.
            if (text && text.includes('\n')) {
              const s = blocksSlice(view.state.schema, text.replace(/\n+$/, '').split(/\r?\n/).map((l) => ({ type: 'blockContainer', content: [l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' }] })));
              if (s) {
                insertBlocksSlice(view, s);
                return true;
              }
            }
            return false;
          },
          handleDrop(view, event, slice, moved) {
            if (!editor.isEditable) return false;
            const files = moved ? [] : Array.from(event.dataTransfer?.files ?? []);
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            if (!files.length) {
              // Text of several lines dropped on a table cell: as pasting it there.
              if (at == null || slice.content.firstChild?.isInline || !cellAt(view.state.doc.resolve(at))) return false;
              event.preventDefault();
              const { inline, blocks } = inlineOf(slice);
              if ((!inline.size && !blocks.length) || (moved && !(view.state.selection instanceof TextSelection))) return true;
              const tr = view.state.tr;
              if (moved) tr.deleteSelection();
              const to = tr.doc.resolve(tr.mapping.map(at));
              if (!cellAt(to)) return true;
              view.dispatch(tr.setSelection(TextSelection.near(to)));
              pasteIntoCell(view, slice, '');
              return true;
            }
            event.preventDefault();
            insertImageFiles(editor, files, at);
            return true;
          },
        },
      }),
    ];
  },
});

export { insertImageFiles };
