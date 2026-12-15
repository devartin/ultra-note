# Desktop end-to-end tests

These specs drive the **real Ultranote binary** (Rust backend, WebKitGTK webview) over WebDriver, the same way a
person uses it. The browser demo (`npm run dev:mock`) runs a TypeScript mock in Chromium and cannot catch problems
that only exist in the desktop build — 0.3.0 shipped with Home and five of six apps crashing on desktop for exactly
that reason.

## One-time setup (Linux)

```sh
sudo apt-get install -y libwebkit2gtk-4.1-dev webkit2gtk-driver xvfb openbox dbus-x11
cargo install tauri-driver --locked
```

## Build and run

```sh
npx tauri build --debug --no-bundle          # production frontend + custom protocol, debug Rust (fast to build)
Xvfb :99 -screen 0 1440x900x24 & DISPLAY=:99 openbox &
export DISPLAY=:99 ULTRANOTE_BIN=$PWD/target/debug/emp-app
node scripts/e2e/run.mjs                      # every spec
node scripts/e2e/run.mjs smoke-apps           # one spec by its exported name
```

Screenshots go to `test-results/e2e/` (override with `E2E_SHOTS`). Each spec launches the app with a fresh data
directory (`XDG_DATA_HOME`), so specs are independent.

### Cleanup, also when a run is interrupted

The data directories `desktopSession()` creates, and the temporary folders a spec registers with `removeOnExit(dir)`
(`lib/shell.mjs`), are removed when the node process ends: on a normal exit, after a throw, and on Ctrl+C or `kill`
(SIGINT, SIGTERM, SIGHUP; the process then exits with 128 + the signal number). Before that, anything still running for
a session's data folder (tauri-driver, WebKitWebDriver, the app) is stopped, as is a WebKitWebDriver `webkitSession()`
started, so an interrupted run leaves no driver on its ports and no app holding the single-instance lock. `lib/cleanup.mjs` holds the mechanism (`atExit`); register a
spec's own temporary folders through `removeOnExit` rather than an `exit` listener, which a signal skips. `E2E_KEEP=1`
keeps the data directories for a look afterwards.

### Against the dev server (day to day)

`CARGO_TARGET_DIR=target/devurl cargo build -p emp-app` builds a debug binary that loads the Vite dev server
(`npm run dev:mock` on http://localhost:1420) with the real Rust backend, so frontend edits apply on reload. Point
`ULTRANOTE_BIN` at `target/devurl/debug/emp-app`. `waitBoot` holds Vite's reloads for the length of a spec.

### Against a release build (speed numbers, release checks)

The brief's performance targets (§5) are for a release build, and some problems only show there. A plain
`cargo build --release` of the dev-server binary is **not** one: `src-tauri/src/navigation.rs` lets the window load the
dev origin only in debug builds, so that binary opens on a blank page. Build the frontend into the binary instead,
either with Tauri's own build:

```sh
npx tauri build --no-bundle                  # runs `npm run build`, embeds dist/; binary: target/release/emp-app
```

or, to keep your own copy of the frontend (another runner may be rebuilding `dist/`), with cargo directly:

```sh
npx vite build --outDir /tmp/un-dist --emptyOutDir   # any folder outside the repo's dist/
TAURI_CONFIG='{"build":{"frontendDist":"/tmp/un-dist"}}' \
  cargo build -p emp-app --release --features tauri/custom-protocol   # binary: target/release/emp-app
export ULTRANOTE_BIN=$PWD/target/release/emp-app
```

`--features tauri/custom-protocol` is what makes the binary serve the embedded files (without it the window points at
the dev server); `TAURI_CONFIG` overrides `build.frontendDist` from `src-tauri/tauri.conf.json` for this build only.
A release build takes several minutes; copy the binary somewhere stable if other people build in the same target
directory. `holdDevReloads` does nothing there (there is no Vite client). The same build folder is what
`node scripts/bundle-budget.mjs --dist /tmp/un-dist` measures; never measure a `dist/` you did not just build.

Every spec runs on both binaries. A spec never imports the app's source modules (`/src/...`): the dev server serves
them, a release build (`tauri://localhost`) does not. Talk to the backend through Tauri's IPC instead (`lib/ipc.mjs`).

## Writing a spec

A spec is a module in `specs/` that exports `name` and a default async function returning a list of problems (empty
means pass). Use `desktopSession()` from `lib/wd.mjs`, `ui()` from `lib/ui.mjs` for text-based clicking, waiting and
error capture, and the flows in `lib/flows.mjs` for first run.

`webkitSession()` opens the browser build in WebKitGTK's MiniBrowser instead, for checks against the mock backend in
the desktop engine.

### The backend from a spec (`lib/ipc.mjs`)

- `invoke(s, cmd, req)` calls a command on the real Rust backend and resolves `{ ok }` or `{ err: { code, message } }`;
  `call(s, cmd, req)` resolves the value or null. Use them to seed data or read back what the UI saved.
- `fakeCommand(s, cmd, value)` answers one command in the page with `value` instead of asking the backend, for states
  a spec cannot reach on this machine (a connected Google account, say); `fakeCommand(s, cmd)` stops faking it. It works
  through the isolation iframe Tauri hands every IPC message to, so it behaves the same on the dev-server binary and on
  a release build, adds nothing to the app, and lasts until the page reloads (a lock reloads it).
- `lib/mutations.mjs` keeps a log of DOM mutations on an idle screen and names what changed, including values written
  back to what they already were (re-render churn); motion-idle uses it on Home.
- `appPidsForDataHome(s.dataHome)` (`lib/cleanup.mjs`) gives the app's pid for a session (to find its window with
  `xdotool search --pid`, or to stop it), read from `/proc` without starting a shell; `killApp(dataHome)` in
  `lib/shell.mjs` stops it.

