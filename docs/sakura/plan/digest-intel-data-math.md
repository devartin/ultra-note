# Digest: data synthesis and maths reasoning (intel track)

Prepared 2026-12-15 for the lead architect. Inputs, read in full including every Fact-check (FC) and Gap-fill (GF):

- `DS` = `research/intel/data-synthesis.md` (1,625 lines; FC from line 819, GF from line 1109).
- `MR` = `research/intel/math-reasoning.md` (1,685 lines; FC from line 772, GF from line 1038).

Both live under `<session scratch folder, not kept>/sakura/`. `DS:883` means file:line. **Precedence: GF over FC over body**; every number below is the post-GF value. Facts marked "cross-track" come from targeted reads of `base-models-2026.md`, `training.md`, `intel/rl-verifiable.md`, `intel/distillation.md`, `intel/benchmarks-honesty.md`, `intel/test-time-compute.md` and `intel/quantization-intelligence.md`.

Status: **confirmed** (primary source re-read, says this); **corrected** (number or reading changed, including claims the FC marked refuted); **unverified** (vendor-only, abstract-only, not re-fetched, or our assumption).

---

## 1. Bottom line

1. **Data and engines buy in-distribution task competence, not general intelligence.** Small models trained on data that covers the test distribution reach *parity* with much larger prompted models there (Phi-1 covered problems, TinyAgent, Octopus v2) and lose the edge on uncovered, rephrased or compositional inputs (DS:886, DS:1140-1143, DS:1205).
2. **The core asset is a procedural generator driven by our Rust engines** (`emp-store` query engine, `emp-sheets` parse/print/eval/lint, `emp-finance`, `nlp_dates`, lifeapps sample worlds): exact labels, unlimited licence-clean data, decontamination by construction, exact RL rewards (DS:35-39, DS:232-300). MR's "AppMath" set (MR:555-577) should be one family in this generator, not a second one.
3. **The size of the gain is unmeasured.** "+25 to +45 in-domain" (DS) and "+10 to +30" (MR) are our estimates. The one numeric anchor at 1.7B (GSM8K 53.5 → 66.5) was refuted: the tuned model stays 8.94 below the vendor's own untuned base (DS:883). Pre-LLM prior art says a generator-drawn test overstates real-input accuracy by ~25 points (Genie, DS:1205) and unfiltered paraphrase is worse than none (−9.8, DS:1200).
4. **The model never authors a number.** A closed, grammar-constrained, engine-backed tool surface, a number-provenance guard and a deterministic fast path remove arithmetic and compounding error by construction (MR:298-317, MR:454-481, MR:516-522). Remaining errors (misreading, wrong function or convention, wrong arguments) are invisible to the engines, so assumptions become required fields shown to the user (MR:380-389).
5. **Competition maths at product budgets: no parity with 20B-class reasoners.** A 1.5B scores AIME25 ~12–15 and MATH ~78–79 at ~0.5–1k tokens (MR:891-893); gpt-oss-20b at *low* effort scores AIME25 37.1 / 57.5 with Python (MR:804), with token use unreported. Small-model long-thinking scores are vendor-only and cost ~15–114 CPU-minutes per answer.
6. **"20B-class" mostly means 3–4B active.** gpt-oss-20b is 20.91B total / 3.6B active; Qwen3-30B-A3B 30.53B / 3.3B (MR:1309-1312). Honest framing: "20B-class results in a 2–4B memory footprint" (gpt-oss-20b needs 12.7 GB at Q4).
7. **v1 is post-training only.** Qwen3 bases already had a ~5T-token reasoning stage, so a 2–5B-token anneal is 0.04–0.10% of it (DS:1329-1334); its 0 to +5 expected gain is below the detectable effect at n=500. Do not run v1.1 unless the human eval reaches ~1,742 items (DS:1433-1436).
8. **RL after SFT, simple and short:** JustRL-like single-stage GRPO, 1–2K cap with truncation (MR:1255, MR:1272-1275). The RL-ceiling dispute concerns large-k coverage; at pass@1 ≤8K tokens no public checkpoint shows a certified crossover (MR:1257). The main run belongs in tier T2; T1 buys ablations *or* one run (MR:1290-1295).
9. **Evaluation is the binding constraint.** Pre-registered, paired, clustered gates. A 5-point "beats" claim needs 626–940 independent items or ~1,190–1,790 clustered (DS:1411-1414, DS:1450-1452). Score every baseline at its best elicitation (DS:1258-1264).
10. **Learned verifiers are offline-only.** Trained 1.5B verifiers work on competition-style steps but not GSM-level ones (GenPRM-1.5B 52.8 on the GSM8K subset); 7B PRMs are needed there; at runtime a generative verifier costs 2.6–6.8 CPU-minutes (MR:1151-1161, MR:1209-1224).
11. **Gate on the shipped GGUF.** Post-hoc int4 cut knowledge capacity to 0.7 bit/param in a synthetic study (DS:1276); W3 destroys small-model maths (−18.9, MR:811); KV-cache damage is method-specific (−1.4 to −46.6).
12. **Model size matters more than any data technique for "raw intelligence".** The base-model track chose Qwen3.5-4B (4.21B; cross-track `base-models-2026.md:37`), which cuts the knowledge gap to gpt-oss-20b from 8.5× to 3.8× (DS:1294-1296). Latency and compute figures in both files assume 1.7–2B and must be rescaled.
13. **Nothing here needs 1.0 work.** Engine items that help non-AI users too (Goal Seek, multi-root IRR warnings, XIRR tie-out tests) are owner decisions under the 1.0 freeze.

---

## 2. Key facts and numbers

