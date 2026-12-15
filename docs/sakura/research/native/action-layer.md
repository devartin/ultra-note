# One action and context layer for native, agentic AI (research dimension: action-layer)

Date: 2026-12-15. Author: research subagent (read-only on the repository).

**Scope.** This is the app-wide layer that lets a small local model act in the app the way the user does. The model
calls the same verbs, sees the same context, gets the same previews, and lands in the same undo. The layer also pays
for itself without AI: the command palette, shortcuts, future automations and one consistent undo all use it.

**Method.** I surveyed platform and vendor primary docs plus agent research (sources §15). I read the codebase
(cited as `path:line`).

**Limits.**
- `modelcontextprotocol.io` and `arxiv.org` refused direct fetches from this container. Claims about MCP and about
  arXiv papers rest on search-result summaries that point to those primary URLs. Specific numbers from them are
  marked **[U]** (unverified here).
- Nothing was built, downloaded or benchmarked. Every latency or token figure that is not quoted from a source is
  labelled *estimate*.

**Sibling reports.** Two sibling reports cover the same ground from other angles:
- `ambient-ux.md` covers how the features look and feel.
- `tiny-tier.md` covers the small inline model and context assembly.

This report is the plumbing underneath both. Its `ChangeSet` matches the TypeScript shape in `ambient-ux.md` §7.

---

## 0. The answer on one page

1. **"Native, not a chatbot" is an architecture before it is a UI.** An AI feels native when it uses the same verbs
   the user uses (palette, menus, shortcuts) and its results show up in place: as previews, as tinted cells, as one
   ⌘Z. That only works if the app has one typed verb layer. Today it has three disconnected verb systems:
   - 280 IPC commands (`src-tauri/src/commands/mod.rs:44`, count test at `:376`)
   - a TypeScript palette registry of closures without schemas (`src/app/commands.ts:25-38`)
   - a shortcut keymap (`src/app/shortcuts.ts`)

   It also has at least six ways to undo (§3.2).
2. **Build a typed action registry in Rust.** It sits next to the IPC commands and does not replace them. Each action
   declares:
   - a name
   - input and output JSON Schemas generated from its Rust types with `schemars`, which reads the existing serde
     attributes, so `deny_unknown_fields` becomes `additionalProperties: false` [S49]
   - an effect class (Read / Write / Destructive / External)
   - a side-effect-free `preview`
   - an `execute` that returns its **inverse as data**, following the pattern already in the sheets engine:
     `Workbook::transact` collects inverses and rolls back on error (`crates/emp-sheets/src/workbook/ops.rs:509`)
   - a permission policy per caller

   The palette, automations, the local agent and an optional MCP export all call this one registry.
3. **Add a context provider API that returns entity references, not screenshots.** It answers "where am I, what is
   selected, what is visible", in tiers with token budgets and privacy filters: no secrets, nothing while locked,
   scope limited to the current surface. This is the App Intents "on-screen entity" idea [S1] and Windows' typed
   entity kinds [S14] applied inside one app. It avoids Recall-style screen capture, which drew sustained privacy
   criticism [S54].
4. **Add an observation stream.** The existing store events (`crates/emp-store/src/vault.rs:261`) become a durable
   **action journal**: who ran what, which entities changed from which rev to which rev, and the undo token. The
   agent reads concise, structured observations from it, and validators (`sheet_lint`, `db_formula_check`) run
   automatically. This is the SWE-agent "linter on edit plus concise feedback" lesson [S37][S38].
5. **Multi-step plans become one `ChangeSet`.** The flow is plan, dry run, review in place, apply, then **one**
   undo entry whose payload is `UndoRecord::Batch`.
   - Version 1 composes the existing preview endpoints, which already exist for life apps, imports, finance rules and
     formulas.
   - Version 2 adds a writer-thread "shadow transaction" so the preview and the apply run the same code.
6. **Accuracy rule for "never give me wrong data in spreadsheets".** The model picks verbs and arguments. The
   deterministic engines compute every value. Validators check the result. The preview shows engine output only.
   Any number in model-written prose is a slot the app fills from a Read result. Constrained decoding makes calls
   *valid*, not *correct* [S46][S47], so correctness comes from engines and preview, not from the model.
7. **What to do for 1.0: almost nothing at runtime.**
   - From memory (see §16), 1.0 is in final verification, and two perf baselines were at or just over their limits
     when work paused.
   - Do now: an ADR, plus an optional *test-only* table that classifies the 280 commands by effect.
   - Do in 1.1 (no AI): the registry backing the palette, and moving the toast-only undos onto the app stack.
   - Everything model-related waits for the AI project.

---

## 1. Turning the user's words into requirements

| What the user said | Requirement on the app | Layer piece |
|---|---|---|
| "context aware … I want context to be number one" | The model always knows the surface, the selection and the visible window, as typed entities, within milliseconds. | Context provider (§5) |
| "performance as well" | The layer costs nothing when AI is off. Context is tiered and budgeted, few tools sit in the prompt, and the static prompt prefix is cached. | §4.9, §5.4, §8 |
| "accuracy … can't make any mistakes … wrong data in spreadsheets" | Engines compute values, validators check them, a preview comes before apply, `baseRev` checks catch staleness, everything undoes in one step, and numbers are grounded. | §4, §6, §7, §8.3 |
| "more integrated into the app … not a chatbot" | AI shares the user's verbs and shows results where they happen. No transcript is the primary output. | §1.1, §4.7 |
| "more agentic" | Multi-step plans that are previewable, partly acceptable and undoable as one change. | §7 |
| "a smaller model … that we can train" | Stable, small, flat schemas. Tool sets selected per task. Opt-in local traces of accepted and rejected change sets as training data. | §4.8, §6.5, §8 |

### 1.1 What "native" looks like when it rides on this layer

The UX itself is covered in `ambient-ux.md`. These are the touch points the layer must serve:

- **Selection verbs.** Select cells, rows or text, and the same menu that offers "Delete" also offers "Fill
  pattern…", "Categorise…" or "Tidy…". These are ordinary actions whose arguments a model may propose.
  - Analogues: Windows Click to Do acts on what is on screen [S17]. VS Code commands carry `when` contexts such as
    `editorHasSelection` [S23].
- **Palette intents.** The `>` mode of the palette (`src/features/search/CommandPalette.tsx`, modes in header
  lines 1-12) accepts a sentence. The result is a ChangeSet preview in the palette sheet, not a reply.
- **Inline completions** (tiny tier). These are *not* actions. They are editor transactions with TipTap history, so
  they stay out of the registry except through a single `editor.insertSuggestion` action used for telemetry and undo
  labelling.
- **Automations** (later). These are the same actions with a trigger. A rule is a saved ChangeSet template.
- **Proactive tune-ups.** The life-app tune-up already shows a `PlanDiff` with per-item conflicts
  (`src/backend/types.ts:975`; `lifeapp_tuneup_preview`/`apply` at `docs/SPEC.md:2796-2797`). That is the UI
  precedent for agent change sets.

---

## 2. Prior art: how platforms expose actions and context

### 2.1 Summary table

| System | Unit of action | Where the schema comes from | Context / entities | Side-effect metadata | Confirmation / undo | Lesson for us |
|---|---|---|---|---|---|---|
| Apple App Intents | `AppIntent` with typed parameters | Swift types | `AppEntity`. On-screen awareness by tying `NSUserActivity` to an entity identifier [S1]. App Schema domains for system-known shapes [S3]. | Intent kinds and schemas | `requestConfirmation()` before destructive work [S5]. `UndoableIntent` exposes an `undoManager` [S4]. `SnippetIntent` shows confirmation or result views [S6]. | Entities with stable ids bridge "on screen" and "act". Undo and confirmation belong in the action API. |
| Apple Foundation Models | `Tool` protocol, `@Generable` arguments | Swift types, with guided (constrained) generation [S10] | Supplied by the app | Defined by the app | Defined by the app | The on-device model leans on constrained decoding into typed structures [S10][S11]. |
| Android AppFunctions | Functions an app exposes to on-device agents | Generated from Kotlin declarations (Jetpack) [S12] | Defined by the app | Callers need a privileged permission (`EXECUTE_APP_FUNCTIONS`) [S12][S13] | Up to the caller | An OS-level, on-device analogue of MCP tools [S13]. |
| Windows App Actions | Actions declared in an actions JSON manifest | JSON manifest [S14] | Typed entity kinds: Text, Photo, Document, File and, in newer schema versions, Table and Contact [S14][S16] | Not a primary concept | Up to the OS | Typed entity kinds let the OS route "act on this table" to the right app. |
| Windows MCP registry | MCP servers registered on device, reached through an OS proxy with containment [S18][S19] | MCP | MCP | MCP annotations | User consent, containment | The OS treats agent connectors as untrusted and mediates them. |
| MCP | `tools` (inputSchema, outputSchema), `resources` | JSON Schema [S20] | Resources and URIs | `readOnlyHint`, `destructiveHint` (assumed true when absent on a non-read-only tool), `idempotentHint`, `openWorldHint`. All are **untrusted hints** [S20][S21]. | Client-defined. The 2026-07-28 revision adds a tasks extension for long-running work [S22] **[U]**. | Our effect classes map one to one onto annotations. Enforcement must live in the host. |
| VS Code | Commands with id, title and `enablement`; menus and keybindings bound by `when` | `package.json` [S24] | Declarative context keys (`editorHasSelection`, `resourceLangId`, …) [S23] | n/a | LM tools: `prepareInvocation` returns `confirmationMessages` before running [S25] | One command id namespace feeds palette, keys, menus and tools. Context keys form a small vocabulary. |
| Figma plugins | API calls on the node tree | TypeScript typings | `figma.currentPage.selection`; `selectionchange` and `documentchange` events [S27][S28] | n/a | `figma.commitUndo()` splits undo steps [S26]. A single undo across operations is a long-standing user request [S29]. | Change events make verification possible. Missing undo grouping is a known pain. |
| Notion API | Versioned REST | JSON. The `Notion-Version` header lets the contract evolve, for example the 2025-09-03 data-source change [S33][S34]. | n/a | n/a | n/a | Version the action contract from day one. |
| Linear API | Typed GraphQL mutations; webhooks for entity changes | GraphQL schema [S35][S36] | n/a | n/a | n/a | Typed mutations plus change webhooks give you both "act" and "observe". |
| Raycast AI extensions | Tools are TS functions with typed input | TS types [S30][S31] | n/a | n/a | Per-tool `confirmation` [S31]. Evals in the manifest test tool choice [S30][S32]. | Confirmation per tool, and evals ship with the tools. |

### 2.2 Notes per system

#### Apple App Intents
- Apps describe actions as intents and content as entities.
- To make on-screen content available to Apple Intelligence and Siri, an app associates the visible content with an
  entity identifier through `NSUserActivity` [S1].
- `UndoableIntent` gives an intent an `undoManager` for registering undo of its effect [S4].
- `requestConfirmation()` is called before destructive or unsafe work [S5].
- In iOS 26, `SnippetIntent` views present confirmation or results with interactive controls that run other intents
  [S6].
- An Apple forum answer says that with App Schemas, Siri may confirm intents with side effects on its own; otherwise
  the app calls `requestConfirmation` itself [S7].
- One developer forum thread reports the `NSUserActivity` route not being consumed in an iOS 27 beta [S8]. This is a
  single report, so treat it as low confidence.
- **Takeaway:** an entity id plus a typed intent is the contract. Confirmation and undo are part of the intent, not
  bolted on.

#### Apple Foundation Models
- Tools are Swift types.
- `@Generable` makes the model emit a typed structure through guided generation [S10].
- Apple's 2025 report describes constrained decoding into these schemas for its on-device model [S11]
  **[U: arXiv not directly fetched]**.

#### Android AppFunctions
- Apps expose functions to on-device agents and assistants. Callers hold `EXECUTE_APP_FUNCTIONS` [S12].
- Google's February 2026 post frames this as making apps agent-ready on Android [S13].
- Availability details are a preview and moving. Treat dates and versions as **[U]**.

#### Windows App Actions and MCP on Windows
- Actions are declared in JSON, with input and output entity kinds. Newer schema versions list Table and Contact
  besides Text, Photo, Document and File. A Table is a 2D grid of strings [S14].
- Click to Do is the user-facing "act on what's on screen" feature, using OCR and the Phi Silica SLM [S17]. The
  sources do not confirm whether it surfaces third-party App Actions.
- Windows' MCP support registers servers in an on-device registry behind a proxy with containment (public preview)
  [S18][S19].

#### MCP
- A tool has a `name`, `description`, `inputSchema`, optional `outputSchema`/`structuredContent`, and `annotations`
  [S20].
- The 2026-03-16 post on tool annotations stresses that annotations are hints and must not be trusted from untrusted
  servers. It also notes that `destructiveHint` defaults to true [S21].
- The 2026-07-28 revision moves toward a stateless protocol and adds a tasks extension [S22] **[U]**.
- **Takeaway:** our `Effect` enum should map onto annotations for export, but the host enforces the policy.

