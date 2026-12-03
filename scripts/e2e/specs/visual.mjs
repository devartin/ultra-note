// Visual consistency (1.0 brief §4 visual rules; wave 3c visual lane) on the desktop app, checked by measuring what is
// on screen rather than by the absence of errors:
//   - first run: "Notes and documents" spans the card grid's first row, the other six sit in rows of equal height
//   - Home (VIS-08): the day first (capture, To do, Money), then one compact "Getting started" block holding Start here
//     and the apps' progress; "Nothing due today" with Tasks and nothing due (VIS-07); to-dos use the round check (VIS-05)
//     with the apps built, the line's own close button is not a second "Hide" and its tick is the round check
//   - Tasks board (VIS-05/10): the round check on a card completes the task (the Rust template's first checkbox is
//     "Top 3", which must never be drawn as the task check): ticking it moves the card to Done, opens nothing
//   - pages that fit the window (a short document, a database, Calendar, a spreadsheet) have no scroll range of their own
//   - page anatomy (VIS-04): one title size and weight (≤ 600) on Home, a document, a database and Calendar; Home, a
//     short document, a long one and Trash share the reading column's left edge (the scrollbar never shifts it); a
//     database, Calendar, Money and Tasks start at the same gutter with the sidebar shown AND hidden; titles without
//     an icon sit at one height, a database's and a document's (under their icon) at another
//   - databases (VIS-09/10/07): header and row hairlines run under the columns only (not the row gutter), "+ New" starts
//     at the first column, board cards label their values, board columns that fill the width end at the toolbar's
//     right edge, an empty database shows the kit empty state centred, and a board with nothing to group by offers
//     "Add a status property" (which makes the columns)
//   - Calendar: weekends are shaded in every theme, Midnight's black included
//   - Settings (VIS-11/12): the theme previews are drawn from the real tokens (Dark is not Midnight); Connect Google and
//     Import from Google open as steps inside the Settings dialog, never as a second dialog, and Escape or the
//     Connections nav item goes back to Connections (a second Escape closes Settings)
//   - spreadsheet (CRT-02/01): the selection moves at once on arrow keys (no canvas frames), a committed number rolls
//     for ≤ 260ms and stops, and the copy marquee schedules no frames while it is shown
//   - round 3: a row opened as a page, a spreadsheet and a document with an icon use the one title (30px, ≤ 600) at the
//     same height as a database's; the row page sits in the reading column; ink keys have one flat face (no gradient);
//     an empty calendar view offers "Add a date property" and an empty gallery shows the kit empty state; a new number
//     property reads 1,250; Home has a Money line while Money is empty; at a 900px window the Start here keys stay on
//     one line and the Investments tabs all fit; Tasks board cards carry no Source and are not buttons with a control
//     inside; the Calendar title sits where Home's does on a 1366×768 window
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome } from '../lib/flows.mjs';

export const name = 'visual';

/**
 * In-page stand-ins (`M(name)`) for the app modules the checks read, built on Tauri's IPC so they work the same on the
 * dev-server binary and on a release build (where /src/… is not served): `backend/index` gives `api`, whose
 * `api.db.getSchema(req)` is `invoke('db_get_schema', { req })`; `stores/workspace` the open workspace and its apps;
 * `stores/tree` its pages and `createPage` (a new untitled document). The app's own stores pick up what these create
 * from the backend's change events, as they do for any other write.
 */
const MOD =
  `const inv=(c,r)=>window.__TAURI_INTERNALS__.invoke(c,{req:r||{}});` +
  `const api=new Proxy({},{get:(_,ns)=>new Proxy({},{get:(_,m)=>r=>inv(String(ns)+'_'+String(m).replace(/[A-Z]/g,c=>'_'+c.toLowerCase()),r)})});` +
  `const M=async n=>{if(n==='backend/index')return {api};const ws=(await inv('workspace_list'))[0];const o=await inv('workspace_open',{id:ws.id});` +
  `if(n==='stores/workspace')return {useWorkspace:{getState:()=>({workspace:o.workspace,lifeapps:o.lifeapps})}};` +
  `if(n==='stores/tree'){const byId=new Map(o.pages.map(p=>[p.id,p]));return {useTree:{getState:()=>({byId,upsert:()=>{},createPage:async({parentId})=>(await inv('page_create',{workspaceId:ws.id,parentId,kind:'doc',title:''})).meta})}}}` +
  `throw new Error('no stand-in for '+n)};`;

/**
 * rAF counter: how many frames the spreadsheet canvas asked for, and over how long. A frame is the canvas's when the
 * call stack runs through its code: src/features/sheets/GridCanvas.ts on the dev server, the grid-<hash>.js chunk it is
 * bundled into on a release build. `all` counts every frame, so a check can tell "no canvas frames" from "frames the
 * counter could not attribute".
 */
