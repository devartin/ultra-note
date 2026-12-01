// Performance on the real desktop app with realistic data (1.0 brief §5; 3c perf M7 + M8). Seeds through IPC:
//   20,000 Money transactions, 5,000 pages of 12 paragraphs, a 10,000-row habit log, 2,000 tasks and a 10,000-row
//   table; then relaunches and measures, on a plain workspace and on a password-protected one:
//   - window visible (`emp:app:ready`, measured from the process start)          ≤ 1 s
//   - Home interactive (`emp:route-ready` of Home, from the process start)        ≤ 1.5 s  (plain)
//     encrypted: unlock (Enter in the password field) → Home interactive          ≤ 1.5 s + the password check (KDF)
//   - database warm query (50 rows) and a scroll window at row 5,000 of 10,000    ≤ 25 ms / ≤ 8 ms (from the page)
//   - Money Overview with 20,000 transactions (route change → `emp:route-ready`)  ≤ 300 ms
//   - idle on Home after it settles: no animation frames, ~0 CPU (app and web process)
//
// Thresholds are the brief's on a release build (`npx tauri build --no-bundle`, ULTRANOTE_BIN=target/release/…).
// E2E_PERF_PROFILE=debug relaxes them for the dev-server debug binary (unbundled modules, unoptimised Rust): the spec
// then checks the same things with looser numbers and prints the measurements either way. E2E_PERF_SCALE (default 1)
// scales the seeded data (0.1 for a quick run). E2E_PERF_ENCRYPTED=0 / E2E_PERF_PLAIN=0 skip a part.
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardEncrypted, onboardPlain, waitBoot, waitHome } from '../lib/flows.mjs';
import { idleWindow } from '../../gates/idle-probe.mjs';

export const name = 'perf';

const PORT = Number(process.env.E2E_PORT || 6200);
const RELEASE = process.env.E2E_PERF_PROFILE !== 'debug';
const SCALE = Number(process.env.E2E_PERF_SCALE || 1);
const ENCRYPTED = process.env.E2E_PERF_ENCRYPTED !== '0';
const PLAIN = process.env.E2E_PERF_PLAIN !== '0';
const LAUNCHES = Number(process.env.E2E_PERF_LAUNCHES || 3);
const N = {
  txns: Math.round(20_000 * SCALE),
  pages: Math.round(5_000 * SCALE),
  habitLog: Math.round(10_000 * SCALE),
  tasks: Math.round(2_000 * SCALE),
  table: Math.round(10_000 * SCALE),
};
/** Brief §5 targets (release) and the debug allowances. Milliseconds; CPU in percent of one core. */
const LIMIT = RELEASE
  ? { window: 1000, home: 1500, unlockHome: 1500, query: 25, scroll: 8, money: 300, cpuApp: 1, cpuWeb: 2 }
  : { window: 3000, home: 4500, unlockHome: 4500, query: 80, scroll: 40, money: 1200, cpuApp: 2, cpuWeb: 4 };
const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';

const med = (xs) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : NaN;
};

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
      await new Promise(r=>setTimeout(r,2000));
      await T.invoke('plugin:event|unlisten',{event:'db:changed',eventId:id}).catch(()=>{});
      let waves=0,last=-1e9;for(const e of seen){if(e.at-last>50)waves++;last=e.at}
      return {events:seen.length,dependent:seen.filter(e=>e.dep).length,waves,editMs:Math.round(edit),lastAt:seen.length?Math.round(seen[seen.length-1].at-t0):null};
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