#### VS Code
- Commands are registered once and surface in the palette, menus and keybindings.
- `when` clauses use context keys [S23][S24].
- Language-model tools declare an input schema and implement `prepareInvocation`, which returns the messages for a
  confirmation dialog before `invoke` runs [S25].
- **Takeaway:** one id namespace, a small declarative context vocabulary, and confirmation computed before
  execution.

#### Figma
- Plugins read `figma.currentPage.selection` and subscribe to `selectionchange` and `documentchange` [S27][S28].
- `figma.commitUndo()` commits the current actions as an undo step [S26]. There is no documented way to group many
  operations into one step, and users have asked for it [S29].
- **Takeaway:** grouping is the part that is easy to get wrong and hard to add later. Design it now.

#### Notion and Linear
- Notion versions its API by header and made a breaking change for data sources in 2025-09-03 [S33][S34].
- Linear exposes a typed GraphQL API and webhooks for entity changes [S35][S36].
- **Takeaway:** a versioned contract plus change notifications.

#### Raycast AI extensions
- Tools are TypeScript functions whose input type becomes the schema.
- A tool can export a confirmation that runs before execution.
- Extensions define evals that check the model picks the right tool [S30][S31][S32].

### 2.3 Agent-computer interface research

#### SWE-agent
- Its custom interface raised GitHub-issue resolution to 12.5% pass@1 on SWE-bench at the time [S37][S39].
- The design rules [S38]:
  - few, simple commands
  - a file viewer limited to about 100 lines
  - a linter that blocks syntactically invalid edits
  - an explicit message when a command produces no output
- **For us:**
  - `sheet_lint` and `db_formula_check` are our linters.
  - Context windows must be paged.
  - "0 rows matched" must be said explicitly.

#### OSWorld
- Agents solved 12.24% of tasks versus 72.36% for humans.
- The main failures were GUI grounding and operational knowledge.
- Accessibility trees and set-of-mark overlays help but can mislead [S40].
- OSWorld-Human reports that agents take 1.4–2.7× more steps than human trajectories [S41] **[U]**.
- **For us:** do not make the model ground itself in pixels or DOM. Give it entity handles and typed verbs.

#### TinyAgent
- A 1.1B model fine-tuned for function calling, with ToolRAG (retrieve only the relevant tools) and an LLMCompiler
  planner.
- Its authors report 80.06% success versus 79.08% for GPT-4-Turbo on their in-domain task set [S42]. These are the
  authors' numbers on their own benchmark.

#### "Less is More"
- Showing an edge model fewer, dynamically selected tools improved function-calling success and cut execution time
  by up to 70% and power by up to 40% [S43] **[U]**.

#### Multi-turn weakness of small models
- BFCL's multi-turn category is hard for small models [S44].
- One 2025 study reports 55.62% for xLAM-2-3B and 8.38% for Qwen3-1.7B on multi-turn [S45] **[U]**.
- An Epoch AI review questions parts of BFCL's methodology [S44], so read leaderboard deltas cautiously.

#### Constrained decoding
- XGrammar makes grammar-constrained decoding nearly free [S46] **[U]**.
- JSONSchemaBench shows real-world schemas often use features that constrained-decoding engines handle unevenly
  [S47] **[U]**.
- llguidance (Rust) is one of the guided-decoding backends in TensorRT-LLM [S48].
- **For us:** keep model-facing schemas flat and simple: enums, bounded strings, no `oneOf` forests.

### 2.4 Security precedent

- **Lethal trifecta:** private data, untrusted content and an outbound channel together allow exfiltration [S51].
- **Meta's Agents Rule of Two:** within one session an agent should have at most two of: processing untrustworthy
  input, access to sensitive data, and the ability to change state or communicate externally [S52].
- **Notion 3.0 agent case (September 2025):** a PDF with hidden instructions led the agent to put workspace data into
  a web-search call [S53][S57]. Notion responded with detection work and an admin switch to turn web search off
  [S53].
- **Recall:** Microsoft's screenshot-based memory still drew privacy criticism a year after launch [S54]. This argues
  for semantic, scoped, on-demand context.

### 2.5 Twelve lessons for the design

| # | Lesson | From |
|---|---|---|
| L1 | One verb namespace for palette, keys, menus, automations and AI | VS Code [S24], App Intents [S2] |
| L2 | Entities with stable ids are the context bridge | App Intents [S1], Windows entity kinds [S14] |
| L3 | Effect class is metadata; the host enforces it | MCP annotations are untrusted [S21] |
| L4 | Confirmation text is computed before execution, with no side effects | VS Code `prepareInvocation` [S25], `requestConfirmation` [S5], Raycast [S31] |
| L5 | Undo is part of the action contract, and grouping matters | `UndoableIntent` [S4]; Figma grouping gap [S26][S29] |
| L6 | Observe through change events, not pixels | Figma events [S27], Linear webhooks [S36], OSWorld [S40] |
| L7 | Design the interface for the model: few tools, concise feedback, guardrails at edit time | SWE-agent [S38], TinyAgent [S42], Less is More [S43] |
| L8 | Constrained decoding gives validity, not correctness | XGrammar [S46], JSONSchemaBench [S47] |
| L9 | Small models are weak at multi-turn tool use, so structure belongs in the app | BFCL [S44], TinyLLM [S45] |
| L10 | Never combine untrusted content, private data and an external or state-changing channel without a human gate | [S51][S52][S53] |
| L11 | Context should be semantic and scoped, not screenshots | Recall criticism [S54] |
| L12 | Evals ship with the tools | Raycast [S30] |

---

## 3. The codebase today (read-only survey)

### 3.1 Verbs

#### IPC commands
- `ALL_COMMANDS` (`src-tauri/src/commands/mod.rs:44`) is the normative list. Its header (`mod.rs:1-8`) says it
  feeds `build.rs`, capabilities and the isolation hook. A test pins the count at 280 (`mod.rs:376`).
- Handlers are registered in `generate_handler!` (`src-tauri/src/lib.rs:374`). A name must already be in
  `ALL_COMMANDS` (`lib.rs:16`).
- The isolation script rejects anything not on the list (`src-tauri/isolation/index.js:297`, `:401`).
- Requests are strict: `#[serde(rename_all = "camelCase", deny_unknown_fields)]`, for example `RowsUpdateReq`
  (`src-tauri/src/commands/db.rs:642-644`).
- The frontend contract adds per-command flags (job, reauth, pre-unlock) in `COMMAND_FLAGS`
  (`src/backend/contract.ts:656`).
- Bounds are centralised: `MAX_TITLE`, `MAX_QUERY`, `MAX_FORMULA`, `MAX_LIST` and `MAX_WINDOW`
  (`src-tauri/src/validate.rs:9-19`).

#### Palette commands
- `AppCommand {id, title, section, keywords, icon, shortcut, hidden, when, run}` (`src/app/commands.ts:25-38`).
  `when?: () => boolean` is at `:37`.
- Commands are listed and run through `listCommands`/`runCommand` (`:89`, `:94`).
- Features register more commands: `PageView.tsx:360` (find, history, save version, lock, …) and
  `SheetPage.tsx:68` (insert chart, filter).
- None carry schemas or effect metadata. `run` is an opaque closure.

#### Shortcuts
- `SHORTCUTS` is a keymap by scope in `src/app/shortcuts.ts`. It resolves to palette command ids through
  `runCommand`.

### 3.2 Undo: six-plus systems

| System | Where | Durable? | Granularity |
|---|---|---|---|
| TipTap history per page editor | Editor pool, LRU of 8 (`src/features/editor/editorPool.ts:3`, `:15`) | No (in memory; destroyed on eviction) | Editor transactions |
| Sheets `UndoStack` | `Op` enum (`crates/emp-sheets/src/workbook/ops.rs:43`), `UndoGroup {label,key,ops}` (`:155`), stack (`:164`), keyed merge in `push` (`:182`), `transact` with inverses and rollback (`:509`), `undo`/`redo` (`:592`/`:599`). Reached through `sheet_undo` (`crates/emp-store/src/repo/workbooks.rs:993`). | In memory per workbook | Labeled, mergeable groups. **This is the best model in the codebase.** |
| App stack `useUndo` | `src/stores/undo.ts`: `UndoCommand` (`:10`), `UNDO_CAP = 100` (`:33`). Routing note at `:3`. Used at `src/stores/tree.ts:301,339`, `src/features/databases/ViewController.ts:381,448,545`, `src/features/databases/RowPage.tsx:86`, `src/features/lifeapps/WizardSheet.tsx:317`. | No (closures, lost on reload) | Per user action |
| Toast-only undo (`notify.undo`) | 10 feature files, for example transaction delete (`src/features/finance/MoneyHQ/ledger.ts:286`), calendar, capture, rules, LifeOS, chart objects, reminders, editor keymap | No | Per toast. **Not reachable by ⌘Z.** |
| Import undo | `UndoLog` in kv namespace `import.undo` (`crates/emp-store/src/import/mod.rs:31-36`), `import_undo` (`:116`) | Yes | Per import |
| Versions, soft delete, schema versions | `version_create`/`version_restore` (`docs/SPEC.md:2638-2639`), `db_rows_restore` (`:2700`), schema version restore | Yes | Per object |

- ⌘Z routing goes editor first, then sheet, then app stack (`src/stores/undo.ts:3`). The routing is implemented by
  skipping app undo inside `[data-undo-scope]` or contenteditable (`src/app/shortcuts.ts:201-203`, `:268`).
- SPEC §13.4 lists the app stack's intended coverage, including life-app install and import (`docs/SPEC.md:3397`).

### 3.3 Context: where "where am I / what is selected" lives

| Fact | Where it lives | Observable globally? |
|---|---|---|
| Route | `AppRoute` (`src/app/router.ts:13`), `routePageId` (`:118`), `navigate` (`:126`), back/forward stacks (`src/stores/nav.ts:9`), persisted `lastRoute` (`nav.ts:46`) | Yes (zustand) |
| Peek, right panel, palette mode | `src/stores/ui.ts:33-44` | Yes |
| Sheet selection | `GridController.sel` (`src/features/sheets/GridController.ts:173`), shape `Selection {ranges, active, anchor}` (`:74`), `setSel` (`:834`) | No (instance field) |
| Table row selection | `useState<Set<Id>>` (`src/features/databases/views/TableView.tsx:360`) | No (component-local) |
| Editor selection | Each pooled TipTap instance's `state.selection` (`editorPool.ts`) | No (read ad hoc) |
| "Hide numbers" privacy mode | `privacy.toggle` command (`src/app/commands.ts:447`) | Yes |

Read verbs that already exist and are useful for context tiers:
- `page_outline` (`docs/SPEC.md:2624`)
- `page_get_block` (`:2625`)
- `sheet_selection_stats`, one pass over up to 64 rects (`:2752`)
- `search_query` (`:2777`)

### 3.4 Observation
- `StoreEvent` (`crates/emp-store/src/vault.rs:261`) covers tree, page, db and status changes, with row ids and
  dependents. It is forwarded by `StoreEventSink` (`src-tauri/src/events.rs:367`).
- Event names are at `events.rs:13-49`. `page:changed` carries `by_app` (`:95`).
- `db:changed` is coalesced: 16 ms quiet, 80 ms max, 400 ms hold (`events.rs:207-213`). `observe_db_changes` is the
  Rust-side hook (`:222`).
- Jobs report progress at most every 100 ms and cap at 64 running jobs (`src-tauri/src/jobs.rs:20-23`).
- There is no action-level journal. `security_log` (`docs/SPEC.md:2539`) is the only audit-trail precedent.

### 3.5 Preview, validate and guard precedents to reuse

**Preview/apply pairs:**
- `lifeapp_preview` returns a pure `GenerationPlan` (`docs/SPEC.md:2793`).
- `lifeapp_tuneup_preview` returns a `PlanDiff` and `apply` takes `acceptConflicts` (`:2796-2797`).
- `finance_import_preview`/`commit` (`:2843`).
- `finance_rules_apply {dryRun}` returns a sample of changes (`:2872`).
- `db_import_preview` (`:2710`).

**Validators:**
- `db_formula_check` returns `ok`, `type`, an error span and preview values (`:2708`).
- `sheet_eval` (`:2751`).
- `sheet_lint` with rules such as `hardcoded_constant`, `inconsistent_formula`, `ref_error`, `div0` and `circular`
  (`:2754`).

**Optimistic concurrency:**
- `page_save_doc` uses `baseRev` and returns `CONFLICT {currentRev}` (`:2614`).
- `db_rows_update` takes a `baseRev` per row and at most 1,000 rows per call (`:2698`;
  `crates/emp-store/src/repo/rows.rs:50`, `:1450`).

**Writer:**
- There is one SQLite writer thread with a bounded channel (capacity 256). It runs one IMMEDIATE transaction per job,
  folds the integrity manifest before COMMIT, and wraps jobs in `catch_unwind`
  (`crates/emp-store/src/db/writer.rs:1-6`).
- Store entry points are `Store::write` and `write_full` (`vault.rs:935`, `:943`).
- **No API spans several store methods in one transaction.**

