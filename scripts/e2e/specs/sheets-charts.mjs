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
//   beside a filter  a chart inserted next to a filtered table is full size (hidden rows don't squash it, and it
//                keeps its size when the filter changes); Ctrl+Shift+F works with the chart picked; a chart whose rows
//                are all filtered out says the filter is why; Ctrl+Shift+D in the grid switches the theme, not a fill
//   stacked      two charts inserted one under the other never cover each other when the filter hides rows beside
//                them; arrows move a chart by rows that show (every press moves it on screen); ↓, Shift+↓ and a drag on
//                the top chart push the one under it along (it never jumps up over the top chart); the chart held
//                under it keeps its rows when dragged up or sideways or its top handle is pulled up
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
      // Importing the file keeps both.
      const back = await u.hash();
      await headerMenu(s, port, 'Import', 'as a new spreadsheet');
      await gtkFile(s, xl);
      await u.waitText('Created “sales”', 20000);
      await sleep(1500);
      await grab(s);
      const imported = await until(async () => ((await charts(s)).length ? charts(s) : null));
      expect(imported?.length === 1 && imported[0].type === 'line' && imported[0].range === 'A1:C7', `the imported chart: ${JSON.stringify(imported)}`);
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
      // Review r2: a chart inserted next to a filtered table came out squashed (144 px for a 288 px slot); a chart whose
      // rows are all filtered out said "Add numbers"; Ctrl+Shift+F did nothing with a chart picked; Ctrl+Shift+D (the
      // theme) filled down instead.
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
      // Insert chart from a deep cell: a full-size chart (not squashed by the hidden rows beside it).
      await sel(s, 'B401');
      await sleep(500);
      const c = await insertFromToolbar(s, 20000);
      if (!c) throw new Error('Insert chart made no chart');
      const d = await until(async () => {
        const v = await chartDom(s, c.id);
        return v && v.ticks.length ? v : null;
      }, 15000);
      expect(!!d && d.h >= 280 && d.h <= 300 && d.w >= 470, `beside the filtered table the new chart is ${JSON.stringify(d && { w: d.w, h: d.h })}, expected about 480 × 288`);
      // Picked as it appears (a busy machine can take a moment past its first paint): the keyboard is on it.
      expect(!!d && !!(await until(async () => (await chartDom(s, c.id))?.focused, 3000)), 'the new chart does not have the keyboard');
      await u.shot('filtered-insert-light-1440');
      // Ctrl+Shift+F with the chart picked turns the filter off, and on again; the chart keeps its size either way.
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      expect(!!(await until(async () => !(await filterState(s)) && (await s.exec('return window.__ctrl.rows.hiddenCount')) === 0)), 'Ctrl+Shift+F with a chart picked did not turn the filter off');
      const off = await chartDom(s, c.id);
      expect(!!off && Math.abs(off.h - d.h) <= 1, `with the filter off the chart is ${off?.h} px tall, was ${d?.h}`);
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [c.id]);
      await until(async () => (await chartDom(s, c.id))?.focused);
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      expect(!!(await until(async () => (await filterState(s))?.rect?.r1 === 600)), 'Ctrl+Shift+F with a chart picked did not turn the filter on');
      // Every row filtered out: the chart says the filter is why (its cells hold numbers), at full size.
      await s.exec('return window.__ctrl.setFilterColumn(0,arguments[0])', [regions]);
      const empty = await until(async () => {
        const t = await s.exec(`const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');const e=b&&b.querySelector('.emp-chart-empty');return e?e.textContent.trim():null`, [c.id]);
        return t || null;
      }, 10000);
      expect(/^The filter hides every row this chart shows/.test(empty || ''), `with every row filtered out the chart says "${empty}"`);
      const hiddenBox = await chartDom(s, c.id);
      // Its summary for a screen reader ends with one full stop (review r4 #3).
      expect(!!hiddenBox && /: The filter hides every row this chart shows\. Show some rows again in the filter to see it\.$/.test(hiddenBox.summary) && !/\.\.$/.test(hiddenBox.summary), `with every row filtered out the chart's summary reads "${hiddenBox?.summary}"`);
      expect(!!hiddenBox && Math.abs(hiddenBox.h - d.h) <= 1, `with every row filtered out the chart is ${hiddenBox?.h} px tall, was ${d?.h}`);
      // Its rows collapsed above the old scroll position: scroll to the top, where the chart now sits under row 1.
      await s.exec(`document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      const top = await until(async () => {
        const v = await s.exec(`const b=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"]');const g=document.querySelector('.emp-sheet-scroll');if(!b||!g)return null;const r=b.getBoundingClientRect(),q=g.getBoundingClientRect();return r.top>=q.top&&r.bottom<=q.bottom?r.top-q.top:null`, [c.id]);
        return v ?? null;
      }, 5000);
      expect(top !== null, 'with every row filtered out the chart is not on screen at the top of the sheet');
      await sleep(300);
      await u.shot('filtered-all-hidden-light-1440');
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

    await step('stacked charts beside a filtered table', async () => {
      // Review r4: charts keep their size over rows the filter hides, so one inserted under another covered it once the
      // filter hid rows beside them; arrows over hidden rows changed the cells without moving the chart.
      if (!(await newSpreadsheet(s))) throw new Error('the spreadsheet did not open');
      const regions = ['North', 'South', 'East', 'West'];
      const rows = [['Region', 'Amount']];
      for (let i = 1; i <= 60; i++) rows.push([regions[i % 4], String(100 + i)]);
      await putTable(s, rows);
      const made = [];
      for (let k = 0; k < 2; k++) {
        await s.exec(`window.__ctrl.selectChart(null)`);
        await sel(s, 'B3');
        const c = await insertFromToolbar(s, 20000);
        if (!c) throw new Error('Insert chart made no chart');
        made.push(c);
        await until(async () => (await chartDom(s, c.id))?.ticks.length, 10000);
      }
      const [top, under] = made;
      expect(under.anchor.r0 > top.anchor.r1 && under.anchor.c0 === top.anchor.c0, `the second chart went to ${JSON.stringify(under.anchor)}, not under the first ${JSON.stringify(top.anchor)}`);
      await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(600);
      const overlap = (a, b) => (Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) ? Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) : 0);
      const a0 = await chartDom(s, top.id);
      const b0 = await chartDom(s, under.id);
      expect(!!a0 && !!b0 && overlap(a0, b0) === 0, `without a filter the charts overlap: ${JSON.stringify([a0 && [a0.y, a0.h], b0 && [b0.y, b0.h]])}`);
      // The filter hides every other row beside them (North, South): each keeps its size, the second stays under the first.
      await sel(s, 'A2');
      await s.chord([KEY.ctrl, KEY.shift], 'f');
      if (!(await until(async () => (await filterState(s))?.rect?.r1 === 60, 10000))) throw new Error(`Ctrl+Shift+F did not filter the table: ${JSON.stringify(await filterState(s))}`);
      await s.exec('return window.__ctrl.setFilterColumn(0,["North","South"])');
      if (!(await until(() => s.exec('return window.__ctrl.rows.hiddenCount===30'), 10000))) throw new Error(`the filter hides ${await s.exec('return window.__ctrl.rows.hiddenCount')} rows, expected 30`);
      await s.exec(`document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(800);
      const a1 = await chartDom(s, top.id);
      const b1 = await chartDom(s, under.id);
      expect(!!a1 && !!b1 && overlap(a1, b1) === 0 && b1.y >= a1.y + a1.h, `with the filter on the second chart covers the first: ${JSON.stringify([a1 && [a1.y, a1.h], b1 && [b1.y, b1.h]])}`);
      expect(!!a1 && !!b1 && Math.abs(a1.h - a0.h) <= 1 && Math.abs(b1.h - b0.h) <= 1, `the filter changed the charts' heights: ${a0?.h} → ${a1?.h}, ${b0?.h} → ${b1?.h}`);
      await u.shot('stacked-filtered-light-1440');
      // Arrows move the chart by rows that show: every press moves it on screen.
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [under.id]);
      await until(async () => (await chartDom(s, under.id))?.focused);
      const ys = [b1.y];
      for (let i = 0; i < 3; i++) {
        const before = (await charts(s)).find((c) => c.id === under.id).anchor;
        await s.keys(KEY.down);
        await until(async () => (await charts(s)).find((c) => c.id === under.id).anchor.r0 !== before.r0, 4000);
        await sleep(250);
        ys.push((await chartDom(s, under.id))?.y ?? ys[ys.length - 1]);
      }
      const steps = ys.slice(1).map((y, i) => y - ys[i]);
      expect(steps.every((d) => d > 0), `↓ three times over filtered rows moved the chart ${JSON.stringify(steps)} px`);
      // Held under the first chart, ↑ stops there instead of changing its cells unseen.
      await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [under.id, under.anchor]);
      await until(async () => sameRect((await charts(s)).find((c) => c.id === under.id).anchor, under.anchor));
      await s.exec(`window.__ctrl.selectChart(arguments[0])`, [under.id]);
      await until(async () => (await chartDom(s, under.id))?.focused);
      await s.keys(KEY.up);
      await sleep(700);
      const held = (await charts(s)).find((c) => c.id === under.id).anchor;
      const b2 = await chartDom(s, under.id);
      expect(sameRect(held, under.anchor) && !!b2 && overlap(a1, b2) === 0, `↑ under the first chart moved it to ${JSON.stringify(held)} (y ${b2?.y}, the first chart ends at ${a1 && a1.y + a1.h})`);
      // Review fix2b r2: with the pointer, the held chart went to the row under where it is drawn — dragged up 60 px it
      // went 5 rows DOWN, dragged sideways 12 rows down, and its top handle pulled up moved its top down. Now it keeps
      // its rows until the pointer leaves the place it is held in (as ↑ does), and the outline shows that.
      const ghostY = () => s.exec(`const g=[...document.querySelectorAll('.emp-chart-ghost')].find(e=>e.style.display==='block');return g?Math.round(g.getBoundingClientRect().y):null`);
      /** Presses at `from`, moves by (dx, dy) in steps, reads the outline, then lets go; resolves to the outline's y. */
      const dragHeld = async (from, dx, dy) => {
        const acts = [{ type: 'pointerMove', x: from.x, y: from.y, duration: 0 }, { type: 'pointerDown', button: 0 }];
        for (let i = 1; i <= 6; i++) acts.push({ type: 'pointerMove', x: Math.round(from.x + (dx * i) / 6), y: Math.round(from.y + (dy * i) / 6), duration: 40 });
        await mouse(s, port, acts);
        await sleep(250);
        const g = await ghostY();
        await mouse(s, port, [{ type: 'pointerUp', button: 0 }]);
        await sleep(700);
        return g;
      };
      const pickUnder = async () => {
        await s.exec(`window.__ctrl.selectChart(arguments[0])`, [under.id]);
        await until(async () => (await chartDom(s, under.id))?.handles === 8, 4000);
      };
      const putUnderBack = async () => {
        await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [under.id, under.anchor]);
        await until(async () => sameRect((await charts(s)).find((c) => c.id === under.id).anchor, under.anchor), 4000);
        await sleep(300);
      };
      for (const [what, dx, dy] of [['dragged up 60 px', 0, -60], ['dragged up 30 px', 0, -30]]) {
        await pickUnder();
        const bb = await chartDom(s, under.id);
        const g = await dragHeld({ x: bb.x + 200, y: bb.y + 120 }, dx, dy);
        const now = (await charts(s)).find((c) => c.id === under.id).anchor;
        const nb = await chartDom(s, under.id);
        expect(g !== null && Math.abs(g - bb.y) <= 1, `${what}, the held chart's outline went to y ${g} (it is at ${bb.y}: up is the chart above it)`);
        expect(sameRect(now, under.anchor) && !!nb && Math.abs(nb.y - bb.y) <= 1, `${what}, the held chart moved to ${JSON.stringify(now)} (y ${bb.y} → ${nb?.y}), expected it to stay at ${JSON.stringify(under.anchor)}`);
        if (!sameRect(now, under.anchor)) await putUnderBack();
      }
      {
        await pickUnder();
        const bb = await chartDom(s, under.id);
        const g = await dragHeld({ x: bb.x + 120, y: bb.y + 120 }, 200, 0);
        await until(async () => (await charts(s)).find((c) => c.id === under.id).anchor.c0 !== under.anchor.c0, 4000);
        const now = (await charts(s)).find((c) => c.id === under.id).anchor;
        const nb = await chartDom(s, under.id);
        expect(g !== null && Math.abs(g - bb.y) <= 1, `dragged sideways, the held chart's outline went to y ${g}, expected ${bb.y}`);
        expect(now.c0 > under.anchor.c0 && now.r0 === under.anchor.r0 && now.r1 === under.anchor.r1, `dragged sideways, the held chart went to ${JSON.stringify(now)}: its rows should stay ${under.anchor.r0}-${under.anchor.r1}`);
        expect(!!nb && Math.abs(nb.y - bb.y) <= 1 && overlap(a1, nb) === 0, `dragged sideways, the held chart is at y ${nb?.y} (was ${bb.y}; the first chart ends at ${a1 && a1.y + a1.h})`);
        await u.shot('stacked-held-sideways-light-1440');
        await putUnderBack();
      }
      for (const dy of [-60, -150]) {
        await pickUnder();
        const bb = await chartDom(s, under.id);
        const h = await s.exec(`const e=document.querySelector('.emp-chart-box[data-chart-id="'+arguments[0]+'"] .emp-chart-handle[data-h="n"]');if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}`, [under.id]);
        if (!h) throw new Error('the held chart shows no top handle');
        const g = await dragHeld(h, 0, dy);
        const now = (await charts(s)).find((c) => c.id === under.id).anchor;
        const nb = await chartDom(s, under.id);
        expect(g !== null && Math.abs(g - bb.y) <= 1, `the top handle pulled up ${-dy} px put the outline's top at y ${g} (the chart's top is held at ${bb.y})`);
        expect(sameRect(now, under.anchor) && !!nb && Math.abs(nb.y - bb.y) <= 1 && Math.abs(nb.h - bb.h) <= 1, `the top handle pulled up ${-dy} px made the held chart ${JSON.stringify(now)} (y ${bb.y} → ${nb?.y}, ${bb.h} → ${nb?.h} px tall): its top moved down`);
        if (!sameRect(now, under.anchor)) await putUnderBack();
      }
      // Review r5: moving or growing the TOP chart over hidden rows made the one under it jump up over it (its cells
      // reached the other's first row). Now the one under it is pushed along: never higher, never covered.
      const pickTop = async () => {
        await s.exec(`window.__ctrl.selectChart(arguments[0])`, [top.id]);
        await until(async () => (await chartDom(s, top.id))?.focused, 4000);
      };
      const anchorOf = async (id) => (await charts(s)).find((c) => c.id === id)?.anchor;
      const pair = async () => ({ a: await chartDom(s, top.id), b: await chartDom(s, under.id), anchor: await anchorOf(top.id), under: await anchorOf(under.id) });
      // Review r6: the stacking was only drawn — the lower chart's cells stayed put, so with the filter off the top chart
      // covered it. Its cells are pushed along too: the two charts' cells never share a row.
      const meets = (p, q) => !!p && !!q && p.r0 <= q.r1 && q.r0 <= p.r1 && p.c0 <= q.c1 && q.c0 <= p.c1;
      const restore = async () => {
        await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [top.id, top.anchor]);
        await s.exec(`return window.__ctrl.updateChart(arguments[0],{anchor:arguments[1]})`, [under.id, under.anchor]);
        await until(async () => sameRect(await anchorOf(top.id), top.anchor) && sameRect(await anchorOf(under.id), under.anchor), 4000);
        await sleep(400);
      };
      const settle = async (was) => {
        await until(async () => !sameRect((await charts(s)).find((c) => c.id === top.id)?.anchor, was), 4000);
        await sleep(400);
        return pair();
      };
      const checkPair = (what, p, aY) => {
        expect(!!p.a && !!p.b && overlap(p.a, p.b) === 0 && p.b.y >= p.a.y + p.a.h, `after ${what} on the top chart the charts overlap: ${JSON.stringify(p.a && [p.a.y, p.a.h])} ${JSON.stringify(p.b && [p.b.y, p.b.h])} (cells ${JSON.stringify(p.anchor)})`);
        expect(!!p.b && !!b1 && p.b.y >= b1.y, `after ${what} on the top chart the one under it moved up from y ${b1?.y} to ${p.b?.y}`);
        if (aY !== undefined) expect(!!p.a && Math.abs(p.a.y - aY) <= 1, `after ${what} the top chart is at y ${p.a?.y}, expected ${aY} (one row down)`);
        expect(!meets(p.anchor, p.under), `after ${what} on the top chart its cells ${JSON.stringify(p.anchor)} reach into the other chart's ${JSON.stringify(p.under)}`);
      };
      await pickTop();
      await s.keys(KEY.down);
      checkPair('↓', await settle(top.anchor), a1 && a1.y + 24);
      // One undo step puts both charts back.
      await s.chord([KEY.ctrl], 'z');
      const undone = await until(async () => sameRect(await anchorOf(top.id), top.anchor) && sameRect(await anchorOf(under.id), under.anchor), 4000);
      expect(!!undone, `one undo after ↓ left the charts at ${JSON.stringify([await anchorOf(top.id), await anchorOf(under.id)])}, expected ${JSON.stringify([top.anchor, under.anchor])}`);
      await restore();
      await pickTop();
      let grown = top.anchor;
      for (let i = 0; i < 2; i++) {
        await s.chord([KEY.shift], KEY.down);
        const p = await settle(grown);
        grown = p.anchor ?? grown;
        checkPair(`Shift+↓ ×${i + 1}`, p);
        expect(!!p.a && !!a1 && Math.abs(p.a.h - (a1.h + 24 * (i + 1))) <= 1, `Shift+↓ ×${i + 1} made the top chart ${p.a?.h} px tall, expected ${a1 && a1.h + 24 * (i + 1)}`);
      }
      await restore();
      const at = await chartDom(s, top.id);
      if (at) {
        await drag(s, port, { x: at.x + 200, y: at.y + 120 }, 0, 30);
        checkPair('a 30 px drag down', await settle(top.anchor), a1 && a1.y + 24);
        await u.shot('stacked-top-moved-light-1440');
      } else expect(false, 'the top chart is not on screen to drag');
      await restore();
      // Filter off: back to their own rows, as inserted.
      const filterOff = async () => {
        await s.exec('return window.__ctrl.toggleFilter()');
        await until(async () => !(await filterState(s)));
        await s.exec(`window.__ctrl.selectChart(null);document.querySelector('.emp-sheet-scroll').scrollTop=0`);
        await sleep(600);
      };
      await filterOff();
      const b3 = await chartDom(s, under.id);
      expect(!!b3 && !!b0 && Math.abs(b3.y - b0.y) <= 1, `with the filter off the second chart is at y ${b3?.y}, was ${b0?.y}`);
      // The review's case: ↓ five times on the top chart under the filter, then the filter off. The top chart covered
      // 9 of the other's 12 rows (216 px); now the other's cells went down with it and they are apart.
      await sel(s, 'A2');
      await s.exec('return window.__ctrl.toggleFilter()');
      await until(async () => (await filterState(s))?.rect?.r1 === 60, 10000);
      await s.exec('return window.__ctrl.setFilterColumn(0,["North","South"])');
      if (!(await until(() => s.exec('return window.__ctrl.rows.hiddenCount===30'), 10000))) throw new Error('the filter did not come back on');
      await s.exec(`document.querySelector('.emp-sheet-scroll').scrollTop=0`);
      await sleep(600);
      await pickTop();
      let was = top.anchor;
      for (let i = 0; i < 5; i++) {
        await s.keys(KEY.down);
        const p = await settle(was);
        checkPair(`↓ ×${i + 1}`, p);
        was = p.anchor ?? was;
      }
      const five = [await anchorOf(top.id), await anchorOf(under.id)];
      await filterOff();
      const oa = await chartDom(s, top.id);
      const ob = await chartDom(s, under.id);
      expect(!!oa && !!ob && overlap(oa, ob) === 0 && ob.y >= oa.y + oa.h, `after ↓ ×5 under the filter, with the filter off the charts overlap: ${JSON.stringify([oa && [oa.y, oa.h], ob && [ob.y, ob.h]])} (cells ${JSON.stringify(five)})`);
      await u.shot('stacked-filter-off-after-moves-light-1440');
      for (const c of made) await s.exec(`return window.__ctrl.deleteChart(arguments[0])`, [c.id]);
      await until(async () => !(await charts(s)).length);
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
