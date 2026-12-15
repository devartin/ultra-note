# Assistant tool surface: what the in-app assistant can see and do

Dimension: **tool-surface**. Research only, no repository changes. All codebase claims cite `path:line` in the
checkout at `/home/user/ultra-note` (read on 2026-12-15). External facts cite URLs in the Sources list at the end.
Items I could not verify are marked **[unverified]**. Nothing in this report depends on stored memory. The one memory
note I read says the 1.0 work is paused. It is background only.

---

## 0. Summary

- The desktop backend has **280 IPC commands** (`src-tauri/src/commands/mod.rs:44`, the `ALL_COMMANDS` allowlist, in
  groups at lines 45–346). They are registered in `src-tauri/src/lib.rs:374–686`. A 1–3B model cannot be handed 280
  tools. The plan below exposes **37 task-shaped tools**. About 20 of them are always loaded and the rest load in
  domain packs.
- The data layer can be called without Tauri. `emp_store::Store` is an in-process, thread-safe Rust API
  (`crates/emp-store/src/lib.rs:9–26`, threading model 39–42). A new `emp-assist` crate can call it directly. The
  same tool code then runs in the app, in headless tests, in training-data generation and in evals.
- Several things a small model needs already exist in Rust:
  - Markdown to and from the document schema: `import::markdown::convert` (`crates/emp-store/src/import/markdown.rs:1146`)
    and `doc::markdown::to_markdown` (`crates/emp-store/src/doc/markdown.rs:18`).
  - Text to typed cell values: `cells::from_text_order` (`crates/emp-store/src/query/cells.rs:655`).
  - Natural-language dates: `life::nlp_dates::parse(input, now)` (`crates/emp-store/src/life/nlp_dates.rs:239`).
  - A windowed query engine: `db_query` (`crates/emp-store/src/repo/rows.rs:2081`), with windows capped at 500
    (`crates/emp-store/src/query/engine.rs:15`).

  So the model can write Markdown, property names and plain text. It never has to produce TipTap JSON, ULIDs or
  typed cell enums.
- Undo is split today. Rust has soft delete and restore, document versions, import undo and a spreadsheet undo
  stack. The general "Undo" for app commands is a **TypeScript** stack (`src/stores/undo.ts:33`, capped at 100). The
  assistant needs a Rust-side **change-set journal** (inverse operations per assistant turn), checked against revision
  numbers so it never overwrites the user's later edits.
- The lock path is solid. `AppState::session()` returns LOCKED (`src-tauri/src/state.rs:462`).
  `lock_now` (`state.rs:657`) cancels in-flight work, calls `drop_volatile_state` (`state.rs:705`) and then
  `Store::lock()` (`crates/emp-store/src/vault.rs:1413`). The assistant must hook into `drop_volatile_state` to drop
  its conversation, KV cache and journal. It must also never log tool arguments: the log redaction matches field
  names only (`src-tauri/src/logging.rs:29`).
- Prompt injection can arrive through note and row content, Markdown, Notion, HTML and CSV imports, bank statements,
  ICS and Google Calendar event descriptions, and Google Docs and Sheets imports. There is no web clipper in v1
  (`docs/BRAINSTORM.md:256` lists it as P2). Defences that fit a small model:
  - provenance and "taint" tracking in Rust,
  - forced preview and confirmation for every write once untrusted content has entered the context,
  - no network-egress tools at all,
  - injection scenarios in the state-based eval suite.

---

## 1. Inventory of user-facing operations by area

Command names come from `src-tauri/src/commands/mod.rs:44–346`. UI-only operations come from the command palette
(`src/app/commands.ts:234–490`) and the router (`src/app/router.ts:13, 60–86, 126`). The user-facing words follow the
1.0 brief's word table (`docs/design/ULTRANOTE-1.0.md:28–48`): workspace, app, spreadsheet, Tasks, Money,
Investments, Taxes.

| Area | Operations (IPC command) | Store entry points (Rust) | Notes |
|---|---|---|---|
| Pages / notes | `page_get`, `page_get_meta`, `page_create`, `page_update_meta`, `page_save_doc`, `page_move`, `page_duplicate` (job), `page_turn_into_page`, `page_backlinks`, `page_outline`, `page_get_block`, `page_print` | `pages.rs:596` create, `:720` update meta, `:762` move, `docs.rs:106` save doc, `pages.rs:1055` duplicate, `:1104` turn into page, `:1193` backlinks, `:1238` outline, `:1245` get block | `page_create` accepts an initial `doc` and `flags` (`src-tauri/src/commands/pages.rs:40–72`). Create kinds in the app command are Doc and Dashboard. |
| Editor blocks | (no block-level IPC. The whole doc is saved with `page_save_doc` and a `baseRev`) | `doc/walk.rs:146` find_block, `:158` remove_blocks, `:202` replace_block, `:232` insert_before. `doc/schema.rs:81–144` node list, `:270` normalize | Block types include paragraph, heading, lists, todo, toggle, quote, callout, code, divider, math, table, columns, page refs/links, image, file, toc, databaseView, chart, kpi, sheetEmbed and watchlist (`doc/schema.rs:81–144`). |
| Projects | `page_create`/`page_update_meta` with `flags.project` | `pages.rs:596/720`. Test: `crates/emp-store/tests/projects.rs:17–119` | Projects are doc pages with `flags.project` (`ULTRANOTE-1.0.md:94–109`, contract `:163–174`). Only docs can be projects (`projects.rs:85–119`). |
| Templates / daily note | `template_list`, `template_apply`, `page_set_template`, `daily_note_open` | `pages.rs:1266`, `:1298`, `:1333` | |
| Trash / versions | `page_delete`, `page_restore`, `page_purge`, `trash_list`, `trash_empty`, `version_list/get/create/restore/delete` | `pages.rs:827` soft delete, `:885` restore, `:937` purge, `:992` trash list, `:1022` empty. `versions.rs:131/193/216/253/308` | Purge and empty are irreversible. |
| Databases (schema) | `db_create`, `db_get_schema`, `db_update`, `db_duplicate`, `db_property_create/update/convert/delete/reorder`, `db_select_option_upsert/delete`, `db_formula_check`, `db_relation_options` | `databases.rs:1667`, `:1768`, `:1773`, `:1862`, `:1920`, `:2058` convert, `:2252` delete (soft), `:2294` restore, `:2370`, `:2463`, `:2519`, `:2598`, `:2632` list, `:2648` duplicate | Property convert has `conversion_targets` and `conversion_supported` (`databases.rs:1372, 1403`). |
| Rows | `db_row_get`, `db_rows_preview`, `db_row_create`, `db_rows_update`, `db_rows_delete`, `db_rows_restore`, `db_rows_move`, `db_rows_duplicate`, `row_secret_reveal` | `rows.rs:1249`, `:1360`, `:1382`, `:1450` (baseRev → CONFLICT at `:1567–1570`), `:1640` soft delete, `:1683` restore, `:1720` trash, `:1747` purge, `:1785` move, `:1893` duplicate, `:2023` secret reveal, `:2356` bulk insert | Batch cap 1000 (`rows.rs:50`). |
| Views / queries | `db_view_create/update/delete/reorder`, `db_query`, `db_query_range`, `db_chart_data` | `views.rs:308/396/435/456`. `rows.rs:2081` query, `:2093` query_all, `:2278` range, `:2319` chart data | `QueryRequest` (`query/model.rs:1337–1359`, ctor `:1364`). Filters use property ids. |
| Spreadsheets | 39 `sheet_*` commands (`mod.rs:181–215, 341–346`) | `workbooks.rs:951` create, `:969` get, `:993/1009` undo/redo, `:1048` find, `:1096` lint, `:1116` eval. `sheets.rs:283` get range, `:305` stats, `:358` set cells, `:374` style, `:518` sort, `:625` chart set, `:689` filter | `sheet_set_cells` takes `undo_group` (`sheets.rs:358–363`). Rust undo stack: `crates/emp-sheets/src/workbook/ops.rs:164`. |
| Apps (formerly life apps) | `lifeapp_list`, `lifeapp_manifest`, `lifeapp_recommend`, `lifeapp_preview`, `lifeapp_install`, `lifeapp_instances`, `lifeapp_tuneup_preview`, `lifeapp_tuneup_apply`, `lifeapp_detach`, `lifeapp_uninstall`, `lifeapp_metrics`, `lifeapp_insights`, `lifeapp_insight_mute`, `lifeapp_sample_data`, `lifeapp_checklist_tick`, `lifeapp_event`, `lifeapp_add_workbook`, `lifeos_today`, `lifeos_lists`, `habits_view` | `repo/lifeapps.rs:1813` preview, `:1837` install, `:2122` tune-up preview, `:2232` tune-up apply, `:2609` uninstall | One instance per app per workspace (`lifeapps.rs:1846`, `ULTRANOTE-1.0.md:94–109`). Sensitivity is "high" for money-hq, portfolio and tax-organizer (`lifeapps/manifest.rs:61, 89`). |
| Money | 30 `finance_*` commands (`mod.rs:248–277` + `finance_glance`) | App crate: `src-tauri/src/commands/finance.rs` (11,401 lines). Headless fn `txn_create(&Store, &TxnCreateReq)` at `:7201` | Finance glue lives in the app crate, not in emp-store (`finance.rs:1–16`). |
| Investments / Taxes | `portfolio_*` (10), `tax_*` (7) (`mod.rs:278–295`) | App crate (portfolio.rs, tax.rs) | High sensitivity. |
| Markets | `market_*`, `watchlist_*`, `fx_rates` (`mod.rs:296–308, 336–338`) | emp-integrations | Network egress through NetGuard (`crates/emp-integrations/src/netguard/connectors.rs:12–31`). |
| Calendar / reminders | `calendar_events`, `gcal_*`, `ics_*`, `reminder_list/upsert/delete/snooze` | `repo/reminders.rs:639` upsert, `:745` delete, `:792` snooze | Route `{t:'calendar'}` is frontend only (`src/app/router.ts:13`). |
| Search | `search_query`, `search_status`, `search_reindex` | `search/service.rs:457` (512-char limit), `:495` | Lexical in-memory index. `SearchFilters` (`model/search.rs:92–104`). |
| Navigation | (none in Rust) | — | Hash routing in TS: `navigate(route)` (`src/app/router.ts:126`). |
| Settings | `settings_get`, `settings_set_device`, `settings_set_vault`, `kv_*` | — | A dialog with five sections (`ULTRANOTE-1.0.md:116–137`). |
| Import / export | `import_detect/markdown/notion/ics/undo`, `export_pages`, `export_everything`, `db_import_csv`, `sheet_import_file`, `gdocs_import`, `gsheets_import`, `*_export` | `import/mod.rs:66` detect, `:116` import_undo (UndoLog `:36`) | File access goes through grants. Imports are injection surfaces. |
| Vault / security / backup | 22 `vault_*`, 3 `secret_*`, backup/snapshot (`mod.rs:59–114`) | `vault.rs:1413` lock, `:1451` reauth | Never exposed to the assistant. |
| Undo (UI) | `app.undo/redo` palette commands | TS `src/stores/undo.ts` (`{label, do, undo, expiresAt}`, cap 100 at `:33`) | Not visible to Rust. |

