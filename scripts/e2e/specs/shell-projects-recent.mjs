// Home's Recent list and "Edited …" times on the real Rust backend (fix round 1: e2e-a#11, walk-plain#4/#5,
// walk-enc#6/#16).
//
//   - a project in Recent shows the project glyph, as in the sidebar (e2e-a#11);
//   - spreadsheets and databases you opened stay in Recent across a restart, in the same order, and a page Home only
//     reads in the background (the Getting Started checklist) does not jump to the top (walk-plain#4, walk-enc#6);
//   - Recent's times run in the same order as its rows (walk-plain#4);
//   - typing in a document a minute after its last edit: the top bar says "Edited just now" (not "Edited 1m ago"),
//     and the project's Contents and Home's Recent show the new time at once (walk-plain#5, walk-enc#16).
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

const hashId = (s) => s.exec(`const m=/[#/](?:page|sheet|db)\\/([^/?]+)/.exec(location.hash);return m?m[1]:null`);

async function goHome(s) {
  await s.exec(`location.hash='#/home'`);
  await waitHome(s, 20000);
  await sleep(600);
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
    await goHome(s);
    await nativeClick(s, 'aside.emp-sidebar .emp-sb-new');
    await u.click('Database', { selector: '[role=menuitem]' });
    await until(() => s.exec(`return /#\\/db\\//.test(location.hash)`), 15000);
    const dbId = await hashId(s);
    await until(() => s.exec(`return !!document.activeElement&&document.activeElement.matches('.edb-page-title')`), 6000);
    await s.keys(DB);
    await sleep(1200);
    if (!docId || !sheetId || !dbId) problems.push(`could not create the pages: ${JSON.stringify({ docId, sheetId, dbId })}`);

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

    // walk-plain#5 / walk-enc#16: type in the document a minute after its last edit.
    const wait = docEditedAt + 62_000 - Date.now();
    if (wait > 0) await sleep(wait);
    await s.exec(`location.hash='#/page/'+arguments[0]`, [docId]);
    await until(() => s.exec(`return !!document.querySelector('.ProseMirror')`), 10000);
    await sleep(600);
    await s.exec(`const p=document.querySelector('.ProseMirror');p.focus();const sel=getSelection();sel.selectAllChildren(p);sel.collapseToEnd()`);
    await s.keys(' and peppers');
    const label = await until(() => s.exec(`const e=document.querySelector('.emp-edited');return e?e.textContent.trim():null`), 6000);
    await u.shot('edited-label');
    if (label !== 'Edited just now') problems.push(`top bar after typing a minute after the last edit: ${JSON.stringify(label)} (want "Edited just now")`);
    await sleep(1500);
    // The project's Contents show the new time at once.
    await clickRow(s, 'Projects', PROJECT);
    const contentsTime = await until(
      () => s.exec(`const r=[...document.querySelectorAll('.emp-project-row')].find(x=>x.querySelector('.title')?.textContent.trim()===arguments[0]);return r?r.querySelector('.edited')?.textContent.trim():null`, [DOC]),
      6000,
    );
    if (contentsTime !== 'Edited just now') problems.push(`project Contents after the edit: ${JSON.stringify(contentsTime)} (want "Edited just now")`);

    await goHome(s);
    rows = await recent(s);
    await u.shot('recent-2');
    if (rows[0]?.title !== PROJECT || rows[1]?.title !== DOC) problems.push(`Recent after the edit (project, then the edited document first): ${JSON.stringify(rows.map((r) => r.title))}`);
    if (rows.find((r) => r.title === DOC)?.time !== 'just now') problems.push(`Recent time of the edited document: ${JSON.stringify(rows.find((r) => r.title === DOC))}`);
    // Times run in the same order as the rows.
    const mins = rows.map((r) => minutesOf(r.time));
    if (mins.some((m) => m === null)) problems.push(`Recent times that are not relative times: ${JSON.stringify(rows.map((r) => r.time))}`);
    for (let i = 1; i < mins.length; i++) {
      if (mins[i] !== null && mins[i - 1] !== null && mins[i] < mins[i - 1]) {
        problems.push(`Recent times out of order: ${JSON.stringify(rows.map((r) => `${r.title} ${r.time}`))}`);
        break;
      }
    }
    before = rows.map((r) => r.title);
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
    if (JSON.stringify(after) !== JSON.stringify(before)) problems.push(`Recent changed across a restart: before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`);
    if (after[0] === 'Getting Started') problems.push('after a restart Getting Started jumped to the top of Recent');
    problems.push(...(await u.errors()).map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
  }
  return problems;
}
