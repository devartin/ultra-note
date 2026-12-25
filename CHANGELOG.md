# Changelog

What changed in Ultranote, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed
- Changing the setup of an app no longer clears the undo steps of other open spreadsheets.

## [1.0.0] — 2026-12-25

The app is now called **Ultranote** and was rebuilt to be understood at first sight. Workspaces from 0.3 open in 1.0. Save a
backup first: a workspace opened in 1.0 may not open in 0.3 again.

### New names
| Before | Now |
|---|---|
| Ultra Note | Ultranote |
| Vault | Workspace |
| Life apps | Apps |
| Money HQ | Money |
| Portfolio | Investments |
| Tax Organizer, Tax Year | Taxes |
| Life OS | Tasks |

### Easier to start
- First run is two steps: your name and the apps you want, then whether to lock everything with a password. Region, currency,
  time zone and first day of the week are read from the computer.
- The sidebar is Search, Home and Calendar, then Projects, Documents, Spreadsheets and Apps. It can be hidden, and peeks out when
  the pointer reaches the edge.
- **Projects** hold pages, databases, spreadsheets and apps about one thing.
- Settings is a dialog with five sections. Each shows what most people need; the rest is under More options, and all of it can
  be searched.
- Search forgives typing mistakes and plurals, finds amounts and dates, and shows every result.
- Search (<kbd>⌘K</kbd>) finds settings, tabs of apps and commands by the words people use, and says what Enter will do.
- The field on Home understands tasks with a day and time, notes and expenses without special letters in front.

### A new look
- One design for the whole app in light, dark and midnight: the page is a raised sheet, fields are cut in, buttons stand proud.
  Colour belongs to your own things, such as a calendar, a category or a habit.
- The system typeface on Mac and Windows.
- Movement is short and stops when "Reduce motion" is on.

### Money, Investments and Taxes
- Accounts, categories, bills and transactions can be added, changed and removed on their own screens, with Undo.
- Every currency the settings offer can be used, and bank files with European numbers and dates are read correctly.
- Transfers and loan payments, budgets begun in the middle of the year, and forecasts with scheduled bills are counted once.
- Taxes offers the US estimate only to people in the US; everyone else gets the document organizer.
- Bank import is three steps. It cleans up names, suggests a category for well-known shops (offline, and you can edit the list), and
  reads files laid out like those of Chase, Lloyds, ING, Sparkasse, Mint, YNAB and Monarch.
- Any category over the last twelve months, receipts on transactions, and pay that comes twice a month.
- Investments imports trades from broker files, records stock splits, and takes your own price for funds without a public one.

### Tasks, Habits and Calendar
- Tasks shows today first, can be sorted into lists, and reads "every Monday" and "30 min" as you type.
- Habits can be edited and paused, count amounts, and past days can be corrected.
- Calendar shows several-day events as one bar, opens events from Home, and imports and exports calendar files.
- Reminders for pages, tasks, habits and events, also repeating ones. "Remind me to call mum at 5" sets one as you type.
- Projects hold their own tasks. Late tasks move to another day together, and tasks can be dragged onto an hour of the week.
- Your own events can repeat, and bills show on the Calendar.

### Spreadsheets and databases
- Charts and filters in spreadsheets; import of `.xls` and `.ods` files.
- Dropdown lists in cells, a summary of a table by category and month, version history, and 33 more functions.
- Numbers are read and shown the way your region writes them.
- In databases, a block of cells can be selected, copied, cleared and filled.
- Whole folders, zips, Word documents and saved web pages can be imported. Importing a list again updates it.
- `@` mentions tasks, clients and other rows, and links go to a heading. Templates can start today's note.
- Large tables stay quick, because only what is on screen is drawn and the work happens in Rust.

### Safety
- Saving a backup file, automatic backups with a choice of how many to keep, checking a backup without restoring it, and
  restoring into a separate workspace.
- Quitting waits for the last words you typed to be saved.
- Deleted tasks, transactions and rows of any database go to Trash and come back whole.
- If a workspace file cannot be opened, Ultranote says so and offers to try again or restore, instead of starting over.
- Copied passwords and recovery keys leave the clipboard by themselves.

### Fixed
- The desktop app of 0.3.0 crashed when opening Home and five of the six apps.
- App zoom works on every keyboard, also where plus and minus are elsewhere, such as on a German one.

