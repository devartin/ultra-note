# Architecture and capacity: intelligence per parameter and per byte for Sakura Small

Dimension: **architecture-capacity**. Written 2026-12-15.

This file covers which model shape gives the most intelligence per parameter, per byte of memory and per byte of memory bandwidth. It also covers what a 1–2B model cannot do whatever its shape. It does not cover training data, RL or test-time search in depth; those dimensions have their own files under `intel/`. They appear here only where they interact with the architecture.

**Evidence labels used throughout**

| Label | Meaning |
|---|---|
| **[A]** | The authors report this, in the cited paper or model card. Not checked by anyone else that we know of. |
| **[R]** | Independently reproduced, or confirmed by a second party with a different harness. |
| **[D]** | Our own derivation. The arithmetic is in a code block, and the scripts were run (`work-architecture-capacity/scripts/*.py`, outputs saved beside them). |
| **[U]** | Unverified: recalled, or from a spec sheet or source we could not open. Treat as a placeholder. |
| **[P]** | Taken from our own earlier research files (`research/base-models.md`, `research/models2026/selection.md`, `research/rust-inference.md`). Those files carry their own source labels. |

Benchmark numbers are quoted exactly, with their setting. "Internal harness" means each vendor ran its own evaluation, so numbers from different tables are not comparable with each other.

---

## 0. Summary

1. **Knowledge is capped by parameters, and no shape changes the cap.** Controlled synthetic studies find about 2 bits of stored knowledge per parameter, and about 1 bit when a fact is seen only 100 times. Post-training int4 lowers this to about 0.7 bit [A, 2404.05405]. A 2B model therefore holds about 0.25–0.5 GB of facts, against 2–5 GB for a 20B model [D]. Looping, latent reasoning and deep-thin shapes do not raise this cap [A, 2510.25741 §6; 2502.17416 Table 3]. Only total parameters raise it, whether dense, MoE, or sparse memory layers.
2. **Reasoning and knowledge *manipulation* can be bought in other ways.** Depth, looping, test-time compute, tools and post-training all help here. These are the axes on which a small model can catch up.
3. **Even 20B-class models are poor at long-tail facts.** gpt-oss-20b scores 6.7% accuracy on SimpleQA, with a 91.4% hallucination rate [A, 2508.10925]. Retrieval over the user's own workspace is needed at any size. This is why "beats 20B" is a realistic aim *inside the product*: the product's questions are about the user's data, which no model has memorised.
4. **Shape recommendation:**
   - Agent tier: a **hybrid dense** model, mostly Gated DeltaNet or short-conv layers plus a minority of full-attention layers. About 2B on CPU laptops and about 4B on 6 GB GPUs, with tied embeddings and moderate depth (24–36 layers). Ship QAT/QAD 4-bit, or 5–6-bit post-training quantisation.
   - Inline tier: about 0.35–0.8B. It should come from the same family and tokenizer, or be a LoRA-adapted copy of the agent base where the hardware allows.
   - MoE and looping are not the default for either tier. Both are research bets for the GPU tier only.
5. **MoE at about 1B active trades quality for speed.** LFM2-8B-A1B decodes 2.4× faster than Qwen3-4B on the same laptop. It loses by 15 points on MMLU-Pro (37.42 vs 52.31) and 11 on MATH500 (74.2 vs 85.6) [A, 2511.23404 Tables 3 and 7]. It also needs about 5 GB at Q4, against about 2.4 GB for the 4B [D]. Within 6 GB VRAM, a 4B dense model at Q4–Q6 gives the most reasoning. On a bandwidth-starved CPU laptop with 16 GB, a small-active MoE is the best *speed-per-knowledge* option, not the best *reasoning* option.
6. **Pruning plus distillation works, but it is a cost saver, not magic.** With a limited token budget, a pruned initialisation beats training from scratch. With unlimited tokens, coarse structured pruning is matched by scratch training [A, 2606.14150 Table 2]. Deriving a ~2.5B model from Qwen3.5-4B would cost about 700–2,200 H100-hours for 50–100B distillation tokens [D]. No public tool prunes Gated DeltaNet layers yet.
7. **"Beats 20B" must be defined per axis.** The honest definition we propose is in §8: same harness, shipped quantisation, target hardware, and tools allowed to both models. Under it, a 1–2B model can plausibly beat gpt-oss-20b on *in-app structured tasks*, such as tool calls, query/filter/formula generation and grounded answers over the workspace. It will not beat 20B on closed-book knowledge or hard competition maths without tools. Long chain of thought on a 4-core CPU costs minutes per answer (§6).

---

## 1. Constraints this analysis is bound by

- **Hardware tiers.** The default is a 6 GB VRAM GPU, or a laptop with 8–16 GB of shared RAM (CPU, iGPU or Apple Silicon). A larger tier is optional.
- **Runtime.** llama.cpp GGUF at about 4–6 bits, in a Rust sidecar, with grammar-constrained tool calls. Anything without llama.cpp kernels is a porting cost.
- **Measured speed on a laptop.** A ~2B Q4 model on a 4-core CPU decodes at about 12–18 tok/s and prefills at about 45–90 tok/s (task brief; [P] rust-inference.md §6).
- **The model never produces numbers.** Rust engines compute every figure. This removes the strongest argument for long-CoT maths in the model.
- **Training.** Runs on rented GPUs with no budget set, so costs are given in tiers. Teacher licences must allow training other models ([P] base-models.md documents which do).

---

## 2. Hard limits: what parameters buy and what they cannot

### 2.1 Knowledge capacity is about 2 bits per parameter

**Allen-Zhu & Li, *Physics of Language Models 3.3* (arXiv 2404.05405, Apr 2024; ICLR 2025) [A].** Synthetic biographies give exact control of how many facts a model holds. Main results:

- With 1000 exposures per fact, GPT-2-style models store about **2 bits per parameter**. With 100 exposures, about **1 bit per parameter**, and architecture differences start to matter.
- **Result 8:** int8 quantisation keeps the capacity. Post-training int4 (GPTQ) lowers it to about **0.7 bit/param**. The authors note that "incorporating quantization during training may be necessary".
- **Result 9:** a 32-expert MoE (top-1) loses only about 1.3× capacity while using 8.8% of parameters per token. MoE knowledge capacity therefore scales with *total* parameters.
- GPT-2 with rotary embeddings is at least as good as LLaMA's gated MLP for knowledge storage. At 100 exposures, gated MLPs store less.
- Prepending a domain-name tag to the data raises capacity.
- On the paper's scale, a 7B model can store about 14B bits.

**Our arithmetic [D]** (`scripts/derive.py`, section A, run with output saved):

```
model                          2 bit/p   1 bit/p   int4-PTQ (0.7 bit/p)
0.8B dense                     0.20 GB   0.10 GB   0.07 GB
2B dense                       0.50 GB   0.25 GB   0.17 GB
4B dense                       1.00 GB   0.50 GB   0.35 GB
8.3B-A1.5B MoE (/1.3)          1.60 GB   0.80 GB   0.56 GB
21B-A3.6B MoE gpt-oss-20b(/1.3) 4.02 GB  2.01 GB   1.41 GB
20B dense                      5.00 GB   2.50 GB   1.75 GB
ratio 20B dense / 2B dense = 10.0 ; gpt-oss-20b / 2B ≈ 8.0
```

**Caveats.**
- These are capacities on synthetic, uniformly formatted facts. Real web knowledge is redundant and messy, so the real ratio between sizes is not exactly 10×.
- We could not confirm from the text whether the paper's parameter counts include embeddings [U].
- The direction is robust: **no 2B model can memorise what a 20B model memorises.** A product that needs long-tail facts must retrieve them.

### 2.2 Density rises quickly, but compressed models lag

**Densing law (arXiv 2412.04315, Dec 2024) [A].**
- The *capability density* of the best open models (effective parameter count ÷ actual parameter count) grows exponentially, with fitted A ≈ 0.0073 per day. That is a doubling every ln2/A ≈ 95 days (about 3.3 months), R² ≈ 0.91–0.93.
- Measured on base models only, using MMLU, BBH, MATH, HumanEval and MBPP. The authors acknowledge that contamination may inflate the trend.
- Their example: MiniCPM-1-2.4B ≈ Mistral-7B.
- **Counter-evidence inside the same paper: "Efficient Compression ≠ Density Improvement".** Llama-3.2-3B/1B (pruned and distilled from Llama-3.1-8B) and Llama-3.1-Minitron-4B are *less* dense than their 8B parent. Only Gemma-2-9B is denser than its parent. The authors blame insufficient training of the compressed models.

**What this means for us [D, reasoning].** A density doubling every ~3.3 months means a 2B model trained in late 2026 should match a dense model about 2^(12/3.3) ≈ 12× its size trained a year earlier, *on the base-model benchmark mix*.

```
python: 2**(12/3.3) = 12.4
```

That is the "honest" version of "a 2B beats a 20B": a new 2B against an old 20B, on general benchmarks. It is not a new 2B beating a new 20B. The law says nothing about agentic or tool tasks.

### 2.3 Knowledge and reasoning scale differently

- **Skill-dependent scaling (Meta, arXiv 2503.10061, Mar 2025) [A].** Knowledge QA is *capacity-hungry*: it prefers more parameters. Code and reasoning are *data-hungry*: they prefer more tokens at a given compute. Choosing the wrong validation set moves the compute-optimal parameter count by about 50%.
- **Mixture of Parrots (arXiv 2410.19034, Oct 2024) [A].**
  - On world-knowledge tasks, MoE matches a dense model of equal *total* parameters.
  - On commonsense and maths, MoE tracks *active* parameters and width, and has a larger train–test gap on maths (memorisation).
  - The paper proves a width lower bound for graph reasoning.
  - Scale caveat: experiments use 65B tokens and small models.
- **Looping adds reasoning, not knowledge.**
  - Saunshi et al. (arXiv 2502.17416, Feb 2025) [A] trained 1B-scale models on 250B Pile tokens. Table 3: a 12-layer block looped twice (12⊗2) beats a 24-layer baseline on maths (34.3 vs 29.3) and on "reasoning primitives" (51.2 vs 47.5). It loses on closed-book QA (9.3 vs 11.2) and open-book QA (30.8 vs 33.9), and on perplexity (7.90 vs 7.40).
  - Ouro (arXiv 2510.25741 §6) [A] finds the same at 1M–40M parameters with synthetic biographies. Looping leaves capacity at about 2 bits/param but improves "knowledge manipulation" (multi-hop and arithmetic over stored facts).

**Implication.** We should spend parameters on the capability that only parameters buy: language competence plus the knowledge the product actually needs. Reasoning should come from depth, post-training and tools. Long-tail facts should come from retrieval.

### 2.4 What small models lack, and what compensates

| Gap | Evidence | Compensation in the product |
|---|---|---|
| Long-tail world facts | 20B is also poor: gpt-oss-20b SimpleQA accuracy **0.067**, hallucination rate **0.914**; PersonQA 0.155 / 0.532 [A, 2508.10925]. | Retrieval over the workspace; refuse or retrieve rather than guess. Atlas (11B, 2208.03299, Aug 2022) reached over 42% on NaturalQuestions with 64 examples, "outperforming a 540B parameters model by 3% despite having 50x fewer parameters" [A]. MassiveDS (2407.12854, Jul 2024) argues datastore size should be treated as part of the LM efficiency trade-off [A]. |
| Calibration and abstention | Non-hallucination rates vary enormously at the same size. AA-Omniscience: Qwen3.5-4B 13.64, MiniCPM5-2B 84.44, LFM3-1.7B 92.93 [P, base-models.md fact-check]. | This is a post-training property, not a size property. It can be trained (see the reliability dimension). |
| Arithmetic and exact numbers | — | Rust engines compute every figure (a product rule). |
| Long multi-step reasoning | Competition maths still favours size: AIME25 pass@1, Qwen3-1.7B 37.0 vs gpt-oss-20b 91.7 (high effort, no tools) [A, 2509.24945 Table 7; 2508.10925]. | Tools, decomposition into app actions, and verification by the engines. |
| Robustness to quantisation | Qwen3.5-2B Tau2 drops 61.48 → 35.85 at Q4_K_M; RelyToolBench drops 23.64 → 11.28 [P, base-models.md, NVIDIA NeMo Gym table]. | QAT/QAD, or ship Q5/Q6 for small models (§2.5). |

### 2.5 Precision interacts with capacity: small, heavily trained models need QAT

- **Scaling laws for precision (arXiv 2411.04330, Nov 2024) [A].** "The degradation introduced by post-training quantization increases as models are trained on more data, eventually making additional pretraining data actively harmful." The laws are fitted on 465 runs and validated up to 1.7B parameters and 26B tokens. Extrapolating to models trained on 10–36T tokens is our inference [D], but it matches the observed Q4 collapses in §2.4.
- **ParetoQ (arXiv 2502.02631, Feb 2025) [A].**
  - There is a learning transition between 2 and 3 bits. At 3 bits and above, QAT models stay close to the pre-trained distribution.
  - In the size–accuracy trade-off, ternary, 2-bit and 3-bit QAT perform comparably to each other and "generally exceed 4-bit".
  - A ternary 600M model beats the previous ternary 3B state of the art.
- **BitNet b1.58 2B4T (arXiv 2504.12285, Apr 2025) [A].** A native ternary 2B model trained on 4T tokens performs "on par with leading open-weight, full-precision LLMs of similar size". It needs its own `bitnet.cpp` kernels; its benchmark table is an image we could not extract [U for numbers].
- **MobileLLM-Pro (arXiv 2511.06719, Nov 2025) [A].** A 1B model shipped with 4-bit QAT plus self-distillation. INT4 CPU size is 590 MB with shared embeddings, against 720 MB unshared.
- **MobileLLM (arXiv 2402.14905) [A].** W8A8 post-training quantisation costs under 0.5 points at 125M/350M.

**Takeaway [D].** For a 1–2B model trained on many trillions of tokens, plain Q4 post-training quantisation is the single most likely place to lose "intelligence per byte". Either QAT/QAD to 4 bits, or ship Q5_K_M/Q6_K. The extra bytes are affordable at 2B: 1.21 GB at Q4_K_M vs 1.64 GB at Q6_K (§4.2).

---

## 3. Shapes that raise intelligence per parameter

### 3.1 Depth versus width

| Source | Setting | Finding |
|---|---|---|
| MobileLLM (2402.14905, Feb 2024) [A] | 125M / 350M, zero-shot commonsense | Deep-and-thin beats wide-and-shallow by +2.7 / +4.3 points (avg). |
| Falcon-H1 (2507.22448, Jul 2025) §2 [A] | 1.5B hybrid, width–depth sweep | "Greater depth yielded consistently higher overall quality". W1536L87 clearly beats W2560L30 and "matched/outperformed 3.0 B and 7.0 B reference models". **Cost: training throughput −25–30%, and inference "slowed by a comparable margin"**. Released Falcon-H1-1.5B-Deep (66 layers, d=1280, trained on 3T tokens). Abstract: 1.5B-Deep is "competitive with state-of-the-art 7B–10B models"; Falcon-H1-0.5B is "on par with typical 7B models from 2024". |
| MobileLLM-R1 (2509.24945, Sep 2025) [A] | 950M reasoning model | Not extreme deep-thin: 22 layers × 1536, 24 query / 6 KV heads, 4.2T tokens. |
| Qwen3.5 small models [P] | 0.8B / 2B | 24 layers at d = 1024 / 2048. |

**Our reading.**
- Depth helps quality at fixed parameters, and the effect is largest below 1B.
- On CPU decode, extra layers cost latency beyond the parameter count. Each layer adds kernel launches and per-layer overheads, and llama.cpp parallelises within a layer, not across layers. Falcon reports inference slowing by about 25–30% [A].
- The Falcon claim of matching 7B is the authors' own, on their own harness. We know of no independent replication [A only].
- Recommendation: moderate depth, about 24–36 layers for 1–2B. Do not go to 60–90 layers on a CPU-first product.

### 3.2 Embeddings: up to a third of a small model

**Our arithmetic [D]** (`derive.py` section F; vocabularies and widths from [P] base-models.md and the papers):

```
Qwen3.5-2B   (V=248,320, d=2048, tied)  0.509B = 27.1% of 1.88B
Qwen3.5-0.8B (V=248,320, d=1024, tied)  0.254B ≈ 32% of ~0.8B
LFM2-1.2B    (V=65,536,  d=2048, tied)  0.134B = 11.5% of 1.17B
MiniCPM5-2B  (V=130,560, d=2048 assumed [U]) 0.267B ≈ 13% of ~2.0B
```

**Consequences.**
- With tied embeddings, decode reads the whole matrix once per token as the LM head, so a large vocabulary costs bandwidth as well as memory.
- Per Physics 3.3, embedding parameters may also hold less knowledge than block parameters.
- MobileLLM found sharing input and output embeddings saved 11.8% of parameters at 125M for −0.2 points. Re-spending those parameters on depth gave +0.4 [A].
- For the inline tier (≤0.8B), a 248k-token vocabulary is expensive. Two options:
  - Pick a family with a ~64–130k vocabulary.
  - Trim the vocabulary for the inline model. That breaks token compatibility with the agent model and teacher, which complicates logit distillation and speculative decoding.
- We found a 2026 paper on trimming vocabulary on-device (arXiv 2611.19913) but did not read it [U].

### 3.3 Weight sharing, looped layers and recurrent depth

This is the most active 2025–2026 line of work. Both the promise and the cost are now well measured.

**Evidence, in order of strength:**

1. **Saunshi et al. (2502.17416, Feb 2025) [A].** At 1B scale, a 12-layer block run twice (12⊗2) beats the unique 24-layer model on maths and reasoning primitives (Table 3, quoted in §2.3). Looping recovers only part of the perplexity gap and does not help closed-book QA. A looping-inspired regulariser improves reasoning at equal perplexity.
2. **Ouro (2510.25741, Oct 2025) [A].** 1.4B and 2.6B models with 4 recurrent steps (R4), trained on 7.7T tokens.
   - Base vs base: Ouro-1.4B R4 vs Qwen3-4B-Base scores MMLU 67.35 vs 73.19, MMLU-Pro 48.62 vs 51.40, BBH 71.02 vs 70.95, GSM8K 78.92 vs 72.86, MATH500 82.40 vs 59.60.
   - Ouro-2.6B R4 vs Qwen3-8B-Base scores MMLU-Pro 55.73 vs 53.72, BBH 80.46 vs 77.65, MATH500 90.85 vs 62.30, MMLU 74.60 vs 76.63.
   - **Caveat:** Ouro's mid-training contains about 300B tokens of SFT-style data, so its "base" maths scores are not comparable with Qwen3's true base.
   - Thinking models, AIME24 pass@1: Ouro-1.4B 65.0, Ouro-2.6B 64.7, against Qwen3-4B 61.3, Qwen3-8B 73.0 and Qwen3-1.7B 32.0.
   - RLVR on Ouro did not work (a vLLM fixed-path problem).
   - The paper's own small study found deeper dense models ahead at matched FLOPs.
3. **Closing the Loop (2610.00673, Sep 2026) [A].** A 1.4B looped model trained on 310B tokens beats its parameter-matched dense twin on all 12 benchmarks (+14 GSM8K, +10 MATH, +22 DROP). But **"at equal inference compute the larger dense model is ahead or level on every benchmark"**; the 3.9B twin leads on knowledge and commonsense by 2–9 points. A looped retrofit of Qwen3-1.7B-Base (60B curated tokens) gains +4.3 GSM8K, +3.8 MMLU-Pro and +2.2 MATH over continued dense training, but **still trails Qwen3-4B-Base** at similar inference FLOPs. On web-scale data the gains are ≤2 points.
4. **LoopRes (2611.31094, Nov 2026) [A].** Loop residuals retrofit into pretrained models, tested on six backbones including Qwen3.5-2B-Base.
   - Table 1, Qwen3-1.7B-Base after SFT on math/code, 2× compute: the average of seven math/code scores rises from **43.2 (SFT) to 55.8**. Individual scores: MATH500 73.4 → 84.0, AIME25 14.6 → 27.9, HumanEval+ 57.3 → 71.8.
   - **Retrofit method matters enormously:** in the same table, an Ouro-style retrofit scores 42.9, *below* SFT. Huginn-style scores 49.0.
   - The paper reports gains on Qwen3-4B/8B too. We did not extract a same-compute comparison against a larger dense SFT model [U]; that is an open question.
