// Apps on the real desktop app (1.0 brief §1, §2.2, §6, §9): every app installs through its setup wizard and its hub
// shows real content.
//   - Tasks: quick add lands in the list and persists; completing a task fills Done / Completed at (Rust upkeep);
//     a completed recurring task spawns the next occurrence; Lists can be added; Home's capture adds a task that
//     shows on Home's due list.
//   - Habits: the starter habit checks in, the Habits database's streak column follows (Rust upkeep), and a new
//     habit can be added in the hub.
//   - Spreadsheet Studio: every template card creates its own spreadsheet with computed values and no errors; a
//     second click makes a second one; `workbook_count` counts them.
//   - Money, Investments and Taxes open their hubs; Markets shows prices or a clear "not available" message (never
//     endless placeholders) and no demo tickers.
//   - One instance per app (CONFLICT), apps inside a project (`parentId`, refused for a missing or trashed page), and
//     the 1.0 names in the sidebar.
//   - Tasks also: ticking Done in the database completes the task, reopening a completed repeating task takes its
//     next occurrence back, "t … tomorrow" on Home makes a task due tomorrow, a tune-up adds an area, and a deleted
//     task list comes back from the hub's "Bring it back" (tune-up). Studio: "Import a file" opens the import dialog
//     and makes no spreadsheet; the spreadsheet picked at setup lists under Spreadsheets.
//   - Everything is still there after a restart.
//   - fix1 r4, the wizard on the desktop manifests (served with their keys sorted): Money's "Who shares this budget?"
//     starts on "Just me" with no "Your share" field and shows 50 (not 5,000) for "split %"; a bill added from a
//     chip opens "More details" (no crash) on "Monthly on the 1st", and the preview counts its reminder; Investments
//     starts its cards on the defaults (Three-fund style, Hybrid, Free prices, Blend) and names a watchlist row by
//     ticker; Tasks' working hours show their fields; the Review names every answer (no "—"). Taxes set up for
//     "Married filing jointly" opens a hub that says so; its preview's "Documents 0 of N" matches "Document
//     checklist ×N" and no warning says a date is both due and passed. The palette finds "taxs" → Taxes and
//     "mony" → Money.
//   - fix2c: with no apps, the empty palette suggests no "Hide numbers" or security shortcut and a short Modes list;
//     Home captures fill Focus's blank to-dos and put a note under Notes (nothing below "End of day"); a day and month
//     typed without a year that passed yesterday stays this year, one long past says its year; "New project" does not
//     tick "Write a document"; Investments' key note is true for the workspace and its Review says "Free prices, no key
//     needed" and "Hybrid" (no "Keyless", no "(default)"); Tasks' Google step has no "Google Cloud client" jargon; a
//     tune-up's done screen names what it added; the palette hints a spreadsheet as "Spreadsheet".
//   - An encrypted first run quit on the recovery-key screen resumes on Home after unlocking, and Home holds still once
//     it has settled: To do and the habits line are there from the first settled frame and Recent does not move
//     (fix1 e2e-a#6).
//   - r3-x-resume: a first run resumed on relaunch says what really exists: an app built then removed is neither shown
//     as done nor built again, the one still to build is built, and "Your apps are ready" names only what is there.
//   - With E2E_OLD_HOME (an XDG data home written by Ultranote 0.3.0 with Tasks and Habits installed), the upgrade
//     runs when the vault opens: roles and 1.0 names are in place before any app hub is opened.
// Run: DISPLAY=:99 dbus-run-session -- node scripts/e2e/run.mjs apps-core
//   E2E_PORT (default 4600; the native driver uses E2E_PORT+1) and ULTRANOTE_BIN override the defaults. A private D-Bus
//   (dbus-run-session) keeps the single-instance lock of other running copies from swallowing this launch.
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome } from '../lib/flows.mjs';

export const name = 'apps-core';

const PORT = Number(process.env.E2E_PORT || 4600);
const APP = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';

/** Calls a backend command from the page (the same IPC the app uses). Resolves `{ ok }` or `{ err: { code, message } }`. */
function ipc(s, cmd, req) {
  return s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]})` +
      `.then(v=>done({ok:v===undefined?null:v}))` +
      `.catch(e=>done({err:typeof e==='object'&&e?{code:e.code,message:e.message}:{code:'?',message:String(e)}}))`,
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
  let last;
  while (Date.now() - t0 < ms) {
    last = await fn().catch((e) => ({ __err: e.message }));
    if (last && !last.__err) return last;
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}${last?.__err ? ` (${last.__err})` : ''}`);
}

/**
 * Clicks the first visible, enabled button whose label is `label` (its own text, ignoring a trailing keyboard hint
 * such as "Enter") inside `within`; false when there is none.
 */
function clickExact(s, label, within = 'body') {
  return s.exec(
    `const root=document.querySelector(arguments[1])||document.body;const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,.emp-kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.replace(/\\s+/g,' ').trim()};` +
      `const b=[...root.querySelectorAll('button')].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled&&own(e)===arguments[0]});if(!b)return false;b.click();return true`,
    [label, within],
  );
}

/** Waits for an enabled input with this aria-label. */
function waitField(s, label, ms = 15000) {
  return waitFor(
    () => s.exec(`const e=document.querySelector('input[aria-label="'+arguments[0]+'"]');return e&&!e.disabled?true:null`, [label]),
    ms,
    `the "${label}" field`,
  );
}

/**
 * Taxes' Quick setup reminders today: a first (14 days) and a final (3 days) reminder at 9:00 local before each US
 * federal 2026 pack deadline still ahead (crates/emp-finance/packs/tax/us-federal-2026.json).
 */
function taxReminders(now = Date.now()) {
  const dates = ['2027-01-31', '2027-02-15', '2027-04-15', '2027-04-15', '2027-10-15'];
  let n = 0;
  for (const day of dates) {
    const [y, m, d] = day.split('-').map(Number);
    for (const before of [14, 3]) if (new Date(y, m - 1, d - before, 9, 0).getTime() > now) n++;
  }
  return n;
}

/** The wizard's "What gets created" line for Quick setup with the defaults (Studio: "Import a file"). */
const DESKTOP_COUNTS = {
  'life-os': () => '2 pages · 4 databases · 1 dashboard · 4 recurring items',
  habits: () => '2 pages · 2 databases · 1 dashboard · 1 recurring item',
  'spreadsheet-studio': () => '1 page',
  'money-hq': () => '5 pages · 10 databases · 1 dashboard · 2 recurring items',
  portfolio: () => '3 pages · 8 databases · 1 dashboard · 1 recurring item',
  'tax-organizer': () => {
    const n = taxReminders();
    return `5 pages · 4 databases · 1 dashboard${n ? ` · ${n} reminder${n === 1 ? '' : 's'}` : ''}`;
  },
};

const APPS = [
  { id: 'life-os', name: 'Tasks' },
  { id: 'habits', name: 'Habits' },
  { id: 'spreadsheet-studio', name: 'Spreadsheet Studio' },
  { id: 'money-hq', name: 'Money' },
  { id: 'portfolio', name: 'Investments' },
  { id: 'tax-organizer', name: 'Taxes' },
];

/**
 * One wizard screen as the newcomer sees it: its text, the ritual names in order, the descriptions of choice cards,
 * and whether the picked option of a long option list is in view.
 */
function wizardScreen(s) {
  return s.exec(
    `const w=document.querySelector('.la-wiz');if(!w)return null;` +
      `const on=w.querySelector('.la-optrow.is-on'),body=w.querySelector('.la-optlist-body');let vis=null;` +
      `if(on&&body){const a=on.getBoundingClientRect(),b=body.getBoundingClientRect();vis=a.top>=b.top-1&&a.bottom<=b.bottom+1}` +
      `return {text:w.innerText,rituals:[...w.querySelectorAll('.la-rec-label')].map(e=>e.textContent.trim()),picked:on?on.textContent.trim():null,pickedVisible:vis,counts:w.querySelector('.la-preview-counts')?.textContent.trim()||''}`,
  );
}

/**
 * Opens the app's setup wizard, answers Quick mode with the defaults and creates the app. Returns its instance.
 * Every screen it passes is pushed onto `screens` (see wizardScreen).
 */
async function installViaWizard(s, u, app, failures, choose, screens = []) {
  await u.route(`#/lifeapps/${app.id}`);
  await u.waitText(`Set up ${app.name}`, 20000);
  let created = false;
  let chose = !choose;
  for (let i = 0; i < 25 && !created; i++) {
    await sleep(450);
    const screen = await wizardScreen(s).catch(() => null);
    if (screen) screens.push(screen);
    if (!chose) {
      // The card may be on a later step (Taxes' filing status): keep going until it shows.
      chose = await s.exec(
        `const b=[...document.querySelectorAll('.la-wiz [role=radio]')].find(e=>e.textContent.includes(arguments[0]));if(!b)return false;b.click();return true`,
        [choose],
      );
      if (chose) await sleep(300);
    }
    if (await clickExact(s, `Create ${app.name}`, '.la-wiz')) {
      created = true;
      break;
    }
    await clickExact(s, 'Continue', '.la-wiz');
  }
  if (!created) {
    failures.push(`${app.name}: the wizard never offered "Create ${app.name}"`);
    await u.shot(`wizard-${app.id}-stuck`);
  }
  const inst = await waitFor(
    async () => {
      const ws = await call(s, 'workspace_list', {});
      for (const w of ws) {
        const list = await call(s, 'lifeapp_instances', { workspaceId: w.id });
        const hit = list.find((x) => x.appId === app.id && !x.detached);
        if (hit) return hit;
      }
      return null;
    },
    60000,
    `${app.name} to be installed`,
  );
  // The build stage hands over to the hub.
  await waitFor(async () => ((await u.hash()).startsWith('#/app/') ? true : null), 60000, `${app.name} hub`).catch(() => u.route(`#/app/${inst.id}`));
  await sleep(1200);
  return inst;
}

