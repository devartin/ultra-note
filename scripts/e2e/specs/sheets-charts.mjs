// Charts and the filter on a spreadsheet, on the real desktop app (sh-mo#11, SH-31, walk-enc#20(g)).
//
// A small sales table typed into a new spreadsheet, then:
//   insert       the toolbar's Insert chart and the palette's "Insert chart" make a chart from the table around the
//                selection (columns, headers and labels detected), placed beside the table without covering it
//   data         typing a new value into the table redraws the chart (its axis grows to the new value)
//   edit         the edit popover changes the type, title, legend, cells (a bad range explains itself) and series
//                orientation; each change shows at once and is stored
//   arrange      dragging moves the chart by whole cells, the corner handle resizes it, arrows / Shift+arrows nudge it;
//                it scrolls with the grid (one transform per pane, the chart element is not rebuilt)
//   delete       Delete removes the selected chart and Ctrl+Z brings it back; the chart menu's Delete chart and the
//                toast's Undo do the same
//   filter       Ctrl+Shift+F turns the filter on around the selection; a column's menu hides a value, the rows go,
//                the row cursor skips them, editing a cell re-filters at once; the toolbar button turns it off
//   persistence  charts and the filter come back after leaving the spreadsheet and opening it again
//   xlsx         the export has xl/charts/chart1.xml (a native line chart over the same cells) and an autoFilter with
//                the shown values and the hidden row; importing that file keeps the chart and the filter
//   look         light and dark at 1440 and 900 px; nothing on the objects layer animates at rest
//   big table    on a 10,000-row table (far more than the grid's loaded tiles), Insert chart, Ctrl+Shift+F and Sort
//                from one deep cell take every row; the chart goes beside the rows on screen and says it shows the
//                first 5,000 rows
//   frozen       with frozen rows a new chart goes below them; a chart moved into the frozen rows is drawn whole and
//                stays put while the sheet scrolls; dragging it out drops it where the pointer lets go
//   pie          a new chart switched to Pie (legend at the bottom) keeps a full-size ring and its legend inside the box
//   filtered     a chart leaves out the rows the filter hides; its accessible summary describes the numbers
//   beside a filter  charts move and size with cells (fix round 2B, as in Excel): a chart inserted next to a filtered
//                table goes over rows that show (full size) and grows over its rows when the filter is off; one whose
//                rows are all filtered out is not drawn (no outline, nothing to focus) until they show again; one over
//                rows that show whose numbers are all filtered out says the filter is why; Ctrl+Shift+F works with the
//                chart picked; Ctrl+Shift+D in the grid switches the theme, not a fill
//   move and size  three charts one under the other beside a filtered table: each shrinks to its rows that show and
//                none covers another; ↓ moves the picked chart one shown row (24 px), a drag by whole shown rows,
//                Shift+↓/↑ grow and shrink it, its top handle moves only its top, and nothing else ever moves; a chart
//                filtered down to one row is not drawn and comes back; Delete + Ctrl+Z, reopening and the filter off
//                keep the cells; a chart deleted in another window is not brought back by ↓ (the toast names it) and
//                Delete on it just says it is deleted
//   studio       the Loan template's two charts sit side by side under its 6 frozen summary rows, above the schedule
//                (header row 23), wholly inside the grid at 1440 px, and scroll with the sheet; the Balance axis has
//                no negative step; the stacked chart's summary gives each series' range, not shares
//
// Needs xdotool for the GTK file choosers. Port from E2E_PORT (default 5240).
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardPlain, waitBoot } from '../lib/flows.mjs';
import { setWindowSize } from '../lib/shell.mjs';
import { idleWindow } from '../../gates/idle-probe.mjs';
import { grab, sel, type, input, cell, gtkFile, headerMenu, toasts, toolbarGroups, newSpreadsheet, wdActions } from './sheets-grid.mjs';

export const name = 'sheets-charts';
const here = dirname(fileURLToPath(import.meta.url));

const TABLE = [
  ['Month', 'Sales', 'Costs'],
  ['Jan', '120', '80'],
  ['Feb', '135', '85'],
  ['Mar', '150', '90'],
  ['Apr', '128', '95'],
  ['May', '160', '88'],
  ['Jun', '172', '92'],
];

async function until(fn, ms = 8000, step = 150) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(step);
  }
  return v;
}

/** Charts as the grid controller holds them (from the backend's workbook meta). */
const charts = (s) => s.exec(`return (window.__ctrl.charts||[]).map(c=>({id:c.id,type:c.spec.type,range:c.spec.range,title:c.spec.title||'',seriesIn:c.spec.seriesIn,headers:c.spec.headers,labels:c.spec.labels,legend:c.spec.legend,anchor:c.anchor}))`);
/** What a chart box shows. */
const chartDom = (s, id) =>
  s.exec(
    `const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');if(!b)return null;const r=b.getBoundingClientRect();` +
      `return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),selected:b.hasAttribute('data-selected'),focused:document.activeElement===b,` +
      `bars:b.querySelectorAll('.recharts-bar-rectangle').length,lines:b.querySelectorAll('.recharts-line').length,pie:b.querySelectorAll('.recharts-pie-sector').length,` +
      `ticks:[...b.querySelectorAll('.recharts-yAxis text, .recharts-yAxis-tick-labels text')].map(t=>t.textContent),` +
      `legend:[...b.querySelectorAll('.emp-chart-legend li')].map(l=>l.textContent.trim()),legendAt:b.querySelector('.emp-chart-legend')?.dataset.at||null,` +
      `title:b.querySelector('.emp-chart-title')?.textContent||'',handles:b.querySelectorAll('.emp-chart-handle').length,label:b.getAttribute('aria-label'),` +
      `xticks:[...b.querySelectorAll('.recharts-xAxis text, .recharts-xAxis-tick-labels text')].map(t=>t.textContent),note:b.querySelector('.emp-chart-note')?.textContent||'',` +
      `summary:b.querySelector('figure.emp-chart')?.getAttribute('aria-label')||'',pane:b.closest('[data-pane]')?.dataset.pane||null,` +
      `paneBox:(()=>{const p=b.closest('[data-pane]');if(!p)return null;const q=p.getBoundingClientRect();return {x:Math.round(q.x),y:Math.round(q.y),w:Math.round(q.width),h:Math.round(q.height)}})(),` +
      `ring:(()=>{const e=b.querySelector('figure.emp-chart .recharts-surface');if(!e)return null;const q=e.getBoundingClientRect();return {w:Math.round(q.width),h:Math.round(q.height)}})(),` +
      `pieList:(()=>{const e=b.querySelector('figure.emp-chart ul');if(!e)return null;const q=e.getBoundingClientRect();return {x:Math.round(q.x),y:Math.round(q.y),w:Math.round(q.width),h:Math.round(q.height),n:e.children.length}})()}`,
    [id],
  );
const filterState = (s) =>
  s.exec(
    `const c=window.__ctrl,f=c.filter;return f?{rect:f.rect,cols:f.cols,hiddenRows:f.hiddenRows,hidden:[...Array(12).keys()].filter(i=>c.rows.isHidden(i)),` +
      `keys:[...document.querySelectorAll('.emp-filter-key')].map(k=>k.getAttribute('aria-label'))}:null`,
  );
/** Writes the table in one backend call (setup, not under test), then reloads the grid. */
async function putTable(s, rows) {
  const edits = rows.flatMap((row, r) => row.map((v, c) => ({ row: r, col: c, input: v })));
  await s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('sheet_set_cells',{req:{sheetId:window.__ctrl.sheetId,edits:arguments[0],visible:{r0:0,c0:0,r1:60,c1:30}}}).then(()=>window.__ctrl.reloadSheet()).then(()=>done(true),e=>done(String(e)))`,
    [edits],
  );
  await sleep(600);
}
/** The input labelled `label` inside `within` (a CSS selector usable with find()). */
const labelledInput = (s, within, label) =>
  s.exec(`const l=[...document.querySelectorAll(arguments[0]+' label')].find(l=>l.textContent.trim()===arguments[1]);const i=l&&document.getElementById(l.htmlFor);return i?'#'+CSS.escape(i.id):null`, [within, label]);
/** Clicks a button (or radio) by its text inside `within` with a real WebDriver click (a menu item's text may be
 * followed by its shortcut). */
async function clickText(s, within, text, role = 'button,[role=radio],[role=menuitem]') {
  const id = await s.exec(
    `const all=[...document.querySelectorAll(arguments[0])].flatMap(w=>[...w.querySelectorAll(arguments[2])]);const e=all.find(b=>b.textContent.trim()===arguments[1])||all.find(b=>b.getAttribute('role')==='menuitem'&&b.textContent.trim().startsWith(arguments[1]));` +
      `if(!e)return null;if(!e.id)e.id='e2e-'+Math.random().toString(36).slice(2);return '#'+CSS.escape(e.id)`,
    [within, text, role],
  );
  if (!id) throw new Error(`no "${text}" in ${within}`);
  await s.click(await s.find(id));
}
const mouse = (s, port, acts) => wdActions(s, port, [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: acts }]);
async function drag(s, port, from, dx, dy) {
  const steps = 6;
  const acts = [{ type: 'pointerMove', x: from.x, y: from.y, duration: 0 }, { type: 'pointerDown', button: 0 }];
  for (let i = 1; i <= steps; i++) acts.push({ type: 'pointerMove', x: Math.round(from.x + (dx * i) / steps), y: Math.round(from.y + (dy * i) / steps), duration: 40 });
  acts.push({ type: 'pointerUp', button: 0 });
  await mouse(s, port, acts);
}
/** A real click in the middle of the element `css`. */
async function clickAt(s, port, css) {
  const p = await s.exec(`const e=document.querySelector(arguments[0]);if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`, [css]);
  if (!p) throw new Error(`nothing matches ${css}`);
  await mouse(s, port, [{ type: 'pointerMove', x: p.x, y: p.y, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }]);
}
const sameRect = (a, b) => !!a && !!b && a.r0 === b.r0 && a.c0 === b.c0 && a.r1 === b.r1 && a.c1 === b.c1;
/** Insert chart from the toolbar (or its More tools menu at narrow widths); resolves to the new chart. */
async function insertFromToolbar(s, ms = 15000) {
  const before = new Set((await charts(s)).map((c) => c.id));
  const g = await toolbarGroups(s);
  if (g?.shown.includes('insert')) await s.click(await s.find('.emp-sheet-toolbar button[aria-label="Insert chart"]'));
  else {
    await s.click(await s.find('.emp-sheet-toolbar button[aria-label="More tools"]'));
    await sleep(600);
    await clickText(s, '[role=menu]', 'Chart', '[role=menuitem]');
  }
  return until(async () => (await charts(s)).find((c) => !before.has(c.id)) || null, ms);
}
/** A cell as the backend has it (not limited to the tiles the grid has loaded). */
const backendCell = (s, row, col) =>
  s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke('sheet_get_cell',{req:{sheetId:window.__ctrl.sheetId,row:arguments[0],col:arguments[1]}}).then(c=>done(c.display),e=>done('ERR '+String(e&&e.message||e)))`, [row, col]);

/** A Tauri command called straight from the page (setup, or "another window"): { r } or { e }. */
const invoke = (s, cmd, req) =>
  s.execAsync(`const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(r=>done({r}),e=>done({e:JSON.stringify(e)}))`, [cmd, req]);
/** WebDriver's Delete key. */
const DELETE = '\uE017';
/** A chart's cells as the grid controller holds them (undefined when there is no such chart). */
const anchorOf = async (s, id) => (await charts(s)).find((c) => c.id === id)?.anchor;
/** How many rows of an anchor show (the filter hides the others). */
const shownIn = (s, a) => s.exec(`const c=window.__ctrl,a=arguments[0];let n=0;for(let r=a.r0;r<=a.r1;r++)if(!c.rows.isHidden(r))n++;return n`, [a]);
/** How tall an anchor's rows are on screen (rows the filter hides take no space). */
const spanPx = (s, a) => s.exec(`const c=window.__ctrl,a=arguments[0];return Math.round(c.rows.end(a.r1)-c.rows.offset(a.r0))`, [a]);
/** Whether a chart is drawn (one filtered down past reading is not), picked and has the keyboard. */
const boxState = (s, id) =>
  s.exec(
    `const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');if(!b)return null;const r=b.getBoundingClientRect();` +
      `return {display:b.style.display,drawn:getComputedStyle(b).display!=='none'&&r.height>0,h:Math.round(r.height),selected:window.__ctrl.selectedChart===arguments[0],focused:document.activeElement===b}`,
    [id],
  );
