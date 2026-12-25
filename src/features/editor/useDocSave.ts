/**
 * Autosave (§7.8): dirty on change, save after 400ms idle or at most 2s after the first unsaved change; serialise in
 * requestIdleCallback (timeout 300ms) and call `page_save_doc` with `baseRev`. Flushed on blur, route change,
 * visibilitychange, before lock and on window close (registerFlush).
 *
 * Nothing typed is lost:
 * - a flush takes the document in the same tick, before anything is awaited: a row's editor is destroyed right after it;
 * - a copy of the last document taken outlives the editor, so a save that fails after the page was left is tried again;
 * - CONFLICT (the document changed somewhere else) leaves the text here unsaved and says so through `onConflict`. The
 *   person chooses (`keepMine`, `takeTheirs`); leaving without choosing keeps their text, and the other version goes to
 *   the history.
 */
import type { Editor } from '@tiptap/core';
import { useEffect, useSyncExternalStore } from 'react';
import { api, hasCode, errorMessage } from '@/backend';
import type { Id, Rev, TipTapDoc } from '@/backend/types';
import { cancelIdle, requestIdle } from '@/lib/idle';
import { registerFlush } from '@/stores/flush';
import { notify } from '@/stores/toasts';
import { useEditorStatus, type SaveState } from './status';
import { installCloseFlush } from './closeFlush';
import { poolKey, setPooledRev } from './editorPool';

const IDLE_MS = 400;
const MAX_MS = 2000;
const RETRY_MS = 5000;
/** Saves tried after the editor is gone (page left, row closed), 5 s apart. */
const GONE_TRIES = 6;
/** Reads of the stored document while someone else keeps saving it. */
const CONFLICT_TRIES = 3;
export const REMOTE_META = 'emp:remote';

export interface SaverSnapshot {
  state: SaveState;
  savedAt: number | null;
  error: string | null;
  rev: Rev;
  edited: boolean;
}

type Timer = ReturnType<typeof setTimeout>;

const EMPTY: TipTapDoc = { type: 'doc', attrs: { schemaVersion: 1 }, content: [] };

export class DocSaver {
  rev: Rev;
  private dirty = false;
  private idle: Timer | null = null;
  private max: Timer | null = null;
  private inflight: Promise<unknown> | null = null;
  /** Ends the wait for an idle moment of the running save by taking the document at once. */
  private takeNow: (() => void) | null = null;
  /** The document as last taken; all that is left of it once the editor is destroyed. */
  private kept: TipTapDoc | null = null;
  private conflict = false;
  /** Their version, while `takeTheirs` has replaced it in the store by ours (kept in history) and not yet put it back. */
  private theirs: { doc: TipTapDoc; hiddenBy: Rev } | null = null;
  /** Saving makes no sense until the next change (locked). */
  private halted = false;
  private goneTries = 0;
  private listeners = new Set<() => void>();
  private snap: SaverSnapshot;
  onConflict: (() => void) | null = null;
  onSaved: ((rev: Rev) => void) | null = null;

  constructor(
    private editor: Editor,
    readonly ownerId: Id,
    readonly ownerKind: 'page' | 'row',
    rev: Rev,
  ) {
    this.rev = rev;
    this.snap = { state: 'idle', savedAt: null, error: null, rev, edited: false };
    editor.on('update', this.onUpdate);
    editor.on('blur', this.onBlur);
    editor.on('destroy', this.onDestroy);
  }

  get saving(): boolean {
    return !!this.inflight;
  }

