// Wave 3c cross-lane items on the real desktop app (shell, import/export, Trash, capture, keyboard, dates, reload).
// Checks content and timings, not just the absence of errors:
// - Harness: a WebDriver port on Node's blocked list (5060) is refused up front with a clear message.
// - Reload: Tauri's notification script asks whether notifications are allowed on every load; the isolation hook used
//   to refuse it (an unhandled rejection per load). Now `Notification.permission` is answered, before and after
//   `location.reload()`, and the reloaded page logs no isolation rejection.
// - "?" types a question mark in a text field and in the editor (it used to open the shortcuts sheet); outside a
//   field it still opens the sheet.
// - Getting started "Add a task or a note" ticks only after a capture is written: a palette expense without Money
//   fails and does not tick it; a task does.
// - Import dialog (FV-10, FV-N17): "Choose a folder…" picks an Obsidian / Markdown folder in the native folder dialog,
//   it is recognised as a Markdown folder (no bogus size) and imported as one page named after the folder with its
//   notes and sub-folders under it (not spilled into the top of Documents); a folder without Markdown files says so
//   ("No Markdown files in this folder", not "Unsupported file"); "From Google" offers Google Docs and Google Sheets.
// - Export: a document's top-bar Export menu offers "Google Docs…", a spreadsheet's and a database's "Google
//   Sheets…", exactly once each; Settings, Connections no longer has the "Send to Google…" stop-gap.
// - ED-23: a document in Trash opens from its Trash row (the row's link, and an "Open" button at rest) read-only, with
//   "This page is in Trash" and Restore; Restore brings it back. Rows say where a page was in the 1.0 sidebar's words
//   ("From Documents"); a sub-page of a trashed page reads "Trash / <parent> / <page>", and the parent's row says
//   "With sub-pages" (the sub-page is not listed on its own). The Trash list shows pages deleted just before it opened
//   (6 rounds, each within 2 s), and pages deleted (or restored) elsewhere while it is open appear (or leave) without
//   leaving it.
// - Typed dates follow the date format setting: with Day / month / year, "@3/12" in the editor, "3/12" typed into a
//   database date cell and "3/12" in Tasks' quick add are 3 December (another day and month when 3 December is within
//   two days of the run: date mentions say Today / Tomorrow / Yesterday there); the quick add takes typing as soon as Tasks
//   opens (it was read-only while its database loaded, and keys typed then were lost).
// Ports: E2E_PORT (default 6300) and E2E_PORT + 1.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome, holdDevReloads } from '../lib/flows.mjs';

export const name = 'crosslane';

