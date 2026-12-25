/**
 * Search, links and unlinked mentions in the browser preview answer as on the desktop: the same queries as
 * `half_remembered_queries` (crates/emp-store/src/search/mod.rs) and tests/search_found.rs.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { CellValue, Id, TipTapDoc, TipTapNode } from '../types';

const text = (s: string): CellValue => ({ t: 'text', v: [{ text: s }] });
const block = (id: string, content: TipTapNode[]): TipTapNode => ({ type: 'blockContainer', attrs: { id }, content: [{ type: 'paragraph', attrs: {}, content }] });
const doc = (blocks: TipTapNode[]): TipTapDoc => ({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: blocks }] }) as TipTapDoc;

async function make() {
  const { api } = await mockApi();
  // A workspace of its own: the demo has hotels and kitchens too.
  const ws = (await api.workspace.create({ name: 'Mine' })).id;
  const note = async (title: string, lines: string[]) => {
    const p = await api.page.create({ workspaceId: ws, parentId: null, title, kind: 'doc' });
    await api.page.saveDoc({ ownerId: p.meta.id, ownerKind: 'page', doc: doc(lines.map((t, i) => block(`${title}${i}`, [{ type: 'text', text: t }]))), baseRev: p.docRev });
    return p.meta.id;
  };
  const ask = async (q: string) => (await api.search.query({ q, limit: 24, reqId: 1, workspaceId: ws })).hits;
  return { api, ws, note, ask };
}

describe('what people half remember', () => {
  it('finds it, and says which word a near match lacks', async () => {
    const { api, ws, note, ask } = await make();
    await note('Trip notes', ['We loved the small hotel near the river in Lisbon.', 'Tram 28 tickets are cheaper with the day pass.', 'Refund policy: cancel two days before.']);
    await note('Kitchen', ['The contractor quoted 14,250 for cabinets and tiles.', 'Invoices are in the blue folder.', 'Call the plumber about the leaking valve.']);
    await note('Ideas', ['A newsletter about running and sleeping well.', 'Meetings with the marketing team happen on Tuesdays.']);
    const db = await api.db.create({ workspaceId: ws, parentId: null, title: 'Bills', inline: false, properties: [{ name: 'Name', type: 'title' }, { name: 'Notes', type: 'text' }, { name: 'Amount', type: 'number' }, { name: 'Due', type: 'date' }] });
    const p = Object.fromEntries(db.schema.properties.map((x) => [x.name, x.id])) as Record<string, Id>;
    await api.db.rowCreate({ databaseId: db.page.id, values: { [p.Name]: text('Water company'), [p.Notes]: text('quarterly meter reading'), [p.Amount]: { t: 'number', v: 482.15 }, [p.Due]: { t: 'date', v: { start: '2026-12-30', time: false } } } });
    const cases: [string, string, string?][] = [
      ['lisbon hotel', 'Trip notes'], ['lisbon hotels', 'Trip notes'], ['lisbn hotel', 'Trip notes'], ['hotel lisbon booking', 'Trip notes', 'booking'], ['hotel paris lisbon', 'Trip notes', 'paris'],
      ['invoice', 'Kitchen'], ['invoices', 'Kitchen'], ['plumber leaking pipe', 'Kitchen', 'pipe'], ['plummer', 'Kitchen'], ['meeting marketing', 'Ideas'], ['tram ticket pass', 'Trip notes'],
      ['14250', 'Kitchen'], ['14,250', 'Kitchen'], ['14.250', 'Kitchen'], ['cancelation policy', 'Trip notes', 'cancelation'], ['482.15', 'Water company'], ['482,15', 'Water company'], ['482', 'Water company'],
      ['30 dec', 'Water company'], ['30.12.2026', 'Water company'], ['2026-12-30', 'Water company'], ['water compny', 'Water company'], ['run newsletter', 'Ideas'], ['newsletter runing', 'Ideas'],
      ['cabinet quote', 'Kitchen'], ['tiles contractor price', 'Kitchen', 'price'],
    ];
    const priced = await api.db.create({ workspaceId: ws, parentId: null, title: 'Pay', inline: false, properties: [{ name: 'Name', type: 'title' }, { name: 'Sum', type: 'money' }] });
    const [payName, sum] = priced.schema.properties.map((x) => x.id);
    await api.db.rowCreate({ databaseId: priced.page.id, values: { [payName]: text('Studio'), [sum]: { t: 'money', v: '3084.20', cur: 'USD' } } });
    cases.push(['3084', 'Studio'], ['3,084.20', 'Studio']);
    for (const [q, title, missing] of cases) {
      const [first] = await ask(q);
      expect([first?.title, first?.missing?.join(' ')], q).toEqual([title, missing]);
    }
    expect(await ask('helicopter')).toEqual([]);
    expect(await ask('14251')).toEqual([]);
    expect(await ask('zebra the')).toEqual([]);
    const [slip] = await ask('plummer');
    expect(slip.snippet?.text).toContain('plumber');
    expect(slip.snippet?.ranges).toHaveLength(1);
  });
});

describe('links and mentions', () => {
  it('lists a link in the note of a row, with its database, and drops it with the row', async () => {
    const { api, ws, note } = await make();
    const plan = await note('Kitchen plan', ['x']);
    const db = await api.db.create({ workspaceId: ws, parentId: null, title: 'Jobs', inline: false, properties: [{ name: 'Name', type: 'title' }] });
    const row = await api.db.rowCreate({ databaseId: db.page.id, values: { [db.schema.properties[0].id]: text('Tiles') } });
    await api.page.saveDoc({ ownerId: row.id, ownerKind: 'row', doc: doc([block('b1', [{ type: 'text', text: 'Belongs to ' }, { type: 'mention', attrs: { kind: 'page', pageId: plan } }])]), baseRev: 0 });
    expect(await api.page.backlinks({ id: plan })).toMatchObject([{ sourceId: row.id, sourceTitle: 'Tiles', sourceKind: 'row', sourcePath: ['Jobs'], blockId: 'b1', snippet: 'Belongs to @Kitchen plan' }]);
    await api.db.rowsDelete({ ids: [row.id] });
    expect(await api.page.backlinks({ id: plan })).toEqual([]);
    await api.db.rowsRestore({ ids: [row.id] });
    expect(await api.page.backlinks({ id: plan })).toHaveLength(1);
  });

  it('finds the title in plain words, whole words only, until it is linked', async () => {
    const { api, note } = await make();
    const plan = await note('Kitchen renovation', ['x']);
    const talk = await note('Call with Sam', ['Nothing here', 'Talked about the KITCHEN renovation with Sam, no link here']);
    await note('Near misses', ['Kitchen renovations elsewhere', 'renovation kitchen', 'kitchen and renovation']);
    expect(await api.page.unlinkedMentions({ id: plan, limit: 50 })).toMatchObject([{ sourceId: talk, blockId: 'Call with Sam1', snippet: 'Talked about the KITCHEN renovation with Sam, no link here' }]);
    const { docRev } = await api.page.get({ id: talk });
    await api.page.saveDoc({ ownerId: talk, ownerKind: 'page', doc: doc([block('b1', [{ type: 'text', text: 'the kitchen renovation: ' }, { type: 'mention', attrs: { kind: 'page', pageId: plan } }])]), baseRev: docRev });
    expect(await api.page.unlinkedMentions({ id: plan, limit: 50 })).toEqual([]);
  });
});