/** Chart outlines on screen that are no chart: a drag outline left behind, or a box too thin to read (fix round 2B). */
const strayOutlines = (s) =>
  s.exec(
    `const on=(e)=>{const r=e.getBoundingClientRect();return getComputedStyle(e).display!=='none'&&r.width>0&&r.height>0};` +
      `return [...document.querySelectorAll('.emp-chart-ghost')].filter(on).length+[...document.querySelectorAll('.emp-chart-box')].filter(b=>on(b)&&b.getBoundingClientRect().height<48).length`,
  );
/** What a chart's box draws for its height, and whether it all stays inside (fix round 2B r3): text past the box's
 *  edges (measured unclipped, so clipping cannot hide it), value-axis labels that pile up, a legend, a title. */
const layoutOf = (s, id) =>
  s.exec(
    `const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');if(!b)return null;const r=b.getBoundingClientRect();` +
      `const seen=(e)=>{const q=e.getBoundingClientRect();return q.width>0&&q.height>0&&getComputedStyle(e).visibility!=='hidden'};` +
      `const texts=[...b.querySelectorAll('svg text, .emp-chart-title, .emp-chart-note, .emp-chart-legend li')].filter(seen).map(e=>e.getBoundingClientRect());` +
      `const out=texts.filter(q=>q.top<r.top-1||q.bottom>r.bottom+1||q.left<r.left-1||q.right>r.right+1).length;` +
      `const ys=[...b.querySelectorAll('.recharts-yAxis-tick-labels text')].filter(seen).map(e=>e.getBoundingClientRect()).sort((p,q)=>p.top-q.top);` +
      `let pile=0;for(let i=1;i<ys.length;i++)if(ys[i].top<ys[i-1].bottom-1)pile++;` +
      `return {h:Math.round(r.height),fit:b.dataset.fit||'full',texts:texts.length,outside:out,yTicks:ys.length,yPile:pile,legend:!!b.querySelector('.emp-chart-legend'),title:!!b.querySelector('.emp-chart-title')}`,
    [id],
  );
/** The layout a chart drawn `h` px tall should have (geometry.ts `chartFit`: under 100 px the shape alone, under 140 px
 *  no legend), and whether `l` keeps to it: value-axis labels apart, nothing outside the box. */