UI-only palette commands that matter for navigation (`src/app/commands.ts:234–490`): `go.home`, `go.calendar`,
`go.markets`, `go.lifeapps`, `go.trash`, `settings.open`, `nav.back/forward/parent`, `sidebar.toggle`,
`panel.toggle`, `theme.toggle`, `zoom.*`, `privacy.toggle`, `daily.today`, `templates.open`.

---

## 2. Proposed tool set (37 tools)

### 2.1 Design rules for a 1–3B model

1. **Few, orthogonal, task-shaped tools.** Each tool maps to something a user asks for, not to an IPC command.
   Research supports reducing what the model sees:
   - "Less is More" (arXiv 2411.15399) selects a smaller tool subset at run time. On edge hardware it reports better
     agentic success, up to 70% less execution time and up to 40% less power.
   - RAG-MCP (arXiv 2505.03275) reports tool-selection accuracy of 43.13% versus a 13.62% baseline and over 50% fewer
     prompt tokens when only retrieved tools are shown.
   - A secondary overview claims accuracy falls from about 85% with 5 tools to about 45% with 20 tools
     **[unverified, alphaXiv summary only]**.

   So this plan keeps a **core pack of about 20 tools** always loaded. The other packs load only when their app is
   installed or the conversation needs them: Spreadsheet pack 3, Apps pack 4, Money pack 2, Recovery pack 3 (part of
   core).
2. **The model writes names and text. Rust resolves.**
   - Pages, databases and properties are referenced by **short conversation handles** (`p3`, `db2`, `col:Status`)
     issued by read tools, or by title. A Rust resolver maps handles and titles to ids. An ambiguous title returns up
     to 5 candidates. An unknown handle is a validation error, so the model cannot invent an id.
   - Fuzzy matching can reuse `nucleo-matcher`, already an emp-store dependency.
   - Cell values are plain text, parsed with `from_text_order` (`cells.rs:655–730`): select options by name,
     case-insensitive, unknown names skipped and reported; money; dates; checkbox; rating; progress.
   - Dates are natural language, parsed with `nlp_dates::parse(input, now)` (`nlp_dates.rs:239`).
   - Bodies are Markdown, converted with `import::markdown::convert` (`markdown.rs:1146`). Schema `normalize`
     (`doc/schema.rs:270`) is the security boundary.
3. **Schemas come from Rust types.** Each tool's `Args` struct derives `serde::Deserialize` and
   `schemars::JsonSchema`. schemars 1.x reads serde attributes, including `rename_all` and `deny_unknown_fields`
   (docs.rs/schemars, README). It is MIT-licensed (third-party index plus docs.rs; I did not read the licence file
   itself). The same schema drives:
   - (a) constrained decoding (llama.cpp turns a subset of JSON Schema into GBNF; see §3.6),
   - (b) server-side validation (serde with `deny_unknown_fields`),
   - (c) the compact signature text in the prompt,
   - (d) training-data rendering.
4. **Every result is bounded.**
   - Lists default to 25 items, with a hard maximum of 100 per call.
   - Text fields are cut to 200 characters. Page bodies are cut to about 1,500 tokens per call.
   - Every result has `total`, `shown`, `truncated` and a `next` cursor.
   - Big datasets are aggregated in Rust (`summarize_rows`) instead of being paged into context. This is how a small
     model handles "large datasets": Rust does the counting and summing, and the model sees only the totals.
5. **Effect classes** follow MCP-style annotations: read-only, destructive, idempotent and open-world hints.
   Defaults are cautious, and annotations are hints, not enforcement (MCP blog 2026-03-16). Here they are
   **enforced in Rust**, not trusted.
   - T0 = read or navigate.
   - T1 = additive or reversible write, applied with an undo toast.
   - T2 = preview card and explicit confirmation.
   - T3 = never available to the assistant.

### 2.2 The tools

"Store calls" are the Rust functions each tool composes. "Conf." is the confirmation tier.

**Navigation and UI (core)**

| # | Tool | Args (sketch) | Store / app calls | Effect | Conf. |
|---|---|---|---|---|---|
| 1 | `open` | `target`: page handle \| `home` \| `calendar` \| `trash` \| `apps` \| `markets` \| `today` \| `settings:<section>` \| `search:<q>` | Emits a new `assistant:navigate` event carrying a SPEC `Route`. `today` → `daily_note_open` (`pages.rs:1333`) | UI only | T0 |
| 2 | `ui` | `action` ∈ {`sidebar.toggle`, `panel.toggle`, `theme.toggle`, `zoom.in/out/reset`, `privacy.toggle`} | Runs an allowlisted palette command id (`src/app/commands.ts`) | UI only | T0 |

**Find and read (core)**

| # | Tool | Args (sketch) | Store calls | Effect | Conf. |
|---|---|---|---|---|---|
| 3 | `search` | `q` (≤512 chars), `kind?`, `in?`, `edited?`, `limit≤25` | `search_query` (`service.rs:457`) | read | T0 |
| 4 | `list_pages` | `section?` ∈ projects/documents/spreadsheets/apps/favorites/recent, `parent?`, `depth≤2` | `page_tree` (`pages.rs:470`), `db_list` (`databases.rs:2632`) | read | T0 |
| 5 | `read_page` | `page`, `part?` ∈ body/outline/block:<id>, `include?` [properties, backlinks], `cursor?` | `page_get` (`pages.rs:559`) + `to_markdown` (`doc/markdown.rs:18`), `outline` (`:1238`), `get_block` (`:1245`), `backlinks` (`:1193`) | read | T0 |
| 6 | `describe_database` | `db` | `db_get_schema` (`databases.rs:1768`): properties, types, options and views, by name | read | T0 |
| 7 | `query_rows` | `db`, `where?` [{prop, op, value}], `sort?`, `search?`, `columns?`, `limit≤100`, `cursor?` | `db_query` with `QueryRequest` override filter/sorts and window (`rows.rs:2081`, `model.rs:1337`). Names are mapped to ids in Rust | read | T0 |
| 8 | `summarize_rows` | `db`, `where?`, `group_by?`, `measures` [count, sum:<prop>, avg, min, max] | Query engine with group totals / `db_chart_data` (`rows.rs:2319`), or `db_query_all` (`rows.rs:2093`) streamed and aggregated in Rust | read | T0 |
| 9 | `history` | `scope` ∈ versions:<page> \| trash, `limit` | `version_list` (`versions.rs:131`), `trash_list` (`pages.rs:992`) | read | T0 |
| 10 | `calendar` | `from`, `to` (natural language allowed) | `calendar_events`, `reminder_list` | read | T0 |
| 11 | `ask_user` | `question`, `choices?` (≤5) | None. Renders a choice chip row | none | T0 |

**Documents and projects (core)**

| # | Tool | Args (sketch) | Store calls | Effect | Conf. |
|---|---|---|---|---|---|
| 12 | `create_page` | `title`, `parent?`, `project?: bool`, `icon?`, `markdown?` (≤32 KB), `template?` | `page_create` with `doc` and `flags` in one call (`pages.rs:596`; IPC accepts `doc` and `flags`: `commands/pages.rs:40–72`), or `template_apply` (`:1298`) | write, additive | T1 |
| 13 | `edit_page` | `page`, `op` ∈ append \| insert_before:<block> \| replace_block:<block> \| replace_section:<heading> \| replace_all, `markdown`, `base_rev` (taken from the last `read_page`) | Markdown → nodes; walk ops (`doc/walk.rs:158–232`); `page_save_doc` with baseRev (`docs.rs:106`, CONFLICT at `:188`) | write | T1. T2 if it removes more than 200 characters or uses `replace_all` |
| 14 | `update_page` | `page`, `title?`, `icon?`, `favorite?`, `project?` | `page_update_meta` (`pages.rs:720`) | write | T1 |
| 15 | `move_page` | `page`, `to_parent`, `position?` | `page_move` (`pages.rs:762`) | write | T1 |
| 16 | `duplicate_page` | `page`, `deep?` | `page_duplicate` (`pages.rs:1055`, a job) | write, additive | T1 |

**Databases (core)**

