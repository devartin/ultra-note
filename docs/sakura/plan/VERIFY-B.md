# VERIFY-B: fact-check of batch B load-bearing claims

Date: 2026-12-15. Scope: the six batch B digests:

| Code | Digest |
|---|---|
| CS | critic-cases-sentiment |
| HCI | critic-hci-patterns |
| TH | critic-trust-harms |
| TU | feas-tools-ux |
| NM | native-model |
| NU | native-ux |

The three critic digests' own "Re-verification" results were taken as given and not repeated.

**Method.**
- I picked 41 claims whose truth would change a decision: model choice, memory and speed budgets, legal duties, technique gains, the incidents and benchmarks the charter or the honest-claim protocol cite, and repository facts the plan relies on.
- Primary sources were used wherever the network allowed:
  - arXiv API abstracts;
  - Hugging Face `config.json` files;
  - llama.cpp source on master as of 2026-12-15;
  - the llguidance README;
  - the repository itself, read only.
- **Refused hosts.** The proxy refused EUR-Lex, the AI Act Service Desk, digital-strategy.ec.europa.eu, artificialintelligenceact.eu, metr.org, techcommunity.microsoft.com, mgroeber.de, openbenchmarking.org, RePEc, the LMU site, orrick.com and dirittobancario.it. For those, the result rests on search-engine snippets from several outlets and is marked "(snippet)".
- **Privacy.** No owner name, product name or model name went into any search or request.

**Result key.**
- confirmed: the source supports the claim as worded.
- corrected: the claim is wrong in a way that matters; the right value is given.
- false: the claim is the opposite of the source. One row is false; it is counted under "corrected" in the summary.
- still unverified: no primary or reputable source could be reached, or the source does not contain the figure.

**Totals:**

| Result | Count |
|---|---|
| Confirmed | 20 |
| Corrected (including 1 false) | 12 |
| Still unverified | 9 |
| **Total checked** | **41** |

## Results table

