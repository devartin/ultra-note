/**
 * Batched market reads in the mock (3d M3), the same contract as Rust's `market_symbols` and `market_bars_batch`:
 * names come back under the key that was asked for (never another instrument's), unknown keys are left out, and the
 * batch answers one entry per symbol, in order, `null` where there is nothing.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import { INSTRUMENTS } from './market';

describe('mock batched market reads', () => {
  it('names many symbols at once and leaves unknown ones out', async () => {
    const { api } = await mockApi();
    const [a, b] = INSTRUMENTS;
    const found = await api.market.symbols({ symbols: [a.key, b.key, 'NOPE:XNAS', a.key] });
    expect(found.map((x) => x.symbol)).toEqual([a.key, b.key]);
    expect(found[0].name).toBe(a.name);
    // The same ticker on another exchange is named after it, under the key asked for.
    const other = `${a.key.split(':')[0]}:XLON`;
    const moved = await api.market.symbols({ symbols: [other] });
    expect(moved).toEqual([{ ...found[0], symbol: other }]);
  });

  it('names a security known only from Investments, as Rust does (SPEC §11 market_symbols)', async () => {
    const { api, backend } = await mockApi();
    const pf = backend.ctx.seedRefs.get('finance.instance.portfolio')!;
    const { id: accountId } = await api.portfolio.accountCreate({ instanceId: pf, name: 'Names test', type: 'taxable' });
    await api.portfolio.trade({ instanceId: pf, date: '2026-11-02', type: 'deposit', amount: '1000', accountId });
    await api.portfolio.trade({ instanceId: pf, date: '2026-11-03', type: 'buy', symbol: 'ZZQT:XNAS', name: 'Quiet Test Fund', qty: '2', price: '50', accountId });
    const [a] = INSTRUMENTS;
    const found = await api.market.symbols({ symbols: ['ZZQT:XNAS', a.key, 'ZZQT:XLON', 'NOPE:XNAS'] });
    expect(found).toEqual([
      { symbol: 'ZZQT:XNAS', name: 'Quiet Test Fund', exchange: 'XNAS', type: 'equity', currency: 'USD' },
      expect.objectContaining({ symbol: a.key, name: a.name }),
      // The same ticker on another exchange: named after the security, under the key asked for.
      { symbol: 'ZZQT:XLON', name: 'Quiet Test Fund', exchange: 'XNAS', type: 'equity', currency: 'USD' },
    ]);
  });

  it('answers bars for several symbols in order, null where there are none', async () => {
    const { api } = await mockApi();
    const [a, b] = INSTRUMENTS;
    const req = { interval: '1d' as const, from: '2026-10-01', to: '2026-11-01', adjusted: true };
    const list = await api.market.barsBatch({ symbols: [a.key, 'NOPE:XNAS', b.key], ...req });
    expect(list).toHaveLength(3);
    expect(list[1]).toBeNull();
    const single = await api.market.bars({ symbol: b.key, ...req });
    expect(list[2]).toEqual(single);
    expect(list[0]?.c.length).toBeGreaterThan(10);
  });
});
