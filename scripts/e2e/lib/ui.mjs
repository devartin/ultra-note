// UI helpers on top of a WebDriver session: find by visible text, wait for text, capture errors, screenshots.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { KEY, sleep } from './wd.mjs';

const CLICKABLE = 'button,[role=button],[role=radio],[role=checkbox],[role=switch],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=tab],[role=option],[role=treeitem],[role=link],a,label,summary';

/** Normalise text the way the app writes it (curly apostrophes, nbsp, collapsed whitespace). */
const NORM = `const norm=s=>(s||'').replace(/[\\u2018\\u2019]/g,"'").replace(/[\\u201C\\u201D]/g,'"').replace(/\\u00a0/g,' ').replace(/\\s+/g,' ').trim();`;

/**
 * Finds the field for `fill` (aria-label, placeholder, then label text; exact before partial) and says whether a click
 * would reach it now: `none` (no shown field), `covered` (its centre hit-tests to something else, e.g. clipped by a parent
 * that is still expanding) or `reach` with its effective opacity. Marks it with data-e2e-target when reachable.
 */
const FIELD =
  `${NORM}const want=norm(arguments[0]);const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};` +
  `const fields=[...document.querySelectorAll('input,textarea,[contenteditable=true]')].filter(vis);` +
  `const lab=e=>{const id=e.id&&document.querySelector('label[for="'+CSS.escape(e.id)+'"]');return norm((id&&id.textContent)||(e.closest('label')&&e.closest('label').textContent)||'')};` +
  `const el=fields.find(e=>norm(e.getAttribute('aria-label'))===want)||fields.find(e=>norm(e.getAttribute('placeholder'))===want)||fields.find(e=>lab(e)===want)||fields.find(e=>norm(e.getAttribute('placeholder')).includes(want)||norm(e.getAttribute('aria-label')).includes(want)||lab(e).includes(want));` +
  `if(!el)return {state:'none'};el.scrollIntoView({block:'nearest',inline:'nearest'});` +
  `let op=1;for(let n=el;n&&n.nodeType===1;n=n.parentElement)op*=Number(getComputedStyle(n).opacity);` +
  `const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);const l=hit&&hit.closest&&hit.closest('label');` +
  `const box=[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)];op=Math.round(op*1000)/1000;` +
  `if(!(hit===el||(hit&&el.contains(hit))||(l&&l.control===el)))return {state:'covered',op,box,hit:hit?hit.tagName.toLowerCase()+(hit.className&&typeof hit.className==='string'?'.'+hit.className.trim().split(/\\s+/).slice(0,2).join('.'):''):null};` +
  `document.querySelectorAll('[data-e2e-target]').forEach(e=>e.removeAttribute('data-e2e-target'));el.setAttribute('data-e2e-target','1');return {state:'reach',op,box}`;