| # | Claim | Digest and decision that depends on it | Result | Source | Corrected value or wording |
|---|---|---|---|---|---|
| 1 | The EU AI Act Art. 50 guidelines are Commission document C(2026) 5054 of 20 Jul 2026. | CS, TH: marking and labelling rules; counsel brief | confirmed (snippet) | Commission communication of 20 Jul 2026, quoted in search snippets (dirittobancario.it copy, host refused); EUR-Lex C/2026/6005, 12 Nov 2026 (snippet) | The 20 Jul text is the Commission's communication. It says formal adoption follows once all language versions exist. Cite both "C(2026) 5054" and "OJ C/2026/6005". The paragraph numbers (31, 38, 40, 45, 68, 92, 142, 143) were not checked against the OJ text. |
| 2 | Visible, identifier-free metadata alone satisfies the Art. 50(2) duty for generated text, with no watermark. | CS D7 (text marking: metadata only); TH provenance and disclosure rules; HCI R33; NU provenance | **corrected** (snippet) | Guidelines §§72-73 as summarised by Orrick; Paul, Weiss client note on the guidelines (snippets; hosts refused) | The guidelines treat watermarks, metadata, cryptographic provenance, logging and fingerprints as options. They say no single technique currently meets the standard, so providers are expected to layer them (for example metadata plus a watermark). Outputs must be both machine-readable and detectable. Metadata-only marking of generated prose is therefore **likely insufficient**. Counsel must decide before any generated prose ships. |
| 3 | Translation counts as exempt "standard editing" under Art. 50(2). | TH: which features need marking | still unverified (leans false) | One commentator says the 2026 guidelines list AI translation as generally relevant for labelling (snippet). TH's own check confirmed that grammar, spelling and format conversion are exempt. | Treat translation like summaries and meaning-changing rewrites: mark it unless counsel says otherwise. |
| 4 | Art. 99 fines: up to EUR 15M or 3% of worldwide turnover for Art. 50 breaches; the lower of the two for SMEs. | CS: risk weighting of Art. 50 work | confirmed (snippet) | Art. 99(4)(g) and 99(6), official text via the AI Act Service Desk (DE) snippet; activemind.legal; Mishcon de Reya | "Whichever is higher" for undertakings in general; "whichever is lower" for SMEs including start-ups (99(6)). Whether the Omnibus extends SME treatment to small mid-caps was not confirmed. |
| 5 | The AI Omnibus is Regulation (EU) 2026/1744, in force 27 Jul 2026. | HCI, TU: Art. 50 timing; TH grace period | confirmed | eur-lex.europa.eu/eli/reg/2026/1744; EFTA eea-lex 32026R1744; NI Assembly; White & Case; Cuatrecasas (snippets) | Signed 8 Jul 2026, published in the OJ 24 Jul 2026, in force 27 Jul 2026. TH has already established that the grace period to 2 Dec 2026 covers only systems on the market before 2 Aug 2026, so it does not help a new AI feature. |
| 6 | The new Product Liability Directive covers loss or corruption of personal (non-professional) data, for products placed on the market from 9 Dec 2026. | TH: undo, rollback and data-loss duties | confirmed (snippet) | Directive (EU) 2024/2853 Art. 6(1)(c), via EUR-Lex, CMS and Sidley snippets | Wording: "destruction or corruption of data that are not used for professional purposes". Applies to products placed on the market after 9 Dec 2026 (in force 8 Dec 2024, plus 24 months). |
| 7 | CapLite: 0 successful attacks in 13,935 attacked AgentDojo episodes; 13 of the 15 open models tested are 1.7-12B. | TH agent architecture (CapLite pattern); TU tool surface | confirmed | arXiv 2611.17115 v1 (12 Nov 2026), abstract | Also in the abstract: utility under attack 29.0% vs CaMeL 27.2%, 17.1k tokens per episode, policy derived from the tool schemas, writes committed before any tool result is read. It is a single preprint. |
| 8 | CapLite costs about 21 points of utility, and its "ask" prompts account for 8-12% of failures. | TH: how often confirmation prompts fire (rubber-stamping risk) | still unverified | arXiv 2611.17115 abstract does not contain either figure | Use the abstract's absolute figure (29.0% utility under attack) until the paper body has been read. |
| 9 | ROGUE-AI is "now v3"; oracle 0/27, 15/16 vs 0/16, descriptor collision 23/103 vs 0/104. | TH: no-attacker hazard cases in the red-team gate | **corrected** | arXiv 2611.26553 (API: latest version **v2**), abstract | The latest version is v2, not v3. The abstract gives different headline numbers: harm reproduced in 89% of 108 replications; 18-33% of runs vs at most 1% without the blamed cause; 62 of 72 real-harm incidents had no attacker; a warning naming the hazard lowered harm for all five models. The 0/27, 15/16 and 23/103 figures are not in the abstract; mark them "indicative". |
| 10 | Agent data injection (ADI) bypasses existing prompt-injection defences in shipping agents. | TH: entry points E1-E13 in the red-team gate | confirmed | arXiv 2607.05120 v1, abstract | Named vulnerable products: Claude in Chrome, Antigravity, Nanobrowser, Claude Code, Codex, Gemini CLI. Whether the vendors have fixed them is not stated. |
| 11 | AgentDojo: under 25% attack success against the best agents, 8% with a detector. | TU: release gate; "small models are more open to injection" | still unverified | arXiv 2406.13352 v1, v2 and v3 abstracts (none contains these numbers) | Confirmed: 97 tasks, 629 security cases, and "attacks break some security properties but not all". The 25% and 8% figures, if they are in the body at all, apply to 2024 frontier models only. Do not carry them over to 1-4B models. |
| 12 | AppWorld "8 tests per task" and the 8/22 figure. | TU: benchmark choice | still unverified | arXiv 2407.18901 v1, abstract | Confirmed: 457 APIs, 750 tasks, state-based tests that include collateral-damage checks, GPT-4o at about 49% (normal) and about 30% (challenge). |
| 13 | Constraint tax: forcing a hard tool-call schema lowers small-model accuracy (Qwen2.5-1.5B 91.5% to 48.0%, both 100% schema-valid). | NM / TU: constrained decoding ("reason free, constrain late"); the model never computes numbers | confirmed | arXiv 2605.26128 v1 (20 May 2026), abstract | Also confirmed: wrong but schema-valid outputs rose from 49.5% to 88.9% when pooled over Qwen2.5-0.5B, Qwen2.5-1.5B and SmolLM2-1.7B. Only older models were tested, not Qwen3.5 with llguidance. Gate on executable accuracy, never on schema validity. |
| 14 | llguidance p100 mask time is 20 ms at a 128K vocabulary; the 248K vocabulary costs about 2x. | NM: per-token latency budget for constrained decoding | **corrected** | llguidance README (raw.githubusercontent.com/guidance-ai/llguidance/main/README.md, lines 34-35 and 96-101) | Average about 50 µs of single-core CPU per token at 128K; under 1% of masks take more than 1 ms; 0.001% take more than 10 ms, and none more than 30 ms. A full unsliced mask is about 1.5 ms. The README gives no per-request grammar compile time beyond "negligible startup", so enum-heavy compile time stays unmeasured. The 2x for 248K is still an estimate. |
| 15 | Qwen3.5 KV cache per token (f16): 12 KiB for the 2B, 32 KiB for the 4B. | NM / TU memory budgets; TH RSS ≤ 2.2 GB | confirmed | huggingface.co/Qwen/Qwen3.5-2B and Qwen3.5-4B, `config.json` | 2B: 6 full-attention layers x 2 KV heads x 256 dims x 2 (K and V) x 2 bytes = 12,288 B. 4B: 8 layers x 4 KV heads x 256 x 2 x 2 = 32,768 B. The other 18 (2B) or 24 (4B) layers are Gated DeltaNet and hold no KV cache. |
| 16 | Recurrent state: about 18 MiB (2B) and about 50 MiB (4B) in f32. | TU / NM snapshot and lock design | confirmed | Same `config.json` files | 2B: 18 GDN layers x 16 heads x 128 x 128 x 4 B = 18 MiB, plus about 1.3 MB of conv state. 4B: 24 x 32 value heads x 128 x 128 x 4 B = 48 MiB, plus about 2.4 MB of conv state. |
| 17 | A 0.35-0.8B hybrid model needs only "a few MB" of state per snapshot. | NM TT §8.3 memory scenarios; the "smaller sibling for weak CPUs" option | **corrected** | huggingface.co/Qwen/Qwen3.5-0.8B `config.json` | The 0.8B has the same attention and GDN geometry as the 2B (24 layers, 18 GDN + 6 attention, 2 KV heads, 16x16 GDN heads), so its recurrent state is the same **18 MiB** and its KV cache the same **12 KiB per token**. A smaller Qwen3.5 sibling saves weights, not cache or snapshot memory. |
| 18 | Prefix snapshots are about 42 MiB (2B) and about 173 MiB (4B). | TU: snapshot and restore cache size | confirmed (as arithmetic) | Rows 15-16 | They hold only for a prefix of about 2k tokens (2B) or about 4k tokens (4B): state plus prefix length x KV per token. State the prefix length beside each figure; the size grows linearly with it. |
| 19 | llama.cpp has no draft/MTP support for Qwen3.5's MTP head. | NM: decode speed; runtime crate pin | **corrected** | llama.cpp master: `src/models/qwen35.cpp` (MTP block loaded when `load_mtp` is set, `LLAMA_CONTEXT_TYPE_MTP`, log line "QWEN MTP using d2t draft-vocab trim"); `src/llama-arch.cpp` (`llm_arch_supports_rs_rollback` includes QWEN35); config `mtp_num_hidden_layers: 1` on 0.8B, 2B and 4B | Master supports Qwen3.5 MTP self-drafting with a trimmed draft vocabulary and recurrent-state rollback. Still open: (a) whether the pinned or next crates.io `llama-cpp-2` vendors that commit; (b) whether the MTP head survives our fine-tune (it must be kept and trained, or dropped deliberately). |
| 20 | llama.cpp has open hybrid-cache invalidation problems for Qwen3.5-class models. | NM / TU: snapshot and restore instead of slot reuse | confirmed (2 of the 6 issues checked) | github.com/ggml-org/llama.cpp issues #18497 and #24714 | #18497: cache reuse does nothing for recurrent models. A maintainer wrote "The problem is the recurrent state, not the KV cache". Closed 6 Mar 2026 via PR #20087. #24714 (Qwen3.5-2B-MTP): full prompt re-processing on every request, about 2-3 s extra on CPU and Vulkan; closed as stale on 27 Aug 2026, unfixed. Issues #20697, #21383, #23322 and #24587 were not checked. |
| 21 | llama.cpp zeroes KV-cache and state memory when it frees it, so lock leaves no residue. | TU: lock and the no-residue claim; TH privacy kit ("lock and encryption hold") | **false** | `ggml/src/ggml-backend.cpp` (`ggml_backend_cpu_buffer_free_buffer` calls `ggml_aligned_free`); `ggml/src/ggml.c:402-417` (`free` / `_aligned_free` / `vm_deallocate`, no memset); `include/llama.h:782-786` | Freeing does **not** zero memory. `llama_memory_clear(mem, /*data=*/true)` does zero the buffers (CPU buffers are memset). Lock must call it, then end the sidecar process; also disable core dumps for the sidecar. The remaining risk is swap and hibernation files. |
| 22 | CPU prefill of 31-63 tok/s (2B) and 12-24 tok/s (4B) on a budget laptop, extrapolated from an i7-8550U point. | TU / NM / TH: every CPU latency budget; CPU default size class | still unverified | mgroeber.de benchmark (snippet; host refused); OpenBenchmarking (snippet); HF configs for parameter counts | Source run: Lenovo Yoga 730-15IKB, `llama-bench` LLaMA-2-7B Q4_0, `-t 4`, pp512 13.40 ± 0.08, tg128 5.64 ± 0.14. The CPU is not named (the model shipped with an i5-8250U or i7-8550U) and the build is unknown. Scaling by non-embedding parameters (2B about 1.37B, 4B about 3.57B, vs 6.5B) gives upper bounds of about 63 and 24 tok/s, so the ranges are consistent extrapolations. No measurement of Qwen3.5 on a laptop CPU exists. Bench before committing. |
| 23 | M1 prefill of 400-500 tok/s and decode of 30-40 tok/s for the 2B. | TU: Apple latency budgets | still unverified (plausible) | llama.cpp discussion #4167: M1 7-core GPU pp512 107.81 / tg128 14.19; 8-core 117.96 / 14.15 (LLaMA-7B Q4_0, build 1550) | Scaling from that baseline gives about 500 / about 40, so the claim is plausible. The GDN Metal kernels are unmeasured. |
| 24 | JetBrains Full Line Code Completion shows local completions within 150 ms, a precedent for a p95 ≤ 150 ms inline budget. | HCI R15 (inline p95 150 ms, otherwise off); TH/CS ghost text in the first release | **corrected** | arXiv 2405.08704 v3 | The model is about **100M** parameters (LLaMA-like, INT4, about 100 MB, 1,536 context). "Average time to show is 150 ms" is a **mean** measured online, not a p95. There is no precedent for a p95 of 150 ms at 1-2B. |
| 25 | CDHF: hiding 25.3% of suggestions helps; acceptance used as a reward lowers quality. | HCI: release gates ("acceptance rate is never the target") | confirmed (25.3% unverified) | arXiv 2306.04930, abstract | Evaluation was a retrospective simulation over 535 programmers, not a live study. The 25.3% figure is not in the abstract. |
| 26 | Bastani: GPT Base +48% in practice and -17% on the exam; GPT Tutor +127%. | HCI: tutor-style vs answer-giving designs; no chatbot | confirmed | PNAS 122(26) e2422633122; Wharton Knowledge summary (knowledge.wharton.upenn.edu/article/without-guardrails-generative-ai-can-harm-education/) | The +127% is GPT Tutor's **practice-session** performance; its exam results were no different from the control group's. Never quote +127% as a learning gain. |
| 27 | Dell'Acqua "jagged frontier": quality more than 40% higher inside the frontier. | HCI evidence; honest-claim wording | **corrected** | HBS Working Paper 24-013 (">40%"); 2026 Organization Science version (EBSCO record: "over 30%"); D3 retrospective (about 32%) | 12.2% more tasks and 25.1% faster are confirmed. For quality, say "more than 30% (the working paper reported more than 40%)". |
| 28 | Eiband et al.: placebic explanations produce trust similar to real ones. | HCI: no fake "why" text; code-written previews | confirmed (abstract level) | CHI EA 2019, DOI 10.1145/3290607.3312787 | The abstract's wording is "may indeed invoke perceived levels of trust similar to real explanations". It was a lab study of N=30 across three groups. Cite it as suggestive. |
| 29 | METR 2026 follow-up: -18% for returning developers, -4% for new ones. | HCI: no productivity claims | still unverified | metr.org/blog/2026-02-24-uplift-update/ (host refused); dev.to and commentary snippets | Confirmed: 57 developers, 143 repositories, more than 800 tasks. METR calls the data an unreliable signal because of selection effects, treats its estimate as a lower bound on the speed-up, and its confidence intervals cross zero. The sign of "-18%" is reported inconsistently by secondary sources. Do not quote the figures. |
| 30 | Budzyń: without AI, the adenoma detection rate fell from 28.4% to 22.4% after AI exposure. | HCI: deskilling argument for keeping user skill in the loop | still unverified (internally consistent) | Lancet Gastroenterol Hepatol 2025;10(10):896-903 (record at wrap.warwick.ac.uk/id/eprint/191005); secondary posts | The secondary figures are 226/795 = 28.4% and 145/648 = 22.4%, a difference of -6.0 pp (95% CI -10.5 to -1.6). The arithmetic matches. The design is observational before/after. The paper itself was not reached. |
| 31 | CLAMBER and AMBROSIA show large models detect ambiguity at "near chance". | HCI R9: the app, not the model, detects ambiguity | **corrected** (CLAMBER wording) | arXiv 2405.12063 (ACL 2024), abstract | The abstract says current LLMs have "limited practical utility" at identifying ambiguity, and that CoT and few-shot prompting give "only marginal" gains and overconfidence. It does not say "near chance". R9 stands; reword the rationale. AMBROSIA was not checked. |
| 32 | Mark, Gudith and Klocke 2008: the cost of interruption. | HCI: interruption rules (no unprompted pop-ups) | confirmed | ics.uci.edu/~gmark/chi08-mark.pdf; UCI KM Forum slides | Interrupted participants finished **faster with no more errors but with more stress, frustration and time pressure**. The often-quoted "23 min 15 s to resume" comes from the group's earlier field study, not the 2008 lab paper; cite it separately if it is used. |
| 33 | Excel Agent Mode scores 57.2% on SpreadsheetBench, so about 43% of tasks fail. | NM: honest-claim comparisons; previewed change sets for sheets | confirmed (snippet) | Microsoft Excel blog "Building Agent Mode in Excel" (techcommunity, host refused; snippet); DataCamp review | 57.2% over all 912 instructions, graded with the benchmark's openpyxl script. **Microsoft ran the evaluation itself**, including the competitor numbers. The "validation-infused loop" wording and the GA date are still unverified. |
| 34 | SpreadsheetLLM cuts token cost by about 96%. | NM: context assembly for sheets | confirmed (derived) | arXiv 2407.09025, abstract | The abstract gives an average 25x compression ratio (1 - 1/25 = 96%) for the fine-tuned SheetCompressor setting, with 78.9% F1 on table detection. |
| 35 | Circana / Tom's Hardware: one third of consumers reject AI on their devices. | Cited in docs/design/PROGRAMME-v3.md:592; CS: AI off by default, download on request | confirmed (wording narrowed) | circana.com release (27 Jan 2026); tomshardware.com; pcgamer.com | **35% of US adults** who know about AI are "not interested in AI in their devices". Nearly two thirds of those say their devices already do what they need; 59% cite privacy and 43% cost. The survey is US only and measures "not interested", not "reject". |
| 36 | The UK was included in LinkedIn's 3 Nov 2025 AI-training rollout. | CS: precedent for silent opt-in backlash | confirmed | MLex 2389801; TechRadar; The Register (27 Oct 2025); Malwarebytes | LinkedIn's stated scope is the UK, EU/EEA, Switzerland, Canada and Hong Kong, on by default with an opt-out, under legitimate interest. A few outlets omit the UK. |
| 37 | WebView2's Ctrl+J (Downloads) may open inside the app and needs suppressing under Tauri. | TU: hardening of browser shortcuts | **corrected** (low impact) | learn.microsoft.com/microsoft-edge/webview2/concepts/browser-features; wry 0.23.2 notes (v2.tauri.app/release/wry/v0.23.2/) | Microsoft lists "Show Downloads: Ctrl+J" among shortcuts that are **always off** in WebView2, except in windows WebView2 opens when `NewWindowRequested` is not handled. The risk is limited to unhandled pop-up windows. `AreBrowserAcceleratorKeysEnabled` covers Ctrl+F, P and R. It still needs one test on the Tauri 2 build. |
| 38 | Repository limits: MAX_TITLE 1024, MAX_QUERY 512, MAX_FORMULA 8192, MAX_LIST 1000, MAX_MONEY_SCALE 8, MAX_BATCH 1000, MAX_DOC_BYTES 32 MiB, MAX_WINDOW 500. | TU: tool-surface argument limits | confirmed | `src-tauri/src/validate.rs:9-25`; `crates/emp-store/src/repo/rows.rs:50`; `crates/emp-store/src/repo/docs.rs:23`; `crates/emp-store/src/query/engine.rs:15` | All match. validate.rs also has MAX_URL 4096, MAX_WINDOW 500, MAX_PASSWORD_CHARS 4096 and MAX_SECRET_CHARS 16384. |
| 39 | Provenance (an AI/origin flag per block, row and cell) can be added without a breaking schema migration. | CS D1 (1.0 groundwork); TH typed origin per block/row/cell; TU per-page AI flag; NU X12 | **corrected** (split answer) | `crates/emp-store/src/doc/schema.rs` (`SCHEMA_VERSION = 1`; `normalize` fills `color`/`bg`/`dir` defaults on `blockContainer` and does not strip unknown attrs); `src/features/editor/schema.ts:6` (blockContainer attrs are id, color, bg, dir); `node_modules/prosemirror-model` 1.25.13 `computeAttrs` (keeps only declared attrs); no origin field in `repo/pages.rs` or `repo/rows.rs`; `model/version.rs:50` `VersionReason` | **Blocks:** additive. No `SCHEMA_VERSION` bump is needed, because Rust keeps unknown container attrs. But the attr must also be declared in `schema.ts` and in the manifest (a CI parity test), or ProseMirror **silently drops it on the next editor save**. **Rows and cells:** no origin field exists; a store schema change is needed. **Pages:** none exists. The block part can wait for the first AI release. Rows and cells need planning. |
| 40 | The app's "past week" convention matches Duckling's ("past week" = the last calendar week). | HCI R9 convention chips; NM training data for filters | **corrected** | `crates/emp-store/src/query/dates.rs:130-134`; `src/features/databases/engine/dates.ts:21` | The app defines `past_week` as a **rolling 7 days** (today-7 to today) and `past_month` as a rolling month. Training data, the read-back chips and the eval sets must use the app's convention. A Duckling-style calendar week would produce wrong filters that look right. |
| 41 | The vendor text watermark (SynthID-based, all models after 2 Aug 2026, no opt-out) is a fact. | HCI / CS: watermark precedent and backlash | still unverified (single preprint) | arXiv 2609.09604 v1 (9 Sep 2026), abstract | The abstract does state it. It also measures the effect on prose as no larger than a change of sampling seed, about 3 points lower correctness on code for one model, and detection near chance on code. Several outlets report that marking started; the "SynthID-based, no opt-out" detail rests only on this preprint. |