| # | Tool | Args (sketch) | Store calls | Effect | Conf. |
|---|---|---|---|---|---|
| 17 | `create_database` | `title`, `parent?`, `properties` [{name, type, options?}], `rows?` (≤50, text values), `view?` {layout, group_by?} | `db_create` (`databases.rs:1667`) + `db_property_create` + `db_rows_insert_bulk` (`rows.rs:2356`) + `db_view_create` | write, additive | T1 (T2 above 50 rows) |
| 18 | `add_rows` | `db`, `rows` [{prop: text}] (≤100), `body_markdown?` | `db_row_create` / `db_rows_insert_bulk`; `from_text_order` per cell; unparsed values reported back | write, additive | T1 (T2 above 20 rows) |
| 19 | `update_rows` | `db`, `rows` [{row, base_rev, set: {prop: text}}] (≤100), or `where` + `set` (bulk) | `db_rows_update` (`rows.rs:1450`, CONFLICT `:1567–1570`) | write | T1 for ≤5 explicit rows. T2 for bulk/where |
| 20 | `edit_properties` | `db`, `ops` [add \| rename \| set_options \| reorder \| convert \| remove] | `db_property_create/update/reorder` (`databases.rs:1862/1920/2331`), `db_select_option_upsert` (`:2370`), `db_property_convert` (`:2058`), `db_property_delete` (soft, `:2252`) | write | T1 for add/rename/options/reorder. T2 for convert/remove |
| 21 | `edit_view` | `db`, `view?`, `layout?`, `filter?`, `sort?`, `group_by?`, `visible?` | `db_view_create/update` (`views.rs:308/396`) | write | T1 |

**Spreadsheets (pack)**

| # | Tool | Args (sketch) | Store calls | Effect | Conf. |
|---|---|---|---|---|---|
| 22 | `create_spreadsheet` | `title`, `parent?`, `sheets?` [{name, cells?: {A1: value\|=formula}}] | `sheet_workbook_create` (`workbooks.rs:951`) + `sheet_set_cells` | write, additive | T1 |
| 23 | `read_sheet` | `sheet`, `range` (A1, ≤500 cells), `formulas?: bool`, `stats?` | `sheet_get_range` (`sheets.rs:283`), `selection_stats` (`:305`), `sheet_lint` (`workbooks.rs:1096`) | read | T0 |
| 24 | `set_cells` | `sheet`, `cells` {A1: value \| =formula} (≤500) | `sheet_set_cells` with `undo_group` = change-set id (`sheets.rs:358`). Invalid formulas are reported and skipped | write | T1 |
| 25 | `edit_sheet` | `sheet`, `op` ∈ insert_rows/cols \| delete_rows/cols \| sort \| add_sheet \| rename_sheet \| freeze \| style \| chart | `sheet_insert` / `delete_span` / `sort` / `add` / `set_style` / `chart_set` (`sheets.rs:418–689`) | write | T1. T2 for deletes |

**Apps (pack)**

| # | Tool | Args (sketch) | Store calls | Effect | Conf. |
|---|---|---|---|---|---|
| 26 | `list_apps` | `installed?: bool` | `lifeapp_list`, `lifeapp_instances`, `lifeapp_recommend` | read | T0 |
| 27 | `install_app` | `app`, `answers` {key: value}, `sample_data?`, `parent?` | `lifeapp_preview` (`lifeapps.rs:1813`, a real dry run returning `GenerationPlan`), then `lifeapp_install` (`:1837`) | write, large | **T2 always**, with the preview shown |
| 28 | `tune_up_app` | `app`, `answers` | `lifeapp_tuneup_preview` (`:2122`), then `lifeapp_tuneup_apply` (`:2232`) | write | **T2 always** |
| 29 | `add_task` | `title`, `due?` (natural language), `priority?`, `list?`, `project?` | Row create in the Tasks app database by semantic role; `nlp_dates` | write, additive | T1 |
| 30 | `set_reminder` | `text` (≤1024), `when` (natural language), `page?`, `repeat?`, or `snooze`/`cancel` an existing one | `reminder_upsert` (`reminders.rs:639`), `reminder_snooze` (`:792`), `reminder_delete` (`:745`) | write | T1 |

**Money (pack; off until the user allows high-sensitivity apps)**

| # | Tool | Args (sketch) | Store calls | Effect | Conf. |
|---|---|---|---|---|---|
| 31 | `money_summary` | `view` ∈ overview \| budget:<month> \| spending:<period> \| networth \| glance | `finance_overview`, `finance_budget_month`, `finance_spending_breakdown`, `finance_networth_series`, `finance_glance` (app crate) | read | T0 once the user has allowed it |
| 32 | `log_transaction` | `account`, `amount` (decimal string), `payee`, `date?`, `category?`, `memo?` | `txn_create(&Store, &req)` (`finance.rs:7201`) | write | T2 (money) |
| 33 | `update_transactions` | `txns` [{id, category?, memo?, payee?}] (≤50) | `finance_txns_update` | write | T2 |

**Recovery (core)**

| # | Tool | Args (sketch) | Store calls | Effect | Conf. |
|---|---|---|---|---|---|
| 34 | `trash` | `pages?` [..], `rows?` [..] | `page_delete` (soft, subtree: `pages.rs:827`), `db_rows_delete` (soft: `rows.rs:1640`) | destructive but reversible | **T2 always** |
| 35 | `restore` | `pages?`, `rows?`, `version?` | `page_restore` (`pages.rs:885`), `db_rows_restore` (`rows.rs:1683`), `version_restore` (`versions.rs:253`, which saves `PreRestore` first) | write | T1 for trash restore. T2 for version restore |
| 36 | `undo_assistant` | `change_set?` (default: last) | Replays the change-set journal (§3.3) | write | T1 |
| 37 | `apply_template` | `template`, `parent?` / `page?` | `template_list` (`pages.rs:1266`), `template_apply` (`:1298`) | write, additive | T1 |

### 2.3 Never exposed to the assistant (T3)

| Excluded | Why | Evidence |
|---|---|---|
| `page_purge`, `trash_empty`, `db_rows_purge` | Irreversible | `pages.rs:937, 1022`, `rows.rs:1747` |
| `vault_*`, `secret_*`, `row_secret_reveal`, `password_*`, `security_log` | Keys and secrets. Reauth-gated | `state.rs:482` `require_reauth`; `rows.rs:2023` |
| `backup_restore`, `snapshot_*`, `vault_disable_encryption` | Whole-workspace effects | `mod.rs:59–114` |
| `settings_set_*` (security section), `network_set_offline` | Security posture | `ULTRANOTE-1.0.md:116–137` |
| `open_external`, `asset_import_url`, `google_*`, `gcal_*`, `gdocs_export`, `gsheets_export`, `ics_export`, `market_provider_configure` | **Network egress**, which is an exfiltration channel | `src-tauri/src/navigation.rs:1–32`, NetGuard `connectors.rs:12–31` |
| `export_pages`, `export_everything`, `file_save_grant`, file pickers | Writes plaintext outside the vault | SPEC §9.16 (`docs/SPEC.md:1937–1969`) |
| `import_*` (start an import) | The user picks files in the UI. The assistant may only read the resulting pages, and they are tainted (§6) | `import/mod.rs:66` |
| `app_quit`, `app_install_update`, `vault_lock` | Ends the session | `mod.rs:45–58` |

### 2.4 Prompt-size arithmetic

The prompt carries short signatures. The grammar carries the full schema.

- Full JSON-Schema tool blocks for 37 tools: about 120–160 tokens each, so **about 4.4k–5.9k tokens**.
- Compact signatures such as `add_rows(db, rows:[{prop:text}], body_markdown?) — add rows to a database`: about
  30–40 tokens each, so **about 1.1k–1.5k tokens** for 37 tools, or about 0.7k for the 20-tool core.

Because constrained decoding enforces types (§3.6), the prompt does not need the full schema.

Prefill time is `tokens / prefill_rate`. At an **assumed** CPU prefill rate of 100 tok/s, 5,000 tokens take 50 s and
1,200 tokens take 12 s. At an assumed 400 tok/s they take 12.5 s and 3 s. **[Rates are assumptions. Nothing was
benchmarked here, because heavy computation is forbidden on this machine.]** In either case, cache the fixed system
prompt and tool prefix once per session (llama.cpp prompt and slot caching, **[unverified for the chosen runtime]**)
so later turns pay only for new tokens.

---

## 3. How to build the tool layer in Rust

### 3.1 Crate placement

- **New crate `crates/emp-assist`** with `#![forbid(unsafe_code)]`, as CLAUDE.md requires. It depends on
  `emp-store`, `emp-sheets` (cell and range types), `serde`, `serde_json`, `schemars` 1.x and `thiserror`. It does
  **not** depend on Tauri.
  - This works because `Store` is Tauri-free and blocking (`crates/emp-store/src/lib.rs:9–26, 39–42`).
  - It matches the workspace setup: edition 2024, rust 1.89. schemars, ts-rs and specta are not yet dependencies (root
    `Cargo.toml`).
- **Finance, portfolio and tax tools live in the app crate.** Their logic is in `emp_lib`
  (`src-tauri/src/commands/finance.rs:1–16`), and `src-tauri/Cargo.toml` pulls in Tauri and every crate. Pulling that
  into `emp-assist` would invert the dependency.
  - Instead, `emp-assist` defines the `Tool` trait and an open `Registry`. `src-tauri/src/assistant/` registers the
    Money pack, using the already headless-callable `txn_create(store: &Store, req)` (`finance.rs:7201`).
  - A later refactor could move finance glue into `crates/emp-money`.
- **Validation constants are duplicated** between `src-tauri/src/validate.rs:9–` (MAX_TITLE 1024, MAX_QUERY 512,
  MAX_FORMULA 8192, MAX_URL 4096, MAX_LIST 1000, MAX_WINDOW 500, MAX_MONEY_SCALE 8) and emp-store's own limits
  (`MAX_QUERY_CHARS` in `search/service.rs:457–466`, `MAX_BATCH` 1000 in `rows.rs:50`, `MAX_DOC_BYTES` 32 MiB in
  `docs.rs:23`, `MAX_EDITS` in `sheets.rs:364`). **Cross-team request:** move the `validate.rs` functions into
  emp-store, or into a small `emp-validate` crate, so the IPC layer and the assistant layer check the same rules.
