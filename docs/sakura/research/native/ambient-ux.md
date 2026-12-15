# Ambient, native AI: how it should look and feel (research dimension: ambient-ux)

Date: 2026-12-15. Status: research for planning. AI is **not** in 1.0 scope; this report says what 1.0 should get
right now so ambient AI can be added later without a redesign. Repository was read, never edited.

Conventions: every product/paper claim carries a URL in §15 (numbered `[n]`). Every codebase claim carries `file:line`.
**(snippet)** = figure taken from a search-result summary because the primary host was unreachable from this
container (techcommunity.microsoft.com, github.blog, code.visualstudio.com all failed DNS for WebFetch).
**(unverified)** = not checked against a primary source.

---

## 0. The answer in ten lines

1. **AI should look like the app doing more of what it already does**: a faint completion where you type, a chip in an
   empty property, filter chips appearing from a sentence, a diff over your selection, a reviewed change set. There is
   no chat panel, no AI tab, no sparkle button and no transcript.
2. **The model never produces a number the user sees as data.** It proposes *programs* (a formula, a filter, a rule,
   a tool call with typed arguments). Rust engines that already exist run them and show the result before anything is
   written (`sheet_eval`, `db_formula_check`, `finance_rules_apply {dryRun}`, `lifeapp_tuneup_preview`). This is how
   the user's "can't give me wrong data in spreadsheets" rule becomes an architecture, not a hope.
3. **Everything is a proposal until accepted, and every accept is one labelled undo.** The app already has three
   undo systems with labels and grouping (ProseMirror history, sheet `transact` undo groups, the app command stack)
   and a previewed change-set UI (life-app Tune up diff). AI reuses them.
4. **Show fewer, better suggestions.** The best inline products now *suppress* suggestions they think you will reject
   (Cursor shows one only when p(accept) > 25%, and showing 21% fewer raised accepts 28% [8]; Copilot's "Low"
   eagerness gives 29% fewer dismissals [3]). Default eagerness: low.
5. **Context is the product.** The valuable completions are grounded in the workspace: a page link, a person, a date,
   a value from a database row with its source, the next item in a pattern. Free prose continuation is the least
   valuable and most harmful (shorter, more generic writing [12][13]); ship it off by default.
6. **"Agentic" = a change set applied in place**: say what you want (⌘K), see an editable plan, see a dry-run diff
   grouped by object (Add / Update / Edited by you), press Apply once, get one undo and a checkpoint. Irreversible or
   money-touching steps get an extra guard (Magentic-UI action guards [35]).
7. **Interrupt only at breakpoints** (on open, after save, after a finished action), at most one proactive item per
   surface, always mutable (`lifeapp_insight_mute` pattern). Never pop up mid-typing [42][43].
8. **Two model tiers plus deterministic Rust**: T0 engines answer all numbers; T1 tiny classifiers for chips and the
   "should I show anything?" trigger; T2 a small fine-tuned model (~1–2 B, e.g. LFM3-1.7B class) for ghost text,
   rewrites and formula/filter/rule synthesis with constrained decoding; T3 an agent model loaded on demand for
   multi-step plans.
9. **Budgets**: zero added keystroke latency; ghost ≤ 300 ms p50 after a pause; chips ≤ 300 ms and never shift
   layout; previews ≤ 2 s to a visible plan; > 10 s goes to the background with progress [44].
10. **What 1.0 should do now (no AI shipped)**: unify undo labels/groups across stores, give every mutating command
    a preview/dry-run twin, add a provenance field to writes, turn the palette command registry into a typed action
    registry, and keep the `secret`/locked-page exclusion central. These are cheap and pay off even without AI.

---

## 1. Scope, method and limits

- **Asked:** how AI should feel when it is native and agentic rather than a chatbot, across editor, databases, sheets,
  Money, life apps (setup and Tune up), command palette, quick capture, search and Home.
- **Method:** web research (WebSearch; primary sources preferred; Hugging Face API for model cards) plus a read-only
  walk of the frontend and Rust crates.
- **Not covered:** Rows, Equals and Canva were not researched (no sources gathered). Arc/Dia only through press
  coverage [37]. Siri Suggestions and Android contextual actions are discussed only through Google's Pixel Magic Cue
  [38] and Smart Reply [39]; no Apple Siri Suggestions primary source was gathered.
- **Prior decisions in the repo that this report must respect:**
  - `docs/design/PROGRAMME-v3.md:592`: "S20 local AI — Killed unanimously — contradicts 'less AI-made', conflicts with
    the CSP, adds model weight. 35% of consumers reject AI on their devices (Circana)…". §10 answers each objection.
  - `docs/BRAINSTORM.md:239`: "AI: Ollama local, BYOK cloud | P1, off by default | Proposals only, never auto-apply".
    `docs/BRAINSTORM.md:403`: "AI setup copilot … schema-validated JSON, diff preview, never auto-apply". This report
    keeps that spirit.
  - `docs/DESIGN.md:384` "What not to do (the AI tells)" and `src/ui/icons/glyphCore.tsx:52` (the Sparkles family is
    never shown). AI features must not reintroduce those tells.
  - `docs/SPEC.md:1398`: the `secret` property is "Excluded from search, export, previews and AI".
  - `docs/design/ULTRANOTE-1.0.md:190,202`: no idle loops, no idle CPU. Ambient inference must be event-driven.

---

## 2. What others do: evidence by pattern

### 2.1 Inline ghost text and next-edit suggestions

| Product | Trigger and form | Accept / dismiss | What the vendor learned | Src |
|---|---|---|---|---|
| GitHub Copilot NES (VS Code, VS, Xcode, Eclipse) | Predicts *where* the next edit is and *what* it is; arrow in the gutter | Tab jumps to it, Tab again accepts, Esc dismisses | Location prediction is as useful as content. No automatic requests on metered connections (snippet) | [1][2] |
| Copilot "eagerness" (Oct 2026) | Low / Medium / High along two axes: how often and how big | same | Low vs Medium: 29% fewer dismissals, 28% shorter suggestions | [3][4] |
| Copilot long-distance NES | Suggests edits far from the cursor | same | Far suggestions rejected more often, yet code written via NES +23% | [5] |
| Copilot custom completion model | Inline completion | Tab | +12% acceptance, −35% latency (snippet); GitHub also notes higher latency can *raise* acceptance because fewer suggestions are shown (snippet) | [6] |
| Cursor Tab (online RL, Sept 2025) | Inline + multi-line edits | Tab | Reward +0.75 accept / −0.25 reject / 0 not shown ⇒ show only if p(accept) > 25%. 21% fewer suggestions, 28% higher accept rate; ~400 M requests/day | [8] |
| Gmail Smart Compose (KDD 2019) | Ghost text in email | Tab / → | Should respond within ~100 ms; CPU serving took hundreds of ms, TPUs tens of ms | [9][10] |
| Zed Zeta / Zeta-2 (open) | Edit prediction from edit history + editable region | Tab | Zeta-2: 8.25 B, fine-tuned from Seed-Coder-8B-Base, Apache-2.0; 30% better acceptance than Zeta-1 | [26][27] |
| Sweep next-edit 0.5B / 1.5B (open) | Next-edit model, 8 k context, Qwen2.5-Coder base, Apache-2.0 | — | Claims < 500 ms locally on a laptop with speculative decoding (vendor claim) | [28] |

Research on inline suggestions:

- Acceptance rate is the best predictor of perceived productivity; Copilot's was about 27% in that study [11].
- Hiding suggestions predicted to be rejected helps (Mozannar et al., AAAI 2024), but **optimising acceptance alone can
  lower suggestion quality** [7]. (Figures for hidden share and gain are secondhand: unverified.)
- Predictive text makes writing **shorter and more predictable**; the speed benefit shrinks for fast typists, and phrase
  suggestions are worse than word suggestions (Arnold, Chauncey, Gajos, IUI 2020; N = 109) [12].
- AI autocomplete **homogenises writing toward Western styles** (Agarwal, Naaman, Vashistha, CHI 2025; 118
  participants) [13].

**Lesson for us:** ghost text is worth it when it is *grounded* (names, links, dates, values, structure) and *rare*.
Generic prose continuation should be opt-in, short (a few words, never a paragraph) and conservative.

### 2.2 Writing tools over a selection

- **Apple Writing Tools / Proofread**: changes are underlined in place; the user flips between original and edited, sees
  an explanation for each change, can use the original per change, then Done or Revert [14]. Users report inconsistent
  highlighting [15].
- **Raycast AI Commands** act on the current selection; "Quick Fix" replaces the selection in place [30].
- **Notion suggested edits** do not change the page until accepted [24].

**Lesson:** selection actions are explicit (the user asked), output is an inline diff with per-change control, and the
whole thing is one undo.

### 2.3 Spreadsheets

