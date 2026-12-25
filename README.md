<p align="center"><img src="src-tauri/icons/128x128@2x.png" alt="The Ultranote icon" width="96" height="96"></p>

<h1 align="center">Ultranote</h1>

<p align="center">
  Documents, databases, spreadsheets, a calendar and your money, in one app on your own computer.<br>
  No account. No subscription. Your files stay with you.
</p>

<p align="center">
  <a href="https://github.com/devartin/ultra-note/releases/latest"><b>Download</b></a> ·
  <a href="#open-it-the-first-time">Open it the first time</a> ·
  <a href="#what-is-in-it">What is in it</a> ·
  <a href="#backups-and-moving-to-another-computer">Backups</a> ·
  <a href="#privacy-and-security">Privacy</a> ·
  <a href="#what-it-does-not-do">What it does not do</a>
</p>

<p align="center">
  <a href="https://github.com/devartin/ultra-note/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/devartin/ultra-note/ci.yml?branch=main&style=flat-square&labelColor=1a1a19&label=ci"></a>
  <img alt="macOS, Windows and Linux" src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-262624?style=flat-square&labelColor=1a1a19">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-262624?style=flat-square&labelColor=1a1a19"></a>
</p>

<p align="center"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
  <img src="docs/assets/banner.png" alt="Ultranote open on Home: today's plan, habits and money" width="100%">
</picture></p>

## Download

