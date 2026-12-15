# Digest: native (not chatbot) AI UX and the action layer

2026-12-15, for the lead architect. Nothing here is built; every "1.0 seam" needs the owner's approval.

**Inputs** (read in full; no Gap-fill, so Fact-check overrides body):
`AU` = `docs/sakura/research/native/ambient-ux.md` (Fact-check AU:866-1016);
`AL` = `docs/sakura/research/native/action-layer.md` (Fact-check AL:1171-1345).
**Keys:** `AU:n`/`AL:n` = line n. `AU-F1#n` outside-claims row, `AU-C#n` codebase row, `AU-F3#n` gap item; `AL-FC#n` row
of F.1, `AL-F2#n` item of F.2. Repo paths relative to `/home/user/ultra-note` at WIP `b66c83c`. Other tracks cited by
digest name in the same `plan/` folder.

---

## 1. Bottom line

1. **The design holds, and the evidence got stronger.** AI looks like the app doing more of what it already does (a
   suggestion in its own control, filter chips from a sentence, a diff over a selection, a reviewed change set), with no
   chat panel, AI tab, sparkles, persona or transcript (AU:15-17, AU:667-681). Excel's `COPILOT()` was retired
   2026-09-14 without reaching GA, and Excel Agent Mode still fails ~43% of SpreadsheetBench: both support "model
   proposes a program, engines compute, user reviews, one undo" (AU-F1#5, #8).
2. **"Never wrong data" is an architecture:** the model emits formulas, filters, rules or typed calls; Rust engines
   compute every value shown, before any write (AU:18-21; AL:63-66). Numbers in model prose are slots (AL:942-949),
   tightened to `{ref, format}` rendered with the UI's formatter and currency (AL-F2#9).
