// Money, Investments and Taxes on the real desktop app, with known numbers.
//
// First run with Money, Investments and Taxes, then:
//   Money        add a Savings and a Visa account; import checking.ofx, savings_v2.ofx and card.qfx through the native
//                file dialog (xdotool); check the opening balances taken from the statements, transfer linking, the
//                review lane and search totals, a manual transaction (it shows even from the To review lane), a split
//                that is deleted with its parts (the balance comes back), the Rules editor (save, reorder, a rename
//                that renames), a budget assignment and the Left to spend / To be assigned headline against the
//                backend's parts, a goal, the cleared balance and reconcile, net worth, and the figures again after a
//                reload; finally register.qif into its own account.
//   Investments  a buy, a dividend and a sale; quantity, FIFO basis, the open lot, the realised gain, a sale dated
//                before the buy refused, the sale proceeds and dividend kept as account cash (value 2,230 at cost
//                offline), the money-weighted return against a hand XIRR, and the allocation with its cash.
//   Taxes        a single filer with $85,000 wages and $9,000 withheld, Investments figures off: $9,870 tax, $870 due
//                (16,100 standard deduction → 68,900 taxable → 1,240 + 4,560 + 4,070). With them on (the default):
//                +200 short-term gain and +30 dividends counted once as ordinary → 69,130 taxable → 9,920.60 tax,
//                $921 due. Two estimated payments for Q1 ($500 + $700) both count. A document status change persists
//                across a reload.
//
// Hand calculations for the fixtures (crates/emp-finance/tests/fixtures):
//   checking.ofx   7 rows, net +3,553.63; LEDGERBAL 5,553.63 on 2026-01-31 → opening 2,000.00
//   savings_v2.ofx 2 rows, net +504.12;   LEDGERBAL 10,504.12          → opening 10,000.00
//   card.qfx       3 rows, net +436.41;   LEDGERBAL −1,063.59          → opening −1,500.00 (owed)
//   register.qif   4 rows, net +1,453.63 (no statement balance)        → a new account at 1,453.63
//   transfers      checking −500 (01-05) ↔ savings +500 (01-06); checking −500 (01-20) ↔ card +500 (01-21)
//   net worth      5,553.63 + 10,504.12 − 1,063.59 = 14,994.16 (assets 16,057.75, debts 1,063.59)
//   investments    buy 10 VTI @ 200 (2,000 of new money), sell 4 @ 250 (+1,000 cash, +200 realised), dividend 30
//                  → 6 shares at cost 1,200 + 1,030 cash = 2,230; XIRR of −2,000 on 2026-01-15 and +2,230 today
//
// Needs xdotool for the GTK file chooser. Runs on its own D-Bus session when E2E_DBUS is set (other desktop apps on
// the same bus would take the single-instance lock); give it its own X display when other agents type on :99, or
// their keystrokes can land in this run's file dialog. Market data is not needed: holdings without quotes are valued
// at cost, so every figure checked here is deterministic (checks that need "no quotes" say so and are skipped when
// live prices arrived).
import { execSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, waitBoot } from '../lib/flows.mjs';
import { appPidsForDataHome } from '../lib/cleanup.mjs';

export const name = 'money';
const here = dirname(fileURLToPath(import.meta.url));
const FIX = resolve(here, '..', '..', '..', 'crates', 'emp-finance', 'tests', 'fixtures');

const norm = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

function xdo(cmd) {
  try {
    return execSync(`xdotool ${cmd}`, { env: process.env, encoding: 'utf8', timeout: 10000 }).trim();
  } catch (e) {
    return `ERR ${e.message.split('\n')[0]}`;
  }
}

/** The app process whose XDG_DATA_HOME is this session's ('' when it is not running; shared helper, fix round 5). */
function appPid(dataHome) {
  return String(appPidsForDataHome(dataHome)[0] ?? '');
}

/** Fill the app's GTK open dialog with `path` (Ctrl+L, type, Return). */
export async function gtkOpen(s, path, ms = 15000) {
  const pid = appPid(s.dataHome);
  const t0 = Date.now();
  let win = null;
  while (!win && Date.now() - t0 < ms) {
    // `--all`: xdotool matches ANY criterion by default, which would pick other apps' dialogs on a shared display.
    for (const id of xdo(`search --all --onlyvisible --pid ${pid} --name '.'`).split('\n').filter((x) => /^\d+$/.test(x))) {
      if (xdo(`getwindowpid ${id}`) !== pid) continue;
      if (/^(open|select|choose)/i.test(xdo(`getwindowname ${id}`))) win = id;
    }
    if (!win) await sleep(300);
  }
  if (!win) throw new Error(`no file dialog for pid ${pid}`);
  // The first dialog of a session can take a moment to accept the location shortcut: retry until it closes.
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(attempt ? 1500 : 900);
    xdo(`windowactivate --sync ${win}`);
    await sleep(400);
    xdo('key --clearmodifiers ctrl+l');
    await sleep(500);
    xdo('key --clearmodifiers ctrl+a');
    xdo(`type --delay 15 '${path}'`);
    await sleep(500);
    xdo('key --clearmodifiers Return');
    await sleep(1500);
    if (!xdo(`search --all --onlyvisible --pid ${pid} --name '.'`).split('\n').includes(win)) return;
  }
  throw new Error('the file dialog did not take the path');
}