## Corrections that change decisions (ranked by impact)

1. **Art. 50(2) marking: metadata only is probably not enough (row 2; translation, row 3).**
   - Affects: CS D7 ("visible metadata only, no covert watermark unless counsel requires one"); the TH provenance and disclosure rules; HCI R33.
   - The guidelines expect layered marking that is both machine-readable and detectable. They name no single technique as sufficient.
   - Consequences:
     - Keep "no generated prose in the first AI release". It is now the cheapest compliant position, not merely a cautious one.
     - Before any summary, rewrite or translation feature ships, counsel must rule on whether a local, open-weights desktop app needs a watermark as well as metadata.
     - Budget for a watermark that can be turned on, and for its disclosure before download.
     - Treat translation as markable.
2. **There is no precedent for a p95 of 150 ms inline at 1-2B (row 24).**
   - Affects: HCI R15; the TH/CS ghost-text owner decision.
   - The JetBrains figure is a mean, from a 100M model.
   - Consequences:
     - Keep prose ghost text out of the first AI release, as TH and CS already recommend.
     - Keep R15 as a gate that turns the surface off unless it is measured on the reference laptop.
     - Do not plan inline features on the assumption that a 1-2B model will pass that gate.
3. **llama.cpp does not zero memory on free (row 21).**
   - Affects: the TU lock design; the TH privacy and resource test kit; any "no residue" wording.
   - Consequences:
     - On lock, call `llama_memory_clear(mem, true)`, free, then end the sidecar.
     - Disable core dumps for the sidecar.
     - Word the claim as "cleared from memory on lock". Do not claim "nothing left on disk", because swap and hibernation files are outside the app's control.