async function appDatabases(s, instanceId) {
  const ws = (await call(s, 'workspace_list', {}))[0].id;
  const metas = (await call(s, 'workspace_open', { id: ws })).pages;
  const out = {};
  for (const m of metas.filter((x) => x.kind === 'database' && x.appInstanceId === instanceId && !x.deletedAt)) out[m.id] = await call(s, 'db_get_schema', { id: m.id });
  const byRole = (role) => Object.values(out).find((d) => role in (d.database.roles ?? {}));
  return { byRole };
}

async function rowsOf(s, databaseId) {
  const r = await call(s, 'db_query', { databaseId, window: { offset: 0, limit: 500 }, reqId: 1 });
  return r.rows ?? [];
}

const textOf = (v) => (v && v.t === 'text' ? v.v.map((x) => x.text).join('') : '');

/** The text of the main content area (not the sidebar). */
function mainText(s) {
  return s.exec(`const m=document.querySelector('main');return m?m.innerText:''`);
}

/** Waits for a job started with `ipc` to finish by polling `done()`; the spec has no channel for job events. */
async function settle(fn, ms, what, failures) {
  return waitFor(fn, ms, what).catch((e) => {
    failures.push(e.message);
    return null;
  });
}
const day = (d) => d.toISOString().slice(0, 10);
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The question of the wizard step on screen, or null. */
const stepTitle = (s) => s.exec(`return document.querySelector('.la-wiz .la-q-title')?.textContent.trim()||null`);

/** The picked cards (aria-checked) of the step on screen, each as its text on one line. */
const pickedCards = (s) => s.exec(`return [...document.querySelectorAll('.la-wiz .la-choice[aria-checked=true], .la-wiz .la-optrow[aria-checked=true]')].map(e=>e.innerText.replace(/\\s+/g,' ').trim())`);

/** Clicks a card or chip of the step on screen by its text; false when there is none. */
const clickCard = (s, text) => s.exec(`const b=[...document.querySelectorAll('.la-wiz [role=radio], .la-wiz [aria-label="Quick add"] button')].find(e=>e.textContent.includes(arguments[0]));if(!b)return false;b.click();return true`, [text]);

/**
 * Walks an app's setup wizard in Guided mode without creating it: `onStep(title)` runs on every question, and the
 * Review's text is returned (the sheet is closed afterwards).
 */
async function walkGuided(s, u, app, onStep) {
  await u.route(`#/lifeapps/${app.id}`);
  await u.waitText(`Set up ${app.name}`, 20000);
  await sleep(600);
  await s.exec(`const b=[...document.querySelectorAll('.la-wiz [role=radio]')].find(e=>e.textContent.trim().startsWith('Guided'));b&&b.click()`);
  await sleep(500);
  let review = null;
  for (let i = 0; i < 20; i++) {
    const t = await stepTitle(s);
    if (t && /^Review/.test(t)) {
      await sleep(600);
      review = await s.exec(`return document.querySelector('.la-wiz').innerText`);
      break;
    }
    if (t) await onStep(t);
    if (!(await clickExact(s, 'Continue', '.la-wiz'))) break;
    await sleep(650);
  }
  await u.shot(`r4-${app.id}-review`);
  await s.keys('\uE00C');
  await waitFor(async () => ((await s.exec(`return !document.querySelector('.la-wiz')`)) ? true : null), 5000, `the ${app.name} wizard to close`).catch(() => undefined);
  // Leave the wizard's route, so setting the app up later opens its wizard afresh.
  await u.route('#/lifeapps');
  await sleep(400);
  return review ?? '';
}

/** Opens the palette (Ctrl+K), types `q` and returns the visible items' titles; the palette is closed afterwards. */
async function paletteTitles(s, q) {
  await s.exec(`document.activeElement?.blur?.()`);
  await s.chord(['\uE009'], 'k');
  await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette');
  await s.type(await s.find('.cmdk-input'), q);
  await sleep(1200);
  await waitFor(async () => ((await s.exec(`return document.querySelectorAll('.cmdk-item,.cmdk-empty').length`)) > 0 ? true : null), 4000, `results for "${q}"`).catch(() => undefined);
  const titles = await s.exec(`return [...document.querySelectorAll('.cmdk-item')].map(i=>(i.querySelector('.cmdk-title')?.innerText||i.innerText).trim())`);
  for (let i = 0; i < 2 && (await s.exec(`return !!document.querySelector('.cmdk-input')`)); i++) {
    await s.keys('\uE00C');
    await sleep(300);
  }
  return titles;
}

