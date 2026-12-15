# Benchmarks and honesty: what "a 1–2B model that beats 20B models" can truthfully mean

Dimension: **benchmarks-honesty**. Written 2026-12-15. Reviewer stance: senior ML researcher, adversarial toward our own claims.

**Evidence markers used throughout**

| Marker | Meaning |
|---|---|
| **[V]** | Read in this session from a primary source: a model-card README (cached under `work-benchmarks-honesty/dl/` or `models2026/raw/cards/`) or a paper abstract from the HF papers API (`work-benchmarks-honesty/papers/<id>.json`). |
| **[S]** | From a search summary or secondary page. Not checked at the primary source. Treat as unverified. |
| **[P]** | Taken from earlier research files in this directory (`base-models.md`, `evaluation.md`, `training.md`, `models2026/*`). Those files cite their own sources. |
| **[D]** | Our own derivation. The arithmetic is shown, and the scripts are in `work-benchmarks-honesty/calc/`. |

Every benchmark number below is the **authors' own** (vendor-run) unless it is marked independent. Almost no number in this file comes from an independent reproduction. That gap is itself the main finding.

---

## 0. Answer first

1. **"Beats 20B" is not one claim.** A credible version must name four things: the comparator and its setting, the benchmark family, the harness, and the quantisation. Remove any of the four and the statement cannot be checked. Vendor numbers for the *same* model differ by up to 27 pp across harnesses (§5.7).
2. **Small models already match or beat *2025-era* 20B-class models on several families.** These are verifiable reasoning (math, some code), instruction following and function calling.
   - Qwen3.5-4B beats gpt-oss-20b on MMLU-Pro by +4.3 and on AA-LCR by +26.3, on the same Qwen card [V].
   - 2B models are close on GPQA and math. MiniCPM5-2B scores 70.2 on GPQA-D (an Artificial-Analysis-sourced number) against 71.5 for gpt-oss-20b [V].
   - 1.7–2B models lead some 9–35B models on BFCL v4. LFM3-1.7B scores 71.39 vs Qwen3.5-9B at 62.83 on the LFM3 card [V]. MiniCPM5-2B scores 66.6 (vendor) vs Qwen3.6-35B-A3B at 65.00 on the LiquidAI card [V]; these come from different harnesses.
3. **No 1–2B model comes close to *late-2026* 20B-class models on general "raw intelligence".** Those models are Qwen3.6-35B-A3B, Qwen3.8-27B, Gemma 4 26B-A4B and Gemma 4 31B, and probably Qwen4-35B-A3B. On Google's own card, Gemma 4 E2B trails Gemma 4 26B-A4B by 23–51 pp on every reasoning, agentic and knowledge row [V]. Qwen3.5-2B trails Qwen3.6-35B-A3B by roughly 20–70 pp on GPQA, HMMT and LCB across the two Qwen cards [V].
4. **The gap is structural on knowledge and long-horizon agentic work, and post-training will not close it.**
   - Knowledge capacity is about 2–3.6 bits per parameter [V: 2404.05405, 2505.24832]. A 2B model therefore holds about 4–7 Gbit of facts against 42–76 Gbit for a 21B model, a 10.5× ratio [D].
   - On Gemma 3, SimpleQA rises from 2.2 to 10.0 across 1B→27B [S, Gemma 3 card]. Small models score 7–16% accuracy on AA-Omniscience [V, LFM3 card].
   - SWE-bench Verified: 2B models score 0.4–46 against 52–75 for 27–35B models [V].
5. **Small-model math scores rely on token budgets the product cannot afford.** Qwen3.5-2B's competition-math numbers allow 81,920 output tokens [V]. At 12–18 tok/s that is **76–114 minutes per problem** on the target CPU [D]. A "beats 20B at math" claim measured at that budget says nothing about the shipped product.
6. **What we *can* honestly aim to show:**
   - **(a) In the app domain**, with tools, grammar constraints and Rust-computed numbers, our 1–2B system beats off-the-shelf 20B-class models in the same harness at the same quantisation, using paired tests with pre-registered thresholds. This is plausible: domain-tuned small models lead larger general models by 8–20 pp on tool benchmarks (§3.5). It is unproven until we run it.
   - **(b) On fixed general sets**, we are non-inferior to gpt-oss-20b, Qwen3-30B-A3B-2507 and Gemma 3 27B on fresh math at a matched budget, IFBench, BFCL v4 and When2Call.
   - **(c) We fit where they cannot.** Weights take 1.0–1.4 GB against 12.7–21.2 GB at Q4 [D].
   - We should claim nothing about general intelligence, knowledge or agentic coding versus contemporary 20B-class models.
7. **Our edge is the data and the system, not the parameter count.** The honest control is "training on the test task" [V: 2407.07890]: fine-tune a comparator on our own training data. That comparator would probably beat us. Our public wording must therefore say "versus off-the-shelf models". We should also publish the fine-tuned-comparator result as a sensitivity analysis.
8. **Statistics bound what is detectable.** A paired test for a 5 pp difference needs about 312–940 items. Showing non-inferiority within 3 pp needs about 870–1,750 paired items [D]. GPQA-Diamond (198 items) and AIME (30 items) cannot separate models closer than about 6–16 pp (§5.4). The app suite therefore has to carry the headline claim.

---

## 1. Scope, method and limits of this review

- **Builds on, and does not repeat:**
  - `base-models.md`: candidate selection and the licence fact-check.
  - `evaluation.md`: the app-suite design, Wilson tables, gates and contamination controls.
  - This file adds the *comparative* question (versus 20B-class models) and the honesty protocol.
- **Sources actually read:**
  - About 70 HF model-card READMEs: 20 in `dl/` and the rest in `models2026/raw/cards`.
  - About 65 paper abstracts through the HF papers API.
  - GitHub READMEs for MathArena, LiveBench, sober-reasoning and compute-optimal-TTS.
- **Access limits:**
  - arxiv.org and export.arxiv.org were unreachable from this container. Paper claims therefore come from **abstracts** plus model cards, not full-text tables. Section and table numbers for papers could not be checked, and I cite arXiv IDs only.
  - artificialanalysis.ai was unreachable, so all Artificial Analysis (AA) numbers are [S].
  - The shared WebSearch budget ran out mid-review. Some late leads could not be followed (§8).
  - MathArena per-problem outputs (76.7 MB parquet) exceeded the download limit. I did not re-score anything.
- **Not done:** no model was run. With no GPU and a light CPU budget, every comparison here is of published numbers. The protocol in §6 exists to replace them.

---

## 2. Who is "20B-class" in December 2026

Total parameters set knowledge capacity and RAM footprint. Active parameters set per-token compute. Most current "20–35B" comparators are **MoE models with roughly 3–4B active parameters**. So "a 2B beats a 30B" is often, in compute terms, a 2B-versus-3B comparison. Say so whenever the claim is made.

| Comparator | Released | Total / active | Q4_K_M weights [D] | Fits a 16 GB laptop? [D] | Licence [V] | Teacher-usable? [P] |
|---|---|---|---|---|---|---|
| gpt-oss-20b | 2025-08-05 | 21B / 3.6B [V] | 12.7 GB (vendor: "runs within 16GB" in MXFP4 [V]) | yes, tight | Apache-2.0 | yes |
| Qwen3-30B-A3B-Thinking-2507 | 2025-07 | 30.5B / 3.3B | 18.5 GB | no | Apache-2.0 | yes |
| Mistral Small 3.2 (24B) | 2025-06 | 24B dense | 14.5 GB | marginal | Apache-2.0 | yes |
| Magistral Small 1.2 (24B) | 2025-09 | 24B dense | 14.5 GB | marginal | Apache-2.0 | yes |
| Gemma 3 27B | 2025-03 | 27B dense | 16.4 GB | no | Gemma terms | check |
| Seed-OSS-36B | 2025-08 | 36B dense | 21.8 GB | no | Apache-2.0 | yes |
| Nemotron-3-Nano-30B-A3B | 2025-12 | 30B / 3.5B [V] | 18.2 GB | no | NVIDIA Open Model Licence | check |
| GLM-4.7-Flash | 2026-01 | ~30B / ~3B | ~18 GB | no | MIT | yes |
| Qwen3.5-27B / 35B-A3B | 2026-02 | 27B dense / 35B, 3B active | 16.4 / 21.2 GB | no | Apache-2.0 | yes |
| Gemma 4 31B / 26B-A4B | 2026-03 | 31B dense / 25.2B, 3.8B active [V] | 18.8 / 15.6 GB | no / marginal | Apache-2.0 per card metadata [V] | yes [P] |
| Qwen3.6-27B / 35B-A3B | 2026-04 | 27B dense / 35B, 3B active | 16.4 / 21.2 GB | no | Apache-2.0 | yes |
| Qwen3.8-27B | 2026-08-05 [P] | 27.8B dense [P] | 16.9 GB | no | Apache-2.0 | yes (primary teacher in `training.md`) |
| LFM2.5-24B-A2B | 2026-10-12 | 24B / ~2B active | 14.5 GB | marginal | LFM 1.0 (revenue cap) | restricted |
| Qwen4-35B-A3B | 2026-12-03 [V] | 35B / 3B active, plus a 20B n-gram embedding and 2B MTP; 56.8B stored [V] | 21–34 GB (depends on whether the n-gram table is quantised or offloaded) | no | Apache-2.0 [V] | yes |

**Arithmetic [D]** (`calc/arith.py`). Weights only, with no KV cache. Q4_K_M ≈ 4.85 bits/weight and Q5_K_M ≈ 5.69. These are llama.cpp's typical effective bits per weight and are an assumption, not measured here.

```
2.0B x 4.85/8 = 1.21 GB     1.7B -> 1.03 GB    4B -> 2.43 GB
21B  x 4.85/8 = 12.7 GB     (all-MXFP4 lower bound 21 x 4.25/8 = 11.2 GB; vendor says <= 16 GB)
35B  x 4.85/8 = 21.2 GB     27.8B -> 16.9 GB   25.8B (Gemma4 26B-A4B incl. vision) -> 15.6 GB
Bytes read per decoded token (bandwidth proxy) = active params x 4.85/8:
  dense 2B 1.21 GB | Qwen3.6-35B-A3B (3B act.) 1.82 GB -> 0.67x our speed | gpt-oss-20b 2.18 GB -> 0.56x
  Gemma4-26B-A4B 2.30 GB -> 0.53x | Qwen3.8-27B dense 16.9 GB -> 0.07x
```

**Consequence [D].** On a 32 GB machine, a 30B-A3B MoE decodes at roughly 0.5–0.7× the speed of our 2B model. That makes it a realistic alternative for a power user. The defensible product advantage is **footprint**: 1–1.4 GB against 12–21 GB, alongside the app, on 8–16 GB machines and on battery. It is not speed or intelligence. Any marketing that implies the 20B model is "too slow to run locally" is only true for dense 27–31B models.

---

## 3. The gap table

### 3.1 Same-card comparisons: the cleanest evidence available

Each block uses one vendor's harness, so the comparisons inside a block are internally consistent. All numbers are vendor-run, in thinking mode unless stated, pass@1 or avg@k as the card defines it.

**A. Qwen3.5-4B card** [V]. Columns: GPT-OSS-120B, GPT-OSS-20B, Qwen3-Next-80B-A3B-Thinking, Qwen3-30B-A3B-Thinking-2507, Qwen3.5-9B, Qwen3.5-4B.

| Benchmark | gpt-oss-20b | Qwen3-30B-A3B-2507 | Qwen3.5-9B | **Qwen3.5-4B** | 4B − gpt-oss-20b |
|---|---|---|---|---|---|
| MMLU-Pro | 74.8 | 80.9 | 82.5 | 79.1 | **+4.3** |
| GPQA-D | 71.5 | 73.4 | 81.7 | 76.2 | +4.7 (within noise, §5.4) |
| IFEval | 88.2 | 88.9 | 91.5 | 89.8 | +1.6 |
| IFBench | 65.1 | 51.5 | 64.5 | 59.2 | −5.9 |
| AA-LCR | 30.7 | 49.0 | 63.0 | 57.0 | **+26.3** |
| LongBench v2 | 45.6 | 44.8 | 55.2 | 50.0 | +4.4 |
| HMMT Feb25 | 76.7 | 63.1 | 83.2 | 74.0 | −2.7 (noise) |
| HMMT Nov25 | 81.8 | 73.8 | 82.9 | 76.8 | −5.0 (noise) |
| LiveCodeBench v6 | 74.6 | 66.0 | 65.6 | 55.8 | **−18.8** |
| OJBench | 36.3 | 25.1 | 29.2 | 24.1 | −12.2 |
| BFCL-V4 | – | 42.4 | 66.1 | 50.3 | n/a |
| TAU2 | – | 41.9 | 79.1 | 79.9 | n/a (and +38.0 vs Qwen3-30B-A3B-2507) |
| MultiChallenge | 40.1 | 46.5 | 54.5 | 49.0 | +8.9 |

**B. Qwen3.5-2B card** [V]. Its table includes no 20B model. A cross-card comparison against block A is only indicative.

| Benchmark | Qwen3-4B-2507 | Qwen3-1.7B | **Qwen3.5-2B** | Qwen3.5-0.8B | 2B − gpt-oss-20b (cross-card) |
|---|---|---|---|---|---|
| MMLU-Pro (thinking) | 74.0 | 56.5 | 66.5 | 42.3 | −8.3 |
| GPQA (thinking) | 65.8 | 40.1 | 51.6 | 11.9 | −19.9 |
| IFEval (thinking) | 87.4 | 72.5 | 78.6 | 44.0 | −9.6 |
| IFBench (thinking) | 50.4 | 26.7 | 41.3 | 21.0 | −23.8 |
| HMMT Feb25 | 57.5 | 10.2 | 22.9 | – | −53.8 |
| BFCL-V4 | 39.9 | – | 43.6 | 25.3 | – |
| TAU2 | 43.2 | – | 48.8 | 11.6 | – |

Settings [V]: temperature 1.0, top_p 0.95, top_k 20, presence_penalty 1.5. Competition math allows up to 81,920 output tokens. The card says "operates in non-thinking mode by default", and its own documentation warns that thinking mode loops [P: base-models.md].

**C. Gemma 4 card**, with one vendor and one harness for every size [V]. This is the best available evidence for "2B versus 20B-class at equal training recipe".

| Benchmark | 31B | 26B-A4B | 12B | E4B (4.5B eff.) | **E2B (2.3B eff.)** | E2B − 26B-A4B |
|---|---|---|---|---|---|---|
| MMLU-Pro | 85.2 | 82.6 | 77.2 | 69.4 | 60.0 | −22.6 |
| AIME 2026, no tools | 89.2 | 88.3 | 77.5 | 42.5 | 37.5 | −50.8 |
| LiveCodeBench v6 | 80.0 | 77.1 | 72.0 | 52.0 | 44.0 | −33.1 |
| GPQA-D | 84.3 | 82.3 | 78.8 | 58.6 | 43.4 | −38.9 |
| Tau2 (avg of 3) | 76.9 | 68.2 | 69.0 | 42.2 | 24.5 | −43.7 |
| BBEH | 74.4 | 64.8 | 53.0 | 33.1 | 21.9 | −42.9 |
| MMMLU | 88.4 | 86.3 | 83.4 | 76.6 | 67.4 | −18.9 |
| MRCR v2 8-needle 128k | 66.4 | 44.1 | 43.4 | 25.4 | 19.1 | −25.0 |
| HLE, no tools | 19.5 | 8.7 | 5.2 | – | – | – |

The "effective" sizes are misleading for memory. E2B is 2.3B effective but 5.1B with embeddings, and E4B is 4.5B effective but 8B with embeddings [V].

**D. Qwen3-4B-Thinking-2507 versus the original Qwen3-30B-A3B in thinking mode**, from one Qwen card [V]. This is the classic case where a "4B beats 30B" story is half true.

| Wins or ties for 4B | Δ | Losses for 4B | Δ |
|---|---|---|---|
| AIME25 81.3 vs 70.9 | +10.4 | MMLU-Pro 74.0 vs 78.5 | −4.5 |
| HMMT25 55.5 vs 49.8 | +5.7 | MMLU-ProX 64.2 vs 73.1 | −8.9 |
| GPQA 65.8 vs 65.8 | 0.0 | INCLUDE 64.4 vs 71.9 | −7.5 |
| BFCL-v3 71.2 vs 69.1 | +2.1 | Arena-Hard v2 34.9 vs 36.3 | −1.4 |
| TAU2-Retail 53.5 vs 34.2 | +19.3 | | |

The pattern is that verifiable reasoning and tool use transfer to small models, while knowledge and multilinguality do not. This is consistent with the "Parametric Compression-Coverage Hypothesis" stated on the VibeThinker-3B card (§4.1).

**E. LiquidAI cards** [V]. Harness: vLLM BF16, temperature 0.6, top_p 0.95. These are vendor numbers for competitors, so they are not independent, but they are one harness *per card*.

| Benchmark | **LFM3-1.7B** | MiniCPM5-2B | Gemma4-E4B | Qwen3.5-4B | Qwen3.5-9B |
|---|---|---|---|---|---|
| BFCL V4 | 71.39 | 62.65 | 48.25 | 55.12 | 62.83 |
| τ³ avg | 68.01 | 69.44 | 33.53 | 65.98 | 67.11 |
| IFEval | 96.66 | 87.83 | 90.02 | 92.52 | 92.08 |
| IFBench | 73.03 | 62.08 | 44.56 | 38.16 | 48.84 |
| GPQA-D | 63.37 | 65.15 | 57.88 | 75.76 | 80.40 |
| SWE-bench Verified (OpenCode) | 43.40 | 34.80 | 0.50 | 41.20 | 51.20 |
| AA-Omniscience index | **+0.50** | −5.00 | −15.33 | −57.17 | −28.00 |
| AA-Omniscience accuracy | 7.07 | 9.13 | 9.83 | 15.67 | 13.17 |
| AA-Omniscience non-hallucination | 92.93 | 84.44 | 72.09 | 13.64 | 52.59 |

The LFM2.5-24B-A2B card [V], a different LiquidAI card with different settings (BFCL at temperature 0.001 and max 4,096 tokens), compares against 20B-class models:

| Benchmark | LFM2.5-24B-A2B | **Qwen3.6-35B-A3B** | **Gemma-4-26B-A4B** | Nemotron-3.5-Lightning 30B-A3B |
|---|---|---|---|---|
| BFCLv4 | 65.01 | 65.00 | 57.09 | 53.78 |
| GPQA | 74.42 | 83.69 | 74.90 | 72.42 |
| IFEval | 96.75 | 93.06 | 92.00 | 94.19 |
| IFBench | 74.69 | 64.21 | 47.44 | 71.67 |
| HLE | 7.40 | 7.69 | 8.57 | 5.65 |
| MATH-500 | 96.04 | 96.73 | 95.66 | 96.40 |
| AA-Omniscience | −24.90 | −24.35 | −59.39 | −3.58 |
| SWE-bench Verified (OpenCode) | 51.00 | 66.20 | 25.80 | 53.40 |

**Reading across E and E′ [D].** Taken literally, LFM3-1.7B's BFCL v4 (71.39) and IFBench (73.03) exceed Qwen3.6-35B-A3B's (65.00 and 64.21). The two cards used different decoding settings, though, and Qwen's own card does not report BFCL v4 for 3.6. Treat this as "plausible parity on function calling and instruction following", not as a measured win.

### 3.2 The late-2026 20B-class frontier (vendor, thinking mode) [V]

| Benchmark | Qwen3.5-27B | Gemma4-31B | Qwen3.5-35B-A3B | Gemma4-26B-A4B | **Qwen3.6-35B-A3B** | Qwen3.6-27B | **Qwen3.8-27B** |
|---|---|---|---|---|---|---|---|
| MMLU-Pro | 86.1 | 85.2 | 85.3 | 82.6 | 85.2 | – | – |
| GPQA | 85.5 | 84.3 | 84.2 | 82.3 | 86.0 | 87.8 | 89.2 |
| HLE | 24.3 | 19.5 | 22.4 | 8.7 | 21.4 | 24.0 | 30.8 |
| LiveCodeBench v6 | 80.7 | 80.0 | 74.6 | 77.1 | 80.4 | 83.9 | 90.3 |
| HMMT Feb26 | 84.3 | 77.2 | 78.7 | 79.0 | 83.6 | – | – |
| AIME26 | 92.6 | 89.2 | 91.0 | 88.3 | 92.7 | – | – |
| TAU3 | 68.4 | 67.5 | 68.9 | 59.0 | 67.2 | – | – |
| MCP-Atlas | 68.4 | 57.2 | 62.4 | 50.0 | 62.8 | – | – |
| SWE-bench Verified | 75.0 | 52.0 | 70.0 | 17.4 | 73.4 | – | – |
| Terminal-Bench 2.0 | 41.6 | 42.9 | 40.5 | 34.2 | 51.5 | – | 73.0 (TB 2.1) |
| IFBench | – | – | – | – | – | 69.1 | 79.5 |

Qwen4-35B-A3B (2026-12-03) publishes its benchmarks only as an image, so I report no numbers for it [V]. Its weights sum to 56.8B stored parameters [V, HF API safetensors count].

### 3.3 The best small models (vendor claims, with scrutiny)

**MiniCPM5-2B card** [V]. Vendor-run, except † which marks numbers taken from Artificial Analysis.

| Benchmark | **MiniCPM5-2B** | LFM2.5-2.6B | Qwen3.5-2B | Gemma4-E2B | Qwen3.5-4B | granite-4.2-3B | Nemotron-3-Nano-4B |
|---|---|---|---|---|---|---|---|
| LCB v6 | 69.1 | 42.1 | 20.2 | 42.9 | 56.4 | 58.9 | 50.7 |
| AIME25 | 86.5 | 41.9 | 29.6 | 31.7 | 78.8 | 79.4 | 56.3 |
| AIME26 | 86.5 | 45.2 | 29.0 | 39.8 | 82.7 | 83.5 | 62.1 |
| HMMT Feb26 | 63.8 | 33.7 | 20.5 | 17.8 | 64.0 | 60.8 | 51.3 |
| IFEval | 86.7 | 93.4 | 77.5 | 31.4 (suspicious) | 90.2 | 93.7 | 88.0 |
| MMLU-Pro | 70.8 | 65.2 | 64.3 | 56.0 | 78.0 | 65.8 | 65.7 |
| GPQA-D† | 70.2 | 55.8 | 45.6 | 43.3 | 77.1 | 55.9 | 51.3 |
| HLE† | 8.9 | 6.2 | 2.6 | 4.8 | 9.9 | 6.6 | 4.9 |
| BFCL v4 | 66.6 | 61.1 | 43.6 | 36.6 | 56.8 | 52.2 | 43.7 |
| SWE-bench Verified | 46.4 | 6.0 | 5.0 | 2.0 | 33.6 | 36.8 | 3.0 |

**Notable vendor claims that need independent confirmation before anyone relies on them:**

