// Connections and Google on the real desktop app, without real Google credentials (1.0 brief §2.4; audit EE-29,
// EE-N06). Checks content, not just the absence of errors:
// - Settings, Connections: one Google row, Docs and Sheets import, market data in one plain line; no fallback order,
//   rate limits or terms on the first screen (EE-N06); the sources and keys sit under More options.
// - Market data keys are checked before they are kept: a key of the wrong shape is refused in plain words and not
//   stored; a well-formed key Finnhub can't be asked about (no network here) is kept and marked "not checked yet"
//   (with network, Finnhub refuses it in plain words instead); "Check" answers in plain words, also offline (EE-29:
//   never "network error: connection failed: client error (Connect)").
// - Import from Google Docs without a connection explains the one step and opens the connect dialog: two sentences
//   and a link-out about bringing your own client, a plain error for a wrong client ID and for a missing secret, and a
//   saved client on an unencrypted workspace without a password prompt (it used to demand re-auth that can't exist
//   there). With no browser to open (as here), the sign-in link is offered to copy: Google's sign-in page for the
//   saved client with a loopback redirect; Cancel goes back. "Change client" with the secret left empty keeps the
//   saved secret (it used to erase it); another client ID without a secret is refused in plain words.
// - The import dialog starts empty each time it opens (it kept the last link, so one click imported a duplicate).
// - "Google Docs and Google Sheets" is stacked (its label kept a few words per line at the 800 px minimum window) and
//   says where sending to Google lives: a document's Export menu (top bar) offers "Google Docs…", which opens the
//   export dialog with the one step to connect (wave 3c: the Connections "Send to Google…" stop-gap is gone).
// - Encrypted workspace (second session): an account (faked in the UI; no real Google here) without the Docs
//   permission asks for the password inside the import and export dialogs, says so in plain words for a wrong one,
//   and never shows "re-authentication required"; an account whose client was deleted says so on the Google row and
//   in the dialogs ("Set up Google"); calendar events kept from a disconnected account get their own row; the
//   Investments setup's market data step names its choices in plain words with a description.
// - The backend checks a pasted link before anything is sent (wrong kind, other sites, Drive links), and refuses
//   import without a connected account in plain words.
// - Calendar's "Connect Google" with offline mode on says so and turns it off in one click (no dead end).
// - The Tasks Tune up "Show your Google Calendar?" step offers Connect / Not now on desktop (Rust's manifest has no
//   options) and its Connect opens the same dialog.
// Ports: E2E_PORT (default 5300) and E2E_PORT + 1.
import { desktopSession, sleep } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardEncrypted, onboardPlain, waitBoot } from '../lib/flows.mjs';
import { setWindowSize } from '../lib/shell.mjs';
import { fakeCommand } from '../lib/ipc.mjs';

export const name = 'integrations';