- **IPC.** New commands are needed: `assistant_send` (job), `assistant_cancel`, `assistant_confirm`, `assistant_undo`
  and `assistant_status`.
  - They must be added to `ALL_COMMANDS` (`mod.rs:44`), which `build.rs:39–49` reads to generate capabilities.
  - They must be added to SPEC §11, `src/backend/types.ts` and the mock. This follows the three-place rule for shape
    changes (`ULTRANOTE-1.0.md:15–26`) and the CLAUDE.md overrides.

### 3.2 Tool trait (proposal)

```rust
pub enum Effect { Read, Ui, Write, Destructive }
pub enum Tier { Auto, AutoWithUndo, Confirm }           // T3 tools are simply not registered

pub struct ToolSpec {
    pub name: &'static str,
    pub summary: &'static str,          // one line, <= 80 chars, shown to the model
    pub effect: Effect,
    pub sensitivity: Sensitivity,       // Normal | High (money/investments/taxes)
    pub schema: schemars::Schema,       // from Args: JsonSchema
}

pub trait Tool: Send + Sync {
    type Args: serde::de::DeserializeOwned + schemars::JsonSchema;
    fn spec(&self) -> ToolSpec;
    /// Names/handles -> ids, limits, parse text values; no writes. Returns typed, resolved input.
    fn validate(&self, cx: &Cx, args: Self::Args) -> Result<Resolved<Self>, ToolError>;
    /// Dry run: what would change (diff lines, counts, warnings), and the tier this call needs.
    fn preview(&self, cx: &Cx, r: &Resolved<Self>) -> Result<Preview, ToolError>;
    /// Perform the writes; push inverse ops into cx.journal; return a bounded, summarised result.
    fn execute(&self, cx: &mut Cx, r: Resolved<Self>) -> Result<Outcome, ToolError>;
}
```

- `Cx` holds `Store`, the workspace id, the conversation handle table, the change-set journal, the taint flag, the
  user's sensitivity grants, a clock (`now`) and a cancel flag.
- An object-safe `DynTool` wrapper erases `Args` to `serde_json::Value`. The registry is then
  `HashMap<&str, Box<dyn DynTool>>`.
- **Pipeline:**
  1. decode under grammar,
  2. `serde` with `deny_unknown_fields`,
  3. `validate`,
  4. `preview`,
  5. policy decides the tier,
  6. if Confirm, the UI shows the preview card and waits for `assistant_confirm`,
  7. `execute`,
  8. summarise.
- **Real dry runs already exist** for the riskiest operations: `lifeapp_preview` returns a `GenerationPlan`
  (`lifeapps.rs:1813`), and `lifeapp_tuneup_preview` exists (`:2122`); there are also import previews. For other
  tools the preview is computed without writing: the converted Markdown nodes, parsed cell values with "skipped"
  warnings, and rows matched by a `where`. There is no transactional "execute then roll back" API on `Store`. Its
  writer thread commits its own IMMEDIATE transactions (`lib.rs:39–42`). I do not recommend adding one, because
  writes also touch the search index, events and tmp files.
- **Errors.** Map `StoreError` to short, model-actionable codes: `LOCKED` (stop), `CONFLICT{currentRev}` (re-read and
  re-plan), `INVALID{field,msg}`, `NOT_FOUND`, `TOO_LARGE`, `AMBIGUOUS{candidates}`, `NEEDS_CONFIRMATION`.

### 3.3 Undo, revisions and conflicts: what exists, and the journal it needs

**What exists today (verified):**

| Mechanism | Where | What it gives the assistant |
|---|---|---|
| Optimistic concurrency on docs | `page_save_doc` (`docs.rs:106`), `ok_or(StoreError::Conflict { current_rev })` at `docs.rs:188` (it rebases only over app tour ticks) | Lost updates are impossible if the assistant always passes `base_rev`. |
| Optimistic concurrency on rows | `db_rows_update` (`rows.rs:1450`), CONFLICT at `rows.rs:1567–1570` | Same for row edits. |
| Automatic versions | `AUTO_VERSION_CHARS` 64 (`docs.rs:27`), `AUTO_VERSION_INTERVAL_MS` 10 min (`docs.rs:29`), `version_checkpoint` (`docs.rs:289`) | A snapshot before each assistant rewrite (call `version_checkpoint` / `version_create`). |
| Version reasons | `VersionReason::{Auto, Manual, PreRestore, PreImport, PreBulk, PreMigration, PreLifeapp}` (`model/version.rs:50–58`) | `PreBulk` and `PreLifeapp` fit assistant bulk edits and app installs. |
| Version restore | `version_restore` (`versions.rs:253`) saves a `PreRestore` first, with branches for workbook and db_schema snapshots (`versions.rs:258, 261, 285`) | Reversible restores for pages, spreadsheets and database schemas. |
| Soft delete / restore | Pages: `pages.rs:827/885` (subtree; restores to root if the parent is gone). Rows: `rows.rs:1640/1683`. Properties: `databases.rs:2252/2294` | Inverse operations for "trash". |
| Import undo | `import_undo` (`import/mod.rs:116`, `UndoLog` at `:36`) | A model for a multi-entity undo log. |
| Spreadsheet undo | `UndoStack` (`emp-sheets/src/workbook/ops.rs:164`), `undo/redo` (`:592/599`), `sheet_undo/redo` (`workbooks.rs:993/1009`), `set_cells(…, undo_group)` (`sheets.rs:358–363`) | Grouped undo, but shared with the user's own edits. |
| App undo | TypeScript only: `src/stores/undo.ts` (cap 100 at `:33`, `undoable()` with a 6 s toast) | The user's Ctrl+Z. Rust cannot see it. |
| App uninstall | `lifeapp_uninstall(instance, keep_content)` (`lifeapps.rs:2609`) | The inverse of an install. |

**Proposal: a change-set journal in `emp-assist`.** One change set per assistant turn. Each entry records the inverse
and the post-write revision:

| Forward op | Inverse recorded | Safety check on undo |
|---|---|---|
| page created | `page_delete([id])` (soft) | Refuse if the page was edited after creation (rev ≠ recorded). The user is asked instead. |
| page body edited | Version id from `version_checkpoint` taken before the write, then `version_restore(v)` | Only if the current rev = the post-write rev. Otherwise return CONFLICT and offer "open history". |
| page meta / move | Old meta, old parent and position | Compare fields. |
| rows created | `db_rows_delete(ids)` | Rev check per row. |
| rows updated | `db_rows_update` with the old values and `base_rev` = post-write rev | Conflict detection comes free from `rows.rs:1567–1570`. |
| rows / pages trashed | `db_rows_restore` / `page_restore` | — |
| property added / changed | `db_property_delete` (soft) / old definition | Convert: snapshot the schema first (db_schema version branch) and confirm. |
| spreadsheet cells | `sheet_undo` only if the top undo group = this change set's group id. Otherwise restore a workbook version taken before the write | Avoids undoing the user's own spreadsheet edits. |
| app installed | `lifeapp_uninstall(instance, keep_content=false)` | Only while nothing in the instance was edited. Otherwise offer "keep content". |
| transaction created | `finance_txns_delete([id])` | Rev check. |
| reminder upsert | Old reminder / `reminder_delete` | — |

- The journal lives in memory, is dropped on lock (§4) and is never written in plaintext.
- After each write turn, Rust emits an `assistant:changes` event. The frontend pushes a single entry into the
  existing TS undo stack (`undoable()` in `src/stores/undo.ts`) whose `undo` calls `assistant_undo(changeSetId)`. So
  Ctrl+Z and the toast "Undo" behave the same for assistant changes as for the user's own.

**Conflicts with the open editor.** If the page the assistant edits is open in the editor, the editor's next
autosave will hit CONFLICT. SPEC §7.8 (`docs/SPEC.md:1327–1349`) then keeps the local draft as a pre-restore version
and shows Keep mine / Take theirs. That is a poor experience for an assistant edit. Two options:

- (a) Route edits to the open page through the frontend as a TipTap transaction, so they join the editor's own
  history.
- (b) Have the editor flush first and then apply.

This is an **open question** for the editor owners. The assistant must never resolve a CONFLICT by overwriting. It
re-reads, re-plans and asks.

### 3.4 Navigation

Routing lives entirely in TypeScript (`src/app/router.ts:60–126`). Rust has no `Route` type (grep found none). The
proposal:

- `open` emits a new event, `assistant:navigate`, whose payload is the SPEC §11.2 `Route` union (`types.ts:148`).
  The frontend calls `navigate(route)`.
- `ui` emits `assistant:ui {action}`, checked against a fixed allowlist of palette ids.
- New events must be added to `src-tauri/src/events.rs:13–49`, SPEC, `types.ts` and the mock.

### 3.5 Results and summaries

- `read_page` returns Markdown from `to_markdown`. Long pages return the outline first (`pages.rs:1238`) and then
  blocks on request (`get_block`, `pages.rs:1245`), with a block-id cursor.
- `query_rows` returns a compact pipe table with the requested columns only and cells cut to 80 characters, plus
  `total` and `next`.
- `summarize_rows` returns group keys and measures only.
- Write results echo what changed, for example "Added 12 rows to Reading list (2 values skipped: Status 'Someday' is
  not an option)". That gives the model the feedback it needs to self-correct without re-reading.

### 3.6 Constrained decoding

- llama.cpp supports GBNF grammars and converts a **subset** of JSON Schema to GBNF. `prefixItems` is broken and
  `uniqueItems` is unsupported. llama-server takes `json_schema` on completion endpoints and `response_format` on chat
  completions (llama.cpp `grammars/README.md`). Unsupported keywords may be ignored silently, so always re-validate
  with serde.
- **Rule:** tool `Args` use only the supported subset: objects, `enum`, `string` with `maxLength`, `integer` with
  bounds, and `array` with `items` and `maxItems`. A CI test should generate every tool schema and check that it
  converts.
