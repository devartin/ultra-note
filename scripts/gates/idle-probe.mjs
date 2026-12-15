// Idle probe (1.0 brief §4 "No idle loops", §5 "no idle CPU"; CRT-11). Counts what the page schedules while nobody
// touches it: requestAnimationFrame callbacks, timers (setTimeout / setInterval with their delays), running CSS / WAAPI
// animations, DOM mutations, and, on desktop, the CPU time of the app and its web process.
//
// Works on any W3C WebDriver session from scripts/e2e/lib/wd.mjs (desktop or the WebKit browser build):
//
//   import { installIdleProbe, idleWindow, formatIdle } from '../../gates/idle-probe.mjs';
//   await installIdleProbe(s);           // wrap rAF and timers (idempotent; call again after a full reload)
//   await s.exec('location.hash="#/calendar"');   // screens mounted after install are fully covered
//   const r = await idleWindow(s, { ms: 3000, settleMs: 1000, dataHome: s.dataHome });
//   console.log(formatIdle('Calendar', r));
//
// Limits: timers and rAF loops started before installIdleProbe() are only seen when they reschedule themselves (a rAF
// loop always does). An interval created before the install is invisible to the counters, but shows in the CPU figures.
// Mount the screen after the install to cover it completely.
import { readdirSync, readFileSync } from 'node:fs';

/** In-page instrumentation. Installs once per document; counters are reset by each idle window. */
const INSTALL = `
if (!window.__empIdle) {
  const P = { on: false, raf: 0, rafSrc: {}, timers: [], muts: 0 };
  const src = () => {
    const lines = String(new Error().stack || '').split('\\n').map((l) => l.trim()).filter(Boolean);
    // Skip this wrapper's own frames.
    const own = lines.filter((l) => !/__empIdle|idleWrap/.test(l));
    return own.slice(1, 3).join(' < ').replace(/https?:\\/\\/[^/]+/g, '').replace(/\\?[^:)\\s]*/g, '').slice(0, 240);
  };
  const oRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function idleWrapRaf(cb) {
    if (P.on) { P.raf++; const k = src(); P.rafSrc[k] = (P.rafSrc[k] || 0) + 1; }
    return oRaf(cb);
  };
  P.setTimeout = window.setTimeout.bind(window);
  const wrapTimer = (name) => {
    const orig = window[name].bind(window);
    window[name] = function idleWrapTimer(cb, ms, ...a) {
      if (P.on) P.timers.push({ kind: name, ms: Number(ms) || 0, src: src() });
      return orig(cb, ms, ...a);
    };
  };
  wrapTimer('setTimeout');
  wrapTimer('setInterval');
  const mo = new MutationObserver((l) => { if (P.on) P.muts += l.length; });
  mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__empIdle = P;
}
return true;
`;

/** Install the counters in the current document (idempotent). */
export function installIdleProbe(s) {
  return s.exec(INSTALL);
}

/** The emp-app process and its WebKit children for a session's data directory (Linux, desktop sessions only). */
export function appPids(dataHome) {
  if (!dataHome) return [];
  const pids = [];
  for (const p of readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try {
      if (readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes(`XDG_DATA_HOME=${dataHome}`)) pids.push(Number(p));
    } catch {
      /* gone or not ours */
    }
  }
  return pids;
}

/** CPU ticks (utime + stime) per pid, with the process name. */
function cpuTicks(pids) {
  const out = new Map();
  for (const pid of pids) {
    try {
      const st = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const name = st.slice(st.indexOf('(') + 1, st.lastIndexOf(')'));
      const f = st.slice(st.lastIndexOf(')') + 2).split(' ');
      out.set(pid, { name, ticks: Number(f[11]) + Number(f[12]) });
    } catch {
      /* exited */
    }
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait `settleMs`, then count everything scheduled during `ms` of idle time. Returns
 *   { ms, raf, rafSources, timers, subSecondTimers, muts, running, infinite, cpu: [{ pid, name, pct }] }
 * `running` lists finite CSS / WAAPI animations still running at the end; `infinite` lists infinite ones.
 */
export async function idleWindow(s, { ms = 3000, settleMs = 1000, dataHome = s.dataHome } = {}) {
  await installIdleProbe(s);
  await sleep(settleMs);
  const pids = appPids(dataHome);
  const before = cpuTicks(pids);
  const t0 = Date.now();
  const r = await s.execAsync(
    `const done = arguments[arguments.length - 1];
     const P = window.__empIdle;
     P.raf = 0; P.rafSrc = {}; P.timers = []; P.muts = 0; P.on = true;
     // The window itself must not count: its end uses the unwrapped setTimeout.
     P.setTimeout(() => {
       P.on = false;
       const anims = document.getAnimations().filter((a) => a.playState === 'running').map((a) => {
         const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : {};
         const el = a.effect && a.effect.target;
         const who = el ? (el.tagName || '').toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '') : '?';
         return { name: a.animationName || a.transitionProperty || a.id || a.constructor.name, iterations: t.iterations, target: who };
       });
       done({ raf: P.raf, rafSources: P.rafSrc, timers: P.timers, muts: P.muts, anims });
     }, arguments[0]);`,
    [ms],
  );
  const wall = Date.now() - t0;
  const after = cpuTicks(pids);
  const hz = 100; // USER_HZ on Linux
  const cpu = [...after].map(([pid, a]) => ({ pid, name: a.name, pct: Math.round((((a.ticks - (before.get(pid)?.ticks ?? a.ticks)) / hz) * 1000 * 1000) / wall) / 10 }));
  const timers = groupTimers(r.timers);
  return {
    ms,
    raf: r.raf,
    rafSources: r.rafSources,
    timers,
    subSecondTimers: timers.filter((t) => t.ms < 1000).reduce((n, t) => n + t.n, 0),
    muts: r.muts,
    running: r.anims.filter((a) => a.iterations !== Infinity && a.iterations !== null),
    infinite: r.anims.filter((a) => a.iterations === Infinity || a.iterations === null),
    cpu,
  };
}

function groupTimers(list) {
  const m = new Map();
  for (const t of list) {
    const k = `${t.kind}|${t.ms}|${t.src}`;
    const e = m.get(k) ?? { kind: t.kind, ms: t.ms, src: t.src, n: 0 };
    e.n++;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n);
}

/** One readable line (plus sources when something ran). */
export function formatIdle(label, r) {
  const cpu = r.cpu.map((c) => `${c.name} ${c.pct}%`).join(', ');
  let out = `${label}: rAF ${r.raf}, timers ${r.timers.reduce((n, t) => n + t.n, 0)} (sub-second ${r.subSecondTimers}), mutations ${r.muts}, running ${r.running.length}, infinite ${r.infinite.length}${cpu ? `, CPU ${cpu}` : ''}`;
  for (const [src, n] of Object.entries(r.rafSources)) out += `\n    rAF ×${n} ${src}`;
  for (const t of r.timers) out += `\n    ${t.kind}(${t.ms}) ×${t.n} ${t.src}`;
  for (const a of [...r.running, ...r.infinite]) out += `\n    animation ${a.name} (${a.iterations}) on ${a.target}`;
  return out;
}
