// Settings on the real desktop app (1.0 brief §2.4): the dialog over the page you were on, five sections plus About,
// search and deep links (into More options and from old section ids; rows that come with encryption land on the
// Encryption status of an unencrypted workspace), settings that persist across a restart with the same data folder
// (a name typed and left with Esc included), the region's currency offered inline, toasts that don't close the
// dialog, automatic backups for an unencrypted workspace (backup password → Back up now writes a sealed .empsnap),
// the backup folder chosen in the native folder dialog with earlier backups kept and listed after "Use default", the
// neutral status for an unencrypted workspace, an update check that answers calmly whether or not GitHub can be
// reached, "start page: where I left off" not reopening Settings, and a restore from the history followed by a
// switch back to the original workspace.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { removeOnExit, withExactFill } from '../lib/shell.mjs';
import { endSession, onboardPlain, waitBoot, waitHome } from '../lib/flows.mjs';

export const name = 'settings';

const BACKUP_PASSWORD = 'harbour-lantern-quill-77';
/** The release version (package.json): what About, the update check and the log must report. */
const VERSION = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;

/** The "Ultranote starting" lines of the app's log files in `dir` (one per launch). */
function startLines(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    try {
      return readFileSync(join(dir, n), 'utf8').split('\n').filter((l) => l.includes('Ultranote starting'));
    } catch {
      return [];
    }
  });
}

/** Every `.empsnap` under `dir` (recursive). */
function snapshotsIn(dir) {
  const out = [];
  const walk = (d) => {
    let names = [];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(p);
      else if (n.endsWith('.empsnap')) out.push({ path: p, bytes: st.size });
    }
  };
  walk(dir);
  return out;
}

/** A Tauri command from the page (the real backend), `{ ok }` or `{ err }`. */
function ipc(s, cmd, req) {
  return s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]})` +
      `.then(v=>done({ok:v===undefined?null:v}))` +
      `.catch(e=>done({err:typeof e==='object'&&e?{code:e.code,message:e.message}:{code:'?',message:String(e)}}))`,
    [cmd, req],
  );
}

async function call(s, cmd, req = {}) {
  const r = await ipc(s, cmd, req);
  if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`);
  return r.ok;
}

async function openSettings(s, u, section = 'general') {
  await u.route(`#/settings/${section}`);
  await waitFor(s, `!!document.querySelector('.st-dialog .st-pane .st-title, .st-dialog .st-about')`, 10000, 'the settings dialog did not open');
  await sleep(300);
}

async function waitFor(s, expr, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await s.exec(`return (${expr})`).catch(() => false)) return true;
    await sleep(150);
  }
  throw new Error(what);
}

/** The X window id of a visible window titled `title` (xdotool). */
function findWindow(title) {
  try {
    const out = execFileSync('xdotool', ['search', '--onlyvisible', '--name', `^${title}$`], { encoding: 'utf8' }).trim();
    return out.split('\n').filter(Boolean).pop() ?? null;
  } catch {
    return null;
  }
}

/** Answer the GTK folder chooser with `path` (location bar, then Select). */
async function pickFolder(path) {
  const title = 'Choose a folder for automatic backups';
  let win = null;
  const t0 = Date.now();
  while (!win && Date.now() - t0 < 15000) {
    win = findWindow(title);
    if (!win) await sleep(250);
  }
  if (!win) throw new Error('the native folder dialog did not open');
  await sleep(1500);
  execFileSync('xdotool', ['windowactivate', '--sync', win]);
  await sleep(400);
  execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+l']);
  await sleep(300);
  execFileSync('xdotool', ['type', '--delay', '15', path]);
  await sleep(400);
  // Enter picks the typed folder (the dialog starts in a real folder, not "Recent"); a second Enter covers GTK
  // versions that open it first.
  execFileSync('xdotool', ['key', 'Return']);
  await sleep(900);
  if (findWindow(title)) execFileSync('xdotool', ['key', 'Return']);
}

