// Shell fixes of fix round 2B, on the real Rust backend. Each check names the finding it guards.
//
//   Plain workspace (Money set up)
//   - e2e-a#3 / fv-ee#6: a new database row named and dismissed with Escape at once keeps its name (three in a row:
//     the side peek no longer ignores Escape for its first 400 ms); a peek opened from a sidebar row's menu ("Open in
//     side peek") stays open, and Escape closes it;
//   - r3-sh-peekesc: in that peek the slash and mention menus show above it, and Escape closes the menu first (the
//     peek stays), as it does the link popover (Ctrl+K on selected text); Escape with nothing open inside closes the
//     peek;
//   - r1-shell-x-mention: "@" on a page lists six recent pages other than this one (it is left out before the six are
//     taken), each with its kind's glyph: database, spreadsheet, project, document;
//   - r3-sh-peekesc (regression): with the slash menu open on a page, opening the Command palette (Ctrl+K), Settings
//     (the sidebar button) or the sidebar New menu closes the slash menu, and one Escape closes what was opened; with
//     the link popover open, Ctrl+K's palette takes the first Escape and the popover the second; pressing a toast's
//     Dismiss with the slash menu open keeps the menu and the caret, and one Escape then closes the menu (with the toast
//     focused from the keyboard, Escape dismisses the toast first, then the menu);
//   - fv-ee#10: a zipped Obsidian vault is read as "2 Markdown files in a zip" and imports as pages; a zip with no
//     Markdown says so and offers a folder (not "Unsupported file"); r3-sh-zipretry: it also offers "Choose another
//     file…", which opens the file picker, and a Markdown file picked there is ready to import;
//   - fv-ee#11: one unresolved link in a Notion export reads "1 link couldn’t be matched", a one-row CSV "with 1 row";
//   - sh-mo#3: the toast Save rule raises covers none of the Rules sheet's footer buttons, at 1280 and at 900 px;
//   - r3-sh-toastclick: pressing that toast's Dismiss, and the Undo of "Rule deleted", leaves the Rules sheet open
//     (a toast is not outside the sheet), and Undo brings the rule back;
//   Encrypted workspace
//   - fv-ee#1 / FV-18: Settings › Security shows the sleep and screen-lock switches as Rust reports the watchers
//     (vault_status.lockTriggers): one the computer cannot report is off, disabled and says so; with "Lock when idle"
//     set to Never, the sidebar lock button names only the triggers that work ("Locks only when you lock it" if none);
//   - docs-x-encexport: a page export asks for the password before the save dialog opens, then writes the file; a
//     second export within five minutes goes straight to the save dialog.
//
// Needs xdotool and zip (native file dialogs, fixtures). Port: E2E_PORT (default 4760; the plain part uses it and +1,
// the encrypted part +2 and +3). Temporary folders are removed when the run ends.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appPidsForDataHome } from '../lib/cleanup.mjs';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, holdDevReloads, onboardEncrypted, onboardPlain, waitBoot } from '../lib/flows.mjs';
import { centreOf, exactFill, nativeClick, pointer, releaseActions, removeOnExit, setWindowSize } from '../lib/shell.mjs';
import { gtkOpen, openApp, press, setInput } from './money.mjs';

export const name = 'shell-fix2';

