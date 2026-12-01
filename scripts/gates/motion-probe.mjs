// Frame-sampled motion timings on a live WebDriver session (desktop or WebKit browser build): brief §4 durations,
// measured the way a person sees them. Arm a sampler, perform the input (native click, key chord), then collect:
//
//   import { armSampler, collectSamples, summarize } from '../../gates/motion-probe.mjs';
//   await armSampler(s, { selector: '.emp-route', read: 'opacity', ms: 600 });
//   await s.click(await s.find('[data-id="…"]'));            // the next pointerdown / keydown starts the clock
//   const sum = summarize(await collectSamples(s));
//   // sum: { present, first, start, end, duration, from, to, values }  (ms after the input)
//
// `read` is 'opacity', 'opacity+text' ([opacity, text length]: see `visibleRamp`), 'transform', 'translateX', 'scale'
// or a CSS property name. Samples are taken every animation
// frame (≈16 ms) from the input until `ms` after it, querying `selector` each frame (elements may mount late).
// `pick: 'last'` samples the last match (e.g. the route that just mounted) instead of the first.

const ARM = `
const [sel, read, ms, pick, startNow] = arguments;
const S = (window.__empMotion = { t0: null, frames: [], anims: [], done: false });
const seen = new WeakSet();
/** Animations running on the element or its subtree (CSS transitions / animations, WAAPI, motion's native ones). */
const grab = (el) => {
  if (!el.getAnimations) return;
  for (const a of el.getAnimations({ subtree: true })) {
    if (seen.has(a)) continue;
    seen.add(a);
    const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : {};
    const kf = a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : [];
    const props = a.transitionProperty || a.animationName || [...new Set(kf.flatMap((k) => Object.keys(k).filter((x) => !['offset', 'easing', 'composite', 'computedOffset'].includes(x))))].join(',');
    S.anims.push({ kind: a.constructor.name, prop: props, duration: typeof t.duration === 'number' ? Math.round(t.duration) : null, delay: Math.round(t.delay || 0), iterations: t.iterations === Infinity ? 'infinite' : t.iterations, at: S.t0 === null ? null : Math.round(performance.now() - S.t0) });
  }
};
const value = (el) => {
  const cs = getComputedStyle(el);
  if (read === 'opacity+text') {
    // [effective opacity, characters of text]: whether what is fading is real content or an empty skeleton.
    let o = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity);
    return [Math.round(o * 1000) / 1000, (el.innerText || '').trim().length];
  }
  if (read === 'opacity') {
    // Effective opacity: multiply up the tree, so a fading ancestor counts.
    let o = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity);
    return Math.round(o * 1000) / 1000;
  }
  if (read === 'transform' ) return cs.transform;
  if (read === 'translateX' || read === 'scale' || read === 'scaleX' || read === 'translateY') {
    const t = cs.transform;
    if (!t || t === 'none') return read.startsWith('scale') ? 1 : 0;
    const m = t.match(/matrix\\(([^)]+)\\)/);
    if (!m) return t;
    const [a, b, , d, e, f] = m[1].split(',').map(Number);
    if (read === 'translateX') return Math.round(e * 10) / 10;
    if (read === 'translateY') return Math.round(f * 10) / 10;
    if (read === 'scaleX') return Math.round(a * 1000) / 1000;
    return Math.round(Math.hypot(a, b) * 1000) / 1000;
  }
  return cs.getPropertyValue(read);
};
// Read each frame's values after its frame callbacks have all run (a 0ms timer queued from the frame callback runs
// after the frame), so a callback that adjusts an animation later in the same frame (steadyFade's stall guard) is
// reflected: the sample is what was painted.
const tick = () => {
  if (S.t0 === null) return requestAnimationFrame(tick);
  const now = performance.now();
  setTimeout(() => {
    const all = document.querySelectorAll(sel);
    const el = pick === 'last' ? all[all.length - 1] : all[0];
    S.frames.push([Math.round(now - S.t0), el ? 1 : 0, el ? value(el) : null]);
    if (el) grab(el);
  }, 0);
  if (now - S.t0 < ms) requestAnimationFrame(tick);
  else setTimeout(() => (S.done = true), 0);
};
const start = (e) => {
  if (S.t0 !== null) return;
  S.t0 = e && e.timeStamp ? e.timeStamp : performance.now();
  removeEventListener('pointerdown', start, true);
  removeEventListener('keydown', start, true);
};
if (startNow) start();
else {
  addEventListener('pointerdown', start, true);
  addEventListener('keydown', start, true);
}
requestAnimationFrame(tick);
return true;
`;