| Claim | Source | Why it needs scrutiny |
|---|---|---|
| Nanbeige4.3-3B: GPQA 89.40, AIME26 95.08, LCB v6 80.15, SWE-bench Pro 67.85, Terminal-Bench 2.1 68.57, HLE with search 44.41 | vendor card [V] | GPQA and SWE-bench Pro would exceed Qwen3.8-27B (89.2 / 61.7). A 3B model leading a 27.8B dense model of the same quarter on agentic coding would break every density trend (§4.3). There is no independent reproduction. |
| VibeThinker-3B: AIME26 94.3 (97.1 with claim-level TTS), LCB v6 80.2, LeetCode Apr–May 2026 window 123/128 | 2606.16140 [V] | AIME26 (Feb 2026) was public before release (2026-06-15). The LeetCode window also predates release. The card states the model was "not trained on tool-calling" and that open-domain knowledge relies "more heavily on large-scale parameters" [V]. Its claims are honest in scope. |
| VibeThinker-1.5B: AIME24 80.3, AIME25 74.4, HMMT25 50.4, beating DeepSeek-R1; "on par with GPT OSS-20B Medium"; base model 6.7/4.3/0.6; $7,800 | 2511.06221 [V] | Base Qwen2.5-Math-1.5B is in the family with documented contamination [V: 2507.10532]. AIME24 is contaminated [V: 2505.23281]. Compared at *medium* effort, not high. |
| MiniCPM5-2B τ²-Telecom 97.1 | vendor card [V] | It is the vendor's own number. Our NeMo Gym evidence shows 2B agentic scores fall sharply at Q4 (§5.6). |
| Nanbeige4.1-3B: GPQA 83.8 vs 73.4 for Qwen3-30B-A3B-2507; Arena-Hard-v2 73.2 | vendor card [V] | Arena-Hard uses an LLM judge, and judge-style tuning inflates it (§5.3). |

### 3.4 Independent and third-party evidence (mostly [S])

| Source | Claim | Status |
|---|---|---|
| Artificial Analysis Intelligence Index v4.3.2 | Qwen3.5-4B (Reasoning) 13; gpt-oss-20b (High) 9, (Low) 10; Qwen3.5-2B (Non-reasoning) 6, estimated | [S]. High scoring below Low is itself a red flag: either a reporting error or index noise. |
| AA, April 2026 article (older index version) | Qwen3.6-27B 46, Qwen3.6-35B-A3B 43, Qwen3.5-27B 42, Gemma 4 31B 39, Qwen3.5-35B-A3B 37, gpt-oss-120b 33, Gemma 4 26B-A4B 31, GLM-4.7-Flash 30 | [S]. Not comparable with v4.3.2. The index is rescaled between versions. |
| AA, Qwen3.5 small-models article (older version) | Qwen3.5-4B (Reasoning) 27, 2B (Reasoning) 16 | [S] |
| AA statement | "AA-Omniscience accuracy typically correlates with total parameter count"; Qwen3.6 cut hallucination from 80% to 48% through abstention while accuracy stayed flat; Qwen3.6-27B used about 144M output tokens on the index versus 39M for Gemma 4 31B | [S] |
| AA v4.1 weights | GDPval-AA 20%, Terminal-Bench 16%, τ³-Banking 14%, AA-Omniscience 12%, HLE 12%, SciCode 8%, GPQA 6%, CritPt 6%, AA-LCR 6%; IFBench removed as saturated | [S]. About 40% of the weight sits on agentic, coding and knowledge tasks, exactly where small models are weakest. |
| MathArena AIME 2026 | Qwen3.5-9B scores 92.5 in thinking mode, 4 runs per problem | [S, aggregator] |
| MathArena (2505.23281) | "strong signs of contamination in AIME 2024" | [V, abstract]. Secondary sources size the AIME24 versus AIME25 gap at 10–20 pp [S]. |
| BFCL leaderboard snapshot 2026-04-12, multi-turn | xLAM-2-3b 58.38 vs Qwen3-8B 41.75; Nanbeige4-3B 51.12; Qwen3-4B-2507 22.12 | [P: evaluation.md] |

**Net [D].** The one independent aggregate (AA) that puts a ≤4B model above gpt-oss-20b gives 13 against 9–10. That supports "a 2026 4B model beats a 2025 20B model on a broad index". I found no independent aggregate placing any ≤2B model above any 20B-class model.

### 3.5 Where small models already match, and where the gap is widest

| Capability family | Best ≤2–3B evidence | 20B-class evidence | Verdict | Confidence |
|---|---|---|---|---|
| Verifiable math at large token budgets | MiniCPM5-2B AIME26 86.5; VibeThinker-3B 94.3 [V vendor] | gpt-oss-20b AIME25 91.7 (high, no tools); Qwen3.6-35B-A3B AIME26 92.7 [V vendor] | **Parity with 2025 20B models is reachable; parity with 2026 models is claimed only by vendors.** The budget is unusable on CPU (§4.2). | medium |
| Verifiable math at product budgets (≤4k tokens) | no published data | gpt-oss-20b *low* effort AIME25 57.5 [V] | **Unknown.** This is what we must measure. | low |
| Competitive code (LCB, OJBench) | MiniCPM5-2B LCB 69.1 [V vendor] | gpt-oss-20b 74.6 (Qwen card) / 61.0 (NVIDIA card); Qwen3.6-35B-A3B 80.4 | Behind current models by 10–20 pp; near 2025 models. | medium |
| Instruction following (IFEval, IFBench) | LFM3-1.7B IFBench 73.03; MiniCPM5-2B 66.3 [V vendor] | gpt-oss-20b 65.1; Qwen3.6-35B-A3B 64.21 (LiquidAI harness); Qwen3.8-27B 79.5 | **Parity is achievable** except against Qwen3.8. | medium |
| Function calling, single and multi-turn (BFCL v4) | LFM3 71.39; MiniCPM5-2B 66.6 [V vendor] | Qwen3.6-35B-A3B 65.00; Gemma4-26B-A4B 57.09 (LiquidAI harness); Nemotron-3-Nano-30B 53.8 | **Parity or lead is achievable.** | medium |
| Conversational agent with policy (τ²/τ³) | MiniCPM5-2B τ³ 69.44 (LiquidAI); Qwen3.5-4B TAU2 79.9 | Qwen3.6-35B-A3B TAU3 67.2; Gemma4-26B-A4B Tau2 68.2 | Parity in BF16. **It collapses at Q4 for 2B** (Qwen3.5-2B 61.48→35.85 [P]). | medium |
| In-domain tool use with a domain-tuned small model | xLAM-2-3b vs Qwen3-8B, +16.6 multi-turn [P]; Qwen3-4B-2507 vs Qwen3-30B-A3B TAU2-Retail +19.3 [V] | — | **Domain-tuned small models beat general larger models by about 8–20 pp.** This is our strongest lever. | medium |
| Long-context retrieval at 128k | MiniCPM5-2B NoLiMa 68.1 [V vendor]; Gemma4-E2B MRCR 19.1 | Gemma4-26B-A4B MRCR 44.1 | Mixed, and CPU prefill makes 128k impractical anyway (16k tokens take 3–6 min, §4.2). | medium |
| Factual knowledge (SimpleQA, AA-Omniscience accuracy) | SimpleQA: Gemma 3 1B 2.2, 4B 4.0 [S]; AA-Omni accuracy 7–16% [V] | Gemma 3 27B 10.0 [S]; Qwen3-30B-A3B-2507 23.6 [V Seed card]; gpt-oss-20b 6.7 [V Seed card] | **The gap is widest here, and it is structural.** | high |
| Hard expert QA (HLE, GPQA at the frontier) | HLE 2.6–8.9 [V†] | HLE 8.7–30.8 | 2–4× behind current models. | high |
| Agentic coding (SWE-bench Verified, Terminal-Bench) | 0.4–46.4 [V] | 52–75 (27–35B); gpt-oss-20b 60.7 (vendor) / 34.0 (others) | Widest agentic gap. The LFM3 card itself says it is "not recommended for agentic coding". | high |
| Multilingual knowledge (MMMLU, MMLU-ProX, INCLUDE) | Gemma4-E2B MMMLU 67.4 | 26B-A4B 86.3 | −19 pp. Structural. | high |
| Calibrated abstention (AA-Omniscience index, non-hallucination) | LFM3 +0.50 index, 92.93% non-hallucination [V] | Qwen3.6-35B-A3B −24.35; Gemma4-26B-A4B −59.39 [V] | **A small model can lead here**, by abstaining instead of knowing. | medium |

---

## 4. Why the gap is widest where it is

### 4.1 Knowledge capacity is per parameter, and post-training cannot add bits

- "Language models can and only can store 2 bits of knowledge per parameter, even when quantized to int8" [V: 2404.05405 abstract]. A separate method estimates "approximately 3.6 bits per parameter" for GPT-style models [V: 2505.24832].
- 2404.05405 also studies MoE. My reading, unverified against the full text, is that MoE models store knowledge per *total* parameter at close to dense efficiency. That is why total parameters, not active parameters, matter for knowledge.

```
[D]  2 bits/param                   3.6 bits/param
 1.7B ->  3.4 Gbit (0.42 GB)       6.1 Gbit
 2B   ->  4.0 Gbit (0.50 GB)       7.2 Gbit
 21B  -> 42.0 Gbit (5.25 GB)      75.6 Gbit      ratio 21/2  = 10.5x
 35B  -> 70.0 Gbit (8.75 GB)     126.0 Gbit      ratio 35/2  = 17.5x
Gemma 3 SimpleQA vs log2(params) (1B 2.2, 4B 4.0, 12B 6.3, 27B 10.0 [S]):
 least-squares slope 1.57 pp per doubling; predicted 2B = 3.1, 21B = 8.5
 (gpt-oss-20b measured 6.7 on the Seed card [V] -> same order)
```

Two independent strands agree. VibeThinker-3B's authors state that verifiable reasoning compresses into small models but open-domain knowledge "rel[ies] more heavily on large-scale parameters" [V, card]. AA reports that Omniscience accuracy tracks total parameter count [S]. **Conclusion:** any "beats 20B" claim that includes knowledge is false by construction. The product answer is retrieval over the user's own data plus calibrated abstention (§10, technique 6).

### 4.2 Small-model reasoning scores are bought with tokens we cannot spend on a CPU

```
[D] decode 12-18 tok/s, prefill 45-90 tok/s (task brief)
    150 tokens ->   8-12 s        500 -> 28-42 s        2,000 -> 1.9-2.8 min
  8,000 tokens -> 7.4-11.1 min   32,768 -> 30-46 min    81,920 -> 76-114 min
  prefill 4,000 tokens -> 44-89 s ; 16,000 -> 3.0-5.9 min
```

Settings matter. Qwen3.5-2B's math numbers allow 81,920 output tokens [V]. OpenReasoning-Nemotron-1.5B gets from 45.6 to 70.0 on AIME25 only with maj@64, which is 64 full traces [V card]. A "beats 20B on math" result produced at those budgets cannot be reproduced in the shipped product. Our protocol therefore always reports **budget-matched** results (§6.5).

Quantisation makes this worse. INT4/INT3 PTQ "can preserve accuracy but increase reasoning-token usage" [V: 2606.25519]. In up to 52% of quantised-model failures, the model reached the right answer mid-chain and did not output it [V: 2606.00206]. An earlier study found no length increase at W4A16 [V: 2504.04823], so the evidence conflicts. Measure token counts at the shipped quantisation.

### 4.3 The densing-law clock

"Capacity density … doubles approximately every three months" [V: 2412.04315]. If that trend holds, a model k× smaller matches a larger one after log2(k) doublings.

```
[D] 2B vs 21B : log2(10.5) = 3.39 doublings -> 10.2-11.2 months lag (3.0-3.3 mo/doubling)
    4B vs 21B : log2(5.25) = 2.39           ->  7.2- 7.9 months
    2B vs 35B : log2(17.5) = 4.13           -> 12.4-13.6 months
Observed: Qwen3.5-4B (2026-02-28) > gpt-oss-20b (2025-08-05) on MMLU-Pro/AA-LCR  -> ~6.8 months
          MiniCPM5-2B (2026-09-06) ~= gpt-oss-20b on GPQA (70.2 vs 71.5)         -> ~13 months
```

The observations fit the trend. The honest expectation for a broadly trained 2B model is that it **matches 20B-class models from about a year earlier**. Beating a *contemporaneous* 20B-class model requires leaving the general distribution, which means narrowing the domain (our app) or targeting verifiable reasoning only. The densing law is an empirical trend fitted on base-model benchmarks and may not hold. Treat it as a planning prior with weak evidence, not a guarantee.

### 4.4 Small models are more fragile under quantisation and on agentic tasks

NVIDIA NeMo Gym ran one harness from BF16 to Q4_K_M [P: base-models.md]:

| Model | Tau2 | BFCL-v3 | RelyToolBench | ToolSandbox |
|---|---|---|---|---|
| Qwen3.5-2B | 61.48 → 35.85 (−25.6) | 65.33 → 56.41 (−8.9) | 23.64 → 11.28 (−12.4) | 45.47 → 44.72 (−0.8) |
| Qwen3.5-4B | 75.06 → 61.74 (−13.3) | 70.95 → 70.56 (−0.4) | – | – |

This matches "small models more sensitive" [V: 2504.04823]. A BF16 comparison flatters a 2B model that will ship at Q4.

---

## 5. Benchmark integrity

### 5.1 Contamination

**Evidence that it inflates scores:**

| Paper | Finding |
|---|---|
| GSM1k [V: 2405.00332] | Accuracy drops of up to 13% from GSM8k to the fresh GSM1k. Phi and Mistral families showed systematic overfitting. Memorisation probability correlates with the gap (Spearman r² = 0.32). |
| Retro-holdouts [V: 2410.09247] | Inflation of up to 16 pp on TruthfulQA. |
| Rephrased samples [V: 2311.04850] | n-gram decontamination is bypassed by paraphrase or translation. "A 13B model can easily overfit a test benchmark and achieve … performance on par with GPT-4". 8–18% of HumanEval overlaps RedPajama and StarCoder-Data. Contamination also appears inside GPT-generated synthetic data. |
| MathArena [V: 2505.23281] | AIME 2024 is contaminated. |
| Reasoning or memorisation [V: 2507.10532] | Qwen2.5's MATH-500, AMC and AIME results are unreliable because of contamination. On the clean RandomCalculation set, only accurate rewards help. |
| AntiLeak-Bench [V: 2412.13670] | "Contamination likely exists before LLMs' cutoff time". Fresh data alone is not enough; it must also contain new knowledge. |

**Detection methods we will use, and their limits:**

| Method | Detects | Limit |
|---|---|---|
| 13-gram overlap and embedding near-duplicate scan of *our* training corpus against every eval set (already in `evaluation.md`) | verbatim and near-verbatim leaks | misses paraphrase [V: 2311.04850] |
| LLM-judged rephrase detection [V: 2311.04850] | paraphrase and translation | costly; judge false positives |
| Min-K% Prob [V: 2310.16789], perplexity and n-gram accuracy [V: 2404.18824] on comparators | evidence that a *comparator* saw a public set | membership inference is weak on post-trained models; informative only |
| Time-travel guided completion [V: 2308.08493] | memorised instances | prompt-sensitive |
| Fresh one-time exams: post-cutoff competitions, LiveCodeBench windows, LiveBench [V: 2406.19314, 2403.07974] | sidesteps the problem | small n (§5.4) |
| Retro-holdout or symbolic perturbation of our own app tasks [V: 2410.09247, 2410.05229] | template memorisation | requires a generator, which we have |
| Canary strings plus encrypted test set (in `evaluation.md`) | our own future leaks | does not protect against others |

**Benchmark-named synthetic training data.** NVIDIA's Nemotron-3-Nano cards (30B-A3B and 4B) list training sets named "Synthetic Humanity's Last Exam from DeepSeek-R1-0528" (460K) and "Synthetic GPQA from gpt-oss-120b…" [V card]. This is disclosed, which is to NVIDIA's credit, and is not proven contamination. It does mean HLE and GPQA scores for those models partly measure training toward the benchmark (§5.3). We will not generate data seeded from any evaluation set we report on, and we will publish a Benchmark Transparency Card [V: 2404.18824].

### 5.2 Saturation and label errors

- MMLU: "57% of the analysed questions in the Virology subset contain errors" [V: 2406.04127]. Platinum benchmarks show pervasive label errors hiding real failures [V: 2502.03461].
- HLE: FutureHouse reported about 29% of 321 text-only biology and chemistry items wrong. The HLE team acknowledged about 18% on a subset [S]. HLE-Verified certifies 641 items, revises 1,170 and leaves 689 uncertain out of 2,500 [V: 2602.13964]. **Report HLE-Verified only, never raw HLE.**
- SimpleQA had noisy labels and topical bias. SimpleQA Verified has 1,000 prompts, and Gemini 2.5 Pro reaches F1 55.6 [V: 2509.07968].
- Saturated for our purpose: GSM8K, MATH-500 (95.66–96.73 for every 20B-class model on the LFM2.5-24B card [V]), IFEval (many models at 88–97) and AIME 2024. AA dropped IFBench from its index as saturated [S]. **No claim may rest on a saturated set.**
- LLM-judge evaluations are biased. `evaluation.md` F.2 cites an 18.5% evaluator-versus-human misalignment ("Benchmarking the Benchmarks", 2026) [P]. Answer matching beats multiple-choice as a format [V: 2507.02856].

### 5.3 Training on the test task and benchmark-specific tuning

- "Training on the test task" is not malpractice, but "confounds both relative model evaluations and claims about emergent capabilities". The fix is to fine-tune every compared model on the same task data before evaluating [V: 2407.07890]. **This applies directly to us.** Our app-suite win will come largely from training on the app's task distribution. A fair sensitivity check fine-tunes one 20B-class comparator, for example gpt-oss-20b or Qwen3.6-35B-A3B, on our training set and re-runs the suite (§6.8, row S1).
- IFBench exists because "most models strongly overfit on a small set of verifiable constraints from the benchmarks" [V: 2507.02833]. IFEval scores near 90 therefore say little. Use IFBench.
- Arena-style judged benchmarks: the Leaderboard Illusion found "27 private LLM variants tested by Meta in the lead-up to the Llama-4 release". Arena data access gives "relative performance gains of up to 112%". Google received 19.2% and OpenAI 20.4% of arena data, against 29.7% for 83 open models combined [V: 2504.20879]. **Do not use Arena-Hard or any arena Elo for a "beats 20B" claim.**

### 5.4 Variance, seeds and small n

Granularity and sampling error [D]:

```
n=30  (AIME, HMMT): one item = 3.33 pp; SE at p=.5 = 9.13 pp; 95% half-width 17.9 pp
n=120 (4 competitions pooled): 0.83 pp; 4.56 pp; 8.95 pp
n=198 (GPQA-Diamond): 0.51 pp; 3.55 pp; 6.96 pp
n=1000: 0.10 pp; 1.58 pp; 3.10 pp
```

Seed noise on a 30-item test [D] (simulation, per-item solve probability ~ U(0,1), 4,000 replicates):

```
avg@1 : SD 7.28 pp, 95% of runs within [26.7, 53.3]  (analytic sqrt(sum p(1-p))/30 = 7.20)
avg@4 : SD 3.59 pp
avg@16: SD 1.83 pp
```

These figures match the literature:

- **Sober Look** [V: 2504.07086]: math benchmarks are "highly sensitive to … decoding parameters, random seeds, prompt formatting, and even hardware and software-framework configurations". RL gains are "far below prior claims". Secondary sources cite swings of up to about 15 pp and hardware effects of up to about 8 pp [S].
- **ReasonBENCH** [V: 2512.07795]: methods with similar means can have confidence intervals up to 4× wider.
- **CLT position paper** [V: 2503.01747]: CLT error bars are "dramatically underestimating uncertainty" under a few hundred items.
- **Don't Pass@k** [V: 2510.04265]: a Bayesian posterior gives stable ranking at smaller sample counts.

**Are published gaps even distinguishable?** [D] (`calc/gapsig.py`, item-sampling only, assuming one harness):

| Comparison | n | Gap | Unpaired 95% half-width | Paired half-width (discordance 0.2) | Verdict |
|---|---|---|---|---|---|
| Qwen3.5-4B − gpt-oss-20b, GPQA-D | 198 | +4.7 | 8.6 | 6.2 | noise |
| Qwen3.5-4B − gpt-oss-20b, MMLU-Pro | 12,032 | +4.3 | 1.1 | 0.8 | real (if same harness) |
| Qwen3.5-4B − gpt-oss-20b, HMMT Feb25 | 30 | −2.7 | 21.8 | 16.0 | noise |
| MiniCPM5-2B AIME25 − gpt-oss-20b AIME25 (cross-card) | 30 | −5.2 | 15.7 | 16.0 | noise (and cross-harness) |
| Qwen3.5-4B − gpt-oss-20b, IFBench (n=300 assumed) | 300 | −5.9 | 7.7 | 5.1 | real only if paired |
| Qwen3.5-4B − gpt-oss-20b, LCB v6 (n≈300 assumed) | 300 | −18.8 | 7.5 | 5.1 | real |
| MiniCPM5-2B − Qwen3.6-35B-A3B, BFCL v4 (cross-harness, n≈4,900 assumed) | ~4,900 | +1.6 | 1.9 | 1.3 | needs pairing, and a shared harness |

Most headline "small beats big" deltas on GPQA, AIME and HMMT are **within sampling noise**, before harness effects are even considered.

### 5.5 pass@1, pass@k, pass^k and test-time-compute claims

- Coverage grows with samples. On SWE-bench Lite, DeepSeek-V2-Coder went from 15.9% at one sample to 56% at 250 [V: 2407.21787]. That only counts as *accuracy* with a perfect verifier.
- With imperfect verifiers, resampling has a hard ceiling. "No amount of inference scaling of weaker models can enable them to match the single-sample accuracy of a sufficiently strong model" [V: 2411.17501].
- "Can a 1B LLM surpass a 405B LLM?" [V: 2502.06703]: yes on MATH-500, but the TTS system uses process reward models from 1.5B up to Qwen2.5-Math-PRM-72B [V: repo README]. The *system* is far larger than 1B. Snell et al. [V: 2408.03314] find compute-optimal TTS beats a 14× larger model at matched FLOPs mainly on easy and medium problems, not the hardest.
- RLVR raises pass@1 but "base models can achieve a comparable or even higher pass@k score … at large k" [V: 2504.13837]. A small RL model's headline pass@1 does not mean it reasons beyond its base.
- **Product rule.** Users experience pass@1. For agents, they experience pass^k, the probability that all k trials succeed: τ-bench found GPT-4o at pass^8 < 25% in retail [V: 2406.12045]. pass@k or maj@k are only admissible if the shipped product actually runs k samples with a verifier, with latency counted at that k.

### 5.6 Quantised versus BF16 evaluation

| Study | Finding |
|---|---|
| 2411.02355 [V] | FP8 is lossless, INT8 costs 1–3%, W4A16 is competitive. |
| 2504.04823 [V] | W8A8 and W4A16 are "lossless"; lower bit widths carry "significant accuracy risks"; model size and task difficulty matter. |
| NeMo Gym [P] | Qwen3.5-2B Tau2 −25.6 pp at Q4_K_M (§4.4). |
| Comparator default | gpt-oss-20b was evaluated in MXFP4 because that is how it ships [V card]. Its published numbers are already "at shipping quantisation". Ours must be too. |

**Rule.** Compare our shipped GGUF with each comparator at the quantisation a local user would realistically run (Q4_K_M or native MXFP4). *Also* report comparators at BF16. Make the claim only against the stronger of the two.

### 5.7 Cross-harness discrepancies for the same model [V] / [D]

