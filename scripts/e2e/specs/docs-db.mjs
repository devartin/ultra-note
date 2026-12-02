// Documents and databases on the real desktop backend (Ultranote 1.0 docs-db lane). Checks content, not only the
// absence of errors:
//   1. today's note (Home) does not tick Getting Started's "Write a document"; a new document does, and starts with the
//      workspace's page defaults (EE-14);
//   2. the "/" menu lists everyday blocks in plain words, "/db" finds databases first (ED-25, ED-17); empty columns are
//      outlined (ED-26);
//   3. a plain click on a link shows where it goes with Open / Edit / Remove; Open and Ctrl+click both ask first,
//      offer "Always open links to …" and show no look-alike warning for a plain host (ED-08, ED-N02, DB-13);
//   4. "/board" makes an inline database named "Board"; undoing the insert moves it to Trash, redo restores it
//      (ED-19, ED-N07);
//   5. date mentions keep their date, backlink snippets name the pages they mention (ED-29); "@tom" already offers
//      Tomorrow, first, and Enter inserts the date (ED-17);
//   6. a document left blank is removed when you go elsewhere, but a blank "/page" sub-page stays (its parent links to
//      it) and opens from that link; the sidebar's New → Database clicked with the mouse focuses the title and keeps
//      the name typed (DB-20); a database made with New and left as it came is removed too (ED-29);
//   7. database cells: Escape keeps the keyboard in the table and saves the text, a secret stores a value, a formula
//      over money shows money, the toolbar has labels, a view renames from its tab's menu (DB-09, DB-03, DB-26, DB-29,
//      DB-24); a date-time cell follows the 24-hour clock from Settings;
//   8. a database made from Ctrl+K while another is open gets its title focused and named (DB-20); (in 7) a formula
//      dividing numbers reads rounded (0.0491, not 0.04906976744186046);
//   7b. after dragging a table column and after moving an event in the calendar view, the next real click works the
//      first time (the drag's click guard never stays armed when WebKit sends no click); 7c. an uploaded image as a
//      database's icon shows in its header;
//   9. words typed just before the window closes (Alt+F4, the app running on its own) are kept (ED-04).
// Port: E2E_PORT (default 5100; the native port is E2E_PORT + 1).
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome, holdDevReloads } from '../lib/flows.mjs';
import { nativeClick } from '../lib/shell.mjs';
import { setImageIcon } from './sheets-grid.mjs';

export const name = 'docs-db';

async function invoke(s, cmd, req) {
  const r = await s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:true,v:v===undefined?null:JSON.parse(JSON.stringify(v))}),e=>done({ok:false,e:JSON.stringify(e)}))`,
    [cmd, req],
  );
  if (!r.ok) throw new Error(`${cmd}: ${r.e}`);
  return r.v;
}

async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    try {
      last = await fn();
    } catch (e) {
      last = e;
    }
    if (last === true) return true;
    await sleep(250);
  }
  throw new Error(`timed out: ${what}${last && last !== false ? ` (${last.message ?? JSON.stringify(last)})` : ''}`);
}

const SHIFTED = { '(': '9', ')': '0', '"': "'", '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '<': ',', '>': '.', '?': '/', '~': '`' };
/** Types text with Shift for capitals and shifted symbols (WebKitWebDriver drops the implicit shift). */
async function typeText(s, text) {
  for (const ch of text) {
    const base = SHIFTED[ch] ?? (/[A-Z]/.test(ch) ? ch.toLowerCase() : null);
    if (base) await s.chord([KEY.shift], base);
    else await s.keys(ch);
  }
}

async function realClick(s, css, txt = '', ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await s.exec(
      `document.querySelectorAll('[data-e2e-x]').forEach(e=>e.removeAttribute('data-e2e-x'));const els=[...document.querySelectorAll(arguments[0])].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&(e.innerText||e.getAttribute('aria-label')||'').replace(/\\s+/g,' ').includes(arguments[1])});const e=els.find(e=>(e.innerText||'').trim().split('\\n')[0].trim()===arguments[1])||els[0];if(!e)return false;e.setAttribute('data-e2e-x','1');return true`,
      [css, txt],
    );
    if (ok) {
      await s.click(await s.find('[data-e2e-x="1"]'));
      return true;
    }
    await sleep(200);
  }
  throw new Error(`no ${css} with "${txt}"`);
}

