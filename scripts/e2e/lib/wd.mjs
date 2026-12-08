// Minimal W3C WebDriver client with no dependencies.
//
// Two targets share it:
//   desktop  – the real Ultranote binary, driven through tauri-driver (which wraps WebKitWebDriver on Linux).
//   webkit   – the browser build (mock backend) in WebKitGTK's MiniBrowser, the same engine the Linux app uses.
//
// Each desktop session gets its own data directory (XDG_DATA_HOME) because tauri-driver is spawned per session.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atExit, killDataHome } from './cleanup.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(base, method, path, body) {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(j).slice(0, 500)}`);
  return j.value;
}

// Ports Node's fetch refuses to connect to (the WHATWG "bad ports" list): a driver on one of them can never be
// reached, and fetch fails with a bare "fetch failed". E2E_PORT bases such as 5050 or 5051 land specs that add +10 or
// +20 on 5060 / 5061.
const BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111,
  113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548,
  554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665,
  6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** Throws a clear message for a port Node's fetch will refuse, before anything is spawned on it. */
export function checkPort(port, what = 'WebDriver port') {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${what} ${port} is not a port number`);
  if (BAD_PORTS.has(n)) {
    throw new Error(`${what} ${n} is on Node's list of blocked ports (fetch refuses it); pick another E2E_PORT, e.g. ${nearbyGoodPort(n)}`);
  }
  return n;
}

/** A port near `n` that is not blocked (and leaves room for the +1 native port and the +10/+20 some specs add). */
function nearbyGoodPort(n) {
  const ok = (p) => p >= 1024 && p + 21 <= 65535 && ![0, 1, 10, 11, 20, 21].some((d) => BAD_PORTS.has(p + d));
  for (let d = 100; d < 20000; d += 100) {
    if (ok(n + d)) return n + d;
    if (ok(n - d)) return n - d;
  }
  return 6300;
}

/** Offsets from E2E_PORT that specs use: +0..+3 for most, +10..+13 (firstrun-encrypted, crosslane-apps) and +20..+23
 *  (firstrun-resume). Two lanes whose bases are less than 30 apart reach each other's drivers. */
export const PORT_OFFSETS = [0, 1, 2, 3, 10, 11, 12, 13, 20, 21, 22, 23];

/** Resolves true when nothing listens on 127.0.0.1:`port` (where tauri-driver and WebKitWebDriver listen). */
export const portFree = (port) =>
  new Promise((res) => {
    const srv = createServer();
    srv.once('error', () => res(false));
    srv.listen({ port, host: '127.0.0.1', exclusive: true }, () => srv.close(() => res(true)));
  });

/** The ports of `base` + PORT_OFFSETS that something already listens on. */
export async function busyPorts(base) {
  const out = [];
  for (const d of PORT_OFFSETS) if (!(await portFree(base + d))) out.push(base + d);
  return out;
}

// A port someone else listens on would answer our /status and take our POST /session (another lane's driver:
// "Maximum number of active sessions"). A driver of our own that is still shutting down frees its port within a
// moment, so wait a little before refusing.
async function claimPorts(pairs, ms = 3000) {
  const t0 = Date.now();
  for (;;) {
    const busy = [];
    for (const [p, what] of pairs) if (!(await portFree(p))) busy.push(`${what} ${p}`);
    if (!busy.length) return;
    if (Date.now() - t0 > ms) {
      throw new Error(
        `${busy.join(' and ')} already in use (another lane's driver, or one left behind?). Lane E2E_PORT bases must be at least 30 apart: specs use base ${PORT_OFFSETS.map((d) => `+${d}`).join(' ')}.`,
      );
    }
    await sleep(200);
  }
}

async function waitForPort(base, ms = 15000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < ms) {
    try {
      await fetch(base + '/status');
      return;
    } catch (e) {
      last = e;
      await sleep(150);
    }
  }
  throw new Error(`WebDriver at ${base} did not start${last?.cause?.code ? ` (${last.cause.code})` : ''}`);
}

// Environment events seen by sessions of this process (r5-harness-reload): the dev server reloading or dropping the
// page mid-spec. `run.mjs` takes them after each spec, labels a failure that came with one as an environment problem
// and runs that spec once more.
const envEvents = [];

