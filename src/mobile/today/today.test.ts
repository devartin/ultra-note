/** What Today says about money without a budget, and the task it names under an empty day. */
import { expect, test, vi } from 'vitest';
import { mockApi } from '@/test/helpers';
import { noBudget } from './noBudget';

vi.mock('@/backend', async (original) => ({ ...(await original<typeof import('@/backend')>()), api: (await mockApi()).api }));

test('one coffee is not over a budget nobody set', () => {
  expect(noBudget({ left: '-4.50', spent: '4.50' })).toBe(true);
  expect(noBudget({ left: '-16.50', spent: '4.50', uncategorizedOut: '12.00' })).toBe(true);
  // $500 set aside, $520 spent.
  expect(noBudget({ left: '-20.00', spent: '520.00' })).toBe(false);
  expect(noBudget({ left: '742.00', spent: '100.00' })).toBe(false);
  expect(noBudget({})).toBe(false);
  // Without a budget the glance gives only what was spent.
  expect(noBudget({ spent: '4.5' })).toBe(true);
});

test('the next task after today: the soonest one, due or only planned', async () => {
  const { api } = await import('@/backend');
  const { nextTask } = await import('../tasks/next');
  const [ws] = await api.workspace.list();
  const app = (await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.appId === 'life-os');
  const got = await nextTask(app?.id as string, '2026-11-26');
  expect(got.open).toBeGreaterThan(0);
  expect(got.next?.day).toBe('2026-11-27');
  // Nothing after the last one.
  expect((await nextTask(app?.id as string, '2030-01-01')).next).toBeNull();
});