3. **Biggest correction: constrained decoding gives validity, not correctness.** Both bodies treat "schema-valid 100%"
   as reliability (AU:733, AL:1014). A hard schema cut Qwen2.5-1.5B from 91.5% to 48.0% executable accuracy at 100%
   validity; sub-3B wrong-but-valid reached 88.9% (arXiv 2605.26128; AU-F1#13). New rule: reason free, constrain late,
   execute k candidates and vote on the *result*, abstain on disagreement; gate executable accuracy and wrong-but-valid
   rate separately (AU-F3#1-2).
4. **Features (AU:308-330):** musts E1 ghost text, E2 selection rewrite, S1 formula from words, D1 property chips, D2 view
   from a sentence, M1 suggested category, P1 "Do…" change set, Q1 free-text capture. Fact-checks demote Q1 (breaks the
   literal 1.0 capture rule, AU-C#17) and E1 (no latency evidence, AU-F1#4, AU-F3#12); S1 needs a new engine API for
   ranges read and rows matched (AU-C#7).
5. **The action layer is the plumbing (AL:29-72).** Today: three verb systems (280 IPC commands, schema-less palette
   closures, a keymap), six-plus undo paths. AL proposes a typed Rust registry `emp-actions` (schema, effect class,
   side-effect-free `preview`, `execute` returning its inverse, per-caller policy), a context provider and a journal.
6. **Four structural gaps (AL fact-check):** store methods do not compose into one transaction, even `db_rows_update`
   (AL-FC#6); request-type schemas are not model-simple, so a per-surface projector is needed (AL-FC#7); a generic
   `action_run` would weaken per-command isolation (AL-F2#3); sheet undo can vanish (engine LRU, lock, 200-group cap)
   (AL-FC#4).
7. **Safety is structural:** no outbound tools first release; no Destructive with imported/synced content in context;
   propose → preview → accept; secrets never resolved; no prompt logs (AL:549-563, 961-971). Other tracks add CapLite
   planning and code-written preview lines (digest-critic-trust-harms §1.4-1.6).
8. **Latency budgets are targets, not findings:** +0 ms keystroke, ghost ≤ 300 ms p50, plan ≤ 2 s, dry run ≤ 5 s
   (AU:291-300). At 31-63 tok/s CPU prefill for 2B Q4 (digest-feas-runtime §1.3), a 1,000-token inline context is
   16-32 s cold; sub-second needs a cached prefix and tiny tail, or a GPU.
9. **Both files' model choices are stale or licence-blocked:** AU's example is LFM3-1.7B, AL targets LFM2.5's Pythonic
   format; the LFM licence bars commercial use at ≥ US$10M revenue (AU-F1#17, AL-F2#2). Other tracks chose Apache-2.0
   Qwen3.5, so the adapter needs a model-agnostic tool IR (AL-F2#1).
10. **The 1.0 question is the main owner decision.** AU proposes seven runtime seams for 1.0, its fact-check four more
    (AU:698-718, AU:990-994); AL wants zero runtime changes before the tag, then a non-AI 1.1 (AL:67-72, AL:998-1002);
    other tracks say no groundwork is needed. **Recommended:** nothing at runtime in 1.0; docs only if approved; fix the
    unsafe learned→rule flow as an ordinary 1.0.x bug.
11. **Missing from both bodies:** accessibility (ghost text invisible to screen readers, Tab-sometimes-accepts is a trap,
    AU-F3#6); embedding leakage (92% inversion, seal them, AU-F3#5); "locked" = **read-only**, not private (AL-FC#9).

---

## 2. Key facts and numbers

Status = the fact-checks' verdict; **FC-added** = introduced by a fact-check from a primary source, not re-checked; **(snippet)** = verdict rests on search-result text.

### 2.1 Outside evidence

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| X1 | Show only if p(accept) > 25%; 21% fewer suggestions, 28% higher accept | Cursor Tab online RL (+0.75/−0.25/0) | cursor.com/blog/tab-rl; AU-F1#1 | confirmed (snippet, vendor) |
| X2 | Low vs Medium: 29% fewer dismissals, 28% shorter; **High: +40% suggestions, +40% accepted-and-retained chars** | Copilot eagerness A/B, Oct 2026 | visualstudiomagazine.com 2026-10-28; AU-F1#2 | corrected: "Low is better" → "Low is a choice" |
| X3 | Triggered on 11% of messages; trigger AUC 0.854 | Smart Reply | arXiv 1606.04870; AU-F1#3 | confirmed |
| X4 | Blog ~100 ms; **paper p90 < 60 ms, on every keystroke** | Gmail Smart Compose | arXiv 1906.00080; AU-F1#4 | corrected (AU's ≤ 300 ms budget unsupported) |
| X5 | `COPILOT()` retired 2026-09-14, never GA; MS advised against it for accuracy | Excel | MC1454373; AU-F1#5, AL-F2#7 | confirmed (secondary) |
| X6 | 57.2% of 912 tasks | Excel Agent Mode, SpreadsheetBench | AU-F1#8 | confirmed (snippet) |
| X7 | 60 M model beat 175 B/12 B/220 M baselines in 10 of 14 settings | FLAME, formula **repair/completion only** | arXiv 2301.13779; AU-F1#7 | confirmed with scope (not NL→formula) |
| X8 | Hiding likely rejects helps; optimising acceptance alone hurts quality (retrospective, 535 programmers). Prediction shortens and homogenises writing (N = 109; N = 118) | Mozannar AAAI 2024; Arnold IUI 2020; Agarwal CHI 2025 | arXiv 2306.04930, 2409.11360; AU-F1#9-11 | confirmed with scope |
| X10 | Hard schema: 91.5% → **48.0%** executable, both 100% valid; sub-3B: validity 61.5→100%, accuracy 19.7→11.0%, wrong-but-valid 88.9% | Qwen2.5-1.5B calendar tools ("Constraint Tax") | arXiv 2605.26128; AU-F1#13 | FC-added |
| X11 | Constrained decoding fixes type failures, not semantic or multi-step ones | 0.6-4 B models | arXiv 2609.23742 | FC-added |
| X12 | Execute-and-vote on formulas; execution-guided selection lets small models beat large | FormulaSPIN ExecVote; Query and Conquer | arXiv 2607.19354, 2503.24364; AU-F3#2 | FC-added |
| X13 | < 500 ms "with speculative decoding", Q8_0, no hardware stated; Apache-2.0; 8k ctx | Sweep next-edit 0.5B/1.5B (code only) | HF sweepai; AU-F1#15 | confirmed (vendor claim) |
| X14 | 8,250,462,208 params, Apache-2.0; base swap ≈ 1 pt; gain from ~100 k opt-in examples + distillation | Zed Zeta-2 | HF zed-industries/zeta-2; AU-F1#16 | confirmed |
| X15 | 1,728,801,536 params; 262,144 ctx; ~1 GB 4-bit; **LFM Open License v1.0: no commercial rights at ≥ US$10 M revenue**; "not recommended for … complex multi-step reasoning"; llama.cpp ≥ b11960; NVFP4 needs b12088 or output is silently wrong | LFM3-1.7B card + LICENSE §1, §5(a)-(b) | HF LiquidAI/LFM3-1.7B; AU-F1#17, AL-FC#11 | corrected (licence and runtime caveats added) |
| X16 | XML tool calls; built-in deferred tool search; reasoning on by default, `enable_thinking=False` "can be inconsistent"; BFCL V4 71.39 vs Qwen3.5-9B 62.83 | LFM3 card | AL-FC#11 | FC-added (vendor scores) |
| X17 | 335 / 70 tok/s prefill/decode (S25 Ultra CPU, Q4_0); 32,768 ctx; X Elite NPU 2,591 / 63; "239 tok/s decode on AMD CPU" | LFM2.5-1.2B-Instruct card | AL:701-703, AL-FC#10 | corrected ("6 s per 2k tokens" is phone worst case) |
| X18 | ≈ 50 µs single-core CPU per token mask (128k vocab); in llama.cpp since b4613 | llguidance | README; AL-FC#18 | FC-added |
| X19 | XGrammar's "near-zero overhead" assumes GPU overlap (H100) | XGrammar | arXiv 2411.15100; AL-FC#18 | corrected |
| X20 | 1.1B: 80.06% vs GPT-4-Turbo 79.08% in-domain; BFCL ≈ 19.7% overall, **0% multi-turn** | TinyAgent | arXiv 2409.00608, 2511.22138; AL-FC#15 | confirmed (in-domain only) |
| X21 | xLAM-2-3B 55.62% multi-turn; Qwen3-1.7B figure self-contradictory | TinyLLM | arXiv 2511.22138; AL-FC#16 | corrected: cite only "multi-turn collapses below ~3 B" |
| X23 | 92% of 32-token inputs recovered exactly | Embedding inversion | arXiv 2310.06816; AU-F3#5 | FC-added |
| X24 | 73% figure is the **star** icon; Google finds users do read the sparkle as AI | NN/g; Google | AU-F1#22 | corrected (no-sparkle rests on `DESIGN.md:384` only) |
| X26 | `schemars` 1.2.3 (2026-10-12); `rmcp` 3.14.0 (2026-12-14), weekly releases | crates.io | AL-FC#7, spot checks | corrected (body: 1.2.2, 3.5.1) |
| X27 | Figma plugin actions undo **together** by default; `commitUndo()` splits | Figma API | AL-FC#19 | corrected (body said the reverse) |
| X28 | Agents 12.24% vs humans 72.36% | OSWorld 2024 | AL-FC#14 | confirmed, dated |

### 2.2 Codebase facts other tracks will depend on

| # | Fact | `path:line` | Status |
|---|---|---|---|
| K1 | 280 IPC names; count test; five sync points (`build.rs`, capabilities, isolation hook, `contract.ts`, SPEC §11.3) | `src-tauri/src/commands/mod.rs:44,376,1-9,43` | confirmed (AL-FC#1) |
| K2 | Isolation hook allow-lists names and shape-checks each command | `src-tauri/isolation/index.js:338-368,399-403` | FC-added (AL-F2#3) |
| K3 | Palette `AppCommand` = closures, `when()`, no schema or effect | `src/app/commands.ts:25-38,89,94` | confirmed |
| K4 | Sheets `UndoGroup {label,key,ops}`, keyed merge; `transact` rolls back on `Err` only, a **panic leaves ops applied** | `crates/emp-sheets/src/workbook/ops.rs:155-160,182-193,509-540` | confirmed with nuance (AU-C#1) |
| K5 | Sheet undo cap 200; ≤ 8 cached engines (LRU); all dropped on lock; engine evicted after any failed op | `crates/emp-sheets/src/limits.rs:38`; `crates/emp-store/src/repo/workbooks.rs:41,756-759,785-789,816-817` | FC-added (AL-FC#4) |
| K6 | Editor history depth 500, `newGroupDelay` 500, **no labels**; Tab handler always consumes Tab | `src/features/editor/extensions/index.ts:22`; `keymap.ts:428-433` | corrected (AU-C#4), confirmed (AU-C#11) |
| K7 | App undo stack cap 100; ⌘Z routes editor → sheet → stack | `src/stores/undo.ts:1-16,33`; `src/app/shortcuts.ts:201-203,268` | confirmed |
| K8 | **9 toast-only undo sites in 8 files**; import undo is button-only despite SPEC §13.4 | AL-FC#3; `ImportDialog.tsx:253`; `docs/SPEC.md:3406` | corrected (body: "~10") |
| K9 | `sheet_eval` returns only `{display, value, error?}` in General format; precedents only for stored cells | `src/backend/contract.ts:316`; `workbooks.rs:1133-1138`; `src-tauri/src/commands/sheet.rs:334` | corrected (AU-C#7): new engine API needed |
| K10 | `db_formula_check` gives ok, type, error span, `preview: string[]`; `Recommendation {value, why, source}`; import confidence `'rule'\|'learned'\|'none'` | `src/backend/types.ts:739-744,1176`; `crates/emp-store/src/lifeapps/recommend.rs:12-21` | confirmed |
| K11 | `PlanDiff` declared twice and merged (adds `remove`/`stay`); `DiffPreview` also has Replace and "To Trash" | `types.ts:975,2115`; `WizardSheet.tsx:573-602` | confirmed with nuance (AU-C#9) |
| K13 | Learned → "create a rule?" applies at once with `dryRun: false`, no preview, no undo | `src/features/finance/MoneyHQ/Transactions.tsx:258-266` (dry run only at `RulesEditor.tsx:141`) | confirmed; **unsafe precedent** (AU-C#16) |
| K14 | Capture is literal by design; "spent 12.50 coffee" + date word + `#category` already parses deterministically | `src/features/search/capture.ts:2-7,14-17` | corrected (AU-C#17) |
| K15 | Page lock = `flags.locked` = **read-only**; search ignores page flags; private lock unimplemented; secrets kept out by storage design | `crates/emp-store/src/model/page.rs:19`; `PageView.tsx:130,370`; `repo/rows.rs:11` | refuted (AU-C#15); Q6 closed (AL-FC#9) |
| K16 | Ctrl+J/K/N/P already drive the palette list; j/k taken on Home and row pages | `src/features/search/CommandPalette.tsx:1279`; `HomePage.tsx:427`; `RowPage.tsx:108` | corrected (AU-C#14) |
| K17 | CSP `connect-src "ipc: http://ipc.localhost"`: inference lives in Rust behind IPC | `src-tauri/tauri.conf.json:48` | confirmed |
| K18 | One SQLite writer, queue 256, one IMMEDIATE txn per job; no multi-method txn | `crates/emp-store/src/db/writer.rs:1-6,21`; `vault.rs:935-948` | confirmed |
| K19 | `db_rows_update` = read txn + write txn + **one txn per secret cell**, each emitting events; ≤ 1,000 rows per call | `repo/rows.rs:50,1450-1549` | FC-added (AL-FC#6) |
| K20 | Row values are `BTreeMap<Id, Option<CellValue>>`; 21-variant `CellValue`; `Number` f64, `Money` decimal string + currency | `crates/emp-store/src/query/model.rs:149-171,785-793` | FC-added (AL-FC#7, AL-F2#9) |
| K21 | `db:changed` coalescing 16/80/400 ms (`hold_db_flush`); jobs ≤ 64, progress every 100 ms; re-auth 5 min; `LOCKED` when vault locked; selection is component-private (`GridController.sel`, `TableView` `Set`, editor pool LRU 8); no action journal (`security_log` only) | `src-tauri/src/events.rs:207-214`; `jobs.rs:20-23`; `state.rs:481`; `SPEC.md:1782,2539`; `GridController.ts:173`; `TableView.tsx:360`; `editorPool.ts:3` | confirmed |
| K24 | Five settings sections; typing 0 ms; no idle loops; Home ≤ 1.5 s, warm db query ≤ 25 ms, Money Overview ≤ 300 ms, no idle CPU | `docs/design/ULTRANOTE-1.0.md:116-134,180,190,199-202` | confirmed |
| K25 | AI out of v1; "P1, off by default, proposals only, never auto-apply"; `secret` excluded from AI; S20 killed for the v3 programme **and** "Don't market 'no AI' as identity" | `SPEC.md:148,1398`; `BRAINSTORM.md:239,403`; `PROGRAMME-v3.md:592` | confirmed; AU's "killed for 1.0" overstated (AU-C#13) |
| K26 | Preview and validator precedents: tune-up preview/apply, import preview/commit, `finance_rules_apply {dryRun}`, `sheet_lint`, `page_save_doc {baseRev}` → `CONFLICT` | `SPEC.md:2614,2698-2710,2751-2754,2793-2797,2843,2872` | confirmed (AL-FC#8) |

**From the repository memory note** (read-only; also quoted at AL:977-979 and AL-FC#20):
- 1.0 paused on 2026-12-08, mid fix round 5, at WIP commit `b66c83c`.
- Two perf figures were recorded: 103 ms scroll paint against a 100 ms limit, and 1,580 ms encrypted unlock to Home against a 1,500 ms limit.
- These are baselines from **before** round 5. Fixes have landed since, and the current status is unknown.

---

## 3. Recommendations as concrete design decisions

### 3.1 Rules

AU:245-276; "FC" = fact-check amendment.

- **R1 Invisible until useful:** in its own control and ink, labelled "Suggested", "why" on hover; no sparkles, glow or shimmer.
- **R2 Typing never slowed:** Rust, off the UI thread; cancelled by the next keystroke; stale results dropped by request id; layout reserved.
- **R3 Propose, never commit:** sole exception is opt-in, marked auto-apply on low-stakes fields; never money, taxes, deletes, exports or off-device.
- **R4 One accept, one undo:** one labelled step in the right stack; multi-object sets also get `version_create`; toast "Applied 14 changes · Undo".
- **R5 Engines compute:** extracted numbers/dates must appear literally in the source, else empty; abstain is valid. FC: constrain late, vote, abstain; slots are `{ref, format}`.
- **R6 Show the source:** rows matched, quoted block, math lines. Other tracks: code writes every preview line, `why` included.
- **R7 Breakpoints only:** on open, after save, after an action; ≤ 1 proactive item per surface; mutable.
- **R8 Low eagerness by default, visible per-surface setting** (FC); learn from "no"; never optimise acceptance alone.
- **R9 Private:** local, off until opt-in, weights downloaded on opt-in, no logging, `secret` never resolved. FC: seal embeddings, KV and prompt caches.
- **R10 Same verbs:** Tab/Enter accept, Esc dismiss, ⌘Z undo, ⌘K ask; no persona. FC: **no new global chord**.
- **R11 (FC) Accessibility:** aria-live announcements; a setting so Tab never accepts; non-visual change-set review.
- **R12 (FC) No model call inside a recalculating formula;** grid output is a one-time, previewed formula, structure or literal (AL-F2#7).

### 3.2 Tiers

AU's T0-T3 are model tiers, AL's are context tiers; renamed **M0-M3** and **C0-C3** here.

| Model tier | What | Size | Used for | Loading |
|---|---|---|---|---|
| M0 | Rust engines | none | every number, query, rule, insight, BM25 ranking | always (exists today) |
| M1 | Classifier, embedder or trigger gate | ≤ ~0.5 B or classical | "show anything here?" gate, chips, duplicates, search rerank | on demand, CPU |
| M2 | Small fine-tuned generator | ~1-2 B | ghost text, rewrites, formula/filter/rule synthesis, capture, small plans | resident while AI is on, warm KV per focused surface (AU:288) |
| M3 | Agent | fits 6 GB VRAM or 8-16 GB RAM | multi-step change sets, long documents | loaded for an explicit task, unloaded after (AU:289) |

| Context tier | Contents | Budget (estimated at ~4 chars/token) | Source |
|---|---|---|---|
| C0 Pointer | surface, focus title, selection kind and size, env (today, tz, locale, currency, dayFirst, hideNumbers) | ≤ 150 tok | snapshot |
| C1 Shape | outline h1-h3; db schema and options, view filter and sort; sheet headers, used range, selection stats | ≤ 600 | `page_outline`, schema cache, `sheet_selection_stats` |
| C2 Content | selection ± 2 blocks; cells with value **and** formula; ≤ 40 visible rows projected to the needed columns | ≤ 1,500 | `page_get_block`, row and sheet reads |
| C3 On demand | paged Read actions only | ≤ 800 per call | `search_query` |

Totals: 3,000 tokens agent planning, 1,000 inline (AL:707-709). Order stable → volatile; system prompt and tool list byte-identical across calls with cached KV, mandatory (AU-F3#12; digest-feas-runtime §1.6).

### 3.3 Feature catalogue

| ID | Trigger → output | Context | Accept / undo | Latency, tier | Guardrails | Priority: AU → digest |
|---|---|---|---|---|---|---|
| **E1** Grounded completion (AU:334-353) | 300-500 ms pause at end of a run + M1 gate → ≤ 1-line ghost, tertiary ink; prefer entity > M0-looked-up db value **with source chip** > pattern item > few words of prose (opt-in) | block window, title, recent edits, workspace entities, sibling structure | Tab = all (higher-priority keymap only while a ghost shows); ⌥→ word; Esc; `closeHistory` around accept | ≤ 300 ms p50 / ≤ 600 ms p95; no fade, no spinner; M1 + M2 | Never in code, maths, IME, open menu, locked page, first 10 s of a new page; prose off by default | must → **conditional** on a latency/battery benchmark; deterministic entity autocomplete first (digest-critic-hci-patterns §1.4) |
| **E2** Selection actions (AU:355-366) | Bubble-toolbar More or `/` (Tidy, Shorten, Make a list, Into tasks, Into table, Fix spelling) → inline diff: Accept, Discard, Show original, per-change revert | selection + block, title, workspace conventions | one history step; ⌘Z restores the original | first diff ≤ 1 s; ≤ 5 s per paragraph, streamed; M2 | Post-check blocks Accept on any new number, date, name or URL | must → **keep**; needs an AI Act Art. 50 review |
| **E3** Consistent edits (AU:368-377) | After a term, name, date or amount changes → "Also change 3 other mentions?" | the edit + M0 find matches | Enter = all, one step | at next pause; M2 + M0 | exact or near-exact matches only | should |
| **E4** `[[`/`@` rerank; Related pages (AU:379-381) | existing menus; Page info | embeddings + BM25 | non-destructive | M1 | seal embeddings | should |
| **S1** Formula from words (AU:385-397) | Invalid text after `=` or pause in a partial formula → ghost formula + **engine result + rows matched + "Show rows"**; engine error → nothing; ambiguity → question | headers, types, used and named ranges, selection, nearby formulas | Tab writes the **formula** via `writeCells` with an undo group | ghost budget; M2 + M0 | read ranges highlighted; the cell keeps a formula, never a value | must → **top priority**; needs ranges/counts engine API (K9), k-candidate voting, money formatting |
| **S2** Fill by example (AU:399-405) | 2-3 typed values → preview of the rest + "From: =LEFT(…)" | examples + sources | Enter = one `transact` group | M2 + M0 | the program must reproduce the examples; rows where it fails stay empty | should |
| **S3** Explain formula; lint fix (AU:407-410) | hover → plain words; fix only where lint has none, verified by `sheet_eval` | parsed formula | Tab for a fix | M2 + lint | lint stays deterministic | should; the explanation is generated prose |
| **D1** Property chips (AU:414-425) | Empty select/status/person/date/relation on a new or edited row → hollow chip "Design?" + why ("4 similar rows") | row text, options, nearest rows, recent choices | click or Tab → `db_rows_update`; ⌘Z via the app stack | ≤ 300 ms, may arrive late without shifting layout; M1/M2 | existing options only; dates must appear in the text; never formula, rollup, computed or `secret`; auto-apply off | must → **keep, narrowed** (critics: checking ≈ doing) |
| **D2** View from a sentence (AU:427-433) | Words in the filter field → real filter, sort and group chips + **live count** from `db_query` | schema, options | Enter → `db_view_update`; "Save as view" | live; M2 + M0 | the chips are the explanation | must → **top priority**; needs filter validation that type-checks operands and rejects match-all (digest-native-model §1.3) |
| **D3** Formula property (AU:435-437) | as S1 → `db_formula_check` result on 3 sample rows | schema | as S1 | M2 + M0 | — | should |
| **D4** Fill many rows (AU:439-443) | Explicit "Suggest values for 37 empty rows" → change set with per-row toggles | rows, options | one batched update + one undo | P1 budget; M2 | never a column that rewrites itself | should |
| **M1** Suggested category (AU:447-456) | Import preview, new transaction, uncategorised filter → 4th confidence `'suggested'`, hollow chip; "12 suggested — review" | normalised payee, memo, amount, account, date, categories, rules, nearest past | per row, or "Accept all suggested" as one step | chip budget; M1 | rules and learned always win; never changes amount, date or account; never auto-applied | must → **keep** after fixing learned→rule (K13) and `import_undo` on ⌘Z (K8) |
| **M2** Rule from corrections (AU:458-461) | Corrections → a *rule*, previewed with `finance_rules_apply {dryRun}` ("would change 18") | corrections, rules | the user owns the rule | M2 + M0 | — | should |
| **L1** Prefill setup (AU:468-473) | Opening a setup with relevant data → answers with a `WhyChip` naming the source | data; the model only picks facts | existing wizard diff | M2 + M0 | values come from M0 | should |
| **L2** Tune-up nudge (AU:475-477) | On open, after drift → one line → `lifeapp_tuneup_preview` | answers vs data | existing diff | M0 + M2 phrasing | mutable | later |
| **P1** "Do…" intent (AU:481-490) | Unmatched ⌘K text → last row "Do: <words>" (⌘Enter) → editable plan → dry-run change set → Apply. ⌘J is **dropped** | focused surface, action registry, only the data the tools read | one app-stack entry + checkpoint + toast | plan ≤ 2 s, dry run ≤ 5 s, > 10 s in background; M2 for one tool, M3 for several | §3.4 lifecycle and guards | must → **single-tool intents first**; multi-step only on M3 (X15, X20-X21) |
| **Q1** Free-text capture (AU:494-502) | Home capture field → chips "Add expense · 12.50 · Blue Bottle · Coffee (suggested) · Sat 13 Dec" | typed text | **Enter stays literal**; the model reading is an opt-in second row ("Or: …", Tab) | ghost budget; M2 | numbers and dates must appear in the text; relative dates go through the existing parser | must → **demoted** (AU-C#17, AU-F3#9) |
| **R1** Hybrid search, answer card (AU:506-509) | Question-like query → a card that **quotes** blocks and rows | BM25 then embedding rerank | — | M1 + M0 | no generated prose containing numbers; exclusions are new work (K15) | should |
| **H1** One Home line (AU:513-516) | On open only, from M0 signals (due tasks, bills, stale imports) | M0 signals | mute | M0 + gate | never a widget | later |

Taxes: no AI in the first release (AU:463-464).

### 3.4 Agentic change set (AU:520-565; AL:816-918)

1. **Intent** from the ⌘K "Do:" row or a surface menu.
2. **Plan:** editable checklist naming the objects each step touches, no reasoning text. Internally a one-shot DAG of action calls (`$1.column` refers back); caps **8 steps** and **1,000 entities** per step (AL:820-835).
3. **Dry run** (AL:837-846): A (v1) compose each action's preview; C (v1, sheets) scratch `WorkbookFile`; B (v2, flag) shadow writer transaction rolled back, needing `Store::write_batch` and a no-emit mode. A property test proves preview = execute; failing actions stay agent-`Never`.
4. **Review in place:** tinted rows, before/after cells, inline doc diffs; list grouped by object (reuse `DiffPreview`) with Add / Update / Remove and "Edited by you"; "14 changes in 2 places"; untick items, dependent steps re-run.
5. **Guards:** explicit confirm per Destructive, money or off-device item.
6. **Apply:** re-check basis revs (moved → conflict); `version_create`; sheets via `transact`, rows via `db_rows_update {baseRev}`, pages via `page_save_doc {baseRev}` or an editor transaction if open; saga reverse on failure; verify, roll back on mismatch; journal with one `change_set` id.
7. **After:** one app-stack entry (`UndoRecord::Batch`), toast with Undo; numbers roll only after Apply; long runs show a progress strip, pause/take-over keeps the unapplied preview.

**ChangeSet DTO to reconcile (§5.1):** AU `origin` user/rule/learned/suggested + `items`, `guards`; AL `origin` user/rule/agent/suggested + `steps`, `effect_max`, `findings`, `basis`, `provenance`, `expires_at_ms`, conflicts `edited_by_you|locked|secret`. `after` is always engine output; `why` ≤ 80 chars.

### 3.5 Action layer

From AL:390-918, amended by AL-F2 and AL-F.3.

- **Ids and metadata.** Dotted, verb last, mapped to IPC (`db.rows.update` ↔ `db_rows_update`); the model sees a versioned name (`db_rows_update_v1`). Effect: Read / Write / Destructive / External. Reversal: Inverse / Trash{days} / Version / Compensate / None. Agent policy: Never / Read / Propose / ProposeConfirm. `summary` ≤ 120 chars.
- **Policy, enforced in Rust (AL:549-563).**

  | Effect | User | Automation | Agent, trusted context | Agent, untrusted context | MCP client |
  |---|---|---|---|---|---|
  | Read | allow | allow | allow, privacy-filtered | allow, privacy-filtered | deny |
  | Write | allow | allow | propose → preview → accept | propose → accept, provenance shown | deny |
  | Destructive | allow, 6 s undo toast | confirm when the rule is created | explicit confirm per item | **deny** | deny |
  | External | allow (re-auth) | only if the rule names it | **deny in the first AI release** | deny | deny |
  | Secret values | re-auth to reveal | never | never | never | never |

  Locked pages: agent Read is allowed; agent Write and Destructive are denied (AL-F.3).
- **No generic `action_run`** (AL-F2#3). Agent dispatch stays in Rust; the webview gets only `changeset_preview {id}`, `changeset_apply {id, accepted[]}`, `changeset_undo {token}` on server-held state; the palette keeps typed IPC or gets a per-action-id isolation check.
- **Schemas** (AL-FC#7). `schemars` 1.2.3 for palette sheets and tests only. Model schemas from a per-surface projector (column names as enums, one scalar type per column) with its own parity test. Model-simple: `oneOf` ≤ 1 level, `maxLength` and `maxItems` everywhere.
- **Model interface.** Per-run handles (`@p1`, `@r12`, `@c:B4`), unknown handle → error listing the valid range; text anchored by block id + offset (AL-F2#13); 3-8 tools per call by BM25 over `keywords`/`summary`/surface; `noop.cannot_help {reason}` always present, abstain precision/recall measured separately (AL-F2#11).
- **Performance.** Typing, cell entry, scrolling never routed through the registry; > 5% on a perf-gated path → stays unwrapped.
- **Prerequisite refactor** (AL-F2#4): store methods split into a transaction core + post-commit effects; until then sagas show intermediate states, so add a "hold events" scope (`hold_db_flush` precedent).
- **Undo across stacks** (AL-FC#4): sheet steps undo through `sheet_undo` for their tagged group; not on top → refuse ("Undo the 2 later sheet edits first"); token checks engine epoch, gone → checkpoint.
- **Context snapshot:** webview sends pointers, Rust resolves content under budget; per-surface O(1) providers; `TableView` selection lifted (re-render risk); ≤ 10 ms.
- **Privacy:** locked vault → no context; secret → «secret»; scope = current surface, widening is a visible Read ("Looked at: 3 pages"); "Hide numbers" masks slots; journal stores digests.
- **Provenance:** `user/generated/imported/synced/market` (`web` unused), run takes the worst; persist `origin` per imported row/block (seed from `import.undo`); clipboard HTML with a source URL = `imported` (AL-F2#10). Other tracks: policy input only, never in the prompt.
- **Journal:** `{seq, at_ms, actor, action@v, change_set, input_digest, effect, changes[ref, before_rev, after_rev, op], undo, outcome, ms}` in the encrypted vault DB, same transaction; 5,000 entries / 30 days (O15).

### 3.6 Model adapter

AL:922-957, amended by AL-F2#1 and AU-F3#1.

1. C0-C1 snapshot, then tool selection.
2. **Model-agnostic tool IR** with per-model renderers (LFM2.5 Pythonic, LFM3 XML, Qwen/Hermes JSON); chat template read from the model's files.
3. Free reasoning, then a **late constrained span** (llguidance, ≈ 50 µs per token mask on CPU).
4. Programs (S1, S2, D2, D3, M2): k candidates executed in M0; show only on a majority result, else abstain or ask.
5. Re-validate with serde `deny_unknown_fields`, then preview; never auto-apply anything but Read.
6. Reasoning off for inline features, verified to hold; pinned llama.cpp build with golden-output CI tests.

### 3.7 Do not build (AU:667-681)

Chat panel, AI tab, persona; sparkles, "Ask AI" everywhere, shimmer; an `AI()` cell or model-written value;
self-updating AI columns; auto-apply on money, taxes, deletes, exports, off-device; summaries with numbers; per-keystroke
prose autocomplete; pop-ups or badges while typing; transcripts as results; silent cloud fallback; an "AI" settings section.

### 3.8 Proposed seams (owner decision; nothing built)

| Seam | Source | Proposed | Risk | Digest view |
|---|---|---|---|---|
| G1 ADR "Actions, context, undo" (+ no `action_run`, txn core, epoch tokens, `{ref, format}`) | AL:983, AL-F.3 | 1.0, docs | none | only if approved |
| G2 Convention: writes return an inverse; toasts use `undoable()` | AL:984 | 1.0, docs | none | as G1 |
| G3 Test-only `{effect, reversal, agent}` table for all 280 commands | AL:985 | 1.0.x | very low | first code step |
| G4 9 toast-only undos + `import_undo` onto ⌘Z | AL:986, AL-FC#3 | 1.0.1/1.1 | medium | 1.1 |
| G5 Read-only context providers | AL:987 | 1.1 | low-medium | 1.1 |
| G6 `schemars` on request types | AL:988 | 1.1 | low | palette/tests only |
| G7 `emp-actions` wrapping 15-30 commands; palette `action_list` | AL:989 | 1.1 | medium | 1.1, no `action_run` |
| G8 Journal + durable `UndoRecord` | AL:990 | 1.2 | medium (migration) | 1.2 |
| G9 Preview = apply property tests | AL:991 | with G7 | low | yes |
| G10 `Store::write_batch` + shadow preview | AL:992 | AI | **high**, more than stated (AL-FC#6) | defer |
| G11 Sheet groups tagged per change set | AL:993 | AI | medium-high | defer |
| G12 adapter; G13 MCP export; G14 OS registration | AL:994-996 | AI / if ever | high | G13-G14 not planned |
| U1-U7: undo vocabulary; preview twins; `origin` on writes; typed registry; privacy filter; low-priority job lane; `WhyChip`/`DiffPreview` into `src/ui` | AU:698-718 | "1.0 now" | not assessed | fold into G2, G4-G7 (1.1+); privacy filter new (K15) |
| U8 learned→rule gets dry run + undo | AU:991 | "1.0" | low | **existing defect: 1.0.x if approved** |
| U9 Meaning of locked page | AU:992 | 1.0 | none | settled: read-only |
| U10 Engine API: ranges read + match count | AU:993 | "1.0" | — | AI prerequisite |
| U11 `transact` rolls back on panic | AU:994 | "1.0" | — | 1.0.x/1.1 hardening |

### 3.9 Metrics and gates

- **AU:722-736 (on device):** shown rate (low), acceptance (never optimised), **retained after 60 s**, undo within 60 s (alarm), keystroke p99 on = off, ghost/plan/dry-run times, mutes; offline evals (formulas by execution, categories vs confirmed labels, grounding).
- **AL:1006-1014 (AI alpha, off by default, 1-2 surfaces):** golden-task success; **undo within 10 min after accept < 5%**; zero red-team leaks; snapshot ≤ 10 ms; kill at > 15% undo-after-accept or any leak.
- **AL 1.1:** toast-only undos 9 (+ import) → 0; top 30 palette commands on actions; preview fidelity 100%; perf within noise.
- **FC additions:** executable accuracy and wrong-but-valid rate beside validity; abstain precision/recall on sets with unanswerable items.

---

## 4. Corrections and overclaims removed

1. Constrained decoding ≠ reliable calls; "validity 100%" is not success (X10-X11).
2. Raycast's warning concerns the Ollama runtime, not models (AU-F1#14).
3. Smart Compose does not support the ≤ 300 ms ghost budget; E1 needs a benchmark before "must" (X4, AU-F3#12).
4. "Low eagerness is better" → "Low by default, visible setting" (X2).
5. FLAME is repair/completion vs 2023 baselines, not NL→formula (X7).
6. LFM family licence-restricted; LFM3 needs pinned llama.cpp and discourages multi-step; AL's LFM2.5 target stale (X15-X16).
7. LFM2.5 "6 s per 2k tokens" is the phone worst case; laptop and NPU figures exist (X17).
8. "Three labelled undo systems" wrong (ProseMirror has no labels, AU-C#4); "~10 toast-only undos" → 9 in 8 files + import (K8).
9. Sheet undo less durable than stated (K5); `transact` atomic on `Err` only, not panic (K4).
10. "Execute inside the caller's write scope" impossible with today's store (K19).
11. "Request-type schemas cannot drift" wrong; the projector is a new drift point (K20).
12. `schemars` 1.2.3 (not 1.2.2); `rmcp` 3.14.0 (not 3.5.1), weekly releases (X26).
13. S1 "23 rows matched · Show rows" is new engine work (K9).
14. "Locked pages excluded at index time" refuted (K15).
15. ⌘J collides with palette nav and WebView2 Downloads (K16; digest-feas-tools-ux K26).
16. Q1 would change what Enter does (K14); M1/M2's precedent is unsafe (K13).
17. NN/g's figure was the star icon (X24); "killed local AI for 1.0" overstates `PROGRAMME-v3.md:592` (K25).
18. Figma lesson reversed (X27); OSWorld 12% and TinyAgent are 2024 baselines, TinyAgent 0% multi-turn (X20, X28);
    TinyLLM's Qwen3-1.7B figure self-contradictory (X21); XGrammar "nearly free" assumes GPU (X19).
19. Memory-note perf figures are pre-round-5 baselines (AL-FC#20); Cursor removed only global Keep/Undo (AU-F1#20).

---

## 5. Contradictions

### 5.1 Within and between the two files

1. **Tier names collide.** AU's T0-T3 are models and AL's are context; the runtime track also uses "T0" for a CPU class. This digest renames them M and C.
2. **The ChangeSet shapes differ**, although AL says they match. One has `learned` where the other has `agent`, AL has extra fields, and both must cover the merged `PlanDiff` (K11).
3. **Three provenance vocabularies:** AU write `origin` user/rule/learned/import/app (AU:707); AL context `provenance` user/generated/imported/synced/market/web (AL:729-736); the ChangeSet `origin`. Unify into one write field and one trust lattice.
4. **Locked pages:** AU never prompts them (AU:273, 337); AL-FC#9 readable, not writable (O7).
5. **Palette entry:** AU fall-through "Do:" row (AU:483) vs AL `>` mode with a sentence (AL:95-96); prefer AU (plain text still searches first).
6. **Wrongness window:** AU 60 s (AU:729) vs AL 10 min, 5% gate, 15% kill (AL:1014).
7. **Constrained plans:** AL grammar-constrains whole plans (AL:832-834, 932-933), contradicting X10; make it "constrain late".
8. **1.0 timing:** AU's seams are "what 1.0 should do now" (AU:698); AL wants zero runtime changes before the tag (AL:977-1002).
9. **AU vs itself on M1:** hands off to "create a rule?" (AU:455), which writes without preview or undo (K13), breaking rule 3.
10. **Telemetry:** AL's `editor.insertSuggestion` "for telemetry" (AL:97-99) vs no telemetry (`SPEC.md:2034`); local counters only.

### 5.2 With other tracks

1. **Model size.** AU's M2 is ~1-2B (LFM3-1.7B example); AL targets LFM2.5. digest-feas-models picks **Qwen3.5-4B**
   (4.66B) with a 2B student and excludes LFM; digest-native-model says keystroke-speed text means the **350M class**;
   digest-critic-trust-harms budgets ≤ 2B (file ≤ 1.6 GB, RSS ≤ 2.2 GB on 8 GB x86). The native UX implies ≥ 2 sizes.
2. **Latency.** At 31-63 tok/s prefill, AL's 3,000-token plan context is ~48-97 s cold; digest-feas-tools-ux puts one
   tool round trip at 5.7-9.7 s (worst laptop) / 1.6-1.9 s (M1); 4B on CPU is not viable (digest-feas-runtime §1.7).
   P1's "≤ 2 s plan" holds only on GPU or Apple Silicon, or with a warm cached prefix.
3. **Tool unit.** AL wraps IPC verbs 1:1; digest-feas-tools-ux says "280 IPC commands must not become tools" and
   proposes **37 task-shaped tools**, 1-12 per surface, model writing Markdown and names. Compatible only if AL's
   registry is the non-AI verb layer and AI tools are a projection over it (AL-FC#7's projector points that way).
4. **Two registries.** AL's `emp-actions` vs other tracks' `crates/emp-assist` as "the one tool registry" for app,
   data generation, RL and evaluation (digest-feas-train-eval). Decide layering and owner.
5. **Checkpoints.** `version_checkpoint` → bool; `version_create` → `VersionMeta` "Manual"; 500 per target. Naming the
   AI run in history (AU:543) leaks authorship in plaintext (digest-feas-tools-ux K10).
6. **Preview text.** `why`, H1 and L2 may be model-phrased (AU:515, AL:877); digest-critic-trust-harms: code writes every
   preview line (model confirmations echoed the attacker's story).
7. **Injection.** AL lets an agent with untrusted context propose writes. digest-critic-trust-harms recommends
   **CapLite** (arXiv 2611.17115): ops and targets committed before content is read, typed slots filled by index, Rust
   mediator on every write; 0 of 13,935 attacked episodes succeeded, ~21 points utility cost; forged-row data injection
   beats most other defences. AL's matrix is necessary, not sufficient.
8. **Lock.** Lock reloads the webview (TS undo stack lost) and must kill the sidecar and clear assistant state
   (digest-feas-tools-ux §1.8), so a change set's app-stack undo dies at lock; argues for durable `UndoRecord` (G8).
9. **Battery.** AU keeps M2 resident; ghost text ~1-38% battery/hour, 1 W ≈ 50 suggestions/hour on x86 (digest-critic-trust-harms).
10. **Engines have their own bugs** (digest-native-model): `compile` accepts unknown functions, `eval_formula` evaluates
    at (0,0), malformed filters match every row, money compared as f64, mixed-currency aggregates mislabelled
    (`crates/emp-store/src/query/agg.rs:289-325`). digest-feas-runtime: charts keep the first 500 groups,
    `db_query_range` stops at 5,000 rows unflagged, search has no total. S1 counts and D2 live counts inherit these.
11. **Settings:** switch + models in Privacy & security, per-surface under More options (digest-feas-tools-ux O7); brief amendment.
12. **Prose ghost text** dropped as default; grounded completion as deterministic autocomplete (digest-critic-hci-patterns), fits E1 if values come from M0.
13. **EU AI Act Art. 50** from launch day (digest-critic-hci-patterns §1.8); neither file covers machine-readable marking (E2, S3, H1/L2).

---

## 6. Risks and open questions

**Risks**
1. **Valid but wrong** ranges/categories survive read-backs, counts and votes (AU:742-743).
2. **Over-reliance** grows with accuracy (AU:744).
3. **Resources:** a resident model vs "no idle CPU" and 1.0 perf targets; 8 GB / 6 GB-GPU tight for M3; unmeasured (AU:745-746).
4. **Injection** via web clips, CSV memos, ICS `DESCRIPTION`, HTML comments (AL-F2#10).
5. **Runtime drift:** old llama.cpp builds fail silently (X15).
6. **Cross-store atomicity:** none; `transact` panic leaves edits; dangling undo tokens (K4, K5, K19).
7. **Preview/apply divergence** under strategy A until fidelity tests exist.
8. **Interleaved undo stacks:** refuse when unsure.
9. **Sync points:** registry is the 6th, projector the 7th, each with mock parity.
10. **IPC weakening** if a generic `action_run` lands.
11. **Embedding/KV leakage**; 12. **accessibility traps**; 13. **licence lock-in**; 14. **identity**: one careless feature undoes "not AI-made" (AU:754); 15. **OS-integration churn**.
16. **1.0 stability:** runtime seams touch perf-gated paths that were near their limits before round 5 (memory note).

**Open questions:** non-English coverage (AU Q7); training data from schemas/seeds (AU Q8, models track); automation engine in 1.x (AL Q4); `emp-actions` vs `emp-assist` ownership (AL Q5); `ui.*` as Read (AL Q2, files say yes); journal out of export, in encrypted backups (AL Q3); addressable sheet groups with epoch check and checkpoint fallback (AL Q1). **Unmeasured but load-bearing:** prefill/first token on the 8 GB CPU laptop, snapshot ≤10 ms, journal ≤0.2 ms/action, registry overhead.

---

## 7. Decisions only the owner can make

The recommended default is in bold.

- **O1. 1.0 groundwork.** **No runtime change before the tag.** G1 ADR and G2 note as docs only if approved; G3 after the tag; U8 (learned→rule dry run + undo) is an existing defect, fix in 1.0.x; U11 (`transact` panic rollback) in 1.0.x or 1.1.
- **O2. A non-AI 1.1 before any AI (G4-G7, G9).** **Yes**; one ⌘Z everywhere and a selection-aware palette stand alone.
- **O3. Prose continuation.** **Off by default**, opt-in per surface, a few words at most.
- **O4. Eagerness.** **Low by default, with a visible per-surface setting.**
- **O5. Settings.** **Master switch and model management in Privacy & security; per-surface switches under More options; no sixth section.** Record this as a brief amendment.
- **O6. Entry point.** **The ⌘K "Do:" fall-through row only; no global chord.**
- **O7. Locked pages.** **Lock stays read-only: the agent may read, but Write and Destructive actions are denied.** Separately decide whether to build the private, search-excluded lock (BRAINSTORM:395) before AI ships.
- **O8. Per-property auto-apply.** **Not in the first AI release**; later only for low-stakes non-money fields, off by default, marked until edited.
- **O9. Disclosure.** **"Suggested" with "why" on hover, plus provenance metadata that survives export for generated prose.** Get counsel to review Art. 50 before launch.
- **O10. Licence.** **No LFM family without a signed commercial licence**; use the model-agnostic tool IR.
- **O11. Outbound tools.** **None in the first AI release.** Revisit only with Rule-of-Two session isolation.
- **O12. MCP export, OS integration.** **Not planned.**
- **O13. E1 values.** **Static text with a source link**; live node later.
- **O14. First AI release.** **Programs first: S1, D2, M1, E2, single-tool P1, D1 limited to existing options.** E1 only after a latency and battery benchmark; Q1 as an opt-in second row; multi-step P1 only on M3; no AI for Taxes.
- **O15. Journal and traces.** **Journal 5,000 entries / 30 days, out of export, in encrypted backups; training traces off, local-file export only, second opt-in for raw content.**
- **O16. Registry layering.** **`emp-actions` is the non-AI verb layer; `emp-assist` projects task-shaped tools per surface on top of it.** Name one owning team.
- **O17. Wrongness gate.** **Gate on executable accuracy and the wrong-but-valid rate from offline sets.** Use local undo-after-accept (60 s and 10 min windows) for dogfooding only, with a kill at 15%.

*From memory:* the 2026-12-08 pause, WIP `b66c83c` and pre-round-5 perf baselines (also at AL:977-979, AL-FC#20).
