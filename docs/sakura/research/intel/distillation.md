# Distillation: how much intelligence can we push into a 1–2B on-device model?

Dimension: **distillation** (logit, sequence-level, on-policy, cross-tokenizer, agentic; scaling laws; teachers, licences and compute).
Date of research: 2026-12-15. Author role: senior ML researcher (research agent). Nothing here was trained or benchmarked by us. Every figure is labelled:

- **[AR] authors report**: the paper or model card states it.
- **[IR] independently reproduced**: someone other than the authors measured it.
- **[OD] our derivation**: arithmetic we ran (code shown).
- **[UV] unverified**: we could not read the primary source this session.

Access notes. arxiv.org, openreview, semanticscholar and thinkingmachines.ai were blocked by the network proxy. Papers were read from the Hugging Face paper mirror (`huggingface.co/papers/<id>.md`); a few were read from GitHub (the Qwen3 report PDF) or from model cards. The web-search budget for this run ran out before the Thinking Machines on-policy distillation blog (Oct 2025) could be checked, so its numbers are not quoted. Hugging Face config and tokenizer metadata were fetched directly. Scratch scripts are in `work-distillation/scripts/`.

---

## 0. Bottom line

1. **The best lever is same-tokenizer on-policy distillation (OPD) after an off-policy SFT cold start.** OPD minimises per-token reverse KL on the student's own rollouts.
   - Qwen3, distilling an 8B model: OPD beat RL by +6.8 on AIME'24 and +10.0 on AIME'25, using about 1/10 of the GPU hours (1,800 vs 17,920) [AR, 2505.09388 Table 21].
   - Every 2026 OPD paper we read builds on this recipe.
2. **At 1–2B the gains are real but capped. Four results bound them:**
   - **Pass@n ceiling.** In 27 out of 27 cases, OPD did not raise a small student's pass@1 above that same student's starting pass@n [AR, 2609.37326].
   - **Thinking mode.** Long chain-of-thought (CoT) distils badly at 0.6–1.7B, and those students "fail to learn to stop". A 1.7B non-thinking student reached 0.739 of its teacher; a thinking student reached 0.458 [AR, 2609.37326 Table 1].
   - **Teacher size.** Same-family OPD gains from teacher size only up to about the student's own size. Given equal teacher scores, a smaller teacher transfers better [AR, 2609.32722].
   - **Knowledge capacity.** A model stores about 2 bits of knowledge per parameter, and only about 0.7 bits per parameter at int4 [AR, 2404.05405 Result 8]. Distillation cannot add knowledge a 2B model has no room for.
3. **Our hardware makes long reasoning impractical on the main CPU tier.** At 12–18 tok/s, a 32k-token "thinking" trace takes 30–45 minutes, and an 8k trace takes 7–11 minutes [OD, §9]. Published small-model math scores rely on 32k–38k-token budgets and averages over 64 samples [AR, 2505.09388 §4.6; R1-Distill card]. **The inline tier must be non-thinking. The agent tier gets a short, capped thinking budget.**
4. **For "complex mathematics" the app's design already gives the winning strategy: delegate the arithmetic.** The model formulates the problem and Rust computes the answer.
   - Tools help even very large models: gpt-oss-20b goes from 91.7 to 98.7 on AIME 2025 with tools [AR, 2508.10925 Table 3].
   - Agent distillation with code tools lets a 0.5–3B model match CoT-distilled models 2–4× its size [AR, 2505.17612 §6].
   - So we should distil "formulate → call engine → read result → explain" trajectories through the app's own harness, and avoid free-form long math CoT.
5. **Can a 1–2B model beat 20B-class models?**
   - **Yes**, on the app's narrow, verifiable, tool-mediated tasks, provided it is distilled through the app's harness and both models are evaluated through the same grammar.
   - **No**, on broad knowledge.
   - **On paper only** for competition math: a vendor reports MiniCPM5-2B at 86.5 on AIME25 vs 91.7 for gpt-oss-20b on high effort without tools, a gap of 1.56 problems out of 30. That score needs thinking budgets the CPU tier cannot afford. Details in §13.
6. **Teachers.** Both shortlisted families have byte-identical tokenizers from the smallest model up to permissively licensed teachers. We checked `tokenizer.json` hashes (§5.4):
   - **Qwen3.5**: 0.8B, 2B, 4B, 9B, 27B and 397B-A17B, all Apache-2.0.
   - **MiniCPM5**: 1B, 2B and 15B-A2.5B, all Apache-2.0.
   - So no cross-tokenizer machinery is needed.
7. **Budget** [OD, §9]. Each tier includes a 3–5× overhead factor on ideal FLOPs. That factor is calibrated against Qwen3's reported 1,800 GPU-h, where our FLOP model came out 4.2× low.

   | Tier | Contents | GPU-h | Cost |
   |---|---|---|---|
   | Minimum useful | harness SFT + inline OPD | 120–200 | $300–1,000 |
   | Recommended | both tiers, agent OPD, a second teacher, short GRPO | 1,000–1,600 | $2.4k–8k |
   | Ambitious | adds 20B tokens of logit-KD mid-training plus long-CoT OPD | 4,300–7,200 | $11k–36k |

   Returns flatten well before the ambitious tier for our use case.

---

## 1. What "intelligence" means for this product (scoping the target)

The product constraints set the distillation target.

| Constraint | Consequence for distillation |
|---|---|
| The model never produces numbers; Rust engines compute every figure | Math ability means **formulation**: choosing the engine and call, mapping the user's words to parameters, and checking the returned value makes sense. Competition-style arithmetic CoT is mostly wasted capacity. |
| Tool calls are grammar-constrained (llama.cpp GBNF) | Syntax errors are already impossible. The distilled skill is **semantic**: which tool to call, the right arguments, when no tool is needed, and when to ask the user. |
| CPU decode 12–18 tok/s; prefill 45–90 tok/s | Long prompts and long CoT are expensive. Distil **short** reasoning and keep system prompts and tool schemas compact. Retrieval or memory that inflates the prompt costs seconds per 1k tokens (§9). |
| GGUF ~4–6 bit | Distilled skills must survive Q4. Fact-check in `base-models.md`: RelyToolBench dropped from 23.64 to 11.28 at Q4 for one model. Evaluate the shipped quantisation, not BF16. |
| User does not want AI "shoved down your throat" | The distillation set must include **abstention** ("no action", "ask a clarifying question", "this needs no AI"), with calibration as a goal. OPD tends to make models overconfident (§2.6). |

---

## 2. Logit / distribution distillation

### 2.1 Forward KL vs reverse KL

The two objectives:

- **Forward KL**, KL(p_T‖q_S), "mean-seeking": the student must cover all of the teacher's probability mass.
- **Reverse KL**, KL(q_S‖p_T), "mode-seeking": the student puts its mass where the teacher puts high mass.

Evidence on which to use:

- **MiniLLM** argued that reverse KL suits generative LMs because forward KL makes a small student over-estimate the teacher's low-probability regions. It optimised reverse KL with policy gradient, for students of 120M–13B [AR, 2306.08543 abstract].
- **GKD (generalized KD)** found that the best divergence is task-dependent, and that reverse KL / JSD do well for instruction tuning [AR, 2306.13649 §5].
- **Counter-evidence, "Rethinking KL":** forward and reverse KL "share the same optimization objective and both converge after a sufficient number of epochs". Reverse KL focuses on the tail early in training and forward KL on the head [AR, 2404.02657 abstract]. The choice matters mostly when training budgets are short.
- **Pretraining-scale distillation:** forward KL consistently beat reverse KL. τ = 1 was optimal, and top-k/top-p truncation of teacher logits hurt unless mixed with next-token prediction [AR, Busbridge et al. 2502.08606 App. G.4–G.5].
- **NVIDIA task-specific study:** a temperature above 1 "drastically hurts", and mixing CE with KL was worse than KL alone in their setting [AR, 2606.24747 App. A].

**Practical rule:**
- On fixed corpora (off-policy, pretraining or mid-training): forward KL, τ = 1, full or unbiased-sampled logits.
- On student rollouts (on-policy): reverse KL.

### 2.2 On-policy distillation family

| Method | Core idea | Small-model evidence |
|---|---|---|
| GKD (2306.13649, ICLR 2024) | Mix of fixed data and student-generated data; any divergence (generalised JSD β) | T5 students. Relative to the gain plain KD gives, GKD's gain is 2.1× (summarisation), 1.7× (translation) and 1.9× (arithmetic). Task-agnostic: +2% BBH, +1% MMLU. Gains grow with the on-policy fraction; at least ~25% on-policy data needed [AR, §5]. |
| MiniLLM (2306.08543) | Reverse KL by policy gradient | 120M–13B; better calibration and less exposure bias than baselines [AR]. |
| DistiLLM (2402.03898) / DistiLLM-2 (2503.07067, ICML 2025) | Skew KL; contrastive: raise the likelihood of teacher responses, lower it for student responses | Instruction-following and code; DistiLLM-2 also used for preference alignment and VLMs [AR abstract]. |
| SKD, speculative KD (2410.11325) | Student proposes tokens; the teacher replaces poor ones, so data is generated on the fly | Addresses both off-policy mismatch and low-quality on-policy samples [AR abstract]. |
| Qwen3 strong-to-weak (2505.09388 §4.5) | Off-policy (teacher outputs in /think and /no_think) → on-policy logit distillation from Qwen3-32B or 235B-A22B | Table 21 below; the most important single result. |
| OPD as in Thinking Machines (Oct 2025 blog) | Per-token reverse KL used as an advantage inside an RL loop, with clipping | Not fetched [UV]. 2609.37326 and 2604.13010 use and cite this formulation. |

**Qwen3-8B, Table 21 [AR, 2505.09388 Table 21].** Pass@64 in parentheses; thinking mode; max output 32,768 tokens (38,912 for AIME); 64 samples for AIME. Both rows below start from the same off-policy distilled checkpoint.

| Method | AIME'24 | AIME'25 | MATH500 | LCB v5 | MMLU-Redux | GPQA-D | GPU hours |
|---|---|---|---|---|---|---|---|
| Off-policy distillation | 55.0 (90.0) | 42.8 (83.3) | 92.4 | 42.0 | 86.4 | 55.6 | – |
| + RL | 67.6 (90.0) | 55.5 (83.3) | 94.8 | 52.9 | 86.9 | 61.3 | 17,920 |
| + On-policy distillation | **74.4 (93.3)** | **65.5 (86.7)** | **97.0** | **60.3** | **88.3** | **63.3** | **1,800** |

- OPD also raised pass@64, where RL did not; RL never expands pass@k beyond the base (Yue et al. below). This fits the theory that a teacher can add reasoning patterns RL cannot.
- Qwen used exactly this recipe for its 0.6B–14B models; the 1.7B results are in Table 19.

**Distillation pretraining (Gemma 2) [AR, 2408.00118].**
- 2B model trained on 500B tokens: from scratch 60.3 vs distilled from a 7B teacher 67.7 (3-benchmark average, Table 6).
- Perplexity with a 7B teacher (Table 7): 200M 23→21, 400M 19→17, 1B 17→15.
- Small Gemma 2 models were trained on more than 50× compute-optimal tokens (2B on 2T tokens), and post-training also used on-policy distillation.

### 2.3 2026 OPD literature: what works and what breaks

| Paper (date) | Finding | Relevance |
|---|---|---|
| **2609.37326** OPD at small scale (Sep 2026) | Qwen3-8B teacher → 4B/1.7B/0.6B students; per-token clipped reverse-KL advantage; DAPO-Math-17k; 7,168-token rollouts. **p@1 never exceeds the student's starting p@n (27/27).** Table 1, mean over AIME 2026 / AMC23 / GSM8K-200 below. Small thinking students "fail to learn to stop". | Sets the ceiling. Pre-train or SFT for coverage first, then OPD to sharpen. **Non-thinking mode is the right target at ≤2B.** |
| **2609.32722** same-family OPD scaling (Sep 2026) | Qwen2.5 0.5–14B, math. Gold score is linear in √(reverse KL) early, then noisy. Teacher benefit grows only up to ~student size. Joint law below. An off-policy SFT cold start *harms* weak-to-strong OPD. Teacher-assistant chains do **not** beat direct OPD. | Pick the best-scoring teacher of modest size; stop early; do not build teacher-assistant chains. |
| **2604.13016** Rethinking OPD (Apr 2026) | OPD succeeds only if (i) student and teacher share **compatible thinking patterns** and (ii) the teacher offers **genuinely new capability**. Same-family 1.5B and 7B teachers look "distributionally indistinguishable" to the student. Successful OPD aligns a small shared token set holding 97–99% of the mass. Fixes: off-policy cold start; teacher-aligned prompt selection. | Choose a teacher that is better *on our tasks*, not just bigger. Cold start with the teacher's own outputs. |
| **2603.25562** OPD failure modes (Mar 2026) | Sampled-token OPD is fragile on long horizons: imbalanced one-token signal, unreliable teacher guidance on student-generated prefixes, and tokenizer / special-token mismatch. Fix: **teacher top-K local support matching** (truncated reverse KL) + top-p rollouts + **special-token masking**. Better on math and multi-task agentic+math. | Adopt all three fixes. Tool-call special tokens must be masked or handled. |
| **2604.13010** Lightning OPD (Apr 2026) | Offline OPD: precompute teacher log-probs on SFT-model rollouts. Requires **teacher consistency** (the same teacher for SFT data and OPD), otherwise there is irreducible bias. Table 1 below. 8B: 69.9 AIME'24 in 30 GPU-h; ~4.0× more efficient than standard OPD. | Lets us run OPD without a live teacher server. Use the same teacher for SFT traces and OPD. |
| **2602.15260** prefix OPD (Feb 2026) | OPD signal concentrates in output prefixes. Distilling only prefixes, with early-terminated sampling, cuts cost [AR abstract]. | Cheap variant for long agent traces. |
| **2606.30406** MOPD (Jun 2026) | Multi-teacher OPD: per-domain RL teachers distilled into one student on its own rollouts. On Qwen3-30B-A3B it beats Mix-RL, Cascade RL, off-policy fine-tuning and parameter merging; used in MiMo-V2-Flash [AR]. | Lets separate finance/tax, docs/sheets and planning specialists merge into one student. |
| **2605.07725** SOD (May 2026) | OPD on tool-integrated reasoning cascades errors (one wrong tool call derails the rest). Step-wise reweighting by step-level divergence. Teacher Qwen3-4B+GRPO → Qwen3-0.6B/1.7B. **+20.86% (0.6B) and +18.50% (1.7B) relative** over OPD. The 1.7B student recovers 69.8% of the teacher vs 58.9% for OPD. 0.6B: 26.13% avg@32 on AIME 2025 (T=1.0, top-p 0.6, 5 runs). **SFT and GRPO both failed to beat the untouched model at 0.6B** [AR]. | Directly applicable to the agent tier. |
| **2604.16830** CaOPD (Apr 2026, Salesforce) | A "Scaling Law of Miscalibration": OPD raises accuracy but traps models in overconfidence, because the teacher's supervision is formed with privileged context. Proposes calibration-aware OPD [AR]. | Product-critical: a model that knows when not to act. |
| **2601.18734** OPSD (Jan 2026) | Self-distillation: the same model acts as teacher when given privileged info (a verified solution) and as student without it. "4–8× token efficiency compared to … GRPO" [AR]. | A no-teacher-cost option. Our privileged info = the Rust engine's correct call and result. |
| **2502.02671** teacher hacking (Feb 2025) | With a fixed offline dataset the student over-fits the teacher's imperfections ("teacher hacking"). Online or on-policy data generation mitigates it [AR]. | One more reason for an on-policy phase. |
| **2503.16870** sparse logits (Mar 2025) | Caching top-K teacher probabilities gives *biased* estimates, hurting performance and calibration. Importance-sampled "Random Sampling KD" is unbiased, with <10% overhead over CE, tested at 300M–3B [AR]. | If we cache logits offline, sample them; do not just keep the top-K. |
| **2605.23857** "Strong Teacher Not Needed?" (May 2026) | In pretraining, even small or undertrained teachers improve larger students when the LM and KD losses are mixed properly. Pushing the teacher further (more parameters or tokens) "can saturate or even reverse" the gains [AR abstract]. | Counter-evidence to "biggest teacher wins". |

**2609.37326, Table 1 [AR].** Three-benchmark mean pass@1.

| Mode | Teacher p@1 | 0.6B | 1.7B | 4B |
|---|---|---|---|---|
| Non-thinking OPD | 0.595 | 0.048→0.328 | 0.294→0.440 (0.739 of teacher) | 0.427→0.549 |
| Thinking (external SFT) | 0.857 | – | 0.358→0.392 (0.458 of teacher) | 0.532→0.651 |

**2609.32722, joint law [AR].**

```
1 − G_peak = A · Ñ_S^(−α) · (Ñ_T^eff)^(−β) · (1 − G_T^eff)^ζ,    Ñ_T^eff = min(N_T, N_S) / 1B

vanilla OPD : A = 0.97, α = 0.304, β = −0.267, ζ = 0.952   (R² 0.996)
Delta-OPD   : A = 1.02, α = 0.336, β = −0.325, ζ = 1.009
```

Reading the law:
- ζ ≈ 1, so the student's peak error tracks the teacher's error almost one-for-one.
- β < 0, so at a fixed teacher score a larger effective teacher is slightly *worse*.
- The teacher's size term saturates at the student's size.
- It was fitted on math only, Qwen2.5. Do not extrapolate to tool use.

**2604.13010, Lightning OPD (Table 1) [AR].** AIME 2024 / 2025, HMMT 2025, LCB v5/v6; T 0.6, top-p 0.95; max 32,768 tokens for math and 40,960 for code.

| Setting | AIME24 | AIME25 | HMMT25 | Math avg | LCB v5 | LCB v6 |
|---|---|---|---|---|---|---|
| 4B-Base ← Qwen3-8B, SFT | 56.7 | 52.1 | 34.0 | 47.6 | 33.8 | 31.5 |
| + OPD | 65.4 | 57.9 | 39.9 | 54.4 | 44.2 | 39.3 |
| + Lightning OPD (offline) | 68.1 | 58.4 | 39.8 | 55.4 | 42.8 | 40.3 |
| 8B-Base ← Qwen3-32B, SFT | 63.7 | 51.7 | 36.9 | 50.8 | 44.7 | 36.8 |
| + OPD | 68.5 | 59.0 | 39.4 | 55.6 | 47.3 | 41.2 |

### 2.4 The pass@k ceiling (why distillation beats RL at small scale)

- RLVR improves pass@1 but does not expand the pass@k boundary of the base model. Distillation "can transfer new reasoning patterns from a stronger teacher", and the distilled model's pass@k curve is "consistently and significantly above" the base's [AR, Yue et al. 2504.13837 §4].
- Llama-Nemotron: "RL yields suboptimal results for smaller models compared to distillation" [AR, 2505.00949]. AceReason-Nemotron repeats this, citing DeepSeek-R1 [AR, 2505.16400].
- The R1 paper's own comparison (Qwen-32B RL-zero 47.0 vs Distill-32B 72.6 on AIME'24) was not re-read this session [UV].
- 2609.37326 shows the converse limit: **OPD is itself bounded by the student's starting pass@n**. Coverage must come from SFT (or pretraining), and OPD and RL then sharpen it.

### 2.5 Logit access mechanics (what it costs to see teacher logits)

**Online OPD** needs three things per step:
- a live teacher server that scores the student's rollouts (one prefill per rollout);
- student generation;
- a student update.

**Offline KD** precomputes teacher outputs once:
- Top-k logit storage costs 6 bytes per entry (int32 id + fp16 logprob): **48 GB per 1B tokens at k=8, 96 GB at k=16, 384 GB at k=64** [OD, §9].
- Use importance-sampled sparse logits rather than top-k (2503.16870).
- Lightning OPD stores only the teacher's log-probs of the sampled tokens, which is much smaller.

