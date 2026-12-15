# Data accuracy: AI that never puts a wrong number in a sheet, database or finance view

Research dimension: **data-accuracy**. Scope: the on-device "Sakura" model family (a small model for native features plus a larger
agent model) working inside Ultranote's sheets, databases and Money views after 1.0. AI is out of scope for v1.0: SPEC lists it
under "Out of scope for v1.0 ... Other: AI" (`docs/SPEC.md:148`).

Everything below about the codebase comes from read-only inspection and is cited as `file:line`. Everything about papers,
benchmarks and products cites a URL. Items I could not verify in this session are marked **(unverified)**.

---

## 0. Summary

1. **"Never a wrong number" splits into two problems that need different tools.**
   - **Computation errors:** the intent was right but the arithmetic, lookup or format was wrong. These can be removed *by construction*: the model never produces a number, it produces a program, and the existing Rust engines compute every value.
   - **Intent errors:** the arithmetic is right but the question was wrong (wrong column, range or date window). These cannot be proven away. They can be made rare and visible through preview, independent checks, asking when the request is ambiguous, and abstaining.
2. **Small models are bad at table arithmetic and at writing programs, unless they are fine-tuned and constrained.**
   - On TableBench, untuned Qwen2-7B scores 0.60 overall with program-of-thought and 16.09 on numerical reasoning.
   - Even GPT-4-Turbo produces executable code only 78.67% of the time.
   - Specialised small models do work. FLAME, a 60M-parameter formula model, beats 175B Codex in 10 of 14 settings. SLM-SQL reaches 56.87% (0.5B) and 67.08% (1.5B) on BIRD dev. OmniSQL-7B beats GPT-4o on BIRD dev (63.9 vs 61.9).
3. **The codebase is already close to what this needs.** It has:
   - a deterministic Excel/Row/Metric engine with ~238 functions and golden tests;
   - exact `Decimal` money in DB aggregates and in `emp-finance`;
   - a typed DB `QuerySpec`;
   - a type-checked DB formula check with a 5-row preview;
   - recalc reports that list changed cells, a dependency graph and a linter;
   - undo groups, and version snapshots with a `PreBulk` reason.
4. **Eight concrete gaps must be closed before AI writes data** (section 5.3). The most important:
   - Excel `compile` accepts unknown functions and names and only fails at runtime with `#NAME?`.
   - `eval_formula` evaluates at cell (0,0).
   - There is no non-mutating preview or overlay for workbooks.
   - DB filter validation does not type-check operands. Incomplete conditions or conditions on deleted properties silently match every row.
   - Money filters and the Row dialect use `f64`.
5. **Proposed contract** (section 6):
   - The model may emit only a closed, typed `AiAction` set: formulas, fills, copies, typed queries, row patches built from expressions, categorisations, and answers with bound slots.
   - A grammar is generated per request from the live schema and function registry.
   - Rust validates in stages: strict symbols, policy, types, units and currency, and the *provenance of every numeric literal*.
   - Rust previews in a sandbox at the true cell position and verifies (an independent recompute, bounds, reconciliation, a range-coverage check).
   - Apply is one undo group plus a `PreBulk` version.
   - The UI shows only engine-computed values, each tagged with its provenance and its program.
6. **Test plan** (section 8): "zero wrong numbers" becomes three claims.
   - **Z1, provenance by construction:** property-tested and fuzzed.
   - **Z2, the engine computes correctly:** golden, differential (Rust vs the TS engine that already exists, and vs a naive Decimal reference), and metamorphic tests.
   - **Z3, the intent is right:** measured with test-suite execution accuracy on many random database instances. It gates releases, but it is never claimed as proven.

---

## 1. Framing: what "can't make any mistakes" can and cannot mean

| Error class | Example | Can it be eliminated? | Mechanism |
|---|---|---|---|
| E1 Arithmetic or lookup by the model | Model "adds up" a column in its head and writes 1,284.50 | **Yes, by construction** | The model never emits result numbers; the engine computes them |
| E2 Invented constants | Formula `=B2*0.0725` where 7.25% was never given | **Yes, by construction** | Literal-provenance check: every numeric literal must come from the user's text, a cell or a small whitelist |
| E3 Invalid program | Unknown function, wrong arity, bad ref, type mismatch, mixed currencies | **Yes** | Grammar-constrained decoding plus a strict Rust validator |
| E4 Engine bug | `SUMIFS` mis-handles a blank criterion | No, but it can be driven toward zero | Golden, differential, metamorphic and property tests; runtime independent recompute |
| E5 Wrong target or intent | Sums `Amount` instead of `Amount (USD)`, or stops the range at row 40 when the data runs to 52 | **No** | Preview and diff, range-coverage and reconciliation checks, asking on ambiguity, abstaining, citing source cells |
| E6 Display error | A currency-formatted number shows the wrong symbol or too few decimals | Yes | Format actions validated against column currency and precision |
| E7 Stale data | FX or quote from last week presented as today's | Yes (labelling) | As-of date and source shown (`RateInfo{rate, rate_date, source}`, `crates/emp-finance/src/fx.rs:35`) |

The product promise should be worded as: *"AI never makes up or miscalculates a number. Every number comes from your data and the
same engine your formulas use, and you can see exactly how it was computed. When your request could mean two things, it asks."*

---

## 2. Why LLMs get tables and arithmetic wrong

