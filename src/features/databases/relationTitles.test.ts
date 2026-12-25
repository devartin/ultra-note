import { expect, test, vi } from 'vitest';
import type { Property } from '@/backend/types';

const calls: string[][] = [];
vi.mock('@/backend', () => ({
  api: {
    db: {
      // A target database of 1,200 people; `ids` names the ones wanted, as `db_relation_options` answers.
      relationOptions: async ({ ids, limit }: { ids?: string[]; limit: number }) => {
        calls.push(ids ?? ['all']);
        const all = Array.from({ length: 1200 }, (_, i) => ({ id: `p${i}`, title: `Person ${i}` }));
        return ids ? all.filter((o) => ids.includes(o.id)) : all.slice(0, Math.min(limit, 1000));
      },
    },
  },
  listen: () => () => undefined,
}));
vi.mock('@/stores/toasts', () => ({ notify: {} }));
vi.mock('@/stores/settings', () => ({ useSettings: { getState: () => ({ vault: null }) } }));
vi.mock('@/stores/tree', () => ({ useTree: () => undefined }));
const { RelationTitles } = await import('./store');

const prop = { id: 'who', type: 'relation', config: { targetDatabaseId: 'people' } } as unknown as Property;
const settle = () => new Promise((r) => setTimeout(r, 40));

test('a link to a row past the first thousand has its title', async () => {
  const t = new RelationTitles();
  for (const id of ['p5', 'p990', 'p1010', 'p1199']) t.want(prop, [id]);
  await settle();
  expect(['p5', 'p990', 'p1010', 'p1199'].map((id) => t.title('who', id)?.title)).toEqual(['Person 5', 'Person 990', 'Person 1010', 'Person 1199']);
  expect(calls).toHaveLength(1); // the cells of one frame share a call
});

test('a deleted row is said to be gone, and is not asked for on every render', async () => {
  calls.length = 0;
  const t = new RelationTitles();
  t.want(prop, ['nobody', 'p1']);
  await settle();
  expect([t.isGone('who', 'nobody'), t.isGone('who', 'p1')]).toEqual([true, false]);
  t.want(prop, ['nobody', 'p1']);
  await settle();
  expect(calls).toHaveLength(1);
  t.invalidateDb('people');
  await settle();
  expect(calls[1].sort()).toEqual(['nobody', 'p1']);
});
