// Calendar on the real desktop app (1.0 lane calendar-search; audit EE-07, EE-09, EE-10, EE-11, EE-26, reminders):
//   - New event → exactly one chip in Month, one block in Week, one row in Agenda (EE-07), with the 24-hour clock in
//     the chip ("14:00", EE-26); the details open with focus away from Delete, show location and notes, and Edit
//     renames it (still one chip).
//   - Drag to move (Week) moves the event to another day; New task from the calendar adds a scheduled task to Tasks.
//   - Remind me (menu) lists the reminder in the rail; a reminder due now fires on desktop as a toast with Snooze, and
//     Snooze moves it on.
//   - Export (.ics, native save dialog) keeps LOCATION and DESCRIPTION (EE-09); importing a calendar file (native open
//     dialog) shows its real name (EE-10), its all-day event covers one day (EE-11), rename and remove work.
//   - Delete with Undo.
//   - r3-x-icsreauth: a plain workspace exports without a password; an encrypted one asks "Confirm it's you" before
//     the save dialog (Rust refuses ics_export without it), then writes the file.
//   - r2: month cells ≥ 112px with readable titles; a reminder set relative to an event follows it when it is dragged
//     in Month (time and text); a task due at a time shows one time in Agenda; an imported event offers Remind me and
//     removing its calendar removes that reminder; deleting an event silences its reminders until Undo.
// Run: DISPLAY=:99 node scripts/e2e/run.mjs calendar-search-calendar
//   E2E_PORT (default 4800; the native driver uses E2E_PORT+1) and ULTRANOTE_BIN override the defaults. Use a private
//   D-Bus (dbus-run-session, or your own bus) so another running copy's single-instance lock can't swallow the launch.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, openSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, onboardEncrypted, endSession } from '../lib/flows.mjs';
import { nativeClick } from '../lib/shell.mjs';

export const name = 'calendar-search-calendar';

const PORT = Number(process.env.E2E_PORT || 4800);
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

/** Sets a React-controlled input inside the open dialog by its label (works for date and time inputs). */
function setField(s, label, value) {
  return s.exec(
    `const l=[...document.querySelectorAll('[role=dialog] label')].find(l=>l.textContent.trim()===arguments[0]);` +
      `const i=l&&(document.getElementById(l.htmlFor)||l.parentElement.querySelector('input,textarea'));if(!i)return false;` +
      `const proto=i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;` +
      `Object.getOwnPropertyDescriptor(proto,'value').set.call(i,arguments[1]);i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));return true`,
    [label, value],
  );
}

/** Text of every chip / block / agenda row that shows `title`. */
function chips(s, css, title) {
  return s.exec(`return [...document.querySelectorAll(arguments[0])].filter(e=>e.innerText.includes(arguments[1])).map(e=>e.innerText.replace(/\\s+/g,' ').trim())`, [css, title]);
}

/** Clicks a visible, enabled button by its exact own text (keyboard hints stripped) inside `within`. */
function clickButton(s, label, within = 'body') {
  return s.exec(
    `const roots=[...document.querySelectorAll(arguments[1])];const own=e=>{const c=e.cloneNode(true);c.querySelectorAll('kbd,[class*=kbd]').forEach(k=>k.remove());return c.textContent.replace(/\\s+/g,' ').trim()};` +
      `const b=roots.flatMap(r=>[...r.querySelectorAll('button,[role=menuitem]')]).find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!e.disabled&&own(e)===arguments[0]});if(!b)return false;b.click();return true`,
    [label, within],
  );
}