**Gates:**
- A re-auth window of 5 minutes (`src-tauri/src/state.rs:481-482`).
- Single-use file grants with a 10-minute TTL (`src-tauri/src/grants.rs:22`, `:30`).
- While the vault is locked, every data command returns `LOCKED` (`docs/SPEC.md:1782`).
- Secret cells are "excluded from search, export, previews and AI" (`docs/SPEC.md:1398`).

**Deterministic parsing:**
- `parseCapture` (`src/features/search/capture.ts:135`) is pure.
- `commitCapture` (`:597`) writes through existing commands. This is the "rules first, model second" pattern.

**Product stance already written down:**
- AI is out of v1 (`docs/SPEC.md:148`).
- The brainstorm says AI is "Proposals only, never auto-apply" (`docs/BRAINSTORM.md:239`).
- It also calls for an AI setup copilot with "schema-validated JSON, diff preview, never auto-apply"
  (`docs/BRAINSTORM.md:403`).

### 3.6 Gaps the design must close
1. Verbs carry no machine-readable schema, effect class or preview.
2. Undo is split across six or more systems. At least 10 user-visible undos are not reachable by ⌘Z, and none survive
   reload except imports, versions and soft deletes.
3. Selection state is private to components, so there is no context snapshot.
4. No action journal exists, so agents cannot verify "what did my call change".
5. No cross-store transaction exists, so multi-step plans need either sagas (compensations) or a new writer batch
   API.

---

## 4. Design 1: a typed action registry in Rust

### 4.1 Goals and non-goals

**Goals:**
- One registry used by palette, shortcuts, automations, the local agent and (optionally) MCP export.
- Schemas generated from Rust types.
- Effect class and reversal declared per action.
- Side-effect-free preview.
- Execute returns undo as data.
- Policy per caller.
- Parity tests with `ALL_COMMANDS`.

**Non-goals:**
- Replacing the 280 IPC commands. Actions *wrap* store methods, and the IPC commands stay as the UI's fast path.
- Routing hot paths through the registry: typing, cell edits during entry, scrolling windows.
- Exposing UI-only commands (theme, sidebar) to the model in v1.

### 4.2 Names and classes

- **Ids** are dotted, verb-last, and map to IPC where one exists:
  - `db.rows.update` maps to `db_rows_update`
  - `sheet.cells.set` maps to `sheet_set_cells`
  - `finance.rules.apply` maps to `finance_rules_apply`
  - `page.move` maps to the tree move
- **Effect**:
  - `Read`: no state change.
  - `Write`: reversible by an exact inverse.
  - `Destructive`: removes or overwrites user data. It is reversible only through trash, versions or snapshots, and
    perhaps only for a while.
  - `External`: leaves the device or touches files or network. Examples: export, Google writes, ICS, opening a URL.
- **Reversal**: `Inverse`, `Trash {days}`, `Version`, `Compensate`, `None`.
- **Agent policy**: `Never`, `Read`, `Propose` (preview required), `ProposeConfirm` (explicit per-item confirm).

### 4.3 Rust sketch (new crate `emp-actions`, no Tauri dependency)

This is a design sketch, not compiled. It follows the house rules: `forbid(unsafe_code)`, no `unwrap` on fallible
paths.

```rust
#![forbid(unsafe_code)]
use schemars::{JsonSchema, Schema};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Effect { Read, Write, Destructive, External }

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "t")]
pub enum Reversal { Inverse, Trash { days: u16 }, Version, Compensate, None }

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentPolicy { Never, Read, Propose, ProposeConfirm }

pub struct ActionSpec {
    pub id: &'static str,              // "db.rows.update"
    pub ipc: Option<&'static str>,     // Some("db_rows_update"); parity-tested against ALL_COMMANDS
    pub version: u16,                  // bump on breaking input change (Notion-style contract versioning)
    pub title: &'static str,           // palette title
    pub summary: &'static str,         // ≤ 120 chars, model-facing; tested for length
    pub keywords: &'static [&'static str],
    pub effect: Effect,
    pub reversal: Reversal,
    pub idempotent: bool,
    pub needs_reauth: bool,            // mirrors COMMAND_FLAGS reauth
    pub agent: AgentPolicy,
    pub max_items: u32,                // reuses validate.rs / MAX_BATCH bounds
}

/// Who is calling. Decides policy, journal attribution and UI treatment.
pub enum Actor {
    User { surface: Surface },                       // palette, menu, shortcut, direct UI
    Automation { rule_id: String },
    Agent { run_id: String, provenance: Provenance }, // provenance = worst trust level of content in context
    External { client: String },                      // MCP client (later, off by default)
}

pub trait Action: Send + Sync + 'static {
    type Input: DeserializeOwned + JsonSchema;
    type Output: Serialize + JsonSchema;

    fn spec(&self) -> &'static ActionSpec;

    /// Like VS Code `when` / palette `when()`: cheap, no I/O beyond cached state.
    fn available(&self, cx: &Cx) -> Availability { Availability::Yes }

    /// MUST be side-effect free (VS Code prepareInvocation rule). Returns the human/agent-facing diff.
    fn preview(&self, cx: &Cx, input: &Self::Input) -> Result<Preview, ActionError>;

    /// Runs inside the caller's write scope; returns the exact inverse as data.
    fn execute(&self, cx: &mut ExecCx, input: Self::Input) -> Result<Executed<Self::Output>, ActionError>;

    /// Optional post-condition used by agents and tests (e.g. re-read rows, lint touched rect).
    fn verify(&self, _cx: &Cx, _out: &Self::Output) -> Vec<Finding> { Vec::new() }
}

pub struct Executed<O> {
    pub output: O,
    pub undo: UndoRecord,
    pub changes: Vec<EntityChange>,     // ref + before_rev + after_rev, feeds the journal
}

/// Undo as data, so it can be journaled, batched, and survive reload.
#[derive(Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", tag = "t")]
pub enum UndoRecord {
    None,
    RowsUpdate { prev: Vec<RowPatch> },          // inverse db_rows_update with baseRev = after_rev
    RowsDelete { ids: Vec<String> },             // undo of create
    RowsRestore { ids: Vec<String> },            // undo of soft delete (db_rows_restore)
    PageRestore { id: String },
    PageMove { id: String, parent: Option<String>, index: u32 },
    PageVersion { owner: String, version_id: String },
    SheetGroup { workbook_id: String, seq: u64 },// points at an emp-sheets UndoGroup (see open question Q1)
    Import { import_id: String },                // import_undo
    LifeAppUninstall { instance_id: String, until_ms: i64 },
    SchemaVersion { database_id: String, version_id: String },
    Batch(Vec<UndoRecord>),                      // applied in reverse order
}

/// Type-erased form used by the registry, the palette bridge, the model adapter and MCP export.
pub trait DynAction: Send + Sync {
    fn spec(&self) -> &'static ActionSpec;
    fn input_schema(&self) -> Schema;   // schemars::schema_for!(Self::Input)
    fn output_schema(&self) -> Schema;
    fn preview_json(&self, cx: &Cx, input: &Value) -> Result<Preview, ActionError>;
    fn execute_json(&self, cx: &mut ExecCx, input: Value) -> Result<Executed<Value>, ActionError>;
}
```

**Why `schemars`.**
- It derives JSON Schema from the same structs serde deserialises.
- It reads `#[serde(...)]` attributes, so `rename_all = "camelCase"` and `deny_unknown_fields` (which becomes
  `additionalProperties: false`) carry over [S49].
- Schema and parser therefore cannot drift.
- Overrides go in `#[schemars(...)]` without changing serde behaviour [S49].

**Errors are model-friendly.** `ActionError` carries:
- a stable code, reusing the IPC codes (`CONFLICT`, `LOCKED`, `REAUTH_REQUIRED`, …)
- a one-line message
- an optional `hint` ("valid columns are …; visible rows are @r1–@r40")

This is the SWE-agent "concise, actionable feedback" rule [S38].

### 4.4 Mapping today's inverses onto `UndoRecord`

| Existing behaviour | Evidence | `UndoRecord` |
|---|---|---|
| Cell/property edit undo via previous values | `ViewController.ts:381` | `RowsUpdate {prev}` |
| Row delete, then `rowsRestore` | `ViewController.ts:448`; `ledger.ts:286` | `RowsRestore {ids}` |
| New row | `ViewController.ts:545` | `RowsDelete {ids}` |
| Page move and page delete | `tree.ts:301`, `:339` | `PageMove`, `PageRestore` |
| Sheet edits | `ops.rs:155-195`, `sheet_undo` `workbooks.rs:993` | `SheetGroup` |
| Imports | `import/mod.rs:116` | `Import {import_id}` |
| Life-app install | `docs/SPEC.md:3397` (§13.4) | `LifeAppUninstall` |

### 4.5 Policy matrix (enforced in `emp-actions`, never by the model)

| Effect | User (UI, palette) | Automation (user-made rule) | Agent, user-initiated, trusted context | Agent, context includes untrusted content | External MCP client (later) |
|---|---|---|---|---|---|
| Read | allow | allow | allow (privacy-filtered §5.5) | allow (privacy-filtered) | deny by default; opt-in per scope |
| Write | allow | allow | **propose → preview → accept** | propose → accept, provenance shown | deny (opt-in later, Write only) |
| Destructive | allow, with the existing 6 s "· Undo" toast (§13.4) | confirm when the rule is created | **per-item explicit confirm** | **deny** | deny |
| External | allow (+reauth where flagged) | only if the rule names it | **deny in the first AI release** | deny | deny |
| Secret values | reveal needs re-auth (`row_secret_reveal`, `SPEC.md:1398`) | never | never | never | never |

**Rationale.**
- Rule of Two [S52]: an agent session that has read untrusted content may not also change state without a human
  gate, and may never communicate externally.
- Lethal trifecta [S51] and the Notion case [S53]: the agent gets no outbound channel at all in the first AI
  release. That means no web search tool, no URL fetch, and no Google write.

### 4.6 Registration and parity

- Use an explicit `pub static REGISTRY: &[&dyn DynAction]` built by a small declarative macro. Avoid link-time
  registration crates: explicit lists are reviewable and match the `ALL_COMMANDS` culture.
- Tests:
  1. Every `ALL_COMMANDS` entry is either `ipc` of some action or listed in `NOT_AN_ACTION` with a reason, such as
     `vault_unlock`, `kv_*`, streaming jobs and window plumbing.
  2. Every `summary` is 120 characters or fewer and every id is unique.
  3. Every `Write` or `Destructive` action has a non-`None` reversal or an explicit waiver.
  4. Input schemas are "model-simple" (§4.8): no `oneOf` deeper than one level, every string has `maxLength`, every
     array has `maxItems`.
  5. `preview` is side-effect free. The test checks the integrity-manifest rev and the journal length before and
     after.
- This adds a sixth place that must agree with SPEC §11.3. Today there are five: `mod.rs`, SPEC, `contract.ts`,
  capabilities and isolation (`mod.rs:1-8`, `:376`). Keep the classification in Rust, next to `ALL_COMMANDS`,
  rather than in a seventh file.

### 4.7 How each surface uses it

| Surface | How |
|---|---|
| Palette | `action_list` returns specs and availability. TS `AppCommand` gains an optional `actionId`. `run` becomes `api.action.run({id, input})` for actions that need no arguments, or opens a typed argument sheet generated from the schema. UI-only commands (theme, sidebar) stay TS-only. |
| Shortcuts | Unchanged. They resolve to palette ids, and so to action ids. |
| Selection menus | Ask for actions available for the current `ContextSnapshot.selection.kind`, like VS Code `when` [S23]. |
| Automations (later) | A rule is a trigger plus a list of action calls, validated against schemas when the rule is saved. |
| Agent | The model adapter (§8) builds a small tool list from specs and schemas, using the LFM tool format [S55]. |
| MCP export (later, off by default) | An `rmcp` server (`#[tool]`, `#[tool_router]`) [S50]. Annotations come from `Effect`: Read gives `readOnlyHint`, Destructive gives `destructiveHint`, External gives `openWorldHint` [S20]. |
| OS integration (optional, much later) | The same specs could generate a Windows actions JSON [S14] or App Intents through a Swift sidecar [S2]. **[U]**: packaging requirements for a Tauri app were not verified. |

New IPC surface. This is post-1.0, because it changes `ALL_COMMANDS` from 280 to 284 and every sync point:
- `action_list({surface?, selectionKind?}) → ActionSpecDto[]`
- `action_preview({id, input}) → Preview`
- `action_run({id, input, idempotencyKey, basis}) → {output, undoToken, changes}`
- `action_undo({undoToken}) → {changes}`

### 4.8 Model-facing schema rules (an interface designed for small models)

1. **Few tools per call.** Retrieve 3–8 relevant actions per request, following ToolRAG [S42] and Less is More [S43].
   Selection uses `keywords`, `summary` and the current surface. Never send all actions.
2. **Flat, enumerated inputs.** Use enums for column and operation names where the set is known from context.
   Constrained decoding handles simple schemas reliably and complex ones unevenly [S47].
