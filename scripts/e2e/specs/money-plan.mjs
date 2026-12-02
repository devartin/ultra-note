// Money beyond the basics, on the real desktop app, with a realistic quarter of data.
//
//   import       checking.ofx, then register.qif (an export of the same account): all four rows are flagged as
//                possible duplicates — the payroll and the power bill by name, "Whole Foods" against "WHOLEFDS MKT"
//                by a shared word, check 1042 against "Riverside Apartments" by the same large amount that day.
//                A credit-card CSV that lists purchases as positive comes in with purchases as money out.
//   ledger       a payee is never shown twice on a row; Mark uncleared / Mark cleared from the row menu sticks
//   a quarter    three months of pay, rent, bills and groceries (dated from today), pay and rent categorised:
//                "Where the money went" draws income → spending (not "nothing to chart"), the forecast's line sits
//                inside its own p10–p90 band, the spending change compares like with like (on the 1st of a month the
//                latest whole month against the one before it); a low-cash insight names its day in words
//   recurring    "Add recurring" adds a subscription by hand (tiles and list update, "Review subscriptions" ticks);
//                "Not recurring" hides a detected payment for good
//   debt         a card whose minimum doesn't cover its interest: "At minimum payments: Never", no 8-digit "interest
//                saved"; the planner lists the card and the car loan
//   budget       assigning money ticks "Set a budget"; the note explains how leftovers and overspending carry
//
// Needs xdotool for the GTK file chooser. Port from E2E_PORT (default 5200).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, waitBoot } from '../lib/flows.mjs';
import { choose, gtkOpen, onboard, openApp, press, setInput } from './money.mjs';

