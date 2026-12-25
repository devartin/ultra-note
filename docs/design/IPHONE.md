# Ultranote for iPhone: product and architecture plan

**Status:** plan for the first iPhone version (v1), written to be built today by parallel agents. Rules that carry over
unchanged: `ULTRANOTE-1.0.md` §1 (words), `DESIGN.md` (paper, ink and keys; tokens; no blur, no emoji), motion tiers.
Where this file is more specific about the phone, this file wins. Desktop behaviour must not change.

**In one paragraph.** Same Rust core, same React codebase, one Tauri 2 iOS app. The desktop shell never renders on a
phone. A separate lazy entry, `src/mobile/`, has its own navigation, screens and primitives, and calls the same `api`,
stores and pure helpers. We share logic, not layouts: the desktop screens at 393 px today wrap their tabs onto two
lines, print `Press ↵` hints, need a right-click to log a habit amount, squeeze Settings labels to one word per line and
shrink a month grid to unreadable chips.

---

## 1. What the phone is for

| People do this | Target | Where |
|---|---|---|
| Capture a thought | 2 taps and typing | Capture key, on every root screen |
| Tick a task | 1 tap from launch | Today |
| Check in a habit | 1 tap from launch | Today |
| Log an expense | 2 taps, amount, payee | Capture, Expense |
| Look something up | pull down, type | Today, Browse |
| Read and lightly edit a note | 2 taps | Browse, Today › Recent |
| Glance at money | 0 to 1 tap | Today line, Money tab |
| Glance at the day | 0 taps | Today |

If a screen does not serve one of these, it is read-only or left out.

### 1.1 Screen by screen

"Logic" is reused as is. "Phone UI" is new code in `src/mobile/`.

| Desktop | On the phone | Reused logic |
|---|---|---|
| Home | **Today**, phone UI | `home/data.ts` (`useTodayEvents`, `useAgendaNow`, `useNoteTodos`, `useRecentPages`), `lifeapps/views.ts` (`useTodayTasks`, `useHabitsView`). Not `useMoneyGlance`: it preloads the desktop Money chunks. Call `api.finance.glance` |
| Capture field, palette capture | **Capture sheet**, phone UI | `search/capture.ts`, `runCapture.tsx`, `useExtras.ts` |
| Tasks | **Tasks**, phone UI: lists, swipe, detail | `taskWindow.ts`, `views.ts`, `cells.ts`, `quickAdd.ts`. Review tab: left out |
| Habits | **Habits**, phone UI: check-in, amount, streak, last 7 days | `useHabitsView`, `cells.ts`. Stats charts and 144-day heatmap: left out |
| Document | **Note**: phone header and toolbar around the shared editor | `editor/Editor.tsx`, `useDocSave`, `lib/editorCommands.ts`, `lib/blocks.ts`, `lib/assets.ts` |
| Project | **Project**, phone UI: contents, then notes | `projects/actions.ts`, `summary.ts`, `stores/tree.ts` |
| Database | **Records**, phone UI: a list of two-line rows in the view's filter, sort and groups | `api.db.query` with `viewId`, `databases/store.ts`. View, filter and property setup, formulas: left out (Mac) |
| Row page | **Record**: properties as a form, body in the editor | `properties/CellView.tsx` for display, `engine/values.ts` |
| Spreadsheet | **Sheet**: read, plus change one cell's value | `sheet_get_range`, `sheet_set_cells`. Structure, formats, charts, fill, sort: left out (Mac) |
| Money | **Money**, phone UI: net worth, left to spend, to review, bills, transactions, budget, accounts | `ledger.ts`, `shared/format.ts`, `finance_*`. Import, rules, reconcile, debt, forecast, sankey: left out (Mac) |
| Investments, Markets, Taxes | One read-only summary screen each. Taxes: tick a document as received | `usePortfolioSummary`, `useWatchlists`, `useQuotes`, `useTaxData` |
| Calendar | **Calendar**, phone UI: month strip and agenda; add, edit, delete own events | `calendar_events`, `reminders.tsx` helpers |
| Search palette | **Search**, phone UI; no commands | `stores/search.ts`, `search/fuzzy.ts` |
| Sidebar | **Browse**, phone UI | `selectSectionRows`, `selectProjects`, `appIndexOf` |
| App gallery and wizard | **Add an app**: a plain list; builds with defaults as first run does | `setup.ts`. Tune up: left out (Mac) |
| Settings | **Settings**, phone UI, five short screens | settings store. API keys, Google sign-in, log viewers, density, sidebar: left out |
| First run, lock | Phone UI | `Onboarding/model.ts`, `setup.ts`, `PasswordField`, `RecoveryUnlock` |
| Trash | Phone UI: list, restore | `trash_list`, `page_restore` |

