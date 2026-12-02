// Home's Recent list and "Edited …" times on the real Rust backend (fix round 1: e2e-a#11, walk-plain#4/#5,
// walk-enc#6/#16).
//
//   - a project in Recent shows the project glyph, as in the sidebar (e2e-a#11);
//   - spreadsheets and databases you opened stay in Recent across a restart, in the same order, and a page Home only
//     reads in the background (the Getting Started checklist) does not jump to the top (walk-plain#4, walk-enc#6);
//   - Recent's times run in the same order as its rows (walk-plain#4);
//   - typing in a document a minute after opening it (and after its last edit): the top bar says "Edited just now"
//     (not "Edited 1m ago"), and the project's Contents and Home's Recent show the new time at once; Recent lists
//     pages by when they were last used, opened or edited (walk-plain#5, walk-enc#16, review fix1-shell #1);
//   - a spreadsheet edit moves its edited time everywhere: the project's Contents row and the top bar say "Edited
//     just now", and it goes to the top of Recent (review fix1-shell #2);
//   - a new database row moves the database's edited time: the project's Contents row and the top bar say "Edited
//     just now" (review fix1-shell r2 #2);
//   - a page moved to Trash and restored keeps its place in Recent, in the session and after a restart (review
//     fix1-shell #5), and when it is restored from the Trash page after a relaunch (review fix1-shell r2 #1);
//   - Getting Started ticking itself ("/" in another document ticks "Add a heading, list or table") does not move it
//     up Recent: the person did not open or edit it; with Getting Started open, Ctrl+K ticks "Find anything" and the
//     top bar does not say "Edited" (review fix1-shell r4 #2);
//   - the `@` menu's recent pages are live pages: with three recent pages in Trash it still lists five (six less
//     the page it is typed in), in the session and after a relaunch (review fix1-shell r4 #1).
//
// Port: E2E_PORT (default 4740; the native port is E2E_PORT + 1).
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, waitBoot, waitHome } from '../lib/flows.mjs';
import { clickRow, firstRun, nativeClick } from '../lib/shell.mjs';

export const name = 'shell-projects-recent';

const APP = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';
const PROJECT = 'Garden plan';
const DOC = 'Seed list';
const DB = 'Seed tracker';

async function until(fn, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(200);
  }
  return v;
}

/** Home's Recent rows: title, time label and whether the glyph is the project (folder) glyph. */
const recent = (s) =>
  s.exec(
    `const sec=document.querySelector('.hm-page section[aria-label="Recent"]');if(!sec)return [];` +
      `return [...sec.querySelectorAll('.hm-row')].map(r=>{const svg=r.querySelector('.hm-row-icon svg');return {title:r.querySelector('.hm-row-title')?.textContent.trim(),time:r.querySelector('.hm-row-meta')?.textContent.trim(),glyph:svg?String(svg.getAttribute('class')||''):''}})`,
  );

/** Minutes behind a relative label ("just now" 0, "3m ago" 3, "2h ago" 120); null when it is not one. */
function minutesOf(label) {
  if (label === 'just now') return 0;
  const m = /^(\d+)([smhd]) ago$/.exec(label || '');
  if (!m) return null;
  return Number(m[1]) * { s: 1 / 60, m: 1, h: 60, d: 1440 }[m[2]];
}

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

/** Types into the spreadsheet's first cell through the backend, as the grid does. */
async function editSheet(s, workbookId, text) {
  const wb = await call(s, 'sheet_workbook_get', { id: workbookId });
  await call(s, 'sheet_set_cells', { sheetId: wb.sheets[0].id, edits: [{ row: 0, col: 0, input: text }], visible: { r0: 0, c0: 0, r1: 20, c1: 5 } });
}

/** The "Edited …" label of a row in the open project's Contents. */
const contentsEdited = (s, title) =>
  s.exec(`const r=[...document.querySelectorAll('.emp-project-row')].find(x=>x.querySelector('.title')?.textContent.trim()===arguments[0]);return r?r.querySelector('.edited')?.textContent.trim():null`, [title]);

const hashId = (s) => s.exec(`const m=/[#/](?:page|sheet|db)\\/([^/?]+)/.exec(location.hash);return m?m[1]:null`);