export default async function run({ shots }) {
  const failures = [];
  const check = (cond, msg) => {
    if (!cond) failures.push(msg);
  };
  const s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  try {
    await waitBoot(s, u);
    // Start with no apps: each one is set up through its own wizard below.
    await onboardPlain(s, u, { name: 'Robin', apps: [], tasks: false, waitApps: false });
    await u.shot('00-home');

    // ── fix2c fv-ee#3: the empty palette suggests what fits a workspace with no apps: no "Hide numbers" (nothing shows
    // money), no security shortcut for a newcomer, and a short Modes list (no quotes, no keyboard shortcuts entry).
    {
      await s.exec(`document.activeElement?.blur?.()`);
      await s.chord([''], 'k');
      await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette');
      const groups = await waitFor(
        async () => {
          const g = await s.exec(
            `const o={};for(const gr of document.querySelectorAll('[cmdk-group]')){const h=gr.querySelector('[cmdk-group-heading]')?.textContent.trim()||'';o[h]=[...gr.querySelectorAll('.cmdk-item')].map(i=>(i.querySelector('.cmdk-title')?.innerText||i.innerText).trim())}return o`,
          );
          return g.Suggested?.length && g.Modes?.length ? g : null;
        },
        5000,
        'the palette suggestions',
      ).catch(() => ({}));
      const sugg = groups.Suggested ?? [];
      const modes = groups.Modes ?? [];
      check(sugg.length > 0 && !sugg.some((t) => /Hide numbers|Hide amounts|Privacy & security/.test(t)), `Palette with no apps suggests: ${JSON.stringify(sugg)}`);
      check(modes.length > 0 && !modes.some((t) => /Look up a quote|Keyboard shortcuts/.test(t)) && modes.some((t) => /Jump to a date/.test(t)), `Palette with no apps lists the modes: ${JSON.stringify(modes)}`);
      await u.shot('fix2c-palette-empty');
      for (let i = 0; i < 2 && (await s.exec(`return !!document.querySelector('.cmdk-input')`)); i++) {
        await s.keys('');
        await sleep(300);
      }
    }

    // ── fix2c fv-ee#2 / fv-ee#5: Home captures land where a person expects them in today's note (to-dos fill Focus's
    // blank to-dos, a note goes under Notes, nothing below "End of day"), and a day and month typed without a year
    // keeps a date that passed yesterday in this year while one long past says its year.
    {
      const now = new Date();
      const atNoon = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
      const back = (n) => atNoon(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
      // What a typed "Dec 1" stands for: this year's when it is ahead or passed at most 31 days ago, else next year's.
      const settle = (d) => {
        const today = atNoon(now);
        const thisYear = new Date(now.getFullYear(), d.getMonth(), d.getDate(), 12);
        return Math.round((today - thisYear) / 864e5) <= 31 ? thisYear : new Date(now.getFullYear() + 1, d.getMonth(), d.getDate(), 12);
      };
      const typed = (d) => `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}`;
      const label = (d) => s.exec(`const d=new Date(arguments[0]);return d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',...(d.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})})`, [d.getTime()]);
      const recent = settle(back(1));
      const old = settle(back(70));
      const [recentLabel, oldLabel] = [await label(recent), await label(old)];
      await u.route('#/home');
      await waitHome(s);
      const clear = () => s.exec(`const i=document.querySelector('.hm-capture-input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'');i.dispatchEvent(new Event('input',{bubbles:true}))`);
      const preview = () => s.exec(`return document.querySelector('.hm-capture-preview')?.innerText ?? ''`);
      const capture = async (text, expectPreview) => {
        await clear();
        await sleep(200);
        await s.click(await s.find('.hm-capture-input'));
        await s.keys(text);
        let seen = null;
        if (expectPreview) seen = await waitFor(async () => ((await preview()).includes(expectPreview) ? preview() : null), 5000, `the preview of "${text}"`).catch(preview);
        await sleep(400);
        await s.keys('');
        await sleep(900);
        return seen;
      };
      await capture('buy milk');
      await capture('n remember the umbrella');
      await capture('call the plumber');
      const pv1 = await capture(`t water plants ${typed(back(1))}`, recentLabel);
      check(pv1?.includes(recentLabel) && (recent.getFullYear() !== now.getFullYear() || !/\b\d{4}\b/.test(pv1)), `fv-ee#5: the preview of yesterday's date: ${JSON.stringify(pv1)} (want ${recentLabel})`);
      const pv2 = await capture(`t renew card ${typed(back(70))}`, oldLabel);
      check(pv2?.includes(oldLabel) && (old.getFullYear() === now.getFullYear() || pv2.includes(String(old.getFullYear()))), `fv-ee#5: the preview of a date 70 days back: ${JSON.stringify(pv2)} (want ${oldLabel})`);
      const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const blocks = async () => {
        const meta = await call(s, 'daily_note_open', { date: iso });
        const page = await call(s, 'page_get', { id: meta.id });
        const text = (n) => (n ? (n.text ?? '') + (n.content ?? []).map(text).join('') : '');
        const group = (page.doc?.content ?? []).find((n) => n.type === 'blockGroup');
        return (group?.content ?? []).map((b) => ({ type: b.content?.[0]?.type, text: text(b.content?.[0]).trim(), all: text(b).trim() }));
      };
      const want = ['buy milk', 'remember the umbrella', 'call the plumber', `water plants (${recentLabel})`, `renew card (${oldLabel})`];
      const list = await waitFor(async () => {
        const b = await blocks();
        return want.every((w) => b.some((x) => x.text === w)) ? b : null;
      }, 15000, 'the captured items in today\'s note').catch(async () => blocks().catch(() => []));
      const at = (t) => list.findIndex((x) => x.text === t);
      const focus = list.findIndex((x) => x.type === 'heading' && x.text === 'Focus');
      const notes = list.findIndex((x) => x.type === 'heading' && x.text === 'Notes');
      const end = list.findIndex((x) => x.type === 'heading' && x.text === 'End of day');
      const todos = ['buy milk', 'call the plumber', `water plants (${recentLabel})`, `renew card (${oldLabel})`].map(at);
      const order = list.map((x) => `${x.type}:${x.text}`).join(' | ');
      check(focus >= 0 && notes > focus && end > notes, `fv-ee#2: today's note lost its sections: ${order}`);
      check(todos.every((i) => i > focus && i < notes) && todos.every((i, k) => k === 0 || i > todos[k - 1]) && todos.every((i) => list[i]?.type === 'todoItem'), `fv-ee#2: captured to-dos are not under Focus, in order: ${order}`);
      check(at('remember the umbrella') > notes && at('remember the umbrella') < end && list[at('remember the umbrella')]?.type === 'paragraph', `fv-ee#2: the captured note is not under Notes: ${order}`);
      check(!list.slice(end + 1).some((x) => want.some((w) => x.all.includes(w))), `fv-ee#2: something landed below "End of day": ${order}`);
      // Focus's three blank to-dos were filled first: none is left above the captured ones.
      check(!list.slice(focus + 1, todos[0]).some((x) => x.type === 'todoItem' && !x.text), `fv-ee#2: a blank to-do stays above the captured ones: ${order}`);
      await clear();
      await u.shot('fix2c-capture-home');

      // ── fix2c r1-shell-x-apps: "New project" does not tick "Write a document" (only a document does).
      const row = () =>
        s.exec(`const r=[...document.querySelectorAll('.hm-checklist .hm-check')].map(li=>({t:li.querySelector('.hm-row-title')?.textContent.trim(),done:li.classList.contains('is-done')}));return r`);
      const captured = await waitFor(async () => ((await row()).some((r) => /^Add a task or a note/.test(r.t) && r.done) ? row() : null), 8000, 'the capture tick').catch(row);
      check(captured.some((r) => /^Add a task or a note/.test(r.t) && r.done), `Getting started did not tick the capture: ${JSON.stringify(captured)}`);
      const tiled = await s.exec(`const b=[...document.querySelectorAll('.hm-start .hm-start-tile')].find(e=>/New project|^Project$/.test(e.textContent.trim()));if(!b)return false;b.click();return true`);
      check(tiled, 'Home: no "New project" in Start here');
      if (tiled) {
        await waitFor(async () => ((await u.hash()).startsWith('#/page/') ? true : null), 10000, 'the new project').catch(() => undefined);
        await sleep(1500);
        await u.route('#/home');
        await waitHome(s);
        await sleep(1200);
        const rows = await row();
        const doc = rows.find((r) => r.t === 'Write a document');
        check(!!doc && !doc.done, `fix2c: "Write a document" after only "New project": ${JSON.stringify(rows)}`);
        await u.shot('fix2c-project-no-tick');
      }
    }

    // fix1 walk-plain#15: the app gallery draws Markets with the sidebar's line chart, not Investments' candlesticks.
    await u.route('#/lifeapps');
    const glyphs = await waitFor(
      async () => {
        const g = await s.exec(
          `const o={};for(const r of document.querySelectorAll('.la-list-row')){const n=r.querySelector('.la-list-name')?.textContent.trim();if(n)o[n]=(r.querySelector('svg.la-list-glyph')?.getAttribute('class')||'').match(/lucide-[\\w-]+/g)?.filter(c=>c!=='lucide-icon')??[]}` +
            `const side=[...document.querySelectorAll('aside a, aside button')].find(e=>e.textContent.trim()==='Markets');o.sidebar=(side?.querySelector('svg')?.getAttribute('class')||'').match(/lucide-[\\w-]+/g)?.filter(c=>c!=='lucide-icon')??[];return o`,
        );
        return g.Markets && g.Investments ? g : null;
      },
      15000,
      'the app gallery',
    ).catch((e) => ({ err: e.message }));
    const same = (a, b) => !!a?.length && a.join(' ') === b?.join(' ');
    check(!same(glyphs.Markets, glyphs.Investments) && glyphs.Markets?.some((c) => /chart-line/.test(c)), `gallery icons: Markets ${JSON.stringify(glyphs.Markets)}, Investments ${JSON.stringify(glyphs.Investments)}`);
    check(!glyphs.sidebar?.length || same(glyphs.Markets, glyphs.sidebar), `the gallery's Markets icon ${JSON.stringify(glyphs.Markets)} is not the sidebar's ${JSON.stringify(glyphs.sidebar)}`);
    await u.shot('00-gallery');

    // ── fix1 r4: the wizard reads the desktop manifests (keys sorted) the way the browser preview does.
    {
      let share = null;
      let bill = null;
      const money = await walkGuided(s, u, { id: 'money-hq', name: 'Money' }, async (t) => {
        if (t === 'Who shares this budget?') {
          const picked = await pickedCards(s);
          const field = () => s.exec(`const e=[...document.querySelectorAll('.la-wiz input')].find(i=>/^Your share/.test((i.getAttribute('aria-label')||i.labels?.[0]?.textContent||'').trim()));return e?e.value:null`);
          const alone = await field();
          await clickCard(s, 'split %');
          await sleep(400);
          const split = await field();
          await clickCard(s, 'Just me');
          await sleep(400);
          share = { picked, alone, split, back: await field() };
        }
        if (t === 'Which bills do you pay?') {
          await clickCard(s, 'Rent / Mortgage');
          await sleep(500);
          await s.exec(`const b=document.querySelector('.la-wiz button[aria-label="More details"]');b&&b.click()`);
          await sleep(800);
          bill = { crashed: await u.crashed(), schedule: await s.exec(`return document.querySelector('.la-wiz .la-rec')?.innerText.replace(/\\s+/g,' ').trim()||null`) };
          await u.shot('r4-money-bill-details');
        }
      });
      check(!!share && share.picked.some((x) => x.startsWith('Just me')), `Money: "Who shares this budget?" does not start on "Just me": ${JSON.stringify(share)}`);
      check(!!share && share.alone === null && share.back === null, `Money: "Your share" shows for "Just me": ${JSON.stringify(share)}`);
      check(!!share && share.split === '50', `Money: "Your share" for "split %" reads ${JSON.stringify(share?.split)} (want 50)`);
      check(!!bill && !bill.crashed && /Monthly on the 1st/.test(bill.schedule ?? ''), `Money: a bill's "More details": ${JSON.stringify(bill)}`);
      check(/Who shares this budget\?\nJust me\n/.test(money) && /Which bills do you pay\?\nRent \/ Mortgage\n/.test(money), `Money: the Review does not name the answers: ${money.slice(0, 400)}`);
      check(/What gets created\n[^\n]*\b1 reminder\b/.test(money), `Money: the bill's reminder is not counted (Rust did not read its schedule): ${(/What gets created\n[^\n]*/.exec(money) ?? [''])[0]}`);
      check(!/could not be read|RRule|rrule/i.test(money), `Money: the preview warns about a schedule: ${money.slice(0, 400)}`);

      const cards = {};
      let ticker = null;
      let keyNote = null;
      const inv = await walkGuided(s, u, { id: 'portfolio', name: 'Investments' }, async (t) => {
        if (['Pick a target allocation', 'How do you want to rebalance?', 'Market data', 'Benchmark'].includes(t)) cards[t] = await pickedCards(s);
        if (t === 'Watchlist') ticker = await s.exec(`return [...document.querySelectorAll('.la-wiz button')].some(b=>b.textContent.trim()==='Add a ticker')`);
        if (t === 'Market data') {
          // fix2c r1-shell-r4#1: "Add my own keys" says how keys are kept in this workspace (never "stored encrypted" in a
          // plain one), then back to the free prices.
          await clickCard(s, 'Add my own keys');
          keyNote = await waitFor(async () => s.exec(`return document.querySelector('.la-wiz [data-key-note]')?.textContent.trim()||null`), 5000, 'the key note').catch(() => null);
          await u.shot('fix2c-inv-keys');
          await clickCard(s, 'Free prices, no key needed');
          await sleep(300);
        }
      });
      check(
        /^(Obfuscated on this computer, not protected\.|Protected by this computer’s keychain\.) Each key is only ever sent to its own source\.$/.test(keyNote ?? '') && !/stored encrypted/i.test(keyNote ?? ''),
        `Investments: the key note in a plain workspace reads ${JSON.stringify(keyNote)}`,
      );
      // fix2c r1-apps-r4#3: the Review uses the step's words, never "Keyless" or a "(default)" suffix.
      check(/Market data\nFree prices, no key needed\n/.test(inv) && /How do you want to rebalance\?\nHybrid\n/.test(inv) && !/Keyless|\(default\)/.test(inv), `Investments: the Review's market data and rebalance answers: ${(/Market data\n[^\n]*/.exec(inv) ?? [''])[0]} / ${(/rebalance\?\n[^\n]*/.exec(inv) ?? [''])[0]}`);
      const want = { 'Pick a target allocation': 'Three-fund style', 'How do you want to rebalance?': 'Hybrid', 'Market data': 'Free prices', Benchmark: 'Blend of my targets' };
      for (const [t, w] of Object.entries(want)) check((cards[t] ?? []).some((x) => x.includes(w)), `Investments: "${t}" does not start on "${w}": ${JSON.stringify(cards[t])}`);
      check(ticker === true, 'Investments: the watchlist is not named by ticker (no "Add a ticker")');
      check(/Pick a target allocation\nThree-fund style\n/.test(inv) && /Regular contributions\n\$0 · Monthly on the 1st\n/.test(inv) && /How do you want to rebalance\?\nHybrid/.test(inv), `Investments: the Review does not name the answers: ${inv.slice(0, 600)}`);

      let hours = null;
      let google = null;
      const tasks = await walkGuided(s, u, { id: 'life-os', name: 'Tasks' }, async (t) => {
        if (t === 'Your working hours') hours = await s.exec(`return [...document.querySelectorAll('.la-wiz input')].map(e=>(e.getAttribute('aria-label')||e.labels?.[0]?.textContent||'').trim()+'='+e.value)`);
        if (t === 'Show your Google Calendar?') {
          // fix2c r1-shell-r4#2: with no sign-in client yet, the step says what connecting takes in plain words.
          await clickCard(s, 'Show my Google Calendar');
          google = await waitFor(async () => {
            const w = await s.exec(`return document.querySelector('.la-wiz')?.innerText||''`);
            return /sign-in client|Google opens in your browser/.test(w) ? w : null;
          }, 8000, 'the Google note').catch(() => s.exec(`return document.querySelector('.la-wiz')?.innerText||''`));
          await u.shot('fix2c-tasks-google');
          await clickCard(s, 'Not now');
          await sleep(300);
        }
      });
      check(
        (/To connect, you first create a sign-in client in your own Google account\. The next screen shows how\./.test(google ?? '') || /Google opens in your browser/.test(google ?? '')) && !/Google Cloud client|two sentences/.test(google ?? ''),
        `Tasks: the Google Calendar step reads: ${(google ?? '').replace(/\s+/g, ' ').slice(0, 300)}`,
      );
      check(!!hours && hours.some((x) => /^Start=09:00/.test(x)) && hours.some((x) => /^End=17:30/.test(x)), `Tasks: the working hours step does not show its times: ${JSON.stringify(hours)}`);
      check(/Your working hours\n[^\n—]+\n/.test(tasks), `Tasks: the Review does not name the working hours: ${(/Your working hours\n[^\n]*/.exec(tasks) ?? [''])[0]}`);
    }

    const inst = {};
    const ws0 = (await call(s, 'workspace_list', {}))[0].id;
    const sheetsBefore = (await call(s, 'workspace_open', { id: ws0 })).pages.filter((p) => p.kind === 'sheet').length;
    for (const app of APPS) {
      const screens = [];
      try {
        // Studio is set up with "Import a file": the import dialog opens on its hub and no spreadsheet is made.
        // Taxes is set up for "Married filing jointly" (fix1 r4: the hub said Single).
        const choose = { 'spreadsheet-studio': 'Import a file', 'tax-organizer': 'Married filing jointly' }[app.id];
        inst[app.id] = await installViaWizard(s, u, app, failures, choose, screens);
      } catch (e) {
        failures.push(`${app.name}: install failed: ${e.message}`);
        await u.shot(`install-${app.id}-failed`);
      }
      // fix1 walk-plain#2: no wizard opens with an encryption upsell or names a cipher; an unencrypted workspace was
      // the newcomer's choice. Sensitive apps say it once, plainly, on the review step.
      const all = screens.map((x) => x.text).join('\n');
      check(screens.length > 0, `${app.name}: no wizard screen was read`);
      check(!/Turn on encryption\?|XChaCha20|Poly1305|Argon2/.test(all), `${app.name}: the wizard shows an encryption step or a cipher name`);
      if (['money-hq', 'portfolio', 'tax-organizer'].includes(app.id)) {
        check(/turn encryption on any time in Settings, Privacy & security\./.test(all), `${app.name}: the review step does not say where encryption can be turned on`);
      }
      // fix1 r2: "What gets created" counts every kind the preview lists, in words (Rust keys the counts by item kind).
      const counts = screens.map((x) => x.counts).filter(Boolean).pop() ?? '';
      // fix1 r3: the exact lines the browser preview shows too (src/features/lifeapps/engine/manifests.test.ts holds
      // the mock to the same strings), so the two backends cannot drift apart again.
      const want = DESKTOP_COUNTS[app.id]?.();
      check(!want || counts === want, `${app.name}: the "What gets created" counts line reads ${JSON.stringify(counts)} (want ${JSON.stringify(want)})`);
      if (app.id === 'life-os') {
        // fix1 walk-plain#6: the Simple setup says what it builds (an inbox and the Next/Scheduled/Waiting/Someday lists).
        check(/One inbox for everything, then a few lists: Next, Scheduled, Waiting and Someday\./.test(all) && !/Today and Upcoming/.test(all), 'Tasks: the Simple setup card does not describe the lists it builds');
        // fix1 walk-plain#8: the rituals carry Tasks' own names, in the order the preview lists them.
        const rituals = screens.find((x) => x.rituals.length)?.rituals ?? [];
        check(rituals.join('|') === 'Daily planning|Shutdown|Weekly review|Monthly reset', `Tasks: ritual names ${JSON.stringify(rituals)}`);
      }
      if (app.id === 'spreadsheet-studio') {
        // fix1 walk-enc#1: the default card is picked and in view when the step opens.
        const first = screens.find((x) => x.picked);
        check(!!first && /^Blank/.test(first.picked) && first.pickedVisible === true, `Studio: the default card is not shown picked: ${JSON.stringify(first && { picked: first.picked, visible: first.pickedVisible })}`);
      }
      // fix1 walk-enc#20(f): app headers carry no icon beside the title, like Money, Investments and Taxes.
      check(!(await s.exec(`return !!document.querySelector('.la-hero-glyph, main .la-hero [data-app-tile]')`)), `${app.name}: the hub header shows an icon beside its title`);
      check(!(await u.crashed()), `${app.name}: the hub crashed after setup`);
      const main = await mainText(s);
      check(!/is missing|are missing|not found|Bring it back|Something went wrong/.test(main), `${app.name}: the hub says something is missing: ${main.slice(0, 160)}`);
      if (app.id === 'spreadsheet-studio' && inst[app.id]) {
        await u.waitText('Drop a file here or click to choose', 8000).catch(() => failures.push('Studio: "Import a file" did not open the import dialog'));
        await u.shot('01-studio-import');
        await s.keys('\uE00C');
        await sleep(500);
        const sheetsAfter = (await call(s, 'workspace_open', { id: ws0 })).pages.filter((p) => p.kind === 'sheet').length;
        check(sheetsAfter === sheetsBefore, `Studio: "Import a file" made ${sheetsAfter - sheetsBefore} spreadsheet(s)`);
      }
      if (app.id === 'tax-organizer' && inst[app.id]) {
        // fix1 r4: the preview's Documents figure is the checklist it counts, and no warning is both due and passed.
        const review = screens.filter((x) => /Document checklist/.test(x.text)).pop()?.text ?? '';
        const docs = /Documents\n0 of (\d+)/.exec(review)?.[1];
        const badge = /Document checklist\n×(\d+)/.exec(review)?.[1] ?? (/Document checklist\n/.test(review) ? '1' : null);
        check(!!docs && docs === badge, `Taxes: the preview says "Documents 0 of ${docs}" beside "Document checklist ×${badge}"`);
        check(!/is due in [^\n]*(has passed|passed)/.test(all), `Taxes: a warning says a date is due and passed: ${(/[^\n]*is due in[^\n]*/.exec(all) ?? [''])[0]}`);
        const hub = await waitFor(async () => {
          const t = await mainText(s);
          return /2026 · /.test(t) ? t : null;
        }, 15000, 'the Taxes hub subtitle').catch(() => '');
        check(/· Married filing jointly ·/.test(hub), `Taxes: the hub does not say "Married filing jointly": ${(/\d{4} · [^\n]*/.exec(hub) ?? [hub.slice(0, 120)])[0]}`);
      }
      await u.shot(`01-${app.id}`);
    }

    // fix1 r4: a typo of an app's name finds it in the palette, as for any page.
    for (const [q, want] of [['taxs', 'Taxes'], ['mony', 'Money'], ['txaes', 'Taxes']]) {
      const titles = await paletteTitles(s, q).catch((e) => [`(${e.message})`]);
      check(titles.includes(want), `Palette: "${q}" does not find ${want}: ${JSON.stringify(titles.slice(0, 8))}`);
    }

    // ── Tasks
    if (inst['life-os']) {
      const id = inst['life-os'].id;
      await u.route(`#/app/${id}/tasks`);
      await waitField(s, 'Add a task');
      await u.fill('Add a task', 'Call the bank');
      await s.keys('\uE007');
      await u.waitText('Call the bank', 10000).catch(() => failures.push('Tasks: a quick-added task did not appear in the Inbox'));
      await u.fill('Add a task', 'Pay rent today');
      await s.keys('\uE007');
      await u.waitText('Pay rent', 10000).catch(() => failures.push('Tasks: "Pay rent today" did not appear in Scheduled'));
      await u.fill('Add a task', 'Renew passport today');
      await s.keys('\uE007');
      await u.waitText('Renew passport', 10000).catch(() => failures.push('Tasks: "Renew passport today" did not appear'));
      await u.shot('10-tasks');
      // Complete it from the hub: the backend fills Done and Completed at.
      const clicked = await s.exec(`const b=document.querySelector('[aria-label="Complete “Pay rent”"]');if(!b)return false;b.click();return true`);
      check(clicked, 'Tasks: no complete button for "Pay rent"');
      const { byRole } = await appDatabases(s, id);
      const tasks = byRole('task.status');
      check(!!tasks, 'Tasks: no database carries the task.status role');
      if (tasks) {
        const R = tasks.database.roles;
        const done = await waitFor(
          async () => {
            const r = (await rowsOf(s, tasks.database.id)).find((x) => textOf(x.values[R['task.title']]) === 'Pay rent');
            return r && r.values[R['task.done']]?.v === true && r.values[R['task.completed']]?.v ? r : null;
          },
          15000,
          'Done / Completed at on the completed task',
        ).catch((e) => failures.push(`Tasks: ${e.message}`));
        check(!!done, 'Tasks: completing a task did not keep Done in step');
        // A recurring task: completing it spawns the next occurrence, due on the next day.
        const today = localDay();
        const created = await call(s, 'db_row_create', {
          databaseId: tasks.database.id,
          values: {
            [R['task.title']]: { t: 'text', v: [{ text: 'Water the plants' }] },
            [R['task.status']]: { t: 'status', v: 'next' },
            [R['task.due']]: { t: 'date', v: { start: today, time: false } },
            [R['task.recurrence']]: { t: 'recurrence', v: { rrule: 'FREQ=DAILY', dtstart: today, mode: 'schedule' } },
          },
        });
        await call(s, 'db_rows_update', { updates: [{ id: created.id, values: { [R['task.status']]: { t: 'status', v: 'done' } } }] });
        const tomorrow = new Date(`${today}T12:00:00`);
        tomorrow.setDate(tomorrow.getDate() + 1);
        await waitFor(
          async () => {
            const rows = (await rowsOf(s, tasks.database.id)).filter((x) => textOf(x.values[R['task.title']]) === 'Water the plants');
            const next = rows.find((x) => x.id !== created.id);
            return next && next.values[R['task.due']]?.v?.start?.slice(0, 10) === localDay(tomorrow) && next.values[R['task.status']]?.v === 'next' ? next : null;
          },
          15000,
          'the next occurrence of a recurring task',
        ).catch((e) => failures.push(`Tasks: ${e.message}`));
        // Reopening the completed one takes the new occurrence back (to the Trash) and gives the rule back.
        await call(s, 'db_rows_update', { updates: [{ id: created.id, values: { [R['task.status']]: { t: 'status', v: 'next' } } }] });
        await waitFor(
          async () => {
            const rows = (await rowsOf(s, tasks.database.id)).filter((x) => textOf(x.values[R['task.title']]) === 'Water the plants');
            const orig = rows.find((x) => x.id === created.id);
            return rows.length === 1 && orig?.values[R['task.recurrence']]?.v?.rrule === 'FREQ=DAILY' && !orig.values[R['task.completed']] ? true : null;
          },
          15000,
          'one open "Water the plants" that repeats again after reopening it',
        ).catch((e) => failures.push(`Tasks: ${e.message}`));
        // Ticking the Done checkbox in the database completes the task (and the backend keeps it that way).
        const boxed = await call(s, 'db_row_create', {
          databaseId: tasks.database.id,
          values: { [R['task.title']]: { t: 'text', v: [{ text: 'Return the library book' }] }, [R['task.status']]: { t: 'status', v: 'next' } },
        });
        await sleep(600);
        await call(s, 'db_rows_update', { updates: [{ id: boxed.id, values: { [R['task.done']]: { t: 'check', v: true } } }] });
        await waitFor(
          async () => {
            const r = (await rowsOf(s, tasks.database.id)).find((x) => x.id === boxed.id);
            return r?.values[R['task.status']]?.v === 'done' && r.values[R['task.done']]?.v === true && r.values[R['task.completed']]?.v ? true : null;
          },
          15000,
          'the status to follow the Done checkbox',
        ).catch((e) => failures.push(`Tasks: ${e.message}`));
        await sleep(1500);
        const still = (await rowsOf(s, tasks.database.id)).find((x) => x.id === boxed.id);
        check(still?.values[R['task.done']]?.v === true && still?.values[R['task.status']]?.v === 'done', 'Tasks: the Done checkbox was undone');
        const m = await call(s, 'lifeapp_metrics', { instanceId: id, names: ['task_count', 'done_count'] });
        check(Number(m.task_count?.value) >= 4, `Tasks: task_count is ${m.task_count?.value}`);
        check(Number(m.done_count?.value) >= 2, `Tasks: done_count is ${m.done_count?.value}`);
      }
      // Lists
      await u.route(`#/app/${id}/lists`);
      await waitField(s, 'New list').catch(() => failures.push('Tasks: the Lists tab has no "New list" field'));
      await u.fill('New list', 'Plan the move');
      await s.keys('\uE007');
      await waitFor(
        () => s.exec(`return [...document.querySelectorAll('.lo-project')].some(c=>c.textContent.includes('Plan the move'))||null`),
        10000,
        'the new list card',
      ).catch(() => failures.push('Tasks: a new list did not appear'));
      check(await u.has('Lists'), 'Tasks: the tab is not called Lists');
      await u.shot('11-lists');
      // Home: today's tasks show in To do, and plain text in the capture field becomes a task in Tasks.
      await u.route('#/');
      await u.waitText('Renew passport', 15000).catch(() => failures.push("Home: today's task does not show in To do"));
      const homeField = await u.fill('Add a task', 'Buy stamps').then(() => true).catch(() => false);
      check(homeField, 'Home: the capture field does not offer "Add a task" with Tasks installed');
      if (homeField) {
        await s.keys('\uE007');
        await u.waitText('Added to Tasks', 10000).catch(() => failures.push('Home: capture did not add a task'));
        const { byRole: br } = await appDatabases(s, id);
        const tdb = br('task.status');
        const R = tdb?.database.roles ?? {};
        await waitFor(
          async () => ((await rowsOf(s, tdb.database.id)).some((x) => textOf(x.values[R['task.title']]) === 'Buy stamps') ? true : null),
          10000,
          'the captured task in Tasks',
        ).catch((e) => failures.push(`Home: ${e.message}`));
        // The "t " prefix with a date.
        await u.fill('Add a task', 't call mum tomorrow');
        await s.keys('\uE007');
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        await waitFor(
          async () => ((await rowsOf(s, tdb.database.id)).some((x) => /call mum/i.test(textOf(x.values[R['task.title']])) && x.values[R['task.due']]?.v?.start?.slice(0, 10) === localDay(tomorrow)) ? true : null),
          10000,
          '"t call mum tomorrow" as a task due tomorrow',
        ).catch((e) => failures.push(`Home: ${e.message}`));
        // fix2c fv-ee#5: a day and month that passed yesterday is yesterday (overdue), never the same day next year.
        const yest = new Date();
        yest.setDate(yest.getDate() - 1);
        const want = yest.getFullYear() === new Date().getFullYear() ? localDay(yest) : `${new Date().getFullYear()}-${localDay(yest).slice(5)}`;
        await u.fill('Add a task', `t water the ferns ${yest.toLocaleString('en-US', { month: 'short' })} ${yest.getDate()}`);
        await s.keys('');
        const ferns = await waitFor(
          async () => (await rowsOf(s, tdb.database.id)).find((x) => /water the ferns/i.test(textOf(x.values[R['task.title']])))?.values[R['task.due']]?.v?.start?.slice(0, 10) ?? null,
          10000,
          '"t water the ferns <yesterday>"',
        ).catch((e) => e.message);
        check(ferns === want, `Home: "t water the ferns <yesterday>" is due ${ferns} (want ${want})`);
      }
      await u.shot('12-home-tasks');
      // Tune-up: a new area becomes a row of Areas.
      const areasDb = (await appDatabases(s, id)).byRole('area.name');
      const answers = { areas: ['work', 'health', 'home', 'learning'] };
      const prev = await call(s, 'lifeapp_tuneup_preview', { instanceId: id, answers });
      check(prev.add.some((a) => /learning/i.test(a.key + a.title)), `Tune-up: adding an area does not add it: ${JSON.stringify(prev.add.map((a) => a.key))}`);
      const tj = await ipc(s, 'lifeapp_tuneup_apply', { instanceId: id, answers, acceptConflicts: [], onEvent: '__CHANNEL__:4250' });
      check(!tj.err, `Tune-up apply failed: ${JSON.stringify(tj.err)}`);
      if (areasDb) {
        const A = areasDb.database.roles;
        await settle(async () => ((await rowsOf(s, areasDb.database.id)).some((x) => /learning/i.test(textOf(x.values[A['area.name']]))) ? true : null), 20000, 'Tune-up: the new area in Areas', failures);
      }
      // A deleted task list: the hub says so and "Bring it back" (tune-up) restores it with its tasks.
      const tdb2 = (await appDatabases(s, id)).byRole('task.status');
      if (tdb2) {
        await call(s, 'page_delete', { ids: [tdb2.database.id] });
        const pv = await call(s, 'lifeapp_tuneup_preview', { instanceId: id, answers: {} });
        check(pv.add.some((a) => a.key === 'tasks'), `Tune-up preview does not bring back the deleted task list: ${JSON.stringify(pv.add.map((a) => a.key))}`);
        await u.route(`#/app/${id}/tasks`);
        await u.waitText('Your task list is missing', 15000).catch(() => failures.push('Tasks: no "missing" message for a deleted task list'));
        await u.shot('13-tasks-missing');
        const opened = await clickExact(s, 'Bring it back');
        check(opened, 'Tasks: no "Bring it back" button');
        if (opened) {
          let applied = false;
          for (let i = 0; i < 25 && !applied; i++) {
            await sleep(450);
            if (await clickExact(s, 'Apply tune-up', '.la-wiz')) applied = true;
            else await clickExact(s, 'Continue', '.la-wiz');
          }
          check(applied, 'Tasks: the tune-up never offered "Apply tune-up"');
          await u.waitText('Tasks is tuned up', 30000).catch(() => failures.push('Tasks: the tune-up did not finish'));
          // fix2c fv-ee#8: the done screen says what the tune-up did, one row each, all ticked (no bare "Comparing").
          const rows = await s.exec(`return [...document.querySelectorAll('.la-wiz .la-build-row')].map(r=>({t:r.innerText.replace(/\\s+/g,' ').trim(),live:r.classList.contains('is-live')}))`);
          const labels = rows.map((r) => r.t);
          check(
            labels.some((t) => /^Added .*\bTasks\b/.test(t)) && !labels.includes('Comparing') && new Set(labels).size === labels.length && !rows.some((r) => r.live),
            `Tasks: the "Bring it back" done screen rows: ${JSON.stringify(rows)}`,
          );
          await clickExact(s, 'Close', '.la-wiz');
          const [meta] = await call(s, 'page_get_meta', { ids: [tdb2.database.id] });
          check(meta && !meta.deletedAt, 'Tasks: the task list is still in the Trash after the tune-up');
          await u.route(`#/app/${id}/tasks`);
          await u.click('Inbox', { ms: 2000 }).catch(() => undefined);
          await u.waitText('Call the bank', 15000).catch(() => failures.push('Tasks: the restored task list lost its tasks'));
          await u.shot('14-tasks-restored');
        }
      }
    }

    // ── Habits
    if (inst.habits) {
      const id = inst.habits.id;
      await u.route(`#/app/${id}/checkin`);
      await sleep(1500);
      const habitName = 'Walk 8k steps';
      const checked = await waitFor(
        () => s.exec(`const b=document.querySelector('[aria-label="Check in ${habitName}"]');if(!b)return null;b.click();return true`),
        10000,
        'the starter habit on Check-in',
      ).catch((e) => failures.push(`Habits: ${e.message}`));
      if (checked) await u.waitText('1 of 1 done today', 10000).catch(() => failures.push('Habits: checking in did not count'));
      await u.shot('20-habits-checkin');
      const { byRole } = await appDatabases(s, id);
      const habits = byRole('habit.name');
      check(!!habits && !!byRole('log.date'), 'Habits: the databases do not carry habit.* / log.* roles');
      if (habits && checked) {
        const R = habits.database.roles;
        await waitFor(
          async () => {
            const r = (await rowsOf(s, habits.database.id)).find((x) => textOf(x.values[R['habit.name']]) === habitName);
            return r && Number(r.values[R['habit.streak']]?.v?.value) === 1 ? r : null;
          },
          15000,
          'the Current streak column to read 1',
        ).catch((e) => failures.push(`Habits: ${e.message}`));
      }
      await u.route(`#/app/${id}/habits`);
      await waitField(s, 'New habit').catch(() => failures.push('Habits: no "New habit" field'));
      await u.fill('New habit', 'Read 10 pages');
      await s.keys('\uE007');
      await waitFor(
        () => s.exec(`return [...document.querySelectorAll('.hb-card')].some(c=>c.textContent.includes('Read 10 pages'))||null`),
        10000,
        'the new habit card',
      ).catch(() => failures.push('Habits: a new habit did not appear in the Habits tab'));
      await u.shot('21-habits');
    }

    // ── Spreadsheet Studio
    if (inst['spreadsheet-studio']) {
      const id = inst['spreadsheet-studio'].id;
      const m = await call(s, 'lifeapp_manifest', { id: 'spreadsheet-studio' });
      const templates = m.steps.find((x) => x.id === 'intent').options.filter((o) => o.value !== 'import');
      for (const t of templates) {
        await u.route(`#/app/${id}`);
        await u.waitText('Start from a template', 15000);
        await sleep(400);
        const ok = await s.exec(
          `const b=[...document.querySelectorAll('.st-tpl')].find(e=>e.textContent.includes(arguments[0]));if(!b)return false;b.click();return true`,
          [t.label],
        );
        if (!ok) {
          failures.push(`Studio: no template card "${t.label}"`);
          continue;
        }
        const pageId = await waitFor(
          async () => {
            const h = await u.hash();
            const mm = /^#\/(?:page|sheet)\/([^/]+)/.exec(h);
            return mm ? decodeURIComponent(mm[1]) : null;
          },
          20000,
          `the "${t.label}" spreadsheet`,
        ).catch((e) => {
          failures.push(`Studio: ${e.message}`);
          return null;
        });
        if (!pageId) continue;
        const wb = await call(s, 'sheet_workbook_get', { id: pageId });
        let numbers = 0;
        const errors = [];
        for (const sh of wb.sheets) {
          const r = await call(s, 'sheet_get_range', { sheetId: sh.id, rect: { r0: 0, c0: 0, r1: 60, c1: 12 } });
          r.cells.d.forEach((d, i) => {
            if (/^#[A-Z/0!?]+/.test(d)) errors.push(`${sh.name}!R${r.cells.r[i] + 1}C${r.cells.c[i] + 1}=${d}`);
            if (r.cells.f[i] && /\d/.test(d)) numbers += 1;
          });
        }
        check(numbers > 0, `Studio: "${t.label}" has no computed value`);
        check(!errors.length, `Studio: "${t.label}" shows errors: ${errors.slice(0, 4).join(', ')}`);
      }
      await u.shot('30-studio-sheet');
      // A second click makes a second spreadsheet.
      const again = await call(s, 'lifeapp_add_workbook', { instanceId: id, intent: 'loan' });
      check(/Loan calculator \d/.test(again.title), `Studio: a second loan calculator is called "${again.title}"`);
      // fix2c r1-shell-x-apps: the palette calls a spreadsheet a "Spreadsheet" (the 1.0 word), not "Sheet".
      {
        await s.exec(`document.activeElement?.blur?.()`);
        await s.chord([''], 'k');
        await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette');
        await s.type(await s.find('.cmdk-input'), again.title);
        const hit = await waitFor(
          async () =>
            s.exec(
              `const i=[...document.querySelectorAll('.cmdk-item')].find(i=>(i.querySelector('.cmdk-title')?.innerText||'').trim()===arguments[0]);return i?{hint:i.querySelector('.cmdk-hint')?.textContent.trim()??null}:null`,
              [again.title],
            ),
          6000,
          `"${again.title}" in the palette`,
        ).catch(() => null);
        check(hit?.hint === 'Spreadsheet', `Palette: "${again.title}" is hinted ${JSON.stringify(hit?.hint)} (want "Spreadsheet")`);
        for (let i = 0; i < 2 && (await s.exec(`return !!document.querySelector('.cmdk-input')`)); i++) {
          await s.keys('');
          await sleep(300);
        }
      }
      const wc = await call(s, 'lifeapp_metrics', { instanceId: id, names: ['workbook_count'] });
      check(Number(wc.workbook_count?.value) >= templates.length + 1, `Studio: workbook_count is ${wc.workbook_count?.value}`);
      await u.route(`#/app/${id}`);
      await u.waitText('Recent spreadsheets', 10000).catch(() => failures.push('Studio: no recent spreadsheets'));
      await u.shot('31-studio');
    }

    // ── Money: account balances are calculated columns kept current by the backend
    if (inst['money-hq']) {
      const { byRole } = await appDatabases(s, inst['money-hq'].id);
      const accts = byRole('acct.balance');
      const txns = byRole('txn.amount');
      check(!!accts && !!txns, 'Money: the accounts / transactions databases lack their roles');
      if (accts && txns) {
        const A = accts.database.roles;
        const T = txns.database.roles;
        const cur = 'USD';
        const acct = await call(s, 'db_row_create', {
          databaseId: accts.database.id,
          values: {
            [accts.database.primaryPropId]: { t: 'text', v: [{ text: 'Everyday checking' }] },
            [A['acct.type']]: { t: 'select', v: 'checking' },
            [A['acct.opening']]: { t: 'money', v: '100', cur },
            [A['acct.on_budget']]: { t: 'check', v: true },
          },
        });
        await call(s, 'db_row_create', {
          databaseId: txns.database.id,
          values: {
            [T['txn.raw']]: { t: 'text', v: [{ text: 'Groceries' }] },
            [T['txn.date']]: { t: 'date', v: { start: localDay(), time: false } },
            [T['txn.amount']]: { t: 'money', v: '-30', cur },
            [T['txn.account']]: { t: 'relation', v: [acct.id] },
            [T['txn.cleared']]: { t: 'status', v: 'cleared' },
          },
        });
        await waitFor(
          async () => {
            const r = (await rowsOf(s, accts.database.id)).find((x) => x.id === acct.id);
            const bal = Number(r?.values[A['acct.balance']]?.v?.value);
            const clr = Number(r?.values[A['acct.cleared']]?.v?.value);
            return bal === 70 && clr === 70 ? true : null;
          },
          15000,
          'Balance and Cleared balance of 70',
        ).catch((e) => failures.push(`Money: ${e.message}`));
        // A budget line shows the month's activity and what is left; a recurring bill shows its next date.
        const cats = byRole('cat.group');
        const budgets = byRole('budget.available');
        const recurring = byRole('rec.next');
        const cat = cats && (await rowsOf(s, cats.database.id)).find((r) => r.values[cats.database.roles['cat.group']]?.v !== 'income');
        if (cat && budgets) {
          const B = budgets.database.roles;
          const month = localDay().slice(0, 7);
          const line = await call(s, 'db_row_create', {
            databaseId: budgets.database.id,
            values: {
              [B['budget.month']]: { t: 'text', v: [{ text: month }] },
              [B['budget.category']]: { t: 'relation', v: [cat.id] },
              [B['budget.assigned']]: { t: 'money', v: '200', cur },
            },
          });
          await call(s, 'db_row_create', {
            databaseId: txns.database.id,
            values: {
              [T['txn.raw']]: { t: 'text', v: [{ text: 'Corner shop' }] },
              [T['txn.date']]: { t: 'date', v: { start: localDay(), time: false } },
              [T['txn.amount']]: { t: 'money', v: '-45', cur },
              [T['txn.account']]: { t: 'relation', v: [acct.id] },
              [T['txn.category']]: { t: 'relation', v: [cat.id] },
            },
          });
          await waitFor(
            async () => {
              const r = (await rowsOf(s, budgets.database.id)).find((x) => x.id === line.id);
              return Number(r?.values[B['budget.activity']]?.v?.value) === -45 && Number(r?.values[B['budget.available']]?.v?.value) === 155 ? true : null;
            },
            15000,
            'a budget line with Activity −45 and Available 155',
          ).catch((e) => failures.push(`Money: ${e.message}`));
        } else failures.push('Money: no category or budgets database to check budget lines');
        if (recurring) {
          const Rr = recurring.database.roles;
          const bill = await call(s, 'db_row_create', {
            databaseId: recurring.database.id,
            values: {
              [recurring.database.primaryPropId]: { t: 'text', v: [{ text: 'Phone' }] },
              [Rr['rec.amount']]: { t: 'money', v: '-60', cur },
              [Rr['rec.schedule']]: { t: 'recurrence', v: { rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', dtstart: '2026-01-01', mode: 'schedule' } },
            },
          });
          await waitFor(
            async () => {
              const r = (await rowsOf(s, recurring.database.id)).find((x) => x.id === bill.id);
              const next = r?.values[Rr['rec.next']]?.v?.value;
              return typeof next === 'string' && next.endsWith('-01') && next >= localDay() ? true : null;
            },
            15000,
            'the Next date of a recurring bill',
          ).catch((e) => failures.push(`Money: ${e.message}`));
        }
      }
    }

    // ── Money, Investments, Taxes: the hubs open with their content
    for (const [appId, want] of [
      ['money-hq', 'Money'],
      ['portfolio', 'Investments'],
      ['tax-organizer', 'Taxes'],
    ]) {
      if (!inst[appId]) continue;
      await u.route(`#/app/${inst[appId].id}`);
      await sleep(2500);
      check(!(await u.crashed()), `${want}: hub crashed`);
      // The content area, not the sidebar (which always lists the names).
      const main = await mainText(s);
      check(main.includes(want), `${want}: the hub does not show its name`);
      check(main.replace(/\s+/g, ' ').length > 200, `${want}: the hub shows almost nothing: ${main.slice(0, 120)}`);
      check(!/is missing|are missing|not found|Something went wrong/.test(main), `${want}: the hub reports a problem: ${main.slice(0, 160)}`);
      await u.shot(`40-${appId}`);
    }

    // ── Sidebar: one row per app with the 1.0 names
    const side = await s.exec(`const n=document.querySelector('nav, aside, [role=navigation]');return n?n.innerText:''`);
    for (const nm of ['Tasks', 'Habits', 'Money', 'Investments', 'Taxes', 'Spreadsheet Studio', 'Markets']) check(side.includes(nm), `Sidebar: no "${nm}"`);
    for (const old of ['Life OS', 'Money HQ', 'Tax Organizer', 'Tax Year']) check(!side.includes(old), `Sidebar still says "${old}"`);

    // ── One instance per app; an app inside a project
    const ws = (await call(s, 'workspace_list', {}))[0].id;
    const dup = await ipc(s, 'lifeapp_install', { appId: 'habits', answers: {}, mode: 'quick', disabledKeys: [], workspaceId: ws, sampleData: false, onEvent: '__CHANNEL__:4242' });
    check(dup.err?.code === 'CONFLICT', `a second Habits was not refused: ${JSON.stringify(dup)}`);
    if (inst['spreadsheet-studio']) {
      const project = await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Move to Lisbon', flags: { project: true } });
      await call(s, 'lifeapp_detach', { instanceId: inst['spreadsheet-studio'].id });
      const job = await ipc(s, 'lifeapp_install', { appId: 'spreadsheet-studio', answers: { intent: 'loan' }, mode: 'quick', disabledKeys: [], workspaceId: ws, sampleData: false, parentId: project.meta.id, onEvent: '__CHANNEL__:4243' });
      check(!job.err, `install inside a project failed: ${JSON.stringify(job.err)}`);
      const inside = await waitFor(
        async () => (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((x) => x.appId === 'spreadsheet-studio' && !x.detached) ?? null,
        30000,
        'Spreadsheet Studio inside the project',
      ).catch((e) => failures.push(e.message));
      if (inside) {
        const [root] = await call(s, 'page_get_meta', { ids: [inside.rootPageId] });
        check(root.parentId === project.meta.id, 'the hub was not created inside the project');
        const sheet = await call(s, 'lifeapp_add_workbook', { instanceId: inside.id, intent: 'budget' });
        check(sheet.parentId === project.meta.id, 'a Studio spreadsheet of a hub in a project does not land in the project');
        // The spreadsheet picked at setup is an ordinary spreadsheet next to the hub, like a template card's. The
        // instance is listed as soon as the app is built; its spreadsheet is the install job's last step, so wait for it.
        const first = await waitFor(
          async () => (await call(s, 'workspace_open', { id: ws })).pages.find((p) => p.kind === 'sheet' && p.title === 'Loan calculator' && p.parentId === project.meta.id) ?? null,
          15000,
          'the spreadsheet picked at setup',
        ).catch(() => null);
        check(!!first, 'Studio: the spreadsheet picked at setup is not next to the hub');
        check(first && !first.appInstanceId, 'Studio: the spreadsheet picked at setup belongs to the app (it would not list on its own)');
      }
    }
    // A parent that does not exist, or is in the Trash, is refused (the job fails; no app is set up).
    if (inst.habits) {
      await call(s, 'lifeapp_detach', { instanceId: inst.habits.id });
      const trashed = await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Old plans' });
      await call(s, 'page_delete', { ids: [trashed.meta.id] });
      for (const [what, parentId] of [
        ['a missing parent', 'no-such-page-0000'],
        ['a trashed parent', trashed.meta.id],
      ]) {
        const bad = await ipc(s, 'lifeapp_install', { appId: 'habits', answers: {}, mode: 'quick', disabledKeys: [], workspaceId: ws, sampleData: false, parentId, onEvent: '__CHANNEL__:4244' });
        await sleep(4000);
        const made = (await call(s, 'lifeapp_instances', { workspaceId: ws })).some((x) => x.appId === 'habits' && !x.detached);
        check(!!bad.err || !made, `install accepted ${what}`);
      }
    }

    // ── Markets: real symbols; prices or a clear message within seconds
    await u.route('#/markets');
    await sleep(14000);
    const mk = await s.exec(
      `const strip=document.querySelector('.mk-indices');return {text:document.body.innerText,skeletons:strip?strip.querySelectorAll('.emp-skeleton,[class*=skeleton]').length:-1,tickers:[...document.querySelectorAll('.mk-tile-ticker')].map(e=>e.textContent)}`,
    );
    check(!/EMP500|EMPX|US 500/.test(mk.text), 'Markets shows demo tickers on desktop');
    check(mk.tickers.includes('SPY'), `Markets: the strip is ${JSON.stringify(mk.tickers)}`);
    const priced = /\d/.test(mk.text.split('Watchlists')[0] ?? '');
    const said = /Prices aren.t available right now|Offline mode is on/.test(mk.text);
    check(said || (priced && mk.skeletons === 0), `Markets: neither prices nor a message after 14 s (skeletons: ${mk.skeletons})`);
    check(mk.skeletons === 0, `Markets: ${mk.skeletons} placeholders still showing after 14 s`);
    await u.shot('50-markets');

    const errs = (await u.errors()).filter((e) => !/ResizeObserver/.test(e));
    if (errs.length) failures.push(...errs.slice(0, 10).map((e) => `console: ${e}`));
  } catch (e) {
    failures.push(`threw: ${e.message}`);
    await u.shot('zz-error').catch(() => undefined);
  } finally {
    await endSession(s);
  }

  // ── After a restart: the same data home, everything still there.
  const s2 = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1, dataHome: s.dataHome });
  const u2 = ui(s2, { shotsDir: shots, prefix: `${name}-restart` });
  try {
    await waitBoot(s2, u2);
    const ws = (await call(s2, 'workspace_list', {}))[0].id;
    const opened = await call(s2, 'workspace_open', { id: ws });
    const tasksApp = opened.lifeapps.find((x) => x.appId === 'life-os' && !x.detached);
    check(!!tasksApp, 'Restart: Tasks is no longer installed');
    if (tasksApp) {
      await u2.route(`#/app/${tasksApp.id}/tasks`);
      await u2.click('Inbox', { ms: 5000 }).catch(() => undefined);
      await u2.waitText('Call the bank', 20000).catch(() => failures.push('Restart: the task "Call the bank" is gone'));
    }
    check(opened.pages.some((p) => p.kind === 'sheet' && p.title === 'Loan calculator'), 'Restart: the Studio spreadsheets are gone');
    await u2.shot('60-restart');
  } catch (e) {
    failures.push(`restart: ${e.message}`);
  } finally {
    await endSession(s2);
  }

  failures.push(...(await resumedHome(shots)));
  failures.push(...(await truthfulResume(shots)));

  // ── Optional: a workspace written by Ultranote 0.3.0 is upgraded when the vault opens.
  if (process.env.E2E_OLD_HOME) failures.push(...(await oldVault(process.env.E2E_OLD_HOME, shots)));
  return failures;
}

/**
 * fix1 e2e-a#6: an interrupted encrypted first run (Tasks and Habits picked, quit on "Save your recovery key") finishes
 * its setup on Home after the unlock. Home may only mark itself settled once the apps it shows are in: from then on
 * To do and the habits line stay and the Recent heading does not move for 4 s.
 */
async function resumedHome(shots) {
  const failures = [];
  const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';
  let s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1 });
  const home = s.dataHome;
  let u = ui(s, { shotsDir: shots, prefix: `${name}-resume` });
  try {
    await waitBoot(s, u);
    await u.waitText('Welcome to Ultranote', 20000);
    await u.fill('Your first name', 'Kai');
    for (const card of ['Tasks', 'Habits']) {
      await s.exec(`[...document.querySelectorAll('.onb-cards [role=checkbox]')].find(e=>e.querySelector('.emp-choice-title')?.textContent.trim()===arguments[0]).click()`, [card]);
    }
    await u.click('Continue');
    await u.click('Lock with a password');
    await u.fill('Password', PASSWORD);
    await u.fill('Confirm password', PASSWORD);
    await sleep(1200);
    await u.click('Continue', { within: '.onb-foot' });
    await u.waitText('Save your recovery key', 30000);
    await sleep(1500);
  } catch (e) {
    failures.push(`resume: first run: ${e.message}`);
  } finally {
    await endSession(s);
  }
  if (failures.length) return failures;
  s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1, dataHome: home });
  u = ui(s, { shotsDir: shots, prefix: `${name}-resume` });
  try {
    await waitBoot(s, u);
    await u.waitText('Enter your password to unlock', 20000);
    await u.fill('Password', PASSWORD);
    await s.keys('\uE007');
    await waitHome(s, 20000);
    const snap = () =>
      s.exec(
        `const p=document.querySelector('.hm-page');const t=p?p.innerText:'';` +
          `const r=[...document.querySelectorAll('.hm-section-title')].find(e=>e.textContent.trim()==='Recent');` +
          `return {todo:/To do/.test(t),habits:/Habits · \\d+ of \\d+ done/.test(t),recent:r?Math.round(r.getBoundingClientRect().top):null}`,
      );
    const first = await snap();
    await u.shot('80-resumed-home');
    if (!first.todo) failures.push('resume: Home settled before To do was in');
    if (!first.habits) failures.push('resume: Home settled before the habits line was in');
    const t0 = Date.now();
    while (Date.now() - t0 < 4000) {
      const now = await snap();
      if (JSON.stringify(now) !== JSON.stringify(first)) {
        failures.push(`resume: Home changed ${Date.now() - t0} ms after it settled: ${JSON.stringify(first)} → ${JSON.stringify(now)}`);
        await u.shot('81-resumed-home-moved');
        break;
      }
      await sleep(100);
    }
  } catch (e) {
    failures.push(`resume: ${e.message}`);
  } finally {
    await endSession(s);
  }
  return failures;
}