### For contributors
- The binding documents are `docs/design/ULTRANOTE-1.0.md` (what the product is) and `docs/design/LOOK.md` (how it looks).
- GitHub Actions are pinned to full commit SHAs, and only the release build may write to the repository.
- Known and open: Mac builds are not notarised, Windows builds are not signed. The README says how to open them the first time.

## [0.3.0] — 2026-11-26

The v3 redesign, a simpler structure built around Home, and a round of finance and tax corrections. Workspaces
created with 0.1.0 still open.

### Design: v3 "paper, ink and keys"
- A new visual language replaces v2 "Slab" ([docs/DESIGN.md](docs/DESIGN.md)). Warm paper with graphite ink as the
  only accent, IBM Plex Sans with tabular figures, hairline rules instead of nested boxes, and depth only on things
  you press (the primary key, shortcut hints, switch and segmented thumbs). Glass at rest, grain, edge light, tilt,
  magnet and sheen are gone.
- Motion is earned. Typing, tab and sidebar changes, route changes and keyboard-opened menus and palette are
  instant. Numbers are final from the first frame and roll only after your own edit. Three signature moments remain:
  vault unlock, life-app build and reconcile success. Arrival choreography, the animated greeting, confetti and the
  burst are removed. Reduced motion turns the three moments into a short crossfade.
- One monochrome icon set (curated Lucide) replaces emoji in the app's chrome, copy, defaults, life-app manifests
  and most of the demo data. The page icon picker offers about 120 glyphs in 8 searchable groups. Existing emoji
  icons are mapped to glyphs (288 entries) and older workspaces still load. Text you type in your own pages is
  untouched.
- Money is typeset like a statement: amounts and changes are set as plain figures instead of pills, with a true
  minus, the currency symbol at full size and dimmed cents in ledgers. Gain and loss colour appears only on changes
  and over-budget amounts.
- Charts are drawn in ink without gridlines or gradient fills. Budget rings, goal rings and the spending donut are
  replaced by bars. Markets open on a line chart; candles remain one click away.
- Copy is plain and in sentence case, without coach voice, exclamation marks or touch verbs on desktop.

