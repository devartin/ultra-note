// Performance on the real desktop app with realistic data (1.0 brief §5; 3c perf M7 + M8). Seeds through IPC:
//   20,000 Money transactions, 5,000 pages of 12 paragraphs, a 10,000-row habit log, 2,000 tasks and a 10,000-row
//   table; then relaunches and measures, on a plain workspace and on a password-protected one:
//   - window visible (`emp:app:ready`, measured from the process start)               ≤ 1 s
//   - Home interactive (`emp:route-ready` of Home, from the process start)             ≤ 1.5 s  (plain)
//     encrypted: unlock (Enter in the password field) → Home interactive, the
//     password check (Argon2) included                                                 ≤ 1.5 s
//   - database warm query (50 rows) and a window at row 5,000 of 10,000 (IPC)          ≤ 25 ms / ≤ 8 ms
//     and that scroll rendered: the table scrolled to rows 2,500 / 5,000 / 7,500 →
//     those rows painted (median of the three)                                         ≤ 100 ms
//     after each jump, every row on screen shows the row Rust has at its position (row elements are reused,
//     r5-perf-scroll) and carries its "Select" checkbox and "Open" button, and an ordinary fast scroll from
//     there (90 frames of 100 px) shows no loading rows on screen (release)            0 frames
//     a fast scrollbar thumb drag (150 and 300 rows a frame) leaves the body without
//     rows (data or placeholders) on no frame after its first (release)                0 frames
//     the keyboard: ArrowDown ×40 then ArrowUp ×40 from the first row keep the active cell between the
//     sticky header and footer, and (no cell active) Tab from the header reaches the first row's checkbox
//     and then its Open button, each visible while focused
//   - Money Overview with 20,000 transactions (route change → `emp:route-ready`, which marks the Overview's
//     primary content on screen with its real numbers: the net worth figure, the side metrics, the budget, recent
//     transactions and upcoming bills; the charts, spending by category and insights follow it, 3d M1):
//       once Home's warm-up finished, a repeat visit, and after an unrelated edit in
//       an ordinary table (first launch)                                                ≤ 300 ms each
//       opened 150 ms after Home settled (scheduled in the page; every launch after the
//       first; medians), while the cold ledger build may still be running: Rust's part,
//       the slowest of the first frame's reads (the ledger, the overview, the net worth
//       series) from its ask to its answer — Home asks them as it shows Money's glance,
//       before the visit, and the app records each as an `emp:read` user-timing entry   ≤ 300 ms
//       and the screen settled                                                          ≤ 300 ms
//       and each of those reads goes to Rust once in the launch, by Home or else by the visit (no duplicate reads,
//       brief M1: every request the page sends on the IPC transport, from the app's start until a second after the
//       visit settled)
//       The first frame's reads come from Rust's stored first-frame views when Money's data has not changed since
//       they were stored; the last launch follows a Money edit made with Money closed, so its visit cannot use them
//       and meets the cold ledger build (started at Home's first render) instead: it is in the medians and
//       checked on its own                                                              ≤ 300 ms
//   - the cold ledger build (the app log's `money ledger built … total_ms`, the build
//     Rust starts at Home's first render; launches after the first, median)           ≤ 300 ms
//   - the ledger after one transaction edit (updated in place)                         ≤ 80 ms
//   - Tasks and Habits, first visit after a launch (route change → `emp:route-ready`) with
//     2,000 tasks and a 10,000-row habit log (no brief number: a regression guard; paging
//     the whole log again, as Home and Habits once did, takes seconds)                 ≤ 500 ms
//   - idle after a screen settles: no animation frames, ~0 CPU (app and web process), on Home, Money, Calendar,
//     Tasks, a document and the 10,000-row table
// Medians are true medians (the mean of the two middle values for an even count).
//
// Thresholds are the brief's on a release build (`npx vite build`, then `cargo build -p emp-app --release --features
// tauri/custom-protocol`, ULTRANOTE_BIN=…/release/emp-app). E2E_PERF_PROFILE=debug relaxes them for the dev-server
// debug binary (unbundled modules, unoptimised Rust): the spec then checks the same things with looser numbers and
// prints the measurements either way. E2E_PERF_SCALE (default 1) scales the seeded data (0.1 for a quick run).
// E2E_PERF_ENCRYPTED=0 / E2E_PERF_PLAIN=0 skip a part. E2E_PERF_DATA=<dir> keeps the seeded workspaces in
// <dir>/plain and <dir>/enc and reuses them on the next run (seeding takes 5-7 minutes at full scale); without it
// they go to temporary folders that are removed afterwards.
import { mkdirSync, mkdtempSync, rmSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, KEY, sleep } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardEncrypted, onboardPlain, waitBoot, waitHome } from '../lib/flows.mjs';
import { idleWindow } from '../../gates/idle-probe.mjs';

export const name = 'perf';

const PORT = Number(process.env.E2E_PORT || 6200);
const RELEASE = process.env.E2E_PERF_PROFILE !== 'debug';
const SCALE = Number(process.env.E2E_PERF_SCALE || 1);
const ENCRYPTED = process.env.E2E_PERF_ENCRYPTED !== '0';
const PLAIN = process.env.E2E_PERF_PLAIN !== '0';
const LAUNCHES = Number(process.env.E2E_PERF_LAUNCHES || 4);
const DATA = process.env.E2E_PERF_DATA || '';
const N = {
  txns: Math.round(20_000 * SCALE),
  pages: Math.round(5_000 * SCALE),
  habitLog: Math.round(10_000 * SCALE),
  tasks: Math.round(2_000 * SCALE),
  table: Math.round(10_000 * SCALE),
};
/** Brief §5 targets (release) and the debug allowances. Milliseconds; CPU in percent of one core. */
const LIMIT = RELEASE
  ? { window: 1000, home: 1500, unlockHome: 1500, query: 25, scroll: 8, scrollPaint: 100, money: 300, moneyPrompt: 300, ledgerEdit: 80, route: 500, cpuApp: 1, cpuWeb: 2 }
  : { window: 3000, home: 4500, unlockHome: 4500, query: 80, scroll: 40, scrollPaint: 400, money: 1200, moneyPrompt: 1200, ledgerEdit: 300, route: 1500, cpuApp: 2, cpuWeb: 4 };
const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';

/** The median (the mean of the two middle values for an even count); NaN without finite values. */
const med = (xs) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const h = v.length >> 1;
  return v.length % 2 ? v[h] : Math.round(((v[h - 1] + v[h]) / 2) * 10) / 10;
};

/** The app's log file of a data directory (`<XDG_DATA_HOME>/<identifier>/logs/emp.log`). */
function logFile(dataHome) {
  return join(dataHome, 'com.devartin.ultranote', 'logs', 'emp.log');
}

/** Bytes in the log now (lines after this offset belong to the launch that follows). */
function logSize(dataHome) {
  try {
    return statSync(logFile(dataHome)).size;
  } catch {
    return 0;
  }
}

/** `total_ms` of the first full ledger build logged after `offset` (the cold build of this launch), or NaN. */
function coldBuildMs(dataHome, offset) {
  return coldBuild(dataHome, offset).total_ms ?? NaN;
}

/** The numeric fields of the first full ledger build logged after `offset` (`total_ms`, `txn_rows_ms`, `cpu_ms`, …). */
function coldBuild(dataHome, offset) {
  try {
    const text = readFileSync(logFile(dataHome)).subarray(offset).toString('utf8');
    const line = text.split('\n').find((l) => l.includes('money ledger built'));
    return line ? Object.fromEntries([...line.matchAll(/(\w+_ms|txns)=(\d+)/g)].map((m) => [m[1], Number(m[2])])) : {};
  } catch {
    return {};
  }
}

/**
 * Where unlock → Home went (r5-perf-unlock), not a check of its own: Rust's `vault unlocked` log line (the password
 * check, Argon2id at its stored cost; the store open; the app's after-unlock wiring) and the page's marks from the
 * Enter press: `call` is the rest of the unlock call (IPC both ways, the lock screen's own work), `shell` the settings
 * and workspace reads before the shell renders, `homeReads` when Home's first-frame reads (asked ahead while the shell
 * renders) were all answered, from `shell:ready`, and `render` from `shell:ready` to Home's settle.
 */