| Model and benchmark | Source A | Source B | Δ (pp) |
|---|---|---|---|
| gpt-oss-20b, SWE-bench Verified | OpenAI 60.7 | GLM-4.7-Flash and Nemotron cards 34.0 | 26.7 |
| Gemma4-E4B, IFEval | LiquidAI 90.02 | MiniCPM card 44.4 | 45.6 |
| Gemma4-E4B, LCB v6 | Google 52.0 | LiquidAI 71.00 | 19.0 |
| Qwen3.5-2B, GPQA | Qwen 51.6 | MiniCPM card (AA-sourced) 45.6 | 6.0 |
| Qwen3-30B-A3B-Thinking-2507, LCB v6 | Qwen 66.0 | Seed measured 60.3 | 5.7 |
| MiniCPM5-2B, BFCL v4 | OpenBMB 66.6 | LiquidAI 62.65 | 3.95 |
| gpt-oss-20b, MMLU | OpenAI 85.3 | Seed measured 81.7 | 3.6 |

Harness effects (scaffold, chat template, thinking budget, parser, sampling) are **as large as or larger than** the model gaps people advertise. The LiquidAI cards are not even consistent with each other: BFCL ran greedy with 32,768 tokens on the LFM3 card and at temperature 0.001 with 4,096 tokens on the LFM2.5-24B card [V]. **No comparison may mix numbers from different harnesses.**

### 5.8 Leaderboards and composite indices

- Arena-style leaderboards are distorted by private variant testing and unequal data access (§5.3).
- The AA Intelligence Index is useful as an *independent* harness. However, (a) it is rescaled between versions (v4.0 → v4.3), so you may only quote scores from the same version; (b) its weights favour agentic, coding and knowledge tasks (about 40%), which structurally penalises small models; and (c) its numbers here are [S].
- **Signal and Noise** [V: 2508.13144]: benchmarks differ in signal-to-noise ratio. Filtering noisy subtasks and averaging checkpoints improve decision reliability. Benchmarks with low signal-to-noise (small n, near-random scores, for example HLE at 2–9% for small models) should not drive decisions.

### 5.9 RL-specific evaluation traps

- **Spurious rewards** [V: 2506.10947]: random rewards gave Qwen2.5-Math-7B +21.4 on MATH-500, and incorrect labels gave +24.1, against +29.1 for ground truth. The effect "often fail[s] … with other model families like Llama3 or OLMo2". **Validate any RL gain on at least two base families and on a clean set.**
- Sober Look [V: 2504.07086]: SFT generalises more consistently than RL. RL tends to overfit small benchmarks such as AIME24.
- Small-model learnability gap [V: 2502.12143]: models ≤3B "do not consistently benefit from long chain-of-thought … distillation". Mixing in short chains of thought helps. This matters for honesty because evaluating at long budgets can hide that the model was not trained for short ones.

---

## 6. A credible evaluation protocol for any "beats 20B" claim

This adds a comparative layer to `evaluation.md` (suite design, gates, Wilson tables and contamination controls are there). Nothing here replaces those gates.

### 6.1 Principles

1. **Pre-register before the first comparative run.** Commit a signed and hashed document containing: comparators with exact versions and quant files, settings, suites with item counts, metrics, statistical tests, margins, the family of claims, and the exact wording each outcome permits. Later deviations are reported as deviations.
2. **One harness, every model.** Use the shipping Rust sidecar (llama.cpp GGUF) for every model that fits. The desktop app is the product, so the comparison runs through the real backend. For comparators that do not fit the reference laptop, run llama.cpp on a rented CPU or GPU box with identical prompts and parsers, and label the result "comparator hardware differs".
3. **Each model in its strongest reasonable configuration:** vendor-recommended sampling, its chat template, thinking on, and gpt-oss at high effort. Separately, run **budget-matched** at the same max thinking tokens and the same wall-clock budget as ours. Headline claims must hold against the strongest configuration, or the wording must name the budget.
4. **Same affordances.** Every model gets the same tool schemas, the same GBNF grammar constraint for tool calls, the same Rust engines for numbers, and the same retrieval. The claim is about the system, so the comparator gets the system minus our weights.
5. **Shipped quantisation for us; realistic-local and BF16 for comparators** (§5.6).
6. **Item-level outputs are published:** prompts, seeds, raw generations, grader verdicts and token counts.

### 6.2 Comparator set (pre-registered)

| Role | Model | Why |
|---|---|---|
| 2025 anchor | gpt-oss-20b (high, MXFP4) | the canonical "20B" and the most cited |
| 2025 anchor | Qwen3-30B-A3B-Thinking-2507 | the most common local 30B MoE |
| 2025 dense anchor | Gemma 3 27B or Mistral Small 3.2 24B | dense models; "older 24–27B" claims |
| 2026 frontier | Qwen3.6-35B-A3B and Gemma 4 26B-A4B | what a power user would run locally today |
| 2026 frontier, stretch | Qwen3.8-27B and Qwen4-35B-A3B | strongest open 20–35B models; expected to beat us generally |
| Small-model peers | MiniCPM5-2B, Qwen3.5-2B, LFM3-1.7B (evaluation only; licence cap), Qwen3.5-4B | shows whether *our* training added anything over the base |
| Test-task control | one 20B-class model fine-tuned on our training data | the [V: 2407.07890] adjustment |

### 6.3 Suites

| Suite | Role | Items | Notes |
|---|---|---|---|
| **A. App-domain held-out suite** (`evaluation.md`, ~2,200 tasks, Rust state-diff grading) | **Primary claim** | ≥1,000 paired items per headline claim (from §6.6) | Generators disjoint from training. Sealed and encrypted. Canary. |
| A-fresh | primary, contamination guard | ≥300 | Written by people with no access to training data, *after* the training freeze. Natural phrasings from real usage, consented and anonymised. |
| A-perturbed | robustness | the same tasks re-instantiated with new names, numbers and order (GSM-Symbolic style [V: 2410.05229]) | Report variant-consistency^k separately from pass^k (from `evaluation.md` F.2). |
| B1. Fresh competition math: problems released after our data cutoff (e.g., AIME 2027 and HMMT Feb 2027 through MathArena) | general reasoning | 30–120 | Always pooled. Report at the product budget (≤4,096 thinking tokens) and at the vendor budget. |
| B2. LiveCodeBench, post-cutoff window | code | window-dependent | Optional for the agent tier. |
| B3. IFBench | instruction following, out of distribution | per release | Not IFEval. |
| B4. BFCL v4 (including multi-turn) and When2Call [V: 2504.18851] | function calling, when not to call | per release | When2Call checks for over-calling, which is also our "don't push AI" principle. |
| B5. τ²/τ³-bench, pass^k with k=4 | policy-following agents | per release | Compare at Q4/Q5 and at BF16. |
| B6. BBEH [V: 2502.19187] | hard general reasoning | per release | Expect to lose to 2026 models. |
| C1. SimpleQA Verified [V: 2509.07968] and AA-Omniscience public items if available | **knowledge control** | 1,000 | Expect to lose on accuracy. Report abstention-aware scores. |
| C2. HLE-Verified gold subset [V: 2602.13964] | frontier knowledge plus reasoning control | 641 | Low signal at small scale. Report, do not claim. |
| C3. Long-context check at the context lengths we ship (MRCR/NoLiMa-style) | control | – | Report prefill time too. |

### 6.4 Harness and runtime specifics

- llama.cpp build pinned by commit, with the same build for all models. Fixed thread count on the reference laptop, the same CPU governor, KV-cache type stated (f16 or q8_0; `long-context.md` flags degradation at q4_0 KV [P]).
- Answer extraction: deterministic parsers, plus answer matching rather than multiple choice where possible [V: 2507.02856]. LLM judges only where unavoidable, with a human-audited subset of at least 200 items reporting judge-human agreement.
- Record per item: output tokens, wall-clock time, peak RSS, and whether the grammar constraint was active.

### 6.5 Sampling and metrics

- **Seeds:** k = 8 samples per item for suites with ≥300 items. k = 16 for suites under 100 items (AIME/HMMT). Greedy decoding plus k = 5 at shipping temperature for agentic suites to compute pass^k. Seeds are published.
- **Primary metric:** per-item mean success (avg@k ≡ pass@1 estimate).
- **Agentic:** pass^k (k=4) and variant-consistency^k.
- **Knowledge:** accuracy, hallucination rate, abstention rate and an abstention-aware index (AA-style: correct − incorrect, bounded).
- **Cost:** median and p90 output tokens, wall-clock time per task on the reference laptop, and peak RAM. Also report **accuracy within budget**, meaning success counted only if finished within 10 s for inline and 60 s for agent. These budgets are product assumptions and should be revised with design.

### 6.6 Statistics

- **Paired by item**, always. Item outcome = mean over k samples.
- **Paired bootstrap:** 10,000 resamples of items, clustered by task template or generator for suite A, because items from one template are correlated [V: 2411.00640 recommends clustered SEs]. Report the 95% CI of (ours − comparator).
- **McNemar exact test** for single-sample binary comparisons. **Wilson or Clopper-Pearson** intervals for single proportions; Clopper-Pearson or Bayesian near the ceiling, as `evaluation.md` F.2 says. **Bayesian Beta/Dirichlet posteriors** [V: 2510.04265, 2503.01747] for suites under 300 items.
- **Holm correction** across the pre-registered family of claims. With m = 8 claims, the smallest p must be < 0.0063 [D].
- **Superiority:** lower 95% bound of the paired difference > 0 after Holm.
- **Non-inferiority ("matches"):** lower 95% bound > −3 pp on suite A and > −5 pp on B suites. Margins are pre-registered.

Required sizes [D] (`calc/arith.py`, α = 0.05 two-sided, power 0.8):

```
Superiority, McNemar: n = [(z_a*sqrt(psi) + z_b*sqrt(psi - d^2)) / d]^2
  d = 5 pp : psi .10 -> 312 | psi .20 -> 626 | psi .30 -> 940 paired items
  d = 3 pp : psi .10 -> 870 | psi .20 -> 1,742
  d =10 pp : psi .20 -> 155 | psi .30 -> 234
Non-inferiority (true diff 0): n = psi*((z_.975 + z_.8)/margin)^2
  margin 3 pp: psi .10 -> 873 | .20 -> 1,745 ;  margin 5 pp: 314 | 628
Unpaired 0.75 vs 0.80: 1,094 per arm  -> pairing roughly halves the items needed
```

**Consequence.** Suite A (about 2,200 items) can support a 3–5 pp superiority or non-inferiority claim. A single AIME year (30 items) cannot support any claim closer than about 15 pp. GPQA-D (198 items) cannot support one closer than about 6–9 pp.

### 6.7 Contamination audit (pre-registered, reported in full)

1. Scan our corpus (pretraining continuation, SFT, RL prompts and teacher outputs) against every eval set: 13-gram overlap, embedding near-duplicates (cosine ≥ 0.9), and an LLM rephrase judge on candidates. Report counts and drop the flagged items from *all* models' scores.
2. Teacher-leak check. Teacher models may have memorised public benchmarks, and distilled outputs can carry that into our model [V: 2311.04850 found contamination in GPT-generated synthetic data]. Run the same scans on teacher outputs.
3. Comparator membership signals (Min-K%++ / n-gram accuracy) on public sets. Informative only.
4. **Fresh-versus-public delta.** If our public-set score exceeds our A-fresh or B1 score by more than the combined CI, flag possible contamination and drop the public-set claim.
5. Publish a Benchmark Transparency Card [V: 2404.18824].

### 6.8 Pre-registered decision table

| Row | Claim tested | Suite | Comparator(s) | Pass condition | Wording unlocked |
|---|---|---|---|---|---|
| P1 | Superiority in the app domain | A (+ A-fresh) | each 2025 and 2026 comparator, strongest config, prompted | paired Δ lower bound > 0 (Holm), on A **and** A-fresh | "On [suite], [model] at [quant] completes more tasks than [comparator, config] (Δ = x pp, 95% CI [a, b], n = …)." |
| P2 | Non-inferiority in the app domain at matched wall-clock | A | same | lower bound > −3 pp at the same time budget | "…matches [comparator] within 3 pp while using [x]× less memory." |
| P3 | Function calling and abstention | B4 | 2025 anchors; Qwen3.6-35B-A3B | lower bound > −5 pp, or > 0 | "matches/exceeds on BFCL v4 and When2Call in our harness" |
| P4 | Instruction following | B3 | 2025 anchors | lower bound > −5 pp | "matches gpt-oss-20b on IFBench" |
| P5 | Budget-matched fresh math | B1 at ≤4,096 tokens | gpt-oss-20b at low and high effort | lower bound > −5 pp vs low | "at the same token budget, matches gpt-oss-20b (low)" |
| P6 | Calibration | C1 | all | hallucination rate lower bound below comparator's | "says 'I don't know' more reliably than …" (never "knows more") |
| S1 | Sensitivity: test-task control | A | the fine-tuned 20B comparator | **reported whatever the result** | If we lose: "versus off-the-shelf models" becomes mandatory wording |
| S2 | Sensitivity: comparator at BF16 | A, B3, B4 | all | reported | claim only if P-rows hold against BF16 too |
| N | Negative results | B6, C1, C2, C3 | all | reported, never hidden | "[model] trails 20B-class models on broad knowledge and hard reasoning" |

### 6.9 Reporting and replication

- Publish the harness, prompts, seeds, raw outputs, grader code and the pre-registration hash.
- Invite one independent reproduction. Submit to at least one public independent harness where it accepts the model, such as BFCL, MathArena or AA.
- Report token counts and wall-clock time beside every accuracy number. Low-bit models can inflate reasoning tokens [V: 2606.25519].

### 6.10 Wording

**Allowed** (illustrative numbers; every bracket must be filled from the pre-registered run):

- "On our 2,214-task app benchmark (held out and machine-verified), [model] 1.7B at Q5_K_M completed [91.2]% of tasks against [87.0]% for gpt-oss-20b (high reasoning, MXFP4), run through the same harness on the same laptop. Paired difference +[4.2] pp, 95% CI [2.8, 5.6]."
- "In our harness, [model] matches gpt-oss-20b within 3 pp on IFBench and BFCL v4 while using about a tenth of the memory (1.2 GB vs 12.7 GB of weights)."
- "[Model] is not a general replacement for 20–35B models. It trails them on broad knowledge, hard science questions and agentic coding (see table)."

**Forbidden:**

- "Smarter than 20B models", "20B-class intelligence", "beats GPT-OSS" without the setting, or any claim against an unspecified "20B".
- Comparing our numbers with comparator numbers copied from a different harness or vendor card.
- Claims based on AIME 2024, MATH-500, GSM8K, IFEval, MMLU or Arena-Hard / Arena Elo.
- pass@k or maj@k compared against a rival's pass@1.
- Claims measured at budgets the product never uses, such as 32k–82k thinking tokens, unless the budget is stated in the same sentence.
- "Knows more", "more accurate facts" or anything about knowledge breadth.

---

## 7. What "beats 20B" can honestly mean, with measured targets

### 7.1 Three tiers of claim

| Tier | Statement | Achievability for 1–2B | Basis |
|---|---|---|---|
| **A: Domain system** | In this app, with tools, grammar and Rust-verified numbers, our model completes more user tasks than off-the-shelf 20B-class models in the same harness, at a tenth of the memory. | **Plausible, the main target.** | Domain-tuned small models beat larger general models by 8–20 pp on tool benchmarks (§3.5). We control the data. The suite has enough items for 3–5 pp claims. |
| **B: General vs 2025-era 20B** | On verifiable reasoning, instruction following and function calling, a 2B model is non-inferior to gpt-oss-20b, Qwen3-30B-A3B-2507 and 24–27B dense models of 2025. | **Plausible with strong distillation.** Already true for 4B (vendor and AA [S]). 2B is close on vendor numbers (MiniCPM5-2B). | §3.1, §3.3, densing lag (§4.3) |
| **C: General vs 2026-era 20B** | Our 1–2B model has more "raw intelligence" than Qwen3.6-35B-A3B, Qwen3.8-27B or Gemma 4 26B/31B. | **Not achievable. Do not attempt to claim it.** | Same-recipe gap of 23–51 pp (Gemma 4 card); knowledge capacity is 10–17× lower; agentic coding is 1.5–100× lower. |

### 7.2 Measured targets for the agent tier (about 1.7–2B, shipped at Q4_K_M/Q5_K_M)

These are *our* proposed targets, grounded in the published numbers cited. They are not predictions of success.

| # | Target | Threshold | Why this number |
|---|---|---|---|
| T1 | App suite A superiority versus every prompted comparator in §6.2 | P1 passes against gpt-oss-20b and Qwen3.6-35B-A3B; Δ ≥ +5 pp expected | Domain-tuning precedent of +8–20 pp; 5 pp is detectable with about 626 paired items |
| T2 | `evaluation.md` gates still pass at the shipped quantisation | as defined there (Wilson lower bound and pass^k gates) | no regression to buy the comparison |
| T3 | BFCL v4 overall in our harness | ≥ 66, and P3 non-inferior to Qwen3.6-35B-A3B | MiniCPM5-2B 66.6 [V vendor]; Qwen3.6-35B-A3B 65.00 [V LiquidAI] |
| T4 | IFBench | ≥ 65, and P4 non-inferior to gpt-oss-20b | gpt-oss-20b 65.1; LFM3-1.7B 73.03 shows feasibility |
| T5 | τ²/τ³ at Q4/Q5 | quantisation loss ≤ 5 pp from BF16 | Qwen3.5-2B loses 25.6 pp at Q4 [P]; this is the agentic fragility to fix |
| T6 | Fresh math at ≤4,096 thinking tokens | non-inferior (−5 pp) to gpt-oss-20b *low* effort (vendor AIME25 57.5) | the only math claim compatible with CPU latency |
| T7 | Knowledge: SimpleQA Verified / AA-Omniscience-style | no accuracy target beyond 3–9% (expected); **hallucination rate ≤ 15%** with abstention | LFM3 non-hallucination 92.93%; Gemma fit predicts SimpleQA ≈ 3.1 at 2B [D] |
| T8 | Footprint and latency | weights ≤ 1.5 GB; median inline task ≤ 150 output tokens (≤ 12 s); agent task ≤ 800 output tokens (≤ 67 s) | product constraints (§4.2); derived, revise with the product team |
| T9 | Contamination | 0 verbatim and ≤ 0.5% near-duplicate overlap after scan; fresh-versus-public delta inside CI | `evaluation.md` controls plus §6.7 |

For the **inline tier (0.3–1.5B)**, make no comparative "20B" claims. Run only an in-app inline set (classification, routing, extraction, rewrite) against a prompted 20B model for internal decisions.

---

## 8. Unverified items, conflicts and open questions

**Unverified ([S] or unreachable):**

- All Artificial Analysis numbers (index versions, the v4.3.2 scores, the hallucination and token figures, the v4.1 weights). artificialanalysis.ai was unreachable.
- gpt-oss-20b scores (AIME25 98.7 with tools / 91.7 without; GPQA-D 71.5 / 74.2; HLE 10.9 / 17.3; SWE-bench Verified 60.7; tau-bench retail 54.8). These were confirmed through a search summary of the 2508.10925 PDF and an NVIDIA mirror, not the PDF itself.
- Gemma 3 SimpleQA and GPQA by size (Gemma 3 card or report 2503.19786, via search).
- The MathArena aggregator figure (Qwen3.5-9B 92.5 on AIME 2026) and the 10–20 pp AIME24 versus AIME25 gap.
- HLE error rates (FutureHouse about 29%, HLE team about 18%).
- Sober Look's "up to 15%" seed swing and "up to 8%" hardware effect (secondary sources).
- The 2404.05405 MoE knowledge-capacity detail (full text unreachable).
- IFBench n = 300, LCB v6 n ≈ 300 and BFCL v4 n ≈ 4,900 in `gapsig.py`. These are assumptions used only to size noise.
- Qwen3.8-27B release date 2026-08-05 and size 27.8B, taken from `training.md`.
- Qwen4-35B-A3B benchmarks (image only on the card).
- Two papers were not retrieved: SWE-Bench Illusion (2506.12286) and ConStat (2405.16281).
- The WebSearch budget was exhausted before these could be chased.

**Conflicts to keep visible:**

- Quantisation and length: 2504.04823 says "quantized models do not exhibit increased output lengths", while 2606.00206 and 2606.25519 report inflation at low bit widths. The answer probably depends on bit width and method. Measure it.
- gpt-oss-20b SWE-bench Verified: 60.7 (OpenAI) vs 34.0 (two other vendors).
- Gemma 4 E4B: IFEval 44.4 vs 90.02; LCB 52.0 vs 71.00.

**Open questions:**

1. What are our model's fresh-math and app-suite numbers at ≤4,096 tokens? No published 2B data exists at product budgets.
2. How much of the app-suite lead survives the test-task control (S1)?
3. Does the Q4 collapse in τ² for 2B models (−25.6 pp) also hit our app suite, and does Q5_K_M or QAT fix it?
4. Which comparators can be run identically on the reference laptop? Qwen3.6-35B-A3B and Qwen4 need more than 16 GB of RAM.
5. Can we get one external reproduction, from MathArena, BFCL, AA or an academic group, before any public claim?

---

## 9. Sources

**Model cards** (HF READMEs read this session, cached in `work-benchmarks-honesty/dl/` and `models2026/raw/cards/`):

- openai/gpt-oss-20b
- Qwen/Qwen3-30B-A3B-Thinking-2507 and -Instruct-2507
- Qwen/Qwen3-4B-Thinking-2507
- Qwen/Qwen3.5-0.8B, 2B, 4B, 9B, 27B and 35B-A3B
- Qwen/Qwen3.6-27B and 35B-A3B
- Qwen/Qwen3.8-27B
- Qwen/Qwen4-35B-A3B
- google/gemma-4 (E2B, E4B, 12B, 26B-A4B)
- mistralai/Mistral-Small-3.2-24B-Instruct-2506, Magistral-Small-2509 and Ministral-3-14B-Instruct-2512
- ByteDance-Seed/Seed-OSS-36B-Instruct
- nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16 and Nemotron-3-Nano-4B
- nvidia/OpenReasoning-Nemotron-1.5B
- zai-org/GLM-4.7-Flash
- LiquidAI/LFM3-1.7B, LFM2.5-24B-A2B and LFM2.5-2.6B
- openbmb/MiniCPM5-2B
- Nanbeige/Nanbeige4.1-3B, 4.3-3B and Nanbeige4-3B-Thinking-2511
- WeiboAI/VibeThinker-1.5B and VibeThinker-3B
- IFM/K2-Horizon-3.7B
- ibm-granite/granite-4.2-3b
- microsoft/Phi-4-mini-flash-reasoning
- HuggingFaceTB/SmolLM3-3B
- XHToken/Spark-X2.6-4B

**Papers** (arXiv IDs; abstracts read through the HF papers API unless marked):

*Comparators and the models themselves*

| ID | Paper |
|---|---|
| 2508.10925 | gpt-oss model card [S for table values] |
| 2503.19786 | Gemma 3 technical report [S] |
| 2511.06221 | VibeThinker-1.5B |
| 2606.16140 | VibeThinker-3B |
| 2512.06266 | Nanbeige4-3B |
| 2504.21233 | Phi-4-mini-reasoning |
| 2509.24945 | MobileLLM-R1 |
| 2506.02153 | Small language models are the future of agentic AI |