/**
 * r3-x-resume: a first run cut short builds the rest on the next launch, and Home's progress says what really exists.
 * First run built Habits and Money; Habits was removed since; the saved plan still lists Investments, Taxes, Spreadsheet
 * Studio and Tasks (as if Ultranote quit before building them). On relaunch "Setting up your apps" shows Money as done
 * and builds the rest, never lists Habits (not "done", and not built again), and "Your apps are ready" leaves it out.
 */
async function truthfulResume(shots) {
  const failures = [];
  let s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1 });
  const home = s.dataHome;
  let u = ui(s, { shotsDir: shots, prefix: `${name}-resume-truth` });
  let ws = null;
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { name: 'Ana', apps: ['Habits', 'Money'], tasks: false });
    ws = (await ipc(s, 'workspace_list', {})).ok?.[0]?.id ?? null;
    const insts = (await ipc(s, 'lifeapp_instances', { workspaceId: ws })).ok ?? [];
    const plan = (await ipc(s, 'kv_get', { ns: 'ui.onboarding', key: 'plan' })).ok;
    const habits = insts.find((i) => i.appId === 'habits');
    if (!plan || !habits) throw new Error(`first run left the plan ${JSON.stringify(plan)} and apps ${JSON.stringify(insts.map((i) => i.appId))}`);
    const off = await ipc(s, 'lifeapp_uninstall', { instanceId: habits.id, keepContent: false });
    if (off.err) throw new Error(`removing Habits: ${off.err.message}`);
    // Several apps still to build, so Home shows its progress rows for a while before "Your apps are ready".
    const set = await ipc(s, 'kv_set', { ns: 'ui.onboarding', key: 'plan', value: { ...plan, apps: [...plan.apps, 'portfolio', 'tax-organizer', 'spreadsheet-studio', 'life-os'] } });
    if (set.err) throw new Error(`saving the plan: ${set.err.message}`);
  } catch (e) {
    failures.push(`resume truth: first run: ${e.message}`);
  } finally {
    await endSession(s);
  }
  if (failures.length) return failures;
  s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1, dataHome: home });
  u = ui(s, { shotsDir: shots, prefix: `${name}-resume-truth` });
  try {
    await waitBoot(s, u);
    // Every row Home shows while it builds, as "<title>:<state>" (the first state seen per app comes first), watched
    // from the moment the app is up (Home may still be loading).
    const seen = [];
    let shot = false;
    let settled = false;
    const t0 = Date.now();
    while (!settled && Date.now() - t0 < 90000) {
      const rows = await s.exec(`return [...document.querySelectorAll('.hm-setup-row')].map(r=>(r.querySelector('.hm-row-title')?.textContent.trim()??'?')+':'+r.getAttribute('data-state'))`).catch(() => []);
      for (const r of rows) if (!seen.includes(r)) seen.push(r);
      if (rows.length && !shot) {
        shot = true;
        await u.shot('90-resume-building');
      }
      settled = await s.exec(`return !!document.querySelector('.hm-setup-done') || !!document.querySelector('.hm-setup-row[data-state=error]')`).catch(() => false);
      if (!settled) await sleep(50);
    }
    await waitHome(s, 20000);
    const ready = await s.exec(`return document.querySelector('.hm-setup-done')?.innerText.replace(/\\s+/g,' ').trim() ?? null`);
    await u.shot('91-resume-ready');
    console.log(`apps-core resume truth: rows seen ${JSON.stringify(seen)}; ready ${JSON.stringify(ready)}`);
    if (!seen.length) failures.push('resume truth: Home never showed "Setting up your apps" while the rest of the plan was built');
    if (seen.some((r) => r.startsWith('Habits:'))) failures.push(`resume truth: Home listed Habits, which was removed, while setting up: ${JSON.stringify(seen)}`);
    const money = seen.find((r) => r.startsWith('Money:'));
    if (money && money !== 'Money:done') failures.push(`resume truth: Money, already built, first showed as ${money}: ${JSON.stringify(seen)}`);
    if (seen.some((r) => r.endsWith(':error'))) failures.push(`resume truth: a row failed: ${JSON.stringify(seen)}`);
    if (!ready || !['Money', 'Investments', 'Taxes', 'Spreadsheet Studio', 'Tasks'].every((a) => ready.includes(a)) || /Habits/.test(ready)) failures.push(`resume truth: "Your apps are ready" reads ${JSON.stringify(ready)} (rows seen ${JSON.stringify(seen)})`);
    const after = ((await ipc(s, 'lifeapp_instances', { workspaceId: ws })).ok ?? []).filter((i) => !i.detached).map((i) => i.appId).sort();
    if (JSON.stringify(after) !== JSON.stringify(['life-os', 'money-hq', 'portfolio', 'spreadsheet-studio', 'tax-organizer'])) failures.push(`resume truth: the workspace has ${JSON.stringify(after)} after the relaunch (Habits must not be built again)`);
    const errs = (await u.errors()).filter((e) => !/ResizeObserver/.test(e));
    if (errs.length) failures.push(`resume truth: console errors: ${errs.join(' | ').slice(0, 300)}`);
  } catch (e) {
    failures.push(`resume truth: ${e.message}`);
  } finally {
    await endSession(s);
  }
  return failures;
}