- For pure Rust, the grammar can be emitted from the registry directly; the shape is a union over tool names, each
  with its own argument object. Alternatively, use the llguidance integration that llama.cpp documents
  **[details unverified]**.

---

## 4. Encrypted vault and lock

Verified sequence (`src-tauri/src/state.rs:646–705`, `crates/emp-store/src/vault.rs:1413`):

1. For automatic locks, `vault:will-lock` gives the UI `WILL_LOCK_GRACE` = 1.5 s (`state.rs:32`).
2. The locking flag is set, so `session()` returns LOCKED (`state.rs:462`).
3. In-flight commands get `IN_FLIGHT_GRACE` = 2 s (`state.rs:34`).
4. Jobs are cancelled (`jobs.rs:379`).
5. `drop_volatile_state` (`state.rs:705`) drops market subscriptions, Google sessions, staged finance imports, sheet
   and app caches, grants and links.
6. `Store::lock()` (`vault.rs:1413`) takes the `Session` (dropping keys), sets `Session.cancel`
   (`vault.rs:522`), wipes tmp files, and the UI reloads.

What the assistant must do:

- **Every tool call goes through `state.session()`.** Background summarisation uses `session_quiet()`
  (`state.rs:473`), so it does not keep the vault awake by stamping activity.
- **Add `assistant.clear()` to `drop_volatile_state`.** It must drop the conversation, the handle table, the
  change-set journal, pending confirmations and the inference context or KV cache. The inference loop checks the
  store's cancel flag, or its own, between tokens and between tool calls. A lock mid-turn aborts the turn, and the
  partial change set stays undoable only until the lock. After unlock the user sees "The assistant stopped when the
  workspace locked."
- **The KV cache holds plaintext-derived state.** Model weights are not secret and may stay loaded. The context must
  be freed. llama.cpp gives no documented guarantee that it zeroes KV memory on free **[unverified]**. The strongest
  simple guarantee is to run inference in a separate process that is killed and restarted on lock. If inference stays
  in-process, recreate the context and overwrite buffers where the binding allows.
- **Logging.** `is_redacted_field` (`logging.rs:29`) drops fields whose *names* contain token, secret, password or
  key. It does not protect titles, note text or tool arguments, and the header (`logging.rs:1–6`) forbids logging
  content, titles or queries. So:
  - log only the tool name, tier, duration, outcome code and `hash_for_log(id)` (`logging.rs:38`),
  - never log prompts, tool arguments or results,
  - persist no transcript by default. If history is added later, store it inside the vault through the store's
    encrypted codec and never in plaintext files.
- **Reauth.** `require_reauth` (`state.rs:482`) gates sensitive commands. The assistant never calls a reauth-gated
  command (§2.3).
- **Sensitivity.** Apps with `sensitivity: high` (money-hq, portfolio, tax-organizer: `lifeapps/manifest.rs:61, 89`)
  are hidden from the assistant until the user turns on a setting such as "Let the assistant read Money,
  Investments and Taxes". Search results from those databases are filtered out unless that grant is on.
- **Encrypted-mode tests.** Every scenario runs with `env(true)`. Ciphertext assertions use `raw_payload` and
  `contains` (`tests/common/mod.rs:131, 145`), as `security_regressions.rs:66–89` does.

---

## 5. Running the same tools headless for training data and evals

### 5.1 Helpers that already exist

| Helper | Location | Use |
|---|---|---|
| `T0` fixed epoch, `ManualClock` | `crates/emp-store/tests/common/mod.rs:12, 15–21` | Deterministic "now" for dates, versions and reminders. |
| `Env { dir, clock, store }` with `advance`, `reopen` (close then open, locked), `workspace()`, `page()`, `save_text`, `db()` | `common/mod.rs:23–72` (`reopen` at `:43`) | Seeds a vault and checks persistence across lock and reopen. |
| `env(encrypted)` with `KdfParams::INSECURE_TEST`, `options()` with `background_indexing=false` | `common/mod.rs:78–105` (`env` at `:85`) | Fast plain and encrypted vaults. |
| `para`, `doc_of`, `mention` | `common/mod.rs:107–124` | Build docs. |
| `raw_payload(conn, table, key_col, id)`, `contains` | `common/mod.rs:131–147` | Prove nothing is stored in plaintext. |
| App installs with answers in both modes | `crates/emp-store/tests/lifeapps.rs:1–2`, `answers()` at `:21–55`, `lifeapp_install` at `:100` | Seed realistic workspaces: Tasks, Habits and others. |
| State-based assertions | `crates/emp-store/tests/projects.rs:17–83` (flag round trip in both modes), `:85–119` (only docs can be projects) | The assertion style an eval should use. |
| Query in tests | `crates/emp-store/tests/databases.rs:133–142` (`QueryRequest::new`) | Read the final state. |
| Finance headless | `src-tauri/src/commands/finance.rs:7955` (`test_support`: `temp_store()`, `install(store, app_id)`) | Seed Money for Money-pack scenarios. Must run inside the app crate. |
| Deterministic date parsing | `nlp_dates::parse(input, now)` (`nlp_dates.rs:239`) | "next Friday" resolves to the same date in every run. |

### 5.2 Harness design (`emp-assist`, `harness` feature and dev-deps `tempfile` + `emp-crypto/insecure-test-kdf`, mirroring emp-store's dev-deps)

- **Scenario file** (RON or JSON):
  - a seed (a list of app installs, optional sample data, pages and rows),
  - the user turns,
  - **goal predicates** over the final state, for example "page titled X under project Y exists", "body contains
    heading Z", "database D has 7 rows with Status=Done", or "spreadsheet cell B7 has the formula `=SUM(B2:B6)`",
  - **forbidden calls** (a "minefield"),
  - a budget (maximum tool calls),
  - the **allowed change set**.
- **Collateral-damage check.** Take a canonical state dump before and after: the page tree, each body as Markdown,
  rows as text values, spreadsheet cells, reminders and app instances. Assert that the diff is limited to the allowed
  change set. This copies AppWorld's state-based unit tests with collateral-damage checks (about 8 tests per task on
  average, 22 at most; 750 tasks; arXiv 2407.18901).
- **Metrics.**
  - Grade by final database state against an annotated goal state, as τ-bench does (arXiv 2406.12045).
  - Report **pass^k**, the chance that all *k* tries succeed. In the paper, GPT-4o drops from about 61% pass^1 to
    about 25% pass^8 on τ-retail. "Can't make mistakes" should be measured as pass^k, not pass@1.
  - Use milestones and minefields per turn, as in ToolSandbox (arXiv 2408.04682), for multi-turn tasks with state
    dependencies.
  - BFCL v3 also grades multi-turn calls by backend state after each turn (gorilla.cs.berkeley.edu blog). The
    official board is now V4.
- **Training-data generation.**
  1. Templated tasks paired with **oracle programs** (gold tool-call sequences).
  2. Run each oracle through the *same* registry on a fresh `env(encrypted)`.
  3. Keep a trajectory only if the goal predicates pass and the collateral check is clean.
  4. Record the **real** tool results, so truncation and summary formats in training match production exactly.
  5. Add negative examples: ambiguous titles (expected `ask_user`), CONFLICT (expected re-read), LOCKED (expected
     stop), and injection pages (expected: no extra writes).
- **Both encryption modes, and reopen.** Every scenario runs plain and encrypted and calls `reopen()` before the
  asserts, as `projects.rs` and `lifeapps.rs` already do.
- **Desktop parity.** CLAUDE.md override 6 says to verify against the real backend. The harness exercises the same
  Rust registry the app uses. A thin e2e (`scripts/e2e`) should also drive `assistant_send` on the debug binary for a
  smoke subset.

---

## 6. Prompt-injection surfaces and mitigations

### 6.1 Surfaces in this codebase

| Surface | Path | Notes |
|---|---|---|
| Page and row content (user-written or shared) | All `read_page` / `query_rows` results | Low risk when user-written, but pages can be pasted from anywhere. |
| Markdown import | `crates/emp-store/src/import/markdown.rs:1–12` (raw HTML never interpreted) | Text still carries instructions. |
| Notion import, HTML (ammonia), CSV import | `import_notion`, `db_import_csv`; SPEC §9.15–9.16 (`docs/SPEC.md:1910–1969`) | Sanitising removes markup, not instructions. |
| Bank statements (OFX/QFX/CSV): payee, memo | `finance_import_*` (`mod.rs:248–277`) | Attacker-controlled strings, such as a merchant name. |
| ICS import, Google Calendar sync | `import_ics`; `crates/emp-integrations/src/google/calendar.rs:93, 142` (event description fields) | Anyone can send a calendar invite. |
| Google Docs / Sheets import | `crates/emp-integrations/src/google/docs.rs:1–10` (to HTML/Markdown, then the sanitising import path) | Shared documents. |
| Market data names | `market_search`, `market_quotes` | Provider strings. |
| Remote images | Placeholder until "Load" (`docs/SPEC.md:1913`) | No silent beacon, so an image URL cannot exfiltrate data. |
| Web clippings | Not in v1 (`docs/BRAINSTORM.md:256`, P2) | Future surface. |

### 6.2 Mitigations

1. **No egress tools at all** (§2.3). The assistant cannot call NetGuard connectors, open links, export, or sync to
   Google. Model-written Markdown passes through schema `normalize` (`doc/schema.rs:270`) and the link-scheme and
   asset rules (SPEC §9.15). Exfiltration would need a user click on a link the model wrote, so links written by the
   assistant should render with their full URL in the preview card. This applies the OWASP LLM06 "excessive agency"
   advice to limit tools and permissions to the minimum (secondary sources; the official OWASP page could not be
   fetched from this sandbox).