const RAW = /network error|client error|connection failed|HTTP \d{3}|invalid input:|provider error|re-authorization required|re-authentication required/i;
const DOC_URL = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit';
const CLIENT_ID = '1234567890-abcdefghij.apps.googleusercontent.com';
const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5300);
  const app = process.env.ULTRANOTE_BIN;
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
    return ok;
  };
  const s = await desktopSession({ app, port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: 'integrations' });
  const ipc = (cmd, req = {}) =>
    s.execAsync(
      `const done=arguments[arguments.length-1];const r=Object.assign({},arguments[1]);` +
        `if(r.onEvent===true){r.onEvent='__CHANNEL__:'+window.__TAURI_INTERNALS__.transformCallback(()=>{})}` +
        `window.__TAURI_INTERNALS__.invoke(arguments[0],{req:r}).then(v=>done({ok:v===undefined?null:v}))` +
        `.catch(e=>done({err:typeof e==='object'&&e?{code:e.code,message:e.message,field:e.details&&e.details.field}:{code:'?',message:String(e)}}))`,
      [cmd, req],
    );
  const dialogText = () => s.exec(`const d=[...document.querySelectorAll('[role=dialog][data-state=open],[role=dialog]')];return d.length?d[d.length-1].innerText:''`);
  const waitFor = async (expr, ms, what) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await s.exec(`return (${expr})`).catch(() => false)) return true;
      await sleep(200);
    }
    problems.push(`timed out: ${what}`);
    return false;
  };
  /** Offline mode through its switch in Settings, Privacy & security (what a person uses; it updates the UI too). */
  const setOffline = async (on) => {
    await u.route('#/settings/security');
    await waitFor(`!!document.querySelector('[role=switch][aria-label="Offline mode"]')`, 10000, 'offline switch');
    const cur = await s.exec(`return document.querySelector('[role=switch][aria-label="Offline mode"]').getAttribute('aria-checked')==='true'`);
    if (cur !== on) await u.clickSel('[role=switch][aria-label="Offline mode"]');
    await waitFor(`document.querySelector('[role=switch][aria-label="Offline mode"]').getAttribute('aria-checked')==='${on}'`, 5000, 'offline switch did not change');
  };
  /**
   * Wait until the connect step has started its sign-in (the sign-in link box, the "waiting" line or a network answer)
   * and Cancel it, then check it stopped. The first answer ("Opening Google in your browser") shows before the sign-in
   * job exists, and a Cancel in that moment does nothing yet (cross-lane request), so that one is not the moment to
   * press it.
   */
  const cancelSignIn = async (what) => {
    const started = await waitFor(
      `!!document.querySelector('[data-google-signin-link]') || /Waiting for you to finish|Sign in to Google in your browser|Couldn.t reach|Offline/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? '')`,
      20000,
      `${what}: the sign-in did not start`,
    );
    if (started) await sleep(300);
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Cancel').pop()?.click()`);
    await waitFor(`!document.querySelector('[data-google-signin-link]') && !/Waiting for you to finish/.test(document.body.innerText)`, 10000, `${what}: Cancel did not stop the sign-in`);
  };
  const provText = (id) => s.exec(`return document.querySelector('[data-provider="${id}"]')?.innerText ?? ''`);
  /** A new document, opened, then its top-bar Export menu → "Google Docs…" (the way in to export to Google). */
  const exportFromPage = async (title) => {
    const w = (await ipc('workspace_list')).ok?.[0]?.id;
    const p = (await ipc('page_create', { workspaceId: w, parentId: null, kind: 'doc', title })).ok?.meta;
    if (!check(!!p, `could not create "${title}"`)) return false;
    await u.route(`#/page/${p.id}`);
    await waitFor(`!!document.querySelector('button[aria-label="Export"]')`, 15000, 'the page Export button');
    await sleep(400);
    // Radix menus open on pointerdown (a plain click() does not).
    await s.exec(`document.querySelector('button[aria-label="Export"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}))`);
    if (!(await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some(e=>e.textContent.trim()==='Google Docs…')`, 5000, '"Google Docs…" in the page Export menu'))) return false;
    await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Google Docs…').click()`);
    return true;
  };

  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { name: 'Robin', apps: [], tasks: true });

    // ── Connections, first screen (EE-N06)
    await u.route('#/settings/connections');
    await waitFor(`!!document.querySelector('.st-pane [data-setting="google"]')`, 15000, 'Connections did not open');
    await sleep(600);
    const first = await u.text('.st-pane');
    await u.shot('1-connections');
    check(/Google\s/.test(first) && first.includes('Connect Google'), `Google row with Connect missing: ${first.slice(0, 300)}`);
    check(first.includes('Google Docs and Google Sheets') && first.includes('Import a document') && first.includes('Import a spreadsheet'), 'Docs and Sheets import row missing');
    check(/Market data\s+Prices come from Frankfurter \(ECB\), Stooq and CoinGecko\. Free, no key needed\./.test(first), `market data line: ${first.match(/Market data[^\n]*\n[^\n]*/)?.[0]}`);
    check(!/Higher priority|Lower priority|60\/min|30\/min|Terms|Test connection/.test(first), 'EE-N06: provider plumbing on the first screen');
    check(!first.includes('Finnhub'), 'a source without a key is listed as giving prices');

    // ── Sources and keys (More options)
    await u.click('Sources and keys');
    await waitFor(`!!document.querySelector('[data-provider="finnhub"]')`, 10000, 'sources did not open');
    const sources = await u.text('[data-setting="market-providers"]');
    for (const n of ['Frankfurter (ECB)', 'Stooq', 'CoinGecko', 'Finnhub', 'Tiingo']) check(sources.includes(n), `source ${n} missing`);
    check(sources.includes('Live stock prices and symbol search. Needs a free key.'), 'Finnhub row does not say what it gives');
    check(!/Higher priority|Lower priority|\d+\/min|\/hour|Keyless|Healthy/.test(sources), 'EE-N06: fallback order, rate limits or health labels shown');
    check(!(await s.exec(`return !!document.querySelector('[aria-label="Higher priority"],[aria-label="Lower priority"]')`)), 'priority arrows still present');

    // A key of the wrong shape: refused in plain words and not stored (EE-29).
    await u.fill('Finnhub key', 'garbage');
    await u.click('Save key', { within: '[data-provider="finnhub"]' });
    await waitFor(`document.querySelector('[data-provider="finnhub"]')?.innerText.includes('look like a Finnhub key')`, 10000, 'garbage key was not refused');
    const keys1 = await ipc('secret_list');
    check(!(keys1.ok ?? []).some((k) => k.provider === 'finnhub'), 'the refused key was stored anyway');
    // The field keeps focus while the person retypes (the error clearing used to remount the input).
    await u.fill('Finnhub key', 'c1a2b3c4d5e6f7g8h9i0');
    const typed = await s.exec(`return document.querySelector('[data-provider="finnhub"] input')?.value`);
    check(typed === 'c1a2b3c4d5e6f7g8h9i0', `typing after the error lost characters: "${typed}"`);
    await u.click('Save key', { within: '[data-provider="finnhub"]' });
    await waitFor(`/not checked yet|didn.t accept/.test(document.querySelector('[data-provider="finnhub"]')?.innerText ?? '')`, 45000, 'well-formed key: no answer');
    const fin = await provText('finnhub');
    await u.shot('2-finnhub-key');
    const keys2 = await ipc('secret_list');
    const stored = (keys2.ok ?? []).some((k) => k.provider === 'finnhub');
    if (/not checked yet/.test(fin)) {
      check(stored && /Couldn.t reach Finnhub\. Check your internet connection/.test(fin), `unchecked key: ${fin}`);
      check((await u.text('[data-setting="market-data"]')).includes('Finnhub (your key)'), 'the market line does not mention the saved key');
      check((await u.text('[data-setting="api-keys"]')).includes('Finnhub key'), 'saved keys list did not refresh');
    } else {
      check(!stored && /Finnhub didn.t accept the key/.test(fin), `refused key: ${fin}`);
    }
    check(!RAW.test(fin), `raw error text: ${fin}`);

    // "Check" answers in plain words, also offline (EE-29).
    await u.click('Check', { within: '[data-provider="stooq"]' });
    await waitFor(`/answered in|Couldn.t reach|limiting/.test(document.querySelector('[data-provider="stooq"]')?.innerText ?? '')`, 45000, 'Stooq check: no answer');
    const st = await provText('stooq');
    check(!RAW.test(st), `raw check error: ${st}`);
    await ipc('network_set_offline', { offline: true });
    await u.click('Check', { within: '[data-provider="frankfurter"]' });
    await waitFor(`/Offline mode is on, so nothing was sent/.test(document.querySelector('[data-provider="frankfurter"]')?.innerText ?? '')`, 15000, 'offline check message');
    await ipc('network_set_offline', { offline: false });
    const test = await ipc('market_provider_test', { id: 'stooq' });
    check(test.ok && (test.ok.ok || (test.ok.code && !RAW.test(test.ok.error ?? ''))), `market_provider_test: ${JSON.stringify(test)}`);

    // ── The backend checks links before anything is sent.
    const ws = (await ipc('workspace_list')).ok?.[0]?.id;
    const docUrl = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit';
    const sheetUrl = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUv/edit';
    const acct = '00000000-0000-4000-8000-000000000001';
    let r = await ipc('gdocs_import', { accountId: acct, url: sheetUrl, workspaceId: ws, parentId: null, onEvent: true });
    check(r.err?.code === 'INVALID' && r.err.field === 'url' && /^That’s a link to a Google Sheet/.test(r.err.message), `sheet link to Docs import: ${JSON.stringify(r)}`);
    r = await ipc('gsheets_import', { accountId: acct, url: 'https://example.com/spreadsheets/d/x', workspaceId: ws, parentId: null, asDatabase: false, onEvent: true });
    check(r.err?.code === 'INVALID' && /^Paste the link of a Google Sheet/.test(r.err.message), `other site to Sheets import: ${JSON.stringify(r)}`);
    r = await ipc('gdocs_import', { accountId: acct, url: 'https://drive.google.com/file/d/abc/view', workspaceId: ws, parentId: null, onEvent: true });
    check(r.err?.code === 'INVALID' && /Google Drive link/.test(r.err.message), `Drive link: ${JSON.stringify(r)}`);
    r = await ipc('gdocs_import', { accountId: acct, url: docUrl, workspaceId: ws, parentId: null, onEvent: true });
    check(r.err && r.err.code !== 'INVALID' && !RAW.test(r.err.message), `valid link without Google: ${JSON.stringify(r)}`);

    // ── Import a document without a connection: one step, then the connect dialog.
    await s.exec(`document.querySelector('.st-pane').scrollTop=0`);
    await u.click('Import a document');
    await waitFor(`/First, connect your Google account/.test(document.body.innerText)`, 10000, 'import: not-connected guidance');
    const imp = await dialogText();
    check(imp.includes('Import from Google Docs') && imp.includes('Connect Google'), `import dialog: ${imp}`);
    await u.shot('3-import-not-connected');
    await u.click('Connect Google', { within: '[data-google-import="doc"]' }).catch(() => undefined);
    const dlg = await s.exec(`return [...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join('\\n')`);
    if (!/sign-in client you create in your own Google Cloud account/.test(dlg)) {
      // The button sits in the dialog footer, outside the body: click it there.
      await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Connect Google').pop()?.click()`);
    }
    await waitFor(`/sign-in client you create in your own Google Cloud account/.test(document.body.innerText)`, 10000, 'connect dialog: two sentences');
    const conn = await dialogText();
    check(conn.includes('How to create a client') && conn.includes('Client ID') && conn.includes('Client secret'), `connect dialog: ${conn}`);
    await u.shot('4-connect');
    await u.fill('Client ID', 'not-a-client');
    await u.click('Save and connect');
    await waitFor(`/That isn.t a Google client ID/.test(document.body.innerText)`, 10000, 'bad client ID message');
    // A client without its secret can't finish signing in: refused before anything is saved.
    await u.fill('Client ID', CLIENT_ID);
    await u.click('Save and connect');
    await waitFor(`/Paste the client secret too/.test(document.body.innerText)`, 10000, 'missing secret message');
    check(!(await ipc('google_status')).ok?.clientConfigured, 'a client without a secret was saved');
    await u.fill('Client secret', 'GOCSPX-e2e-not-a-real-secret');
    await u.click('Save and connect');
    await waitFor(`/browser|Couldn.t reach|Offline/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? '')`, 20000, 'connect after saving the client');
    await sleep(800);
    const after = await dialogText();
    await u.shot('5-connect-after-save');
    check(!/needs your password/.test(after), 'an unencrypted workspace was asked for a password to connect Google');
    check(!RAW.test(after), `raw connect error: ${after}`);
    check(!/couldn.t open your browser/i.test(after), `no browser: still a dead end: ${after}`);
    // No browser opens here, so the sign-in link is offered (with a browser, Google would be waiting in it instead).
    const link = await s.exec(`return document.querySelector('[data-google-signin-link] input')?.value ?? ''`);
    if (/didn.t open/.test(after)) {
      check(after.includes('Copy link') && after.includes('Ultranote finishes connecting by itself'), `sign-in link box: ${after}`);
      let q = null;
      try {
        q = new URL(link);
      } catch {
        /* checked below */
      }
      check(
        !!q && q.origin === 'https://accounts.google.com' && q.searchParams.get('client_id') === CLIENT_ID && /^http:\/\/(127\.0\.0\.1|localhost):\d+/.test(q.searchParams.get('redirect_uri') ?? '') && !!q.searchParams.get('code_challenge') && /documents\.readonly/.test(q.searchParams.get('scope') ?? ''),
        `sign-in link: ${link}`,
      );
    } else {
      check(/Waiting for you to finish in your browser|Sign in to Google in your browser/.test(after), `connect after saving: ${after}`);
    }
    const gs = await ipc('google_status');
    check(gs.ok?.clientConfigured === true, `the Google client was not saved: ${JSON.stringify(gs)}`);
    // Cancel stops waiting and goes back to the dialog's first step.
    await cancelSignIn('connect after saving the client');
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Not now').forEach(b=>b.click())`);
    await sleep(500);
    await s.exec(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(400);

    // "Leave empty to keep the saved one" holds (the secret used to be erased); another client must bring its own.
    let r2 = await ipc('google_set_client', { clientId: CLIENT_ID });
    check(r2.ok === null, `same client, empty secret: ${JSON.stringify(r2)}`);
    r2 = await ipc('google_set_client', { clientId: '999-other.apps.googleusercontent.com' });
    check(r2.err?.code === 'INVALID' && r2.err.field === 'clientSecret' && /belongs to the client you used before/.test(r2.err.message), `other client without a secret: ${JSON.stringify(r2)}`);

    // The first screen now offers Connect (client saved, no account).
    await u.route('#/settings/connections');
    await sleep(800);
    check((await u.text('[data-setting="google"]')).includes('Your Google client is saved. Connect to sign in'), 'Google row after saving a client');
    // "Change client…" with the secret left empty keeps it (the form promises so).
    await u.click('More options');
    await u.click('Change client…', { ms: 10000 });
    await waitFor(`/Leave empty to keep the saved one/.test([...document.querySelectorAll('[role=dialog] input')].map(i=>i.placeholder).join(' '))`, 10000, 'change client form');
    await u.fill('Client ID', CLIENT_ID);
    await u.click('Save and connect');
    await waitFor(`/browser|Couldn.t reach|Offline/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? '')`, 20000, 'change client: connect');
    check(!/Paste (this client.s|the client) secret/.test(await dialogText()), 'change client with an empty secret was refused');
    await cancelSignIn('change client');
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Not now').forEach(b=>b.click())`);
    await sleep(400);
    await u.click('More options').catch(() => undefined);

    // r3-x-gcancel: Cancel pressed the moment Connect is clicked, while "Opening Google in your browser" and before the
    // sign-in job exists, goes back to the form at once, stays there (later progress is ignored) and leaves no sign-in
    // running in the backend.
    {
      await u.route('#/settings/connections');
      await sleep(800);
      await s.exec(`[...document.querySelectorAll('[data-setting="google"] button')].find(b=>b.textContent.trim()==='Connect')?.click()`);
      // Connect is enabled once the Google status has loaded.
      const atForm = await waitFor(`!!document.querySelector('.ig-connect[data-phase="form"]') && [...document.querySelectorAll('[role=dialog] .ig-connect ~ * button, [role=dialog] button')].some(b=>b.textContent.trim()==='Connect'&&!b.disabled)`, 10000, 'early cancel: the connect step');
      if (atForm) {
        const pressed = await s.execAsync(
          `const done=arguments[arguments.length-1];const bs=()=>[...document.querySelectorAll('[role=dialog] button')];` +
            `const c=bs().filter(b=>b.textContent.trim()==='Connect'&&!b.disabled).pop();if(!c)return done({err:'no Connect'});c.click();` +
            `const t0=performance.now();const tick=()=>{const x=bs().filter(b=>b.textContent.trim()==='Cancel').pop();` +
            `if(x){const label=document.querySelector('.ig-connect')?.innerText??'';x.click();return done({ms:Math.round(performance.now()-t0),label})}` +
            `if(performance.now()-t0>3000)return done({err:'no Cancel'});setTimeout(tick,0)};tick()`,
        );
        check(!pressed.err && /Opening Google in your browser/.test(pressed.label ?? ''), `early cancel: Cancel was not pressed while Google was opening: ${JSON.stringify(pressed)}`);
        const back = await waitFor(`!!document.querySelector('.ig-connect[data-phase="form"]')`, 1500, 'early cancel: Cancel did not go back to the form at once');
        await sleep(2500);
        const still = await s.exec(`return document.querySelector('.ig-connect')?.getAttribute('data-phase') ?? null`);
        check(back && still === 'form', `early cancel: the connect step went back to ${still} after Cancel`);
        const jobs = (await ipc('job_list')).ok ?? [];
        check(!jobs.some((j) => j.kind === 'google_connect'), `early cancel: a sign-in is still running: ${JSON.stringify(jobs)}`);
        await u.shot('5c-connect-cancel-early');
      }
      await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>/^(Not now|Back)$/.test(b.textContent.trim())).forEach(b=>b.click())`);
      await sleep(400);
    }

    // Docs and Sheets row: stacked, so the label keeps its width at the 800 px minimum window.
    await s.exec(`document.querySelector('.st-pane').scrollTop=0`);
    const row = await s.exec(
      `const r=document.querySelector('[data-setting="google-docs-sheets"]');const t=r?.querySelector('.st-row-text');return r?{stacked:r.classList.contains('is-stacked'),labelW:t.getBoundingClientRect().width,rowW:r.getBoundingClientRect().width,text:r.innerText}:null`,
    );
    check(!!row && row.stacked && row.labelW > row.rowW * 0.8, `Docs and Sheets row layout: ${JSON.stringify(row)}`);
    check(!!row && !row.text.includes('Send to Google') && /choose Export at the top/.test(row.text), `Docs and Sheets row: ${row?.text}`);

    // The import dialog starts empty each time (it kept the last link: one click imported a duplicate).
    await u.click('Import a document');
    await waitFor(`!!document.querySelector('[data-google-import="doc"]')`, 10000, 'import dialog');
    const typed2 = await s.exec(`const i=document.querySelector('[data-google-import="doc"] input');return i?i.value:null`);
    if (typed2 !== null) {
      await u.fill('Document link', DOC_URL);
      await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Cancel').pop()?.click()`);
      await sleep(500);
      await u.click('Import a document');
      await sleep(600);
      check((await s.exec(`return document.querySelector('[data-google-import="doc"] input')?.value ?? ''`)) === '', 'the import dialog kept the last link');
    }
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>/^(Cancel|Not now)$/.test(b.textContent.trim())).pop()?.click()`);
    await sleep(500);

    // Export to Google from the page: the document's Export menu, then the export dialog with the one step to connect.
    await s.exec(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(400);
    await exportFromPage('Trip notes');
    await waitFor(`/Export to Google (Docs|Sheets)/.test([...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join(' ')) && !!document.querySelector('[data-google-export="connect"]')`, 10000, 'export dialog from the page Export menu');
    await u.shot('5b-export-from-page');
    const exp = await dialogText();
    check(/First, connect your Google account|Google opens in your browser/.test(exp) && /Connect Google/.test(exp), `export dialog: ${exp}`);
    check(!RAW.test(exp), `raw export text: ${exp}`);
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Not now').pop()?.click()`);
    await sleep(500);

    // ── Calendar: Connect Google with offline mode on is not a dead end.
    await setOffline(true);
    await u.route('#/calendar');
    await waitFor(`!!document.querySelector('.cal-google button')`, 20000, 'Calendar connect button');
    await u.clickSel('.cal-google button');
    await waitFor(`/Offline mode is on, so Ultranote can.t reach Google/.test(document.body.innerText)`, 10000, 'calendar connect offline banner');
    await u.shot('6-calendar-offline');
    await u.click('Turn off offline mode');
    await waitFor(`!/Offline mode is on, so Ultranote can.t reach Google/.test(document.body.innerText)`, 10000, 'offline banner did not go away');
    await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Not now').pop()?.click()`);
    await sleep(500);
    await u.route('#/settings/security');
    await waitFor(`document.querySelector('[role=switch][aria-label="Offline mode"]')?.getAttribute('aria-checked')==='false'`, 10000, '"Turn off offline mode" did not turn it off');
    await s.exec(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(400);

    // ── Tasks, Tune up: the Google Calendar step (Rust's manifest has no options) offers Connect / Not now.
    const inst = ((await ipc('lifeapp_instances', { workspaceId: ws })).ok ?? []).find((i) => i.appId === 'life-os');
    if (check(!!inst, 'Tasks is not installed')) {
      await u.route(`#/app/${inst.id}`);
      await u.click('Tune up', { ms: 20000 });
      let found = false;
      const seen = [];
      await waitFor(`[...document.querySelectorAll('.la-wiz button')].some(b=>b.textContent.trim().startsWith('Continue'))`, 20000, 'Tune up did not open');
      for (let i = 0; i < 16 && !found; i++) {
        found = await s.exec(`return /Show your Google Calendar\\?|Show Google Calendar on Home\\?/.test(document.querySelector('.la-wiz')?.innerText ?? '')`);
        if (!found) {
          seen.push(await s.exec(`return (document.querySelector('.la-wiz h2, .la-wiz h1, .la-wiz [class*=title]')?.innerText ?? '').slice(0, 60)`));
          const moved = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>b.textContent.trim().startsWith('Continue')&&!b.disabled);if(!b)return false;b.click();return true`);
          if (!moved) break;
          await sleep(600);
        }
      }
      if (check(found, `Tune up never reached the Google Calendar step (saw: ${seen.join(' / ')})`)) {
        const stepText = await u.text('.la-wiz');
        check(stepText.includes('Show my Google Calendar') && stepText.includes('Not now'), `calendar step choices: ${stepText.slice(0, 400)}`);
        await u.click('Show my Google Calendar');
        await waitFor(`!!document.querySelector('[data-google-step="connect"] button')`, 5000, 'calendar step Connect button');
        await u.shot('7-tasks-calendar-step');
        await u.clickSel('[data-google-step="connect"] button');
        await waitFor(`/Connect Google/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? '')`, 10000, 'calendar step connect dialog');
        await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()==='Not now').pop()?.click()`);
        await sleep(400);
        await u.click('Not now', { within: '.la-wiz' });
        check(!(await s.exec(`return !!document.querySelector('[data-google-step]')`)), '"Not now" still shows the connect box');
      }
    }

    // ── The 800 x 600 minimum window: the Docs and Sheets row keeps a readable label (it used to be 59 px wide, 341 px
    // tall, one or two words per line).
    await setWindowSize(s, port, 800, 600);
    await sleep(800);
    await u.route('#/settings/connections');
    await waitFor(`!!document.querySelector('[data-setting="google-docs-sheets"]')`, 15000, 'Connections at 800 px');
    await sleep(600);
    const narrow = await s.exec(
      `const r=document.querySelector('[data-setting="google-docs-sheets"]');const t=r.querySelector('.st-row-text').getBoundingClientRect();return {vw:innerWidth,labelW:Math.round(t.width),rowH:Math.round(r.getBoundingClientRect().height)}`,
    );
    await u.shot('8-connections-800');
    check(narrow.vw <= 820 && narrow.labelW >= 300 && narrow.rowH <= 200, `Docs and Sheets row at 800 px: ${JSON.stringify(narrow)}`);

    const errs = await u.errors();
    check(!errs.length, `console errors: ${errs.join(' | ').slice(0, 600)}`);
  } catch (e) {
    problems.push(`threw: ${e.message}`);
    await u.shot('fail').catch(() => undefined);
  } finally {
    await endSession(s);
  }
  await encrypted({ app, port, shots, check, problems });
  return problems;
}

