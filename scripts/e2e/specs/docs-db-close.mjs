// Closing the window after a lock (Ultranote 1.0 docs-db lane, review blocker). A document editor holds the window's
// close for a moment to save the last words (ED-04); a lock reloads the page, and the listener the old page left in
// Tauri must not keep the window from closing afterwards. On an encrypted workspace that opens on a document:
//   1. unlock, lock (Ctrl+Shift+L), unlock again, type, Alt+F4: the app exits on the first Alt+F4 and the words are
//      kept (the app runs on its own: WebKit's WebDriver session keeps its window open);
//   2. unlock, lock, Alt+F4 at the lock screen (no editor on the new page): the app exits.
// Port: E2E_PORT (default 5100; the native port is E2E_PORT + 1).
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardEncrypted, endSession } from '../lib/flows.mjs';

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
