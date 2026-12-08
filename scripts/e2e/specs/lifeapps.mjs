// Tasks and Habits on the real desktop app (1.0 lane lifeapps: P0-3, P0-2, M1, M9, P1-4, MOT-06/02/12, VIS-05/06/07).
//
//   - The app runs in America/Los_Angeles (E2E_TZ), so the Settings time zone is behind UTC.
//   - Tasks quick add: "Call the bank" lands in the Inbox at the top (toast, row, header count from Rust's
//     lifeos_today) and fades in (data-fresh), while rows from the first load or a refresh never do; a dated task
//     ("… tomorrow 3pm") lands in Scheduled showing "Tomorrow · 3:00 PM", one four days out at 4pm shows its day and
//     "· 4:00 PM" (day and time kept apart, minutes always); "Settle rent today 11pm" (07:00 UTC tomorrow) is due
//     today on the row, in the header and in lifeos_today; "#<list>" files a task in that list (lifeos_lists).
//   - Completing a task: the tick and strike show first (the row stays ~340 ms), then the row leaves; "Task
//     completed · Undo" brings it back to the Inbox (the row fades in) and Rust agrees (status inbox). Clicking the
//     struck row again ("oops") keeps it in its list, takes the toast away and leaves Rust's status as it was.
//   - "#Plan the move" files a task in a list whose name has spaces (title "Pack books"); "#plan th" offers the
//     name and Tab completes it. Three tasks ticked 120 ms apart each keep their tick, strike and ~340 ms exit.
//   - With the Settings time zone on another day than the computer's (Pacific/Kiritimati or Pacific/Pago_Pago),
//     "… today" is due today there.
//   - Reduced motion, set in Settings › Appearance: the row goes at once and an added row does not fade in.
//   - Review: the 7-day "done by area" figures (each with its number) and today's daily note come from lifeos_today.
//   - Habits: checking in updates "1 of N done today", habits_view's today and streak, and the habit row's streak
//     column (upkeep) agrees with the screen; a double click never errors; the Habits tab starts each card with the
//     round check, has no per-day tooltip roots, shows one tooltip on hover and opens quickly. Right-click logs an
//     amount: the field starts empty (target as placeholder), "3000" saves 3,000. No "Yes or no / target" on the
//     cards; Stats has no Money copy and counts "1 check-in".
//   - 2,000 tasks: the Tasks app is route-ready in < 1 s, renders a virtualised list (a screenful of rows in the DOM)
//     and scrolling to the end never blocks the main thread > 100 ms; lifeos_today answers in < 20 ms warm. With a
//     10,000-row habit log, habits_view answers in < 20 ms warm and its payload is the size it had with one old row.
//     10,000 tasks: the Tasks app still opens in < 1.5 s.
//   - Idle: no requestAnimationFrame callbacks over 3 s on the Tasks app; calls are attributed to their file (a loop
//     in src/features/shell/Sidebar/PageTree.tsx is start-shell's, filed as a cross-lane request).
//
// Port: E2E_PORT (default 5800; the native port is E2E_PORT + 1). Binary: ULTRANOTE_BIN (default the dev-URL build).
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, onboardPlain, waitBoot } from '../lib/flows.mjs';

export const name = 'lifeapps';

const APP = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';