/** Launches with the seeded data and measures; returns the numbers of every launch. */
async function measureLaunches(dataHome, shots, log, { encrypted = false, tableId, moneyId } = {}) {
  const rows = [];
  for (let i = 0; i < LAUNCHES; i++) {
    const s = await session(dataHome);
    const u = ui(s, { shotsDir: shots, prefix: `${name}-${encrypted ? 'enc' : 'plain'}` });
    try {
      await waitBoot(s, u);
      const row = { launch: i };
      if (encrypted) {
        await u.waitText('Enter your password to unlock', 20000);
        const w = await marks(s, dataHome);
        row.window = w.window;
        await u.fill('Password', PASSWORD);
        const t0 = await s.exec('return performance.now()');
        await s.keys('');
        await waitHome(s, 60000);
        const home = await s.exec(
          `const e=performance.getEntriesByName('emp:route-ready').filter(x=>x.startTime>arguments[0]);return e.length?e[0].startTime:performance.now()`,
          [t0],
        );
        row.unlockToHome = Math.round(home - t0);
      } else {
        await waitHome(s, 60000);
        Object.assign(row, await marks(s, dataHome));
      }
      if (i === 0) {
        await u.shot('home');
        // Idle on Home once it settled (the after-paint Money warm-up included in the settle time).
        // Settle long enough for the after-paint work (Money warm-up, editor preload, search index resume) to finish.
        const idle = await idleWindow(s, { ms: 10000, settleMs: 8000, dataHome });
        row.idleRaf = idle.raf;
        row.idleCpu = Object.fromEntries(idle.cpu.map((c) => [c.name, c.pct]));
        row.idleTimers = idle.timers.filter((t) => t.ms < 1000).reduce((n, t) => n + t.n, 0);
        if (tableId) {
          row.queryWarm = await timeIpc(s, 'db_query', { databaseId: tableId, window: { offset: 0, limit: 50 }, reqId: 9 });
          row.scrollWindow = await timeIpc(s, 'db_query', { databaseId: tableId, window: { offset: Math.floor(N.table / 2), limit: 50 }, reqId: 10 });
        }
        if (moneyId) {
          row.moneyOverview = await routeTime(s, `#/app/${moneyId}`);
          await u.shot('money');
          // A repeat visit (Home, then Money again): the first one after a launch also pays first-render costs.
          await routeTime(s, '#/home');
          await sleep(1500);
          row.moneyOverviewAgain = await routeTime(s, `#/app/${moneyId}`);
          row.overviewIpc = await timeIpc(s, 'finance_overview', { instanceId: moneyId, month: new Date().toISOString().slice(0, 7) }, 5, 1);
          if (!encrypted) row.editEvents = await editEvents(s, moneyId);
          // After that edit, what the Money screens' next load pays (the ledger updates in place).
          row.ledgerAfterEdit = await timeIpc(s, 'finance_ledger', { instanceId: moneyId }, 1, 0);
        }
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
    log(
      `${label} (${RELEASE ? 'release' : 'debug'} limits, median of ${rows.length}): window ${p('window')} ms, ` +
        (enc ? `unlock→Home ${p('unlockToHome')} ms` : `Home ${p('home')} ms`) +
        `, warm query ${first.queryWarm} ms, scroll window ${first.scrollWindow} ms, Money Overview ${first.moneyOverview} ms ` +
        `(repeat visit ${first.moneyOverviewAgain} ms) ` +
        `(finance_overview ${first.overviewIpc} ms), idle rAF ${first.idleRaf}, idle CPU ${JSON.stringify(first.idleCpu)}` +
        (first.editEvents ? `, one Money edit → ${JSON.stringify(first.editEvents)}, next ledger load ${first.ledgerAfterEdit} ms` : ''),
    );
    if (first.editEvents && !first.editEvents.err) {
      check(first.editEvents.waves <= 2, `${label}: one Money edit sent db:changed in ${first.editEvents.waves} waves (at most 2: the edit, then upkeep's calculated columns)`);
      check(first.editEvents.events - first.editEvents.dependent <= 6, `${label}: one Money edit sent ${first.editEvents.events - first.editEvents.dependent} primary db:changed events`);
    }
    check(p('window') <= LIMIT.window, `${label}: window visible after ${p('window')} ms (limit ${LIMIT.window})`);
    if (enc) check(p('unlockToHome') <= LIMIT.unlockHome + KDF_ALLOWANCE, `${label}: unlock → Home took ${p('unlockToHome')} ms (limit ${LIMIT.unlockHome} + ${KDF_ALLOWANCE} for the password check)`);
    else check(p('home') <= LIMIT.home, `${label}: Home interactive after ${p('home')} ms (limit ${LIMIT.home})`);
    if (first.queryWarm !== undefined) check(first.queryWarm <= LIMIT.query, `${label}: warm database query ${first.queryWarm} ms (limit ${LIMIT.query})`);
    if (first.scrollWindow !== undefined) check(first.scrollWindow <= LIMIT.scroll, `${label}: scroll window ${first.scrollWindow} ms (limit ${LIMIT.scroll})`);
    if (first.moneyOverview !== undefined) check(first.moneyOverview <= LIMIT.money, `${label}: Money Overview ${first.moneyOverview} ms with ${N.txns} transactions (limit ${LIMIT.money})`);
    check(first.idleRaf === 0, `${label}: ${first.idleRaf} animation frames while Home sat idle`);
    for (const [proc, pct] of Object.entries(first.idleCpu ?? {})) {
      const lim = /WebKit|WebProcess/i.test(proc) ? LIMIT.cpuWeb : LIMIT.cpuApp;
      check(pct <= lim, `${label}: ${proc} used ${pct}% CPU while Home sat idle (limit ${lim}%)`);
    }
  };
  // Argon2 with the calibrated parameters is part of an unlock, not of Home's work.
  const KDF_ALLOWANCE = Number(process.env.E2E_PERF_KDF_MS || 1500);

  // ── Plain workspace
  const plainHome = PLAIN ? mkdtempSync(join(tmpdir(), 'ultranote-perf-')) : '';
  if (PLAIN) try {
    let seeded;
    {
      const s = await session(plainHome);
      const u = ui(s, { shotsDir: shots, prefix: `${name}-seed` });
      try {
        await waitBoot(s, u);
        await onboardPlain(s, u, { name: 'Alex', apps: ['Money', 'Habits'] });
        seeded = await seed(s, log);
        // Let app upkeep finish its passes before the first measured launch.
        await sleep(4000);
      } finally {
        await endSession(s);
      }
    }
    check(seeded.txns >= N.txns, `seeded ${seeded.txns} transactions, wanted ${N.txns}`);
    check(seeded.table >= N.table, `seeded ${seeded.table} table rows, wanted ${N.table}`);
    const rows = await measureLaunches(plainHome, shots, log, { tableId: seeded.tableId, moneyId: seeded.moneyId });
    report('plain', rows, false);
  } catch (e) {
    failures.push(`plain: ${e.message}`);
  } finally {
    rmSync(plainHome, { recursive: true, force: true });
  }

  // ── Password-protected workspace
  if (ENCRYPTED) {
    const encHome = mkdtempSync(join(tmpdir(), 'ultranote-perf-enc-'));
    try {
      let seeded;
      {
        const s = await session(encHome);
        const u = ui(s, { shotsDir: shots, prefix: `${name}-seed-enc` });
        try {
          await waitBoot(s, u);
          await onboardEncrypted(s, u, { name: 'Alex', apps: ['Money', 'Habits'], password: PASSWORD });
          seeded = await seed(s, log);
          await sleep(4000);
        } finally {
          await endSession(s);
        }
      }
      const rows = await measureLaunches(encHome, shots, log, { encrypted: true, tableId: seeded.tableId, moneyId: seeded.moneyId });
      report('encrypted', rows, true);
    } catch (e) {
      failures.push(`encrypted: ${e.message}`);
    } finally {
      rmSync(encHome, { recursive: true, force: true });
    }
  }
  return failures;
}
