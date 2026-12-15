# Digest: inline (tiny) model tier and data-accuracy guarantees

Prepared 2026-12-15 for the lead architect. Post-1.0 only: AI is out of scope for v1.0 (`docs/SPEC.md:148`, re-checked).

**Inputs (read in full):** **TT** = `research/native/tiny-tier.md` (801 lines; body TT:1-653, Fact-check TT:656-801).
**DA** = `research/native/data-accuracy.md` (574 lines; body DA:1-506, Fact-check DA:509-574). **Neither file has a
Gap-fill section**, so Fact-check overrides body; only corrected values are used below.

**Conventions.** `TT:n`/`DA:n` = line numbers. `TT-FC#n` = row n of TT's verdict table (TT:670-689); `DA-FC#n` = row n
of DA's (DA:517-542). **[re-checked]** = I read that repository line today (read-only); drift is noted. Cross-track
statements come from sibling digests in `plan/` (`digest-feas-models`, `-feas-runtime`, `-intel-distill-rl`,
`-intel-data-math`, `-critic-hci-patterns`, `-critic-cases-sentiment`), grep-level only, not re-verified.
**Status:** C confirmed; Cor corrected (corrected value shown); R refuted; U unverified; E estimate; Ed my arithmetic
from sourced inputs.

---

## 1. Bottom line