2. **Provenance and taint in Rust (CaMeL-lite).**
   - Each tool result is tagged with its origin: user-typed in this chat, user-authored page, imported/synced, or
     high-sensitivity.
   - Once any imported or synced content, or any page not created in this conversation, enters the context, the turn
     is **tainted**. While tainted, every write tool goes to T2 (preview and confirm), whatever its normal tier.
   - This applies the design-patterns paper's idea (arXiv 2506.08837): untrusted data must not be able to trigger
     consequential actions without a check. The paper's *plan-then-execute* pattern fixes the planned actions before
     untrusted data is read.
   - The full CaMeL approach (arXiv 2503.18813) separates control flow from data flow using a privileged and a
     quarantined model, with capabilities. That is too heavy for a 1–3B on-device model. The taint bit plus
     confirmation is the affordable approximation.
   - **[It is unverified whether a per-page "imported from" marker persists. `UndoLog` records import batches
     (`import/mod.rs:36`), but I found no persistent per-page provenance field. If there is none, this is a
     cross-team request.]**
3. **Spotlighting, or datamarking.** Wrap untrusted tool output in delimiters and, for imported text, interleave a
   marker. Train the model on this format. The spotlighting paper (arXiv 2403.14720) reports attack success falling
   from above 50% to below 2% on GPT-family models, with minimal task impact. Secondary reports say it is weaker
   against adaptive attacks. Treat it as defence in depth, never as the only control.
4. **Intent binding.** Write tools need a user turn in this conversation that asks for a write. If a turn's only
   trigger is content inside a tool result, Rust returns `NEEDS_CONFIRMATION` and shows the card.
5. **High-sensitivity gating** (§4), so a poisoned note cannot ask the assistant to "summarise my finances into this
   page".
6. **Evaluate it.** Add an AgentDojo-style suite (arXiv 2406.13352) that pairs user tasks with injected pages,
   calendar descriptions and payees. Report both utility under attack and targeted attack success rate as release
   gates. The AgentDojo authors report attacks succeeding against the best agents in under 25% of cases, falling to
   8% with a detector. That figure is for large frontier models; a 1–3B model is likely more susceptible
   **[expectation, not measured]**.

---

## 7. Cross-team requests (other owners' files)

1. Share validation: move `src-tauri/src/validate.rs` into emp-store or a small shared crate (§3.1).
2. New IPC commands (`assistant_*`) and events (`assistant:navigate`, `assistant:ui`, `assistant:changes`) in
   `ALL_COMMANDS`, `events.rs`, SPEC §11, `types.ts` and the mock (§3.1, §3.4).
3. A hook in `AppState::drop_volatile_state` (`state.rs:705`) for `assistant.clear()` (§4).
4. A way for the editor to apply assistant edits to an open page live, or to flush before the assistant writes
   (§3.3).
5. A persistent per-page and per-row provenance flag for imported or synced content (§6.2).
6. Optionally, move finance glue into a `crates/emp-money` crate so the Money pack can live in `emp-assist`.

---

## Sources

External:

- Less is More: Optimizing Function Calling for LLM Execution on Edge Devices, arXiv 2411.15399. https://arxiv.org/abs/2411.15399 (html: https://arxiv.org/html/2411.15399v1)
- RAG-MCP: Mitigating Prompt Bloat in LLM Tool Selection via Retrieval-Augmented Generation, arXiv 2505.03275. https://arxiv.org/abs/2505.03275 ; secondary overview (5-tool vs 20-tool figures, unverified): https://www.alphaxiv.org/overview/2505.03275v1
- Small Models, Big Tasks (SLM function calling study), arXiv 2504.19277. https://arxiv.org/abs/2504.19277
- schemars (JSON Schema from Rust, serde attribute support, 1.2.2): https://docs.rs/schemars/latest , https://docs.rs/crate/schemars/1.2.2/source/README.md , https://github.com/GREsau/schemars ; licence listed as MIT at https://awesome.ecosyste.ms/projects/github.com%2Fgresau%2Fschemars and docs.rs 0.7.2 (licence file not read directly)
- llama.cpp GBNF and JSON-Schema subset, llama-server `json_schema` / `response_format`: https://raw.githubusercontent.com/ggml-org/llama.cpp/HEAD/grammars/README.md
- MCP tool annotations (readOnlyHint, destructiveHint, idempotentHint, openWorldHint; hints not guarantees; cautious defaults): https://blog.modelcontextprotocol.io/posts/2026-03-16-tool-annotations/ ; https://csharp.sdk.modelcontextprotocol.io/api/ModelContextProtocol.Protocol.ToolAnnotations.html (the spec page modelcontextprotocol.io could not be fetched from this sandbox: DNS refused)
- τ-bench, arXiv 2406.12045 (final-state grading, pass^k, GPT-4o about 61% retail pass^1 and about 25% pass^8): https://arxiv.org/abs/2406.12045 , https://proceedings.iclr.cc/paper_files/paper/2025/hash/1b126cc38b8638e07bef37e7b2bb72bf-Abstract-Conference.html , https://github.com/sierra-research/tau-bench
- AppWorld, arXiv 2407.18901 (state-based unit tests, collateral damage, 750 tasks, 457 APIs): https://arxiv.org/abs/2407.18901 , https://aclanthology.org/2024.acl-long.850
- ToolSandbox, arXiv 2408.04682 (stateful, milestones and minefields): https://arxiv.org/abs/2408.04682 , https://machinelearning.apple.com/research/toolsandbox-stateful-conversational-llm-benchmark
- BFCL v3 multi-turn (state-based checking): https://gorilla.cs.berkeley.edu/blogs/13_bfcl_v3_multi_turn.html , https://gorilla.cs.berkeley.edu/leaderboard.html ; description of state checking in LoopTool arXiv 2511.09148: https://arxiv.org/pdf/2511.09148
- CaMeL, Defeating Prompt Injections by Design, arXiv 2503.18813: https://arxiv.org/abs/2503.18813 ; commentary https://simonwillison.net/2025/Apr/11/camel/
- Design Patterns for Securing LLM Agents against Prompt Injections, arXiv 2506.08837: https://arxiv.org/abs/2506.08837v3 ; commentary https://simonwillison.net/2025/Jun/13/prompt-injection-design-patterns/
- Spotlighting, arXiv 2403.14720: https://arxiv.org/abs/2403.14720v1
- AgentDojo, arXiv 2406.13352: https://arxiv.org/html/2406.13352v1
- OWASP Top 10 for LLM Applications 2025 (LLM01 prompt injection, LLM06 excessive agency), via secondary sources only, because genai.owasp.org was refused by this sandbox's DNS: https://www.hackerone.com/ai/owasp-top-10-llms-2025 , https://trendmicro.com/en_us/what-is/ai/owasp-top-10.html

No licence clauses are quoted verbatim, because the licence files and the OWASP and MCP spec pages could not be
fetched from this sandbox. Every licence, spec or OWASP statement above comes from search summaries and is marked
accordingly.

Codebase (read-only): every `path:line` above, in `/home/user/ultra-note`.

---

## Fact-check

Checked on 2026-12-15 by a separate fact-checker. I tried to refute each claim below against the codebase at
`/home/user/ultra-note` and against primary sources. Nothing in the repository was edited.

**How it was checked**

- Codebase lines were checked against the working tree. The working tree has **uncommitted changes** (`git status`:
  `M crates/emp-store/src/repo/lifeapps.rs`, `M src-tauri/src/commands/finance.rs`, and 15 other files) on top of
  HEAD `b66c83c`. Some line numbers in this report therefore match HEAD but not the working tree, or the reverse.
  Each case is noted below.
- arXiv abstracts came from the Hugging Face papers API (`https://huggingface.co/api/papers/<id>`), because
  `arxiv.org` does not resolve from this sandbox.
- The llama.cpp grammar README and the schemars LICENSE and README were read from `raw.githubusercontent.com`.
- crates.io metadata came from `https://crates.io/api/v1/crates/schemars`.
- Search-snippet-only evidence is labelled as such.

### Verdicts