/** Click with real pointer events (Radix tabs, menus and selects react to pointerdown). */
export async function press(s, label, { selector = 'button,[role=tab],[role=option],[role=menuitem],[role=radio]', within = 'body', ms = 10000 } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await s.exec(
      `const norm=s=>(s||'').replace(/[\\u2018\\u2019]/g,"'").replace(/\\u00a0/g,' ').replace(/\\s+/g,' ').trim();const want=norm(arguments[0]);const root=document.querySelector(arguments[1])||document.body;` +
        `const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};` +
        `const els=[...root.querySelectorAll(arguments[2])].filter(vis);const t=e=>norm(e.textContent);const a=e=>norm(e.getAttribute('aria-label')||e.getAttribute('title')||'');` +
        `const el=els.find(e=>t(e)===want)||els.find(e=>a(e)===want)||els.find(e=>t(e).startsWith(want))||els.find(e=>a(e).startsWith(want));` +
        `if(!el||el.disabled)return false;el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();` +
        `const o={bubbles:true,cancelable:true,composed:true,button:0,buttons:1,clientX:r.x+r.width/2,clientY:r.y+r.height/2,pointerType:'mouse',pointerId:1,isPrimary:true,view:window};` +
        `el.dispatchEvent(new PointerEvent('pointerdown',o));el.dispatchEvent(new MouseEvent('mousedown',o));el.focus&&el.focus();` +
        `el.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0}));el.dispatchEvent(new MouseEvent('mouseup',{...o,buttons:0}));el.click();return true;`,
      [label, within, selector],
    );
    if (ok) return;
    await sleep(200);
  }
  throw new Error(`could not press "${label}" in ${within}`);
}

/** Choose `option` in the ui/Select labelled `label`. */
export async function choose(s, label, option, within = 'body') {
  const ok = await s.exec(
    `const norm=s=>(s||'').replace(/\\s+/g,' ').trim();const want=arguments[0];const root=document.querySelector(arguments[1])||document.body;const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};` +
      `let b=[...root.querySelectorAll('button[aria-haspopup=listbox]')].filter(vis).find(x=>norm(x.getAttribute('aria-label'))===want);` +
      `if(!b){const l=[...root.querySelectorAll('label')].filter(vis).find(x=>norm(x.textContent)===want);if(l){const f=l.getAttribute('for');b=(f&&document.getElementById(f))||l.parentElement.querySelector('button[aria-haspopup=listbox]')}}` +
      `if(!b)return false;b.scrollIntoView({block:'center'});b.click();return true`,
    [label, within],
  );
  if (!ok) throw new Error(`no select "${label}"`);
  await sleep(500);
  await press(s, option, { selector: '[role=option]' });
  await sleep(400);
}

/** Set an input (date inputs too) the way React sees typing: native value setter, then input and change events. */
export async function setInput(s, label, value, within = 'body') {
  const ok = await s.exec(
    `const norm=s=>(s||'').replace(/\\s+/g,' ').trim();const want=arguments[0];const root=document.querySelector(arguments[2])||document.body;const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0};` +
      `const lab=e=>{const l=e.id&&document.querySelector('label[for="'+CSS.escape(e.id)+'"]');return norm((l&&l.textContent)||(e.closest('label')&&e.closest('label').textContent)||'')};` +
      `const el=[...root.querySelectorAll('input')].filter(vis).find(e=>norm(e.getAttribute('aria-label'))===want||lab(e)===want);if(!el)return false;` +
      `el.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,arguments[1]);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.blur();return true`,
    [label, value, within],
  );
  if (!ok) throw new Error(`no input "${label}"`);
  await sleep(300);
}

const main = (u) => u.text('main').then(norm);
const dialog = (u) => u.text('[role=dialog]').then(norm);

async function expectText(u, needle, problems, what, { ms = 12000, where = 'body' } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (norm(await u.text(where)).includes(norm(needle))) return true;
    await sleep(250);
  }
  problems.push(`${what}: expected "${needle}"`);
  return false;
}

/** First run choosing apps (1.0 two-screen flow; the 0.3 flow as a fallback). */
export async function onboard(s, u, apps) {
  const w0 = Date.now();
  while (Date.now() - w0 < 30000 && !(await u.has('What would you like to use it for?')) && !(await u.has('Protect your workspace')) && !(await u.has('Your name'))) await sleep(250);
  if (await u.has('What would you like to use it for?')) {
    for (const a of apps) await u.click(a);
    await u.click('Continue');
    await u.waitText('Not now');
    await u.click('Not now');
    await sleep(300);
    await u.click('Start using Ultranote');
  } else {
    await u.click('Continue');
    await u.waitText('What do you want to track?');
    for (const a of ['Spending and budget', 'Investments', 'Taxes']) await u.click(a);
    await u.click('Continue');
    await u.click("Don't encrypt");
    await u.click('Continue');
  }
  await u.waitText('Search', 60000);
  // The apps build in the background.
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    const side = norm(await u.text('nav, aside, [role=navigation]').catch(() => ''));
    const alias = { Money: /Money/, Investments: /Investments|Portfolio/, Taxes: /Tax/ };
    if (apps.every((a) => (alias[a] ?? new RegExp(a)).test(side))) break;
    await sleep(500);
  }
  await sleep(1500);
}

export async function openApp(u, labels) {
  for (const l of labels) {
    try {
      await u.click(l, { within: 'nav, aside, [role=navigation]', ms: 3000 });
      await sleep(2500);
      return;
    } catch {
      /* next name */
    }
  }
  throw new Error(`no sidebar entry ${labels.join(' / ')}`);
}