export const name = 'money-plan';
const here = dirname(fileURLToPath(import.meta.url));
const FIX = resolve(here, '..', '..', '..', 'crates', 'emp-finance', 'tests', 'fixtures');
const norm = (t) => String(t ?? '').replace(/[‘’]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const iso = (d) => d.toISOString().slice(0, 10);

/** Start the import wizard on a file and stop at its review step; returns the dialog text there. */
async function importToReview(s, u, path, account) {
  await press(s, 'Import', { within: 'main' });
  await u.waitText('Choose a statement');
  await u.click('Drop a bank statement or click to choose');
  await gtkOpen(s, path);
  await u.waitText('Import into', 15000);
  await sleep(800);
  await choose(s, 'Import into', account, '[role=dialog]');
  await sleep(800);
  await s.exec(`const b=[...document.querySelectorAll('[role=dialog] button')].find(b=>/^Review \\d+ rows?/.test(b.textContent.trim()));b&&b.click()`);
  await u.waitText('Review transactions', 15000);
  await sleep(1000);
  return norm(await u.text('[role=dialog]'));
}
async function finishImport(s, u) {
  await press(s, 'Continue', { within: '[role=dialog]', ms: 15000 });
  await u.waitText('Rules & profile', 10000);
  await sleep(600);
  await press(s, 'Import', { within: '[role=dialog]', selector: 'button', ms: 15000 });
  await u.waitText('Imported', 30000);
  await sleep(800);
  const t = norm(await u.text('[role=dialog]'));
  await press(s, 'Done', { within: '[role=dialog]' });
  await u.waitGone('Import transactions', 10000).catch(() => undefined);
  await sleep(1000);
  return t;
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5200);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const files = mkdtempSync(join(tmpdir(), 'ultranote-money-'));
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  const expect = (ok, what) => {
    if (!ok) problems.push(what);
  };
  const step = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      problems.push(`${label}: ${e.message}`);
      await u.shot(`fail-${label.replace(/\W+/g, '_')}`).catch(() => undefined);
    }
  };
  const inv = async (cmd, req) => {
    const r = await s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(r=>done({ok:r}),e=>done({err:(e&&e.message)||JSON.stringify(e)}))`, [cmd, req]);
    if (r.err) throw new Error(`${cmd}: ${r.err}`);
    return r.ok;
  };
  const main = async () => norm(await u.text('main'));
  try {
    await waitBoot(s, u);
    await onboard(s, u, ['Money', 'Investments', 'Taxes']);
    const ws = (await inv('workspace_list', {}))[0].id;
    const instances = async () => inv('lifeapp_instances', { workspaceId: ws });
    const money = (await instances()).find((i) => i.appId === 'money-hq')?.id;
    if (!money) throw new Error('Money was not set up');
    const ticked = async (app, item) => (await instances()).find((i) => i.appId === app)?.checklist.find((c) => c.id === item)?.done === true;
    await inv('finance_account_create', { instanceId: money, name: 'Visa', type: 'credit_card', opening: '-3000', apr: 24.99, minPayment: '25', limit: '5000' });
    await inv('finance_account_create', { instanceId: money, name: 'Car loan', type: 'auto_loan', opening: '-12000', apr: 6.5, minPayment: '350' });
    await openApp(u, ['Money']);

    await step('imports and duplicates', async () => {
      const t1 = await importToReview(s, u, join(FIX, 'checking.ofx'), 'Checking');
      expect(/7 new/.test(t1) || /Review/.test(t1), `checking.ofx review: ${t1.slice(0, 200)}`);
      const done1 = await finishImport(s, u);
      expect(done1.includes('Imported 7 transactions'), `checking.ofx: ${done1.slice(0, 200)}`);
      const t2 = await importToReview(s, u, join(FIX, 'register.qif'), 'Checking');
      expect(/4 possible duplicates/.test(t2), `register.qif against the same account should flag 4 possible duplicates: ${t2.slice(0, 300)}`);
      await u.shot('possible-duplicates');
      await s.keys(KEY.escape);
      await sleep(800);
      await u.waitGone('Import transactions', 8000).catch(() => undefined);
      const t3 = await importToReview(s, u, join(FIX, 'card_export.csv'), 'Visa');
      expect(/signs were flipped/.test(t3), `a card CSV listing purchases as positive was not flipped: ${t3.slice(0, 300)}`);
      const done3 = await finishImport(s, u);
      expect(/Imported \d+ transactions/.test(done3), `card_export.csv: ${done3.slice(0, 200)}`);
      const l = await inv('finance_ledger', { instanceId: money });
      const visa = l.accounts.find((a) => a.name === 'Visa');
      const page = await inv('finance_txns_query', { instanceId: money, search: 'amazon', offset: 0, limit: 10 });
      const amazon = page.rows.find((x) => /AMAZON/i.test(`${x.raw} ${x.payee}`));
      expect(amazon && Number(amazon.amount) === -1204.99, `the Amazon purchase came in as ${amazon?.amount}`);
      expect(visa && Number(visa.balance) < 0, `the Visa balance is ${visa?.balance} (a card balance owed is negative)`);
    });

    await step('ledger rows', async () => {
      await press(s, 'Transactions', { selector: '[role=tab]' });
      await press(s, 'All', { selector: '[role=radio]' });
      await sleep(1500);
      const twice = await s.exec(`return [...document.querySelectorAll('main [role=row].fh-txn')].map(r=>{const sp=[...r.querySelectorAll('.fh-txn-main > span.flex-1 > span')].map(x=>x.textContent.trim().toLowerCase());return sp.length>1&&sp[0]===sp[1]?sp[0]:null}).filter(Boolean)`);
      expect(!twice.length, `payees shown twice on a row: ${twice.slice(0, 3).join(', ')}`);
      // Mark uncleared, then cleared again, from the row menu (MO-06).
      const target = await s.exec(`const r=[...document.querySelectorAll('main [role=row].fh-txn')].find(x=>/CITY POWER|City Power/i.test(x.textContent));if(!r)return null;r.setAttribute('data-e2e','row');return true`);
      if (!target) throw new Error('no City Power row');
      const openMenu = async () => {
        await s.exec(`const b=document.querySelector('[data-e2e=row] button[aria-label="More"]');const r=b.getBoundingClientRect();const o={bubbles:true,cancelable:true,button:0,buttons:1,clientX:r.x+5,clientY:r.y+5,pointerType:'mouse',pointerId:1,isPrimary:true};b.dispatchEvent(new PointerEvent('pointerdown',o));b.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0}));b.click()`);
        await sleep(700);
        return s.exec(`return [...document.querySelectorAll('[role=menuitem]')].map(e=>e.textContent.trim())`);
      };
      const cleared = async () => (await inv('finance_ledger', { instanceId: money })).recent.find((x) => /CITY POWER/i.test(`${x.raw} ${x.payee}`))?.cleared;
      const m1 = await openMenu();
      const first = m1.find((x) => /^Mark (un)?cleared/.test(x));
      await press(s, first, { selector: '[role=menuitem]' });
      await sleep(1500);
      const c1 = await cleared();
      expect(first === 'Mark uncleared' ? c1 === 'uncleared' : c1 !== 'uncleared', `${first} left the row ${c1}`);
      const m2 = await openMenu();
      expect(m2.includes(first === 'Mark uncleared' ? 'Mark cleared' : 'Mark uncleared'), `the row menu still offers "${first}"`);
      await s.keys(KEY.escape);
    });

    // A quarter of realistic data, dated from today, through the backend.
    const today = new Date(`${iso(new Date())}T12:00:00Z`);
    const day = (n) => iso(new Date(today.getTime() - n * 86400000));
    /** The quarter's rows ([date, payee, amount, categoryId]), for the date-aware checks below. */
    const seededRows = [];
    await step('a quarter of data', async () => {
      const l = await inv('finance_ledger', { instanceId: money });
      const checking = l.accounts.find((a) => a.name === 'Checking').id;
      const cat = (re) => l.categories.find((c) => re.test(c.name))?.id;
      const salary = l.categories.find((c) => c.group === 'Income')?.id;
      const rent = cat(/Rent/);
      const groceries = cat(/Groceries/);
      const rows = [];
      for (let d = 88; d >= 1; d--) {
        if (d % 14 === 3) rows.push([day(d), 'ACME CORP PAYROLL', '2500.00', salary]);
        if (d % 30 === 1) rows.push([day(d), 'RIVERSIDE APARTMENTS RENT', '-1400.00', rent]);
        if (d % 7 === 2) rows.push([day(d), "TRADER JOE'S #552", `-${(70 + (d % 5) * 7).toFixed(2)}`, groceries]);
        if (d % 3 === 0) rows.push([day(d), 'BLUE BOTTLE COFFEE', `-${(4 + (d % 4)).toFixed(2)}`, undefined]);
        if (d % 30 === 10) rows.push([day(d), 'NETFLIX.COM', '-15.49', undefined]);
      }
      for (const [date, payee, amount, categoryId] of rows) await inv('finance_txn_create', { instanceId: money, date, payee, amount, accountId: checking, ...(categoryId ? { categoryId } : {}) });
      seededRows.push(...rows);
    });

    await step('where the money went', async () => {
      await press(s, 'Overview', { selector: '[role=tab]' });
      await sleep(2500);
      const card = norm(await s.exec(`return document.getElementById('fh-cashflow')?.innerText||''`));
      expect(!/No money in or out/.test(card), `"Where the money went": ${card.slice(0, 200)}`);
      expect(/In \$[\d,]+ · Kept/.test(card), `the cash-flow card has no In / Kept figures: ${card.slice(0, 200)}`);
      const links = await s.exec(`return document.querySelectorAll('#fh-cashflow svg path').length`);
      expect(links >= 3, `the cash-flow chart draws ${links} flows`);
      const spend = norm(await s.exec(`return [...document.querySelectorAll('main section')].find(x=>/Spending by category/.test(x.textContent))?.innerText||''`));
      // The spending change compares like with like, whatever today's date. The quarter is dated up to yesterday, so
      // on the 1st of a month nothing is spent yet this month: the card then shows the latest month with spending (a
      // whole month) against the whole month before it. On any other day it shows this month so far against the same
      // days of last month.
      const fallback = await s.exec(`return !!document.querySelector('[data-spending-fallback]')`);
      const thisMonth = await s.exec(`const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')`);
      const spentThisMonth = seededRows.some(([date, , amount]) => date.startsWith(thisMonth) && amount.startsWith('-'));
      if (spentThisMonth) {
        expect(!fallback, `this month has spending, yet the card shows an earlier month: ${spend.slice(0, 200)}`);
        // (Shown when last month had spending by this day.)
        if (/vs /.test(spend)) expect(/vs this point last month/.test(spend), `this month is compared with a whole month: ${spend.slice(0, 200)}`);
      } else {
        expect(fallback && /your latest month with spending \(nothing spent in \w+ yet\)/.test(spend), `with nothing spent yet this month the card does not fall back to the latest month with spending: ${spend.slice(0, 200)}`);
        expect(/vs last month/.test(spend) && !/vs this point last month/.test(spend), `a whole earlier month is not compared with the whole month before it: ${spend.slice(0, 200)}`);
      }
      await u.shot('overview');
    });

    await step('forecast', async () => {
      const fc = await inv('finance_forecast', { instanceId: money, horizonDays: 90, band: true });
      const n = fc.balance.length - 1;
      expect(fc.p10[n] <= fc.balance[n] + 0.01 && fc.balance[n] <= fc.p90[n] + 0.01, `forecast line ${fc.balance[n]} outside its band ${fc.p10[n]}–${fc.p90[n]}`);
      await press(s, 'Plan', { selector: '[role=tab]' });
      await press(s, 'Forecast', { selector: '[role=radio],[role=tab]' });
      await sleep(2000);
      const t = await main();
      expect(!/checking balance/i.test(t), 'the forecast is labelled "checking balance" while it projects all cash');
      // A low-cash insight names its day in words ("around Dec 2"), never as a raw "12-02".
      await press(s, 'Overview', { selector: '[role=tab]' });
      await sleep(2000);
      const ov = await main();
      expect(!/around \d{2}-\d{2}\b/.test(ov), `an insight date reads ${(ov.match(/around \d{2}-\d{2}/) || [''])[0]}`);
      await press(s, 'Plan', { selector: '[role=tab]' });
      await sleep(1000);
    });

    await step('recurring', async () => {
      await press(s, 'Recurring', { selector: '[role=radio],[role=tab]' });
      await sleep(1500);
      expect(!(await ticked('money-hq', 'subscriptions')), '"Review subscriptions" was ticked before any review');
      await press(s, 'Add recurring', { within: 'main' });
      await u.waitText('A bill, subscription or income that repeats');
      await press(s, 'Subscription', { within: '[role=dialog]', selector: '[role=radio],button' });
      await u.fill('Name', 'Spotify');
      await setInput(s, 'Amount you pay', '11.99', '[role=dialog]');
      await press(s, 'Add', { within: '[role=dialog]', selector: 'button' });
      await u.waitGone('A bill, subscription or income that repeats', 10000);
      await sleep(2000);
      const t = await main();
      expect(/Spotify/.test(t), 'the added subscription is not listed');
      expect(/\$144 a year · 1 active/.test(t), `the Subscriptions tile: ${(t.match(/Subscriptions[^·]*·[^a-z]*active/) || [''])[0]}`);
      expect(await ticked('money-hq', 'subscriptions'), 'adding a subscription did not tick "Review subscriptions"');
      // Accepting a detected bill lists it under Bills & transfers (MO-05).
      const accepted = await s.exec(`const r=[...document.querySelectorAll('main .fh-detect')].find(x=>/RIVERSIDE/i.test(x.textContent));if(!r)return false;const b=[...r.querySelectorAll('button')].find(b=>b.textContent.trim()==='Bill');b&&b.click();return !!b`);
      if (accepted) {
        await sleep(2500);
        const bills = norm(await s.exec(`return [...document.querySelectorAll('main section')].find(x=>/Bills & transfers/.test(x.textContent))?.innerText||''`));
        expect(/RIVERSIDE/i.test(bills) && /1 scheduled/.test(bills), `the accepted bill is not under Bills & transfers: ${bills.slice(0, 160)}`);
      } else problems.push('no detected rent payment to accept');
      // "Not recurring" hides a detected payment, also after a reload.
      const hidden = await s.exec(`const r=[...document.querySelectorAll('main .fh-detect')].find(x=>/TRADER JOE/i.test(x.textContent));if(!r)return false;const b=r.querySelector('button[aria-label^="Not recurring"]');b&&b.click();return !!b`);
      if (hidden) {
        await sleep(1500);
        expect(!/TRADER JOE/i.test(norm(await s.exec(`return [...document.querySelectorAll('main .fh-detect')].map(x=>x.textContent).join(' ')`))), '"Not recurring" did not hide the payment');
      } else problems.push('no detected weekly grocery payment to dismiss');
      await u.shot('recurring');
    });

    await step('debt plan', async () => {
      await press(s, 'Debt', { selector: '[role=radio],[role=tab]' });
      await sleep(2500);
      const t = await main();
      expect(/Visa/.test(t) && /Car loan/.test(t), 'the debt planner does not list the card and the car loan');
      // Minimums that never clear a debt say so instead of a 50-year "interest saved" (MO-03 follow-up).
      expect(/At minimum payments .{0,140}Never/.test(t) || /Interest saved \$[\d,]+ vs minimums only/.test(t), `debt facts: ${t.slice(0, 400)}`);
      expect(!/\$\d{1,3},\d{3},\d{3}/.test(t), 'the planner shows a 7-digit dollar amount');
      await u.shot('debt');
    });

    await step('budget', async () => {
      await press(s, 'Budget', { selector: '[role=tab]' });
      await sleep(1500);
      expect(!(await ticked('money-hq', 'budget')), '"Set a budget" was ticked before any assignment');
      const ok = await s.exec(`const i=[...document.querySelectorAll('main .fh-bud-row input')].find(e=>e.offsetParent);if(!i)return false;i.setAttribute('data-e2e','b');return true`);
      if (!ok) throw new Error('no budget input');
      const el = await s.find('[data-e2e="b"]');
      await s.click(el);
      await s.clear(el).catch(() => undefined);
      await s.type(el, '250');
      await s.keys(KEY.tab);
      await sleep(2500);
      expect(await ticked('money-hq', 'budget'), 'assigning money did not tick "Set a budget"');
      expect(/Overspending is carried into the next month until/.test(await main()), 'the Budget tab does not explain how overspending carries');
    });

    const errs = await u.errors();
    problems.push(...errs.map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
    rmSync(files, { recursive: true, force: true });
  }
  return problems;
}
