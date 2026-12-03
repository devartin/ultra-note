import { describe, expect, it } from 'vitest';
import type { PageMeta } from '@/backend/types';
import { recentByLastUse } from '@/features/home/data';

const page = (id: string, updatedAt: number): PageMeta =>
  ({ id, workspaceId: 'w', parentId: null, kind: 'doc', sortKey: 'a', title: id, createdAt: 0, updatedAt, rev: 1, flags: {}, hasChildren: false }) as unknown as PageMeta;

describe("Home's Recent: when each page was last used (review fix1-shell #1, #6)", () => {
  const MIN = 60_000;
  const now = 100 * MIN;

  it('a page opened a minute ago and edited just now reads "edited", not "opened"', () => {
    const doc = page('doc', now);
    const [r] = recentByLastUse([doc], { doc: now - MIN }, 6);
    expect(r.at).toBe(now);
  });

  it('orders by last use, opened or edited, whichever is later', () => {
    // Opened in this order (newest first): db, sheet, project, doc. The sheet and the doc were edited after.
    const db = page('db', now - 10 * MIN);
    const sheet = page('sheet', now - MIN);
    const project = page('project', now - 20 * MIN);
    const doc = page('doc', now - 2 * MIN);
    const opened = { db: now - 5 * MIN, sheet: now - 6 * MIN, project: now - 7 * MIN, doc: now - 8 * MIN };
    const rows = recentByLastUse([db, sheet, project, doc], opened, 6);
    expect(rows.map((r) => r.meta.id)).toEqual(['sheet', 'doc', 'db', 'project']);
    // Times always run in the same order as the rows.
    for (let i = 1; i < rows.length; i++) expect(rows[i].at).toBeLessThanOrEqual(rows[i - 1].at);
  });

  it('a page with no recorded open time falls back to when it was edited (never an empty time)', () => {
    const old = page('old', now - 3 * MIN);
    const rows = recentByLastUse([old], {}, 6);
    expect(rows[0].at).toBe(now - 3 * MIN);
    expect(Number.isFinite(rows[0].at) && rows[0].at > 0).toBe(true);
  });

  it('ties keep the order pages were opened in, and the limit applies after ordering', () => {
    const a = page('a', 0);
    const b = page('b', 0);
    const c = page('c', now);
    expect(recentByLastUse([a, b, c], { a: now - MIN, b: now - MIN }, 2).map((r) => r.meta.id)).toEqual(['c', 'a']);
  });
});
