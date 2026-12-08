/**
 * r4-sh-gsconflict, as `a_getting_started_tick_never_conflicts_with_typing_on_the_page` in
 * crates/emp-store/tests/start_shell.rs: a Getting Started tick that lands while the editor holds unsaved typing sends
 * `page:changed` with `byApp` (the to-do and the rev it was made on), and the editor's save based on the rev before
 * the tick is saved on top of it, with the to-do ticked and the typing kept. Anything else in between stays a CONFLICT.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { EventMap, TipTapDoc } from '@/backend/types';

type Node = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Node[] };

const checkedOf = (doc: unknown, block: string): boolean | null => {
  let out: boolean | null = null;
  const walk = (n: Node) => {
    if (n.type === 'blockContainer' && n.attrs?.id === block) out = n.content?.[0]?.attrs?.checked === true;
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc as Node);
  return out;
};

/** The editor's copy: the page as opened plus a heading being typed. */
const typed = (doc: TipTapDoc, text: string): TipTapDoc => {
  const copy = structuredClone(doc) as unknown as Node;
  const group = copy.content?.[0];
  group?.content?.push({
    type: 'blockContainer',
    attrs: { id: `typed-${text.length}` },
    content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text }] }],
  });
  return copy as unknown as TipTapDoc;
};

describe('Getting Started tick while typing on the page (mock parity with Rust)', () => {
  it('saves the typing on top of the tick, keeps the to-do ticked and still reports real conflicts', async () => {
    const { api, backend } = await mockApi();
    const tour = (await api.kv.get({ ns: 'ui.gettingStarted', key: 'tour' })) as { pageId: string; items: Record<string, string> };
    const gs = tour.pageId;
    const opened = await api.page.get({ id: gs });
    const base = opened.docRev;
    const draft = typed(opened.doc as TipTapDoc, 'My plan');
    expect(checkedOf(opened.doc, tour.items.try_slash)).toBe(false);

    const seen: EventMap['page:changed'][] = [];
    const off = backend.listen('page:changed', (e) => seen.push(e));
    await api.kv.set({ ns: 'ui.editor', key: 'slashRecent', value: ['heading'] });
    await new Promise((r) => setTimeout(r, 20)); // events are delivered after the command returns
    off();
    expect(seen).toContainEqual({ id: gs, docRev: base + 1, byApp: { baseRev: base, tickedBlockId: tour.items.try_slash } });

    const { rev } = await api.page.saveDoc({ ownerId: gs, ownerKind: 'page', doc: draft, baseRev: base });
    expect(rev).toBe(base + 2);
    const saved = await api.page.get({ id: gs });
    expect(JSON.stringify(saved.doc)).toContain('My plan');
    expect(checkedOf(saved.doc, tour.items.try_slash)).toBe(true);

    // Ctrl+K ticks "Find anything" while the next draft is unsaved.
    const draft2 = typed(saved.doc as TipTapDoc, 'and keep typing');
    await api.kv.set({ ns: 'ui.gettingStarted', key: 'open_palette', value: true });
    const second = await api.page.saveDoc({ ownerId: gs, ownerKind: 'page', doc: draft2, baseRev: base + 2 });
    expect(second.rev).toBe(base + 4);
    const doc2 = (await api.page.get({ id: gs })).doc;
    expect(JSON.stringify(doc2)).toContain('and keep typing');
    expect(checkedOf(doc2, tour.items.try_slash)).toBe(true);
    expect(checkedOf(doc2, tour.items.open_palette)).toBe(true);

    // Another window saved: a save based on the rev before that is a real conflict.
    await api.page.saveDoc({ ownerId: gs, ownerKind: 'page', doc: typed(doc2 as TipTapDoc, 'elsewhere'), baseRev: base + 4 });
    await expect(api.page.saveDoc({ ownerId: gs, ownerKind: 'page', doc: typed(doc2 as TipTapDoc, 'late'), baseRev: base + 4 })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(api.page.saveDoc({ ownerId: gs, ownerKind: 'page', doc: draft, baseRev: base })).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});
