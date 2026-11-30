// Documents, databases and spreadsheets on the real desktop backend (Ultranote 1.0 data lane):
//   1. a document with several block types survives a restart;
//   2. a database gets rows, then Board and Calendar views and a grouped table show them;
//   3. a spreadsheet computes formulas, a spill included, and its status bar sums a selection;
//   4. duplicating a database page copies its rows;
//   5. a CSV file imports as a new database (native file dialog); built-in templates apply;
//   6. after a restart the document, the rows and the spreadsheet values are still there.
// Port: E2E_PORT (default 4630; the native port is E2E_PORT + 1).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome } from '../lib/flows.mjs';
import { nativeClick } from '../lib/shell.mjs';

export const name = 'data';

/** Calls a backend command the way the app does (Tauri IPC through the isolation frame). */
async function invoke(s, cmd, req) {
  const r = await s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:true,v:v===undefined?null:JSON.parse(JSON.stringify(v))}),e=>done({ok:false,e:JSON.stringify(e)}))`,
    [cmd, req],
  );
  if (!r.ok) throw new Error(`${cmd}: ${r.e}`);
  return r.v;
}

const text = (s, css) => s.exec(`return [...document.querySelectorAll(arguments[0])].map(e=>e.innerText.trim()).filter(Boolean)`, [css]);
const routeId = async (s) => (await s.exec('return location.hash')).split('/')[2] ?? '';

async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    last = await fn().catch((e) => (last = e));
    if (last === true) return true;
    await sleep(250);
  }
  throw new Error(`timed out: ${what}${last && last !== false ? ` (${last.message ?? last})` : ''}`);
}

function findWindow(title) {
  try {
    const out = execFileSync('xdotool', ['search', '--onlyvisible', '--name', title], { encoding: 'utf8' }).trim();
    return out.split('\n').filter(Boolean).pop() ?? null;
  } catch {
    return null;
  }
}

/** Answer a native GTK open dialog with `path` (location bar: Ctrl+L, type, Enter). */
async function answerOpenDialog(path) {
  let win = null;
  const t0 = Date.now();
  while (!win && Date.now() - t0 < 15000) {
    win = findWindow('^(Open|Open File|Select File)');
    if (!win) await sleep(250);
  }
  if (!win) throw new Error('the native open dialog did not appear');
  await sleep(1200);
  execFileSync('xdotool', ['windowactivate', '--sync', win]);
  await sleep(300);
  execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+l']);
  await sleep(300);
  execFileSync('xdotool', ['type', '--delay', '12', path]);
  await sleep(300);
  execFileSync('xdotool', ['key', 'Return']);
}

async function newThing(s, u, label) {
  await nativeClick(s, '.emp-sb-new');
  await u.click(label, { within: '[role=menu]' });
}

const ROW = (name) => ({ t: 'text', v: [{ text: name }] });

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4630);
  const app = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';
  const dataHome = mkdtempSync(join(tmpdir(), 'ultranote-e2e-data-'));
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  let s = await desktopSession({ app, port, nativePort: port + 1, dataHome });
  let u = ui(s, { shotsDir: shots, prefix: name });
  const ids = {};
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { tasks: false });
    const ws = (await invoke(s, 'workspace_list', {}))[0].id;

    // ── 1. A document with several block types
    await newThing(s, u, 'Document');
    await waitFor(() => s.exec(`return document.activeElement && document.activeElement.closest('.emp-page-head') !== null`), 8000, 'the new page title has focus');
    await s.keys('Field notes');
    await s.keys(KEY.enter);
    await sleep(300);
    for (const line of ['# Heading one', '- First bullet', '[] Open task', '" A quote', 'Plain paragraph']) {
      await s.keys(line);
      await s.keys(KEY.enter);
      await sleep(120);
    }
    // A code block from the slash menu keeps the first character typed into it.
    await s.keys('/code');
    await sleep(500);
    await s.keys(KEY.enter);
    await sleep(300);
    await s.keys('const answer = 42;');
    await sleep(1500); // autosave (400 ms debounce) and the title (300 ms)
    ids.doc = await routeId(s);
    const blocks = async () =>
      s.exec(`const p=document.querySelector('.ProseMirror');if(!p)return null;return {h1:[...p.querySelectorAll('h1')].map(e=>e.innerText.trim()),li:[...p.querySelectorAll('[data-content-type=bulletItem], li, .emp-bullet')].length,todo:[...p.querySelectorAll('[data-content-type=todoItem], [data-type=todoItem], .emp-todo')].length,quote:!!p.querySelector('blockquote, [data-content-type=quote]'),code:[...p.querySelectorAll('pre')].map(e=>e.innerText).join(''),text:p.innerText}`);
    const b1 = await blocks();
    check(b1 && b1.h1.includes('Heading one'), `document: no heading (${JSON.stringify(b1)})`);
    check(b1 && /First bullet/.test(b1.text) && /Open task/.test(b1.text) && /A quote/.test(b1.text) && /Plain paragraph/.test(b1.text), 'document: typed blocks are missing');
    check(b1 && b1.li >= 1 && b1.todo >= 1 && b1.quote, `document: block types ${JSON.stringify(b1 && { li: b1.li, todo: b1.todo, quote: b1.quote })}`);
    check(b1 && /const answer = 42;/.test(b1.code), `document: code block content is "${b1?.code}" (first character dropped?)`);
    await u.shot('1-document');

    // ── 2. A database with rows, Board and Calendar views, a grouped table
    await newThing(s, u, 'Database');
    await waitFor(async () => (await routeId(s)) !== ids.doc && !!(await s.exec(`return document.querySelector('.edb-page-title, .edb-db, [role=grid]')!==null`)), 15000, 'the database opened');
    ids.db = await routeId(s);
    await invoke(s, 'page_update_meta', { id: ids.db, patch: { title: 'Reading list' } }).catch(() => undefined);
    let schema = await invoke(s, 'db_get_schema', { id: ids.db });
    const titleProp = schema.database.primaryPropId;
    // The row page opens with its title focused (typing names the row).
    await u.click('New', { within: '.edb-toolbar, .edb-page, main' });
    await waitFor(() => s.exec(`return document.activeElement && document.activeElement.classList.contains('edb-rowpage-title')`), 8000, 'a new row focuses its title');
    await s.keys('Dune');
    await s.keys(KEY.escape);
    await sleep(800);
    const stage = await invoke(s, 'db_property_create', { databaseId: ids.db, name: 'Stage', type: 'select', config: { options: [{ name: 'Next' }, { name: 'Reading' }] } });
    const due = await invoke(s, 'db_property_create', { databaseId: ids.db, name: 'Due', type: 'date' });
    schema = await invoke(s, 'db_get_schema', { id: ids.db });
    const opt = (n) => schema.properties.find((p) => p.id === stage.id).config.options.find((o) => o.name === n).id;
    const today = new Date();
    const day = (d) => `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const created = [];
    for (const [n, st, d] of [['Neuromancer', 'Next', 12], ['Hyperion', 'Reading', 14]]) {
      created.push(await invoke(s, 'db_row_create', { databaseId: ids.db, values: { [titleProp]: ROW(n), [stage.id]: { t: 'select', v: opt(st) }, [due.id]: { t: 'date', v: { start: day(d), time: false } } } }));
    }
    const all = await invoke(s, 'db_query', { databaseId: ids.db, window: { offset: 0, limit: 50 }, reqId: 1 });
    const rowTitles = all.rows.map((r) => (r.values[titleProp]?.v ?? []).map((t) => t.text).join(''));
    check(rowTitles.includes('Dune') && rowTitles.length === 3, `database: rows are ${JSON.stringify(rowTitles)}`);
    // Group-only queries (board columns) work on the desktop backend.
    const grouped = await invoke(s, 'db_query', { databaseId: ids.db, window: { offset: 0, limit: 0 }, reqId: 2, override: { groupBy: { prop: stage.id } } });
    check(Array.isArray(grouped.groups) && grouped.groups.reduce((a, g) => a + g.count, 0) === 3, `database: group-only query gave ${JSON.stringify(grouped.groups)}`);
    for (const layout of ['board', 'calendar']) {
      const v = await invoke(s, 'db_view_create', { databaseId: ids.db, name: layout === 'board' ? 'Board' : 'Calendar', layout });
      if (layout === 'board') await invoke(s, 'db_view_update', { id: v.id, patch: { groupBy: { prop: stage.id } } });
      if (layout === 'calendar') await invoke(s, 'db_view_update', { id: v.id, patch: { calendar: { dateProp: due.id, showWeekends: true } } });
      ids[layout] = v.id;
    }
    await u.route(`#/db/${ids.db}/v/${ids.board}`);
    await waitFor(async () => {
      const t = await u.text('main');
      return /Neuromancer/.test(t) && /Hyperion/.test(t) && /Next/.test(t) && /Reading/.test(t);
    }, 15000, 'the board shows its columns and cards').catch((e) => problems.push(`board: ${e.message}`));
    await u.shot('2-board');
    await u.route(`#/db/${ids.db}/v/${ids.calendar}`);
    await waitFor(async () => /Neuromancer/.test(await u.text('main')) && /Hyperion/.test(await u.text('main')), 15000, 'the calendar shows dated rows').catch((e) => problems.push(`calendar: ${e.message}`));
    await u.shot('2-calendar');
    const table = schema.views.find((v) => v.layout === 'table');
    await invoke(s, 'db_view_update', { id: table.id, patch: { groupBy: { prop: stage.id } } });
    await u.route(`#/db/${ids.db}/v/${table.id}`);
    await waitFor(async () => {
      const t = await u.text('main');
      return /Next/.test(t) && /Reading/.test(t) && /Neuromancer/.test(t) && !/0 rows/.test(t);
    }, 15000, 'the grouped table shows its groups').catch((e) => problems.push(`grouped table: ${e.message}`));
    await u.shot('2-grouped');
    check(!(await u.crashed()), 'database views crashed');

    // ── 3. A spreadsheet with formulas and a spill
    await newThing(s, u, 'Spreadsheet');
    await waitFor(() => s.exec(`return !!document.querySelector('.emp-sheet-grid')`), 15000, 'the spreadsheet opened');
    check(!(await u.has("couldn't be opened")), 'spreadsheet: a new spreadsheet cannot be opened');
    ids.wb = await routeId(s);
    await sleep(800);
    await s.exec(`document.querySelector('.emp-sheet-grid')?.focus()`);
    for (const v of ['2', '3', '=A1*A2', '=SEQUENCE(3)']) {
      await s.keys(v);
      await s.keys(KEY.enter);
      await sleep(250);
    }
    await sleep(800);
    const wbInfo = await invoke(s, 'sheet_workbook_get', { id: ids.wb });
    ids.sheet = wbInfo.sheets[0].id;
    const range = await invoke(s, 'sheet_get_range', { sheetId: ids.sheet, rect: { r0: 0, c0: 0, r1: 9, c1: 1 } });
    const at = (r, c) => {
      const cells = range.cells;
      for (let i = 0; i < cells.r.length; i++) if (cells.r[i] === r && cells.c[i] === c) return cells.d[i];
      return null;
    };
    check(at(2, 0) === '6', `spreadsheet: A3 (=A1*A2) shows ${at(2, 0)}`);
    check(at(3, 0) === '1' && at(4, 0) === '2' && at(5, 0) === '3', `spreadsheet: the SEQUENCE spill shows ${[at(3, 0), at(4, 0), at(5, 0)]}`);
    const stats = await invoke(s, 'sheet_selection_stats', { sheetId: ids.sheet, rects: [{ r0: 0, c0: 0, r1: 5, c1: 0 }] });
    check(stats.sum === 17 && stats.count === 6, `spreadsheet: selection stats ${JSON.stringify(stats)}`);
    // The status bar shows the sum of a selected range.
    // The status bar sums a selection made with the keyboard (A4:A6, the spill).
    await s.exec(`document.querySelector('.emp-sheet-grid')?.focus()`);
    await s.keys(KEY.up);
    await s.chord([KEY.shift], KEY.down);
    await s.chord([KEY.shift], KEY.down);
    await waitFor(async () => /Sum\s*6/.test(await u.text('.emp-sheet-status')), 6000, 'the status bar sums A4:A6').catch(async (e) => problems.push(`status bar: ${e.message} ("${await u.text('.emp-sheet-status')}")`));
    await u.shot('3-spreadsheet');

    // ── 4. Duplicate a database page (page menu)
    await u.route(`#/page/${ids.db}`);
    await sleep(1500);
    await nativeClick(s, 'button[aria-label="Page options"]');
    await u.click('Duplicate', { within: '[role=menu]' });
    await u.waitText('Duplicated', 10000).catch(() => problems.push('duplicate: no confirmation'));
    await sleep(800);
    const tree = await invoke(s, 'workspace_open', { id: ws });
    const copy = tree.pages.find((p) => p.title === 'Reading list (copy)');
    check(copy && copy.kind === 'database', `duplicate: no database copy (${tree.pages.map((p) => p.title).join(', ')})`);
    if (copy) {
      const q = await invoke(s, 'db_query', { databaseId: copy.id, window: { offset: 0, limit: 50 }, reqId: 3 });
      check(q.total === 3, `duplicate: the copy has ${q.total} rows`);
      ids.copy = copy.id;
    }

    // ── 5. Import a CSV (Import dialog → native open dialog)
    const csv = join(dataHome, 'films.csv');
    writeFileSync(csv, 'Title,Year,Rating\nAlien,1979,5\nHeat,1995,4\nUp,2009,4\n');
    await newThing(s, u, 'Import');
    await u.waitText('Bring in notes', 8000).catch(() => undefined);
    await u.clickSel('[role=dialog] .emp-dropzone');
    await answerOpenDialog(csv);
    await u.waitText('CSV file', 15000).catch((e) => problems.push(`import: ${e.message}`));
    await u.click('Import', { within: '[role=dialog]', selector: 'button' });
    await u.waitText('with 3 rows', 20000).catch((e) => problems.push(`import: ${e.message}`));
    await u.shot('5-import');
    const after = await invoke(s, 'workspace_open', { id: ws });
    const films = after.pages.find((p) => p.title === 'films' && p.kind === 'database');
    check(!!films, 'import: no "films" database');
    if (films) {
      const fs = await invoke(s, 'db_get_schema', { id: films.id });
      check(fs.properties.some((p) => p.name === 'Year' && p.type === 'number'), 'import: Year was not detected as a number');
      ids.films = films.id;
    }
    await u.click('Done', { within: '[role=dialog]' }).catch(() => undefined);

    // ── Built-in templates on the desktop backend
    const tpls = await invoke(s, 'template_list', { workspaceId: ws });
    check(tpls.filter((t) => t.builtin).length >= 8, `templates: built-ins are ${tpls.filter((t) => t.builtin).map((t) => t.title).join(', ')}`);
    const meeting = await invoke(s, 'template_apply', { templateId: 'builtin:meeting-notes', workspaceId: ws, parentId: null });
    const mdoc = await invoke(s, 'page_get', { id: meeting.id });
    check(meeting.title === 'Meeting notes' && JSON.stringify(mdoc.doc).includes('Action items'), 'templates: Meeting notes did not apply');

    const errs = (await u.errors()).filter((e) => !/ResizeObserver loop/.test(e));
    check(!errs.length, `console errors: ${errs.join(' | ')}`);

    // ── 6. Restart: everything is still there
    await endSession(s);
    s = await desktopSession({ app, port, nativePort: port + 1, dataHome });
    u = ui(s, { shotsDir: shots, prefix: name });
    await waitBoot(s, u);
    await waitHome(s).catch(() => undefined);
    await u.route(`#/page/${ids.doc}`);
    await waitFor(async () => {
      const b = await blocks();
      return !!b && b.h1.includes('Heading one') && /const answer = 42;/.test(b.code) && /Open task/.test(b.text);
    }, 15000, 'the document reopens with its blocks').catch((e) => problems.push(`restart: ${e.message}`));
    await u.shot('6-restart-doc');
    const q2 = await invoke(s, 'db_query', { databaseId: ids.db, window: { offset: 0, limit: 50 }, reqId: 4 });
    check(q2.total === 3, `restart: the database has ${q2.total} rows`);
    const r2 = await invoke(s, 'sheet_get_range', { sheetId: ids.sheet, rect: { r0: 0, c0: 0, r1: 9, c1: 1 } });
    check(r2.cells.d.includes('6') && r2.cells.d.filter((d) => ['1', '2', '3'].includes(d)).length >= 4, `restart: spreadsheet values ${JSON.stringify(r2.cells.d)}`);
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('error').catch(() => undefined);
  } finally {
    await endSession(s);
  }
  return problems;
}