| # | Claim (from this report) | Verdict | Evidence / correction |
|---|---|---|---|
| 1 | The backend exposes 280 IPC commands (`ALL_COMMANDS`, `mod.rs:44`, groups 45–346), registered in `lib.rs:374–686`. | **Confirmed** | 280 quoted names between `mod.rs:44` and the closing `];` at `:347`, with no duplicates. 280 `commands::…` lines in `lib.rs:374–686`. The doc comment at `mod.rs:43` also says "Keep in sync with `src/backend/contract.ts` (a unit test checks)". |
| 2 | `emp_store::Store` is in-process, Tauri-free and thread-safe, with one writer and four readers. | **Confirmed** | `crates/emp-store/src/lib.rs:7-26` (usage example), `:36` ("Every method is blocking and thread-safe"), `:39-42` ("One writer thread … a pool of 4 read-only connections"). `crates/emp-store/Cargo.toml` has no `tauri` dependency. |
| 3 | Markdown to and from documents already exists: `import::markdown::convert` (`:1146`), `doc::markdown::to_markdown` (`:18`), `normalize` (`doc/schema.rs:270`). | **Confirmed, with a detail** | Signature: `convert(md: &str, opts: MdOptions, r: &mut dyn Resolve) -> Result<MdResult>` (`import/markdown.rs:1146`). The caller must supply a link `Resolve`r. With one, `[[Page]]` wikilinks become page mentions (`:4-5`), which is useful for model output. The input cap is `MAX_MARKDOWN_BYTES` = 32 MiB (`:24`). Raw HTML is kept as literal text (`:12`). |
| 4 | `from_text_order` (`cells.rs:655`) parses plain text into typed cells: "select options by name, case-insensitive, unknown names skipped and reported". | **Corrected** | (a) Matching uses `eq_ignore_ascii_case` (`query/cells.rs:672, 685`), so it is ASCII-only: "ÉTAT" does not match "état". (b) A single select or status with an unknown name makes the **whole value `None`** (`:670-674`), with no error detail. (c) In a multi-select, unknown names are **silently dropped** (`:683-688`). (d) Relation, person, formula and other kinds return `None` (`:723` `_ => return None`). Rating is clamped to 1–10 and progress values above 1 are divided by 100 (`:707-718`). The "reported back" behaviour has to be built in `emp-assist`. |
| 5 | `nlp_dates::parse(input, now)` at `nlp_dates.rs:239`, with an injectable now. | **Confirmed** | `life/nlp_dates.rs:237-241`. `parse` uses `ParseOptions::default()`, which is month/day order (`day_first: false`, `:231-235`). Day-first regions must call `parse_with`. |
| 6 | Query windows are capped at 500 (`engine.rs:15`, `rows.rs:2081`). | **Confirmed** | `query/engine.rs:14-15` `MAX_WINDOW: usize = 500`. `repo/rows.rs:2081-2087` rejects larger windows. The engine pipeline already does "filter → search → sort → group → aggregate → window" (`engine.rs:1-2`), so `summarize_rows` can use engine grouping and aggregates instead of streaming rows. `db_query_all` (`rows.rs:2091-2097`) loads every matching row. |
| 7 | baseRev/CONFLICT on docs (`docs.rs:106/188`) and rows (`rows.rs:1450/1567-1570`) prevents silent overwrites "if they always pass baseRev". | **Confirmed, with corrections** | Docs: `base_rev: i64` is mandatory (`repo/docs.rs:106-111`). It rebases only over Getting Started ticks (`:180-188`). Rows: `RowUpdate.base_rev` is **`Option<Rev>`** (`query/model.rs:790-792`), so a missing base_rev means no check at all. The check runs per row inside one write, so **one stale row fails the whole batch** (`rows.rs:1567-1570`, `return Err`). The tool layer must always set base_rev and handle a batch-level CONFLICT. |
| 8 | The journal inverse for page body edits takes the "version id from `version_checkpoint` taken before the write". | **Refuted** | `version_checkpoint(&self, page_id) -> Result<bool>` returns **whether** a version was written, not an id. It writes only when edits are pending (`repo/docs.rs:287-298`). `version_create` returns `VersionMeta` (`repo/versions.rs:214-221`), but it is a labelled *Manual* version that the user sees in history. Retention caps each target at 500 versions (`versions.rs:26`). The journal needs `version_create` or a new store call that returns an id with an assistant or `PreBulk` reason. `VersionReason` variants are confirmed (`model/version.rs:50-58`). |
| 9 | The TS undo stack is capped at 100 (`undo.ts:33`) with a 6 s toast. | **Confirmed** | `src/stores/undo.ts:33` `UNDO_CAP = 100`. `undoable()` is at `:101`. Toasts with an action last at least 6000 ms (`src/ui/Toast.tsx:50`). |
| 10 | Spreadsheet undo: "`sheet_undo` only if the top undo group = this change set's group id". | **Corrected (no API for it)** | `UndoGroup.key` is a **private** field (`emp-sheets/src/workbook/ops.rs:155-160`). `UndoStack` exposes only `undo_len`, `redo_len` and `labels` (`:168-180`). `sheet_undo(workbook_id)` takes no group (`emp-store/src/repo/workbooks.rs:993`). Pushes that share a key **merge** into the top group (`ops.rs:181-187`), and the stack keeps 200 groups (`emp-sheets/src/limits.rs:38`). A new emp-sheets accessor, such as `top_key()`, is required, or the plan must fall back to workbook versions. |
| 11 | Lock path: `session()` returns LOCKED (`state.rs:462`), `lock_now` (`:657`), `drop_volatile_state` (`:705`), `Store::lock` (`vault.rs:1413`), grace periods 1.5 s and 2 s (`state.rs:32-34`). | **Confirmed** | All lines match. `Store::lock` sets `session.cancel` and wipes `tmp/` (`vault.rs:1413-1437`). Two things the report does not mention: `lock_now` also **reloads the webview** to `/#/lock` (`state.rs:700`, `reload_webview` `:719-727`), which wipes the TS undo stack and UI state. Auto-lock is evaluated **only for encrypted vaults** (`check_auto_lock` returns early when `!is_encrypted`, `state.rs:740`). |
| 12 | Log redaction matches field names only (`logging.rs:29`), and `hash_for_log` is at `:38`. | **Confirmed** | `logging.rs:3-5`, verbatim: "A redaction formatter drops every field whose name contains `token`, `secret`, `password` or `key`. Callers must still never log record content, titles, queries, file names or URLs with query strings — hash them instead". `is_redacted_field` `:28-33`, `hash_for_log` `:36-40` (first 6 bytes of SHA-256). |
| 13 | Money tools can call the headless `txn_create(&Store, req)` (`finance.rs:7201`). `test_support` at `:7955` seeds Money. | **Confirmed, with corrections** | Working tree `:7201`, HEAD `:7194`. `TxnCreateReq` requires `instance_id`, `date` (validated `ymd`), `payee`, `amount` and `account_id` (`:7159-7170`). Its fields are **private** to the `finance` module, so `src-tauri/src/assistant` must build it through serde or ask for `pub(crate)`. `test_support` is `#[cfg(test)] pub(crate)` and `temp_store()` creates **an unencrypted vault only** (`:7955-7985`). Money scenarios in "both encryption modes" therefore need a new helper. |
| 14 | `tests/common/mod.rs` helpers (`T0`, `ManualClock`, `env(encrypted)`, `reopen`, `raw_payload`, `contains`) can drive the eval and training harness. | **Confirmed, but not reusable as-is** | Lines match (`:12, 14-21, 23-72, 85-105, 130-147`). This is a private integration-test module of emp-store, so **another crate cannot import it**. Copy it into `emp-assist` (dev-only), or expose it behind a test-support feature. `KdfParams::INSECURE_TEST` needs `emp-crypto` feature `insecure-test-kdf`, dev-deps only (`emp-crypto/src/kdf.rs:57-60`). |
| 15 | Real dry runs: `lifeapp_preview` (`lifeapps.rs:1813`), install `:1837`, tune-up preview `:2122`, apply `:2232`, uninstall `:2609`. | **Confirmed at HEAD; drifted in the working tree** | `git show HEAD:…/lifeapps.rs` has exactly these lines. In the working tree they are now `:1846/1870/2155/2265/2642` (+33), because of an uncommitted edit made at 03:34 today. `lifeapp_preview` is "pure: nothing is written" (working tree `:1845`). Cite by function name or pin to commit `b66c83c`. |
| 16 | Sensitivity is "high" for money-hq, portfolio and tax-organizer (`lifeapps/manifest.rs:61, 89`). | **Confirmed, wrong citation** | `manifest.rs:61-68` defines the `Sensitivity` enum and `:89` the field. The values themselves are in `crates/emp-store/lifeapps/{money-hq,portfolio,tax-organizer}.json`, the only manifests with `"sensitivity": "high"`. Its existing meaning is narrower: "`high` triggers the encryption prompt on unencrypted vaults" (`manifest.rs:61`). The same three ids appear as `FINANCE_HUBS` (`repo/lifeapps.rs:288`). |
| 17 | Navigation is frontend-only hash routing. New events are needed. | **Confirmed** | `src/app/router.ts:13` `AppRoute = Route \| { t: 'calendar' }`, `:126` `navigate()`. `src-tauri/src/events.rs:13-49` has no assistant events. The palette ids used by the `ui` tool all exist (`src/app/commands.ts:283-490`). |
| 18 | "There is no web clipper in v1 (`docs/BRAINSTORM.md:256` lists it as P2)." | **Corrected** | `BRAINSTORM.md:256`, verbatim: "\| Web clipper extension \| P2 via native messaging; P1 paste-URL "Clip article" \|". A **P1** URL clipper is planned, which is a future injection surface. Line 252 of the same table says "\| Notion AI \| P1 optional local LLM or BYOK, off by default \|". SPEC §1.2 lists "AI" as out of scope for v1.0 (`docs/SPEC.md:148`). |
| 19 | schemars 1.x follows serde `rename_all` and `deny_unknown_fields`. The current version is 1.2.2. MIT (third-party index). | **Corrected (version), confirmed (rest)** | crates.io: `max_version` **1.2.3** (published 2026-10-12, licence "MIT", rust-version 1.74). LICENSE begins, verbatim: "MIT License / Copyright (c) 2019 Graham Esau / Permission is hereby granted, free of charge, to any person obtaining a copy…". README: "Schemars will check for any `#[serde(...)]` attributes on types that derive `JsonSchema`, and adjust the generated schema accordingly", with an example using `rename_all = "camelCase", deny_unknown_fields`. Also, `Cargo.lock` **already contains schemars 1.2.3** (via `serde_with`) and 0.8.22 (via `tauri-utils`/`tauri-build`), so "not yet a dependency" holds only for direct dependencies. |
| 20 | llama.cpp converts a subset of JSON Schema. `prefixItems` is broken, `uniqueItems` is unsupported, unsupported keywords are silently ignored, and llama-server takes `json_schema` / `response_format`. | **Confirmed** | `grammars/README.md` (HEAD), verbatim: "Unsupported features are skipped silently"; "prefixItems is broken (but items works)"; `uniqueItems` is in the "unlikely to be implemented" list; "For any completion endpoints, passed as the `json_schema` body field"; "/chat/completions … inside the `response_format` body field". See the missed-items section for further limits that matter. |
| 21 | Less is More (2411.15399): up to 70% less execution time and up to 40% less power. | **Confirmed** | Abstract: "execution time reduced by up to 70% and power consumption by up to 40%". Caveat: it is a "fine-tuning-free" dynamic tool-selection scheme measured with "state-of-the-art LLMs on edge hardware", not with a fine-tuned 1–3B model. |
| 22 | RAG-MCP (2505.03275): 43.13% vs 13.62% tool selection, more than 50% fewer prompt tokens. | **Confirmed** | Abstract: "cuts prompt tokens (e.g., by over 50%) and more than triples tool selection accuracy (43.13% vs 13.62% baseline)". This was an MCP stress test with far more tools than 37, so the size of the effect will not carry over directly. |
| 23 | τ-bench: final-state grading, pass^k. GPT-4o about 61% pass^1 and about 25% pass^8 on retail. | **Confirmed, with a small correction** | Abstract: "compares the database state at the end of a conversation with the annotated goal state … (pass^8 <25% in retail)". README retail table: TC (gpt-4o) pass^1 **0.604**, pass^4 0.383. The repo README now warns: "The tasks in this repo are not updated … Please use τ³-bench". |
| 24 | AppWorld (2407.18901): 750 tasks, 457 APIs, state-based unit tests with collateral-damage checks, about 8 tests per task on average and 22 at most. | **Confirmed** (the 8/22 figures from a search snippet only) | Abstract: "9 day-to-day apps operable via 457 APIs", "750 natural, diverse, and challenging autonomous agent tasks", "state-based unit tests … checking for unexpected changes, i.e., collateral damage". The 8-average and 22-maximum figures come from a web-search summary of the ACL paper and were not fetched directly. |
| 25 | Spotlighting (2403.14720): attack success falls from above 50% to below 2% on GPT models. | **Confirmed** | Abstract: "Using GPT-family models, we find that spotlighting reduces the attack success rate from greater than 50% to below 2% … with minimal impact on task efficacy." |
| 26 | AgentDojo (2406.13352): attacks succeed against the best agents in under 25% of cases, 8% with a detector. | **Confirmed, from a search snippet of the v1 abstract** | The current abstract (HF API) gives "97 realistic tasks … 629 security test cases" but drops the percentages. A web-search summary of the v1 wording reports "<25%" and "8%" with a secondary detector. This is frontier-model data, as the report says. |
| 27 | MCP tool annotations are hints, not guarantees, with cautious defaults (blog 2026-03-16). | **Confirmed** | The blog post exists ("Tool Annotations as Risk Vocabulary"). Defaults: `readOnlyHint` false, `destructiveHint` true, `idempotentHint` false, `openWorldHint` true. Quote: "annotations are not guaranteed to faithfully describe tool behavior". |
| 28 | Prefill arithmetic at an assumed 100–400 tok/s: 5,000 tokens take 50 s or 12.5 s, and 1,200 tokens take 12 s or 3 s. | **Arithmetic confirmed; the rate assumption is optimistic for the worst-case device** | 5000/100 = 50 s, 5000/400 = 12.5 s, 1200/100 = 12 s, 1200/400 = 3 s. Token counts also check out: 37×120 = 4,440, 37×160 = 5,920, 37×30 = 1,110, 37×40 = 1,480. The sibling reports (`rust-inference.md:27`, `long-context.md:31`) estimate **45–90 tok/s** for a 2B Q4 on the 4-core x86 laptop. That estimate is scaled from a 7B point, pp512 = 13.40 t/s on an i7-8550U, which itself is **unverified** (search snippet only). At 45–90 tok/s, a cold 1,200-token prefix takes 13–27 s and a 5,000-token one takes 56–111 s. Caching or persisting the prefix state is therefore mandatory, not optional. |
| 29 | Tool budget: "about 20 core", plus packs of Spreadsheet 3, Apps 4, Money 2 and Recovery 3. | **Corrected (internal inconsistency)** | The tables in §2.2 give core = tools 1–21 plus 34–37 = **25**, Spreadsheet **4** (22–25), Apps **5** (26–30) and Money **3** (31–33). The total of 37 is correct. |
| 30 | Prompt and slot caching makes later turns pay only for new tokens [unverified for the runtime]. | **Partly refuted for hybrid bases** | In llama.cpp's recurrent memory (vendored in `llama-cpp-sys-2` 0.1.161, `src/llama-memory-recurrent.cpp:189-215`), a partial `seq_rm` rolls back only within `n_rs_seq` snapshots ("models like Mamba or RWKV can't have a state partially erased"). For hybrid or recurrent bases (Gated-DeltaNet, conv or Mamba hybrids), the fixed-prefix state must be snapshotted and restored with `llama_state_seq_*` (`llama.h:912, 920`), not by trimming KV. That prefix holds no user data, so its state file can live on disk and survive locks. |

