/** A photo into today's note: made small enough first, then written with the words above it as one change. */
import { api } from '@/backend';
import type { Id, TipTapDoc, TipTapNode } from '@/backend/types';
import { IMAGE_MAX, uploadBlob } from '@/features/editor/lib/assets';
import { localDay } from '@/features/lifeapps/cells';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import type { Grammar } from './grammar';
import type { Made } from './save';

const LONGEST = 2048;
const QUALITY = 0.85;
/** Formats every part of the app can show as they are. */
const KEEP = /^image\/(?:jpeg|png|gif|webp)$/;

async function decode(file: Blob): Promise<{ width: number; height: number; source: CanvasImageSource; done(): void }> {
  if (typeof createImageBitmap === 'function') {
    const b = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (b) return { width: b.width, height: b.height, source: b, done: () => b.close() };
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('This photo can’t be read');
  }
  return { width: img.naturalWidth, height: img.naturalHeight, source: img, done: () => URL.revokeObjectURL(url) };
}

/** At most 2048 px on its long side; a small picture is kept as it is. */
export async function shrink(file: Blob): Promise<Blob> {
  const p = await decode(file);
  try {
    const k = Math.min(1, LONGEST / Math.max(p.width, p.height));
    if (k === 1 && KEEP.test(file.type) && file.size <= IMAGE_MAX) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(p.width * k));
    canvas.height = Math.max(1, Math.round(p.height * k));
    const g = canvas.getContext('2d');
    if (!g) throw new Error('This photo can’t be read');
    g.drawImage(p.source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', QUALITY));
    if (!blob) throw new Error('This photo can’t be read');
    return blob;
  } finally {
    p.done();
  }
}

const ID = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-';
export function newBlockId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => ID[b & 63]).join('');
}

const container = (id: string, node: TipTapNode): TipTapNode => ({ type: 'blockContainer', attrs: { id, color: null, bg: null, dir: 'auto' }, content: [node] });

/** Lines of one note: a line break inside its paragraph, so a note stays one block. */
export function paragraph(text: string): TipTapNode {
  const content: TipTapNode[] = [];
  text.split('\n').forEach((line, i) => {
    if (i) content.push({ type: 'hardBreak' });
    if (line) content.push({ type: 'text', text: line });
  });
  return { type: 'paragraph', content };
}

/** Puts `nodes` one after the other where a captured note goes. `list` is changed; the ids and the blank it filled are for Undo. */
export function placeBlocks(list: TipTapNode[], nodes: TipTapNode[], place: Grammar['placeInDailyNote']): { ids: string[]; blank: TipTapNode | null } {
  const blocks = nodes.map((n) => container(newBlockId(), n));
  const ids = blocks.map((b) => b.attrs?.id as string);
  // It finds the place by the kind of block, and a picture belongs where a line of text would go.
  const first = container(ids[0], { type: 'paragraph' });
  const blank = place(list, first);
  list.splice(list.indexOf(first), 1, ...blocks);
  return { ids, blank };
}

async function changeDoc(pageId: Id, change: (doc: TipTapDoc) => void): Promise<void> {
  const page = await api.page.get({ id: pageId });
  const doc: TipTapDoc = page.doc ? structuredClone(page.doc) : { type: 'doc', attrs: { schemaVersion: 1 }, content: [] };
  change(doc);
  await api.page.saveDoc({ ownerId: pageId, ownerKind: 'page', doc, baseRev: page.docRev });
}

/** The photo of a note as a block, uploaded once however often the note is written again. */
function pictureOf(photo: File | null): () => Promise<TipTapNode[]> {
  let asset: { id: Id } | null = null;
  return async () => {
    if (!photo) return [];
    if (!asset) {
      const ws = useWorkspace.getState().workspace?.id;
      if (!ws) throw new Error('Open a workspace first');
      asset = await uploadBlob(ws, await shrink(photo), photo.name || 'Photo');
    }
    return [{ type: 'image', attrs: { assetId: asset.id, width: null, align: 'center', caption: '' } }];
  };
}

/** A note as a document of its own: its first line is the title, the rest is the text. */
export function documentWriter(text: string, photo: File | null): () => Promise<Made> {
  const picture = pictureOf(photo);
  const [title, ...rest] = text.trim().split('\n');
  return async () => {
    const lines = rest.join('\n').trim();
    const nodes = [...(lines ? lines.split('\n').map((l) => paragraph(l)) : []), ...(await picture())];
    const page = await useTree.getState().createPage({ parentId: null, title: title.trim() || 'Photo' });
    if (nodes.length)
      await changeDoc(page.id, (doc) => {
        doc.content = [{ type: 'blockGroup', content: nodes.map((n) => container(newBlockId(), n)) }];
      });
    void api.kv.set({ ns: 'ui.gettingStarted', key: 'capture', value: Date.now() }).catch(() => undefined);
    return { place: { t: 'page', id: page.id }, undo: async () => void (await api.page.delete({ ids: [page.id] })) };
  };
}

/** A note of more than one line, a photo, or both, in today's note. */
export function noteWriter(g: Grammar, text: string, photo: File | null): () => Promise<Made> {
  const picture = pictureOf(photo);
  return async () => {
    const nodes: TipTapNode[] = [];
    if (text.trim()) nodes.push(paragraph(text.trim()));
    nodes.push(...(await picture()));
    const meta = await api.daily.noteOpen({ date: localDay() });
    useTree.getState().upsert([meta]);
    let put: { ids: string[]; blank: TipTapNode | null } = { ids: [], blank: null };
    await changeDoc(meta.id, (doc) => {
      let group = doc.content.find((n) => n.type === 'blockGroup');
      if (!group) doc.content.push((group = { type: 'blockGroup', content: [] }));
      put = placeBlocks((group.content ??= []), nodes, g.placeInDailyNote);
    });
    void api.kv.set({ ns: 'ui.gettingStarted', key: 'capture', value: Date.now() }).catch(() => undefined);
    return {
      place: { t: 'page', id: meta.id, blockId: put.ids[0] },
      undo: () => changeDoc(meta.id, (doc) => put.ids.forEach((id, i) => g.takeBackBlock(doc, id, i ? null : put.blank))),
    };
  };
}