async function unlockParts(s, dataHome, offset, unlockAt) {
  let rust = {};
  try {
    const text = readFileSync(logFile(dataHome)).subarray(offset).toString('utf8');
    const line = text.split('\n').find((l) => l.includes('vault unlocked'));
    if (line) rust = Object.fromEntries([...line.matchAll(/(\w+_ms)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  } catch {
    /* no log: the page's part only */
  }
  const m = await s.exec(
    `const t0=arguments[0];const at=(n)=>{const e=performance.getEntriesByName('emp:'+n).filter(x=>x.startTime>t0);return e.length?e[0].startTime-t0:null};
     return {enter:at('shell:enter'),ready:at('shell:ready'),reads:at('home:reads'),home:at('route-ready')}`,
    [unlockAt],
  );
  const r = (v) => (Number.isFinite(v) ? Math.round(v) : NaN);
  return {
    argon2: rust.kdf_ms ?? NaN,
    open: rust.open_ms ?? NaN,
    afterUnlock: rust.after_ms ?? NaN,
    call: r(m.enter - (rust.total_ms ?? NaN)),
    shell: r(m.ready - m.enter),
    homeReads: r(m.reads - m.ready),
    render: r(m.home - m.ready),
  };
}

/** Raise WebDriver's script timeout (seeding runs minutes-long loops inside the page). */
async function longScripts(s) {
  await fetch(`http://127.0.0.1:${PORT}/session/${s.id}/timeouts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ script: 1_800_000 }),
  }).catch(() => undefined);
}

/** The emp-app process of a data directory and when it started (unix ms). */
function appStart(dataHome) {
  const bootEpoch = Date.now() - parseFloat(readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1000;
  for (const p of readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try {
      const env = readFileSync(`/proc/${p}/environ`, 'utf8');
      const cmd = readFileSync(`/proc/${p}/cmdline`, 'utf8');
      if (!env.split('\0').includes(`XDG_DATA_HOME=${dataHome}`) || !/emp-app|ultranote/.test(cmd)) continue;
      const st = readFileSync(`/proc/${p}/stat`, 'utf8');
      const f = st.slice(st.lastIndexOf(')') + 2).split(' ');
      return bootEpoch + (Number(f[19]) / 100) * 1000;
    } catch {
      /* not ours */
    }
  }
  return NaN;
}

/** Resident memory of the emp-app process of a data directory in MB (`VmRSS`), or NaN (fix 2C: the allocator A/B). */
function appRssMb(dataHome) {
  for (const p of readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try {
      const env = readFileSync(`/proc/${p}/environ`, 'utf8');
      const cmd = readFileSync(`/proc/${p}/cmdline`, 'utf8');
      if (!env.split('\0').includes(`XDG_DATA_HOME=${dataHome}`) || !/emp-app|ultranote/.test(cmd)) continue;
      const kb = Number((readFileSync(`/proc/${p}/status`, 'utf8').match(/^VmRSS:\s+(\d+)/m) || [])[1]);
      if (Number.isFinite(kb)) return Math.round(kb / 102.4) / 10;
    } catch {
      /* not ours */
    }
  }
  return NaN;
}

/**
 * A desktop session, retried: right after the previous app exits, its WebDriver port or single-instance lock can
 * still be held for a moment ("fetch failed").
 */
async function session(dataHome) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      return await desktopSession({ dataHome, port: PORT, nativePort: PORT + 1 });
    } catch (e) {
      last = e;
      await sleep(2500);
    }
  }
  throw last;
}

/** In-page IPC helpers, prepended to every seeding script. */
const INV = `const inv=(c,req)=>window.__TAURI_INTERNALS__.invoke(c,{req});`;

/** Runs `body` (async JS using `inv`, `N`, `arg`) inside the page and returns its result; throws on errors. */
async function inPage(s, body, arg = null) {
  const r = await s.execAsync(
    `const [N,arg,done]=arguments;(async()=>{${INV}${body}})().then(done,e=>done({err:String(e&&e.message||JSON.stringify(e))}))`,
    [N, arg],
  );
  if (r && r.err) throw new Error(r.err);
  return r;
}

/** Grows a database to `target` rows with `db_rows_duplicate` (≤ 500 per call; O(batch · log N) since 3c perf M6). */
const GROW = `const grow=async(db,target)=>{
  let q=await inv('db_query',{databaseId:db,window:{offset:0,limit:500},reqId:1});
  const t0=performance.now();
  while(q.total<target&&performance.now()-t0<120000){
    const ids=q.rows.map(r=>r.id).slice(0,Math.min(500,target-q.total));
    await inv('db_rows_duplicate',{ids});
    q=await inv('db_query',{databaseId:db,window:{offset:0,limit:500},reqId:2});
  }
  return q.total;
};`;

/** Grows `db` to `target` rows, two minutes per WebDriver call at most. */
async function growAll(s, db, target) {
  let n = 0;
  for (let i = 0; i < 30 && n < target; i++) n = await inPage(s, `${GROW}return await grow(arg,N.target);`.replace('N.target', String(target)), db);
  return n;
}

/**
 * Seeds the workspace through IPC inside the page, in phases (each WebDriver call stays well under Node fetch's
 * 5-minute response timeout, which an encrypted vault's seeding would pass in one call).
 */
async function seed(s, log) {
  await longScripts(s);
  const t0 = Date.now();
  const out = {};
  // ── Money: 48 transactions over two years in varied categories, then 20k
  Object.assign(
    out,
    await inPage(
      s,
      `const ws=(await inv('workspace_list',{}))[0].id;
      const insts=await inv('lifeapp_instances',{workspaceId:ws});
      const money=insts.find(i=>i.appId==='money-hq');const mid=money.instanceId??money.id;
      const L=await inv('finance_ledger',{instanceId:mid});
      const acct=L.accounts[0].id;
      const cats=L.categories.filter(c=>!c.isIncome).map(c=>c.id);
      const shops=['Corner Grocery','Metro Transit','City Power','Bookshop','Cafe Lumen','Pharmacy','Hardware Co','Cinema'];
      for(let i=0;i<48;i++){
        const d=new Date(Date.now()-i*15*86400000).toISOString().slice(0,10);
        await inv('finance_txn_create',{instanceId:mid,date:d,payee:shops[i%shops.length],amount:'-'+(12+i*3.17).toFixed(2),accountId:acct,categoryId:cats[i%cats.length]});
      }
      return {moneyId:mid,txnDb:L.dbs.transactions};`,
    ),
  );
  out.txns = await growAll(s, out.txnDb, N.txns);
  // ── Pages: 12 paragraphs each, 1,000 per call
  for (let from = 0; from < N.pages; from += 1000) {
    await inPage(
      s,
      `const ws=(await inv('workspace_list',{}))[0].id;
      const para=(t,i)=>({type:'blockContainer',attrs:{id:'b'+String(i).padStart(9,'0')},content:[{type:'paragraph',content:[{type:'text',text:t}]}]});
      for(let i=arg;i<Math.min(N.pages,arg+1000);i++){
        const blocks=[];for(let b=0;b<12;b++)blocks.push(para('Paragraph '+b+' of page '+i+': meeting notes about the kitchen remodel, budget review, quarterly planning and travel ideas for the spring.',b));
        await inv('page_create',{workspaceId:ws,parentId:null,kind:'doc',title:'Notes '+i,doc:{type:'doc',attrs:{schemaVersion:1},content:[{type:'blockGroup',content:blocks}]}});
      }
      return null;`,
      from,
    );
  }
  out.pages = N.pages;
  out.docId = await inPage(
    s,
    `const ws=(await inv('workspace_list',{}))[0].id;const tree=await inv('workspace_open',{id:ws});
    const pages=tree.pages||tree.tree||[];const p=pages.find(p=>p.kind==='doc'&&p.title==='Notes 0');return p?p.id:null;`,
  );
  // ── Habit log, tasks and a 10k-row table
  Object.assign(
    out,
    await inPage(
      s,
      `const out={};
      const ws=(await inv('workspace_list',{}))[0].id;
      const insts=await inv('lifeapp_instances',{workspaceId:ws});
      const habits=insts.find(i=>i.appId==='habits'), tasks=insts.find(i=>i.appId==='life-os');
      const tree=await inv('workspace_open',{id:ws});
      const pages=tree.pages||tree.tree||[];
      const roleDb=async(instId,role)=>{for(const p of pages.filter(p=>p.kind==='database'&&p.appInstanceId===instId)){const sc=await inv('db_get_schema',{id:p.id});if(sc.database.roles&&sc.database.roles[role])return sc}return null};
      const logSc=habits&&await roleDb(habits.instanceId??habits.id,'log.date');
      if(logSc){
        const dp=logSc.database.roles['log.date'];
        for(let i=0;i<30;i++)await inv('db_row_create',{databaseId:logSc.database.id,values:{[dp]:{t:'date',v:{start:new Date(Date.now()-(i+1)*86400000).toISOString().slice(0,10),time:false}}}});
        out.logDb=logSc.database.id;
      }
      const taskSc=tasks&&await roleDb(tasks.instanceId??tasks.id,'task.status');
      if(taskSc){
        const tp=taskSc.database.primaryPropId;
        for(let i=0;i<20;i++)await inv('db_row_create',{databaseId:taskSc.database.id,values:{[tp]:{t:'text',v:[{text:'Seeded task '+i+' with a realistic title'}]}}});
        out.taskDb=taskSc.database.id;
        out.tasksId=tasks.instanceId??tasks.id;
      }
      const big=await inv('db_create',{workspaceId:ws,parentId:null,title:'Big table',inline:false,properties:[{name:'Amount',type:'number'},{name:'Due',type:'date'},{name:'Notes',type:'text'}]});
      const P=big.schema.properties, title=big.schema.database.primaryPropId;
      const amt=P.find(p=>p.name==='Amount').id, due=P.find(p=>p.name==='Due').id, notes=P.find(p=>p.name==='Notes').id;
      for(let i=0;i<20;i++)await inv('db_row_create',{databaseId:big.page.id,values:{[title]:{t:'text',v:[{text:'Row '+i}]},[amt]:{t:'number',v:i*7.5},[due]:{t:'date',v:{start:'2026-0'+(1+i%9)+'-1'+(i%9),time:false}},[notes]:{t:'text',v:[{text:'Some notes about this row that make the payload realistic'}]}}});
      out.tableId=big.page.id;
      return out;`,
    ),
  );
  if (out.logDb) out.habitLog = await growAll(s, out.logDb, N.habitLog);
  if (out.taskDb) out.tasks = await growAll(s, out.taskDb, N.tasks);
  out.table = await growAll(s, out.tableId, N.table);
  log(`seeded in ${Math.round((Date.now() - t0) / 1000)} s: ${JSON.stringify(out)}`);
  return out;
}

/** Marks of the current document, relative to the process start. */
async function marks(s, dataHome) {
  const start = appStart(dataHome);
  // Home's `emp:route-ready` follows its settle by a frame or two.
  for (let i = 0; i < 50; i++) {
    if (await s.exec(`return performance.getEntriesByName('emp:route-ready').length>0`).catch(() => false)) break;
    await sleep(100);
  }
  const m = await s.exec(
    `const m={};for(const e of performance.getEntriesByType('mark')){if(e.name.startsWith('emp:')&&!(e.name.slice(4) in m))m[e.name.slice(4)]=e.startTime}return {origin:performance.timeOrigin,m}`,
  );
  const rel = (k) => (m.m[k] === undefined ? NaN : Math.round(m.origin + m.m[k] - start));
  return { window: rel('app:ready'), home: rel('route-ready'), originFromStart: Math.round(m.origin - start) };
}

/** Times IPC from the page: the median of `n` calls after `warm` unmeasured ones. */
async function timeIpc(s, cmd, req, n = 7, warm = 1) {
  return s.execAsync(
    `const [cmd,req,n,warm,done]=arguments;(async()=>{${INV}
      for(let i=0;i<warm;i++)await inv(cmd,req);
      const t=[];for(let i=0;i<n;i++){const a=performance.now();await inv(cmd,req);t.push(performance.now()-a)}
      t.sort((x,y)=>x-y);return Math.round(t[Math.floor((t.length-1)/2)]*10)/10;
    })().then(done,e=>done(NaN))`,
    [cmd, req, n, warm],
  );
}

/**
 * One Money edit (a transaction's amount, so account balances and the budget move and app upkeep writes its
 * calculated columns) → the `db:changed` events that follow within 2 s: how many, and in how many waves (bursts more
 * than 50 ms apart). 3c perf M3: a Money edit sent 27 events in 3 waves.
 */
async function editEvents(s, moneyId) {
  return s.execAsync(
    `const [mid,done]=arguments;(async()=>{${INV}
      const T=window.__TAURI_INTERNALS__;const seen=[];
      const cb=T.transformCallback((e)=>seen.push({at:performance.now(),db:e.payload.databaseId,dep:!!e.payload.dependent}));
      const id=await T.invoke('plugin:event|listen',{event:'db:changed',target:{kind:'Any'},handler:cb});
      const L=await inv('finance_ledger',{instanceId:mid});
      const t=L.recent.find(x=>!x.splits||!x.splits.length);
      const t0=performance.now();
      await inv('finance_txns_update',{instanceId:mid,updates:[{id:t.id,amount:(Number(t.amount)-1.25).toFixed(2)}]});
      const edit=performance.now()-t0;
      // The next ledger load, straight after the edit (before the screens' debounced refetch): updated in place.
      const t1=performance.now();await inv('finance_ledger',{instanceId:mid});const ledgerAfterEdit=Math.round(performance.now()-t1);
      await new Promise(r=>setTimeout(r,2000));
      await T.invoke('plugin:event|unlisten',{event:'db:changed',eventId:id}).catch(()=>{});
      let waves=0,last=-1e9;for(const e of seen){if(e.at-last>50)waves++;last=e.at}
      return {events:seen.length,dependent:seen.filter(e=>e.dep).length,waves,editMs:Math.round(edit),ledgerAfterEdit,lastAt:seen.length?Math.round(seen[seen.length-1].at-t0):null};
    })().then(done,e=>done({err:String(e&&e.message||e)}))`,
    [moneyId],
  );
}

/**
 * Route change to `hash` → the moment that route settled (ms): `emp:route-ready`'s `detail.at`, the first frame from
 * which it stayed idle (src/app/routeReady.ts: measure settle from there, not from the event, which follows after a
 * 100 ms quiet check and two frames).
 */
async function routeTime(s, hash) {
  return s.execAsync(
    `const [hash,done]=arguments;const t0=performance.now();
     const on=(e)=>{window.removeEventListener('emp:route-ready',on);const at=e.detail&&typeof e.detail.at==='number'?e.detail.at:performance.now();done(Math.round(at-t0))};
     window.addEventListener('emp:route-ready',on);setTimeout(()=>done(NaN),15000);location.hash=hash;`,
    [hash],
  );
}

/**
 * From now until the page unloads: every command the page sends to Rust on the IPC transport (`window.__empIpc.sent`,
 * `[time, command]`) and every `db:changed` it receives (`.events`, `[time, database, dependent]`). Installed as the
 * app starts, before Home asks anything, so that `promptVisit` counts each read once however late its request leaves
 * the page. Installed once per page (a second call keeps the first record).
 */
async function watchIpc(s) {
  return s.exec(`if(window.__empIpc)return true;const w={at:performance.now(),sent:[],events:[]};window.__empIpc=w;
    const of=window.fetch;window.fetch=function(x){const c=decodeURIComponent(String(x&&x.url||x).split('?')[0].split('/').pop()||'');if(c&&!/^plugin:/.test(c))w.sent.push([performance.now(),c]);return of.apply(this,arguments)};
    const I=window.__TAURI_INTERNALS__;
    if(I&&I.invoke&&I.transformCallback)Promise.resolve(I.invoke('plugin:event|listen',{event:'db:changed',target:{kind:'Any'},handler:I.transformCallback(e=>{const p=e&&e.payload||{};w.events.push([performance.now(),p.databaseId,!!p.dependent])})})).catch(()=>undefined);
    return true`);
}

/** The reads of the Overview's first frame (their `emp:read` keys): the ledger, the month's overview, net worth. */
const FIRST_FRAME_READS = ['finance_ledger', 'finance_overview', 'finance_networth_series'];

/**
 * Money opened `after` ms after Home settled (its `emp:route-ready`, the first one after `since`), scheduled in the
 * page so that WebDriver round trips do not add to the delay, then timed like `routeTime`. Rust's part is read from
 * the app's `emp:read` entries (each prefetched read, from its ask to its answer): Home asks the first frame's reads
 * as it shows Money's glance, before the visit, so a hook installed at the route change sees none of them.
 * `readMs`: the slowest of them; `readsAt`: when the last was answered, from the route change (negative: before it);
 * `reads`: how many of the three were found (each is asked once per launch, by Home or else by the visit).
 * `promptAfter` is the delay that really passed (Home's `emp:route-ready` event fires 100–200 ms after the moment it
 * marks, so the visit often follows the event at once). Rust starts the cold ledger build at Home's first render, so
 * the reads and the visit may meet that build under way.
 * `askedAgain`: first-frame reads sent to Rust more than once in the launch (brief M1: no duplicate reads), counted on
 * the record `watchIpc` keeps from the app's start until a second after route-ready. Each is sent once, by Home's
 * warm-up or else by the visit, however late its request leaves the page: a warm-up read asked before the route change
 * can be sent after it while the page is busy (fix1 r4: counting from the route change took that for the visit asking
 * again). Without that record, or with one started after a first-frame read was asked, it falls back to the stricter
 * view from the route change: any of those reads the visit sent although Home had asked it, or sent twice.
 * `ipc`: every command the visit sent, so a transport the hook cannot see is noticed rather than read as 0.
 * `events`: the `db:changed` events of the launch until then (times from the route change; `D`: dependent), which tell
 * a read asked again because Money's data changed from a duplicate.
 */
async function promptVisit(s, hash, after, since) {
  return s.execAsync(
    `const [hash,after,since,firstFrame,done]=arguments;let started=false;
     const visit=(homeAt)=>{const t0=performance.now();const promptAfter=Math.round(t0-homeAt);
       const w=window.__empIpc;const of=w?null:window.fetch;const own=[];
       if(of)window.fetch=function(x){const c=decodeURIComponent(String(x&&x.url||x).split('?')[0].split('/').pop()||'');if(c&&!/^plugin:/.test(c))own.push([performance.now(),c]);return of.apply(this,arguments)};
       let ended=false;
       const end=(ms)=>{if(ended)return;ended=true;
         const reads=performance.getEntriesByName('emp:read').filter(e=>e.startTime>since&&firstFrame.some(c=>String(e.detail&&e.detail.key||'').startsWith(c+':')));
         const readMs=reads.length?Math.round(Math.max(...reads.map(e=>e.duration))):NaN;
         const readsAt=reads.length?Math.round(Math.max(...reads.map(e=>e.startTime+e.duration))-t0):NaN;
         const primed=new Set(reads.map(e=>String(e.detail.key).split(':')[0]));
         setTimeout(()=>{if(of)window.fetch=of;const t1=performance.now();
           const sent=(w?w.sent:own).filter(x=>x[0]>since&&x[0]<=t1);const visitSent=sent.filter(x=>x[0]>=t0);
           let askedAgain;
           if(w&&w.at<=Math.min(t0,...reads.map(e=>e.startTime)))
             askedAgain=firstFrame.map(c=>[c,sent.filter(x=>x[1]===c).map(x=>Math.round(x[0]-t0))]).filter(x=>x[1].length>1).map(x=>x[0]+' sent '+x[1].length+' times (at '+x[1].join(', ')+' ms from the route change)');
           else{const asked=visitSent.map(x=>x[1]).filter(c=>firstFrame.includes(c));askedAgain=asked.filter((c,i)=>primed.has(c)||asked.indexOf(c)!==i)}
           const events=w?w.events.filter(x=>x[0]>since&&x[0]<=t1).map(x=>Math.round(x[0]-t0)+(x[2]?'D':'')):[];
           done({ms,promptAfter,readMs,readsAt,reads:primed.size,askedAgain,ipc:visitSent.length,events})},1000)};
       const on=(e)=>{if(e.detail&&e.detail.route==='home')return;window.removeEventListener('emp:route-ready',on);const at=e.detail&&typeof e.detail.at==='number'?e.detail.at:performance.now();end(Math.round(at-t0))};
       window.addEventListener('emp:route-ready',on);setTimeout(()=>end(NaN),15000);location.hash=hash};
     const start=(homeAt)=>{if(started)return;started=true;setTimeout(()=>visit(homeAt),Math.max(0,homeAt+after-performance.now()))};
     const home=performance.getEntriesByName('emp:route-ready').find(e=>e.startTime>since&&(!e.detail||e.detail.route==='home'));
     if(home)start(home.startTime);
     else{const on=(e)=>{if(e.detail&&e.detail.route!=='home')return;window.removeEventListener('emp:route-ready',on);start(e.detail&&typeof e.detail.at==='number'?e.detail.at:performance.now())};window.addEventListener('emp:route-ready',on)}
     setTimeout(()=>{if(!started)done({ms:NaN,promptAfter:NaN,readMs:NaN,readsAt:NaN,reads:0,err:'Home did not settle'})},60000);`,
    [hash, after, since, FIRST_FRAME_READS],
  );
}

/**
 * The 10,000-row table open, scrolled to its middle, a quarter and three quarters down → the frame on which the rows
 * there are painted with their data (no loading rows left): the window query and the render together, as the person
 * sees it. The median of the three (`ms`). After each jump, after an ordinary scroll from the last one
 * (`wheelScroll`) and after two fast thumb drags (`thumbDrag`, in `drags`), the rows on screen are compared with Rust's
 * (`paintedRows`): `wrong` lists what did not match.
 */
async function scrollPaint(s, tableId) {
  const t = [];
  const wrong = [];
  for (const at of [0.5, 0.25, 0.75]) {
    t.push(await scrollPaintAt(s, at));
    await sleep(400);
    wrong.push(...(await paintedRows(s, tableId)));
  }
  const wheel = await wheelScroll(s);
  await sleep(400);
  wrong.push(...(await paintedRows(s, tableId)));
  const drags = [];
  for (const k of [150, 300]) drags.push(await thumbDrag(s, k));
  await sleep(600);
  wrong.push(...(await paintedRows(s, tableId)));
  const keys = await keyReveal(s);
  return { ms: med(t), wrong, wheelLoading: wheel.loading, drags, keys: keys.bad, keyAt: keys.at };
}

/**
 * The keyboard in the table: from the first row's title, ArrowDown 40 times, then ArrowUp 40 times; each time the
 * active cell must sit inside the scroller between its sticky header and its sticky footer (before the fix the row
 * ArrowDown reached stayed one row under the footer). Then Tab from the header must reach the first row's checkbox and
 * its Open button, each visible while focused. Returns what went wrong (`bad`) and where the active
 * cell ended each time (`at`: its gap to the footer after ArrowDown, to the header after ArrowUp, in px).
 */
async function keyReveal(s) {
  await scrollPaintAt(s, 0);
  await sleep(600);
  const where = () =>
    s.exec(
      `const sc=document.querySelector('.edb-table-scroll');const a=sc&&sc.querySelector('[data-active]');if(!a)return null;
       const b=a.getBoundingClientRect();const head=sc.querySelector('.edb-thead').getBoundingClientRect().bottom;
       const foot=sc.querySelector('.edb-tfoot');const end=foot?foot.getBoundingClientRect().top:sc.getBoundingClientRect().bottom;
       return {row:Number(a.closest('[data-index]')?.dataset.index),under:Math.round(head-b.top),past:Math.round(b.bottom-end)}`,
    );
  const bad = [];
  const at = [];
  try {
    await s.click(await s.find('.edb-table-scroll .edb-tr[data-index="0"] [data-col="0"]'));
    await sleep(200);
    for (const [key, want] of [[KEY.down, 40], [KEY.up, 0]]) {
      await s.keys(key.repeat(40));
      await sleep(400);
      const w = await where();
      if (w) at.push(want ? -w.past : -w.under);
      if (!w) bad.push('no active cell after the arrow keys');
      else if (w.row !== want || w.under > 1 || w.past > 1)
        bad.push(`after ${want ? 'ArrowDown' : 'ArrowUp'} ×40 the active cell is on row ${w.row} (want ${want}), ${w.under > 1 ? `${w.under} px under the header` : w.past > 1 ? `${w.past} px past the footer` : 'in sight'}`);
    }
    // Tab reaches the first row's checkbox and then its Open button (after the header's last control), and each shows
    // while it holds the keyboard focus (review of r5-perf-scroll: they were mounted on hover only). With a cell
    // active, Tab moves between cells as in a spreadsheet; Escape lets go of the cell and Tab moves focus again.
    await s.keys(KEY.escape);
    await sleep(200);
    const ok = await s.exec(
      `if(document.querySelector('.edb-table-scroll [data-active]'))return 'a cell is still active after Escape';
       const b=document.querySelector('.edb-table-scroll .edb-th-add');if(!b)return 'no Add a property button in the header';
       b.focus();return document.activeElement===b?'':'could not focus the header’s Add a property button'`,
    );
    if (ok) bad.push(`before Tab: ${ok}`);
    else
      for (const [sel, name] of [['.edb-rowcheck', 'checkbox'], ['.edb-open', 'Open button']]) {
        await s.keys(KEY.tab);
        await sleep(300);
        const f = await s.exec(
          `const a=document.activeElement;const r=a&&a.closest('.edb-tr');const c=a&&a.closest(arguments[0]);
           return {row:r?Number(r.dataset.index):null,in:!!c,label:a?(a.getAttribute('aria-label')||a.textContent||'').trim():'',opacity:c?Number(getComputedStyle(c).opacity):null}`,
          [sel],
        );
        if (f.row !== 0 || !f.in) bad.push(`Tab went to "${f.label}" on row ${f.row}, not the first row’s ${name}`);
        else if (f.opacity < 1) bad.push(`the first row’s ${name} holds the keyboard focus but shows at opacity ${f.opacity}`);
      }
  } catch (e) {
    bad.push(`could not drive the arrow keys: ${e.message}`);
  }
  return { bad, at };
}

/**
 * A scrollbar thumb dragged fast (review of r5-perf-scroll): from the top of the table, `k` rows further on every
 * frame (a jump each frame, as a fast drag lands), for 9,000 rows. Each frame the scroller must show rows under its
 * header, with their data or as placeholders; a frame with none is a blank body (rows held out of view). Only the
 * first frame, a jump from rest, may hold. `frames`: D data, M some loading, L all loading, _ blank.
 */
async function thumbDrag(s, k) {
  await scrollPaintAt(s, 0);
  await sleep(600);
  const frames = await s.execAsync(
    `const [k,done]=arguments;const sc=document.querySelector('.edb-table-scroll');if(!sc){done('');return}
     const box=sc.getBoundingClientRect();const head=sc.querySelector('.edb-thead');const top=head?head.getBoundingClientRect().bottom:box.top;
     const rowH=(sc.querySelector('.edb-tr')||{getBoundingClientRect:()=>({height:36})}).getBoundingClientRect().height||36;
     const F=Math.floor(9000/k);let f=0;const seen=[];
     const step=()=>{
       if(f>0){const on=[...sc.querySelectorAll('.edb-tr')].filter(r=>{const b=r.getBoundingClientRect();return b.bottom>top+1&&b.top<box.bottom-1});
         const data=on.filter(r=>!r.classList.contains('is-loading')).length;seen.push(!on.length?'_':data===on.length?'D':data?'M':'L')}
       if(f===F){done(seen.join(''));return}
       f++;sc.scrollTop=Math.min(sc.scrollHeight-sc.clientHeight,Math.round(rowH*k*f));requestAnimationFrame(step)};
     requestAnimationFrame(step);`,
    [k],
  );
  return { k, frames, blank: (frames.slice(1).match(/_/g) || []).length };
}

/**
 * The rows on screen against Rust: each row element inside the scroller must carry the id (`data-row`) and the title
 * of the row `db_query` has at its index, and none may still be loading. A flat table reuses its row elements across
 * jumps (TableView pooled slots, r5-perf-scroll): this is what catches an element left showing another row's content.
 * Returns up to five mismatches.
 */
async function paintedRows(s, tableId) {
  const r = await inPage(
    s,
    `const sc=document.querySelector('.edb-table-scroll');if(!sc)return {bad:['no table on screen']};
     const box=sc.getBoundingClientRect();
     const onScreen=[...sc.querySelectorAll('.edb-tr')].filter(r=>{const b=r.getBoundingClientRect();return b.bottom>box.top&&b.top<box.bottom});
     const bad=onScreen.filter(r=>r.classList.contains('is-loading')).map(()=>'a row on screen is still loading');
     const rows=onScreen.filter(r=>r.dataset.index!==undefined);
     if(!rows.length)return {bad:['no rows on screen']};
     const idx=rows.map(r=>Number(r.dataset.index));const lo=Math.min(...idx),hi=Math.max(...idx);
     const sch=await inv('db_get_schema',{id:arg});const tp=sch.database.primaryPropId;
     const q=await inv('db_query',{databaseId:arg,viewId:sch.views[0].id,window:{offset:lo,limit:hi-lo+1},reqId:41});
     for(const r of rows){
       const i=Number(r.dataset.index);const w=q.rows[i-lo];
       const want=w?((w.values[tp]&&w.values[tp].v)||[]).map(x=>x.text||'').join('')||'Untitled':null;
       const got=(r.querySelector('.edb-title-text')||{}).textContent||'';
       if(!w||r.dataset.row!==w.id||got!==want)bad.push('row '+i+' shows '+(r.dataset.row||'?')+' "'+got+'", Rust has '+(w?w.id+' "'+want+'"':'none'));
       const box=r.querySelector('.edb-rowcheck [role=checkbox]');
       if(!box||!/^Select /.test(box.getAttribute('aria-label')||'')||!r.querySelector('.edb-open-btn'))bad.push('row '+i+' has no "Select" checkbox or "Open" button (screen readers and Tab must find them on every row)');
     }
     return {bad:bad.slice(0,5)};`,
    tableId,
  ).catch((e) => ({ bad: [`could not compare the rows on screen: ${e.message}`] }));
  return r.bad;
}

/**
 * Ordinary scrolling from where the jumps left the table (r5-perf-scroll): 90 frames of 100 px each, a fast flick of
 * the wheel through about three pages of rows, counting the frames on which a row inside the scroller showed as
 * loading. The neighbouring pages the table asks for ahead must keep up with it.
 */
async function wheelScroll(s) {
  return s.execAsync(
    `const [done]=arguments;const sc=document.querySelector('.edb-table-scroll');if(!sc){done({loading:NaN});return}
     const box=sc.getBoundingClientRect();let k=0,loading=0;
     const seen=()=>[...sc.querySelectorAll('.edb-tr.is-loading')].some(r=>{const b=r.getBoundingClientRect();return b.bottom>box.top&&b.top<box.bottom});
     const step=()=>{if(k>0&&seen())loading++;if(k===90){done({loading});return}k++;sc.scrollTop+=100;requestAnimationFrame(step)};
     requestAnimationFrame(step);`,
  );
}

async function scrollPaintAt(s, at) {
  return s.execAsync(
    `const [at,done]=arguments;
     const sc=document.querySelector('.edb-table-scroll');
     if(!sc){done(NaN);return}
     const t0=performance.now();
     sc.scrollTop=Math.floor((sc.scrollHeight-sc.clientHeight)*at);
     const target=Math.floor(Number(document.querySelector('[role=grid]').getAttribute('aria-rowcount'))*at);
     const ok=()=>{const rows=[...sc.querySelectorAll('.edb-tr[data-index]')];
       return rows.length>0&&!sc.querySelector('.edb-tr.is-loading')&&rows.some(r=>Math.abs(Number(r.dataset.index)-target)<200)};
     const tick=()=>{if(ok()){requestAnimationFrame(()=>done(Math.round(performance.now()-t0)));return}
       if(performance.now()-t0>5000){done(NaN);return}requestAnimationFrame(tick)};
     requestAnimationFrame(tick);`,
    [at],
  );
}

/** Opens `hash` and waits until it settled (route-ready); returns the settle time. */
async function open(s, hash) {
  const ms = await routeTime(s, hash);
  await sleep(200);
  return ms;
}

/** Idle on one screen: no animation frames and ~0 CPU once it settled. */
async function idleOn(s, dataHome, hash, settleMs = 2500) {
  if (hash) await open(s, hash);
  const r = await idleWindow(s, { ms: 5000, settleMs, dataHome });
  return {
    raf: r.raf,
    cpu: Object.fromEntries(r.cpu.map((c) => [c.name, c.pct])),
    subSecondTimers: r.subSecondTimers,
    rafSources: r.raf ? r.rafSources : undefined,
  };
}

/** A seeded workspace folder: reused from E2E_PERF_DATA when it was seeded at this scale, else a temporary one. */
function workspaceDir(kind) {
  if (!DATA) return { dir: mkdtempSync(join(tmpdir(), `ultranote-perf-${kind}-`)), seeded: null, keep: false };
  const dir = join(DATA, kind);
  mkdirSync(dir, { recursive: true });
  const marker = join(dir, 'seed.json');
  let seeded = null;
  try {
    const m = JSON.parse(readFileSync(marker, 'utf8'));
    if (m.scale === SCALE) seeded = m.seeded;
  } catch {
    /* not seeded yet */
  }
  // Not seeded at this scale (or cut short): start from an empty folder.
  if (!seeded) for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true });
  return { dir, seeded, keep: true, marker };
}

/** Habits' instance id (looked up: workspaces seeded before it was recorded do not name it). */
async function habitsInstance(s) {
  return inPage(
    s,
    `const ws=(await inv('workspace_list',{}))[0].id;const i=(await inv('lifeapp_instances',{workspaceId:ws})).find(i=>i.appId==='habits'&&!i.detached);return i?(i.instanceId??i.id):null;`,
  ).catch(() => null);
}

/** One edit in the ordinary 10,000-row table (a database outside every app): what Money's next visit must not pay for. */
async function unrelatedEdit(s, tableId) {
  return inPage(
    s,
    `const q=await inv('db_query',{databaseId:arg,window:{offset:0,limit:1},reqId:31});const sc=await inv('db_get_schema',{id:arg});
     const notes=sc.properties.find(p=>p.name==='Notes');
     await inv('db_rows_update',{updates:[{id:q.rows[0].id,values:{[notes.id]:{t:'text',v:[{text:'Edited at '+Date.now()}]}}}]});return true;`,
    tableId,
  );
}

/** Launches with the seeded data and measures; returns the numbers of every launch. */
async function measureLaunches(dataHome, shots, log, { encrypted = false, seeded } = {}) {
  const rows = [];
  const { tableId, moneyId, docId, tasksId } = seeded;
  for (let i = 0; i < LAUNCHES; i++) {
    const logAt = logSize(dataHome);
    const s = await session(dataHome);
    const u = ui(s, { shotsDir: shots, prefix: `${name}-${encrypted ? 'enc' : 'plain'}` });
    try {
      // Every launch after the first opens Money 150 ms after Home settled (scheduled in the page, below), so Home is
      // not waited for over WebDriver first: its timings are read from the page's marks afterwards.
      const prompting = !!moneyId && i > 0;
      // The page's IPC requests from its start (before Home asks anything): the duplicate-read check of that visit.
      if (prompting) await watchIpc(s).catch(() => false);
      await waitBoot(s, u);
      if (prompting) await watchIpc(s).catch(() => false);
      const row = { launch: i };
      let unlockAt = 0;
      if (encrypted) {
        await u.waitText('Enter your password to unlock', 20000);
        const w = await marks(s, dataHome);
        row.window = w.window;
        await u.fill('Password', PASSWORD);
        unlockAt = await s.exec('return performance.now()');
        await s.keys('\uE007');
      }
      let prompt = null;
      if (prompting) {
        // Money opened 150 ms after Home settled, while Rust is still building the cold ledger it started then:
        // the visit pays the rest of that build, the first frame's reads and the render.
        prompt = await promptVisit(s, `#/app/${moneyId}`, 150, unlockAt);
      } else await waitHome(s, 60000);
      if (encrypted) {
        // Home's `emp:route-ready` comes a little after its settle (`waitHome`): wait for the mark. A missing mark is
        // NaN (and fails the check); WebDriver would turn a NaN returned by the page into null, which reads as 0.
        let home = null;
        for (let k = 0; k < 50 && !Number.isFinite(home); k++) {
          home = await s.exec(
            `const e=performance.getEntriesByName('emp:route-ready').filter(x=>x.startTime>arguments[0]);return e.length?e[0].startTime:null`,
            [unlockAt],
          );
          if (!Number.isFinite(home)) await sleep(100);
        }
        row.unlockToHome = Number.isFinite(home) ? Math.round(home - unlockAt) : NaN;
        row.unlockParts = await unlockParts(s, dataHome, logAt, unlockAt).catch(() => ({}));
      } else Object.assign(row, await marks(s, dataHome));
      if (prompting) {
        // How long after Home's settle the visit really started (scheduled in the page: ~150 ms).
        row.promptAfter = prompt.promptAfter;
        row.moneyPrompt = prompt.ms;
        // Rust's part: the slowest of the first frame's reads, from its ask (by Home, at its glance) to its answer;
        // and when the last of them was answered, from the route change (negative: before the visit started).
        row.promptReads = prompt.reads === FIRST_FRAME_READS.length ? prompt.readMs : NaN;
        row.promptReadsAt = prompt.readsAt;
        row.promptAskedAgain = prompt.askedAgain ?? [];
        row.promptIpc = prompt.ipc ?? 0;
        row.promptEvents = prompt.events ?? [];
        if (prompt.err) row.promptErr = prompt.err;
        // The cold build itself, from the app log (Rust's own timing, a wait for another build included).
        await sleep(300);
        row.coldBuild = coldBuildMs(dataHome, logAt);
        // Where it went (Rust's diagnostics): the gate, the transactions' rows, all rows, the ledger, and the building
        // thread's time on a CPU and queued for one (a busy machine shows as queueing).
        row.coldParts = coldBuild(dataHome, logAt);
      }
      if (i === 0) {
        await u.shot('home');
        // Settle long enough for the after-paint work (Money warm-up, editor preload, search index resume) to finish.
        const idle = await idleWindow(s, { ms: 10000, settleMs: 8000, dataHome });
        row.idle = { home: { raf: idle.raf, cpu: Object.fromEntries(idle.cpu.map((c) => [c.name, c.pct])), subSecondTimers: idle.subSecondTimers, rafSources: idle.raf ? idle.rafSources : undefined } };
        // The app's resident memory once Home has sat idle (its after-paint work done).
        row.rssMb = appRssMb(dataHome);
        if (tableId) {
          row.queryWarm = await timeIpc(s, 'db_query', { databaseId: tableId, window: { offset: 0, limit: 50 }, reqId: 9 });
          row.scrollWindow = await timeIpc(s, 'db_query', { databaseId: tableId, window: { offset: Math.floor(N.table / 2), limit: 50 }, reqId: 10 });
        }
        if (moneyId) {
          // Warm: Home settled (its after-paint work done). The first visit after a launch also pays first-render costs.
          row.moneyOverview = await routeTime(s, `#/app/${moneyId}`);
          await u.shot('money');
          await open(s, '#/home');
          await sleep(1500);
          row.moneyOverviewAgain = await routeTime(s, `#/app/${moneyId}`);
          row.overviewIpc = await timeIpc(s, 'finance_overview', { instanceId: moneyId, month: new Date().toISOString().slice(0, 7) }, 5, 1);
          row.ledgerIpc = await timeIpc(s, 'finance_ledger', { instanceId: moneyId }, 5, 1);
          row.idle.money = await idleOn(s, dataHome, null);
          // An edit in an ordinary table, then Money again: its remembered reads and Rust's caches stay valid.
          if (tableId) {
            await open(s, '#/home');
            await unrelatedEdit(s, tableId);
            await sleep(800);
            row.moneyAfterOtherEdit = await routeTime(s, `#/app/${moneyId}`);
          }
          // One Money edit (on both vaults): its db:changed events, and the ledger load right after it.
          row.editEvents = await editEvents(s, moneyId);
          row.ledgerAfterEdit = row.editEvents?.ledgerAfterEdit;
          await open(s, '#/home');
        }
        if (tasksId) {
          row.tasksRoute = await routeTime(s, `#/app/${tasksId}`);
          await sleep(400);
          await open(s, '#/home');
        }
        const habitsId = await habitsInstance(s);
        if (habitsId) {
          row.habitsRoute = await routeTime(s, `#/app/${habitsId}`);
          await sleep(400);
          await open(s, '#/home');
        }
        row.idle.calendar = await idleOn(s, dataHome, '#/calendar');
        if (tasksId) row.idle.tasks = await idleOn(s, dataHome, `#/app/${tasksId}`);
        if (habitsId) row.idle.habits = await idleOn(s, dataHome, `#/app/${habitsId}`);
        if (docId) row.idle.document = await idleOn(s, dataHome, `#/page/${docId}`);
        if (tableId) {
          await open(s, `#/db/${tableId}`);
          const sp = await scrollPaint(s, tableId);
          row.scrollPaint = sp.ms;
          row.scrollRows = sp.wrong;
          row.wheelLoading = sp.wheelLoading;
          row.drags = sp.drags;
          row.keyReveal = sp.keys;
          row.keyAt = sp.keyAt;
          await u.shot('table-scrolled');
          row.idle.table = await idleOn(s, dataHome, null);
        }
      }
      if (moneyId && LAUNCHES > 2 && i === LAUNCHES - 2) {
        // The last launch meets Money data that changed after its first frame was stored (as on a new day, or after
        // an edit with Money closed): its visit cannot use the stored first-frame views and pays the cold ledger
        // build instead (started at Home's first render). An edit on Home, with no Money screen open to refresh them.
        await open(s, '#/home');
        await inPage(
          s,
          `const L=await inv('finance_ledger',{instanceId:arg});const t=L.recent.find(x=>!x.splits||!x.splits.length);
           await inv('finance_txns_update',{instanceId:arg,updates:[{id:t.id,memo:'Changed at '+Date.now()}]});return true;`,
          moneyId,
        );
        // App upkeep settles its calculated columns after the edit.
        await sleep(2000);
        row.changedAfter = true;
      }
      rows.push(row);
      log(JSON.stringify(row));
    } finally {
      await endSession(s);
    }
    await sleep(800);
  }
  return rows;
}

/** The unlock → Home parts (see `unlockParts`), each the median over the launches. */
function unlockSummary(rows) {
  const p = (k) => med(rows.map((r) => r.unlockParts?.[k]));
  return `Argon2 ${p('argon2')} ms, store open ${p('open')} ms + after-unlock ${p('afterUnlock')} ms, rest of the unlock call ${p('call')} ms, settings and workspace ${p('shell')} ms, Home's reads answered ${p('homeReads')} ms and Home settled ${p('render')} ms after the shell's first render began`;
}

export default async function run({ shots }) {
  const failures = [];
  const out = [];
  const log = (l) => {
    out.push(l);
    console.log(`  [perf] ${l}`);
  };
  const check = (cond, msg) => {
    if (!cond) failures.push(msg);
  };
  const report = (label, rows, enc) => {
    const p = (k) => med(rows.map((r) => r[k]));
    const first = rows[0] ?? {};
    const later = rows.slice(1);
    // The launch after the one that changed Money data (see measureLaunches): in the medians, and checked on its own.
    const stale = rows.find((r, k) => k > 0 && rows[k - 1].changedAfter);
    const list = (k) => later.map((r) => r[k]).join('/') || '—';
    log(
      `${label} (${RELEASE ? 'release' : 'debug'} limits, median of ${rows.length}): window ${p('window')} ms, ` +
        (enc ? `unlock→Home ${p('unlockToHome')} ms (${rows.map((r) => r.unlockToHome).join('/')}; parts, median: ${unlockSummary(rows)})` : `Home ${p('home')} ms`) +
        `, warm query ${first.queryWarm} ms, scroll window ${first.scrollWindow} ms (painted ${first.scrollPaint} ms; ordinary scroll: loading rows on ${first.wheelLoading} of 90 frames; thumb drag ${(first.drags ?? []).map((d) => `${d.k} rows/frame ${d.frames}`).join(', ') || '—'}; arrow keys: the active row ${first.keyAt?.length === 2 ? `${first.keyAt[0]} px above the footer after ↓40, ${first.keyAt[1]} px below the header after ↑40` : '—'}), ` +
        `Money Overview right after Home ${p('moneyPrompt')} ms (${list('moneyPrompt')}; opened ${list('promptAfter')} ms after Home settled; its first-frame reads took ${list('promptReads')} ms in Rust, the last answered at ${list('promptReadsAt')} ms from the route change, asked again by the visit ${later.map((r) => r.promptAskedAgain?.length ?? '—').join('/') || '—'} of ${later.map((r) => r.promptIpc ?? '—').join('/') || '—'} calls; cold ledger build ${p('coldBuild')} ms: ${list('coldBuild')}; parts ${later.map((r) => JSON.stringify(r.coldParts ?? {})).join(' ')}), ` +
        `after Home's warm-up ${first.moneyOverview} ms, repeat ${first.moneyOverviewAgain} ms, after an edit elsewhere ${first.moneyAfterOtherEdit} ms ` +
        `(finance_overview ${first.overviewIpc} ms, finance_ledger ${first.ledgerIpc} ms), Tasks ${first.tasksRoute} ms, Habits ${first.habitsRoute} ms, ` +
        `idle ${JSON.stringify(first.idle)}, idle RSS ${first.rssMb} MB` +
        (stale ? `, Money Overview right after Home when its data changed since the last session ${stale.moneyPrompt} ms (reads ${stale.promptReads} ms in Rust, answered at ${stale.promptReadsAt} ms, cold build ${stale.coldBuild} ms)` : '') +
        (first.editEvents ? `, one Money edit → ${JSON.stringify(first.editEvents)}` : '') +
        `, next ledger load ${first.ledgerAfterEdit} ms`,
    );
    if (first.editEvents && !first.editEvents.err) {
      check(first.editEvents.waves <= 1, `${label}: one Money edit sent db:changed in ${first.editEvents.waves} waves (one: the edit with upkeep's calculated columns)`);
      check(first.editEvents.events - first.editEvents.dependent <= 6, `${label}: one Money edit sent ${first.editEvents.events - first.editEvents.dependent} primary db:changed events`);
    }
    check(p('window') <= LIMIT.window, `${label}: window visible after ${p('window')} ms (limit ${LIMIT.window})`);
    if (enc) check(p('unlockToHome') <= LIMIT.unlockHome, `${label}: unlock → Home took ${p('unlockToHome')} ms, the password check included (limit ${LIMIT.unlockHome})`);
    // The medians skip what is not a number: a launch without one is a failure of its own, not a missing sample.
    if (enc) check(rows.every((r) => Number.isFinite(r.unlockToHome)), `${label}: no unlock → Home time in launch ${rows.filter((r) => !Number.isFinite(r.unlockToHome)).map((r) => r.launch).join(', ')}`);
    else check(p('home') <= LIMIT.home, `${label}: Home interactive after ${p('home')} ms (limit ${LIMIT.home})`);
    if (first.queryWarm !== undefined) check(first.queryWarm <= LIMIT.query, `${label}: warm database query ${first.queryWarm} ms (limit ${LIMIT.query})`);
    if (first.scrollWindow !== undefined) check(first.scrollWindow <= LIMIT.scroll, `${label}: scroll window ${first.scrollWindow} ms (limit ${LIMIT.scroll})`);
    if (first.scrollPaint !== undefined) check(first.scrollPaint <= LIMIT.scrollPaint, `${label}: scrolling the ${N.table}-row table to its middle painted after ${first.scrollPaint} ms (limit ${LIMIT.scrollPaint})`);
    if (first.keyReveal) check(!first.keyReveal.length, `${label}: the arrow keys left the active row out of sight in the ${N.table}-row table: ${first.keyReveal.join('; ')}`);
    if (first.scrollRows) check(!first.scrollRows.length, `${label}: after scrolling the ${N.table}-row table, rows on screen do not show the row at their position: ${first.scrollRows.join('; ')}`);
    // Debug builds answer and render several times slower than the brief's release numbers assume: reported there only.
    if (RELEASE && first.wheelLoading !== undefined) check(first.wheelLoading === 0, `${label}: an ordinary fast scroll through the ${N.table}-row table showed loading rows on ${first.wheelLoading} of 90 frames`);
    for (const d of RELEASE ? (first.drags ?? []) : []) check(d.frames.length > 1 && d.blank === 0, `${label}: dragging the scrollbar thumb ${d.k} rows a frame left the table body empty on ${d.blank} of ${d.frames.length} frames after the first (${d.frames})`);
    if (first.moneyOverview !== undefined) {
      check(first.moneyOverview <= LIMIT.money, `${label}: Money Overview ${first.moneyOverview} ms with ${N.txns} transactions after Home's warm-up (limit ${LIMIT.money})`);
      check(first.moneyOverviewAgain <= LIMIT.money, `${label}: Money Overview repeat visit ${first.moneyOverviewAgain} ms (limit ${LIMIT.money})`);
      if (first.moneyAfterOtherEdit !== undefined) check(first.moneyAfterOtherEdit <= LIMIT.money, `${label}: Money Overview after an edit in another table ${first.moneyAfterOtherEdit} ms (limit ${LIMIT.money})`);
      check(Number.isFinite(first.ledgerAfterEdit) && first.ledgerAfterEdit <= LIMIT.ledgerEdit, `${label}: the ledger after one transaction edit took ${first.ledgerAfterEdit} ms (limit ${LIMIT.ledgerEdit})`);
    }
    if (later.some((r) => r.moneyPrompt !== undefined)) {
      // Rust's part right after Home (the first frame's reads, from their ask to their answer, a cold build they
      // waited for included) and the whole visit, its mount and first render included, each get the brief's 300 ms
      // (see the header). A launch without all three reads timed is a failure of its own (NaN), not a missing sample.
      const untimed = later.filter((r) => r.moneyPrompt !== undefined && !Number.isFinite(r.promptReads));
      check(!untimed.length, `${label}: the first frame's reads (${FIRST_FRAME_READS.join(', ')}) were not all timed in launch ${untimed.map((r) => r.launch).join(', ')}`);
      check(p('promptReads') <= LIMIT.money, `${label}: right after Home, the slowest of the Overview's first-frame reads took ${p('promptReads')} ms in Rust (median of ${list('promptReads')}; limit ${LIMIT.money})`);
      check(p('moneyPrompt') <= LIMIT.moneyPrompt, `${label}: Money Overview opened right after Home ${p('moneyPrompt')} ms (median of ${list('moneyPrompt')}; limit ${LIMIT.moneyPrompt})`);
      const unsettled = later.filter((r) => !Number.isFinite(r.moneyPrompt));
      check(!unsettled.length, `${label}: Money Overview right after Home did not settle in launch ${unsettled.map((r) => `${r.launch}${r.promptErr ? ` (${r.promptErr})` : ''}`).join(', ')}`);
      check(p('coldBuild') <= LIMIT.money, `${label}: cold ledger build ${p('coldBuild')} ms (median of ${list('coldBuild')}; limit ${LIMIT.money})`);
      if (stale) check(stale.moneyPrompt <= LIMIT.moneyPrompt, `${label}: Money Overview opened right after Home with data changed since the last session ${stale.moneyPrompt} ms (limit ${LIMIT.moneyPrompt})`);
      // No duplicate reads (brief M1): each first-frame read goes to Rust once per launch, by Home or else by the visit.
      // The launch's db:changed events are named so that a reload after a real change is told from a duplicate.
      const again = later.filter((r) => r.promptAskedAgain?.length);
      check(!again.length, `${label}: right after Home, the visit asked its first-frame reads again: ${again.map((r) => `launch ${r.launch}: ${r.promptAskedAgain.join(', ')} (db:changed until then: ${r.promptEvents?.length ? `${r.promptEvents.slice(0, 12).join(', ')} ms` : 'none'})`).join('; ')}`);
      check(later.some((r) => r.promptIpc > 0), `${label}: the visit's IPC calls could not be seen, so duplicate reads were not checked`);
    }
    if (first.tasksRoute !== undefined) check(first.tasksRoute <= LIMIT.route, `${label}: Tasks opened in ${first.tasksRoute} ms with ${N.tasks} tasks (limit ${LIMIT.route})`);
    if (first.habitsRoute !== undefined) check(first.habitsRoute <= LIMIT.route, `${label}: Habits opened in ${first.habitsRoute} ms with a ${N.habitLog}-row log (limit ${LIMIT.route})`);
    for (const [screen, idle] of Object.entries(first.idle ?? {})) {
      check(idle.raf === 0, `${label}: ${idle.raf} animation frames while ${screen} sat idle ${JSON.stringify(idle.rafSources ?? {})}`);
      for (const [proc, pct] of Object.entries(idle.cpu ?? {})) {
        const lim = /WebKit|WebProcess/i.test(proc) ? LIMIT.cpuWeb : LIMIT.cpuApp;
        check(pct <= lim, `${label}: ${proc} used ${pct}% CPU while ${screen} sat idle (limit ${lim}%)`);
      }
    }
  };

  /** Seeds (or reuses) one workspace, then measures its launches. */
  const runWorkspace = async (kind, encrypted) => {
    const ws = workspaceDir(kind);
    try {
      let seeded = ws.seeded;
      if (!seeded) {
        const s = await session(ws.dir);
        const u = ui(s, { shotsDir: shots, prefix: `${name}-seed-${kind}` });
        try {
          await waitBoot(s, u);
          if (encrypted) await onboardEncrypted(s, u, { name: 'Alex', apps: ['Money', 'Habits'], password: PASSWORD });
          else await onboardPlain(s, u, { name: 'Alex', apps: ['Money', 'Habits'] });
          seeded = await seed(s, log);
          // Let app upkeep finish its passes before the first measured launch.
          await sleep(4000);
        } finally {
          await endSession(s);
        }
        if (ws.keep) writeFileSync(ws.marker, JSON.stringify({ scale: SCALE, seeded }));
      } else {
        log(`${kind}: reusing the workspace seeded in ${ws.dir}`);
      }
      check(seeded.txns >= N.txns, `${kind}: seeded ${seeded.txns} transactions, wanted ${N.txns}`);
      check(seeded.table >= N.table, `${kind}: seeded ${seeded.table} table rows, wanted ${N.table}`);
      const rows = await measureLaunches(ws.dir, shots, log, { encrypted, seeded });
      report(encrypted ? 'encrypted' : 'plain', rows, encrypted);
    } catch (e) {
      failures.push(`${kind}: ${e.message}`);
    } finally {
      if (!ws.keep) rmSync(ws.dir, { recursive: true, force: true });
    }
  };
  if (PLAIN) await runWorkspace('plain', false);
  if (ENCRYPTED) await runWorkspace('enc', true);
  return failures;
}
