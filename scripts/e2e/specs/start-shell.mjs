// Start and shell on the real desktop app (1.0 brief §1, §2.1–§2.6): what a newcomer meets from first run to Home,
// the sidebar, Settings, locking and backups. Each check names the audit finding it guards.
//
//   Plain workspace
//   - first paint: no glass attribute, effects set, the page background is the theme canvas (native window colour);
//     the window and document are titled "Ultranote" (FV-27) and the first-run screens use no jargon (FV-23, FV-N05);
//   - after first run: the sidebar names the apps in plain words and lists "Getting Started" once (EE-N13); the
//     capture hint is plain words (FV-23, FV-N15);
//   - Home's money line says "last import today" for a transaction imported now, whatever its date (FV-14);
//   - "today" and the spelled-out date on Home follow Settings › Time zone and Region (EE-13);
//   - Settings: breadcrumbs use the section titles (old ids too, and anchored links such as the integrity toast's
//     "security:integrity" from the first frame); Copy diagnostics copies (EE-16); Settings is never remembered as
//     the place to come back to; the Habits check-in tab's crumb reads "Check-in";
//   - "Back up now" on an unencrypted workspace asks for a backup password and asks (a box) before turning automatic
//     backups on: unticked, it backs up once and automatic backups stay off;
//   - a favourite that goes to Trash leaves the sidebar at once, and an old list written back keeps it out (stale
//     favourites);
//   - a long workspace name ends in an ellipsis inside the 248 px sidebar and shows in full on hover;
//   - an Obsidian / Markdown folder is chosen in the native folder dialog (xdotool) and imported as pages (the
//     backend half of FV-10; the Import dialog has no folder button yet, so Settings no longer promises Obsidian);
//   - a one-page Notion export through the Import dialog says "Imported 1 page." (FV-26, EE-19);
//   - an app set up from a project's "Add an app…" lands in the project and its toast says so;
//   Encrypted workspace, no Tasks and no Money
//   - the capture hint says Enter adds a to-do to today's note and "n " a plain note (FV-23, FV-N15 without Tasks);
//     an amount offers to set Money up instead of an Enter that could only fail, and Enter adds nothing;
//   - Change password asks for the password once (FV-21, FV-N11); Turn off encryption is one password and one box;
//   - a manual lock reloads the page once (not twice), says "You locked Ultranote", and the new password unlocks.
//
// Port: E2E_PORT (default 4900; the native port is E2E_PORT + 1, the encrypted part uses +2/+3). Use a private D-Bus
// when other specs run at the same time (see the README).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appPidsForDataHome } from '../lib/cleanup.mjs';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { removeOnExit, withExactFill } from '../lib/shell.mjs';
import { endSession, holdDevReloads, onboardEncrypted, onboardPlain, waitBoot, waitHome } from '../lib/flows.mjs';

export const name = 'start-shell';

const APP = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';
const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';
const NEW_PASSWORD = 'harbour-lantern-quill-velvet-31';
const JARGON = /XChaCha|Argon2|Diceware|\bKDF\b|life app|Life OS|Money HQ|Ultra Note|\bvault\b|\bTrack\b|\bProtect\b/i;

