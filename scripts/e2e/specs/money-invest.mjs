// Investments, Taxes and Markets on the real desktop app, offline (holdings without quotes are valued at cost).
//
//   trades       Add trade: VTI 10 @ 200 into a new Brokerage, BND 20 @ 70 (its class comes up as Bonds by itself),
//                sell VTI 4 @ 250 (1,000 stays as cash); a Roth IRA buys and sells AAPL for a 60 gain
//   edit trade   Edit… a buy (BND 20 → 30: quantity and cost follow); an edit that would leave a later sale without
//                shares (VTI 10 → 3, 4 sold later) is refused in the dialog and changes nothing
//   overview     Contributed shows a figure offline; without prices the Holdings table shows "—" for price and
//                gain (never "$0.0000" or "$0 0%"), the tiles show value shares instead of 0.0% moves, no
//                tax-loss insight judges unpriced holdings; the holding page says there is no price instead of an
//                endless skeleton; lots show under the holding
//   rebalance    the cash already in Brokerage is invested by the plan (a buy, "Includes the cash already in
//                Brokerage"); US equity is bought up to its target even though Intl developed has nothing to buy;
//                cash the plan cannot place is stated; the note reads "use Add trade to buy your first …"; the
//                after-plan weights add up to 100% with Cash among them; the check ticks "Run your first rebalance
//                check"; signing the IPS ticks "Write your IPS"
//   taxes        Investments figures: the Brokerage gain only (the Roth IRA's 60 is tax-free); plain rules wording
//                (no "pack v1.1.0"); "Confirm filing status" ticks from its Confirm button (the default status
//                needs no change), "Review quarterly plan" when the plan is opened; a quarterly note writes money
//                as money ("$1,000"); the tune-up's country list offers countries
//   markets      offline: settles within 1.5 s on plain dashes and notes (no page of skeletons while the first quote
//                fetch waits out its 8 s deadline), then a plain message; SPY by default (no placeholder symbol)
//   dividends    payouts of 10.10, 20.20 and 0.70 add up to 31.00 exactly (per month and for the year) and the
//                "Paid in" tile shows $31; every dividend figure uses tabular numbers
//
// Port from E2E_PORT (default 5200).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, waitBoot } from '../lib/flows.mjs';
import { choose, onboard, openApp, press, setInput } from './money.mjs';