const APP = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';
const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';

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
async function until(fn, ms = 8000, step = 150) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(step);
  }
  return v;
}
const xdo = (...a) => {
  try {
    return execFileSync('xdotool', a, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
/** The pid of the app launched for `dataHome` (its XDG_DATA_HOME). */
function appPid(dataHome) {
  return String(appPidsForDataHome(dataHome)[0] ?? '');
}
/** This app's visible GTK save dialog, if one is open. */
function saveWindow(s) {
  const pid = appPid(s.dataHome);
  if (!pid) return null;
  return xdo('search', '--all', '--onlyvisible', '--pid', pid, '--name', '.').split('\n').find((id) => /^\d+$/.test(id) && /^save/i.test(xdo('getwindowname', id))) ?? null;
}
/** Answer this app's save dialog with an absolute path. */
async function answerSave(s, path) {
  const win = await until(async () => saveWindow(s), 15000, 250);
  if (!win) throw new Error('no save dialog');
  await sleep(1200);
  xdo('windowactivate', '--sync', win);
  await sleep(300);
  xdo('key', '--clearmodifiers', 'ctrl+a');
  xdo('type', '--delay', '15', path);
  await sleep(300);
  xdo('key', 'Return');
}
const dialogText = (s) => s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].pop();return d?d.innerText.replace(/\\s+/g,' '):''`);

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4760);
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  const scratch = removeOnExit(mkdtempSync(join(tmpdir(), 'ultranote-shell-fix2-')));

  // ─────────────────────────────────────────────── Plain workspace ───────────────────────────────────────────────
  let s = await desktopSession({ app: APP, port, nativePort: port + 1 });
  let u = ui(s, { shotsDir: shots, prefix: name });
  try {
    await waitBoot(s, u);
    // Against the dev-server binary, other people's saves must not hot-update the page halfway through.
    await holdDevReloads(s);
    await onboardPlain(s, u, { apps: ['Money'], tasks: false });
    // First run can reload the page: hold again, and mark the page so a reload later on is reported.
    await holdDevReloads(s);
    await s.exec('window.__shellFix2 = 1');
    const reloaded = async () => !(await s.exec('return window.__shellFix2 === 1').catch(() => false));
    const ws = (await call(s, 'workspace_list', {}))[0];

    // ── e2e-a#3: a new row's name, typed and dismissed with Escape straight away, is saved.
    const db = (await call(s, 'db_create', { workspaceId: ws.id, parentId: null, title: 'Reading log', inline: false })).page;
    const primary = (await call(s, 'db_get_schema', { id: db.id })).database.primaryPropId;
    await u.route(`#/db/${db.id}`);
    await until(() => s.exec(`return !!document.querySelector('.edb-new-main')`), 15000);
    for (let i = 0; i < 3; i++) {
      const title = `Dune ${i + 1}`;
      await nativeClick(s, '.edb-new-main');
      await s.keys(title);
      // Escape as soon as the name shows in the peek's title (well inside its first 400 ms on a fast machine).
      const typed = await until(() => s.exec(`const a=document.activeElement;return !!a&&a.classList.contains('edb-rowpage-title')&&a.value===arguments[0]`, [title]), 8000, 50);
      if (!typed) problems.push(`row ${i + 1}: the name never showed in the row's title (focus: ${await s.exec(`const a=document.activeElement;return a?a.tagName+'.'+String(a.className).slice(0,40)+' '+(a.value??''):'none'`)})`);
      await s.keys(KEY.escape);
      const closed = await until(() => s.exec(`return !document.querySelector('.edb-rowpage')`), 3000);
      check(!!closed, `row ${i + 1}: Escape did not close the row's peek`);
      const saved = await until(async () => {
        const rows = (await call(s, 'db_query', { databaseId: db.id, window: { offset: 0, limit: 50 }, reqId: 700 + i })).rows;
        return rows.some((r) => (r.values[primary]?.v ?? []).map((t) => t.text).join('') === title);
      }, 4000);
      check(!!saved, `row ${i + 1}: "${title}" typed and dismissed with Escape was not saved (e2e-a#3)`);
      if (!closed) {
        await s.keys(KEY.escape);
        await sleep(400);
      }
    }
    await u.shot('01-rows-saved');

    // ── r1-shell-x-mention: six recents other than this page, with their kinds' glyphs.
    const page = async (title, extra) => {
      const r = await call(s, 'page_create', { workspaceId: ws.id, parentId: null, kind: 'doc', title, ...extra });
      return (r.meta ?? r).id;
    };
    const current = await page('Garden plan');
    const docs = [];
    for (const t of ['Seed order', 'Compost notes', 'Tool shed', 'Harvest log']) docs.push(await page(t));
    const book = (await call(s, 'sheet_workbook_create', { workspaceId: ws.id, parentId: null, title: 'Budget book' })).page.id;
    const project = await page('Allotment project', { flags: { project: true } });
    // Visited oldest first: Garden plan's six newest others are the project, the spreadsheet, the database and three
    // of the four documents.
    const visits = [...[current, ...docs].map((id) => `#/page/${id}`), `#/db/${db.id}`, `#/sheet/${book}`, `#/page/${project}`];
    for (const v of visits) {
      await u.route(v);
      await sleep(700);
    }
    await u.route(`#/page/${current}`);
    // The project page's editor is still on screen for a moment: wait for this page's title first.
    await until(() => s.exec(`const t=document.querySelector('main [aria-label="Page title"], main .emp-page-title');return !!t&&(t.value??t.textContent).includes('Garden plan')&&!!document.querySelector('main .ProseMirror')`), 10000);
    await sleep(1000);
    await nativeClick(s, 'main .ProseMirror');
    await sleep(200);
    await s.keys('@');
    const menu = await until(
      () =>
        s.exec(
          `let g='';const out=[];for(const e of document.querySelectorAll('.emp-mention-menu .emp-slash-header,.emp-mention-menu .emp-mention-item')){if(e.classList.contains('emp-slash-header')){g=e.textContent.trim();continue}const svg=e.querySelector('.emp-mention-item-icon svg');out.push({group:g,title:e.querySelector('.emp-mention-item-title')?.textContent.trim(),icon:svg?String(svg.getAttribute('class')||''):''})}const searching=[...document.querySelectorAll('.emp-mention-menu .emp-slash-empty')].some(e=>/Searching/.test(e.textContent));return out.length&&!searching?out:null`,
        ),
      8000,
    );
    const recent = (menu ?? []).filter((r) => r.group === 'Recent pages');
    await u.shot('02-mention-recents');
    if (!menu) problems.push(`mention menu: ${await s.exec(`return [...document.querySelectorAll('.emp-mention-menu')].map(m=>m.innerText.replace(/\\s+/g,' ').slice(0,200)).join(' | ')||'none open'`)}`);
    check(recent.length === 6, `mention menu: ${recent.length} recent pages (want 6): ${JSON.stringify((menu ?? []).map((r) => `${r.group}: ${r.title}`))}${(await reloaded()) ? ' (the page reloaded during the run)' : ''}`);
    check(!recent.some((r) => r.title === 'Garden plan'), 'mention menu lists the page being edited');
    const glyphOf = (title) => recent.find((r) => r.title === title)?.icon ?? '(missing)';
    check(/lucide-database/.test(glyphOf('Reading log')), `mention menu: the database's glyph is "${glyphOf('Reading log')}"`);
    check(/lucide-sheet/.test(glyphOf('Budget book')), `mention menu: the spreadsheet's glyph is "${glyphOf('Budget book')}"`);
    check(/lucide-folder-kanban/.test(glyphOf('Allotment project')), `mention menu: the project's glyph is "${glyphOf('Allotment project')}"`);
    check(/lucide-file-text/.test(glyphOf('Harvest log')), `mention menu: a document's glyph is "${glyphOf('Harvest log')}"`);
    await s.keys(KEY.escape);
    await s.keys(KEY.backspace);
    await sleep(300);

    // ── r3-sh-peekesc (regression): a slash menu left open must not take the Escape of a palette, dialog or menu
    // opened over it. Opening one closes the menu, and the first Escape closes what was opened.
    {
      const layers = () =>
        s.exec(
          `return {slash:!!document.querySelector('.emp-slash:not(.emp-mention-menu)'),palette:!!document.querySelector('.cmdk-panel'),settings:!!document.querySelector('.st-dialog'),menu:!!document.querySelector('[role=menu]'),link:!!document.querySelector('.emp-link-pop')}`,
        );
      const press = async (css) => {
        const c = await centreOf(s, css);
        if (!c) return false;
        await pointer(s, port, [{ type: 'pointerMove', duration: 0, x: c.x, y: c.y }, { type: 'pause', duration: 80 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
        await releaseActions(s, port);
        return true;
      };
      const openSlash = async () => {
        await nativeClick(s, 'main .ProseMirror');
        await sleep(200);
        await s.keys('/');
        return !!(await until(async () => (await layers()).slash, 4000));
      };
      const cases = [
        ['the Command palette (Ctrl+K)', 'palette', () => s.chord([KEY.ctrl], 'k')],
        [
          'Settings (the sidebar button)',
          'settings',
          async () => {
            await s.exec(`const b=[...document.querySelectorAll('aside.emp-sidebar .emp-sb-foot-link')].find(e=>e.textContent.trim()==='Settings');if(b)b.setAttribute('data-e2e-settings','1')`);
            return press('[data-e2e-settings="1"]');
          },
        ],
        ['the sidebar New menu', 'menu', () => press('aside.emp-sidebar button.emp-sb-new')],
      ];
      for (const [label, key, open] of cases) {
        if (!(await openSlash())) {
          problems.push(`slash then ${label}: "/" opened no slash menu (${await s.exec(`return (document.querySelector('main')?.innerText||'').replace(/\\s+/g,' ').slice(0,120)`)})`);
          continue;
        }
        await u.shot(`02-slash-before-${key}`);
        await open();
        const opened = await until(async () => {
          const l = await layers();
          return l[key] ? l : null;
        }, 6000);
        await u.shot(`02-slash-then-${key}`);
        check(!!opened, `slash then ${label}: it did not open (${JSON.stringify(await layers())})`);
        if (opened) {
          check(!opened.slash, `slash then ${label}: the slash menu stayed open under it`);
          await s.keys(KEY.escape);
          const closed = await until(async () => !(await layers())[key], 2500);
          check(!!closed, `slash then ${label}: one Escape did not close it (${JSON.stringify(await layers())})`);
        }
        for (let i = 0; i < 3 && Object.values(await layers()).some(Boolean); i++) {
          await s.keys(KEY.escape);
          await sleep(300);
        }
        await nativeClick(s, 'main .ProseMirror');
        await s.keys(KEY.backspace);
        await sleep(200);
      }
      // r3-sh-peekesc (gap): a toast is not outside the editor. Pressing its Dismiss with the slash menu open leaves the
      // menu open with the caret still in the page (typing still filters it), and one Escape closes the menu. With the
      // toast focused from the keyboard (Ctrl+Shift+.), Escape #1 dismisses the toast only and Escape #2 the menu.
      // "Copy link to page" (Ctrl+L) raises the toast without leaving the editor.
      const dismiss = '.emp-toast:not([data-behind]) button[aria-label="Dismiss"]';
      const slashState = () => s.exec(`return {slash:!!document.querySelector('.emp-slash:not(.emp-mention-menu)'),caret:!!document.activeElement?.closest('main .ProseMirror'),toast:!!document.querySelector('.emp-toast')}`);
      for (const via of ['pointer', 'keyboard']) {
        if (!(await openSlash())) {
          problems.push(`slash then a toast (${via}): "/" opened no slash menu`);
          continue;
        }
        await s.chord([KEY.ctrl], 'l');
        const shown = await until(() => s.exec(`return !!document.querySelector(arguments[0])`, [dismiss]), 3000);
        check(!!shown, `slash then Ctrl+L: no "Link copied" toast (${JSON.stringify(await slashState())})`);
        if (shown && via === 'pointer') {
          check(await press(dismiss), 'slash then Ctrl+L: the toast\'s Dismiss could not be pressed');
          await until(async () => !(await slashState()).toast, 3000);
          await s.keys('he');
          const after = await until(async () => {
            const st = await slashState();
            return st.slash && st.caret && !st.toast && /Heading/.test(await s.exec(`return document.querySelector('.emp-slash .emp-slash-item')?.textContent||''`)) ? st : null;
          }, 2000);
          await u.shot('02-slash-after-toast-dismiss');
          check(!!after, `slash then a toast's Dismiss: the menu should stay open, filtering as you type, with the caret in the page (${JSON.stringify(await slashState())})`);
          await s.keys(KEY.escape);
          const closed = await until(async () => !(await slashState()).slash, 2500);
          check(!!closed, `slash then a toast's Dismiss: one Escape did not close the menu (${JSON.stringify(await slashState())})`);
        } else if (shown && via === 'keyboard') {
          await s.chord([KEY.ctrl, KEY.shift], '.');
          const focused = await until(() => s.exec(`return !!document.activeElement?.closest('.emp-toast')`), 2000);
          check(!!focused, 'Ctrl+Shift+. did not focus the toast');
          if (focused) {
            await s.keys(KEY.escape);
            const first = await until(async () => {
              const st = await slashState();
              return !st.toast ? st : null;
            }, 3000);
            check(!!first && first.slash, `slash then a focused toast: Escape #1 should dismiss the toast only (${JSON.stringify(first ?? (await slashState()))})`);
            await s.keys(KEY.escape);
            const closed = await until(async () => !(await slashState()).slash, 2500);
            check(!!closed, `slash then a focused toast: Escape #2 did not close the menu (${JSON.stringify(await slashState())})`);
          }
        }
        for (let i = 0; i < 3 && Object.values(await layers()).some(Boolean); i++) {
          await s.keys(KEY.escape);
          await sleep(300);
        }
        await nativeClick(s, 'main .ProseMirror');
        await s.keys(KEY.enter);
        await sleep(200);
      }
      // The link popover (Ctrl+K on selected text) under the Command palette: Escape closes the palette first, then
      // the popover.
      await nativeClick(s, 'main .ProseMirror');
      await s.keys('Link me');
      await s.chord([KEY.shift], '\uE011'); // Shift+Home selects the words
      await s.chord([KEY.ctrl], 'k');
      if (await until(async () => (await layers()).link, 4000)) {
        await s.chord([KEY.ctrl], 'k');
        const both = await until(async () => {
          const l = await layers();
          return l.palette ? l : null;
        }, 4000);
        if (both) {
          await s.keys(KEY.escape);
          await sleep(500);
          const after = await layers();
          check(!after.palette && after.link, `link popover then the Command palette: Escape #1 should close the palette only (${JSON.stringify(after)})`);
          await s.keys(KEY.escape);
          await sleep(400);
          check(!(await layers()).link, 'link popover: Escape #2 did not close it');
        } else problems.push(`link popover then Ctrl+K: no Command palette (${JSON.stringify(await layers())})`);
      } else problems.push('main page: Ctrl+K on selected text opened no link popover');
      for (let i = 0; i < 3 && Object.values(await layers()).some(Boolean); i++) {
        await s.keys(KEY.escape);
        await sleep(300);
      }
    }

    // ── fv-ee#6: a peek opened from a sidebar row's menu stays open; Escape closes it.
    // A person hovers the row (its "…" shows and arms), then presses "…": real pointer moves, not script events.
    const row = await s.exec(
      `document.querySelectorAll('[data-e2e-row]').forEach(e=>e.removeAttribute('data-e2e-row'));const r=[...document.querySelectorAll('aside.emp-sidebar .emp-sb-row')].find(e=>e.textContent.includes('Seed order')&&e.querySelector('button[aria-label="Actions for Seed order"]'));if(!r)return false;r.scrollIntoView({block:'center'});r.setAttribute('data-e2e-row','1');return true`,
    );
    check(row, 'side peek: no "Seed order" row in the sidebar');
    if (row) {
      const before = await u.hash();
      const rc = await centreOf(s, '[data-e2e-row="1"]');
      await pointer(s, port, [{ type: 'pointerMove', duration: 0, x: rc.x, y: rc.y }, { type: 'pause', duration: 400 }]);
      const bc = await centreOf(s, '[data-e2e-row="1"] button[aria-label="Actions for Seed order"]');
      await pointer(s, port, [{ type: 'pointerMove', duration: 0, x: bc.x, y: bc.y }, { type: 'pause', duration: 150 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      await releaseActions(s, port);
      await u.click('Open in side peek', { within: '[role=menu]' });
      await sleep(1500);
      const open = await s.exec(`const p=document.querySelector('.emp-peek');return p?{state:p.getAttribute('data-state')||p.closest('[data-state]')?.getAttribute('data-state'),text:p.innerText.slice(0,80)}:null`);
      await u.shot('03-menu-peek');
      check(!!open && open.state !== 'closed' && /Seed order/.test(open.text), `side peek opened from a menu: ${JSON.stringify(open)}`);
      // r3-sh-peekesc (found with it): choosing a menu item must not also press the row behind the portaled menu, which
      // opened the same page in the main view too (one pooled editor in two places: the main view went blank).
      const after = await u.hash();
      check(after === before, `"Open in side peek" also opened the page in the main view (${before} → ${after})`);
      // ── r3-sh-peekesc: a menu inside the peek shows above it, and Escape closes the menu, not the peek.
      if (open) {
        const peekOpen = () => s.exec(`const p=document.querySelector('.emp-peek');return !!p&&p.getAttribute('data-state')!=='closed'`);
        // Whether the menu is on top: the point at its centre hit-tests inside the menu, not the peek behind it.
        const menuOnTop = (css) =>
          s.exec(`const all=document.querySelectorAll(arguments[0]);const m=all[0];if(!m)return null;const r=m.getBoundingClientRect();const el=document.elementFromPoint(r.left+r.width/2,r.top+Math.min(r.height/2,40));return {menus:all.length,w:Math.round(r.width),onTop:!!el&&m.contains(el),hit:el?el.className&&String(el.className).slice(0,40):null}`, [css]);
        await nativeClick(s, '.emp-peek .ProseMirror');
        await sleep(300);
        for (const [key, css, label] of [['/', '.emp-slash:not(.emp-mention-menu)', 'slash'], ['@', '.emp-mention-menu', 'mention']]) {
          await s.keys(key);
          const shown = await until(() => menuOnTop(css), 4000);
          await u.shot(`03-peek-${label}`);
          check(!!shown?.onTop && shown.menus === 1, `side peek: the ${label} menu is not shown above the peek, once (${JSON.stringify(shown)})`);
          await s.keys(KEY.escape);
          await sleep(500);
          const after = { menu: await s.exec(`return !!document.querySelector(arguments[0])`, [css]), peek: await peekOpen() };
          check(!after.menu && after.peek, `side peek: Escape with the ${label} menu open should close the menu only (menu ${after.menu ? 'still open' : 'closed'}, peek ${after.peek ? 'open' : 'closed'})`);
          if (!after.peek) break;
          await s.keys(KEY.backspace);
          await sleep(200);
        }
        // The link popover (Ctrl+K on selected text) is a layer of its own too: Escape closes it, not the peek.
        if (await peekOpen()) {
          await s.keys('Link me');
          await s.chord([KEY.shift], ''); // Shift+Home selects the words
          await s.chord([KEY.ctrl], 'k');
          const pop = await until(() => s.exec(`return !!document.querySelector('.emp-link-pop')`), 4000);
          await u.shot('03-peek-link');
          check(!!pop, 'side peek: Ctrl+K on selected text opened no link popover');
          if (pop) {
            await s.keys(KEY.escape);
            await sleep(500);
            const after = { pop: await s.exec(`return !!document.querySelector('.emp-link-pop')`), peek: await peekOpen() };
            check(!after.pop && after.peek, `side peek: Escape with the link popover open should close the popover only (popover ${after.pop ? 'still open' : 'closed'}, peek ${after.peek ? 'open' : 'closed'})`);
          }
        }
      }
      await s.keys(KEY.escape);
      const gone = await until(() => s.exec(`return !document.querySelector('.emp-peek')`), 3000);
      check(!!gone, 'side peek opened from a menu: Escape did not close it');
    }

    // ── fv-ee#10 / fv-ee#11: imports through the Import dialog (Settings › Backups & data › Import…).
    const importFile = async (path, label) => {
      await u.route('#/settings/data');
      await u.click('Import…', { within: '.st-dialog' });
      await u.waitText('Drop a file here or click to choose', 8000);
      await u.click('Drop a file here or click to choose');
      await gtkOpen(s, path).catch((e) => problems.push(`${label}: ${e.message}`));
    };
    const closeDialogs = async () => {
      for (let i = 0; i < 3; i++) {
        if (!(await s.exec(`return !!document.querySelector('[role=dialog]')`))) break;
        await s.keys(KEY.escape);
        await sleep(400);
      }
    };
    const runImport = async (label) => {
      await u.click('Import', { within: '[role=dialog]', selector: 'button' });
      return (await until(async () => {
        const t = await dialogText(s);
        return /Imported |Created “|Added /.test(t) ? t : null;
      }, 30000)) ?? '';
    };

    // A zipped Obsidian vault: two notes (one in a folder), the .obsidian settings folder.
    const vault = join(scratch, 'Garden vault');
    mkdirSync(join(vault, '.obsidian'), { recursive: true });
    mkdirSync(join(vault, 'Beds'), { recursive: true });
    writeFileSync(join(vault, '.obsidian', 'app.json'), '{}');
    writeFileSync(join(vault, 'Sowing.md'), '# Sowing\n\nSow in March. See [[Thinning]].\n');
    writeFileSync(join(vault, 'Beds', 'Thinning.md'), 'Thin to one plant every 10 cm.\n');
    const vaultZip = join(scratch, 'Garden vault.zip');
    execFileSync('zip', ['-q', '-r', vaultZip, 'Garden vault'], { cwd: scratch });
    await importFile(vaultZip, 'zipped vault');
    const read = await u.waitText('2 Markdown files in a zip', 15000).then(
      () => true,
      () => false,
    );
    const shown = await dialogText(s);
    await u.shot('04-zip-ready');
    check(read, `zipped vault: the dialog reads "${shown.slice(0, 200)}" (want "2 Markdown files in a zip")`);
    check(!/Unsupported file/.test(shown), 'zipped vault: "Unsupported file"');
    if (read) {
      const summary = await runImport('zipped vault');
      // The zip's top folder becomes one parent page, so the summary names it (and offers to open it).
      check(/Imported (“Garden vault”|\d+ pages?)\./.test(summary) && !/\b1 pages\b/.test(summary), `zipped vault summary: "${summary.slice(0, 160)}"`);
      const titles = await until(async () => {
        const t = (await call(s, 'workspace_open', { id: ws.id })).pages.filter((p) => !p.deletedAt).map((p) => p.title);
        return t.includes('Sowing') && t.includes('Thinning') ? t : null;
      }, 20000);
      check(!!titles, 'zipped vault: "Sowing" and "Thinning" were not created');
    }
    await closeDialogs();

    // A zip without Markdown: said plainly, with a folder to choose instead.
    writeFileSync(join(scratch, 'notes.txt'), 'Just text.\n');
    const plainZip = join(scratch, 'Photos.zip');
    execFileSync('zip', ['-q', '-j', plainZip, join(scratch, 'notes.txt')]);
    await importFile(plainZip, 'zip without Markdown');
    const none = await u.waitText('No Markdown files in this zip', 15000).then(
      () => true,
      () => false,
    );
    const noneText = await dialogText(s);
    check(none && !/Unsupported file/.test(noneText), `zip without Markdown: "${noneText.slice(0, 200)}"`);
    const ways = await s.exec(`return [...document.querySelectorAll('[role=dialog] button')].map(b=>b.textContent.trim()).filter(t=>/^Choose /.test(t))`);
    check(ways.includes('Choose a folder…'), `zip without Markdown: no "Choose a folder…" (${JSON.stringify(ways)})`);
    // r3-sh-zipretry: another file is a way forward too, and it opens the file picker straight away.
    check(ways.includes('Choose another file…'), `zip without Markdown: no "Choose another file…" (${JSON.stringify(ways)})`);
    await u.shot('05-zip-no-markdown');
    if (ways.includes('Choose another file…')) {
      const note = join(scratch, 'Sowing notes.md');
      writeFileSync(note, '# Sowing notes\n\nEarly peas in February.\n');
      await u.click('Choose another file…', { within: '[role=dialog]', selector: 'button' });
      await gtkOpen(s, note).catch((e) => problems.push(`zip without Markdown, another file: ${e.message}`));
      const picked = await u.waitText('Sowing notes.md', 15000).then(
        () => true,
        () => false,
      );
      const pickedText = await dialogText(s);
      check(picked && /Markdown file/.test(pickedText) && !/No Markdown files/.test(pickedText), `zip without Markdown, "Choose another file…" then a Markdown file: "${pickedText.slice(0, 200)}"`);
    }
    await closeDialogs();

    // One unresolved link in a Notion export: "1 link couldn’t be matched".
    const notionDir = join(scratch, 'notion');
    mkdirSync(notionDir, { recursive: true });
    const notionPage = join(notionDir, 'Packing list 0123456789abcdef0123456789abcdef.md');
    writeFileSync(notionPage, '# Packing list\n\nPassport. See [Old trip](Old%20trip%20fedcba9876543210fedcba9876543210.md).\n');
    const notionZip = join(scratch, 'Export-notion.zip');
    execFileSync('zip', ['-q', '-j', notionZip, notionPage]);
    await importFile(notionZip, 'Notion export');
    if (await u.waitText('Notion export', 15000).then(() => true, () => false)) {
      const summary = await runImport('Notion export');
      await u.shot('06-notion-one-link');
      check(/Imported 1 page\b/.test(summary), `Notion summary: "${summary.slice(0, 200)}"`);
      check(/1 link couldn.t be matched/.test(summary) && !/\b1 links\b/.test(summary), `Notion unresolved link: "${summary.slice(0, 240)}" (want "1 link couldn’t be matched")`);
    } else problems.push('Notion export: the zip was not recognised');
    await closeDialogs();

    // A one-row CSV: "with 1 row".
    const csv = join(scratch, 'Reading list.csv');
    writeFileSync(csv, 'Title,Author\nDune,Frank Herbert\n');
    await importFile(csv, 'CSV');
    if (await u.waitText('Reading list.csv', 15000).then(() => true, () => false)) {
      const summary = await runImport('CSV');
      check(/with 1 row\./.test(summary) && !/\b1 rows\b/.test(summary), `CSV summary: "${summary.slice(0, 160)}" (want "with 1 row.")`);
    } else problems.push('CSV: the file was not picked');
    await closeDialogs();

    // ── sh-mo#3: Save rule's toast covers none of the Rules sheet's footer buttons.
    await openApp(u, ['Money']);
    for (const w of [1280, 900]) {
      await setWindowSize(s, port, w, 860).catch((e) => problems.push(`window ${w}: ${e.message}`));
      await sleep(800);
      await press(s, 'Rules', { within: 'main' });
      await u.waitText('New rule');
      await sleep(600);
      await press(s, 'New rule', { within: '[role=dialog]' });
      await sleep(500);
      await setInput(s, 'Name', `Blue Bottle ${w}`, '[role=dialog]');
      await setInput(s, 'Value', 'BLUE BOTTLE', '[role=dialog]');
      await press(s, 'Save rule', { within: '[role=dialog]' });
      const layout = await until(
        () =>
          s.exec(
            `const box=e=>{const b=e.getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom}};const toasts=[...document.querySelectorAll('.emp-toast')].filter(e=>e.getBoundingClientRect().width>0);if(!toasts.length)return null;` +
              `const btns=[...document.querySelectorAll('.emp-sheet-footer button')].filter(b=>b.getBoundingClientRect().width>0);` +
              `const hits=btns.map(b=>{const c=b.getBoundingClientRect();const el=document.elementFromPoint(c.left+c.width/2,c.top+c.height/2);return {b:b.textContent.trim().slice(0,30),own:!!el&&b.contains(el)}});` +
              `const over=toasts.some(t=>{const a=box(t);return btns.some(b=>{const c=box(b);return a.l<c.r&&c.l<a.r&&a.t<c.b&&c.t<a.b})});return {vw:innerWidth,toasts:toasts.map(box),hits,over}`,
          ),
        4000,
        100,
      );
      await u.shot(`07-rule-toast-${w}`);
      check(!!layout, `${w} px: no toast after Save rule`);
      if (layout) {
        check(!layout.over && layout.hits.every((h) => h.own), `${w} px: the toast covers a footer button: ${JSON.stringify(layout)}`);
        check(layout.hits.length > 0, `${w} px: the Rules sheet shows no footer buttons`);
      }
      if (w === 1280 && layout) {
        // ── r3-sh-toastclick: a real press on the toast's buttons is not a press outside the sheet.
        const pressToast = async (css) => {
          const c = await centreOf(s, css);
          if (!c) return false;
          await pointer(s, port, [{ type: 'pointerMove', duration: 0, x: c.x, y: c.y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
          await releaseActions(s, port);
          return true;
        };
        const sheetOpen = () => s.exec(`return !!document.querySelector('.emp-sheet') && /New rule/.test(document.querySelector('.emp-sheet').innerText)`);
        check(await pressToast('.emp-toast:not([data-behind]) button[aria-label="Dismiss"]'), 'Rules: no Dismiss on the "Rule saved" toast');
        await sleep(600);
        check(await sheetOpen(), 'Rules: pressing Dismiss on a toast closed the Rules sheet behind it (r3-sh-toastclick)');
        if (await sheetOpen()) {
          await press(s, 'Delete', { within: '[role=dialog]' });
          const undo = await until(() => s.exec(`const b=[...document.querySelectorAll('.emp-toast:not([data-behind]) button')].find(b=>b.textContent.trim()==='Undo');if(!b)return false;b.setAttribute('data-e2e-undo','1');return true`), 4000);
          check(!!undo, 'Rules: no Undo toast after Delete');
          if (undo) {
            await pressToast('[data-e2e-undo="1"]');
            const back = await until(() => s.exec(`const d=document.querySelector('.emp-sheet');return !!d&&d.innerText.includes(arguments[0])`, [`Blue Bottle ${w}`]), 4000);
            await u.shot('07-rule-undo');
            check(await sheetOpen(), 'Rules: pressing Undo on a toast closed the Rules sheet behind it (r3-sh-toastclick)');
            check(!!back, 'Rules: Undo on "Rule deleted" did not bring the rule back');
          }
        }
      }
      await s.keys(KEY.escape);
      await sleep(800);
    }
    await setWindowSize(s, port, 1280, 860).catch(() => undefined);

    check(!(await reloaded()), 'the page reloaded during the plain part (a dev-server reload or a crash)');
    const errs = await u.errors();
    check(!errs.length, `console errors (plain): ${JSON.stringify(errs).slice(0, 400)}`);
  } catch (e) {
    // Console errors say why a view fell over (an error boundary shows only "This view ran into a problem").
    const errs = await u.errors().catch(() => []);
    problems.push(`plain part: ${e.message}${errs.length ? ` (console: ${JSON.stringify(errs).slice(0, 600)})` : ''}`);
    await u.shot('plain-error').catch(() => undefined);
  } finally {
    await endSession(s);
  }

  // ───────────────────────────────────────────── Encrypted workspace ─────────────────────────────────────────────
  try {
    s = await desktopSession({ app: APP, port: port + 2, nativePort: port + 3 });
  } catch (e) {
    problems.push(`encrypted part: the app did not start (${e.message})`);
    return problems;
  }
  u = ui(s, { shotsDir: shots, prefix: `${name}-enc` });
  try {
    await waitBoot(s, u);
    await holdDevReloads(s);
    await onboardEncrypted(s, u, { tasks: false, waitApps: false, password: PASSWORD });

    // ── fv-ee#1 / FV-18: the switches follow the watchers Rust reports.
    const triggers = await until(async () => {
      const t = (await call(s, 'vault_status', {})).lockTriggers;
      return t && t.sleep !== 'checking' && t.screenLock !== 'checking' ? t : null;
    }, 10000);
    check(!!triggers, `vault_status.lockTriggers never settled: ${JSON.stringify((await call(s, 'vault_status', {})).lockTriggers)}`);
    await u.route('#/settings/security');
    await sleep(1200);
    await u.click('More options', { within: '.st-pane' });
    await sleep(800);
    const rows = await s.exec(
      `const one=id=>{const r=document.querySelector('.st-pane [data-setting="'+id+'"]');if(!r)return null;const sw=r.querySelector('[role=switch]');return {text:r.innerText.replace(/\\s+/g,' '),checked:sw?.getAttribute('aria-checked'),disabled:!!sw?.disabled}};return {sleep:one('lock-triggers'),screenLock:one('lock-screen')}`,
    );
    await s.exec(`document.querySelector('.st-pane [data-setting="lock-triggers"]')?.scrollIntoView({block:'center'})`);
    await sleep(300);
    await u.shot('01-lock-triggers');
    for (const key of ['sleep', 'screenLock']) {
      const row = rows?.[key];
      const support = triggers?.[key];
      check(!!row, `Settings › Security: no ${key} row`);
      if (!row || !support) continue;
      if (support === 'unavailable')
        check(row.disabled && row.checked === 'false' && /Not available on this computer/.test(row.text), `${key} watcher unavailable, but the switch reads ${JSON.stringify(row)}`);
      else check(!row.disabled && !/Not available/.test(row.text), `${key} watcher available, but the switch reads ${JSON.stringify(row)}`);
    }
    await s.keys(KEY.escape);
    await sleep(500);

    // ── docs-x-encexport: the password first, then the save dialog; then no second ask for five minutes.
    const status = await call(s, 'vault_status', {});
    check(!(status.reauthValidUntil && status.reauthValidUntil > Date.now()), 'precondition: the workspace is already confirmed (re-auth window open), so the ask cannot be seen');
    const ws = (await call(s, 'workspace_list', {}))[0];
    const created = await call(s, 'page_create', { workspaceId: ws.id, parentId: null, kind: 'doc', title: 'Garden plan' });
    const id = (created.meta ?? created).id;
    await u.route(`#/page/${id}`);
    await sleep(1500);
    await nativeClick(s, 'button[aria-label="Export"]');
    await sleep(400);
    await u.click('Markdown', { within: '[role=menu]' });
    const asked = await until(() => s.exec(`return [...document.querySelectorAll('[role=dialog]')].some(d=>/Confirm it/.test(d.innerText))`), 5000);
    const earlySave = saveWindow(s);
    await u.shot('02-export-asks-first');
    check(!!asked, 'encrypted export: no "Confirm it’s you" before saving');
    check(!earlySave, 'encrypted export: the save dialog opened before the password was asked for');
    if (asked) {
      await u.fill('Password', PASSWORD);
      await u.click('Confirm', { within: '[role=dialog]', selector: 'button' });
      const md = join(scratch, 'Garden plan.md');
      await answerSave(s, md).catch((e) => problems.push(`encrypted export: ${e.message}`));
      const written = await until(async () => existsSync(md) && readFileSync(md, 'utf8').length > 0, 15000);
      check(!!written, 'encrypted export: the Markdown file was not written');
      await sleep(800);
      await nativeClick(s, 'button[aria-label="Export"]');
      await sleep(400);
      await u.click('JSON', { within: '[role=menu]' });
      await sleep(900);
      const askedAgain = await s.exec(`return [...document.querySelectorAll('[role=dialog]')].some(d=>/Confirm it/.test(d.innerText))`);
      check(!askedAgain, 'encrypted export: asked for the password again within five minutes');
      const json = join(scratch, 'Garden plan.json');
      await answerSave(s, json).catch((e) => problems.push(`encrypted export (JSON): ${e.message}`));
      check(!!(await until(async () => existsSync(json), 15000)), 'encrypted export: the JSON file was not written');
    }

    // ── fv-ee#1 / FV-18 (lock button): with "Lock when idle" set to Never, the sidebar lock button's tooltip names only
    // the triggers Rust reports as working (sleep / screen lock), else that it locks only when the person locks it.
    const lockLabel = () => s.exec(`return document.querySelector('button[aria-label^="Encrypted ·"]')?.getAttribute('aria-label') ?? null`);
    const idleLabel = await lockLabel();
    check(/Encrypted · Locks in \d+ min ·/.test(idleLabel ?? ''), `lock button with the idle lock on: ${JSON.stringify(idleLabel)}`);
    await u.route('#/settings/security');
    await sleep(1000);
    await u.clickSel('button[aria-label="Lock when idle"]');
    await sleep(300);
    await u.click('Never', { selector: '[role=option]' });
    const confirm = await until(() => s.exec(`return [...document.querySelectorAll('[role=dialog]')].some(d=>/Confirm it/.test(d.innerText))`), 1500);
    if (confirm) {
      // The re-auth window from the export above has closed (a slow run): confirm in the dialog over Settings.
      await exactFill(s, u)('Password', PASSWORD);
      await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].find(d=>/Confirm it/.test(d.innerText));[...(d?.querySelectorAll('button')??[])].find(b=>b.textContent.trim()==='Confirm')?.click()`);
    }
    const neverLabel = await until(async () => {
      const l = await lockLabel();
      return l && !/Locks in/.test(l) ? l : null;
    }, 8000);
    await u.shot('03-lock-button-idle-never');
    const sleepOk = triggers?.sleep !== 'unavailable';
    const screenOk = triggers?.screenLock !== 'unavailable';
    const expected =
      sleepOk && screenOk
        ? 'Locks when your computer sleeps or you lock your screen'
        : sleepOk
          ? 'Locks when your computer sleeps'
          : screenOk
            ? 'Locks when you lock your screen'
            : 'Locks only when you lock it';
    check(!!neverLabel, `lock button: idle set to Never, but the tooltip still reads ${JSON.stringify(await lockLabel())}`);
    if (neverLabel) {
      check(neverLabel.includes(`Encrypted · ${expected} ·`), `lock button with idle off (triggers ${JSON.stringify(triggers)}): expected "${expected}", got ${JSON.stringify(neverLabel)}`);
      if (!sleepOk) check(!/sleep/i.test(neverLabel), `lock button promises a sleep lock this computer cannot hear: ${JSON.stringify(neverLabel)}`);
      if (!screenOk) check(!/screen/i.test(neverLabel), `lock button promises a screen-lock lock this computer cannot hear: ${JSON.stringify(neverLabel)}`);
    }
    await s.keys(KEY.escape);
    await sleep(400);
    const errs = await u.errors();
    check(!errs.length, `console errors (encrypted): ${JSON.stringify(errs).slice(0, 400)}`);
  } catch (e) {
    problems.push(`encrypted part: ${e.message}`);
    await u.shot('enc-error').catch(() => undefined);
  } finally {
    await endSession(s);
  }
  return problems;
}