### First run and sessions (`lib/flows.mjs`)

- `onboardPlain(s, u, { name, apps, tasks })` finishes the two first-run screens with "Not now" and returns on Home once
  the picked apps have built (`apps` are card labels such as `'Money'`, app ids, or the 0.3.x labels; Tasks is picked
  unless `tasks: false`). `onboardEncrypted(s, u, { password, saveTo })` locks with a password and returns the 24
  recovery words; with `saveTo` it saves the key through the native save dialog first (xdotool).
- `waitHome(s)` waits until Home is open with its content shown (its body fades in once every section has its data).
  Use it rather than waiting for sidebar text: below 900 px the sidebar is an overlay and its labels are not visible.
- `endSession(s)` ends the WebDriver session **and** kills the app if it outlived its window. A leftover instance holds
  the single-instance lock, and every later launch on the same D-Bus session hands over to it and exits (the WebDriver
  session then hangs for minutes). Running specs next to other people? Start your own bus
  (`dbus-daemon --session --fork --print-address=1`) and export its address.
- `waitBoot` also calls `holdDevReloads(s)`: against the dev-server binary, every saved source file makes Vite reload
  the open page and restart the spec halfway; this keeps the page on the code it booted with (no effect on a release
  build). Call it again after the app reloads itself (a lock does). It also records evidence of the reloads it cannot
  stop (see "The shared dev server can still reload a spec's page" below).

## Known quirks (read before writing a spec)

- **Ports.** Node's `fetch` refuses a fixed list of "bad ports" (5060, 5061, 6000, 6566, 6665–6669, 6697, 10080, …).
  `desktopSession()` rejects them up front with a clear message; pick an `E2E_PORT` whose `+1` (the native port) and
  any offsets your spec adds stay off that list (a base of 5050 puts `+10` on 5060). When the driver does not come up,
  the session kills it, so a retry on the same port is not blocked by a leftover `tauri-driver`.