### 2.1 Data, synthesis and capacity

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 1 | Phi-1 1.3B HumanEval 50.6 vs StarCoder-prompted 15.5B 41.5; on 93 non-covered problems 26.9 vs 29.0 (τ=0.95), 33.8 vs 32.4 (τ=0.9) | | 2306.11644 T3; DS:32-33, DS:886-887 | confirmed; uncovered = **parity** |
| 2 | Phi-4 13B synthetic-only: TriviaQA −14.8 (−7.7 with web rewrites) | vs phi-3-medium | 2412.08905 T3; DS:888 | confirmed |
| 3 | LIMO (817 samples) AIME24: 3B 2.5 vs 32B 63.3; Phi-4-mini-reasoning tiny SFT 10.0 → 6.7 / 3.0 | backbone effect; smallest tested 3B | 2502.03387; 2504.21233; DS:889, DS:891 | confirmed; 1–2B extrapolated |
| 4 | Qwen3-1.7B GSM8K 53.5 → 66.5 after 21k GPT-5-mini examples; vendor base 75.44; same-harness Qwen3-4B 78.6 | 4-bit MLX, 4-shot, regex | 2607.18266; 2505.09388 T8; DS:883, DS:1244-1251 | numbers confirmed; "small gains on large" **refuted** (elicitation) |
| 5 | PRISM: ~27B mid-training tokens → +15 to +40 maths (3–24B bases); RL on raw base "substantially less effective" | bases without reasoning stage | 2603.17074; DS:893 | corrected ("RL only works after it") |
| 6 | MidTool BFCL multi-turn at 4B: +11.13 SFT-only, **+8.63 with RL**; released Qwen3-4B scores 8.88 in their harness | from Base | 2608.20314 T3; DS:894 | corrected (">10") |
| 7 | OLMo 2 GSM* 28.5 → 63.5 | 200-item dev set used to pick the mix; ±6.7 | 2501.00656; DS:895 | confirmed, selection-biased |
| 8 | Qwen3 reasoning stage S2 ≈5T tokens; our 2–5B anneal = 0.04–0.10% | Qwen3.5 stages unchecked | 2505.09388 §3.2; DS:1329, DS:1334 | confirmed |
| 9 | 5B-token anneal on 1.88B: $176–264 (H200), $279–419 (A100) | 6ND, MFU 30–45% | DS:436, DS:1024-1026 | confirmed OD; excludes rebuilding post-training |
| 10 | EntiGraph closed-book QA 39.49 → 56.22 (80% of RAG gain) | Llama 3 8B | 2409.07431; DS:898 | confirmed |
| 11 | Physics 3.3: 2 bit/param at 1,000 exposures; **post-hoc int4 → 0.7 bit/param**; int8 lossless; 32-expert MoE 1.3× below dense; 7/8 junk cuts capacity 20×, a domain token cuts it to 2× | synthetic bios, ≤0.5B, from scratch | 2404.05405; DS:1273-1280 | confirmed; transfer to 4B fine-tune and k-quants unverified |
| 12 | MeCo: 1.6B, 160B DCLM tokens, 55.7 → 56.7 = 33% less data | pretraining | 2501.01956; DS:1284 | confirmed (independent); SFT effect unverified |
| 13 | Knowledge gap to gpt-oss-20b at 2 bit/param: 1.88B **8.5×**, MiniCPM5-2B 6.4×, **Qwen3.5-4B 3.8×** (10.9× if ours is post-hoc int4) | total params, MoE ÷1.3 | DS:884, DS:1294-1297 | corrected (body 10.6–11.2×) |
| 14 | gpt-oss-20b: 20.91B total, 3.61B active, 32 experts top-4, MXFP4 post-trained, 12.8 GiB ≈5.26 bit/param; MMLU 80.4/84.0/85.3 | | 2508.10925; DS:911, DS:1300-1302 | confirmed |
| 15 | Self-play: R-Zero label accuracy 79.0 → 63.0 (0.6B collapses earlier than 4B); Absolute Zero +5.7/+10.2/+13.2 at 3/7/14B; a strict data gate suffices for stability | | 2508.05004; 2505.03335; 2605.22217; DS:900-902 | confirmed |
| 16 | OpenThoughts: no verification/filter gave significant gains for reasoning SFT; 16 answers per question helps; 1–2 question sources beat 8–16 | 7B student | 2506.04178; DS:903 | confirmed |
| 17 | Soft contamination: +10–11 natural, up to +22 controlled, mostly non-transferring | | 2602.12413; DS:904 | confirmed |
| 18 | FinePhrase: generator >~1B adds no *pretraining* utility; 1.7B completed outputs 68%; ~9,200 tok/s/H100 → ~$75–121 per 1B paraphrase tokens | | 2604.13977; DS:906, DS:915 | corrected (cost yes, fidelity no) |
| 19 | AutoQA: 62.9 (no human data) vs 69.3 human-paraphrase (−6.4); synthetic-only 37.6; ablations: no filter −18.1, **unfiltered vs none −9.8**, no lexicons −13.9 | BERT-LSTM, Schema2QA | 2010.04806 T4-T5; DS:1197-1200 | confirmed (pre-LLM, one lab) |
| 20 | Genie: paraphrase test 87% vs realistic 62% (n=227) / 63% (n=113); canonical programs +4.7 to +8.0; synthesis + paraphrase beat either alone by +9 to +16 | pre-LLM | 1904.09020 §5; DS:1205-1208 | confirmed (same lab as AutoQA) |
| 21 | TinyAgent 1.1B 12.71 → 78.89 (80.06 ToolRAG; 80.35 at 4-bit) vs GPT-4-Turbo 79.08; inferred n=1,023, p=0.59; argument values not scored | same-generator eval | 2409.00608; DS:1353-1365 | numbers confirmed; **parity** |
| 22 | Octopus v2 (2B) 99.524 vs GPT-4 98.571; inferred n=210 = 2 items, best-case p=0.5 | same-generator | 2404.01744; DS:1366-1370 | numbers confirmed; parity |
| 23 | Paired MDE at n=500 (80% power): 4.0/5.6/6.9 pts (discordance .1/.2/.3); 5.5–9.5 at design effect 1.9. n for δ=5: 312/626/940 (593/1,189/1,786 clustered); for δ=3: 870/1,742/2,614 | | DS:1401-1414 | confirmed OD (matches benchmarks-honesty) |
| 24 | Repo: **229** valid (PropType, FilterOp) pairs, **238** sheet functions; FilterOp 24, PropType 25, AggFn 18, depth ≤3, `MAX_WINDOW` 500; pool ≈337k instances / ≈330M tokens; `lifeapps::sample` uses its own `Rng` | `filter.rs:68`, `functions/*.rs` | DS:912-913, DS:944, DS:1100 | corrected (~150, ~235, 290k, SplitMix64) |
| 25 | NVIDIA Data Agreement: internal training only, no redistribution, no open-licence encumbrance, 30-day termination, **delete within 14 days** | Nemotron-CC | DS:479, DS:907 | confirmed + additions |
| 26 | Exclude Llama-3-generated (Magpie-Pro-300K) and Llama-3.1-generated (OpenMathInstruct-2); drop smoltalk2's Llama-derived subsets | licence clauses | DS:486-487, DS:908 | confirmed |
| 27 | SecAlign: injection ASR <10% at 7–8B; no 1–2B result | | 2410.05451; DS:397 | confirmed; small-model transfer unverified |
| 28 | Qwen3.5-4B Tau2 75.06 → 61.74 at Q4 | NVIDIA harness | DS:1308 | unverified |

