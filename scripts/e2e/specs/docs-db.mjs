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
//   9. words typed just before the window closes (Alt+F4, the app running on its own) are kept (ED-04);
//  10. fix round 2A: the block menu's "Move to…" opens the page picker with the mouse and the keyboard, without this
//      page or a template, and moves the block (ED-29); a backlink reads its date mention as words; a pasted
//      emp://page link is named after the page and Ctrl+K on it says which page (ED-28); a Heading 1 is smaller than
//      the title; "/table" shows its view as an icon tab, not "Table  Table"; a chart from a spreadsheet names the
//      spreadsheet, starts on its used range and is captioned by its data, on any sheet (walk-plain#12); "/sheet"
//      offers a new or an existing spreadsheet and a range, and the block menu changes it (SH-31); the unique ID
//      prefix saves on Enter and on Escape (DB-16); grouped table totals are formatted; a row from a template takes
//      the keys typed at once; a new Formula property takes its name and Enter creates it (ed-db#5–#7); a dragged
//      table row moves once, to where it is dropped (K5); review 2A: a chart of words only says it has no numbers, a
//      title row is not plotted and a blank cell stays blank, a range like B2 is explained; a date range reads both
//      ends in a backlink; a pasted link to a page in the trash is named after it. Review 2A r3: accounting
//      negatives and zeros, the templates' dash zero and "In thousands (k)" are charted as their values; a title above
//      a header of years is not plotted; a chart follows a renamed sheet and says so when its sheet is removed or its
//      spreadsheet is in Trash; a link card and Ctrl+K say a linked page is in Trash. Review 2A r4: amounts that
//      look like years ("Rent 1950 2000") are charted, not taken for a header; a key number whose spreadsheet is in
//      Trash says so with "Change source"; that form names the spreadsheet "In Trash"; a deleted spreadsheet is said in
//      words; "Choose a sheet" with one sheet left names it and takes the focus; an embed whose sheet was removed says
//      so. Review 2A-2: the embed's spreadsheet is picked by keyboard (Enter picks, then Enter in Range saves); on a
//      spreadsheet in Trash or deleted its settings keep Save off, Enter does not save and the focus is on the picker;
//      a chart, a key number and an embed follow an edit, a removed sheet, Trash and a deletion for good while the page
//      stays open; a Markdown export then import (Export menu and Import dialog, native dialogs) keeps charts, key
//      numbers, watchlists and contents as blocks, nested ones too, and a bare emp-block from earlier builds imports
//      as a block. This step runs in a fresh WebDriver session. Review 2A-2 r2: an embed follows an edit to its
//      spreadsheet while shown with no loading flash, and one that names no sheet shows the new first sheet when the
//      first is removed; in the Markdown export a sub-list after a block under an item, and a paragraph under an item,
//      stay under the item. Review 2A-2 r3: hand-written Markdown imports as CommonMark reads it (and as the browser
//      preview does): a block or sub-list indented past an item's marker but not to its text is not under the item,
//      a line end is a space unless two spaces break it, a lazy line carries an item's text on. Fix round 3 (r2, r3):
//      a Markdown round trip keeps callout kinds, blocks under quotes, callouts and items (also items with nothing after
//      the marker), marks, list starts, a `!` before a link as text and a line break in a heading.
// Port: E2E_PORT (default 5100; the native port is E2E_PORT + 1).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome, holdDevReloads } from '../lib/flows.mjs';
import { nativeClick } from '../lib/shell.mjs';
import { setImageIcon } from './sheets-grid.mjs';
import { appPidsForDataHome } from '../lib/cleanup.mjs';

export const name = 'docs-db';

