# Scaling maths: a quantitative model for a 1–2B app model

Dimension: **scaling-math**. Research date: 2026-12-15. Author: research subagent. I did not change the repository.

This file puts the other intel files into one set of numbers. It covers:
- the scaling laws that apply to a 1–2B model;
- memory and speed for each hardware tier;
- a training cost model with three budget tiers;
- a forecast of the expected gain, with the uncertainty shown.

It builds on the sibling files and does not repeat them: `architecture-capacity.md`, `benchmarks-honesty.md`, `distillation.md`, `rl-verifiable.md`, `test-time-compute.md`, `../training.md`, `../long-context.md` and `../models2026/selection.md`.

**Evidence labels**

| Label | Meaning |
|---|---|
| **[AR]** | Authors report. I read the number in the primary paper or model card this session. |
| **[AR-S]** | Authors report, verified in a sibling file's fact-check. The sibling file is named. |
| **[IR]** | Independent reproduction or replication by a different group. |
| **[OD]** | Our derivation. The arithmetic is in `work-scaling-math/scripts/model.py` and `scripts/extra.py`. The full output is in `work-scaling-math/model_out.txt` and `extra_out.txt`. Every number marked [OD] comes from a run of those scripts. |
| **[UV]** | Unverified: a search snippet, prior knowledge, or a host that could not be reached. |

Every forecast in §5 is a planning prior built from cited evidence. None of them is a measurement.

---

## 0. Answer first

**1. A 2B model cannot beat a 20B-class model on raw general intelligence in this budget range.** Three independent laws point the same way.
- **Pretraining loss.** Under both Chinchilla fits, a 2B model has a parameter term A/N^α of 0.280 nats. A 21B model has 0.125. That leaves a gap of about 0.154–0.157 nats that more data cannot close [OD from 2203.15556 and 2404.10102].
  - Under the Epoch refit, no amount of data lets a 2B model reach even a Chinchilla-optimal 21B model.
  - Under Hoffmann's fit, the 2B model needs about 22.9T tokens, or 11,400 tokens per parameter [OD].
- **Stored knowledge.** A 2B model stores at most about 0.47 GB of facts. A 21B model can store about 5.25 GB, at 2 bits per parameter [AR 2404.05405, Result 1].
- **RL efficiency.** RL compute buys about 4–5× less per doubling at 2B than at 32B.
  - k(2B) = 0.0179, so each compute doubling removes 1.23% of the remaining error.
  - k(32B) = 0.0958, so each doubling removes 6.42% [OD from 2509.25300 constants].
  - In the same study, RL-tuned 1.5B models reach 0.138 on held-out math. RL-tuned 14B models reach 0.488 [AR 2509.25300, Table 4].

**2. A 1–2B model can beat a *prompted* 20B-class model on the app's own tasks, and probably will at the $3,000 tier.**
- Our Monte Carlo forecast gives P(beat prompted gpt-oss-20b on the in-app suite) as follows [OD, §5]:

  | Budget | P(beat) | Our median (p10–p90) | Prompted 20B median |
  |---|---|---|---|
  | $300 | 0.34 | 56% (47–65) | 60% |
  | $3,000 | 0.80 | 69% (59–77) | 60% |
  | $30,000 | 0.93 | 75% (65–83) | 60% |

- These depend on two baseline priors we cannot yet measure: 45% for the prompted 2B and 60% for the prompted 20B.
- Against a 20B model **fine-tuned on the same data**, P(beat) is only 0.02–0.04. That is the fair control from `benchmarks-honesty.md` §5.3.
- The honest headline is therefore "domain specialisation beats general size on our tasks". It is not "small beats big".

**3. On fixed general benchmarks, the outcome depends mostly on which base we pick, not on what we spend.**
- Start from MiniCPM5-2B, which already matches gpt-oss-20b on GPQA-D (70.2 vs 71.5) and beats it on IFBench (66.3 vs 65.1). At $3,000 we then forecast [OD]:
  - P(beat) on IFBench 0.89;
  - P(beat) on BFCL v4 0.92, against Qwen3.6-35B-A3B at 65.0;
  - GPQA-D a coin flip, P = 0.43.
- Start from Qwen3.5-2B and P(beat) is about 0.00–0.15 on all of these.
- MMLU-Pro and competition maths stay out of reach at every tier (P ≤ 0.01).

**4. Memory and speed favour a hybrid-attention 2B model, not a dense one.** At 32k context [OD]:

| Model | KV per token | KV at 32k (f16) | Weights (Q4_K_M) | Total with buffers |
|---|---|---|---|---|
| Qwen3.5-2B | 12 KiB | 0.40 GB | 1.34 GB | 2.16 GB |
| Qwen3-4B-2507 (dense) | 144 KiB | 4.83 GB | — | 7.73 GB |