async function ipc(s, cmd, req) {
  return s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:v===undefined?null:v}),e=>done({err:e}))`,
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
  while (Date.now() - t0 < ms) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const toasts = (s) => s.exec(`return [...document.querySelectorAll('.emp-toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' || ')`);
const crumbs = (s) => s.exec(`return [...document.querySelectorAll('.emp-crumbs .emp-crumb')].map(e=>e.textContent.trim()).filter(Boolean)`);
/** A WebDriver (trusted) click on the first element `js` returns: clipboard writes and Radix menus need one. */
async function trustedClick(s, js) {
  const ok = await s.exec(`document.querySelectorAll('[data-e2e-click]').forEach(e=>e.removeAttribute('data-e2e-click'));const el=(()=>{${js}})();if(!el)return false;el.scrollIntoView({block:'center'});el.setAttribute('data-e2e-click','1');return true`);
  if (!ok) return false;
  await s.click(await s.find('[data-e2e-click="1"]'));
  return true;
}
function xWindow(title) {
  try {
    return execFileSync('xdotool', ['search', '--onlyvisible', '--name', `^${title}$`], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).pop() ?? null;
  } catch {
    return null;
  }
}
/** Answer the GTK folder chooser titled `title` with `path` (location bar, then Enter). */
async function answerFolderDialog(title, path) {
  const win = await waitFor(async () => xWindow(title), 15000, `the native "${title}" dialog`);
  await sleep(1500);
  execFileSync('xdotool', ['windowactivate', '--sync', win]);
  await sleep(400);
  execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+l']);
  await sleep(300);
  execFileSync('xdotool', ['type', '--delay', '15', path]);
  await sleep(400);
  // GTK completes a lone subfolder inline ("…/vault/sub/", selected): drop the completion before Enter.
  execFileSync('xdotool', ['key', 'Delete']);
  await sleep(200);
  execFileSync('xdotool', ['key', 'Return']);
  await sleep(900);
  if (xWindow(title)) execFileSync('xdotool', ['key', 'Return']);
}
/** Click the enabled, visible button whose own text (shortcut hints left out) is exactly `label`. */
function clickExact(s, label, within = 'body') {
  return s.exec(
    `const root=document.querySelector(arguments[1])||document.body;const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,.emp-kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.replace(/\\s+/g,' ').trim()};` +
      `const b=[...root.querySelectorAll('button')].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled&&own(e)===arguments[0]});if(!b)return false;b.click();return true`,
    [label, within],
  );
}
/** The pid of the app launched for `dataHome` (its XDG_DATA_HOME). */
function appPid(dataHome) {
  return String(appPidsForDataHome(dataHome)[0] ?? '');
}
/** Answer this app's GTK open dialog with `path` (other apps' dialogs may share the display). */
async function answerOpenDialog(s, path) {
  const pid = appPid(s.dataHome);
  const xdo = (...a) => {
    try {
      return execFileSync('xdotool', a, { encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  const win = await waitFor(
    async () => xdo('search', '--all', '--onlyvisible', '--pid', pid, '--name', '.').split('\n').find((id) => /^\d+$/.test(id) && /^(open|select|choose)/i.test(xdo('getwindowname', id))) ?? null,
    15000,
    'the native open dialog',
  );
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(attempt ? 1500 : 900);
    xdo('windowactivate', '--sync', win);
    await sleep(400);
    xdo('key', '--clearmodifiers', 'ctrl+l');
    await sleep(500);
    xdo('key', '--clearmodifiers', 'ctrl+a');
    xdo('type', '--delay', '15', path);
    await sleep(500);
    xdo('key', '--clearmodifiers', 'Return');
    await sleep(1500);
    if (!xdo('search', '--all', '--onlyvisible', '--pid', pid, '--name', '.').split('\n').includes(win)) return;
  }
  throw new Error('the open dialog did not take the path');
}
/** The spelled-out day ("Wednesday 2 December") of the instant `at` in `zone`, the way `locale` writes it. */
function longDay(at, zone, locale) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const g = (t) => parts.find((p) => p.type === t).value;
  const d = new Date(Number(g('year')), Number(g('month')) - 1, Number(g('day')));
  return d.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4900);
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  const scratch = removeOnExit(mkdtempSync(join(tmpdir(), 'ultranote-start-shell-')));

  // ═════════════════════════════════════════════════════════════════════ plain workspace
  let s = await desktopSession({ app: APP, port, nativePort: port + 1 });
  let u = withExactFill(s, ui(s, { shotsDir: shots, prefix: name }));
  try {
    await waitBoot(s, u);
    await u.waitText('Welcome to Ultranote', 20000);

    // ── First paint: no glass, the theme canvas behind everything, and the right name everywhere.
    const paint = await s.exec(`const d=document.documentElement;const cs=getComputedStyle(d);return {glass:d.hasAttribute('data-glass'),effects:d.getAttribute('data-effects'),bg:cs.backgroundColor,canvas:cs.getPropertyValue('--bg-canvas').trim(),title:document.title}`);
    check(!paint.glass, 'html carries data-glass (no glass in 1.0)');
    check(paint.effects === 'full' || paint.effects === 'reduced', `data-effects is ${paint.effects}`);
    const probe = await s.exec(`const p=document.createElement('div');p.style.background=arguments[0];document.body.appendChild(p);const c=getComputedStyle(p).backgroundColor;p.remove();return c`, [paint.canvas]);
    check(paint.bg === probe, `the page background ${paint.bg} is not the theme canvas ${paint.canvas} (${probe})`);
    check(paint.title === 'Ultranote', `document title is "${paint.title}"`);
    let xdotool = true;
    try {
      execFileSync('xdotool', ['version'], { stdio: 'ignore' });
    } catch {
      xdotool = false;
    }
    if (xdotool) check(!!xWindow('Ultranote'), 'no visible window titled "Ultranote" (FV-27)');
    const welcome = await u.text();
    check(!JARGON.test(welcome), `first-run screen 1 uses jargon: ${welcome.match(JARGON)?.[0]}`);
    check(/Your workspace is named after you/.test(welcome), 'the name field does not say what the name is for');

    await onboardPlain(s, u, { name: 'Kim', apps: ['Habits', 'Money'] });
    await u.shot('01-home');

    // ── Sidebar: plain app names, Getting Started once.
    const side = await u.text('aside.emp-sidebar');
    for (const app of ['Tasks', 'Habits', 'Money']) check(side.includes(app), `sidebar has no "${app}"`);
    check(!JARGON.test(side), `sidebar uses jargon: ${side.match(JARGON)?.[0]}`);
    check((side.match(/Getting Started/g) || []).length === 1, `"Getting Started" shows ${(side.match(/Getting Started/g) || []).length} times in the sidebar (EE-N13)`);

    // ── Capture hint in plain words.
    const hint = await s.exec(`return document.querySelector('.hm-capture-hint')?.innerText.replace(/\\s+/g,' ')||''`);
    check(/to add it to Tasks/.test(hint) && /for a note/.test(hint) && /for an expense/.test(hint), `capture hint: "${hint}"`);

    // ── FV-14: a January statement imported now reads "last import today" on Home.
    const ws = (await call(s, 'workspace_list', {}))[0];
    const apps = await call(s, 'lifeapp_instances', { workspaceId: ws.id });
    const money = apps.find((a) => a.appId === 'money-hq');
    const habits = apps.find((a) => a.appId === 'habits');
    check(!!money && !!habits, `apps built: ${apps.map((a) => a.appId).join(', ')}`);
    if (money) {
      const pages = (await call(s, 'workspace_open', { id: ws.id })).pages;
      let txns = null;
      for (const p of pages.filter((m) => m.kind === 'database' && m.appInstanceId === money.id)) {
        const sc = await call(s, 'db_get_schema', { id: p.id });
        if (sc.database.roles?.['txn.amount']) txns = sc;
      }
      check(!!txns, 'Money has no transactions database');
      if (txns) {
        const R = txns.database.roles;
        const prop = (role) => txns.properties.find((p) => p.id === R[role]);
        const amount = prop('txn.amount');
        const source = prop('txn.source');
        const date = prop('txn.date');
        const imported = (source?.config.options ?? []).find((o) => o.name.toLowerCase() === 'import');
        check(!!imported, `txn.source has no Import option: ${JSON.stringify(source?.config.options)}`);
        const values = {};
        if (amount) values[amount.id] = amount.type === 'money' ? { t: 'money', v: '-12.50', cur: 'USD' } : { t: 'number', v: -12.5 };
        if (date) values[date.id] = { t: 'date', v: { start: '2026-01-15', time: false } };
        if (source && imported) values[source.id] = { t: 'select', v: imported.id };
        await call(s, 'db_row_create', { databaseId: txns.database.id, values });
        await u.route('#/calendar');
        await sleep(800);
        await u.route('#/home');
        await waitHome(s);
        await u.waitText('last import today', 15000).catch(async () =>
          problems.push(`Home money line: ${(await s.exec(`return [...document.querySelectorAll('.hm-page *')].map(e=>e.childElementCount===0?e.textContent:'').join(' ').match(/[^.]{0,40}last import[^.]{0,30}/)?.[0]||'no "last import"'`))}`),
        );
      }
    }

    // ── EE-13: "today" and its spelling follow Settings › Time zone and Region.
    const zone = 'Pacific/Kiritimati';
    await call(s, 'settings_set_vault', { patch: { timezone: zone, locale: 'en-GB' } });
    await s.exec('location.reload()');
    await sleep(1500);
    await waitBoot(s, u);
    await waitHome(s);
    const shown = await s.exec(`return document.querySelector('.hm-date')?.textContent.trim()`);
    const want = longDay(new Date(), zone, 'en-GB');
    check(shown === want, `Home date in ${zone}, en-GB is "${shown}", want "${want}"`);
    await call(s, 'settings_set_vault', { patch: { timezone: 'UTC', locale: 'en-US' } });
    await s.exec('location.reload()');
    await sleep(1500);
    await waitBoot(s, u);
    await waitHome(s);

    // ── Settings: crumbs, diagnostics, never remembered as "where I left off".
    for (const [section, title] of [
      ['security', 'Privacy & security'],
      ['backups', 'Backups & data'],
      ['integrations', 'Connections'],
      ['about', 'About Ultranote'],
    ]) {
      await u.route(`#/settings/${section}`);
      await waitFor(async () => (await crumbs(s)).length >= 2, 8000, `crumbs for #/settings/${section}`).catch(() => undefined);
      const c = await crumbs(s);
      check(c[0] === 'Settings' && c[c.length - 1] === title, `crumbs for #/settings/${section}: ${JSON.stringify(c)}`);
    }
    await sleep(1200); // the nav store remembers a route 600 ms after it changes
    const last = await call(s, 'kv_get', { ns: 'ui.nav', key: 'lastRoute' });
    check(!last || last.t !== 'settings', `Settings was remembered as the last route: ${JSON.stringify(last)}`);
    const copied = await trustedClick(s, `return document.querySelector('[data-setting=diagnostics] button')`);
    check(copied, 'About has no Copy diagnostics button');
    if (copied) {
      await waitFor(async () => /Diagnostics copied|Couldn.t copy/.test(await toasts(s)), 6000, 'a copy toast').catch(() => undefined);
      const t = await toasts(s);
      check(/Diagnostics copied/.test(t), `Copy diagnostics: ${t || 'no toast'} (EE-16)`);
    }
    await u.shot('02-about');
    // An anchored link (the integrity toast's "See details", Settings search) names its section from the first frame:
    // every crumb trail shown after the route changes (recorded in the same script, so nothing earlier slips in).
    await s.exec(`window.__trails=[];const rec=()=>{const t=[...document.querySelectorAll('.emp-crumbs .emp-crumb')].map(e=>e.textContent.trim()).filter(Boolean).join(' > ');if(t&&window.__trails[window.__trails.length-1]!==t)window.__trails.push(t)};window.__trailObs?.disconnect();window.__trailObs=new MutationObserver(rec);window.__trailObs.observe(document.body,{subtree:true,childList:true,characterData:true});location.hash='#/settings/security:integrity';`);
    await sleep(1500);
    const trails = await s.exec(`window.__trailObs.disconnect();return window.__trails.filter(t=>t.startsWith('Settings > '))`);
    check(trails.length > 0 && trails.every((t) => t === 'Settings > Privacy & security'), `crumbs for #/settings/security:integrity: ${JSON.stringify(trails)}`);

    // ── "Back up now" on an unencrypted workspace: a backup password, and a box (not a silent switch) for automatic
    // backups. Unticked, it backs up once and automatic backups stay off.
    await u.route('#/settings/data');
    await u.click('Back up now', { within: '.st-dialog' });
    await u.waitText('Also back up automatically', 8000);
    const pwForm = await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].find(d=>/Also back up automatically/.test(d.innerText));return d?{text:d.innerText.replace(/\\s+/g,' '),box:d.querySelector('[role=checkbox]')?.getAttribute('aria-checked')??d.querySelector('[role=checkbox]')?.getAttribute('data-state')}:null`);
    check(!!pwForm && /Also back up automatically/.test(pwForm.text) && /Type my own/.test(pwForm.text), `Back up now password dialog: ${JSON.stringify(pwForm)}`);
    check(!!pwForm && (pwForm.box === 'true' || pwForm.box === 'checked'), `"Also back up automatically" is not ticked by default: ${pwForm?.box}`);
    await u.shot('02a-backup-password');
    await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].find(d=>/Also back up automatically/.test(d.innerText));d.querySelector('[role=checkbox]').click()`);
    await u.click('Type my own');
    await u.fill('Backup password', 'hollow-pigeon-saffron-42');
    await u.fill('Confirm password', 'hollow-pigeon-saffron-42');
    await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].find(d=>/Also back up automatically/.test(d.innerText));[...d.querySelectorAll('button')].find(b=>b.textContent.trim()==='Back up now').click()`);
    const backedUp = await waitFor(async () => {
      const l = await call(s, 'snapshot_list', {});
      return l.length ? l : null;
    }, 30000, 'the backup').catch(() => null);
    check(!!backedUp, 'Back up now (box unticked) made no backup');
    const snapSt = await call(s, 'snapshot_status', {});
    check(snapSt.backupPasswordSet && !snapSt.automatic, `after Back up now with the box unticked: ${JSON.stringify({ password: snapSt.backupPasswordSet, automatic: snapSt.automatic })}`);
    check(!/Automatic backups are on/.test(await toasts(s)), 'Back up now (box unticked) said automatic backups are on');
    const autoSwitch = await s.exec(`return document.querySelector('[data-setting=snapshots] [role=switch]')?.getAttribute('aria-checked')`);
    check(autoSwitch === 'false', `the Automatic backups switch reads ${autoSwitch} after a one-off backup`);
    const importRow = await s.exec(`return document.querySelector('[data-setting=import]')?.innerText.replace(/\\s+/g,' ')||''`);
    check(!!importRow && !/Obsidian/i.test(importRow), `Settings › Import promises: "${importRow}"`);
    await u.shot('02b-backed-up');
    await s.keys(KEY.escape);
    await sleep(600);
    if (habits) {
      await u.route(`#/app/${habits.id}/checkin`);
      const openTab = () => s.exec(`return document.querySelector('.emp-band [role=tab][data-state=active]')?.textContent.trim() ?? ''`);
      await waitFor(async () => (await openTab()) === 'Check-in', 8000, 'the Check-in tab').catch(async () => problems.push(`Habits check-in opens the tab "${await openTab()}"`));
    }

    // ── Favourites follow the page tree; an old list written back can't bring a trashed page back.
    const page = await call(s, 'page_create', { workspaceId: ws.id, parentId: null, kind: 'doc', title: 'Trip ideas' });
    const pageId = page.meta?.id ?? page.id;
    await u.route(`#/page/${pageId}`);
    await sleep(1500);
    check(await trustedClick(s, `return document.querySelector('button[aria-label="Add to Favorites"]')`), 'no "Add to Favorites" button on a page');
    await waitFor(async () => (await u.text('aside.emp-sidebar')).includes('Favorites'), 6000, 'the Favorites section').catch(() => problems.push('the favourite did not show under Favorites'));
    const favs = await waitFor(
      async () => {
        const f = (await call(s, 'workspace_list', {})).find((w) => w.id === ws.id)?.favorites ?? [];
        return f.includes(pageId) ? f : null;
      },
      6000,
      'the favourite to be saved',
    ).catch(() => null);
    check(!!favs, 'the favourite was not saved');
    await call(s, 'page_delete', { ids: [pageId] });
    await waitFor(async () => !(await u.text('aside.emp-sidebar')).includes('Favorites'), 6000, 'Favorites to empty').catch(() => problems.push('a page moved to Trash stayed under Favorites'));
    await call(s, 'workspace_update', { id: ws.id, patch: { favorites: [pageId] } }).catch(() => undefined);
    const opened = await call(s, 'workspace_open', { id: ws.id });
    check(!opened.workspace.favorites.includes(pageId), 'workspace_update stored a favourite that is in Trash');

    // ── A long workspace name ends in an ellipsis and shows in full on hover.
    const long = 'Alexandrina’s family workspace 2026';
    await call(s, 'workspace_update', { id: ws.id, patch: { name: long } });
    await u.route('#/home');
    await sleep(300);
    await s.exec('location.reload()');
    await sleep(1500);
    await waitBoot(s, u);
    await waitHome(s);
    const nameBox = await s.exec(`const n=document.querySelector('aside.emp-sidebar .emp-ws-button .name');const b=n&&n.closest('button');const side=document.querySelector('aside.emp-sidebar').getBoundingClientRect();return n?{text:n.textContent,title:n.getAttribute('title'),cw:n.clientWidth,sw:n.scrollWidth,ellipsis:getComputedStyle(n).textOverflow,right:Math.round(b.getBoundingClientRect().right),side:Math.round(side.right)}:null`);
    check(!!nameBox && nameBox.title === long && nameBox.ellipsis === 'ellipsis' && nameBox.right <= nameBox.side, `long workspace name: ${JSON.stringify(nameBox)}`);
    await u.shot('03-long-name');

    // ── FV-10: an Obsidian / Markdown folder through the native folder dialog.
    if (xdotool) {
      const vault = join(scratch, 'Garden vault');
      mkdirSync(join(vault, '.obsidian'), { recursive: true });
      mkdirSync(join(vault, 'Projects'), { recursive: true });
      writeFileSync(join(vault, '.obsidian', 'app.json'), '{}');
      writeFileSync(join(vault, 'Seeds.md'), '# Seeds\n\nSow in March. See [[Watering]].\n');
      writeFileSync(join(vault, 'Projects', 'Watering.md'), 'Twice a week in summer.\n');
      const picking = ipc(s, 'file_pick', { purpose: 'import', filters: [], multiple: false, folder: true });
      await answerFolderDialog('Choose a folder to import', vault).catch((e) => problems.push(`folder import: ${e.message}`));
      const picked = await picking.catch((e) => ({ err: { message: e.message } }));
      const grant = picked.ok?.[0];
      check(!!grant, `folder import: no grant for the folder (${JSON.stringify(picked.err ?? picked.ok)})`);
      if (grant) {
        const kind = await call(s, 'import_detect', { grantId: grant.grantId });
        check(kind.kind === 'markdown_folder', `folder import: detected as ${kind.kind}`);
        const job = await ipc(s, 'import_markdown', { grantId: grant.grantId, workspaceId: ws.id, parentId: null, onEvent: '__CHANNEL__:4901' });
        check(!job.err, `folder import: ${JSON.stringify(job.err)}`);
        const titles = await waitFor(
          async () => {
            const t = (await call(s, 'workspace_open', { id: ws.id })).pages.filter((p) => !p.deletedAt).map((p) => p.title);
            return t.includes('Seeds') && t.includes('Watering') ? t : null;
          },
          20000,
          'the imported pages',
        ).catch(() => null);
        check(!!titles, 'folder import: "Seeds" and "Watering" were not created');
      }

      // ── FV-26 / EE-19: a one-page Notion export through the Import dialog reads "Imported 1 page."
      const notionDir = join(scratch, 'notion');
      mkdirSync(notionDir, { recursive: true });
      writeFileSync(join(notionDir, 'Packing list 0123456789abcdef0123456789abcdef.md'), '# Packing list\n\nPassport and charger.\n');
      const zipPath = join(scratch, 'Export-notion.zip');
      execFileSync('zip', ['-q', '-j', zipPath, join(notionDir, 'Packing list 0123456789abcdef0123456789abcdef.md')]);
      // Start here has gone by now (the workspace has pages of its own): Settings › Backups & data › Import… opens the
      // same dialog.
      await u.route('#/settings/data');
      await u.click('Import…', { within: '.st-dialog' });
      await u.waitText('Drop a file here or click to choose', 8000);
      await u.click('Drop a file here or click to choose');
      await answerOpenDialog(s, zipPath).catch((e) => problems.push(`Notion import: ${e.message}`));
      // A missed native dialog (another app's window on a shared display) is reported, and the rest still runs.
      const recognised = await u.waitText('Notion export', 15000).then(
        () => true,
        () => (problems.push('Notion import: the zip was not recognised as a Notion export'), false),
      );
      if (recognised) {
        await u.click('Import', { within: '[role=dialog]', selector: 'button' });
        const summary = await waitFor(async () => {
          const t = await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].pop();return d?d.innerText.replace(/\\s+/g,' '):''`);
          return /Imported /.test(t) ? t : null;
        }, 20000, 'the import summary').catch(() => '');
        check(/Imported 1 page\b/.test(summary) && !/\b1 pages\b/.test(summary), `Notion import summary: "${summary.slice(0, 160)}"`);
        await u.shot('04-notion-import');
      }
      await s.keys(KEY.escape);
      await sleep(500);
    }

    // ── An app set up from a project says where it went (not "under Apps").
    const project = await call(s, 'page_create', { workspaceId: ws.id, parentId: null, kind: 'doc', title: 'Move to Lisbon', flags: { project: true } });
    const projectId = project.meta?.id ?? project.id;
    await u.route(`#/page/${projectId}`);
    await u.click('Add an app…', { within: 'main' });
    const listed = await waitFor(async () => s.exec(`return !!document.querySelector('.emp-pick-row[data-app="portfolio"] button')`), 10000, 'the app list').catch(() => false);
    check(listed, 'Add an app… in a project lists no Investments');
    if (listed) {
      await s.exec(`document.querySelector('.emp-pick-row[data-app="portfolio"] button').click()`);
      let created = false;
      for (let i = 0; i < 30 && !created; i++) {
        await sleep(450);
        if (await clickExact(s, 'Create Investments', '.la-wiz')) created = true;
        else if (!(await clickExact(s, 'Skip for now', '.la-wiz'))) await clickExact(s, 'Continue', '.la-wiz');
      }
      check(created, 'Investments set-up never offered "Create Investments"');
      const ready = await waitFor(async () => {
        const t = await toasts(s);
        return /Investments is ready/.test(t) ? t : null;
      }, 60000, 'the set-up toast').catch(() => '');
      check(/Find it in “Move to Lisbon” in the sidebar/.test(ready), `set-up toast for an app in a project: "${ready}"`);
      const inst = (await call(s, 'lifeapp_instances', { workspaceId: ws.id })).find((a) => a.appId === 'portfolio');
      const [hub] = inst ? await call(s, 'page_get_meta', { ids: [inst.rootPageId] }) : [];
      check(hub?.parentId === projectId, 'Investments was not set up inside the project');
      await u.shot('05-app-in-project');
    }

    const errs = await u.errors();
    check(!errs.length, `console errors: ${errs.join(' | ')}`);
  } finally {
    await endSession(s);
  }

  // ═════════════════════════════════════════════════════════════════════ encrypted workspace
  s = await desktopSession({ app: APP, port: port + 2, nativePort: port + 3 });
  u = withExactFill(s, ui(s, { shotsDir: shots, prefix: `${name}-enc` }));
  try {
    await waitBoot(s, u);
    await onboardEncrypted(s, u, { name: 'Robin', tasks: false, waitApps: false, password: PASSWORD });

    // ── No Tasks, no Money: the capture hint says what Enter and "n " each do, and an amount can't be "entered".
    const hint0 = await waitFor(async () => s.exec(`return document.querySelector('.hm-capture-hint')?.innerText.replace(/\\s+/g,' ')||''`), 8000, 'the capture hint').catch(() => '');
    check(/add a to-do to today.s note/.test(hint0) && /for a plain note instead/.test(hint0) && !/note instead\b.*note instead/.test(hint0) && !/expense/.test(hint0), `capture hint without Tasks: "${hint0}"`);
    const cap = await s.find('input.hm-capture-input');
    await s.click(cap);
    await s.type(cap, '-12.50 coffee');
    const moneyPreview = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('#hm-capture-help')?.innerText.replace(/\\s+/g,' ')||''`);
      return /coffee/.test(t) ? t : null;
    }, 8000, 'the expense preview').catch(() => '');
    const offersEnter = await s.exec(`return !!document.querySelector('#hm-capture-help .hm-capture-enter')`);
    check(/Set up Money to record expenses/.test(moneyPreview) && !offersEnter, `expense without Money: "${moneyPreview}" (Enter offered: ${offersEnter})`);
    await s.keys(KEY.enter);
    await sleep(1200);
    const afterEnter = await toasts(s);
    check(!/Couldn.t add that/.test(afterEnter), `Enter on an expense without Money: ${afterEnter}`);
    const capTick = await call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'capture' });
    check(capTick === null || capTick === undefined, 'Getting started ticked "add a task" for an expense that was not added');
    await u.shot('03-capture-no-tasks');
    // Escape empties the field (it kept focus after Enter).
    await s.keys(KEY.escape);
    await sleep(300);
    check(!(await s.exec(`return document.querySelector('input.hm-capture-input')?.value`)), 'Escape did not empty the capture field');
    // "Set up Money to record expenses" opens Money's set-up.
    await s.click(cap);
    await s.type(cap, '-4 bus');
    const setUp = await waitFor(async () => s.exec(`const b=document.querySelector('#hm-capture-help .hm-capture-action');if(!b)return false;b.click();return true`), 8000, 'the Set up Money link').catch(() => false);
    const wizard = setUp && (await waitFor(async () => s.exec(`const w=document.querySelector('.la-wiz');return !!w&&/Money/.test(w.innerText)`), 10000, 'the Money set-up').catch(() => false));
    check(!!wizard, `"Set up Money to record expenses" did not open the Money set-up (link found: ${setUp})`);
    await s.keys(KEY.escape);
    await sleep(700);
    await u.route('#/home');
    await waitHome(s);

    // ── Change password: one dialog, one password prompt.
    await u.route('#/settings/security');
    await u.waitText('Your workspace is encrypted', 10000);
    await u.click('Change password…', { within: '.st-dialog' });
    await u.waitText('Current password', 8000);
    await u.fill('Current password', PASSWORD);
    await u.fill('New password', NEW_PASSWORD);
    await u.fill('Confirm password', NEW_PASSWORD);
    await waitFor(
      async () => s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].pop();const b=d&&[...d.querySelectorAll('button')].filter(b=>/^Change password/.test(b.textContent.trim())).pop();return !!b&&!b.disabled`),
      10000,
      'Change password to enable',
    ).catch(() => problems.push('Change password never enabled'));
    let asked = 0;
    await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].pop();[...d.querySelectorAll('button')].filter(b=>/^Change password/.test(b.textContent.trim())).pop().click()`);
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) {
      const open = await s.exec(`return [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(d=>d.innerText)`);
      if (open.some((t) => /Confirm it.s you|Enter your password to continue/i.test(t))) asked++;
      if (/Password changed/.test(await toasts(s))) break;
      await sleep(200);
    }
    check(asked === 0, 'changing the password asked for the password a second time (FV-21)');
    check(/Password changed/.test(await toasts(s)), 'no "Password changed" confirmation');
    await u.shot('04-password-changed');

    // ── Turn off encryption: the password and one box, nothing typed.
    await s.exec(`document.querySelectorAll('.st-dialog .st-more-toggle[aria-expanded=false]').forEach(b=>b.click())`);
    await sleep(500);
    const offOpened = await u.click('Turn off', { within: '.st-dialog', ms: 4000 }).then(() => true, () => false);
    check(offOpened, 'no "Turn off" for encryption in More options');
    if (offOpened) {
      await u.waitText('Turn off encryption?', 6000);
      const form = await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].find(d=>/Turn off encryption\\?/.test(d.innerText));return d?{pw:d.querySelectorAll('input[type=password]').length,text:d.querySelectorAll('input:not([type=password]):not([type=checkbox])').length,boxes:d.querySelectorAll('[role=checkbox],input[type=checkbox]').length,decrypt:/DECRYPT/.test(d.innerText)}:null`);
      check(!!form && form.pw === 1 && form.boxes === 1 && form.text === 0 && !form.decrypt, `Turn off encryption asks for: ${JSON.stringify(form)}`);
      await u.shot('05-turn-off');
      await s.keys(KEY.escape);
      await sleep(500);
    }
    await s.keys(KEY.escape);
    await sleep(600);
    await u.route('#/home');
    await waitHome(s);

    // ── Lock: one reload, the right words, and the new password opens it.
    const before = await s.exec('return performance.timeOrigin');
    await s.chord([KEY.ctrl, KEY.shift], 'l');
    const origins = new Set();
    const t1 = Date.now();
    while (Date.now() - t1 < 6000) {
      const o = await s.exec('return document.readyState==="complete" ? performance.timeOrigin : null').catch(() => null);
      if (o && o !== before) origins.add(o);
      await sleep(100);
    }
    check(origins.size === 1, `a lock loaded the page ${origins.size} times`);
    await u.hookErrors();
    await holdDevReloads(s);
    await u.waitText('Enter your password to unlock', 10000);
    check(await u.has('You locked Ultranote'), `lock caption: ${(await u.text('.emp-lock-card').catch(() => '')).replace(/\s+/g, ' ')}`);
    await u.fill('Password', NEW_PASSWORD);
    await s.keys(KEY.enter);
    await waitHome(s, 20000).catch(async () => problems.push(`the new password did not unlock: ${(await u.text()).slice(0, 200)}`));
    const errs = await u.errors();
    check(!errs.length, `console errors (encrypted): ${errs.join(' | ')}`);
  } finally {
    await endSession(s);
    rmSync(scratch, { recursive: true, force: true });
  }
  return problems;
}
