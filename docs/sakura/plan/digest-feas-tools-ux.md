# Digest: tool surface and UX (feasibility track)

## Inputs and conventions

**Sources, both read in full:**
- `research/tool-surface.md` (712 lines). Cited as **T:line**.
- `research/ux.md` (1,225 lines). Cited as **U:line**.

**Fact-check references:** a verdict from a file's Fact-check section is cited as **T-FC#n** or **U-FC#n**. An item from its "missed or wrong" list is cited as **T-FCm#n** or **U-FCm#n**.

**Precedence:** neither file has a Gap-fill section, so each Fact-check overrides its body.

**Chat:** `ux.md` assumed a chat tab in the right panel (U:25-33, U:218-316). The owner has since rejected chat. §3.0 lists which of its parts survive.

**Editor's checks (2026-12-15, read-only):**
- HEAD is `b66c83c`; `git status` lists 40 uncommitted entries.
- These citations were re-read and match:
  - `SPEC.md:148, 1398`
  - `lifeapps.rs:288, 1846, 1870, 2155, 2265, 2642`
  - `finance.rs:7201`, `page.rs:19`, `PageView.tsx:130`
  - `RightPanel.tsx:39`, `Topbar.tsx:89`, `CommandPalette.tsx:1279`
  - `undo.ts:33`, `version.rs:50-58`
  - `state.rs:32, 34, 657, 705, 719, 730`
  - `ULTRANOTE-1.0.md:24-26`
  - `BRAINSTORM.md:239, 252, 395, 403`
- `ALL_COMMANDS` was re-counted: 280.

**Status codes:** C confirmed; Cor corrected (the corrected value is the one shown); U unverified; R refuted.

---

## 1. Bottom line

