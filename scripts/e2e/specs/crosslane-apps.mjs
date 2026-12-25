// Wave 3c cross-lane items in the apps, on the real desktop app. Checks content, not just the absence of errors:
// - Home capture previews what a #tag sets ("Area Home") and names Money's category ("Dining out") as soon as they
//   are known (CaptureField passes the categories and Tasks' tags).
// - FV-15 / FV-N13: Money's Overview "Spending by category" covers the latest month with spending when this month has
//   none yet (an expense from last month shows there, with the reason), not "$0 / No spending yet this month"; still
//   so after nine income rows this month push last month's expense out of the ledger's newest rows.
// - Spreadsheet Studio's "Google Sheets" opens the shared Google import dialog (connect step, no "ten minutes" copy).
// - Investments: a holding page's breadcrumb is its ticker ("VTI"), not "Holding:VTI:ARCX".
// - EE-N11: market data errors are plain words (offline mode, and no network), never transport text.
// - Calendar: an account whose sign-in client was deleted is not shown as connected; the rail says how to set it up.
// - Reminders: an anchored reminder that fired is armed again when its event is moved into the future.
// - Money's net-worth chart fits its negative axis labels ("−$23") inside the chart (none cut at the edge).
// - Apps (lifeapps leftovers): the app menu offers "Add sample data" or "Remove sample data", never both, on every
//   hub (Money and Investments too, which had no menu), and no "Add sample data" where there is none (Spreadsheet
//   Studio); the finance hubs offer no "Detach from app…" (a detached Money had an empty hub for good) and the
//   backend refuses to detach them in plain words, leaving them attached and working; detaching Tasks turns its hub
//   into an ordinary page listing what it made (not "Your task list is missing"); the Tasks Tune up uses plain words (no GTD, PARA, Eisenhower
//   or time-blocking), shows area names (not keys); with "Projects and areas" and "Urgent and important" picked, the
//   changes panel names what it updates by title ("How Tasks works", never the key "method"); the review gives
//   ritual times in the Clock setting's format, as the step does, never split from AM/PM, and names every ritual;
//   applying it creates an "Urgent and important" board and plain priority names (no "Eisenhower", no P1–P4); uninstalling with "keep" says
//   where the pages are, lands on the hub, which lists what the app made (not "This app isn't set up"), and the hub
//   really is there (not in Trash) with its pages under it in the sidebar.
// - fix2c: the tune-up's done screen names what it added and updated (no bare "Comparing"); Taxes set up for Canada
//   asks no US questions, counts "3 databases · 1 dashboard" and opens the Generic organizer (Canada, "Last year's tax
//   return", no US figures or pages), still so without its hub profile (read from the setup answers); "Your apps are
//   ready" no longer names Habits (uninstalled) or Tasks (detached).
// - Apps round 4 (r4-apps#2): a tune-up that only changes a bill's amount lists that row ("A row in Recurring"),
//   Apply writes it and the done screen says "Updated a row in Recurring"; a bill you changed is a conflict kept.
// - Apps round 4 review: the conflict left unticked is offered again by the same answers, and accepting it then
//   writes the answers' amount; the bills' reminder days move the bill's reminder ("reminder:bill_reminders:<n>",
//   "due in 5 days"); Habits with sample data makes Floss and "Read 20 min" as sample habits of their own next to
//   yours (started today), with desktop's check-ins, and "Remove sample data" leaves exactly yours.
// - Apps round 5 (r5-apps-today): set up on one day (Settings time zone Pago Pago) and tuned up on a later one (zone
//   moved to Kiritimati, a day or two ahead), Habits, Money, Investments and Tasks list nothing to change with the same
//   answers (the Tune up review says "No changes yet"), applying them re-stamps no habit's Started and no bill's
//   schedule start, and a later target change lists only that habit and keeps its Started.
// - Apps round 5 (r5-apps-currency), plain and encrypted: Money set up in pounds writes "£1,000" in its pages and
//   insight ("£0 saved of a £1,000 starter fund."), never "$"; a currency-only tune-up to euros lists and rewrites
//   those pages (each keeps a "Before tune-up" version) and the insight; with the base currency in euros, Investments
//   (no currency answer) writes "€50" in its Rebalance planner.
// - Apps round 5 review (r5-apps-currency D1/D2), plain and encrypted: Money set up in pounds with sample data has every
//   money column and amount (Accounts, Transactions, Budgets, Goals), Home's glance, the Overview's figures and its
//   insights in pounds; a currency-only tune-up to euros lists each money database by its schema with no conflict,
//   moves every column and amount to euros and leaves nothing to do; a Goals column you set to yen is a conflict, kept
//   when declined (offered again) and moved when taken. In the encrypted window Home, the Overview and the Accounts
//   table read £, then €, on screen and never $.
// Ports: E2E_PORT (default 6300) + 10 and + 11.
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, onboardEncrypted, endSession, waitHome } from '../lib/flows.mjs';
import { fakeCommand } from '../lib/ipc.mjs';
import { openTuneUp, setWindowSize } from '../lib/shell.mjs';

export const name = 'crosslane-apps';

const RAW = /network error|client error|connection failed|HTTP \d{3}|invalid input:|provider error|could not decode|error sending request/i;

function ipc(s, cmd, req) {
  return s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]})` +
      `.then(v=>done({ok:v===undefined?null:v}))` +
      `.catch(e=>done({err:typeof e==='object'&&e?{code:e.code,message:e.message}:{code:'?',message:String(e)}}))`,
    [cmd, req],
  );
}
async function call(s, cmd, req) {
  const r = await ipc(s, cmd, req);
  if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`);
  return r.ok;
}
async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    last = await fn().catch((e) => ({ __err: e.message }));
    if (last && !last.__err) return last;
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${what}${last?.__err ? ` (${last.__err})` : ''}`);
}
const pointerDown = (s, css) =>
  s.exec(
    `const e=[...document.querySelectorAll(arguments[0])].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0});if(!e)return false;e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}));return true`,
    [css],
  );
const menuItems = (s) => s.exec(`return [...document.querySelectorAll('[role=menuitem]')].filter(e=>e.getBoundingClientRect().width>0).map(e=>e.textContent.trim())`);
const escape = async (s) => {
  await s.exec(`(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(300);
};
const dialogText = (s) => s.exec(`const d=[...document.querySelectorAll('[role=dialog]')];return d.length?d[d.length-1].innerText:''`);

// Apps round 5 (r5-apps-currency): an app's pages and insights write amounts in the currency the person chose (Money's
// currency answer), else the workspace's base currency; a currency-only tune-up rewrites the pages that show amounts
// and keeps a "Before tune-up" version of each. Run in a plain and in an encrypted workspace.
async function currencyChecks(s, u, check, tag, ch0) {
  const wsId = (await call(s, 'workspace_create', { name: `Currency ${tag}` })).id;
  const setUp = async (appId, answers, ch) => {
    const j = await ipc(s, 'lifeapp_install', { appId, answers, mode: 'quick', disabledKeys: [], workspaceId: wsId, sampleData: false, onEvent: `__CHANNEL__:${ch}` });
    check(!j.err, `${tag}: ${appId} failed to set up: ${JSON.stringify(j.err)}`);
    return waitFor(async () => (await call(s, 'lifeapp_instances', { workspaceId: wsId })).find((i) => i.appId === appId) ?? null, 60000, appId).catch(() => null);
  };
  const pageText = async (inst, title) => {
    const id = await waitFor(async () => (await call(s, 'workspace_open', { id: wsId })).pages.find((p) => p.appInstanceId === inst.id && p.title === title && !p.deletedAt)?.id ?? null, 30000, title).catch(() => null);
    if (!id) return { id: null, text: '' };
    return { id, text: JSON.stringify((await call(s, 'page_get', { id })).doc ?? {}) };
  };
  const starter = async (inst, want) =>
    waitFor(async () => {
      const ins = await call(s, 'lifeapp_insights', { instanceId: inst.id });
      const ef = ins.find((i) => i.ruleId === 'ef-below-starter');
      return ef && (!want || ef.body === want) ? ef : null;
    }, 15000, 'the starter-fund insight').catch(async () => (await call(s, 'lifeapp_insights', { instanceId: inst.id })).find((i) => i.ruleId === 'ef-below-starter') ?? null);
  const pages = ['Financial order of operations', 'Your emergency fund'];
  const gbp = { currency: { code: 'GBP', numberFormat: 'en-GB', monthStartDay: 1 } };
  const m = await setUp('money-hq', gbp, ch0);
  if (!m) return;
  for (const title of pages) {
    const { text } = await pageText(m, title);
    check(text.includes('£1,000') && !text.includes('$'), `${tag}: "${title}" is not in pounds: ${text.slice(0, 300)}`);
  }
  const ef = await starter(m, '£0 saved of a £1,000 starter fund.');
  check(ef?.body === '£0 saved of a £1,000 starter fund.', `${tag}: the starter-fund insight says ${JSON.stringify(ef?.body)}`);
  check(!(ef?.math ?? []).some((l) => l.value.includes('$')), `${tag}: an insight figure is in dollars: ${JSON.stringify(ef?.math)}`);

  // A currency-only tune-up rewrites the pages in euros, each keeping a "Before tune-up" version.
  const eur = { currency: { code: 'EUR', numberFormat: 'de-DE', monthStartDay: 1 } };
  const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: m.id, answers: eur });
  const upd = (pv.update ?? []).map((x) => x.key);
  check(upd.includes('order') && upd.includes('ef_guide'), `${tag}: the euro tune-up lists ${JSON.stringify(upd)}`);
  const j = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: m.id, answers: eur, acceptConflicts: [], onEvent: `__CHANNEL__:${ch0 + 1}` });
  check(!j.err, `${tag}: the euro tune-up failed: ${JSON.stringify(j.err)}`);
  await waitFor(async () => ((await call(s, 'job_list', {})).some((x) => x.jobId === j?.ok?.jobId) ? null : true), 30000, 'the tune-up').catch(() => false);
  let efId = null;
  for (const title of pages) {
    const { id, text } = await pageText(m, title);
    if (title === 'Your emergency fund') efId = id;
    check(text.includes('€1,000') && !text.includes('£'), `${tag}: "${title}" was not rewritten in euros: ${text.slice(0, 300)}`);
    const versions = id ? await call(s, 'version_list', { targetId: id, targetKind: 'page_doc' }) : [];
    check(versions.some((v) => v.reason === 'pre_lifeapp'), `${tag}: "${title}" kept no Before tune-up version: ${JSON.stringify(versions.map((v) => v.reason))}`);
  }
  const ef2 = await starter(m, '€0 saved of a €1,000 starter fund.');
  check(ef2?.body === '€0 saved of a €1,000 starter fund.', `${tag}: after the tune-up the starter-fund insight says ${JSON.stringify(ef2?.body)}`);
  const again = await call(s, 'lifeapp_tuneup_preview', { instanceId: m.id, answers: eur });
  check(!(again.update ?? []).length, `${tag}: a second euro tune-up lists ${JSON.stringify((again.update ?? []).map((x) => x.key))}`);
  if (efId) {
    await u.route(`#/page/${efId}`);
    const shown = await waitFor(async () => ((await s.exec(`return document.querySelector('.ProseMirror')?.innerText ?? ''`)).includes('€1,000') ? true : null), 15000, 'the page in euros').catch(async () => s.exec(`return (document.querySelector('.ProseMirror')?.innerText ?? '').slice(0,300)`));
    check(shown === true, `${tag}: the emergency-fund page shows ${JSON.stringify(shown)}`);
    await u.shot(`r5-currency-${tag}`);
  }

  // An app without a currency answer writes in the workspace's base currency.
  const base0 = (await call(s, 'settings_get', {}))?.vault?.baseCurrency ?? 'USD';
  await call(s, 'settings_set_vault', { patch: { baseCurrency: 'EUR' } });
  const p = await setUp('portfolio', {}, ch0 + 2);
  if (p) {
    const { text } = await pageText(p, 'Rebalance planner');
    check(text.includes('€50') && !text.includes('$'), `${tag}: "Rebalance planner" is not in the base currency: ${text.slice(0, 300)}`);
  }
  await call(s, 'settings_set_vault', { patch: { baseCurrency: base0 } });
}