*Knowledge capacity and scaling*

| ID | Paper |
|---|---|
| 2404.05405 | Physics of LMs 3.3: knowledge capacity, 2 bits/param |
| 2505.24832 | How much do LMs memorise? 3.6 bits/param |
| 2412.04315 | Densing law |
| 2502.08606 | Distillation scaling laws |
| 2502.12143 | Small-model learnability gap |

*Contamination and benchmark leakage*

| ID | Paper |
|---|---|
| 2405.00332 | GSM1k |
| 2311.04850 | Rephrased samples |
| 2410.09247 | Retro-holdouts |
| 2412.13670 | AntiLeak-Bench |
| 2404.18824 | Benchmark leakage and the Benchmark Transparency Card |
| 2310.16789 | Min-K% Prob |
| 2308.08493 | Time Travel in LLMs |
| 2507.10532 | Reasoning or memorisation (RandomCalculation) |
| 2407.07890 | Training on the test task |

*Fresh and live benchmarks*

| ID | Paper |
|---|---|
| 2505.23281 | MathArena |
| 2503.21934 | Proof or Bluff |
| 2406.19314 | LiveBench |
| 2403.07974 | LiveCodeBench |

*Label errors and benchmark quality*

| ID | Paper |
|---|---|
| 2406.04127 | MMLU-Redux |
| 2502.03461 | Platinum benchmarks |
| 2602.13964 | HLE-Verified |
| 2501.14249 | Humanity's Last Exam |
| 2411.04368 | SimpleQA |
| 2509.07968 | SimpleQA Verified |
| 2511.13029 | AA-Omniscience |

*Statistics and variance*

| ID | Paper |
|---|---|
| 2411.00640 | Adding error bars to evals |
| 2503.01747 | Don't use the CLT under a few hundred datapoints |
| 2510.04265 | Don't Pass@k (Bayesian) |
| 2512.07795 | ReasonBENCH |
| 2406.10229 | Quantifying variance in evaluation benchmarks |
| 2508.13144 | Signal and Noise |
| 2504.07086 | A Sober Look at LM reasoning |
| 2507.02856 | Answer matching beats multiple choice |

*Leaderboards*

| ID | Paper |
|---|---|
| 2504.20879 | The Leaderboard Illusion |
| 2403.04132 | Chatbot Arena |

*Test-time compute and RL*

| ID | Paper |
|---|---|
| 2408.03314 | Snell et al., compute-optimal TTS |
| 2502.06703 | Can a 1B LLM surpass a 405B LLM? (repo README read for PRM sizes) |
| 2501.04519 | rStar-Math |
| 2407.21787 | Large Language Monkeys |
| 2411.17501 | Inference Scaling fLaws |
| 2504.13837 | Does RL incentivise reasoning beyond the base? |
| 2506.10947 | Spurious rewards |
| 2501.19393 | s1 |

*Quantisation*

| ID | Paper |
|---|---|
| 2411.02355 | Give me BF16 or give me death (quantisation) |
| 2504.04823 | Quantisation hurts reasoning? |
| 2606.00206 | Quantised reasoning models think they need to think longer |
| 2606.25519 | Quantisation inflates reasoning |

*Benchmarks*

| ID | Paper |
|---|---|
| 2507.02833 | IFBench |
| 2506.07982 | τ²-bench |
| 2406.12045 | τ-bench (pass^k) |
| 2504.18851 | When2Call |
| 2502.19187 | BBEH |
| 2406.01574 | MMLU-Pro |
| 2311.12022 | GPQA |
| 2410.05229 | GSM-Symbolic |

**Other:**

- GitHub READMEs for eth-sri/matharena, LiveBench, sober-reasoning and compute-optimal-TTS (raw.githubusercontent).
- Artificial Analysis articles and leaderboard (via search, [S]).
- FutureHouse HLE audit (via search, [S]).

**Prior research files built on:**

- `../base-models.md`
- `../evaluation.md`
- `../training.md`
- `../long-context.md`
- `../models2026/*`

**Scratch:** `work-benchmarks-honesty/calc/arith.py`, `work-benchmarks-honesty/calc/gapsig.py` (all arithmetic in this file), `work-benchmarks-honesty/tables.py`.

---

## 10. Ranked technique ledger

These are ranked by expected contribution to a *credible* "beats 20B" result for a 1–2B model. The expected-gain ranges are our derivations from the cited evidence; none was measured by us.

| Rank | Technique | Expected gain for a 1–2B model (range) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | **Scope the claim to the app domain and evaluate the full system** (tools, GBNF grammar, Rust-computed numbers, retrieval) against comparators given the same affordances | +5 to +20 pp task success over prompted 20B-class models on suite A (precedent: xLAM-2-3b +16.6 multi-turn over Qwen3-8B [P]; Qwen3-4B-2507 TAU2-Retail +19.3 [V]; LFM3 BFCL v4 +8.6 over Qwen3.5-9B [V]) | moderate | low (harness exists in `evaluation.md`); comparator runs need a 32–64 GB CPU box or a rented GPU | both |
| 2 | **Pre-registered same-harness paired evaluation at shipped quantisation** (§6) | Removes 4–46 pp of cross-harness noise (§5.7). Makes 3–5 pp claims statistically defensible. | strong | low–medium: about 100–300 rented GPU-hours or several CPU-days for comparators, k=8 | both |
| 3 | **Fresh and post-cutoff test sets plus a contamination audit** (A-fresh, MathArena 2027, LCB windows, rephrase detection) | Avoids 10–20 pp of illusory gain (AIME24 contamination [V/S]; GSM1k up to 13 [V]; retro-holdouts up to 16 [V]) | strong | low–medium (human-written A-fresh: about 300 items) | both |
| 4 | **Distil verifiable reasoning and tool traces from permissive teachers, mixing short and long chains of thought** | +15 to +50 pp on competition math versus the base (VibeThinker-1.5B 4.3→74.4 AIME25 [V]); smaller gains (+5 to +15) on tool use; the learnability gap favours short-CoT mixes [V: 2502.12143] | strong for math (several labs), moderate for tools | medium: about $2k–$20k GPU (VibeThinker-1.5B $7,800 [V]) | agent |
| 5 | **Quantisation choice and QAT** (Q5_K_M for the 2B; never ≤3-bit; QAT or a quant-aware distillation pass) | Recovers 0–25 pp on agentic tasks lost at Q4 (Qwen3.5-2B Tau2 −25.6 [P]); W4A16 is roughly lossless for reasoning [V: 2504.04823] | moderate–strong | low (PTQ) to medium (QAT) | both |
| 6 | **Calibrated abstention plus retrieval in place of parametric knowledge** | Turns the largest structural gap into a strength: AA-Omniscience index +0.5 (LFM3) vs −24 to −59 for 20B-class models [V]. Accuracy itself is unchanged (+0). | moderate | low–medium (abstention SFT/RL data; retrieval exists in-app) | both |
| 7 | **RLVR on verifiable app tasks** (Rust state-diff as the reward) | +3 to +15 pp pass@1 in-domain; may narrow pass@k [V: 2504.13837]; check on two base families [V: 2506.10947] | moderate (gains often overstated [V: 2504.07086]) | medium | agent |
| 8 | **Verifier-gated test-time compute for short outputs** (k = 2–4 tool-call candidates checked by Rust or grammar validators) | +2 to +10 pp on tool tasks at 2–4× latency; capped by verifier false positives [V: 2411.17501]. Large-k methods (maj@64: +24.4 pp AIME for OpenReasoning-Nemotron-1.5B [V]) are infeasible on CPU. | moderate | latency ×k | agent |
| 9 | **Variance control** (k ≥ 8, published seeds, clustered bootstrap, Bayesian CIs for small sets) | Prevents ±7 pp single-run swings on 30-item sets (simulation [D]); CIs up to 4× wider than assumed [V: 2512.07795] | strong | low (compute ×k at evaluation only) | both |
| 10 | **Overthinking-marker logit penalty and thinking budgets** at the shipped quantisation | −12 to −23% chain-of-thought tokens at preserved accuracy [V: 2606.00206]; directly cuts 10–60 s per agent task [D] | moderate (one paper, 2026) | trivial | agent |
| 11 | **Label-error audit of every public set used** (HLE-Verified, SimpleQA Verified, platinum subsets) | Avoids 2–6 pp of noise near ceilings; HLE subsets have 18–29% bad items [S] | moderate | low | both |
| 12 | **Test-task-training control** (fine-tune one comparator on our data) | Negative for the headline: expected to cut our apparent lead by an unknown amount, possibly to zero. Essential for honest wording. | moderate [V: 2407.07890] | medium (one LoRA fine-tune of a 20–35B model, about 50–200 GPU-hours) | agent |
| 13 | **Avoid benchmark-named synthetic data and judge-targeted tuning** (no "synthetic GPQA/HLE", no Arena-Hard optimisation) | 0 pp real gain; protects credibility. Benchmark-seeded data can inflate a benchmark by an unknown amount (13B "on par with GPT-4" via rephrased test data [V: 2311.04850]). | moderate | none (policy) | both |

---

## 11. Can a 1-2B model beat 20B-class models here?

**On "raw intelligence" in general: no. Not against late-2026 20B-class models, and not credibly in 2027 either.**

- **Same-recipe evidence.** On Google's own card, Gemma 4 E2B trails Gemma 4 26B-A4B by 19–51 pp on every row, including reasoning, agentic, multilingual and long-context benchmarks [V].
- **Knowledge.** Capacity is about 2–3.6 bits per parameter [V], so a 2B model can hold roughly a tenth of a 21B model's facts [D]. Every knowledge benchmark tracks this.
- **Agentic coding.** 2B models score 0.4–46 on SWE-bench Verified against 52–75 for current 27–35B models [V].
- **The densing-law prior.** A 10× parameter gap closes in about 10–11 months of progress [D, weak evidence]. A 2B model is therefore expected to match the 20B models of roughly a year earlier, not those of its own release quarter.
- **Vendor claims to the contrary.** Nanbeige4.3-3B and VibeThinker-3B claim parity with or wins over 2026 frontier models. Both are vendor-only, and VibeThinker explicitly limits itself to verifiable reasoning [V].

**Against 2025-era 20B-class models on verifiable reasoning, instruction following and function calling: yes, plausibly.**

- At 4B this is already independently suggested: AA v4.3.2 scores Qwen3.5-4B 13 against 9–10 for gpt-oss-20b [S]. It is shown on vendor cards too: MMLU-Pro +4.3 and AA-LCR +26.3 on the same Qwen card [V].
- At 2B it is close on vendor numbers: MiniCPM5-2B GPQA 70.2 vs 71.5, IFBench 66.3 vs 65.1, BFCL v4 66.6 [V].
- Many of those deltas are within sampling noise (§5.4), and the math numbers use token budgets the product cannot afford (§4.2). We must re-measure under §6.

**In this app, as a system: yes, this is the claim worth making, and it is achievable if we do the work.**

- The app domain is narrow, tool-mediated and verifiable. The Rust engines compute every number and retrieval covers user knowledge. That removes the two things small models lack, facts and arithmetic, and leaves what they can learn: choosing tools, filling arguments, following policy and abstaining.
- Domain-tuned small models already beat general larger models by 8–20 pp on tool benchmarks [V/P].
- With suite A (about 2,200 items, plus a ≥300-item human-written fresh set), a paired, pre-registered, same-harness and shipped-quantisation test can show a 3–5 pp margin [D].
- The cost of honesty is that the win comes from our data and system, not from the parameter count. A 20B model fine-tuned on the same data would probably win back the lead. So the wording must be "versus off-the-shelf 20B-class models", stated alongside an order-of-magnitude memory saving (1.0–1.4 GB vs 12.7–21.2 GB of weights [D]).

**The one-sentence honest pitch:** *"Inside [the app], our 2B model does the app's jobs as well as or better than general-purpose 20–35B models you could run locally, in a tenth of the memory. Here is the pre-registered, reproducible test. Outside the app, use a bigger model."*

---

## Fact-check

Fact-checked 2026-12-15 by an independent reviewer (skeptical ML-researcher stance). This section takes precedence over the text above where they disagree. Method: every claim below was re-checked against the primary source in this session. arXiv was reachable this time (abstract pages and `arxiv.org/html/<id>` full text, cached under `work-benchmarks-honesty/fc/ax/` and `fc/full/`). Model cards came from the cached READMEs and HF API JSON in `work-benchmarks-honesty/dl/` and `models2026/raw/cards/`. All arithmetic was re-run in `work-benchmarks-honesty/fc/recheck.py`.

Not reachable in this session: artificialanalysis.ai and ai.google.dev (DNS refused by the session network). The shared WebSearch budget was also exhausted, so all Artificial Analysis numbers and the Gemma Terms-of-Use wording stay **unverified**.

Status key: **confirmed** (matches the primary source), **corrected** (the number is right but the setting, version or interpretation needs changing), **refuted** (the primary source contradicts the claim), **unverifiable** (no primary source reachable).

### FC-1. Verdict table