/** Answer the GTK save dialog with a full path (the name field takes one). */
async function saveAs(path) {
  let win = null;
  const t0 = Date.now();
  while (!win && Date.now() - t0 < 15000) {
    try {
      win = execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'Save'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).pop() ?? null;
    } catch {
      win = null;
    }
    if (!win) await sleep(250);
  }
  if (!win) throw new Error('the native save dialog did not open');
  await sleep(1500);
  execFileSync('xdotool', ['windowactivate', '--sync', win]);
  await sleep(300);
  execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+a']);
  execFileSync('xdotool', ['type', '--delay', '15', path]);
  await sleep(300);
  execFileSync('xdotool', ['key', 'Return']);
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4620);
  const app = process.env.ULTRANOTE_BIN; // desktopSession's default when unset
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  let s = await desktopSession({ app, port, nativePort: port + 1 });
  const dataHome = s.dataHome;
  let u = withExactFill(s, ui(s, { shotsDir: shots, prefix: name }));
  // The backup and export folders this spec makes, removed at the end (and when node exits, should the run stop early).
  const tempDirs = [];
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { name: 'Alex', tasks: false, waitApps: false });

    // ── The dialog opens over Home with Ctrl+, and lists five sections plus About, with no second rail.
    await s.chord([KEY.ctrl], ',');
    await waitFor(s, `!!document.querySelector('.st-dialog')`, 10000, 'Ctrl+, did not open Settings');
    const layout = await s.exec(`return {
      sections: [...document.querySelectorAll('.st-dialog .st-nav-item')].map(e=>e.textContent.trim()),
      home: !!document.querySelector('.emp-route .hm-page'),
      rail: !!document.querySelector('.st-rail, .st-page'),
      glass: document.documentElement.hasAttribute('data-glass'),
      hash: location.hash }`);
    check(!layout.glass, 'html still carries data-glass (no glass in 1.0)');
    check(
      JSON.stringify(layout.sections) === JSON.stringify(['General', 'Appearance', 'Privacy & security', 'Backups & data', 'Connections', 'About Ultranote']),
      `settings list is ${JSON.stringify(layout.sections)}`,
    );
    check(layout.home, 'Home is not kept behind the settings dialog');
    check(!layout.rail, 'a second settings rail is on screen');
    check(layout.hash === '#/settings/general', `Ctrl+, opened ${layout.hash}`);
    await u.shot('01-general');

    // ── General: a name typed and left with Esc is saved (no blur happens when the dialog closes).
    await u.fill('Your name', 'Robin');
    await s.keys(KEY.escape);
    await waitFor(s, `!document.querySelector('.st-dialog')`, 8000, 'Esc in the name field did not close Settings');
    await sleep(300);
    const savedName = (await call(s, 'settings_get')).vault?.profileName;
    check(savedName === 'Robin', `a name typed and left with Esc was not saved (${savedName})`);
    await s.chord([KEY.ctrl], ',');
    await waitFor(s, `!!document.querySelector('.st-dialog #st-name')`, 10000, 'Ctrl+, did not reopen Settings');
    check((await s.exec(`return document.querySelector('#st-name').value`)) === 'Robin', 'the name field does not show the saved name');

    // ── Region: one choice sets formats; its usual currency is offered inline, and taking it keeps Settings open.
    await u.clickSel('button[aria-label="Region"]');
    await sleep(300);
    await s.keys('Germany');
    await sleep(300);
    await u.click('Germany', { selector: '[role=option]' });
    await waitFor(s, `document.querySelector('button[aria-label="Region"]')?.textContent.includes('Germany')`, 8000, 'the region did not change to Germany');
    await sleep(600);
    const region = await s.exec(`return {
      week: document.querySelector('[aria-label="First day of the week"] [aria-checked="true"]')?.textContent.trim(),
      zone: document.querySelector('button[aria-label="Time zone"]')?.textContent.trim() }`);
    check(region.week === 'Monday', `Germany should start weeks on Monday, got ${region.week}`);
    check(!!region.zone, 'no time zone shown');
    const offered = await waitFor(s, `!!document.querySelector('.st-pane .st-offer')`, 5000, 'x').then(() => true, () => false);
    check(offered && (await u.has('are usually in EUR')), 'no inline offer to switch the currency to EUR');
    if (offered) {
      await u.click('Use EUR', { within: '.st-pane' });
      await waitFor(s, `document.querySelector('button[aria-label="Currency"]')?.textContent.includes('EUR')`, 8000, 'the currency did not change to EUR');
      check(!!(await s.exec(`return document.querySelector('.st-dialog')`)), 'taking the currency offer closed Settings');
      check(!(await s.exec(`return document.querySelector('.st-pane .st-offer')`)), 'the currency offer stayed after it was taken');
    }

    // ── Start page: where I left off (checked after the restart: Settings must not come back).
    await u.clickSel('button[aria-label="Start page"]');
    await sleep(300);
    await u.click('Where I left off', { selector: '[role=option]' });
    await waitFor(s, `document.querySelector('button[aria-label="Start page"]')?.textContent.includes('Where I left off')`, 8000, 'the start page did not change');

    // ── Search: "time zone" finds the row; a deep link into More options opens it; old ids still work.
    await u.fill('Search settings', 'time zone');
    await u.click('Time zone', { selector: '.st-result' });
    await waitFor(s, `!!document.querySelector('.st-pane [data-setting="timezone"]')`, 8000, 'search did not open the time zone row');
    await u.route('#/settings/appearance:density');
    await waitFor(s, `!!document.querySelector('.st-more[data-open] [data-setting="density"]')`, 8000, 'a deep link into More options did not open it');
    await u.route('#/settings/backups');
    await waitFor(s, `document.querySelector('.st-nav-item.is-active')?.textContent.trim()==='Backups & data'`, 8000, 'the old "backups" id did not open Backups & data');
    await u.route('#/settings/privacy');
    await waitFor(s, `document.querySelector('.st-nav-item.is-active')?.textContent.trim()==='Privacy & security'`, 8000, 'the old "privacy" id did not open Privacy & security');
    // A row that comes with encryption, searched on an unencrypted workspace, lands on the Encryption status.
    await openSettings(s, u, 'general');
    await u.fill('Search settings', 'lock when idle');
    check(await u.has('comes with encryption'), 'search does not say "Lock when idle" comes with encryption');
    await s.keys(KEY.enter);
    const landed = await waitFor(
      s,
      `document.querySelector('.st-nav-item.is-active')?.textContent.trim()==='Privacy & security' && !!document.querySelector('.st-pane [data-setting="encryption"].is-flash')`,
      8000,
      'x',
    ).then(() => true, () => false);
    check(landed, '"Lock when idle" on an unencrypted workspace did not land on the Encryption status');

    // ── Unencrypted is a choice: neutral status, one action, no red badge or score.
    const sec = await s.exec(`return {
      title: document.querySelector('.st-status-title')?.textContent.trim(),
      actions: [...document.querySelectorAll('.st-status button')].map(b=>b.textContent.trim()),
      score: /of 100|security score/i.test(document.querySelector('.st-dialog').innerText),
      badge: !!document.querySelector('.st-nav-score, .st-nav-item [data-tone="bad"]') }`);
    check(sec.title === 'Your workspace isn’t encrypted.', `status line: ${sec.title}`);
    check(sec.actions.length === 1 && sec.actions[0] === 'Turn on encryption', `status actions: ${JSON.stringify(sec.actions)}`);
    check(!sec.score && !sec.badge, 'an unencrypted workspace is shown as a failure (score or badge)');
    check(!(await u.has('Transparency')) && !(await u.has('Visual effects')), 'glass / visual effects controls are still in Settings');
    await u.shot('02-security');

    // ── Appearance: theme and accent apply at once.
    await openSettings(s, u, 'appearance');
    await u.clickSel('[data-theme-option="dark"]');
    await u.clickSel('button[role=radio][aria-label="Jade"]');
    await waitFor(s, `document.documentElement.dataset.theme==='dark' && document.documentElement.dataset.accent==='jade'`, 8000, 'theme/accent did not apply');
    check(!(await u.has('Transparency')), 'Transparency control still shown');
    await u.shot('03-appearance');

    // ── Backups: unencrypted → set a backup password → Back up now writes a sealed snapshot.
    await openSettings(s, u, 'data');
    const before = snapshotsIn(dataHome).length;
    await u.click('Back up now', { within: '.st-pane' });
    // The dialog starts with a password made for the person; the spec types its own.
    await u.click('Type my own');
    await u.fill('Backup password', BACKUP_PASSWORD);
    await u.fill('Confirm password', BACKUP_PASSWORD);
    // "Also back up automatically" is ticked by default, so this also turns automatic backups on (checked below).
    await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].find(d=>/Also back up automatically/.test(d.innerText));[...d.querySelectorAll('button')].find(b=>b.textContent.trim()==='Back up now').click()`);
    await u.waitText('Backed up today', 30000);
    // The status at the top says it, once: no finished row beside it (walk-enc#20c was about that row's title).
    const jobTitle = await s.exec(`return [...document.querySelectorAll('.st-job')].length`);
    check(jobTitle === 0, 'a finished backup still shows its progress row');
    await sleep(800);
    const snaps = snapshotsIn(dataHome);
    check(snaps.length === before + 1, `Back up now wrote ${snaps.length - before} snapshot files`);
    check(snaps.every((f) => f.bytes > 1000), 'a snapshot file is empty');
    const auto = await s.exec(`return document.querySelector('button[role=switch][aria-label="Automatic backups"]')?.getAttribute('aria-checked')`);
    check(auto === 'true', `automatic backups not on after setting a password (${auto})`);
    await u.shot('04-backup');

    // ── walk-plain#3: Connections says how keys are kept in this unencrypted workspace (no lock, no "stored
    // encrypted" claim), in the security checklist's words.
    await openSettings(s, u, 'connections');
    // On the first screen only when keys are not protected; else it is the last line of Saved keys.
    await u.click('More options', { within: '.st-pane' });
    await sleep(300);
    await u.click('Saved keys', { within: '.st-pane' });
    await sleep(400);
    const connLine = await s.exec(`return document.querySelector('.st-pane .st-desc, .st-pane .st-title + p, .st-pane p')?.textContent.trim() ?? ''`);
    const paneText = await s.exec(`return document.querySelector('.st-pane')?.innerText ?? ''`);
    check(!/only while Ultranote is unlocked|keys are stored encrypted/.test(paneText), `Connections claims a lock or encrypted keys in an unencrypted workspace: ${JSON.stringify(connLine)}`);
    check(/keychain|scrambled/.test(paneText), `Connections does not say how keys are kept: ${JSON.stringify(connLine)}`);
    // The key fields say the same (review fix1-shell #4): a market-data key field and Google's client secret.
    await u.click('Sources and keys');
    const keyHelpers = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 8000) {
        const h = await s.exec(`return [...document.querySelectorAll('.ig-prov *')].filter(e=>e.children.length===0&&/Only ever sent to/.test(e.textContent)).map(e=>e.textContent.trim())`);
        if (h.length) return h;
        await sleep(200);
      }
      return [];
    })();
    check(keyHelpers.length > 0, 'no market-data key field under Sources and keys');
    check(keyHelpers.every((h) => /^(Obfuscated on this computer, not protected\.|Protected by this computer’s keychain\.) Only ever sent to /.test(h)), `a key field in an unencrypted workspace: ${JSON.stringify(keyHelpers)}`);
    await u.shot('04b-connections-plain');
    await openSettings(s, u, 'connections');
    await u.click('Connect Google…');
    let secretNote = null;
    for (let i = 0; i < 4 && secretNote === null; i++) {
      await sleep(700);
      secretNote = await s.exec(`const l=[...document.querySelectorAll('label')].find(l=>l.textContent.trim()==='Client secret');return l?(l.closest('div')?.parentElement?.innerText??''):null`);
      if (secretNote === null) await u.click('Continue').catch(() => undefined);
    }
    check(secretNote !== null && /obfuscated on this computer, not protected|keychain/i.test(secretNote) && !/stored encrypted/i.test(secretNote), `Google's client secret field in an unencrypted workspace: ${JSON.stringify(secretNote)}`);
    await u.shot('04c-google-secret-plain');
    await s.keys(KEY.escape);
    await sleep(400);
    await openSettings(s, u, 'data');

    // ── Backup folder through the native folder dialog; the next backup lands there and the earlier one stays.
    const folder = mkdtempSync(join(tmpdir(), 'ultranote-backups-'));
    tempDirs.push(removeOnExit(folder));
    let folderOk = false;
    try {
      await u.click('More options', { within: '.st-pane' });
      await sleep(300);
      await u.click('Folder and how many to keep', { within: '.st-pane' });
      await sleep(400);
      await u.click('Choose folder…', { within: '.st-pane [data-setting="backup-location"]' });
      await pickFolder(folder);
      await u.waitText('New backups go to that folder', 15000);
      folderOk = true;
    } catch (e) {
      problems.push(`choosing a backup folder: ${e.message}`);
    }
    if (folderOk) {
      // Dismissing the toast (a real click outside the dialog) must not close Settings.
      const dismiss = await s.find('.emp-toast button[aria-label="Dismiss"]').catch(() => null);
      if (dismiss) {
        await s.click(dismiss);
        await sleep(500);
        check(!!(await s.exec(`return document.querySelector('.st-dialog')`)), 'dismissing a toast closed Settings');
      } else problems.push('no toast after choosing a folder');
      await sleep(1100); // a new snapshot id (ms timestamp)
      await u.click('Back up now', { within: '.st-pane' });
      await u.waitText('Backed up today', 30000);
      await sleep(600);
      const inFolder = snapshotsIn(folder);
      check(inFolder.length === 1, `the chosen folder holds ${inFolder.length} snapshots`);
      check(snapshotsIn(dataHome).length === before + 1, 'backing up to the folder removed the backup in the data folder');
      check(await u.has(folder), 'the chosen folder path is not shown');
      // Back to the data folder: both backups stay listed (the folder one as "a folder chosen before").
      await u.click('Use default', { within: '.st-pane' });
      await u.waitText('New backups go to Ultranote’s data folder', 10000);
      await u.click('Backup history', { within: '.st-pane' });
      await waitFor(s, `document.querySelectorAll('.st-more[data-open] [data-setting="snapshot-list"] .st-snap').length>=2`, 8000, 'x').catch(() => undefined);
      const hist = await s.exec(`return [...document.querySelectorAll('[data-setting="snapshot-list"] .st-snap-meta')].map(e=>e.textContent.trim())`);
      check(hist.length === 2, `backup history after "Use default": ${JSON.stringify(hist)}`);
      check(hist.some((t) => t.includes('a folder chosen before')) && hist.some((t) => t.includes('data folder')), `history locations: ${JSON.stringify(hist)}`);
      check(snapshotsIn(folder).length === 1, 'the folder backup was removed after "Use default"');
    }

    // ── Export everything works on an unencrypted workspace (no password to confirm): a folder with a manifest.
    try {
      await u.click('Export…', { within: '.st-pane' });
      await u.waitText('Export everything', 8000);
      await sleep(300);
      await u.click('Export…', { within: '.emp-dialog:not(.st-dialog)', selector: 'button' });
      const exportParent = mkdtempSync(join(tmpdir(), 'ultranote-export-'));
      tempDirs.push(removeOnExit(exportParent));
      const exportDir = join(exportParent, 'Ultranote Export');
      await saveAs(exportDir);
      const saved = await waitFor(s, `/Saved \\d/.test(document.querySelector('.emp-dialog:not(.st-dialog)')?.innerText ?? '')`, 60000, 'x').then(() => true, () => false);
      check(saved && !(await u.has('didn’t finish')), 'Export everything did not finish on an unencrypted workspace');
      check(existsSync(join(exportDir, 'manifest.json')), 'the export folder has no manifest.json');
      await u.click('Done', { within: '.emp-dialog:not(.st-dialog)', selector: 'button' });
      await sleep(400);
    } catch (e) {
      problems.push(`export everything: ${e.message}`);
    }

    // ── About: one button and one switch; the check answers calmly (online or not), offline mode refuses it.
    await openSettings(s, u, 'about');
    await u.click('Check now');
    const calm = ['You’re up to date', 'No release is published yet', 'is available', 'Couldn’t reach GitHub'];
    let said = null;
    const t0 = Date.now();
    while (!said && Date.now() - t0 < 25000) {
      for (const c of calm) if (await u.has(c)) said = c;
      if (!said) await sleep(300);
    }
    check(!!said, 'the update check said nothing understandable');
    check(!(await u.has('Couldn’t check for updates')), 'the update check failed with an error');
    // The version the app reports is the release's (package.json, which tauri.conf.json and Cargo's workspace version
    // follow): in About, in the update check's answer, and in the log's start line (e2e-a#9: 1.0.0 builds said 0.3.0).
    {
      const about = (await u.text('.st-pane')).replace(/\s+/g, ' ');
      check(about.includes(`Version ${VERSION}`), `About should say "Version ${VERSION}": ${about.slice(0, 200)}`);
      if (said === 'You’re up to date' || said === 'No release is published yet') {
        check(about.includes(`(${VERSION})`) || about.includes(`You have ${VERSION}`), `the update check should name ${VERSION}: ${about.slice(0, 300)}`);
      }
      const started = startLines(join(dataHome, 'com.devartin.ultranote', 'logs'));
      check(started.length > 0 && started.every((l) => l.includes(`version="${VERSION}"`)), `the log's start line should say version="${VERSION}": ${JSON.stringify(started.slice(-2))}`);
    }
    const switches = await s.exec(`return [...document.querySelectorAll('.st-pane button[role=switch]')].map(b=>b.getAttribute('aria-label'))`);
    check(JSON.stringify(switches) === JSON.stringify(['Check for updates automatically']), `About switches: ${JSON.stringify(switches)}`);
    await u.shot('05-about');
    // Review fix1-shell r2 #4: the FAQ says how keys are kept in this unencrypted workspace, in the key fields' words
    // (never "always stored encrypted").
    const faqQ = 'Does Ultranote connect to the internet?';
    await u.click('How encryption works', { within: '.st-pane' });
    await sleep(400);
    await s.exec(`const b=[...document.querySelectorAll('.st-faq-q')].find(b=>b.textContent.trim()===arguments[0]);if(b){b.scrollIntoView({block:'center'});b.click()}`, [faqQ]);
    const keysKept = keyHelpers.some((h) => h.startsWith('Protected by this computer’s keychain')) ? /protected by this computer’s keychain/ : /scrambled on this computer, not protected/;
    let faq = null;
    for (const t0 = Date.now(); Date.now() - t0 < 5000; await sleep(150)) {
      faq = await s.exec(`const b=[...document.querySelectorAll('.st-faq-q')].find(b=>b.textContent.trim()===arguments[0]);const it=b&&b.closest('.st-faq-item');return it&&b.getAttribute('aria-expanded')==='true'?it.querySelector('.st-faq-a').textContent:null`, [faqQ]);
      if (faq && keysKept.test(faq)) break;
    }
    await u.shot('05b-about-faq');
    check(faq !== null && !/always stored encrypted|stored encrypted/i.test(faq), `About FAQ in an unencrypted workspace claims encrypted keys: ${JSON.stringify(faq)}`);
    check(faq !== null && keysKept.test(faq), `About FAQ does not say what the key fields say (${keysKept}): ${JSON.stringify(faq)}`);

    // ── Escape closes Settings and returns to Home.
    await s.keys(KEY.escape);
    await waitFor(s, `!document.querySelector('.st-dialog') && !location.hash.startsWith('#/settings')`, 8000, 'Escape did not close Settings');

    const errs = await u.errors();
    problems.push(...errs.map((e) => `console: ${e}`));

    // Quit with Settings open: with "where I left off", the next start shows the page underneath, not Settings.
    await s.chord([KEY.ctrl], ',');
    await waitFor(s, `!!document.querySelector('.st-dialog')`, 10000, 'Ctrl+, did not open Settings');
    await sleep(1600);

    // ── Restart with the same data folder: everything persisted.
    await endSession(s);
    s = await desktopSession({ app, dataHome, port, nativePort: port + 1 });
    u = withExactFill(s, ui(s, { shotsDir: shots, prefix: `${name}-restart` }));
    await waitBoot(s, u);
    await waitHome(s);
    await sleep(800);
    const start = await s.exec(`return { dialog: !!document.querySelector('.st-dialog'), hash: location.hash }`);
    check(!start.dialog && !start.hash.startsWith('#/settings'), `"where I left off" reopened Settings (${start.hash})`);
    const attrs = await s.exec(`return { theme: document.documentElement.dataset.theme, accent: document.documentElement.dataset.accent }`);
    check(attrs.theme === 'dark', `theme after restart: ${attrs.theme}`);
    check(attrs.accent === 'jade', `accent after restart: ${attrs.accent}`);
    await openSettings(s, u, 'general');
    const kept = await s.exec(`return {
      name: document.querySelector('#st-name')?.value,
      region: document.querySelector('button[aria-label="Region"]')?.textContent.trim(),
      currency: document.querySelector('button[aria-label="Currency"]')?.textContent.trim(),
      start: document.querySelector('button[aria-label="Start page"]')?.textContent.trim(),
      week: document.querySelector('[aria-label="First day of the week"] [aria-checked="true"]')?.textContent.trim() }`);
    check(kept.name === 'Robin', `name after restart: ${kept.name}`);
    check(/EUR/.test(kept.currency ?? ''), `currency after restart: ${kept.currency}`);
    check(/Where I left off/.test(kept.start ?? ''), `start page after restart: ${kept.start}`);
    check(/Germany/.test(kept.region ?? ''), `region after restart: ${kept.region}`);
    check(kept.week === 'Monday', `week start after restart: ${kept.week}`);
    await openSettings(s, u, 'data');
    await waitFor(s, `document.querySelector('button[role=switch][aria-label="Automatic backups"]')?.getAttribute('aria-checked')==='true'`, 8000, 'automatic backups were not on after a restart');
    await u.shot('06-after-restart');
    problems.push(...(await u.errors()).map((e) => `console after restart: ${e}`));

    // ── Restore a listed backup (the newest is in the folder chosen before): a wrong password keeps the file chosen;
    // the right one restores a new workspace and restarts into it.
    const original = (await call(s, 'backup_vaults')).find((v) => v.current)?.dir;
    check(!!original, 'backup_vaults lists no current workspace');
    await u.click('More options', { within: '.st-pane' });
    await sleep(300);
    await u.click('Backup history', { within: '.st-pane' });
    await waitFor(s, `!!document.querySelector('.st-more[data-open] [data-setting="snapshot-list"] .st-snap')`, 8000, 'the backup history is empty');
    await u.clickSel('[data-setting="snapshot-list"] .st-snap button:last-child');
    await u.waitText('Restore from a backup', 8000);
    await u.fill('Password', 'not the password');
    await u.click('Restore', { within: '.emp-dialog:not(.st-dialog)', selector: 'button' });
    await u.waitText('doesn’t open this backup', 30000);
    check(!(await u.has('Choose the file again')), 'a wrong password made the backup file unusable');
    await u.fill('Password', BACKUP_PASSWORD);
    await u.click('Restore', { within: '.emp-dialog:not(.st-dialog)', selector: 'button' });
    const restored = await u.waitText('into a new workspace', 60000).then(() => true, () => false);
    check(restored, 'restoring the backup did not finish');
    if (restored) {
      const vaults = join(dataHome, 'com.devartin.ultranote', 'vaults');
      const dirs = readdirSync(vaults).filter((d) => d.startsWith('restored-'));
      check(dirs.length === 1, `restored workspaces on disk: ${JSON.stringify(dirs)} (a failed attempt must leave none)`);
      check(dirs.every((d) => readdirSync(join(vaults, d)).includes('vault.db')), 'the restored workspace has no database');

      // ── The app restarts into the restored workspace; Backups & data offers the way back to the original one.
      await sleep(2500);
      await endSession(s);
      s = await desktopSession({ app, dataHome, port, nativePort: port + 1 });
      u = withExactFill(s, ui(s, { shotsDir: shots, prefix: `${name}-restored` }));
      await waitBoot(s, u);
      await waitHome(s);
      const list = await call(s, 'backup_vaults');
      check(list.find((v) => v.current)?.dir === dirs[0], `after the restore the open workspace is ${JSON.stringify(list.find((v) => v.current))}`);
      await openSettings(s, u, 'data');
      const row = await waitFor(s, `!!document.querySelector('.st-pane [data-setting="other-workspaces"]') && !!document.querySelector('.st-pane .st-vault')`, 8000, 'x').then(() => true, () => false);
      check(row, 'no "Other workspaces on this computer" after a restore');
      await u.shot('07-other-workspaces');
      if (row) {
        await u.click('Open', { within: '.st-pane .st-vault', selector: 'button' });
        await u.waitText('Switch to this workspace?', 8000);
        await u.click('Switch and restart');
        await sleep(3000);
        await endSession(s);
        s = await desktopSession({ app, dataHome, port, nativePort: port + 1 });
        u = withExactFill(s, ui(s, { shotsDir: shots, prefix: `${name}-switched` }));
        await waitBoot(s, u);
        await waitHome(s);
        const back = (await call(s, 'backup_vaults')).find((v) => v.current)?.dir;
        check(back === original, `switching back opened ${back}, not the original ${original}`);
        problems.push(...(await u.errors()).map((e) => `console after switching back: ${e}`));
      }
    }
  } catch (e) {
    problems.push(`threw: ${e.message}`);
    await u.shot('error').catch(() => undefined);
  } finally {
    await endSession(s);
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  }
  return problems;
}