/** The environment events recorded since the last call (and forgets them). */
export function takeEnvEvents() {
  return envEvents.splice(0);
}

/**
 * Reads the dev-server evidence `holdDevReloads` (flows.mjs) leaves in sessionStorage, and whether the page is still the
 * one it hooked (`s.bootOrigin`). Best effort: a session whose window is already gone records nothing.
 */
async function collectEnvEvents(s, q) {
  const v = await Promise.race([
    q('POST', '/execute/sync', {
      script: `try{const k='__e2eDevReload';const a=JSON.parse(sessionStorage.getItem(k)||'[]');sessionStorage.removeItem(k);return {a,origin:performance.timeOrigin}}catch(e){return null}`,
      args: [],
    }).catch(() => null),
    sleep(2000).then(() => null),
  ]);
  if (!v || !Array.isArray(v.a) || !v.a.length) return;
  const reloaded = typeof s.bootOrigin === 'number' && typeof v.origin === 'number' ? v.origin !== s.bootOrigin : null;
  const notes = v.a.map((n) => String(n?.why ?? n));
  // Only Vite's own events show the dev server acted. Tauri's "Couldn't find callback id" also happens without one (the
  // app reloading itself on a lock, a listener torn down while Rust answers), and a changed page can be the app's own
  // reload: both are supporting detail, never enough on their own to call a failure an environment problem.
  const devServer = notes.some((n) => !n.startsWith('Tauri:'));
  envEvents.push({ session: s.id, notes, reloaded, devServer });
}

function wrap(base, id, cleanup) {
  const q = (m, p, b) => request(base, m, `/session/${id}${p}`, b);
  const el = (v) => Object.values(v)[0];
  const s = {
    id,
    exec: (script, args = []) => q('POST', '/execute/sync', { script, args }),
    execAsync: (script, args = []) => q('POST', '/execute/async', { script, args }),
    go: (url) => q('POST', '/url', { url }),
    shot: async (file) => writeFileSync(file, Buffer.from(await q('GET', '/screenshot'), 'base64')),
    find: async (css) => el(await q('POST', '/element', { using: 'css selector', value: css })),
    findAll: async (css) => (await q('POST', '/elements', { using: 'css selector', value: css })).map(el),
    click: (e) => q('POST', `/element/${e}/click`, {}),
    type: (e, text) => q('POST', `/element/${e}/value`, { text }),
    clear: (e) => q('POST', `/element/${e}/clear`, {}),
    /** Type into whatever has focus (W3C key actions). Use '' for Enter, '' for Escape. */
    keys: (text) =>
      q('POST', '/actions', {
        actions: [{ type: 'key', id: 'kb', actions: [...text].flatMap((c) => [{ type: 'keyDown', value: c }, { type: 'keyUp', value: c }]) }],
      }).then(() => q('DELETE', '/actions')),
    /** Press a chord, e.g. chord([''], 'k') for Ctrl+K. Modifier codes: Ctrl , Shift , Alt , Meta . */
    chord: (mods, key) =>
      q('POST', '/actions', {
        actions: [
          {
            type: 'key',
            id: 'kb',
            actions: [
              ...mods.map((m) => ({ type: 'keyDown', value: m })),
              { type: 'keyDown', value: key },
              { type: 'keyUp', value: key },
              ...[...mods].reverse().map((m) => ({ type: 'keyUp', value: m })),
            ],
          },
        ],
      }).then(() => q('DELETE', '/actions')),
    /** W3C input actions (pointer and key input sources, run together tick by tick), released afterwards. */
    actions: (actions) => q('POST', '/actions', { actions }).then(() => q('DELETE', '/actions')),
    source: () => q('GET', '/source'),
    end: async () => {
      await collectEnvEvents(s, q);
      await request(base, 'DELETE', `/session/${id}`).catch(() => undefined);
      await cleanup?.();
    },
  };
  return s;
}

export const KEY = { enter: '', escape: '', tab: '', backspace: '', ctrl: '', shift: '', alt: '', meta: '', down: '', up: '', left: '', right: '' };

/**
 * Launch the real desktop binary with a fresh (or given) data directory.
 * Requires DISPLAY (Xvfb + a window manager), tauri-driver and WebKitWebDriver on PATH.
 */