const RAF_START = `const P=window.__vr={grid:0,all:0,t:[]};P.o=window.requestAnimationFrame;window.requestAnimationFrame=function(cb){const k=(new Error().stack||'');P.all++;if(/\\/GridCanvas\\.ts|\\/assets\\/grid-[A-Za-z0-9_-]{8}\\.js/.test(k)){P.grid++;P.t.push(performance.now())}return P.o.call(window,cb)};return true`;
const RAF_STOP = `const P=window.__vr;if(!P)return null;window.requestAnimationFrame=P.o;window.__vr=null;return {grid:P.grid,all:P.all,spanMs:P.t.length?Math.round(P.t[P.t.length-1]-P.t[0]):0}`;

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 6100);
  const problems = [];
  const check = (cond, msg) => {
    if (!cond) problems.push(msg);
  };
  const s = await desktopSession({ port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const base = `http://127.0.0.1:${port}/session/${s.id}`;
  const setWindow = (width, height) => fetch(`${base}/window/rect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ width, height }) }).catch(() => undefined);
  const go = async (hash, ms = 1500) => {
    await s.exec('location.hash=arguments[0]', [hash]);
    await sleep(ms);
  };
  try {
    await waitBoot(s, u);
    await setWindow(1440, 900);
    await u.waitText('Welcome to Ultranote', 30000);

    // ── first run: the always-included card spans the first row; the six choices sit in even rows
    const cards = await s.exec(
      `return [...document.querySelectorAll('.onb-cards .onb-card')].map(e=>{const r=e.getBoundingClientRect();return {t:e.querySelector('.emp-choice-title')?.textContent.trim(),x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)}})`,
    );
    check(cards.length === 7, `first run shows ${cards.length} cards`);
    if (cards.length === 7) {
      check(cards[0].w > cards[1].w * 2.5, `"Notes and documents" should span the first row (${cards[0].w}px vs ${cards[1].w}px)`);
      const rows = new Set(cards.slice(1).map((c) => c.y));
      check(rows.size === 2, `the six choices should sit in two rows (rows at ${[...rows].join(', ')})`);
      const heights = new Set(cards.slice(1).map((c) => c.h));
      check(heights.size === 1, `card rows should be the same height (${[...heights].join(', ')})`);
    }
    await u.shot('01-first-run');

    // ── Home while the apps build: the day first, then one compact Getting started block
    await onboardPlain(s, u, { apps: ['Money', 'Investments'], waitApps: false });
    const order = await s.exec(
      `const b=document.querySelector('.hm-body');const kids=[...b.children].map(e=>e.matches('.hm-capture')?'capture':e.getAttribute('aria-label')||e.querySelector('section')?.getAttribute('aria-label')||e.className);return kids`,
    );
    const at = (k) => order.findIndex((x) => typeof x === 'string' && x.includes(k));
    check(at('capture') >= 0 && at('Getting started') > at('capture'), `Home order: ${JSON.stringify(order)}`);
    check(at('To do') < 0 || at('To do') < at('Getting started'), `To do should come before Getting started: ${JSON.stringify(order)}`);
    const gs = await s.exec(
      `const g=document.querySelector('section[aria-label="Getting started"]');if(!g)return null;return {start:!!g.querySelector('.hm-start'),startRows:new Set([...g.querySelectorAll('.hm-start-tile')].map(e=>Math.round(e.getBoundingClientRect().top))).size,setup:!!g.querySelector('.hm-setup'),list:g.querySelectorAll('.hm-check').length,blocks:document.querySelectorAll('.hm-body > * section.hm-section, .hm-body > section.hm-section').length}`,
    );
    check(!!gs && gs.start && gs.list >= 4, `Getting started should hold Start here and the checklist: ${JSON.stringify(gs)}`);
    check(!!gs && gs.startRows === 1, `Start here shortcuts should sit on one line at 1440px (${gs?.startRows} lines)`);
    check(!(await s.exec(`return !!document.querySelector('section[aria-label="Start here"]')`)), 'Start here should not be a block of its own');
    await u.shot('02-home-building');
    await u.waitText('Your apps are ready', 180000).catch(() => problems.push('the apps did not finish building'));
    await sleep(500);
    const ready = await s.exec(
      `const d=document.querySelector('.hm-setup-done');if(!d)return null;const m=d.querySelector('.hm-check-mark');const r=m&&m.getBoundingClientRect();return {rows:document.querySelectorAll('.hm-setup-row').length,links:[...d.querySelectorAll('[data-app-open]')].map(e=>e.textContent.trim()),close:[...d.querySelectorAll('button[aria-label]')].map(b=>b.getAttribute('aria-label')),mark:m?{w:Math.round(r.width),radius:getComputedStyle(m).borderTopLeftRadius}:null}`,
    );
    check(!!ready && ready.rows === 0 && ready.links.includes('Tasks') && ready.links.includes('Money') && ready.links.includes('Investments'), `built apps should collapse to one line with a link each: ${JSON.stringify(ready)}`);
    check(!!ready && ready.close.length === 1 && ready.close[0] !== 'Hide', `the apps line's close button must not be a second "Hide": ${JSON.stringify(ready?.close)}`);
    check(!!ready && ready.mark && ready.mark.w === 16 && parseFloat(ready.mark.radius) >= 8, `the apps line should use the round 16px tick: ${JSON.stringify(ready?.mark)}`);
    const todo = await s.exec(`const sct=document.querySelector('section[aria-label="To do"]');return sct?sct.innerText:null`);
    check(!!todo && /Nothing due today/.test(todo), `To do with Tasks and nothing due should say "Nothing due today": ${JSON.stringify(todo)}`);
    await u.shot('03-home-ready');
    // Money with nothing in it still has its line on Home (brief §2.6): the first two steps
    const moneyLine = await s.exec(`const m=document.querySelector('section[aria-label="Money"] .hm-money');return m?m.innerText.replace(/\\s+/g,' ').trim():null`);
    check(!!moneyLine && /^Set a budget for \w+ · import a bank file$/.test(moneyLine), `an empty Money should still have its line on Home: ${JSON.stringify(moneyLine)}`);
    // a 900px window (sidebar shown): the five Start here keys stay on one line, never wrapping under the label
    await setWindow(900, 900);
    await sleep(900);
    const start900 = await s.exec(
      `const g=document.querySelector('.hm-start');if(!g)return null;const l=g.querySelector('.hm-start-label').getBoundingClientRect();const t=[...g.querySelectorAll('.hm-start-tile')].map(e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.left),top:Math.round(r.top),right:Math.round(r.right),text:e.innerText.trim()}});return {label:{x:Math.round(l.left),top:Math.round(l.top)},right:Math.round(g.getBoundingClientRect().right),tiles:t}`,
    );
    const tops900 = new Set((start900?.tiles ?? []).map((t) => t.top));
    check(!!start900 && start900.tiles.length === 5 && tops900.size === 1 && start900.tiles.every((t) => t.right <= start900.right + 1), `at 900px the Start here keys should sit on one line: ${JSON.stringify(start900)}`);
    if (start900 && start900.tiles[0] && start900.tiles[0].top > start900.label.top + 4) check(start900.tiles[0].x === start900.label.x, `keys under the Start here label should start at its left edge: ${JSON.stringify(start900)}`);
    await u.shot('03a-home-900');
    // the Investments tabs all fit at 900px
    const inv = await s.execAsync(`const done=arguments[arguments.length-1];${MOD}M('stores/workspace').then(m=>done(m.useWorkspace.getState().lifeapps.find(a=>a.appId==='portfolio'&&!a.detached)?.id??null),()=>done(null))`);
    if (inv) {
      await go(`#/app/${inv}`, 2500);
      const tabs = await s.exec(`const l=document.querySelector('.fh-tabs [role=tablist]');if(!l)return null;const last=[...l.querySelectorAll('[role=tab]')].pop();return {cw:l.clientWidth,sw:l.scrollWidth,last:last&&last.textContent.trim(),lastRight:Math.round(last.getBoundingClientRect().right),right:Math.round(l.getBoundingClientRect().right)}`);
      check(!!tabs && tabs.sw <= tabs.cw && tabs.lastRight <= tabs.right, `at 900px every Investments tab should be in view: ${JSON.stringify(tabs)}`);
      await u.shot('03a-investments-900');
    } else problems.push('Investments was not installed');
    await setWindow(1440, 900);
    await sleep(700);
    await go('#/home');
    await waitHome(s);

    // a to-do due today (added in Tasks, whose quick add reads "today"): Home lists it with the round check
    await s.exec(`[...document.querySelectorAll('.hm-setup [data-app-open]')].find(b=>b.textContent.trim()==='Tasks')?.click()`);
    await u.waitText('Open database', 15000).catch(() => undefined);
    await u.fill('Add a task, e.g.', 'Pay rent today');
    await s.keys(KEY.enter);
    await sleep(1200);
    await go('#/home');
    await waitHome(s);
    await sleep(800);
    const check16 = await s.exec(`const c=document.querySelector('.hm-todo [role=checkbox]');if(!c)return null;const cs=getComputedStyle(c);const r=c.getBoundingClientRect();return {shape:c.getAttribute('data-shape'),w:Math.round(r.width),h:Math.round(r.height),radius:cs.borderTopLeftRadius}`);
    check(!!check16 && check16.shape === 'round' && check16.w === 16 && check16.h === 16 && parseFloat(check16.radius) >= 8, `Home to-dos should use the 16px round check: ${JSON.stringify(check16)}`);

    // ── the Tasks database's board: the round check completes the task (never "Top 3")
    const tasks = await s.execAsync(
      `const done=arguments[arguments.length-1];${MOD}(async()=>{const {api}=await M('backend/index');const {useTree}=await M('stores/tree');
        const t=[...useTree.getState().byId.values()].find(p=>p.title==='Tasks'&&p.kind==='database');if(!t)return {err:'no Tasks database'};
        const sc=await api.db.getSchema({id:t.id});const b=sc.views.find(v=>v.layout==='board'&&v.name==='Board')||sc.views.find(v=>v.layout==='board');return {id:t.id,board:b&&b.id};})().then(done,e=>done({err:String(e&&e.message||e)}))`,
    );
    check(!tasks.err && !!tasks.board, `Tasks board: ${JSON.stringify(tasks)}`);
    if (tasks.board) {
      await go(`#/db/${tasks.id}/v/${tasks.board}`, 2500);
      const readBoard = () =>
        s.exec(
          `return {cols:Object.fromEntries([...document.querySelectorAll('.edb-col')].map(c=>[c.getAttribute('aria-label'),[...c.querySelectorAll('.edb-card-title-text')].map(e=>e.textContent)])),checks:[...document.querySelectorAll('.edb-card-check [role=checkbox]')].map(e=>e.getAttribute('aria-label'))}`,
        );
      const b0 = await readBoard();
      check(b0.checks.length > 0 && b0.checks.every((l) => /^Complete “/.test(l)), `Tasks cards should carry the round task check, labelled "Complete …": ${JSON.stringify(b0.checks)}`);
      check(!b0.checks.some((l) => /Top 3/.test(l)), `"Top 3" must not be the task check: ${JSON.stringify(b0.checks)}`);
      const cardsA11y = await s.exec(`return {texts:[...document.querySelectorAll('.edb-card')].map(e=>e.innerText.replace(/\\s+/g,' ').trim()),nested:document.querySelectorAll('[role=button] [role=checkbox], button [role=checkbox]').length,open:[...document.querySelectorAll('.edb-card > .edb-card-open')].map(b=>b.getAttribute('aria-label'))}`);
      check(cardsA11y.texts.length > 0 && !cardsA11y.texts.some((t) => /Source|Quick add/.test(t)), `Tasks board cards should not show Source: ${JSON.stringify(cardsA11y.texts)}`);
      check(cardsA11y.nested === 0 && cardsA11y.open.length === cardsA11y.texts.length, `the task check must not sit inside a button; each card has its own "open" button: ${JSON.stringify(cardsA11y)}`);
      check(Object.keys(b0.cols).includes('Done'), `the Tasks board keeps its Done column: ${JSON.stringify(Object.keys(b0.cols))}`);
      await u.shot('03b-tasks-board');
      const ticked = await s.exec(`const c=[...document.querySelectorAll('.edb-card')].find(e=>/Pay rent/.test(e.innerText));const k=c&&c.querySelector('.edb-card-check [role=checkbox]');if(!k)return false;k.click();return true`);
      check(ticked, 'no task check on the "Pay rent" card');
      let b1 = b0;
      for (let i = 0; i < 20 && !(b1.cols.Done ?? []).some((t) => /Pay rent/.test(t)); i++) {
        await sleep(250);
        b1 = await readBoard();
      }
      check((b1.cols.Done ?? []).some((t) => /Pay rent/.test(t)), `ticking the card's check should move it to Done: ${JSON.stringify(b1.cols)}`);
      check(!(await s.exec(`return !!document.querySelector('.edb-rowpage.is-peek, [data-peek]')`)), 'ticking the check opened the row');
    }

    // ── seed a database, a document and a spreadsheet through the app's own API
    const ids = await s.execAsync(
      `const done=arguments[arguments.length-1];${MOD}(async()=>{
        const {api}=await M('backend/index');const {useWorkspace}=await M('stores/workspace');const {useTree}=await M('stores/tree');
        const ws=useWorkspace.getState().workspace;const out={};
        const db=await api.db.create({workspaceId:ws.id,parentId:null,title:'Launch plan',inline:false});useTree.getState().upsert([db.page]);out.db=db.page.id;
        await api.db.propertyCreate({databaseId:out.db,name:'Stage',type:'select',config:{options:[{name:'Idea',color:'gray'},{name:'Done',color:'green'}]}});
        await api.db.propertyCreate({databaseId:out.db,name:'Budget',type:'number'});
        let sc=await api.db.getSchema({id:out.db});const P=n=>sc.properties.find(p=>p.name===n);const title=sc.properties.find(p=>p.type==='title');
        for(let i=0;i<4;i++) await api.db.rowCreate({databaseId:out.db,values:{[title.id]:{t:'text',v:[{text:'Row '+(i+1)}]},[P('Stage').id]:{t:'select',v:P('Stage').config.options[i%2].id},[P('Budget').id]:{t:'number',v:(i+1)*1250}}});
        sc=await api.db.getSchema({id:out.db});const tv=sc.views.find(v=>v.layout==='table');
        await api.db.viewUpdate({id:tv.id,patch:{visibleProps:sc.properties.map(p=>p.id)}});
        const b=await api.db.viewCreate({databaseId:out.db,name:'Board',layout:'board'});
        await api.db.viewUpdate({id:b.id,patch:{groupBy:{prop:P('Stage').id},visibleProps:sc.properties.map(p=>p.id)}});out.board=b.id;
        out.budgetFormat=P('Budget').config.format??null;
        const rws=await api.db.query({databaseId:out.db,window:{offset:0,limit:4},reqId:1});out.row=rws.rows[0].id;
        const e=await api.db.create({workspaceId:ws.id,parentId:null,title:'Empty list',inline:false});useTree.getState().upsert([e.page]);out.empty=e.page.id;
        out.emptyGallery=(await api.db.viewCreate({databaseId:out.empty,name:'Gallery',layout:'gallery'})).id;
        out.emptyCalendar=(await api.db.viewCreate({databaseId:out.empty,name:'Calendar',layout:'calendar'})).id;
        const bare=await api.db.create({workspaceId:ws.id,parentId:null,title:'Ideas',inline:false});useTree.getState().upsert([bare.page]);out.bare=bare.page.id;
        out.bareBoard=(await api.db.viewCreate({databaseId:out.bare,name:'Board',layout:'board'})).id;
        const d=await useTree.getState().createPage({parentId:null});out.doc=d.id;
        const w=await api.sheet.workbookCreate({workspaceId:ws.id,parentId:null,title:'Sums'});useTree.getState().upsert([w.page]);out.sheet=w.page.id;
        out.money=useWorkspace.getState().lifeapps.find(a=>a.appId==='money-hq'&&!a.detached)?.id;
        return out;})().then(done,e=>done({err:String(e&&e.message||e)}))`,
    );
    if (ids.err) throw new Error(`seeding failed: ${ids.err}`);

    // ── page anatomy: one title, one reading column, one gutter
    const title = async (sel) =>
      s.exec(
        `const e=document.querySelector(arguments[0]);const c=document.querySelector('.emp-content');if(!e||!c)return null;const cs=getComputedStyle(e);const r=e.getBoundingClientRect(),cr=c.getBoundingClientRect();return {x:Math.round(r.left-cr.left),top:Math.round(r.top-cr.top),fs:parseFloat(cs.fontSize),fw:Number(cs.fontWeight)}`,
        [sel],
      );
    // A page that fits the window has no scroll range of its own (a spreadsheet's tab strip once stuck out by half a
    // pixel, and every spreadsheet showed a page scrollbar): a short document, a database, Calendar and a spreadsheet.
    const pageScroll = async (what) => {
      const d = await s.exec(`const c=document.querySelector('.emp-content');return c?{dy:c.scrollHeight-c.clientHeight,dx:c.scrollWidth-c.clientWidth}:null`);
      check(!!d && d.dy <= 0 && d.dx <= 0, `${what}: the page scrolls by ${JSON.stringify(d)} although it fits the window`);
    };
    await go('#/home');
    await waitHome(s);
    const tHome = await title('.hm-date');
    await go(`#/page/${ids.doc}`);
    const tDoc = await title('.emp-title');
    await pageScroll('a short document');
    await go(`#/db/${ids.db}`);
    const tDb = await title('.edb-page-title');
    await pageScroll('a database');
    await go('#/calendar', 2000);
    const tCal = await title('.cal-title');
    await pageScroll('Calendar');
    await go(`#/app/${ids.money}`, 2500);
    const tMoney = await title('.fh-title');
    const all = { tHome, tDoc, tDb, tCal, tMoney };
    for (const [k, v] of Object.entries(all)) {
      check(!!v, `${k}: no page title found`);
      if (v) {
        check(v.fs === 30, `${k}: title is ${v.fs}px (want the one page title size, 30px)`);
        check(v.fw <= 600, `${k}: title weight ${v.fw} (want ≤ 600)`);
      }
    }
    if (tHome && tDoc) check(Math.abs(tHome.x - tDoc.x) <= 1, `Home (${tHome.x}) and a document (${tDoc.x}) should share the reading column's left edge`);
    if (tDb && tCal && tMoney) check(Math.max(tDb.x, tCal.x, tMoney.x) - Math.min(tDb.x, tCal.x, tMoney.x) <= 1, `database ${tDb.x}, Calendar ${tCal.x} and Money ${tMoney.x} should start at the same gutter`);
    // one title height: pages without an icon at one, a database and a document (under their icon) at another
    if (tHome && tCal && tMoney) check(Math.max(tHome.top, tCal.top, tMoney.top) - Math.min(tHome.top, tCal.top, tMoney.top) <= 1, `Home ${tHome.top}, Calendar ${tCal.top} and Money ${tMoney.top} titles should sit at one height`);
    if (tDb && tDoc) check(Math.abs(tDb.top - tDoc.top) <= 2, `a database title (${tDb.top}) and a document title (${tDoc.top}) should sit at one height`);
    // a row opened as a page is a document: the reading column, the one title, the same height
    await go(`#/row/${ids.row}`);
    const tRow = await title('.edb-rowpage-title');
    check(!!tRow && tRow.fs === 30 && tRow.fw <= 600, `a row page title should be the one page title: ${JSON.stringify(tRow)}`);
    if (tRow && tHome && tDoc) check(Math.abs(tRow.x - tHome.x) <= 1 && Math.abs(tRow.top - tDoc.top) <= 2, `a row page (${JSON.stringify(tRow)}) should share the reading column (${tHome.x}) and a document's title height (${tDoc.top})`);
    await u.shot('03d-row-page');
    // a spreadsheet: the gutter and the title of a database, at the same height
    await go(`#/sheet/${ids.sheet}`, 2500);
    const tSheet = await title('.emp-wb-title');
    await pageScroll('a spreadsheet');
    check(!!tSheet && tSheet.fs === 30 && tSheet.fw <= 600, `a spreadsheet title should be the one page title: ${JSON.stringify(tSheet)}`);
    if (tSheet && tDb) check(Math.abs(tSheet.x - tDb.x) <= 1 && Math.abs(tSheet.top - tDb.top) <= 2, `a spreadsheet title (${JSON.stringify(tSheet)}) should sit where a database's does (${JSON.stringify(tDb)})`);
    // ink keys: one flat face in every theme (brief §4: no gradients)
    await go(`#/db/${ids.db}`);
    const ink = await s.exec(`return [...document.querySelectorAll('.edb-new, .slab[data-variant="primary"], .slab.slab-primary')].map(e=>getComputedStyle(e).backgroundImage)`);
    check(ink.length > 0 && ink.every((b) => b === 'none'), `ink keys should have no gradient: ${JSON.stringify(ink)}`);
    // a new number property reads 1,250 (VIS-09): Rust gives it the grouped format, the table shows it
    check(ids.budgetFormat === 'comma', `a new number property should default to the grouped format: ${ids.budgetFormat}`);
    const nums = await s.exec(`return [...document.querySelectorAll('.edb-td')].map(e=>e.innerText.trim()).filter(t=>/^[\\d,]+$/.test(t))`);
    check(nums.includes('1,250') && nums.includes('5,000') && !nums.includes('1250'), `the Budget column should read 1,250 … 5,000: ${JSON.stringify(nums)}`);

    // the reading column keeps the scrollbar's width: a long page (Getting Started) and Trash start where Home does
    const gsId = await s.execAsync(`const done=arguments[arguments.length-1];${MOD}M('stores/tree').then(m=>done([...m.useTree.getState().byId.values()].find(p=>p.title==='Getting Started')?.id??null),()=>done(null))`);
    if (gsId) {
      await go(`#/page/${gsId}`);
      const tLong = await title('.emp-title');
      // Getting Started has an icon: its title still sits where an icon-less document's and a database's do
      const icon = await s.exec(`return !!document.querySelector('.emp-page-head[data-has-icon] .emp-page-icon')`);
      check(icon && !!tLong && !!tDoc && Math.abs(tLong.top - tDoc.top) <= 2 && !!tDb && Math.abs(tLong.top - tDb.top) <= 2, `a document with an icon (${tLong?.top}, icon ${icon}) should put its title where one without (${tDoc?.top}) and a database (${tDb?.top}) do`);
      const long = await s.exec(`const c=document.querySelector('.emp-content');return c.scrollHeight>c.clientHeight`);
      check(!!tLong && !!tHome && Math.abs(tLong.x - tHome.x) <= 1, `a long document (${tLong?.x}, scrolls: ${long}) should start where Home (${tHome?.x}) does`);
    }
    await go('#/trash');
    const tTrash = await title('h1');
    check(!!tTrash && !!tHome && Math.abs(tTrash.x - tHome.x) <= 1 && Math.abs(tTrash.top - tHome.top) <= 1, `Trash (${JSON.stringify(tTrash)}) should share Home's column and title height (${JSON.stringify(tHome)})`);

    // with the sidebar hidden (the content as wide as the window), wide and full pages still share the gutter
    const tasksApp = await s.execAsync(`const done=arguments[arguments.length-1];${MOD}M('stores/workspace').then(m=>done(m.useWorkspace.getState().lifeapps.find(a=>a.appId==='life-os'&&!a.detached)?.id??null),()=>done(null))`);
    await go('#/home');
    await s.chord([KEY.ctrl], '\\');
    await sleep(800);
    const hidden = {};
    for (const [k, h, sel] of [['db', `#/db/${ids.db}`, '.edb-page-title'], ['calendar', '#/calendar', '.cal-title'], ['money', `#/app/${ids.money}`, '.fh-title'], ['tasks', tasksApp ? `#/app/${tasksApp}` : null, '.la-hero h1']]) {
      if (!h) continue;
      await go(h, k === 'calendar' || k === 'money' ? 2200 : 1600);
      hidden[k] = (await title(sel))?.x ?? null;
    }
    const cw = await s.exec(`return Math.round(document.querySelector('.emp-content').getBoundingClientRect().width)`);
    const xs = Object.values(hidden).filter((v) => v !== null);
    check(cw >= 1400 && !!tasksApp && xs.length === 4 && Math.max(...xs) - Math.min(...xs) <= 1, `sidebar hidden (content ${cw}px): a database, Calendar, Money and Tasks should all show their title at one gutter: ${JSON.stringify(hidden)}`);
    await u.shot('03c-money-sidebar-hidden');
    await s.chord([KEY.ctrl], '\\');
    await sleep(600);

    // ── database table: hairlines under the columns only, "+ New" at the first column
    await go(`#/db/${ids.db}`, 2000);
    const table = await s.exec(`
      const th=document.querySelector('.edb-thead .edb-th');const gut=document.querySelector('.edb-thead .edb-gutter');const add=document.querySelector('.edb-th-add');
      const row=document.querySelector('.edb-tbody .edb-tr');const rowGut=row&&row.querySelector('.edb-gutter');const firstTd=row&&row.querySelector('.edb-td');
      const nw=document.querySelector('.edb-table .edb-tnew');const tds=row?[...row.querySelectorAll('.edb-td')]:[];const last=tds[tds.length-1];
      const bw=e=>e?parseFloat(getComputedStyle(e).borderBottomWidth):-1;
      return {thRule:bw(th),gutterRule:bw(gut),addRule:bw(add),rowGutterRule:bw(rowGut),
        newLeft:nw?Math.round(nw.getBoundingClientRect().left):null,newRight:nw?Math.round(nw.getBoundingClientRect().right):null,
        colLeft:firstTd?Math.round(firstTd.getBoundingClientRect().left):null,colRight:last?Math.round(last.getBoundingClientRect().right):null,
        newRule:bw(nw)}`);
    check(table.thRule === 1 && table.gutterRule === 0 && table.addRule === 0, `header rule should run under the columns only: ${JSON.stringify(table)}`);
    check(table.rowGutterRule === 0, `row gutters should carry no rule: ${JSON.stringify(table)}`);
    check(table.newLeft !== null && Math.abs(table.newLeft - table.colLeft) <= 1 && Math.abs(table.newRight - table.colRight) <= 1, `"+ New" should span the columns: ${JSON.stringify(table)}`);
    await u.shot('04-db-table');

    // ── board: every value carries its property name; columns that fill the width end at the toolbar's right edge
    await go(`#/db/${ids.db}/v/${ids.board}`, 2000);
    const board = await s.exec(`return [...document.querySelectorAll('.edb-card-prop[data-type="number"]')].map(e=>e.innerText.replace(/\\s+/g,' ').trim())`);
    check(board.length >= 4 && board.every((t) => /^Budget \d{1,3}(,\d{3})*$/.test(t)), `board numbers should read "Budget 1,250": ${JSON.stringify(board)}`);
    const edge = await s.exec(`const cols=[...document.querySelectorAll('.edb-col')].map(e=>e.getBoundingClientRect());const bar=document.querySelector('.edb-bar').getBoundingClientRect();return {n:cols.length,last:cols.length?Math.round(cols[cols.length-1].right):null,widths:cols.map(r=>Math.round(r.width)),bar:Math.round(bar.right)}`);
    const capped = edge.widths.every((w) => w >= 399);
    check(edge.n >= 2 && (capped || Math.abs(edge.last - edge.bar) <= 1), `board columns should end at the toolbar's right edge: ${JSON.stringify(edge)}`);
    await u.shot('05-db-board');

    // ── an empty database: the kit empty state, centred in the view
    await go(`#/db/${ids.empty}`, 2000);
    const empty = await s.exec(`const e=document.querySelector('.edb-empty-rows .emp-empty');const bar=document.querySelector('.edb-bar');if(!e||!bar)return null;const r=e.getBoundingClientRect(),b=bar.getBoundingClientRect();return {text:e.innerText,dx:Math.round((r.left+r.right)/2-(b.left+b.right)/2)}`);
    check(!!empty && /No rows yet/.test(empty.text) && Math.abs(empty.dx) <= 2, `an empty database should show the empty state centred under the toolbar: ${JSON.stringify(empty)}`);

    // ── a board with nothing to group by is not a dead end: "Add a status property" makes the columns
    await go(`#/db/${ids.bare}/v/${ids.bareBoard}`, 2000);
    const bare = await s.exec(`const e=document.querySelector('.edb-empty-rows .emp-empty');return e?{text:e.innerText,actions:[...e.querySelectorAll('button')].map(b=>b.textContent.trim())}:null`);
    check(!!bare && bare.actions.includes('Add a status property'), `an ungroupable board should offer to add a Status: ${JSON.stringify(bare)}`);
    await s.exec(`[...document.querySelectorAll('.edb-empty-rows button')].find(b=>b.textContent.trim()==='Add a status property')?.click()`);
    let bareCols = [];
    for (let i = 0; i < 20 && bareCols.length < 3; i++) {
      await sleep(250);
      bareCols = await s.exec(`return [...document.querySelectorAll('.edb-col')].map(c=>c.getAttribute('aria-label'))`);
    }
    check(bareCols.join() === 'Not started,In progress,Done', `"Add a status property" should group the board by it: ${JSON.stringify(bareCols)}`);

    // ── an empty gallery shows the kit empty state, centred; an empty calendar offers "Add a date property"
    await go(`#/db/${ids.empty}/v/${ids.emptyGallery}`, 2000);
    const gal = await s.exec(`const e=document.querySelector('.edb-empty-rows .emp-empty');const bar=document.querySelector('.edb-bar');if(!e||!bar)return null;const r=e.getBoundingClientRect(),b=bar.getBoundingClientRect();return {text:e.innerText,dx:Math.round((r.left+r.right)/2-(b.left+b.right)/2)}`);
    check(!!gal && /No rows yet/.test(gal.text) && Math.abs(gal.dx) <= 2, `an empty gallery should show the empty state centred: ${JSON.stringify(gal)}`);
    await go(`#/db/${ids.empty}/v/${ids.emptyCalendar}`, 2000);
    const cal = await s.exec(`const e=document.querySelector('.edb-empty-rows .emp-empty');return e?{text:e.innerText,actions:[...e.querySelectorAll('button')].map(b=>b.textContent.trim())}:null`);
    check(!!cal && cal.actions.includes('Add a date property'), `an empty calendar view should offer to add a date property: ${JSON.stringify(cal)}`);
    await s.exec(`[...document.querySelectorAll('.edb-empty-rows button')].find(b=>b.textContent.trim()==='Add a date property')?.click()`);
    let calOn = false;
    for (let i = 0; i < 20 && !calOn; i++) {
      await sleep(250);
      calOn = await s.exec(`return !!document.querySelector('.edb-cal') && !document.querySelector('.edb-empty-rows .emp-empty')`);
    }
    check(calOn, '"Add a date property" should turn the view into a calendar');

    // ── Settings: theme previews from the real tokens; Connect Google as a step inside Settings
    await go('#/settings/appearance', 1500);
    const previews = await s.exec(`const bg=t=>{const e=document.querySelector('[data-theme-option="'+t+'"] .st-mini[data-theme-preview="'+t+'"]');return e?getComputedStyle(e).backgroundColor:null};return {light:bg('light'),dark:bg('dark'),midnight:bg('midnight')}`);
    check(previews.dark === 'rgb(31, 31, 30)' && previews.midnight === 'rgb(0, 0, 0)' && previews.light === 'rgb(247, 246, 244)', `theme previews should use the themes' window colours: ${JSON.stringify(previews)}`);

    // ── Calendar weekends are shaded in Midnight too (a black mixed into black was no shade at all)
    await s.exec(`document.querySelector('[data-theme-option="midnight"]')?.click()`);
    await sleep(600);
    await go('#/calendar', 2000);
    const rgb = (c) => {
      const n = (c.match(/[\d.]+/g) ?? []).map(Number);
      return c.startsWith('color(') ? n.slice(0, 3).map((v) => v * 255) : n.slice(0, 3);
    };
    const wk = await s.exec(`const w=document.querySelector('.cal-cell.is-weekend');return w?{we:getComputedStyle(w).backgroundColor,canvas:getComputedStyle(document.body).backgroundColor}:null`);
    const dWk = wk ? Math.max(...rgb(wk.we).map((v, i) => Math.abs(v - rgb(wk.canvas)[i]))) : 0;
    check(dWk >= 4, `Midnight weekends should differ from the canvas (${JSON.stringify(wk)}, Δ${dWk.toFixed(1)})`);
    await u.shot('05b-calendar-midnight');
    // a laptop-size window: the Calendar title sits where Home's does, in any month; a month of five weeks shows every
    // week with cells of at least 112px (a six-week month needs about 860px and scrolls inside its plate below that)
    await setWindow(1366, 768);
    await sleep(800);
    await go('#/home');
    await waitHome(s);
    const hHome = await title('.hm-date');
    await go('#/calendar', 2000);
    const hCal = await title('.cal-title');
    const weeks = await s.exec(`const c=document.querySelector('.cal-cells');if(!c)return null;const r=c.children[0]?.getBoundingClientRect();return {cells:c.children.length,h:r?Math.round(r.height):0,scrolls:c.scrollHeight>c.clientHeight+1}`);
    check(!!hHome && !!hCal && Math.abs(hHome.top - hCal.top) <= 1, `at 1366×768 the Calendar title (${hCal?.top}) should sit where Home's does (${hHome?.top})`);
    check(!!weeks && weeks.h >= 112 && (weeks.cells > 35 || !weeks.scrolls), `the month should show every week with cells of at least 112px: ${JSON.stringify(weeks)}`);
    await setWindow(1440, 900);
    await sleep(700);
    await go('#/settings/appearance', 1200);
    await s.exec(`document.querySelector('[data-theme-option="light"]')?.click()`);
    await sleep(600);
    await go('#/settings/connections', 1500);
    await u.click('Connect Google', { within: '.st-pane' });
    await sleep(800);
    const step = await s.exec(`return {dialogs:document.querySelectorAll('[role=dialog]').length,step:!!document.querySelector('[role=dialog] .ig-step'),title:document.querySelector('.ig-step-title')?.textContent}`);
    check(step.dialogs === 1 && step.step && step.title === 'Connect Google', `Connect Google should be a step inside Settings, not a second dialog: ${JSON.stringify(step)}`);
    await u.shot('06-settings-google-step');
    await u.click('Connections', { within: '.ig-step' });
    await sleep(500);
    const atConnections = () => s.exec(`return document.querySelectorAll('[role=dialog]').length===1 && !document.querySelector('.ig-step') && /Market data/.test(document.querySelector('[role=dialog]')?.innerText||'')`);
    check(await atConnections(), 'the back link should return to Connections');
    // a nested step: Escape goes back to Connections (Settings stays open), and so does the Connections nav item
    await u.click('Connect Google', { within: '.st-pane' });
    await sleep(600);
    await s.keys(KEY.escape);
    await sleep(500);
    check(await atConnections(), 'Escape in the Connect Google step should go back to Connections, not close Settings');
    await u.click('Connect Google', { within: '.st-pane' });
    await sleep(600);
    await s.exec(`document.querySelector('[data-section-link="connections"]')?.click()`);
    await sleep(500);
    check(await atConnections(), 'the Connections nav item should leave the Connect Google step');
    // Import from Google is a step too (it was a second dialog on top of Settings)
    await u.click('Import a document', { within: '.st-pane' });
    await sleep(700);
    const imp = await s.exec(`return {dialogs:document.querySelectorAll('[role=dialog]').length,title:document.querySelector('.ig-step-title')?.textContent??null,field:!!document.querySelector('.ig-step [data-google-import="doc"]')}`);
    check(imp.dialogs === 1 && imp.title === 'Import from Google Docs' && imp.field, `Import a document should be a step inside Settings: ${JSON.stringify(imp)}`);
    await s.keys(KEY.escape);
    await sleep(500);
    check(await atConnections(), 'Escape in the import step should go back to Connections');
    await s.keys(KEY.escape);
    await sleep(500);
    check(await s.exec(`return document.querySelectorAll('[role=dialog]').length===0`), 'a second Escape should close Settings');

    // ── spreadsheet: instant selection, a short roll, a still marquee
    await go(`#/sheet/${ids.sheet}`, 2500);
    const cv = await s.exec(`const c=[...document.querySelectorAll('canvas')].map(e=>e.getBoundingClientRect()).sort((a,b)=>b.width*b.height-a.width*a.height)[0];return c?{x:Math.round(c.left),y:Math.round(c.top)}:null`);
    if (!cv) problems.push('the spreadsheet grid did not render');
    else {
      await fetch(`${base}/actions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x: cv.x + 90, y: cv.y + 36, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] }),
      });
      await fetch(`${base}/actions`, { method: 'DELETE' });
      await sleep(400);
      await s.exec(RAF_START);
      await s.keys('12345' + KEY.enter);
      await sleep(900);
      const roll = await s.exec(RAF_STOP);
      check(roll.grid > 0 && roll.spanMs <= 260, `a committed number should roll once, ≤ 260ms (${JSON.stringify(roll)})`);
      await s.exec(RAF_START);
      await s.keys(KEY.down + KEY.right + KEY.right);
      await sleep(700);
      const nav = await s.exec(RAF_STOP);
      check(nav.grid === 0, `arrow keys should move the selection at once, with no canvas frames (${JSON.stringify(nav)})`);
      await s.keys(KEY.up + KEY.up + KEY.left + KEY.left);
      await s.chord([KEY.ctrl], 'c');
      await sleep(800);
      await s.exec(RAF_START);
      await sleep(2000);
      const marquee = await s.exec(RAF_STOP);
      check(marquee.grid === 0, `the copy marquee should not repaint while it is shown (${JSON.stringify(marquee)})`);
      await u.shot('07-sheet-marquee');
      await s.keys(KEY.escape);
    }

    const errs = (await u.errors()).filter((e) => !/ResizeObserver loop/.test(e));
    check(errs.length === 0, `console errors: ${errs.join(' | ')}`);
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('zz-failure').catch(() => undefined);
  } finally {
    await endSession(s);
  }
  return problems;
}