/** Real pointer actions (`[{type:'pointerMove'…}]`), released afterwards. */
async function pointer(s, actions, keys = null) {
  const all = [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions }];
  if (keys) all.push({ type: 'key', id: 'kb', actions: keys });
  await s.actions(all);
}

async function newThing(s, u, label) {
  await nativeClick(s, '.emp-sb-new');
  await u.click(label, { within: '[role=menu]' });
}

const routeId = async (s) => (await s.exec('return location.hash')).split('/')[2] ?? '';
const dialogs = (s) => s.exec(`return [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(d=>d.innerText.replace(/\\s+/g,' ')).join(' | ')`);
const active = (s) => s.exec(`const a=document.activeElement;return a?(a.tagName+' '+(a.className||'').toString()):''`);
const ROW = (t) => ({ t: 'text', v: [{ text: t }] });
const caretEnd = (s) =>
  s.exec(`const p=document.querySelector('.ProseMirror');const r=document.createRange();r.selectNodeContents(p);r.collapse(false);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);p.focus()`);
const blk = (n, id) => ({ type: 'blockContainer', attrs: { id }, content: [n] });
const docOf = (...nodes) => ({ type: 'doc', attrs: { schemaVersion: 1 }, content: [{ type: 'blockGroup', content: nodes.map((n, i) => blk(n, `blk${String(i).padStart(9, '0')}`)) }] });

/** The visible "Ultranote" X window of process `pid`. */
function windowOf(pid) {
  try {
    const out = execFileSync('xdotool', ['search', '--all', '--onlyvisible', '--pid', String(pid), '--name', '^Ultranote'], { encoding: 'utf8' }).trim();
    return out.split('\n').filter(Boolean).pop() ?? null;
  } catch {
    return null;
  }
}

const portOpen = async (port) => {
  try {
    await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(800) });
    return true;
  } catch {
    return false;
  }
};