async function ipc(s, cmd, req) {
  return s.execAsync(
    `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:v===undefined?null:v}),e=>done({err:e}))`,
    [cmd, req],
  );
}
async function call(s, cmd, req) {
  const r = await ipc(s, cmd, req);
  if (r.err) throw new Error(`${cmd}: ${r.err.code} ${r.err.message}`);
  return r.ok;
}
/** A command's warm latency (median of 5 after one warm-up) and payload size, timed in the page. */
async function timed(s, cmd, req) {
  return s.execAsync(
    `const [c,r,done]=arguments;(async()=>{const inv=()=>window.__TAURI_INTERNALS__.invoke(c,{req:r});let x=await inv();const t=[];for(let i=0;i<5;i++){const a=performance.now();x=await inv();t.push(performance.now()-a)}t.sort((a,b)=>a-b);return {ms:Math.round(t[2]*10)/10,bytes:JSON.stringify(x).length}})().then(done,e=>done({err:String(e&&e.message||JSON.stringify(e))}))`,
    [cmd, req],
  );
}
async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const today = (s) => s.exec(`const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
const toasts = (s) => s.exec(`return [...document.querySelectorAll('.emp-toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' || ')`);
const rowTitles = (s) => s.exec(`return [...document.querySelectorAll('.lo-vlist .lo-task-text')].map(e=>e.textContent)`);
/** The text and attributes of the task row titled `title` (null when it is not in the DOM). */
const rowInfo = (s, title) =>
  s.exec(
    `const r=[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent===arguments[0]);return r?{text:r.innerText.replace(/\\s+/g,' '),fresh:r.hasAttribute('data-fresh'),done:r.hasAttribute('data-done'),leaving:r.hasAttribute('data-leaving')}:null`,
    [title],
  );
/** Types into the quick add and reports the new row as soon as it shows (with data-fresh then). */
async function quickAdd(s, text, title) {
  const el = await s.find('input[aria-label="Add a task"]');
  await s.click(el);
  await s.clear(el).catch(() => undefined);
  await s.type(el, text);
  await s.exec(
    `window.__seen=null;const t0=performance.now();const poll=()=>{const r=[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent===arguments[0]);if(r){window.__seen={fresh:r.hasAttribute('data-fresh'),index:[...document.querySelectorAll('.lo-vrow')].indexOf(r.closest('.lo-vrow'))};return}if(performance.now()-t0<6000)setTimeout(poll,5)};poll()`,
    [title],
  );
  await s.keys(KEY.enter);
  return waitFor(() => s.exec(`return window.__seen`), 6000, `"${title}" in the list`);
}
/** Settings › Appearance › Reduce motion: `On` or `Match system`. */
async function setMotion(s, u, label) {
  await u.route('#/settings/appearance');
  await waitFor(() => s.exec(`return !!document.querySelector('[aria-label="Reduce motion"]')`), 8000, 'the Reduce motion setting');
  await s.exec(`[...document.querySelectorAll('[aria-label="Reduce motion"] button,[aria-label="Reduce motion"] [role=radio]')].find(e=>e.textContent.trim()===arguments[0])?.click()`, [label]);
  await waitFor(() => s.exec(`return (document.documentElement.getAttribute('data-motion')==='reduced')===arguments[0]`, [label === 'On']), 5000, `Reduce motion ${label}`);
}
const subtitle = (s) => s.exec(`const e=document.querySelector('.la-hero-row .text-secondary');return e?e.textContent.replace(/\\s+/g,' ').trim():''`);

/** Navigate by hash and return the route-ready time (ms) of the new route. */
async function openRoute(s, hash) {
  await s.exec(`window.__rr=[];window.__rrOn||(window.__rrOn=1,addEventListener('emp:route-ready',e=>window.__rr.push(e.detail)));location.hash=arguments[0]`, [hash]);
  const rr = await waitFor(() => s.exec(`return window.__rr.length?window.__rr[0]:null`), 15000, `route-ready of ${hash}`);
  return rr;
}

async function typeInto(s, selector, text, { submit = true } = {}) {
  const el = await s.find(selector);
  await s.click(el);
  await s.clear(el).catch(() => undefined);
  await s.type(el, text);
  if (submit) await s.keys(KEY.enter);
}

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 5800);
  // Behind UTC: a task due "today 11pm" is tomorrow in UTC (the app and first run pick the zone up from TZ).
  const tzBefore = process.env.TZ;
  const zone = process.env.E2E_TZ || 'America/Los_Angeles';
  process.env.TZ = zone;
  const s = await desktopSession({ app: APP, port, nativePort: port + 1 });
  if (tzBefore === undefined) delete process.env.TZ;
  else process.env.TZ = tzBefore;
  const u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  try {
    await fetch(`http://127.0.0.1:${port}/session/${s.id}/timeouts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ script: 300000 }) });
    await waitBoot(s, u);
    await onboardPlain(s, u, { apps: ['Habits'] });
    const ws = (await call(s, 'workspace_list', {}))[0].id;
    const inst = await call(s, 'lifeapp_instances', { workspaceId: ws });
    const lo = inst.find((i) => i.appId === 'life-os')?.id;
    const hb = inst.find((i) => i.appId === 'habits')?.id;
    if (!lo || !hb) return ['Tasks or Habits was not set up by first run'];
    const day = await today(s);

    // ── Tasks: quick add into the Inbox
    const t0 = await call(s, 'lifeos_today', { instanceId: lo, today: day });
    check(t0.tasksDatabaseId, 'lifeos_today: no Tasks database');
    await openRoute(s, `#/app/${lo}`);
    await waitFor(() => s.exec(`return document.activeElement&&document.activeElement.getAttribute('aria-label')==='Add a task'`), 5000, 'focus in the quick add field');
    check(await u.has('Press Enter to add it to your Inbox') || (await u.has('to add it to your Inbox')), 'the quick add hint is missing under the field');
    const tz = (await call(s, 'settings_get', {}))?.vault?.timezone;
    check(tz === zone, `the Settings time zone is ${tz} (want ${zone})`);
    const added = await quickAdd(s, 'Call the bank', 'Call the bank');
    check(added.fresh, `the quick-added row did not fade in (data-fresh): ${JSON.stringify(added)}`);
    check(added.index === 0, `the quick-added task is not at the top of the Inbox: ${JSON.stringify(added)}`);
    // The row appearing in place is the confirmation; a toast on top of it would only repeat it (VIS-13).
    check(!(await toasts(s)).includes('Added to Inbox'), `a toast repeats the quick-added row: ${await toasts(s)}`);
    const t1 = await waitFor(async () => {
      const v = await call(s, 'lifeos_today', { instanceId: lo, today: day });
      return v.open === t0.open + 1 ? v : null;
    }, 5000, 'lifeos_today open + 1');
    check(t1.inbox === t0.inbox + 1, `lifeos_today inbox ${t1.inbox} (want ${t0.inbox + 1})`);
    await waitFor(async () => (await subtitle(s)).includes(`${t1.open} open`), 5000, `header "${t1.open} open"`);
    check(await s.exec(`return !document.querySelector('.lo-field-row button')`), 'the quick add field has a button inside (VIS-06)');

    // A dated task lands in Scheduled, as the hint promises (fix1 walk-plain#7): the chip says so before Enter, the list
    // switches, and its day shows on the row.
    await typeInto(s, 'input[aria-label="Add a task"]', 'Pay the rent tomorrow 3pm', { submit: false });
    await waitFor(async () => s.exec(`return [...document.querySelectorAll('.lo-field-chip')].some(e=>e.textContent.trim()==='Scheduled')`), 3000, 'the "Scheduled" chip while typing a dated task');
    // fix1 r2: the day and the time are kept apart on the chip ("Thu, Dec 3 · 3:00 PM", not "Thu, Dec 3 3 PM").
    const when = await s.exec(`return [...document.querySelectorAll('.lo-field-chip')].map(e=>e.textContent.trim())[0]||''`);
    check(/^\S.* · (3:00 PM|15:00)$/.test(when), `the quick add date chip reads "${when}"`);
    await s.keys(KEY.enter);
    await waitFor(async () => (await rowTitles(s)).includes('Pay the rent'), 5000, '"Pay the rent" in Scheduled');
    check(await s.exec(`return [...document.querySelectorAll('.emp-seg [aria-checked="true"], .emp-seg [data-state="on"], .emp-seg [data-state="checked"]')].some(e=>e.textContent.trim().startsWith('Scheduled'))`), 'the list did not switch to Scheduled for a dated task');
    const rent = await rowInfo(s, 'Pay the rent');
    // fix1 r3: on the row too the day and the time are kept apart, with minutes ("Tomorrow · 3:00 PM"), as on Home.
    check(/Tomorrow · 3:00 PM/.test(rent?.text ?? ''), `the dated task should show "Tomorrow · 3:00 PM": ${rent?.text}`);
    // A day further out reads "Fri, Dec 4 · 4:00 PM", never "Fri, Dec 4 4 PM" (the two numbers run together).
    const later = await s.exec(`const d=new Date();d.setDate(d.getDate()+4);return {words:d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'}),label:d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})}`);
    await typeInto(s, 'input[aria-label="Add a task"]', `Book the vet on ${later.words} at 4pm`);
    await waitFor(async () => (await rowTitles(s)).some((t) => t.startsWith('Book the vet')), 5000, '"Book the vet" in Scheduled');
    const vetTitle = (await rowTitles(s)).find((t) => t.startsWith('Book the vet'));
    const vet = await rowInfo(s, vetTitle);
    check((vet?.text ?? '').includes(`${later.label} · 4:00 PM`) && !/\d 4 PM/.test(vet?.text ?? ''), `a task due ${later.label} at 4 PM should read "${later.label} · 4:00 PM" on its row: ${vet?.text}`);

    // 11 PM today in Los Angeles is tomorrow in UTC: still due today, on the row, in the header and in Rust.
    const tzBase = await call(s, 'lifeos_today', { instanceId: lo, today: day });
    await typeInto(s, 'input[aria-label="Add a task"]', 'Settle rent today 11pm');
    await waitFor(async () => (await rowTitles(s)).includes('Settle rent'), 5000, '"Settle rent" in Scheduled');
    const settle = await rowInfo(s, 'Settle rent');
    check(/Today · 11:00 PM/.test(settle?.text ?? ''), `"today 11pm" should read "Today · 11:00 PM" on its row: ${settle?.text}`);
    const tzAfter = await waitFor(async () => {
      const v = await call(s, 'lifeos_today', { instanceId: lo, today: day });
      return v.open === tzBase.open + 1 ? v : null;
    }, 5000, 'lifeos_today after "today 11pm"');
    check(tzAfter.dueToday === tzBase.dueToday + 1 && tzAfter.overdue === tzBase.overdue, `lifeos_today should count "today 11pm" as due today: ${tzBase.dueToday}/${tzBase.overdue} → ${tzAfter.dueToday}/${tzAfter.overdue}`);
    check(tzAfter.todos.some((t) => t.title === 'Settle rent' && t.due === day && !t.late), `"Settle rent" is not among today's to-dos: ${JSON.stringify(tzAfter.todos.map((t) => [t.title, t.due]))}`);
    await waitFor(async () => (await subtitle(s)).includes(`${tzAfter.dueToday} due today`), 5000, `header "${tzAfter.dueToday} due today"`);

    // Rows that arrive by a refresh (a write made elsewhere) never animate.
    const schemaT = await call(s, 'db_get_schema', { id: t0.tasksDatabaseId });
    const titleProp = schemaT.properties.find((p) => p.role === 'task.title');
    const refreshed = await call(s, 'db_query', { databaseId: t0.tasksDatabaseId, window: { offset: 0, limit: 200 }, reqId: 7 });
    const rentRow = refreshed.rows.find((r) => r.values[titleProp.id]?.v?.[0]?.text === 'Pay the rent');
    await sleep(800);
    await call(s, 'db_rows_update', { updates: [{ id: rentRow.id, values: { [titleProp.id]: { t: 'text', v: [{ text: 'Pay the rent now' }] } } }] });
    await waitFor(async () => (await rowTitles(s)).includes('Pay the rent now'), 5000, 'the refreshed title');
    check(!(await s.exec(`return document.querySelectorAll('.lo-task[data-fresh]').length`)), 'a row that arrived by a refresh has data-fresh');

    // A list from the Lists tab, then "#<list>" files a task in it.
    await u.route(`#/app/${lo}/lists`);
    await waitFor(() => s.exec(`return !!document.querySelector('input[aria-label="New list"]')`), 8000, 'the New list field');
    await typeInto(s, 'input[aria-label="New list"]', 'Garden');
    await waitFor(() => u.has('Garden'), 5000, 'the new list card');
    await u.route(`#/app/${lo}`);
    await waitFor(() => s.exec(`return !!document.querySelector('input[aria-label="Add a task"]')`), 8000, 'the quick add field');
    await s.exec(`[...document.querySelectorAll('.emp-seg button, .emp-seg [role=radio]')].find(e=>e.textContent.trim()==='Inbox')?.click()`);
    const typed = await s.find('input[aria-label="Add a task"]');
    await s.click(typed);
    await s.type(typed, 'Plant tulips #garden');
    await waitFor(() => s.exec(`return /Garden/.test(document.getElementById('lo-quickadd-help')?.textContent||'')`), 5000, 'the "Garden" chip under the field');
    await s.keys(KEY.enter);
    await waitFor(async () => (await rowTitles(s)).includes('Plant tulips'), 5000, '"Plant tulips" in the Inbox');
    const lists = await waitFor(async () => {
      const l = (await call(s, 'lifeos_lists', { instanceId: lo })).find((x) => x.name === 'Garden');
      return l && l.total === 1 ? l : null;
    }, 5000, 'lifeos_lists: Garden has 1 task');
    check(lists.done === 0, `Garden done ${lists.done}`);

    // A list whose name has spaces: "#Plan the move" files the task in it (title "Pack books"), and a "#" being
    // typed offers the list name, Tab completing it.
    await u.route(`#/app/${lo}/lists`);
    await waitFor(() => s.exec(`return !!document.querySelector('input[aria-label="New list"]')`), 8000, 'the New list field');
    await typeInto(s, 'input[aria-label="New list"]', 'Plan the move');
    await waitFor(() => u.has('Plan the move'), 5000, 'the "Plan the move" card');
    await u.route(`#/app/${lo}`);
    await waitFor(() => s.exec(`return !!document.querySelector('input[aria-label="Add a task"]')`), 8000, 'the quick add field');
    await s.exec(`[...document.querySelectorAll('.emp-seg button, .emp-seg [role=radio]')].find(e=>e.textContent.trim()==='Inbox')?.click()`);
    const multi = await s.find('input[aria-label="Add a task"]');
    await s.click(multi);
    await s.type(multi, 'Pack books #Plan the move');
    const multiHelp = await waitFor(() => s.exec(`const t=document.getElementById('lo-quickadd-help')?.textContent||'';return /Pack books/.test(t)&&/Plan the move/.test(t)?t:null`), 5000, 'the "Plan the move" chip under the field').catch(async () => s.exec(`return 'MISSING: '+(document.getElementById('lo-quickadd-help')?.textContent||'')`));
    check(!/MISSING/.test(multiHelp) && !/the move ·/.test(multiHelp), `"#Plan the move" should preview "Pack books · Plan the move": ${multiHelp}`);
    await s.keys(KEY.enter);
    await waitFor(async () => (await rowTitles(s)).includes('Pack books'), 5000, '"Pack books" in the Inbox');
    check(!(await rowTitles(s)).some((t) => /the move/.test(t)), `the title kept part of the list name: ${JSON.stringify(await rowTitles(s))}`);
    await waitFor(async () => {
      const l = (await call(s, 'lifeos_lists', { instanceId: lo })).find((x) => x.name === 'Plan the move');
      return l && l.total === 1 ? l : null;
    }, 5000, 'lifeos_lists: "Plan the move" has 1 task');
    await s.click(multi);
    await s.type(multi, 'Book van #plan th');
    const offer = await waitFor(() => s.exec(`const t=document.getElementById('lo-quickadd-help')?.textContent||'';return /#Plan the move/.test(t)?t:null`), 5000, 'the "#Plan the move" completion').catch(() => null);
    check(!!offer, 'typing "#plan th" does not offer "#Plan the move"');
    await s.keys(KEY.tab);
    const completed = await s.exec(`return document.querySelector('input[aria-label="Add a task"]').value`);
    check(completed === 'Book van #Plan the move ', `Tab should complete the list name: "${completed}"`);
    check(await s.exec(`return document.activeElement?.getAttribute('aria-label')==='Add a task'`), 'Tab moved focus out of the quick add instead of completing');
    await s.keys(KEY.enter);
    await waitFor(async () => (await rowTitles(s)).includes('Book van'), 5000, '"Book van" in the Inbox');
    await waitFor(async () => (await call(s, 'lifeos_lists', { instanceId: lo })).find((x) => x.name === 'Plan the move')?.total === 2, 5000, 'lifeos_lists: "Plan the move" has 2 tasks');
    await u.shot('tasks-added');

    // ── Completing a task: tick + strike first, the row leaves after ~340 ms, Undo brings it back.
    const before = await call(s, 'lifeos_today', { instanceId: lo, today: day });
    const tick = await s.execAsync(
      `const done=arguments[0];const row=[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent==='Call the bank');if(!row)return done({err:'no row'});
       const t0=performance.now();row.querySelector('.lo-check').click();const seen={};
       const poll=()=>{const r=[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent==='Call the bank');const t=Math.round(performance.now()-t0);
         if(r&&r.hasAttribute('data-done')&&seen.done==null)seen.done=t;if(r&&r.hasAttribute('data-leaving')&&seen.leaving==null)seen.leaving=t;if(!r&&seen.gone==null){seen.gone=t;return done(seen)}
         if(t>4000)return done(seen);setTimeout(poll,10)};poll()`,
    );
    check(tick.done != null && tick.done < 100, `the tick did not show at once (${JSON.stringify(tick)})`);
    check(tick.leaving != null && tick.leaving >= 120 && tick.leaving <= 400, `the row should start leaving after the tick and strike (~180 ms): ${JSON.stringify(tick)}`);
    check(tick.gone != null && tick.gone >= 300 && tick.gone <= 1500, `the completed row should stay ~340 ms and then go: ${JSON.stringify(tick)}`);
    const afterTick = await waitFor(async () => {
      const v = await call(s, 'lifeos_today', { instanceId: lo, today: day });
      return v.open === before.open - 1 ? v : null;
    }, 5000, 'lifeos_today open − 1 after completing');
    check(afterTick.byStatus.done === (before.byStatus.done ?? 0) + 1, `byStatus.done ${afterTick.byStatus.done}`);
    check((await toasts(s)).includes('Task completed'), `no "Task completed" toast: ${await toasts(s)}`);
    await u.click('Undo', { within: '.emp-toast' });
    const back = await s.execAsync(
      `const done=arguments[0];const t0=performance.now();const poll=()=>{const r=[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent==='Call the bank');if(r)return done({ms:Math.round(performance.now()-t0),fresh:r.hasAttribute('data-fresh'),doneAttr:r.hasAttribute('data-done')});if(performance.now()-t0>5000)return done(null);setTimeout(poll,10)};poll()`,
    );
    check(back, 'Undo did not bring "Call the bank" back to the Inbox');
    check(back?.fresh, `the row brought back by Undo did not fade in (data-fresh): ${JSON.stringify(back)}`);
    check(back && !back.doneAttr, 'the row brought back by Undo is still ticked');
    await waitFor(async () => (await call(s, 'lifeos_today', { instanceId: lo, today: day })).open === before.open, 5000, 'lifeos_today open restored after Undo');
    await u.shot('tasks-undo');

    // "Oops": a second click on the struck row keeps the task in its list and takes the toast away.
    await quickAdd(s, 'Accidental tick', 'Accidental tick');
    const oopsBase = await waitFor(async () => {
      const v = await call(s, 'lifeos_today', { instanceId: lo, today: day });
      return v.open === before.open + 1 ? v : null;
    }, 5000, 'lifeos_today with "Accidental tick"');
    const oops = await s.execAsync(
      `const done=arguments[0];const find=()=>[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent==='Accidental tick');const row=find();if(!row)return done({err:'no row'});
       row.querySelector('.lo-check').click();setTimeout(()=>{find()?.querySelector('.lo-check').click();setTimeout(()=>{const r=find();done({there:!!r,done:!!r&&r.hasAttribute('data-done'),leaving:!!r&&r.hasAttribute('data-leaving')})},700)},80)`,
    );
    check(oops.there && !oops.done && !oops.leaving, `the re-clicked task should stay in the Inbox, unticked: ${JSON.stringify(oops)}`);
    await sleep(500);
    check(!(await toasts(s)).includes('Accidental tick'), `the "Task completed" toast stayed after the re-click: ${await toasts(s)}`);
    await sleep(800);
    const oopsAfter = await call(s, 'lifeos_today', { instanceId: lo, today: day });
    check(oopsAfter.inbox === oopsBase.inbox && oopsAfter.open === oopsBase.open && oopsAfter.byStatus.done === oopsBase.byStatus.done, `Rust should see the task back in the Inbox: ${JSON.stringify(oopsBase.byStatus)} → ${JSON.stringify(oopsAfter.byStatus)}`);
    check((await rowInfo(s, 'Accidental tick')) !== null, 'the re-clicked task left the Inbox');

    // Several quick ticks (120 ms apart): each row keeps its tick, strike and exit (~340 ms), none is cut short by
    // another's refresh; Rust ends with all three done. The row states are caught by a MutationObserver as well as the
    // 5 ms poll: on a loaded machine a starved poll could miss the short "leaving" state (fix2c-apps r3 run).
    const rapidNames = ['Rapid one', 'Rapid two', 'Rapid three'];
    for (const n of rapidNames) await quickAdd(s, n, n);
    const rapidBase = await waitFor(async () => {
      const v = await call(s, 'lifeos_today', { instanceId: lo, today: day });
      return v.open === oopsAfter.open + 3 ? v : null;
    }, 5000, 'lifeos_today with the three rapid tasks');
    await sleep(600);
    const rapid = await s.execAsync(
      `const [names,done]=arguments;const find=n=>[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent===n);const t0=performance.now();const seen={};
       names.forEach((n,i)=>setTimeout(()=>{const r=find(n);if(r){r.querySelector('.lo-check').click();(seen[n]||(seen[n]={})).click=Math.round(performance.now()-t0)}},i*120));
       const mark=(r,t)=>{const n=r.querySelector?.('.lo-task-text')?.textContent;if(!names.includes(n))return;const x=seen[n]||(seen[n]={});if(r.hasAttribute('data-done')&&x.done==null)x.done=t;if(r.hasAttribute('data-leaving')&&x.leaving==null)x.leaving=t};
       const mo=new MutationObserver((recs)=>{const t=Math.round(performance.now()-t0);for(const m of recs)if(m.type==='attributes'&&m.target.classList?.contains('lo-task'))mark(m.target,t)});
       mo.observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-done','data-leaving']});
       const poll=()=>{const t=Math.round(performance.now()-t0);for(const n of names){const r=find(n);const x=seen[n]||(seen[n]={});if(r)mark(r,t);if(!r&&x.gone==null&&x.done!=null)x.gone=t}
         if(t>2500){mo.disconnect();return done(seen)}setTimeout(poll,5)};poll()`,
      [rapidNames],
    );
    for (const n of rapidNames) {
      const x = rapid[n] ?? {};
      check(x.done != null && x.leaving != null && x.gone != null && x.leaving - x.click >= 120 && x.gone - x.click >= 300, `"${n}" should tick, strike and leave (~340 ms) even when ticked right after another: ${JSON.stringify(x)}`);
    }
    console.log(`  rapid ticks: ${JSON.stringify(rapid)}`);
    const rapidAfter = await waitFor(async () => {
      const v = await call(s, 'lifeos_today', { instanceId: lo, today: day });
      return v.open === rapidBase.open - 3 ? v : null;
    }, 5000, 'lifeos_today open − 3 after the rapid ticks');
    await waitFor(async () => (await subtitle(s)).includes(`${rapidAfter.open} open`), 5000, `header "${rapidAfter.open} open" after the rapid ticks`);
    check(!(await rowTitles(s)).some((t) => rapidNames.includes(t)), `a rapidly ticked task is still listed: ${JSON.stringify(await rowTitles(s))}`);

    // "today" in quick add is today in the Settings time zone, not this computer's: with a zone on another day
    // (Pacific/Kiritimati or Pacific/Pago_Pago), "Water the plants today" is due today there (row "Today", Rust's due
    // today + 1).
    // Whichever of a zone 22 hours ahead and one 3 hours behind has another day than the computer right now.
    const zoneDay = (z) => s.exec(`return new Intl.DateTimeFormat('en-CA',{timeZone:arguments[0],year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())`, [z]);
    let zoneAhead = 'Pacific/Kiritimati';
    if ((await zoneDay(zoneAhead)) === day) zoneAhead = 'Pacific/Pago_Pago';
    // The zone is set over IPC, then the page reloads to read Settings again (as after a restart).
    const reloadTasks = async () => {
      await s.exec(`setTimeout(()=>location.reload(),0)`);
      await sleep(1500);
      await waitBoot(s, u);
      await u.route(`#/app/${lo}`);
      await waitFor(() => s.exec(`return !!document.querySelector('input[aria-label="Add a task"]')`), 15000, 'the quick add field');
    };
    await call(s, 'settings_set_vault', { patch: { timezone: zoneAhead } });
    const zday = await zoneDay(zoneAhead);
    await reloadTasks();
    if (zday === day) console.log(`  zone check skipped: ${zoneAhead} has the same day as ${zone} right now`);
    else {
      const zBase = await call(s, 'lifeos_today', { instanceId: lo, today: zday });
      await typeInto(s, 'input[aria-label="Add a task"]', 'Water the plants today');
      await waitFor(async () => (await rowTitles(s)).includes('Water the plants'), 5000, '"Water the plants" in Next');
      const water = await rowInfo(s, 'Water the plants');
      check(/Today/.test(water?.text ?? ''), `"today" with the Settings zone ahead should read "Today": ${water?.text}`);
      const zAfter = await waitFor(async () => {
        const v = await call(s, 'lifeos_today', { instanceId: lo, today: zday });
        return v.open === zBase.open + 1 ? v : null;
      }, 5000, 'lifeos_today after "Water the plants today"');
      check(zAfter.dueToday === zBase.dueToday + 1, `"today" should be due today in the Settings zone: ${zBase.dueToday} → ${zAfter.dueToday}`);
    }
    await call(s, 'settings_set_vault', { patch: { timezone: zone } });
    await reloadTasks();

    // Reduced motion (Settings › Appearance › Reduce motion: On): the completed row goes at once (no exit travel).
    await setMotion(s, u, 'On');
    await u.route(`#/app/${lo}`);
    await waitFor(async () => (await rowTitles(s)).includes('Plant tulips'), 8000, '"Plant tulips" in the Inbox');
    const rm = await s.execAsync(
      `const done=arguments[0];const row=[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent==='Plant tulips');if(!row)return done({err:'no row'});
       const t0=performance.now();row.querySelector('.lo-check').click();const poll=()=>{const r=[...document.querySelectorAll('.lo-task')].find(r=>r.querySelector('.lo-task-text')?.textContent==='Plant tulips');const t=Math.round(performance.now()-t0);
       if(!r)return done({gone:t});if(r.hasAttribute('data-leaving'))return done({leaving:t});if(t>3000)return done({stuck:t});setTimeout(poll,10)};poll()`,
    );
    check(rm.gone != null && rm.gone < 300 && rm.leaving == null, `reduced motion: the row should go at once without an exit: ${JSON.stringify(rm)}`);
    const rmAdd = await quickAdd(s, 'Quiet add', 'Quiet add');
    check(!rmAdd.fresh, 'reduced motion: a quick-added row still fades in');
    await setMotion(s, u, 'Match system');

    // ── Review: done by area and today's note from Rust; "Log review" ticks today's daily note.
    await u.route(`#/app/${lo}/review`);
    await waitFor(() => u.has('Done this week'), 8000, 'the Review tab');
    const area = await waitFor(() => s.exec(`return !/Complete a task to see it here/.test(document.body.innerText)`), 4000, 'the done-by-area figures').catch(() => false);
    const byArea = (await call(s, 'lifeos_today', { instanceId: lo, today: day })).doneByArea;
    if (!area) problems.push(`Review shows no completed tasks although one was completed today (lifeos_today.doneByArea: ${JSON.stringify(byArea)})`);
    else {
      const shown = await s.exec(`return [...document.querySelectorAll('[aria-label="Tasks completed this week by area"] li')].map(li=>li.innerText.replace(/\\s+/g,' ').trim())`);
      check(byArea.every((a) => shown.some((t) => t.startsWith(a.area) && t.endsWith(String(a.done)))), `Review should show each area with its number: ${JSON.stringify(shown)} vs ${JSON.stringify(byArea)}`);
    }
    await u.click('Log review');
    const note = await waitFor(async () => (await call(s, 'lifeos_today', { instanceId: lo, today: day })).dailyNoteId, 6000, "today's daily note after Log review");
    check(!!note, 'lifeos_today has no daily note after Log review');

    // ── Habits: a check-in moves "done today", the streak and the habit's streak column.
    // A quantity habit with a target (for the amount check): "Pedometer steps", 8,000 steps a day, from today.
    {
      const hv = await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 });
      const H = await call(s, 'db_get_schema', { id: hv.habitsDatabaseId });
      const P = (role) => H.properties.find((p) => p.role === role) || H.properties.find((p) => p.id === (H.database.roles || {})[role]);
      const opt = (p, key) => (p?.config?.options || []).find((o) => o.id === key || o.name.toLowerCase().replace(/[\s-]+/g, '_') === key)?.id;
      const v = { [P('habit.name').id]: { t: 'text', v: [{ text: 'Pedometer steps' }] } };
      for (const [role, key] of [['habit.type', 'quantity'], ['habit.schedule', 'daily'], ['habit.time', 'anytime']]) {
        const p = P(role);
        if (p && opt(p, key)) v[p.id] = { t: p.type, v: opt(p, key) };
      }
      if (P('habit.target')) v[P('habit.target').id] = { t: 'number', v: 8000 };
      if (P('habit.unit')) v[P('habit.unit').id] = { t: 'text', v: [{ text: 'steps' }] };
      if (P('habit.active')) v[P('habit.active').id] = { t: 'check', v: true };
      if (P('habit.started')) v[P('habit.started').id] = { t: 'date', v: { start: day, time: false } };
      await call(s, 'db_row_create', { databaseId: hv.habitsDatabaseId, values: v });
      await waitFor(async () => (await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 })).habits.some((h) => h.name === 'Pedometer steps' && h.type === 'quantity' && h.target === 8000), 5000, 'the "Pedometer steps" habit');
    }
    const h0 = await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 144 });
    const target = h0.habits.find((h) => h.due && !h.today && h.type === 'yes_no') ?? h0.habits.find((h) => h.due && !h.today && h.type !== 'quantity');
    if (!target) problems.push('habits_view: no habit due today to check in');
    else {
      await openRoute(s, `#/app/${hb}`);
      await waitFor(() => s.exec(`return document.querySelectorAll('.hb-check').length>0`), 8000, 'check-in rows');
      check(await s.exec(`return [...document.querySelectorAll('.hb-check')].every(r=>r.firstElementChild?.classList.contains('lo-check'))`), 'every check-in row should start with the round check (VIS-05)');
      const nonQuantity = h0.habits.filter((h) => h.due && h.type !== 'quantity').map((h) => h.name);
      const amountOn = await s.exec(`return [...document.querySelectorAll('.hb-check')].filter(r=>arguments[0].some(n=>r.textContent.includes(n))&&[...r.querySelectorAll('button')].some(b=>b.textContent.trim()==='Amount')).length`, [nonQuantity]);
      check(amountOn === 0, `"Amount" is offered on ${amountOn} habit(s) that are not quantity habits (VIS-05)`);
      await waitFor(async () => (await subtitle(s)).includes(`${h0.done} of ${h0.due} done today`), 5000, `"${h0.done} of ${h0.due} done today"`);
      await s.exec(`const r=[...document.querySelectorAll('.hb-check')].find(r=>r.textContent.includes(arguments[0]));r.querySelector('.lo-check').click()`, [target.name]);
      await waitFor(async () => (await subtitle(s)).includes(`${h0.done + 1} of ${h0.due} done today`), 3000, `"${h0.done + 1} of ${h0.due} done today"`);
      const h1 = await waitFor(async () => {
        const v = await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 144 });
        const h = v.habits.find((x) => x.id === target.id);
        return h?.today?.status === 'done' && h.streak >= 1 ? h : null;
      }, 5000, 'habits_view: today done and a streak');
      check(h1.heat[h1.heat.length - 1] === 5, `today's heat cell should be done (5): ${h1.heat.slice(-3)}`);
      // The habit row's streak column (written by upkeep, the same implementation) agrees.
      const schema = await call(s, 'db_get_schema', { id: (await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 })).habitsDatabaseId });
      const streakProp = schema.properties.find((p) => p.role === 'habit.streak');
      await waitFor(async () => {
        const r = await call(s, 'db_row_get', { id: target.id });
        const c = r.row.values[streakProp.id];
        return c && c.t === 'computed' && c.v.value === h1.streak;
      }, 6000, `the streak column to read ${h1.streak}`);
      await u.shot('habits-checked');
      // Undo the check-in by clicking again.
      await s.exec(`const r=[...document.querySelectorAll('.hb-check')].find(r=>r.textContent.includes(arguments[0]));r.querySelector('.lo-check').click()`, [target.name]);
      await waitFor(async () => (await subtitle(s)).includes(`${h0.done} of ${h0.due} done today`), 3000, 'the check-in undone');
      await sleep(600);
      // A double click (15 ms apart) never errors: the second click is ignored while the check-in is being written,
      // or undoes it once it is written; either way the screen and Rust agree afterwards.
      await s.execAsync(`const [n,done]=arguments;const b=()=>[...document.querySelectorAll('.hb-check')].find(r=>r.textContent.includes(n))?.querySelector('.lo-check');b().click();setTimeout(()=>{b().click();setTimeout(done,1500)},15)`, [target.name]);
      check(!/Couldn.t save the check-in/.test(await toasts(s)), `a double click on a check-in errored: ${await toasts(s)}`);
      const dbl = (await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 })).habits.find((x) => x.id === target.id);
      const shownDone = await s.exec(`return !![...document.querySelectorAll('.hb-check')].find(r=>r.textContent.includes(arguments[0]))?.hasAttribute('data-done')`, [target.name]);
      check(shownDone === (dbl?.today?.status === 'done'), `after a double click the screen (${shownDone ? 'done' : 'not done'}) and Rust (${JSON.stringify(dbl?.today)}) disagree`);
      check(!dbl?.today || !!dbl.today.rowId, `a check-in without a row id: ${JSON.stringify(dbl?.today)}`);

      // Logging an amount (right-click): the field starts empty with the target as its placeholder, so what you
      // type is the amount ("3000" saves 3,000, never appended to the target); Enter saves it.
      const amountHabit = h0.habits.find((h) => h.name === 'Pedometer steps' && h.due && !h.today);
      if (!amountHabit) problems.push('habits_view: "Pedometer steps" is not due today');
      else {
        await s.exec(`const r=[...document.querySelectorAll('.hb-check')].find(r=>r.textContent.includes(arguments[0]));r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:400,clientY:320}))`, [amountHabit.name]);
        const field = await waitFor(() => s.exec(`const a=document.activeElement;return a&&a.tagName==='INPUT'&&a.closest('[data-radix-popper-content-wrapper],[role=dialog],.emp-popover')?{value:a.value,placeholder:a.placeholder,sel:[a.selectionStart,a.selectionEnd]}:null`), 4000, 'the amount field with focus');
        check(field.value === '' || field.sel[0] === 0, `the amount field should start empty or selected: ${JSON.stringify(field)}`);
        if (amountHabit.target) check(field.placeholder.replace(/\D/g, '') === String(amountHabit.target), `the amount field should show the target as its placeholder: ${JSON.stringify(field)}`);
        await s.keys('3000');
        const typedAmount = await s.exec(`return document.activeElement?.value`);
        check(typedAmount.replace(/\D/g, '') === '3000', `typing 3000 should read 3000, not "${typedAmount}"`);
        await s.keys(KEY.enter);
        const logged = await waitFor(async () => {
          const v = await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 });
          return v.habits.find((x) => x.id === amountHabit.id)?.today ?? null;
        }, 5000, 'habits_view: the amount logged');
        check(logged.value === 3000 && logged.status === (amountHabit.target && 3000 < amountHabit.target ? 'partial' : 'done'), `the logged amount should be 3,000: ${JSON.stringify(logged)}`);
        await waitFor(() => s.exec(`return !![...document.querySelectorAll('.hb-check')].find(r=>r.textContent.includes(arguments[0])&&/3,000/.test(r.textContent))`, [amountHabit.name]), 4000, 'the row showing 3,000');
        // Click the check to take it back.
        await s.exec(`const r=[...document.querySelectorAll('.hb-check')].find(r=>r.textContent.includes(arguments[0]));r.querySelector('.lo-check').click()`, [amountHabit.name]);
        await waitFor(async () => !(await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 })).habits.find((x) => x.id === amountHabit.id)?.today, 5000, 'the amount taken back');
      }

      // Habits tab: the round check starts each card, one tooltip serves the heatmaps, quick to open.
      const habTab = await s.execAsync(
        `const [hb,done]=arguments;const t0=performance.now();let worst=0,last=t0,run=true;const f=()=>{const n=performance.now();worst=Math.max(worst,n-last);last=n;if(run)requestAnimationFrame(f)};requestAnimationFrame(f);
         location.hash='#/app/'+hb+'/habits';const poll=()=>{if(document.querySelector('.hb-card .hb-heat')){const ms=Math.round(performance.now()-t0);setTimeout(()=>{run=false;done({ms,worst:Math.round(worst),els:document.getElementsByTagName('*').length,tipRoots:document.querySelectorAll('.hb-heat [data-state]').length,
           checkFirst:[...document.querySelectorAll('.hb-card')].every(c=>{const k=c.querySelector('.lo-check'),n=c.querySelector('.truncate');return k&&n&&(k.compareDocumentPosition(n)&Node.DOCUMENT_POSITION_FOLLOWING)}),
           buttons:[...document.querySelectorAll('.hb-card button')].filter(b=>/^Check(ed)? in$/.test(b.textContent.trim())).length})},300)}else if(performance.now()-t0<8000)setTimeout(poll,5);else{run=false;done({timedOut:true})}};poll()`,
        [hb],
      );
      check(!habTab.timedOut, 'the Habits tab did not show its cards');
      check(habTab.checkFirst && habTab.buttons === 0, `Habits cards should start with the round check and have no "Check in" button (VIS-05): ${JSON.stringify(habTab)}`);
      check(habTab.tipRoots === 0, `the heatmap cells carry ${habTab.tipRoots} tooltip roots`);
      check(habTab.ms < 400 && habTab.worst < 150, `the Habits tab took ${habTab.ms} ms with a ${habTab.worst} ms main-thread gap`);
      console.log(`  habits tab: ${JSON.stringify(habTab)}`);
      await s.execAsync(`const done=arguments[0];const c=document.querySelectorAll('.hb-heat .hb-cell')[100];c.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}));setTimeout(()=>done(),800)`);
      const tip = await s.exec(`return document.querySelector('.hb-heat .hb-tip')?.textContent||''`);
      check(/·/.test(tip), `hovering a heatmap day shows no tooltip: "${tip}"`);
      // fix1 e2e-b#9: the habits were made today, so a day weeks ago is before the habit started, not "Not scheduled".
      check(/· Before you started$/.test(tip), `a day before the habit started reads "${tip}"`);
      check(await s.exec(`const c=document.querySelectorAll('.hb-heat')[0]?.querySelectorAll('.hb-cell');return !!c&&c[100].classList.contains('is-before')&&!c[100].classList.contains('is-off')`), 'a day before the habit started is not drawn as "before you started"');
      // fix1 r2: those days are a faint ghost of an empty cell, so a new habit's heatmap still reads as a grid.
      const ghost = await s.exec(`const c=document.querySelectorAll('.hb-heat')[0]?.querySelectorAll('.hb-cell');if(!c)return null;const bg=(e)=>getComputedStyle(e).backgroundColor;const a=(v)=>{const m=/rgba?\\(([^)]+)\\)/.exec(v);if(!m)return 1;const p=m[1].split(/[ ,/]+/).filter(Boolean);return p.length>3?Number(p[3]):1};return {before:bg(c[100]),alpha:a(bg(c[100]))}`);
      check(ghost && ghost.alpha > 0.05, `a day before the habit started is drawn blank: ${JSON.stringify(ghost)}`);
      check(!(await s.exec(`return /Yes or no/.test(document.querySelector('.hb-grid')?.innerText||'')`)), 'a Habits card reads "Yes or no / target"');
      await u.shot('habits-grid');

      // Stats: Habits' own words (no Money copy in an empty chart), "check-in" counted right.
      await u.route(`#/app/${hb}/stats`);
      await waitFor(() => u.has('30-day rate by habit'), 8000, 'the Stats tab');
      await sleep(500);
      const statsText = await s.exec(`return document.querySelector('.la-hub-body')?.innerText||''`);
      check(!/transactions/i.test(statsText), `Habits › Stats shows Money's words: ${statsText.slice(0, 200)}`);
      const mc = (await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 })).monthCheckins;
      check(statsText.includes(mc === 1 ? '1 check-in this month' : `${mc.toLocaleString('en-US')} check-ins this month`), `Stats should say ${mc} check-in(s) this month: ${statsText.slice(0, 200)}`);
      await u.shot('habits-stats');
    }

    // ── 2,000 tasks: route-ready, virtualised DOM, smooth scroll, fast compact views.
    const tasksDb = t0.tasksDatabaseId;
    const grown = await s.execAsync(
      `const [db,target,done]=arguments;(async()=>{const inv=(c,req)=>window.__TAURI_INTERNALS__.invoke(c,{req});const q=()=>inv('db_query',{databaseId:db,window:{offset:0,limit:500},reqId:Math.floor(Math.random()*1e6)});
        let r=await q();while(r.total<target){await inv('db_rows_duplicate',{ids:r.rows.map(x=>x.id).slice(0,Math.min(500,target-r.total))});r=await q()}return r.total})().then(done,e=>done({err:String(e&&e.message||JSON.stringify(e))}))`,
      [tasksDb, 2000],
    );
    check(grown === 2000, `could not grow Tasks to 2,000 rows: ${JSON.stringify(grown)}`);
    await openRoute(s, '#/home');
    await sleep(1500);
    const rr = await openRoute(s, `#/app/${lo}`);
    check(!rr.timedOut && rr.ms < 1000, `Tasks with 2,000 tasks: route-ready ${rr.ms} ms (want < 1,000)`);
    // Inbox now holds hundreds of tasks; the list must stay virtualised.
    const dom = await s.exec(`return {rows:document.querySelectorAll('.lo-vrow').length,all:document.getElementsByTagName('*').length,total:(document.querySelector('.lo-vlist')||{}).offsetHeight||0}`);
    check(dom.rows > 5 && dom.rows < 80, `the task list is not virtualised: ${dom.rows} rows in the DOM`);
    check(dom.total > 40 * 100, `the virtual list box is too short for the Inbox: ${dom.total}px`);
    const scroll = await s.execAsync(
      `const done=arguments[0];const sc=document.querySelector('.lo-vlist').closest('.emp-content')||document.scrollingElement;let worst=0,last=performance.now(),run=true;
       const f=()=>{const n=performance.now();worst=Math.max(worst,n-last);last=n;if(run)requestAnimationFrame(f)};requestAnimationFrame(f);
       let i=0;const step=()=>{i++;sc.scrollTop=sc.scrollHeight*i/30;if(i<30)setTimeout(step,50);else setTimeout(()=>{run=false;done({worst:Math.round(worst),rows:document.querySelectorAll('.lo-vrow').length})},400)};step()`,
    );
    check(scroll.worst < 100, `scrolling 2,000 tasks blocked the main thread for ${scroll.worst} ms (want < 100)`);
    check(scroll.rows < 80, `scrolling left ${scroll.rows} rows in the DOM`);
    await s.exec(`const sc=document.querySelector('.lo-vlist').closest('.emp-content')||document.scrollingElement;sc.scrollTop=0`);
    const tToday = await timed(s, 'lifeos_today', { instanceId: lo, today: day });
    check(!tToday.err && tToday.ms < 20, `lifeos_today with 2,000 tasks: ${JSON.stringify(tToday)} (want < 20 ms warm)`);
    check(tToday.bytes < 12000, `lifeos_today payload ${tToday.bytes} bytes grows with the data`);
    // One old check-in (the habit's chart then spans its 12 weeks), then a 10,000-row log: same payload, < 20 ms.
    const view = await call(s, 'habits_view', { instanceId: hb, today: day, heatDays: 0 });
    const logSchema = await call(s, 'db_get_schema', { id: view.logDatabaseId });
    const lp = (role) => logSchema.properties.find((p) => p.role === role);
    const hid = view.habits[0]?.id;
    const first = await call(s, 'db_row_create', { databaseId: view.logDatabaseId, values: { [lp('log.habit').id]: { t: 'relation', v: [hid] }, [lp('log.date').id]: { t: 'date', v: { start: '2020-01-01', time: false } } } });
    const hSmall = await timed(s, 'habits_view', { instanceId: hb, today: day, heatDays: 144 });
    const logRows = await s.execAsync(
      `const [first,dp,done]=arguments;(async()=>{const inv=(c,req)=>window.__TAURI_INTERNALS__.invoke(c,{req});
        let ids=[first];while(ids.length<10000){const made=await inv('db_rows_duplicate',{ids:ids.slice(0,Math.min(ids.length,500,10000-ids.length))});ids=ids.concat(made.map?made.map(r=>r.id||r):[]);if(!made.length)break}
        const ups=ids.map((id,i)=>{const d=new Date(Date.UTC(2020,0,1)-i*86400000);return {id,values:{[dp]:{t:'date',v:{start:d.toISOString().slice(0,10),time:false}}}}});for(let i=0;i<ups.length;i+=500)await inv('db_rows_update',{updates:ups.slice(i,i+500)});return ids.length})().then(done,e=>done({err:String(e&&e.message||JSON.stringify(e))}))`,
      [first.id, lp('log.date').id],
    );
    check(logRows === 10000, `could not grow the habit log to 10,000 rows: ${JSON.stringify(logRows)}`);
    const hBig = await timed(s, 'habits_view', { instanceId: hb, today: day, heatDays: 144 });
    check(!hBig.err && hBig.ms < 20, `habits_view with a 10,000-row log: ${JSON.stringify(hBig)} (want < 20 ms warm)`);
    check(Math.abs(hBig.bytes - hSmall.bytes) < 64, `habits_view payload grew with the log: ${hSmall.bytes} → ${hBig.bytes} bytes`);
    console.log(`  habits_view: one old row ${JSON.stringify(hSmall)}, 10,000 rows ${JSON.stringify(hBig)}; lifeos_today ${JSON.stringify(tToday)}`);
    const mWarm = await timed(s, 'lifeapp_metrics', { instanceId: lo, names: [] });
    check(!mWarm.err && mWarm.ms < 50, `warm lifeapp_metrics (Tasks, 2,000 tasks): ${JSON.stringify(mWarm)} (want < 50 ms)`);
    await u.shot('tasks-2000');
    console.log(`  2,000 tasks: route-ready ${rr.ms} ms, scroll worst ${scroll.worst} ms, ${dom.all} DOM elements`);

    // ── 10,000 tasks: the Tasks app still opens in < 1.5 s (first load: no row animates).
    const grown10k = await s.execAsync(
      `const [db,target,done]=arguments;(async()=>{const inv=(c,req)=>window.__TAURI_INTERNALS__.invoke(c,{req});const q=()=>inv('db_query',{databaseId:db,window:{offset:0,limit:500},reqId:Math.floor(Math.random()*1e6)});
        let r=await q();while(r.total<target){await inv('db_rows_duplicate',{ids:r.rows.map(x=>x.id).slice(0,Math.min(500,target-r.total))});r=await q()}return r.total})().then(done,e=>done({err:String(e&&e.message||JSON.stringify(e))}))`,
      [tasksDb, 10000],
    );
    check(grown10k === 10000, `could not grow Tasks to 10,000 rows: ${JSON.stringify(grown10k)}`);
    await openRoute(s, '#/home');
    await sleep(1500);
    const rr10k = await openRoute(s, `#/app/${lo}`);
    check(!rr10k.timedOut && rr10k.ms < 1500, `Tasks with 10,000 tasks: route-ready ${rr10k.ms} ms (want < 1,500)`);
    await waitFor(() => s.exec(`return document.querySelectorAll('.lo-vrow .lo-task').length>0`), 5000, 'rows with 10,000 tasks');
    check(!(await s.exec(`return document.querySelectorAll('.lo-task[data-fresh]').length`)), 'rows of the first load have data-fresh');
    console.log(`  10,000 tasks: route-ready ${rr10k.ms} ms`);
    await u.shot('tasks-10000');

    // ── Idle: nothing schedules animation frames while the Tasks app sits still (we are on it). Each call is
    // attributed to its file, so a loop outside the Tasks app is named.
    await sleep(1500);
    const idle = await s.execAsync(
      `const done=arguments[0];const by={};let n=0;const o=window.requestAnimationFrame;window.requestAnimationFrame=function(f){n++;const k=((new Error().stack||'').split('\\n')[1]||'?').replace(/https?:\\/\\/[^/]+/,'').replace(/\\?[^:]*/,'').trim();by[k]=(by[k]||0)+1;return o.call(window,f)};setTimeout(()=>{window.requestAnimationFrame=o;done({n,by})},3000)`,
    );
    const mine = Object.entries(idle.by).filter(([k]) => /lifeapps|LifeOS|Habits|taskWindow/.test(k));
    if (mine.length) problems.push(`the Tasks app scheduled animation frames while idle: ${JSON.stringify(Object.fromEntries(mine))}`);
    if (idle.n) problems.push(`requestAnimationFrame ran ${idle.n} times in 3 s of idle on Tasks: ${JSON.stringify(idle.by).slice(0, 300)}`);

    const errs = (await u.errors()).filter((e) => !/ResizeObserver loop/.test(e));
    if (errs.length) problems.push(...errs.map((e) => `console: ${e}`));
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('error').catch(() => undefined);
  } finally {
    await endSession(s);
  }
  return problems;
}

// Run directly: node scripts/e2e/specs/lifeapps.mjs
if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = await run({ shots: process.env.E2E_SHOTS || 'test-results/e2e' });
  console.log(problems.length ? `FAIL ${name}\n  - ${problems.join('\n  - ')}` : `ok   ${name}`);
  process.exit(problems.length ? 1 : 0);
}
