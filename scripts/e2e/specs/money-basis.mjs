// Investments honour the cost-basis method chosen in setup and per account (r3-fin-basis), on the real desktop app,
// offline (holdings without quotes are valued at cost).
//
//   setup     Investments set up through its wizard in Guided mode with "Average cost"; the Investment accounts
//             database has a "Basis method" column and the setup's Brokerage account
//   average   Add trade: VTI 10 @ 100, 10 @ 200, then a sale of 5 @ 300 (dates in this year, so "Realised in <year>"
//             lists the sale): Performance shows +$750 "by average cost"; Holdings show VTI's cost basis $2,250; the
//             holding's lots read "average cost" with $150 a share; Taxes' Investments figures carry $750
//   fifo      the Brokerage account's own "Basis method" set to FIFO: +$1,000 "by first in, first out", cost basis
//             $2,500, lots at $100 and $200; Taxes follows with $1,000
//   Holdings say "lots matched by <method>" and the holding page's lots "<n> open lots · <method>".
//   lots db   the Lots database follows the method (r3-fin-basis review): $750 / $1,500 after the trades, $500 /
//             $2,000 once the account says FIFO (no trade needed), back to average when its Basis method is cleared,
//             and FIFO again after a tune-up that changes the setup's method; its page shows the new costs.
//   tuneup    the tune-up (through its wizard: Cost-basis method FIFO) reviews "Update Lots" and ends with "Updated
//             Lots", never "No changes yet" / "Nothing needed changing" (review#2); unchanged answers list no Lots.
//   terms     r5-fin-lotsterm: the Lots database's Term is "Long" for a lot held a year and a day and "Short" for one
//             held exactly a year (the rule the realised gains use); encrypted, after a lock and an unlock (app
//             upkeep's first pass of a session refreshes the Terms) the same rows read the same.
//
// Two passes (r5-fin-basisenc): a plain workspace, then an encrypted one (first run with a password; everything above
// runs on it too). E2E_BASIS_PASSES=plain or =encrypted runs one of them.
//
// Port from E2E_PORT (default 5200).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, holdDevReloads, onboardEncrypted, waitBoot, waitHome } from '../lib/flows.mjs';
import { onboard, press, setInput } from './money.mjs';