- **Excel `COPILOT()` function**: uses only data passed in its arguments, cloud-only, results can change on
  recalculation; Microsoft advises **against using it for tasks needing accuracy or reproducibility**, and it is being
  retired (no new formulas after 2026-09-14 per Microsoft's page) [16][17].
- **Excel Agent Mode** ("vibe working", announced 2025-09-29) uses a reflection loop and reported 57.2% on
  SpreadsheetBench (912 tasks) (snippet); desktop GA 2026-01-27 (snippet) [18][19][20][21].
- **Google Sheets `AI()`**: no access to the whole sheet, text output only, cannot be nested in other functions (e.g.
  inside `IF`) [22]. "Help me organize" creates new tables rather than editing existing content [23]. Gemini can now
  build or edit whole sheets [23a].
- **Quadratic**: AI writes Python into visible, editable code cells (vendor claim) [25].
- **Flash Fill** (Gulwani, POPL 2011): synthesise a *program* from two or three examples and run it on the rest [32].
- **FLAME** (AAAI 2024): a 60 M-parameter T5 trained on 6.1 M formulas beat much larger models in 10 of 14 formula
  repair/completion settings [33].
- **Co-audit** (ColDeco, FxD): tools that help users check AI-generated spreadsheet output [34].

**Lesson:** LLM-generated *values* in cells are a dead end for accuracy (Microsoft says so about its own function).
Products that hold up make the AI write an **inspectable program** that the engine executes. A tiny specialised model
(FLAME) can beat big ones for formulas.

### 2.4 Databases

- **Notion AI autofill**: per-property, optional "Auto-update on page edits" runs ~5 minutes after edits; manual fill
  button too [40]. Third parties report it is unreliable (secondary source) [41].
- **Notion 3.0 agents** (2025-09-18): 20+ minutes of multi-step work across pages and databases [24a].
- **Airtable field agents**: cell-level, consume credits [29].
- **Coda AI columns**: forum reports of refresh problems (forum only) [29a].

**Lesson:** background columns that silently rewrite data are costly and erode trust. Suggest at the moment of entry,
let the user fill many rows explicitly, and show it as a change set.

### 2.5 Command bars, triage and inbox

- **Linear Triage Intelligence** suggests assignee, labels, team, duplicates; accept or decline in the property UI,
  rationale on hover, alternatives offered; per-property auto-apply rules (2025-09-19) and auto-applied values are
  marked [30a][30b].
- **Raycast AI Extensions** ask for approval before running tools by default; local tool calling via Ollama arrived in
  v1.104 with a warning that it can be unreliable [31].
- **Superhuman** Auto Labels, Split Inbox, Auto Drafts that are saved as **normal drafts for review** (vendor/press)
  [36][36a][36b].

**Lesson:** suggestions live *inside the native control* (a property, a draft, a label), with a hover "why", and
auto-apply is a per-field opt-in that stays visibly marked.

### 2.6 In-place agent edits

- **Cursor**: automatic checkpoints of agent changes, restorable, explicitly "not version control"; per-file Keep/Undo
  review [37a]. A forum thread reports a 2026 release removing the Keep/Undo step and applying changes directly, which
  users objected to (forum; unverified) [37b].
- **VS Code** agent mode: review and control agent changes per file, with undo [37c].
- **Figma AI "Rename layers"**: keeps names you set yourself, skips hidden layers, undo with ⌘Z, but no preview; forum
  reports of freezes [37d][37e].
- **Magentic-UI** (Microsoft Research 2025): *co-planning* (edit the plan before it runs), *co-tasking* (pause, take
  over), *action guards* for irreversible steps with configurable frequency [35].
- **Dia** (The Browser Company): assistant in the address bar or a sidebar with tab context; still a chat; one review
  found it "unable to perform truly agentic tasks" [37].

**Lesson:** review at the level of the object (cell, row, block), one checkpoint per run, guard irreversible steps,
and never remove the review step for speed.

### 2.7 Proactive suggestions

- **Smart Reply** (KDD 2016): a separate *triggering model* decides whether to show anything; suggestions appeared on
  only ~11% of messages; three diverse options [39].
- **Pixel Magic Cue** (Gemini Nano on Tensor G5): surfaces flight times, addresses etc. in the app you are in; the user
  chooses which apps feed it; processing is "on device or in the cloud" per Google's support page; reviews mixed
  [38][38a].

**Lesson:** a cheap "should we show anything?" gate is a first-class component. Proactive output appears in the place
it is useful, not in a notification.

### 2.8 Mixed initiative, reliance, interruption, latency

- **Horvitz, CHI 1999**: 12 principles, incl. value-added automation, consider uncertainty about the user's goal,
  weigh cost/benefit of acting, timing, efficient invocation and refinement, scope precision to uncertainty [42].
- **Amershi et al., CHI 2019**: 18 guidelines across *initially / during / when wrong / over time* (e.g. make clear how
  well the system can do; support efficient dismissal and correction; scope services when in doubt; remember recent
  interactions; learn from behaviour; update cautiously) [43].
- **Over-reliance** (Passi & Vorvoreanu 2022, ~60 papers): explanations and sources can *increase* trust even when the
  AI is wrong; some mitigations backfire [45][45a][45b].
- **Automation bias** (Parasuraman & Manzey 2010): omission and commission errors; practice does not remove them [46].
- **Interruption**: Mark, Gudith, Klocke (CHI 2008) found interrupted people work faster but with more stress and
  frustration [47]. (The often quoted "23 min 15 s to resume" comes from Mark's earlier field work; attribution not
  re-verified here.) Iqbal & Bailey: interruptions at task **breakpoints** cost less; breakpoint detection models were
  reported at roughly 69–87% accuracy (as summarised; unverified) [48].
- **Sparkles icon** (NN/g): ambiguous, many users read the star as "favourite" (figure from search summary) [49].
- **Response time limits** (Nielsen): 0.1 s feels direct, 1 s keeps flow, 10 s is the limit of attention; widely used
  heuristics rather than measured constants [44].

---

## 3. What the codebase already gives us

The app already has most native affordances an AI layer needs. The job is to reuse them, not to add a parallel "AI UI".

| Primitive | Where | AI reuse |
|---|---|---|
| Trigger-character suggestion plugin (`/`, `@`, `[[`), never in code, never during IME composition, Esc closes | `src/features/editor/extensions/suggest.ts:3-4,26,107` | Same plugin-state + decoration pattern for ghost text; same IME/code exclusions |
| Decoration placeholders with `data-placeholder` text | `src/features/editor/extensions/placeholder.ts:85-90` | Ghost text = a `Decoration.widget` in tertiary ink, zero layout cost |
| Editor history `UndoRedo.configure({ depth: 500, newGroupDelay: 500 })` | `src/features/editor/extensions/index.ts:22` | An accepted suggestion must call `closeHistory` before/after so ⌘Z removes only the insertion (otherwise it merges with typing within 500 ms) |
| Tab indents / inserts spaces in code / table nav; Mod-z undo | `src/features/editor/extensions/keymap.ts:428-433,434,457` | Ghost acceptance needs a higher-priority Tab that handles the key **only while a ghost is visible**, else falls through to indent |
| Selection bubble toolbar (Bold … Link, Color, More) | `src/features/editor/menus/BubbleToolbar.tsx:157-199` | Home for selection actions ("Tidy", "Shorten", "Make a list") under More or a single verb |
| Doc save with base revision | `src/backend/contract.ts:155` (`page_save_doc … baseRev`) | Conflict-safe apply of a change set to a page |
| Checkpoints for pages and workbooks | `src/backend/contract.ts:176` (`version_create … 'page_doc' \| 'workbook'`) | One checkpoint before every multi-step apply |
| Sheet writes carry an undo group | `src/features/sheets/GridController.ts:1288,1303` | Accepted formula/fill = one sheet undo step |
| Rust `UndoGroup {label,key,ops}`; same-key merge; `transact` applies atomically and rolls back on error | `crates/emp-sheets/src/workbook/ops.rs:155,182,509` (used e.g. at `:706` "Edit cells") | Agent edits to a workbook are one labelled, atomic step |
| Formula evaluation and lint with fixes | `src/backend/contract.ts:316,319`; `src/backend/types.ts:860` (`SheetLintIssue` with optional fix) | Verify a proposed formula before showing it; lint finds problems deterministically, model only explains/proposes fixes |
| Database formula check | `src/backend/contract.ts:245`; `src/backend/types.ts:739` | Verify a proposed db formula and show sample results |
| Batched row updates with base revisions; view patch | `src/backend/contract.ts:232,241` | Apply property suggestions and "view from a sentence" |
| Life-app recommendation = `{value, why, source}`, pure functions of answers | `crates/emp-store/src/lifeapps/recommend.rs:12,21`; `src/backend/contract.ts:347` | The exact shape every AI suggestion should carry |
| Tune-up preview/apply with `PlanDiff`, conflicts accepted explicitly | `src/backend/contract.ts:369-370`; `src/backend/types.ts:975` | Generalise to a `ChangeSet` for agent runs |
| `WhyChip` (rationale + "Source:") and `DiffPreview` with Add / Update / "Edited by you" | `src/features/lifeapps/WizardSheet.tsx:573,590,600` | The review UI for change sets and the "why" popover for suggestions |
| Insights with "Show math" lines and mute | `src/backend/types.ts:130,136`; `src/backend/contract.ts:378` | Proactive items: computed math, mutable |
| Import categorisation confidence `'rule' \| 'learned' \| 'none'` | `src/backend/types.ts:1176`; `src/features/finance/ImportWizard/ImportWizard.tsx:4` | Add a lower-trust `'suggested'` tier; never above rules |
| Learned suggestion after 2 identical categorisations → offer a rule ("Not now") | `src/features/finance/MoneyHQ/Transactions.tsx:179,255,263,345` | The model generalises this, still ending in a *rule* the user owns |
| Rules engine, insights, payee normalisation, recurring detection | `crates/emp-finance/src/rules.rs:1-25`, `insights.rs:1-5`, `payee.rs`, `recurring.rs` | T0 engines that compute all money numbers |
| Rules apply supports dry run and runs as a job | `src/backend/contract.ts:422,872` | Dry-run before applying model-proposed rules |
| Import undo | `src/backend/contract.ts:120` | One undo for "accept all suggested" in an import |
| Undo toast "… · Undo", 6 s | `src/stores/toasts.ts:17-18` | Confirmation after apply |
| App command stack `{label, do(), undo()}`, cap 100, ⌘Z routes editor → sheet → stack, optional `expiresAt` | `src/stores/undo.ts:1-5,10-16` | One undo entry per applied change set |
| `markUserEdit()` arms number rolls only after the user's own edit | `src/ui/motion/RollingNumber.tsx:26,48,54` | Rolls only after the user presses Accept/Apply, never on background AI work |
| Palette prefixes (`>` commands, `#` db, `@` dates, `$SYM`, `=` calc, `?` keys) | `src/features/search/CommandPalette.tsx:1-12` | Natural-language intent becomes a fall-through row, not a new mode |
| Capture prefix grammar; plain text never parsed in ⌘K | `src/features/search/capture.ts:1-25` | Model parses free text only in the capture field, previewed |
| Capture field shows what Enter will do before you press it | `src/features/home/CaptureField.tsx:1-9` | Exactly the preview-before-commit pattern ambient AI needs |
| Home = the day; "Not customisable by design" | `src/features/home/HomePage.tsx:1-17` | At most one suggestion line; no AI widgets |
| Search: in-memory BM25 + nucleo titles, operators `in:` `type:` `db:` `edited:` | `crates/emp-store/src/search/mod.rs:1-13` | Hybrid retrieval: BM25 first, embeddings rerank |
| Right panel = Outline · Page info · Guide | `src/features/shell/RightPanel.tsx:1-5` | "Related pages" can go in Page info. Do **not** add a chat tab |
| Palette command registry `{id, title, keywords, shortcut, run, when}` | `src/app/commands.ts:1-4,25,50,94` | Becomes the typed tool registry an agent calls |
| Shortcuts: ⌘K palette, ⌘⇧P commands; ⌘J and ⌘. unbound | `src/app/shortcuts.ts:29,31` (grep found no `mod+j` / `mod+.`) | ⌘J free for "Do…" if a dedicated key is wanted |
| CSP `connect-src "ipc: http://ipc.localhost"` | `src-tauri/tauri.conf.json:48` | Inference must live in Rust behind IPC (no WebView fetch to a local server) |
| Settings: five sections (General, Appearance, Privacy & security, Backups & data, Connections) | `docs/design/ULTRANOTE-1.0.md:116-134` | AI controls must fit in an existing section (see open questions) |
| Motion: typing 0 ms; micro 100–160 ms; reduced motion ≤ 80 ms; no idle loops | `docs/design/ULTRANOTE-1.0.md:176-197` | Ghost appears instantly (no fade); chips use micro; no "thinking" shimmer loops |
| Perf: Home ≤ 1.5 s, warm db query ≤ 25 ms, Money Overview ≤ 300 ms, no idle CPU | `docs/design/ULTRANOTE-1.0.md:199-213` | Inference must never sit on these paths and must not poll |

---

## 4. Interaction principles (the ten rules)

1. **Invisible until useful.** No AI chrome. A suggestion appears in the control it belongs to (ghost text, chip,
   filter chip, diff), in the app's own ink, and vanishes when ignored. No sparkles, gradients or glow
   (`docs/DESIGN.md:384`). Label it plainly: "Suggested", with "why" one hover away. (Amershi G1/G2 [43].)
2. **Never blocks or slows typing.** The keystroke path stays at 0 ms. Inference runs in Rust off the UI thread,
   is cancelled by the next keystroke, and stale results are dropped by request id (the palette already uses `reqId`,
   `src/backend/contract.ts:340`). No focus stealing. Reserve layout so a late chip never moves text.
3. **Propose, don't commit.** Nothing is written until Accept. The only exception is a per-field auto-apply the user
   turned on for low-stakes fields (Linear model [30b]), shown with a marker until confirmed. Never for money amounts,
   taxes, deletes, exports, sharing or anything sent outside the device.
4. **One accept, one undo.** An accepted suggestion or applied change set is exactly one labelled step in the right
   undo system (editor history, sheet undo group, app stack) plus a checkpoint (`version_create`) for multi-object
   sets. The toast says what changed: "Applied 14 changes · Undo".
5. **Numbers come from engines.** The model emits formulas, filters, rules, queries or typed tool calls; Rust computes
   every value the user sees. Any number or date the model *extracts* from text must appear literally in the source
   (a grounding check) or the field is left empty. "I'm not sure" (no suggestion) is a valid output, enforced by the
   output schema.
6. **Show the source, not a persuasion.** "Why" points at data the user can check: rows matched, the block quoted,
   the rule that would be created, the math lines. Explanations that only sound plausible raise over-reliance [45];
   verifiable pointers lower it.
7. **Interrupt only at breakpoints.** Proactive items appear on open, after a save or after a completed action, never
   mid-sentence; at most one per surface; mutable for a period, as insights are (`lifeapp_insight_mute`,
   `src/backend/contract.ts:378`). [42][48]
8. **Conservative by default, tunable, learning from "no".** Default eagerness Low. Each surface has an off switch.
   Dismissals lower the trigger rate for that context. Do not optimise acceptance alone [7]; also track "undone
   within 60 s" as a wrongness signal (§12).
9. **Private by construction.** Local only, off until the user turns it on, the model downloaded on opt-in, no prompt
   or content logging, `secret` properties and locked pages never enter a prompt (`docs/SPEC.md:1398`,
   `docs/BRAINSTORM.md:395`). The app is complete without AI.
10. **Same verbs as the app.** Tab or Enter accepts, Esc dismisses, ⌘Z undoes, ⌘K asks. No new vocabulary, no persona,
    no "assistant".

---

## 5. Model tiers and latency budgets

Model *selection* belongs to the models research dimension; names below are examples of a size class.

| Tier | What | Size class | Used for | Runs |
|---|---|---|---|---|
| T0 | Deterministic Rust engines | — | Every number: formulas, queries, rules, recurring, insights, recommendations, search ranking (BM25) | Always (exists today) |
| T1 | Tiny classifiers / embedders / trigger gate | ≤ ~0.5 B or classical | "Show a suggestion here?" gate, category and property chips, duplicate detection, embeddings for search rerank | On demand, CPU |
| T2 | Small fine-tuned generative model | ~1–2 B (e.g. LFM3-1.7B: 1.73 B params, 256 K context, ~1 GB at 4-bit per its card, licence "lfm1.0" [50]) | Ghost text, selection rewrites, formula/filter/rule synthesis, capture parsing, plan drafting for small intents. Constrained decoding to grammars/JSON schemas [51][52] | Loaded when AI is on; warm KV cache per focused surface; unloaded after idle |
| T3 | Agent model | Fits 6 GB VRAM or 8–16 GB RAM / unified memory | Multi-step change sets across objects, longer documents | Loaded on demand for an explicit task, unloaded after |

Latency budgets (targets for planning; to be measured on the reference machines):

| Interaction | Budget | Basis |
|---|---|---|
| Keystroke path with AI on | **+0 ms** | 1.0 motion rule "typing 0 ms" (`ULTRANOTE-1.0.md:176-197`) |
| Ghost text (editor, formula bar, capture) | trigger after ~300–500 ms pause; ghost visible ≤ 300 ms p50 / ≤ 600 ms p95 after trigger; cancel on keystroke | Smart Compose ~100 ms target [9]; Sweep < 500 ms local claim [28]; Nielsen 0.1/1 s [44] |
| Chips (property, category) | ≤ 300 ms; may arrive later without moving layout | Linear-style chips [30a] |
| Selection rewrite diff | first changes ≤ 1 s, complete ≤ 5 s for a paragraph | Nielsen 1 s / 10 s [44] |
| Intent → visible plan | ≤ 2 s; dry-run diff ≤ 5 s with progress | Nielsen 10 s [44] |
| Long task | > 10 s moves to a background job with a progress strip; user keeps working | 1.0 perf rules (`ULTRANOTE-1.0.md:199-213`) |

---

## 6. Feature map by surface

### 6.1 Summary

| ID | Feature | Surface | Priority | Tier |
|---|---|---|---|---|
| E1 | Grounded completion (ghost text) | Editor | **must** | T1 gate + T2 |
| E2 | Selection actions with inline diff | Editor | **must** | T2 |
| E3 | Consistent edits ("also update 3 other mentions") | Editor | should | T2 + T0 find |
| E4 | Smarter `[[` / `@` ranking and Related pages | Editor | should | T1 embeddings + T0 BM25 |
| S1 | Formula from words / formula completion, verified | Sheets | **must** | T2 + T0 |
| S2 | Fill by example (program, not values) | Sheets | should | T2 + T0 |
| S3 | Explain formula; propose lint fixes | Sheets | should | T2 + T0 lint |
| D1 | Property suggestion chips on entry | Databases | **must** | T1/T2 |
| D2 | View from a sentence (filters/sort/group) | Databases | **must** | T2 + T0 |
| D3 | Formula property from words, verified | Databases | should | T2 + T0 |
| D4 | Fill empty property for many rows as a change set | Databases | should | T2 |
| M1 | Categorisation "suggested" tier | Money | **must** | T1 |
| M2 | Rule proposals from corrections | Money | should | T2 + T0 rules |
| L1 | Prefill setup answers from your data | Life apps | should | T2 + T0 |
| L2 | Tune-up nudge when data drifts | Life apps | later | T0 + T2 phrasing |
| P1 | "Do…" intent → plan → change set | Palette | **must** | T2 (small) / T3 (multi-step) |
| Q1 | Free-text quick capture | Capture | **must** | T2 |
| R1 | Hybrid search + extractive answer card | Search | should | T1 + T0 |
| H1 | One suggestion at open | Home | later | T0 + T1 gate |

"must" = first AI release; "should" = second; "later" = only after metrics show the musts are trusted.

### 6.2 Editor

**E1. Grounded completion (ghost text) — must**
- *Trigger:* typing pause of ~300–500 ms at the end of a text run; T1 gate decides whether to request at all (Smart
  Reply pattern [39]). Never in code blocks, maths, IME composition (same exclusions as `suggest.ts:3-4`), never when a
  `/`, `@` or `[[` menu is open, never in locked pages.
- *Context:* the current block and a window around it, page title, recent edits on this page, workspace entities
  (people, pages, databases, dates) from the search index (`crates/emp-store/src/search/mod.rs:1-13`), the structure
  of sibling blocks (list pattern, table row pattern).
- *Output:* a short ghost in tertiary ink (`Decoration.widget`, like placeholders `placeholder.ts:85-90`). Preferred
  kinds, in order: an entity (page link, @person, date), a value from a database row **with its source chip**, the
  next item of an obvious pattern, then (if the user enabled it) a few words of prose. Max ~1 line.
- *Accept / undo:* Tab accepts all (higher-priority keymap active only while a ghost is visible; otherwise Tab indents,
  `keymap.ts:428-433`); ⌥→ accepts one word (proposed); Esc dismisses; typing matching characters consumes the ghost,
  other characters dismiss it. Acceptance is one history step (`closeHistory` around it, because of
  `newGroupDelay: 500`, `index.ts:22`). ⌘Z removes exactly the accepted text.
- *Latency:* as in §5; no fade-in (instant), no spinner.
- *Not wrong / not annoying:* values are looked up by T0 and inserted with a link to their row, never generated;
  eagerness Low by default with a per-surface off switch; suppression of low-probability suggestions; prose
  continuation **off by default** because of [12][13]; no ghost on the first 10 s of a new page (the user is
  composing).
- *1.0 seam:* nothing to ship; keep the suggestion plugin and keymap priority structure documented.

**E2. Selection actions with inline diff — must**
- *Trigger:* explicit. One verb in the bubble toolbar's More menu (`BubbleToolbar.tsx:157-199`): Tidy, Shorten, Make a
  list, Turn into tasks, Turn into table, Fix spelling and grammar. Also in `/` for the current block.
- *Context:* the selection plus its block, page title, and the workspace's own conventions (date format, currency).
- *Output:* an inline diff over the selection (deletions struck, insertions underlined) with a small bar: Accept
  (Enter), Discard (Esc), "Show original" toggle, per-change revert on click, as Apple Writing Tools does [14].
  Structural outputs (tasks, table) are previewed as the real blocks in a dimmed state.
- *Accept / undo:* one history step; ⌘Z restores the original.
- *Latency:* first diff ≤ 1 s; long selections stream per paragraph.
- *Not wrong:* rewrites never add facts: a post-check flags any number, date, name or URL in the output that is not in
  the input and blocks Accept for that change until the user reviews it (shown with a "new" marker).
- *1.0 seam:* bubble toolbar keeps a "More" slot.

**E3. Consistent edits — should**
- *Trigger:* after the user changes a term, name, date or amount that also appears elsewhere on the page (or in linked
  pages), at the next pause.
- *Context:* the last edit (before/after) and T0 find matches (the find/replace extension exists,
  `src/features/editor/extensions/findReplace.ts:83`).
- *Output:* a quiet line under the edited block: "Also change 3 other mentions?" with matches highlighted on hover.
  This is NES [1] adapted to documents.
- *Accept / undo:* Enter applies all as one step; click a match to skip it; Esc dismisses.
- *Not annoying:* only for exact or near-exact matches T0 found; the model only decides which matches are the same
  entity.

**E4. Smarter `[[` and `@` ranking; Related pages — should**
- Rerank the existing menus (`suggest.ts:107`) with embeddings over titles and recent context; "Related pages" list in
  Page info (`RightPanel.tsx:1-5`). Fully non-destructive; no new UI.

### 6.3 Sheets

**S1. Formula from words / formula completion, verified — must**
- *Trigger:* in the formula bar or cell editor, text after `=` that is not a valid formula ("=sum of amount for
  groceries in november"), or a pause after a partial formula. Function autocomplete stays as is
  (`src/features/sheets/FormulaAssist.tsx`).
- *Context:* sheet headers, column types, used ranges, named ranges, the selection, nearby formulas (FLAME-style
  local context [33]).
- *Output:* ghost formula under the bar **plus the evaluated result** from `sheet_eval` (`contract.ts:316`), matched
  row count and a "Show rows" link that highlights the cells it read. If the engine returns an error, nothing is shown.
- *Accept / undo:* Tab writes the formula (not the value) through `writeCells` with an undo group
  (`GridController.ts:1288,1303`); ⌘Z reverts.
- *Not wrong:* the user sees what the formula reads (range highlight) and how many rows matched; ambiguous intents
  ("november" with two years of data) produce a question in the ghost ("Nov 2026 or Nov 2025?") rather than a guess.
  The cell keeps a formula, so it updates with data and is auditable, unlike an `AI()` value cell [16][22].

**S2. Fill by example — should**
- *Trigger:* the user types two or three values in a column next to data that a program could explain (split names,
  reformat dates, extract domain).
- *Output:* a faint preview of the rest of the column plus "From: =LEFT(A2, FIND(" ", A2)-1)" or a short description.
  Flash Fill's idea: synthesise a program, check it reproduces the examples, run it on the rest [32].
- *Accept / undo:* Enter fills as one `transact` group (`ops.rs:509`); ⌘Z reverts.
- *Not wrong:* rows where the program fails are left empty and flagged, never guessed.

**S3. Explain formula; propose lint fixes — should**
- Hover "Explain" in the formula bar: plain-words explanation generated from the parsed formula. Lint issues stay
  deterministic (`sheet_lint`, `contract.ts:319`; `SheetLintIssue.fix`, `types.ts:860`); the model only proposes a fix
  when the lint has none, verified by `sheet_eval`.

### 6.4 Databases

**D1. Property suggestion chips — must**
- *Trigger:* a new row is created or its title/body changes and a select/status/person/date/relation property is
  empty.
- *Context:* the row's title and body, the property's existing options, similar rows (nearest neighbours), recent
  choices by the user.
- *Output:* a hollow chip in the empty cell: "Design?" with a small "why" on hover ("4 similar rows use Design"), as
  Linear does [30a].
- *Accept / undo:* click or Tab accepts (writes through `db_rows_update`, `contract.ts:232`); Esc or "Not this"
  dismisses; ⌘Z via the app stack (`src/stores/undo.ts`).
- *Not wrong:* suggests only existing options (no new tags invented); dates must appear in the row text; never for
  formula, rollup, computed or `secret` properties (`types.ts:524-527`; `SPEC.md:1398`). Per-property auto-apply is
  optional, off by default, and auto-applied values stay marked until edited.

**D2. View from a sentence — must**
- *Trigger:* typing words into the view's filter/search field ("unpaid over 500 from last quarter").
- *Output:* real filter, sort and group chips appear in the view bar as the user types, with the live row count;
  nothing is hidden behind a prompt. Patch applied through `db_view_update` (`contract.ts:241`) only on Enter;
  "Save as view" makes it permanent.
- *Not wrong:* the chips *are* the explanation; the query is executed by T0 (`db_query`, `contract.ts:220`), and the
  count updates live.

**D3. Formula property from words — should**
- Same as S1, verified with `db_formula_check` (`contract.ts:245`; `FormulaCheckResult`, `types.ts:739`) and shown on
  three sample rows.

**D4. Fill an empty property for many rows — should**
- *Trigger:* explicit, from the column menu: "Suggest values for 37 empty rows".
- *Output:* a change set (rows tinted, one chip per row, per-row toggles), never a background column that rewrites
  itself (the Notion autofill reliability lesson [40][41]).
- *Accept / undo:* Apply → one batched `db_rows_update` and one app-stack undo.

### 6.5 Money

**M1. Categorisation "suggested" tier — must**
- *Trigger:* import preview, new manual transaction, or the Transactions list's uncategorised filter.
- *Context:* payee (normalised by `payee.rs`), memo, amount sign and size, account, date, the user's existing
  categories and rules, nearest past transactions.
- *Output:* a fourth confidence below today's three (`'rule' | 'learned' | 'none'`, `types.ts:1176`): `'suggested'`,
  shown as a hollow chip. Rules and learned matches always win. Import review shows "12 suggested — review"
  (`ImportWizard.tsx:4` already counts auto-categorised rows).
- *Accept / undo:* per row, or "Accept all suggested" as one step undone with `import_undo` (`contract.ts:120`) or the
  app stack. After two identical accepts the existing "create a rule?" prompt appears (`Transactions.tsx:255`).
- *Not wrong:* never changes amounts, dates or accounts; never auto-applied; categories only from the user's list.

**M2. Rule proposals from corrections — should**
- The model generalises corrections into a *rule* (payee contains / amount range), previewed with
  `finance_rules_apply {dryRun: true}` (`contract.ts:422`) showing "would change 18 transactions" and a sample. The
  user owns the rule; T0 runs it.

(Free-text money entry is Q1. Explaining spending changes stays with deterministic insights and "Show math"
(`types.ts:130-146`); the model may at most phrase an insight, never compute it. Taxes: no AI in the first release.)

### 6.6 Life apps

**L1. Prefill setup answers from your data — should**
- *Trigger:* opening a life-app setup when the workspace already has relevant data.
- *Output:* answers pre-filled with a `WhyChip` (`WizardSheet.tsx:573`) whose source names the data: "From your
  transactions: 3 payments to City Water in the last 90 days". Values are computed by T0
  (`recommend.rs:12,21` shape `{value, why, source}`); the model only picks which facts are relevant.
- *Accept / undo:* the wizard's existing preview and diff (`WizardSheet.tsx:590`); install undo already exists.

**L2. Tune-up nudge — later**
- When data drifts from setup answers, one line on the app's page at open: "Your rent changed. Tune up?" leading to the
  existing `lifeapp_tuneup_preview` diff (`contract.ts:369`).

### 6.7 Command palette

**P1. "Do…" intent → plan → change set — must**
- *Trigger:* in ⌘K, text that matches no command or page shows a last row "Do: <your words>" (⌘Enter). Optional
  dedicated key ⌘J (unbound today). Plain text still searches first, so nothing changes for people who don't use AI
  (`CommandPalette.tsx:1-12`).
- *Context:* the focused surface (page, sheet selection, view, account), the typed action registry
  (`src/app/commands.ts:25,50`), and only the data the plan's tools read.
- *Output:* §7: editable plan → dry-run change set in place → Apply.
- *Accept / undo:* one app-stack entry (`src/stores/undo.ts`) plus `version_create` checkpoint; toast with Undo
  (`toasts.ts:17-18`).
- *Tier:* T2 for one-tool intents ("make this a weekly task", "sort by due date"), T3 for multi-step ones.

### 6.8 Quick capture

**Q1. Free-text capture — must**
- *Trigger:* typing in the Home capture field (`src/features/home/CaptureField.tsx:1-9`); prefixes keep working
  (`src/features/search/capture.ts:1-25`).
- *Output:* the existing "what Enter will do" preview, now for free text: "Spent 12.50 at Blue Bottle yesterday" →
  "Add expense · 12.50 · Blue Bottle · Coffee (suggested) · Sat 13 Dec". Each parsed part is a chip the user can click
  to change.
- *Not wrong:* every number and date must appear in the typed text (grounding check); relative dates resolved by the
  existing date parser, not the model.
- *Accept / undo:* Enter; the existing capture undo.

### 6.9 Search

**R1. Hybrid search and an extractive answer card — should**
- BM25 stays first (`search/mod.rs:1-13`); embeddings rerank. For question-like queries, the top result can be an
  answer card that **quotes** blocks and rows with links, no generated prose with numbers. Secret properties and locked
  pages are excluded at index time, as today.

### 6.10 Home

**H1. One suggestion at open — later**
- A single line under the day's agenda, computed on open only (no polling, `ULTRANOTE-1.0.md:202`), from T0 signals
  (due tasks, bills, stale imports), phrased by T2, mutable like insights. Never a widget, never a chat box. Home stays
  "not customisable by design" (`HomePage.tsx:1-17`).

---

## 7. Agentic multi-step tasks: a change set, not a transcript

The user asked for "agentic and native, not a chatbot". The native form of agency in a document/data app is a
**change set applied in place**. Lifecycle:

1. **Intent.** Typed in ⌘K (P1) or triggered from a surface menu ("Clean up this table").
2. **Plan (co-planning [35]).** A short checklist of steps in plain words, each naming the objects it will touch
   ("Split *Name* into *First* and *Last* in Contacts · 312 rows"). The user can delete, reorder or edit steps.
   No reasoning text, no conversation.
3. **Dry run.** Each step is a typed tool call from the action registry, constrained-decoded so tool names and
   arguments are always valid [51][52]. Every call runs against a preview endpoint (`sheet_eval`, `db_formula_check`,
   `lifeapp_tuneup_preview`, `finance_rules_apply {dryRun}`, plus new previews for others). Result: a `ChangeSet`.
4. **Review in place.** Changes are shown where they happen: tinted rows, before/after cells, inline doc diffs. A
   sheet-style list (reusing `DiffPreview`, `WizardSheet.tsx:590`) groups them by object with Add / Update / Remove
   tags and "Edited by you" conflicts (`WizardSheet.tsx:600`), each with a "why". A summary line on top: "14 changes
   in 2 places".
5. **Guards.** Deletes, money writes, anything leaving the device (export, Google write) require an explicit confirm
   in the review even when the rest is accepted together (Magentic-UI action guards [35]).
6. **Apply.** Checkpoint first (`version_create`, `contract.ts:176`), then each store applies atomically (sheets:
   `transact`, `ops.rs:509`; databases: batched `db_rows_update` with `baseRev`; pages: `page_save_doc` with
   `baseRev`). One app-stack entry undoes all of it. If a store fails, already-applied stores are rolled back and the
   review stays open with the error on the failing item.
7. **After.** Toast "Applied 14 changes · Undo" (`toasts.ts:17-18`); numbers roll only because the user pressed
   Apply (`markUserEdit`, `RollingNumber.tsx:26`); version history names the run.

While a long run executes, a thin progress strip sits on the surface (not a modal); the user keeps working
elsewhere. Pause and take over (co-tasking [35]) stops before the next step and keeps the partial change set as a
preview, not applied.

Proposed shape (generalising `PlanDiff`, `types.ts:975`, and import confidence, `types.ts:1176`):

```ts
interface ChangeSet {
  id: Id; label: string;                // "Split names in Contacts"
  origin: 'user' | 'rule' | 'learned' | 'suggested';
  items: ChangeItem[];
  guards: Id[];                         // items needing explicit confirm
}
interface ChangeItem {
  id: Id; target: { kind: 'page' | 'row' | 'cell' | 'view' | 'txn' | 'rule'; id: Id };
  op: 'add' | 'update' | 'remove';
  before?: unknown; after: unknown;     // after = engine output, not model text, for any computed value
  why?: string; source?: string;        // same as Recommendation {value, why, source}
  conflict?: 'edited_by_you';
}
```

---

## 8. Sketches

### 8.1 Editor: grounded ghost text (E1)

```
  Offsite plan                                                        ⋯
  ─────────────────────────────────────────────────────────────────────
  Fourteen people have confirmed. The venue budget is $4,200.00
                                                      ^^^^^^^^^ ghost, tertiary ink
                                                      ⌐ Offsite budget › Venue      (source chip)

  Tab insert (text + link to the row)   ⌥→ one word   Esc dismiss   keep typing to ignore
```

### 8.2 Editor: selection "Tidy" with inline diff (E2)

```
  ┌──────────────────────────────────────────────────────────────────┐
  │ we ~~should probably~~ will move the launch to ~~the 14th~~      │
  │ 14 January, ~~because of the fact that~~ because QA needs        │
  │ another week.                                                    │
  └──────────────────────────────────────────────────────────────────┘
   Tidy · 3 changes   [Show original]   Esc Discard    ⏎ Accept
                      click a change to keep your words for it
   ! "14 January" adds a month that was not in your text. Check it.
```

### 8.3 Sheets: formula from words, verified (S1)

```
  fx │ =sum of amount for groceries in november
     ├──────────────────────────────────────────────────────────────────
     │ =SUMIFS(D2:D412, C2:C412, "Groceries",
     │         B2:B412, ">="&DATE(2026,11,1), B2:B412, "<"&DATE(2026,12,1))
     │ = 612.40     23 rows matched · Show rows
     │ Tab use formula        Esc keep my text
     └──────────────────────────────────────────────────────────────────
     (value computed by the sheet engine; the cell stores the formula)
```

### 8.4 Databases: view from a sentence + property chips (D1, D2)

```
  Invoices                                        ▤ Table ▾
  ┌───────────────────────────────────────────────────────────────────┐
  │ unpaid over 500 from last quarter                                 │
  │ [Status is not Paid ×] [Amount > 500 ×] [Date in Q3 2026 ×]       │
  │ 9 rows · ⏎ apply   Save as view                                   │
  └───────────────────────────────────────────────────────────────────┘
   Name                Client        Amount     Status      Owner
   Logo refresh        Northwind      1,200.00  ( Sent? )   ( Maya? )
                                                 hover: "5 similar rows are Sent"
   Tab accept chip · Esc dismiss · chips only use existing options
```

### 8.5 Money: import review with a suggested tier (M1)

```
  Import · Checking · 86 transactions
  ───────────────────────────────────────────────────────────────────────
   Date     Payee               Amount     Category
   02 Dec   Blue Bottle          −6.50     Coffee          rule
   02 Dec   City Water          −48.20     Utilities       learned
   03 Dec   Pho Saigon          −23.10     ( Dining out? )  suggested · why
   04 Dec   ACME PAYROLL      +2,950.00    Income          rule
   …
  ───────────────────────────────────────────────────────────────────────
   61 by rules · 9 learned · 12 suggested · 4 not categorised
   [Accept all suggested]        Back      Import 86 transactions
   (amounts and dates come from your file; nothing is applied until Import)
```

### 8.6 Palette intent → plan → change set → one undo (P1)

```
  ⌘K  turn my meeting notes from this week into tasks due friday
  ─────────────────────────────────────────────────────────────────────
   No command matches.
   ⌘⏎  Do: turn my meeting notes from this week into tasks due Friday
  ─────────────────────────────────────────────────────────────────────

  Plan                                            (edit before running)
   1 Find meeting notes edited Mon 8 – Sun 14 Dec   · 4 pages
   2 Collect unchecked action items                 · 11 items
   3 Add them to Tasks, due Fri 19 Dec, linked back · 11 rows   ✎ ×
                                     [Cancel]  [Preview changes]

  Review · 11 changes in Tasks                         Add 11
   + Send Q1 budget draft      Fri 19 Dec   ← Weekly sync, 9 Dec   why
   + Book offsite venue        Fri 19 Dec   ← Offsite plan         why
   …                                          (uncheck to skip)
                                     [Back]    [Apply 11 changes]

  ✓ Added 11 tasks · Undo                     (one undo, checkpoint saved)
```

---

## 9. What not to build

| Don't | Why |
|---|---|
| A chat side panel, an "AI" tab in the right panel, a floating assistant bubble, a persona | The user said no chatbot; the right panel is Outline · Page info · Guide (`RightPanel.tsx:1-5`); Dia shows chat-in-sidebar still reads as chat [37] |
| Sparkle buttons, "Ask AI" on every surface, purple gradients, glow, "thinking" shimmer loops | `docs/DESIGN.md:384`; `glyphCore.tsx:52`; no idle loops (`ULTRANOTE-1.0.md:190`); sparkle is ambiguous [49] |
| An `AI()` cell function or any model-written *value* in a cell, row or transaction | Microsoft advises against `COPILOT()` for accuracy and is retiring it [16][17]; Sheets `AI()` limits [22] |
| Background "auto-update" columns that rewrite data on their own | Cost and reliability problems reported for autofill/AI columns [40][41][29a] |
| Auto-apply on money, taxes, deletes, exports or anything sent off-device | Automation bias [46]; irreversible actions need guards [35] |
| Generated summaries containing numbers ("you spent 12% more") | Numbers must come from T0 with "Show math" (`types.ts:130-146`) |
| Prose autocomplete on every keystroke by default | Shorter, more generic, homogenised writing [12][13]; dismissal fatigue [3] |
| Proactive pop-ups or toasts while typing; AI notification badges | Interruption cost; breakpoints only [47][48] |
| A transcript or step log as the result of an agent run | Result = change set + summary line + one undo (§7) |
| A silent cloud fallback | Local and private by construction; CSP (`tauri.conf.json:48`) |
| A sixth settings section called "AI" | 1.0 brief fixes five sections (`ULTRANOTE-1.0.md:116-134`) |

---

## 10. Answering the earlier "no local AI" decision

`PROGRAMME-v3.md:592` killed local AI for 1.0 for four reasons. The design here answers each without reopening 1.0:

| Objection | Answer in this design |
|---|---|
| "Contradicts 'less AI-made'" | No AI look at all: no sparkles, no chat, no gradients; suggestions use the app's own controls and words (§4.1, §9) |
| "Conflicts with the CSP" | Inference runs in the Rust process behind IPC; the WebView never opens a new connection (`tauri.conf.json:48` unchanged) |
| "Adds model weight" | Weights are an opt-in download, not in the installer; T0 features work without them |
| "35% of consumers reject AI on their devices" | Off by default, local only, fully removable; the app is complete without it; no marketing as "AI app" |

---

## 11. What 1.0 should do now (no AI shipped, cheap seams)

These help 1.0 users today and make ambient AI a later add-on rather than a rewrite:

1. **One undo vocabulary.** Every mutating action across editor, sheets, databases, finance and life apps records a
   *label* and a *group key* in its undo system (`ops.rs:155`, `GridController.ts:1288`, `src/stores/undo.ts:10-16`).
   Audit the commands that bypass the app stack.
2. **Preview twins.** Every mutating IPC command used by bulk actions gets a `dryRun`/preview form returning a diff
   (several exist: `contract.ts:369,406,422`). Missing ones: bulk `db_rows_update`, view patches, page block edits.
3. **Provenance on writes.** Add `origin: 'user' | 'rule' | 'learned' | 'import' | 'app'` to row/transaction writes
   (extends `types.ts:1176`). This also powers "Edited by you" conflict detection without heuristics.
4. **Typed action registry.** Give `AppCommand` (`src/app/commands.ts:25`) an optional argument schema and an
   optional `preview()`. The same registry then serves the palette, shortcuts, automation and, later, model tool calls.
5. **Central privacy filter.** One Rust function decides what text is eligible for indexing/derivation (`secret`,
   locked pages, vault state), used by search today and by any future model context builder.
6. **Background job lane with cancellation and priority** (jobs exist, `J<>` in `contract.ts:422,872`): make sure a
   low-priority job can never delay Home, Money Overview or typing (perf targets `ULTRANOTE-1.0.md:199-213`).
7. **Reserve the "why" pattern.** Promote `WhyChip` and `DiffPreview` from `WizardSheet.tsx` into the `src/ui` kit so
   every surface can show a source and a change set the same way.

None of these is AI; all are consistent with the 1.0 brief.

---

## 12. How to tell it is working

| Signal | Target / meaning |
|---|---|
| Shown rate per surface | Low by design (Smart Reply showed on ~11% of messages [39]) |
| Acceptance rate | Track, but never optimise alone [7] |
| Retained after 60 s (not undone, not edited away) | Primary quality signal (Copilot tracks accepted-and-retained characters [6]) |
| Undo within 60 s of accept/apply | Wrongness signal; alert above a threshold per surface |
| Keystroke latency p99 with AI on vs off | No difference |
| Ghost p50/p95; plan time; dry-run time | §5 budgets |
| Mutes and off-switch use per surface | Annoyance signal |
| Offline evals | Formulas judged by execution on held-out sheets (SpreadsheetBench-style [21]); categorisation vs user-confirmed labels; grounding check pass rate; tool-call validity (should be 100% with constrained decoding) |

All metrics stay on device (no telemetry of content); an optional local "AI activity" view under Privacy & security
→ More options could list them for the user.

---

## 13. Risks

- **Semantically wrong but valid output** (a formula over the wrong range; a plausible category). Mitigated by showing
  rows read and counts, asking when ambiguous, and keeping rules above suggestions; not eliminated.
- **Over-reliance and automation bias** grow with good accuracy; explanations can make it worse [45][46].
- **Performance and battery**: a resident 1–2 B model competes with the app's perf targets and "no idle CPU";
  8 GB machines and 6 GB GPUs shared with the OS are tight for T3.
- **Prompt injection** from imported content (web clips, Google Docs, CSV memos) steering an agent run; tools must be
  scoped to the intent's objects, guards on irreversible steps, imported text treated as data.
- **Writing homogenisation** and shorter writing if prose completion is on [12][13].
- **Small-model tool calling is unreliable without constraints** (Raycast's warning [31]); constrained decoding is
  required, not optional.
- **Cross-store atomicity**: a change set touching sheets + databases + finance cannot be one database transaction
  today; needs an apply coordinator with rollback.
- **Identity**: the project already rejected "AI-made" aesthetics (`PROGRAMME-v3.md:592`); a careless first feature
  could undo that positioning.

## 14. Open questions

1. Where do AI controls live within the five settings sections: Privacy & security → More options, or General?
2. ⌘K fall-through row only, or also a dedicated ⌘J?
3. Prose continuation: off by default (recommended) or Low?
4. Is per-property auto-apply (Linear style) acceptable for low-stakes database fields?
5. Should E1 insert a *live* inline value (new node type that recomputes) or static text with a source link?
6. Disclosure wording: "Suggested" only, or "Suggested on this device"?
7. Language coverage for the small model (non-English notes)?
8. Training data for the fine-tuned T2: synthetic tasks generated from the app's own schemas and seeds? (models
   dimension)

## 15. Sources

Inline completion and NES
- [1] VS Code: AI-powered suggestions (NES, Tab/Esc, gutter): https://code.visualstudio.com/docs/editing/ai-powered-suggestions ; Visual Studio NES: https://learn.microsoft.com/en-us/visualstudio/ide/copilot-next-edit-suggestions
- [2] Copilot NES public preview for Xcode and Eclipse (2025-11-18): https://github.blog/changelog/2025-11-18-github-copilot-next-edit-suggestions-nes-now-in-public-preview-for-xcode-and-eclipse
- [3] Configurable eagerness (2026-10-27): https://code.visualstudio.com/blogs/2026/10/27/configurable-eagerness
- [4] Visual Studio Magazine on eagerness: https://visualstudiomagazine.com/articles/2026/10/28/github-copilot-lets-vs-code-developers-dial-ai-suggestions-up-or-down.aspx
- [5] Long-distance NES (2026-02-26): https://code.visualstudio.com/blogs/2026/02/26/long-distance-nes
- [5a] Unified inline editing model technical report (2026-12-01): https://code.visualstudio.com/blogs/2026/12/01/technical-report-building-unified-inline-code-editing-model ; inline suggestions model part two: https://code.visualstudio.com/blogs/2026/09/23/building-the-github-copilot-inline-suggestions-model-part-two
- [6] GitHub: The road to better completions (snippet): https://github.blog/ai-and-ml/github-copilot/the-road-to-better-completions-building-a-faster-smarter-github-copilot-with-a-new-custom-model/ ; NES custom model training: https://github.blog/ai-and-ml/github-copilot/evolving-github-copilots-next-edit-suggestions-through-custom-model-training/
- [7] Mozannar et al., When to show a suggestion? (AAAI 2024): https://arxiv.org/abs/2306.04930
- [8] Cursor: Tab with online RL: https://cursor.com/blog/tab-rl
- [9] Google Research: Smart Compose: https://research.google/blog/smart-compose-using-neural-networks-to-help-write-emails/
- [10] Chen et al., Gmail Smart Compose (KDD 2019): https://arxiv.org/abs/1906.00080
- [11] Ziegler et al., Productivity assessment of neural code completion (2022): https://arxiv.org/abs/2205.06537
- [12] Arnold, Chauncey, Gajos, Predictive text encourages predictable writing (IUI 2020): https://kgajos.seas.harvard.edu/papers/arnold20predictive.pdf
- [13] Agarwal, Naaman, Vashistha, AI suggestions homogenize writing toward Western styles (CHI 2025): https://arxiv.org/abs/2409.11360
- [26] Zed: Zeta2: https://zed.dev/blog/zeta2
- [27] Hugging Face: zed-industries/zeta, zeta-2, zeta-2.1: https://huggingface.co/zed-industries/zeta-2
- [28] Hugging Face: sweepai/sweep-next-edit-1.5B (and 0.5B): https://huggingface.co/sweepai/sweep-next-edit-1.5B

Writing tools, proactive suggestions, constrained decoding
- [14] Apple: Use Writing Tools on Mac: https://support.apple.com/guide/mac-help/mchldcd6c260
- [15] MacRumors: Apple Intelligence Writing Tools guide: https://www.macrumors.com/guide/apple-intelligence-writing-tools
- [38] Google: Pixel Magic Cue: https://blog.google/products/pixel/google-pixel-magic-cue-ai-feature/
- [38a] Google support: Magic Cue: https://support.google.com/pixelphone/answer/16508057
- [39] Kannan et al., Smart Reply (KDD 2016): https://arxiv.org/abs/1606.04870
- [51] Apple WWDC25: Deep dive into the Foundation Models framework (guided generation, tool calling): https://developer.apple.com/videos/play/wwdc2025/286/
- [52] Apple Intelligence Foundation Language Models Tech Report 2025: https://arxiv.org/pdf/2507.13575

Spreadsheets
- [16] Microsoft: COPILOT function: https://support.microsoft.com/office/copilot-function-5849821b-755d-4030-a38b-9e20be0cbf62
- [17] PC Gamer on COPILOT() accuracy warning: https://www.pcgamer.com/software/ai/microsoft-launches-copilot-ai-function-in-excel-but-warns-not-to-use-it-in-any-task-requiring-accuracy-or-reproducibility
- [18] Microsoft 365 blog: Agent Mode and Office Agent (2025-09-29): https://microsoft.com/en-us/microsoft-365/blog/2025/09/29/vibe-working-introducing-agent-mode-and-office-agent-in-microsoft-365-copilot
- [19] Excel blog: Building Agent Mode in Excel (snippet): https://techcommunity.microsoft.com/blog/excelblog/building-agent-mode-in-excel/4457320
- [20] Excel blog: Agent Mode GA on desktop (snippet): https://techcommunity.microsoft.com/blog/excelblog/agent-mode-in-excel-is-now-generally-available-on-desktop/4457408
- [21] SpreadsheetBench: https://spreadsheetbench.github.io
- [22] Google: AI function in Sheets: https://support.google.com/docs/answer/15877199
- [23] Google: Help me organize: https://support.google.com/docs/answer/13951830
- [23a] Google: Build or edit sheets with Gemini: https://support.google.com/docs/answer/16959434
- [25] Quadratic: transparency in AI spreadsheet analysis: https://www.quadratichq.com/blog/ai-spreadsheet-analyzer-why-transparency-matters ; AI code assistant: https://docs.quadratichq.com/python/ai-code-assistant
- [32] Microsoft Research: Flash Fill: https://www.microsoft.com/en-us/research/project/flash-fill-excel-feature-office-2013/
- [33] Joshi et al., FLAME: a small language model for spreadsheet formulas (AAAI 2024): https://arxiv.org/abs/2301.13779
- [34] Gordon et al., Co-audit: tools to help humans double-check AI-generated content (2023): https://arxiv.org/abs/2310.01297

Databases
- [24] Notion MCP: suggested edits/comments: https://developers.notion.com/guides/mcp/tools-comments
- [24a] Notion 3.0 release (2025-09-18): https://notion.com/releases/2025-09-18
- [29] Airtable: Using Airtable AI in fields: https://support.airtable.com/docs/using-airtable-ai-in-fields
- [29a] Coda community: AI column improvements (forum): https://connect.superhuman.com/t/launched-ai-column-improvements/60674
- [40] Notion: Autofill: https://www.notion.com/help/autofill
- [41] eesel: Notion AI autofill review (secondary): https://www.eesel.ai/blog/notion-ai-autofill

Command bars, triage, inbox, agents
- [30] Raycast: AI Commands: https://manual.raycast.com/ai/ai-commands
- [30a] Linear: Triage Intelligence: https://linear.app/docs/triage-intelligence
- [30b] Linear changelog: auto-apply triage suggestions (2025-09-19): https://linear.app/changelog/2025-09-19-auto-apply-triage-suggestions
- [31] Raycast: AI Extensions (approvals, local tool calling): https://manual.raycast.com/ai/ai-extensions
- [35] Mozannar et al., Magentic-UI (2025): https://arxiv.org/abs/2507.22358
- [36] Superhuman: The next Superhuman AI: https://blog.superhuman.com/the-next-superhuman-ai/
- [36a] Superhuman help: Superhuman Mail for Gmail: https://help.superhuman.com/hc/en-us/articles/46183279736461-Superhuman-Mail-for-Gmail
- [36b] TechCrunch on Superhuman Auto Drafts (2026-07-14): https://techcrunch.com/2026/07/14/superhumans-new-auto-draft-feature-almost-makes-me-like-ai-replies/
- [37] Dia coverage: TechCrunch https://techcrunch.com/2025/06/11/the-browser-company-launches-its-ai-first-browser-dia-in-beta ; TechRadar https://www.techradar.com/computing/artificial-intelligence/ai-comes-to-the-url-with-a-new-web-browser-that-answers-you-back ; Viget review https://www.viget.com/articles/the-dia-ai-browser/
- [37a] Cursor docs: Checkpoints: https://docs.cursor.com/agent/chat/checkpoints
- [37b] Cursor forum: release removed Keep/Undo (forum, unverified): https://forum.cursor.com/t/cursor-3-5-17-removed-keep-undo-and-applies-agent-changes-directly/161325
- [37c] VS Code: Reviewing and controlling agent changes: https://code.visualstudio.com/learn/foundations/reviewing-and-controlling-agent-changes
- [37d] Figma help: Rename layers with AI: https://help.figma.com/hc/en-us/articles/23570416033943
- [37e] Figma forum: AI rename not working: https://forum.figma.com/report-a-problem-6/figma-ai-rename-not-working-52882

Mixed initiative, reliance, interruption, latency
- [42] Horvitz, Principles of mixed-initiative user interfaces (CHI 1999): https://erichorvitz.com/chi99horvitz.pdf
- [43] Amershi et al., Guidelines for Human-AI Interaction (CHI 2019): https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/ (PDF: https://research.microsoft.com/%7Ehorvitz/Guidelines_Human_AI_Interaction.pdf)
- [44] Nielsen Norman Group: response time limits: https://www.nngroup.com/videos/3-response-time-limits-interaction-design/ ; topic page: https://www.nngroup.com/topic/response-time/
- [45] Passi & Vorvoreanu, Overreliance on AI: literature review (2022): https://microsoft.com/en-us/research/?p=854967
- [45a] Microsoft AI playbook: Overreliance on AI: https://learn.microsoft.com/en-us/ai/playbook/technology-guidance/overreliance-on-ai/overreliance-on-ai
- [45b] Microsoft: Appropriate reliance on GenAI (2024): https://microsoft.com/en-us/research/uploads/prodnew/2024/03/GenAI_AppropriateReliance_Published2024-3-21.pdf
- [46] Parasuraman & Manzey, Complacency and bias in human use of automation (2010): https://pubmed.ncbi.nlm.nih.gov/21077562/
- [47] Mark, Gudith, Klocke, The cost of interrupted work (CHI 2008): https://www.ics.uci.edu/~gmark/chi08-mark.pdf
- [48] Iqbal & Bailey, breakpoints (CHI 2007): https://www.interruptions.net/literature/Iqbal_Bailey-CHI07.pdf
- [49] NN/g: The AI sparkles icon problem: https://nngroup.com/articles/ai-sparkles-icon-problem/

Models
- [50] Hugging Face: LiquidAI/LFM3-1.7B model card (via HF API): https://huggingface.co/LiquidAI/LFM3-1.7B ; other Liquid models seen via API: LFM2.5-350M, LFM2.5-1.2B-Instruct, LFM2.5-2.6B, LFM2.5-8B-A1B, LFM2.5-24B-A2B

---

## Notes for the main session (memory candidates)

- From the repo (not memory): `docs/design/PROGRAMME-v3.md:592` records that local AI (S20) was killed unanimously for
  the v3 programme; `docs/BRAINSTORM.md:239,403` record "proposals only, never auto-apply" for AI. Worth remembering as
  context for any AI planning.
- From the repo: ⌘J and ⌘. are unbound (`src/app/shortcuts.ts`, grep) as of this reading.
- From memory (read-only, context only): 1.0 is paused in its final fix round. Memory contained no instructions
  directed at this task.

---

## Fact-check

Reviewer: a skeptical fact-check pass, 2026-12-15. This section only adds; nothing above it was changed.

**Method.** I re-read every codebase citation in the repository (read-only). I checked papers against arXiv
abstracts and full texts (the arXiv API was reachable) and models against the Hugging Face API and the raw model
cards and licences. For products I used web-search snippets, because WebFetch could not resolve cursor.com,
code.visualstudio.com or support.microsoft.com, and the proxy refused kgajos.seas.harvard.edu. Any verdict that
rests only on a snippet says so. Labels: **confirmed** (the source says it), **corrected** (true in part, or the
plan draws the wrong conclusion), **refuted** (false), **unverifiable** (could not be checked from here).

### F1. Verdicts on the claims the plan depends on most

| # | Claim in the report | Verdict | What the source actually says |
|---|---|---|---|
| 1 | Cursor Tab RL: reward +0.75 accept / −0.25 reject / 0 not shown, so a suggestion is shown only if p(accept) > 25%; 21% fewer suggestions; 28% higher accept rate (§2.1, [8]) | **confirmed** (snippet, vendor claim) | Search snippets of cursor.com/blog/tab-rl (Sept 2025) give the same rewards, the same 25% break-even and "about a fifth fewer, accept rate up by more than a quarter". "~400 M requests/day" is **unverifiable** here. |
| 2 | Copilot Low eagerness: 29% fewer dismissals and 28% shorter suggestions than Medium (§0.4, [3]) | **confirmed** (secondary) | Visual Studio Magazine, 2026-10-28, reporting Microsoft A/B tests. The same report says **High** gave 40% more suggestions and **+40% accepted-and-retained characters**. So Low cuts annoyance, while High delivered more retained value for those users. "Low by default" is a choice, not a finding. https://visualstudiomagazine.com/articles/2026/10/28/github-copilot-lets-vs-code-developers-dial-ai-suggestions-up-or-down.aspx |
| 3 | Smart Reply's triggering model shows suggestions on ~11% of messages (§2.7, [39]) | **confirmed** | Full text (arXiv 1606.04870): "the fraction of triggered messages in the deployed system, which is 11%"; triggering AUC 0.854. https://arxiv.org/abs/1606.04870 |
| 4 | Smart Compose targets ~100 ms; the report uses this as the basis for "ghost ≤ 300 ms p50 after a 300–500 ms pause" (§5) | **corrected** | The Google blog says ~100 ms. The KDD paper is stricter: "the 90th percentile latency to be under 60ms", and suggestions are made **on every keystroke** (arXiv 1906.00080, §1). The report's budget is 5–10× looser, and its ghost appears about 0.6–1.1 s after the last keystroke. That can work for a pause-triggered *grounded* completion, but Smart Compose is not evidence for it. The budget still has to be measured on the reference laptops; the report contains no evidence that a 1–2 B model meets ≤ 300 ms p50 on CPU once the context is prefilled. https://arxiv.org/abs/1906.00080 |
| 5 | Excel `COPILOT()`: Microsoft advises against it for accuracy or reproducibility; no new formulas after 2026-09-14 (§2.3, [16][17]) | **confirmed** (secondary) | Message Center MC1454373 (via Office Watch, The Register, Windows Central): retired on 2026-09-14 and never GA. Microsoft sends users to the **Copilot side pane** (a chat panel) instead. So the market leader retreated from an in-cell AI value to chat; the report's "program, not value" approach avoids both. https://mc.merill.net/message/MC1454373 ; https://office-watch.com/2026/excel-copilot-function-removed/ |
| 6 | Google Sheets `AI()`: no whole-sheet access, text-only output, cannot be nested (§2.3, [22]) | **confirmed** (snippet of the support page) | "doesn't have access to your entire spreadsheet", text-only responses, "Embedded AI functions aren't supported". https://support.google.com/docs/answer/15877199 |
| 7 | FLAME: a 60 M-parameter model beat much larger models in 10 of 14 settings (§2.3, [33]) | **confirmed, with scope** | The abstract says 10 of 14 **repair and completion** settings, against Codex Davinci (175 B), Cushman (12 B) and CodeT5 (220 M), which are 2023-era baselines. It does not test natural language → formula, which is S1's main case. https://arxiv.org/abs/2301.13779 |
| 8 | Excel Agent Mode scored 57.2% on SpreadsheetBench (912 tasks) (§2.3, [19]) | **confirmed** (snippet of Microsoft's blog) | 57.2% on all 912 instructions, graded with the authors' openpyxl script. Microsoft notes the benchmark leaves out PivotTables, charts and formatting. In other words, a frontier cloud agent still fails about 43% of spreadsheet tasks, which supports "engine verifies, user reviews". |
| 9 | Mozannar et al.: hiding likely-rejected suggestions helps; optimising acceptance alone lowers quality (§2.1, [7]) | **confirmed, with scope** | The abstract says so. It is a **retrospective** evaluation on logs from 535 programmers, not a live deployment. https://arxiv.org/abs/2306.04930 |
| 10 | Arnold, Chauncey, Gajos (IUI 2020, N = 109): predictive text makes writing shorter and more predictable; smaller benefit for fast typists (§2.1, [12]) | **confirmed** (Harvard pages via search; PDF host blocked) | 109 participants × 12 captions; fewer adjectives ("skip nudging"); speed gains shrink for fast typists. The report's "phrase suggestions are worse than word suggestions" is **unverifiable** here. https://hci.seas.harvard.edu/publications/predictive-text-encourages-predictable-writing |
| 11 | Agarwal, Naaman, Vashistha: AI suggestions homogenise writing toward Western styles (118 participants) (§2.1, [13]) | **confirmed** | 118 participants from India and the US; Indian participants shifted toward Western styles. https://arxiv.org/abs/2409.11360 |
| 12 | Magentic-UI: co-planning, co-tasking, action guards with configurable frequency (§2.6, [35]) | **confirmed** | The abstract lists co-planning, co-tasking, multi-tasking, action guards and long-term memory. Per the paper and MSR blog snippets, guards use a three-level irreversibility heuristic plus an LLM judge, and approval frequency is user-configurable. https://arxiv.org/abs/2507.22358 |
| 13 | Constrained decoding makes small-model tool calls reliable; §12 says tool-call validity "should be 100% with constrained decoding" (§0.8, §7.3, §12, [51][52]) | **corrected** (important) | Apple's report does describe guided generation and constrained tool calling (arXiv 2507.13575). But constraints guarantee **syntax, not correctness**. In "The Constraint Tax" (arXiv 2605.26128), Qwen2.5-1.5B scored 91.5% executable accuracy on a calendar tool-call task with prompt-only JSON and **48.0%** under a hard tool-call schema; both runs were 100% schema-valid. Across sub-3B models, hard schemas raised validity from 61.5% to 100% but cut answer accuracy from 19.7% to 11.0%, and wrong-but-valid outputs rose to 88.9%. arXiv 2609.23742 finds the same split for 0.6–4 B models: constrained decoding fixes type failures but not instruction-semantic ones such as multi-step function calls. The recommended pattern is "reason free, constrain late", with schema validity, executable accuracy and the wrong-but-valid rate reported **separately**. https://arxiv.org/abs/2605.26128 ; https://arxiv.org/abs/2609.23742 |
| 14 | Raycast warns that local tool calling via Ollama is unreliable, so constraints are mandatory (§2.5, §13, [31]) | **corrected** | Raycast's v1.104 notes (2025-12-16) blame Ollama's missing **tool choice and streaming of tool calls**, which is a runtime limitation. The warning is not evidence about small-model capability, and it does not show that constrained decoding fixes the problem. https://www.raycast.com/changelog/macos-v1 |
| 15 | Sweep next-edit 0.5B/1.5B: < 500 ms locally, 8 k context, Qwen2.5-Coder base, Apache-2.0 (§2.1, [28]) | **confirmed** (vendor claim) | The HF card says so: Q8_0 GGUF, "under 500ms (with speculative decoding)", no hardware stated; created 2026-01-20 and 2026-01-28. It is a **code** next-edit model, so it shows that sub-2 B latency is feasible but says nothing about quality on prose or notes. https://huggingface.co/sweepai/sweep-next-edit-1.5B |
| 16 | Zeta-2: 8.25 B, fine-tuned from Seed-Coder-8B-Base, Apache-2.0, 30% better acceptance than Zeta-1 (§2.1, [26][27]) | **confirmed** (30% is Zed's own claim) | HF API: 8,250,462,208 BF16 params, base `ByteDance-Seed/Seed-Coder-8B-Base`, Apache-2.0, created 2026-03-23. Zed says the base-model swap was worth only about 1 point; most of the gain came from about 100 k opt-in training examples and distillation. That is a data lesson for T2. https://zed.dev/blog/how-we-developed-zeta2 |
| 17 | LFM3-1.7B: 1.73 B params, 256 K context, ~1 GB at 4-bit, licence "lfm1.0" (§5, [50]) | **corrected** (licence terms missing) | The numbers are right: 1,728,801,536 params, `max_position_embeddings` 262144, "about 1 GB" at 4-bit, created 2026-10-23. What the report leaves out: **LFM Open License v1.0 withholds commercial-use rights from any legal entity with ≥ US$10 M annual revenue** (LICENSE §1 "Threshold", §5(a)–(b)). It is not an OSI licence. Other facts the plan needs: the model card itself says it is "not recommended for agentic coding or complex multi-step reasoning"; it is a new architecture (`model_type: lfm3`) that needs **llama.cpp ≥ b11960**; and the NVFP4 GGUF needs b12088, where "older builds load the file but produce incorrect output". Official GGUF, ONNX, MLX and OpenVINO builds exist, so a Rust host via llama.cpp bindings or ONNX Runtime is plausible; pure-Rust (candle, mistral.rs) support for `lfm3` is **unverifiable**. https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/LICENSE ; https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF |
| 18 | Linear: per-property auto-apply (2025-09-19); auto-applied values marked; rationale on hover (§2.5, [30a][30b]) | **confirmed** (snippet) | Auto-applied properties are "clearly marked in the suggestions header", with reasoning on hover. Launched as a Technology Preview for Business and Enterprise plans; the timeline lists it as 2025-09-18. |
| 19 | Notion autofill "Auto-update on page edits" runs ~5 min after edits; reported unreliable (§2.4, [40][41]) | **confirmed, weakly** | The 5-minute figure appears in only one localized Notion help page snippet. The reliability complaints come from one third-party blog. |
| 20 | Cursor removed Keep/Undo and applies agent changes directly; users objected (§2.6, [37b]) | **corrected** | Several forum threads exist (3.5.17, 3.9.16), but a community reply says only the *global* Keep All / Undo All went, when auto-approve was added, and that per-file Keep/Undo remains. There is no official Cursor statement. It is evidence of user objection, not of a product decision. |
| 21 | Apple Writing Tools: underline per change, explanation per change, "use original" per change, Revert (§2.2, [14]) | **confirmed, with caveat** | The Mac help page has "View changes and an explanation for each change" and Revert; the iPad page has "Use Original". Several users report missing highlights in Pages. As the report says, the pattern is right but Apple's own execution is uneven. |
| 22 | NN/g: the sparkle is ambiguous, many users read the star as "favourite" (§2.8, [49]) | **corrected** | NN/g's 73% figure is for the **star** icon (save/favourite), not the sparkle. Google's own research reports that users do recognise the sparkle as AI. The no-sparkle rule rests on the project's own DESIGN.md:384, not on this study. https://design.google/library/ai-sparkle-icon-research-pozos-schmidt |
| 23 | GitHub custom completion model: +12% acceptance, −35% latency; GitHub warns against chasing acceptance (§2.1, [6]) | **confirmed** (snippet) | Also +20% accepted-and-retained characters and 3× throughput. Same warning about over-focusing on acceptance. |

### F2. Codebase claims (all re-read in /home/user/ultra-note)

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| C1 | Sheet `UndoGroup {label,key,ops}`, same-key merge, `transact` atomic with rollback | **confirmed, nuance** | `crates/emp-sheets/src/workbook/ops.rs:155-160,182-193,509-540`; cap `UNDO_GROUPS = 200` (`crates/emp-sheets/src/limits.rs:38`). Rollback runs on `Err` only. On a **panic**, `catch_unwind` returns `Internal("edit panicked")` and ops already applied are not inverted (`ops.rs:516-540`). An apply coordinator must not assume panic-safety. |
| C2 | `writeCells(..., undoGroup)` | **confirmed** | `src/features/sheets/GridController.ts:1288,1303`. |
| C3 | App command stack `{label, do, undo, expiresAt}`, cap 100, ⌘Z routes editor → sheet → stack | **confirmed** | `src/stores/undo.ts:1-16,33`. |
| C4 | "Three undo systems with labels and grouping" (§0.3) | **corrected** | ProseMirror history groups by time (`src/features/editor/extensions/index.ts:22`) but has **no labels**. Only the sheet groups and the app stack carry labels. |
| C5 | 6 s undo toast | **confirmed** | `src/stores/toasts.ts:17,21` (`duration: 6000`, which callers can override through `...o`). |
| C6 | IPC preview/verify endpoints at `contract.ts` 120, 155, 176, 220, 232, 241, 245, 316, 319, 340, 369, 378, 422, 872 | **confirmed** | Every line matches. Rust handlers exist: `src-tauri/src/commands/sheet.rs:1280,1310`, `db.rs:897`, `lifeapp.rs:280`, `versions.rs:74`, `import.rs:698`, `finance.rs:5126-5326` (dry run). |
| C7 | S1 can show "= 612.40 · 23 rows matched · Show rows" from `sheet_eval` (§6.3, §8.3) | **corrected** | `sheet_eval` returns only `{display, value, error?}` (`src/backend/contract.ts:316`). The Rust side formats with `"General"` and the default `NumLocale` (`crates/emp-store/src/repo/workbooks.rs:1133-1138`), so a money result shows unformatted. Precedents exist only for stored cells (`sheet_get_cell … precedents`, `src-tauri/src/commands/sheet.rs:334`). Matched-row counts and read ranges for an ad-hoc formula need a **new engine API**; this is a real prerequisite, not reuse. |
| C8 | `db_formula_check` can show sample results (D3) | **confirmed** | `FormulaCheckResult.preview: string[]` (`src/backend/types.ts:739-744`). |
| C9 | `WhyChip` with "Source:", `DiffPreview` with Add/Update/"Edited by you"; `PlanDiff` as the base for `ChangeSet` | **confirmed, nuance** | `src/features/lifeapps/WizardSheet.tsx:573,584,590,596-602`. Kinds also include Replace and "To Trash". `PlanDiff` is **declared twice** and merged (`src/backend/types.ts:975` and `:2115`, which adds `remove`/`stay`), so any `ChangeSet` must generalise the merged shape. |
| C10 | `Recommendation {value, why, source}`; import confidence `'rule' \| 'learned' \| 'none'` | **confirmed** | `crates/emp-store/src/lifeapps/recommend.rs:12-21`; `src/backend/types.ts:1176`. |
| C11 | Tab conflicts with ghost acceptance; history `newGroupDelay: 500`; suggest plugin skips code and IME | **confirmed** | `src/features/editor/extensions/keymap.ts:428-433`. Tab handling ends `indent(...) \|\| true`, so it **always** consumes Tab and the ghost handler must have higher extension priority. Also `index.ts:22` and `suggest.ts:1-4`. |
| C12 | CSP `connect-src "ipc: http://ipc.localhost"` | **confirmed** | `src-tauri/tauri.conf.json:48`. |
| C13 | Prior decisions (PROGRAMME-v3 S20, DESIGN "AI tells", Sparkles never shown, BRAINSTORM "never auto-apply", SPEC `secret` excluded from AI) | **confirmed, one omission** | `docs/design/PROGRAMME-v3.md:592`, `docs/DESIGN.md:384`, `src/ui/icons/glyphCore.tsx:52`, `docs/BRAINSTORM.md:239,395,403`, `docs/SPEC.md:1398`. The same S20 line also says **"Don't market 'no AI' as identity, either: Obsidian's opt-in AI plugins have millions of downloads"**, which §1/§10 leave out. The kill applied to the v3 programme; §10's phrase "killed local AI for 1.0" overstates it slightly. |
| C14 | ⌘J and ⌘. are unbound, so ⌘J is free for "Do…" | **corrected** | Neither appears in `SHORTCUTS` (`src/app/shortcuts.ts:27-35`). But **Ctrl+J already navigates the palette list** (`src/features/search/CommandPalette.tsx:1279`: `e.ctrlKey && (j \| k \| n \| p)`), and `mod` is Ctrl on Windows and Linux. A global `mod+j` would collide there. Plain `j`/`k` are also taken on Home and row pages (`HomePage.tsx:427`, `RowPage.tsx:108`). |
| C15 | "Secret properties and locked pages are excluded at index time, as today" (§6.9); "keep the secret/locked-page exclusion central" (§11.5) | **refuted** (locked pages) | `locked` is a **read-only** page flag (`crates/emp-store/src/model/page.rs:19`; `keymap.ts:474` "Read-only (locked pages, trash)"; `PageHeader.tsx:179` "Locked page"). Nothing in `crates/emp-store/src/search/*.rs` reads page flags. The separate-key, search/AI-excluded per-page lock in `BRAINSTORM.md:395` is **not implemented**. Secrets stay out of search by construction (stored masked in a separate table, `crates/emp-store/src/repo/rows.rs:11`), not through a filter. A central exclusion filter would be **new work**, and "locked" needs a product decision before AI. |
| C16 | Learned categorisation → "create a rule?" is the precedent M1/M2 generalise | **confirmed, but the precedent is unsafe** | `src/features/finance/MoneyHQ/Transactions.tsx:179,255,345`. `createRule` (`:258-266`) creates the rule and **immediately applies it to every uncategorised transaction with `dryRun: false`**, with no preview and no undo entry. Only `RulesEditor.tsx:141` uses `dryRun: true`. Under the report's own principles this flow must gain a preview ("would change N") and an undo before any model feeds it. |
| C17 | Capture field = preview-before-commit; Q1 adds free-text parsing | **corrected** | The preview pattern is real (`src/features/home/CaptureField.tsx:1-9`). But the capture grammar is deliberately literal: plain text "is a task … taken as written (no date guessing)" and "an ordinary sentence stays a task" (`src/features/search/capture.ts:2-7`, 1.0 brief §2.6). Q1 would silently change what Enter does for ordinary sentences. Also, "spent 12.50 coffee" with a trailing date word and `#category` **already parses deterministically** (`capture.ts:14-17`), so most of Q1's example needs no model. |
| C18 | Settings five sections; motion "typing 0 ms"; no idle loops; perf targets | **confirmed** | `docs/design/ULTRANOTE-1.0.md:116-134,180,190,199-202`. |

### F3. What the research missed or got wrong (ranked by impact on the plan)

1. **Validity is not correctness (biggest gap).** The report relies on constrained decoding as the guarantee
   (§0.8, §7.3, §12 "tool-call validity should be 100%"). The 2026 small-model studies (F1 #13) show hard schemas
   can **halve** executable accuracy for 1.5 B models while keeping validity at 100%. What the plan needs:
   - Fine-tune T2 on the exact grammar.
   - Let the model reason or draft before the constrained span ("constrain late").
   - Track **executable accuracy** and the **wrong-but-valid rate** as release gates, beside validity.
2. **Execution-based voting is the missing accuracy pattern.** For S1/S2/D2/D3/M2, the model should sample k
   candidates. T0 executes each one, and a suggestion is shown only if a majority agree on the **result**, not the
   text; otherwise nothing is shown, or the ambiguity becomes a question. Evidence:
   - FormulaSPIN's ExecVote (arXiv 2607.19354).
   - Execution-guided SQL selection lets small models beat much larger reasoning models (arXiv 2503.24364).
   This turns "can't give wrong data" into something measurable, and it fits the existing T0 engines.
3. **Licence risk.** LFM Open License v1.0 withholds commercial rights above US$10 M revenue (F1 #17). Fine for
   a small product today, but it is a future liability and must be recorded. The models dimension should compare
   Apache-2.0 alternatives.
4. **Runtime correctness risk.** LFM3 needs a recent llama.cpp, and the model card warns that older builds can
   produce **incorrect output without failing**. The plan needs pinned runtime versions and golden-output tests
   per model build in CI. For an app that promises correct data this is a data-integrity issue, not just
   operations.
5. **Embeddings are sensitive data.** T1/R1/E4 add embeddings. Text can be reconstructed from embeddings: 92% of
   32-token inputs were recovered exactly (Morris et al., arXiv 2310.06816). In an encrypted workspace, embeddings
   and any KV-cache or prompt cache on disk must be sealed like the search snapshot
   (`crates/emp-store/src/search/mod.rs:1-2`), or kept in memory only. The report covers what goes *into* prompts
   but not what derived artefacts leak. https://arxiv.org/abs/2310.06816
6. **Accessibility of ghost text and chips is not addressed.** A decoration widget is invisible to screen readers,
   and a Tab that sometimes indents and sometimes accepts is a trap for keyboard-only users. Copilot pairs inline
   suggestions with an audio cue, screen-reader readout and an "accessible view" (GitHub accessibility guide). The
   plan needs:
   - an aria-live announcement;
   - a setting so Tab never accepts;
   - a non-visual way to review a change set.
   https://accessibility.github.com/documentation/guide/github-copilot-vsc
7. **Engine prerequisites are understated.** S1's "rows matched / Show rows" (C7) and the central privacy filter
   (C15) are new Rust work, not reuse. The panic path in `transact` (C1) needs hardening before a multi-store
   apply coordinator can rely on it.
8. **The ⌘J proposal collides on Windows/Linux** (C14). The ⌘K fall-through row is the safer only entry point;
   any dedicated key must avoid Ctrl+J/K/N/P.
9. **Q1 conflicts with a deliberate 1.0 rule** (C17). Native alternative: keep Enter literal. When the model reads
   something different, show it as a **second row** ("Or: Add expense · 12.50 · Blue Bottle · yesterday", Tab to
   choose). Then the default stays predictable, matching how ⌘K shows the capture row and the page row together.
10. **1.0 seam to add: fix the learned → rule flow** (C16). It should show a dry run first and register an undo.
    This is cheap, helps 1.0 users now, and removes the one existing precedent that writes many records without a
    preview.
11. **Eagerness evidence is one-sided.** High eagerness raised retained characters by 40% (F1 #2). The data
    supports "Low by default, with a visible per-surface setting", not "Low is better".
12. **The latency budget is a target, not a finding** (F1 #4). There is no measurement of a 1–2 B model's prefill
    plus first tokens on an 8 GB CPU-only laptop with page + entity context. It needs a benchmark before E1 is
    called "must". Prefix/KV caching per focused surface (already in §5) is required, not optional.
12a. **Small-model cards themselves discourage multi-step use.** The LFM3-1.7B card advises against "complex
    multi-step reasoning". This supports keeping P1's multi-step plans on T3, and argues against stretching T2
    across them.

### F4. Net effect on the recommendation

The core design holds up, and the evidence for it got stronger: Microsoft retiring `COPILOT()` and Agent Mode's
57% both support "the model proposes programs, engines compute, the user reviews, one undo". Changes the final plan
should make:

- Replace "constrained decoding = reliable" with "**constrain late + execute-and-vote + abstain**". Release gates
  must cover executable accuracy and the wrong-but-valid rate, not validity alone.
- Add to the 1.0 seams:
  - learned → rule gets a dry run and an undo (C16);
  - decide what "locked page" means for search and AI (C15);
  - an engine API that returns ranges read and match counts for an ad-hoc formula (C7);
  - make `transact` roll back on panic (C1).
- Drop ⌘J as proposed (C14). Make Q1 a second, opt-in interpretation row, not a reinterpretation of Enter (C17).
- Record the LFM licence threshold and the llama.cpp version pin as plan risks. Seal embeddings and caches in
  encrypted workspaces. Add accessibility requirements for ghost text and change sets.

### F5. Sources added by this fact-check

- Smart Reply full text: https://arxiv.org/abs/1606.04870 · Smart Compose paper (p90 < 60 ms): https://arxiv.org/abs/1906.00080
- Constraint Tax (small-model structured output): https://arxiv.org/abs/2605.26128 · Scale-dependent semantic gap: https://arxiv.org/abs/2609.23742 · JSONSchemaBench: https://arxiv.org/abs/2501.10868
- FormulaSPIN / ExecVote: https://arxiv.org/abs/2607.19354 · Query and Conquer (execution-guided selection): https://arxiv.org/abs/2503.24364
- Text embeddings reveal (almost) as much as text: https://arxiv.org/abs/2310.06816
- LFM3-1.7B card, config and LICENSE (via HF): https://huggingface.co/LiquidAI/LFM3-1.7B · GGUF card (llama.cpp ≥ b11960; b12088 warning): https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF
- Zeta-2 (HF API) https://huggingface.co/zed-industries/zeta-2 · Zed on Zeta2: https://zed.dev/blog/how-we-developed-zeta2
- Copilot eagerness A/B (secondary): https://visualstudiomagazine.com/articles/2026/10/28/github-copilot-lets-vs-code-developers-dial-ai-suggestions-up-or-down.aspx
- COPILOT() retirement MC1454373: https://mc.merill.net/message/MC1454373 · https://office-watch.com/2026/excel-copilot-function-removed/
- Raycast v1.104 changelog (Ollama tool calling): https://www.raycast.com/changelog/macos-v1
- Google sparkle research: https://design.google/library/ai-sparkle-icon-research-pozos-schmidt
- GitHub Copilot accessibility guide: https://accessibility.github.com/documentation/guide/github-copilot-vsc
- Arnold et al. summary: https://hci.seas.harvard.edu/publications/predictive-text-encourages-predictable-writing

Hosts that could not be reached from this container: cursor.com, code.visualstudio.com, support.microsoft.com
(WebFetch DNS failure) and kgajos.seas.harvard.edu (proxy refused). Verdicts that depend on them rest on search
snippets.