| # | Claim in the file | Status | What the primary source says | Source |
|---|---|---|---|---|
| 1 | gpt-oss-20b is 21B total / 3.6B active, MXFP4, runs in 16 GB, and was evaluated at MXFP4 | **confirmed** | 20.91B total / 3.61B active (unembedding counted as active, embeddings not). Checkpoint is 12.8 GiB. "All evals were performed with the same MXFP4 quantization." | arXiv 2508.10925 Table 1 and §2; `dl/openai_gpt-oss-20b.md` l.26, l.41 |
| 2 | Qwen3.5-4B card: MMLU-Pro 79.1 vs gpt-oss-20b 74.8; AA-LCR 57.0 vs 30.7; GPQA-D 76.2 vs 71.5; IFBench 59.2 vs 65.1; LCB v6 55.8 vs 74.6 | **corrected** | All numbers match the card. **The card does not state the gpt-oss reasoning effort, or whether gpt-oss was re-run.** Its gpt-oss-20b GPQA of 71.5 is exactly OpenAI's own high-effort, no-tools figure (2508.10925 Table 3). So at least some cells are probably copied from other sources, and "same card" does not establish "same harness". Treat block §3.1-A as indicative, not as a clean comparison. | `models2026/raw/cards/Qwen__Qwen3.5-4B/README.md` (parsed table); 2508.10925 Table 3 |
| 3 | MiniCPM5-2B is "close" to gpt-oss-20b: GPQA 70.2 vs 71.5, IFBench 66.3 vs 65.1 | **corrected** | The MiniCPM numbers are on its card: GPQA-D 70.2 carries a † meaning it "come[s] from the official Artificial Analysis release"; IFBench 66.3 and BFCL v4 66.6 are "reproduced internally". The 71.5 and 65.1 come from the Qwen and OpenAI cards. **This is a cross-source comparison, which the file's own §6.10 rule forbids.** Downgrade it to "no same-harness evidence". | `openbmb__MiniCPM5-2B/README.md` table and footnote l.259 |
| 4 | Gemma 4 E2B trails 26B-A4B by "23–51 pp on every reasoning, agentic and knowledge row" (§0) / "19–51 pp" (§11) | **corrected** | The card values are right: MMLU-Pro 60.0/82.6, AIME26 37.5/88.3, LCB 44.0/77.1, GPQA 43.4/82.3, Tau2 24.5/68.2, BBEH 21.9/64.8, MMMLU 67.4/86.3, MRCR 19.1/44.1. The deltas run from −18.9 (MMMLU) to −50.8 (AIME26), so **§0's "23–51" is wrong; use 19–51**. The same card also shows the thinking-mode E2B beating "Gemma 3 27B (no think)" on AIME26 (37.5 vs 20.8), LCB (44.0 vs 29.1), GPQA (43.4 vs 42.4) and Tau2 (24.5 vs 16.2). That is a vendor-card example of a 2B beating a 27B purely through thinking budget, and it belongs in §5 as an illustration. | `google__gemma-4-26B-A4B-it/README.md` l.88–107 |
| 5 | Knowledge capacity is "about 2–3.6 bits per parameter", so a 2B model holds about a tenth of a 21B model | **corrected** | 2404.05405 measures **2 bits/param only at 1,000 exposures per fact**. At 100 exposures an undertrained GPT-2 falls to **1 bit/param** (Result 6 area). "Quantizing to int8 does not compromise model capacity … int4 reduces capacity to **0.7 bit/param**" (Result 8). MoE "with 32 experts only reduce[s] 1.3x in capacity" despite using 8.8% of parameters (Result 9), which supports the file's total-parameter reading. 2505.24832's 3.6 bits/param is the capacity for memorising **uniform random bitstrings** ("between 3.5 and 4 bits … depending on architecture and precision"; 3.51 in bf16, 3.83 in fp32). That is a different quantity from factual knowledge, so "2–3.6" should not be quoted as one range. The 10.5× ratio holds whichever constant is used. Absolute capacity for rare facts is closer to 1 bit/param, and a GPTQ-int4 model may lose more; this is directly relevant to shipping at Q4. | arXiv 2404.05405 (HTML full text, Results 6, 8, 9); 2505.24832 (HTML, Fig. 1 and capacity table) |
| 6 | Gemma 3 SimpleQA: 1B 2.2, 4B 4.0, 12B 6.3, 27B 10.0 (marked [S]) | **confirmed** (upgrade to [V]) | Instruction-tuned results table in the Gemma 3 report: SimpleQA 2.2 / 4.0 / 6.3 / 10.0. The same table has Bird-SQL (dev) at 6.4 / 36.3 / 47.9 / 54.4, which is relevant to the app's natural-language-to-query feature. | arXiv 2503.19786 (HTML, IT results table) |
| 7 | Qwen3.5-2B: "competition-math numbers allow 81,920 output tokens"; settings temperature 1.0, top_p 0.95, top_k 20, presence 1.5 | **corrected** | 81,920 is a **recommendation** in the card's best-practices section ("for benchmarking on highly complex problems … we suggest 81,920"). The card does not say what budget produced its table. The sampling settings quoted in the file are the **video** settings. Text benchmarks in thinking mode used "the same hyperparameter configuration but with temperature=0.6". | `Qwen__Qwen3.5-2B/README.md` l.577, l.979 |
| 8 | 81,920 tokens at 12–18 tok/s is 76–114 min; 32,768 tokens is 30–46 min | **confirmed** (our derivation) | Re-run: 75.85–113.78 min and 30.34–45.51 min. | `fc/recheck.py` |
| 9 | OpenReasoning-Nemotron-1.5B: AIME25 45.6 → 70.0 with maj@64 | **confirmed** | Pass@1 (avg@64) 45.6, Majority@64 70.0, GenSelect 70.0. The card says it was evaluated "with up to 64K output tokens", so maj@64 means up to about 4M tokens per problem. | `dl/nvidia_OpenReasoning-Nemotron-1.5B.md` l.17, l.46–51 |
| 10 | "gpt-oss-20b *low* effort AIME25 57.5" (§3.5, and target T6) | **refuted** as used | 57.5 is AIME25 **with tools** at low effort. **Without tools**: low 37.1, medium 72.1, high 91.7. T6 is a no-tools fresh-math target, so its anchor must be **37.1** (low, no tools) or 72.1 (medium), not 57.5. | arXiv 2508.10925 Table 3 |
| 11 | Densing law: capacity density "doubles approximately every three months" | **confirmed**, with caveats | The abstract says "approximately every three months". The body gives "every 3.3 months" (A≈0.007, R²≈0.93) and "≈95 days" (A≈0.0073, R²=0.912). The fit uses **base** models on MMLU, BBH, MATH, HumanEval and MBPP, the contamination-prone and saturated sets the file bans elsewhere. Low-confidence planning prior, as the file says. Re-run: log2(10.5)=3.392 doublings, so 10.2–11.2 months at 3.0–3.3 months per doubling. | arXiv 2412.04315 (abstract and HTML body) |
| 12 | GSM1k: "drops of up to 13%", Spearman r²=0.32 | **corrected** | Those were v1 numbers (May 2024). The current **v4 (22 Nov 2024)** says "**accuracy drops of up to 8%**", r²=0.36, and adds "many models, especially those on the frontier, show minimal signs of overfitting". Use the v4 figures. | arXiv 2405.00332v4 and v1 abstracts |
| 13 | Retro-holdouts: inflation up to 16 pp on TruthfulQA | **confirmed** | "some have inflated scores by as much as 16 percentage points" (20 LLMs, Retro-Misconceptions). | arXiv 2410.09247 |
| 14 | Spurious rewards: random +21.4, incorrect labels +24.1, ground truth +29.1 on MATH-500 for Qwen2.5-Math-7B; fails on Llama3 and OLMo2 | **confirmed** (version note) | v1 abstract: 21.4 (random), 13.8 (format), 24.1 (incorrect label), 27.1 (majority voting), 29.1 (ground truth). **v2 (25 Feb 2026)** keeps 21.4 vs 29.1, attributes the effect to GRPO clipping bias, and still says it often fails on other families. | arXiv 2506.10947 v1 and v2 |
| 15 | Leaderboard Illusion: 27 private Meta variants; up to 112% relative gain; Google 19.2%, OpenAI 20.4%, 83 open models 29.7% | **confirmed** (as authors report) | All figures are in the v2 abstract. LMArena publicly contested parts of the paper; that dispute was **not re-verified here** (search budget exhausted). | arXiv 2504.20879 |
| 16 | Large Language Monkeys: 15.9% → 56% on SWE-bench Lite with 250 samples | **confirmed** | The model is **DeepSeek-Coder-V2-Instruct** (a large MoE, not a small model). The same abstract notes majority voting and reward models "plateau beyond several hundred samples". | arXiv 2407.21787 |
| 17 | "Can 1B surpass 405B?" uses PRMs up to Qwen2.5-Math-PRM-72B | **confirmed** (partly) | The study's PRM set spans Skywork-PRM-1.5B to Qwen2.5-Math-PRM-72B (README l.115–130), with hardware rows for "0.5B–32B policy + 72B PRM". Table 3 compares Llama-3.2-3B (compute-optimal TTS) against Llama-3.1-405B (CoT) and lists Llama-3.2-1B at N=512. **Which PRM produced each Table 3 row was not verified.** | arXiv 2502.06703 (HTML Table 3); `gh/RyanLiu112_compute-optimal-tts.md` |
| 18 | VibeThinker-1.5B: AIME24 80.3, AIME25 74.4, HMMT25 50.4; base 6.7 / 4.3 / 0.6; $7,800; "on par with GPT OSS-20B Medium" | **confirmed** (authors report only) | All values are in the abstract, plus LCB v6 51.1 against base 0.0. **No independent reproduction was found or checked.** The +70 pp AIME25 jump starts from a *math base model with no instruction tuning*. It does not predict the gain from an already post-trained 2026 2B base. | arXiv 2511.06221 |
| 19 | "Qwen3-4B-2507 is +19.3 on TAU2-Retail over Qwen3-30B-A3B", cited as a **domain-tuned** small-beats-large precedent (§3.5, §7.1, ledger #1) | **refuted** as a domain-tuning precedent | The numbers match (53.5 vs 34.2, against the *original* April 2025 Qwen3-30B-A3B). But Qwen3-4B-Thinking-2507 is a **general** model. The *same-generation* **Qwen3-30B-A3B-Thinking-2507 scores 58.8**, beating the 4B by 5.3. It also leads on AIME25 (85.0 vs 81.3), GPQA (73.4 vs 65.8) and BFCL-v3 (72.4 vs 71.2). This is a model-version effect, not a domain-tuning effect. | `dl/Qwen_Qwen3-4B-Thinking-2507.md` l.46–77; `dl/Qwen_Qwen3-30B-A3B-Thinking-2507.md` l.46–72 |
| 20 | "xLAM-2-3b is +16.6 on BFCL multi-turn over Qwen3-8B" | **corrected** | The multi-turn numbers match (58.38 vs 41.75). On the same leaderboard row, **xLAM-2-3b is lower overall (41.22 vs 42.57)** and much worse on **irrelevance detection (63.45 vs 79.07)**, meaning it calls tools when it should not. That is the over-eager-AI failure the product wants to avoid. A tool-specialised model wins its specialty sub-score, not the benchmark. | `evaluation.md` l.188–199 (BFCL snapshot 2026-04-12, fact-checked there) |
| 21 | LFM3-1.7B BFCL v4 71.39 vs Qwen3.5-9B 62.83 (+8.6); IFBench 73.03 (cited as feasibility for T4) | **corrected** | The numbers match the LFM3 card (vLLM BF16; BFCL greedy, 32,768 tokens). **LiquidAI's harness scores Qwen models far below Qwen's own cards**: Qwen3.5-9B BFCL v4 62.83 vs 66.1 (so LFM3's lead is +5.3 against Qwen's number); Qwen3.5-9B IFBench 48.84 vs 64.5 (−15.7); Qwen3.5-4B IFBench 38.16 vs 59.2 (−21.0). On the LFM2.5-24B card, Qwen3.6-35B-A3B HLE is 7.69 against 21.4 on Qwen's card (BFCL there was capped at 4,096 output tokens). These vendor-against-competitor gaps are as large as the leads being advertised. | `LiquidAI__LFM3-1.7B/README.md` l.536–543; `LiquidAI__LFM2.5-24B-A2B/README.md` l.406–412; Qwen3.5-4B card |
| 22 | NeMo Gym: Qwen3.5-2B Tau2 61.48 → 35.85 at Q4_K_M (−25.6), presented as a "Q4 collapse" | **corrected** (numbers confirmed, interpretation weakened) | The numbers match the Bolt-E2B card (reasoning mode, NVIDIA-run). However, (a) the harness is run by a competitor (NVIDIA ranks its own Bolt models in the same table); (b) the BF16 baseline of 61.48 is **12.7 pp above Qwen's own card (48.8)**; (c) in the same table, Qwen3.5-2B **improves** at Q4 on IFBench (41.75 → 46.04) and MultiChallenge (26.99 → 30.16); (d) it is one run, and Tau2 has a few hundred tasks. Treat −25.6 as "one run showing possible agentic fragility" and replicate before planning around it. | `nvidia__NVIDIA-Nemotron-3.5-Bolt-E2B-BF16/README.md` l.172–198 |
| 23 | Cross-harness discrepancies for the same model (§5.7) | **confirmed**, list extended | All seven rows were re-checked: gpt-oss SWE-V 60.7 vs 34.0 (GLM card l.39); Gemma4-E4B IFEval 90.02 vs 44.4 and LCB 52.0 vs 71.00; Qwen3-30B-A3B-2507 LCB "60.3 (66)"; MiniCPM5-2B BFCL 66.6 vs 62.65; gpt-oss MMLU "81.7 (85.3)". **Additional rows:** gpt-oss-20b LCB v6 74.6 (Qwen) vs 63.8 (Seed) vs 61.0 (NVIDIA); Qwen3.5-4B IFBench 59.2 vs 38.16 (LiquidAI); Qwen3.6-35B-A3B HLE 21.4 vs 7.69; Qwen3.5-2B Tau2 48.8 (Qwen) vs 61.48 (NVIDIA). | cards listed in this row |
| 24 | Sample sizes: 5 pp needs 312–940 paired items, 3 pp NI needs 870–1,750; Holm m=8 gives p<0.0063; GPQA ±8.6 unpaired / ±6.2 paired | **confirmed** (arithmetic) / **corrected** (assumption) | Every figure reproduces (see FC-5). But the formulas assume **independent items**. Suite A is generated from templates and fixtures across 13 heterogeneous categories (`evaluation.md` l.35, l.286–291), so items within a template are correlated. With a design effect deff = 1 + (m−1)·ICC, for example 22 items per template and ICC 0.1 gives deff 3.1. The ~2,200 items then behave like ~710 independent ones, **too few for a 3 pp non-inferiority claim** (873–1,745 needed). Pre-register a template-level ICC estimate and size the suite by *effective n*. Per-category n of 100–200 supports only claims of about ±7–10 pp. | `fc/recheck.py`; `evaluation.md` |
| 25 | Overthinking-marker penalty: 12–23% fewer CoT tokens, saving "about 10–60 s per agent task" | **confirmed** (paper) / **corrected** (derivation) | 2606.00206: a "training-free logit penalty on … 'wait', 'but', 'alternatively' … reduce[s] CoT length by 12–23% while preserving or improving accuracy across 5 models (1.5B–32B)". It also reports up to 52% of quantised failures had the right intermediate answer. At the file's own T8 agent cap of ≤800 output tokens, 12–23% is 96–184 tokens, or **5–15 s** at 12–18 tok/s. The 10–60 s figure only holds for chains of about 1,500–3,100 tokens. | HF papers API 2606.00206; `fc/recheck.py` |
| 26 | Nemotron-3-Nano cards (30B-A3B and 4B) list "Synthetic Humanity's Last Exam from DeepSeek-R1-0528 (460K)" and "Synthetic GPQA from gpt-oss-120b" | **corrected** | The **HLE set is on the Nemotron-3-Nano-4B card** and lists `cais/hle` as its seed dataset, so it was generated *from the benchmark itself*. That is the more serious finding. The 30B card's "Synthetic GPQA from gpt-oss-120b and Qwen2.5-32B-Instruct" lists **Stack Exchange** as its seed, so it is GPQA-*style* data, not GPQA items. | `nvidia__NVIDIA-Nemotron-3-Nano-4B-BF16/README.md` l.487; `dl/nvidia_NVIDIA-Nemotron-3-Nano-30B-A3B-BF16.md` l.701, l.716 |
| 27 | Qwen4-35B-A3B (2026-12-03): 35B / 3B active, plus a 20B n-gram embedding and 2B MTP; 56.8B stored; Apache-2.0; benchmarks only as an image | **confirmed** | HF API: createdAt 2026-12-03, safetensors total 56,823,261,843, licence apache-2.0. README l.43 and l.73 (score.png). An MTP update was posted 2026-12-07. | `Qwen__Qwen4-35B-A3B/api.json`, README |
| 28 | Small-model learnability gap: models of 3B and under do not consistently benefit from long CoT; mixing helps | **confirmed** | Abstract wording matches (v3, 13 Nov 2025). | arXiv 2502.12143 |
| 29 | τ-bench: GPT-4o pass^8 < 25% in retail | **confirmed** | "(pass^8 <25% in retail)". | arXiv 2406.12045 (HF papers API) |
| 30 | Artificial Analysis v4.3.2: Qwen3.5-4B 13 vs gpt-oss-20b 9–10; the v4.1 weights; "AA-Omniscience accuracy correlates with total parameters"; Qwen3.6 hallucination 80% → 48% | **unverifiable** | artificialanalysis.ai does not resolve from this session, and search is exhausted. **Remove AA from the "beats 20B" evidence chain** until checked. It is currently the only "independent" support in the summary's Tier-B paragraph. | — |
| 31 | Nanbeige4.3-3B is a "3B" model | **corrected** | HF API: 4,169,800,704 stored parameters (config: hidden 3072, 22 layers, vocab 166,144, untied embeddings, about 1.02B embedding parameters). It was released 2026-12-08, one week before this review, so a missing independent reproduction is expected, not suspicious. | `Nanbeige__Nanbeige4.3-3B/api.json`, config.json |

### FC-2. Overclaims and internal inconsistencies

1. **"Domain-tuned small models beat larger general models by 8–20 pp on tool benchmarks"** (§0 6a, §3.5, §7.1 Tier A, §11, ledger #1, summary). None of the three precedents supports the claim as worded:
   - The Qwen3-4B-2507 vs Qwen3-30B-A3B result is a model-version effect. The same-generation 30B wins (row 19).
   - xLAM-2-3b wins one BFCL category and loses both overall and on irrelevance detection (row 20).
   - LFM3's +8.6 is measured in a competitor-unfriendly harness and falls to +5.3 against Qwen's own number (row 21).

   Replace these with genuinely domain-specific precedents (FC-3, items 1–3) and state the expected gain as "unknown, plausibly 0 to +20 pp, to be measured".
2. **"MiniCPM5-2B is close on GPQA (70.2 vs 71.5) and IFBench (66.3 vs 65.1)"** (summary, §0, §11). This compares numbers from different sources, which the file's own §6.10 forbids. The densing-law "observation" (§4.3: MiniCPM5-2B ≈ gpt-oss-20b on GPQA about 13 months later) rests on the same cross-source pair and should not count as a fit to the trend.
3. **Tier B "already true for 4B (vendor and AA)"** rests on (a) Qwen-card cells whose gpt-oss provenance is unclear (row 2) and (b) unverified AA numbers (row 30). Downgrade it to "suggested by vendor numbers; no verified independent evidence".
4. **Choosing gpt-oss-20b as the canonical "20B" flatters us.** OpenAI's own paper says gpt-oss-20b "lags behind due to its smaller size" on knowledge tasks and uses "over 20k CoT tokens per problem on average for AIME" (2508.10925 §2.6). Its SimpleQA is 6.7 on the Seed card. A win over gpt-oss-20b is a win over the 20B-class model weakest in knowledge and most dependent on reasoning budget. The protocol already includes stronger comparators. The public wording must name the comparator and must never generalise from gpt-oss-20b to "20B models".
5. **T6's anchor of "gpt-oss-20b low effort AIME25 57.5" is a with-tools number** (row 10). The no-tools low-effort figure is 37.1.
6. **"2B agentic performance collapses at Q4 (−25.6 pp)"** is presented as established. It is one competitor-run test with an anomalously high BF16 baseline (row 22). The recommendation (test Q5_K_M and QAT, evaluate at the shipped quantisation) still stands; the certainty does not.
7. **The "about 2,200 items can support 3–5 pp claims" statistic** ignores template clustering (row 24). Correct the wording to "can support them if the effective n after the design effect is ≥ 873–1,745".
8. **"+15 to +50 pp on competition math versus the base"** (ledger #4) cites VibeThinker's +70.1 pp, which lies outside its own range. Both figures come from an un-instruction-tuned math base. From an already post-trained 2026 2B model, the realistic headroom is the gap to the best same-size model at the same budget. On the MiniCPM card that is HMMT Feb26 at 20.5 for Qwen3.5-2B vs 63.8 for MiniCPM5-2B, reached with 400B SFT tokens plus RL and on-policy distillation, at vendor budgets. At product budgets of 4,096 tokens or fewer, nothing is published.
9. **"Saving about 10–60 s per agent task"** (ledger #10) is inconsistent with the file's own 800-token agent cap, which gives 5–15 s (row 25).
10. **§0 point 3, "23–51 pp on every … row"**, should read 19–51 (row 4).
11. **The knowledge "range" of 2–3.6 bits/param** mixes factual-knowledge capacity with random-string memorisation capacity (row 5). It also omits the exposure and int4 caveats that matter most for a Q4 on-device model.
12. **"Same-card comparisons: the cleanest evidence available … internally consistent"** (§3.1). This does not hold for the Qwen3.5-4B card (row 2) or for LiquidAI's cards (row 21). Vendors tune their harness for their own model.
13. **The summary's YES verdict on Tier A cites a precedent that is "+16.6 multi-turn"** without the overall and irrelevance losses. For a product whose explicit principle is not to push AI on users, irrelevance detection (when *not* to call a tool) should be quoted next to any tool-calling win.

### FC-3. Important things the research missed

| # | Missed item | Importance | Why it matters | Source (verified this session) |
|---|---|---|---|---|
| 1 | **TinyAgent** (Sep 2024): task-specific 1.1B and 7B function-calling models with tool retrieval and quantisation, deployed on a MacBook, "achieve, and even surpass, the function-calling capabilities of … GPT-4-Turbo". | major | This is the closest published precedent for Tier A (a narrow app domain, on-device, with tool retrieval and quantisation), much closer than BFCL sub-scores. It is still the authors' own evaluation on their own task set. | arXiv 2409.00608 |
| 2 | **LoRA Land** (Apr 2024): 310 4-bit LoRA fine-tunes across 31 narrow tasks "outperform base models by 34 points and GPT-4 by 10 points on average". **Octopus v2** (Apr 2024, v7 Sep 2026): a 2B on-device model "surpass[es] … GPT-4 in both accuracy and latency" on Android API calling. | major | Broad evidence that narrow fine-tunes beat much larger general models on their own task. This supports Tier A better than the cited precedents do. Both are authors' own results on authors' own tasks; Octopus is a vendor claim. | arXiv 2405.00732; 2404.01744 |
| 3 | **Arctic-Text2SQL-R1** (May 2025, v2 Jan 2026): RL with an execution-correctness reward only; "our 7B model outperforms prior 70B-class systems" and topped the BIRD leaderboard. | major | This is the exact analogue of "natural language to real filters and queries with a Rust state-diff reward" (ledger #7). It provides external evidence for RLVR in this domain, and the BIRD leaderboard gives an independent check. | arXiv 2505.20315 |
| 4 | **Many-shot / retrieved-exemplar prompting as a comparator control.** Many-shot ICL "performs comparably to fine-tuning" on many tasks. | major | The protocol's only test-task control is an expensive LoRA fine-tune of a 20–35B model. A cheap, fairer **intermediate control** gives each comparator retrieved in-context exemplars drawn from our training data. A zero-shot "off-the-shelf" comparator is close to a strawman. If our lead disappears against an exemplar-prompted 20B model, the headline claim is mostly about data, not the model. | arXiv 2404.11018 |
| 5 | **Lookup-memory parameters** (memory layers, Gemma 4 per-layer embeddings, Qwen4 n-gram embeddings). Memory layers "outperform dense models with more than twice the computation budget … gains are especially pronounced for factual tasks". Gemma 4 E2B is 2.3B effective but 5.1B stored; Qwen4-35B-A3B adds a 20B n-gram table "without extra compute". | major | The "knowledge is structural per parameter" argument is really per **stored** parameter. Lookup tables are cheap to compute and could in principle be memory-mapped. This is the only architectural route to more knowledge without more FLOPs. It has not been demonstrated at our scale, and it costs disk and RAM, so treat it as a research lever, not a plan item. | arXiv 2412.09764; `google__gemma-4-E2B-it` l.55–64; `Qwen__Qwen4-35B-A3B` l.32, l.43 |
| 6 | **Physics-of-LMs exposure, int4 and junk-data caveats** (Results 6, 8 and the junk-data results). | major | Shipping at Q4 and distilling on mixed-quality synthetic data both reduce effective knowledge capacity below 2 bits/param. This strengthens the case for retrieval and abstention over parametric knowledge, and for Q5 or QAT. | arXiv 2404.05405 |
| 7 | **Vendor harness bias against competitors** (row 21): LiquidAI's numbers for Qwen are 15–21 pp below Qwen's own on IFBench. | major | The file's T4 feasibility argument ("LFM3 IFBench 73.03 shows feasibility") and its BFCL parity argument both lean on these cards. | LFM3 and Qwen3.5 cards |
| 8 | **Design effect from template clustering** in sample-size planning (row 24). | major | Without it, the pre-registration could promise 3 pp claims the suite cannot support. | `evaluation.md`; standard survey statistics |
| 9 | The Gemma 4 card's **thinking-2B vs no-think-27B** column (row 4). | minor | It is a vendor-published, same-card illustration of how mismatched budgets manufacture "2B beats 27B" claims. It would strengthen §5.5. | Gemma 4 card l.88–107 |
| 10 | **GSM1k v4 revision** (8%, not 13%) and its note that frontier models show minimal overfitting. | minor | Contamination is real but often smaller than v1-era numbers suggest. Use current versions of papers. | arXiv 2405.00332v4 |
| 11 | **Gemma 3's Bird-SQL scaling** (1B 6.4 → 27B 54.4). | minor | It is a same-recipe measure of how text-to-SQL, the closest public proxy for natural-language-to-query, scales with size. It shows the steep curve below 4B that domain tuning must overcome. | arXiv 2503.19786 IT table |
| 12 | **The Gemma Terms "Model Derivatives" clause for distillation** from Gemma 3 outputs. The file marks it "check". | minor (only if Gemma 3 is used as a teacher) | ai.google.dev was unreachable, so this is **unverified here**. Before any Gemma 3 output is used, confirm whether a model trained on its outputs counts as a Model Derivative bound by the Gemma terms. Gemma 4's card metadata says apache-2.0 (verified), which avoids the issue. | `google__gemma-4-*-it` README l.3–4, l.22 |
| 13 | **Independent status of VibeThinker and Nanbeige claims.** No reproduction was found, and the search budget was exhausted. | minor | Keep them as vendor claims only, as the file does. | — |

### FC-4. Revised ranked technique ledger (replaces §10 where they differ)

Ranked by expected contribution to a **credible**, scoped "beats 20B" result. The gains are our derivations from the cited evidence; none was measured by us.

| Rank | Technique | Expected gain (corrected) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | **Scope the claim to the app domain and evaluate the full system** (tools, GBNF, Rust numbers, retrieval), with comparators given the same affordances | **Unknown; plausibly 0 to +20 pp** on suite A. Better precedents: TinyAgent ≥ GPT-4-Turbo on its domain; LoRA Land +10 pts vs GPT-4 on average over 31 narrow tasks; Arctic-Text2SQL-R1 7B > 70B-class on BIRD. Always quote irrelevance and over-calling next to wins. | moderate (all authors' own) | low (harness exists); comparator runs need a 32–64 GB box | both |
| 2 | **Pre-registered same-harness paired evaluation at shipped quantisation, sized by effective n** (design effect per template) | Removes 4–46 pp of cross-harness noise. 3–5 pp claims are defensible only if effective n ≥ 873–1,745. | strong | low–medium | both |
| 3 | **Comparator fairness ladder**: zero-shot → retrieved many-shot exemplars from our training data → LoRA fine-tune (S1) | Expected to shrink our lead, possibly to zero. Required for honest wording. Many-shot ICL "comparably to fine-tuning" [2404.11018]. | moderate | low (ICL step) to medium (fine-tune) | agent |
| 4 | **Fresh and post-cutoff sets plus a contamination audit**, including teacher outputs and benchmark-seeded data (e.g. HLE-seeded sets) | Avoids 8–16 pp of illusory gain (GSM1k v4 up to 8%; retro-holdouts up to 16 pp; AIME24 contaminated) | strong | low–medium | both |
| 5 | **Execution-reward RL on Rust-verified app tasks** (state-diff reward), validated on two base families | +3 to +15 pp pass@1 in domain (the Arctic-Text2SQL-R1 analogue). Watch for spurious-reward effects on Qwen bases [2506.10947]. May narrow pass@k [2504.13837]. | moderate | medium | agent |
| 6 | **Short/long-CoT mixed distillation** from teachers that permit it | From a post-trained 2026 2B base the gain is unknown, and much smaller than VibeThinker's +70 pp from a raw math base. Upper reference: the HMMT Feb26 gap of 20.5 → 63.8 between Qwen3.5-2B and MiniCPM5-2B at vendor budgets. Learnability gap confirmed [2502.12143]. | moderate | medium ($2k–$20k) | agent |
| 7 | **Calibrated abstention plus retrieval** in place of parametric knowledge | Index gains like LFM3's +0.50 vs −24 to −59; accuracy +0. Strengthened by the 1 bit/param (100 exposures) and 0.7 bit/param (int4) findings. | moderate | low–medium | both |
| 8 | **Quantisation choice: Q5_K_M or QAT, measured at the shipped GGUF** | 0 to about 25 pp on agentic tasks, but the −25.6 figure is one competitor-run test (row 22). int4 also costs knowledge capacity [2404.05405 R8]. Check T8: Q5_K_M of MiniCPM5-2B (2.52B params) is about 1.79 GB, above the ≤1.5 GB target. | moderate (downgraded from moderate–strong) | low–medium | both |
| 9 | **Verifier-gated small-k candidates** (k = 2–4) | +2 to +10 pp at 2–4× latency, capped by verifier false positives [2411.17501] | moderate | latency ×k | agent |
| 10 | **Variance control** (k ≥ 8, seeds, clustered bootstrap, Bayesian intervals for small n) | Prevents ±7 pp swings on 30-item sets (expected SD 7.45 pp at avg@1 for U(0,1) per-item p; 1.86 at avg@16) | strong | low | both |
| 11 | **Thinking budgets plus an overthinking-marker penalty** | −12 to −23% CoT tokens [2606.00206]; **5–15 s** saved at an 800-token agent cap (not 10–60 s) | moderate (one 2026 paper) | trivial | agent |
| 12 | **Lookup-memory parameters** (PLE / n-gram / memory layers) for knowledge | Speculative at our scale; factual gains at larger scale [2412.09764] | weak for us | high (architecture or base choice) | both |
| 13 | **Label-error audit** (HLE-Verified, SimpleQA Verified), **no benchmark-seeded data**, **no judge-targeted tuning** | 0 pp real gain; protects credibility | moderate | low | both |

### FC-5. Arithmetic re-run (`work-benchmarks-honesty/fc/recheck.py`, executed with `nice -n 19 python3 -I`)

```
z 1.96 0.8416
McNemar d=0.05 psi=0.1: n=312 | psi=0.2: 626 | psi=0.3: 940
McNemar d=0.03 psi=0.1: n=870 | psi=0.2: 1742 ; d=0.10 psi=0.2: 155 | psi=0.3: 234
NI margin=0.03 psi=0.1: 873 | psi=0.2: 1745 ; margin=0.05: 314 | 628
unpaired .75 vs .80 per arm: 1094 ; Holm m=8 first threshold: 0.00625
n=30 hw 17.89pp ; n=120 8.95 ; n=198 6.96 ; n=1000 3.10
GPQA (0.762 vs 0.715, n=198) unpaired hw 8.64 ; paired (psi .2) 6.19 ; 30-item unpaired hw 15.72-21.8
expected seed SD for per-item p ~ U(0,1), 30 items: avg@1 7.45 | avg@4 3.73 | avg@16 1.86   (file: 7.28/7.20 from one draw; fine)
81,920 tok @12-18 tok/s: 75.85-113.78 min ; 32,768: 30.34-45.51 min ; prefill 4k: 44-89 s ; 16k: 178-356 s
Q4_K_M (4.85 bpw): 2B 1.21 GB | 21B 12.73 | 35B 21.22 | 25.8B 15.64 ; Q5_K_M (5.69): 2B 1.42 | 2.52B (MiniCPM5-2B) 1.79
capacity: 1 bit/p 2B=2.0 Gbit vs 21B=21.0 ; 2 bit/p 4.0 vs 42.0 ; 3.6 bit/p 7.2 vs 75.6 ; int4 0.7 bit/p 2B=1.4 Gbit
densing: log2(10.5)=3.392 -> 10.2-11.2 months (3.0-3.3 mo/doubling)
SimpleQA vs log2(params) slope 1.569 pp/doubling ; predicted 2B 3.14, 21B 8.46
Gemma4 E2B - 26B-A4B: MMLU-Pro -22.6, AIME26 -50.8, LCB -33.1, GPQA -38.9, Tau2 -43.7, BBEH -42.9, MMMLU -18.9, MRCR -25.0
overthinking saving at 800 tokens: 96-184 tokens -> 5.3-15.3 s
design effect example: deff = 1 + (22-1)*0.1 = 3.1 -> 2,200 / 3.1 = ~710 effective items
```

The file's own arithmetic is correct throughout. The problems are in the inputs (rows 7, 10, 12, 21, 22) and the independence assumption (row 24).

### FC-6. Net verdict on "beats 20B"

- **General "raw intelligence" against late-2026 20B-class models: NO.** The fact-check strengthens this. The same-recipe Gemma 4 gaps are 19–51 pp, knowledge capacity scales with stored parameters (with further losses at int4 and for rare facts), and no independent evidence says otherwise.
- **Against 2025-era 20B models on verifiable reasoning, instruction following and tool calling: UNPROVEN.** Downgrade it from "plausibly yes". Every supporting number is a vendor number, and the key pairs are cross-source (rows 2, 3) or rest on unverified AA figures (row 30). gpt-oss-20b is also the easiest comparator in the class.
- **Inside the app, as a full system, against comparators given the same tools, grammar, Rust engines and retrieval: PLAUSIBLE, and still the right target.** The right precedents are narrow-domain results (TinyAgent, LoRA Land, Arctic-Text2SQL-R1), not BFCL sub-scores. The claim is only honest if it (a) survives the retrieved-exemplar comparator and reports the fine-tuned comparator, (b) is sized by effective n, and (c) reports irrelevance and over-calling alongside task success.

### FC-7. Sources checked in this fact-check

- **arXiv abstracts and full text (fetched this session):** 2404.05405 (HTML; Results 6, 8, 9), 2505.24832 (HTML), 2412.04315 (HTML), 2405.00332 (v1 and v4), 2506.10947 (v1 and v2), 2504.20879, 2407.21787, 2410.09247, 2511.06221, 2502.12143, 2606.16140, 2508.10925 (HTML; Tables 1 and 3), 2502.06703 (HTML; Table 3), 2503.19786 (HTML; IT table), 2412.09764, 2409.00608, 2404.01744, 2405.00732, 2404.11018, 2505.20315.
- **HF papers API (cached JSON):** 2606.00206, 2606.25519, 2504.04823, 2411.17501, 2407.07890, 2504.07086, 2504.13837, 2412.13670, 2406.12045, 2408.03314, 2512.07795, 2509.07968, 2602.13964, 2406.04127, 2507.10532, 2505.23281.
- **Model cards and HF API:**
  - Qwen: Qwen3.5-4B, Qwen3.5-2B, Qwen3-4B-Thinking-2507, Qwen3-30B-A3B-Thinking-2507, Qwen3.6-35B-A3B, Qwen4-35B-A3B
  - Google: gemma-4-E2B-it, gemma-4-26B-A4B-it
  - openbmb/MiniCPM5-2B
  - LiquidAI: LFM3-1.7B, LFM2.5-24B-A2B
  - NVIDIA: NVIDIA-Nemotron-3.5-Bolt-E2B-BF16, NVIDIA-Nemotron-3-Nano-4B-BF16, NVIDIA-Nemotron-3-Nano-30B-A3B-BF16, OpenReasoning-Nemotron-1.5B
  - Others: openai/gpt-oss-20b, ByteDance-Seed/Seed-OSS-36B-Instruct, zai-org/GLM-4.7-Flash, Nanbeige/Nanbeige4.3-3B, WeiboAI/VibeThinker-3B
- **GitHub:** RyanLiu112/compute-optimal-tts README (PRM list).
- **Prior files:** `../../evaluation.md` (BFCL snapshot l.180–199; suite l.286–291), `../../base-models.md` (§6.1 NeMo Gym).
- **Unreachable (unverified):** artificialanalysis.ai, ai.google.dev (Gemma terms and Gemma 4 licence page). The WebSearch budget was exhausted.

---

## Gap-fill

Gap-filled 2026-12-15 by a separate reviewer (senior ML-researcher stance) for the eight **major** omissions in FC-3 (items 1–8). Where this section disagrees with the body or with the Fact-check, this section wins. Nothing above this heading was edited.

**Method.**
- Every item was re-read from its primary source, in full text where possible:
  - arXiv HTML: 2409.00608v3, 2405.00732v1, 2404.01744v7, 2505.20315v2, 2404.11018v3, 2405.00200, 2412.09764, 2502.01637, 2601.07372, 2411.00640, 2511.22138v1 and 2303.08774v6.
  - The cached full text of 2404.05405 from the fact-check.
  - HF papers API records for 2308.15363, 2501.16975 and 2610.21810.
  - The cached model cards in `../models2026/raw/cards/`.
- The arithmetic is in `work-benchmarks-honesty/gf/scripts/gapfill.py` and `deffsim.py`, run with `nice -n 19 python3 -I`. The output is reproduced in GF-10.
- No model was run.

**Access limits.**
- bird-bench.github.io and bair.berkeley.edu were refused by the session proxy, so the **live BIRD leaderboard was not checked**.
- The GitHub API refused SqueezeAILab/TinyAgent (the repository is not enabled for this session).
- The shared WebSearch budget was exhausted (both attempts were refused), so no new literature search was possible. Only papers already known by arXiv ID were fetched.

**Evidence markers.**
- **AR:** the authors report it, from their own evaluation.
- **IR:** independently reproduced or measured by someone other than the authors.
- **OD:** our derivation (arithmetic in GF-10).
- **UV:** not verified in this session.

### GF-0. Bottom line

| # | Item | What the file and FC said | What the primary source shows | Effect |
|---|---|---|---|---|
| 1 | TinyAgent | The 1.1B model "≥ GPT-4-Turbo"; the best Tier-A precedent | AR 80.06 vs 79.08 on about 1,000 items, a +0.98 pp gap inside a ±3.5 pp interval (OD), so it is not significant. One generator wrote both train and test sets. The fine-tuned model got retrieved exemplars plus Tool RAG; the baseline's prompt is not stated (UV). The 4-bit result is QAT. IR: the 1.1B model scores ~19.7% overall and 0% multi-turn on BFCL. At 7B the gap is +5.9 to +6.1 pp, which is significant. | **Downgraded.** At 1.1B it is a tie, in a closed 16-function domain. |
| 2a | LoRA Land | "+10 points vs GPT-4 on average" | The +9.5 takes the best of 10 bases for each task. Per base, the 2–3B models are Phi-2 +1.6, gemma-2b −0.4 and gemma-2b-it −1.6. GPT-4 got no prompt engineering: it scores 0.373 on GSM8K here, against 92.0% (5-shot CoT) in OpenAI's own report. The lift is +19.0 on the 12 ROUGE tasks but −5.5 on average on reasoning, knowledge and code. Dropping the 9 tasks where GPT-4 scored < 0.40 leaves +1.8. | Shows that **fine-tuning beats a weakly prompted generalist on format-bound tasks**. It is not evidence that small beats large. |
| 2b | Octopus v2 | The 2B model "surpasses GPT-4" | 209/210 vs 207/210 (n=210 is OD): a 2-item gap, with exact p ≥ 0.5 under any pairing. Single calls over 20 fixed APIs; Gemini generated the eval queries, which were then hand-labelled; unquantised; licence CC BY-NC-SA. | A tie at the ceiling, plus a latency win. |
| 3 | Arctic-Text2SQL-R1 | "7B > 70B-class"; BIRD as the independent check | On BIRD-test the 7B scores 68.5, exactly matching the authors' own earlier ExCoT-70B (the paper says "matches"). Over six benchmarks it is +1.3 vs GPT-4o on average but wins only 3 of 6, losing EHRSQL by 8.2 and ScienceBenchmark by 3.7. The RL gain over its SFT start is +2.8 on average. Model selection used the dev sets. The organisers score BIRD-test on a hidden set; the live board was not checked (UV). The paper has no model below 7B. | Supports execution-reward RL at about +3 pp. **Not a ≤2B precedent.** |
| 4 | Retrieved exemplars | Many-shot ICL performs "comparably to fine-tuning" | 2404.11018 §4.3 measures this only on low-resource translation (Bemba, Kurdish; 250 and 997 examples). 2405.00200 finds most of the gain comes from "attending back to similar examples", and that ICL ≥ LoRA when data is small. | The exemplar rung is **mandatory**. It is the rung most likely to erase a lead on a template-generated suite. |
| 5 | Lookup memory | "The only architectural route to more knowledge without more FLOPs" | True per FLOP, false per byte. Memory+ holds 19.8× Llama2-7B's parameters and still trails it (NQ −4.3). A 10M-row n-gram table is 20.5B parameters: 5.1 GB at 2 bits, 11.5 GB at 4.5 bits. Gemma 4 E2B is 3.09 GB at Q4_K_M with all 5.1B stored parameters loaded (OD). | Not viable inside T8 (≤1.5 GB). **A base-selection question, not a technique.** |
| 6 | Physics of LMs | Q4 and mixed-quality synthetic distillation cut capacity below 2 bits/param | The 0.7 bit/param figure comes from GPTQ int4 (auto_gptq) on GPT-2-family models up to about 0.8B; K-quants were not tested. The junk-data result is about a **pretraining** mix: 20× loss at 100 exposures, cut to 2× by a domain token. Distillation was not studied. | Keep the int4 caution (it argues for Q5 or QAT). Treat the extension to distillation as UV. The app's procedural knowledge does not hit the capacity limit (OD). |
| 7 | Vendor harness bias | "LiquidAI scores Qwen 15–21 pp below" Qwen's own numbers | Confirmed on **IFBench only** (−21.0, −15.7, −4.2). Across all 17 cells where both numbers exist: mean −0.9, median −0.4, range −21.0 to +19.0. The same vendor drifts by −10.2 between two of its own cards. Two competitors disagree by 45.6 pp on Gemma-4-E4B IFEval. | This is **noise with outliers on particular benchmarks, not a consistent handicap**. Every cross-card number, our T3/T4 anchors included, carries ±5–20 pp. |
| 8 | Design effect | "~2,200 items ≈ 710 effective" | Single-model ICC implied by 2411.00640 Table 4 on real evals: 0.09 (RACE-H), 0.28 (MGSM), 0.54 (DROP). Our simulation shows shared template difficulty cancels in paired differences, but model×template interaction does not (paired deff 1.3–3.0). | Size the suite by **paired** effective n measured on a pilot. A 3 pp NI claim on 2,200 items needs paired deff ≤ ~1.3 at psi 0.2. |

**Does this change the conclusions?**

- **Tier C** (general "raw intelligence" vs late-2026 20B models): **still NO**, and slightly stronger. Lookup-memory parameters, the one architectural route to more knowledge without more compute, need far more bytes than the footprint allows.
- **Tier B** (vs 2025-era 20B models on reasoning, instruction following and tools): **still UNPROVEN.** Item 7 adds that the cross-card numbers behind it carry ±5–20 pp of harness noise in either direction, so they can neither prove nor disprove it.
- **Tier A** (the in-app system): **still PLAUSIBLE in direction, but the precedents are weaker than cited.**
  - None of the four named precedents shows a ≤2B model beating a much larger model by a significant margin. TinyAgent-1.1B and Octopus v2 are ties. LoRA Land's 2–3B bases tie a weakly prompted GPT-4 on average. Arctic starts at 7B.
  - Significant "small beats large" results appear only at 7B: TinyAgent-7B by +5.9 to +6.1 pp, and Arctic-7B vs Llama-3.1-70B by +3.1 on average (though it loses two sets).
  - The honest expected outcome at 1–2B is **non-inferiority at about a tenth of the memory**. Superiority is a stretch goal.
- **The "beat 20B" answer becomes:**
  - "Inside the app, as a full system, a 1–2B model can plausibly **match** a 20B-class model that is given the same tools and retrieved exemplars, at about a tenth of the memory and with lower latency. Beating it by ≥5 pp has no published ≤2B precedent. Beating it on general intelligence, including hard mathematics, is not achievable."
  - On mathematics: none of the eight items changes the math answer. The only math data point, LoRA Land's GSM8K, shows the best fine-tuned ≤7B model at 0.569 against GPT-4's own 0.92. In the app the Rust engines do the arithmetic, and the model's job is to set the calculation up, which is an app-domain skill.
- **The technique ledger changes** (GF-9):
  - The comparator ladder merges with effective-n evaluation at rank 2.
  - Lookup memory leaves the ledger and becomes a base-selection experiment.
  - Retrieval-aware training (Tool RAG, negatives, retrieved exemplars) enters as a technique.
  - QAT rises.
  - The expected gains of ranks 1 and 5 are cut.

### GF-1. TinyAgent (arXiv 2409.00608v3, 25 Oct 2024; Berkeley)

**Setup (AR, §2–§5).**
- Task: 16 macOS functions, with LLMCompiler-style plan DAGs.
- Data: generated by GPT-4-Turbo, 80K train / 1K validation / 1K test, for about $500.
- Metric: a plan succeeds if its DAG is isomorphic to the ground truth.
- Training: LoRA, 3 epochs.
- Prompt during fine-tuning: the ground-truth functions plus irrelevant functions as negatives, and "several in-context examples … selected through a Retrieval Augmented Generation (RAG) process based on the user query from the data in the training dataset" (§3).
- Tool RAG: a DeBERTa-v3-small 16-way classifier with recall 0.998, which cuts the prompt from 2,762 to 1,397 tokens. A basic RAG retriever instead *lowered* success (1.1B 74.88, 7B 78.50).

| System (AR, Tables 1–2) | Success % | Δ vs GPT-4-Turbo (OD) | Unpaired 95% half-width (OD) | Verdict (OD) |
|---|---|---|---|---|
| GPT-3.5 | 65.04 | −14.04 | — | — |
| GPT-4-Turbo | 79.08 | — | — | — |
| TinyLlama-1.1B, not fine-tuned | 12.71 | — | — | — |
| TinyAgent-1.1B, fine-tuned, all tools in prompt | 78.89 | −0.19 | ±3.57 | tie |
| TinyAgent-1.1B + Tool RAG | 80.06 | +0.98 | ±3.53 | tie |
| TinyAgent-1.1B 4-bit QAT (group 32) + Tool RAG | 80.35 | +1.27 | ±3.52 | tie |
| TinyAgent-7B, all tools in prompt | 83.09 | +4.01 | ±3.43 | significant |
| TinyAgent-7B + Tool RAG | 84.95 | +5.87 | ±3.36 | significant |
| TinyAgent-7B 4-bit QAT + Tool RAG | 85.14 | +6.06 | ±3.35 | significant |

There are no per-item results, so a paired test is impossible. If the discordance rate psi is 0.05–0.20 (typical for two strong systems), the exact McNemar p for +0.98 pp is 0.20–0.53. Significance would need about 20 or fewer discordant items (psi ≤ 0.02), nearly all favouring TinyAgent (OD).

**Findings.**
1. **Not a win at 1.1B (OD).** "Surpasses GPT-4-Turbo" holds only for the 7B model.
2. **The reported percentages don't fit n = 1,000 (OD).** 80.06% of 1,000 is 800.6 items. None of the ten reported percentages is a whole number of items out of 1,000, and no test size below 3,000 fits all of them. The effective n, or how scores were averaged, is not stated, so the intervals above are approximate.
3. **One generator wrote both sets (AR).** GPT-4-Turbo generated the training data and the test labels, and the fine-tuned model learns that generator's plan style. GPT-4-Turbo itself scores only 79.08 on data it generated. A hypothesis (UV): ~20% of labels are ambiguous for a solver that doesn't share the style. If so, ~80% is close to the ceiling, and the 1.1B "win" sits at that ceiling.
4. **The two sides may not have had the same prompt (UV).** The fine-tuned model got exemplars retrieved from 80K training plans, plus Tool RAG. The paper does not say whether GPT-4-Turbo got the same exemplars, and the repository was unreachable. This is exactly the comparator-fairness gap of item 4.
5. **The 4-bit result is QAT (AR, §5):** "4-bit with a group size of 32 … with quantization-aware training". So 4-bit ≥ 16-bit (80.35 vs 80.06) says nothing about post-training Q4_K_M.
6. **Collapses out of domain (IR).** TinyLLM (arXiv 2511.22138v1, 27 Nov 2025) re-ran TinyAgent-1.1B on BFCL and got ~19.7% overall and 0% multi-turn; it succeeded mainly on irrelevance detection (also recorded in `native/action-layer.md` l.1213). TinyLLM is a weak paper with internal inconsistencies, so take the exact figure loosely. The direction is expected.

**What transfers.** The **design** transfers: tool retrieval, irrelevant functions as negatives, retrieved exemplars, and 4-bit QAT. It already matches `training.md` and `native/action-layer.md`. The **claim** transfers only as "a 1.1B model can tie a frontier model in a closed domain whose test set came from the same generator as its training data".

### GF-2. LoRA Land (arXiv 2405.00732v1, 29 Apr 2024; Predibase) and Octopus v2 (arXiv 2404.01744v7, 11 Sep 2026; Nexa AI)

**LoRA Land setup (AR, §3–§5).**
- Bases (10): Llama-2-7b and -chat, Mistral-7b and -Instruct, Zephyr-7b, Phi-2 (2.78B), Gemma-2b and -it (2.51B), Gemma-7b and -it.
- Tasks: 31, fine-tuned with 4-bit LoRA.
- GPT-4 baseline: gpt-4-0613, with the same "zero or single-shot, completion-style prompts". The authors "consciously choose not to employ additional prompt engineering" (§4).
- Evaluation used "the first 1000 examples" of large splits, which the authors say "may introduce selection bias" (§5).
- 12 tasks are scored with ROUGE, including WikiSQL, the legal and Reuters classification tasks (rendered as generation), and DROP.

Breaking down the headline (best fine-tuned model vs GPT-4, per task; OD):

| Slice | Tasks | Mean lift over GPT-4 (pts) | Median |
|---|---|---|---|
| All tasks, best of 10 bases per task | 31 | +9.5 | +8.2 |
| ROUGE-scored | 12 | +19.0 | +12.9 |
| Accuracy-scored | 17 | +5.5 | +2.3 |
| Reasoning, knowledge and code (HumanEval, MMLU, ARC, BoolQ, WinoGrande, HellaSwag, GSM8K, WNLI) | 8 | −5.5 | −1.7 |
| Excluding the 9 tasks where GPT-4 scored < 0.40, which look like format or prompt failures (reuters 0.014, tldr 0.125 and 0.175, hellaswag_processed 0.134, legal 0.305, covid 0.309, gsm8k 0.373, viggo 0.374, drop 0.393) | 22 | +1.8 | — |

- **Per-base averages (AR, Table 5):** Phi-2 0.677 (+1.6 over GPT-4's 0.661), gemma-2b 0.657 (−0.4), gemma-2b-instruct 0.645 (−1.6), zephyr-7b 0.742 (+8.1). Fine-tuned 7B models beat fine-tuned 2B models on 29 of 31 tasks (`native/tiny-tier.md` l.680).
- **The GPT-4 baseline is handicapped (AR vs AR).** GPT-4 scores 0.373 on GSM8K here, against 92.0% "5-shot chain-of-thought" in OpenAI's own report (arXiv 2303.08774v6, Table 2; that report also says part of the GSM8K training set was in pretraining). This harness keeps only 41% of GPT-4's GSM8K score (OD: 0.373/0.92).
- **Verdict:**
  - LoRA Land shows that **a fine-tuned 2–3B model ties a weakly prompted GPT-4 on average across narrow tasks**. It wins big on output-format tasks and loses on reasoning, knowledge and code.
  - That fits Tier A read as "non-inferior on narrow structured tasks", and it contradicts any general claim.
  - Do not quote the "+10" again without "best of 10 bases, against GPT-4 with no prompt engineering".

**Octopus v2 (AR, §3–§4, Table 1).**
- Model: Gemma-2B fine-tuned with "functional tokens" for 20 Android APIs.
- Data: Gemini generated the training queries. The evaluation set was also sampled "utilizing Google Gemini … and manually label[led]" (§4), so the same generator family built both.
- Licence: CC BY-NC-SA 4.0 (arXiv page).

| Model | Accuracy % | Correct of 210 (OD) | Latency (AR) |
|---|---|---|---|
| Llama-7B + RAG | 68.095 | 143 | 13.46 s |
| GPT-3.5 | 97.143 | 204 | — |
| GPT-3.5 + RAG | 98.095 | 206 | — |
| GPT-4 (0125-preview) | 98.571 | 207 | 1.02 s |
| Octopus-0 (2B, full fine-tune, 1,000 examples per API) | 99.524 | 209 | 0.38 s |
| Octopus-1 (LoRA) and Octopus-2 | 99.048 | 208 | — |
| Octopus-3 (100 examples per API) | 98.095 | 206 | — |

- **Test size (OD).** Every accuracy is a multiple of 1/210, so n = 210.
- **No significant difference (OD).** Octopus-0 vs GPT-4 is a 2-item gap; even if every discordant item favoured Octopus, exact McNemar p = 0.5.
- **Narrow task (AR).** The task is picking one function out of 20 fixed APIs and filling its arguments. Functional tokens remove the function descriptions from the prompt (AR, §3), so a new or changed function needs retraining (OD).
- **Latency is not like for like (OD).** It was evaluated unquantised, and the comparison is an API call vs a locally served 2B model.
- **Verdict:** a **tie at the ceiling**. The latency gain is the real lesson, and the plan already captures it through Tool RAG and GBNF plans.

### GF-3. Arctic-Text2SQL-R1 (arXiv 2505.20315v2, 12 Jan 2026; Snowflake) and BIRD

**Setup (AR, §3–§4).**
- RL method: GRPO, with reward 1 for an exact execution-result match, 0.1 for executable SQL, and 0 otherwise.
- Starting point: OmniSQL SFT checkpoints (Qwen2.5-Coder 7B, 14B, 32B), trained on filtered BIRD-train plus Spider train and dev.
- "Initial model selection is guided by performance on the BIRD-dev and SPIDER-test sets" (§4), so neither is a clean held-out number. BIRD-dev has 1,534 items (Table 2).
- Greedy decoding at evaluation.
- Comparators got the OmniSQL prompt. That prompt alone moved Llama-3.1-70B on BIRD-dev from 57.4 to 65.1 (+7.7, AR), which is more than Arctic's RL gain on the same set (+5.0).

BIRD single-model leaderboard snapshot (AR, Table 1; organisers score the hidden test set):

| Model | BIRD-dev | BIRD-test |
|---|---|---|
| Arctic-Text2SQL-R1-32B | 70.5 | 71.8 |
| Infly-RL-SQL-32B | 70.1 | 70.6 |
| Arctic-Text2SQL-R1-14B | 70.1 | 70.0 |
| XiYan-32B | 67.0 | 69.0 |
| Arctic-ExCoT-70B (the authors' earlier system) | 68.5 | 68.5 |
| Arctic-Text2SQL-R1-7B | 68.9 | 68.5 |
| Command-A-111B | 63.5 | 65.7 |

Six-benchmark suite (AR, Table 7; deltas are OD):

| Benchmark | Arctic-7B | OmniSQL-7B (start) | GPT-4o | Llama-3.1-70B | DeepSeek-V3 | 7B − GPT-4o |
|---|---|---|---|---|---|---|
| BIRD-dev | 68.9 | 63.9 | 61.9 | 65.1 | 63.2 | +7.0 |
| Spider-test | 88.8 | 87.9 | 83.2 | 84.3 | 85.5 | +5.6 |
| Spider2.0-SQLite | 15.6 | 13.3 | 17.0 | 7.4 | 14.8 | −1.4 |
| Spider-DK | 81.5 | 76.1 | 72.9 | 75.1 | 72.9 | +8.6 |
| EHRSQL | 36.7 | 34.9 | 44.9 | 37.4 | 43.2 | −8.2 |
| ScienceBenchmark | 51.8 | 50.2 | 55.5 | 55.2 | 56.2 | −3.7 |
| Average | 57.2 | 54.4 | 55.9 | 54.1 | 55.6 | +1.3 |

**Findings.**
1. **"Outperforms prior 70B-class systems" is a tie on the hidden test.** The 7B scores 68.5, the same as the authors' own ExCoT-70B (AR; the paper's §5.1 itself says "matches"). BIRD-test has about 1,789 items (from the BIRD paper; UV this session), so the unpaired 95% half-width of a difference is about ±3.0 pp (OD).
2. **The 7B loses where domain knowledge matters.** It wins the in-distribution sets (BIRD, Spider and its variants) and loses EHRSQL (medical records, −8.2 vs GPT-4o) and ScienceBenchmark (−3.7). Those are the two sets that need domain knowledge, which matches the capacity argument in §4.1.
3. **The RL gain is modest:** +2.8 on average over the model's own SFT start (+5.0 BIRD-dev, +0.9 Spider-test). This agrees with the revised +1 to +10 range (median about +3) in `intel/rl-verifiable.md`. Training on BIRD alone lowered the six-set average by 1.4 (AR).
4. **BIRD is only a semi-independent check.** The organisers run the submitted system on the hidden test set; they do not reproduce its training. The live leaderboard was not reachable (UV), and no independent reproduction of the training was found (search budget exhausted; UV).
5. **Scale.** The smallest Arctic model is 7B; the paper reports nothing at 1–2B. Gemma 3's Bird-SQL scaling (1B 6.4 → 27B 54.4; FC-3 item 11) shows how steep the curve is below 4B.

**Verdict.** Strong support for **execution-reward RL as a technique worth about +3 pp** on top of good SFT, and for "a domain-tuned 7B can match a frontier generalist in its domain". No support for 1–2B superiority.

### GF-4. Retrieved many-shot exemplars as a comparator control

**Primary sources.**
- **Agarwal et al., "Many-Shot In-Context Learning"** (arXiv 2404.11018v3, 17 Oct 2024; Gemini 1.5 Pro). §4.3 compares many-shot ICL with full fine-tuning *only* on English→Bemba and English→Kurdish translation, with 250 and 997 examples. "SFT and ICL performance is quite close for Bemba, while SFT has a slight edge for Kurdish", and many-shot ICL "can be a viable alternative to SFT for some tasks" (AR, Figure 13). That is not a general equivalence.
- **Bertsch et al., "In-Context Learning with Long-Context Models: An In-Depth Exploration"** (arXiv 2405.00200, Apr 2024), all AR:
  - ICL generally beats LoRA when data is small.
  - "For most datasets, full finetuning with drastically more examples than fit in-context yields the highest performance."
  - "Most of this gain comes from attending back to similar examples rather than task learning."
  - Retrieval helps most at short context lengths.
- **DAIL-SQL** (arXiv 2308.15363, Aug 2023): how examples are selected and organised is the main lever for prompted text-to-SQL, reaching 86.6% on Spider (AR).
- **TinyAgent** gave its own fine-tuned model retrieved exemplars (GF-1).

**Implications (OD).**
1. **This rung is the one most likely to erase our lead.**
   - A template-generated suite rewards exactly what retrieval supplies: near-duplicate structure.
   - So the likeliest way to lose is to a 20B comparator given 8–32 exemplars retrieved from our training pool.
   - If the lead vanishes, the honest statement is "our data is the advantage, not our model". That is still a product win (a model at a tenth of the memory that equals a 20B), but it is not a claim about the model.
2. **Exemplars cost us more than the comparator.**
   - The comparator pays nothing extra on the eval machine.
   - On the user's laptop, prefill runs at 45–90 tok/s, so 8 exemplars × ~300 tokens = 2,400 tokens takes 27–53 s.
   - The shipped model can therefore afford only 0–2 exemplars, and fine-tuning has to internalise the rest.
   - This latency difference is a legitimate system advantage. Report it openly.
3. **Fairness rules for this rung.**
   - Exemplar pool: the training split only, never test templates.
   - Retriever: the same one for every model.
   - Shots: k ∈ {0, 8, 32}, with k chosen per comparator on a dev split.
   - Each comparator runs with its own chat template and recommended sampling.
   - Tool schemas and GBNF are the same for everyone.
   - Report the full ladder, and word the headline according to the highest rung the model passes.

### GF-5. Lookup-memory parameters

| Source | Setting | Result (AR) | Storage and cost (OD) |
|---|---|---|---|
| Memory Layers at Scale (arXiv 2412.09764, Dec 2024), Table 1 | 1.3B base | NQ / TQA: dense 7.76 / 32.64; Memory+ with 1M values (3.38B total) 13.68 / 42.89; 64M (138.7B) 20.78 / 62.14; Llama2-7B 25.10 / 64.00 | Memory+ 64m holds 19.8× Llama2-7B's parameters and still trails it (NQ −4.3, TQA −1.9). The cheapest point, +2.08B parameters (1.26 GB at Q4), buys NQ +5.9 and TQA +10.3 |
| Same paper, 8B base, 1T tokens | dense vs Memory+ (+64B params) | NQ 25.24→27.06, TQA 63.62→68.15, MMLU 59.68→63.04, MBPP 44.20→42.20; described as "memory bandwidth bound", with custom kernels | 64B extra parameters ≈ 39 GB at Q4 |
| Engram (arXiv 2601.07372, Jan 2026) | 27B, same parameters and FLOPs as an MoE | MMLU +3.4, CMMLU +4.0, MMLU-Pro +1.8, BBH +5.0, ARC-C +3.7, HumanEval +3.0, MATH +2.4; multi-query NIAH 84.2→97.0; a 100B table offloaded to host memory costs < 3% throughput | Measured on a GPU server; host RAM still holds the table |
| SCONE (arXiv 2502.01637, Feb 2025) | OLMo-1B plus f-gram embeddings | Six-task mean: OLMo-1B 53.7, OLMo-1.9B 56.8, +10M f-grams 54.9, +1B f-grams 57.0 | 10M f-grams at d=2048 fp16: 41.4 GB of RAM (AR) or 40.96 GB (OD); 1B f-grams: 7,665 GB on SSD (AR); NVMe lookup 1.1 ms/token at batch 1 (AR) |
| Over-Tokenized Transformer (arXiv 2501.16975, Jan 2025) | scaling the input vocabulary | Loss improves log-linearly; "comparable to double-sized baselines" | The table grows with the n-gram count |
| N-Gram Memories at Two Bits (arXiv 2610.21810, Oct 2026) | 2-bit quantisation of lookup tables | Output KL 41–63% lower than 2-bit RTN; DeepSeek table 203 GB → 51 GB (abstract only) | A 10M × 2048 table is still 5.1 GB at 2 bits |
| Gemma 4 E2B card (l.55, l.64) | per-layer embeddings (PLE) | "2.3B effective (5.1B with embeddings)"; PLE is "large but only used for quick lookups" | 1.39 GB for the core vs 3.09 GB for everything at Q4_K_M; no PLE ablation is published (UV) |
| Qwen4-35B-A3B card (l.43, l.46) | n-gram embedding | "35B with 3B activated, plus 20B n-gram embedding"; 10,000,000 rows of bigrams/trigrams at layer 2; "without extra compute or accelerator memory overhead" | 10M × 2048 = 20.48B parameters: 41.0 GB at fp16, 11.5 GB at 4.5 bpw, 5.1 GB at 2 bpw |

**Findings.**
1. **These tables buy knowledge per FLOP, not per byte.** Every data point stores its extra parameters somewhere. FC-3 item 5 is right that knowledge scales with *stored* parameters, and that works against us: T8 caps the weights at ≤1.5 GB.
2. **"No accelerator memory overhead" does not mean no RAM.** The Qwen4 and Engram claims are about GPU memory; the table still lives in host RAM or on disk. On an 8–16 GB laptop that the app shares, a 5–11 GB table does not fit.
3. **Paging from SSD is the only route, and it is unproven on a laptop.**
   - SCONE's 1.1 ms/token was measured on server NVMe.
   - Whether llama.cpp mmaps Gemma 4 PLE rows lazily is UV (`rust-inference.md` l.118).
   - If it does, Gemma 4 E2B might run with ~1.4 GB resident and ~1.7 GB of PLE on disk. That is a base-selection experiment for `base-models.md`.
4. **The gains are mostly knowledge.** Engram's biggest gains are on knowledge and retrieval benchmarks (MMLU, CMMLU, NIAH); MATH gains only +2.4 at 27B. In an app where Rust computes the numbers and the user's own data supplies the facts, retrieval is the cheaper way to add knowledge.
5. **They cannot be added to an existing model.** Memory layers, Engram and SCONE all need continued pretraining, so they cannot be bolted onto a post-trained base. llama.cpp support for them is UV.

**Verdict.** **Remove lookup memory from the technique ledger.** Keep "a PLE base (Gemma 4 E2B) with lazy mmap" as a base-selection experiment.

### GF-6. Caveats from Physics of Language Models 3.3 (arXiv 2404.05405, Apr 2024; Allen-Zhu and Li)

| Condition (AR, result number) | Capacity | For a 2B model (OD) |
|---|---|---|
| 1,000 exposures (R1) | 2 bit/param | 4.0 Gbit (500 MB) |
| 100 exposures, GPT-2 (R4) | ≥ 1 bit/param | 2.0 Gbit (250 MB) |
| 100 exposures, gated MLP as in LLaMA/Mistral (R6) | 1.3× worse, ≈ 0.77 | 1.54 Gbit (192 MB) |
| GPTQ int8 (R8) | no loss | — |
| GPTQ int4 via auto_gptq (R8) | 0.7 bit/param, "more than 2x loss from int8 to int4" | 1.40 Gbit (175 MB) |
| int4 and gated MLP together | not measured | ≈ 1.08 Gbit (OD, UV) |
| Pretraining with 1 part useful to 7 parts junk, 100 exposures (R10–11) | 20× loss (3×, 1.5×, 1.3× at 300, 600, 1,000 exposures) | ≈ 0.10 Gbit of useful knowledge (OD) |
| Same, with a domain token on the useful data (R12) | 2× loss | ≈ 1.0 Gbit (OD) |
| 32-expert MoE (R9) | 1.3× loss | — |

**Caveats the file should carry.**
1. **Scope.**
   - Data: synthetic biographies.
   - Models: GPT-2-family scaling-law models, up to GPT-2-large size (GPT2-36-20, ≈0.8B; OD from the config).
   - Quantisation: the auto_gptq package. llama.cpp K-quants with importance matrices, the format we ship, were not tested.
   - The paper itself concludes that "for high-quality int4 models, incorporating quantization during training may be necessary" (AR). That directly supports Q5_K_M or QAT (rank 6 in GF-9).
2. **The junk-data result is about the pretraining mix, not post-training.** FC-3 item 6 extends it to "distilling on mixed-quality synthetic data". That extension is our extrapolation and has not been measured (UV). The mitigation the paper did measure, a source token on useful data, is cheap and could be tried in continued pretraining.
3. **What the limit actually constrains (OD).**
   - The app's own parametric needs are small. For example, 500 functions × 200 bits ≈ 100 kbit, or 0.007% of 1.4 Gbit. Even 10 MB of app facts would be 5.7%.
   - The ceiling binds **open-domain factual QA**: SimpleQA, GPQA-style recall, and domain knowledge like EHRSQL's. It does not bind app procedures.
   - That reinforces T7 (abstention plus retrieval) and the Tier C "no". It does not threaten Tier A.

### GF-7. Vendor harness bias against competitors

**Settings (AR).**
- **LiquidAI's harness.** The LFM3-1.7B card serves all models "with vLLM in BF16 at their full context length … temperature 0.6 and top_p 0.95, with no output limit other than the context length". BFCL V4 is run greedy with up to 32,768 output tokens (`LiquidAI__LFM3-1.7B/README.md` l.536–539). Thinking mode is not stated.
- **Qwen's recommendation.** Qwen3.5 runs "in thinking mode by default" and recommends temperature 1.0, top_p 0.95, top_k 20 and presence_penalty 1.5 for general thinking-mode tasks (`Qwen__Qwen3.5-4B/README.md` l.712, l.835).
- **LiquidAI's own setting.** For its own model in tool and agent use, LiquidAI recommends temperature 0.1 (l.157).

Competitor-run score minus the model's self-reported score (pp; OD from the cards):

| Model | Benchmark | Competitor's number (card) | Self-report | Δ |
|---|---|---|---|---|
| Qwen3.5-4B | IFBench | 38.16 (LiquidAI, LFM3) | 59.2 | −21.0 |
| Qwen3.5-9B | IFBench | 48.84 (LiquidAI, LFM3) | 64.5 | −15.7 |
| MiniCPM5-2B | IFBench | 62.08 (LiquidAI, LFM3) | 66.3 | −4.2 |
| Qwen3.5-4B / 9B / MiniCPM5-2B | IFEval | 92.52 / 92.08 / 87.83 | 89.8 / 91.5 / 86.7 | +2.7 / +0.6 / +1.1 |
| Qwen3.5-4B / 9B / MiniCPM5-2B / Gemma4-E4B | GPQA | 75.76 / 80.40 / 65.15 / 57.88 | 76.2 / 81.7 / 70.2 (AA, UV) / 58.6 | −0.4 / −1.3 / −5.1 / −0.7 |
| Qwen3.5-4B / 9B / MiniCPM5-2B / Gemma4-E4B | LiveCodeBench v6 | 61.99 / 69.86 / 70.52 / 71.00 | 55.8 / 65.6 / 69.1 / 52.0 | +6.2 / +4.3 / +1.4 / +19.0 |
| Qwen3.5-4B / 9B / MiniCPM5-2B | BFCL V4 | 55.12 / 62.83 / 62.65 | 50.3 / 66.1 / 66.6 | +4.8 / −3.3 / −4.0 |
| Qwen3.5-2B, 4B; Gemma4-E2B, E4B (12 cells) | IFBench, IFEval, BFCL, MMLU-Pro, LCB | OpenBMB (MiniCPM5 card) | own cards | mean +0.2, median −0.6, range −4.0 to +6.5 |
| Qwen3.5-2B | IFBench / Tau2 | 41.75 / 61.48 (NVIDIA Bolt card, BF16) | 41.3 / 48.8 | +0.45 / +12.7 |

**The pattern (OD).**
- Across the 17 LiquidAI-run cells: mean −0.9, median −0.4, min −21.0, max +19.0; 9 of 17 are negative.
- The same vendor disagrees with itself across two of its own cards: Qwen3.5-4B IFBench is 48.40 on the LFM2.5-2.6B card vs 38.16 on the LFM3 card (−10.2), and Qwen3.5-9B is 56.47 vs 48.84 (−7.6).
- Two competitors disagree on one cell: Gemma-4-E4B IFEval is 90.02 per LiquidAI and 44.4 per OpenBMB, 45.6 pp apart.

**Findings.**
1. **The "15–21 pp below" pattern is real but specific to IFBench.** It is not a uniform handicap: on LiveCodeBench, LiquidAI scores competitors *above* their own cards. A plausible mechanism (hypothesis, UV): sampling without the recommended presence penalty, plus unbounded thinking, hurts strict-format instruction tests and helps long-budget coding.
2. **The noise is the lesson.**
   - Cross-card numbers for the same model swing by −21 to +19 pp under one vendor, by −10 pp between two cards from the same vendor, and by 45.6 pp between two vendors on one cell.
   - Self-reports are inflated too. Selective disclosure and private testing of variants are documented in "The Leaderboard Illusion" (arXiv 2504.20879, Apr 2025): 27 private Llama-4 variants were tested before release (AR).
   - Harness details routinely move scores ("Lessons from the Trenches on Reproducible Evaluation of Language Models", arXiv 2405.14782, May 2024; AR).
   - No systematic study comparing competitor-run with self-reported scores was found (search budget exhausted; UV).
3. **Effect on the targets.**
   - T4's feasibility anchor, LFM3's 73.03, is a vendor number from the vendor's own harness. Against Qwen's self-reported 64.5, LFM3 leads by +8.5, not +24.2 (OD).
   - T3's anchor, MiniCPM5-2B's 66.6 on BFCL, becomes 62.65 in LiquidAI's harness.
   - Keep both thresholds, but relabel them as stretch targets whose feasibility evidence is vendor-only.
   - Re-run every comparator in our harness under its **own** recommended sampling and thinking mode, plus the budget-matched setting. §6.1 principle 3 already says this; it is now mandatory for IFBench.

### GF-8. Design effect from template clustering

**Primary source:** Miller, "Adding Error Bars to Evals" (arXiv 2411.00640, Nov 2024; Anthropic), all AR:
- It gives a clustered SE formula (Eq. 4) and a paired clustered SE (Eq. 8).
- "Clustered standard errors can be over 3X larger than naive standard errors" (Table 4, measured on Anthropic models).
- The sample-size formula (Eq. 9) takes cluster-adjusted variances (Appendix C).
- For variance estimation, it recommends sampling whole clusters.

Single-model ICC implied by 2411.00640 Table 4 (OD; deff = SE ratio², ICC = (deff − 1)/(m − 1)):

| Eval | Items / clusters | SE ratio | deff | Implied ICC | Effective n |
|---|---|---|---|---|---|
| DROP | 9,622 / 588 (m 16.4) | 3.05 | 9.30 | 0.54 | 1,034 |
| RACE-H | 3,498 / 1,045 (m 3.3) | 1.10 | 1.21 | 0.09 | 2,891 |
| MGSM | 2,500 / 250 (m 10) | 1.88 | 3.53 | 0.28 | 707 |

These are ICCs for one model's scores. Template-generated app tasks resemble MGSM (one underlying task with surface variation), so a single-model ICC of 0.2–0.5 is plausible for suite A (hypothesis).

**Paired differences behave differently** (OD; `deffsim.py`, a logistic model with 100 templates × 22 items and 400 replications):

| Template difficulty SD (logit) | Model×template interaction SD | Single-model deff (ICC) | Paired-difference deff (ICC) | Paired effective n out of 2,200 |
|---|---|---|---|---|
| 0.5 | 0 | 1.40 (0.02) | 1.01 (0.00) | ~2,170 |
| 1.0 | 0 | 3.71 (0.13) | 1.14 (0.01) | ~1,930 |
| 1.5 | 0 | 5.66 (0.22) | ≈1.0 (simulation noise) | ~2,200 |
| 1.0 | 0.3 | 3.14 (0.10) | 1.29 (0.01) | ~1,700 |
| 1.0 | 0.5 | 3.73 (0.13) | 1.69 (0.03) | ~1,300 |
| 1.0 | 0.8 | 4.80 (0.18) | 2.96 (0.09) | ~740 |

- **The interaction is the quantity to estimate.** Template difficulty shared by both models cancels out of the paired difference; the **model×template interaction does not**.
- **It is likely large in our setup.** One model was trained on sibling generators and the other was not, which is exactly our situation. `training.md` l.192 uses disjoint test generators, which limits the interaction but does not remove it.

What the ~2,200-item suite can support (OD; 80% power, two-sided α = .05, or one-sided .025 for NI). Each cell is the smallest NI margin, or detectable difference:

| Paired deff | psi = 0.1 | psi = 0.2 |
|---|---|---|
| 1.0 | 1.9 pp | 2.7 pp |
| 1.3 | 2.2 pp | 3.1 pp |
| 1.7 | 2.5 pp | 3.5 pp |
| 3.0 | 3.3 pp | 4.6 pp |

- **Items needed for a 3 pp NI claim at psi 0.2:** 1,745 at deff 1.0; 2,268 at 1.3; 2,966 at 1.7; 5,233 at 3.0.
- **Per category** (~169 items) at deff 1.7 and psi 0.2, only differences of about 12.6 pp or more are detectable.

**Rules** (these replace the wording of FC row 24):
1. **Estimate the paired ICC, not the single-model ICC,** by template on a pilot, for example the first 400–600 items, sampled as whole templates. FC row 24's "~710 effective" is a scenario (single-model ICC 0.1, m 22), not an estimate.
2. **Pre-register the number of templates as well as the number of items.** As m grows, effective n is capped at G/ICC (OD): with ICC 0.1, 100 templates cap effective n at 1,000.
3. **Use template-level inference:** cluster-robust paired SEs (2411.00640 Eq. 8) or a template-level paired bootstrap. With fewer than about 40–50 templates in a comparison, cluster-robust SEs are anti-conservative; use t(G−1) critical values or a wild cluster bootstrap. This is standard econometrics guidance (e.g. Cameron and Miller 2015), not fetched in this session (UV).
4. **Report the template count, the estimated paired ICC and the effective n** next to every headline number.

### GF-9. Revised ranked technique ledger (replaces FC-4 where they differ)

Ranked by expected contribution to a credible, scoped claim to "match or beat 20B in the app". The gains are our derivations from the cited evidence; we measured none of them.

| Rank | Technique | Expected gain (revised) | Evidence | Cost | Change vs FC-4 |
|---|---|---|---|---|---|
| 1 | **Scope the claim to the app and evaluate the full system** (tools, GBNF, Rust numbers, retrieval), giving comparators the same affordances | **0 to +5 pp at 1–2B** against an exemplar-prompted 20B; more only against zero-shot comparators. Every ≤2B precedent is a tie: TinyAgent-1.1B +0.98 (ns), Octopus +0.95 (ns), LoRA Land per base Phi-2 +1.6 and gemma-2b −0.4. Significant "small beats large" results exist only at 7B: TinyAgent-7B +5.9 to +6.1; Arctic-7B ties on BIRD-test and averages +1.3 vs GPT-4o | moderate (all authors' own; one IR shows the model collapsing out of domain) | low | Gain cut from "0 to +20"; precedents re-described |
| 2 | **Comparator ladder plus paired, template-clustered evaluation at the shipped quantisation, sized by paired effective n.** Ladder: zero-shot → k exemplars retrieved from our training pool → LoRA-tuned comparator | Stops us making claims that vanish at the exemplar rung or under clustering. 2,200 items support NI margins of about 2.7–4.6 pp, depending on paired deff | strong (2411.00640; 2405.00200) | low (ICL rung) to medium (LoRA rung) | FC-4 #2 and #3 merged; the exemplar rung is mandatory |
| 3 | **Fresh, post-cutoff and held-out-template sets plus a contamination audit**, covering teacher outputs and benchmark-seeded data | Avoids 8–16 pp of illusory gain | strong | low–medium | Adds the NVIDIA Bolt-E2B card's training sets seeded from SWE-Bench Verified and from ARC-AGI-2 as further examples of benchmark-seeded data (AR, card) |
| 4 | **Retrieval-aware training:** Tool RAG, irrelevant functions as negatives, and 0–2 retrieved exemplars in the prompt at both train and test time | TinyAgent: Tool RAG added +1.2 pp at 1.1B (78.89→80.06) and +1.9 at 7B with half the prompt, while basic RAG lowered success. The authors found negatives "particularly effective" (AR). CPU prefill caps the exemplar count (8 × 300 tokens = 27–53 s) | moderate | low | **New** |
| 5 | **Execution-reward RL on Rust-verified app tasks** (state-diff reward) on top of strong SFT | **+1 to +5 pp in domain, median ~+3.** Arctic gained +2.8 on average and +5.0 on BIRD-dev over its SFT start | moderate | medium | Range cut from +3 to +15 |
| 6 | **Quantisation: QAT or Q5_K_M, measured at the shipped GGUF** | TinyAgent's 4-bit QAT (group 32) lost nothing (80.35 vs 80.06). Post-training int4 costs knowledge capacity (0.7 bit/param, GPTQ). The −25.6 pp agentic drop comes from one competitor-run test | moderate | low–medium | **Rises** from #8; QAT preferred |
| 7 | Short/long-CoT mixed distillation from teachers whose licences allow it | Unchanged (gain unknown from a post-trained 2026 2B base) | moderate | medium | Unchanged |
| 8 | Calibrated abstention plus retrieval in place of parametric knowledge | Unchanged. Arctic losing EHRSQL by 8.2 and ScienceBenchmark by 3.7 to GPT-4o is an example of the domain-knowledge gap | moderate | low–medium | Slightly strengthened |
| 9 | Verifier-gated small-k candidates (k = 2–4) | Unchanged | moderate | latency ×k | Unchanged |
| 10 | Variance control (k ≥ 8, seeds, template-clustered bootstrap, Bayesian intervals for small n) | Unchanged | strong | low | Clustering now sits in #2 |
| 11 | Thinking budgets plus an overthinking-marker penalty | Unchanged (5–15 s saved at an 800-token cap) | moderate | trivial | Unchanged |
| 12 | Label-error audit, no benchmark-seeded data, no judge-targeted tuning; each comparator re-run under its own recommended sampling and thinking mode | 0 pp real gain; protects credibility against ±5–20 pp of harness noise | moderate | low | Adds the harness rule from GF-7 |
| — | Lookup-memory parameters (memory layers, Engram, SCONE, n-gram tables) | **Removed.** They buy knowledge per FLOP, not per byte: a 10M-row table needs 5.1–11.5 GB against T8's ≤1.5 GB | — | — | Moved to `base-models.md` as the experiment "Gemma 4 E2B PLE with lazy mmap" (UV) |

**Effect on the targets in §7.2.**
- **T1:** The expectation drops from "Δ ≥ +5 pp" to "non-inferior (−3 pp margin) to every exemplar-prompted comparator", with superiority as a secondary outcome. The "about 626 paired items" becomes 1,068–1,884 items at paired deff 1.7–3.0 (psi 0.2), with deff estimated on a pilot.
- **T3 and T4:** Thresholds kept, relabelled as stretch targets with vendor-only feasibility evidence. Comparator numbers must be measured in our harness under each model's recommended settings.
- **T5:** Unchanged (an internal before/after measurement). Prefer QAT over post-training quantisation, per GF-6 and TinyAgent.
- **T7:** Unchanged; strengthened by GF-3 and GF-6.
- **T8:** Unchanged; it is the target that rules out lookup memory.
- **T2, T6 and T9:** Unchanged.

### GF-10. Arithmetic (executed)

`work-benchmarks-honesty/gf/scripts/gapfill.py` and `deffsim.py`, run with `nice -n 19 python3 -I`. Full output:

```
== 1. TinyAgent (2409.00608 Table 2), test n reported as 1,000
  TinyAgent-1.1B 16-bit no ToolRAG: delta -0.19 pp, unpaired 95% hw +/-3.57 pp -> NOT significant
  TinyAgent-7B 16-bit no ToolRAG: delta +4.01 pp, unpaired 95% hw +/-3.43 pp -> significant
  TinyAgent-1.1B 16-bit +ToolRAG: delta +0.98 pp, unpaired 95% hw +/-3.53 pp -> NOT significant
  TinyAgent-1.1B 4-bit QAT: delta +1.27 pp, unpaired 95% hw +/-3.52 pp -> NOT significant
  TinyAgent-7B 16-bit +ToolRAG: delta +5.87 pp, unpaired 95% hw +/-3.36 pp -> significant
  TinyAgent-7B 4-bit QAT: delta +6.06 pp, unpaired 95% hw +/-3.35 pp -> significant
  1.1B paired, psi=0.02: discordant 20 split 15/5, exact McNemar p=0.041
  1.1B paired, psi=0.05: discordant 50 split 30/20, exact McNemar p=0.203
  1.1B paired, psi=0.10: discordant 100 split 55/45, exact McNemar p=0.368
  1.1B paired, psi=0.20: discordant 200 split 105/95, exact McNemar p=0.525
  integer-count check (2-dp rounding tolerance): n=1000 consistent? False ; smallest consistent n: [3069, 3767, 4703, 4785, 4885]
  e.g. 80.06% of 1000 = 800.6  78.89% of 1000 = 788.9

== 2. Octopus v2 (2404.01744 Table 1)
  Llama-7B+RAG: 68.095 % x 210 = 143.000
  GPT-3.5+RAG: 98.095 % x 210 = 206.000
  GPT-3.5: 97.143 % x 210 = 204.000
  GPT-4: 98.571 % x 210 = 206.999
  Octopus-0: 99.524 % x 210 = 209.000
  Octopus-1: 99.048 % x 210 = 208.001
  Octopus-2: 99.048 % x 210 = 208.001
  Octopus-3: 98.095 % x 210 = 206.000
  Octopus-0 209/210 vs GPT-4 207/210: best case all discordant favour Octopus (b=2,c=0): exact McNemar p = 0.5
  unpaired hw: 1.86 pp vs delta 0.95

== 3. LoRA Land (2405.00732 Table 'best FT vs GPT-4', 31 tasks)
  n tasks 31; mean lift +9.5 pts; median +8.2
  rouge: 12 tasks, mean lift +19.0, median +12.9
  acc: 17 tasks, mean lift +5.5, median +2.3
  reasoning/knowledge/code subset ['magicoder', 'mmlu', 'arc_combined', 'boolq', 'winogrande', 'hellaswag', 'gsm8k', 'glue_wnli']: mean lift -5.5, median -1.7
  tasks where GPT-4 scored < 0.40 (format/prompt failure suspects): [('tldr_content_gen', 0.125), ('hellaswag_processed', 0.134), ('viggo', 0.374), ('gsm8k', 0.373), ('tldr_headline_gen', 0.175), ('drop', 0.393), ('legal', 0.305), ('reuters', 0.014), ('covid', 0.309)]
  excluding those 9 tasks: mean lift +1.8 over 22 tasks
  per-base averages (Table 5): Phi-2 0.677 (+1.6 vs GPT-4 0.661), gemma-2b 0.657 (-0.4), gemma-2b-it 0.645 (-1.6), zephyr-7b 0.742 (+8.1)
  GPT-4 GSM8K here 0.373 vs 0.92 in OpenAI's GPT-4 report (5-shot CoT): ratio 0.41

== 4. Arctic-Text2SQL-R1 (2505.20315v2 Table 7)
  Arctic-7B vs OmniSQL-7B (SFT init): BIRD-dev +5.0, Spider-test +0.9, Spider2.0-SQLite +2.3, Spider-DK +5.4, EHRSQL +1.8, ScienceBenchmark +1.6 | mean +2.83, wins 6/6
  Arctic-7B vs GPT-4o: BIRD-dev +7.0, Spider-test +5.6, Spider2.0-SQLite -1.4, Spider-DK +8.6, EHRSQL -8.2, ScienceBenchmark -3.7 | mean +1.32, wins 3/6
  Arctic-7B vs Llama-3.1-70B: BIRD-dev +3.8, Spider-test +4.5, Spider2.0-SQLite +8.2, Spider-DK +6.4, EHRSQL -0.7, ScienceBenchmark -3.4 | mean +3.13, wins 4/6
  Arctic-7B vs DeepSeek-V3: BIRD-dev +5.7, Spider-test +3.3, Spider2.0-SQLite +0.8, Spider-DK +8.6, EHRSQL -6.5, ScienceBenchmark -4.4 | mean +1.25, wins 4/6
  averages: Arctic-7B 57.22 OmniSQL-7B 54.38 GPT-4o 55.9
  BIRD-test (Table 1): Arctic-7B 68.5 vs Arctic-ExCoT-70B 68.5 -> delta 0.0; Arctic-32B 71.8 vs Infly-RL-SQL-32B 70.6 -> +1.2
  BIRD test has 1,789 items (BIRD paper; not re-fetched): hw for 0.685 = 2.15 pp; unpaired diff hw ~ 3.04

== 5. Lookup-memory storage (our derivation)
  Qwen4 n-gram table 10M x 2048 = 20.48B params; fp16 41.0 GB, Q8 21.8, ~4.5 bpw 11.52, 2 bpw 5.12
  SCONE 10M f-grams d=2048 fp16 = 40.96 GB (paper: 41.4 GB RAM)
  Gemma4 E2B effective 2.3B: Q4_K_M (4.85 bpw) 1.39 GB; Q5_K_M (5.69) 1.64 GB
  Gemma4 E2B stored 5.1B: Q4_K_M (4.85 bpw) 3.09 GB; Q5_K_M (5.69) 3.63 GB
  Gemma4 E2B embedding+PLE share = (5.1-2.3)/5.1 = 55%
  dense 1.3B: 1.3B params (1.0x dense 1.3B), NQ 7.76, TQA 32.64
  Memory+ 1m: 3.377B params (2.6x dense 1.3B), NQ 13.68, TQA 42.89
  Memory+ 4m: 9.823B params (7.6x dense 1.3B), NQ 14.43, TQA 51.18
  Memory+ 16m: 35.6B params (27.4x dense 1.3B), NQ 20.14, TQA 58.67
  Memory+ 64m: 138.7B params (106.7x dense 1.3B), NQ 20.78, TQA 62.14
  Llama2-7B: 7.0B params (5.4x dense 1.3B), NQ 25.1, TQA 64.0
  Memory+64m vs Llama2-7B: 19.8x the parameters, NQ -4.32, TQA -1.86
  Memory+1m: +2.077B params (2.6x) buys NQ +5.92 TQA +10.25; at Q4 the extra table is 1.26 GB

== 6. Knowledge capacity (2404.05405) for a 2B model (our derivation)
  2 bit/param @1000 exposures: 2.000 bit/param -> 4.00 Gbit = 500 MB
  1 bit/param @100 exposures (GPT-2): 1.000 bit/param -> 2.00 Gbit = 250 MB
  gated-MLP @100 exp (1/1.3): 0.769 bit/param -> 1.54 Gbit = 192 MB
  GPTQ int4 (0.7, measured @1000 exp): 0.700 bit/param -> 1.40 Gbit = 175 MB
  int4 x gated-MLP compounded (NOT measured): 0.538 bit/param -> 1.08 Gbit = 135 MB
  7/8 junk pretrain @100 exp (1 bit/20): 0.050 bit/param -> 0.10 Gbit = 12 MB
  7/8 junk + domain token @100 exp (1 bit/2): 0.500 bit/param -> 1.00 Gbit = 125 MB
  app tool knowledge illustration: 500 functions x 200 bits = 100 kbit = 0.0071% of 1.4 Gbit
  even 10 MB of app facts = 80 Mbit = 5.7% of 1.4 Gbit

== 7. Vendor harness bias (competitor-run minus self-report, pp)
  LiquidAI LFM3 card IFBench: n=3 deltas [-21.0, -15.7, -4.2] mean -13.6
  LiquidAI LFM3 card IFEval: n=3 deltas [2.7, 0.6, 1.1] mean +1.5
  LiquidAI LFM3 card GPQA: n=4 deltas [-0.4, -1.3, -5.0, -0.7] mean -1.9
  LiquidAI LFM3 card LCB: n=4 deltas [6.2, 4.3, 1.4, 19.0] mean +7.7
  LiquidAI LFM3 card BFCL: n=3 deltas [4.8, -3.3, -3.9] mean -0.8
  LiquidAI LFM3 card, all 17 cells: mean -0.9, median -0.4, min -21.0, max +19.0, negative 9/17
  MiniCPM card (other-vendor rows), 12 cells: mean +0.2, median -0.6, min -4.0, max +6.5
  same vendor drift: LiquidAI Qwen3.5-4B IFBench 48.40 (LFM2.5 card) vs 38.16 (LFM3 card) = -10.24; Qwen3.5-9B IFBench 56.47 vs 48.84 = -7.63
  Gemma4-E4B IFEval: LiquidAI 90.02 vs MiniCPM-card 44.4 = +45.6 (two competitors disagree)
  NVIDIA Bolt card Qwen3.5-2B: IFBench 41.75 vs Qwen 41.3 = +0.45; Tau2 61.48 vs Qwen 48.8 = +12.68
  T4 re-anchor: LFM3 IFBench 73.03 lead over Qwen3.5-9B in LiquidAI harness +24.19; vs Qwen self-report 64.5 +8.53

== 8. Design effect (2411.00640 Table 4 -> implied ICC; our derivation)
  DROP: SE ratio 3.05 -> deff 9.30; mean cluster size 16.36; implied ICC 0.540; effective n 1034 of 9622
  RACE-H: SE ratio 1.1 -> deff 1.21; mean cluster size 3.35; implied ICC 0.089; effective n 2891 of 3498
  MGSM: SE ratio 1.88 -> deff 3.53; mean cluster size 10.00; implied ICC 0.282; effective n 707 of 2500
  deff = 1 + (m-1)*ICC ; effective n of 2,200 items:
   ICC\m        5      10      22      50
   0.02      2037    1864    1549    1111
   0.05      1833    1517    1073     638
   0.1       1571    1158     710     373
   0.2       1222     786     423     204
   0.3       1000     595     301     140
  items (templates) needed for effective n = 1,745 (3 pp NI, psi .2) and 626 (5 pp superiority, psi .2):
   ICC 0.02: m=5 n_eff=1745: 1885 items/377 tpl; m=5 n_eff=626: 677 items/136 tpl; m=10 n_eff=1745: 2060 items/206 tpl; m=10 n_eff=626: 739 items/74 tpl; m=22 n_eff=1745: 2478 items/113 tpl; m=22 n_eff=626: 889 items/41 tpl
   ICC 0.05: m=5 n_eff=1745: 2094 items/419 tpl; m=5 n_eff=626: 752 items/151 tpl; m=10 n_eff=1745: 2531 items/254 tpl; m=10 n_eff=626: 908 items/91 tpl; m=22 n_eff=1745: 3578 items/163 tpl; m=22 n_eff=626: 1284 items/59 tpl
   ICC 0.1: m=5 n_eff=1745: 2443 items/489 tpl; m=5 n_eff=626: 877 items/176 tpl; m=10 n_eff=1745: 3316 items/332 tpl; m=10 n_eff=626: 1190 items/119 tpl; m=22 n_eff=1745: 5410 items/246 tpl; m=22 n_eff=626: 1941 items/89 tpl
   ICC 0.2: m=5 n_eff=1745: 3141 items/629 tpl; m=5 n_eff=626: 1127 items/226 tpl; m=10 n_eff=1745: 4886 items/489 tpl; m=10 n_eff=626: 1753 items/176 tpl; m=22 n_eff=1745: 9074 items/413 tpl; m=22 n_eff=626: 3256 items/148 tpl
  limit as m->inf: effective n -> G/ICC (templates/ICC). With ICC 0.1, 1,745 effective needs >= 175 templates whatever m is; 100 templates cap effective n at 1000

== 9. What the ~2,200-item suite supports under a paired design effect (our derivation)
  (z.025+z.20)^2 = 7.849; check NI 3pp psi .1 -> 873
  deff 1.0, psi 0.1: smallest NI margin / detectable diff at 80% power = 1.89 pp; items for 5 pp superiority 314, for 3 pp NI 873
  deff 1.0, psi 0.2: smallest NI margin / detectable diff at 80% power = 2.67 pp; items for 5 pp superiority 628, for 3 pp NI 1745
  deff 1.3, psi 0.1: smallest NI margin / detectable diff at 80% power = 2.15 pp; items for 5 pp superiority 409, for 3 pp NI 1134
  deff 1.3, psi 0.2: smallest NI margin / detectable diff at 80% power = 3.05 pp; items for 5 pp superiority 817, for 3 pp NI 2268
  deff 1.7, psi 0.1: smallest NI margin / detectable diff at 80% power = 2.46 pp; items for 5 pp superiority 534, for 3 pp NI 1483
  deff 1.7, psi 0.2: smallest NI margin / detectable diff at 80% power = 3.48 pp; items for 5 pp superiority 1068, for 3 pp NI 2966
  deff 3.0, psi 0.1: smallest NI margin / detectable diff at 80% power = 3.27 pp; items for 5 pp superiority 942, for 3 pp NI 2617
  deff 3.0, psi 0.2: smallest NI margin / detectable diff at 80% power = 4.63 pp; items for 5 pp superiority 1884, for 3 pp NI 5233
  per-category (2,200/13 = 169 items), deff 1.7, psi .2: detectable diff 12.6 pp

== 10. Misc (our derivation)
  Memory+ 8B: +64B params at Q4_K_M = 38.8 GB
  Gemma4 E2B PLE+embeddings on disk if core resident: 1.70 GB
  8 exemplars x 300 tokens = 2400 tokens prefill at 90 / 45 tok/s: 26.7 / 53.3 s
  TinyAgent Tool RAG gain: 1.1B +1.17, 7B +1.86; basic RAG 1.1B -4.01, 7B -4.59
  Arctic: OmniSQL prompt effect on Llama-3.1-70B BIRD-dev +7.7 vs Arctic RL gain on BIRD-dev +5.0

G=100 templates x m=22 items, 400 reps; item noise SD 1 shared by both models (same item, same surface)
 su   sv  | accA  diff  | deff_A ICC_A | deff_diff ICC_diff | eff n (diff) of 2200
 0.5  0.0  | 0.786 +0.045 |   1.40 0.019 |     1.01   0.001 |   2171
 1.0  0.0  | 0.766 +0.043 |   3.71 0.129 |     1.14   0.007 |   1928
 1.5  0.0  | 0.741 +0.041 |   5.66 0.222 |     0.89  -0.005 |   2485
 1.0  0.3  | 0.763 +0.043 |   3.14 0.102 |     1.29   0.014 |   1701
 1.0  0.5  | 0.759 +0.041 |   3.73 0.130 |     1.69   0.033 |   1303
 1.0  0.8  | 0.752 +0.042 |   4.80 0.181 |     2.96   0.093 |    744
 1.5  0.8  | 0.728 +0.038 |   5.80 0.228 |     2.45   0.069 |    898
```

### GF-11. Still unverified after the gap-fill

- The live BIRD leaderboard (bird-bench.github.io was refused by the proxy).
- Whether TinyAgent's GPT-4-Turbo baseline got retrieved exemplars. The paper is silent, and the GitHub repository was not reachable from this session.
- TinyAgent's exact test n: the reported percentages are not whole numbers of items out of 1,000.
- The BIRD test size of 1,789, which comes from the BIRD paper and was not re-fetched.
- MiniCPM5-2B GPQA 70.2 (from Artificial Analysis, which was unreachable).
- Whether llama.cpp lazily mmaps Gemma 4 PLE rows, and whether any PLE ablation exists.
- Any independent reproduction of Arctic-Text2SQL-R1's training, Octopus v2 or LoRA Land; no search was possible.
- The mechanism behind LiquidAI's IFBench gap: sampling, thinking mode or output length.
- Physics-of-LMs results for llama.cpp K-quants, for int4 and gated MLP compounding, and for junk data in post-training.
- The cluster-robust inference guidance (Cameron and Miller 2015), which is cited from memory.

### GF-12. Sources (read in this session)

- **arXiv full text:**
  - 2409.00608v3 (TinyAgent, 25 Oct 2024): §3–§5, Tables 1–2.
  - 2405.00732v1 (LoRA Land, 29 Apr 2024): §4–§5, the task table, the best-fine-tuned-vs-GPT-4 table and Table 5.
  - 2404.01744v7 (Octopus v2, v7 11 Sep 2026): §3–§4, Table 1, licence line.
  - 2505.20315v2 (Arctic-Text2SQL-R1, 12 Jan 2026): §3–§5, Tables 1, 2 and 7.
  - 2404.11018v3 (Many-Shot In-Context Learning, 17 Oct 2024): §4.3, Figure 13.
  - 2405.00200 (Bertsch et al., Apr 2024).
  - 2412.09764 (Memory Layers at Scale, Dec 2024): Table 1.
  - 2601.07372 (Engram, Jan 2026).
  - 2502.01637 (SCONE, Feb 2025).
  - 2411.00640 (Adding Error Bars to Evals, Nov 2024): Eq. 4, 8 and 9, Tables 3–4, Appendix C.
  - 2511.22138v1 (TinyLLM, 27 Nov 2025): Table I.
  - 2303.08774v6 (GPT-4 Technical Report): Table 2.
  - 2404.05405 (Physics of Language Models 3.3; cached full text): Results 1, 4, 6 and 8–12.
- **arXiv abstracts (export API):**
  - 2504.20879 (The Leaderboard Illusion, 29 Apr 2025).
  - 2405.14782 (Lessons from the Trenches on Reproducible Evaluation of Language Models, 23 May 2024).
- **HF papers API:**
  - 2308.15363 (DAIL-SQL, Aug 2023).
  - 2501.16975 (Over-Tokenized Transformer, Jan 2025).
  - 2610.21810 (N-Gram Memories at Two Bits, Oct 2026; abstract only).
- **Model cards** (cached under `../models2026/raw/cards/`):
  - `LiquidAI__LFM3-1.7B` l.157, l.536–539.
  - `LiquidAI__LFM2.5-2.6B`.
  - `Qwen__Qwen3.5-2B`; `Qwen__Qwen3.5-4B` l.712, l.835–838; `Qwen__Qwen3.5-9B`.
  - `openbmb__MiniCPM5-2B`.
  - `google__gemma-4-E2B-it` l.55, l.64; `google__gemma-4-E4B-it`.
  - `nvidia__NVIDIA-Nemotron-3.5-Bolt-E2B-BF16`.
  - `Qwen__Qwen4-35B-A3B` l.43, l.46.
- **Other:** the TinyAgent README (`work-benchmarks-honesty/gf/dl/tinyagent_README.md`).
- **Earlier research files:**
  - `../training.md` l.98, l.192, l.789.
  - `data-synthesis.md`; `rl-verifiable.md`; `architecture-capacity.md` (all in this folder).
  - `../native/action-layer.md` l.1213; `../native/tiny-tier.md` l.680.
  - `../rust-inference.md` l.16, l.118.
  - `../evaluation.md` l.35, l.286–291, l.369.
- **Refused or unreachable:** bird-bench.github.io and bair.berkeley.edu (proxy); the GitHub API for SqueezeAILab/TinyAgent; WebSearch (budget exhausted).