export const name = 'money-basis';
const here = dirname(fileURLToPath(import.meta.url));
const norm = (t) => String(t ?? '').replace(/[‘’]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';

export default async function run({ shots }) {
  const which = (process.env.E2E_BASIS_PASSES || 'plain,encrypted').split(',').map((x) => x.trim());
  const problems = [];
  for (const kind of ['plain', 'encrypted']) {
    if (!which.includes(kind)) continue;
    const found = await pass({ shots, encrypted: kind === 'encrypted' });
    problems.push(...found.map((x) => `${kind}: ${x}`));
  }
  return problems;
}

async function pass({ shots, encrypted }) {
  const port = Number(process.env.E2E_PORT || 5200);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: encrypted ? `${name}-enc` : name });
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
  const waitFor = async (fn, ms, what) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < ms) {
      last = await fn();
      if (last) return last;
      await sleep(300);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  // A wizard button by its own words (without a keyboard hint such as "Continue ↵").
  const wizButton = (label, prefix = false) =>
    s.exec(
      `const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,.emp-kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.replace(/\\s+/g,' ').trim()};` +
        `const b=[...document.querySelectorAll('.la-wiz button,.la-wiz [role=radio]')].find(e=>!e.disabled&&(arguments[1]?own(e).startsWith(arguments[0]):own(e)===arguments[0]));if(!b)return false;b.click();return true`,
      [label, prefix],
    );
  const today = new Date();
  const day = (n) => iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n));
  const year = today.getFullYear();

  try {
    await waitBoot(s, u);
    if (encrypted) await onboardEncrypted(s, u, { apps: [], tasks: false, password: PASSWORD });
    else await onboard(s, u, []);
    await sleep(1500);
    const ws = (await inv('workspace_list', {}))[0].id;
    let pf = null;
    let acct = null;

    await step('setup', async () => {
      await u.route('#/lifeapps/portfolio');
      await u.waitText('Set up Investments', 20000);
      await sleep(600);
      expect(await wizButton('Guided', true), 'the set-up offers no Guided mode');
      await sleep(600);
      let chose = false;
      let created = false;
      // By time, not by tries: an encrypted workspace on a loaded machine answers each step more slowly.
      for (const t0 = Date.now(); Date.now() - t0 < 90000 && !created; ) {
        const t = norm(await u.text('.la-wiz').catch(() => ''));
        if (!chose && t.includes('Cost-basis method')) {
          chose = (await wizButton('Average cost', true)) || (await s.exec(`const c=[...document.querySelectorAll('.la-wiz [role=radio], .la-wiz button, .la-wiz label')].find(e=>/^Average cost/.test(e.textContent.trim()));if(!c)return false;c.click();return true`));
          await sleep(400);
          await u.shot('basis-step');
        }
        if (await wizButton('Create Investments')) created = true;
        else await wizButton('Continue');
        await sleep(450);
      }
      expect(chose, 'Guided set-up never asked "Cost-basis method" (or "Average cost" could not be chosen)');
      expect(created, 'Investments set-up never offered "Create Investments"');
      pf = await waitFor(async () => (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'portfolio')?.id, 60000, 'the Investments app');
      await waitFor(async () => (await wizButton('Open Investments')) || (await u.has('Investments is ready')), 60000, 'the set-up to finish').catch(() => undefined);
      await sleep(2500);
      const book = await inv('portfolio_book', { instanceId: pf });
      expect(book.basisDefault === 'average', `the setup's method reads ${book.basisDefault}, not average`);
      acct = book.accounts.find((a) => a.name === 'Brokerage')?.id ?? book.accounts[0]?.id;
      expect(!!acct, `the setup's Brokerage account is missing: ${JSON.stringify(book.accounts)}`);
      const schema = await inv('db_get_schema', { id: book.dbs.accounts });
      const prop = schema.properties.find((p) => p.role === 'iacct.basis');
      expect(prop?.name === 'Basis method', `Investment accounts has no "Basis method" column: ${schema.properties.map((p) => p.name).join(', ')}`);
    });

    // The Lots database's rows as "<account> <acquired> <cost basis>", sorted (it is rewritten by app upkeep).
    let lotsId = null;
    const lotsDb = async () => {
      if (!lotsId) {
        const wo = await inv('workspace_open', { id: ws });
        lotsId = wo.pages.find((p) => p.title === 'Lots' && p.kind === 'database' && p.appInstanceId === pf)?.id ?? null;
        if (!lotsId) throw new Error('no Lots database');
      }
      const schema = await inv('db_get_schema', { id: lotsId });
      const col = (n) => schema.properties.find((p) => p.name === n)?.id;
      const [basisCol, acctCol, acqCol] = [col('Cost basis'), col('Account'), col('Acquired')];
      const book = await inv('portfolio_book', { instanceId: pf });
      const nameOf = Object.fromEntries(book.accounts.map((a) => [a.id, a.name]));
      const res = await inv('db_query', { databaseId: lotsId, window: { offset: 0, limit: 200 }, reqId: 1 });
      return res.rows
        .map((r) => {
          const b = r.values[basisCol];
          const amount = b?.t === 'computed' ? Number(b.v.value) : NaN;
          return `${nameOf[r.values[acctCol]?.v?.[0]] ?? '?'} ${r.values[acqCol]?.v?.start ?? '?'} ${amount}`;
        })
        .sort();
    };
    const lotsAre = async (label, want) => {
      const exp = [...want].sort();
      const got = await waitFor(async () => {
        const rows = await lotsDb();
        return JSON.stringify(rows) === JSON.stringify(exp) ? rows : null;
      }, 15000, `${label}: the Lots database`).catch(async () => lotsDb().catch((e) => [e.message]));
      expect(JSON.stringify(got) === JSON.stringify(exp), `${label}: the Lots database reads ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
    };
    // The Lots database page shows each lot's cost.
    const lotsPage = async (label, costs) => {
      await u.route(`#/page/${lotsId}`);
      await u.waitText('Cost basis', 15000).catch(() => undefined);
      // The Cost basis column sits right of the window's edge: scroll the table to it.
      const scrolled = async () => {
        await s.exec(`for(const e of document.querySelectorAll('main *')){if(e.scrollWidth>e.clientWidth+40&&getComputedStyle(e).overflowX!=='visible'){e.scrollLeft=e.scrollWidth}}`);
        await sleep(400);
        return main();
      };
      const t = await waitFor(async () => {
        const x = await scrolled();
        return costs.every((c) => x.includes(c)) ? x : null;
      }, 15000, `${label}: the Lots page`).catch(async () => scrolled());
      for (const c of costs) expect(t.includes(c), `${label}: the Lots page does not show ${c}`);
      await u.shot(`${label}-lots-db`);
    };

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

    // What each screen shows for the Brokerage's VTI under one method.
    const checkScreens = async (label, { gain, cost, method, perShare, taxes }) => {
      await u.route(`#/page/${(await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'portfolio').rootPageId}`);
      await sleep(2500);
      await press(s, 'Performance', { selector: '[role=tab]' });
      const perf = await waitFor(async () => {
        const t = await main();
        return t.includes(`Realised in ${year}`) && t.includes(gain) ? t : null;
      }, 15000, `${label}: "Realised in ${year}" with ${gain}`).catch(async () => main());
      const realised = (perf.match(new RegExp(`Realised in ${year}.{0,400}`)) || [''])[0];
      expect(realised.includes(gain), `${label}: Performance's realised gains do not show ${gain}: ${realised.slice(0, 240)}`);
      expect(realised.includes(`by ${method}`), `${label}: the realised section does not say "by ${method}": ${realised.slice(0, 160)}`);
      await u.shot(`${label}-performance`);
      await press(s, 'Holdings', { selector: '[role=tab]' });
      await sleep(1500);
      const row = await waitFor(async () => s.exec(`const r=[...document.querySelectorAll('main tr[data-clickable]')].find(x=>x.textContent.trim().startsWith('VTI'));return r?r.innerText.replace(/\\s+/g,' '):null`), 10000, `${label}: the VTI holding row`).catch(() => '');
      expect(row.includes(cost), `${label}: the VTI holding row does not show the cost basis ${cost}: ${row}`);
      const holdings = await main();
      expect(holdings.includes(`lots matched by ${method}`), `${label}: Holdings do not say "lots matched by ${method}": ${(holdings.match(/Cost basis .{0,160}/) || [''])[0]}`);
      // The VTI row opens its lots in place.
      await s.exec(`const r=[...document.querySelectorAll('main tr[data-clickable]')].find(x=>x.textContent.trim().startsWith('VTI'));r&&r.click()`);
      await sleep(1200);
      const open = await main();
      for (const p of perShare) expect(open.includes(`${p}.00`), `${label}: the VTI lots in Holdings do not show ${p}.00 a share`);
      await u.shot(`${label}-holdings`);
      // The holding page (from the Overview's holdings) names the method over its lots.
      await press(s, 'Overview', { selector: '[role=tab]' });
      await sleep(2000);
      await s.exec(`const r=[...document.querySelectorAll('main tr[data-clickable]')].find(x=>x.textContent.trim().startsWith('VTI'));r&&r.click()`);
      const hp = await waitFor(async () => {
        const t = await main();
        return /[1-9]\d* open lots? ·/.test(t) ? t : null;
      }, 15000, `${label}: the holding's lots`).catch(async () => main());
      expect(new RegExp(`open lots? · ${method}`).test(hp), `${label}: the holding page's lots do not say "${method}": ${(hp.match(/\d+ open lots?.{0,60}/) || [''])[0]}`);
      for (const p of perShare) expect(hp.includes(`${p}.00`), `${label}: the holding page's lots do not show ${p}.00 a share`);
      await u.shot(`${label}-lots`);
      if (taxes) {
        const tax = (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'tax-organizer')?.id;
        const rec = tax ? await inv('tax_records', { instanceId: tax, year }) : null;
        const st = rec?.pulled.find((p) => p.kind === 'stcg');
        expect(st && Number(st.amount) === taxes, `${label}: Taxes' short-term gains from Investments read ${st?.amount}, expected ${taxes}`);
      }
    };

    await step('average', async () => {
      if (!pf) throw new Error('no Investments app');
      await u.route(`#/page/${(await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'portfolio').rootPageId}`);
      await u.waitText('Add trade', 20000);
      await trade('Buy', [['Ticker', 'VTI'], ['Date', day(2)], ['Shares', '10'], ['Price per share', '100']], 'Add buy');
      await trade('Buy', [['Ticker', 'VTI'], ['Date', day(1)], ['Shares', '10'], ['Price per share', '200']], 'Add buy');
      await trade('Sell', [['Ticker', 'VTI'], ['Date', day(0)], ['Shares', '5'], ['Price per share', '300']], 'Add sale');
      const r = await inv('portfolio_realized', { instanceId: pf, year });
      expect(Number(r.totals.short) === 750, `realised short-term gain ${r.totals.short}, expected 750 under average cost`);
      // Taxes reads Investments' realised gains (taxable accounts).
      const job = await inv('lifeapp_install', { appId: 'tax-organizer', answers: {}, mode: 'quick', disabledKeys: [], workspaceId: ws, sampleData: false, onEvent: '__CHANNEL__:4301' });
      expect(!!job?.jobId, 'Taxes did not start installing');
      await waitFor(async () => (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'tax-organizer'), 60000, 'the Taxes app');
      await checkScreens('average', { gain: '+$750', cost: '$2,250', method: 'average cost', perShare: ['$150'], taxes: 750 });
      await lotsAre('average', [`Brokerage ${day(2)} 750`, `Brokerage ${day(1)} 1500`]);
    });

    await step('fifo', async () => {
      if (!pf || !acct) throw new Error('no Investments account');
      const book = await inv('portfolio_book', { instanceId: pf });
      const schema = await inv('db_get_schema', { id: book.dbs.accounts });
      const prop = schema.properties.find((p) => p.role === 'iacct.basis');
      const fifo = (prop?.config?.options ?? []).find((o) => o.name === 'FIFO');
      expect(!!fifo, 'the Basis method column has no FIFO choice');
      await inv('db_rows_update', { updates: [{ id: acct, values: { [prop.id]: { t: 'select', v: fifo.id } } }] });
      await sleep(1500);
      const after = await inv('portfolio_book', { instanceId: pf });
      expect(after.basisMethods?.[acct] === 'fifo', `the account's method reads ${after.basisMethods?.[acct]} after choosing FIFO`);
      await checkScreens('fifo', { gain: '+$1,000', cost: '$2,500', method: 'first in, first out', perShare: ['$100', '$200'], taxes: 1000 });
      // The Lots database follows the account's method without a new trade.
      await lotsAre('fifo', [`Brokerage ${day(2)} 500`, `Brokerage ${day(1)} 2000`]);
      await lotsPage('fifo', ['$500', '$2,000']);
    });

    await step('tuneup', async () => {
      if (!pf || !acct) throw new Error('no Investments account');
      // Clearing the account's own method hands it back to the setup's (average cost)...
      const book = await inv('portfolio_book', { instanceId: pf });
      const schema = await inv('db_get_schema', { id: book.dbs.accounts });
      const prop = schema.properties.find((p) => p.role === 'iacct.basis');
      await inv('db_rows_update', { updates: [{ id: acct, values: { [prop.id]: null } }] });
      await lotsAre('cleared', [`Brokerage ${day(2)} 750`, `Brokerage ${day(1)} 1500`]);
      // ...and a tune-up to FIFO moves the setup's method, which the Lots database follows too. Its review names the
      // Lots (review#2: it read "No changes yet" and "Nothing needed changing" for a change of the method only).
      const stored = (await inv('kv_get', { ns: 'ui.lifeapps', key: `answers:${pf}` })) ?? {};
      expect(stored.basis === 'average', `the stored set-up answers say basis ${stored.basis}`);
      const lotsLines = (d) => (d?.update ?? []).filter((x) => x.key === 'lots');
      const same = await inv('lifeapp_tuneup_preview', { instanceId: pf, answers: stored });
      expect(!lotsLines(same).length, `the review of unchanged answers lists the Lots: ${JSON.stringify(same.update)}`);
      const prev = await inv('lifeapp_tuneup_preview', { instanceId: pf, answers: { ...stored, basis: 'fifo' } });
      expect(lotsLines(prev).length === 1 && !(prev.keep ?? []).includes('lots'), `the review of a new method does not list the Lots as updated: ${JSON.stringify(prev.update)}`);
      // Through the wizard, as a person does it: Tune up Investments, Cost-basis method FIFO, Apply.
      await u.route('#/lifeapps');
      await sleep(2000);
      await press(s, 'Tune up Investments', { within: 'main' });
      await u.waitText('Tune up Investments', 15000);
      await sleep(800);
      let picked = false;
      for (let i = 0; i < 20 && !picked; i++) {
        const t = norm(await u.text('.la-wiz').catch(() => ''));
        if (t.includes('Cost-basis method')) {
          picked = await wizButton('FIFO', true);
          break;
        }
        await wizButton('Continue');
        await sleep(500);
      }
      expect(picked, 'the tune-up never offered "Cost-basis method" with FIFO');
      const diffLines = () => s.exec(`return [...document.querySelectorAll('.la-diff [data-diff-line]')].map(l=>l.getAttribute('data-diff-line')+':'+(l.lastElementChild?.textContent??'').trim())`);
      const lines = await waitFor(async () => {
        const l = await diffLines();
        return l.includes('update:Lots') ? l : null;
      }, 10000, 'the tune-up review to name the Lots').catch(async () => diffLines());
      expect(lines.includes('update:Lots'), `the tune-up review lists ${JSON.stringify(lines)}, not "Update Lots"`);
      const side = norm(await u.text('.la-diff').catch(() => ''));
      expect(!side.includes('No changes yet'), `the tune-up review still reads "No changes yet": ${side}`);
      await u.shot('tuneup-review');
      let applied = false;
      for (let i = 0; i < 20 && !applied; i++) {
        if (await wizButton('Apply tune-up')) applied = true;
        else {
          await wizButton('Continue');
          await sleep(500);
        }
      }
      expect(applied, 'the tune-up never offered "Apply tune-up"');
      await waitFor(async () => (await u.has('is tuned up')) || null, 60000, 'the tune-up to finish');
      await sleep(600);
      const done = norm(await u.text('.la-wiz').catch(() => ''));
      expect(done.includes('Updated Lots'), `the tune-up's done screen does not say "Updated Lots": ${done.slice(0, 300)}`);
      expect(!done.includes('Nothing needed changing'), `the tune-up's done screen says "Nothing needed changing": ${done.slice(0, 300)}`);
      await u.shot('tuneup-done');
      await s.keys(KEY.escape);
      await sleep(600);
      await waitFor(async () => (await inv('portfolio_book', { instanceId: pf })).basisDefault === 'fifo', 30000, 'the tune-up to apply');
      await lotsAre('tuneup', [`Brokerage ${day(2)} 500`, `Brokerage ${day(1)} 2000`]);
      await lotsPage('tuneup', ['$500', '$2,000']);
      const r = await inv('portfolio_realized', { instanceId: pf, year });
      expect(Number(r.totals.short) === 1000, `after the tune-up the realised gain reads ${r.totals.short}, expected 1000`);
    });

    await step('terms', async () => {
      if (!pf || !acct) throw new Error('no Investments account');
      // r5-fin-lotsterm: a lot held a year and a day is long-term, one held exactly a year is not yet.
      await inv('portfolio_trade', { instanceId: pf, date: day(366), type: 'buy', symbol: 'BND', name: 'Total bond market', qty: '2', price: '70', accountId: acct });
      await inv('portfolio_trade', { instanceId: pf, date: day(365), type: 'buy', symbol: 'BND', qty: '3', price: '72', accountId: acct });
      // "<acquired> <term>" of the BND rows, sorted, and their row ids in that order.
      const terms = async () => {
        if (!lotsId) await lotsDb();
        const schema = await inv('db_get_schema', { id: lotsId });
        const col = (n) => schema.properties.find((p) => p.name === n)?.id;
        const [acqCol, termCol, titleCol] = [col('Acquired'), col('Term'), schema.database.primaryPropId];
        const res = await inv('db_query', { databaseId: lotsId, window: { offset: 0, limit: 200 }, reqId: 2 });
        const text = (v) => (v?.t === 'computed' ? String(v.v.display ?? v.v.value ?? '') : v?.t === 'text' ? v.v.map((x) => x.text).join('') : '');
        const rows = res.rows
          .filter((r) => text(r.values[titleCol]).startsWith('BND'))
          .map((r) => ({ id: r.id, line: `${r.values[acqCol]?.v?.start ?? '?'} ${text(r.values[termCol])}` }))
          .sort((a, b) => (a.line < b.line ? -1 : 1));
        return { lines: rows.map((r) => r.line), ids: rows.map((r) => r.id) };
      };
      const want = [`${day(366)} Long`, `${day(365)} Short`].sort();
      const got = await waitFor(async () => {
        const t = await terms();
        return JSON.stringify(t.lines) === JSON.stringify(want) ? t : null;
      }, 15000, 'the BND lots').catch(async () => terms());
      expect(JSON.stringify(got.lines) === JSON.stringify(want), `the Lots database's terms read ${JSON.stringify(got.lines)}, expected ${JSON.stringify(want)}`);
      if (!encrypted) return;
      // Locked and opened again: app upkeep's first pass of the session refreshes the Terms, in place and only when
      // one is out of date, so the same rows read the same.
      // From Home, so the unlock lands there (it reopens where you were).
      await u.route('#/');
      await waitHome(s, 30000);
      const before = await s.exec('return performance.timeOrigin');
      await s.chord([KEY.ctrl, KEY.shift], 'l');
      await waitFor(async () => ((await s.exec('return document.readyState==="complete" ? performance.timeOrigin : null').catch(() => null)) !== before ? true : null), 10000, 'the lock to reload the page');
      await u.hookErrors();
      await holdDevReloads(s);
      await u.waitText('Enter your password to unlock', 15000);
      await u.fill('Password', PASSWORD);
      await s.keys(KEY.enter);
      await waitHome(s, 60000);
      await sleep(3000);
      const after = await terms();
      expect(JSON.stringify(after) === JSON.stringify(got), `after a lock and an unlock the BND lots read ${JSON.stringify(after)}, before ${JSON.stringify(got)}`);
      await lotsPage('terms', ['Long', 'Short']);
    });

    const errs = await u.errors();
    expect(!errs.length, `console errors: ${errs.join(' | ')}`);
  } finally {
    await endSession(s);
  }
  return problems;
}