/** X windows of this app (by its data home) whose title matches `re`. */
function appWindow(dataHome, re) {
  try {
    const pids = execFileSync('sh', ['-c', `grep -l "XDG_DATA_HOME=${dataHome}" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3`], { encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
    for (const pid of pids) {
      let ids = [];
      try {
        ids = execFileSync('xdotool', ['search', '--onlyvisible', '--pid', pid, '--name', '.'], { encoding: 'utf8' }).split('\n').filter(Boolean);
      } catch {
        continue;
      }
      for (const id of ids) {
        const n = execFileSync('xdotool', ['getwindowname', id], { encoding: 'utf8' }).trim();
        if (re.test(n)) return id;
      }
    }
  } catch {
    /* no xdotool or no window */
  }
  return null;
}

/** Answers the native GTK file dialog (open or save) of this app with `path`. */
async function answerFileDialog(dataHome, path, { save = false } = {}) {
  let win = null;
  const t0 = Date.now();
  while (!win && Date.now() - t0 < 15000) {
    win = appWindow(dataHome, /open|save|select|import|export|calendar|\.ics/i);
    if (!win) await sleep(250);
  }
  if (!win) throw new Error('the native file dialog did not appear');
  await sleep(1200);
  for (let attempt = 0; attempt < 4; attempt++) {
    const still = appWindow(dataHome, /open|save|select|import|export|calendar|\.ics/i);
    if (!still) return;
    execFileSync('xdotool', ['windowactivate', '--sync', still]);
    await sleep(300);
    if (!save) {
      execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+l']);
      await sleep(300);
    }
    execFileSync('xdotool', ['key', '--clearmodifiers', 'ctrl+a']);
    execFileSync('xdotool', ['type', '--delay', '12', path]);
    await sleep(400);
    execFileSync('xdotool', ['key', '--clearmodifiers', 'Return']);
    await sleep(1500);
  }
  if (appWindow(dataHome, /open|save|select|import|export|calendar|\.ics/i)) throw new Error('the native file dialog did not close');
}

const TEAM_ICS =
  'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//e2e//e2e//EN\r\nX-WR-CALNAME:Team calendar\r\n' +
  'BEGIN:VEVENT\r\nUID:standup@team\r\nSUMMARY:Standup imported\r\nLOCATION:Room 4\r\nDESCRIPTION:Daily sync with the design crew\r\n' +
  'DTSTART:{D0}T090000Z\r\nDTEND:{D0}T091500Z\r\nRRULE:FREQ=WEEKLY;COUNT=8\r\nEND:VEVENT\r\n' +
  'BEGIN:VEVENT\r\nUID:offsite@team\r\nSUMMARY:All-day offsite\r\nDTSTART;VALUE=DATE:{D1}\r\nDTEND;VALUE=DATE:{D2}\r\nEND:VEVENT\r\n' +
  'END:VCALENDAR\r\n';

export default async function run({ shots } = {}) {
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  const dataHome = mkdtempSync(join(tmpdir(), 'ultranote-e2e-cal-'));
  const work = mkdtempSync(join(tmpdir(), 'ultranote-e2e-calfiles-'));
  const s = await desktopSession({ app: APP, port: PORT, nativePort: PORT + 1, dataHome });
  const u = ui(s, { shotsDir: shots || 'e2e-shots', prefix: 'calendar' });
  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { apps: [] });
    await u.clearErrors();
    // 24-hour clock (EE-26).
    await call(s, 'settings_set_vault', { patch: { clock: 24 } });
    await s.exec('location.hash="#/home"');
    await sleep(300);
    await s.exec('location.reload()');
    await waitBoot(s, u);

    const today = new Date();
    const day = isoDay(today);
    await u.route('#/calendar');
    await u.waitText('New event');
    await sleep(600);

    // ── new event: one chip (EE-07), 24-hour time (EE-26)
    await u.click('New event');
    await u.waitText('Add event');
    await setField(s, 'Title', 'Dentist');
    await setField(s, 'Date', day);
    await setField(s, 'Starts', '14:00');
    await setField(s, 'Ends', '15:00');
    await setField(s, 'Location', 'Main St 5');
    await setField(s, 'Notes', 'Bring card');
    await sleep(200);
    check(await clickButton(s, 'Add event', '[role=dialog]'), 'Add event button not clickable');
    await u.waitText('Event added');
    const month = await waitFor(async () => {
      const c = await chips(s, '.cal-chip', 'Dentist');
      return c.length ? c : null;
    }, 8000, 'the Dentist chip');
    await sleep(800);
    const monthAgain = await chips(s, '.cal-chip', 'Dentist');
    check(monthAgain.length === 1, `Month shows Dentist ${monthAgain.length}× (want 1): ${JSON.stringify(monthAgain)}`);
    check(month[0]?.includes('14:00'), `chip time is not 24-hour: ${JSON.stringify(month)}`);
    const tip = await s.exec(`return [...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist'))?.title||''`);
    check(tip === '14:00 Dentist', `the chip's tooltip (time and title) reads ${JSON.stringify(tip)}`);
    // Month cells are at least 112px tall (SPEC §5) and a chip's title gets the room (review r2: "09:00 St…").
    const layout = await s.exec(
      `const cells=[...document.querySelectorAll('.cal-cell')];const c=[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist'));` +
        `const t=c&&c.querySelector('.cal-chip-title');const tm=c&&c.querySelector('.cal-chip-time');const cr=c&&c.getBoundingClientRect();const mr=tm&&tm.getBoundingClientRect();` +
        `return {minH:Math.min(...cells.map(e=>e.getBoundingClientRect().height)),rows:cells.length/7,cellW:c?c.closest('.cal-cell-list').clientWidth:0,titleW:t?t.clientWidth:0,whole:t?t.scrollWidth<=t.clientWidth+1:false,` +
        `time:tm?tm.textContent.trim():null,timeShown:!!(tm&&mr.width>0&&mr.left>=cr.left-0.5&&mr.right<=cr.right+0.5&&mr.top>=cr.top-0.5&&mr.bottom<=cr.bottom+0.5),oneLine:!!(c&&cr.height<=24),win:[innerWidth,innerHeight]}`,
    );
    check(layout.minH >= 111.5, `month cells are ${layout.minH}px tall (want ≥ 112): ${JSON.stringify(layout)}`);
    // fv-ee#9 puts the time first, always shown, so the title has the rest of the chip: in a narrow cell (the default
    // window with the rail open, ~98 px) it also takes the dot's room (the time carries the calendar's colour), about
    // six letters ("Dentis…"); wider cells give it more.
    check(layout.whole || layout.titleW >= (layout.cellW < 112 ? 44 : 55), `the month chip's title is cut to ${layout.titleW}px: ${JSON.stringify(layout)}`);
    // fv-ee#9: a timed chip shows its time first, inside the chip on one line (it used to wrap out of sight at 900 px).
    check(layout.time === '14:00' && layout.timeShown && layout.oneLine, `the month chip's time is not shown inside the chip: ${JSON.stringify(layout)}`);
    await u.shot('month');

    // details: focus away from Delete, location and notes shown
    await s.exec(`[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist')).click()`);
    await u.waitText('Main St 5');
    await sleep(400);
    const focus = await s.exec(`const a=document.activeElement;return a?(a.innerText||a.getAttribute('aria-label')||a.tagName).replace(/\\s+/g,' ').trim():''`);
    check(!/^Delete$/.test(focus), `Delete has focus when the details open (${focus})`);
    check(await u.has('Bring card'), 'details lack the notes');
    check(await u.has('14:00'), 'details time is not 24-hour');
    // Edit
    check(await clickButton(s, 'Edit', '.cal-details'), 'no Edit button in the event details');
    await u.waitText('Edit event');
    await setField(s, 'Title', 'Dentist visit');
    check(await clickButton(s, 'Save', '[role=dialog]'), 'Save not clickable');
    await u.waitText('Event saved');
    await sleep(800);
    const edited = await chips(s, '.cal-chip', 'Dentist');
    check(edited.length === 1 && edited[0].includes('Dentist visit'), `after Edit: ${JSON.stringify(edited)}`);

    // Week and Agenda show it once too
    await u.click('Week', { selector: '[role=radio],button' });
    await sleep(900);
    const week = await chips(s, '.cal-block', 'Dentist visit');
    check(week.length === 1, `Week shows Dentist visit ${week.length}×`);
    await u.click('Agenda', { selector: '[role=radio],button' });
    await sleep(900);
    const agenda = await chips(s, '.cal-agenda-row', 'Dentist visit');
    check(agenda.length === 1, `Agenda shows Dentist visit ${agenda.length}×`);

    // ── drag to move (Week): one day later at the same time
    await u.click('Week', { selector: '[role=radio],button' });
    await sleep(900);
    const target = isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() + (today.getDay() === 6 ? -1 : 1)));
    const moved = await s.exec(
      `const b=[...document.querySelectorAll('.cal-block')].find(e=>e.innerText.includes('Dentist visit'));const col=document.querySelector('.cal-col[data-day="'+arguments[0]+'"]');if(!b||!col)return 'missing';` +
        `const r=b.getBoundingClientRect();const c=col.getBoundingClientRect();const x0=r.left+r.width/2,y0=r.top+6;const x1=c.left+c.width/2,y1=y0;` +
        `const opt=(x,y)=>({bubbles:true,cancelable:true,pointerId:7,button:0,buttons:1,clientX:x,clientY:y,isPrimary:true,pointerType:'mouse'});` +
        `b.dispatchEvent(new PointerEvent('pointerdown',opt(x0,y0)));for(let i=1;i<=8;i++)window.dispatchEvent(new PointerEvent('pointermove',opt(x0+(x1-x0)*i/8,y0)));` +
        `window.dispatchEvent(new PointerEvent('pointerup',opt(x1,y1)));return 'ok'`,
      [target],
    );
    check(moved === 'ok', `drag setup: ${moved}`);
    await u.waitText('Moved “Dentist visit”', 8000).catch(() => check(false, 'no "Moved" toast after dragging the event'));
    await sleep(1200);
    const ev1 = await call(s, 'calendar_events', { from: isoDay(new Date(today.getTime() - 8 * 864e5)), to: isoDay(new Date(today.getTime() + 8 * 864e5)) });
    const dv = ev1.filter((e) => e.title === 'Dentist visit');
    check(dv.length === 1, `calendar_events has Dentist visit ${dv.length}×`);
    check(dv[0] && isoDay(new Date(dv[0].start)) === target && new Date(dv[0].start).getHours() === 14, `after the drag the event is at ${dv[0]?.start} (want ${target} 14:00)`);
    const weekAfter = await chips(s, '.cal-block', 'Dentist visit');
    check(weekAfter.length === 1, `Week shows ${weekAfter.length} copies after the drag`);

    // ── Remind me (menu) → listed in the rail
    await u.click('Month', { selector: '[role=radio],button' });
    await sleep(900);
    await s.exec(`[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist visit')).click()`);
    await u.waitText('Remind me');
    await nativeClick(s, '.cal-details [data-remind-me]');
    await sleep(400);
    check(await clickButton(s, 'Pick a day and time…'), 'no "Pick a day and time…" in the Remind me menu');
    await u.waitText('Set reminder');
    const later = new Date(Date.now() + 3 * 3600e3);
    await setField(s, 'Day', isoDay(later));
    await setField(s, 'Time', `${pad(later.getHours())}:${pad(later.getMinutes())}`);
    check(await clickButton(s, 'Set reminder', '[role=dialog]'), 'Set reminder not clickable');
    await u.waitText('Reminder set');
    // tests-e2e-b#2: wait for the "Set reminder" dialog to finish closing, then close the details popover itself (an
    // Escape pressed while the dialog unmounts never reached the popover, which then covered the drop cell).
    await waitFor(async () => ((await s.exec(`return ![...document.querySelectorAll('[role=dialog]')].some(d=>/Set reminder/.test(d.innerText))`)) ? true : null), 5000, 'the reminder dialog to close').catch(() => check(false, 'the "Set reminder" dialog stayed open'));
    for (let i = 0; i < 3 && (await s.exec(`return !!document.querySelector('.cal-details')`)); i++) {
      await s.keys(KEY.escape);
      await waitFor(async () => ((await s.exec(`return !document.querySelector('.cal-details')`)) ? true : null), 2000, 'the details popover to close').catch(() => null);
    }
    check(!(await s.exec(`return !!document.querySelector('.cal-details')`)), 'the event details popover stayed open after Escape');
    await sleep(300);
    const rail = await s.exec(`return document.querySelector('.cal-rail .cal-rems')?.innerText||''`);
    check(/Dentist visit/.test(rail), `the rail does not list the reminder: ${rail}`);

    // ── the reminder follows its event: drag it a day later in Month, and the reminder moves and names the new day
    // (review r2: it stayed at the old time with the old date)
    const remsBefore = await call(s, 'reminder_list', { from: Date.now() - 864e5, to: Date.now() + 30 * 864e5 });
    const anchored = remsBefore.find((x) => x.targetId === dv[0]?.link?.id && x.anchor);
    check(!!anchored, `the Remind me reminder is not anchored to the event: ${JSON.stringify(remsBefore)}`);
    const t2 = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (today.getDay() === 6 ? -1 : 1) + 1);
    const inGrid = await s.exec(`return !!document.querySelector('.cal-cell[data-day="'+arguments[0]+'"]')`, [isoDay(t2)]);
    const target2 = inGrid ? t2 : new Date(t2.getFullYear(), t2.getMonth(), t2.getDate() - 2);
    // A real pointer drag (WebDriver actions, not synthetic events on window), and the toast that names the new day
    // (the Week drag's "Moved" toast may still be on screen).
    const geo2 = await s.exec(
      `const b=[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist visit'));const cell=document.querySelector('.cal-cell[data-day="'+arguments[0]+'"]');if(!b||!cell)return null;` +
        `const r=b.getBoundingClientRect();const c=cell.getBoundingClientRect();` +
        `return {g:[Math.round(r.left+r.width/2),Math.round(r.top+r.height/2),Math.round(c.left+c.width/2),Math.round(c.top+c.height/2)],day:new Date(arguments[1],arguments[2],arguments[3]).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'})}`,
      [isoDay(target2), target2.getFullYear(), target2.getMonth(), target2.getDate()],
    );
    check(!!geo2, `month drag setup: the chip or the ${isoDay(target2)} cell is missing`);
    if (geo2) {
      const [x0, y0, x1, y1] = geo2.g;
      const acts = [{ type: 'pointerMove', duration: 0, x: x0, y: y0, origin: 'viewport' }, { type: 'pointerDown', button: 0 }];
      for (let i = 1; i <= 10; i++) acts.push({ type: 'pointerMove', duration: 50, x: Math.round(x0 + ((x1 - x0) * i) / 10), y: Math.round(y0 + ((y1 - y0) * i) / 10), origin: 'viewport' });
      acts.push({ type: 'pause', duration: 100 }, { type: 'pointerUp', button: 0 });
      await s.actions([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: acts }]);
      await u.waitText(`Moved “Dentist visit” to ${geo2.day}`, 8000).catch(() => check(false, `no "Moved … to ${geo2.day}" toast after dragging in Month`));
    }
    await waitFor(async () => {
      const evs = await call(s, 'calendar_events', { from: isoDay(new Date(target2.getTime() - 3 * 864e5)), to: isoDay(new Date(target2.getTime() + 3 * 864e5)) });
      const d = evs.find((e) => e.title === 'Dentist visit');
      return d && isoDay(new Date(d.start)) === isoDay(target2) ? d : null;
    }, 6000, 'the event on the day dropped on').catch(() => check(false, `the Month drag did not move the event to ${isoDay(target2)}`));
    await sleep(600);
    const remsAfter = await call(s, 'reminder_list', { from: Date.now() - 864e5, to: Date.now() + 30 * 864e5 });
    const followed = remsAfter.find((x) => x.id === anchored?.id);
    const days = Math.round((target2 - new Date(target.slice(0, 4), Number(target.slice(5, 7)) - 1, Number(target.slice(8, 10)))) / 864e5);
    const mon = target2.toLocaleDateString('en-US', { month: 'short' });
    check(
      followed && anchored && Math.abs(followed.fireAt - (anchored.fireAt + days * 864e5)) < 2 * 3600e3 && followed.text.includes(`${mon} ${target2.getDate()}, 14:00`),
      `after moving the event ${days} day(s) the reminder is ${JSON.stringify(followed)} (was ${JSON.stringify(anchored)})`,
    );
    await sleep(600);
    const rail2 = await s.exec(`return document.querySelector('.cal-rail .cal-rems')?.innerText||''`);
    check(rail2.includes(`${mon} ${target2.getDate()}, 14:00`), `the rail still shows the old date: ${rail2}`);
    // fix1 e2e-a#10: a reminder's time never runs into its day ("Fri, Dec 4 4 PM"): a separator, and minutes always.
    const whens = await s.exec(`return [...document.querySelectorAll('.cal-rail .cal-rem-when')].map(e=>e.textContent.trim())`);
    check(whens.length > 0 && whens.every((w) => / · \d{1,2}:\d{2}( [AP]M)?$/.test(w)), `reminder times in the rail: ${JSON.stringify(whens)}`);

    // ── fix1 e2e-b#1: dragging works with the event's details open. A real pointer drag (WebDriver actions) from the
    // chip, whose path and drop point pass under the details popover: the popover closes as the drag starts and the
    // event lands on the day under the pointer.
    await s.exec(`[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist visit'))?.click()`);
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cal-details')`)) ? true : null), 5000, 'the details popover').catch(() => check(false, 'the details popover did not open for the popover drag'));
    await sleep(500);
    const t3 = new Date(target2.getFullYear(), target2.getMonth(), target2.getDate() + 1);
    const t3In = await s.exec(`return !!document.querySelector('.cal-cell[data-day="'+arguments[0]+'"]')`, [isoDay(t3)]);
    const target3 = t3In ? t3 : new Date(target2.getFullYear(), target2.getMonth(), target2.getDate() - 1);
    const geo = await s.exec(
      `const b=[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist visit'));const cell=document.querySelector('.cal-cell[data-day="'+arguments[0]+'"]');if(!b||!cell)return null;` +
        `const r=b.getBoundingClientRect();const c=cell.getBoundingClientRect();const pop=document.querySelector('.emp-popover');const x1=Math.round(c.left+c.width/2),y1=Math.round(c.top+c.height/2);` +
        `const p=pop&&pop.getBoundingClientRect();return {g:[Math.round(r.left+r.width/2),Math.round(r.top+r.height/2),x1,y1],open:!!pop,covered:!!p&&x1>=p.left&&x1<=p.right&&y1>=p.top&&y1<=p.bottom}`,
      [isoDay(target3)],
    );
    check(geo?.open, `the details popover is not open before the drag: ${JSON.stringify(geo)}`);
    if (geo) {
      const [x0, y0, x1, y1] = geo.g;
      const acts = [{ type: 'pointerMove', duration: 0, x: x0, y: y0, origin: 'viewport' }, { type: 'pointerDown', button: 0 }];
      for (let i = 1; i <= 10; i++) acts.push({ type: 'pointerMove', duration: 50, x: Math.round(x0 + ((x1 - x0) * i) / 10), y: Math.round(y0 + ((y1 - y0) * i) / 10), origin: 'viewport' });
      acts.push({ type: 'pause', duration: 100 }, { type: 'pointerUp', button: 0 });
      await s.actions([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: acts }]);
      const landed = await waitFor(async () => {
        const evs = await call(s, 'calendar_events', { from: isoDay(new Date(target3.getTime() - 3 * 864e5)), to: isoDay(new Date(target3.getTime() + 3 * 864e5)) });
        const d = evs.find((e) => e.title === 'Dentist visit');
        return d && isoDay(new Date(d.start)) === isoDay(target3) ? d : null;
      }, 6000, 'the event on the day dropped on').catch(() => null);
      check(!!landed, `a real drag with the details open did not move the event to ${isoDay(target3)} (drop point under the popover: ${geo.covered})`);
      check(!(await s.exec(`return !!document.querySelector('.emp-popover .cal-details, .cal-details')`)), 'the details popover stayed open after dragging its event');
      await u.shot('calendar-drag-with-details-open');
    }

    // ── a reminder due now fires as a toast (Rust scheduler, every 10 s) and a native notification (D-Bus Notify)
    const row = dv[0]?.link?.id;
    const monLog = join(work, 'dbus-monitor.log');
    let monitor = null;
    try {
      monitor = spawn('dbus-monitor', ['--session', "interface='org.freedesktop.Notifications'"], { stdio: ['ignore', openSync(monLog, 'w'), 'ignore'] });
    } catch {
      monitor = null;
    }
    if (row) {
      await call(s, 'reminder_upsert', { fireAt: Date.now() + 3000, targetKind: 'row', targetId: row, text: 'Leave for the dentist' });
      const fired = await waitFor(async () => ((await u.has('Leave for the dentist')) && (await u.has('Snooze 15 min')) ? true : null), 40000, 'the reminder toast').catch(() => false);
      check(fired === true, 'the due reminder did not show a toast with Snooze');
      await u.shot('reminder-toast');
      if (fired) {
        await u.click('Snooze 15 min');
        await u.waitText('Snoozed for 15 minutes', 8000).catch(() => check(false, 'Snooze gave no confirmation'));
        const list = await call(s, 'reminder_list', { from: Date.now() - 864e5, to: Date.now() + 864e5 });
        const r = list.find((x) => x.text === 'Leave for the dentist');
        check(r && !r.fired && r.fireAt > Date.now() + 10 * 60e3, `snooze did not move the reminder: ${JSON.stringify(r)}`);
      }
    } else check(false, 'Dentist visit has no row link');
    if (monitor) {
      await sleep(500);
      monitor.kill();
      const log = existsSync(monLog) ? readFileSync(monLog, 'utf8') : '';
      // Only when dbus-monitor could watch the bus (it prints the NameAcquired signal first).
      if (/NameAcquired/.test(log)) check(/member=Notify/.test(log) && /Leave for the dentist/.test(log), 'no native notification (D-Bus Notify) for the due reminder');
    }

    // ── new task from the calendar
    await u.click('New event');
    await u.waitText('Add event');
    const hasTasks = await s.exec(`return [...document.querySelectorAll('[role=dialog] label')].some(l=>l.textContent.trim()==='Add to')`);
    check(hasTasks, 'New event has no "Add to" choice although Tasks is installed');
    if (hasTasks) {
      await setField(s, 'Title', 'Plan the trip');
      await setField(s, 'Date', day);
      await setField(s, 'Starts', '16:00');
      await setField(s, 'Ends', '17:00');
      await nativeClick(s, '[role=dialog] .emp-select-trigger');
      await sleep(300);
      await u.click('Tasks', { selector: '[role=option]' });
      await sleep(200);
      check(await clickButton(s, 'Add task', '[role=dialog]'), 'Add task not clickable');
      await u.waitText('Task added');
      const ws = (await call(s, 'workspace_list', {}))[0].id;
      const metas = (await call(s, 'workspace_open', { id: ws })).pages;
      let found = null;
      for (const m of metas.filter((x) => x.kind === 'database' && !x.deletedAt)) {
        const sc = await call(s, 'db_get_schema', { id: m.id });
        const st = sc.properties.find((p) => p.role === 'task.status');
        const sched = sc.properties.find((p) => p.role === 'task.scheduled');
        if (!st || !sched) continue;
        const res = await call(s, 'db_query', { databaseId: m.id, window: { offset: 0, limit: 200 }, reqId: 1 });
        const r = res.rows.find((x) => JSON.stringify(x.values[sc.database.primaryPropId] ?? '').includes('Plan the trip'));
        if (r) found = { status: r.values[st.id]?.v, scheduled: r.values[sched.id]?.v };
      }
      check(found && found.status === 'scheduled' && found.scheduled?.time && new Date(found.scheduled.start).getHours() === 16, `calendar task: ${JSON.stringify(found)}`);
    }

    // ── Agenda: a task due at a time has no end, so it shows one time, not "17:00 – 17:00" (review r2)
    await s.chord([KEY.ctrl], 'k');
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette');
    await s.type(await s.find('.cmdk-input'), 't walk the dog at 5');
    await sleep(900);
    await s.keys(KEY.enter);
    await u.waitText('Added to Tasks', 8000).catch(() => check(false, 'the palette did not add "walk the dog"'));
    await sleep(600);
    await u.click('Agenda', { selector: '[role=radio],button' });
    await sleep(1200);
    const walk = await chips(s, '.cal-agenda-row', 'walk the dog');
    check(walk.length === 1 && /^17:00 walk the dog/.test(walk[0]) && !/17:00 – 17:00/.test(walk[0]), `Agenda row of a task due at 17:00: ${JSON.stringify(walk)}`);
    check(!/(\d\d:\d\d) – \1\b/.test(await s.exec(`return document.querySelector('.cal-agenda')?.innerText||''`)), 'Agenda shows a zero-length range');
    await u.click('Month', { selector: '[role=radio],button' });
    await sleep(900);

    // ── export (.ics) keeps location and notes (EE-09)
    const out = join(work, 'my-events.ics');
    await nativeClick(s, 'button[aria-label="Calendar menu"]');
    await u.click('Export your events', { selector: '[role=menuitem]' });
    await sleep(600);
    // A plain workspace has nothing to protect: no password before the save dialog (r3-x-icsreauth).
    check(!(await s.exec(`return [...document.querySelectorAll('[role=dialog]')].some(d=>/Confirm it/.test(d.innerText))`)), 'plain workspace: the calendar export asked for a password');
    await answerFileDialog(dataHome, out, { save: true });
    await u.waitText('Exported', 10000).catch(() => check(false, 'no "Exported" toast'));
    const ics = existsSync(out) ? readFileSync(out, 'utf8') : '';
    check(/SUMMARY:Dentist visit/.test(ics), 'the export lacks the event');
    check(/LOCATION:Main St 5/.test(ics), 'the export lacks LOCATION');
    check(/DESCRIPTION:Bring card/.test(ics), 'the export lacks DESCRIPTION');

    // ── import a calendar file: its name, one-day all-day event, rename, remove (EE-10, EE-11)
    const d1 = new Date(today.getFullYear(), today.getMonth(), Math.min(today.getDate() + 3, 26));
    const d2 = new Date(d1.getFullYear(), d1.getMonth(), d1.getDate() + 1);
    const fmt = (d) => isoDay(d).replace(/-/g, '');
    const teamPath = join(work, 'team.ics');
    writeFileSync(teamPath, TEAM_ICS.replaceAll('{D0}', fmt(today)).replace('{D1}', fmt(d1)).replace('{D2}', fmt(d2)));
    await nativeClick(s, 'button[aria-label="Calendar menu"]');
    await u.click('Import a calendar file', { selector: '[role=menuitem]' });
    await answerFileDialog(dataHome, teamPath);
    await u.waitText('Imported', 15000).catch(() => check(false, 'no "Imported" toast'));
    await sleep(1000);
    const railNames = await s.exec(`return [...document.querySelectorAll('.cal-rail .cal-src')].map(e=>e.innerText.trim())`);
    check(railNames.includes('Team calendar'), `imported calendar name in the rail: ${JSON.stringify(railNames)}`);
    const offDays = await s.exec(`return [...document.querySelectorAll('.cal-cell')].filter(c=>c.innerText.includes('All-day offsite')).map(c=>c.dataset.day)`);
    check(JSON.stringify(offDays) === JSON.stringify([isoDay(d1)]), `All-day offsite shows on ${JSON.stringify(offDays)} (want ${isoDay(d1)} only)`);
    const imported = (await call(s, 'calendar_events', { from: isoDay(today), to: isoDay(d2) })).find((e) => e.title === 'All-day offsite');
    check(imported && imported.end === isoDay(d1), `imported all-day end ${imported?.end} (want ${isoDay(d1)})`);
    await u.shot('imported');
    // plain search finds the imported event and opens it on the calendar (EE-25)
    await s.chord([KEY.ctrl], 'k');
    await waitFor(async () => ((await s.exec(`return !!document.querySelector('.cmdk-input')`)) ? true : null), 5000, 'the palette');
    await s.type(await s.find('.cmdk-input'), 'standup');
    await sleep(1200); // let the last keystroke's results land (earlier ones are for "s", "st", …)
    const evItems = await waitFor(async () => {
      const l = await s.exec(`return [...document.querySelectorAll('[cmdk-group]')].flatMap(g=>{const h=(g.querySelector('[cmdk-group-heading]')?.innerText||'').trim();return [...g.querySelectorAll('.cmdk-item')].map(i=>h+' | '+i.innerText.replace(/\\s+/g,' ').trim())})`);
      return l.some((x) => x.startsWith('Events | Standup imported')) ? l : null;
    }, 8000, 'the Standup event in search').catch(() => null);
    check(!!evItems, 'plain search does not find the imported event');
    if (evItems) {
      check(evItems.some((x) => /Events \| Standup imported.*Team calendar/.test(x)), `event hit lacks its calendar: ${JSON.stringify(evItems)}`);
      await s.exec(`[...document.querySelectorAll('.cmdk-item')].find(i=>i.innerText.includes('Standup imported')).click()`);
      await waitFor(async () => ((await s.exec(`return (document.querySelector('.cal-details')?.innerText||'').includes('Standup imported')`)) ? true : null), 8000, 'the event details from search').catch(() => check(false, 'choosing the event in search did not open it on the calendar'));
      check(await u.has('Room 4'), 'the event opened from search lacks its location');
      await s.keys(KEY.escape);
      await sleep(300);
    }
    // rename
    await nativeClick(s, '.cal-rail button[aria-label="Team calendar options"]');
    await sleep(300);
    await u.click('Rename', { selector: '[role=menuitem]' });
    await u.waitText('Rename calendar');
    await setField(s, 'Name', 'Work team');
    check(await clickButton(s, 'Rename', '[role=dialog]'), 'Rename not clickable');
    await u.waitText('Calendar renamed');
    await sleep(500);
    const cals = await call(s, 'ics_calendar_list', {});
    check(cals.length === 1 && cals[0].name === 'Work team', `after rename: ${JSON.stringify(cals)}`);
    check(await s.exec(`return [...document.querySelectorAll('.cal-rail .cal-src')].some(e=>e.innerText.trim()==='Work team')`), 'the rail does not show the new name');
    // the imported event's details name the calendar, not an id, and offer Remind me (review r2)
    await s.exec(`[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('All-day offsite'))?.click()`);
    await sleep(600);
    check(await s.exec(`return (document.querySelector('.cal-details')?.innerText||'').includes('Work team')`), 'imported event details do not name its calendar');
    const canRemind = await s.exec(`return !!document.querySelector('.cal-details [data-remind-me]')`);
    check(canRemind, 'an imported event offers no Remind me');
    if (canRemind) {
      await nativeClick(s, '.cal-details [data-remind-me]');
      await sleep(400);
      const picked = await s.exec(`const m=[...document.querySelectorAll('[role=menuitem]')].find(e=>/^The day before|^On the day/.test(e.innerText.trim()));if(!m)return '';m.click();return m.innerText`);
      check(!!picked, 'no "On the day" choice for an all-day imported event');
      await u.waitText('Reminder set', 8000).catch(() => check(false, 'no "Reminder set" for the imported event'));
      const evRem = (await call(s, 'reminder_list', { from: Date.now() - 864e5, to: Date.now() + 30 * 864e5 })).find((x) => x.targetKind === 'event');
      check(evRem && /^All-day offsite · /.test(evRem.text) && !/Today|Tomorrow/.test(evRem.text), `imported event reminder: ${JSON.stringify(evRem)}`);
    }
    await s.keys(KEY.escape);
    await sleep(300);
    // remove
    await nativeClick(s, '.cal-rail button[aria-label="Work team options"]');
    await sleep(300);
    await u.click('Remove calendar', { selector: '[role=menuitem]' });
    await u.waitText('Remove “Work team”?');
    check(await clickButton(s, 'Remove calendar', '[role=alertdialog],[role=dialog]'), 'Remove calendar confirm not clickable');
    await u.waitText('Removed “Work team”');
    await sleep(800);
    check((await call(s, 'ics_calendar_list', {})).length === 0, 'the calendar is still listed after Remove');
    check(!(await u.has('All-day offsite')), 'imported events still show after Remove');
    const leftover = (await call(s, 'reminder_list', { from: Date.now() - 864e5, to: Date.now() + 30 * 864e5 })).filter((x) => x.targetKind === 'event');
    check(leftover.length === 0, `reminders of the removed calendar's events remain: ${JSON.stringify(leftover)}`);

    // ── delete with Undo
    await s.exec(`[...document.querySelectorAll('.cal-chip')].find(e=>e.innerText.includes('Dentist visit'))?.click()`);
    await u.waitText('Main St 5');
    check(await clickButton(s, 'Delete', '.cal-details'), 'no Delete in the details');
    await u.waitText('Event deleted');
    await sleep(800);
    check((await chips(s, '.cal-chip', 'Dentist visit')).length === 0, 'the deleted event still shows');
    // Its reminders go quiet with it (review r2: they stayed listed and fired for a deleted event).
    const rowId = dv[0]?.link?.id;
    const gone = (await call(s, 'reminder_list', { from: Date.now() - 864e5, to: Date.now() + 30 * 864e5 })).filter((x) => x.targetId === rowId);
    check(gone.length === 0, `reminders of the deleted event are still listed: ${JSON.stringify(gone)}`);
    check(!/Dentist visit/.test(await s.exec(`return document.querySelector('.cal-rail .cal-rems')?.innerText||''`)), 'the rail still lists the deleted event\'s reminder');
    await u.click('Undo');
    await sleep(1500);
    check((await chips(s, '.cal-chip', 'Dentist visit')).length === 1, 'Undo did not bring the event back once');
    const backRems = (await call(s, 'reminder_list', { from: Date.now() - 864e5, to: Date.now() + 30 * 864e5 })).filter((x) => x.targetId === rowId);
    check(backRems.length >= 1, 'Undo did not bring the event\'s reminders back');

    const errs = await u.errors();
    check(!errs.length, `console errors: ${JSON.stringify(errs).slice(0, 600)}`);
  } catch (e) {
    problems.push(`threw: ${e.stack || e.message}`);
    await u.shot('failure').catch(() => undefined);
    const errs = await u.errors().catch(() => []);
    if (errs.length) problems.push(`console errors: ${JSON.stringify(errs).slice(0, 1500)}`);
  } finally {
    await endSession(s);
  }
  // A second app at the same time would hand over to the first (single-instance), so the encrypted run comes after.
  try {
    await encryptedExport({ work, check, shots });
  } finally {
    // Its data and files folders (~40 MB) go with the run; E2E_KEEP=1 keeps them for a look afterwards.
    if (process.env.E2E_KEEP !== '1') for (const d of [dataHome, work]) rmSync(d, { recursive: true, force: true });
  }
  return problems;
}