### 2.2 Maths, tools, verifiers, RL, compute

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 29 | gpt-oss-20b AIME25 no tools / Python: low 37.1/57.5, medium 72.1/90.4, high 91.7/98.7 | low-effort length only in a plot | 2508.10925 T3; MR:804 | confirmed; budget unverified |
| 30 | L1-Max 1.5B: AIME25 11.9 @858 tok, MATH 78.3 @**541**; 15.0 / 79.4 @1,059 / 631 | 16 samples, T=0.6 | 2503.04697 T1; MR:802, MR:891-893 | corrected |
| 31 | L1-Max vs non-reasoning GPT-4o at matched budget: AIME25 +1.9 (0.57 problem), OlympiadBench **−1.9**; vs Llama-3.3-70B avg +7.3, AIME24 **−11.0**; L1-Max AIME24 re-measured 27.1 vs 27.3; DLER truncation competitive | one L1 run in both blocks | MR:1086-1124 | confirmed; large-model comparison unreproduced |
| 32 | Qwen3-1.7B non-thinking AIME24 13.4, AIME25 9.8, MATH-500 73.0 at up to 38,912 tokens | | 2505.09388 T20; MR:803 | corrected (not short-budget) |
| 33 | OpenMath-Nemotron-1.5B AIME25: CoT 49.5 vs TIR 39.7 pass@1; TIR unfinished 40.31% vs 12.23%; maj@64 TIR 70.0 vs 66.7 | 32,768 tok | 2504.16891 T7-T8; MR:98-100, MR:805 | confirmed (table no. fixed) |
| 34 | ToRL-1.5B avg 35.9 → 48.5 (+12.6); AIME +16.7 = 5 problems greedy. ZeroTIR (7 benchmarks): 2 calls −0.3, 4 calls +5.7. SimpleTIR collapse was on a **base** model | | 2503.23383; 2505.07773; 2509.02479; MR:815-817 | corrected (scope and noise) |
| 35 | GSM-Symbolic: Gemma2-2b 40.1 → P2 4.5, NoOp 15.7; Gemma2-27b P2 63.4, NoOp 30.0; GPT-4o 88.0, 63.1. NoOp relative drop −61% (2b), −66% (27b) | 8-shot greedy | 2410.05229 T1; MR:166-172, MR:808 | confirmed; **distractor fragility not size-specific** |
| 36 | Training on P1 lowers P2; P2/NoOp training never tested | Phi-3.5-mini | 2410.05229 A.4; MR:809 | corrected ("untested") |
| 37 | Deterministic Horizon: tools 17.2 → 76.1 (Qwen2.5-7B), 18.4 → 78.3 (Llama-3.1-8B) at depth >20; law fitted on 4 points; exact-BFS tool; COI disclosed | single paper | 2606.00376; MR:812 | confirmed with caveats |
| 38 | Edge router 98.3% vs PoT 72.0% vs tool agent 58.7% (Phi-4-mini, 100 prompts × 3, formatted); 8.8× speed is at the **78.0%** point | | 2609.35833; MR:813 | corrected |
| 39 | FinanceReasoning hard (238): GPT-4o CoT 65.6 → PoT 83.6; R1 CoT 83.2 with 742k vs PoT 54k tokens (13.7×); function library 91.6 (LLM-judged) | | 2506.05828 T3; MR:814 | confirmed |
| 40 | ProcessBench F1: prompted Llama-3.1-8B 5.1 (worst); GenPRM-1.5B 57.3 (maj@8 63.4) but **52.8 on GSM8K**; Qwen2.5-Math-PRM-7B 73.5 (82.4 GSM8K); GPT-4o 61.9; ThinkPRM-1.5B binary F1 76.3/75.7 from 1K chains; untrained 1.5B judge 5.0/5.4 | | 2504.00891; 2501.07301; 2504.16828; MR:810, MR:1151-1190 | corrected (only *untrained* small judges fail) |
| 41 | R1-Distill-1.5B AIME-120: W4 −1.9/−2.2; W3-AWQ −18.9 (−81%); W3-GPTQ −7.7; KV4 QuaRot −46.6, KVQuant −1.4. OpenMath 14B int4 −10.0/−6.0, int8 lossless | AWQ/GPTQ, not k-quants | 2504.04823; 2504.16891 T9; MR:345-351, MR:811 | corrected ("no 4-bit KV" → measure) |
| 42 | LFM3-1.7B QAD-Q4_0 80.4 vs PTQ Q4_0 77.9 vs BF16 81.8 (64% of gap closed) | 20B-token QAD | cross-track `distillation.md:999` | unverified here |
| 43 | rStar-Math 1.5B + **7B PPM**: MATH 87.8 (8 traj) / 88.6 (64), AIME24 46.7; gain +5.2 to +37.4 by baseline; same Instruct model 75.8 vs 60.0 in two labs | | 2501.04519; DS:885, MR:818 | corrected |
| 44 | RL ceiling disputed; of 9 public RLVR checkpoints at 3–16K tokens none survives multiplicity correction; small certified crossovers only at 32K | | 2609.22547; MR:1248-1257 | confirmed |
| 45 | JustRL: single-stage GRPO, no KL, 16K cap, monotonic 4,000+ steps; 1.5B 54.87 vs ProRL-V2 53.08 at half the tokens; overlong penalty lowered the plateau | | 2512.16649; MR:1255 | confirmed (one group) |
| 46 | Spurious rewards: Qwen2.5-Math-7B +21.4 random vs +29.1 true (MATH-500); often none on Llama3/OLMo2 | | 2506.10947 abs; MR:820 | confirmed (abstract) |
| 47 | ProRL ~16K H100-h ($32–48K at $2–3/h); JustRL 11,520 A800-h; 1K-cap run ≤~720 GPU-h per 4,000 steps; **T1 buys 1,500–4,400 steps or the ablations, not both** | | MR:1281-1295 | OD upper bound |
| 48 | TinyGSM 1.3B SFT 68.2 vs GPT-3.5 teacher 77.4 (**−9.2** at one sample); 81.5 with 48 samples + 1.3B verifier; SVAMP 75.6 | GPT-3.5 data | 2312.09241; MR:1342-1395 | confirmed; excluded data |
| 49 | Nemotron-Math-v2: teacher **gpt-oss-120b**; licence per row (AoPS 85K CC-BY, StackExchange 262K CC-BY-SA); CC-BY = 22.0% of traces; ≤16K = 88.2%; rows carry `user_name`/`user_url` | | 2512.15489; HF card; MR:821, MR:1403-1424 | corrected ("NVIDIA", "CC-BY files") |
| 50 | CC-BY-only costs <0.7 pts in low-effort TIR; TIR beats no-TIR by +14.75/+21.86/+26.72; gpt-oss-120b traces beat R1-0528 by +17.7 AIME25 on the same problems | Qwen3-30B-A3B student | 2512.15489 T3-T4; MR:1426-1450 | confirmed; 2–4B transfer unverified |
| 51 | Total / active: gpt-oss-20b 20.91B/3.6B; Qwen3-30B-A3B 30.53B/3.3B; Qwen3.5-35B-A3B 35.95B/3.0B; Gemma 4 26B-A4B 25.2B/3.8B; MiniCPM5-2B 2.52B dense; gpt-oss-20b Q4 12.7 GB | HF API | MR:1307-1316 | confirmed |
| 52 | MiniCPM5-2B card: AIME25 = AIME26 = 86.5, HMMT Feb26 63.8, no harness; VibeThinker-1.5B AIME25 74.4 "on par with gpt-oss-20b medium" | vendor | MR:806-807 | unverified |
| 53 | AIME26 vendor cards: Qwen3.5-27B 92.6, Gemma 4 31B 89.2, Qwen3.5-4B 82.7, Qwen3.5-2B 29.0 | settings differ | MR:118-129, MR:826 | unverified |
| 54 | CPU at 2B Q4 (decode 12–18, prefill 45–90 tok/s): 1,500-tok prompt + 60 out 20–38 s; +1,000 out 72–117 s; +16,000 out 15–23 min; maj@64×1k ≥59–89 min | throughput not measured; 4B decodes 6–18 tok/s (cross-track) | MR:150-160, MR:372-378 | arithmetic confirmed; inputs unverified |
| 55 | AIME: one problem 3.33 pts; greedy single-run SE 8.4–9.1 | | MR:215-219 | confirmed |
| 56 | Engines: 23 Excel finance fns; `RATE` Newton+secant (`functions/finance.rs:378`); `solve_rate` (`:~496`); XIRR Newton from 0.1, ≤50 iter, tol 1e-7, bisection; money `Decimal` ≤8 dp; sheets f64; no CONVERT, LINEST, MMULT, t/binomial/Poisson, LAMBDA | repo | MR:415-452, MR:823 | confirmed (paths fixed) |
| 57 | evalexpr AGPL-3.0 from 12.0.0; malachite, rug LGPL | crates.io | MR:488, MR:822 | confirmed |
| 58 | ARCHER: +5.34 AIME25 over the best tool baseline (not +26.66) | | 2611.18494 abs; MR:824 | corrected |
| 59 | Verifier cost: 2,771–4,877 tok/answer = 2.6–6.8 CPU-min; offline per 500K traces: discriminative 4–10 GPU-h ($8–31), generative 77–339 GPU-h ($154–1,016) | GPU throughput assumed | MR:1209-1224 | OD |