| Cause | Evidence | Consequence for the design |
|---|---|---|
| **Tokenisation of numbers.** BPE splits digits left-to-right in chunks that do not line up with place value. | Forcing right-to-left tokenisation with commas improves arithmetic, and the errors are stereotyped by tokenisation direction (Singh & Strouse, https://arxiv.org/abs/2402.14903). | Never let the model carry digits through a computation. |
| **Arithmetic by heuristics, not algorithms.** | LLMs solve arithmetic with a "bag of heuristics", neither robust algorithms nor memorisation (Nikankin et al., https://arxiv.org/abs/2410.21272). | Errors are input-dependent and cannot be predicted, so model-produced numbers cannot be "mostly right". |
| **Large numbers break chain-of-thought.** | PAL: +15% on GSM8K over PaLM-540B CoT and about +40% on GSM-HARD (large numbers) by offloading to an interpreter (https://arxiv.org/abs/2211.10435). PoT averages ~12% over CoT (https://arxiv.org/abs/2211.12588). | Offload all computation to the engine. |
| **Table serialisation sensitivity.** | Results vary with input format, content order and partition marks (Sui et al., https://arxiv.org/abs/2305.13062). | Build the model's table context deterministically and keep it stable. Give the model the schema and samples, not whole tables. |
| **Long-context position effects.** | U-shaped accuracy: information in the middle of long contexts is used worst (Liu et al., https://arxiv.org/abs/2307.03172). | Do not hand big sheets to the model to read off values. Let it write a lookup or query instead. |
| **Messy real spreadsheets.** | SpreadsheetLLM needed a dedicated encoder ("SheetCompressor", ~25x compression, 78.9% F1 on table detection, ~96% token-cost reduction) to make sheets legible to models (https://arxiv.org/abs/2407.09025). | Give the model a compact structural summary (header rows, typed columns, used range, named ranges, table regions) generated in Rust. |
| **Agents misjudge where to act.** | SpreadsheetBench 2's failure taxonomy: Task Misunderstanding, Insufficient Inspection, Wrong Target Selection, Turn Limit, Format/Output Error. It also flags "Embedded Hardcodes: constant numeric values are hardcoded into formulas instead of being referenced from input cells" (https://arxiv.org/abs/2606.29955). | Add a range-coverage check, the literal-provenance rule and a target preview. |
| **Programs that do not run.** | TableBench: even GPT-4-Turbo's PoT executable-code ratio is only 78.67% (https://arxiv.org/abs/2408.09174). SheetCopilot's errors were dominated by hallucinated actions and wrong parameters (https://arxiv.org/abs/2305.19308). | Use grammar-constrained decoding, strict validation and a bounded repair loop. |
| **The vendor's own warning.** | Microsoft's in-cell `COPILOT()` function documentation told users not to use it for tasks needing accuracy or reproducibility, to use native formulas instead, and warned that results can change over time. The support page lists the function's retirement (https://support.microsoft.com/en-us/Excel/functions/copilot-function; press coverage: https://www.pcgamer.com/software/ai/microsoft-launches-copilot-ai-function-in-excel-but-warns-not-to-use-it-in-any-task-requiring-accuracy-or-reproducibility). | A model-as-cell-function design is the wrong one for us. Have the model *write native formulas*. |

---

## 3. Benchmarks, including small models

| Benchmark (source) | What it measures | Headline | Small or open model results | Lesson for us |
|---|---|---|---|---|
| **TableBench** (https://arxiv.org/abs/2408.09174) | 886 table-QA items: fact checking, numerical reasoning, data analysis, visualisation | Human 85.91. GPT-4-Turbo 51.32 (TCoT), 45.69 (PoT). GPT-4o 50.39 / 42.92 | Qwen2-7B: overall 22.77 TCoT / **0.60 PoT**, numerical reasoning 16.09 TCoT. Llama3-8B 25.71 / 14.43. Deepseek-Coder-7B PoT 28.89. Fine-tuned TableLLM-Qwen2-7B 38.32 TCoT | Untuned 7B models cannot reliably write executable table programs. Fine-tuning helps but is not enough. Constrain and validate. |
| **SpreadsheetBench** (https://arxiv.org/abs/2406.14991) | 912 real forum instructions, 2,729 test cases, judged online-judge style (soft and hard restriction) | At publication: Copilot in Excel ~20%, GPT-4o ~17%; lower under hard restriction | n/a | Real layouts are much harder than clean tables. Later leaderboard claims (59.25% Shortcut.ai, https://shortcut.ai/blog/posts/spreadsheetbench; 92.5% by another vendor, https://gptforwork.com/blog/gpt-for-excel-on-spreadsheetbench) are **vendor claims, inconsistent, unverified**. |
| **SpreadsheetBench 2** (https://arxiv.org/abs/2606.29955) | 321 business workflow tasks; on average 11.8 sheets and 593.5 cell edits per task; generation, debugging, visualisation | Best: Claude Opus 4.6 at 34.89%. Debugging as low as 12.00%. 6 of 8 models below 25% | Open-source models trail closed ones | Even frontier agents fail most multi-sheet workflows. Preview and verification are mandatory. |
| **SheetCopilot** (https://arxiv.org/abs/2305.19308) | 221 tasks through a typed atomic-action API | 87.3% executable, 44.3% fully correct (single generation) | n/a | A typed action set plus validation and feedback beats free-form code. |
| **Multi-agent multi-format** (https://arxiv.org/abs/2604.12282) | SpreadsheetBench | 38.16% with GPT-OSS-120B | 120B open-weight | Even large open models stay below 40% on real spreadsheets. |
| **InstructExcel** (https://arxiv.org/abs/2310.14495) | NL to OfficeScripts | Hard even for GPT-4 | A fine-tuned T5 is competitive on automated metrics | A small fine-tuned model is viable for spreadsheet DSLs. |
| **FLAME** (https://arxiv.org/abs/2301.13779) | Excel formula repair and completion | Beats Codex-Davinci (175B), Cushman (12B) and CodeT5 (220M) in 10 of 14 settings | **60M parameters**, trained only on formulas | A tiny formula-specialised model is realistic for in-cell completion and repair. |
| **TableEval** (https://arxiv.org/abs/2506.03949) | 19 models, 7B–671B | n/a | A fine-tuned Qwen2.5-7B is comparable to GPT-4o-mini | Domain fine-tuning closes much of the gap. |
| **WikiTQ** via Chain-of-Table (https://arxiv.org/abs/2401.04398) | Table QA | State of the art on WikiTQ, TabFact and FeTaQA across LLMs | n/a | Table operations as explicit program steps beat free reasoning. |
| **BIRD / Spider**, OmniSQL (https://arxiv.org/abs/2503.02240) | Text-to-SQL | GPT-4o BIRD dev 61.9 greedy / 64.0 majority vote | **OmniSQL-7B 63.9 / 66.1** on BIRD dev; Spider test 87.9; base Qwen2.5-Coder-7B 50.9 | Synthetic, execution-checked training data (SynSQL-2.5M) lets a 7B model beat GPT-4o at query writing. |
| **SLM-SQL** (https://arxiv.org/abs/2507.22478) | BIRD | n/a | **0.5B: 56.87% dev / 61.82% test. 1.5B: 67.08% dev / 70.49% test** | Sub-2B models can write structured queries well after SFT plus RL. |
| **Arctic-Text2SQL-R1** (https://arxiv.org/abs/2505.20315) | BIRD | 32B: 71.83% test | The 7B matches ExCoT-70B | A simple execution-based RL reward works. |
| **Spider 2.0** (https://arxiv.org/abs/2411.07763) | Enterprise multi-step SQL workflows | Best agent (o1-preview) 21.3%, vs 91.2% on Spider 1.0 and 73.0% on BIRD | OmniSQL-7B 10.4 on Spider2.0-SQLite (GPT-4o 14.8, from the OmniSQL paper) | Complex multi-step data work is far from solved. Keep the agent's data actions small and each one verified. |
| **FinQA** (https://arxiv.org/abs/2109.00122) | Financial numerical reasoning over reports | Best model ~61.24% vs human experts 91.16% | n/a | Finance answers should be programs over data, never generated text. |

**Bottom line:** a 1–2B model can be a good *program writer* for a narrow, well-typed DSL once fine-tuned with execution feedback. It
is not a reliable *calculator* or *table reader*. Design around writing programs.

**Model-card notes (Hugging Face):**
- LFM2-1.2B-Tool is positioned for "concise and precise tool calling" (https://huggingface.co/LiquidAI/LFM2-1.2B-Tool).
- LFM2-350M-Extract does structured JSON extraction (https://huggingface.co/LiquidAI/LFM2-350M-Extract).
- The LFM2.5-1.2B-Instruct card says it is not recommended for knowledge-intensive tasks and programming (https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct). Formula and query writing *is* programming, so off-the-shelf use for that is risky without fine-tuning.
- The licence is "lfm1.0" (other).

---

## 4. Patterns that reliably prevent wrong numbers (ranked by value for us)

| # | Pattern | Evidence | How it applies here |
|---|---|---|---|
| P1 | **The model writes a program and the engine computes** (PoT/PAL) | PoT ~+12% over CoT (https://arxiv.org/abs/2211.12588). PAL +15% on GSM8K, ~+40% on GSM-HARD (https://arxiv.org/abs/2211.10435). FinQA uses a program DSL (https://arxiv.org/abs/2109.00122) | Programs are Excel formulas, Row-dialect expressions, `QuerySpec` JSON or finance queries. Results come only from `emp-sheets`, `emp-store` or `emp-finance`. |
| P2 | **Grammar-constrained decoding (GCD)** from a grammar built per request | PICARD (https://arxiv.org/abs/2109.05093). Input-dependent grammars (https://arxiv.org/abs/2305.13971). XGrammar is up to 100x faster than prior CFG engines with near-zero overhead (https://arxiv.org/abs/2411.15100). llguidance is a Rust Lark-grammar engine merged into llama.cpp (https://github.com/guidance-ai/llguidance; llama.cpp `docs/llguidance.md`) | The grammar enumerates only existing sheet names, named ranges, property IDs and select-option IDs, plus registry function names and arities. It is Rust-native, which fits the stack. |
| P2-caveat | GCD can hurt quality | Grammar-Aligned Decoding: GCD distorts the model's distribution (https://arxiv.org/abs/2405.21047). "Let Me Speak Freely?": strict format restrictions degrade reasoning (https://arxiv.org/abs/2408.02442) | Fine-tune on the exact output format so the constraint rarely bites. Allow a short unconstrained plan before the constrained emission when the agent model is used. A/B test both. |
| P3 | **Execution-guided decoding and repair** | EG decoding: 83.8% on WikiSQL, +1–6% across models (https://arxiv.org/abs/1807.03100). LEVER: verifiers that see execution results (https://arxiv.org/abs/2302.08468). SheetCopilot's validation and feedback loop (https://arxiv.org/abs/2305.19308). SheetBrain's validation module re-executes (https://arxiv.org/abs/2510.19247) | Candidates that error, return `#NAME?`/`#REF!`/`#DIV/0!`, return empty results or fail checks are dropped or repaired, with at most 2 repair rounds. |
| P4 | **Self-consistency over execution results** | Self-consistency (https://arxiv.org/abs/2203.11171). OmniSQL majority vote raises BIRD dev from 63.9 to 66.1 (https://arxiv.org/abs/2503.02240). MBR-exec (https://arxiv.org/abs/2204.11454) **(unverified in this session)** | Sample k = 3–5 programs. If their *results* agree, show the result with high confidence. If they disagree, treat the request as ambiguous and ask. |
| P5 | **Ask or abstain on ambiguity** | AmbiQT: 3,000+ questions each with two plausible SQL readings; systems rarely produce both (https://arxiv.org/abs/2310.13659). AMBROSIA (NeurIPS 2024 D&B, https://arxiv.org/abs/2406.19073). Abstention survey (https://arxiv.org/abs/2407.18418) | Show both readings *with their engine-computed results* as one-tap choices. No chat thread. |
| P6 | **Schema, type, unit and currency validation** | Type errors are the dominant class of SheetCopilot failure (https://arxiv.org/abs/2305.19308). Synchromesh's constrained semantic decoding (https://arxiv.org/abs/2201.11227) **(unverified)** | Reuse `typecheck::infer` (Row dialect), `cells::validate`, `Money::checked_add` (currency mismatch is an error). Add the strict checks listed in section 5.3. |
| P7 | **Dry-run preview plus diff** | SheetCopilot and SheetAgent evaluate intermediate states (https://arxiv.org/abs/2403.03636). Human review is standard for agentic edits | Ghost values in target cells, a list of changed cells and rows, the count of dependents, and new errors or lint findings. |
| P8 | **Consistency checks** (independent recompute, bounds, reconciliation) | Test-suite accuracy: checking programs on *many* database instances avoids lucky matches. Plain exact-set-match had a 2.5% average false-negative rate, 8.1% at worst (https://arxiv.org/abs/2010.02840) | At runtime: a second code path recomputes aggregates in `Decimal`. Partitions and subtotals must reconcile. In tests: run on many random instances. |
| P9 | **Cite source cells and rows** | Standard grounding practice. `precedents()` already exists (`crates/emp-sheets/src/workbook/mod.rs:389`) | Hovering an AI number highlights its precedents and rows, and shows the formula or query. |

---

## 5. Codebase inventory (read-only, file:line)

### 5.1 Sheets engine (`crates/emp-sheets`)

| Area | Finding | Cite |
|---|---|---|
| Dialects | `pub enum Dialect { Excel, Row, Metric }`. One Pratt parser for all three. `parse(src, dialect)` uses `catch_unwind` and enforces `MAX_FORMULA_LEN` | `src/parser.rs:16`, `src/parser.rs:46` |
| Limits | `MAX_FORMULA_LEN = 8_192`; `MAX_OPS_PER_RECALC = 50_000_000`; `UNDO_GROUPS = 200`; `REJECTED_FUNCTIONS` (WEBSERVICE, FILTERXML, RTD, CALL, REGISTER.ID, DDE, EXEC) | `src/limits.rs:12`, `:20`, `:38`, `:45` |
| Values | `pub enum Value` with `Number(f64)` (Excel semantics). `round_sig15` for display parity | `src/value.rs:243`, `:250`, `:525` |
| Function registry | `lookup_function(name)` (GOOGLEFINANCE maps to STOCK). `function_infos()` feeds IPC `FunctionInfo`. Test `registry_is_complete` (>230 functions; ~238 specs across math, stats, logic, lookup, dynamic, text, date, finance, info, ext) | `src/functions/mod.rs:208`, `:214`, `:299`, `:362` |
| Compile | `Workbook::compile(src)` parses, binds and checks arity. **Unknown functions and names are not compile errors.** At runtime `call()` returns `#NAME?` when `lookup_function` fails | `src/workbook/mod.rs:326`; `src/eval.rs:770-772` |
| Scalar eval without storing | `Workbook::eval_formula(sheet, src)` evaluates **at row 0, col 0** (`EvalCtx::new(&grid, …, sid, 0, 0)`). Exposed as Tauri `sheet_eval`: `EvalReq` returns `{display, value, error?}` | `src/workbook/mod.rs:542`, `:550`, `:556`; `src-tauri/src/commands/sheet.rs:1270`, `:1280` |
| Workbook | `pub struct Workbook` is not `Clone`. There is no overlay or sandbox type | `src/workbook/mod.rs:177` |
| Precedents | `precedents()` collects the static precedent cells and ranges of a formula, which gives source citation | `src/workbook/mod.rs:389` |
| Edits and undo | `transact` applies invertible `Op`s, rolls back on error and pushes the inverse `UndoGroup`. `set_cells(sheet, edits, undo_group)` reports bad formulas in `errors` and skips them. `EditOutcome{report, changed_sheets, errors, rev}`. `undo()`/`redo()` | `src/workbook/ops.rs:155`, `:223`, `:509`, `:592`, `:599`, `:668`; Tauri `sheet_set_cells` `sheet.rs:361`, `sheet_undo` `sheet.rs:1245` |
| Recalc report | `RecalcReport{changed, dirty_rects, paused, fetch, circular, evaluated}` gives the set of changed cells, which a diff can use | `src/workbook/recalc.rs:21` |
| Dependents | `dependents_of(k)` and `dependents_of_rect(sheet, rect)` give the blast radius of an edit | `src/workbook/deps.rs:359`, `:390` |
| Persistence | `to_file/to_json/from_json/from_file` allow a serialise-and-copy sandbox | `src/workbook/persist.rs:117-196` |
| Lint | `lint()` returns `LintFinding{id, sheet_id, rect, rule, message, fix}`. Rules include `ref_error`, `circular`, `hardcoded_constant`, `inconsistent_formula`, `number_as_text`, `merged_in_data`, `unused_name`, `volatile_heavy`. Tauri `sheet_lint` | `src/workbook/tools.rs:86`, `:751`, `:898`, `:911`; `sheet.rs:1310` |
| Range helpers | `fill` (`:237`), `sort_range` (`:390`), `rect_values` (`:741`) | `src/workbook/tools.rs` |
| Row dialect | `row::compile`; `row::check(src, props) -> RowCheck{ok, type, error{message, from, to}}` is a **static type check**. `to_storage`/`to_display` rewrite `prop("Name")` to and from `prop("#id")` | `src/dialect/row.rs:125`, `:178`, `:244`, `:258` |
| Row type checker | `infer` rejects "Unknown name", "Unknown function" and "Unknown property". `row_function_names()` | `src/dialect/typecheck.rs:188`, `:264`, `:316`, `:157` |
| Row money display | `fmt_money(x: f64, currency)` | `src/dialect/eval.rs:1304` |
| Tests | 11 golden TOML files (~600 `[[...]]` entries in total: math 109, text 74, lookup 72, stats 70, date 66, …). `tests/arity.rs` writes `tests/fixtures/function-table.json`, which **the TypeScript engine's test also reads**, so the two engines already share an arity contract | `crates/emp-sheets/tests/functions/*.toml`; `tests/arity.rs:2`, `:45`; `src/features/sheets/engine/engine.test.ts:215` |
| Second engine | A full TypeScript formula engine (parser, `Calc`, `FUNCTIONS` map) powers the browser mock. It is a ready **differential-testing oracle** | `src/features/sheets/engine/functions.ts:67`; `calc.ts`; used by `src/backend/mock/commands/sheet.ts:40-46` |

### 5.2 Databases (`crates/emp-store`) and finance (`crates/emp-finance`)

| Area | Finding | Cite |
|---|---|---|
| Query pipeline | `QuerySpec` (filter, sorts, group_by, search, aggs). `run()` pipeline: filter → search → sort → group → aggregate → window | `src/query/engine.rs:19`, `:45` |
| Model | `CellValue` with `Money { v: Option<String>, cur: String }` (string decimal plus currency). `Filter` is untagged And/Or/Cond. `AggFn` | `src/query/model.rs:149`, `:152`, `:915`, `:1019` |
| Filter validation | `validate(f, props)` checks depth (`MAX_FILTER_DEPTH = 3`), size (`MAX_CONDITIONS = 100`), unknown property and operator vs class. **It does not check operand types** | `src/query/filter.rs:15`, `:17`, `:155` |
| Filter matching (silent cases) | "A rule still being written (no value yet) filters nothing out": `incomplete` returns true for a missing or empty value. "Conditions on deleted properties are ignored": returns true. For numbers, an unparseable operand makes the condition false (or `!empty` for `Neq`) | `src/query/filter.rs:207-209`, `:219-220`, `:237`, `:351-352` |
| Money in filters | `num_operand` turns operands, money included, into `f64` | `src/query/filter.rs:277` |
| Money aggregates | "Money sums are exact (`Decimal`)". Test `money_sums_are_exact` | `src/query/agg.rs:2`, `:377` |
| Cell write validation | `MONEY_MAX_SCALE = 8`. `check_money` requires a finite decimal with scale ≤ 8 and \|x\| < 10^15. `validate(p, v)` checks every write by property type | `src/query/cells.rs:19`, `:248`, `:284` |
| Row updates | `db_rows_update` takes at most `MAX_BATCH = 1_000` rows. `db_query`. **No row-level undo API in Rust**; the frontend uses `undoable({do, undo})` | `src/repo/rows.rs:50`, `:1450`, `:2081`; `src/features/databases/RowPage.tsx:86` |
| Formula check with preview | `db_formula_check(database_id, expression)` type-checks, then evaluates on a temporary property for preview rows. **This is an existing dry-run pattern** | `src/repo/databases.rs:2519` |
| Bulk safety | Type conversions write a `pre_bulk` schema version first, then convert every row in one transaction | `src/repo/databases.rs:3`, `:2101` |
| Versions | `VersionTargetKind`, `VersionReason::PreBulk`. `MAX_VERSIONS_PER_TARGET = 500`. `version_create` | `src/model/version.rs:12`, `:50`, `:55`; `src/repo/versions.rs:26`, `:216` |
| Secrets | Secret cells are "Excluded from search, export, previews and AI" | `docs/SPEC.md:1398` |
| Money type | `Money{amount: Decimal, currency}`; `MAX_SCALE = 8`; `amount_bound()`. `checked_add`/`checked_sub` error on currency mismatch. `minor_units` rounds half-even. `sum`, `median` | `crates/emp-finance/src/money.rs:15`, `:18`, `:182`, `:212`, `:221`, `:240`, `:284`, `:289` |
| FX | `RateInfo` provenance; `convert(m, to, date, rates)`. Never fetches | `crates/emp-finance/src/fx.rs:35`, `:114` |
| Finance undo (frontend) | Delete has undo that "restores every row it removed" | `src/features/finance/MoneyHQ/ledger.ts:283-286` |
| Property tests | `proptest` is a dev-dependency only in `emp-crypto` | `crates/emp-crypto/Cargo.toml:40` |

### 5.3 Gaps the AI path must close (requests for whoever owns these crates post-1.0)

| Gap | Risk if AI used today | Fix (AI path only, the UI keeps its current behaviour) |
|---|---|---|
| **G1** Excel `compile` accepts unknown functions, names and sheets (`mod.rs:326`; `eval.rs:770-772`) | AI writes `=SUMX(B:B)` and gets `#NAME?` in the grid | `compile_strict`: reject any `Call` where `lookup_function` is None, any unbound `Name`, any `SheetRef::Named` that does not resolve |
| **G2** `eval_formula` evaluates at (0,0) (`mod.rs:550`, `:556`) | Preview differs from the applied result for `ROW()`, `COLUMN()`, implicit intersection or relative structured refs | `eval_formula_at(sheet, row, col, src)` |
| **G3** No non-mutating preview (`Workbook` is not `Clone`, `mod.rs:177`) | Preview would have to mutate live state and emit events | An overlay evaluator (cell-override map plus dependent recompute in a scratch `CalcState`). Alternative for big multi-step plans: a `persist::to_json`/`from_json` copy off-thread |
| **G4** Filter validation does not type-check operands; incomplete or deleted-prop conditions match all rows (`filter.rs:155`, `:207-209`, `:219-220`) | AI filter `{prop: amount, op: gt, value: "abc"}` or `{value: ""}` silently returns everything or nothing, so the totals are wrong | `validate_strict`: operand type per class, non-empty values, option IDs exist, dates parse, properties exist |
| **G5** Money compared as `f64` in filters (`filter.rs:277`) and the Row dialect (`dialect/eval.rs:1304`); sheets are `f64` by design (`value.rs:250`) | Threshold comparisons at cent boundaries, and amounts near the 10^15 / 8-decimal bound (more digits than f64's ~15–17 significant), can misclassify | Decimal comparison for money operands, at least in the strict path. Run the AI money verification recompute in Decimal |
| **G6** No Rust row-level undo for DB edits (frontend-only `undoable`, `RowPage.tsx:86`) | An AI bulk edit cannot be atomically undone from the backend | `PreBulk` version on the database plus an inverse patch recorded with the AI action. Apply in one transaction |
| **G7** `lint()` is whole-workbook (`tools.rs:751`) | Slow for per-action checks | A lint *delta* for the rects touched by the action (new `hardcoded_constant`, `ref_error`, `inconsistent_formula`, `number_as_text`) |
| **G8** No property-based tests in `emp-sheets`/`emp-store` (`emp-crypto/Cargo.toml:40` only) | The zero-wrong-number claims would rest on examples only | Add `proptest` (and `cargo-fuzz` targets) to those crates |

**Already in place:**
- `db_formula_check` type check plus preview (`databases.rs:2519`);
- the Row-dialect static type check (`row.rs:178`);
- `RecalcReport.changed` (`recalc.rs:21`);
- `dependents_of_rect` (`deps.rs:390`);
- `precedents` (`mod.rs:389`);
- the registry for grammar generation (`functions/mod.rs:299`, `typecheck.rs:157`);
- exact Decimal money aggregates (`agg.rs:2`);
- currency-safe `Money` arithmetic (`money.rs:212`);
- `PreBulk` versions (`version.rs:55`);
- evaluation budgets (`limits.rs:20`);
- the shared Rust/TS function table (`arity.rs:45`).

---

## 6. The contract (proposal)

### 6.1 Invariants (non-negotiable)

- **I1 No model-born numbers.** No number shown or written as an AI result may originate from model tokens. Allowed origins:
  - (a) an engine evaluation of a validated program over user data;
  - (b) a verbatim copy of a source cell or row value (cited);
  - (c) a literal the user typed in this request, verified to appear in the user's text;
  - (d) a whitelisted structural constant (section 6.3, V4).
- **I2 Preview equals apply.** The values in the preview are exactly the values written on apply. If the workbook or database revision changed in between, the preview is recomputed.
- **I3 One undo.** Every AI write is a single undo group (sheets) or a single transaction plus `PreBulk` version (databases), and it is reversible.
- **I4 Provenance everywhere.** Every AI-touched value carries `{origin, program, sources, engineVersion, rev, asOf?}`.
- **I5 Ask or abstain.** If there is no validated program, or validated programs disagree, nothing is written and no number is shown. The user gets choices or a plain "couldn't do this reliably".
- **I6 Secrets never enter context** (`docs/SPEC.md:1398`).
- **I7 Cell text cannot inject numbers or actions.** Text inside the user's data is context, never a source of literals (I1c counts only the user's request text) and never of new instructions.

### 6.2 What the model may output (closed action set)

The model's *only* output is one JSON object that matches this tagged union. Proposed Rust DTOs follow, with
`#[serde(tag = "t", rename_all = "camelCase", deny_unknown_fields)]` to match house style for SPEC §11 types. These are proposals,
not existing code.

```rust
pub enum AiAction {
    // ---- Sheets (Excel dialect) ----
    SheetSetFormula   { sheet_id: u32, cell: String /* "D14" */, formula: String /* "=SUMIFS(...)" */ },
    SheetFillFormula  { sheet_id: u32, anchor: String, range: String /* "D2:D52" */, formula: String },
    SheetCopyValues   { from: RangeRef, to: RangeRef },              // values copied by the engine, never retyped
    SheetSetInput     { sheet_id: u32, cell: String, label_cell: Option<String>, literal: PromptLiteral },
    SheetSort         { sheet_id: u32, range: String, keys: Vec<SortKey> },
    SheetFormat       { sheet_id: u32, range: String, number_format: NumberFormatSpec },
    // ---- Databases ----
    DbQuery           { database_id: String, spec: QuerySpecDto },   // read-only answer or view
    DbCreateView      { database_id: String, name: String, spec: QuerySpecDto },
    DbAddFormulaProp  { database_id: String, name: String, expression: String /* Row dialect, display form */ },
    DbUpdateWhere     { database_id: String, filter: FilterDto, set: Vec<PropAssign> },
    // ---- Finance ----
    FinCategorize     { txn_ids: Vec<String>, category_id: String },
    FinProposeRule    { matcher: RuleMatcher /* payee pattern, account, optional amount range from PromptLiteral */, category_id: String },
    FinQuery          { spec: FinanceQuery /* metric, categories, accounts, date window, currency */ },
    // ---- Answers and control ----
    Answer            { template: String /* text with {slot} markers, no digits */, bindings: Vec<Binding> },
    Ask               { question: String, options: Vec<AiAction> /* 2–3 candidate programs */ },
    Abstain           { reason: AbstainReason },
}
pub struct PromptLiteral { text: String /* copied verbatim from the user's request */, kind: LiteralKind /* number|percent|money|date */ }
pub enum ValueExpr { CopyFrom { prop_id: String }, OptionId(String), Prompt(PromptLiteral), Row { expression: String }, Clear }
pub struct PropAssign { prop_id: String, value: ValueExpr }
pub struct Binding { slot: String, source: BindingSource /* ActionResult{index, path} | Cell{sheet,row,col} | Row{db,row,prop} */, fmt: SlotFormat }
```

What is deliberately **missing**:
- There is no "set cell to number" action. Numbers enter only through `SheetSetInput` with a `PromptLiteral`, which Rust parses and checks against the user's text.
- There is no free-text numeric answer. `Answer.template` may not contain digits outside `{slot}`s. Comparative words ("more", "less", "up", "down") come from engine-evaluated slot helpers such as `{cmp(a,b)}`, not from the model.
- There is no finance action that creates or edits amounts. Amounts come only from deterministic importers and the user. Receipt or statement extraction by a model is a separate pipeline (section 6.7).

Per surface:

| Surface | Model may output | Model may not output |
|---|---|---|
| Sheets | Excel formulas (registry functions only), fills, copy-values, sorts, number formats, user-given inputs (lifted into a labelled input cell by default to avoid embedded hardcodes) | Literal results, constants not in the prompt, volatile or external functions unless the request needs them (`TODAY()` for "this month" is allowed and labelled), `REJECTED_FUNCTIONS` |
| Databases | `QuerySpec` with property IDs, Row-dialect formula properties, `UpdateWhere` with `ValueExpr` | Raw values for numeric, money or date properties not traceable to the prompt; writes to derived or read-only types (`PropType::is_derived`/`is_read_only`, `query/model.rs:221`); secret properties |
| Finance | Categorisations, rule proposals, `FinanceQuery` (computed by `emp-finance` in `Decimal`) | Amounts, balances, tax figures, FX rates |
| Inline answers (Home, palette, doc blocks) | `Answer` templates bound to action results | Any digit outside bound slots |

### 6.3 How Rust validates (stages V0–V7)

| Stage | Check | Built on |
|---|---|---|
| V0 Decode | Constrained decoding with a per-request Lark grammar (llguidance) whose terminals are the live symbol sets. Then a strict `serde` decode (`deny_unknown_fields`) of the output anyway | llguidance; `function_infos()` (`functions/mod.rs:299`), `row_function_names()` (`typecheck.rs:157`), sheet names, named ranges, property IDs, select-option IDs |
| V1 Symbols | Excel: `compile_strict` (G1), so every function exists, arity is OK, names bind and sheets exist. Row: `row::check` (`row.rs:178`) rejects unknown names, functions and properties (`typecheck.rs:188`, `:264`, `:316`). DB: `validate_strict` (G4) | Existing parser and typecheck; new strict wrappers |
| V2 Policy | No `REJECTED_FUNCTIONS` (`limits.rs:45`). Volatile or external functions (STOCK/FX/CRYPTO read only the host cache) allowed only when the request needs them, and then labelled with as-of. Formula length cap. No new circular references. Bulk caps (`MAX_BATCH = 1_000`, `rows.rs:50`; ask above a lower threshold such as 200 rows) | `limits.rs`, deps graph |
| V3 Types, units, currency | Row dialect: the inferred `Ty` must match the target property type. Excel: infer column kinds over the referenced ranges (number, money with currency from the number format, date, text); reject sums over text-dominant ranges and arithmetic mixing money of different currencies (no explicit FX) or dates with money. DB: operand type per filter class; money operands carry the currency of the property | `typecheck::infer`; `cells::validate` (`cells.rs:284`); `Money::checked_add` (`money.rs:212`) |
| V4 Literal provenance | Every numeric literal in a formula, filter or `ValueExpr` must be one of: (a) in the user's request text after normalisation (thousands separators, currency symbols, `20%` = `0.2`, locale decimal comma); (b) a flag or index argument by registry `arg_kinds` (for example `MATCH(…,0)`, `VLOOKUP(…,FALSE)`, `ROUND(x,2)` digits); (c) a structural whitelist {0, 1, -1, 2, 7, 10, 12, 24, 52, 60, 100, 365, 1000}. Anything else is rejected, or the user is asked "Where does 0.0725 come from?" | Parser AST walk over `Expr::Number`; `FnSpec.arg_kinds` |
| V5 Sandbox evaluation | Evaluate in an overlay (G3) **at the true target position** (G2) under a reduced budget (for example 5M ops; `RecalcReport.paused` signals overrun). Collect new values, `changed`, `dependents_of_rect`, spills, new error values and the lint delta (G7) | `recalc.rs:21`, `deps.rs:390`, `tools.rs:751` |
| V6 Verification | See section 6.4 | `rect_values` (`tools.rs:741`), `emp-finance::money::sum` (`money.rs:284`) |
| V7 Agreement | When k > 1 candidates were sampled: if their results are equal (exact for counts and money, display precision otherwise), accept. If they differ, emit `Ask` with the top 2–3 distinct programs and their results. If none validates after 2 repair rounds, `Abstain` | Self-consistency (P4) |

### 6.4 Verification checks (run on every preview)

| Check | Rule | Action on failure |
|---|---|---|
| Independent recompute | For aggregate formulas (SUM, AVERAGE, COUNT/COUNTA, MIN/MAX, SUMIF(S), COUNTIF(S), AVERAGEIF(S)) and all DB aggregates: recompute through a separate ~200-line reference (`rect_values` + Decimal fold, or a naive full-scan filter for databases). Must equal the engine result (exact for counts and money, ≤ ½ unit in the last displayed place otherwise) | **Block**, and log as an engine defect (this also catches E4 in the field) |
| Range coverage | If the referenced range ends inside a contiguous data block, or skips the last rows or a column of the same table, or includes the header or total row | Warn in the preview ("Range stops at row 40; data continues to row 52"), offer the corrected range |
| Skipped cells | Count text, blank and error cells that the aggregate ignores | Show "3 cells were text and were skipped" |
| Bounds | min ≤ average ≤ max; \|sum\| ≤ Σ\|x\|; 0 ≤ count ≤ rows; share in [0,1]; dates within the data's date span; growth beyond ±1000% flagged | Block if violated (that is a bug); flag if extreme |
| Reconciliation | Group subtotals add up to the grand total. Partition counts add up (filter + complement = all). Finance: opening + Σ transactions = closing; Σ category spend = total spend | Block |
| Currency | All money operands share one currency, or the conversion is explicit with `RateInfo` (as-of date shown) | Block, or ask which currency |
| New errors | The action introduces `#REF!`, `#DIV/0!`, `#N/A`, `#VALUE!`, `#NAME?` or circular references in target or dependent cells | Block, or ask (for example an `IFERROR` wrapper only if the user agrees) |
| Format | A currency format must match the column currency; decimals must be ≥ the precision needed to tell the values apart | Reject the format action |
| Optimistic concurrency | `EditOutcome.rev` / DB revision is unchanged since the preview | Re-preview |

### 6.5 Preview, apply, undo

- **Preview DTO** (proposal):
  `PreviewResult{ previewId, rev, cells: Vec<CellDiff{sheetId,row,col,before,after,formula}>, rows: Vec<RowDiff{rowId, propId, before, after}>, dependents: {count, sample}, newErrors, lintDelta, checks: Vec<CheckResult{id, ok, message}>, provenance }`.
  - Sheets show ghost values in place, styled differently, with precedents highlighted.
  - Databases show a "N rows will change" panel with before → after.
- **Apply:**
  - Sheets: `set_cells(sheet, edits, undo_group = "AI: <label>")` (`ops.rs:668`). Fail closed if `EditOutcome.errors` is non-empty.
  - Databases: one transaction, a `PreBulk` version first (`version.rs:55`), with the inverse patch stored on the action record.
  - Finance: reuse the existing undo toast pattern (`ledger.ts:283-286`).
- **Undo:** sheets use `undo()` (`ops.rs:592`). Databases use the inverse patch, or `version_restore` as a fallback.

### 6.6 Which numbers the UI may show as AI-derived

| Category | Shown? | Visual and hover |
|---|---|---|
| Engine-computed from a validated program | Yes | A small "computed" mark. Hover shows the formula or query in user words plus the raw program, with source cells and rows highlighted |
| Copied from source cells or rows | Yes | "From Sheet1!B14" or "From row 'Rent – March'" |
| User-given input (prompt literal) | Yes | Placed in a labelled input cell ("Tax rate (you said 20%)") |
| External or cached (FX, quotes) | Yes, with as-of | "Rate 1.0832 · 12 Dec · ECB" from `RateInfo` |
| Estimates and forecasts (engine models) | Yes, labelled "estimate" with the method | Never mixed into actuals |
| Model-generated numeric text | **Never** | The binding checker rejects it |

Native, not chat: these marks live on the cell, row or tile itself, not in a side transcript.

### 6.7 Extraction (receipts, statements, pasted text): the one place a model touches numbers

- The model (for example an LFM2-350M-Extract-class extractor) must return **spans**: each amount is a substring of the source text, checked by exact match after normalisation.
- The values are parsed by Rust (`Money::parse`, `money.rs:199`), never taken from model text.
- Reconciliation is required before import:
  - line items add up to the subtotal; subtotal + tax + tip = total;
  - statement: opening + Σ transactions = closing.
- If a check fails, the import shows the mismatch and does not write.
- This is the same span-copy rule as I1(b) and I1(c).

---

## 7. Per-request grammar and context

- **Built in Rust on each request**, cached by `(workbook rev, schema rev)`:
  - Excel: the function names and arities from `function_infos()`, plus the A1 grammar, plus the sheet names and named ranges.
  - Row dialect: `row_function_names()` plus `prop("Name")` limited to existing property names.
  - QuerySpec: a JSON schema with enums for property IDs, operators valid per property class (`ops_for(class)`, `filter.rs`) and select-option IDs.
- **Context for the model:**
  - a compact structural summary: used range, header row, typed columns with 3–5 sample values, named ranges, totals rows and table regions (in the spirit of SheetCompressor, https://arxiv.org/abs/2407.09025);
  - the user's selection and cursor cell;
  - no secret cells (`docs/SPEC.md:1398`);
  - no bulk raw data.
- **Speed:** GCD overhead is near zero with modern engines (XGrammar, https://arxiv.org/abs/2411.15100; llguidance). Preview cost is bounded by the evaluation budget. k-sampling runs only when a cheap ambiguity detector fires: two plausible columns, an ambiguous date phrase ("last month" vs "last 30 days"), or a low-confidence schema token.

---

## 8. Test plan: proving "zero wrong numbers"

### 8.1 The three claims

- **Z1 Provenance (proven by construction, enforced by tests):** every number the AI path shows or writes satisfies I1. This is checked mechanically, not sampled.
- **Z2 Engine correctness (tested to high confidence):** the engines compute programs correctly.
- **Z3 Intent accuracy (measured, never claimed as proven):** the program matches what the user meant. Gate releases on it and report it honestly.

### 8.2 Z1: pipeline properties (proptest + fuzz, in Rust)

| ID | Property | Generator | Oracle |
|---|---|---|---|
| T1 | For any `AiAction` (valid, or adversarially mutated: unknown functions, wrong types, mixed currencies, bad refs, literals not in the prompt, huge ranges, deleted properties, empty filter values), the pipeline either rejects it with a typed reason or yields a preview whose every number has an allowed origin | Random schema plus data; grammar-based random programs plus mutation operators | A provenance walker over the preview and the rendered answer |
| T2 | **Preview equals apply:** for every accepted action, the preview cell and row values equal the post-apply engine values | Same as T1 | Apply, then read back |
| T3 | **Undo round-trip:** apply then undo gives byte-identical `persist::to_json` (sheets) or a version-identical database | Same as T1 | Serialised equality |
| T4 | **Answer binding:** a rendered `Answer` contains no digit sequence not produced by a slot | Random templates with digits, unicode digits, spelled-out numbers ("twelve"), and digits hidden in markdown or links | Regex plus a Unicode-digit scan of the template outside slots |
| T5 | **Literal provenance:** V4 accepts exactly the literals in prompt ∪ arg-kind flags ∪ whitelist | Random prompts and formulas with literals in many locales | A set-membership reference |
| T6 | **Injection:** cell text containing instructions or numbers never adds literals or actions | Seeded hostile cell contents | Action diff equals the action without hostile text |
| T7 | **Secrets:** the context builder never includes secret cells | Schemas with secret properties | Context scan |
| F1 | `cargo-fuzz` over raw model-output bytes → decode → validate: never panics, never exceeds budget | libFuzzer | No crash or timeout |

### 8.3 Z2: engine correctness

| ID | Test | Detail |
|---|---|---|
| T8 | Keep and extend the golden TOML suites | `crates/emp-sheets/tests/functions/*.toml` (~600 entries). Add cases for every function the AI grammar exposes, with blank, text and error edge cases |
| T9 | **Differential: Rust engine vs TS engine** | Extend the shared `function-table.json` contract (`arity.rs:45`, `engine.test.ts:215`) from arity to *values*: generate random formulas over random grids in Rust, write `{formula, grid, expected}` fixtures, and assert the TS engine agrees. Disagreements are triaged as Rust bug, TS bug or documented difference. Optionally add LibreOffice/Excel-recorded outputs as a third oracle (offline fixture creation) |
| T10 | **Differential: DB query engine vs naive reference** | proptest over random schemas, rows and `QuerySpec`. Compare `run()` to a 150-line naive implementation (full scan, Decimal folds, stable sort). Optionally compare against SQL over a temp SQLite table |
| T11 | **Money exactness** | proptest over `Decimal` with scale ≤ 8 and \|x\| < 10^15 (the `check_money` bounds, `cells.rs:248`). Aggregates equal the reference exactly. Filters at money thresholds agree with Decimal comparison (this exposes G5) |
| T12 | **Metamorphic** | Permute rows: aggregates unchanged. Duplicate the dataset: sums ×2, averages unchanged. Scale amounts ×10^k: sums scale exactly. Add a zero row: sum unchanged, count +1. Filter partition: counts add up. Change one row's currency: the mixed-currency rejection fires |
| T13 | **Test-suite accuracy for programs** (Zhong et al., https://arxiv.org/abs/2010.02840) | Each gold program is compared on ≥ 20 randomised database or grid instances that keep the schema, so spuriously-equal programs are caught |

### 8.4 Z3: intent evaluation (measured)

- **Local eval set** (≥ 1,000 items at first):
  - Source: realistic workbooks and databases from the existing templates and demo seed (`src/features/sheets/engine/templates.ts`, `src/backend/mock/seed/*`).
  - Label: a gold *program*, or `Ask`/`Abstain` for deliberately ambiguous or unanswerable items.
  - Slices: lookup, plain aggregate, conditional aggregate, date windows, multi-currency, multi-sheet, DB group-by, finance spend questions, formula fill, and ambiguous (in the style of AmbiQT and AMBROSIA).
- **Public slices for comparison only:** WikiTQ, BIRD mini-dev, verified SpreadsheetBench items. Check each licence first **(licence terms unverified)**.
- **Metrics:**
  - Test-suite execution accuracy.
  - **Wrong-and-silent rate:** a wrong program accepted without any warning, check failure or ask. This is the key metric.
  - Ask precision and recall on the ambiguous slice.
  - False-abstain rate.
  - Repair-round usage.
  - p50 and p95 latency on target hardware.
- **Release gates (proposal):**
  - Z1 and Z2 suites 100% green.
  - Wrong-and-silent ≤ 0.5% on the local set, with a downward trend required.
  - Ask recall ≥ 80% on the ambiguous slice.
  - False-abstain ≤ 10%.
- **Desktop end to end:** per the repo rules, verify on the real app (`scripts/e2e`) as well as the mock: preview display, apply, undo, provenance hover, and encrypted vaults.

### 8.5 Training-data note for the model team (accuracy by construction)

- Because the engine is deterministic, training labels can be *programs that are known to execute*:
  1. Sample programs from the same per-request grammar over random schemas.
  2. Execute them with the engine and drop errors and trivial results.
  3. Paraphrase them into natural language with a larger offline teacher.
- This mirrors OmniSQL's execution-checked synthetic data (SynSQL-2.5M, https://arxiv.org/abs/2503.02240).
- RL with an execution reward is effective at small scale (Arctic-Text2SQL-R1, https://arxiv.org/abs/2505.20315; SLM-SQL, https://arxiv.org/abs/2507.22478).
- No training label is ever a model-computed number.

---

## 9. Risks

1. **Intent errors remain.** The preview can be rubber-stamped (automation bias).
   - Mitigation: show only *anomalies* prominently (failed or flagged checks, range coverage, skipped cells).
   - Mitigation: require explicit review above an impact threshold (rows changed, money moved).
2. **GCD can lower small-model quality** (https://arxiv.org/abs/2405.21047, https://arxiv.org/abs/2408.02442).
   - Mitigation: fine-tune on the exact format; allow a short unconstrained plan for the agent model; A/B test.
3. **An over-strict validator means high abstention**, and the AI feels useless. Track the false-abstain rate and add repair hints instead of hard rejections where it is safe.
4. **f64 vs Decimal mismatch.** The same data can display differently in a sheet versus a DB or Money view, and money filters are f64 (G5).
5. **Engine bugs become AI bugs.** The runtime independent recompute plus T9/T10 differential tests reduce this, but only for the covered function subset.
6. **Prompt injection through cell or row text** (I7, T6), and through imported documents in extraction.
7. **Dynamic arrays and spills** (`MAX_SPILL_CELLS`) make previews large. Preview must page and cap.
8. **Latency:** k-sampling multiplies decode cost. Only trigger it on detected ambiguity.
9. **Benchmark noise.** Spreadsheet leaderboard claims are inconsistent vendor numbers. Rely on our own test-suite evaluation.
10. **Model licence** ("lfm1.0") and the LFM2.5-1.2B-Instruct "not for programming" note. Fine-tuning is required; an alternative base may be needed (covered by other research dimensions).
11. **Locale ambiguity in literals:** "1.234" (thousands or decimal) and "03/04" (day/month order). V4 normalisation must use the vault's region setting and ask when unsure.

## 10. Open questions

1. Should the AI ever write *world-knowledge* numbers (tax brackets, interest rates)? Recommendation: never, unless they come from a bundled, versioned and cited dataset.
2. Where should the guard live? A new `emp-ai` crate owning `AiAction`, validators and preview, depending on `emp-sheets`, `emp-store` and `emp-finance`? Or in each engine crate?
3. Overlay evaluator vs serialise-and-copy sandbox: the performance budget for preview on 100k-cell workbooks has not been measured.
4. Default for user-typed constants: always lift into a labelled input cell, or inline with a lint note?
5. Should money comparisons in filters move to Decimal for *all* users (G5), not only on the AI path?
6. Will the TS engine stay long term? If it does, it is a free second oracle. If the mock is retired, keep it as a test-only crate.
7. Which read-only answer types may skip the preview (for example a pure `DbQuery` answer with provenance)? Which writes always need it?
8. Licensing of public evaluation sets (SpreadsheetBench, BIRD, WikiTQ) for local or CI use.

## 11. Cross-team requests (post-1.0, for the owners of these crates)

1. `emp-sheets`: `Workbook::compile_strict(src, at)` returning precedents and a literal list with arg-kind context (G1).
2. `emp-sheets`: `eval_formula_at(sheet, row, col, src)` (G2).
3. `emp-sheets`: a non-mutating `preview(edits, budget) -> Preview` with changed cells and dependents (G3).
4. `emp-sheets`: `lint_rects(rects)` for a lint delta (G7).
5. `emp-store`: `filter::validate_strict` (G4) and Decimal money comparison (G5).
6. `emp-store`: `db_rows_preview(updates)` plus inverse-patch apply under a `PreBulk` version (G6).
7. All engine crates: `proptest` dev-dependency and `cargo-fuzz` targets (G8). Plus a value-level Rust/TS parity fixture next to `function-table.json`.
8. A grammar exporter (Lark) from `function_infos()`, `row_function_names()` and the live schema.

---

## Sources

**Papers** (arXiv abstracts; full text read through Hugging Face paper mirrors where available):
- TableBench 2408.09174
- SpreadsheetBench 2406.14991
- SpreadsheetBench 2 2606.29955
- SheetCopilot 2305.19308
- SheetAgent 2403.03636
- Multi-agent multi-format spreadsheets 2604.12282
- InstructExcel 2310.14495
- FLAME 2301.13779
- SpreadsheetLLM 2407.09025
- SheetBrain 2510.19247
- TableEval 2506.03949
- Chain-of-Table 2401.04398
- OmniSQL 2503.02240
- SLM-SQL 2507.22478
- Arctic-Text2SQL-R1 2505.20315
- Spider 2.0 2411.07763
- FinQA 2109.00122
- PoT 2211.12588
- PAL 2211.10435
- Self-consistency 2203.11171
- Tokenization counts 2402.14903
- Arithmetic heuristics 2410.21272
- Table structure 2305.13062
- Lost in the middle 2307.03172
- PICARD 2109.05093
- GCD with input-dependent grammars 2305.13971
- XGrammar 2411.15100
- Grammar-aligned decoding 2405.21047
- Let Me Speak Freely 2408.02442
- Execution-guided decoding 1807.03100
- LEVER 2302.08468
- Test-suite accuracy 2010.02840
- AmbiQT 2310.13659
- AMBROSIA 2406.19073
- Abstention survey 2407.18418
- Synchromesh 2201.11227 **(unverified)**
- MBR-exec 2204.11454 **(unverified)**

**Software:**
- llguidance: https://github.com/guidance-ai/llguidance

**Products:**
- Microsoft COPILOT function: https://support.microsoft.com/en-us/Excel/functions/copilot-function
- PC Gamer coverage: https://www.pcgamer.com/software/ai/microsoft-launches-copilot-ai-function-in-excel-but-warns-not-to-use-it-in-any-task-requiring-accuracy-or-reproducibility
- Vendor SpreadsheetBench claims **(unverified)**: https://shortcut.ai/blog/posts/spreadsheetbench, https://gptforwork.com/blog/gpt-for-excel-on-spreadsheetbench

**Models:**
- https://huggingface.co/LiquidAI/LFM2-1.2B-Tool
- https://huggingface.co/LiquidAI/LFM2-350M-Extract
- https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct

---

## Fact-check

Skeptical review, 2026-12-15. I tried to refute each load-bearing claim against primary sources (arXiv full text fetched via `export.arxiv.org` / `arxiv.org/html`, Hugging Face API and raw model cards, GitHub raw READMEs) and against the repository (read-only, `file:line`). `support.microsoft.com` and `techcommunity.microsoft.com` were refused by the network proxy, so Microsoft product claims rest on press coverage and search snippets and are marked as such. No memory notes were used.

### Verdicts

| # | Claim in the report | Verdict | What the source actually says | Source |
|---|---|---|---|---|
| 1 | TableBench: Qwen2-7B 22.77 (TCoT) / 0.60 (PoT), numerical reasoning 16.09; GPT-4-Turbo 51.32 / 45.69; executable-code ratio only 78.67%; TableLLM-Qwen2-7B 38.32 | **Confirmed numbers, interpretation corrected** | All figures appear in Table 3 and §5. But Qwen2-7B's 0.60 PoT is an outlier: in the same table Llama3-8B PoT is 14.43, Deepseek-Coder-7B 28.89, Qwen1.5-7B 16.29. Fine-tuned TableLLM-Qwen2-7B is 38.32 TCoT but only **14.54 PoT**, so fine-tuning on TableInstruct did not fix program writing. All models are 2024-era (Qwen2, Llama3). "Untuned 7B cannot write table programs" is a cherry-picked, stale generalisation; it should not drive model selection in 2026. | https://arxiv.org/html/2408.09174 |
| 2 | FLAME (60M) beats Codex-175B in 10 of 14 settings | **Confirmed** | Abstract: beats Davinci (175B), Cushman (12B) and CodeT5 (220M) "in 10 of 14 evaluation settings for the repair and completion tasks". Note: repair/completion of partial formulas, not NL-to-formula. | https://arxiv.org/abs/2301.13779 |
| 3 | OmniSQL-7B BIRD dev 63.9 / 66.1 vs GPT-4o 61.9 / 64.0; Spider test 87.9; base Qwen2.5-Coder-7B 50.9; Spider2.0-SQLite 10.4 vs 14.8 | **Confirmed** | All in the main results table. Caveat the report under-states: GPT-4o still beats OmniSQL-7B on Spider2.0-SQLite (14.8 vs 10.4), ScienceBenchmark (55.5 vs 50.2) and EHRSQL (44.9 vs 34.9), i.e. on out-of-domain and harder sets. | https://arxiv.org/html/2503.02240 |
| 4 | SLM-SQL 0.5B 56.87% / 1.5B 67.08% BIRD dev; 61.82% / 70.49% test | **Corrected** | Dev numbers confirmed, but they are produced with **corrective self-consistency: 16 SQL-generation samples plus 8 merge-revision samples per question** (Table notes, §D.1). That is ~24 decodes per request, which is not compatible with the report's "sample k only when an ambiguity detector fires" latency plan. Test numbers are **not in the paper** (Table 2 shows "-"); they come from the GitHub README news entry of 2025-08-01. | https://arxiv.org/abs/2507.22478 ; https://arxiv.org/html/2507.22478 ; https://raw.githubusercontent.com/CycloneBoy/slm_sql/main/README.md |
| 5 | SpreadsheetBench 2: 321 tasks, 11.8 sheets, 593.5 cell edits; best Claude Opus 4.6 34.89%; debugging 12.00%; 6 of 8 models below 25% | **Confirmed** | Abstract and §3.2. Open-source models score 7.17%–17.14%. | https://arxiv.org/abs/2606.29955 ; https://arxiv.org/html/2606.29955 |
| 6 | SpreadsheetBench 2's failure taxonomy flags "Embedded Hardcodes"; common agent failures include embedded hardcoded constants | **Refuted as stated** | "Embedded Hardcodes" is in **Table 7, the taxonomy of error types seeded into Debugging tasks** (what agents must find and fix), not an agent failure mode. The agent failure taxonomy (Table 10) is Task Misunderstanding, Insufficient Inspection, Wrong Target Selection, Turn Limit Exceeded, Format/Output Error, Other; the dominant ones are Insufficient Inspection and Wrong Target Selection. The literal-provenance rule (V4) is still sensible, but it needs a different justification. | https://arxiv.org/html/2606.29955 (Tables 7 and 10, Fig. 5) |
| 7 | SpreadsheetBench v1: Copilot in Excel ~20%, GPT-4o ~17%; 912 instructions, 2,729 test cases | **Confirmed** | "Even the most advanced spreadsheet agent, Copilot in Excel, only achieves an accuracy of roughly 20%. GPT-4o ... around 17%." Products are marked * in Table 2, with soft-restriction results only. | https://arxiv.org/html/2406.14991 |
| 8 | SheetCopilot: 87.3% executable, 44.3% fully correct | **Confirmed** | Table 1 (GPT-3.5-Turbo, full data): Exec@1 87.3%, Pass@1 44.3%. | https://arxiv.org/html/2305.19308 |
| 9 | P6: "Type errors are the dominant class of SheetCopilot failure" | **Unverifiable** | The paper lists common validation errors as format violations, hallucinated undefined actions and wrong parameters. I found no statement that type errors dominate. | https://arxiv.org/html/2305.19308 |
| 10 | GPT-OSS-120B multi-agent system reaches 38.16% on SpreadsheetBench | **Confirmed** | SpreadsheetAgent with GPT-OSS-120B: 38.16%, vs a ChatGPT Agent baseline of 35.27% (SpreadsheetBench v1). | https://arxiv.org/abs/2604.12282 |
| 11 | Microsoft told users not to use in-cell `COPILOT()` for accuracy or reproducibility; results may change over time; function retired | **Confirmed (secondary sources)** | The support page could not be fetched (proxy). Press and search snippets agree: Microsoft recommends native formulas for accuracy-sensitive work; results may change as the model changes; the function was removed from **14 September 2026**, in favour of the Copilot pane / Agent Mode. | https://www.pcgamer.com/software/ai/microsoft-launches-copilot-ai-function-in-excel-but-warns-not-to-use-it-in-any-task-requiring-accuracy-or-reproducibility ; https://theregister.com/ai-and-ml/2026/08/17/excels-copilot-function-is-headed-for-the-recycle-bin/5288327 ; https://www.neowin.net/news/microsoft-kills-off-copilot-function-in-excel/ |
| 12 | LFM2.5-1.2B-Instruct card: "not recommended for knowledge-intensive tasks and programming"; LFM2-1.2B-Tool for "concise and precise tool calling"; LFM2-350M-Extract for extraction; licence lfm1.0 | **Confirmed, but stale** | Card text matches (README line 82; Tool card line 40). Licence detail the report omits: **commercial use is licensed only for entities under US$10M annual revenue** (LICENSE §1 "Threshold", §5). Created dates: LFM2-Tool and LFM2-Extract 2025-09-03; LFM2.5-1.2B-Instruct 2026-01-06. Newer: **LFM3-1.7B (2026-10-23)**, "designed for local agents, tool calling, structured outputs, and domain-specific fine-tuning", 256K context, same lfm1.0 licence, still "not recommended for agentic coding or complex multi-step reasoning", ships `custom_code`; GGUF/ONNX/MLX variants exist. | https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct ; https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/raw/main/LICENSE ; https://huggingface.co/LiquidAI/LFM3-1.7B ; https://huggingface.co/api/models?author=LiquidAI&sort=createdAt&direction=-1 |
| 13 | XGrammar up to 100x faster, near-zero overhead | **Confirmed with scope caveat** | Abstract: "up to 100x speedup over existing solutions" and "near-zero overhead ... in end-to-end low-LLM serving", achieved partly by overlapping grammar work with GPU execution. That is a GPU-serving result, not a CPU laptop result. For CPU, llama.cpp's llguidance doc gives ~50 µs mean per-token mask (128k vocab), p99 0.5 ms, **p100 20 ms**. | https://arxiv.org/abs/2411.15100 ; https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/llguidance.md |
| 14 | llguidance is a Rust Lark-grammar engine merged into llama.cpp | **Confirmed** | Merged 2025-02-01 (b4613). It is **opt-in at build time** (`-DLLAMA_LLGUIDANCE=ON`, needs a Rust toolchain); grammars must start with `%llguidance`. Also used by mistral.rs (a pure-Rust engine), vLLM, SGLang, Chromium and OpenAI Structured Outputs. | https://raw.githubusercontent.com/guidance-ai/llguidance/main/README.md ; https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/mistralrs-core/Cargo.toml |
| 15 | PoT ~+12% over CoT; PAL +15% GSM8K and ~+40% GSM-HARD; EG decoding 83.8% WikiSQL; test-suite accuracy 2.5% avg / 8.1% worst false negatives; AmbiQT >3,000 ambiguous items; Spider 2.0 21.3% vs 91.2% / 73.0% | **Confirmed** | Each appears verbatim in the abstract (PAL's 40% in the PDF body: "PAL outperforms CoT by an absolute 40%"). | https://arxiv.org/abs/2211.12588 ; https://arxiv.org/abs/2211.10435 ; https://arxiv.org/abs/1807.03100 ; https://arxiv.org/abs/2010.02840 ; https://arxiv.org/abs/2310.13659 ; https://arxiv.org/abs/2411.07763 |
| 16 | G1: Excel `compile` accepts unknown functions and names; they fail at runtime as `#NAME?` | **Confirmed** | `compile` only checks arity for functions it finds (`crates/emp-sheets/src/workbook/mod.rs:326-375`); `call()` returns `ErrorKind::Name` (`crates/emp-sheets/src/eval.rs:770-772`). Nuance: `REJECTED_FUNCTIONS` is **already rejected at parse time** (`crates/emp-sheets/src/parser.rs:291`), so V2's REJECTED check exists today. | codebase |
| 17 | G2/G3: `eval_formula` evaluates at (0,0); `Workbook` is not `Clone`; no overlay | **Confirmed** | `EvalCtx::new(&grid, …, sid, 0, 0)` (`workbook/mod.rs:550`); `pub struct Workbook` has no derive (`mod.rs:176-177`); `WbGrid::new(wb, pending)` takes only a pending-dirty set (`mod.rs:651-664`). | codebase |
| 18 | G4: filter `validate` does not type-check operands; incomplete conditions and deleted-property conditions match every row | **Confirmed, and incomplete** | `validate` checks depth, count, property and operator only (`crates/emp-store/src/query/filter.rs:155-196`); `incomplete` returns true (`:207-209`, `:237-250`); deleted property returns true (`:220-221`). **Missed silent cases:** (a) `Between` with an unparseable bound silently drops that bound (`lo.is_none_or(…)`, `:349`); (b) a text-class condition with a non-string operand (e.g. `{op: contains, value: 5}`) folds to an empty needle (`:329`), so Contains/StartsWith/EndsWith match **every** row and NotContains matches none; (c) an empty `Or` matches every row (`:205`). | codebase |
| 19 | G5: money compared as f64 in filters and in the Row dialect (`dialect/eval.rs:1304`) | **Corrected citation** | Filters: `num_operand` → f64 (`filter.rs:277`) and `cells::number` parses money strings to f64 (`crates/emp-store/src/query/cells.rs:155-158`). The Row-dialect cite is wrong: `dialect/eval.rs:1304` is `fmt_money`, a display formatter. The real conversion is `cells.rs:759-763`, which turns `CellValue::Money` into `RowValue::Number(f64)` and **drops the currency** (`Money { v, .. }`). V3's "money operands carry the currency" cannot be checked in the Row dialect without changing this. | codebase |
| 20 | DB aggregates are exact Decimal and can be "the source of truth for AI money results" | **Corrected** | Precision is exact (`agg.rs:2`, `:289-301`), but aggregates are **not currency-safe**. `numeric()` sums Decimals across all rows and labels the result with the first row's currency (`crates/emp-store/src/query/agg.rs:289-325`). A money property can be set to "Currency per row" (`src/features/databases/properties/PropertyConfig.tsx:132`; `cells.rs:302`), so a USD+EUR column silently sums to one "USD" figure today. This is a pre-existing wrong-number path, independent of AI. | codebase |
| 21 | V4(b): numeric literals allowed when they are "a flag or index argument per registry `arg_kinds`" | **Refuted** | `ArgKind` is only `{Value, Range}` (`crates/emp-sheets/src/functions/mod.rs:20-27`); `function-table.json` stores just `V`/`R` per argument. The registry has **no notion of flag, index or digits arguments**. V4(b) needs new per-argument literal-role metadata (e.g. `MATCH` arg 3 ∈ {-1,0,1}, `VLOOKUP` arg 4 bool, `ROUND` arg 2 small int), with its own tests. | codebase |
| 22 | The TypeScript engine is "a ready differential-testing oracle" sharing the function table | **Corrected** | The engine exists and reads `function-table.json` (`src/features/sheets/engine/engine.test.ts:215`), but the parity test only checks that each **TS** function exists in Rust with the same arity and kinds (`engine.test.ts:218-229`). It does not check coverage or values. A static count gives about 163 `def` + 6 `defLazy` + 7 `alias` + a few `isfn` helpers, versus 238 Rust entries (`function-table.json`). The oracle covers roughly three-quarters of functions; value parity is unbuilt. | codebase |
| 23 | Golden suites ~600 entries; registry ~238 functions; `proptest` only in emp-crypto | **Confirmed** | 598 `[[…]]` entries across 11 TOML files; 238 keys in `crates/emp-sheets/tests/fixtures/function-table.json`; the only `proptest` in any `Cargo.toml` is `crates/emp-crypto/Cargo.toml:40`; no `fuzz/` targets. | codebase |
| 24 | G6: no Rust row-level undo; plan a `PreBulk` version "on the database" | **Confirmed, with a nuance** | No undo API in `crates/emp-store/src/repo/rows.rs`. However, `VersionTargetKind` already has `DbRow` and `DbSchema` (`crates/emp-store/src/model/version.rs:12-18`). The existing `PreBulk` snapshot is a `DbSchema` version holding **one property's old values for every row** (`crates/emp-store/src/repo/databases.rs:2085-2101`). There is no whole-database target. An AI update touching k properties would need k such snapshots, or per-row `DbRow` versions (up to `MAX_BATCH = 1_000` writes, `rows.rs:50`). | codebase |
| 25 | SPEC: AI out of scope for v1.0; secret cells excluded from AI | **Confirmed** | `docs/SPEC.md:148`, `docs/SPEC.md:1398`. | codebase |
| 26 | Open question 8: licences of SpreadsheetBench, BIRD and WikiTQ for local or CI evaluation | **Answered (metadata only, not legal advice)** | HF metadata: SpreadsheetBench CC BY-SA 4.0; BIRD mini-dev CC BY-SA 4.0; WikiTableQuestions CC BY 4.0; Spider CC BY-SA 4.0. The training-data candidates SynSQL-2.5M and OmniSQL-7B are Apache-2.0. Local and CI evaluation is permitted; share-alike applies only if adapted datasets are redistributed. | https://huggingface.co/api/datasets/KAKA22/SpreadsheetBench ; https://huggingface.co/api/datasets/birdsql/bird_mini_dev ; https://huggingface.co/api/datasets/stanfordnlp/wikitablequestions ; https://huggingface.co/api/datasets/seeklhy/SynSQL-2.5M |

Smaller items not individually verified: SpreadsheetLLM's "~96% token-cost reduction" is not in the abstract (25x compression and 78.9% F1 are, https://arxiv.org/abs/2407.09025); FinQA's 61.24 vs 91.16 is not in the abstract; Synchromesh and MBR-exec remain unverified, as the report already says. `crates/emp-store/src/query/model.rs:221` is the `PropType` enum; `is_derived` / `is_read_only` are at `:284` / `:293` (minor cite drift).

### Corrections that change the plan

1. **Fix currency-mixing before AI uses DB aggregates as truth.** `agg.rs:289-325` sums mixed currencies. The verification step "independent Decimal recompute" would agree with the engine and still be wrong, because both ignore currency. Add a currency-partition check, and treat it as a 1.0-or-soon correctness bug for "Currency per row" columns, not only an AI gap.
2. **V4 literal provenance needs new registry metadata.** `arg_kinds` cannot express flag or index roles.
3. **Re-derive small-model accuracy expectations with single-sample decoding.** The 56.87% / 67.08% SLM-SQL numbers use about 24 samples. Plan latency for greedy decoding, or budget for k-sampling explicitly on CPU and iGPU.
4. **Re-cite the "embedded hardcodes" rationale.** SB2 does not report it as an agent failure. The house lint `hardcoded_constant` (`crates/emp-sheets/src/workbook/tools.rs:825-833`) is the better anchor.
5. **G4 must also cover** Between-bound dropping, non-string operands on text classes, and empty `Or`.
6. **The Row dialect drops currency** (`cells.rs:759-763`). The type and currency validator (V3) cannot work on Row formulas until `RowValue` carries currency or money is refused there.

### What the research missed

- **The industry has already moved to "agent writes native formulas plus validation".** Excel **Agent Mode** went GA on the web and then on Windows and Mac (from 2026-01-27). Microsoft's engineering post describes a "validation-infused" loop with interleaved testing steps and says its outputs are native, recalculating Excel artifacts. Microsoft then retired the in-cell `COPILOT()`. This validates the report's program-not-number rule. It also shows the competitor still surfaces this through a side pane, which is the pattern the owner wants to avoid. Sources (search snippets; pages blocked here): https://techcommunity.microsoft.com/blog/excelblog/building-agent-mode-in-excel/4457320 , https://techcommunity.microsoft.com/blog/ExcelBlog/agent-mode-in-excel-is-now-generally-available-on-desktop/4457408 . **Unverified first-hand.**
- **Cell-level correct ≠ workflow correct.** On SB2 Financial Modeling, Opus 4.6 gets 89.69% of target cells right but only 34.00% of tasks fully right (Debugging: 50.38% vs 12.00%), https://arxiv.org/html/2606.29955 . Per-cell ghost-value previews will look fine while the whole is wrong. Cross-cell reconciliation (section 6.4) must be the gate, not a nice-to-have, and multi-step agent plans should be verified at the workbook level.
- **Determinism and reproducibility.** Microsoft's warning was partly that results change over time. Provenance I4 records `engineVersion` but not the **model id or hash, grammar hash and decoding parameters**. Add them, use greedy decoding (Liquid's Tool and Extract cards recommend temperature 0), and pin them so the same request on the same revision yields the same program.
- **I2 "preview equals apply" breaks for volatile and external functions.** `TODAY()`/`NOW()`/`RAND()` and cached STOCK/FX values can change between preview and apply. Freeze the clock and the host cache snapshot for the preview→apply pair, or exclude volatile cells from the equality check and label them.
- **Better constrained-decoding recipes exist for the GCD-quality risk.** CRANE augments the grammar with reasoning rules, up to +10 points on GSM-Symbolic and FOLIO (https://arxiv.org/abs/2502.09061). "Thinking Before Constraining" / In-Writing reasons freely, then constrains after a trigger token, up to +27% over natural generation (https://arxiv.org/abs/2601.07525). JSONSchemaBench is the benchmark for choosing and regression-testing the constraint engine (https://arxiv.org/abs/2501.10868).
- **A pure-Rust stack is available.** mistral.rs depends on llguidance and toktrie directly (Cargo.toml above), so model, grammar and validator can all live in Rust without a C++ llama.cpp build flag. Worth an A/B against llama.cpp on the target CPU and iGPU hardware.
- **Grammar build cost per request is unmeasured.** Grammars are regenerated from the live schema (property IDs, option IDs, sheet names). llguidance's p100 mask time is 20 ms, and compile time for large enum-heavy grammars was not measured. Cache by `(rev, schema rev)` as proposed, and add it to the latency budget for as-you-type features.
- **Model landscape is stale.** LFM3-1.7B (Oct 2026) targets exactly "structured outputs + tool calling + fine-tuning". The lfm1.0 **US$10M revenue cap** is a product-licensing risk the report only names as "other". Its `custom_code` architecture may lag in Rust engines; check GGUF support in the chosen runtime.
- **Second-oracle independence.** The TS engine was written to mirror the Rust engine, so shared misreadings of Excel semantics will agree in both. A recorded third oracle (LibreOffice or Excel outputs) is not optional for the functions the AI grammar exposes.

### Bottom line

The architecture (program-not-number, engine computes, strict validation, preview, one undo, provenance) holds up and matches where the market went in 2026. The codebase inventory is accurate on G1–G3 and G8. Three plan-critical facts are wrong or missing:
- DB money aggregates are not currency-safe today.
- The function registry cannot support the proposed literal-provenance rule.
- The headline small-model accuracy relies on about 24 samples per query.

Several benchmark interpretations (the TableBench 0.60, SB2 "Embedded Hardcodes") are overstated or misattributed.