export function armSampler(s, { selector, read = 'opacity', ms = 700, pick = 'first', startNow = false }) {
  return s.exec(ARM, [selector, read, ms, pick, startNow]);
}

/** Wait for the sampler to finish and return its frames: [msAfterInput, present (0/1), value]. */
export async function collectSamples(s, maxWait = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxWait) {
    const r = await s.exec('const S=window.__empMotion;return S&&S.done?S.frames:null');
    if (r) return r;
    await new Promise((res) => setTimeout(res, 50));
  }
  return s.exec('return (window.__empMotion&&window.__empMotion.frames)||[]');
}

/**
 * The animations the last sampler saw on its element (and subtree) while sampling: { kind, prop, duration, delay,
 * iterations, at } — `duration` is the animation's own timing in ms, independent of how late the first frame painted.
 */
export function collectAnimations(s) {
  return s.exec('return (window.__empMotion&&window.__empMotion.anims)||[]');
}

const same = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.002 : a === b);

/**
 * Reduce frames to the visible animation:
 *   first     first frame the element is present
 *   start     last frame still at the initial value before it started changing (≈ when the motion began)
 *   end       first frame at the final value after the last change
 *   duration  end − start (frame resolution ≈ 16 ms)
 *   from/to   initial and final values; values: the distinct values in order (compact)
 * When nothing changes after the element appears, duration is 0 (instant).
 */
export function summarize(frames, { fromPresent = true } = {}) {
  const f = fromPresent ? frames.filter((x) => x[1]) : frames;
  if (!f.length) return { present: false, first: null, start: null, end: null, duration: null, from: null, to: null, values: [] };
  const to = f[f.length - 1][2];
  const from = f[0][2];
  let lastChange = -1;
  for (let i = 1; i < f.length; i++) if (!same(f[i][2], f[i - 1][2])) lastChange = i;
  let firstChange = -1;
  for (let i = 1; i < f.length; i++)
    if (!same(f[i][2], f[i - 1][2])) {
      firstChange = i;
      break;
    }
  const values = [];
  for (const x of f) if (!values.length || !same(values[values.length - 1][1], x[2])) values.push([x[0], x[2]]);
  if (lastChange < 0) return { present: true, first: f[0][0], start: f[0][0], end: f[0][0], duration: 0, from, to, values };
  const start = f[firstChange - 1][0];
  const end = f[lastChange][0];
  return { present: true, first: f[0][0], start, end, duration: end - start, from, to, values };
}

/** Compact string of a summary for logs. */
export function fmt(sum) {
  if (!sum.present) return 'not present';
  const vals = sum.values.map(([t, v]) => `${t}:${typeof v === 'number' ? v : String(v).replace(/matrix\(([^)]+)\)/, (_, m) => m.split(',').map((x) => Math.round(Number(x) * 1000) / 1000).join(','))}`);
  return `first ${sum.first} ms, motion ${sum.start}→${sum.end} ms (${sum.duration} ms), ${vals.length > 9 ? vals.slice(0, 4).join(' ') + ' … ' + vals.slice(-3).join(' ') : vals.join(' ')}`;
}

/**
 * The fade a person sees over real content, from 'opacity+text' frames: starts at the first frame that shows text
 * (an empty skeleton fading in does not count), ends at the first frame at ≥ .99 after it.
 *   firstContent  ms of the first frame with text; opacityAtContent its opacity (≈ 0 when the fade starts with it)
 *   ramp          ms from that frame to full opacity; frames  frames painted in between; maxGap  longest frame gap
 * A fade that ran over an empty host and then showed the content at once reads as opacityAtContent 1 and ramp 0.
 */
export function visibleRamp(frames) {
  const f = frames.filter((x) => x[1] && Array.isArray(x[2]));
  const i = f.findIndex((x) => x[2][1] > 0);
  if (i < 0) return { present: f.length > 0, firstContent: null, opacityAtContent: null, ramp: null, frames: 0, maxGap: 0 };
  let j = i;
  while (j < f.length && f[j][2][0] < 0.99) j++;
  const end = j < f.length ? j : f.length - 1;
  let maxGap = 0;
  for (let k = i + 1; k <= end; k++) maxGap = Math.max(maxGap, f[k][0] - f[k - 1][0]);
  return { present: true, firstContent: f[i][0], opacityAtContent: f[i][2][0], ramp: f[end][0] - f[i][0], frames: end - i, maxGap };
}