---

## 3. Recommendations as concrete design decisions

**Runtime**

- **D1. The model never produces a figure.** Every shown number comes from user input or an engine result; prose may only quote (MR:479-481, DS:328).
- **D2. Closed, grammar-constrained maths tools** wrapping existing engines (MR:461-477): `math.eval` (needs `eval_at(sheet, cell)`), `math.solve`, `fin.loan`, `fin.npv/irr/xirr`, `fin.growth`, `fin.goal`, `fin.debt_plan`, `fin.budget`, `tax.estimate`, `fx.convert`, `date.diff/add/business_days`, `stats.describe`, `data.query/summarize`. Every convention (rate period, timing, inclusive flag, sample vs population, day-count) is a **required field**; results carry `value` (Decimal string for money), unit/currency, `steps: [MathLine]` and echoed assumptions for an editable "show math".
- **D3. Reason first, constrain only the tool-call span**; measure with grammar on and off (2408.02442, CRANE; MR:877, DS:963).
- **D4. Number-provenance guard** blocks or replaces any prose number not found in inputs or tool results (MR:479-481; design logic, unmeasured).
- **D5. Deterministic fast path** for percentages, units, date arithmetic, simple TVM; the model runs only when the parser abstains (MR:516-522).
- **D6. Engine sanity checks and tie-outs** (MR:524-533): schedules end at zero; IRR/XIRR report sign changes and **all roots or "no IRR"**; effective ≤ top marginal rate; sheets XIRR = finance XIRR after minor-unit rounding.
- **D7. Engine gaps** (MR:440-452): Brent `math.solve` generalising `solve_rate` (~150 lines), multi-root IRR scan, `eval_at`, units table or `fend-core`, `statrs`, `nalgebra`. Numeric only; no CAS. Avoid evalexpr, malachite, rug.
- **D8. No runtime learned verifier, MCTS or long thinking**; execution-equivalence voting k ≤ 3–4 only when idle (25–50 s at 2B; MR:1374).
- **D9. The Rust policy layer is the primary injection defence**; trained robustness is secondary and unproven below 7B (DS:399, DS:642).

**Data generation**

