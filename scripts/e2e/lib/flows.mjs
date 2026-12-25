// Reusable flows for desktop specs.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { sleep } from './wd.mjs';
import { call } from './ipc.mjs';

/**
 * End a desktop session and make sure the app process is gone. WebKitWebDriver closes the window, but the app can
 * outlive it; a leftover instance holds the single-instance lock, so the next launch would hand over to it and exit.
 */
export async function endSession(s) {
  await s.end();
  if (!s.dataHome) return;
  const mine = (pid) => {
    try {
      return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`XDG_DATA_HOME=${s.dataHome}`);
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 20; i++) {
    const pids = readdirSync('/proc').filter((p) => /^\d+$/.test(p) && mine(p));
    if (!pids.length) return;
    for (const p of pids) {
      try {
        process.kill(Number(p), i < 10 ? 'SIGTERM' : 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
    await sleep(250);
  }
}

/** Wait for the first screen after launch (the window is revealed once the frontend reports ready). */
export async function waitBoot(s, u, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ready = await s.exec(`return document.readyState==='complete' && document.body && document.body.innerText.trim().length>0`).catch(() => false);
    if (ready) break;
    await sleep(250);
  }
  await u.hookErrors();
  await holdDevReloads(s);
}

/**
 * Runs against the dev-server binary (`target/devurl`) share one Vite server with people editing the code: every save
 * makes Vite hot-update or reload every open page, which would restart a spec halfway. This keeps the page on the code
 * it booted with by turning Vite's update/reload messages into no-ops. It does nothing in a production build (there is
 * no Vite client). Call again after the app reloads itself (lock).
 */
export async function holdDevReloads(s) {
  const origin = await s
    .exec(
      `if(!window.__e2eHoldHmr&&document.querySelector('script[src*="/@vite/client"]')){window.__e2eHoldHmr=1;const p=JSON.parse;` +
        `JSON.parse=function(t,r){const v=p.call(this,t,r);if(v&&typeof v==='object'&&!Array.isArray(v)&&(v.type==='full-reload'||v.type==='update'||v.type==='prune')&&Object.keys(v).length<=4)return{type:'custom',event:'e2e:held',data:null};return v}}` +
        WATCH_RELOADS +
        `return performance.timeOrigin`,
    )
    .catch(() => null);
  // The page this session booted (or re-booted after a lock): endSession compares it with the page at the end.
  if (typeof origin === 'number') s.bootOrigin = origin;
}

/**
 * Evidence that the shared dev server, not the app, reloaded the page (r5-harness-reload). The hold above stops
 * Vite's reload messages, but a dev server that restarts (another lane restarting `npm run dev:mock`, a config
 * change) drops the socket and Vite reloads the page once the server answers again; a spec then fails halfway with
 * symptoms that look like an app bug. Each piece of evidence goes to sessionStorage (it survives the reload) as
 * `__e2eDevReload`: Vite's own `vite:ws:disconnect` / `vite:beforeFullReload` events (through its HMR client), and
 * Tauri's "Couldn't find callback id" warning (an IPC answer arriving after the page that asked was replaced; seen
 * only on a page hooked again after a reload). `wd.mjs` reads it when the session ends and `run.mjs` reports it as an
 * environment problem and runs the spec once more. A release build has no Vite client: nothing is installed there.
 */
const WATCH_RELOADS =
  `if(!window.__e2eReloadWatch&&document.querySelector('script[src*="/@vite/client"]')){window.__e2eReloadWatch=1;` +
  `const note=(why)=>{try{const k='__e2eDevReload';const a=JSON.parse(sessionStorage.getItem(k)||'[]');a.push({why:String(why).slice(0,200),at:Date.now()});sessionStorage.setItem(k,JSON.stringify(a.slice(-10)))}catch(e){}};` +
  `import('/@vite/client').then((m)=>{const h=m.createHotContext('/@e2e/reload-watch');` +
  `h.on('vite:ws:disconnect',()=>note('the dev server connection dropped (Vite reloads the page when the server is back)'));` +
  `h.on('vite:beforeFullReload',(p)=>note('the dev server asked for a full page reload'+(p&&p.path?' ('+p.path+')':'')))}).catch(()=>{});` +
  `const w=console.warn;console.warn=function(...a){try{const m=String(a[0]);if(m.includes("Couldn't find callback id"))note('Tauri: '+m.slice(0,140))}catch(e){}return w.apply(this,a)}}`;

/** First-run card labels (1.0 brief §2.5). 0.3.x onboarding labels still work: they map to the new cards. */
const CARD = {
  'Tasks and projects': 'Tasks',
  'Habits and routines': 'Habits',
  'Spending and budget': 'Money',
  Investments: 'Investments',
  Taxes: 'Taxes',
  Spreadsheets: 'Spreadsheets',
  'life-os': 'Tasks',
  habits: 'Habits',
  'money-hq': 'Money',
  portfolio: 'Investments',
  'tax-organizer': 'Taxes',
  'spreadsheet-studio': 'Spreadsheets',
};

/** Screen 1: name and the "What would you like to use it for?" cards. Tasks is picked unless `tasks: false`. */
async function welcome(s, u, { name, apps, tasks }) {
  await u.waitText('Welcome to Ultranote', 30000);
  if (name) await u.fill('Your first name', name);
  const want = new Set(apps.map((a) => CARD[a] ?? a));
  if (tasks) want.add('Tasks');
  for (const label of want) {
    const on = await s.exec(
      `const c=[...document.querySelectorAll('.onb-cards [role=checkbox]')].find(e=>e.querySelector('.emp-choice-title')?.textContent.trim()===arguments[0]);return c?c.getAttribute('aria-checked'):null`,
      [label],
    );
    if (on === null) throw new Error(`no first-run card "${label}"`);
    if (on !== 'true') {
      await s.exec(
        `[...document.querySelectorAll('.onb-cards [role=checkbox]')].find(e=>e.querySelector('.emp-choice-title')?.textContent.trim()===arguments[0]).click()`,
        [label],
      );
    }
  }
  await u.click('Continue');
  await u.waitText('Keep it private?');
}

/** Wait until the apps picked in first run have finished building on Home ("Your apps are ready"). */
export async function waitForApps(s, u, ms = 180000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await s.exec(
      `const t=document.body.innerText;return t.includes('Setting up your apps')?'building':t.includes('Your apps are ready')?'ready':'none'`,
    );
    if (st !== 'building') return st;
    await sleep(300);
  }
  throw new Error('the apps picked in first run did not finish building');
}

/**
 * Wait until Home is on screen with its content shown (`.hm-page`, its body faded in). Works at any window width:
 * below 900 px the sidebar is an overlay, so sidebar text such as "Search" is not a sign of Home.
 */
export async function waitHome(s, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await s
      .exec(`const b=document.querySelector('.hm-page .hm-body');return !!b && b.hasAttribute('data-settled')`)
      .catch(() => false);
    if (ok) return;
    await sleep(150);
  }
  throw new Error('Home did not open');
}