### Structure
- **Home is the day.** The date, a capture field, the agenda, what is due (Life OS tasks plus unchecked to-dos in
  today's note), a habits line, one money line and recent pages. It replaces the widget grid and is not
  customisable. <kbd>j</kbd>/<kbd>k</kbd>, <kbd>x</kbd> and <kbd>Enter</kbd> work on its rows.
- **Sidebar.** Primary rows are Search, Home and Calendar, and can be hidden or reordered. Settings moves to the
  footer. Life apps lists installed apps, with an "Add a life app" row. Today's note is reached from Home,
  <kbd>⌘⌥D</kbd>, `@today` in the palette or the Journal page.
- **One "Today".** Life OS (Tasks, Projects, Review) and Habits (Check-in, Habits, Stats) lose their Today tabs;
  Home is the only view of the day.
- **Money HQ** has five tabs: Overview, Transactions, Budget, Accounts (with net worth) and Plan (recurring, debt,
  forecast, goals). It always opens on Overview, and links to the old tabs redirect.
- <kbd>⌘1</kbd> to <kbd>⌘9</kbd> switch tabs in any life app.
- **Command palette.** It indexes every life-app tab, opens without animation from the keyboard, and buffers keys
  typed before it appears, so none are lost. Capture by prefix: `t` adds a task, `n` appends to today's note, and
  `-12.50 coffee` or `spent 12.50 coffee` records an expense. Unreadable amounts show a row explaining why instead of
  creating a page.
- **First run** has three steps (Welcome, Track, Protect) and lands on Home. The life apps picked in Track are built
  straight away in Quick mode, with real progress, instead of leaving an empty "0 of 6 set up" screen.
- **One Import dialog** detects the file. Bank files go to Money HQ's import wizard. The Notion note now says plainly
  that relations and formulas may not come across.

### Finance and tax
- The desktop importer now writes `cleared`, `source = import` and `reviewed = false` on every imported transaction,
  as the demo already did. Before this, reconciliation on desktop could not see which rows had cleared.
- Money HQ's transactions database gains a Reviewed property. Transactions opens on a **To review** lane while it
  has rows; *Mark reviewed* clears them, and Home shows the same count.
- **Reconcile** asks for the statement balance instead of pre-filling the app's own figure. When the last OFX import
  reported a closing balance, it is offered with its date. The difference against cleared rows updates live, an
  amount owed is entered as the statement prints it, and finishing locks the reconciled rows.
- Every headline money figure has one label and one definition, with its inputs one click away. This replaces the
  "Show math" panels, which disagreed with each other in places. Net worth has one definition across screens on
  desktop and in the demo.
- The effective tax rate is total tax divided by AGI in the demo as well as on desktop.
- Tax estimates report what itemising would come to, and the Taxes hub uses that figure, so the 7.5% medical floor
  and the SALT cap are applied there too.
- US federal tax pack 1.1.0: the non-itemiser cash charity deduction ($1,000, or $2,000 married filing jointly), the
  0.5% of AGI charitable floor for itemisers, and Roth IRA contributions no longer treated as deductible. The pack
  lists its IRS and SSA sources and the date they were checked; tax figures use the pack's currency.
- The estimated-payments message now states the result plainly ("No penalty expected") with the next amount and
  date.
- Debt planner: the strategy and extra payment are saved only after a real edit, so Overview keeps "at minimum
  payments" until then.
- Portfolio uses one sign convention on the today line, and the deductions meter reads on one scale.

### Fixes
- Copying a figure copies its value, never the digit strips of a rolling number.
- Shortcut hints move only when their exact shortcut fires, never while you type in a field.
- Hubs no longer show "All caught up", "0 open" or similar before their data has loaded.
- Habits says "click" and "right-click" on desktop instead of tap and long-press.
- Auto-lock listens for native sleep and screen-lock signals on macOS and Windows as well as Linux.
- One clock across Home, Life OS and the calendar; search results show snippets from page content.
- A Transparency setting (Auto, On, Off), with probing on Linux.

### Project
- The product name is Ultra Note in the app, installers and repository links
  ([github.com/devartin/ultra-note](https://github.com/devartin/ultra-note)). Internal identifiers keep the `emp`
  prefix.
- Guards run with `npm test`: style, copy, emoji and contrast ratchets, plus a bundle budget (`npm run budget`) and
  local gates for census, settle time and a 59-route smoke test (`npm run gates:*`).
- The browser demo is deterministic: `&freeze=` pins the clock, market ticks are seeded, `?seed=empty` shows first
  run and `&locked=1` starts at the lock screen.
- README screenshots and clips are generated from the demo with `npm run media:capture`; the banner, feature strip
  and social preview with `npm run media:art`.

## [0.1.0] — 2026-11-26

First public release, as Ultra Note (developed under the codename EMP). Local-first: everything runs on your device, and every connection is optional.

### Workspace
- Block editor with slash menu, mentions, backlinks, page history, covers and drag-and-drop blocks.
- Databases with table, board, list, calendar and chart views, filters, sorts, grouping and row pages.
- Spreadsheets with a formula engine, CSV/XLSX import and export, and workbook versions.
- Command palette and full-text search across pages, rows and sheets.

### Money and markets
- Money HQ: budget envelopes, transactions with rules, accounts, recurring bills, debt planner, forecast, goals and net worth.
- Portfolio: holdings, allocation and drift, rebalance planner, dividends.
- Markets: watchlists, quotes and candlestick charts.
- Tax Year: document organizer, deductions, deadlines and a running estimate.
- Imports from OFX/QFX, CSV and XLSX.

### Life apps
- Guided setups (Money HQ, Portfolio, Tax Organizer, Spreadsheet Studio, Life OS, Habits) that build the pages,
  databases and dashboards for you, with best-practice defaults and "show the math" explanations.

### Integrations (optional)
- Google Calendar sync, plus Google Docs/Sheets and Excel import/export.

### Security
- Optional vault encryption: XChaCha20-Poly1305 with Argon2id key derivation, HKDF subkeys, a BIP39 recovery phrase,
  PADMÉ padding and an integrity manifest.
- Strict Tauri isolation, CSP and a generated command allowlist. Auto-lock after inactivity (and on sleep or screen lock on Linux).

### Design
- Design language v2 "Slab": tactile keycap buttons, recessed inputs, machined panels with pointer-tracked edge light,
  glass overlays, one spring system for all motion, and signature moments such as the vault unlock, life-app build
  and rolling numbers. Reduced-motion, reduced-transparency and higher-contrast modes are honoured throughout.

[Unreleased]: https://github.com/devartin/ultra-note/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/devartin/ultra-note/compare/v0.3.0...v1.0.0
[0.3.0]: https://github.com/devartin/ultra-note/releases/tag/v0.3.0
[0.1.0]: https://github.com/devartin/ultra-note/blob/main/CHANGELOG.md#010--2026-11-26