- **Runners side by side need `E2E_PORT` bases at least 30 apart.** Specs use the base `+0..+3`, and some add `+10..+13`
  (firstrun-encrypted, crosslane-apps) or `+20..+23` (firstrun-resume, calendar-search-calendar's encrypted part); a
  probe of your own fits in `+4..+9`. With bases 10 apart, one runner's
  firstrun-encrypted reached the other's driver (`POST /session -> 500 Maximum number of active sessions`).
  `desktopSession()` now refuses a port something already listens on (after a short wait for a driver of your own
  that is still shutting down), and `run.mjs` warns before a spec when any of the base's ports are taken.
- **One display per runner.** Specs move the pointer, send keys and answer native dialogs with `xdotool`, so two
  runners on one X display steal each other's focus (spurious Alt+F4, focus and dialog failures). Give each runner its
  own Xvfb display with its own window manager and D-Bus session, e.g.
  `Xvfb :143 -screen 0 1440x900x24 & DISPLAY=:143 openbox & eval "$(DISPLAY=:143 dbus-launch --sh-syntax)"`, then export
  `DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `ULTRANOTE_BIN` and `E2E_PORT` for that runner only (one small `env.sh` per
  runner keeps this repeatable).
- **`location.reload()` inside a session.** In WebKitWebDriver, after a reload driven by `location.reload()`,
  element clicks and pointer actions may stop producing `pointerdown` (focus still moves), so Radix menu triggers no
  longer open. Prefer a route change (`location.hash = …`) to reset a screen; when a reload is the point of the test,
  open menus afterwards with a dispatched `PointerEvent('pointerdown')` or with the keyboard (focus + Enter), and call
  `holdDevReloads(s)` and `ui().hookErrors()` again.
- **The shared dev server can still reload a spec's page.** `holdDevReloads` stops Vite's update and reload messages,
  but a dev server that restarts (someone restarts `npm run dev:mock`, a Vite config or dependency change) drops its
  socket, and Vite reloads every open page once the server answers again; IPC answers meant for the old page then make
  Tauri warn "Couldn't find callback id". The spec fails halfway with symptoms that look like an app bug (a missing
  element, a lost dialog, a timeout). `holdDevReloads` records that evidence (Vite's `vite:ws:disconnect` and
  `vite:beforeFullReload` events, and Tauri's warning on a page hooked again after a reload) in the page's
  sessionStorage; `wd.mjs` collects it when the session ends, and `run.mjs` prints
  `env  <spec>: ENVIRONMENT PROBLEM (not an app failure): …` with the first attempt's problems and runs the spec once
  more. Only a failure that came with Vite's own evidence is retried: Tauri's warning alone is not enough (it also
  appears when the app reloads itself or a listener goes away mid-call), so it is only shown as detail. The retry
  decides the result, and an environment problem in the retry as well still fails the run
  (`FAIL <spec> … — ENVIRONMENT PROBLEM again: …`). A spec that passes despite a reload gets a `note:` line.
  `E2E_NO_RETRY=1` turns the retry off. A release build (`frontendDist` from a private `vite build`, see above) has no
  Vite client, so none of this can happen there: use one when a run must not depend on other people's dev server.
- **The backend does one-off work 3 s after an unlock.** `background.rs` `on_unlock` waits `AFTER_UNLOCK_DELAY`, then
  writes the month's net-worth snapshot (when Money is installed) and nudges the calendar sync; screens showing that
  data reload it once (Home's 300 ms reload debounces). That is a reload after a real change, not an idle loop, but an
  idle check that overlaps it counts the timers: a fast first run reaches Home about 1–2 s after the unlock. Call
  `waitUnlockFollowUp(s)` (flows.mjs; it uses `s.unlockedBy`, which `onboardPlain` / `onboardEncrypted` set when Home
  shows) before such a check, as motion-idle does.
- **WebKitWebDriver input degrades within a session.** After a button-2 (right-click) pointer action, or after about
  ten minutes of one long session, pointer actions can stop sending `pointerdown` (Radix menus and toolbar menus no
  longer open) and Shift goes missing from typed text (`:` arrives as `;`, capitals as lower case). The app itself
  keeps case; a new WebDriver session restores normal input. So: open context menus with a dispatched event, e.g.
  `el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX, clientY }))`,
  not a `pointerDown` with `button: 2`. The one exception is sheets-grid's "right-click then left-click" step: it keeps
  two real right-clicks (a row header, then a column header) on purpose, since they are what it tests; it is the last
  step of that spec with pointer actions, and it opens the toolbar menu after them with a click. Keep sessions short
  and start a fresh one (`endSession`, then `desktopSession` on the same `dataHome`) rather than driving one app for
  many minutes; check typed text that has capitals or punctuation (`exactFill` in `lib/shell.mjs` fails loudly). When
  a walk needs real input after the degradation, `xdotool` still works
  (`xdotool type`, `xdotool mousemove … click 1`): a viewport point is at the position `xdotool getwindowgeometry`
  reports for the app window, plus the point, minus 1 px in x and 20 px in y under openbox (it reports the frame, not
  the client area).
- **Dates.** Specs run on any day of the year. Never assume a fixed date or that "today + n days" stays in this month,
  week or year: near a month boundary the calendar's month view, Home's agenda, budgets ("this month") and "due this
  week" all move. Compute dates in the spec from the app's own today (or `new Date()` at run time), pick dates far
  enough inside a period, or set the date you need on the data you create.
- **Native GTK dialogs** (file open / save, folder pick) are driven with plain XTEST keys; on a busy display they
  occasionally miss. A spec should report that as a problem and carry on with the rest of its checks rather than
  throw, and it should answer only its own app's dialog (match the window by title, or by the app's pid).