3. **Handles instead of ids.** The context snapshot assigns short per-run handles (`@p1`, `@r12`, `@c:B4`). The
   model never sees or types 32-character ids. An unknown handle returns an error that lists the valid range.
   OSWorld shows grounding is where agents fail [S40], and handles remove most of the grounding problem.
4. **Formulas, not values.** Sheet and database actions accept formulas or references. A literal number is accepted
   from the agent only when it was in the user's request or in a Read result. This is enforced in the adapter by
   provenance tagging (§8.3).
5. **Concise outputs.** An output fits the observation budget: counts, handles and at most N sample values.
6. **Versioned.** `spec.version` is part of the tool name the model sees (for example `db_rows_update_v1`), so a
   fine-tuned model and the app can be upgraded independently.

### 4.9 Performance

- The registry is static. Lookup is a `match` or a sorted slice. Schemas are generated once, lazily, and cached as
  JSON strings.
- **When AI is off,** nothing extra runs: no snapshot, no journal reads, no schema generation. The only cost is
  journal append for actions run through the registry, which is one row inserted in the same writer transaction
  (*estimate*: tens of microseconds).
- **Hot paths stay direct.** Grid typing and `sheet_set_cells` during entry keep their current IPC path. The
  registry wraps them only when an agent, automation or palette calls them.
- **Kill criterion:** if wrapping adds more than 5% latency to any perf-gated path in `scripts/e2e` perf specs, that
  path stays unwrapped.

---

## 5. Design 2: the context provider API

### 5.1 Entities and handles

```rust
#[derive(Serialize, Deserialize, JsonSchema, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EntityRef {
    pub kind: EntityKind,   // page | block | database | view | row | workbook | sheet | range | cell
                            // | txn | account | event | reminder | lifeApp
    pub id: String,         // internal id, never shown to the model
    pub rev: Option<i64>,   // rev seen when the snapshot was taken → staleness check at apply
}
```

- Handles (`@r12`) are assigned per agent run in a `HandleTable` that maps handle to `EntityRef`. They are reset on
  each run.
- This mirrors App Intents' entity identifiers for on-screen content [S1] and Windows' typed entity kinds [S14],
  without involving the OS.

### 5.2 Snapshot shape (assembled in TS, resolved in Rust)

The selection lives in the webview (§3.3), so the **pointer** part of the snapshot is assembled there and sent with
the request. Rust resolves **content** on demand and applies budgets and privacy rules.

```ts
// src/app/context.ts (proposed; post-1.0)
export interface ContextSnapshot {
  at: number;                                  // ms
  route: AppRoute;                             // router.ts:13
  surface: 'editor'|'sheet'|'table'|'board'|'calendar'|'money'|'lifeapp'|'home'|'search'|'other';
  focus: EntityRef | null;                     // page / sheet / database view in front
  selection:
    | { kind: 'none' }
    | { kind: 'text'; owner: EntityRef; from: number; to: number; blockIds: string[] }
    | { kind: 'cells'; sheet: EntityRef; ranges: Rect[]; active: { r: number; c: number } } // GridController.ts:74
    | { kind: 'rows'; view: EntityRef; ids: string[] }                                      // TableView.tsx:360
    | { kind: 'blocks'; owner: EntityRef; blockIds: string[] };
  visible?: { kind: 'rows'|'cells'|'blocks'; from: number; to: number; total: number };
  peek?: EntityRef | null;                     // ui.ts:44
  env: { today: string; tz: string; locale: string; currency: string; dayFirst: boolean; hideNumbers: boolean };
  recent: EntityRef[];                         // ≤ 5, from recents store
}

// Providers mirror registerCommands(): a surface registers a pure getter; unregistered on unmount.
export function registerContextProvider(surface: ContextSnapshot['surface'],
  get: () => Partial<ContextSnapshot>): () => void;
export function getContextSnapshot(): ContextSnapshot;   // O(1): reads already-held state only
```

Providers needed:

| Surface | Source of truth | Change needed |
|---|---|---|
| PageView | The pooled editor's `state.selection` | Read on demand. No state change. |
| SheetPage | `GridController.sel` | Read on demand. |
| TableView | Component-local `selected` set | Expose through a ref or a tiny store. Watch re-renders. |
| Calendar, Money | Route plus current filters | Read stores. |

### 5.3 Tiers and token budgets

Token counts are *estimates* at about 4 characters per token in English. They must be measured with the real
tokenizer.