- Decode is bandwidth-bound. Our calibrated roofline gives these decode rates for Qwen3.5-2B Q4_K_M, in tokens per second at no context / at 32k [OD, calibrated on llama.cpp #4167 and #15013]:

  | Hardware | Decode tok/s |
  |---|---|
  | Worst-case laptop | 16 / 12 |
  | Apple M1 | 41 / 31 |
  | RTX 4050 Laptop | 125 / 96 |

- Prefill is the real limit on a CPU. On the worst-case laptop, an 8k prompt takes about 134 s and a 32k prompt about 645 s [OD].
- gpt-oss-20b decodes only about 1.6× slower than a 2B model on a 16 GB Mac, because it is an MoE with 3.6B active parameters. But it needs 12.7 GB of weights, so it is excluded from the default tiers.

**5. Training a 2B model is cheap. The money goes on data generation, RL rollouts and evaluation, not on SFT FLOPs.**
- At 35% MFU, one H100 trains about 109M tokens per hour of 1.9B SFT. That is about $23 per billion tokens at $2.50/h [OD].
- What each tier buys:
  - **$300 ≈ 120 H100-hours.** About 0.3B synthetic task tokens, a 3-epoch SFT run, and about 2.5×10⁵ short RL rollouts.
  - **$3,000 ≈ 1,200 H100-hours.** Adds on-policy distillation (OPD), about 10⁶ RL rollouts, quantisation-aware distillation (QAD) for the shipped quant, and a 0.8B inline model.
  - **$30,000 ≈ 12,000 H100-hours.** Adds about 100B tokens of mid-training, RL of ProRL scale, and a 4B agent tier.
- For scale, the vendor's pretraining of a 2B model on 36T tokens alone is about 345,000 H100-hours (≈ $0.86M) [OD]. Our budgets cannot reproduce that, so we must post-train a 2026 base and not pretrain one.

**6. Recommendation: run a $300 pilot, then spend about $3,000.**
- Make it a go/no-go gate: the pilot must show an in-domain gain of at least 8 pp on the pre-registered app suite.
- Go to $30,000 only if the $3,000 run is still gaining at its last checkpoint and a 4B agent tier is wanted. Our forecast says $30,000 adds about 6 pp in-domain over $3,000 and changes no general-benchmark verdict.
- Spend about 30% of any tier on evaluation, seeds and contamination checks.
- Ship QAD or Q5_K_M/Q6_K, never plain Q4 post-training quantisation (PTQ), for the agent tier. The measured Q4 loss on agentic tasks is 9–26 points [AR-S], and the PTQ penalty grows with how far past compute-optimal the base was trained (over-training) [AR 2411.04330; IR 2411.17691].

---

## 1. Scaling laws relevant to a 1–2B model

### 1.1 Summary table

| Law | Form | Fitted on | Prediction for us | Label |
|---|---|---|---|---|
| Chinchilla (Hoffmann) | L = E + A/N^α + B/D^β; E 1.69, A 406.4, B 410.7, α 0.34, β 0.28 | 70M–16B, ≤500B tokens | 2B parameter-term floor 0.280 vs 21B 0.126 | [AR] 2203.15556; [OD] |
| Chinchilla (Epoch refit) | same form; E 1.8172 (SE 0.03), A 482.01 (124.58), B 2085.43 (1293.23), α 0.3478 (0.02), β 0.3658 (0.02) | Hoffmann's Fig. 4 data, re-extracted | a 2B cannot match a Chinchilla-optimal 21B at any D | [IR] 2404.10102; [OD] |
| Inference-aware | argmin 6N·D_tr + 2N·D_inf at fixed loss | 47 MPT models, 150M–6B, up to 10,000 tok/param | at 10¹²–10¹³ lifetime inference tokens, the optimum moves to 1.1–2.0B trained on 0.5–1.9T tokens | [AR] 2401.00448; [OD] |
| Over-training | L(C,M) = E + (a·M^η + b·M^−η)·C^−η, M = D/N; Err = ε − k·e^(−γL) | 0.011–6.9B, M up to 640 | small, heavily over-trained bases behave predictably in loss; downstream error is noisier | [AR] 2403.08540 |
| Knowledge capacity | ≈ 2 bit/param at 1,000 exposures, ≥ 1 at 100; int4 cuts it by more than 2× | GPT-2 family 1M–0.5B, synthetic bios | 1.9B ≈ 0.47 GB of facts vs 21B ≈ 5.25 GB | [AR] 2404.05405 |
| Memorisation capacity | ≈ 3.6 bits/param (α = 3.64) | GPT-family on random data | same order: storage is per parameter | [AR] 2505.24832 |
| Distillation | L_S = L_T + L_T^−c0 (1 + (L_T/(L̃_S d1))^(1/f1))^(−c1 f1) (A'/N^α' + B'/D^β')^γ' | 143M–12.6B, C4, L_S > 2.3 | 2B: Δ −0.234 nats at 10¹⁰ tokens, −0.043 at 10¹¹, ≈ 0 at ≥ 10¹² | [AR] 2502.08606; [OD] (matches sibling) |
| RL compute (ScaleRL) | R_C = R_0 + (A − R_0)/(1 + (C_mid/C)^B) | 8B dense, 17B×16 MoE; GB200; math | 500 GB200-h gets only 4.2% of the asymptotic gain at 8B. Transferred to a 2B with short rollouts: C_mid ≈ 178 H100-h (low confidence) | [AR] 2510.13786; [OD] |
| RL compute and size | log L = −k(N) log X + E(N), with k(N) = K_max/(1 + N0/N) | Qwen2.5 0.5–72B, math | 2B: 1.23% of remaining error per doubling; 32B: 6.42% | [AR] 2509.25300; [OD] |
| Agentic RL data | per-axis power laws; α_E > α_T > α_τ | Qwen3-4B/8B/14B, Llama-3.1-8B, Qwen2.5-7B | spend on environment diversity, then on task count, and least on more rollouts per task | [AR] 2610.23946 |
| Test-time compute | coverage c(k) ≈ exp(a·k^b); compute-optimal TTC beats best-of-N with ~4× less compute; small model + TTC beats a model ~14× larger on easy/medium questions only | PaLM 2-S*, Gemma, Llama, Pythia | useful only with real verifiers; parallel samples are nearly free on a GPU (k* ≈ 40–70) and cost real time on a CPU (k* ≈ 4) | [AR] 2407.21787, 2408.03314, 2408.00724; [OD] |
| T² (train + test) | L = E + A/N^α + B/D^β + G/k^γ | 5M–901M checkpoints | repeated sampling makes extreme over-training optimal | [AR] 2604.01411 |
| Kinetics | eFLOPs = C_comp + C_mem·I | Qwen3 0.6–32B, serving at large batch | at batch 1 on a device, weight reads dominate; KV matters only for full-attention small models | [AR] 2506.05333; [OD] |
| Precision | δ_PTQ = C_T·(D^γD/N^γN)·e^(−P_post/γ_post) | ≤ 1.7B, ≤ 26B tokens | 2B models take 2.21× the PTQ penalty of 20B models at equal D; extreme over-training makes it worse | [AR] 2411.04330; [IR] 2411.17691; [OD] |
| QAT | δ_W4A4 falls with N, rises with D and with group size; the optimal QAT fraction rises with compute | 74M–2.2B | QAT/QAD is worth more for over-trained small bases | [AR] 2505.14302, 2509.22935 |
| Densing | ln ρ_max = A·t + B; A ≈ 0.0073/day (doubling ≈ 95 days) | open models 2023–2024 | a 10× parameter gap closes in about 10.4 months | [AR] 2412.04315; [OD] |
| Observational | σ⁻¹(E_m) ≈ β·log C + α; 3 PCs explain ~97% (PC-1 ~80%) | 77 public models | combine gains on a logit scale; broad ability is low-dimensional | [AR] 2405.10938 |

### 1.2 Chinchilla and the capacity floor

**Formula.** L(N, D) = E + A/N^α + B/D^β, where N is parameters and D is training tokens.

**Constants** [AR 2203.15556 §D.2; IR 2404.10102]:
- **Hoffmann, Approach 3:** E = 1.69, A = 406.4, B = 410.7, α = 0.34, β = 0.28.
- **Epoch replication:** E = 1.8172, A = 482.01, B = 2085.43, α = 0.3478, β = 0.3658.

**The replication disagrees with the original.** The Epoch group says Hoffmann's fit cannot have produced the paper's own token-to-parameter ratios. They report that the confidence intervals Hoffmann published are implausibly narrow, because the optimizer stopped early. Their refit is consistent with about 20 tokens per parameter [IR 2404.10102].

**Validity.** Both fits used dense transformers from 70M to 16B parameters on MassiveText. Our bases are trained at 10,000–20,000 tokens per parameter, far outside that range. Use these fits for direction only, not for absolute values.

**Predictions** [OD, `model_out.txt` §1]:

| Quantity | Hoffmann | Epoch |
|---|---|---|
| Parameter term A/N^α: 2B / 21B | 0.2796 / 0.1257 | 0.2806 / 0.1239 |
| Floor gap that no amount of data removes | 0.154 nats | 0.157 nats |
| Compute-optimal tokens/param at C = 4.8×10²⁰ | 46.6 | 22.0 |
| Data a 2B needs to match a 21B at 20 tok/param (L = 2.044 / 2.058) | 2.29×10¹³ tokens (11,429 tok/param) | unreachable |
| Data a 2B needs to match a 21B at 200 tok/param | unreachable | unreachable |

**Reading.** Modern 2B bases (Qwen3 class: 36T tokens) sit at about 19,000 tokens per parameter. Under Hoffmann's fit, that is just enough to match a *2023-style, Chinchilla-optimal* 20B model in loss, and no more. A 2025–2026 20B-class model is itself over-trained, so it keeps a lead of about 0.15 nats.

This is the formal version of the "densing" observation in §1.9: the most a small model can do is match an *older* large model.

### 1.3 Inference-aware and over-training laws

**Sardana and Frankle** (2401.00448, 31 Dec 2023) [AR]:
- **Objective.** Minimise 6N·D_tr + 2N·D_inf at a fixed loss. The cost version uses MFUs: training 50%, input 50%, generation 1%.
- **Data.** 47 MPT models from 150M to 6B parameters, trained at up to 10,000 tokens per parameter for 150M models and up to 1,000 for larger ones. They found no saturation.
- **Their caveat.** A fit on data at ≤ 100 tokens per parameter overestimates what extra data is worth. Their Table 1 refits:

  | Fit | α | β | A | B | E |
  |---|---|---|---|---|---|
  | ≤ 100 tok/param | 0.08 | 0.13 | 7.199 | 25.97 | 0.17 |
  | All data | 0.18 | 0.24 | 33.66 | 138.9 | 1.45 |

**Our use** [OD, Hoffmann form, matching the loss of a Chinchilla-optimal 7B model, L = 2.184]:

| Lifetime inference tokens | Optimal N | Training tokens | Tokens/param |
|---|---|---|---|
| 0 | 3.98B | 0.22T | 56 |
| 10¹¹ | 3.31B | 0.27T | 82 |
| 10¹² | 2.00B | 0.53T | 268 |
| 10¹³ | 1.10B | 1.87T | 1,704 |
| 10¹⁴ | 0.72B | 8.46T | 11,684 |

- **What 10¹²–10¹³ tokens means.** That is the scale of a desktop app with 10⁵ users, each generating about 30–300k tokens a day for a year.
- **The vendors have already made this choice.** Qwen3.5-2B, MiniCPM5-2B and LFM3-1.7B are all heavily over-trained.
- **Implication for us.** Pick the *most over-trained* 2026 base whose licence we can use. Do not pretrain our own.

**Gadre et al.** (2403.08540, Mar 2024) [AR]:
- **Formulas.** L(C, M) = E + (a·M^η + b·M^−η)·C^−η, and downstream error Err(L) = ε − k·exp(−γL).
- **Result.** From runs using 300× less compute, they predicted a 1.4B model trained on 900B tokens (M = 640, 32× over-trained) with a relative error of 0.7% on C4 loss and 3.6% on average downstream error.
- **Caveat.** Individual downstream tasks are much noisier than that average. Loss is predictable; a specific benchmark is not.

### 1.4 Knowledge capacity: why knowledge benchmarks will not close

**Allen-Zhu and Li** (2404.05405, Apr 2024) [AR]:
- **Result 1.** At least 2 bits per parameter after 1,000 exposures, and never above about 2.3.
- **Result 4.** With 100 exposures, the capacity ratio is still ≥ 1 bit per parameter, across GPT-2 models from 1M to 0.5B.
- **Result 8.** int8 quantisation has a negligible effect on capacity. int4 "reduces their capacity by more than 2x".
- **Result 9.** "MoE is nearly fully efficient in storing knowledge", using all its parameters despite sparsity.
- **Results 10 and 12.** Junk data slows knowledge learning. A domain token at the start of useful data restores most of the capacity.

**Morris et al.** (2505.24832, May 2025) [AR]: unintended memorisation plateaus at about 3.6 bits per parameter, with α = 3.64 for GPT models trained in half precision.

**Our arithmetic** [OD]:

| Model | 1 bit/param | 2 bit/param |
|---|---|---|
| 1.9B | 0.24 GB | 0.47 GB |
| 4B | 0.50 GB | 1.00 GB |
| gpt-oss-20b, 21B total | 2.62 GB | 5.25 GB (MoE counts total parameters, by Result 9) |

- At int4 PTQ, a 1.9B model falls below about 0.24 GB. That assumes Result 8 transfers to GGUF k-quants; their group scales may lose less [UV].

**Implications:**
- Knowledge-heavy benchmarks (SimpleQA, MMLU-Pro) cannot be won by post-training.
- The user's own data arrives by retrieval at inference time, so for in-app tasks knowledge is not the bottleneck.
- `benchmarks-honesty.md` §3.5 confirms empirically that factual knowledge is where the gap is widest. gpt-oss-20b itself scores only 6.7 on SimpleQA [AR-S].

### 1.5 Distillation scaling law (Busbridge et al., 2502.08606, Feb 2025)

**Supervised law.** L(N, D) = E + (A/N^α + B/D^β)^γ, with E = 1.220, A = 3355, B = 18186, α = 0.408, β = 0.431, γ = 0.452.

**Distillation law.** The student's loss is

L_S = L_T + L_T^−c0 · (1 + (L_T/(L̃_S·d1))^(1/f1))^(−c1·f1) · (A'/N^α' + B'/D^β')^γ'

where:
- L_T is the teacher's cross-entropy;
- L̃_S is the student's supervised loss at the same N and D.

The constants are A' = 2243, B' = 24181, α' = 0.321, β' = 0.637, γ' = 0.764, c0 = 2.549, c1 = 522.6, f1 = 0.090, d1 = 1.315 [AR, Table 6].

**Validity.** C4; students from 143M to 12.6B; fitted only where the student's loss L_S > 2.3. The authors' conclusions:
- "Supervised learning always outperforms distillation given enough student compute or tokens."
- With an existing teacher, distillation wins "up to a compute level that scales predictably with student size".

**Reproduction** [OD; matches `distillation.md` §6 to the third decimal]. Best distillation advantage Δ = L_distil − L_supervised, choosing the best teacher:

| Student | 10¹⁰ tokens | 10¹¹ | 10¹² | 4×10¹² |
|---|---|---|---|---|
| 1.5B | −0.217 (L_T 1.635) | −0.039 | −0.006 | +0.001 |
| 2.0B | −0.234 (L_T 1.600) | −0.043 | −0.007 | +0.001 |

**What this means for us:**
- Logit distillation as a *pretraining* strategy is worth nothing at the 36T-token scale of our bases.
- The value of distillation for us lies in *post-training on a narrow distribution* (≤ 10⁹ tokens of app tasks). That is the regime where Busbridge predicts the largest gains.
- The capability-gap literature adds a caution. Teacher size saturates around the student's size [AR-S 2609.32722, `distillation.md`]. Small students struggle to learn from very strong reasoners [AR 2502.12143, "Mix Distillation"].
- Hence: use a mid-sized teacher, or mix long and short chain-of-thought (CoT).
- OPD is the cheaper form. For Qwen3-8B it beat RL by +6.8 on AIME'24 and +10.0 on AIME'25, using 1,800 vs 17,920 GPU-hours [AR-S 2505.09388 Table 21, `distillation.md`, `rl-verifiable.md`].
- OPD supervision saturates along the trajectory. Stochastic-horizon OPD cuts nominal generation cost by about 42.6% (H0 = 1,024, H_max = 7,168, α = 0.5) [AR 2611.20687 §4].

### 1.6 RL compute scaling

**ScaleRL** (2510.13786, Oct 2025) [AR]:
- **Formula.** R_C − R_0 = (A − R_0) / (1 + (C_mid/C)^B), with C in GB200 GPU-hours. The project used more than 400,000 GPU-hours in total.
- **Table 1 (subset):**

  | Run | C_mid | B | A |
  |---|---|---|---|
  | ScaleRL 8B | 2,542 | 1.92 | 0.610 |
  | 32k generation length | 11,272 | 1.89 | 0.645 |
  | Scout 17B×16 MoE | 4,242 | 1.65 | 0.710 |
  | batch 2,048 | 10,909 | 1.70 | 0.645 |
  | math+code, code | 1,675 | 1.09 | 0.615 |

- **Noise and fit.** Seed noise is about ±0.02 on A. The FP32 LM-head fix alone raised A from 0.52 to 0.61. A power-law fit predicted A = 1.0, which is wrong; the sigmoid gave 0.645. Fits start after about 1.5k GPU-hours.
- **Bigger models have higher asymptotes.** Scout reaches A = 0.71 against 0.61 for the 8B.

**Prediction** [OD]. Fraction of the asymptotic gain reached by the 8B run:

| GB200-hours | 50 | 200 | 500 | 1,000 | 2,542 | 5,000 | 10,000 |
|---|---|---|---|---|---|---|---|
| Fraction | 0.1% | 0.8% | 4.2% | 14.3% | 50% | 78.6% | 93.3% |

**Transfer to our setting** [OD, low confidence]:
1. Scale C_mid by the compute per rollout: 8B × 12,288 tokens against 2B × 1,500 tokens gives a ratio of 32.8×.
2. So C_mid ≈ 78 GB200-h ≈ 178 H100-h, assuming GB200 ≈ 2.3× an H100 in dense BF16.
3. The fraction of the asymptote reached is then:

| H100-hours spent on RL | 60 | 120 | 600 | 1,200 |
|---|---|---|---|---|
| Fraction | 11% | 32% | 91% | 97% |

- The asymptote A itself is *lower* for a smaller model, so this tells us *when* RL saturates, not how high it goes.

**Size and efficiency, Tan et al.** (2509.25300, Sep 2025) [AR]:
- **Formula.** log L = −k(N)·log X + E(N), with L = 1 − R/R_max and k(N) = K_max/(1 + N0/N).
- **Data.** Qwen2.5 from 0.5B to 72B, RL on guru-RL-92k math, evaluated on 500 held-out in-domain problems.
- **Fits.**

  | Fit | K_max | N0 | R² |
  |---|---|---|---|
  | Base, intra-model | 0.135 | 13.1B | 0.996 |
  | Base, inter-model | 0.152 | 17.4B | — |
  | Instruct, intra-model | 0.128 | 17.3B | — |
  | Llama-3 Instruct | 0.089 | 11.3B | — |

- **Findings.** Larger models are more compute- and data-efficient; the gain saturates; reusing data is nearly as effective as new data.

| Model size (Base intra fit) | k | Error removed per doubling | After 10 doublings (1,000×) |
|---|---|---|---|
| 0.5B | 0.0050 | 0.34% | 3.4% |
| 1.5B | 0.0139 | 0.96% | 9.2% |
| 2B | 0.0179 | 1.23% | 11.7% |
| 4B | 0.0316 | 2.17% | 19.7% |
| 7B | 0.0470 | 3.21% | 27.8% |
| 32B | 0.0958 | 6.42% | 48.5% |

[OD]

**Table 4, held-out math pass@1** [AR]:

| Model | 0.5B | 1.5B | 3B | 7B | 14B | 32B | 72B |
|---|---|---|---|---|---|---|---|
| Qwen2.5-Instruct, RL-tuned | .078 | .138 | .216 | .380 | .488 | .590 | .617 |
| Qwen2.5-Base, RL-tuned | .070 | .116 | .182 | .338 | .450 | .540 | .607 |

- **Other models on the same set:** Qwen3-0.6B .178, Qwen3-1.7B .288, Qwen3-4B .418, Qwen3-8B .366, gpt-oss-20b .556.
- **Reading.** Vendor distillation narrows the gap. Qwen3-1.7B at .288 beats RL-tuned Qwen2.5-3B at .216. But even then a 1.7B trails gpt-oss-20b by 27 points on general held-out maths.

**Agentic RL data axes** (2610.23946, Oct 2026) [AR]:
- Exponents are ordered environment > task > trajectory at every size tested.
  - Qwen3-8B, math+code: α_E = 0.41 ± 0.03, α_T = 0.26 ± 0.02, α_τ = 0.11 ± 0.02.
  - Qwen3-4B, GRPO, math+code: 0.38 / 0.23 / 0.10.
  - Qwen3-4B, SWE: 0.36 / 0.21 / 0.09.
  - Qwen3-4B, web: 0.43 / 0.26 / 0.12.
- At equal tokens and FLOPs, two splits of the same data budget differed by 14 pp of success.
- **Implication.** Our app has many naturally distinct environments: sheets, databases, finance, tasks and documents, each with its own Rust engine. Build many environment variants. Do not sample many rollouts per task.

**Low-data RLVR** (2604.18381, Apr 2026) [AR]:
- **Setup.** Qwen3-4B with LoRA r64, on 4×A100 for 5–12 h, i.e. 20–48 A100-hours. Tasks were procedurally generated (counting, graph, spatial).
- **Mean test accuracy** (Table 2):

  | Task | Base | After RL |
  |---|---|---|
  | Counting, mixed | 31.3 | 44.2 (100 samples) |
  | Spatial, mixed | 26.1 | 56.6 |
  | Counting, easy only, 100 samples | 31.3 | 21.9 (collapse) |

- Mixed difficulty is up to 5× more sample-efficient.
- **This is the right anchor for narrow app tasks.** In-domain RL gains of +13 to +30 pp are cheap. Single-difficulty curricula can collapse.

**Counter-evidence:**
- **Zheng et al.** (2610.33420, Oct 2026), actor-critic RL in Starpilot and Craftax, not LLMs: they "argue against the existence of scaling laws for arbitrary RL environments". They found non-monotonic compute-optimal sizes and ray interference [AR]. So RL fits do not transfer across environments, and each new app environment needs its own pilot curve.
- **Yue et al.** (2504.13837, Apr 2025): RL with verifiable rewards (RLVR) narrows pass@k at large k compared with the base model [AR-S `rl-verifiable.md`].
- **2609.37326:** OPD never exceeded the student's own pass@n (27 of 27 cases) [AR-S `distillation.md`].
- **Together:** post-training sharpens what the base can already do. It does not add capacity.

### 1.7 Test-time scaling

**Snell et al.** (2408.03314, Aug 2024) [AR]:
- Compute-optimal TTC beats best-of-N with about 4× less compute.
- In a FLOPs-matched comparison, a small model plus TTC beats a model about 14× larger on easy and medium questions, but not on the hardest.
- The trade-off depends on R = inference tokens / pretraining tokens; they tested R = 0.16, 0.79 and 22. Model: PaLM 2-S* on MATH.

**Large Language Monkeys** (2407.21787, Jul 2024) [AR]:
- Coverage follows an exponentiated power law in k.
- Results:
  - SWE-bench Lite: 15.9% → 56% at 250 samples;
  - Gemma-2B on CodeContests: 0.02% → 7.1% at 10k samples;
  - Pythia-160M on MATH: pass@10k of 57% (0.27% at pass@1).
- **The key limit.** Majority voting and reward models plateau beyond about 100 samples. Coverage gains turn into accuracy only with an exact verifier.

**Wu et al.** (2408.00724) [AR]: smaller models are compute-optimal at low inference budgets. Llemma-7B is competitive with 34B at lower compute, using tree search (REBASE).

**T² scaling** (2604.01411, Apr 2026) [AR]:
- **Formula.** L(N, D, k) = E + A/N^α + B/D^β + G/k^γ, with training budget 6ND and inference budget 2Nk.
- **Claim.** Extreme over-training becomes optimal and survives post-training.
- **Caveat.** Checkpoints span only 5M–901M parameters, and pass@k assumes an oracle verifier.

**Kinetics** (2506.05333, Jun 2025) [AR]:
- **Formula.** eFLOPs = C_comp + C_mem·I. They argue that small models are overrated for test-time scaling, because attention and KV access dominate at large serving batch.
- **They drop the parameter-access cost**, which is reasonable for large-batch serving.

**Our check at batch 1 on a device** [OD]. Bytes read per decoded token at 32k context (f16 KV):

| Model | KV bytes / weight bytes | KV share of all bytes |
|---|---|---|
| Qwen3.5-2B | 0.403 / 1.34 GB | 23% |
| MiniCPM5-2B | 1.41 / 1.56 GB | 47% |
| Nanbeige4.3-3B (two passes of the weights) | 5.9 / 5.58 GB | 51% |
| Qwen3-4B-2507 (dense) | 4.83 / 2.5 GB | 66% |

- Kinetics' warning applies to long chain-of-thought on *full-attention* small models. Hybrid models (Qwen3.5, LFM3) largely escape it.

**Parallel sampling on a device** [OD, `extra_out.txt`]:
- A decode step costs max(weight-read time, k × matmul time). So k samples are almost free up to a crossover k* = weight-read time ÷ per-sequence compute.
- For Qwen3.5-2B Q4_K_M, using the effective prefill TFLOPS:

  | Hardware | Weight read per step | k* | Aggregate tok/s at k = 4 |
  |---|---|---|---|
  | Worst-case CPU | 62 ms | ≈ 4 | 64 |
  | DDR5 laptop | 24 ms | ≈ 5 | 166 |
  | Apple M1 | 24.5 ms | ≈ 14 | 163 |
  | Apple M4 | 14.5 ms | ≈ 16 | 276 |
  | RTX 4050 Laptop | 8.0 ms | ≈ 68 | 499 |
  | RTX 3060 Laptop | 4.9 ms | ≈ 43 | 822 |

- This is optimistic: batch-k decode matmuls are less efficient than prefill at batch 512. On a CPU, treat k ≈ 2–4 as the practical limit.
- **Implication.** Best-of-k against the Rust engines (formula evaluates, query returns rows, schema validates) is cheap on the GPU tier and costs real latency on the CPU tier.

### 1.8 Precision and quantisation-aware scaling

**Kumar et al.** (2411.04330, Nov 2024) [AR]:
- **Formula.** L = A·N_eff^−α + B·D^−β + E + δ_PTQ, with δ_PTQ = C_T·(D^γD / N^γN)·e^(−P_post/γ_post).
- **Constants (Appendix K):** γ_D = 0.5068, γ_N = 0.3439, C_T = 0.0598.
- **Validity.** Fitted on ≤ 1.7B parameters and ≤ 26B tokens. The authors warn that the constants are "unlikely to be useful" across setups.
- **Trend** [OD, extrapolated far outside the fit; direction only]:
  - At equal D, the PTQ penalty of a 2B model is (20/2)^0.3439 = 2.21× that of a 20B model.
  - A 1.9B model at 36T tokens sits at about 37.6× the penalty at the edge of the fitted region.
- **Independent confirmation** (2411.17691, Nov 2024, "Low-Bit Quantization Favors Undertrained LLMs") [IR]: over 1,500 checkpoints, "smaller models with extensive training tokens suffer significant QiD [quantisation-induced degradation]".

**QAT laws:**
- **2505.14302** [AR]: the W4A4 QAT error falls as the model grows, and rises with more training tokens and with coarser quantisation groups.
- **2509.22935** [AR]: "the loss-optimal ratio of QAT to FP training increases with the total amount of compute". It is predicted by a tokens-per-parameter-byte statistic (86M–2.2B models).
- **ParetoQ** (2502.02631) [AR]: below 4 bits, there is a learning transition between 2 and 3 bits. Ternary, 2-bit and 3-bit QAT "generally exceeds 4-bit" in the size–accuracy trade-off. This is P1 for us: llama.cpp CPU kernels for these formats are not our default.
- **2609.32902** (Sep 2026, models of 2.5M–50M) [AR]:
  - Ternary models keep as little as 6% of fp16 knowledge capacity under a cosine schedule. A WSD schedule (warm-up, stable, decay) with a 10% cool-down gives 2.7–4.3× more.
  - "The post-training quantization methods we tested recover no measurable capacity below 4 bits".

**Measured in our candidate family** [AR-S `benchmarks-honesty.md`]. Bolt-E2B, Qwen3.5-2B lineage, BF16 → Q4_K_M:

| Benchmark | BF16 | Q4_K_M | Loss |
|---|---|---|---|
| BFCL-v3 | 65.33 | 56.41 | −8.9 |
| RelyToolBench | 23.64 | 11.28 | −12.4 |
| Tau2 | 61.48 | 35.85 | −25.6 |

**Prediction.** For the agent tier, either:
- run QAD: distil the BF16 model into its own fake-quantised copy, as LFM3's QAD-Q4_0 and Gemma's QAT checkpoints do; or
- ship Q5_K_M/Q6_K.

Q6_K costs 1.64 GB against 1.34 GB, and decode on the worst-case laptop drops from 16 to 13 tok/s [OD].

### 1.9 Densing law and observational scaling

**Densing law** (2412.04315, Dec 2024) [AR]:
- **Formula.** ln ρ_max = A·t + B, with A ≈ 0.0073 per day and R² ≈ 0.93. Density doubles about every 95 days.
- The trend accelerated by about 50% after ChatGPT. Compressed (pruned or distilled) models are *less* dense than their parents.

**Prediction** [OD]:

| Parameter gap | Time to close |
|---|---|
| 2× | 3.1 months |
| 10× | 10.4 months |
| 11.7× (1.8B vs 21B) | 11.1 months |

- **Observed** [AR-S `benchmarks-honesty.md` §4.3]:
  - Qwen3.5-4B overtook gpt-oss-20b on MMLU-Pro after about 6.8 months.
  - MiniCPM5-2B matched it on GPQA after about 13 months.
- So a December 2026 2B model matches a late-2025 20B model. It does not match a December 2026 20B model.

**Observational scaling** (2405.10938, May 2024) [AR]:
- **Formula.** σ⁻¹(E_m) ≈ β·log C + α, with three principal components (PCs) explaining about 97% of benchmark variance and PC-1 about 80%.
- **How we use it:**
  - We add gains on the logit scale in §5.
  - Broad capability is low-dimensional. Narrow post-training moves one task. It cannot move PC-1, the "general intelligence" axis.

---

## 2. Memory and speed per hardware tier

### 2.1 Architecture facts from `config.json` (local copies fetched by siblings, re-read this session)

| Model | Layers (pattern) | Attention layers with their own KV | KV heads × head dim | Other state | Vocab |
|---|---|---|---|---|---|
| Qwen3.5-0.8B / 2B | 24: 18 Gated DeltaNet + 6 full | 6 | 2 × 256 | DeltaNet 16 heads × 128 × 128 fp32 per layer | 248,320, tied |
| Qwen3.5-4B / 9B | 32: 24 DeltaNet + 8 full | 8 | 4 × 256 | DeltaNet 32 V-heads × 128 × 128 | 248,320 |
| MiniCPM5-2B | 42, all full (`LlamaForCausalLM`) | 42 | 2 × 128 | — | 130,560, untied |
| LFM3-1.7B | 24: 13 conv + 6 full + 5 SWA (window 256) | 6 (+5 bounded) | 4 × 128 | conv cache L = 7 | 128,000, tied |
| gemma-4-E2B | 35: 28 sliding (512) + 7 full; last 20 share KV | 3 full + 12 sliding with their own KV | 1 × 512 (global) | per-layer embeddings (PLE) on the CPU | 262,144 |
| gemma-4-E4B | 42: 35 sliding + 7 full; last 18 share KV | 4 full + 20 sliding with their own KV | 2 × 512 (global) | PLE | 262,144 |
| Nanbeige4.3-3B | 22 × 2 loops | 44 (each loop keeps its own KV) | 8 × 128 | — | 166,144, untied |
| MiniCPM5-15B-A2.5B | 28, MoE (16 of N experts active) | 28 | 2 × 128 | — | 130,560 |
| Qwen3-4B-2507 (dense reference) | 36 full | 36 | 8 × 128 | — | 151,936 |
| gpt-oss-20b (reference) | 24, alternating sliding (128) / full | 12 full | 8 × 64 | — | [UV]: config from prior knowledge, not fetched |

Sources:
- configs under `research/dl/` and `research/models2026/dl{4,5,6,7,8}/`;
- the Gemma KV-sharing positions were checked from `layer_types` and `num_kv_shared_layers` [OD].

### 2.2 KV cache and total memory at 4k, 32k and 128k

**Method.**
- KV per token = 2 × (attention layers with their own KV) × KV heads × head dim × 2 bytes, at f16.
- q8_0 KV is 8.5/16 of the f16 size.
- Totals add 0.4 GB of compute buffers.

[OD, `model_out.txt` §8]

| Model | KV B/token (f16) | KV 4k | KV 32k | KV 128k | Constant state | Q4 weights (GB) | Total @32k, f16 KV | Total @128k, q8_0 KV |
|---|---|---|---|---|---|---|---|---|
| Qwen3.5-0.8B | 12,288 | 0.05 GB | 0.40 GB | 1.61 GB | 18.9 MB | 0.53 (est) | 1.35 | 1.80 |
| **Qwen3.5-2B** | 12,288 | 0.05 | 0.40 | 1.61 | 18.9 MB | 1.34 (GGUF 1.28–1.40) | **2.16** | **2.61** |
| Qwen3.5-4B | 32,768 | 0.13 | 1.07 | 4.29 | 50.3 MB | 2.74 (2.74–3.03) | 4.26 | 5.47 |
| MiniCPM5-2B | 43,008 | 0.18 | 1.41 | 5.64 | 0 | 1.56 | 3.37 | 4.95 |
| LFM3-1.7B | 12,288 | 0.05 | 0.40 | 1.61 | 2.6 MB | 1.10 | 1.91 | 2.36 |
| gemma-4-E2B | 6,144 | 0.03 | 0.20 | 0.81 | 6.3 MB | n/a (PLE) | — | — |
| gemma-4-E4B (GPU part) | 16,384 | 0.07 | 0.54 | 2.15 | 21 MB | ≈ 3.0 of a 4.59 file | 3.96 | 4.56 |
| Nanbeige4.3-3B | 180,224 | 0.74 | 5.91 | 23.6 | 0 | 2.79 | 9.10 | 15.7 |
| MiniCPM5-15B-A2.5B | 28,672 | 0.12 | 0.94 | 3.76 | 0 | 9.12 | 10.46 | 11.52 |
| Qwen3-4B-2507 (dense) | 147,456 | 0.60 | 4.83 | 19.3 | 0 | 2.50 (est) | 7.73 | 13.17 |
| gpt-oss-20b | 24,576 | 0.10 | 0.81 | 3.22 | 3.1 MB | 12.70 (MXFP4) | 13.91 | 14.81 |

**Activations and buffers.**
- With flash attention, llama.cpp's compute buffer stays at a few hundred MB.
- Without it, the attention-score buffer is n_head × n_ubatch × n_ctx × 4 bytes [OD]:

  | n_head | Context | Buffer |
  |---|---|---|
  | 8 | 32k | 0.54 GB |
  | 8 | 128k | 2.15 GB |
  | 16 | 32k | 1.07 GB |

- **Flash attention is mandatory for long context on 6 GB GPUs.**

**Fit verdict:**
- **6 GB GPU (5–5.5 GB usable):**
  - All 2B-class candidates fit at 128k with q8_0 KV, and MiniCPM5-2B fits only just.
  - Qwen3.5-4B fits 32k at f16 but not 128k.
  - Nanbeige and the dense 4B do not fit 32k.
- **8 GB laptop (about 3–4 GB free for the model):** Qwen3.5-2B and LFM3-1.7B fit at 128k. MiniCPM5-2B fits 32k.

### 2.3 Decode rooflines, calibrated against measured llama.cpp numbers

**Calibration** [AR-S, measured numbers fetched by `../long-context.md` and `../ux.md`]:
- Model: LLaMA-2 7B Q4_0, 3.825 GB, 6.74B parameters, `llama-bench -p 512 -n 128`.
- Effective bandwidth = 3.825 × tg128. Effective prefill TFLOPS = pp512 × 13.48 GFLOP.

| Device | Peak GB/s | tg128 | Effective GB/s (η) | pp512 | Effective TFLOPS | Source |
|---|---|---|---|---|---|---|
| Apple M1 (7/8-core GPU) | 68.25 | 14.15–14.19 | 54.2 (79%) | 107.8–118.0 | 1.52 | llama.cpp discussion #4167 |
| Apple M2 8-core | 100 | 21.7 | 83.0 (83%) | 145.91 | 1.97 | #4167 |
| Apple M3 10-core | 100 | 21.34 | 81.6 (82%) | 186.75 | 2.52 | #4167 |
| Apple M4 10-core | 120 | 24.11 | 92.2 (77%) | 221.29 | 2.98 | #4167 |
| Apple M1 Pro 14-core | 200 | 35.52 | 135.9 (68%) | 232.55 | 3.13 | #4167 |
| RTX 4050 Laptop 6 GB | 192 | 43.72 | 167.2 (87%) | 1,725.85 | 23.3 | #15013 (no flash attention) |
| RTX 3060 12 GB (desktop) | 360 | 76.92 | 294.2 (82%) | 2,407.67 | 32.5 | #15013 (flash attention) |
| RTX 4060 Ti 8 GB | 288 | 64.03 | 244.9 (85%) | 3,803.45 | 51.3 | #15013 (flash attention) |
| i7-8550U, 4 cores, DDR4-2400 | 38.4 | 5.64 | 21.6 (56%) | 13.40 | 0.18 | **[UV] snippet only** |

**Predicted decode and prefill.**
- Decode tok/s = η·BW / (weight bytes + KV bytes at the context).
- Prefill tok/s = effective TFLOPS / (2·N_non-embedding).
- Each cell reads: decode at no context / decode at 32k ; prefill at short context.

[OD, `model_out.txt` §9]

| Tier | Qwen3.5-0.8B Q4 | **Qwen3.5-2B Q4_K_M** | Qwen3.5-2B Q6_K | LFM3-1.7B Q4 | MiniCPM5-2B Q4 | Qwen3.5-4B Q4 | gpt-oss-20b (3.6B active) |
|---|---|---|---|---|---|---|---|
| Old 4-core laptop, DDR4-2400 ×2 (cal., [UV] point) | 41/23 ; 150 | **16/12 ; 66** | 13/11 ; 66 | 20/14 ; 62 | 15/8 ; 45 | 8/6 ; 25 | does not fit |
| Laptop DDR4-3200 ×2 (est.) | 58/33 ; 292 | 23/18 ; 128 | 19/15 ; 128 | 28/20 ; 122 | 22/11 ; 88 | 11/8 ; 49 | does not fit |
| Laptop DDR5-5600 ×2 (est.) | 105/60 ; 500 | 41/32 ; 219 | 34/27 ; 219 | 51/37 ; 208 | 40/20 ; 152 | 20/15 ; 83 | 25/19 ; 83 (if 16 GB) |
| LPDDR5X-8533, 128-bit, CPU (est.) | 155/88 ; 667 | 61/47 ; 292 | 50/40 ; 292 | 74/55 ; 278 | 58/29 ; 202 | 30/21 ; 111 | 38/27 ; 111 |
| Apple M1 8 GB (cal.) | 103/59 ; 1,267 | 41/31 ; 555 | 33/27 ; 555 | 50/36 ; 528 | 39/19 ; 384 | 20/14 ; 211 | does not fit |
| Apple M2/M3 (cal.) | 155/88 ; 1,833 | 61/47 ; 803 | 50/40 ; 803 | 75/55 ; 764 | 59/29 ; 556 | 30/22 ; 306 | 38/27 ; 306 (if 16 GB) |
| Apple M4 (cal.) | 174/99 ; 2,483 | 69/53 ; 1,088 | 56/45 ; 1,088 | 84/61 ; 1,035 | 66/33 ; 753 | 34/24 ; 414 | 42/31 ; 414 (if 16 GB) |
| RTX 3050 6 GB Laptop (168 GB/s [UV spec]; TFLOPS est.) | 269/153 ; 11.7k | 107/82 ; 5.1k | 87/70 ; 5.1k | 130/95 ; 4.9k | 102/51 ; 3.5k | 52/37 ; 1.9k | does not fit |
| RTX 4050 6 GB Laptop (cal.) | 315/179 ; 19.4k | **125/96 ; 8.5k** | 102/82 ; 8.5k | 152/111 ; 8.1k | 119/59 ; 5.9k | 61/44 ; 3.2k | does not fit |
| RTX 3060 6 GB Laptop (336 GB/s [UV spec]; TFLOPS est.) | 520/295 ; 20k | 206/158 ; 8.8k | 168/135 ; 8.8k | 250/183 ; 8.3k | 197/98 ; 6.1k | 101/72 ; 3.3k | does not fit |

**Checks against independent figures:**
- The product brief's "about 12–18 tok/s decode, 45–90 tok/s prefill for a 2B Q4 on a 4-core CPU" brackets our worst-case and DDR4-3200 rows.
- `architecture-capacity.md` gives 17.7 tok/s (old laptop) and 119 tok/s (RTX 4050 Laptop) for 2B Q4_K_M. These agree within 10%.

**Caveats:**
- Small models on CUDA pay a fixed overhead per token (kernel launches), so real decode is often 60–85% of the GPU rows [UV]. Measure.
- The 3050 and 3060 *laptop* bandwidths are spec values from prior knowledge, not fetched [UV].
- CPU rows other than the calibration point are estimates.

### 2.4 Prefill time, including attention FLOPs

Prefill FLOPs = 2·N_non-embedding·T + 2·L_full·H·d_h·T². [OD, `model_out.txt` §9]

| Tier | Qwen3.5-2B 8k | Qwen3.5-2B 32k | MiniCPM5-2B 8k | MiniCPM5-2B 32k | Qwen3.5-4B 8k | Qwen3.5-4B 32k |
|---|---|---|---|---|---|---|
| Old 4-core laptop | 134 s | 645 s | 244 s | 1,747 s | 352 s | 1,702 s |
| DDR5-5600 laptop | 40 s | 194 s | 73 s | 524 s | 106 s | 510 s |
| Apple M1 | 16 s | 76 s | 29 s | 207 s | 42 s | 202 s |
| Apple M4 | 8 s | 39 s | 15 s | 106 s | 21 s | 103 s |
| RTX 4050 Laptop | 1 s | 5 s | 2 s | 13 s | 3 s | 13 s |

- At 128k, Qwen3.5-2B needs about 7.8×10¹⁴ FLOPs: about 72 min on the worst-case laptop, 8.6 min on an M1 and 34 s on an RTX 4050 Laptop [OD].
- So 128k context is a GPU-tier feature only.
- MiniCPM5-2B's 42 full-attention layers cost 2.7× Qwen3.5-2B at 32k. That is the price of its plain Llama architecture.

---

## 3. Training cost model

### 3.1 Formulas

| Stage | Compute | Notes |
|---|---|---|
| SFT, offline distillation, mid-training | 6·N·D (full); about 4·N·D (LoRA, no weight-gradient matmul) | MFU 30–40% for 2B at 4–16k sequence length with packing and kernels [P training.md] |
| Logit distillation, online teacher | + 2·N_T·D | or precompute top-k logits once |
| OPD | student generation T_gen at G tok/s, + teacher scoring 2·N_T·T, + student update 6·N·T | overhead ×3–5, calibrated on Qwen3's 1,800 GPU-h (sibling FLOP model 4.2× low) [AR-S] |
| GRPO / RLVR | generation R·L at G tok/s, + 6·N·R·L ×1.33 (reference and old-policy forwards) | overhead ×2.5–10 (below) |
| QAT / QAD | as SFT on 1–5B tokens with fake-quant | the optimal QAT fraction grows with compute [AR 2509.22935] |

**Generation throughput assumption.** A 2B student on one H100 with vLLM at large batch produces 10k–40k tok/s, central 20k [UV assumption, not measured].

**RL overhead calibration** [OD, `extra_out.txt`]:
- A ProRL-like run (2,000 steps × 256 prompts × 16 samples × 8–12k tokens) is 6.6–9.8×10¹⁰ tokens.
- Ideal cost is 1,540–2,310 H100-h. The reported ≈ 16,000 H100-h for ProRL 1.5B [AR-S `rl-verifiable.md`] implies **7–10× overhead** from long tails, synchronisation and evaluation.
- The rollout counts are my reconstruction [UV]. Short-rollout app RL should sit nearer 2.5–5×.

| Workload [OD] | H100-hours |
|---|---|
| GRPO 10⁵ rollouts × 1,500 tok | 10 (×2.5) to 39 (×10) |
| GRPO 10⁶ rollouts × 1,500 tok | 98 to 390 |
| GRPO 10⁵ rollouts × 8,000 tok | 52 to 208 |
| OPD 10⁸ student tokens, 32B dense teacher | ≈ 20 |
| OPD 10⁸ student tokens, 3B-active MoE teacher | ≈ 8 |
| OPD 5×10⁸ student tokens | 41–98 |
| SFT, 1.9B, per billion tokens (H100, MFU 0.35) | 9.2 (109M tok/h) |

### 3.2 GPU prices (dated; verification status stated)

| GPU | Dense BF16 TFLOPS | Price per GPU-hour | Status |
|---|---|---|---|
| A100 80 GB | 312 | **$2.50** (HF Jobs A100-large) | fetched by sibling `training.md`, 2026-12-15 |
| H200 141 GB | 989 | **$5.00** (HF Jobs) | fetched by sibling, 2026-12-15 |
| L40S | 362 | **$1.80** (HF Jobs) | fetched by sibling, 2026-12-15 |
| L4 / RTX PRO 6000 | — | $0.80 / $2.75 (HF Jobs) | fetched by sibling, 2026-12-15 |
| H100 SXM/PCIe | 989 | $1.33–3.99 (RunPod community ≈ $1.79–1.99 PCIe; secure SXM ≈ $2.69–3.99; Lambda ≈ $2.99–3.99; Vast from ≈ $1.33, median ≈ $2.00) | **[UV]** search snippets via `training.md`; HF Jobs lists no H100 |
| B200 | ≈ 2,250 | assumed $3–7 | **[UV] not fetched** |
| RTX 4090 | ≈ 165 | assumed $0.3–0.8 (marketplace) | **[UV] prior knowledge** |

**Re-fetch failed.** This session, huggingface.co, runpod.io, lambda.ai, vast.ai and modal.com were unreachable from the sandbox, and the shared web-search quota was used up. The H100, B200 and RTX 4090 rows therefore stay unverified. The cost model uses an **H100-equivalent hour at $2.50 central (range $1.5–5)**, so a reader can rescale.

**Cost per billion SFT tokens for a 1.9B model** at MFU 0.35 [OD]:

| GPU | Range | Central |
|---|---|---|
| H100 | $12–37 | $23 |
| A100 (HF Jobs) | — | $72 |
| H200 (HF Jobs) | — | $46 |
| B200 | $12–28 | — |
| RTX 4090 | $16–44 | — |

**Choice of GPU:**
- For a 2B model, H100-class marketplace rental or HF Jobs H200 is the sensible default.
- An RTX 4090 is competitive per FLOP, but its 24 GB forces LoRA or offloading for full fine-tunes and limits rollout batch size.

### 3.3 The three budget tiers

All tiers are in H100-equivalent hours. Wall-clock assumes one 8-GPU node. [OD, `model_out.txt` §10b]

| | **$300 (≈ 60–200 h; 120 h central)** | **$3,000 (≈ 600–2,000 h; 1,200 h central)** | **$30,000 (≈ 6,000–20,000 h; 12,000 h central)** |
|---|---|---|---|
| Teacher data | 50k app tasks × ~1.5k tokens, rejection-sampled ×4 ≈ 0.3B teacher tokens. A licensed open teacher on our own GPU (gpt-oss-120b, Apache-2.0, or a Qwen3.5 teacher) costs ≈ 10–40 h | ≈ 1–2B teacher tokens, 30–140 h. Many environment variants, after 2610.23946 | ≈ 10B teacher tokens plus long-CoT maths/code traces |
| SFT | 0.2–0.3B tokens × 3 epochs, LoRA or full: ≈ 4–8 h | 1–1.5B tokens, full fine-tune of the 2B agent model plus a 0.8B inline model: ≈ 30–60 h | **mid-training ≈ 100B tokens** (domain, maths, tools): ≈ 1,400 h; then SFT |
| OPD | none, or a small run | 5×10⁸ student tokens: 40–100 h | 5×10⁹ student tokens: 400–1,000 h |
| RL (RLVR on Rust-engine verifiers) | ≈ 2.5×10⁵ rollouts of 1.5k tokens: 25–100 h | ≈ 10⁶ rollouts: 100–400 h, plus 10⁵ long rollouts | ProRL-scale: ≈ 3,000–6,000 h |
| Quantisation | ship Q5_K_M/Q6_K | QAD to Q4_K/Q4_0: 1–5B tokens, 20–80 h | QAD, plus a ParetoQ-style 3-bit experiment |
| Evaluation, seeds, contamination | ≈ 30 h | ≈ 300 h (3 seeds, pre-registered suite) | ≈ 2,000 h |
| Wall-clock | ≈ 0.5–1 day on 8 GPUs (2–3 days on 2) | ≈ 3–10 days on 8 GPUs | ≈ 1–3 months on 8 GPUs, or 2–4 weeks on 32 |
| What it settles | whether in-domain post-training moves the app suite (go/no-go) | the shipping 2B agent model plus a 0.8B inline model | a 4B agent tier and the most a 2B can reach |

**For scale** [OD]: pretraining a 2B model on 36T tokens is 6 × 2×10⁹ × 3.6×10¹³ = 4.3×10²³ FLOPs, or about 345,000 H100-h at 35% MFU. At $2.50/h that is about $0.86M, before the vendors' distillation from much larger teachers. Our top tier is 3.5% of that.

---

## 4. Expected-gain model

### 4.1 Method [OD]

1. **Combine on the logit scale.** Gains are additive in logit(p), justified by the observational scaling laws in §1.9.
2. **Sample each technique's gain.** Each gain is triangular(low, mode, high), with ranges anchored on the cited evidence in §4.2.
3. **Discount for overlap.** The sum of training gains is multiplied by an overlap factor s ~ U(0.6, 0.9), because SFT, OPD and RL partly buy the same skill.
4. **Apply the quantisation penalty.** It is triangular(−0.6, −0.3, −0.05) in logit for naive Q4, anchored on the Bolt-E2B losses. QAD recovers 50–90% of it ($3k) or 60–95% ($30k). The $300 tier ships Q5/Q6, with a penalty of triangular(−0.25, −0.1, 0).
5. **Run 20,000 Monte Carlo draws per tier.** Report p10/p50/p90 and P(ours > comparator).

**Baseline priors (unmeasured, our assumption):**
- Prompted 2B on the app suite (BF16, grammar on): triangular(30, 45, 60)%.
- Prompted gpt-oss-20b (grammar on): triangular(45, 60, 75)%.
- **The first job of the $300 pilot is to replace these priors with measurements.**

### 4.2 Per-technique gains (in-domain app suite, from a 45% baseline)

| Technique | Δlogit (low / mode / high) | ≈ pp at 45% | Anchors |
|---|---|---|---|
| SFT on verified teacher traces of app tasks | 0.4 / 0.8 / 1.4 | +10 / +20 / +32 | domain tuning +8–20 pp [AR-S `benchmarks-honesty.md` §7.2]; FLAME 60M beat 12B/175B Codex in 10 of 14 settings and CSC-SQL 3B 65.28% BIRD dev [AR-S `distillation.md`]; LFM3-1.7B BFCL v4 71.39 vs Qwen3.5-9B 62.83 [AR-S] |
| OPD after SFT | 0.05 / 0.25 / 0.5 | +1 / +6 / +12 | Qwen3-8B: OPD +6.8 / +10.0 AIME over RL at 1/10 the compute [AR-S]; thinking-mode distillation is poor at 0.6–1.7B [AR-S 2609.37326] |
| RLVR in Rust-engine environments | 0.1 / 0.35 / 0.8 | +2.5 / +9 / +20 | +13 to +30 pp on narrow procedural tasks, 4B LoRA, 20–48 A100-h [AR 2604.18381]; environment diversity is the strongest axis [AR 2610.23946]; small-model efficiency is low [AR 2509.25300] |
| Mid-training on domain, maths and tool data ($30k only) | 0 / 0.15 / 0.4 | 0 / +4 / +10 | Busbridge: small gains at ≥ 10¹¹ tokens [OD]; data-axis ordering |
| Naive Q4 PTQ penalty | −0.6 / −0.3 / −0.05 | −14 / −7 / −1 | Bolt-E2B BFCL −8.9, Tau2 −25.6 [AR-S]; PTQ penalty grows with over-training [AR/IR] |
| QAD recovery of that penalty | 50–90% | — | LFM3 QAD-Q4_0 and Gemma QAT checkpoints exist; formal recovery numbers for our family are not verified [UV] |
| Verify-and-retry with engine feedback, k ≤ 3 (agent tier, GPU) | 0.1 / 0.3 / 0.6 | +2.5 / +7 / +15 | Monkeys coverage law plus exact verifiers [AR 2407.21787]; k* ≫ 3 on GPU [OD]. **Not included in the forecasts below.** |

### 4.3 Forecast: in-domain app suite [OD, `model_out.txt` §11]

| Tier | Ours p10 / p50 / p90 | Prompted gpt-oss-20b p10 / p50 / p90 | P(ours > prompted 20B) | P(ours > 20B fine-tuned on the same data) |
|---|---|---|---|---|
| $300 | 46.5 / 56.0 / 65.3 | 51.8 / 60.0 / 68.4 | **0.34** | 0.02 |
| $3,000 | 58.5 / 68.5 / 77.2 | 51.7 / 59.9 / 68.2 | **0.80** | 0.03 |
| $30,000 | 65.1 / 74.8 / 83.0 | 51.7 / 60.0 / 68.3 | **0.93** | 0.04 |

Adding verify-and-retry on the GPU tier would add about 2–7 pp at the median. That is not modelled.

### 4.4 Forecast: fixed general benchmarks

Shipped quantised with QAD. The comparator has added harness noise of σ = 0.10–0.25 logit, because these are cross-card comparisons. [OD]

| Benchmark (base vs comparator, vendor numbers) | $3k ours p10/50/90 | $3k P(beat) | $30k ours p10/50/90 | $30k P(beat) |
|---|---|---|---|---|
| MMLU-Pro (Qwen3.5-2B 66.5 vs gpt-oss-20b 74.8) | 62.9 / 66.2 / 69.5 | 0.00 | 63.3 / 66.8 / 70.1 | 0.01 |
| GPQA-D (Qwen3.5-2B 51.6 vs 71.5) | 46.2 / 53.1 / 59.8 | 0.00 | 47.1 / 54.4 / 61.4 | 0.01 |
| GPQA-D (MiniCPM5-2B 70.2† vs 71.5) | 64.4 / 70.5 / 75.9 | 0.43 | 65.1 / 71.2 / 76.6 | 0.48 |
| IFBench (Qwen3.5-2B 41.3 vs 65.1) | 46.0 / 53.6 / 61.2 | 0.05 | 49.5 / 57.7 / 65.4 | 0.15 |
| IFBench (MiniCPM5-2B 66.3 vs 65.1) | 66.2 / 71.6 / 76.4 | 0.89 | 68.2 / 73.8 / 79.0 | 0.94 |
| HMMT Feb25 (Qwen3.5-2B 22.9 vs 76.7; 81,920-token budget) | 20.3 / 26.6 / 33.8 | 0.00 | 21.7 / 28.6 / 36.8 | 0.00 |
| BFCL v4 (MiniCPM5-2B 66.6 vs Qwen3.6-35B-A3B 65.0) | 67.4 / 72.8 / 77.9 | 0.92 | 70.1 / 75.7 / 80.6 | 0.97 |

† The MiniCPM5-2B GPQA figure is sourced from Artificial Analysis and is not reproduced [AR-S `benchmarks-honesty.md`].

**Sources for the baseline numbers:**
- Qwen3.5-2B (thinking) and gpt-oss-20b come from two different Qwen cards [AR-S `benchmarks-honesty.md` §3.1].
- MiniCPM5-2B is from its vendor card [AR-S `models2026/dive-4`].

**Reading:**
- Every "beat" in this table comes from base selection plus trainable skills (instruction following, tool calling).
- None comes from knowledge or competition maths.
- The MiniCPM5-2B rows already start at parity with the comparator.

### 4.5 Inline tier (0.3–1.5B)

There is no general-benchmark claim for this tier.

- Fine-tuned sub-1B models matching prompted large models on narrow classification, routing and extraction is well supported [AR-S `distillation.md`: FLAME 60M].
- Qwen3.5-0.8B Q4 decodes at about 41 tok/s on the worst-case laptop and prefills at about 150 tok/s [OD]. That makes it the right inline model.
- Forecast [OD prior]: a +15 to +35 pp gain on narrow inline tasks from SFT alone at $300.

---

## 5. Budget recommendation and forecast

1. **Spend $300 first (≈ 120 H100-h, one or two days).** Measure the two baseline priors.
   - Build the pre-registered app suite (≥ 626 paired items to detect 5 pp, per `benchmarks-honesty.md` T1).
   - Run SFT plus a small RLVR run on Qwen3.5-2B and MiniCPM5-2B.
   - **Gate:** at least +8 pp in-domain over the prompted base at Q5/Q6, with no regression on IFEval/BFCL.
   - Forecast: in-domain median 56% against 60% for prompted gpt-oss-20b, P(beat) = 0.34.
2. **Then spend about $3,000 (≈ 1,200 H100-h, about one week).** This is where most of the attainable in-domain gain is bought.
   - It covers SFT, OPD from a licence-clean teacher, about 10⁶ RLVR rollouts across many environment variants, QAD to Q4, and a 0.8B inline sibling.
   - Forecast: in-domain median 68.5% (p10–p90: 58.5–77.2), P(beat prompted 20B) = 0.80.
   - On a MiniCPM5-2B base: IFBench and BFCL v4 superiority is likely (0.89 / 0.92), and GPQA is a coin flip.
3. **Spend $30,000 only for a 4B agent tier or a research push.** It adds about 6 pp in-domain (median 74.8%) and changes no general-benchmark verdict.
4. **In every tier, keep about 30% for evaluation, seeds and contamination checks.** The decision between bases is worth more than any extra GPU-hours: it moves IFBench by about 25 pp in §4.4.

---

## 6. Ranked technique ledger

Gains are for a 1–2B model on the app suite unless stated. Ranked by expected gain per dollar, adjusted for evidence strength.

| Rank | Technique | Expected gain for 1–2B (range) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | Base selection by our own harness (MiniCPM5-2B vs Qwen3.5-2B vs LFM3-1.7B) | IFBench ±25 pp; GPQA ±19 pp; P(beat) moves from 0.05 to 0.89 | strong (vendor tables, cross-checked) | ≈ $50 of evaluation | both |
| 2 | SFT on verified teacher traces of app tasks (rejection-sampled by Rust engines) | +10 to +32 pp in-domain (mode +20) | strong | $50–300 | both |
| 3 | QAD/QAT, or Q5_K_M/Q6_K instead of naive Q4 | recovers 50–90% of a 1–26 pp loss (mode +5 pp net) | strong for the problem; moderate for recovery size | $50–200 (or +0.3 GB RAM) | agent |
| 4 | RLVR in many environment variants (environment > task > trajectory), mixed difficulty | +2.5 to +20 pp in-domain (mode +9); ≈ +1% of remaining error per compute doubling on general maths | moderate (strong for narrow tasks; weak transfer) | $100–1,000 | agent |
| 5 | OPD from a licence-clean mid-sized teacher, stochastic horizons | +1 to +12 pp in-domain (mode +6); +2–6 on maths at ≤ 4k tokens [prior] | moderate (8B evidence; thinking-mode distillation is weak at ≤ 1.7B) | $100–250 | agent |
| 6 | Verify-and-retry / best-of-k against exact engine verifiers | +2.5 to +15 pp (mode +7); nearly free on GPU (k* 40–70), costly on CPU (k* ≈ 4) | moderate | inference latency only | agent (GPU tier) |
| 7 | Hybrid-attention base for long context (Qwen3.5 / LFM3 rather than dense) | 128k fits in 2.6 GB vs 13 GB; 2.7× cheaper 32k prefill than full-attention MiniCPM5-2B | strong (config arithmetic) | none | both |
| 8 | Retrieval over user data instead of stored knowledge | turns knowledge-bound failures into in-context tasks; no change in SimpleQA | strong (capacity law) | engineering | both |
| 9 | Mid-training on ≈ 100B domain, maths and tool tokens | 0 to +10 pp in-domain (mode +4) | weak–moderate | ≈ $3,500 | agent |
| 10 | Long-CoT maths distillation for fixed general maths | +0 to +5 pp on HMMT-like sets; never closes a 50-point gap | moderate (negative for closing the gap) | $500–5,000 | agent |
| 11 | ProRL-scale RL (≈ 10⁴ H100-h) | general maths +3–8 pp at most for 2B (from k(N)) | moderate | ≈ $25,000 | agent |
| 12 | Pretraining or continued pretraining at trillions of tokens | none at our budget: $30k buys ≈ 1.2T tokens against the vendor's 36T | strong (negative) | > $0.8M to matter | — |
| 13 | Sub-4-bit (ParetoQ ternary/2–3-bit) QAT | footprint −25–40% at equal accuracy (claimed); runtime support is uncertain | weak for us | $1–5k | P1 |

---

## 7. Can a 1–2B model beat 20B-class models here?

**On raw, general intelligence: no.** Not at $300, $3,000 or $30,000, and not by any published method. The reasons are quantitative:

1. **A capacity floor in loss.** The parameter term leaves about 0.15 nats between a 2B and a 21B model at any amount of data [OD from 2203.15556 and 2404.10102].
2. **A knowledge ceiling.** About 0.47 GB of storable facts against about 5.25 GB [AR 2404.05405].
3. **Low RL efficiency at small size.** About 1.2% of the remaining error per compute doubling at 2B, against 6.4% at 32B [OD from 2509.25300]. RL-tuned 1.5B models reach 0.138 on held-out maths where 14B models reach 0.488 [AR].
4. **The best vendor-distilled small models trail too.** Qwen3-1.7B scores .288 against gpt-oss-20b's .556 on the same held-out maths set [AR 2509.25300 Table 4]. Gemma-4 E2B trails its own 26B-A4B sibling by 23–51 pp on the same card [AR-S].
5. **The densing clock.** A 2026 2B model matches a 20B model from about 10–13 months earlier, not a contemporary one [AR 2412.04315; AR-S].
6. **Our budget is small next to the base's.** $30k is about 3.5% of the pretraining compute already in the base. Post-training sharpens; it does not add capacity [AR-S 2504.13837, 2609.37326].

**On specific, honest axes: yes, plausibly.**
- **(a) The app's own verifiable tasks against a *prompted* 20B model.** P ≈ 0.80 at $3,000 and 0.93 at $30,000 [OD]. This requires the baselines to measure near our priors, and the shipped quant to keep its gains.
- **(b) Instruction-following and function-calling benchmarks**, if we start from the strongest 2026 2B base. MiniCPM5-2B is already at or above gpt-oss-20b on IFBench and above Qwen3.6-35B-A3B on BFCL v4 on vendor numbers. We forecast P ≈ 0.9 [OD].
- **(c) Footprint and latency per user.** 1.3 GB and 16 tok/s on the worst laptop, against a 20B model that does not fit.

**What we must not claim:**
- Superiority on maths, MMLU-Pro, GPQA from Qwen3.5-2B, or anything that depends on knowledge.
- Superiority over a 20B model *fine-tuned on the same data*. Our forecast for that is P ≤ 0.04.

**Suggested wording**: "On our own app tasks, our 2B model beats general-purpose models ten times its size, and it runs on your laptop." Measure it as `benchmarks-honesty.md` §6 prescribes before saying it.

---

## 8. Risks

1. **The baseline priors are unmeasured.** Prompted 2B at 45% and prompted 20B at 60% drive every P(beat) in §4.3. If the prompted 20B is at 75%, P(beat) at $3,000 falls well below 0.5. The $300 pilot exists to measure them.
2. **The RL transfer is speculative.** Taking ScaleRL's C_mid to a 2B with short rollouts is our derivation. Zheng et al. argue that RL scaling laws do not transfer across environments.
3. **Quantisation can erase the gains.** The measured Q4 losses on agentic tasks are 9–26 pp. QAD recovery for our family is unverified.
4. **Our benchmark baselines are cross-card and vendor-reported.** That includes the AA-sourced MiniCPM5-2B GPQA. The cross-harness spread is 5–15 pp [AR-S].
5. **Contamination and training on the test task** can inflate in-domain wins (2407.07890 via `benchmarks-honesty.md`).
6. **The price data is incomplete.** The H100, B200 and RTX 4090 prices are unverified. A 2× price error moves every tier by 2× in hours.
7. **Speed is from rooflines, not measurement.** The worst-case CPU calibration point is unverified. Small-model CUDA overheads are not measured.
8. **The precision and QAT laws are extrapolated** far beyond their fitted range (≤ 1.7–2.2B, ≤ 26B tokens). Only the direction is trusted.
9. **Thinking-mode reasoning is weak at ≤ 1.7B and loops.** Maths gains bought with long CoT cannot be spent within CPU latency budgets: 76–114 minutes per competition problem [AR-S].

## 9. Open questions

1. What do prompted Qwen3.5-2B, MiniCPM5-2B, LFM3-1.7B and gpt-oss-20b actually score on our pre-registered app suite, with grammar on, at the shipped quantisation?
2. Does QAD to Q4_K recover at least 75% of the BF16 agentic score for Qwen3.5-2B or MiniCPM5-2B?
3. What do the real RL curves look like for our environments? Fit the ScaleRL sigmoid after about 50–100 H100-h per environment family, and do not reuse C_mid across environments.
4. What is the real vLLM generation throughput for a 2B hybrid (DeltaNet) model on H100/H200? Our 10–40k tok/s range drives the RL and OPD costs.
5. What are the measured llama.cpp tg/pp numbers for Qwen3.5-2B and MiniCPM5-2B on an RTX 3050/4050 Laptop, an M1 and a DDR4 laptop? That would replace the calibrated roofline.
6. Which licence-clean teacher maximises OPD gain for a 2B student, given that teacher size saturates around the student's size?
7. Is MiniCPM5-2B's 42-layer full-attention prefill cost (2.7× Qwen3.5-2B at 32k) acceptable on CPU, or does it decide the CPU tier in favour of a hybrid?
8. Current verified prices for H100, H200 and B200 at two or more providers, with dates.

---

## 10. Verification log

Re-run in this session:
- **Busbridge Δ values.** They match `distillation.md` §6: −0.217 at 10¹⁰ tokens and −0.039 at 10¹¹ for 1.5B.
- **Every KV-per-token figure**, recomputed from `config.json`. They match `selection.md` §3:
  - Qwen3.5-4B 32 KiB;
  - MiniCPM5-2B 42 KiB;
  - LFM3 12 KiB;
  - Nanbeige 176 KiB;
  - MiniCPM5-15B-A2.5B 28 KiB;
  - gemma-4-E4B 16 KiB;
  - Qwen3-4B-2507 144 KiB.
- **Gemma KV sharing.** The layers with their own KV are the first 15 (E2B) and the first 24 (E4B). Their full-attention layers are 3 and 4 respectively.
- **Calibration rows (#4167, #15013).** Taken from `../long-context.md`, whose fact-check marks them as fetched.
- **The Tan et al. Table 4 setting.** 500 held-out in-domain maths problems from guru-RL-92k (§3 of the paper).
- **Allen-Zhu Result 8 wording.** int4 "reduces their capacity by more than 2x". My script's 0.7 bit/param is one reading of that; the text above uses "< 1 bit/param".

Not verified:
- RTX 3050/3060 Laptop bandwidth (spec, prior knowledge);
- the gpt-oss-20b layer configuration (prior knowledge);
- the i7-8550U data point;
- H100, B200 and RTX 4090 prices;
- the ProRL rollout reconstruction;
- vLLM throughput for 2B models.

---

## 11. Sources

Primary papers, read this session. Text copies are in `work-scaling-math/papers/` unless marked [S] (sibling copy).

1. Hoffmann et al., *Training Compute-Optimal Large Language Models*, arXiv 2203.15556 (Mar 2022): §3.3, §D.2.
2. Besiroglu et al., *Chinchilla Scaling: A replication attempt*, arXiv 2404.10102 (Apr 2024): refit constants and SEs.
3. Sardana & Frankle, *Beyond Chinchilla-Optimal: Accounting for Inference in Language Model Scaling Laws*, arXiv 2401.00448 (Dec 2023): Table 1.
4. Gadre et al., *Language models scale reliably with over-training and on downstream tasks*, arXiv 2403.08540 (Mar 2024).
5. Allen-Zhu & Li, *Physics of Language Models: Part 3.3, Knowledge Capacity Scaling Laws*, arXiv 2404.05405 (Apr 2024): Results 1, 4, 8, 9, 10, 12.
6. Morris et al., *How much do language models memorize?*, arXiv 2505.24832 (May 2025): Fig. 1 and Fig. 6.
7. Busbridge et al., *Distillation Scaling Laws*, arXiv 2502.08606 (Feb 2025): Eq. 8 and Table 6.
8. Khatri et al., *The Art of Scaling Reinforcement Learning Compute for LLMs* (ScaleRL), arXiv 2510.13786 (Oct 2025): Table 1.
9. *Scaling Behaviors of LLM Reinforcement Learning Post-Training: An Empirical Study in Mathematical Reasoning*, arXiv 2509.25300 (Sep 2025): Table 4 and Table 6 fits.
10. *How Data Scales in Agentic Reinforcement Learning: Laws and Synthesis Strategies*, arXiv 2610.23946 (Oct 2026): §4.1 and Table 2.
11. *Learning from Less: Measuring the Effectiveness of RLVR in Low Data and Compute Regimes*, arXiv 2604.18381 (Apr 2026): Table 2.
12. *An Empirical Study of Reinforcement Learning Scaling Laws*, arXiv 2610.33420 (Oct 2026): counter-evidence.
13. *Rethinking Supervision Scaling in On-Policy Distillation: From Dense Supervision to Stochastic Horizons*, arXiv 2611.20687 (Nov 2026): §3.2 and §4.1.
14. Snell et al., *Scaling LLM Test-Time Compute Optimally can be More Effective than Scaling Model Parameters*, arXiv 2408.03314 (Aug 2024).
15. Brown et al., *Large Language Monkeys: Scaling Inference Compute with Repeated Sampling*, arXiv 2407.21787 (Jul 2024).
16. Wu et al., *Inference Scaling Laws: An Empirical Analysis of Compute-Optimal Inference for LLM Problem-Solving*, arXiv 2408.00724 (Aug 2024).
17. *Test-Time Scaling Makes Overtraining Compute-Optimal* (T²), arXiv 2604.01411 (Apr 2026).
18. Sadhukhan et al., *Kinetics: Rethinking Test-Time Scaling Laws*, arXiv 2506.05333 (Jun 2025).
19. Kumar et al., *Scaling Laws for Precision*, arXiv 2411.04330 (Nov 2024): Appendix K constants.
20. Ouyang et al., *Low-Bit Quantization Favors Undertrained LLMs*, arXiv 2411.17691 (Nov 2024) [S].
21. *Scaling Law for Quantization-Aware Training*, arXiv 2505.14302 (May 2025).
22. *Compute-Optimal Quantization-Aware Training*, arXiv 2509.22935 (Sep 2025).
23. Liu et al., *ParetoQ: Improving Scaling Laws in Extremely Low-bit LLM Quantization*, arXiv 2502.02631 (Feb 2025) [S].
24. *Linger and Lose: Knowledge Collapse in Low-Bit Language Models*, arXiv 2609.32902 (Sep 2026).
25. Xiao et al., *Densing Law of LLMs*, arXiv 2412.04315 (Dec 2024).
26. Ruan et al., *Observational Scaling Laws and the Predictability of Language Model Performance*, arXiv 2405.10938 (May 2024).
27. Qwen Team, *Qwen3 Technical Report*, arXiv 2505.09388 (May 2025): Table 21 [S, verified in `distillation.md` and `rl-verifiable.md`].
28. Yue et al., *Does Reinforcement Learning Really Incentivize Reasoning Capacity in LLMs Beyond the Base Model?*, arXiv 2504.13837 (Apr 2025) [S].
29. Liu et al., *ProRL: Prolonged Reinforcement Learning Expands Reasoning Boundaries in Large Language Models*, arXiv 2505.24864 (May 2025) [S]; compute figure via `rl-verifiable.md`.
30. Li et al., *Small Models Struggle to Learn from Strong Reasoners*, arXiv 2502.12143 (Feb 2025) [S].
31. DeepSeek-AI, *DeepSeek-R1*, arXiv 2501.12948 (Jan 2025): distilled 1.5B row via `distillation.md` [S].

Measurements and configs:
- llama.cpp Apple Silicon benchmark discussion: https://github.com/ggml-org/llama.cpp/discussions/4167 (fetched by sibling `long-context.md`).
- llama.cpp CUDA benchmark discussion: https://github.com/ggml-org/llama.cpp/discussions/15013 (fetched by sibling).
- Model `config.json` files: `research/dl/*.config.json` and `research/models2026/dl{4..8}/` (HF raw files fetched by siblings, 2026-12-15).
- Hugging Face Jobs pricing: https://huggingface.co/docs/hub/jobs-pricing (fetched by sibling `training.md` on 2026-12-15; unreachable this session).
- Third-party GPU price snippets (unverified): https://www.spheron.network/blog/h100-price-per-hour-2026/ and https://tech-insider.org/runpod-vs-lambda-vs-vast-ai-2026/ (via `training.md`).

Sibling files built on (their fact-check sections take precedence):
- `intel/architecture-capacity.md`, `benchmarks-honesty.md`, `distillation.md`, `rl-verifiable.md`, `test-time-compute.md`;
- `../training.md`, `../long-context.md`, `../ux.md`, `../models2026/selection.md`, `../models2026/dive-4-openbmb_MiniCPM5-2B.md`.

---

## Fact-check

Independent skeptical review, 2026-12-15. This section is appended; nothing above it was changed. Where it disagrees with the body, this section wins, and the sibling `benchmarks-honesty.md` "## Fact-check" wins on benchmark-comparison questions.

Labels: **[AR]** authors report; **[IR]** independently reproduced (by someone other than the authors); **[OD]** our derivation (arithmetic shown); **[UV]** unverified.

### Method and reach

- **Re-ran the authors' arithmetic.** I re-ran `work-scaling-math/scripts/model.py` and `extra.py` at `nice -n 19` with `python3 -I`. Both outputs are byte-identical to `model_out.txt` and `extra_out.txt`; the re-run copies are in `work-scaling-math/fc/`.
- **Wrote my own checks.** `work-scaling-math/fc/fc1.py` re-derives the closed-form claims and `work-scaling-math/fc/mc_sens.py` runs a sensitivity analysis on the Monte Carlo. Both use the standard library only, and their outputs are below.
- **Read primary sources:**
  - arXiv full text, cached by the sibling and used through grep only. I quote below the exact lines I checked.
  - arXiv API metadata for 25 papers: titles and dates.
  - Hugging Face `config.json` and model cards for gpt-oss-20b, Qwen3.5-2B, MiniCPM5-2B and Bolt-E2B.
  - The Qwen3 technical report (HTML), the ProRL paper (HTML) and the Hugging Face Jobs pricing page.
- **Not reachable:**
  - github.com discussions return HTTP 403, so the llama.cpp #4167 and #15013 calibration rows in §2.3 remain [UV] from the sibling.
  - The Hugging Face papers API has no entry for 2604.18381, so I used arXiv instead.

### Verdicts on the 25 load-bearing claims

| # | Claim in the body | Verdict | Correction or caveat | Source |
|---|---|---|---|---|
| 1 | Chinchilla constants E 1.69, A 406.4, B 410.7, α 0.34, β 0.28. Epoch refit E 1.8172, A 482.01, B 2085.43, α 0.3478, β 0.3658. | confirmed | Epoch's own warning applies: the original confidence intervals are implausibly narrow, and the optimiser stopped early. Use either fit only to show direction. | 2203.15556 (Approach 3); 2404.10102 §3 |
| 2 | "A capacity floor of about 0.15 nats between a 2B and a 21B model at any data; no method gets around it" (§7.1). | corrected | 21B is the *total* of an MoE with 3.6B *active* parameters. The Hoffmann parameter term gives a gap of 0.051 nats using active parameters, 0.110 using the √(3.6×21) heuristic, and 0.154 only using the total. Dense laws do not map MoE totals onto N (2501.12370, 2502.05172). "No method" also ignores parameter-shared looped models (2510.25741 [AR]). | [OD] fc1.py; 2410.19034; 2501.12370 |
| 3 | Sardana table: inference-optimal N = 3.98 / 3.31 / 2.00 / 1.10 / 0.72B, so "1.1–2.0B at 10¹²–10¹³ inference tokens". | refuted (numbers); direction holds | The script set the target as a 7B model trained on 140B tokens. That point is not compute-optimal under the same Hoffmann fit (whose optimum is 468B tokens, or 67 tokens/param), so even at zero inference the optimum came out at 3.98B instead of 7B. Re-derived with the paper's definition: **7.00 / 6.35 / 4.27 / 2.32 / 1.45B**. The paper's own example ("10¹¹ inference tokens: about 6B on 1.18× data") reproduces as 6.35B on 1.11×. So 2B is inference-optimal at about 10¹³–10¹⁴ lifetime inference tokens, not 10¹²–10¹³. | 2401.00448 §3 and Table 1; [OD] fc1.py |
| 4 | Gadre: 1.4B on 900B tokens (32× over-trained) predicted with 300× less compute, 0.7% relative loss error. | confirmed | Downstream error is 3.6% relative. | 2403.08540 abstract |
| 5 | T²: extreme over-training is optimal under repeated sampling and survives post-training. | confirmed [AR] | Checkpoints are 5M–901M only, and pass@k assumes an oracle verifier. Quote: "our best overtrained checkpoints still outperform the Chinchilla optimal checkpoints after post-training". | 2604.01411 §5 |
| 6 | Knowledge capacity is 2 bit/param; 2B holds about 0.47 GB against about 5.25 GB for gpt-oss-20b. | corrected | Result 9 gives MoE a 1.3× capacity discount at 1,000 exposures and 1.5× at 100. 21B therefore holds **4.04 GB** (or 3.50 GB), not 5.25. Result 8: int4 (GPTQ) cuts capacity to 0.7 bit/param, so a **Q4 2B ships about 0.17 GB**, not 0.47. All results come from GPT-2-family models on synthetic biographies. | 2404.05405 Results 1, 4, 8, 9; [OD] fc1.py |
| 7 | Morris: about 3.6 bits/param of memorisation. | confirmed, but it measures something different | α = 3.64 (Fig. 6); bf16 3.51 and fp32 3.83 (Table 1). It measures memorised random bitstrings, not usable facts, so it must not be added to #6. | 2505.24832 |
| 8 | Busbridge distillation law (Table 6 constants); "supervised always outperforms distillation given enough student compute". | confirmed, with a scope correction | The law was fitted only where L_S > 2.3. The 2B operating points at 10¹¹, 10¹² and 4×10¹² tokens give L_S = 2.158, 2.049 and 2.017, all **outside** the fitted region. It is a C4 pretraining law, so using it for narrow post-training is a conceptual stretch. | 2502.08606 Table 6; [OD] fc1.py |
| 9 | Tan et al.: k(N) = K_max/(1+N0/N), with K_max 0.135 and N0 13.1. RL removes about 1.2% of the remaining error per doubling at 2B, against 6.4% at 32B. | confirmed (constants and arithmetic) | The fit uses the Qwen2.5 family on a 500-problem held-out set drawn from the RL training distribution. Out-of-domain transfer (HumanEval, SuperGPQA) is flat. The result is an in-domain law and does not describe general maths. | 2509.25300 Table 6; [OD] 1.23% / 6.42% |
| 10 | RL-tuned 1.5B reaches 0.138 against 0.488 for 14B; Qwen3-1.7B 0.288 against gpt-oss-20b 0.556 on the same set. | confirmed [AR] | The external-model settings look noisy: Qwen3-8B scores 0.366 *below* Qwen3-4B's 0.418. Thinking mode and budget for external models are not stated. | 2509.25300 Table 4 |
| 11 | ScaleRL transfer: 500 GB200-h reaches only 4.2% of the asymptote; C_mid ≈ 178 H100-h. | corrected | The Table 1 constants are confirmed (C_mid 2542, B 1.92, A 0.610). However, the sigmoid is fitted only after about 1.5k GPU-h, and the paper says reward rises "rapidly, almost linearly" before that. Every fraction the file reads below 1.5k GPU-h is an extrapolation outside the fit, and it contradicts the low-data RLVR anchor (#12). | 2510.13786 §2 and Table 1 |
| 12 | Low-data RLVR: "+13 to +30 pp from 100–500 examples". | corrected | Across all 18 cells of Table 2 the gain ranges from **−9.4 to +30.6 pp**. The graph task gains −0.3 to +7.1. Counting with 100 easy examples *loses* 9.4. Mixed-difficulty counting falls from +12.9 to +4.2 as data grows. Single seed, Qwen3-4B with LoRA. The 5× sample-efficiency claim is confirmed. | 2604.18381 Table 2; [OD] below |
| 13 | Agentic RL data axes: α_E 0.41, α_T 0.26, α_τ 0.11 (environment > task > trajectory). | confirmed [AR] | Missed nuance: content-only re-seeding gives α of only 0.07, and task synthesis is about 23× cheaper per unit than structural variants, so it is often the better buy. | 2610.23946 (Qwen3-8B setting) |
| 14 | Stochastic-horizon OPD saves about 42.6% of generation at matched accuracy. | confirmed [AR] | 42.6% is the nominal saving; the measured figure is 45.1% of token compute and 45.5% of wall time (maths, α = 1.0, 63.21 vs 62.50). Student and teachers are 1.5B. | 2611.20687; [OD] 1 − 4114/7168 |
| 15 | OPD beats RL on Qwen3-8B at a tenth of the cost. | confirmed [AR] | AIME'24 74.4 vs 67.6 (+6.8); AIME'25 65.5 vs 55.5 (+10.0); 1,800 vs 17,920 GPU-h. OPD also raises pass@64, which RL does not. | 2505.09388 Table 21 |
| 16 | "Post-training sharpens; it does not add capacity" (§7.6), stated as settled. | corrected: disputed | 2504.13837 argues it. ProRL (2505.24864) claims expanded reasoning boundaries, and the Qwen3 OPD pass@64 gain (#15) points the same way. Present it as an open question. | 2504.13837; 2505.24864; 2505.09388 |
| 17 | ProRL-scale RL (about 10⁴ H100-h) gives "general maths +3–8 pp at most for 2B (from k(N))" (ledger rank 11). | refuted [AR] | ProRL on a 1.5B model (DeepSeek-R1-Distill-Qwen-1.5B start) reports AIME24 28.54 → 48.13 (+19.6), AIME25 22.71 → 33.33 (+10.6) and average maths 44.45 → 60.14 (+15.7) at about 16k H100-h. This is not independently reproduced. It starts from a long-CoT model with headroom, and its 8k/16k token figures are caps, not means. k(N) from in-domain Qwen2.5 RL (#9) does not bound this setting. | 2505.24864 Table 1 |
| 18 | Competition maths: "P ≤ 0.01 at every tier"; "never closes a 50-point gap". | corrected | The 50-point gap is specific to **Qwen3.5-2B** (AIME25 41.9 against gpt-oss-20b high 91.7, a gap of 49.8). On vendor cards, MiniCPM5-2B scores AIME25 86.5 (5.2 behind, cross-source, long CoT). VibeThinker-1.5B reports 74.4 against gpt-oss-20b *medium* at 72.1 [AR]. gpt-oss-20b *with tools* scores 98.7. With a long thinking budget, single-benchmark maths parity is claimed by authors and unreplicated; it is not impossible. | MiniCPM5-2B HF card; 2508.10925 Table 3; 2511.06221 abstract |
| 19 | "MiniCPM5-2B is already at or above gpt-oss-20b on IFBench and above Qwen3.6-35B-A3B on BFCL v4" (§7b); forecast P ≈ 0.9. | corrected | These are cross-source vendor numbers (IFBench 66.3, BFCL v4 66.6), and no same-harness evidence exists (sibling fact-check). Both comparators are MoEs with about 3–3.6B active parameters, so this is near active-parameter parity, not 10×. | MiniCPM5-2B HF card; `benchmarks-honesty.md` "## Fact-check" |
| 20 | Gemma-4 E2B trails its 26B-A4B sibling by 23–51 pp. | corrected | 19–51 pp. | `benchmarks-honesty.md` "## Fact-check" |
| 21 | Q4_K_M losses −8.9 / −12.4 / −25.6 for "Bolt-E2B, Qwen3.5-2B lineage" (§1.8). | corrected | Bolt-E2B is post-trained from **Gemma-4-E2B**. Those three losses are the card's **Qwen3.5-2B** column, from a competitor's harness in a single run. Bolt's own losses are BFCL −0.4, Tau2 +1.6 and RelyToolBench −7.8. Mean Q4_K_M deltas over 20 rows are Bolt −1.66, Gemma-4-E2B −2.00 and Qwen3.5-2B −2.29 (median −0.66; 3 rows worse than −5). Qwen3.5-2B *gains* on IFBench (+4.3), RoleBench (+9.2) and RULER (+1.4). The card's Qwen3.5-2B BF16 Tau2 of 61.48 is 12.7 pp above Qwen's own card. | Bolt-E2B HF card; sibling fact-check |
| 22 | Densing: A ≈ 0.0073/day, doubling in about 95 days; a 2026 2B matches a 20B from about 10–13 months earlier. | confirmed [AR]; arithmetic [OD] | A 10× gap is 10.4 months and 11.7× is 11.1 months. R² is 0.912. The law is fitted on base models and 5 contamination-prone benchmarks. Compressed models show *lower* density, with Gemma-2-9B the exception. | 2412.04315 |
| 23 | Cost model: about 109M tok/h on an H100 for a 1.9B SFT; $23 per billion tokens; pretraining 2B on 36T costs $0.87M; $30k is 3.5% of that. | confirmed [OD] | These assume 35% MFU and $2.50/h for an H100. The price is **[UV]**: Hugging Face Jobs lists no H100 (A100-large $2.50, H200 $5.00, L40S $1.80, L4 $0.80). | fc1.py; HF Jobs pricing page |
| 24 | Architecture and memory: gpt-oss-20b has 24 layers alternating 128-token sliding and full attention, 8 KV heads of 64, 32 experts top-4. Qwen3.5-2B has 6 full-attention layers with 2×256 KV. KV/token f16: 12,288 B (Qwen3.5-2B), 43,008 B (MiniCPM5-2B), 24,576 B (gpt-oss-20b full layers). | confirmed (config + [OD]) | The body's [UV] on gpt-oss-20b can be upgraded. Prefill at 0.18 TFLOPS takes 134 s at 8k, 645 s at 32k and 4,341 s at 128k [OD]. The 0.18 TFLOPS worst-case laptop figure itself is [UV]. | HF config.json ×3; fc1.py |
| 25 | Monte Carlo: P(beat a prompted 20B on app tasks) = 0.80 at $3k and 0.93 at $30k ("probably will"). | unverifiable (prior-dominated) | It reproduces exactly, but neither baseline has been measured. Moving the 20B prior mode from 60% to 75% gives **0.24 at $3k** (0.09 if the two baselines are also correlated). A 2B prior mode of 35% gives 0.44. Halving the gains gives 0.33. The implied $3k training gain is +19 / +25 / +32 pp (p10/p50/p90), above the +8–20 pp that the cited evidence supports. | mc_sens.py (below) |

Also checked and confirmed as authors' reports, but not load-bearing:
- Snell et al.: test-time compute beats a model about 14× larger on easy and intermediate questions, but helps little on the hardest (2408.03314).
- Large Language Monkeys: Pythia-160M on MATH goes from 0.27% to 57% at pass@10k (2407.21787).
- Kumar precision law: constants match, and the authors warn that "numerical constants are unlikely to be useful" (2411.04330).
- Compute-optimal QAT: "the loss-optimal ratio of QAT to FP training increases with the total amount of compute", tested on 86M–2.2B (2509.22935).
- Linger and Lose: ternary keeps as little as 6% of capacity; WSD gives 2.7× at 25M and 4.3× at 50M; "The post-training quantization methods we tested recover no measurable capacity below 4 bits". Models are 2.5M–50M (2609.32902).
- Kinetics: critical size about 14B (2506.05333).
- Observational scaling: PC-1 explains about 80% (2405.10938).
- Zheng et al. "argue against the existence of scaling laws for arbitrary RL environments" (2610.33420).

### Arithmetic

`fc1.py` (ran at `nice -n 19 python3 -I`):

```
Hoffmann fit: compute-optimal D for 7B = 468B tokens (66.8 tok/param); target loss 2.0944
(script used D=140B -> L=2.1835; that loss is reachable more cheaply by a smaller model, hence N*=3.98B at D_inf=0)
D_inf=0e+00: N*=7.00B, D_tr=0.468T (67 tok/param, 1.00x Chinchilla data)
D_inf=1e+11: N*=6.35B, D_tr=0.517T (82 tok/param, 1.11x Chinchilla data)
D_inf=1e+12: N*=4.27B, D_tr=0.839T (197 tok/param, 1.79x Chinchilla data)
D_inf=1e+13: N*=2.32B, D_tr=2.516T (1086 tok/param, 5.38x Chinchilla data)
D_inf=1e+14: N*=1.45B, D_tr=10.770T (7451 tok/param, 23.03x Chinchilla data)
A/N^a Hoffmann 3.6B (active only): 0.2290; gap vs 2B: +0.0507 nats
A/N^a Hoffmann 8.7B (sqrt(3.6*21) heuristic): 0.1697; gap vs 2B: +0.1100 nats
A/N^a Hoffmann 21B (total, as in file): 0.1257; gap vs 2B: +0.1539 nats
gpt-oss-20b 21B x 2 bit x 1.000 = 5.25 GB (file (no discount))
gpt-oss-20b 21B x 2 bit x 0.769 = 4.04 GB (1000-exposure MoE discount)
gpt-oss-20b 21B x 2 bit x 0.667 = 3.50 GB (100-exposure MoE discount)
2B x 2 bit = 0.50 GB; 1.9B = 0.475 GB; int4 0.7 bit/param 1.9B = 0.166 GB
k(1.7B)=0.0155, error removed per doubling 1.07%
k(2.0B)=0.0179, error removed per doubling 1.23%
k(32.0B)=0.0958, error removed per doubling 6.42%
ratio k(32)/k(2) = 5.36
densing gap 10.00x -> 315 days = 10.4 months
densing gap 11.70x -> 337 days = 11.1 months
H100 tok/h 109.3M; $/B tok at 2.5: 22.87
pretrain 2B@36T: 4.32e+23 FLOPs, 346,671 H100-h, $0.867M; $30k share 3.5%
Qwen3.5-2B KV/token 12288 MiniCPM5-2B 43008 Qwen3-4B 147456 gpt-oss-20b full 24576
Qwen3.5-2B prefill 8192: 2.410e+13 FLOPs -> 134 s at 0.18 TFLOPS
Qwen3.5-2B prefill 32768: 1.162e+14 FLOPs -> 645 s at 0.18 TFLOPS
Qwen3.5-2B prefill 131072: 7.813e+14 FLOPs -> 4,341 s at 0.18 TFLOPS
Busbridge supervised L(2B,1e+10)=2.395 -> inside fitted region L_S>2.3
Busbridge supervised L(2B,1e+11)=2.158 -> OUTSIDE fitted region L_S>2.3
Busbridge supervised L(2B,1e+12)=2.049 -> OUTSIDE fitted region L_S>2.3
Busbridge supervised L(2B,4e+12)=2.017 -> OUTSIDE fitted region L_S>2.3
```

`mc_sens.py`: the same distributions as `model.py` §11, 20,000 draws, seed 7. Each cell is P(beat the prompted 20B), with the median 2B score in brackets.

```
tier  | base case      | 20B mode 75%   | 20B 75% + corr | corr only      | gains halved   | 2B mode 35%
$300  | 0.34 (56.0)    | 0.02 (56.0)    | 0.00 (56.0)    | 0.15 (56.0)    | 0.12 (49.1)    | 0.07 (45.6)
$3k   | 0.80 (68.3)    | 0.24 (68.3)    | 0.09 (68.4)    | 0.95 (68.4)    | 0.33 (55.9)    | 0.44 (58.5)
$30k  | 0.94 (74.8)    | 0.48 (74.8)    | 0.44 (74.8)    | 1.00 (74.8)    | 0.51 (60.2)    | 0.71 (66.1)
implied $3k training gain at 45% base (before quant): p10 19.3 p50 25.1 p90 31.5 pp
```

"corr" draws both baselines at the same quantile, so suite difficulty moves both together. That makes the outcome hinge on the two prior *modes*: with the base-case modes it pushes P up to 0.95, and with a 75% 20B mode it pushes P down to 0.09. Conclusion: **the forecast is decided by two unmeasured numbers.** Measure both baselines before quoting any probability.

Deltas used in rows 12, 15, 17 and 18 (ran):

```
Counting easy 100/200/500 [-9.4, 8.7, 12.9] mixed 100/200/500 [12.9, 12.1, 4.2]
Graph    easy 100/200/500 [3.9, 3.5, 7.1]   mixed 100/200/500 [-0.3, 3.3, 4.6]
Spatial  easy 100/200/500 [23.8, 30.6, 27.0] mixed 100/200/500 [30.5, 28.2, 29.6]
range over all 18 cells -9.4 30.6
ProRL 1.5B AIME24 28.54 -> 48.13 = +19.59 pp
ProRL 1.5B AIME25 22.71 -> 33.33 = +10.62 pp
ProRL 1.5B Avg math 44.45 -> 60.14 = +15.69 pp
Qwen3 Table21 OPD-RL AIME24 +6.8 AIME25 +10.0, GPU-h ratio 10.0x
AIME25 gaps vs gpt-oss-20b high (91.7): Qwen3.5-2B 49.8, MiniCPM5-2B 5.2; VibeThinker vs gpt-oss medium (72.1): +2.3
active-param ratios: 3.6/2.0=1.80 3.6/1.7=2.12 3/2=1.50 total 21/2=10.5
```

### Corrected "beats 20B" statement (replaces §7 where they differ)

- **Size framing.** gpt-oss-20b has 21B total parameters but only **3.6B active**, and Qwen3.6-35B-A3B has about 3B active (from the model name). Compared on active parameters, a 2B model faces a 1.5–2.1× gap, not 10×. Any public claim must state "total" or "active". The suggested wording "beats general-purpose models ten times its size" counts total parameters and must say so: "ten times its total parameter count, about twice its active parameters".
- **General knowledge (MMLU-Pro, GPQA, SimpleQA).** A 2B model stays behind, for three reasons:
  - Knowledge is capacity-bound: about 0.47 GB at bf16, and about 0.17 GB at int4 by Result 8, against about 4 GB for gpt-oss-20b (all [OD]).
  - It is the axis where MoE totals do help (2410.19034 [AR]).
  - The floor in nats is smaller than the body says: 0.05–0.11, not 0.15.
- **Competition maths.** "Impossible" is not supported. With long thinking budgets, authors report near-parity on single benchmarks:
  - MiniCPM5-2B AIME25 86.5 against gpt-oss-20b high 91.7, cross-source;
  - VibeThinker-1.5B 74.4 against gpt-oss-20b medium 72.1.

  These results are unreplicated, contamination-prone (AIME 2024/2025) and rely on long CoT that the worst-case laptop cannot afford (§2.4). gpt-oss-20b with tools scores 98.7. The honest status is "unknown until measured in one harness at an equal token budget".
- **The app's own verifiable tasks against a prompted 20B model.** This is plausible, but no probability can be quoted until both baselines are measured. The 0.80 figure collapses to 0.24 under an equally defensible prior.
- **Against a 20B model fine-tuned on the same data.** No (the body's P ≤ 0.04 stands as a judgement; [OD]).

### Overclaims

1. **"Ten times its size" and "beats 20B-class"** count MoE total parameters. On active parameters the comparators are only 1.5–2.1× larger.
2. **"P = 0.80 at $3k, probably will"** is presented as a forecast, but it is set by two unmeasured priors (0.24–0.44 under plausible alternatives). The implied training gain of +19 pp at p10 sits above the cited evidence.
3. **"MiniCPM5-2B already matches or beats gpt-oss-20b on IFBench / BFCL"** rests on cross-source vendor numbers with no same-harness run, and is labelled "strong (vendor tables, cross-checked)" in ledger rank 1.
4. **The capacity floor of "0.15 nats … no method gets around it"** uses 21B total parameters. It is 0.05–0.11 nats on active or heuristic N, and looped models are a published route around it.
5. **"Post-training sharpens, it does not add capacity"** is presented as settled. ProRL and the Qwen3 OPD pass@64 result dispute it.
6. **"Low-data RLVR gives +13 to +30 pp"** is cherry-picked. The real range is −9.4 to +30.6, single seed.
7. **The Sardana optimal-N table** is numerically wrong: 2B is optimal at about 10¹³–10¹⁴ inference tokens, not 10¹²–10¹³.
8. **The ScaleRL compute fractions** below about 1.5k GPU-h extrapolate a sigmoid outside its fitted range.
9. **"ProRL-scale RL gives at most +3–8 pp for 2B"** is contradicted by ProRL's own 1.5B results (+10.6 to +19.6 on AIME).
10. **"Never closes a 50-point gap" on maths** generalises from Qwen3.5-2B to every 1–2B model.
11. **The Q4_K_M penalty prior** is anchored on one mislabelled competitor run. The 20-row mean delta is about −2 pp, not −9 to −26.
12. **Busbridge predictions at 10¹¹–4×10¹² tokens** are presented as law outputs, but they lie outside the law's fitted region.

### Missed items

**Major:**
- **MoE scaling laws (active vs total).**
  - Mixture of Parrots (2410.19034): more experts raise memorisation but reasoning saturates.
  - Parameters vs FLOPs (2501.12370) and Joint MoE Scaling Laws (2502.05172).
  - Every comparator in §7 is an MoE, so the floor and capacity arithmetic should use these.
- **Compute-optimal test-time scaling with process reward models.**
  - 2502.06703 [AR]: "a 1B LLM can exceed a 405B LLM on MATH-500"; "a 3B LLM surpasses a 405B LLM" on MATH-500 and AIME24.
  - rStar-Math (2501.04519) [AR]: Phi3-mini-3.8B 41.4% → 86.4% on MATH.
  - This is the strongest published route to "small beats big" on maths. It belongs in the ledger, with its CPU-cost caveat.
- **VibeThinker-1.5B** (2511.06221) [AR]: AIME25 74.4 and "on par with GPT OSS-20B Medium" at $7,800 total training cost. This is a direct, cheap counter-example to the §7 maths verdict. It needs independent replication.
- **Looped or recurrent-depth models.**
  - Ouro 1.4B/2.6B "match the results of up to 12B SOTA LLMs" (2510.25741 [AR]), explicitly through knowledge *manipulation*, not capacity.
  - Recurrent depth up to a "computation load equivalent to 50 billion parameters" (2502.05171 [AR]).
  - Both bear directly on the capacity-floor argument. Both need from-scratch pretraining, so they are out of budget unless an open checkpoint fits.
- **Tool-integrated maths.** gpt-oss-20b goes from 91.7 to 98.7 on AIME25 with tools. The app already has exact Rust engines, so code and tool execution is the cheapest maths lever for a 2B model. It is absent from the ledger.
- **ProRL as positive RL evidence at 1.5B** (see #17). It also shows the token caps (8k → 16k) that make CPU inference costly.

**Minor:**
- **The int4 knowledge-capacity cut** (0.7 bit/param, Result 8) applies to the shipped model. 2411.17691 [AR] adds that over-trained small models suffer more quantisation-induced degradation. 2411.02355 [AR] reports near-lossless W4A16, but only on Llama-3.1 at 8B and above.
- **Prompt and KV-prefix caching** for the 134–645 s CPU prefill at 8k–32k. Without it, long context on the worst-case laptop is unusable.
- **Physics of LM 2.1** (2407.20311): depth matters for multi-step reasoning in small models. It is relevant to base selection (MiniCPM5-2B has 42 layers against 24).
- **Embedding share.** Qwen3.5-2B has a tied vocabulary of 248,320 and MiniCPM5-2B an untied one of 130,560. Embeddings are a large share of a 2B budget, and Hoffmann counts them while Kaplan does not. This shifts the floor arithmetic.
- **Suite design effect.** Intra-class correlation inflates the suite size needed (sibling fact-check).
- **Contamination.** AIME 2024/2025 contamination argues for the AIME 2026 and HMMT Feb 2026 rows (MiniCPM5-2B card: 86.5 and 63.8) and for a private, app-specific maths set.

### Re-ranked technique ledger (replaces §6 where they differ)

| Rank | Technique | Expected gain for 1–2B | Evidence (status) | Change from body |
|---|---|---|---|---|
| 1 | Measure both baselines (2B candidates and a prompted 20B) in one harness on the app suite, at an equal token budget | decides whether any "beats" claim is true | none yet; required | new prerequisite; nothing below should be quoted until it is done |
| 2 | Base selection by our own harness (MiniCPM5-2B, Qwen3.5-2B, LFM3-1.7B) | large on IFBench/BFCL/maths (vendor gaps of 5–45 pp, cross-source) | moderate (vendor cards only) | was rank 1, "strong"; downgraded until measured |
| 3 | SFT on verified teacher traces of app tasks (rejection-sampled by Rust engines) | +8 to +20 pp in-domain (mode about +12) | moderate–strong | range narrowed to match the cited evidence |
| 4 | Tool-integrated reasoning (the model calls the Rust maths and finance engines and Python-like evaluators) | large on arithmetic-heavy tasks; gpt-oss-20b +7 AIME25 points from tools | moderate [AR] | new |
| 5 | OPD from a licence-clean teacher, stochastic horizons | +1 to +12 pp in-domain; OPD > RL at 10× less compute at 8B | moderate [AR 2505.09388, 2611.20687] | unchanged |
| 6 | RLVR across many environment variants plus task synthesis (mixed difficulty only with enough data) | −9 to +31 pp per narrow task (median about +12); weak transfer | moderate [AR 2604.18381, 2610.23946] | range corrected; task synthesis added |
| 7 | Verify-and-retry or PRM-guided best-of-k against exact verifiers | +2.5 to +15 pp; strongest published small-beats-big lever on maths | moderate [AR 2502.06703, 2408.03314] | moved up; CPU cost caveat stays (k* ≈ 4) |
| 8 | Quantisation choice: Q5_K_M/Q6_K, or QAD if a measured Q4 loss exceeds about 3 pp | protects about 2 pp on average (more on some tool tasks) | moderate (one competitor card, 20 rows) | was "strong", with a −9 to −26 anchor; corrected |
| 9 | Hybrid-attention base plus prompt/KV-prefix caching for long context | 128k fits in 2.6 GB; prefill cost avoided on repeat | strong (config arithmetic) | caching added |
| 10 | Retrieval over user data instead of stored knowledge | turns knowledge failures into in-context tasks | strong (capacity law) | unchanged |
| 11 | Long-RL on a long-CoT base (ProRL-style) | ProRL 1.5B +10.6 to +19.6 AIME [AR]; but long CoT is unaffordable on CPU | moderate [AR] | "+3–8 at most" refuted |
| 12 | Long-CoT maths distillation (VibeThinker-style) | AIME-level parity claimed at 1.5B [AR]; replication needed | weak–moderate | "never closes the gap" corrected |
| 13 | Mid-training on about 100B domain tokens | 0 to +10 pp (mode +4) | weak–moderate | unchanged |
| 14 | Sub-4-bit QAT | footprint −25–40% claimed; collapse risk below 4 bits | weak [AR 2609.32902 at ≤ 50M] | unchanged, P1 |
| 15 | Pretraining or continued pretraining at trillions of tokens; looped architectures | none at our budget | strong (negative at this budget) | looped models noted as the only route around the floor |

### Sources added or checked by this fact-check

- 2203.15556 Hoffmann et al., *Training Compute-Optimal LLMs* (Mar 2022); 2404.10102 Besiroglu et al., *Chinchilla Scaling: A replication attempt* (Apr 2024).
- 2401.00448 Sardana et al., *Beyond Chinchilla-Optimal* (Dec 2023); 2403.08540 Gadre et al. (Mar 2024); 2604.01411 *Test-Time Scaling Makes Overtraining Compute-Optimal* (2026-04-01).
- 2404.05405 Allen-Zhu & Li, *Physics of LMs 3.3* (Apr 2024); 2505.24832 Morris et al. (May 2025); 2407.20311 *Physics of LMs 2.1* (2024-07-29).
- 2502.08606 Busbridge et al., *Distillation Scaling Laws* (Feb 2025).
- 2509.25300 Tan et al. (Sep 2025); 2510.13786 *ScaleRL* (Oct 2025); 2610.33420 *An Empirical Study of RL Scaling Laws* (2026-10-24); 2610.23946 *How Data Scales in Agentic RL* (2026-10-08); 2604.18381 *Learning from Less* (2026-04-20).
- 2505.24864 *ProRL* (2025-05-30), Table 1; 2504.13837 *Does RL Really Incentivize Reasoning Capacity…* (2025-04-18); 2609.37326 *Solving Without Stopping* (2026-09-29).
- 2505.09388 *Qwen3 Technical Report*, Table 21; 2611.20687 *Stochastic-horizon OPD* (2026-11-16); 2609.32722 *Same-Family OPD* (2026-09-26).
- 2508.10925 *gpt-oss model card*, Table 3; Hugging Face config.json files for gpt-oss-20b, Qwen3.5-2B and MiniCPM5-2B; Hugging Face model cards for MiniCPM5-2B and Bolt-E2B (fetched 2026-12-15).
- 2412.04315 *Densing law* (Dec 2024); 2405.10938 *Observational scaling* (May 2024); 2411.04330 Kumar et al., *Scaling Laws for Precision* (Nov 2024); 2506.05333 *Kinetics* (Jun 2025).
- 2509.22935 *Compute-Optimal QAT* (2025-09-26); 2505.14302 *Scaling Law for QAT* (2025-05-20); 2609.32902 *Linger and Lose* (2026-09-26); 2411.17691 *Low-Bit Quantization Favors Undertrained LLMs* (2024-11-26); 2411.02355 *Give Me BF16 or Give Me Death* (2024-11-04).
- 2408.03314 Snell et al. (Aug 2024); 2407.21787 *Large Language Monkeys* (Jul 2024); 2502.06703 *Can 1B LLM Surpass 405B LLM?* (2025-02-10); 2501.04519 *rStar-Math* (2025-01-08).
- 2511.06221 *VibeThinker-1.5B* (2025-11-09); 2510.25741 *Ouro: Looped Language Models* (2025-10-29); 2502.05171 *Recurrent Depth* (2025-02-07).
- 2410.19034 *Mixture of Parrots* (2024-10-24); 2501.12370 *Parameters vs FLOPs* (2025-01-21); 2502.05172 *Joint MoE Scaling Laws* (2025-02-07).
- https://huggingface.co/docs/hub/jobs (pricing table, fetched 2026-12-15).

### Still unverified after this pass

- The llama.cpp decode calibration rows (GitHub discussions #4167 and #15013 returned 403) and the i7-8550U and 0.18 TFLOPS worst-case laptop figures.
- H100, B200 and RTX 4090 hourly prices.
- Artificial Analysis numbers (GPQA 70.2† etc.).
- vLLM throughput.
- Laptop GPU memory bandwidths.
- QAD recovery fractions (50–90%).
- Every "authors report" result above that has no independent replication: VibeThinker-1.5B, ProRL, Ouro, 2502.06703, T², low-data RLVR.

## Gap-fill

*Added 2026-12-15 by a pass that filled the seven "Major" items under the Fact-check's "Missed items". Append-only: nothing above this line was changed. Where this section disagrees with the Fact-check it says so and gives the reason; everywhere else the Fact-check stands.*

### Method and reach

- **Primary sources read.**
  - Full-text arXiv HTML: 2410.19034, 2501.12370, 2502.05172, 2502.06703, 2501.04519, 2511.06221, 2510.25741 (v5), 2502.05171, 2505.24864 and 2508.10925.
  - arXiv abstracts: 2507.02199 and 2512.16649. The 2610.42030, 2609.35748 and 2611.31094 results are cited through the sibling file `architecture-capacity.md`.
  - Hugging Face model cards for openbmb/MiniCPM5-2B and Qwen3.5-2B.
  - `config.json` for ByteDance/Ouro-1.4B, ByteDance/Ouro-2.6B-Thinking and WeiboAI/VibeThinker-1.5B.
  - llama.cpp `src/llama-arch.cpp` on master (raw file, fetched 2026-12-15).
  - About 5 MB downloaded in total, no weights.
- **Web search was exhausted partway through this pass.**
  - After that point I made no keyword searches; I only fetched known arXiv IDs and known file URLs directly.
  - So the search for independent reproductions of VibeThinker-1.5B and of the MiniCPM5-2B maths rows is incomplete. The sibling files `benchmarks-honesty.md` and `math-reasoning.md` found none either.
- **Arithmetic.**
  - Script: `work-scaling-math/gapscripts/gap_math.py` (stdlib, run as `nice -n 19 python3 -I`).
  - Full output: `work-scaling-math/gap/gap_math_out.txt`.
  - Every [OD] number below comes from that run.
- **Labels** are the same as in the rest of the file: [AR] authors report, [AR-S] authors' report already verified by a sibling file, [IR] independently reproduced, [OD] our derivation, [UV] unverified.

### G0. Correction to the Fact-check: the "50-point gap" (#18 and Overclaim 10)

**The error.** Fact-check #18 reads "Qwen3.5-2B (AIME25 41.9 against gpt-oss-20b high 91.7, gap 49.8)". On the MiniCPM5-2B card, **41.9 belongs to the LFM2.5-2.6B column**.

**The correct values.**
- On the same card, Qwen3.5-2B scores 29.6 (AIME 2025), 29.0 (AIME 2026) and 20.5 (HMMT Feb 2026) [AR].
- `math-reasoning.md` already had these values in its Fact-check #25 [AR-S].
- Qwen's own Qwen3.5-2B card has no AIME row. It reports HMMT Feb 25 22.9 and HMMT Nov 25 19.6 in thinking mode, at temperature 0.6, with a recommended output budget of 81,920 tokens [AR].

**Corrected gap.** 91.7 − 29.6 = **62.1 points** on AIME 2025, cross-source [OD]. The 49.8 figure is LFM2.5-2.6B's gap, not Qwen3.5-2B's.

**The conclusion of #18 survives and gets stronger: the gap depends on the base.** On one vendor harness, MiniCPM5-2B leads Qwen3.5-2B by 56.9 points on AIME25, 57.5 on AIME26 and 43.3 on HMMT Feb26 [OD from AR].

**Where the card's numbers come from.** Footnote 2 on the card says: "Scores marked † come from the official Artificial Analysis release; all others are reproduced internally."
- The maths rows carry no †, so the vendor ran all nine columns itself, in one harness.
- Comparisons *within* the card are therefore same-harness (vendor-run, unreplicated).
- gpt-oss-20b is not on the card, so every MiniCPM5-2B against gpt-oss-20b comparison stays cross-source.
- GPQA-Diamond 70.2 carries †: it is a third-party Artificial Analysis value, not fetched here [UV].

### G1. MoE scaling laws: which parameter count matters

**What the three papers show** [AR]:

| Paper (date) | Setup | Finding that matters here |
|---|---|---|
| *Mixture of Parrots*, 2410.19034 (v1 2024-10-24; v2 2025-03-01) | OLMoE code; 20 layers; top-2 routing; 8–256 experts; about 63–65B tokens; small models (MoE active 18M–200M) | **Memorisation tracks total parameters.** On the phone-book task, a 42M-active MoE beats a dense model with 10× the parameters.<br>**Graph reasoning tracks active parameters.** This holds for shortest path. The theory: some graph problems cannot be solved by any number of experts of a fixed width.<br>**Real benchmarks.** At equal perplexity, MoE is better on world knowledge and similar on reasoning. On maths, MoE shows a larger train–test gap (more memorisation) beyond 159M. |
| *Parameters vs FLOPs*, 2501.12370 (2025-01-21) | Budgets of 3e19–1e21 FLOPs; sparsity sweep | **Pretraining favours sparsity.** Optimal sparsity rises towards 1 with size and compute, so at fixed compute more total parameters beat more FLOPs per token.<br>**Reasoning does not follow loss.** At the same pretraining loss, sparser models do *worse* on reading-comprehension ("reasoning") tasks; other tasks follow loss.<br>**CoT helps MoE more.** Appendix E: chain of thought helps MoEs more than dense models of similar active size.<br>Counts FLOPs only, not memory or communication. |
| *Joint MoE Scaling Laws*, 2502.05172 (2025-02-07) | 280+ models up to 2.7B active / 5B total; Switch top-1; E ≤ 32; FineWeb-Edu; N_act includes embeddings | **MoE can be memory-optimal**: it beats dense at equal total parameters and equal compute.<br>**More experts raise the compute-optimal tokens per parameter.**<br>**Table 4** gives per-E fits of the form L = m·N_act^μ + n·D^ν + 1.3637. |

**Applied to gpt-oss-20b** [OD, `gap_math_out.txt` A–B]. The model card (2508.10925 Table 1) gives:
- 20.91B parameters in total, of which 3.61B are active;
- unembedding counts as active, embeddings do not;
- attention 0.64B, MLP 19.12B.

| Axis | What it tracks | gpt-oss-20b | MiniCPM5-2B (2.52B total, 1.98B non-embedding) | Ratio |
|---|---|---|---|---|
| Knowledge capacity (2 bit/param; 1.3× MoE discount from the Fact-check) | total parameters | ≈ 4.0 GB | 0.63 GB at bf16; ≈ 0.17 GB for a 1.9B model at int4 (0.7 bit/param) | ≈ 6× (bf16) to ≈ 24× (int4) |
| Reasoning (Parrots; Abnar) | active parameters | 3.61B including unembedding; 3.03B non-embedding | 2.25B including unembedding; 1.98B non-embedding | **1.5–1.6×** (VibeThinker-1.5B: 2.3×) |
| Total parameters (the marketing "size") | — | 20.91B | 2.52B | 8.3× |

**Dense-equivalent size from the Joint MoE fit** (E = 32 against E = 1, N_act = 3.61B) [OD]:

```
parameter term, E=32 at 3.61B active  = 0.5376   (dense at 3.61B: 0.5564)
(i)  dense N with the same parameter term            = 4.36B  (1.21x active)
(ii) dense N with the same full loss at D = 1e12     = 10.9B
     dense N with the same full loss at D = 1e13     =  9.1B
parameter-term gap, dense 2.25B vs E=32 at 3.61B     = 0.069 nats  (2.0B: 0.082)
full-loss gap at equal D, dense 2.25B                = 0.151 (D=1e12), 0.136 (D=1e13)
E=32 and E=1 parameter terms cross at 13.5B active   -> far outside the fit (<= 2.7B)
```

**Reading.**
- **In this fit, most of the MoE advantage sits in the data term**: more experts use each token better. The parameter term contributes little.
- **On the parameter axis, gpt-oss-20b behaves like a dense model of about 4.4B.** In loss at equal data it behaves like a dense model of about 9–11B. The second figure is close to the Fact-check's √(3.6 × 21) = 8.7B heuristic.
- **The parameter-term floor against a 2B dense model is 0.07–0.08 nats.** That is inside the Fact-check's 0.05–0.11 range, so an MoE-aware law confirms the Fact-check's floor.
- **Caveats.** These are direction, not values:
  - the numbers extrapolate beyond the fitted range (2.7B active, top-1 routing, E ≤ 32, GPT-2 tokenizer);
  - gpt-oss uses top-4 of 32 experts and MXFP4 MoE weights;
  - gpt-oss's training token count is undisclosed.

**What changes.** Nothing in the Fact-check's size framing flips; it gets sharper.
- **On reasoning,** "beats a 20B" means "matches a model with 1.5–1.6× our active parameters" for MiniCPM5-2B, or 2.3× for VibeThinker-1.5B.
- **On knowledge recall,** it means closing a 6–24× capacity gap, which no post-training method does.
- **One caution favours the 20B.** Abnar's Appendix E finds that long chain of thought helps MoEs more than dense models of similar active size.

### G2. Compute-optimal test-time scaling with process reward models

**2502.06703, *Can 1B LLM Surpass 405B LLM?* (2025-02-10)** [AR]:
- **Setup.**
  - Strategies: best-of-N, beam search and DVTS.
  - Budgets 4–256 samples, plus 512 in Table 3; beam width 4; temperature 0.7; at most 8,192 tokens.
  - PRMs range from Skywork-PRM-1.5B to Qwen2.5-Math-PRM-72B [AR-S].
- **Table 3 (MATH-500 / AIME24).** The authors write that at N = 512 the 1B "beats Llama-3.1-405B-Instruct on MATH-500, but underperforms" it on AIME24. The 3B beats the 405B on both.

  | Policy | Strategy | MATH-500 | AIME24 |
  |---|---|---|---|
  | Llama-3.2-1B | compute-optimal TTS | 66.2 | 16.7 |
  | Llama-3.2-1B | N = 512 | 72.2 | 10.0 |
  | Llama-3.2-3B | compute-optimal TTS | 75.6 | 30.0 |
  | Qwen2.5-0.5B | compute-optimal TTS | 76.4 | 10.0 |
  | Qwen2.5-1.5B | compute-optimal TTS | 81.8 | 20.0 |
  | Llama-3.1-405B | CoT | 71.4 | 23.3 |

- **Table 5 (MATH-500, CoT → compute-optimal TTS).** The authors: "for models with strong reasoning abilities, the gain is limited."

  | Policy | CoT | TTS | Gain |
  |---|---|---|---|
  | Llama-3.2-1B | 26.0 | 66.2 | +40.2 |
  | Qwen2.5-1.5B | 54.4 | 85.6 | +31.2 |
  | Qwen2.5-7B | 76.8 | 91.0 | +14.2 |
  | Qwen2.5-72B | 83.8 | 91.8 | +8.0 |

- **Flag: the paper is internally inconsistent.** Tables 3 and 5 give different MATH-500 values for the same policy: Llama-3.2-3B 75.6 against 78.2, and Qwen2.5-1.5B 81.8 against 85.6. The text does not explain why.
- **Table 6: distillation beats TTS on AIME.**
  - Qwen2.5-7B with a 72B PRM reaches 91.0 / 36.7, against DeepSeek-R1-Distill-Qwen-7B at 92.4 / 63.3 (CoT).
  - The authors say TTS "is less effective than distilling from strong reasoning models" and "more effective on simpler tasks".
- **Method caveats.**
  - Difficulty bins come from the policy's own Pass@1, which needs ground-truth answers. That is an oracle at deployment time.
  - The authors note that "PRMs are hard to generalize across policy models and tasks".
  - Maths only.
  - It is unclear whether Table 4 counts PRM FLOPs [UV].

**rStar-Math, 2501.04519 (2025-01-08)** [AR; `data-synthesis.md` AR-S]:
- **Table 5 (MATH / AIME24, 7B PPM, MCTS):**

  | Policy | Verifier | Base | 8 trajectories | 64 trajectories |
  |---|---|---|---|---|
  | Qwen2.5-Math-1.5B | 7B PPM | 51.2 / 0.0 | 87.8 / 46.7 | 88.6 / 46.7 |
  | Phi3-mini-3.8B | 7B PPM | 41.4 / – | 85.4 / 40.0 | 86.4 / 43.3 |

- **Comparison point.** Qwen-1.5B-Instruct with a 72B ORM scores 83.4 / 20.0 (a single reported result).
- **Table 10 (policy alone, greedy).** The 1.5B policy scores 74.8 / 13.3; the Phi3 policy scores 68.0 / 10.0.
- **Where the 1.5B's gain comes from** [OD]. Of its +37.4 on MATH, training on self-evolved data accounts for +23.6 and search for +13.8. On AIME24, search adds +33.4.
- **Inference.** 32 candidate nodes per step and 4 rollouts per step. Average tokens per trajectory are 5,453 on MATH and 15,693 on AIME24 (Table 9).
- **Cost of the data engine.**
  - Bootstrap: 10 nodes × 8 H100 for about two weeks, ≈ 26,880 GPU-h [OD].
  - Later rounds: 15 nodes × 4 A100-40GB for 3 days each, and one week for the last round.
  - The authors: "the reward model proves to be the dominant factor".

**Device cost of the search** [OD, `gap_math_out.txt` E]. These figures inherit the [UV] worst-CPU calibration and the optimistic k = 4 aggregate rates of §1.7.

| Setting | Policy tokens | Policy time, worst CPU (64 tok/s aggregate) | Policy time, RTX 4050 Laptop (499 tok/s) | Verifier scoring, worst CPU (prefill, 0.18 TFLOPS) |
|---|---|---|---|---|
| rStar MATH, 8 trajectories | 43,624 | 11 min | 1.5 min | — |
| rStar AIME, 8 trajectories | 125,544 | 33 min | 4.2 min | 7B PPM 2.7 h; 1.5B PRM 0.6 h |
| rStar AIME, 64 trajectories | 1,004,352 | 4.4 h | 34 min | 7B PPM 21.7 h; 1.5B PRM 4.6 h |
| 2502.06703 1B, N = 512, about 1k tokens each [UV length] | 512,000 | 2.2 h | — | plus the 8B PRM |

**Reading.**
- **"Small beats big" here is a result about a system, not a model.** It needs:
  - a small policy;
  - a verifier of 1.5–72B;
  - 8–512 samples;
  - maths problems;
  - oracle difficulty routing.
- **It holds on MATH-500 and fails on AIME24 for the 1B model.**
- **The gain shrinks as the policy gets stronger** (+40 at 1B, +8 at 72B), and our candidate bases are already strong.
- **On the CPU tier, runtime PRM search costs hours per hard problem.**
- **Recommendation.**
  - Use PRM search **offline**, as an rStar-style data engine that produces verified training traces.
  - At runtime, keep exact Rust verifiers with k ≤ 4 (§1.7).

### G3. VibeThinker-1.5B (2511.06221, 2025-11-09)

**Results** [AR; the comparator columns are cross-source]:

| Benchmark | Base (Qwen2.5-Math-1.5B) | VibeThinker-1.5B | gpt-oss-20b medium (authors' Table 3) | gpt-oss-20b high (2508.10925 Table 3) | Δ vs medium | Δ vs high |
|---|---|---|---|---|---|---|
| AIME24 | 6.7 | 80.3 | 80.0 | 92.1 | +0.3 | −11.8 |
| AIME25 | 4.3 | 74.4 | 72.1 | 91.7 | +2.3 | −17.3 |
| HMMT25 | 0.6 | 50.4 | — | — | — | — |
| LiveCodeBench v6 | — | 51.1 | 54.9 | — | −3.8 | — |
| GPQA-Diamond | 16.4 | 46.7 | 66.0 | 71.5 | −19.3 | −24.8 |

- **Settings.**
  - vLLM; maths at temperature 1.0 and top_p 0.95, with up to 40k response tokens.
  - pass@1 averaged over 64 samples for maths, 8 for code and 16 for knowledge.
  - The other models' numbers come from their own reports, so every comparator cell is cross-source.
  - LiveCodeBench v5: 55.9.
- **Recipe: the "Spectrum-to-Signal Principle".** Diversity-Exploring Distillation (SFT) comes first, then MaxEnt-Guided Policy Optimization (MGPO, RL).
- **Training cost.** 3,900 H800-hours at $2/h = $7,800 [AR; the multiplication is OD].
- **Contamination.**
  - The authors used 10-gram decontamination.
  - They argue that AIME25 and HMMT25 postdate the base model.
  - But the SFT and RL data are from 2025, so the paper cannot rule out overlap with post-training data.
- **The authors' own limit.** They concede a 20–40 point GPQA gap and write that "smaller parameter scales may inherently limit… broad, encyclopedic knowledge". This matches G1.
- **Replication.**
  - None found: web search was exhausted, and the siblings found none.
  - The successor VibeThinker-3B (2606.16140) reports AIME26 94.3, vendor-run [AR-S]. It is also unreplicated.
- **Deployability.**
  - Licences: model MIT, paper CC0.
  - `config.json`: `Qwen2ForCausalLM`, 28 layers, hidden size 1,536, 12 heads, 2 KV heads (head dimension 128), max positions 131,072, rope_theta 640,000, tied embeddings.
  - llama.cpp supports the `qwen2` architecture (`src/llama-arch.cpp` line 34).
  - KV cache: 28,672 B/token at f16 [OD].

**What changes.**
- **It is a direct, cheap counter-example to "a 2B never closes the maths gap".** On AIME it matches gpt-oss-20b at *medium* effort without tools. This is cross-source and unreplicated.
- **It does not match *high* effort** (−11.8 to −17.3).
- **It trails badly on GPQA** (−19.3 against medium).
- **It can be evaluated today as a maths specialist:** MIT licence, standard llama.cpp architecture.
- **Its recipe costs about the size of the $3k–10k tier.**

### G4. Looped and recurrent-depth models

**Ouro 1.4B / 2.6B, R4 (2510.25741; v1 2025-10-29, v5 2026-07-01)**
- **Size and training.**
  - Trained on 7.7T tokens.
  - 24 / 48 layers, hidden size 2,048, 16 heads with 16 KV heads (MHA), 4 recurrent steps, vocab 49,152.
  - Apache-2.0 checkpoints: Ouro-1.4B, -1.4B-Thinking and -2.6B-Thinking.
- **Claims [AR].**
  - "match the results of up to 12B SOTA LLMs".
  - The 1.4B and 2.6B "match 4B and 8B standard transformers", which is 2–3× parameter efficiency.
  - Knowledge capacity stays about 2 bits/param, unchanged by looping. The gains come from knowledge *manipulation*.
- **Base results, Table 8 (2.6B R4 against Qwen3-8B base)** [AR]:

  | Benchmark | Ouro-2.6B R4 | Qwen3-8B base |
  |---|---|---|
  | MMLU-Pro | 55.73 | 53.72 |
  | BBH | 80.46 | 77.65 |
  | MATH500 | 90.85 | 62.30 |
  | MMLU | 74.60 | 76.63 |

- **Thinking results, Table 9** [AR]. In-house harness with an LLM judge, temperature 1.0, top_p 0.7:

  | Model | AIME24 | AIME25 | GPQA |
  |---|---|---|---|
  | Ouro-1.4B | 65.0 | 46.3 | 45.5 |
  | Ouro-2.6B | 64.7 | 50.3 | 52.7 |
  | Qwen3-1.7B | 32.0 | 22.0 | 34.0 |
  | Qwen3-4B | 61.3 | 51.3 | 54.5 |
  | Qwen3-8B | 73.0 | 66.7 | 59.1 |

- **Other findings [AR].**
  - RL did not beat SFT.
  - Table 14: last-step KV sharing cuts KV memory 4× (GSM8K 78.85 against 78.92; MATH-500 80.40 against 82.40).
  - A sibling file notes that mid-training includes SFT-style data.
- **Independent evidence:** none for Ouro itself; see the loop-retrofit papers below.

**Huginn 3.5B (2502.05171; v1 2025-02-07, v2 2025-02-17)**
- **Size and training.** 800B tokens; a recurrent block run up to r = 32 or more.
- **Claim [AR].** "up to a computation load equivalent to 50 billion parameters".
- **Numbers [AR].**
  - Roughly at the level of first-generation OLMo-7B.
  - GSM8K CoT 34.8 / 42.08 at r = 32, against OLMo-2-7B at 61.94 / 66.19.
  - The released checkpoint never had its learning rate cooled down.
- **Independent evidence.** 2507.02199 (2025-07-02): "increasing recurrence depth yields only marginal gains and falls well short of models that explicitly externalize reasoning steps".

**Loop retrofits on pretrained models** (sibling `architecture-capacity.md`, GF-3):
- *No Free Loop*, 2610.42030: only the looped 0.8B beats both baselines. At 4B and 9B, the loop does not beat the same model trained without it.
- *TaH2*, 2609.35748: existing loops scale more steeply but underperform at matched compute.
- *LoopRes*, 2611.31094 (authors): +29.1% over SFT at 2× compute on Qwen3-1.7B-Base.

**Device arithmetic** [OD, `gap_math_out.txt` F]. Assumptions:
- Q4_K_M at 4.85 bits/weight;
- each loop re-reads the weights from DRAM, which is true whenever the weights exceed the last-level cache;
- FLOPs count weights only, not attention over the context.

| | Ouro-1.4B R4 | Ouro-2.6B R4 | MiniCPM5-2B | gpt-oss-20b |
|---|---|---|---|---|
| KV per token (f16) | 196,608 B per loop | 393,216 B per loop | 43,008 B | 24,576 B |
| KV at 32k, last-step sharing | 6.4 GB | 12.9 GB | 1.41 GB | 0.81 GB |
| KV at 32k, every loop kept | 25.8 GB | 51.5 GB | — | — |
| Forward FLOPs per token | ≈ 9.9 GFLOP | ≈ 19.7 GFLOP | ≈ 4.0 | ≈ 7.2 |
| Decode at zero context: worst CPU / M1 / RTX 4050 | — | 3.6 / 9.1 / 28 tok/s (a dense 2.6B: 14 / 36 / 112) | 15 / 39 / 119 (§2.3) | does not fit on any of the three (§2.3) |
| llama.cpp architecture | none: `ouro` is absent from `src/llama-arch.cpp` (master, 2026-12-15) | none | `llama` | `gpt-oss` |

**Reading.**
- **Looping raises reasoning per *parameter*, not per FLOP.**
  - Ouro-2.6B R4 spends about 2.7× the per-token FLOPs of gpt-oss-20b (19.7 against 7.2 GFLOP).
  - It reads its weights four times per token.
  - So in memory-bound CPU decode it runs about 4× slower than a dense model with the same file size.
- **Knowledge capacity is unchanged by looping.** The authors report it stays at about 2 bits/param, so looping does not touch the knowledge side of the floor.
  - The Fact-check says looped models are "a published route around the floor".
  - That claim should be narrowed. Looping gets around the **reasoning-per-parameter** part of the floor, and pays for it in compute. It does not get around the knowledge part.
- **The thinking checkpoints are weaker at maths than current 2B models.** Ouro-2.6B-Thinking scores AIME25 50.3 (in-house harness) against MiniCPM5-2B's 86.5 (vendor harness). That comparison crosses harnesses, but the gap is 36 points.
- **Ouro cannot run in our stack.**
  - llama.cpp has no Ouro architecture.
  - The 2.6B's MHA KV cache is 12.9 GB at 32k, even with sharing.
  - Nanbeige4.3-3B (22 × 2 loop) is the only looped model llama.cpp runs, and its KV is 5.9 GB at 32k (§2.2).
- **Verdict.** Unchanged: looped models are out of budget because they need pretraining, and they are now also outside the runtime envelope. Third-party evidence does not support retrofitting a loop onto a model of 4B or more.

### G5. Tool-integrated maths

**gpt-oss-20b, 2508.10925 Table 3** [AR; `math-reasoning.md` also confirmed all 12 AIME cells, AR-S]. The tools are a Python tool running a stateful Jupyter notebook, plus browsing. The model card says gpt-oss-20b uses "over 20k CoT tokens per problem on average" on AIME. Scores are pass@1, no tools → with tools:

| Benchmark | low | medium | high |
|---|---|---|---|
| AIME 2024 | 42.1 → 61.2 (+19.1) | 80.0 → 86.0 (+6.0) | 92.1 → 96.0 (+3.9) |
| AIME 2025 | 37.1 → 57.5 (+20.4) | 72.1 → 90.4 (+18.3) | 91.7 → 98.7 (+7.0) |
| GPQA Diamond | 56.8 → 58.0 (+1.2) | 66.0 → 67.1 (+1.1) | 71.5 → 74.2 (+2.7) |
| HLE | 4.2 → 6.3 (+2.1) | 7.0 → 8.8 (+1.8) | 10.9 → 17.3 (+6.4) |

**Reading** [OD]:
- **Tools substitute for thinking tokens, the scarce resource on the CPU tier (G8).**
  - On AIME, tools are worth +7 to +20 points, most at low and medium effort.
  - Medium effort with tools (90.4) comes within 1.3 points of high effort without them (91.7).
  - The card says the reasoning level sets the average chain-of-thought length. The token counts per level appear only in Figure 3 and were not extracted [UV].
- **On GPQA, tools add only 1–3 points.** A Python tool does not supply missing knowledge; that remains the job of retrieval (ledger row "Retrieval").
- **The size of the gain for a 2B model is not established [UV].**
  - The 20B was post-trained for tool use. A 2B base gets the gain only after tool-integrated SFT/RL.
  - The nearest primary evidence is rStar2-Agent (2508.20722; 14B, Python tool): AIME24 80.6, AIME25 69.8, with about 35–40% fewer tokens [AR-S].
- **Fairness.** Tools help the 20B as well (98.7). A "beats 20B" claim must fix the tool setting on **both** sides.
- **Product fit.**
  - The app's rule is that Rust engines compute every figure.
  - A model that writes the formula or query and lets the engine evaluate it gets exact arithmetic by construction.
  - That is tool-integrated reasoning with in-process tools.

### G6. ProRL at 1.5B (2505.24864, 2025-05-30)

**Table 1, pass@1** (DeepSeek-R1-Distill-Qwen-1.5B → Nemotron-Research-Reasoning-Qwen-1.5B) [AR]:

| Benchmark | Base | ProRL | Δ |
|---|---|---|---|
| AIME24 | 28.54 | 48.13 | +19.59 |
| AIME25 | 22.71 | 33.33 | +10.62 |
| AMC | 62.58 | 79.29 | +16.71 |
| MATH | 82.90 | 91.89 | +8.99 |
| Minerva | 26.38 | 47.98 | +21.60 |
| OlympiadBench | 43.58 | 60.22 | +16.64 |
| Average | 44.45 | 60.14 | +15.69 |

- **Settings [AR].**
  - 16 rollouts, temperature 1.2.
  - 8k context, raised to 16k for the last ~200 steps; more than 2k steps in total.
  - About 16k H100-hours on 4 × 8 H100. That is ≈ $32–48k at $2–3/h [OD; prices UV].
  - The 7B reference scores AIME25 40.83.
  - The 1.5B base scores GPQA 15.86 (Table 3).
- **The gain shrinks where the base is already strong.** The boundary gain correlates strongly and negatively with the base's pass@128. On maths tasks where the base is already strong, pass@k is "decreased or unchanged".
- **Licence.** Weights and data are CC-BY-NC-4.0. So ProRL is usable only as a recipe, not as a teacher or a shipped model (sibling `distillation.md`).
- **Cheaper alternative: JustRL** (2512.16649, 2025-12-18; Apache-2.0, `hbx/JustRL-DeepSeek-1.5B`). It reports 54.9% and 64.3% averages over nine maths benchmarks for two 1.5B models, with 2× less compute than comparable recipes [AR, abstract].

**What changes.**
- **It confirms the Fact-check's refutation of "+3–8 at most".**
- **RL on a weak base does not reach a strong base.** ProRL's AIME25 33.33 is 53 points below MiniCPM5-2B's 86.5 (cross-harness).
- **The gain will be smaller on MiniCPM5-2B.** Because of the negative pass@k correlation, and because the vendor has already put MiniCPM5-2B through RL and on-policy distillation.
- **Its cost is above the $3k tier.**

### G7. MiniCPM5-2B's own maths rows

**The card** (Hugging Face openbmb/MiniCPM5-2B, Apache-2.0; created 2026-09-06, modified 2026-11-09) [AR]:
- **Size.** 2,516,756,480 parameters, of which 1,981,982,720 are non-embedding.
- **Architecture.** 42 layers; GQA with 16 Q / 2 KV heads; context 131,072; standard `LlamaForCausalLM`.
- **Post-training.** 400B tokens of deep-thinking SFT, then RL, then on-policy distillation that merges 16 RL experts.
- **Releases.** Base, Midtrain and SFT checkpoints, GGUF files and a draft model.
- **Recommended sampling.** Temperature 1.0, top_p 0.95, min_p 0.0.

**Maths rows** [AR]. The vendor ran every column; † marks an Artificial Analysis value.

| Benchmark | MiniCPM5-2B | LFM2.5-2.6B | Qwen3.5-2B | Gemma-4-E2B-it | Qwen3.5-4B | granite-4.2-3B | Nemotron-3-Nano-4B | Gemma-4-E4B-it | LFM2.5-8B-A1B |
|---|---|---|---|---|---|---|---|---|---|
| AIME 2025 | **86.5** | 41.9 | 29.6 | 31.7 | 78.8 | 79.4 | 56.3 | 37.1 | 46.0 |
| AIME 2026 | **86.5** | 45.2 | 29.0 | 39.8 | 82.7 | 83.5 | 62.1 | 45.0 | 56.7 |
| HMMT Feb 2026 | 63.8 | 33.7 | 20.5 | 17.8 | **64.0** | 60.8 | 51.3 | 30.1 | 38.5 |
| MATH-500 | 94.6 | 89.6 | 85.8 | 85.4 | **99.0** | 97.0 | 91.6 | 88.2 | 93.2 |
| GPQA-Diamond† | 70.2 | 55.8 | 45.6 | 43.3 | **77.1** | 55.9 | 51.3 | 57.6 | 51.3 |
| MMLU-Pro | 70.8 | 65.2 | 64.3 | 56.0 | **78.0** | 65.8 | 65.7 | 68.3 | 63.1 |

**Reading.**
- **Settings not disclosed for the maths rows [UV]:** thinking budget, maximum output tokens, and number of samples averaged. Without them, the cross-source comparison with gpt-oss-20b cannot be put at an equal budget. (gpt-oss-20b high averages over 20k CoT tokens.)
- **Contamination risk.**
  - AIME 2026 (February 2026) and HMMT February 2026 postdate most base-model pretraining, which lowers the risk compared with AIME24/25.
  - But the card was created in September 2026, so overlap with post-training data cannot be excluded [UV].
- **Against 3–4B models on its own card.** The 2B ties or beats every one of them on AIME, including Qwen3.5-4B (86.5 against 82.7 on AIME 2026). It trails Qwen3.5-4B on HMMT by 0.2.
- **Against gpt-oss-20b** (cross-source, AIME 2025) [OD]:
  - −5.2 against high effort;
  - −12.2 against high effort with tools;
  - +14.4 against medium effort.
- **GPQA is flagged as open.**
  - GPQA-Diamond 70.2† (Artificial Analysis) against gpt-oss-20b high 71.5 (OpenAI) is cross-source and was not fetched here [UV].
  - If it holds, GPQA is less capacity-bound than this file has assumed.
  - The knowledge verdict should then be stated for recall-heavy benchmarks (SimpleQA class), with GPQA marked open.

### G8. Device cost of the settings that produce maths parity

**Method** [OD, `gap_math_out.txt` D]:
- The table gives long chain-of-thought decode time for one answer.
- Per-token time grows linearly with context: t_total = (W·T + kv·T²/2)/(η·BW).
- η·BW comes from §2.3; the worst-CPU row uses the [UV] calibration point.
- Single stream, no batching, prompt ignored.

| Model (Q4) | Device | 8k tokens | 16k | 20k | 40k |
|---|---|---|---|---|---|
| Qwen3.5-2B | worst CPU | 8.8 min | 18.2 | 22.6 | 48.9 |
| Qwen3.5-2B | Apple M1 | 3.5 | 7.3 | 9.0 | 19.5 |
| Qwen3.5-2B | RTX 4050 Laptop | 1.1 | 2.4 | 2.9 | 6.3 |
| MiniCPM5-2B | worst CPU | 10.2 | 22.7 | 28.9 | 71.0 |
| MiniCPM5-2B | Apple M1 | 4.1 | 9.0 | 11.5 | 28.3 |
| MiniCPM5-2B | RTX 4050 Laptop | 1.3 | 2.9 | 3.7 | 9.2 |
| VibeThinker-1.5B | worst CPU | 7.0 | 15.4 | 19.6 | 48.1 |
| VibeThinker-1.5B | Apple M1 | 2.8 | 6.1 | 7.8 | 19.2 |
| VibeThinker-1.5B | RTX 4050 Laptop | 0.9 | 2.0 | 2.5 | 6.2 |

**Inputs.**

| Model | Weights read per token (W) | KV per token |
|---|---|---|
| Qwen3.5-2B | 1.34 GB (§2.2) | 12,288 B (§2.2) |
| MiniCPM5-2B | 1.44 GB, back-derived from §2.3's 15 tok/s | 43,008 B |
| VibeThinker-1.5B | ≈ 0.985 GB, an estimate rather than a GGUF file size [UV] | 28,672 B, from its config |

The GPU rows ignore the fixed overhead per token. §2.3 says that overhead can cut real decode to 60–85% of these figures.

**Reading.**
- **Maths parity at 1.5–2B is a claim about 20–40k thinking tokens.** Per hard problem, that takes:
  - 20–71 minutes on the worst laptop;
  - 8–28 minutes on an M1;
  - 2.5–9 minutes on an RTX 4050 Laptop.
- **gpt-oss-20b does not fit on any of those three devices (§2.3).** On them, the real comparison is a slow 2B against no 20B at all.
- **A maths feature that can ship on the CPU tier needs tools (G5) and short budgets, not AIME-style thinking.**

### G9. Do these findings change the conclusions?

**Yes, in five places. Elsewhere they confirm the Fact-check.**

1. **The maths verdict changes** (§0, §7 and the Fact-check's corrected statement).
   - The status stays "unknown until measured in one harness", but the prior moves:
     - two 1.5–2B models report AIME scores at or above gpt-oss-20b at *medium* effort without tools;
     - one of them (MiniCPM5-2B) is 5.2 points below *high* effort.
   - Parity with gpt-oss-20b at low or medium effort is likely available off the shelf.
   - Parity with high effort is unproven.
   - Nobody shows parity with the 20B when it uses tools.
   - All of it is vendor- or author-run, unreplicated, and cross-source against gpt-oss-20b.
2. **Base selection becomes the dominant maths lever, which changes the ledger's weights.**
   - On one vendor harness, MiniCPM5-2B leads Qwen3.5-2B by 43–58 points. That spread is larger than any post-training method in the ledger: ProRL adds +10.6 to +19.6 on AIME, and PRM search adds +14 at 7B.
   - On vendor numbers, MiniCPM5-2B (Apache-2.0, with Base, Midtrain and SFT checkpoints released) gives most of what the ledger's maths rows promise.
   - Its weakness on our tiers is decode cost. Full attention on 42 layers makes it the slowest 2B at long context (G8).
3. **Tool-integrated reasoning moves up to rank 3.** The new evidence is same-model and same-harness (+7 to +20 on AIME). Tools also substitute for thinking tokens, which the CPU tier lacks.
4. **PRM and MCTS search split in two.**
   - Runtime PRM search becomes a GPU-tier or offline feature, for three reasons:
     - it takes hours per AIME problem on the worst CPU;
     - its gain shrinks as the policy gets stronger;
     - the 1B fails on AIME24 even at N = 512.
   - Its best use for us is as an offline data engine.
   - Runtime verify-and-retry with exact Rust verifiers at k ≤ 4 stays.
5. **Fact-check #18 is corrected.** The Qwen3.5-2B gap is 62.1 points, not 49.8 (G0).

**Confirmed or sharpened, not reversed:**
- **Capacity floor.** An MoE-aware law (Joint MoE) gives a parameter-term gap of 0.07–0.08 nats against gpt-oss-20b. That is inside the Fact-check's 0.05–0.11 range.
- **Size framing.**
  - The active-parameter gap is 1.5–1.6× for MiniCPM5-2B; the Fact-check had said 1.5–2.1×.
  - The total-parameter gap is 8.3×.
  - The knowledge-capacity gap is 6–24×.
- **ProRL.** It confirms the refutation of "+3–8 at most". Its CC-BY-NC licence and the negative correlation with base pass@k limit what it does for us.
- **Looped models.** They stay at the bottom, now for a runtime reason as well as a budget reason. The Fact-check's "route around the floor" is narrowed to the reasoning-per-parameter part of the floor.
- **Knowledge.** A 2B still cannot match a 20B on recall. GPQA is flagged as open because of MiniCPM5-2B's third-party 70.2† [UV].

### G10. Revised ranked technique ledger (replaces the Fact-check's ledger where they differ)

| Rank | Technique | Expected gain for 1–2B | Evidence (status) | Change from the Fact-check ledger |
|---|---|---|---|---|
| 1 | Measure everything in one harness at equal token budgets:<br>• Models: MiniCPM5-2B, VibeThinker-1.5B, Qwen3.5-2B and LFM3-1.7B against gpt-oss-20b at low, medium and high effort.<br>• Tools: each run both with and without a code tool.<br>• Test sets: AIME 2026, HMMT Feb 2026 and a private app maths set.<br>• Metric: pass@1 averaged over ≥ 16 samples. | Decides every "beats" claim | None yet; required. Needs a GPU, not this container. | Scope made explicit: tool setting and post-cutoff test sets |
| 2 | Base selection using that harness | 43–58 pp spread on AIME/HMMT between MiniCPM5-2B and Qwen3.5-2B on one vendor card | Moderate (vendor same-harness; unreplicated) | Evidence upgraded from cross-source to vendor same-harness; now the largest maths lever |
| 3 | Tool-integrated reasoning: the model writes formulas, queries and small programs, and the Rust engines evaluate them | +7 to +20 on AIME for gpt-oss-20b (same model); substitutes for thinking tokens; size for a 2B [UV] | Moderate [AR 2508.10925; AR-S 2508.20722] | Up from 4 |
| 4 | SFT on verified teacher traces of app tasks, with a diversity-first recipe (VibeThinker's SFT stage as template) | +8 to +20 pp in-domain (mode about +12) | Moderate–strong | Was 3; recipe note added |
| 5 | Offline search as a data engine: MCTS/PRM or exact-verifier rollouts that generate verified traces (rStar-style) | Feeds ranks 4 and 7; rStar's 1.5B gained +23.6 on MATH from self-evolved training alone (51.2 → 74.8, policy greedy) | Moderate [AR 2501.04519] | New (split from old rank 7) |
| 6 | On-policy distillation (OPD) from a licence-clean teacher, with stochastic horizons | +1 to +12 pp in-domain | Moderate [AR] | Was 5 |
| 7 | RLVR across many environment variants. Use prolonged RL (ProRL/JustRL recipes) only if the measured base pass@k leaves headroom | −9 to +31 pp per narrow task. ProRL: +10.6 to +19.6 on AIME from a weak 1.5B base; less from a strong one | Moderate [AR 2505.24864, 2512.16649] | Old ranks 6 and 11 merged. ProRL's ≈ 16k H100-h is above the $3k tier |
| 8 | Runtime verify-and-retry against exact Rust verifiers, k ≤ 4 on CPU | +2.5 to +15 pp | Moderate [AR 2408.03314] | Was half of old rank 7; PRM search moved to rank 13 |
| 9 | Quantisation choice: Q5_K_M/Q6_K, or QAD if a measured Q4 loss exceeds about 3 pp | Protects about 2 pp on average | Moderate | Was 8 |
| 10 | Hybrid-attention base plus prompt/KV-prefix caching | Long context fits; prefill avoided on repeat; decides whether long CoT is affordable (G8) | Strong (config arithmetic) | Was 9; now weighed against rank 2, because MiniCPM5-2B uses full attention |
| 11 | Retrieval over user data instead of stored knowledge | Turns knowledge failures into in-context tasks; the only lever on the knowledge axis | Strong (capacity law; tools add only 1–3 points on GPQA) | Was 10 |
| 12 | Long-CoT maths distillation and RL to AIME level (VibeThinker-style), shipped as an opt-in "deep think" mode | AIME parity with gpt-oss-20b medium claimed at 1.5B; 20–70 min per hard problem on the worst CPU | Weak–moderate (unreplicated) [AR 2511.06221] | Was 12; cost noted |
| 13 | Runtime PRM/MCTS search (a separate 1.5–8B verifier, 8–512 samples) | +8 to +40 pp on MATH-500, shrinking as the policy gets stronger; fails on AIME24 at 1B | Moderate [AR 2502.06703, 2501.04519] | Split from old rank 7; GPU tier only |
| 14 | Mid-training on about 100B domain tokens | 0 to +10 pp (mode +4) | Weak–moderate | Was 13 |
| 15 | Sub-4-bit QAT | Footprint −25–40% claimed; collapse risk below 4 bits | Weak | Was 14 |
| 16 | Pretraining, looped architectures (Ouro, Huginn) or loop retrofits | None at our budget. No llama.cpp support; about 4× decode cost; 12.9 GB KV at 32k (Ouro-2.6B) | Strong (negative) | Was 15; runtime reasons added |

### G11. Revised "Can a 1–2B model beat 20B-class models?" (replaces the Fact-check's corrected statement where they differ)

| Axis | Can a 1.5–2B model match gpt-oss-20b? | Best evidence | Condition |
|---|---|---|---|
| Competition maths without tools, against low/medium effort | **Likely** (authors report) | MiniCPM5-2B AIME25 86.5 and VibeThinker-1.5B 74.4, against gpt-oss-20b medium 72.1 and low 37.1 | Needs 20–40k thinking tokens; unreplicated; cross-source |
| Competition maths without tools, against high effort | **Not shown** | −5.2 (MiniCPM5-2B), −17.3 (VibeThinker) | — |
| Competition maths against gpt-oss-20b with tools | **No evidence** | The best 2B without tools is 12.2 below 98.7 | A 2B with tools is unmeasured |
| The app's verifiable tasks, with the Rust engines as tools | Plausible, unmeasured | — | Rank 1 harness |
| Science QA (GPQA-Diamond) | **Open** | MiniCPM5-2B 70.2† (third-party) against 71.5; VibeThinker 46.7 | [UV] |
| Knowledge recall | **No** | Capacity ≈ 0.17–0.63 GB against ≈ 4 GB | — |

**Honest wording:** "On verifiable maths and tool tasks, a 2B model can rival 20B-class mixture-of-experts models, which have about 1.5× its active parameters, when it is allowed long thinking or tools. It cannot match them on general knowledge." Any "ten times its size" claim must say "total parameters".

**Answer to the owner's goal** (a 1–2B model that beats ~20B models in raw intelligence, including complex maths):
- **The maths half is within reach on published numbers.** The way to get there is to *choose* the right open base (MiniCPM5-2B, Apache-2.0), not to build one.
- **The cheapest further lever is tool use** through the app's own engines.
- **"Raw intelligence" across the board is not within reach.**
  - Knowledge recall is limited by capacity.
  - Maths parity costs 20–40k thinking tokens, which only GPU-class or Apple-silicon machines can afford interactively.
- **None of the parity numbers has been reproduced.** Rank 1 is the first thing to fund.

### G12. Still unverified after this pass

- **Independent reproductions** of VibeThinker-1.5B and of the MiniCPM5-2B maths rows: none found. Web search was exhausted before this was finished.
- **MiniCPM5-2B card.** The thinking budget, maximum tokens and sample count behind the maths rows are not disclosed. The Artificial Analysis values (GPQA-Diamond 70.2† and others) were not fetched.
- **Tool-integrated reasoning at 1–2B.** The size of the gain is unknown.
- **gpt-oss.** The chain-of-thought length per reasoning level is shown only in Figure 3 and was not extracted.
- **2502.06703.** Whether Table 4 counts PRM FLOPs, and why Tables 3 and 5 disagree.
- **Device figures.**
  - All device minutes inherit the [UV] worst-CPU calibration of §2.3.
  - The VibeThinker weight size is an estimate.
  - The Ouro decode estimate assumes the weights are re-read from DRAM on every loop.
- **Joint MoE dense-equivalents** are extrapolations beyond the fitted range.
- **Not read.** 2611.33515 (on the safety of reasoning-tuned models) surfaced in an arXiv query but was not read.

### G13. Sources added by this gap-fill

**Full text read:**
- 2410.19034, *Mixture of Parrots* (v1 2024-10-24; v2 2025-03-01).
- 2501.12370, *Parameters vs FLOPs* (2025-01-21), including Table 3 and Appendix E.
- 2502.05172, *Joint MoE Scaling Laws* (2025-02-07), including Table 4.
- 2502.06703, *Can 1B LLM Surpass 405B LLM?* (2025-02-10), Tables 3–6.
- 2501.04519, *rStar-Math* (2025-01-08), Tables 5, 9 and 10.
- 2511.06221, *VibeThinker-1.5B* (2025-11-09).
- 2510.25741, *Ouro: Looped Language Models*, v5 (2026-07-01; v1 2025-10-29), Tables 8, 9 and 14.
- 2502.05171, *Recurrent Depth* (v2 2025-02-17).
- 2505.24864, *ProRL* (2025-05-30), Tables 1 and 3.
- 2508.10925, *gpt-oss-120b & gpt-oss-20b Model Card* (v1 2025-08-08), Table 1, Table 3 and §2.5.3.

**Abstracts or sibling files only:**
- 2507.02199 (2025-07-02): critique of recurrent depth; abstract.
- 2512.16649, *JustRL* (2025-12-18): abstract.
- 2610.42030 *No Free Loop*, 2609.35748 *TaH2* and 2611.31094 *LoopRes*: via the sibling `architecture-capacity.md`.

**Model cards and configs (Hugging Face, fetched 2026-12-15):**
- openbmb/MiniCPM5-2B model card.
- Qwen3.5-2B model card.
- `config.json` for ByteDance/Ouro-1.4B, ByteDance/Ouro-2.6B-Thinking and WeiboAI/VibeThinker-1.5B.

**Code:** llama.cpp `src/llama-arch.cpp` (master, fetched 2026-12-15).
- Present: `llama` (line 11), `qwen2` (34), `qwen35` (45), `minicpm` (61), `minicpm5_moe` (132), `gpt-oss` (143), `lfm3` (146), `nanbeige` (182), `inkling2_loop` (196).
- Absent: no `ouro` entry.