5. **Looped tool calling (2608.18171, Aug 2026) [A].** Looping helps *compositional* tool calls more than single calls: BFCL parallel and parallel-multiple, and NESTful (the tables are images, so we have no numbers). On API-Bank under controlled conditions, Ouro-1.4B with SFT scores Call 75.1 vs 79.4 for the released Qwen3-1.7B. Good post-training still beats looping on single calls. Retrofitted loops are weaker than native ones.
6. **Sparse layers (2605.09165, May 2026) [A].** "Looped models do not scale as favorably as standard transformers with unique layers". Looped-MoE does scale, because routing diverges between loops. Loop boundaries are good early-exit points.
7. **Scaling looped LMs (2612.13385, Dec 2026) [A].** Looping a very large MoE with expert-tied loops added about 0.74% parameters and matched depth upcycling that added about 38%, with fewer output tokens on agentic tasks. This is relevant as a trend, not to our size.
8. **Retrofitting recurrent depth (2608.11233, Jul 2026) [A].** On Qwen2.5-0.5B with a synthetic task: 84% vs 72% for token CoT, 7.6× faster, extrapolating to about 1.5× depth. It hit catastrophic interference on a second task. This is a narrow-task result.
9. **Huginn (2502.05171, Feb 2025) [A]:** 3.5B, 800B tokens, test-time compute scaling up to about 50B-dense-equivalent FLOPs. Result "roughly comparable to OLMo-7B" (first generation). **Critique (2507.02199, Jul 2025) [R-ish, independent analysis]:** limited evidence of latent chain of thought, and only marginal gains from extra recurrence, well short of explicit CoT.
10. **Product data point [P].** Nanbeige4.3-3B (looped ×2, released 2026-12-08) holds the highest Artificial Analysis Intelligence Index of any open model under 20B total (15, AA 2026-12-09) [P, selection.md, independent index]. Each loop keeps its own KV: 176 KiB/token, so 32k context barely fits 6 GB. It is also very verbose.

**Cost on our hardware [D]** (`derive.py` sections C, D, H). Loop weights are re-read on every pass. A ~0.8 GB Q4 block does not fit in a laptop L3 cache (24 MB on the HX 370 [U]), so a loop of R passes costs R× bandwidth and R× prefill FLOPs:

```
Ouro-1.4B R4     -> bandwidth & FLOPs like a 5.6B dense; memory like 1.4B
Nanbeige 3B x2   -> like a 6.0B dense
decode t/s, Q4_K_M:     old-laptop  M1    RTX4050L
  2B dense               17.7      44.5   118.8
  4B dense                8.9      22.3    59.4
  1.4B looped x4          6.3      15.9    42.4
prefill on the 45–90 t/s (2B) CPU: 1.4B x4 → 16–32 t/s; a 4k prompt takes 127–255 s
```

