/**
 * r5-fin-lotsterm: a lot's Term in Portfolio's Lots database turns "Long" on the day it has been held more than a
 * year, with no write to anything the lots are made from. Desktop's app upkeep sets it in place on its first pass of a
 * session and of each new day (`refresh_lot_terms`, tested with an injected clock in
 * `src-tauri/src/commands/portfolio.rs`, `lot_terms_turn_long_on_the_day`); the mock's upkeep pass does the same on the
 * first write of the day.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { Id, RowDTO } from '@/backend/types';

/** Local noon of a day: the day `clock.today()` reads, whatever the test machine's time zone. */
const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();

/** Reads until `ok` holds (desktop upkeep follows a write within a moment); 2 s at most. */
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 2000;
  let v = await read();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
    v = await read();
  }
  return v;
}

const settle = () => new Promise((r) => setTimeout(r, 120));

describe('Lots terms (r5-fin-lotsterm)', () => {
  it('turn long-term on the day, in place, with no write to the portfolio', async () => {
    const { api, backend } = await mockApi({ seed: 'empty', freeze: noon(2026, 12, 7) });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const [ws] = await api.workspace.list();
    const answers = { accounts: [{ name: 'Brokerage', broker: '', currency: 'USD', type: 'taxable', taxTreatment: 'taxable' }] };
    const { instanceId } = await (await api.lifeapp.install({ appId: 'portfolio', answers, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const acct = (await api.portfolio.book({ instanceId })).accounts.find((a) => a.name === 'Brokerage')!.id;
    await api.portfolio.trade({ instanceId, date: '2025-12-07', type: 'buy', symbol: 'VTI', qty: '10', price: '200', accountId: acct });
    await api.portfolio.trade({ instanceId, date: '2026-06-01', type: 'buy', symbol: 'VTI', qty: '5', price: '220', accountId: acct });

    const lotsId: Id = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.title === 'Lots' && p.appInstanceId === instanceId)!.id;
    const schema = await api.db.getSchema({ id: lotsId });
    const col = (role: string) => schema.properties.find((p) => p.role === role)!.id;
    const [acqCol, termCol] = [col('lot.acquired'), col('lot.term')];
    /** "acquired term" of every row, sorted, and the row ids in that order. */
    const read = async () => {
      const r = await api.db.query({ databaseId: lotsId, window: { offset: 0, limit: 100 }, reqId: 1 });
      if (!('rows' in r)) throw new Error('no rows');
      const rows = (r.rows as RowDTO[])
        .map((row) => {
          const a = row.values[acqCol];
          const t = row.values[termCol];
          return { id: row.id, line: `${a?.t === 'date' ? a.v?.start : '?'} ${t?.t === 'text' ? t.v.map((x) => x.text).join('') : '?'}` };
        })
        .sort((x, y) => (x.line < y.line ? -1 : 1));
      return { lines: rows.map((x) => x.line), ids: rows.map((x) => x.id) };
    };

    const before = await until(read, (v) => v.lines.length === 2);
    expect(before.lines, 'held exactly a year: still short-term').toEqual(['2025-12-07 Short', '2026-06-01 Short']);
    await settle();

    // The next day. Nothing has written yet, so nothing has changed (desktop's idle wake-up has no mock twin).
    backend.ctx.clock.set(noon(2026, 12, 8));
    expect((await read()).lines).toEqual(['2025-12-07 Short', '2026-06-01 Short']);

    // The day's first write, to nothing the lots are made from: upkeep's daily step sets the Term on the same rows.
    await api.kv.set({ ns: 'ui.editor', key: 'slashRecent', value: ['heading'] });
    const after = await until(read, (v) => v.lines[0] === '2025-12-07 Long');
    expect(after.lines, 'a year and a day: long-term').toEqual(['2025-12-07 Long', '2026-06-01 Short']);
    expect(after.ids, 'the same rows, changed in place').toEqual(before.ids);

    // A trade the same day leaves the refreshed rows alone and adds its own lot with today's term.
    await api.portfolio.trade({ instanceId, date: '2026-12-08', type: 'buy', symbol: 'VTI', qty: '1', price: '250', accountId: acct });
    const traded = await until(read, (v) => v.lines.length === 3);
    expect(traded.lines).toEqual(['2025-12-07 Long', '2026-06-01 Short', '2026-12-08 Short']);
    // Investments reads the same terms.
    const book = await api.portfolio.book({ instanceId });
    expect(book.lots.map((l) => l.acquired).sort()).toEqual(['2025-12-07', '2026-06-01', '2026-12-08']);
  });

  it('are set on the first pass after an unlock, as desktop upkeep does on the first pass of a session', async () => {
    const { api, backend } = await mockApi({ seed: 'demo', encrypted: true, freeze: noon(2026, 11, 26) });
    const [ws] = await api.workspace.list();
    const pf = (await api.lifeapp.instances({ workspaceId: ws.id })).find((i) => i.appId === 'portfolio')!;
    const lotsId: Id = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.title === 'Lots' && p.appInstanceId === pf.id)!.id;
    const schema = await api.db.getSchema({ id: lotsId });
    const col = (role: string) => schema.properties.find((p) => p.role === role)!.id;
    const [acqCol, termCol] = [col('lot.acquired'), col('lot.term')];
    const terms = async (today: string) => {
      const r = await api.db.query({ databaseId: lotsId, window: { offset: 0, limit: 500 }, reqId: 1 });
      if (!('rows' in r)) throw new Error('no rows');
      let wrong = 0;
      let long = 0;
      for (const row of r.rows as RowDTO[]) {
        const a = row.values[acqCol];
        const t = row.values[termCol];
        const acquired = a?.t === 'date' ? a.v?.start ?? '' : '';
        const want = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${acquired}T00:00:00Z`)) / 86_400_000 > 365 ? 'Long' : 'Short';
        if ((t?.t === 'text' ? t.v.map((x) => x.text).join('') : '') !== want) wrong++;
        if (want === 'Long') long++;
      }
      return { rows: r.rows.length, wrong, long };
    };
    const now = await terms('2026-11-26');
    expect(now.rows).toBeGreaterThan(0);
    expect(now.wrong).toBe(0);
    await settle();

    // Locked over a year: every lot is long-term the moment the vault opens again.
    await api.vault.lock();
    backend.ctx.clock.set(noon(2027, 12, 1));
    await api.vault.unlock({ password: 'demo' });
    const later = await until(() => terms('2027-12-01'), (v) => v.wrong === 0);
    expect(later).toEqual({ rows: now.rows, wrong: 0, long: now.rows });
  });
});