// Apps round 5 review (r5-apps-currency D1, D2): Money set up in pounds with sample data has its whole ledger in pounds
// (every money column and amount, Home's glance, the Overview's figures), never dollars; a currency-only tune-up to
// euros lists each money database by its schema without a conflict, moves every money column and amount to euros, and
// leaves nothing to do; a money column whose currency you set yourself is a conflict that is kept when declined and
// moved when taken. With `inUi` the Home glance, the Overview and the Accounts table are read on screen too (the
// workspace must be the window's current one).
async function ledgerCurrencyChecks(s, u, check, tag, ch0, wsId, inUi, port) {
  const cur = (code, numberFormat) => ({ code, numberFormat, monthStartDay: 1 });
  const settle = async (job) => waitFor(async () => ((await call(s, 'job_list', {})).some((x) => x.jobId === job?.ok?.jobId) ? null : true), 60000, 'the job').catch(() => false);
  const j = await ipc(s, 'lifeapp_install', { appId: 'money-hq', answers: { currency: cur('GBP', 'en-GB') }, mode: 'quick', disabledKeys: [], workspaceId: wsId, sampleData: true, onEvent: `__CHANNEL__:${ch0}` });
  if (!check(!j.err, `${tag} ledger: Money failed to set up: ${JSON.stringify(j.err)}`)) return;
  await settle(j);
  const m = await waitFor(async () => (await call(s, 'lifeapp_instances', { workspaceId: wsId })).find((i) => i.appId === 'money-hq') ?? null, 60000, 'Money').catch(() => null);
  if (!check(!!m, `${tag} ledger: Money was not set up`)) return;
  const dbIdOf = async (title) => (await call(s, 'workspace_open', { id: wsId })).pages.find((p) => p.appInstanceId === m.id && p.kind === 'database' && p.title === title && !p.deletedAt)?.id ?? null;
  const titles = ['Accounts', 'Transactions', 'Budgets', 'Goals'];
  const amountsIn = async (code, when, list = titles) => {
    for (const title of list) {
      const id = await dbIdOf(title);
      if (!check(!!id, `${tag} ledger ${when}: no ${title} database`)) continue;
      const sc = await call(s, 'db_get_schema', { id });
      const money = sc.properties.filter((p) => p.type === 'money');
      check(money.length > 0, `${tag} ledger ${when}: ${title} has no money column`);
      const off = money.filter((p) => p.config?.currency !== code).map((p) => `${p.name}=${p.config?.currency}`);
      check(!off.length, `${tag} ledger ${when}: ${title} money columns not in ${code}: ${off.join(', ')}`);
      // Every row, a window (at most 500) at a time.
      const rows = [];
      for (let offset = 0; ; offset += 500) {
        const page = await call(s, 'db_query', { databaseId: id, window: { offset, limit: 500 }, reqId: 31 });
        rows.push(...page.rows);
        if (!page.rows.length || rows.length >= page.total) break;
      }
      const bad = [];
      for (const r of rows) for (const p of money) if (r.values[p.id]?.t === 'money' && r.values[p.id].cur !== code) bad.push(`${p.name}:${r.values[p.id].v} ${r.values[p.id].cur}`);
      check(!bad.length, `${tag} ledger ${when}: ${bad.length} amounts in ${title} not in ${code}: ${bad.slice(0, 3).join(', ')}`);
    }
  };
  const figuresIn = async (code, when) => {
    const g = await call(s, 'finance_glance', { instanceId: m.id, fresh: true });
    check(g?.currency === code, `${tag} ledger ${when}: Home's glance is in ${g?.currency}`);
    const o = await call(s, 'finance_overview', { instanceId: m.id, month: g.month });
    const off = Object.entries({ netWorth: o.netWorth, assets: o.assets, liabilities: o.liabilities, netWorthDelta30d: o.netWorthDelta30d }).filter(([, v]) => v?.currency !== code).map(([k, v]) => `${k}=${v?.currency}`);
    check(!off.length, `${tag} ledger ${when}: Overview figures not in ${code}: ${off.join(', ')}`);
    const ins = await call(s, 'lifeapp_insights', { instanceId: m.id });
    const wrong = ins.flatMap((i) => [i.body ?? '', ...(i.math ?? []).map((l) => l.value)]).filter((t) => (code === 'EUR' ? /[$£]/ : /[$€]/).test(t));
    check(!wrong.length, `${tag} ledger ${when}: insights in another currency: ${wrong.slice(0, 3).join(' | ')}`);
  };
  const onScreen = async (sym, other, when) => {
    if (!inUi) return;
    // Money was set up over IPC: the Apps gallery reads what is set up, so Home and the app see it afterwards.
    await u.route('#/lifeapps');
    await sleep(600);
    await u.route('#/home');
    const glance = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('.hm-money')?.innerText ?? ''`);
      return t && !/^\s*$/.test(t) ? t : null;
    }, 20000, 'the Money glance').catch(() => '');
    check(!!glance && !other.test(glance) && (!/\d/.test(glance) || glance.includes(sym)), `${tag} ledger ${when}: Home's Money line reads ${JSON.stringify(glance)}`);
    if (sym === '£') {
      // Quick capture writes and previews the amount in Money's currency, not the workspace's.
      const field = await s.find('input.hm-capture-input');
      await s.click(field);
      await s.type(field, '-12.50 coffee r5');
      const preview = await waitFor(async () => {
        const t = await s.exec(`return (document.querySelector('.hm-capture')?.innerText||'').replace(/\\s+/g,' ').trim()`);
        return t && /12[.,]50/.test(t) && !/No account|Money isn’t set up/.test(t) ? t : null;
      }, 10000, 'the capture preview').catch(() => '');
      check(preview.includes('£12.50') && !other.test(preview), `${tag} ledger ${when}: Home's capture preview reads ${JSON.stringify(preview)}`);
      await s.keys(KEY.enter);
      await waitFor(async () => ((await s.exec(`return [...document.querySelectorAll('.emp-toast')].map(e=>e.innerText).join(' ')`)).includes('Added to Money') ? true : null), 8000, 'the capture toast').catch(() => false);
      const txns = await dbIdOf('Transactions');
      const sc = txns ? await call(s, 'db_get_schema', { id: txns }) : null;
      const amount = sc?.database.roles?.['txn.amount'];
      const rows = [];
      for (let offset = 0; sc; offset += 500) {
        const page = await call(s, 'db_query', { databaseId: txns, window: { offset, limit: 500 }, reqId: 32 });
        rows.push(...page.rows);
        if (!page.rows.length || rows.length >= page.total) break;
      }
      const row = rows.find((r) => (r.values[sc.database.primaryPropId]?.v ?? []).map?.((x) => x.text).join('') === 'coffee r5');
      check(row?.values[amount]?.cur === 'GBP', `${tag} ledger ${when}: the captured coffee is ${JSON.stringify(row?.values[amount] ?? null)}`);
    }
    await u.route(`#/app/${m.id}`);
    const ov = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('main')?.innerText ?? ''`);
      return t.includes(sym) ? t : null;
    }, 20000, 'the Overview').catch(async () => s.exec(`return document.querySelector('main')?.innerText ?? ''`));
    check(ov.includes(sym) && !other.test(ov), `${tag} ledger ${when}: the Money Overview shows ${JSON.stringify((ov.match(/.{0,40}[$£€].{0,20}/g) ?? []).slice(0, 4))}`);
    // Money's charts describe their figures (the summary read aloud) in the app's currency too, not in dollars.
    const described = [];
    for (const tab of ['', 'accounts', 'debt', 'forecast']) {
      if (tab) await u.route(`#/app/${m.id}/${tab}`);
      const labels = await waitFor(async () => {
        const l = await s.exec(`return [...document.querySelectorAll('main figure.emp-chart')].map((f) => f.getAttribute('aria-label') || '').filter((t) => /\\d/.test(t))`);
        return l.length ? l : null;
      }, 10000, `the charts on ${tab || 'Overview'}`).catch(() => []);
      // The Overview once its charts have drawn (axis ticks in the app's currency too).
      if (!tab) await u.shot(`r5-ledger-${tag}-${when.replace(/\W+/g, '-')}`);
      if (!tab && sym === '£' && port) {
        // The same Overview in the dark theme, and in a 900 px window: figures and chart in pounds, nothing wider than
        // the page.
        await s.exec(`document.documentElement.setAttribute('data-theme','dark')`);
        await sleep(300);
        await u.shot(`r5-ledger-${tag}-pounds-dark`);
        await s.exec(`document.documentElement.setAttribute('data-theme','light')`);
        const [w0, h0] = await s.exec(`return [window.outerWidth, window.outerHeight]`);
        await setWindowSize(s, port, 900, 900);
        await sleep(600);
        const wide = await s.exec(`const m=document.querySelector('main');return m?{scroll:m.scrollWidth,client:m.clientWidth}:null`);
        check(!!wide && wide.scroll <= wide.client + 1, `${tag} ledger ${when}: the Overview at 900 px is wider than the page: ${JSON.stringify(wide)}`);
        await u.shot(`r5-ledger-${tag}-pounds-900`);
        await setWindowSize(s, port, w0, h0);
        await sleep(400);
      }
      described.push(...labels);
      const bad = labels.filter((t) => other.test(t));
      check(!bad.length, `${tag} ledger ${when}: Money's ${tab || 'Overview'} charts read ${JSON.stringify(bad.slice(0, 2))}`);
    }
    console.log(`${name} ${tag} ${when}: ${described.length} chart summaries, ${described.filter((t) => t.includes(sym)).length} in ${sym}`);
    check(described.some((t) => t.includes(sym)), `${tag} ledger ${when}: no Money chart describes an amount in ${sym}`);
    const acc = await dbIdOf('Accounts');
    if (acc) {
      await u.route(`#/page/${acc}`);
      const t = await waitFor(async () => {
        const x = await s.exec(`return document.querySelector('main')?.innerText ?? ''`);
        return x.includes(sym) ? x : null;
      }, 20000, 'the Accounts table').catch(async () => s.exec(`return document.querySelector('main')?.innerText ?? ''`));
      check(t.includes(sym) && !other.test(t), `${tag} ledger ${when}: the Accounts table shows ${JSON.stringify((t.match(/.{0,30}[$£€][\d,.]+/g) ?? []).slice(0, 4))}`);
    }
  };
  await amountsIn('GBP', 'set up in pounds');
  await figuresIn('GBP', 'set up in pounds');
  // Investments values its holdings in the base currency (dollars here) and no exchange rates are kept, so Money in
  // pounds leaves them out of its net worth instead of adding dollars to pounds; Money in dollars counts them.
  const base = (await call(s, 'settings_get', {}))?.vault?.baseCurrency ?? 'USD';
  const counted = async () => {
    const g = await call(s, 'finance_glance', { instanceId: m.id, fresh: true });
    return (await call(s, 'finance_overview', { instanceId: m.id, month: g.month })).investments ?? null;
  };
  const worth0 = (await call(s, 'finance_overview', { instanceId: m.id, month: (await call(s, 'finance_glance', { instanceId: m.id, fresh: true })).month })).netWorth?.amount;
  const pj = await ipc(s, 'lifeapp_install', { appId: 'portfolio', answers: {}, mode: 'quick', disabledKeys: [], workspaceId: wsId, sampleData: true, onEvent: `__CHANNEL__:${ch0 + 4}` });
  check(!pj.err, `${tag} ledger: Investments failed to set up: ${JSON.stringify(pj.err)}`);
  await settle(pj);
  const inv0 = await counted();
  check(base === 'USD' && inv0 === null, `${tag} ledger: Money in pounds counts Investments (base ${base}) as ${JSON.stringify(inv0)}`);
  const worth1 = (await call(s, 'finance_overview', { instanceId: m.id, month: (await call(s, 'finance_glance', { instanceId: m.id, fresh: true })).month })).netWorth?.amount;
  check(worth1 === worth0, `${tag} ledger: setting up Investments moved the pound net worth from ${worth0} to ${worth1}`);
  await onScreen('£', /[$€]/, 'pounds');

  const listed = (d) => [...(d.update ?? []).map((x) => `${x.key}[${x.fields.join('+')}]${x.conflict ? ' (conflict)' : ''}`), ...(d.add ?? []).map((x) => `add ${x.key}`), ...(d.remove ?? []).map((x) => `remove ${x.key}`)];
  const eur = { currency: cur('EUR', 'de-DE') };
  const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: m.id, answers: eur });
  const lines = listed(pv);
  check(lines.includes('accounts[schema]') && lines.includes('transactions[schema]'), `${tag} ledger: the euro tune-up lists ${JSON.stringify(lines)}`);
  check(!lines.some((l) => l.includes('(conflict)') || l.startsWith('add ') || l.startsWith('remove ') || (l.includes('.row:') && !l.startsWith('accounts.row:'))), `${tag} ledger: a currency-only tune-up lists ${JSON.stringify(lines)}`);
  const a1 = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: m.id, answers: eur, acceptConflicts: [], onEvent: `__CHANNEL__:${ch0 + 1}` });
  check(!a1.err, `${tag} ledger: the euro tune-up failed: ${JSON.stringify(a1.err)}`);
  await settle(a1);
  await amountsIn('EUR', 'after the tune-up to euros');
  await figuresIn('EUR', 'after the tune-up to euros');
  const again = listed(await call(s, 'lifeapp_tuneup_preview', { instanceId: m.id, answers: eur }));
  check(!again.length, `${tag} ledger: a second euro tune-up lists ${JSON.stringify(again)}`);
  await onScreen('€', /[$£]/, 'euros');

  // A money column whose currency you set yourself: a conflict, kept when declined, moved when taken.
  const goals = await dbIdOf('Goals');
  if (goals) {
    const target = (await call(s, 'db_get_schema', { id: goals })).properties.find((p) => p.type === 'money');
    await call(s, 'db_property_update', { id: target.id, patch: { config: { currency: 'JPY' } } });
    const gbp = { currency: cur('GBP', 'en-GB') };
    const conflicts = (d) => (d.update ?? []).filter((x) => x.conflict).map((x) => x.key);
    const c1 = conflicts(await call(s, 'lifeapp_tuneup_preview', { instanceId: m.id, answers: gbp }));
    check(JSON.stringify(c1) === '["goals"]', `${tag} ledger: your Goals currency makes conflicts ${JSON.stringify(c1)}`);
    const a2 = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: m.id, answers: gbp, acceptConflicts: [], onEvent: `__CHANNEL__:${ch0 + 2}` });
    await settle(a2);
    await amountsIn('GBP', 'with the Goals change declined', ['Accounts', 'Transactions', 'Budgets']);
    const kept = (await call(s, 'db_get_schema', { id: goals })).properties.find((p) => p.id === target.id);
    check(kept?.config?.currency === 'JPY', `${tag} ledger: a declined change moved your Goals column to ${kept?.config?.currency}`);
    const c2 = conflicts(await call(s, 'lifeapp_tuneup_preview', { instanceId: m.id, answers: gbp }));
    check(JSON.stringify(c2) === '["goals"]', `${tag} ledger: the declined Goals change is offered again as ${JSON.stringify(c2)}`);
    const a3 = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: m.id, answers: gbp, acceptConflicts: ['goals'], onEvent: `__CHANNEL__:${ch0 + 3}` });
    await settle(a3);
    await amountsIn('GBP', "after taking the app's version");
    const last = listed(await call(s, 'lifeapp_tuneup_preview', { instanceId: m.id, answers: gbp }));
    check(!last.length, `${tag} ledger: after taking the app's version a tune-up lists ${JSON.stringify(last)}`);
  }
  // Back in the base currency Money counts Investments again.
  const usd = { currency: cur(base, 'en-US') };
  const a4 = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: m.id, answers: usd, acceptConflicts: [], onEvent: `__CHANNEL__:${ch0 + 5}` });
  check(!a4.err, `${tag} ledger: the ${base} tune-up failed: ${JSON.stringify(a4.err)}`);
  await settle(a4);
  await amountsIn(base, `after the tune-up to ${base}`);
  const inv1 = await counted();
  check(inv1?.currency === base, `${tag} ledger: Money in ${base} leaves Investments out (${JSON.stringify(inv1)})`);
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 6300) + 10;
  const app = process.env.ULTRANOTE_BIN;
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
    return ok;
  };
  const s = await desktopSession({ app, port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: 'crosslane-apps' });
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { name: 'Kim', apps: ['Money', 'Investments', 'Habits', 'Spreadsheets'], tasks: true });
    const ws = (await call(s, 'workspace_list', {}))[0].id;
    const inst = await call(s, 'lifeapp_instances', { workspaceId: ws });
    const byApp = (id) => inst.find((i) => i.appId === id);

    // ── Home capture: what a #tag sets and Money's category name, as soon as they are known.
    await u.route('#/home');
    await waitHome(s);
    // fix1 walk-plain#13: Getting started counts the rows it shows (the ticked "Your apps are ready" line is one), and
    // that line names every app the workspace has.
    const started = () =>
      s.exec(
        `const c=document.querySelector('.hm-checklist');if(!c)return null;const ready=c.querySelector('.hm-setup-done');` +
          `return {meta:c.querySelector('.hm-section-head .hm-row-meta')?.textContent.trim()??null,rows:c.querySelectorAll('.hm-check').length+(ready?1:0),` +
          `ticked:c.querySelectorAll('.hm-check .hm-check-mark[data-done]').length+(ready?1:0),ready:ready?ready.innerText.replace(/\\s+/g,' ').trim():null}`,
      );
    const gs0 = await waitFor(async () => ((await started())?.ready ? started() : null), 20000, 'Your apps are ready').catch(async () => started());
    check(!!gs0?.ready && gs0.meta === `${gs0.ticked} of ${gs0.rows}`, `Getting started counts what it shows: ${JSON.stringify(gs0)}`);
    for (const n of ['Tasks', 'Habits', 'Money', 'Investments', 'Spreadsheet Studio']) check(new RegExp(`\\b${n}\\b`).test(gs0?.ready ?? ''), `"Your apps are ready" does not name ${n}: ${gs0?.ready}`);
    await u.shot('home-getting-started');
    const preview = () => s.exec(`return document.querySelector('.hm-capture-preview')?.innerText ?? ''`);
    const field = await s.find('.hm-capture-input');
    await s.click(field);
    await s.keys('t call the plumber #home');
    // The tag resolves to what it sets in Tasks (its "@home" context), as soon as Tasks' tags have loaded.
    const tagged = await waitFor(async () => (/Context @home|Area Home/.test(await preview()) ? true : null), 5000, 'the #home preview').catch(async () => preview());
    check(tagged === true, `capture preview of "#home": ${tagged}`);
    await s.exec(`const i=document.querySelector('.hm-capture-input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'');i.dispatchEvent(new Event('input',{bubbles:true}))`);
    await sleep(300);
    await s.click(field);
    await s.keys('-8 lunch #din');
    const cat = await waitFor(async () => ((await preview()).includes('Dining out') ? true : null), 5000, 'the #din preview').catch(async () => preview());
    check(cat === true, `capture preview of "#din": ${cat}`);
    await s.exec(`const i=document.querySelector('.hm-capture-input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'');i.dispatchEvent(new Event('input',{bubbles:true}))`);
    await sleep(300);

    // fix2c-apps r2 #4: a note captured into today's note takes the empty line under Notes; its Undo puts that line
    // back (it used to delete the template's slot), so capture + Undo leaves today's note exactly as it was.
    const todayIso = await s.exec(`const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
    const todayNote = await call(s, 'daily_note_open', { date: todayIso });
    const noteDoc = async () => JSON.stringify((await call(s, 'page_get', { id: todayNote.id })).doc?.content ?? null);
    const noteBefore = await noteDoc();
    await s.click(field);
    await s.keys('n remember the umbrella');
    await sleep(500);
    await s.keys(KEY.enter);
    const noted = await u.waitText('Added to today’s note', 8000).then(() => true).catch(() => false);
    check(noted, 'capture "n remember the umbrella" did not say "Added to today’s note"');
    const filled = await waitFor(async () => ((await noteDoc()).includes('remember the umbrella') ? true : null), 8000, 'the note in today\'s note').catch(() => false);
    check(filled, 'the captured note is not in today\'s note');
    if (noted && filled) {
      await u.click('Undo', { within: '.emp-toast' }).catch(() => check(false, 'no Undo on the capture toast'));
      const undone = await waitFor(async () => ((await noteDoc()) === noteBefore ? true : null), 8000, 'today\'s note to be as it was').catch(async () => noteDoc());
      check(undone === true, `capture + Undo changed today's note: before ${noteBefore.slice(0, 300)} after ${String(undone).slice(0, 300)}`);
    }

    // ── FV-15 / FV-N13: last month's expense shows on the Overview's spending card, with the reason.
    const prev = new Date();
    prev.setDate(1);
    prev.setMonth(prev.getMonth() - 1);
    const prevName = prev.toLocaleString('en-US', { month: 'short' });
    await s.click(field);
    await s.keys(`-23.40 bakery ${prevName} 14`);
    await sleep(800);
    await s.keys(KEY.enter);
    await u.waitText('Added to Money', 8000).catch(() => check(false, `the expense dated ${prevName} 14 was not added`));
    const money = byApp('money-hq');
    await u.route(`#/app/${money.id}`);
    const card = await waitFor(async () => {
      const t = await s.exec(`const h=[...document.querySelectorAll('section,div')].find(e=>/^Spending by category/.test(e.innerText||''));return h?h.innerText:''`);
      return new RegExp(`all spending in ${prevName}`).test(t) ? t : null;
    }, 20000, 'the spending card').catch(async () => s.exec(`const h=[...document.querySelectorAll('section,div')].find(e=>/^Spending by category/.test(e.innerText||''));return h?h.innerText:''`));
    await u.shot('money-overview');
    check(new RegExp(`all spending in ${prevName}`).test(card) && /latest month with spending/.test(card), `spending card: ${card.replace(/\s+/g, ' ').slice(0, 300)}`);
    check(!/No spending yet this month/.test(card), `the spending card says "No spending yet this month" with last month's expense: ${card.slice(0, 200)}`);
    // Nine income rows this month fill the ledger's newest rows (it keeps 8): the card still finds last month.
    {
      const today = new Date();
      const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const led = await call(s, 'finance_ledger', { instanceId: money.id });
      const acct = led.accounts[0]?.id;
      if (check(!!acct, 'Money has no account after the capture')) {
        for (let i = 0; i < 9; i++) await call(s, 'finance_txn_create', { instanceId: money.id, date: ymd, payee: `Refund ${i + 1}`, amount: '5.00', accountId: acct });
        await u.route('#/home');
        await sleep(400);
        await u.route(`#/app/${money.id}`);
        const card2 = await waitFor(async () => {
          const t = await s.exec(`const h=[...document.querySelectorAll('section,div')].find(e=>/^Spending by category/.test(e.innerText||''));return h?h.innerText:''`);
          return new RegExp(`all spending in ${prevName}`).test(t) || /No spending yet/.test(t) ? t : null;
        }, 20000, 'the spending card after nine income rows').catch(() => '');
        check(new RegExp(`all spending in ${prevName}`).test(card2) && /latest month with spending/.test(card2) && !/No spending yet this month/.test(card2), `spending card after nine income rows this month: ${card2.replace(/\s+/g, ' ').slice(0, 300)}`);
      }
    }
    // The net-worth chart's y-axis labels (negative here: an expense and no accounts) sit inside the chart.
    const axis = await s.exec(
      `const svgs=[...document.querySelectorAll('.recharts-wrapper svg')];const out=[];for(const svg of svgs){const r=svg.getBoundingClientRect();for(const t of svg.querySelectorAll('.recharts-yAxis-tick-labels text, .recharts-yAxis .recharts-cartesian-axis-tick text')){const b=t.getBoundingClientRect();if(b.width>0)out.push({text:t.textContent,cut:Math.round(b.right-r.right),left:Math.round(b.left-r.left)})}}return out`,
    );
    // At least 2px inside the edge (a label ending exactly on it is cut by any glyph overhang).
    check(axis.length > 0 && axis.every((a) => a.cut <= -2 && a.left >= 0), `net-worth axis labels cut at the edge: ${JSON.stringify(axis.filter((a) => a.cut > -2 || a.left < 0)).slice(0, 300)} (${axis.length} labels)`);
    check(axis.some((a) => /−/.test(a.text)), `the net-worth axis has no negative label to check: ${JSON.stringify(axis.map((a) => a.text))}`);

    // ── Spreadsheet Studio: "Google Sheets" is the shared import dialog.
    const studio = byApp('spreadsheet-studio');
    await u.route(`#/app/${studio.id}`);
    // Its app menu has no "Add sample data" (Spreadsheet Studio has none to add; it used to say "0 rows added").
    {
      await waitFor(async () => ((await s.exec(`return !!document.querySelector('[aria-label="App menu"]')`)) ? true : null), 15000, 'the Studio header').catch(() => false);
      await pointerDown(s, '[aria-label="App menu"]');
      const sm = await waitFor(async () => {
        const m = await menuItems(s);
        return m.length ? m : null;
      }, 5000, 'the Studio app menu').catch(() => []);
      check(!sm.some((t) => /sample data/i.test(t)) && sm.includes('Detach from app…') && sm.some((t) => /^Uninstall Spreadsheet Studio/.test(t)), `Studio app menu: ${JSON.stringify(sm)}`);
      await escape(s);
    }
    await s.exec(`[...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Import').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}))`);
    await u.click('Google Sheets…', { selector: '[role=menuitem]', ms: 15000 });
    const gs = await waitFor(async () => {
      const t = await dialogText(s);
      return /Import from Google Sheets/.test(t) && !/Checking your Google connection/.test(t) ? t : null;
    }, 10000, 'the Google Sheets import dialog').catch(async () => dialogText(s));
    check(/Import from Google Sheets/.test(gs) && /Connect Google|connect your Google account/.test(gs) && !/ten minutes/.test(gs), `Studio Google Sheets dialog: ${gs.slice(0, 300)}`);
    check(!!(await s.exec(`return !!document.querySelector('[data-google-import]')`)), 'Studio does not use the shared Google import dialog');
    await u.shot('studio-google');
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>/^(Not now|Cancel)$/.test(b.textContent.trim())).pop()?.click()`);
    await sleep(400);

    // ── Investments: a holding page's breadcrumb is its ticker.
    const pf = byApp('portfolio');
    await s.exec(`location.hash='#/app/'+encodeURIComponent(arguments[0])+'/'+encodeURIComponent('holding:VTI:ARCX')`, [pf.id]);
    const crumbs = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('nav[aria-label="Breadcrumbs"]')?.innerText ?? ''`);
      return /VTI/.test(t) ? t : null;
    }, 8000, 'the holding breadcrumb').catch(async () => s.exec(`return document.querySelector('nav[aria-label="Breadcrumbs"]')?.innerText ?? ''`));
    check(/\bVTI\b/.test(crumbs) && !/Holding:|XNAS|ARCX/.test(crumbs), `holding breadcrumb: "${crumbs.replace(/\s+/g, ' ')}"`);

    // ── EE-N11: market data errors in plain words (offline mode, then no network here).
    await call(s, 'network_set_offline', { offline: true });
    const off = await ipc(s, 'market_bars', { symbol: 'VTI:ARCX', interval: '1d', from: '2026-01-02', to: '2026-03-02', adjusted: true });
    check(!!off.err && /Offline mode is on/.test(off.err.message) && !RAW.test(off.err.message), `market data offline: ${JSON.stringify(off).slice(0, 200)}`);
    await call(s, 'network_set_offline', { offline: false });
    const net = await ipc(s, 'market_bars', { symbol: 'ZZQX:XNAS', interval: '1d', from: '2026-01-02', to: '2026-03-02', adjusted: true });
    if (net.err) check(!RAW.test(net.err.message) && /^[A-Z]/.test(net.err.message), `market data error text: ${JSON.stringify(net.err)}`);

    // ── Calendar: a Google account whose client was deleted is not "connected". There is no real Google account here,
    // so google_status and gcal_calendars are answered in the page (fakeCommand, at Tauri's IPC: the dev-server binary
    // and a release build alike).
    const account = { id: '00000000-0000-4000-8000-0000000000aa', email: 'kim@example.com', scopes: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.readonly'], connectedAt: Date.now(), status: 'ok' };
    const faked = (await fakeCommand(s, 'google_status', { clientConfigured: false, accounts: [account], kept: [] })) === true && (await fakeCommand(s, 'gcal_calendars', [])) === true;
    if (faked) {
      await u.route('#/calendar');
      // The box first shows its not-connected words while the (faked) status loads: wait for the answer itself.
      const rail = await waitFor(async () => {
        const t = await s.exec(`return document.querySelector('.cal-google')?.innerText ?? ''`);
        return /sign-in client was deleted/.test(t) ? t : null;
      }, 15000, 'the Calendar Google box').catch(async () => s.exec(`return document.querySelector('.cal-google')?.innerText ?? ''`));
      check(/sign-in client was deleted/.test(rail) && /Set up Google/.test(rail) && !/Sync now/.test(rail), `Calendar with the client deleted: ${rail}`);
      await u.shot('calendar-client-deleted');
    } else check(false, 'could not answer google_status and gcal_calendars in the page (fakeCommand)');
    await fakeCommand(s, 'google_status');
    await fakeCommand(s, 'gcal_calendars');

    // ── Reminders: an anchored reminder that fired is armed again when its event moves into the future.
    const db = await call(s, 'db_create', {
      workspaceId: ws,
      parentId: null,
      title: 'Appointments',
      inline: false,
      properties: [
        { name: 'Name', type: 'title' },
        { name: 'When', type: 'date' },
      ],
    });
    const when = db.schema.properties.find((p) => p.name === 'When').id;
    const titleProp = db.schema.database.primaryPropId;
    const start = Date.now() + 60 * 60_000 + 6000;
    const iso = (ms) => new Date(ms).toISOString();
    const row = await call(s, 'db_row_create', { databaseId: db.page.id, values: { [titleProp]: { t: 'text', v: [{ text: 'Dentist' }] }, [when]: { t: 'date', v: { start: iso(start), time: true } } } });
    const rowId = row.id ?? row.row?.id;
    const remId = (await call(s, 'reminder_upsert', { fireAt: start - 60 * 60_000, targetKind: 'row', targetId: rowId, text: 'Dentist', anchor: iso(start) })).id;
    const listOne = async () => (await call(s, 'reminder_list', { from: Date.now() - 86_400_000, to: Date.now() + 9 * 86_400_000 })).find((r) => r.id === remId);
    const fired = await waitFor(async () => ((await listOne())?.fired ? true : null), 75_000, 'the reminder to fire').catch(() => false);
    check(fired, 'the anchored reminder did not fire');
    if (fired) {
      await call(s, 'db_rows_update', { updates: [{ id: rowId, values: { [when]: { t: 'date', v: { start: iso(start + 7 * 86_400_000), time: true } } } }] });
      const back = await waitFor(async () => {
        const r = await listOne();
        return r && !r.fired ? r : null;
      }, 8000, 'the reminder to be armed again').catch(() => null);
      check(!!back && back.fireAt === start + 7 * 86_400_000 - 60 * 60_000, `moved event, reminder: ${JSON.stringify(back)}`);
    }

    // ── Apps: one sample-data entry; plain Tune up words; truthful uninstall.
    const habits = byApp('habits');
    const appMenu = async () => {
      await pointerDown(s, '[aria-label="App menu"]');
      return waitFor(async () => {
        const m = await menuItems(s);
        return m.length ? m : null;
      }, 5000, 'the app menu').catch(() => []);
    };
    // The toast shows before the app list refreshes (AppMenu.sample() toasts, then refreshLifeapps()): reopen the menu
    // until it offers the other entry instead of waiting a fixed time (fix2c-apps r2: the 600 ms wait was flaky).
    const appMenuUntil = async (want) =>
      waitFor(async () => {
        const m = await appMenu();
        if (want(m)) return m;
        await escape(s);
        await sleep(250);
        return null;
      }, 10000, 'the app menu to update').catch(() => appMenu());
    await u.route(`#/app/${habits.id}`);
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('[aria-label="App menu"]')`)) ? true : null), 15000, 'the Habits header');
    let menu = await appMenu();
    check(menu.includes('Add sample data') && !menu.includes('Remove sample data'), `Habits menu, no sample rows: ${JSON.stringify(menu)}`);
    if (menu.includes('Add sample data')) {
      await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Add sample data').click()`);
      await u.waitText('Sample data added', 15000).catch(() => check(false, 'no "Sample data added"'));
      menu = await appMenuUntil((m) => m.includes('Remove sample data'));
      check(menu.includes('Remove sample data') && !menu.includes('Add sample data'), `Habits menu, with sample rows: ${JSON.stringify(menu)}`);
      await escape(s);
      // Apps round 3: the sample data never repeats a habit you picked (the default "Walk 8k steps" showed twice in the
      // check-in); its sample entries are logged against your habit instead.
      const habitsDb = (await call(s, 'workspace_open', { id: ws })).pages.find((p) => p.appInstanceId === habits.id && p.kind === 'database' && p.title === 'Habits' && !p.deletedAt)?.id;
      if (check(!!habitsDb, 'no Habits database')) {
        const hp = (await call(s, 'db_get_schema', { id: habitsDb })).database.primaryPropId;
        const names = (await call(s, 'db_query', { databaseId: habitsDb, window: { offset: 0, limit: 200 }, reqId: 9 })).rows.map((r) => (r.values[hp]?.t === 'text' ? r.values[hp].v.map((x) => x.text).join('') : ''));
        check(names.length > 0 && new Set(names).size === names.length, `Habits with sample data repeats a habit: ${JSON.stringify(names)}`);
      }
    } else await escape(s);

    // r3-apps#1: a Habits tune-up that turns the weekly reflection off (then on again) names the page and its repeating
    // reminder differently ("Weekly habit review" and "Weekly habit review reminder"), every review line and done row
    // once, and logs no React duplicate-key error.
    {
      const own = `const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,.emp-kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.replace(/\\s+/g,' ').trim()};`;
      const btn = (label) => s.exec(own + `const b=[...document.querySelectorAll('.la-wiz button')].find(e=>!e.disabled&&own(e)===arguments[0]);if(!b)return false;b.click();return true`, [label]);
      const apply = () => s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled);if(!b)return false;b.click();return true`);
      const lines = () => s.exec(`return [...document.querySelectorAll('.la-wiz .la-diff li[data-diff-line]')].map(l=>l.innerText.replace(/\\s+/g,' ').trim())`);
      const rows = () => s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())`);
      const ritual = async () => (await call(s, 'reminder_list', { from: 0, to: 8_640_000_000_000 })).filter((r) => r.text === 'Time for your weekly habit reflection').length;
      const dupKey = async () => (await u.errors()).filter((e) => /same key/i.test(e));
      const tuneReflection = async (on, label) => {
        await u.route(`#/app/${habits.id}`);
        await waitFor(async () => ((await s.exec(`return !!document.querySelector('main [aria-label="App menu"]')`)) ? true : null), 20000, 'the Habits header');
        await openTuneUp(s);
        let at = false;
        for (let i = 0; i < 10 && !at; i++) {
          await sleep(500);
          at = await s.exec(`return /Weekly reflection/.test(document.querySelector('.la-wiz')?.innerText ?? '') && !!document.querySelector('.la-wiz .la-toggles [role=switch]')`);
          if (!at) await btn('Continue');
        }
        if (!check(at, `${label}: the Habits tune-up never reached "Weekly reflection"`)) return null;
        await s.exec(`const sw=document.querySelector('.la-wiz .la-toggles [role=switch]');if((sw.getAttribute('aria-checked')==='true')!==arguments[0])sw.click()`, [on]);
        const want = on ? /^Add Weekly habit review reminder$/ : /^Remove Weekly habit review reminder$/;
        const review = await waitFor(async () => {
          const l = await lines();
          return l.some((x) => want.test(x)) ? l : null;
        }, 10000, `${label} review`).catch(async () => lines());
        const dup = review.filter((l, i) => review.indexOf(l) !== i);
        const page = on ? 'Add Weekly habit review' : 'To Trash Weekly habit review';
        check(review.includes(page) && review.some((x) => want.test(x)) && !dup.length, `${label}: review lines ${JSON.stringify(review)}`);
        await sleep(700);
        await u.shot(`r3-habits-reflection-${on ? 'on' : 'off'}-review`);
        let ready = false;
        for (let i = 0; i < 10 && !ready; i++) {
          ready = await s.exec(`return [...document.querySelectorAll('.la-wiz button')].some(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled)`);
          if (!ready) {
            await btn('Continue');
            await sleep(400);
          }
        }
        check(await apply(), `${label}: no "Apply tune-up"`);
        await u.waitText('Habits is tuned up', 30000).catch(() => check(false, `${label}: the Habits tune-up did not finish`));
        await sleep(500);
        const done = await rows();
        const twice = done.filter((r, i) => done.indexOf(r) !== i);
        const verb = on ? 'Added' : 'Removed';
        check(done.includes(`${verb} Weekly habit review`) && done.includes(`${verb} Weekly habit review reminder`) && !twice.length, `${label}: done rows ${JSON.stringify(done)}`);
        await u.shot(`r3-habits-reflection-${on ? 'on' : 'off'}-done`);
        check(!(await dupKey()).length, `${label}: React duplicate-key error: ${(await dupKey()).join(' | ').slice(0, 300)}`);
        await s.keys(KEY.escape).catch(() => undefined);
        await sleep(500);
        return done;
      };
      check((await ritual()) === 1, `Habits set up with the weekly reflection has ${await ritual()} reflection reminders`);
      if (await tuneReflection(false, 'Habits reflection off')) check((await ritual()) === 0, `the reflection reminder is still there after turning it off (${await ritual()})`);
      if (await tuneReflection(true, 'Habits reflection on')) check((await waitFor(async () => ((await ritual()) === 1 ? 1 : null), 10000, 'the reflection reminder').catch(ritual)) === 1, `the reflection reminder after turning it back on: ${await ritual()}`);
    }

    // Money and Investments have the same app menu (they had none: no way to remove sample data or uninstall).
    for (const id of ['money-hq', 'portfolio']) {
      const inst = byApp(id);
      await u.route(`#/app/${inst.id}`);
      const has = await waitFor(async () => ((await s.exec(`return !!document.querySelector('main [aria-label="App menu"]')`)) ? true : null), 15000, `the ${id} app menu`).catch(() => false);
      if (!check(has, `${id} has no app menu`)) continue;
      const m = await appMenu();
      check(m.includes('Add sample data') && !m.includes('Remove sample data') && m.some((t) => /^Uninstall /.test(t)), `${id} app menu: ${JSON.stringify(m)}`);
      // A finance hub is the app itself: no "Detach from app…" (detached, it could never find its databases again).
      check(!m.some((t) => /^Detach/.test(t)), `${id} app menu offers Detach: ${JSON.stringify(m)}`);
      if (id === 'money-hq' && m.includes('Add sample data')) {
        await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Add sample data').click()`);
        await u.waitText('Sample data added', 20000).catch(() => check(false, 'Money: no "Sample data added"'));
        const m2 = await appMenuUntil((m) => m.includes('Remove sample data'));
        check(m2.includes('Remove sample data') && !m2.includes('Add sample data'), `Money menu with sample rows: ${JSON.stringify(m2)}`);
        // fix2c-apps r3 #1 (the same root cause as a tune-up's removed rows): sample rows leave search as soon as they
        // are removed, not at the next launch (a hit opened "This row doesn't exist").
        const sampleHits = async () => ((await call(s, 'search_query', { q: 'Rewards Visa', limit: 20, reqId: 8 }))?.hits ?? []).filter((h) => h.kind === 'row').map((h) => h.title);
        const found = await waitFor(async () => ((await sampleHits()).includes('Rewards Visa') ? true : null), 10000, 'the sample account in search').catch(() => false);
        check(found, `Money: search does not find the sample account "Rewards Visa": ${JSON.stringify(await sampleHits())}`);
        if (m2.includes('Remove sample data')) {
          await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Remove sample data').click()`);
          const removed = await waitFor(async () => {
            const t = await s.exec(`return document.body.innerText`);
            return /Sample data removed\s*\n\s*([\d,]+) rows?/.exec(t)?.[1] ?? null;
          }, 15000, 'the removed toast').catch(() => null);
          check(!!removed && removed !== '0', `Money: removing sample data said ${removed} rows`);
          const stale = await sampleHits();
          check(!stale.length, `Money: search still finds removed sample rows: ${JSON.stringify(stale)}`);
        } else await escape(s);
      } else await escape(s);
    }

    // The backend refuses to detach a finance hub, in plain words, and leaves it attached and working.
    {
      const money = byApp('money-hq');
      const r = await ipc(s, 'lifeapp_detach', { instanceId: money.id });
      check(!!r.err && r.err.code === 'INVALID' && /^Money can.t be detached\. To keep its pages and databases without the app, uninstall it and keep them\.$/.test(r.err.message), `detaching Money: ${JSON.stringify(r)}`);
      const after = (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((i) => i.id === money.id);
      check(!!after && !after.detached, `Money after a refused detach: ${JSON.stringify(after && { detached: after.detached })}`);
      const ov = await ipc(s, 'finance_overview', { instanceId: money.id, month: new Date().toISOString().slice(0, 7) });
      check(!ov.err, `Money's overview after a refused detach: ${JSON.stringify(ov.err)}`);
    }

    const tasks = byApp('life-os');
    await u.route(`#/app/${tasks.id}`);
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('main [aria-label="App menu"]')`)) ? true : null), 20000, 'the Tasks header');
    await openTuneUp(s);
    await sleep(1200);
    const steps = [];
    const wizText = () => s.exec(`return document.querySelector('.la-wiz')?.innerText ?? [...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? ''`);
    const diffText = () => s.exec(`return document.querySelector('.la-diff')?.innerText ?? ''`);
    let diffs = '';
    for (let i = 0; i < 10; i++) {
      // Non-default answers, so the changes panel has updates to name: "Projects and areas", "Urgent and important".
      for (const pick of ['Projects and areas', 'Urgent and important']) {
        if ((await wizText()).includes(pick) && !diffs.includes(`[${pick}]`)) {
          const before = await diffText();
          await u.click(pick, { within: '.la-wiz', selector: 'button,[role=radio],label' }).catch((e) => check(false, `could not pick "${pick}": ${e.message}`));
          // The preview is debounced: wait for the panel to change after the pick.
          const panel = await waitFor(async () => {
            const t = await diffText();
            return t !== before && /Add|Update|Edited by you/.test(t) ? t : null;
          }, 5000, 'the changes panel').catch(diffText);
          diffs += `[${pick}] ${panel}\n`;
        }
      }
      steps.push(await wizText());
      const next = await s.exec(
        `const d=document.querySelector('.la-wiz')||[...document.querySelectorAll('[role=dialog]')].pop();const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,.emp-kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.trim()};` +
          `const b=d&&[...d.querySelectorAll('button')].filter(b=>/^(Continue|Next)/.test(own(b))&&!b.disabled).pop();if(!b)return false;b.click();return true`,
      );
      if (!next) break;
      await sleep(600);
    }
    const all = steps.join('\n');
    await u.shot('tune-up-review');
    // The changes panel names pages and databases by title: "How Tasks works", never the key "method".
    check(/Update\s*How Tasks works/.test(diffs) && !/\bmethod\b|_db\b|\bareas db\b/.test(diffs), `Tune-up changes panel: ${diffs.replace(/\s+/g, ' ').slice(0, 400)}`);
    check(/Add\s*Resources/.test(diffs), `Tune-up changes panel with "Projects and areas": ${diffs.replace(/\s+/g, ' ').slice(0, 300)}`);
    check(!/\bGTD\b|\bPARA\b|Eisenhower|Time-blocking|P1–P4/.test(all), `Tune up jargon: ${(all.match(/.{0,30}(GTD|PARA|Eisenhower|Time-blocking|P1–P4).{0,30}/) || [''])[0]}`);
    check(/Inbox and next steps/.test(all) && /Urgent and important/.test(all), 'Tune up does not offer the plain-words planning and priority choices');
    check(/\bWork\b/.test(steps[0]) && !/\n(work|health|home)\n/.test(steps[0]), `Tune up preview shows area keys: ${steps[0].slice(0, 400)}`);
    // The review gives the first ritual's time exactly as the rituals step shows it (the Clock setting's format).
    const review = steps[steps.length - 1];
    const ritualStep = steps.find((t) => /Planning rituals/.test(t) && /Daily planning/.test(t) && t !== review) ?? '';
    const onStep = (ritualStep.match(/Every weekday · (\d{1,2}:\d{2}(?:[ \u00a0\u202f][AP]M)?)/) || [])[1];
    // The review lists every ritual by its name, one per line ("Daily planning: Every weekday · 8:30 AM"; fix1 r2).
    const onReview = (review.match(/Daily planning: Every weekday · (\d{1,2}:\d{2}(?:[ \u00a0\u202f][AP]M)?)/) || [])[1];
    const norm = (t) => (t ?? '').replace(/[\u00a0\u202f]/g, ' ');
    check(!!onStep && norm(onStep) === norm(onReview), `ritual time: step "${onStep}", review "${onReview}"`);
    const missing = ['Daily planning', 'Shutdown', 'Weekly review', 'Monthly reset'].filter((n) => !new RegExp(`${n}: \\S`).test(review));
    check(!missing.length, `the review does not list the rituals ${missing.join(', ')}: ${review.replace(/\s+/g, ' ').slice(-400)}`);
    check(/Your working hours\s*\n\s*Weekdays · /.test(review), `review, working hours: ${(review.match(/Your working hours[^\n]*\n[^\n]*/) || [''])[0]}`);
    // A time never wraps away from its AM/PM: non-breaking spaces inside each time (12-hour clock here).
    const hours = (review.match(/Weekdays · ([^\n]*)/) || [])[1] ?? '';
    check(!/\d [AP]M/.test(hours) && !/\d [AP]M/.test(onReview ?? ''), `review times can wrap before AM/PM: "${hours}", "${onReview}"`);
    // Apply it: the board and the priorities it makes use plain words too.
    const applied = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button, [role=dialog] button')].find(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled);if(!b)return false;b.click();return true`);
    if (check(applied, 'no "Apply tune-up" on the review')) {
      await u.waitText('Tasks is tuned up', 30000).catch(() => check(false, 'the tune-up did not finish'));
      // fix2c fv-ee#8: one row per thing the tune-up did, naming what it added and updated, all ticked: never
      // "Comparing with what you have" followed by a bare "Comparing".
      const doneRows = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>({t:r.innerText.replace(/\\s+/g,' ').trim(),live:r.classList.contains('is-live')}))`);
      const doneLabels = doneRows.map((r) => r.t);
      check(
        doneLabels.some((t) => /^Added\b.*\bResources\b/.test(t)) &&
          doneLabels.some((t) => /^Updated\b.*\bHow Tasks works\b/.test(t)) &&
          !doneLabels.includes('Comparing') &&
          new Set(doneLabels).size === doneLabels.length &&
          !doneRows.some((r) => r.live),
        `tune-up done screen rows: ${JSON.stringify(doneRows)}`,
      );
      await u.shot('fix2c-tune-up-done');
      const pages = (await call(s, 'workspace_open', { id: ws })).pages;
      const tasksDb = pages.find((p) => p.kind === 'database' && p.appInstanceId === tasks.id && p.title === 'Tasks');
      if (check(!!tasksDb, 'no Tasks database')) {
        const schema = await call(s, 'db_get_schema', { id: tasksDb.id });
        const views = schema.views.map((v) => v.name);
        check(views.includes('Urgent and important') && !views.some((v) => /Eisenhower/.test(v)), `Tasks views: ${JSON.stringify(views)}`);
        const prio = schema.properties.find((p) => p.name === 'Priority');
        const names = (prio?.config?.options ?? []).map((o) => o.name);
        check(!names.some((n) => /^P[1-4]$/.test(n)), `priority options: ${JSON.stringify(names)}`);
      }
      const guide = pages.find((p) => p.appInstanceId === tasks.id && p.title === 'How Tasks works');
      if (check(!!guide, 'no "How Tasks works" page')) {
        const doc = JSON.stringify((await call(s, 'page_get', { id: guide.id })).doc);
        check(!/Eisenhower/.test(doc) && /Urgent and important/.test(doc), 'the Tasks guide still says "Eisenhower"');
      }
    }
    await escape(s);
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>/^(Done|Discard|Leave|Close|Cancel)/.test(b.textContent.trim())).forEach(b=>b.click())`);
    await sleep(600);

    await u.route(`#/app/${habits.id}`);
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('[aria-label="App menu"]')`)) ? true : null), 15000, 'the Habits header');
    await appMenu();
    await u.click('Uninstall', { selector: '[role=menuitem]' });
    await sleep(500);
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Uninstall').pop()?.click()`);
    const toast = await waitFor(async () => {
      const t = await s.exec(`return document.body.innerText`);
      return /Habits uninstalled/.test(t) ? t : null;
    }, 10000, 'the uninstall toast').catch(() => '');
    check(/stay in your sidebar, under “Habits”/.test(toast) && !/moved to Trash/.test(toast), `uninstall toast: ${(toast.match(/Habits uninstalled[^\n]*\n[^\n]*/) || [''])[0]}`);
    // It lands on the kept hub, which lists what the app made: not the "This app isn't set up" dead end.
    const kept = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('[data-kept-hub]')?.innerText ?? ''`);
      return /How habits stick/.test(t) && /Habit log/.test(t) ? t : null;
    }, 8000, 'the kept hub').catch(async () => s.exec(`return document.querySelector('main')?.innerText ?? ''`));
    check(/How habits stick/.test(kept) && /Habit log/.test(kept) && !/isn.t set up/.test(kept), `kept hub: ${kept.replace(/\s+/g, ' ').slice(0, 300)}`);
    check((await s.exec('return location.hash')).includes(habits.rootPageId), `after uninstalling, the route is ${await s.exec('return location.hash')}`);
    await u.shot('kept-hub');
    // A row of the kept hub opens like any page; the hub has its pages under it in the sidebar.
    await s.exec(`[...document.querySelectorAll('[data-kept-hub] button')].find(b=>/Habit log/.test(b.innerText))?.click()`);
    const opened = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('nav[aria-label="Breadcrumbs"]')?.innerText ?? ''`);
      return /Habit log/.test(t) ? t : null;
    }, 8000, 'the Habit log page').catch(() => '');
    check(/Habits/.test(opened) && /Habit log/.test(opened), `opening "Habit log" from the kept hub: "${opened.replace(/\s+/g, ' ')}"`);
    const tree = await s.exec(`const r=[...document.querySelectorAll('[role=treeitem]')].find(e=>e.getAttribute('data-id')===arguments[0]||e.querySelector('[data-id="'+arguments[0]+'"]'));return r?r.getAttribute('aria-expanded'):'missing'`, [habits.rootPageId]);
    check(tree === 'true' || tree === 'false', `the kept hub in the sidebar has no pages under it (aria-expanded ${tree})`);
    const hub = (await call(s, 'page_get_meta', { ids: [habits.rootPageId] }))[0];
    check(!!hub && !hub.deletedAt && !hub.appInstanceId, `the kept hub: ${JSON.stringify(hub && { deletedAt: hub.deletedAt, app: hub.appInstanceId })}`);
    const trash = await call(s, 'trash_list', { workspaceId: ws });
    check(!trash.some((p) => p.id === habits.rootPageId), 'the kept hub is in Trash');

    // Detaching Tasks from its app menu: the hub becomes an ordinary page listing what the app made (it used to say
    // "Your task list is missing" with a "Bring it back" button, the databases being right there).
    await u.route(`#/app/${tasks.id}`);
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('main [aria-label="App menu"]')`)) ? true : null), 15000, 'the Tasks header');
    await appMenu();
    await u.click('Detach from app…', { selector: '[role=menuitem]' });
    await sleep(400);
    const detachDlg = await dialogText(s);
    check(/Detach Tasks\?/.test(detachDlg) && /stays exactly as it is/.test(detachDlg) && /This page then lists it all/.test(detachDlg), `Detach dialog: ${detachDlg.replace(/\s+/g, ' ').slice(0, 300)}`);
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Detach').pop()?.click()`);
    const detached = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('[data-kept-hub]')?.innerText ?? ''`);
      return /detached from the app/.test(t) && /How Tasks works/.test(t) ? t : null;
    }, 10000, 'the detached Tasks hub').catch(async () => s.exec(`return document.querySelector('main')?.innerText ?? ''`));
    check(/detached from the app/.test(detached) && /How Tasks works/.test(detached) && /\bTasks\b[\s\S]*Database/.test(detached) && !/missing|Bring it back/.test(detached), `detached Tasks hub: ${detached.replace(/\s+/g, ' ').slice(0, 300)}`);
    await u.shot('detached-tasks');
    const tasksAfter = (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((i) => i.id === tasks.id);
    check(!!tasksAfter?.detached, 'Tasks is not detached after "Detach"');

    // fix1 walk-plain#13: an app added after first run joins "Your apps are ready", and the counter still counts its rows.
    await u.route('#/lifeapps/tax-organizer');
    await u.waitText('Set up Taxes', 20000);
    // A button's own words, without its keyboard hint ("Continue Enter").
    const wizButton = (label) =>
      s.exec(
        `const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,.emp-kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.replace(/\\s+/g,' ').trim()};` +
          `const b=[...document.querySelectorAll('.la-wiz button')].find(e=>!e.disabled&&own(e)===arguments[0]);if(!b)return false;b.click();return true`,
        [label],
      );
    // fix2c r1-apps-r4#2: Taxes set up for Canada builds and opens the Generic organizer the wizard promises (no US
    // pages, forms, deadlines or estimate).
    await sleep(600);
    await s.exec(`const b=document.querySelector('.la-wiz button[aria-haspopup=listbox]');b&&b.click()`);
    const picked = await waitFor(
      async () => s.exec(`const o=[...document.querySelectorAll('[role=listbox] [role=option]')].find(e=>e.textContent.trim()==='Canada');if(!o)return null;o.click();return true`),
      5000,
      'the Canada option',
    ).catch(() => false);
    check(picked, 'Taxes: no "Canada" in the country list');
    const generic = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('.la-wiz')?.innerText ?? ''`);
      return /Generic organizer: documents, deductions and deadlines you add\. No tax estimate\./.test(t) ? t : null;
    }, 5000, 'the Generic organizer note').catch(() => '');
    check(!!generic, 'Taxes: picking Canada does not say "Generic organizer"');
    // fix2c-apps r2 #2: once the preview catches up with "Canada" (it dims while it recomputes), it names no US
    // deadline and counts no reminders.
    const usPreview = /Next deadline|Apr 15|Jan 15|reminders|Deadline reminders|Estimator|Quarterly payments/;
    const firstSide = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('.la-wiz .la-wiz-side')?.innerText ?? ''`);
      return t && !usPreview.test(t) ? t : null;
    }, 8000, 'the Canada preview').catch(async () => s.exec(`return document.querySelector('.la-wiz .la-wiz-side')?.innerText ?? ''`));
    check(!usPreview.test(firstSide) && /You add them/.test(firstSide), `Taxes for Canada, first step preview: ${String(firstSide).replace(/\s+/g, ' ').slice(0, 400)}`);
    await u.shot('fix2c-tax-canada-step');
    let made = false;
    let counts = '';
    let side = '';
    const titles = [];
    for (let i = 0; i < 20 && !made; i++) {
      await sleep(450);
      const t = await s.exec(`return document.querySelector('.la-wiz .la-q-title')?.textContent.trim()||null`);
      if (t && !titles.includes(t)) titles.push(t);
      counts = (await s.exec(`return document.querySelector('.la-wiz .la-preview-counts')?.textContent.trim()||''`)) || counts;
      side = (await s.exec(`return document.querySelector('.la-wiz .la-wiz-side')?.innerText ?? ''`)) || side;
      made = await wizButton('Create Taxes');
      if (!made) await wizButton('Continue');
    }
    check(made, 'the Taxes wizard never offered "Create Taxes"');
    check(!titles.some((t) => /Filing status|income|deductions|Payments so far|prepare the return|Deadline reminders/i.test(t)), `Taxes for Canada asks US questions: ${JSON.stringify(titles)}`);
    check(counts === '3 databases · 1 dashboard', `Taxes for Canada: "What gets created" reads ${JSON.stringify(counts)} (want "3 databases · 1 dashboard")`);
    // fix2c-apps r2 #2: the preview names no US deadline ("Next deadline Apr 15") and lists no reminders it won't set.
    check(!!side && !/Next deadline|Apr 15|Jan 15|Deadline reminders|Final deadline reminders|Estimated payment reminder/.test(side), `Taxes for Canada preview: ${side.replace(/\s+/g, ' ').slice(0, 400)}`);
    await waitFor(async () => ((await call(s, 'lifeapp_instances', { workspaceId: ws })).some((i) => i.appId === 'tax-organizer') ? true : null), 60000, 'Taxes to be set up');
    await waitFor(async () => ((await u.hash()).startsWith('#/app/') ? true : null), 30000, 'the Taxes hub').catch(() => undefined);
    const taxes = (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'tax-organizer');
    const organizer = async () => {
      await u.route(`#/app/${taxes.id}`);
      return waitFor(async () => {
        const t = await s.exec(`return document.querySelector('[data-tax-organizer]') ? document.querySelector('main').innerText : ''`);
        return t && /Last year.s tax return/.test(t) ? t : null;
      }, 15000, 'the Taxes organizer').catch(async () => s.exec(`return document.querySelector('main')?.innerText ?? ''`));
    };
    const US = /US Federal|Estimated balance|Marginal rate|Standard deduction|Quarterly payments|estimated payment|W-2|1099|\bIRS\b/;
    const hubText = await organizer();
    check(/Organizer, no tax estimate/.test(hubText) && /Canada/.test(hubText) && /Last year.s tax return/.test(hubText) && !US.test(hubText), `Taxes for Canada opens: ${hubText.replace(/\s+/g, ' ').slice(0, 400)}`);
    await u.shot('fix2c-tax-canada-hub');
    // The setup's hand-off (veil and app tile) lifts off the hub: nothing is left covering it.
    const handoff = await waitFor(async () => ((await s.exec(`return document.querySelectorAll('.la-handoff, .la-handoff-tile').length`)) === 0 ? true : null), 5000, 'the hand-off to lift').catch(
      async () => s.exec(`return [...document.querySelectorAll('.la-handoff, .la-handoff-tile')].map(e=>e.className+' '+getComputedStyle(e).opacity)`),
    );
    check(handoff === true, `the setup hand-off still covers the Taxes hub: ${JSON.stringify(handoff)}`);
    const made1 = (await call(s, 'workspace_open', { id: ws })).pages.filter((p) => p.appInstanceId === taxes.id && !p.deletedAt).map((p) => p.title);
    check(!made1.some((t) => /Estimator|Quarterly payments|Preparer packet|Year-end planning|Record retention|Estimated payments/.test(t)), `Taxes for Canada made US pages: ${JSON.stringify(made1)}`);
    // r3-x-taxdeduct: the Deductions categories outside the US are generic (no State & local taxes, HSA or IRA).
    const US_ONLY_CATS = ['State & local taxes', 'HSA contribution', 'Traditional IRA contribution'];
    const dedCats = async () => {
      const id = (await call(s, 'workspace_open', { id: ws })).pages.find((p) => p.appInstanceId === taxes.id && !p.deletedAt && p.kind === 'database' && /Deductions & credits/.test(p.title))?.id;
      if (!id) return null;
      const p = (await call(s, 'db_get_schema', { id })).properties.find((x) => x.role === 'taxded.category');
      return (p?.config?.options ?? []).map((o) => o.name);
    };
    const caCats = await dedCats();
    check(!!caCats && caCats.length === 8 && !caCats.some((c) => US_ONLY_CATS.includes(c)) && caCats.includes('Charitable gifts'), `Taxes for Canada deduction categories: ${JSON.stringify(caCats)}`);
    // r1-apps-x-taxbackfill: an instance whose hub profile was never written (set up before profiles) still reads its
    // country from what setup was told.
    await call(s, 'kv_set', { ns: 'ui.tax', key: `profile:${taxes.id}`, value: null });
    await u.route('#/home');
    await waitHome(s);
    const backfilled = await organizer();
    check(/Organizer, no tax estimate/.test(backfilled) && /Canada/.test(backfilled) && !US.test(backfilled), `Taxes without its hub profile opens: ${backfilled.replace(/\s+/g, ' ').slice(0, 300)}`);
    await u.route('#/home');
    await waitHome(s);
    const gs1 = await waitFor(async () => (/\bTaxes\b/.test((await started())?.ready ?? '') ? started() : null), 10000, 'Taxes in "Your apps are ready"').catch(async () => started());
    check(/\bTaxes\b/.test(gs1?.ready ?? '') && gs1.meta === `${gs1.ticked} of ${gs1.rows}`, `Getting started after adding Taxes: ${JSON.stringify(gs1)}`);
    // fix2c r1-apps-r4#1: the line names only the apps the workspace has: not Habits (uninstalled) or Tasks (detached).
    check(!/\bHabits\b|\bTasks\b/.test(gs1?.ready ?? '') && ['Money', 'Investments', 'Spreadsheet Studio'].every((n) => (gs1?.ready ?? '').includes(n)), `"Your apps are ready" after removing Habits and detaching Tasks: ${gs1?.ready}`);
    await u.shot('home-apps-ready-later');

    // fix2c-apps r2 #1: Taxes for "Another country" names no country (never the code "OTHER") in the hub's subtitle
    // or its footer. The hub reads the country from what setup was told when it has no profile.
    const storedAnswers = await call(s, 'kv_get', { ns: 'ui.lifeapps', key: `answers:${taxes.id}` }).catch(() => null);
    await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${taxes.id}`, value: { ...(storedAnswers ?? {}), jurisdiction: { country: 'OTHER', year: 2026 } } });
    await call(s, 'kv_set', { ns: 'ui.tax', key: `profile:${taxes.id}`, value: null });
    const other = await organizer();
    check(/Organizer, no tax estimate/.test(other) && /An organizer for your tax return/.test(other) && !/\bOTHER\b/.test(other) && !US.test(other), `Taxes for another country opens: ${other.replace(/\s+/g, ' ').slice(0, 400)}`);
    await u.shot('fix2c-tax-other-hub');
    await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${taxes.id}`, value: storedAnswers });
    await call(s, 'kv_set', { ns: 'ui.tax', key: `profile:${taxes.id}`, value: null });

    // fix2c-apps r2 #3: a tune-up from the United States to Canada takes away the US records and says so first.
    const US_ANSWERS = { jurisdiction: { country: 'US', year: 2026 }, income: ['employment'] };
    const taxPages = async () => (await call(s, 'workspace_open', { id: ws })).pages.filter((p) => p.appInstanceId === taxes.id && !p.deletedAt);
    const taxDb = async (re) => (await taxPages()).find((p) => p.kind === 'database' && re.test(p.title))?.id;
    const taxReminders = async () => {
      const ids = new Set((await taxPages()).map((p) => p.id));
      return (await call(s, 'reminder_list', { from: 0, to: 8_640_000_000_000 })).filter((r) => ids.has(r.targetId));
    };
    const docTitles = async () => {
      const id = await taxDb(/Document checklist/);
      if (!id) return [];
      const title = (await call(s, 'db_get_schema', { id })).database.primaryPropId;
      const v = (r) => r.values[title];
      return (await call(s, 'db_query', { databaseId: id, window: { offset: 0, limit: 200 }, reqId: 1 })).rows.map((r) => (v(r)?.t === 'text' ? v(r).v.map((x) => x.text).join('') : ''));
    };
    const tj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: taxes.id, answers: US_ANSWERS, acceptConflicts: [], onEvent: '__CHANNEL__:4251' });
    check(!tj.err, `Taxes tune-up to the US failed: ${JSON.stringify(tj.err)}`);
    const usReady = await waitFor(async () => {
      const titles = (await taxPages()).map((p) => p.title);
      return titles.includes('Estimator') && (await taxReminders()).length && (await docTitles()).includes('W-2') ? titles : null;
    }, 30000, 'the US organizer').catch((e) => e.message);
    check(Array.isArray(usReady), `Taxes tuned up to the US: ${JSON.stringify(usReady)}`);
    const usCats = await dedCats();
    check(!!usCats && US_ONLY_CATS.every((c) => usCats.includes(c)) && usCats.length === 11, `deduction categories after the tune-up to the US: ${JSON.stringify(usCats)}`);
    // Round 3 review (r3-apps#2): a form you renamed is listed under its new name as staying when a tune-up no longer
    // makes it (the browser preview mirrors this); renamed back, it is as the app made it again and goes as before.
    {
      const docsId = await taxDb(/Document checklist/);
      const tp = docsId ? (await call(s, 'db_get_schema', { id: docsId })).database.primaryPropId : null;
      const rows = docsId ? (await call(s, 'db_query', { databaseId: docsId, window: { offset: 0, limit: 200 }, reqId: 3 })).rows : [];
      const text = (r) => (r.values[tp]?.t === 'text' ? r.values[tp].v.map((x) => x.text).join('') : '');
      const w2 = rows.find((r) => text(r) === 'W-2');
      check(!!w2, 'no W-2 row to rename in the Document checklist');
      if (w2) {
        const was = w2.values[tp];
        await call(s, 'db_rows_update', { updates: [{ id: w2.id, values: { [tp]: { t: 'text', v: [{ text: 'W-2 from Acme' }] } } }] });
        const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: taxes.id, answers: { jurisdiction: { country: 'CA', year: 2026 } } });
        const stays = (pv.stay ?? []).filter((i) => i.kind === 'row').map((i) => `${i.parentKey}:${i.title}`);
        const goes = (pv.remove ?? []).filter((i) => i.kind === 'row' && i.parentKey === 'documents').map((i) => i.title);
        check(stays.includes('documents:W-2 from Acme') && !goes.length, `a renamed W-2 on a tune-up to Canada: stays ${JSON.stringify(stays)}, goes ${JSON.stringify(goes)}`);
        await call(s, 'db_rows_update', { updates: [{ id: w2.id, values: { [tp]: was } }] });
        const pv2 = await call(s, 'lifeapp_tuneup_preview', { instanceId: taxes.id, answers: { jurisdiction: { country: 'CA', year: 2026 } } });
        check((pv2.remove ?? []).some((i) => i.kind === 'row' && i.title === 'W-2'), 'the W-2 renamed back is not taken away on a tune-up to Canada');
      }
    }
    await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${taxes.id}`, value: US_ANSWERS });
    await call(s, 'kv_set', { ns: 'ui.tax', key: `profile:${taxes.id}`, value: null });
    await u.route('#/lifeapps');
    const tuneBtn = await waitFor(async () => ((await s.exec(`return !!document.querySelector('button[aria-label="Tune up Taxes"]')`)) ? true : null), 15000, 'Tune up Taxes').catch(() => false);
    check(tuneBtn, 'no "Tune up Taxes" in the Apps gallery');
    if (tuneBtn) {
      await s.exec(`document.querySelector('button[aria-label="Tune up Taxes"]').click()`);
      await u.waitText('Where and for which year?', 10000).catch(() => check(false, 'the Taxes tune-up did not open on its country question'));
      await sleep(600);
      await s.exec(`const b=[...document.querySelectorAll('.la-wiz button[aria-haspopup=listbox]')].find(x=>x.offsetParent);b&&b.click()`);
      const canada = await waitFor(
        async () => s.exec(`const o=[...document.querySelectorAll('[role=listbox] [role=option]')].find(e=>e.textContent.trim()==='Canada');if(!o)return null;o.click();return true`),
        5000,
        'the Canada option',
      ).catch(() => false);
      check(canada, 'Taxes tune-up: no "Canada" in the country list');
      let review = '';
      let ready = false;
      for (let i = 0; i < 25 && !ready; i++) {
        await sleep(450);
        review = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)) || review;
        ready = await s.exec(`return [...document.querySelectorAll('.la-wiz button')].some(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled)`);
        if (!ready) await wizButton('Continue');
      }
      review = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)) || review;
      check(
        /To Trash\s*Estimator/.test(review) && /To Trash\s*Quarterly payments/.test(review) && /Remove\s*W-2 from Document checklist/.test(review) && /Remove\s*Deadline reminders/.test(review) && /go to the Trash, where you can restore them/.test(review),
        `Taxes tune-up to Canada: the review does not say what it takes away: ${review.replace(/\s+/g, ' ').slice(0, 600)}`,
      );
      const CHOICES = /State & local taxes, HSA contribution and Traditional IRA contribution \(choices in Deductions & credits\)/;
      check(new RegExp(`Remove\\s*${CHOICES.source}`).test(review), `Taxes tune-up to Canada: the review does not say the US-only categories go: ${review.replace(/\s+/g, ' ').slice(0, 700)}`);
      await u.shot('fix2c-tax-us-to-canada-review');
      const applied2 = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled);if(!b)return false;b.click();return true`);
      check(applied2, 'Taxes tune-up: no "Apply tune-up"');
      await u.waitText('Taxes is tuned up', 30000).catch(() => check(false, 'the Taxes tune-up to Canada did not finish'));
      const doneRows = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())`);
      check(doneRows.some((t) => /^Removed Estimator/.test(t)), `Taxes tune-up done rows: ${JSON.stringify(doneRows)}`);
      const left = await waitFor(async () => {
        const titles = (await taxPages()).map((p) => p.title);
        return !titles.includes('Estimator') && !(await taxReminders()).length ? titles : null;
      }, 20000, 'the US records to go').catch((e) => e.message);
      check(Array.isArray(left) && !left.some((t) => /Estimator|Quarterly payments|Year-end planning|Record retention|Estimated payments/.test(t)) && left.some((t) => /Deadlines/.test(t)), `after the tune-up to Canada, Taxes has: ${JSON.stringify(left)}`);
      check(!(await taxReminders()).length, `US deadline reminders left after the tune-up to Canada: ${JSON.stringify((await taxReminders()).map((r) => r.text)).slice(0, 300)}`);
      const docsAfter = await docTitles();
      check(!docsAfter.includes('W-2') && docsAfter.includes("Last year’s tax return"), `Document checklist after the tune-up to Canada: ${JSON.stringify(docsAfter)}`);
      const caCats2 = await dedCats();
      check(!!caCats2 && !caCats2.some((c) => US_ONLY_CATS.includes(c)) && caCats2.length === 8, `deduction categories after the tune-up to Canada: ${JSON.stringify(caCats2)}`);
      const deadlinesId = await taxDb(/Deadlines/);
      const dl = deadlinesId ? (await call(s, 'db_query', { databaseId: deadlinesId, window: { offset: 0, limit: 200 }, reqId: 2 })).rows.length : -1;
      check(dl === 0, `US deadline rows left after the tune-up to Canada: ${dl}`);
      await u.shot('fix2c-tax-us-to-canada-done');
      await s.keys(KEY.escape).catch(() => undefined);
      await sleep(400);

      // fix2c-apps r3 #1: the deadline rows it deleted leave search at once (a hit opened "This row doesn't exist"
      // until the next launch), in the backend and in the palette.
      const rowHits = async (q) => (await call(s, 'search_query', { q, limit: 20, reqId: 7 })).hits.filter((h) => h.kind === 'row').map((h) => h.title);
      const staleHits = await rowHits('wage statement');
      check(!staleHits.length, `search still finds deleted Taxes rows after the tune-up to Canada: ${JSON.stringify(staleHits)}`);
      // The palette, opened as a person does (Ctrl+K, type), as calendar-search-find's palette().
      const paletteItems = async (q) => {
        await s.exec(`document.activeElement?.blur?.()`);
        await s.chord([KEY.ctrl], 'k');
        const open = await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette').catch(() => false);
        if (!open) return null;
        await s.type(await s.find('.cmdk-input'), q);
        await sleep(1200);
        await waitFor(async () => ((await s.exec(`return document.querySelectorAll('.cmdk-item,.cmdk-empty').length`)) > 0 ? true : null), 4000, `results for "${q}"`).catch(() => undefined);
        return s.exec(`return [...document.querySelectorAll('.cmdk-item')].map(i=>(i.querySelector('.cmdk-title')?.innerText||i.innerText).trim())`);
      };
      const closePalette = async () => {
        await s.keys(KEY.escape);
        await sleep(300);
        if (await s.exec(`return !!document.querySelector('.cmdk-input')`)) await s.keys(KEY.escape);
        await sleep(300);
      };
      const pal = await paletteItems('wage statement');
      check(Array.isArray(pal), 'the palette did not open (Ctrl+K)');
      check(!(pal ?? []).some((t) => /Your wage statement \(W-2\)/.test(t)), `the palette still lists a deleted Taxes row: ${JSON.stringify(pal)}`);
      await u.shot('fix2c-r3-palette-after-canada');
      await closePalette();

      // fix2c-apps r3 #2: a tune-up back to the United States says it sets the deadline reminders again (they were
      // re-created but never listed), on the review and on the done screen, and sets exactly those.
      await u.route('#/lifeapps');
      const tuneBack = await waitFor(async () => ((await s.exec(`return !!document.querySelector('button[aria-label="Tune up Taxes"]')`)) ? true : null), 15000, 'Tune up Taxes').catch(() => false);
      check(tuneBack, 'no "Tune up Taxes" after the tune-up to Canada');
      if (tuneBack) {
        await s.exec(`document.querySelector('button[aria-label="Tune up Taxes"]').click()`);
        await u.waitText('Where and for which year?', 10000).catch(() => check(false, 'the Taxes tune-up back did not open on its country question'));
        await sleep(600);
        await s.exec(`const b=[...document.querySelectorAll('.la-wiz button[aria-haspopup=listbox]')].find(x=>x.offsetParent);b&&b.click()`);
        const us = await waitFor(
          async () => s.exec(`const o=[...document.querySelectorAll('[role=listbox] [role=option]')].find(e=>e.textContent.trim()==='United States');if(!o)return null;o.click();return true`),
          5000,
          'the United States option',
        ).catch(() => false);
        check(us, 'Taxes tune-up: no "United States" in the country list');
        let back = '';
        let ready = false;
        for (let i = 0; i < 25 && !ready; i++) {
          await sleep(450);
          back = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)) || back;
          ready = await s.exec(`return [...document.querySelectorAll('.la-wiz button')].some(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled)`);
          if (!ready) await wizButton('Continue');
        }
        await sleep(600);
        back = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)) || back;
        const first = Number(/Add\s*Deadline reminders \((\d+)\)/.exec(back)?.[1] ?? 0);
        const second = Number(/Add\s*Final deadline reminders \((\d+)\)/.exec(back)?.[1] ?? 0);
        check(first > 0 && second > 0 && /Add\s*Estimator/.test(back), `Taxes tune-up back to the US: the review does not list the reminders it sets: ${back.replace(/\s+/g, ' ').slice(0, 600)}`);
        const copy = await s.exec(`return document.querySelector('.la-wiz')?.innerText ?? ''`);
        check(/These changes are made on this device/.test(copy) && !/Everything below is created/.test(copy), 'the tune-up review still says "Everything below is created on this device"');
        check(new RegExp(`Add\\s*${CHOICES.source}`).test(back), `Taxes tune-up back to the US: the review does not say the US categories come back: ${back.replace(/\s+/g, ' ').slice(0, 700)}`);
        await u.shot('fix2c-r3-tax-canada-to-us-review');
        const applied3 = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled);if(!b)return false;b.click();return true`);
        check(applied3, 'Taxes tune-up back: no "Apply tune-up"');
        await u.waitText('Taxes is tuned up', 30000).catch(() => check(false, 'the Taxes tune-up back to the US did not finish'));
        const doneBack = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())`);
        check(doneBack.includes(`Added Deadline reminders (${first}) and Final deadline reminders (${second})`), `Taxes tune-up back done rows: ${JSON.stringify(doneBack)}`);
        await u.shot('fix2c-r3-tax-canada-to-us-done');
        const remBack = await waitFor(async () => {
          const n = (await taxReminders()).length;
          return n === first + second ? n : null;
        }, 15000, 'the US reminders again').catch(async () => (await taxReminders()).length);
        check(remBack === first + second, `the review said ${first} + ${second} reminders; the tune-up made ${remBack}`);
        const usCats2 = await dedCats();
        check(JSON.stringify(usCats2) === JSON.stringify(usCats), `deduction categories back in the US: ${JSON.stringify(usCats2)} (were ${JSON.stringify(usCats)})`);
        check((await rowHits('wage statement')).includes('Your wage statement (W-2) from your employer is due'), 'search does not find the deadline row the tune-up made again');
        await s.keys(KEY.escape).catch(() => undefined);
        await sleep(400);
        const palBack = await waitFor(async () => {
          const items = await paletteItems('wage statement');
          const hit = (items ?? []).some((x) => /Your wage statement \(W-2\)/.test(x));
          if (!hit) await closePalette();
          return hit ? items : null;
        }, 15000, 'the palette to list the row again').catch(() => null);
        check(!!palBack, 'the palette does not list the deadline row the tune-up made again');
        await u.shot('fix2c-r3-palette-after-us');
        await closePalette();
      }
    }

    // fix2c-apps r3 #3: Money tuned up to another budget method replaces its guide under the same title: one
    // "Replace" line, not "Add How your budget works" next to "To Trash How your budget works".
    {
      const money = (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'money-hq');
      const guides = async () => (await call(s, 'workspace_open', { id: ws })).pages.filter((p) => p.appInstanceId === money?.id && p.title === 'How your budget works' && !p.deletedAt).map((p) => p.id);
      const before = money ? await guides() : [];
      await u.route('#/lifeapps');
      const tm = await waitFor(async () => ((await s.exec(`return !!document.querySelector('button[aria-label="Tune up Money"]')`)) ? true : null), 15000, 'Tune up Money').catch(() => false);
      check(tm && before.length === 1, `Money: no "Tune up Money" (${tm}) or ${before.length} guides`);
      if (tm && before.length === 1) {
        await s.exec(`document.querySelector('button[aria-label="Tune up Money"]').click()`);
        let atMethod = false;
        for (let i = 0; i < 8 && !atMethod; i++) {
          await sleep(500);
          atMethod = await s.exec(`return !!document.querySelector('.la-wiz [role=radiogroup][aria-label="How do you want to budget?"]')`);
          if (!atMethod) await wizButton('Continue');
        }
        check(atMethod, 'Money tune-up: never reached "How do you want to budget?"');
        await s.exec(`const c=[...document.querySelectorAll('.la-wiz [role=radiogroup][aria-label="How do you want to budget?"] [role=radio]')].find(e=>/^Zero-based/.test(e.textContent.trim()));c&&c.click()`);
        const diff = await waitFor(async () => {
          const t = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)) || '';
          return /Replace\s*How your budget works/.test(t) ? t : null;
        }, 10000, 'the Replace line').catch(async () => (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)) || '');
        check(/Replace\s*How your budget works/.test(diff) && !/To Trash\s*How your budget works/.test(diff) && !/Add\s*How your budget works/.test(diff) && /Items marked Replace are made again/.test(diff), `Money method tune-up review: ${diff.replace(/\s+/g, ' ').slice(0, 400)}`);
        // Every line names something once: the categories the method changes read as "N rows in Categories", not one
        // "A page set up earlier" line each.
        const diffLines = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-diff li[data-diff-line]')].map(l=>l.innerText.replace(/\\s+/g,' ').trim())`);
        const dup = diffLines.filter((l, i) => diffLines.indexOf(l) !== i);
        check(!dup.length && diffLines.length > 0, `Money method tune-up review repeats lines: ${JSON.stringify(diffLines)}`);
        await sleep(900); // the preview's list settles (layout animation) before the picture
        await u.shot('fix2c-r3-money-method-review');
        let ready = false;
        for (let i = 0; i < 15 && !ready; i++) {
          ready = await s.exec(`return [...document.querySelectorAll('.la-wiz button')].some(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled)`);
          if (!ready) {
            await wizButton('Continue');
            await sleep(400);
          }
        }
        const appliedM = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled);if(!b)return false;b.click();return true`);
        check(appliedM, 'Money tune-up: no "Apply tune-up"');
        await u.waitText('Money is tuned up', 30000).catch(() => check(false, 'the Money tune-up did not finish'));
        const doneM = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())`);
        check(doneM.includes('Replaced How your budget works'), `Money tune-up done rows: ${JSON.stringify(doneM)}`);
        const after = await waitFor(async () => {
          const g = await guides();
          return g.length === 1 && g[0] !== before[0] ? g : null;
        }, 15000, 'the new guide').catch(async () => guides());
        check(after.length === 1 && after[0] !== before[0], `Money guides after the tune-up: ${JSON.stringify({ before, after })}`);
        await u.shot('fix2c-r3-money-method-done');
        await s.keys(KEY.escape).catch(() => undefined);
        await sleep(400);
      }
    }

    // Apps round 3 review #2: a scheduled bill nobody touched is still as Money made it once upkeep has filled its
    // calculated "Next date", so a tune-up that drops it removes it with its reminders, never "Stays … because you
    // changed them or other items use them" (the row fingerprint leaves calculated cells out).
    {
      const money = (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'money-hq');
      const stored = money ? await call(s, 'kv_get', { ns: 'ui.lifeapps', key: `answers:${money.id}` }) : null;
      check(!!money && !!stored, `Money: no setup answers to tune up from (instance ${!!money}, answers ${!!stored})`);
      const recId = money ? (await call(s, 'workspace_open', { id: ws })).pages.find((p) => p.appInstanceId === money.id && p.kind === 'database' && p.title === 'Recurring' && !p.deletedAt)?.id : null;
      if (money && stored && recId) {
        const bill = { name: 'Phone plan', amount: 40, schedule: 'FREQ=MONTHLY;BYMONTHDAY=1', autopay: false, account: '' };
        const base = { ...stored, bills: (Array.isArray(stored.bills) ? stored.bills : []).filter((b) => b?.name !== bill.name) };
        const sc = await call(s, 'db_get_schema', { id: recId });
        const next = sc.properties.find((p) => p.role === 'rec.next')?.id;
        const tp = sc.database.primaryPropId;
        const recRows = async () => (await call(s, 'db_query', { databaseId: recId, window: { offset: 0, limit: 300 }, reqId: 7 })).rows.map((r) => ({ r, title: r.values[tp]?.t === 'text' ? r.values[tp].v.map((x) => x.text).join('') : '' }));
        const aj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: money.id, answers: { ...base, bills: [...base.bills, bill] }, acceptConflicts: [], onEvent: '__CHANNEL__:4261' });
        check(!aj.err, `Money tune-up adding a scheduled bill failed: ${JSON.stringify(aj.err)}`);
        const filled = await waitFor(async () => {
          const row = (await recRows()).find((x) => x.title === bill.name)?.r;
          return row && next && row.values[next]?.t === 'computed' ? row : null;
        }, 20000, 'the bill and its next date').catch(() => null);
        check(!!filled, 'Money: the tune-up made no "Phone plan" bill, or upkeep never filled its next date');
        const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: money.id, answers: base });
        const rowsOf = (l) => (l ?? []).filter((i) => i.kind === 'row').map((i) => `${i.parentKey}:${i.title}`);
        check(rowsOf(pv.remove).includes('recurring:Phone plan') && !rowsOf(pv.stay).includes('recurring:Phone plan'), `a scheduled bill nobody touched, dropped: remove ${JSON.stringify(rowsOf(pv.remove))}, stay ${JSON.stringify(rowsOf(pv.stay))}`);
        const bj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: money.id, answers: base, acceptConflicts: [], onEvent: '__CHANNEL__:4262' });
        check(!bj.err, `Money tune-up dropping the bill failed: ${JSON.stringify(bj.err)}`);
        const gone = await waitFor(async () => ((await recRows()).every((x) => x.title !== bill.name) ? true : null), 20000, 'the bill to go').catch(() => false);
        check(gone, 'Money: the dropped scheduled bill is still in Recurring');
      } else check(false, `Money: no Recurring database (${recId})`);
    }

    // Apps round 4 (r4-apps#2): a tune-up that changes only a value of a row the answers made (a bill's amount) lists
    // that row by key, the review says "A row in Recurring", Apply writes the new amount and the done screen says it
    // updated it; a row you changed since is a conflict that Apply keeps. The browser preview does the same
    // (src/features/lifeapps/tuneup.mock.test.ts "your answers, as desktop writes them").
    {
      const money = (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'money-hq');
      const stored = money ? await call(s, 'kv_get', { ns: 'ui.lifeapps', key: `answers:${money.id}` }) : null;
      const recId = money ? (await call(s, 'workspace_open', { id: ws })).pages.find((p) => p.appInstanceId === money.id && p.kind === 'database' && p.title === 'Recurring' && !p.deletedAt)?.id : null;
      check(!!money && !!stored && !!recId, `Money: nothing to tune up (instance ${!!money}, answers ${!!stored}, Recurring ${!!recId})`);
      if (money && stored && recId) {
        const bill = { name: 'Gym membership', amount: 40, schedule: 'FREQ=MONTHLY;BYMONTHDAY=1', autopay: false, account: '' };
        const base = { ...stored, bills: (Array.isArray(stored.bills) ? stored.bills : []).filter((b) => b?.name !== bill.name) };
        const withBill = (amount) => ({ ...base, bills: [...base.bills, { ...bill, amount }] });
        const sc = await call(s, 'db_get_schema', { id: recId });
        const amountProp = sc.properties.find((p) => p.role === 'rec.amount')?.id;
        const tp = sc.database.primaryPropId;
        const amountOf = async () => {
          const rows = (await call(s, 'db_query', { databaseId: recId, window: { offset: 0, limit: 300 }, reqId: 8 })).rows;
          const row = rows.find((r) => r.values[tp]?.t === 'text' && r.values[tp].v.map((x) => x.text).join('') === bill.name);
          return row ? { id: row.id, amount: row.values[amountProp]?.t === 'money' ? Number(row.values[amountProp].v) : null } : null;
        };
        const keysOf = (d) => (d.update ?? []).map((x) => `${x.key}${x.conflict ? ' (conflict)' : ''}`);
        const aj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: money.id, answers: withBill(40), acceptConflicts: [], onEvent: '__CHANNEL__:4263' });
        check(!aj.err, `Money tune-up adding a bill failed: ${JSON.stringify(aj.err)}`);
        const made = await waitFor(async () => ((await amountOf())?.amount === 40 ? true : null), 20000, 'the bill').catch(() => false);
        check(made, 'Money: the tune-up made no "Gym membership" bill of 40');
        const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: money.id, answers: withBill(45) });
        check(JSON.stringify(keysOf(pv)) === JSON.stringify(['recurring.row:bill:Gym membership']) && !pv.add.length && !(pv.remove ?? []).length, `a bill's amount 40 to 45: update ${JSON.stringify(keysOf(pv))}, add ${pv.add.length}, remove ${(pv.remove ?? []).length}`);
        // The wizard: what the review lists, what Apply writes and what the done screen says.
        await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${money.id}`, value: withBill(45) });
        await u.route('#/lifeapps');
        const tune = await waitFor(async () => ((await s.exec(`return !!document.querySelector('button[aria-label="Tune up Money"]')`)) ? true : null), 15000, 'Tune up Money').catch(() => false);
        check(tune, 'no "Tune up Money" in the Apps gallery');
        if (tune) {
          await s.exec(`document.querySelector('button[aria-label="Tune up Money"]').click()`);
          let ready = false;
          for (let i = 0; i < 30 && !ready; i++) {
            await sleep(450);
            ready = await s.exec(`return [...document.querySelectorAll('.la-wiz button')].some(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled)`);
            if (!ready) await wizButton('Continue');
          }
          await sleep(900);
          const review = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)).replace(/\s+/g, ' ').trim();
          check(/Update A row in Recurring/.test(review) && !/Kept|Stays|Remove|Add /.test(review), `Money tune-up of a bill's amount: the review says ${review.slice(0, 300)}`);
          await u.shot('r4-value-review');
          const go = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>/^Apply tune-up/.test(b.textContent.trim())&&!b.disabled);if(!b)return false;b.click();return true`);
          check(go, 'Money tune-up: no "Apply tune-up"');
          await u.waitText('Money is tuned up', 30000).catch(() => check(false, 'the Money tune-up of a bill did not finish'));
          const doneRows = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>r.innerText.replace(/\\s+/g,' ').trim())`);
          check(doneRows.includes('Updated a row in Recurring'), `Money tune-up of a bill's amount, done rows: ${JSON.stringify(doneRows)}`);
          await u.shot('r4-value-done');
          await s.keys(KEY.escape).catch(() => undefined);
          await sleep(400);
        }
        const now = await waitFor(async () => ((await amountOf())?.amount === 45 ? true : null), 15000, 'the new amount').catch(() => false);
        check(now, `Money: the bill's amount after the tune-up is ${JSON.stringify(await amountOf())}, not 45`);
        // A bill you changed: listed as a conflict, kept on Apply.
        const row = await amountOf();
        if (row && amountProp) await call(s, 'db_rows_update', { updates: [{ id: row.id, values: { [amountProp]: { t: 'money', v: '47.00', cur: 'USD' } } }] });
        const pv2 = await call(s, 'lifeapp_tuneup_preview', { instanceId: money.id, answers: withBill(50) });
        check(JSON.stringify(keysOf(pv2)) === JSON.stringify(['recurring.row:bill:Gym membership (conflict)']), `a bill you changed, its amount tuned to 50: update ${JSON.stringify(keysOf(pv2))}`);
        const cj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: money.id, answers: withBill(50), acceptConflicts: [], onEvent: '__CHANNEL__:4264' });
        check(!cj.err, `Money tune-up over an edited bill failed: ${JSON.stringify(cj.err)}`);
        await sleep(1500);
        check((await amountOf())?.amount === 47, `Money: a bill you changed was overwritten by a tune-up: ${JSON.stringify(await amountOf())}`);
        await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${money.id}`, value: withBill(50) });

        // Apps round 4 review (D2): the conflict left unticked is offered again by the same answers (Rust keeps what it
        // last wrote to the row), and accepting it then writes the answers' amount; nothing is left to list after.
        const pv3 = await call(s, 'lifeapp_tuneup_preview', { instanceId: money.id, answers: withBill(50) });
        check(JSON.stringify(keysOf(pv3)) === JSON.stringify(['recurring.row:bill:Gym membership (conflict)']), `a declined conflict, the same answers again: update ${JSON.stringify(keysOf(pv3))}`);
        const dj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: money.id, answers: withBill(50), acceptConflicts: ['recurring.row:bill:Gym membership'], onEvent: '__CHANNEL__:4265' });
        check(!dj.err, `Money tune-up accepting the conflict failed: ${JSON.stringify(dj.err)}`);
        const accepted = await waitFor(async () => ((await amountOf())?.amount === 50 ? true : null), 15000, 'the accepted amount').catch(() => false);
        check(accepted, `Money: the accepted conflict did not write 50: ${JSON.stringify(await amountOf())}`);
        const pv4 = await call(s, 'lifeapp_tuneup_preview', { instanceId: money.id, answers: withBill(50) });
        check(!keysOf(pv4).some((k) => k.includes('Gym membership')), `after accepting, the bill is still listed: ${JSON.stringify(keysOf(pv4))}`);

        // Apps round 4 review (D1): the bills' reminder days move each bill's reminder: the review lists
        // `reminder:bill_reminders:<its place>` next to the row, reads "Bill reminders", and Apply sets it N days before.
        const gymRem = async () => (await call(s, 'reminder_list', { from: Date.now() - 86400000, to: Date.now() + 400 * 86400000 })).filter((r) => /^Gym membership is due/.test(r.text ?? '') && !r.fired).map((r) => r.text);
        const was = withBill(50);
        const days = Number(was.rituals?.billDays ?? 3);
        const nd = days === 5 ? 4 : 5;
        const remBefore = await gymRem();
        check(remBefore.length === 1 && remBefore[0] === `Gym membership is due in ${days} days`, `the bill's reminder before the tune-up: ${JSON.stringify(remBefore)} (reminder days ${days})`);
        const moved = { ...was, rituals: { ...(was.rituals ?? {}), billDays: nd } };
        const pv5 = await call(s, 'lifeapp_tuneup_preview', { instanceId: money.id, answers: moved });
        const remKey = `reminder:bill_reminders:${was.bills.length - 1}`;
        check(keysOf(pv5).includes(remKey) && keysOf(pv5).includes('recurring.row:bill:Gym membership'), `reminder days ${days} to ${nd}: update ${JSON.stringify(keysOf(pv5))}, wanted ${remKey}`);
        const ej = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: money.id, answers: moved, acceptConflicts: [], onEvent: '__CHANNEL__:4266' });
        check(!ej.err, `Money tune-up of the reminder days failed: ${JSON.stringify(ej.err)}`);
        const remAfter = await waitFor(async () => {
          const r = await gymRem();
          return r.length === 1 && r[0] === `Gym membership is due in ${nd} days` ? r : null;
        }, 15000, 'the moved reminder').catch(async () => gymRem());
        check(remAfter.length === 1 && remAfter[0] === `Gym membership is due in ${nd} days`, `the bill's reminder after reminder days ${days} to ${nd}: ${JSON.stringify(remAfter)}`);
        check(!keysOf(await call(s, 'lifeapp_tuneup_preview', { instanceId: money.id, answers: moved })).some((k) => k.startsWith('reminder:')), 'the moved reminder is listed again by the same answers');
        await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${money.id}`, value: moved });
      }
    }

    // Apps round 4 review (D3): Habits set up with sample data makes the sample habits (Floss, "Read 20 min") as
    // sample rows of their own, started 40 days ago, next to yours, which start today with your targets; the sample
    // check-ins are desktop's (Floss 40, Read 8, your Walk 25), and "Remove sample data" leaves exactly your habits.
    // The browser preview matches it (tuneup.mock.test.ts "as desktop (apps round 4 review)").
    {
      const hws = (await call(s, 'workspace_create', { name: 'Habits sample' })).id;
      const pick = [
        { name: 'Walk 8k steps', type: 'count', schedule: 'daily', target: 9000, unit: 'steps' },
        { name: 'Meditate', type: 'duration', schedule: 'daily', target: 10, unit: 'min' },
      ];
      const hj = await ipc(s, 'lifeapp_install', { appId: 'habits', answers: { pick }, mode: 'quick', disabledKeys: [], workspaceId: hws, sampleData: true, onEvent: '__CHANNEL__:4267' });
      check(!hj.err, `Habits with sample data failed to set up: ${JSON.stringify(hj.err)}`);
      const dbOf = async (inst, title) => (await call(s, 'workspace_open', { id: hws })).pages.find((p) => p.appInstanceId === inst && p.kind === 'database' && p.title === title && !p.deletedAt)?.id;
      const habits = await waitFor(async () => (await call(s, 'lifeapp_instances', { workspaceId: hws })).find((i) => i.appId === 'habits') ?? null, 30000, 'Habits').catch(() => null);
      const hId = habits ? await waitFor(async () => (await dbOf(habits.id, 'Habits')) ?? null, 30000, 'the Habits database').catch(() => null) : null;
      const lId = habits ? await waitFor(async () => (await dbOf(habits.id, 'Habit log')) ?? null, 30000, 'the Habit log').catch(() => null) : null;
      check(!!habits && !!hId && !!lId, `Habits with sample data: instance ${!!habits}, Habits ${!!hId}, log ${!!lId}`);
      if (habits && hId && lId) {
        const hs = await call(s, 'db_get_schema', { id: hId });
        const started = hs.properties.find((p) => p.name === 'Started')?.id;
        const target = hs.properties.find((p) => p.name === 'Target')?.id;
        const rowsNow = async () => (await call(s, 'db_query', { databaseId: hId, window: { offset: 0, limit: 100 }, reqId: 9 })).rows.map((r) => {
          const t = r.values[hs.database.primaryPropId];
          return { id: r.id, name: t?.t === 'text' ? t.v.map((x) => x.text).join('') : '', sample: !!r.sample, started: r.values[started]?.v?.start ?? null, target: r.values[target]?.v ?? null };
        }).sort((a, b) => a.name.localeCompare(b.name));
        const all = await waitFor(async () => {
          const r = await rowsNow();
          return r.length >= 4 ? r : null;
        }, 30000, 'the habits').catch(async () => rowsNow());
        const shape = all.map((r) => `${r.name}:${r.sample ? 'sample' : 'yours'}:${r.target ?? ''}`);
        check(JSON.stringify(shape) === JSON.stringify(['Floss:sample:', 'Meditate:yours:10', 'Read 20 min:sample:20', 'Walk 8k steps:yours:9000']), `Habits with sample data, the habits: ${JSON.stringify(shape)}`);
        const yours = all.filter((r) => !r.sample);
        const theirs = all.filter((r) => r.sample);
        const daysApart = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
        check(yours.length === 2 && yours[0].started && yours.every((r) => r.started === yours[0].started) && theirs.every((r) => r.started && daysApart(yours[0].started, r.started) === 40), `Habits with sample data, started: ${JSON.stringify(all.map((r) => [r.name, r.started]))}`);
        const ls = await call(s, 'db_get_schema', { id: lId });
        const rel = ls.properties.find((p) => p.name === 'Habit')?.id;
        const byId = new Map(all.map((r) => [r.id, r.sample ? `${r.name} (sample habit)` : r.name]));
        const counts = {};
        for (const r of (await call(s, 'db_query', { databaseId: lId, window: { offset: 0, limit: 500 }, reqId: 10 })).rows) {
          const k = `${byId.get(r.values[rel]?.v?.[0]) ?? '?'}${r.sample ? '' : ' (yours)'}`;
          counts[k] = (counts[k] ?? 0) + 1;
        }
        check(JSON.stringify(counts, Object.keys(counts).sort()) === JSON.stringify({ 'Floss (sample habit)': 40, 'Read 20 min (sample habit)': 8, 'Walk 8k steps': 25 }), `Habits with sample data, check-ins: ${JSON.stringify(counts)}`);
        const same = await call(s, 'lifeapp_tuneup_preview', { instanceId: habits.id, answers: { pick } });
        check(!(same.update ?? []).length && !(same.add ?? []).length, `Habits with sample data, a tune-up from the same answers: ${JSON.stringify({ update: same.update, add: same.add })}`);
        await call(s, 'lifeapp_sample_data', { instanceId: habits.id, on: false });
        const left = await waitFor(async () => {
          const r = await rowsNow();
          return r.length === 2 ? r : null;
        }, 15000, 'the sample habits to go').catch(async () => rowsNow());
        check(JSON.stringify(left.map((r) => `${r.name}:${r.sample}:${r.started === yours[0].started}`)) === JSON.stringify(['Meditate:false:true', 'Walk 8k steps:false:true']), `Habits after "Remove sample data": ${JSON.stringify(left)}`);
      }
    }

    // Apps round 4 review r3: a tune-up lists exactly the pages whose text your answers fill, and Apply rewrites them
    // (the old text kept as a "Before tune-up" version). A Tasks ritual's time or rule lists only its reminder, since no
    // page names the time; the way of prioritising rewrites "How Tasks works"; the Habits identity line is on the
    // dashboard, not the weekly review, and the streak rule is in "How habits stick". The browser preview does the same
    // (tuneup.mock.test.ts "pages a tune-up rewrites, as desktop").
    {
      const pws = (await call(s, 'workspace_create', { name: 'Tune-up pages' })).id;
      const docText = (n) => (!n ? '' : n.type === 'text' ? n.text ?? '' : (n.content ?? []).map(docText).join(' '));
      const pageText = async (id) => docText((await call(s, 'page_get', { id })).doc);
      const versionsOf = async (id) => (await call(s, 'version_list', { targetId: id, targetKind: 'page_doc' })).length;
      const updKeys = (d) => JSON.stringify((d.update ?? []).map((x) => `${x.key}[${(x.fields ?? []).join('+')}]${x.conflict ? ' (conflict)' : ''}`).sort());
      const pageOf = async (inst, title) =>
        (await call(s, 'workspace_open', { id: pws })).pages.find((p) => p.appInstanceId === inst && p.kind !== 'database' && p.title === title && !p.deletedAt)?.id ?? null;
      const setUp = async (appId, answers, ch) => {
        const j = await ipc(s, 'lifeapp_install', { appId, answers, mode: 'quick', disabledKeys: [], workspaceId: pws, sampleData: false, onEvent: `__CHANNEL__:${ch}` });
        check(!j.err, `${appId} failed to set up: ${JSON.stringify(j.err)}`);
        return waitFor(async () => (await call(s, 'lifeapp_instances', { workspaceId: pws })).find((i) => i.appId === appId) ?? null, 30000, appId).catch(() => null);
      };
      const pagesOf = async (inst, titles) => (inst ? Promise.all(titles.map((t) => waitFor(() => pageOf(inst.id, t), 30000, t).catch(() => null))) : titles.map(() => null));
      const rewrite = async (inst, answers, ch, id, needle) => {
        const j = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: inst.id, answers, acceptConflicts: [], onEvent: `__CHANNEL__:${ch}` });
        check(!j.err, `${inst.appId} tune-up failed: ${JSON.stringify(j.err)}`);
        return waitFor(async () => ((await pageText(id)).includes(needle) ? true : null), 20000, needle).catch(() => false);
      };

      const rituals = {
        daily: { rrule: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', time: '08:30' },
        shutdown: { rrule: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', time: '17:30' },
        weekly: { rrule: 'FREQ=WEEKLY;BYDAY=FR', time: '16:00' },
        monthly: { rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', time: '09:00' },
      };
      const t0 = { style: 'simple', areas: ['work', 'health'], priority: 'p1_p4', rituals };
      const tasks = await setUp('life-os', t0, 4268);
      const [tWeekly, tGuide] = await pagesOf(tasks, ['Weekly review', 'How Tasks works']);
      check(!!tasks && !!tWeekly && !!tGuide, `Tasks: instance ${!!tasks}, Weekly review ${!!tWeekly}, How Tasks works ${!!tGuide}`);
      if (tasks && tWeekly && tGuide) {
        const wt = await pageText(tWeekly);
        check(!/Friday|4:00/.test(wt), `the Tasks weekly review names the ritual time: ${wt.slice(0, 200)}`);
        const time = await call(s, 'lifeapp_tuneup_preview', { instanceId: tasks.id, answers: { ...t0, rituals: { ...rituals, daily: { ...rituals.daily, time: '07:30' } } } });
        check(updKeys(time) === '["reminder:daily_plan[fireAt]"]', `Tasks, a ritual's time lists: ${updKeys(time)}`);
        const rule = await call(s, 'lifeapp_tuneup_preview', { instanceId: tasks.id, answers: { ...t0, rituals: { ...rituals, weekly: { rrule: 'FREQ=WEEKLY;BYDAY=SU', time: '16:00' } } } });
        check(updKeys(rule) === '["reminder:weekly_ritual[fireAt]"]', `Tasks, a ritual's rule lists: ${updKeys(rule)}`);
        const top3 = { ...t0, priority: 'top3' };
        const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: tasks.id, answers: top3 });
        check(updKeys(pv) === '["method[content]"]', `Tasks, the way of prioritising lists: ${updKeys(pv)}`);
        check(await rewrite(tasks, top3, 4269, tGuide, 'Top 3 per day'), 'Tasks: Apply left "How Tasks works" without "Top 3 per day"');
        check((await versionsOf(tGuide)) === 1, `Tasks: "How Tasks works" versions after the tune-up: ${await versionsOf(tGuide)}`);
        const again = await call(s, 'lifeapp_tuneup_preview', { instanceId: tasks.id, answers: top3 });
        check(updKeys(again) === '[]', `Tasks, the same answers again list: ${updKeys(again)}`);
      }

      const h0 = { pick: [{ name: 'Journal', type: 'yes_no', schedule: 'daily' }], identity: 'a calm person', grace: 'never_miss_twice', review: true };
      const habits = await setUp('habits', h0, 4270);
      const [hHub, hWeekly, hGuide] = await pagesOf(habits, ['Habits', 'Weekly habit review', 'How habits stick']);
      check(!!habits && !!hHub && !!hWeekly && !!hGuide, `Habits: instance ${!!habits}, dashboard ${!!hHub}, weekly ${!!hWeekly}, guide ${!!hGuide}`);
      if (habits && hHub && hWeekly && hGuide) {
        check((await pageText(hHub)).includes('someone who a calm person'), 'Habits: the identity line is not on the dashboard');
        check(!(await pageText(hWeekly)).includes('becoming'), 'Habits: the weekly review carries the identity line');
        const h1 = { ...h0, identity: 'a reader' };
        const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: habits.id, answers: h1 });
        check(updKeys(pv) === '["dashboard[content]"]', `Habits, the identity lists: ${updKeys(pv)}`);
        const strict = await call(s, 'lifeapp_tuneup_preview', { instanceId: habits.id, answers: { ...h0, grace: 'strict' } });
        check(updKeys(strict) === '["guide[content]"]', `Habits, the streak rule lists: ${updKeys(strict)}`);
        check(await rewrite(habits, h1, 4271, hHub, 'someone who a reader'), 'Habits: Apply left the dashboard without the new identity line');
        check((await versionsOf(hHub)) === 1, `Habits: dashboard versions after the tune-up: ${await versionsOf(hHub)}`);
        const again = await call(s, 'lifeapp_tuneup_preview', { instanceId: habits.id, answers: h1 });
        check(updKeys(again) === '[]', `Habits, the same answers again list: ${updKeys(again)}`);
      }
    }

    // Apps round 5 (r5-apps-today): what the app fills with "today" (a habit's Started, a bill's or paycheck's schedule
    // start, the reminders' first days) is the day it made it. Set up with the Settings zone on Pago Pago and tuned up
    // with it on Kiritimati (always a later day there), the same answers list nothing, Apply changes nothing, and the
    // Tune up review says there is nothing to change. The browser preview does the same (tuneupLaterDay.mock.test.ts).
    {
      const zone0 = (await call(s, 'settings_get', {}))?.vault?.timezone;
      const dayIn = (z) => s.exec(`return new Intl.DateTimeFormat('en-CA',{timeZone:arguments[0],year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())`, [z]);
      await call(s, 'settings_set_vault', { patch: { timezone: 'Pacific/Pago_Pago' } });
      const setDay = await dayIn('Pacific/Pago_Pago');
      const lws = (await call(s, 'workspace_create', { name: 'Later day' })).id;
      const pick = [
        { name: 'Walk 8k steps', type: 'count', schedule: 'daily', target: 8000, unit: 'steps', twoMinute: 'Walk around the block', reminder: '07:00' },
        { name: 'Floss', type: 'yes_no', schedule: 'daily', twoMinute: 'One tooth' },
      ];
      const moneyAnswers = {
        bills: [{ name: 'Phone', amount: 40, schedule: 'FREQ=MONTHLY;BYMONTHDAY=20', autopay: false, account: '' }],
        income: { items: [{ name: 'Salary', amount: 2000, frequency: 'biweekly', net: true }] },
        rituals: { billDays: 3 },
      };
      const setUpIn = async (wsId, appId, answers, ch) => {
        const j = await ipc(s, 'lifeapp_install', { appId, answers, mode: 'quick', disabledKeys: [], workspaceId: wsId, sampleData: false, onEvent: `__CHANNEL__:${ch}` });
        check(!j.err, `${appId} failed to set up: ${JSON.stringify(j.err)}`);
        return waitFor(async () => (await call(s, 'lifeapp_instances', { workspaceId: wsId })).find((i) => i.appId === appId) ?? null, 30000, appId).catch(() => null);
      };
      // Habits in the main workspace (removed earlier in this spec), so the gallery offers "Tune up Habits".
      const apps = [
        ['habits', await setUpIn(ws, 'habits', { pick }, 4272), { pick }],
        ['money-hq', await setUpIn(lws, 'money-hq', moneyAnswers, 4273), moneyAnswers],
        ['portfolio', await setUpIn(lws, 'portfolio', {}, 4274), {}],
        ['life-os', await setUpIn(lws, 'life-os', {}, 4275), {}],
      ];
      const [hInst, mInst] = [apps[0][1], apps[1][1]];
      check(apps.every(([, i]) => !!i), `later day: set up ${JSON.stringify(apps.map(([a, i]) => [a, !!i]))}`);
      const column = async (wsId, inst, title, prop) => {
        const db = await waitFor(async () => (await call(s, 'workspace_open', { id: wsId })).pages.find((p) => p.appInstanceId === inst.id && p.kind === 'database' && p.title === title && !p.deletedAt)?.id ?? null, 30000, title).catch(() => null);
        if (!db) return [];
        const sc = await call(s, 'db_get_schema', { id: db });
        const pid = sc.properties.find((p) => p.name === prop)?.id;
        const rows = (await call(s, 'db_query', { databaseId: db, window: { offset: 0, limit: 200 }, reqId: 11 })).rows;
        return rows
          .map((r) => {
            const t = r.values[sc.database.primaryPropId];
            const v = r.values[pid];
            const cell = v?.t === 'date' ? v.v?.start ?? '' : v?.t === 'recurrence' ? `${v.v?.rrule}@${v.v?.dtstart}` : v?.t === 'number' ? String(v.v) : '';
            return `${t?.t === 'text' ? t.v.map((x) => x.text).join('') : ''}=${cell}`;
          })
          .sort();
      };
      if (hInst && mInst) {
        const started0 = await column(ws, hInst, 'Habits', 'Started');
        const schedule0 = await column(lws, mInst, 'Recurring', 'Schedule');
        check(JSON.stringify(started0) === JSON.stringify([`Floss=${setDay}`, `Walk 8k steps=${setDay}`]), `later day: Started at setup ${JSON.stringify(started0)} (day ${setDay})`);
        check(schedule0.includes(`Phone=FREQ=MONTHLY;BYMONTHDAY=20@${setDay}`), `later day: the bill's schedule at setup ${JSON.stringify(schedule0)}`);
        await call(s, 'settings_set_vault', { patch: { timezone: 'Pacific/Kiritimati' } });
        const laterDay = await dayIn('Pacific/Kiritimati');
        check(laterDay > setDay, `Kiritimati is not on a later day: ${laterDay} vs ${setDay}`);
        const listed = (d) => [...(d.update ?? []).map((x) => `update ${x.key}${x.conflict ? ' (conflict)' : ''}`), ...(d.add ?? []).map((x) => `add ${x.key}`), ...(d.remove ?? []).map((x) => `remove ${x.key}`)];
        const settle = async (job) => waitFor(async () => ((await call(s, 'job_list', {})).some((j) => j.jobId === job?.ok?.jobId) ? null : true), 30000, 'the tune-up').catch(() => false);
        let ch = 4276;
        for (const [appId, inst, answers] of apps) {
          if (!inst) continue;
          const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: inst.id, answers });
          check(!listed(pv).length, `later day, ${appId} with the same answers lists ${JSON.stringify(listed(pv))}`);
          const j = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: inst.id, answers, acceptConflicts: [], onEvent: `__CHANNEL__:${ch++}` });
          check(!j.err, `later day, ${appId} tune-up failed: ${JSON.stringify(j.err)}`);
          await settle(j);
          const again = await call(s, 'lifeapp_tuneup_preview', { instanceId: inst.id, answers });
          check(!listed(again).length, `later day, ${appId} after applying lists ${JSON.stringify(listed(again))}`);
        }
        check(JSON.stringify(await column(ws, hInst, 'Habits', 'Started')) === JSON.stringify(started0), `later day: a tune-up re-stamped Started: ${JSON.stringify(await column(ws, hInst, 'Habits', 'Started'))}`);
        check(JSON.stringify(await column(lws, mInst, 'Recurring', 'Schedule')) === JSON.stringify(schedule0), `later day: a tune-up re-stamped a schedule: ${JSON.stringify(await column(lws, mInst, 'Recurring', 'Schedule'))}`);

        // The Tune up review in the app says so too.
        await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${hInst.id}`, value: { pick } });
        // Habits was set up over IPC, outside the window's store: the gallery reads what is set up when it opens, so
        // leave it first (the spec was already on #/lifeapps) and come back.
        await u.route('#/home');
        await u.route('#/lifeapps');
        const tune = await waitFor(async () => ((await s.exec(`return !!document.querySelector('button[aria-label="Tune up Habits"]')`)) ? true : null), 15000, 'Tune up Habits').catch(() => false);
        check(tune, 'later day: no "Tune up Habits" in the Apps gallery');
        if (tune) {
          await s.exec(`document.querySelector('button[aria-label="Tune up Habits"]').click()`);
          let review = '';
          for (let i = 0; i < 30 && !review; i++) {
            await sleep(450);
            review = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)).replace(/\s+/g, ' ').trim();
            if (!review) await wizButton('Continue');
          }
          await sleep(900);
          review = (await s.exec(`return document.querySelector('.la-wiz .la-diff')?.innerText ?? ''`)).replace(/\s+/g, ' ').trim();
          check(/No changes yet/.test(review) && !/\b(Update|Add|Remove|Edited by you|To Trash)\b/.test(review.replace(/^Tune-up changes/, '')), `later day, the Habits Tune up review says: ${review.slice(0, 300)}`);
          await u.shot('r5-later-day-review');
          await s.keys(KEY.escape).catch(() => undefined);
          await sleep(400);
        }

        // A later change lists only what it changes, and keeps the day the habit started.
        const pick2 = [{ ...pick[0], target: 9000 }, pick[1]];
        const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: hInst.id, answers: { pick: pick2 } });
        check(JSON.stringify(listed(pv)) === JSON.stringify(['update habits.row:Walk 8k steps']), `later day, a target change lists ${JSON.stringify(listed(pv))}`);
        const tj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: hInst.id, answers: { pick: pick2 }, acceptConflicts: [], onEvent: `__CHANNEL__:${ch++}` });
        check(!tj.err, `later day, the target tune-up failed: ${JSON.stringify(tj.err)}`);
        await settle(tj);
        check(JSON.stringify(await column(ws, hInst, 'Habits', 'Started')) === JSON.stringify(started0), `later day: the target change re-stamped Started: ${JSON.stringify(await column(ws, hInst, 'Habits', 'Started'))}`);
        check((await column(ws, hInst, 'Habits', 'Target')).includes('Walk 8k steps=9000'), `later day: the new target was not written: ${JSON.stringify(await column(ws, hInst, 'Habits', 'Target'))}`);
        await call(s, 'kv_set', { ns: 'ui.lifeapps', key: `answers:${hInst.id}`, value: { pick: pick2 } });
      }
      await call(s, 'settings_set_vault', { patch: { timezone: zone0 ?? 'UTC' } });
    }

    await currencyChecks(s, u, check, 'plain', 4300);
    await ledgerCurrencyChecks(s, u, check, 'plain', 4320, (await call(s, 'workspace_create', { name: 'Ledger currency plain' })).id, false);

    const errs = (await u.errors()).filter((e) => !/ResizeObserver/.test(e));
    check(!errs.length, `console errors: ${errs.join(' | ').slice(0, 500)}`);
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('fail').catch(() => undefined);
  } finally {
    await endSession(s);
  }

  // r5-apps-currency in an encrypted workspace.
  const s2 = await desktopSession({ app, port, nativePort: port + 1 });
  const u2 = ui(s2, { shotsDir: shots, prefix: 'crosslane-apps-enc' });
  try {
    await waitBoot(s2, u2);
    await onboardEncrypted(s2, u2, { name: 'Kim', apps: [], tasks: false });
    await currencyChecks(s2, u2, check, 'encrypted', 4310);
    // In the window's own workspace (it has no apps yet), so Home and the Overview are read on screen.
    await ledgerCurrencyChecks(s2, u2, check, 'encrypted', 4330, (await call(s2, 'workspace_list', {})).find((w) => !/^Currency /.test(w.name)).id, true, port);
    const errs = (await u2.errors()).filter((e) => !/ResizeObserver/.test(e));
    check(!errs.length, `encrypted: console errors: ${errs.join(' | ').slice(0, 500)}`);
  } catch (e) {
    problems.push(`encrypted threw: ${e.stack || e.message}`);
    await u2.shot('fail').catch(() => undefined);
  } finally {
    await endSession(s2);
  }
  return problems;
}