/** Import a statement file into an account through the wizard. Returns the wizard's final text. */
export async function importFile(s, u, file, account, expectRows) {
  await press(s, 'Import', { within: 'main' });
  await u.waitText('Choose a statement');
  await u.click('Drop a bank statement or click to choose');
  await gtkOpen(s, join(FIX, file));
  await u.waitText('Import into', 15000);
  await sleep(800);
  await choose(s, 'Import into', account, '[role=dialog]');
  await u.waitText(`Review ${expectRows} rows`, 15000);
  await sleep(600);
  await press(s, `Review ${expectRows} rows`, { within: '[role=dialog]' });
  await u.waitText('Review transactions', 10000);
  await sleep(600);
  await press(s, 'Continue', { within: '[role=dialog]', ms: 15000 });
  await u.waitText('Finish up', 10000);
  await sleep(600);
  await press(s, 'Import', { within: '[role=dialog]', selector: 'button', ms: 15000 });
  await u.waitText('Imported', 30000);
  await sleep(800);
  const t = await dialog(u);
  await press(s, 'Done', { within: '[role=dialog]' });
  await u.waitGone('Import transactions', 10000).catch(() => undefined);
  await sleep(1200);
  return t;
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4610);
  const env = { ...process.env };
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  const step = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      problems.push(`${label}: ${e.message}`);
      await u.shot(`fail-${label.replace(/\W+/g, '_')}`).catch(() => undefined);
    }
  };
  try {
    await waitBoot(s, u);
    await onboard(s, u, ['Money', 'Investments', 'Taxes']);
    // Backend reads for exact figures (the same commands the screens call).
    const inv = async (cmd, req) => {
      const r = await s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(r=>done({ok:r}),e=>done({err:(e&&e.message)||JSON.stringify(e)}))`, [cmd, req]);
      if (r.err) throw new Error(`${cmd}: ${r.err}`);
      return r.ok;
    };
    const ws = (await inv('workspace_list', {}))[0].id;
    const apps = await inv('lifeapp_instances', { workspaceId: ws });
    const money = apps.find((i) => i.appId === 'money-hq')?.id;
    const pf = apps.find((i) => i.appId === 'portfolio')?.id;
    if (!money || !pf) problems.push(`apps: Money ${money}, Investments ${pf}`);

    // ── Money
    await step('open Money', () => openApp(u, ['Money', 'Money HQ']));
    // A brand-new Money judges nothing it has no data for (MO-20, MO-N05): no low-cash warning, no 0% kept from
    // income, and the empty ledger points at Add and Import rather than at filters.
    await step('fresh Money', async () => {
      await sleep(3000);
      const t = await main(u);
      if (/may dip below/i.test(t)) problems.push(`fresh Money warns about cash: ${(t.match(/[^.]{0,60}may dip below[^.]{0,40}/i) || [''])[0]}`);
      if (!/Kept from income · 3 months — Add income and spending to see this/.test(t)) problems.push(`fresh Money "Kept from income": ${(t.match(/Kept from income.{0,60}/) || [t.slice(0, 200)])[0]}`);
      await press(s, 'Transactions', { selector: '[role=tab]' });
      await expectText(u, 'No transactions yet', problems, 'empty ledger title', { where: 'main' });
      const tx = await main(u);
      if (/Try a different search or filter/.test(tx)) problems.push('the empty ledger suggests changing filters');
      if (!/Add transaction/.test(tx) || !/Import a file/.test(tx)) problems.push(`the empty ledger offers no way in: ${tx.slice(0, 300)}`);
      await press(s, 'Overview', { selector: '[role=tab]' });
      await sleep(800);
    });
    await step('add accounts', async () => {
      await press(s, 'Accounts', { selector: '[role=tab]' });
      await u.waitText('Checking');
      for (const [nm, kind] of [['Savings', 'Savings'], ['Visa', 'Credit card']]) {
        await press(s, 'Add account', { within: 'main' });
        await u.waitText('Add an account');
        await u.fill('Name', nm);
        await choose(s, 'Kind', kind, '[role=dialog]');
        await press(s, 'Add account', { within: '[role=dialog]' });
        await u.waitGone('Add an account');
        await expectText(u, nm, problems, `account ${nm} listed`, { where: 'main' });
      }
    });
    await step('import checking.ofx', async () => {
      const t = await importFile(s, u, 'checking.ofx', 'Checking', 7);
      if (!t.includes('Imported 7 transactions')) problems.push(`checking import: ${t.slice(0, 300)}`);
      if (!t.includes('$2,000.00')) problems.push('checking import: opening balance $2,000.00 not set from the statement');
    });
    await step('import savings_v2.ofx', async () => {
      const t = await importFile(s, u, 'savings_v2.ofx', 'Savings', 2);
      if (!t.includes('Imported 2 transactions')) problems.push(`savings import: ${t.slice(0, 300)}`);
      if (!t.includes('1 linked as transfers')) problems.push('savings import: the 500.00 transfer was not linked');
      if (!t.includes('$10,000.00')) problems.push('savings import: opening balance $10,000.00 not set');
    });
    await step('import card.qfx', async () => {
      const t = await importFile(s, u, 'card.qfx', 'Visa', 3);
      if (!t.includes('Imported 3 transactions')) problems.push(`card import: ${t.slice(0, 300)}`);
      if (!t.includes('1 linked as transfers')) problems.push('card import: the card payment was not linked');
    });
    await step('balances and net worth', async () => {
      await press(s, 'Accounts', { selector: '[role=tab]' });
      await sleep(1500);
      await u.shot('accounts');
      const t = await main(u);
      for (const v of ['$5,553.63', '$10,504.12', '$1,063.59']) if (!t.includes(v)) problems.push(`Accounts: missing ${v}`);
      // Net worth tiles: whole dollars.
      for (const v of ['$16,058', '$14,994']) if (!t.includes(v)) problems.push(`Accounts tiles: missing ${v}`);
      await press(s, 'Overview', { selector: '[role=tab]' });
      await expectText(u, '$14,994', problems, 'Overview net worth', { where: 'main' });
      await u.shot('overview');
    });
    await step('review lane', async () => {
      await press(s, 'Transactions', { selector: '[role=tab]' });
      await expectText(u, 'To review · 12', problems, 'review count after three imports', { where: 'main' });
      // Mark the newest row reviewed. The count comes from the ledger; wait for the lane's rows (a separate query)
      // before ticking one, then for the selection bar.
      const t0 = Date.now();
      while (Date.now() - t0 < 15000 && !(await s.exec(`return document.querySelectorAll('main [role=grid] [role=row].fh-txn').length`))) await sleep(250);
      const ticked = await s.exec(`const r=document.querySelector('main [role=grid] [role=row].fh-txn');const c=r&&r.querySelector('[role=checkbox]');if(!c)return false;c.click();return true`);
      if (!ticked) throw new Error('no review row to tick');
      await u.waitText('Mark reviewed', 8000);
      await press(s, 'Mark reviewed');
      await expectText(u, 'To review · 11', problems, 'review count after marking one', { where: 'main' });
      await sleep(800);
      const weekly = (await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'money-hq')?.checklist.find((c) => c.id === 'weekly')?.done;
      if (weekly) problems.push('the weekly check-in ticked while 11 rows were still to review');
      // Search narrows with exact totals.
      await press(s, 'All', { selector: '[role=radio]' });
      await u.fill('Search transactions', 'payroll');
      await expectText(u, '2 transactions', problems, 'search "payroll"', { where: 'main' });
      await expectText(u, '$6,200.00', problems, 'payroll inflow total', { where: 'main' });
      await setInput(s, 'Search transactions', '');
      await expectText(u, '12 transactions', problems, 'all transactions after clearing the search', { where: 'main' });
      await u.shot('transactions');
    });
    const addTxn = async (payee, amount) => {
      await press(s, 'Add', { within: 'main' });
      await u.waitText('Add a transaction');
      await u.fill('Payee', payee);
      await u.fill('Amount', amount);
      await s.keys(KEY.tab);
      await press(s, 'Add', { within: '[role=dialog]' });
      await u.waitGone('Add a transaction');
    };
    await step('add a transaction', async () => {
      // From the To review lane: a hand-entered row is already reviewed, so the list moves to All to show it.
      await press(s, 'To review', { selector: '[role=radio]' });
      await sleep(800);
      await addTxn('Corner Cafe', '12.50');
      await expectText(u, 'Corner Cafe', problems, 'manual transaction listed after adding from To review', { where: 'main' });
      await expectText(u, '13 transactions', problems, 'count after adding one', { where: 'main' });
    });
    await step('delete a split', async () => {
      const bal = async () => (await inv('finance_ledger', { instanceId: money })).accounts.find((a) => a.name === 'Checking')?.balance;
      const before = await bal();
      await addTxn('Split Shop', '100');
      await expectText(u, 'Split Shop', problems, 'split candidate listed', { where: 'main' });
      const l = await inv('finance_ledger', { instanceId: money });
      const row = l.recent.find((t) => t.raw === 'Split Shop' || t.payee === 'Split Shop');
      const cats = l.categories.filter((c) => c.group !== 'Income');
      await inv('finance_txn_split', { instanceId: money, parentId: row.id, parts: [{ categoryId: cats[0].id, amount: '-60.00' }, { categoryId: cats[1].id, amount: '-40.00' }] });
      await sleep(1500);
      // Delete it from its row menu (the same command bulk Delete uses).
      const opened = await s.exec(`const r=[...document.querySelectorAll('main [role=row].fh-txn')].find(x=>x.textContent.includes('Split Shop'));const b=r&&r.querySelector('button[aria-label="More"]');if(!b)return false;const o={bubbles:true,button:0,pointerType:'mouse'};b.dispatchEvent(new PointerEvent('pointerdown',o));return true`);
      if (!opened) throw new Error('no row menu for Split Shop');
      await sleep(600);
      await press(s, 'Delete', { selector: '[role=menuitem]' });
      await sleep(2000);
      const after = await bal();
      if (after !== before) problems.push(`delete split: Checking ${after}, expected ${before} (the parts kept the money)`);
      const l2 = await inv('finance_ledger', { instanceId: money });
      if (l2.recent.some((t) => /Split Shop/.test(`${t.raw} ${t.payee}`))) problems.push('delete split: Split Shop rows are still listed');
      await expectText(u, '13 transactions', problems, 'count after deleting the split', { where: 'main' });
    });
    await step('rules editor', async () => {
      await press(s, 'Rules', { within: 'main' });
      await u.waitText('New rule');
      const mk = async (nm, value, cat, rename) => {
        await press(s, 'New rule', { within: '[role=dialog]' });
        await sleep(600);
        await setInput(s, 'Name', nm, '[role=dialog]');
        await setInput(s, 'Value', value, '[role=dialog]');
        if (cat) await choose(s, 'Set category', cat, '[role=dialog]');
        if (rename) await setInput(s, 'Rename payee to', rename, '[role=dialog]');
        await sleep(300);
        await press(s, 'Save rule', { within: '[role=dialog]' });
        await sleep(1500);
      };
      await mk('Shell fuel', 'SHELL', 'Transportation', 'Shell Gas');
      await mk('Netflix sub', 'NETFLIX', null, null);
      let rl = await inv('finance_rules_list', { instanceId: money });
      const pr = (n) => rl.find((r) => r.name === n)?.priority;
      if (rl.length !== 2 || !(pr('Shell fuel') < pr('Netflix sub'))) problems.push(`rules: saved ${JSON.stringify(rl.map((r) => [r.name, r.priority]))}`);
      await s.exec(`const it=[...document.querySelectorAll('[role=dialog] .fh-rule-item')].find(x=>x.textContent.includes('Netflix sub'));const b=it&&it.querySelector('button[aria-label="Move up"]');b&&!b.disabled&&b.click()`);
      await sleep(2000);
      rl = await inv('finance_rules_list', { instanceId: money });
      if (!(pr('Netflix sub') < pr('Shell fuel'))) problems.push(`rules: Move up did not reorder ${JSON.stringify(rl.map((r) => [r.name, r.priority]))}`);
      const order = norm(await u.text('[role=dialog] .fh-rules-list'));
      if (order.indexOf('Netflix sub') > order.indexOf('Shell fuel')) problems.push(`rules: the list shows the old order: ${order.slice(0, 120)}`);
      await press(s, 'Re-run on everything', { within: '[role=dialog]' });
      await sleep(3000);
      rl = await inv('finance_rules_list', { instanceId: money });
      if (rl.find((r) => r.name === 'Shell fuel')?.timesApplied !== 1) problems.push(`rules: Shell fuel applied ${rl.find((r) => r.name === 'Shell fuel')?.timesApplied} times, expected 1`);
      await s.keys(KEY.escape);
      await sleep(800);
      const l = await inv('finance_ledger', { instanceId: money });
      const shell = l.recent.find((t) => /SHELL/i.test(t.raw));
      const cat = shell && l.categories.find((c) => c.id === shell.categoryId)?.name;
      if (shell?.payee !== 'Shell Gas' || cat !== 'Transportation') problems.push(`rules: the Shell row is "${shell?.payee}" in ${cat}, expected "Shell Gas" in Transportation`);
      await press(s, 'All', { selector: '[role=radio]' });
      await u.fill('Search transactions', 'Shell Gas');
      await expectText(u, '1 transaction', problems, 'search the renamed payee', { where: 'main' });
      await setInput(s, 'Search transactions', '');
      await u.shot('rules');
    });
    await step('budget assignment', async () => {
      await press(s, 'Budget', { selector: '[role=tab]' });
      await sleep(1500);
      // The first category's Assigned field: type 250 and commit.
      const ok = await s.exec(`const i=[...document.querySelectorAll('main .fh-bud-row input')].find(e=>e.offsetParent);if(!i)return false;i.setAttribute('data-e2e','b');return true`);
      if (!ok) throw new Error('no budget input');
      const el = await s.find('[data-e2e="b"]');
      await s.click(el);
      await s.clear(el).catch(() => undefined);
      await s.type(el, '250');
      await s.keys(KEY.tab);
      await sleep(2000);
      const row = norm(await s.exec(`return document.querySelector('[data-e2e="b"]').closest('.fh-bud-row').innerText`));
      if (!row.includes('250.00')) problems.push(`budget: the category row shows "${row}" after assigning 250`);
      // The headline is the backend's figure and is made of the parts shown beside it.
      const month = new Date().toISOString().slice(0, 7);
      const bm = await inv('finance_budget_month', { instanceId: money, month });
      const hero = norm(await u.text('main .fh-budget-hero'));
      const whole = (v) => `$${Math.round(Math.abs(Number(v))).toLocaleString('en-US')}`;
      if (bm.method === 'zero_based' || bm.method === 'envelopes') {
        if (!hero.includes('$250')) problems.push(`budget: Assigned $250 missing from "${hero}"`);
      } else {
        const left = Number(bm.leftToSpend);
        if (Math.abs(left - (Number(bm.leftBudget) - Number(bm.leftSpent))) > 0.005) problems.push(`budget: left ${bm.leftToSpend} ≠ ${bm.leftBudget} − ${bm.leftSpent}`);
        for (const v of [bm.income, bm.leftBudget, bm.leftSpent]) if (!hero.includes(whole(v))) problems.push(`budget: the headline's part ${whole(v)} is missing from "${hero}"`);
        const shown = `$${Math.abs(left).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        // Without any income in a category yet there is nothing to have left of: a dash and what to do, not a sum.
        const ov = await inv('finance_overview', { instanceId: money, month });
        const paid = Number(bm.income) > 0 || Number(ov.income3m?.amount) > 0;
        if (paid ? !hero.includes(shown) : !/Add a paycheck to see what you can spend/.test(hero)) problems.push(`budget: Left to spend ${paid ? shown : 'without income'} missing from "${hero}"`);
        if (/Assigned to spending categories/.test(hero)) problems.push('budget: the old caption contradicts the figure');
      }
      await u.shot('budget');
    });
    await step('add a goal', async () => {
      await press(s, 'Plan', { selector: '[role=tab]' });
      await sleep(1000);
      await press(s, 'Goals', { selector: '[role=radio]' });
      await sleep(1000);
      await press(s, 'New goal', { within: 'main' });
      await u.waitText('Name, target and an optional date');
      await u.fill('Name', 'Holiday');
      await u.fill('Target', '1200');
      await s.keys(KEY.tab);
      // A target date in the past is refused before it reaches the backend (which refuses it too).
      await setInput(s, 'By', '2020-01-01', '[role=dialog]');
      await sleep(400);
      const past = await dialog(u);
      const addDisabled = await s.exec(`const b=[...document.querySelectorAll('[role=dialog] button')].find(x=>x.textContent.trim()==='Add goal');return !!b&&b.disabled`);
      if (!/Choose a date from today on/.test(past) || !addDisabled) problems.push(`a past goal date is accepted: ${past.slice(0, 200)} (Add disabled: ${addDisabled})`);
      try {
        await inv('finance_goal_upsert', { instanceId: money, name: 'Old', target: '100', date: '2020-01-01' });
        problems.push('finance_goal_upsert accepted a date in the past');
      } catch (e) {
        if (!/date/i.test(e.message)) problems.push(`finance_goal_upsert past date: ${e.message}`);
      }
      await setInput(s, 'By', '2027-06-01', '[role=dialog]');
      await press(s, 'Add goal', { within: '[role=dialog]' });
      await u.waitGone('Name, target and an optional date');
      await expectText(u, 'Holiday', problems, 'goal listed', { where: 'main' });
      await expectText(u, '$1,200', problems, 'goal target', { where: 'main' });
      await u.shot('goals');
    });
    await step('reconcile Checking', async () => {
      await press(s, 'Accounts', { selector: '[role=tab]' });
      await sleep(1000);
      await s.exec(`const row=[...document.querySelectorAll('main .fh-acct')].find(r=>r.textContent.includes('Checking'));const b=row&&[...row.querySelectorAll('button')].find(x=>x.textContent.includes('Reconcile'));b&&b.click();`);
      await u.waitText('Reconcile Checking');
      // The statement balance is offered from the imported file; enter it if not.
      // The statement balance and date are offered from the imported file (checking.ofx LEDGERBAL).
      await sleep(1500);
      const d = await s.exec(`return document.querySelector('[role=dialog] input[type=date]')?.value`);
      if (d !== '2026-01-31') problems.push(`reconcile: statement date ${d}, expected 2026-01-31 from the file`);
      await expectText(u, 'Matches the cleared balance', problems, 'reconcile match', { where: '[role=dialog]' });
      await expectText(u, '$5,553.63', problems, 'cleared balance on Jan 31', { where: '[role=dialog]' });
      await press(s, 'Finish reconciling', { within: '[role=dialog]' });
      await u.waitText('Reconciled to', 10000);
      await sleep(2000);
      await expectText(u, 'Checking reconciled', problems, 'reconcile toast');
      await u.shot('reconciled');
    });

    // ── Investments
    await step('open Investments', () => openApp(u, ['Investments', 'Portfolio']));
    await step('trades', async () => {
      await expectText(u, 'No investments yet', problems, 'Investments empty state', { where: 'main' });
      const trade = async (kind, fields) => {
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
        await sleep(300);
        await press(s, kind === 'Buy' ? 'Add buy' : kind === 'Sell' ? 'Add sale' : 'Add dividend', { within: '[role=dialog]' });
        await u.waitGone('Add a trade', 15000);
        await sleep(1500);
      };
      await trade('Buy', [['Ticker', 'VTI'], ['Date', '2026-01-15'], ['Shares', '10'], ['Price per share', '200']]);
      await trade('Dividend', [['Ticker', 'VTI'], ['Date', '2026-03-20'], ['Amount paid', '30']]);
      await trade('Sell', [['Ticker', 'VTI'], ['Date', '2026-06-15'], ['Shares', '4'], ['Price per share', '250']]);
      // A sale dated before the buy is refused, in the dialog.
      await press(s, 'Add trade', { within: 'main' });
      await u.waitText('Add a trade');
      await press(s, 'Sell', { within: '[role=dialog]', selector: '[role=radio],button' });
      await u.fill('Ticker', 'VTI');
      await s.keys(KEY.tab);
      await setInput(s, 'Date', '2025-01-02', '[role=dialog]');
      await u.fill('Shares', '1');
      await s.keys(KEY.tab);
      await u.fill('Price per share', '150');
      await s.keys(KEY.tab);
      await press(s, 'Add sale', { within: '[role=dialog]' });
      await expectText(u, 'held 0 VTI', problems, 'a sale before the buy is refused', { where: '[role=dialog]' });
      await press(s, 'Cancel', { within: '[role=dialog]' });
      await u.waitGone('Add a trade', 8000).catch(() => undefined);
      // Value: 6 shares + the sale proceeds and dividend kept as cash (at cost when no quotes arrived).
      const sum = await inv('portfolio_summary', { instanceId: pf });
      const offline = sum.holdings.every((h) => h.price === null);
      if (Number(sum.cash?.amount) !== 1030) problems.push(`Investments: cash ${sum.cash?.amount}, expected 1030 (1,000 sale + 30 dividend)`);
      if (offline) {
        if (Number(sum.totalValue.amount) !== 2230) problems.push(`Investments: value ${sum.totalValue.amount}, expected 2230 (1,200 at cost + 1,030 cash)`);
        // XIRR of −2,000 on 2026-01-15 and +2,230 today (only the buy was new money).
        const days = (Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) - Date.parse('2026-01-15T00:00:00Z')) / 86400000;
        const hand = (2230 / 2000) ** (365 / days) - 1;
        if (Math.abs((sum.xirrAll ?? NaN) - hand) > 5e-4) problems.push(`Investments: XIRR ${sum.xirrAll}, hand ${hand.toFixed(4)}`);
        await press(s, 'Overview', { selector: '[role=tab]' });
        await sleep(2000);
        const ov = await main(u);
        if (!ov.includes('$2,230')) problems.push('Investments overview: value $2,230 missing');
        const pct = `+${(hand * 100).toFixed(1)}%`;
        if (!ov.includes(pct)) problems.push(`Investments overview: money-weighted ${pct} missing`);
        const alloc = Object.fromEntries(sum.allocation.map((a) => [a.assetClass, a.current]));
        if (Math.abs((alloc['US equity'] ?? 0) - 53.81) > 0.02 || Math.abs((alloc.Cash ?? 0) - 46.19) > 0.02) problems.push(`Investments: allocation ${JSON.stringify(alloc)}, expected US equity 53.81 / Cash 46.19`);
        if (!/No prices yet/.test(ov)) problems.push('Investments overview: no "No prices yet" note while every holding is unpriced');
        await u.shot('investments-overview');
      }
      await press(s, 'Holdings', { selector: '[role=tab]' });
      await sleep(2000);
      let t = await main(u);
      if (!/VTI/.test(t)) problems.push('Holdings: VTI missing');
      if (!t.includes('$1,200')) problems.push('Holdings: cost basis $1,200 missing (6 shares × $200)');
      for (const v of ['Buy', 'Sell', 'Dividend']) if (!t.includes(v)) problems.push(`Recent activity: ${v} missing`);
      if (/\$0 0\.0%/.test(t)) problems.push('Holdings: an unpriced holding shows "$0 0.0%" gain instead of —');
      await s.exec(`const r=[...document.querySelectorAll('main tr[data-clickable]')].find(x=>x.textContent.includes('VTI'));r&&r.click()`);
      await sleep(1200);
      t = await main(u);
      if (!t.includes('Short-term')) problems.push('Holdings lots: the open lot is not short-term');
      await u.shot('holdings');
      await press(s, 'Performance', { selector: '[role=tab]' });
      await sleep(2500);
      await expectText(u, '$200', problems, 'realised short-term gain 4 × (250 − 200)', { where: 'main' });
      await u.shot('performance');
    });

    // ── Taxes
    await step('open Taxes', () => openApp(u, ['Taxes', 'Tax Organizer', 'Tax year']));
    await step('tax estimate', async () => {
      await press(s, 'Estimator', { selector: '[role=tab]' });
      await u.waitText('Filing status');
      // A known case: figures from Investments off.
      const pulled = await s.exec(`const sw=document.querySelector('[aria-label="Include figures from Investments"]');if(!sw)return 'none';if(sw.getAttribute('aria-checked')==='true'||sw.getAttribute('data-state')==='checked'){sw.click();return 'off'}return 'already'`);
      if (pulled === 'none') problems.push('Taxes: the Investments figures (gain $200, dividends $30) were not pulled');
      await sleep(500);
      const amountId = await s.exec(`const i=[...document.querySelectorAll('main input[aria-label="Amount"]')].find(e=>e.offsetParent);if(!i)return false;i.setAttribute('data-e2e','w');return true`);
      if (!amountId) throw new Error('no wages field');
      const w = await s.find('[data-e2e="w"]');
      await s.click(w);
      await s.clear(w).catch(() => undefined);
      await s.type(w, '85000');
      await s.keys(KEY.tab);
      await u.fill('Withholding (full year)', '9000');
      await s.keys(KEY.tab);
      await sleep(2500);
      const t = await main(u);
      const money$ = (v) => new RegExp(`(^|[^\\d,.])\\$${v.replace(/,/g, ',')}(?![\\d,])`);
      if (!money$('9,870').test(t)) problems.push(`Taxes: total tax should be $9,870, page shows ${(t.match(/\$[\d,]+/g) || []).slice(0, 12).join(' ')}`);
      if (!money$('870').test(t)) problems.push('Taxes: $870 due at filing missing');
      await u.shot('estimator');
      // With Investments' figures on: +200 short-term and +30 dividends, counted once as ordinary income.
      const pulledText = norm(await u.text('main .tx-pulled'));
      if (/qualified/i.test(pulledText)) problems.push(`Taxes: the pull still assumes qualified dividends: ${pulledText}`);
      if (!/Dividends \(as ordinary\)/.test(pulledText)) problems.push(`Taxes: dividends line missing: ${pulledText}`);
      await s.exec(`const sw=document.querySelector('[aria-label="Include figures from Investments"]');sw&&sw.click()`);
      await sleep(2500);
      const t2 = await main(u);
      if (!money$('9,921').test(t2)) problems.push(`Taxes with Investments: total tax should be $9,921 (9,920.60), page shows ${(t2.match(/\$[\d,]+/g) || []).slice(0, 12).join(' ')}`);
      if (!money$('921').test(t2)) problems.push('Taxes with Investments: $921 due at filing missing');
      await u.shot('estimator-pulled');
    });
    await step('estimated payments', async () => {
      await press(s, 'Quarterly payments', { selector: '[role=tab]' });
      await sleep(1500);
      const pay = async (amount, date) => {
        const ok = await s.exec(`const r=[...document.querySelectorAll('main tbody tr')].find(x=>x.textContent.startsWith('Q1'));const b=r&&[...r.querySelectorAll('button')].find(x=>/payment/i.test(x.textContent));if(!b)return false;b.click();return true`);
        if (!ok) throw new Error('no Record payment button on Q1');
        await u.waitText('Record Q1 payment');
        await setInput(s, 'Amount paid', amount, '[role=dialog]');
        await setInput(s, 'Paid on', date, '[role=dialog]');
        await press(s, 'Record', { within: '[role=dialog]', selector: 'button' });
        await u.waitGone('Record Q1 payment', 8000);
        await sleep(1500);
      };
      await pay('500', '2026-04-10');
      await pay('700', '2026-04-14');
      const year = new Date().getFullYear();
      const taxId = apps.find((i) => i.appId === 'tax-organizer')?.id;
      const r = await inv('tax_records', { instanceId: taxId, year });
      if (Number(r.paidEstimated) !== 1200) problems.push(`Taxes: estimated payments made ${r.paidEstimated}, expected 1200 ($500 + $700)`);
      if (r.payments.filter((x) => x.period === 'Q1' && x.paidOn).length !== 2) problems.push(`Taxes: Q1 payments ${JSON.stringify(r.payments.filter((x) => x.period === 'Q1'))}`);
      await expectText(u, '2 payments', problems, 'Q1 shows both payments', { where: 'main' });
      await u.shot('quarterly');
    });
    await step('tax document status', async () => {
      await press(s, 'Documents', { selector: '[role=tab]' });
      await sleep(1500);
      const before = await main(u);
      if (!before.includes('Waiting for')) {
        problems.push('Taxes documents: no documents waiting');
        return;
      }
      // Whose form it is, in words: "For you", never the raw "self".
      if (!/For you · expected by/.test(before) || /· self\b|\bself ·/.test(before)) problems.push(`Taxes documents: owner wording ${(before.match(/[^·]{0,30}expected by[^·]{0,20}/) || [''])[0]}`);
      await s.exec(`const b=[...document.querySelectorAll('main button[aria-label="Received"]')].find(e=>e.offsetParent);b&&b.click()`);
      await sleep(1500);
      const after = await main(u);
      if (!after.includes('In hand')) problems.push('Taxes documents: marking one Received did not move it to In hand');
      await u.shot('documents');
      // It persists: reload and look again.
      await s.exec('location.reload()');
      await sleep(6000);
      await openApp(u, ['Taxes', 'Tax Organizer', 'Tax year']);
      await press(s, 'Documents', { selector: '[role=tab]' });
      await sleep(1500);
      if (!(await main(u)).includes('In hand')) problems.push('Taxes documents: the Received status did not survive a reload');
    });

    // ── Persistence: reload the webview and check the figures again.
    await step('persist across reload', async () => {
      await openApp(u, ['Money', 'Money HQ']);
      await s.exec('location.reload()');
      await sleep(6000);
      await u.hookErrors();
      await openApp(u, ['Money', 'Money HQ']);
      await press(s, 'Accounts', { selector: '[role=tab]' });
      await sleep(2000);
      await u.shot('after-reload');
      const t = await main(u);
      // Cash: 5,553.63 less the 12.50 coffee, plus 10,504.12; the card still owes 1,063.59.
      for (const v of ['$16,045.25', '$5,541.13', '$1,063.59']) if (!t.includes(v)) problems.push(`after reload: missing ${v}`);
      if (!/Reconciled|Last reconciled|reconciled Jan/i.test(t)) problems.push('after reload: Checking does not show its reconcile date');
      // Net worth = cash minus the card plus Investments' value — holdings plus the sale proceeds and dividend kept
      // as cash in the account (1,200 at cost + 1,030 = 2,230 without quotes; with quotes, Portfolio's own total).
      const sum = await inv('portfolio_summary', { instanceId: pf });
      const invValue = Number(sum.totalValue.amount);
      if (sum.holdings.every((h) => h.price === null) && invValue !== 2230) problems.push(`after reload: Investments ${invValue}, expected 2230`);
      const expected = Math.round(16045.25 - 1063.59 + invValue).toLocaleString('en-US');
      if (!t.includes(`$${expected}`)) problems.push(`after reload: net worth should be $${expected} (investments ${invValue})`);
      const ov = await inv('finance_overview', { instanceId: money, month: new Date().toISOString().slice(0, 7) });
      if (Math.abs(Number(ov.netWorth.amount) - (16045.25 - 1063.59 + invValue)) > 0.005) problems.push(`after reload: finance_overview net worth ${ov.netWorth.amount}`);
    });
    // The weekly check-in is emptying the To review list yourself (ritual.weekly_done).
    await step('weekly check-in', async () => {
      await openApp(u, ['Money', 'Money HQ']);
      await press(s, 'Transactions', { selector: '[role=tab]' });
      await press(s, 'To review', { selector: '[role=radio]' });
      await sleep(1500);
      for (let round = 0; round < 3; round++) {
        const n = await s.exec(`let n=0;for(const r of document.querySelectorAll('main [role=grid] [role=row].fh-txn')){const c=r.querySelector('[role=checkbox]');if(c&&c.getAttribute('aria-checked')!=='true'){c.click();n++;}}return n`);
        if (!n) break;
        await sleep(500);
        await press(s, 'Mark reviewed');
        await sleep(2000);
      }
      await expectText(u, 'Nothing to review', problems, 'the To review list after marking every row', { where: 'main' });
      const t0 = Date.now();
      let done = false;
      while (Date.now() - t0 < 8000 && !done) {
        done = !!(await inv('lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'money-hq')?.checklist.find((c) => c.id === 'weekly')?.done;
        if (!done) await sleep(500);
      }
      if (!done) problems.push('emptying the To review list did not tick "Do your first weekly check-in"');
      await press(s, 'Accounts', { selector: '[role=tab]' });
      await sleep(800);
    });
    await step('import register.qif', async () => {
      await press(s, 'Add account', { within: 'main' });
      await u.waitText('Add an account');
      await u.fill('Name', 'Everyday');
      await choose(s, 'Kind', 'Checking', '[role=dialog]');
      await press(s, 'Add account', { within: '[role=dialog]' });
      await u.waitGone('Add an account');
      await sleep(800);
      const t = await importFile(s, u, 'register.qif', 'Everyday', 4);
      if (!t.includes('Imported 4 transactions')) problems.push(`register.qif import: ${t.slice(0, 300)}`);
      await press(s, 'Accounts', { selector: '[role=tab]' });
      await sleep(1500);
      await expectText(u, '$1,453.63', problems, 'Everyday balance 3,100 − 1,500 − 82.17 − 64.20', { where: 'main' });
      const l = await inv('finance_ledger', { instanceId: money });
      const ev = l.accounts.find((a) => a.name === 'Everyday');
      if (Number(ev?.balance) !== 1453.63) problems.push(`register.qif: Everyday balance ${ev?.balance}`);
    });

    const errs = await u.errors();
    problems.push(...errs.map((e) => `console: ${e}`));
  } finally {
    // Ends the session and the app with it: an instance that outlived its window would keep the single-instance lock,
    // and the next spec's launch on this D-Bus would hand over to it and fail.
    await endSession(s);
    process.env.DBUS_SESSION_BUS_ADDRESS = env.DBUS_SESSION_BUS_ADDRESS;
  }
  return problems;
}