const fitFor = (h) => (h < 100 ? 'tiny' : h < 140 ? 'compact' : 'full');
const keepsToFit = (l) => !!l && l.fit === fitFor(l.h) && l.outside === 0 && l.yPile === 0 && (l.fit === 'full' || !l.legend) && (l.fit !== 'tiny' || (!l.title && l.texts === 0));
/** Marks the toasts on screen, so `newToasts` reads only the ones that come after. */
const markToasts = (s) => s.exec(`document.querySelectorAll('.emp-toast').forEach(t=>t.setAttribute('data-e2e-seen',''))`);
const newToasts = (s) => s.exec(`return [...document.querySelectorAll('.emp-toast:not([data-e2e-seen])')].map(t=>t.textContent.replace(/\\s+/g,' ').trim())`);
/** How far two boxes cover each other vertically (0 when they don't meet). */
const overlap = (a, b) => (Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) ? Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) : 0);

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5240);
  if (process.env.E2E_DBUS) process.env.DBUS_SESSION_BUS_ADDRESS = process.env.E2E_DBUS;
  const files = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'ultranote-charts-'));
  const s = await desktopSession({ app: process.env.ULTRANOTE_BIN || resolve(here, '..', '..', '..', 'target', 'devurl', 'debug', 'emp-app'), port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  const expect = (ok, what) => {
    if (!ok) problems.push(what);
  };
  const step = async (label, fn) => {
    try {
      await fn();
    } catch (e) {
      problems.push(`${label}: ${e.message}`);
      await u.shot(`fail-${label.replace(/\W+/g, '_')}`).catch(() => undefined);
    }
  };
  let sheetHash = '';
  let chartId = '';
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { apps: ['Spreadsheets'], tasks: false });
    await setWindowSize(s, port, 1440, 900);
    await sleep(800);
    await step('table', async () => {
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      sheetHash = await u.hash();
      await putTable(s, TABLE);
      expect((await cell(s, 'C7')) === '92', `the table did not land (C7 reads "${await cell(s, 'C7')}")`);
      // Copy of loaded cells (the grid's own TSV, not the mock engine's: engine/tsv.ts).
      const clip = await s.exec(`return window.__ctrl.clipFromCache({r0:0,c0:0,r1:1,c1:2})?.tsv ?? null`);
      expect(clip === 'Month\tSales\tCosts\r\nJan\t120\t80', `copying A1:C2 gives ${JSON.stringify(clip)}`);
      // The cell menu offers both features.
      await sel(s, 'B3');
      await s.chord([KEY.shift], '\uE03A');
      await sleep(800);
      const menu = await s.exec(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].map(e=>e.textContent.trim())`);
      expect(menu.some((m) => /^Insert chart/.test(m)) && menu.some((m) => /filter/i.test(m)), `the cell menu has no chart / filter items: ${menu.join(' | ')}`);
      await s.keys(KEY.escape);
      await sleep(400);
    });

    await step('insert from the toolbar', async () => {
      await sel(s, 'B3');
      const g = await toolbarGroups(s);
      if (g?.shown.includes('insert')) await s.click(await s.find('.emp-sheet-toolbar button[aria-label="Insert chart"]'));
      else {
        await s.click(await s.find('.emp-sheet-toolbar button[aria-label="More tools"]'));
        await sleep(600);
        await clickText(s, '[role=menu]', 'Chart', '[role=menuitem]');
      }
      const list = await until(async () => ((await charts(s)).length === 1 ? charts(s) : null));
      if (!list) throw new Error('Insert chart made no chart');
      const c = list[0];
      chartId = c.id;
      expect(c.type === 'bar' && c.range === 'A1:C7' && c.seriesIn === 'cols' && c.headers === true && c.labels === true, `the chart reads ${JSON.stringify(c)}, expected a bar chart of A1:C7 with headers and labels`);
      expect(c.anchor.c0 >= 3, `the chart covers the table (anchor ${JSON.stringify(c.anchor)})`);
      expect(c.anchor.r0 >= 1, `the chart starts on the first row, under the column headings (anchor ${JSON.stringify(c.anchor)})`);
      const dom = await until(async () => {
        const d = await chartDom(s, chartId);
        return d && d.bars >= 12 ? d : null;
      });
      expect(!!dom, `the chart draws ${JSON.stringify(await chartDom(s, chartId))}, expected 12 bars`);
      if (dom) {
        expect(dom.selected && dom.handles === 8, 'a new chart is not selected with its 8 handles');
        expect(JSON.stringify(dom.legend) === '["Sales","Costs"]', `legend ${JSON.stringify(dom.legend)}`);
        expect(/column chart of A1:C7: 2 series over 6 points/.test(dom.label || ''), `the chart's accessible name is "${dom.label}"`);
      }
      await u.shot('inserted-light-1440');
    });

    await step('redraws when its cells change', async () => {
      const before = (await chartDom(s, chartId))?.ticks ?? [];
      await type(s, 'B2', '400');
      const after = await until(async () => {
        const d = await chartDom(s, chartId);
        return d && d.ticks.some((t) => Number(t.replace(/,/g, '')) >= 400) ? d.ticks : null;
      });
      expect(!!after, `the chart's axis stayed ${JSON.stringify(before)} after B2 became 400 (now ${JSON.stringify((await chartDom(s, chartId))?.ticks)})`);
      await type(s, 'B2', '120');
      await until(async () => !(await chartDom(s, chartId))?.ticks.some((t) => Number(t.replace(/,/g, '')) >= 400));
    });

    await step('edit popover', async () => {
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [chartId]);
      await sleep(400);
      await s.click(await s.find(`.emp-chart-box[data-chart-id="${chartId}"] button[aria-label="Edit chart"]`));
      if (!(await until(() => s.exec(`return !!document.querySelector('.emp-chart-editor')`)))) throw new Error('the edit popover did not open');
      // Type.
      await clickText(s, '.emp-chart-editor', 'Line', '[role=radio]');
      expect(!!(await until(async () => (await charts(s))[0]?.type === 'line' && (await chartDom(s, chartId))?.lines >= 2)), `Line did not take: ${JSON.stringify((await charts(s))[0])}`);
      // Title.
      const titleSel = await labelledInput(s, '.emp-chart-editor', 'Title');
      await s.click(await s.find(titleSel));
      await s.chord([KEY.ctrl], 'a');
      await s.keys(`Sales by month${KEY.enter}`);
      expect(!!(await until(async () => (await chartDom(s, chartId))?.title === 'Sales by month')), `the title shows "${(await chartDom(s, chartId))?.title}"`);
      // Legend on the right.
      await clickText(s, '.emp-chart-editor', 'Right', '[role=radio]');
      expect(!!(await until(async () => (await chartDom(s, chartId))?.legendAt === 'right')), 'the legend did not move to the right');
      // Cells: fewer columns, then a range on another sheet (refused in words), then back.
      const cellsSel = await labelledInput(s, '.emp-chart-editor', 'Cells');
      await s.click(await s.find(cellsSel));
      await s.chord([KEY.ctrl], 'a');
      await s.keys(`A1:B7${KEY.enter}`);
      expect(!!(await until(async () => JSON.stringify((await chartDom(s, chartId))?.legend) === '["Sales"]')), `cells A1:B7 show ${JSON.stringify((await chartDom(s, chartId))?.legend)}`);
      await s.chord([KEY.ctrl], 'a');
      await s.keys(`Other!A1:B2${KEY.enter}`);
      expect(!!(await until(() => u.has('A chart can only show cells on its own sheet.'))), 'a range on another sheet was not explained');
      expect((await charts(s))[0]?.range === 'A1:B7', 'a refused range was stored');
      await s.chord([KEY.ctrl], 'a');
      await s.keys(`A1:C7${KEY.enter}`);
      await until(async () => (await charts(s))[0]?.range === 'A1:C7');
      // Series in rows: one series per month.
      await clickText(s, '.emp-chart-editor', 'Rows', '[role=radio]');
      expect(!!(await until(async () => (await chartDom(s, chartId))?.legend.length === 6)), `series in rows: legend ${JSON.stringify((await chartDom(s, chartId))?.legend)}`);
      await u.shot('editor-light-1440');
      await clickText(s, '.emp-chart-editor', 'Columns', '[role=radio]');
      await until(async () => (await chartDom(s, chartId))?.legend.length === 2);
      const c = (await charts(s))[0];
      expect(c.type === 'line' && c.title === 'Sales by month' && c.legend === 'right' && c.seriesIn === 'cols' && c.range === 'A1:C7', `stored chart ${JSON.stringify(c)}`);
      await s.keys(KEY.escape);
      expect(!!(await until(() => s.exec(`return !document.querySelector('.emp-chart-editor')`))), 'Escape did not close the edit popover');
    });

    await step('move, resize and nudge', async () => {
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [chartId]);
      await sleep(400);
      const a0 = (await charts(s))[0].anchor;
      const d0 = await chartDom(s, chartId);
      // Drag from the plot (left part, clear of the tools and handles): a column left, three rows down.
      await drag(s, port, { x: d0.x + 60, y: d0.y + Math.round(d0.h / 2) }, -100, 70);
      const a1 = await until(async () => {
        const a = (await charts(s))[0].anchor;
        return a.c0 !== a0.c0 || a.r0 !== a0.r0 ? a : null;
      });
      expect(!!a1 && a1.c0 === a0.c0 - 1 && a1.r0 === a0.r0 + 3 && a1.c1 - a1.c0 === a0.c1 - a0.c0 && a1.r1 - a1.r0 === a0.r1 - a0.r0, `dragging by (-100, 70) moved the anchor ${JSON.stringify(a0)} → ${JSON.stringify(a1)}`);
      expect(!!(await until(async () => (await chartDom(s, chartId))?.focused, 2000)), 'after a drag the chart does not have the keyboard');
      // The bottom-right handle resizes.
      const h = await s.exec(`const e=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"] .emp-chart-handle[data-h=se]');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`, [chartId]);
      if (!h) throw new Error('no resize handle on the selected chart');
      const b0 = (await charts(s))[0].anchor;
      await drag(s, port, h, 120, 60);
      const b1 = await until(async () => {
        const a = (await charts(s))[0].anchor;
        return a.c1 !== b0.c1 || a.r1 !== b0.r1 ? a : null;
      });
      expect(!!b1 && b1.c1 > b0.c1 && b1.r1 > b0.r1 && b1.r0 === b0.r0 && b1.c0 === b0.c0, `the corner handle resized ${JSON.stringify(b0)} → ${JSON.stringify(b1)}`);
      // Keyboard: the selected chart has focus; arrows move it a cell, Shift+arrows grow it.
      const k0 = (await charts(s))[0].anchor;
      const focused = await until(async () => (await chartDom(s, chartId))?.focused);
      expect(!!focused, 'the selected chart does not have the keyboard');
      await s.keys(KEY.right);
      await until(async () => (await charts(s))[0].anchor.c0 === k0.c0 + 1);
      await s.chord([KEY.shift], KEY.down);
      const k1 = await until(async () => {
        const a = (await charts(s))[0].anchor;
        return a.r1 === k0.r1 + 1 ? a : null;
      });
      expect(!!k1 && k1.c0 === k0.c0 + 1 && k1.c1 === k0.c1 + 1 && k1.r0 === k0.r0, `→ then Shift+↓ gave ${JSON.stringify((await charts(s))[0].anchor)} from ${JSON.stringify(k0)}`);
      // Back near the table for the rest of the run.
      await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:{r0:1,c0:4,r1:14,c1:9}})`, [chartId]);
      await sleep(800);
    });

    await step('scrolls with the grid', async () => {
      await s.exec(`window.__chartEl=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]')`, [chartId]);
      const y0 = (await chartDom(s, chartId)).y;
      // A scripted scroll, one step per frame: the chart follows the grid and keeps its element.
      const res = await s.execAsync(
        `const done=arguments[arguments.length-1];const el=document.querySelector('.emp-sheet-scroll');let i=0,last=performance.now(),worst=0;` +
          `const tick=()=>{const t=performance.now();if(i)worst=Math.max(worst,t-last);last=t;if(i++<24){el.scrollTop+=5;requestAnimationFrame(tick)}else setTimeout(()=>done({worst:Math.round(worst),top:el.scrollTop}),120)};requestAnimationFrame(tick)`,
      );
      await sleep(300);
      const d1 = await chartDom(s, chartId);
      const same = await s.exec(`return window.__chartEl===document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]')`, [chartId]);
      expect(Math.abs(y0 - d1.y - res.top) <= 2, `the chart moved ${y0 - d1.y}px for a ${res.top}px scroll`);
      expect(same, 'the chart element was rebuilt while scrolling');
      console.log(`  sheets-charts: scroll with a chart, worst frame ${res.worst} ms`);
      await s.exec(`const el=document.querySelector('.emp-sheet-scroll');el.scrollTop=0`);
      await sleep(400);
    });

    await step('delete and undo', async () => {
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [chartId]);
      await until(async () => (await chartDom(s, chartId))?.focused);
      await s.keys('\uE017');
      expect(!!(await until(async () => (await charts(s)).length === 0 && !(await chartDom(s, chartId)))), 'Delete did not remove the selected chart');
      expect(!!(await until(async () => (await toasts(s)).some((t) => /Chart deleted/.test(t)), 3000)), `no "Chart deleted" toast: ${(await toasts(s)).join(' | ')}`);
      await s.chord([KEY.ctrl], 'z');
      expect(!!(await until(async () => (await charts(s))[0]?.id === chartId, 10000)), 'Ctrl+Z did not bring the chart back');
      // The chart menu, then the toast's Undo.
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [chartId]);
      await sleep(400);
      await clickAt(s, port, `.emp-chart-box[data-chart-id="${chartId}"] button[aria-label="Chart options"]`);
      if (!(await until(() => s.exec(`return !!document.querySelector('[role=menu] [role=menuitem]')`), 3000))) throw new Error('clicking "Chart options" opened no menu');
      await clickText(s, '[role=menu]', 'Delete chart', '[role=menuitem]');
      expect(!!(await until(async () => (await charts(s)).length === 0)), 'Delete chart in the chart menu did nothing');
      await sleep(300);
      const undo = await s.exec(`const b=[...document.querySelectorAll('.emp-toast button')].find(b=>b.textContent.trim()==='Undo');if(!b)return false;b.click();return true`);
      expect(undo, 'the "Chart deleted" toast has no Undo');
      expect(!!(await until(async () => (await charts(s)).length === 1, 10000)), 'Undo on the toast did not bring the chart back');
      chartId = (await charts(s))[0]?.id || chartId;
    });

    await step('insert from the palette', async () => {
      await s.exec(`window.__ctrl.selectChart(null)`);
      await sel(s, 'A3');
      await s.chord([KEY.ctrl], 'k');
      await sleep(800);
      await s.keys('Insert chart');
      await sleep(900);
      await s.keys(KEY.enter);
      const two = await until(async () => ((await charts(s)).length === 2 ? charts(s) : null));
      if (!two) throw new Error('the palette\'s "Insert chart" made no chart');
      const [a, b] = two.map((c) => c.anchor);
      const overlap = a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;
      expect(!overlap, `the second chart lands on the first: ${JSON.stringify(a)} / ${JSON.stringify(b)}`);
      const second = two.find((c) => c.id !== chartId);
      await until(async () => (await chartDom(s, second.id))?.focused);
      await s.keys('\uE017');
      expect(!!(await until(async () => (await charts(s)).length === 1)), 'the second chart was not deleted with Delete');
    });

    await step('filter', async () => {
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(300);
      await sel(s, 'B3');
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      const f = await until(async () => {
        const v = await filterState(s);
        return v && v.keys.length === 3 ? v : null;
      });
      if (!f) throw new Error(`Ctrl+Shift+F did not turn the filter on (${JSON.stringify(await filterState(s))})`);
      expect(sameRect(f.rect, { r0: 0, c0: 0, r1: 6, c1: 2 }), `the filter covers ${JSON.stringify(f.rect)}, expected A1:C7`);
      const pressed = await s.exec(`const b=document.querySelector('.emp-sheet-toolbar button[aria-pressed]');return b?{p:b.getAttribute('aria-pressed'),l:b.getAttribute('aria-label')}:null`);
      expect(!pressed || pressed.p === 'true', `the toolbar's filter button reads ${JSON.stringify(pressed)}`);
      // Hide February from the Month column's menu.
      await s.click(await s.find('.emp-filter-key[aria-label="Filter Month"]'));
      if (!(await until(() => s.exec(`return !!document.querySelector('.emp-filter-menu [role=group] [role=checkbox]')`)))) throw new Error('the Month filter menu did not open');
      await u.shot('filter-menu-light-1440');
      await s.exec(`const l=[...document.querySelectorAll('.emp-filter-menu label')].find(l=>l.textContent.trim()==='Feb');l&&l.click()`);
      await sleep(300);
      await clickText(s, '.emp-filter-menu', 'Apply', 'button');
      const hid = await until(async () => {
        const v = await filterState(s);
        return v && v.hidden.join() === '2' ? v : null;
      });
      expect(!!hid, `hiding Feb hid rows ${JSON.stringify((await filterState(s))?.hidden)}`);
      expect((await filterState(s))?.keys.includes('Filter Month (on)'), 'the Month key does not show that it filters');
      // The row cursor skips the hidden row.
      await sel(s, 'A2');
      await s.keys(KEY.down);
      await sleep(300);
      const at = await s.exec('return window.__ctrl.sel.active');
      expect(at.r === 3, `↓ from A2 landed on row ${at.r + 1}, expected row 4 (row 3 is hidden)`);
      // Editing a cell re-filters at once.
      await type(s, 'A5', 'Feb');
      expect(!!(await until(async () => (await filterState(s))?.hidden.join() === '2,4')), `after A5 became Feb the hidden rows are ${JSON.stringify((await filterState(s))?.hidden)}`);
      await s.chord([KEY.ctrl], 'z');
      expect(!!(await until(async () => (await filterState(s))?.hidden.join() === '2')), 'undoing the edit did not show the row again');
      expect((await input(s, 'A5')) === 'Apr', `A5 reads "${await input(s, 'A5')}" after undo`);
      await u.shot('filtered-light-1440');
      // The toolbar turns it off.
      const g = await toolbarGroups(s);
      if (g?.shown.includes('insert')) await s.click(await s.find('.emp-sheet-toolbar button[aria-label="Turn filter off"]'));
      else await s.exec('return window.__ctrl.toggleFilter()');
      expect(!!(await until(async () => !(await filterState(s)) && (await s.exec('return window.__ctrl.rows.hiddenCount')) === 0)), 'the toolbar button did not turn the filter off');
      // On again for the rest of the run (setup).
      await sel(s, 'A1');
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      await until(async () => !!(await filterState(s)));
      await s.exec('return window.__ctrl.setFilterColumn(0,["Feb"])');
      await until(async () => (await filterState(s))?.hidden.join() === '2');
    });

    await step('persistence', async () => {
      const before = await charts(s);
      await u.route('#/');
      await sleep(2000);
      await u.route(sheetHash);
      await sleep(2000);
      if (!(await grab(s))) throw new Error('the spreadsheet did not open again');
      const after = await until(async () => ((await charts(s)).length ? charts(s) : null));
      expect(JSON.stringify(after) === JSON.stringify(before), `charts after reopening ${JSON.stringify(after)}, before ${JSON.stringify(before)}`);
      const f = await until(async () => {
        const v = await filterState(s);
        return v && v.hidden.join() === '2' ? v : null;
      });
      expect(!!f, `the filter after reopening: ${JSON.stringify(await filterState(s))}`);
      expect(!!(await until(async () => (await chartDom(s, chartId))?.lines >= 2)), 'the reopened chart does not draw');
    });

    await step('xlsx', async () => {
      // The chart covers Feb's row, which the filter hides: it moves and sizes with its cells, so the file anchors it to
      // the same cells and importing gives them back (fix round 2B).
      const exported = (await charts(s))[0]?.anchor;
      const xl = join(files, 'sales.xlsx');
      await headerMenu(s, port, 'Export', 'Excel workbook');
      await gtkFile(s, xl, { save: true });
      const t0 = Date.now();
      while (!existsSync(xl) && Date.now() - t0 < 10000) await sleep(300);
      if (!existsSync(xl)) throw new Error('the .xlsx was not written');
      await sleep(800);
      const dir = join(files, 'x');
      mkdirSync(dir, { recursive: true });
      execSync(`cd '${dir}' && unzip -o -q '${xl}'`);
      const chartXml = existsSync(join(dir, 'xl', 'charts', 'chart1.xml')) ? readFileSync(join(dir, 'xl', 'charts', 'chart1.xml'), 'utf8') : '';
      expect(!!chartXml, 'the export has no xl/charts/chart1.xml');
      expect(/<c:lineChart>/.test(chartXml), 'chart1.xml is not a line chart');
      expect(/\$B\$2:\$B\$7/.test(chartXml) && /\$C\$2:\$C\$7/.test(chartXml) && /\$A\$2:\$A\$7/.test(chartXml), 'chart1.xml does not read B2:B7, C2:C7 with A2:A7 as categories');
      expect(/Sales by month/.test(chartXml), 'chart1.xml lost the title');
      const sheet1 = readFileSync(join(dir, 'xl', 'worksheets', 'sheet1.xml'), 'utf8');
      expect(/<autoFilter ref="A1:C7"/.test(sheet1), 'the export has no autoFilter over A1:C7');
      expect(/<filterColumn colId="0"/.test(sheet1) && /val="Jan"/.test(sheet1) && !/<filter val="Feb"/.test(sheet1), 'the autoFilter does not list the shown months (without Feb)');
      expect(/<row r="3"[^>]*hidden="1"/.test(sheet1), 'row 3 (Feb) is not hidden in the export');
      const drawing = existsSync(join(dir, 'xl', 'drawings', 'drawing1.xml')) ? readFileSync(join(dir, 'xl', 'drawings', 'drawing1.xml'), 'utf8') : '';
      const from = /<xdr:from><xdr:col>(\d+)<\/xdr:col><xdr:colOff>\d+<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row>/.exec(drawing);
      const to = /<xdr:to><xdr:col>(\d+)<\/xdr:col><xdr:colOff>(\d+)<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row><xdr:rowOff>(\d+)<\/xdr:rowOff>/.exec(drawing);
      // The `to` corner is the cell after the anchor's last one (offset 0), or inside its last one.
      const lastRow = to ? (Number(to[4]) === 0 ? Number(to[3]) - 1 : Number(to[3])) : -1;
      expect(!!exported && !!from && Number(from[1]) === exported.c0 && Number(from[2]) === exported.r0 && lastRow === exported.r1 && !/editAs="(oneCell|absolute)"/.test(drawing), `the drawing anchors the chart at ${from && from.slice(1).join(',')} → ${to && to.slice(1).join(',')} (${/editAs="\w+"/.exec(drawing)?.[0] ?? 'two-cell'}), expected rows ${exported?.r0}-${exported?.r1} from column ${exported?.c0}`);
      // Importing the file keeps both.
      const back = await u.hash();
      await headerMenu(s, port, 'Import', 'as a new spreadsheet');
      await gtkFile(s, xl);
      await u.waitText('Created “sales”', 20000);
      await sleep(1500);
      await grab(s);
      const imported = await until(async () => ((await charts(s)).length ? charts(s) : null));
      expect(imported?.length === 1 && imported[0].type === 'line' && imported[0].range === 'A1:C7', `the imported chart: ${JSON.stringify(imported)}`);
      expect(!!imported?.[0] && sameRect(imported[0].anchor, exported), `the imported chart is on ${JSON.stringify(imported?.[0]?.anchor)}, exported from ${JSON.stringify(exported)}`);
      const f = await until(async () => await filterState(s));
      expect(f && sameRect(f.rect, { r0: 0, c0: 0, r1: 6, c1: 2 }) && f.hidden.includes(2), `the imported filter: ${JSON.stringify(f)}`);
      const t = await toasts(s);
      expect(!t.some((m) => /debug|panic|serde/i.test(m)), `import toasts: ${t.join(' | ')}`);
      await u.route(back);
      await sleep(2000);
      await grab(s);
    });

    await step('look', async () => {
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [chartId]);
      await sleep(600);
      // At rest nothing on the objects layer animates.
      const moving = await s.exec(`return document.getAnimations().filter(a=>a.playState==='running'&&a.effect&&a.effect.target&&a.effect.target.closest&&a.effect.target.closest('.emp-sheet-objects')).length`);
      expect(moving === 0, `${moving} animations run on the chart layer at rest`);
      // A chart (picked, with its handles) and the filter keys on screen cost nothing at rest: no frames, ~0 CPU.
      const idle = await idleWindow(s, { ms: 4000, settleMs: 5000 });
      console.log(`  sheets-charts: at rest with a chart and a filter: ${idle.raf} frames, ${idle.subSecondTimers} sub-second timers, ${idle.muts} mutations, ${idle.running.length + idle.infinite.length} animations, CPU ${idle.cpu.map((c) => `${c.name} ${c.pct}%`).join(', ')}`);
      expect(idle.raf === 0, `${idle.raf} animation frames in 4 s at rest with a chart on screen: ${JSON.stringify(idle.rafSources)}`);
      expect(idle.subSecondTimers === 0, `sub-second timers at rest with a chart on screen: ${JSON.stringify(idle.timers)}`);
      for (const c of idle.cpu) expect(c.pct <= (/WebKit|WebProcess/i.test(c.name) ? 4 : 2), `${c.name} used ${c.pct}% CPU at rest with a chart on screen`);
      const theme0 = await s.exec('return document.documentElement.dataset.theme');
      for (const [w, h] of [[1440, 900], [900, 768]]) {
        await setWindowSize(s, port, w, h);
        await sleep(900);
        for (const pass of [0, 1]) {
          const theme = await s.exec('return document.documentElement.dataset.theme');
          await u.shot(`chart-${theme}-${w}`);
          const d = await chartDom(s, chartId);
          expect(!!d && d.w > 100 && d.h > 100, `${theme} ${w}px: chart box ${JSON.stringify(d && { w: d.w, h: d.h })}`);
          if (!pass) {
            await s.chord([KEY.ctrl, KEY.shift], 'd');
            await sleep(1200);
          }
        }
      }
      if ((await s.exec('return document.documentElement.dataset.theme')) !== theme0) {
        await s.chord([KEY.ctrl, KEY.shift], 'd');
        await sleep(800);
      }
      await setWindowSize(s, port, 1440, 900);
    });

    await step('filtered rows leave the chart', async () => {
      // The persistence step left the filter on with Feb hidden; the line chart of A1:C7 draws five months.
      await s.exec(`window.__ctrl.selectChart(null)`);
      const f = await until(async () => {
        const v = await filterState(s);
        return v && v.hidden.join() === '2' ? v : null;
      });
      if (!f) throw new Error(`the filter is not hiding Feb: ${JSON.stringify(await filterState(s))}`);
      const shown = await until(async () => {
        const d = await chartDom(s, chartId);
        return d && d.xticks.length && !d.xticks.includes('Feb') ? d : null;
      });
      expect(!!shown && shown.xticks.includes('Jan') && shown.xticks.includes('Jun'), `with Feb filtered out the chart's months read ${JSON.stringify((await chartDom(s, chartId))?.xticks)}`);
      if (shown) {
        expect(/Sales from 120 \(Jan\) to 172 \(Jun\)/.test(shown.summary) && !/%/.test(shown.summary), `the line chart's summary reads "${shown.summary}"`);
        expect(!/Feb/.test(shown.summary), `the summary still counts the hidden month: "${shown.summary}"`);
      }
      // Showing every row brings the month back.
      await s.exec('return window.__ctrl.setFilterColumn(0,[])');
      expect(!!(await until(async () => (await chartDom(s, chartId))?.xticks.includes('Feb'))), `with the filter cleared the months read ${JSON.stringify((await chartDom(s, chartId))?.xticks)}`);
    });

    await step('pie the newcomer way', async () => {
      // Insert chart (legend at the bottom), then Pie in the edit popover: a full ring, the legend inside the box.
      await s.exec(`window.__ctrl.selectChart(null)`);
      await sel(s, 'B3');
      const c = await insertFromToolbar(s);
      if (!c) throw new Error('Insert chart made no chart');
      expect(c.legend === 'bottom', `a new chart's legend is ${c.legend}`);
      await until(async () => (await chartDom(s, c.id))?.focused);
      await s.click(await s.find(`.emp-chart-box[data-chart-id="${c.id}"] button[aria-label="Edit chart"]`));
      if (!(await until(() => s.exec(`return !!document.querySelector('.emp-chart-editor')`)))) throw new Error('the edit popover did not open');
      await clickText(s, '.emp-chart-editor', 'Pie', '[role=radio]');
      const d = await until(async () => {
        const v = await chartDom(s, c.id);
        return v && v.pie >= 6 && v.ring && v.pieList ? v : null;
      });
      await s.keys(KEY.escape);
      expect(!!(await until(() => s.exec(`return !document.querySelector('.emp-chart-editor')`))), 'Escape did not close the edit popover');
      await sleep(400);
      if (!d) throw new Error(`the pie did not draw: ${JSON.stringify(await chartDom(s, c.id))}`);
      expect(Math.min(d.ring.w, d.ring.h) >= 160, `the pie's ring is ${JSON.stringify(d.ring)} in a ${d.w}×${d.h} box`);
      const l = d.pieList;
      expect(l.n === 6 && l.x >= d.x && l.y >= d.y && l.x + l.w <= d.x + d.w + 1 && l.y + l.h <= d.y + d.h + 1, `the pie's legend ${JSON.stringify(l)} spills out of the box ${JSON.stringify({ x: d.x, y: d.y, w: d.w, h: d.h })}`);
      expect(/^Sales: total 865\. Largest: Jun 172 \(20%\)/.test(d.summary), `the pie's summary reads "${d.summary}"`);
      // Insert chart scrolled the new chart (under the first one) wholly into view.
      const view = await s.exec(`const r=document.querySelector('.emp-sheet-scroll').getBoundingClientRect();return {y:Math.round(r.y),h:Math.round(r.height)}`);
      expect(d.y >= view.y && d.y + d.h <= view.y + view.h + 1, `the new chart ${JSON.stringify({ y: d.y, h: d.h })} is not wholly on screen ${JSON.stringify(view)}`);
      await u.shot('pie-light-1440');
      await setWindowSize(s, port, 900, 768);
      await sleep(900);
      await s.exec(`const a=window.__ctrl.charts.find(x=>x.id===arguments[0]).anchor;window.__ctrl.scrollIntoView(a.r1,a.c1);window.__ctrl.scrollIntoView(a.r0,a.c0)`, [c.id]);
      await sleep(500);
      const n = await chartDom(s, c.id);
      expect(!!n?.pieList && n.pieList.y + n.pieList.h <= n.y + n.h + 1 && n.pieList.x + n.pieList.w <= n.x + n.w + 1, `at 900 px the pie's legend spills out: ${JSON.stringify(n && { box: [n.x, n.y, n.w, n.h], list: n.pieList })}`);
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [c.id]);
      await until(async () => (await chartDom(s, c.id))?.focused);
      await s.chord([KEY.ctrl, KEY.shift], 'd');
      await sleep(1200);
      await u.shot(`pie-${await s.exec('return document.documentElement.dataset.theme')}-900`);
      await s.chord([KEY.ctrl, KEY.shift], 'd');
      await sleep(800);
      await setWindowSize(s, port, 1440, 900);
      await sleep(600);
      await s.exec(`return window.__ctrl.deleteChart(arguments[0])`, [c.id]);
      await until(async () => !(await charts(s)).some((x) => x.id === c.id));
    });

    let bigHash = '';
    await step('a big table from one deep cell', async () => {
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      bigHash = await u.hash();
      const rows = [['Item', 'Amount']];
      for (let i = 1; i <= 10000; i++) rows.push([`Item ${i}`, String(i)]);
      await putTable(s, rows);
      // Insert chart from B5001: the whole table, not the 256-row tiles the grid has loaded around it.
      await sel(s, 'B5001');
      await sleep(600);
      const c = await insertFromToolbar(s, 20000);
      if (!c) throw new Error('Insert chart made no chart');
      expect(c.range === 'A1:B10001' && c.headers === true && c.labels === true, `from B5001 the chart reads ${JSON.stringify(c)}, expected A1:B10001 with its heading and labels`);
      expect(c.anchor.r0 >= 4900 && c.anchor.r0 <= 5100 && c.anchor.c0 >= 3, `the chart went to ${JSON.stringify(c.anchor)}, not beside the rows on screen`);
      const d = await until(async () => {
        const v = await chartDom(s, c.id);
        return v && v.note ? v : null;
      }, 20000);
      expect(d?.note === 'Shows the first 5,000 rows of these cells', `the chart's note reads "${d?.note}"`);
      expect(/Shows the first 5,000 rows of these cells$/.test(d?.label || ''), `the chart's accessible name is "${d?.label}"`);
      expect(!!d && d.y > 0 && d.y < 900, `the new chart is not on screen (${JSON.stringify(d && { x: d.x, y: d.y })})`);
      await u.shot('big-table-light-1440');
      // Its edit popover says the same, with what to do.
      await s.click(await s.find(`.emp-chart-box[data-chart-id="${c.id}"] button[aria-label="Edit chart"]`));
      expect(!!(await until(() => u.has('Shows the first 5,000 rows of these cells. Pick fewer cells to see them all.'))), 'the edit popover does not say the chart shows part of its cells');
      await s.keys(KEY.escape);
      await sleep(300);
      // Ctrl+Shift+F from a deep cell filters every row.
      await s.exec(`window.__ctrl.selectChart(null)`);
      await sel(s, 'A7001');
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      const f = await until(async () => await filterState(s), 10000);
      expect(!!f && sameRect(f.rect, { r0: 0, c0: 0, r1: 10000, c1: 1 }), `Ctrl+Shift+F from A7001 filtered ${JSON.stringify(f?.rect)}, expected A1:B10001`);
      await s.exec('return window.__ctrl.toggleFilter()');
      await until(async () => !(await filterState(s)));
      // Sort Z → A from one deep cell: every row, the heading stays on top.
      await sel(s, 'B9000');
      const g = await toolbarGroups(s);
      if (g?.shown.includes('data')) await s.click(await s.find('.emp-sheet-toolbar button[aria-label="Sort Z → A"]'));
      else await s.exec(`return window.__ctrl.sort('desc')`);
      const sorted = await until(async () => ((await backendCell(s, 1, 1)) === '10000' ? true : null), 15000);
      expect(!!sorted, `after Sort Z → A from B9000, B2 reads "${await backendCell(s, 1, 1)}"`);
      expect((await backendCell(s, 0, 1)) === 'Amount', `the heading moved: B1 reads "${await backendCell(s, 0, 1)}"`);
      expect((await backendCell(s, 10000, 0)) === 'Item 1', `the last row reads "${await backendCell(s, 10000, 0)}", expected "Item 1"`);
      // One Ctrl+Z puts every row back.
      await sel(s, 'B9000');
      await s.chord([KEY.ctrl], 'z');
      expect(!!(await until(async () => ((await backendCell(s, 1, 1)) === '1' ? true : null), 10000)), `Ctrl+Z after the sort left B2 at "${await backendCell(s, 1, 1)}"`);
      await s.exec(`return window.__ctrl.deleteChart(arguments[0])`, [c.id]);
      await until(async () => !(await charts(s)).length);
    });

    await step('charts and frozen rows', async () => {
      if (!bigHash) throw new Error('no big table');
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(400);
      await s.exec('return window.__ctrl.freeze(2,0)');
      await until(() => s.exec('return window.__ctrl.frozen.rows===2'));
      // A new chart goes below the frozen rows, so it scrolls with the sheet.
      await sel(s, 'B4');
      const c = await insertFromToolbar(s, 20000);
      if (!c) throw new Error('Insert chart made no chart');
      expect(c.anchor.r0 >= 2, `with 2 frozen rows the new chart starts on row ${c.anchor.r0 + 1}`);
      // One moved into the frozen rows is drawn whole and stays put while the sheet scrolls.
      await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:{r0:0,c0:4,r1:13,c1:9}})`, [c.id]);
      const d0 = await until(async () => {
        const v = await chartDom(s, c.id);
        return v && v.pane === 'top' ? v : null;
      });
      if (!d0) throw new Error(`the chart did not go to the frozen pane: ${JSON.stringify(await chartDom(s, c.id))}`);
      const whole = (v) => v.paneBox && v.y >= v.paneBox.y - 1 && v.y + v.h <= v.paneBox.y + v.paneBox.h + 1;
      expect(whole(d0) && d0.h >= 250, `a chart in the frozen rows is cut: box ${JSON.stringify({ y: d0.y, h: d0.h })}, pane ${JSON.stringify(d0.paneBox)}`);
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=600`);
      await sleep(700);
      const d1 = await chartDom(s, c.id);
      expect(!!d1 && d1.y === d0.y && whole(d1), `scrolled, the frozen chart moved or was cut: ${JSON.stringify(d1 && { y: d1.y, h: d1.h, pane: d1.paneBox })} (was y ${d0.y})`);
      await u.shot('frozen-chart-light-1440');
      // Dragged out of the frozen rows (sheet scrolled), it lands where the pointer lets go.
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [c.id]);
      await sleep(400);
      const from = { x: d1.x + 60, y: d1.y + 120 };
      await drag(s, port, from, 0, 220);
      const moved = await until(async () => {
        const a = (await charts(s)).find((x) => x.id === c.id)?.anchor;
        return a && a.r0 >= 2 ? a : null;
      });
      const d2 = await chartDom(s, c.id);
      expect(!!moved && d2?.pane === 'main', `dragging the chart out of the frozen rows left it at ${JSON.stringify(moved || (await charts(s)).find((x) => x.id === c.id)?.anchor)} (${d2?.pane})`);
      if (moved && d2) expect(Math.abs(d2.y - (d1.y + 220)) <= 26, `the chart dropped at y ${d2.y}, the pointer let go at y ${d1.y + 220} (± one row)`);
      await s.exec(`return window.__ctrl.deleteChart(arguments[0])`, [c.id]);
      await s.exec('return window.__ctrl.freeze(0,0)');
      await sleep(400);
    });

    await step('a chart beside a filtered table', async () => {
      // Fix round 2B (charts move and size with cells, as in Excel): a chart inserted next to a filtered table goes over
      // rows that show, so it has its normal size; with the filter off it grows over all the rows it covers. One whose
      // rows are all filtered out is not drawn (no outline, nothing to focus, the keyboard back on the cells) until they
      // show again; a chart over rows that show whose numbers are all filtered out says the filter is why. Ctrl+Shift+F
      // works with the chart picked; Ctrl+Shift+D in the grid switches the theme, not a fill.
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      const regions = ['North', 'South', 'East', 'West'];
      const rows = [['Region', 'Amount']];
      for (let i = 1; i <= 600; i++) rows.push([regions[i % 4], String(100 + (i % 50))]);
      await putTable(s, rows);
      await sel(s, 'A2');
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      if (!(await until(async () => (await filterState(s))?.rect?.r1 === 600, 10000))) throw new Error(`Ctrl+Shift+F did not filter the table: ${JSON.stringify(await filterState(s))}`);
      await s.exec('return window.__ctrl.setFilterColumn(0,["North","South"])');
      if (!(await until(() => s.exec('return window.__ctrl.rows.hiddenCount===300'), 10000))) throw new Error(`the filter hides ${await s.exec('return window.__ctrl.rows.hiddenCount')} rows, expected 300`);
      // Insert chart from a deep cell: a full-size chart over 12 rows that show (and the hidden ones between them).
      await sel(s, 'B401');
      await sleep(500);
      const c = await insertFromToolbar(s, 20000);
      if (!c) throw new Error('Insert chart made no chart');
      const d = await until(async () => {
        const v = await chartDom(s, c.id);
        return v && v.ticks.length ? v : null;
      }, 15000);
      expect(!!d && d.h >= 280 && d.h <= 300 && d.w >= 470, `beside the filtered table the new chart is ${JSON.stringify(d && { w: d.w, h: d.h })}, expected about 480 × 288`);
      expect((await shownIn(s, c.anchor)) === 12, `inserted over the filter the chart covers ${await shownIn(s, c.anchor)} rows that show (${JSON.stringify(c.anchor)}), expected 12`);
      // Picked as it appears (a busy machine can take a moment past its first paint): the keyboard is on it.
      expect(!!d && !!(await until(async () => (await chartDom(s, c.id))?.focused, 3000)), 'the new chart does not have the keyboard');
      await u.shot('filtered-insert-light-1440');
      // Ctrl+Shift+F with the chart picked turns the filter off: the chart grows over the rows it covers (its cells stay).
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      expect(!!(await until(async () => !(await filterState(s)) && (await s.exec('return window.__ctrl.rows.hiddenCount')) === 0)), 'Ctrl+Shift+F with a chart picked did not turn the filter off');
      const full = await spanPx(s, c.anchor);
      const off = await until(async () => {
        const v = await chartDom(s, c.id);
        return v && Math.abs(v.h - full) <= 1 ? v : null;
      }, 4000);
      expect(!!off && !!d && off.h > d.h + 100, `with the filter off the chart is ${(await chartDom(s, c.id))?.h} px tall, expected ${full} (its ${c.anchor.r1 - c.anchor.r0 + 1} rows; ${d?.h} px with the filter on)`);
      expect(sameRect(await anchorOf(s, c.id), c.anchor), `turning the filter off moved the chart's cells to ${JSON.stringify(await anchorOf(s, c.id))}`);
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [c.id]);
      await until(async () => (await chartDom(s, c.id))?.focused);
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      expect(!!(await until(async () => (await filterState(s))?.rect?.r1 === 600)), 'Ctrl+Shift+F with a chart picked did not turn the filter on');
      // Every row filtered out, the chart picked: its rows are all hidden, so it is not drawn and lets go of the keyboard.
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [c.id]);
      await until(async () => (await chartDom(s, c.id))?.focused, 3000);
      await s.exec('return window.__ctrl.setFilterColumn(0,arguments[0])', [regions]);
      const gone = await until(async () => {
        const v = await boxState(s, c.id);
        return v && !v.drawn ? v : null;
      }, 10000);
      expect(!!gone && gone.display === 'none' && !gone.selected && !gone.focused, `with every row it covers filtered out the chart is ${JSON.stringify(gone || (await boxState(s, c.id)))}, expected it not drawn, not picked and not focused`);
      expect(!!(await until(() => s.exec(`return !!document.activeElement?.closest?.('.emp-cell-editor')`), 3000)), `the keyboard did not go back to the cells (it is on ${await s.exec('return document.activeElement?.className||document.activeElement?.tagName')})`);
      expect((await s.exec(`const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');b&&b.focus();return document.activeElement===b`, [c.id])) === false, 'a chart that is not drawn still takes the keyboard');
      expect((await strayOutlines(s)) === 0, `a chart that is not drawn leaves ${await strayOutlines(s)} outline(s) on screen`);
      await s.exec(`document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(400);
      await u.shot('filtered-all-hidden-light-1440');
      // The filter shows its rows again: it comes back where it was, at its size.
      await s.exec('return window.__ctrl.setFilterColumn(0,[])');
      const back = await until(async () => {
        const v = await chartDom(s, c.id);
        return v && v.h > 0 && Math.abs(v.h - full) <= 1 ? v : null;
      }, 10000);
      expect(!!back, `with the rows shown again the chart is ${JSON.stringify(await boxState(s, c.id))}, expected drawn ${full} px tall`);
      // Over rows that show (below the table), with every number filtered out: drawn, and it says the filter is why.
      const below = { r0: 603, c0: c.anchor.c0, r1: 614, c1: c.anchor.c1 };
      await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [c.id, below]);
      await until(async () => sameRect(await anchorOf(s, c.id), below), 4000);
      await s.exec('return window.__ctrl.setFilterColumn(0,arguments[0])', [regions]);
      const empty = await until(async () => {
        const t = await s.exec(`const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');const e=b&&b.querySelector('.emp-chart-empty');return e?e.textContent.trim():null`, [c.id]);
        return t || null;
      }, 10000);
      expect(/^The filter hides every row this chart shows/.test(empty || ''), `with every row filtered out the chart says "${empty}"`);
      const hiddenBox = await chartDom(s, c.id);
      // Its summary for a screen reader ends with one full stop (review r4 #3).
      expect(!!hiddenBox && /: The filter hides every row this chart shows\. Show some rows again in the filter to see it\.$/.test(hiddenBox.summary) && !/\.\.$/.test(hiddenBox.summary), `with every row filtered out the chart's summary reads "${hiddenBox?.summary}"`);
      expect(!!hiddenBox && hiddenBox.h >= 280 && hiddenBox.h <= 300, `below the filtered rows the chart is ${hiddenBox?.h} px tall, expected 288 (its 12 rows show)`);
      await s.exec(`document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      const top = await until(async () => {
        const v = await s.exec(`const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');const g=document.querySelector('.emp-sheet-scroll');if(!b||!g)return null;const r=b.getBoundingClientRect(),q=g.getBoundingClientRect();return r.top>=q.top&&r.bottom<=q.bottom?r.top-q.top:null`, [c.id]);
        return v ?? null;
      }, 5000);
      expect(top !== null, 'with every table row filtered out the chart below the table is not on screen at the top of the sheet');
      await sleep(300);
      await u.shot('filtered-numbers-hidden-light-1440');
      await s.exec('return window.__ctrl.setFilterColumn(0,[])');
      await until(async () => (await filterState(s))?.cols?.length === 0);
      // Ctrl+Shift+D in the grid is the app's theme toggle, not a fill down.
      await s.exec(`window.__ctrl.selectChart(null)`);
      const b4 = await backendCell(s, 3, 1);
      await sel(s, 'B4');
      const theme0 = await s.exec('return document.documentElement.dataset.theme');
      await s.chord([KEY.ctrl, KEY.shift], 'd');
      expect(!!(await until(async () => (await s.exec('return document.documentElement.dataset.theme')) !== theme0)), 'Ctrl+Shift+D in the grid did not switch the theme');
      await sleep(600);
      expect((await backendCell(s, 3, 1)) === b4, `Ctrl+Shift+D changed B4 from ${b4} to ${await backendCell(s, 3, 1)}`);
      await sel(s, 'B4');
      await s.chord([KEY.ctrl, KEY.shift], 'd');
      await until(async () => (await s.exec('return document.documentElement.dataset.theme')) === theme0);
      // Ctrl+D still fills down.
      await sel(s, 'B4');
      await s.chord([KEY.ctrl], 'd');
      expect(!!(await until(async () => (await backendCell(s, 3, 1)) === (await backendCell(s, 2, 1)))), `Ctrl+D did not fill B4 from B3 (${await backendCell(s, 2, 1)} → ${await backendCell(s, 3, 1)})`);
      await s.chord([KEY.ctrl], 'z');
      await until(async () => (await backendCell(s, 3, 1)) === b4);
      await s.exec(`return window.__ctrl.deleteChart(arguments[0])`, [c.id]);
      await s.exec('return window.__ctrl.toggleFilter()');
    });

    await step('charts beside a filtered table move and size with cells', async () => {
      // Fix round 2B (sheets-2a2-r3 #1-#3): three charts one under the other beside an 80-row table. The filter shrinks
      // each to the rows of its own that show; nothing is stacked or pushed, so they never cover each other. ↓ moves the
      // picked chart one shown row (24 px) and nothing else moves; a drag moves it by whole shown rows; Shift+↓ / Shift+↑
      // grow and shrink it; its top handle moves only its top. Moves keep the chart's count of cells and ↓ then ↑ gives
      // back the same cells (2B r2). A chart filtered down to one row is not drawn and comes
      // back with its rows. Delete and Ctrl+Z, reopening and the filter off keep the cells. A chart deleted in another
      // window is not brought back by a move, the toast names it, and Delete on it just says it is deleted.
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      const regions = ['North', 'South', 'East', 'West'];
      const rows = [['Region', 'Amount']];
      for (let i = 1; i <= 80; i++) rows.push([regions[i % 4], String(100 + i)]);
      await putTable(s, rows);
      const made = [];
      for (let k = 0; k < 3; k++) {
        await s.exec(`window.__ctrl.selectChart(null)`);
        await sel(s, 'B3');
        const c = await insertFromToolbar(s, 20000);
        if (!c) throw new Error('Insert chart made no chart');
        made.push(c);
        await until(async () => (await chartDom(s, c.id))?.ticks.length, 10000);
      }
      const [A, B, C] = made;
      expect(B.anchor.r0 > A.anchor.r1 && C.anchor.r0 > B.anchor.r1 && B.anchor.c0 === A.anchor.c0 && C.anchor.c0 === A.anchor.c0, `the charts went to ${JSON.stringify(made.map((c) => c.anchor))}, not one under the other`);
      const doms = async () => Promise.all(made.map((c) => chartDom(s, c.id)));
      const anchors = async () => Promise.all(made.map((c) => anchorOf(s, c.id)));
      const apart = (list) => list.every((p, i) => list.every((q, j) => i >= j || (!!p && !!q && overlap(p, q) === 0)));
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(600);
      const plain = await doms();
      expect(apart(plain) && plain.every((v) => v && v.h >= 280 && v.h <= 300), `without a filter the charts are ${JSON.stringify(plain.map((v) => v && [v.y, v.h]))}`);
      // The filter hides North and South (every other row): each chart shrinks to its 6 rows that show; none moves.
      await sel(s, 'A2');
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      if (!(await until(async () => (await filterState(s))?.rect?.r1 === 80, 10000))) throw new Error(`Ctrl+Shift+F did not filter the table: ${JSON.stringify(await filterState(s))}`);
      await s.exec('return window.__ctrl.setFilterColumn(0,["North","South"])');
      if (!(await until(() => s.exec('return window.__ctrl.rows.hiddenCount===40'), 10000))) throw new Error(`the filter hides ${await s.exec('return window.__ctrl.rows.hiddenCount')} rows, expected 40`);
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(800);
      const f0 = await doms();
      const want = await Promise.all(made.map((c) => spanPx(s, c.anchor)));
      expect(f0.every((v, i) => v && Math.abs(v.h - want[i]) <= 1 && want[i] >= 120 && want[i] <= 168), `with the filter on the charts are ${JSON.stringify(f0.map((v) => v?.h))} px tall, expected ${JSON.stringify(want)} (their rows that show)`);
      expect(apart(f0) && f0[0].y < f0[1].y && f0[1].y < f0[2].y, `with the filter on the charts cover each other or changed order: ${JSON.stringify(f0.map((v) => v && [v.y, v.h]))}`);
      expect((await anchors()).every((a, i) => sameRect(a, made[i].anchor)), `the filter moved the charts' cells: ${JSON.stringify(await anchors())}`);
      // 120-168 px tall: under 140 px a chart leaves out its legend, and its value axis where the labels would pile up
      // (under a title and a legend a 144 px chart has no room for them); nothing is drawn past its box.
      const lay0 = await Promise.all(made.map((c) => layoutOf(s, c.id)));
      expect(lay0.every(keepsToFit), `with the filter on the charts draw ${JSON.stringify(lay0)}, expected the layout their height has room for with nothing outside the box`);
      await u.shot('filtered-three-charts-light-1440');
      const pick = async (c) => {
        await s.exec(`window.__ctrl.selectChart(arguments[0])`, [c.id]);
        return until(async () => (await chartDom(s, c.id))?.focused, 4000);
      };
      const putBack = async (c) => {
        await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [c.id, c.anchor]);
        await until(async () => sameRect(await anchorOf(s, c.id), c.anchor), 4000);
        await s.exec(`window.__ctrl.selectChart(null)`);
        await sleep(400);
      };
      /** The other charts kept their cells and their place on screen. */
      const othersStill = async (moved, what) => {
        const now = await doms();
        const cells = await anchors();
        made.forEach((c, i) => {
          if (c.id === moved.id) return;
          expect(sameRect(cells[i], c.anchor) && !!now[i] && Math.abs(now[i].y - f0[i].y) <= 1 && Math.abs(now[i].h - f0[i].h) <= 1, `${what} on chart ${'ABC'[made.indexOf(moved)]} moved chart ${'ABC'[i]}: ${JSON.stringify(cells[i])} at y ${now[i]?.y} (was ${JSON.stringify(c.anchor)} at y ${f0[i].y})`);
        });
      };
      // ↓ three times on the middle chart: one shown row (24 px) each, same height, nothing else moves.
      await pick(B);
      const ys = [f0[1].y];
      for (let i = 0; i < 3; i++) {
        const was = await anchorOf(s, B.id);
        await s.keys(KEY.down);
        await until(async () => !sameRect(await anchorOf(s, B.id), was), 4000);
        await sleep(250);
        const v = await chartDom(s, B.id);
        ys.push(v?.y ?? ys[ys.length - 1]);
        expect(!!v && Math.abs(v.h - f0[1].h) <= 1, `↓ ×${i + 1} changed the chart's height to ${v?.h} (was ${f0[1].h})`);
      }
      const steps = ys.slice(1).map((y, i) => y - ys[i]);
      expect(steps.every((dy) => Math.abs(dy - 24) <= 1), `↓ three times over filtered rows moved the chart ${JSON.stringify(steps)} px, expected 24 each`);
      expect(!!(await chartDom(s, B.id))?.focused, 'after ↓ the chart no longer has the keyboard');
      await othersStill(B, '↓ ×3');
      // Ctrl+Z puts it back a press at a time.
      for (let i = 3; i > 0; i--) {
        await s.chord([KEY.ctrl], 'z');
        const y = await until(async () => {
          const v = await chartDom(s, B.id);
          return v && Math.abs(v.y - ys[i - 1]) <= 1 ? v.y : null;
        }, 4000);
        expect(y !== null && y !== undefined, `Ctrl+Z after ↓ ×${i} left the chart at y ${(await chartDom(s, B.id))?.y}, expected ${ys[i - 1]}`);
      }
      expect(sameRect(await anchorOf(s, B.id), B.anchor), `three undos left the chart at ${JSON.stringify(await anchorOf(s, B.id))}, expected ${JSON.stringify(B.anchor)}`);
      await putBack(B);
      // ↓ then ↑ gives back exactly the cells it was on, hidden rows at its edges included (fix round 2B r2: with North
      // and South hidden, A and C start on hidden rows and B ends on them), and a move keeps the count of its cells.
      const nameOf = (c) => 'ABC'[made.indexOf(c)];
      for (const c of made) {
        await pick(c);
        const was = await anchorOf(s, c.id);
        const wasY = (await chartDom(s, c.id))?.y ?? 0;
        await s.keys(KEY.down);
        const down = await until(async () => {
          const a = await anchorOf(s, c.id);
          return a && !sameRect(a, was) ? a : null;
        }, 4000);
        await sleep(250);
        const downY = (await chartDom(s, c.id))?.y ?? 0;
        await s.keys(KEY.up);
        const backTo = await until(async () => {
          const a = await anchorOf(s, c.id);
          return a && down && !sameRect(a, down) ? a : null;
        }, 4000);
        await sleep(250);
        expect(!!down && down.r1 - down.r0 === was.r1 - was.r0 && down.c0 === was.c0 && down.c1 === was.c1, `↓ on chart ${nameOf(c)} changed its cells ${JSON.stringify(was)} → ${JSON.stringify(down)}, expected the same count of rows`);
        expect(Math.abs(downY - wasY - 24) <= 1, `↓ on chart ${nameOf(c)} moved it ${downY - wasY} px, expected 24`);
        expect(!!backTo && sameRect(backTo, was), `↓ then ↑ on chart ${nameOf(c)} gave ${JSON.stringify(was)} → ${JSON.stringify(down)} → ${JSON.stringify(backTo)}, expected the same cells back`);
        await othersStill(c, '↓ then ↑');
      }
      // Quick presses (fix round 2B r3): ↓ four times then ↑ four times in one burst, like a held key, several times
      // over. The moves are stored one at a time, so the chart ends on the cells it started on, on screen and stored,
      // and it does not jump back to an earlier step once the presses stop.
      const storedAnchor = async (c) => {
        const w = await invoke(s, 'sheet_workbook_get', { id: await s.exec('return window.__ctrl.workbookId') });
        const sid = await s.exec('return window.__ctrl.sheetId');
        return w.r?.sheets?.find((x) => x.id === sid)?.charts?.find((x) => x.id === c.id)?.anchor;
      };
      for (const c of [B, A]) {
        await pick(c);
        const was = await anchorOf(s, c.id);
        const wasY = (await chartDom(s, c.id))?.y;
        for (let run = 0; run < 4; run++) {
          await s.keys(KEY.down.repeat(4));
          await sleep(900);
          const down = await anchorOf(s, c.id);
          const downStored = await storedAnchor(c);
          const downY = (await chartDom(s, c.id))?.y;
          expect(sameRect(down, downStored) && Math.abs(downY - (wasY + 4 * 24)) <= 1, `${nameOf(c)} run ${run}: four quick ↓ left the chart on ${JSON.stringify(down)} at y ${downY} (stored ${JSON.stringify(downStored)}), expected four shown rows (96 px) below y ${wasY}`);
          await s.keys(KEY.up.repeat(4));
          await sleep(900);
          const back = await anchorOf(s, c.id);
          const backStored = await storedAnchor(c);
          expect(sameRect(back, was) && sameRect(backStored, was), `${nameOf(c)} run ${run}: four quick ↓ then four quick ↑ gave ${JSON.stringify(back)} (stored ${JSON.stringify(backStored)}), expected ${JSON.stringify(was)}`);
          if (!sameRect(back, was) || !sameRect(backStored, was)) break;
        }
        expect(Math.abs(((await chartDom(s, c.id))?.y ?? -99) - wasY) <= 1, `after the quick presses chart ${nameOf(c)} is at y ${(await chartDom(s, c.id))?.y}, expected ${wasY}`);
        await othersStill(c, 'quick ↓ and ↑');
      }
      // Three quick ↓ then Ctrl+Z at once: one press back from the last, not from an earlier one.
      await pick(B);
      await s.keys(KEY.down.repeat(3));
      await s.chord([KEY.ctrl], 'z');
      await sleep(1200);
      const undone = await anchorOf(s, B.id);
      const undoneStored = await storedAnchor(B);
      expect(!!undone && undone.r0 > B.anchor.r0 && sameRect(undone, undoneStored) && Math.abs(((await chartDom(s, B.id))?.y ?? -99) - (f0[1].y + 2 * 24)) <= 1, `three quick ↓ then Ctrl+Z left the chart on ${JSON.stringify(undone)} (stored ${JSON.stringify(undoneStored)}) at y ${(await chartDom(s, B.id))?.y}, expected two shown rows below y ${f0[1].y}`);
      await putBack(B);
      // Moved by ↓ under the filter, then the filter off: the chart is as tall as it was before the filter.
      await pick(B);
      await s.keys(KEY.down);
      await until(async () => !sameRect(await anchorOf(s, B.id), B.anchor), 4000);
      await s.exec('return window.__ctrl.setFilterColumn(0,[])');
      await until(() => s.exec('return window.__ctrl.rows.hiddenCount===0'), 6000);
      const unfiltered = await until(async () => {
        const v = await chartDom(s, B.id);
        return v && Math.abs(v.h - plain[1].h) <= 1 && v.y > plain[1].y ? v : null;
      }, 4000);
      expect(!!unfiltered, `moved by ↓ under the filter, then with the filter off, the chart is ${JSON.stringify((await chartDom(s, B.id)) && { y: (await chartDom(s, B.id)).y, h: (await chartDom(s, B.id)).h })}, expected ${plain[1].h} px tall (as before) and lower than y ${plain[1].y}`);
      await s.exec('return window.__ctrl.setFilterColumn(0,["North","South"])');
      if (!(await until(() => s.exec('return window.__ctrl.rows.hiddenCount===40'), 6000))) throw new Error('the filter did not hide North and South again');
      await putBack(B);
      // Dragged down 30 px it moves one shown row, 100 px four; the outline shows where it lands; nothing else moves.
      const ghostY = () => s.exec(`const g=[...document.querySelectorAll('.emp-chart-ghost')].find(e=>e.style.display==='block');return g?Math.round(g.getBoundingClientRect().y):null`);
      const dragHold = async (from, dx, dy) => {
        const acts = [{ type: 'pointerMove', x: from.x, y: from.y, duration: 0 }, { type: 'pointerDown', button: 0 }];
        for (let i = 1; i <= 6; i++) acts.push({ type: 'pointerMove', x: Math.round(from.x + (dx * i) / 6), y: Math.round(from.y + (dy * i) / 6), duration: 40 });
        await mouse(s, port, acts);
        await sleep(250);
        const g = await ghostY();
        await mouse(s, port, [{ type: 'pointerUp', button: 0 }]);
        await sleep(700);
        return g;
      };
      for (const [dy, rowsDown] of [[30, 1], [100, 4]]) {
        await pick(B);
        const bb = await chartDom(s, B.id);
        const g = await dragHold({ x: bb.x + 200, y: bb.y + Math.round(bb.h / 2) }, 0, dy);
        const nb = await until(async () => {
          const v = await chartDom(s, B.id);
          return v && Math.abs(v.y - (bb.y + 24 * rowsDown)) <= 1 ? v : null;
        }, 4000);
        expect(!!nb, `dragged down ${dy} px the chart went from y ${bb.y} to ${(await chartDom(s, B.id))?.y}, expected ${bb.y + 24 * rowsDown} (${rowsDown} shown row${rowsDown > 1 ? 's' : ''})`);
        expect(g !== null && Math.abs(g - (bb.y + 24 * rowsDown)) <= 1, `dragged down ${dy} px the outline was at y ${g}, expected ${bb.y + 24 * rowsDown}`);
        expect(!!nb && Math.abs(nb.h - bb.h) <= 1, `dragged down ${dy} px the chart's height went ${bb.h} → ${nb?.h}`);
        const dropped = await anchorOf(s, B.id);
        expect(!!dropped && dropped.r1 - dropped.r0 === B.anchor.r1 - B.anchor.r0, `dragged down ${dy} px the chart's cells went ${JSON.stringify(B.anchor)} → ${JSON.stringify(dropped)}, expected the same count of rows`);
        await othersStill(B, `a ${dy} px drag down`);
        await putBack(B);
      }
      // Shift+↓ grows it by one shown row, Shift+↑ shrinks it back; its top stays.
      await pick(B);
      await s.chord([KEY.shift], KEY.down);
      const grown = await until(async () => {
        const v = await chartDom(s, B.id);
        return v && Math.abs(v.h - (f0[1].h + 24)) <= 1 ? v : null;
      }, 4000);
      expect(!!grown && Math.abs(grown.y - f0[1].y) <= 1, `Shift+↓ made the chart ${JSON.stringify((await chartDom(s, B.id)) && { y: (await chartDom(s, B.id)).y, h: (await chartDom(s, B.id)).h })}, expected y ${f0[1].y}, ${f0[1].h + 24} px tall`);
      await s.chord([KEY.shift], KEY.up);
      const shrunk = await until(async () => {
        const v = await chartDom(s, B.id);
        return v && Math.abs(v.h - f0[1].h) <= 1 ? v : null;
      }, 4000);
      expect(!!shrunk && sameRect(await anchorOf(s, B.id), B.anchor), `Shift+↑ after Shift+↓ left the chart at ${JSON.stringify(await anchorOf(s, B.id))}, expected ${JSON.stringify(B.anchor)}`);
      await othersStill(B, 'Shift+↓ then Shift+↑');
      // The top handle pulled up 60 px moves only its top, by whole shown rows.
      await pick(B);
      const hn = await s.exec(`const e=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"] .emp-chart-handle[data-h="n"]');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`, [B.id]);
      if (!hn) throw new Error('the picked chart shows no top handle');
      await dragHold(hn, 0, -60);
      const pulled = await until(async () => {
        const v = await chartDom(s, B.id);
        return v && v.y < f0[1].y - 12 ? v : null;
      }, 4000);
      const up = pulled ? f0[1].y - pulled.y : 0;
      expect(!!pulled && up % 24 === 0 && up >= 48 && up <= 72 && Math.abs(pulled.y + pulled.h - (f0[1].y + f0[1].h)) <= 1, `the top handle pulled up 60 px made the chart ${JSON.stringify(pulled && { y: pulled.y, h: pulled.h })} (was y ${f0[1].y}, ${f0[1].h} px): expected its top up 2 or 3 shown rows and its bottom where it was`);
      await othersStill(B, 'the top handle');
      await putBack(B);
      // Filtered down to one row that shows (24 px), a chart is not drawn; the others shrink and stay; it comes back.
      const small = { r0: B.anchor.r0, c0: B.anchor.c0, r1: B.anchor.r0 + 3, c1: B.anchor.c1 };
      await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [B.id, small]);
      await until(async () => sameRect(await anchorOf(s, B.id), small), 4000);
      await pick(B);
      await s.exec('return window.__ctrl.setFilterColumn(0,["North","South","East"])');
      const thin = await until(async () => {
        const v = await boxState(s, B.id);
        return v && !v.drawn ? v : null;
      }, 6000);
      expect(!!thin && !thin.selected && !thin.focused, `filtered down to one row the chart is ${JSON.stringify(thin || (await boxState(s, B.id)))}, expected it not drawn, not picked and not focused`);
      const rest = [await chartDom(s, A.id), await chartDom(s, C.id)];
      expect(rest.every((v) => v && v.h >= 48 && v.h <= 96), `with three regions hidden the other charts are ${JSON.stringify(rest.map((v) => v?.h))} px tall, expected their rows that show`);
      // Shrunk that far they draw the shape of their numbers alone: no axis labels piling up, nothing past the box.
      const restLay = [await layoutOf(s, A.id), await layoutOf(s, C.id)];
      expect(restLay.every(keepsToFit), `shrunk by the filter the other charts draw ${JSON.stringify(restLay)}, expected the shape alone (tiny under 100 px) with nothing outside the box`);
      expect((await strayOutlines(s)) === 0, `the chart that is not drawn leaves ${await strayOutlines(s)} outline(s)`);
      await u.shot('filtered-thin-chart-light-1440');
      await s.exec('return window.__ctrl.setFilterColumn(0,["North","South"])');
      const thinBack = await until(async () => {
        const v = await chartDom(s, B.id);
        return v && Math.abs(v.h - 48) <= 1 ? v : null;
      }, 6000);
      expect(!!thinBack, `with two rows of it shown again the chart is ${JSON.stringify(await boxState(s, B.id))}, expected drawn 48 px tall`);
      const thinLay = await layoutOf(s, B.id);
      expect(keepsToFit(thinLay) && thinLay.fit === 'tiny', `drawn 48 px tall the chart draws ${JSON.stringify(thinLay)}, expected the shape alone with nothing outside the box`);
      await putBack(B);
      // Delete on the picked chart, then Ctrl+Z: it comes back on its cells.
      await pick(C);
      await s.keys(DELETE);
      await until(async () => !(await anchorOf(s, C.id)), 4000);
      expect(!(await anchorOf(s, C.id)), 'Delete did not remove the picked chart');
      await s.chord([KEY.ctrl], 'z');
      expect(!!(await until(async () => sameRect(await anchorOf(s, C.id), C.anchor), 4000)), `Ctrl+Z after Delete gave ${JSON.stringify(await anchorOf(s, C.id))}, expected ${JSON.stringify(C.anchor)}`);
      // Reopened: the same cells, drawn the same.
      const back = await u.hash();
      await u.route('#/');
      await sleep(1500);
      await u.route(back);
      await sleep(1500);
      if (!(await grab(s))) throw new Error('the spreadsheet did not open again');
      await until(async () => (await charts(s)).length === 3, 8000);
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(800);
      const re = await doms();
      expect((await anchors()).every((a, i) => sameRect(a, made[i].anchor)), `reopened, the charts are on ${JSON.stringify(await anchors())}`);
      expect(re.every((v, i) => v && Math.abs(v.y - f0[i].y) <= 1 && Math.abs(v.h - f0[i].h) <= 1), `reopened, the charts are drawn at ${JSON.stringify(re.map((v) => v && [v.y, v.h]))}, were ${JSON.stringify(f0.map((v) => [v.y, v.h]))}`);
      // Deleted in another window (this window's refresh held back): ↓ is refused and names that chart, which stays
      // deleted; Delete on a chart that is already gone just says it is deleted.
      const hold = () => s.exec('window.__ctrl.lastMutation = performance.now() + 1e9');
      const release = () => s.exec('window.__ctrl.lastMutation = 0; return window.__ctrl.refreshMetaQuiet()');
      const sheetId = await s.exec('return window.__ctrl.sheetId');
      const stored = async () => {
        const w = await invoke(s, 'sheet_workbook_get', { id: await s.exec('return window.__ctrl.workbookId') });
        return (w.r?.sheets?.find((x) => x.id === sheetId)?.charts || []).map((c) => c.id);
      };
      await markToasts(s);
      await hold();
      const del = await invoke(s, 'sheet_chart_set', { sheetId, chart: { id: B.id, delete: true } });
      expect(!del.e, `deleting a chart through IPC failed: ${del.e}`);
      await sleep(400);
      await pick(B);
      await s.keys(KEY.down);
      const t1 = await until(async () => {
        const t = await newToasts(s);
        return t.find((m) => /Couldn’t move the chart/.test(m)) ?? null;
      }, 5000);
      expect(/This chart was deleted, maybe in another window\./.test(t1 || ''), `↓ on a chart deleted elsewhere: toast ${JSON.stringify(t1 || (await newToasts(s)))}`);
      await sleep(600);
      expect(!(await stored()).includes(B.id), `↓ on a chart deleted elsewhere brought it back: ${JSON.stringify(await stored())}`);
      await hold();
      await invoke(s, 'sheet_chart_set', { sheetId, chart: { id: C.id, delete: true } });
      await sleep(400);
      await markToasts(s);
      await pick(C);
      await s.keys(DELETE);
      const t2 = await until(async () => {
        const t = await newToasts(s);
        return t.find((m) => /Chart deleted|Couldn’t delete/.test(m)) ?? null;
      }, 5000);
      expect(/Chart deleted/.test(t2 || '') && !/Couldn’t/.test(t2 || ''), `Delete on a chart deleted elsewhere: toast ${JSON.stringify(t2 || (await toasts(s)))}`);
      await release();
      expect(!!(await until(async () => (await charts(s)).length === 1, 4000)), `after the other window's deletes this window shows ${JSON.stringify((await charts(s)).map((c) => c.id))}, expected only the first chart`);
      expect(JSON.stringify(await stored()) === JSON.stringify([A.id]), `stored charts after the other window's deletes: ${JSON.stringify(await stored())}`);
      await u.shot('deleted-elsewhere-light-1440');
      // Filter off: the chart grows back to its rows.
      await s.exec('return window.__ctrl.toggleFilter()');
      await until(async () => !(await filterState(s)));
      const a2 = await until(async () => {
        const v = await chartDom(s, A.id);
        return v && v.h >= 280 && v.h <= 300 ? v : null;
      }, 4000);
      expect(!!a2 && sameRect(await anchorOf(s, A.id), A.anchor), `with the filter off the first chart is ${JSON.stringify(await boxState(s, A.id))} on ${JSON.stringify(await anchorOf(s, A.id))}`);
      for (const c of made) await s.exec(`return window.__ctrl.deleteChart(arguments[0])`, [c.id]);
      await until(async () => !(await charts(s)).length);
    });

    await step('a compact chart keeps its whole tooltip', async () => {
      // Fix round 3 (r3-ds#1): a chart 100-139 px tall (compact) clips what it draws to its box, but not its hover
      // tooltip, which may float past the box as on any chart: every row of it shows (the third series too), and no
      // axis text shows outside the box. Line, bar and pie (a slice says what it is), with a long title.
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      await putTable(s, [['Region', 'Revenue', 'Costs', 'Band'], ['North', '1200', '800', '300'], ['South', '1500', '900', '350'], ['East', '900', '700', '200'], ['West', '1700', '1100', '400'], ['Central', '1300', '850', '320']]);
      await sel(s, 'B3');
      const T = await insertFromToolbar(s, 20000);
      if (!T) throw new Error('Insert chart made no chart');
      // Five rows of 24 px: a 120 px box.
      const at = { r0: 12, c0: 5, r1: 16, c1: 10 };
      await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [T.id, at]);
      await until(async () => sameRect(await anchorOf(s, T.id), at), 4000);
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      // What a hover shows: each tooltip row with whether its clipping ancestors let all of it show; axis text that
      // shows outside the box.
      const tipState = () =>
        s.exec(
          `const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');if(!b)return null;const r=b.getBoundingClientRect();` +
            `const clip=(el)=>{const q=el.getBoundingClientRect();let L=q.left,T=q.top,R=q.right,B=q.bottom;for(let a=el.parentElement;a;a=a.parentElement){const cs=getComputedStyle(a);if(cs.overflowX!=='visible'||cs.overflowY!=='visible'){const z=a.getBoundingClientRect();L=Math.max(L,z.left);T=Math.max(T,z.top);R=Math.min(R,z.right);B=Math.min(B,z.bottom);}}return {q,L,T,R,B}};` +
            `const w=b.querySelector('.recharts-tooltip-wrapper');const tip=w&&getComputedStyle(w).visibility!=='hidden'?w.querySelector('.emp-chart-tooltip'):null;` +
            `const rows=tip?[...tip.querySelectorAll('.emp-chart-tooltip-row')].map(e=>{const c=clip(e);return {t:e.textContent.trim(),whole:c.R-c.L>=c.q.width-1&&c.B-c.T>=c.q.height-1}}):null;` +
            `const out=[...b.querySelectorAll('svg text')].filter(t=>{const c=clip(t);return c.R>c.L&&c.B>c.T&&(c.L<r.left-1||c.R>r.right+1||c.T<r.top-1||c.B>r.bottom+1)}).map(t=>t.textContent);` +
            `return {fit:b.dataset.fit||'full',h:Math.round(r.height),rows,out}`,
          [T.id],
        );
      const hover = async (fx, fy) => {
        const q = await s.exec(`const p=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"] .emp-chart-plot');if(!p)return null;const z=p.getBoundingClientRect();return {x:z.x,y:z.y,w:z.width,h:z.height}`, [T.id]);
        if (!q) return null;
        const x = Math.round(q.x + q.w * fx);
        const y = Math.round(q.y + q.h * fy);
        await mouse(s, port, [{ type: 'pointerMove', x: x - 3, y, duration: 0 }, { type: 'pointerMove', x, y, duration: 50 }]);
        await sleep(450);
        return tipState();
      };
      for (const type of ['line', 'bar', 'pie']) {
        const base = (await s.exec(`return window.__ctrl.charts.find(c=>c.id===arguments[0]).spec`, [T.id])) || {};
        await s.exec(`return window.__ctrl.updateChart(arguments[0],{spec:arguments[1]})`, [T.id, { ...base, type, stacked: false, title: 'Quarterly revenue and costs by region', legend: 'bottom' }]);
        await until(async () => (await charts(s)).find((c) => c.id === T.id)?.type === type, 4000);
        await sleep(600);
        const pts = type === 'pie' ? [[0.5, 0.12], [0.5, 0.88], [0.3, 0.5], [0.7, 0.5], [0.42, 0.2]] : [[0.5, 0.5], [0.3, 0.5], [0.7, 0.85]];
        const seen = [];
        for (const [fx, fy] of pts) {
          const v = await hover(fx, fy);
          expect(!!v && v.fit === 'compact', `the ${type} chart on five rows is ${JSON.stringify(v && { fit: v.fit, h: v.h })}, expected compact (120 px)`);
          if (v?.rows) seen.push(v);
          expect(!v || !v.out.length, `the compact ${type} chart shows axis text outside its box: ${JSON.stringify(v?.out)}`);
        }
        const want = type === 'pie' ? 1 : 3;
        expect(seen.length > 0, `hovering the compact ${type} chart shows no tooltip`);
        expect(seen.every((v) => v.rows.length === want && v.rows.every((r) => r.whole)), `the compact ${type} chart's tooltip is cut: ${JSON.stringify(seen.map((v) => v.rows))}`);
        if (type === 'bar' && seen.length) {
          await hover(0.5, 0.5);
          await u.shot('compact-tooltip-light-1440');
        }
        await mouse(s, port, [{ type: 'pointerMove', x: 5, y: 5, duration: 0 }]);
        await sleep(200);
      }
      await s.exec(`return window.__ctrl.deleteChart(arguments[0])`, [T.id]);
      await until(async () => !(await anchorOf(s, T.id)), 4000);
    });

    await step('settings of a chart deleted in another window', async () => {
      // Fix round 3 (r3-chart-set): changing a chart's settings in its popover after another window deleted it does not
      // bring it back (the popover's writes are update-only): the toast names it, the popover closes, the chart stays
      // deleted. The other window is played by a backend call while this window's refresh is held back.
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      await putTable(s, TABLE);
      await sel(s, 'B3');
      const G = await insertFromToolbar(s, 20000);
      if (!G) throw new Error('Insert chart made no chart');
      const sheetId = await s.exec('return window.__ctrl.sheetId');
      const stored = async () => {
        const w = await invoke(s, 'sheet_workbook_get', { id: await s.exec('return window.__ctrl.workbookId') });
        return (w.r?.sheets?.find((x) => x.id === sheetId)?.charts || []).map((c) => c.id);
      };
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [G.id]);
      await sleep(400);
      await s.click(await s.find(`.emp-chart-box[data-chart-id="${G.id}"] button[aria-label="Edit chart"]`));
      if (!(await until(() => s.exec(`return !!document.querySelector('.emp-chart-editor')`)))) throw new Error('the edit popover did not open');
      // A change that is there: it takes, and it is still one chart.
      await clickText(s, '.emp-chart-editor', 'Line', '[role=radio]');
      expect(!!(await until(async () => (await charts(s)).find((c) => c.id === G.id)?.type === 'line')), 'Line did not take in the popover');
      // Stored, and this window's own refresh after that write is done (it would show the other window's delete).
      const storedType = async () => {
        const w = await invoke(s, 'sheet_workbook_get', { id: await s.exec('return window.__ctrl.workbookId') });
        return w.r?.sheets?.find((x) => x.id === sheetId)?.charts?.find((c) => c.id === G.id)?.spec?.type ?? null;
      };
      expect(!!(await until(async () => (await storedType()) === 'line', 6000)), `Line was not stored: ${await storedType()}`);
      await sleep(900);
      await markToasts(s);
      await s.exec('window.__ctrl.lastMutation = performance.now() + 1e9');
      const del = await invoke(s, 'sheet_chart_set', { sheetId, chart: { id: G.id, delete: true } });
      expect(!del.e, `deleting the chart through IPC failed: ${del.e}`);
      await sleep(400);
      await clickText(s, '.emp-chart-editor', 'Column', '[role=radio]');
      const t = await until(async () => (await newToasts(s)).find((m) => /Couldn’t change the chart/.test(m)) ?? null, 6000);
      expect(/This chart was deleted, maybe in another window\./.test(t || ''), `changing a chart deleted elsewhere: toast ${JSON.stringify(t || (await newToasts(s)))}`);
      await s.exec('window.__ctrl.lastMutation = 0; return window.__ctrl.refreshMetaQuiet()');
      expect(!!(await until(() => s.exec(`return !document.querySelector('.emp-chart-editor')`), 4000)), 'the popover of a chart deleted elsewhere stayed open');
      await sleep(600);
      expect(!(await stored()).includes(G.id), `changing a chart deleted elsewhere brought it back: ${JSON.stringify(await stored())}`);
      expect(!(await charts(s)).some((c) => c.id === G.id), 'the chart deleted elsewhere is still shown');
      expect(!(await s.exec(`return !!document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]')`, [G.id])), 'the box of the chart deleted elsewhere is still on the sheet');
      await u.shot('settings-deleted-elsewhere-light-1440');
    });

    await step('Spreadsheet Studio loan charts', async () => {
      // The Loan template's Calculations sheet freezes its 6 summary rows and has two charts (Rust `set_charts`).
      await u.click('Spreadsheet Studio', { within: 'aside' });
      await u.waitText('Start from a template', 15000);
      await sleep(800);
      const before = await u.hash();
      await s.exec(`const b=[...document.querySelectorAll('.st-tpl')].find(e=>e.textContent.includes('Loan'));b&&b.click()`);
      if (!(await until(async () => (await u.hash()) !== before, 15000))) throw new Error('the Loan template did not open');
      if (!(await grab(s))) throw new Error('the Loan workbook did not load');
      await s.exec(`const c=window.__ctrl;const sh=c.sheets.find(x=>x.name==='Calculations');sh&&c.setSheet(sh.id)`);
      const list = await until(async () => ((await charts(s)).length === 2 ? charts(s) : null), 10000);
      if (!list) throw new Error(`the Calculations sheet has charts ${JSON.stringify(await charts(s))}`);
      const [bal, split] = list;
      const want = [
        { r0: 7, c0: 0, r1: 20, c1: 2 },
        { r0: 7, c0: 3, r1: 20, c1: 6 },
      ];
      const rect = (a) => [a.r0, a.c0, a.r1, a.c1].join(',');
      expect([bal.anchor, split.anchor].map(rect).join(' ') === want.map(rect).join(' '), `the template charts are anchored at ${JSON.stringify([bal.anchor, split.anchor])}, expected rows 8-21 in A-C and D-G (review r4 #2)`);
      const frozen = await s.exec('return window.__ctrl.frozen.rows');
      expect(frozen === 6, `Calculations freezes ${frozen} rows, expected the 6 summary rows`);
      // The schedule moved down to make room: header on row 23, first payment on row 24.
      const sched = await until(() => s.exec(`const c=window.__ctrl;return c.isLoaded(23,0)&&c.cell(22,0)?.d==='Period'&&c.cell(23,0)?.d==='1'&&c.cell(3,1)?.d==='360'`), 15000);
      expect(!!sched, `the schedule is not on rows 23-24: A23 ${JSON.stringify(await s.exec('return window.__ctrl.cell(22,0)?.d ?? null'))}, A24 ${JSON.stringify(await s.exec('return window.__ctrl.cell(23,0)?.d ?? null'))}, B4 ${JSON.stringify(await s.exec('return window.__ctrl.cell(3,1)?.d ?? null'))}`);
      const b = await until(async () => {
        const d = await chartDom(s, bal.id);
        return d && d.ticks.length ? d : null;
      });
      expect(!!b && b.pane === 'main', `the Balance chart sits in the ${b?.pane} pane`);
      expect(!!b && !b.ticks.some((t) => /^[-−]/.test(t.trim())), `the Balance axis has a negative step: ${JSON.stringify(b?.ticks)}`);
      const p2 = await until(async () => {
        const d = await chartDom(s, split.id);
        return d && d.summary ? d : null;
      });
      expect(!!p2 && /^Interest vs principal: Interest from /.test(p2.summary) && !/%|Largest/.test(p2.summary), `the stacked chart's summary reads "${p2?.summary}"`);
      // Both charts are wholly inside the grid at 1440 px, side by side, not past its right edge.
      const grid = await s.exec(`const r=document.querySelector('.emp-sheet-scroll').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),right:Math.round(r.right),bottom:Math.round(r.bottom)}`);
      const p1 = await chartDom(s, split.id);
      expect(!!b && !!p1 && b.x >= grid.x && p1.x + p1.w <= grid.right && b.y + b.h <= grid.bottom && p1.y === b.y && p1.x >= b.x + b.w - 1, `the Loan charts are not both in view: Balance ${JSON.stringify(b && { x: b.x, y: b.y, w: b.w, h: b.h })}, split ${JSON.stringify(p1 && { x: p1.x, y: p1.y, w: p1.w, h: p1.h })}, grid ${JSON.stringify(grid)}`);
      // The cells around the charts are painted too (the shot is of the sheet, not of a grid still loading).
      const painted = await until(() => s.exec(`const c=window.__ctrl;return c.isLoaded(23,1)&&!!c.cell(23,1)?.d&&!!c.cell(0,0)?.d`), 15000);
      expect(!!painted, `the Calculations cells did not load: B24 ${JSON.stringify(await s.exec('return window.__ctrl.cell(23,1)?.d ?? null'))}`);
      await sleep(300);
      await u.shot('loan-light-1440');
      // They scroll with the sheet.
      await s.exec(`document.querySelector('.emp-sheet-scroll').scrollTop=200`);
      await sleep(700);
      const b2 = await chartDom(s, bal.id);
      expect(!!b && !!b2 && Math.abs(b.y - b2.y - 200) <= 2, `the Balance chart moved ${b && b2 ? b.y - b2.y : '?'} px for a 200 px scroll`);
      await s.exec(`document.querySelector('.emp-sheet-scroll').scrollTop=0`);
    });

    if (await u.crashed()) problems.push('a view crashed');
    const errs = await u.errors();
    problems.push(...errs.map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
    rmSync(files, { recursive: true, force: true });
  }
  return problems;
}