/**
 * Encrypted workspace. There is no real Google account here, so `google_status` is answered in the page (`fakeCommand`
 * in lib/ipc.mjs, at Tauri's IPC: it works on the dev-server binary and on a release build alike); every other command
 * goes to the real backend.
 */
async function encrypted({ app, port, shots, check, problems }) {
  const s = await desktopSession({ app, port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: 'integrations-enc' });
  const dialogText = () => s.exec(`const d=[...document.querySelectorAll('[role=dialog]')];return d.length?d[d.length-1].innerText:''`);
  const press = (label) => s.exec(`const b=[...document.querySelectorAll('[role=dialog] button')].filter(b=>b.textContent.trim()===arguments[0]).pop();if(b&&!b.disabled){b.click();return true}return false`, [label]);
  const waitFor = async (expr, ms, what) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await s.exec(`return (${expr})`).catch(() => false)) return true;
      await sleep(200);
    }
    problems.push(`encrypted: timed out: ${what}`);
    return false;
  };
  const call = (cmd, req) =>
    s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done(v)).catch(()=>done(null))`, [cmd, req]);
  /** A new document, opened, then its top-bar Export menu → "Google Docs…" (the way in to export to Google). */
  const exportFromPage = async (title) => {
    const w = (await call('workspace_list', {}))?.[0]?.id;
    const p = (await call('page_create', { workspaceId: w, parentId: null, kind: 'doc', title }))?.meta;
    if (!check(!!p, `encrypted: could not create "${title}"`)) return false;
    await u.route(`#/page/${p.id}`);
    await waitFor(`!!document.querySelector('button[aria-label="Export"]')`, 15000, 'the page Export button');
    await sleep(400);
    await s.exec(`document.querySelector('button[aria-label="Export"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}))`);
    if (!(await waitFor(`[...document.querySelectorAll('[role=menuitem]')].some(e=>e.textContent.trim()==='Google Docs…')`, 5000, '"Google Docs…" in the page Export menu'))) return false;
    await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Google Docs…').click()`);
    return true;
  };
  /** Answer google_status with `status` (null restores the real one). */
  const fakeStatus = (status) => fakeCommand(s, 'google_status', status ?? undefined);
  const account = (scopes) => ({ id: '00000000-0000-4000-8000-0000000000aa', email: 'robin@example.com', scopes: ['openid', 'email', ...scopes], connectedAt: Date.now(), status: 'ok' });
  const CAL = 'https://www.googleapis.com/auth/calendar.readonly';
  const closeDialogs = async () => {
    for (let i = 0; i < 3; i++) {
      await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>/^(Cancel|Not now|Back|Done)$/.test(b.textContent.trim())).pop()?.click()`);
      await sleep(350);
    }
  };
  try {
    await waitBoot(s, u);
    await onboardEncrypted(s, u, { name: 'Robin', apps: ['Investments'], tasks: false, password: PASSWORD });

    // ── An account with only Calendar: importing a Doc asks for the password in the dialog, not a raw error.
    const faked = await fakeStatus({ clientConfigured: true, accounts: [account([CAL])], kept: [] });
    check(faked === true, `could not answer google_status in the page: ${faked}`);
    await u.route('#/settings/connections');
    await waitFor(`/Connected as robin@example.com/.test(document.querySelector('[data-setting="google"]')?.innerText ?? '')`, 15000, 'faked Google row');
    await u.click('Import a document');
    await waitFor(`!!document.querySelector('[data-google-import="doc"] input')`, 10000, 'import form');
    await u.fill('Document link', DOC_URL);
    await press('Import');
    await waitFor(`!!document.querySelector('[data-google-password]')`, 10000, 'import: password step');
    let t = await dialogText();
    await u.shot('1-import-password');
    check(/encrypted, so connecting a service needs your password/.test(t) && !RAW.test(t), `import password step: ${t}`);
    await u.fill('Password', 'not-the-password-at-all');
    await press('Continue');
    await waitFor(`/That password isn.t right/.test(document.body.innerText)`, 15000, 'wrong password message');
    await u.fill('Password', PASSWORD);
    await press('Continue');
    // The password opens the 5-minute window; the connect then reaches the real backend, which has neither the faked
    // account nor a client: a plain answer either way, never the raw re-auth text.
    await waitFor(`!document.querySelector('[data-google-password]') && /client ID first|isn.t connected any more|didn.t open|Waiting|Couldn.t reach|browser/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? '')`, 20000, 'import after the password');
    t = await dialogText();
    await u.shot('2-import-after-password');
    check(!RAW.test(t) && !/That password isn.t right/.test(t), `import after the password: ${t}`);
    await closeDialogs();

    // ── Export from a page's Export menu: same account, the window is still open, so no second password prompt.
    await s.exec(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(400);
    await exportFromPage('Budget notes');
    await waitFor(`/Export to Google (Docs|Sheets)/.test([...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join(' ')) && [...document.querySelectorAll('[role=dialog] button')].some(b=>b.textContent.trim()==='Export'&&!b.disabled)`, 10000, 'export dialog');
    await press('Export');
    await waitFor(`/client ID first|isn.t connected any more|didn.t open|Waiting|Couldn.t reach|browser|password/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? '')`, 20000, 'export answer');
    t = await dialogText();
    await u.shot('3-export');
    check(!RAW.test(t), `export on an encrypted workspace: ${t}`);
    await closeDialogs();

    // ── The client was deleted (Saved keys) but the account remains: said on the row and in the dialogs.
    await fakeStatus({ clientConfigured: false, accounts: [account([CAL, 'https://www.googleapis.com/auth/documents.readonly'])], kept: [] });
    await u.route('#/settings/security');
    await sleep(400);
    await u.route('#/settings/connections');
    await waitFor(`/sign-in client was deleted/.test(document.querySelector('[data-setting="google"]')?.innerText ?? '')`, 15000, 'client-deleted Google row');
    const row = await u.text('[data-setting="google"]');
    check(row.includes('Add client') && !/Connected as/.test(row), `client-deleted row: ${row}`);
    await u.click('Import a document');
    await waitFor(`!!document.querySelector('[data-google-import="connect"]')`, 10000, 'import: client deleted');
    t = await dialogText();
    check(/sign-in client was deleted/.test(t) && t.includes('Set up Google'), `import dialog, client deleted: ${t}`);
    await u.shot('4-client-deleted');
    await closeDialogs();

    // ── Calendar events kept from a disconnected account have their own row (and stay out of Saved keys).
    await fakeStatus({ clientConfigured: true, accounts: [], kept: [{ accountId: '00000000-0000-4000-8000-0000000000bb', email: 'old@example.com' }] });
    await u.route('#/settings/security');
    await sleep(400);
    await u.route('#/settings/connections');
    await waitFor(`!!document.querySelector('[data-setting="google-kept"]')`, 15000, 'kept events row');
    const kept = await u.text('[data-setting="google-kept"]');
    check(kept.includes('Saved Google Calendar events') && kept.includes('old@example.com') && kept.includes('no longer update') && kept.includes('Delete'), `kept row: ${kept}`);
    await fakeStatus(null);

    // ── Investments setup, market data step: plain choices with a description (EE-N06): "Free prices, no key needed"
    // (nothing to set up) and "Add my own keys" (Finnhub or Tiingo). The old jargon must not come back.
    const ws = await s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('workspace_list',{req:{}}).then(v=>done(v[0].id)).catch(()=>done(null))`);
    const insts = await s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('lifeapp_instances',{req:{workspaceId:arguments[0]}}).then(done).catch(()=>done([]))`, [ws]);
    const pf = (insts ?? []).find((i) => i.appId === 'portfolio');
    if (check(!!pf, 'Investments is not installed')) {
      // Investments' own hub has no Tune up button; the Apps page has one per app.
      await u.route('#/lifeapps');
      await waitFor(`!!document.querySelector('[aria-label="Tune up Investments"]')`, 20000, 'Apps page: Tune up Investments');
      await u.clickSel('[aria-label="Tune up Investments"]');
      await waitFor(`[...document.querySelectorAll('.la-wiz button')].some(b=>b.textContent.trim().startsWith('Continue'))`, 20000, 'Investments Tune up did not open');
      let found = false;
      for (let i = 0; i < 16 && !found; i++) {
        found = await s.exec(`return /Free prices, no key needed|Keyless/.test(document.querySelector('.la-wiz')?.innerText ?? '')`);
        if (!found) {
          const moved = await s.exec(`const b=[...document.querySelectorAll('.la-wiz button')].find(b=>b.textContent.trim().startsWith('Continue')&&!b.disabled);if(!b)return false;b.click();return true`);
          if (!moved) break;
          await sleep(600);
        }
      }
      if (check(found, 'Tune up never reached the market data step')) {
        const step = await u.text('.la-wiz');
        await u.shot('5-market-step');
        check(step.includes('Free prices, no key needed') && step.includes('Nothing to set up') && step.includes('Add my own keys') && step.includes('Finnhub or Tiingo'), `market step: ${step.slice(0, 500)}`);
        check(!/Keyless|Use my provider keys/.test(step), `market step jargon: ${step.slice(0, 500)}`);
      }
    }

    const errs = await u.errors();
    check(!errs.length, `encrypted: console errors: ${errs.join(' | ').slice(0, 600)}`);
  } catch (e) {
    problems.push(`encrypted: threw: ${e.message}`);
    await u.shot('fail').catch(() => undefined);
  } finally {
    await endSession(s);
  }
}
