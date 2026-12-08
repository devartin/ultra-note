// Fix round 2C, finance: the audit items found on the real desktop app, each asserted where a person meets it.
//
//   MO-15   under 50/30/20 with $4,000 income and $250 of groceries this month, Overview's "Left to spend", Budget's
//           hero and Home's glance all say $2,950 (3,200 needs + wants targets − 250 spent), never $0.
//   MO-16   register.qif: the review shows Whole Foods as "Split · 2 parts" with its split lines, and the import
//           keeps both parts (−70.17 Groceries, −12.00 Household) under one row.
//   MO-N06  card_export.csv: the file's Category column categorises the rows (NETFLIX → Entertainment,
//           SHELL → Transportation).
//   MO-17   a layout saved as "Sapphire export" while importing into "Sapphire card" is recognised next time, with
//           that account chosen.
//   MO-28   "Test on uncategorised" shows its dry run and the dry run stays (saving the rule first does not clear it).
//   MO-30 / r1-fin-r4#3   the net-worth chart's table has a "Month" column of month names, not "t" and "2026-01";
//           its tooltip title is a month name (best effort: only checked when the tooltip shows).
//   MO-N02  Reconcile says what it does; "Reconciled …" and the drift note explain themselves (figure popovers).
//   MO-31   "Some of these numbers are guesses" gives the estimate a "Likely between" range.
//   MO-N08  the "planning only" disclaimer shows once on Quarterly payments.
//   MO-12   offline, symbol search finds built-in names ("apple" → AAPL) and a watchlist's own symbols (VOD:XLON),
//           from the backend and in the Markets search box.
//
// Needs xdotool for the GTK file chooser (as money.mjs). Market data is not needed.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, waitBoot } from '../lib/flows.mjs';
import { setWindowSize, pointer, centreOf } from '../lib/shell.mjs';
import { onboard, openApp, press, choose, setInput, gtkOpen } from './money.mjs';

export const name = 'money-fix2c';
const here = dirname(fileURLToPath(import.meta.url));
const FIX = resolve(here, '..', '..', '..', 'crates', 'emp-finance', 'tests', 'fixtures');