/** How long the backend waits after an unlock before its follow-up work (src-tauri/src/background.rs `AFTER_UNLOCK_DELAY`). */
const AFTER_UNLOCK_MS = 3000;

/**
 * Wait until the backend's one-off work after an unlock is over. 3 s after an unlock it writes the month's net-worth
 * snapshot (when Money is installed) and nudges the calendar sync (background.rs `on_unlock`); a screen showing that
 * data reloads it once, and an idle check overlapping that reload counts its debounce timers (motion-idle's Home step
 * on a fast release run). Waits until `AFTER_UNLOCK_MS` after `s.unlockedBy` (set by `onboardPlain` /
 * `onboardEncrypted` once Home showed, so the unlock was before it), then until no `db:changed` or `page:changed`
 * arrived for `quietMs`. Returns how long it waited and when the last such event came (ms from the start, or null).
 */
export async function waitUnlockFollowUp(s, { quietMs = 1000, maxMs = 20000 } = {}) {
  const t0 = Date.now();
  const until = (s.unlockedBy ?? t0) + AFTER_UNLOCK_MS;
  const ids = await s
    .execAsync(
      `const done=arguments[arguments.length-1];const T=window.__TAURI_INTERNALS__;window.__e2eDataEventAt=null;` +
        `const cb=T.transformCallback(()=>{window.__e2eDataEventAt=Date.now()});` +
        `Promise.all(['db:changed','page:changed'].map(ev=>T.invoke('plugin:event|listen',{event:ev,target:{kind:'Any'},handler:cb}).then(id=>[ev,id],()=>null)))` +
        `.then(ids=>done(ids.filter(Boolean)))`,
    )
    .catch(() => []);
  let last = null;
  while (Date.now() - t0 < maxMs) {
    last = await s.exec('return window.__e2eDataEventAt').catch(() => last);
    const now = Date.now();
    if (now >= until && now - Math.max(t0, last ?? 0) >= quietMs) break;
    await sleep(100);
  }
  await s
    .exec(
      `const T=window.__TAURI_INTERNALS__;for(const [ev,id] of arguments[0])T.invoke('plugin:event|unlisten',{event:ev,eventId:id}).catch(()=>{});return true`,
      [ids],
    )
    .catch(() => undefined);
  return { waited: Date.now() - t0, lastEvent: last === null ? null : last - t0 };
}