// Data directories this process created. Each is ~40 MB, and specs that restart the app reuse them across sessions,
// so they are removed when the process ends rather than when a session ends: on a normal exit and on Ctrl+C or `kill`
// alike (lib/cleanup.mjs). Set E2E_KEEP=1 to keep them. Before that, whatever is still running for any session's data
// folder (tauri-driver, WebKitWebDriver, the app) is stopped, so an interrupted run leaves no driver holding its ports
// and no app holding the single-instance lock.
const createdHomes = new Set();
const sessionHomes = new Set();
atExit(() => {
  if (process.env.E2E_KEEP === '1') return;
  for (const dir of createdHomes) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best effort: a driver that is still shutting down may hold files open.
    }
  }
});
atExit(() => {
  for (const dir of sessionHomes) killDataHome(dir);
});

export async function desktopSession({ app = process.env.ULTRANOTE_BIN || '/usr/bin/ultranote', dataHome, port = 4444, nativePort = 4445, compositing = process.env.E2E_COMPOSITING === '1' } = {}) {
  checkPort(port);
  checkPort(nativePort, 'WebDriver native port');
  await claimPorts([
    [port, 'WebDriver port'],
    [nativePort, 'WebDriver native port'],
  ]);
  let home = dataHome;
  if (!home) {
    home = mkdtempSync(join(tmpdir(), 'ultranote-e2e-'));
    createdHomes.add(home);
  }
  sessionHomes.add(home);
  const driver = spawn('tauri-driver', ['--port', String(port), '--native-port', String(nativePort)], {
    // Compositing off is the robust default under Xvfb; pass compositing: true (or E2E_COMPOSITING=1) to run the way
    // most users do and catch launch-time races that only show with it on.
    env: (() => {
      const env = { ...process.env, XDG_DATA_HOME: home, XDG_CONFIG_HOME: join(home, 'config') };
      if (compositing) delete env.WEBKIT_DISABLE_COMPOSITING_MODE;
      else env.WEBKIT_DISABLE_COMPOSITING_MODE = '1';
      return env;
    })(),
    stdio: 'ignore',
  });
  let exited = false;
  driver.once('exit', () => {
    exited = true;
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitForPort(base);
    // Our driver gone while /status answered: whatever answered is not ours.
    if (exited) throw new Error(`tauri-driver on port ${port} exited at start, and something else answers there (another lane's driver?)`);
  } catch (e) {
    // Don't leave a driver behind holding the port (the next session would meet it).
    driver.kill('SIGTERM');
    throw e;
  }
  let v;
  try {
    v = await request(base, 'POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: app } } } });
  } catch (e) {
    driver.kill('SIGTERM');
    throw e;
  }
  const s = wrap(base, v.sessionId, async () => {
    driver.kill('SIGTERM');
    await sleep(300);
  });
  s.dataHome = home;
  return s;
}

/** Open the browser build (mock backend) in WebKitGTK MiniBrowser. Start `WebKitWebDriver --port=4446` first, or let this spawn it. */
export async function webkitSession({ port = 4446, url } = {}) {
  checkPort(port);
  const base = `http://127.0.0.1:${port}`;
  let driver = null;
  try {
    await fetch(base + '/status');
  } catch {
    driver = spawn('WebKitWebDriver', [`--port=${port}`], { stdio: 'ignore' });
    try {
      await waitForPort(base);
    } catch (e) {
      driver.kill('SIGTERM');
      throw e;
    }
  }
  // A driver this call started goes when the process ends, also on Ctrl+C or `kill` (lib/cleanup.mjs), not only when
  // the session is ended.
  const own = driver;
  const forget = own ? atExit(() => own.kill('SIGKILL')) : () => undefined;
  const v = await request(base, 'POST', '/session', {
    capabilities: {
      alwaysMatch: {
        browserName: 'MiniBrowser',
        'webkitgtk:browserOptions': { binary: process.env.MINIBROWSER || '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation', '--geometry=1440x900'] },
      },
    },
  });
  const s = wrap(base, v.sessionId, async () => {
    forget();
    driver?.kill('SIGTERM');
  });
  if (url) await s.go(url);
  return s;
}
