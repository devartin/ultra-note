/**
 * Getting Started of a workspace made on an iPhone: the preview has the same words as the app (`PHONE_*` in
 * crates/emp-store/src/repo/tour.rs), and none of them asks for a key, a screen or a computer a phone does not have.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { TipTapNode } from '@/backend/types';
import { CHECK_KEYS } from '@/features/home/checklist';
import { mockApi } from '@/test/helpers';
import { createPhoneTour, PHONE_APPS, PHONE_INTRO, PHONE_ITEMS, PHONE_LOCK_ITEM, PHONE_OUTRO, PHONE_PRIVACY, PHONE_WRITING } from './lib/phoneTour';

const RS = readFileSync(new URL('../../../crates/emp-store/src/repo/tour.rs', import.meta.url), 'utf8');
/** A Rust string constant as Rust reads it: a backslash at the end of a line joins it with the next. */
function rust(name: string): string {
  const from = RS.indexOf(`const ${name}: &str =`);
  expect(from, name).toBeGreaterThan(0);
  const start = RS.indexOf('"', from) + 1;
  return RS.slice(start, RS.indexOf('";\n', start)).replace(/\\\n\s*/g, '');
}

test('the words are the app’s, word for word', () => {
  expect(PHONE_INTRO).toBe(rust('PHONE_INTRO'));
  expect(PHONE_OUTRO).toBe(rust('PHONE_OUTRO'));
  expect(PHONE_WRITING).toBe(rust('PHONE_WRITING'));
  expect(PHONE_PRIVACY).toBe(rust('PHONE_PRIVACY'));
  expect(PHONE_APPS).toBe(rust('PHONE_APPS'));
  for (const [, line] of [...PHONE_ITEMS, PHONE_LOCK_ITEM]) expect(RS).toContain(`"${line}"`);
  expect([...PHONE_ITEMS, PHONE_LOCK_ITEM].map(([key]) => key)).toEqual([...CHECK_KEYS]);
});

test('every item has its to-do, the links lead to pages, and nothing speaks of a keyboard shortcut', async () => {
  const { backend } = await mockApi();
  const ctx = backend.ctx;
  const ws = ctx.seedRefs.get('core.workspace') as string;
  const ids = createPhoneTour(ctx, ws, true);
  expect(ids).toHaveLength(4);
  const all = ids.map((id) => JSON.stringify(ctx.docs.get(id)?.doc)).join('');
  for (const word of ['⌘', 'Ctrl', 'computer', 'Home', 'press Enter', '[[']) expect(all, word).not.toContain(word);
  const { items } = ctx.db.meta('gettingStarted') as { items: Record<string, string> };
  const blocks = (ctx.docs.get(ids[0])?.doc.content[0].content ?? []) as TipTapNode[];
  for (const key of CHECK_KEYS) expect(blocks.find((n) => n.attrs?.id === items[key])?.content?.[0]?.type, key).toBe('todoItem');
  expect(all.split('"type":"mention"').length - 1).toBe(3);
});
