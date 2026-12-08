// A household budget spreadsheet built by hand on the real desktop app, the way a newcomer would.
//
// First run with Spreadsheets, Ctrl+K "New spreadsheet", then on the grid (values read back from the grid's own
// controller, since the cells are drawn on a canvas):
//   entry        dates show as dates (=DATE, =EDATE), times as 15:30 in the formula bar, =1/3 and an 18-digit number
//                fit a default column instead of #########, "Plain text" keeps numbers visible
//   toolbar      at 1280 px the Number, Text and Σ Functions groups stay on the toolbar; at 1280, 1024 and 900 px the
//                least-used groups collapse into More first, nothing spills, and the page has no 1px scroll
//   icon         an uploaded image as the spreadsheet's icon shows in its header
//   formulas     Σ Functions → Sum commits with Enter; a named cell (TaxRate) used in =B1*TaxRate commits on Enter and
//                =B4 is never turned into a name; an unfinished formula, a circular one and =ROUND(Z2) (one value
//                short) explain themselves in words, and the note under a cell in column Z stays inside the grid
//   editing      Tab, Tab, Enter returns to the first column; one copied value pasted over three cells fills all three;
//                bold in pasted HTML stays bold; Shift+F10 opens the cell menu; F2 right after a move edits the new cell;
//                a formula typed then Enter, ↑, F2 in one burst (or Ctrl+Enter, F2) edits what was just typed, never the
//                cell's old text (fix round 3), and more keys typed in the same burst are added to it, also after F2 on
//                a cell whose text has not loaded yet (fix round 3 r2)
//   data         sort an explicit selection (its first row too), autofit a column, Ctrl+Down across 13,000 rows,
//                find then Ctrl+H replace, the status bar's Sum / Average / Count
//   formatting   a colour scale and a "greater than" highlight on the same sheet (adding the second keeps the first)
//   mouse        after a right-click on a row header, a left click still selects and a column header's menu offers
//                column actions; a toolbar menu (Σ Functions) still opens with a click after those context menus
//   tabs         each sheet keeps its own scroll position: a sheet opens at its left edge, not at the previous
//                sheet's horizontal offset, and comes back where it was left
//   files        export .xlsx (spilled cells keep their values in the file), "CSV into this sheet at J2" through the
//                native file chooser, a CSV and the exported .xlsx as new spreadsheets (no developer text)
//   persistence  values, formulas, number formats, freeze and the second sheet survive a reload
//
// Needs xdotool for the GTK file choosers. Port from E2E_PORT (default 5200).
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardPlain, waitBoot } from '../lib/flows.mjs';
import { setWindowSize } from '../lib/shell.mjs';

export const name = 'sheets-grid';
const here = dirname(fileURLToPath(import.meta.url));

/** The grid controller (canvas grid: its cells are read from the controller). */
export async function grab(s, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await s
      .exec(
        `const root=document.querySelector('.emp-sheet-grid');if(!root)return false;const k=Object.keys(root).find(k=>k.startsWith('__reactFiber$'));let f=root[k];` +
          `while(f){if(f.memoizedProps&&f.memoizedProps.ctrl){window.__ctrl=f.memoizedProps.ctrl;return !!window.__ctrl.loaded}f=f.return}return false`,
      )
      .catch(() => false);
    if (ok) return true;
    await sleep(250);
  }
  return false;
}

