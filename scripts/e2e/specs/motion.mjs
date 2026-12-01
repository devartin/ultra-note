// Motion on the desktop app follows the 1.0 brief §4 (register.ts), measured frame by frame in the real WebKitGTK
// webview: route change (120ms content fade), the page icon / title morph from the sidebar (200ms), the tab underline
// slide (140ms), menus (.98 → 1 + fade, 120ms, pointer and keyboard), dialogs (180ms, pointer and keyboard), the palette
// (180ms from the pointer, instant from ⌘K), the to-do tick and strike-through (160ms) — and under Reduce motion every
// one of them is instant or ≤ 80ms. Durations are read from the animations themselves (getAnimations), so a slow first
// frame does not skew them; ±40ms tolerance. Ends with 3s of idle on Home: 0 animation frames.
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome } from '../lib/flows.mjs';
import { armSampler, collectSamples, collectAnimations, summarize, fmt } from '../../gates/motion-probe.mjs';
import { installIdleProbe, idleWindow, formatIdle } from '../../gates/idle-probe.mjs';

export const name = 'motion';
const TOL = 40;
const REDUCED_MAX = 80;

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 6010);
  const s = await desktopSession({ port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  const log = (m) => process.env.E2E_VERBOSE && console.log(`  ${m}`);
  const near = (label, got, want) => {
    if (got === null || got === undefined || Math.abs(got - want) > TOL) problems.push(`${label}: ${got}ms, want ${want}±${TOL}ms`);
  };

  /** Tag an element (first visible match, optional exact text) so a native click can find it. */
  const tag = async (sel, text = null) => {
    const ok = await s.exec(
      `document.querySelectorAll('[data-e2e-m]').forEach(e=>e.removeAttribute('data-e2e-m'));const n=x=>(x||'').replace(/\\s+/g,' ').trim();` +
        `const e=[...document.querySelectorAll(arguments[0])].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&(arguments[1]===null||n(e.textContent)===arguments[1]||n(e.textContent).startsWith(arguments[1])||n(e.getAttribute('aria-label'))===arguments[1])});` +
        `if(!e)return false;e.setAttribute('data-e2e-m','1');return true`,
      [sel, text],
    );
    if (!ok) throw new Error(`no element ${sel} ${text ?? ''}`);
    return s.find('[data-e2e-m="1"]');
  };
  /** Native click on a tagged element; a re-render between finding and clicking it (stale reference) retries once. */
  const clickTag = async (sel, text = null) => {
    try {
      await s.click(await tag(sel, text));
    } catch (e) {
      if (!/stale element/.test(String(e.message))) throw e;
      await sleep(150);
      await s.click(await tag(sel, text));
    }
  };
  /** Arm the frame sampler, perform `act`, return { sum, anims }. */
  const measure = async (label, opts, act) => {
    await armSampler(s, opts);
    await act();
    const sum = summarize(await collectSamples(s));
    const anims = await collectAnimations(s);
    log(`${label}: ${fmt(sum)} | ${anims.map((a) => `${a.prop}:${a.duration}`).join(' ')}`);
    return { sum, anims };
  };
  const longest = (anims, re) => Math.max(-1, ...anims.filter((a) => re.test(String(a.prop)) && a.iterations !== 'infinite').map((a) => (a.duration ?? 0) + (a.delay ?? 0)));
  const esc = async () => {
    await s.keys(KEY.escape);
    await sleep(500);
  };
  const home = async () => {
    await s.exec('location.hash="#/home"');
    await waitHome(s);
    await sleep(600);
  };
  const setReduce = async (value) => {
    await s.exec('location.hash="#/settings/appearance"');
    await u.waitText('Reduce motion', 15000);
    // The Reduce motion row's segmented control: Match system / On / Off.
    await s.exec(
      `const g=document.querySelector('[aria-label="Reduce motion"]');const b=g&&[...g.querySelectorAll('button,[role=radio]')].find(x=>x.textContent.trim()===arguments[0]);if(b)b.click();`,
      [value],
    );
    await sleep(500);
    await esc();
    return s.exec('return document.documentElement.dataset.motion');
  };

  /** One pass over every scenario; `reduced` switches the expectations. */
  const pass = async (reduced) => {
    const mode = reduced ? 'reduced' : 'full';
    await home();

    // Route change: Home → Getting Started from the sidebar (the new route only).
    await s.exec(`document.querySelectorAll('.emp-route').forEach(e=>e.setAttribute('data-old',''))`);
    const r1 = await measure(`${mode} route`, { selector: '.emp-route:not([data-old])', read: 'opacity', ms: 700 }, async () => clickTag('aside.emp-sidebar [role=treeitem]', 'Getting Started'));
    const routeMs = longest(r1.anims, /emp-route-in|opacity/);
    if (!r1.sum.present) problems.push(`${mode}: the new route never appeared`);
    else if (reduced) {
      if (routeMs > REDUCED_MAX) problems.push(`${mode} route fade ${routeMs}ms (> ${REDUCED_MAX}ms)`);
    } else {
      near(`${mode} route fade`, routeMs, 120);
      if (r1.sum.values.length < 3) problems.push(`${mode} route: the content did not fade (${fmt(r1.sum)})`);
    }
    await u.waitText('Getting Started', 10000);
    await sleep(800);

    // Morph: Home → Getting Started again (chunk warm): a ghost title flies from the sidebar row.
    await home();
    const m1 = await measure(`${mode} morph`, { selector: '.emp-morph-ghost.emp-morph-title', read: 'translateX', ms: 1200 }, async () => clickTag('aside.emp-sidebar [role=treeitem]', 'Getting Started'));
    if (reduced) {
      if (m1.sum.present) problems.push(`${mode}: the page morph ran under reduced motion`);
    } else if (!m1.sum.present) problems.push(`${mode}: no page icon / title morph from the sidebar`);
    else {
      near(`${mode} page morph`, longest(m1.anims, /transform/), 200);
      if (Math.abs(Number(m1.sum.from)) < 20) problems.push(`${mode} morph started at the header, not the sidebar (${fmt(m1.sum)})`);
    }
    await sleep(800);

    // To-do tick and strike-through (Getting Started checklist; JS click: the editor's button is not "interactable").
    await s.exec(`document.querySelectorAll('[data-e2e-t]').forEach(e=>e.removeAttribute('data-e2e-t'));const t=[...document.querySelectorAll('.emp-todo')].find(x=>x.getAttribute('data-checked')!=='true');if(t){t.setAttribute('data-e2e-t','1');t.scrollIntoView({block:'center'})}`);
    if (await s.exec(`return !!document.querySelector('[data-e2e-t]')`)) {
      await sleep(400);
      const t1 = await measure(`${mode} tick`, { selector: '[data-e2e-t] .emp-check', read: 'opacity', ms: 500, startNow: true }, () => s.exec(`document.querySelector('[data-e2e-t] .emp-check').click()`));
      const tick = longest(t1.anims, /stroke-dashoffset/);
      const t2 = await collectAnimations(s);
      void t2;
      await sleep(600);
      await s.exec(`document.querySelector('[data-e2e-t] .emp-check').click()`);
      await sleep(600);
      const k1 = await measure(`${mode} strike`, { selector: '[data-e2e-t] .emp-todo-inline', read: 'background-size', ms: 500, startNow: true }, () => s.exec(`document.querySelector('[data-e2e-t] .emp-check').click()`));
      const strike = longest(k1.anims, /background-size/);
      await sleep(600);
      await s.exec(`const c=document.querySelector('[data-e2e-t][data-checked="true"] .emp-check');if(c)c.click()`);
      if (reduced) {
        if (tick > REDUCED_MAX || strike > REDUCED_MAX) problems.push(`${mode}: tick ${tick}ms / strike ${strike}ms (> ${REDUCED_MAX}ms)`);
      } else {
        near(`${mode} tick`, tick, 160);
        near(`${mode} strike-through`, strike, 160);
      }
    } else problems.push(`${mode}: no unchecked to-do in Getting Started`);

    // Editor slash menu, opened by typing "/": there at once (typing is instant), and its first visible frame is
    // already in its final place (CRT-03: it used to appear and then jump ~26px).
    let fp = [];
    for (let attempt = 0; attempt < 2 && !fp.some((f) => f[1] > 0.01); attempt++) {
      await s.exec(`const pm=document.querySelector('.emp-route .ProseMirror');pm.focus();const r=document.createRange();r.selectNodeContents(pm);r.collapse(false);const sel=getSelection();sel.removeAllRanges();sel.addRange(r);`);
      await sleep(300);
      await s.keys(KEY.enter);
      await sleep(300);
      await s.exec(
        `window.__fp=[];const t0=performance.now();let n=0;const tick=()=>{const w=document.querySelector('[data-floating-keep]');if(w&&w.firstElementChild){const cs=getComputedStyle(w);window.__fp.push([Math.round(performance.now()-t0),+cs.opacity,cs.transform,+getComputedStyle(w.firstElementChild).opacity,getComputedStyle(w.firstElementChild).transform])}if(++n<40)requestAnimationFrame(tick)};requestAnimationFrame(tick);`,
      );
      await s.keys('/');
      await sleep(900);
      fp = (await s.exec('return window.__fp')) ?? [];
      if (!fp.some((f) => f[1] > 0.01)) {
        await s.keys(KEY.backspace);
        await s.keys(KEY.backspace);
      }
    }
    const visible = fp.filter((f) => f[1] > 0.01);
    log(`${mode} slash menu: ${visible.length} visible frames, positions ${[...new Set(visible.map((f) => f[2]))].join(' | ')}`);
    if (!visible.length) problems.push(`${mode}: the slash menu did not open on "/"`);
    else {
      if (new Set(visible.map((f) => f[2])).size > 1) problems.push(`${mode}: the slash menu moved after it appeared (${[...new Set(visible.map((f) => f[2]))].join(' → ')})`);
      if (visible[0][3] < 0.99 || visible[0][4] !== 'none') problems.push(`${mode}: the slash menu opened by typing is not instant (first frame opacity ${visible[0][3]}, ${visible[0][4]})`);
    }
    await s.keys(KEY.escape);
    await s.keys(KEY.backspace);
    await s.keys(KEY.backspace);
    await sleep(300);

    // Menus: the sidebar "New" menu, pointer and keyboard.
    await home();
    const n1 = await measure(`${mode} menu pointer`, { selector: '[role=menu]', read: 'scale', ms: 500 }, async () => clickTag('aside.emp-sidebar button', 'New'));
    await esc();
    await s.exec(`[...document.querySelectorAll('aside.emp-sidebar button')].find(b=>b.textContent.trim()==='New').focus()`);
    const n2 = await measure(`${mode} menu keyboard`, { selector: '[role=menu]', read: 'scale', ms: 500 }, () => s.keys(KEY.enter));
    await esc();
    for (const [label, r] of [['menu (pointer)', n1], ['menu (keyboard)', n2]]) {
      const d = longest(r.anims, /emp-pop-in|opacity|transform/);
      if (!r.sum.present) problems.push(`${mode} ${label}: did not open`);
      else if (reduced) {
        if (d > REDUCED_MAX) problems.push(`${mode} ${label}: ${d}ms (> ${REDUCED_MAX}ms)`);
      } else {
        near(`${mode} ${label}`, d, 120);
        const lo = Math.min(...r.sum.values.map((v) => Number(v[1])));
        if (lo < 0.975) problems.push(`${mode} ${label}: starts at scale ${lo}, want .98`);
      }
    }

    // Dialogs: Settings from the sidebar (pointer) and Ctrl+, (keyboard).
    const d1 = await measure(`${mode} dialog pointer`, { selector: '.emp-dialog', read: 'opacity', ms: 1200 }, async () => clickTag('aside.emp-sidebar button', 'Settings'));
    await esc();
    await sleep(400);
    const d2 = await measure(`${mode} dialog keyboard`, { selector: '.emp-dialog', read: 'opacity', ms: 1200 }, () => s.chord([KEY.ctrl], ','));
    await esc();
    for (const [label, r] of [['dialog (pointer)', d1], ['dialog (keyboard)', d2]]) {
      const d = longest(r.anims, /opacity|transform/);
      if (!r.sum.present) problems.push(`${mode} ${label}: did not open`);
      else if (reduced) {
        if (d > REDUCED_MAX) problems.push(`${mode} ${label}: ${d}ms (> ${REDUCED_MAX}ms)`);
      } else near(`${mode} ${label}`, d, 180);
    }

    // Palette: the sidebar Search row (pointer, 180ms) and Ctrl+K (instant).
    const p1 = await measure(`${mode} palette pointer`, { selector: '.cmdk-panel', read: 'opacity', ms: 800 }, async () => clickTag('aside.emp-sidebar button', 'Search'));
    await esc();
    const p2 = await measure(`${mode} palette keyboard`, { selector: '.cmdk-panel', read: 'opacity', ms: 800 }, () => s.chord([KEY.ctrl], 'k'));
    await esc();
    const pp = longest(p1.anims, /opacity|transform/);
    if (!p1.sum.present) problems.push(`${mode} palette (pointer): did not open`);
    else if (reduced ? pp > REDUCED_MAX : Math.abs(pp - 180) > TOL) problems.push(`${mode} palette (pointer): ${pp}ms, want ${reduced ? `≤ ${REDUCED_MAX}` : `180±${TOL}`}ms`);
    if (!p2.sum.present) problems.push(`${mode} palette (keyboard): did not open`);
    else if (p2.sum.values[0][1] !== 1 || longest(p2.anims, /opacity|transform/) > 0) problems.push(`${mode} palette (keyboard) is not instant: ${fmt(p2.sum)}`);

    // Tab underline: the Money hub's tabs.
    await clickTag('aside.emp-sidebar [role=treeitem]', 'Money');
    await u.waitText('Overview', 15000);
    await sleep(1200);
    const tabs = await s.findAll('[role=tablist] [role=tab]');
    if (tabs.length < 3) problems.push(`${mode}: Money has ${tabs.length} tabs`);
    else {
      // A tab that is not the current one (each pass leaves Money on the tab it switched to).
      const pick = await s.exec(`const t=[...document.querySelectorAll('[role=tablist] [role=tab]')];const i=t.findIndex(x=>x.getAttribute('data-state')==='active');return i===2?1:2`);
      const t = await measure(`${mode} tab`, { selector: '.emp-tab-slider', read: 'translateX', ms: 500 }, () => s.click(tabs[pick]));
      const d = longest(t.anims, /transform/);
      if (reduced) {
        if (d > REDUCED_MAX) problems.push(`${mode} tab underline: ${d}ms (> ${REDUCED_MAX}ms)`);
      } else {
        near(`${mode} tab underline`, d, 140);
        if (t.sum.duration < 60) problems.push(`${mode} tab underline did not slide: ${fmt(t.sum)}`);
      }
      await sleep(400);
    }
  };

  try {
    await waitBoot(s, u);
    await onboardPlain(s, u, { apps: ['Money'] });
    await s.exec(`document.documentElement.setAttribute('data-input','pointer')`);
    await pass(false);
    const rm = await setReduce('On');
    if (rm !== 'reduced') problems.push(`Reduce motion did not apply (data-motion=${rm})`);
    else await pass(true);
    await setReduce('Off');

    // Idle: nothing scheduled on Home (MOT-01: the sidebar no longer polls).
    await installIdleProbe(s);
    await s.exec('location.hash="#/calendar"');
    await sleep(800);
    await s.exec('location.hash="#/home"');
    await waitHome(s);
    const idle = await idleWindow(s, { ms: 3000, settleMs: 1000 });
    log(formatIdle('Home', idle));
    if (idle.raf > 0) problems.push(`idle Home scheduled ${idle.raf} animation frames in 3s\n${formatIdle('Home', idle)}`);
    if (idle.subSecondTimers > 0) problems.push(`idle Home scheduled ${idle.subSecondTimers} sub-second timers in 3s\n${formatIdle('Home', idle)}`);

    await u.shot('end');
    const errs = await u.errors();
    problems.push(...errs.map((e) => `console: ${e}`));
  } finally {
    await endSession(s);
  }
  return problems;
}