**Why things are left out:** they are set up once at a desk (import, rules, wizard, database views), need width (sheets
editing, sankey), or need a browser round trip iOS suspends (Google sign-in uses a loopback redirect). A phone screen
that lacks something says so once in plain words ("Change views on your Mac"), never with a dead button.

**Also out of v1:** iPad layout (the app runs in iPhone size there), widgets, share extension, Siri, Apple Watch, sync.

---

## 2. Navigation

### 2.1 Tab bar

Five slots, always in this order, labels always visible:

```
  Today      Tasks      [ + ]      Money      Browse
```

- The centre is the **capture key**, not a tab: the one ink key on root screens (52×52, radius 12, sits 6 pt above the
  bar's hairline). No other primary button appears on a root screen. Tap opens Capture. Long press (350 ms) opens an
  action sheet: To-do, Note, Expense, Photo.
- Apps are optional, so slots 2 and 4 fall back in a fixed order, read from `useWorkspace().lifeapps`:
  slot 2 = Tasks, else Calendar. Slot 4 = Money, else Habits, else Calendar (if not in slot 2), else Search.
  Everything not in a tab is in Browse.
- Bar: 50 pt plus the bottom safe area, opaque `--bg-canvas`, 1 px top hairline. Selected = ink and weight 600,
  others secondary. No pill, no blur. Tap the active tab: pop to root; at root: scroll to top.
- The bar hides while the keyboard is up and on Note, Record and Sheet (they use the bottom for their own tools).

### 2.2 Stacks, titles, sheets

- Each tab keeps its own stack and scroll position. Switching tabs is instant (C0).
- **Large title** on root screens and lists: 32/38 700, −0.02em, in the scroll content. When it scrolls under the
  44 pt nav bar, the 17/22 600 inline title fades in (120 ms) and the bar gets its hairline.
- **Push:** the new screen slides in from the right over 240 ms ease-out, the one below moves −28%. Pop 200 ms.
  Back button: chevron and the previous title (truncated), 44 pt high, left.
- **Swipe back** from the left 24 pt edge. The screen follows the finger with no delay. Commit when released past 35%
  of the width or faster than 0.5 px/ms; otherwise settle back. Never starts on a horizontally scrolling element.
- **Sheets** for quick, finishable things: capture, task, transaction, event, habit amount, pickers. Detents `fit`,
  `medium` (55%), `large` (screen minus the top safe area and 10 pt). Grabber 36×5. Drag down to dismiss; drag
  up to go from medium to large. With unsaved text a drag asks "Discard?" in an action sheet.
- **Push** for places: notes, projects, records, sheets, databases, settings.

### 2.3 Bridge to the desktop router (so shared code keeps working)

Shared code calls `navigate(route)`, `useUi.openPeek(route)` and `openPalette()`. `src/mobile/nav/bridge.ts` handles all
three; feature code is not touched.

- `usePhoneNav` is the source of truth. The bridge mirrors its top route into `useNav` with `navigate(r, { replace: true })`
  so `useRoute()`, the URL hash and `lastRoute` stay right. A module flag stops echoes.
- A `useNav` change that did not come from the bridge becomes `phoneNav.open(route)`. If the route is a tab's root,
  select that tab; if it equals the screen below the top, pop; otherwise push on the current tab.
- `useUi.peek` set: push that route and clear `peek`. `paletteOpen`: open Search and close the palette state.
- `openExternal` shows a phone sheet. `importOpen`: toast "Import files on your Mac", then reset.
- The `search` route exists only on the phone and is not mirrored into `useNav`.

---

## 3. Look and feel

Same materials as desktop: paper, hairlines, one ink key. What makes the phone ours:

1. **The day rule.** Under Today's date, one hairline stands for 7:00 to 23:00. Events are 3 px ink segments on it and
   now is a 7 px dot. You see how full the day is before reading a word. An event outside those hours widens it. Static, positioned once
   per agenda change (`useAgendaNow`), no ticking. Tap opens the day in Calendar.
2. **The capture key.** It presses (.98, 100 ms) with a light haptic, the sheet rises with the keyboard, and on save the
   sheet drops and the new row appears in Today (`rowInsert`, 160 ms).
3. **Statement numerals** at phone size: one hero figure per screen, 40/46 600.
4. **Done for today.** When the last due task or habit is ticked: the drawn ink check, the line "All done for today",
   a success haptic. No confetti.

| Role | Size/line, weight | | Metric | Value |
|---|---|---|---|---|
| Large title | 32/38, 700 | | Page margin | 20 |
| Nav title, row title | 17/22, 600 / 400 | | Row, one line / two lines | 48 / 62 min |
| Document body | 17/26, 400 | | Section gap | 28 |
| Section head over a hairline | 15/20, 600 | | Field height | 48 |
| Row meta | 14/18, 400 | | Button | 50, full width in sheets |
| Hero figure | 40/46, 600 | | Radii | 4, 6, 10, 12 only |
| Caption, tab label | 13/17, 11/13 500 | | Row icon | 20, 1.5 stroke |

- **Touch targets:** 44×44 pt minimum hit area, extended with `::before` when the drawing is smaller. 8 pt between
  neighbouring targets. Nothing works only by hover, right-click, long press or swipe: each also has a visible path.
- **Dark mode:** Match iPhone (default), Light, Dark, Midnight, from the existing `[data-theme]` tokens. The status bar,
  keyboard and pickers must follow the app's theme (N9).
- **Dynamic Type:** a hidden probe with `font: -apple-system-body` is measured at start and on return to the app;
  `--type-scale = size / 17`, clamped 0.85 to 1.6. Every phone size is `calc(Npx * var(--type-scale))`. Tab labels clamp
  at 1.2. From 1.35, `html[data-type="large"]`: row meta moves under the title and side-by-side figures stack. The
  desktop Text size, density and zoom settings are ignored.
- **Safe areas:** `viewport-fit=cover`; use `--sat`, `--sab` (never `env()` directly). Nav bar top = `--sat`, so nothing
  sits beside the Dynamic Island; content scrolls under an opaque bar. No Live Activities in v1. Portrait only.
- **Motion:** new register entries, all C2 or lower: `phonePush` 240/200, `phoneSheet` 240/200, `phoneSwipe` 160/160,
  `phoneTab` 0/0. Finger-driven movement has no duration. Reduced motion: push and sheet become an 80 ms fade.
- **Haptics:** `press` capture key, sheet detent snap. `tick` task or habit ticked, swipe action armed, pull to search
  armed. `success` saved capture, day done, Face ID unlock. `warning` delete, wrong password. Never on scroll or typing.
- **VoiceOver:** screens set focus to their title on push, sheets trap focus, swipe actions are in the row's "More" menu.
- **Words:** "this iPhone" where the desktop says "this computer". No keyboard shortcuts, no "click".

### 3.1 Keyboard

- `useKeyboard()` derives the height from `visualViewport` and writes `--kb` on `<html>`. Screens and sheets pad by
  `max(--sab, --kb)`; WKWebView's own document scroll is undone (`window.scrollTo(0, 0)`), so bars never move.
- The focused field stays at least 16 pt above the keyboard. Dragging a list down dismisses the keyboard.
- Inputs are never below 16 px (WebKit zooms the page otherwise). Use `inputmode`, `enterkeyhint`, `autocapitalize`.
  Dates, times and simple choices use native `<input type="date|time">` and `<select>`: iOS shows its own pickers.
- WebKit opens the keyboard only for a focus made inside a tap. A field that mounts after a tap must use
  `primeKeyboard()` (§7.1) in the tap handler. An `autoFocus` alone will not work on a device, although it does in Chrome.
- **Editor toolbar:** 44 pt, attached to the keyboard, one scrolling row and a fixed Done key:
  `Aa · To-do · List · Indent · Outdent · Bold · Link · Photo · @ · Undo · Redo | Done`. `Aa` swaps the keyboard for a
  block panel of the same height (Text, Heading 1 to 3, lists, Quote, Callout, Toggle, Divider, Code). Buttons use
  `onPointerDown` + `preventDefault` so the selection and the keyboard stay.

---

## 4. Screens

**Today.** Large title: the weekday and date; right: Search and Settings icons. Day rule. Then, only when not empty:
Agenda (timed events; all-day as one line), To do (starred, late, due, today's note to-dos; 6 rows, "N more"), Habits
(each due habit is a row with a round check; quantity habits open an amount sheet), Money (one line: left this month, one
alert), Recent (5). First run adds one block at the top with the apps being built and "Bring your workspace from
your Mac". Empty day: "Nothing due today" and the capture key is enough.

**Capture.** One field, already focused. Under it, what will happen in words ("Task · Fri, Nov 27 · Inbox"), from
`describeCapture`. Above the keyboard: `To-do | Note | Expense` and Save. Typing `−4.50 coffee` selects Expense by
itself; choosing Expense shows amount (decimal pad), payee, the six most used categories as chips, account. Choosing a
kind builds the `Capture` object directly, it does not prepend prefixes. Photo: `<input type="file" accept="image/*">`,
downscale to 2048 px, `uploadBlob`, image block in today's note. Save closes with an Undo toast; "Save and add another"
is the keyboard's return key. A draft survives closing the app (kv `ui.phone`/`capture`).

**Tasks.** Chips for the lists (Inbox, Next, Scheduled, Waiting, Someday, Done) with counts, then a virtual list. Tap the
check: tick, strike, leave (existing `taskComplete` timing). Swipe right: Done. Swipe left: Tomorrow, Delete. Tap a row:
sheet with title, due, list, priority, repeat, notes, reminder, delete.

**Habits.** Check-in grouped by time of day, streak, seven dots for the last week (`heatDays: 7`).

**Money.** Hero: left to spend this month (or to be assigned); under it net worth with 30-day change and a 1-year line.
Rows: To review (n), Upcoming bills (next 3), Budget, Accounts, Transactions. Review is a stack: one transaction, its
category chips, "Next". Transaction list grouped by day; swipe left: Category, Delete. Add opens Capture on Expense.
Hide numbers: the eye in the nav bar, using the existing privacy store and `<Amount>`.

**Calendar.** One-month strip that collapses to a week on scroll; dots for busy days; agenda below for the chosen day.
Plus in the nav bar adds an event. Google and .ics events are read-only.

**Browse.** Search field at the top, then Favorites, Projects, Documents, Spreadsheets, Apps, Calendar, Trash. Rows push
their children (no nested carets). Nav bar plus: Document, Project. Swipe left on a page: Favorite, Move, Delete.

**Note.** Icon and title, the document, a Saved state in the nav bar only when not saved. Reading and text editing are
first class. Tables scroll sideways inside the page; columns stack; embedded databases, sheets, charts show a card with
the title that opens the phone screen. More menu: Favorite, Move, Add to project, Copy as Markdown, Delete. No block
handles, no drag, no bubble toolbar.

**Records, Record, Sheet.** Records: title plus the first two visible properties; the view picker in the nav bar. Record:
label over value rows; text, number, money, select, status, date, check, URL edit in place, others show read-only. Sheet:
frozen first row and column, tap a cell to see its full value and formula in a bottom bar, edit the value there.

**Search.** Results as you type from `useSearch`, grouped Top results, Pages, Records, Events. Recents before typing.
**Pull to search:** pull Today, Tasks or Browse down 64 pt, a tick, release, Search opens with the keyboard.

**Settings.** Appearance · Privacy (Face ID, password, recovery key, lock after, hide numbers) · Backups and moving data ·
General (name, region, currency) · About.

---

## 5. Architecture

### 5.1 Choosing the phone interface at run time

`src/lib/phone.ts` (outside `src/mobile/` because stores import it; no other imports):

```ts
export const isPhone: boolean =
  import.meta.env.VITE_PHONE === 'only' ||
  ((import.meta.env.VITE_ALLOW_MOCK === '1' || import.meta.env.VITE_BRIDGE === '1') &&
    new URLSearchParams(location.search).get('phone') === '1');
```

| Build | `VITE_PHONE` | Result |
|---|---|---|
| Desktop release | unset | `isPhone` folds to `false`; the `import("@/mobile/…")` calls are dead code and leave the bundle, the way the mock does today |
| iOS (`tauri.ios.conf.json`: `beforeBuildCommand: "VITE_PHONE=only npm run build"`, same for dev) | `only` | Always phone |
| Browser preview, on the mock or on the real Rust backend (`VITE_BRIDGE=1`, `src-tauri/examples/devbridge`) | unset | Phone with `?phone=1` |

Preview: `http://127.0.0.1:1430/?seed=demo&phone=1#/home`. Extra development switches, read only in these
previews: `&safe=1` (`--sat: 59px; --sab: 34px`), `&kb=336` (simulated keyboard while a field has focus), `&type=1.5`.

Edits outside `src/mobile/` (lane F0 only, a few lines each):

- `App.tsx`: `useShellReady` waits for the phone entry; `PhaseOutlet` renders `MobileOnboarding`, `MobileLock`,
  `MobileRoot` on the phone. Guard the **import**, not only the use, or desktop keeps the chunk. This exact form was
  checked with small Vite builds: no phone JS or CSS in the desktop output, present in the iOS and preview ones.

  ```ts
  const PHONE_POSSIBLE =
    import.meta.env.VITE_PHONE === 'only' || import.meta.env.VITE_ALLOW_MOCK === '1' || import.meta.env.VITE_BRIDGE === '1';
  const MobileRoot = PHONE_POSSIBLE ? lazy(() => import('@/mobile/MobileRoot')) : null;
  // render: PHONE_POSSIBLE && isPhone && MobileRoot ? <MobileRoot/> : <Shell/>
  ```
- `routes.tsx`: skip the five `registerShellPreload` calls and make `preloadRoute` a no-op on the phone. Otherwise the
  phone downloads the desktop shell, editor, palette and Settings at idle.
- `stores/ui.ts` `applyZoom`: return when `isPhone`. Zoom is stored in the workspace, so a Mac at 130% would carry over.
- `boot.ts` `enterShell`: on the phone always start at Today; skip `installShortcuts` and `installLockHint`.
- `editor/Editor.tsx`: no `<BubbleToolbar>` and `<BlockHandle>` when `isPhone` (both are built for a pointer).
- `index.html`: add `viewport-fit=cover`. `main.tsx`: set `data-phone` on `<html>` before render.
- `ui/motion/register.ts`: the four entries in §3. `backend/types.ts`: `Platform` gains `'ios'`.

Every phone rule in `mobile.css` starts with `[data-phone]` or `.ph-`. It is imported only by `MobileRoot`, `MobileLock`
and `MobileOnboarding`, so desktop never loads it.

### 5.2 Offline and lifecycle

- Everything works offline; the database is on the phone. Only quotes and Google calendar need a network. They show the
  last values and "Updated 2 h ago", never an error screen.
- iOS can end the app at any time in the background. On `visibilitychange` to hidden: `flushAll()`. The editor already
  saves on hidden; every phone form registers with `registerFlush`.
- On return: re-check the day, Dynamic Type and the lock.

### 5.3 Performance budgets (release build, iPhone 12 class)

| Moment | Budget |
|---|---|
| First paint (paper, title, tab bar) | 700 ms from launch |
| Today usable, not encrypted | 1.3 s from launch |
| Face ID match to Today | 600 ms |
| Tap to first frame of a push, tab switch | 100 ms, 50 ms |
| Capture: tap to focused field | 100 ms |
| Note opens (first / again) | 600 / 250 ms |
| Scrolling 2,000 tasks or 20,000 transactions | no task over 50 ms; at most 40 rows in the DOM |
| JS + CSS before Today is usable (gzip) | 300 KB. The shared entry is 230 KB today, so Today and the phone shell get 70 KB |
| Any other phone screen chunk (gzip) | 25 KB, editor excluded |
| Desktop bundle change | 0 new chunks, Home boot within 1 KB |

No import of the editor, recharts, dnd-kit, cmdk or chrono from Today, the tab bar or the kit. Charts on the phone are
`charts/Sparkline` or a small SVG path. The capture parser (chrono, 49 KB gzip) and then the editor
(about 195 KB) load at idle after Today is ready.

### 5.4 Native needs (owned by the Rust/iOS agents, not by the mobile lanes)

The iOS side is being written now in `src-tauri/src/platform/ios.rs`, which plans modules `lifecycle`, `share` and
`biometric`. **Names in `contract.ts` win over the ones below.** For any command not there yet, use the name in the table; F0 adds it in one
change everywhere, because tests compare SPEC §11.3 with both `contract.ts` and Rust's `ALL_COMMANDS` (names, order, a
count of 280): SPEC, contract, flags, mock, `ALL_COMMANDS`, and a Rust handler returning `UNSUPPORTED` that the Rust
agent then fills in. Only `src/mobile/native.ts` calls these commands, so a different name is a one-line change there. It
treats `UNSUPPORTED` as "not there". The event `phone:open-backup` goes in the same way (`EventMap`, `events.rs`).

| # | Need | Notes |
|---|---|---|
| N1 | iPhone only, portrait, iOS 17+, launch screen in canvas colours | `src-tauri/tauri.ios.conf.json`; `app_info.platform = "ios"` |
| N2 | **Restore without restarting.** `restart_soon` cannot work on iOS (no relaunch) | Close the store, set `current-vault`, reopen in process, reload the webview. Used by `backup_restore` and `backup_vault_open` |
| N3 | **Lock rule.** Today any gap over 30 s counts as sleep and locks | On iOS lock after `onBlurMinutes ?? 5` in the background, measured with a clock that runs while the phone sleeps (`Instant` does not), checked before the first frame on return |
| N4 | `vault_biometric({}) → { kind: 'face'\|'touch'\|'none', enabled }`, `vault_biometric_set({ enabled, password? })`, `vault_unlock_biometric({}) → VaultStatus` | A random secret in the Keychain (`biometryCurrentSet`, this device only) wraps the workspace key in a file **outside** the vault: no format change, never in a backup. The password is not stored. The first and third work while locked. Needs `NSFaceIDUsageDescription` |
| N5 | `phone_haptic({ kind: 'press'\|'tick'\|'success'\|'warning' })` | Fire and forget |
| N6 | `phone_export_grant({ purpose: 'backup'\|'export', suggestedName }) → FileGrant`, `phone_share({ grantId }) → { shared }` | Writes to a temporary folder, then the iOS share sheet (AirDrop, Save to Files); delete the file afterwards. The dialog plugin's iOS save creates an empty file and hands back a URL outside the sandbox, so do not rely on `file_save_grant`. Fallback: write to Documents with `UIFileSharingEnabled` |
| N7 | Open `.empbackup` from AirDrop or Files | File association with an exported type; `RunEvent::Opened` copies the file in, issues a restore grant, emits `phone:open-backup`. Hold it until the UI is ready. Check that the file picker lets you choose `.empbackup`: the dialog plugin first reads the extension as a MIME type |
| N8 | Reminders while the app is closed | The in-app ticker stops when suspended. Schedule the next 60 as local notifications on every change and on leaving. Encrypted workspace: generic text |
| N9 | Theme, keyboard bar, cover | Set the window's interface style from the theme; remove the input accessory bar (`with_input_accessory_view_builder`); no link previews; plain paper cover while the app is inactive (app switcher) |
| N10 | Device key of an unencrypted workspace | Keychain class must survive a move to a new iPhone, or a restored phone could not open its own data |
| N11 | Getting Started text for the phone | It mentions ⌘N and "this computer"; seed a phone version on iOS |

---

## 6. Moving data between Mac and iPhone

### 6.1 v1: a hand-off, not sync

There is no sync and no server. **We say so in the app.** v1 copies the whole workspace in one encrypted file, using
what exists: `backup_create` writes a single `.empbackup` with attachments, `backup_restore` checks it fully and opens it
as a **new** workspace. Nothing is overwritten or merged.

| | Encrypted workspace | Not encrypted |
|---|---|---|
| Sealed with | the workspace key | a backup password (10+ characters, asked when sending) |
| To open on the other device | the workspace password, or the 24 recovery words | that backup password |

**Mac to iPhone.** Settings › Backups & data › More options › *Save a backup file*. AirDrop it, or put it in iCloud
Drive. On the iPhone, open the file (N7), or tap *Bring your workspace from your Mac* in first run or Settings. Enter the
password, watch progress, land on Today.

**iPhone to Mac.** Settings › Backups and moving data › *Send to your Mac* → share sheet → AirDrop. On the Mac:
*Restore from a backup*.

Required behaviour:

- Before sending or bringing in: "This copies your whole workspace. After that, the two copies change separately. Work on
  one device at a time, then send it back."
- Before replacing on a phone that has a workspace: "What you added on this iPhone stays in *Alex's workspace* on this
  iPhone. It won't be in the new one." with that workspace's last change date. Never claim to know which copy is newer.
- Afterwards the earlier workspace is under *Other workspaces on this iPhone* (`backup_vaults`, `backup_vault_open`).
- Show "Brought from a backup made Dec 24, 2:02 PM" (kv `ui.phone`/`handoff`) and "Last sent".
- Wrong password: stay on the field, keep the file chosen (the grant is only peeked). A backup from a newer Ultranote:
  "Update Ultranote on this iPhone, then try again."
- `.empsnap` automatic backups are refused with a reason: their attachments are in a separate folder.
- Face ID is off after a hand-off until turned on again. Google and API keys travel inside the encrypted file.

### 6.2 Later: real sync (not today)

1. **A mergeable store.** Ids are stable and rows and pages keep `deleted_at` and `rev`, but there is no change log. Add a
   device id, a hybrid clock and an append-only change table. Merge rows per property (last writer wins), documents per
   block id, falling back to the existing conflict sheet and versions. Spreadsheets need an operation log.
2. **Transport without a server:** Mac and iPhone on the same Wi-Fi, paired once by QR code, which also carries the
   workspace key. Then, optionally, encrypted change files in the person's own iCloud Drive.
3. Needs its own spec, fuzz tests with two diverging stores, and a migration. Do not start it from this plan.

---

## 7. Build plan

### 7.1 F0 Foundation: lands first, alone

Owns `src/lib/phone.ts`, `src/mobile/{MobileRoot.tsx,native.ts,mobile.css}`, `src/mobile/nav/**`, `src/mobile/kit/**`, the
edits in §5.1, `src/backend/mock/commands/phone.ts` and the new command names (§5.4).
It also creates **every entry file in §7.2 as a placeholder** (a `Screen` with its title), so routes, types and the
preview work before the lanes start. Lanes replace their placeholders in place.

```ts
// nav/store.ts
export type TabId = 'today' | 'tasks' | 'calendar' | 'money' | 'habits' | 'search' | 'browse';
export type PhoneRoute = AppRoute | { t: 'search'; q?: string };
export const usePhoneNav: Store<{
  tabs: TabId[]; tab: TabId; stacks: Record<TabId, PhoneRoute[]>;      // stacks[tab][0] is the root
  open(r: PhoneRoute): void; push(r: PhoneRoute): void; pop(): void; popToRoot(): void; select(tab: TabId): void;
}>;
export function openCapture(kind?: 'todo' | 'note' | 'expense' | 'photo', text?: string): void;
export function openSheet(node: (close: () => void) => ReactNode): void;   // hosted by MobileRoot
export function useScreen(): { active: boolean; root: boolean; depth: number };

// kit/Screen.tsx: nav bar, large title, scrolling, insets, pull to search
interface ScreenProps {
  title: string; large?: boolean; subtitle?: ReactNode; actions?: NavAction[]; busy?: boolean;
  onPullSearch?: () => void; footer?: ReactNode;          // footer rides on the keyboard
  scrollRef?: Ref<HTMLDivElement>; children: ReactNode;
}
interface NavAction { icon: IconComponent; label: string; onPress(): void }

// kit/Sheet.tsx, kit/ActionSheet.tsx
interface PhoneSheetProps {
  open: boolean; onClose(): void; title?: string; detents?: ('fit' | 'medium' | 'large')[];
  primary?: { label: string; onPress(): void; disabled?: boolean; busy?: boolean };
  guard?: () => boolean;                                  // true: ask before discarding
  children: ReactNode;
}
export function actionSheet(o: { title?: string; message?: string; actions: { label: string; icon?: IconComponent;
  destructive?: boolean; onPress(): void }[] }): void;    // adds Cancel

// kit/List.tsx, kit/SwipeRow.tsx
interface SectionProps { title?: string; action?: { label: string; onPress(): void }; children: ReactNode }
interface RowProps {
  title: ReactNode; meta?: ReactNode; detail?: ReactNode; leading?: ReactNode; trailing?: ReactNode;
  chevron?: boolean; struck?: boolean; onPress?(): void; leadingSwipe?: SwipeAction; trailingSwipe?: SwipeAction[];
}
interface SwipeAction { label: string; icon: IconComponent; tone?: 'ink' | 'danger'; onAction(): void }
// SwipeRow: at most 2 trailing actions; a full swipe (60%) runs the first; one open row at a time;
// starts only after 10 px horizontal travel and never from the left 24 px.
interface CheckProps { checked: boolean; onChange(v: boolean): void; label: string }   // 24 px circle, 44 pt hit

// kit/Fields.tsx: 48 pt, native controls
TextField, AmountField (decimal pad, region separators), DateField, TimeField, SelectField, SwitchRow, ChipRow

// kit/VirtualList.tsx, kit/useRowWindow.ts
interface VirtualListProps<T> { count: number; at(i: number): T | undefined; keyOf(t: T): string; rowHeight: number;
  onRange?(first: number, last: number): void; render(t: T, i: number): ReactNode; header?: ReactNode }
export function useRowWindow(q: { databaseId: Id; viewId?: Id; override?: DbQueryOverride } | null): TaskWindow;

// kit/keyboard.ts, native.ts
export function useKeyboard(): { height: number; open: boolean };
export function primeKeyboard(): void;   // focus a hidden input inside the tap; the real field then takes over
export function haptic(kind: 'press' | 'tick' | 'success' | 'warning'): void;
export const native: { biometric, setBiometric, unlockBiometric, exportGrant, share, onOpenBackup };  // no-ops in preview
```

`Stack` keeps the top two screens and every visited tab root mounted (`inert`, `visibility: hidden`); deeper screens
unmount and restore their scroll offset. Toasts sit above the tab bar or the keyboard.

**F0 is done when:** `?seed=demo&phone=1` shows the tab bar and a placeholder for every route; push, swipe back, tabs,
sheets and swipe rows work with touch in a Playwright script; `navStore.test.ts` covers the bridge (navigate, peek, back,
hash links, fallback tabs); a desktop `vite build` has no `src/mobile` chunk (`grep -rl "ph-screen" dist` is empty) and
`npm run budget` passes.

### 7.2 Parallel lanes (start when F0 lands)

A lane edits only its own files. If a shared file needs a change, work around it and report it. The kit stays with F0's
agent, who remains available for fixes.

| Lane | Owns `src/mobile/…` | Entry files | Done when (besides §7.3) |
|---|---|---|---|
| **L1 Today and habits** | `today/**`, `habits/**` | `today/TodayScreen`, `habits/HabitsScreen`, `habits/HabitAmountSheet` | Ticking a task and a habit persists after reload. The day rule matches the agenda. Empty workspace reads well. No editor or recharts request before Today is ready |
| **L2 Capture and tasks** | `capture/**`, `tasks/**` | `capture/CaptureSheet`, `tasks/TasksScreen`, `tasks/TaskDetail` | To-do, note, expense, photo each saved, seen in the target app, and undone. `t`, `n`, `−12.50` prefixes still work. Without Tasks or Money the sheet says where it saves. 2,000 tasks scroll with at most 40 rows in the DOM |
| **L3 Notes** | `notes/**` | `notes/NoteScreen`, `notes/ProjectScreen`, `notes/EditorBar` | Edit, leave, return: text is there. Every toolbar key works without closing the keyboard. Conflict and locked and Trash states shown. No sideways page scroll with tables, columns, code. Slash and @ menus fit above the keyboard |
| **L4 Browse and search** | `browse/**`, `search/**` | `browse/BrowseScreen`, `browse/FolderScreen`, `browse/AddAppScreen`, `browse/TrashScreen`, `search/SearchScreen` | Every page in the demo is reachable. Favorite, move, delete, restore work. Search opens each hit kind. Pull to search focuses the field |
| **L5 Records and sheets** | `records/**`, `sheets/**` | `records/RecordsScreen`, `records/RecordScreen`, `sheets/SheetScreen` | All demo databases and views open; grouped views show groups. Editing each supported type persists. The largest demo sheet pans smoothly; a changed cell recalculates |
| **L6 Money and markets** | `money/**`, `invest/**` | `money/MoneyScreen`, `money/TransactionsScreen`, `money/ReviewScreen`, `money/BudgetScreen`, `money/AccountsScreen`, `money/TxnDetail`, `invest/InvestScreen`, `invest/MarketsScreen`, `invest/TaxScreen` | Every figure equals the desktop screen's for the same seed (test it). Hide numbers masks all amounts. Offline shows last values |
| **L7 Calendar and reminders** | `calendar/**` | `calendar/CalendarScreen`, `calendar/EventDetail`, `calendar/ReminderField` | Add, edit, delete an event, timed and all-day. Read-only events say why. 12/24-hour, week start and time zone respected. Reminder set, snoozed, removed |
| **L8 Setup, lock, settings, moving data** | `setup/**`, `settings/**` | `setup/MobileOnboarding`, `setup/MobileLock`, `settings/SettingsScreen`, `settings/TransferScreen` | First run to Today in 3 taps without a password. Password path shows and confirms the recovery key. Lock: password, recovery words, wait after 5 tries, Face ID prompt once on open with "Use password". Backup made in the preview restores in the preview, wrong password handled. All §6.1 copy present |

`row` routes go through `nav/RowDispatch.tsx` (F0): it loads the row once and renders `TaskDetail`, `TxnDetail`,
`EventDetail` or `RecordScreen`: tasks by the `task.status` role, transactions by `txn.amount`, events by the database id in
kv `ui.calendar`/`prefs` (`eventsDb`). The three `…Detail` components take
`{ rowId: Id; initial?: DbRowGetResult; variant: 'sheet' | 'screen'; onClose(): void }` and work in both.

### 7.3 Checks for every lane

1. `npx tsc --noEmit` clean for your files; `npx vitest run src/mobile/<yours>`; `npx vitest run src/test/guards`.
   New files start at zero in the guards: no `style={{…}}` literals (return the object from a function), no raw colours,
   shadows, gradients, `@keyframes` or `backdrop-filter`; radii 4/6/10/12/999px; weights 400 to 700; no uppercase; no
   emoji. Every duration comes from the motion register.
2. Look at your screens in Playwright with touch at 393×852, plus 375×667 and 430×932: light and dark, `safe=1`,
   `type=1.5`, `seed=demo` and `seed=empty`. Judge the pictures, not the code.
3. No console errors, no sideways scroll (`scrollWidth === innerWidth`), no text under 11 px.
4. Every control answers a tap 22 px from its centre or has a neighbour there. No control works by swipe or long press only.
5. With `kb=336` nothing you type into is covered.
6. The mock is not proof. Once the devbridge runs, repeat every write in your lane against the real Rust backend.
7. Real loading, empty and error states. No "Coming soon", no dead buttons, no mention of ⌘, click or "computer".

### 7.4 Order and cut line

1. **F0**, with N1, N2 and N9 beside it so the app starts in the simulator.
2. **L1 to L8** together, with N3 to N8, N10 and N11 beside them.
3. **Integrate**, one agent, no later than 16:00: a fresh iOS build in the simulator, the eight jobs in §1, both hand-off
   directions. Whatever is not in by then is cut, not rushed.
4. **Fix**, then review all screens side by side; desktop `budget` and the full tests. Stop at 17:30; 18:00 is the end.

If time runs short, cut in this order and remove the entry point with it: Taxes, Markets and Investments, sheet cell
editing, budget screen, photo capture, reminders. Never cut: capture, Today, tasks, notes, lock, moving data.

**Only a simulator or a device can prove:** keyboard focus after a tap, `visualViewport` behaviour, safe areas, haptics,
Face ID, file opening, share sheet, scheduled notifications, launch time. Browser checks do not count for these, and
haptics, AirDrop, launch time and unlocking (key derivation uses 256 MiB) need a physical iPhone.
