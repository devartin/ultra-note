// Motion on the desktop app follows the 1.0 brief §4 (register.ts), measured frame by frame in the real WebKitGTK
// webview: route change (120ms content fade), the page icon / title morph from the sidebar (200ms), the tab underline
// slide (140ms), menus (.98 → 1 + fade, 120ms, pointer and keyboard), dialogs (180ms, pointer and keyboard), the palette
// (180ms from the pointer, instant from ⌘K), the to-do tick and strike-through (160ms) — and under Reduce motion every
// one of them is instant or ≤ 80ms. Declared durations are read from the animations (getAnimations, ±40ms), and the
// ones people complained about are also checked as SEEN, frame by frame: the route fade runs over real content (not an
// empty skeleton) and keeps its frames through a long first frame; the Settings dialog fade shows several frames with
// no long freeze; the confirmation check fades out in 180ms (80ms reduced); theme and accent switches start no
// transitions; a pointer-opened format bar shows its whole entrance; Home's ticked to-do holds, fades and lets the rows
// glide; Tasks' header count rolls after a tick and not on a revisit; the empty-properties collapse is 160ms.
// First visible frames (MOT-13, round 3): a menu, a dialog (pointer or keyboard) and the pointer-opened palette show
// the START of their entrance in their first painted frame (scale ≈ .98 / opacity ≈ 0), not a frame 40–85% through it.
// A database checkbox cell draws its tick in 160ms (CRT-12); moving a board card rolls the column counts (MOT-02).
// Ends with 3s of idle on Home: 0 animation frames.
import { desktopSession, sleep, KEY } from '../lib/wd.mjs';
import { ui } from '../lib/ui.mjs';
import { waitBoot, onboardPlain, endSession, waitHome } from '../lib/flows.mjs';
import { armSampler, collectSamples, collectAnimations, summarize, fmt, visibleRamp } from '../../gates/motion-probe.mjs';
import { installIdleProbe, idleWindow, formatIdle } from '../../gates/idle-probe.mjs';

export const name = 'motion';
const TOL = 40;
const REDUCED_MAX = 80;
/** The first painted frame of an entrance may be at most ~20ms in (steadyFade.ts FIRST_FRAME_SLACK_MS). */
const FIRST_MENU_SCALE = 0.991;
const FIRST_FADE_OPACITY = 0.35;

