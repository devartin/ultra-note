/** What Search finds by name on the phone, and in what order; places only the Mac has are found and say so. */
import { describe, expect, test } from 'vitest';
import type { LifeAppInstance, PageMeta, SearchHit } from '@/backend/types';
import { findEvents, findPages, findRecords } from './find';
import { findPlaces, phonePlaces } from './places';

const app = (appId: string) => ({ id: `i-${appId}`, appId, detached: false, rootPageId: `p-${appId}` }) as unknown as LifeAppInstance;
const APPS = ['life-os', 'habits', 'money-hq', 'portfolio', 'tax-organizer', 'spreadsheet-studio'].map(app);
const places = phonePlaces({ apps: APPS, encrypted: true, hidden: false });
const first = (q: string) => findPlaces(q, places)[0]?.place;

describe('places by name', () => {
  test.each([
    ['budget', 'Budget'],
    ['accounts', 'Accounts'],
    ['transactions', 'Transactions'],
    ['net worth', 'Net worth history'],
    ['investments', 'Investments'],
    ['taxes', 'Taxes'],
    ['markets', 'Markets'],
    ['trash', 'Trash'],
    ['calendar', 'Calendar'],
    ['new event', 'New event'],
    ['add a habit', 'New habit'],
    ['new document', 'New document'],
    ['hide numbers', 'Hide numbers'],
    ['lock now', 'Lock now'],
    ['send to your mac', 'Send to your Mac'],
    ['face id', 'Privacy'],
    ['currency', 'Currency'],
    ['your name', 'Your name'],
    ['theme', 'Theme'],
    ['recovery key', 'Recovery key'],
    ['airdrop', 'Send to your Mac'],
    ['journal', 'Today’s note'],
    ['browse', 'Browse'],
    ['due', 'Tasks'],
    ['find a transaction', 'Find a transaction'],
    ['lock after', 'Lock after'],
    ['add a photo', 'Photo to today’s note'],
    ['to be assigned', 'Budget'],
  ])('%s', (q, title) => {
    const hit = first(q);
    expect(hit?.title).toBe(title);
    expect(hit?.mac).toBeUndefined();
  });

  test.each(['import files', 'forecast', 'page history', 'weekly review', 'dividends', 'rebalance', 'estimator', 'request log', 'google', 'reconcile', 'split', 'tune up', 'goals', 'debt payoff', 'format cells', 'filters', 'print', 'market data', 'add trade', 'price alerts', 'week view', 'new database', 'templates', 'duplicate', 'find in page', 'empty trash', 'remove an app', 'calculator', 'new workspace', 'export', 'text colour'])('%s is on the Mac, and says where', (q) => {
    const hit = first(q);
    expect(hit?.mac, `${q}: ${hit?.title}`).toBeTruthy();
    expect(hit?.where).toBe('On your Mac');
  });

  test('an app that is not installed is not offered', () => {
    const few = phonePlaces({ apps: [app('life-os')], encrypted: false, hidden: false });
    const titles = few.map((p) => p.title);
    for (const t of ['New expense', 'New habit', 'Budget', 'Investments', 'Lock now']) expect(titles).not.toContain(t);
    expect(titles).toContain('New task');
  });

  test('every place has one entry', () => {
    const keys = places.map((p) => `${p.title}|${p.where ?? ''}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

const hit = (h: Partial<SearchHit>): SearchHit => ({ id: 'x', kind: 'row', title: '', path: [], score: 1, updatedAt: 0, ...h });

describe('what is found', () => {
  test('payments to one shop are one line, with how many', () => {
    const hits = Array.from({ length: 17 }, (_, i) => hit({ id: `t${i}`, title: 'Northline Fuel', path: ['Money', 'Transactions'] }));
    const got = findRecords('northline', [...hits, hit({ id: 'k', title: 'Northline Fuel', path: ['Tasks', 'Tasks'] })]);
    expect(got.map((r) => [r.id, r.where, r.count])).toEqual([
      ['t0', 'Transactions', 17],
      ['k', 'Tasks', 1],
    ]);
  });

  test('a page is found once: by its title, else by the line the words are in', () => {
    const page = (id: string, title: string) => ({ id, title, flags: {}, updatedAt: 1 }) as unknown as PageMeta;
    const got = findPages('launch', [page('a', 'Launch checklist'), page('b', 'Journal')], [hit({ kind: 'page', id: 'a', title: 'Launch checklist' }), hit({ kind: 'page', id: 'b', title: 'Journal', snippet: { text: 'Finalise  the launch', ranges: [] }, blockId: 'q' })], {});
    expect(got.map((p) => [p.id, p.line, p.blockId])).toEqual([
      ['a', undefined, undefined],
      ['b', 'Finalise the launch', 'q'],
    ]);
  });

  test('a repeating event is its next day', () => {
    const at = (id: string, start: string) => hit({ kind: 'event', id, title: 'Copy review', path: ['Work'], start });
    expect(findEvents('copy', [at('late', '2026-12-23T13:00:00Z'), at('past', '2026-10-01T13:00:00Z'), at('next', '2026-11-26T10:30:00Z')], '2026-11-26').map((e) => e.hit.id)).toEqual(['next']);
  });
});