1. **The governing rule survives every check: the model proposes a typed program, Rust decides.** The model never
   writes a number, cell or row; it emits a filter, formula, category id, source span or closed `AiAction`. Rust
   validates, the real engine previews, the user accepts once, one undo (TT:17-25, TT:784-786; DA:14-16, DA:567-569).
   Microsoft retired the in-cell `COPILOT()` function from 14 Sep 2026 after warning it was unfit for accuracy work
   (DA-FC#11, secondary sources).
2. **"Never wrong data" is three claims** (DA:41-44): **Z1** every AI number has an allowed origin (provable by
   construction, property-tested); **Z2** engines compute correctly (golden, differential, metamorphic tests); **Z3**
   the program matches intent (measured and gated, never claimed proven). Intent errors cannot be eliminated, only made
   rare and visible (DA:50-58).
3. **The codebase has most gates, but not in a form the AI path can use**: Excel `compile` accepts unknown functions
   (`#NAME?` only at runtime); `eval_formula` evaluates at (0,0); no non-mutating workbook preview; filter validation
   does not type-check operands and five malformed shapes silently match every row; money compared as `f64` in filters
   and the Row dialect; no Rust row-level undo; whole-workbook lint only; no property tests outside `emp-crypto`
   (DA:177-186, DA-FC#16-19, #23-24).
4. **A wrong-number bug exists today, independent of AI:** DB money aggregates sum mixed currencies and label the result
   with the first row's currency (`query/agg.rs:289-325` [re-checked]) for "Currency per row" properties (DA-FC#20).
   A Decimal recompute check would agree with the bug, so currency partitioning comes first (DA:548).
5. **Literal provenance needs new registry metadata:** `ArgKind` is only `{Value, Range}` (`functions/mod.rs:20-27`
   [re-checked]); the proposed "flag/index argument" allowance has nothing to read (DA-FC#21).
6. **Weak-CPU inline latency is prefill-bound.** On the weaker CPU in the LFM2 report, 350M decode barely drops but
   prefill is 7-11x slower; a warm 10-token suggestion with a 24-token tail is 74-97 ms for 350M models and 206-423 ms
   for 0.6-1.7B (TT-FC#3). Sub-150 ms as-you-type text on CPU-only laptops means **350M class + 24-32-token tail**.
7. **No source shows a fine-tuned sub-1B model reaching large-model accuracy.** LoRA Land's smallest base was 2B and
   tuned 7B beat tuned 2B on 29/31; FLAME (60M) is formula repair/completion, not language-to-formula; SLM-SQL's
   0.5B/1.5B scores use ~24 samples per question (TT-FC#11, DA-FC#2, #4). Tier-1 accuracy is unknown until a bake-off.
8. **The best measured tiny models are licence-blocked.** Liquid's LFM Open License v1.0 does not license commercial
   use by any entity (affiliates included) with ≥ US$10M revenue and flows to every recipient; business customers are
   likely unlicensed (TT-FC#4). Benchmark only.
9. **Apache candidates:** Qwen3.5-0.8B (same 248,320 vocab/template as the Qwen3.5-2B/4B agent bases other tracks
   chose), Granite-4.0-350M / -H-350M (fastest measured Apache), MiniCPM5-1B. Qwen3.5-0.8B CPU speed is **unmeasured**
   and probably too slow for keystroke text on budget laptops (TT:214-218, E).
10. **Prose ghost text is the riskiest surface** (latency, Tab already bound, IME, changes what people write); critic
    tracks defer it. Without it, tier 1 runs on Enter/click with a 300-800 ms budget (TT:238-240), and sizing becomes
    "smallest model that emits a compact filter or formula in under a second on the reference CPU".
11. **Nothing requires a 1.0 change** (TT:535-536). The only 1.0-relevant item is the currency aggregate bug (point 4),
    a correctness fix rather than AI groundwork; owner approval needed.
12. **Evaluation sizing is load-bearing:** "≤ 0.5% wrong" needs ~600 held-out cases per adapter × surface with zero
    errors (TT:747-749); DA's single ≥ 1,000-item set over ten slices cannot support per-slice claims (Ed).

---

## 2. Key facts and numbers

### 2.1 Models and licences

| Fact | Value | Source | Status |
|---|---|---|---|
| Qwen3.5-0.8B | 2026-02-28, Apache-2.0; 873.4M total **incl. ~100M vision tower** (E; mmproj-BF16 207 MB); 254.3M tied embedding = **~33% of text weights** (body: 29%); 24 layers 6×(3 Gated DeltaNet + 1 Gated Attention); MTP 1 layer; ctx 262,144; non-thinking default | config, card; TT:76; TT-FC#6 | Cor |
| Qwen3.5 vocab | 248,320, tied, identical in 0.8B/2B/4B | configs; TT-FC#6 | C |
| Qwen3.5-0.8B scores | IFEval 59.94, BFCLv3 35.08 (non-thinking); MMLU-Pro 37.42; BFCLv4 25.39 (Thinking); Thinking mode "doom looping" on MMLU-Pro | Liquid's LFM2.5-350M card (vendor); TT-FC#5; TT:750-752 | C (vendor) |
| Qwen3.5-0.8B FIM | FIM tokens present (incl. `<|fim_pad|>`); FIM training undocumented | TT-FC#13 | U |
| Granite-4.0-H-350M | 340.3M, Apache-2.0, ctx 32,768, Mamba-2 hybrid, createdAt 2025-10-07; card "FIM code completions"; OpenAI-schema tools; BFCLv3 43.07 | TT:77; TT-FC#13, #20 | C |
| Granite "1B" | 1.63B dense, 1.46B H | TT-FC#2 | Cor |
| MiniCPM5-1B | 1.08B (679.5M non-embedding), Apache-2.0, 2026-05-21, Llama-style GQA 16Q/2KV, ctx 131,072 | TT:80; TT-FC#20 | C |
| LFM2.5-350M | 354M, 2026-03-31, 10 conv + 6 GQA, 28T tokens, ctx 32,768 (card) / 128,000 (config); IFEval 76.96, BFCLv3 44.11, BFCLv4 21.86, MMLU-Pro 20.01; cutoff mid-2024; "313 tok/s on AMD CPU" lacks CPU/quant | TT:81; TT-FC#5, #20 | C (vendor); 313: U |
| LFM3-1.7B | 1.73B, 2026-10-23, ctx 262,144, `custom_code`, "not recommended for agentic coding or complex multi-step reasoning"; not in `llama-cpp-2` 0.1.161 (runtime track) | TT:84; DA-FC#12 | C |
| LFM2.5-1.2B-Instruct | "not recommended for knowledge-intensive tasks and programming" | DA:106; DA-FC#12 | C |
| LFM Open License v1.0 | §5(b) no licence for commercial use by a Legal Entity with ≥ US$10,000,000 revenue; affiliates ≥ 50% common control count; §4(a) licence goes to every recipient; §11 auto-termination; no naming clause; §7 no trademark rights | LICENSE; TT-FC#4 | C (reading, not legal advice) |
| NVIDIA Qwen3.5-0.8B draft | exists (2026-11-11), NVIDIA Open Model Agreement | TT-FC#6 | C |
| Decision models | d1-omni-600M: 587M, LFM licence, zero output tokens; llama.cpp `/v1/systemone` `noul` = **probability the answer is true**, no abstain type (`server/README.md:1952-1998`). laya: 421M Apache, preprint, `unbound` fired on 71% of normal banking77 rows | TT-FC#18 | Cor |
| Excluded | MobileLLM-R1/Pro (FAIR NC), Llama-3.2-1B (naming clause), EXAONE (NC), Gemma 4 E2B (5.12B), olmicro (base only), Falcon-H1-Tiny (not evaluated); Granite-SWASH-3B-a600M (Apache, 3.02B/0.60B active, 8K, base only) not yet a candidate | TT:89-95; TT:765-769 | C |

**GGUF Q4_K_M weights only** (HF listings, TT-FC#16, C): Qwen3.5-0.8B 532.5 MB (Q8_0 812); Granite-H-350M 222.7
(Q8_0 366); LFM2.5-350M 229.3; MiniCPM5-1B 688.1; LFM3-1.7B 1,099.6; Qwen3.5-2B 1,280.8; Qwen3.5-4B 2,740.9 MB.
Vision projectors (0.8B 207 MB; 2B/4B ~670 MB) are separate and need not load.

### 2.2 Speed and latency

| Fact | Value | Source | Status |
|---|---|---|---|
| CPU decode @1K, HX 370 (12-core laptop), llama.cpp Q4_0, batch 1 | LFM2-350M 207.7; Granite-350M 225.0; Granite-H-350M 134.7; Qwen3-0.6B 116.0; Gemma-3-1B 103.6; LFM2-1.2B 99.7; Granite-1B 64.5; Qwen3-1.7B 60.8 tok/s | arXiv 2511.23404 Tab. 3; TT:141-153 | C |
| CPU prefill 1K, HX 370 | LFM2-350M 7,534; Granite-350M 5,499; Granite-H-350M 4,568; Qwen3-0.6B 3,594; LFM2-1.2B 2,784; Qwen3-1.7B 2,019 tok/s | same | C |
| Weak CPU (Galaxy S25) prefill / decode | LFM2-350M 1,067 / 194.1; Granite-H-350M 784 / 150.7; Granite-350M 528 / 132.9; Qwen3-0.6B 318 / 76.7; LFM2-1.2B 335 / 69.8; Qwen3-1.7B 140 / 39.7 | Tab. 2; TT:155-164; TT-FC#3 | C (as laptop proxy: U) |
| Warm 10-token suggestion, HX 370, 64-token tail | 350M: 56-88 ms; Qwen3-0.6B 104; LFM2-1.2B 123; Granite-1B 190; Qwen3-1.7B 196. Cold 1K: 181-704 ms. **Excludes 30-60 ms debounce** | TT:203-212; TT-FC#2 | C (arithmetic) |
| **Budget-laptop latency** (replaces "2-3x slower") | 64-token tail: LFM2-350M 112, Granite-H-350M 148, Qwen3-0.6B 332, LFM2-1.2B 334, Qwen3-1.7B 709 ms. **24-token tail: 74 / 97 / 206 / 215 / 423 ms** | S25 rates; TT-FC#3 | Cor |
| Qwen3.5-0.8B CPU | ~0.4-0.5x of 350M decode: 85-110 tok/s HX 370, 40-50 tok/s budget laptop; warm ghost 110-140 / 230-300 ms | TT:214-218 | E |
| 6 GB GPU (RTX 4050/3060) | ≤ 1B Q4 decode 150-400 tok/s; warm 25-80 ms; dGPU wake latency unknown | TT:220-226 | E/U |
| Apple / NPU | LFM2.5-1.2B ~137-140 tok/s M4 Max; Snapdragon X Elite NPU 2,591 prefill / 63 decode; a loaded model can keep the NPU awake | TT:228; TT:760-764 | U / C (vendor) |
| Smart Compose | p90 < 60 ms, inference on almost every keystroke — **on Cloud TPUs** | arXiv 1906.00080; TT-FC#17 | C |
| DSpark drafter (LFM2.5-1.2B) | 295.7M; M4 Max 2.54x (acceptance 5.02); **prose (MT-Bench) 1.72x** | TT-FC#19 | Cor |
| Cross-track T0 laptop (i7-8550U class), 2B Q4 | prefill **31-63 tok/s**, decode 12-17 tok/s, from one unverified snippet | `digest-feas-runtime` §1.3, §2.4 | U |

### 2.3 Runtime mechanics (llama.cpp master, Dec 2026)

| Fact | Source | Status |
|---|---|---|
| Hybrid/recurrent models: `cache_reuse` disabled; "forcing full prompt re-processing" when no checkpoint fits; checkpoints at **4 and 4 + n_ubatch tokens before prompt end** (raw completion gets only these); `--checkpoint-min-step` 8,192; `--ctx-checkpoints` 32 | `server-context.cpp:1462-1471`, `:4293`, `:4512-4530`; `README.md:167-168`; `arg.cpp:1689-1703`; TT-FC#9 | C (issues #18497 etc.: U) |
| Changing the LoRA set **clears the slot cache** unless all are aLoRA; **one aLoRA per request**; aLoRA paper used rank 32 vs 8 | `server-common.cpp:312-323`; `server-context.cpp:1962`, `:1965`, `:1979`; arXiv 2504.12397; TT-FC#8 | C |
| Draft vocab must differ by ≤ 128 tokens | `common/speculative.cpp:30-31`; TT-FC#7 | C |
| llguidance: Rust, opt-in `-DLLAMA_LLGUIDANCE=ON`, `%llguidance` header, merged 2025-02-01; mask ~50 µs mean, p99 0.5 ms, **p100 20 ms** at 128K vocab; 248K ≈ 2x (E) | `docs/llguidance.md:28`; TT-FC#10; DA-FC#13-14 | C |
| `--cache-ram` default **8,192 MiB**; slot-save writes prompt state to disk | `README.md:169`; TT:713-716 | C |
| `cache_prompt` logits not bit-identical across batch sizes (tests must not match exact strings) | TT:340-342 | C |
| State per checkpoint: "few to tens of MB" (E); Tandem ~50 MiB; runtime track: Qwen3.5-2B 18 MiB, 4B 48 MiB | TT:332-334; arXiv 2610.26660 | E |
| LoRA rank 8-16: 5-25 MB (0.35-0.8B), 30-70 MB (4B) | TT:388-389 | E |

### 2.4 Accuracy evidence and benchmarks

| Fact | Source | Status |
|---|---|---|
| Constrained decoding (0.6-4B): validity 78.6-92.9% → 100%, semantic failures remain; 5 models, no hybrids. JSONSchemaBench "+4%" is published by guidance-ai and does not generalise; CD lowered maths for 7-9B elsewhere | arXiv 2609.23742, 2501.10868; TT-FC#10 | Cor |
| GCD distortion and fixes: 2405.21047, 2408.02442; CRANE up to +10 (2502.09061); think-then-constrain up to +27% (2601.07525) | DA:117, DA:561 | C |
| FLAME 60M beats Davinci (few-shot), Cushman 12B, CodeT5 in 10/14 **repair/completion** settings | arXiv 2301.13779; TT-FC#11; DA-FC#2 | C (scope) |
| LoRA Land: +34 vs base, +10 vs GPT-4; smallest base 2B; tuned 7B > tuned 2B on 29/31 | arXiv 2405.00732; TT-FC#11 | C |
| FunctionGemma 270M 58% → 85% (Google's own eval); Distil Labs benchmark unverifiable | TT-FC#11 | C (vendor) / U |
| JetBrains FLCC: **100M GPT-2 on ONNX Runtime**; 1.5x (v1) / 1.3x Python; caching helps > 90% | arXiv 2405.08704; TT-FC#12 | Cor |
| Apple AFM 2025: rank-32 adapters tied to base version; guided generation **with post-training on the format**; ~37.5% lower TTFT | arXiv 2507.13575; TT-FC#14 | C |
| Acceptance rate best predicts perceived productivity (2,631 responses); predictive text makes writing shorter and more predictable (IUI 2020) | arXiv 2205.06537; TT:754-758 | C |
| TableBench: GPT-4-Turbo 51.32 TCoT / 45.69 PoT, exec ratio 78.67%; Qwen2-7B 0.60 PoT is an **outlier** (Llama3-8B 14.43, Deepseek-Coder-7B 28.89); TableLLM-Qwen2-7B 38.32 TCoT, **14.54 PoT**; 2024-era | arXiv 2408.09174; DA-FC#1 | Cor |
| SpreadsheetBench v1: 912 tasks, 2,729 tests; Copilot in Excel ~20%, GPT-4o ~17% | arXiv 2406.14991; DA-FC#7 | C |
| SpreadsheetBench 2: 321 tasks, 11.8 sheets, 593.5 edits; best Claude Opus 4.6 34.89%; debugging 12.00%; open models 7.17-17.14%; **Financial Modeling 89.69% cells vs 34.00% tasks** | arXiv 2606.29955; DA-FC#5; DA:558 | C |
| SB2 "Embedded Hardcodes" is a **seeded debugging error type**, not an agent failure; agent failures led by Insufficient Inspection, Wrong Target Selection | DA-FC#6 | R (as stated) |
| SheetCopilot 87.3% exec / 44.3% correct; "type errors dominate" not found | arXiv 2305.19308; DA-FC#8-9 | C / U |
| GPT-OSS-120B multi-agent 38.16% on SpreadsheetBench | arXiv 2604.12282; DA-FC#10 | C |
| OmniSQL-7B BIRD dev 63.9 / 66.1 vs GPT-4o 61.9 / 64.0; **GPT-4o wins out of domain** (Spider2.0-SQLite 14.8 vs 10.4; EHRSQL 44.9 vs 34.9) | arXiv 2503.02240; DA-FC#3 | C |
| SLM-SQL 0.5B 56.87%, 1.5B 67.08% BIRD dev **with ~24 decodes/question**; test numbers only in a README | arXiv 2507.22478; DA-FC#4 | Cor |
| Spider 2.0 best 21.3%; PoT ~+12% over CoT; PAL +15% GSM8K, +40% GSM-HARD; EG decoding 83.8% WikiSQL; test-suite FN 2.5% avg / 8.1% worst; AmbiQT > 3,000 items | DA-FC#15 | C |
| XGrammar "up to 100x, near-zero overhead" is a **GPU-serving** result | arXiv 2411.15100; DA-FC#13 | Cor |
| Excel Agent Mode GA from 2026-01-27, "validation-infused" native formulas, still a side pane | DA:557 | U |
| Eval set licences: SpreadsheetBench, BIRD mini-dev, Spider CC BY-SA 4.0; WikiTQ CC BY 4.0; SynSQL-2.5M, OmniSQL-7B Apache-2.0 | DA-FC#26 | C (metadata) |

### 2.5 Codebase facts (file:line)

| Area | Fact | Status |
|---|---|---|
| Scope | AI out of scope v1.0 `SPEC.md:148`; `secret` "Excluded from search, export, previews and AI" `:1398` | C [re-checked] |
| 1.0 brief | "Instant (0 ms)" typing `ULTRANOTE-1.0.md:180`; Micro tier `:181`; "No idle loops" `:190`; "no idle CPU" `:202` (TT body off by one) | Cor [re-checked] |
| Vault lock | `Store::lock` zeroizes DEK-derived keys, discards caches and search index `emp-store/src/vault.rs:5-6`; runtime track: `state.rs:657` `lock_now`, `:683` `cancel_all` | C [re-checked] |
| Editor | Tab bound for code, table cells, list indent `editor/extensions/keymap.ts:428-433`; IME guards `suggest.ts:133`, `blockSelection.ts:244` | C [re-checked Tab] |
| Filter validate | `query/filter.rs:154-205`: depth ≤ 3 `:15`, ≤ 100 conditions `:17`, `class_of` `:44`, `ops_for` `:68`; **no operand types** | C [re-checked] |
| Filter silent matches | incomplete → all rows `:207-209`; deleted prop → true `:219-221`; Between drops bad bound `:349`; non-string operand on text class → empty needle `:329`; **empty `Or` → all rows `:205`**; money → `f64` `:277`, `cells.rs:155-158` | C [re-checked :205, :207] |
| Currency bugs | aggregates label mixed currencies with the first `agg.rs:289-325`; per-row currency `cells.rs:302`, `PropertyConfig.tsx:132`; Row dialect drops currency in `cells.rs` (cited `:759-763`, now **`:771-774`**); `dialect/eval.rs:1304` is only `fmt_money` | C / Cor [re-checked] |
| Money writes | exact Decimal aggregates `agg.rs:2`, test `:377`; `MONEY_MAX_SCALE` 8 `cells.rs:19`; `check_money` \|x\| < 10^15 `:248`; `validate(p, v)` `:284`; `parse_number` `:480`; `parse_money_text` `:515` | C [re-checked :284] |
| Query model | `PropType` `model.rs:221` (`is_derived` `:284`, `is_read_only` `:293`); `DbSchema` `:583`; `FormulaCheck` `:855`; `FilterOp` `:885`; `Filter` `:912-915`; `Sort` `:962`; `QueryRequest` `:1337`; `QuerySpec` `engine.rs:19`, `run()` `:45` | C |
| DB dry run | `db_formula_check` evaluates on a temporary property for preview rows (cited `databases.rs:2519`, now **`:2533`**) | C [re-checked, drift] |
| DB versions | `PreBulk` = a `DbSchema` version of **one property's** old values `databases.rs:2085-2101`; `VersionTargetKind{DbRow, DbSchema,…}` `version.rs:12-18`; 500 versions/target `:50`; no whole-DB target | C |
| DB rows | `MAX_BATCH` 1,000 `rows.rs:50`; **no Rust row undo**; frontend `undoable` `RowPage.tsx:86`, `ViewController.ts:15,341` | C |
| Sheets parse | `Dialect{Excel,Row,Metric}` `parser.rs:16`; `parse` + `catch_unwind` `:46`; `REJECTED_FUNCTIONS` (WEBSERVICE, FILTERXML, RTD, CALL, REGISTER.ID, DDE, EXEC; `limits.rs:45`) rejected at parse `:291` | C |
| Sheets limits | `MAX_FORMULA_LEN` 8,192; `MAX_OPS_PER_RECALC` 50,000,000; `UNDO_GROUPS` 200 (`limits.rs:12,20,38`); `Value::Number(f64)` `value.rs:250` | C |
| Registry | `lookup_function` `functions/mod.rs:208`; `function_infos()` `:299`; 238 functions in `function-table.json`; `ArgKind{Value, Range}` `:20-27` | C [re-checked] |
| Compile/eval | unknown functions/names not compile errors `workbook/mod.rs:326-375`, `#NAME?` at `eval.rs:770-772`; `eval_formula` at (0,0) `mod.rs:550`; Tauri `sheet_eval` `commands/sheet.rs:1270`; `Workbook` not `Clone` `mod.rs:176-177` | C |
| Edit/undo/deps | `UndoGroup` `ops.rs:155`; `undo()` `:592`; `set_cells(…, undo_group)` `:668`; `RecalcReport` `recalc.rs:21`; `dependents_of_rect` `deps.rs:390`; `precedents()` `mod.rs:389`; `persist.rs:117-196` | C [re-checked ops.rs] |
| Lint / printer | whole-book `lint()` `tools.rs:751`; `hardcoded_constant` `:825-833`; `rect_values` `:741`; AST printer `printer.rs` | C |
| Row dialect | `row::check` `row.rs:178`; typecheck rejects unknown name/function/property `typecheck.rs:188,264,316`; `row_function_names()` `:157` | C |
| Tests | 598 golden entries/11 TOML; TS parity test checks **arity only** `engine.test.ts:218-229`; TS engine ≈ 176 entries vs 238 (~3/4); `proptest` only `emp-crypto/Cargo.toml:40`; no fuzz | Cor |
| Finance | `Money::parse` `money.rs:199`; `checked_add` errors on currency mismatch `:212`; half-even `:240`; `RateInfo{rate, rate_date, source}` `fx.rs:35` (never fetches); `parse_amount(raw, decimal_comma)` `import/amount.rs:11`; `RuleSet::apply` `rules.rs:413`; `CategoryLearner` `:488-534`; ledger undo `ledger.ts:283-286` | C |
| Context | `DocExtract` `doc/index.rs:39,193`; `LinkIndex` ±60-char snippets `:303,342,358`; `to_markdown` `markdown.rs:18`; BM25 `search/rank.rs:1`; `nlp_dates` "authoritative" `nlp_dates.rs:1-12,239`; no recent-actions buffer | C |
| Truncations (other track) | charts keep 500 groups in label order `chart.rs:102`; `db_query_range` stops at 5,000 rows unflagged; search returns no total | other track |

---

## 3. Recommendations as concrete design decisions

### 3.1 Tiers and scope

- **R1. Tier 0 deterministic Rust always first** (rules, payee history, `nlp_dates`, BM25, parse/validate/eval, all
  arithmetic and money). **Tier 1** inline, short structured outputs. **Tier 2** agent, palette/selection actions shown
  as diffs and applied as one undo group (TT:522-529, TT:489-497).
- **R2. Closed output union `AiAction`** (DA:225-252), `#[serde(tag = "t", rename_all = "camelCase",
  deny_unknown_fields)]`: `SheetSetFormula`, `SheetFillFormula`, `SheetCopyValues`, `SheetSetInput{PromptLiteral}`,
  `SheetSort`, `SheetFormat`, `DbQuery`, `DbCreateView`, `DbAddFormulaProp`, `DbUpdateWhere{FilterDto, PropAssign[]}`,
  `FinCategorize`, `FinProposeRule`, `FinQuery`, `Answer{template, bindings}`, `Ask{question, options: 2-3}`,
  `Abstain{reason}`. **Absent by design:** set-cell-to-number, free-text numeric answers, any finance action creating
  or editing amounts (DA:254-257). Writes to derived/read-only/secret properties refused (`PropType::is_derived`,
  `is_read_only`).
- **R3. Tier 1 = enum choice and filter/formula skeletons only** (TT:699-701). No tier-1 summaries/rewrites; summaries
  become user-invoked, marked and source-linked (or extractive), or move to tier 2 (TT:742-746).
- **R4. Tier-1 base by measurement.** ~2-week bake-off: Qwen3.5-0.8B vs Granite-4.0-350M vs Granite-4.0-H-350M,
  LFM2.5-350M as reference only; four synthetic sets (prose FIM, filter, formula, category) (TT:537-541). Select by
  **prefill rate on the reference laptop** first (TT:693-696). Editor's default if close: Qwen3.5-0.8B (shared
  tokenizer, template, training pipeline with the Qwen3.5 agent base).
- **R5. Tier 1 on CPU/Metal by default** even with a dGPU (VRAM stays with the agent); a setting, measured (TT:235-237).
- **R6. Explicit escalation only:** if tier 1 abstains on a user-invoked request, offer "Ask the assistant" with the
  same context; never silently (TT:528-529).

### 3.2 Data-accuracy contract (DA §6 with fact-check repairs)

- **R7. Invariants** (DA:207-217): I1 no model-born numbers (allowed: engine result of a validated program; verbatim
  cited copy; literal from the user's request; whitelisted constant); I2 preview = apply (recompute on revision change);
  I3 one undo; I4 provenance; I5 ask or abstain; I6 no secrets in context; I7 cell text never supplies literals or
  instructions.
- **R8. Provenance** `{origin, program, sources, engineVersion, rev, asOf?}` **+ model id/hash, grammar hash, decoding
  params**; greedy decoding (temperature 0) for structured outputs (DA:559).
- **R9. Validation V0-V7** (DA:270-279): V0 per-request Lark grammar (llguidance) over live symbols, then strict serde;
  V1 `compile_strict` / `row::check` / `validate_strict`; V2 policy (volatile/external functions only when needed and
  labelled with as-of; no new circular refs; `MAX_BATCH` 1,000, ask above ~200 rows); V3 types, units, currency; **V4
  literal provenance**: literal in the user's request after locale normalisation, **or** a role-typed argument from new
  per-argument literal-role metadata (`MATCH` arg 3 ∈ {-1,0,1}, `VLOOKUP` arg 4 bool, `ROUND` arg 2 small int;
  DA-FC#21), **or** whitelist {0, 1, -1, 2, 7, 10, 12, 24, 52, 60, 100, 365, 1000}; else reject or ask "Where does
  0.0725 come from?" (justify via lint `hardcoded_constant`, DA:551); V5 sandbox eval **at the true target cell**,
  ~5M-op budget; V6 verification (R10); V7 agreement across k, ≤ 2 repair rounds, then `Abstain`.
- **R10. Verification is a gate** (DA:283-293; cells right ≠ task right, DA:558): **currency partition first**; then an
  independent ~200-line Decimal recompute for SUM/AVERAGE/COUNT(A)/MIN/MAX/SUMIF(S)/COUNTIF(S)/AVERAGEIF(S) and all DB
  aggregates (exact for counts and money; ≤ ½ last displayed unit otherwise; block + log as engine defect); range
  coverage (stops inside a block, skips last rows/columns, includes header/total) → warn + corrected range;
  skipped-cell counts; bounds (min ≤ avg ≤ max; \|sum\| ≤ Σ\|x\|; shares in [0,1]; growth > ±1000% flagged);
  reconciliation (subtotals = total; filter + complement = all; opening + Σ = closing); currency; new
  `#REF!/#DIV/0!/#N/A/#VALUE!/#NAME?`/circular; format vs column currency; `rev` concurrency. Flag results touching
  the 500-group or 5,000-row truncations (other track).
- **R11. Preview/apply/undo.** `PreviewResult{previewId, rev, cells: CellDiff[], rows: RowDiff[], dependents{count,
  sample}, newErrors, lintDelta, checks[], provenance}` (DA:298). Sheets: ghost values in place, precedents
  highlighted; apply `set_cells(…, undo_group = "AI: <label>")`, fail closed on `errors`. DB: one transaction,
  `PreBulk` per touched property (or per-row `DbRow` versions) + inverse patch on the action record (DA-FC#24).
  Finance: existing undo toast. Freeze clock and host cache for preview→apply, or exclude and label volatile cells
  (DA:560).
- **R12. Formula previews must be checkable:** highlight referenced ranges; deterministic explanation from the AST via
  `printer.rs`, never model text (TT:732-736).
- **R13. Answers carry no model digits:** no digit outside `{slot}`s; comparatives from engine slot helpers
  (`{cmp(a,b)}`). Marks: "computed" (hover: formula/query + sources), "From Sheet1!B14", "Tax rate (you said 20%)",
  FX with `RateInfo` as-of, "estimate" with method; model numeric text never (DA:256, DA:309-318).
- **R14. Extraction by pointing:** model emits **source spans** under a grammar; Rust parses (`parse_amount`,
  `parse_number`, `parse_money_text`, `Money::parse`, `nlp_dates`); reconcile (items = subtotal; subtotal + tax + tip =
  total; opening + Σ = closing) or write nothing; uncertain fields stay empty (TT:727-731; DA:320-328).
- **R15. No world-knowledge numbers** unless from a bundled, versioned, cited dataset (DA:431).
- **R16. k-sampling (3-5) only when an ambiguity detector fires**; disagreeing programs shown with engine results as
  one-tap choices (DA:119-120, DA:343). CPU cap k ≤ 3 (intel-distill-rl). Never quote SLM-SQL's ~24-sample scores as
  single-sample expectations (DA:550).

### 3.3 Inline surfaces

| Surface | Output | Gate | Accept |
|---|---|---|---|
| Select/status/tag value | option id or "none" | must exist; abstain under threshold | Enter/click, one undo |
| Transaction category (only if rules and `CategoryLearner` have no answer) | category id or abstain | exists; rules did not decide | one click; two identical re-categorisations still propose a rule (`rules.rs:534`) |
| Filter bar | `Filter` + `Sort` | grammar operators from `ops_for(class_of(kind))`; `validate_strict`; live row count from the real query | Enter → ordinary editable chips |
| Formula bar | formula text | parse → `compile_strict` → V4 → eval at target; range highlight; AST explanation | Enter inserts the **formula**, never values |
| Empty title | ≤ 15 words | length cap | Tab/Enter |
| Paste to fields | spans | R14 | confirm one row |
| Ghost text (deferred, O3) | ≤ 12 tokens, stop at word/sentence | not in code/secret fields; IME guard; abstain on low `n_probs` | not Tab by default; Tab only while visible + fallback → / End |

Sources: TT:471-487, TT:697-698, TT:718-724. Every suggestion shows provenance (rule / history / model).

- **R17. Output budgets.** On-Enter target 300-800 ms (TT:238-240). Decode alone for 30-120 tokens: 0.14-0.58 s at
  207.7 tok/s (350M, HX 370), 0.26-1.03 s at 116 (Qwen3-0.6B), 0.49-1.97 s at 60.8 (Qwen3-1.7B); 0.39-1.56 s for
  Qwen3-0.6B on the S25 proxy; 1.8-10 s for a 2B on T0 at 12-17 tok/s (Ed). **Editor's proposal (unmeasured):** a
  compact surface syntax (`amount > 500 and category = Groceries`) parsed by Rust into `Filter`, capped at ~40 output
  tokens, used identically in training.
- **R18. Loop guards:** non-thinking mode, hard token caps, repetition stops everywhere (TT:750-752).

### 3.4 Runtime and caching

- **R19.** Prompt order stable → semi-stable → volatile; snapshot state after the stable segment; per key restore and
  prefill only the tail, **24-32 tokens** on weak CPUs; SPM FIM (`--spm-infill`) so typing appends; debounce 30-60 ms;
  cancel on every key; keep a still-matching suggestion without a new call (TT:325-345, TT:693-696).
- **R20. Rust context assembler** (TT:446-461): budgets 512-1,536 tokens (ghost), 1-3K (filter/formula); candidates
  with priority, stability class, token cost; mandatory slots, then greedy per token with class caps; tokenised stable
  segments cached by `(page_id, rev)` / `(db_id, schema_rev)`; ≤ 2 ms target (E); drop `secret`; never log prompts.
  Sheets: structural summary (used range, header row, typed columns with 3-5 samples, named ranges, totals rows), no
  bulk raw data (DA:338-342). New: in-memory recent-actions ring buffer.
- **R21.** Grammars cached by `(workbook rev, schema rev)`; measure compile time for enum-heavy grammars (DA:334, :563).
- **R22. Adapters** (if used): plain LoRA → one slot/context per adapter (switching clears cache); or aLoRA so one page
  context serves all tasks (one aLoRA per request, likely higher rank); train with the grammar in the loop (TT:371-375,
  TT-FC#8, #14). Cross-track default is merged checkpoints (X1).
- **R23. Speculation optional:** free n-gram drafts for list/table repetition; MTP only after measurement; drafters
  gain least on prose (TT-FC#19).

### 3.5 Privacy and security

- **R24.** Vault lock flushes all AI state: KV/state snapshots, cached tokenised segments, sidecar memory (or restart)
  next to `cancel_all` (TT:710-713).
- **R25.** Disable `--cache-ram` and slot-save-to-disk; only a user-data-free system/task header may persist (TT:713-716).
- **R26.** Cell/row/import text is never a source of literals or actions (I7; test T6).
- **R27.** Telemetry local and opt-in; eval data synthetic (TT:515-516).

### 3.6 Evaluation and gates

- **R28. Z1 properties (proptest + cargo-fuzz)** (DA:357-366): T1 any mutated `AiAction` → typed rejection or all
  numbers have allowed origins; T2 preview = apply; T3 apply+undo byte-identical (`persist::to_json`) or
  version-identical; T4 no digits outside slots (incl. Unicode digits, spelled-out numbers, markdown/links); T5
  literal-set membership; T6 injection; T7 secrets; F1 fuzz raw bytes → decode → validate never panics/overruns.
- **R29. Z2 engines** (DA:370-377): golden TOML for every grammar-exposed function; Rust-vs-TS value parity **plus a
  recorded LibreOffice/Excel third oracle** (TS mirrors Rust and covers ~3/4; DA:565); DB `run()` vs naive reference
  or SQLite; Decimal exactness at `check_money` bounds; metamorphic tests; ≥ 20 randomised instances per gold program.
- **R30. Z3 intent set** (DA:381-397): from `templates.ts` and `src/backend/mock/seed/*`; gold programs plus gold
  `Ask`/`Abstain`; slices lookup, aggregate, conditional aggregate, date windows, multi-currency, multi-sheet, DB
  group-by, finance spend, fill, ambiguous; metrics test-suite accuracy, **wrong-and-silent**, Ask precision/recall,
  false-abstain, repair rounds, p50/p95.
- **R31. Gates (merged):** Z1/Z2 100% green; wrong-and-silent ≤ 0.5% on every numeric/money/filter/formula surface; Ask
  recall ≥ 80%; false-abstain ≤ 10%; tier-1 grammar validity 100% and execution accuracy ≥ 95%; idle CPU = 0; ghost
  p95 ≤ 150 ms if ever shipped (TT:503-513; DA:393-397). **Size ≥ 600 items per surface** for a zero-error 0.5% claim;
  949 with one error, 1,260 with two (Poisson 95%, Ed). Acceptance rate tracked, not a gate (critic track).
- **R32.** Verify on the real desktop app (`scripts/e2e`) incl. encrypted vaults (DA:398; CLAUDE.md override 6).

### 3.7 Engine work before AI writes data (post-1.0 cross-team requests)

1. `emp-sheets`: `compile_strict(src, at)` returning precedents and literals with role context (G1).
2. `emp-sheets`: per-argument literal-role metadata in the registry and `function-table.json` (DA-FC#21).
3. `emp-sheets`: `eval_formula_at(sheet, row, col, src)` (G2).
4. `emp-sheets`: non-mutating `preview(edits, budget)` — overlay map + scratch `CalcState`, or `to_json` copy (G3).
5. `emp-sheets`: `lint_rects(rects)` delta (G7).
6. `emp-store`: `validate_strict` — operand types, non-empty values, option ids, dates, properties, **Between bounds,
   non-string text operands, empty `Or`** (G4, DA-FC#18).
7. `emp-store`: Decimal money comparison (G5) and **currency-safe aggregates** (partition or refuse) (DA-FC#20).
8. `emp-store`: `RowValue` carries currency, or the Row dialect refuses money (DA-FC#19).
9. `emp-store`: `db_rows_preview(updates)` + inverse-patch apply under per-property `PreBulk` (G6).
10. All engine crates: `proptest` + `cargo-fuzz` (G8); value-level Rust/TS parity fixture.
11. Lark grammar exporter from `function_infos()`, `row_function_names()`, live schema.
12. New `emp-ai` crate: `AiAction`, V0-V7, preview orchestration, provenance (DA:432).

### 3.8 Rollout

1.0 ships no AI → §3.7 → bake-off → training on engine-verified synthetic programs (no label is a model-computed
number; DA:402-408) → ship by risk: categories/properties, filter, formula, titles, ghost text, extraction, agent
(TT:546-553).

---

## 4. Corrections and overclaims removed

**TT:** (1) "budget laptop 2-3x slower" → prefill 7-11x slower, decode barely changes; ranking flips (TT-FC#3).
(2) "fine-tuning closes most of the gap" at 0.35-0.8B → no evidence below 2B (TT-FC#11). (3) LFM licence "open
question" → effectively no licence for business users; "renaming allowed" overstated (TT-FC#4). (4) LFM2.5-350M
"strongest" → only on IFEval/BFCLv3; Qwen3.5-0.8B wins MMLU-Pro 37.42 vs 20.01; "313 tok/s" incomparable (TT-FC#5).
(5) Qwen3.5-0.8B embeddings 29% → ~33% of text weights; total includes vision tower (TT-FC#6). (6) `noul` is not
"no answer" (TT-FC#18). (7) serde is not a filter validator (TT-FC#15). (8) JetBrains model was GPT-2 on ONNX
Runtime (TT-FC#12). (9) DSpark prose gain 1.72x, not 2.54x (TT-FC#19). (10) JSONSchemaBench "+4%" is vendor-run and
does not generalise (TT-FC#10). (11) 1.0 brief lines off by one (TT-FC#15). (12) Omissions added: aLoRA one per
request; vault-lock flush; `--cache-ram`; Tab and IME; span extraction; AST explanations; summary risk; eval sizing;
default-off ghost text; NPUs; small MoE (TT:707-769).

**DA:** (13) TableBench 0.60 PoT generalisation → cherry-picked 2024 outlier; tuned TableLLM also fails PoT (DA-FC#1).
(14) SLM-SQL scores need ~24 decodes; "test" numbers not in paper (DA-FC#4). (15) SB2 "Embedded Hardcodes" as agent
failure → refuted (DA-FC#6). (16) "type errors dominate SheetCopilot" → unverifiable (DA-FC#9). (17) DB aggregates as
money truth → not currency-safe (DA-FC#20). (18) V4(b) `arg_kinds` → refuted (DA-FC#21). (19) TS engine as ready
independent oracle → arity-only, ~3/4 coverage, not independent (DA-FC#22). (20) Row money cite → `fmt_money`
display; real conversion in `cells.rs` drops currency (DA-FC#19). (21) G4 incomplete → three more silent cases
(DA-FC#18). (22) `PreBulk` "on the database" → per-property only (DA-FC#24). (23) XGrammar overhead is a GPU result
(DA-FC#13). (24) OmniSQL beats GPT-4o only in domain (DA-FC#3). (25) LFM tool/extract cards lack licence caveat and are
stale (DA-FC#12).

---

## 5. Contradictions

### 5.1 Within these files

1. **Filter gate:** TT body serde; TT-FC `filter::validate`; DA shows `validate` misses operand types and five
   match-all cases → `validate_strict`, grammar operators from the same `ops_for`.
2. **Extraction check:** TT body substring match; TT-FC spans + parsers (locale); DA spans + normalised match + Rust
   parse → R14.
3. **Extractor model:** DA names an "LFM2-350M-Extract-class" extractor; TT shows LFM is licence-blocked → Apache base
   tuned for span output.
4. **Summaries:** TT §13 puts them in tier 1; TT-FC says Rust cannot validate free text; DA forbids digits outside
   slots → no tier-1 summaries; any summary binds numbers to slots or quotes spans.
5. **Formula preview as proof:** TT body yes; TT-FC and DA no (wrong range previews a plausible number) → R10, R12.
6. **Metrics:** TT "≤ 0.5% accepted-wrong" + "≥ 95% execution accuracy"; DA "wrong-and-silent ≤ 0.5%", "Ask recall ≥
   80%", "false-abstain ≤ 10%" — different numerators → wrong-and-silent is the primary offline gate; accepted-then-
   undone is an online diagnostic.
7. **Eval size:** TT-FC ~600 per adapter × surface; DA ≥ 1,000 across ten slices (~100 per slice supports only ~3%
   per slice, Ed) → size per surface.
8. **Sampling:** DA's k = 3-5 cites SLM-SQL, which needs ~24 samples; single-sample sub-2B accuracy is unknown.
9. **GCD:** TT treats grammar as free validity; DA P2-caveat and TT-FC: it can distort and hurt maths → train on the
   exact format; unconstrained short plan only for the agent; A/B.
10. **Line drift:** `db_formula_check` `databases.rs:2519` → `:2533`; Row money `cells.rs:759-763` → `:771-774`;
    `set_cells` `ops.rs:672` (TT-FC) vs `:668` (DA, correct). Anchor by symbol.

### 5.2 With other tracks (sibling digests; not re-verified)

- **X1 Runtime adapters.** TT: tiny base + per-task LoRA/aLoRA. `intel-distill-rl`: one merged checkpoint per tier, no
  runtime LoRA, because a switch costs 11-22 s of prompt re-read on CPU. TT's per-adapter slots avoid re-reads but
  multiply state memory; aLoRA on hybrids is unverified. → O5.
- **X2 Inline size.** TT: separate 0.35-0.8B resident model, 350M for CPU ghost text. `intel-distill-rl`: agent weights
  in non-thinking mode "unless CPU latency forces a 0.8B sibling". `feas-models`: Qwen3.5-0.8B/MiniCPM5-1B only as
  router/draft reserves. `critic-hci`: owner plans one 1-2B model. → O4.
- **X3 Draft model.** TT: 0.8B can draft for 2B/4B. `feas-models` D13: no separate draft ("x0.41-0.46 on Qwen3.5"),
  MTP only if the head survives fine-tuning. Treat TT's idea as dropped.
- **X4 Ghost text.** TT ships it fifth with Tab; TT-FC: off by default. Both critic digests: defer prose; first release
  completes existing names deterministically; accept key not Tab by default. Budgets differ: TT p95 ≤ 150 ms vs
  `ambient-ux` ≤ 300 ms p50 / ≤ 600 ms p95 after a 300-500 ms pause.
- **X5 Weak-CPU basis.** TT-FC uses a phone (Qwen3-1.7B prefill 140 tok/s). `feas-runtime` T0 gives a 2B 31-63 tok/s
  from one i7-8550U snippet (2.2-4.5x slower). Under the latter, a 350M might prefill ~150-380 tok/s on T0, so a
  24-token tail costs ~60-160 ms before decode (Ed, crude). **Only a real T0 measurement decides tier-1 feasibility.**
- **X6 Residency.** TT: tier 1 stays loaded. `feas-runtime` D6: nothing loads at start; unload after 5 min idle; kill on
  lock; refuse below ~6 GB RAM. Reconcile: tier 1 loads on first use and obeys lock/idle rules (resident weights cost
  RAM, not CPU; ~0.5 GB on 8 GB laptops, TT:385).
- **X7 Prefix persistence.** `feas-runtime` persists a user-data-free static prefix; TT's stable prefix holds page
  title, outline and schema → memory-only, flushed on lock (R24-R25).
- **X8 Pure-Rust runtime.** DA-FC suggests a mistral.rs A/B; `feas-runtime` rejected it (crates.io 0.8.1 lags 0.10.0;
  git deps banned `deny.toml:70,72`) and chose `llama-cpp-2` 0.1.161 in `emp-infer`, which lacks `lfm3` and predates
  needed llama.cpp fixes.
- **X9 Agent size.** TT: 2B on 8 GB, 4B on 16 GB / 6 GB VRAM — matches `intel-distill-rl`; `feas-models` defaults to
  Qwen3.5-4B (4.66B, not 1-2B), which `feas-runtime` calls non-viable on T0 CPU (12-24 tok/s prefill).
- **X10 Gates.** DA ≤ 0.5% + Ask recall ≥ 80%; `critic-hci` ≤ 0.5% money / ≤ 2% elsewhere, "surfaced ≥ 90%"; TT treats
  acceptance rate as the main online metric, `critic-hci` makes it secondary (METR: users misjudge AI help).
- **X11 Ambition.** Intel tracks: 1-2B cannot beat 20B-class on raw intelligence, may beat a *prompted* 20B on in-app
  tasks; DA agrees in direction (OmniSQL in-domain only; frontier agents 34.89% on SB2). Safety comes from the contract,
  not raw model strength.
- **X12 Prior decision.** `critic-hci`: `docs/design/PROGRAMME-v3.md:592` records local AI "Killed unanimously".
- **X13 Truncations.** `feas-runtime` lists 500-group charts and 5,000-row `db_query_range` as future wrong AI numbers;
  DA's G1-G8 omit them → add (R10).

---

## 6. Risks and open questions

**Risks.** (1) Intent errors and automation bias: previews get rubber-stamped; mitigate with anomaly-first display,
explicit review above an impact threshold, read-back of inferred slots (DA:414-416). (2) The mixed-currency aggregate
bug gives wrong totals today and defeats the recompute check. (3) Over-strict validators → high abstention; track
false-abstain, prefer repair hints (DA:419). (4) f64 vs Decimal: same data can display differently across views; money
thresholds near cent boundaries or 10^15 misclassify (G5). (5) Engine bugs become AI bugs; differential tests cover
~3/4 of functions. (6) Tier-1 latency on T0 may be infeasible for keystroke text and borderline on Enter (X5). (7)
Hybrid caching: backspacing past 4 + n_ubatch tokens forces re-processing (TT-FC#9). (8) Prose FIM untrained on every
candidate (TT-FC#13). (9) Adapters must be retrained per base upgrade (TT:568). (10) GCD can lower small-model reasoning
(DA:417). (11) Injection via cells and imports (I7). (12) Spills make previews large; page and cap (DA:423). (13)
Volatile functions break preview = apply unless frozen (DA:560). (14) Resident models can keep GPU/NPU awake
(TT:760-764). (15) Locale ambiguity in literals ("1.234", "03/04"): normalise by vault region, ask when unsure
(DA:427). (16) Drift toward AI-centred design; everything dismissible and fully disableable (TT:571-572).

**Open questions.** (a) Real warm/cold latency of Qwen3.5-0.8B and Granite-4.0-(H-)350M on a 4-core AVX2 laptop and a
base M1/M2 (TT:578). (b) Which machine is the reference laptop (TT:581)? (c) aLoRA on DeltaNet/Mamba in PEFT and
llama.cpp (TT:579-580)? (d) llama.cpp `draft-mtp` support for Qwen3.5's MTP head, and whether it survives fine-tuning
(TT:780)? (e) Preview cost on 100k-cell workbooks, overlay vs copy (DA:433). (f) Grammar compile time (DA:563). (g)
Single-sample accuracy of a tuned ≤ 1B model on language-to-filter/formula (no source). (h) Which read-only answers may
skip preview (DA:437)? (i) TS engine's future as an oracle (DA:436). (j) Tier 1 on GPU by default (TT:582)? (k) One
0.8B for ghost and structured tasks, or a third 350M model (~0.23 GB) (TT:583-584)?

---

## 7. Decisions only the owner can make (recommended defaults)

| # | Decision | Recommended default | Basis |
|---|---|---|---|
| O1 | Mixed-currency aggregate bug (`agg.rs:289-325`) timing | Fix right after 1.0 (show "mixed currencies" instead of a sum); in 1.0 only if the owner accepts it into the final round as a non-AI correctness fix | DA-FC#20 |
| O2 | 1.0 groundwork for AI | **None**; all §3.7 work is post-1.0 | TT:535-536 |
| O3 | Prose ghost text | **Defer**; first AI release has deterministic name completion only; if prose ships later: opt-in, not Tab by default, p95 ≤ 150 ms | critic tracks; TT-FC |
| O4 | Separate inline model | **Bake-off decides.** One family (Qwen3.5): GPU/Apple machines use agent weights in non-thinking mode; CPU-only machines add a ~0.8B sibling only if it meets the on-Enter budget, else a 350M Apache model | X2, X5 |
| O5 | Runtime adapters vs merged checkpoints | **Merged checkpoint per tier** first; per-task adapters only if gates fail | X1, TT-FC#8 |
| O6 | LFM models | **Do not ship** without a signed commercial licence; benchmark only | TT-FC#4 |
| O7 | Reference hardware | 4-core AVX2 laptop with 8 GB dual-channel DDR4; base M1/M2 8 GB; RTX 4050 6 GB laptop — budget to buy or rent | TT:539; X5 |
| O8 | Release gates | R31 (≤ 0.5% wrong-and-silent everywhere numeric, Ask recall ≥ 80%, false-abstain ≤ 10%, Z1/Z2 100%, ≥ 600 items per surface) | TT, DA, critic |
| O9 | Product promise | "AI never makes up or miscalculates a number. Every number comes from your data and the same engine your formulas use, and you can see exactly how it was computed. When your request could mean two things, it asks." | DA:60-61 |
| O10 | User-typed constants | Lift into a labelled input cell by default | DA:263, DA:434 |
| O11 | World-knowledge numbers | Never, unless from a bundled, versioned, cited dataset | DA:431 |
| O12 | Decimal money comparison for all users | Yes, post-1.0, not only on the AI path | DA:435 |
| O13 | Where the guard lives | New `emp-ai` crate; strict primitives in each engine crate | DA:432 |
| O14 | Bulk-write thresholds | Ask above 200 rows; hard cap 1,000; explicit review when money moves | DA:274 |
| O15 | Telemetry | Local and opt-in only | TT:515-516 |
| O16 | Public eval sets | Local/CI comparison only; never redistribute adapted CC BY-SA copies | DA-FC#26 |
| O17 | Runtime | `llama-cpp-2` sidecar (other track); fund a newer crates.io release or approve a git-dependency exception; mistral.rs A/B only if a crates.io release suffices | X8 |
| O18 | Reversing "local AI killed" (`PROGRAMME-v3.md:592`) | Record the reversal explicitly before AI work starts | X12 |

**Memory.** One fact is from stored memory: 1.0 paused 2026-12-08 mid fix round 5, apps lane on Money currency work
(O1 timing).
