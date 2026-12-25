// Idle gate (1.0 brief §4 "No idle loops: nothing animates when nothing changes", §5 "no idle CPU"; CRT-11) on the
// desktop app: after a screen settles, 3s without input must schedule no animation frames, no sub-second timers and no
// infinite animations. Screens: Home, a document, a database, a spreadsheet (also after Ctrl+C, the copy marquee),
// Money, Calendar, the Settings dialog, and the lock screen of an encrypted workspace.
// The counters come from scripts/gates/idle-probe.mjs (installed before each screen mounts); CPU of the app and its
// web process is reported alongside (not asserted: the machine is shared). Home is also held to DOM mutations: the
// first window allows a few (one reload of Home's data may change a figure) but none that write a value back to what
// it already was (re-render churn, R6: the capture field rewriting its input on every Home render), and a second
// window allows none at all.
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, onboardEncrypted, endSession, waitHome, holdDevReloads, waitUnlockFollowUp } from '../lib/flows.mjs';
import { installIdleProbe, idleWindow, formatIdle } from '../../gates/idle-probe.mjs';
import { startMutationLog, mutationLog, describeMutations } from '../lib/mutations.mjs';

/** DOM mutation records allowed in Home's first idle window: one reload of its data may change a figure or two. */
const HOME_FIRST_MUTATIONS = 6;