  get isDirty(): boolean {
    return this.dirty;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.snap;

  private emit(p: Partial<SaverSnapshot>) {
    this.snap = { ...this.snap, ...p, rev: this.rev };
    this.listeners.forEach((l) => l());
    const g = useEditorStatus.getState();
    if (g.ownerId === this.ownerId) g.set({ state: this.snap.state, savedAt: this.snap.savedAt, error: this.snap.error });
  }

  private onUpdate = ({ transaction }: { transaction: { getMeta(k: string): unknown; docChanged: boolean } }) => {
    if (!transaction.docChanged || transaction.getMeta(REMOTE_META)) return;
    this.markDirty();
  };

  private onBlur = () => {
    // With a conflict open the focus goes to its sheet: that is not leaving.
    if (this.dirty && !this.conflict) void this.save(true);
  };

  /** Emitted while the document can still be read: a pooled editor thrown out with something unsaved. */
  private onDestroy = () => {
    if (this.dirty) void this.flush();
  };

  markDirty(): void {
    this.dirty = true;
    this.halted = false;
    if (this.conflict) return;
    if (this.snap.state !== 'dirty') this.emit({ state: 'dirty', edited: true });
    if (this.idle) clearTimeout(this.idle);
    this.idle = this.timer(IDLE_MS);
    this.max ??= this.timer(MAX_MS);
  }

  /** A timed save. It forgets itself when it fires, so one that finds a save running never blocks the next. */
  private timer(ms: number): Timer {
    const t: Timer = setTimeout(() => {
      if (this.idle === t) this.idle = null;
      if (this.max === t) this.max = null;
      void (this.conflict ? this.flush() : this.save());
    }, ms);
    return t;
  }

  private clearTimers() {
    if (this.idle) clearTimeout(this.idle);
    if (this.max) clearTimeout(this.max);
    this.idle = null;
    this.max = null;
  }

  /** Set the rev after an external change (restore, reload, turn into page). */
  setRev(rev: Rev): void {
    this.rev = rev;
    this.snap = { ...this.snap, rev };
  }

  /** The document as it is now; the last one taken once the editor is gone. Its changes count as handed over. */
  private take(): TipTapDoc {
    if (!this.editor.isDestroyed) this.kept = { type: 'doc', attrs: { schemaVersion: 1 }, content: (this.editor.getJSON() as TipTapDoc).content };
    if (!this.kept) throw new Error('The editor is gone'); // never save an empty document in its place
    this.dirty = false;
    return this.kept;
  }

  /**
   * Save what is pending, for leaving: the document is taken before this returns, so the editor may be destroyed right
   * after, and a conflict is settled without asking (your text stays, the other version goes to the history).
   */
  async flush(): Promise<void> {
    this.clearTimers();
    this.takeNow?.();
    if (this.dirty && !this.editor.isDestroyed) {
      this.take();
      this.dirty = true;
    }
    if (this.inflight) await this.inflight.catch(() => undefined);
    if (!this.dirty || (this.editor.isDestroyed && !this.kept)) return;
    if (!this.conflict) await this.save(true, false);
    if (!this.conflict) return;
    try {
      const other = await this.keepMine();
      sayKeptYours(this.ownerKind, other);
    } catch (e) {
      this.later(e);
    }
  }

  /** `now`: take the document at once instead of waiting for an idle moment. `ask`: a conflict asks the person. */
  private async save(now = false, ask = true): Promise<void> {
    // While another save runs this one is not needed: `alone` schedules it when that one finishes.
    if (this.inflight || this.conflict || !this.dirty) return;
    if (this.editor.isDestroyed && !this.kept) return;
    this.clearTimers();
    this.emit({ state: 'saving' });
    await this.alone(async () => {
      const doc = now || this.editor.isDestroyed ? this.take() : await this.whenIdle();
      try {
        this.saved(await this.write(doc, this.rev));
      } catch (e) {
        this.dirty = true;
        if (hasCode(e, 'CONFLICT')) {
          this.conflict = true;
          this.clearTimers();
          this.emit({ state: 'conflict', error: 'Changed somewhere else' });
          if (!ask) return;
          // Nobody is left to ask once the document was left: settle it as leaving does.
          if (this.onConflict && !this.editor.isDestroyed) this.onConflict();
          else this.idle = this.timer(0);
        } else if (hasCode(e, 'LOCKED')) {
          this.halted = true;
          this.emit({ state: 'error', error: 'Locked' });
        } else {
          this.emit({ state: hasCode(e, 'OFFLINE') ? 'offline' : 'error', error: errorMessage(e) || 'Couldn’t save' });
          this.later(e);
        }
      }
    });
  }

  private whenIdle(): Promise<TipTapDoc> {
    return new Promise((resolve) => {
      const take = () => {
        this.takeNow = null;
        cancelIdle(id);
        resolve(this.take());
      };
      const id = requestIdle(take, { timeout: 300 });
      this.takeNow = take;
    });
  }

  /** Run `job` as the only save, then save what changed meanwhile. */
  private async alone<T>(job: () => Promise<T>): Promise<T> {
    while (this.inflight) await this.inflight.catch(() => undefined);
    const run = job().finally(() => {
      this.inflight = null;
      if (this.dirty && !this.conflict && !this.halted && !this.idle) this.idle = this.timer(IDLE_MS);
    });
    this.inflight = run;
    return run;
  }

  private async write(doc: TipTapDoc, baseRev: Rev): Promise<Rev> {
    return (await api.page.saveDoc({ ownerId: this.ownerId, ownerKind: this.ownerKind, doc, baseRev })).rev;
  }

  private saved(rev: Rev): void {
    this.rev = rev;
    this.goneTries = 0;
    // Also when the page was left meanwhile: coming back must not mistake this save for someone else's change.
    setPooledRev(poolKey(this.ownerKind, this.ownerId), rev);
    if (!this.dirty) this.kept = null;
    this.emit({ state: this.dirty ? 'dirty' : 'saved', savedAt: Date.now(), error: null });
    this.onSaved?.(rev);
  }

  /** Try again in a moment. With the editor gone only a few times, and never for a document that was deleted. */
  private later(e: unknown): void {
    if (this.editor.isDestroyed) {
      const deleted = hasCode(e, 'NOT_FOUND');
      if (deleted || ++this.goneTries >= GONE_TRIES) {
        this.dirty = false;
        if (!deleted) notify.fromError(e, 'Your last changes couldn’t be saved');
        return;
      }
    }
    this.idle ??= this.timer(RETRY_MS);
  }

  // ── changed somewhere else

  /** Ask again which version to keep (the conflict was closed without choosing). */
  askAgain(): void {
    if (this.conflict) this.onConflict?.();
  }

  /** Both versions, to choose from. */
  async compare(): Promise<{ mine: TipTapDoc; theirs: TipTapDoc; theirsAt: number }> {
    const { doc, at } = await this.readStored();
    return { mine: this.editor.isDestroyed ? this.kept ?? EMPTY : (this.editor.getJSON() as TipTapDoc), theirs: doc, theirsAt: at };
  }

  /** The document as it is stored now: the other version while a conflict is open. */
  private async readStored(): Promise<{ doc: TipTapDoc; rev: Rev; at: number }> {
    let doc: TipTapDoc | null;
    let rev: Rev;
    let at: number;
    if (this.ownerKind === 'page') {
      const p = await api.page.get({ id: this.ownerId });
      [doc, rev, at] = [p.doc, p.docRev, p.meta.updatedAt];
    } else {
      const r = await api.db.rowGet({ id: this.ownerId });
      [doc, rev, at] = [r.doc, r.docRev, r.row.updatedAt];
    }
    if (this.theirs && this.theirs.hiddenBy === rev) doc = this.theirs.doc;
    return { doc: doc ?? EMPTY, rev, at };
  }

  private version(label: string) {
    return api.version.create({ targetId: this.ownerId, targetKind: 'page_doc', label });
  }

  /** Run `job` against the stored document, again when that changed under it. Failing leaves the conflict open. */
  private async settle<T>(job: (stored: { doc: TipTapDoc; rev: Rev }) => Promise<T>): Promise<T> {
    this.clearTimers();
    return this.alone(async () => {
      try {
        for (let i = 1; ; i++) {
          try {
            return await job(await this.readStored());
          } catch (e) {
            if (!hasCode(e, 'CONFLICT') || i >= CONFLICT_TRIES) throw e;
          }
        }
      } catch (e) {
        this.dirty = true;
        this.emit({ state: 'conflict', error: 'Changed somewhere else' });
        throw e;
      }
    });
  }

  /** Save the text here over the other version, which goes to the history and is returned. */
  async keepMine(): Promise<TipTapDoc> {
    const mine = this.take();
    return this.settle(async (stored) => {
      if (this.theirs?.hiddenBy !== stored.rev) await this.version('Version from another window');
      const rev = await this.write(mine, stored.rev);
      this.conflict = false;
      this.theirs = null;
      this.saved(rev);
      return stored.doc;
    });
  }

  /** Go back to the other version, with the text here in the history. Returns the document to show. */
  async takeTheirs(): Promise<TipTapDoc> {
    const mine = this.take();
    return this.settle(async (stored) => {
      let rev = stored.rev;
      if (this.theirs?.hiddenBy !== rev) {
        await this.version('Version from another window');
        // A version is always of the stored document, so ours is stored for a moment.
        rev = await this.write(mine, rev);
        this.theirs = { doc: stored.doc, hiddenBy: rev };
      }
      await this.version('Your version, before using the other one');
      rev = await this.write(stored.doc, rev);
      this.conflict = false;
      this.theirs = null;
      this.dirty = false;
      this.saved(rev);
      return stored.doc;
    });
  }

  destroy(): void {
    this.clearTimers();
    this.editor.off('update', this.onUpdate);
    this.editor.off('blur', this.onBlur);
    this.editor.off('destroy', this.onDestroy);
    this.listeners.clear();
  }
}

/** Left without choosing: say which version was kept and where the other one is. */
export function sayKeptYours(ownerKind: 'page' | 'row', other: TipTapDoc): void {
  if (ownerKind === 'page') {
    notify.success('Kept your version', { description: 'The other version is in page history.' });
    return;
  }
  // Rows have no history to open, so the other text is offered here.
  notify.info('Kept your version', {
    description: 'This text was also changed somewhere else.',
    duration: 15_000,
    action: {
      label: 'Copy the other version',
      onClick: () => void import('./lib/markdown').then(({ blocksToMarkdown }) => navigator.clipboard.writeText(blocksToMarkdown(other.content?.[0]?.content ?? []))).catch(() => undefined),
    },
  });
}

const savers = new WeakMap<Editor, DocSaver>();

export function saverFor(editor: Editor, ownerId: Id, ownerKind: 'page' | 'row', rev: Rev): DocSaver {
  let s = savers.get(editor);
  if (!s || s.ownerId !== ownerId) {
    s?.destroy();
    s = new DocSaver(editor, ownerId, ownerKind, rev);
    savers.set(editor, s);
  }
  return s;
}

export function existingSaver(editor: Editor): DocSaver | undefined {
  return savers.get(editor);
}

/** Wire the saver to app lifecycle (lock/close flush, tab hidden) while mounted, and expose its status. */
export function useDocSave(saver: DocSaver | null): SaverSnapshot | null {
  useEffect(() => {
    if (!saver) return;
    installCloseFlush();
    const offFlush = registerFlush(() => saver.flush());
    const vis = () => {
      if (document.visibilityState === 'hidden') void saver.flush();
    };
    const before = () => void saver.flush();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('beforeunload', before);
    useEditorStatus.getState().set({ ownerId: saver.ownerId, state: saver.getSnapshot().state, savedAt: saver.getSnapshot().savedAt, error: null });
    return () => {
      offFlush();
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('beforeunload', before);
      void saver.flush();
      if (useEditorStatus.getState().ownerId === saver.ownerId) useEditorStatus.getState().set({ ownerId: null, state: 'idle', savedAt: null });
    };
  }, [saver]);
  return useSyncExternalStore(saver?.subscribe ?? noopSub, saver?.getSnapshot ?? nullSnap);
}

const noopSub = () => () => undefined;
const nullSnap = () => null;
