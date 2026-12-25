/**
 * Autosave: nothing typed is ever lost. Leaving in the same tick, a save already waiting for an idle moment, a failed
 * save after the editor is gone, and a save refused because the document changed somewhere else.
 */
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TipTapDoc } from '@/backend/types';

interface Stored {
  doc: TipTapDoc;
  rev: number;
}
const h = vi.hoisted(() => ({
  stored: { doc: { type: 'doc', content: [] }, rev: 1 } as unknown as { doc: { type: string; content: unknown[] }; rev: number },
  saves: [] as string[],
  versions: [] as { label: string; text: string; targetId: string }[],
  fail: [] as string[],
  hold: null as Promise<void> | null,
}));

const text = (d: unknown): string => (JSON.stringify(d).match(/"text":"([^"]*)"/g) ?? []).map((s) => s.slice(8, -1)).join('|');

vi.mock('@/backend', () => {
  class E extends Error {
    constructor(
      readonly code: string,
      readonly details?: unknown,
    ) {
      super(code);
    }
  }
  const saveDoc = async (r: { doc: Stored['doc']; baseRev: number }) => {
    if (h.hold) await h.hold;
    const code = h.fail.shift();
    if (code) throw new E(code);
    if (r.baseRev !== h.stored.rev) throw new E('CONFLICT', { currentRev: h.stored.rev });
    h.saves.push(text(r.doc));
    h.stored = { doc: r.doc as never, rev: h.stored.rev + 1 };
    return { rev: h.stored.rev };
  };
  const read = async () => ({ doc: h.stored.doc, docRev: h.stored.rev, meta: { updatedAt: 0 }, row: { updatedAt: 0 } });
  return {
    api: {
      page: { saveDoc, get: read },
      db: { rowGet: read },
      version: {
        create: async (r: { label: string; targetId: string }) => {
          h.versions.push({ label: r.label, text: text(h.stored.doc), targetId: r.targetId });
          return { id: `v${h.versions.length}` };
        },
      },
    },
    hasCode: (e: unknown, c: string) => (e as { code?: string }).code === c,
    errorMessage: (e: unknown) => (e as Error).message,
    listen: () => () => undefined,
  };
});
// As WebKit without requestIdleCallback (the Mac and iPhone apps): the idle moment comes after a 0 ms timer.
vi.mock('@/lib/idle', () => ({ requestIdle: (cb: () => void) => setTimeout(cb, 1), cancelIdle: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) }));
vi.mock('@/stores/toasts', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), fromError: vi.fn() } }));

import { DocSaver } from './useDocSave';

const docOf = (t: string): TipTapDoc => ({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'text', text: t }] }) as unknown as TipTapDoc;

/** The parts of a TipTap editor the saver uses. */
function fakeEditor(initial = '') {
  const on = new Map<string, (a: unknown) => void>();
  const e = {
    isDestroyed: false,
    value: initial,
    getJSON() {
      if (e.isDestroyed) throw new Error('destroyed');
      return docOf(e.value);
    },
    on: (n: string, f: (a: unknown) => void) => void on.set(n, f),
    off: (n: string) => void on.delete(n),
    type(t: string) {
      e.value += t;
      on.get('update')?.({ transaction: { getMeta: () => undefined, docChanged: true } });
    },
    blur: () => on.get('blur')?.(undefined),
    destroy() {
      on.get('destroy')?.(undefined);
      e.isDestroyed = true;
    },
    replaced: null as string | null,
  };
  return e;
}
const make = (kind: 'page' | 'row' = 'row', initial = '') => {
  const e = fakeEditor(initial);
  return { e, s: new DocSaver(e as unknown as Editor, 'o1', kind, h.stored.rev) };
};

beforeEach(() => {
  vi.useFakeTimers();
  h.stored = { doc: docOf('start') as never, rev: 1 };
  h.saves = [];
  h.versions = [];
  h.fail = [];
  h.hold = null;
});
afterEach(() => vi.useRealTimers());