export const name = 'motion-idle';

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 6010);
  const problems = [];
  const report = [];
  const verbose = !!process.env.E2E_VERBOSE;

  const check = async (s, label) => {
    const r = await idleWindow(s, { ms: 3000, settleMs: 1200 });
    const line = formatIdle(label, r);
    report.push(line);
    if (verbose) console.log(`  ${line}`);
    if (r.raf > 0) problems.push(`${label}: ${r.raf} animation frames in 3s idle\n${line}`);
    if (r.subSecondTimers > 0) problems.push(`${label}: ${r.subSecondTimers} sub-second timers in 3s idle\n${line}`);
    if (r.infinite.length) problems.push(`${label}: ${r.infinite.length} infinite animations while idle\n${line}`);
    return r;
  };

  // ── Plain workspace: every screen but the lock screen.
  {
    const s = await desktopSession({ port, nativePort: port + 1 });
    const u = ui(s, { shotsDir: shots, prefix: name });
    try {
      await waitBoot(s, u);
      await onboardPlain(s, u, { apps: ['Money'] });
      // The backend's one-off work 3 s after the unlock (the month's net-worth snapshot, with Money installed) makes Home
      // reload once; on a fast release run that landed inside Home's idle window, whose 300 ms reload debounces then
      // counted as idle timers. Measure once it is over: a reload after a real change is not an idle loop.
      const followUp = await waitUnlockFollowUp(s);
      report.push(`after the unlock's follow-up work: waited ${followUp.waited} ms, last data event at ${followUp.lastEvent ?? 'none'} ms`);
      await installIdleProbe(s);
      const go = async (hash) => {
        await s.exec('location.hash=arguments[0]', [hash]);
        await sleep(400);
      };
      // Home (via another route, so Home mounts after the probe is installed).
      await go('#/calendar');
      await go('#/home');
      await waitHome(s);
      // MOT-01's case: sections with no rows (a fresh workspace has no projects and no spreadsheets) mount a PageTree
      // with an empty list, which used to retry its measurement every frame. They must be on screen for this check.
      const empty = await s.exec(`return [...document.querySelectorAll('aside.emp-sidebar *')].filter(e=>e.children.length===0&&/^Add a (project|spreadsheet)/.test(e.textContent.trim())).length`);
      if (empty < 1) problems.push('Home: no empty sidebar section on screen (the idle check needs one: MOT-01)');
      // K8: the first window may see one reload of Home's data (the session's first upkeep pass fills an app's
      // calculated columns), so it allows a few mutation records, but none that write an attribute or text back to the
      // value it had: that is a re-render with nothing to show (R6, the capture field's input), and it repeats on
      // every reload. The log covers the settle time too: nothing is typed or clicked in it either.
      await startMutationLog(s);
      const home = await check(s, 'Home');
      const log = await mutationLog(s);
      const churn = log ? log.churn.reduce((n, c) => n + c.n, 0) : 0;
      if (home.muts > HOME_FIRST_MUTATIONS || churn > 0) {
        const why = churn > 0 ? `${churn} wrote a value back to what it already was (re-render churn, counted from the settle on): ${describeMutations(log.churn)}` : `most: ${describeMutations(log && log.top)}`;
        problems.push(`Home: ${home.muts} DOM mutations in the first 3s idle window (allowed ${HOME_FIRST_MUTATIONS}); ${why}`);
      }
      // Nothing on Home keeps changing the page: a second idle window has no DOM mutations at all.
      {
        const again = await idleWindow(s, { ms: 3000, settleMs: 300 });
        const line = formatIdle('Home (again)', again);
        report.push(line);
        if (verbose) console.log(`  ${line}`);
        if (again.muts > 0) problems.push(`Home: ${again.muts} DOM mutations in a second 3s idle window (something keeps changing the page)\n${line}`);
      }
      // A document.
      await u.click('Getting Started', { within: 'aside.emp-sidebar' });
      await u.waitText('Getting Started');
      await check(s, 'Document');
      // A database: the Tasks app's own database.
      await u.click('Tasks', { within: 'aside.emp-sidebar' });
      await u.waitText('Open database', 15000);
      await u.click('Open database');
      await sleep(1500);
      if (!(await s.exec(`return !!document.querySelector('.edb-table, .edb-board, .edb-list')`))) problems.push('the Tasks database did not open');
      await check(s, 'Database');
      // A spreadsheet: a new one from the sidebar.
      await go('#/home');
      await waitHome(s);
      await u.click('New spreadsheet');
      await sleep(2500);
      const sheet = await s.exec(`return !!document.querySelector('.emp-sheet-page canvas, .emp-sheet-scroll')`);
      if (!sheet) problems.push('the new spreadsheet did not open');
      else {
        await check(s, 'Spreadsheet');
        // The copy marquee must not keep a frame loop going (CRT-01).
        await s.exec(`(document.querySelector('.emp-sheet-scroll')||document.body).focus()`);
        await s.chord([KEY.ctrl], 'c');
        await sleep(300);
        await check(s, 'Spreadsheet after Ctrl+C');
        await s.keys(KEY.escape);
      }
      // Money.
      await u.click('Money', { within: 'aside.emp-sidebar' });
      await u.waitText('Overview', 15000);
      await check(s, 'Money');
      // Calendar.
      await go('#/calendar');
      await check(s, 'Calendar');
      // Settings (a dialog over the page).
      await go('#/settings/general');
      await u.waitText('Settings', 15000);
      await check(s, 'Settings');
      await s.keys(KEY.escape);
      await u.shot('plain-end');
      const errs = await u.errors();
      problems.push(...errs.map((e) => `console: ${e}`));
    } finally {
      await endSession(s);
    }
  }

  // ── Encrypted workspace: the lock screen.
  {
    const s = await desktopSession({ port, nativePort: port + 1 });
    const u = ui(s, { shotsDir: shots, prefix: name });
    try {
      await waitBoot(s, u);
      await onboardEncrypted(s, u, { apps: [], tasks: false });
      await s.chord([KEY.ctrl, KEY.shift], 'l');
      const t0 = Date.now();
      while (Date.now() - t0 < 20000) {
        if (await s.exec(`return /Enter your password to unlock/.test(document.body.innerText)`).catch(() => false)) break;
        await sleep(300);
      }
      await holdDevReloads(s);
      await installIdleProbe(s);
      await check(s, 'Lock screen');
      await u.shot('lock');
    } finally {
      await endSession(s);
    }
  }

  if (verbose && !problems.length) console.log(report.join('\n'));
  return problems;
}