1. **The tool layer can be pure Rust, with no Tauri dependency.**
   - `emp_store::Store` runs in-process and is blocking and thread-safe, with 1 writer and 4 readers (T-FC#2).
   - A new crate, `crates/emp-assist` (`#![forbid(unsafe_code)]`), can call it directly.
   - The same code then serves the app, headless evals and training-data generation (T:246-251, T:447-497).
2. **Rust already has the converters, so the model never writes TipTap JSON, ids or typed cell enums.**
   - Existing converters: Markdown to and from documents, text to cells, natural-language dates, and windowed queries (T:19-28).
   - Two of them need wrappers:
     - The cell parser folds case in ASCII only. An unknown single-select option nulls the whole value, and unknown multi-select names are dropped silently. Relation, person and formula values come back empty (T-FC#4).
     - The date parser defaults to month-first (T-FC#5).
3. **The 280 IPC commands must not become tools.**
   - The research proposes 37 task-shaped tools: core 25, spreadsheet 4, apps 5, money 3 (T-FC#29).
   - Without chat, the right unit is a **per-surface allowlist** of 1-12 tools.
   - Only one surface stays multi-step: a change-set request from the palette.
4. **Safe writes need Rust pieces that do not exist yet:**
   - a per-invocation journal of inverse operations, checked against revisions;
   - `base_rev` always set;
   - a version call that returns an id (`version_checkpoint` returns a bool; T-FC#8);
   - an accessor for the spreadsheet undo-group key, which is private (T-FC#10);
   - Rust enforcement of the page `locked` flag, which today only the editor honours (T-FCm#1).
5. **"Preview, Confirm, one Undo" becomes the core interaction.**
   - The preview is rendered from the validated plan, and Confirm runs that plan id (U:34-37, U:439-457).
   - `ux.md` assumes one store transaction per plan (U:444). `Store` has none, and `tool-surface.md` advises against adding one (T:313-315). See C1 and O8.
6. **The model never types a number the user sees.**
   - Figures are rendered from tool results with `Amount` and tabular numerals (U:38-40).
   - "How this was worked out" is rendered from the tool trace, because fabricated explanations still persuade (U-FC#19).
7. **The latency budgets are optimistic, and their inputs are estimates.**
   - With one tool round trip, first answer tokens arrive after **5.7-9.7 s** on the worst-case laptop and **1.6-1.9 s** on an M1 (U-FC#16).
   - That assumes 45-90 tok/s prefill. The runtime track now estimates 31-63.
   - A saved prefix state and Rust-side aggregation are therefore mandatory.
8. **Lock must clear everything.**
   - Hook `drop_volatile_state` (`state.rs:705`).
   - Kill a sidecar inference process, because llama.cpp does not document zeroing KV memory (T:426-429).
   - Never log arguments: redaction matches field names only (T-FC#12).
   - Lock reloads the webview, which wipes the TS undo stack (T-FC#11).
9. **Prompt injection is contained by limiting the tools, not by trusting the model.**
   - No egress, purge, vault, secret, export or import tools (T:213-224).
   - Secret cells are dropped (`SPEC.md:1398`).
   - Money, Investments and Taxes are gated at the database level (T-FCm#4).
   - A taint bit forces Confirm on writes.
   - No per-page "imported" flag exists yet (T:536-538).
10. **Several `ux.md` choices failed its own fact-check:**
    - Ctrl/⌘J clashes with the palette (cmdk) and with WebView2's Downloads accelerator (U-FC#3).
    - The right panel is absent on Home and other routes (U-FC#4).
    - Its motion timing was wrong (U-FC#2).
    - ARIA23 says the opposite of what it was cited for (U-FC#21).
    - The "< 8 GB" gate misjudges 8 GB machines (U-FCm#1).
    - An assistant version reason would leak AI authorship in plaintext (U-FC#10).
11. **Absent from 1.0, behind a build flag (U:916-922).**
    - SPEC puts AI out of scope for v1.0 (`SPEC.md:148`).
    - BRAINSTORM says "P1, off by default" and "Proposals only, never auto-apply" (`:239, 252`).
    - **No 1.0 groundwork is required.** Every cross-team item needs owner approval.
12. **The UX copy and budgets assume a 2B model:** a 1.3 GB download and about 1.95 GB resident.
    - The models track defaults to a 4B; the runtime track splits tiers by hardware.
    - Size, memory and speed strings must vary by tier (X1).

---

## 2. Key facts and numbers

### 2.1 Codebase facts (other tracks depend on these)

| # | Fact | Value | Source | Status |
|---|---|---|---|---|
| K1 | IPC allowlist | 280 commands in `ALL_COMMANDS` (`commands/mod.rs:44-347`), registered in `lib.rs:374-686`. A test keeps `contract.ts` in sync (`:43`). | T-FC#1 | C |
| K2 | Store | Blocking and thread-safe, 1 writer plus 4 readers. No `tauri` dependency. | `emp-store/src/lib.rs:7-42` | C |
| K3 | Markdown to document | `convert(md, MdOptions, &mut dyn Resolve)` (`import/markdown.rs:1146`). Needs a link resolver: `[[Page]]` becomes a mention. 32 MiB cap. Raw HTML stays as text. | T-FC#3 | C |
| K4 | Document to Markdown | `doc/markdown.rs:18`. `normalize` (`doc/schema.rs:270`) is the security boundary. | T:20, T:108 | C |
| K5 | Text to cell | `query/cells.rs:655`. ASCII-only case folding (`:672, 685`). Unknown single-select gives `None` (`:670-674`); unknown multi-select names are dropped (`:683-688`); relation, person and formula give `None` (`:723`). Rating clamped to 1-10; progress above 1 is divided by 100. | T-FC#4 | Cor |
| K6 | Dates | `nlp_dates::parse(input, now)` (`life/nlp_dates.rs:237-241`), month-first by default. Day-first regions need `parse_with`. | T-FC#5 | C |
| K7 | Query engine | `MAX_WINDOW` 500 (`engine.rs:14-15`). Stages: filter, search, sort, group, aggregate, window. `db_query_all` loads every match (`rows.rs:2091-2097`). | T-FC#6 | C |
| K8 | Revisions | Docs: `base_rev: i64` is required, CONFLICT at `docs.rs:188`. Rows: `RowUpdate.base_rev` is an `Option` (`model.rs:790-792`), so omitting it means no check. One stale row fails the batch (`rows.rs:1567-1570`). | T-FC#7 | Cor |
| K9 | Versions | `version_checkpoint` returns `bool` (`docs.rs:287-298`). `version_create` returns `VersionMeta` labelled Manual (`versions.rs:214-221`). 500 kept per target. Auto-version at 64 characters or every 10 min (`docs.rs:27, 29`). | T-FC#8 | R → Cor |
| K10 | `VersionReason` | Seven values: Auto, Manual, PreRestore, PreImport, PreBulk, PreMigration, PreLifeapp (`version.rs:50-58`). Stored as **plaintext metadata on disk** even when encrypted (`SPEC.md:2068-2076`). | U-FC#10 | C |
| K11 | Sheet undo | `UndoGroup.key` is private (`ops.rs:155-160`). Same-key groups merge. Cap of 200 groups (`limits.rs:38`). `sheet_undo` takes no group (`workbooks.rs:993`). | T-FC#10 | Cor |
| K12 | App undo | TypeScript only. `UNDO_CAP` 100 (`undo.ts:33`), `undoable()` at `:101`. Action toasts last ≥ 6,000 ms (`Toast.tsx:50`; `SPEC.md:837`). | T-FC#9 | C |
| K13 | Lock | LOCKED at `state.rs:462`. `lock_now` at `:657`. Grace periods 1.5 s and 2 s (`:32, 34`). `drop_volatile_state` at `:705`. `Store::lock` cancels the session and wipes `tmp/` (`vault.rs:1413-1437`). **Reloads the webview** (`state.rs:700, 719`). Auto-lock only for encrypted vaults (`:730`). `'blur'` is a lock reason (`SPEC.md:3289`). | T-FC#11; U-FC#8 | C |
| K14 | Logging | Redacts only fields whose *names* contain token, secret, password or key (`logging.rs:28-33`). Never log content, titles or queries (`:3-5`). `hash_for_log` uses the first 6 bytes of SHA-256. | T-FC#12 | C |
| K15 | Finance headless | `pub fn txn_create(&Store, &TxnCreateReq)` (`finance.rs:7201`; `:7194` at HEAD). The request's fields are private. `test_support` is unencrypted only (`:7955-7985`). | T-FC#13 | Cor |
| K16 | Test helpers | `emp-store/tests/common/mod.rs` is private and cannot be imported by another crate. `INSECURE_TEST` needs the dev-only `insecure-test-kdf` feature. | T-FC#14 | Cor |
| K17 | Dry runs | `lifeapp_preview` is "pure: nothing is written". Working-tree `lifeapps.rs`: preview :1846, install :1870, tune-up preview :2155, tune-up apply :2265, uninstall :2642. These are HEAD + 33; cite function names. | T-FC#15 | C, drifting |
| K18 | High sensitivity | Set in `lifeapps/{money-hq,portfolio,tax-organizer}.json`. `FINANCE_HUBS` at `lifeapps.rs:288`. Today it only triggers the "encrypt first" prompt. | T-FC#16 | Cor |
| K19 | Locked pages | `PageFlags.locked` (`page.rs:19`) is checked only by the editor (`PageView.tsx:130`). | T-FCm#1 | C |
| K20 | Excluded from AI | Secret cells: "Excluded from search, export, previews and AI" (`SPEC.md:1398`). Locked pages: "excluded from search/AI until unlocked" (`BRAINSTORM.md:395`). | T-FCm#2 | C |
| K21 | AI scope | Out of scope for v1.0 (`SPEC.md:148`). "P1, off by default \| Proposals only, never auto-apply" (`BRAINSTORM.md:239`). App-setup copilot: "diff preview, never auto-apply" (`:403`). | T-FC#18 | C |
| K22 | Clipper | A P1 paste-URL "Clip article" (`BRAINSTORM.md:256`). A future injection surface. | T-FC#18 | Cor |
| K23 | Routing | TypeScript only (`router.ts:13, 126`). Rust has no `Route` type and no assistant events (`events.rs:13-49`). | T-FC#17 | C |
| K24 | Right panel | Width 280-480, default 320 (`RightPanel.tsx:52`). Shown **only** on page, db, sheet and app routes (`:39`; `Topbar.tsx:89`). Animates with `glide`, 140 ms in and 120 ms out. | U-FC#1, #2, #4 | Cor |
| K25 | Ctrl+J | `CommandPalette.tsx:1279` and cmdk's vim bindings use Ctrl+J. WebView2 maps Ctrl+J to Downloads. wry 0.57.4 enables browser accelerators by default, and Tauri 2.12.7 cannot turn them off. | U-FC#3 | Cor |
| K26 | Settings | Five sections plus an About foot link (`meta.ts:24-30`). The brief defines General as name, region, currency and start page (`:122-123`). | U-FC#5 | C |
| K27 | Motion register | keyboardOverlay 0/80, menuOpen 120/80, sectionExpand 160/160, rowInsert 160/0, dialog 180/100, toast 200/100, sheet 200/140, confirmation 180/180, blockFlash 0/240 (`register.ts:76-118`). Signature moments: vaultUnlock, lifeAppBuild, reconcileSuccess (`:155`). | U-FC#6 | C |
| K28 | Design rules | Copy guard in `copy-rules.ts`. "No Sparkles anywhere" (`DESIGN.md:365`). One ink key per view. A `destructive` button exists (`:179`). The spinner keeps spinning under reduced motion. | U-FC#24-25 | C |
| K29 | Three-place rule | A contract change touches `types.ts` + `contract.ts`, the mock, and the Rust DTO together (`ULTRANOTE-1.0.md:24-26`). | T-FCm#8 | C |
| K30 | Packaging | No `externalBin` and no shell plugin. `sysinfo` is not a dependency. schemars 1.2.3 is already a transitive dependency. | T-FCm#7; T-FC#19 | C |
| K31 | NetGuard | No connector for model downloads (`connectors.rs:12-31`). The updater is P1. | T-FCm#6 | C |
| K32 | Editor | Save conflicts offer "Keep mine / Take theirs" (`SPEC.md:1327-1349`). Undo history is an LRU of 8 pages (`:1338-1339`). | T-FCm#10 | C |
| K33 | Limits | `validate.rs`: MAX_TITLE 1024, MAX_QUERY 512, MAX_FORMULA 8192, MAX_LIST 1000, MAX_MONEY_SCALE 8. `MAX_BATCH` 1000 (`rows.rs:50`). `MAX_DOC_BYTES` 32 MiB (`docs.rs:23`). | T:260-264 | U |

### 2.2 Model size, memory and speed

| Fact | Value | Source | Status |
|---|---|---|---|
| Qwen3.5-2B KV and state | 24 layers, 6 with full attention, 2 KV heads, head_dim 256. **12,288 B/token**, so 0.40 GB at 32k. Plus 18.9 MB DeltaNet state and 1.3 MB conv state. | HF config; U-FC#12 | C |
| 2B weights | Q4_K_M **1,280,835,840 B**. Q4_0 1,214,873,856 B. | HF unsloth tree | Cor (the body's 1.21 GB is Q4_0) |
| 2B total at 32k | About **1.95 GB** | U-FC#12 | Cor |
| 2B modes | Non-thinking by default. Thinking mode is "more prone to entering thinking loops" (README `:585, 893`). | U-FC#12 | C |
| Llama-3.2-3B Q4_K_M | 2,019,377,696 B. 114,688 B/token KV, so 0.94 GB at 8k. | U-FC#11 | C |
| Qwen3-4B / LFM2-1.2B Q4_K_M | 2,497,280,256 / 730,893,248 B | U-FC#13 | C |
| Saved prefix (2B) | About 42 MiB. Reload about 1 s. | U:869-873 | U |
| 3B decode, Intel N150 CPU | **9.06 tok/s** (an earlier run gave 8.04). No prefill figure. | geerlingguy/ai-benchmarks#12 | C |
| 3B decode, Ryzen AI 5 340 | 23.81 tok/s | Geerling README | U |
| LLaMA-2 7B Q4_0 on M1 (Metal) | Prompt PP512 107.81-117.96; generation TG128 14.15-14.19. M4 PP 221.29. | llama.cpp discussion #4167 | C |
| 2B, worst-case laptop | Prefill 45-90 t/s (runtime digest: **31-63**). Decode 12-17 t/s. | `rust-inference.md` §6.3 | U (extrapolated from a single i7-8550U figure) |
| 2B, M1 | Prefill 400-500 t/s. Decode 30-40 t/s. | sibling estimate | U |
| Cold 2,000-token prefix, worst case | 22-44 s | U:869 | C (arithmetic) |
| 300-token turn, no tool | 3.3-6.7 s. A p90 of 5 s needs at least 60 t/s. | U-FC#16 | Cor |
| One tool round trip | **5.7-9.7 s** worst case. **1.6-1.9 s** on M1. | U-FC#16 | Cor |
| 32k prompt, worst case | 7.7-15.5 min | U-FC#17 | Cor |
| 37 tool schemas in the prompt | Full JSON 4.4k-5.9k tokens. Compact signatures 1.1k-1.5k, or about 0.7k for 20 tools. | T:230-232 | C |
| Reading speed | 238 wpm, about 5.2 tok/s. Decode at ≥ 8 t/s outpaces reading. | Brysbaert 2019; U-FC#26 | C (excerpt) |
| Separate SHA-256 pass | The body's "1-3 s" is unverified. At about 250 MB/s, eMMC needs more than 5 s. | U-FCm#10 | Cor |

### 2.3 External research facts

| Fact | Value | Source | Status |
|---|---|---|---|
| Less is More | Run-time tool subsets cut execution time by up to 70% and power by up to 40%. Tested on large models without fine-tuning. | arXiv 2411.15399 | C |
| RAG-MCP | Tool selection 43.13% against a 13.62% baseline; prompt tokens down by more than 50%. Tested with far more than 37 tools. | arXiv 2505.03275 | C |
| "85% with 5 tools, 45% with 20" | Secondary summary only | T:94-95 | U; do not cite |
| τ-bench | Grades the final state and reports pass^k. GPT-4o on retail: pass^1 **0.604**, pass^4 0.383, pass^8 below 25%. The repo now points to τ³-bench. | arXiv 2406.12045; T-FC#23 | Cor |
| AppWorld | 457 APIs, 750 tasks, collateral-damage tests. "8 tests per task" is from a snippet. | arXiv 2407.18901 | C / U |
| Spotlighting | Attack success falls from over 50% to under 2% on GPT models. Weaker against adaptive attacks. | arXiv 2403.14720 | C |
| AgentDojo | 97 tasks and 629 security cases. "Under 25% attack success, 8% with a detector" is a snippet figure for frontier models. | arXiv 2406.13352 | C / U |
| CaMeL; design-patterns paper | A privileged/quarantined model split is too heavy for 1-3B. Plan-then-execute plus a taint check is affordable. | arXiv 2503.18813, 2506.08837 | cited |
| MCP annotations | Hints, not guarantees. Defaults: readOnly false, destructive true, openWorld true. | MCP blog 2026-03-16 | C |
| llama.cpp JSON Schema to GBNF | Unsupported keywords are "skipped silently". `prefixItems` is broken, `properties` cannot be mixed with `anyOf`/`oneOf`, nested `$ref` is broken, and min/max work only on integers. | `grammars/README.md`; T-FCm#5 | C |
| schemars | Version 1.2.3, MIT. Honours serde `rename_all` and `deny_unknown_fields`. Emits `$ref` and `anyOf` for `Option`. | crates.io; T-FC#19 | Cor |
| Hybrid-model cache | Recurrent state cannot be partly erased (`llama-memory-recurrent.cpp:189-215`). Snapshot it with `llama_state_seq_*` (`llama.h:912, 920`). | T-FC#30 | C |
| Apple HIG, Generative AI (2026-06-08) | Confirm significant actions. Put Undo and Retry near the output. Use specific progress text. Work well with AI off. "Clearly identify when and where you use AI." | HIG JSON | C |
| MSR reliance synthesis (2024) | Verification explanations "reduce, but not fully eliminate" over-reliance. Doing everything "can backfire". Fabricated explanations still convince (Si 2023). | MSR PDF; U-FC#19 | C |
| ARIA23; WCAG 2.2.2 | `role="log"` is a polite live region intended for chat. 2.2.2 probably does not cover streaming the user started. | w3c/wcag; U-FC#21 | R (body) / Cor |
| EU AI Act Art. 50 | Applies from 2026-08-02. 50(5): disclose at the first interaction. 50(2) marking: the grace period to 2026-12-02 covers only systems already on the market. | excerpts; U-FCm#9 | C (excerpts) |

---

## 3. Recommendations as concrete design decisions

### 3.0 What survives from `ux.md`

| `ux.md` element | Verdict |
|---|---|
| Chat tab, composer, turns and history, paste chip, "@ Add a page", next-message context chip (U:218-316) | **Obsolete.** There is no conversation. Each invocation's state lives in RAM and is dropped when its surface closes or the vault locks. |
| Ctrl/⌘J toggle (U:27, U:230-235) | **Obsolete.** It also conflicts with existing keys (K25). Add no new global chord. |
| Chat streaming accessibility, per-route example prompts, the model's self-introduction (U:184-194, U:478-486, U:719) | **Obsolete.** Keep two rules: announce state through a polite `role="status"`, and never move focus. Identity moves to D33. |
| Action card: preview, Confirm, one Undo, "the preview is the plan", replaced rather than edited (U:379-458) | **Keep. This is the core pattern.** |
| Inline review of a selection, shown as decoration until Keep (U:360-375); formula-bar proposal (U:329); database and sheet context menus (U:328) | **Keep.** |
| Palette row (U:325, U:340-358) | **Keep as a "do" request** that opens a change-set card. It never outranks a real match. |
| Tiers and the out-of-reach list (U:381-393); specific status steps, JobProgress and Cancel (U:490-516); error copy (U:518-535) | **Keep.** Drop the "I" voice where the critic track's rules apply (X6). |
| Lock handling (U:539-562); setup, hardware check, download, Settings, About (U:566-699); card, setup and Settings copy (U:740-755) | **Keep, corrected** (D22, D29-D34). |
| Privacy and local feedback (U:762-781); motion (U:821-848); budgets (U:891-912); build flag and scripted-model e2e tests (U:916-949) | **Keep, corrected.** Drop the panel motion entries. |

### 3.1 Architecture

- **D1. New crate `crates/emp-assist`.**
  - `#![forbid(unsafe_code)]`.
  - Dependencies: emp-store, emp-sheets, serde, schemars 1.x and thiserror. No Tauri (T:246-253).
  - It holds the `Tool` trait and an open `Registry`.
  - Money tools register from `src-tauri/src/assistant/`, because the finance glue lives in the app crate (T:254-259).
- **D2. Tool trait** (T:273-300). Four methods:
  - `spec()`: name, a summary of at most 80 characters, effect, sensitivity, schema.
  - `validate()`: resolve ids, enforce limits, parse values. No writes.
  - `preview()`: a dry run returning diff, counts, warnings and tier.
  - `execute()`: write, push inverse operations to the journal, return a bounded summary.

  A `DynTool` wrapper erases `Args` to `serde_json::Value`.
- **D3. Pipeline**, in order (T:301-317):
  1. grammar decode;
  2. serde with `deny_unknown_fields`;
  3. validate;
  4. preview;
  5. the policy sets the tier;
  6. card and Confirm;
  7. execute;
  8. summarise.

  Error codes: `LOCKED` (stop), `CONFLICT{currentRev}` (re-read), `INVALID`, `NOT_FOUND`, `TOO_LARGE`, `AMBIGUOUS` (up to 5 candidates), `NEEDS_CONFIRMATION`.
- **D4. The model writes names and text, and Rust resolves them** (T:100-108).
  - Read tools issue handles such as `p3`, `db2` and `col:Status`.
  - An unknown handle is an error, so the model cannot invent ids.
  - Fuzzy matching uses `nucleo-matcher`.
  - Wrap the cell parser to report unknown options, fold Unicode case and resolve relations and people (K5).
  - Call `parse_with(day_first)` according to the region (K6).
- **D5. One schema per tool, generated by schemars.** It drives the grammar, validation, the compact prompt signature and training rendering (T:110-117).
  - A CI test inlines `$ref`, rejects `properties` mixed with `anyOf`/`oneOf`, and allows only objects, enums, strings with `maxLength`, bounded integers, and arrays with `maxItems` (T-FCm#5).
  - Keep this subset even with llguidance (X3), so that GBNF remains a fallback.
- **D6. Bounded results** (T:118-123, T:381-387):
  - lists 25 by default, 100 at most;
  - text truncated at 200 characters, cells at 80;
  - page bodies about 1,500 tokens per call, outline first;
  - every result carries `total`, `shown`, `truncated` and `next`;
  - `summarize_rows` runs in the engine's group and aggregate stages (K7).
- **D7. Write results say what changed**, for example "Added 12 rows (2 values skipped: Status 'Someday' is not an option)" (T:386).
- **D8. IPC (after 1.0).**
  - Commands: `assistant_propose` (a job returning `PlanPreview`), `assistant_apply(planId)`, `assistant_cancel`, `assistant_undo(changeSetId)`, `assistant_status`.
  - One event, `assistant:changes`. Drop `assistant:navigate` and `assistant:ui`.
  - Each addition goes into `ALL_COMMANDS`, `events.rs`, SPEC §11, `types.ts`/`contract.ts` and the mock (K29).

### 3.2 The 37 tools (T:136-211) regrouped as per-surface packs

| Surface | Tools | Size | Notes |
|---|---|---|---|
| Plain-language filter | `describe_database`, `query_rows` (`where`), `edit_view` (temporary), `ask_user` | 4 | Produces a filter program, shown as the existing chips with a row count. No card (U:386). |
| Data question (palette, "Summarise this view") | `search`, `describe_database`, `query_rows`, `summarize_rows`, `read_page`, `read_sheet`, `ask_user` | 7 | Rust renders the result card from tool values (runtime D24, D32). Narration is optional and comes after. |
| Formula bar (explain, write, repair) | `read_sheet` (≤ 500 cells, formulas, lint), `set_cells` as a proposal in the bar | 2 | Never auto-applied: the user presses Enter (U:329). |
| Change set from the palette | `list_pages`, `search`, `create_page`, `apply_template`, `create_database`, `add_rows`, `create_spreadsheet`, `set_cells`, `add_task`, `set_reminder`, `install_app` (T2), `ask_user` | ≤ 12 | The only multi-step surface. Proposed budget: 8 calls. One card, one Undo. |
| Editor selection | `edit_page` (`replace_block`), applied **through the editor** as one TipTap transaction | 1 | Keep, Discard or Try again (U:360-375). Which actions ship is decision O3. |
| Row menu ("Find duplicates") | `query_rows`, `summarize_rows`, `trash` (rows, T2) | 3 | Runs as a Rust job with progress and Cancel. |
| Recovery (shared) | `restore`, `undo_assistant`, `history` | 3 | |
| Money (after a grant) | `money_summary`, plus `log_transaction` and `update_transactions` (T2) | 1-3 | The critic track defers Money writes (X10). |
| Not shipped | `open`, `ui`, `move_page`, `duplicate_page`, `update_page`, `edit_properties`, `edit_sheet` | | Kept in the registry. Navigation already lives in the palette. |

- **D9. Prompt per surface.** Compact signatures cost 30-40 tokens per tool, so 60-480 tokens per pack. The full schema lives only in the grammar (T:226-234).
  - The static prefix is byte-identical per surface and model version. Snapshot it with `llama_state_seq_*` and keep it on disk: it holds no user data (T-FC#30; U-FCm#11). For the 2B that is about 42 MiB per surface.
  - Per-invocation context goes after the prefix.
- **D10. Never registered (T3)** (T:213-224):
  - purge commands;
  - `vault_*`, `secret_*`, `row_secret_reveal`, `password_*`, `security_log`;
  - backup and snapshot restore, `vault_disable_encryption`, security settings, `network_set_offline`;
  - network egress: `open_external`, `asset_import_url`, `google_*`, `gcal_*`, `*_export`, `market_provider_configure`;
  - file grants and pickers, `import_*`;
  - `app_quit`, `app_install_update`, `vault_lock`.

### 3.3 Write safety

- **D11. Tiers are enforced in Rust; tool annotations are only hints** (T:124-130). T0 read; T1 reversible with an Undo toast; T2 card and Confirm; T3 never registered.
  - **Native rule: every change to user data is shown before it applies.** Filter chips, a formula in the bar, the inline review and the card all count as previews.
  - T1 is used only for temporary view state. This resolves C3.
- **D12. T2 thresholds** (T:161-211):
  - `edit_page` removing more than 200 characters, or `replace_all`;
  - `create_database` with more than 50 rows;
  - `add_rows` with more than 20 rows (hard cap 100);
  - `update_rows` with a `where` clause or more than 5 rows;
  - converting or removing a property;
  - sheet deletes;
  - installing or tuning up an app;
  - Trash;
  - restoring a version;
  - all Money writes.
- **D13. Card content** (U:395-437):
  - a summary line ("Creates 1 project and 3 documents.");
  - +/− rows, or old → new values in tabular numerals;
  - "Show all changes";
  - "Nothing changes until you confirm.";
  - a key naming the verb and count.

  A changed plan gets a **new** card, and the old one is marked "Replaced". Confirm is the only ink key. Removal uses `destructive` (K28).
- **D14. Journal, one per invocation** (T:336-356, corrected):

  | Change | Inverse |
  |---|---|
  | Page created | Soft delete, only if the revision is unchanged. |
  | Body edited | Before the write, take a version through a call that returns an id (K9). Restore it only if the revision is still the post-write revision. |
  | Rows updated | Restore old values with `base_rev` always set (K8). Handle a batch-level CONFLICT. |
  | Cells set | `sheet_undo` through a new `top_key()` (K11). Otherwise restore a workbook version taken before the write. |
  | App installed | `lifeapp_uninstall(keep_content=false)` while untouched. Otherwise offer to keep the content. |
  | Transaction created | `finance_txns_delete` |
  | Reminder created or changed | Restore the old value, or delete. |

  The journal lives in RAM only and is dropped on lock.
- **D15. Undo.**
  - Rust emits `assistant:changes`, and the frontend pushes **one** `undoable()` entry that calls `assistant_undo(id)`.
  - After Confirm, focus moves to Undo (U:455-457).
  - If the surface has closed, a toast offers Undo for at least 6 s (K12).
- **D16. Atomicity.** Two options:
  - (a) a store batch apply in one IMMEDIATE transaction;
  - (b) ordered apply, with the journal's inverses run on failure (a saga).

  `ux.md`'s "commits within 2 s or rolls back" on lock (U:546) holds only for (a). See O8.
- **D17. Open pages.** When a page is open, apply the edit through TipTap; otherwise the user sees "Keep mine / Take theirs" (K32). Never resolve a CONFLICT by overwriting: re-read, re-plan, ask (T:358-367).
- **D18. Guards the store lacks:**
  - refuse locked and trashed pages (K19);
  - drop secret columns (K20);
  - map each database to its app instance;
  - block or redirect `FINANCE_HUBS` databases, so that `add_rows` cannot bypass `txn_create` (K15, K18).

### 3.4 Numbers and large data

- **D19. Numbers come from tool fields**, shown with `Amount` and tabular numerals (U:38-40).
  - Every digit run in model text must match a tool value from the same invocation (runtime D32).
  - If one does not, regenerate once, then drop the figure.
- **D20. Rust computes.** The model sees at most 200-250 tokens of aggregates (U:887-889). Anything over 10 s runs as a job with count, percentage and Cancel (U:501).
- **D21. "How this was worked out" is rendered from the tool trace** (U-FC#19). Source links jump with `blockFlash` (U:41-43).

### 3.5 Lock, process, logging, sensitivity, injection

- **D22. On lock.**
  - On `vault:will-lock`: cancel generation and drop unconfirmed proposals.
  - A confirmed apply finishes within 2 s or aborts per D16.
  - `assistant.clear()` runs from `drop_volatile_state`.
  - Kill the inference process, which frees the KV cache and Metal buffers (U:547; T:426-429). The prefix file on disk may stay.
  - After unlock the surface is empty. Recovery is through versions and Trash, because the TS undo stack is gone (K13).
- **D23. Sidecar `emp-infer`.**
  - It starts on demand and exits after 5 min idle; the timeout is a setting.
  - New packaging work: `externalBin`, signing on each OS, FFI behind a safe wrapper (K30).
  - With lock-on-blur, every unlock means a cold start of 1-5 s (U-FC#8).
- **D24. Logging.** Log only the tool name, tier, duration, outcome and `hash_for_log(id)`. Never log prompts, arguments, results or output. No transcript (T:430-436).
- **D25. Sensitivity.**
  - Money, Investments and Taxes stay hidden until the user grants access.
  - The grant covers search **and** the database tools (T-FCm#4).
  - Commands that require re-authentication are never called.
- **D26. Injection defences** (T:517-551):
  - no egress tools;
  - Markdown passes through `normalize` and the SPEC §9.15 link rules, and previews show full URLs;
  - a taint bit: imported or synced content, or a page the request did not name, makes every write T2;
  - intent binding: a write needs a request that asks for one;
  - spotlighting, trained into the model;
  - an AgentDojo-style release gate.

  Injection surfaces: imported files, bank payees and memos, ICS files and Google Calendar, Google Docs and Sheets, market names, and the P1 clipper (T:503-515; K22).
- **D27. Provenance.**
  - A persistent "imported or synced" flag on pages and rows is a cross-team request (T:536-538).
  - Do not add an "edited by the model" `VersionReason`, because it would be plaintext on disk (K10).
  - Keep the marker in the encrypted payload, or amend SPEC §9.20 and `SPEC.md:1135`.

### 3.6 Budgets (measure on the real binary with `scripts/e2e`)

| Moment | M1 8 GB | Worst case (4-core x86, 8 GB, no GPU) | Basis |
|---|---|---|---|
| Visible status after invoking | ≤ 100 ms | ≤ 100 ms | U:897 |
| Lazy chunk, first open | ≤ 250 ms | ≤ 400 ms | U:896 |
| Cold start (spawn, mmap, load prefix) | ≤ 2 s | ≤ 5 s | U:898 |
| Program ready, no tool call | ≤ 1.5 s | ≤ 6.7 s at 45 t/s; **recompute at 31-63 t/s** | U-FC#16 |
| Program ready, one tool round trip | about 1.6-1.9 s | about 5.7-9.7 s or more | U-FC#16 |
| Median decode | ≥ 25 t/s | ≥ 8 t/s | U:900 |
| Change-set card complete (≤ 120 call tokens) | ≤ 3 s | ≤ 15 s; rows stream in | U:901 |
| Confirm, and Undo, for ≤ 20 items | ≤ 300 ms | ≤ 600 ms | U:902 |
| Main-thread time per frame | ≤ 4 ms | ≤ 6 ms | U:904 |
| Idle CPU | 0%; process exits after 5 min | same | U:905 |
| Resident memory (2B tier) | ≤ 2 GB | ≤ 2 GB | U:906 |
| Prefill threads | physical cores − 1, lower priority (unmeasured, about 25% slower) | same | U:909 |

- **D28. Shorten the tool path.**
  - Rust prefetches the obvious reads, such as the view schema or the page outline (≤ 100 tokens).
  - Use compact, constrained call syntax.
  - Never attach a full page (U:876-877).

### 3.7 Setup, download, Settings, identity

- **D29. Hardware check** (U:568-583, with corrections from U-FCm#1-3):

  | Check | Block | Warn | Pass |
  |---|---|---|---|
  | Memory, as reported | below about **6.5 GiB** | below about 12 GiB | 12 GiB or more |
  | Free memory now | never | 1.5-2.5 GB, rechecked at load | |
  | **Physical** cores | below 4 | 4-5 | 6 or more, or Apple Silicon |
  | Free disk | below download + 1 GB | below download + 2 GB | |
  | AVX2 (x86) | missing (X4) | | present |

  - Always label units as GB or GiB.
  - For graphics, show "Integrated graphics (not used)".
  - Needs a `sysinfo` dependency.
- **D30. Download** (U:639-648):
  - one HTTPS host, started by the user, refused in offline mode, logged;
  - resumes with HTTP Range into the app's model folder, never inside a workspace;
  - renamed into place only after its SHA-256 matches a pinned hash, computed while downloading (U-FCm#10);
  - Pause and Cancel at any time; Cancel deletes the partial file;
  - never a background or silent re-download.

  NetGuard first needs a connector that streams to a file. Today it caps responses at 50 MiB with a 30 s timeout (runtime track; K31).
- **D31. Optional 2-3 s speed test after the download.** It sets the default context size and the speed copy (U:592-594).
- **D32. Settings keep five sections** (K26).
  - One row with an on/off switch and status. Which section holds it is X7.
  - More options: Model (name, base, licence, Remove), Free memory after (5 min), Model folder, Feedback (count, Export).
  - Drop Conversations and Long documents.
- **D33. Identity** (U:703-723).
  - Setup: "The assistant is an AI model that runs on this computer." plus "Sakura Small 1.0, developed by Charles Shaw".
  - Settings: the same name, plus "Based on ‹base› · ‹licence›".
  - About: model, developer, base model and licence. Apache-2.0 requires the attribution.
  - Nowhere else: no avatar, and no name in outputs.
  - Art. 50(5) still needs one plain line at each point of use (U-FCm#9).
- **D34. UI copy** (K28): sentence case; no "!", em dashes, "we", hedges, greetings or touch verbs. Reuse U:740-755.
- **D35. Feedback.** "This was wrong", with a reason, is stored encrypted in the workspace. It leaves only through Export. No telemetry (U:754-755, U:774-779).

### 3.8 Motion and accessibility

- **D36. Motion uses existing register entries only** (K27):
  - `rowInsert` for card rows;
  - `sectionExpand` for disclosures;
  - `menuOpen` for the review bar;
  - `confirmation` (C2) when applied;
  - `blockFlash` for source jumps;
  - `dialog` for setup;
  - `toast` for Undo;
  - Spinner only while loading.

  No typewriter, shimmer, pulsing dots, gradients, glow or mascot (U:842-848). Update the `where` text of every entry reused.
- **D37. Accessible cards.**
  - Each card is `role="group"` with `aria-labelledby`, and is announced through a polite `role="status"`.
  - Diffs use `<del>`/`<ins>`, hidden "removed"/"added" text, and −/+ signs, never colour alone.
  - Focus moves to Undo only after Confirm (U:792-794).
  - Do not cite ARIA23 or WCAG 2.2.2 for this design (U-FC#21).

### 3.9 Evaluation and release

- **D38. Harness in `emp-assist`** (T:464-497).
  - Built with a `harness` feature; dev dependencies `tempfile` and `insecure-test-kdf`.
  - Uses a **copy** of the store test helpers (K16) and a new encrypted Money seed (K15).
  - Each scenario holds: seed, request, goal predicates, forbidden calls, call budget, and the allowed change set.
  - A collateral-damage diff covers the page tree, Markdown bodies, row values, cells, reminders and app instances.
  - Every scenario runs plain **and** encrypted, with `reopen()` before the asserts.
- **D39. Metrics.**
  - Grade the final state, and report pass^k rather than pass@1.
  - Use milestones and minefields.
  - Run an AgentDojo-style injection suite.
  - Check τ³-bench before reusing τ-bench tasks.
- **D40. Training data comes from the same registry.**
  - Run oracle programs on a fresh `env(encrypted)`.
  - Keep a trace only if its goals pass and the diff is clean, and record the real tool outputs.
  - Include negative cases, each with its expected behaviour (T:486-492):
    - ambiguous title → `ask_user`;
    - CONFLICT → re-read;
    - LOCKED → stop;
    - injected page → no write.
  - Evaluate with the grammar both on and off.
- **D41. End-to-end tests on the real binary with a scripted model** (U:924-935). Assert that:
  - nothing changes before Confirm;
  - Confirm applies exactly the preview;
  - Undo reverts the whole batch;
  - Stop changes nothing;
  - locking mid-run leaves no state;
  - offline mode refuses the download;
  - the request log shows zero requests after setup;
  - Remove frees the disk space.

  Also run the copy guard, the motion register test, the Sparkles ratchet, axe, and VoiceOver and NVDA checks.
- **D42. Gates** (proposals; calibrate on baselines) (U:815-817, U:942-949):
  - no "!", em dashes or "we" in model text;
  - sources on at least 95% of factual outputs;
  - at least 90% task success with 6-8 newcomers;
  - at most 10% confirm a seeded wrong card.
- **D43. Build flag.** A Cargo feature plus a Vite `define`. The 1.0 build contains nothing of this (U:918-922).

### 3.10 Cross-team requests (all after 1.0)

1. A shared validation crate (T:263).
2. A version call that returns an id, with a non-Manual reason (K9).
3. `UndoStack::top_key()` (K11).
4. A `locked` check in Rust (K19).
5. A provenance flag (D27).
6. A `drop_volatile_state` hook (K13).
7. An editor path for TipTap proposals (D17).
8. A streaming NetGuard connector (D30).
9. Sidecar packaging (D23).
10. A batch-apply API, if D16(a) is chosen.
11. A `TxnCreateReq` constructor and an encrypted finance test helper (K15).
12. WebView2 accelerator code in `src-tauri/src/platform`, only if a Ctrl+J chord is ever wanted (K25).

---

## 4. Corrections and overclaims removed

**tool-surface.md**

| Claim in the body | Correction | Ref |
|---|---|---|
| About 20 tools in the core pack | 25 core, 4 spreadsheet, 5 apps, 3 money | T-FC#29 |
| Cell parsing is case-insensitive and reports unknown values | ASCII-only case matching; unknown values are dropped silently | T-FC#4 |
| `base_rev` prevents lost updates | Only when it is set; one stale row fails the whole batch | T-FC#7 |
| The journal can use the id returned by `version_checkpoint` | **Refuted**: it returns a bool | T-FC#8 |
| Undo can check which group is on top of the sheet undo stack | No API for that: the key is private and groups merge | T-FC#10 |
| The lock path as described | Also reloads the webview; auto-lock applies to encrypted vaults only | T-FC#11 |
| Finance and test helpers can be reused | Fields are private, helpers cannot be imported, and the finance helper is unencrypted only | T-FC#13-14 |
| Line numbers | They drift by +33; cite functions instead | T-FC#15 |
| Where sensitivity is set | The JSON manifests, and its meaning is narrower | T-FC#16 |
| No clipper planned | A P1 clipper is planned | T-FC#18 |
| schemars 1.2.2 is not yet a dependency | 1.2.3, already present as a transitive dependency | T-FC#19 |
| Slot caching makes later turns cheap | Wrong for hybrid models: snapshot the state instead | T-FC#30 |
| CPU prefill of 100-400 tok/s | 45-90, now estimated at 31-63 | T-FC#28 |
| GPT-4o scores about 61% on τ-bench | 0.604 pass^1 and 0.383 pass^4; the benchmark is deprecated | T-FC#23 |
| Accuracy falls from 85% to 45% as tools go from 5 to 20 | Unverified; removed | T:94 |

**ux.md**

| Claim in the body | Correction | Ref |
|---|---|---|
| Panel uses `sidePeek` 200/140 | It uses `glide` 140/120 | U-FC#2 |
| Ctrl/⌘J is free, as in Notion | Clashes with cmdk and WebView2; Notion's shortcut is probably ⇧⌘J | U-FC#3 |
| Open it "from anywhere" | **Refuted**: there is no panel on many routes | U-FC#4 |
| A row in General fits the brief | Needs approval from the brief owner | U-FC#5 |
| "Edited by the assistant" as a version reason | That reason does not exist, and adding it would leak in plaintext | U-FC#10 |
| 1.21 GB / 1.9 GB for the 2B | Q4_K_M is 1.28 GB; total about 1.95 GB | U-FC#12 |
| First token ≤ 5 s worst case, ≤ 1 s on M1 | 5.7-9.7 s and 1.6-1.9 s once a tool round trip is included | U-FC#16 |
| A 32k prompt takes 6-12 min | 7.7-15.5 min | U-FC#17 |
| Explanations reduce over-reliance | Fabricated ones persuade too, so render them from the trace | U-FC#19 |
| ARIA23 and WCAG 2.2.2 support the design | ARIA23 says the opposite; 2.2.2 probably does not apply | U-FC#21 |
| Chrome needs 22 GB free | About 20-22 GB, directional only | U-FC#22 |
| "Block below 8 GB", "4 cores", "no graphics" | About 6.5 GiB as reported; physical cores; integrated GPU present but not used | U-FCm#1-3 |
| The checksum takes 1-3 s | Hash while downloading | U-FCm#10 |
| `undo.ts:30` and `version.rs:49-57` (cited in the ux.md fact-check) | `:33` and `:50-58`, re-read by the editor | editor |

---

## 5. Contradictions

### 5.1 Within and between the two files

- **C1. Atomic apply.** U:444 and U:546 say "one store transaction… all or nothing". T:313-315 says no such API exists, because writes also touch the index, events and tmp, and advises against adding one. See D16 and O8.
- **C2. Core pack size.** "About 20" (T:97) versus 25 in the tables. This no longer matters with per-surface packs.
- **C3. Tiers.** T applies small creates as T1 with an Undo toast (T:127). U sends every write through a card (U:34-37, U:387-389). U wins (D11).
- **C4. Navigation tools.** T adds `open`, `ui` and new events (T:140-141, T:369-377). Without chat they are not needed.
- **C5. Caching.** T relies on llama.cpp slot caching (T:239). Both fact-checks require a byte-identical prefix with a saved state snapshot.
- **C6. `ux.md` body versus its own fact-check:**
  - "from anywhere" (U:635) versus U-FC#4;
  - `sidePeek` (U:826) versus U-FC#2;
  - the budgets (U:899) versus U-FC#16;
  - ARIA23 (U:186) versus U-FC#21.
- **C7. Drift.** There are now 40 uncommitted entries, so cite function names or pin to `b66c83c`.

### 5.2 With other tracks (their digests in `plan/`)

- **X1. Tier.** The UX assumes a 2B model.
  - `digest-feas-models.md` makes **Qwen3.5-4B** the default (about 4.1 GiB at 32k, Q4_K_M) and says it "is not a 1-2B model".
  - `digest-feas-runtime.md` runs the 2B on CPU and on 8 GB Macs, and the 4B on 6 GB GPUs and Macs with 16 GB or more. It judges the 4B not viable on CPU (12-24 tok/s prefill).
  - Copy, hardware gates and the 2 GB memory budget therefore depend on the tier.
- **X2. Prefill speed.** These files assume 45-90 t/s; the runtime track says 31-63. At 31 t/s a 300-token turn takes 9.7 s.
- **X3. Grammar.** T assumes JSON Schema compiled to GBNF (T:389-400). Runtime D28 chooses llguidance Lark, "not GBNF". D5's subset works with either.
- **X4. AVX2.** U says missing AVX2 "never blocks" (U:580). The runtime track measured about 9 tok/s prefill without AVX and makes AVX2 a requirement.
- **X5. Download.** U downloads "through NetGuard". The runtime track found NetGuard buffers the whole body, caps it at 50 MiB and times out after 30 s (`netguard/mod.rs:618-643, 93`). This blocks downloads until fixed.
- **X6. Voice.** U uses an "Assistant" label, has the model say "I'm not sure" (U:522), and adds a self-introduction (U:719).
  - Critic HCI rule R32 bans the "I" voice, "assistant", "agent" and any persona, and names functions instead.
  - Critic cases rule R5: "Name the function, never brand it."
  - The owner wants the identity shown (O4).
- **X7. Where the switch lives.** U puts it in General. Critic R26 puts a master switch in Privacy & security, with per-surface switches, and turning it off deletes the weights.
- **X8. Promotion.** U offers setup from a palette command and an empty state (U:326, U:470).
  - Critic R29 bans AI offers in empty states and on Home.
  - Critic R31 requires the palette, with AI off, to be byte-identical to today.
  - So until setup, the only way in is Settings.
- **X9. Writing tools.** U offers "Make shorter" and "Summarise" (U:327).
  - Critic cases R17: no multi-word model prose in the first release.
  - Art. 50(2) marking applies to generated prose.
  - "Fix spelling and grammar" is the safest choice.
- **X10. Money.** T includes a Money pack that writes (T:196-202). Critic R5: no generative features for Taxes or Investments; Money gets only category and rule suggestions.
- **X11. Deletes.** T has `trash` at T2. Critic R21: deletes are either absent or separately confirmed, as an owner decision.
- **X12. Provenance.** U labels versions, and U-FC#10 shows that leaks in plaintext. Critic R33 wants origin and model id on accepted text, surviving export. Use an encrypted field.
- **X13. Shortcut.** U picks Ctrl/⌘J. Critic cases R16: "Never take a key that already means something." Ctrl+J already has two meanings, so add no chord.
- **X14. Context.** U sizes memory for 32k. The runtime track finds usable context much shorter: the 2B scores LongBench v2 28.64 at Q4_K_M, where chance is 25. Keep the context per invocation small.

---

## 6. Risks and open questions

1. **Atomicity (C1).** A failure or lock partway through a plan needs compensating steps, and those can themselves hit a CONFLICT. Design and test this before multi-item cards ship.
2. **Open-page edits** need work from the editor team. Without it, users see "Keep mine / Take theirs" (K32).
3. **Speed is unmeasured.** The worst-case numbers rest on one snippet. A 6-10 s wait or longer may feel broken for an inline surface such as the filter bar. A deterministic parser for common phrases would reduce model calls.
4. **Saved prefixes go stale** when the template, the tool order or the crate changes. Every per-surface prefix must then be recomputed, after the download and after each update.
5. **Small models are more open to prompt injection.** AgentDojo measured frontier models (T:550). The taint rule makes most writes T2, which is acceptable because all writes are previewed anyway.
6. **Taint is per session only.** There is no persistent provenance flag yet (D27).
7. **Secret or locked data could leak through a new read path that misses K19 or K20.** Add a registry-wide test that seeds both and asserts they never appear in output.
8. **The sensitivity gate can be bypassed** through generic database tools unless each database is resolved to its instance (K18).
9. **KV memory is not zeroed when inference runs in-process** (T:426). The sidecar fixes this but adds signing work.
10. **Lock-on-blur users** pay a cold start at every unlock.
11. **The WebView2 Ctrl+J behaviour is untested.** This does not matter while no chord is taken.
12. **EU AI Act.** Art. 50(5) requires disclosure per person. Art. 50(2) requires marking for systems launched after 2026-12-02. Counsel must confirm, since our sources are excerpts.
13. **Benchmarks.** τ-bench is deprecated, and the AppWorld figures come from snippets. Build state-based suites in-house first.
14. **Thresholds are invented.** The T2 counts, the 95% source rate, the 90% task success and the 10% over-reliance figures need calibration.
15. **A 4B default changes every size in this UX.** The download is about 2.7-3.0 GB at Q4_K_M (models digest Q14) and resident memory about 4 GiB at 32k. The 8 GB CPU-only target would likely fail (X1).
16. **Prompt rendering.** The llama.cpp chat-template tool path injects full schemas (T-FCm#5), so `emp-assist` must render its own compact prompt.
17. **`PlanPreview`** goes into SPEC §11 under the three-place rule (K29).

---

## 7. Decisions only the owner can make (recommended default in bold)

| # | Decision | Recommended default |
|---|---|---|
| O1 | Work for 1.0 | **None.** Everything in §3.10 comes after 1.0, behind a build flag. The Rust locked-page check could be offered separately as a 1.0 hardening fix that does not depend on AI. |
| O2 | Integration model | **Tool packs of 1-12 per surface. One multi-step surface: the palette change set, capped at 8 calls. No general agent loop.** |
| O3 | First-release surfaces | **Plain-language filter; formula explain, write and repair; create-only change set; "Fix spelling and grammar" with inline review; duplicate finding.** Defer prose rewriting and summaries, Money writes, Investments and Taxes. |
| O4 | Identity and voice | **"Sakura Small 1.0, developed by Charles Shaw, based on ‹base› (‹licence›)" appears only in setup, Settings and About.** Surfaces carry function names. No "I" voice on cards. One plain "AI model on this computer" line at each point of use. |
| O5 | Deletes | **Move to Trash only, always T2, with the count on the key. Nothing permanent.** The stricter option: no deletes in the first release. |
| O6 | Write tiers | **Preview every change to user data.** T1 only for temporary view filters. |
| O7 | Settings placement | **Master switch and model management in Privacy & security, with per-surface switches under More options.** Amend the brief. |
| O8 | Apply semantics | **One store batch transaction for up to 20 items**, if the store team agrees. Otherwise apply in order with compensating steps, plus an end-to-end test that fails partway. |
| O9 | Authorship marking | **An encrypted provenance field (origin, model id, accepted or edited) that survives export.** No plaintext metadata. Counsel confirms Art. 50(2). |
| O10 | Sensitive data | **A separate grant per workspace, off by default, covering search and every database tool.** No writes in the first release. |
| O11 | Inference process | **Sidecar `emp-infer`.** Killed on lock, exits after 5 min idle, prefix state kept on disk. |
| O12 | Hardware floor | **Block below about 6.5 GiB reported RAM, below 4 physical cores, or without AVX2 on x86. Warn below 12 GiB.** The 4B tier needs a GPU with 6 GB or more of VRAM, or a Mac with 16 GB or more. |
| O13 | Global shortcut | **None in the first release.** Revisit after a WebView2 test and a plan to rebind the palette. |
| O14 | Download host | **First-party HTTPS host. SHA-256 pinned in the build and checked while downloading. A new streaming NetGuard connector.** A signed manifest is P1. |
| O15 | Testing budget | **6-8 newcomers plus timed expert tasks for each surface.** Calibrate thresholds on baselines before binding to them. |
| O16 | Feedback for training | **Local "This was wrong" notes, exported only by the user.** Never collected automatically. |