/**
 * Finish first run without a password (screen 1, then "Not now"). `apps` are card labels or app ids (0.3.x labels are
 * mapped); Tasks is picked too unless `tasks: false`, as 0.3.x pre-ticked it. Returns on Home once the apps are built.
 */
export async function onboardPlain(s, u, { name = 'Alex', apps = [], tasks = true, waitApps = true } = {}) {
  await welcome(s, u, { name, apps, tasks });
  await u.click('Not now');
  await u.click('Start using Ultranote');
  await waitHome(s);
  // Home shows only for an open workspace: the unlock was before this (see waitUnlockFollowUp).
  s.unlockedBy = Date.now();
  await u.waitText('Start here', 30000).catch(() => undefined);
  if (waitApps) await waitForApps(s, u);
  await sleep(500);
}

/**
 * Finish first run with a password. Returns `{ words }` (the 24 recovery words as shown). With `saveTo`, the key is
 * saved through the native save dialog to that absolute path first (needs xdotool and DISPLAY).
 */
export async function onboardEncrypted(s, u, { name = 'Alex', apps = [], tasks = true, password = 'plinth-ocelot-marzipan-quaver-87', saveTo = null, waitApps = true } = {}) {
  await welcome(s, u, { name, apps, tasks });
  await u.click('Lock with a password');
  await u.fill('Password', password);
  await u.fill('Confirm password', password);
  // Continue enables once the strength check (debounced, answered by the backend) says the password is strong enough
  // and both fields match. On a loaded machine that answer can take seconds: wait for it, and if it never comes say what
  // the step shows, rather than clicking a disabled button and timing out on the next screen.
  const step = () => s.exec(`return (document.querySelector('.onb-panel')?.innerText ?? document.body.innerText).replace(/\\s+/g,' ').trim().slice(0,400)`).catch(() => '?');
  const t0 = Date.now();
  let enabled = false;
  while (!enabled && Date.now() - t0 < 30000) {
    enabled = await s.exec(`const b=[...document.querySelectorAll('.onb-foot button')].find(e=>e.textContent.trim()==='Continue');return !!b&&!b.disabled`);
    if (!enabled) await sleep(200);
  }
  if (!enabled) throw new Error(`first run: Continue stayed disabled after the password was typed: ${await step()}`);
  await u.click('Continue', { within: '.onb-foot' });
  // Creating the encrypted workspace derives its key (Argon2id), which takes seconds on a loaded machine.
  await u.waitText('Save your recovery key', 60000).catch(async () => {
    throw new Error(`first run: the recovery key did not show after Continue: ${await step()}`);
  });
  const words = await s.exec(`return [...document.querySelectorAll('.emp-words .emp-word-t')].map(e=>e.textContent.trim())`);
  if (saveTo) await saveRecoveryKeyFile(s, u, saveTo);
  await u.click("I've saved my recovery key");
  await u.click('Start using Ultranote');
  await waitHome(s);
  s.unlockedBy = Date.now();
  if (waitApps) await waitForApps(s, u);
  await sleep(500);
  return { words };
}