- **D10. One dev-only `emp-datagen` crate**: WorldSampler → TaskPlanner → Oracle (real engines) → Renderer → Adversary → Verifier → Splitter (DS:257-314). AppMath is a family in it (replacing MR's "small JSON CLI", MR:565). Crate creation is a cross-team request; ship db_query, sheets_formula and chains first (DS:260, DS:644).
- **D11. Renderer = canonical slot grammar + per-field lexicons + filtered paraphrase.** Lexicons first (AutoQA's largest lever); keep a paraphrase only if the v0 model's parse executes to the gold result; track discard rate; always mix rendered with paraphrased (DS:1215-1222).
- **D12. Canonical gold programs** (normalised `QuerySpec` and calls) produced by the engine (DS:1223-1225).
- **D13. Coverage grid** over 229 (type, op) cells and 238 functions; ≥300 positives and 50 negatives per tool; ≤0.5% per template; weak-cell boosting (DS:341-344).
- **D14. ~32% negatives**: invalid (type, op) pairs, `FormulaError` spans, empty results, ambiguous property names, irrelevant tools in prompt, should-not-act, product injection carriers (cells, blocks, CSV/OFX/QIF memos, imports, calendar text) (DS:384-400, DS:1382).
- **D15. AppMath perturbations** P0/P1/P2/NoOp and convention flips, as an ablation (evidence untested; MR:567-569, MR:809).
- **D16. Targets are programs plus an explanation quoting engine values**, rejection-sampled by execution; after a first SFT round prefer the student's own correct traces (MR:571-576).
- **D17. Per-sample gates** (DS:533-540): re-execution with goal predicates and collateral diff; paraphrase round trip; no digits in model prose except quoted results; SPEC §11 schema validity; dedup/decontam; manifest. Verify actions; skip CoT-text filtering.

**Evaluation**

- **D18. Splits by construction** `hash(template_family, world_seed, paraphrase_family)` plus a compositional split and a held-out-function split (~10% seen only in docs) (DS:455-458).
- **D19. Human-written eval built Genie/Schema2QA-style**: writers see the feature list, then write without it; never paraphrase template output (DS:1226-1228). Size from §2 row 23; 20–40 writers × 30–60 prompts (DS:1452).
- **D20. Pre-registered paired gate** (DS:1420-1436): pilot-estimated discordance and design effect, cluster bootstrap B ≥10,000, exact McNemar secondary, Holm over secondaries, non-inferiority −2 pts on gated general metrics, best-elicitation baselines (DS:1258-1264), generated-vs-human gap every release.
- **D21. Maths regression on fresh sets** (AIME26, HMMT Feb26, held-out AppMath templates) with avg@k and CIs; no goals from vendor tables (MR:651-653).

**Training**

- **D22. v1 = post-training only** on the vendor instruct checkpoint; no pretraining, tiny curated SFT or ungrounded self-play (DS:428-431).
- **D23. SFT**: single epoch, difficulty ladder, negatives interleaved from the start, stop scaling when the general regression set drops (DS:526-528); traces ≤4K tokens, ≤4 tool calls (MR:584); general replay (share unresolved, §5 #9).
- **D24. Public maths data**: Nemotron-Math-v2 `data_source` = AoPS rows only, low/medium modes, TIR first, ≤4K, user fields dropped; OpenMathReasoning short subset (MR:1454-1460). Ablate mapping Python TIR onto the closed grammar vs dropping it (MR:1462-1467).
- **D25. RL after SFT**: JustRL-like single stage, no KL, 1–2K cap with truncation (L1 reward only as ablation), pool at pass rate (0, 1) (generator holds 0.2–0.8), teacher-guided curriculum for zero-success items, 10–15% negatives, mandatory random-reward control on Qwen bases, process-level goal predicates, paired pass@1/pass@k reporting (MR:1268-1298, DS:520, DS:529). Ablations 200–500 steps in T0/T1; main run first T2 item.
- **D26. Offline verifiers per data type**: engines for AppMath outcomes; GenPRM-7B (MIT; preferred over Qwen2.5-Math-PRM-7B, which carries a "Built with Qwen" notice) for GSM-level steps; ThinkPRM-1.5B (Apache-2.0) or GenPRM-7B for competition traces; discriminative first (MR:1213-1234).
- **D27. Source tags** in any anneal with a ~10% untagged cooldown (MeCo); in SFT only as an ablation (DS:1318-1322).
- **D28. No CC-BY-NC checkpoints** (ProRL 1.5B); JustRL checkpoints are Apache-2.0 (MR:1277-1280).
- **D29. Quantisation gate on the shipped GGUF**: Q6_K/Q8_0 where VRAM allows; QAD to Q4_0 if needed; measure KV type on AppMath; never Q3 (MR:983, DS:1314-1317).
- **D30. Inline tier**: no mid-training, short tasks (autocomplete, rewrite, categorise, dates), ≤1k context, tool choice and argument filling only, LoRA acceptable (DS:332-337, DS:438, MR:587).

---

## 4. Corrections and overclaims removed

**data-synthesis.md**
1. Arithmetic-SFT "+13" dropped as evidence of capability; it is elicitation recovery (DS:883, DS:1253-1256).
2. "+25 to +45, strong evidence" relabelled **unmeasured**; TinyAgent supports magnitude only on same-generator evals and shows parity (DS:914, DS:936, DS:1372-1380).
3. "60–80% of the gain transfers to human prompts" replaced by AutoQA's 5–7-pt training gap and Genie's ~25-pt eval gap (DS:860, DS:1229-1232).
4. Knowledge gap 10.6–11.2× → 8.5× vs MoE gpt-oss-20b; 3.8× at 4B (DS:861-866, DS:1294).
5. PRISM "RL only works after it" and MidTool ">10" softened; v1.1 gain cut to 0–5 and judged undetectable at n=500 (DS:893-894, DS:1476).
6. v1.1 rule used a single-proportion CI for a two-model difference; replaced by a paired clustered pre-registered test (DS:873-877).
7. s1 "inside noise" holds only for 59K vs s1K; "does not transfer to 1–2B" is extrapolated from 3–7B (DS:890-891).
8. rStar-Math 87.8 needs 8 trajectories, not 64 (DS:885).
9. FinePhrase supports cost, not paraphrase fidelity; throughput lowered (DS:906, DS:915).
10. OLMo 2, Llama 3 anneal and domain-upsampling evidence is in-distribution, selection-biased or at 40–100× our scale (DS:895-897).
11. LoRA "forgets less, not none" (DS:943); cell counts and pool size fixed (DS:913, DS:944).
12. Paraphrase filter made mandatory; lexicons, canonical programs, mixing and a precision gate added; source tags upgraded (DS:1152-1168).

**math-reasoning.md**
1. L1 token figures fixed (MATH 78.3 at 541 tokens) (MR:802); Qwen3-1.7B non-thinking is not a short-budget result (MR:803).
2. "Small models are poor step verifiers" refuted for trained verifiers; 5.1 was the worst prompted critic (MR:810, MR:1236-1238).
3. "No 4-bit KV" → measure; −46.6 is QuaRot-specific (MR:811).
4. "P1 training does not fix P2" → P2/NoOp training untested; NoOp fragility hits 27B too (MR:808-809).
5. Router 8.8× speed belongs to the 78% point (MR:813); ZeroTIR, SimpleTIR and ToRL-AIME claims narrowed (MR:815-817).
6. rStar-Math "+20 to +35" → +5.2 to +37.4; ARCHER +26.7 → +5.34 (MR:818, MR:824).
7. RL ceiling "earlier at 1–2B" → disputed, irrelevant at pass@1 ≤8K (MR:819, MR:1263-1266).
8. MiniCPM5-2B is 2.52B, vendor-only, identical AIME25/26, vs MoE comparators with 3.3–3.6B active (MR:807, MR:851-854).
9. Nemotron-Math-v2 teacher and licence structure fixed (MR:821, MR:1452-1460).
10. TinyGSM "beats teacher" only at 48× samples (MR:1390-1394).
11. "No technique closes the AIME gap at equal budgets" → budgets unknown; "yes in task outcome" for app maths → plausible, untested vs a 20B with the same tools (MR:830-837).
12. Default length control switched to truncation; T1 cannot fund ablations and a main run (MR:1136-1140, MR:1289-1296).

---

## 5. Contradictions

**Within and between the two files**
1. **Two generators**: DS's `emp-datagen` vs MR's AppMath "JSON CLI" (MR:565). Merge.
2. **Paraphrase check**: MR re-solves paraphrases with "teacher plus engine" (MR:570-571); DS (GF) uses the AutoQA student-parse round trip (DS:1215-1218). Use the evidenced one (AutoQA).
3. **Paraphrase multiplicity**: MR 2–4 per item; DS 3–8 per frame for 30–50% of instances (DS:503). Unmeasured; ablate.
4. **Gain estimates**: in-domain +25–45 (DS) vs +10–30 (MR); RL +3–8 (DS) vs +5–15 (MR). All OD; none should be a plan target.
5. **Maths corpora licences**: MR lists FineMath (ODC-BY) and NuminaMath-1.5 (Apache-2.0) as usable (MR:546, MR:554); DS flags FineMath for counsel (Llama-3.1-70B selection labels) and NuminaMath-1.5 as unresolved (DS:473, DS:489). MR also flags AoPS upstream copyright (MR:543), which touches the AoPS rows GF.6 recommends. Take the stricter position until counsel rules.
6. **Verifiers**: MR body bans learned verifiers (MR:389); GF permits them offline only; DS bans an LLM judge as sole reward (DS:228). Consistent after GF.

**With other tracks**
7. **Model size**: brief says 1–2B; `base-models-2026.md:37` sets Qwen3.5-4B default (runner-up MiniCPM5-2B, 2.52B). DS body assumes 1.882B; MR assumes a 1.7–2B student and 12–18 tok/s decode, while Qwen3.5-4B decodes 6–18 tok/s on CPU (cross-track), so MR's latencies could be up to ~2× worse; `training.md:354` self-distils replay from Qwen3.5-2B.
8. **Replay share**: DS cites "20–30% general replay (training.md §7.2)" and plans ~20% (DS:431, DS:518); `training.md:354` plans ≈4% self-distilled replay, with public tool data 22.1% (`training.md:750`). Decide explicitly; ablate ~4% vs ~20%.
9. **Long-thinking time**: MR says 15–75 min for 16–82K tokens; at 12–18 tok/s, 82K takes 76–114 min (`test-time-compute.md:755`, `benchmarks-honesty.md:30`).
10. **RL pricing**: `rl-verifiable.md:582` prices ProRL-scale T3 at ~$80,000 ($5/h); MR prices ProRL at $32–48K ($2–3/h). Same GPU-hours, different rates.
11. **"No on raw intelligence"**: DS says no 1–2B reaches gpt-oss-20b's MMLU range (DS:614); `benchmarks-honesty.md:22` reports Qwen3.5-4B beating gpt-oss-20b on MMLU-Pro by +4.3 (vendor card). Not a direct conflict (4B, vendor), but the boundary moves at 4B.
12. **KV cache**: MR (FC) says measure; `quantization-intelligence.md:68` says keep f16 KV for Qwen3.5-2B. Compatible: f16 default.
13. **Beat-20B target**: `distillation.md:650`, `:1380` target "2B specialist ≥ schema-prompted gpt-oss-20b in our harness", never "beats a fine-tuned 20B". Both files agree after GF.

---

## 6. Risks and open questions

**Risks**
1. **Template artefacts / coverage illusion**: generated splits overstate real accuracy (Genie −25). Only human-written and compositional splits gate releases (DS:636-637).
2. **Silent wrong-formula answers** computed exactly; NoOp fragility persists at 27B. Mitigate with required assumptions, editable "show math", sanity checks, preview.
3. **Underpowered gates**: at n=500 a true +3 read −0.8 in simulation (DS:1418). People time for 600–1,800 human items is the binding cost.
4. **Licence chain**: Llama-annotated selections, NVIDIA's terminable agreement (14-day deletion; keep shards separable, DS:965), CC-BY-SA rows, AoPS copyright, Qwen PRM notice, gpt-oss usage policy (unverified).
5. **Forgetting**, worst for a base-checkpoint anneal that discards vendor alignment (DS:414-424); replay share unresolved.
6. **Quantisation** losses on knowledge and agentic accuracy (Qwen3.5-4B Tau2 −13 at Q4, unverified).
7. **Small-model RL fragility**: earlier self-play collapse, Qwen spurious-reward gains, TIR overuse and 40% unfinished solutions at 1.5B.
8. **Single-paper evidence** behind several decisions: Deterministic Horizon, edge router, AutoQA/Genie (one lab, pre-LLM), JustRL, Physics 3.3, TinyAgent/Octopus (inferred n).
9. **Engineering load**: 8–9 generator families plus engine additions in shipped crates.
10. **Privacy**: dogfood prompts need consent and never enter training by default (DS:643).

**Open questions (need measurement)**
1. LLM-era generated-vs-human gap for closed-schema tool use at 2–4B — the most valuable pilot number (DS:1588).
2. Do round-trip filtering, lexicons and canonical programs keep their pre-LLM gains with a pretrained 2–4B model?
3. Does RL at a 1K cap on AppMath plateau before 1K steps (MR:1545-1546)?
4. gpt-oss-20b's low-effort token use (no matched maths comparison exists without it; MR:1549).
5. Share of Nemotron-Math-v2 AoPS low-mode rows ≤4K tokens (needs the 3.12 GB parquet; MR:1541).
6. Map or drop Python TIR traces (MR:1548); PRM accuracy on AppMath-style steps (~200-item engine-labelled set; MR:1544).
7. Does injection training transfer to 1–4B with grammar-constrained decoding (DS:652)?
8. Real `emp-datagen` CPU throughput and rephraser throughput (DS:651).
9. Does Physics 3.3's int4 loss apply to llama.cpp k-quants and fine-tuned instruct models?
10. Does CC BY-SA ShareAlike reach weights (legal; MR:1551)? Real mix of maths requests without telemetry (MR:668)?

---

## 7. Decisions only the owner can make (recommended default in bold)

1. **Flagship size.** Brief: 1–2B; base-model track: 4.21B default (fits 6 GB, knowledge gap 3.8× vs 8.5×). **Default: Qwen3.5-4B as the agent model; 1–2B as the inline / low-RAM tier and laptop student; describe the product as "1–4B".**
2. **Public "beats 20B" claim.** **Default: only "beats schema-prompted gpt-oss-20b on in-app task success, in our harness, in a 2–4B memory footprint", after a pre-registered paired test reporting active parameters, memory, samples per answer and quantisation. Never "smarter than 20B" or "beats 20B at maths".**
3. **"Complex maths" ambition.** **Default: product maths = app maths through the engines (exact computation by construction; task accuracy limited by reading and convention choice, MR's untested target 90–97% on clean and 75–90% on P2/NoOp items, measured on held-out AppMath); AIME/HMMT only as regression checks; no runtime long thinking.**
4. **Human-eval budget (people time).** **Default: ~1,000 independent human-written in-domain items per tier for v1 gates; ~1,200–1,800 if the 20B claim is wanted; 20–40 writers who never see templates; consented dogfood only, never trained on.**
5. **Compute budget.** **Default: data Tier B (~$300–900; DS:547); RL T0 (~$30) and T1 ablations ($800–1,600); main RL run at T2 (~$4,800) only if T1 shows headroom; no T3; no anneal in v1.**
6. **v1.1 anneal.** **Default: not run unless the human eval reaches ≥1,742 items and a pilot shows a plausible gain above the MDE.**
7. **Licence posture.** **Default: CC-BY-only maths traces; exclude Llama-3-generated data, OpenAI/Gemini/Anthropic outputs (TinyGSM, TinyAgent, GPT-5-mini data), CC-BY-NC checkpoints; hold FineWeb-Edu/FineMath/Stack-Edu and Nemotron-CC until counsel reviews; use DCLM-baseline, Cosmopedia, smoltalk2 Apache subsets, OpenThoughts3; counsel before any public weights.**
8. **Public weights vs app-only.** **Default: app-only first release; filter data with GenPRM-7B (MIT) so no Qwen notice is inherited.**
9. **Shipped precision.** **Default: Q6_K (or Q5_K_M) on 6 GB GPUs; QAD-Q4_0 on CPU laptops only if measured loss is within the non-inferiority bound; f16 KV unless measured otherwise; never Q3.**
10. **1.0 groundwork.** **Default: none for AI in 1.0; schedule multi-root IRR/XIRR warnings, Goal Seek, XIRR tie-outs and `eval_at` for 1.1 as user features after approval; start the dev-only generator crate after 1.0 ships.**
11. **Autonomy on financial data.** **Default: never write without a preview; answers only quote engine values; injection defence in the Rust policy layer.**

---

## 8. Merged technique ledger (post-GF)

Gains for the 1–4B model in this app; our estimates unless a source is named. Data tiers A/B/C: DS:542-548; RL T0–T3: `rl-verifiable.md:579-582`.

| # | Technique | Expected gain (range) | Evidence after FC/GF | Cost | Tier | Verdict |
|---|---|---|---|---|---|---|
| 1 | Engine-backed closed tool surface; model never computes | computation errors ≈0; task gain +20–40 hypothesised, unmeasured | direction strong (7–8B, 3.8B formatted, GPT-4o scale); size unverified | 2–4 eng-weeks | both | **Adopt** |
| 2 | Number-provenance guard | no model-made figure shown | design logic | days | both | **Adopt** |
| 3 | Deterministic fast path | near-exact on covered asks; ms latency | one paper, formatted inputs | 1–2 weeks | system | **Adopt** |
| 4 | Engine-grounded generator (incl. AppMath) → SFT on verified programs | large on generated splits; human gap unmeasured (Genie −25, AutoQA −6.4) | direction strong; magnitude moderate (TinyAgent parity) | eng-weeks, CPU | both | **Adopt** |
| 5 | By-construction splits + semantic decontam + paired clustered gate + best-elicitation baselines | prevents illusory +10–22 | strong | low + writers | both | **Adopt** |
| 6 | Filtered paraphrase + per-field lexicons | +8.3 / +13.9 (AutoQA); unfiltered −9.8 | moderate (pre-LLM, one lab) | ~$75–140 per 1B tok | both | **Adopt** (filter mandatory) |
| 7 | Mix rendered + paraphrased | +9 to +16 on realistic inputs | moderate (Genie) | ~0 | both | **Adopt** |
| 8 | Canonical gold programs | +4.7 to +8.0 | moderate (Genie) | low | both | **Adopt** |
| 9 | Re-execution verification of action samples | +3 to +10 vs unverified | moderate; no gain filtering CoT text | low | both | **Adopt** |
| 10 | Coverage grid, template cap, weak-cell boosting | +3 to +8 | moderate (KITE) | low | both | **Adopt** |
| 11 | Hard negatives, should-not-act, injection carriers, irrelevant tools | −50–80% wrong actions; −50–90% injection ASR (relative) | moderate; small-scale unverified | low | both | **Adopt** |
| 12 | Engine sanity checks + tie-outs | catches part of wrong-formula errors | logic | 1–2 weeks | both | **Adopt** |
| 13 | General replay in SFT | protects −1 to −5 general pts | strong (proxy caveat) | low | both | **Adopt** (ablate 4% vs 20%) |
| 14 | Precision gate, Q6_K/Q8_0, QAD if Q4, measure KV, no Q3 | avoids −2 to −19 (weights), up to −46.6 (KV) | strong, method-specific | low; QAD ~T1 | both | **Adopt** |
| 15 | RLVR after SFT (JustRL-like, 1–2K cap, truncation, pass-rate pool, negatives, random-reward control) | +3 to +15 pass@1 beyond SFT, unmeasured | moderate | T0/T1 ablations; main T2 | agent | **Adopt** (staged) |
| 16 | Source tags with MeCo cooldown | +1.0 at 1.6B pretraining; SFT unknown | moderate, independent direction | ~0 | agent | **Adopt if any anneal**; SFT pilot |
| 17 | Reason-then-constrain | protects reasoning; size unknown | weak-moderate | low | agent | **Pilot** |
| 18 | Offline verifiers per data type | cleaner data; size unknown | moderate | $8–1,016 per 500K traces | offline | **Pilot** |
| 19 | Public short maths traces (Nemotron AoPS TIR ≤4K, OpenMathReasoning short) | maths regression protection; 0–3 reasoning | moderate (30B-A3B) | low | agent | **Pilot** |
| 20 | Execution-equivalence voting k ≤ 3–4, idle only | +3 to +8 ambiguous tasks | moderate | 25–50 s CPU | agent | **Pilot** |
| 21 | Perturbation curriculum (P2/NoOp, conventions) | unknown (0–10 guess) | untested | in generator | both | **Pilot** |
| 22 | Teacher multiplicity; 1–2 question sources | +1 to +4 | moderate | teacher tokens | agent | **Pilot** |
| 23 | Checkpoint merging (CoT+TIR, souping) | +0.5 to +2.3 | weak-moderate | very low | agent | **Pilot** |
| 24 | LoRA inline adapters | below full FT; forgets less | moderate | very low | inline | **Pilot** |
| 25 | Domain anneal on base (v1.1) | 0 to +5; undetectable at n=500 | weak for our bases | $176–419 + rebuild | agent | **Skip** v1 |
| 26 | Book-organised worked-example docs | +0.5 to +1.5 in an anneal | weak-moderate | low | agent | **Skip** |
| 27 | L1/LCPO length reward | ≈ truncation | moderate, single paper; DLER | in RL | agent | **Skip** as default |
| 28 | LESS / Rho-1 selection | 0 to +3 | mixed / weak | medium | agent | **Skip** |
| 29 | Learned challenger for new chains | 0 to +3 compositional | weak; small models collapse earlier | high | agent | **Skip** (v2) |
| 30 | Long reasoning-trace SFT | 0 to +3; length blow-up | weak-moderate | medium | agent | **Skip** |
| 31 | PRM + MCTS at runtime | +5 to +37 MATH | strong research; ≥59–89 CPU-min | very high | — | **Skip** |
| 32 | Long thinking (16–82K) at runtime | +30–60 AIME (vendor) | vendor; 15–114 CPU-min | — | — | **Skip** |
| 33 | Tiny curated SFT (LIMO/s1) | −5 to +2 | strong negative at 3–7B | low | — | **Skip** |
| 34 | Ungrounded self-play | negative | strong negative | — | — | **Skip** |
| 35 | Pretraining / procedural warm-up | n/a (~$250k at 1.7B) | inapplicable | — | — | **Skip** |
| 36 | Symbolic algebra (CAS) | ~0 for app maths | no permissive pure-Rust CAS | high | — | **Skip** |

---

## 9. Can a 1–2B model beat 20B-class models here? (corrected)

**Only in one narrow, testable setting.**

- **In-app task success in our harness: plausible, unmeasured.** A trained small model plus exact engines may beat a 20B-class model *prompted* with the same tool schema, grammar and context, on held-out human-written in-domain tasks. The literature shows only **parity** for ≤2B models, on same-generator evals (TinyAgent +0.98, p≈0.59; Octopus v2 +2 of ~210 items). No source shows a ≤2B model significantly beating a 20B-class or frontier model. A 20B fine-tuned on the same data would be expected to win. Evidence required: pre-registered paired cluster bootstrap; gpt-oss-20b at its best effort, with and without the grammar; ~626–940 independent human items for a 5-point margin (~1,190–1,790 clustered); report active parameters, memory, samples per answer, quantisation and the generated-vs-human gap.
- **Raw knowledge: no.** ~8.5× less storable knowledge than gpt-oss-20b at 1.88B; ~3.8× at the 4.21B default; post-hoc int4 may widen it. Data choice changes which facts are stored, not how many.
- **Competition maths at product budgets: no.** ~12–15 AIME25 at ~1k tokens vs gpt-oss-20b low 37.1 (57.5 with tools). L1's matched-budget win is against *non-reasoning* models, by under one AIME problem, and reverses on AIME24 and OlympiadBench.
- **Long thinking: vendor claims only** (MiniCPM5-2B, really 2.52B; VibeThinker-1.5B), unreproduced, against MoE comparators with 3.3–3.8B active, at 15–114 CPU-minutes per answer.
- **App maths with engines: plausible, unmeasured.** Arithmetic error vanishes; misreading and convention choice remain. Claim only after matching a 20B *with the same tools* on held-out AppMath P2/NoOp.
- **Honest framing:** "20B-class results on our in-app tasks in a 2–4B memory footprint." gpt-oss-20b needs 12.7 GB at Q4 and does not fit 6 GB; per token it uses 3.6B active (~1.4× a 2.5B dense model).

**Overclaims removed by the fact-checkers:** the "+13 GSM8K at 1.7B" anchor (elicitation); TinyAgent/Octopus as "beating" GPT-4-class models (parity); the 10.6–11.2× capacity ratio (8.5×; 3.8× at 4B); rStar-Math 1.5B "MATH 88" without its 7B PPM and 8–64 trajectories; MiniCPM5-2B as "2B beats 30B" (2.52B vs 3.3B active, vendor-only); "yes in task outcome" for app maths (system vs bare model); "no technique closes the gap at equal budgets" (budgets unknown); TinyGSM "beats its teacher" (48× samples); ARCHER "+26.7" (+5.34).
