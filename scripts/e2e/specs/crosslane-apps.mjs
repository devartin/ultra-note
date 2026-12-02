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
// Ports: E2E_PORT (default 6300) + 10 and + 11.
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome } from '../lib/flows.mjs';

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
    await u.click('Google Sheets', { selector: 'button', ms: 15000 });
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

    // ── Calendar: a Google account whose client was deleted is not "connected" (dev server only: google_status is
    // answered in the UI, there is no real Google account here).
    const faked = await s.execAsync(
      `const done=arguments[arguments.length-1];const url=performance.getEntriesByType('resource').map(e=>e.name).find(n=>n.includes('/src/backend/index.ts'));` +
        `if(!url){done('no dev server');return}import(url).then(m=>{m.api.google.status=async()=>({clientConfigured:false,accounts:[{id:'00000000-0000-4000-8000-0000000000aa',email:'kim@example.com',scopes:['openid','email','https://www.googleapis.com/auth/calendar.readonly'],connectedAt:Date.now(),status:'ok'}],kept:[]});m.api.gcal.calendars=async()=>[];done(true)}).catch(e=>done(String(e)))`,
    );
    if (faked === true) {
      await u.route('#/calendar');
      const rail = await waitFor(async () => {
        const t = await s.exec(`return document.querySelector('.cal-google')?.innerText ?? ''`);
        return t ? t : null;
      }, 15000, 'the Calendar Google box').catch(() => '');
      check(/sign-in client was deleted/.test(rail) && /Set up Google/.test(rail) && !/Sync now/.test(rail), `Calendar with the client deleted: ${rail}`);
      await u.shot('calendar-client-deleted');
    } else if (faked !== 'no dev server') check(false, `could not answer google_status in the UI: ${faked}`);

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
    await u.route(`#/app/${habits.id}`);
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('[aria-label="App menu"]')`)) ? true : null), 15000, 'the Habits header');
    let menu = await appMenu();
    check(menu.includes('Add sample data') && !menu.includes('Remove sample data'), `Habits menu, no sample rows: ${JSON.stringify(menu)}`);
    if (menu.includes('Add sample data')) {
      await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Add sample data').click()`);
      await u.waitText('Sample data added', 15000).catch(() => check(false, 'no "Sample data added"'));
      await sleep(600);
      menu = await appMenu();
      check(menu.includes('Remove sample data') && !menu.includes('Add sample data'), `Habits menu, with sample rows: ${JSON.stringify(menu)}`);
      await escape(s);
    } else await escape(s);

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
        await sleep(600);
        const m2 = await appMenu();
        check(m2.includes('Remove sample data') && !m2.includes('Add sample data'), `Money menu with sample rows: ${JSON.stringify(m2)}`);
        if (m2.includes('Remove sample data')) {
          await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Remove sample data').click()`);
          const removed = await waitFor(async () => {
            const t = await s.exec(`return document.body.innerText`);
            return /Sample data removed\s*\n\s*([\d,]+) rows?/.exec(t)?.[1] ?? null;
          }, 15000, 'the removed toast').catch(() => null);
          check(!!removed && removed !== '0', `Money: removing sample data said ${removed} rows`);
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
    await u.click('Tune up', { ms: 20000 });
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
    await u.shot('fix2c-tax-canada-step');
    let made = false;
    let counts = '';
    const titles = [];
    for (let i = 0; i < 20 && !made; i++) {
      await sleep(450);
      const t = await s.exec(`return document.querySelector('.la-wiz .la-q-title')?.textContent.trim()||null`);
      if (t && !titles.includes(t)) titles.push(t);
      counts = (await s.exec(`return document.querySelector('.la-wiz .la-preview-counts')?.textContent.trim()||''`)) || counts;
      made = await wizButton('Create Taxes');
      if (!made) await wizButton('Continue');
    }
    check(made, 'the Taxes wizard never offered "Create Taxes"');
    check(!titles.some((t) => /Filing status|income|deductions|Payments so far|prepare the return|Deadline reminders/i.test(t)), `Taxes for Canada asks US questions: ${JSON.stringify(titles)}`);
    check(counts === '3 databases · 1 dashboard', `Taxes for Canada: "What gets created" reads ${JSON.stringify(counts)} (want "3 databases · 1 dashboard")`);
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

    const errs = (await u.errors()).filter((e) => !/ResizeObserver/.test(e));
    check(!errs.length, `console errors: ${errs.join(' | ').slice(0, 500)}`);
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('fail').catch(() => undefined);
  } finally {
    await endSession(s);
  }
  return problems;
}