**Verdict.**
- On CPU laptops, the binding constraint is bandwidth and FLOPs, not memory. A looped model spends exactly the resource we lack, and buys reasoning that a plain 4B also has. **Do not loop on the CPU tier.**
- On the 6 GB GPU tier, memory binds more and bandwidth is plentiful. A 2B looped ×2 (≈4B compute, 2B memory, half the KV of a 4B if decode reuses the last loop's cache) is a credible **research bet**. That holds especially for multi-step tool composition, where 2608.18171 shows the clearest wins.
- The best published retrofit recipes (LoopRes, Closing the Loop) cost about 60B tokens, roughly 760–1,150 H100-hours for a 1.7B ×2 [D, §5.6].
- Gate the bet on beating a plain dense 4B at equal decode FLOPs. Closing the Loop says it will not on knowledge, and may not at all.

### 3.4 Latent chain of thought (Coconut and successors)

- **Coconut (2412.06769, Dec 2024) [A].** GPT-2-scale. On GSM8k, Coconut scores 34.1% vs No-CoT 16.5%, but stays below explicit CoT. The CoT number in Table 1 is an image; we recall about 42.9% [U]. Coconut is better on ProsQA (planning-style search). Without the multi-stage curriculum it is no better than No-CoT.
- **Critique (2512.21711, Dec 2025) [A].** Coconut's latent tokens behave as uninterpretable placeholders and exploit shortcuts on MMLU and HotpotQA.
- **Formal comparison (2509.25239, Sep 2025; ICML) [A].** Latent thought allows more parallel computation. CoT allows approximate counting and sampling through stochastic decoding. Neither dominates.

**Verdict.**
- Weak and contested evidence at scale.
- No llama.cpp path: continuous thoughts need hidden-state feedback, which the GGUF sampler loop does not offer [D from runtime design; U on whether any fork supports it].
- It also removes the human-readable trace the critic workflow wants for transparency.
- **Avoid.**

### 3.5 Hybrid attention: SSM, linear attention and convolution

| Model / study | Shape | Reported trade-off |
|---|---|---|
| **LFM2** (2511.23404, Nov 2025) [A] | Gated short convolution plus a minority of GQA layers, found by hardware-in-the-loop search | Adding linear-attention or SSM blocks "does not improve aggregate quality" and worsens on-device metrics. Fast CPU prefill: LFM2-1.2B prefills 2,784 t/s at 1K on the HX 370, vs 2,019 for Qwen3-1.7B. |
| **Qwen3.5** (Gated DeltaNet hybrid; GDN paper 2412.06464, Dec 2024) [P][A] | 18 GDN + 6 full-attention layers (0.8B/2B); 24 GDN + 8 attention (4B) | KV only on attention layers: 12 KiB/token (2B), 32 KiB/token (4B). Strong synthetic long-context (RULER-64K 90–92 at 2B [P]), but **last at 2B on LongBench v2** [P]. Prefix-cache reuse is harder with recurrent state [P]. |
| **Nemotron-H** (2504.03624, Apr 2025) [A] | About 8% self-attention, the rest Mamba-2 and FFN | Accuracy on par with similar transformers, at higher speed. |
| **Nemotron Nano 2** (2508.14444, Aug 2025) [A] | Nemotron-H-based 9B, pruned from 12B | "3×–6× higher throughput than Qwen3-8B" at 1k-in/8k-out and 8k/16k on an A10G, with on-par accuracy. |
| **Falcon-H1** (2507.22448) [A] | Attention and Mamba-2 heads *in parallel* inside each layer | Depth-sweep result as in §3.1. |
| **Hybrid systematic analysis** (2510.04800, Oct 2025) [A] | Inter-layer vs intra-layer hybrids | Hybrids beat homogeneous models by up to 2.9% accuracy, beat sliding-window attention, and give robust long-context retrieval where pure baselines fail. Intra-layer hybrids give the best quality–efficiency Pareto front. |
| **SSM tool use** (2510.14826, Oct 2025) [A] | Theory plus experiments | SSMs alone "cannot accurately solve any truly long-form generation problem". With interactive tool access and suitable training data, they length-generalise on arithmetic, reasoning and coding. Tool-centric agents suit hybrids. |
| **Canon layers** (Physics 4.1, 2512.17351, Dec 2025) [A] | Light weighted sums of neighbouring tokens, insertable in any block | Synthetic tasks show improved reasoning depth and breadth. LFM2's short convolutions are a close cousin [D, our interpretation]. |

**llama.cpp efficiency check [D]** (implied effective bandwidth = bytes per token × measured decode tok/s, from LFM2 Table 3 on a Ryzen AI 9 HX 370, Q4_0):

```
LFM2-1.2B          0.66 GB x  99.7 t/s = 65.6 GB/s
Qwen3-1.7B         0.97 GB x  60.8 t/s = 58.8 GB/s
LFM2-2.6B          1.45 GB x  50.3 t/s = 72.7 GB/s
Qwen3-4B           2.26 GB x  31.0 t/s = 70.1 GB/s
Gemma-3-4B (LM)    2.18 GB x  33.0 t/s = 72.0 GB/s
LFM2-8B-A1B (1.5B active)      0.84 GB x 74.9 t/s = 63.2 GB/s
Granite-4.0-H-Tiny (1B active) 0.56 GB x 55.0 t/s = 30.9 GB/s   <- half the others
peak LPDDR5X-7500 x 128-bit = 120 GB/s, so ~50–60% efficiency is normal
```

Transformers, conv hybrids and LFM2's MoE all reach about 60–73 GB/s. The Mamba-2/MoE Granite-4.0-H-Tiny reaches only about 31 GB/s. That suggests kernel maturity varies by block type in llama.cpp. **Before committing to an architecture, check its llama.cpp kernels on our target CPUs** [D; the Granite active count of ~1B is from its card name, U].

**Verdict.**
- A hybrid is the right default: the KV saving (§4.3) pays for 32k context on 6 GB, and prefill cost grows more slowly with context.
- Among hybrid flavours, the evidence does not pick a winner for reasoning:
  - LFM2 says convolutions are enough.
  - Qwen says Gated DeltaNet.
  - Systematic studies say any hybrid beats homogeneous models.
- Choose on (a) the base model's post-trained quality, (b) llama.cpp kernel speed on our CPUs, and (c) genuine long-context results such as LongBench v2, not RULER alone.

### 3.6 Sparse memory: knowledge without FLOPs

- **Memory Layers at Scale (2412.09764, Dec 2024) [A].** Trainable key–value lookup layers "outperform dense models with more than twice the computation budget, as well as mixture-of-expert models when matched for both compute and parameters". "Gains are especially pronounced for factual tasks". Tested with base models up to 8B, up to 128B memory parameters and 1T tokens.
- **Engram (2601.07372, Jan 2026) [A].** N-gram-style conditional memory with O(1) lookup, scaled to 27B. Against an iso-parameter, iso-FLOPs MoE it gains MMLU +3.4, BBH +5.0, ARC-C +3.7, HumanEval +3.0 and MATH +2.4. The authors attribute the reasoning gains to relieving early layers from "static reconstruction".

**Why this matters on-device [D].**
- A memory layer reads only the top-k rows per token, so per-token bandwidth is tiny even when the table is large.
- The table could stay memory-mapped from SSD, much as SmallThinker prefetches experts from storage (§4.1).
- In principle this is the one way to add *knowledge capacity* to a 2B-speed model.

**Why not now.**
- There are no llama.cpp kernels [U, none known].
- There is no small-scale independent replication.
- Our knowledge gap is better closed by retrieval over the user's own data.
- Keep it as a watch item.

---

## 4. MoE at small active size

### 4.1 What the evidence says

| Source | Comparison | Result |
|---|---|---|
| OLMoE (2409.02060, Sep 2024) [A] | OLMoE-1B-7B (1.3B active / 6.9B total, 64 experts, top-8, 5.1T tokens) | "Matches or outperforms OLMo-7B" (first OLMo generation) with under half the training FLOPs and 1B-class inference cost, but "requires more GPU memory to store its 7B total parameters". |
| Qwen3 report (2505.09388, May 2025) Table 5 [A] | Qwen3-30B-A3B-Base vs Qwen3-14B-Base (same harness) | MMLU 81.38 vs 81.05; MMLU-Pro 61.49 vs 61.03; GPQA 43.94 vs 39.90; MATH 59.04 vs 62.02; EvalPlus 71.45 vs 72.23. **A 3B-active MoE ≈ a 14B dense model**, at 30.5B total. |
| LFM2 (2511.23404) Table 7, internal harness [A] | LFM2-8B-A1B (8.3B / 1.5B active, 32 experts top-4) vs Qwen3-4B (dense) | MMLU 64.84 vs **72.25**; MMLU-Pro 37.42 vs **52.31**; MATH500 74.2 vs **85.6**; IFEval 77.58 vs **85.62**; GSM8K **84.38** vs 68.46. The dense 4B wins most rows. |
| LFM2 Table 3 [A] | Same pair, HX 370, Q4_0 | Decode 74.9 vs 31.0 t/s at 1K (2.4×); prefill 1,320 vs 861 t/s. On a Galaxy S25: decode 48.6 vs 17.2 t/s. |
| Joint MoE scaling laws (2502.05172, Feb 2025) [A] | Up to 2.7B active / 5B total | At a fixed *total* parameter count, MoE with E ≤ 8 beats compute-optimal dense *if trained on E× more tokens*. "MoE can be memory efficient." |
| MobileMoE (2605.27358, May 2026) [A] | 0.3–0.9B active / 1.3–5.3B total, QAT, custom fused kernel | "Matches or exceeds leading on-device dense LLMs with 2–4× fewer inference FLOPs". At comparable INT4 weight memory, MobileMoE-S has "1.8–3.8× faster prefill and 2.2–3.4× faster decode" than MobileLLM-Pro. Sweet spot: moderate sparsity with fine-grained and shared experts. |
| SmallThinker (2507.20984, Jul 2025) [A] | 4B-A0.6B and 21B-A3B, designed for local devices | Over 20 tok/s on consumer CPUs at Q4_0, using 1 GB and 8 GB of memory. A pre-attention router prefetches experts from storage. |
| Sigma-MoE-Tiny (2512.16248, Dec 2025) [A] | 20B total / 0.5B active, 96 experts, top-1 | Extreme sparsity is feasible; quality claims not extracted. |
| Mixture of Parrots (2410.19034) [A] | Theory plus small-scale experiments | MoE gains knowledge (memorisation) per total parameter, but reasoning tracks active parameters (§2.3). |
| gpt-oss-20b (2508.10925, Aug 2025) [A] | 20.91B total / 3.61B active, 24 layers, MXFP4 (4.25 bits) MoE weights, 12.8 GiB checkpoint | Runs "within 16GB of memory". The embedding and unembedding are 1.16B parameters. |

**Folk heuristic, for orientation only [D, not a law].** A sqrt(total × active) "dense-equivalent" gives:

```
Qwen3-30B-A3B  sqrt(30.5×3.3)  = 10.0B   (Qwen3 Table 5 says ≈14B dense: the heuristic underestimates here)
gpt-oss-20b    sqrt(20.91×3.61)=  8.7B
LFM2-8B-A1B    sqrt(8.3×1.5)   =  3.5B   (Table 7 says it is below Qwen3-4B on most rows)
MiniCPM5-15B-A2.5B sqrt(15×2.5)=  6.1B
OLMoE-1B-7B    sqrt(6.9×1.3)   =  3.0B
```

The heuristic is off by ±40% in both directions; data and post-training dominate. It is useful for one point only: **"20B-class" MoE models such as gpt-oss-20b behave more like a strong 8–14B dense model**, not like a 20B dense model.

### 4.2 Speed: decode rooflines per hardware tier [D]

Decode throughput is approximately effective bandwidth ÷ bytes of weights read per token. KV reads are ignored at short context. Prefill is compute-bound (§4.4).

**Inputs.**
- Effective bandwidths:
  - Old 4-core laptop: 21.5 GB/s [P rust-inference.md, U].
  - DDR5 laptop: about 45 GB/s [U, assumed about 50% of 89.6 GB/s peak].
  - M1: about 54 GB/s [P].
  - HX370-class: about 65 GB/s (derived above).
  - RTX 4050 Laptop 6 GB: 192 GB/s spec × 0.75 = 144 GB/s [U, spec sheet].
  - RTX 3060 Laptop 6 GB: 336 × 0.75 = 252 GB/s [U, spec sheet].
- Bits per weight (llama.cpp nominal [U]): Q4_0 4.5, Q4_K_M 4.85, Q6_K 6.56, Q8_0 8.5, IQ3_XXS 3.06, MXFP4 4.25.

```
model              quant    fileGB rd/tok | old-lap  DDR5  M1    HX370  4050L  3060L   (tok/s)
0.35B dense        Q8_0       0.37   0.37 |  57.8   121   145    175    387    678
0.8B dense         Q4_K_M     0.48   0.48 |  44.3    93   111    134    297    520
1.2B dense         Q4_K_M     0.73   0.73 |  29.6    62    74     89    198    346
2B dense           Q4_K_M     1.21   1.21 |  17.7    37    45     54    119    208
2B dense           Q6_K       1.64   1.64 |  13.1    27    33     40     88    154
4B dense           Q4_K_M     2.42   2.42 |   8.9    19    22     27     59    104
4B dense           IQ3_XXS    1.53   1.53 |  14.1    29    35     43     94    165
4B dense           Q6_K       3.28   3.28 |   6.6    14    17     20     44     77
8.3B-A1.5B MoE     Q4_K_M     5.03   0.91 |  23.6    50    59     72    158    277
15B-A2.5B MoE      Q4_K_M     9.09   1.52 |  14.2    30    36     43     95    166
21B-A3.6B MoE      MXFP4     11.11   1.92 |  11.2    24    28     34     75    131
30.5B-A3.3B MoE    Q4_K_M    18.49   2.00 |  10.7    23    27     33     72    126
1.4B looped x4     Q4_K_M     0.85   3.39 |   6.3    13    16     19     42     74
3B looped x2       Q4_K_M     1.82   3.64 |   5.9    12    15     18     40     69
```

**Sanity check against measurements.** The model predicts the measured HX 370 numbers within about ±10% by construction. For the old laptop, the brief's 12–18 tok/s for a 2B Q4 matches the 17.7 ceiling. The 6 GB GPU columns are estimates [U] until measured.

**MoE footnotes.**
- "Read per token" assumes only the routed experts' weights are read. In batched prefill, all experts are touched.
- With `--n-cpu-moe` offload on a 6 GB GPU, routed experts run from system RAM, so decode falls back towards the CPU column for the expert share [D].
- The gpt-oss-20b and 30B-A3B rows show *speed*, but those models do not fit our default memory (§4.3).

### 4.3 Memory: what fits [D]

The table assumes about 0.8 GB for driver, display and compute buffers [U, assumption]. File sizes and KV per token are from [P] selection.md and base-models.md.

```
model                              weights   KV@32k    total   fits 6 GB VRAM?
Qwen3.5-2B Q4_K_M                   1.28 GB  0.38 GiB   2.46   yes
LFM3-1.7B Q4_K_M                    1.10     0.38       2.28   yes
MiniCPM5-2B Q4_K_M                  1.56     1.31       3.67   yes
Qwen3.5-4B Q4_K_M                   2.74     1.00       4.54   yes
Qwen3.5-4B Q6_K                     3.53     1.00       5.33   yes (tight)
Ling-3.0-tiny 7.9B-A1.3B Q4_K_M     4.82     0.21       5.83   barely; no headroom
MiniCPM5-15B-A2.5B Q4_K_M           9.12     0.88      10.79   NO
gpt-oss-20b MXFP4 (12.8 GiB)       13.74      –       14.54+   NO (needs ≥16 GB RAM with expert offload)
Nanbeige4.3-3B x2 Q4_K_M (fp16 KV)  2.79     5.50       9.09   NO at fp16 KV (q5_1 KV ≈ 5.3–5.5 GB [P])
```

On an **8 GB laptop**, the OS, browser and our own app leave perhaps 3–4 GB for the model [U, assumption]. That rules out any MoE at about 5 GB. On a **16 GB laptop**, an 8B-A1B MoE at about 5 GB is feasible. gpt-oss-20b at about 13–14 GB is not a realistic default even there.

### 4.4 Prefill on CPU: the hidden bottleneck [D]

Prefill FLOPs ≈ 2 × active parameters × tokens. The brief's 45–90 tok/s for a 2B model implies a sustained 0.18–0.36 TOPS on the 4-core CPU:

```
model         prefill t/s   4k-token prompt   32k-token prompt
0.8B          113–225       18–36 s           2.4–4.9 min
2B             45–90        46–91 s           6.1–12.1 min
4B             23–45        91–182 s          12–24 min
8.3B-A1.5B     60–120*      34–68 s           4.6–9.1 min
1.4B x4 loop   16–32        127–255 s         17–34 min
* active-parameter estimate. Measured on the HX 370, the MoE prefilled at only 0.65× Qwen3-1.7B's rate (1,320 vs 2,019 t/s), so routing overhead is real.
```

**Implication.** On the CPU tier, *prompt length matters more than model choice*. Good retrieval that keeps prompts at 1–4k tokens, plus KV/prefix caching, matters more for perceived intelligence than any shape change.

### 4.5 MoE verdict: which shape gives the most intelligence in our budget?

| Budget | Most *reasoning* per budget | Most *knowledge* per budget | Fastest acceptable |
|---|---|---|---|
| 6 GB VRAM GPU | **Dense hybrid ~4B at Q4_K_M–Q6_K** (Qwen3.5-4B: 4.5–5.3 GB at 32k) | ~8B-A1B MoE at Q4 (≈5–5.8 GB, no headroom for KV or other work) | 2B dense (119–208 t/s) |
| 8 GB laptop (CPU/iGPU) | **Dense ~2B at Q4–Q6** (QAT preferred) | same | 0.8–1.2B dense |
| 16 GB laptop / Apple Silicon | Dense ~4B (9–22 t/s decode; prefill limits) | **8B-A1B MoE** (2B-like speed, ~3–4B-dense quality, more facts) | 8B-A1B MoE |
| ≥12 GB GPU or 32 GB RAM (optional tier) | 15B-A2.5B MoE or 9B dense | 15–30B MoE | 15B-A2.5B MoE |

**Bottom line.**
- Within 6 GB or 8 GB, **dense beats small-active MoE on reasoning per byte**. The MoE's knowledge gain is the one thing retrieval already supplies.
- The 8B-A1B-class MoE is the right choice only for a **16 GB CPU-only** machine where decode speed dominates. Even there, it is a second model to train and support.
- It should not be the default. Revisit if a ~1B-active MoE with QAT appears that beats a 4B dense model on *our* tool and instruction evaluations.

---

## 5. Pruning plus distillation to a custom size

### 5.1 Methods and reported results

| Method | What it does | Reported result |
|---|---|---|
| **Minitron** (2407.14679, Jul 2024) [A] | Importance-based structured pruning (width: heads, MLP channels, embedding dim; depth: layers), then logit distillation | 15B → 8B / 4B with "up to 40× fewer training tokens" (≤3% of the original); up to +16% MMLU over training from scratch. |
| **Llama-3.1-Minitron** (2408.11796, Aug 2024) Table 1 [A] | Same method; first "teacher correction" (fine-tune the teacher on the distillation data, ~100B tokens) | 4B-Width (94B tokens): MMLU 60.5, GSM8k 41.2. 4B-Depth: 58.7 / 16.8. Gemma2-2B (2T tokens): 51.3 / 23.9. MN-Minitron-8B (from 12B, 380B tokens): 69.5 / 58.5. **Width pruning "consistently outperforms" depth pruning.** |
| **Sheared-LLaMA** (2310.06694, Oct 2023) [A] | Targeted structured pruning to a fixed architecture, plus dynamic batch loading (re-weighting domains by loss gap) | LLaMA2-7B → 1.3B / 2.7B with 50B tokens (5% of OpenLLaMA's budget). The 2.7B is on par with OpenLLaMA-3B-v2 at 1/32 of the compute. |
| **Pruning vs scratch** (2606.14150, Jun 2026) Table 2 [A] | Llama-3.1-8B architecture → 4B (50% pruned), six methods. **Parent pretrained only 200B tokens by the authors** | Average of 8 commonsense benchmarks. S50 = scratch 50B tokens; P200-R50 = prune then retrain 50B; S250 = scratch with the whole pipeline's 250B: Minitron-W 59.9 / **66.3** / 67.5; Minitron-D 60.7 / 64.4 / 66.2; Sheared 58.4 / 65.9 / 65.3; Wanda-U 61.6 / **68.1** / 67.2; SparseGPT-U 61.9 / 67.5 / 66.3. Pruned initialisation always beats equal-token scratch. With equal *total* tokens, scratch matches coarse structured pruning; only fine-grained (unstructured) pruning keeps an edge. The advantage narrows as tokens grow and as the pruning ratio rises. |
| **Ministral 3** (2601.08584, Jan 2026) [A] | "Cascade distillation": prune 24B → 14B, distil; prune → 8B, distil; prune → 3B, distil. 1–3T tokens in total, Apache-2.0 | Table 2, internal harness, base models. Ministral 3 3B vs Qwen3-4B-Base: MMLU-Redux 73.5 vs 75.9; **TriviaQA 59.2 vs 53.0; MATH (2-shot CoT) 60.1 vs 40.5**; AGIEval 51.1 vs 57.0. Qwen3 used 36T tokens. Gemma 3 4B scores 62.6 / 64.0 / 29.4 / 43.0. |
| **Nemotron-H MiniPuzzle / Minitron-SSM** (2504.03624; 2504.11409, Apr 2025) [A] | Group-aware pruning that respects SSM head structure, plus distillation | Nemotron-H 8B → 4B with "up to 40× fewer training tokens"; about 2× faster inference than similar-size models. Nemotron Nano 2 (2508.14444) used the same approach to compress 12B → 9B to fit 128k context on an A10G. |
| LLM-Pruner (2305.11627), Flextron (2406.10260) | Older one-shot pruning; elastic nested sub-networks | Fetched, not analysed in depth; superseded by the above for our purpose. |

### 5.2 Counter-evidence and limits

- **Densing law (2412.04315) [A]:** the compressed Llama-3.2-1B/3B and Minitron-4B are *less* dense than their parent. Pruning is not free capability; it is cheaper capability.
- **Distillation scaling laws (2502.08606, Feb 2025) [A].** With an existing teacher, or several students, distillation beats supervised learning "up to a compute level that scales predictably with student size". Beyond that, plain training catches up. The **capacity gap** is real: "a stronger teacher produces a worse student" past an optimum. That argues for a teacher about 2–4× the student, such as a 9B teaching a 2–4B, rather than a frontier model, at least for logit distillation.
- **Small Model Learnability Gap (2502.12143, Feb 2025) [A].** Models of 3B or less "do not consistently benefit from long chain-of-thought reasoning or distillation from larger models". Mixing in shorter, simpler chains helps.
- **Pruning hybrids.** No public tool prunes **Gated DeltaNet** layers. NVIDIA's group-aware method covers Mamba-2 heads. A width prune of Qwen3.5-4B → ~2.5B means engineering the GDN head grouping ourselves [D, inferred from absence; U].

### 5.3 Could we derive a ~2–2.5B that beats off-the-shelf 2B models?

**What the evidence supports [A → D].**
- A Minitron-style width prune of a stronger 4–9B parent, with 50–100B distillation tokens, beats a model of the same size trained from scratch on the same tokens (2606.14150, 2408.11796).
- With 1–3T tokens of cascade distillation, a 3B can beat a 36T-token 4B on knowledge (TriviaQA) and maths (Ministral 3).

**What it does not show.**
- That a 2.5B pruned from Qwen3.5-4B would beat Qwen3.5-2B, a 2B trained by the same lab on tens of trillions of tokens with the same tokenizer, *after the same post-training*.
- Llama-3.1-Minitron-4B-Width beat Gemma2-2B, but at twice the parameters, so that is not a like-for-like win.
- The densing-law counter-example says "often not".

**Our estimate [D, low–medium confidence].**
- A ~2.5B pruned from Qwen3.5-4B and distilled on 50–100B tokens is likely to land between Qwen3.5-2B and Qwen3.5-4B on general benchmarks. Plausibly +1–4 points over Qwen3.5-2B on MMLU-Pro-type tasks, at about 1.25× its decode cost.
- The gain is real but small compared with what in-domain post-training gives either model.
- **Cheaper alternative with most of the benefit:** keep Qwen3.5-2B's architecture and do logit distillation from Qwen3.5-9B (same 248k vocabulary [P]) during continued pretraining and SFT. This avoids the GDN pruning engineering and keeps llama.cpp support unchanged.

### 5.4 Training cost tiers [D]

FLOPs = 6 × student params × tokens + 2 × teacher params × tokens (online teacher). H100 dense BF16 peak is 989 TFLOPS; MFU is 30–45%. The $2–3 per H100-hour price is an assumption [U].

```
case                                                     H100-h @45%  H100-h @30%   $ @2–3/h
Prune 4B->2.5B, distil 10B tok                                   144          215     287–646
Prune 4B->2.5B, distil 50B tok                                   718        1,077   1.4k–3.2k
Prune 4B->2.5B, distil 100B tok                                1,436        2,153   2.9k–6.5k
Prune 9B->2.5B, distil 100B tok (teacher 9B)                   2,060        3,090   4.1k–9.3k
Cascade-style 1T tok, 2.5B student, 9B teacher                20,597       30,895    41k–93k
From scratch 2B, 4T tok                                       29,959       44,939    60k–135k
From scratch 2B, 12T tok                                      89,878      134,816   180k–404k
Inline 0.5B prune+distil 50B tok, 2.5B teacher                   250          374    0.5k–1.1k
Loop retrofit 1.7B x2, 60B tok                                   764        1,146   1.5k–3.4k
```

These exclude data generation, teacher correction (about 100B more tokens in Minitron), failed runs (budget 2–3×), evaluation and post-training/RL. Our derivation; it does not account for distillation-specific overheads such as storing top-K logits.

---

## 6. Test-time compute and tools: "virtual parameters", and what they cost on a laptop

This section is brief, because the test-time-compute dimension covers it.

- **Snell et al. (2408.03314, Aug 2024) [A].** Compute-optimal test-time scaling is more than 4× more efficient than best-of-N. In a FLOPs-matched comparison, "on problems where a smaller base model attains somewhat non-trivial success rates, test-time compute can be used to outperform a 14x larger model".
- **"Can 1B surpass 405B?" (2502.06703, Feb 2025) Table 3 [A].** With compute-optimal test-time scaling, MATH-500 / AIME24 scores are:
  - Llama-3.2-1B: 66.2 / 16.7 (72.2 / 10.0 at N=512).
  - Llama-3.2-3B: 75.6 / 30.0, against Llama-3.1-405B CoT at 71.4 / 23.3.
  - DeepSeek-R1-Distill-Qwen-1.5B: 91.6 / 63.3.

  **Caveats.** The search uses separate process reward models of 1.5B–72B parameters (Skywork, Qwen2.5-Math-PRM-7B/72B), so the *system* is not small. The reported inference FLOPs are for the policy (Table 4). AIME24 has 30 problems. The authors themselves note "PRMs are hard to generalize across policy models and tasks".
- **Small reasoning models are already strong on maths [A, 2509.24945 Table 7, pass@1, AIME at n=64].** AIME24 scores:
  - Qwen3-1.7B: 47.0.
  - OpenReasoning-Nemotron-1.5B: 49.7.
  - MobileLLM-R1-950M: 15.5.
  - gpt-oss-20b: 42.1 at low effort, 80.0 at medium and 92.1 at high (no tools) [A, 2508.10925].

  A 1.7B model at full thinking budget roughly *matches gpt-oss-20b at low effort* on AIME24. It is far behind gpt-oss-20b at high effort.

**Wall-clock on our hardware [D]** (`scripts/cot.py`; time = prompt ÷ prefill + trace ÷ decode). M1 and GPU prefill rates are assumptions [U]:

```
2B Q4, old 4-core CPU (45 pf / 12 dec):  1.5k prompt + 300 trace = 58 s ; +2,000 trace = 200 s ; 4k + 8k = 756 s
2B Q4, old 4-core CPU (90 / 18):         33 s ; 128 s ; 489 s
2B Q4, M1 (300 / 40):                    13 s ;  55 s ; 213 s
4B Q4, 6 GB GPU (2000 / 59):              6 s ;  35 s ; 138 s
2B Q4, 6 GB GPU (4000 / 119):             3 s ;  17 s ;  68 s
```

**Implication.**
- On the CPU tier, a 2,000-token reasoning trace takes 2–3 minutes. "Think longer" is not a usable lever for interactive features there.
- On the GPU tier it is usable, at 17–35 s.
- Architecture should therefore optimise **short-answer correctness** (structured outputs, grammar-constrained tool calls, verification by the engines), not long-trace reasoning.

---

## 7. Recommendation: model shapes for both tiers

### 7.1 Agent tier (1–4B)

| Item | Recommendation | Why |
|---|---|---|
| Family | One hybrid family with a shared tokenizer across 0.8B / 2B / 4B / 9B. Qwen3.5 is the strongest licence-clean example [P]. MiniCPM5-2B (plain dense, 42 layers, 42 KiB/token) is the main challenger for pure-CPU ease. | One tokenizer means logit distillation from the 9B teacher, speculative decoding (0.8B drafting for 2B/4B), shared tool grammar, and one post-training pipeline. |
| Block type | Hybrid: about ¼–⅓ full attention; the rest Gated DeltaNet, short conv or Mamba-2. Not pure SSM. | KV 12–32 KiB/token lets 32k fit 6 GB (§4.3). Hybrids beat homogeneous models (2510.04800). Pure SSMs fail long-form generation without tools (2510.14826). |
| Size per hardware | **6 GB GPU: ~4B dense hybrid.** **CPU 8–16 GB: ~2B dense hybrid.** Optional large tier: 9B dense or 15B-A2.5B MoE. | §4.5. |
| Depth/width | 24–36 layers, d = 2048–2560. Do not go beyond about 40 layers on the CPU tier. | Depth helps (MobileLLM, Falcon-H1) but costs about 25–30% latency at the extreme. |
| Embeddings | Tied. Avoid families whose vocabulary exceeds about 25% of parameters for the inline model. | §3.2. |
| Precision | QAT/QAD to Q4, or ship Q5_K_M/Q6_K for ≤2B. Measure tool-call accuracy at the shipped quantisation, never only at BF16. | §2.5; the observed Q4 collapses [P]. |
| Custom size | Optional: a Minitron-style width prune 4B → ~2.5B with 50–100B distillation tokens (about 0.7–2.2k H100-hours). **Only after** distillation from 9B into the stock 2B has been tried and measured. | §5.3: modest expected gain; GDN pruning needs our own engineering. |
| Research bets (GPU tier only) | (1) Loop retrofit ×2 of the 2B (LoopRes / Closing-the-Loop recipe, about 60B tokens). Gate: beat the 4B at equal decode FLOPs on our tool-composition evaluation. (2) Watch: memory layers / Engram, once llama.cpp kernels exist. | §3.3, §3.6. |
| Avoid | Latent CoT; extreme depth; ≥5 GB MoE as default; any architecture without mature llama.cpp kernels on our CPUs. | §3.4, §3.5, §4. |

### 7.2 Inline tier (about 0.3–1.5B)

Inline tasks are latency-bound: completion, rewrite, classify, extract, route. They suit a small model with short outputs.

| Option | Shape | Pros | Cons |
|---|---|---|---|
| **A (default)**: the family's ~0.8B hybrid (e.g. Qwen3.5-0.8B: 24 layers, d = 1024, 248k vocabulary [P]) | Same tokenizer as the agent tier | Doubles as a speculative-decoding draft and router; distillation from the 2B/4B/9B is straightforward; 0.48 GB at Q4_K_M, 44 t/s on the worst laptop [D] | About 32% of parameters in embeddings [D]; "too small to be the assistant" [P] |
| **B**: the agent base itself plus a per-task LoRA | One set of weights in memory | No second model; adapters are small | Inline latency equals 2B/4B latency (18–45 t/s on CPU); adapter swaps per request [U on llama.cpp per-request LoRA behaviour] |
| **C**: a 0.35–0.5B model distilled for a few inline tasks | Deep-thin (MobileLLM-style), small vocabulary | Fastest (58–145 t/s even at Q8 [D]) | Separate tokenizer or training pipeline; narrow |

**Recommendation.** Use Option A on CPU machines. Use Option B on the 6 GB GPU tier, where the 4B decodes at about 60–100 t/s and memory is tighter than speed. One base plus adapters is the right *training* structure for both tiers: one SFT/RL pipeline, with task-specific adapters merged or swapped.

---

## 8. How "beats 20B" should be defined

There is no single size axis. A "20B" model can mean any of the following:

| Axis | gpt-oss-20b (the usual "20B" reference) | A ~2B dense model |
|---|---|---|
| Total parameters | 20.91B | ~2B |
| Active parameters per token | 3.61B | ~2B |
| Memory at shipped precision | 12.8 GiB (MXFP4) | 1.2–1.6 GB (Q4–Q6) |
| Decode speed, old laptop [D] | ~11 t/s (if it fitted) | ~13–18 t/s |
| Rough dense equivalent [D, heuristic] | ~9–14B | 2B |
| Knowledge capacity [D] | ~4 GB at 2 bit/p | ~0.5 GB |

**Proposed definition** (a claim is allowed only if all conditions hold):

1. **The reference model is named**, with its total and active parameters. The default is gpt-oss-20b at "medium" reasoning, plus one dense ~14B such as Qwen3-14B to avoid cherry-picking a weak MoE.
2. **Same harness and same prompts.** Tools are allowed to *both* models or to neither, and this is stated.
3. **The small model runs at its shipped quantisation on the target hardware**, and the 20B runs at its best available precision on hardware where it fits.
4. **The evaluation is the product's own task suite**: tool-call accuracy, query/filter/formula generation, grounded answers over the workspace, and abstention when data is absent. Use n ≥ 500 per family, with confidence intervals. General benchmarks are reported alongside, *including those we lose*.
5. **Latency and memory are reported next to accuracy.** "Beats 20B at 1/10 the memory and 1.5× the speed" is the honest headline form.

General-benchmark claims ("beats 20B on MMLU-Pro / GPQA / AIME without tools") should not be made for a 1–2B model; the evidence below says they would be false.

---

## 9. Ranked technique ledger (architecture and capacity)

Expected gains are for a 1–2B model, relative to an off-the-shelf model of the same size, on the product's in-domain tasks unless stated. They are our estimates from the cited evidence [D], not measurements.

| Rank | Technique | Expected gain (1–2B) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | **Retrieval-first design** (keep prompts at 1–4k with workspace retrieval; refuse rather than guess) | Closes most of the knowledge gap *for user data* (no size memorises it). Avoids 1–12 min CPU prefills (§4.4). | Strong (Physics 3.3; gpt-oss SimpleQA; Atlas; our roofline) | Engineering only | both |
| 2 | **Quantisation-aware training / QAD, or Q5–Q6 instead of Q4** | Recovers 5–25 points on tool/agent benchmarks that collapse at Q4 (Tau2 61.5 → 35.9 [P]). +0.4 GB at 2B. | Strong (2411.04330, ParetoQ, MobileLLM-Pro, [P] NeMo Gym table) | QAT: about 1–5% of pretraining compute, or free (bigger file) | both |
| 3 | **Hybrid backbone with ¼–⅓ attention** (choose the base, do not train one) | 3–4× smaller KV, so 32k fits 6 GB; faster long prefill; equal or better quality (up to +2.9% in a controlled study) | Strong (LFM2, 2510.04800, Nemotron-H/Nano 2, Qwen3.5 [P]) | Choice of base; kernel validation | both |
| 4 | **Right size per hardware tier** (4B on 6 GB GPU, 2B on CPU) rather than one 2B everywhere | On the GPU tier, +8–16 points on reasoning benchmarks (Qwen3-4B vs 1.7B base: MMLU-Pro 50.58 vs 36.76; MATH 54.10 vs 43.50 [A, 2505.09388 Tables 7–8]) | Strong | Two sizes to post-train (shared pipeline) | agent |
| 5 | **Same-tokenizer family plus logit distillation from a 9B teacher** | +2–6 points on general benchmarks over SFT alone; enables speculative decoding (1.5–2.5× decode [U]) | Moderate (Minitron, Ministral 3, distillation scaling laws; capacity-gap caveat) | ~0.3–3k H100-h for 10–100B tokens (§5.4) | both |
| 6 | **Moderate depth, tied embeddings, small vocabulary for the inline model** | +0.5–3 points at ≤1B (MobileLLM +2.7/+4.3 at 125M/350M; embedding sharing −11.8% params) | Moderate (mostly ≤1B studies) | Only if training or choosing a base | inline |
| 7 | **Minitron-style width prune 4B → ~2.5B plus 50–100B distillation tokens** | +1–4 points over a stock 2B at about 1.25× its decode cost; uncertain once post-training is applied | Moderate (Minitron, 2606.14150) with counter-evidence (densing law) | ~0.7–2.2k H100-h plus GDN pruning engineering | agent |
| 8 | **Loop retrofit ×2 (LoopRes / Closing-the-Loop)** on the GPU tier | Math/code +3–13 points over the same-size SFT model (LoopRes avg 43.2 → 55.8 at 2× compute [A]); likely ≤ a 4B dense at equal FLOPs; better multi-call tool composition | Moderate for gains at equal parameters; weak at equal compute (Closing the Loop says dense ≥) | ~0.8–1.1k H100-h; 2× decode bandwidth; new llama.cpp support for looping [U] | agent (GPU only) |
| 9 | **Small-active MoE (~8B-A1B)** for 16 GB CPU-only machines | Speed ×2–2.4 at similar or better knowledge; −10 to −15 points on reasoning vs a 4B dense model (LFM2 Table 7) | Moderate (LFM2, OLMoE, MobileMoE, Parrots) | A second model to post-train; ≈5 GB RAM | agent (16 GB only) |
| 10 | **Memory layers / Engram** (sparse knowledge tables) | Unknown at 1–2B; MMLU +3.4 / BBH +5.0 at 27B | Weak for our scale (authors only, no kernels) | Research; requires pretraining | — (watch) |
| 11 | **Extreme depth (60–90 layers at 1.5B)** | Quality up (Falcon: "matched 3B–7B"), latency −25–30% | Weak–moderate (single author, own harness) | Requires pretraining | not recommended on CPU |
| 12 | **Latent CoT (Coconut-style)** | ≤0 at our scale; below explicit CoT; shortcut exploitation | Weak / contested (2412.06769 vs 2512.21711, 2507.02199) | Research; no runtime path | avoid |

---

## 10. Can a 1–2B model beat 20B-class models here?

**Short answer: on the product's own structured tasks, plausibly yes, under the §8 definition. On raw general intelligence, no, and we should never say so.**

**Where a 1–2B model *can* win against gpt-oss-20b-class models:**

1. **In-app structured actions.** Tool selection and arguments, database filter/sort/query, sheet formulas, and app wizards. These are narrow, verifiable and grammar-constrained. They can be trained with RL against the Rust engines. Evidence that size is not the binding factor:
   - Same-size models differ hugely on tool benchmarks: BFCL v4 at 2B ranges from 43.6 to 66.6 [P]; LFM3-1.7B reports 71.39 [P, vendor].
   - The best-trained small models report agent scores above much larger general models (MiniCPM5-15B-A2.5B τ³-Banking 27.6 vs Qwen3.5-9B 7.2 [P, vendor]).
   - We have not measured this ourselves; it is a target, not a result.
2. **Grounded answers over the user's workspace.** No model has memorised the user's data. Retrieval plus a well-calibrated abstention policy decides quality, and calibration is post-training-bound, not size-bound (AA-Omniscience non-hallucination: MiniCPM5-2B 84.44 vs Qwen3.5-4B 13.64 [P]).
3. **Latency, memory and privacy.** A 2B model at Q4 uses about 1/10 of gpt-oss-20b's memory. gpt-oss-20b does not fit 6 GB VRAM or an 8 GB laptop at all (§4.3). On those machines the "20B" option is not slow; it does not run.

**Where it *cannot* win, with the evidence:**

| Capability | Why not | Numbers |
|---|---|---|
| Closed-book world knowledge | Capacity ≈ 2 bits/param; 10× fewer parameters means about 8–10× less storable knowledge [A, D] | gpt-oss-20b MMLU 85.3 (high) vs Qwen3-1.7B-Base MMLU 62.63 [A]. These are different settings (post-trained vs base), so they are indicative only. |
| Hard maths and science without tools | Long CoT helps, but the gap at high effort is large, and CPU wall-clock rules out long traces | AIME24: Qwen3-1.7B 47.0 vs gpt-oss-20b 92.1 (high) / 42.1 (low). GPQA-Diamond: gpt-oss-20b 71.5 (high) [A]. |
| Open-ended agentic coding | The model card of the strongest small tool model says "not recommended for agentic coding or complex multi-step reasoning" (LFM3 [P]) | gpt-oss-20b SWE-bench Verified 60.7 (high) [A] |
| Matching a new 20B at equal date | The densing law gives about 12× per year *across* time, not within it | [D] |

**What would change this assessment.**
- A looped or MoE 2B-memory model that beats a dense 4B at equal decode FLOPs on our tool-composition evaluation (§3.3 gate).
- Sparse memory layers with llama.cpp support, which would add knowledge without bandwidth (§3.6).
- An independent replication of 1.5B-class models (Falcon-H1-1.5B-Deep, Ouro) matching 7B-class models on held-out, post-cutoff benchmarks.

**Honest headline for the owner.** We can aim for "Sakura Small does Ultranote's jobs as well as a 20B model, at a tenth of the memory, on your own laptop". We can measure that on our own task suite and publish the losses alongside. We cannot aim for "a 2B that is smarter than a 20B".

---

## 11. Risks

- **Benchmarks drift from the product.** Most numbers here are vendor-run (internal harness) and general-purpose. Only our own in-domain suite at the shipped quantisation can settle base-model choice (see the benchmarks-honesty dimension).
- **Quantisation fragility.** Heavily trained small models lose most under Q4 post-training quantisation [A, 2411.04330; P]. Skipping QAT/QAD or Q5–Q6 could erase post-training gains.
- **Kernel maturity.** Hybrid, MoE and looped blocks run at very different efficiency in llama.cpp. Granite-H-Tiny reaches about 31 GB/s effective vs about 65 GB/s for others [D]. A paper-optimal architecture can be product-slow.
- **Gated DeltaNet trade-offs.** Strong RULER, weak LongBench v2 at 2B [P]. Recurrent state complicates prefix caching [P].
- **Looped-model hype.** Equal-parameter wins are reported widely. Equal-compute wins are not (2610.00673). Retrofit methods vary from −0.8% to +29% on the same backbone (2611.31094 Table 1).
- **Pruning may not beat the stock smaller sibling** once both are post-trained (densing-law counter-example). Hybrid-layer pruning tools are missing.
- **Licences.** Teacher and base licences constrain distillation. LFM3 has a US$10M revenue cap [P].
- **Hardware assumptions.** GPU-tier bandwidths, M1 and GPU prefill rates, and memory headroom are spec-sheet or assumed values [U]. They need measurement on real machines.

---

## 12. Open questions

1. At equal decode FLOPs on our tool-composition suite, does a Qwen3.5-2B loop-retrofitted ×2 (LoopRes) beat stock Qwen3.5-4B, after identical SFT and RL?
2. Measured on our target CPUs and a 6 GB GPU (not estimated), what are the llama.cpp decode and prefill rates for Qwen3.5-2B/4B (GDN), MiniCPM5-2B (dense) and LFM3-1.7B (conv)?
3. Which in-app tool and agent tasks lose more than 3 points at Q4_K_M vs Q6_K vs QAT-Q4 for each candidate? (This decides 2B-Q6 vs 4B-IQ3 on 6 GB.)
4. Does logit distillation from Qwen3.5-9B into Qwen3.5-2B (same vocabulary) on 10–50B tokens beat a width-pruned 4B → 2.5B on our suite?
5. Is there a ~1B-active MoE under 4 GB with QAT (MobileMoE-like) that beats a 2B dense on our suite with llama.cpp kernels (Ling-3.0-tiny [P] was blocked by an unreadable card)?
6. Does llama.cpp support per-request LoRA adapter switching at negligible latency for the "one base plus adapters" design [U]?
7. Do the Falcon-H1-1.5B-Deep "7B–10B" and Ouro "4B–8B" equivalence claims hold on post-cutoff, independently run benchmarks?

---

## 13. Sources

Each arXiv id was read as full text via the Hugging Face papers mirror (`huggingface.co/papers/<id>.md`), except where marked "abstract only". Dates come from the arXiv id month or the mirror's `publishedAt`.

**Capacity, scaling and density**
1. 2404.05405: Allen-Zhu & Li, *Physics of Language Models Part 3.3: Knowledge Capacity Scaling Laws* (Apr 2024; ICLR 2025). Results 8–9.
2. 2412.04315: *Densing Law of LLMs* (Dec 2024). Density doubling; "Efficient Compression ≠ Density Improvement".
3. 2503.10061: *Compute-Optimal Scaling for Skills: Knowledge vs Reasoning* (Mar 2025).
4. 2410.19034: *Mixture of Parrots: Experts Improve Memorization More Than Reasoning* (Oct 2024).
5. 2411.04330: *Scaling Laws for Precision* (Nov 2024).
6. 2502.02631: *ParetoQ* (Feb 2025).
7. 2504.12285: *BitNet b1.58 2B4T Technical Report* (Apr 2025).
8. 2502.08606: *Distillation Scaling Laws* (Feb 2025).
9. 2502.12143: *Small Models Struggle to Learn from Strong Reasoners* (Feb 2025).

**Depth, looping, recurrence and latent reasoning**
10. 2402.14905: *MobileLLM* (Feb 2024).
11. 2509.24945: *MobileLLM-R1* (Sep 2025). Table 7.
12. 2511.06719: *MobileLLM-Pro* (Nov 2025).
13. 2502.17416: Saunshi et al., *Reasoning with Latent Thoughts: On the Power of Looped Transformers* (Feb 2025). Table 3.
14. 2510.25741: *Ouro: Scaling Latent Reasoning via Looped Language Models* (Oct 2025). §6.
15. 2610.00673: *Closing the Loop: Practical Training Recipes for Looped Language Models* (2026-09-30).
16. 2611.31094: *Unlocking the Power of Loops in Pretrained LLMs with Loop Residuals* (2026-11-23). Table 1.
17. 2612.13385: *Scaling Looped Language Models: Regularization and Efficiency in Depth* (2026-12-08).
18. 2608.18171: *Looped Language Models Improve Compositional Tool Calling* (2026-08-17).
19. 2605.09165: *Sparse Layers are Critical to Scaling Looped Language Models* (2026-05-09).
20. 2608.11233: *Retrofitting Recurrent Depth into a Pretrained Language Model* (2026-07-31).
21. 2502.05171: Huginn, *Scaling up Test-Time Compute with Latent Reasoning: A Recurrent Depth Approach* (Feb 2025).
22. 2507.02199: critique of Huginn's latent CoT (Jul 2025).
23. 2412.06769: *Coconut: Training LLMs to Reason in a Continuous Latent Space* (Dec 2024).
24. 2512.21711: critique of Coconut latent tokens (Dec 2025).
25. 2509.25239: formal comparison of CoT vs latent thought (Sep 2025; ICML).
26. 2512.17351: *Physics of Language Models 4.1: Canon layers* (Dec 2025).

**Hybrid architectures**
27. 2511.23404: *LFM2 Technical Report* (Nov 2025). Tables 3, 6, 7.
28. 2412.06464: *Gated Delta Networks* (Dec 2024). Background for Qwen3.5.
29. 2504.03624: *Nemotron-H* (Apr 2025).
30. 2508.14444: *NVIDIA Nemotron Nano 2* (Aug 2025).
31. 2507.22448: *Falcon-H1* (Jul 2025). §2 width–depth sweep.
32. 2601.02346: *Falcon-H1R* (Jan 2026). Abstract only.
33. 2510.04800: *Hybrid Architectures for Language Models: Systematic Analysis and Design Insights* (Oct 2025).
34. 2510.14826: tool-augmented SSM length generalisation (Oct 2025).

**MoE and sparse memory**
35. 2508.10925: *gpt-oss-120b & gpt-oss-20b Model Card* (Aug 2025).
36. 2505.09388: *Qwen3 Technical Report* (May 2025). Tables 5, 7, 8.
37. 2409.02060: *OLMoE* (Sep 2024).
38. 2502.05172: *Joint MoE Scaling Laws* (Feb 2025).
39. 2507.20984: *SmallThinker* (Jul 2025).
40. 2605.27358: *MobileMoE* (2026-05-26).
41. 2512.16248: *Sigma-MoE-Tiny* (Dec 2025).
42. 2412.09764: *Memory Layers at Scale* (Dec 2024).
43. 2601.07372: *Engram: Conditional Memory via Scalable Lookup* (Jan 2026).

**Pruning and distillation**
44. 2407.14679: *Compact Language Models via Pruning and Knowledge Distillation* (Minitron, Jul 2024).
45. 2408.11796: *LLM Pruning and Distillation in Practice: The Minitron Approach* (Aug 2024). Table 1.
46. 2310.06694: *Sheared LLaMA* (Oct 2023).
47. 2606.14150: *Small LLMs: Pruning vs. Training from Scratch* (2026-06-12). Table 2.
48. 2601.08584: *Ministral 3* (2026-01-13). Table 2.
49. 2504.11409: *Efficient Hybrid Language Model Compression through Group-Aware SSM Pruning* (Minitron-SSM, Apr 2025).
50. 2305.11627: *LLM-Pruner* (May 2023), and 2406.10260: *Flextron* (Jun 2024). Fetched, not analysed.

**Test-time compute and retrieval**
51. 2408.03314: Snell et al., *Scaling LLM Test-Time Compute Optimally* (Aug 2024). Abstract only.
52. 2502.06703: *Can 1B LLM Surpass 405B LLM? Rethinking Compute-Optimal Test-Time Scaling* (Feb 2025). Tables 3–4.
53. 2208.03299: *Atlas* (Aug 2022). Abstract only.
54. 2407.12854: *MassiveDS: Scaling Retrieval-Based LMs with a Trillion-Token Datastore* (Jul 2024). Abstract only.

**Found, not read (left for follow-up):** 2611.19913 (on-device vocabulary trimming), 2609.40316 (looped-MoE scaling laws), 2603.08082 (tiny recursive models), 2510.04871 (TRM), 2510.00355 (HRM critique), 2609.15126, 2602.00800, 2605.20948, 2610.21810 (Engram at 2 bits), 2603.16867 (efficient reasoning on edge).

**Internal research files [P]** (each carries its own source labels): `research/base-models.md` (architecture table, licences, GGUF sizes, fact-check), `research/models2026/selection.md` (finalists F1–F8, KV per token, AA index), `research/rust-inference.md` §6 (laptop bandwidth and KV formula).

**Our derivation scripts [D]**, run with `nice -n 19 python3 -I` and outputs saved:
- `work-architecture-capacity/scripts/derive.py` → `derive-output.txt` (capacity, implied bandwidth, rooflines, memory fit, embedding share, MoE heuristic, loop cost).
- `work-architecture-capacity/scripts/cost.py` → `cost-output.txt` (training-cost tiers).
- `work-architecture-capacity/scripts/cot.py` → `cot-output.txt` (reasoning-trace wall-clock).

---

## Fact-check

**Checked 2026-12-15 by an independent reviewer.** I tried to refute 29 claims (25 load-bearing, 4 supporting checks) against their primary sources: arXiv HTML full text (tables read in the text, not from figures), the gpt-oss model card, Hugging Face `config.json` files and the LFM3-1.7B model card. I re-ran all arithmetic in `work-architecture-capacity/fc-scripts/recheck.py`; the output is in `fc-recheck-output.txt` and is reproduced in FC-8.

**Labels.**
- **[A]** The authors report it, and I found it in the primary source.
- **[V]** Vendor-run: the model's maker ran the evaluation.
- **[R]** Independently reproduced by a third party.
- **[D]** Our derivation, re-run here.
- **[U]** Not verified.

None of the benchmark numbers below is [R]. Every one is a single-source authors' or vendor claim.

### FC-1 Verdict summary

| Verdict | Count | Meaning |
|---|---|---|
| Confirmed | 14 | The number and setting match the primary source (5 of them with a nuance noted). |
| Corrected | 12 | The number is right but the setting, attribution or conclusion needs changing, or the claim is partly wrong. |
| Refuted | 1 | The claim is contradicted by the primary source. |
| Unverifiable | 2 | No primary source checked, or no head-to-head measurement exists. |

**Changes that alter the plan:**
- **LoopRes is a cheap SFT-stage method.** It uses 3.1B tokens and costs about 50–75 H100-hours, not 60B tokens and 0.8–1.1k H100-hours. The authors report that a looped 4B beats an SFT 8B at equal decode compute. That makes the loop retrofit a cheap GPU-tier experiment rather than an expensive bet, though the evidence is still disputed.
- **The pruning-versus-scratch evidence (2606.14150) contains no distillation.**
- **"Minutes of CPU prefill" applies only to the slowest machine in the brief.** A 2024 HX 370 laptop prefills a 4k prompt in about 2.7 s.
- **Harness spread is as large as the gaps the plan cites.** The same checkpoint scores 32.0 vs 47.0 on AIME24, and 40.5 vs 54.10 on MATH, depending on who ran it.
- **"Calibration is not size-bound" over-reads a vendor-run abstention metric.**

### FC-2 Verdict table

| # | Claim (doc §) | Verdict | What the primary source says (setting) | Source |
|---|---|---|---|---|
| 1 | Capacity is about 2 bit/param at 1000 exposures and about 1 bit at 100. Int8 is lossless; int4 GPTQ gives 0.7 bit/param. A 32-expert MoE loses ≤1.3× capacity. A 7B model holds about 14B bits (§2.1, §0.1). | **Confirmed** [A] | Result 8, verbatim: "quantizing to int4 reduces capacity to 0.7bit/param". MoE (top-1, 8.8% of parameters active) loses 1.3× at 1000 exposures and 1.5× at 100. "A 7B language model can store 14B bits." Synthetic bioS data; GPT-2-style models from about 1M to 0.5B parameters. | 2404.05405 v1 (Apr 2024), Results 1–9 |
| 2 | "[U] whether the paper's parameter counts include embeddings"; "embedding params may hold less knowledge, per Physics 3.3" (§2.1, §3.2). | **Corrected** | Model sizes are computed "after excluding all unused tokens in the embedding layer". Embedding rows for used tokens are counted (bioS uses only 3,275 tokens), so the embedding share in the paper's models is tiny. Applying 2 bit/param to a 248k-vocab model whose embeddings are 27% of its parameters is an untested extrapolation. The paper does **not** say embeddings hold less knowledge: that is our inference [D]. | 2404.05405 §"Model sizes" |
| 3 | "2B holds 0.25–0.5 GB of facts vs 2–5 GB for a 20B; ratio 10× (dense) / ≈8× (gpt-oss)" (§0.1, §2.1). | **Corrected** [D] | The arithmetic is right for total parameters. Counting non-embedding parameters only, the ratio is Qwen3.5-2B (1.37B) vs gpt-oss-20b (19.75B ÷ 1.3) = **11.1×**, and **14.1×** vs a 20B dense model. So the plan's 8–10× understates the gap. The GB figures are also ideal-data ceilings. Result 10 says a 1:7 useful-to-junk mix cuts capacity **20×** at 100 exposures (3×/1.5×/1.3× at 300/600/1000). Result 12: prepending a domain token recovers this to 2×. | 2404.05405 Results 10–12; FC-8 §1 |
| 4 | Looping does not raise the knowledge cap (§0.1, §3.3). | **Confirmed** [A] | Ouro §6: "approximately 2 bits per parameter" for both looped and non-looped models. Saunshi Table 3, closed-book QA: 24-layer baseline 11.2, 12⊗2 9.3, 12⊗1 8.2. Looping raised closed-book QA at equal parameters (8.2 → 9.3) but did not reach the parameter-matched baseline. Deep-and-thin was not tested for capacity. | 2510.25741 v5 §6; 2502.17416 Table 3 |
| 5 | gpt-oss-20b SimpleQA accuracy 0.067 / hallucination 0.914; PersonQA 0.155 / 0.532 (§0.3, §2.4). | **Confirmed** [V] | As stated, run by OpenAI without browsing. | 2508.10925 (Aug 2025), hallucination table |
| 6 | gpt-oss-20b: 20.91B total / 3.61B active, Embed+Unembed 1.16B, MXFP4 at 4.25 bits, 12.8 GiB, "within 16GB" (§4.1, §8). | **Confirmed** [V] | Correct. Nuance: MXFP4 is applied during post-training, so gpt-oss is evaluated at its shipped precision (QAT-like). Any small model compared with it should be evaluated at its shipped quantisation too. | 2508.10925 Table 1, §2 |
| 7 | gpt-oss-20b (low/medium/high, no tools): AIME24 42.1/80.0/92.1, AIME25 37.1/72.1/91.7, GPQA 56.8/66.0/71.5, MMLU 80.4/84.0/85.3, SWE-bench Verified 37.4/53.2/60.7 (§6, §10). | **Confirmed** [V] | Table 3 matches. The card also says the 20b uses over 20k CoT tokens per AIME problem on average at high effort. | 2508.10925 Table 3 |
| 8 | Qwen3-1.7B AIME24 47.0 / AIME25 37.0; OR-Nemotron-1.5B 49.7; MobileLLM-R1-950M 15.5 "[2509.24945 Table 7]". "A 1.7B roughly matches gpt-oss-20b at low effort" (§2.4, §6, §10). | **Corrected** | The numbers are in **Table 9** of v3, not Table 7. The **same model scores 32.0 on AIME24 in Ouro's Table 9**, a 15-point spread (4.5 of 30 problems). Under Ouro's harness, Qwen3-1.7B is *below* gpt-oss-20b at low effort (42.1). The "roughly matches" claim depends on which harness is chosen. | 2509.24945 v3 Table 9; 2510.25741 Table 9 |
| 9 | Densing law: A≈0.0073, density doubles in about 3.3 months, "Efficient Compression ≠ Density Improvement" (§2.2). | **Confirmed** [A] | R² = 0.912. ln2/A = 95 days gives 2^(365/95) = 14.3× per year; the doc's 12.4× uses 3.3 months. Both are within fit uncertainty. The authors acknowledge benchmark contamination. | 2412.04315 v2 |
| 10 | MobileLLM: "Deep-and-thin beats wide-and-shallow by +2.7 / +4.3 points" at 125M/350M (§3.1, §9 rank 6). | **Corrected** | +2.7% / +4.3% is the *whole MobileLLM recipe* vs the previous SOTA (§1). The Table 10 text gives depth alone as **+0.9% / +1.1%**. Embedding sharing saves about 10% of parameters for −0.2 / −0.6 points. | 2402.14905 v2 §1, App. Table 10 text |
| 11 | Falcon-H1-1.5B-Deep "matched 3B–7B"; deep models are 25–30% slower (§3.1). | **Confirmed with nuance** [A] | Quotes match: W1536L87 vs W2560L30; training throughput −25–30% with "inference slowed by a comparable margin"; 1.55B parameters, 66 layers, d=1280, 65,536 vocabulary, 3T tokens. The 7B–10B references are 2024 models (Qwen2.5-7B, Falcon3-7B/10B) in the authors' own harness. Qwen3-1.7B beats it on HumanEval and GSM8k. | 2507.22448 v1 |
| 12 | Closing the Loop: a looped 1.4B beats its parameter-matched twin (+14 GSM8K, +10 MATH, +22 DROP), but "at equal inference compute the larger dense model is ahead or level on every benchmark"; knowledge gap 2–9 points (§3.3). | **Corrected** [A] | The quote and gains match. The knowledge gap is **"1 to 9 points"**. The model trains with 3 recurrent steps and evaluates after 2, and the dense model is 1.4× cheaper to train. A retrofit to a pretrained model (60B curated tokens) adds +4.3 GSM8K, +3.8 MMLU-Pro and +2.2 MATH, but still trails Qwen3-4B-Base by a lot: GSM8K 70.96 vs 82.87, MMLU-Pro 34.52 vs 49.52, DROP 29.17 vs 47.91. The paper cites concurrent work (You 2026; Wang 2026b; Sukthanker & Cameron 2026) that mostly finds looped behind dense at matched compute [U: not read]. | 2610.00673 v2 (2026-09-30; v2 2026-11-23) |
| 13 | LoopRes Table 1 (Qwen3-1.7B-Base, 2× compute): average 43.2 → 55.8; MATH500 73.4 → 84.0; AIME25 14.6 → 27.9; HE+ 57.3 → 71.8; Ouro-style 42.9; Huginn 49.0 (§3.3). | **Confirmed with nuance** [A] | Numbers match (+29.1%). Settings: thinking mode up to 32,768 tokens, with about **15.3k–18.0k mean output tokens per question** (Table 4). C.3/Table 15: SFT trained for 24,000 steps, matching LoopRes's training compute, reaches **49.5**, so about **50%** of the gain is extra training compute. Qwen3.5-2B-Base: 52.1 → 64.1. | 2611.31094 v3 (2026-12-03) Tables 1, 4, 15 |
| 14 | "The best published retrofit recipes (LoopRes, Closing the Loop) cost about 60B tokens, roughly 760–1,150 H100-hours for 1.7B ×2" (§3.3, §5.4, §7.1). | **Refuted** [D] | LoopRes is an **SFT-stage** method: "572K samples and 3.1B tokens", 12,000 steps × 16 × 16,384, of Qwen3-8B-distilled math/code. Re-run: 6 × 2.03B × 2 × 3.15B = 7.7e19 FLOPs ≈ **48–72 H100-h**, plus the 16k-context attention overhead. Closing the Loop *is* 60B tokens, but trains 3 recurrent steps: 2.2e21 FLOPs ≈ **1.4–2.1k H100-h**. | 2611.31094 §A.4; 2610.00673; FC-8 §4 |
| 15 | "[U] no same-compute comparison against a larger dense SFT model"; §9: "likely ≤ a 4B dense at equal FLOPs" (§3.3, §9 rank 8). | **Corrected; disputed** [A] | LoopRes Table 6 at 2× compute, averaging AIME25/AIME26/OlympiadBench/IMO-AnswerBench/LCB v6: **Qwen3-4B + LoopRes 45.8 vs Qwen3-8B SFT 42.9**. Authors: "LoopRes on the 4B backbone even surpasses SFT on the 8B one". But Qwen3-8B + LoopRes scores 51.5, and Closing the Loop (from-scratch pretraining) finds the opposite. Neither result is reproduced. On a CPU, a ×2 loop reads the weights twice per token, so it saves memory but not decode latency. | 2611.31094 Table 6, §C.4 |
| 16 | Looped tool calling: API-Bank Call 75.1 for Ouro-1.4B SFT vs 79.4 for released Qwen3-1.7B; "the tables are images, so we have no numbers" (§3.3). | **Corrected** [A] | v2: Call **74.2 ± 0.8**. The BFCL tables are text in v2. Table 1, BFCL v3 AST overall: Ouro-1.4B SFT 78.7 and Ouro-2.6B SFT 86.2, against **Qwen3-1.7B under the same SFT 41.0** (Parallel 2.4: the recipe breaks Qwen). Released instruct models: Qwen3-1.7B 87.9, Qwen3-4B 90.9, Qwen3-8B 93.6. The looped models beat a broken fine-tune, not the released same-size model. | 2608.18171 v2 Table 1 |
| 17 | Hybrid attention: "up to +2.9%" in a controlled study (§3.5, §9 rank 3). | **Confirmed** [A] | "Up to 2.9% in few-shot accuracy" at up to 3B scale. Recommended attention ratio: about 1:1 for quality, about 1:5 for efficiency. | 2510.04800 v3 |
| 18 | LFM2-8B-A1B vs Qwen3-4B: decode 74.9 vs 31.0 t/s (2.4×); MMLU-Pro 37.42 vs 52.31; MATH500 74.2 vs 85.6; IFEval 77.58 vs 85.62; GSM8K 84.38 vs 68.46 (§0.5, §4.1). | **Confirmed** [V] | Table 3: HX 370, llama.cpp Q4_0, 1K context. Table 7: Liquid's internal harness. MoE prefill is 0.65× Qwen3-1.7B's rate (1,320 vs 2,019 t/s). Granite-4.0-H-Tiny is 7B total / 1B active (this resolves the [U]). LFM2 notes that its MoE CPU kernels have headroom. | 2511.23404 v1 Tables 3, 7 |
| 19 | Qwen3-30B-A3B-Base ≈ Qwen3-14B-Base (MMLU 81.38 vs 81.05, MMLU-Pro 61.49 vs 61.03, GPQA 43.94 vs 39.90, MATH 59.04 vs 62.02, EvalPlus 71.45 vs 72.23) (§4.1). | **Confirmed** [V] | Same harness, base models. Tables 7–8 also confirm 4B-Base MMLU-Pro 50.58 / MATH 54.10 and 1.7B-Base 36.76 / 43.50 / MMLU 62.63. | 2505.09388 v1 Tables 5, 7, 8 |
| 20 | CPU prefill makes 4k prompts take 46–91 s and 32k prompts take 6–12 min "on the CPU tier"; "avoids 1–12 min CPU prefills" (§4.4, §9 rank 1). | **Corrected** [D] | The 45–90 t/s rate is the brief's *worst-case* old 4-core machine (0.18–0.36 TOPS). LFM2 Table 3 measures Qwen3-1.7B Q4_0 on a 2024 HX 370 at **2,019 t/s (1K) and 1,491 t/s (4K)**, about 8.2 TOPS, which is **23–46× faster**. A 4k prompt takes **2.7 s**, and decode runs at 60.8 t/s. The CPU tier spans more than an order of magnitude. Retrieval-first is still right; the "minutes" framing holds only for the slowest machines. | 2511.23404 Table 3; FC-8 §6 |
| 21 | "Pruning plus distillation beats scratch… with unlimited tokens coarse structured pruning is matched [2606.14150 Table 2]" (§0.6, §5.2 bullet 1). | **Corrected** [A] | Table 2 numbers and the authors' wording ("coarser structured pruning is matched") match. However, **the paper retrains with plain LM loss and no knowledge distillation** (listed as a limitation). The parent is the authors' own 200B-token Llama-3.1-8B-architecture model, not a production 15–36T-token model. The pruned-initialisation advantage "vanishes near 81% sparsity". It is evidence about initialisation, not distillation. | 2606.14150 v3 (2026-06-12) Table 2, Finding 1, Limitations |
| 22 | Ministral 3 3B vs Qwen3-4B-Base: MMLU-Redux 73.5 vs 75.9, TriviaQA 59.2 vs 53.0, MATH 60.1 vs 40.5, AGIEval 51.1 vs 57.0 (§5.1). | **Confirmed with nuance** [V] | Table 2 matches (Mistral's internal harness). The "3B" is about 3.4B LM parameters (26 layers, d=3072, 131k tied vocabulary) plus a 0.41B ViT. Qwen's *own* report gives Qwen3-4B-Base **MATH 54.10**, a 13.6-point harness spread on the same checkpoint, so the MATH "win" is harness-dependent. Gemma 3 4B TriviaQA 64.0 vs Qwen3-4B 53.0 shows that same-size knowledge varies by more than 10 points with data. | 2601.08584 v1 Table 2; 2505.09388 Table 7 |
| 23 | Training-cost tiers: prune 4B → 2.5B with 50B / 100B distillation tokens = 718 / 1,436 H100-h at 45% MFU; 9B teacher at 100B = 2,060 (§5.4). | **Confirmed** [D] | Re-run gives identical figures. The loop-retrofit row is wrong (#14). | FC-8 §11 |
| 24 | Q4 collapse: Qwen3.5-2B Tau2 61.48 → 35.85, RelyToolBench 23.64 → 11.28; "QAT/Q5–Q6 recovers 5–25 points" (§2.4, §9 rank 2). | **Corrected** | The figures match the [P] table (NVIDIA NeMo Gym, as carried in base-models.md §6.1; the NVIDIA original was not re-opened [U]). The same table shows Q4 *raising* Qwen3.5-2B IFBench 41.75 → 46.04 and When2Call 39.21 → 40.25. Qwen3.5-4B BFCL is flat (70.95 → 70.56) while Tau2 falls 75.06 → 61.74. So the loss is benchmark- and model-specific, run-to-run noise is several points, and "5–25 points" generalises mainly from one model. Measure before paying for QAT. | base-models.md §6.1 [P] |
| 25 | AA-Omniscience non-hallucination MiniCPM5-2B 84.44 vs Qwen3.5-4B 13.64, so "calibration is post-training-bound, not size-bound" (§2.4, §10.2). | **Corrected** [V] | The numbers match the LFM3-1.7B card (run by Liquid AI; vLLM BF16, T=0.6). In the same table, **accuracy** is 9.13 (MiniCPM5-2B) vs **15.67** (Qwen3.5-4B), so the 4B knows 1.7× more. The Index is −5.00 vs −57.17. Non-hallucination measures willingness to abstain, not calibration. The data supports "abstention is trainable" but not "size does not matter". | LFM3-1.7B model card (vendor table) |
| 26 | MiniCPM5-2B "(V=130,560, d=2048 assumed [U]) 0.267B ≈ 13% of ~2.0B" (§3.2). | **Corrected** [D] | `config.json` confirms d=2048, 42 layers, 16 Q / 2 KV heads × 128, FFN 6144 and **`tie_word_embeddings: false`**. Embeddings are therefore **0.535B**, the total is **≈2.52B**, and the embedding share is **21%**. KV is 42 KiB/token (confirmed). It is a 2.5B model, so comparisons with 1.7–2.0B peers are not size-matched. | HF `openbmb/MiniCPM5-2B` config.json (fetched 2026-12-15) |
| 27 | Qwen3.5-2B embeddings 0.509B = 27.1% of 1.88B; KV 0.38 GiB at 32k (§3.2, §4.3). | **Confirmed** [D] | `config.json`: vocabulary 248,320, d=2048, tied, 24 layers with 6 full-attention layers (interval 4), 2 KV heads × 256. That is 12 KiB/token, and × 32,768 = 0.375 GiB. | HF `Qwen/Qwen3.5-2B` config.json |
| 28 | "A 1–2B can plausibly beat gpt-oss-20b on in-app structured tasks" (§0.7, §8, §10). | **Unverifiable** | This is a target, and the doc correctly labels it so. No cited source measures gpt-oss-20b and a 1–2B model on the same tool or structured harness. Supporting evidence for in-domain fine-tunes exists but was not cited (FC-6, items M5–M6). | — |
| 29 | "BFCL v4 at 2B ranges 43.6–66.6 [P]"; "MiniCPM5-15B-A2.5B τ³-Banking 27.6 vs Qwen3.5-9B 7.2 [P, vendor]" (§10.1). | **Unverifiable** | Not re-checked against primaries. On the LFM3 card, the τ³ column shows Qwen3.5-9B at **67.11**, so "7.2" must be one sub-domain; cite it precisely. The BFCL V4 column (vendor-run) reads 71.39 / 55.89 / 62.65 / 48.25 / 55.12 / 62.83 for LFM3-1.7B / LFM2.5-2.6B / MiniCPM5-2B / Gemma4-E4B / Qwen3.5-4B / Qwen3.5-9B. | LFM3-1.7B card [V] |

(Rows 23, 27, 28 and 29 are supporting checks; the other 25 rows are the load-bearing claims.)

### FC-3 Corrections that change the plan

1. **The loop retrofit is a cheap experiment, not a 1k-GPU-hour bet (#14, #15).** LoopRes needs about 3.1B SFT tokens, which is roughly 50–75 H100-hours on a 1.7–2B backbone. The authors report that a looped 4B beats an SFT 8B at equal decode compute, which contradicts Closing the Loop. Neither result is reproduced, and about half of the LoopRes gain is extra training compute (#13).
   - **What follows:** run it as a gated GPU-tier experiment.
   - **The gate:** a looped Qwen3.5-2B must beat stock Qwen3.5-4B after identical SFT/RL, at equal decode compute, on our own suite.
   - **Context:** the LoopRes gains are measured with up to 32k-token thinking traces. That regime does not exist on CPU, and it may not transfer to short structured answers.
2. **Relabel the pruning evidence (#21).** "Pruned init beats scratch at an equal token budget" is from 2606.14150. "Distillation on top adds more" is from Minitron (2408.11796), Ministral 3 and LFM2. These are different claims with different evidence.
3. **Scope the CPU claims by machine (#20).** Replace "the CPU tier" with at least two rows: the old 4-core machine (about 45–90 t/s prefill, 12–18 t/s decode) and a 2024+ laptop (about 1.5–2k t/s prefill and about 60 t/s decode at 1.7B Q4_0, from LFM2 Table 3). Then re-derive §6's wall-clock table. A 2,000-token trace is 113–167 s on the old machine but about 33 s on an HX 370 (FC-8 §12).
4. **Lock the harness before quoting any gap (#8, #22, #24).** The same checkpoint moves 13–15 points between harnesses. The comparisons in §6 and §10 should use only numbers produced in one harness, ideally ours.
5. **The knowledge gap is wider than stated (#3).** Excluding embeddings it is about 11–14×, not 8–10×. The absolute GB figures are synthetic-data ceilings.

### FC-4 Overclaims found

1. §0.6 and §5.2 present "pruning **plus distillation** beats scratch" as shown by 2606.14150, which uses no distillation.
2. §3.3, §5.4 and §7.1 put LoopRes at "about 60B tokens, 760–1,150 H100-h". LoopRes is a 3.1B-token SFT method. Closing the Loop (60B tokens, 3 steps) actually costs *more* than stated (1.4–2.1k).
3. §9 rank 8 says "likely ≤ a 4B dense at equal FLOPs", stated as the expectation without the opposite result in LoopRes Table 6. The evidence is disputed, not settled.
4. §2.4 and §10.2 say "calibration is post-training-bound, not size-bound", based on a vendor-run abstention rate. The same table shows the bigger model answers 1.7× more correctly.
5. §10.1 argues "same-size models differ hugely on tool benchmarks ⇒ size is not the binding factor". It does not follow for the 20B claim, because no 20B is measured on that harness.
6. §9 rank 2 says "recovers 5–25 points at Q4". This generalises from mostly one model and one benchmark family, and the same table shows Q4 gains of up to +4.3 points elsewhere.
7. §4.4 and §9 rank 1 attribute "1–12 min CPU prefills" to the whole CPU tier. It applies to the slowest machine only.
8. §3.1 and §9 rank 6 attribute MobileLLM's +2.7 / +4.3 to depth. That is the whole recipe; depth alone gives +0.9 / +1.1.
9. §6 and §10 say "a 1.7B roughly matches gpt-oss-20b at low effort on AIME24". That holds under one harness (47.0) but not another (32.0).
10. §3.2 and §7.1 treat MiniCPM5-2B as a ~2.0B, 13%-embedding peer. It is about 2.52B with untied embeddings at 21%.
11. §5.1 presents Ministral 3's "MATH 60.1 vs 40.5" as a distillation win. Qwen's own harness gives that baseline 54.10.
12. §3.1 says Falcon-H1-1.5B-Deep "rivals 7B–10B". The references are 2024 models in the authors' harness.
13. §3.3 says the looped tool-calling tables were "images, so no numbers". They are text in v2, and they show Ouro losing to the *released* Qwen3-1.7B Instruct (78.7 vs 87.9 BFCL AST).

### FC-5 "Beats 20B" audit

- **The doc never claims a 1–2B model beats a 20B on general intelligence.** §8 and §10 explicitly forbid that headline, and the in-app claim is labelled "a target, not a result". This is the correct framing, and I found no "beats 20B" overclaim in the text.
- **The weak points:**
  1. The evidence offered *for* the in-app claim is vendor-run, same-size comparisons, not anything measured against a 20B (#25, #28, #29; overclaims 4–5).
  2. The AIME comparison mixes harnesses (#8).
  3. The arguments for the GPU-tier research bets (looping, MoE) cite authors-only results that conflict with each other (#15).
- Keep the §8 definition, and add: "numbers from different harnesses are never placed in the same row".

### FC-6 What the research missed

**Major**
- **M1. Harness variance as a first-order risk.** Qwen3-1.7B scores AIME24 32.0 vs 47.0 in two papers, and Qwen3-4B-Base scores MATH 40.5 vs 54.10. Most cited model numbers are vendor-run. The plan needs its own frozen harness before any comparison. Sources: 2510.25741 Table 9; 2509.24945 Table 9; 2601.08584 Table 2; 2505.09388 Table 7.
- **M2. The junk-data capacity penalty and its fix.** A 1:7 useful-to-junk mix costs 20× capacity at 100 exposures, and prepending a domain token recovers it to 2× (Physics 3.3 Results 10–12). This bears directly on any continued-pretraining or distillation data mix, and it was omitted from §2.1.
- **M3. Counter-evidence on looping, in both directions.** LoopRes Table 6 (looped 4B > SFT 8B) and C.3 (half the gain is training compute) were not extracted. Neither were the concurrent looped-vs-dense studies cited by Closing the Loop (You 2026; Wang 2026b; Sukthanker & Cameron 2026 [U: not read]).
- **M4. MatFormer and Per-Layer Embeddings (Gemma 3n / Gemma 4 E-series).** MatFormer (2310.07707, Oct 2023) trains nested FFNs so "hundreds of accurate smaller models" can be extracted from one set of weights. That is exactly the two-tier, one-family design in §7. Per-layer embeddings move a large parameter share out of the per-token compute path. Gemma4-E4B already appears in the LFM3 card's comparison table. It is absent from the doc. [U]: its quality at 2B-effective, its licence, and llama.cpp support were not checked.
- **M5. Direct evidence that narrow fine-tunes beat much larger general models.** LoRA Land (2405.00732, Apr 2024): "4-bit LoRA fine-tuned models outperform base models by 34 points and GPT-4 by 10 points on average" across 31 narrow tasks [A]. APIGen-MT / xLAM-2 (2504.03601, Apr 2025): its 1B–70B models outperform GPT-4o and Claude 3.5 on τ-bench and BFCL, "with the smaller models surpassing their larger counterparts" in multi-turn use [A]. These are the strongest published support for the in-app "beats 20B" thesis, and both were missing.

**Minor**
- **m1. A second capacity estimate.** Morris et al., "How much do language models memorize?" (2505.24832, May 2025) measures about **3.6 bits/param** for GPT-style models (500K–1.5B) on random data [A]. The 2 bit/param figure is not a universal constant. The 10× ratio argument is unaffected, because both estimates are linear in parameters.
- **m2.** Scaling Laws for Fact Memorization (2406.15720, Jun 2024): fact capacity is linear in model size, and memorising Wikidata would need about 1000B non-embedding parameters for 100 epochs [A]. This reinforces retrieval-first.
- **m3.** Draft-free speculative decoding (prompt-lookup / n-gram drafting) for rewrite and edit tasks, where outputs copy the input. Plain speculative decoding (2211.17192) keeps outputs exact. CPU speed-ups are [U].
- **m4.** KV-cache quantisation (q8_0 / q4 KV in llama.cpp) is used in only one row of §4.3. It changes which context lengths fit 6 GB.
- **m5.** CPU kernel maturity for Gated DeltaNet in llama.cpp. The hybrid's speed advantage on CPU is assumed, not measured. Open question 2 covers it, but the §7 recommendation does not say it is conditional on it.

### FC-7 Corrected ranked technique ledger (replaces §9 ranking; gains are for 1–2B on in-domain tasks unless stated)

| Rank | Technique | Corrected expected gain | Evidence grade | Cost | Change vs §9 |
|---|---|---|---|---|---|
| 0 | **Frozen in-house harness** (same prompts, quantisation and hardware for every model, including the 20B reference) | Prerequisite. Removes 10–15-point harness artefacts (M1). | Strong (FC-2 #8, #22) | Engineering only | **new** |
| 1 | Retrieval-first design plus trained abstention | Closes the user-data gap, which no size memorises. The closed-book gap is 11–14× capacity. | Strong | Engineering | unchanged; prefill framing scoped to slow machines |
| 2 | Right size per tier (4B on 6 GB GPU, 2B on CPU) | +10–14 points: Qwen3 base 4B vs 1.7B, MMLU-Pro +13.82, MATH +10.60, GSM8K +12.35, same harness | Strong | Two sizes, one pipeline | ↑ from 4 |
| 3 | Hybrid backbone with ¼–⅓ attention (choose the base) | 3–4× smaller KV. Quality "up to +2.9%" (one controlled study, ≤3B). CPU speed [U] until measured. | Moderate–strong | Choice of base | ↓ from 3, CPU-kernel caveat |
| 4 | Same-tokenizer logit distillation from a 9B teacher | +2–6 points over SFT [D]. Capacity-gap caveat (2502.08606). | Moderate | 0.3–3k H100-h | unchanged |
| 5 | Measure quantisation loss on our suite; then QAT/QAD **or** ship Q5/Q6 where it is lost | 0 to about 25 points, *benchmark- and model-specific*; noise of several points | Moderate (one model carries most of the evidence) | Q6 is free (+0.4 GB); QAT is 1–5% of pretraining | ↓ from 2 |
| 6 | LoopRes-style SFT-stage loop retrofit, **GPU tier only** | Authors: +12.6 average at 1.7B, about half of it from training compute; 4B-loop 45.8 > 8B-SFT 42.9. Disputed by Closing the Loop. | Weak–moderate (authors only, long-CoT regime) | **≈50–75 H100-h** per run | ↑ from 8; cost corrected |
| 7 | Minitron-style width prune 4B → ~2.5B plus distillation | +1–4 points over a stock 2B [D]. Evidence: Minitron/Ministral (with KD), 2606.14150 (initialisation only, no KD). | Moderate | 0.7–2.2k H100-h | evidence relabelled |
| 8 | Small-active MoE (about 8B-A1B), for 16 GB CPU machines only | 2.4× decode; −11 to −15 points on reasoning vs a 4B dense | Moderate | Second model, ≈5 GB | unchanged |
| 9 | MatFormer / per-layer-embedding families as an inline-tier base | Elastic sub-models from one set of weights; [U] quality | Weak (not evaluated) | Choice of base | **new (watch / evaluate)** |
| 10 | Moderate depth, tied embeddings, small vocabulary (inline) | **+0.9 / +1.1** from depth at 125M/350M; embedding sharing −10% parameters for −0.2 / −0.6 | Moderate (≤350M only) | Only if training | ↓ gain corrected |
| 11 | Memory layers / Engram | Unknown at 1–2B | Weak | Pretraining | unchanged (watch) |
| 12 | Extreme depth (60–90 layers) | Quality up vs 2024 references; inference −25–30% | Weak–moderate | Pretraining | unchanged (not on CPU) |
| 13 | Latent CoT | ≤0 at our scale | Weak / contested | Research | unchanged (avoid) |

### FC-8 Arithmetic (run with `nice -n 19 python3 -I fc-scripts/recheck.py`)

Inputs are cited in FC-2. Output, verbatim:

```
== 1. Knowledge-capacity ratio, with and without embedding parameters
  Qwen3.5-2B embedding 0.509B, non-embedding 1.37B
  total/total, MoE/1.3                 ratio =   8.6x
  non-emb/non-emb, MoE/1.3             ratio =  11.1x
  non-emb vs 20B dense (~0.6B emb)     ratio =  14.1x
  2 bit/param x 1.37B non-emb = 0.34 GB (upper bound, ideal data)
  Physics 3.3 Result 10 (7/8 junk, 100 exposures: 20x loss): 2B -> 12.5 MB

== 2. MiniCPM5-2B parameter count from config.json (Llama arch, 42 layers, d=2048, 16 q / 2 kv heads x 128, ffn 6144, untied V=130,560)
  blocks 1.982B + untied emb 0.535B = 2.517B; emb share 21.2% (doc: 13.4% assuming tied)
  KV/token = 42.0 KiB (fp16)

== 3. Qwen3.5 KV per token from config.json (fp16)
  Qwen3.5-2B: 6 attn layers x 2 x 2 kv x 256 x 2 B = 12 KiB/token
  Qwen3.5-4B: 8 attn layers x 2 x 4 kv x 256 x 2 B = 32 KiB/token

== 4. LoopRes vs Closing-the-Loop retrofit cost (H100 dense BF16 989 TFLOPS)
  LoopRes tokens = 3.15B ; FLOPs 7.66e+19 ; H100-h @45% 48, @30% 72 (excl. 16k-context attention overhead)
  Closing-the-Loop 60B tok, 3 steps: FLOPs 2.19e+21 ; H100-h @45% 1368, @30% 2053
  Closing-the-Loop 60B tok, 2 steps: H100-h @45% 912, @30% 1368
  doc used 6 x 1.7B x 2 x 60B: H100-h @45% 764, @30% 1146

== 5. LoopRes / Table 1 arithmetic
  (55.8-43.2)/43.2 = 29.2%  (paper prints 29.1%) ; (42.9-43.2)/43.2 = -0.7% (paper -0.8%)
  SFT at 2x data 49.5 -> share of LoopRes gain explained by extra training compute: 50%
  LoopRes output tokens/question 15,302 at 2x compute on a 2B Q4 old CPU (17.7/2 t/s): 29 min; at 12/2 t/s: 43 min

== 6. Prefill: brief's old 4-core CPU vs LFM2 Table 3 HX 370 (llama.cpp Q4_0)
  HX370 Qwen3-1.7B prefill 2,019 t/s => 8.2 TOPS sustained vs brief's 0.18-0.36 TOPS => 23-46x
  4k prompt on HX370 (4K rate 1,491 t/s): 2.7 s ; on brief's old CPU: 46-91 s
  decode HX370 Qwen3-1.7B 60.8 t/s vs old-laptop roofline 17.7 => 3.4x

== 7. Harness spread for Qwen3-1.7B AIME24 (thinking)
  Ouro Table 9           32.0
  MobileLLM-R1 Table 9   47.0
  spread = 15.0 points = 4.5 of 30 problems

== 8. Densing law
  ln2/0.0073 = 95 days ; 2^(365/95) = 14.3x/yr ; 2^(12/3.3) = 12.4x/yr

== 9. Qwen3 base 4B vs 1.7B (Tables 7-8)
  MMLU-Pro 13.82 ; MATH 10.60 ; GSM8K 12.35 ; MMLU 10.36

== 10. AA-Omniscience on the LFM3 card (vendor-run, vLLM BF16)
  accuracy: {'LFM3-1.7B': 7.07, 'MiniCPM5-2B': 9.13, 'Qwen3.5-4B': 15.67, 'Qwen3.5-9B': 13.17} ; Qwen3.5-4B / MiniCPM5-2B accuracy = 1.72x

== 11. Re-run of the doc's distillation cost tiers (6*N_s*T + 2*N_t*T)
  4B->2.5B, 50B tok      1.15e+21 FLOPs ; @45% 718 h ; @30% 1,077 h
  4B->2.5B, 100B tok     2.30e+21 FLOPs ; @45% 1,436 h ; @30% 2,153 h
  9B teacher, 100B tok   3.30e+21 FLOPs ; @45% 2,060 h ; @30% 3,090 h

== 12. 2,000-token reasoning trace, decode only
  old 4-core CPU 12 t/s                         167 s
  old 4-core CPU 17.7 t/s                       113 s
  HX 370 Qwen3-1.7B 60.8 t/s (LFM2 Table 3)      33 s

== 13. LFM2 Table 3 ratios
  decode 74.9/31.0 = 2.42x ; MoE prefill vs Qwen3-1.7B 1320/2019 = 0.65x ; vs Qwen3-4B 1320/861 = 1.53x
```

Notes on the arithmetic:
- H100 dense BF16 peak is 989 TFLOPS. MFU of 30–45% is an assumption [U].
- LoopRes FLOPs use 2× per-token compute (the paper's setting) and exclude long-context attention.
- Closing the Loop is costed at 3 recurrent steps, because that is how it trains. The 2-step line is shown for comparison.
- The HX 370 TOPS figure is 2 × 2.03B × measured tokens/s, so it is a sustained effective rate, not a hardware peak.

### FC-9 Sources checked (all fetched 2026-12-15)

**Full text read (arXiv HTML; tables read as text):**
- 2404.05405 v1: Allen-Zhu & Li, *Physics of Language Models 3.3* (Apr 2024).
- 2502.17416 v1: Saunshi et al., looped transformers (Feb 2025), Table 3.
- 2510.25741 v5: Ouro (Oct 2025), §6, Tables 9 and 14.
- 2610.00673 v2: *Closing the Loop* (2026-09-30; v2 2026-11-23).
- 2611.31094 v3: LoopRes (v3 2026-12-03), Tables 1, 4, 6 and 15, §A.4, §C.3, §C.4.
- 2608.18171 v2: looped tool calling (Aug 2026), Table 1 and API-Bank.
- 2508.10925 v1: gpt-oss-120b & gpt-oss-20b model card (Aug 2025), Tables 1 and 3, hallucination table.
- 2509.24945 v3: MobileLLM-R1, Table 9.
- 2505.09388 v1: Qwen3 technical report (May 2025), Tables 5, 7 and 8.
- 2511.23404 v1: LFM2 (Nov 2025), Tables 3 and 7.
- 2606.14150 v3: *Small LLMs: Pruning vs. Training from Scratch* (2026-06-12), Table 2 and limitations.
- 2601.08584 v1: Ministral 3 (Jan 2026), Table 2.
- 2502.06703 v1: *Can 1B LLM surpass 405B LLM?* (Feb 2025), Table 3.
- 2412.04315 v2: densing law (Dec 2024).
- 2502.08606 v2: distillation scaling laws (Feb 2025).
- 2510.04800 v3: hybrid architectures analysis.
- 2507.22448 v1: Falcon-H1 (Jul 2025).
- 2402.14905 v2: MobileLLM (Feb 2024), §1 and appendix Table 10 text.

**Abstracts only (arXiv API):**
- All 31 arXiv ids cited in §13 that I queried exist with the dates cited.
- The abstract-level claims match for: Snell et al. 2408.03314; precision scaling laws 2411.04330; ParetoQ 2502.02631; MobileLLM-Pro 2511.06719; MobileMoE 2605.27358; Mixture of Parrots 2410.19034; and the memory-layer, Engram and learnability-gap papers as cited in §13.
- Missed-item papers: 2505.24832, 2406.15720, 2310.07707, 2405.00732, 2504.03601, 2211.17192.

**Model files (Hugging Face):**
- `config.json` for Qwen/Qwen3.5-0.8B, Qwen/Qwen3.5-2B, Qwen/Qwen3.5-4B and openbmb/MiniCPM5-2B.
- LFM3-1.7B model card, evaluation table (vendor-run).

**Secondary, not re-opened at the original:**
- The NVIDIA NeMo Gym quantisation table, via base-models.md §6.1 [P].
- The BFCL leaderboard: blocked by the network proxy, not retried.

**Not checked [U]:**
- 2408.11796 (Minitron) Table 1 numbers.
- OLMoE, SmallThinker, Sigma-MoE-Tiny, BitNet 2B4T, Atlas, MassiveDS, Coconut and its critiques.
- The concurrent looped-vs-dense papers cited by Closing the Loop.

---

## Gap-fill

*Added 2026-12-15. This section fills the five major omissions named in FC-6 (M1–M5) from primary sources. It is appended; nothing above was rewritten. Where it disagrees with §0–§13 or FC-7, this section wins.*

**Labels used here:**

| Label | Meaning |
|---|---|
| [A] | The authors report it about their own method |
| [V] | Vendor-run benchmark of the vendor's own model |
| [R] | Independently reproduced, or measured by a third party |
| [D] | Our derivation (arithmetic in GF-7) |
| [U] | Unverified |

All arXiv text was read from `arxiv.org/html/<id>` on 2026-12-15. Model metadata came from the Hugging Face API on the same day.

### GF-0 What changes, in one screen

| Gap | Finding | Effect on the plan |
|---|---|---|
| M1 Harness variance | The same checkpoint swings by up to 16.3 points on AIME24 (Qwen3-1.7B: 48.3 / 47.0 / 32.0). A third-party audit finds up to 15 pp seed swings and 2–5 pp irreducible hardware/software noise. | Rank 0 (frozen harness) becomes a hard gate with a written spec (GF-1.4). No cross-harness number may support a "beats" claim. |
| M2 Junk data | A 7:1 junk-to-useful mix cuts knowledge capacity 20× at 100 exposures. A domain/source tag recovers most of it. MeCo and EPFL reproduce the tag effect on real web data (33–40% less data). | The §2.1 GB figures are ceilings for ideal data; real figures can be 2–20× lower. This strengthens retrieval-first. New cheap ledger item: source tags in any continued-pretraining corpus. |
| M3 Looping | Results conflict. Equal parameters: +9.2 (LoopRes 4B, long CoT), +3.2 (TaH2 4B), −0.4 (No Free Loop 4B). Half of LoopRes's gain is training compute. At equal FLOPs, plain loops lose; adaptive TaH2 gains +3.4 at 32K. | The loop retrofit drops from rank 6 to rank 9. It now has to beat budget forcing / longer thinking at equal latency. It no longer counts toward "beats 20B". |
| M4 MatFormer / PLE | Gemma 4 E2B/E4B (Mar 2026) are **Apache-2.0**, ungated, and have an official Google QAT Q4_0 GGUF. llama.cpp supports the arch and keeps the per-layer embeddings on the CPU. E2B is 2.3B effective, 4.6B in the text GGUF. MatFormer itself is a pretraining-time method, shown at ≤850M. | Gemma 4 E2B/E4B join the base-model bake-off (rank 4). MatFormer elastic extraction stays "watch". |
| M5 Narrow fine-tunes | LoRA Land: mean fine-tune +2.7 points over GPT-4 (the "+10" is an oracle pick per task). xLAM-2-8b beats GPT-4o on BFCL v3 overall (+0.75) and multi-turn (+21.6). But xLAM-2-1b scores 21.8 vs GPT-4o's 52.9 on τ-bench, in-domain. | New rank 2: narrow in-app fine-tuning on verified synthetic trajectories. The in-app "beats 20B" claim gets direct support **only for schema-bound, closed-world tasks**. Multi-step agentic tasks at 1–2B stay "no". |

**Net verdict on "can 1–2B beat 20B":**

- **Raw general intelligence and complex maths: still no, now more firmly.**
  - Same vendor, same harness: Gemma 4 E4B trails Gemma 4 26B-A4B by 13–46 points.
  - A controlled 4B+loop stays 6.5 points behind 8B.
  - Many published "small beats big" margins sit inside the 13–16-point cross-harness spread.
- **Bounded in-app tasks: plausible, with published precedent at 2.7–8B.** It must be proven in our own harness at 1–2B. Expect a win only where the task is single-step, schema- or grammar-constrained and backed by retrieval.

---

### GF-1 (M1) Harness variance is a first-order risk

#### GF-1.1 The same checkpoint, scored by different harnesses

| Model (same weights) | Benchmark | Score | Who ran it and how | Source |
|---|---|---|---|---|
| Qwen3-1.7B, thinking | AIME24 | **48.3** | Vendor. T=0.6, top-p 0.95, top-k 20; 64 samples per question; max output 38,912 tokens | 2505.09388 (May 2025) Table 19 and eval settings [V] |
| Qwen3-1.7B, thinking | AIME24 | **47.0** | Meta's harness, 0-shot pass@1 averaged over n=64 | 2509.24945 v3 (Sep 2025) Table 9 [R] |
| Qwen3-1.7B, thinking | AIME24 | **32.0** | Ouro's in-house harness: LLM-as-judge answer checking, T=1.0, top_p 0.7 | 2510.25741 (Oct 2025) Tables 9/17 [R] |
| Qwen3-1.7B | AIME25 | 36.8 vs 37.0 | Qwen vs MobileLLM-R1. The two agree here. | 2505.09388 T19; 2509.24945 T9 |
| Qwen3-4B-Base | MATH | **54.10** vs **40.5** | Qwen (4-shot CoT, vendor) vs Mistral's internal harness (2-shot CoT) | 2505.09388 Table 7 [V]; 2601.08584 (Jan 2026) Table 2 [R] |
| Qwen3-1.7B | "BFCL v3" | **56.6** vs **87.9** | The aggregates differ. Qwen reports *overall*; 2608.18171 reports *non-live single-turn AST only* (40% Simple + 20% each of three other categories) | 2505.09388 T19; 2608.18171 (Aug 2026) Table 1 |

Spreads [D]:

- AIME24: 48.3 − 32.0 = **16.3 points ≈ 4.9 of 30 problems**.
- MATH: 54.10 − 40.5 = **13.6 points**.
- The BFCL "spread" of 31.3 points is not noise. It is two different metrics sharing one name.

#### GF-1.2 Independent evidence: "A Sober Look at Progress in LM Reasoning" (Hochlehnert et al., 2504.07086, Apr 2025, v2 Oct 2025) [R]

This is a third-party re-evaluation of about 30 small reasoning models (1.5B–7B) in one Docker image on A100s.

- **Seeds.** Over 20 seeds, pass@1 varies by "5 to 15 percentage points" on AIME24 (up to 15) and AMC23 (up to 13). The cause is benchmark size: 30 and 40 items, so one question moves the score by 2.5–3.3 pp. (Fig. 2, §3.)
- **Decoding.** Temperature changes move scores by up to 15 pp, and top_p by up to 8 pp. A low max_new_tokens truncates long-CoT models and lowers their scores. (Fig. 4; App. Figs. 20–21.)
- **Hardware.** The same model on five clusters differs by up to 8 pp (OpenRS-1.5B) and 6 pp (R1-Distill-7B) on AIME24 (Fig. 10).
- **Framework.** S1.1-7B scores 22.2 on lighteval vs 17.7 on evalchemy. R1-Distill-1.5B scores 26.6 on both. The differences come from prompt template, inference engine and answer extraction.
- **Takeaway 6:** "performance differences of 2-5% persisting even under stringent controls."
- **Recommendation (§4):** "For small benchmarks (e.g., AIME'24), run evaluations with at least 30 random seeds", and report the mean and standard deviation.
- **Replication failures.** RL gains reported on R1-Distill bases (for example OpenRS's +10–15%) were mostly not significant under the standardised stack. In contrast, **"Supervised finetuning on reasoning traces from larger models yields significant, generalizable gains … successfully replicated" (Takeaway 3).** That second finding supports the doc's preference for distillation and SFT over small-model RL.

#### GF-1.3 Why it matters for "beats 20B" [D]

A single pass@1 run over 30 AIME problems at p≈0.4 has a binomial SE of 8.9 points, so the 95% CI is ±17.5 (GF-7). The 13–16-point cross-harness spreads above are therefore the same size as many claimed "small beats big" margins. The doc's AIME-based statements are comparisons across harnesses, which FC-2 #8 already flagged. They must not be used as evidence.

#### GF-1.4 Harness spec (rank 0, now a hard gate)

These rules add to §8. They are our proposal, grounded in GF-1.2.

1. **One pinned harness.**
   - Pin the code commit, prompt templates, chat template, few-shot set and answer extractor.
   - The extractor is rule-based (for example Math-Verify for maths, an AST/JSON schema check for tools). No LLM judge in the scoring loop. If a judge is unavoidable, pin it and report its agreement rate.
2. **Decoding per model is fixed and recorded.**
   - Use the vendor-recommended sampling (for example Qwen3: T 0.6 / p 0.95 / k 20; Gemma 4: T 1.0 / p 0.95 / k 64).
   - Set max output tokens explicitly, with no truncation below the model's recommended budget.
   - Fix and log the thinking on/off setting and the thinking budget.
3. **Repeats.**
   - On sets under 100 items: ≥30 seeds, reporting mean ± sd.
   - Better: pool small sets (AIME24+25+26) and use ≥500-item in-app suites, as §8 already asks.
4. **Paired statistics.** Compare models per item with a paired bootstrap or McNemar test. Claim "beats" only when the 95% CI of the paired difference excludes 0 **and** the margin exceeds 5 pp, the top of the Sober-Look noise floor.
5. **Product conditions.**
   - The small model runs in llama.cpp at its shipped quantisation on the reference laptop and GPU, matching the sidecar build.
   - The 20B reference runs in the same harness at its best precision.
   - Record hardware, driver, llama.cpp commit and GGUF hash.
6. **Named aggregates.** "BFCL v3 overall" ≠ "BFCL non-live AST". Every table states the benchmark version and subset.
7. **Vendor numbers ([V]) never appear in the same table row as in-house numbers.** They may be used only to choose candidates for the in-house run.

---

### GF-2 (M2) The junk-data capacity penalty, and source tags

#### GF-2.1 Physics of LMs 3.3 (Allen-Zhu & Li, 2404.05405, Apr 2024) §10, App. E [A]

**Setup:**
- 1/8 of training tokens are useful synthetic biographies, bioS(N).
- 7/8 are "junk": bioS(N′=100M). Each junk person appears only 0.05–0.2 times, so the junk looks like knowledge but is too sparse to learn.
- Each 512-token window is either all useful or all junk.
- The authors state they tuned the negative results harder than the positive ones.

| Result | Condition | Capacity loss on the useful data |
|---|---|---|
| 10 | 7/8 junk, useful data seen **100** times | **20×** |
| 10 | … 300 / 600 / 1000 exposures | 3× / 1.5× / 1.3× |
| 11 | Junk is *highly repetitive* (N′=1K) | No loss |
| 12 | A special domain token on every useful document, 100 exposures | **2×** (vs 20×) |
| 12 | … 300 exposures | Matches the no-junk 100-exposure law |
| 12 | The token is a domain name such as `wikipedia.org` | Works with no prior labels; the model "autonomously" detects which domains are rich in knowledge |

#### GF-2.2 Real-data tests of the tag effect

**MeCo, "Metadata Conditioning Accelerates LM Pre-training" (Gao et al., 2501.01956, Jan 2025) [R for the mechanism, A for the numbers]:**
- A 1.6B model trained on 160B DCLM tokens with the source URL prepended, plus a final 10% "cooldown" without metadata, matches a standard 240B-token model.
- The 10-task OLMES 5-shot average:

  | Configuration | Average |
  |---|---|
  | Standard | 55.7 |
  | Standard + data selection | 56.0 |
  | Standard + 80B extra tokens | 56.7 |
  | MeCo (160B tokens) | 56.7 |

- That is **33% less data** [D].
- The effect holds at 600M, 1.6B, 3B and 8B (the 8B on 80B tokens).
- Hashed URLs work about as well as real ones. Model-generated topic labels are similar but cost about 1,500 GPU-h to produce.

**Fan, Sabolčec & Jaggi, "URLs Help, Topics Guide: Understanding Metadata Utility in LLM Training" (2505.16570, May 2025, v2 Nov 2025) [R]:**
- 1.5B on 100B tokens. Context sits in a loss-masked `<boc>…<eoc>` span.
- **Only URL context speeds up training**: it matches the 100B baseline with 60B tokens, **40% less** [D] (5-shot, 9-task average).
- Quality scores and topic/format labels do not speed training.
- The gain shows up in 5-shot evaluation; the 0-shot benefit is small.
- **Conflict:** MeCo reports model-generated topics help; EPFL reports topics do not.

#### GF-2.3 What it does to the §2.1 ceilings [D]

The doc's knowledge ceiling (Qwen3.5-2B non-embedding 1.37B × 2 bit/param = 0.343 GB) assumes ideal data. Applying Result 10's factors as an illustration:

| Data condition | Effective factual capacity |
|---|---|
| Ideal (the §2.1 figure) | 343 MB |
| 7/8 junk, 100 exposures | 17 MB |
| 7/8 junk, 300 exposures | 114 MB |
| 7/8 junk + domain tag, 100 exposures | 171 MB |

FC-8 printed "12.5 MB" from a different starting figure; the order of magnitude agrees.

**Caveat [U].** These are synthetic-data factors. Real web data is not a clean 1:7 mix, so the true factor for any released model is unknown. The penalty applies to the 20B as well, so the **ratio** argument in §2 is unchanged [D, assuming a size-independent penalty, which Physics 3.3 does not test directly]. What changes is the **absolute** level. A 2B model likely holds far less than 0.34 GB of usable facts, which strengthens rank 1 (retrieval-first).

#### GF-2.4 What changes

- **§2.1:** label the GB figures "ideal-data ceiling; real data may be 2–20× lower (Physics 3.3 R10–12)".
- **New ledger item (rank 7):** prepend source/domain tags (a URL or a hashed source id) to documents in any **continued-pretraining or distillation corpus** we build. Cost: data plumbing, plus a ~10% untagged cooldown (MeCo). Benefit: 33–40% data efficiency at 1.5–1.6B in pretraining.
- **[U]** Whether tags help at the **SFT or logit-distillation** stage we actually plan is untested. We do not plan pretraining, so this matters only if continued pretraining is added. It costs almost nothing to include.
- **For synthetic in-app data, Result 11 vs Result 10 says:** repetitive boilerplate is harmless, but sparse knowledge-like filler (one-off fake entities, random facts) is harmful. Generate synthetic data that is dense in the facts we want, and do not pad it with one-off entities.

---

### GF-3 (M3) Looping: the counter-evidence in both directions

Three different comparison bases are mixed in this literature, so each row says which one it uses.

| Study | Date | Setting | Comparison basis | Result | Grade |
|---|---|---|---|---|---|
| **LoopRes** 2611.31094 v3 | Nov 2026 | Qwen3 bases; SFT-stage loop, 572K samples / 3.1B tokens of Qwen3-8B-distilled maths/code; ≤32K thinking (mean output ~15.3–18k tokens); 2× compute | Equal parameters | Table 6, average of AIME25/AIME26/OlympiadBench/IMO-AnswerBench/LCB v6: 4B 36.6 → **45.8**; 8B 42.9 → 51.5; 30B-A3B 55.1 → 60.6. **4B-loop 45.8 > 8B-SFT 42.9 (+2.9).** | [A] |
| LoopRes App. C.3 / Table 15 | Nov 2026 | 1.7B, average of 7 | **Equal training compute** (SFT on 2× data) | SFT 1× 43.2; **SFT 2× 49.5**; LoopRes 2× 55.8; LoopRes 4× 57.8. **50% of the +12.6 gain is training compute** [D]. Not run for 4B or 8B. | [A] |
| **There Is No Free Loop** (Sukthanker & Cameron, Microsoft) 2610.42030 | 2026-10-30 | Qwen3.5 0.8B/4B/9B; loop re-runs m of N layers (1.25–1.29× cost); ≤0.5B post-training tokens | Equal parameters | 0.8B short FT 44.2 → **48.3** (p<0.001, 4/4 seeds); 0.8B after 5.2B-token CPT 31.6 → 37.6; **4B 82.7 → 82.3; 9B 86.5 → 85.9**; 4B LoRA+RL 65.1 → 66.3 (p=0.42); 4B long FT 59.7 → 59.7 | [R]¹ |
| No Free Loop, Tables 3–5 | 2026-10-30 | Same | **Equal FLOPs / latency** | 0.8B 45.1 → 48.0; 4B 83.4 → 82.5; 9B 86.4 → 85.9. **Budget forcing alone takes the unlooped 0.8B from 43.9 to 54.2, above the loop's 48.2** (T4). Qwen3-14B at 1.34× time beats looped Qwen3-8B on MATH-500 (80.2 vs 76.6, p=0.01) and on MMLU-Pro, though not on GSM8K. The loop needed ≈2.5 points to break even at 4B→9B; the CI (±1.1) excludes that [D]. Loops cost 1.2–1.3× per token on H100. From scratch at 113M: looped loss 3.289 vs FLOP-matched dense 3.250. | [R]¹ |
| **TaH2** (You et al.) 2609.35748 | 2026-09-28 | Post-training loops on Qwen3; adaptive per-token depth | Matched test-time compute | "Existing looped transformers often yield steeper slopes … yet underperform it at matched compute." 1.7B, 10-benchmark average (T1): Std 37.7; Huginn M=7 38.4 (3.72× FLOPs); Ouro M=4 36.4 (3.75×); TaH2-fixed M=4 40.3 (3.97×); **TaH2 adaptive M=2 40.6 (1.21×), M=8 42.5 (2.37×)**. At 32K matched compute, Std plateaus at 12.0%; TaH2 reaches 15.4% (**+3.4**). | [A] |
| TaH2, Table 3 | 2026-09-28 | 4B / 8B | Equal parameters, plus a cross-size check | 4B 46.4 → 49.6 (+3.2); 8B 56.1 → 58.5 (+2.4). **4B+TaH2 (49.6) stays 6.5 below 8B Std (56.1)** [D]. Serving (TaH2 adaptive, batch size 1): 1.34× latency, 0.71× tokens/s. | [A] |
| **SMELT** (Wang et al.) 2609.01343 | Sep 2026 | Pretraining a looped **MoE** (middle half of layers looped twice), 100M–1.6B active, up to 54B total | Matched per-token FLOPs, total non-embedding params and KV, against a **non-looped MoE** | Reaches equal loss with **6.8–18.0% less training compute** (14.7% at 1e21). The S=0 "dense-reference" control is itself an MoE after matching and is excluded from the fit, so this says nothing clean about looped vs **dense**. | [A] |
| **UpLoop** (Chen et al., Ant) 2610.25004 v2 | Nov 2026 | Layer-wise gated loops on Qwen3-4B-Base + ~3k SFT steps; first and last 3 layers not looped | Equal parameters only | 20-benchmark average 51.90 → **58.07** (R=3), 58.70 (R=4); BFCL-v3 58.80 → **66.14**; MMLU-Pro 54.37 → 57.54. Per-token cost ≈ **2.67×** at R=3 [D]. Its ">2× speedup" claim uses self-speculation on GPU SGLang TP=8, not batch-1 CPU. | [A] |
| Schwethelm et al. 2604.21106 | Apr 2026 | Iso-depth scaling law, pretraining | Matched per-token FLOPs | r recurrences ≈ r^0.46 unique blocks. A 410M model at r=4 ≈ a 580M non-looped model, at the training cost of a 1B model. Hyperconnections raise φ to 0.65; truncated BPTT lowers it to 0.38. SMELT notes the deficit may reflect fewer unique parameters at fixed FLOPs. | [A], abstract and secondary quote only [U] |
| Training-free loops 2605.23872 | May 2026 | Qwen3-4B-Instruct, no training | Equal parameters | +2.64 pp MMLU-Pro | [A], abstract only [U] |

¹ No Free Loop is by a third party relative to LoopRes, Ouro and Huginn. It reports seeds and p-values, which is why we rate it above the authors-only rows.

**Does Closing the Loop (2610.00673) describe the concurrent work fairly?** It says "Concurrent work mostly finds looped models behind dense ones at matched compute (You 2026; Wang 2026b; Sukthanker & Cameron 2026)". Checked against the primaries, this is **partly inaccurate**:

| Paper | What it actually finds at matched compute |
|---|---|
| You 2026 (TaH2) | Existing loops are behind, but its own adaptive loop is **ahead** (+3.4 at 32K). |
| Wang 2026b (SMELT) | Its looped MoE is **ahead** of a non-looped MoE (6.8–18.0% compute saving). |
| Sukthanker & Cameron | Behind, except at 0.8B. |

#### GF-3.1 Synthesis [D]

1. **The gain from looping shrinks with model size and with a fair control.**
   - At equal parameters it is largest at ≤1.7B: LoopRes +12.6 at 1.7B, No Free Loop +4.1 at 0.8B.
   - It is mixed at 4B: +9.2, +3.2, +6.2, −0.4.
   - It is small or zero at 8–9B.
   - Against a matched-training-compute control, LoopRes's 1.7B gain halves.
2. **At equal latency, plain fixed loops lose to simple alternatives** (longer thinking / budget forcing, or a bigger model). Two variants have positive matched-compute evidence:
   - adaptive per-token depth (TaH2), at inference time;
   - loops in a looped-MoE *pretraining* recipe (SMELT), at training time.
   Both are authors-only.
3. **"A looped 4B beats an 8B" is not established.** LoopRes's 8B baseline is its own 3.1B-token SFT of Qwen3-8B-Base, not the released Qwen3-8B, and its 8B also gains +8.6 from the same loop. TaH2's controlled comparison leaves the 4B+loop 6.5 points behind the 8B.
4. **Fit to our tiers.**
   - No Free Loop concludes a loop "is only useful under a fixed parameter budget, for example for an on-device model". Our tiers *are* memory-budgeted, which is the one regime where the evidence is positive (0.8B–1.7B).
   - But decoding is bandwidth-bound on both of our tiers, so a loop multiplies per-token time by roughly the extra passes: 1.2–1.3× (No Free Loop), 1.34× (TaH2 adaptive), 2.67× (UpLoop).
   - On the CPU tier that time is better spent on longer thinking (No Free Loop T4) or on retrieval.
   - **[U]** llama.cpp has no adaptive-depth loop. A fixed loop can be emulated by repeating layers in the graph, but this is unmeasured.

#### GF-3.2 What changes

- **Ledger:** the LoopRes-style retrofit moves **from rank 6 to rank 9**, with the evidence grade "contested".
- **Ablation gate** before any spend: in our harness, on the 4B GPU-tier model, a loop must beat **both**:
  - (a) SFT on 2× data, i.e. matched training compute;
  - (b) the unlooped model with a longer thinking budget or budget forcing, at equal wall-clock latency on the reference GPU.
- **Preferred variant** if it proceeds: adaptive per-token depth (TaH2-style). This needs runtime work in llama.cpp [U].
- **"Beats 20B" (§10):** looping is removed from the list of levers that could close the general-intelligence gap.

---

### GF-4 (M4) MatFormer and per-layer embeddings (Gemma 3n, Gemma 4 E-series)

#### GF-4.1 MatFormer (Devvrit, Kudugunta et al., 2310.07707, Oct 2023) [A]

**How it works:**
- Each FFN is trained as g=4 nested widths (FFN ratios {0.5, 1, 2, 4}).
- One granularity is sampled per step.
- "Mix'n'Match" then picks a width per layer, growing with depth, to extract many sub-models with no further training.

**Claims at the largest scale tested (850M, 10–80B tokens per granularity):**
- Every extracted 582M–850M sub-model beats independently trained baselines on validation loss and 1-shot evaluations.
- Sub-models are "up to 11.5% more consistent" with the full model.
- At 55% of compute, a Mix'n'Match model loses about 1% accuracy, against 2% for the trained M granularity.
- Speculative decoding (S as draft for XL):

  | Setup | LAMBADA | TriviaQA |
  |---|---|---|
  | Baseline | 1.10× | 1.08× |
  | MatLM | 1.14× | 1.11× |
  | MatLM + shared attention cache | 1.16× | 1.14× |

  That is about 5.5% extra [D] (Table 2).

**Training budget:** baseline S/M/L/XL each see X tokens; MatFormer sees 4X in one run, so total compute matches (App. B.3–B.4).

**Limits [D]:**
- It must be **pretrained** this way. It is not a retrofit.
- The largest LM tested is 850M.
- The speculative-decoding gain is modest.
- So it matters to us only through a base model that already ships with it.

#### GF-4.2 Gemma 3n (Jun 2025)

**Architecture** (Hugging Face blog "Gemma 3n fully available in the open-source ecosystem", 2025-06-26) [V, secondary]:
- MatFormer: "E2B and E4B were trained together, configuring E2B as a sub-model of E4B". Users can "mix and match" layers.
- Per-Layer Embeddings (PLE) "offloading embeddings to the CPU". E2B has 5B real parameters but uses about as much GPU memory as a 2B model.
- KV-cache sharing.
- llama.cpp support at release: **text only**.

**Licence:** `gemma` (the Gemma Terms of Use, with a prohibited-use policy), and the repository is **gated with manual approval**. Source: HF API `google/gemma-3n-E2B-it` cardData, checked 2026-12-15. This is not OSI-open.

**Not checked:** the model card itself is gated (HTTP 401), so its benchmark table was not read [U].

#### GF-4.3 Gemma 4 E2B / E4B (HF repos created 2026-03-02)

**Licence and access:** **Apache-2.0**, **not gated** (HF API cardData for `google/gemma-4-E2B-it` and `-E4B-it`, checked 2026-12-15). This differs from Gemma 3n and settles the FC-6 licence question.

**Architecture (model card, [V]):**

| Property | E2B | E4B |
|---|---|---|
| Parameters | "2.3B effective (5.1B with embeddings)" | "4.5B effective (8B with embeddings)" |
| Layers | 35 | 42 |
| Context | 128K | 128K |
| Sliding window | 512 | 512 |
| Vocabulary | 262K | 262K |
| Vision encoder | ~150M | ~150M |
| Audio encoder | ~300M | ~300M |

- PLE "gives each decoder layer its own small embedding for every token … only used for quick lookups".
- Attention is hybrid local/global, with the final layer always global.
- **The Gemma 4 card does not mention MatFormer**, so nested E2B-in-E4B extraction for Gemma 4 is [U].

**Our parameter split from `config.json` [D].** Inputs: hidden 1536, FFN 6144, double-wide MLP assumed on the 20 KV-shared layers, 7 global layers, hidden_size_per_layer_input 256.

| Component | Parameters |
|---|---|
| PLE table, 262,144 × 35 × 256 | 2.35B |
| Main embedding | 0.40B |
| FFN | 1.56B |
| Attention | 0.30B |
| Core (FFN + attention + PLE projections) | 1.90B |
| Core + main embedding | **2.30B**, matches "2.3B effective" |
| Total with PLE | 4.65B, matches the GGUF's 4.63B text parameters |

**llama.cpp:**
- Google publishes an **official QAT Q4_0 GGUF**:

  | Model | Text GGUF | mmproj (vision/audio) |
  |---|---|---|
  | E2B | 3.35 GB, `architecture: gemma4` | 0.99 GB |
  | E4B | 5.15 GB | 0.99 GB |

  These are HF API file sizes. E2B averages 5.79 bits/param, which implies some tensors sit above Q4_0. Our guess is the PLE table at about 7 bpw [D, unverified; the file header could not be fetched because the CDN host is blocked].
- llama.cpp master (fetched 2026-12-15) defines `LLM_ARCH_GEMMA3N`, `LLM_ARCH_GEMMA4` and `gemma4-assistant` (`src/llama-arch.cpp` l.66–68).
- It maps `per_layer_token_embd` to `LLM_TENSOR_LAYER_INPUT` / `GGML_OP_GET_ROWS` (l.1241).
- Input-layer tensors are always kept on the CPU: "there is very little benefit to offloading the input layer, so always keep it on the CPU" (`src/llama-model.cpp` l.1968–1970, and `llama-model-loader.cpp` l.1374).
- It enables lazy "prefetch" for the PLE table (`llama-model.cpp` l.2017–2020).
- **So [D]:** on the 6 GB GPU tier only the ~2.3B-effective core (≈1.3 GB at Q4_0) plus KV goes to VRAM. The PLE table stays in mmapped system RAM.
- **[U]:** speed on our CPU and iGPU tier is unmeasured, and so is quality at Q4_0. The QAT card repeats the bf16 benchmark table and gives no QAT-specific numbers.

**Vendor benchmarks** (model card, instruction-tuned, [V]). The Gemma 4 columns do not state the thinking setting; the Gemma 3 column is explicitly no-think.

| Benchmark | E2B | E4B | 26B-A4B | Gemma 3 27B (no think) |
|---|---|---|---|---|
| MMLU-Pro | 60.0 | 69.4 | 82.6 | 67.6 |
| AIME 2026, no tools | 37.5 | 42.5 | 88.3 | 20.8 |
| LiveCodeBench v6 | 44.0 | 52.0 | 77.1 | 29.1 |
| GPQA Diamond | 43.4 | 58.6 | 82.3 | 42.4 |
| τ2 (average over 3) | 24.5 | 42.2 | 68.2 | 16.2 |
| BigBench Extra Hard | 21.9 | 33.1 | 64.8 | 19.3 |
| MMMLU | 67.4 | 76.6 | 86.3 | 70.7 |

The LFM3 card (vendor, FC sources) lists Gemma4-E4B at BFCL V4 48.25 [V].

**Reading [D]:**
- **A 2.3B-effective model with thinking beats a previous-generation 27B without thinking on the reasoning-heavy rows:** AIME +16.7, LCB +14.9, GPQA +1.0.
- **It loses on the knowledge-heavy rows:** MMLU-Pro −7.6, MMMLU −3.3.
- That is the pattern §2 predicts: reasoning can be bought with test-time compute at small size, while knowledge is capped by parameters.
- **Against the same generation's ~20B-class MoE in the same vendor harness, the gap is large:** E4B trails 26B-A4B by 13.2 (MMLU-Pro), 26.0 (τ2) and 45.8 (AIME26).
- **[U]** Does PLE add *knowledge* capacity? The tables are keyed by token id, not by context, so they can carry per-token features but not multi-token facts directly. That is our reasoning, untested. Treat PLE as a speed/VRAM device, not a capacity one, until measured. It is a shipped relative of the memory layers in §3.6.

#### GF-4.4 What changes

- **Rank 9 (MatFormer/PLE) is split:**
  - **Gemma 4 E2B/E4B join the base-model bake-off (rank 4)** next to Qwen3.5-2B/4B and MiniCPM5-2B. They are licence-clean, llama.cpp-native, ship official QAT GGUFs (which zeroes the QAT cost in rank 6 for this family), and offer 128K context, audio and vision.
  - Their costs: a large RAM footprint (3.35 GB text GGUF for E2B, against ~1.2–1.6 GB for a 2B dense model at Q4–Q6, which matters on 8 GB laptops), a 262K vocabulary, and unmeasured CPU decode speed.
  - It enters the bake-off through the rank-0 harness only.
- **MatFormer elastic extraction stays "watch" (rank 11).**
  - Only Gemma 3n documents it, and Gemma 3n carries Gemma terms with gated access.
  - Gemma 4 does not document it.
  - No llama.cpp interface for Mix'n'Match was found [U].
  - The two-tier design in §7 should use two checkpoints of one family that share a tokenizer, not an elastic extraction.

---

### GF-5 (M5) Narrow fine-tunes against much larger general models

#### GF-5.1 LoRA Land (Zhao et al., Predibase, 2405.00732, Apr 2024) [V, vendor of the fine-tuning service]

**Setup:**
- 10 base models ≤7B and 31 tasks.
- 4-bit QLoRA, rank 8, 40k steps, with no per-task hyperparameter tuning.
- Evaluation uses completion-style prompts with regex answer extraction, capped at the first 1,000 test examples.
- GPT-4 (gpt-4-0613) runs zero- or one-shot.

| Quantity | Value | Source |
|---|---|---|
| GPT-4 average over 31 tasks | 0.661 | Table 5 |
| GPT-3.5 average | 0.599 | Table 5 |
| Mean base model → mean fine-tuned model | 0.301 → 0.688 (**+38.7 points** [D]; the abstract says "34 points") | Table 5 |
| **Best fine-tune per task** vs GPT-4 | 0.756 vs 0.661 (**+9.5**): this is the abstract's "10 points", picked per task | §5, Table 5 |
| **Mean fine-tune** vs GPT-4 | **+2.7** [D] | Table 5 |
| Phi-2 (2.7B) fine-tuned vs GPT-4 | 0.677 vs 0.661 (+1.6) | §5 |
| Fine-tunes beating GPT-4 | 224 of 310 (72.3%) | Table 5 |
| 7B fine-tune beats 2B fine-tune | 29 of 31 tasks | §5 |

**Where GPT-4 still wins (best fine-tune vs GPT-4):**

| Task | Metric | Best fine-tune | GPT-4 |
|---|---|---|---|
| HumanEval | accuracy | 0.433 | 0.829 |
| MMLU | accuracy | 0.589 | 0.774 |
| WNLI | accuracy | 0.873 | 0.93 |
| ARC | accuracy | 0.915 | 0.947 |
| WikiSQL | ROUGE | 0.898 | 0.909 |
| BoolQ | accuracy | 0.909 | 0.911 |

**The largest fine-tune wins are label/format tasks**, several scored by ROUGE:

| Task | Best fine-tune | GPT-4 |
|---|---|---|
| reuters | 0.479 | 0.014 |
| covid | 0.843 | 0.309 |
| legal | 0.683 | 0.305 |
| drop | 0.741 | 0.393 |
| conllpp | 0.989 | 0.742 |
| gsm8k | 0.569 | 0.373 |

**Reading [D]:**
- The fine-tune advantage is mostly learning the **output format and label space**.
- General knowledge (MMLU) and code (HumanEval) stay with the big model.
- The headline needs both caveats: the oracle pick per task, and zero/one-shot prompting for GPT-4.

#### GF-5.2 APIGen-MT / xLAM-2-fc-r (Prabhakar et al., Salesforce, 2504.03601, Apr 2025, v4 Jul 2025) [A]

**Method:**
- Two phases: verified task "blueprints", then simulated human-agent interplay with reflection.
- Built on τ-bench's retail and airline APIs and policies: 15 read and 13 write APIs.
- **Data was generated with gpt-4o and DeepSeek-V3.**

**BFCL v3 leaderboard snapshot (2025-04-03), Table 1, overall accuracy:**

| Model | Overall | Multi-turn |
|---|---|---|
| xLAM-2-70b | **78.19** (#1) | 75.12 |
| xLAM-2-32b | 75.83 | – |
| xLAM-2-8b | **72.83** (#4) | **69.25** |
| GPT-4o-2024-11-20 (Prompt) | 72.08 | 47.62 |
| GPT-4.5-Preview | 69.94 | – |
| GPT-4o (FC) | 69.58 | – |
| o1 (Prompt) | 67.87 | – |
| xLAM-2-3b | 65.11 (#14) | 56.00 |
| GPT-4o-mini | 64.1 | – |
| CoALM-405B | 64.1 | 28.75 |
| xLAM-2-1b | **58.90** (#36) | 43.12 |
| Qwen2.5-14B-Instruct | 58.9 | – |
| DeepSeek-V3 | 58.55 | 18.62 |

On single-turn non-live AST, xLAM-2-1b scores 76.23 vs GPT-4o's 87.42 (−11.2). **The small models win on multi-turn, not single-turn.**

**τ-bench (Table 2):** pass@1, averaged over at least 5 trials, retail / airline / overall.

| Model | Retail | Airline | Overall |
|---|---|---|---|
| xLAM-2-70b | 67.1 | 45.2 | 56.2 |
| xLAM-2-32b | 64.3 | 45.0 | 54.6 |
| xLAM-2-8b | 58.2 | 35.2 | **46.7** |
| xLAM-2-3b | 44.4 | 32.0 | **38.2** |
| **xLAM-2-1b** | 22.5 | 21.0 | **21.8** |
| gpt-4o-2024-11-20 | 62.8 | 43.0 | **52.9** |
| Claude 3.5 Sonnet (new) | 71.5 | 48.8 | 60.1 |
| Llama-3.1-70B | 50.4 | 26.0 | 38.2 |
| DeepSeek-V3 | 58.3 | 22.8 | 40.6 |

**This is in-domain:** the training environments are τ-bench's own APIs.

**Licences** (HF API, checked 2026-12-15):
- `Salesforce/xLAM-2-1b-fc-r` (1.54B) and `-3b-fc-r` (3.09B): **cc-by-nc-4.0**.
- Dataset `Salesforce/APIGen-MT-5k`: **cc-by-nc-4.0**.
- So the **recipe** transfers, but the weights and data cannot ship in a commercial product.
- Any reproduction should use teachers whose terms allow training on their outputs [U per teacher].

**Reading [D]:**
- An **8B** narrow fine-tune matches or beats GPT-4o-class models on a tool-use benchmark's aggregate, and clearly wins multi-turn (+21.6).
- A **1.5B** fine-tune reaches DeepSeek-V3 and Qwen2.5-14B on the BFCL aggregate (+0.35 over DeepSeek-V3).
- On the harder multi-step, policy-following task (τ-bench), even **in-domain the 1.5B is 31.1 points behind GPT-4o**, and the 3B is 14.7 behind.

#### GF-5.3 What changes

- **New rank 2: narrow in-app fine-tuning on verified synthetic trajectories.**
  - Recipe: APIGen-MT-style blueprint → simulate → verify, using the product's real tool schemas, filters, formulas and abstention cases, with LoRA or full fine-tuning per tier.
  - It is the best-evidenced single lever for the in-app claim: two independent groups, large effects on format/schema/multi-turn tool tasks.
  - It is the **target** that the distillation work (rank 5) aims at.
- **The scope of the in-app "beats 20B" claim (§10) narrows** to the task types where the evidence is positive at small size:
  - closed-world, schema- or grammar-bound outputs (tool-call JSON under the grammar, query/filter/formula generation, classification, extraction, fixed-format rewrites);
  - grounded answers with retrieval;
  - abstention.
  
  It is **not** claimed for multi-step agentic planning at 1–2B, which τ-bench says fails even in-domain. Those flows should use the 4B GPU tier or decompose into single steps driven by Rust.
- **The evidence is still vendor/authors-run and in-domain.** It qualifies a candidate only. The claim itself must come from the rank-0 harness.

---

### GF-6 Revised ranked technique ledger (supersedes FC-7)

Gains are for 1–2B (or the 4B GPU tier where stated) on in-app tasks, unless noted.

| Rank | Technique | Expected gain (with evidence) | Evidence grade | Cost | Change vs FC-7 |
|---|---|---|---|---|---|
| 0 | **Frozen in-house harness** to the GF-1.4 spec | Prerequisite. Removes 13–16-point cross-harness artefacts. Noise floor 2–5 pp. | **Strong** (third-party 2504.07086 + M1 spreads) | Engineering | Strengthened: written spec, ≥30 seeds on small sets, paired CI and a 5 pp margin rule |
| 1 | Retrieval-first + trained abstention | Closes the user-data gap. Real-data capacity is 2–20× below the §2.1 ceilings (GF-2.3). | Strong | Engineering | Strengthened by M2 |
| 2 | **Narrow in-app fine-tuning on verified synthetic (multi-turn) trajectories** | Format/schema tasks: mean base → fine-tune +38.7 points (LoRA Land). 8B tool use > GPT-4o (BFCL +0.75 overall, +21.6 multi-turn). 1.5B ≈ DeepSeek-V3 on the BFCL aggregate. **Not** sufficient for multi-step agentic at 1–2B (τ-bench 21.8 vs 52.9). | Moderate–strong (two groups, authors/vendor, in-domain) | Low–moderate: data generation dominates; licence-clean teachers needed | **New** |
| 3 | Right size per tier (4B on 6 GB GPU, 2B on CPU) | +10–14 points, same harness | Strong | Two sizes | Was 2 |
| 4 | Base-model choice: hybrid backbone **or PLE family**, chosen by bake-off in the rank-0 harness | Hybrid: 3–4× smaller KV. **Gemma 4 E2B/E4B** (Apache-2.0, official QAT GGUF, PLE kept on CPU by llama.cpp) adds a ~2.3B-effective core in VRAM; RAM 3.35 GB; CPU speed [U] | Moderate (vendor numbers only until run) | Choice of base | Was 3; Gemma 4 E-series added |
| 5 | Same-tokenizer logit distillation from a larger sibling | +2–6 points over SFT [D]; SFT-on-traces gains replicate (2504.07086 Takeaway 3) | Moderate | 0.3–3k H100-h | Was 4; replication note added |
| 6 | Measure quantisation loss; then QAT/QAD or Q5/Q6 | 0–25 points, model-specific. Gemma 4 ships official QAT Q4_0 (QAT quality numbers not published [U]). | Moderate | Q6 free; QAT 1–5% of pretraining (0 for Gemma 4) | Was 5 |
| 7 | **Source/domain tags in any continued-pretraining or distillation corpus** (URL or hashed source id, plus a 10% untagged cooldown) | Pretraining: 33% (MeCo) and 40% (EPFL) less data at 1.5–1.6B. Synthetic: 20× → 2× capacity loss (Physics 3.3 R12). SFT-stage effect [U]. | Moderate (one synthetic + two real-data studies; they conflict on topics) | ≈0, data plumbing | **New** |
| 8 | Minitron-style width prune + distillation | +1–4 over a stock 2B [D] | Moderate | 0.7–2.2k H100-h | Was 7 |
| 9 | **Loop retrofit, GPU tier only, gated** (must beat 2×-data SFT **and** longer thinking at equal latency; prefer adaptive depth) | Equal-parameter gain at 4B: −0.4 to +9.2; half is training compute (1.7B). Equal FLOPs: plain loops lose; adaptive TaH2 +3.4 at 32K. Latency 1.2–2.7×. | **Contested** (authors-only positives; third-party null at ≥4B) | ≈50–75 H100-h per run, plus llama.cpp work [U] | **Down from 6** |
| 10 | Small-active MoE (~8B-A1B), 16 GB CPU machines only | 2.4× decode; −11 to −15 on reasoning vs 4B dense | Moderate | Second model | Was 8 |
| 11 | MatFormer elastic extraction | ~1% accuracy loss at 55% compute; spec-decode +5.5% (850M, authors) | Weak for us (pretraining-only; only Gemma 3n uses it, under Gemma terms; no llama.cpp interface [U]) | Choice of base | Was 9 (split; PLE moved to rank 4) |
| 12 | Moderate depth, tied embeddings, small vocabulary (inline) | +0.9 / +1.1 at ≤350M | Moderate (≤350M) | Only if training | Was 10 |
| 13 | Memory layers / Engram (PLE is a shipped token-keyed relative; knowledge gain [U]) | Unknown at 1–2B | Weak | Pretraining | Was 11 |
| 14 | Extreme depth (60–90 layers) | Quality up; inference −25–30% | Weak–moderate | Pretraining | Was 12 |
| 15 | Latent CoT | ≤0 at our scale | Weak / contested | Research | Was 13 |

**Changes to the "beats 20B" answer (§10, FC-5):**

1. **General intelligence, including complex maths: "no" is firmer.**
   - Same-vendor, same-harness evidence (Gemma 4): the ~4B-effective model trails the ~26B-A4B by 13–46 points.
   - A controlled loop leaves a 4B 6.5 points behind an 8B (TaH2).
   - Cross-harness spreads (13–16 points) are as large as many published small-beats-big margins.
   - A 2026 2.3B-effective model *does* beat a 2025 non-thinking 27B on reasoning-heavy vendor rows. That shows a current small model can beat an old, non-thinking large one, not a same-generation 20B. It is still beaten on knowledge rows.
2. **In-app tasks: "plausible" now has direct precedent, but at 2.7–8B and in-domain.**
   - Examples: LoRA Land's Phi-2, and xLAM-2-8b vs GPT-4o.
   - At 1–2B the evidence supports **schema-bound single-step** tasks, not multi-step agentic flows.
   - The claim is scoped to those task types and must be shown in the rank-0 harness against a named 20B at shipped quantisation, per §8 + GF-1.4.
3. **Removed as levers toward "beats 20B":** looping (GF-3) and MatFormer (GF-4).
   **Added:** narrow fine-tuning (rank 2) and the base bake-off including Gemma 4 E-series (rank 4).

---

### GF-7 Arithmetic (run with `nice -n 19 python3 -I gapfill/scripts/gapfill_math.py`)

Output, verbatim:

```
== M1 harness spreads (same checkpoint, different harness)
  Qwen3-1.7B AIME24: max 48.3 - min 32.0 = 16.3 pts = 4.9 of 30 problems
  Qwen3-4B-Base MATH: 54.10 (Qwen T7) - 40.5 (Ministral 3 T2) = 13.6 pts
  Qwen3-1.7B 'BFCL v3': 87.9 (2608.18171, non-live AST subset) - 56.6 (Qwen T19, overall) = 31.3 pts (different aggregate)
  one pass@1 run on 30 AIME problems, p=0.2: binomial SE = 7.3 pts; 95% CI half-width = 14.3 pts
  one pass@1 run on 30 AIME problems, p=0.4: binomial SE = 8.9 pts; 95% CI half-width = 17.5 pts
  one pass@1 run on 30 AIME problems, p=0.5: binomial SE = 9.1 pts; 95% CI half-width = 17.9 pts

== M2 junk-data penalty applied to the capacity ceiling (Physics 3.3 R10-R12)
  ceiling: 1.37B x 2 bit = 0.343 GB (ideal data)
  7/8 junk, 100 exposures (R10)                 /20   ->     17 MB
  7/8 junk, 300 exposures                       /3    ->    114 MB
  7/8 junk, 600 exposures                       /1.5  ->    228 MB
  7/8 junk, 1000 exposures                      /1.3  ->    263 MB
  7/8 junk + domain tag, 100 exposures (R12)    /2    ->    171 MB
  MeCo data saving: 1 - 160/240 = 33.3% ; EPFL URL-context saving: 1 - 60/100 = 40%

== M3 looping
  LoopRes C.3 (1.7B): share of +12.6 explained by matched training compute = (49.5-43.2)/(55.8-43.2) = 50%
  LoopRes T6: 4B-LoopRes 45.8 - 8B-SFT 42.9 = +2.9; but 8B-LoopRes - 8B-SFT = +8.6
  TaH2 T3: 4B+TaH2 49.6 - 8B Standard 56.1 = -6.5
  TaH2 T1 Huginn M=7        : +0.7 pts for 3.72x FLOPs/token -> +0.37 pts per doubling
  TaH2 T1 Ouro M=4          : -1.3 pts for 3.75x FLOPs/token -> -0.68 pts per doubling
  TaH2 T1 TaH2-fixed M=4    : +2.6 pts for 3.97x FLOPs/token -> +1.31 pts per doubling
  TaH2 T1 TaH2 adaptive M=2 : +2.9 pts for 1.21x FLOPs/token -> +10.55 pts per doubling
  TaH2 T1 TaH2 adaptive M=8 : +4.8 pts for 2.37x FLOPs/token -> +3.86 pts per doubling
  No Free Loop T5: break-even gain for a 1.29x loop = ln1.29/ln2.25 x 7.9 = 2.48 pts (needed), CI +-1.1 excludes it
  UpLoop per-token cost: (6 unlooped + 30 looped x 3)/36 = 2.67x; R=4: 3.50x
  UpLoop gain R=3: 58.07-51.90 = +6.17 ; BFCL-v3 66.14-58.80 = +7.34
  Schwethelm phi=0.46: r=4 loops ~ 1.89x unique blocks; phi=0.65: 2.46x; phi=0.38: 1.69x (vs 4x compute)

== M4 Gemma 4 E2B parameter split (config.json; double-wide MLP assumed on the 20 KV-shared layers)
  PLE table V x L x 256 = 2.35B ; main embedding V x d = 0.40B
  FFN 1.56B + attention 0.30B + PLE projections 0.04B = core 1.90B
  core + main emb = 2.30B (card: 2.3B effective) ; + PLE = 4.65B (HF gguf total 4.63B; card 5.1B incl. ~0.45B encoders)
  official Q4_0 GGUF: 3.35 GB / 4.63B params = 5.79 bits/param on average
  if core+main emb are Q4_0 (4.5 bpw) = 1.29 GB, PLE would hold 2.06 GB = 7.0 bpw [D, unverified]
  Gemma 4 vendor table, same harness: E4B vs 26B-A4B AIME26 -45.8, MMLU-Pro -13.2, Tau2 -26.0
  E2B vs Gemma 3 27B (no think): AIME26 +16.7, LCB v6 +14.9, GPQA-D +1.0, MMLU-Pro -7.6, MMMLU -3.3
  MatFormer spec decoding: baseline 1.10/1.08x, MatLM 1.14/1.11x, +shared cache 1.16/1.14x -> extra 5.5% / 5.6%

== M5 narrow fine-tunes
  LoRA Land: best-FT-per-task 0.756 - GPT-4 0.661 = +0.095 ; mean FT 0.688 - GPT-4 = +0.027 ; Phi-2 FT 0.677 - GPT-4 = +0.016
  LoRA Land: mean base 0.301 -> mean FT 0.688 = +0.387 (abstract says 34 points)
  xLAM-2-8b BFCL v3 overall 72.83 - GPT-4o(Prompt) 72.08 = +0.75 ; multi-turn 69.25 - 47.62 = +21.63
  xLAM-2-1b BFCL v3 overall 58.90 - DeepSeek-V3 58.55 = +0.35 ; non-live AST 76.23 - GPT-4o 87.42 = -11.19
  tau-bench overall: xLAM-2-1b 21.8, 3b 38.2, 8b 46.7 vs GPT-4o 52.9 -> -31.1, -14.7, -6.2
```

---

### GF-8 Sources (all fetched 2026-12-15 unless noted)

**M1, harness variance**
- 2505.09388: Qwen3 Technical Report (May 2025), Tables 7 and 19, evaluation settings.
- 2509.24945 v3: MobileLLM-R1 (Sep 2025), Table 9.
- 2510.25741: Ouro, Scaling Latent Reasoning via Looped LMs (Oct 2025), Tables 9 and 17.
- 2601.08584: Ministral 3 (Jan 2026), Table 2.
- 2608.18171: Looped tool calling (Aug 2026), Table 1.
- 2504.07086 v2: Hochlehnert et al., "A Sober Look at Progress in Language Model Reasoning" (Apr 2025, v2 Oct 2025). §3 Figs. 2, 4 and 10; Takeaways 3 and 6; §4 best practices; App. Figs. 20–21.

**M2, junk data and source tags**
- 2404.05405: Allen-Zhu & Li, Physics of LMs Part 3.3 (Apr 2024), §10 Results 10–12, App. E.
- 2501.01956 v3: Gao et al., MeCo, "Metadata Conditioning Accelerates Language Model Pre-training" (2025-01-03, v3 2025-06-27).
- 2505.16570 v2: Fan, Sabolčec & Jaggi, "URLs Help, Topics Guide: Understanding Metadata Utility in LLM Training" (May 2025, v2 Nov 2025).

**M3, looping**
- 2611.31094 v3: "Unlocking the Power of Loops in Pretrained LLMs with Loop Residuals" (LoopRes, Nov 2026), Table 6, App. C.3 / Table 15.
- 2610.42030: Sukthanker & Cameron, "There Is No Free Loop: When Does Looping a Trained Model Pay for Its Inference Compute?" (2026-10-30), Tables 2–5, §4, App. B.3.
- 2609.35748: You et al., "Improving Test-Time Scaling with Adaptive Looped Transformers" (TaH2, 2026-09-28), Tables 1 and 3, Fig. 1.
- 2609.01343 v3: Wang et al., "SMELT: Scaling Laws for Compute-Matched MoE Looped Transformers" (2026-09-01, v3 2026-09-11), §3–4.
- 2610.25004 v2: Chen et al., "UpLoop: Upcycling Large Language Models with Gated Loop" (2026-10-18, v2 2026-11-29).
- 2610.00673: "Closing the Loop: Practical Training Recipes for Looped Language Models" (Oct 2026), related work and references.
- 2604.21106 v4: Schwethelm et al., "How Much Is One Recurrence Worth? Iso-Depth Scaling Laws for Looped Language Models" (Apr 2026, v4 Oct 2026). Abstract only [U].
- 2605.23872: Chen et al., "Training-Free Looped Transformers" (2026-05-22). Abstract only [U].

**M4, MatFormer and PLE**
- 2310.07707 v2: Devvrit, Kudugunta et al., "MatFormer: Nested Transformer for Elastic Inference" (2023-10-11, v2 2024-12-15). §3, §4.1, Table 2, App. B.3–B.4.
- https://huggingface.co/blog/gemma3n: Gemma 3n release blog (2025-06-26).
- Hugging Face API `api/models/google/gemma-3n-E2B-it` and `-E4B-it`: licence gemma, gated manual; the model cards themselves are gated (401).
- https://huggingface.co/google/gemma-4-E2B-it and `-E4B-it`: model cards (repos created 2026-03-02), `config.json`, HF API (licence apache-2.0, not gated).
- https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf and `-E4B-it-qat-q4_0-gguf`: cards and HF API file sizes (repos created 2026-05-01).
- llama.cpp master (ggml-org/llama.cpp, raw files fetched 2026-12-15): `src/llama-arch.cpp` l.66–68 and l.1241; `src/llama-model.cpp` l.1968–1970 and l.2017–2020; `src/llama-model-loader.cpp` l.1374.

**M5, narrow fine-tunes**
- 2405.00732: Zhao et al., "LoRA Land: 310 Fine-tuned LLMs that Rival GPT-4" (Apr 2024), §5, Table 5.
- 2504.03601 v4: Prabhakar et al., "APIGen-MT: Agentic Pipeline for Multi-Turn Data Generation via Simulated Agent-Human Interplay" (2025-04-04, v4 2025-07-19), Tables 1 and 2, §4.
- Hugging Face API `Salesforce/xLAM-2-1b-fc-r`, `xLAM-2-3b-fc-r` (cc-by-nc-4.0) and dataset `Salesforce/APIGen-MT-5k` (cc-by-nc-4.0).

**Not checked [U]**
- Gemma 3n benchmark table (gated card).
- Gemma 4 QAT-vs-bf16 quality.
- The tensor types inside the official Gemma 4 GGUF (CDN host blocked).
- CPU and iGPU decode speed of Gemma 4 E2B in llama.cpp.
- The full texts of 2604.21106 and 2605.23872.
- Whether Gemma 4 E-series is MatFormer-nested.