async function goHome(s) {
  await s.exec(`location.hash='#/home'`);
  await waitHome(s, 20000);
  await sleep(600);
}

/** Opens a document and waits for its editor. */
async function openPage(s, id) {
  await s.exec(`location.hash='#/page/'+arguments[0]`, [id]);
  await until(() => s.exec(`return location.hash.includes(arguments[0])&&!!document.querySelector('.ProseMirror')`, [id]), 10000);
  await sleep(600);
}

/** Puts the caret at the end of the open document's body. */
const bodyEnd = (s) => s.exec(`const p=document.querySelector('.ProseMirror');p.focus();const sel=getSelection();sel.selectAllChildren(p);sel.collapseToEnd()`);

/** The `@` menu's "Recent pages" rows, in order (null while the menu is closed). */
const mentionRecents = (s) =>
  s.exec(
    `const l=document.querySelector('.emp-mention-menu .emp-slash-list');if(!l)return null;let g='';const out=[];` +
      `for(const el of l.children){if(el.classList.contains('emp-slash-header'))g=el.textContent.trim();else if(el.classList.contains('emp-mention-item')&&g==='Recent pages')out.push(el.querySelector('.emp-mention-item-title')?.textContent.trim())}return out`,
  );

/** Types `@` on a new line of the document `id` and reads the menu's recent pages; closes the menu again. */
async function mentionIn(s, u, id, shot) {
  await openPage(s, id);
  await bodyEnd(s);
  await s.keys(KEY.enter);
  await sleep(200);
  await s.keys('@');
  const rows = await until(async () => {
    const r = await mentionRecents(s);
    return r && r.length ? r : null;
  }, 5000);
  await u.shot(shot);
  await s.keys(KEY.escape);
  await sleep(300);
  return rows ?? [];
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4740);
  const problems = [];
  const launch = async (dataHome, prefix) => {
    const s = await desktopSession({ app: APP, port, nativePort: port + 1, dataHome });
    const u = ui(s, { shotsDir: shots, prefix: `${name}-${prefix}` });
    await waitBoot(s, u);
    return { s, u };
  };

  let { s, u } = await launch(undefined, '1');
  const home = s.dataHome;
  let before = [];
  const notes = {};
  try {
    await firstRun(s, u, { apps: [] });
    await waitHome(s);

    // A project, and a document inside it with a body.
    await nativeClick(s, 'aside.emp-sidebar .emp-sb-new');
    await u.click('Project', { selector: '[role=menuitem]' });
    await u.waitText('Nothing in this project yet');
    await sleep(400);
    await s.keys(PROJECT);
    await sleep(800);
    await u.click('New document', { within: '.emp-project-empty' });
    await until(() => s.exec(`const a=document.activeElement;return !!a&&a.matches('textarea.emp-title')&&a.value===''`));
    await s.keys(DOC + KEY.enter);
    await sleep(400);
    await s.keys('Tomatoes and basil');
    const docId = await hashId(s);
    const docEditedAt = Date.now();
    await sleep(1500);

    // A spreadsheet and a database at the top level.
    await nativeClick(s, 'aside.emp-sidebar .emp-sb-new');
    await u.click('Spreadsheet', { selector: '[role=menuitem]' });
    await until(() => s.exec(`return /#\\/sheet\\//.test(location.hash)&&!!document.querySelector('.emp-sheet, [data-sheet-grid], canvas')`), 15000);
    const sheetId = await hashId(s);
    await sleep(800);
    // Into the project, so its Contents list it (its edited time is checked there a minute later).
    await clickRow(s, 'Projects', PROJECT);
    await sleep(500);
    const projectId = await hashId(s);
    if (projectId && sheetId) await call(s, 'page_move', { id: sheetId, parentId: projectId }).catch((e) => problems.push(`could not move the sheet into the project: ${e}`));
    await goHome(s);
    await nativeClick(s, 'aside.emp-sidebar .emp-sb-new');
    await u.click('Database', { selector: '[role=menuitem]' });
    await until(() => s.exec(`return /#\\/db\\//.test(location.hash)`), 15000);
    const dbId = await hashId(s);
    await until(() => s.exec(`return !!document.activeElement&&document.activeElement.matches('.edb-page-title')`), 6000);
    // Enter saves the name (the title saves on Enter or blur; a scripted route change below is neither).
    await s.keys(DB + KEY.enter);
    await until(() => s.exec(`return [...document.querySelectorAll('aside.emp-sidebar [role=treeitem]')].some(e=>e.getAttribute('aria-label')===arguments[0])`, [DB]), 6000);
    await sleep(400);
    if (!docId || !sheetId || !dbId) problems.push(`could not create the pages: ${JSON.stringify({ docId, sheetId, dbId })}`);
    // Into the project too, so its Contents list it (its edited time is checked there after a new row).
    if (projectId && dbId) await call(s, 'page_move', { id: dbId, parentId: projectId }).catch((e) => problems.push(`could not move the database into the project: ${e}`));

    // Visit: the project, the sheet, the database; then Home.
    await clickRow(s, 'Projects', PROJECT);
    await sleep(700);
    await s.exec(`location.hash='#/sheet/'+arguments[0]`, [sheetId]);
    await sleep(1200);
    await s.exec(`location.hash='#/db/'+arguments[0]`, [dbId]);
    await sleep(1200);
    await goHome(s);
    let rows = await recent(s);
    await u.shot('recent-1');
    const titles = rows.map((r) => r.title);
    if (titles[0] !== DB || titles[1] !== 'Untitled spreadsheet' || titles[2] !== PROJECT) {
      problems.push(`Recent after visiting project, sheet and database: ${JSON.stringify(titles)}`);
    }
    // e2e-a#11: the project shows the project glyph.
    const proj = rows.find((r) => r.title === PROJECT);
    if (!proj || !/folder/.test(proj.glyph)) problems.push(`the project in Recent does not show the project glyph: ${JSON.stringify(proj)}`);

    // walk-plain#5 / walk-enc#16 / review #1: open the document, stay a minute (past its last edit too), then type.
    await s.exec(`location.hash='#/page/'+arguments[0]`, [docId]);
    await until(() => s.exec(`return !!document.querySelector('.ProseMirror')`), 10000);
    const wait = Math.max(docEditedAt, Date.now()) + 62_000 - Date.now();
    if (wait > 0) await sleep(wait);
    await s.exec(`const p=document.querySelector('.ProseMirror');p.focus();const sel=getSelection();sel.selectAllChildren(p);sel.collapseToEnd()`);
    await s.keys(' and peppers');
    const label = await until(() => s.exec(`const e=document.querySelector('.emp-edited');return e?e.textContent.trim():null`), 6000);
    await u.shot('edited-label');
    if (label !== 'Edited just now') problems.push(`top bar after typing a minute after the last edit: ${JSON.stringify(label)} (want "Edited just now")`);
    await sleep(1500);
    // The project's Contents show the new time at once.
    await clickRow(s, 'Projects', PROJECT);
    const contentsTime = await until(() => contentsEdited(s, DOC), 6000);
    if (contentsTime !== 'Edited just now') problems.push(`project Contents after the edit: ${JSON.stringify(contentsTime)} (want "Edited just now")`);

    // Review #2: a spreadsheet edit (the sheet was last changed over a minute ago) shows at once in the Contents.
    const sheetBefore = await until(() => contentsEdited(s, 'Untitled spreadsheet'), 6000);
    if (sheetBefore === 'Edited just now') problems.push('the spreadsheet already reads "Edited just now" before its edit (the check proves nothing)');
    await editSheet(s, sheetId, '12');
    const sheetAfter = await until(async () => ((await contentsEdited(s, 'Untitled spreadsheet')) === 'Edited just now' ? 'Edited just now' : null), 4000);
    await u.shot('contents-after-sheet-edit');
    if (sheetAfter !== 'Edited just now') problems.push(`project Contents after a spreadsheet edit: ${JSON.stringify(await contentsEdited(s, 'Untitled spreadsheet'))} (want "Edited just now")`);
    // …and in the top bar while the spreadsheet is open.
    await s.exec(`location.hash='#/sheet/'+arguments[0]`, [sheetId]);
    await until(() => s.exec(`return !!document.querySelector('.emp-wb-title')`), 10000);
    await sleep(3500); // past any "Edited" label from opening it
    await editSheet(s, sheetId, '13');
    const sheetLabel = await until(() => s.exec(`const e=document.querySelector('.emp-edited');return e?e.textContent.trim():null`), 4000);
    await u.shot('sheet-edited-label');
    if (sheetLabel !== 'Edited just now') problems.push(`top bar after a spreadsheet edit: ${JSON.stringify(sheetLabel)} (want "Edited just now")`);
    await sleep(500);

    // Review r2 #2: a new row (the database was last changed over a minute ago) moves the database's edited time, in
    // the project's Contents at once and in the top bar while it is open.
    const schema = await call(s, 'db_get_schema', { id: dbId });
    const titleProp = schema?.properties?.find((p) => p.type === 'title')?.id;
    const addRow = (text) => call(s, 'db_row_create', { databaseId: dbId, values: { [titleProp]: { t: 'text', v: [{ text }] } } });
    await clickRow(s, 'Projects', PROJECT);
    const dbBefore = await until(() => contentsEdited(s, DB), 6000);
    if (!dbBefore || dbBefore === 'Edited just now') problems.push(`the database's Contents row before its new row: ${JSON.stringify(dbBefore)} (want an older time; the check proves nothing)`);
    await addRow('Tomato seeds');
    const dbAfter = await until(async () => ((await contentsEdited(s, DB)) === 'Edited just now' ? 'Edited just now' : null), 4000);
    await u.shot('contents-after-db-row');
    if (dbAfter !== 'Edited just now') problems.push(`project Contents after a new database row: ${JSON.stringify(await contentsEdited(s, DB))} (want "Edited just now")`);
    await s.exec(`location.hash='#/db/'+arguments[0]`, [dbId]);
    await until(() => s.exec(`return !!document.querySelector('.edb-page-title')`), 10000);
    await sleep(3500); // past any "Edited" label from opening it
    await addRow('Basil seeds');
    const dbLabel = await until(() => s.exec(`const e=document.querySelector('.emp-edited');return e?e.textContent.trim():null`), 4000);
    await u.shot('db-edited-label');
    if (dbLabel !== 'Edited just now') problems.push(`top bar after a new database row: ${JSON.stringify(dbLabel)} (want "Edited just now")`);
    await sleep(500);

    await goHome(s);
    rows = await recent(s);
    await u.shot('recent-2');
    // Last used first: the database (a row added last), the project (opened again to read its Contents after the
    // spreadsheet edits), the spreadsheet, the document.
    if (rows[0]?.title !== DB || rows[1]?.title !== PROJECT || rows[2]?.title !== 'Untitled spreadsheet' || rows[3]?.title !== DOC) {
      problems.push(`Recent after the edits (database, project, spreadsheet, then the edited document): ${JSON.stringify(rows.map((r) => `${r.title} ${r.time}`))}`);
    }
    // Opened over a minute before it was typed in: Recent shows when it was edited, not when it was opened.
    if (rows.find((r) => r.title === DOC)?.time !== 'just now') problems.push(`Recent time of the edited document: ${JSON.stringify(rows.find((r) => r.title === DOC))} (want "just now")`);
    // Times run in the same order as the rows.
    const mins = rows.map((r) => minutesOf(r.time));
    if (mins.some((m) => m === null)) problems.push(`Recent times that are not relative times: ${JSON.stringify(rows.map((r) => r.time))}`);
    for (let i = 1; i < mins.length; i++) {
      if (mins[i] !== null && mins[i - 1] !== null && mins[i] < mins[i - 1]) {
        problems.push(`Recent times out of order: ${JSON.stringify(rows.map((r) => `${r.title} ${r.time}`))}`);
        break;
      }
    }
    // Review #5: to Trash and back keeps the document's place, here and (below) after a restart.
    await call(s, 'page_delete', { ids: [docId] });
    await sleep(600);
    if ((await recent(s)).some((r) => r.title === DOC)) problems.push('a page in Trash is still listed in Recent');
    await call(s, 'page_restore', { ids: [docId] });
    await sleep(800);
    const restored = await recent(s);
    if (JSON.stringify(restored.map((r) => r.title)) !== JSON.stringify(rows.map((r) => r.title))) {
      problems.push(`Recent after Trash and Restore: ${JSON.stringify(restored.map((r) => r.title))} (was ${JSON.stringify(rows.map((r) => r.title))})`);
    }
    before = restored.map((r) => r.title);
    // Review r2 #1: to Trash again, to be restored after the relaunch below.
    await call(s, 'page_delete', { ids: [docId] });
    await sleep(600);
    problems.push(...(await u.errors()).map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
  }

  // Restart on the same data: the same pages in the same order (spreadsheets and databases too).
  ({ s, u } = await launch(home, '2'));
  try {
    await waitHome(s, 60000);
    await sleep(1500);
    const after = (await recent(s)).map((r) => r.title);
    await u.shot('recent-after-restart');
    // The same pages in the same order, less the document, which is in Trash.
    const trashedBefore = before.filter((t) => t !== DOC);
    if (JSON.stringify(after) !== JSON.stringify(trashedBefore)) problems.push(`Recent changed across a restart: before ${JSON.stringify(trashedBefore)} (the document in Trash), after ${JSON.stringify(after)}`);
    if (after[0] === 'Getting Started') problems.push('after a restart Getting Started jumped to the top of Recent');
    // Review r2 #1: restored from the Trash page after the relaunch, it is back in Recent where it was, at once.
    await s.exec(`location.hash='#/trash'`);
    const restoreBtn = `button[aria-label="Restore “${DOC}”"]`;
    await until(() => s.exec(`return !!document.querySelector(arguments[0])`, [restoreBtn]), 10000);
    if (!(await nativeClick(s, restoreBtn))) problems.push(`no Restore button for "${DOC}" on the Trash page`);
    await until(() => s.exec(`return !document.querySelector(arguments[0])`, [restoreBtn]), 6000);
    await sleep(600);
    await goHome(s);
    const back = (await recent(s)).map((r) => r.title);
    await u.shot('recent-after-restart-restore');
    if (JSON.stringify(back) !== JSON.stringify(before)) problems.push(`Recent after restoring from Trash after a relaunch: ${JSON.stringify(back)} (want ${JSON.stringify(before)})`);

    // Review fix1-shell r4 #2: a block added with "/" in a new document ticks "Add a heading, list or table" on
    // Getting Started. The document goes first in Recent; Getting Started stays where it was (it was not used).
    const ws = (await call(s, 'workspace_list', {}))[0].id;
    const note = async (title) => (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title })).meta.id;
    if (await call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'try_slash' })) problems.push('"Add a heading, list or table" was ticked before "/" was used (the check proves nothing)');
    if (!back.includes('Getting Started')) problems.push(`Getting Started is not in Recent before the tick (the check proves nothing): ${JSON.stringify(back)}`);
    notes[1] = await note('Note 1');
    await openPage(s, notes[1]);
    await bodyEnd(s);
    await s.keys('Shopping');
    await s.keys(KEY.enter);
    await sleep(300);
    await s.keys('/');
    await until(() => s.exec(`return !!document.querySelector('.emp-slash [role=option]')`), 4000);
    await sleep(300);
    await s.keys(KEY.enter);
    const ticked = await until(() => call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'try_slash' }), 8000);
    if (!ticked) problems.push('a block added with "/" did not tick "Add a heading, list or table" (the check proves nothing)');
    await sleep(1500);
    await goHome(s);
    const afterSlash = await recent(s);
    await u.shot('recent-after-slash-tick');
    const wantSlash = ['Note 1', ...back].slice(0, afterSlash.length);
    if (JSON.stringify(afterSlash.map((r) => r.title)) !== JSON.stringify(wantSlash)) {
      problems.push(`Recent after "/" in Note 1 ticked Getting Started: ${JSON.stringify(afterSlash.map((r) => `${r.title} ${r.time}`))} (want ${JSON.stringify(wantSlash)}: Getting Started stays where it was)`);
    }
    const gsRow = afterSlash.find((r) => r.title === 'Getting Started');
    if (gsRow && gsRow.time === 'just now') problems.push(`Getting Started reads "just now" in Recent after the app ticked it: ${JSON.stringify(gsRow)}`);

    // Review fix1-shell r4 #1: open Notes 2 to 7, then Note 1 again; Notes 5, 6 and 7 go to Trash. Typing `@` in
    // Note 1 lists five recent pages (six, less Note 1 itself), none of them in Trash.
    for (let i = 2; i <= 7; i++) {
      notes[i] = await note(`Note ${i}`);
      await openPage(s, notes[i]);
    }
    await openPage(s, notes[1]);
    await call(s, 'page_delete', { ids: [notes[5], notes[6], notes[7]] });
    await sleep(600);
    const inSession = await mentionIn(s, u, notes[1], 'mention-in-session');
    const trashed = ['Note 5', 'Note 6', 'Note 7'];
    if (inSession.length !== 5 || JSON.stringify(inSession.slice(0, 3)) !== JSON.stringify(['Note 4', 'Note 3', 'Note 2']) || inSession.some((t) => trashed.includes(t))) {
      problems.push(`"@" in Note 1 with Notes 5-7 in Trash lists ${JSON.stringify(inSession)} (want five live pages, starting Note 4, Note 3, Note 2)`);
    }
    problems.push(...(await u.errors()).map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
  }

  // Review fix1-shell r4 #1 after a relaunch (the stored recents keep pages in Trash, for Restore): `@` in Note 2
  // lists Note 1, Note 4, Note 3 and two more live pages.
  ({ s, u } = await launch(home, '3'));
  try {
    await waitHome(s, 60000);
    await sleep(1000);
    if (notes[2]) {
      const relaunched = await mentionIn(s, u, notes[2], 'mention-after-relaunch');
      if (relaunched.length !== 5 || JSON.stringify(relaunched.slice(0, 3)) !== JSON.stringify(['Note 1', 'Note 4', 'Note 3']) || relaunched.some((t) => ['Note 5', 'Note 6', 'Note 7'].includes(t))) {
        problems.push(`after a relaunch "@" in Note 2 lists ${JSON.stringify(relaunched)} (want five live pages, starting Note 1, Note 4, Note 3)`);
      }
    }

    // Review fix1-shell r4 #2, with Getting Started open: Ctrl+K ticks "Find anything" on the page in front of the
    // person. The to-do ticks; the top bar does not say "Edited" (the app ticked it), and the page keeps its time.
    const gs = (await call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'tour' }))?.pageId;
    if (!gs) problems.push('no Getting Started page in the tour map');
    else if (await call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'open_palette' })) problems.push('"Find anything" was ticked before Ctrl+K (the check proves nothing)');
    else {
      const gsBefore = (await call(s, 'page_get', { id: gs })).meta.updatedAt;
      await openPage(s, gs);
      await sleep(3500); // past any "Edited" label from opening it
      await s.exec(`window.__r4Edited=null;window.__r4Obs?.disconnect();window.__r4Obs=new MutationObserver(()=>{const e=document.querySelector('.emp-edited');if(e&&!window.__r4Edited)window.__r4Edited=e.textContent.trim()});window.__r4Obs.observe(document.body,{subtree:true,childList:true,characterData:true})`);
      await s.chord([KEY.ctrl], 'k');
      await until(() => s.exec(`return !!document.querySelector('[role=dialog] input')`), 4000);
      await sleep(400);
      await s.keys(KEY.escape);
      const ticked = await until(() => call(s, 'kv_get', { ns: 'ui.gettingStarted', key: 'open_palette' }), 6000);
      if (!ticked) problems.push('Ctrl+K did not tick "Find anything" (the check proves nothing)');
      await sleep(2500);
      const flashed = await s.exec(`window.__r4Obs?.disconnect();return window.__r4Edited`);
      await u.shot('gs-open-after-tick');
      if (flashed) problems.push(`the top bar said ${JSON.stringify(flashed)} on Getting Started after the app ticked "Find anything" (the person did not edit it)`);
      const gsAfter = await call(s, 'page_get', { id: gs });
      if (gsAfter.meta.updatedAt !== gsBefore) problems.push(`the app's tick moved Getting Started's edited time (${gsBefore} -> ${gsAfter.meta.updatedAt})`);
      const doneOnPage = await s.exec(`return [...document.querySelectorAll('.ProseMirror li[data-type=taskItem], .ProseMirror [data-checked]')].map(e=>e.getAttribute('data-checked'))`);
      console.log(`  Getting Started to-dos on the open page after Ctrl+K: ${JSON.stringify(doneOnPage)}`);
    }
    problems.push(...(await u.errors()).map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
  }
  return problems;
}