**Vocab sizes:** Qwen3.5 248,320; Gemma 4 262,144; gpt-oss 201,088; Nanbeige 166,144; MiniCPM5 130,560 (fetched from `config.json`). With a 248k vocab, full-vocab logits are 248,320 × 2 B ≈ 0.5 MB per token, so full logits are never stored; online scoring or sparse storage is mandatory.

### 2.6 Calibration and abstention (the "do not shove AI at people" requirement)

- OPD systematically produces overconfident students (2604.16830). Narrow label-only KD also collapses general knowledge below the pruned starting point at large data sizes (2606.24747 §6).
- For this product the distillation targets must therefore include:
  - **(a)** explicit "no-tool / not needed" outcomes;
  - **(b)** clarifying questions;
  - **(c)** calibrated refusals.
- Evaluate expected calibration error (ECE) and false-action rate, not only accuracy.
- `training.md` already notes that GRPO for tool use lowers irrelevance detection (ToolRL). The same risk applies to OPD.

---

## 3. Sequence-level / reasoning-trace SFT (teacher text, no logits)

### 3.1 What the 1–2B evidence says

| Model (size) | Recipe | AIME'24 | AIME'25 | Other | Source |
|---|---|---|---|---|---|
| DeepSeek-R1-Distill-Qwen-1.5B | SFT on 800k R1 samples, base Qwen2.5-Math-1.5B | 28.9 (cons@64 52.7) | – | MATH-500 83.9, GPQA-D 33.8, LCB 16.9, CF 954 | [AR, model card; 32,768 tokens, T 0.6, top-p 0.95, 64 samples] |
| Same, Qwen3 eval | – | 28.9 | 22.8 | BFCL v3 14.0, IFEval 39.9, MMLU-Redux 45.4 | [IR by Qwen, 2505.09388 Table 19] |
| Qwen3-1.7B (thinking) | Strong-to-weak: off-policy → on-policy logit distillation | 48.3 | 36.8 | MATH-500 93.4, GPQA-D 40.1, BFCL v3 56.6, IFEval 72.5, LCB v5 33.2 | [AR, 2505.09388 Table 19] |
| Qwen3-1.7B (non-thinking) | same | 13.4 | 9.8 | MATH-500 73.0, GPQA-D 28.6, BFCL v3 52.2, IFEval 68.2 | [AR, Table 20] |
| Qwen3-0.6B (thinking) | same | 10.7 | 15.1 | MATH-500 77.6, BFCL v3 46.4 | [AR, Table 19] |
| OpenMath-Nemotron-1.5B (CoT) | SFT on OpenMathReasoning (R1/QwQ traces) | 61.6 (maj@64 80.0) | 49.5 (66.7) | HMMT-24-25 39.9 (53.6) | [AR, 2504.16891; column order inferred from the HTML table] |
| MobileLLM-R1-950M | 4.2T pretraining tokens (11.7% of Qwen3's 36T) + post-training | 15.5 | – | vs 0.6 for OLMo-2-1B | [AR, 2509.24945] |
| Phi-4-mini-reasoning (3.8B) | mid-train distil → distil FT → rollout DPO → RL (Table 3 below) | 57.5 | – | MATH-500 94.6, GPQA-D 52.0 | [AR, 2504.21233 Table 3] |
| MiniCPM5-2B | multi-teacher OPD + JustRL-II + agentic SFT (card) | – | 86.5 (AIME 2026: 86.5) | MMLU-Pro 70.8, GPQA-D 70.2†, LCB v6 69.1, BFCL v4 66.6 | [AR vendor; † = Artificial Analysis] |
| Qwen3.5-2B (same vendor table) | – | – | 29.6 | GPQA-D 45.6, BFCL v4 43.6 | [AR, MiniCPM5 card] |

**Phi-4-mini-reasoning stages (Table 3) [AR].** AIME24 / MATH-500 / GPQA-D:

| Stage | AIME24 | MATH-500 | GPQA-D |
|---|---|---|---|
| Mid-training distillation | 30.0 | 82.9 | 42.6 |
| Distillation fine-tune | 43.3 | 89.3 | 48.3 |
| Rollout DPO | 50.0 | 93.6 | 49.0 |
| RL | 57.5 | 94.6 | 52.0 |

Phi-4-mini-reasoning used ~10M rollouts over 1.6M problems (R1 teacher), 5 epochs, 16k–20k sequence length. DAPO did poorly in their setting [AR §3].

**Small-data recipes hurt small models.** Phi-4-Mini base vs +LIMO vs +s1K [AR, 2504.21233 Table 1]:

| Model | AIME24 | MATH-500 | GPQA-D |
|---|---|---|---|
| Phi-4-Mini base | 10.0 | 71.8 | 36.9 |
| + LIMO | 6.7 | 57.8 | 24.8 |
| + s1K | 3.0 | 47.0 | 26.3 |

LIMO (2502.03387) and s1 (2501.19393) showed 1k-example gains only on 32B models.

### 3.2 Data and teacher-trace quality (ablations)

- **OpenThoughts** (2506.04178), 1,000+ ablations [AR]:
  - Sampling 16 answers per question helps.
  - **QwQ-32B is a better teacher than DeepSeek-R1**: Table 8 math average 44.2 vs 41.6.
  - Answer filtering or verification gave **no** gain.
  - OpenThinker3-7B (1.2M samples, QwQ teacher): AIME25 53%, LCB 51%, GPQA 54%.
- **Distillation source matters** (2505.14464): the same 1.89M queries were distilled from AM-Thinking-v1, Qwen3-235B-A22B and DeepSeek-R1. The AM-Thinking-v1 traces (lower perplexity, more length diversity) gave the best student: 84.3 AIME24, 72.2 AIME25 [AR, 32B-class student]. The student needs low-perplexity teacher text it can model.
- **Key factors for small models** (2502.18001): small LMs have a non-monotonic relation to CoT granularity, and format has minimal effect [AR].
- **Variance warning** (2504.07086): pass@1 on AIME'24 swings 5–15 points across seeds, and one problem is 3.3 points.
  - Results are highly sensitive to `max_new_tokens` and even hardware: OpenThinker2-7B scored 53.0±4.6 on A100 vs 57.1±5.2 on H100.
  - Many RL gains shrink under careful evaluation.
  - Use ≥30 seeds or many items [AR].

---

## 4. The learnability gap: capacity, long vs short CoT, teacher assistants

### 4.1 "Small Models Struggle to Learn from Strong Reasoners" (2502.12143)

Setup: 7.5k MATH prompts. Long-CoT teacher QwQ-32B-Preview vs short-CoT teacher Qwen2.5-32B; large teacher 72B vs small teacher 3B [AR].

| Student | Δ Long CoT (long − short) | Δ Large teacher (72B − 3B) |
|---|---|---|
| Qwen2.5-0.5B | −4.7 | −3.5 |
| Qwen2.5-1.5B | −7.1 | −0.8 |
| Qwen2.5-3B | −3.1 | +0.3 |
| Qwen2.5-7B | +1.7 | +6.6 |
| Qwen2.5-14B | +4.9 | – |
| Qwen2.5-32B | +13.7 | – |
| Llama-3.2-1B / 3B | −3.7 / −0.6 | – |

- Qwen2.5-3B averages (Table 3): Long 40.3, Short 43.4, R1-32B long 33.5. **Mix-Long 45.9** and **Mix-Large 45.8** (α = 0.2, i.e. a 1:4 long:short mix).
- Math-specialised and Instruct bases show a smaller gap.
- **Caveat:** only 7.5k examples. R1-Distill-1.5B, trained on 800k long-CoT samples, *did* learn long CoT (28.9 AIME'24), so the gap shrinks with data. The runtime-cost argument against long CoT (§9) stands regardless.

### 4.2 Capacity gap and teacher assistants

- **Law of capacity gap** (2311.07052): for <3B students, "the optimal teacher consistently scales linearly with the student scale". The largest teacher is not optimal [AR].
- **TAKD** (1902.03393): teacher assistants bridge large gaps (CNNs) [AR].
- **TAID** (2501.16937): a time-varying interpolation between student and teacher distributions [AR].
- **Counter-evidence for LLM OPD:** bootstrapped teacher-assistant chains did *not* beat direct OPD (2609.32722). Mix-Large data (2502.12143) is a cheaper fix than training an assistant model.
- **Busbridge et al.:** the optimal teacher cross-entropy falls as a power law in student size, and very strong teachers hurt (§6).

**Recommendation** [OD from the above]:
- Use a teacher **3–7× the student's size** that clearly beats the student *on our tasks*: Qwen3.5-9B for a 2B student, Qwen3.5-27B for a 4B student, MiniCPM5-15B-A2.5B for MiniCPM5-1B/2B.
- Use the 397B-A17B model only as a **data generator** for hard trajectories, mixed in at about 20% (Mix-Large).

---

## 5. Cross-tokenizer distillation and same-family teacher options

### 5.1 Methods

| Method | Idea | Status / evidence |
|---|---|---|
| ULD (2402.12030) | Wasserstein-style loss over sorted probability vectors; no vocab alignment | Works but discards token identity [AR] |
| DSKD (2406.17328), MultiLevelOT (2412.14528), CDM (2502.11104) | Dual-space projection; optimal transport at several levels; contextual dynamic mapping | Not fetched (mirror 404). Cited as baselines in 2606.09456 [UV numbers] |
| ALM (2503.20083) | Approximate likelihood matching over aligned chunks | Baseline in 2606.09456 [AR] |
| **Cross-tokenizer OPD** (2606.09456, Jun 2026) | Dual-pointer chunk alignment + credit assignment; Qwen3-8B → Llama-3.1-8B-SFT | "Significantly more compute-efficient than baselines" [AR; numbers not extracted] |
| **BPM byte-prefix marginalisation** (2607.22334, Jul 2026) | Re-expresses the teacher's next-token distribution over the student vocab in byte space; exact and mass-preserving with a residual bucket | Vocabulary-complete target [AR] |
| **Strict-position top-16** (2610.08448, Oct 2026) | Strict 1:1 aligned positions already cover most tokens; reverse KL on the student's top-16 shared tokens ≈ full shared-vocab OPD, beating cross-tokenizer baselines. **Adding span supervision on mismatched groups *reduced* accuracy** | "Supervision reliability over alignment coverage" [AR] |
| Byte-clock offline (2611.39489, Nov 2026) | Offline hidden-state distillation, zero teacher VRAM | Only 55–87M students (GPT-2 perplexity 150.06 → 134.76). Not relevant at 1–2B [AR] |

### 5.2 Why we do not need it

Both candidate families ship byte-identical tokenizers across sizes, from the inline size up to strong permissive teachers (§5.4). Cross-tokenizer distillation is only needed to use a **different-family teacher**: gpt-oss-120b, GLM-5.2, DeepSeek-V4 or Gemma 4. If we do, use strict-position top-16 reverse KL (2610.08448), or plain sequence-level SFT on that teacher's text, which needs no alignment.

### 5.3 Note on Qwen3.5 architecture

Qwen3.5 uses hybrid Gated DeltaNet layers. TRL bug #8499 (`AsyncDistillation` carries DeltaNet state across packed samples) is recorded in `models2026/dive-1`. **Disable sequence packing, or confirm the fix, before any distillation run on Qwen3.5.**

### 5.4 Same-family teacher table (fetched 2026-12-15 from the HF API)

| Student family | Teacher | Licence (HF card) | vocab_size | tokenizer.json SHA-256 (first 16 hex) | Same tokenizer as student? |
|---|---|---|---|---|---|
| Qwen3.5 (0.8B / 2B / 4B: `5f9e4d4901a92b99`) | Qwen3.5-9B | apache-2.0 | 248,320 | 5f9e4d4901a92b99 | **identical** |
| | Qwen3.5-27B | apache-2.0 | 248,320 | 5f9e4d4901a92b99 | **identical** |
| | Qwen3.5-397B-A17B | apache-2.0 | 248,320 | 5f9e4d4901a92b99 | **identical** |
| | Qwen3.8-27B | apache-2.0 | 248,320 | 0997f410c57a1f4e (12,809,320 B vs 12,807,982 B) | same vocab size; file differs by 1,338 bytes. **Diff the added/special tokens before logit KD** |
| | Qwen4-35B-A3B | apache-2.0 | 248,320 | no root tokenizer.json (custom code per `training.md`) | probably compatible [UV] |
| MiniCPM5 (1B / 2B: `ec0bf9a34dc88473`) | MiniCPM5-15B-A2.5B | apache-2.0 | 130,560 | ec0bf9a34dc88473 | **identical** |
| Gemma 4 (E4B: `91d9cf86906f78e1`) | gemma-4-31B-it | apache-2.0 | 262,144 | cc8d3a0ce36466cc | same vocab size; file differs (~13 KB). Check before use |
| Nanbeige4.3-3B | Nanbeige4.3-33B (used by vendor) | apache-2.0 (3B card) | 166,144 | – | not checked |
| (any) | gpt-oss-120b / gpt-oss-20b | apache-2.0 | 201,088 | – | cross-family only |

---

## 6. Distillation scaling laws (Busbridge et al., 2502.08606, ICML 2025, Apple)

### 6.1 Formula and fitted constants [AR, Eq. 1, Eq. 8, Table 6 (90% CIs omitted)]

```
Supervised:    L(N, D) = E + ( A / N^α + B / D^β )^γ

Distillation:  L_S(N_S, D_S, L_T) = L_T + L_T^(−c0) · ( 1 + ( L_T / (L̃_S · d1) )^(1/f1) )^(−c1·f1)
                                          · ( A' / N_S^α' + B' / D_S^β' )^γ'
               where L̃_S = L(N_S, D_S) is the student's supervised loss.

Supervised  : E = 1.220, A = 3355,  B = 18186, α = 0.408, β = 0.431, γ = 0.452     (73 runs)
Distillation: A' = 2243, B' = 24181, α' = 0.321, β' = 0.637, γ' = 0.764,
              c0 = 2.549, c1 = 522.6, f1 = 0.090, d1 = 1.315                       (697 runs)
Compute:      FLOPs ≈ 3·F(N_S)·D_S + F(N_T)·(δ_Lgt·D_S + δ_Pre·3·D_T)
```

- **Setup:** English C4; multi-head-attention models of 143M–12.6B non-embedding parameters; pure distillation (λ = 1); τ = 1; μP; fit error ≲ 1%.
- **Headline:** "Supervised learning always outperforms distillation given enough student compute or tokens." Distillation wins when a teacher already exists and the student's token budget is below a size-dependent threshold.
- The optimal teacher loss decreases as a power law in student size.
- The coefficients are setup-specific and not universal.

### 6.2 Our predictions for 0.6B / 1.5B / 3.5B students [OD, `scripts/dsl.py`, run with `nice -n 19`]

Teacher losses L_T come from the supervised law for hypothetical C4 teachers:
- 4B@80B: 2.108
- 9B@180B: 1.982
- 27B@540B: 1.839
- 9B@36T: 1.815
- 27B@36T: 1.716
- 100B@36T: 1.625
- 400B@36T: 1.554

Sanity check: L(1.5e9, 30e9) = 2.2893.

Each cell is Δ = L_S(distilled) − L(supervised) in nats. **Negative means distillation helps.**

```
student 1.5B non-embedding
   D_S    L_sup | 4B@80B  9B@180B 27B@540B 9B@36T  27B@36T 100B@36T 400B@36T | best L_T*  Δ*
   1e10  2.4196 | -0.123  -0.157  -0.191  -0.196  -0.212  -0.217  -0.211  | 1.633  -0.217
   1e11  2.1902 | -0.010  -0.037  -0.038  -0.037  -0.030  -0.019  -0.005  | 1.911  -0.039
   1e12  2.0861 | +0.048  -0.002  +0.002  +0.006  +0.029  +0.054  +0.077  | 1.928  -0.006
   1e13  2.0434 | +0.079  +0.013  +0.012  +0.017  +0.046  +0.078  +0.107  | 1.913  +0.004
   4e13  2.0323 | +0.088  +0.017  +0.014  +0.019  +0.050  +0.084  +0.114  | 1.909  +0.007
student 0.6B : 1e10 best -0.174 (L_T* 1.757) ; 1e11 -0.033 ; 1e12 -0.006 ; 1e13 +0.002 ; 4e13 +0.005
student 3.5B : 1e10 best -0.271 (L_T* 1.527) ; 1e11 -0.055 ; 1e12 -0.010 ; 1e13 +0.002 ; 4e13 +0.005
```

**Interpretation** [OD]:

1. Distillation's advantage is large only at **small student token budgets** (≤1e10–1e11). That is exactly the *post-training* regime: 0.1–1B tokens of task data.
2. The **optimal teacher gets weaker as the token budget grows**: for the 1.5B student, L_T* moves from 1.633 at 1e10 to about 1.91 at ≥1e11. At 1e12, a 400B teacher is *worse* than no teacher (+0.077). This is the capacity gap in loss form.
3. For a 2B student already pretrained on ~36T tokens (Qwen3.5), **logit-KD continued pretraining is not predicted to pay off**. The law says supervised training wins at that scale (Δ ≥ 0 at ≥1e13).
4. **Caveat:** the law covers pretraining from scratch on C4. Post-training on a narrow distribution with a warm-started base is out of distribution for the fit. Read it as a direction ("smaller budget → distillation helps; too strong a teacher hurts"), not as numbers. Two task-specific studies give the same direction:
   - 2606.24747: in-domain quality degrades predictably with compression ratio and data; general knowledge collapses earlier.
   - 2609.32722: the teacher-size term saturates at the student's size.

### 6.3 Task-specific distillation scaling (NVIDIA, 2606.24747, Jun 2026) [AR]

Setup: Qwen3-32B teacher → pruned students; 35-class financial-event classification.

- Self-KD ceiling: 0.8467 macro-F1.
- Students at 16% of teacher size: ≈0.77.
- **Distribution shift from training accounts for ≈2× the gap that compression adds.**
- LoRA overtakes blended-CoT KD in-domain at large data (0.76 vs 0.63 macro-F1 at 400k examples).
- Blended-CoT logit KD *recovers* general knowledge (MMLU ≈82 vs teacher 83.61). Direct-label KD collapses it below the pruned model at large data.
- Iterative pruning is required for extreme compression; single-step pruning to 16% gave 0.52–0.54.
- Limitations: a single classification task, one teacher.

**Lesson for us:** always blend general CoT/chat data into narrow task distillation, or the model loses its general ability.

---

## 7. Agentic and tool-use trajectory distillation, and the in-app harness

### 7.1 Evidence

| Paper | Result |
|---|---|
| Agent Distillation (2505.17612) | Distils reason-act-observe trajectories (retrieval + code tools) from a Qwen2.5-32B-Instruct agent into 0.5–3B students. **0.5B agent ≈ 1.5B CoT-distilled; 1.5B ≈ 3B; 3B ≈ 7B** on eight factual and math tasks. Code tools help on AIME/OlymMATH. Tricks: *first-thought prefix* (better teacher trajectories) and *self-consistent action generation* at test time [AR]. |
| SOD (2605.07725) | Step-wise OPD for tool-integrated reasoning; see §2.3 [AR]. |
| ProD (2610.19439, Oct 2026) | SFT-distilled small agents suffer **progress stagnation** (unproductive loops of failed strategies) on long trajectories across students and domains. ProD penalises stagnation by an adaptive margin [AR]. |
| AMD (2608.07169) | *Training-free* hierarchical memory from teacher trajectories (workflow, subtask and function memory). 4–8B students; +27.2 / +11.2 / +3.4 points on AppWorld / BFCL V3 / ToolSandbox [AR]. The teacher was GPT-5-mini, a closed model whose terms forbid this use; on our side, use an open teacher. Memory adds prompt tokens, so it is costly on CPU prefill. |
| MOPD (2606.30406) | Multi-teacher OPD merges domain RL teachers [AR]. |
| ToolRL (in `training.md`) | Cold-start GRPO numbers; SFT400+GRPO on 1.5B reached 40.93; GRPO lowered irrelevance detection [AR, via our earlier research file]. |
| MiniCPM5-2B card | "Millions of interactive environments" with JustRL-II plus multi-teacher OPD; BFCL v4 66.6 vs Qwen3.5-2B 43.6 and Qwen3.5-4B 56.8 [AR vendor]. Independent SynthDCB device-control benchmark: MiniCPM5-2B 8.70 vs Qwen3.5-4B 34.67 and Qwen3.5-2B 1.64 [IR, `models2026/dive-4`]. **Vendor agentic gains did not transfer to an unseen agent benchmark.** |

### 7.2 Harness-driven domain distillation (design) [OD]

The app already has deterministic engines and typed IPC (SPEC §11). That makes it an unusually good **verifier**: unlike web agents, the end state can be checked exactly. Design:

1. **Environment.** A headless instance of the app backend (Rust engines plus the command layer) on seeded workspaces: the demo seed plus synthetic variations of accounts, budgets, sheets and documents. Tools are exposed with the same JSON schema and grammar the shipped sidecar uses.
2. **Task generator.**
   - Templated plus teacher-paraphrased user requests over the workspace, e.g. "how much did I spend on groceries vs last quarter", "make a loan amortisation sheet for…", "move my dentist reminder to Friday".
   - Each task has a **checker**: the expected engine call(s) and arguments, the expected database diff, or an expected "no action / ask" outcome.
   - Include 15–25% irrelevant or ambiguous requests where the correct output is "do nothing" or ask a question. This share is our choice, matching the abstention goal.
3. **Teacher rollouts.**
   - Primary: same-family teacher (Qwen3.5-27B or 9B; MiniCPM5-15B-A2.5B).
   - Hard-case generator: Qwen3.5-397B-A17B, mixed in at ~20%.
   - First-thought prefix; short thinking (cap ~512–1,024 tokens, our choice); the Rust result is fed back as the observation.
   - Keep a trajectory only if the checker passes. Filtering costs nothing in our setting because checks are exact, unlike OpenThoughts' answer filtering, which gave no gain.
4. **SFT** on verified trajectories, mixed with general chat/CoT data (2606.24747's blended-CoT lesson).
5. **OPD in the live harness** (online), or Lightning-OPD offline with the same teacher. Use SOD step reweighting, top-K truncated reverse KL and special-token masking.
6. **Verifier-reward RL** (short GRPO), with rewards from the checkers plus a stagnation penalty (ProD) and an abstention reward.
7. **Privileged self-distillation** (OPSD) as a cheap extra: the "teacher" is the student given the reference engine call.

---

## 8. Teacher choice and licences

From our earlier research (`training.md` §5.2), with licence types re-checked via the HF API today:

| Teacher | Licence | Trains other models? | Notes |
|---|---|---|---|
| Qwen3.5-9B / 27B / 397B-A17B | Apache-2.0 | Yes | Same tokenizer as the Qwen3.5 students (§5.4). 27B BF16 ≈ 55 GB (1× H200 or 1× H100 80 GB). 397B needs an 8× H200 node. |
| Qwen3.8-27B | Apache-2.0 | Yes | Tokenizer file differs slightly; check first. |
| Qwen4-35B-A3B | Apache-2.0 | Yes | 56.8B total per `training.md`; custom code. |
| MiniCPM5-15B-A2.5B | Apache-2.0 | Yes | Same tokenizer as MiniCPM5-1B/2B; custom MoE class. |
| gemma-4-31B-it | Apache-2.0 (card) | Yes | Gemma 4 moved to Apache-2.0 (`base-models.md`). |
| gpt-oss-120b / 20b | Apache-2.0 | Yes | Different tokenizer (201,088). |
| DeepSeek-V4 / V3.2, GLM-5.2 | MIT | Yes | Large; text-level (SFT) teachers only, unless cross-tokenizer. |
| Nemotron-3.5 family | OpenMDW-1.1 | Yes (per `base-models.md`) | – |
| **Avoid** | Kimi-K2 (attribution above 100M MAU / $20M per month); MiniMax-M3 (non-commercial grant); Qwen3.8-Flash-Next (Qwen Community Licence); Llama (derivative names must start with "Llama"); Hunyuan (territory exclusions); **all closed APIs** (Anthropic, OpenAI and Google terms forbid training competing models); datasets generated by GPT-4 | – | From `training.md` / `base-models.md` |

**Logit-access cost:** see §9. A 27B teacher scoring student rollouts costs roughly as much as the student's own training step: about 2·27e9 FLOPs per token at 40% utilisation, vs 6·1.9e9 per token at 35%. So teacher logits roughly **double** the cost of a post-training run. They do not multiply it by ten.

---

## 9. Data volumes, compute and diminishing returns

### 9.1 GPU-hour model [OD, `scripts/gpuh.py`]

Assumptions:
- H100/H200 dense BF16 peak 989 TFLOP/s.
- Utilisation: student training 35%; teacher prefill 40%; teacher decode 15%; student decode 5%.
- **Ideal figures. Multiply by 3–5× for real overhead.**

```
A. Teacher trace generation, per 1B generated tokens:  9B 34 GPU-h | 27B 101 | 35B-A3B 11 | 15B-A2.5B 9 | 397B-A17B 64
B. Student SFT, per 1B tokens (6ND):                   2B 9 GPU-h  | 4B 19
C. Offline logit KD, per 1B tokens (teacher fwd + student train):
     2B <- 9B 22 | 2B <- 27B 47 | 2B <- 397B-A17B 33 | 4B <- 9B 32 | 4B <- 27B 57
D. Top-k logit cache, per 1B tokens: k=8 48 GB | k=16 96 GB | k=64 384 GB | k=128 768 GB
E. OPD run (300 steps): inline non-thinking 64 prompts x 4 samples x 1k tok = 0.08B tok:  2B<-27B 5 GPU-h ; 4B<-27B 8
                        agent short-think 64 x 8 x 3k = 0.46B tok:                         2B<-27B 31 ; 4B<-27B 47
                        long-CoT math 128 x 8 x 8k = 2.46B tok:                            2B<-27B 167 ; 4B<-27B 251
Sanity check vs Qwen3 Table 21 (8B <- 32B, same long-CoT shape assumed): model 426 GPU-h vs reported 1,800 -> 4.2x overhead
```

### 9.2 Budget tiers [OD]

3–5× overhead; $2.50–5.00 per GPU-hour from the HF Jobs prices in `training.md`. Market prices were not re-verified [UV].

```
S  27B trace gen 0.3B tok + 2B SFT 2 epochs + inline OPD           ideal   41 GPU-h ->  122-203  GPU-h -> $305-$1,017
M  S + 4B SFT + agent OPD (2B, 4B) + 2nd teacher + GRPO (~2x OPD)  ideal  324 GPU-h ->  973-1622 GPU-h -> $2,433-$8,110
L  M + 20B-token logit-KD mid-training (2B<-27B) + long-CoT OPD    ideal 1431 GPU-h -> 4294-7157 GPU-h -> $10,736-$35,785
```

### 9.3 Runtime arithmetic (why CoT length is a product decision) [OD]

```
decode 12-18 tok/s : 500 tok = 0.5-0.7 min | 2,000 tok = 1.9-2.8 min | 8,000 tok = 7.4-11.1 min | 32,768 tok = 30-46 min
prefill 45-90 tok/s: 1,000 tok = 11-22 s   | 4,000 tok = 44-89 s     | 8,000 tok = 89-178 s
```

### 9.4 Data volumes and diminishing returns

| Reference point | Size | Source |
|---|---|---|
| R1-Distill (1.5B–70B) | 800k samples | [AR, R1 card] |
| OpenThinker3-7B | 1.2M samples | [AR, 2506.04178] |
| Phi-4-mini-reasoning | ~10M rollouts / 1.6M problems | [AR, 2504.21233] |
| Our earlier plan (`training.md`) | 60–68.5k examples, 271M tokens per epoch, for the 2B | [our file] |
| Qwen3 OPD | 1,800 GPU-h at 8B | [AR] |
| Lightning OPD 8B | 30 GPU-h to 69.9 AIME'24 | [AR] |

Where returns diminish:
- **SFT data:** long-CoT math needs hundreds of thousands to millions of samples at 1.5B (R1-Distill, OpenMath). Narrow tool tasks saturate far earlier: 2606.24747's in-domain curves flatten by 100–400k examples on a 35-class task.
- **OPD:** gold score rises with √(reverse KL) early, then turns noisy (2609.32722). It is capped by the student's starting pass@n (2609.37326). A few hundred steps is enough; stop on a held-out checker score.
- **Teacher size:** gains saturate at about 2–7× the student and can reverse beyond (Busbridge; 2605.23857; 2609.32722).
- **Mid-training with logits:** predicted ≈0 benefit at ≥1T tokens for an already-overtrained 2B (§6.2).

---

## 10. Concrete distillation design

### 10.1 Architecture of the deployment

**Recommended: one distilled agent base per hardware class, plus LoRA adapters for inline micro-tasks.** Loading two models into 8–16 GB of shared RAM is costly. Inline tasks run on the same base in non-thinking mode, with a task LoRA where it helps. 2606.24747 found LoRA the best in-domain choice once data is plentiful.

- llama.cpp supports runtime LoRA adapters [UV this session: per llama.cpp docs].
- A separate 0.8–1B inline model (Qwen3.5-0.8B or MiniCPM5-1B, same tokenizer as the teacher) is worth it only if measured inline latency on the 2B misses targets. Prefill dominates: 1k tokens takes 11–22 s at 2B on CPU. A 0.8B model would be roughly 2–2.5× faster, by parameter ratio [OD estimate, UV].

Base per hardware class (from `models2026/selection.md`):
- **6 GB GPU default:** Qwen3.5-4B (teacher Qwen3.5-27B).
- **CPU-laptop primary:** MiniCPM5-2B (teacher MiniCPM5-15B-A2.5B), or Qwen3.5-2B (teacher Qwen3.5-9B).
- Choosing between families is a pilot experiment (§10.4).

### 10.2 Inline tier: ~0.8–2B, non-thinking, ≤1k-token prompts, ≤150-token outputs

| Stage | What | Data | Compute (ideal → real) |
|---|---|---|---|
| I-1 | Harness tasks: rewrite/summarise selection, extract to schema, classify intent, propose one tool call, "no action" | 50–150k verified examples, 50–100M tokens. Teacher in **non-thinking** mode (27B, or 9B for a 1B student) | trace gen ~5–10 GPU-h → 20–50 |
| I-2 | Full SFT, 2 epochs, mixed 70/30 with general chat (our ratio) | as above | ~2 → 10 |
| I-3 | **Non-thinking OPD**: reverse KL, top-K local support, special-token masking; same teacher as I-1 (teacher consistency) | 300 steps × 64 prompts × 4 samples × ~1k tokens | 5 → 15–25 |
| I-4 | Calibration/abstention: CaOPD-style, or include abstain targets in the OPD prompts | in I-3 | – |
| I-5 | Evaluate the **Q4/Q5 GGUF** on the harness eval (≥3 seeds), latency on the reference CPU | – | – |

Expected gains (estimates for planning, not measurements):
- In-app single-call tool selection and argument exact match: **+15 to +35 points over the off-the-shelf base**. Basis: the vendor BFCL v4 gap between an agent-trained and a general 2B (66.6 vs 43.6); ToolRL's cold-start numbers; harness-specific data. The independent SynthDCB result shows these gains do not transfer to unseen tool sets, so gains are **in-harness only**.
- General non-thinking reasoning: **+5 to +15 points** on GSM/AMC-style tasks. Basis: the 1.7B non-thinking OPD result of +14.6 points mean (2609.37326).
- Knowledge (MMLU-Pro/GPQA): **≈0, risk of −1 to −3** without blending.

### 10.3 Agent tier: 2–4B, short thinking (cap 512–1,024 tokens), multi-turn tools

| Stage | What | Data | Compute (ideal → real) |
|---|---|---|---|
| A-1 | Harness trajectories (§7.2): teacher 27B (for 4B) / 9B (for 2B); 20% hard cases from 397B-A17B (Mix-Large); thinking trimmed to short CoT with ~20% long (Mix-Long α = 0.2) | 100–300k verified trajectories, 0.3–0.5B tokens | 30–50 → 100–250 |
| A-2 | SFT 2–3 epochs + general blend | – | 2B ≈14, 4B ≈28 (0.5B tok × 3 epochs) → 40–140 |
| A-3 | **Step-wise OPD** (SOD reweighting + top-K truncated reverse KL + masking) in the live harness, or Lightning OPD offline | 300 steps × 64 × 8 × 3k tokens | 31 (2B) / 47 (4B) → 100–235 |
| A-4 (budget M+) | **MOPD**: train 2–3 domain specialists (finance/tax engine calls; docs/sheets editing; calendar/tasks planning) with GRPO on checker rewards, then distil them together on-policy | – | 2× A-3 |
| A-5 | Short GRPO on checker rewards + abstention reward + stagnation penalty; stop when irrelevance accuracy drops | – | ~A-3 |
| A-6 | Test-time (GPU tier only): self-consistent action generation, k = 3, majority vote over tool calls | – | runtime |

Expected gains (estimates):
- Multi-turn task success in-harness: **+20 to +40 points over the base**. Basis: SOD's +18–21% relative over OPD and the agent-distillation size equivalences.
- AIME-style math with short thinking: **+5 to +12 points** (Lightning OPD 4B: +6.8 math average over SFT).
- With long thinking (not deployable on CPU): approaching published distilled numbers.

### 10.4 Pilot before committing (Tier S budget)

1. Build the harness eval first: 500–1,000 checked tasks across tools, with 20% abstain cases.
2. Run I-1 → I-3 on **both** Qwen3.5-2B (teacher 9B) and MiniCPM5-2B (teacher 15B-A2.5B), at 3 seeds each.
3. Measure, on the Q4 GGUF: harness accuracy, false-action rate, ECE, tokens per answer and CPU latency.
4. Also run gpt-oss-20b and Qwen3.5-27B through the same harness and grammar as the "20B-class" bar (§13).

---

## 11. Risks

1. **Vendor-reported numbers** dominate the small-model leaderboard: MiniCPM5 is "reproduced internally" or Artificial Analysis. Independent agentic tests disagree (SynthDCB).
2. **Evaluation noise:** AIME pass@1 SD is 5–15 points across seeds (2504.07086); use many items and seeds.
3. **Thinking-mode runaway:** small students "fail to learn to stop" (2609.37326). On CPU this means minutes of wasted decode. Hard-cap tokens and train for short answers.
4. **Overconfidence after OPD** (2604.16830) undermines the "AI only when it helps" principle.
5. **Error cascades and stagnation loops** in agentic OPD and SFT (2605.07725; 2610.19439).
6. **Knowledge collapse** from narrow distillation (2606.24747); **teacher hacking** on offline data (2502.02671).
7. **Capacity gap:** a teacher that is too large can be worse (Busbridge; 2502.12143; 2605.23857).
8. **Q4 degradation** of distilled tool skills (RelyToolBench 23.64 → 11.28 at Q4); int4 knowledge capacity is only 0.7 bits per parameter (2404.05405).
9. **Tooling bugs:** TRL #8499 (DeltaNet packing); custom-code teachers (Qwen4, MiniCPM5 MoE) need `trust_remote_code` in training.
10. **Licence drift:** some Qwen 3.8 variants use the restrictive Qwen Community Licence. Pin teacher revisions and archive the licence text at download.
11. **Over-fitting to our harness:** gains will not transfer to unseen tools. That is acceptable for the product, but it must not be marketed as general intelligence.

## 12. Open questions

- Do OPD gains survive Q4_K_M GGUF quantisation? Is quantisation-aware distillation worth it at 2B? No primary source read.
- Is Qwen3.8-27B's tokenizer diff (1,338 bytes) only added special tokens? Can Qwen4-35B-A3B logits be used against the Qwen3.5 vocab directly?
- Measured decode and prefill speed of 0.8B vs 2B vs 4B on the reference laptop and the 6 GB GPU. Is a separate inline model needed?
- Which family wins the pilot, Qwen3.5-2B or MiniCPM5-2B, once both are distilled through the same harness?
- Thinking Machines OPD blog numbers, R1 Table 6 (RL vs distill at 32B) and DSKD/MultiLevelOT/CDM results were not verified this session (blocked or out of search budget).
- What abstain-case ratio and reward best preserve the "AI only when useful" behaviour without hurting task success?

---

## 13. Ranked technique ledger and the 20B question

### (a) Ranked technique ledger

Expected-gain ranges are for a 1–2B student, **in-harness unless stated**. They are planning estimates built on the cited evidence [OD].

| # | Technique | Expected gain (1–2B) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | **Harness-verified trajectory SFT** (open, same-family teacher; exact Rust checkers; abstain cases; general-data blend) | +15 to +35 points in-app tool/task accuracy over the base; little transfer outside the harness | moderate (2505.17612; MiniCPM5 vendor BFCL; ToolRL; SynthDCB counter-evidence) | low: 30–250 GPU-h + harness engineering | both |
| 2 | **Same-tokenizer on-policy distillation** (reverse KL on student rollouts after an SFT cold start; top-K truncation; special-token masking; teacher consistency) | +5 to +15 points over SFT on verifiable tasks; non-thinking ≈0.74 of teacher at 1.7B | strong (2505.09388 T21; 2609.37326; 2604.13010; 2603.25562) | low: 5–250 GPU-h | both |
| 3 | **Non-thinking / short-CoT targets with Mix-Long (~1:4)** instead of long CoT | Qwen2.5-3B: Mix-Long 45.9 vs short-only 43.4 (+2.5) and long-only 40.3 (+5.6); avoids runaway decode; output budgets of ≤1k instead of 32k tokens | moderate (2502.12143; 2609.37326) | none (data choice) | both |
| 4 | **Teacher 3–7× student, same family; ~20% hard cases from a large model (Mix-Large)** | avoids losses of −0.8 to −3.5 points seen with oversized teachers at 0.5–1.5B; at 3B, Mix-Large 45.8 vs 43.4 for the short-CoT baseline | moderate–strong (2502.12143; 2609.32722; Busbridge; 2311.07052; 2605.23857) | saves compute | both |
| 5 | **Step-wise OPD for tool trajectories** (SOD reweighting; prefix OPD for cost) | +18 to +21% relative over vanilla OPD on tool-integrated reasoning | moderate (2605.07725, single paper; 2602.15260) | low | agent |
| 6 | **Verifier-reward RL after distillation** (short GRPO with checker + abstention reward + stagnation penalty) | +0 to +8 points; can be negative at ≤0.6B | moderate (Phi-4-mini: +7.5 AIME24 at 3.8B; SOD: GRPO did not beat the untouched model at 0.6B; ToolRL irrelevance drop) | medium: 50–250 GPU-h | agent |
| 7 | **Multi-teacher OPD** (domain specialists → one student) | authors report it inherits "nearly all" of each teacher's capability and beats Mix-RL, Cascade RL and parameter merging (30B-A3B only; we extracted no numbers) | moderate (2606.30406) | medium–high | agent (both) |
| 8 | **Calibration-aware OPD / abstention training** | lower false-action rate and ECE; accuracy ≈ unchanged | weak–moderate (2604.16830) | low | both |
| 9 | **On-policy self-distillation with privileged info** (the reference engine call as context) | 4–8× token efficiency vs GRPO (math) | weak–moderate (2601.18734) | very low, no teacher | both |
| 10 | **Offline (Lightning) OPD / importance-sampled sparse logits** | ≈ same as online OPD at ~4× less infrastructure | moderate (2604.13010; 2503.16870) | low | both |
| 11 | **Rollout-preference DPO** between SFT and RL | +6.7 AIME24 at 3.8B | weak–moderate (2504.21233, single paper) | low | agent |
| 12 | **Self-consistent action generation (k = 3)** at test time | small accuracy gain on tool calls; 3× decode | moderate (2505.17612) | runtime only (GPU tier) | agent |
| 13 | **Cross-tokenizer OPD** (strict-position top-16; BPM) | only needed for an off-family teacher; ≈ same-family OPD where alignment holds | weak–moderate (2610.08448; 2607.22334; 2606.09456) | medium (engineering) | both (only if needed) |
| 14 | **Logit-KD mid-training / distillation pretraining** | Gemma 2: +7.4 average at 2B from scratch; but ≈0 (or negative) predicted for an already 36T-token-trained 2B at ≥1T tokens | strong for from-scratch; weak for our case (2408.00118; 2502.08606) | high: 1,000–4,000+ GPU-h | — (not for v1) |
| 15 | **Training-free teacher memory (AMD)** | +3.4 to +27.2 points at 4–8B; costs prefill time on CPU | weak–moderate (2608.07169; closed teacher) | runtime prompt cost | agent (GPU tier) |
| 16 | **Teacher-assistant chains (TAKD/TAID)** | not better than direct OPD for same-family LLMs | mixed (2609.32722 negative; 2501.16937 positive) | medium | — |
| 17 | **Tiny-data "LIMO/s1" SFT** | **negative** at 3.8B (AIME24 10.0 → 6.7 / 3.0) | moderate (2504.21233 T1) | – | avoid |
| 18 | **Best-of-N with a process reward model (PRM)** | 1B beats 405B on MATH-500 only with N = 512 plus an 8B PRM; AIME24 10.0 vs 23.3 | moderate (2502.06703 T3) | prohibitive on device | avoid |

### (b) Can a 1–2B model beat 20B-class models here?

**The 20B-class reference point** is gpt-oss-20b: 20.9B total, 3.6B active, MoE in MXFP4. Table 3 of 2508.10925 [AR], at low / medium / high reasoning effort:

| Benchmark | low | medium | high |
|---|---|---|---|
| AIME 2025, no tools | 37.1 | 72.1 | 91.7 |
| AIME 2025, with tools | 57.5 | 90.4 | 98.7 |
| GPQA-D, no tools | 56.8 | 66.0 | 71.5 |
| MMLU | 80.4 | 84.0 | 85.3 |
| HLE, no tools | 4.2 | 7.0 | 10.9 |
| Tau-Bench Retail | 35.0 | 47.3 | 54.8 |

Best published 2B (vendor, MiniCPM5-2B, max thinking): AIME25 86.5; GPQA-D 70.2 (from Artificial Analysis); MMLU-Pro 70.8 (a different benchmark from MMLU, so not comparable); HLE 8.9†.

**Answer by area:**

1. **Broad knowledge: no.**
   - Capacity is about 2 bits per parameter, 0.7 at int4 [AR, 2404.05405]. That puts an upper bound of ~0.5 GB of stored knowledge on a 2B model (0.175 GB at int4), against ~5.25 GB for a 21B model [OD].
   - Distillation transfers skill, not storage. Expect a 2B to stay clearly behind on GPQA-style and long-tail factual questions, and on HLE.
   - The app's design (retrieval from the user's own data; Rust engines for facts and figures) makes this matter less than benchmarks suggest.
2. **Competition math: on paper, close; on our hardware, no.**
   - The vendor's MiniCPM5-2B AIME25 of 86.5 is 5.2 points (1.56 problems out of 30) below gpt-oss-20b high (91.7). That is inside the 5–15-point seed variance reported for AIME [OD; 2504.07086].
   - But scores of this kind need 32k-token thinking budgets and multi-sample averaging. On a 4-core CPU that is 30–45 minutes per problem.
   - In non-thinking mode, small models collapse: Qwen3-1.7B scores 48.3 on AIME'24 thinking vs 13.4 non-thinking (Tables 19/20). gpt-oss-20b on low effort still scores 37.1 on AIME25.
   - Without tools and at a fixed latency, a 20B-class model will win at math.
3. **The app's own tasks: yes, plausibly, and it is measurable.**
   - These tasks are formulating engine calls, picking tools, filling arguments under a grammar, deciding not to act, and short rewrites and extraction.
   - A 2B distilled through the harness learns the exact tool schemas, conventions and abstain rules. A general 20B sees them only zero-shot.
   - Evidence that specialisation beats size:
     - 0.5B/1.5B/3B tool agents match 1.5B/3B/7B CoT models [AR, 2505.17612].
     - A 2B agent-trained model beats a general 4B on BFCL v4 (66.6 vs 56.8) [AR vendor].
     - Task-specific students at 16–37% of the teacher's size keep most in-domain quality [AR, 2606.24747].
     - With tools, even gpt-oss-20b gains +7 points on AIME25. Our model gets the same delegation for every figure, by design.
   - **Condition:** compare under the *same harness and grammar*. The 20B would also improve with the same tool schemas in context, so the honest claim is "a 2B specialist matches or beats a general 20B used through our harness". It is not "a 2B is smarter than a 20B".
   - This must be shown on the pilot eval (§10.4) at the shipped quantisation, with ≥3 seeds, before it is claimed anywhere.

**Verdict:** aim for **"2B specialist ≥ general 20B on in-app task success, on hardware where the 20B either does not fit (8 GB) or decodes ≥1.8× slower (3.6B vs 2B active parameters)"**, measured on our harness. Do not aim for, and do not claim, "2B beats 20B at raw intelligence"; the literature does not support it at this size.

---

## 14. Sources

Primary sources read this session; arXiv ids via the Hugging Face paper mirror unless noted. Dates are arXiv submission months.

**Logit/on-policy distillation**
- 2306.13649 Agarwal et al., GKD: On-Policy Distillation of LMs (Jun 2023; ICLR 2024) §5
- 2306.08543 Gu et al., MiniLLM (Jun 2023)
- 2402.03898 DistiLLM (Feb 2024); 2503.07067 DistiLLM-2 (Mar 2025; ICML 2025)
- 2404.02657 Rethinking KL divergence in KD for LLMs (Apr 2024)
- 2410.11325 Speculative Knowledge Distillation (Oct 2024)
- 2503.16870 Sparse Logit Sampling / Random Sampling KD (Mar 2025)
- 2502.02671 On Teacher Hacking in LM Distillation (Feb 2025)
- 2505.09388 Qwen3 Technical Report (May 2025); PDF from github.com/QwenLM/Qwen3 — §4.5, Tables 19–21
- 2408.00118 Gemma 2 (Jul 2024) Tables 6–7
- 2603.25562 OPD: Empirical Failure Modes and Simple Fixes (Mar 2026)
- 2604.13016 Rethinking OPD: Phenomenology, Mechanism, Recipe (Apr 2026)
- 2604.13010 Lightning OPD (Apr 2026) Table 1
- 2602.15260 Fast and Effective OPD from Reasoning Prefixes (Feb 2026; HF API abstract)
- 2606.30406 MOPD: Multi-Teacher OPD (Jun 2026)
- 2604.16830 Decoupling Capability and Calibration in OPD / CaOPD (Apr 2026)
- 2601.18734 On-Policy Self-Distillation (Jan 2026)
- 2609.37326 OPD at small scale, Qwen3-8B → 0.6–4B (Sep 2026) Table 1
- 2609.32722 Scaling of same-family OPD, Qwen2.5 0.5–14B (Sep 2026)
- 2604.00626 OPD survey (2026; consulted for coverage only)
- Thinking Machines Lab, "On-Policy Distillation" blog (Oct 2025) — **not fetched** [UV]

**Reasoning-trace SFT**
- 2501.12948 DeepSeek-R1 (Jan 2025); deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B model card (Hugging Face)
- 2506.04178 OpenThoughts (Jun 2025) Table 8
- 2501.19393 s1 (Jan 2025); 2502.03387 LIMO (Feb 2025)
- 2504.21233 Phi-4-mini-reasoning (Apr 2025) Tables 1, 3; 2504.21318 Phi-4-reasoning (Apr 2025)
- 2504.16891 OpenMath-Nemotron / AIMO-2 winning solution (Apr 2025)
- 2505.00949 Llama-Nemotron (May 2025); 2505.16400 AceReason-Nemotron (May 2025)
- 2509.24945 MobileLLM-R1 (Sep 2025)
- 2505.14464 Not All Correct Answers Are Equal: distillation source (May 2025)
- 2502.18001 Key factors in CoT distillation for small models (Feb 2025)
- 2504.07086 A Sober Look at Progress in LM Reasoning (Apr 2025)
- 2504.13837 Yue et al., Does RL Really Incentivize Reasoning Capacity… (Apr 2025)
- 2505.24864 ProRL (May 2025); 2502.02737 SmolLM2 (Feb 2025) — background

**Learnability / capacity gap**
- 2502.12143 Small Models Struggle to Learn from Strong Reasoners (Feb 2025) Table 3
- 2311.07052 Towards the Law of Capacity Gap in Distilling LMs (Nov 2023)
- 1902.03393 TAKD (Feb 2019); 2501.16937 TAID (Jan 2025)
- 2605.23857 Strong Teacher Not Needed? (May 2026; HF API abstract)
- 2404.05405 Physics of LMs 3.3: Knowledge Capacity Scaling Laws (Apr 2024) Result 8
- 2505.24832 How much do LMs memorize? (~3.6 bits/param; May 2025)

**Cross-tokenizer**
- 2402.12030 ULD (Feb 2024); 2503.20083 ALM (Mar 2025)
- 2406.17328 DSKD; 2412.14528 MultiLevelOT; 2502.11104 CDM — ids only, not fetched [UV]
- 2606.09456 Cross-tokenizer OPD (Jun 2026); 2607.22334 Byte-Prefix Marginalization (Jul 2026); 2610.08448 From Alignment Coverage to Supervision Reliability (Oct 2026); 2611.39489 Offline byte-clock CTKD (Nov 2026)

**Scaling laws / compression**
- 2502.08606 Busbridge et al., Distillation Scaling Laws (Feb 2025; ICML 2025) Eq. 1, Eq. 8, Table 6, App. G
- 2606.24747 Scaling Laws for Task-Specific LLM Distillation (NVIDIA, Jun 2026)
- 2407.14679 Minitron (Jul 2024: "up to 40× fewer training tokens"); 2408.11796 Minitron in practice (Aug 2024)
- 2410.17215 MiniPLM (Oct 2024); 2410.16215 Pre-training distillation design space (Oct 2024)

**Agents / tools / test-time**
- 2505.17612 Agent Distillation with retrieval and code tools (May 2025)
- 2605.07725 SOD: step-wise OPD for small agents (May 2026)
- 2610.19439 ProD: Progress-Aware Distillation (Oct 2026)
- 2608.07169 AMD: hierarchical teacher memory (Aug 2026)
- 2502.06703 Can 1B LLM Surpass 405B LLM? (Feb 2025) Table 3

**Comparator and model metadata**
- 2508.10925 gpt-oss-120b & gpt-oss-20b Model Card (Aug 2025) Table 3, §2
- Hugging Face API, fetched 2026-12-15: `config.json` (vocab_size) and `/api/models/<id>/tree/main` (tokenizer.json LFS SHA-256) for:
  - Qwen/Qwen3.5-{0.8B, 2B, 4B, 9B, 27B, 397B-A17B}, Qwen/Qwen3.8-27B, Qwen/Qwen4-35B-A3B;
  - openbmb/MiniCPM5-{1B, 2B, 15B-A2.5B};
  - google/gemma-4-{E4B-it, 12B-it, 31B-it};
  - Nanbeige/Nanbeige4.3-3B; openai/gpt-oss-{20b, 120b}.
- MiniCPM5-2B and Qwen3.5-4B model cards, via our earlier files `models2026/dive-4-openbmb_MiniCPM5-2B.md` and `dive-1-Qwen_Qwen3.5-4B.md` (vendor tables; SynthDCB independent leaderboard)
- Our earlier research: `research/base-models.md`, `research/training.md`, `research/models2026/selection.md`

**Scratch scripts (our derivations):** `intel/work-distillation/scripts/dsl.py` (scaling-law calculator), `gpuh.py` (GPU-hour model), `vocab.py` and `tokhash.py` (HF metadata).


---

## Fact-check (independent review, 2026-12-15)

Reviewer role: skeptical fact-checker. I re-read the whole file, then checked the 25 claims a final plan leans on most against the primary sources, and re-ran every number the file derives. The sections above are unchanged. Where this section disagrees with them, this section reflects the primary sources.

### F.0 Access and method

- **Sources reached this session:**
  - arXiv HTML full text of each paper below, plus export-API abstracts for the others.
  - Hugging Face API: `/api/models/<id>/tree/main` for tokenizer.json hashes, and model-card READMEs, all fetched 2026-12-15.
- **Not reached:** github.com returned HTTP 403, so TRL issue #8499 is unverified. No model weights or datasets were downloaded.
- **Scripts:** all under `intel/work-distillation/fc/scripts/`. `arith.py` re-runs the arithmetic; `dsl_check.py` re-uses `dsl.py` for new law checks.
- **Status meanings:**
  - **confirmed**: the number or claim matches the source.
  - **corrected**: the substance survives, but a number, citation or framing is wrong.
  - **refuted**: the source says otherwise, or does not contain the claim.
  - **unverifiable**: could not be checked this session.
- **Evidence tags:**
  - [AR] authors report.
  - [IR] independently reproduced (by me this session, or by a third party).
  - [OD] our derivation.
  - [UV] unverified.

### F.1 Verdicts

| # | Claim (file §) | Status | Source | Finding |
|---|---|---|---|---|
| 1 | OPD beat RL by +6.8 AIME'24 / +10.0 AIME'25 at ~1/10 the GPU-h (1,800 vs 17,920) (§0.1, §2) | confirmed | 2505.09388 Table 21 | Same Qwen3-8B off-policy start (55.0 / 42.8). RL 67.6 / 55.5; OPD 74.4 / 65.5; ratio 1,800 / 17,920 = 0.1004 [OD]. Scope: math and code queries only. The report says "minimize the KL divergence" without naming the direction, and gives no GPU type. The teacher's own RL cost is excluded. One vendor, not reproduced. |
| 2 | OPD never lifted a small student's pass@1 above its starting pass@n, 27/27 cases (§0.2, §2.4) | confirmed (scoped) | 2609.37326 v1 (29 Sep 2026) Table 1 | The students are **pretrained-only Qwen3 base models**, with a 7,168-token rollout budget. A single paper, not replicated. |
| 3 | Thinking-mode students "fail to learn to stop"; 1.7B non-thinking reaches 0.739 of teacher vs 0.458 thinking (§0.2) | corrected (framing) | 2609.37326 Table 1 and text ("0.922, 0.739 and 0.551 … 0.760, 0.458 and 0.343"); Qwen3.5-2B HF card | **Shares:** the numbers are exact, but the shares are relative to different teachers (p@1 0.595 non-thinking vs 0.857 thinking). The paper itself warns that a smaller share "is not a lower score". **Absolute p@1 [OD]:** <br>• 1.7B: non-thinking 0.440 vs thinking 0.392 (−4.8 points for thinking). <br>• 4B: thinking wins, 0.651 vs 0.549. <br>• 0.6B: 0.328 vs 0.294. <br>**Stopping failure:** independently supported. The Qwen3.5-2B card says the model "is more prone to entering thinking loops" [AR vendor]. The paper also reports it with a 16,384-token control and with an officially post-trained 0.6B. |
| 4 | Teacher benefit grows only up to ~student size; joint law A 0.97, α 0.30, β −0.27, ζ 0.95 (§0.2, §2) | confirmed (with caveats) | 2609.32722 (26 Sep 2026) Table 1; App. H Table 13 | **Constants:** Table 13 gives α 0.304, β −0.267 (CI −0.31 to −0.23), ζ 0.952 (CI 0.90–1.04), R² 0.996. **Caveats:** <br>• Math only. <br>• Teachers are post-RL Qwen2.5 experts of 0.5–14B. <br>• The exponents become identifiable only after 5 auxiliary bootstrap cells are added (predictor collinearity r = −0.9999 → −0.949). <br>• Not replicated. |
| 5 | "Teacher-assistant chains did not beat direct OPD" (§4, ledger #16) | corrected | 2609.32722 | The chains tested are **bootstrapped weak-to-strong** (0.5B → … → 14B): <br>• 3B: 60.4 vs 61.4. <br>• 7B: 70.0–71.3 vs 72.7. <br>• 14B: 76.8 vs 77.7. <br>This says nothing about strong-to-weak TAKD/TAID for a 2B student, which stays **untested**, not negative. The "off-policy cold start harms" result (−6.6 / −15.7 / −19.4 at 3B / 7B / 14B with a 0.5B teacher) is also weak-to-strong specific. 2604.13016 recommends an off-policy cold start as a *fix* for failing OPD. |
| 6 | ~2 bits/param of knowledge, 0.7 at int4; 2505.24832 listed in support (§0.2, §11.8, §14) | corrected | 2404.05405 Result 8, Result 9; 2505.24832 | **2404.05405:** <br>• Int8 is lossless; int4 *via GPTQ* drops capacity to 0.7 bit/param. The paper suggests quantisation-aware training may be needed at int4, so this is a lever, not a fixed haircut. <br>• 2 bits/param needs ~1,000 exposures per fact; at 100 exposures it is ~1 bit/param. <br>**2505.24832** reports **~3.6 bits/param** (3.51 bf16, 3.83 fp32) for memorising random data. It is a different measure and does not support 0.7. |
| 7 | Knowledge bound: 2B ≈ 0.5 GB (0.175 GB at int4) vs ~5.25 GB for a 21B (§13b) | corrected (asymmetric) | 2404.05405; 2508.10925 §2 | The int4 haircut is applied to the 2B but not to gpt-oss-20b, which itself ships MXFP4 (~4.25 bits) after post-training with that quantisation. **Like-for-like at 2 bits/param:** 0.50 GB vs 5.23 GB (20.9B), or 4.02 GB with the 1.3× MoE penalty of Result 9 [OD]. That is a ratio of **8.0–10.5×, not 30×**. The conclusion ("no" on broad knowledge) stands. |
| 8 | gpt-oss-20b Table 3 values; 20.9B total / 3.6B active (§13b) | confirmed | 2508.10925 Table 3, §2 | AIME25 no tools 37.1 / 72.1 / 91.7; with tools 57.5 / 90.4 / 98.7; GPQA-D 56.8 / 66.0 / 71.5; MMLU 80.4 / 84.0 / 85.3; HLE 4.2 / 7.0 / 10.9; Tau-Retail 35.0 / 47.3 / 54.8. 3.61B active includes the unembedding. Runs within 16 GB. Averages >20k CoT tokens per AIME problem at high effort. |
| 9 | "With tools, even gpt-oss-20b gains +7 points on AIME25" (§0.4, §13b) | corrected | 2508.10925 Table 3 | +7.0 only at **high** effort. At medium it is +18.3 (72.1 → 90.4) and at low +20.4 (37.1 → 57.5) [OD]. Tool delegation helps most at small reasoning budgets, which *strengthens* the file's delegation argument for a CPU-bound model. |
| 10 | MiniCPM5-2B: AIME25 86.5, GPQA-D 70.2, BFCL v4 66.6 vs Qwen3.5-4B 56.8 (§13b) | confirmed as vendor-reported | HF README openbmb/MiniCPM5-2B (Apache-2.0, created 2026-09-06) | The other columns are "reproduced internally" by the vendor. Nothing is independently reproduced. **Missed in the file** (see F.4): <br>• Post-training was 400B tokens of SFT, then 16 RL expert models (5 agentic) merged by full-vocabulary reverse-KL OPD. <br>• The vendor reports RL + OPD added +10.96 on reasoning and +6.96 on agentic tasks [AR vendor]. |
| 11 | MiniCPM5-2B is 5.2 points (1.56 problems) below gpt-oss-20b high, "inside the 5–15-point seed variance" (§13b) | corrected (wrong reason) | 2504.07086; [OD] | 2504.07086's 5–15-point SD is for **single-sample** pass@1 across seeds; the vendor and OpenAI figures are multi-sample averages. The right noise model is binomial over 30 problems: **SE 6.2 points at p = 0.865, 5.0 at p = 0.917** [OD]. So 5.2 points ≈ 1 SE, and "not distinguishable" still roughly holds. Harness differences and contamination (AIME 2025 has been public since Feb 2025) are larger unknowns. |
| 12 | Qwen3-1.7B AIME'24 48.3 thinking vs 13.4 non-thinking (§13b) | confirmed | 2505.09388 Tables 19/20 | Also AIME'25 36.8 vs 9.8; MATH-500 93.4 vs 73.0; BFCL v3 56.6 vs 52.2. **Settings:** 64 samples per AIME problem; max output 38,912 tokens for AIME; thinking T 0.6 / top-p 0.95; non-thinking T 0.7 / top-p 0.8. |
| 13 | Oversized teachers cost −0.8 to −3.5 at 0.5–1.5B; Mix-Long 45.9, Mix-Large 45.8 at 3B; "~20% hard cases from the 397B" (§4, ledger #3–4, §7, §10) | corrected (citation, design) | 2502.12143 Tables 1–3 | **Citation:** the Δ values come from Tables 1/2, not "Table 3": <br>• Δlarge: 0.5B −3.5, 1.5B −0.8, 3B +0.3, 7B +6.6. <br>• Δlong: 0.5B −4.7, 1.5B −7.1, 3B −3.1, 7B +1.7. <br>The 3B averages are in Table 3 (Long 40.3, Short 43.4, Mix-Long 45.9, Mix-Large 45.8). The −0.8 at 1.5B is within noise. <br>**Design:** Mix-Large is **20% large-teacher (72B) + 80% small-teacher (3B)** data. Mixing 20% from a 397B into a 9B-teacher set is our extrapolation and untested. |
| 14 | Busbridge law: logit-KD on an already-trained 2B gains ≈0 at ≥1T tokens (§6, ledger #14) | corrected (over-reach) | 2502.08606 Eq. 8, Table 6; 2408.00118 Table 6; `dsl_check.py` | The law's constants match Table 6 exactly [IR]. But it is a **from-scratch** law. **Gemma-2-like check (2B@500B ← 7B@6T):** <br>• The law predicts **−0.0128 nats**. <br>• Gemma 2 measured **+7.4 points** (60.3 → 67.7, 3-benchmark average). <br>So small loss deltas do not imply small benchmark gains. **Other errors:** <br>• The "4e13" row in §6 is really 3.6e13 (dsl.py prints the 36T loop value rounded). <br>• At a 20B-token budget the same law predicts a *benefit* (−0.128 to −0.137 nats), so it cuts both ways. <br>Skip logit-KD mid-training for cost and because the vendors already distilled these models, not because of the law. |
| 15 | Teacher logits "roughly **double**" the training cost (§8) | refuted | file's own inputs; `gpuh.py` | **Per-token FLOPs:** 2·27e9 / (6·1.9e9) = **4.74×**. With the file's utilisations (40% vs 35%), **4.14×**. The file's own `gpuh.py` gives offline logit KD vs plain SFT = 47 / 9 = **5.2×** [OD]. The cost is 4–5×, not 2×. |
| 16 | Lightning (offline) OPD ≈ online OPD at ~4× less infrastructure (ledger #10) | confirmed | 2604.13010 v3 (26 Sep 2026) Table 1, cost table | AIME24 / AIME25 / HMMT25: <br>• 4B ← 8B: SFT 56.7 / 52.1 / 34.0; OPD 65.4 / 57.9 / 39.9; Lightning 68.1 / 58.4 / 39.8. <br>• 8B ← 32B: OPD 68.5 AIME24; Lightning 69.9 / 59.2 / 41.9. <br>**Cost:** standard OPD **120 GPU-h (8B)** and 72 (4B); Lightning 30 and 20 (4.0× and 3.6×); 150 steps. **Missed implication:** this second calibration point is 15× below Qwen3's 1,800 GPU-h, and 0.28× the file's ideal-FLOP estimate of 426. OPD cost estimates are uncertain by ~10×. |
| 17 | SOD +18.50% / +20.86% relative over vanilla OPD (ledger #5) | confirmed (single paper) | 2605.07725 v3 (18 Aug 2026) | **Results:** <br>• 1.7B recovers 69.8% of the teacher vs 58.9% for vanilla OPD. <br>• 0.6B scores 26.13% avg@32 on AIME25 (T 1.0, top-p 0.6, 5 runs). <br>**Setup:** teacher Qwen3-4B + GRPO with a Python tool; max response 20,480 tokens; ≤16 tool calls. <br>**Caveats:** <br>• The SFT baseline used only 3k examples. <br>• At 0.6B, neither SFT nor GRPO beat the untouched model. <br>• Each run took 8×H20 for 2–3 days. |
| 18 | Tool-agent distillation: 0.5B/1.5B/3B agents ≈ 1.5B/3B/7B CoT models (§0.4, §13b) | confirmed | 2505.17612 §6 | Also, the 7B agent beats the 32B CoT model. Teacher Qwen2.5-32B-Instruct; Instruct students; average over 8 tasks. These comparisons are against models ≤ 32B CoT, not against a 20B on app tasks. |
| 19 | Phi-4-mini-reasoning stages; LIMO/s1 SFT is negative at 3.8B (§3, ledger #11, #17) | confirmed (with caveat) | 2504.21233 Tables 1, 3 | **Table 1:** base 10.0 / 71.8 / 36.9; +LIMO 6.7 / 57.8 / 24.8; +s1K 3.0 / 47.0 / 26.3. <br>**Table 3:** mid-train 30.0 → distil FT 43.3 → DPO 50.0 → RL 57.5 (MATH-500 94.6, GPQA-D 52.0). <br>**Caveat:** AIME moves in steps of ~3.3 points, which points to near-single-sample scoring over 30 problems. DPO's +6.7 is 2 problems; LIMO's −3.3 is 1 problem. The MATH-500 and GPQA drops are the robust evidence. |
| 20 | 2606.24747 pruned-student results: LoRA beats blended-CoT KD in-domain at 400k (0.76 vs 0.63); MMLU ≈82 recovered; single-step 16% = 0.52–0.54 (§6 end, §10.1, §13b) | refuted / corrected | 2606.24747 v2 (23 Aug 2026) | **Confirmed:** Self-KD ceiling 0.8467; four-step iterative 16% student 0.7759; distribution-shift cost ≈0.15, about 2× the compression cost. <br>**(a) Refuted:** "0.76 vs 0.63" is not in the paper. It calls blended-CoT KD the strongest and most consistent classifier. Blended-LoRA overtakes it only on *general knowledge* at the largest budgets. This undercuts §10.1's "LoRA best in-domain" rationale. <br>**(b) Corrected:** MMLU ≈82 (vs 83.61) belongs to the **unpruned** Self-KD and LoRA models. At 16% compression every method falls to **~25 MMLU, random guessing**. <br>**(c) Corrected:** the 0.52 single-step figure is label-only LoRA (0.5248). Blended-CoT straight to 16% reached 0.7126. |
| 21 | "RL never expands pass@k beyond the base" (§2, §2.4) | corrected (disputed, not settled) | 2505.24864 (ProRL, 30 May 2025) abstract; 2512.16649 (JustRL, 18 Dec 2025) abstract; MiniCPM5-2B card | ProRL reports prolonged RL "can uncover novel reasoning strategies that are inaccessible to base models, even under extensive sampling". JustRL reports state-of-the-art results on two 1.5B reasoning models (54.9% and 64.3% average over nine math benchmarks) with a single-stage fixed recipe. MiniCPM5 attributes +10.96 / +6.96 to RL + OPD at 2B. Present Yue et al. as one side of a live dispute. |
| 22 | Byte-identical tokenizers from smallest to teacher in both families (§0.6, §5.4) | confirmed [IR] | HF API trees, 2026-12-15 | **Qwen3.5** (0.8B / 2B / 4B / 9B / 27B / 397B-A17B): `5f9e4d4901a92b99…`, 12,807,982 B, Apache-2.0. **Qwen3.8-27B differs:** `0997f410c57a1f4e…`, +1,338 B. **MiniCPM5** (1B / 2B / 15B-A2.5B / 2B-SFT / 1B-SFT): `ec0bf9a34dc88473…`, Apache-2.0. |
| 23 | +5 to +15 points from non-thinking OPD for our 2B (§10, ledger #2) | corrected (likely overestimate) | 2609.37326; 2604.13016 v2 abstract; vendor cards | The +14.6 basis is for **pretrained-only** students. Qwen3.5-2B and MiniCPM5-2B are already OPD/RL post-trained by their vendors. 2604.13016 finds OPD needs a teacher offering "genuinely new capabilities beyond what the student has seen during training", and that same-family 1.5B and 7B teachers are "distributionally indistinguishable" to the student. Expect much smaller gains on general benchmarks; most of the gain should come in-harness, on data the vendor never saw [OD]. |
| 24 | CPU timings and budget tiers (§0.3, §0.7, §9) | confirmed (arithmetic); inputs unverified | `arith.py` | **Decode:** 32,768 tokens at 12–18 tok/s = 30.3–45.5 min; 8,000 = 7.4–11.1 min. **Prefill:** 4,000 tokens at 45–90 tok/s = 44–89 s. **Tiers:** S 123–205 GPU-h ($308–1,025); M 972–1,620 ($2,430–8,100); L 4,293–7,155 ($10,732–35,775). The tok/s rates and GPU $/h come from earlier files and were not re-measured [UV]. The overhead factor is calibrated on one point (Qwen3), contradicted by #16. |
| 25 | Best-of-N with a PRM: 1B beats 405B on MATH-500 only at N = 512; AIME24 10.0 vs 23.3 (ledger #18) | confirmed | 2502.06703 v1 Table 3 | Llama-3.2-1B (N = 512) 72.2 MATH-500 vs Llama-3.1-405B CoT 71.4. AIME24 10.0 vs 23.3. At the default budget the 1B scores 66.2 (below 405B). Which PRM was used was not checked. |

**Also checked, abstract level only (confirmed as described) [AR]:**
- 2601.18734 OPSD.
- 2603.25562.
- 2606.30406 MOPD: Qwen3-30B-A3B; inherits "nearly all" of each teacher's capability.
- 2604.16830 CaOPD: the Salesforce affiliation was not verified.
- 2610.19439 ProD.
- 2608.07169 AMD.
- 2605.23857, 2602.15260 and 2610.08448.

Full-text checks of these are still open.

**Unverifiable this session:**
- TRL issue #8499 (GitHub 403).
- The Thinking Machines OPD blog.
- DeepSeek-R1 Table 6 distilled-model numbers.
- The RelyToolBench Q4 figures (23.64 → 11.28) and the ToolRL numbers.
- Closed-API terms, and the Kimi / MiniMax / Nemotron licences (carried over from earlier files).
- GPU rental prices.
- MobileLLM-R1 950M AIME 15.5 vs OLMo-2-1.48B 0.6 (2509.24945): matches the cached copy, but which AIME year was not checked.

### F.2 Arithmetic re-run (our derivations)

```
teacher fwd / student train time per token = 4.14          (file: "roughly double" -> wrong)
FLOP ratio 2*27e9 / 6*1.9e9 = 4.74
offline logit KD vs plain SFT (gpuh.py rows C/B: 47/9) = 5.22
decode 8000 tok: 7.4-11.1 min ; decode 32768 tok: 30.3-45.5 min   (OK)
prefill 4000 tok: 44-89 s                                          (OK)
2B @ 2.0 bit/param = 0.500 GB ; @ 0.7 = 0.175 GB                   (OK)
gpt-oss-20b (20.9B) @ 2.0 = 5.225 GB ; @ 0.7 = 1.829 GB ; MoE 1.3x penalty -> 4.02 GB
  like-for-like ratio 8.0-10.5x (file's 0.175 vs 5.25 implies 30x)
AIME25 gap 5.2 pts = 1.56 problems ; binomial SE (n=30): 6.2 pts @ p=.865, 5.0 pts @ p=.917
Qwen3 OPD/RL GPU-h = 0.1004 ; AIME24 +6.8 ; AIME25 +10.0       (OK)
1.7B non-thinking 0.440/0.595 = 0.739 ; thinking 0.392/0.857 = 0.457 (paper prints 0.458 from unrounded values)
budget tiers S 123-205 ($308-1,025) ; M 972-1,620 ($2,430-8,100) ; L 4,293-7,155 ($10,732-35,775)  (OK)
Qwen3 OPD 1,800 GPU-h / Lightning standard OPD 120 GPU-h = 15.0 ; vs file ideal 426 -> factor 0.28
active-parameter ratio 3.61 / 2 = 1.805                            (OK, approximate for CPU decode speed)

Busbridge Eq. 8 (dsl.py constants = Table 6), dsl_check.py:
Gemma2-like 2B@500B <- 7B@6T      L_sup 2.0728  L_dist 2.0600  delta -0.0128 nats  (Gemma 2 measured +7.4 pts)
2B@500B <- 7B@140B                L_sup 2.0728  L_dist 2.0801  delta +0.0073 nats
1.5B, 20B tokens <- 9B@36T        L_sup 2.3324  L_dist 2.2047  delta -0.1277 nats
1.5B, 20B tokens <- 27B@36T       L_sup 2.3324  L_dist 2.1953  delta -0.1372 nats
```

### F.3 Overclaims

1. **"Teacher logits roughly double the cost" (§8).** It is 4–5× per token by the file's own numbers (F.1 #15), so offline logit KD is not a cheap add-on.
2. **"RL never expands pass@k beyond the base" (§2, §2.4)** is stated as settled. It is disputed (ProRL, JustRL), and the strongest 2B in the file's own table credits RL + OPD for double-digit gains (F.1 #21). Ledger #6's "+0 to +8, can be negative" is too pessimistic for 2B.
3. **2606.24747 is mis-read three ways** (F.1 #20). The LoRA-wins-in-domain number used to motivate §10.1 is not in the paper. "Task-specific students at 16–37% keep most in-domain quality" (§13b) omits that general knowledge collapses to random-guess MMLU at 16%.
4. **"Yes, plausibly" for "2B specialist ≥ general 20B on in-app tasks" (§0.5, §13b).** None of the cited evidence compares a 2B against a 20B on tool tasks: <br>• BFCL compares a 2B with a 4B, and is vendor-reported. <br>• 2505.17612 compares models ≤ 7B (and 32B CoT). <br>• 2606.24747 is a pruned classifier. <br>The 20B is also given no fine-tuning baseline: a LoRA-tuned gpt-oss-20b on the same trajectories is the fair bar. This is a **hypothesis to test**, not a "plausibly yes". The file's own caveats ("same harness and grammar", "must be shown on the pilot eval") are right and should lead.
5. **"+5 to +15 points" from OPD (§10, ledger #2)** carries a base-model result over to vendor-post-trained students (F.1 #23).
6. **The knowledge-capacity gap is overstated about 3×** by applying the int4 haircut to one side only (F.1 #7).
7. **"Inside the 5–15-point seed variance" (§13b)** is the wrong statistic for multi-sample averages (F.1 #11).
8. **The Busbridge law is used to predict "≈0 or negative"** for continued logit KD (§6, ledger #14). The Gemma 2 counterexample shows the law's loss deltas do not translate to benchmark deltas (F.1 #14).
9. **"Bootstrapped teacher-assistant chains did not beat direct OPD"** is presented as evidence against TAKD/TAID for small students. The experiment is weak-to-strong (F.1 #5).

**On "beats 20B":** the file does **not** claim that a 1–2B model beats a 20B in raw intelligence. It says explicitly not to claim it. That conclusion is correct and supported:
- Knowledge capacity is still 8–10.5× lower like-for-like.
- In non-thinking mode, small models collapse on AIME (Qwen3-1.7B: 13.4).
- gpt-oss-20b at *low* effort still scores 37.1 on AIME25.

The only "beats" claim is the in-harness one in item 4, and it should be worded as a target to measure.

### F.4 What the research missed

| Item | Importance | Why it matters |
|---|---|---|
| **Quantisation-aware training / quantisation-aware distillation** for the shipped Q4 format (LLM-QAT 2305.17888; BitDistiller 2402.10631; EfficientQAT 2407.11062; vendor QAT checkpoints such as Gemma 3 QAT) [UV: ids from memory, not fetched this session] | major | The product ships Q4 GGUF. The file treats the Q4 loss as fixed (0.7 bits/param; RelyToolBench 23.64 → 11.28), yet 2404.05405 itself says int4 may need QAT. A final distil-into-Q4 stage (teacher = the bf16 student or the big teacher) is probably the cheapest guard against losing distilled tool skills. It is absent from the plan and the ledger. |
| **RL counter-evidence** (ProRL 2505.24864; JustRL 2512.16649; MiniCPM5's RL + OPD +10.96 / +6.96) | major | Changes the ranking. RL with verifier rewards on harness tasks deserves a higher slot at 2B than "+0 to +8, can be negative". |
| **MiniCPM5-2B-SFT (pre-RL) checkpoint plus open Apache-2.0 datasets**: UltraData-SFT-2605 (10M–100M rows), UltraData-SFT-Agent-2609 (100K–1M), UltraData-RL-2609 (10K–100K), per the HF listing | major | **Checkpoint:** a pre-RL student with a published recipe lets us run our own RL + OPD on harness tasks, instead of distilling into an already RL-saturated model. **Datasets:** free agent SFT and RL prompts. Check which models generated the data, and their terms, before use. |
| **Diminishing returns on vendor-distilled students** (2604.13016) | major | Both candidate students were already distilled from their own families. A same-family 9B teacher may add little outside our harness, so the gain estimates and teacher choice need a quick pilot (OPD step-0 reverse-KL and gold-score check) before committing GPU-hours. |
| **The second OPD cost point** (Lightning: 120 GPU-h at 8B) | major | The budget's overhead factor is calibrated on Qwen3 alone. The second point implies OPD can be ~10× cheaper than the file's tiers, which changes what fits in the minimum tier. |
| **CaOPD vs OPSD tension** (2604.16830) | major | Ledger #9 recommends self-distillation with the reference engine call as privileged context. CaOPD identifies privileged teacher context as the cause of OPD over-confidence ("entropy collapse and a systematic optimism bias"). For an app that must abstain, any privileged-context method needs a calibration and abstain-rate gate. |
| **Fair 20B baseline** (LoRA-tuned or schema-prompted gpt-oss-20b on the same trajectories) | major | Without it the in-harness comparison is specialist vs zero-shot generalist, so "matches or beats" cannot be attributed to size efficiency. |
| **Pruning + distillation to a custom size** (Minitron 2407.14679; Sheared-LLaMA 2310.06694) [UV ids] | minor | An alternative to choosing from vendor sizes: prune a 4B to ~2B and distil. 2606.24747 shows the general-knowledge cost of heavy pruning, so this is a research option, not v1. |
| **Tool-integrated math reasoning lineage** (ToRA 2309.17452; rStar-Math 2501.04519) [UV ids] | minor | Directly relevant prior art for "formulate → call engine → read → explain" trajectories, including data formats and how to verify them. |
| **Small-model RL recipes** (DeepScaleR 1.5B, Feb 2025 blog) [UV] | minor | Cheap reference recipes and costs for RL at 1.5B. |
| **Benchmark contamination** of AIME 2025/2026 in vendor scores | minor | Vendor AIME numbers are the only basis for "close on paper". Use fresh or held-out items for any public claim. |
| **Distillation for speculative decoding** (DistillSpec 2310.08461) [UV id] | minor | A distilled 0.8B draft for a 2–4B target could raise CPU decode speed, the binding constraint on any thinking mode. |

### F.5 Re-ranked technique ledger (after fact-check)

Expected gains are planning estimates [OD] for a 1–2B, already vendor-post-trained student, in-harness unless stated. Changes from §13 are in the last column.

| Rank | Technique | Expected gain | Evidence strength | Cost | Change |
|---|---|---|---|---|---|
| 1 | Harness-verified trajectory SFT (same-family open teacher, exact Rust checkers, abstain cases, general-data blend) | +15 to +35 points on in-app tool/task accuracy over the base; little transfer outside the harness | moderate (2505.17612; vendor BFCL) | low | unchanged |
| 2 | Same-tokenizer OPD, non-thinking, after SFT cold start; top-K truncation; special-token masking | in-harness +3 to +10 over SFT; general benchmarks ≈0 to +5 | strong for base students (2505.09388 T21; 2609.37326); weak for post-trained students (2604.13016) | low | gain lowered (F.1 #23) |
| 3 | Lightning (offline) OPD as the default OPD implementation | ≈ online OPD quality (4B: 68.1 vs 65.4 AIME24) | moderate (2604.13010) | 3.6–4.0× cheaper than online OPD | raised from #10 |
| 4 | Verifier-reward RL and multi-teacher OPD (RL specialists per domain, merged by OPD), starting from a pre-RL checkpoint where available | vendor reports +10.96 reasoning / +6.96 agentic for RL + OPD combined at 2B, from its own SFT checkpoint; plan for less in-harness, e.g. +3 to +8 [OD] | moderate (MiniCPM5 card [AR vendor]; 2606.30406; JustRL; ProRL) | medium | raised from #6/#7 |
| 5 | Quantisation-aware training or distillation into the shipped Q4 format | recovers part of the Q4 loss on distilled skills; size unquantified [UV] | moderate in principle (2404.05405 Result 8 suggests QAT; QAT literature not re-checked) | low–medium | **added** |
| 6 | Non-thinking / short-CoT targets with Mix-Long (~1:4) | 3B: +2.5 over short-only, +5.6 over long-only | moderate (2502.12143 T3) | none | unchanged |
| 7 | Step-wise OPD (SOD) for tool trajectories | +18.5 to +20.9% relative over vanilla OPD | moderate, single paper (2605.07725) | low | unchanged |
| 8 | Calibration-aware OPD and abstention training; mandatory gate for any privileged-context method | lower over-confidence; accuracy ≈ unchanged | weak–moderate (2604.16830) | low | raised; paired with #12 |
| 9 | Teacher 3–7× the student, same family; Mix-Large hard-case mixing | avoids −0.8 to −3.5 losses at 0.5–1.5B (−0.8 is noise) | moderate (2502.12143; 2609.32722) | saves compute | the "20% from 397B" variant is flagged as untested |
| 10 | Rollout-preference DPO between SFT and RL | +6.7 AIME24 at 3.8B (2 problems) | weak (2504.21233, single paper) | low | unchanged |
| 11 | Self-consistency k = 3 at test time | small; 3× decode | moderate (2505.17612) | runtime only (GPU tier) | unchanged |
| 12 | On-policy self-distillation with privileged info (OPSD) | token-efficient vs GRPO (math) | weak–moderate (2601.18734); calibration risk (2604.16830) | very low | lowered from #9 |
| 13 | Cross-tokenizer OPD | only for an off-family teacher | weak–moderate | medium | unchanged |
| 14 | Teacher-assistant chains (TAKD/TAID) for strong-to-weak | unknown at 2B | untested here (2609.32722 tested weak-to-strong only) | medium | "negative" relabelled "untested" |
| 15 | Logit-KD mid-training | can be large from scratch (Gemma 2: +7.4); unknown for a vendor-distilled 2B | strong from scratch; none for our case | high: 4–5× SFT per token | still skip for v1, now on cost grounds |
| 16 | Training-free teacher memory (AMD) | +3.4 to +27.2 at 4–8B | weak–moderate | prefill cost on CPU | unchanged |
| 17 | Tiny-data LIMO/s1 SFT | negative at 3.8B | moderate | – | avoid |
| 18 | Best-of-N with a PRM | MATH-500 only at N = 512 | moderate | prohibitive on device | avoid |

**Recommended sequence:**
1. Build the harness eval.
2. Run a one-day OPD pilot that measures the teacher-student gap on harness tasks (per 2604.13016).
3. Harness SFT.
4. Lightning OPD, non-thinking.
5. Verifier-reward RL with a calibration gate.
6. QAT into Q4.
7. Evaluate against **both** a zero-shot and a LoRA-tuned gpt-oss-20b, through the same grammar, at the shipped quantisation, with ≥3 seeds and binomial confidence intervals.

### F.6 Sources checked in this review (with dates)

**Papers, full text (arxiv.org/html, fetched 2026-12-15):**
- 2505.09388 Qwen3 Technical Report (May 2025): Tables 19, 20, 21; §4.6.
- 2609.37326 (v1, 29 Sep 2026): OPD pass@n ceiling, Table 1.
- 2609.32722 (26 Sep 2026): same-family OPD scaling, Table 1; App. H Table 13.
- 2502.08606 Busbridge et al., Distillation Scaling Laws (Feb 2025; ICML 2025): Eq. 8, Table 6.
- 2408.00118 Gemma 2 (Jul 2024): Table 6.
- 2404.05405 Physics of LMs 3.3, knowledge capacity (Apr 2024): Results 8, 9.
- 2505.24832 How much do language models memorize? (May 2025).
- 2508.10925 gpt-oss-120b and gpt-oss-20b model card (Aug 2025): Table 3, §2.
- 2502.12143 Small Models Struggle to Learn from Strong Reasoners (Feb 2025): Tables 1–3.
- 2605.07725 SOD (v3, 18 Aug 2026).
- 2604.13010 Lightning OPD (v3, 26 Sep 2026): Table 1 and cost table.
- 2505.17612 Agent distillation (May 2025): §6.
- 2504.21233 Phi-4-mini-reasoning (Apr 2025): Tables 1, 3.
- 2504.07086 reasoning-evaluation variance (Apr 2025).
- 2606.24747 (v2, 23 Aug 2026): compressed task-specific students.
- 2502.06703 Can 1B LLM surpass 405B LLM? (Feb 2025): Table 3 (cached HF-mirror copy).

**Abstracts (export.arxiv.org API, 2026-12-15):**
- 2505.24864 ProRL (30 May 2025).
- 2512.16649 JustRL (18 Dec 2025).
- 2604.16830 CaOPD (18 Apr 2026).
- 2604.13016 Rethinking OPD (v2; v1 14 Apr 2026).
- 2601.18734, 2603.25562, 2606.30406, 2610.19439, 2608.07169, 2605.23857, 2602.15260, 2610.08448.

**Hugging Face (fetched 2026-12-15):**
- READMEs: `openbmb/MiniCPM5-2B` (created 2026-09-06), `Qwen/Qwen3.5-2B`, `Qwen/Qwen3.5-4B`.
- `/api/models/<id>/tree/main` tokenizer.json SHA-256 for Qwen3.5 {0.8B, 2B, 4B, 9B, 27B, 397B-A17B}, Qwen3.8-27B, MiniCPM5 {1B, 2B, 15B-A2.5B, 2B-SFT, 1B-SFT}, gpt-oss-20b and gemma-4-31B-it.

**Scripts (our derivations):** `intel/work-distillation/fc/scripts/arith.py` and `dsl_check.py` (reuses `../scripts/dsl.py`).

---

## Gap-fill (senior-researcher pass, 2026-12-15)

This section fills the seven **major** omissions in F.4. It is appended; nothing above was changed.

**Tags.**
- [AR] authors report.
- [AR vendor] a model vendor reports about its own model.
- [IR] independently reproduced.
- [OD] our derivation.
- [UV] unverified.

Nothing in this section is [IR] unless it says so.

**Access.**
- Full texts were read from arxiv.org/html. Abstracts came from export.arxiv.org. Model and dataset cards came from huggingface.co/api. The gpt-oss fine-tuning notebook came from raw.githubusercontent.com.
- Two hosts refused: datasets-server.huggingface.co and the HF dataset CDN. So **the content of the UltraData trajectories could not be inspected** [UV].
- Arithmetic is in `intel/work-distillation/gap/scripts/gap_arith.py` and `minicpm_gains.py`. Both were run with `nice -n 19 python3 -I`, and their outputs are quoted below.

### G.0 What changes (plain statement)

1. **Q4 loss is no longer a fixed cost.**
   - With QAD into the *exact* llama.cpp Q4_0 format, a 1.7B model closes 64% of its Q4_0 average loss.
   - The same run closes 91% of its structured-output loss (LFM3 Table 28) [AR].
   - On agent benchmarks at 4B, on-policy QAD recovers 59% of the GPTQ loss and closed-loop QAD (SteerDistill) recovers 90% [AR, single paper].
   - It costs about 18–72 GPU-h at 1–2B tokens [OD].
   - It becomes **ledger #3** and **the mandatory final training stage**.
2. **Verifier-reward RL moves up.**
   - The counter-evidence is real: ProRL, JustRL, and MiniCPM5's SFT → final gains. It also says *where* RL helps: where the base model is weak.
   - Our harness tasks are exactly where the base is weak.
   - "RL specialists from one SFT checkpoint, merged by OPD" becomes **ledger #2**.
   - The pessimism stays only for domains the vendor already RL'd, such as general competition math.
3. **The MiniCPM5-2B-SFT checkpoint is a real option.**
   - It is a pre-RL BF16 checkpoint, Apache-2.0, plain `LlamaForCausalLM`.
   - It becomes a **pilot arm**, not the default.
   - **UltraData SFT trajectories must not be trained on until their generator models are known** [UV]. The UltraData-RL prompts are usable, subject to CC-BY-SA rows.
4. **Teacher choice needs a gate.**
   - Same-pipeline, larger teachers add little to vendor-distilled students. Same-size RL'd teachers recover more than 80% of the gap (2604.13016) [AR].
   - The one-day teacher-gap pilot costs **18–91 GPU-h ($45–455)** for six student–teacher pairs [OD].
5. **Correction to F.4 on OPD cost.**
   - The Lightning paper does **not** show OPD is about 10× cheaper per token than our model. Per token, its standard-OPD figures imply an overhead of **4.4–12.1×** over our ideal FLOP model, against the 3–5× we assumed.
   - Its OPD runs are cheap because they are *short*: 150 steps and ≤157M tokens.
   - Tier S barely moves: 130–242 GPU-h vs 122–203.
   - Online OPD and RL inside Tiers M and L should be budgeted at up to 12×. Offline (Lightning) OPD stays within the existing 3–5×.
6. **Calibration gate.**
   - Privileged-context self-distillation pushes confidence towards 1.0 (CaOPD) [AR]. It can also cut out-of-distribution reasoning by up to 40% (2603.24472, abstract) [AR].
   - Decision tokens (act / abstain / clarify) must take **student-grounded targets** (K ≥ 8 verified rollouts).
   - The gate needs **≥456 abstain cases** to measure a 5% false-action rate to ±2 points [OD].
7. **The 20B answer gets stricter.**
   - With matched fine-tuning, the larger model usually wins. LoRA Land: fine-tuned 7B beat fine-tuned 2B on 29 of 31 tasks [AR].
   - The claim we can aim for:
     - **beats zero-shot or schema-prompted gpt-oss-20b in-harness**, and
     - **is non-inferior, within a stated margin, to a LoRA-tuned gpt-oss-20b**,
     - while using about 1/13 of the weight memory at Q4 (1.06 GB vs 13.74 GB) and decoding 1.8–2.4× faster.
   - gpt-oss-20b does not fit on 8 GB machines at all.
   - "Beats a LoRA-tuned 20B" is not expected and must not be claimed without data. G.10 has the full statement.

### G.1 QAT / QAD into the shipped Q4 format

**Evidence** (newest first):

| Source (date) | Setting | Result | Tag |
|---|---|---|---|
| **LFM3 report 2612.00514 v1 (30 Nov 2026), §12, Table 28** | **LFM3-1.7B.** Teacher = student init = BF16. Student simulates **llama.cpp Q4_0** for all linears (including attention gates), **Q6_K** tied embedding and **Q8_0** activations. STE; forward KL(T‖S) over the full vocabulary on the model's own SFT mixture; 20B tokens; LR 1e-5 → 1e-7. Eval: thinking on, T 0.6, 32K context, AMD MI325X. | Avg of GPQA-D / IFBench / IFStruct / MATH-500: <br>• BF16 81.8 (3.47 GB) <br>• Q8_0 81.4 <br>• Q5_K_M 80.9 <br>• Q4_K_M 79.2 (1.10 GB) <br>• **Q4_0 PTQ 77.9** <br>• **QAD-Q4_0 80.4 (1.05 GB)** <br><br>Closes **64%** of the Q4_0 gap (3.9 → 1.4). IFStruct (structured output) goes −6.6 → −0.6, **91% closed**. QAD-Q4_0 beats PTQ Q4_K_M at a smaller file size. Their VL-2B closes 83% [AR]. | AR |
| **SteerDistill 2611.13410 v1 (10 Nov 2026)** | **Qwen3.5-4B**, W4A16 asymmetric g64, 8×A100. Agent benchmarks: BFCL V4, τ²-Bench, WebShop, ALFWorld, Search-QA. | Avg: <br>• BF16 61.68 <br>• GPTQ 54.22 (−7.46) <br>• EfficientQAT 55.94 <br>• BitDistiller 56.68 <br>• **on-policy QAD 58.59** (59% of the GPTQ loss recovered) <br>• QeRL 59.24 <br>• **SteerDistill 60.95** (−0.73; 90% recovered) <br><br>Qwen3-8B: BF16 53.54, GPTQ 46.36, on-policy QAD 50.38, SteerDistill 53.18. <br>Cost: SteerDistill reaches its τ² level in 32 A100-h, vs ~40 for on-policy QAD and 96 for QeRL. | AR, single paper |
| **Flat Score, Amplified Failures 2607.27275 v1 (29 Jul 2026)** | τ²-bench; Qwen-3.6-27B / 35B-A3B, Qwen-3.5-27B / 9B, Gemma-4; AWQ INT4; 456 episodes per cell. | Aggregate score shows no significant change. But existing failure modes are **amplified up to 2.5×** (tool-name hallucination +17.6 points per task). Rank correlation ≥0.94; only 0.18% of failure events are new. Cutting the error budget to 2 re-exposes a 17-point gap. | AR |
| **2609.26708 v1 (22 Sep 2026)** | Sub-3-bit (2.79 / 1.88 effective bits); Qwen3 0.6 / 1.7 / 4B and Falcon3-1B. | Offline QAD leaves long-form reasoning damaged (exposure bias, loops). **OPD on the quantised forward path** (FP teacher + verifier reward) raises BF16 retention from 35% → 70% on MATH-500 and from 66% → 91% on HumanEval. | AR |
| **NVIDIA QAD for NVFP4, 2601.20088 v3 (3 Mar 2026)** | Models after SFT + RL + merging. | QAD (KL to the BF16 self) is stable where task-loss QAT is unstable. It is robust to data quality and coverage, with near-BF16 recovery. | AR |
| **MobileLLM-Pro 2511.06719 (10 Nov 2025)**, Tables 15–17 | INT4 QAT with self-KD from the FP checkpoint. | <br>• KD from the FP checkpoint +2.43 (61.04 vs 58.61). <br>• Learnable quantisation range +4.79. <br>• Regression: PTQ RTN 17 vs QAT 0.4. <br><br>Caveat: channel-wise RTN is harsher than llama.cpp block-32. | AR |
| **Gemma 3 2503.19786 §2.3 (Mar 2025)** | ~5,000 QAT steps with non-quantised probabilities as targets. | No quality numbers given. | AR |
| **BitDistiller 2402.10631 (Feb 2024)** | 3-bit g128; confidence-aware KL (mix of reverse and forward KL); teacher-generated data. | Recovers **64%** (HumanEval, WizardCoder-3B) and **73%** (GSM8K, MetaMath-3B) of AWQ's loss [OD from Table 2]. ~3 h on 1 A100 at 7B. | AR / OD |
| **LLM-QAT 2305.17888 (May 2023)** | Data-free: the model generates its own training data; logit distillation; W/A/KV at 4 bits. | Larger QAT models beat smaller FP16 models. | AR |

**Arithmetic** [OD, `gap_arith.py` §4]:

```
LFM3-1.7B Table 28: PTQ Q4_0 gap 3.9, QAD gap 1.4, closed 64%;  IFStruct PTQ -6.6, QAD -0.6, closed 91%
BitDistiller 3-bit: HumanEval AWQ gap 6.71 -> 2.44 (64% recovered); GSM8K 14.53 -> 3.90 (73%)
SteerDistill Qwen3.5-4B: GPTQ -7.46 | EfficientQAT 23% | BitDistiller 33% | on-policy QAD 59% | QeRL 67% | SteerDistill 90% of GPTQ loss recovered
QAD 2B (student 6ND + BF16 self-teacher 2ND), x1.5-3 for fake-quant + full-vocab KL:
  0.5B tok 9-18 GPU-h ($23-91) | 1B tok 18-36 GPU-h ($45-181) | 2B tok 36-72 GPU-h ($91-362)
```

**Design** [OD]:
1. **What to train.**
   - The *final* model (after SFT, RL and OPD) is the BF16 teacher.
   - A fake-quant copy simulates the exact shipped GGUF recipe: Q4_0 linears, Q6_K embedding/output and Q8_0 activations, as LFM3 does.
   - The objective is full-vocabulary forward KL, with STE and LR 1e-5 → 1e-7.
   - This is QAD, not task-loss QAT, because 2601.20088 found QAT unstable after RL and merging.
2. **Data and stopping.**
   - Start at 0.5–2B tokens of the model's own SFT and harness mix, and plot recovery against tokens.
   - LFM3 used 20B tokens. Go further only if the curve is still climbing.
3. **Agent tier.**
   - Run the last 50–150 steps as **on-policy** QAD inside the harness: the fake-quant student rolls out, and the BF16 self plus the Rust verifier score it, as in SteerDistill and 2609.26708.
   - Reason: multi-turn tool trajectories are where exposure bias compounds.
   - SteerDistill's code and exact recipe were not checked [UV].
4. **Evaluation must be per error channel, not aggregate** (2607.27275).
   - Log tool-name hallucination, schema violation, wrong-argument, premature-act and missed-abstain rates on the GGUF, with the error budget fixed at production values.
5. **Re-run after every SFT, RL or OPD release.** QAD is specific to the checkpoint.

**Caveats.**
- Only LFM3 measures the exact llama.cpp Q4_0 format, and its average covers only four benchmarks.
- SteerDistill uses GPTQ-style W4 g64, not llama.cpp blocks.
- No paper measures QAD for a 2B tool agent at Q4_0. **Expect +2 to +6 points on the shipped file relative to PTQ** [OD]. This is a planning estimate, bracketed by the LFM3 average loss of 3.9 and the SteerDistill tool-use loss of 7.46.

### G.2 RL counter-evidence: where RL helps a small model

| Source (date) | Finding | Tag |
|---|---|---|
| **ProRL 2505.24864 v1 (30 May 2025)** | <br>• The gain in reasoning boundary (pass@128) is **strongly negatively correlated with the base model's pass@128**. Where the base is strong (especially math), reasoning breadth shows "minimal or even negative gains", and pass@128 often falls while pass@1 rises. <br>• Where the base is weak, RL expands pass@k. This includes tasks the base fails at any k but RL reaches 100% (Reasoning Gym; out-of-distribution boxnet). <br>• Gains vs R1-Distill-1.5B: +15.7% math, +14.4% code, +25.9% STEM, +22.0% instruction following, +54.8% logic puzzles. <br>• ~16k H100-h. Its released 1.5B model is CC-BY-NC, so it is unusable for us. | AR |
| **JustRL 2512.16649 v1 (18 Dec 2025)** | <br>• Single stage, fixed hyper-parameters: R1-Distill-1.5B → **54.87%** average over 9 math benchmarks, vs ProRL-V2 53.08%, at half the compute. <br>• AIME24 28 → 58 over 4,380 steps. <br>• Setup: 32 A800 × ~15 days = 11,520 A800-h [OD]. <br>• OpenMath-Nemotron-1.5B → 64.32%. | AR |
| **MiniCPM5-2B card (created 2026-09-06)** | <br>• Recipe: 400B tokens of SFT → **16 RL expert teachers (5 agentic) branched from the 2B SFT checkpoint itself**, trained with critic-based JustRL II → OPD with full-vocabulary per-position reverse KL as the advantage, reusing each teacher's prompts. <br>• SFT → final gains: **+10.96** mean over 17 reasoning/general benchmarks and **+6.96** over 12 agentic ones. <br>• SFT scores are internal evaluation. | AR vendor |
| Reconciliation of the vendor chart [OD, `minicpm_gains.py`] | <br>• Reasoning: the 16 readable gains average 11.42 (median 11.0, range 1.59–22.68). The claimed 10.96 implies an HLE gain of 3.67, which matches the bar (~5.3 → 8.9). <br>• Agentic: the 11 readable gains average 7.63. The claimed 6.96 holds only if GDPval uses the Artificial-Analysis figure (+3.75, not the internal +8.27); then Terminal-Bench is +4.11, matching the bar. <br>• Largest gains: GPQA-D +21.6, LCB-Pro Easy +22.7, AIME25 +20.0, SWE-V +17.4, IFBench +15.7, BFCLv4 +11.2. | OD |
| Yue et al. 2504.13837 v5 (24 Nov 2025) | At large k the base model's pass@k overtakes the RLVR model's. | AR |
| Invisible Leash 2507.14843 v5 | Across the evaluated benchmark aggregates, lost support outweighs gained support at the stated sampling budgets, alongside pass@1 gains. | AR (abstract) |
| Reasoning Boundary Paradox 2510.02230 v1 (2 Oct 2025) | Negative interference between problems, and "winner-take-all" reinforcement of problems that are already likely. The fix is to focus on low-likelihood problems. | AR (abstract) |
| CoT-Pass@K 2506.14245 v2 (17 Jun 2025) | Counting only correct reasoning chains, RLVR *does* extend the boundary for math and code. | AR (abstract) |
| Diversity collapse as overtraining 2606.15455 v1 (13 Jun 2026) | With few rollouts, one success already saturates high-k pass@k for a problem. Most updates are therefore "overtraining", and restricting updates to zero-success problems helps. | AR (abstract) |
| Teacher-guided curriculum 2609.13997 v1 (12 Sep 2026) | Partial teacher traces that are withdrawn step by step unlock problems the model always fails. **128 unsolvable problems ≈ GRPO on 2,000** (~16× data efficiency), with a wider boundary at large k. | AR (abstract) |
| OPSD 2601.18734 v4, Table 2 | Qwen3-1.7B, competition math: **GRPO peak only +0.6** on the average (37.1 → 37.7; 500 steps, 8 × 16k rollouts). This is the pessimistic case: hard, already-trained domain, sparse reward. | AR |

**What this means for us** [OD]:
- The literature agrees on one thing. RLVR mostly sharpens what the base can already do with some probability. It expands the boundary where the base is weak but not hopeless, and teacher guidance or a curriculum can make it so.
- Our harness tasks are new to every vendor model: our tool names, schemas, abstain rules and Rust checkers. So the base's pass@k there is low. That is the regime where ProRL and 2609.13997 see boundary expansion.
- The rewards are **exact** (Rust checkers). Horizons are **short** (non-thinking, ≤1k tokens). Both remove the cost and variance that make long-CoT RL expensive.

**Recipe**, following MiniCPM5 and 2604.13016 [OD]:
1. Harness SFT.
2. Per-domain RL specialists from that SFT checkpoint. Candidate domains: finance-engine calls, database queries, document edits, calendar and reminders, and abstain/clarify.
   - Rewards: checker pass, plus abstain-correctness. A false action is penalised more heavily than an unnecessary abstain.
   - Curriculum: zero-success items, using teacher-prefix guidance from 2609.13997.
3. Multi-teacher OPD merge back into one student.

**Cost** (`gap_arith.py` §10):
- One specialist at 64 prompts × 8 samples × 1k tokens × 300 steps is 154M tokens. Ideal 4.6 GPU-h; ×4.4–12.1 gives **20–56 GPU-h per specialist**.
- Four specialists: **82–224 GPU-h ($204–1,122)**.
- Compare JustRL's 11,520 A800-h for long-CoT math. The difference is entirely the horizon and the domain.

**Expected gain:** in-harness +5 to +12 points over harness SFT [OD]. The vendor's +7 to +11 general gains are an upper reference, not a prediction: they mix RL and OPD, use internal SFT evaluation, and are not reproduced.

### G.3 MiniCPM5-2B-SFT and the UltraData datasets

| Asset | Facts (HF API / card, fetched 2026-12-15) | Use for us | Tag |
|---|---|---|---|
| `openbmb/MiniCPM5-2B-SFT` | Created 2026-08-27, modified 2026-11-09; Apache-2.0; 7,991 downloads. "BF16 SFT-only checkpoint (before RL / OPD)". `LlamaForCausalLM`, no custom code, so llama.cpp-compatible in principle [UV: not converted here]. Cookbooks for TRL+PEFT, LLaMA-Factory, ms-swift and unsloth. A 1B-SFT sibling exists. | **Pilot arm B** (G.4): harness SFT → our RL specialists → our OPD merge. Same model family and lineage as the final MiniCPM5-2B, whose tokenizer matches the 15B-A2.5B teacher (§5.4). The SFT checkpoint's own tokenizer hash was not compared in this pass [UV]; check it before logit KD. | AR vendor |
| SFT vs final scores (vendor chart) | Examples, SFT → final: <br>• BFCLv4 55.4 → 66.59 <br>• τ3-Banking-AA 12.58 → 20.8 <br>• IFBench 50.67 → 66.33 <br>• AIME25 66.46 → 86.46 <br>• GPQA-D 48.59 → 70.2 | Starting from SFT **gives up** the vendor's RL gains on general benchmarks unless we replay them. Budget a general-retention check. | AR vendor |
| `UltraData-SFT-Agent-2609` | Created 2026-08-31; Apache-2.0; not gated. **483,661 trajectories**: General-Agent 311,006; Tool-Use 82,760 (includes financial workflows and database operations); Code-Agent 69,895; Search-Agent 20,000. Cross-harness sampling, turn-level mask, failures retained. Fields: uuid / messages / tools / source / domain. The card says it aggregates "model-generated trajectories; users must also comply with each upstream license. Apache 2.0 does not override those terms." **Teacher models are not named.** | **Do not train on it** until the generating models are known and their licences allow training other models; that is our rule. Use it as a format reference and a source of eval ideas. | AR vendor; content [UV] (fetch refused) |
| `UltraData-RL-2609` | Apache-2.0 wrapper. **85,995 rows**: <br>• Math 32,412 (DAPO, DeepScaler, DeepMath) <br>• Code 23,665 (OpenCodeReasoning 1/2, HardTests) <br>• Long-context 18,046 (HotpotQA, Qasper, MuSiQue + in-house) <br>• Knowledge 11,872 (OpenScienceReasoning-2) <br>Upstream MIT / CC-BY 4.0 / CC-BY-SA 4.0 licences still apply. Difficulty is calibrated to the vendor's RL init, with pass-rate-1 items removed. Example: AIME25 61 → 81 in ~300 JustRL II steps. | **Usable as general-skill RL replay prompts** to protect general reasoning during our RL. Use prompts and verifiable answers only. Record the CC-BY-SA rows separately (share-alike on the derived dataset; the effect on model weights is a legal question [UV]). Some sources contain model-written solutions; we need only the problem and answer. | AR vendor |
| `UltraData-SFT-2605` | Gated (auto); 10B–100B rows; think / no_think splits; "used for MiniCPM5-1B-SFT". Card unreadable (401). | Unknown provenance. Not usable until the card is readable and the teachers are known. | [UV] |

**Verdict** [OD]:
- MiniCPM5-2B-SFT is the only public 2B whose vendor published the exact "same-size RL specialists → OPD" recipe that 2604.13016 validates. That makes it a strong **pilot arm**.
- It is not the default. Its SFT scores are 10–20 points below the final model on general benchmarks, and recovering them needs the vendor's RL budget, which we do not have.
- Decide on the pilot, using harness score **and** general retention: MMLU-Pro, IFEval and BFCL, on the Q4 GGUF.

### G.4 Diminishing returns on vendor-distilled students, and the one-day pilot

**2604.13016 v2** (15 Apr 2026, Tsinghua; code github.com/thunlp/OPD) [AR]:

| Finding | Numbers / setting |
|---|---|
| OPD needs (i) compatible thinking patterns and (ii) a teacher with "genuinely new capabilities beyond what the student has seen". | Pairs: R1-Distill-1.5B ← R1-Distill-7B vs ← Skywork-OR1-Math-7B; Qwen3-1.7B non-thinking ← Qwen3-4B non-thinking vs ← Qwen3-4B-Non-Thinking-RL-Math. Same-pipeline teachers give limited gains; RL'd teachers from the same base give much larger ones. Numbers are in Figure 4 only. |
| A same-size RL'd teacher works; a bigger same-pipeline teacher may not. | R1-Distill-1.5B ← JustRL-1.5B recovers **>80% of the gap**. R1-Distill-7B as teacher fails to improve it. |
| Reverse distillation erases RL gains. | JustRL-1.5B ← R1-Distill-1.5B falls back to pre-RL level. ← R1-Distill-7B gives a "nearly indistinguishable" regression. |
| The token-overlap ratio predicts success at step 0. | Successful runs: top-k overlap 72% → >91%, with the shared top-k holding 97–99% of the probability mass. Failing runs stagnate from the start. |
| Fixes. | Off-policy cold start (200K teacher responses for SFT, then OPD). Teacher-aligned prompt templates, mixed with out-of-distribution prompts to avoid entropy collapse. |
| Horizon. | Response-length sweet spot 3K–7K tokens; 10K–15K collapses. Teacher reward degrades with prefix depth, so it "may not extend cleanly to … agentic multi-turn". |
| Sampled-token vs top-k. | Sampled-token OPD ≈ top-k for k ≥ 4; top-1 is unstable. Eval: avg@16, T 0.7, 31,744 tokens. |

**Pilot protocol** [OD]. One day, before any SFT or OPD spend:
1. **Arms.**
   - Students: Qwen3.5-2B (final), MiniCPM5-2B (final), MiniCPM5-2B-SFT.
   - Teachers: the same-family large model (Qwen3.5-9B / 27B; MiniCPM5-15B-A2.5B) and, where one exists, a same-size RL'd model.
   - Pick six pairs.
2. **Step-0 probe per pair.**
   - 512 harness prompts × 4 student rollouts, each scored by the teacher.
   - Record:
     - top-16 overlap ratio;
     - mean per-token reverse KL;
     - entropy gap;
     - **teacher-minus-student harness score** (the teacher must beat the student by ≥5 points on the same 512 tasks, or it has nothing to teach);
     - student pass@8.
3. **50-step OPD per pair** (64 × 4 × 1k tokens). 2604.13010 and 2604.13016 both see most of the gain in the first ~50 steps.
   - Record the **gap-recovery rate** = (student₅₀ − student₀) / (teacher − student₀) on held-out harness tasks.
4. **Decision rule.**
   - Proceed with a pair if overlap rises over the 50 steps **and** gap recovery is ≥0.3 **and** general retention falls by ≤1 point.
   - If no pair passes, drop OPD from a larger teacher. Go to RL specialists → self-OPD merge (G.2), which is the configuration 2604.13016 found to work.

**Cost** (`gap_arith.py` §3; the 27B teacher is the most expensive case):

```
factor  3: probe 0.42 + 50 steps 2.61 GPU-h per pair -> 18.2 GPU-h for 6 pairs = $45-$91
factor  5: probe 0.70 + 50 steps 4.36 GPU-h per pair -> 30.3 GPU-h for 6 pairs = $76-$152
factor 15: probe 2.09 + 50 steps 13.07 GPU-h per pair -> 91.0 GPU-h for 6 pairs = $227-$455
```

### G.5 OPD cost: the second calibration point

**Lightning OPD 2604.13010 v3** (26 Sep 2026), Tables 2 and 6 [AR]:
- **Settings:** 150 steps, global batch 256, 1 sample per prompt, max response 4,096 tokens, LR 2e-6, slime framework.
- **Standard (online) OPD:** **72 GPU-h** (4B ← 8B) and **120 GPU-h** (8B ← 32B).
- **Lightning:** **20** and **30** GPU-h.
  - 4B breakdown: rollouts 10 + teacher log-probs 2 + training 8.
  - 8B breakdown: 10 + 4 + 16.
- **Excluded:** the SFT stage (8B: 3,000 steps × 128 × 16,384 tokens).
- **Limitation:** multi-turn tool use is untested. A new teacher means regenerating the SFT data (teacher consistency).

**Recalibration** [OD, `gap_arith.py` §1–2, using the same `opd()` model as `scripts/gpuh.py`; the average response length is not reported, so three lengths are shown]:

```
8B<-32B avg len 2048: tokens  78.6M ideal 13.6 GPU-h | std OPD 120 -> x 8.8 ; Lightning 30 -> x2.20
8B<-32B avg len 3072: tokens 118.0M ideal 20.4 GPU-h | std OPD 120 -> x 5.9 ; Lightning 30 -> x1.47
8B<-32B avg len 4096: tokens 157.3M ideal 27.3 GPU-h | std OPD 120 -> x 4.4 ; Lightning 30 -> x1.10
4B<-8B  avg len 2048: tokens  78.6M ideal  5.9 GPU-h | std OPD  72 -> x12.1 ; Lightning 20 -> x3.37
4B<-8B  avg len 3072: tokens 118.0M ideal  8.9 GPU-h | std OPD  72 -> x 8.1 ; Lightning 20 -> x2.25
4B<-8B  avg len 4096: tokens 157.3M ideal 11.9 GPU-h | std OPD  72 -> x 6.1 ; Lightning 20 -> x1.69
standard-OPD overhead factor: 4.4-12.1x (Qwen3 point: 1800/426 = 4.2x)
Tier S: trace 30.3 + SFT 5.4 + OPD 5.2 = 40.9 ideal; OPD is 13% of S -> 130-242 GPU-h (file: 122-203)
```

**Conclusions** [OD]:
1. F.4 said the second point "implies OPD can be ~10× cheaper than the file's tiers". **Corrected:**
   - That comparison set Lightning's 120 GPU-h *for 79–157M tokens* against the file's 426 GPU-h ideal for Qwen3's long-CoT workload of *~2.5B tokens*.
   - Per token, standard OPD costs **more** than our model assumed: 4.4–12.1× overhead, not 3–5×.
   - Offline (Lightning) OPD costs 1.1–3.4×, within or below the 3–5× assumption.
2. **Tier S** is barely affected (130–242 GPU-h), because its OPD share is 13%.
3. **Tiers M and L.**
   - For every 100 ideal GPU-h of *online* OPD or RL, budget 440–1,210 real GPU-h, not 300–500.
   - Use Lightning OPD wherever the teacher is fixed. That keeps the existing tier totals valid.
   - Keep online OPD only for the final on-policy QAD/OPD steps and for RL.
4. The binding constraint for OPD is **horizon, not price.** Lightning's gains saturate by about 150 steps at ≤4k tokens. Our non-thinking harness tasks (≤1k tokens) sit inside that regime.

### G.6 CaOPD vs OPSD: privileged context, calibration and the abstain gate

**CaOPD 2604.16830 v1 (18 Apr 2026)** [AR]:
- **Setup.** Qwen3-8B and Olmo-3-7B-Instruct, on Science Q&A and **Tool Use (ToolAlpaca)**. Scaling runs cover Qwen3 0.6B–32B (Figure 4). Confidence is verbalised ("Confidence: [value]" suffix).
- **Claim.** On-policy self-distillation (SDFT, SDPO) "systematically traps models in severe overconfidence".
- **Mechanism.** The teacher's privileged context (demonstrations, feedback, ground truth) makes teacher-conditioned success an invalid target for confidence at deployment. Propositions 1–3 cover non-identifiability, entropy collapse and selection-induced optimism.
- **Qwen3-8B, Tool Use** (Table 1):
  - mean confidence: base 0.971, SDFT **0.996**, SDPO 0.973;
  - overconfidence gap (confidence minus accuracy): base +32.4, SDFT +32.0, SDPO +31.1 points;
  - **CaOPD −0.7 / −5.7** (SDFT / SDPO backbones).
- **Qwen3-8B, Tool Use** (Tables 2–3):

  | Method | Accuracy | ECE | SPR (confidence ranks correct above wrong) |
  |---|---|---|---|
  | SDFT | 67.6 | 0.321 | **0.085** |
  | SDFT + CaOPD | **70.6** | **0.228** | 0.555 |
  | SDPO | 66.2 | 0.298 | 0.504 |
  | SDPO + CaOPD | **70.9** | **0.133** | 0.573 |

- **Calibration via RL reward shaping costs capability.** On Science Q&A, RLCR 65.8 and CAR 61.6 vs GRPO 74.5 (−8.7 for RLCR).
- **Method.**
  - Estimate µ̂(x) = the student's own success rate from K rollouts checked by the task verifier.
  - Replace the confidence segment, in both the student completion and the teacher context, with µ̂.
  - Keep the reverse KL unchanged on reasoning tokens.
  - **K ≥ 8** is the sweet spot; smaller K leaves over-confidence. Step time ≈ SDPO.
- **Robustness.**
  - Out of distribution (Tool Use → Chemistry): ECE 0.599 (SDFT) vs 0.358.
  - Continual training: ECE 0.513 vs 0.126.
- **Limits.**
  - Two 7–8B backbones and two domains in the main tables.
  - Verbalised confidence only.
  - Only self-distillation is tested, not OPD from a separate larger teacher.
  - Not reproduced.

**OPSD 2601.18734 v4 (20 Nov 2026)** [AR]:
- **Method.** One model is both teacher (conditioned on the verified solution) and student (question only). Per-token divergence on student rollouts; **forward KL**. The teacher is fixed to the initial policy; LoRA; thinking-off student, thinking-on teacher; 1 rollout of 1,024 tokens per problem; ≤100 steps; OpenThoughts math, 30K problems.
- **Qwen3-1.7B** (Avg@12, T 1.0, 38k max; average of AIME24 / AIME25 / HMMT25):
  - base 37.1;
  - **OPSD 42.5 at step 100, 43.4 at its peak**;
  - GRPO peak 37.7;
  - SFT 35.8.
- **4B / 8B:** OPSD peak +2.4 / +3.0 over base.
- **Divergence ablation** (AIME25 at 1.7B, step 100): forward KL 41.1, reverse KL **35.0**, JSD 39.0.
- **Limits.**
  - "Peak" is chosen across checkpoints, which is a selection bias.
  - Each benchmark has 30 problems. The 90-problem average has a problem-sampling SE of ~5.2 points at p = 0.4 [OD, `gap_arith.py` §8], so +5.4 is only about one SE.
  - Math only; ≤8B.

**Why self-distillation (sometimes) degrades reasoning, 2603.24472** (25 Mar 2026, abstract) [AR]:
- Conditioning the teacher on rich information suppresses "epistemic verbalisation", i.e. the model voicing its own uncertainty.
- This speeds in-domain optimisation but hurts out-of-distribution performance: drops of **up to 40%** across Qwen3-1.7B / 8B, R1-Distill-7B and Olmo3-7B.

**Is there a real tension?** Yes. All three papers agree on the mechanism:
- A teacher that sees the answer produces sharper, more certain distributions than the student can justify at deployment.
- OPSD measures the accuracy gain (math, short runs).
- CaOPD and 2603.24472 measure the cost: over-confidence, lost uncertainty expression, and weaker out-of-distribution reasoning.

For the app, the cost lands on exactly the behaviour we must protect: **not acting when unsure**. A teacher that sees the reference engine call never abstains. Copying its distribution at the decision token teaches the student never to abstain.

Applying CaOPD's argument to standard OPD from a *larger* teacher (teacher success ≠ student success) is **our extrapolation**; CaOPD tests only self-distillation [OD].

**Resolution adopted** [OD]:
1. **Decision tokens are target-replaced.** For every training prompt, the first act / abstain / clarify token takes a **student-grounded target**:
   - roll out K = 8 student samples;
   - µ̂ = Rust-checker pass rate;
   - target = act if µ̂ ≥ τ, else abstain or clarify;
   - τ is set from the cost ratio of a false action to an unnecessary abstain. Example: with a false action costing 4× an abstain, act only if µ̂ ≥ 0.8.
   - This applies to OPSD, OPD from a larger teacher, MOPD and on-policy QAD alike. The CaOPD rollouts are the same ones RL already draws, so the extra cost is one checker pass.
2. **Reasoning and argument tokens** keep the teacher's distribution, which is what OPSD and OPD are good at.
3. **Privileged context is hint-level, not answer-level** (tool name or schema hint, not the full reference call). This follows 2603.24472's finding that richer context suppresses uncertainty. Coverage stays broad.
4. **OPSD stays low in the ledger (#11).** Use it only with steps 1–3, and use forward KL as OPSD's own ablation favours.

**Calibration gate** [OD: our design; the thresholds are proposals to tune on the pilot]. It runs on the Q4 GGUF after every stage that changes weights.

| Metric | Definition | Gate |
|---|---|---|
| False-action rate (FAR) | acted on an abstain-required item | Upper 95% bound ≤ 8%, and no paired (McNemar) increase > 2 points vs the previous stage |
| Unnecessary-abstain rate | abstained on an answerable item | ≤ 10%; no increase > 3 points |
| ECE / Brier of p(act) | logit probability of the act token vs Rust-checked success; 15 equal-mass bins | ECE ≤ 0.10; no increase > 0.03 |
| AURC | area under the risk-coverage curve, ranking items by p(act) | no regression beyond the bootstrap CI |
| Per-channel error rates | tool-name hallucination, schema violation, wrong argument, premature act | no channel up > 1.5× (2607.27275 saw up to 2.5× under quantisation) |

**Sample size** [OD, `gap_arith.py` §7, §11]:
- ±2 points on a 5% FAR needs **n = 456 abstain cases**.
- At 150 / 250 cases the 95% CI is ±3.5 / ±2.7 points.
- §10.4's plan of 500–1,000 tasks with 20% abstain cases (100–200) is **too small for this gate**. Build a separate abstain suite of ≥456 items.

### G.7 A fair 20B baseline

**Facts** (2508.10925 v1, 8 Aug 2025, Table 1) [AR]:
- gpt-oss-20b has 20.91B total parameters and **3.61B active** (top-4 of 32 experts).
- The checkpoint is **12.8 GiB**, with MoE weights in MXFP4 (4.25 bits).
- It is post-trained with that quantisation and "runs on systems with as little as 16 GB memory".
- Licence: Apache-2.0. Chat format: harmony.
- τ-Bench Retail at low / medium / high effort: 35.0 / 47.3 / 54.8. Airline: 32.0 / 42.6 / 38.0.

**Deployability** [OD, `gap_arith.py` §5]:

```
MLP total 19.11B; active MLP 2.39B; attn 0.64 + MLP 2.39 + unembed 0.58 = 3.61B (matches the card)
checkpoint 13.74 GB -> 2.26 GB left on a 16 GB laptop; does not fit 8 GB; on 6 GB VRAM needs expert offload to CPU RAM
bytes per decoded token: 1.96-2.57 GB (attn/unembed at 4.5-8.5 bit) vs 1.06 GB for a 2B Q4_0 -> 1.8-2.4x slower decode
prefill compute 1.9x the 2B
```

So gpt-oss-20b is a **quality reference, not a deployment alternative**, on the default hardware.

**Fine-tuning cost.** The OpenAI cookbook notebook "Fine-tuning a Multilingual Reasoner" was fetched on 2026-12-15 [AR].
- Setup:
  - MXFP4 weights dequantised to BF16;
  - LoRA r = 8, α = 16, all-linear, plus expert `gate_up_proj` / `down_proj` in layers 7, 15 and 23;
  - LR 2e-4, effective batch 16, max length 2,048, 1 epoch;
  - 1,000 rows (8.9 MB of text, per the HF API).
- It ran "about 18 minutes" on **one H100**.
- [OD]: that is 0.15–0.30 H100-h per 1M tokens. A 20–100M-token harness SFT set would cost **3–30 H100-h ($8–150) per seed**, so there is no budget reason to skip this baseline.
- LoRA on expert parameters, and serving the adapter in llama.cpp with an MXFP4 base, were not tested here [UV]. If needed, merge and re-quantise, and report the PTQ loss separately.

**Evidence on fine-tuned small vs fine-tuned large:**

| Source | Finding | Tag |
|---|---|---|
| LoRA Land 2405.00732 v1 (29 Apr 2024), Table 5 and §5.2 | 310 LoRA models (10 bases × 31 tasks), 4-bit LoRA. **"Fine-tuned 7B models are almost always better than fine-tuned 2B models (29/31 tasks)."** <br>• Best fine-tuned 7B average 0.742 (Zephyr) vs Phi-2 0.677 (−0.065). <br>• All fine-tuned 7B except Gemma-7B beat GPT-4 (0.661). <br>• Fine-tuning closes most of the zero-shot gap: Phi-2 0.274 → 0.677. | AR |
| TinyAgent 2409.00608 (Sep 2024) | A fine-tuned 1.1B / 7B with tool retrieval matches or beats GPT-4-Turbo on its in-domain function calling. The comparison is against a **non-fine-tuned** large model. | AR |
| Octopus v2 2404.01744 (Apr 2024) | A 2B function-calling model beats GPT-4 in accuracy and latency on its own tool set. Again **no fine-tuned large baseline**. | AR |
| TinyLLM 2511.22138 (Nov 2025) | On BFCL, 1–3B models clearly beat <1B. Best hybrid-optimised: 65.74% overall, 55.62% multi-turn. | AR |

So the published "small beats big" results compare a fine-tuned small model with a *zero-shot* big one. With matched fine-tuning, the larger model usually wins [AR, LoRA Land]. That is why F.4 rated this omission major.

**Evaluation arms.** Same held-out harness tasks, same grammar and tool schemas, same Rust checkers, same error budget, same latency cap per turn. Each model is measured at its shipped quantisation.

| Arm | Model | Purpose |
|---|---|---|
| A0 | gpt-oss-20b zero-shot (harmony, tools in the developer message; low and medium effort) | "General 20B" bar |
| A1 | gpt-oss-20b + full schemas + 4–8 retrieved in-context examples from the training split | Free, prompt-only improvement |
| A2 | gpt-oss-20b LoRA-SFT on **exactly** our harness SFT trajectories (same tokens, 1 epoch, 3 seeds) | **The fair baseline** |
| A3 | Same-family teacher (e.g. Qwen3.5-27B) zero-shot and A1-style | Teacher ceiling / sanity check |
| B0–B3 | Our 2B: base → harness SFT → RL + OPD → QAD at Q4_0 | Contribution of each stage |

**Statistics** [OD, `gap_arith.py` §7]:
- Paired per item (McNemar for pass/fail; bootstrap CIs for the means). At p ≈ 0.7, n = 1,000 gives SE 1.4 points and an unpaired minimum detectable difference of ~5.7 points. Pairing tightens this.
- Report:
  - task success;
  - FAR and unnecessary-abstain rate;
  - ECE;
  - tokens per answer;
  - p50 / p95 latency on the 4-core reference;
  - peak RAM.

**Claims each outcome permits:**
- B3 > A0 / A1 with the CI excluding 0 → "beats a general 20B used through our harness".
- B3 within δ = 3 points of A2 (non-inferiority, one-sided 95%) → "matches a 20B fine-tuned on the same data, at ~1/13 the weight memory and 1.8–2.4× faster decode".
- B3 > A2 → report it, but expect it to be rare.

### G.8 Revised ranked technique ledger (supersedes F.5)

Expected gains are planning estimates [OD] for a 1–2B student. They are in-harness and measured on the **shipped Q4 GGUF** unless stated.

| Rank | Technique | Expected gain | Evidence | Cost | Change vs F.5 |
|---|---|---|---|---|---|
| 1 | Harness-verified trajectory SFT: licence-clean same-family teacher, exact Rust checkers, ≥456-item abstain suite, general-data blend | +15 to +35 over base | moderate (2505.17612; vendor BFCL) | low | unchanged |
| 2 | **RL specialists on harness checkers from the SFT checkpoint, merged by multi-teacher OPD.** Abstain-aware reward; zero-success curriculum with teacher prefixes. | +5 to +12 over SFT | moderate (MiniCPM5 recipe [AR vendor]; 2604.13016 >80% gap recovery from a same-size RL'd teacher; ProRL weak-base expansion; 2609.13997) | 82–224 GPU-h for 4 specialists (G.2) | **raised from #4** |
| 3 | **QAD into the exact shipped format** (Q4_0 / Q6_K / Q8_0), KL to the BF16 self; on-policy for the last agent steps | recovers ~60–90% of the PTQ loss, i.e. +2 to +6 on the shipped file | moderate (LFM3 T28; SteerDistill; 2601.20088; 2609.26708) | 18–72 GPU-h at 1–2B tokens | **raised from #5, now quantified, and mandatory** |
| 4 | Student-grounded decision targets (CaOPD-style, K = 8) plus the calibration gate (G.6) | over-confidence cut sharply; accuracy unchanged to +4.7 (CaOPD Tool Use) | weak–moderate (2604.16830; 2603.24472) | ~0 extra (reuses rollouts) | raised from #8; **mandatory for every weight-changing stage** |
| 5 | Same-tokenizer OPD from a larger same-family teacher, non-thinking, after SFT; **only if the G.4 pilot passes** | +0 to +8 over SFT; ≈0 if the teacher has nothing new | strong for base students; weak for post-trained ones (2604.13016) | low | demoted from #2; now conditional |
| 6 | Lightning (offline) OPD as the *implementation* of #2 and #5 when the teacher is fixed | ≈ online quality | moderate (2604.13010) | 1.1–3.4× ideal vs 4.4–12.1× for online | merged into #2 / #5 as "how" |
| 7 | Non-thinking / short-CoT targets with Mix-Long (~1:4) | 3B: +2.5 over short-only | moderate (2502.12143 T3) | none | unchanged |
| 8 | Step-wise OPD (SOD) for tool trajectories | +18.5 to +20.9% relative over vanilla OPD | moderate, single paper (2605.07725) | low | unchanged |
| 9 | Teacher 3–7× the student, same family; Mix-Large hard-case mixing | avoids −0.8 to −3.5 at 0.5–1.5B | moderate | saves compute | unchanged |
| 10 | Start from a pre-RL checkpoint (MiniCPM5-2B-SFT) | unknown: trades vendor general RL gains for a clean RL slate | weak (one vendor) | pilot only | **added as a pilot arm** |
| 11 | OPSD with privileged info: forward KL, hint-level context, with #4 | math +5.4 at 1.7B (≈1 SE) | weak–moderate; calibration and out-of-distribution risk (2604.16830, 2603.24472) | very low | unchanged rank; conditions added |
| 12 | Rollout-preference DPO between SFT and RL | +6.7 AIME24 at 3.8B | weak | low | unchanged |
| 13 | General-skill RL replay from UltraData-RL prompts (licence-tracked) | protects general benchmarks during #2 | weak (vendor) | low | **added** |
| 14 | Self-consistency k = 3 at test time | small; 3× decode | moderate | runtime only | unchanged |
| 15 | Cross-tokenizer OPD | only for an off-family teacher | weak–moderate | medium | unchanged |
| 16 | Teacher-assistant chains (TAKD / TAID) | untested at 2B | – | medium | unchanged |
| 17 | Logit-KD mid-training | unknown for a vendor-distilled 2B | none for our case | high | unchanged (skip for v1) |
| 18 | Training-free teacher memory (AMD) | +3.4 to +27.2 at 4–8B | weak–moderate | prefill cost on CPU | unchanged |
| 19 | Training on UltraData-SFT(-Agent) trajectories | – | provenance unknown | – | **avoid until provenance is known** |
| 20 | Tiny-data LIMO / s1 SFT; best-of-N with a PRM | negative / prohibitive on device | moderate | – | avoid (unchanged) |

### G.9 Revised sequence, with costs

| Step | What | Cost [OD] | Gate to pass |
|---|---|---|---|
| 0 | Harness eval: ≥1,000 tasks plus a separate ≥456-item abstain suite; per-error-channel logging; the 4-core reference machine | engineering only | – |
| 1 | Baselines: A0, A1 and A3 for gpt-oss-20b and the teacher; B0 for the student bases (all at shipped quantisation) | inference only | – |
| 2 | One-day teacher-gap pilot (G.4): 6 pairs, step-0 probe + 50 OPD steps | 18–91 GPU-h ($45–455) | overlap rises, gap recovery ≥0.3, retention −1 at worst |
| 3 | Harness SFT (best student from step 2; MiniCPM5-2B-SFT as arm B) | Tier S share | calibration gate (G.6) |
| 4 | RL specialists per tool domain from the SFT checkpoint | 82–224 GPU-h | gate + per-channel errors |
| 5 | MOPD / Lightning merge (decision tokens target-replaced) | 1.4–30 GPU-h [OD, `gap_arith.py` §12: 2B ← 2B specialists, 38–77M tokens, 1.1–12.1× overhead] | gate; general retention |
| 6 | QAD into Q4_0 / Q6_K / Q8_0, on-policy for the last agent steps | 18–72 GPU-h | per-channel Q4 errors ≤1.5× BF16; calibration gate |
| 7 | A2: LoRA-tuned gpt-oss-20b on the step-3 data, 3 seeds | 9–90 H100-h | – |
| 8 | Final comparison B3 vs A0 / A1 / A2 (G.7) | inference only | claims as in G.7 |

**Total for steps 2–7:** [OD, `gap_arith.py` §12]
- 144–534 GPU-h, i.e. $361–2,670 at $2.50–5.00/GPU-h.
- Breakdown: pilot 18–91 + SFT 16–27 + RL 82–224 + merge 1.4–30 + QAD 18–72 + A2 9–90.
- This excludes Tier S trace generation (30 ideal GPU-h for 0.3B tokens on 27B, i.e. 91–152 real).
- It sits between Tiers S and M.

### G.10 Changes to the conclusions and to the "beat 20B" answer

**Conclusions (§0 and F.5).**
- Three items are promoted and made mandatory: RL specialists + OPD merge (#2), QAD into the shipped format (#3), and student-grounded decision targets with a calibration gate (#4).
- Plain OPD from a larger teacher is demoted to "only if the pilot passes".
- The Lightning cost point does not make OPD cheaper per token. Budget online OPD and RL at 4.4–12.1× ideal. Tier S is unchanged in substance (130–242 GPU-h).

**The "beat 20B" answer (§13(b)).** Areas 1 and 2 are unchanged: broad knowledge, no; competition math on our hardware, no. Area 3 is re-scoped:

> **Old:** "2B specialist ≥ general 20B on in-app task success."
>
> **New:**
> - (a) A 2B specialist **beats zero-shot and schema-prompted gpt-oss-20b** on in-app task success through the same harness. This is **plausible and is the target**.
> - (b) It is **non-inferior within 3 points to a gpt-oss-20b LoRA-tuned on the same trajectories**. This is **possible, not expected**: LoRA Land's 29/31 says matched fine-tuning favours the larger model.
> - (c) Both hold at ~1/13 the weight memory, 1.8–2.4× faster decode, and on 8 GB machines where the 20B cannot run.
> - "Beats a fine-tuned 20B" and "smarter than a 20B" remain unsupported and must not be claimed.

QAD makes (a) and (b) more likely *on the shipped file*. Without QAD, the Q4 loss (LFM3: −3.9 average, −6.6 on structured output) would land on the 2B's most important skill.

### G.11 Still open or unverified

- **UltraData provenance.** The trajectory content and the generator models could not be inspected (fetch refused) [UV]. The only safe reading is "do not train on it" until the vendor names the generators.
- **Gaps between the literature and our setting:**
  - no paper measures Q4_0 QAD on a 2B tool agent;
  - CaOPD has not been tested with a separate larger teacher;
  - Lightning OPD is untested on multi-turn tools;
  - the response length behind Lightning's 120 GPU-h is unreported, so the 4.4–12.1× overhead factor is a range, not a point.
- **Vendor-only numbers:** MiniCPM5 SFT → final gains; Artificial-Analysis vs internal GDPval.
- **Not fetched:** the SteerDistill code; Tadimeti & Maltsev 2026 (QAD workshop paper cited by LFM3; openreview Lc5ByfbARS); QATFactory 2609.39223; 2607.04244 (Qwen3.5-4B drafter quantisation).
- **Untested tooling:** llama.cpp support for LoRA adapters on gpt-oss MoE experts [UV].

### G.12 Sources for this section (fetched 2026-12-15)

**Full text (arxiv.org/html):**
- 2612.00514 LFM3 Technical Report (v1, 30 Nov 2026): §12, Table 28.
- 2611.13410 SteerDistill (v1, 10 Nov 2026): main tables and cost comparison.
- 2609.26708 Train Where the Quantized Model Goes (v1, 22 Sep 2026).
- 2607.27275 Flat Score, Amplified Failures (v1, 29 Jul 2026).
- 2601.20088 QAD for NVFP4 (v3, 3 Mar 2026).
- 2511.06719 MobileLLM-Pro (v1, 10 Nov 2025): Tables 15–17.
- 2503.19786 Gemma 3 (v1, 25 Mar 2025): §2.3.
- 2407.11062 EfficientQAT (v3, 19 May 2025).
- 2402.10631 BitDistiller (v1, 16 Feb 2024): Table 2.
- 2305.17888 LLM-QAT (v1, 29 May 2023).
- 2505.24864 ProRL (v1, 30 May 2025).
- 2512.16649 JustRL (v1, 18 Dec 2025).
- 2504.13837 Yue et al., RLVR boundary (v5, 24 Nov 2025).
- 2604.13016 Rethinking OPD (v2, 15 Apr 2026).
- 2604.16830 CaOPD (v1, 18 Apr 2026): Tables 1–3, §5.4–5.5, App. B.
- 2601.18734 OPSD (v4, 20 Nov 2026): Tables 2, 3; App. A.
- 2508.10925 gpt-oss model card (v1, 8 Aug 2025): Table 1, §2.1.
- 2405.00732 LoRA Land (v1, 29 Apr 2024): Table 5, §5.2.
- 2602.09003 Tiered Data Management (v1, 9 Feb 2026). Checked for UltraData provenance; none found.

**Abstracts (export.arxiv.org API):**
- 2603.24472 (25 Mar 2026)
- 2506.14245 (17 Jun 2025)
- 2507.14843 (v5; v1 20 Jul 2025)
- 2510.02230 (2 Oct 2025)
- 2606.15455 (13 Jun 2026)
- 2609.13997 (12 Sep 2026)
- 2409.00608 TinyAgent (Sep 2024)
- 2404.01744 Octopus v2 (Apr 2024)
- 2511.22138 TinyLLM (27 Nov 2025)

**Hugging Face API / cards:**
- `openbmb/MiniCPM5-2B-SFT` (README + api);
- `openbmb/UltraData-SFT-Agent-2609` and `UltraData-RL-2609` (README + api);
- `UltraData-SFT-2605` (api only; README 401);
- MiniCPM5-2B README and recipe image;
- `HuggingFaceH4/Multilingual-Thinking` (api: 1,000 rows, Apache-2.0).

**Other:**
- `openai/openai-cookbook` `articles/gpt-oss/fine-tune-transfomers.ipynb` (raw.githubusercontent.com).

**Refused (not retried):**
- datasets-server.huggingface.co;
- the HF dataset CDN (byte-range fetch of UltraData files).

**Scripts (our derivations):**
- `intel/work-distillation/gap/scripts/gap_arith.py` (§1–§11 above);
- `gap/scripts/minicpm_gains.py`;
- `gap/scripts/h2t.py` and `get.sh` (fetch and convert).
