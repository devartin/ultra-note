// Shell, vault and settings fixes of fix round 1, on the real Rust backend (an encrypted workspace):
//
//   - walk-enc#9: the strength word agrees with the time, on the scale Settings › About uses: "BlueKettle42" (~1 hour)
//     is "Very weak" and refused (Continue says why; Rust refuses it too), "correct horse battery" (~5 years) is
//     "Fair" and accepted, a long passphrase is "Strong"; About's table shows the same words for its times;
//   - walk-enc#4: a toast raised on the first-run stage (Copy on "Save your recovery key") is painted above the stage;
//   - walk-enc#20e: unlocking with the recovery key and a new password says the password changed (a visible toast);
//   - walk-enc#5: after Hide sidebar / Show sidebar is clicked, the counterpart's tooltip does not pop up and stay;
//   - K6: the menu highlight plate sits on the highlighted item after the menu's open animation and after the items
//     move (a style write, a CSS transition);
//   - K4: at the app's 120% and 140% zoom the main column meets the sidebar (no gap) and nothing scrolls sideways;
//   - walk-enc#17: the keyboard shortcuts overlay shows no macOS symbols on Linux;
//   - walk-enc#14: Restore from Trash names the sidebar section the page went back to ("Back in Documents.");
//   - walk-plain#3 / walk-enc#20d: Connections says keys are encrypted (this workspace is), and the Google import step
//     explains the setup without "your own Google Cloud client".
//
// Port: E2E_PORT (default 4746; the native port is E2E_PORT + 1).
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { endSession, waitBoot, waitHome } from '../lib/flows.mjs';
import { exactFill, nativeClick, pointer, releaseActions } from '../lib/shell.mjs';

export const name = 'shell-fix1';

const APP = process.env.ULTRANOTE_BIN || '/home/user/ultra-note/target/devurl/debug/emp-app';
const PASSWORD = 'plinth-ocelot-marzipan-quaver-87';
const NEW_PASSWORD = 'lantern-orchid-pebble-saffron-52';

async function until(fn, ms = 8000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await fn().catch(() => null);
    if (v) return v;
    await sleep(150);
  }
  return v;
}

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

/** The meter's word and the line beside it. */
const meter = (s) =>
  s.exec(`const m=document.querySelector('[role=meter]');if(!m)return null;const line=m.parentElement?.parentElement?.querySelector('.emp-strength');return {word:(m.getAttribute('aria-label')||'').replace(/^Password strength: ?/,''),line:line?(line.title||line.textContent.trim()):''}`);

/** Is the toast whose text matches painted (the topmost element at its centre is inside it)? */
const toastPainted = (s, re) =>
  s.exec(
    `const t=[...document.querySelectorAll('.emp-toast')].find(e=>new RegExp(arguments[0]).test(e.textContent));if(!t)return {found:false};const r=t.getBoundingClientRect();const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {found:true,painted:!!top&&!!top.closest('.emp-toast'),top:top?String(top.className).slice(0,40):null}`,
    [re],
  );

/** A visible tooltip, if any. */
const openTip = (s) =>
  s.exec(`const t=[...document.querySelectorAll('.emp-tip')].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'&&Number(getComputedStyle(e).opacity)>0.05});return t?t.textContent.trim():null`);

/** The glide plate against the highlighted item of the open menu. */
const plateVsItem = (s) =>
  s.exec(
    `const host=document.querySelector('[role=menu]');if(!host)return null;const plate=host.querySelector('.emp-glide');const it=host.querySelector('[data-highlighted]');if(!plate||!it)return null;const a=plate.getBoundingClientRect(),b=it.getBoundingClientRect();return {on:plate.hasAttribute('data-on'),dx:Math.abs(a.left-b.left),dy:Math.abs(a.top-b.top),dw:Math.abs(a.width-b.width),dh:Math.abs(a.height-b.height)}`,
  );
const onItem = (v) => !!v && v.on && v.dx < 1 && v.dy < 1 && v.dw < 1 && v.dh < 1;