async function relaunch({ app, port, dataHome }) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    for (let i = 0; i < 40 && ((await portOpen(port)) || (await portOpen(port + 1))); i++) await sleep(250);
    await sleep(500);
    try {
      return await Promise.race([
        desktopSession({ app, port, nativePort: port + 1, dataHome }),
        sleep(90000).then(() => {
          throw new Error('the relaunch did not answer in 90 s');
        }),
      ]);
    } catch (e) {
      last = e;
      await endSession({ end: async () => undefined, dataHome });
      await sleep(1500);
    }
  }
  throw last;
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5100);
  const app = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';
  const dataHome = mkdtempSync(join(tmpdir(), 'ultranote-e2e-docsdb-'));
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  let s = await desktopSession({ app, port, nativePort: port + 1, dataHome });
  s.actions = (actions) =>
    fetch(`http://127.0.0.1:${port}/session/${s.id}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actions }) }).then(() =>
      fetch(`http://127.0.0.1:${port}/session/${s.id}/actions`, { method: 'DELETE' }),
    );
  let u = ui(s, { shotsDir: shots, prefix: name });
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { tasks: false });
    await u.hookErrors();
    const ws = (await invoke(s, 'workspace_list', {}))[0].id;
    const pages = async () => (await invoke(s, 'workspace_open', { id: ws })).pages;

    // ── 1. Today's note does not tick "Write a document"; a new document does and follows the page defaults
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    await invoke(s, 'daily_note_open', { date: iso });
    check(!(await invoke(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'create_page' })), 'opening today’s note ticked “Write a document”');
    await invoke(s, 'workspace_update', { id: ws, patch: { defaults: { font: 'serif', fullWidth: true, smallText: false } } });
    await newThing(s, u, 'Document');
    await waitFor(async () => /^#\/page\//.test(await s.exec('return location.hash')), 8000, 'the new document opens');
    const docId = await routeId(s);
    const docMeta = (await invoke(s, 'page_get_meta', { ids: [docId] }))[0];
    check(docMeta.flags.font === 'serif' && docMeta.flags.fullWidth === true, `a new document ignores the page defaults: ${JSON.stringify(docMeta.flags)}`);
    await invoke(s, 'workspace_update', { id: ws, patch: { defaults: { font: 'sans', fullWidth: false, smallText: false } } });
    await waitFor(async () => !!(await invoke(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'create_page' })), 5000, 'a new document ticks “Write a document”').catch((e) => problems.push(e.message));

    // ── 2. The "/" menu
    await waitFor(() => s.exec(`return !!document.activeElement && document.activeElement.closest('.emp-page-head') !== null`), 15000, 'the new document’s title has focus');
    await typeText(s, 'Field notes');
    await s.keys(KEY.enter);
    await sleep(300);
    await s.keys('/');
    await sleep(600);
    const root = await s.exec(`return [...document.querySelectorAll('.emp-slash-item, [role=option]')].map(e=>e.querySelector('.emp-slash-title')?.innerText.trim()||e.innerText.split('\\n')[0].trim())`);
    check(root.length > 10 && root.length <= 32, `the "/" menu lists ${root.length} items`);
    for (const want of ['Text', 'Heading 1', 'To-do list', 'Table', 'Board', 'Image', 'Spreadsheet']) check(root.includes(want), `the "/" menu lacks “${want}” (${root.join(', ')})`);
    for (const jargon of ['Linked view of database', 'Database full page', 'Life app…', '5 columns', 'KPI']) check(!root.includes(jargon), `the "/" menu still shows “${jargon}”`);
    await typeText(s, 'db');
    await sleep(500);
    const db = await s.exec(`return [...document.querySelectorAll('.emp-slash-item, [role=option]')].map(e=>e.querySelector('.emp-slash-title')?.innerText.trim()||e.innerText.split('\\n')[0].trim())`);
    check(db.length > 0 && !db.slice(0, 4).some((t) => /background|colou?r/i.test(t)), `"/db" ranks: ${db.slice(0, 6).join(', ')}`);
    await s.keys(KEY.escape);
    await sleep(200);
    // Columns: "/columns" inserts two outlined columns.
    await caretEnd(s);
    await s.keys(KEY.enter);
    await typeText(s, '/columns');
    await sleep(600);
    await s.keys(KEY.enter);
    await sleep(700);
    const cols = await s.exec(`return [...document.querySelectorAll('.ProseMirror .emp-column')].map(c=>getComputedStyle(c).outlineStyle)`);
    check(cols.length === 2 && cols.every((o) => o === 'dashed'), `empty columns are not outlined: ${JSON.stringify(cols)}`);
    await u.shot('2-columns');

    // ── 3. Links
    const linkDoc = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Links', doc: docOf({ type: 'paragraph', content: [{ type: 'text', text: 'Visit ' }, { type: 'text', text: 'example', marks: [{ type: 'link', attrs: { href: 'https://example.com/path' } }] }, { type: 'text', text: ' today.' }] }) })).meta;
    await u.route(`#/page/${linkDoc.id}`);
    await waitFor(() => s.exec(`return !!document.querySelector('.ProseMirror a[href]')`), 8000, 'the link renders');
    await u.clearErrors();
    const a = await s.exec(`const a=document.querySelector('.ProseMirror a[href]');const r=a.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
    await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: a.x, y: a.y, duration: 30 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
    await waitFor(async () => /example\.com/.test(await s.exec(`return document.querySelector('.emp-link-card')?.innerText||''`)), 4000, 'a plain click shows the link card').catch((e) => problems.push(e.message));
    const card = await s.exec(`return document.querySelector('.emp-link-card')?.innerText.replace(/\\s+/g,' ')||''`);
    check(/Open/.test(card) && /Edit/.test(card) && /Remove/.test(card), `link card: ${card}`);
    await u.shot('3-link-card');
    await realClick(s, '.emp-link-card button', 'Open');
    await waitFor(async () => /Open this link in your browser/.test(await dialogs(s)), 5000, 'Open asks first').catch((e) => problems.push(e.message));
    let prompt = await dialogs(s);
    check(/Always open links to example\.com/.test(prompt), `the link prompt offers no “Always open”: ${prompt}`);
    check(!/imitate another site/.test(prompt), 'the link prompt warns about a look-alike address for example.com');
    await realClick(s, '[role=dialog] button, [role=alertdialog] button', 'Cancel');
    await sleep(500);
    // Ctrl+click opens the same prompt without the webview's own link handling (no "can not be cloned" rejection).
    await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: a.x, y: a.y, duration: 0 }, { type: 'pause', duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }, { type: 'pause', duration: 0 }], [
      { type: 'keyDown', value: KEY.ctrl },
      { type: 'pause', duration: 0 },
      { type: 'pause', duration: 0 },
      { type: 'pause', duration: 0 },
      { type: 'keyUp', value: KEY.ctrl },
    ]);
    await waitFor(async () => /Open this link in your browser/.test(await dialogs(s)), 5000, 'Ctrl+click asks first').catch((e) => problems.push(e.message));
    await realClick(s, '[role=dialog] button, [role=alertdialog] button', 'Cancel').catch(() => undefined);
    await sleep(400);
    const linkErrs = (await u.errors()).filter((e) => /cloned/.test(e));
    check(!linkErrs.length, `link click errors: ${linkErrs.join(' | ')}`);

    // ── 4. Inline databases live with their block
    await u.route(`#/page/${docId}`);
    await waitFor(() => s.exec(`return !!document.querySelector('.ProseMirror')`), 8000, 'the document opens');
    await sleep(400);
    await caretEnd(s);
    await s.keys(KEY.enter);
    await typeText(s, '/board');
    await sleep(600);
    await s.keys(KEY.enter);
    const kids = async () => (await pages()).filter((p) => p.parentId === docId && p.kind === 'database');
    await waitFor(async () => (await kids()).some((p) => p.title === 'Board' && p.flags.inline), 8000, 'the board is named “Board”').catch((e) => problems.push(e.message));
    const board = (await kids()).find((p) => p.title === 'Board');
    await sleep(600);
    await caretEnd(s);
    await s.chord([KEY.ctrl], 'z');
    await sleep(2800);
    const trash = await invoke(s, 'trash_list', { workspaceId: ws });
    check(!!board && trash.some((p) => p.id === board.id), 'undoing “/board” leaves its database outside Trash');
    await s.chord([KEY.ctrl, KEY.shift], 'z');
    await sleep(1500);
    check(!!board && (await kids()).some((p) => p.id === board.id), 'redo does not bring the database back');

    // ── 5. Date mentions and backlinks
    const plan = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Plan' })).meta;
    const budget = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Budget' })).meta;
    const in3 = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3);
    const in3iso = `${in3.getFullYear()}-${String(in3.getMonth() + 1).padStart(2, '0')}-${String(in3.getDate()).padStart(2, '0')}`;
    const src = (
      await invoke(s, 'page_create', {
        workspaceId: ws,
        parentId: null,
        kind: 'doc',
        title: 'Source',
        doc: docOf({
          type: 'paragraph',
          content: [
            { type: 'text', text: 'See ' },
            { type: 'mention', attrs: { kind: 'page', pageId: plan.id } },
            { type: 'text', text: ' and also ' },
            { type: 'mention', attrs: { kind: 'page', pageId: budget.id } },
            { type: 'text', text: ' by ' },
            { type: 'mention', attrs: { kind: 'date', date: { start: in3iso, time: false } } },
          ],
        }),
      })
    ).meta;
    await u.route(`#/page/${src.id}`);
    await waitFor(() => s.exec(`return document.querySelectorAll('.ProseMirror .emp-mention').length === 3`), 8000, 'the mentions render');
    const dateText = await s.exec(`return document.querySelector('.ProseMirror .emp-mention[data-kind=date]')?.innerText.trim()||''`);
    const mon = in3.toLocaleString('en-US', { month: 'short' });
    check(new RegExp(`${mon} ${in3.getDate()}`).test(dateText), `a date mention three days ahead reads “${dateText}” (no date)`);
    const bl = await invoke(s, 'page_backlinks', { id: plan.id });
    check(bl.length === 1 && /@Plan/.test(bl[0].snippet) && /@Budget/.test(bl[0].snippet), `backlink snippet: ${JSON.stringify(bl.map((b) => b.snippet))}`);
    // "@tom" is on its way to "tomorrow": the date comes first, before pages that only contain the word.
    await caretEnd(s);
    await s.keys(KEY.enter);
    await typeText(s, '@tom');
    await sleep(900);
    const mentionRows = await s.exec(`return [...document.querySelectorAll('.emp-slash-item, [role=option]')].map(e=>e.innerText.replace(/\\s+/g,' ').trim())`);
    check(/^Tomorrow/.test(mentionRows[0] ?? ''), `"@tom" lists ${JSON.stringify(mentionRows.slice(0, 3))} (Tomorrow is not first)`);
    await s.keys(KEY.enter);
    await sleep(600);
    const dates = await s.exec(`return document.querySelectorAll('.ProseMirror .emp-mention[data-kind=date]').length`);
    check(dates === 2, `Enter on "@tom" did not insert a date (${dates} date mentions)`);

    // ── 6. A document left blank goes away
    const before = await routeId(s);
    await newThing(s, u, 'Document');
    await waitFor(async () => /^#\/page\//.test(await s.exec('return location.hash')) && (await routeId(s)) !== before, 8000, 'the blank document opens');
    const blank = await routeId(s);
    await sleep(800);
    await u.route('#/home');
    await waitFor(async () => !(await pages()).some((p) => p.id === blank), 6000, 'a blank document is removed when you leave it').catch((e) => problems.push(e.message));
    // A "/page" sub-page left blank stays: its parent shows a link to it.
    const holder = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Blocks test' })).meta;
    await u.route(`#/page/${holder.id}`);
    await waitFor(() => s.exec(`return !!document.querySelector('.ProseMirror')`), 8000, 'the parent document opens');
    await sleep(400);
    await caretEnd(s);
    await typeText(s, '/page');
    await sleep(700);
    await s.keys(KEY.enter);
    await waitFor(async () => (await routeId(s)) !== holder.id && /^#\/page\//.test(await s.exec('return location.hash')), 8000, 'the sub-page opens');
    const sub = await routeId(s);
    await sleep(800);
    await s.exec('history.back()');
    await waitFor(async () => (await routeId(s)) === holder.id, 8000, 'Back returns to the parent');
    await sleep(1500);
    const subMeta = await invoke(s, 'page_get_meta', { ids: [sub] });
    check(subMeta.length === 1 && !subMeta[0].deletedAt, `a blank "/page" sub-page was removed (${JSON.stringify(subMeta)}) while its parent links to it`);
    await u.route(`#/page/${sub}`);
    await sleep(1500);
    check(!/doesn.t exist|in Trash/.test(await s.exec('return document.body.innerText')), 'the parent’s link opens a missing page');
    // The sidebar's New → Database with the mouse (WebDriver element clicks: real pointer events): the menu hands
    // focus back to its button as it closes, after the page has mounted; the title keeps it and the name is saved.
    await u.route('#/home');
    await sleep(800);
    await nativeClick(s, '.emp-sb-new');
    await realClick(s, '[role=menuitem]', 'Database');
    await waitFor(async () => /^#\/db\//.test(await s.exec('return location.hash')), 8000, 'New → Database opens the database');
    await sleep(1200);
    check(/edb-page-title/.test(await active(s)), `after New → Database with the mouse the focus is on ${await active(s)}`);
    await typeText(s, 'Reading list');
    await s.keys(KEY.enter);
    await sleep(800);
    const mouseDb = await routeId(s);
    const md = (await invoke(s, 'page_get_meta', { ids: [mouseDb] }))[0];
    check(md?.kind === 'database' && md?.title === 'Reading list', `New → Database with the mouse made “${md?.title}” (${md?.kind})`);
    // New → Database left as it came goes away too.
    await u.route('#/home');
    await sleep(800);
    await newThing(s, u, 'Database');
    await waitFor(async () => /^#\/db\//.test(await s.exec('return location.hash')), 8000, 'the new database opens');
    const blankDb = await routeId(s);
    await sleep(800);
    await u.route('#/home');
    await waitFor(async () => !(await pages()).some((p) => p.id === blankDb), 6000, 'a database left as it came is removed when you leave it').catch((e) => problems.push(e.message));

    // ── 7. Database cells
    const dbc = await invoke(s, 'db_create', {
      workspaceId: ws,
      parentId: null,
      title: 'Contacts',
      inline: false,
      properties: [
        { name: 'Notes', type: 'text' },
        { name: 'Token', type: 'secret' },
        { name: 'Price', type: 'money', config: { currency: 'USD' } },
        { name: 'When', type: 'date' },
      ],
    });
    const sc = await invoke(s, 'db_get_schema', { id: dbc.page.id });
    const P = Object.fromEntries(sc.properties.map((p) => [p.name, p]));
    const title = sc.database.primaryPropId;
    await invoke(s, 'db_row_create', { databaseId: dbc.page.id, values: { [title]: ROW('Alpha'), [P.Price.id]: { t: 'money', v: '19.99', cur: 'USD' }, [P.When.id]: { t: 'date', v: { start: '2026-11-26T15:30:00.000Z', time: true } } } });
    const fx = await invoke(s, 'db_property_create', { databaseId: dbc.page.id, name: 'Double', type: 'formula', config: { expression: `prop("#${P.Price.id}") * 2` } });
    const ratio = await invoke(s, 'db_property_create', { databaseId: dbc.page.id, name: 'Ratio', type: 'formula', config: { expression: '2.11 / 43' } });
    const ratioCell = (await invoke(s, 'db_query', { databaseId: dbc.page.id, window: { offset: 0, limit: 5 }, reqId: 7 })).rows[0]?.values[ratio.id];
    check(ratioCell?.v?.display === '0.0491', `a formula dividing numbers reads “${ratioCell?.v?.display}”`);
    await invoke(s, 'db_view_update', { id: sc.views[0].id, patch: { visibleProps: [title, P.Notes.id, P.Token.id, P.Price.id, fx.id, P.When.id] } });
    // ── 7b. A drag never eats the next click. WebKit sends no click when a drag ends over another element than the one
    // it started on, so the guard that swallows a drag's own click must not stay armed and eat the person's next real
    // click: after dragging a table column and after moving an event in the calendar view, one real click on the
    // sidebar's Home opens Home. (Before step 7's reload: after a `location.reload()` WebKitWebDriver's pointer actions
    // stop producing pointerdown, and no drag would start.) A database of its own, so step 7's cells stay as they are.
    {
      const centreOf = (css, text = '') =>
        s.exec(
          `const e=[...document.querySelectorAll(arguments[0])].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&(!arguments[1]||(e.innerText||'').trim().split('\\n')[0].trim()===arguments[1])});if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`,
          [css, text],
        );
      const drag = (from, to) =>
        pointer(s, [
          { type: 'pointerMove', origin: 'viewport', x: from.x, y: from.y, duration: 0 },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerMove', origin: 'viewport', x: from.x + (to.x >= from.x ? 12 : -12), y: from.y + (to.y > from.y ? 8 : to.y < from.y ? -8 : 0), duration: 60 },
          { type: 'pointerMove', origin: 'viewport', x: to.x, y: to.y, duration: 240 },
          { type: 'pause', duration: 120 },
          { type: 'pointerUp', button: 0 },
        ]);
      const nextClickOpensHome = async (what) => {
        await sleep(700);
        const home = await centreOf('aside.emp-sidebar button', 'Home');
        if (!home) return check(false, `no Home row in the sidebar after ${what}`);
        await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: home.x, y: home.y, duration: 20 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
        const ok = await waitFor(async () => (await s.exec('return location.hash')) === '#/home', 2500, 'Home').then(() => true, () => false);
        check(ok, `after ${what}, the next click on Home did nothing (the drag's click guard ate it)`);
      };
      // Today as the app sees it, so the event is in the month the calendar opens on, whatever the date.
      const today = await s.exec(`const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
      const trips = await invoke(s, 'db_create', { workspaceId: ws, parentId: null, title: 'Trips', inline: false, properties: [{ name: 'Notes', type: 'text' }, { name: 'Price', type: 'number' }, { name: 'When', type: 'date' }] });
      const ts = await invoke(s, 'db_get_schema', { id: trips.page.id });
      const T = Object.fromEntries(ts.properties.map((p) => [p.name, p]));
      await invoke(s, 'db_row_create', { databaseId: trips.page.id, values: { [ts.database.primaryPropId]: ROW('Lisbon'), [T.When.id]: { t: 'date', v: { start: today, time: false } } } });
      await invoke(s, 'db_view_update', { id: ts.views[0].id, patch: { visibleProps: [ts.database.primaryPropId, T.Notes.id, T.Price.id, T.When.id] } });
      await u.route(`#/page/${trips.page.id}`);
      await waitFor(() => s.exec(`return !!document.querySelector('.edb-table [role=columnheader]')`), 15000, 'the table opens');
      await sleep(600);
      const from = await centreOf('.edb-table [role=columnheader]', 'Notes');
      const to = await centreOf('.edb-table [role=columnheader]', 'Price');
      if (!from || !to) check(false, 'the Notes and Price columns are not on screen');
      else {
        await drag(from, to);
        // The drag really happened (else the click below proves nothing): Notes now comes after Price.
        const order = async () => (await invoke(s, 'db_get_schema', { id: trips.page.id })).views[0].visibleProps;
        await waitFor(async () => {
          const o = await order();
          return o.indexOf(T.Notes.id) > o.indexOf(T.Price.id);
        }, 4000, 'dragging Notes past Price reorders the columns').catch((e) => problems.push(e.message));
        await nextClickOpensHome('dragging a table column');
      }
      const cal = await invoke(s, 'db_view_create', { databaseId: trips.page.id, name: 'Calendar', layout: 'calendar' });
      await invoke(s, 'db_view_update', { id: cal.id, patch: { calendar: { dateProp: T.When.id, showWeekends: true } } });
      await u.route(`#/db/${trips.page.id}/v/${cal.id}`);
      await waitFor(() => s.exec(`return !!document.querySelector('.edb-cal .edb-ev')`), 15000, 'the event shows in the calendar view').catch((e) => problems.push(e.message));
      await sleep(600);
      const ev = await centreOf('.edb-cal .edb-ev');
      // The next day in the same week row (or the day before on the row's last day).
      const target = await s.exec(
        `const t=arguments[0];const days=[...document.querySelectorAll('.edb-cal [data-day]')].map(e=>e.dataset.day);const i=days.indexOf(t);if(i<0)return null;const k=days[i+1]&&i%7<6?days[i+1]:days[i-1];const e=document.querySelector('.edb-cal [data-day="'+k+'"]');const r=e.getBoundingClientRect();return {key:k,x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height-10)}`,
        [today],
      );
      if (!ev || !target) check(false, 'no event or no neighbouring day in the calendar view');
      else {
        await drag(ev, target);
        const when = async () => JSON.stringify((await invoke(s, 'db_query', { databaseId: trips.page.id, window: { offset: 0, limit: 5 }, reqId: Math.floor(Math.random() * 1e6) })).rows[0]?.values[T.When.id] ?? null);
        await waitFor(async () => (await when()).includes(target.key), 4000, `the event moves to ${target.key}`).catch((e) => problems.push(e.message));
        await nextClickOpensHome('moving an event in the calendar view');
      }
      await u.shot('7b-drag-then-click');
    }

    await invoke(s, 'settings_set_vault', { patch: { clock: 24 } });
    await s.exec('location.hash = arguments[0]; location.reload()', [`#/page/${dbc.page.id}`]);
    await sleep(2500);
    await waitFor(() => s.exec(`return !!document.querySelector('.edb-table [role=gridcell]')`), 20000, 'the database opens after reload');
    await holdDevReloads(s);
    await u.hookErrors();
    const col = (n) => s.exec(`return [...document.querySelectorAll('[role=columnheader]')].findIndex(h=>h.innerText.trim()===arguments[0])`, [n]);
    const cellText = async (n) => s.exec(`const c=document.querySelector('.edb-table [role=gridcell][data-col="'+arguments[0]+'"]');return c?c.innerText.trim():null`, [await col(n)]);
    const cellAt = async (n) => {
      const c = await col(n);
      return s.exec(`const c=document.querySelector('.edb-table [role=gridcell][data-col="'+arguments[0]+'"]');c.scrollIntoView({block:'nearest',inline:'center'});const r=c.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`, [c]);
    };
    const dbl = async (n) => {
      const p = await cellAt(n);
      await sleep(200);
      await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: p.x, y: p.y, duration: 20 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }, { type: 'pause', duration: 60 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      await sleep(600);
    };
    check((await cellText('Double')) === '$39.98', `a formula over money shows “${await cellText('Double')}”`);
    const when = await cellText('When');
    check(/\d{2}:\d{2}/.test(when ?? '') && !/[AP]M/.test(when ?? ''), `a date-time cell ignores the 24-hour clock: “${when}”`);
    const tools = await s.exec(`return [...document.querySelectorAll('.edb-toolbar .edb-tool')].map(b=>b.innerText.trim()).filter(Boolean)`);
    for (const t of ['Filter', 'Sort', 'Group', 'Properties']) check(tools.includes(t), `the database toolbar has no “${t}” label (${tools.join(', ')})`);
    await dbl('Notes');
    await typeText(s, 'hello');
    await s.keys(KEY.escape);
    await sleep(600);
    check(/edb-table/.test(await active(s)), `Escape from a cell leaves focus on ${await active(s)}`);
    const rows = async () => (await invoke(s, 'db_query', { databaseId: dbc.page.id, window: { offset: 0, limit: 10 }, reqId: Math.floor(Math.random() * 1e6) })).rows;
    check(JSON.stringify((await rows())[0].values[P.Notes.id] ?? null).includes('hello'), 'Escape lost the text typed in a cell');
    await dbl('Token');
    check(/password/.test(await s.exec(`return document.activeElement?.type||''`)), `the secret editor is not focused (${await active(s)})`);
    await typeText(s, 'hunter22');
    await s.keys(KEY.enter);
    await sleep(800);
    check(JSON.stringify((await rows())[0].values[P.Token.id] ?? null).includes('••••'), `a secret was not stored: ${JSON.stringify((await rows())[0].values[P.Token.id])}`);
    // Rename the view from its tab's context menu.
    const tab = await s.exec(`const t=document.querySelector('.edb-tab');const r=t.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
    await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: tab.x, y: tab.y, duration: 20 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }]);
    await sleep(500);
    await realClick(s, '[role=menuitem]', 'Rename');
    await sleep(600);
    await typeText(s, 'People');
    await s.keys(KEY.enter);
    await waitFor(async () => (await invoke(s, 'db_get_schema', { id: dbc.page.id })).views.some((v) => v.name === 'People'), 5000, 'the view renames from its tab menu').catch((e) => problems.push(e.message));
    await u.shot('7-database');
    await invoke(s, 'settings_set_vault', { patch: { clock: 12 } });

    // ── 7c. A database whose icon is an uploaded image shows that image in its header (not the database glyph).
    {
      await setImageIcon(s, dbc.page.id);
      await u.route(`#/db/${dbc.page.id}`);
      const img = await waitFor(() => s.exec(`const i=document.querySelector('.edb-page-icon img');return !!(i&&i.complete&&i.naturalWidth>0)`), 10000, 'the image icon').then(() => true, () => false);
      check(img, `the database header shows ${await s.exec(`return document.querySelector('.edb-page-icon')?.innerHTML.slice(0,80)||'nothing'`)} instead of its image icon`);
      await u.shot('7c-image-icon');
    }

    // ── 8. Ctrl+K → New database while a database is open: its title takes the name
    await s.chord([KEY.ctrl], 'k');
    await sleep(600);
    await typeText(s, 'New database');
    await sleep(600);
    await s.keys(KEY.enter);
    await waitFor(async () => /edb-page-title/.test(await active(s)), 8000, 'the new database title has focus').catch((e) => problems.push(e.message));
    await typeText(s, 'Books to read');
    await s.keys(KEY.enter);
    await sleep(800);
    const newDb = await routeId(s);
    const nm = (await invoke(s, 'page_get_meta', { ids: [newDb] }))[0];
    check(nm?.title === 'Books to read', `the new database is called “${nm?.title}”`);

    const errs = (await u.errors()).filter((e) => !/ResizeObserver loop/.test(e));
    check(!errs.length, `console errors: ${errs.join(' | ')}`);

    // ── 9. Words typed just before the window closes are kept. WebKit's WebDriver session keeps its window open, so
    // this step runs the app on its own: it starts on the page (Settings → start page), a real click puts the caret in
    // the page, xdotool types, and Alt+F4 closes the window at once; the next launch must have every word.
    const last = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Last words' })).meta;
    await invoke(s, 'settings_set_vault', { patch: { startPage: last.id } });
    await endSession(s);
    const child = spawn(app, [], { env: { ...process.env, XDG_DATA_HOME: dataHome, XDG_CONFIG_HOME: join(dataHome, 'config'), WEBKIT_DISABLE_COMPOSITING_MODE: '1' }, stdio: 'ignore' });
    let exited = false;
    child.on('exit', () => (exited = true));
    let win = null;
    for (let i = 0; i < 120 && !win; i++) {
      await sleep(250);
      win = windowOf(child.pid);
    }
    if (!win) problems.push('the app did not open a window on its own');
    else {
      await sleep(8000);
      execFileSync('xdotool', ['windowactivate', '--sync', win]);
      execFileSync('xdotool', ['mousemove', '--window', win, '520', '222', 'click', '1']);
      await sleep(800);
      execFileSync('xdotool', ['type', '--delay', '15', 'kept words QUICKTAIL']);
      // Closed 200 ms after the last key: well inside the 400 ms autosave pause (the audit's ED-04 timing).
      await sleep(200);
      execFileSync('xdotool', ['key', 'alt+F4']);
      for (let i = 0; i < 60 && !exited; i++) await sleep(250);
      check(exited, 'Alt+F4 did not close the app within 15 s');
      if (!exited) child.kill('SIGKILL');
      s = await relaunch({ app, port, dataHome });
      u = ui(s, { shotsDir: shots, prefix: name });
      await waitBoot(s, u);
      const got = await invoke(s, 'page_get', { id: last.id });
      check(JSON.stringify(got.doc).includes('QUICKTAIL'), `the last words were lost on close: ${JSON.stringify(got.doc).slice(0, 300)}`);
    }
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('error').catch(() => undefined);
  } finally {
    await endSession(s);
    // This spec made the data folder, so it removes it.
    try {
      rmSync(dataHome, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
  return problems;
}
