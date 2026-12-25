/**
 * Inline databases live with their block (ED-19). When the last block showing an inline database leaves its page
 * (deleted, cut, or the insert undone) the database moves to Trash, so pickers and search don't fill up with
 * abandoned "Untitled" databases; when the block comes back (undo, redo, paste) the database is restored.
 *
 * Only databases this page made with "/table", "/board" … are touched: `flags.inline`, a child of this page and not an
 * app's. Linked views, full-page databases and app databases never are. Removals wait a moment and are checked again,
 * so moving a block (cut, then paste) does not trash anything.
 */
import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { api } from '@/backend';
import { useTree } from '@/stores/tree';
import { editorContext } from '../lib/context';
import { REMOTE_META } from '../useDocSave';

interface DbState {
  ids: Set<string>;
  /** The last change came from outside this editor (another device's save, a version restore, a reload). */
  remote: boolean;
}

const KEY = new PluginKey<DbState>('empInlineDatabases');
/**
 * Databases moved to Trash this way, across editors: a block cut from one page and pasted into another (or brought
 * back by undo) restores its database wherever it reappears.
 */
const trashed = new Set<string>();
/** Grace period before a removed database is trashed (a cut and paste, or a quick undo, cancels it). */
const TRASH_DELAY_MS = 1500;

function ownedIds(doc: PMNode): Set<string> {
  const out = new Set<string>();
  doc.descendants((n) => {
    if (n.type.name === 'databaseView') {
      if (!n.attrs.linked && typeof n.attrs.databaseId === 'string') out.add(n.attrs.databaseId);
      return false;
    }
    return true;
  });
  return out;
}

function sliceHasDb(slice: Slice | undefined): boolean {
  let hit = false;
  slice?.content.descendants((n) => {
    if (n.type.name === 'databaseView') hit = true;
    return !hit;
  });
  return hit;
}

/** Whether a transaction can have added or removed a database block (typing never scans the document). */
function touchesDatabases(tr: Transaction): boolean {
  return tr.steps.some((step, i) => {
    const s = step as unknown as { from?: number; to?: number; slice?: Slice };
    if (sliceHasDb(s.slice)) return true;
    if (typeof s.from !== 'number' || typeof s.to !== 'number' || s.to <= s.from) return false;
    let hit = false;
    tr.docs[i].nodesBetween(s.from, s.to, (n) => {
      if (n.type.name === 'databaseView') hit = true;
      return !hit;
    });
    return hit;
  });
}

/** The database is this page's own inline database (not linked, not an app's, not a full page). */
function ownedByPage(editor: Editor, databaseId: string): boolean {
  const ctx = editorContext(editor);
  if (ctx.ownerKind !== 'page' || ctx.readOnly || !ctx.ownerId) return false;
  const meta = useTree.getState().byId.get(databaseId);
  return !!meta && meta.kind === 'database' && meta.flags.inline === true && !meta.appInstanceId && meta.parentId === ctx.ownerId;
}

export const InlineDatabases = Extension.create({
  name: 'empInlineDatabases',
  addProseMirrorPlugins() {
    const editor = this.editor;
    const pending = new Map<string, ReturnType<typeof setTimeout>>();
    const trash = (id: string) => {
      pending.delete(id);
      if (ownedIds(editor.state.doc).has(id) || !ownedByPage(editor, id)) return;
      trashed.add(id);
      void api.page.delete({ ids: [id] }).catch(() => trashed.delete(id));
    };
    const restore = (id: string) => {
      const t = pending.get(id);
      if (t !== undefined) {
        clearTimeout(t);
        pending.delete(id);
      }
      if (!trashed.delete(id)) return;
      void api.page
        .restore({ ids: [id] })
        .then((metas) => useTree.getState().upsert(metas))
        .catch(() => undefined);
    };
    return [
      new Plugin<DbState>({
        key: KEY,
        state: {
          init: (_config, state) => ({ ids: ownedIds(state.doc), remote: false }),
          apply: (tr, prev, _old, next) => (tr.docChanged && touchesDatabases(tr) ? { ids: ownedIds(next.doc), remote: !!tr.getMeta(REMOTE_META) } : prev),
        },
        view: () => ({
          update(view, prevState) {
            const b = KEY.getState(prevState);
            const n = KEY.getState(view.state);
            // Content loaded from outside this editor is not the user removing or adding a block.
            if (!b || !n || b === n || n.remote) return;
            const before = b.ids;
            const now = n.ids;
            for (const id of before) {
              if (!now.has(id) && !pending.has(id) && ownedByPage(editor, id)) pending.set(id, setTimeout(() => trash(id), TRASH_DELAY_MS));
            }
            for (const id of now) if (!before.has(id)) restore(id);
          },
          destroy() {
            // Leaving the page settles what is pending now rather than dropping it.
            for (const [id, t] of pending) {
              clearTimeout(t);
              trash(id);
            }
          },
        }),
      }),
    ];
  },
});
