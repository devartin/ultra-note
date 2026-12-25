/**
 * Money 1.0 (mock backend; the same rules as Rust `emp_finance::budget`, `::forecast` and `commands::finance`):
 *   - a budget starts in the month of its first assignment, with the money already in the accounts;
 *   - what was spent before it started is not overspending, and leftovers go back to To be assigned;
 *   - spending without a category counts in every "left" figure;
 *   - the forecast covers every cash account and counts a scheduled bill once;
 *   - accounts, categories and recurring items can be corrected, and half of a transfer can be linked.
 */
import { describe, expect, it } from 'vitest';
import { expectCode, mockApi } from '@/test/helpers';
import type { Id } from '@/backend/types';
import { spendingBudget } from '@/backend/figures';

type Api = Awaited<ReturnType<typeof mockApi>>['api'];
const n = (v: string | undefined | { amount: string }) => Number(typeof v === 'object' ? v.amount : (v ?? NaN));

/** A new workspace on 2026-12-24 with Money set up under `method` and one empty checking account. */
async function money(method = 'zero_based', freeze = '2026-12-24T15:00:00Z') {
  const { api, backend } = await mockApi({ seed: 'empty', freeze: Date.parse(freeze) });
  await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  const { instanceId } = await (await api.lifeapp.install({ appId: 'money-hq', answers: { method }, mode: 'guided', disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
  let l = await api.finance.ledger({ instanceId });
  let checking = l.accounts.find((a) => a.type === 'checking')?.id;
  checking ??= (await api.finance.accountCreate({ instanceId, name: 'Checking', type: 'checking' })).id;
  l = await api.finance.ledger({ instanceId });
  const cat = (name: string): Id => {
    const c = l.categories.find((x) => x.name.toLowerCase().startsWith(name.toLowerCase()));
    if (!c) throw new Error(`no category ${name}: ${l.categories.map((x) => x.name).join(', ')}`);
    return c.id;
  };
  const add = async (date: string, payee: string, amount: string, category?: string, accountId = checking as Id) => (await api.finance.txnCreate({ instanceId, date, payee, amount, accountId, ...(category ? { categoryId: cat(category) } : {}) })).id;
  const assign = (month: string, items: Record<string, string>) => api.finance.budgetAssignMany({ instanceId, month, items: Object.entries(items).map(([name, amount]) => ({ categoryId: cat(name), amount })) });
  const line = async (month: string, name: string) => (await api.finance.budgetMonth({ instanceId, month })).categories.find((c) => c.categoryId === cat(name))!;
  return { api, backend, instanceId, checking: checking as Id, cat, add, assign, line, ws: ws.id };
}

async function threeMonthsOfRent(m: Awaited<ReturnType<typeof money>>) {
  for (const mm of ['2026-09', '2026-10', '2026-11']) {
    await m.add(`${mm}-01`, 'Payroll', '3000', 'Paycheck');
    await m.add(`${mm}-02`, 'Landlord', '-2000', 'Rent');
    await m.add(`${mm}-05`, 'Grocer', '-400', 'Groceries');
  }
}

describe('a budget starts when you start it', () => {
  it('spending from before the first assignment is not overspending', async () => {
    const m = await money();
    await threeMonthsOfRent(m);
    await m.add('2026-12-01', 'Landlord', '-2000', 'Rent');
    await m.add('2026-12-05', 'Grocer', '-400', 'Groceries');
    await m.assign('2026-12', { Rent: '2000', Groceries: '500' });
    expect(await m.line('2026-12', 'Rent')).toMatchObject({ available: '0.00', rollover: '0.00' });
    expect(await m.line('2026-12', 'Groceries')).toMatchObject({ available: '100.00', rollover: '0.00' });
    // The three months left 1,800 in the account, and that is what there is to assign.
    expect(n((await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-12' })).toBeAssigned)).toBe(1800 - 2500);
  });

  it('To be assigned counts the money already in the accounts, opening balances included', async () => {
    const m = await money();
    await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Savings', type: 'savings', opening: '3200' });
    await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Card', type: 'credit_card', opening: '200' });
    await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Brokerage', type: 'investment', opening: '9999' });
    await m.add('2026-12-01', 'Payroll', '3000', 'Paycheck');
    const before = await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-12' });
    expect(n(before.toBeAssigned)).toBe(6000);
    const { toBeAssigned } = await m.assign('2026-12', { Rent: '2000' });
    expect(n(toBeAssigned)).toBe(4000);
  });

  it('leftovers go back to To be assigned, overspending stays in its category, and every dollar is somewhere', async () => {
    const m = await money();
    await m.add('2026-10-01', 'Payroll', '3000', 'Paycheck');
    await m.assign('2026-10', { Rent: '2000', Groceries: '500', Travel: '300' });
    await m.add('2026-10-02', 'Landlord', '-1900', 'Rent');
    await m.add('2026-10-05', 'Grocer', '-560', 'Groceries');
    const nov = await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-11' });
    const of = (name: string) => nov.categories.find((c) => c.categoryId === m.cat(name))!;
    expect(of('Rent').available).toBe('0.00');
    expect(of('Groceries')).toMatchObject({ rollover: '-60.00', available: '-60.00' });
    // Travel rolls over; it is a sinking fund.
    expect(of('Travel')).toMatchObject({ rollover: '300.00', available: '300.00' });
    expect(n(nov.toBeAssigned)).toBe(3000 - 2800 + 100);
    // To be assigned plus what every category holds is the balance on budget.
    const held = nov.categories.reduce((a, c) => a + n(c.available), 0);
    expect(n(nov.toBeAssigned) + held).toBeCloseTo(3000 - 1900 - 560, 2);
  });

  it('a month before the budget started stands alone', async () => {
    const m = await money();
    await threeMonthsOfRent(m);
    await m.assign('2026-12', { Rent: '2000' });
    expect(await m.line('2026-10', 'Rent')).toMatchObject({ rollover: '0.00', activity: '-2000.00', available: '-2000.00' });
  });

  it('a payment to a loan stays in its category once it is linked as a transfer', async () => {
    const m = await money();
    const { id: loan } = await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Car loan', type: 'auto_loan', opening: '9000', onBudget: false });
    await m.add('2026-11-01', 'Payroll', '3000', 'Paycheck');
    await m.assign('2026-11', { 'Debt pay': '345' });
    const pay = await m.add('2026-11-05', 'Harbor CU', '-345', 'Debt pay');
    expect(await m.line('2026-11', 'Debt pay')).toMatchObject({ activity: '-345.00', available: '0.00' });
    await m.api.finance.txnLinkTransfer({ instanceId: m.instanceId, id: pay, accountId: loan });
    expect(await m.line('2026-11', 'Debt pay')).toMatchObject({ activity: '-345.00', available: '0.00' });
    expect(n((await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-12' })).toBeAssigned)).toBe(2655);
  });
});

describe('spending without a category is spent', () => {
  it('counts in what is left, on every screen, and the parts are given', async () => {
    const m = await money();
    await m.add('2026-12-01', 'Payroll', '3000', 'Paycheck');
    await m.assign('2026-12', { Groceries: '500' });
    await m.add('2026-12-03', 'Grocer', '-100', 'Groceries');
    await m.add('2026-12-04', 'SQ *8842', '-300');
    await m.add('2026-12-05', 'Refund?', '40');
    const ov = await m.api.finance.overview({ instanceId: m.instanceId, month: '2026-12' });
    expect(n(ov.uncategorizedOut)).toBe(300);
    const g = await m.api.finance.glance({ instanceId: m.instanceId });
    expect(n(g.left)).toBe(100);
    expect(n(g.uncategorizedOut)).toBe(300);
  });

  it('is part of what was spent under 50/30/20', async () => {
    const m = await money('fifty_thirty_twenty');
    await m.add('2026-12-01', 'Payroll', '3000', 'Paycheck');
    await m.add('2026-12-03', 'Grocer', '-100', 'Groceries');
    await m.add('2026-12-04', 'SQ *8842', '-300');
    const bm = await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-12' });
    expect([n(bm.leftBudget), n(bm.leftSpent), n(bm.leftToSpend), n(bm.uncategorizedOut)]).toEqual([2400, 400, 2000, 300]);
    const ov = await m.api.finance.overview({ instanceId: m.instanceId, month: '2026-12' });
    expect(n(ov.leftToSpend)).toBe(2000);
    expect(n((await m.api.finance.glance({ instanceId: m.instanceId })).left)).toBe(2000);
  });
});

describe('where the money went', () => {
  it('a month that spends more than it earns is balanced by savings, not by more income', async () => {
    const m = await money();
    await m.add('2026-11-01', 'Payroll', '3000', 'Paycheck');
    await m.add('2026-11-02', 'Landlord', '-2500', 'Rent');
    await m.add('2026-11-03', 'SQ *8842', '-900');
    const d = await m.api.finance.cashflowSankey({ instanceId: m.instanceId, month: '2026-11' });
    const at = (name: string) => d.nodes.findIndex((x) => x.name === name);
    const hub = at('Income');
    expect(d.links.find((l) => l.source === at('From savings') && l.target === hub)?.value).toBe(400);
    const into = d.links.filter((l) => l.target === hub).reduce((a, l) => a + l.value, 0);
    const out = d.links.filter((l) => l.source === hub).reduce((a, l) => a + l.value, 0);
    expect(into).toBeCloseTo(out, 2);
  });

  it('a refund lowers its category, as on desktop', async () => {
    const m = await money();
    await m.add('2026-11-01', 'Payroll', '3000', 'Paycheck');
    await m.add('2026-11-03', 'Shop', '-200', 'Shopping');
    await m.add('2026-11-09', 'Shop', '50', 'Shopping');
    const d = await m.api.finance.cashflowSankey({ instanceId: m.instanceId, month: '2026-11' });
    const i = d.nodes.map((x, k) => (x.name === 'Shopping' ? k : -1)).filter((k) => k >= 0);
    expect(d.links.find((l) => i.includes(l.target) && !d.links.some((x) => x.source === l.target))?.value).toBe(150);
  });
});

describe('the forecast', () => {
  it('starts from every cash account and moves on by the schedule and the average day', async () => {
    const { api, backend } = await mockApi();
    const instanceId = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const l = await api.finance.ledger({ instanceId });
    const cash = l.accounts.filter((a) => ['checking', 'savings', 'cash'].includes(a.type) && a.onBudget && !a.closed).reduce((a, x) => a + n(x.balance), 0);
    const fc = await api.finance.forecast({ instanceId, horizonDays: 30, band: false });
    // The first day moves by a day's spending and at most the largest scheduled item, never by a whole account.
    expect(Math.abs(fc.balance[0] - cash)).toBeLessThan(3500);
    const quiet = fc.balance.slice(1).map((b, i) => b - fc.balance[i]);
    const typical = quiet.sort((a, b) => a - b)[Math.floor(quiet.length / 2)];
    expect(typical).toBeLessThan(0);
    expect(typical).toBeGreaterThan(-300);
  });

  it('counts a bill once: rent in Recurring is not also everyday spending', async () => {
    const m = await money();
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: m.checking, balanceToday: '20000' });
    for (const mm of ['2026-10', '2026-11', '2026-12']) {
      await m.add(`${mm}-02`, 'Parkside Residences', '-2000', 'Rent');
      await m.add(`${mm}-06`, 'Grocer', '-300', 'Groceries');
    }
    const drop = async () => {
      const fc = await m.api.finance.forecast({ instanceId: m.instanceId, horizonDays: 90, band: false });
      const l = await m.api.finance.ledger({ instanceId: m.instanceId });
      return n(l.accounts.find((a) => a.id === m.checking)!.balance) - fc.balance[89];
    };
    await m.api.finance.recurringUpsert({ instanceId: m.instanceId, name: 'Rent · Parkside Residences', amount: '2000', cadence: 'monthly', nextDue: '2027-01-02', kind: 'bill', accountId: m.checking });
    // Three rents (Jan, Feb, Mar) and ninety days of groceries at 900 / 90 a day.
    expect(await drop()).toBeCloseTo(3 * 2000 + 900, 0);
  });

  it('knows the payments of a bill named for what it is, and takes each payment once', async () => {
    const m = await money();
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: m.checking, balanceToday: '20000' });
    const { id: card } = await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Card', type: 'credit_card' });
    const pay = async (name: string, amount: string, nextDue: string, accountId = m.checking) => m.api.finance.recurringUpsert({ instanceId: m.instanceId, name, amount, cadence: 'monthly', nextDue, kind: 'bill', accountId });
    for (const mm of ['2026-10', '2026-11', '2026-12']) {
      await m.add(`${mm}-02`, 'Parkside Residences', '-1500', 'Rent');
      // Two bills of 50 on the same day, and an ordinary 50 a week later.
      await m.add(`${mm}-10`, 'North Water', '-50', 'Utilities');
      await m.add(`${mm}-11`, 'City Gas', '-50', 'Utilities');
      await m.add(`${mm}-18`, 'Shoe shop', '-50', 'Shopping');
      await m.add(`${mm}-05`, 'Fitlab', '-30', 'Subscriptions', card);
    }
    await pay('Rent', '1500', '2027-01-02');
    await pay('Water', '50', '2027-01-10');
    await pay('Gas', '50', '2027-01-10');
    // Paid by card: the schedule does not touch the cash, so it stays part of what is usually spent.
    await pay('Fitlab', '30', '2027-01-05', card);
    const fc = await m.api.finance.forecast({ instanceId: m.instanceId, horizonDays: 90, band: false });
    // 24 Dec to 24 Mar: three of each cash bill, and 90 days of the shoes and the gym (240 in the last 90 days).
    const cash = n((await m.api.finance.ledger({ instanceId: m.instanceId })).accounts.find((a) => a.id === m.checking)!.balance);
    expect(cash - fc.balance[89]).toBeCloseTo(3 * 1600 + 240, 0);
  });

  it('a transfer to your own savings leaves the total where it was', async () => {
    const m = await money();
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: m.checking, balanceToday: '5000' });
    const { id: savings } = await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Rainy day', type: 'savings', opening: '100' });
    await m.api.finance.recurringUpsert({ instanceId: m.instanceId, name: 'To savings', amount: '600', cadence: 'monthly', nextDue: '2027-01-02', kind: 'transfer', accountId: m.checking, toAccountId: savings });
    const fc = await m.api.finance.forecast({ instanceId: m.instanceId, horizonDays: 90, band: false });
    expect(fc.balance.at(-1)).toBeCloseTo(5100, 2);
    const row = (await m.api.finance.ledger({ instanceId: m.instanceId })).recurring.find((r) => r.name === 'To savings')!;
    expect(row).toMatchObject({ kind: 'transfer', amount: '-600.00', accountId: m.checking, toAccountId: savings });
  });
});

describe('a new Money', () => {
  it('starts as desktop starts it: 50/30/20, no targets nobody set, no rules nobody made', async () => {
    const { api } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const [ws] = await api.workspace.list();
    const { instanceId } = await (await api.lifeapp.install({ appId: 'money-hq', answers: {}, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    const l = await api.finance.ledger({ instanceId });
    expect(l.categories.map((c) => c.name)).toEqual(expect.arrayContaining(['Paycheck', 'Rent / Mortgage', 'Groceries', 'Debt payments']));
    expect(l.categories.filter((c) => n(c.target) > 0)).toEqual([]);
    expect(new Set(l.categories.map((c) => c.group))).toEqual(new Set(['Income', 'Needs', 'Wants', 'Savings & Debt']));
    expect((await api.finance.budgetMonth({ instanceId, month: l.today.slice(0, 7) })).method).toBe('fifty_thirty_twenty');
    expect(await api.finance.rulesList({ instanceId })).toEqual([]);
  });
});

describe('corrections', () => {
  it('an account can be given today’s balance, after rows were added', async () => {
    const m = await money();
    await m.add('2026-12-20', 'Coffee', '-12.50');
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: m.checking, balanceToday: '3200', name: 'Everyday' });
    const a = (await m.api.finance.ledger({ instanceId: m.instanceId })).accounts.find((x) => x.id === m.checking)!;
    expect(a).toMatchObject({ name: 'Everyday', balance: '3200.00', opening: '3212.50' });
    // A card: what is owed, whichever sign.
    const { id: card } = await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Card', type: 'credit_card', opening: '10' });
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: card, balanceToday: '450', limit: '2000', apr: 19.9 });
    const c = (await m.api.finance.ledger({ instanceId: m.instanceId })).accounts.find((x) => x.id === card)!;
    expect(c).toMatchObject({ balance: '-450.00', limit: '2000.00', apr: 19.9 });
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: card, limit: null, apr: null });
    const d = (await m.api.finance.ledger({ instanceId: m.instanceId })).accounts.find((x) => x.id === card)!;
    expect(d).toMatchObject({ balance: '-450.00', limit: null, apr: null });
    await expectCode(m.api.finance.accountUpdate({ instanceId: m.instanceId, id: m.checking, name: '  ' }), 'INVALID');
    await expectCode(m.api.finance.accountUpdate({ instanceId: m.instanceId, id: 'nope', name: 'x' }), 'NOT_FOUND');
  });

  it('a card that was paid off or overpaid takes its balance as owed', async () => {
    const m = await money();
    const { id: card } = await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Card', type: 'credit_card', opening: '100' });
    await m.add('2026-12-10', 'Payment', '100', undefined, card);
    await m.api.finance.accountUpdate({ instanceId: m.instanceId, id: card, balanceToday: '30' });
    expect((await m.api.finance.ledger({ instanceId: m.instanceId })).accounts.find((x) => x.id === card)!.balance).toBe('-30.00');
    // 30 owed after a payment of 5,000: the card can hold no opening credit, so this is refused rather than misread.
    await m.add('2026-12-11', 'Purchase', '-500', undefined, card);
    await expectCode(m.api.finance.accountUpdate({ instanceId: m.instanceId, id: card, balanceToday: '30' }), 'INVALID');
  });

  it('a category can be added, renamed, given a target and removed without losing its transactions', async () => {
    const m = await money();
    const group = (await m.api.finance.ledger({ instanceId: m.instanceId })).categories.find((c) => c.id === m.cat('Groceries'))!.group;
    const { id } = await m.api.finance.categoryUpsert({ instanceId: m.instanceId, name: 'Dog', group, target: '80', essential: true });
    const get = async () => (await m.api.finance.ledger({ instanceId: m.instanceId })).categories.find((c) => c.id === id);
    expect(await get()).toMatchObject({ name: 'Dog', group, target: '80.00', essential: true, rollover: false, isIncome: false });
    await m.api.finance.categoryUpsert({ instanceId: m.instanceId, id, name: 'Dog and vet', target: null, rollover: true });
    expect(await get()).toMatchObject({ name: 'Dog and vet', target: '0.00', essential: true, rollover: true });
    await expectCode(m.api.finance.categoryUpsert({ instanceId: m.instanceId, name: 'groceries', group }), 'INVALID');
    await expectCode(m.api.finance.categoryUpsert({ instanceId: m.instanceId, name: 'X', group: 'No such group' }), 'INVALID');
    const txn = await (await m.api.finance.txnCreate({ instanceId: m.instanceId, date: '2026-12-02', payee: 'Vet', amount: '-60', accountId: m.checking, categoryId: id })).id;
    const res = await m.api.finance.categoryDelete({ instanceId: m.instanceId, id, moveTo: m.cat('Groceries') });
    expect(res.moved).toEqual([txn]);
    expect(await get()).toBeUndefined();
    const page = await m.api.finance.txnsQuery({ instanceId: m.instanceId, offset: 0, limit: 10 });
    expect(page.rows.find((r) => r.id === txn)?.categoryId).toBe(m.cat('Groceries'));
    // Undo: the row comes back, and its transactions with it.
    await m.api.db.rowsRestore({ ids: res.ids });
    await m.api.finance.txnsUpdate({ instanceId: m.instanceId, updates: res.moved.map((x) => ({ id: x, categoryId: id })) });
    expect(n((await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-12' })).categories.find((c) => c.categoryId === id)?.activity)).toBe(-60);
  });

  it('a recurring item can be corrected', async () => {
    const m = await money();
    const { id } = await m.api.finance.recurringUpsert({ instanceId: m.instanceId, name: 'Rent', amount: '1200', cadence: 'monthly', nextDue: '2027-01-01', kind: 'bill' });
    await m.api.finance.recurringUpsert({ instanceId: m.instanceId, id, amount: '1250', cadence: 'quarterly', nextDue: '2027-02-01', kind: 'subscription', accountId: m.checking });
    const r = (await m.api.finance.ledger({ instanceId: m.instanceId })).recurring.find((x) => x.id === id)!;
    expect(r).toMatchObject({ name: 'Rent', amount: '-1250.00', kind: 'subscription', accountId: m.checking, dtstart: '2027-02-01' });
    expect(r.rrule).toContain('INTERVAL=3');
    await m.api.finance.recurringUpsert({ instanceId: m.instanceId, id, kind: 'income' });
    expect((await m.api.finance.ledger({ instanceId: m.instanceId })).recurring.find((x) => x.id === id)!.amount).toBe('1250.00');
    await expectCode(m.api.finance.recurringUpsert({ instanceId: m.instanceId, name: 'No amount', cadence: 'monthly', nextDue: '2027-01-01' }), 'INVALID');
    await expectCode(m.api.finance.recurringUpsert({ instanceId: m.instanceId, id, amount: '0' }), 'INVALID');
  });

  it('half of a transfer links to its other half, or makes one, and can be unlinked', async () => {
    const m = await money();
    const { id: savings } = await m.api.finance.accountCreate({ instanceId: m.instanceId, name: 'Savings', type: 'savings' });
    const out = await m.add('2026-12-10', 'ONLINE TRANSFER', '-250');
    const inn = await m.add('2026-12-12', 'FROM CHK', '250', undefined, savings);
    const link = await m.api.finance.txnLinkTransfer({ instanceId: m.instanceId, id: out, accountId: savings });
    expect(link).toEqual({ id: inn, created: false });
    const rows = async () => (await m.api.finance.txnsQuery({ instanceId: m.instanceId, offset: 0, limit: 50 })).rows;
    expect((await rows()).find((r) => r.id === out)).toMatchObject({ transferId: inn, transferAccountId: savings });
    expect((await rows()).find((r) => r.id === inn)).toMatchObject({ transferId: out, transferAccountId: m.checking });
    const alone = await m.add('2026-12-15', 'CARD PAYMENT', '-80');
    const made = await m.api.finance.txnLinkTransfer({ instanceId: m.instanceId, id: alone, accountId: savings });
    expect(made.created).toBe(true);
    expect((await rows()).find((r) => r.id === made.id)).toMatchObject({ amount: '80.00', accountId: savings, date: '2026-12-15', transferId: alone });
    expect(await m.api.finance.txnLinkTransfer({ instanceId: m.instanceId, id: out, accountId: null })).toEqual({ id: null, created: false });
    expect((await rows()).filter((r) => [out, inn].includes(r.id)).map((r) => r.transferId)).toEqual([null, null]);
    await expectCode(m.api.finance.txnLinkTransfer({ instanceId: m.instanceId, id: out, accountId: m.checking }), 'INVALID');
  });
});

describe('finding transactions', () => {
  it('narrows by category and dates, split parts included', async () => {
    const m = await money();
    const a = await m.add('2026-11-30', 'Grocer', '-10', 'Groceries');
    const b = await m.add('2026-12-01', 'Grocer', '-20', 'Groceries');
    const s = await m.add('2026-12-31', 'Warehouse', '-50');
    await m.api.finance.txnSplit({ instanceId: m.instanceId, parentId: s, parts: [{ categoryId: m.cat('Groceries'), amount: '-30' }, { categoryId: m.cat('Shopping'), amount: '-20' }] });
    const q = (req: { from?: string; to?: string }) => m.api.finance.txnsQuery({ instanceId: m.instanceId, categoryId: m.cat('Groceries'), offset: 0, limit: 20, ...req });
    expect((await q({})).rows.map((r) => r.id)).toEqual([s, b, a]);
    const dec = await q({ from: '2026-12-01', to: '2026-12-31' });
    expect(dec.rows.map((r) => r.id)).toEqual([s, b]);
    // Only the part in this category counts in the total under the list.
    expect(dec.outflow).toBe('50.00');
    await expectCode(q({ from: 'soon' }), 'INVALID');
  });
});

describe('goals', () => {
  it('says how many payments the monthly amount is divided over', async () => {
    const m = await money();
    const p = await m.api.finance.goalPlan({ target: '750', by: '2027-03-01', current: '0', annualYieldPct: '0' });
    expect(p.monthsLeft).toBe(3);
    expect(n(p.monthlyRequired) * p.monthsLeft).toBeGreaterThanOrEqual(750);
  });
});

describe('the demo', () => {
  for (const at of ['2026-11-26T10:00:00Z', '2026-12-24T15:00:00Z', '2027-02-03T15:00:00Z']) {
    it(`opens with a budget that adds up and funds that agree with their goals (${at.slice(0, 10)})`, async () => {
      const { api, backend } = await mockApi({ freeze: Date.parse(at) });
      const instanceId = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
      const month = at.slice(0, 7);
      const [l, bm] = await Promise.all([api.finance.ledger({ instanceId }), api.finance.budgetMonth({ instanceId, month })]);
      expect(n(bm.toBeAssigned)).toBeGreaterThanOrEqual(0);
      expect(n(bm.toBeAssigned)).toBeLessThan(4000);
      const available = (name: string) => n(bm.categories.find((c) => c.categoryId === l.categories.find((x) => x.name === name)!.id)!.available);
      const saved = (name: string) => {
        const g = l.goals.find((x) => x.name.startsWith(name))!;
        return g.accountId ? n(l.accounts.find((a) => a.id === g.accountId)!.balance) : n(g.saved);
      };
      expect(available('Emergency fund')).toBeCloseTo(saved('Emergency fund'), 2);
      expect(available('Car replacement')).toBeCloseTo(saved('Car replacement'), 2);
      expect(available('Annual insurance')).toBeCloseTo(saved('Annual insurance'), 2);
      expect(available('Vacation fund')).toBeCloseTo(saved('Lisbon'), 2);
    });
  }
});

export type { Api };

describe('without a budget Home says what was spent, not "over"', () => {
  const glance = (m: Awaited<ReturnType<typeof money>>) => m.api.finance.glance({ instanceId: m.instanceId });

  it('one coffee and no income: nothing is left or over', async () => {
    for (const method of ['fifty_thirty_twenty', 'pay_yourself_first', 'track_only', 'zero_based']) {
      const m = await money(method);
      expect((await glance(m)).spent).toBeUndefined();
      await m.add('2026-12-24', 'Coffee', '-4.50');
      const g = await glance(m);
      expect([method, g.left, g.spent]).toEqual([method, undefined, '4.5']);
    }
  });

  it('what was assigned is the budget, the same number on Home, Overview and Budget', async () => {
    for (const method of ['fifty_thirty_twenty', 'pay_yourself_first', 'track_only', 'zero_based']) {
      const m = await money(method);
      await m.add('2026-11-30', 'Pension', '3000', 'Paycheck'); // last month's income is not this month's
      await m.assign('2026-12', { Groceries: '400', Transportation: '120', 'Dining out': '150' });
      await m.add('2026-12-20', 'Grocer', '-62.40', 'Groceries');
      await m.add('2026-12-21', 'Lunch with Helena', '-24.50');
      await m.add('2026-12-22', 'Corner Cafe', '-12', 'Coffee');
      const g = await glance(m);
      expect([method, g.left, g.spent]).toEqual([method, '571.1', '98.9']);
      if (method !== 'zero_based') expect(g.alert?.kind).not.toBe('over'); // nobody gave Coffee an amount to be over
      const o = await m.api.finance.overview({ instanceId: m.instanceId, month: '2026-12' });
      const b = await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-12' });
      const by = spendingBudget(o.budget, o.uncategorizedOut);
      expect(by.remaining).toBeCloseTo(571.1, 2);
      if (method === 'zero_based') continue;
      expect([n(o.leftBudget), n(o.leftSpent), n(o.leftToSpend)]).toEqual([670, 98.9, 571.1]);
      expect([n(b.leftBudget), n(b.leftSpent), n(b.leftToSpend)]).toEqual([670, 98.9, 571.1]);
      // Two dollars of interest do not turn the plan into a budget of 1.60.
      await m.add('2026-12-23', 'Interest', '2', 'Other income');
      expect((await glance(m)).left).toBe('571.1');
    }
  });

  it('no plan and no income this month: no screen has a "left"', async () => {
    const m = await money('fifty_thirty_twenty');
    await m.add('2026-11-30', 'Payroll', '3000', 'Paycheck');
    await m.add('2026-12-01', 'Landlord', '-1400', 'Rent');
    const o = await m.api.finance.overview({ instanceId: m.instanceId, month: '2026-12' });
    const b = await m.api.finance.budgetMonth({ instanceId: m.instanceId, month: '2026-12' });
    expect([o.leftToSpend, b.leftToSpend, (await glance(m)).left]).toEqual([undefined, undefined, undefined]);
    expect((await glance(m)).spent).toBe('1400');
  });
});