| Tier | Contents | Budget | Source |
|---|---|---|---|
| T0 Pointer | Surface, focus title, selection kind and size, env | ≤ 150 tokens | Snapshot only |
| T1 Shape | Page title and outline (h1–h3). Database schema (names, types, select options) and view filter and sort. Sheet headers, used range, selection dtype summary and stats. | ≤ 600 | `page_outline` (`SPEC.md:2624`), schema cache, `sheet_selection_stats` (`:2752`) |
| T2 Content window | Selected text ± 2 blocks. Selected cells with value **and** formula. Visible rows projected to the columns the task needs, capped at 40 rows. | ≤ 1,500 | `page_get_block` (`:2625`), row and sheet reads |
| T3 On demand | Anything else, only through Read actions such as `search.query` and `rows.query`. Each result is paged (SWE-agent's ~100-line viewer [S38]). | Per call ≤ 800 | `search_query` (`:2777`) |

- **Why tight budgets.** The LFM2.5-1.2B model card lists prefill at 335 tok/s and decode at 70 tok/s on a phone CPU
  (llama.cpp Q4_0), and a 32,768-token context [S55]. At that prefill rate a 2,000-token prompt costs about 6 s cold
  on that device. Laptops are faster, but this was not measured here.
- **Keep prompts warm.**
  - Keep the static prefix (system prompt plus tool list) identical across calls so the runtime can cache its KV.
  - Order context stable → semi-stable → volatile. `tiny-tier.md` §7 and §10 cover the caching mechanics.
- **Budget allocation.** Fill T0 and the mandatory slots first. Then fill greedily by priority per token. Tasks can
  raise T2, but the agent tier never exceeds its configured total (default *estimate* 3,000 tokens for agent planning
  and 1,000 for inline).

### 5.4 Privacy rules (enforced in Rust when content is resolved)

1. **Locked vault means no context.** Every data command already returns `LOCKED` (`docs/SPEC.md:1782`). The
   resolver calls `state.session()?` like every command (`db.rs:651-670`).
2. **Secret cells are never resolved.** They are replaced with `«secret»` (`docs/SPEC.md:1398`).
3. **Locked or private pages** are excluded until unlocked. The brainstorm specifies this for per-page lock
   (`docs/BRAINSTORM.md:395`). The 1.0 page "lock" command (`PageView.tsx:360`) must be checked to see whether it
   means read-only or private. This is open question Q6.
4. **Scope is the current surface.** Widening is a visible Read action: the review shows "Looked at: 3 pages".
   Nothing is gathered in the background. This is the explicit contrast with Recall-style capture [S54].
5. **Hide numbers.** When `privacy.toggle` is on, generated text renders number slots masked, the same as the UI.
6. **No logging of prompts or resolved content** (CLAUDE.md: "Never log secrets"). The journal stores input digests
   and entity refs, not content (§6.2).

### 5.5 Provenance labels (prompt-injection posture)

Every resolved chunk carries `provenance`:

| Provenance | Meaning |
|---|---|
| `user` | Typed in the app |
| `generated` | Life-app or app-generated |
| `imported` | CSV, Markdown, Notion, PDF |
| `synced` | Google, ICS |
| `market` | Quotes |
| `web` | (none in v1) |

`Actor::Agent.provenance` is the worst level present. The policy matrix (§4.5) uses it: imported or synced content
in context turns Destructive into "deny" and leaves External denied. Imported files and synced calendars are exactly
the untrusted-input leg of the trifecta [S51][S53].

---

## 6. Design 3: the observation stream and action journal

### 6.1 Three layers

| Layer | Exists? | Consumer |
|---|---|---|
| `StoreEvent`: tree, page, db and status changes (`vault.rs:261`), forwarded as webview events (`events.rs:367`) with coalescing (`:207-213`) | Yes | UI refresh |
| **ActionJournal**: one record per action execution, appended in the same write transaction | New | Undo tokens, agent verification, audit, opt-in training data |
| **Observation**: compact, model-facing rendering of journal records plus validator findings | New | Agent loop |

For the agent runtime, Rust subscribes in-process to a broadcast of journal records. It does not go through webview
events. `observe_db_changes` (`events.rs:222`) shows the hook style.

### 6.2 Journal record

```rust
pub struct JournalEntry {
    pub seq: i64,                    // monotonic
    pub at_ms: i64,
    pub actor: ActorTag,             // user:palette | automation:<rule> | agent:<run> | external:<client>
    pub action: &'static str,        // "db.rows.update@1"
    pub change_set: Option<String>,  // groups steps of one plan (§7)
    pub input_digest: [u8; 32],      // hash only; content not stored by default
    pub effect: Effect,
    pub changes: Vec<EntityChange>,  // { ref, before_rev, after_rev, op: add|update|remove }
    pub undo: UndoRecord,            // durable → undo survives reload
    pub outcome: Outcome,            // ok | conflict | invalid | denied | failed(code)
    pub ms: u32,
}
```

- **Storage.** A table in the vault database, so it is encrypted with the vault when encryption is on. It is written
  inside the action's writer transaction, so the integrity manifest delta stays consistent (`writer.rs:1-6`).
- **Retention.** A ring of 5,000 entries or 30 days, whichever comes first (*proposal*).

### 6.3 Observation format for the model

The rendering follows ACI style [S38]: short, structured, explicit about empty results, and with hints.

```
ok db.rows.update@1 · 14 rows changed (@r3 @r7 … +12) · col Category: "Uncategorized" → "Groceries" ×14
lint: none
```
```
ok db.rows.query@1 · 0 rows matched (filter: Payee contains "Amazon", Date in Nov 2026). Visible view has 212 rows.
```
```
error CONFLICT sheet.cells.set@1 · B4 changed since you read it (rev 41 → 43). Re-read @c:B4 before writing.
```

### 6.4 Verification loop ("can't make mistakes")

- **Post-conditions per action** through `Action::verify`:
  - Rows update: re-read the changed rows and compare values.
  - Sheet writes: run `sheet_lint` on the touched rects (`SPEC.md:2754`) and `sheet_eval` on spot cells.
  - Formula property: `db_formula_check` (`:2708`).
  - Finance rules: the applied count equals the dry-run count (`:2872`).
- **On a mismatch** the ChangeSet aborts and compensations run. The review stays open and the failing item is
  highlighted.
- **Read-after-write.** The agent may only claim success if the observation says so. The adapter, not the model,
  writes the success toast text.

### 6.5 Opt-in training traces

- For fine-tuning the small model on the user's own patterns, the journal can export, **opt-in and local only**, a
  record of (context T0/T1 digest, proposed plan, the items the user accepted or rejected, and any undo within
  10 minutes).
- Rejections and quick undos are the most valuable negative signal.
- Raw content is never exported without a second explicit opt-in.

---

## 7. Design 4: from a multi-step plan to one previewable, undoable ChangeSet

### 7.1 The plan

The plan is a small DAG of action calls, as in LLMCompiler and TinyAgent [S42]. Later steps can reference earlier
outputs.

```json
[
  {"id":1, "action":"db.columns.add@1", "input":{"view":"@v1","name":"First","type":"text"}},
  {"id":2, "action":"db.columns.add@1", "input":{"view":"@v1","name":"Last","type":"text"}},
  {"id":3, "action":"db.rows.fill@1",   "input":{"view":"@v1","target":"$1.column","formula":"split(prop(\"Name\"),\" \")[0]"}},
  {"id":4, "action":"db.rows.fill@1",   "input":{"view":"@v1","target":"$2.column","formula":"split(prop(\"Name\"),\" \")[1]"}}
]
```

- **Small models are weak at multi-turn tool use** [S44][S45]. So the default is **one-shot planning**: the model
  emits the whole plan at once, constrained by a grammar built from the selected tool schemas. Deterministic code
  handles the dry run.
- **Plans are capped** at 8 steps and 1,000 entities each (`MAX_BATCH`, `rows.rs:50`).

### 7.2 Dry-run strategies

| Strategy | How | Fidelity | Cost and risk | Verdict |
|---|---|---|---|---|
| **A. Compose previews** | Call each action's `preview` in order. Later steps see placeholder handles for earlier outputs (`$1.column`). | Good when every action's preview reuses its execute logic. Risk of divergence. | Cheap. No writer time. | **v1** |
| **B. Shadow transaction** | One writer job runs the real `execute` for all store steps, collects the journal `changes`, then ROLLBACKs. | Exact (same code path). | Holds the single writer (`writer.rs:1-6`). Must be capped, for example 50 ms or 1,000 rows (*estimate*). Needs a "no emit, no cache mutation" mode threaded through repo code for events, search index and caches. Invasive. | **v2**, behind a flag, after a `Store::write_batch` API exists |
| **C. Sheets in memory** | Apply ops to a scratch copy through `transact`, read the results, discard. `Workbook` is not `Clone` (`crates/emp-sheets/src/workbook/mod.rs:177`), but `WorkbookFile` is (`persist.rs:94-96`). Alternatively apply then invert without emitting. | Exact for sheets | Memory equal to one workbook copy. Recalculation time. | v1 for sheet steps |

**Fidelity guard for A.** A property test runs preview, then execute, then compares the journal `changes` against the
preview items for every action. It must be exact. Any action that fails stays `AgentPolicy::Never` until fixed.

### 7.3 The ChangeSet DTO

This is the Rust side of the TypeScript shape in `ambient-ux.md` §7.

```rust
#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ChangeSet {
    pub id: String,
    pub label: String,                 // "Split names in Contacts"
    pub origin: Origin,                // user | rule | agent | suggested
    pub steps: Vec<PlannedStep>,       // action id, input, depends_on
    pub items: Vec<ChangeItem>,        // entity-level diff for the review UI
    pub effect_max: Effect,
    pub guards: Vec<String>,           // item ids needing explicit confirm (Destructive, money writes)
    pub findings: Vec<Finding>,        // lint/formula-check results on the *previewed* state
    pub basis: Vec<EntityRef>,         // every ref+rev read while planning → staleness check
    pub provenance: Provenance,        // worst input trust (§5.5)
    pub expires_at_ms: i64,
}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ChangeItem {
    pub id: String,
    pub target: EntityRef,
    pub op: ItemOp,                    // add | update | remove
    pub before: Option<serde_json::Value>,
    pub after: serde_json::Value,      // engine output, never model text, for computed values
    pub why: Option<String>,           // ≤ 80 chars
    pub step: u16,
    pub conflict: Option<Conflict>,    // edited_by_you (rev moved) | locked | secret
}
```

**Partial accept.** The user can untick items, the same way life-app tune-ups take `acceptConflicts` and
`disabledKeys` (`SPEC.md:2793`, `:2797`). Unticking re-runs the dry run for dependent steps only.

### 7.4 Apply

1. **Re-check the basis.** If any `basis` rev moved, the affected items are marked `conflict` and the review stays
   open. This reuses `baseRev` / `CONFLICT {currentRev}` (`SPEC.md:2614`, `:2698`).
2. **Checkpoint.** Call `version_create` for any page or workbook the set touches (`SPEC.md:2638`).
3. **Execute.**
   - Store steps that support it run in one writer transaction through a new `Store::write_batch(Vec<Job>)` (v2).
   - Until that exists, steps run sequentially and each returns its `UndoRecord`. If step *k* fails, the
     `UndoRecord`s of steps 1..k−1 are applied in reverse. This is a saga.
   - Sheet steps go through `transact`, which already rolls back on error (`ops.rs:509`).
4. **Verify** (§6.4). A failure rolls the whole set back.
5. **Record.** Every journal entry gets the same `change_set` id.
6. **Push one app-stack entry** whose `undo` calls `action_undo({undoToken})`, where the token resolves to
   `UndoRecord::Batch`. The toast reads: "Applied 14 changes · Undo".

External effects never share a ChangeSet with content that has untrusted provenance (§4.5). In the first AI release
they are not allowed in agent ChangeSets at all.

### 7.5 One ⌘Z, and how it coexists with the per-surface stacks

- ⌘Z routing stays as it is: editor, then sheet, then app stack (`undo.ts:3`; `shortcuts.ts:268`).
- **The hard part is undo stacks that already include the change:**
  - **Sheets.** When a ChangeSet edits a workbook, the sheet's own `UndoStack` also receives the group. The batch
    undo must therefore *go through* `sheet_undo` for that group, identified by `seq`, rather than writing inverse
    cells directly. Otherwise the two stacks diverge.
    - Proposal: tag the `UndoGroup` with the change-set key using the existing `key` merge field (`ops.rs:155`,
      `:182`), and have `UndoRecord::SheetGroup` pop exactly that group. If it is no longer on top, refuse with a
      clear message ("Undo the 2 later sheet edits first") instead of corrupting state. This is open question Q1.
  - **Open pages.** When the page is open in an editor, apply its doc change *as an editor transaction*, so TipTap
    history holds it and ⌘Z inside the editor undoes it. When it is closed, apply it with
    `page_save_doc {baseRev}` and undo it with `version_restore`.
- **Durability.** Because `UndoRecord` is data in the journal, the app stack can rehydrate the last N entries after a
  reload. This also fixes today's "closures lost on reload".

---

## 8. Design 5 (AI project): model adapter, accuracy rules and MCP export

### 8.1 Adapter pipeline (all in Rust)

1. Build the snapshot (T0 and T1), then select tools with ToolRAG using `keywords` and `summary` ranked against the
   request. An LFM embedding model is an option [S55] **[U]**; plain BM25 is enough to start.
2. Render the tools into the model's format.
   - LFM2.5 expects a JSON tool list in the system prompt and emits Pythonic calls between `<|tool_call_start|>` and
     `<|tool_call_end|>` by default. JSON calls can be requested instead [S55].
   - LFM2-1.2B-Tool is a non-thinking variant for concise tool calling [S56].
3. Constrain decoding with a grammar compiled from the selected schemas, using llguidance or XGrammar [S46][S48].
   Generated calls are therefore always parseable and schema-valid.
4. Validate again server-side with serde and `deny_unknown_fields`, then preview, observe and present the ChangeSet.
5. Never auto-apply anything that is not Read. That is the product stance at `BRAINSTORM.md:239` and `:403`.

### 8.2 Abstain

Every agent tool list includes `noop.cannot_help {reason: enum}`. The fine-tuned model is trained to pick it. A
calibrated "I can't do that here" is better than a wrong change.

### 8.3 Grounded numbers in text

- When an agent writes prose, such as a summary or an insight line, every number must be a slot. For example:
  `{{@c:B12.value}}`, `{{rows(@v1).count}}`, or `{{sum(@c:B2:B40)}}` evaluated by `sheet_eval`.
- The app renders slots from engine results.
- A literal number in model text that matches no Read result or user input is flagged in the UI, or blocked for
  money and tax surfaces.
- This directly answers "gives me wrong data in spreadsheets": the model never types the figures.

### 8.4 MCP export (optional, later)

- Use `rmcp` [S50] over stdio or a local socket. It is off by default.
- When enabled, it is read-only by default. Each client needs per-scope opt-in. Annotations are derived from
  `Effect` [S20].
- External clients are untrusted by construction [S21], so the §4.5 policy for "External MCP client" applies.
- If the OS proxies connectors (Windows MCP registry [S18]), register there rather than listening on a port.

---

## 9. Security posture in one table

| Threat | Mitigation in this design |
|---|---|
| Prompt injection from imported or synced content | Provenance labels (§5.5). Agents with untrusted context cannot run Destructive actions and never run External ones. Human gate on every write [S52]. |
| Exfiltration | The agent has no outbound tools in the first AI release, so the trifecta's third leg is missing [S51][S53]. |
| Secret leakage | Secrets are never resolved (§5.4). Prompts and content are never logged. Journal stores digests only. |
| Wrong data written | Engines compute, validators check, preview, `baseRev`, verify, one undo (§6.4, §7). |
| Model calls invalid tools | Constrained decoding plus serde `deny_unknown_fields` plus the policy check [S46]. |
| A tool's metadata lies | Effect classes are defined in our code, not by the model or remote servers [S21]. |
| Unbounded work | `max_items`, `MAX_BATCH`, plan cap, writer time cap, job cancellation (`jobs.rs`). |

---

## 10. Groundwork during 1.0 versus later, with honest risk

The memory note (see §16) says 1.0 paused in final verification. At that point scroll paint was 103 ms against a
100 ms limit, and encrypted unlock to Home was 1,580 ms against 1,500 ms. Those numbers may be stale, because other
engineers are re-measuring on this machine now. Even so, they argue for **zero runtime changes before the 1.0 tag**.

| # | Item | Touches | When | Value | Risk | Why |
|---|---|---|---|---|---|---|
| G1 | ADR "Actions, context, undo" in `docs/` (this design, trimmed) | Docs only | **1.0 window** | Aligns future work. Prevents more ad-hoc undo paths. | **None** | No code. Needs the docs owner's agreement under CLAUDE.md ownership. |
| G2 | Convention note: new user-visible writes must return an inverse, and toasts must use `undoable()` rather than bare `notify.undo` | Docs and review checklist | 1.0 window | Stops the gap growing | None | Process only |
| G3 | Test-only classification table: every one of the 280 `ALL_COMMANDS` gets `{effect, reversal, agent}`, and a unit test fails on unclassified commands | `#[cfg(test)]` module next to `commands/mod.rs` | 1.0.x (after the tag) | Forces the inventory early. Becomes the seed of `ActionSpec`. | **Very low.** No runtime code. Cost is reviewing 280 lines and one more drift point. | Classification mistakes are harmless until used |
| G4 | Move the ~10 toast-only undos onto `useUndo` | 10 feature files | 1.0.1 / 1.1 | ⌘Z works consistently. This is a user-visible fix without AI. | **Medium.** It changes behaviour: ⌘Z now undoes transaction deletes. It interacts with own-undo scopes (`shortcuts.ts:201-203`) and with expiry. E2E specs need re-runs. | Behaviour change too late for 1.0 |
| G5 | Read-only context providers (`registerContextProvider`, `getContextSnapshot`) | `GridController`, `TableView` selection lift, PageView | 1.1 | Selection-aware palette commands, such as "Sum selection" and "Delete selected rows", with no AI | **Low–medium.** Lifting `TableView`'s local `Set` can cause re-renders on large tables, so perf specs must re-run. | Non-AI payoff justifies it |
| G6 | Add `schemars` derives to request DTOs | `src-tauri` DTOs, `Cargo.toml` | 1.1 | Schemas for palette argument sheets and tests | **Low** at runtime. Compile time goes up. One new dependency to audit. | Derive only. No behaviour change. |
| G7 | `emp-actions` crate wrapping 15–30 high-value commands (rows, pages, sheets, finance rules). Palette consumes `action_list`. | New crate, 4 new IPC commands, SPEC, `contract.ts`, capabilities, isolation, mock | 1.1 | One verb layer for palette, automations and AI | **Medium.** Six sync points. Mock parity. Risk of drift from the IPC handlers unless both call the same store method. | Core of the plan |
| G8 | `action_journal` table plus durable `UndoRecord`; app stack rehydrates after reload | `emp-store` migration, writer | 1.2 | Undo survives reload. Audit. Agent verification. | **Medium.** A schema migration in encrypted vaults. Integrity-manifest interplay. Write amplification on hot paths, so journal only registry-routed calls. | Needs migration tests |
| G9 | Preview-fidelity property tests (§7.2 guard) | Tests | With G7 | Proves "preview = apply" | Low | Tests only |
| G10 | `Store::write_batch` (several jobs, one IMMEDIATE transaction) and shadow-transaction preview | Writer core | AI project | Exact previews. Atomic multi-step apply. | **High.** Single-writer contention and perf targets. Needs a "no emit" mode through repo code. | Defer until A-strategy limits are actually hit |
| G11 | Sheet `UndoGroup` tagging for ChangeSets (Q1) | `emp-sheets` | AI project | Correct one-⌘Z across stacks | **Medium–high.** Subtle ordering bugs. | Needs design review |
| G12 | Model adapter: ToolRAG, LFM format, llguidance, handles, grounded-number slots | New crate | AI project | Agent tier | **High.** New runtime, memory and latency. Quality depends on fine-tuning. | AI scope |
| G13 | MCP export through `rmcp`, off by default | New optional crate | After AI alpha, if ever | Interop | **High** on security. Adds an attack surface. | Only if users ask |
| G14 | OS registration (Windows App Actions, App Intents sidecar) | Packaging | Much later | System-wide reach | **High.** Platform churn; packaging **[U]**. | Optional |

**Recommendation.**
- Do G1–G2 now.
- Do G3 right after the tag.
- G4–G7 form a 1.1 "consistent undo and smarter palette" release that stands on its own without AI.
- Everything from G8 onwards is planned with the AI project.

---

## 11. Phased roadmap, metrics and kill criteria

| Phase | Ships | Success metrics | Kill or redesign trigger |
|---|---|---|---|
| 1.0 (now) | G1, G2 | n/a | n/a |
| 1.0.x | G3 | 100% of commands classified | n/a |
| 1.1 (no AI) | G4–G7, G9 | (1) Every user-visible undo is reachable by ⌘Z (from 10 toast-only to 0). (2) The 30 most-used palette commands are backed by actions. (3) Preview equals apply in 100% of property cases. (4) Perf specs unchanged within noise. | Any perf-gated path regresses more than 5%: unwrap it. Fidelity below 100% for an action: it stays `Never` for agents. |
| 1.2 | G8 | Undo survives reload for registry actions. Journal overhead ≤ 0.2 ms per action (*target*). | Migration failure on any test vault: stop |
| AI alpha (off by default) | G10–G12 on 1–2 surfaces (selection verbs in sheets and databases) | (1) Schema-valid calls 100% (by construction). (2) Golden-task success. (3) Proposal acceptance rate. (4) Undo-within-10-min after accept (wrong-change proxy) below 5%. (5) Zero secret or locked-content leaks in the red-team set. (6) T0+T1 snapshot ≤ 10 ms (*target*). | Undo-after-accept above 15%, or any leak: pull the feature |

---

## 12. Risks

1. **Over-abstraction and a second API surface.** There are already five sync points for commands (`mod.rs:1-8`).
   The registry adds a sixth. Mitigations: keep classification next to `ALL_COMMANDS` in Rust, make actions call the
   same store methods as the IPC handlers, and add parity tests.
2. **Preview/apply divergence.** Two code paths could disagree and destroy trust. Mitigations: fidelity property
   tests now, shadow transactions later.
3. **Undo interleaving.** Three live stacks (TipTap, sheets, app) plus durable tokens can undo the wrong thing.
   Mitigation: refuse rather than guess (§7.5).
4. **Hot-path overhead.** Keep typing and cell entry off the registry, and gate this with perf specs.
5. **Prompt injection through imports and syncs.** Mitigations: provenance labels, no outbound tools, human gates
   [S51][S52][S53]. Defences can be bypassed by adaptive attacks, so the structural limits matter most.
6. **Small-model reliability.** Multi-turn tool use is weak in 1–3B models [S44][S45]. Mitigations: one-shot plans,
   few tools, abstain, deterministic dry run.
7. **Schema complexity breaking constrained decoding** [S47]. Mitigation: the "model-simple" schema test (§4.6).
8. **Privacy perception.** Even local AI that "watches" the screen draws criticism [S54]. Mitigations: on-demand,
   scoped context; a visible "looked at" list; off by default.
9. **Scope creep toward an AI-centred app.** Mitigation: each phase must justify itself without AI (1.1 is all
   non-AI value).
10. **Platform docs churn** (App Intents, AppFunctions and Windows actions are all moving; [S8], [S13]). Mitigation:
    keep OS integration optional and generated from the registry.

## 13. Open questions

- **Q1.** Should sheet undo groups become durable and addressable (`seq`), so that a ChangeSet undo can target
  exactly its group after other edits? Today `UndoStack` is in memory per workbook (`ops.rs:164`).
- **Q2.** Should UI-only TS commands (navigation, view toggles) register as `ui.*` actions with the same metadata, so
  that automations and agents can, for example, "open the Budget view"? The proposal is yes, executed in the webview
  and with `Effect::Read`.
- **Q3.** Journal retention, and whether the journal is included in export and backup. Proposal: excluded from
  export, included in encrypted vault backups.
- **Q4.** Is there an automation engine in the 1.x scope, and what triggers would it support (time, `db:changed`,
  import finished)?
- **Q5.** Who owns `emp-actions`: the store team or the shell team? It touches both.
- **Q6.** What does the 1.0 page "lock" command (`PageView.tsx:360`) mean: read-only or private? This decides whether
  locked pages are excluded from context (§5.4).
- **Q7.** Will the agent tier ever get network tools, for example "look up a ticker"? If so, which session isolation
  satisfies the Rule of Two [S52]? For example, a separate session with no private data.
- **Q8.** Should OS-level exposure (Windows App Actions, App Intents) be a goal at all for a privacy-first desktop
  app?

## 14. Cross-team requests

None are needed for 1.0. If G1 is accepted, the docs owner should add `docs/adr/` (or the equivalent) and the review
checklist line from G2.

---

## 15. Sources

**Apple**
- [S1] Providing contextual cues to Apple Intelligence and Siri. https://developer.apple.com/documentation/appintents/providing-contextual-cues-to-apple-intelligence-and-siri
- [S2] App Intents updates. https://developer.apple.com/documentation/updates/appintents
- [S3] App schema domains. https://developer.apple.com/documentation/appintents/app-schema-domains
- [S4] UndoableIntent. https://developer.apple.com/documentation/appintents/undoableintent
- [S5] AppIntent.requestConfirmation(). https://developer.apple.com/documentation/appintents/appintent/requestconfirmation()
- [S6] SnippetIntent. https://developer.apple.com/documentation/appintents/snippetintent ; WWDC25 session 275 (App Intents; title not re-checked). https://developer.apple.com/videos/play/wwdc2025/275
- [S7] Developer forums: Confirmation, permissions, and reversibility for agentic actions. https://developer.apple.com/forums/thread/833656
- [S8] Developer forums report on `NSUserActivity` and iOS 27 beta (single report). https://developer.apple.com/forums/thread/838329
- [S9] Background only, not relied on for specific claims: WWDC26 App Intents material. https://developer.apple.com/videos/play/wwdc2026/343/ and https://developer.apple.com/wwdc26/240
- [S10] Foundation Models Tool and Generable. https://developer.apple.com/documentation/foundationmodels/tool ; https://developer.apple.com/documentation/foundationmodels/generable
- [S11] Apple Intelligence Foundation Language Models tech report 2025. https://arxiv.org/pdf/2507.13575 **[U]**

**Android**
- [S12] Android AppFunctions. https://developer.android.com/ai/appfunctions
- [S13] Android Developers Blog, Feb 2026, "The intelligent OS: making AI agents…". https://android-developers.googleblog.com/2026/02/the-intelligent-os-making-ai-agents.html

**Windows**
- [S14] App Actions on Windows, actions JSON schema. https://learn.microsoft.com/en-us/windows/ai/app-actions/actions-json (the newer localized revision lists Table and Contact: https://learn.microsoft.com/da-dk/windows/ai/app-actions/actions-json)
- [S15] App Actions overview. https://learn.microsoft.com/windows/ai/app-actions
- [S16] Windows.AI.Actions namespace. https://learn.microsoft.com/en-us/uwp/api/windows.ai.actions
- [S17] Manage Click to Do. https://learn.microsoft.com/windows/client-management/manage-click-to-do
- [S18] MCP on Windows. https://learn.microsoft.com/windows/ai/mcp/
- [S19] Windows Developer Blog, Ignite 2025. https://blogs.windows.com/windowsdeveloper/2025/11/18/ignite-2025-furthering-windows-as-the-premier-platform-for-developers-governed-by-security

**MCP**
- [S20] MCP specification 2025-11-25, Tools. https://modelcontextprotocol.io/specification/2025-11-25/server/tools **[U: host not fetchable; via search summary]**
- [S21] MCP blog, Tool annotations (2026-03-16). https://blog.modelcontextprotocol.io/posts/2026-03-16-tool-annotations/
- [S22] MCP 2026-07-28 changelog and announcement. https://modelcontextprotocol.io/specification/2026-07-28/changelog ; https://blog.modelcontextprotocol.io/posts/2026-07-28/ **[U]**

**VS Code**
- [S23] When clause contexts. https://code.visualstudio.com/api/references/when-clause-contexts
- [S24] Commands. https://code.visualstudio.com/api/extension-guides/command
- [S25] Language model tools. https://code.visualstudio.com/api/extension-guides/ai/tools

**Figma**
- [S26] figma.commitUndo. https://developers.figma.com/docs/plugins/api/properties/figma-commitundo
- [S27] figma.on (selectionchange, documentchange). https://developers.figma.com/docs/plugins/api/properties/figma-on
- [S28] Accessing the document. https://developers.figma.com/docs/plugins/accessing-document/
- [S29] Forum: single undo for multiple operations. https://forum.figma.com/archive-21/enable-a-single-undo-for-multiple-operations-31082

**Raycast**
- [S30] Raycast AI extensions concepts. https://developers.raycast.com/ai/learn-core-concepts-of-ai-extensions
- [S31] Raycast Tool API. https://developers.raycast.com/api-reference/tool
- [S32] Raycast manual, AI extensions. https://manual.raycast.com/ai-extensions

**Notion and Linear**
- [S33] Notion upgrade guide 2025-09-03. https://developers.notion.com/docs/upgrade-guide-2025-09-03
- [S34] Notion changes by version. https://developers.notion.com/reference/changes-by-version
- [S35] Linear GraphQL API. https://developers.linear.app/docs/graphql/working-with-the-graphql-api
- [S36] Linear webhooks. https://linear.app/developers/webhooks

**Agent research and benchmarks**
- [S37] SWE-agent paper. https://arxiv.org/abs/2405.15793 **[U]**
- [S38] SWE-agent ACI background. https://princeton-nlp.github.io/SWE-agent/background/aci
- [S39] SWE-agent, NeurIPS 2024. https://papers.neurips.cc/paper_files/paper/2024/hash/5a7c947568c1b1328ccc5230172e1e7c-Abstract-Conference.html
- [S40] OSWorld. https://rhythmcao.github.io/publication/2024-osworld/2024-osworld.pdf
- [S41] OSWorld-Human. https://arxiv.org/html/2506.16042v1 **[U]**
- [S42] TinyAgent. https://arxiv.org/abs/2409.00608 ; https://bair.berkeley.edu/blog/2024/05/29/tiny-agent
- [S43] Less is More: tool selection for edge LLMs. https://arxiv.org/abs/2411.15399 **[U]**
- [S44] BFCL leaderboard https://gorilla.cs.berkeley.edu/leaderboard ; Epoch AI review https://epoch.ai/benchmarks/berkeley-function-calling-leaderboard/review
- [S45] TinyLLM study of small-model function calling. https://arxiv.org/pdf/2511.22138 **[U]**

**Constrained decoding and Rust crates**
- [S46] XGrammar. https://arxiv.org/html/2411.15100v1 **[U]**
- [S47] JSONSchemaBench. https://arxiv.org/html/2501.10868v3 **[U]**
- [S48] TensorRT-LLM guided decoding blog (llguidance backend). https://nvidia.github.io/TensorRT-LLM/1.4.0rc4/blogs/tech_blog/blog12_Combining_Guided_Decoding_and_Speculative_Decoding.html
- [S49] schemars. https://docs.rs/schemars/latest ; https://docs.rs/crate/schemars/1.2.2
- [S50] rmcp (official Rust MCP SDK). https://docs.rs/crate/rmcp/3.5.1

**Security and privacy**
- [S51] The lethal trifecta. https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/
- [S52] Meta, Agents Rule of Two. https://ai.meta.com/blog/practical-ai-agent-security/
- [S53] Notion 3.0 agent exfiltration: https://simonwillison.net/2025/Sep/19/notion-lethal-trifecta ; https://schneier.com/blog/archives/2025/09/abusing-notions-ai-agent-for-data-theft.html ; Notion's response: https://www.notion.com/en-gb/help/how-notion-protects-against-prompt-injection-risks
- [S54] Recall criticism: https://www.kaspersky.com/blog/recall-2025-risks-benefits/53407/ ; https://www.geekwire.com/2026/one-year-after-its-rocky-launch-microsofts-windows-recall-still-raises-security-red-flags/
- [S57] Exploiting web search tools of AI agents for data exfiltration. https://arxiv.org/abs/2510.09093 **[U]**

**Models**
- [S55] LiquidAI LFM2.5-1.2B-Instruct model card (tool format, 32,768 context, CPU/NPU throughput table). https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct
- [S56] LiquidAI LFM2-1.2B-Tool model card. https://huggingface.co/LiquidAI/LFM2-1.2B-Tool

---

## 16. Provenance notes

**From memory** (repository memory note on the 1.0 pause; read-only):
- 1.0 work paused on 2026-12-08, mid fix round 5, in final verification.
- At that point, scroll paint measured 103 ms against a 100 ms limit, and encrypted unlock to Home measured 1,580 ms
  against 1,500 ms.

These facts are used only to argue for no runtime changes before the tag (§0, §10). They may be stale.

**Unverified** (**[U]**):
- Anything read only through search summaries because `modelcontextprotocol.io` and `arxiv.org` were unreachable.
- Specific arXiv numbers.
- Platform packaging requirements for registering a Tauri app with Windows App Actions or App Intents.
- Every *estimate* label: token counts, journal overhead, latency targets.

**Codebase claims** were read from the working tree on 2026-12-15 and cited `path:line`. Nothing in the repository
was modified.

---

## Fact-check

Date: 2026-12-15. Fact-checker: a separate subagent that only read the repository, at WIP commit `b66c83c`. I appended this section and did not edit anything above it.

**Method.**
- I re-read every codebase citation that a plan would rest on, at the cited `path:line`, and then read the code around it.
- For outside claims I used primary pages where the network allowed it:
  - Hugging Face model cards, `LICENSE` files and the models API
  - arXiv papers through their `huggingface.co/papers/<id>.md` mirrors
  - the crates.io API
  - `raw.githubusercontent.com`
  - `blog.modelcontextprotocol.io`
- These hosts refused direct fetches: `docs.rs`, `modelcontextprotocol.io`, `arxiv.org`, `learn.microsoft.com`, `code.visualstudio.com` and `ai.meta.com`. For those claims I fell back to search-result excerpts and I mark them as such.
- I downloaded no model weights and ran no builds.

**Verdict in one paragraph.** The codebase survey is accurate. Every `path:line` I spot-checked (about 45) points at what the report says. The architecture still holds: one typed verb layer, engines compute every value, preview before apply, one undo, and no outbound tools. Five things need fixing before a plan depends on this report:
1. **The model target is out of date.** Liquid shipped **LFM3** on 2026-10-23. It uses a different tool-call format, has its own built-in tool search, and has a 256K context window. LFM2.5's Pythonic format should not be the adapter target.
2. **Licence.** All the Liquid models named here use the **LFM Open License v1.0**. Commercial use is licensed only for companies under **US$10M** in annual revenue. The report never mentions this.
3. **"Model schemas that cannot drift" is overstated.** Schemas derived from the existing DTOs are not "model-simple": the row-values map is keyed by opaque property ids and holds a 21-variant tagged enum. Model-facing schemas have to be projected per surface, and that projection is itself a new place that can drift.
4. **Store methods do not compose into one transaction.** Even a single `db_rows_update` can run several transactions and emits events after each one. The sketch's "execute inside the caller's write scope" does not match how the store works today.
5. **Sheet undo is less durable than "in memory per workbook" suggests.** The engine cache holds at most 8 workbooks (LRU), is dropped on lock and on a failed operation, and keeps at most 200 undo groups. So a `SheetGroup {seq}` undo token can silently refer to a stack that no longer exists.

### F.1 Claims checked

Status key: ✅ confirmed · ✏️ corrected · ❓ unverifiable here.

| # | Claim in the report | Status | What the source actually shows |
|---|---|---|---|
| 1 | `ALL_COMMANDS` lists 280 IPC names (`mod.rs:44`), with a count test at `:376`. Five places must stay in sync (`mod.rs:1-8`). | ✅ | `assert_eq!(ALL_COMMANDS.len(), 280)` is at `src-tauri/src/commands/mod.rs:376`, and a grep finds 280 string entries. The header (`mod.rs:8-9`) names `build.rs`, `capabilities/main.json` and the isolation hook. `mod.rs:43` adds `contract.ts`, which a unit test checks. A further test parses SPEC §11.3. That makes five. |
| 2 | Palette `AppCommand` entries are opaque closures with `when?: () => boolean` and no schema or effect metadata (`commands.ts:25-38`). | ✅ | `src/app/commands.ts:25-38`. `listCommands`/`runCommand` are at `:89` and `:94`. Feature registrations are at `PageView.tsx:363-371` and `SheetPage.tsx:66-72`. |
| 3 | About 10 toast-only undos (`notify.undo`) that ⌘Z cannot reach. | ✏️ | `notify.undo` appears at **10 call sites in 9 feature files** (plus `undoable()` itself, `undo.ts:108`). None of the 9 files touch `useUndo`. However, `editor/extensions/keymap.ts:80` undoes through `editor.commands.undo()`, which is TipTap history, so **⌘Z in the editor does reach it**. That leaves **9 truly toast-only sites in 8 files**. The report **missed** one more gap: import undo is only a button in `ImportDialog.tsx:253` and is not on the ⌘Z stack, although SPEC §13.4 lists "import (`import_undo`)" as an app-stack action (`docs/SPEC.md:3406`). |
| 4 | The sheets `UndoStack` is "the right model" (`transact` with inverses and rollback at `ops.rs:509`, keyed merge at `:182`) and lives "in memory per workbook" (`:164`). | ✏️ | The model is as described: rollback on error at `ops.rs:520-529`, keyed merge at `:182-190`. Durability is weaker than stated: <br>• The stack is capped at `UNDO_GROUPS = 200` (`crates/emp-sheets/src/limits.rs:38`). <br>• It lives inside a cached engine, and there are at most `MAX_CACHED_ENGINES = 8` per session, evicted LRU (`crates/emp-store/src/repo/workbooks.rs:41`, `:785-789`). <br>• All engines are dropped on lock (`workbooks.rs:756-759`, `sheets_drop_cache`). <br>• An engine is evicted after any failed operation (`workbooks.rs:816-817`). <br>So a 9th open workbook or a lock wipes a workbook's sheet undo. Q1 and `UndoRecord::SheetGroup {seq}` need a "group gone" path, which should fall back to the `version_create` checkpoint from §7.4. |
| 5 | Selection state is private to components. | ✅ | `GridController.sel` is at `src/features/sheets/GridController.ts:173`, with the `Selection` interface at `:74` and `setSel` at `:834`. `TableView.tsx:360` has `useState<Set<Id>>`. The editor pool is an LRU of 8 (`editorPool.ts:3`, `:15`). |
| 6 | No API runs several store operations in one transaction: a single writer, a bounded channel of 256, and one IMMEDIATE transaction per job. | ✅, with a caveat the report missed | `crates/emp-store/src/db/writer.rs:1-6`, `:21` (`QUEUE_CAPACITY = 256`) and `vault.rs:935-948`. The caveat: **even one public store method can span several transactions**. `db_rows_update` does a read transaction (`rows.rs:1458`), a write transaction (`rows_update_values`, `:1501`/`:1549`), and then **one write transaction per secret cell** (`db_row_secret_set`/`clear`, `:1510-1512`, `:1521-1546`). Each emits `db_changed_rows` after it commits. Actions therefore cannot "run inside the caller's write scope" (§4.3 sketch) unless store methods are split into transaction-level cores plus post-commit effects. That makes G10 bigger than the report's "High" suggests. |
| 7 | `schemars` reads serde attributes, so the existing strict IPC DTOs yield model and palette schemas "that cannot drift". | ✏️ | The library half is ✅. The schemars docs state that `#[serde(deny_unknown_fields)]` sets `additionalProperties: false` ([attributes.md](https://raw.githubusercontent.com/GREsau/schemars/master/docs/_includes/attributes.md)). The latest version is **1.2.3 (2026-10-12)**, not 1.2.2 ([crates.io API](https://crates.io/api/v1/crates/schemars)). The conclusion is overstated: <br>• `RowUpdate.values` is `BTreeMap<Id, Option<CellValue>>` (`crates/emp-store/src/query/model.rs:785-793`). <br>• `CellValue` is a 21-variant tagged enum (`model.rs:149-171`). <br>• The derived schema is therefore a `oneOf` forest keyed by opaque ids, which **fails the report's own "model-simple" test** (§4.6 #4) and its "enums for column names" rule (§4.8 #2). <br>Model-facing schemas must be generated at run time from the database schema and the current surface, using column names as enums and one scalar type per column. That generator is a seventh place that can drift, so it needs its own parity test. `schemars` still suits palette argument sheets and tests. |
| 8 | The preview, validator and concurrency precedents exist (SPEC lines). | ✅ | Spot-checked `docs/SPEC.md:2614`, `:2638-2639`, `:2698`, `:2700`, `:2708`, `:2710`, `:2751-2754`, `:2793`, `:2796-2797`, `:2843`, `:2872`, `:1398`, `:1782` and `:148`. All match. `BRAINSTORM.md:239`, `:395` and `:403` match too. |
| 9 | Q6: it is unknown whether the 1.0 page "lock" means read-only or private. | ✏️ (answerable) | `page.lock` toggles `flags.locked` (`src/features/editor/PageView.tsx:370`), and `readOnly = !!meta?.flags.locked …` (`PageView.tsx:130`). It means **read-only**. It is not the brainstorm's "separate key, excluded from search/AI" lock (`BRAINSTORM.md:395`), which is not implemented. Policy implication: locked pages may stay in **Read** context, but every agent **Write/Destructive** action on them must be denied. |
| 10 | The LFM2.5-1.2B-Instruct card lists 335 tok/s prefill and 70 tok/s decode on a Galaxy S25 Ultra CPU (llama.cpp Q4_0), with a 32,768-token context. "Laptop figures were not measured here." | ✏️ | The numbers ✅ ([card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct), measured at 1K prefill and 100 decode). The card **does** give laptop-class figures: <br>• Snapdragon X Elite NPU (NexaML): 2,591 tok/s prefill and 63 tok/s decode. <br>• "239 tok/s decode on AMD CPU". <br>So the phone-CPU "about 6 s for 2,000 tokens" is a worst case, not the expected laptop figure. It still has to be measured on the 8–16 GB iGPU target. HF lists `createdAt` as 2026-01-06. |
| 11 | Adapter target: LFM2.5 Pythonic calls between `<|tool_call_start|>` and `<|tool_call_end|>` (with JSON optional). LFM2-1.2B-Tool is a non-thinking, concise tool caller. | ✏️ (stale) | Both are true of those cards ([LFM2.5](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct) lines 102-103; [LFM2-1.2B-Tool](https://huggingface.co/LiquidAI/LFM2-1.2B-Tool)). But **LFM3-1.7B** appeared on HF on **2026-10-23** ([card](https://huggingface.co/LiquidAI/LFM3-1.7B)): <br>• **XML** tool calls (`<tool_call><function=…>`) <br>• native **deferred tools and tool search** (`defer_loading=True` plus `tool_reference`), which is ToolRAG built into the chat template <br>• a **256K** context <br>• reasoning **on by default**; the card says `enable_thinking=False` "can be inconsistent" <br>• it needs an "LFM3-compatible llama.cpp build" <br>• the card itself says it is "not recommended for … complex multi-step reasoning" <br>Vendor-reported results: BFCL V4 **71.39** against Qwen3.5-9B at 62.83, and ToolSandbox 80.36. The adapter must not hard-code one model's call syntax. |
| 12 | MCP annotations are untrusted hints, and `destructiveHint` defaults to true. | ✅ | The [MCP blog, 2026-03-16](https://blog.modelcontextprotocol.io/posts/2026-03-16-tool-annotations/) says annotations are hints and untrusted unless the server is trusted, and that `destructiveHint` defaults to true. A tool with no annotations is also assumed to be **open-world** and non-idempotent. Five SEPs are open, including `secretHint` and `trustedHint`. The spec page itself was not fetchable. |
| 13 | The MCP 2026-07-28 revision is stateless and adds a tasks extension (marked [U]). | ✅ (search excerpts) | Excerpts from the official [blog post](https://blog.modelcontextprotocol.io/posts/2026-07-28/) and [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) say it removes the initialize handshake and `Mcp-Session-Id`, moves tasks into the `io.modelcontextprotocol/tasks` extension, and deprecates Roots, Sampling and Logging. I did not fetch the pages directly. |
| 14 | OSWorld: agents solve 12.24% of tasks against 72.36% for humans, and fail on grounding. | ✅ (dated) | [arXiv 2404.07972 via HF](https://huggingface.co/papers/2404.07972). These are **2024 baselines**: the project now points to OSWorld 2.0, and later agents score far higher ([os-world.github.io](https://os-world.github.io)). The design point still holds for a 1–2B model (handles, not pixels). The plan should not present 12% as the current state of the art. |
| 15 | TinyAgent with ToolRAG reaches 80.06% against 79.08% for GPT-4-Turbo, on the authors' own benchmark. | ✅ | [TinyAgent](https://arxiv.org/abs/2409.00608), [repo](https://github.com/SqueezeAILab/TinyAgent). The repo also says the open models were tuned only on its own toolset. On BFCL, TinyAgent-1.1B scores about 19.7% overall and 0% multi-turn ([TinyLLM §IX](https://huggingface.co/papers/2511.22138)). It is strong in-domain and generalises poorly, which is an argument *for* fine-tuning on our own action set. |
| 16 | The TinyLLM study reports 55.62% for xLAM-2-3B and 8.38% for Qwen3-1.7B on multi-turn. | ✏️ | 55.62% for xLAM-2-3b-fc-r ✅. The paper **contradicts itself** on the rest: <br>• §IX-A gives Qwen3-1.7B **16.88%** and xLAM-2-1b **8.38%**. <br>• §IX-D gives Qwen3-4B 16.88%, Qwen3-1.7B 8.38% and xLAM-2-1b 35.25%. <br>The Qwen runs were *prompt-mode* function calling, not native. Cite only the direction ("multi-turn collapses below about 3B"), not the 8.38% figure ([HF mirror](https://huggingface.co/papers/2511.22138)). |
| 17 | "Less is More": fewer tools improve success, with up to 70% less execution time and 40% less power. | ✅ | The abstract of [arXiv 2411.15399](https://huggingface.co/papers/2411.15399) says exactly this. Its tool selection uses an MPNet embedding with 768 dimensions, which fits the report's "BM25 first, embeddings optional". |
| 18 | Constrained decoding: XGrammar is "nearly free", JSONSchemaBench shows uneven coverage, and llguidance is a TensorRT-LLM backend. | ✏️ (nuance) | <br>• XGrammar's "near-zero overhead" is for **GPU serving**, where mask computation overlaps GPU work (H100) ([XGrammar](https://huggingface.co/papers/2411.15100)). That overlap does not apply to CPU-only laptops. <br>• The better primary source for us is the [llguidance README](https://raw.githubusercontent.com/guidance-ai/llguidance/main/README.md): about **50 µs of single-core CPU time per token mask** with a 128k vocabulary. It has been merged into **llama.cpp (b4613)**, vLLM, SGLang and Chromium. <br>• JSONSchemaBench ✅: the best framework covers about twice as many schemas as the worst, constrained decoding was up to 50% faster, and task quality rose by up to 4% ([paper](https://huggingface.co/papers/2501.10868)). Its authors include the Guidance team, whose framework comes out best, so note the conflict of interest. |
| 19 | Figma: "no documented way to group many operations into one step". | ✏️ | The reverse is true. Figma's docs say plugin actions are **not committed to undo history by default**, so they undo together, and `figma.commitUndo()` *splits* them into steps ([docs](https://developers.figma.com/docs/plugins/api/properties/figma-commitundo), via search excerpt). The real pain is that fine control is unreliable ([forum](https://forum.figma.com/archive-21/enable-a-single-undo-for-multiple-operations-31082)). Lesson L5 survives in a softer form. |
| 20 | Memory: 1.0 paused with scroll paint at 103 ms (limit 100) and unlock at 1,580 ms (limit 1,500). | ✏️ | The memory note calls these the **idle baseline *before* fix round 5**. It also says scroll-paint and unlock→Home fixes were **done**, and that final release perf runs were in progress at the pause. Current status is unknown; I re-measured nothing. The "no runtime changes before the tag" conclusion still stands. |

**Other spot checks, all ✅:**
- Single-use file grants with a 10-minute TTL (`grants.rs:22`).
- Re-auth window of 5 minutes (`state.rs:481`).
- `db:changed` coalescing of 16, 80 and 400 ms (`events.rs:207-213`).
- Jobs report progress every 100 ms and cap at 64 running (`jobs.rs:20-23`).
- `MAX_BATCH = 1_000` (`rows.rs:50`).
- `validate.rs:9-19` bounds.
- `COMMAND_FLAGS` (`contract.ts:656`).
- `PlanDiff` (`types.ts:975`).
- `parseCapture`/`commitCapture` (`capture.ts:135`, `:597`).
- `import_undo` and `UndoLog` (`import/mod.rs:29-37`, `:114-118`).
- ⌘Z scope skip (`shortcuts.ts:201-203`, `:268`).

**Outside sources checked by search excerpt only:**
- ✅ Windows actions JSON entity kinds include `Table` (a 2-D string table, schema v3) and `Contact` (input-only), plus `StreamingText` and `RemoteFile` ([actions-json](https://learn.microsoft.com/en-us/windows/ai/app-actions/actions-json)).
- ✅ Apple `UndoableIntent.undoManager`, listed in Apple's June 2026 updates ([doc](https://developer.apple.com/documentation/appintents/undoableintent)).
- ✅ VS Code `prepareInvocation` returns `confirmationMessages` ([guide](https://code.visualstudio.com/api/extension-guides/ai/tools)). "Side-effect-free" is the report's own rule, not documented wording.
- ✅ Meta's Rule of Two (31 Oct 2025): [A] untrusted input, [B] sensitive data, [C] state change or external communication ([post](https://ai.meta.com/blog/practical-ai-agent-security/)).
- ✅ The Notion 3.0 hidden-PDF exfiltration through web search; Notion's admin switch to turn off web access ([Willison](https://simonwillison.net/2025/Sep/19/notion-lethal-trifecta), [Notion help](https://www.notion.com/en-gb/help/how-notion-protects-against-prompt-injection-risks)).
- ✅ Raycast per-tool `confirmation`. Evals now live in `ai.yaml`; `package.json` was the older location ([concepts](https://developers.raycast.com/ai/learn-core-concepts-of-ai-extensions)).
- ✅ Android `EXECUTE_APP_FUNCTIONS`, on Android 16+. Gemini integration was a private preview as of May 2026 ([overview](https://developer.android.com/ai/appfunctions)).
- ✅ SWE-agent at 12.47% (286 of 2,294 tasks, GPT-4 Turbo) ([HF mirror](https://huggingface.co/papers/2405.15793)).
- ✏️ `rmcp` is at **3.14.0 (2026-12-14)**, not 3.5.1, and releases come out roughly weekly ([crates.io API](https://crates.io/api/v1/crates/rmcp)). That is a maintenance cost for G13.
- ❓ Recall criticism a year on, Windows MCP registry containment, Apple forum threads S7/S8, Click to Do internals: not re-checked.

### F.2 What the research missed or got wrong

1. **The model generation moved on (LFM3, October 2026).** See row 11. Consequences:
   - Build the adapter around a **model-agnostic tool IR**: name, flat args and a grammar. Use per-model renderers for LFM2.5 Pythonic, LFM3 XML, and the Hermes/Qwen JSON style.
   - Get the **chat template from the model's own files**, not from code.
   - Give LFM3's built-in deferred tool search a fair test against our own BM25 ToolRAG.
   - Turn reasoning **off** for the inline tier and verify the switch actually holds, because the card warns it is inconsistent.
   - Pin inference to a llama.cpp build that supports the chosen architecture. Rust bindings lag upstream.
2. **Licence risk.** LFM2.5, LFM2-1.2B-Tool and LFM3 all ship under the **LFM Open License v1.0**. Commercial use is licensed only while the legal entity stays under **US$10M** annual revenue (`LICENSE` §1 "Threshold", §5(a)–(b), in both [LFM2.5](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/raw/main/LICENSE) and [LFM3](https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE)). The plan needs:
   - a fallback model family under Apache-2.0 or MIT
   - an action and tool format that does not lock us into one vendor
3. **A generic `action_run` IPC command weakens the IPC security model.** Today:
   - Tauri capabilities are granted per command name.
   - The isolation hook allow-lists names and runs **per-command shape checks** (`src-tauri/isolation/index.js:338-368`, `:399-403`).

   One `action_run({id, input})` would put every write behind a single allow-listed name with an opaque `input`. Better:
   - Keep agent dispatch entirely in Rust. The model adapter calls the registry in-process.
   - Expose to the webview only ChangeSet-scoped commands: `changeset_preview {id}`, `changeset_apply {id, accepted[]}`, `changeset_undo {token}`. All of them reference server-held state by id.
   - If the palette must run actions by id, add an isolation check per action id, or keep the palette on today's typed IPC commands.
4. **Store methods are not transaction-composable** (row 6). Consequences:
   - The §4.3 `ExecCx` "write scope" needs a refactor first: transaction-level cores plus a post-commit `Effects` list for events, cache and search, mirroring the sheets engine's `Effects`.
   - Until then, sagas will show **intermediate states** in the UI between steps. The 16 ms quiet / 80 ms max `db:changed` coalescing may hide this, but nothing guarantees it.
   - Plan for a "hold events" scope around apply. `hold_db_flush` (`events.rs:207-214`) is a precedent.
5. **Sheet undo can vanish** (row 4). Any undo token that points into the sheet stack must check the engine's identity or epoch and the group label, and must fall back to the pre-apply checkpoint.
6. **Import undo is off the ⌘Z stack**, contrary to SPEC §13.4 (row 3). Add it to G4.
7. **Spreadsheet precedent missing: Excel's `COPILOT()` function.** Microsoft's own documentation tells users not to use it "for any task requiring accuracy or reproducibility" and to use native formulas instead ([support page](https://support.microsoft.com/en-us/Excel/functions/copilot-function); [PC Gamer](https://www.pcgamer.com/software/ai/microsoft-launches-copilot-ai-function-in-excel-but-warns-not-to-use-it-in-any-task-requiring-accuracy-or-reproducibility)). This backs the report's "engines compute every value" rule and adds an anti-pattern to rule out explicitly: **no model call inside a recalculating formula**. AI output in the grid must be a one-time, previewed formula, structure or literal, and recalculation must never call the model again.
8. **"Fill pattern…" should be grounded in programming by example.** That means the Flash Fill style: the model or a synthesiser proposes a *formula or program* from 2–3 examples, the engine fills ghost cells, and Enter accepts. This is the strongest known "native, not chat" spreadsheet pattern, and it produces checkable formulas rather than values. I did not fetch a source for it here; it is background knowledge (Gulwani, POPL 2011).
9. **Number grounding also needs formatting grounding.**
   - `CellValue::Number` is `f64` and `Money` is a decimal string plus currency (`model.rs:151-152`).
   - Slots must render through the **same formatter** as the UI: locale, currency, rounding and "hide numbers".
   - Slots must carry the source's currency, so a model sentence cannot pair a figure with the wrong currency or rounding.
   - Add to §8.3: a slot is `{ref, format}`, never a bare number.
10. **Provenance needs to be finer than per-document.** Gaps in §5.5:
   - Pasted web content arrives with `user` provenance.
   - Imported rows and blocks lose their import origin once edited.

   Injection text often hides in Markdown or HTML comments, white-on-white text, ICS `DESCRIPTION` fields and CSV cells. Fixes:
   - Persist an `origin` per row and block for imports; the `import.undo` log already lists the created ids and can seed it (`import/mod.rs:29-37`).
   - Treat clipboard HTML that has a source URL as `imported`.
11. **Abstain metrics can mislead.** TinyLLM notes that ultra-small models "only succeed in irrelevance detection". A model that always picks `noop.cannot_help` scores well on relevance tests. So:
    - Evals must report abstain **precision and recall** separately from task success.
    - Golden sets need both answerable and unanswerable items.
12. **Dated benchmarks are presented as current.** OSWorld (2024) and TinyAgent (2024) are framed as state of the art. Cite them as historical motivation. For 2026 numbers use the LFM3 card's BFCL V4 and ToolSandbox results, which are **vendor-reported**; re-run them on our own action set.
13. **Text selection by ProseMirror positions is fragile.** The proposed snapshot (`{from, to}` in §5.2) goes stale after any edit. Use block id plus character offsets, which `page_get_block` can already resolve, and re-anchor at apply time.

### F.3 Changes to the recommendation

The phasing stands (G1–G2 now, G3 after the tag, 1.1 as non-AI value). Add or amend these:
- **G1 ADR**, which should also record:
  - no generic `action_run` webview command (F.2 #3)
  - a transaction-core and post-commit-effects refactor as the prerequisite for G10
  - undo tokens that check engine epochs
  - grounded slots that carry a format
- **G4**: also put `import_undo` on the ⌘Z stack. The count is 9 toast-only sites, not about 10.
- **G6/G7**: use `schemars` for palette and test schemas only. Model schemas come from a separate per-surface projector with its own parity test.
- **AI project, before choosing a model**:
  - a licence decision (LFM under the US$10M threshold, or an Apache/MIT fallback)
  - a model-agnostic tool IR
  - measurement on the real 8–16 GB iGPU and CPU target, using LFM2.5, LFM3 and one Apache-licensed comparison model
- **Q6 is closed:** the lock is read-only. Agent writes to locked pages are denied; reads are allowed.

### F.4 Sources added by this fact-check

- Hugging Face model cards and licences:
  - https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct (README, `LICENSE`)
  - https://huggingface.co/LiquidAI/LFM2-1.2B-Tool
  - https://huggingface.co/LiquidAI/LFM3-1.7B (README, `LICENSE`)
  - https://huggingface.co/api/models?author=LiquidAI&sort=createdAt
- Papers (HF mirrors of arXiv):
  - https://huggingface.co/papers/2511.22138 (TinyLLM)
  - https://huggingface.co/papers/2411.15399 (Less is More)
  - https://huggingface.co/papers/2501.10868 (JSONSchemaBench)
  - https://huggingface.co/papers/2411.15100 (XGrammar)
  - https://huggingface.co/papers/2404.07972 (OSWorld)
  - https://huggingface.co/papers/2405.15793 (SWE-agent)
- Libraries:
  - https://raw.githubusercontent.com/GREsau/schemars/master/docs/_includes/attributes.md
  - https://raw.githubusercontent.com/guidance-ai/llguidance/main/README.md
  - https://crates.io/api/v1/crates/schemars
  - https://crates.io/api/v1/crates/rmcp
- MCP:
  - https://blog.modelcontextprotocol.io/posts/2026-03-16-tool-annotations/
  - https://blog.modelcontextprotocol.io/posts/2026-07-28/ (search excerpt)
- Search excerpts only:
  - https://support.microsoft.com/en-us/Excel/functions/copilot-function
  - https://developers.figma.com/docs/plugins/api/properties/figma-commitundo
  - https://developers.raycast.com/ai/learn-core-concepts-of-ai-extensions
  - https://developer.android.com/ai/appfunctions
  - https://os-world.github.io
  - https://github.com/SqueezeAILab/TinyAgent
- Repository files read, all at commit `b66c83c`:
  - `src-tauri/isolation/index.js:338-403`
  - `crates/emp-store/src/repo/rows.rs:1450-1549`
  - `crates/emp-store/src/repo/workbooks.rs:41`, `:756-759`, `:785-789`, `:816-817`
  - `crates/emp-sheets/src/limits.rs:38`
  - `crates/emp-store/src/query/model.rs:149-171`, `:785-793`
  - `src/features/editor/PageView.tsx:130`, `:370`
  - `src/features/editor/extensions/keymap.ts:80`
  - `src/features/shell/ImportDialog.tsx:253`
  - `docs/SPEC.md:3397-3408`
- From memory, read-only: the repository memory note on the 1.0 pause (2026-12-08). It gave the perf baseline wording in row 20.