export const a1 = (ref) => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]) - 1, c: c - 1 };
};
export async function cells(s, range) {
  const [a, b] = range.split(':');
  const p = a1(a);
  const q = a1(b || a);
  return s.exec(`const c=window.__ctrl,o=[];for(let r=${p.r};r<=${q.r};r++){const row=[];for(let k=${p.c};k<=${q.c};k++){const d=c.cell(r,k);row.push(d?d.d:'')}o.push(row)}return o`);
}
export const cell = async (s, ref) => (await cells(s, ref))[0][0];
export async function style(s, ref) {
  const p = a1(ref);
  return s.exec(`const c=window.__ctrl,d=c.cell(${p.r},${p.c});return d?{s:c.style(d.s),cf:d.cf?c.style(d.cf):null}:null`);
}
export async function sel(s, ref) {
  const p = a1(ref);
  await s.exec(`window.__ctrl.select({r:${p.r},c:${p.c}});window.__ctrl.focusGrid&&window.__ctrl.focusGrid()`);
  await sleep(250);
}
export async function selRange(s, range) {
  const [a, b] = range.split(':');
  const p = a1(a);
  const q = a1(b);
  await s.exec(`window.__ctrl.selectRect({r0:${p.r},c0:${p.c},r1:${q.r},c1:${q.c}},{r:${p.r},c:${p.c}});window.__ctrl.focusGrid&&window.__ctrl.focusGrid()`);
  await sleep(300);
}
/** Type into a cell like a person: select it, type, Enter. */
export async function type(s, ref, text) {
  await sel(s, ref);
  await s.keys(text + KEY.enter);
  await sleep(400);
}
/** Write a cell through the backend (for setup that is not under test). */
export async function put(s, ref, input) {
  const p = a1(ref);
  await s.exec(
    `return window.__TAURI_INTERNALS__.invoke('sheet_set_cells',{req:{sheetId:window.__ctrl.sheetId,edits:[{row:${p.r},col:${p.c},input:arguments[0]}],visible:{r0:0,c0:0,r1:60,c1:30}}}).then(()=>window.__ctrl.reloadSheet())`,
    [input],
  );
  await sleep(500);
}
export async function input(s, ref) {
  await sel(s, ref);
  const t0 = Date.now();
  const p = a1(ref);
  while (Date.now() - t0 < 4000) {
    const ok = await s.exec(`return window.__ctrl.activeInputAt===window.__ctrl.sheetId+':${p.r}:${p.c}'`).catch(() => true);
    if (ok) break;
    await sleep(100);
  }
  return s.exec('return window.__ctrl.activeInput');
}
export async function toSheet(s, nameOrIndex) {
  await s.exec(`const c=window.__ctrl;const sh=typeof arguments[0]==='number'?c.sheets[arguments[0]]:c.sheets.find(x=>x.name===arguments[0]);sh&&c.setSheet(sh.id)`, [nameOrIndex]);
  await sleep(1200);
}
export async function wdActions(s, port, actions) {
  const base = `http://127.0.0.1:${port}/session/${s.id}`;
  const r = await fetch(`${base}/actions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actions }) });
  const body = r.ok ? '' : await r.text().catch(() => '');
  await fetch(`${base}/actions`, { method: 'DELETE' });
  if (!r.ok) throw new Error(`actions ${r.status} ${body.slice(0, 300)}`);
}
const mouse = (s, port, acts) => wdActions(s, port, [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: acts }]);
/** Viewport point of a cell or header. */
async function point(s, ref, zone = 'cell') {
  const p = a1(ref);
  return s.exec(
    `const c=window.__ctrl;const g=document.querySelector('.emp-sheet-scroll').getBoundingClientRect();const l=c.layout();const p=c.rectPx({r0:${p.r},c0:${p.c},r1:${p.r},c1:${p.c}},l);` +
      `if('${zone}'==='rowhead')return {x:Math.round(g.x+l.headerW/2),y:Math.round(g.y+p.y+p.h/2)};if('${zone}'==='colhead')return {x:Math.round(g.x+p.x+p.w/2),y:Math.round(g.y+l.headerH/2)};return {x:Math.round(g.x+p.x+p.w/2),y:Math.round(g.y+p.y+p.h/2)}`,
  );
}

function x(cmd) {
  try {
    return execSync(cmd, { env: process.env, encoding: 'utf8', timeout: 10000, shell: '/bin/bash' }).trim();
  } catch {
    return '';
  }
}
function appPid(dataHome) {
  for (const p of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      if (readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('emp-app') && readFileSync(`/proc/${p}/environ`, 'utf8').includes(`XDG_DATA_HOME=${dataHome}\0`)) return p;
    } catch {
      /* gone */
    }
  }
  return '';
}
/** Answer this app's GTK file chooser (open or save) with `path`. Keys are sent only while the chooser is shown and
 *  has the focus: typed into the app instead they would land in a cell (a path in A1) and Return would commit it. */
export async function gtkFile(s, path, { save = false, ms = 15000 } = {}) {
  const pid = appPid(s.dataHome);
  const shown = () => x(`xdotool search --all --onlyvisible --pid ${pid} --name '.'`).split('\n').filter((v) => /^\d+$/.test(v));
  const chooser = () => {
    let win = '';
    for (const id of shown()) {
      if (x(`xdotool getwindowpid ${id}`) !== pid) continue;
      if (/^(open|select|choose|save|export|import)/i.test(x(`xdotool getwindowname ${id}`))) win = id;
    }
    return win;
  };
  const waitChooser = async () => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(300)) {
      const w = chooser();
      if (w) return w;
    }
    return '';
  };
  let win = await waitChooser();
  if (!win) throw new Error('no native file chooser opened');
  let typed = false;
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(attempt ? 1500 : 1200);
    if (!shown().includes(win)) {
      // Gone: it took the path last time, or it was one closing when it was found (wait for the one asked for).
      if (typed) return;
      win = await waitChooser();
      if (!win) throw new Error('the native file chooser closed before it took the path');
      continue;
    }
    x(`xdotool windowactivate --sync ${win}`);
    await sleep(400);
    if (x('xdotool getactivewindow') !== win) continue;
    if (!save) {
      x('xdotool key --clearmodifiers ctrl+l');
      await sleep(400);
    }
    if (x('xdotool getactivewindow') !== win) continue;
    x('xdotool key --clearmodifiers ctrl+a');
    x(`xdotool type --delay 15 '${path.replace(/'/g, "'\\''")}'`);
    await sleep(400);
    if (x('xdotool getactivewindow') !== win) continue;
    x('xdotool key --clearmodifiers Return');
    typed = true;
    for (const t0 = Date.now(); Date.now() - t0 < 3000 && shown().includes(win); ) await sleep(250);
    if (!shown().includes(win)) return;
  }
  throw new Error('the file chooser did not take the path');
}
/** Open a header menu (Import / Export) and pick an item with real pointer events. */
export async function headerMenu(s, port, button, item) {
  await s.exec(`const b=[...document.querySelectorAll('header button')].find(b=>b.textContent.trim()===arguments[0]);b&&b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}))`, [button]);
  await sleep(700);
  const at = await s.exec(`const m=[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.includes(arguments[0]));if(!m)return null;const r=m.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`, [item]);
  if (!at) throw new Error(`no menu item "${item}" under ${button}`);
  await mouse(s, port, [{ type: 'pointerMove', x: at.x, y: at.y, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
}
export const toasts = (s) => s.exec(`return [...document.querySelectorAll('.emp-toast')].map(t=>t.textContent.replace(/\\s+/g,' ').trim())`);

/** Which toolbar groups are on the bar (not collapsed into "More"), and whether anything spills past it. */
export const toolbarGroups = (s) =>
  s.exec(
    `const bar=document.querySelector('.emp-sheet-toolbar');if(!bar)return null;const g=[...bar.querySelectorAll('.emp-tb-group[data-group]')];` +
      `return {shown:g.filter(e=>!e.hasAttribute('data-collapsed')).map(e=>e.dataset.group),collapsed:g.filter(e=>e.hasAttribute('data-collapsed')).map(e=>e.dataset.group),` +
      `spill:Math.max(0,...g.filter(e=>!e.hasAttribute('data-collapsed')).map(e=>Math.ceil(e.getBoundingClientRect().right-bar.getBoundingClientRect().right)))}`,
  );

/**
 * Open Σ Functions with real clicks: from the toolbar, or, when the window is too narrow for the Functions group,
 * from More tools → Insert function. Returns where it was found.
 */
export async function openFunctions(s) {
  const g = await toolbarGroups(s);
  if (g?.shown.includes('fx')) {
    await s.click(await s.find('.emp-sheet-toolbar [data-group="fx"] button[aria-label="Functions"]'));
    await sleep(700);
    return 'toolbar';
  }
  await s.click(await s.find('.emp-sheet-toolbar button[aria-label="More tools"]'));
  await sleep(700);
  await s.exec(`const t=[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Insert function');t&&t.focus()`);
  await s.keys(KEY.right);
  await sleep(600);
  return 'more';
}

/**
 * Give page `pageId` an uploaded image as its icon (the app's PNG icon), through the real backend. Returns the asset id.
 */
export async function setImageIcon(s, pageId) {
  const png = readFileSync(resolve(here, '..', '..', '..', 'src-tauri', 'icons', '32x32.png')).toString('base64');
  const r = await s.execAsync(
    `const done=arguments[arguments.length-1];const T=window.__TAURI_INTERNALS__;const b=Uint8Array.from(atob(arguments[0]),c=>c.charCodeAt(0));` +
      `T.invoke('workspace_list',{req:{}}).then(ws=>T.invoke('asset_import_bytes',b,{headers:{'x-emp-workspace':String(ws[0].id),'x-emp-name':'icon.png','x-emp-mime':'image/png'}}))` +
      `.then(a=>T.invoke('page_update_meta',{req:{id:arguments[1],patch:{icon:{t:'asset',assetId:a.id}}}}).then(()=>done({ok:true,id:a.id})),e=>done({ok:false,e:String(e&&e.message||JSON.stringify(e))}))`,
    [png, pageId],
  );
  if (!r.ok) throw new Error(`could not set an image icon: ${r.e}`);
  return r.id;
}

export async function newSpreadsheet(s) {
  await s.chord([KEY.ctrl], 'k');
  await sleep(800);
  await s.keys('New spreadsheet');
  await sleep(900);
  await s.keys(KEY.enter);
  await sleep(2500);
  return grab(s);
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5200);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const files = mkdtempSync(join(tmpdir(), 'ultranote-sheets-'));
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  const expect = (ok, what) => {
    if (!ok) problems.push(what);
  };
  let sheetHash = '';
  const step = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      problems.push(`${label}: ${e.message}`);
      await u.shot(`fail-${label.replace(/\W+/g, '_')}`).catch(() => undefined);
    }
  };
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { apps: ['Spreadsheets'], tasks: false });
    await step('new spreadsheet', async () => {
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      expect(!/couldn.t be opened/i.test(await u.text('main')), 'a new spreadsheet says it could not be opened');
      const title = await s.exec(`return document.querySelector('.emp-wb-title')?.placeholder||document.querySelector('.emp-wb-title')?.value`);
      expect(title === 'Untitled spreadsheet', `new spreadsheet title "${title}"`);
      expect(/Untitled spreadsheet/.test(await u.text('aside')), 'the new spreadsheet is not listed under Spreadsheets in the sidebar');
      sheetHash = await u.hash();
    });

    await step('toolbar and page at common widths', async () => {
      // 1280 px is a common laptop width (and the window's default): the formatting basics and Σ Functions stay on the
      // toolbar, and the least-used groups (freeze / sort / conditional formatting, then alignment) go to More first.
      // Narrower windows keep the order; nothing spills past the bar. The page itself never scrolls (a 1px overflow
      // showed a page scrollbar on every spreadsheet).
      for (const [w, h] of [[1280, 820], [1024, 768], [900, 768]]) {
        await setWindowSize(s, port, w, h);
        await sleep(900);
        const g = await toolbarGroups(s);
        const inner = await s.exec('return innerWidth');
        await u.shot(`toolbar-${w}`);
        if (!g) {
          expect(false, `${w}px: no spreadsheet toolbar`);
          continue;
        }
        expect(g.spill === 0, `${w}px: a toolbar group spills ${g.spill}px past the bar`);
        if (inner >= 1280) expect(['num', 'font', 'fx'].every((k) => g.shown.includes(k)), `${w}px: the toolbar shows ${g.shown.join(', ')}; Number, Text and Functions should stay on it`);
        // Collapsing follows the priority: data first, then align, insert (filter, chart), then num, fx, font.
        const order = ['data', 'align', 'insert', 'num', 'fx', 'font'];
        const k = g.collapsed.length;
        expect(order.slice(0, k).every((x) => g.collapsed.includes(x)), `${w}px: collapsed ${g.collapsed.join(', ') || 'nothing'}, expected the first ${k} of ${order.join(', ')}`);
        const page = await s.exec(`const c=document.querySelector('.emp-content');return {sh:c.scrollHeight,ch:c.clientHeight,sw:c.scrollWidth,cw:c.clientWidth}`);
        expect(page.sh <= page.ch && page.sw <= page.cw, `${w}px: the spreadsheet page scrolls (${page.sw}×${page.sh} in ${page.cw}×${page.ch})`);
      }
      await setWindowSize(s, port, 1280, 820);
      await sleep(900);
    });

    await step('image icon', async () => {
      // A spreadsheet whose icon is an uploaded image shows that image in its header (not the sheet glyph).
      const pageId = sheetHash.split('/')[2];
      await setImageIcon(s, pageId);
      const t0 = Date.now();
      let img = null;
      while (Date.now() - t0 < 8000 && !img) {
        img = await s.exec(`const i=document.querySelector('.emp-wb-icon img');return i&&i.complete&&i.naturalWidth>0?{w:Math.round(i.getBoundingClientRect().width)}:null`);
        if (!img) await sleep(250);
      }
      expect(!!img, `the spreadsheet header shows ${await s.exec(`return document.querySelector('.emp-wb-icon')?.innerHTML.slice(0,80)||'nothing'`)} instead of its image icon`);
      await u.shot('image-icon');
      // Back to the sheet glyph, so the rest of the run looks as before.
      await s.exec(`return window.__TAURI_INTERNALS__.invoke('page_update_meta',{req:{id:arguments[0],patch:{icon:null}}})`, [pageId]);
      await sleep(500);
    });

    await step('budget sheet', async () => {
      // A small household budget, typed in.
      await type(s, 'A1', 'Item');
      await type(s, 'B1', 'Monthly');
      await type(s, 'C1', 'Share');
      const rows = [['Rent', '1400'], ['Groceries', '450'], ['Transport', '120'], ['Phone', '35']];
      for (let i = 0; i < rows.length; i++) {
        await type(s, `A${i + 2}`, rows[i][0]);
        await type(s, `B${i + 2}`, rows[i][1]);
      }
      await type(s, 'A6', 'Total');
      // Σ → Sum, then Enter commits it (SH-08).
      await sel(s, 'B6');
      // A real click: the menu opens on pointer events.
      await openFunctions(s);
      await s.exec(`const m=[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.trim()==='Sum');m&&m.click()`);
      await sleep(700);
      await s.keys(KEY.enter);
      await sleep(800);
      expect((await input(s, 'B6')) === '=SUM(B2:B5)', `Σ Sum wrote "${await input(s, 'B6')}"`);
      expect(/2,?005/.test(await cell(s, 'B6')), `total ${await cell(s, 'B6')}, expected 2005`);
      // Fill a share formula down with Ctrl+D (relative references move).
      await type(s, 'C2', '=B2/$B$6');
      await selRange(s, 'C2:C5');
      await s.chord([KEY.ctrl], 'd');
      await sleep(900);
      expect((await input(s, 'C5')) === '=B5/$B$6', `filled formula ${await input(s, 'C5')}`);
      await selRange(s, 'C2:C5');
      await s.exec(`window.__ctrl.setNumFmt('0.00%')`);
      await sleep(800);
      expect((await cell(s, 'C2')) === '69.83%', `rent share ${await cell(s, 'C2')}`);
      await selRange(s, 'B2:B6');
      await s.exec(`window.__ctrl.setNumFmt('$#,##0.00')`);
      await sleep(800);
      expect((await cell(s, 'B2')) === '$1,400.00', `currency format ${await cell(s, 'B2')}`);
      // Status bar (SH-03).
      await selRange(s, 'B2:B5');
      await sleep(1200);
      const status = (await u.text('.emp-sheet-status')).replace(/\s+/g, ' ');
      expect(/Sum \$?2,005/.test(status) && /Average \$?501\.25/.test(status) && /Count 4/.test(status), `status bar "${status}"`);
      // Bold header, frozen top row.
      await selRange(s, 'A1:C1');
      await s.exec(`window.__ctrl.toggleFont('b')`);
      await sleep(600);
      await s.exec(`window.__ctrl.freeze(1,0)`);
      await sleep(800);
      // Sort an explicit selection whole (SH-16): A2:B5 by item, the first row included.
      await selRange(s, 'A2:B5');
      await s.exec(`window.__ctrl.sort('asc')`);
      await sleep(1500);
      const sorted = (await cells(s, 'A2:A5')).map((r) => r[0]).join(',');
      expect(sorted === 'Groceries,Phone,Rent,Transport', `sorted selection ${sorted}`);
      expect(/2,?005/.test(await cell(s, 'B6')), 'the total changed after sorting');
      await u.shot('budget');
    });

    await step('entry and display', async () => {
      await type(s, 'E1', '=DATE(2026,11,27)');
      await type(s, 'E2', '=EDATE(E1,1)');
      expect((await cell(s, 'E1')) === '2026-11-27' && (await cell(s, 'E2')) === '2026-12-27', `dates ${await cell(s, 'E1')} / ${await cell(s, 'E2')}`);
      await type(s, 'E3', '3:30 PM');
      const t = await input(s, 'E3');
      expect(t === '15:30' && !/1900/.test(t), `a time in the formula bar reads "${t}"`);
      await type(s, 'F1', '=1/3');
      await type(s, 'F2', '123456789012345678');
      for (const ref of ['F1', 'F2']) expect(!/#{3,}/.test(await cell(s, ref)), `${ref} shows ${await cell(s, ref)} in a default column`);
      await type(s, 'F3', '42.5');
      await sel(s, 'F3');
      await s.exec(`window.__ctrl.setNumFmt('@')`);
      await sleep(700);
      expect((await cell(s, 'F3')) === '42.5', `"Plain text" shows "${await cell(s, 'F3')}"`);
    });

    await step('names and formula errors', async () => {
      // Name a cell in the name box, then use the name: Enter commits (SH-02), and =B4 stays a reference (SH-N10).
      await type(s, 'H1', '0.2');
      await sel(s, 'H1');
      const box = await s.find('input[aria-label="Name box"]');
      await s.click(box);
      // The box selects its text on the next frame after focus; type over that selection with keys. (Clearing the
      // element blurs it, and typing into it again refocuses it, so the delayed select-all ate the first letter.)
      await sleep(400);
      await s.keys(`TaxRate${KEY.enter}`);
      await sleep(1200);
      await type(s, 'H2', '=B6*TaxRate');
      expect(!(await s.exec('return !!window.__ctrl.edit')), '=B6*TaxRate + Enter left the cell editing');
      expect((await input(s, 'H2')) === '=B6*TaxRate', `H2 holds "${await input(s, 'H2')}"`);
      await type(s, 'H3', '=B4');
      expect((await input(s, 'H3')) === '=B4', `=B4 became "${await input(s, 'H3')}"`);
      // An unfinished formula explains itself in words, without parser offsets (SH-N07).
      await sel(s, 'H4');
      await s.keys(`=1+${KEY.enter}`);
      await sleep(700);
      const err = await s.exec('return window.__ctrl.edit&&window.__ctrl.edit.error');
      expect(!!err && !/\d+\.\.\d+|Unexpected token/.test(err), `formula error "${err}"`);
      await s.keys(KEY.escape);
      await put(s, 'H5', '=H5+1');
      await sel(s, 'H5');
      await sleep(600);
      const note = await s.exec(`return document.querySelector('.emp-fbar-error')?.textContent||''`);
      expect(/refers back to its own cell/.test(note), `a circular formula says "${note}"`);
      // A call with the wrong number of arguments is refused as it is typed, in words (the browser preview says the
      // same), and the note under a cell at the right edge stays inside the grid (review r4 #3, #6).
      await setWindowSize(s, port, 1440, 900);
      await sleep(800);
      await sel(s, 'Z1');
      // The window just grew: the editor must still show (and keep what is typed) over the columns it uncovered.
      await s.keys('=ROUND(Z2)');
      await sleep(300);
      const typing = await s.exec(`const w=document.querySelector('.emp-cell-editor');const e=window.__ctrl.edit;return {shown:!!w&&w.style.visibility!=='hidden',text:e&&e.text}`);
      expect(typing.shown && typing.text === '=ROUND(Z2)', `typing at Z1 after the window grew: ${JSON.stringify(typing)}`);
      await s.keys(KEY.enter);
      await sleep(800);
      const pop = await s.exec(
        `const e=document.querySelector('.emp-cell-editor-error'),g=document.querySelector('.emp-sheet-scroll');if(!e||!g)return null;` +
          `const r=e.getBoundingClientRect(),q=g.getBoundingClientRect();` +
          `return {text:e.textContent.trim(),left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),gl:Math.round(q.left),gr:Math.round(q.right),gt:Math.round(q.top),gb:Math.round(q.bottom),w:innerWidth}`,
      );
      const state = pop ? null : await s.exec(`const e=window.__ctrl.edit;const a=document.activeElement;return {edit:e&&{text:e.text,error:e.error||null,r:e.r,c:e.c},active:a&&(a.getAttribute('aria-label')||a.className),sel:window.__ctrl.selectionLabel}`);
      expect(pop?.text === 'ROUND needs 2 values, separated by commas.', `=ROUND(Z2) says "${pop?.text}" ${state ? JSON.stringify(state) : ''}`);
      expect(!!pop && pop.left >= pop.gl && pop.right <= Math.min(pop.gr, pop.w) && pop.top >= pop.gt && pop.bottom <= pop.gb, `the formula note at column Z is cut off: ${JSON.stringify(pop)}`);
      await u.shot('round-entry-light-1440');
      await s.keys(KEY.escape);
      await sleep(300);
      expect((await input(s, 'Z1')) === '', `=ROUND(Z2) was stored in Z1: "${await input(s, 'Z1')}"`);
      // A function that takes any number of values doesn't quote the spreadsheet's 255 limit (review r6 #2).
      await sel(s, 'Z1');
      await s.keys(`=SUM()${KEY.enter}`);
      await sleep(800);
      const sumNote = await s.exec(`return document.querySelector('.emp-cell-editor-error')?.textContent.trim()||null`);
      expect(sumNote === 'SUM needs at least 1 value.', `=SUM() says "${sumNote}"`);
      await s.keys(KEY.escape);
      await sleep(300);
      await setWindowSize(s, port, 1280, 820);
      await sleep(800);
    });

    await step('keyboard and paste', async () => {
      await sel(s, 'A20');
      await s.keys(`x${KEY.tab}y${KEY.tab}z${KEY.enter}`);
      await sleep(900);
      const at = await s.exec('return window.__ctrl.sel.active');
      expect(at.r === 20 && at.c === 0, `Tab, Tab, Enter ended at row ${at.r + 1} column ${at.c + 1}, expected A21`);
      await selRange(s, 'J1:J3');
      await s.exec(`return window.__ctrl.pasteText('7', undefined)`);
      await sleep(1200);
      expect((await cells(s, 'J1:J3')).every((r) => r[0] === '7'), `one value over three cells: ${JSON.stringify(await cells(s, 'J1:J3'))}`);
      await sel(s, 'K1');
      await s.exec(`return window.__ctrl.pasteText('Bold\\tplain', '<table><tr><td><b>Bold</b></td><td>plain</td></tr></table>')`);
      await sleep(1200);
      expect((await style(s, 'K1'))?.s?.font?.b === true && !(await style(s, 'L1'))?.s?.font?.b, 'bold from pasted HTML was not kept (or spread)');
      await sel(s, 'C3');
      await s.chord([KEY.shift], '');
      await sleep(900);
      const menu = await s.exec(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].map(e=>e.textContent.trim())`);
      expect(menu.some((m) => /^Insert row above/.test(m)), `Shift+F10 menu: ${menu.slice(0, 5).join(' | ')}`);
      await s.keys(KEY.escape);
      await sleep(400);
      // F2 straight after moving edits the new cell (SH-24).
      await put(s, 'M1', 'alpha');
      await put(s, 'N2', 'beta');
      await sel(s, 'M1');
      await sleep(500);
      await s.exec(`window.__ctrl.select({r:1,c:13});window.__ctrl.beginEdit({mode:'edit'})`);
      await sleep(600);
      await s.keys(KEY.enter);
      await sleep(700);
      expect((await cell(s, 'N2')) === 'beta', `F2 right after a move wrote "${await cell(s, 'N2')}" into N2`);
      // Typing fast never edits stale text (fix round 3, r3-x-studioflake): a formula typed over a cell, then Enter, ↑
      // and F2 in one burst (or ⌘↵ / Ctrl+Enter and F2) opens the editor on what was just typed — never on the old text,
      // which Enter would write back — and each commit stores what was typed.
      const reedits = [];
      for (let i = 0; i < 6; i++) {
        const ref = `P${30 + i}`;
        const want = ['=B4', '=SUM(B2:B4)', '=B4*2'][i % 3];
        await put(s, ref, 'old');
        await sel(s, ref);
        if (i % 2) {
          await s.keys(want);
          await s.chord([KEY.ctrl], KEY.enter);
          await s.keys('\uE032');
        } else await s.keys(`${want}${KEY.enter}${KEY.up}\uE032`);
        let ed = null;
        let sawOld = false;
        for (const t0 = Date.now(); Date.now() - t0 < 6000; await sleep(60)) {
          ed = await s.exec('const e=window.__ctrl.edit;return e?e.text:null');
          if (ed === 'old') sawOld = true;
          if (ed === want) break;
        }
        await s.exec('window.__ctrl.cancelEdit()');
        await sleep(150);
        const stored = await input(s, ref);
        if (ed !== want || sawOld || stored !== want) reedits.push({ ref, want, editor: ed, sawOld, stored });
      }
      expect(!reedits.length, `typing fast then editing again: ${JSON.stringify(reedits)}`);
      // No key is lost in a fast burst (fix round 3 r2): text typed, Enter, ↑, F2 and more text right away adds to what
      // was just typed (the editor opens on the write still on its way); ⌘↵ / Ctrl+Enter then F2 likewise; F2 on the
      // cell Enter moved to, before its input has loaded, keeps the keys typed after it; and the writes to one cell are
      // stored in the order they were made (the last one wins).
      const bursts = [];
      for (let i = 0; i < 6; i++) {
        const ref = `R${30 + i}`;
        const below = `R${31 + i}`;
        await put(s, below, 'xyz');
        await put(s, ref, 'old');
        await sel(s, ref);
        let want;
        let at = ref;
        if (i % 3 === 0) {
          await s.keys(`abc${KEY.enter}${KEY.up}\uE032d${KEY.enter}`);
          want = 'abcd';
        } else if (i % 3 === 1) {
          await s.keys('abc');
          await s.chord([KEY.ctrl], KEY.enter);
          await s.keys(`\uE032z${KEY.enter}`);
          want = 'abcz';
        } else {
          await s.keys(`abc${KEY.enter}\uE032q${KEY.enter}`);
          want = 'xyzq';
          at = below;
        }
        let stored = null;
        let first = null;
        for (const t0 = Date.now(); Date.now() - t0 < 6000; await sleep(120)) {
          stored = await input(s, at);
          if (stored === want) break;
        }
        if (at !== ref) first = await input(s, ref);
        if (stored !== want || (first !== null && first !== 'abc')) bursts.push({ ref: at, want, stored, first });
        await put(s, below, null);
      }
      expect(!bursts.length, `keys typed in a fast burst were lost: ${JSON.stringify(bursts)}`);
      // Autofit (SH-23).
      await type(s, 'D10', 'A fairly long note that needs a wider column');
      const w0 = await s.exec('return window.__ctrl.cols.size(3)');
      await s.exec(`window.__ctrl.resize('cols',[3],'auto')`);
      await sleep(1500);
      const w1 = await s.exec('return window.__ctrl.cols.size(3)');
      expect(w1 > w0 + 60, `autofit width ${w0} → ${w1}`);
    });

    await step('find and replace', async () => {
      await sel(s, 'A1');
      await s.chord([KEY.ctrl], 'f');
      await sleep(700);
      await s.keys('Phone');
      await sleep(900);
      await s.keys(KEY.escape);
      await sleep(500);
      await sel(s, 'A1');
      await s.chord([KEY.ctrl], 'h');
      await sleep(1000);
      await u.fill('Replace with', 'Mobile');
      await sleep(300);
      await u.click('All', { within: '.emp-find', ms: 4000 });
      await sleep(1500);
      expect((await cells(s, 'A2:A5')).some((r) => r[0] === 'Mobile'), `Ctrl+H replace after reopening find: ${JSON.stringify(await cells(s, 'A2:A5'))}`);
      await s.keys(KEY.escape);
    });

    await step('conditional formatting', async () => {
      await selRange(s, 'B2:B5');
      await s.exec(`const b=document.querySelector('button[aria-label="Conditional formatting"]');b&&b.click()`);
      await sleep(900);
      await s.exec(`const b=[...document.querySelectorAll('[data-radix-popper-content-wrapper] button')].find(b=>/Red → yellow → green/.test(b.textContent));b&&b.click()`);
      await sleep(1500);
      await s.keys(KEY.escape);
      await sleep(400);
      await selRange(s, 'B2:B5');
      await s.exec(`const b=document.querySelector('button[aria-label="Conditional formatting"]');b&&b.click()`);
      await sleep(900);
      await s.exec(`const b=[...document.querySelectorAll('[data-radix-popper-content-wrapper] [role=radio],[data-radix-popper-content-wrapper] button')].find(b=>b.textContent.trim()==='Highlight');b&&b.click()`);
      await sleep(600);
      await s.exec(`const i=[...document.querySelectorAll('[data-radix-popper-content-wrapper] input')].find(e=>e.offsetParent);i&&i.setAttribute('data-e2e','cfv')`);
      const v = await s.find('[data-e2e="cfv"]');
      await s.click(v);
      await s.type(v, '1000');
      await s.exec(`const b=[...document.querySelectorAll('[data-radix-popper-content-wrapper] button')].find(b=>/^Add rule/.test(b.textContent.trim()));b&&b.click()`);
      await sleep(1800);
      const listed = (await u.text('[data-radix-popper-content-wrapper]').catch(() => '')).replace(/\s+/g, ' ');
      await s.keys(KEY.escape);
      await sleep(500);
      expect(/Greater than 1000/.test(listed) && /Colour scale/.test(listed), `rules listed: ${listed.slice(-160)}`);
      const rows = await cells(s, 'A2:B5');
      const rent = rows.findIndex((r) => r[0] === 'Rent');
      const small = rows.findIndex((r) => r[0] === 'Mobile' || r[0] === 'Phone');
      const sr = await style(s, `B${rent + 2}`);
      const ss = await style(s, `B${small + 2}`);
      expect(!!sr?.cf && !!ss?.cf && sr.cf.fill !== ss.cf.fill, `colour scale / highlight fills ${JSON.stringify(sr?.cf)} vs ${JSON.stringify(ss?.cf)}`);
      expect(!(await toasts(s)).some((t) => /Couldn.t apply/.test(t)), 'adding a rule next to a colour scale failed');
    });

    await step('right-click then left-click', async () => {
      const rh = await point(s, 'A4', 'rowhead');
      await mouse(s, port, [{ type: 'pointerMove', x: rh.x, y: rh.y, duration: 0 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }]);
      await sleep(800);
      await s.keys(KEY.escape);
      await sleep(500);
      const c = await point(s, 'E7');
      await mouse(s, port, [{ type: 'pointerMove', x: c.x, y: c.y, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
      await sleep(600);
      const at = await s.exec('return window.__ctrl.sel.active');
      expect(at.r === 6 && at.c === 4, `after a right-click a left click selected row ${at.r + 1} col ${at.c + 1}, expected E7`);
      const ch = await point(s, 'C1', 'colhead');
      await mouse(s, port, [{ type: 'pointerMove', x: ch.x, y: ch.y, duration: 0 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }]);
      await sleep(800);
      const menu = await s.exec(`return [...document.querySelectorAll('[role=menuitem]')].map(e=>e.textContent.trim())`);
      await s.keys(KEY.escape);
      expect(menu.some((m) => /column/i.test(m)) && !menu.some((m) => /Insert row/.test(m)), `column header menu: ${menu.slice(0, 8).join(' | ')}`);
      await sleep(500);
      // The toolbar's menus open on pointerdown; WebKitGTK can stop sending it after a context menu. A click still
      // opens Σ Functions.
      await openFunctions(s);
      await sleep(100);
      const fns = await s.exec(`return [...document.querySelectorAll('[role=menuitem]')].map(e=>e.textContent.trim())`);
      expect(fns.includes('Sum'), `Σ Functions after context menus: ${fns.slice(0, 6).join(' | ') || 'nothing opened'}`);
      await s.keys(KEY.escape);
      await sleep(400);
    });

    await step('long column', async () => {
      await s.exec(`window.__ctrl.addSheet()`);
      await sleep(1500);
      await sel(s, 'A1');
      const tsv = Array.from({ length: 13000 }, (_, i) => String(i + 1)).join('\n');
      await s.exec(`return window.__ctrl.pasteText(arguments[0], undefined)`, [tsv]);
      await sleep(6000);
      await sel(s, 'A1');
      await s.chord([KEY.ctrl], KEY.down);
      const t0 = Date.now();
      let at = await s.exec('return window.__ctrl.sel.active');
      while (at.r < 12999 && Date.now() - t0 < 8000) {
        await sleep(250);
        at = await s.exec('return window.__ctrl.sel.active');
      }
      expect(at.r === 12999, `Ctrl+Down stopped at row ${at.r + 1}, expected 13000`);
      // Ctrl+PageUp goes back to the budget.
      await s.exec('window.__ctrl.focusGrid()');
      await s.chord([KEY.ctrl], '');
      await sleep(1200);
      expect((await s.exec('return window.__ctrl.sheets.findIndex(x=>x.id===window.__ctrl.sheetId)')) === 0, 'Ctrl+PageUp did not switch back to the first sheet');
      await toSheet(s, 0);
    });

    await step('tabs keep their own scroll', async () => {
      await toSheet(s, 0);
      await s.exec(`const el=document.querySelector('.emp-sheet-scroll');el.scrollLeft=300;el.dispatchEvent(new Event('scroll'))`);
      await sleep(600);
      const before = await s.exec(`return document.querySelector('.emp-sheet-scroll').scrollLeft`);
      await toSheet(s, 1);
      const other = await s.exec(`return [document.querySelector('.emp-sheet-scroll').scrollLeft, window.__ctrl.vp.scrollLeft]`);
      expect(before >= 250 && other[0] === 0 && other[1] === 0, `the second sheet opened at scrollLeft ${JSON.stringify(other)} (first sheet at ${before})`);
      await toSheet(s, 0);
      await sleep(400);
      const back = await s.exec(`return document.querySelector('.emp-sheet-scroll').scrollLeft`);
      expect(Math.abs(back - before) <= 2, `the first sheet came back at scrollLeft ${back}, was ${before}`);
      await s.exec(`const el=document.querySelector('.emp-sheet-scroll');el.scrollLeft=0;el.dispatchEvent(new Event('scroll'))`);
      await sleep(400);
    });

    await step('files', async () => {
      await put(s, 'P2', '=SEQUENCE(3)');
      const xl = join(files, 'budget.xlsx');
      await headerMenu(s, port, 'Export', 'Excel workbook');
      await gtkFile(s, xl, { save: true });
      const t0 = Date.now();
      while (!existsSync(xl) && Date.now() - t0 < 10000) await sleep(300);
      if (!existsSync(xl)) throw new Error('the .xlsx was not written');
      await sleep(800);
      const dir = join(files, 'x');
      mkdirSync(dir, { recursive: true });
      execSync(`cd '${dir}' && unzip -o -q '${xl}'`);
      const sheet1 = readFileSync(join(dir, 'xl', 'worksheets', 'sheet1.xml'), 'utf8');
      expect(/<c r="P3"[^>]*><v>2<\/v>/.test(sheet1) && /<c r="P4"[^>]*><v>3<\/v>/.test(sheet1), 'the exported file keeps 0 for spilled cells P3:P4');
      expect(/<f>SUM\(B2:B5\)<\/f>/.test(sheet1), 'the exported file lost the SUM formula');
      // CSV into this sheet at J5 (SH-10), through the native chooser.
      writeFileSync(join(files, 'people.csv'), 'Name,Age\nAna,31\nBen,"4,2"\n');
      await sel(s, 'J5');
      await headerMenu(s, port, 'Import', 'CSV into this sheet');
      await gtkFile(s, join(files, 'people.csv'));
      await sleep(2000);
      const got = await cells(s, 'J5:K7');
      expect(got[0][0] === 'Name' && got[1][0] === 'Ana' && got[2][1] === '4,2', `CSV inserted at J5: ${JSON.stringify(got)}`);
      // The CSV as a new spreadsheet (SH-09), then the .xlsx (SH-27).
      const before = await u.hash();
      await headerMenu(s, port, 'Import', 'as a new spreadsheet');
      await gtkFile(s, join(files, 'people.csv'));
      await u.waitText('Created “people”', 15000);
      await sleep(1500);
      expect((await u.hash()) !== before && (await s.exec(`return !!document.querySelector('.emp-sheet-grid')`)), 'a CSV imported "as a new spreadsheet" did not open as a spreadsheet');
      await headerMenu(s, port, 'Import', 'as a new spreadsheet');
      await gtkFile(s, xl);
      await u.waitText('Created “budget”', 15000);
      const t = await toasts(s);
      expect(!t.some((m) => /debug/i.test(m)), `import toasts: ${t.join(' | ')}`);
      await grab(s);
      expect(/2,?005/.test(await cell(s, 'B6')), `the re-imported total reads ${await cell(s, 'B6')}`);
      await u.route(before);
      await sleep(2500);
      await grab(s);
    });

    await step('persistence', async () => {
      await s.exec('location.reload()');
      await sleep(6000);
      await waitBoot(s, u).catch(() => undefined);
      if ((await u.hash()) !== sheetHash) {
        await u.route(sheetHash);
        await sleep(2500);
      }
      await grab(s);
      await toSheet(s, 0);
      expect((await input(s, 'B6')) === '=SUM(B2:B5)', 'the SUM formula did not survive a reload');
      expect((await cell(s, 'B2')).startsWith('$'), 'the currency format did not survive a reload');
      expect((await s.exec('return window.__ctrl.frozen.rows')) === 1, 'the frozen header row did not survive a reload');
      expect((await s.exec('return window.__ctrl.sheets.length')) >= 2, 'the second sheet did not survive a reload');
      await u.shot('after-reload');
    });

    const errs = await u.errors();
    problems.push(...errs.map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
    rmSync(files, { recursive: true, force: true });
  }
  return problems;
}
