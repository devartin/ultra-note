/**
 * Shared helpers for the local phase-exit gates (smoke.js, census.js, settle.js). Not run in CI.
 *
 * Playwright is not a project dependency: it is found on NODE_PATH or in a global npm root. EMP_CHROMIUM names a
 * Chromium to run instead of Playwright's own.
 *   node scripts/gates/census.js --port 1702
 *
 * Routes are written the way a person would name them and turned into real ones by the running app (resolveRoutes),
 * because ids change whenever the demo seed does:
 *   /calendar, /settings/about     a path, as it is
 *   @money-hq, @money-hq/budget    a life app by its app id, and one of its tabs
 *   @page:Client CRM               a page, database or sheet by its title
 *   home, money, portfolio, …      ALIASES
 */
'use strict';
const { execSync } = require('child_process');
const path = require('path');

const DEFAULT_ROUTES = ['home', 'money'];
const ALIASES = {
  home: '/home',
  money: '@money-hq',
  'money-hq': '@money-hq',
  debt: '@money-hq/debt',
  portfolio: '@portfolio',
  taxes: '@tax-organizer',
  tasks: '@life-os',
  habits: '@habits',
  markets: '/markets',
  calendar: '/calendar',
  lifeapps: '/lifeapps',
};

function parseArgs(argv) {
  const out = { port: 1420, routes: DEFAULT_ROUTES, themes: ['light', 'dark'], motion: 'no-preference', out: null, runs: 1, window: 3000, width: 1440, height: 900, seed: 'demo', freeze: '2026-11-26T15:30:00Z', json: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === '--port') out.port = Number(v());
    else if (a === '--routes') out.routes = v().split(',').filter(Boolean);
    else if (a === '--routes-file') out.routes = JSON.parse(require('fs').readFileSync(v(), 'utf8'));
    else if (a === '--themes') out.themes = v().split(',').filter(Boolean);
    else if (a === '--reduced-motion') out.motion = 'reduce';
    else if (a === '--out') out.out = v();
    else if (a === '--runs') out.runs = Math.max(1, Number(v()));
    else if (a === '--window') out.window = Number(v());
    else if (a === '--seed') out.seed = v();
    else if (a === '--width') out.width = Number(v());
    else if (a === '--height') out.height = Number(v());
    else if (a === '--json') out.json = true;
    else if (a === '--help' || a === '-h') {
      console.log('options: --port N --routes home,money,/calendar,@money-hq/budget,@page:Title --routes-file routes.json --themes light,dark --reduced-motion --runs N --window ms --out file.json --json');
      process.exit(0);
    }
  }
  return out;
}

function loadPlaywright() {
  const candidates = ['playwright'];
  try {
    candidates.push(path.join(execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(), 'playwright'));
  } catch {
    /* npm not on PATH */
  }
  // A machine with several Node installs: the npm on PATH need not be the one Playwright was installed with.
  for (const root of ['/opt/homebrew/lib', '/usr/local/lib', '/usr/lib', '/opt/node-tools']) candidates.push(`${root}/node_modules/playwright`);
  for (const c of candidates) {
    try {
      return require(c);
    } catch {
      /* next */
    }
  }
  console.error('Playwright not found. Install it globally (npm i -g playwright), or run with NODE_PATH pointing at the directory that holds it.');
  process.exit(2);
}

/** Playwright's Chromium, or the one EMP_CHROMIUM names. */
function launch() {
  return loadPlaywright().chromium.launch({ executablePath: process.env.EMP_CHROMIUM || undefined });
}

function appUrl(opts, route) {
  return `http://localhost:${opts.port}/?seed=${encodeURIComponent(opts.seed)}&freeze=${encodeURIComponent(opts.freeze)}#${route}`;
}

/**
 * Turn route names (`@money-hq/budget`, `@page:Client CRM`, `/home`) into `[{ name, route }]` by asking the running
 * app for its pages and life apps. A name the app does not have is an error that lists what it does have.
 */
async function resolveRoutes(browser, opts, names = opts.routes) {
  const specs = names.map((r) => ALIASES[r] || (/^[/@]/.test(r) ? r : `/${r}`));
  if (!specs.some((r) => r.startsWith('@'))) return specs.map((r) => ({ name: r, route: r }));
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(appUrl(opts, '/home'), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__EMP_MOCK__, null, { timeout: 60000 }).catch(() => {
    throw new Error(errors.length ? `the app on :${opts.port} did not start: ${errors[0]}` : `the app on :${opts.port} has no mock backend (window.__EMP_MOCK__). Start it with npm run dev:mock.`);
  });
  const { apps, pages } = await page.evaluate(async () => {
    const m = window.__EMP_MOCK__;
    const [ws] = await m.call('workspace_list');
    const open = await m.call('workspace_open', { id: ws.id });
    const inst = await m.call('lifeapp_instances', { workspaceId: ws.id });
    return { apps: inst.map((i) => ({ id: i.id, name: i.appId })), pages: open.pages.map((p) => ({ id: p.id, name: p.title })) };
  });
  await page.close();
  const find = (kind, list, name) => {
    const hit = list.find((x) => x.name === name);
    if (!hit) throw new Error(`the ${opts.seed} seed has no ${kind} "${name}". It has: ${list.map((x) => x.name).filter(Boolean).join(', ')}`);
    return hit.id;
  };
  return specs.map((name) => {
    if (!name.startsWith('@')) return { name, route: name };
    if (name.startsWith('@page:')) return { name, route: `/page/${find('page', pages, name.slice(6))}` };
    const [app, ...tab] = name.slice(1).split('/');
    return { name, route: ['/app', find('app', apps, app), ...tab].join('/') };
  });
}