/**
 * Opens a copy of a 0.3.0 data home (unencrypted, Tasks and Habits installed) and checks, without opening any app
 * hub, that the vault-open upgrade already ran: the task list has its roles and its 1.0 name, a task due today
 * shows on Home, and Home has the habits line.
 */
async function oldVault(src, shots) {
  const failures = [];
  const home = mkdtempSync(join(tmpdir(), 'ultranote-old-'));
  cpSync(src, home, { recursive: true });
  const s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1, dataHome: home });
  const u = ui(s, { shotsDir: shots, prefix: `${name}-old` });
  try {
    await waitBoot(s, u);
    const ws = (await call(s, 'workspace_list', {}))[0].id;
    const opened = await call(s, 'workspace_open', { id: ws });
    const tasksApp = opened.lifeapps.find((x) => x.appId === 'life-os' && !x.detached);
    if (!tasksApp) return [`old vault: no Tasks app in ${src}`];
    const { byRole } = await appDatabases(s, tasksApp.id);
    const tdb = byRole('task.status');
    if (!tdb) return ['old vault: the task list has no roles after the vault opened'];
    const R = tdb.database.roles;
    const hub = opened.pages.find((p) => p.id === tasksApp.rootPageId);
    if (hub?.title === 'Life OS') failures.push('old vault: the Tasks hub is still called "Life OS"');
    const lists = byRole('project.status');
    if (lists && /^Projects$/.test(opened.pages.find((p) => p.id === lists.database.id)?.title ?? '')) failures.push('old vault: the Lists database is still called "Projects"');
    // Spreadsheets the 0.3 Studio generated are ordinary spreadsheets now, listed under Spreadsheets.
    await sleep(2500);
    const side = await s.exec(`const n=document.querySelector('nav, aside, [role=navigation]');return n?n.innerText:''`);
    for (const p of opened.pages.filter((x) => x.kind === 'sheet' && !x.parentId && !x.deletedAt)) {
      if (p.appInstanceId) failures.push(`old vault: the spreadsheet "${p.title}" still belongs to an app`);
      else if (!side.includes(p.title)) failures.push(`old vault: the spreadsheet "${p.title}" is not in the sidebar`);
    }
    await call(s, 'db_row_create', { databaseId: tdb.database.id, values: { [R['task.title']]: { t: 'text', v: [{ text: 'Old vault due today' }] }, [R['task.status']]: { t: 'status', v: 'next' }, [R['task.due']]: { t: 'date', v: { start: localDay(), time: false } } } });
    await u.route('#/');
    await u.waitText('Old vault due today', 15000).catch(() => failures.push('old vault: Home does not list a task due today'));
    if (opened.lifeapps.some((x) => x.appId === 'habits' && !x.detached)) await u.waitText('Habits ·', 10000).catch(() => failures.push('old vault: Home has no habits line'));
    await u.shot('70-old-home');
  } catch (e) {
    failures.push(`old vault: ${e.message}`);
  } finally {
    await endSession(s);
  }
  return failures;
}