/** The X window id of a visible window whose title is `title` (xdotool). */
function findWindow(title) {
  try {
    const out = execFileSync('xdotool', ['search', '--onlyvisible', '--name', `^${title}$`], { encoding: 'utf8' }).trim();
    return out.split('\n').filter(Boolean).pop() ?? null;
  } catch {
    return null;
  }
}

/**
 * Click "Save to a file…" and answer the native save dialog with `path` (an absolute path to a new file in a folder
 * that exists).
 * GTK ignores synthetic per-window typing, so the dialog is activated and driven with plain XTEST key events. Other
 * people's xdotool runs on a shared display can steal focus, so each step is retried a few times.
 */
export async function saveRecoveryKeyFile(s, u, path, { title = 'Save your recovery key' } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let win = findWindow(title);
    if (!win) {
      await u.click('Save to a file');
      const t0 = Date.now();
      while (!win && Date.now() - t0 < 15000) {
        win = findWindow(title);
        if (!win) await sleep(250);
      }
      if (!win) throw new Error('the native save dialog did not open');
      // The GTK file chooser maps before its name field is ready for keys.
      await sleep(1500);
    }
    execFileSync('xdotool', ['windowactivate', '--sync', win]);
    await sleep(500);
    execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+a']);
    execFileSync('xdotool', ['type', '--delay', '15', path]);
    await sleep(300);
    execFileSync('xdotool', ['key', 'Return']);
    // (Use a path that does not exist yet: GTK would ask before replacing a file.)
    const ok = await u.waitText('Saved to a file', 5000).then(() => true, () => false);
    if (ok) return;
  }
  throw new Error('the recovery key was not saved through the native dialog');
}

/** What the editor's conflict sheet says (src/features/editor/page/ConflictSheet.tsx). */
const CONFLICT_TITLE = 'This page changed somewhere else';

/**
 * r4-sh-gsconflict: a newcomer does what Getting Started says, on the page itself: types `/` on an empty line, picks
 * Heading 1 and keeps typing for about 3 s. The slash pick ticks "Add a heading, list or table" in the saved page while
 * the editor still holds unsaved typing; that must never show the conflict sheet. Checks the to-do is ticked on screen
 * within a second and in the store, the typed heading is saved, and both are still there after leaving the page and
 * coming back. Starts anywhere, ends on Home. Returns a list of problems (empty: pass).
 */
