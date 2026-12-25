// Closing the window after a lock (Ultranote 1.0 docs-db lane, review blocker). A document editor holds the window's
// close for a moment to save the last words (ED-04); a lock reloads the page, and the listener the old page left in
// Tauri must not keep the window from closing afterwards. On an encrypted workspace that opens on a document:
//   1. unlock, lock (Ctrl+Shift+L), unlock again, type, Alt+F4: the app exits on the first Alt+F4 and the words are
//      kept (the app runs on its own: WebKit's WebDriver session keeps its window open);
//   2. unlock, lock, Alt+F4 at the lock screen (no editor on the new page): the app exits.
// Before that, in the same encrypted workspace (fix round 3, r3-x-exportreauth): a spreadsheet's Export › CSV and a
// database's More › Export as CSV ask for the password first ("Confirm it’s you"), then open the save dialog and write
// the file; the second export, within five minutes, does not ask again; the database toast says "Exported 1 row".
// Port: E2E_PORT (default 5100; the native port is E2E_PORT + 1).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardEncrypted, endSession } from '../lib/flows.mjs';
import { appPidsForDataHome } from '../lib/cleanup.mjs';

export const name = 'docs-db-close';

const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';

async function invoke(s, cmd, req) {
  const r = await s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:true,v:v===undefined?null:JSON.parse(JSON.stringify(v))}),e=>done({ok:false,e:JSON.stringify(e)}))`,
    [cmd, req],
  );
  if (!r.ok) throw new Error(`${cmd}: ${r.e}`);
  return r.v;
}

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

/** Runs the app on its own (no WebDriver) and gives back its window and an "exited" probe. */
async function launchAlone(app, dataHome) {
  const child = spawn(app, [], { env: { ...process.env, XDG_DATA_HOME: dataHome, XDG_CONFIG_HOME: join(dataHome, 'config'), WEBKIT_DISABLE_COMPOSITING_MODE: '1' }, stdio: 'ignore' });
  let exited = false;
  child.on('exit', () => (exited = true));
  let win = null;
  for (let i = 0; i < 160 && !win; i++) {
    await sleep(250);
    win = windowOf(child.pid);
  }
  return { child, win, exited: () => exited };
}

const xdo = (...args) => execFileSync('xdotool', args);
const xdoText = (...args) => {
  try {
    return execFileSync('xdotool', args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

/** The pid of the app launched for `dataHome` (its XDG_DATA_HOME), '' when it is not running. The shared helper reads
 * /proc and matches the app by name, so a WebKitWebDriver or tauri-driver for the same folder, or another lane's app
 * whose command line merely mentions emp-app, is never taken for it (fix round 5, r5-specs-pids). */
function appPidOf(dataHome) {
  return String(appPidsForDataHome(dataHome)[0] ?? '');
}

/** The app's native save dialog, if one is shown. */
const saveWindow = (pid) => xdoText('search', '--all', '--onlyvisible', '--pid', String(pid), '--name', '.').split('\n').find((w) => /^\d+$/.test(w) && /save|export/i.test(xdoText('getwindowname', w))) ?? null;

/** Answers the app's native save dialog with `path` (location bar, then Enter). */
async function answerSave(pid, path) {
  let win = null;
  for (const t0 = Date.now(); !win && Date.now() - t0 < 15000; ) {
    win = saveWindow(pid);
    if (!win) await sleep(250);
  }
  if (!win) throw new Error('no native save dialog');
  const shown = () => xdoText('search', '--all', '--onlyvisible', '--pid', String(pid), '--name', '.').split('\n').includes(win);
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(attempt ? 1500 : 1000);
    if (!shown()) return;
    xdoText('windowactivate', '--sync', win);
    await sleep(400);
    if (!shown()) return;
    xdoText('key', '--clearmodifiers', 'ctrl+a');
    xdoText('type', '--delay', '12', path);
    await sleep(400);
    if (!shown()) return;
    xdoText('key', '--clearmodifiers', 'Return');
    for (const t0 = Date.now(); Date.now() - t0 < 4000 && shown(); ) await sleep(250);
    if (!shown()) return;
  }
  throw new Error(`the save dialog did not take ${path}`);
}

async function unlockAlone(win) {
  xdo('windowactivate', '--sync', win);
  await sleep(500);
  xdo('type', '--delay', '20', PASSWORD);
  await sleep(300);
  xdo('key', 'Return');
  await sleep(9000);
}

async function lockAlone(win) {
  xdo('windowactivate', '--sync', win);
  xdo('key', 'ctrl+shift+l');
  // The vault locks, Rust reloads the page 250 ms later, and the lock screen boots.
  await sleep(7000);
}

async function closeAlone(run, ms = 15000) {
  xdo('windowactivate', '--sync', run.win);
  xdo('key', 'alt+F4');
  for (let i = 0; i < ms / 250 && !run.exited(); i++) await sleep(250);
  return run.exited();
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5100);
  const app = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';
  const dataHome = mkdtempSync(join(tmpdir(), 'ultranote-e2e-docsdb-close-'));
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  let s = await desktopSession({ app, port, nativePort: port + 1, dataHome });
  let u = ui(s, { shotsDir: shots, prefix: name });
  let pageId = null;
  try {
    await waitBoot(s, u);
    await onboardEncrypted(s, u, { password: PASSWORD, tasks: false, waitApps: false });
    const ws = (await invoke(s, 'workspace_list', {}))[0].id;
    pageId = (await invoke(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Close after lock' })).meta.id;
    await invoke(s, 'settings_set_vault', { patch: { startPage: pageId } });
    // ── Exports out of the encrypted workspace ask for the password first (r3-x-exportreauth).
    const scratch = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'ultranote-e2e-encexport-'));
    try {
      const pid = appPidOf(dataHome);
      const status = await invoke(s, 'vault_status', {});
      check(!(status.reauthValidUntil && status.reauthValidUntil > Date.now()), 'precondition: the password was confirmed already, so the ask cannot be seen');
      const asking = () => s.exec(`return [...document.querySelectorAll('[role=dialog]')].some(d=>/Confirm it/.test(d.innerText))`);
      const toastsNow = () => s.exec(`return [...document.querySelectorAll('.emp-toast')].map(t=>t.textContent.replace(/\\s+/g,' ').trim())`);
      const waitFor = async (fn, ms) => {
        for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) {
          const v = await fn().catch(() => null);
          if (v) return v;
        }
        return null;
      };
      /** Opens the menu of the button `css` and picks the item whose text matches `item`. */
      const menuPick = async (css, item) => {
        const found = await s.exec(`const b=document.querySelector(arguments[0]);if(!b)return false;b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}));return true`, [css]);
        if (!found) throw new Error(`no ${css}`);
        await sleep(700);
        const ok = await s.exec(`const m=[...document.querySelectorAll('[role=menuitem]')].find(e=>new RegExp(arguments[0]).test(e.textContent.trim()));if(!m)return false;m.click();return true`, [item]);
        if (!ok) throw new Error(`no "${item}" under ${css}`);
      };
      // A spreadsheet: Export › CSV asks first, then saves.
      const book = await invoke(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Secret sums' });
      await invoke(s, 'sheet_set_cells', { sheetId: book.sheets[0].id, edits: [{ row: 0, col: 0, input: 'Total' }, { row: 0, col: 1, input: '42' }], visible: { r0: 0, c0: 0, r1: 20, c1: 10 } });
      await u.route(`#/sheet/${book.page.id}`);
      await sleep(2500);
      await s.exec(`[...document.querySelectorAll('header button')].find(b=>b.textContent.trim()==='Export')?.setAttribute('data-e2e-export','')`);
      await menuPick('[data-e2e-export]', 'as CSV$');
      const asked = await waitFor(asking, 6000);
      check(!!asked, 'encrypted spreadsheet export: no "Confirm it’s you" before saving');
      check(!saveWindow(pid), 'encrypted spreadsheet export: the save dialog opened before the password was asked for');
      await u.shot('enc-export-asks-first');
      if (asked) {
        await u.fill('Password', PASSWORD);
        await u.click('Confirm', { within: '[role=dialog]', selector: 'button' });
        const csv = join(scratch, 'Secret sums.csv');
        await answerSave(pid, csv).catch((e) => problems.push(`encrypted spreadsheet export: ${e.message}`));
        const written = await waitFor(async () => existsSync(csv) && /Total,42/.test(readFileSync(csv, 'utf8')), 15000);
        check(!!written, 'encrypted spreadsheet export: the CSV was not written');
        const done = await waitFor(async () => (await toastsNow()).find((t) => /Export complete/.test(t)) ?? null, 8000);
        check(!!done, `encrypted spreadsheet export: no "Export complete" toast (${JSON.stringify(await toastsNow())})`);
      }
      // A database with one row: View › Export this view, CSV, within the five minutes: no second ask; "Exported 1 row".
      const db = await invoke(s, 'db_create', { workspaceId: ws, parentId: null, title: 'Secret list', inline: false });
      await invoke(s, 'db_row_create', { databaseId: db.page.id });
      await u.route(`#/db/${db.page.id}`);
      await sleep(2500);
      // View › Export this view: CSV (updated with the 1.0 header, not run on this machine).
      await u.click('View', { within: 'main', selector: '.edb-view-key' });
      await u.click('CSV', { within: '.edb-view-panel', selector: 'button' });
      await sleep(900);
      check(!(await asking()), 'encrypted database export: asked for the password again within five minutes');
      const dbCsv = join(scratch, 'Secret list.csv');
      await answerSave(pid, dbCsv).catch((e) => problems.push(`encrypted database export: ${e.message}`));
      check(!!(await waitFor(async () => existsSync(dbCsv), 15000)), 'encrypted database export: the CSV was not written');
      const t = await waitFor(async () => (await toastsNow()).find((m) => /^Exported/.test(m)) ?? null, 8000);
      // The toast's title and description run together in its text ("Exported 1 rowSecret list – Table.csv").
      check(/^Exported 1 row(?!s)/.test(t || ''), `encrypted database export toast: ${JSON.stringify(t || (await toastsNow()))}`);
      await u.shot('enc-export-database');
      const errs = await u.errors().catch(() => []);
      check(!errs.length, `console errors during the encrypted exports: ${JSON.stringify(errs).slice(0, 300)}`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } catch (e) {
    problems.push(`setup threw: ${e.stack || e.message}`);
  }
  await endSession(s);
  try {
    if (pageId) {
      // ── 1. Lock and unlock with the document open, type, close at once: closes, and the words are kept.
      const a = await launchAlone(app, dataHome);
      if (!a.win) problems.push('the app did not open a window on its own');
      else {
        await sleep(8000);
        await unlockAlone(a.win);
        await lockAlone(a.win);
        await unlockAlone(a.win);
        xdo('windowactivate', '--sync', a.win);
        xdo('mousemove', '--window', a.win, '520', '222', 'click', '1');
        await sleep(800);
        xdo('type', '--delay', '15', 'after the lock LOCKTAIL');
        await sleep(200);
        const closed = await closeAlone(a);
        check(closed, 'after a lock and unlock, Alt+F4 did not close the window (a document had been open)');
        if (!closed) {
          check(await closeAlone(a, 5000), 'a second Alt+F4 did not close it either');
          if (!a.exited()) a.child.kill('SIGKILL');
        }
      }
      // ── 2. Lock, then close at the lock screen (no editor on the page that replaced it): closes.
      for (let i = 0; i < 40 && ((await portOpen(port)) || (await portOpen(port + 1))); i++) await sleep(250);
      const b = await launchAlone(app, dataHome);
      if (b.win) {
        await sleep(8000);
        await unlockAlone(b.win);
        await lockAlone(b.win);
        const closed = await closeAlone(b);
        check(closed, 'Alt+F4 at the lock screen did not close the window after a lock');
        if (!closed) b.child.kill('SIGKILL');
      } else problems.push('the app did not open a window on its own (second run)');
      // ── The words typed in run 1 are on disk.
      s = await desktopSession({ app, port, nativePort: port + 1, dataHome });
      u = ui(s, { shotsDir: shots, prefix: name });
      await waitBoot(s, u);
      await invoke(s, 'vault_unlock', { password: PASSWORD });
      const got = await invoke(s, 'page_get', { id: pageId });
      check(JSON.stringify(got.doc).includes('LOCKTAIL'), `the words typed after the lock were lost on close: ${JSON.stringify(got.doc).slice(0, 300)}`);
    }
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('error').catch(() => undefined);
  } finally {
    await endSession(s);
    try {
      rmSync(dataHome, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
  return problems;
}