/** What the app shows instead of a screen that is broken, gone or not set up (start of a visible text). */
const DEAD_TEXT = [
  'This app isn.t set up',
  'This app isn.t in your workspace',
  'Unknown app',
  'This (page|row) doesn.t exist',
  'This page is in Trash',
  'This page couldn.t be opened',
  'This view ran into a problem',
  'Ultranote needs to restart',
  'Ultranote couldn.t open',
  'Your (task list|habits) (is|are) missing',
  'Couldn.t (load|open|read|show|reach) ',
  'Something went wrong',
  'Unexpected error',
].join('|');

/** The name of the dialog over the middle of the window, if any (runs in the page). */
const DIALOG = `(() => {
  const at = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  const d = at && at.closest('[role="dialog"], [role="alertdialog"]');
  if (!d) return null;
  const by = d.getAttribute('aria-labelledby');
  return d.getAttribute('aria-label') || (by && document.getElementById(by)?.textContent) || 'unnamed';
})()`;

/** Close whatever dialogs are open, so the next route is not measured behind one. */
async function closeDialogs(page) {
  for (let i = 0; i < 4 && (await page.evaluate(DIALOG)); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
}

/**
 * Why the screen on `page` is not the one `route` names, or null when it is: an error or not-set-up state is on
 * screen, a dialog covers it, the route never became ready, or the app went somewhere else. Numbers measured on such a screen say nothing
 * about the real one, so every gate fails on it.
 */
async function deadReason(page, route, { ready = true, errors = [] } = {}) {
  if (errors.length) return `page error: ${errors[0].slice(0, 160)}`;
  if (!ready) return 'no emp:route-ready';
  if (ready.detail && ready.detail.timedOut) return 'still loading after 8 s';
  const dialog = await page.evaluate(DIALOG);
  if (route.startsWith('/settings/')) {
    if (!dialog) return 'the Settings dialog is not open';
  } else if (dialog && !/^\/lifeapps\/./.test(route)) return `covered by the "${dialog.trim()}" dialog`;
  return page.evaluate(
    ([dead, kind, installed]) => {
      const re = new RegExp(`^(${dead})`, 'i');
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.nodeValue.trim();
        if (re.test(text) && n.parentElement && n.parentElement.getClientRects().length) return `shows "${text.slice(0, 80)}"`;
      }
      if (kind === 'settings') return null;
      const shown = document.querySelector('.emp-route')?.getAttribute('data-route');
      // #/lifeapps/<app> opens the app itself when it is installed.
      return shown === kind || (installed && shown === 'app') ? null : `shows the "${shown}" route, not "${kind}"`;
    },
    // #/today is a link to Home.
    [DEAD_TEXT, route.split('/')[1].replace(/^today$/, 'home'), /^\/lifeapps\/./.test(route)],
  );
}

/** Print the screens that could not be measured and fail the gate (exit code 1). */
function reportDead(dead) {
  if (!dead.length) return;
  console.error(`\n${dead.length} screen(s) are broken or not set up, so they were not measured:`);
  for (const d of dead) console.error(`  ${d.name} (${d.theme}): ${d.dead}`);
  process.exitCode = 1;
}

/** Collect `emp:route-ready` events from the very first script on the page. */
const READY_INIT = () => {
  window.__empReady = [];
  window.addEventListener('emp:route-ready', (e) => window.__empReady.push({ t: performance.now(), detail: e.detail }));
};

async function openRoute(browser, opts, route, theme) {
  const ctx = await browser.newContext({ viewport: { width: opts.width, height: opts.height }, colorScheme: theme === 'light' ? 'light' : 'dark', reducedMotion: opts.motion, deviceScaleFactor: 1 });
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem('emp.boot', JSON.stringify({ theme: t, accent: 'graphite', motion: 'system', density: 'comfortable', textSize: 'm' }));
    } catch {
      /* storage blocked */
    }
  }, theme);
  await ctx.addInitScript(READY_INIT);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(appUrl(opts, route), { waitUntil: 'domcontentloaded' });
  let ready = null;
  try {
    await page.waitForFunction(() => window.__empReady && window.__empReady.length > 0, null, { timeout: 30000, polling: 16 });
    ready = await page.evaluate(() => window.__empReady[0]);
  } catch {
    ready = null;
  }
  return { ctx, page, ready, errors };
}

function median(xs) {
  const s = [...xs].filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function table(rows, cols) {
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  const line = (vals) => '| ' + vals.map((v, i) => String(v ?? '').padEnd(w[i])).join(' | ') + ' |';
  return [line(cols), '|' + w.map((n) => '-'.repeat(n + 2)).join('|') + '|', ...rows.map((r) => line(cols.map((c) => r[c])))].join('\n');
}

module.exports = { parseArgs, loadPlaywright, launch, appUrl, resolveRoutes, openRoute, deadReason, closeDialogs, reportDead, median, table };