export async function gettingStartedSlashWalk(s, u, { label = 'Getting Started', shot = null } = {}) {
  const problems = [];
  const tour = await call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'tour' });
  const block = tour?.items?.try_slash;
  if (!tour?.pageId || !block) return [`${label}: no Getting Started tour (${JSON.stringify(tour)})`];
  if (await call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'try_slash' })) return [`${label}: "Add a heading, list or table" was ticked before the walk (it proves nothing)`];
  const domTicked = () =>
    s.exec(`const b=document.querySelector('main .ProseMirror [data-id="'+arguments[0]+'"] .emp-todo');return b?b.getAttribute('data-checked')==='true':null`, [block]);
  const conflict = () => s.exec(`return (document.body.innerText||'').includes(arguments[0])`, [CONFLICT_TITLE]);
  const typed = 'Plan for the week ahead, written while the checklist ticks';
  const opened = async () => {
    await u.route(`#/page/${tour.pageId}`);
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      if ((await domTicked()) !== null) return true;
      await sleep(150);
    }
    return false;
  };
  if (!(await opened())) return [`${label}: Getting Started did not open with its checklist`];
  await sleep(600);
  if ((await domTicked()) !== false) problems.push(`${label}: the "Add a heading, list or table" to-do is not unticked before the walk`);
  // An empty line at the end of the page, as the to-do says.
  await s.exec(`const pm=document.querySelector('main .ProseMirror');pm.focus();const sel=getSelection();sel.selectAllChildren(pm);sel.collapseToEnd();`);
  await sleep(200);
  await s.keys('\uE007');
  await sleep(250);
  await s.keys('/');
  const menu = async () => s.exec(`return !!document.querySelector('.emp-slash:not(.emp-mention-menu)')`);
  let t0 = Date.now();
  while (!(await menu()) && Date.now() - t0 < 4000) await sleep(100);
  if (!(await menu())) problems.push(`${label}: "/" on an empty line opened no menu`);
  await s.keys('heading 1');
  await sleep(400);
  await s.keys('\uE007');
  // Keep typing, a key at a time, for at least 3 s; watch for the conflict sheet and the tick throughout.
  t0 = Date.now();
  let conflictAt = null;
  let tickedAt = null;
  for (let i = 0; Date.now() - t0 < 3000 || i < typed.length; i++) {
    if (i < typed.length) await s.keys(typed[i]);
    await sleep(70);
    if (tickedAt === null && (await domTicked()) === true) tickedAt = Date.now() - t0;
    if (conflictAt === null && (await conflict())) conflictAt = Date.now() - t0;
    if (Date.now() - t0 > 12000) break;
  }
  // The save after the last key (400 ms idle) and anything it could still bring up.
  for (let k = 0; k < 20; k++) {
    await sleep(100);
    if (conflictAt === null && (await conflict())) conflictAt = Date.now() - t0;
  }
  if (shot) await u.shot(`${shot}-typed`);
  if (conflictAt !== null) problems.push(`${label}: "${CONFLICT_TITLE}" showed ${conflictAt} ms after the slash pick`);
  if (tickedAt === null) problems.push(`${label}: the to-do was not ticked on screen while typing`);
  else if (tickedAt > 1500) problems.push(`${label}: the to-do ticked on screen only after ${tickedAt} ms`);
  const heading = await s.exec(
    `return [...document.querySelectorAll('main .ProseMirror h1, main .ProseMirror [data-content-type="heading"]')].map(e=>e.textContent.trim()).filter(Boolean)`,
  );
  if (!heading.includes(typed)) problems.push(`${label}: the typed text is not a Heading 1 on screen: ${JSON.stringify(heading)}`);
  // Saved: the store has the heading and the ticked to-do.
  const stored = async () => {
    const page = await call(s, 'page_get', { id: tour.pageId });
    let todo = null;
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (n.type === 'blockContainer' && n.attrs?.id === block) todo = n.content?.[0]?.attrs?.checked === true;
      for (const c of n.content ?? []) walk(c);
    };
    walk(page?.doc);
    const json = JSON.stringify(page?.doc ?? {});
    return { todo, heading: json.includes(typed) && json.includes('"heading"') };
  };
  let st = await stored();
  for (let k = 0; k < 30 && !(st.todo && st.heading); k++) {
    await sleep(200);
    st = await stored();
  }
  if (!st.heading) problems.push(`${label}: the typed heading was not saved`);
  if (st.todo !== true) problems.push(`${label}: the to-do is not ticked in the saved page (${st.todo})`);
  // Leave the page and come back: both are still there.
  await u.route('#/home');
  await sleep(1200);
  if (!(await opened())) problems.push(`${label}: Getting Started did not open again`);
  else {
    await sleep(500);
    if ((await domTicked()) !== true) problems.push(`${label}: after coming back the to-do is not ticked`);
    if (!(await u.has(typed))) problems.push(`${label}: after coming back the typed heading is gone`);
    if (await conflict()) problems.push(`${label}: "${CONFLICT_TITLE}" showed after coming back`);
    if (shot) await u.shot(`${shot}-back`);
  }
  await u.route('#/home');
  await waitHome(s).catch(() => problems.push(`${label}: Home did not open after the walk`));
  return problems;
}