4. **llama.cpp master supports Qwen3.5 MTP self-drafting, d2t trimming and recurrent-state rollback (row 19).**
   - Affects: the NM decode-speed estimates; the runtime D1 exact pin of `llama-cpp-2 =0.1.161`.
   - Decode speed may be materially better than the digests assume, but only with a crate release that vendors this code.
   - Consequences:
     - Add "vendored llama.cpp includes QWEN35 MTP" to the crate-bump criteria.
     - Decide in the fine-tuning plan whether to keep and train the MTP head (`mtp_num_hidden_layers: 1`) or drop it.
     - Measure before it enters any budget.
   - The hybrid-cache issues (row 20, #18497 and #24714 unfixed for MTP GGUF) confirm the snapshot/restore design over relying on slot reuse.
5. **Provenance is a split answer (row 39).**
   - Affects: CS D1 (groundwork in 1.0); the TH per-block/row/cell origin rule; NU X12.
   - Block-level provenance is additive and needs no `SCHEMA_VERSION` bump. Rows and cells have no origin field, so a store change is needed.
   - A hidden trap: if the Rust side writes a block attr before `schema.ts` declares it, ProseMirror drops it without error on the next save.
   - Consequences:
     - D1's "no groundwork in 1.0" stays safe for blocks.
     - The row/cell origin column should be designed in the same release as the first AI write path, with a parity test that fails if the frontend schema lacks the attr.
6. **Relative dates: the app uses rolling windows, not Duckling's calendar weeks (row 40).**
   - Affects: HCI R9 (convention chips); NM training and eval data for filters.
   - Generate training targets from the app's own `query/dates.rs` semantics, and show "last 7 days" in the read-back chip. Never show "last week".
7. **A smaller Qwen3.5 sibling saves no cache or snapshot memory (row 17).**
   - Affects: the NM TT §8.3 memory scenarios; the "0.8B for weak CPUs" option; the TH RSS ≤ 2.2 GB budget.
   - The 0.8B has the same 18 MiB state and 12 KiB per token of KV cache as the 2B. Only the weights shrink, by about 0.8 GB at Q4.
   - Consequence: recompute the memory scenarios. Pick the size class on quality and speed; it buys no cache headroom.
8. **Honest-claim and evidence wording** (rows 27, 26, 31, 35, 9, 32).
   - Dell'Acqua: "more than 30%".
   - Bastani: +127% is practice performance, not learning.
   - CLAMBER: "limited utility, marginal gains", not "near chance".
   - Circana: "35% of US adults aware of AI are not interested".
   - ROGUE-AI: v2, with the abstract's numbers.
   - Mark 2008: "faster but more stressed", not the 23-minute figure.
   - None of these changes a decision, but each would be a false statement in a published document.
9. **llguidance timing (row 14).**
   - The per-token mask cost is negligible: 50 µs on average, at most 30 ms.
   - The constrained-decoding budget is safe. Per-request grammar compile time for enum-heavy schemas remains the only unmeasured part.
10. **WebView2 Ctrl+J (row 37).**
    - It is off by default except in unhandled new windows.
    - Replace the planned suppression work with one test, plus a rule that every `NewWindowRequested` is handled.

Confirmations that keep decisions as they are:
- the constraint tax ("constrain late", gate on executable accuracy);
- the CapLite results (architecture stays);
- ADI (red-team entry points stay);
- the Omnibus number, the guideline number, the Art. 99 fines and the PLD data-damage scope;
- the 2B and 4B KV and state sizes;
- the repository limit constants;
- Excel Agent Mode at 57.2% (but Microsoft-run: cite it as a vendor number).

## Claims skipped, and why

**Batch A, or already re-verified elsewhere:**
- **Batch A scope.** GPU prices, training and compute costs, the LFM licence (already read from the LICENSE and marked C in NM), quantisation formats, and the feas-models, feas-runtime, feas-train-eval and intel-* claims are batch A's work.
- **Re-verified by the critic digests and taken as given:**
  - Firefox kill switch 1%/3% (single CEO source, as reported) and Firefox 141 CPU;
  - Chrome's 4 GB model;
  - Apple 18.3.1 re-enable;
  - Pew 61% (TH confirmed it; that resolves the conflict with CS);
  - Harris/Quad 74%;
  - Otter allegations;
  - watermark cancellations (anecdotal);
  - the GPAI one-third test;
  - CRA dates;
  - Landlock ABI v4/v10;
  - COPILOT() retirement;
  - the Slack patch;
  - Williams-Ceci, Parasuraman, Dratsch, Bansal and Spatharioti.

**Cannot be verified from sources (needs measurement on the real binary):**
- every battery, RSS, cold-start and keystroke-latency figure;
- the 1 W / 50-suggestions-an-hour budget;
- the 25% prefill cost of using physical cores minus 1;
- integrated-GPU offload gains;
- the 6 GB-GPU tier-1 latencies;
- tool round-trip latency (5.7-9.7 s);
- workbook preview cost;
- the 2 ms context-assembly target;
- 0.8B CPU speed;
- the phone-as-laptop proxy;
- no-network helper feasibility on each OS.

**Proposals, not facts:**
- release thresholds (T2 counts, 95% sourced, 90% usability, ≤10% over-reliance);
- change-set caps (200/50/10);
- abstention metric gates;
- Poisson eval bounds.

**Absence claims** (no published 1-3B injection defence holds under adaptive attack; no source on ≤1B single-sample filter or formula accuracy; no prose-FIM training):
- An absence cannot be confirmed by a search.
- No decision depends on finding a counter-example, because the code rules already assume the model is not robust.

**Low decision impact, or the digest already dropped the claim:**
- "85% to 45%" with more tools (TU already removed it);
- the Zed onboarding switch (`disable_ai` is already confirmed);
- the Apple iOS 26 summary defaults and Apple Intelligence eligibility;
- the Notion C25 restore failure (single source);
- HN theme coding (cannot be re-run cheaply);
- Chrome and WebView storage quotas;
- WCAG 2.2.2 and the Iqbal & Bailey figures (the W3C and ACM hosts were not tried within the host limits).

**Not reached, with no decision resting on them alone:**
- the Norwegian colonoscopy null result (Endoscopy 2026);
- the Cicek fintech example (HCI already moved the finance scope-out onto error cost);
- AMBROSIA;
- the Liquid "313 tok/s", Ryzen 23.81 tok/s and 3B VPS figures (single vendor or single source);
- the Distil Labs benchmark, FinQA 61.24 vs 91.16, Synchromesh, MBR-exec and Arctic-Text2SQL-R1;
- aLoRA on DeltaNet in PEFT and llama.cpp (needs a source read at pinned commits; belongs in the runtime spike);
- the "one optimised payload works on every install" inference (needs a red team, not a source).