| Your computer | File on the [Releases page](https://github.com/devartin/ultra-note/releases/latest) |
|---|---|
| Mac, macOS 12 or later, Apple silicon or Intel | the one ending in `.dmg` |
| Windows 10 or 11, 64-bit | the one ending in `-setup.exe` (or `.msi`) |
| Linux, 64-bit | `.AppImage`, `.deb` or `.rpm` |

**Coming from 0.3?** Install Ultranote, then delete the old "Ultra Note" app. Your workspace opens in the new one. Save a
backup file first; once 1.0 has opened a workspace, 0.3 may no longer be able to.

## Open it the first time

Ultranote is not signed with a paid Apple or Microsoft certificate yet, and Apple has not checked ("notarised") it. Your
computer will therefore warn you once. Only continue if you downloaded the file from the Releases page above.

### On a Mac

1. Open the `.dmg` and drag **Ultranote** into **Applications**.
2. Open Ultranote from Applications. macOS says it cannot check the app. Click **Done**. Do not click *Move to Trash*.
3. Open **System Settings**, then **Privacy & Security**, and scroll down to **Security**.
4. Next to the line about Ultranote, click **Open Anyway**. The button is there for about an hour after step 2.
5. Click **Open Anyway** once more and confirm with your Mac's password or Touch ID.

From then on it opens like any other app. After you install an update, macOS may ask again. On macOS 14 or earlier there is a
shorter way: hold <kbd>Control</kbd>, click the app, choose **Open**, then **Open**.

### On Windows

If a blue window says *Windows protected your PC*, click **More info**, then **Run anyway**.

### On Linux

Install the `.deb` or `.rpm` with your package manager. For the `.AppImage`, allow it to run first
(`chmod +x Ultranote*.AppImage`), then open it.

### The first two minutes

Ultranote asks two things: which apps you want (Tasks, Habits, Money, Investments, Taxes, Spreadsheets, or none), and whether to
lock everything with a password. You can change both later. Then you are on Home.

- Click **New** to make a document, spreadsheet, database or project. In a document, press <kbd>/</kbd> to add anything.
- Press <kbd>⌘K</kbd> (<kbd>Ctrl K</kbd> on Windows and Linux) and type what you want: a page, a setting, a command, a sum.
- Bringing things with you? Choose **New**, then **Import**. See [Import and export](#import-and-export).

## What is in it

<p align="center"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/features-dark.png">
  <img src="docs/assets/features.png" alt="Home with the Today list, Money with spending by month, and a database as a table" width="100%">
</picture></p>

The sidebar has Search, Home and Calendar, then your **Apps**, **Projects**, **Documents** and **Spreadsheets**. You can hide
it. A project is a page that holds everything about one thing, apps included.

| | |
|---|---|
| ![A document with headings, a callout and a table](docs/screenshots/document-light.png) | ![A spreadsheet of a household budget, month by month](docs/screenshots/spreadsheet-dark.png) |
| **Documents** | **Spreadsheets** |
| ![A month of events, tasks and bills in the calendar](docs/screenshots/calendar-light.png) | ![A database shown as a board with a column for each stage](docs/screenshots/board-dark.png) |
| **Calendar** | **Databases**, here as a board |
| ![A monthly budget with what is assigned, spent and left](docs/screenshots/budget-light.png) | ![Investments with their value over a year, gains and dividends](docs/screenshots/investments-dark.png) |
| **Money** | **Investments** |

The names and amounts in these pictures are made up.

### Home
Today on one page: what is on, what is due, your habits and one line about money. The field at the top takes tasks, notes and
expenses: `call mum tomorrow 5pm` becomes a task with a day and a time, `-12.50 coffee` becomes an expense.

![Typing a task and an expense on Home; the task gets its day and time, and the budget goes down](docs/media/capture.gif)

### Search
<kbd>⌘K</kbd> finds pages, tasks, transactions, amounts, dates, settings and commands. It forgives typing mistakes.

### Documents
- Headings, lists, to-dos, tables, columns, callouts, toggles, code, equations, pictures and files. Drag blocks to move them.
- Links between pages, with a list of the pages that link back. Embedded databases, spreadsheets and charts.
- Page history with restore, templates, find and replace, print, and a daily note.

### Databases
- One set of rows as a **table, board, list, gallery, calendar or chart**, with filters, sorting, grouping and totals.
- 25 kinds of column, among them money, dates, files, links to other databases and formulas. Every row is also a page.
- Select a block of cells to copy, clear or fill it.

### Spreadsheets
- 270 functions, including `XLOOKUP`, `FILTER`, `SORT`, `LET` and `XIRR`, with results that spill into the cells beside them.
- Charts, filters, dropdown lists, conditional formatting, frozen and merged cells, number formats, version history.
- Opens Excel (`.xlsx`, `.xls`), OpenDocument (`.ods`) and CSV files. Saves Excel and CSV.

### Calendar
Your own events, tasks with a day, dates from your databases, calendar files (`.ics`) and, if you connect it, Google Calendar.
Month, week and agenda. Your bills show up too. Events and reminders can repeat; reminders appear while Ultranote is running.

### Apps
Each app asks a few questions, shows what it will make, and then makes it. What it makes is ordinary databases and pages, so you
can open and change all of it.

| App | What it does |
|---|---|
| **Tasks** | Inbox, today, next, scheduled, waiting and someday; lists, repeating tasks and a weekly review |
| **Habits** | Daily check-in for yes-or-no habits and amounts, streaks, a history grid and statistics |
| **Money** | Transactions from bank files, receipts, budget, accounts and net worth, bills, goals, a cash forecast and a debt plan |
| **Investments** | Holdings, trades by hand or from a broker file, stock splits, gains, returns against a benchmark, dividends, and a plan to get back to your target mix |
| **Taxes** | A document checklist, deductions, deadlines and an estimate of US federal tax. Outside the US: the organizer without the estimate |
| **Spreadsheet Studio** | Ready-made sheets: loan, budget, decision, timesheet, inventory, shared expenses, savings |

**Markets** has watchlists, price charts and price alerts. Prices are delayed or end of day, depending on the source.

### Keyboard
You can find almost everything by name with <kbd>⌘K</kbd>. Some keys worth knowing: <kbd>⌘N</kbd> new document,
<kbd>⌘P</kbd> find a page, <kbd>⌘J</kbd> today's note, <kbd>⌘\</kbd> hide the sidebar, <kbd>⌘⇧H</kbd> hide amounts,
<kbd>⌘+</kbd> and <kbd>⌘−</kbd> zoom, <kbd>⌘/</kbd> all shortcuts.

## Import and export

**Import** (New, then Import, or drop files on the window) reads files and whole folders on your computer. Nothing is uploaded.

| From | What comes across |
|---|---|
| Notion (export as a zip) | Pages, simple databases and pictures. Relations and formulas may not survive |
| Obsidian or a folder of Markdown | Every file becomes a page, folders become parent pages, links are kept |
| Word (`.docx`) and saved web pages (`.html`) | A page with its headings, lists, tables, links and pictures |
| Excel, OpenDocument, CSV | A spreadsheet, or a database from CSV |
| Calendar file (`.ics`) | Events |
| Bank file (OFX, QFX, QIF, CSV) | Transactions in Money. You download the file from your bank; Ultranote never signs in to it |
| Google Docs and Sheets | By link, once Google is connected |

PDF and Evernote files cannot be imported. A PDF can be attached to a page.

Check your first import from a bank, a broker, Excel or Word before you rely on it. So far these were tested with sample files
made for the tests, and real files vary.

**Export** one page from its menu (Markdown or JSON; databases and spreadsheets as Excel or CSV), or everything at once under
Settings, Backups & data: Markdown, CSV and Excel files that other programs can read.

## Backups and moving to another computer

**Backups start switched off if you did not set a password.** Turn them on under Settings, Backups & data. Ultranote then makes
a copy every day and when you quit, and keeps as many as you choose. Backups are always encrypted: with your password, or with a
separate backup password that Ultranote makes for you if the workspace has none. Keep that password: a backup cannot be opened
without it. Put the backup folder on another disk or in a synced folder if you can, because
a copy on the same disk does not help when the disk fails.

To move to a new computer:

1. On the old one: Settings, Backups & data, More options, **Save a backup file**. You get one `.empbackup` file.
2. Copy that file to the new computer and install Ultranote there.
3. Go through the two first questions, then Settings, Backups & data, **Restore from a backup**, and choose the file. It opens as a
   separate workspace, so nothing is overwritten.

Deleted pages, tasks, transactions and rows wait in Trash for 30 days (you can change that) before they are gone.

## Privacy and security

- Everything is stored in one folder on your computer. There is no Ultranote server, no account and no tracking.
- Ultranote goes online only for: prices and exchange rates (when you use Markets, Investments or another currency), Google if you
  connect it, pictures from the web if you allow them, and a check for a new version when you ask for one or switch the daily check
  on. Settings lists every request it made, and offline mode stops them all.
- **Without a password, your files are not encrypted.** Anyone who can use your account on this computer could read them.
- **With a password, what you write is encrypted** before it reaches the disk (XChaCha20-Poly1305, with a key made from your
  password by Argon2id). Ultranote locks itself when you are away. Some structure stays visible: how many pages there are, how they
  nest, and when they changed.
- **If you lose both the password and the 24-word recovery key, nobody can open the workspace.** Keep the recovery key somewhere else.

[SECURITY.md](SECURITY.md) says exactly what is protected and what is not, and how to report a problem in private.

## What it does not do

So you do not find out later:

- No syncing between computers, no sharing and no working together on one page.
- No iPhone app to download yet. A first version is in this repository and runs in Apple's simulator only.
- No connection to your bank, and it never moves money or places trades.
- No AI.
- Google needs a client you make yourself in the Google Cloud console. The app shows the steps; it takes about ten minutes.
- Reminders need the app to be running.
- Tax figures are estimates for US federal tax, not advice. State taxes are not included.
- The interface is in English. Dates, numbers, currency and the first day of the week follow your region.

## Build it yourself

You need [rustup](https://rustup.rs) (it picks the right compiler by itself), Node.js 22 or later, and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
git clone https://github.com/devartin/ultra-note && cd ultra-note
npm ci
npm run tauri dev        # run the app
npm run tauri build      # make installers in target/release/bundle
```

To look around in a browser with made-up data and without Rust:

```bash
npm run dev:mock         # then open http://localhost:1420/?seed=demo
```

Checks: `cargo test --workspace`, `npm run typecheck`, `npm test`. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

<details>
<summary><b>How it is put together</b></summary>

A Tauri 2 desktop app: a Rust core with a React and TypeScript interface.

| Part | What it does |
|---|---|
| `src/` | The interface. `src/backend/mock` is the made-up backend of the browser demo |
| `src-tauri/` | The app itself: commands, locking, background jobs, keychain |
| `crates/emp-store` | The database, encryption of records, search, apps, import and backup |
| `crates/emp-crypto` | Passwords, keys and the recovery key |
| `crates/emp-sheets` | The formula engine and Excel files |
| `crates/emp-finance` | Statements, budgets, debt, forecasts, investments and tax |
| `crates/emp-integrations` | Google, market data and the one guarded way out to the internet |

`emp` was the working name. It survives in the code and in file names such as `.empbackup`.

Reading order for contributors: [docs/design/ULTRANOTE-1.0.md](docs/design/ULTRANOTE-1.0.md) (what the product is),
[docs/design/LOOK.md](docs/design/LOOK.md) (how it looks), [docs/SPEC.md](docs/SPEC.md) (data, commands and security).
What changed: [CHANGELOG.md](CHANGELOG.md).

</details>

## License

[MIT](LICENSE). Copyright 2026 devartin.