describe('leaving right after typing', () => {
  it('saves what was typed when the editor is destroyed in the next tick', async () => {
    const { e, s } = make();
    e.type('hello');
    void s.flush();
    e.destroy();
    await vi.runAllTimersAsync();
    expect(h.saves).toEqual(['hello']);
  });

  it('saves what was typed when a timed save was already waiting for an idle moment', async () => {
    const { e, s } = make();
    e.type('hello');
    vi.advanceTimersByTime(400); // the autosave now waits for requestIdle
    e.type(' again');
    void s.flush();
    e.destroy();
    await vi.runAllTimersAsync();
    expect(h.stored.rev).toBeGreaterThan(1);
    expect(text(h.stored.doc)).toBe('hello again');
  });

  it('saves what was typed while another save was on its way', async () => {
    const { e, s } = make();
    let go = () => {};
    h.hold = new Promise<void>((r) => (go = r));
    e.type('one');
    void s.flush();
    e.type(' two');
    void s.flush();
    e.destroy();
    h.hold = null;
    go();
    await vi.runAllTimersAsync();
    expect(text(h.stored.doc)).toBe('one two');
  });

  it('tries again when the save fails after the editor is gone', async () => {
    const { e, s } = make();
    h.fail = ['INTERNAL'];
    e.type('hello');
    void s.flush();
    e.destroy();
    await vi.runAllTimersAsync();
    expect(h.saves).toEqual(['hello']);
  });

  it('saves an unsaved change when an editor is thrown out of the pool', async () => {
    const { e } = make();
    e.type('hello');
    e.destroy();
    await vi.runAllTimersAsync();
    expect(h.saves).toEqual(['hello']);
  });

  it('gives up on a document that no longer exists', async () => {
    const { e, s } = make();
    h.fail = Array.from({ length: 50 }, () => 'NOT_FOUND');
    e.type('hello');
    void s.flush();
    e.destroy();
    await vi.runAllTimersAsync();
    expect(h.fail.length).toBeGreaterThan(40);
  });
});

describe('timed saves', () => {
  it('saves text typed while a slow save ran, without another key press', async () => {
    const { e } = make();
    let go = () => {};
    h.hold = new Promise<void>((r) => (go = r));
    e.type('one');
    await vi.advanceTimersByTimeAsync(500);
    e.type(' two');
    await vi.advanceTimersByTimeAsync(3000); // every timer fires while the first save still runs
    h.hold = null;
    go();
    await vi.advanceTimersByTimeAsync(3000);
    expect(text(h.stored.doc)).toBe('one two');
  });
});

describe('the document changed somewhere else', () => {
  const conflicted = async (kind: 'page' | 'row' = 'page') => {
    const m = make(kind, 'mine');
    const seen: unknown[] = [];
    m.s.onConflict = () => seen.push(1);
    h.stored = { doc: docOf('theirs') as never, rev: 5 };
    m.e.type('!');
    await vi.advanceTimersByTimeAsync(1000);
    return { ...m, seen };
  };

  it('keeps the text unsaved and says so, and typing on does not ask again', async () => {
    const { e, s, seen } = await conflicted();
    expect(seen).toHaveLength(1);
    expect(s.getSnapshot().state).toBe('conflict');
    expect(s.isDirty).toBe(true);
    e.type(' more');
    e.blur();
    await vi.advanceTimersByTimeAsync(8000);
    expect(seen).toHaveLength(1);
    expect(h.stored.rev).toBe(5);
    expect(s.getSnapshot().state).toBe('conflict');
  });

  it.each(['page', 'row'] as const)('leaving a %s undecided keeps your text and puts the other version in history', async (kind) => {
    const { e, s } = await conflicted(kind);
    e.type(' more');
    void s.flush();
    e.destroy();
    await vi.runAllTimersAsync();
    expect(text(h.stored.doc)).toBe('mine! more');
    expect(h.versions.map((v) => v.text)).toEqual(['theirs']);
    expect(s.getSnapshot().state).toBe('saved');
  });

  it('closing the window with a conflict nobody saw yet still keeps your text', async () => {
    const { e, s } = make('page', 'mine');
    const seen: unknown[] = [];
    s.onConflict = () => seen.push(1);
    h.stored = { doc: docOf('theirs') as never, rev: 5 };
    e.type('!');
    await Promise.all([s.flush(), vi.runAllTimersAsync()]);
    expect(seen).toEqual([]);
    expect(text(h.stored.doc)).toBe('mine!');
    expect(h.versions.map((v) => v.text)).toEqual(['theirs']);
  });

  it('keeping your version saves the live text, not the copy that was refused', async () => {
    const { e, s } = await conflicted();
    e.type(' typed before the sheet opened');
    await s.keepMine();
    expect(text(h.stored.doc)).toBe('mine! typed before the sheet opened');
    e.type(' and on');
    await vi.advanceTimersByTimeAsync(1000);
    expect(text(h.stored.doc)).toBe('mine! typed before the sheet opened and on');
    expect(s.getSnapshot().state).toBe('saved');
  });

  it('using the other version keeps yours in history', async () => {
    const { s } = await conflicted();
    const doc = await s.takeTheirs();
    expect(text(doc)).toBe('theirs');
    expect(text(h.stored.doc)).toBe('theirs');
    expect(h.versions.map((v) => v.text)).toEqual(['theirs', 'mine!']);
    expect(s.isDirty).toBe(false);
    expect(s.getSnapshot()).toMatchObject({ state: 'saved', rev: h.stored.rev });
  });

  it('a choice that could not be saved leaves the conflict open with the text intact', async () => {
    const { s } = await conflicted();
    h.fail = ['INTERNAL'];
    await expect(s.keepMine()).rejects.toThrow();
    expect(s.isDirty).toBe(true);
    expect(s.getSnapshot().state).toBe('conflict');
    await s.keepMine();
    expect(text(h.stored.doc)).toBe('mine!');
  });
});
