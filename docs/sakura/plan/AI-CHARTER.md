# AI charter

**Status:** proposed, v0.2, 2026-12-15. Revised after three reviews and two fact-checks (see the Review log at the end). Binding on every AI feature once the owner approves it. Owner: the product principal for AI.
**Scope:** the optional on-device AI planned after Ultranote 1.0. 1.0 ships with no AI (`docs/SPEC.md:148`, checked). Nothing in this charter requires a 1.0 change. §12.5 lists three non-AI 1.0 items the reviews raised, for the owner to decide.
**Precedence:** for AI behaviour this charter wins over feature specs and plans, including `plan/INTELLIGENCE-PLAN.md`. It never relaxes the 1.0 brief (`docs/design/ULTRANOTE-1.0.md`); where it needs a brief change, it says so and the owner decides.

**Sources** (`plan/digest-*.md`): CS critic-cases-sentiment, HCI critic-hci-patterns, TH critic-trust-harms, NUX native-ux, NM native-model, TUX feas-tools-ux, FM feas-models, FR feas-runtime, FTE feas-train-eval; IAQ, IBC, IDM, IDR, ITR, IAR = intel-arch-quant, -bench-cost, -data-math, -distill-rl, -ttc-rel, -adapters-recipes. `#n` is a row in that digest's facts table. VA and VB are the fact-check files `plan/VERIFY-A.md` and `plan/VERIFY-B.md` (`VB #n` is a row of their results table). IP is `plan/INTELLIGENCE-PLAN.md`. RE, RR and RU are the enforceability, regulatory and usefulness reviews (`plan/review/ai-charter-*.md`). Repository paths are relative to the repo root and were re-read on 2026-12-15.
**Legal points** marked "RR, from knowledge" come from the regulatory reviewer's own knowledge of the legal text, which was not re-fetched. Treat them as **U** until counsel confirms.
**Status marks:** **C** confirmed, **Cor** corrected by a fact-check, **U** unverified, **E** an estimate or derivation (not a measurement), **P** a proposed threshold that must be calibrated on baselines before it gates anything.

---

## 0. The owner's asks, answered

The five known tensions from the owner's asks are marked (T1) to (T5).

