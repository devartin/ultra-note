// Cleanup that runs however a run ends: a normal exit, an uncaught error, or Ctrl+C / `kill` (SIGINT, SIGTERM,
// SIGHUP). Node runs `exit` listeners only on a normal exit; a signal with no listener ends the process without them, so
// temporary folders, data directories and drivers were left behind when a run was interrupted. The first `atExit` call
// installs the handlers; a signal runs every task, then exits with the usual 128 + signal number.
import { readdirSync, readFileSync, rmSync } from 'node:fs';

const tasks = [];
let installed = false;
let ran = false;

function runAll() {
  if (ran) return;
  ran = true;
  // Newest first: drivers and apps go before the folders they use.
  for (const task of tasks.splice(0).reverse()) {
    try {
      task();
    } catch {
      // Best effort: one failed step must not keep the rest from running.
    }
  }
}

const SIGNALS = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 };

function install() {
  if (installed) return;
  installed = true;
  process.once('exit', runAll);
  for (const [sig, n] of Object.entries(SIGNALS)) {
    process.once(sig, () => {
      runAll();
      process.exit(128 + n);
    });
  }
}

/** Run `task` (synchronous) when this process ends, by exit or by signal. Returns a function that cancels it. */
export function atExit(task) {
  install();
  tasks.push(task);
  return () => {
    const i = tasks.indexOf(task);
    if (i >= 0) tasks.splice(i, 1);
  };
}

/** Remove `dir` (a temporary folder) when this process ends, however it ends. Returns `dir`. */
export function removeDirOnExit(dir) {
  atExit(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Process ids whose environment has `XDG_DATA_HOME=<dataHome>` (the app a session launched for that data folder). */
export function pidsForDataHome(dataHome) {
  const want = `XDG_DATA_HOME=${dataHome}`;
  const out = [];
  for (const p of readdirSync('/proc')) {
    if (!/^\d+$/.test(p) || Number(p) === process.pid) continue;
    try {
      if (readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes(want)) out.push(Number(p));
    } catch {
      // Gone, or not ours to read.
    }
  }
  return out;
}

/**
 * The pid of the app launched for `dataHome`: of the processes with that data folder, the one whose command line names
 * `name` (tauri-driver and WebKitWebDriver share the folder but not the name). '' when it is not running.
 */
export function appPidForDataHome(dataHome, name = 'emp-app') {
  for (const pid of pidsForDataHome(dataHome)) {
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(name)) return String(pid);
    } catch {
      // Gone since the folder was matched.
    }
  }
  return '';
}

/** Kill (SIGKILL) every process launched for `dataHome`, synchronously: safe inside an exit handler. */
export function killDataHome(dataHome) {
  for (const pid of pidsForDataHome(dataHome)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
}