function ipc(s, cmd, req) {
  return s.execAsync(
    `const done=arguments[arguments.length-1];const r=Object.assign({},arguments[1]);` +
      `if(r.onEvent===true){r.onEvent='__CHANNEL__:'+window.__TAURI_INTERNALS__.transformCallback(()=>{})}` +
      `window.__TAURI_INTERNALS__.invoke(arguments[0],{req:r}).then(v=>done({ok:v===undefined?null:v}))` +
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
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${what}${last?.__err ? ` (${last.__err})` : ''}`);
}
/** Radix menus and selects open on pointerdown (a plain click() does not). */
const pointerDown = (s, css) =>
  s.exec(
    `const e=[...document.querySelectorAll(arguments[0])].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0});if(!e)return false;e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}));return true`,
    [css],
  );
const menuItems = (s) => s.exec(`return [...document.querySelectorAll('[role=menuitem]')].filter(e=>e.getBoundingClientRect().width>0).map(e=>e.textContent.trim())`);
const escape = async (s) => {
  await s.exec(`(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(300);
};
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
  // GTK completes a lone subfolder inline: drop the completion before Enter.
  execFileSync('xdotool', ['key', 'Delete']);
  await sleep(200);
  execFileSync('xdotool', ['key', 'Return']);
  await sleep(900);
  if (xWindow(title)) execFileSync('xdotool', ['key', 'Return']);
}
const hasXdotool = (() => {
  try {
    execFileSync('xdotool', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 6300);
  const app = process.env.ULTRANOTE_BIN;
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
    return ok;
  };

  // ── Harness: a blocked port is refused up front, before anything is spawned.
  const blocked = await desktopSession({ app, port: 5060, nativePort: 5061 }).then(
    (s) => (s.end(), 'started'),
    (e) => e.message,
  );
  check(/5060 is on Node's list of blocked ports/.test(blocked), `blocked port: ${blocked}`);

  const scratch = mkdtempSync(join(tmpdir(), 'crosslane-'));
  const s = await desktopSession({ app, port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: 'crosslane' });
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { name: 'Sam', apps: [], tasks: true });
    const ws = (await call(s, 'workspace_list', {}))[0].id;

    // ── The notification plugin's page-load check is answered (it was refused by the isolation hook).
    const perm = await waitFor(async () => {
      const p = await s.exec(`return window.Notification ? window.Notification.permission : 'none'`);
      return p !== 'default' ? p : null;
    }, 5000, 'Notification.permission to be answered').catch(() => 'default');
    check(perm === 'granted' || perm === 'denied', `Notification.permission after load: ${perm}`);

    // ── "?" in a text field and in the editor types a question mark.
    await u.route('#/home');
    await waitHome(s);
    const field = await s.find('.hm-capture-input');
    await s.click(field);
    await s.keys('Ready?');
    await sleep(300);
    const typed = await s.exec(`return document.querySelector('.hm-capture-input').value`);
    const sheetOpen = () => s.exec(`return [...document.querySelectorAll('[role=dialog]')].some(d=>/Keyboard shortcuts/.test(d.innerText))`);
    check(typed === 'Ready?', `"?" in the capture field: value "${typed}"`);
    check(!(await sheetOpen()), '"?" in the capture field opened the shortcuts sheet');
    await s.exec(`const i=document.querySelector('.hm-capture-input');i.blur()`);
    await s.exec(`document.querySelector('.hm-capture-input').value=''`);
    const doc = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Questions' })).meta;
    await u.route(`#/page/${doc.id}`);
    const pm = await waitFor(async () => ((await s.exec(`return !!document.querySelector('.ProseMirror')`)) ? true : null), 15000, 'the editor');
    if (pm) {
      await s.click(await s.find('.ProseMirror'));
      await sleep(200);
      await s.keys('Why not?');
      await sleep(400);
      const body = await s.exec(`return document.querySelector('.ProseMirror').innerText`);
      check(/Why not\?/.test(body), `"?" in the editor: "${body.slice(0, 80)}"`);
      check(!(await sheetOpen()), '"?" in the editor opened the shortcuts sheet');
    }
    // Outside a field "?" still opens the sheet.
    await s.exec(`document.activeElement?.blur?.()`);
    await u.route('#/home');
    await waitHome(s);
    await s.exec(`document.activeElement?.blur?.()`);
    await s.keys('?');
    const opened = await waitFor(async () => ((await sheetOpen()) ? true : null), 3000, 'the shortcuts sheet').catch(() => false);
    check(opened, '"?" outside a field no longer opens the shortcuts sheet');
    await escape(s);

    // ── Getting started "capture": not ticked by a capture that fails, ticked by one that is written.
    const ticked = async () => !!(await call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'capture' }).catch(() => null));
    check(!(await ticked()), 'Getting started "capture" was already ticked before any capture');
    const palette = async (text) => {
      await s.exec(`document.activeElement?.blur?.()`);
      await s.chord([KEY.ctrl], 'k');
      await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette');
      await s.type(await s.find('.cmdk-input'), text);
      await waitFor(async () => ((await s.exec(`return !!document.querySelector('[data-id="capture:row"], .cmdk-item')`)) ? true : null), 5000, 'the capture row');
      await sleep(700);
      await s.keys(KEY.enter);
      await sleep(1200);
    };
    await palette('-12.50 coffee');
    await escape(s);
    check(!(await ticked()), 'a failed expense capture (no Money) ticked "Add a task or a note"');
    await palette('t buy oat milk tomorrow');
    const tickedNow = await waitFor(async () => ((await ticked()) ? true : null), 5000, 'the capture tick').catch(() => false);
    check(tickedNow, 'a task captured from the palette did not tick "Add a task or a note"');
    await escape(s);

    // ── Import dialog: Choose a folder… (Obsidian / Markdown) and From Google.
    await u.route('#/settings/data');
    await u.click('Import…', { within: '.st-dialog' });
    await u.waitText('Drop a file here or click to choose', 8000);
    const pick = await u.text('[role=dialog]');
    await u.shot('import-pick');
    check(/Choose a folder/.test(pick) && /Obsidian vault or a folder of Markdown files/.test(pick), `Import dialog has no folder choice: ${pick.slice(0, 300)}`);
    check(/From Google/.test(pick) && /Google Docs/.test(pick) && /Google Sheets/.test(pick), `Import dialog has no Google entries: ${pick.slice(0, 300)}`);
    if (hasXdotool) {
      const vault = join(scratch, 'Garden vault');
      mkdirSync(join(vault, '.obsidian'), { recursive: true });
      mkdirSync(join(vault, 'Projects'), { recursive: true });
      writeFileSync(join(vault, '.obsidian', 'app.json'), '{}');
      writeFileSync(join(vault, 'Seeds.md'), '# Seeds\n\nSow in March. See [[Watering]].\n');
      writeFileSync(join(vault, 'Projects', 'Watering.md'), 'Twice a week in summer.\n');
      await u.click('Choose a folder…', { within: '[role=dialog]', selector: 'button' });
      const answered = await answerFolderDialog('Choose a folder to import', vault).then(
        () => true,
        (e) => (problems.push(`folder import (native dialog, reported and skipped): ${e.message}`), false),
      );
      if (answered) {
        const ready = await u.waitText('Markdown folder', 15000).then(() => true, () => false);
        check(ready, 'the chosen folder was not recognised as a Markdown folder');
        if (ready) {
          const card = await u.text('[role=dialog]');
          check(!/Markdown folder ·/.test(card), `the folder card shows a size: ${card.slice(0, 200)}`);
          await u.click('Import', { within: '[role=dialog]', selector: 'button' });
          const summary = await waitFor(async () => {
            const t = await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].pop();return d?d.innerText.replace(/\\s+/g,' '):''`);
            return /Imported /.test(t) ? t : null;
          }, 20000, 'the import summary').catch(() => '');
          check(/Imported “Garden vault”/.test(summary), `folder import summary: "${summary.slice(0, 160)}"`);
          // One page named after the folder at the top; the notes and sub-folders under it.
          const live = (await call(s, 'workspace_open', { id: ws })).pages.filter((p) => !p.deletedAt);
          const top = live.find((p) => p.title === 'Garden vault' && !p.parentId);
          const seeds = live.find((p) => p.title === 'Seeds');
          const projects = live.find((p) => p.title === 'Projects');
          const watering = live.find((p) => p.title === 'Watering');
          check(!!top && seeds?.parentId === top.id && projects?.parentId === top.id && watering?.parentId === projects?.id, `folder import tree: ${JSON.stringify(live.map((p) => [p.title, p.parentId === top?.id ? 'vault' : p.parentId ? 'nested' : 'top']))}`);
          await u.shot('import-folder-done');
        }
      }
    }
    // A folder without a single Markdown file says so, and offers another folder.
    if (hasXdotool) {
      await escape(s);
      await escape(s);
      const photos = join(scratch, 'Photos2026');
      mkdirSync(photos, { recursive: true });
      writeFileSync(join(photos, 'beach.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
      await u.route('#/settings/data');
      await u.click('Import…', { within: '.st-dialog' });
      await u.waitText('Drop a file here or click to choose', 8000);
      await u.click('Choose a folder…', { within: '[role=dialog]', selector: 'button' });
      const answered = await answerFolderDialog('Choose a folder to import', photos).then(
        () => true,
        (e) => (problems.push(`folder without Markdown (native dialog, reported and skipped): ${e.message}`), false),
      );
      if (answered) {
        const said = await waitFor(async () => {
          const t = await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].pop();return d?d.innerText:''`);
          return /No Markdown files|Unsupported/.test(t) ? t : null;
        }, 15000, 'the folder answer').catch(() => '');
        // The way out is another folder: the body names one ("an Obsidian vault or another folder"), the button picks it.
        const again = await s.exec(`const d=[...document.querySelectorAll('[role=dialog]')].pop();return d?[...d.querySelectorAll('button')].map(b=>b.textContent.trim()).filter(t=>/^Choose a.* folder/.test(t)):[]`);
        check(/No Markdown files in this folder/.test(said) && /Photos2026 has none/.test(said) && /another folder of Markdown files/.test(said) && again.length > 0 && !/Unsupported file/.test(said), `folder without Markdown: ${said.replace(/\s+/g, ' ').slice(0, 300)} (buttons: ${JSON.stringify(again)})`);
        await u.shot('import-folder-no-md');
      }
    }
    await escape(s);
    await escape(s);

    // ── Export to Google from the page's Export menu (pages, spreadsheets and databases), once each.
    const sheet = (await call(s, 'sheet_workbook_create', { workspaceId: ws, parentId: null, title: 'Budget sheet' })).page;
    const dbId = (await call(s, 'db_create', { workspaceId: ws, parentId: null, title: 'Reading list', inline: false })).page.id;
    for (const [id, want] of [
      [doc.id, 'Google Docs…'],
      [sheet.id, 'Google Sheets…'],
      [dbId, 'Google Sheets…'],
    ]) {
      await u.route(`#/page/${id}`);
      await waitFor(async () => ((await s.exec(`return !!document.querySelector('button[aria-label="Export"]')`)) ? true : null), 15000, 'the Export button').catch(() => null);
      await sleep(500);
      await pointerDown(s, 'button[aria-label="Export"]');
      const items = await waitFor(async () => {
        const m = await menuItems(s);
        return m.length ? m : null;
      }, 5000, 'the Export menu').catch(() => []);
      check(items.filter((t) => /^Google (Docs|Sheets)…$/.test(t)).length === 1 && items.includes(want), `Export menu of ${id}: ${JSON.stringify(items)}`);
      if (id === doc.id && items.includes(want)) {
        await s.exec(`[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Google Docs…').click()`);
        const dlg = await waitFor(async () => {
          const t = await s.exec(`return [...document.querySelectorAll('[role=dialog]')].map(d=>d.innerText).join(' ')`);
          return /Export to Google Docs/.test(t) && !/Checking your Google connection/.test(t) ? t : null;
        }, 10000, 'the Google Docs export dialog').catch(() => '');
        check(/Connect Google|connect your Google account/.test(dlg), `export dialog: ${dlg.slice(0, 200)}`);
        await u.shot('export-google-docs');
        await s.exec(`[...document.querySelectorAll('[role=dialog] button')].filter(b=>/^(Not now|Cancel)$/.test(b.textContent.trim())).pop()?.click()`);
        await sleep(400);
      }
      await escape(s);
    }
    await u.route('#/settings/connections');
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('[data-setting="google-docs-sheets"]')`)) ? true : null), 15000, 'Connections');
    const conn = await u.text('[data-setting="google-docs-sheets"]');
    check(!/Send to Google/.test(conn) && /Export at the top/.test(conn), `Connections Docs and Sheets row: ${conn}`);
    await escape(s);

    // ── ED-23: a document in Trash opens from its Trash row, read-only, with Restore.
    const old = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Old plan' })).meta;
    await call(s, 'page_delete', { ids: [old.id] });
    await u.route('#/trash');
    await u.waitText('Old plan', 5000).catch(() => check(false, 'Trash does not list "Old plan"'));
    const oldRow = await s.exec(`const r=[...document.querySelectorAll('.emp-trash-row')].find(r=>r.innerText.includes('Old plan'));return r?{text:r.innerText,open:[...r.querySelectorAll('button')].some(b=>b.textContent.trim()==='Open')}:null`);
    check(!!oldRow && /From Documents/.test(oldRow.text) && !/From Pages/.test(oldRow.text), `Trash row wording: ${JSON.stringify(oldRow)}`);
    check(!!oldRow?.open, 'a trashed document has no "Open" button at rest');
    const opener = await s.exec(`const b=[...document.querySelectorAll('[data-trash-open]')].find(b=>b.innerText.includes('Old plan'));if(!b)return false;b.click();return true`);
    check(opener, 'the Trash row of a document has no way to open it');
    if (opener) {
      const banner = await u.waitText('This page is in Trash.', 8000).then(() => true, () => false);
      check(banner, 'a trashed document opened without the "This page is in Trash" banner');
      const ro = await s.exec(`const t=document.querySelector('textarea, [data-page-title]');const pm=document.querySelector('.ProseMirror');return {title:t?(t.readOnly||t.getAttribute('contenteditable')==='false'):null,body:pm?pm.getAttribute('contenteditable'):null}`);
      check(ro.body === 'false', `a trashed document is editable: ${JSON.stringify(ro)}`);
      check(!(await u.has("This page doesn't exist")), 'a trashed document says it does not exist');
      const crumbs = await waitFor(async () => {
        const t = await s.exec(`return document.querySelector('nav[aria-label="Breadcrumbs"]')?.innerText ?? ''`);
        return /Trash/.test(t) && /Old plan/.test(t) ? t : null;
      }, 4000, 'the Trash breadcrumb').catch(async () => s.exec(`return document.querySelector('nav[aria-label="Breadcrumbs"]')?.innerText ?? ''`));
      check(/Trash/.test(crumbs) && /Old plan/.test(crumbs), `breadcrumbs of a trashed document: "${crumbs.replace(/\s+/g, ' ')}"`);
      await u.shot('trash-preview');
      await u.click('Restore', { selector: 'button' });
      await u.waitGone('This page is in Trash.', 8000).catch(() => check(false, 'Restore left the Trash banner'));
      const trash = await call(s, 'trash_list', { workspaceId: ws });
      check(!trash.some((p) => p.id === old.id), 'Restore from the banner left the page in Trash');
    }

    // A sub-page of a trashed page opens read-only too, with its trashed parent in the breadcrumb.
    {
      const parent = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Garden plan' })).meta;
      const child = (await call(s, 'page_create', { workspaceId: ws, parentId: parent.id, kind: 'doc', title: 'Tomatoes' })).meta;
      await call(s, 'page_delete', { ids: [parent.id] });
      await u.route(`#/page/${child.id}`);
      const crumbs = await waitFor(async () => {
        const t = await s.exec(`return document.querySelector('nav[aria-label="Breadcrumbs"]')?.innerText ?? ''`);
        return /Garden plan/.test(t) && /Tomatoes/.test(t) ? t : null;
      }, 6000, 'the sub-page breadcrumb').catch(async () => s.exec(`return document.querySelector('nav[aria-label="Breadcrumbs"]')?.innerText ?? ''`));
      check(/Trash[\s\S]*Garden plan[\s\S]*Tomatoes/.test(crumbs), `breadcrumbs of a trashed page's sub-page: "${crumbs.replace(/\s+/g, ' ')}"`);
      const ro = await s.exec(`const pm=document.querySelector('.ProseMirror');return pm?pm.getAttribute('contenteditable'):null`);
      check(ro === 'false', `a trashed page's sub-page is editable: ${ro}`);
      // The parent's Trash row says its sub-pages went with it (they are not listed on their own).
      await u.route('#/trash');
      const gardenRow = await waitFor(async () => {
        const t = await s.exec(`return [...document.querySelectorAll('.emp-trash-row')].map(r=>r.innerText).find(t=>t.includes('Garden plan')) ?? ''`);
        return t ? t : null;
      }, 5000, 'the Garden plan row').catch(() => '');
      check(/With sub-pages/.test(gardenRow) && /From Documents/.test(gardenRow), `Trash row of a page with sub-pages: "${gardenRow.replace(/\s+/g, ' ')}"`);
      const rows = await s.exec(`return [...document.querySelectorAll('.emp-trash-row')].map(r=>r.innerText)`);
      check(!rows.some((t) => /Tomatoes/.test(t)), 'Trash lists the sub-page on its own');
      await call(s, 'page_restore', { ids: [parent.id] });
    }

    // ── The Trash list shows what was deleted just before it opened (it used to come up empty now and then).
    for (let i = 0; i < 6; i++) {
      await u.route('#/home');
      await waitHome(s);
      const a = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: `Draft ${i} a` })).meta;
      const b = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: `Draft ${i} b` })).meta;
      await call(s, 'page_delete', { ids: [a.id, b.id] });
      const t0 = Date.now();
      await u.route('#/trash');
      const ok = await waitFor(async () => {
        const t = await s.exec(`return [...document.querySelectorAll('.emp-trash-row')].map(r=>r.innerText).join(' | ')`);
        return t.includes(`Draft ${i} a`) && t.includes(`Draft ${i} b`) ? true : null;
      }, 4000, 'the Trash list').catch(() => false);
      check(ok, `round ${i}: Trash did not list the two pages deleted just before it opened`);
      if (ok) check(Date.now() - t0 < 2000, `round ${i}: Trash took ${Date.now() - t0} ms to list its pages`);
    }
    // While Trash is open, a page deleted elsewhere appears without leaving it.
    const late = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Deleted while open' })).meta;
    await call(s, 'page_delete', { ids: [late.id] });
    const followed = await u.waitText('Deleted while open', 4000).then(() => true, () => false);
    check(followed, 'Trash did not show a page deleted while it was open');
    // And a page restored elsewhere while Trash is open leaves the list.
    await call(s, 'page_restore', { ids: [late.id] });
    // (Only the Trash rows count: the restored page is back in the sidebar.)
    const left = await waitFor(async () => {
      const t = await s.exec(`return [...document.querySelectorAll('.emp-trash-row')].map(r=>r.innerText).join(' | ')`);
      return t.includes('Deleted while open') ? null : true;
    }, 4000, 'the restored page to leave Trash').catch(() => false);
    check(left, 'Trash still lists a page restored while it was open');

    // ── Typed dates follow the date format setting: Day / month / year makes "@3/12" 3 December.
    const T = typedDate();
    await u.route('#/settings/general');
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('.st-dialog')`)) ? true : null), 10000, 'Settings');
    await u.click('More options', { within: '.st-dialog' }).catch(() => undefined);
    await sleep(400);
    // The kit Select is a popover: a click opens it.
    await s.exec(`const t=document.querySelector('[aria-label="Date format"]');t.scrollIntoView({block:'center'});t.click()`);
    await sleep(500);
    const picked = await s.exec(`const o=[...document.querySelectorAll('[role=option]')].find(o=>/Day \\/ month \\/ year/.test(o.innerText));if(!o)return false;o.click();return true`);
    check(picked, 'could not choose Day / month / year');
    await sleep(600);
    await escape(s);
    const dateDoc = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Dates' })).meta;
    await u.route(`#/page/${dateDoc.id}`);
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('.ProseMirror')`)) ? true : null), 15000, 'the editor');
    await s.click(await s.find('.ProseMirror'));
    await sleep(200);
    await s.keys(`Dentist @${T.typed}`);
    const menu = await waitFor(async () => {
      const t = await s.exec(`const m=document.querySelector('.emp-mention-menu, [data-mention-menu], [role=listbox]');return m?m.innerText:''`);
      return t ? t : null;
    }, 5000, 'the @ menu').catch(() => '');
    await sleep(300);
    await s.keys(KEY.enter);
    await sleep(600);
    const chip = await s.exec(`const c=[...document.querySelectorAll('.ProseMirror [data-type="mention"], .ProseMirror .emp-mention, .ProseMirror [data-mention]')].pop();return c?c.innerText:''`);
    await u.shot('date-dmy');
    // The chip reads the date in the chosen order (03/12/…); the saved mention is 3 December.
    const saved = await waitFor(async () => {
      const d = JSON.stringify((await call(s, 'page_get', { id: dateDoc.id })).doc);
      const m = /"(\d{4}-\d{2}-\d{2})[^"]*"/.exec(d.slice(d.indexOf('Dentist')));
      return m ? m[1] : null;
    }, 6000, 'the saved date mention').catch(() => '');
    check(saved.endsWith(T.iso) && new RegExp(`^\\w+, ${T.shown}/`).test(chip.trim()), `"@${T.typed}" with Day / month / year: saved ${saved}, chip "${chip.trim()}" (menu: ${menu.replace(/\s+/g, ' ').slice(0, 80)})`);

    // A database date cell reads "3/12" the same way: 3 December.
    {
      const vdb = await call(s, 'db_create', { workspaceId: ws, parentId: null, title: 'Visits', inline: false, properties: [{ name: 'Name', type: 'title' }, { name: 'When', type: 'date' }] });
      const when = vdb.schema.properties.find((p) => p.name === 'When').id;
      const row = await call(s, 'db_row_create', { databaseId: vdb.page.id, values: { [vdb.schema.database.primaryPropId]: { t: 'text', v: [{ text: 'Dentist' }] } } });
      const rowId = row.id ?? row.row?.id;
      await u.route(`#/page/${vdb.page.id}`);
      await waitFor(async () => ((await s.exec(`return document.querySelectorAll('[role=gridcell]').length`)) >= 2 ? true : null), 15000, 'the table');
      await sleep(600);
      const col = await s.exec(`return [...document.querySelectorAll('[role=columnheader]')].findIndex(h=>/When/.test(h.innerText))`);
      await s.exec(`const c=[...document.querySelectorAll('[role=gridcell][data-col="'+arguments[0]+'"]')][0];c&&c.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`, [col]);
      const editor = await waitFor(async () => ((await s.exec(`return !!document.querySelector('.edb-date-editor input')`)) ? true : null), 4000, 'the date cell editor').catch(() => false);
      if (check(editor, 'the date cell editor did not open')) {
        await s.keys(T.typed);
        await sleep(200);
        await s.keys(KEY.enter);
        const saved = await waitFor(async () => {
          const r = await call(s, 'db_row_get', { id: rowId });
          const v = (r.row ?? r).values?.[when]?.v?.start ?? null;
          return v && (v.includes(T.iso) || v.includes(T.isoSwapped)) ? v : null;
        }, 6000, 'the saved date').catch(() => '');
        check(saved.includes(T.iso), `"${T.typed}" typed in a date cell with Day / month / year saved ${saved}`);
        await escape(s);
      }
    }

    // Tasks' quick add reads "3/12" the same way: 3 December, and takes typing as soon as Tasks opens.
    const tasksApp = (await call(s, 'lifeapp_instances', { workspaceId: ws })).find((i) => i.appId === 'life-os');
    if (check(!!tasksApp, 'Tasks is not installed')) {
      // Every frame for 1.5 s from the navigation: where the quick add field is.
      await s.exec(`window.__qaTops=[];let n=0;const tick=()=>{const f=document.querySelector('input[aria-describedby="lo-quickadd-help"]');if(f){const t=Math.round(f.getBoundingClientRect().top);if(window.__qaTops[window.__qaTops.length-1]!==t)window.__qaTops.push(t)}if(++n<90)requestAnimationFrame(tick)};requestAnimationFrame(tick)`);
      await u.route(`#/app/${tasksApp.id}`);
      const qa = await waitFor(async () => ((await s.exec(`return !!document.querySelector('input[aria-describedby="lo-quickadd-help"]')`)) ? true : null), 15000, 'Tasks quick add').catch(() => false);
      if (!qa) await u.shot('no-quick-add');
      if (check(qa, `Tasks has no quick add field (at ${await s.exec('return location.hash')})`)) {
        // Typed at once, without waiting for anything to load: the field is never read-only before its database is.
        const ro = await s.exec(`return document.querySelector('input[aria-describedby="lo-quickadd-help"]').readOnly`);
        check(ro === false, 'Tasks quick add is read-only when it appears');
        // And it doesn't move once it is there (the header's counts arriving used to push it 19px down, so a click
        // aimed at it landed beside it and the typing was lost).
        await sleep(600);
        const tops = await s.exec('return window.__qaTops || []');
        check(tops.length > 0 && new Set(tops).size === 1, `Tasks quick add moved after it appeared: ${tops.join(', ')}`);
        await s.click(await s.find('input[aria-describedby="lo-quickadd-help"]'));
        await s.keys(`Call mum ${T.typed}`);
        const value = await s.exec(`return document.querySelector('input[aria-describedby="lo-quickadd-help"]').value`);
        check(value === `Call mum ${T.typed}`, `Tasks quick add kept "${value}" of "Call mum ${T.typed}"`);
        const help = await waitFor(async () => {
          const t = await s.exec(`return document.querySelector('#lo-quickadd-help')?.innerText ?? ''`);
          return new RegExp(`\\b(${T.month}|${T.wrongMonth})\\b`).test(t) ? t : null;
        }, 4000, 'the quick add preview').catch(() => '');
        check(help.includes(T.month) && new RegExp(`\\b${T.day}\\b`).test(help) && !help.includes(T.wrongMonth), `Tasks quick add "${T.typed}" with Day / month / year: ${help.replace(/\s+/g, ' ').slice(0, 120)}`);
        await s.exec(`const i=document.querySelector('input[aria-describedby="lo-quickadd-help"]');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'');i.dispatchEvent(new Event('input',{bubbles:true}))`);
      }
    }

    // ── Reload: the notification check is answered again and nothing is refused by the isolation hook.
    await u.route('#/home');
    await waitHome(s);
    await s.exec('location.reload()');
    await sleep(1500);
    await waitBoot(s, u);
    await holdDevReloads(s);
    await waitHome(s).catch(() => undefined);
    const perm2 = await waitFor(async () => {
      const p = await s.exec(`return window.Notification ? window.Notification.permission : 'none'`);
      return p !== 'default' ? p : null;
    }, 5000, 'Notification.permission after reload').catch(() => 'default');
    check(perm2 === 'granted' || perm2 === 'denied', `Notification.permission after reload: ${perm2}`);
    await sleep(1000);
    const errs = await u.errors();
    check(!errs.some((e) => /isolation|not allowed/i.test(e)), `errors after reload: ${errs.join(' | ').slice(0, 400)}`);
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('fail').catch(() => undefined);
  } finally {
    await endSession(s);
    rmSync(scratch, { recursive: true, force: true });
  }
  return problems;
}

/**
 * The day and month the date-format checks type ("3/12" for 3 December with Day / month / year). Both orders must be
 * real, different dates (so the setting shows), and the date must not be within two days of today in any nearby year:
 * date mentions say Today, Tomorrow or Yesterday there instead of the date (on 2 December, "@3/12" reads "Tomorrow").
 */
function typedDate(now = new Date()) {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const near = (d, m) => [-1, 0, 1].some((dy) => Math.abs(new Date(now.getFullYear() + dy, m - 1, d, 12) - now) < 2.5 * 864e5);
  const [day, mon] = [[3, 12], [5, 11], [7, 10], [9, 4]].find(([d, m]) => !near(d, m));
  const pad = (n) => String(n).padStart(2, '0');
  return {
    day,
    typed: `${day}/${mon}`,
    shown: `${pad(day)}/${pad(mon)}`,
    iso: `-${pad(mon)}-${pad(day)}`,
    isoSwapped: `-${pad(day)}-${pad(mon)}`,
    month: MONTHS[mon - 1],
    wrongMonth: MONTHS[day - 1],
  };
}
