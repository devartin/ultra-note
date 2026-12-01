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

## Writing a spec

A spec is a module in `specs/` that exports `name` and a default async function returning a list of problems (empty
means pass). Use `desktopSession()` from `lib/wd.mjs`, `ui()` from `lib/ui.mjs` for text-based clicking, waiting and
error capture, and the flows in `lib/flows.mjs` for first run.

`webkitSession()` opens the browser build in WebKitGTK's MiniBrowser instead, for checks against the mock backend in
the desktop engine.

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
  build). Call it again after the app reloads itself (a lock does).

## Known quirks (read before writing a spec)

- **Ports.** Node's `fetch` refuses a fixed list of "bad ports" (5060, 5061, 6000, 6566, 6665–6669, 6697, 10080, …).
  `desktopSession()` rejects them up front with a clear message; pick an `E2E_PORT` whose `+1` (the native port) and
  any offsets your spec adds stay off that list (a base of 5050 puts `+10` on 5060). When the driver does not come up,
  the session kills it, so a retry on the same port is not blocked by a leftover `tauri-driver`.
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
- **Native GTK dialogs** (file open / save, folder pick) are driven with plain XTEST keys; on a busy display they
  occasionally miss. A spec should report that as a problem and carry on with the rest of its checks rather than
  throw, and it should answer only its own app's dialog (match the window by title, or by the app's pid).