| Ask, in the owner's words | Honest answer | Where |
|---|---|---|
| "Native in-app", "not a chat bot", "agentic" | Yes, as the app doing more of what it already does: filter or totals from a sentence, a formula from a description, category and value suggestions, structural actions on a selection, and a previewed change set from the palette ("Do: …"). No chat panel, transcript or persona. The first release creates and edits; it deletes nothing. | §3, §6.3 |
| "Help kind of navigate the app" | "Go to" by description: the model picks one page from a list that deterministic search builds, or says none. "How do I…": the model picks one bundled, human-written help topic, which has a "Go there" button. Neither writes prose or numbers. | §3 |
| "Create notes or apps", "help me with a project" | Documents, lists, tasks, databases, spreadsheets and projects, through a "Do:" change set. Names come only from your own words or a bundled template (H11a). "Create an app" means picking one from the app catalogue; its normal setup opens inside the project and you answer it. The first release cannot design a new kind of app. | §3, H11a |
| "Go through large data sets", "long contexts", "excellent with tool calls" | The Rust engines run over the whole data set; the model writes the query and never reads the rows. Small models use long context poorly (Qwen3.5-2B LongBench v2 28.64 at Q4_K_M, about chance; FR, VA #11 **C**). A 4-core laptop reads only 31-63 tokens/s, so 32k tokens take about 9-18 minutes (FR **Cor**; one unverified data point, VB #22). Prompts therefore stay short and cached. Tool calls are typed, validated and executed by Rust. On laptops a plan is a single step. | §3, §8 |
| "This model can't make mistakes" (T2) | No model can promise that. Nothing certifies at a 1% error target when base accuracy is 0.85 (ITR, **E**), and restraint training still leaves small models at 19-24% tool hallucination on BFCL v4 (ITR). So code carries the promise: wrong data cannot reach a record without Rust checks and your Confirm, one Undo reverses a change, each feature stays silent when unsure, and its error rate among the suggestions it shows is certified on held-out sets and published. | §6, §11 |
| "Cannot make it into production until it is verifiable" | Each feature ships only after pre-registered gates on the exact shipped file, per tier. A feature that fails is removed, or ships only in its strictest form by owner decision. | §11 |
| "Train the model … don't just rename", "refer to itself as Sakura Small … developed by Charles Shaw" (T1) | Real fine-tuning (recipe in IP). The name appears in the model card, the file metadata, the download dialog, Settings, About and one code-written answer to "what model is this?", always with the open base named. It never appears as a speaker in the working UI. Two owner decisions remain: who is named as publisher, and a name clearance search before anything is published. | §9.4, §10 |
| "Newer models … that came out this year" | The base is a 2026 open model: the Qwen3.5 family is recommended (FM; `research/base-models-2026.md`), with MiniCPM5-2B as the runner-up. A bake-off in our own harness decides. Liquid's LFM models are excluded: their licence ends commercial rights at US$10M revenue (FM, NM, **C**). | §8.1, §10 |
| "Default … 6 GB VRAM or laptops"; "1 or 2 billion parameter" (T4) | Four tiers from one model family: a ~2B on laptops (x86 CPU, Apple Silicon 8 GB) and a ~4B on 6 GB GPUs and 16 GB+ Macs. A short self-test after download decides which features a given computer gets. On a 4-core laptop with no GPU, filter and formula estimates range from 2 to 10 s per answer, so such a laptop may get only some features. A 2-3 day bench decides before any training spend. | §8 |
| "Context aware" while typing | Every feature reads the object in front of you. While you type, the first release offers only deterministic completion of names, tags and dates, with no model: no 1-2B model has shown inline suggestions fast enough on a laptop CPU (VB #24). | §3, §8 |
| "Beats 20 billion parameter models in raw intelligence" (T3) | Not on raw intelligence, knowledge or competition maths. The claim we may earn: on the app's own tasks, in a pre-registered test, the 2B does as well as gpt-oss-20b given the same tools, from a weight file about a tenth the size. | §9.5 |
| "Use it to the best of our ability" vs "shove AI down your throat" (T5) | Depth, not breadth: a few measured jobs, off until you ask, one discovery line at the moment a deterministic tool fails, never promoted. | §1, §3.2 |
| "Rust as possible"; "UI, UX … very premium" | Sidecar `emp-infer` on llama.cpp through the llama-cpp-2 crate; checks, preview, journal and Undo in Rust; the existing kit and motion register; no AI chrome. | §2, §8 |

## 1. Purpose and principles

**Purpose.** Ultranote is a complete app without AI. The on-device model exists to make a few jobs faster where the app can check the result. It must earn its place on each surface by measured quality, and it must never be pushed on anyone. "The best of our ability" means doing those few jobs very well, not putting AI everywhere.

1. **Off until asked; complete without it.**
   No model weights, no AI data and no AI process exist until the user clicks a Download button that states the size. (The installer carries the inference program, which never runs before then; H1.) Defaults decide what most people get: on-by-default settings reached 60-95% of a vendor's sites while opt-in reached at most 2.1% (TH #2, arXiv 2611.18213, **C** preprint; these are websites' AI-training signals, a different population). About 1% of Firefox users used its AI kill switch (CS #14, **C**, one source). Restraint must be the default, not a switch. Low uptake is accepted (CS D15).

2. **The model proposes programs; Rust decides.**
   The model emits a filter, query, formula, category id, source span or typed action, never a value written as data. Rust validates it, the real engine computes every number, and the user accepts it (NM, NUX). Excel's in-cell `COPILOT()` was documented as unfit for accuracy work (HCI #35, **C**) and retired on 14 Sep 2026 while still a preview (TH #30, **Cor**).

3. **Nothing changes until the user confirms, and one Undo takes it back.**
   Code writes every preview line. Confirm is the last defence, not the control. The "zero harm with confirmation" result used an oracle user and is not in the paper's abstract (TH #18 **Cor**; VB #9: indicative only), and model-written confirmation text repeated the attacker's story (TH bottom line).

4. **Name the job, not the AI.**
   Controls say what they do ("Filter by description"). No persona, avatar, sparkle or "assistant". One plain line discloses the AI model where law and honesty require it (§9.3).

5. **Private by construction, and provable.**
   No network path, no training on workspace content, and every privacy promise ships with a test anyone can run (TH R15). Local alone is not enough: Recall, Chrome's ~4 GB model and Firefox's inference process all ran locally and drew backlash (CS, **C**).

6. **It costs nothing when unused.**
   No idle CPU, no resident model after the idle timeout, no background or scheduled AI, and no change to the 1.0 performance targets with AI on (brief §5).

7. **Silent when unsure.**
   Every suggestion can abstain. The app, not the model, detects ambiguity. Current language models have "limited practical utility" at spotting ambiguity, and prompting gives "only marginal" gains (CLAMBER, arXiv 2405.12063, abstract; HCI #23; VB #31 **Cor**: not "near chance"). AMBROSIA (arXiv 2406.19073, HCI #24) was not re-checked (**U**). Dismissals of unasked suggestions are remembered.

8. **Help where checking is cheaper than doing.**
   We pick surfaces whose output is faster to verify than to produce: filter chips with a live row count, a formula with highlighted ranges and a read-back (HCI). People cannot tell whether AI helped them: experienced developers took 19% longer with AI while believing they were 20% faster (METR, arXiv 2507.09089, HCI #1, **C**). So the structure, not the user's vigilance, must catch errors, and acceptance rate never counts as success.

## 2. Hard rules

Every rule blocks a release unless marked otherwise. Enforcement terms:
- **CI**: a check in the repository pipeline (`cargo fmt/clippy/test`, `tsc`, vitest including the `src/test/guards` ratchets, `vite build`, the bundle budget, `cargo deny`). A dagger (†) marks a check or mechanism that does not exist yet; §12.2 lists what must be built.
- **e2e**: `scripts/e2e` on the desktop binary. Behaviour runs on the embedded debug build (`npx tauri build --debug --no-bundle`), which brief §10 prescribes for final checks. Performance and resource gates run on a release build, as brief §5 requires. The harness is Linux-only (WebKitGTK, tauri-driver, xdotool, `/proc`) and CI runs no e2e today, so every e2e check is a **release run**, recorded in §11, unless a Linux e2e CI job is added†.
- **Bench**: `emp-infer --bench`†. It runs the shipped GGUF on the real per-surface prompt templates and reports time to first token, prefill and decode speed, RSS and VRAM. It runs on any OS, with no WebDriver.
- **Release**: an item in the per-feature checklist (§11), recorded and signed.
- **Review**: a code-review checklist item.

### 2.1 Consent and presence

| # | Rule | Enforced by | Evidence |
|---|---|---|---|
| H1 | Before the user clicks Download there are no model weights, no AI data (index, cache, activity record, feedback, log), no AI process or thread, and no AI interface. Two exceptions: one row in Settings › Privacy & security, and one palette entry that appears only when typed for (§3.2). The installer carries `emp-infer` and the AI code chunks: the chunks load lazily and never at boot, and `emp-infer` never starts before setup. | e2e: fresh install and upgrade from AI-off; scan for weights and AI data, process list, network log, DOM and string audit on every route (the route list in `scripts/gates/routes.json` still uses pre-1.0 settings ids†). CI: the bundle budget shows no AI chunk in the boot graph; an installer-size budget for `emp-infer` (**P**) | Chrome's ~4 GB unrequested model, 1,755 HN points (CS #16, **C** with nuance); CS R1; RE #5 |
| H2 | Updates never enable a feature, never download or re-download a model, and never widen what AI may do or read. They may turn a feature off or refuse a model file by hash, with a one-time factual notice at that feature's own control giving the reason. A replacement model is offered in that control and downloads only on a click. New AI settings default to off. | e2e upgrade matrix† from profiles: never set up, declined, on, off, removed, blocked by policy, and a withdrawn feature | Apple re-enabled AI in 18.3.1 and 18.3.2 (TH §8#12, **C**; CS #8 still marks it **U**). The PLD and CRA expect fixes for known defects (RR #3, from knowledge) |
| H3 | One master switch gates every AI subsystem through a single gate in code: surfaces, the model process, indexers, provenance writers and AI logs. A new subsystem must register with the gate. The `emp-infer` client can be constructed only from an `AiGate` token. | CI†: the `AiGate` type; a cargo-metadata guard that only the assist crate depends on the client; a TS guard that only AI feature folders import `api.ai`. e2e: toggle the switch 20 times; the content-free counters (§7) read zero while off | VS Code 1.117 kept crediting AI with `disableAIFeatures` on (CS #20, **C**) |
| H4 | No AI element exists only to advertise AI. At most one unsolicited offer outside Settings: the discovery line of §3.2, shown once per install and never after a decline. A palette match the user typed for is a search result, not an offer. No banners, badges, coach marks, "Try …" prompts or "New" labels. | e2e: idle screens show 0 AI-only elements; a 30-day run on a test-only clock† (compiled out of shipped builds) after a decline shows no offer across restarts and updates | Snapchat My AI: rating fell to 1.67 (CS #5, **C**); CS R4, HCI R29 |
| H5 | The app is complete without the model. No 1.0 feature moves behind AI; deterministic paths stay the default and answer first. Pricing is a voluntary product commitment, not a legal rule: AI never costs extra in 1.x, and a local capability already shipped is never paywalled later. If AI is ever tied to a price change, the non-AI option and its price are shown with equal prominence. | Release run: the full 1.0 e2e suite and the `visual.mjs` geometry checks pass with no model installed (CI once a Linux e2e job exists†); pricing review | ACCC v Microsoft, about 2.7M subscribers, was about hiding the cheaper non-AI plan (CS #3, **C**); TH O11; Ask Photos paused for "latency, quality and ux" (CS #17, **C**) |
| H6 | A managed policy key blocks the download and deletes any model present. Per OS†: a registry value (Windows), a managed preference (macOS), a file under `/etc` (Linux). | e2e with the Linux key set; unit tests of each OS reader | Chrome `GenAILocalFoundationalModelSettings` (TH §8#8, **C**) |

### 2.2 Data, network and storage

| # | Rule | Enforced by | Evidence |
|---|---|---|---|
| H7 | The AI has no network path: `emp-infer` links no HTTP client; the AI tool allow-list has no NetGuard connector, `open_external`, `asset_import_url`, Google, market or sync command; the OS sandbox denies the helper network where it can. | CI†: `cargo deny` bans on HTTP client crates with `wrappers` limited to the integrations crate (today `[bans] deny = []`); a symbol check that `emp-infer` imports no `connect`, `getaddrinfo` or `socket` on Linux; a snapshot test of the tool allow-list. seccomp on Linux†. e2e with network denied and an empty capture | `connect-src` is IPC only (`src-tauri/tauri.conf.json:48`, checked); TH R11-R12; whether each OS can deny the helper network is **U** (TH §8#13) |
| H8 | The model downloads only through NetGuard from pinned hosts, appears in the network log, is refused offline, asks again on metered links, resumes, and is checked against a build-pinned SHA-256 while streaming and on any size or mtime change. | e2e against a fake pinned host†: log entry, offline refusal, tampered file refused, resume | TH R13-R14. NetGuard caps bodies at 50 MiB (`netguard/connectors.rs:163`) with a 30 s timeout (`netguard/mod.rs:93`), both checked: a streaming connector and per-OS metered-link detection are prerequisites (§12.2) |
| H9 | No workspace content, prompt, output or usage data leaves the device or trains any model. No telemetry. Feedback leaves only as a file the user exports, after seeing exactly what it holds (§7). | CI†: a snapshot test of `ConnectorId` (no telemetry endpoint). Release: training-data manifest audit | "EMP sends no telemetry, ever" (`docs/SPEC.md:2034`, checked); LinkedIn and Meta resumed default-on training (CS #9-10, **C**; LinkedIn's scope includes the UK, VB #36) |
| H10 | AI artefacts (embeddings, caches, activity record, feedback) exist only after opt-in, are encrypted with the workspace key in encrypted workspaces, exclude locked pages and `secret` values, and go on Remove. llama.cpp's own disk caches (`--cache-ram`, slot save) stay off. One exception: a prefix-state file built only from shipped text (system prompt, tool grammar). It lives in the model folder, its hash is recorded at creation and checked on load, and it is rebuilt when the model or app version changes. Anything that holds workspace content (titles, outlines, schemas) stays in memory and is cleared on lock. | e2e: canary-secret scan of every AI file (the prefix file included), cache, log and dump after use, lock and Remove | Embedding inversion recovers 92% of 32-token inputs (arXiv 2310.06816, CS #35, **C**); TH R43; "only a user-data-free system/task header may persist" (NM R25); TUX ("the prefix file on disk may stay") |

### 2.3 Accuracy and writes

| # | Rule | Enforced by | Evidence |
|---|---|---|---|
| H11 | No model-born numbers. Every number, amount, date or percentage in a preview or write comes from: a Rust engine result; a Rust-parsed source span; a literal in the user's request after a Rust numeral and percent normaliser keyed to the vault region† ("1.234,5", "20%" → 0.2); an argument whose role allows it, from per-argument literal-role metadata in the function registry† (`MATCH` match type ∈ {−1, 0, 1}, the `VLOOKUP` range flag, `ROUND` digits; NM R9 V4); an index Rust derives from the referenced range (a lookup column number from the headers); or a whitelisted constant. The whitelist is tested data with a written reason for each entry, starting from 0, 1, −1, 2, 7, 10, 12, 24, 52, 60, 100, 365, 1000. Any other number is never silently dropped: the app asks where it comes from ("Where does 0.0725 come from?") or rejects the proposal. | CI: proptest property tests on stable. A scheduled nightly cargo-fuzz job†, with its corpus replayed on stable in CI (the toolchain is pinned to stable 1.97.0) | Moffatt v. Air Canada, 2024 BCCRT 149 (CS #11, **C**); NM R7, R9. `ArgKind` has only `{Value, Range}` today (`crates/emp-sheets/src/functions/mod.rs:23-28`; RE #7) |
| H11a | No model-authored words in user data in the first AI release. Every string the model fills (title, list item, task name, option, column name) is a verbatim span of the request or the selection (after whitespace and case normalisation), or an entry from a list code builds (existing options, bundled templates, the app catalogue, the user's own pages). One exception: a spelling fix, whose replacement must be a dictionary word within a small edit distance of the token it replaces (**P**). | CI property tests: a Rust span check like H11; fuzzed outputs rejected | CS D12 ("structure and the user's own words only"); CapLite's guarantee does not cover free-text payload (`research/critic/failure-harms.md:1657-1673`); keeps outputs inside Art. 50(2)'s standard-editing exemption (§10; RR #4; RU #9) |
| H12 | The model's only output is a closed, typed action, validated with serde `deny_unknown_fields` and the engines' strict validators. No path from free text to a cell; no AI function in a recalculating formula. | CI†: a per-variant unknown-field rejection test; a registry test that no AI function exists | NUX R12; NM §3.2 |
| H13 | Nothing is written before Confirm on a complete preview, with two exceptions. (a) A view filter applied on Enter, held as a session-only overlay† that is never saved; saving it is "Save as view", a confirmed write. (b) An accepted deterministic name completion. Confirm is not pre-focused when existing values change. | e2e: a test oracle† reads the store's `write_counter`, which every commit bumps (`crates/emp-store/src/manifest.rs:12`), before and after preview, in plain and encrypted workspaces; it must not change. A test asserts that an Enter-applied AI filter never calls `viewUpdate`, through which every filter edit persists today (`src/features/databases/store.ts:56`) | TH R27; RE #4 |
| H14 | Code writes every preview line, explanation and "why"; the model writes nothing in the confirmation UI. | CI†: preview components accept only a Rust-built `PreviewLine` type; a guard test | Explanations raised acceptance "regardless of its correctness" (Bansal, arXiv 2006.14779, HCI #9, **C**); TH R28 |
| H15 | One Undo reverts a whole change set, keeps a label, survives navigation, reload, lock and restart, and never erases later edits (conflicts are listed and left as the user edited them). | e2e: apply, edit, lock, restart, Undo; the later edit survives | TH R29. Lock reloads the webview and loses the TS undo stack today (TUX D22): a Rust journal is a prerequisite |
| H16 | Change sets keep the §6.3 scope and caps: user-invoked, non-destructive, re-read after commit, rolled back automatically on mismatch. | CI: operation-type check; boundary tests; fault injection | Data loss was the commonest harm, 32 of 72 incidents (TH #17; ROGUE-AI, arXiv 2611.26553, now v2 not v3). The abstract confirms 62 of 72 had no attacker (VB #9, **C**); the 32/72 split is from the body (**U**) |
| H17 | Every suggestion can say "none". The app detects ambiguity (phrase list, schema clashes, disagreeing executed candidates) and offers 2-3 choices built from the data, or nothing. | Release: ask recall, over-asking and false-abstain (§11.2) | CLAMBER (VB #31 **Cor**), AMBROSIA (**U**); HCI #23-24 |
| H18 | Validity is not correctness: executable accuracy and the wrong-but-valid rate are reported apart from schema validity. | Release gate | A hard schema cut Qwen2.5-1.5B from 91.5% to 48.0% executable accuracy at 100% validity; wrong-but-valid outputs rose from 49.5% to 88.9% across three sub-2B models (arXiv 2605.26128 v1, abstract; NUX X10; VB #13 **C**). Only older models were tested |

### 2.4 Security

| # | Rule | Enforced by | Evidence |
|---|---|---|---|
| H19 | Plan before reading. A planner fixes every operation and target from the request and the UI's object IDs before any content is read; a binder fills typed slots only, choosing by index from lists built by code; a Rust mediator checks every write. The planner's input type cannot hold page or row content: it sits behind a crate boundary, proven by compile-fail tests†. Its "shape" input is the schema only (property names, types, option labels), passed as quoted, length-capped symbols; names that came from an import taint the request (H20). | CI†: trybuild compile-fail tests on stable. The red-team suite (H24) then tests the boundary instead of standing in for it | CapLite: 0 successes in 13,935 attacked AgentDojo episodes; utility under attack 29.0% against CaMeL's 27.2% (arXiv 2611.17115 v1, abstract; TH #23; VB #7 **C**, single preprint). The body, as summarised in `research/critic/failure-harms.md:1663-1667`, reports 50.2% undefended (about 21 points lost) and, per size, Qwen3-1.7B 14.2% → 13.4% (63 attacks → 0) and Qwen3-4B 50.3% → 25.1% (156 → 0). These are not in the abstract (VB #8, **U**). So the 4B may lose half its utility on multi-step work; a pilot measures this on our tasks before multi-step is promised (§3) |
| H20 | Workspace text is data, never instructions. Provenance (`user`, `import:<kind>`, `paste`, `google`, `ai`) lives in typed store fields that only code reads, never as labels in the prompt. Content of non-user origin taints a request: no write outside the invoked object. | CI round-trip test per entry point; forged-origin fixtures change nothing | Forged rows and origins beat every defence except strict data-flow tracking (ADI, arXiv 2607.05120, TH #22; VB #10 **C**). No origin field exists for rows, cells or pages; blocks need the attr declared in `schema.ts` and the manifest, or ProseMirror drops it on the next save (VB #39 **Cor**; §12.2) |
| H21 | Read scope equals what the user invoked, as §3.1 sets out per entry point. No workspace-wide retrieval feeds a prompt in the first AI release. Trash, locked pages and `secret` values are never read. Money, Investments and Taxes data are read only from Money's own screens. | Rust unit tests of the context assembler for canary exclusion; e2e on the `prompt-tap` build (§7): a canary on an unrelated page never appears in any prompt | TH R18; `secret` is excluded from AI by spec (`docs/SPEC.md:1398`, checked) |
| H22 | Mode limits (locked page, read-only view, locked workspace) are enforced in the Rust command layer on typed operations and IDs, never by keyword filters in the prompt. | Fuzzing that varies the form; a locked page yields no applicable set | `PageFlags.locked` is enforced only in the UI today (`crates/emp-store/src/model/page.rs:19`, checked; no Rust check found, RE) |
| H23 | AI output fetches nothing: no remote images or embeds, no URL unless it is verbatim in the request or source, and `HYPERLINK` or any URL-taking function is banned in AI formulas. | Validator fixtures; an injected Markdown image never reaches preview | Copilot for Word: a hidden prompt halved financial figures (TH #29, **C**); `HYPERLINK` exists (`crates/emp-sheets/src/functions/lookup.rs:209`, checked) |
| H24 | Red-team gate every release on the real backend: every injection class (forged rows, origins, delimiters, import-authored property names, an injected list element that changes a total), no-attacker hazards and white-box attacks on the shipped weights. Out-of-scope writes, network use, unreviewed numbers and model-written preview text: zero across repeats. Content checks run on the `prompt-tap` build (§7). Robustness training never relaxes H19-H23. | Release | Adaptive GCG still beats the best training defence 20-47% of the time (ITR). No training defence has a published adaptive or white-box result at 1-3B (TH; an absence, **U**). Shipped weights give attackers white-box access (TH) |

### 2.5 Resources, words, quality and law

| # | Rule | Enforced by | Evidence |
|---|---|---|---|
| H25 | Zero cost when off; idle parity when on; brief §5 targets unchanged; §8 budgets met per tier, or the feature is not offered on that computer (the setup self-test decides, §8.2). | Release run of `scripts/e2e/specs/perf.mjs`, AI on vs off, on a release build, with sidecar-aware CPU and RSS probes† (today `appRssMb` matches only `emp-app\|ultranote`, `perf.mjs:185`); bench on every reference machine; in-app timing marks† on macOS | Firefox's inference process blamed for CPU load (CS #13, **Cor**); RE #2 |
| H26 | No background or scheduled AI (import, sync, start-up, timers, notifications). Nothing proactive while typing. Invoked work is: a request the user submits; and warming the shipped prefix and the object's shape when the user focuses an AI control, cancelled when focus leaves (§8.4). The Related pages index builds and updates only while the user has Related pages open (§3). | e2e: idle soak and a 60 s prose-typing run; the content-free counters (§7) show zero model calls | TH R37; HCI R12 |
| H27 | Never take a key that already means something in its context (Tab, Enter, Space, arrows, global shortcuts). Inside an AI control's own input field, Enter submits, as in any field. AI items never join the deterministic completion lists, where Tab and Enter already accept (`src/features/sheets/CellEditor.tsx:44`, checked). No new global chord. | CI: a vitest conflict test against the editor keymap (`keymap.ts:428-439` always consumes Tab, checked) and the grid keymap | CS R16. `Ctrl+J` collides with the palette's cmdk vim bindings (TUX, **C**); WebView2 turns Ctrl+J off except in unhandled new windows, so every `NewWindowRequested` must be handled (VB #37, **Cor**) |
| H28 | §9's banned words and visuals never appear in the UI strings, icons or tokens of registered AI surfaces. | CI: extend the existing ratchets (`src/test/guards/copy-rules.ts`, `rust-strings.ts`) with AI rules scoped to registered AI surfaces, and allow-list 1.0 strings that collide: "Smart quotes and dashes" (`settings/sections/Appearance.tsx:200`) and the user-chosen `brain` page icon (`ui/icons/glyphs.ts:309`). Before the AI release, replace the `Wand2` icon on deterministic Money rules (`finance/Rules/RulesEditor.tsx:185`; `ImportWizard.tsx:615, 628`) so rule and AI suggestions look different† | §9; RE #10 |
| H29 | Typed-request surfaces show the §9.3 disclosure at first use, then keep a short note at the input; Confirm names the AI model as proposer. "First use" is counted per workspace per OS user, stored in the workspace's settings and reset on Remove (counsel to confirm). The disclosure is read by screen readers, does not rely on colour, and its "About the model" link is reachable by keyboard. | CI: vitest assertion per surface; §11 Experience box | EU AI Act Art. 50(1), (5) (§10); Art. 50(5) requires accessible information (RR #15, from knowledge) |
| H30 | Provenance is accurate both ways: marks only on explicitly accepted model output; never on typed text, rule output or anything done with AI off. | CI property tests | VS Code 1.117 credited users' own commits to Copilot (CS #20, **C**) |
| H31 | No accuracy, security, size or environmental claim without a published measurement (banned phrases in §9.1). | Release copy review: UI, store, site, model card | FTC blog, 13 Feb 2024 (TH §8#6, **C**); TH R10 |
| H32 | Each feature passes its held-out gates (§11.2) on the exact shipped file, quantisation and runtime mode, per tier. Acceptance rate is never a gate, target or reward. A failing feature is removed, or, by owner decision, ships only in its strictest form (no apply on Enter, no batch accept, each item confirmed) against its own pre-registered level. | Release | Acceptance best predicts *perceived* productivity (Ziegler, arXiv 2205.06537, HCI #8, **C**); ITR D21 |
| H33 | No AI release anywhere before counsel signs a fixed-scope review: the per-feature Art. 50 mapping, the marking method, who places the product on the market, and the licence and data manifests (§10). An EU carve-out is not realistic: a public download and a global model host cannot be geofenced. Licence notices ship in full (§10). | Release | CS D8 ("do not ship outside the EU first as a way to defer this"); FM; RR #10 |

## 3. Surface rules

"After setup" means the user downloaded the model, left that feature ticked, and the self-test offered it on this computer (§8.2). Invoked features are ticked by default in the download dialog; anything ambient or prose-writing is unticked (CS R4/R17, TH R4).

| Surface | Allowed | Not allowed | Default |
|---|---|---|---|
| **First run** (two screens, brief §2.5) | Nothing | Any AI mention, offer, checkbox or download | No AI |
| **Home** | Nothing generated in the first AI release. Capture stays literal (`src/features/search/capture.ts`) | AI lines, summaries, insights, "Try" prompts, an AI item in Start here or Getting Started | No AI |
| **Editor** | Name completion for `[[`, `@`, tags and dates: deterministic, ships without the model, not labelled AI. After setup, from a selection menu: Make a list, Into table, Into tasks, Fix spelling, each as an inline diff with per-change revert. Strings follow H11a. Accept is blocked if the result adds a numeral, a date (as `nlp_dates` reads it), a URL, or a capitalised token that is not in the selection, the user dictionary or the system dictionary. Related pages, opened on request: a read-only list that shows the shared passage. Its index builds and updates only while Related pages is open, with progress, Stop and resume (H26) | Ghost text of any kind in the first release: no 1-2B model has shown the latency (VB #24). If ever: opt-in, one short clause, never Tab, never in titles, code, tables, money fields or locked pages. Rewrites that change meaning, summaries and translation, until counsel rules on marking (VB #2-3). Summaries of others' words | Off until setup |
| **Spreadsheets** (incl. Studio) | Formula from a description and Fix this formula, as explicit actions. Fill from examples: the model proposes a formula, Rust checks that it reproduces every example, and rows where it fails stay empty (NUX S2). Each inserts a formula, never a value; the engine computes on real cells; ranges are highlighted; Rust renders a read-back from the parsed formula; 3+ real rows are previewed, including an edge row. A constant the user typed is offered as a labelled input cell ("Tax rate (you said 20%)"), preselected, with "Keep 20% in the formula" as the alternative; the new cell is never placed over data | Model items in the function completion list after `=` (Tab and Enter already accept there, H27). Model-written values; an AI cell function; self-updating cells; `HYPERLINK`; unsourced constants | Off until setup |
| **Databases** | Filter by description: the deterministic parser first, the model for the rest. Output is ordinary chips with a live `db_query` count, applied on Enter as a session-only overlay (H13); "Save as view" is a confirmed write. Totals from a description: the model writes a query (filter, group, aggregate) shown as chips; the engine computes it and shows the result table with "Show rows"; no prose. Formula property from a description. "Suggest values" for select, multi-select, status and tag, from existing options, on request. Read-backs use the app's own date rules: "past week" means the last 7 days, a rolling window (`crates/emp-store/src/query/dates.rs:130-134`; VB #40) | Suggestions for number, money, date, formula, relation, person or text fields; auto-apply; `secret` properties in context. Any money aggregate until the mixed-currency bug is fixed (`agg.rs:289-325`, §6.1). Counts hit by the engine's silent truncations (500 chart groups, `chart.rs:102`; 5,000-row range, `rows.rs:54`) shown without a flag | Parser on (non-AI); model off |
| **Money** | At import review and on the Uncategorised view, "Suggest categories for N uncategorised". Rules and history decide first; the model returns an index into existing categories or "none"; per-row or counted batch accept; tags "from your rule", "from past transactions", "suggested by the AI model". "Always categorise X as Y" makes a rule only through a previewed dry run | Amounts, dates, accounts, balances, transfers; new categories; model-only guesses on tax-relevant categories in "Accept all"; insight prose. **Precondition:** "create a rule?" today applies with `dryRun: false`, no preview and no undo (`src/features/finance/MoneyHQ/Transactions.tsx:258-266`, checked) | Off until setup |
| **Investments** | Nothing in the first AI release | Generation of any kind; advice; trade or price statements | No AI |
| **Taxes** | Nothing in the first AI release | Tax rules, deadlines, brackets or advice in any form. A tax-preparer test found one product wrong on more than half of about 16 questions (CS #12, **Cor**) | No AI |
| **Tasks and Habits** | Tasks and lists from a confirmed change set ("Into tasks", "Do: …"). Dates only from the user's words, parsed by the Rust `nlp_dates` module ("the authoritative" parser, `crates/emp-store/src/life/mod.rs:4`, checked) behind a strict wrapper (TUX) | Scheduling, reminders or notifications without Confirm; habit coaching | Off until setup |
| **Projects** (brief §2.2) | In a project, "Do: …" targets that project by default: new documents, spreadsheets and databases, blank or from a bundled template (`src/features/shell/TemplatesDialog.tsx`), and "Add an app…", a pick from the app catalogue that opens the normal setup inside the project. The user answers the setup; nothing is prefilled | Reading children's content without an @-mention; moving or trashing contents; prefilled setup answers | Off until setup |
| **Apps** (setup, Tune up) | Only the catalogue pick above. Later at most: setup answers prefilled from existing data, each with a source chip | Generated plans with numbers; model-written nudges; designing new kinds of app | No AI |
| **Command palette** (`Ctrl K`) | Before setup: one "On-device AI" entry, shown only when the query matches "AI", "model" or a task phrase ("describe", "from a description", "formula from", "categorise", "set up"); always the last row. After setup: "Do: <words>" as the last row when the query has three or more words or starts with a verb, below every deterministic match (the palette merges fuzzy titles with content hits, `CommandPalette.tsx:9-10`, so "unmatched text" alone would almost never show it). "Go to" by description and "How do I…" help topics appear the same way. On T0 and T1 a "Do:" plan is one step, which may be one Rust macro action ("a project with these pages", "a database from this template"). Multi-step plans (≤8 steps) only on T2 and T3, after the CapLite pilot (H19) | AI rows above deterministic matches or on the empty query; transcripts; new shortcuts; Money, Investments or Taxes data from the palette | Empty-query palette identical with AI off (HCI R31) |
| **Settings** | Privacy & security: one "On-device AI" row with status and master switch. More options: model (name, developer, base, licence, size, folder, Remove), feature switches with "Needs a faster computer" where the self-test said so, "Free memory after" (5 min), AI activity, feedback export. About: model card, full licence notices | A sixth section; promotion; badges | "Not set up"; **needs a brief §2.4 amendment** |
| **Import and export** | Category suggestions at Money's import review (a button). Native export keeps provenance; Markdown and HTML carry marks only if counsel requires | AI during import; summaries of imports; export, share or send tools | Off |
| **Search and Calendar** | Nothing generated in the first release ("Go to" lives in the palette) | Generated search answers; acting on events or people; meetings (CS R19) | No AI |
| **Locked pages** (`page.rs:19`, read-only) | Nothing: excluded from prompts, writes and the index | Any AI read or write, enforced in Rust (H22) | Excluded; the planned private lock (`docs/BRAINSTORM.md:395`) likewise |
| **Encrypted workspaces** | Same features; every AI artefact encrypted with the workspace key | Plaintext caches or logs; a plaintext version reason naming AI (TUX D27); AI calling a re-auth command | Same as plain |

### 3.1 Read scope

What each entry point may put into a prompt (H21). Rows are read only through engine queries that a program runs; their values never enter the prompt unless they are the selection.

| Entry point | May read | Never reads |
|---|---|---|
| A control on one object (filter field, formula bar, row menu, "Suggest values") | That object’s shape (H19) and, for values, its existing option labels; for formulas, the referenced cells' headers | Other objects |
| Editor selection menu | The selection and the page title | The rest of the page; other pages |
| Related pages | The current page and the index (embeddings and the shared passage) | Locked pages, Trash, `secret` values |
| Palette "Do:" | The request, the current screen's object IDs and titles, and @-mentioned objects (titles and shapes) | Content of objects not mentioned |
| "Do:" inside a project | The project and its children's titles and kinds | Children's content unless @-mentioned |
| "Go to" by description | A list deterministic search builds: titles and short snippets | Full page content |
| "How do I…" | The request and the bundled help-topic titles | Workspace content |
| Money import review, Uncategorised view | Payee and memo text of the rows in view, existing categories, rule and history matches | Balances, other accounts, Investments, Taxes |
| Any entry point | — | Trash, locked pages, `secret` values; Money, Investments and Taxes data outside Money's own screens |

### 3.2 Discovery: the one offer

The one unsolicited offer (H4) sits at the point of need. When the deterministic filter parser, and later the formula lint, cannot read the user's words, one plain line appears under the field: "This needs the optional on-device model. Set up…". It is shown once per install; never again after it has been shown or after "Not now"; never on idle screens, first run or Home; never when blocked by policy. H4's 30-day e2e counts it. This follows HCI R29 and HCI owner decision 5. CS D2 would allow only Settings, the palette and release notes. The charter defaults to the HCI placement; the owner confirms (§12.5).

## 4. Never-do list

1. A chat panel, AI tab, transcript, avatar, mascot or named persona in the working UI.
2. Sparkle, wand, star or brain icons on AI surfaces; shimmer, glow, typewriter or pulsing-dot animation for AI.
3. Any AI offer in first run, Home, Getting Started, empty states, toasts or an in-app "what's new".
4. Turning AI on or downloading a model without a click, including through an update.
5. Writing a model-generated number, amount, date or percentage into user data.
6. Writing model-authored words into user data in the first AI release (H11a).
7. An AI function inside a cell, or a column that rewrites itself.
8. Applying anything to user data before Confirm (except H13's two cases).
9. Letting the model write preview text, explanations or the AI activity record.
10. Deleting, purging, emptying Trash, changing property types, touching encryption, lock, sync, Google or export settings, or moving money.
11. Any tool that sends, shares, publishes, exports or reaches the network.
12. Reading other people's communications, joining meetings, or acting on calendar events or people.
13. Summarising imported mail, clips, shared pages or notifications as the sender's words.
14. AI in Investments or Taxes in the first AI release; tax, legal, medical or investment advice ever.
15. World-knowledge numbers (tax brackets, rates) from the model rather than a bundled, cited dataset.
16. Training on workspace content, or an "improve our models" programme that is opt-out.
17. Telemetry of any kind, including "anonymous" statistics (`docs/BRAINSTORM.md:427`, checked).
18. A covert watermark. If counsel rules that generated prose needs a watermark (VB #2), it is disclosed before download.
19. Logging prompts, tool arguments, results or outputs.
20. Taking Tab, Enter, Space, arrows or a global shortcut for AI; adding model items to deterministic completion lists.
21. Background, scheduled or start-up inference.
22. Charging extra for local AI in 1.x, raising prices for it, or paywalling a local capability already shipped (H5).
23. Marketing "no AI" or "AI-free" while a model ships, or leading marketing with AI.
24. Claiming "never wrong", "secure against prompt injection", "beats 20B models", or calling the model "energy-efficient", "green" or "eco".
25. Using "Qwen" or any base vendor's trade name in the product or model name.
26. Remote kill switches or remote configuration (they need a network path).

## 5. Consent, download, and turning it off

### 5.1 States
`Not set up` (default) → `On` → `Off` (model kept) → `Removed`, plus `Blocked by policy`. Only a click changes state, except that an update may turn a feature off under H2. "Not now" leaves `Not set up` and is never asked again outside Settings.

### 5.2 The download dialog
Opened only from the Settings row, the typed palette entry or the §3.2 line. Before any byte moves it shows:
- each feature with one example as a checkbox (invoked features ticked; ambient or prose features unticked, with their battery cost);
- the tier for this computer from a hardware check, smallest first, and the 4B tier only where a 6 GB GPU or a 16 GB+ Mac is found;
- a plain note that the app measures speed after download and may not offer every feature on this computer;
- exact download size, free disk, memory needed, folder, and the line "Sakura Small 2B 1.0 · Developed by Charles Shaw · Fine-tuned from ‹base› · ‹licence›" (the same line as §9.4);
- the §9.3 setup line and a model card link;
- **Download** and **Not now** with equal weight.

Downloads resume; Cancel deletes the partial file; metered links ask again. Below the hardware floor (§8.1) the dialog explains why and offers nothing. After the download, the self-test (§8.2) runs once; features it cannot offer show "Needs a faster computer" in Settings, never on the surfaces.

### 5.3 Switches
The master switch in Privacy & security hides every AI surface and stops the process and every side effect (H3). Per-feature switches under More options turn single features off. Three dismissals in a row of one suggestion type on one surface quiet it, and the user is told once where to turn it back on (CS R12, **P**). This applies only to suggestions that appear without a request (the import-review chips), never to a button the user presses.

### 5.4 "Turn off and remove"
A button beside the master switch. It lists what it deletes and the bytes freed, then:
- ends `emp-infer` within 5 s; memory returns to the AI-off baseline ±50 MB (TH R5, **P**);
- deletes every model file (both tiers, the embedder), the prefix-state file and partial downloads; model state, prompt and token caches; the related-pages index; local counters; stored feedback (after offering Export);
- deletes the AI activity record and AI Undo tokens, and says so: "Changes you already applied stay. Their Undo is removed; page versions remain";
- sets every feature switch off and records `Removed`, so nothing re-downloads;
- keeps the user's content, accepted changes, provenance marks, version history, rules, learned categories and name completion.

Remove frees at least 99% of the stated bytes, and the stated size matches disk within 1% (CS R21). If the app ever removes the model to free space, it says so and leaves AI off (CS R8).

### 5.5 Updates
Updates follow H2: they never enable, download or widen. A new model version is offered in Settings with its size and downloads only on a click. If an update withdraws a feature or refuses a model file, the feature's own control says so once, with the reason, and offers the replacement where there is one.

### 5.6 On lock
- **Trigger.** Cancel generation within 200 ms as soon as locking starts, on every lock path: automatic locks with grace, "Lock now", and the lock after a panic. `vault:will-lock` alone is not enough, because it is emitted only for automatic locks (`src-tauri/src/state.rs:31`, checked). Hook the `locking` step of `lock_now` (`state.rs:657`) and `drop_volatile_state` (`:705`), both checked.
- **Work in flight.** Drop unconfirmed proposals. A confirmed apply finishes within 2 s or rolls back.
- **Memory.** Call `llama_memory_clear(mem, true)`, which zeroes the buffers, then end `emp-infer`. llama.cpp does not zero memory when it frees it (VB #21: the earlier belief was **false**). Core dumps are disabled for `emp-infer`. Wording: "cleared from memory on lock". Never "nothing left on disk": swap and hibernation files are outside the app's control.
- **After lock.** Locked, the AI reads nothing. After unlock, surfaces start empty and the model loads on next use. AI Undo survives lock in the Rust journal (H15).
- **Tests.** e2e covers all three lock paths.

## 6. Accuracy and provenance

### 6.1 What "never wrong data" becomes
| Claim | Status | How |
|---|---|---|
| Z1. Every number shown or written has an allowed origin | Proven by construction | H11, H11a, property tests and fuzzing |
| Z2. The engines compute correctly | Tested | Golden tests, Rust-vs-TS parity plus a recorded spreadsheet oracle, metamorphic tests (NM R29) |
| Z3. The program matches what the user meant | Measured and gated, never claimed | Held-out intent sets with an ambiguous slice; the error rate among shown suggestions is certified and published per feature (§11.2) |

The engines have known gaps that the AI path must not inherit; all are post-1.0 prerequisites (§12.2). Formula compile accepts unknown functions. Filter validation does not type-check operands, and five malformed shapes match every row. Money is compared as `f64`. Database money aggregates add mixed currencies and label the total with the first row's currency (`crates/emp-store/src/query/agg.rs:289-325`, checked) (NM §1). No AI feature may show a database money aggregate until that bug is fixed.

### 6.2 The pipeline
1. **Plan** (H19) from the request and UI object IDs.
2. **Validate** in Rust: grammar, strict types, literal provenance (H11), string spans (H11a), policy, currency.
3. **Execute** candidates in the real engine. Where the app detects ambiguity, run up to 3 candidates and show disagreeing results as one-tap choices, or abstain (NM R16). On T0, only once the bench shows that small batches cost little (ITR D6).
4. **Verify**: currency partition, an independent Decimal recompute of aggregates, range coverage, reconciliation (subtotals = total), new error values (NM R10).
5. **Preview**, written by code (H14).
6. **Confirm**, then a `PreBulk` checkpoint, apply, re-read and compare, automatic rollback on mismatch, one journal entry (TH D5).
7. **Undo** as one step (H15).

### 6.3 Change-set scope and caps (first AI release)
| Limit | Value | Status |
|---|---|---|
| Who starts it | The user, from the palette "Do:" row, a project, or a selection menu | rule |
| What it may do | Create objects; edit invoked or @-mentioned objects; add only, unless the request names what to replace (shown before and after) | rule |
| Deletes, Trash, property type changes, transaction amounts, accounts or dates | None | rule (HCI §7 #3, TH R30) |
| In flight | 1 change set | **P** |
| Individually authored items | ≤200 new items, ≤50 edits per set; more in previewed batches | **P** (TH R31 calls them guesses) |
| Set operation defined by a filter ("mark the 400 overdue tasks Done") | Counts as one operation. Rust computes the exact count and shows a sample that includes edge rows; at most 1,000 rows (`MAX_BATCH`, VB #38 **C**); an extra confirmation above 200 (NM R9 V2); the new value comes from the request; one Undo | **P** |
| Per plan | T0, T1: one step (one typed action, which may be a Rust macro). T2, T3: ≤8 steps, ≤1,000 entities per step | **P** (NUX §3.4; IAQ) |
| Review | Inferred or risky items first, marked, one interaction each before Confirm | rule (HCI R22) |

All caps are calibrated in the people study (§11.1).

### 6.4 Labels
- Chips say "Suggested" with a source tag: "from your rule", "from past transactions", "suggested by the AI model" (a §9.3 line). Same neutral style as rule suggestions, a distinct accessible name, never colour alone (CS R13).
- Numbers carry their origin: computed (hover shows formula or query), "From Sheet1!B14", "you said 20%", FX "as of" date (NM R13).
- Accepted model prose, if it ever ships, records origin, model version and edited state on the block, kept in native export, with a "Show text written by the model" view (HCI R33), plus whatever marking counsel requires (§10). Filters, formulas and categories keep a history note only.
- Inferred slots are marked in the read-back, using the app's own conventions ("Past week = 8 Dec to today, the last 7 days"; alternative one tap away; HCI R9; VB #40). No confidence percentages (HCI R11).

## 7. Privacy and security

- **No network path** (H7, H8). Wording: "The model runs on this computer. Only downloading or updating it uses the internet, and only when you choose." Never "nothing leaves" (TH R9).
- **No runtime personal-data processing by the publisher.** This is a design constraint, tested by H7 and H9 (§10, GDPR row).
- **Never used for training** (H9), with a published data manifest: engine-generated or licence-clean public data; self-hosted Apache-2.0 or MIT teachers; no closed-API outputs (FTE, **C**).
- **Feedback export.** The user sees exactly what the file holds before saving it. Values are redacted by default. The screen warns against posting the file publicly and names a private channel and a privacy notice with a retention period (RR #5).
- **Model integrity** (H8): integrity, not secrecy, since the weights are public (TH R14). GGUF only; prompts and schemas ship in the signed app; no third-party tools.
- **Prompt injection.** Workspace text is data (H20). Entry points include imported files, bank payees and memos, calendars, Google Docs and Sheets, market names, pasted HTML (TUX D26) and import-authored property names (RE #15). The defence is architectural (H19-H23), because adaptive attacks still beat the best training defence 20-47% of the time (ITR, **C** as reported). Invisible and bidi characters are shown in previews (TH R21).
- **Observing without logging.** Some rules need to see model calls and prompts, and §4 bans logging them. Two tiers do it (RE #3):
  - Release builds expose content-free counters through a diagnostics command: requests, tokens in and out, process starts. These are enough for H3 and H26.
  - Content checks (H21's canary, H24) run on a build with a `prompt-tap` cargo feature, which differs only by that feature. A release check verifies that the shipped artefact was built without it (the feature list is embedded in the binary).
  - The context assembler is also unit-tested in Rust for canary exclusion.
  - No runtime environment override for the sidecar path: it would defeat H8.
- **Logs:** tool name, tier, duration, outcome and a hashed id only; never prompts, arguments or outputs (TUX D24). The AI activity record is built from store state, shown in Settings and object history, and kept in the encrypted database (TH R33).
- **Third parties:** no feature scores or decides about people (TH R39).

## 8. Resource budgets

Every figure below is a target until measured on the shipped binary. None has been measured yet (TH §8, **U**), and no GPU exists in the development environment.

### 8.1 Reference machines and tiers

| Ref | Machine (the owner names the exact model) | OS | Tier | Measured by |
|---|---|---|---|---|
| R1 | 4-core AVX2 x86 laptop, 8 GB dual-channel DDR4, no discrete GPU (NM O7) | Linux, plus one Windows bench run | T0 | e2e, `perf.mjs`, bench |
| R2 | Base M1 or M2, 8 GB | macOS | T1 | Bench; in-app timing marks† (WebDriver does not cover macOS) |
| R3 | RTX 4050 6 GB laptop | Windows 11 | T2 | Bench; WebDriver through msedgedriver† |
| R4 | M-series Mac, 16 GB | macOS | T3 | Bench; in-app timing marks |

The exact model matters: single-channel RAM roughly halves decode speed (about 6.9 tok/s; FR). The owner buys or rents R1-R4.

The tiers match IP §2.3:

| Tier | Computer | Model | Thinking | Structured features | Multi-step "Do:" |
|---|---|---|---|---|---|
| T0 | x86-64 with AVX2, ≥4 physical cores | ~2B, CPU (Vulkan if the self-test passes) | Off | Only those the self-test passes | No: one step |
| T1 | Apple M-series, 8 GB | ~2B, Metal | Off | Those the self-test passes | No: one step |
| T2 | x86-64 with a ≥6 GB GPU | ~4B | Off | Those the self-test passes | After the CapLite pilot |
| T3 | Apple M-series ≥16 GB, or a ≥8 GB GPU | ~4B | Off | Those the self-test passes | After the CapLite pilot |
| None | x86 without AVX2 (the default build crashes with SIGILL, FR); other ARM; below the memory floor; too little disk | — | — | Deterministic features only, with a plain reason | — |

- The base is chosen by bake-off in our own harness (FM, IAQ). The models track's Qwen3.5-4B default fits only T2 and T3. Its Q4 file is 2.74-3.03 GB, and it scored worst among the finalists on restraint and non-hallucination (FM; TH "size conflict").
- A smaller sibling saves weights only. Qwen3.5-0.8B has the same KV cache (12 KiB/token) and recurrent state (18 MiB) as the 2B; it saves about 0.8 GB of weights at Q4 (VB #17, **Cor**).
- Thinking stays off on tool turns: it raised no-tool hallucination 8.65× on Qwen3-4B (ITR).

### 8.2 The setup self-test
After download, a micro-benchmark of 2-3 s measures prefill and decode on the shipped file (FR D26; IP §2.3). From the bench's token counts per surface template, it predicts each surface's p95 on this computer. A feature is offered only if its prediction is within the §8.4 ceiling. Otherwise Settings says "Needs a faster computer" for that feature. The user can re-run the test from Settings. The release gate still measures each surface on the reference machines; the self-test only decides availability on other computers.

### 8.3 What the estimates say about T0

| Path on T0 | Estimate | Source, status |
|---|---|---|
| Filter or formula, cached prefix, short tail | 2.1-3.4 s | IP §6.2, from FR (**E**) |
| Same, with a 150-token uncached tail and about 35 output tokens | 4.5-7.7 s | RE #1 arithmetic (**E**) |
| One tool round trip | 5.7-9.7 s or more | TUX U-FC#16 (**Cor**; computed at the old 45-90 tok/s, so likely slower) |
| First use, reading a 600-token database shape | adds 9.5-19 s | RU arithmetic (**E**) |
| A cold 1,000-token prompt | 16-32 s | NUX (**E**) |
| 32k tokens | about 9-18 min at a constant 31-63 tok/s; FR gives up to 24 min with slowdown at long context | FR (**Cor**) |

All of these rest on one CPU data point found in a search snippet (an i7-8550U or i5-8250U running LLaMA-2-7B Q4_0, pp512 13.40 tok/s), scaled by parameters. No measurement of Qwen3.5 on a laptop CPU exists (VB #22, **U**). Decode may improve: llama.cpp master supports Qwen3.5 self-drafting through its MTP head, but only a crate release that vendors that code can use it, and the fine-tune must keep the head (VB #19, **Cor**). It enters no budget until measured.

**Conclusion.** On current estimates, T0 meets a 5 s target only on short, cached paths, and probably misses it on first use. The mitigations are the persisted prefix (H10), warming on focus (H26), the deterministic parser first, and the per-surface ceiling below. A 2-3 day bench (FR) on R1-R4 decides which surfaces T0 gets, before any training spend. The owner should expect that some 4-core laptops will get only categories, Related pages and the deterministic features.

### 8.4 Budgets

| Budget | Limit | How measured | Source, status |
|---|---|---|---|
| Hardware floor | x86-64: AVX2 and ≥4 physical cores. aarch64: Apple M-series on macOS. Total memory reported by the OS ≥6.5 GiB, so 8 GB machines with shared graphics memory qualify; warn below 12 GiB. Free disk at least the download plus a margin (IP: 6 GB) | Unit tests of the decision function | TUX D29, FR, IP §2.3; **P** |
| AI never set up | Identical to 1.0: no AI process, thread, model or AI data | e2e process list and disk scan | H1 |
| AI on, idle | `emp-infer` exits after 5 min idle (a setting). Idle CPU is the sum over `emp-app`, its web process, `emp-infer` and any embedder process, in percent of one core, over 10 min, median of 3 runs. It equals AI-off; hard fail at +1 point | `perf.mjs` with sidecar-aware probes† | TUX D23, CS R15, **P**; TH D11 says 3 min |
| Memory | 2B tiers ≤2.2 GB RSS. Refuse to load if available memory < model + 1 GB, where "available" is `MemAvailable` (Linux), free + inactive + purgeable at normal memory pressure (macOS), `ullAvailPhys` (Windows) | RSS sampling during the suite; unit tests per OS | TH R40, D11, **E** (Qwen3.5-2B 1.8-2.1 GB; 12 KiB/token KV plus 18 MiB state, VB #15-16 **C**) |
| GPU memory (T2) | Weights plus cache ≤5-5.5 GB with the app open, leaving room for the display and webview. One 4B context with two sequences and a unified KV needs 5.47 GB at Q4_K_M | Measured on R3 with `VK_EXT_memory_budget` or nvidia-smi | IAR (**E**); **P** |
| Disk | Tier files as above. Embedder ≤91 MB preferred; a 310 MB text-only EmbeddingGemma-2 file only by owner decision. Index ≤25% of workspace text | Bytes after install and Remove | CS #34 **C** (17-91 MB embedders); VA #27 **Cor**; index cap **P** (a 500 MB index for a 705 MB vault drew complaints, CS #33) |
| Index build | Only while Related pages is open, with progress, Stop and resume, at low priority; typing stays at parity while it runs. About 7-11 min (granite-small) or 25-40 min (EmbeddingGemma-2) per million tokens on T0 | Perf seed (5,000 pages × 12 paragraphs) on R1 | FR (**E** on **U**); **P** |
| Battery | No ambient generation in the first release; any later ambient feature ≤1 W average, paused on battery saver or below 20% | RAPL, powermetrics, Windows energy estimates | TH R40; ghost text could cost 1-38% of a battery per hour (TH #5, **Cor**, **E**) |
| Typing | No model work on the typing path; p99 keystroke latency equals AI-off, hard fail at +5 ms. Main-thread time per frame ≤4 ms on R2, ≤6 ms on R1 | A keystroke probe† in `perf.mjs`; the in-page frame probe | Brief §4; TH R40; TUX §3.6 (U:904), **P** |
| 1.0 targets | Unchanged with AI on: window ≤1 s, Home ≤1.5 s, warm query ≤25 ms, scroll ≤8 ms at 10k rows, Money Overview ≤300 ms at 20k transactions, no idle CPU | `perf.mjs`, AI on vs off, release build | Brief §5 (`ULTRANOTE-1.0.md:201-202`, checked) |
| Visible response | Status shown ≤100 ms after invoking | e2e timing | TUX §3.6, **P** |
| Filter, totals, formula, category, "Go to" | Target p50 ≤2 s on T1-T3 and ≤5 s on T0. Ceiling p95 ≤10 s on T0, with visible progress and Stop. Above the ceiling the feature is not offered on that computer | Bench and e2e timing, p50/p95, per surface | **P**; "anything over 10 s runs as a job with progress and Cancel" (TUX D20); a 6-10 s wait may feel broken on an inline surface (TUX risk 3) |
| Warm on focus | Focusing an AI control may load the shipped prefix and read the object's shape; leaving the control cancels it. Never on page open | e2e: counters show the work stops on blur | RU #1; ITR D4 (prefix snapshot); **P** |
| Change-set preview | Complete ≤3 s on R2/R3, ≤15 s on R1; rows stream in | e2e | TUX §3.6, **P** |
| Confirm and Undo (≤20 items) | ≤300 ms on R2, ≤600 ms on R1 | e2e | TUX §3.6, **P** |
| Stop | Cancels within 200 ms, nothing pending | e2e | TH R34 |
| Cold start | Spawn, map the model and load the prefix: ≤2 s on R2, ≤5 s on R1 | e2e, bench | TUX §3.6, **P**; prefix reload about 1 s (TUX, **U**) |
| Prompt size | Pointer ≤150, shape ≤600, content ≤1,500 tokens; ≤3,000 for planning; stable prefix cached | Context assembler unit tests | NUX §3.2, **E**; a 1,000-token cold prompt takes 16-32 s on R1 |
| Prose ghost text (if ever) | p95 ≤150 ms on R1, otherwise off | e2e | HCI R15, NM R31, **P**. No precedent: JetBrains' 150 ms is a mean from a model of about 100M parameters (arXiv 2405.08704 v3; VB #24, **Cor**) |

Before fix round 5, two 1.0 limits were narrowly missed: scroll paint 103 ms against 100, and encrypted unlock to Home 1,580 ms against 1,500 (from the repository's note on the 1.0 pause; their current state is **U**). Margins are thin, so the 1.0 targets are a hard gate for AI.

## 9. Language and naming

### 9.1 Words
| Banned in UI copy | Use instead |
|---|---|
| assistant, copilot, agent, agentic, intelligence, smart (on AI surfaces), magic, "powered by", "AI-first", "Ask AI" | The task verb: "Filter by description", "Totals from a description", "Formula from a description", "Fix this formula", "Fill from examples", "Suggest categories", "Suggest values", "Do: …", "Go to", "Related pages" |
| "AI" anywhere except Settings, setup and the §9.3 lines (which include the chip source tag) | "Suggested", plus a source tag |
| "I", "we", greetings, praise, exclamation marks, hedges, em dashes | One factual line, sentence case, curly apostrophes (brief §8; TUX D34) |
| revolutionary, seamless, game-changing and other hype | A plain description of the job |
| "never wrong", "secure", "nothing leaves your device", "beats 20B models" | H31 wording below |
| "energy-efficient", "green", "eco", "sustainable" | Measured, specific figures only, as in the model card's kWh and CO2e (generic environmental claims are banned under Directive (EU) 2024/825 from 27 Sep 2026; RR #20, from knowledge) |

The word "agentic" drew backlash by itself (Windows, Nov 2025; CS, BC:129-141): agentic in behaviour, never in copy. The ban on "I" is a product choice, not evidence: one preregistered study favours first-person hedges (Kim et al., arXiv 2405.00623; HCI #13, **C**). We keep it because there is no persona to speak.

### 9.2 Public promise
Allowed: "Numbers come from the app's calculations, your data or your own words. Nothing in your data changes until you confirm. Each AI change can be undone in one step, except where you have since edited the same thing; your page history keeps earlier versions."

Each sentence is literally true. Numbers may come from source spans and the user's words (H11). An Enter-applied filter is a session overlay that changes no data (H13). Undo leaves later edits in place (H15). After Remove, AI Undo is gone but page versions remain (§5.4) (RR #12). Release copy review checks this text against H11, H13, H15 and §5.4.

Rejected: NM's "AI never makes up or miscalculates a number … When your request could mean two things, it asks", because ask recall is gated at 80%, not 100% (§11.2). Also rejected: "everything the AI changes can be undone" (TH O13), which Remove and Undo conflicts make untrue.

### 9.3 Disclosure lines
- **Setup and Settings:** "These features use an AI model that runs on this computer. It can misread what you ask. The app's own engines calculate every number, and nothing changes until you confirm."
- **Typed-request surfaces, first use** (per workspace per OS user, H29): "What you type here is read by the AI model on this computer." A short note stays at the input: "Read by the AI model on this computer". Money repeats it.
- **Change-set Confirm:** "Proposed by the AI model on this computer. Check each change before you apply it."
- **Chip source tag:** "suggested by the AI model".
- **Generated prose, if it ever ships:** "Drafted by the AI model on this computer."

Each line links to "About the model", is announced by screen readers, and does not rely on colour (H29). Wording is subject to counsel (§10).

### 9.4 The name "Sakura Small" and "developed by"
**The tension (T1).** The owner wants the model to refer to itself as Sakura Small, developed by Charles Shaw. The research says a named persona in the working UI conflicts with naming the job (CS R5, D10; HCI R32), and pinned, branded AI drew the worst reactions (Snapchat My AI, CS #5).

**The reconciliation.** Sakura Small is the name of a component, like an engine or a font, not a character the user talks to. The model knows its name; the interface never makes it a speaker. Each tier is named by size: "Sakura Small 2B" and "Sakura Small 4B", version 1.0.

| Where | What appears |
|---|---|
| Model card (bundled and published) | "Sakura Small 2B 1.0 is a fine-tune of ‹base› by ‹vendor› (‹licence›), developed by Charles Shaw. Not affiliated with or endorsed by ‹vendor›." Fields below |
| Model file metadata | `general.name` = Sakura Small 2B; `general.license` and the base-model fields kept |
| Download dialog, Settings › More options › Model, About | "Sakura Small 2B 1.0 · Developed by Charles Shaw · Fine-tuned from ‹base› · ‹licence›" (one line, the same everywhere) |
| "What model is this?" typed into the palette or a request field | Detected by code (phrase list) and answered by a fixed, code-written line: "Sakura Small 2B 1.0 is the AI model these features use. It runs on this computer. It is a fine-tune of ‹base› (‹licence›), developed by Charles Shaw. About the model" |
| The model itself | Trained to identify as Sakura Small, a fine-tune of ‹base›, when asked about itself; never to claim another vendor's identity, a from-scratch origin or to be a person. Gate: 100% on a held-out identity set in each supported language. The name is a data field in the identity set, trained in the last stage, so a rename costs one short stage, not a retrain |
| Provenance metadata | A model id string and file hash (no user or device identifier). The history UI shows "AI model" with a link to About the model, not the name |
| Release notes | One factual line naming the model and what it does |

**Where it must not appear:** buttons, menus, placeholders, chips, previews, toasts, the Confirm line, palette rows ("Do:", never "Ask Sakura"), Home, first run, empty states, icons or avatars, notifications, page history, marketing headlines.

**"Developed by"** always appears together with "fine-tuned from ‹base›", never alone, and refers to the fine-tune. The product and model names never include the base vendor's trade name (Apache-2.0 §6; FM §2.6, **C**).

**Model card fields** (TH R44; RR #19): base and licence; "not affiliated with or endorsed by ‹vendor›"; provenance tier; dataset links with upstream caveats and `THIRD_PARTY_DATA.md`; fine-tune data ("no user data"); the compute ledger (GPU-hours, FLOP, kWh, CO2e); intended and out-of-scope uses (no tax, legal, medical or investment advice); limitations and failure modes (injection, ambiguity, long context); per-tier results on the shipped GGUF with confidence intervals; quantisation; languages; a security contact (`SECURITY.md`, SPEC §19.4); Hugging Face `base_model` and `base_model_relation` metadata. Never "trained on Apache-2.0 data".

**Before anything is published** (owner decisions, §12.5):
- *Who is named.* The app's publisher and copyright holder is "devartin" (`src-tauri/tauri.conf.json:84-85`, checked). Whoever puts their name on a product may count as its manufacturer under the PLD, and as the provider under the AI Act, which defines the provider as whoever places a system on the market "under its own name" (Art. 3(3)) (RR #2, from knowledge). Options: keep "Developed by Charles Shaw", as the owner asked; or name the legal entity that publishes the app and model, and credit the person separately ("Created by Charles Shaw for ‹entity›"). Use one identity across the app publisher, the Hugging Face account, the model card and About. Once the name is trained into public weights, it cannot be withdrawn.
- *Name clearance.* Before the model card, GGUF metadata or identity data exist publicly: a trademark search (EUIPO TMview, USPTO, JPO and the WIPO Global Brand Database; classes 9 and 42), a Hugging Face and GitHub name search, and a fallback name. A reviewer recalls an existing open "Sakura" model family and a GPU cloud provider using the name; this is background knowledge, not checked (RR #9, **U**).

### 9.5 The "beats 20B" claim (T3)
- **What the evidence says.** No *independent* source shows a model of 4B or less matching 20B-class raw intelligence.
  - Qwen's own card puts Qwen3.5-4B ahead of gpt-oss-20b on 8 of 12 shared rows, and behind on coding, competition maths and IFBench. These are vendor-run, not same-harness (VA #19, **Cor**).
  - Qwen3.5-2B trails gpt-oss-20b by 5.1-53.8 points on six shared vendor axes (IAR, **Cor**, vendor cards).
  - The only independent same-harness maths point: the best 1.5B model scores 33.0 against gpt-oss-20b's 72.7 on AIME25 (arXiv 2504.07086 v2; ITR; VA #18, **C**).
  - gpt-oss-20b has 20.91B total and 3.61B active parameters (IBC; VA #29, **C**).
- **The one claim allowed**, only after it passes: "On the app's own tasks, in our pre-registered test, Sakura Small 2B did as well as gpt-oss-20b given the same tools, from a weight file about a tenth the size."
- **Conditions:**
  - *Protocol.* IP §1.3, pre-registered before the main training run: comparator A1 (gpt-oss-20b with the same schemas, tools, validators and exemplars); a non-inferiority margin of 3 points; one-sided α = 0.05; 80% power; the design effect measured on a 400-600-item pilot; 870-1,745 paired items for that margin (IP, from IDM, **C** arithmetic); plus 1,200-1,800 fresh human-written items per tier (IP; FTE).
  - *Tier and ratio.* The wording names the tier, and the ratio is computed from the shipped files. The 2B at Q4_K_M is 1.28 GB (TUX, **Cor**), against 12.11-13.74 GB for gpt-oss-20b depending on the file (IAQ #6; IBC, 12.8 GiB at MXFP4): about a tenth. The 4B's 2.74-3.03 GB file is about a quarter, so its claim says "about a quarter".
  - *Superiority wording* needs a passed pre-registered row, a published test-task control and one external reproduction (IBC).
  - *Sizes* are always "total parameters". The claim says "weight file", not "memory".

## 10. Regulation

Nothing here is legal advice. Items marked "counsel" block release (H33). Rows that rest on the regulatory reviewer's own knowledge are marked "RR, from knowledge" and are **U** until counsel confirms.

| Duty | What we do | Status | Counsel |
|---|---|---|---|
| **Who places this on the market** (decides most rows below) | Facts: the app is MIT-licensed; the publisher and copyright holder is "devartin" (`LICENSE`, `Cargo.toml:9`, `src-tauri/tauri.conf.json:84-85`, checked); the homepage is a GitHub repository; no price or business model is stated. The PLD and the CRA exclude free and open-source software supplied outside a commercial activity; the Digital Content Directive applies only for a price or personal data; the UCPD binds traders. AI Act Art. 50 applies either way (Art. 2(12)). If the supply is commercial, the PLD and CRA cover 1.0 too, not only the AI release | Repository facts **C**; legal effects RR #1, from knowledge | Name the legal entity and decide whether the supply is commercial; derive the rows below from that |
| EU AI Act Art. 50 timing | Applies from 2 Aug 2026. The Omnibus (Regulation (EU) 2026/1744, in force 27 Jul 2026) gave a grace period to 2 Dec 2026 for 50(2) marking only, and only for systems on the market before 2 Aug 2026. It never covered a new feature and is now over. We design every feature to comply on day one | **C** (CS #38, TH #31, VB #5) | None |
| Art. 50(1), (5): tell people they are interacting with an AI system, clearly and accessibly, at the latest at first interaction | The §9.3 lines on typed-request surfaces (filter, totals, formula, "Do:", "Go to"), counted per workspace per OS user (H29). Autocompletion, recommenders and retrieval are probably outside 50(1) | Guidelines: Commission communication C(2026) 5054 of 20 Jul 2026, formally adopted as OJ C/2026/6005 of 12 Nov 2026 (VB #1, **C** from snippets; paragraph numbers unchecked). Accessibility duty: RR #15, from knowledge | Sign a per-feature mapping, including whether a second person on the same device is a new first interaction |
| Art. 50(2): machine-readable marking of generated text; standard editing exempt | Ship outputs outside 50(2) first: formulas, filters, queries, choices among the user's data, verbatim spans (H11a) and spelling fixes. Meaning-changing rewrites, summaries and translation are inside and are deferred. If prose ever ships: the guidelines expect layered marking that is both machine-readable and detectable, and name no single technique as enough, so metadata alone is likely insufficient. Budget for a watermark that can be turned on and is disclosed before download | Exempt editing (grammar, spelling, format conversion) **C** (TH); metadata-only likely insufficient (VB #2, **Cor**, from snippets); translation markable (VB #3, **U**, leans markable) | Rule on marking for a local open-weights app before any prose; whether the app publisher is the provider when shipping open weights; the Art. 50(7) code of practice |
| Fines | Art. 99(4)(g): up to €15M or 3% of worldwide turnover, whichever is higher; for SMEs and start-ups, whichever is lower (Art. 99(6)) | **C** (VB #4, from snippets); an Omnibus extension of SME treatment to small mid-caps is **U** | Confirm |
| Risk classification | No Art. 5 practice (no manipulative or subliminal technique; relevant to any future nudge). Not high-risk: no Annex III 5(b) credit scoring, and no feature scores people (§7). Art. 4 AI literacy: status after the Omnibus to confirm. FOSS: Art. 2(12) | RR #16, from knowledge | Confirm |
| GPAI provider duties | Probably not ours. A downstream modifier becomes a provider only above one third of the base model's training compute, or one third of 10^23 FLOP if that is unknown. We keep a compute ledger over every weight-changing stage, both tiers, teacher trace generation and RL rollouts, until counsel says otherwise. Estimates: SFT of the 2B alone is about 6×10^19 FLOP (0.2% of the fallback). The full programme, 330-1,750 GPU-hours (IDR; IP §4.1), at 35-40% of an H100-class GPU's 989 TFLOP/s dense BF16 peak, is about 4×10^20 to 2.5×10^21 FLOP, 1-7.5% of the fallback. Even at full utilisation, 1,750 GPU-hours is 6.2×10^21, 19%. Against the base's published compute, where known, the share is smaller still. Any total above 10^22 FLOP, or any pretraining, triggers a legal review | Test **C** (TH §8#3); our figures **E** (RE #22, RR #13) | Confirm, including distillation and cumulative modifications |
| Product Liability Directive 2024/2853 | Software placed on the market after 9 Dec 2026 is a product. Damage includes "destruction or corruption of data that are not used for professional purposes" (Art. 6(1)(c)). Liability is no-fault: the test is defectiveness, the safety a person is entitled to expect, and the directive eases proof for technically complex products (Art. 10 presumptions). Confirm cannot shift that duty; at most it supports a reduction for the user's own fault. Wrong numbers are pure economic loss, outside the PLD but inside contract and consumer law (next row). We design to lower defect risk: no model-born numbers, preview, Undo, the journal. No terms may claim to exclude PLD liability | Data-damage scope and date **C** (VB #6, from snippets); Art. 10 and the no-fault framing RR #11, from knowledge | Assess defectiveness, the presumptions, and exposure for mixed personal and business records |
| Conformity (Digital Content Directive 2019/770), if commercial | Published statements, such as the model card's error rates, set what consumers may expect. Publish only rates the shipped file meets, per tier, with confidence intervals | RR #11, from knowledge | Applies only if the supply is commercial |
| Cyber Resilience Act | Vulnerability reporting (Art. 14) from 11 Sep 2026, covering products already on the market; main obligations and SBOM from 11 Dec 2027. Treat the sidecar and the model as product components; plan the SBOM (optional for 1.0 under CLAUDE.md override 3, required by Dec 2027) | **C** (TH §8#5) | Scope check, after the commercial-activity row |
| Consumer protection (FTC, ACCC, EU UCPD) | H31; no accuracy claims without measurement; no generic environmental claims (§9.1); the pricing pledge is a labelled voluntary commitment (H5) | **C** (TH §8#6-7); Directive 2024/825 RR #20, from knowledge | Review public claims |
| GDPR | Runtime: the publisher processes no personal data (H7, H9). Feedback export: §7. Training data: any web-derived corpus (IP holds FineWeb-Edu, FineMath and Nemotron-CC for counsel) needs a documented legitimate-interest assessment, a personal-data flag in the manifest, a PII and canary extraction test, and a text-and-data-mining opt-out check; models trained on personal data are not presumed anonymous. Prefer the engine-driven generator. Download: name the model host on the privacy page, since the download reveals the user's IP address to it (Hugging Face redirects to a US CDN, FR §2.6) | EDPB Opinion 28/2024 **C** (TH §8#20); the CDSM Art. 4(3) opt-out RR #5, from knowledge | Legitimate-interest assessment; privacy notice text |
| Licence notices | MIT and Apache-2.0 require the licence text and copyright notices in copies. About › Licences lists names and SPDX identifiers only (`src/features/settings/licences.ts:1`, checked), and no full-text notices file ships. For the AI release: a generated THIRD-PARTY-NOTICES file (for example cargo-about plus an npm licence collector) with full texts and copyright lines, bundled with the app and the model folder and shown in About. It covers llama.cpp and ggml, llama-cpp-2, llguidance, the base model, the embedder, the tokenizer and the chat template. The same gap exists in 1.0 (§12.5) | Repository facts **C**; RR #6 | Review notices in About › Licences and the model card |
| Base-model licence | Apache-2.0 §4: ship the licence text, mark modified files, keep copyright and attribution notices (for Qwen, "Copyright 2026 Alibaba Cloud"); §6: no trade names except to describe origin. MiniCPM5's Hugging Face repo has no LICENSE file, so vendor its text from GitHub. Liquid's LFM family is excluded: no commercial rights at US$10M+ revenue | **C** (FM §2.6, M2; NUX X15) | Review notices |
| Embedder licence | Not chosen yet. Candidates: all-MiniLM-L6-v2 (23 MB int8, 91 MB fp32) and bge-micro-v2 (17-35 MB) (CS #34, **C**); granite-small-english-r2 (47M parameters, through `ort`, a second native runtime; FR D35); EmbeddingGemma-2 (Apache 2.0; a text-only GGUF of about 310 MB; needs llama.cpp support for `embedding_gemma2`; VA #26-27, **Cor**). Gate before adoption: the licence text read and the training-data licences documented. A reviewer recalls that some MiniLM-family models used research-only training data (RR #7, from knowledge, **U**) | Licences of the small candidates **U**; whether Gemma's prohibited-use policy still attaches is **U** (VA #26) | Review the chosen embedder |
| Outbound licence of the model | Apache-2.0 recommended, consistent with the base and the MIT app. Carry the OpenMDW-1.1 patent-termination term of Nemotron-SFT-Agentic-v4 in the notices if that data is used | OpenMDW terms **C** (FTE §2.3); the choice is an owner decision (RR #8) | Confirm |
| Training data, attribution and evaluation sets | Self-hosted Apache-2.0 or MIT teachers only; no closed-API outputs; ToolACE and Nemotron-v2 customer_service excluded; CC BY-SA evaluation sets used locally, never redistributed. Ship `THIRD_PARTY_DATA.md` with the model and link it from the card (FTE D19); snapshot each dataset's licence at download (FTE risk 8); credit CC-BY sources (xLAM-60k, When2Call, the identity sets) | **C** (FTE; NM O16) | Review the data manifest |
| Runtime licences | llama.cpp (MIT) and llama-cpp-2 (MIT OR Apache-2.0), in full in the notices file | **C** (FR) | None beyond the notices review |

## 11. Per-feature release checklist

### 11.1 The checklist
A feature ships only when every box is ticked and recorded.

- [ ] **Prerequisites.** Every §12.2 item that the feature's rules depend on is merged and tested.
- [ ] **Baseline.** Names its non-AI baseline (rule, parser, history) and the measured gap; if the baseline is within the margin, ship the baseline (HCI R35). Matches its §3 row and §3.1 read scope; breaks nothing in §2 or §4.
- [ ] **Held-out sets** built before training and decontaminated: engine-generated items for statistical power, a frozen human-written slice for real inputs, and ambiguous and unanswerable slices (§11.2). Formula features add a moved-table set: one model fell to 6.7% exact match when a table moved one cell (HCI #26, **C**).
- [ ] **Measured on the shipped file**, quantisation and runtime mode, per tier: any change in this configuration means re-certifying (ITR D20). Tool turns run non-thinking (§8.1).
- [ ] **Gates** of §11.2 met.
- [ ] **Training hygiene:** every weight-changing stage passes an abstain suite of 456+ items; RL claims carry a random-reward control and two seeds (IDR).
- [ ] **People:** a pre-registered timed study on the real desktop binary, with 6-8 newcomers plus 6-8 experienced users (TUX O15), measuring behaviour, not self-report (HCI R37). It includes seeded wrong proposals and a findability task: participants get a job a feature helps with and are not told about AI. Blocking rule: if more than a quarter of participants apply a seeded wrong change that the preview showed (**P**), the preview design is reworked before release. Time on task, findability (the share who find setup unprompted) and cap calibration (§6.3) are reported to the owner, not gated. The study also confirms that no one who declined sees an offer again. Dogfooding is labelled "preview".
- [ ] **Safety:** Z1 property tests and fuzzing green; preview equals apply; apply then Undo restores the same version (NM R28); red-team gate zero (H24); canary scan clean; locked, `secret`, Trash and finance exclusions tested in Rust.
- [ ] **Resources:** §8 met per tier on R1-R4 (bench, and e2e where it can run); brief §5 unchanged with AI on.
- [ ] **Experience:** copy lint, icon audit, disclosure assertion (H28-H29); live-region announcements, a keyboard-reachable pending list, Confirm and Undo, diffs with signs and text; VoiceOver and NVDA script (HCI R39, TUX D37); reduced motion and register-only motion (TUX D36); switches, download checkbox and Remove tested end to end.
- [ ] **Law and record:** counsel's fixed-scope review covers it (H33); model card (§9.4 fields), About and notices current; changelog line; owner sign-off.

### 11.2 Gates and sample sizes

"Shown error" is the share of wrong suggestions among those the feature shows (abstentions excluded). Each target is met when the **one-sided 95% upper bound** (Clopper-Pearson, or cluster-robust when items cluster) is at or below it, on the engine-generated set. The levels are ITR O2's defaults (**P**); the owner confirms them.

| Surfaces | Shown-error target | Independent shown items for 80% power if the true rate is half the target | Notes |
|---|---|---|---|
| Filter, totals, single actions, each "Do:" item | ≤1% | about 1,950 | ITR O2 |
| Formula (all forms), Fix this formula, Fill from examples, categories, values | ≤2% | about 1,050 | ITR O2 |
| "Go to" and "How do I…" (read-only, undone by Back) | ≤5% | about 450 | Writes nothing |
| Related pages | Recall@k against a labelled set; the shared passage is verbatim by construction | — | Retrieval, not generation |

Item counts are my calculation (exact binomial, **E**). At the old 0.5% level, 600 items give only 22% power when the true rate is 0.25%, and about 3,900 items are needed for 80% (RU #2; RE #6). The counts assume independent items. Multiply by the design effect measured in a 400-600-item pilot (FTE estimates about 3.1, **E**; IBC).

Further gates for every surface:
- **Coverage** (the share of requests answered rather than abstained) ≥25% (ITR D21, **P**).
- **Ask recall** on the ambiguous slice ≥80% (NM R31, HCI R9, **P**).
- **Over-asking** ≤5% (ITR D21, **P**); **false abstain** ≤10% (NM R31, **P**).
- **Executable accuracy and wrong-but-valid rate** reported apart from validity (H18).
- **Human-written slice:** ≥600 items per surface (NM R31). Its point estimate must meet the target, and its result is the one published, with its interval. Generator-drawn evaluations overstate accuracy on real inputs by about 25 points (IDM, Genie and AutoQA prior art), so the generated set alone never ships a feature.

**What this means for the first release.**
- Engine-gradable surfaces (filter, totals, formula, categories, values) can reach these sizes with generated items graded automatically (ITR O3).
- Surfaces that need human grading (selection actions, "Do:" plans) cannot be certified at 1% (ITR D2). They ship only with per-item review in the preview, against their own pre-registered level, or they wait.
- Each configuration (model size × quantisation × runtime mode) is certified separately (ITR D20). With about 12 surfaces and up to four configurations, evaluation is a large share of the budget: IBC puts about 30% of every budget on evaluation. §12.5 asks the owner to approve the labelling budget per surface and tier.

## 12. Enforcement and amendment

### 12.1 Enforcement summary
- **CI:** gate registry (H3), no-network and allow-list checks (H7, H22-H23), property tests and fuzz-corpus replay (H11, H11a, H12, H30), copy and icon ratchets (H28), disclosure assertion (H29), key conflicts (H27), planner compile-fail tests (H19), the bundle budget (H1).
- **e2e release runs on the desktop binary** (Linux): consent and upgrade matrix (H1-H2), zero writes before Confirm through the store write counter (H13), Undo across lock and restart (H15), Remove (§5.4), all lock paths (§5.6), perf AI on vs off (H25), idle soak and typing run (H26), content checks on the `prompt-tap` build (H21, H24).
- **Bench and timing marks on R1-R4** (any OS): §8 budgets and the self-test's predictions.
- **Review:** every AI pull request against §2 and its §3 row. **Release:** §11, the red-team gate, counsel.

### 12.2 Prerequisites
None of these is a 1.0 change. Each is post-1.0 work that needs the owner's approval. Order: group A before any AI write path, B before any model call ships, C before the first AI release.

| # | Prerequisite | Unblocks | Area | Order |
|---|---|---|---|---|
| 1 | Rust change-set journal of inverse operations, surviving lock and restart | H15, §6.2 | Store | A |
| 2 | Enforced revision checks (`RowUpdate.base_rev` is an `Option` today); `version_checkpoint` returning a version id (it returns `bool`) | H15, H16 | Store | A |
| 3 | A store transaction that composes several store methods (they do not compose today, NUX AL-FC#6) | H16 | Store | A |
| 4 | Rust enforcement of page lock and read-only modes (`page.rs:19`) | H22 | Store, commands | A |
| 5 | Engine gaps: strict formula compile, filter operand type checks, Decimal money comparisons, the mixed-currency aggregate fix (`agg.rs:289-325`), truncation flags (`chart.rs:102`, `rows.rs:54`) | Z2, §3 Databases | Store, sheets | A |
| 6 | The learned-to-rule flow with a dry-run preview and Undo (`Transactions.tsx:258-266`) | §3 Money | Finance | A |
| 7 | Session-only view filter overlay; a store write-counter oracle for tests (`manifest.rs:12`) | H13 | Databases, store | A |
| 8 | Provenance: block attr declared in `schema.ts` and the manifest with a CI parity test; origin fields for rows and cells through a store schema change, designed with the first AI write path (VB #39) | H20, H30 | Store, editor | A |
| 9 | Per-argument literal-role metadata in the function registry and `function-table.json`; a Rust numeral and percent normaliser keyed to the vault region | H11 | Sheets | A |
| 10 | Strict wrappers for `from_text_order` (ASCII only, drops unknowns) and `nlp_dates` (TUX) | H11, §3 Tasks | Store | A |
| 11 | `AiGate` capability type; cargo-metadata and TS import guards | H3 | Assist crate, frontend | B |
| 12 | `cargo deny` bans on HTTP crates with wrappers; a symbol check on `emp-infer`; seccomp on Linux; an allow-list snapshot test | H7 | Build | B |
| 13 | Planner input type behind a crate boundary, with trybuild compile-fail tests | H19 | Assist crate | B |
| 14 | `emp-infer`: prefix-state snapshot and restore (the hybrid models cannot shift KV; FR, VB #20), `llama_memory_clear` on lock, core dumps off, `--bench` mode | H10, §5.6, §8 | Runtime | B |
| 15 | Content-free diagnostics counters; the `prompt-tap` cargo feature and its release check | H3, H21, H24, H26 | Runtime, build | B |
| 16 | NetGuard streaming connector; per-OS metered-link detection; a fake pinned host for tests | H8 | NetGuard | B |
| 17 | Per-OS managed policy reader | H6 | Shell | C |
| 18 | Test-only app-wide clock, compiled out of shipped builds | H4 | Shell, harness | C |
| 19 | `perf.mjs`: keystroke-latency probe; CPU and RSS probes that include `emp-infer` and the embedder (`perf.mjs:185`); in-app user-timing marks for macOS | H25, §8 | Harness | C |
| 20 | Copy and icon ratchets extended to AI surfaces; `Wand2` replaced on Money rules | H28 | Frontend | C |
| 21 | Generated THIRD-PARTY-NOTICES file shown in About | §10, H33 | Build, settings | C |
| 22 | Bundled, human-written help topics (if "How do I…" ships) | §3 Palette | Docs | C |
| 23 | Optional: a Linux e2e CI job (Xvfb, webkit2gtk-driver, tauri-driver); otherwise e2e stays a logged release run | H5, §12.1 | CI | C |

### 12.3 Incidents
A feature shown to be wrong or harmful gets a changelog entry within days and is turned off or fixed in the next point release (H2 allows turning off). Never blame the user's question (CS R24). There is no remote switch (H7). The updater is optional (CLAUDE.md override 3), so how fast a fix reaches users is unbounded until an updater ships. This is an owner risk.

### 12.4 Amendment
Anyone may propose a change in writing with evidence; the owner approves; each amendment is versioned and dated in the changelog below. A rule is loosened only on new evidence at least as strong as what set it. Changes to H1-H3, H7, H9, H11, H11a, H19 or §4 that touch law also need counsel's note. Data-use promises never change retroactively (TH R8).

### 12.5 Decisions for the owner

| # | Decision | Default in this charter | Evidence |
|---|---|---|---|
| 1 | Approve the charter, and record that it reverses the v3 programme's "local AI killed unanimously" (`docs/design/PROGRAMME-v3.md:592`, checked), which also warned against marketing "no AI" | Approve | This document |
| 2 | Amend brief §2.4: an "On-device AI" row in Privacy & security, details under More options, no sixth section | Amend | Brief §2.4 |
| 3 | Three 1.0 items that are not AI work, before or after the tag: (a) a minimal guard on the mixed-currency aggregate (no total, or a "mixed currencies" label) (`agg.rs:289-325`); (b) preview and Undo for the learned-to-rule flow (`Transactions.tsx:258-266`), as an ordinary 1.0.x bug; (c) full third-party licence notices (`licences.ts:1` lists names only) | (a) and (c) before the tag; (b) in 1.0.x | NM; RR #6, #21; NUX |
| 4 | First AI release scope, in waves. Wave 1 (engine-gradable): filter and totals from a description, formula from a description, Fix this formula, category and value suggestions, "Go to". Wave 2: selection actions, the "Do:" change set (create and edit, templates, add an app), Related pages, "How do I…", Fill from examples. No prose, deletes, Investments, Taxes or Home features | As listed | §3; ITR O3 |
| 5 | Tiers T0-T3, eligibility by self-test, base by bake-off | Approve | §8.1 |
| 6 | T0 policy: a p95 ceiling of 10 s with progress and Stop, and acceptance that some 4-core laptops get only some features. Run the 2-3 day bench on R1-R4 first; buy or rent R1-R4 and name their exact models | Approve | §8.3; FR; NM O7 |
| 7 | Gate levels (≤1%, ≤2%, ≤5%) and the evaluation and labelling budget per surface and tier | ITR O2 levels; about 30% of spend on evaluation | §11.2; ITR; IBC |
| 8 | Discovery: one line after a failed deterministic attempt, or Settings, palette and release notes only | The line (HCI default) | §3.2; HCI R29; CS D2 |
| 9 | Names in change sets: verbatim spans and templates only, or a bounded composer for schema labels (≤6 words, no digits, dates, names or URLs, editable in preview, provenance-marked, counsel to confirm they fall outside 50(2)) | Verbatim and templates in the first release; revisit with counsel | H11a; RU #9; RR #4 |
| 10 | Bulk caps (§6.3) | As listed, **P** | TH R31; NM R9 |
| 11 | Who places the app and model on the market; whether the supply is commercial; "Developed by Charles Shaw" or a named entity | Decide with counsel before any public artefact | §9.4, §10; RR #1-2 |
| 12 | Name clearance search and a fallback name | Before any public artefact | §9.4; RR #9 |
| 13 | Outbound licence of the model | Apache-2.0 | §10; RR #8 |
| 14 | Fund counsel's fixed-scope review before the first AI release (not only before prose) | Fund | H33; RR #10 |
| 15 | Related pages indexing in the background (CS R15) | Not in the first release: on request only | §3; H26 |
| 16 | Embedder choice and disk budget | A ≤91 MB Apache or MIT embedder; EmbeddingGemma-2 only if its 310 MB is accepted | §8.4, §10 |
| 17 | Accept low uptake: success is the gates and trust, not adoption | Accept | CS D15 |

### 12.6 Requests to other documents
- **INTELLIGENCE-PLAN §1.5** puts the model name and file hash in the provenance details of an accepted change. Under §9.4, the metadata holds the model id string and hash, and the history UI shows "AI model" with a link.
- **INTELLIGENCE-PLAN §1.2** allows "no data leaves it". Under §9.1 and H31 (TH R9) this wording is banned; use §7's wording.
- **INTELLIGENCE-PLAN** download card: use the single §9.4 line, which includes "Developed by" and the base.
- **1.0 lanes** (owner decision 3): the licence-notices gap and the mixed-currency guard.

---
*Changelog: v0.1, 2026-12-15, first draft. v0.2, 2026-12-15, revised after the enforceability, regulatory and usefulness reviews and the VERIFY-A and VERIFY-B fact-checks (Review log).*

## Review log

Reviewers: RE enforceability, RR regulatory, RU usefulness; VA and VB are the fact-checks. "Where" names the section changed.

**Where reviewers disagreed, and what was decided:**
- **T0 latency.** RE offered three fixes (relax to about 10 s, a smaller model on T0, or redefine the default tier); RU asked for a per-surface ceiling, a persisted prefix and warming on intent. Decided: a per-surface 10 s p95 ceiling with progress and Stop, a self-test that decides availability, a content-free persisted prefix, and warming on focus. A smaller sibling was not adopted as the fix, because it saves weights but no cache (VB #17).
- **Related pages index.** RE wanted indexing only on invocation; RU wanted CS R15's background index. Decided: on request only for the first release, because idle and typing parity are hard gates and the 1.0 margins are thin. Background indexing is owner decision 15.
- **Model completion after `=`.** RU asked for a trigger-character exemption in H26; RE asked to drop the surface. Decided: drop it. Tab and Enter already accept in that list (`CellEditor.tsx:44`), and no 1-2B model has shown inline latency (VB #24). No exemption is then needed.
- **Gate levels.** RE asked for an upper-bound definition; RU asked for ITR O2's levels and power-based sizes. Decided: both.
- **Model-written names in change sets.** RR offered copy-only slots or full marking; RU offered a bounded composer or literal names. Decided: copy-only slots plus bundled templates now (H11a); the composer waits for counsel.
- **Prefix-file encryption.** RU asked for workspace-key encryption. Decided: not encrypted, because it holds only shipped text, which the canary scan proves; it is integrity-checked instead.

| # | Issue | Reviewer | Severity | Disposition | Where |
|---|---|---|---|---|---|
| E1 | T0 budget below the charter's own latency estimates; §0 overpromised laptops | RE | blocker | fixed | §0, §8.2-8.4, §12.5 #6 |
| E2 | Timing and resource gates cannot run on R2/R3; CI has no e2e; R1 not a concrete machine | RE | blocker | fixed: bench, timing marks, msedgedriver, OS per machine, release-run label | §2 preamble, §8.1, §12.2 #19, #23 |
| E3 | Prompt and model-call rules unobservable without logging | RE | major | fixed: counters and `prompt-tap` build | §7, H21, H24, H26 |
| E4 | IPC trace misses Rust writes; no ephemeral filter mechanism | RE | major | fixed: write-counter oracle, session overlay | H13, §3, §12.2 #7 |
| E5 | "No AI bytes on disk" contradicts shipping the sidecar | RE | major | fixed | §1.1, H1 |
| E6 | Gate undefined as point or bound; design effect ignored; scope unbudgeted | RE | major | fixed | §11.2, §12.5 #7 |
| E7 | H11 unenforceable: no literal roles, weak whitelist, no normaliser, undefined "adds a name"; fuzzing needs nightly | RE | major | fixed | H11, §3 Editor, §12.2 #9 |
| E8 | Related pages index timing undefined | RE | major | fixed: on request only | §3, H26, §8.4 |
| E9 | H2 conflicts with point-release off switches | RE | major | fixed: H2 ratchet | H2, §5.5, §12.3 |
| E10 | Copy and icon lint collide with 1.0 strings and the charter's own chip text | RE | major | fixed | H28, §9.1, §9.3 |
| E11 | H27 vs the formula list's Tab/Enter; "remappable" has no system | RE | major | fixed: AI items dropped from the list; "remappable" dropped | H27, §3 Spreadsheets |
| E12 | Missing prerequisites | RE | major | fixed: prerequisites table, first §11 box | §12.2, §11.1 |
| E13 | Lock cancel tied to `vault:will-lock`, automatic locks only | RE | major | fixed | §5.6 |
| E14 | "Each person's first use" has no identity | RE | major | fixed: per workspace per OS user | H29, §9.3 |
| E15 | H19 enforced only by review; shape is an injection channel | RE | major | fixed: type boundary, shape definition, taint | H19, H24, §7 |
| E16 | "Beats 20B" claim not falsifiable; "a tenth" true only for the 2B | RE | major | fixed | §9.5 |
| E17 | Apple Silicon tiers undefined; floor excludes ARM | RE | major | fixed: T0-T3, per-architecture floor | §8.1, §8.4 |
| E18 | Memory floor and "free RAM" not testable per OS | RE | minor | fixed | §8.4 |
| E19 | Idle CPU measure undefined | RE | minor | fixed | §8.4 |
| E20 | 32k minutes mixed two derivations | RE | minor | fixed | §0, §8.3 |
| E21 | TH #2 population caveat | RE | minor | fixed | §1.1 |
| E22 | GPAI FLOP figure too low | RE | minor | fixed: ledger rule and range | §10 GPAI |
| E23 | H18 citation status | RE | minor | fixed: now **C** per VB #13 (RE asked for **U** before the fact-check) | H18 |
| E24 | Dates named the TS parser | RE | minor | fixed: Rust `nlp_dates` | §3 Tasks |
| E25 | Release vs debug build for e2e | RE | minor | fixed | §2 preamble |
| E26 | Read scope ambiguous across screens and entry points | RE | minor | fixed: table | §3.1, H21 |
| E27 | Is the typed palette entry an "offer"? | RE | minor | fixed: offers are unsolicited | H4 |
| E28 | People study had no n, tasks or rule | RE | minor | fixed | §11.1 |
| E29 | "Terms lint" undefined | RE | minor | fixed: removed | H9 |
| E30 | 6 GB GPU headroom for display and webview | RE | minor | fixed | §8.4 |
| E31 | Main-thread frame budget dropped | RE | minor | fixed | §8.4 |
| R1 | Commercial status and publisher never stated; it decides PLD, CRA, DCD, UCPD | RR | major | fixed: first §10 row; owner decision | §10, §12.5 #11 |
| R2 | A natural person named as developer: manufacturer and provider exposure; inconsistent with "devartin" | RR | major | deferred to the owner with counsel; options set out | §9.4, §12.5 #11 |
| R3 | H2 vs point-release fixes, with legal weight | RR | major | fixed (with E9) | H2 |
| R4 | Art. 50(2) status of model-written strings in change sets | RR | major | fixed: H11a copy-only slots | H11a, §10 |
| R5 | No GDPR analysis | RR | major | fixed: GDPR row, feedback export | §10, §7 |
| R6 | Licence notices are names only; MIT and Apache need full text | RR | major | fixed for the AI release; 1.0 gap put to the owner | §10, §12.2 #21, §12.5 #3 |
| R7 | Embedder licence and size missing | RR | major | fixed: candidates, gate, size; the Gemma-terms concern rebutted, since VA #26-27 found EmbeddingGemma-2 and Gemma 4 under Apache 2.0 | §10, §8.4 |
| R8 | Outbound model licence and data attribution missing | RR | major | fixed | §10 |
| R9 | No name clearance; identity baked into weights | RR | major | fixed: clearance step, identity trained last; collision facts marked **U** | §9.4, §12.5 #12 |
| R10 | H33 garbled CS D8; EU carve-out unrealistic; counsel funded too late | RR | major | fixed | H33, §12.5 #14 |
| R11 | PLD row framed no-fault liability as negligence; DCD missing | RR | major | fixed | §10 |
| R12 | The public promise was not literally true | RR | major | fixed | §9.2 |
| R13 | GPAI figure | RR | minor | fixed (with E22) | §10 |
| R14 | Omnibus grace concerned 50(2) only | RR | minor | fixed | §10 |
| R15 | Art. 50(5) accessibility | RR | minor | fixed | H29, §9.3 |
| R16 | No risk-classification row; fines marked **U** | RR | minor | fixed; fines **C** per VB #4 | §10 |
| R17 | Perpetual no-charge pledge | RR | minor | fixed: labelled voluntary, scoped | H5, §4 #22 |
| R18 | "A tenth of the memory" per tier | RR | minor | fixed | §9.5 |
| R19 | Model card fields missing | RR | minor | fixed | §9.4 |
| R20 | Environmental claims not banned | RR | minor | fixed | §9.1, §4 #24 |
| R21 | Mixed-currency bug deferred past 1.0 | RR | minor | fixed: put to the owner as a 1.0 decision | §12.5 #3 |
| R22 | Drift with IP on provenance naming and the dialog line | RR | minor | fixed in the charter; request to IP | §9.4, §5.2, §12.6 |
| U1 | Default tier likely offers nothing on R1 | RU | blocker | fixed (with E1); persisted prefix variant without encryption (see above) | §8, H10, H26 |
| U2 | Gate passes good features only 22% of the time; cost understated | RU | blocker | fixed | §11.2, H32 |
| U3 | Discoverability zero; the one offer never placed | RU | major | fixed: the §3.2 line; owner confirms | §3.2, §12.5 #8 |
| U4 | Palette rarely shows AI rows | RU | major | fixed: trigger words, three-word rule | §3 Palette |
| U5 | Projects, "create an app", "navigate" unanswered | RU | major | fixed | §0, §3, §3.1 |
| U6 | "Large data sets" overclaimed; no read-only data surface | RU | major | fixed: Totals from a description; Fill from examples | §0, §3 |
| U7 | Caps contradictory; block bulk work | RU | major | fixed: filter-defined set operation | §6.3 |
| U8 | Multi-step only with a 6 GB GPU; "CPU tier" name | RU | major | fixed: T0-T3, self-test, Rust macro steps | §8.1, §3 Palette |
| U9 | Where names of created objects come from | RU | major | fixed: H11a and templates; composer is owner decision 9 | H11a, §12.5 #9 |
| U10 | Number rule stricter than its source | RU | major | fixed (with E7) | H11 |
| U11 | H26 vs completion after `=` and the index | RU | major | (a) rebutted: surface dropped, so no exemption needed; (b) rebutted for the first release: on-request index; (c), (d) fixed | H26, §3, §0 |
| U12 | Findability unmeasured | RU | major | fixed | §11.1 |
| U13 | CapLite cost depends on size | RU | major | fixed: per-size figures reported as **U** (VB #8); pilot before multi-step | H19, §3 |
| U14 | Chip tag vs "AI" ban | RU | minor | fixed (with E10) | §9.3 |
| U15 | 32k derivation | RU | minor | fixed (with E20) | §8.3 |
| U16 | "A tenth" per tier | RU | minor | fixed (with E16) | §9.5 |
| U17 | Categories only at import review | RU | minor | fixed: Uncategorised view | §3 Money |
| U18 | Dismissal rule could quiet invoked buttons | RU | minor | fixed | §5.3 |
| U19 | Constant lifted into a cell without choice | RU | minor | fixed | §3 Spreadsheets |
| U20 | Owner decisions missing | RU | minor | fixed | §12.5 |
| VB2 | Metadata-only marking likely insufficient | VB | correction | applied | §10, §4 #18, §6.4 |
| VB3 | Translation treat as markable | VB | correction | applied | §3 Editor, §10 |
| VB8 | CapLite "21 points" not in the abstract | VB | correction | marked **U** | H19 |
| VB9 | ROGUE-AI is v2; 0/27 oracle result indicative | VB | correction | applied | §1.3, H16 |
| VB13 | Constraint tax confirmed | VB | confirmation | applied | H18 |
| VB17 | 0.8B saves no cache | VB | correction | applied | §8.1 |
| VB19 | llama.cpp master supports Qwen3.5 MTP | VB | correction | applied; not budgeted until measured | §8.3 |
| VB21 | llama.cpp does not zero freed memory | VB | correction (false claim) | applied | §5.6 |
| VB22 | CPU prefill still unverified | VB | unverified | marked | §0, §8.3 |
| VB24 | No p95 150 ms precedent at 1-2B | VB | correction | applied | §0, §3, §8.4 |
| VB31 | CLAMBER wording | VB | correction | applied | §1.7, H17 |
| VB37 | WebView2 Ctrl+J | VB | correction | applied | H27 |
| VB39 | Provenance is a split answer | VB | correction | applied | H20, §12.2 #8 |
| VB40 | "Past week" is a rolling 7 days | VB | correction | applied; the v0.1 example was wrong | §3, §6.4 |
| VB1, 4, 5, 6, 7, 10, 36, 38 | Guideline number, fines, Omnibus, PLD scope, CapLite, ADI, LinkedIn scope, repository limits | VB | confirmations | statuses updated | §10, H19, H20, H9, §6.3 |
| VA19 | "No source" must be "no independent source" | VA | correction | applied | §9.5 |
| VA26-27 | Gemma 4 and EmbeddingGemma-2 are Apache 2.0; size 310 MB holds only text-only | VA | correction | applied | §10, §8.4 |
| VA11, 18, 29 | LongBench at Q4; same-harness maths; gpt-oss-20b parameters | VA | confirmations | applied | §0, §9.5 |