export function ui(s, { shotsDir = process.env.E2E_SHOTS || 'e2e-shots', prefix = 'shot' } = {}) {
  mkdirSync(shotsDir, { recursive: true });
  const ref = (el) => [{ 'element-6066-11e4-a52e-4f735466cecf': el }];
  const valueOf = (el) => s.exec('const e=arguments[0];return e&&"value" in e?e.value:null', ref(el)).catch(() => null);
  /**
   * After `fill` typed `value`: when the field still holds text from before around it (WebDriver's clear did not reset
   * a React-controlled field), select all, delete and type `value` again, as a person would. Values that carry
   * WebDriver keys (Enter…) and fields that reformat what was typed are left alone; `exactFill` (lib/shell.mjs) is
   * the strict version for password fields.
   */
  const dropLeftovers = async (el, value) => {
    if (/[\uE000-\uF8FF]/.test(value)) return;
    const now = await valueOf(el);
    if (typeof now !== 'string' || now === value || now.length <= value.length || !now.includes(value)) return;
    await s.exec('arguments[0].focus()', ref(el));
    await s.chord([KEY.ctrl], 'a');
    await s.keys(KEY.backspace);
    await s.keys(value);
  };
  const api = {
    /** Visible text of the main region (or the whole body). */
    text: (sel = 'body') => s.exec(`const e=document.querySelector(arguments[0])||document.body;return e.innerText`, [sel]),
    has: (needle) => s.exec(`${NORM}return norm(document.body.innerText).includes(norm(arguments[0]))`, [needle]),
    /** Wait until `needle` (string or /regex/ source via {re}) appears in the page text. */
    waitText: async (needle, ms = 15000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await api.has(needle)) return true;
        await sleep(200);
      }
      throw new Error(`timed out waiting for text: ${needle}`);
    },
    waitGone: async (needle, ms = 15000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (!(await api.has(needle))) return true;
        await sleep(200);
      }
      throw new Error(`timed out waiting for text to disappear: ${needle}`);
    },
    /**
     * Click the first visible clickable element whose text (or aria-label/title) matches `label`: exact, then prefix,
     * then substring. Retries until `ms` so it survives enter animations. `within` scopes the search to a selector.
     */
    click: async (label, { within = 'body', ms = 8000, selector = CLICKABLE } = {}) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const ok = await s.exec(
          `${NORM}const want=norm(arguments[0]);const root=document.querySelector(arguments[1])||document.body;` +
            `const vis=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};` +
            `const els=[...root.querySelectorAll(arguments[2])].filter(vis);const t=e=>norm(e.textContent);const a=e=>norm(e.getAttribute('aria-label')||e.getAttribute('title')||'');` +
            `const el=els.find(e=>t(e)===want)||els.find(e=>a(e)===want)||els.find(e=>t(e).startsWith(want))||els.find(e=>a(e).startsWith(want))||els.find(e=>t(e).includes(want));` +
            `if(!el)return false;el.scrollIntoView({block:'center'});el.click();return true;`,
          [label, within, selector],
        );
        if (ok) return true;
        await sleep(200);
      }
      throw new Error(`could not find clickable "${label}" within ${within}`);
    },
    /** Click via CSS selector (first visible match). */
    clickSel: async (css, ms = 8000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const ok = await s.exec(`const e=[...document.querySelectorAll(arguments[0])].find(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0});if(!e)return false;e.scrollIntoView({block:'center'});e.click();return true`, [css]);
        if (ok) return true;
        await sleep(200);
      }
      throw new Error(`no visible element for ${css}`);
    },
    /**
     * Focus an input by label/placeholder/aria-label and type `value` into it, replacing what it held. Waits until the
     * field can take a click the way a person's would: shown, not fading in (its opacity, with its ancestors', is full
     * or holds still between two looks) and not covered or clipped at its centre (what WebDriver's click needs; a
     * section that is still expanding has a box before its field can be clicked). Text left from before is replaced
     * (see `dropLeftovers`).
     */
    fill: async (label, value, { ms = 8000 } = {}) => {
      const t0 = Date.now();
      let last = null;
      let prevOp = null;
      while (Date.now() - t0 < ms) {
        last = await s.exec(FIELD, [label]);
        const steady = last.state === 'reach' && (last.op >= 0.99 || (prevOp !== null && last.op > 0.2 && Math.abs(last.op - prevOp) < 0.005));
        prevOp = last.state === 'reach' ? last.op : null;
        if (steady) {
          const e = await s.find('[data-e2e-target="1"]');
          await s.exec(`document.querySelectorAll('[data-e2e-target]').forEach(e=>e.removeAttribute('data-e2e-target'))`);
          try {
            await s.click(e);
          } catch (err) {
            // Moved or covered between the look and the click (an animation frame): look again.
            last = { state: 'click', error: String(err.message).slice(0, 160) };
            prevOp = null;
            await sleep(100);
            continue;
          }
          await s.clear(e).catch(() => undefined);
          await s.type(e, value);
          await dropLeftovers(e, value);
          return e;
        }
        await sleep(last.state === 'none' ? 200 : 100);
      }
      if (!last || last.state === 'none') throw new Error(`no field labelled "${label}"`);
      throw new Error(`the field labelled "${label}" never became usable: ${JSON.stringify(last)}`);
    },
    /** Install error capture (window errors, rejections, console.error). Call after every full reload. */
    hookErrors: () =>
      s.exec(
        `if(!window.__e2eErrs){window.__e2eErrs=[];const push=m=>window.__e2eErrs.push(String(m).slice(0,400));` +
          `addEventListener('error',e=>push('error: '+(e.message||e.error)));addEventListener('unhandledrejection',e=>push('rejection: '+(e.reason&&e.reason.message||e.reason)));` +
          `const ce=console.error;console.error=(...a)=>{push('console.error: '+a.map(x=>x&&x.stack?x.stack:String(x)).join(' '));ce.apply(console,a)}}`,
      ),
    errors: () => s.exec('return window.__e2eErrs||[]'),
    clearErrors: () => s.exec('window.__e2eErrs=[]'),
    /** True when a route error boundary is showing. */
    crashed: () => s.exec(`return /ran into a problem|couldn.t open your workspace/i.test(document.body.innerText)`),
    shot: (name) => s.shot(join(shotsDir, `${prefix}-${name}.png`)),
    route: (hash) => s.exec(`location.hash=arguments[0]`, [hash]),
    hash: () => s.exec('return location.hash'),
  };
  return api;
}