/** The sidebar/main seam and sideways scrolling at the current zoom. */
const seam = (s) =>
  s.exec(
    `const a=document.querySelector('aside.emp-sidebar');const m=document.querySelector('main.emp-main');const ar=a.getBoundingClientRect(),mr=m.getBoundingClientRect();const se=document.scrollingElement;window.scrollTo(40,40);const win=[scrollX,scrollY];window.scrollTo(0,0);` +
      `const side=[];for(const e of document.querySelectorAll('body *')){if(!/auto|scroll/.test(getComputedStyle(e).overflowX))continue;const l=e.scrollLeft;e.scrollLeft=40;if(e.scrollLeft!==l)side.push(String(e.className).slice(0,30));e.scrollLeft=l}` +
      `return {zoom:getComputedStyle(document.documentElement).zoom,state:a.dataset.state,gap:a.dataset.state==='closed'?mr.left:mr.left-ar.right,right:mr.right-innerWidth,win,side}`,
  );

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 4746);
  const problems = [];
  const check = (ok, msg) => {
    if (!ok) problems.push(msg);
  };
  const s = await desktopSession({ app: APP, port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  // Password fields are filled with exactFill: `u.fill` alone could leave the old text in front of the new (review
  // fix1-shell r2 #3).
  const refill = exactFill(s, u);
  try {
    await waitBoot(s, u);
    await u.waitText('Welcome to Ultranote', 20000);
    await u.click('Continue');
    await u.waitText('Keep it private?');
    await u.click('Lock with a password');

    // ── walk-enc#9: the word agrees with the time, and Continue with the word.
    const settledMeter = (want) =>
      until(async () => {
        const m = await meter(s);
        return m && m.word && m.line && !/Checking/.test(m.line) && (!want || m.word === want) ? m : null;
      });
    const continueOn = () => s.exec(`const b=[...document.querySelectorAll('.onb-foot button')].find(e=>e.textContent.trim()==='Continue');return !!b&&!b.disabled`);
    await refill('Password', 'BlueKettle42');
    await refill('Confirm password', 'BlueKettle42');
    const weak = await settledMeter('Very weak');
    await u.shot('01-very-weak');
    check(weak?.word === 'Very weak', `"BlueKettle42" is ${JSON.stringify((await meter(s))?.word)} (want "Very weak")`);
    check(/Could be guessed in \d+ (minute|hour)s?/.test(weak?.line ?? ''), `the time for "BlueKettle42": ${weak?.line}`);
    await sleep(300);
    // Continue is never greyed out without a reason: pressing it says why this password is refused, and goes nowhere.
    await u.click('Continue', { within: '.onb-foot' });
    await u.waitText('This one is too easy to guess', 4000).catch(() => problems.push('Continue does not say why "BlueKettle42" is refused'));
    check(await u.has('Keep it private?'), '"BlueKettle42" was accepted, which falls in under an hour');
    // The word comes from Rust's own estimate (guessesLog10), below the policy's month floor (≈ 10^12.43 guesses).
    const est = await call(s, 'password_strength', { password: 'BlueKettle42' }).catch((e) => ({ error: String(e) }));
    check(typeof est?.guessesLog10 === 'number' && est.guessesLog10 < 12.43 && est.score === 3, `password_strength("BlueKettle42") from Rust: ${JSON.stringify(est)}`);
    await refill('Password', 'correct horse battery');
    await refill('Confirm password', 'correct horse battery');
    const fair = await settledMeter('Fair');
    await u.shot('01b-fair');
    check(fair?.word === 'Fair', `"correct horse battery" is ${JSON.stringify((await meter(s))?.word)} (want "Fair")`);
    check(/Would take \d+ years? to guess/.test(fair?.line ?? ''), `the time for "correct horse battery": ${fair?.line}`);
    check(!!(await until(continueOn, 4000)), 'Continue is off for "correct horse battery", which is Fair (Fair is enough)');
    await refill('Password', PASSWORD);
    const strong = await until(async () => {
      const m = await meter(s);
      return m && m.word === 'Strong' ? m : null;
    });
    check(strong?.word === 'Strong', `a 5-word passphrase is ${JSON.stringify((await meter(s))?.word)} (want "Strong")`);
    await refill('Confirm password', PASSWORD);
    await until(() => s.exec(`const b=[...document.querySelectorAll('.onb-foot button')].find(e=>e.textContent.trim()==='Continue');return !!b&&!b.disabled`), 10000);
    await u.click('Continue', { within: '.onb-foot' });
    await u.waitText('Save your recovery key', 30000);
    const words = await s.exec(`return [...document.querySelectorAll('.emp-words .emp-word-t')].map(e=>e.textContent.trim())`);
    check(words.length === 24, `24 recovery words (${words.length})`);

    // ── walk-enc#4: a toast on the first-run stage is painted above it.
    // A real click (the clipboard write needs a user gesture).
    await s.exec(`document.querySelectorAll('[data-fix1-tap]').forEach(e=>e.removeAttribute('data-fix1-tap'));const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Copy');if(b)b.setAttribute('data-fix1-tap','')`);
    await nativeClick(s, 'button[data-fix1-tap]');
    const copyToast = await until(() => toastPainted(s, 'Clipboard|[Cc]opied').then((v) => (v.found ? v : null)), 6000);
    await u.shot('02-copy-toast');
    check(!!copyToast?.found, 'no toast after Copy on the recovery key step');
    check(!!copyToast?.painted, `the Copy toast is hidden behind the first-run stage (topmost: ${copyToast?.top})`);

    await u.click("I've saved my recovery key");
    await u.click('Start using Ultranote');
    await waitHome(s);
    await sleep(800);

    // ── walk-enc#20e: unlocking with the recovery key and a new password says so.
    await s.chord([KEY.ctrl, KEY.shift], 'l');
    await u.waitText('Use recovery key', 20000);
    await u.click('Use recovery key');
    await u.waitText('Unlock with your recovery key');
    await s.exec(
      `const el=document.querySelector('input[aria-label="Word 1"]');el.focus();const dt=new DataTransfer();dt.setData('text/plain',arguments[0]);el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))`,
      [words.join(' ')],
    );
    await sleep(300);
    await refill('New password', NEW_PASSWORD);
    await refill('Confirm new password', NEW_PASSWORD);
    await until(() => s.exec(`const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Unlock and set new password');return !!b&&!b.disabled`), 10000);
    await u.click('Unlock and set new password');
    const changed = await until(() => toastPainted(s, 'Password changed').then((v) => (v.found ? v : null)), 20000);
    await u.shot('03-password-changed');
    check(!!changed?.found, 'no confirmation after unlocking with the recovery key and a new password');
    check(!!changed?.painted, `the "Password changed" toast is not visible (topmost: ${changed?.top})`);
    await waitHome(s, 20000).catch(() => undefined);
    await sleep(1500);

    // ── walk-enc#9 in Rust: a new password guessed in under a month is refused, whatever zxcvbn's score.
    const refused = await ipc(s, 'vault_change_password', { oldPassword: NEW_PASSWORD, newPassword: 'BlueKettle42' });
    check(refused?.err?.code === 'INVALID' && /too easy to guess/.test(refused.err.message ?? ''), `vault_change_password to "BlueKettle42": ${JSON.stringify(refused)}`);

    // ── walk-enc#9: About's "How strong is my password?" uses the meter's words for its times.
    await u.route('#/settings/about');
    await until(() => s.exec(`return !!document.querySelector('.st-table .st-strength-word')`), 10000);
    const table = await s.exec(
      `return [...(document.querySelector('.st-table:has(.st-strength-word)')?.querySelectorAll('tbody tr') ?? [])].map(r=>({pw:r.cells[0].innerText.trim(),word:r.querySelector('.st-strength-word')?.textContent.trim(),bars:r.querySelectorAll('.st-strength-bar i[data-on]').length,time:r.cells[2]?.innerText.trim()}))`,
    );
    const row = (re) => table.find((r) => re.test(r.pw));
    check(row(/8 lowercase/)?.word === 'Weak' && row(/8 lowercase/)?.bars === 1, `About: 8 lowercase letters ${JSON.stringify(row(/8 lowercase/))} (want Weak, 1 bar)`);
    check(row(/4 random/)?.word === 'Good' && row(/4 random/)?.bars === 3, `About: 4 random dictionary words ${JSON.stringify(row(/4 random/))} (want Good, 3 bars)`);
    check(row(/Leaked/)?.word === 'Very weak' && row(/6 random/)?.word === 'Strong', `About table words: ${JSON.stringify(table)}`);
    await s.keys(KEY.escape);
    await sleep(400);

    // ── walk-enc#5: no stuck tooltip on the counterpart after Hide / Show sidebar.
    await nativeClick(s, 'aside.emp-sidebar button[aria-label="Hide sidebar"]');
    await pointer(s, port, [{ type: 'pointerMove', x: 700, y: 420, duration: 0 }]);
    await releaseActions(s, port);
    await sleep(1400);
    const tipAfterHide = await openTip(s);
    const focusAfterHide = await s.exec(`return document.activeElement?.getAttribute('aria-label') ?? null`);
    await u.shot('04-after-hide');
    check(!tipAfterHide, `after Hide sidebar a tooltip stays up away from the pointer: ${JSON.stringify(tipAfterHide)} (focus on ${focusAfterHide})`);
    await nativeClick(s, '.emp-topbar button[aria-label="Show sidebar"]');
    await pointer(s, port, [{ type: 'pointerMove', x: 700, y: 420, duration: 0 }]);
    await releaseActions(s, port);
    await sleep(1400);
    const tipAfterShow = await openTip(s);
    check(!tipAfterShow, `after Show sidebar a tooltip stays up away from the pointer: ${JSON.stringify(tipAfterShow)}`);
    // Keyboard focus still shows it: Tab onto the Hide sidebar button.
    await s.exec(`document.querySelector('aside.emp-sidebar button[aria-label="Hide sidebar"]')?.blur()`);

    // ── K6: the highlight plate follows the highlighted item.
    await nativeClick(s, 'aside.emp-sidebar .emp-sb-new');
    await s.keys(KEY.down);
    await sleep(500);
    const settled = await plateVsItem(s);
    check(onItem(settled), `the highlight plate is off its item after the menu opened: ${JSON.stringify(settled)}`);
    await s.exec(`const f=document.querySelector('[role=menu] [role=menuitem]');f.style.marginTop='20px'`);
    await s.execAsync(`const d=arguments[arguments.length-1];requestAnimationFrame(()=>requestAnimationFrame(()=>d(1)))`);
    const afterWrite = await plateVsItem(s);
    check(onItem(afterWrite), `the highlight plate stayed behind when the items moved (style write): ${JSON.stringify(afterWrite)}`);
    await s.exec(`const f=document.querySelector('[role=menu] [role=menuitem]');f.style.transition='margin-top 160ms linear';f.style.marginTop='0px'`);
    await sleep(450);
    const afterTransition = await plateVsItem(s);
    check(onItem(afterTransition), `the highlight plate stayed behind after a transition moved the items: ${JSON.stringify(afterTransition)}`);
    // Events only, no timer: a still, open menu measures nothing (no plate writes, no animation frames asked for).
    const idle = await s.execAsync(
      `const d=arguments[arguments.length-1];const plate=document.querySelector('[role=menu] .emp-glide');let writes=0,frames=0;` +
        `const mo=new MutationObserver((r)=>{writes+=r.length});if(plate)mo.observe(plate,{attributes:true});` +
        `const raf=window.requestAnimationFrame;window.requestAnimationFrame=(cb)=>{frames++;return raf.call(window,cb)};` +
        `setTimeout(()=>{mo.disconnect();window.requestAnimationFrame=raf;d({plate:!!plate,writes,frames})},1000)`,
    );
    console.log(`  K6 idle (menu open and still, 1 s): ${JSON.stringify(idle)}`);
    check(idle?.plate && idle.writes === 0, `the highlight plate is rewritten while the menu is still: ${JSON.stringify(idle)}`);
    await s.keys(KEY.escape);
    await sleep(300);

    // ── K4: zoom 120% and 140%, sidebar shown and hidden.
    for (const hidden of [false, true]) {
      if (hidden) {
        await s.chord([KEY.ctrl], '\\');
        await sleep(700);
      }
      for (const steps of [2, 4]) {
        await s.chord([KEY.ctrl], '0');
        for (let i = 0; i < steps; i++) await s.chord([KEY.ctrl], '=');
        await sleep(500);
        const v = await seam(s);
        check(Math.abs(v.gap) < 0.6 && Math.abs(v.right) < 0.6, `zoom ${v.zoom} (sidebar ${v.state}): main column ${v.gap.toFixed(1)}px off the sidebar, ${v.right.toFixed(1)}px past the window`);
        check(v.win[0] === 0 && v.win[1] === 0 && v.side.length === 0, `zoom ${v.zoom} (sidebar ${v.state}): the page scrolls (${JSON.stringify(v.win)}, sideways: ${v.side.join(', ')})`);
        if (steps === 4) await u.shot(`05-zoom-140-${hidden ? 'hidden' : 'shown'}`);
      }
    }
    await s.chord([KEY.ctrl], '0');
    await s.chord([KEY.ctrl], '\\');
    await sleep(600);

    // ── walk-enc#17: no macOS symbols in the shortcuts overlay on Linux.
    await s.chord([KEY.ctrl], '/');
    await u.waitText('Keyboard shortcuts', 6000);
    const overlay = await s.exec(`return document.querySelector('[role=dialog]')?.innerText ?? ''`);
    check(!/[⌘⌥⇧]/.test(overlay), `the shortcuts overlay shows macOS symbols on Linux: ${(overlay.match(/.{0,30}[⌘⌥⇧].{0,10}/) || [''])[0]}`);
    check(/Switch tab in an app/.test(overlay), 'the shortcuts overlay lists "Switch tab in an app"');
    await s.keys(KEY.escape);
    await sleep(300);

    // ── walk-enc#14: Restore names the section the page went back to.
    const ws = (await call(s, 'workspace_list', {}))[0].id;
    const doc = (await call(s, 'page_create', { workspaceId: ws, parentId: null, kind: 'doc', title: 'Old notes' })).meta;
    await call(s, 'page_delete', { ids: [doc.id] });
    await u.route('#/trash');
    await u.waitText('Old notes', 10000);
    await sleep(400);
    await s.exec(`[...document.querySelectorAll('.emp-trash-row')].find(r=>r.innerText.includes('Old notes')).querySelector('button').click()`);
    await u.waitText('Restored “Old notes”', 8000);
    const restored = await s.exec(`return [...document.querySelectorAll('.emp-toast')].map(t=>t.innerText.replace(/\\s+/g,' ')).join(' | ')`);
    await u.shot('06-restored');
    check(/Back in Documents\./.test(restored) && !/top level of Pages/.test(restored), `Restore toast: ${restored}`);

    // ── walk-plain#3 (encrypted side) and walk-enc#20d: Connections says keys are encrypted here, and importing
    // from Google before it is set up explains the setup in plain words.
    await u.route('#/settings/connections');
    await until(() => s.exec(`return !!document.querySelector('.st-dialog .st-pane .st-more-toggle')`), 10000);
    await u.click('More options', { within: '.st-pane' });
    await sleep(400);
    await u.click('Saved keys', { within: '.st-pane' });
    await sleep(400);
    const encLine = await s.exec(`return document.querySelector('.st-pane [data-setting="api-keys"]')?.innerText.trim() ?? ''`);
    check(/only while Ultranote is unlocked/.test(encLine) && /stored encrypted/.test(encLine), `Connections line in an encrypted workspace: ${encLine}`);
    await s.exec(`document.querySelector('.st-pane').scrollTop=0;document.querySelector('[data-setting="google"] [aria-label="More for Google"]')?.focus()`);
    await s.keys('\uE007');
    await sleep(400);
    await u.click('A document from a link', { selector: '[role=menuitem]' });
    await u.waitText('First, connect your Google account', 8000).catch(() => problems.push('Import a document did not explain the Google step'));
    const importText = await s.exec(`return document.querySelector('.st-pane')?.innerText ?? ''`);
    await u.shot('07-import-google-step');
    check(!/Google Cloud client|explains it in two sentences/.test(importText), `the Google import step still says "Google Cloud client": ${(importText.match(/.{0,40}Google Cloud client.{0,20}/) || [''])[0]}`);
    check(/one-time setup in your Google account/.test(importText), 'the Google import step does not explain the one-time setup');
    await s.keys(KEY.escape);
    await sleep(300);

    problems.push(...(await u.errors()).map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
  }
  return problems;
}