async function invoke(s, cmd, req) {
  const r = await s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:true,v:v===undefined?null:JSON.parse(JSON.stringify(v))}),e=>done({ok:false,e:JSON.stringify(e)}))`,
    [cmd, req],
  );
  if (!r.ok) throw new Error(`${cmd}: ${r.e}`);
  return r.v;
}

/** Runs a job command (`req.onEvent` is a Tauri channel) and resolves with the job's result once its `done` event arrives. */
async function job(s, cmd, req, ms = 20000) {
  const r = await s.execAsync(
    `const done=arguments[arguments.length-1];const T=window.__TAURI_INTERNALS__;let over=false;` +
      `const finish=(v)=>{if(over)return;over=true;clearTimeout(t);done(v);};const t=setTimeout(()=>finish({ok:false,e:'no done event in '+arguments[2]+' ms'}),arguments[2]);` +
      `const cb=T.transformCallback((raw)=>{if(!raw||'end' in raw)return;const ev=raw.message;` +
      `if(ev&&ev.kind==='done')finish({ok:true,v:ev.result===undefined?null:JSON.parse(JSON.stringify(ev.result))});` +
      `else if(ev&&ev.kind==='error')finish({ok:false,e:JSON.stringify(ev.error)});});` +
      `T.invoke(arguments[0],{req:{...arguments[1],onEvent:'__CHANNEL__:'+cb}}).catch((e)=>finish({ok:false,e:JSON.stringify(e)}));`,
    [cmd, req, ms],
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

/**
 * The pixels of a PNG screenshot as WebKitWebDriver writes it (8-bit RGB or RGBA, not interlaced): `at(x, y)` gives
 * `[r, g, b]`. A computed style can say red while something painted over it is grey (fix round 5 review: the refused
 * money value), so what the person sees is checked on the screenshot itself.
 */
function pngPixels(buf) {
  let p = 8;
  let w = 0;
  let h = 0;
  let depth = 0;
  let colour = 0;
  const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      depth = data[8];
      colour = data[9];
      if (data[12]) throw new Error('interlaced PNG');
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || (colour !== 2 && colour !== 6)) throw new Error(`unsupported PNG (bit depth ${depth}, colour type ${colour})`);
  const bpp = colour === 6 ? 4 : 3;
  const stride = w * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a);
        const pb = Math.abs(q - b);
        const pc = Math.abs(q - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = (raw[src + x] + pred) & 255;
    }
  }
  return { w, h, at: (x, y) => [...out.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)] };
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

/** The pid of the app launched for `dataHome` (its XDG_DATA_HOME), '' when it is not running. The shared helper reads
 * /proc and matches the app by name, so a WebKitWebDriver or tauri-driver for the same folder, or another lane's app
 * whose command line merely mentions emp-app, is never taken for it (fix round 5, r5-specs-pids). */
function appPidOf(dataHome) {
  return String(appPidsForDataHome(dataHome)[0] ?? '');
}

const xdo = (...args) => {
  try {
    return execFileSync('xdotool', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

/** Answers the app's native file dialog whose title matches `re` with `path` (location bar, then Enter). */
async function answerDialog(pid, re, path) {
  const find = () => xdo('search', '--all', '--onlyvisible', '--pid', String(pid), '--name', '.').split('\n').find((w) => /^\d+$/.test(w) && re.test(xdo('getwindowname', w))) ?? null;
  let win = null;
  for (const t0 = Date.now(); !win && Date.now() - t0 < 15000; ) {
    win = find();
    if (!win) await sleep(250);
  }
  if (!win) throw new Error(`no native dialog titled ${re}`);
  // Keys go only to a dialog that is still shown: once it has taken the path (a slow close looks like a miss), a retry's
  // keys would reach the app instead, and Return would press its focused button (the Import dialog's Import).
  const shown = () => xdo('search', '--all', '--onlyvisible', '--pid', String(pid), '--name', '.').split('\n').includes(win);
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(attempt ? 1500 : 1000);
    if (!shown()) return;
    xdo('windowactivate', '--sync', win);
    await sleep(400);
    if (!shown()) return;
    xdo('key', '--clearmodifiers', 'ctrl+l');
    await sleep(400);
    if (!shown()) return;
    xdo('key', '--clearmodifiers', 'ctrl+a');
    xdo('type', '--delay', '12', path);
    await sleep(400);
    if (!shown()) return;
    xdo('key', '--clearmodifiers', 'Return');
    for (const t0 = Date.now(); Date.now() - t0 < 4000 && shown(); ) await sleep(250);
    if (!shown()) return;
  }
  throw new Error(`the native dialog did not take ${path}`);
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
  const withActions = (x) => {
    x.actions = (actions) =>
      fetch(`http://127.0.0.1:${port}/session/${x.id}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actions }) }).then(() =>
        fetch(`http://127.0.0.1:${port}/session/${x.id}/actions`, { method: 'DELETE' }),
      );
    return x;
  };
  withActions(s);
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
    for (const want of ['Text', 'Heading 1', 'To-do list', 'Table', 'Simple table', 'Board', 'Image', 'Spreadsheet']) check(root.includes(want), `the "/" menu lacks “${want}” (${root.join(', ')})`);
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
    // Under load the keys can arrive before the new page's editor takes the caret (nothing lands): once the menu
    // has not opened, clear the (fresh) page and type the command again.
    for (let attempt = 0; attempt < 2; attempt++) {
      await caretEnd(s);
      await waitFor(() => s.exec(`return !!document.activeElement?.closest('.ProseMirror')`), 3000, 'the parent document takes the caret').catch(() => undefined);
      await typeText(s, '/page');
      const menu = await waitFor(() => s.exec(`return !!document.querySelector('.emp-slash [role=option]')`), 3000, 'the slash menu opens').then(
        () => true,
        () => false,
      );
      if (menu || attempt) break;
      await s.keys(KEY.escape);
      await caretEnd(s);
      await s.chord([KEY.ctrl], 'a');
      await s.keys(KEY.backspace);
      await sleep(300);
    }
    await sleep(500);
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
    for (const t of ['Search or filter', 'View']) check(tools.includes(t), `the database toolbar has no “${t}” label (${tools.join(', ')})`);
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
    // ── 7a. Fix round 5 (r5-db-moneyparse): typing into a money cell follows the import's rule. “(12)” is −12; “1e3”
    // and “12abc” are refused (the field is marked and the editor stays open) instead of being stored as 13 and 12.
    {
      const price = async () => (await rows())[0].values[P.Price.id]?.v ?? null;
      const editorState = () => s.exec(`const i=document.querySelector('.edb-editor input');return i?{open:true,invalid:i.getAttribute('aria-invalid')==='true'}:{open:false}`);
      const typeMoney = async (text) => {
        await dbl('Price');
        await s.exec(`const i=document.querySelector('.edb-editor input');if(i)i.select()`);
        await typeText(s, text);
        await s.keys(KEY.enter);
        await sleep(700);
        return editorState();
      };
      // Fix round 5 review: the refusal must be seen, not only be in the DOM. The editor's own ring (which paints over
      // the field) turns red on screen, a line under the cell says what to type, and a refused value dropped with
      // Escape says “Not saved” rather than vanishing. Checked on the screenshot's pixels, light then dark.
      const ringPixels = async (tag) => {
        const r = await s.exec(`const o=document.querySelector('.edb-editor-overlay');if(!o)return null;const b=o.getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom,dpr:window.devicePixelRatio||1}`);
        if (!r) return null;
        const file = join(shots, `${name}-7a-money-ring-${tag}.png`);
        await s.shot(file);
        const img = pngPixels(readFileSync(file));
        const px = (x, y) => img.at(Math.min(img.w - 1, Math.max(0, Math.floor(x * r.dpr))), Math.min(img.h - 1, Math.max(0, Math.floor(y * r.dpr))));
        const midX = (r.l + r.r) / 2;
        const midY = (r.t + r.b) / 2;
        return [px(midX, r.t + 1), px(midX, r.b - 1.5), px(r.l + 1, midY)];
      };
      const reddish = ([red, g, b]) => red - Math.max(g, b) >= 50;
      const theme0 = await s.exec(`return document.documentElement.getAttribute('data-theme')`);
      for (const [bad, theme] of [['1e3', 'light'], ['12abc', 'dark']]) {
        await s.exec(`document.documentElement.setAttribute('data-theme',arguments[0])`, [theme]);
        await sleep(300);
        if (bad === '1e3') {
          // The ring of an editor with nothing refused is not red (so the check below can tell the two apart).
          await dbl('Price');
          const calm = await ringPixels('calm');
          check(!!calm && !calm.some(reddish), `an open money editor's ring is red before anything was refused: ${JSON.stringify(calm)}`);
          await s.keys(KEY.escape);
          await sleep(500);
        }
        const st = await typeMoney(bad);
        check(st.open && st.invalid, `typing “${bad}” into a money cell was not refused (${JSON.stringify(st)})`);
        if (st.open) {
          const ring = await ringPixels(`refused-${theme}`);
          check(!!ring && ring.every(reddish), `in ${theme}, the ring of a money editor holding the refused “${bad}” is not red on screen: ${JSON.stringify(ring)}`);
          const hint = await s.exec(
            `const h=document.querySelector('.edb-editor-hint');const i=document.querySelector('.edb-editor input');if(!h)return null;const b=h.getBoundingClientRect();const top=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return {text:h.innerText.trim(),described:i?.getAttribute('aria-describedby')===h.id,onTop:!!top&&h.contains(top),inView:b.top>=0&&b.bottom<=innerHeight&&b.left>=0&&b.right<=innerWidth}`,
          );
          check(!!hint && /^Type an amount, like 1,234\.50 or -12\.$/.test(hint.text) && hint.described && hint.onTop && hint.inView, `in ${theme}, a refused amount shows no readable hint under the cell: ${JSON.stringify(hint)}`);
          await u.shot(`7a-money-refused-${theme}`);
          await s.keys(KEY.escape);
          await waitFor(
            () => s.exec(`return [...document.querySelectorAll('.emp-toast')].some(t=>/Not saved/.test(t.innerText)&&t.innerText.includes(arguments[0]))`, [bad]),
            4000,
            `Escape with the refused “${bad}” says “Not saved”`,
          ).catch((e) => problems.push(e.message));
          check(!(await editorState()).open, `Escape did not close the money editor holding the refused “${bad}”`);
        }
        check((await price()) === '19.99', `typing “${bad}” into a money cell stored ${await price()}`);
      }
      if (theme0 === null) await s.exec(`document.documentElement.removeAttribute('data-theme')`);
      else await s.exec(`document.documentElement.setAttribute('data-theme',arguments[0])`, [theme0]);
      await sleep(300);
      const st = await typeMoney('(12)');
      check(!st.open, `“(12)” left the money editor open (${JSON.stringify(st)})`);
      check((await price()) === '-12', `typing “(12)” into a money cell stored ${await price()}, not −12`);
      await invoke(s, 'db_rows_update', { updates: [{ id: (await rows())[0].id, values: { [P.Price.id]: { t: 'money', v: '19.99', cur: 'USD' } } }] });
    }
    // ── 7a-bulk. Fix round 5 review (r3): the selection bar's “Edit property” opens an editor that stays open (the menu
    // used to hand the focus back to its button, which counted as leaving the editor and closed it at once). Two rows
    // get one money value: a refused value is marked, says what to type and changes nothing; “(5)” stores −5 on both
    // rows and says “Updated 2 rows”.
    {
      const beta = await invoke(s, 'db_row_create', { databaseId: dbc.page.id, values: { [title]: ROW('Beta'), [P.Price.id]: { t: 'money', v: '7', cur: 'USD' } } });
      const prices = async () => (await rows()).map((r) => r.values[P.Price.id]?.v ?? null);
      const clickAt = (p) => pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: p.x, y: p.y, duration: 20 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      const centre = (script) => s.exec(`const e=(()=>{${script}})();if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
      try {
        await waitFor(() => s.exec(`return document.querySelectorAll('.edb-table [data-index]').length === 2`), 8000, 'the second row shows');
        const before = await prices();
        const all = await centre(`return document.querySelector('.edb-table [aria-label="Select all rows"]')`);
        check(!!all, 'the table has no “Select all rows” box');
        if (all) await clickAt(all);
        await waitFor(() => s.exec(`return /^2 selected/.test(document.querySelector('.edb-bulk')?.innerText.trim()||'')`), 4000, 'the selection bar for 2 rows');
        await sleep(600); // the bar has risen into place
        // What is under the button's centre (a toast from the steps before can float over the bar for a few seconds).
        const under = `const b=[...document.querySelectorAll('.edb-bulk button')].find(b=>b.innerText.trim()==='Edit property');if(!b)return 'no button';const r=b.getBoundingClientRect();const t=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return b.contains(t)?'button':(t?.className||t?.tagName||'nothing')+''`;
        await waitFor(async () => (await s.exec(under)) === 'button', 8000, 'the Edit property button is uncovered').catch(async (e) => problems.push(`${e.message}: ${await s.exec(under)}`));
        const edit = await centre(`return [...document.querySelectorAll('.edb-bulk button')].find(b=>b.innerText.trim()==='Edit property')`);
        if (edit) await clickAt(edit);
        await waitFor(() => s.exec(`return [...document.querySelectorAll('[role=menuitem]')].some(b=>b.innerText.trim()==='Price')`), 4000, 'the Edit property menu').catch(async (e) => {
          throw new Error(`${e.message} (clicked ${JSON.stringify(edit)}; under it: ${await s.exec(under)}; menu items ${JSON.stringify(await s.exec(`return [...document.querySelectorAll('[role=menuitem]')].map(b=>b.innerText.trim())`))})`);
        });
        await sleep(300); // the menu has grown into place
        // The same for the Price row: a toast can float over the menu too (it belongs to no menu, so a press on it keeps
        // the menu open and picks nothing).
        const underItem = `const b=[...document.querySelectorAll('[role=menuitem]')].find(b=>b.innerText.trim()==='Price');if(!b)return 'no item';const r=b.getBoundingClientRect();const t=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return b.contains(t)?'item':(t?.className||t?.tagName||'nothing')+''`;
        await waitFor(async () => (await s.exec(underItem)) === 'item', 8000, 'the Price row is uncovered').catch(async (e) => problems.push(`${e.message}: ${await s.exec(underItem)}`));
        // Watch the page from the press on, so a failure says what happened (opened and closed, or never opened).
        await s.exec(
          `window.__bulk=[];const t0=performance.now();const tick=()=>{const p=document.querySelector('.edb-editor-pop');const a=document.activeElement;const l=Math.round(performance.now()-t0)+'ms pop='+!!p+' input='+!!p?.querySelector('input')+' menu='+!!document.querySelector('[role=menu]')+' focus='+(a?.tagName||'')+'.'+String(a?.className||'').slice(0,24);const w=window.__bulk;if(!w.length||w[w.length-1].replace(/^\\d+ms /,'')!==l.replace(/^\\d+ms /,''))w.push(l);if(performance.now()-t0<4000)requestAnimationFrame(tick)};requestAnimationFrame(tick)`,
        );
        const item = await centre(`return [...document.querySelectorAll('[role=menuitem]')].find(b=>b.innerText.trim()==='Price')`);
        if (item) await clickAt(item);
        await waitFor(() => s.exec(`return !!document.querySelector('.edb-editor-pop input')`), 4000, 'the bulk editor opens').catch(async (e) => {
          throw new Error(`${e.message} (clicked ${JSON.stringify(item)}; under it: ${await s.exec(underItem)}; ${JSON.stringify(await s.exec('return window.__bulk'))})`);
        });
        await sleep(800); // it stays open: nothing closes it once the menu has gone
        const st = await s.exec(
          `const i=document.querySelector('.edb-editor-pop input');const l=document.querySelector('.edb-editor-pop .edb-editor-label');const pop=document.querySelector('.edb-editor-pop');const bar=document.querySelector('.edb-bulk');const a=pop?.getBoundingClientRect(),b=bar?.getBoundingClientRect();return {open:!!i,focus:!!i&&document.activeElement===i,label:l?.innerText.trim()??null,menu:!!document.querySelector('[role=menu]'),clear:!!a&&!!b&&a.bottom<=b.top+1}`,
        );
        check(st.open && st.focus && st.label === 'Set “Price” for 2 rows' && !st.menu && st.clear, `the selection bar's Edit property → Price editor: ${JSON.stringify(st)}`);
        if (st.open) {
          await typeText(s, '1e3');
          await s.keys(KEY.enter);
          await sleep(700);
          const refused = await s.exec(
            `const i=document.querySelector('.edb-editor-pop input');const h=document.querySelector('.edb-editor-pop .edb-editor-hint');if(!h)return {open:!!i,hint:null};const b=h.getBoundingClientRect();const top=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return {open:!!i,invalid:i?.getAttribute('aria-invalid')==='true',hint:h.innerText.trim(),onTop:!!top&&h.contains(top),inView:b.top>=0&&b.bottom<=innerHeight}`,
          );
          check(refused.open && refused.invalid && /^Type an amount, like 1,234\.50 or -12\.$/.test(refused.hint ?? '') && refused.onTop && refused.inView, `a refused amount in the bulk editor: ${JSON.stringify(refused)}`);
          check(JSON.stringify(await prices()) === JSON.stringify(before), `a refused bulk amount changed the rows: ${JSON.stringify(await prices())} (was ${JSON.stringify(before)})`);
          await u.shot('7a-bulk-refused');
          await s.exec(`const i=document.querySelector('.edb-editor-pop input');if(i)i.select()`);
          await typeText(s, '(5)');
          await s.keys(KEY.enter);
          await waitFor(() => s.exec(`return [...document.querySelectorAll('.emp-toast')].some(t=>t.innerText.includes('Updated 2 rows'))`), 5000, 'the “Updated 2 rows” toast').catch((e) => problems.push(e.message));
          await waitFor(async () => JSON.stringify(await prices()) === JSON.stringify(['-5', '-5']), 5000, '“(5)” stored as −5 on both rows').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify(await prices())}`));
          await u.shot('7a-bulk-updated');
        }
      } catch (e) {
        problems.push(`bulk edit from the selection bar: ${e.message}`);
      }
      await s.keys(KEY.escape).catch(() => undefined);
      await sleep(300);
      const clear = await centre(`return document.querySelector('.edb-bulk button[aria-label="Clear selection"]')`);
      if (clear) await clickAt(clear);
      await invoke(s, 'db_rows_delete', { ids: [beta.id] });
      await invoke(s, 'db_rows_update', { updates: [{ id: (await rows())[0].id, values: { [P.Price.id]: { t: 'money', v: '19.99', cur: 'USD' } } }] });
      await waitFor(() => s.exec(`return document.querySelectorAll('.edb-table [data-index]').length === 1 && !document.querySelector('.edb-bulk')`), 6000, 'the table is back to one row').catch((e) => problems.push(e.message));
    }
    // ── 7a'. Fix round 5 (r5-db-popovers): a toast floats over a cell editor and a property menu without belonging to
    // them. Pressing it (the URL editor's Copy raises “Copied”, Ctrl+L raises “Link copied”) leaves both open, and the
    // URL editor keeps its focus and its keys.
    {
      const site = await invoke(s, 'db_property_create', { databaseId: dbc.page.id, name: 'Site', type: 'url', config: {} });
      const row0 = (await rows())[0].id;
      await invoke(s, 'db_rows_update', { updates: [{ id: row0, values: { [site.id]: { t: 'url', v: 'https://example.com/a' } } }] });
      await invoke(s, 'db_view_update', { id: sc.views[0].id, patch: { visibleProps: [title, P.Notes.id, P.Token.id, P.Price.id, fx.id, P.When.id, site.id] } });
      await waitFor(async () => (await col('Site')) >= 0, 8000, 'the Site column shows').catch((e) => problems.push(e.message));
      const clickAt = (p) => pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: p.x, y: p.y, duration: 20 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      const toastAt = () => s.exec(`const t=[...document.querySelectorAll('.emp-toast:not([data-behind])')].pop();if(!t)return null;const r=t.getBoundingClientRect();return {x:Math.round(r.left+12),y:Math.round(r.top+r.height/2)}`);
      const pressToast = async (text) => {
        await waitFor(async () => (await s.exec(`return [...document.querySelectorAll('.emp-toast')].some(t=>t.textContent.includes(arguments[0]))`, [text])) === true, 4000, `the “${text}” toast`);
        const p = await toastAt();
        if (p) await clickAt(p);
        await sleep(700);
      };
      try {
        await dbl('Site');
        // A single click already opens a URL cell's editor, so the double click's second press lands in its field and
        // selects the word under the pointer (as any text field does). Put the caret at the end so the keys typed
        // after the toast press have one expected result.
        const caret = `const i=document.querySelector('.edb-editor input');return i?[i.selectionStart,i.selectionEnd,i.value.length]:null`;
        await s.exec(`const i=document.querySelector('.edb-editor input');if(i)i.setSelectionRange(i.value.length,i.value.length)`);
        const caretBefore = await s.exec(caret);
        const copy = await s.exec(`const b=document.querySelector('.edb-editor button[aria-label="Copy"]');if(!b)return null;const r=b.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
        check(!!copy, 'the URL cell editor has no Copy button');
        if (copy) await clickAt(copy);
        await pressToast('Copied');
        const after = await s.exec(`return {editor:!!document.querySelector('.edb-editor'),focus:!!document.activeElement?.closest('.edb-editor')}`);
        check(after.editor && after.focus, `pressing a toast closed the cell editor or took its focus (${JSON.stringify(after)})`);
        const caretAfter = await s.exec(caret);
        check(JSON.stringify(caretAfter) === JSON.stringify(caretBefore), `pressing a toast moved the URL editor's caret from ${JSON.stringify(caretBefore)} to ${JSON.stringify(caretAfter)}`);
        if (after.editor) {
          await s.keys('x');
          await s.keys(KEY.enter);
          await sleep(800);
        }
        const url = (await rows())[0].values[site.id]?.v ?? null;
        check(url === 'https://example.com/ax', `the URL typed after pressing a toast is ${JSON.stringify(url)}`);
        await u.shot('7a-cell-editor-after-toast');
        // The column header's menu: Tab moves into its items, Ctrl+L raises a toast over it. Editing Site scrolled the
        // table to the right; scroll back so the Notes header is on screen.
        await s.exec(`const sc=document.querySelector('.edb-table-scroll');if(sc)sc.scrollLeft=0`);
        await sleep(400);
        const head = await s.exec(`const h=[...document.querySelectorAll('[role=columnheader]')].find(h=>h.innerText.trim()==='Notes');if(!h)return null;const r=h.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
        check(!!head, 'the Notes column header is not on screen');
        if (head) await clickAt(head);
        await sleep(700);
        const menuOpen = () => s.exec(`return !!document.querySelector('.edb-prop-menu')`);
        check(await menuOpen(), 'the property menu did not open');
        await s.keys(KEY.tab);
        await sleep(200);
        await s.chord([KEY.ctrl], 'l');
        await pressToast('Link copied');
        check(await menuOpen(), 'pressing a toast closed the property menu');
        await u.shot('7a-property-menu-after-toast');
        await s.keys(KEY.escape);
        await sleep(500);
        check(!(await menuOpen()), 'Escape did not close the property menu after a toast press');
      } catch (e) {
        problems.push(`toast over a cell editor: ${e.message}`);
        await s.keys(KEY.escape).catch(() => undefined);
      }
    }
    // ── 7a''. Fix round 5 review: “Change type” offers only what the desktop app converts, says “keeps values” only when
    // it does, and a Text column holding a date becomes a Date column holding that date (it used to be offered, then
    // refused with a raw “unsupported” toast). Every pair in the shared table (type_convert.json, which the Rust and
    // browser-preview tests check) converts here without an error.
    {
      const fixture = JSON.parse(readFileSync(new URL('../../../crates/emp-store/tests/fixtures/type_convert.json', import.meta.url), 'utf8'));
      const failed = [];
      const sweep = await invoke(s, 'db_create', { workspaceId: ws, parentId: null, title: 'Type changes', inline: false, properties: [] });
      for (const m of fixture.matrix) {
        for (const to of m.targets) {
          const p = await invoke(s, 'db_property_create', { databaseId: sweep.page.id, name: `${m.from} to ${to}`, type: m.from, config: {} });
          try {
            const got = await job(s, 'db_property_convert', { id: p.id, to });
            if (got?.type !== to) failed.push(`${m.from} → ${to} gave ${got?.type}`);
          } catch (e) {
            failed.push(`${m.from} → ${to}: ${e.message}`);
          }
        }
      }
      check(failed.length === 0, `the desktop app refuses conversions the menu offers: ${failed.join('; ')}`);
      // Fix round 5 review (r3): numbers outside a rating's or a progress bar's range are cleared, not clamped (0 and
      // −1 used to become one star, 150 a full bar), and restoring the version saved first brings them all back.
      {
        const nums = [3, 0, -1, 7, 2.5];
        const score = await invoke(s, 'db_property_create', { databaseId: sweep.page.id, name: 'Score', type: 'number', config: {} });
        const done = await invoke(s, 'db_property_create', { databaseId: sweep.page.id, name: 'Done', type: 'number', config: {} });
        const pcts = [0.5, 50, 150, -1, 1];
        for (const [i, n] of nums.entries()) await invoke(s, 'db_row_create', { databaseId: sweep.page.id, values: { [score.id]: { t: 'number', v: n }, [done.id]: { t: 'number', v: pcts[i] } } });
        const vals = async (id) => (await invoke(s, 'db_query', { databaseId: sweep.page.id, window: { offset: 0, limit: 10 }, reqId: Math.floor(Math.random() * 1e6) })).rows.map((r) => r.values[id]?.v ?? null);
        await job(s, 'db_property_convert', { id: score.id, to: 'rating', config: { max: 5, icon: 'star' } });
        check(JSON.stringify(await vals(score.id)) === JSON.stringify([3, null, null, null, 3]), `3, 0, −1, 7, 2.5 as a 5-star rating: ${JSON.stringify(await vals(score.id))}`);
        await job(s, 'db_property_convert', { id: done.id, to: 'progress', config: { display: 'bar' } });
        check(JSON.stringify(await vals(done.id)) === JSON.stringify([0.5, 0.5, null, null, 1]), `0.5, 50, 150, −1, 1 as progress: ${JSON.stringify(await vals(done.id))}`);
        const versions = await invoke(s, 'version_list', { targetId: sweep.page.id, targetKind: 'db_schema' });
        const pre = versions.find((v) => v.reason === 'pre_bulk');
        if (pre) await invoke(s, 'version_restore', { id: pre.id });
        check(JSON.stringify(await vals(done.id)) === JSON.stringify(pcts), `restoring the version saved before the change gives ${JSON.stringify(await vals(done.id))}`);
      }
      // Fix round 5 review (r3): a column with more different values than a choice property holds (1,000) is refused in
      // plain words and nothing changes, so “keeps values” stays true (the cap was 200, and values past it were dropped).
      {
        const many = await invoke(s, 'db_create', { workspaceId: ws, parentId: null, title: 'Many codes', inline: false, properties: [{ name: 'Code', type: 'text' }] });
        const code = (await invoke(s, 'db_get_schema', { id: many.page.id })).properties.find((p) => p.name === 'Code');
        let ids = [(await invoke(s, 'db_row_create', { databaseId: many.page.id, values: {} })).id];
        while (ids.length < 1001) ids = [...ids, ...(await invoke(s, 'db_rows_duplicate', { ids: ids.slice(0, 1001 - ids.length) })).map((r) => r.id)];
        for (let i = 0; i < ids.length; i += 500) {
          await invoke(s, 'db_rows_update', { updates: ids.slice(i, i + 500).map((id, k) => ({ id, values: { [code.id]: ROW(`code ${i + k}`) } })) });
        }
        let refusal = null;
        try {
          await job(s, 'db_property_convert', { id: code.id, to: 'select' });
        } catch (e) {
          refusal = e.message;
        }
        check(/“Code” has more than 1,000 different values, more than a select can hold\. Nothing was changed\./.test(refusal ?? ''), `converting 1,001 different values to a select: ${refusal ?? 'it was made'}`);
        const after = (await invoke(s, 'db_get_schema', { id: many.page.id })).properties.find((p) => p.id === code.id);
        const left = (await invoke(s, 'version_list', { targetId: many.page.id, targetKind: 'db_schema' })).filter((v) => v.reason === 'pre_bulk').length;
        check(after?.type === 'text' && left === 0, `after the refused change Code is ${after?.type} with ${left} versions saved`);
        await invoke(s, 'page_delete', { ids: [many.page.id] });
      }
      await invoke(s, 'page_delete', { ids: [sweep.page.id] });

      const due = await invoke(s, 'db_property_create', { databaseId: dbc.page.id, name: 'Due', type: 'text', config: {} });
      const row0 = (await rows())[0].id;
      await invoke(s, 'db_rows_update', { updates: [{ id: row0, values: { [due.id]: ROW('2026-12-01') } }] });
      const vis = (await invoke(s, 'db_get_schema', { id: dbc.page.id })).views[0].visibleProps;
      await invoke(s, 'db_view_update', { id: sc.views[0].id, patch: { visibleProps: [...vis.filter((x) => x !== due.id), due.id] } });
      await waitFor(async () => (await col('Due')) >= 0, 8000, 'the Due column shows').catch((e) => problems.push(e.message));
      const clickAt = (p) => pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: p.x, y: p.y, duration: 20 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      const centre = (script, args = []) => s.exec(`const e=(()=>{${script}})();if(!e)return null;e.scrollIntoView({block:'nearest',inline:'center'});const r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`, args);
      try {
        const head = await centre(`return [...document.querySelectorAll('[role=columnheader]')].find(h=>h.innerText.trim()==='Due')`);
        check(!!head, 'the Due column header is not on screen');
        if (head) await clickAt(head);
        await waitFor(() => s.exec(`return !!document.querySelector('.edb-prop-menu')`), 4000, 'the Due property menu');
        const typeItem = await centre(`return document.querySelector('.edb-prop-menu .edb-type-key')`);
        if (typeItem) await clickAt(typeItem);
        await waitFor(() => s.exec(`return !!document.querySelector('.edb-type-list')`), 4000, 'the Change type list');
        await sleep(400);
        const offered = await s.exec(`return [...document.querySelectorAll('.edb-type-list .emp-menu-item')].map(b=>b.innerText.replace(/\\s+/g,' ').trim())`);
        const want = ['Number', 'Money', 'Select keeps values', 'Tags keeps values', 'Status keeps values', 'Date', 'Checkbox', 'Web link', 'Email', 'Phone', 'Rating', 'Progress', 'Stock price'];
        check(JSON.stringify(offered) === JSON.stringify(want), `a Text column offers ${JSON.stringify(offered)} (want ${JSON.stringify(want)})`);
        await u.shot('7a-change-type-list');
        const date = await centre(`return [...document.querySelectorAll('.edb-type-list .emp-menu-item')].find(b=>b.innerText.trim()==='Date')`);
        if (date) await clickAt(date);
        await waitFor(() => s.exec(`return !!document.querySelector('[role=alertdialog]')`), 4000, 'the Change to Date dialog');
        const ask = await s.exec(`return document.querySelector('[role=alertdialog]').innerText.replace(/\\s+/g,' ')`);
        // It promises only what the app does (fix round 5 review r3): no “history” to go back to, an Undo instead.
        check(/Change to Date\?/.test(ask) && /Values that don’t fit the new type are cleared\. You can undo the change\./.test(ask) && !/Every value is kept|history/.test(ask), `the Change to Date dialog says: ${ask}`);
        const go = await centre(`return [...document.querySelectorAll('[role=alertdialog] button')].find(b=>b.innerText.trim()==='Change type')`);
        if (go) await clickAt(go);
        await waitFor(async () => (await invoke(s, 'db_get_schema', { id: dbc.page.id })).properties.find((p) => p.id === due.id)?.type === 'date', 8000, 'Due becomes a Date column').catch((e) => problems.push(e.message));
        const v = (await rows())[0].values[due.id] ?? null;
        check(v?.t === 'date' && v.v?.start === '2026-12-01', `the converted Due cell holds ${JSON.stringify(v)} (want the date 2026-12-01)`);
        // The message follows the change by a moment (the app first finds the saved version its Undo puts back).
        const toastTexts = () => s.exec(`return [...document.querySelectorAll('.emp-toast')].map(t=>t.innerText.replace(/\\s+/g,' ').trim())`);
        await waitFor(async () => (await toastTexts()).some((t) => t.includes('Changed “Due” to Date')), 5000, 'the “Changed “Due” to Date” message').catch(() => undefined);
        const toasts = await toastTexts();
        check(toasts.some((t) => t.includes('Changed “Due” to Date')) && !toasts.some((t) => /Couldn’t change the type|unsupported/i.test(t)), `after changing Due to Date the toasts say ${JSON.stringify(toasts)}`);
        await u.shot('7a-changed-to-date');
        // The change's message carries an Undo that puts the old type and every old value back (fix round 5 review r3).
        await s.keys(KEY.escape).catch(() => undefined);
        await sleep(300);
        const undo = await s.exec(`const b=[...document.querySelectorAll('.emp-toast')].filter(t=>t.innerText.includes('Changed “Due” to Date')).map(t=>[...t.querySelectorAll('button')].find(b=>b.innerText.trim()==='Undo')).find(Boolean);if(!b)return null;const r=b.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
        check(!!undo, 'the “Changed “Due” to Date” message has no Undo');
        if (undo) {
          await clickAt(undo);
          await waitFor(async () => (await invoke(s, 'db_get_schema', { id: dbc.page.id })).properties.find((p) => p.id === due.id)?.type === 'text', 8000, 'Undo makes Due a Text column again').catch((e) => problems.push(e.message));
          const back = (await rows())[0].values[due.id] ?? null;
          check(back?.t === 'text' && JSON.stringify(back.v).includes('2026-12-01'), `after Undo the Due cell holds ${JSON.stringify(back)} (want the text 2026-12-01)`);
          await waitFor(async () => /2026-12-01/.test((await cellText('Due')) ?? ''), 5000, 'the table shows the text again').catch(async (e) => problems.push(`${e.message}: ${await cellText('Due')}`));
          await u.shot('7a-change-undone');
        }
      } catch (e) {
        problems.push(`changing a Text column to Date: ${e.message}`);
      }
      await s.keys(KEY.escape).catch(() => undefined);
      await sleep(400);
      if ((await s.exec(`return !!document.querySelector('.edb-prop-menu')`)) === true) await s.keys(KEY.escape).catch(() => undefined);
      await invoke(s, 'db_view_update', { id: sc.views[0].id, patch: { visibleProps: vis.filter((x) => x !== due.id) } });
      await sleep(400);
    }
    // ── 7a'''. Fix round 5 review (r3): a type with no change in place (Files & media) says why its Type row is greyed out.
    {
      const att = await invoke(s, 'db_property_create', { databaseId: dbc.page.id, name: 'Attachments', type: 'files', config: {} });
      const vis = (await invoke(s, 'db_get_schema', { id: dbc.page.id })).views[0].visibleProps;
      await invoke(s, 'db_view_update', { id: sc.views[0].id, patch: { visibleProps: [...vis.filter((x) => x !== att.id), att.id] } });
      await waitFor(async () => (await col('Attachments')) >= 0, 8000, 'the Attachments column shows').catch((e) => problems.push(e.message));
      const clickAt = (p) => pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: p.x, y: p.y, duration: 20 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      const head = await s.exec(`const h=[...document.querySelectorAll('[role=columnheader]')].find(h=>h.innerText.trim()==='Attachments');if(!h)return null;h.scrollIntoView({block:'nearest',inline:'center'});const r=h.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
      if (head) await clickAt(head);
      try {
        await waitFor(() => s.exec(`return !!document.querySelector('.edb-prop-menu')`), 4000, 'the Attachments property menu');
        await sleep(400);
        const row = await s.exec(
          `const b=document.querySelector('.edb-prop-menu .edb-type-key');const n=b&&document.getElementById(b.getAttribute('aria-describedby')||'');if(!n)return {disabled:b?.disabled??null,note:null};const r=n.getBoundingClientRect();const top=document.elementFromPoint(r.left+8,r.top+r.height/2);return {disabled:b.disabled,note:n.innerText.trim(),onTop:!!top&&n.contains(top)}`,
        );
        check(row.disabled === true && row.note === 'This type can’t change. Add a new property to use another one.' && row.onTop, `a Files & media column's Type row: ${JSON.stringify(row)}`);
        await u.shot('7a-type-fixed-note');
      } catch (e) {
        problems.push(`the Type row of a Files & media column: ${e.message}`);
      }
      await s.keys(KEY.escape).catch(() => undefined);
      await sleep(400);
      await invoke(s, 'db_view_update', { id: sc.views[0].id, patch: { visibleProps: vis.filter((x) => x !== att.id) } });
      await invoke(s, 'db_property_delete', { id: att.id });
      await sleep(400);
    }
    // Rename the view from its tab's context menu.
    const tab = await s.exec(`const t=document.querySelector('.edb-tab');const r=t.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`);
    // A dispatched contextmenu, not a button-2 pointer action: after one, WebKitWebDriver can drop Shift and pointerdown
    // for the rest of the session (scripts/e2e/README.md, Known quirks), and 'People' below needs its capital. The tab
    // takes focus first, as a right-click's press gives it (the menu hands focus back to it when it closes).
    await s.exec(`const t=document.querySelector('.edb-tab');t.focus();t.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,buttons:2,clientX:arguments[0],clientY:arguments[1]}))`, [tab.x, tab.y]);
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

    // ── 10. Fix round 2A (docs-db). A fresh WebDriver session on the same data: WebKitWebDriver's pointer input stops
    // reaching the page after the drags and the reload above (a click on the block handle did nothing).
    await endSession(s);
    s = withActions(await relaunch({ app, port, dataHome }));
    u = ui(s, { shotsDir: shots, prefix: name });
    await waitBoot(s, u);
    await u.hookErrors();
    {
      const docJson = async (id) => JSON.stringify((await invoke(s, 'page_get', { id })).doc);
      const visible = (css) => s.exec(`return [...document.querySelectorAll(arguments[0])].filter(e=>e.getBoundingClientRect().width>0).map(e=>e.innerText.replace(/\\s+/g,' ').trim())`, [css]);
      const centre = (css, txt = '') =>
        s.exec(
          `const els=[...document.querySelectorAll(arguments[0])].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&(!arguments[1]||(e.innerText||e.getAttribute('aria-label')||'').replace(/\\s+/g,' ').includes(arguments[1]))});const e=els[0];if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`,
          [css, txt],
        );
      const clickAt = (p) => pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: p.x, y: p.y, duration: 30 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      const mouse = async (css, txt = '') => {
        let p = null;
        for (let i = 0; i < 30 && !p; i++) {
          p = await centre(css, txt);
          if (!p) await sleep(200);
        }
        if (!p) throw new Error(`no ${css} “${txt}”`);
        await clickAt(p);
      };
      const menuRows = () => s.exec(`return [...document.querySelectorAll('.emp-slash-item, [role=option], [role=menuitem]')].filter(e=>e.getBoundingClientRect().width>0).map(e=>(e.querySelector('.emp-slash-title')?.innerText||e.innerText).split('\\n')[0].trim())`);
      const openDoc = async (id) => {
        await u.route(`#/page/${id}`);
        await waitFor(() => s.exec(`return !!document.querySelector('.emp-page .ProseMirror')`), 10000, 'the page opens');
        await sleep(500);
      };
      const grip = async (startsWith) => {
        const p = await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');const e=[...pm.querySelectorAll('p')].find(e=>e.innerText.startsWith(arguments[0]));if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+10)}`, [startsWith]);
        await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: p.x, y: p.y, duration: 60 }]);
        await sleep(400);
        await mouse('.emp-handle-grip');
        await sleep(600);
      };
      const pickerShown = () => waitFor(async () => (await visible('.emp-picker')).length === 1, 3000, 'the page picker').then(() => true, () => false);

      // Move to… with the mouse and with the keyboard (ED-29)
      const target = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Moved here' })).meta;
      const tpl = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Moved template' })).meta;
      await invoke(s, 'page_set_template', { id: tpl.id, template: true });
      const mover = (
        await invoke(s, 'page_create', {
          workspaceId: ws,
          parentId: null,
          kind: 'doc',
          title: 'Mover',
          doc: docOf(
            { type: 'paragraph', content: [{ type: 'text', text: 'Alpha block' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Beta block' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Gamma block' }] },
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Big heading' }] },
          ),
        })
      ).meta;
      await openDoc(mover.id);
      const sizes = await s.exec(`const px=(e)=>e?parseFloat(getComputedStyle(e).fontSize):0;return {title:px(document.querySelector('.emp-title')),h1:px(document.querySelector('.emp-page .ProseMirror .emp-h[data-level="1"]'))}`);
      check(sizes.h1 > 0 && sizes.h1 < sizes.title, `a Heading 1 (${sizes.h1}px) is as large as the page title (${sizes.title}px)`);
      await grip('Alpha');
      await mouse('[role=menuitem]', 'Move to');
      check(await pickerShown(), 'the block menu’s “Move to…” (mouse) opened no page picker');
      await typeText(s, 'Moved');
      await sleep(900);
      const listed = (await visible('.emp-picker')).join(' ');
      check(/Moved here/.test(listed) && !/Moved template/.test(listed) && !/Mover/.test(listed), `the Move to picker lists: ${listed}`);
      await s.keys(KEY.enter);
      await waitFor(async () => (await docJson(target.id)).includes('Alpha block') && !(await docJson(mover.id)).includes('Alpha block'), 6000, '“Move to…” moves the block').catch((e) => problems.push(e.message));
      await grip('Beta');
      for (let i = 0; i < 14 && !/^Move to/.test(await s.exec(`return document.activeElement?.innerText?.trim()||''`)); i++) {
        await s.keys(KEY.down);
        await sleep(80);
      }
      await s.keys(KEY.enter);
      check(await pickerShown(), 'the block menu’s “Move to…” (keyboard) opened no page picker');
      check(/emp-picker-input/.test(await active(s)), `after “Move to…” from the keyboard the focus is on ${await active(s)}`);
      await typeText(s, 'Moved here');
      await sleep(900);
      await s.keys(KEY.enter);
      await waitFor(async () => (await docJson(target.id)).includes('Beta block'), 6000, '“Move to…” from the keyboard moves the block').catch((e) => problems.push(e.message));

      // A pasted emp://page link is named after its page; Ctrl+K on it says which page (ED-28)
      const g = await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');const e=[...pm.querySelectorAll('p')].find(e=>e.innerText.startsWith('Gamma'));const r=e.getBoundingClientRect();return {x:Math.round(r.right-4),y:Math.round(r.top+10)}`);
      await clickAt(g);
      await sleep(300);
      await s.keys('');
      await s.keys(' ');
      await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');const dt=new DataTransfer();dt.setData('text/plain',arguments[0]);pm.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))`, [`emp://page/${plan.id}`]);
      await sleep(800);
      const linkText = await s.exec(`return document.querySelector('.emp-page .ProseMirror a[href^="emp://page/"]')?.innerText ?? null`);
      check(linkText === 'Plan', `a pasted emp://page link reads “${linkText}”, not the page title`);
      await s.keys(KEY.escape);
      await sleep(300);
      await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');const a=pm.querySelector('a[href^="emp://page/"]');const r=document.createRange();r.selectNodeContents(a);const x=getSelection();x.removeAllRanges();x.addRange(r);pm.focus()`);
      await sleep(300);
      await s.chord([KEY.ctrl], 'k');
      await sleep(700);
      const pop = (await visible('.emp-link-pop')).join(' ');
      check(/Links to “Plan”/.test(pop), `Ctrl+K on a page link shows: ${pop || 'nothing'}`);
      await s.keys(KEY.escape);
      await sleep(300);
      // A link to a page in the trash is named after that page too, never emp://page/<id> (review 2A)
      const gone = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Old plan' })).meta;
      await invoke(s, 'page_delete', { ids: [gone.id] });
      const g2 = await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');const e=[...pm.querySelectorAll('p')].find(e=>e.innerText.startsWith('Gamma'));const r=e.getBoundingClientRect();return {x:Math.round(r.right-4),y:Math.round(r.top+10)}`);
      await clickAt(g2);
      await sleep(300);
      await s.keys('\uE010'); // End
      await s.keys(' ');
      await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');const dt=new DataTransfer();dt.setData('text/plain',arguments[0]);pm.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))`, [`emp://page/${gone.id}`]);
      const goneLink = () => s.exec(`return document.querySelector('.emp-page .ProseMirror a[href="emp://page/'+arguments[0]+'"]')?.innerText ?? null`, [gone.id]);
      await waitFor(async () => (await goneLink()) === 'Old plan', 4000, 'the trashed page link is named').catch(async () => problems.push(`a pasted link to a page in the trash reads “${await goneLink()}” (want “Old plan”)`));
      // Its card and Ctrl+K say the page is in Trash, and Open still shows it (with Restore), review 2A r3
      await s.keys(KEY.escape);
      await sleep(300);
      const goneRect = await s.exec(`const a=document.querySelector('.emp-page .ProseMirror a[href="emp://page/'+arguments[0]+'"]');const r=a.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`, [gone.id]);
      await clickAt(goneRect);
      await waitFor(() => s.exec(`return /In Trash/.test(document.querySelector('.emp-link-card')?.innerText ?? '')`), 4000, 'the link card').catch(() => {});
      const card = await s.exec(`const c=document.querySelector('.emp-link-card');const o=c&&[...c.querySelectorAll('button')].find(b=>/Open/.test(b.innerText));return {text:c?.innerText.replace(/\\s+/g,' ').trim()??'',open:o?!o.disabled:null}`);
      check(/Old plan/.test(card.text) && /In Trash/.test(card.text) && !/no longer exists/.test(card.text) && card.open === true, `the card of a link to a page in Trash shows ${JSON.stringify(card)}`);
      await u.shot('10-link-card-trashed');
      await s.keys(KEY.escape);
      await sleep(300);
      await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');const a=pm.querySelector('a[href="emp://page/'+arguments[0]+'"]');const r=document.createRange();r.selectNodeContents(a);const x=getSelection();x.removeAllRanges();x.addRange(r);pm.focus()`, [gone.id]);
      await sleep(300);
      await s.chord([KEY.ctrl], 'k');
      await waitFor(() => s.exec(`return /Trash|no longer/.test(document.querySelector('.emp-link-pop')?.innerText ?? '')`), 4000, 'Ctrl+K').catch(() => {});
      const goneEdit = (await visible('.emp-link-pop')).join(' ');
      check(/Links to “Old plan”, which is in Trash/.test(goneEdit), `Ctrl+K on a link to a page in Trash shows: ${goneEdit || 'nothing'}`);
      await s.keys(KEY.escape);
      await sleep(300);
      const raw = await s.exec(`return [...document.querySelectorAll('.emp-page .ProseMirror a')].map(a=>a.innerText).filter(t=>t.includes('emp://'))`);
      check(!raw.length, `links read as raw addresses: ${JSON.stringify(raw)}`);
      await s.keys(KEY.escape);
      await sleep(300);

      // A backlink reads its date mention as words (ed-db#3); "Source" mentions Plan and a date (step 5), "Trip"
      // mentions Plan and a date range, read with both ends as the page shows it (review 2A)
      await invoke(s, 'page_create', {
        workspaceId: ws,
        parentId: null,
        kind: 'doc',
        title: 'Trip',
        doc: docOf({
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Trip with ' },
            { type: 'mention', attrs: { kind: 'page', pageId: plan.id } },
            { type: 'text', text: ' and ' },
            { type: 'mention', attrs: { kind: 'date', date: { start: '2031-03-10', end: '2031-03-12', time: false } } },
            { type: 'text', text: ' every day' },
          ],
        }),
      });
      const tripApi = (await invoke(s, 'page_backlinks', { id: plan.id })).map((b) => b.snippet).find((t) => /Trip with/.test(t)) ?? '';
      check(/@2031-03-10→2031-03-12/.test(tripApi), `a date range in a backlink snippet is stored as “${tripApi}” (want both ends)`);
      await openDoc(plan.id);
      await mouse('.emp-backlinks-pill');
      await sleep(800);
      const snippets = await visible('.emp-backlink-snippet');
      check(snippets.length > 0 && snippets.every((t) => !/\d{4}-\d{2}-\d{2}/.test(t)), `backlink snippets show raw dates: ${JSON.stringify(snippets)}`);
      const trip = snippets.find((t) => /Trip with/.test(t)) ?? '';
      check(/→/.test(trip) && (trip.match(/2031/g) ?? []).length === 2 && /every day/.test(trip), `a date range in a backlink reads “${trip}” (want both ends in words)`);

      // "/table": the one default view shows no tab, not "Table  Table" (walk-plain#17)
      const tables = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Tables' })).meta;
      await openDoc(tables.id);
      await caretEnd(s);
      await typeText(s, '/table');
      await sleep(700);
      await s.keys(KEY.enter);
      await waitFor(() => s.exec(`return !!document.querySelector('.emp-page .edb-table')`), 8000, 'the inline table').catch((e) => problems.push(e.message));
      const tabs = await s.exec(`return [...document.querySelectorAll('.emp-page .edb-tab')].map(e=>({t:e.innerText.trim(),a:e.getAttribute('aria-label')}))`);
      check(tabs.length === 0, `"/table" shows tabs for its only view: ${JSON.stringify(tabs)}`);

      // Charts from a spreadsheet: the picker names it, the range is its used range, the caption names its data, on
      // any of its sheets (walk-plain#12)
      const VIS = { r0: 0, c0: 0, r1: 40, c1: 10 };
      const fill = (sheetId, rows) => invoke(s, 'sheet_set_cells', { sheetId, edits: rows.flatMap((r, i) => r.map((v, j) => ({ row: i, col: j, input: String(v) }))), visible: VIS });
      const sales = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Sales' });
      await fill(sales.sheets[0].id, [['Month', 'Revenue'], ['Jan', 120], ['Feb', 150], ['Mar', 90], ['Apr', 210]]);
      const book = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Plan book' });
      await fill(book.sheets[0].id, [['A', 'B'], ['x', 1]]);
      const costs = await invoke(s, 'sheet_add', { workbookId: book.page.id, name: 'Costs' });
      await fill(costs.id, [['Item', 'Amount'], ['Rent', 900], ['Food', 300], ['Fun', 80]]);
      const chartSetup = async (title, workbook, sheetId) => {
        const d = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title })).meta;
        await openDoc(d.id);
        await caretEnd(s);
        await typeText(s, '/chart');
        await sleep(700);
        await s.keys(KEY.enter);
        await waitFor(() => s.exec(`return !!document.querySelector('.emp-source-setup')`), 6000, 'the chart setup');
        await mouse('.emp-source-setup [role=radio], .emp-source-setup button', 'Sheet');
        await sleep(400);
        await mouse('.emp-source-pick', 'Choose a spreadsheet');
        await sleep(700);
        await typeText(s, workbook);
        await sleep(900);
        await s.keys(KEY.enter);
        await waitFor(() => s.exec(`return !!document.querySelector('.emp-source-setup input[aria-label=Range]')?.value`), 6000, 'the range fills in');
        if (sheetId) {
          await s.exec(`const sel=document.querySelector('.emp-source-setup select');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(sel,arguments[0]);sel.dispatchEvent(new Event('change',{bubbles:true}))`, [sheetId]);
          await sleep(800);
        }
        return d;
      };
      const chartFrom = async (title, workbook, sheetId) => {
        const d = await chartSetup(title, workbook, sheetId);
        const setup = await s.exec(`const b=document.querySelector('.emp-source-setup');return {pick:b.querySelector('.emp-source-pick')?.innerText.trim(),range:b.querySelector('input[aria-label=Range]')?.value}`);
        await mouse('.emp-source-setup button', 'Show chart');
        await waitFor(() => s.exec(`return !!document.querySelector('.emp-page .emp-chart-title')`), 8000, 'the chart').catch((e) => problems.push(e.message));
        await sleep(800);
        const caption = await s.exec(`return document.querySelector('.emp-page .emp-chart-title')?.innerText.trim() ?? ''`);
        const source = (await docJson(d.id)).match(/"range":"([^"]*)"/)?.[1];
        return { setup, caption, source, id: d.id };
      };
      const one = await chartFrom('Sales chart', 'Sales');
      check(one.setup.pick === 'Sales' && one.setup.range === 'A1:B5', `the chart's spreadsheet source reads ${JSON.stringify(one.setup)} (want Sales, A1:B5)`);
      check(one.caption === 'Sales · Revenue by Month', `a sheet chart is captioned “${one.caption}”`);
      const two = await chartFrom('Costs chart', 'Plan book', costs.id);
      check(two.setup.range === 'A1:B4' && two.source === 'Costs!A1:B4' && two.caption === 'Plan book · Costs · Amount by Item', `a chart from a second sheet: ${JSON.stringify(two)}`);
      await u.shot('10-sheet-chart');

      // A range of words says it has nothing to chart (no row of zero bars); a title and a note above the table are
      // not plotted and do not name the series; a blank cell is a gap, not 0 (review 2A)
      const fillSome = (sheetId, rows) => invoke(s, 'sheet_set_cells', { sheetId, edits: rows.flatMap((r, i) => r.flatMap((v, j) => (v == null ? [] : [{ row: i, col: j, input: String(v) }]))), visible: VIS });
      const words = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Words only' });
      await fillSome(words.sheets[0].id, [['Name', 'Colour'], ['Ann', 'red'], ['Bob', 'blue']]);
      const scores = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Scores' });
      await fillSome(scores.sheets[0].id, [['Team scores'], ['Higher is better'], ['Team', 'Q1', 'Q2'], ['Red', 5, 7], ['Blue', null, 8], ['Green', 4, 6]]);
      await chartFrom('Words chart', 'Words only');
      const wordsNote = await s.exec(`return {note:document.querySelector('.emp-page [data-chart-note]')?.innerText.trim()??'',figs:document.querySelectorAll('.emp-page figure.emp-chart').length,button:!!document.querySelector('.emp-page [data-chart-note] button')}`);
      check(/no numbers to chart/.test(wordsNote.note) && wordsNote.figs === 0 && wordsNote.button, `a chart of words only shows ${JSON.stringify(wordsNote)}`);
      await u.shot('10-chart-words');
      const sc = await chartFrom('Scores chart', 'Scores');
      check(sc.setup.range === 'A1:C6' && sc.caption === 'Scores · Q1, Q2 by Team', `a sheet with a title row charts as ${JSON.stringify(sc)} (want A1:C6, “Scores · Q1, Q2 by Team”)`);
      const fig = await s.exec(`return document.querySelector('.emp-page figure.emp-chart')?.getAttribute('aria-label') ?? ''`);
      check(fig && !/Team scores|Higher is better|Series/.test(fig), `the chart reads “${fig}” (a title or note plotted as a category)`);
      await s.exec(`document.querySelector('.emp-page .emp-chart-block button[aria-label="View as table"]')?.click()`);
      await sleep(600);
      const table = await s.exec(`return [...document.querySelectorAll('.emp-page .emp-chart-table tbody tr')].map(tr=>[...tr.cells].map(c=>c.innerText.trim()))`);
      check(JSON.stringify(table) === JSON.stringify([['Red', '5', '7'], ['Blue', '', '8'], ['Green', '4', '6']]), `the chart's table reads ${JSON.stringify(table)} (a blank cell should stay blank)`);
      await u.shot('10-chart-title-row');

      // The app's own number formats are charted as their values: "In thousands (k)", accounting negatives and zeros,
      // the templates' dash zero; a title above a header of years leaves the years naming the series (review 2A r3)
      const tableOf = async () => {
        await s.exec(`document.querySelector('.emp-page .emp-chart-block button[aria-label="View as table"]')?.click()`);
        await sleep(600);
        return s.exec(`return [...document.querySelectorAll('.emp-page .emp-chart-table tbody tr')].map(tr=>[...tr.cells].map(c=>c.innerText.trim()))`);
      };
      const formats = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Formats' });
      const fs = formats.sheets[0].id;
      await fillSome(fs, [['Item', 'Thousands', 'Accounting', 'Dash zero', 'Percent'], ['a', 2000, 1, 5, 0.25], ['b', 1234500, -1234.5, 0, 0.5], ['c', 500, 0, 7, 0.125]]);
      const styleCol = (col, numFmt) => invoke(s, 'sheet_set_style', { sheetId: fs, rects: [{ r0: 1, c0: col, r1: 3, c1: col }], patch: { numFmt } });
      await styleCol(1, '#,##0.0,"k"');
      await styleCol(2, '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)');
      await styleCol(3, '$#,##0;-$#,##0;"–"');
      await styleCol(4, '0.0%');
      const shown = await invoke(s, 'sheet_get_range', { sheetId: fs, rect: { r0: 2, c0: 1, r1: 2, c1: 3 } });
      const fmt = await chartFrom('Formats chart', 'Formats');
      check(fmt.caption === 'Formats · Thousands, Accounting and 2 more by Item', `a chart of formatted columns (${JSON.stringify(shown.cells.d)}) is captioned “${fmt.caption}”`);
      const fmtFig = await s.exec(`return document.querySelector('.emp-page figure.emp-chart')?.getAttribute('aria-label') ?? ''`);
      const fmtTable = await tableOf();
      const b = fmtTable.find((r) => r[0] === 'b') ?? [];
      const c = fmtTable.find((r) => r[0] === 'c') ?? [];
      check(fmtTable.length === 3 && b.length === 5 && /1,234,500/.test(b[1]) && /^[-−]1,234\.5/.test(b[2]) && b[3] === '0' && c[2] === '0', `the formatted chart's table reads ${JSON.stringify(fmtTable)} (${fmtFig})`);
      await u.shot('10-chart-formats');
      const yearly = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Yearly' });
      await fillSome(yearly.sheets[0].id, [['Sales by year'], ['Region', 2024, 2025], ['North', 10, 12], ['South', 7, 9]]);
      const yr = await chartFrom('Yearly chart', 'Yearly');
      check(yr.caption === 'Yearly · 2024, 2025 by Region', `a title above a header of years charts as “${yr.caption}” (want “Yearly · 2024, 2025 by Region”)`);
      const yrTable = await tableOf();
      check(JSON.stringify(yrTable) === JSON.stringify([['North', '10', '12'], ['South', '7', '9']]), `the yearly chart's table reads ${JSON.stringify(yrTable)}`);
      // A first row of amounts that look like years ("Rent 1950 2000" under a title) is data, not a header, so it is
      // charted rather than silently dropped (review 2A r4)
      const yearish = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Yearish' });
      await fillSome(yearish.sheets[0].id, [['Costs'], ['Rent', 1950, 2000], ['Food', 300, 280]]);
      const yish = await chartFrom('Yearish chart', 'Yearish');
      const yishTable = await tableOf();
      const plain = (t) => t.map((r) => r.map((c) => c.replace(/[,\s]/g, '')));
      check(!/1950|2000/.test(yish.caption) && JSON.stringify(plain(yishTable)) === JSON.stringify([['Rent', '1950', '2000'], ['Food', '300', '280']]), `a headerless range whose first amounts look like years charts as “${yish.caption}” with ${JSON.stringify(yishTable)}`);

      // A chart follows its sheet when it is renamed, and says so when the sheet is removed, rather than reading the
      // first sheet; a spreadsheet in Trash is named and noted, and the chart comes back when it is restored (review 2A r3)
      const captionOf = async (id) => {
        // From another page, so the chart is drawn afresh (following its sheet while shown is checked below).
        await openDoc(tables.id);
        await openDoc(id);
        await waitFor(() => s.exec(`return !!document.querySelector('.emp-page .emp-chart-title') && !document.querySelector('.emp-page .emp-chart-block .emp-skeleton, .emp-page .emp-chart-block [class*=skeleton]')`), 8000, 'the chart').catch((e) => problems.push(e.message));
        await sleep(900);
        return s.exec(`return {caption:document.querySelector('.emp-page .emp-chart-title')?.innerText.trim()??'',note:document.querySelector('.emp-page [data-chart-note]')?.innerText.trim()??'',figs:document.querySelectorAll('.emp-page figure.emp-chart').length}`);
      };
      await invoke(s, 'sheet_update', { id: costs.id, patch: { name: 'Spending' } });
      const renamed = await captionOf(two.id);
      check(renamed.caption === 'Plan book · Spending · Amount by Item' && renamed.figs === 1, `after its sheet was renamed the chart reads ${JSON.stringify(renamed)}`);
      await invoke(s, 'sheet_remove', { id: costs.id });
      const removed = await captionOf(two.id);
      check(removed.caption === 'Plan book' && /The sheet “Costs” isn’t in this spreadsheet any more/.test(removed.note) && removed.figs === 0, `after its sheet was removed the chart reads ${JSON.stringify(removed)}`);
      await u.shot('10-chart-sheet-removed');
      // "Choose a sheet" with one sheet left names that sheet and puts the focus in the form, not on the page (review 2A r4)
      await mouse('.emp-page [data-chart-note] button', 'Choose a sheet');
      await waitFor(() => s.exec(`return !!document.querySelector('.emp-page .emp-source-setup [data-sheet-name], .emp-page .emp-source-setup select')`), 6000, 'the Sheet field').catch((e) => problems.push(e.message));
      await sleep(500);
      const oneLeft = await s.exec(`const b=document.querySelector('.emp-page .emp-source-setup');const a=document.activeElement;return {sheet:b?.querySelector('[data-sheet-name]')?.innerText.trim()??b?.querySelector('select')?.selectedOptions[0]?.text??null,focus:a?(a.tagName+' '+(a.getAttribute('aria-label')??'')):''}`);
      check(oneLeft.sheet === 'Sheet1' && /^(INPUT Range|SELECT)/.test(oneLeft.focus), `“Choose a sheet” with one sheet left shows ${JSON.stringify(oneLeft)}`);
      await u.shot('10-chart-one-sheet-left');
      await mouse('.emp-page .emp-source-setup button', 'Cancel');
      await sleep(500);
      // A key number on the same spreadsheet: with the spreadsheet in Trash it says so on the page with "Change source"
      // (not an endless skeleton), and the chart's "Change source" names the spreadsheet as in Trash (review 2A r4)
      const kpiDoc = (
        await invoke(s, 'page_create', {
          workspaceId: ws,
          parentId: null,
          kind: 'doc',
          title: 'Yearly number',
          doc: docOf({ type: 'kpi', attrs: { source: { kind: 'sheet', workbookId: yearly.page.id, range: 'A1:C4', sheetId: yearly.sheets[0].id }, agg: 'sum', label: 'Total', format: 'number' } }),
        })
      ).meta;
      const kpiState = async () => {
        await openDoc(tables.id);
        await openDoc(kpiDoc.id);
        await waitFor(() => s.exec(`const b=document.querySelector('.emp-page .emp-kpi-block');return !!b && (!!b.querySelector('[data-kpi-note]') || b.matches('[data-kpi-note]') || !b.querySelector('[class*=skeleton]'))`), 8000, 'the key number').catch((e) => problems.push(e.message));
        await sleep(700);
        return s.exec(`const b=document.querySelector('.emp-page .emp-kpi-block');return {text:b?.innerText.replace(/\\s+/g,' ').trim()??'',note:!!b?.matches('[data-kpi-note]'),button:b?.querySelector('[data-kpi-note] button, button.emp-embed-retry')?.innerText.trim()??'',skeleton:!!b?.querySelector('[class*=skeleton]')}`);
      };
      const kpiLive = await kpiState();
      check(/Total17/.test(kpiLive.text.replace(/\s/g, '')) && !kpiLive.note, `a key number on a spreadsheet reads ${JSON.stringify(kpiLive)} (want Total 17)`);
      await invoke(s, 'page_delete', { ids: [yearly.page.id] });
      const kpiTrashed = await kpiState();
      check(kpiTrashed.note && /“Yearly” is in Trash/.test(kpiTrashed.text) && kpiTrashed.button === 'Change source' && !kpiTrashed.skeleton, `a key number whose spreadsheet is in Trash shows ${JSON.stringify(kpiTrashed)}`);
      await u.shot('10-kpi-trashed');
      const trashed = await captionOf(yr.id);
      check(trashed.caption === 'Yearly' && /“Yearly” is in Trash/.test(trashed.note) && trashed.figs === 0, `a chart whose spreadsheet is in Trash reads ${JSON.stringify(trashed)}`);
      await u.shot('10-chart-trashed');
      await mouse('.emp-page [data-chart-note] button', 'Change source');
      await waitFor(() => s.exec(`return /Yearly/.test(document.querySelector('.emp-page .emp-source-setup .emp-source-pick')?.innerText ?? '')`), 6000, 'the spreadsheet named in the form').catch((e) => problems.push(e.message));
      await sleep(400);
      const trashForm = await s.exec(`const b=document.querySelector('.emp-page .emp-source-setup');const a=document.activeElement;return {pick:b?.querySelector('.emp-source-pick')?.innerText.replace(/\\s+/g,' ').trim()??'',hint:[...(b?.querySelectorAll('.emp-source-hint')??[])].map(e=>e.innerText.trim()).join(' '),save:[...(b?.querySelectorAll('button')??[])].find(x=>/Show chart/.test(x.innerText))?.disabled??null,focus:a?.className?.toString()??''}`);
      check(/^Yearly\s*In Trash$/.test(trashForm.pick) && /in Trash/.test(trashForm.hint) && trashForm.save === true && /emp-source-pick/.test(trashForm.focus), `“Change source” on a chart whose spreadsheet is in Trash shows ${JSON.stringify(trashForm)}`);
      await u.shot('10-chart-trashed-change-source');
      await mouse('.emp-page .emp-source-setup button', 'Cancel');
      await sleep(400);
      await invoke(s, 'page_restore', { ids: [yearly.page.id] });
      const back = await captionOf(yr.id);
      check(back.caption === 'Yearly · 2024, 2025 by Region' && back.figs === 1, `after its spreadsheet was restored the chart reads ${JSON.stringify(back)}`);
      const kpiBack = await kpiState();
      check(/Total17/.test(kpiBack.text.replace(/\s/g, '')) && !kpiBack.note, `after its spreadsheet was restored the key number reads ${JSON.stringify(kpiBack)}`);

      // A chart whose spreadsheet was deleted for good says so in a sentence, not "sheet not found" (review 2A r4)
      const doomed = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Doomed book' });
      await fillSome(doomed.sheets[0].id, [['Item', 'Amount'], ['a', 1], ['b', 2]]);
      const doomedDoc = (
        await invoke(s, 'page_create', {
          workspaceId: ws,
          parentId: null,
          kind: 'doc',
          title: 'Doomed chart',
          doc: docOf({ type: 'chart', attrs: { source: { kind: 'sheet', workbookId: doomed.page.id, range: 'A1:B3', sheetId: doomed.sheets[0].id }, spec: { type: 'bar', x: { prop: '$created' }, y: [{ agg: 'sum' }] } } }),
        })
      ).meta;
      await invoke(s, 'page_delete', { ids: [doomed.page.id] });
      await invoke(s, 'page_purge', { ids: [doomed.page.id] });
      const purged = await captionOf(doomedDoc.id);
      const purgedButton = await s.exec(`return document.querySelector('.emp-page [data-chart-note] button')?.innerText.trim() ?? ''`);
      check(purged.note.startsWith('The spreadsheet behind this chart was deleted.') && !/not found/i.test(purged.note) && purgedButton === 'Change source' && purged.figs === 0, `a chart whose spreadsheet was deleted reads ${JSON.stringify(purged)}`);
      await u.shot('10-chart-purged');

      // A range like B2 or A:B is explained, as in the "/sheet" range box, and "Show chart" waits (review 2A)
      await chartSetup('Range hint', 'Sales');
      const rangeState = () => s.exec(`const b=document.querySelector('.emp-source-setup');return {error:b.querySelector('.emp-source-error')?.innerText.trim()??'',off:[...b.querySelectorAll('button')].find(x=>/Show chart/.test(x.innerText))?.disabled??null,invalid:b.querySelector('input[aria-label=Range]')?.getAttribute('aria-invalid')}`);
      for (const bad of ['B2', 'A:B']) {
        await s.exec(`const i=document.querySelector('.emp-source-setup input[aria-label=Range]');i.focus();i.select()`);
        await typeText(s, bad);
        await sleep(300);
        const st = await rangeState();
        check(st.error === 'Use a range like A1:D20, or leave it empty.' && st.off === true && st.invalid === 'true', `the chart range “${bad}” shows ${JSON.stringify(st)}`);
      }
      await s.exec(`const i=document.querySelector('.emp-source-setup input[aria-label=Range]');i.focus();i.select()`);
      await s.keys(KEY.backspace);
      await sleep(300);
      const cleared = await rangeState();
      check(cleared.error === '' && cleared.off === false, `an empty chart range (the used range) shows ${JSON.stringify(cleared)}`);

      // "/sheet": a new or an existing spreadsheet, then a range; the block menu changes it (SH-31)
      const embeds = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Embeds' })).meta;
      await openDoc(embeds.id);
      await caretEnd(s);
      await typeText(s, '/sheet');
      await sleep(700);
      await s.keys(KEY.enter);
      await sleep(900);
      const sub = await menuRows();
      check(sub[0] === 'New spreadsheet' && sub.includes('Sales') && sub.includes('Plan book'), `"/sheet" offers: ${JSON.stringify(sub)}`);
      // the highlight plate sits on the active row under the sub-menu title and a group header (K6)
      const plate = await s.exec(`const o=document.querySelector('.emp-slash [role=option][aria-selected="true"]');const g=document.querySelector('.emp-slash .emp-glide[data-on]');if(!o||!g)return null;const a=o.getBoundingClientRect(),b=g.getBoundingClientRect();return {dy:Math.round(b.top-a.top),dh:Math.round(b.height-a.height)}`);
      check(plate && Math.abs(plate.dy) <= 1 && Math.abs(plate.dh) <= 1, `the "/sheet" highlight sits on its row: ${JSON.stringify(plate)}`);
      await typeText(s, 'Sales');
      await sleep(900);
      const rows = await menuRows();
      for (let i = 0; i < rows.indexOf('Sales'); i++) await s.keys(KEY.down);
      await s.keys(KEY.enter);
      await waitFor(async () => /Range/.test(await active(s)) || /emp-source-input/.test(await active(s)), 5000, 'the range field takes the focus').catch((e) => problems.push(e.message));
      await typeText(s, 'A1:B3');
      await s.keys(KEY.enter);
      const embedAttrs = async () => (await docJson(embeds.id)).match(/"type":"sheetEmbed","attrs":\{[^}]*\}/)?.[0] ?? '';
      await waitFor(async () => (await embedAttrs()).includes(sales.page.id) && (await embedAttrs()).includes('"range":"A1:B3"'), 6000, 'the embed keeps the spreadsheet and range').catch(async (e) => problems.push(`${e.message}: ${await embedAttrs()}`));
      await waitFor(async () => /A1:B3/.test((await visible('.emp-page .ProseMirror [data-content-type=sheetEmbed], .emp-page .ProseMirror .emp-sheet-embed')).join(' ')), 8000, 'the embed shows A1:B3').catch((e) => problems.push(e.message));
      const emb = await s.exec(`const e=document.querySelector('.emp-page .ProseMirror [data-content-type=sheetEmbed]')||document.querySelector('.emp-page .ProseMirror .emp-sheet-embed');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:Math.round(r.left+30),y:Math.round(r.top+12)}`);
      await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: emb.x, y: emb.y, duration: 60 }]);
      await sleep(400);
      await mouse('.emp-handle-grip');
      await sleep(600);
      await mouse('[role=menuitem]', 'Change range');
      await sleep(900);
      const cur = await s.exec(`return document.querySelector('.emp-sheet-range input[aria-label=Range]')?.value ?? null`);
      check(cur === 'A1:B3', `“Change range…” opens with ${JSON.stringify(cur)}`);
      await s.chord([KEY.ctrl], 'a');
      await s.keys(KEY.backspace);
      await s.keys(KEY.enter);
      await waitFor(async () => (await embedAttrs()).includes('"range":""'), 5000, 'an empty range shows the whole sheet').catch((e) => problems.push(e.message));
      await u.shot('10-sheet-embed');

      // An embed whose sheet was removed says so, with "Choose a sheet", rather than showing the first sheet (review 2A r4)
      const ebook = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Embed book' });
      await fillSome(ebook.sheets[0].id, [['First']]);
      const second = await invoke(s, 'sheet_add', { workbookId: ebook.page.id, name: 'Second' });
      await fillSome(second.id, [['Second sheet text', 42]]);
      const edoc = (
        await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Embed removed', doc: docOf({ type: 'sheetEmbed', attrs: { workbookId: ebook.page.id, sheetId: second.id, range: 'A1:B2' } }) })
      ).meta;
      const embedState = async () => {
        await openDoc(tables.id);
        await openDoc(edoc.id);
        await waitFor(() => s.exec(`return !!document.querySelector('.emp-page [data-embed-note]') || /sheet text|First/.test(document.querySelector('.emp-page .ProseMirror')?.innerText ?? '')`), 8000, 'the embed').catch((e) => problems.push(e.message));
        await sleep(600);
        return s.exec(`const p=document.querySelector('.emp-page .ProseMirror');const n=p?.querySelector('[data-embed-note]');return {note:n?.innerText.replace(/\\s+/g,' ').trim()??'',button:n?.querySelector('button')?.innerText.trim()??'',second:/Second sheet text/.test(p?.innerText??''),first:/\\bFirst\\b/.test(p?.innerText??'')}`);
      };
      const shownEmbed = await embedState();
      check(shownEmbed.second && !shownEmbed.note, `an embed of a second sheet shows ${JSON.stringify(shownEmbed)}`);
      await invoke(s, 'sheet_remove', { id: second.id });
      const goneEmbed = await embedState();
      check(/The sheet shown here isn’t in the spreadsheet any more/.test(goneEmbed.note) && goneEmbed.button === 'Choose a sheet' && !goneEmbed.first && !goneEmbed.second, `an embed whose sheet was removed shows ${JSON.stringify(goneEmbed)}`);
      await u.shot('10-embed-sheet-removed');
      await mouse('.emp-page [data-embed-note] button', 'Choose a sheet');
      await waitFor(() => s.exec(`return !!document.querySelector('.emp-sheet-range [data-sheet-name], .emp-sheet-range select')`), 6000, 'the embed settings').catch((e) => problems.push(e.message));
      const embedForm = await s.exec(`const b=document.querySelector('.emp-sheet-range');return {pick:b?.querySelector('.emp-source-pick')?.innerText.trim()??'',sheet:b?.querySelector('[data-sheet-name]')?.innerText.trim()??null}`);
      check(embedForm.pick === 'Embed book' && embedForm.sheet === 'Sheet1', `“Choose a sheet” on the embed opens ${JSON.stringify(embedForm)}`);
      await s.keys(KEY.escape);
      await sleep(500);

      // The embed's spreadsheet is picked by keyboard: Enter in the picker picks (it does not save the choice from
      // before the pick), the focus moves to Range, and Enter there saves the new one (review 2A-2 r4#1)
      const rangeForm = () =>
        s.exec(`const b=document.querySelector('.emp-sheet-range');if(!b)return null;const a=document.activeElement;return {pick:b.querySelector('.emp-source-pick')?.innerText.replace(/\\s+/g,' ').trim()??'',save:[...b.querySelectorAll('button')].find(x=>/Save/.test(x.innerText))?.disabled??null,focus:a?(a.tagName+' '+(a.className||'').toString()):''}`);
      const embedOf = async (id) => (await docJson(id)).match(/"type":"sheetEmbed","attrs":\{[^}]*\}/)?.[0] ?? '';
      const settingsOpen = () => waitFor(() => s.exec(`return !!document.querySelector('.emp-sheet-range .emp-source-pick')`), 6000, 'the embed settings').catch((e) => problems.push(e.message));
      const closeSettings = async () => {
        for (let i = 0; i < 3 && (await rangeForm()); i++) {
          await s.keys(KEY.escape);
          await sleep(400);
        }
      };
      const quince = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Quince book' });
      await fillSome(quince.sheets[0].id, [['Name', 'Score'], ['Ann', 3]]);
      const kdoc = (
        await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Keyboard embed', doc: docOf({ type: 'sheetEmbed', attrs: { workbookId: ebook.page.id, sheetId: ebook.sheets[0].id, range: '' } }) })
      ).meta;
      await openDoc(kdoc.id);
      await waitFor(() => s.exec(`return /\\bFirst\\b/.test(document.querySelector('.emp-page .ProseMirror')?.innerText ?? '')`), 8000, 'the keyboard embed').catch((e) => problems.push(e.message));
      const kEmb = await s.exec(`const e=document.querySelector('.emp-page .ProseMirror [data-content-type=sheetEmbed]')||document.querySelector('.emp-page .ProseMirror .emp-sheet-embed');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:Math.round(r.left+30),y:Math.round(r.top+12)}`);
      await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: kEmb.x, y: kEmb.y, duration: 60 }]);
      await sleep(400);
      await mouse('.emp-handle-grip');
      await sleep(600);
      await mouse('[role=menuitem]', 'Change range');
      await settingsOpen();
      await s.exec(`document.querySelector('.emp-sheet-range .emp-source-pick')?.focus()`);
      await s.keys(KEY.enter);
      await waitFor(async () => /emp-picker-input/.test(await active(s)), 5000, 'Enter on the spreadsheet button opens the picker').catch((e) => problems.push(e.message));
      await typeText(s, 'Quince');
      await sleep(800);
      await s.keys(KEY.enter);
      await sleep(900);
      const kPicked = await rangeForm();
      const kAttrs = await embedOf(kdoc.id);
      check(kPicked?.pick === 'Quince book' && /emp-source-input/.test(kPicked.focus) && kAttrs.includes(ebook.page.id), `Enter on a spreadsheet in the embed's picker leaves ${JSON.stringify(kPicked)} with ${kAttrs} (want the form open on Quince book, the focus in Range, nothing saved yet)`);
      await u.shot('10-embed-keyboard-pick');
      await s.keys(KEY.enter);
      await waitFor(async () => (await embedOf(kdoc.id)).includes(quince.page.id), 5000, 'Enter in Range saves the picked spreadsheet').catch(async (e) => problems.push(`${e.message}: ${await embedOf(kdoc.id)}`));
      await waitFor(async () => !(await rangeForm()), 3000, 'the embed settings close after Enter in Range').catch((e) => problems.push(e.message));

      // An embed on a spreadsheet in Trash, then deleted for good: the note follows while the page stays open, and
      // its settings cannot save that spreadsheet (Save off, Enter does not save, the focus on the spreadsheet
      // picker), as in a chart's "Change source" (review 2A-2 r4#2, r4#3)
      const tbook = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Binned book' });
      await fillSome(tbook.sheets[0].id, [['Kept', 'Score'], ['x', 1]]);
      const tdoc = (
        await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Binned embed', doc: docOf({ type: 'sheetEmbed', attrs: { workbookId: tbook.page.id, sheetId: tbook.sheets[0].id, range: 'A1:B2' } }) })
      ).meta;
      const embedNote = () => s.exec(`return document.querySelector('.emp-page [data-embed-note]')?.innerText.replace(/\\s+/g,' ').trim() ?? ''`);
      await openDoc(tdoc.id);
      await waitFor(() => s.exec(`return /\\bKept\\b/.test(document.querySelector('.emp-page .ProseMirror')?.innerText ?? '')`), 8000, 'the embed of Binned book').catch((e) => problems.push(e.message));
      await invoke(s, 'page_delete', { ids: [tbook.page.id] });
      await waitFor(async () => /“Binned book” is in Trash/.test(await embedNote()), 6000, 'the embed says its spreadsheet is in Trash while shown').catch((e) => problems.push(e.message));
      await mouse('.emp-page [data-embed-note] button', 'Change source');
      await settingsOpen();
      await sleep(400);
      const tForm = await rangeForm();
      check(/^Binned book\s*In Trash$/.test(tForm?.pick ?? '') && tForm.save === true && /emp-source-pick/.test(tForm.focus), `“Change source” on an embed whose spreadsheet is in Trash shows ${JSON.stringify(tForm)} (want Save off and the focus on the spreadsheet)`);
      await u.shot('10-embed-trashed-change-source');
      await s.keys(KEY.enter);
      await sleep(900);
      const tAfter = await rangeForm();
      check(!!tAfter && /emp-picker-input/.test(await active(s)) && (await embedOf(tdoc.id)).includes(tbook.page.id), `Enter in the settings of an embed whose spreadsheet is in Trash left ${JSON.stringify(tAfter)} (want the picker open and nothing saved)`);
      await closeSettings();
      await invoke(s, 'page_purge', { ids: [tbook.page.id] });
      await waitFor(async () => /The spreadsheet shown here was deleted/.test(await embedNote()), 6000, 'the embed says its spreadsheet was deleted while shown').catch(async (e) => problems.push(`${e.message}: ${await embedNote()}`));
      check(!/in Trash/.test(await embedNote()), `after a deletion for good while shown the embed reads “${await embedNote()}”`);
      await mouse('.emp-page [data-embed-note] button', 'Change source');
      await settingsOpen();
      await sleep(400);
      const pForm = await rangeForm();
      check(pForm?.pick === 'Choose a spreadsheet…' && pForm.save === true && /emp-source-pick/.test(pForm.focus), `“Change source” on an embed whose spreadsheet was deleted shows ${JSON.stringify(pForm)} (want Save off and the focus on the spreadsheet)`);
      await u.shot('10-embed-purged-change-source');
      await s.keys(KEY.enter);
      await waitFor(async () => /emp-picker-input/.test(await active(s)), 5000, 'Enter on the spreadsheet button opens the picker').catch((e) => problems.push(e.message));
      await typeText(s, 'Quince');
      await sleep(800);
      await s.keys(KEY.enter);
      await waitFor(async () => /emp-source-input/.test(await active(s)), 5000, 'the focus moves to Range after a pick').catch((e) => problems.push(e.message));
      await s.keys(KEY.enter);
      await waitFor(async () => (await embedOf(tdoc.id)).includes(quince.page.id), 5000, 'the embed takes the spreadsheet picked by keyboard').catch(async (e) => problems.push(`${e.message}: ${await embedOf(tdoc.id)}`));
      await closeSettings();

      // A chart, a key number and an embed follow their spreadsheet while the page stays open: an edit, a removed
      // sheet, Trash and a deletion for good (review 2A-2 r4#3)
      const live = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Live book' });
      await fillSome(live.sheets[0].id, [['Region', '2024', '2025'], ['North', 3, 4], ['South', 5, 5]]);
      const liveTwo = await invoke(s, 'sheet_add', { workbookId: live.page.id, name: 'Second' });
      await fillSome(liveTwo.id, [['Second sheet text'], [null, 42]]);
      // An embed that names no sheet (earlier builds, or settings closed unsaved) shows its spreadsheet's first sheet.
      const loose = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Loose book' });
      await fillSome(loose.sheets[0].id, [['First sheet text'], [null, 1]]);
      const looseNext = await invoke(s, 'sheet_add', { workbookId: loose.page.id, name: 'Next' });
      await fillSome(looseNext.id, [['Next sheet text'], [null, 2]]);
      const lsrc = { kind: 'sheet', workbookId: live.page.id, range: 'A1:C3', sheetId: live.sheets[0].id };
      const ldoc = (
        await invoke(s, 'page_create', {
          workspaceId: ws,
          parentId: null,
          kind: 'doc',
          title: 'Live page',
          doc: docOf(
            { type: 'chart', attrs: { source: lsrc, spec: { type: 'bar', x: { prop: '$created' }, y: [{ agg: 'sum' }] } } },
            { type: 'kpi', attrs: { source: lsrc, agg: 'sum', label: 'Total', format: 'number' } },
            { type: 'sheetEmbed', attrs: { workbookId: live.page.id, sheetId: liveTwo.id, range: 'A1:B2' } },
            { type: 'sheetEmbed', attrs: { workbookId: live.page.id, sheetId: live.sheets[0].id, range: 'A1:C3' } },
            { type: 'sheetEmbed', attrs: { workbookId: loose.page.id, sheetId: null, range: '' } },
          ),
        })
      ).meta;
      const liveState = () =>
        s.exec(`const p=document.querySelector('.emp-page');const t=(c)=>p?.querySelector(c)?.innerText.replace(/\\s+/g,' ').trim()??'';return {chart:t('.emp-chart-block [data-chart-note]'),kpi:t('.emp-kpi-block'),embed:t('[data-embed-note]'),second:/Second sheet text/.test(p?.querySelector('.ProseMirror')?.innerText??''),embeds:[...(p?.querySelectorAll('.ProseMirror [data-content-type=sheetEmbed]')??[])].map((e)=>e.innerText.replace(/\\s+/g,' ').trim().slice(0,90))}`);
      /** Counts, frame by frame, embeds showing a loading skeleton until embed `at` reads `want` (or 6 s pass). */
      const watchEmbed = (at, want) =>
        s.exec(
          `const [at,want]=arguments;const w=window.__embedWatch={skel:0,ms:null};const t0=performance.now();const tick=()=>{const els=[...document.querySelectorAll('.emp-page .ProseMirror [data-content-type=sheetEmbed]')];if(els.some((e)=>e.querySelector('[aria-label="Loading spreadsheet"]')))w.skel++;if((els[at]?.innerText??'').replace(/\\s+/g,' ').includes(want)){w.ms=Math.round(performance.now()-t0);return}if(performance.now()-t0<6000)requestAnimationFrame(tick)};tick();`,
          [at, want],
        );
      const watched = async (what) => {
        await waitFor(async () => (await s.exec('return window.__embedWatch?.ms!=null')) === true, 6000, what).catch(async (e) => problems.push(`${e.message}: ${JSON.stringify((await liveState()).embeds)}`));
        return s.exec('return window.__embedWatch');
      };
      await openDoc(ldoc.id);
      await waitFor(async () => {
        const st = await liveState();
        return /Total 8\b/.test(st.kpi) && st.second;
      }, 8000, 'the live page').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify(await liveState())}`));
      // Blocks below the fold mount as they come near the view.
      await s.exec(`document.querySelectorAll('.emp-page .ProseMirror [data-content-type=sheetEmbed]')[2]?.scrollIntoView({block:'center'})`);
      await waitFor(async () => /Loose book · Sheet1 .*First sheet text/.test((await liveState()).embeds[2] ?? ''), 6000, 'an embed that names no sheet shows the first sheet').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify((await liveState()).embeds)}`));
      await watchEmbed(1, 'North 30 4');
      await invoke(s, 'sheet_set_cells', { sheetId: live.sheets[0].id, edits: [{ row: 1, col: 1, input: '30' }], visible: VIS });
      await waitFor(async () => /Total 35\b/.test((await liveState()).kpi), 6000, 'the key number follows an edit to its spreadsheet while shown').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify(await liveState())}`));
      // The embed of the same range follows it too, without a loading flash: the desktop app sends no sheet:changed for
      // an edit, so the embed reads again when the spreadsheet's edited time moves (review 2A-2 r2 #2).
      const edited = await watched('the embed follows an edit to its spreadsheet while shown');
      check(edited?.ms != null && edited.skel === 0, `an edit while shown: the embed ${JSON.stringify(edited)}`);
      await watchEmbed(2, 'Loose book · Next');
      await invoke(s, 'sheet_remove', { id: loose.sheets[0].id });
      const moved = await watched('an embed that names no sheet shows the new first sheet when its first sheet is removed while shown');
      check(moved?.ms != null && moved.skel === 0 && /Next sheet text/.test((await liveState()).embeds[2] ?? ''), `first sheet removed while shown: the embed ${JSON.stringify(moved)} ${JSON.stringify((await liveState()).embeds[2])}`);
      await invoke(s, 'sheet_remove', { id: liveTwo.id });
      await waitFor(async () => /The sheet shown here isn’t in the spreadsheet any more/.test((await liveState()).embed), 6000, 'the embed says its sheet was removed while shown').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify(await liveState())}`));
      check(!(await liveState()).second, 'an embed whose sheet was removed while shown still shows that sheet');
      await invoke(s, 'page_delete', { ids: [live.page.id] });
      await waitFor(async () => {
        const st = await liveState();
        return /“Live book” is in Trash/.test(st.chart) && /“Live book” is in Trash/.test(st.kpi) && /“Live book” is in Trash/.test(st.embed);
      }, 6000, 'the blocks say their spreadsheet is in Trash while shown').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify(await liveState())}`));
      await invoke(s, 'page_purge', { ids: [live.page.id] });
      await waitFor(async () => {
        const st = await liveState();
        return st.chart.startsWith('The spreadsheet behind this chart was deleted.') && /The spreadsheet behind this number was deleted\./.test(st.kpi) && /The spreadsheet shown here was deleted\./.test(st.embed);
      }, 6000, 'the blocks say their spreadsheet was deleted while shown').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify(await liveState())}`));
      const livePurged = await liveState();
      check(!/in Trash/.test(livePurged.chart + livePurged.kpi + livePurged.embed), `after a deletion for good while shown the page reads ${JSON.stringify(livePurged)}`);
      await u.shot('10-live-purged');

      // Databases: ID prefix (Enter, Escape), grouped totals, template row typing, Formula name (ed-db#2, #5–#7)
      const books = await invoke(s, 'db_create', {
        workspaceId: ws,
        parentId: null,
        title: 'Ledger',
        inline: false,
        properties: [
          { name: 'Status', type: 'select', config: { options: [{ id: 'o1', name: 'Todo', color: 'blue' }, { id: 'o2', name: 'Done', color: 'green' }] } },
          { name: 'Money', type: 'money', config: { currency: 'USD' } },
          { name: 'ID', type: 'unique_id' },
        ],
      });
      let lsc = await invoke(s, 'db_get_schema', { id: books.page.id });
      const LP = Object.fromEntries(lsc.properties.map((p) => [p.name, p]));
      const ltitle = lsc.database.primaryPropId;
      const optId = (n) => LP.Status.config.options.find((o) => o.name === n)?.id;
      for (const [t, st, m] of [['Alpha', 'Todo', '1234.5'], ['Bravo', 'Todo', '10.25'], ['Charlie', 'Done', '99']]) {
        await invoke(s, 'db_row_create', { databaseId: books.page.id, values: { [ltitle]: ROW(t), [LP.Status.id]: { t: 'select', v: optId(st) }, [LP.Money.id]: { t: 'money', v: m, cur: 'USD' } } });
      }
      await invoke(s, 'db_update', { id: books.page.id, patch: { templates: [{ id: 'tpl1', name: 'Review', values: { [ltitle]: ROW('Weekly review') } }] } });
      const lview = lsc.views[0];
      await invoke(s, 'db_view_update', { id: lview.id, patch: { visibleProps: [ltitle, LP.Status.id, LP.Money.id, LP.ID.id], footerAggs: { [LP.Money.id]: 'sum' }, groupBy: { prop: LP.Status.id } } });
      await u.route(`#/db/${books.page.id}`);
      await waitFor(() => s.exec(`return document.querySelectorAll('.edb-group-head').length === 2`), 10000, 'the grouped table').catch((e) => problems.push(e.message));
      await sleep(600);
      const heads = await visible('.edb-group-head');
      check(heads.some((t) => t.includes('$1,244.75')) && heads.some((t) => t.includes('$99.00')), `grouped table totals: ${JSON.stringify(heads)}`);
      await invoke(s, 'db_view_update', { id: lview.id, patch: { groupBy: null } });
      await sleep(1000);
      for (const [typed, close, want] of [['bk', 'enter', 'BK'], ['tk', 'escape', 'TK']]) {
        await mouse('.edb-table [role=columnheader]', 'ID');
        await sleep(600);
        await mouse('.edb-prop-menu button', 'Settings');
        await sleep(600);
        await mouse('input[aria-label="Prefix"]');
        await s.chord([KEY.ctrl], 'a');
        await typeText(s, typed);
        if (close === 'enter') {
          await s.keys(KEY.enter);
          await sleep(400);
        }
        await s.keys(KEY.escape);
        await sleep(300);
        await s.keys(KEY.escape);
        await sleep(800);
        lsc = await invoke(s, 'db_get_schema', { id: books.page.id });
        const prefix = lsc.properties.find((p) => p.id === LP.ID.id)?.config?.prefix;
        check(prefix === want, `the ID prefix typed and closed with ${close} saved as ${JSON.stringify(prefix)} (want ${want})`);
      }
      const ids = await s.exec(`const ci=[...document.querySelectorAll('.edb-table [role=columnheader]')].findIndex(h=>h.innerText.trim()==='ID');return [...document.querySelectorAll('.edb-table [data-index]')].map(r=>r.querySelector('[data-col="'+ci+'"]')?.innerText.trim())`);
      check(ids.length === 3 && ids.every((t) => /^TK-\d+$/.test(t)), `ID cells read ${JSON.stringify(ids)}`);
      // New ▾ → a template: what is typed straight away lands at the end of the template's title
      await mouse('.edb-new-more');
      await sleep(500);
      await mouse('[role=menuitem]', 'Review');
      await typeText(s, ' two');
      await waitFor(async () => (await s.exec(`return document.querySelector('.edb-rowpage-title')?.value ?? ''`)) === 'Weekly review two', 5000, 'keys typed after New from template name the row').catch(async (e) => problems.push(`${e.message}: ${await s.exec(`return document.querySelector('.edb-rowpage-title')?.value ?? null`)} (focus ${await active(s)})`));
      await s.keys(KEY.escape);
      await sleep(1000);
      // + → Text: the name typed then Escape is kept; + → Formula: the name takes the focus and Enter creates it
      for (const type of ['Text', 'Formula']) {
        await mouse('.edb-th-add');
        await sleep(600);
        // Formula is one of the "14 more types": typing finds it.
        await typeText(s, type);
        await sleep(200);
        await mouse('.edb-type-list button', type);
        await sleep(800);
        check(/edb-input/.test(await active(s)), `a new ${type} property focuses ${await active(s)}, not its name`);
        await typeText(s, `My ${type.toLowerCase()}`);
        await s.keys(type === 'Formula' ? KEY.enter : KEY.escape);
        await sleep(900);
        await s.keys(KEY.escape);
        await sleep(300);
        await s.keys(KEY.escape);
        await sleep(500);
      }
      lsc = await invoke(s, 'db_get_schema', { id: books.page.id });
      const names = lsc.properties.map((p) => `${p.name}:${p.type}`);
      check(names.includes('My text:text') && names.includes('My formula:formula'), `new properties: ${JSON.stringify(names)}`);
      // A dragged row moves once, to where it is dropped (K5: the move no longer runs inside a state updater)
      const order = async () => (await invoke(s, 'db_query', { databaseId: books.page.id, window: { offset: 0, limit: 20 }, reqId: Math.floor(Math.random() * 1e6) })).rows.map((r) => r.values[ltitle]?.v?.map?.((x) => x.text).join(''));
      const before = await order();
      const rowBox = (i) => s.exec(`const r=document.querySelector('.edb-table [data-index="'+arguments[0]+'"]');const b=r.getBoundingClientRect();return {x:Math.round(b.left+40),y:Math.round(b.top+b.height/2),h:Math.round(b.height)}`, [i]);
      const r0 = await rowBox(0);
      await pointer(s, [{ type: 'pointerMove', origin: 'viewport', x: r0.x, y: r0.y, duration: 60 }]);
      await sleep(400);
      const dragGrip = await s.exec(`const g=document.querySelector('.edb-table [data-index="0"] .edb-drag');if(!g)return null;const b=g.getBoundingClientRect();return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}`);
      const r3 = await rowBox(3);
      if (!dragGrip) problems.push('a table row shows no drag handle on hover');
      else {
        await pointer(s, [
          { type: 'pointerMove', origin: 'viewport', x: dragGrip.x, y: dragGrip.y, duration: 30 },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerMove', origin: 'viewport', x: dragGrip.x, y: dragGrip.y + 10, duration: 80 },
          { type: 'pointerMove', origin: 'viewport', x: dragGrip.x, y: r3.y - Math.round(r3.h / 2) + 2, duration: 200 },
          { type: 'pause', duration: 150 },
          { type: 'pointerUp', button: 0 },
        ]);
        const want = [before[1], before[2], before[0], ...before.slice(3)];
        await waitFor(async () => JSON.stringify(await order()) === JSON.stringify(want), 5000, 'the dragged row lands below the third').catch(async (e) => problems.push(`${e.message}: ${JSON.stringify(await order())} (was ${JSON.stringify(before)})`));
      }
      await u.shot('10-database');

      // Markdown export then import through the page's Export menu and the Import dialog (the native save and open
      // dialogs, answered with xdotool): a chart, a key number, a watchlist and contents come back as blocks, nested
      // ones under their list item (numbered ones too), and a bare `emp-block` written by earlier builds imports as a
      // block (review 2A-2 x2, x1, r4#4)
      const pid = appPidOf(dataHome);
      const mdDir = mkdtempSync(join(tmpdir(), 'ultranote-e2e-docsdb-md-'));
      try {
        const dialogText = () => s.exec(`return [...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText.replace(/\\s+/g,' ')).join(' | ')`);
        const exactAt = (css, label) =>
          s.exec(
            `const e=[...document.querySelectorAll(arguments[0])].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled&&(e.innerText||'').replace(/\\s+/g,' ').trim()===arguments[1]});if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}`,
            [css, label],
          );
        const clickExact = async (css, label) => {
          let p = null;
          for (let i = 0; i < 40 && !p; i++) {
            p = await exactAt(css, label);
            if (!p) await sleep(200);
          }
          if (!p) throw new Error(`no ${css} reading “${label}”`);
          await clickAt(p);
        };
        const kindsOf = (d) => {
          const out = [];
          const walk = (g, depth) => {
            for (const c of g?.content ?? []) {
              if (c.type !== 'blockContainer') continue;
              out.push('  '.repeat(depth) + c.content[0].type);
              if (c.content[1]) walk(c.content[1], depth + 1);
            }
          };
          walk(d.content[0], 0);
          return out;
        };
        // A block's type and text, a line break (or a line end in an HTML block's text) as ⏎ (Rust's `tree_text`).
        const treeText = (d) => {
          const out = [];
          const walk = (g, depth) => {
            for (const c of g?.content ?? []) {
              if (c.type !== 'blockContainer') continue;
              const n0 = c.content[0];
              const t = (n0.content ?? []).map((x) => (x.type === 'text' ? x.text.replace(/\n/g, '⏎') : x.type === 'hardBreak' ? '⏎' : '')).join('');
              out.push('  '.repeat(depth) + n0.type + (t && n0.type !== 'codeBlock' ? `:${t}` : ''));
              if (c.content[1]) walk(c.content[1], depth + 1);
            }
          };
          walk(d.content[0], 0);
          return out;
        };
        const importMd = async (path, title) => {
          const before = new Set((await pages()).map((p) => p.id));
          await u.route('#/settings/data');
          await sleep(800);
          await clickExact('.st-dialog button', 'Import…');
          await waitFor(async () => /Drop a file here or click to choose/.test(await dialogText()), 8000, 'the Import dialog');
          await clickExact('[role=dialog] *', 'Drop a file here or click to choose');
          await answerDialog(pid, /^(open|select|choose)/i, path);
          await waitFor(async () => /Markdown file|Imported /.test(await dialogText()), 15000, `“${title}.md” recognised as a Markdown file`);
          // A stray Return from the file chooser may already have pressed Import; the summary is then showing.
          if (!/Imported /.test(await dialogText())) await clickExact('[role=dialog] button', 'Import');
          await waitFor(async () => /Imported /.test(await dialogText()), 20000, `the summary of importing “${title}.md”`);
          await s.keys(KEY.escape);
          await sleep(600);
          return (await pages()).find((p) => !before.has(p.id) && !p.deletedAt && p.title === title) ?? null;
        };
        const mdBook = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Markdown book' });
        await fillSome(mdBook.sheets[0].id, [['Item', 'Amount'], ['Rent', 900], ['Food', 300]]);
        const msrc = { kind: 'sheet', workbookId: mdBook.page.id, range: 'A1:B3', sheetId: mdBook.sheets[0].id };
        const mchart = { type: 'chart', attrs: { source: msrc, spec: { type: 'bar', x: { prop: '$created' }, y: [{ agg: 'sum' }] } } };
        let bn = 0;
        const B = (content, kids) => ({ type: 'blockContainer', attrs: { id: `md${String(bn++).padStart(10, '0')}` }, content: kids ? [content, { type: 'blockGroup', content: kids }] : [content] });
        const words = (t) => [{ type: 'text', text: t }];
        const mdPage = (
          await invoke(s, 'page_create', {
            workspaceId: ws,
            parentId: null,
            kind: 'doc',
            title: 'Markdown round trip',
            doc: {
              type: 'doc',
              attrs: { schemaVersion: 1 },
              content: [
                {
                  type: 'blockGroup',
                  content: [
                    B({ type: 'paragraph', content: words('Before') }),
                    B(mchart, [B({ type: 'paragraph', content: words('Under the chart') })]),
                    B({ type: 'kpi', attrs: { source: msrc, agg: 'sum', label: 'Total', format: 'number' } }),
                    B({ type: 'watchlist', attrs: { watchlistId: null } }),
                    B({ type: 'toc', attrs: {} }),
                    B({ type: 'heading', attrs: { level: 2 }, content: words('Section') }),
                    B({ type: 'bulletItem', content: words('Item with a chart') }, [B(mchart), B({ type: 'bulletItem', content: words('Sub after chart') })]),
                    B({ type: 'numberedItem', content: words('Step one') }, [B({ type: 'toc', attrs: {} })]),
                    B({ type: 'numberedItem', content: words('Step two') }, [B({ type: 'paragraph', content: words('Note under step two') })]),
                    // Text that would start a list, a rule or a heading underline at a line start, and hashtags (fix round 2B).
                    B({ type: 'paragraph', content: [...words('Shopping:'), { type: 'hardBreak' }, ...words('- milk')] }),
                    B({ type: 'paragraph', content: [...words('Steps:'), { type: 'hardBreak' }, ...words('1. first')] }),
                    B({ type: 'paragraph', content: [...words('Rule'), { type: 'hardBreak' }, ...words('---')] }),
                    B({ type: 'paragraph', content: words('Tag #work and issue #42') }),
                    // Two breaks in a row, leading spaces or a tab, spaces after a break (fix round 2B r2).
                    B({ type: 'paragraph', content: [...words('Double'), { type: 'hardBreak' }, { type: 'hardBreak' }, ...words('break')] }),
                    B({ type: 'paragraph', content: words('    four spaces lead') }),
                    B({ type: 'paragraph', content: words('\tTab lead') }),
                    B({ type: 'paragraph', content: words('\u3000ideographic lead, no-break end\u00a0') }),
                    B({ type: 'paragraph', content: [...words('text'), { type: 'hardBreak' }, ...words('    indented after break')] }),
                    B({ type: 'paragraph', content: words('After') }),
                  ],
                },
              ],
            },
          })
        ).meta;
        const mdKinds = kindsOf((await invoke(s, 'page_get', { id: mdPage.id })).doc);
        await openDoc(mdPage.id);
        await sleep(800);
        await mouse('button[aria-label="Page options"]');
        await sleep(600);
        await mouse('[role=menuitem]', 'Export');
        await sleep(400);
        await mouse('[role=menuitem]', 'Markdown');
        const mdFile = join(mdDir, 'Markdown round trip.md');
        await answerDialog(pid, /save|export/i, mdFile);
        await waitFor(() => existsSync(mdFile), 15000, 'the exported Markdown file');
        await sleep(500);
        const mdText = readFileSync(mdFile, 'utf8');
        check((mdText.match(/```emp-block/g) ?? []).length === 6 && /\n {3}```emp-block\n/.test(mdText), `the exported Markdown keeps ${(mdText.match(/```emp-block/g) ?? []).length} emp-blocks (want 6, one indented under “1. Step one”)`);
        // A blank line follows a block under an item and comes before a paragraph under one (else it would merge into
        // the item's text); what follows stays in the item on import, in Rust and in the browser preview (review 2A-2 r2 #1).
        check(/ {2}```\n\n {2}- Sub after chart\n/.test(mdText) && /\n2\. Step two\n\n {3}Note under step two\n/.test(mdText), `the exported Markdown nests “Sub after chart” and “Note under step two”: ${JSON.stringify(mdText.slice(mdText.indexOf('- Item with')).slice(0, 900))}`);
        const mdBack = await importMd(mdFile, 'Markdown round trip');
        const backKinds = mdBack ? kindsOf((await invoke(s, 'page_get', { id: mdBack.id })).doc) : [];
        check(JSON.stringify(backKinds) === JSON.stringify(mdKinds), `Markdown export then import gives ${JSON.stringify(backKinds)} (want ${JSON.stringify(mdKinds)})`);
        // docs-2a2-r3 #1/#2: the export escapes what would start a block at a line start and every `#`, so the text comes
        // back as it was and the import collects no tags (no "Tags:" line is added on each round trip).
        // Fix round 2B r2: a break is a backslash at the end of its line (two in a row keep the paragraph whole) and
        // spaces or a tab leading a line start with a character reference, so they are not read as code or dropped.
        const wantMd = ['Shopping:\\\n\\- milk', 'Steps:\\\n1\\. first', 'Rule\\\n\\---', 'Tag \\#work and issue \\#42', 'Double\\\n\\\nbreak', '\n&#32;   four spaces lead\n', '\n&#9;Tab lead\n', '\n\u3000ideographic lead, no-break end\u00a0\n', 'text\\\n&#32;   indented after break'];
        check(wantMd.every((x) => mdText.includes(x)) && !/\S {2}\n/.test(mdText), `the exported Markdown escapes line starts and hashtags and writes breaks with a backslash: ${JSON.stringify(mdText.slice(mdText.indexOf('Shopping')).slice(0, 400))}`);
        const backTree = mdBack ? treeText((await invoke(s, 'page_get', { id: mdBack.id })).doc) : [];
        const keptText = ['paragraph:Shopping:⏎- milk', 'paragraph:Steps:⏎1. first', 'paragraph:Rule⏎---', 'paragraph:Tag #work and issue #42', 'paragraph:Double⏎⏎break', 'paragraph:    four spaces lead', 'paragraph:\tTab lead', 'paragraph:\u3000ideographic lead, no-break end\u00a0', 'paragraph:text⏎    indented after break'];
        check(keptText.every((x) => backTree.includes(x)) && !backTree.some((x) => /^paragraph:Tags:/.test(x)), `after Markdown export then import the text reads ${JSON.stringify(backTree.filter((x) => /^paragraph:/.test(x)))}`);
        if (mdBack) {
          await openDoc(mdBack.id);
          await waitFor(() => s.exec(`const p=document.querySelector('.emp-page .ProseMirror');return !!p.querySelector('.emp-chart-title') && /Total\\s*1,200/.test(p.querySelector('.emp-kpi-block')?.innerText ?? '') && !!p.querySelector('[data-content-type=watchlist]') && /Section/.test(p.querySelector('[data-content-type=toc]')?.innerText ?? '')`), 10000, 'the imported chart, key number, watchlist and contents').catch((e) => problems.push(e.message));
          await u.shot('10-markdown-reimported');
        }
        // A bare emp-block (`{"type":"chart",…}`), as earlier builds wrote, imports as a block; one that is not a block stays code
        const oldFile = join(mdDir, 'Earlier build.md');
        writeFileSync(
          oldFile,
          ['# Earlier build', '', 'Before', '', '```emp-block', JSON.stringify(mchart), '```', '', '- Item', '  ```emp-block', `  ${JSON.stringify({ type: 'kpi', attrs: { source: msrc, agg: 'sum', label: 'Net', format: 'number' } })}`, '  ```', '', '```emp-block', '{"type":"toc"}', '```', '', '```emp-block', '{"type":"text","text":"not a block"}', '```', '', 'After', ''].join('\n'),
        );
        const oldBack = await importMd(oldFile, 'Earlier build');
        const oldKinds = oldBack ? kindsOf((await invoke(s, 'page_get', { id: oldBack.id })).doc) : [];
        check(JSON.stringify(oldKinds) === JSON.stringify(['paragraph', 'chart', 'bulletItem', '  kpi', 'toc', 'codeBlock', 'paragraph']), `a Markdown file from an earlier build imports as ${JSON.stringify(oldKinds)}`);
        if (oldBack) {
          await openDoc(oldBack.id);
          await waitFor(() => s.exec(`const p=document.querySelector('.emp-page .ProseMirror');return !!p.querySelector('.emp-chart-title') && /Net\\s*1,200/.test(p.querySelector('.emp-kpi-block')?.innerText ?? '')`), 10000, 'the chart and key number from an earlier build').catch((e) => problems.push(e.message));
        }
        // Hand-written Markdown: a block or a sub-list is under an item only when it reaches the item's text column
        // ("1. Step one" then "  - sub" is a list of its own), a line end is a space unless two spaces break it, a lazy
        // line carries an item's text on, a quote's second paragraph sits under it. The browser preview's importer
        // reads the same text to the same tree (markdownBlocks.test.ts; Rust: under_indented_lines_soft_breaks_and_
        // lazy_lines_read_as_commonmark) — review 2A-2 r3.
        const handFile = join(mdDir, 'Hand written.md');
        writeFileSync(
          handFile,
          '# Hand written\n\n1. Step one\n  - two-space sub\n2. Step two\n  ```js\n  two-space fence\n  ```\n3. Step three\n  > two-space quote\n\n- Bullet\n ```js\n one-space fence\n ```\n\n- Lazy item\ncontinues lazily\n- Item with  \n  a hard break\n- C\n      six-space line\n\nPara\n    four-space continuation\n\nHard  \nbreak\n\n> Quote line one\n> line two  \n> after a break\n>\n> Second quote paragraph\n\n- a\n  ```js\n  let x = 1;\n  ```\n  More of a\n  - b\n   - c\n\n10. Ten\n   - three-space bullet\n\nEnd\n',
        );
        const handBack = await importMd(handFile, 'Hand written');
        const handTree = handBack ? treeText((await invoke(s, 'page_get', { id: handBack.id })).doc) : [];
        const handWant = ['numberedItem:Step one', 'bulletItem:two-space sub', 'numberedItem:Step two', 'codeBlock', 'numberedItem:Step three', 'quote:two-space quote', 'bulletItem:Bullet', 'codeBlock', 'bulletItem:Lazy item continues lazily', 'bulletItem:Item with⏎a hard break', 'bulletItem:C six-space line', 'paragraph:Para four-space continuation', 'paragraph:Hard⏎break', 'quote:Quote line one line two⏎after a break', '  paragraph:Second quote paragraph', 'bulletItem:a', '  codeBlock', '  paragraph:More of a', '  bulletItem:b', '  bulletItem:c', 'numberedItem:Ten', 'bulletItem:three-space bullet', 'paragraph:End'];
        check(JSON.stringify(handTree) === JSON.stringify(handWant), `hand-written Markdown imports as ${JSON.stringify(handTree)} (want ${JSON.stringify(handWant)})`);
        // docs-2a2-r3 #2/#3: hashtags are read from the text as written (not `\#`, not numbers, not inside a word); an HTML
        // block keeps no line end after its last line, and text before an image no trailing space.
        const tagFile = join(mdDir, 'Html and tags.md');
        writeFileSync(tagFile, '# Html and tags\n\nPlan #work and #home/sub, #42, a#b, \\#escaped\n\n<div>hi</div>\n\n<div>\nline two\n</div>\n\nText before image\n![pic](https://example.com/p.png)\n\nEnd\n');
        const tagBack = await importMd(tagFile, 'Html and tags');
        const tagTree = tagBack ? treeText((await invoke(s, 'page_get', { id: tagBack.id })).doc) : [];
        const tagWant = ['paragraph:Plan #work and #home/sub, #42, a#b, #escaped', 'paragraph:<div>hi</div>', 'paragraph:<div>⏎line two⏎</div>', 'paragraph:Text before image', 'image', 'paragraph:End', 'paragraph:Tags: #work #home/sub'];
        check(JSON.stringify(tagTree) === JSON.stringify(tagWant), `Markdown with HTML, hashtags and an image imports as ${JSON.stringify(tagTree)} (want ${JSON.stringify(tagWant)})`);
        // Fix round 2B r3: a paragraph's edges lose only spaces, tabs and line ends (CommonMark); an ideographic space,
        // a no-break space or an em space there is text and stays (Rust: unicode_white_space_at_paragraph_edges_is_text).
        const wideFile = join(mdDir, 'Wide spaces.md');
        writeFileSync(wideFile, '# Wide spaces\n\n\u3000indent\n\n\u00a0nbsp lead\n\n  ascii lead and trail  \n\n\u2003em\u3000\n\n\u3000\n\nEnd\n');
        const wideBack = await importMd(wideFile, 'Wide spaces');
        const wideTree = wideBack ? treeText((await invoke(s, 'page_get', { id: wideBack.id })).doc) : [];
        const wideWant = ['paragraph:\u3000indent', 'paragraph:\u00a0nbsp lead', 'paragraph:ascii lead and trail', 'paragraph:\u2003em\u3000', 'paragraph:\u3000', 'paragraph:End'];
        check(JSON.stringify(wideTree) === JSON.stringify(wideWant), `Markdown with wide spaces at paragraph edges imports as ${JSON.stringify(wideTree)} (want ${JSON.stringify(wideWant)})`);
        // Fix round 3: every callout keeps its kind (GitHub alerts, plus a comment for a look of its own), blocks under a
        // quote or a callout stay under it, marks keep white space outside their delimiters and still apply next to
        // punctuation, a code span holds backticks, numbered lists keep their first number, an image that was never
        // fetched keeps its address, and a line break in a table cell comes back (r3-md-callout, r3-md-marks, r3-md-misc).
        const tx = (text, marks) => (marks ? { type: 'text', text, marks: marks.map((m) => ({ type: m })) } : { type: 'text', text });
        const callout = (v, color, text, kids, t = 'lucide') => B({ type: 'callout', attrs: { icon: { t, v }, color }, content: text ? words(text) : [] }, kids);
        const bangTarget = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Bang target' })).meta;
        // Fix round 5 (r5-md-pagelinks): a page in the trash is no target for a link in an imported file.
        const gonePage = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Gone page' })).meta;
        await invoke(s, 'page_delete', { ids: [gonePage.id] });
        const r3Page = (
          await invoke(s, 'page_create', {
            workspaceId: ws,
            parentId: null,
            kind: 'doc',
            title: 'Round three',
            doc: {
              type: 'doc',
              attrs: { schemaVersion: 1 },
              content: [
                {
                  type: 'blockGroup',
                  content: [
                    callout('info', 'blue', 'A note'),
                    callout('lightbulb', 'green', 'A tip'),
                    callout('circle-alert', 'purple', 'Important'),
                    callout('triangle-alert', 'yellow', 'A warning'),
                    callout('octagon-x', 'red', 'Careful'),
                    callout('clipboard-list', 'gray', 'Front matter look'),
                    callout('🔥', 'orange', 'Own look', [B({ type: 'paragraph', content: words('Inside the callout') }), B({ type: 'bulletItem', content: words('Item inside') })], 'emoji'),
                    B({ type: 'quote', content: words('Quoted') }, [B({ type: 'paragraph', content: words('Under the quote') }), B({ type: 'quote', content: words('Nested quote') })]),
                    B({ type: 'paragraph', content: [tx('Hello world ', ['bold']), tx('text and'), tx(' lead', ['italic']), tx(' and '), tx('"quoted"', ['bold']), tx('after, '), tx('code `x`', ['code']), tx(', '), tx('under', ['underline']), tx(' and '), tx('gone', ['strike'])] }),
                    B({ type: 'numberedItem', attrs: { start: 3 }, content: words('Third') }, [B({ type: 'numberedItem', attrs: { start: 7 }, content: words('Seventh') })]),
                    B({ type: 'numberedItem', attrs: { start: 3 }, content: words('Fourth') }),
                    B({ type: 'image', attrs: { pendingUrl: 'https://example.com/a b.png', caption: 'Remote' } }),
                    B({ type: 'table', attrs: { headerRow: true }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: words('Head') }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [...words('line'), { type: 'hardBreak' }, ...words('two')] }] }] }),
                    // Fix round 3 r2: a quote or callout with no text of its own keeps its nested blocks in order (a
                    // paragraph after a heading or an item is not lifted into its text), and a line break right after
                    // underlined or linked text stays a break.
                    B({ type: 'quote', content: [] }, [B({ type: 'heading', attrs: { level: 2, toggle: false, collapsed: false }, content: words('Heading first') }), B({ type: 'paragraph', content: words('Then a paragraph') })]),
                    callout('info', 'blue', '', [B({ type: 'bulletItem', content: words('Item first') }), B({ type: 'paragraph', content: words('Then text') })]),
                    B({ type: 'paragraph', content: [tx('under', ['underline']), { type: 'hardBreak' }, tx('next line')] }),
                    B({ type: 'paragraph', content: [tx('Read the '), { type: 'text', text: 'guide', marks: [{ type: 'link', attrs: { href: 'https://example.com/' } }] }, { type: 'hardBreak' }, tx('for more')] }),
                    // An item with no text keeps the blocks under it (its first block follows the marker line).
                    B({ type: 'bulletItem', content: [] }, [B({ type: 'codeBlock', attrs: { language: 'js' }, content: words('x()') }), B({ type: 'paragraph', content: words('After the code') })]),
                    // Fix round 3 r3: an item with nothing after its marker keeps its blocks when the first is a list
                    // that starts at another number, or when the item holds only a line break; an empty item right
                    // under an item's text stays under it; a `!` before a link or a page link stays text; a line break
                    // in a heading comes back.
                    B({ type: 'paragraph', content: words('Bare items') }),
                    B({ type: 'bulletItem', content: [] }, [B({ type: 'numberedItem', attrs: { start: 3 }, content: words('Three under') }), B({ type: 'numberedItem', attrs: { start: 3 }, content: words('Four under') })]),
                    B({ type: 'paragraph', content: words('Then') }),
                    B({ type: 'numberedItem', attrs: { start: 7 }, content: [] }, [B({ type: 'numberedItem', attrs: { start: 7 }, content: words('Seven under') })]),
                    B({ type: 'paragraph', content: words('And') }),
                    B({ type: 'bulletItem', content: [{ type: 'hardBreak' }] }, [B({ type: 'numberedItem', attrs: { start: 2 }, content: words('Two under') }), B({ type: 'paragraph', content: words('Tail under') })]),
                    B({ type: 'bulletItem', content: words('Foo') }, [B({ type: 'bulletItem', content: [] })]),
                    B({ type: 'paragraph', content: [tx('Great!'), { type: 'text', text: 'Read more', marks: [{ type: 'link', attrs: { href: 'https://example.com/more' } }] }, tx(' today')] }),
                    B({ type: 'paragraph', content: [tx('Hi!'), { type: 'mention', attrs: { kind: 'page', pageId: bangTarget.id } }] }),
                    // Fix round 5 (r5-md-emptypara): a bullet, numbered or task item, a quote or a callout with no text of
                    // its own keeps an empty (or line-break-only) first block and the blocks after it.
                    B({ type: 'bulletItem', content: [] }, [B({ type: 'paragraph', content: [] }), B({ type: 'paragraph', content: words('Bullet child') })]),
                    B({ type: 'numberedItem', attrs: { start: 1 }, content: [] }, [B({ type: 'paragraph', content: [{ type: 'hardBreak' }] }), B({ type: 'bulletItem', content: words('Numbered child') })]),
                    B({ type: 'todoItem', attrs: { checked: false }, content: [] }, [B({ type: 'paragraph', content: [] }), B({ type: 'paragraph', content: words('Task child') })]),
                    B({ type: 'quote', content: [] }, [B({ type: 'paragraph', content: [{ type: 'hardBreak' }] }), B({ type: 'paragraph', content: words('Quote child') })]),
                    callout('info', 'blue', '', [B({ type: 'paragraph', content: [] }), B({ type: 'paragraph', content: words('Callout child') })]),
                    // Fix round 5 (r5-md-pagelinks): a link to a page of the workspace stays a link to it; a mention of a
                    // page in the trash comes back as its text only.
                    B({ type: 'paragraph', content: [tx('See '), { type: 'text', text: 'the target', marks: [{ type: 'link', attrs: { href: `emp://page/${bangTarget.id}` } }] }, tx(' here')] }),
                    B({ type: 'paragraph', content: [tx('Gone '), { type: 'mention', attrs: { kind: 'page', pageId: gonePage.id } }] }),
                    B({ type: 'heading', attrs: { level: 2, toggle: false, collapsed: false }, content: [...words('Two'), { type: 'hardBreak' }, ...words('lines')] }),
                    B({ type: 'paragraph', content: words('End') }),
                  ],
                },
              ],
            },
          })
        ).meta;
        // Type, the attributes that make it, text with marks (`text{bold,italic}`), children.
        const lookOf = (d) => {
          // Runs of text with their marks; white space at a mark's edges counts as unmarked (the export writes it
          // outside the delimiters, so "**Hello world** text" and "**Hello world **text" are the same words).
          const inl = (n) => {
            const runs = [];
            const push = (text, key) => {
              if (!text) return;
              const last = runs[runs.length - 1];
              if (last && last.key === key) last.text += text;
              else runs.push({ text, key });
            };
            for (const x of n.content ?? []) {
              if (x.type !== 'text') {
                push(x.type === 'hardBreak' ? '⏎' : `[${x.type}]`, '');
                continue;
              }
              const key = (x.marks ?? []).map((m) => m.type).sort().join(',');
              const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(x.text);
              push(m[1], '');
              push(m[2], key);
              push(m[3], '');
            }
            return runs.map((r) => (r.key ? `${r.text}{${r.key}}` : r.text)).join('');
          };
          const walk = (g) =>
            (g?.content ?? []).filter((c) => c.type === 'blockContainer').map((c) => {
              const n = c.content[0];
              const a = n.attrs ?? {};
              const o = { type: n.type };
              if (n.type === 'callout') o.look = `${a.icon?.t}:${a.icon?.v}/${a.color}`;
              if (n.type === 'numberedItem' && a.start != null) o.start = a.start;
              if (n.type === 'image') o.src = a.pendingUrl ?? a.assetId ?? null;
              if (n.type === 'table') o.rows = (n.content ?? []).map((r) => (r.content ?? []).map(inl));
              else if (inl(n)) o.text = inl(n);
              if (c.content[1]) o.kids = walk(c.content[1]);
              return o;
            });
          return walk(d.content[0]);
        };
        const r3Want = lookOf((await invoke(s, 'page_get', { id: r3Page.id })).doc);
        // A line break with nothing around it cannot be written in Markdown: that block comes back with no text of its
        // own (an item, or a first block under a container with no text, fix round 5).
        const noLoneBreak = (bs) => {
          for (const b of bs) {
            if (b.text === '⏎') delete b.text;
            if (b.kids) noLoneBreak(b.kids);
          }
        };
        noLoneBreak(r3Want);
        // A page outside the export is written as a link to emp://page/<id>; importing it into the same workspace gives
        // the mention back (after the `!`, not as an image) (fix round 5, r5-md-pagelinks). The mention of a page in the
        // trash is written as "Linked page" and comes back as that text only.
        for (const b of r3Want) if (b.text === 'Gone [mention]') b.text = 'Gone Linked page';
        await openDoc(r3Page.id);
        await sleep(800);
        await mouse('button[aria-label="Page options"]');
        await sleep(600);
        await mouse('[role=menuitem]', 'Export');
        await sleep(400);
        await mouse('[role=menuitem]', 'Markdown');
        const r3File = join(mdDir, 'Round three.md');
        await answerDialog(pid, /save|export/i, r3File);
        await waitFor(() => existsSync(r3File), 15000, 'the exported “Round three” Markdown file');
        await sleep(500);
        const r3Md = readFileSync(r3File, 'utf8');
        const r3Bits = [
          '> [!NOTE]\n> A note\n',
          '> [!TIP]\n> A tip\n',
          '> [!IMPORTANT]\n> Important\n',
          '> [!WARNING]\n> A warning\n',
          '> [!CAUTION]\n> Careful\n',
          '> <!-- emp-callout {"color":"gray","icon":{"t":"lucide","v":"clipboard-list"}} -->\n> Front matter look\n',
          // The 🔥 emoji is stored as its Lucide icon (flame) when the page is made.
          '> [!WARNING]\n> <!-- emp-callout {"color":"orange","icon":{"t":"lucide","v":"flame"}} -->\n> Own look\n>\n> Inside the callout\n>\n> - Item inside\n',
          '> Quoted\n>\n> Under the quote\n>\n> > Nested quote\n',
          '**Hello world** text and *lead* and **"quoted"**&#x61;fter, `` code `x` ``, <u>under</u> and ~~gone~~',
          '3. Third\n\n   7. Seventh\n4. Fourth\n',
          '![Remote](https://example.com/a%20b.png)',
          '| line<br>two |',
          '>\n>\n> ## Heading first\n>\n> Then a paragraph\n',
          '> [!NOTE]\n>\n> - Item first\n>\n> Then text\n',
          '<u>under</u>\\\nnext line\n',
          'Read the [guide](https://example.com/)\\\nfor more\n',
          '- \n  ```js\n  x()\n  ```\n\n  After the code\n',
          '- \n  3. Three under\n  4. Four under\n\nThen\n',
          '7. \n   7. Seven under\n\nAnd\n',
          '- \n  2. Two under\n\n  Tail under\n',
          '- Foo\n\n  - \n',
          'Great\\![Read more](https://example.com/more) today\n',
          `Hi\\![Bang target](emp://page/${bangTarget.id})\n`,
          '- \n  <br>\n\n  <br>\n\n  Bullet child\n',
          '1. \n   <br>\n\n   <br>\n\n   - Numbered child\n',
          '- [ ] \n  <br>\n\n  <br>\n\n  Task child\n',
          '>\n>\n> <br>\n>\n> <br>\n>\n> Quote child\n',
          '> [!NOTE]\n>\n> <br>\n>\n> <br>\n>\n> Callout child\n',
          `See [the target](emp://page/${bangTarget.id}) here\n`,
          `Gone [Linked page](emp://page/${gonePage.id})\n`,
          '## Two<br>lines\n',
        ];
        const r3Missing = r3Bits.filter((b) => !r3Md.includes(b));
        check(!r3Missing.length && !r3Md.includes('[!note]') && !r3Md.includes('](assets/)'), `the exported Markdown of round three misses ${JSON.stringify(r3Missing)}: ${JSON.stringify(r3Md.slice(0, 1400))}`);
        const r3Back = await importMd(r3File, 'Round three');
        const r3Got = r3Back ? lookOf((await invoke(s, 'page_get', { id: r3Back.id })).doc) : [];
        check(JSON.stringify(r3Got) === JSON.stringify(r3Want), `round three after Markdown export then import: ${JSON.stringify(r3Got)} (want ${JSON.stringify(r3Want)})`);
        // The page links point at the page itself: the mention after "Hi!" and the link on "the target" (fix round 5).
        if (r3Back) {
          const inlineOf = (d) => (d.content[0].content ?? []).filter((c) => c.type === 'blockContainer').map((c) => c.content[0].content ?? []);
          const r3Inline = inlineOf((await invoke(s, 'page_get', { id: r3Back.id })).doc);
          const hiMention = r3Inline.find((xs) => xs[0]?.text === 'Hi!')?.find((x) => x.type === 'mention')?.attrs?.pageId ?? null;
          const seeLink = r3Inline.find((xs) => xs[0]?.text === 'See ')?.find((x) => x.text === 'the target')?.marks?.find((m) => m.type === 'link')?.attrs?.href ?? null;
          const goneBits = JSON.stringify(r3Inline.find((xs) => xs[0]?.text?.startsWith('Gone')) ?? null);
          check(hiMention === bangTarget.id, `the imported "Hi!" paragraph mentions ${hiMention} (want the page Bang target, ${bangTarget.id})`);
          check(seeLink === `emp://page/${bangTarget.id}`, `the imported "See the target" link goes to ${seeLink} (want emp://page/${bangTarget.id})`);
          check(!goneBits.includes('mention') && !goneBits.includes('emp://'), `the mention of a page in the trash imports as text only, got ${goneBits}`);
        }
        if (r3Back) {
          await openDoc(r3Back.id);
          await sleep(900);
          // The list starts at 3 on screen too: the first item of each run sets the counter to its number (editor.css),
          // the next item of the run counts on from it (4.).
          const nums = await s.exec(`return [...document.querySelectorAll('.emp-page .ProseMirror .emp-block[data-type="numberedItem"] > .emp-numbered')].slice(0,3).map(e=>getComputedStyle(e).counterSet)`);
          check(JSON.stringify(nums) === JSON.stringify(['emp-num 3', 'emp-num 7', 'none']), `the imported numbered items set the counter to ${JSON.stringify(nums)}, want the runs to start at 3 and 7 and the next item to count on`);
          await u.shot('10-markdown-round-three');
          // The blocks of fix round 3 r3, at the end of the page: the lists stay under their items, no image card.
          const r3Images = await s.exec(`const pm=document.querySelector('.emp-page .ProseMirror');[...pm.querySelectorAll('.emp-block')].pop()?.scrollIntoView({block:'end'});return pm.querySelectorAll('.emp-block[data-type="image"]').length`);
          check(r3Images === 1, `the imported round three page shows ${r3Images} image blocks (want only the remote image, no image made from a link after “!”)`);
          await sleep(400);
          await u.shot('10b-markdown-round-three-end');
        }
        // r3-ds#2: a table cell keeps an ideographic or no-break space at its edges (only spaces and tabs are trimmed),
        // in Rust and in the browser preview alike (markdownParity.json).
        const cellFile = join(mdDir, 'Wide cells.md');
        writeFileSync(cellFile, '# Wide cells\n\n| a | b |\n|---|---|\n| \u3000x | y\u00a0 |\n|  t\t | \tu |\n');
        const cellBack = await importMd(cellFile, 'Wide cells');
        const cellRows = cellBack ? lookOf((await invoke(s, 'page_get', { id: cellBack.id })).doc).find((b) => b.type === 'table')?.rows : null;
        check(JSON.stringify(cellRows) === JSON.stringify([['a', 'b'], ['\u3000x', 'y\u00a0'], ['t', 'u']]), `table cells with wide spaces import as ${JSON.stringify(cellRows)}`);

        // Fix round 5 (r5-db-moneyparse): money read from a CSV follows one rule, here and in the browser preview. “(12)”
        // is −12, currency signs, grouping and spaces are fine, and “1e3” is refused: its cell stays empty and the
        // summary counts it.
        const moneyFile = join(mdDir, 'Money text.csv');
        writeFileSync(moneyFile, 'Title,Amount\nA,$1.00\nB,(12)\nC,1e3\nD,"$1,234.50"\nE,$ 5\nF,"$ 1 234"\nG,( $7.25 )\n');
        {
          const before = new Set((await pages()).map((p) => p.id));
          await u.route('#/settings/data');
          await sleep(800);
          await clickExact('.st-dialog button', 'Import…');
          await waitFor(async () => /Drop a file here or click to choose/.test(await dialogText()), 8000, 'the Import dialog');
          await clickExact('[role=dialog] *', 'Drop a file here or click to choose');
          await answerDialog(pid, /^(open|select|choose)/i, moneyFile);
          await waitFor(async () => /CSV file|Created /.test(await dialogText()), 15000, '“Money text.csv” recognised as a CSV file');
          if (!/Created /.test(await dialogText())) await clickExact('[role=dialog] button', 'Import');
          await waitFor(async () => /Created /.test(await dialogText()), 20000, 'the summary of importing “Money text.csv”');
          const summary = await dialogText();
          check(/Created “Money text” with 7 rows\./.test(summary) && /1 value couldn’t be converted and was left empty\./.test(summary), `the money CSV import says: ${summary}`);
          await u.shot('10-money-csv-summary');
          await s.keys(KEY.escape);
          await sleep(600);
          const mdb = (await pages()).find((p) => !before.has(p.id) && !p.deletedAt && p.title === 'Money text');
          check(!!mdb, 'the money CSV made no database');
          if (mdb) {
            const msc = await invoke(s, 'db_get_schema', { id: mdb.id });
            const amt = msc.properties.find((p) => p.name === 'Amount');
            check(amt?.type === 'money', `the Amount column was typed ${amt?.type}`);
            const q = await invoke(s, 'db_query', { databaseId: mdb.id, window: { offset: 0, limit: 20 }, reqId: 51 });
            const got = q.rows.map((r) => r.values[amt?.id]?.v ?? null);
            check(JSON.stringify(got) === JSON.stringify(['1.00', '-12', null, '1234.50', '5', '1234', '-7.25']), `the money CSV imported ${JSON.stringify(got)}`);
          }
        }

        // Fix round 5 (r5-notion-links): a Notion export whose database cells link to rows. The links that match become a
        // relation to the database holding them and the rest are counted in one line per column, never one line per
        // link; a column with no match stays text. The browser preview gives the same (notion_links.json, which
        // crates/emp-store/tests/notion_links.rs writes from this very export, and src/backend/mock/notionLinks.test.ts).
        {
          const fx = JSON.parse(readFileSync(new URL('../../../crates/emp-store/tests/fixtures/notion_links.json', import.meta.url), 'utf8'));
          const src = join(mdDir, 'notion-src');
          for (const [name, text] of Object.entries(fx.files)) {
            mkdirSync(join(src, name, '..'), { recursive: true });
            writeFileSync(join(src, name), text);
          }
          const zipFile = join(mdDir, 'Notion links.zip');
          execFileSync('zip', ['-q', '-r', zipFile, '.'], { cwd: src });
          const before = new Set((await pages()).map((p) => p.id));
          await u.route('#/settings/data');
          await sleep(800);
          await clickExact('.st-dialog button', 'Import…');
          await waitFor(async () => /Drop a file here or click to choose/.test(await dialogText()), 8000, 'the Import dialog');
          await clickExact('[role=dialog] *', 'Drop a file here or click to choose');
          await answerDialog(pid, /^(open|select|choose)/i, zipFile);
          await waitFor(async () => /Notion export|Imported /.test(await dialogText()), 15000, '“Notion links.zip” recognised as a Notion export');
          if (!/Imported /.test(await dialogText())) await clickExact('[role=dialog] button', 'Import');
          await waitFor(async () => /Imported /.test(await dialogText()), 20000, 'the summary of importing “Notion links.zip”');
          const summary = await dialogText();
          check(
            /2 links in Owner couldn’t be matched\./.test(summary) && /The links in Refs couldn’t be matched and were kept as text\./.test(summary) && /1 link couldn’t be matched: Home/.test(summary),
            `the Notion import says: ${summary}`,
          );
          check(!/Zed|Ghost|Nope|Lost/.test(summary), `the Notion import lists unmatched row links one by one: ${summary}`);
          await u.shot('10-notion-links-summary');
          await s.keys(KEY.escape);
          await sleep(600);
          const made = (await pages()).filter((p) => !before.has(p.id) && !p.deletedAt);
          const people = made.find((p) => p.title === 'People');
          const tasks = made.find((p) => p.title === 'Tasks');
          check(!!people && !!tasks, `the Notion import made ${made.map((p) => p.title).join(', ')}`);
          if (people && tasks) {
            const tsc = await invoke(s, 'db_get_schema', { id: tasks.id });
            const owner = tsc.properties.find((p) => p.name === 'Owner');
            const refs = tsc.properties.find((p) => p.name === 'Refs');
            check(owner?.type === 'relation' && owner.config?.targetDatabaseId === people.id, `Owner became ${owner?.type} to ${owner?.config?.targetDatabaseId}`);
            check(refs?.type === 'text', `Refs became ${refs?.type}`);
          }
        }
      } catch (e) {
        problems.push(`Markdown export and import: ${e.message}`);
        await u.shot('10-markdown-error').catch(() => undefined);
      } finally {
        rmSync(mdDir, { recursive: true, force: true });
      }
    }

    const errs10 = (await u.errors()).filter((e) => !/ResizeObserver loop/.test(e));
    check(!errs10.length, `console errors (fix round 2A): ${errs10.join(' | ')}`);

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
      // The window found first can be replaced while the app starts (an X BadWindow later): look it up again.
      win = windowOf(child.pid) ?? win;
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
