#!/usr/bin/env node
// Run desktop E2E specs against a built binary.
//   ULTRANOTE_BIN=target/debug/emp-app DISPLAY=:99 node scripts/e2e/run.mjs [spec-name ...]
// See scripts/e2e/README.md for the Xvfb / tauri-driver setup.
import { readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { busyPorts, PORT_OFFSETS, takeEnvEvents } from './lib/wd.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const shots = resolve(process.env.E2E_SHOTS || join(here, '..', '..', 'test-results', 'e2e'));
const wanted = process.argv.slice(2);
const files = readdirSync(join(here, 'specs')).filter((f) => f.endsWith('.mjs')).sort();
let failed = 0;
for (const f of files) {
  const mod = await import(join(here, 'specs', f));
  if (wanted.length && !wanted.includes(mod.name)) continue;
  // Ports the spec may use that are taken already: a session there would reach someone else's driver (each session
  // also refuses a busy port itself, see desktopSession).
  const base = Number(process.env.E2E_PORT || 0);
  if (base) {
    const busy = await busyPorts(base);
    if (busy.length) {
      console.log(`warn ${mod.name}: port(s) ${busy.join(', ')} already in use (E2E_PORT ${base} ${PORT_OFFSETS.map((d) => `+${d}`).join(' ')}); another lane's driver? Lane bases must be at least 30 apart.`);
    }
  }
  const t0 = Date.now();
  let { problems, env } = await attempt(mod);
  let retried = false;
  // The shared dev server reloaded or dropped the page while the spec ran (lib/flows.mjs holdDevReloads): the
  // failure says nothing about the app. Say so plainly, show what the first attempt saw, and run the spec once more.
  // A failure without the dev server's own evidence is never retried (Tauri's callback-id warning alone is not
  // evidence: it also happens in ordinary runs), and a retry that fails again still fails the run.
  if (problems.length && env.length && process.env.E2E_NO_RETRY !== '1') {
    console.log(`env  ${mod.name}: ENVIRONMENT PROBLEM (not an app failure): ${describeEnv(env)}. Problems in that attempt:`);
    for (const p of problems) console.log(`  (attempt 1) - ${p}`);
    console.log(`env  ${mod.name}: running it once more`);
    retried = true;
    ({ problems, env } = await attempt(mod));
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (problems.length) {
    failed++;
    // With the retry off (E2E_NO_RETRY=1) there was one attempt only: its dev-server evidence is not "again".
    const again = env.length ? ` — ENVIRONMENT PROBLEM${retried ? ' again' : ' (not retried: E2E_NO_RETRY=1)'}: ${describeEnv(env)}` : '';
    console.log(`FAIL ${mod.name} (${secs}s${retried ? ', on the retry' : ''})${again}`);
    for (const p of problems) console.log(`  - ${p}`);
  } else {
    console.log(`ok   ${mod.name} (${secs}s${retried ? ', passed on the retry after an environment problem' : ''})`);
    if (env.length) console.log(`  note: ${describeEnv(env)}; the spec passed anyway`);
  }
}
console.log(failed ? `\n${failed} spec(s) failed` : '\nall specs passed');

/** Runs one spec; returns its problems and the dev-server events its sessions recorded (lib/wd.mjs). */
async function attempt(mod) {
  takeEnvEvents();
  let problems;
  try {
    problems = await mod.default({ shots });
  } catch (e) {
    problems = [`threw: ${e.stack || e.message}`];
  }
  return { problems, env: takeEnvEvents().filter((e) => e.devServer) };
}

function describeEnv(env) {
  const notes = [...new Set(env.flatMap((e) => e.notes))];
  const reloaded = env.some((e) => e.reloaded === true) ? 'the page was reloaded under the spec; ' : '';
  return `${reloaded}${notes.join('; ')}`;
}
process.exit(failed ? 1 : 0);