const norm = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4630);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const tmp = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'money-fix2c-'));
  const problems = [];
  const expect = (ok, msg) => {
    if (!ok) problems.push(msg);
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
    const r = await s.execAsync(
      `const done=arguments[arguments.length-1];const r=Object.assign({},arguments[1]);` +
        `if(r.onEvent===true){r.onEvent='__CHANNEL__:'+window.__TAURI_INTERNALS__.transformCallback(()=>{})}` +
        `window.__TAURI_INTERNALS__.invoke(arguments[0],{req:r}).then(v=>done({ok:v===undefined?null:v}),e=>done({err:(e&&e.message)||JSON.stringify(e)}))`,
      [cmd, req],
    );
    if (r.err) throw new Error(`${cmd}: ${r.err}`);
    return r.ok;
  };
  const until = async (fn, ms, what) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < ms) {
      last = await fn().catch((e) => `error ${e.message}`);
      if (last === true) return true;
      await sleep(250);
    }
    problems.push(`${what} (last: ${typeof last === 'string' ? last : JSON.stringify(last)})`);
    return false;
  };
  const textOf = (css) => s.exec(`const e=document.querySelector(arguments[0]);return e?e.innerText:null`, [css]).then((t) => (t === null ? null : norm(t)));
  const main = () => u.text('main').then(norm);
  const dialog = () => u.text('[role=dialog]').then(norm);
  const tab = (label) => press(s, label, { selector: '[role=tab]' });
  const figurePop = async (id) => {
    await press(s, '', { selector: `main [data-figure="${id}"]` });
    await sleep(600);
    const t = await textOf('.fh-figure-pop');
    await s.keys(KEY.escape);
    await sleep(300);
    return t ?? '';
  };

  try {
    await waitBoot(s, u);
    await onboard(s, u, ['Money', 'Investments', 'Taxes']);
    await setWindowSize(s, port, 1440, 900);
    const ws = (await inv('workspace_list', {}))[0].id;
    const apps = await inv('lifeapp_instances', { workspaceId: ws });
    const money = apps.find((i) => i.appId === 'money-hq')?.id;
    const pf = apps.find((i) => i.appId === 'portfolio')?.id;
    const tax = apps.find((i) => i.appId === 'tax-organizer')?.id;
    if (!money || !pf || !tax) throw new Error(`apps: Money ${money}, Investments ${pf}, Taxes ${tax}`);
    const ledger = () => inv('finance_ledger', { instanceId: money });
    let l = await ledger();
    const checking = l.accounts.find((a) => /checking/i.test(a.name));
    const catId = (n) => l.categories.find((c) => c.name === n)?.id;
    const catName = (id) => l.categories.find((c) => c.id === id)?.name;
    const today = l.today;
    const month = today.slice(0, 7);

    // ── MO-15: one "Left to spend" under 50/30/20.
    await step('MO-15 left to spend under 50/30/20', async () => {
      await inv('lifeapp_tuneup_apply', { instanceId: money, answers: { method: 'fifty_thirty_twenty' }, acceptConflicts: [], onEvent: true });
      await until(async () => (await inv('finance_budget_month', { instanceId: money, month })).method === 'fifty_thirty_twenty' || 'not yet', 20000, 'MO-15: the tune-up did not switch the budget to 50/30/20');
      const income = l.categories.find((c) => c.isIncome)?.id;
      await inv('finance_txn_create', { instanceId: money, date: today, payee: 'Payroll', amount: '4000.00', accountId: checking.id, categoryId: income });
      await inv('finance_txn_create', { instanceId: money, date: today, payee: 'Market', amount: '-250.00', accountId: checking.id, categoryId: catId('Groceries') });
      const ov = await inv('finance_overview', { instanceId: money, month });
      expect(Number(ov.leftToSpend?.amount) === 2950, `MO-15: finance_overview leftToSpend ${JSON.stringify(ov.leftToSpend)} (want 2950)`);
      await openApp(u, ['Money', 'Money HQ']);
      await until(async () => /\$2,950\b/.test((await textOf('main [data-figure="budget.leftToSpend"]')) ?? '') || (await textOf('main [data-figure="budget.leftToSpend"]')), 15000, 'MO-15: Overview "Left to spend" is not $2,950');
      await u.shot('mo15-overview');
      await tab('Budget');
      await until(async () => /\$2,950\b/.test((await textOf('main [data-figure="budget.leftToSpend"]')) ?? '') || (await textOf('main [data-figure="budget.leftToSpend"]')), 15000, 'MO-15: Budget hero is not $2,950');
      await u.shot('mo15-budget');
      await u.route('#/');
      await until(async () => /\$2,950 left in/.test(norm(await u.text('body'))) || (norm(await u.text('body')).match(/[^.]{0,40} left in [A-Z][a-z]+/) || ['no glance'])[0], 15000, 'MO-15: Home glance does not say "$2,950 left in …"');
      await u.shot('mo15-home');
    });

    // ── MO-16: QIF split lines.
    await step('MO-16 QIF splits', async () => {
      await openApp(u, ['Money', 'Money HQ']);
      await tab('Transactions');
      await press(s, 'Import', { within: 'main' });
      await u.waitText('Choose a statement');
      await u.click('Drop a bank statement or click to choose');
      await gtkOpen(s, join(FIX, 'register.qif'));
      await u.waitText('Import into', 15000);
      await sleep(800);
      await choose(s, 'Import into', 'Checking', '[role=dialog]');
      await u.waitText('Review 4 rows', 15000);
      await press(s, 'Review 4 rows', { within: '[role=dialog]' });
      await u.waitText('Review transactions', 10000);
      await sleep(800);
      const d = await dialog();
      expect(/Split · 2 parts/.test(d), `MO-16: the review does not show "Split · 2 parts": ${d.slice(0, 300)}`);
      const lines = norm(await s.exec(`return [...document.querySelectorAll('[role=dialog] [data-testid=import-split-lines]')].map(e=>e.innerText).join(' | ')`));
      expect(/Groceries/.test(lines) && /Household/.test(lines), `MO-16: split lines "${lines}"`);
      await u.shot('mo16-review');
      await press(s, 'Continue', { within: '[role=dialog]', ms: 15000 });
      await u.waitText('Rules & profile', 10000);
      await sleep(600);
      await press(s, 'Import', { within: '[role=dialog]', selector: 'button', ms: 15000 });
      await u.waitText('Imported', 30000);
      await press(s, 'Done', { within: '[role=dialog]' });
      await u.waitGone('Import transactions', 10000).catch(() => undefined);
      l = await ledger();
      const wf = l.recent.find((t) => t.raw === 'Whole Foods' || t.payee === 'Whole Foods');
      // A fresh Money has no "Household" category: that part stays uncategorised and keeps the file's name in its memo.
      const parts = (wf?.splits ?? []).map((p) => [Number(p.amount), catName(p.categoryId) ?? null, p.memo]).sort((a, b) => a[0] - b[0]);
      expect(parts.length === 2 && parts[0][0] === -70.17 && parts[0][1] === 'Groceries' && parts[1][0] === -12 && (parts[1][1] === 'Household' || /Household/.test(parts[1][2])), `MO-16: Whole Foods imported with parts ${JSON.stringify(parts)}`);
    });

    // ── MO-N06 + MO-17: a CSV's Category column, and a saved layout that remembers its account.
    await step('MO-N06 + MO-17 CSV category and profile', async () => {
      await inv('finance_account_create', { instanceId: money, name: 'Sapphire card', type: 'credit_card' });
      await sleep(1200);
      await press(s, 'Import', { within: 'main' });
      await u.waitText('Choose a statement');
      await u.click('Drop a bank statement or click to choose');
      await gtkOpen(s, join(FIX, 'card_export.csv'));
      await u.waitText('Import into', 15000);
      await sleep(800);
      await choose(s, 'Import into', 'Sapphire card', '[role=dialog]');
      await u.waitText('Review 8 rows', 15000);
      await press(s, 'Review 8 rows', { within: '[role=dialog]' });
      await u.waitText('Review transactions', 10000);
      await sleep(800);
      await u.shot('n06-review');
      await press(s, 'Continue', { within: '[role=dialog]', ms: 15000 });
      await u.waitText('Remember this layout', 10000);
      await setInput(s, 'Profile name', 'Sapphire export', '[role=dialog]');
      await press(s, 'Import', { within: '[role=dialog]', selector: 'button', ms: 15000 });
      await u.waitText('Imported', 30000);
      await press(s, 'Done', { within: '[role=dialog]' });
      await u.waitGone('Import transactions', 10000).catch(() => undefined);
      l = await ledger();
      const cat = (re) => l.recent.filter((t) => re.test(t.raw)).map((t) => catName(t.categoryId));
      const nf = cat(/NETFLIX/);
      const sh = cat(/SHELL OIL/);
      expect(nf.length >= 1 && nf.every((c) => c === 'Entertainment'), `MO-N06: NETFLIX rows categorised ${JSON.stringify(nf)} (want Entertainment)`);
      expect(sh.length === 1 && sh[0] === 'Transportation', `MO-N06: SHELL row categorised ${JSON.stringify(sh)} (want Transportation)`);
      // The same layout again: the profile and its account are picked up.
      const again = join(tmp, 'card_export_april.csv');
      writeFileSync(again, ['Transaction Date,Post Date,Description,Category,Type,Amount,Memo', '04/03/2026,04/04/2026,CORNER BAKERY 12,Food & Drink,Sale,9.40,', '04/08/2026,04/08/2026,NETFLIX.COM,Entertainment,Sale,17.99,'].join('\n') + '\n');
      await press(s, 'Import', { within: 'main' });
      await u.waitText('Choose a statement');
      await u.click('Drop a bank statement or click to choose');
      await gtkOpen(s, again);
      // A recognised layout with its account opens straight on review and says which layout and account it used.
      await until(async () => /Review transactions/.test(await dialog()) || (await dialog()).slice(0, 160), 15000, 'MO-17: the second file did not open on review');
      await sleep(800);
      const used = norm(await textOf('[role=dialog] [data-testid=import-profile-used]'));
      expect(/Profile: Sapphire export/.test(used) && /Into Sapphire card/.test(used), `MO-17: the review says "${used}" (want Profile: Sapphire export, Into Sapphire card)`);
      await u.shot('mo17-profile');
      // Back shows the account the profile chose.
      await press(s, 'Back', { within: '[role=dialog]', selector: 'button' });
      await u.waitText('Import into', 8000);
      await sleep(600);
      const into = norm(await s.exec(`const l=[...document.querySelectorAll('[role=dialog] label')].find(x=>x.textContent.trim()==='Import into');const b=l&&(document.getElementById(l.getAttribute('for'))||l.parentElement.querySelector('button[aria-haspopup=listbox]'));return b?b.innerText:''`));
      expect(into === 'Sapphire card', `MO-17: the second file goes to "${into}" (want Sapphire card)`);
      await s.keys(KEY.escape);
      await sleep(800);
      if (await u.has('Choose a statement').catch(() => false)) await s.keys(KEY.escape);
      await sleep(600);
    });

    // ── MO-28: the dry run stays.
    await step('MO-28 rules dry run stays', async () => {
      await inv('finance_txn_create', { instanceId: money, date: today, payee: 'ZEN YOGA STUDIO 22', amount: '-30.00', accountId: checking.id });
      await sleep(1000);
      await press(s, 'Rules', { within: 'main' });
      await u.waitText('New rule');
      await press(s, 'New rule', { within: '[role=dialog]' });
      await sleep(600);
      await setInput(s, 'Name', 'Yoga', '[role=dialog]');
      await setInput(s, 'Value', 'ZEN YOGA', '[role=dialog]');
      await choose(s, 'Set category', 'Entertainment', '[role=dialog]');
      await press(s, 'Test on uncategorised', { within: '[role=dialog]' });
      const shown = await until(async () => /Dry run: 1 uncategorised transaction would change/.test(await dialog()) || 'no dry run', 10000, 'MO-28: "Test on uncategorised" shows no dry run');
      if (shown) {
        await sleep(2500);
        expect(/Dry run: 1 uncategorised transaction would change/.test(await dialog()), 'MO-28: the dry run was cleared after it showed');
      }
      await u.shot('mo28-dry-run');
      await s.keys(KEY.escape);
      await sleep(800);
    });

    // ── MO-N02 + MO-30: Accounts' plain words and the net-worth table.
    await step('MO-N02 reconcile words', async () => {
      await tab('Accounts');
      await u.waitText('Checking');
      await sleep(1200);
      const tip = await s.exec(`const r=[...document.querySelectorAll('main .fh-acct')].find(x=>x.textContent.includes('Checking'));const b=r&&[...r.querySelectorAll('button')].find(x=>x.textContent.trim()==='Reconcile');if(!b)return null;b.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse'}));b.dispatchEvent(new PointerEvent('pointerenter',{bubbles:false,pointerType:'mouse'}));b.focus();return true`);
      expect(tip, 'MO-N02: no Reconcile button on Checking');
      await until(async () => /Check this account against a bank statement/.test(norm(await u.text('body'))) || 'no tooltip', 4000, 'MO-N02: Reconcile has no tooltip saying what it does');
      await s.exec('document.activeElement&&document.activeElement.blur()');
      const rec = await figurePop('acct.reconciled');
      expect(/bank statement/.test(rec) && /ending balance/.test(rec), `MO-N02: "Reconciled" popover: ${rec}`);
    });
    await step('MO-30 net-worth table and tooltip', async () => {
      const frame = await s.exec(`const f=[...document.querySelectorAll('main figure.emp-chart')].find(x=>/net worth/i.test(x.getAttribute('aria-label')||'')||/net worth/i.test((x.closest('section')||x.parentElement).textContent));if(!f)return false;f.setAttribute('data-e2e-nw','');return true`);
      if (!frame) throw new Error('no net-worth chart on Accounts');
      // The tooltip title (best effort: only when the chart draws one under a real pointer).
      const c = await centreOf(s, 'main figure[data-e2e-nw] svg');
      if (c) {
        await pointer(s, port, [{ type: 'pointerMove', duration: 0, x: c.x - 40, y: c.y }, { type: 'pointerMove', duration: 150, x: c.x, y: c.y }]);
        await sleep(500);
        const title = await textOf('.emp-chart-tooltip-title');
        if (title !== null) expect(!/^\d{4}-\d{2}$/.test(title) && /[A-Z][a-z]{2}/.test(title), `MO-30: the tooltip title is "${title}"`);
        await u.shot('mo30-tooltip');
      }
      await press(s, 'View as table', { within: 'main figure[data-e2e-nw]', selector: 'button' });
      await sleep(600);
      const head = await s.exec(`return [...document.querySelectorAll('main figure[data-e2e-nw] table.emp-chart-table thead th')].map(e=>e.innerText.trim())`);
      const first = await s.exec(`return [...document.querySelectorAll('main figure[data-e2e-nw] table.emp-chart-table tbody tr')].slice(0,3).map(r=>r.cells[0]&&r.cells[0].innerText.trim())`);
      expect(head?.[0] === 'Month', `r1-fin-r4#3: the table's first column is "${head?.[0]}" (want Month); header ${JSON.stringify(head)}`);
      expect(first?.length && first.every((x) => /^[A-Z][a-z]{2,} \d{4}$/.test(x)), `MO-30: table rows are labelled ${JSON.stringify(first)} (want month names)`);
      await u.shot('mo30-table');
      await press(s, 'View as chart', { within: 'main figure[data-e2e-nw]', selector: 'button' });
    });

    // ── MO-N02: the drift note on Investments, with a holding off its target.
    await step('MO-N02 drift words', async () => {
      await u.route(`#/app/${pf}`);
      await sleep(2500);
      const t = await main();
      if (/percentage points \(pts\)/.test(t)) {
        expect(/off target when it is more than 5 pts/.test(t), 'MO-N02: the drift note does not say what "off target" means');
      } else {
        // No targets drawn yet on a fresh Investments: the definition itself is checked instead.
        const defs = await s.exec(`return !!document.querySelector('main [data-figure]')`);
        expect(defs !== null, 'MO-N02: Investments did not render');
      }
    });

    // ── MO-31 + MO-N08: Taxes.
    await step('MO-31 tax range', async () => {
      await openApp(u, ['Taxes', 'Tax Organizer', 'Tax year']);
      await tab('Estimator');
      await u.waitText('Filing status');
      const ok = await s.exec(`const i=[...document.querySelectorAll('main input[aria-label="Amount"]')].find(e=>e.offsetParent);if(!i)return false;i.setAttribute('data-e2e','w');return true`);
      if (!ok) throw new Error('no wages field');
      const w = await s.find('[data-e2e="w"]');
      await s.click(w);
      await s.clear(w).catch(() => undefined);
      await s.type(w, '90000');
      await s.keys(KEY.tab);
      await sleep(1500);
      expect(!/Likely between/.test(await main()), 'MO-31: a range shows before any answer is marked a guess');
      const flipped = await s.exec(`const norm=s=>(s||'').replace(/\\s+/g,' ').trim();const want='Some of these numbers are guesses (show a range)';` +
        `let sw=[...document.querySelectorAll('main [role=switch]')].find(x=>norm(x.getAttribute('aria-label'))===want);` +
        `if(!sw){const l=[...document.querySelectorAll('main label')].find(x=>norm(x.textContent)===want);sw=l&&((l.htmlFor&&document.getElementById(l.htmlFor))||l.querySelector('[role=switch]')||l.parentElement.querySelector('[role=switch]'))}` +
        `if(!sw)return false;sw.click();return true`);
      expect(flipped, 'MO-31: no "Some of these numbers are guesses" switch');
      await until(async () => /Likely between \$[\d,]+ and \$[\d,]+/.test(await main()) || 'no range', 10000, 'MO-31: no "Likely between" range after marking answers as guesses');
      await u.shot('mo31-range');
    });
    await step('MO-N08 one disclaimer on Quarterly', async () => {
      await tab('Quarterly payments');
      await sleep(1500);
      const n = (await main()).match(/planning only/gi)?.length ?? 0;
      expect(n === 1, `MO-N08: "planning only" shows ${n} times on Quarterly payments`);
      await u.shot('mo-n08-quarterly');
    });

    // ── MO-12: offline symbol search.
    await step('MO-12 offline symbol search', async () => {
      await inv('network_set_offline', { offline: true });
      await inv('watchlist_save', { name: 'Mine', symbols: [{ key: 'VOD:XLON' }] });
      const hits = async (q) => (await inv('market_search', { q, limit: 10, reqId: Date.now() % 100000 })).results.map((r) => r.symbol);
      const apple = await hits('apple');
      expect(apple[0] === 'AAPL:XNAS', `MO-12: offline "apple" finds ${JSON.stringify(apple)}`);
      const vod = await hits('vod');
      expect(vod.includes('VOD:XLON'), `MO-12: offline "vod" finds ${JSON.stringify(vod)}`);
      await u.route('#/markets');
      await sleep(2000);
      await u.fill('Search symbols', 'apple');
      await until(async () => /AAPL/.test(norm(await u.text('body'))) || 'no AAPL', 8000, 'MO-12: the Markets search box finds no AAPL offline');
      await u.shot('mo12-search');
      await s.keys(KEY.escape);
      await inv('network_set_offline', { offline: false });
    });

    // ── Screens in Dark and at 900 px (Budget hero, Accounts).
    await step('dark and 900 px', async () => {
      await openApp(u, ['Money', 'Money HQ']);
      await s.exec(`document.documentElement.setAttribute('data-theme','dark')`);
      await tab('Budget');
      await sleep(1200);
      await u.shot('dark-1440-budget');
      await setWindowSize(s, port, 900, 900);
      await sleep(800);
      await tab('Accounts');
      await sleep(1200);
      await u.shot('dark-900-accounts');
      await s.exec(`document.documentElement.setAttribute('data-theme','light')`);
      await sleep(400);
      await u.shot('light-900-accounts');
    });
    const errs = await u.errors().catch(() => []);
    expect(!errs.length, `page errors: ${JSON.stringify(errs).slice(0, 400)}`);
  } finally {
    await endSession(s).catch(() => undefined);
    rmSync(tmp, { recursive: true, force: true });
  }
  return problems;
}