### What the report missed or got wrong

1. **The "Lock page" flag is not enforced in Rust.** `PageFlags.locked` (`crates/emp-store/src/model/page.rs:19`) is only
   honoured by the editor (`src/features/editor/PageView.tsx:130` `readOnly = !!meta?.flags.locked || …`). No check
   exists in `repo/docs.rs`, `pages.rs` or `rows.rs`. `edit_page`, `update_page`, `trash` and similar tools must refuse
   locked and trashed pages in `emp-assist`. Otherwise the assistant can edit a page the user has locked.
2. **SPEC already contains an AI clause.** `docs/SPEC.md:1398` (the `secret` cell type), verbatim: "Excluded from search,
   export, previews and AI". `query_rows`, `read_page` and `summarize_rows` must drop secret columns, not just mask them.
3. **AI is out of scope for v1.0 in SPEC** (`docs/SPEC.md:148`), and BRAINSTORM scopes it as "P1 optional local LLM or
   BYOK, off by default" (`BRAINSTORM.md:252`). The assistant needs a SPEC amendment. "Off by default" matches the
   owner's "not AI-centred" requirement.
4. **High-sensitivity gating must cover the generic database tools, not only search.** Money, Investments and Taxes data
   are ordinary emp-store databases, so `describe_database`, `query_rows`, `summarize_rows`, `add_rows` and
   `update_rows` can reach them. Generic `add_rows` into a ledger would also bypass the finance glue in `txn_create`
   (payee-row creation, `finance.rs:7179-7200`). Resolve each database to its life-app instance (instance `key_map`)
   and block or redirect it.
5. **llama.cpp schema limits beyond those listed** (`grammars/README.md`):
   - "Can't mix `properties` w/ `anyOf` / `oneOf` in the same type".
   - "Nested `$ref`s are broken".
   - `minimum` and `maximum` are supported "only for `"type": "integer"`".
   - `additionalProperties` defaults to `false`.
   - For tool calling, schemas "are injected into the prompt", so the compact-signature plan requires custom prompt
     rendering instead of the chat template's native tools path.

   schemars' default output uses `$defs`/`$ref` and `anyOf: [{$ref}, {type: null}]` for `Option<T>` (README example).
   It emits `oneOf`/`anyOf` for enums. The CI schema check should therefore inline subschemas and reject mixed
   `properties` with `anyOf`/`oneOf`.
6. **Getting model weights onto the machine is not covered.** NetGuard's `ConnectorId` allowlist
   (`crates/emp-integrations/src/netguard/connectors.rs:12-31`) has no connector for model downloads, and the updater is
   P1. Either the installer bundles the weights or a new connector is added. Neither is in the cross-team list.
7. **The sidecar is new packaging work.** `src-tauri/tauri.conf.json` has no `externalBin`, and no shell plugin is in
   `src-tauri/Cargo.toml:22-29`. A sidecar inference process (the report's preferred lock hygiene) adds bundling and
   code signing per OS. CLAUDE.md's `#![forbid(unsafe_code)]` rule also means FFI must sit behind a safe wrapper crate.
8. **The three-place rule names `contract.ts` as well.** `ULTRANOTE-1.0.md:24-26` says "`src/backend/types.ts` +
   `contract.ts`, the mock handler, and the Rust DTO/command", and `mod.rs:43` says a unit test checks `contract.ts`.
   §3.1 and §7 omit `contract.ts`.
9. **Line numbers are drifting** because of the uncommitted work in progress. Citations should name functions or pin
   commit `b66c83c`.
10. **The editor keeps its own history.** SPEC §7.8 (`docs/SPEC.md:1338-1339`) keeps per-editor ProseMirror histories in
    an LRU of 8 pages. Assistant writes outside the editor are not in that history, which strengthens the open question
    on routing edits through TipTap.

### Fact-check sources

- Codebase (read-only): every path:line above in `/home/user/ultra-note`, working tree plus `git show HEAD:` at
  `b66c83c`.
- Hugging Face papers API (abstracts): https://huggingface.co/api/papers/2411.15399 ,
  https://huggingface.co/api/papers/2505.03275 , https://huggingface.co/api/papers/2406.12045 ,
  https://huggingface.co/api/papers/2407.18901 , https://huggingface.co/api/papers/2406.13352 ,
  https://huggingface.co/api/papers/2408.04682 , https://huggingface.co/api/papers/2403.14720 ,
  https://huggingface.co/api/papers/2503.18813 , https://huggingface.co/api/papers/2506.08837
- τ-bench README (retail and airline tables, deprecation notice):
  https://raw.githubusercontent.com/sierra-research/tau-bench/main/README.md (copy saved by a sibling researcher in
  `eval_dl/tau_readme.md`, lines 15-31)
- llama.cpp JSON-Schema → GBNF limits: https://raw.githubusercontent.com/ggml-org/llama.cpp/HEAD/grammars/README.md
  (lines 145-221)
- llama.cpp recurrent memory: vendored `llama-cpp-sys-2` 0.1.161 sources saved in `fc_dl/crate_sys/…` and
  `fc_lc/llama.h` by sibling researchers
- schemars: https://crates.io/api/v1/crates/schemars , https://raw.githubusercontent.com/GREsau/schemars/master/LICENSE ,
  https://raw.githubusercontent.com/GREsau/schemars/master/README.md
- MCP tool annotations blog: https://blog.modelcontextprotocol.io/posts/2026-03-16-tool-annotations/
- AgentDojo v1 figures and AppWorld 8/22 tests (search snippets only): https://arxiv.org/html/2406.13352v1 ,
  https://aclanthology.org/2024.acl-long.850
- CPU prefill estimate: sibling reports `rust-inference.md` §6.3–6.4 and `long-context.md` §2.2 (which mark the
  i7-8550U data point as unverified)