export const name = 'money-invest';
const here = dirname(fileURLToPath(import.meta.url));
const norm = (t) => String(t ?? '').replace(/[‘’]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5200);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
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
    const pf = (await instances()).find((i) => i.appId === 'portfolio')?.id;
    const ticked = async (app, item) => (await instances()).find((i) => i.appId === app)?.checklist.find((c) => c.id === item)?.done === true;
    const trade = async (kind, fields, verb) => {
      await press(s, 'Add trade', { within: 'main' });
      await u.waitText('Add a trade');
      await press(s, kind, { within: '[role=dialog]', selector: '[role=radio],button' });
      for (const [label, value] of fields) {
        if (label === 'Date') await setInput(s, 'Date', value, '[role=dialog]');
        else {
          await u.fill(label, value);
          await s.keys(KEY.tab);
        }
      }
      await sleep(400);
      await press(s, verb, { within: '[role=dialog]' });
      await u.waitGone('Add a trade', 15000);
      await sleep(1500);
    };

    await step('trades', async () => {
      await openApp(u, ['Investments']);
      await trade('Buy', [['Ticker', 'VTI'], ['Date', '2026-01-15'], ['Shares', '10'], ['Price per share', '200']], 'Add buy');
      // BND's class follows its ticker.
      await press(s, 'Add trade', { within: 'main' });
      await u.waitText('Add a trade');
      await u.fill('Ticker', 'BND');
      await s.keys(KEY.tab);
      await sleep(500);
      const cls = await s.exec(`const l=[...document.querySelectorAll('[role=dialog] label')].find(x=>x.textContent.trim()==='Asset class');const b=l&&(document.getElementById(l.getAttribute('for'))||l.parentElement.querySelector('button[aria-haspopup=listbox]'));return b?b.textContent.trim():null`);
      expect(cls === 'Bonds', `BND's asset class came up as ${cls}`);
      await setInput(s, 'Date', '2026-02-02', '[role=dialog]');
      await u.fill('Shares', '20');
      await s.keys(KEY.tab);
      await u.fill('Price per share', '70');
      await s.keys(KEY.tab);
      await press(s, 'Add buy', { within: '[role=dialog]' });
      await u.waitGone('Add a trade', 15000);
      await sleep(1500);
      await trade('Sell', [['Ticker', 'VTI'], ['Date', '2026-06-15'], ['Shares', '4'], ['Price per share', '250']], 'Add sale');
      // A Roth IRA sale, tax-free.
      const roth = (await inv('portfolio_account_create', { instanceId: pf, name: 'Roth IRA', type: 'roth_ira' })).id;
      await inv('portfolio_trade', { instanceId: pf, date: '2026-01-05', type: 'buy', symbol: 'AAPL', accountId: roth, qty: '3', price: '200' });
      await inv('portfolio_trade', { instanceId: pf, date: '2026-05-05', type: 'sell', symbol: 'AAPL', accountId: roth, qty: '3', price: '220' });
      const sum = await inv('portfolio_summary', { instanceId: pf });
      expect(Number(sum.cash?.amount) === 1660, `cash ${sum.cash?.amount}, expected 1,000 + 660`);
      expect(sum.allocation.some((a) => a.assetClass === 'Bonds' && a.current > 0), `allocation ${JSON.stringify(sum.allocation.map((a) => [a.assetClass, a.current]))}`);
    });

    await step('edit trade', async () => {
      await press(s, 'Holdings', { selector: '[role=tab]' });
      await sleep(2000);
      const edit = async (match) => {
        const ok = await s.exec(`const r=[...document.querySelectorAll('table[aria-label="Recent investment transactions"] tbody tr')].find(x=>arguments[0].every(m=>x.textContent.includes(m)));if(!r)return false;const b=r.querySelector('button');if(!b)return false;const rc=b.getBoundingClientRect();const o={bubbles:true,cancelable:true,button:0,buttons:1,clientX:rc.x+4,clientY:rc.y+4,pointerType:'mouse',pointerId:1,isPrimary:true};b.dispatchEvent(new PointerEvent('pointerdown',o));b.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0}));b.click();return true`, [match]);
        if (!ok) throw new Error(`no activity row with ${match.join(' ')}`);
        await sleep(700);
        await press(s, 'Edit…', { selector: '[role=menuitem]' });
        await u.waitText('Edit trade');
      };
      await edit(['Buy', 'BND']);
      await u.fill('Shares', '30');
      await s.keys(KEY.tab);
      await press(s, 'Save', { within: '[role=dialog]' });
      await u.waitGone('Edit trade', 15000);
      await sleep(1500);
      let book = await inv('portfolio_book', { instanceId: pf });
      const bnd = book.lots.filter((l) => /BND/.test(l.symbol)).reduce((a, l) => a + Number(l.qty), 0);
      expect(bnd === 30, `BND shares after the edit: ${bnd}`);
      await edit(['Buy', 'VTI']);
      await u.fill('Shares', '3');
      await s.keys(KEY.tab);
      await press(s, 'Save', { within: '[role=dialog]' });
      await sleep(2000);
      const d = norm(await u.text('[role=dialog]').catch(() => ''));
      expect(/held|shares|sale/i.test(d) && d.includes('Edit trade'), `an edit that breaks a later sale was not refused in the dialog: ${d.slice(0, 200)}`);
      await press(s, 'Cancel', { within: '[role=dialog]' });
      book = await inv('portfolio_book', { instanceId: pf });
      const vti = book.lots.filter((l) => /VTI/.test(l.symbol)).reduce((a, l) => a + Number(l.qty), 0);
      expect(vti === 6, `VTI shares after a refused edit: ${vti}`);
    });

    await step('overview and lots', async () => {
      await press(s, 'Overview', { selector: '[role=tab]' });
      await sleep(2500);
      const t = await main();
      expect(/Contributed \$[\d,]+/.test(t), `Contributed: ${(t.match(/Contributed [^ ]+/) || [''])[0]}`);
      const sum = await inv('portfolio_summary', { instanceId: pf });
      if (sum.holdings.every((h) => h.price === null || h.price === undefined)) {
        // Offline: no price is not a price of zero (MO-23).
        const rows = await s.exec(`return [...document.querySelectorAll('main tr[data-clickable]')].map(r=>[...r.querySelectorAll('td')].map(td=>td.textContent.replace(/\\s+/g,' ').trim()))`);
        const vti = rows.find((r) => /^VTI/.test(r[0]));
        expect(vti && vti[1] === '—' && vti[4] === '—', `Overview holdings row without a price: ${JSON.stringify(vti)}`);
        expect(!/\$0\.0000|\$0 0%/.test(t), `zero prices on the Overview: ${(t.match(/.{0,40}\$0\.0000.{0,40}|.{0,40}\$0 0%.{0,20}/) || [''])[0]}`);
        expect(/No prices yet, valued at cost · click a holding/.test(t) && !/Live prices/.test(t), 'the Holdings table claims live prices offline');
        expect(/Holdings by value/.test(t) && !/Today['’]s heat map/.test(t), 'the heat map shows moves without prices');
        expect(!/Tax-loss harvesting check/.test(t), 'a tax-loss insight judges holdings that have no price');
        // The holding page: a plain "no price" line, not a skeleton that never resolves.
        await s.exec(`const r=[...document.querySelectorAll('main tr[data-clickable]')].find(x=>x.textContent.trim().startsWith('VTI'));r&&r.click()`);
        await sleep(6000);
        const hp = await main();
        const skel = await s.exec(`return document.querySelectorAll('main header .emp-skeleton').length`);
        expect(/No price/.test(hp) && skel === 0, `holding page offline: skeletons ${skel}, ${hp.slice(0, 200)}`);
        await u.shot('holding-offline');
        await s.exec('history.back()');
        await sleep(1500);
      }
      await press(s, 'Holdings', { selector: '[role=tab]' });
      await sleep(1500);
      await s.exec(`const r=[...document.querySelectorAll('main tr[data-clickable]')].find(x=>x.textContent.includes('VTI'));r&&r.click()`);
      await sleep(1200);
      expect(/Short-term/.test(await main()), 'the VTI lot is not shown under the holding');
    });

    await step('rebalance', async () => {
      expect(!(await ticked('portfolio', 'rebalance')), '"Run your first rebalance check" was ticked before a check');
      await press(s, 'Rebalance', { selector: '[role=tab]' });
      await sleep(3000);
      const t = await main();
      expect(/Includes the cash already in Brokerage/.test(t), `no note about the account's cash: ${t.slice(0, 400)}`);
      expect(/Buy/.test(t), 'the plan does not invest the cash');
      const plan = await inv('portfolio_rebalance_plan', { instanceId: pf, newCash: '0', allowTaxableSells: false, minTrade: '0', fractional: true });
      const total = plan.after.reduce((a, x) => a + x.pct, 0);
      expect(Math.abs(total - 100) < 0.1, `after-plan weights add up to ${total}`);
      expect(plan.trades.some((x) => x.side === 'buy'), `trades ${JSON.stringify(plan.trades)}`);
      // Intl developed has nothing held: its share tops up US equity to its target instead of idling, and what is
      // still left is said out loud.
      const sum = await inv('portfolio_summary', { instanceId: pf });
      const us = sum.allocation.find((a) => a.assetClass === 'US equity');
      const usAfter = plan.after.find((a) => a.assetClass === 'US equity')?.pct ?? 0;
      if (us && Number(plan.cashLeft) >= 1) expect(usAfter >= us.target - 2.5, `US equity after the plan ${usAfter.toFixed(1)}% against ${us.target}% while ${plan.cashLeft} stays as cash`);
      expect(!/ a Intl /.test(t), `note grammar: ${(t.match(/Nothing held in[^.]*/) || [''])[0]}`);
      if (plan.notes.some((n) => /Intl developed/.test(n))) expect(/Nothing held in Intl developed yet: use Add trade to buy your first Intl developed holding/.test(t), `note wording: ${(t.match(/Nothing held in[^.]*/) || [''])[0]}`);
      if (Number(plan.cashLeft) >= 1) expect(/\$[\d,]+ stays as cash/.test(t), 'the plan does not say how much cash stays uninvested');
      await sleep(1000);
      expect(await ticked('portfolio', 'rebalance'), 'opening the rebalance planner did not tick its checklist step');
      await u.shot('rebalance');
      await press(s, 'Investment policy', { selector: '[role=tab]' });
      await sleep(1500);
      await u.fill('Signed', 'Alex');
      await sleep(600);
      await press(s, 'Sign and date', { within: 'main' });
      await sleep(1500);
      expect(await ticked('portfolio', 'ips'), 'signing the IPS did not tick "Write your IPS"');
    });

    await step('taxes', async () => {
      await openApp(u, ['Taxes']);
      await sleep(1500);
      const head = await main();
      expect(!/pack v\d|v\d+\.\d+\.\d+/.test(head), `version jargon on Taxes: ${(head.match(/[^.]*v\d+\.\d+\.\d+[^.]*/) || [''])[0]}`);
      expect(/US Federal rules/.test(head), 'Taxes does not say whose rules it uses');
      await press(s, 'Estimator', { selector: '[role=tab]' });
      await u.waitText('Filing status');
      await sleep(1500);
      const pulled = norm(await u.text('main .tx-pulled').catch(() => ''));
      expect(/Short-term|Long-term/.test(pulled) && !/\$60\b/.test(pulled), `Investments figures pulled into Taxes: ${pulled}`);
      expect(!(await ticked('tax-organizer', 'status')), '"Confirm filing status" was ticked before a status was picked');
      // The status shown may already be right: confirming it needs no change.
      await press(s, 'Confirm', { within: 'main' });
      await sleep(1500);
      expect(await ticked('tax-organizer', 'status'), 'confirming the filing status did not tick "Confirm filing status"');
      expect(/Filing status confirmed/.test(await main()), 'the Estimator does not show the status as confirmed');
      await press(s, 'Quarterly payments', { selector: '[role=tab]' });
      await sleep(2500);
      expect(await ticked('tax-organizer', 'quarterly'), 'opening the quarterly plan did not tick "Review quarterly plan"');
      const q = await main();
      expect(!/balance under \d/.test(q), `the quarterly note writes a bare number: ${(q.match(/With an estimated balance under [^,]*/) || [''])[0]}`);
      // The tune-up's first question lists countries (MO-10); tune-ups open from the app gallery.
      await u.route('#/lifeapps');
      await sleep(2000);
      await s.exec(`const b=document.querySelector('button[aria-label="Tune up Taxes"]');b&&b.click()`);
      await u.waitText('Where and for which year?', 10000);
      const opened = await s.exec(`const b=[...document.querySelectorAll('[role=dialog] button[aria-haspopup=listbox]')].find(x=>x.offsetParent);if(!b)return false;b.click();return true`);
      await sleep(800);
      const options = opened ? await s.exec(`return [...document.querySelectorAll('[role=option]')].map(o=>o.textContent.trim())`) : [];
      expect(options.length >= 5 && options.some((o) => /United States/.test(o)), `tune-up country list: ${options.slice(0, 6).join(', ')}`);
      await s.keys(KEY.escape);
      await sleep(400);
      await s.keys(KEY.escape);
    });

    await step('markets offline', async () => {
      // A first visit with no provider answering (this machine has no market network) settles at once on plain dashes
      // and notes: no page of skeletons for the backend's 8 s first-fetch deadline (3d M3).
      await s.exec(`window.__mkReady=null;const on=(e)=>{window.removeEventListener('emp:route-ready',on);window.__mkReady={ms:e.detail&&e.detail.ms,timedOut:!!(e.detail&&e.detail.timedOut)}};window.addEventListener('emp:route-ready',on)`);
      await openApp(u, ['Markets']);
      await sleep(1500);
      const early = await s.exec(`return {ready:window.__mkReady,busy:document.querySelectorAll('main .emp-skeleton, main .emp-route-skeleton, main [aria-busy="true"], main [data-route-busy]').length,text:(document.querySelector('main')||document.body).innerText}`);
      expect(early.ready && !early.ready.timedOut && early.ready.ms < 1500, `Markets did not settle within 1.5 s offline: ${JSON.stringify(early.ready)}`);
      expect(early.busy === 0, `Markets still shows ${early.busy} loading placeholders 1.5 s into a visit with no prices`);
      expect(/No price yet|No prices yet|No price available|Prices aren.t available/.test(early.text), `Markets says nothing about prices while it waits: ${early.text.slice(0, 200)}`);
      await sleep(7500);
      const t = await main();
      expect(/SPY/.test(t) && !/EMPX/.test(t), 'Markets opens on a placeholder symbol');
      expect(/couldn.t be loaded|offline|connection/i.test(t), `offline Markets explains nothing: ${t.slice(0, 200)}`);
      // Try again, twice: after a few failures Rust pauses the providers and answers at once (PROVIDER with a retry
      // hint). The price header, the chart and the banner still say the same thing within moments, and the chart never
      // blames the symbol (3d M3 review: it said "didn't send a history for this symbol" beside "No price yet" for 8 s).
      for (const round of [1, 2]) {
        const clicked = await s.exec(`const b=[...document.querySelectorAll('main button')].find(x=>/Try again/.test(x.textContent));if(!b)return false;b.click();return true`);
        expect(clicked, `round ${round}: no Try again button on offline Markets`);
        await sleep(2500);
        const st = await s.exec(`const m=document.querySelector('main');const d=m.querySelector('.mk-detail')||m;
          return {price:(d.innerText.match(/No price (yet|available)/)||[''])[0],note:[...d.querySelectorAll('.mk-chart-empty span')].map(e=>e.innerText.trim()).join(' · '),banner:/Prices aren.t available right now/.test(m.innerText)}`);
        expect(!/send a history/.test(st.note), `round ${round}: the chart blames the symbol while the network is down: ${st.note}`);
        expect(st.banner && st.price === 'No price available' && /couldn.t be loaded/.test(st.note), `round ${round}: header, chart and banner disagree after Try again: ${JSON.stringify(st)}`);
      }
      // Offline, search still finds what you own.
      await u.fill('Search symbols', 'BN');
      await sleep(2500);
      const found = await s.exec(`return [...document.querySelectorAll('.mk-search-item')].map(e=>e.textContent.trim())`);
      expect(found.some((x) => /^BND/.test(x)), `offline search for "BN": ${found.join(' | ') || norm(await u.text('.mk-search-list').catch(() => ''))}`);
      await s.keys(KEY.escape);
      await u.shot('markets');
    });

    await step('dividends', async () => {
      // Three payouts today that add up to whole dollars only when cents are added exactly: the month and the year
      // read $31.00 to the cent from Rust, the "Paid in" tile shows $31, and every figure is set in tabular numbers.
      const book = await inv('portfolio_book', { instanceId: pf });
      const acct = book.accounts.find((a) => a.name === 'Brokerage')?.id;
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      for (const amount of ['10.10', '20.20', '0.70']) await inv('portfolio_trade', { instanceId: pf, date: today, type: 'dividend', symbol: 'BND', accountId: acct, amount });
      const months = await inv('portfolio_dividends', { instanceId: pf, year: now.getFullYear() });
      const cents = months.reduce((a, m) => a + Math.round(Number(m.paid) * 100), 0);
      const month = months.find((m) => m.month.startsWith(today.slice(0, 7)));
      expect(cents === 3100 && month && Math.round(Number(month.paid) * 100) === 3100, `dividends paid this year: ${cents} cents, this month ${month?.paid}`);
      await openApp(u, ['Investments']);
      await sleep(1500);
      await press(s, 'Dividends', { selector: '[role=tab]' });
      await u.waitText(`Paid in ${now.getFullYear()}`, 10000);
      await sleep(1500);
      const tiles = await s.exec(`return [...document.querySelectorAll('main .fh-stat')].map(x=>({label:x.querySelector('.fh-stat-label')?.textContent.trim(),value:x.querySelector('.fh-stat-value')?.textContent.trim(),nums:getComputedStyle(x.querySelector('.fh-stat-value')).fontVariantNumeric}))`);
      const paid = tiles.find((x) => x.label === `Paid in ${now.getFullYear()}`);
      expect(paid && paid.value === '$31', `"Paid in" tile: ${JSON.stringify(paid)}`);
      const plain = tiles.filter((x) => !/tabular-nums/.test(x.nums));
      expect(tiles.length >= 4 && plain.length === 0, `dividend figures without tabular numbers: ${JSON.stringify(plain)}`);
      await u.shot('dividends');
    });

    const errs = await u.errors();
    problems.push(...errs.filter((e) => !/market_|PROVIDER/.test(e)).map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
  }
  return problems;
}