export default async function run({ shots }) {
  const port = Number(process.env.E2E_PORT || 6010);
  const s = await desktopSession({ port, nativePort: port + 1 });
  const u = ui(s, { shotsDir: shots, prefix: name });
  const problems = [];
  /** The spec's own document (`#/page/…`), created after onboarding. */
  let motionDoc = '';
  /** The spec's own database (a Done checkbox and a Stage select) and its board view, created after onboarding. */
  let motionDb = null;
  /** A backend command from the page (the same IPC the app uses). */
  const ipc = async (cmd, req) => {
    const r = await s.execAsync(
      `const done=arguments[arguments.length-1];window.__TAURI_INTERNALS__.invoke(arguments[0],{req:arguments[1]}).then(v=>done({ok:v===undefined?null:v}),e=>done({err:String((e&&e.message)||JSON.stringify(e))}))`,
      [cmd, req],
    );
    if (r.err) throw new Error(`${cmd}: ${r.err}`);
    return r.ok;
  };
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
  /** W3C pointer actions (a real mouse drag), straight to the session (lib/wd.mjs has no pointer helper). */
  const pointer = async (actions) => {
    const url = `http://127.0.0.1:${port}/session/${s.id}/actions`;
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] }) });
    if (!r.ok) throw new Error(`pointer actions: ${r.status}`);
    await fetch(url, { method: 'DELETE' });
  };
  /** Arm the frame sampler, perform `act`, return { sum, anims, frames }. */
  const measure = async (label, opts, act) => {
    await armSampler(s, opts);
    await act();
    const frames = await collectSamples(s);
    const sum = opts.read === 'opacity+text' ? null : summarize(frames);
    const anims = await collectAnimations(s);
    log(`${label}: ${sum ? fmt(sum) : JSON.stringify(visibleRamp(frames))} | ${anims.map((a) => `${a.prop}:${a.duration}`).join(' ')}`);
    return { sum, anims, frames };
  };
  /** The route fade as seen: over real content, about 120ms, several frames, no long freeze (full); at once (reduced). */
  const checkRouteRamp = (label, frames, reduced) => {
    const v = visibleRamp(frames);
    if (!v.present || v.firstContent === null) return problems.push(`${label}: the new route never showed content`);
    if (reduced) {
      if (v.ramp > REDUCED_MAX + 20) problems.push(`${label}: ${v.ramp}ms to full opacity over content (> ${REDUCED_MAX}ms)`);
      return;
    }
    if (v.opacityAtContent > 0.5) problems.push(`${label}: content appeared at opacity ${v.opacityAtContent} (the fade ran before it)`);
    if (v.ramp < 60 || v.ramp > 120 + 2 * TOL) problems.push(`${label}: visible fade ${v.ramp}ms over content, want ~120ms`);
    if (v.frames < 3) problems.push(`${label}: only ${v.frames} frames of the fade were painted`);
    if (v.maxGap > 100) problems.push(`${label}: a ${v.maxGap}ms freeze inside the fade`);
  };
  /** Record every animation / transition started while `act` runs (polls getAnimations each frame for `ms`). */
  const recordAnims = async (act, ms = 600) => {
    await s.exec(
      `window.__ra=new Map();const t0=performance.now();const tick=()=>{for(const a of document.getAnimations()){if(!window.__ra.has(a)){const tg=a.effect&&a.effect.target;window.__ra.set(a,(a.transitionProperty||a.animationName||'waapi')+'@'+String(tg&&tg.className&&tg.className.baseVal!==undefined?tg.className.baseVal:(tg&&tg.className)||'').slice(0,30))}}if(performance.now()-t0<${ms})requestAnimationFrame(tick);else window.__radone=1};window.__radone=0;requestAnimationFrame(tick);`,
    );
    await act();
    for (let i = 0; i < 60 && !(await s.exec('return window.__radone')); i++) await sleep(50);
    return s.exec('return [...window.__ra.values()]');
  };
  /** Frames of `[t, ...values]` from a page-side sampler (`expr` runs each frame for `ms`). */
  const sampleFrames = async (expr, act, ms = 900) => {
    await s.exec(`window.__sf=[];const t0=performance.now();const tick=()=>{window.__sf.push([Math.round(performance.now()-t0)].concat((()=>{${expr}})()));if(performance.now()-t0<${ms})requestAnimationFrame(tick);else window.__sfd=1};window.__sfd=0;requestAnimationFrame(tick);`);
    await act();
    for (let i = 0; i < 80 && !(await s.exec('return window.__sfd')); i++) await sleep(50);
    return s.exec('return window.__sf');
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

    // Route change, first visit (full pass: Calendar has not been opened yet, so its chunk and data load after the
    // click): the fade must run over the content when it arrives, not over the empty skeleton before it.
    if (!reduced) {
      await s.exec(`document.querySelectorAll('.emp-route').forEach(e=>e.setAttribute('data-old',''))`);
      const r0 = await measure(`${mode} route first visit`, { selector: '.emp-route:not([data-old])', read: 'opacity+text', ms: 1500 }, async () => clickTag('aside.emp-sidebar button, aside.emp-sidebar a, aside.emp-sidebar [role=treeitem]', 'Calendar'));
      checkRouteRamp(`${mode} route (first visit to Calendar)`, r0.frames, reduced);
      await home();
    }
    // Route change: Home → Getting Started from the sidebar (the new route only; a document builds its editor in the
    // first frames, which used to freeze the fade at ~0.3 for 150ms).
    await s.exec(`document.querySelectorAll('.emp-route').forEach(e=>e.setAttribute('data-old',''))`);
    const r1 = await measure(`${mode} route`, { selector: '.emp-route:not([data-old])', read: 'opacity+text', ms: 900 }, async () => clickTag('aside.emp-sidebar [role=treeitem]', 'Getting Started'));
    const routeMs = longest(r1.anims, /opacity/);
    if (reduced) {
      if (routeMs > REDUCED_MAX) problems.push(`${mode} route fade ${routeMs}ms (> ${REDUCED_MAX}ms)`);
    } else near(`${mode} route fade`, routeMs, 120);
    checkRouteRamp(`${mode} route (Getting Started)`, r1.frames, reduced);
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

    // Editor menus on a document of the spec's own (Getting Started ticks its own checklist as you try things, which
    // reloads it under the editor now and then).
    await s.exec('location.hash=arguments[0]', [motionDoc]);
    await u.waitText('This paragraph is long enough', 10000);
    await sleep(800);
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
    if (!visible.length) {
      problems.push(`${mode}: the slash menu did not open on "/" (${fp.length} frames with a floating panel)`);
      await u.shot(`${mode}-slash`);
    }
    else {
      if (new Set(visible.map((f) => f[2])).size > 1) problems.push(`${mode}: the slash menu moved after it appeared (${[...new Set(visible.map((f) => f[2]))].join(' → ')})`);
      if (visible[0][3] < 0.99 || visible[0][4] !== 'none') problems.push(`${mode}: the slash menu opened by typing is not instant (first frame opacity ${visible[0][3]}, ${visible[0][4]})`);
    }
    await s.keys(KEY.escape);
    await s.keys(KEY.backspace);
    await s.keys(KEY.backspace);
    await sleep(300);

    // The format bar opened by a pointer selection (CRT-03): its first visible frame is the start of its 120ms entrance
    // (it used to appear at opacity .46–.78, its entrance already half over), in its final place; reduced: at once.
    {
      const r = await s.exec(`document.documentElement.setAttribute('data-input','pointer');const p=[...document.querySelectorAll('.emp-route .ProseMirror p')].find(p=>p.textContent.trim().length>30);if(!p)return null;p.scrollIntoView({block:'center'});const rg=document.createRange();rg.selectNodeContents(p);const rr=rg.getClientRects()[0];return {x:Math.round(rr.left+4),y:Math.round(rr.top+rr.height/2),w:Math.round(Math.min(rr.width,300))}`);
      if (!r) problems.push(`${mode}: no paragraph to select in Getting Started`);
      else {
        await sleep(300);
        const fb = await sampleFrames(`const ws=[...document.querySelectorAll('[data-floating-keep]')];const w=ws[ws.length-1];if(!w||!w.firstElementChild)return [0,0,''];return [+getComputedStyle(w).opacity,+getComputedStyle(w.firstElementChild).opacity,getComputedStyle(w).transform]`, async () => {
          await pointer([{ type: 'pointerMove', x: r.x, y: r.y, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerMove', x: r.x + r.w, y: r.y, duration: 120 }, { type: 'pointerUp', button: 0 }]);
        }, 1200);
        const vis = fb.filter((f) => f[1] > 0.01);
        if (!vis.length) problems.push(`${mode}: the format bar did not open on a pointer selection`);
        else {
          const ramp = (vis.find((f) => f[2] >= 0.99)?.[0] ?? vis[vis.length - 1][0]) - vis[0][0];
          log(`${mode} format bar: first visible frame opacity ${vis[0][2]}, entrance seen over ${ramp}ms, ${new Set(vis.map((f) => f[3])).size} position(s)`);
          if (new Set(vis.map((f) => f[3])).size > 1) problems.push(`${mode}: the format bar moved after it appeared`);
          if (reduced) {
            if (vis[0][2] < 0.99 && ramp > REDUCED_MAX) problems.push(`${mode}: the format bar faded in over ${ramp}ms under reduced motion`);
          } else {
            if (vis[0][2] > 0.35) problems.push(`${mode}: the format bar's first visible frame is at opacity ${vis[0][2]} (its entrance was not seen)`);
            if (ramp < 80) problems.push(`${mode}: the format bar's entrance was seen over ${ramp}ms only`);
          }
        }
        await s.exec(`getSelection().removeAllRanges()`);
        await s.keys(KEY.escape);
        await sleep(300);
      }
    }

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
        // Its first painted frame is the start of the entrance (it used to be 60–85% through it).
        const first = Number(r.sum.values[0][1]);
        if (first > FIRST_MENU_SCALE) problems.push(`${mode} ${label}: its first painted frame is already at scale ${first} (${fmt(r.sum)})`);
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
      } else {
        near(`${mode} ${label}`, d, 180);
        // Pointer or keyboard, the first painted frame is the start of the fade (Ctrl+, used to show .45–.65).
        const first = Number(r.sum.values[0][1]);
        if (first > FIRST_FADE_OPACITY) problems.push(`${mode} ${label}: its first painted frame is already at opacity ${first} (${fmt(r.sum)})`);
      }
    }
    // The Settings fade as seen (MOT-13): several painted frames and no long freeze while it fades (its section used to
    // render in the middle of the fade, freezing it for 100–150ms).
    if (!reduced && d1.sum.present) {
      const shown = d1.frames.filter((f) => f[1]);
      const fading = shown.filter((f) => f[2] < 0.99);
      let gap = 0;
      for (let k = 1; k < shown.length && shown[k - 1][2] < 0.99; k++) gap = Math.max(gap, shown[k][0] - shown[k - 1][0]);
      if (fading.length < 3) problems.push(`${mode} Settings dialog: only ${fading.length} frames of its fade were painted (${fmt(d1.sum)})`);
      if (gap > 110) problems.push(`${mode} Settings dialog: a ${gap}ms freeze inside its fade (${fmt(d1.sum)})`);
    }

    // Palette: the sidebar Search row (pointer, 180ms) and Ctrl+K (instant).
    const p1 = await measure(`${mode} palette pointer`, { selector: '.cmdk-pos .cmdk-panel', read: 'opacity', ms: 800 }, async () => clickTag('aside.emp-sidebar button', 'Search'));
    await esc();
    const p2 = await measure(`${mode} palette keyboard`, { selector: '.cmdk-pos .cmdk-panel', read: 'opacity', ms: 800 }, () => s.chord([KEY.ctrl], 'k'));
    await esc();
    const pp = longest(p1.anims, /opacity|transform/);
    if (!p1.sum.present) problems.push(`${mode} palette (pointer): did not open`);
    else if (reduced ? pp > REDUCED_MAX : Math.abs(pp - 180) > TOL) problems.push(`${mode} palette (pointer): ${pp}ms, want ${reduced ? `≤ ${REDUCED_MAX}` : `180±${TOL}`}ms`);
    else if (!reduced) {
      // MOT-13: the pointer-opened palette's first painted frame is the start of its fade, and it comes promptly.
      const first = Number(p1.sum.values[0][1]);
      if (first > FIRST_FADE_OPACITY) problems.push(`${mode} palette (pointer): its first painted frame is already at opacity ${first} (${fmt(p1.sum)})`);
      if (p1.sum.first > 150) problems.push(`${mode} palette (pointer): its first frame came ${p1.sum.first}ms after the click`);
    }
    if (!p2.sum.present) problems.push(`${mode} palette (keyboard): did not open`);
    else if (p2.sum.values[0][1] !== 1 || longest(p2.anims, /opacity|transform/) > 0) problems.push(`${mode} palette (keyboard) is not instant: ${fmt(p2.sum)}`);

    // Theme and accent switches are instant everywhere: no transition starts on any element (register themeSwitch C0).
    await s.exec('location.hash="#/settings/appearance"');
    await u.waitText('Reduce motion', 15000);
    await sleep(700);
    for (const want of ['Dark', 'Light']) {
      const started = await recordAnims(() => s.exec(`const g=document.querySelector('[aria-label="Theme"]');const b=g&&[...g.querySelectorAll('button,[role=radio],label')].find(x=>x.textContent.trim()===arguments[0]);if(b)b.click();`, [want]));
      if (started.length) problems.push(`${mode}: switching to ${want} started ${started.length} transitions (${started.slice(0, 6).join(', ')})`);
    }
    const accent = await recordAnims(() =>
      s.exec(`const g=document.querySelector('[aria-label="Accent colour"]');const bs=g?[...g.querySelectorAll('button,[role=radio]')]:[];const cur=bs.findIndex(x=>x.getAttribute('aria-checked')==='true'||x.getAttribute('data-state')==='on'||x.getAttribute('data-state')==='checked');if(bs.length)bs[(cur+1)%bs.length].click();`),
    );
    if (accent.length) problems.push(`${mode}: switching the accent started ${accent.length} transitions (${accent.slice(0, 6).join(', ')})`);
    // The confirmation check (Settings → Appearance → More options → Preview): 180ms in, hold, 180ms out (80ms each
    // under reduced motion), as seen. It used to fade out over ~500ms (keyframe offsets under an effect easing).
    await s.exec(`const b=[...document.querySelectorAll('.st-pane button')].find(b=>/More options/.test(b.textContent));if(b&&b.getAttribute('aria-expanded')!=='true')b.click();`);
    await sleep(500);
    const cb = await sampleFrames(`const b=document.querySelector('.emp-celebrate-badge');return [b?+getComputedStyle(b).opacity:-1]`, () => s.exec(`const b=[...document.querySelectorAll('.st-pane button')].find(b=>b.textContent.trim()==='Preview');if(b)b.click();`), 1300);
    {
      const seen = cb.filter((f) => f[1] >= 0);
      const full = seen.filter((f) => f[1] > 0.99);
      if (!seen.length || !full.length) problems.push(`${mode}: the confirmation check did not show (Preview)`);
      else {
        const lastFull = full[full.length - 1][0];
        const gone = seen.find((f) => f[0] > lastFull && f[1] < 0.01)?.[0] ?? seen[seen.length - 1][0];
        const firstFull = full[0][0];
        const fadeIn = firstFull - seen[0][0];
        const fadeOut = gone - lastFull;
        const max = reduced ? REDUCED_MAX : 180;
        log(`${mode} confirmation: in ${fadeIn}ms, out ${fadeOut}ms`);
        if (fadeIn > max + TOL) problems.push(`${mode} confirmation check: fades in over ${fadeIn}ms (want ≤ ${max}ms)`);
        if (fadeOut > max + TOL) problems.push(`${mode} confirmation check: fades out over ${fadeOut}ms (want ≤ ${max}ms)`);
      }
    }
    await esc();

    // Home's To do (MOT-06): the ticked row keeps its place while the tick and strike draw, fades and lifts where it
    // was, and only then do the rows re-sort, gliding (full motion); under reduced motion the list re-sorts at once.
    await home();
    const todoRows = `return [[...document.querySelectorAll('.hm-todo')].map(e=>{const r=e.getBoundingClientRect();return [e.textContent.trim().slice(0,24),Math.round(r.top),Math.round(+getComputedStyle(e).opacity*100)/100]})]`;
    const undone = await s.exec(`return [...document.querySelectorAll('.hm-todo:not(.is-done)')].length`);
    if (undone < 2) problems.push(`${mode}: Home shows ${undone} open to-dos (the spec adds tasks due today)`);
    else {
      await s.exec(`document.querySelectorAll('[data-e2e-h]').forEach(e=>e.removeAttribute('data-e2e-h'));const t=document.querySelector('.hm-todo:not(.is-done)');t.setAttribute('data-e2e-h','1');window.__htName=t.textContent.trim().slice(0,24);`);
      const name0 = await s.exec('return window.__htName');
      const hf = await sampleFrames(todoRows, async () => s.click(await s.find('[data-e2e-h] [role=checkbox]')), 1100);
      const mine = hf.map((f) => [f[0], ...(f[1].find((r) => r[0] === name0) ?? [null, null, null]).slice(1)]).filter((f) => f[1] !== null);
      const y0 = mine[0]?.[1];
      const moved = mine.find((f) => Math.abs(f[1] - y0) > 6);
      const firstFade = mine.find((f) => f[2] < 0.9);
      const others = hf.map((f) => f[1].filter((r) => r[0] !== name0).map((r) => r[1]).join(','));
      const otherSteps = new Set(others).size;
      log(`${mode} home to-do: moved at ${moved?.[0]}ms, fade from ${firstFade?.[0]}ms, other-row layouts ${otherSteps}`);
      if (!reduced) {
        if (moved && moved[0] < 150) problems.push(`${mode} Home to-do: the ticked row moved ${moved[0]}ms after the click (it should hold for its tick and strike)`);
        if (!firstFade) problems.push(`${mode} Home to-do: the ticked row never faded before it moved`);
        else if (moved && firstFade[0] > moved[0]) problems.push(`${mode} Home to-do: the row moved before it faded`);
        if (moved && otherSteps < 4) problems.push(`${mode} Home to-do: the other rows jumped to their new place (${otherSteps} layouts seen), no glide`);
      } else if (mine.some((f) => f[2] > 0.01 && f[2] < 0.99)) problems.push(`${mode} Home to-do: the row faded under reduced motion`);
      await sleep(600);
    }

    // Tasks' header counts (MOT-02 on the mounted component): a tick rolls them; opening the page again does not.
    await clickTag('aside.emp-sidebar button, aside.emp-sidebar a, aside.emp-sidebar [role=treeitem]', 'Tasks');
    await sleep(1200);
    // Tasks with a due day are listed under Next or Scheduled (whichever list the app files them in), not always the
    // Inbox Tasks opens on: the first of those lists with an open task.
    for (const tab of ['Next', 'Scheduled', 'Inbox']) {
      await s.exec(`const b=[...document.querySelectorAll('.emp-route button, .emp-route [role=tab], .emp-route [role=radio]')].find(b=>b.textContent.trim().replace(/\\s*\\d+$/,'')===arguments[0]);if(b)b.click();`, [tab]);
      await sleep(1200);
      if (await s.exec(`return !!document.querySelector('.lo-task:not([data-done]) .lo-check, .lo-task:not([data-done]) [role=checkbox]')`)) break;
    }
    if (await s.exec(`return !!document.querySelector('.lo-task:not([data-done]) .lo-check, .lo-task:not([data-done]) [role=checkbox]')`)) {
      const rolled = await sampleFrames(`return [document.querySelectorAll('.emp-roll-overlay').length]`, () => s.exec(`const c=document.querySelector('.lo-task:not([data-done]) .lo-check, .lo-task:not([data-done]) [role=checkbox]');c.click();`), 900);
      const rolledAny = rolled.some((f) => f[1] > 0);
      if (!reduced && !rolledAny) problems.push(`${mode}: ticking a task did not roll the Tasks header count`);
      if (reduced && rolledAny) problems.push(`${mode}: a number rolled under reduced motion`);
      await home();
      const revisit = await sampleFrames(`return [document.querySelectorAll('.emp-roll-overlay').length]`, () => clickTag('aside.emp-sidebar button, aside.emp-sidebar a, aside.emp-sidebar [role=treeitem]', 'Tasks'), 1200);
      if (revisit.some((f) => f[1] > 0)) problems.push(`${mode}: opening Tasks rolled its numbers (numbers roll only after an edit)`);
    } else problems.push(`${mode}: Tasks has no open task to tick`);

    // The empty properties of a row (MOT-11): one collapse, 160ms grid rows + opacity, with the caret.
    await home();
    await s.exec(`const b=document.querySelector('.hm-todo-title');if(b)b.click();`);
    await sleep(1500);
    if (await s.exec(`return !!document.querySelector('.edb-rowprops')`)) {
      await s.exec(`const b=[...document.querySelectorAll('.edb-rowprops-foot button')].find(b=>b.textContent.trim()==='Hide empty properties');if(b)b.click();`);
      await sleep(800);
      const toggle = `const b=[...document.querySelectorAll('.edb-rowprops-foot button')].find(b=>b.getAttribute('aria-expanded')!==null);if(b)b.click();`;
      const rp = await sampleFrames(`const c=document.querySelector('.edb-rowprops-empties');return [c?Math.round(c.getBoundingClientRect().height):-1]`, () => s.exec(toggle), 500);
      const hs = rp.map((f) => f[1]).filter((h) => h >= 0);
      const top = Math.max(...hs);
      const i0 = hs.findIndex((h) => h > 2);
      const i1 = hs.findIndex((h) => h >= top - 1);
      const span = i0 >= 0 && i1 >= 0 ? rp.filter((f) => f[1] >= 0)[i1][0] - rp.filter((f) => f[1] >= 0)[Math.max(0, i0 - 1)][0] : 0;
      log(`${mode} empty properties: ${hs.length} frames, ${top}px, opens over ~${span}ms`);
      if (top < 20) problems.push(`${mode}: the empty properties did not open`);
      else if (reduced ? span > REDUCED_MAX + 20 : span < 100 || span > 160 + TOL) problems.push(`${mode}: the empty properties opened over ${span}ms (want ${reduced ? '≤ 80' : '~160'}ms)`);
      await s.exec(toggle);
      await sleep(300);
    } else problems.push(`${mode}: the to-do did not open in the side peek with its properties`);
    await esc();

    // A database checkbox cell (CRT-12): it draws the kit's tick in 160ms (≤ 80ms reduced). Each pass ticks its own row.
    if (motionDb) {
      await s.exec('location.hash=arguments[0]', [`#/db/${motionDb.id}`]);
      await u.waitText('Card 0', 10000);
      await sleep(800);
      const tagged = await s.exec(
        `document.querySelectorAll('[data-e2e-c]').forEach(e=>e.removeAttribute('data-e2e-c'));const b=[...document.querySelectorAll('button.edb-minicheck[aria-label="Done"]')].find(b=>b.getAttribute('aria-checked')==='false');if(!b)return false;b.setAttribute('data-e2e-c','1');return true`,
      );
      if (!tagged) problems.push(`${mode}: the spec's database has no unticked Done cell`);
      else {
        const c1 = await measure(`${mode} database tick`, { selector: '[data-e2e-c] .emp-check-tick', read: 'stroke-dashoffset', ms: 500 }, async () => s.click(await s.find('[data-e2e-c="1"]')));
        const tick = longest(c1.anims, /stroke-dashoffset/);
        if (reduced) {
          if (tick > REDUCED_MAX) problems.push(`${mode} database checkbox tick: ${tick}ms (> ${REDUCED_MAX}ms)`);
        } else {
          near(`${mode} database checkbox tick`, tick, 160);
          if (!c1.sum.present || c1.sum.duration < 60) problems.push(`${mode}: the database checkbox cell did not draw its tick (${fmt(c1.sum)})`);
        }
      }
      await sleep(600);

      // Moving a board card (MOT-02): the column counts roll after the person's own move; none under reduced motion.
      await s.exec('location.hash=arguments[0]', [`#/db/${motionDb.id}/v/${motionDb.boardId}`]);
      await sleep(1800);
      const geo = await s.exec(
        `const cols=[...document.querySelectorAll('.edb-col')].map(c=>({c,n:c.querySelectorAll('.edb-card').length})).sort((a,b)=>b.n-a.n);if(cols.length<2||!cols[0].n)return null;const card=cols[0].c.querySelector('.edb-card').getBoundingClientRect(),to=cols[cols.length-1].c.getBoundingClientRect();` +
          `return {x:Math.round(card.left+card.width/2),y:Math.round(card.top+12),tx:Math.round(to.left+to.width/2),ty:Math.round(to.top+80),counts:cols.map(x=>x.c.querySelector('.edb-group-count')?.textContent).join(',')}`,
      );
      if (!geo) problems.push(`${mode}: the spec's board shows no card to move`);
      else {
        const steps = [{ type: 'pointerMove', x: geo.x, y: geo.y, duration: 0 }, { type: 'pointerDown', button: 0 }];
        for (let i = 1; i <= 10; i++) steps.push({ type: 'pointerMove', x: Math.round(geo.x + ((geo.tx - geo.x) * i) / 10), y: Math.round(geo.y + ((geo.ty - geo.y) * i) / 10), duration: 40 });
        steps.push({ type: 'pause', duration: 150 }, { type: 'pointerUp', button: 0 });
        const rolled = await sampleFrames(`return [document.querySelectorAll('.edb-group-count .emp-roll-overlay').length]`, () => pointer(steps), 2400);
        const after = await s.exec(`return [...document.querySelectorAll('.edb-col')].map(c=>({c,n:c.querySelectorAll('.edb-card').length})).sort((a,b)=>b.n-a.n).map(x=>x.c.querySelector('.edb-group-count')?.textContent).join(',')`);
        const rolledAny = rolled.some((f) => f[1] > 0);
        log(`${mode} board move: counts ${geo.counts} → ${after}, ${rolled.filter((f) => f[1] > 0).length} frames with a roll`);
        if (after === geo.counts) problems.push(`${mode}: dragging a board card did not move it (${geo.counts})`);
        else if (!reduced && !rolledAny) problems.push(`${mode}: moving a board card did not roll the column counts`);
        else if (reduced && rolledAny) problems.push(`${mode}: a board count rolled under reduced motion`);
      }
      await sleep(400);
    }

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
    // Tasks due today, so Home has a To do list to tick (one per pass) and Tasks has rows to tick.
    await clickTag('aside.emp-sidebar button, aside.emp-sidebar a, aside.emp-sidebar [role=treeitem]', 'Tasks');
    await sleep(1500);
    for (const t of ['Email Sam today', 'Call the bank today', 'Buy milk today', 'Book the dentist today', 'Water the plants today', 'Pay the rent today']) {
      const f = await s.find('input[placeholder^="Add a task"]');
      await s.click(f);
      await s.type(f, t);
      await s.keys(KEY.enter);
      await sleep(600);
    }
    // A document of our own for the editor menus.
    await clickTag('aside.emp-sidebar button', 'New');
    await sleep(500);
    await clickTag('[role=menuitem]', 'Document');
    await sleep(1500);
    await s.keys('Motion notes');
    await s.keys(KEY.enter);
    await s.keys('This paragraph is long enough to select with the pointer for the format bar.');
    await sleep(1500);
    motionDoc = await s.exec('return location.hash');
    // A database of our own: a Done checkbox and a Stage select, four rows, and a board grouped by Stage.
    {
      const ws = (await ipc('workspace_list', {}))[0].id;
      const db = await ipc('db_create', {
        workspaceId: ws,
        parentId: null,
        title: 'Motion board',
        inline: false,
        properties: [
          { name: 'Done', type: 'checkbox' },
          { name: 'Stage', type: 'select', config: { options: [{ id: 'later', name: 'Later', color: 'gray' }, { id: 'now', name: 'Now', color: 'blue' }] } },
        ],
      });
      const P = db.schema.properties;
      const titleProp = db.schema.database.primaryPropId;
      const done = P.find((p) => p.name === 'Done').id;
      const stage = P.find((p) => p.name === 'Stage').id;
      for (let i = 0; i < 4; i++) {
        await ipc('db_row_create', { databaseId: db.page.id, values: { [titleProp]: { t: 'text', v: [{ text: `Card ${i}` }] }, [stage]: { t: 'select', v: i < 3 ? 'later' : 'now' }, [done]: { t: 'check', v: false } } });
      }
      const board = await ipc('db_view_create', { databaseId: db.page.id, name: 'Board', layout: 'board' });
      await ipc('db_view_update', { id: board.id, patch: { groupBy: { prop: stage } } });
      motionDb = { id: db.page.id, boardId: board.id };
    }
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
