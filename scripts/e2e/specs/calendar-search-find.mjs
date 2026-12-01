// Capture, search, the palette and Trash on the real desktop app (1.0 lane calendar-search; audit EE-03, EE-04,
// EE-15, EE-23, EE-24, EE-25, EE-28):
//   - Home's capture field with Tasks and Money installed: plain text and "t …" become real tasks in Tasks (due date,
//     weekly repeat from "every friday", estimate from "30 min"); "n …" lands in today's note; "-12.50 coffee" and
//     "-7,50 tea" become transactions of exactly −12.50 and −7.50 (the preview says −$7.50).
//   - Plain search (Ctrl+K) finds a page and a database row (the row under "Rows", with its database as the path);
//     the backend answers fast.
//   - Palette prefixes: > commands, # databases, @ dates, = calculator, $ quotes (offline says so), ? shortcuts.
//   - Trash: Restore and Delete forever are visible without hovering; restore, delete forever and Empty trash work
//     and confirm first.
// Run: DISPLAY=:99 node scripts/e2e/run.mjs calendar-search-find
//   E2E_PORT (default 4810; the native driver uses E2E_PORT+1) and ULTRANOTE_BIN override the defaults.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome } from '../lib/flows.mjs';

export const name = 'calendar-search-find';

const PORT = Number(process.env.E2E_PORT || 4810);
const APP = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';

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
async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    last = await fn().catch((e) => ({ __err: e.message }));
    if (last && !last.__err) return last;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${what}${last?.__err ? ` (${last.__err})` : ''}`);
}
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plain = (v) => (v && v.t === 'text' ? v.v.map((x) => x.text).join('') : '');

/** Rows of the database that carries `role`, as { title, values by role }. */
async function rowsByRole(s, role) {
  const ws = (await call(s, 'workspace_list', {}))[0].id;
  const metas = (await call(s, 'workspace_open', { id: ws })).pages;
  for (const m of metas.filter((x) => x.kind === 'database' && !x.deletedAt)) {
    const sc = await call(s, 'db_get_schema', { id: m.id });
    if (!sc.properties.some((p) => p.role === role)) continue;
    const res = await call(s, 'db_query', { databaseId: m.id, window: { offset: 0, limit: 500 }, reqId: 1 });
    return res.rows.map((r) => {
      const out = { title: plain(r.values[sc.database.primaryPropId]) };
      for (const p of sc.properties) if (p.role) out[p.role] = r.values[p.id]?.v ?? null;
      return out;
    });
  }
  return [];
}

/**
 * Types into Home's capture field and presses Enter once the preview shows what was typed (Money's account loads
 * asynchronously); returns the preview text. Waits for the "Added …" toast (or reports the error toast).
 */
async function capture(s, text, problems = null) {
  const el = await s.find('input.hm-capture-input');
  await s.click(el);
  await s.clear(el).catch(() => undefined);
  await s.type(el, text);
  let preview = '';
  const t0 = Date.now();
  while (Date.now() - t0 < 8000) {
    preview = await s.exec(`return (document.querySelector('.hm-capture')?.innerText||'').replace(/\\s+/g,' ').trim()`);
    // A money line is ready once its account shows (not "No account" while Money loads).
    const isMoney = /^[-−+]\s*\d|^spent\s/i.test(text);
    if (!isMoney || (preview && !/No account|Money isn’t set up/.test(preview))) break;
    await sleep(200);
  }
  await sleep(300);
  await s.keys(KEY.enter);
  const result = await waitFor(async () => {
    const t = await s.exec(`return [...document.querySelectorAll('.emp-toast')].map(e=>e.innerText.replace(/\\s+/g,' ')).join(' | ')`);
    return /Added to|Couldn’t add/.test(t) ? t : null;
  }, 8000, `the toast after "${text}"`).catch(() => '');
  if (problems && /Couldn’t add/.test(result)) problems.push(`capture "${text}" failed: ${result}`);
  await sleep(400);
  return preview;
}

/** Opens the palette (Ctrl+K), types `q`, waits, and returns the visible items as "Group | title | sub". */
async function palette(s, q, wait = 1200) {
  await s.exec(`document.activeElement?.blur?.()`);
  await s.chord([KEY.ctrl], 'k');
  await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette');
  const input = await s.find('.cmdk-input');
  await s.type(input, q);
  await sleep(wait);
  // The list renders from a deferred copy: wait until something (a result or an empty state) shows.
  await waitFor(async () => ((await s.exec(`return document.querySelectorAll('.cmdk-item,.cmdk-empty').length`)) > 0 ? true : null), 4000, `results for "${q}"`).catch(() => undefined);
  return s.exec(
    `return [...document.querySelectorAll('[cmdk-group]')].flatMap(g=>{const h=(g.querySelector('[cmdk-group-heading]')?.innerText||'').trim();return [...g.querySelectorAll('.cmdk-item')].map(i=>h+' | '+(i.querySelector('.cmdk-title')?.innerText||i.innerText).trim()+' | '+(i.querySelector('.cmdk-sub,.cmdk-snippet')?.innerText||'').trim())}).concat([...document.querySelectorAll('.cmdk-empty')].map(e=>'EMPTY | '+e.innerText.replace(/\\s+/g,' ').trim()))`,
  );
}
async function closePalette(s) {
  await s.keys(KEY.escape);
  await sleep(300);
  if (await s.exec(`return !!document.querySelector('.cmdk-input')`)) await s.keys(KEY.escape);
  await sleep(300);
}

export default async function run({ shots } = {}) {
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  const dataHome = mkdtempSync(join(tmpdir(), 'ultranote-e2e-find-'));
  const s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1, dataHome });
  const u = ui(s, { shotsDir: shots || 'e2e-shots', prefix: 'find' });
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { apps: ['Money'] });
    await u.clearErrors();
    await waitHome(s);
    const ref = new Date();

    // ── capture (EE-03, EE-23)
    await capture(s, 'buy milk', problems);
    await capture(s, 't water plants every friday', problems);
    await capture(s, 't stretch tomorrow 30 min', problems);
    await capture(s, 't call the dentist', problems);
    const tasks = await rowsByRole(s, 'task.status');
    const milk = tasks.find((t) => t.title === 'buy milk');
    check(milk && milk['task.status'] === 'inbox', `plain "buy milk" is not an inbox task in Tasks: ${JSON.stringify(milk)}`);
    const plants = tasks.find((t) => t.title === 'water plants');
    const fri = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + ((5 - ref.getDay() + 7) % 7));
    check(plants?.['task.recurrence']?.rrule === 'FREQ=WEEKLY;BYDAY=FR', `"every friday" repeat: ${JSON.stringify(plants)}`);
    check(plants?.['task.due']?.start === isoDay(fri), `"every friday" first due ${plants?.['task.due']?.start} (want ${isoDay(fri)})`);
    const stretch = tasks.find((t) => t.title === 'stretch');
    const tomorrow = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + 1);
    check(stretch?.['task.estimate'] === 30 && stretch?.['task.due']?.start === isoDay(tomorrow), `"tomorrow 30 min": ${JSON.stringify(stretch)}`);

    await capture(s, 'n pottery class idea', problems);
    const note = await call(s, 'daily_note_open', { date: isoDay(ref) });
    const page = await call(s, 'page_get', { id: note.id });
    check(JSON.stringify(page.doc ?? {}).includes('pottery class idea'), "the note capture is not in today's note");

    // ── money capture (EE-04, EE-15)
    await capture(s, '-12.50 coffee', problems);
    const prev = await capture(s, '-7,50 tea', problems);
    check(/−\$7\.50/.test(prev) || /-\$7\.50/.test(prev), `the -7,50 preview reads ${prev}`);
    const txns = await rowsByRole(s, 'txn.amount');
    const coffee = txns.find((t) => t.title === 'coffee');
    const tea = txns.find((t) => t.title === 'tea');
    check(coffee && Number(coffee['txn.amount']) === -12.5, `coffee amount ${JSON.stringify(coffee?.['txn.amount'])}`);
    check(tea && Number(tea['txn.amount']) === -7.5, `tea amount ${JSON.stringify(tea?.['txn.amount'])} (comma decimals)`);
    check(coffee && coffee['txn.cleared'] === 'uncleared', `coffee cleared status ${JSON.stringify(coffee?.['txn.cleared'])}`);
    await u.shot('home-after-capture');

    // ── plain search finds a page and a row (EE-25), fast
    const ws = (await call(s, 'workspace_list', {}))[0].id;
    await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Lisbon itinerary' });
    await sleep(800);
    const lisbon = await palette(s, 'lisbon');
    check(lisbon.some((l) => /^Pages \| Lisbon itinerary/.test(l)), `"lisbon" does not find the page: ${JSON.stringify(lisbon)}`);
    await closePalette(s);
    const dentist = await palette(s, 'dentist');
    check(dentist.some((l) => /^Rows \| call the dentist \| Tasks/.test(l)), `"dentist" does not find the task row: ${JSON.stringify(dentist)}`);
    await u.shot('palette-row');
    await s.keys(KEY.enter);
    await sleep(1000);
    check(await u.has('call the dentist'), 'Enter on the row did not open it');
    await closePalette(s);
    await s.exec('location.hash="#/home"');
    await sleep(500);
    const r = await call(s, 'search_query', { q: 'dentist', limit: 20, reqId: 1 });
    check(r.tookMs < 50, `search took ${r.tookMs} ms`);

    // ── "Remind me about this…" from the palette on an open page
    const lisbonPage = (await call(s, 'workspace_open', { id: ws })).pages.find((p) => p.title === 'Lisbon itinerary');
    await u.route(`#/page/${lisbonPage.id}`);
    await sleep(1200);
    const remind = await palette(s, 'remind');
    check(remind.some((l) => /Remind me about this/.test(l)), `no "Remind me about this…" on a page: ${JSON.stringify(remind)}`);
    await s.exec(`[...document.querySelectorAll('.cmdk-item')].find(i=>i.innerText.includes('Remind me about this')).click()`);
    await sleep(500);
    await s.exec(`[...document.querySelectorAll('.cmdk-item')].find(i=>i.innerText.includes('In 1 hour')).click()`);
    await u.waitText('Reminder set', 8000).catch(() => check(false, 'no "Reminder set" after choosing In 1 hour'));
    const rems = await call(s, 'reminder_list', { from: Date.now(), to: Date.now() + 2 * 3600e3 });
    check(rems.some((x) => x.targetId === lisbonPage.id && x.targetKind === 'page' && /Lisbon itinerary/.test(x.text)), `page reminder: ${JSON.stringify(rems)}`);
    await closePalette(s);
    await s.exec('location.hash="#/home"');
    await sleep(500);

    // ── quick find (Ctrl+P) lists pages
    await s.exec(`document.activeElement?.blur?.()`);
    await s.chord([KEY.ctrl], 'p');
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'quick find');
    await s.type(await s.find('.cmdk-input'), 'lisb');
    await sleep(900);
    const quick = await s.exec(`return [...document.querySelectorAll('.cmdk-item')].map(i=>i.innerText.replace(/\\s+/g,' ').trim())`);
    check(quick.some((l) => /Lisbon itinerary/.test(l)), `quick find: ${JSON.stringify(quick)}`);
    await closePalette(s);

    // ── palette prefixes
    const cmds = await palette(s, '>theme');
    check(cmds.some((l) => /Theme/.test(l)), `> commands: ${JSON.stringify(cmds)}`);
    await closePalette(s);
    const dbs = await palette(s, '#tasks');
    check(dbs.some((l) => /^Databases \| Tasks/.test(l)), `# databases: ${JSON.stringify(dbs)}`);
    await closePalette(s);
    const dates = await palette(s, '@tomorrow');
    check(dates.some((l) => /Daily note/.test(l)), `@ dates: ${JSON.stringify(dates)}`);
    await closePalette(s);
    const calc = await palette(s, '=12*4.5');
    check(calc.some((l) => /54/.test(l)), `= calculator: ${JSON.stringify(calc)}`);
    await closePalette(s);
    const fx = await palette(s, '=120 usd in eur', 1500);
    check(fx.length > 0 && fx.some((l) => /USD → EUR|EUR/.test(l)), `= currency shows nothing while it looks up or fails: ${JSON.stringify(fx)}`);
    const fxLater = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('.cmdk-list')?.innerText||''`);
      return /Looking up/.test(t) ? null : t;
    }, 40000, 'the exchange rate answer').catch(() => '');
    check(/EUR/.test(fxLater) && (/offline|\d/.test(fxLater)), `= currency final answer: ${JSON.stringify(fxLater)}`);
    await u.shot('palette-fx');
    await closePalette(s);
    const quote = await palette(s, '$AAPL', 1500);
    const quoteText = await waitFor(async () => {
      const t = await s.exec(`return document.querySelector('.cmdk-list')?.innerText||''`);
      return t.trim() ? t : null;
    }, 40000, 'the quote answer').catch(() => '');
    // Offline (or without a stock-search key) the palette says why instead of "No symbol matches" (EE-24).
    check(!/No symbol matches/.test(quoteText) || quote.some((l) => /^Quotes \|/.test(l) || /AAPL ·/.test(l)), `$ quotes offline says "No symbol matches": ${quoteText}`);
    await u.shot('palette-quote');
    await closePalette(s);
    const keys = await palette(s, '?');
    check(keys.length > 3, `? shortcuts: ${JSON.stringify(keys).slice(0, 200)}`);
    await closePalette(s);

    // ── Trash (EE-28)
    const a = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Old plan' })).meta;
    const b = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Draft notes' })).meta;
    const c = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Scratch' })).meta;
    await call(s, 'page_delete', { ids: [a.id, b.id, c.id] });
    const t0 = Date.now();
    await u.route('#/trash');
    await u.waitText('Old plan');
    const trashMs = Date.now() - t0;
    check(trashMs < 1500, `Trash took ${trashMs} ms to list its pages`);
    await sleep(500);
    const visible = await s.exec(
      `const row=[...document.querySelectorAll('.emp-trash-row')].find(r=>r.innerText.includes('Old plan'));if(!row)return 'no row';const bs=[...row.querySelectorAll('button')].filter(b=>{const r=b.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(b).visibility!=='hidden'&&getComputedStyle(b).opacity!=='0'});return bs.map(b=>b.innerText.trim()||b.getAttribute('aria-label')).join(',')`,
    );
    check(/Restore/.test(visible) && /Delete forever/.test(visible), `Trash actions without hover: ${visible}`);
    await u.shot('trash');
    await s.exec(`[...document.querySelectorAll('.emp-trash-row')].find(r=>r.innerText.includes('Old plan')).querySelector('button').click()`);
    await u.waitText('Restored “Old plan”');
    const tree = (await call(s, 'workspace_open', { id: ws })).pages;
    check(tree.some((p) => p.id === a.id && !p.deletedAt), 'Restore did not bring the page back');
    // delete forever (confirmed)
    await s.exec(`[...[...document.querySelectorAll('.emp-trash-row')].find(r=>r.innerText.includes('Draft notes')).querySelectorAll('button')].find(b=>/Delete forever/.test(b.innerText+b.getAttribute('aria-label'))).click()`);
    await u.waitText('Delete “Draft notes” forever?');
    await u.click('Delete forever', { within: '[role=alertdialog]' });
    await u.waitText('Deleted “Draft notes” forever');
    const trash1 = await call(s, 'trash_list', { workspaceId: ws });
    check(!trash1.some((p) => p.id === b.id), 'Delete forever left the page in Trash');
    // empty all (confirmed)
    await u.click('Empty trash');
    await u.waitText('forever?');
    await u.click('Delete forever', { within: '[role=alertdialog]' });
    await u.waitText('Trash emptied');
    const trash2 = await call(s, 'trash_list', { workspaceId: ws });
    check(trash2.length === 0, `Empty trash left ${trash2.length} page(s)`);
    check(await u.has('Trash is empty'), 'the Trash page does not say it is empty');

    // ── amounts follow the region (EE-15): German writes 1.234,50 and reads "1234.5" as 1234.50
    await call(s, 'settings_set_vault', { patch: { locale: 'de-DE' } });
    await s.exec('location.hash="#/home"');
    const before = await u.errors();
    check(!before.length, `console errors: ${JSON.stringify(before).slice(0, 800)}`);
    await s.exec('location.reload()');
    await waitBoot(s, u);
    await waitHome(s);
    // Reloading an unlocked desktop window raises one unhandled IPC rejection during boot, outside this lane
    // (reported to the shell/boot owners); this spec checks the console only for its own steps.
    await sleep(500);
    await u.clearErrors();
    const de = await capture(s, '-1234.5 laptop', problems);
    check(/1\.234,50/.test(de), `German preview of -1234.5: ${de}`);
    const laptop = (await rowsByRole(s, 'txn.amount')).find((t) => t.title === 'laptop');
    check(laptop && Number(laptop['txn.amount']) === -1234.5, `German amount ${JSON.stringify(laptop?.['txn.amount'])}`);

    const errs = await u.errors();
    check(!errs.length, `console errors: ${JSON.stringify(errs).slice(0, 800)}`);
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('failure').catch(() => undefined);
    const errs = await u.errors().catch(() => []);
    if (errs.length) problems.push(`console errors: ${JSON.stringify(errs).slice(0, 1500)}`);
  } finally {
    await endSession(s);
  }
  return problems;
}