/**
 * r3-x-icsreauth: in an encrypted workspace the calendar export asks for the password before the save dialog (the
 * .ics file is not encrypted), like page, database and spreadsheet exports; the backend refuses it without that.
 * Its own short session (E2E_PORT + 20, + 21) and data folder.
 */
async function encryptedExport({ work, check, shots }) {
  const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';
  const home = mkdtempSync(join(tmpdir(), 'ultranote-e2e-calenc-'));
  const s = await desktopSession({ app: APP, port: PORT + 20, nativePort: PORT + 21, dataHome: home });
  const u = ui(s, { shotsDir: shots || 'e2e-shots', prefix: 'calendar-enc' });
  try {
    await waitBoot(s, u);
    await onboardEncrypted(s, u, { apps: [], password: PASSWORD });
    await u.clearErrors();
    const status = await call(s, 'vault_status', {});
    check(!!status.encrypted && !(status.reauthValidUntil && status.reauthValidUntil > Date.now()), `encrypted export: precondition (encrypted, not confirmed yet): ${JSON.stringify({ encrypted: status.encrypted, until: status.reauthValidUntil })}`);
    // The backend refuses a plaintext export without the password (checked before the save grant is used).
    const wsRoot = (await call(s, 'workspace_list', {}))[0];
    const anyPage = (await call(s, 'page_create', { workspaceId: wsRoot.id, parentId: null, kind: 'doc', title: 'Agenda notes' })).meta?.id;
    const r = await ipc(s, 'ics_export', { source: { pageIds: [anyPage] }, grantId: '0123456789abcdef0123456789abcdef' });
    check(r.err?.code === 'REAUTH_REQUIRED', `ics_export without the password: ${JSON.stringify(r)}`);

    await u.route('#/calendar');
    await u.waitText('New event');
    await sleep(600);
    await u.click('New event');
    await u.waitText('Add event');
    await setField(s, 'Title', 'Locked away');
    await setField(s, 'Date', isoDay(new Date()));
    await sleep(200);
    check(await clickButton(s, 'Add event', '[role=dialog]'), 'encrypted: Add event button not clickable');
    await u.waitText('Event added');
    await sleep(600);
    await nativeClick(s, 'button[aria-label="Calendar menu"]');
    await u.click('Export your events', { selector: '[role=menuitem]' });
    let asked = false;
    for (let i = 0; i < 25 && !asked; i++) {
      asked = await s.exec(`return [...document.querySelectorAll('[role=dialog]')].some(d=>/Confirm it/.test(d.innerText))`);
      if (!asked) await sleep(200);
    }
    const early = appWindow(home, /save|export|calendar|\.ics/i);
    await u.shot('export-asks-first');
    check(asked, 'encrypted: the calendar export did not ask "Confirm it’s you" before saving');
    check(!early, 'encrypted: the save dialog opened before the password was asked for');
    if (asked) {
      await u.fill('Password', PASSWORD);
      await u.click('Confirm', { within: '[role=dialog]', selector: 'button' });
      const out = join(work, 'locked-events.ics');
      await answerFileDialog(home, out, { save: true });
      await u.waitText('Exported', 10000).catch(() => check(false, 'encrypted: no "Exported" toast after confirming'));
      const ics = existsSync(out) ? readFileSync(out, 'utf8') : '';
      check(/SUMMARY:Locked away/.test(ics), 'encrypted: the confirmed export lacks the event');
    }
    const errs = await u.errors();
    check(!errs.length, `encrypted: console errors: ${JSON.stringify(errs).slice(0, 600)}`);
  } catch (e) {
    check(false, `encrypted export threw: ${e.stack || e.message}`);
    await u.shot('enc-failure').catch(() => undefined);
  } finally {
    await endSession(s);
    if (process.env.E2E_KEEP !== '1') rmSync(home, { recursive: true, force: true });
  }
}
