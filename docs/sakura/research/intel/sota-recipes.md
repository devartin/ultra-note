# How the best small models of 2025–2026 were built: case studies, recipe ledger, and the recipe to copy

*Dimension: sota-recipes. Written 2026-12-15 for the small-model ("tiny tier") intelligence workflow. Scope: what each training stage contributed in the top small models, which open recipes, datasets and code we can reuse commercially, what 2026 small models do for tool calling and agents, and the post-training recipe we should copy. Our starting point is an open 2026 base model; we do not pre-train.*

**How to read the evidence tags**

| Tag | Meaning |
|---|---|
| [AR] | The authors report this in their own paper or card (same team, same harness). |
| [IR] | Independently reproduced: a different team measured it. |
| [OD] | Our derivation. The arithmetic is in §10 and was run with `nice -n 19 python3 -I`. |
| [V] | Vendor-only number with no paper ablation. Treat it as a claim. |
| [U] | Not verified in this pass (no primary text read). |

**Related lanes (not repeated here)**

| Lane | What it covers |
|---|---|
| `distillation.md` | OPD theory, teacher licences, tokenizer matching. |
| `rl-verifiable.md` | RLVR design with the Rust engines as verifiers. |
| `architecture-capacity.md` | The ~2 bits/parameter knowledge limit. |
| `benchmarks-honesty.md` | Benchmark noise, vendor and contamination audits, gpt-oss-20b comparisons. |
| `test-time-compute.md` | Thinking budgets. |
| `reliability-calibration.md` | Abstention. |
| `../training.md` | The concrete baseline plan: shards, hyper-parameters, budget, harness. |
| `../base-models.md` | **Authoritative** for the base choice: Qwen3.5-2B vs MiniCPM5-2B bake-off. |

This file adds the cross-model recipe evidence and the deltas to `training.md` that the 2025–2026 state of the art justifies.

---

## 0. Bottom line

1. **Every top small model of 2026 uses the same four-part skeleton.** It runs on a heavily over-trained base: 10–36T tokens, usually with logit distillation in pre-training.
   1. **Large SFT** that includes agentic traces.
   2. **Multi-domain RL with verifiable rewards.**
   3. Either **on-policy distillation (OPD)** from a bigger same-tokenizer teacher, or **multi-teacher OPD** that merges several RL-trained specialists back into one student.
   4. Clean-up stages for **loops, verbosity, hallucinated tool use and the instruction hierarchy**.

   Where to see it:
   - LFM3-1.7B (2612.00514 §7).
   - MiniCPM5-2B (HF card, "Training Recipe").
   - Qwen3 small models (2505.09388 §4.5).
   - Nemotron 3 Nano and 3.5 Bolt (2512.20848 §3, 2611.20771 §3).
   - Granite-4.2-3B (HF card).
2. **The largest measured single-stage gains at ≤4B came from three things.**
   1. **Distillation.**
      - Logit KD in pre-training: Gemma 2 2B, +7.4 points [AR].
      - OPD after SFT: Qwen3-8B, +14.5 mean over five reasoning benchmarks against +8.9 for RL, at about 1/10 of the GPU-hours [AR].
   2. **Mixed multi-domain RL** after SFT. LFM3 gained +13.3 on a 29-score average, 69% of its whole post-SFT gain [AR, OD].
   3. **Targeted preference or RL fixes for a single failure mode.**
      - Looping fell from 20.5% to 0.4% [AR].
      - Tool hallucination fell from 16% to 1.9% [AR].
      - IFBench rose +21 from RL alone on Gemma-4-E4B [AR].
3. **For the narrow, verifiable jobs our model does, the copyable recipe is more of the same.**
   - It is `training.md` (verified in-domain SFT, then short binary-reward RL).
   - It adds two patterns that LFM3 and MiniCPM5 both credit:
     1. Train 3–5 **RL-only specialist teachers** from the SFT checkpoint: tool or action planning, NL→filter/formula/query, abstention/clarify/hierarchy, and general chat.
     2. **Merge them by multi-teacher OPD** into one student.
   - Bolt adds two habits: **non-reasoning-first batches (2:1)** and **hard generation caps (1,024 tokens)**.
   - Nanbeige4.2, LFM3 and MiniCPM5 all use **turn-level loss masking**.
4. **Long-CoT math distillation is where small models post their headline "beats 20B" numbers.** It is also exactly what our product cannot ship.
   - LFM3's AIME25 answers averaged 12,254 tokens even after Antidoom [AR].
   - At 12–18 tok/s on a 4-core CPU, that is **11–17 minutes per answer** [OD].
   - Math intelligence must reach users as short, verifier-backed calls to the Rust engines, not as long thinking.
5. **Fully open, commercially usable ingredients exist for every stage.** OpenThoughts3, the Nemotron post-training sets, OpenMath/Code/ScienceReasoning, When2Call, ToolACE, UltraData-SFT-Agent/RL, Tulu 3, the new SmolTalk2 subsets and the Nemotron instruction-hierarchy rubrics are all usable. There are exceptions (§4):
   - APIGen-MT-5k is **CC-BY-NC**.
   - Llama-generated subsets trigger Llama licence naming terms.
   - Every "permissive" aggregate still says "upstream licences apply".
6. **We should not pre-train or mid-train in tier 0–1.**
   - Pre-training a 2B model on 10T tokens costs about 96k H100-hours, roughly **US$190k–385k** [OD]. That is 100–500× the whole post-training budget.
   - A 50B-token agentic mid-train (LFM3-style) is about 480 H100-hours [OD]. It is a tier-2 option only if tier-1 evaluations show a format or behaviour ceiling.
7. **The honest answer to "beat 20B".**
   - **Yes, plausibly, on narrow verifiable tool and action tasks in our domain.**
   - **Vendor-claimed yes on single-turn function calling.** MiniCPM5-2B BFCL v4 is 66.6 and LFM3-1.7B is 71.39, against Granite-4.2-30B at 61.39, all [V] and across harnesses.
   - **Only at unusable token budgets on competition math.**
   - **No on knowledge-heavy reasoning and long multi-turn agent work.** See §9.

---

## 1. Recipe ledger

PT means pre-training, KD knowledge distillation, MT mid-training, OPD on-policy distillation, RLVR RL with verifiable rewards. Scores keep each source's own setting. Small-model rows come first; reference rows (larger models whose papers carry the cleanest stage ablations) follow.

### 1a. Pre-training and mid-training

| Model (date, params, licence) | PT tokens and data | Distillation in PT | Mid-training / long context | Compute disclosed |
|---|---|---|---|---|
| **Qwen3-1.7B** (2025-05, Apache-2.0) | 36T, 119 languages; S1 >30T at 4k, S2 ~5T STEM/code/reasoning/synthetic with faster LR decay (2505.09388 §3.2) | None in PT | S3: "hundreds of B" at 32k (§3.2) | Not for PT. Post: OPD 1,800 vs RL 17,920 GPU-h on 8B (Tab. 21) |
| **Qwen3.5-2B** (2026-02, Apache-2.0) | Not disclosed (no text tech report; only Qwen3.5-Omni 2604.15804) [U] | [U] | 262k native (card) | None |
| **Gemma 3 1B / 4B** (2025-03, Gemma terms) | 2T / 4T (2503.19786 §2.2) | KD with 256 sampled logits per token (§2.2) | 32k (1B) / 128k (4B) | None |
| **Gemma 4 E2B / E4B** (2026-07) | "Similar to Gemma 3", cutoff Jan 2025, 262k vocab (2607.02770) | As Gemma 3 [AR, thin] | PLE (2.3B / 4.5B effective); QAT Q4_0; MTP drafter | E2B on 4,096 TPUv6e chips |
| **SmolLM3-3B** (2025-07, Apache-2.0) | 11.2T in 3 stages; math 3%→10%→13%, code 12%→15%→24% (blog) | None | 100B long-context tokens (4k→32k→64k) + **reasoning MT 35B × 4 epochs** (OpenThoughts3 + Llama-Nemotron R1 traces) | 384 H100 × 24 days = **221,184 H100-h** [AR, OD] |
| **SmolLM2-1.7B** (2025-02, Apache-2.0) | ~11T, multi-stage, FineMath/Stack-Edu added late (2502.02737 §4) | None | Decay 10→11T with best math | 256 H100 (§4) |
| **LFM2-1.2B / 2.6B** (2025-11, LFM1.0 licence) | 10T at 4k, 75/20/5 EN/multi/code (2511.23404 §3.1) | **Decoupled tempered top-K KD from LFM1-7B** + CE (§3.3) | 1T at 32k (§3.2) | None |
| **LFM2.5-1.2B** (2026, LFM1.0) | 28T (card) | [U] | 32k | None |
| **LFM3-1.7B** (2026-11-30, LFM licence, $10M revenue cap per `base-models.md`) | 22T: 15T web+synthetic, 3T code/math/science (2612.00514 §5, Tab. 8) | [U] (not stated for PT) | **3T MT at 32k with agentic traces and tool calls in the chat template**, then 500B at 128k and 50B at 256k | None |
| **Phi-4-mini 3.8B** (2025-02, MIT) | 5T, with "significantly larger" function-calling data (2503.01743) | None | — | [U] |
| **MiniCPM4-8B / 0.5B** (2025-06, Apache-2.0) | 8.3T (7T WSD stable + 1.3T anneal); UltraClean filter (2506.07900 §1) | None | 4k→128k; InfLLM v2 sparse attention | None |
| **MiniCPM5-2B** (2026-09, Apache-2.0) | Stable + decay; data released (Ultra-FineWeb, UltraX, UltraData-Code/Math) (card) | [U] | MT stage; MiniCPM5-2B-Midtrain checkpoint published | None |
| **Granite-4.2-3B** (2026, Apache-2.0) | From Granite-4.1-3B-Base; details "TODO" in card [U] | [U] | — | GB200 NVL72 (card) |
| **Nemotron Nano 2 (9B from 12B)** (2025-08, NVIDIA open) | 20T FP8, WSD (2508.14444 §2) | **Minitron prune 12B→9B + distillation** (§4) | Long-context CPT | None |
| **OLMo 3 7B / 32B** (2025-12, Apache-2.0) | 5.5T Dolma 3 (2512.13961) | None | **100B MT** (two runs merged) + long-context extension | 32B: 56 d × 1,024 H100 = **1,376,256 H100-h** (~$2.75M) [AR, OD] |
| **MobileLLM-R1-950M** (2025-09) | **4.2T** from 2T curated open data, influence-based mixing (2509.24945) | None | 100B per MT phase | [U] |
| **Falcon-H1-1.5B-Deep** (2025-07, Falcon licence) | ~18T (2507.22448) | None | — | [U] |
| **Nanbeige4-3B** (2025-12) | 23T: 12.5T filtered + 6.5T upsampled; 15% synthetic (2512.06266) | None | Long context | None |
| **Nanbeige4.2-3B** (2026-07) | 28T, **looped ×2** from scratch (2607.22083) | None | Agentic trajectories in PT | None |
| **VibeThinker-1.5B** (2025-11, MIT) | Inherited: Qwen2.5-Math-1.5B base | — | — | **Post only: ~3,900 H800-h (~$7.8k)** [AR] |
| **Llama 3.2 1B / 3B** (2024-09, Llama licence) | Up to 9T; **pruned from 8B, 8B/70B logits as targets** (Meta blog) [U, not re-fetched] | Yes [U] | — | — |
| **Ministral 3 3B** (2026-01, Apache-2.0) | "Cascade distillation": iterative pruning + continued training with distillation (2601.08584 abstract) | Yes [AR, abstract only] | — | [U] |
| **EXAONE 4.0 1.2B** (2025-07, **non-commercial**) | (2507.11407 Tab. 2) | — | 4k→32k→128k | Excluded by licence |

### 1b. Post-training, per-stage gains, final scores

| Model | SFT | Preference | RL | Per-stage gain (as reported) | Final scores (setting) |
|---|---|---|---|---|---|
| **Qwen3-1.7B** | Off-policy distillation (teacher /think and /no_think outputs) | — | **On-policy logit KL to Qwen3-32B or 235B** (§4.5) | 8B, same off-policy start (Tab. 21): +RL → AIME24 67.6 / AIME25 55.5 / LCBv5 52.9 at 17,920 GPU-h; +OPD → **74.4 / 65.5 / 60.3 at 1,800 GPU-h** [AR] | Thinking: MATH500 93.4, AIME24 48.3, AIME25 36.8, GPQA-D 40.1, IFEval 72.5, BFCL v3 56.6. Non-thinking: MATH500 73.0, AIME24 13.4, BFCL v3 52.2 (Tab. 19/20; T 0.6/0.7, AIME 64 samples, 38,912-token cap) [AR] |
| **Qwen3.5-2B** | [U] | [U] | "RL scaled across million-agent environments" (card) [V] | — | Thinking: MMLU-Pro 66.5, GPQA 51.6, IFEval 78.6, IFBench 41.3, HMMT Feb25 22.9, BFCL-V4 43.6, TAU2 48.8. Non-thinking: MMLU-Pro 55.3, IFEval 61.2 (card, T 1.0) [V] |
| **Gemma 3 1B / 4B** | KD from large IT teacher | — | BOND / WARM / WARP RL (§4) | Gemma 2 Tab. 6: 2B KD-from-7B 67.7 vs scratch 60.3 (+7.4) [AR] | 1B IT: MATH 48.0, MMLU-Pro 14.7, GPQA-D 19.2, LCB 1.9. 4B IT: MATH 75.6, MMLU-Pro 43.6 [AR] |
| **Gemma 4 E2B / E4B** | "Similar to Gemma 3" + thinking mode; attribution/hedging/refusal data helps factuality | — | Yes [AR, thin] | None for small models | See `models2026/dive-2` |
| **SmolLM3-3B** | 1.8B tokens (1B non-reasoning, 0.8B reasoning) × 4 epochs; Qwen3-32B synthetic traces | **APO**: Tulu 3 pairs + Qwen3-32B chosen / Qwen3-0.6B rejected | None | APO hurt RULER; **soup = 0.9 APO + 0.1 mid-train checkpoint** recovered 128k [AR, no number] | AIME25 36.7 (think) vs 9.3 (no-think); LCB 30.0 vs 15.2; GPQA-D 41.7 vs 35.7 (blog) [AR] |
| **LFM2-1.2B** | 5.39M samples, 67 sources (tool 10.1%, RAG 13.2%, IF 17.1%, math 7.4%), 3 epochs, curriculum by 12-model ensemble difficulty; semantic dedup "most impactful" | **700k pairs**: on-policy + LLM jury + CLAIR; length-normalised DPO/APO; then model merging | None | None isolated | 1.2B: IFEval 74.89, GSM8K 58.30, MATH500 42.40, MMLU-Pro 19.71 (internal harness, Tab. 6) [AR] |
| **LFM3-1.7B** | 1.31T tokens (46M samples × 5 epochs) + 437B high-quality phase; **turn-level masking of broken tool turns** | **Antidoom FTPO** (LoRA r512, ~12k pairs) | Mixed RL (11 domains, 256 × 16, 620 steps, length bonus) → **MOPD** (6 RL-only specialists, reverse-KL k3) → **agentic RL** (20k tasks, OpenClaw/Hermes/Pi, ~150k episodes, advantage 0 on infra failure) | 29-score avg: SFT 30.08 → mixed RL 43.37 → MOPD 46.69 → agentic RL 49.37. BFCL v4 58.52 → 68.22 → 70.48 → 71.39. Loops 20.5% → 0.4% [AR] | GPQA-D 63.37; HLE (no tools) 7.17; RULER-128k 65.56; BFCL v4 71.39 (vLLM BF16, T 0.6; Tab. 12) [AR/V] |
| **Phi-4-mini-reasoning 3.8B** | Distillation MT (~10M R1 rollouts over 1.6M questions) → distillation FT | **Rollout DPO** (correct vs incorrect) | GRPO-style RL (DAPO unstable) | AIME24 10.0 → 30.0 → 43.3 → 50.0 → 57.5; GPQA-D 36.9 → 42.6 → 48.3 → 49.0 → 52.0 (Tab. 3) [AR] | Same lab re-measured (2507.06607, 64 samples): AIME24 48.13, AIME25 31.77, MATH500 91.20, GPQA 44.51 [AR, second protocol] |
| **Phi-4-mini-flash-reasoning** | SFT | DPO | **None** | — | AIME24 52.29, AIME25 33.59, MATH500 92.45, GPQA 45.08 (2507.06607) [AR] |
| **MiniCPM5-2B** | **400B tokens deep-thinking SFT** + 483,661 agent trajectories (turn-level mask, cross-harness) | — | **16 RL expert teachers** (5 agentic; critic-based "JustRL II") → **OPD**: full-vocabulary reverse KL per position as the advantage, reusing RL prompts | RL+OPD: **+10.96** avg reasoning/general, **+6.96** agentic (card) [V] | AIME25 86.5, HMMT Feb26 63.8, GPQA-D 70.2, IFEval 86.7, IFBench 66.3, MMLU-Pro 70.8, BFCL v4 66.6, SWE-V 46.4 (card) [V] |
| **Granite-4.2-3B** | 4 sources: permissive public, internal synthetic (reasoning, tool, CoT), agentic traces, human | RLHF last | Multi-phase multi-environment **GRPO**, async in-flight; agentic RL (SWE, terminal, web, up to 200 turns); NeMo RL/Gym | None | AIME25 78.33, GPQA 54.80, BFCL v4 52.41, τ³ avg 45.78, MMLU-Pro 67.84 (card) [V] |
| **Nemotron Nano 2** | ~5% **deliberately truncated reasoning traces** (1–2k tokens, answer kept) for budget control | DPO | GRPO + RLHF | Truncation removed "compensation" (answer bloat) under budgets (§3.4, Fig. 5) [AR] | — |
| **Nemotron 3 Nano 30B-A3B** | Multi-step, multi-turn agentic SFT; **XML-style tool tags** to cut escaping; tool-integrated reasoning traces from GPT-OSS-120B | — | **All RLVR environments simultaneously** (NeMo Gym) + RLHF with a GenRM | — | — |
| **Nemotron 3.5 Bolt E4B** | **None** (SFT tried and dropped) | — | RLVR + RLHF only, from Gemma-4-E4B-it; GBS 256 × 8; caps 4,096 / 1,024 tokens; 2:1 non-reasoning:reasoning batches | vs Gemma-4-E4B-it: IFBench +20.95, Tau2 +16.60, IHEval +17.75, BFCL v3 +2.12 [AR, OD] | IFBench 63.79, Tau2 55.10, BFCL v3 68.51, When2Call-MT 63.36, IHEval 84.79 (BF16, NeMo-Gym, reasoning on) [AR] |
| **MobileLLM-R1-950M** | Tulu-3-SFT, then OpenMath/OpenScience/OpenCode-Reasoning (staged > joint) | — | — | Staged beats joint; math/code SFT lowers MMLU in small models (Tab. 2) [AR] | MATH500 74.0, AIME24 15.5, AIME25 16.3, LCBv6 19.9 (AIME avg of 64) [AR] |
| **VibeThinker-1.5B** | "Spectrum": diversity-maximising SFT (pass@K), domain-expert merge | — | MaxEnt-guided policy optimisation | AIME25 4.3 → 74.4, HMMT25 0.6 → 50.4 over base [AR, **disputed base**] | Authors: GPQA gap of 20–40 points to leading models persists [AR] |
| **Nanbeige4-3B** | Cold-start ~30M samples (0.5M → 35M kept improving), then 64k SFT | **DPD**: token KD on positives and student negatives + DPO | Multi-stage RL (STEM → code → RM), pass@16 filter (10%, 90%) | DPD: relative +8% AIME, +10% GPQA, **+30% BFCL-V4** [AR] | AIME25 85.6, GPQA-D 82.2, BFCL-V4 53.8 [V] |
| **Nanbeige4.2-3B** | 64k → 128k → 256k curriculum, ending 68.9% agentic; turn-level masking | Two-stage RLHF to fix loops and format | Reasoning RL with difficulty-aware length budget; agentic RL with action-rubric process rewards | Agentic RL: action errors −20%, score 66 → 71 [AR] | [V] |
| *Reference:* **OLMo 3 7B** | Dolci-SFT; more SFT on Qwen3-32B traces **hurt** | **Delta-learning DPO** (strong chosen, weak rejected) | OlmoRL (mixed domains) | Avg: SFT 70.1 → +DPO 72.7 → +RLVR (no DPO) 71.9 → +DPO+RLVR 74.1 (Tab. 22, single run) [AR] | Fully open |
| *Reference:* **Tulu 3 8B** | Tulu 3 SFT mix | DPO (on-policy + off-policy pairs) | RLVR (MATH, GSM8K, IFEval) | Avg 60.6 → 64.7 → 65.1 (Tab. 2) [AR] | Fully open |

**What is missing or excluded**

- **Hunyuan small** is excluded by territory terms (`base-models.md`).
- **ERNIE 4.5 0.3B, Gemma 3n and OLMo 2 1B** were not re-read for recipe detail [U]. OLMo 2 1B Instruct scores AIME24 0.6 in the MobileLLM-R1 table, so it is not a frontier reference.
- **Nanbeige4.1-3B** (2602.13367) adds deep-search agent synthesis with turn-level supervision ("up to 600 tool-call turns"). Its scores are vendor-only per `benchmarks-honesty.md`.

---

## 2. Case studies: what each step actually bought

### 2.1 Distillation-first families: Qwen3, Gemma, LFM2, Llama 3.2, Ministral 3, Minitron

- **Qwen3 shows that post-training a small model is a distillation problem, not an RL problem** (2505.09388 §4.5, Tab. 21).
  - Both arms start from the same off-policy-distilled Qwen3-8B checkpoint.
  - On-policy logit distillation beat RL on every metric: mean +14.5 vs +8.9 points [OD].
  - It also raised pass@64 (AIME24 90.0 → 93.3, where RL left it flat at 90.0), at 1/9.96 of the GPU-hours [OD].
  - Qwen applied exactly this to all models ≤14B.
  - Limit: it needs a much stronger teacher **with the same tokenizer**. For us that is Qwen3.5-9B/27B for Qwen3.5-2B, or MiniCPM5-15B-A2.5B for MiniCPM5-1B/2B (tokenizer hashes identical per `distillation.md` §5).
- **Gemma 2/3 put KD into pre-training** (256 sampled logits per token).
  - The Gemma 2 2B ablation is the cleanest pre-training KD number published: +7.4 average points, 12.3% relative [AR, OD].
  - Gemma 3 adds the "teacher size vs horizon" result: a small teacher wins for short training, a large one for long (2503.19786 §5.4).
  - We inherit this through the base. We cannot afford to redo it.
- **LFM2 combines KD and preference.**
  - It used decoupled, tempered top-K KD from LFM1-7B during pre-training, then a large preference stage: 700k on-policy pairs with an LLM jury and CLAIR rewrites.
  - The paper says semantic dedup of SFT data was "most impactful". It gives no per-stage numbers, so this is a recipe without an ablation.
- **Llama 3.2 and Ministral 3: pruning with distillation** ("cascade distillation" in Ministral 3).
  - This is the cheapest way to make a small *base*, but it is a pre-training-scale job [U for Llama details].
  - Llama outputs are not usable as teacher data because of the naming clause (`base-models.md`).

### 2.2 Data-first fully open recipes: SmolLM2/3, OLMo 3, MobileLLM-R1, MiniCPM4

- **SmolLM3 (blog) is the most copyable end-to-end open recipe at ~3B.**
  - Reasoning mid-train: 35B tokens × 4 epochs of OpenThoughts3 + R1 traces.
  - Small SFT: 1.8B tokens × 4 epochs.
  - APO with "strong chosen / tiny rejected" pairs (Qwen3-32B vs Qwen3-0.6B).
  - A **merge to repair long context** that APO had damaged.
  - Pre-training cost 221,184 H100-h. The implied efficiency is 260 TFLOP/s per GPU, about 26% MFU [OD], which calibrates our own cost estimates.
- **OLMo 3 gives the two most useful negative and positive results for post-training.**
  1. Once SFT on strong-teacher traces saturates, more of it **hurts**.
  2. **Delta-learning DPO** (pair a strong chosen with a weak rejected) keeps helping, and DPO before RLVR beats RLVR alone. On the 7B average, DPO alone gave +2.6, RLVR alone +1.8, and DPO then RLVR +4.0 [AR, single run].
  - Mixing RL domains prevents over-optimising any one of them. IFEval-only RL hurt AlpacaEval.
- **MobileLLM-R1** matches Qwen3-0.6B reasoning at 950M using 4.2T tokens, 11.7% of Qwen3's 36T [AR].
  - Its post-training ablation matters for us. Do **alignment SFT first, then reasoning SFT**: staged beats joint.
  - Math/code SFT **reduces MMLU** in small models, a capacity trade-off (2509.24945 Tab. 2).
- **MiniCPM4** claims Qwen3-8B parity at 8T vs 36T tokens from filtering alone (UltraClean) [AR]. It is relevant only as evidence that data quality substitutes for tokens. We inherit the base.

### 2.3 Reasoning distillation, then RL: Phi-4-mini-reasoning, R1-distill, OpenReasoning-Nemotron, VibeThinker, Nanbeige4, JustRL

- **Phi-4-mini-reasoning has the cleanest four-stage ablation at ~4B** (2504.21233 Tab. 3).
  - AIME24 by stage: distillation MT +20.0, distillation FT +13.3, rollout DPO +6.7, RL +7.5.
  - GPQA-D by stage: +5.7, +5.7, +0.7, +3.0 [OD].
  - So **distillation stages bought 70–80% of the gain**; DPO and RL are polish.
  - Two warnings:
    1. Naive LIMO/S1K-style "small high-quality CoT" fine-tuning *degraded* the 3.8B model (AIME24 10.0 → 6.7 and 3.0) (Tab. 1).
    2. The same lab later measured the final model at AIME24 48.13 instead of 57.5 under a 64-sample protocol (2507.06607). That is a **9.4-point protocol gap** from one lab on one model.
- **Cross-harness baselines from one table** (MobileLLM-R1 Tab. 9, same harness, AIME averaged over 64 runs) [IR for the non-Meta models].

  | Model | AIME24 | AIME25 |
  |---|---|---|
  | OpenReasoning-Nemotron-1.5B | 49.7 | 40.4 |
  | Qwen3-1.7B | 47.0 | 37.0 |
  | DeepSeek-R1-Distill-Qwen-1.5B | 29.1 | 23.4 |
  | Gemma-3-1B-it | 0.9 | 0.0 |
  | Llama-3.2-1B-Instruct | 1.1 | 0.2 |

  At 1–2B, *heavy* reasoning distillation separates models by 40+ points on AIME. Non-reasoning instruct models are near zero.
- **VibeThinker-1.5B** reports AIME25 74.4 for ~$7.8k of post-training [AR].
  - Its base (Qwen2.5-Math-1.5B) belongs to the family shown to be contaminated on MATH-500/AMC/AIME (2507.10532).
  - The authors themselves report a persistent 20–40-point GPQA gap.
  - Treat it as evidence that **small models can be pushed very far on narrow verifiable math, not on knowledge**.
- **Nanbeige4-3B** reports three things:
  1. SFT scale kept paying from 0.5M to 35M samples.
  2. **Dual-level preference distillation** (token KD on both teacher positives and *student negatives*, plus a DPO margin) gave relative +8% AIME, +10% GPQA and **+30% BFCL-V4**.
  3. RL from the DPD checkpoint beat RL from SFT [AR; headline scores V].
- **JustRL (2512.16649)** is the counterweight to recipe complexity.
  - Single-stage, fixed-hyper-parameter RL on two 1.5B reasoning models matched or beat multi-stage curricula at about half the compute (54.9% / 64.3% average over nine math benchmarks) [AR].
  - MiniCPM5 cites its successor ("JustRL II", critic-based) for its RL stage [V, Notion post, not peer-reviewed].

### 2.4 The 2026 agentic small models: LFM3, MiniCPM5, Bolt, Granite 4.2, Nanbeige4.2, Qwen3.5, Gemma 4

- **LFM3-1.7B (2612.00514) has the best-documented 2026 small-model post-training.**
  - **Share of the post-SFT gain** on the 29-score average [OD]:

    | Stage | Points | Share |
    |---|---|---|
    | Mixed RL | +13.29 | 68.9% |
    | MOPD | +3.32 | 17.2% |
    | Agentic RL | +2.68 | 13.9% |

  - **Mixed RL** carried IFBench 48.16 → 72.45 and BFCL v4 58.52 → 68.22.
  - **MOPD recovered** 59% (long context) to **131%** (tool use) of each specialist's gain. On tool use the student (70.40) *beat* its teacher (69.16).
  - **Agentic RL** raised AA-Omniscience non-hallucination 64.72 → 92.93 **while knowledge accuracy fell** 11.67 → 7.07. The model learned to abstain and look things up, not to know more.
  - **Antidoom** cut looping 20.5% → 0.4% and mean AIME25 length by 61.2% [AR, OD].
  - **MOPD costs length:** responses grew about 30% [AR].
- **MiniCPM5-2B (card) is the same pattern at 2B, with the data released.**
  - 400B tokens of SFT, then **16 RL specialists (5 agentic)**, then **OPD** using the full-vocabulary reverse KL as the per-token advantage and reusing each specialist's RL prompts.
  - The card claims +10.96 reasoning/general and +6.96 agentic from RL+OPD [V].
  - OpenBMB publishes the **Base, Midtrain and SFT checkpoints** and the agent-SFT and RL data under Apache-2.0. **We can therefore re-run the RL+OPD stage from the published SFT checkpoint with our own specialist environments.** No other 2B model offers this.
- **Nemotron 3.5 Bolt E4B (2611.20771) shows RL alone can turn a 4B instruct model into a strong instruction and tool follower.**
  - Gains over Gemma-4-E4B-it: IFBench +20.95, IHEval +17.75, Tau2 +16.60 [AR, OD].
  - **They dropped SFT.** SFT on Nemotron post-training data reached a higher multi-turn tool ceiling in fewer RL steps, but SFT "on diverse teachers" regressed conversational quality and verbosity (§3.3).
  - **Verbosity controls:**
    - Every batch mixes non-reasoning and reasoning prompts 2:1.
    - Generations are capped at 1,024 tokens (non-reasoning) and 4,096 (reasoning).
    - Group-relative length penalties apply in the GenRM environment.
  - **Remaining gap:** Bolt still trails Qwen3.5-4B on Tau2 by 19.96 points [OD]. Multi-turn agents remain hard at this size.
- **Granite-4.2-3B (card) follows the NVIDIA-style pipeline:** multi-environment GRPO in NeMo RL/Gym, then agentic RL (SWE, terminal, web) with trajectories up to 200 tool turns, then RLHF. Card numbers are vendor-only. The card's SFT/PT sections still carry "TODO" placeholders.
- **Nanbeige4.2-3B (2607.22083) adds four ideas:**
  1. A looped ×2 transformer trained from scratch.
  2. An SFT context curriculum that ends 68.9% agentic at 256k.
  3. **Action-centric rubric process rewards** in agentic RL: action errors −20%, score 66 → 71 [AR].
  4. A finding we should copy: **"for compact models, easier and shorter agentic tasks gave more stable and larger gains".**
- **Qwen3.5-2B and Gemma 4 publish too little recipe detail to attribute gains.** For Qwen3.5 the card mentions agent-environment RL at scale [V]. Gemma 4 states that **attribution, hedging and refusal data in post-training improves factuality** without hurting other scores (2607.02770) [AR, no table].

---

## 3. (a) Techniques that consistently gave the biggest gains at 1–2B

Ordered by measured effect and how consistently it appears across independent teams.

1. **Distillation from a stronger model, ideally on-policy and with logits.** Evidence:
   - Qwen3 OPD: +14.5 mean over off-policy at 1/10 RL cost.
   - Gemma 2 PT-KD: +7.4.
   - Phi-4-mini-reasoning distillation stages: 70–80% of the total gain.
   - MiniCPM5 and LFM3 both end with OPD.
   - Nanbeige4 DPD: +30% relative BFCL-V4.

   Consistent across five independent teams. **Strong evidence.**
2. **Multi-domain RL with verifiable rewards after SFT, mixed rather than sequential.** Evidence:
   - LFM3 +13.3 average.
   - Bolt IFBench +21.
   - OLMo 3: mixing prevents over-optimisation.
   - ToolRL at 1.5B: +5.5 on BFCL v3 over SFT.

   The *size* of the gain shrinks with model size and starting quality: Tulu 3 RLVR gave +0.4 average at 8B; Tool-N1 reports limited gains at 0.5–1.5B. **Strong evidence that it helps; moderate evidence on magnitude at 1–2B.**
3. **Specialists then merge (multi-teacher OPD), rather than one mixed RL run.** LFM3 +3.3 average beyond mixed RL; MiniCPM5 +7 to +11 [V]. Only two teams, both vendor harnesses. **Moderate evidence.**
4. **Targeted single-failure fixes with preference optimisation or RL.** These are the cheapest large gains for *product* metrics:
   - When2Call RPO: tool hallucination 16% → 1.9%, F1 +21.3 at 4B.
   - LFM3 Antidoom: loops 20.5% → 0.4%, +5.76 average on 8 of 9 benchmarks.
   - Bolt instruction-hierarchy environment: IHEval +17.75.
5. **Preference stage before RL (DPO with a quality delta).** Evidence:
   - OLMo 3: DPO+RLVR beat RLVR alone (+4.0 vs +1.8).
   - Tulu 3: DPO +4.1.
   - Phi-4-mini-reasoning rollout DPO: +6.7 AIME24.
   - SmolLM3 APO.
   - Nanbeige4 DPD.

   **Strong evidence**, but SmolLM3 shows it can damage long context.
6. **Scale and diversity of SFT data, with dedup and difficulty ordering.** Evidence:
   - Nanbeige4: 0.5M → 35M samples kept improving.
   - LFM2: semantic dedup "most impactful".
   - MiniCPM5: 400B SFT tokens.

   **Counter-evidence:** OLMo 3 found more teacher SFT hurt after saturation, and Bolt found diverse-teacher SFT hurt chat quality. For us, the *in-domain verified* share matters more than raw volume (`training.md` §1.2).

**Not consistently helpful at 1–2B**

- **Long-CoT-only distillation from very large teachers.** See the small-model learnability gap (2502.12143): Mix-Long gave +8 on MATH/AMC for Qwen2.5-3B over long CoT alone.
- **LIMO/S1K-style tiny-data CoT**, which degraded Phi-4-mini.
- **SFT before tool RL.** Tool-N1 found SFT-then-RL "does not necessarily outperform pure RL".

---

## 4. (b) Fully open recipes, datasets and code we can reuse

### 4.1 Datasets

Licences were read from the HF API `cardData`/tags and dataset READMEs on 2026-12-15. "Generators" means the models that wrote the responses, as the card states them.

| Dataset | Licence | Size | Generators / sources | Commercial use for training? | Use for |
|---|---|---|---|---|---|
| `open-thoughts/OpenThoughts3-1.2M` | **Apache-2.0** | 1.2M | QwQ-32B traces (OpenThoughts paper 2506.04178) | **Yes** | Optional reasoning mix (short-CoT subset only; see §6) |
| `nvidia/OpenMathReasoning` | **CC-BY-4.0** | 1M–10M | DeepSeek-R1 / QwQ-32B [U: generators not re-read on the card] | Yes, with attribution | Math SFT (MobileLLM-R1 used it) |
| `nvidia/OpenCodeReasoning-2`, `nvidia/OpenScienceReasoning-2` | **CC-BY-4.0** | 1M–10M each | R1-family | Yes, with attribution | Optional |
| `nvidia/Nemotron-Post-Training-Dataset-v1` | **CC-BY-4.0** | 10M–100M | DeepSeek-R1-0528 (24.6M samples), Qwen3-235B-A22B (1.06M) | Yes, with attribution | Tool-calling and IF subsets |
| `nvidia/Nemotron-Post-Training-Dataset-v2` | **CC-BY-4.0**, gated:auto | 1M–10M | Multilingual extension (2508.14444) | Yes, after accepting the gate | Multilingual (optional) |
| `nvidia/Llama-Nemotron-Post-Training-Dataset` | CC-BY-4.0 **but** 420,021 Llama-3.3-70B + 31,218 Llama-3.1-Nemotron-70B + 22,644 Llama-3.3-Nemotron samples | 1M–10M | Mixed | **Filter out the Llama-generated rows** (Llama naming clause, `base-models.md`) | Only the R1/Qwen-generated rows |
| `nvidia/When2Call` | **CC-BY-4.0** | 10k–100k | NVIDIA | Yes | Abstain/clarify SFT and preference pairs (`training.md` already includes it) |
| `nvidia/Nemotron-System-User-Instruction-Hierarchy-v1` | **CC-BY-4.0** (created 2026-10-22) | 10k–100k | Qwen3.5-27B-generated rubrics; used for GRPO on Nemotron-3-Nano-4B | Yes; "silver" quality by its own card | **Instruction-hierarchy RL rubric env** (system > user > tool output: prompt-injection defence) |
| `openbmb/UltraData-SFT-Agent-2609` | **Apache-2.0** ("upstream licences apply") | 483,661 trajectories | Teachers not named; cross-harness; turn-level mask | Yes, but audit `source` per row | Agent SFT format reference and a minor share |
| `openbmb/UltraData-RL-2609` | **Apache-2.0** (upstream MIT / CC-BY / CC-BY-SA) | 85,995 verifiable tasks (math 32,412, code 23,665, long-context 18,046, knowledge) | — | Yes (CC-BY-SA rows: share-alike applies to the *dataset*, check legal) | General RLVR specialist prompts |
| `allenai/tulu-3-sft-mixture`, `allenai/llama-3.1-tulu-3-8b-preference-mixture` | **ODC-BY** | 100k–1M | Mixed; the preference mix includes outputs of Llama-3.1-Tulu models | SFT: yes, per-source licences. Preference mix: **check the Llama-output share** | Preference pairs |
| `HuggingFaceTB/smoltalk2` | New subsets **Apache-2.0**; older subsets "refer to original" | 1M–10M | Qwen3-32B for new subsets; includes Llama-Nemotron R1 and Tulu pref | New subsets: yes | `smolagents-toolcalling-traces`, multi-turn IF |
| `Team-ACE/ToolACE` | **Apache-2.0** | 10k–100k | Synthetic APIs | Yes | Tool diversity |
| `Salesforce/xlam-function-calling-60k` | **CC-BY-4.0**, gated:auto | 60k | APIGen | Yes, with attribution | Single and parallel calls |
| `Salesforce/APIGen-MT-5k` | **CC-BY-NC-4.0** | 5k | GPT-4o involved (2504.03601) | **No** | Exclude (`training.md` agrees) |

### 4.2 Open recipes and code

GitHub licence files could not be fetched: the GitHub API is not enabled for this session. Code licences below are therefore [U] unless `training.md` §8.6 already verified them.

| Recipe | What is open | Why it matters to us |
|---|---|---|
| **SmolLM3** | Blog with all mixtures, nanotron configs, SmolTalk2, merge recipe | Template for "APO, then merge to repair long context" |
| **OLMo 3 / Tulu 3** | Every dataset (Dolci SFT/DPO/RL), `open-instruct` trainer (OlmoRL), evaluation suite, intermediate checkpoints | Delta-learning DPO and mixed RLVR, reproducible |
| **MobileLLM-R1** | Data mixture; uses public Tulu-3 and Open*Reasoning sets | Staged alignment → reasoning SFT |
| **MiniCPM5** | Base/Midtrain/SFT checkpoints, UltraData SFT/Agent/RL sets, DSpark draft model | We can re-do RL + multi-teacher OPD from their SFT checkpoint |
| **NVIDIA Nemotron** | NeMo RL + NeMo Gym environment framework (used by Nano 3, Bolt, Granite 4.2); post-training data; GenRM; instruction-hierarchy rubrics | Multi-environment RL orchestration that matches our "Rust harness as environment" design |
| **ToolRL, Tool-N1** | Code and reward design for tool GRPO | Binary format+correctness rewards; cold-start RL |

---

## 5. (c) What the top 2026 small models do for tool calling and agentic behaviour

1. **The call format is chosen to be cheap to generate and parse.**
   - LFM2.5 writes **Pythonic calls between special tokens** by default (card).
   - Nemotron 3 Nano uses **XML-style tool tags to reduce character escaping** (2512.20848 §3.1), following GLM-4.5 and Qwen3-Coder.
   - *For us:* llama.cpp grammar-constrained JSON is already the plan. Train on **exactly the serialisation the grammar enforces**, with the tool schema in the **shortest form that still disambiguates**.
   - Prefill on our CPU target is 45–90 tok/s. A 2,000-token tool schema costs 22–44 s *before the first output token*; a 600-token schema costs 7–13 s [OD].
   - So schema compaction plus KV-cache reuse of the system/tool prefix is a training-data decision, not just an inference one.
2. **Agentic behaviour starts before RL.**
   - LFM3 mid-trains 3T tokens with agentic traces **in the final chat template**, so the base already follows it.
   - Nanbeige4.2 puts agentic trajectories into pre-training and ends SFT at 68.9% agentic.
   - MiniCPM5 SFT includes 483k cross-harness trajectories.
   - *For us:* the base is fixed. The SFT share of verified in-domain trajectories (`training.md`: ~55% of tokens) plays this role.
3. **Turn-level loss masking is used by LFM3, Nanbeige4.2 and the MiniCPM5 agent data; Nanbeige4.1 reports a related "turn-level supervision".**
   - Malformed, unknown-tool, missing-argument, looping or redundant assistant turns *stay in the context* (so the model learns to recover) but are *excluded from the loss*.
   - No team publishes an isolated ablation [weak], but three teams converged on it independently.
4. **RL in real or simulated tool environments, many at once.**
   - Nemotron 3 Nano trains on all environments simultaneously in NeMo Gym, including a ~1k-task multi-turn banking agent environment and a workplace-assistant environment.
   - Granite 4.2 runs agentic phases with up to 200 tool turns.
   - LFM3 runs ~150k episodes in three harnesses with two infrastructure rules: **advantage 0 (not reward 0) on infrastructure failures**, and **token-in/token-out rollouts** so the trained tokens equal the sampled ones.
5. **Specialists then merge.** LFM3 trained a tool-use specialist and an agentic specialist by RL only, then merged them through OPD. The tool student exceeded its teacher (131% recovery). MiniCPM5 trained 5 agentic specialists among 16.
6. **Process rewards for actions.** Nanbeige4.2 scores each action against a rubric (right tool, right arguments, necessary step), not only the final outcome: action errors −20%. It found that **compact models gain more from easier, shorter agentic tasks**. This supports `training.md`'s 10–90% pass-rate filter and short tasks.
7. **When not to call, and whom to obey.**
   - When2Call RPO cut tool hallucination to 1.9% at 4B. It cost −3.9 BFCL AST net, versus −6.2 after SFT alone [OD from Tab. 3].
   - Bolt's instruction-hierarchy environment gave IHEval +17.75.
   - NVIDIA released the matching rubric data (CC-BY-4.0).
   - LFM3's agentic RL turned the model into an abstainer (non-hallucination 92.93).
   - *For us,* abstention and "ask a clarifying question" are first-class product behaviours. They also defend against prompt injection from page content.
8. **Verbosity and latency control.**
   - Bolt: 1,024-token cap for non-reasoning, 2:1 non-reasoning batches, length penalties.
   - Nemotron Nano 2: ~5% truncated thinking traces, so budgets do not bloat answers.
   - LFM3: length bonus from step 400 gave −30% length on several benchmarks; Antidoom gave −61% on AIME25.
   - Nanbeige4.2: difficulty-aware length budget (median correct length).
   - MiniCPM5 card: in llama.cpp set `min_p = 0`, because the default 0.05 "can lead to repetitive output".
   - These are cheap, and they directly hit our 12–18 tok/s budget: a 60-token call takes 3–5 s, while 400 thinking tokens plus a call take 26–38 s [OD].

---

## 6. Counter-evidence, disputes and failed replications

| Claim | Counter-evidence | Implication |
|---|---|---|
| "Our 3.8B model scores 57.5 on AIME24" (Phi-4-mini-reasoning) | Same lab, 64-sample protocol: 48.13 (2507.06607) | Single-lab protocol gaps of ~9 points are normal. Only compare inside one harness (`benchmarks-honesty.md`). |
| RL discovers new reasoning (ProRL 2505.24864) | RLVR narrows the pass@k boundary at large k (2504.13837) | Disputed. For us RL is a *reliability* tool (pass@1, pass^k), not a capability source. Capability comes from the teacher (OPD). |
| Small models learn best from the strongest teacher's long CoT | "Small Model Learnability Gap" (2502.12143): ≤3B students do better on short CoT or smaller teachers; Mix-Long +8 | Mix short and long CoT. Prefer a teacher 3–7× the student (`distillation.md`). |
| More strong-teacher SFT is always better | OLMo 3: further SFT on Qwen3-32B traces hurt. Bolt: diverse-teacher SFT regressed chat and verbosity. | Stop SFT at in-domain saturation and move to DPO/RL/OPD. Keep the teacher mix narrow. |
| Tiny curated CoT sets (LIMO, S1K) unlock reasoning | Degraded Phi-4-mini (AIME24 10.0 → 6.7 / 3.0) | Do not rely on <1k-sample CoT sets at our size. |
| SFT → RL is the right order for tools | Tool-N1: not necessarily better than pure RL. Bolt dropped SFT. | Keep SFT (our in-domain format must be taught) but run RL-only specialists from it, as LFM3 does. |
| Preference optimisation is free | SmolLM3 APO damaged RULER and needed a merge. LFM3 MOPD +30% length. LFM3 agentic RL cut knowledge accuracy 11.67 → 7.07. | Gate every stage on long-context, length and no-call suites. Keep a merge fallback. |
| Abstention training is free | When2Call SFT lowered BFCL AST 57.9 → 51.7 (RPO partly recovered it to 54.0) | Include enough "should call" positives (When2Call's own fix). |
| VibeThinker-1.5B AIME25 74.4 | Qwen2.5-Math base family contaminated (2507.10532); AIME24 contaminated (2505.23281); authors admit a 20–40-point GPQA gap | Narrow math gains can be real and still not transfer. Use fresh items. |
| Vendor "2B beats 4B/20B" tables (MiniCPM5, Nanbeige4.x, Granite 4.2) | No independent reproduction found. AIME has 30 items: a single pass has a 95% half-width of ±17.9 points at p = 0.5 [OD] | Treat as [V]. Decide on our own in-domain evaluation. |
| Math/code SFT is free for a small model | MobileLLM-R1: math/code SFT reduces MMLU at small scale | Capacity is finite. Keep general replay (`training.md`: 10k self-distilled). |
| Multi-turn tool use emerges from single-turn RL | ToolRL 1.5B multi-turn accuracy 2.25% after GRPO. Bolt Tau2 still −20 vs Qwen3.5-4B. | Multi-turn needs multi-turn environments and data. Expect a ceiling at 2B. |

---

## 7. The recipe to copy and adapt (post-training only)

**Starting point.**
- `training.md` §9 remains the baseline: verified in-domain SFT, optional DPO, short binary-reward RL, quantisation gate.
- The base bake-off between Qwen3.5-2B and MiniCPM5-2B follows `base-models.md`.
- Below are the **deltas the 2025–2026 evidence justifies**, in order. Each is cheap relative to the baseline unless marked.

**R0. Choose the starting checkpoint deliberately.**
- If **MiniCPM5-2B** wins the bake-off, consider starting the RL stages from **`openbmb/MiniCPM5-2B-SFT`**, the published pre-RL checkpoint. Then follow its own recipe: our specialists plus OPD, with MiniCPM5-15B-A2.5B as the same-tokenizer logit teacher. This puts our in-domain RL "underneath" their merge rather than on top of an already-merged model.
- If **Qwen3.5-2B** wins, start from the release model (no SFT checkpoint is published) and use Qwen3.5-9B/27B as the logit teacher (`distillation.md`).

**R1. SFT (training.md Stage 1) with four additions.**
1. **Turn-level loss masking.** Keep malformed or failed assistant turns in context, followed by a correct recovery, and mask their loss. This is the LFM3, Nanbeige4.2 and UltraData pattern.
2. **Non-reasoning by default.** Batches run 2:1 non-reasoning to reasoning (Bolt). Thinking samples are short (Mix-Long, 2502.12143).
3. **~5% truncated reasoning traces** (Nemotron Nano 2) so a hard thinking cap does not bloat answers.
4. **Compact tool schema** in every prompt (§5.1). Instruction-hierarchy and prompt-injection samples come from the CC-BY-4.0 NVIDIA set plus our own page-content injections.

Expected cost is unchanged from `training.md`: about 5–50 GPU-h for 0.5–5B tokens at 35% MFU [OD].

**R2. Loop and verbosity clean-up.** A LoRA preference pass on (looping vs clean) and (verbose vs terse) pairs sampled from the SFT model, in the style of Antidoom/FTPO or plain DPO. Gate it on a repetition benchmark. Run llama.cpp with `min_p = 0` and our sampler settings in this benchmark, not only vLLM. Cost: a few GPU-hours.

**R3. Three to five RL-only specialists from the R1/R2 checkpoint.** Each uses binary, state-checked rewards from the Rust harness (`rl-verifiable.md`).
1. **Action/tool planning** in the harness: multi-step, short tasks first (Nanbeige4.2).
2. **NL→filter/formula/query**: execution-verified, the result set matches the oracle.
3. **Abstain/clarify/hierarchy**: When2Call-style multiple choice plus our injection cases, with rubric rewards from the instruction-hierarchy data.
4. *(Optional)* **general chat/IF**: IFEval/IFBench-style verifiers or a small GenRM, to keep the assistant pleasant.
5. *(Agent tier only)* **multi-turn** sessions with a user simulator.

Use the infrastructure rules from §5.4 (advantage 0 on infrastructure failure, token-in/token-out), the 10–90% pass-rate filter, the 1,024-token cap and a length penalty. Each specialist is roughly the `training.md` Stage-3 budget, 40–60 GPU-h.

**R4. Multi-teacher on-policy distillation into one student** (LFM3 MOPD, MiniCPM5 OPD).
- Sample from the student on each specialist's prompts.
- Minimise per-token reverse KL to the matching specialist.
- Optionally add a KL term to the big same-tokenizer teacher on general prompts (Qwen3-style OPD).
- **Why not just one mixed RL run?** LFM3 measured +3.3 average on top of mixed RL, and tool use exceeded the teacher. Specialists also let us iterate one behaviour without re-running everything.
- Cost: Qwen3's OPD ran at 1/10 the GPU-hours of RL [AR]; budget 20–60 GPU-h [OD estimate].

**R5. Regression repair and quantisation.**
- If long context or chat regresses, **merge** with the pre-RL checkpoint (SmolLM3 used a 0.9/0.1 soup).
- Then run `training.md` Stage 4, the Q6_K/Q4_K_M gate. Consider QAT or a recovery LoRA only if Q4 is needed (Gemma 4 and LFM3 ship QAT).

**R6. Inline tier (0.3–1.5B).**
- Do not train it separately from scratch.
- **Distil it from the finished agent model with OPD**, using a same-tokenizer pair: Qwen3.5-0.8B ← Qwen3.5-2B, or MiniCPM5-1B ← MiniCPM5-2B, on inline-task prompts only (autocomplete, NL→filter).
- Gemma 3's teacher-size result (§2.1) favours the agent model over a 9B+ teacher for this short horizon.

**Budget tiers** [OD; $2–4 per H100-hour assumption, see `training.md` §8.4 for real prices]

| Tier | Contents | GPU-h | US$ |
|---|---|---|---|
| 0 | `training.md` baseline (SFT + DPO + one RL) | 80–160 | 200–650 (per `training.md`) |
| 1 (**recommended**) | Tier 0 + R1 additions + R2 + 3–4 specialists + MOPD + inline-tier OPD | 300–500 | ~1k–2k |
| 2 | Tier 1 + 20–50B-token agentic/in-domain mid-train (LFM3-style) + 5th multi-turn specialist + QAT | 700–1,200 | ~2k–5k |
| 3 | Pre-training a 2B base (10T tokens) | ~96,000 | ~190k–385k |

Tier 3 is **not justified**: the open 2026 bases already embed 22–36T-token, KD-heavy pre-training.

---

## 8. Ranked technique ledger

"Expected gain" is for a 1–2B model on *our* in-domain verified tasks unless a benchmark is named. Ranges are our extrapolation from the cited deltas [OD]; they are not measurements.

| # | Technique | Expected gain for 1–2B (range) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | Execution-verified in-domain SFT (APIGen pattern; `training.md`) | +20 to +40 pts task success over the base (ToolRL 1.5B raw → SFT: +21.3 BFCL v3; When2Call SFT +18.4 F1) | strong | low (data engineering ≫ GPU) | both |
| 2 | On-policy distillation from a same-tokenizer teacher (3–7× size) | +5 to +15 pts on reasoning-heavy tasks (Qwen3-8B: +14.5 mean over off-policy) | strong | moderate (teacher inference) | both |
| 3 | Multi-domain RLVR with binary state-checked rewards, mixed or as specialists | +5 to +13 on in-domain pass@1 and IF (LFM3 +13.3 avg; Bolt IFBench +21; ToolRL +5.5 at 1.5B); smaller if SFT is already strong | strong (direction), moderate (size) | moderate–high (40–60 GPU-h per run) | agent (both for NL→filter) |
| 4 | Abstain/clarify preference training (When2Call RPO) | Tool hallucination −10 to −14 pts (16% → 1.9%); F1 +15 to +21 | strong (1 paper, 2 sizes, reproducible data) | low (2–4 GPU-h) | both |
| 5 | Multi-teacher OPD merge of RL specialists (MOPD) | +2 to +5 avg over a single mixed RL run; per-skill recovery 60–130% (LFM3); RL+OPD +7 to +11 (MiniCPM5 [V]) | moderate | moderate (20–60 GPU-h) | agent |
| 6 | Loop/doom removal (FTPO/DPO on loop pairs) | Loops −15 to −20 pts (20.5% → 0.4%); +3 to +6 avg; length −30 to −60% | moderate (1 vendor paper, large effect) | very low | both |
| 7 | Instruction-hierarchy / injection-resistance RL with rubrics | +10 to +18 on hierarchy evals (Bolt IHEval +17.75) | moderate | low–moderate | both |
| 8 | Preference stage before RL (delta-learning DPO, rollout DPO, DPD) | +2 to +7 (OLMo 3 +2.6; Tulu 3 +4.1; Phi-4-mini-reasoning +6.7 AIME24; DPD +30% rel. BFCL-V4) | strong | low | both |
| 9 | Length control (caps, 2:1 batches, truncated traces, length bonus) | −30 to −60% tokens at equal accuracy → direct latency win on CPU | moderate | very low | both |
| 10 | Turn-level loss masking of bad agent turns | +1 to +5 multi-turn success (no isolated ablation) | weak–moderate (3 teams converge) | very low | agent |
| 11 | Short, easy agentic tasks first; action-rubric process rewards | +3 to +5 agentic score (Nanbeige4.2 66 → 71; errors −20%) | moderate (1 paper) | moderate | agent |
| 12 | Model merging / soups to repair regressions | Recovers lost long-context or chat; 0 to +2 net | weak–moderate | very low | both |
| 13 | Mix-Long short/long CoT distillation (if thinking mode is shipped) | +5 to +8 on math (Mix-Long +8 at 3B) at bounded length | moderate | low | agent |
| 14 | QAT / recovery LoRA for Q4 | Recovers most of the Q4 loss (base Qwen3.5-2B Tau2 61.48 → 35.85 at Q4_K_M per `base-models.md`) | moderate | low–moderate | both |
| 15 | Agentic mid-training (20–50B tokens of in-template traces) | Unknown at 2B; LFM3/Nanbeige4.2 use it without ablation | weak | high (~200–480 GPU-h) | agent |
| 16 | Long-CoT-only reasoning distillation for competition math | +20 to +50 AIME pts (Phi stages; R1-distill), but 10–30k tokens per answer, unusable on CPU | strong (benchmarks), **irrelevant for product** | moderate | neither (research only) |
| 17 | Pre-training KD / looped or deep architectures / pre-training from scratch | +7 avg (Gemma 2 KD), deep > wide (Falcon-H1) | strong, but needs pre-training | prohibitive (~96k GPU-h) | neither |

---

## 9. Can a 1–2B model beat 20B-class models here?

**Short answer.**
- **Yes, on our narrow, verifiable in-app tasks.** That is plausible and should be our target.
- **Partly, on single-turn function calling and instruction following.** Vendor tables already show 2B models above 8–30B models.
- **Only on paper for competition math.** The token budgets the claims need are unusable on our hardware.
- **No for broad knowledge, hard science QA and long multi-turn agent work.** The published numbers say so, including the authors' own admissions.

**Evidence by area**

| Area | Best small-model evidence | 20B-class reference | Verdict |
|---|---|---|---|
| **Narrow in-domain actions** (NL→filter/formula/query, app actions with preview and undo; the Rust engines compute all numbers) | xLAM-2-3b-fc-r ranked 14th on BFCL v3 (65.11, 2025-04-03), above many larger general models. RL alone gave Bolt-E4B +21 IFBench. Execution-verified SFT dominates (APIGen). | General 20B models are not trained on our schema, grammar or verifier | **Yes, likely**, if we build the verifier-driven data and RL. Must be proven on our held-out in-domain suite at the shipping quant (`evaluation.md`). [OD] |
| **Single-turn function calling** (BFCL v4) | LFM3-1.7B 71.39 [AR/V]; MiniCPM5-2B 66.6 [V] | Granite-4.2-30B 61.39, Granite-4.2-8B 52.39 [V, Granite card] | **Yes on vendor tables.** No independent cross-harness check. |
| **Instruction following** (IFBench) | LFM3 72.45 [AR]; MiniCPM5-2B 66.3 [V] | See `benchmarks-honesty.md` for gpt-oss-20b rows | **Plausible** |
| **Competition math** (AIME) at large budgets | MiniCPM5-2B AIME25 86.5 [V]; VibeThinker-1.5B 74.4 [AR, disputed base] | gpt-oss-20b AIME25 91.7 (high effort) [V] (`benchmarks-honesty.md`) | **Near parity on paper**, but needs 10–30k tokens: 11–44 min per answer on our CPU [OD]. Not shippable. |
| **Math at product budgets** (≤1–4k tokens) | No published data | gpt-oss-20b low effort AIME25 57.5 [V] | **Unknown.** Our product route is different anyway: the model emits a short call and Rust computes. |
| **Knowledge and hard science QA** (GPQA-D, HLE, SimpleQA) | LFM3 GPQA-D 63.37 vs Qwen3.5-9B 80.40 [AR]; VibeThinker authors report a 20–40-point GPQA gap; capacity ~2 bits/param (`architecture-capacity.md`) | gpt-oss-20b GPQA-D 71.5 [V]; MiniCPM5-2B claims 70.2 [V] | **No** in general. The MiniCPM5 claim is unreproduced. Agentic RL raised *abstention*, not knowledge (LFM3 accuracy 11.67 → 7.07). |
| **Long multi-turn agents** (Tau2, SWE-bench, terminal) | Bolt-E4B Tau2 55.10 vs Qwen3.5-4B 75.06; ToolRL 1.5B multi-turn 2.25%; MiniCPM5-2B SWE-V 46.4 [V] vs Granite-4.2-30B 57 [V] | 20–30B models remain clearly ahead | **No** at 2B, except in short, scaffolded, verifier-checked loops. That is how our agent tier should be designed: plan, preview, undo. |

**What would change the answer.** An independent, same-harness evaluation of MiniCPM5-2B or LFM3-1.7B against gpt-oss-20b at fixed short budgets. None was found as of 2026-12-15 (`benchmarks-honesty.md`).

**What we should claim.** "Matches or beats much larger general models *on the app's own tasks*, measured on held-out in-domain tests at the shipped quantisation." Not "beats 20B models in raw intelligence."

---

## 10. Arithmetic (run with `nice -n 19 python3 -I`)

Inputs are numbers quoted from the sources above; the outputs are our derivations [OD]. Script: `work-sota-recipes/scripts/arith.py`.

```text
== Compute ==
SmolLM3 PT GPU-h 221184 cost@$2-3/h 442368 663552
SmolLM3 6ND FLOPs 2.070e+23 implied eff TFLOP/s per GPU 260 MFU vs 989 dense bf16 26%
OLMo3-32B PT GPU-h 1376256 cost@$2/h 2752512
VibeThinker post-train cost @ $2/h 7800
Qwen3 Tab21 RL/OPD GPU-h ratio 9.96
Qwen3-8B RL gain [12.6, 12.7, 2.4, 10.9, 5.7] OPD gain [19.4, 22.7, 4.6, 18.3, 7.7]
  mean RL gain 8.86, mean OPD gain 14.54
== Stage deltas ==
LFM3 avg29 deltas [13.29, 3.32, 2.68] total 19.29 shares [68.9, 17.2, 13.9]
LFM3 BFCLv4 deltas [9.7, 2.26, 0.91]
LFM3 AA-Omni non-halluc deltas [45.78, -0.43, 28.21] accuracy deltas [2.33, -0.33, -4.6]
LFM3 Antidoom AIME25 length reduction 61.2%
Phi-4-mini-reasoning AIME24 deltas (midtrain,FT,DPO,RL) [20.0, 13.3, 6.7, 7.5] total 47.5
Phi-4-mini-reasoning MATH500 deltas (midtrain,FT,DPO,RL) [11.1, 6.4, 4.3, 1.0] total 22.8
Phi-4-mini-reasoning GPQA-D deltas (midtrain,FT,DPO,RL) [5.7, 5.7, 0.7, 3.0] total 15.1
OLMo3-7B Tab22: DPO 2.6, RLVR-only 1.8, DPO+RLVR 4.0 vs SFT 70.1
Tulu3-8B avg deltas SFT->DPO->RLVR [4.1, 0.4]
Gemma2 2B KD vs scratch avg +7.4 (12.3% rel)
When2Call MNM-4B F1 deltas [18.4, 2.9] tool-halluc 16->4.3->1.9 % BFCL AST [-6.2, 2.3] Irrel [26.4, 9.9]
ToolRL Qwen2.5-1.5B BFCLv3 raw->SFT4k->GRPOcold 19.41 40.67 46.2 GRPO over SFT 5.53
Bolt-E4B vs Gemma4-E4B-it IFBench +20.95 ; vs Qwen3.5-4B +4.88
Bolt-E4B vs Gemma4-E4B-it Tau2 +16.60 ; vs Qwen3.5-4B -19.96
Bolt-E4B vs Gemma4-E4B-it BFCL-v3 +2.12 ; vs Qwen3.5-4B -2.44
Bolt-E4B vs Gemma4-E4B-it When2Call-MT +0.46 ; vs Qwen3.5-4B +25.51
Bolt-E4B vs Gemma4-E4B-it IHEval +17.75 ; vs Qwen3.5-4B +24.22
MiniCPM5-2B vs Qwen3.5-2B (vendor): AIME25 +56.9 GPQA-D +24.6 BFCLv4 +23.0 IFEval +9.2
== CPU latency (our derivation; 12-18 tok/s decode, 45-90 tok/s prefill) ==
  decode LFM3 AIME25 pre-Antidoom      31561 tok:  1753.4- 2630.1 s
  decode LFM3 AIME25 post-Antidoom     12254 tok:   680.8- 1021.2 s
  decode Bolt reasoning cap             4096 tok:   227.6-  341.3 s
  decode Bolt non-reasoning cap         1024 tok:    56.9-   85.3 s
  decode tool call 60 tok                 60 tok:     3.3-    5.0 s
  decode thinking 400 tok + call 60      460 tok:    25.6-   38.3 s
  prefill tool schema 2k        2000 tok:   22.2-  44.4 s
  prefill compact schema 600     600 tok:    6.7-  13.3 s
  prefill 8k context            8000 tok:   88.9- 177.8 s
== Training compute tiers for a 2B student (6ND, H100 989 TF dense bf16 at 35% MFU) ==
  SFT 0.54B tok (training.md 2 ep)   FLOPs 6.48e+18  GPU-h        5.2  $         10-        21
  SFT 5B tok                         FLOPs 6.00e+19  GPU-h       48.1  $         96-       193
  mid-train 50B tok                  FLOPs 6.00e+20  GPU-h      481.5  $        963-      1926
  PT from scratch 10T                FLOPs 1.20e+23  GPU-h    96297.4  $     192595-    385189
== Noise ==
  n=30 single-pass SE at p=.5: 9.1 pp, 95% half-width 17.9 pp
  n=198 single-pass SE at p=.5: 3.6 pp, 95% half-width 7.0 pp
```

**Notes on the arithmetic**

1. 35% MFU is optimistic for a 2B model at long sequence lengths. SmolLM3's disclosed run implies 26%, so real SFT GPU-hours are about 1.35× the table. `training.md`'s 80–160 GPU-h for tier 0 includes RL rollouts, evaluations and ablations, which dominate.
2. The AIME and GPQA-D standard errors are for a single pass per item. Averaging 64 samples per item removes sampling noise but not item-selection noise.
3. Latencies assume the decode and prefill speeds given in the task for a ~2B Q4 model on a 4-core CPU. A 6 GB GPU will be much faster; we did not measure it here.

---

## 11. Sources

Primary papers. arXiv ids, read in full text (arXiv HTML) unless marked "abstract" or "via lane copy".

1. Qwen3 Technical Report, 2505.09388 (2025-05): §3.2, §4.5, Tab. 19–22, §4.6 settings.
2. Gemma 2, 2408.00118 (2024-07): Tab. 6–7, via the distillation lane copy.
3. Gemma 3, 2503.19786 (2025-03): §2.2, §4, §5.4, via the distillation lane copy.
4. Gemma 4 technical report, 2607.02770 (2026-07).
5. SmolLM2, 2502.02737 (2025-02): §4.
6. LFM2 Technical Report, 2511.23404 (2025-11-28): §3–4, Tab. 4, 6, 7.
7. LFM3 Technical Report, 2612.00514 (2026-11-30): §5, §7, Tab. 8–12.
8. Phi-4 Technical Report, 2412.08905 (2024-12): pivotal-token DPO.
9. Phi-4-Mini Technical Report, 2503.01743 (2025-03): 5T tokens, function-calling data.
10. Phi-4-Mini-Reasoning, 2504.21233 (2025-04-30): Tab. 1, 3.
11. SambaY / Phi-4-mini-flash-reasoning, 2507.06607 (2025-07): re-measured baselines.
12. MiniCPM4, 2506.07900 (2025-06): §1–3.
13. Nemotron-H, 2504.03624 (2025-04).
14. NVIDIA Nemotron Nano 2, 2508.14444 (2025-08): §2.5, §3.4, §4.
15. Nemotron 3 Nano, 2512.20848 (2025-12): §2–3.
16. Nemotron 3 family overview, 2512.20856 (2025-12).
17. Nemotron 3.5 Bolt, 2611.20771 (2026-11-16): §3, Tab. 3.
18. OLMo 3, 2512.13961 (2025-12-15): Tab. 21–23.
19. Tülu 3, 2411.15124 (2024-11): Tab. 2, §RLVR.
20. Falcon-H1, 2507.22448 (2025-07): §2.3.2, Tab. 15.
21. EXAONE 4.0, 2507.11407 (2025-07): Tab. 2.
22. Nanbeige4-3B, 2512.06266 (2025-12-06).
23. Nanbeige4.1-3B, 2602.13367 (2026-02): abstract and §1.
24. Nanbeige4.2-3B, 2607.22083 (2026-07).
25. VibeThinker-1.5B, 2511.06221 (2025-11).
26. MobileLLM-R1, 2509.24945 (2025-09): Tab. 1, 2, 9.
27. APIGen-MT, 2504.03601 (2025-04): Tab. 1, τ-bench table.
28. ToolACE, 2409.00920 (2024-09).
29. When2Call, 2504.18851 (2025-04): Tab. 3.
30. Nemotron-Research-Tool-N1, 2505.00024 (2025-05).
31. ToolRL, 2504.13958 (2025-04): BFCL v3 table.
32. Ministral 3, 2601.08584 (2026-01-13): abstract via the HF papers API.
33. JustRL, 2512.16649 (2025-12-18): abstract.
34. Yue et al., "Does RL really incentivize reasoning capacity beyond the base model?", 2504.13837 (2025-04-18): abstract.
35. "Reasoning or Memorization? … Data Contamination", 2507.10532 (2025-07-14): abstract.
36. Small Models Struggle to Learn from Strong Reasoners, 2502.12143: via the distillation lane copy.
37. ProRL, 2505.24864: via the distillation lane copy.
38. UltraData tiered data management, 2602.09003 (2026-02-09): abstract.
39. OpenThoughts, 2506.04178: via the distillation lane.

Model cards and blogs, all read 2026-12-15.

40. SmolLM3 blog: raw.githubusercontent.com/huggingface/blog/main/smollm3.md (2025-07-08).
41. huggingface.co/openbmb/MiniCPM5-2B, README "Training Recipe" and evaluation table.
42. huggingface.co/ibm-granite/granite-4.2-3b, README "Training Methodology" and evaluation table (cached in `research/dl/`).
43. huggingface.co/Qwen/Qwen3.5-2B, README (cached in `research/dl/`).
44. huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct, README.

Dataset cards and HF API metadata (licences), all read 2026-12-15.

45. Dataset cards under huggingface.co/datasets/:
    - open-thoughts/OpenThoughts3-1.2M
    - nvidia/OpenMathReasoning
    - nvidia/OpenCodeReasoning-2
    - nvidia/OpenScienceReasoning-2
    - nvidia/Nemotron-Post-Training-Dataset-v1
    - nvidia/Nemotron-Post-Training-Dataset-v2
    - nvidia/Llama-Nemotron-Post-Training-Dataset
    - nvidia/When2Call
    - nvidia/Nemotron-System-User-Instruction-Hierarchy-v1
    - openbmb/UltraData-SFT-Agent-2609
    - openbmb/UltraData-RL-2609
    - allenai/tulu-3-sft-mixture
    - allenai/llama-3.1-tulu-3-8b-preference-mixture
    - HuggingFaceTB/smoltalk2
    - Team-ACE/ToolACE
    - Salesforce/xlam-function-calling-60k
    - Salesforce/APIGen-MT-5k

Internal (read-only)

- `research/base-models.md` (Fact-check)
- `research/training.md` (Fact-check)
- `research/models2026/selection.md` and the dive files
- `intel/distillation.md`
- `intel/benchmarks-honesty.md`
- `intel/architecture-capacity.md`
- `intel/rl-verifiable.md`

**Not verified in this pass**

- Llama 3.2 pruning/KD details (Meta blog not re-fetched).
- Gemma 3n, ERNIE 4.5 0.3B and OLMo 2 1B recipes.
- Qwen3.5 small-model training details (no report exists).
- Code-repository licences (GitHub API not enabled for this session).
- The JustRL II Notion post (not fetched).

---

## Fact-check

*Independent pass, 2026-12-15, by a separate reviewer. The rest of this file was not changed; this section was appended at the end.*

**Method**
- Each load-bearing claim was re-checked against freshly fetched primary text: arXiv HTML converted to text, Hugging Face model cards, HF API metadata for licences and parameter counts, and arXiv abstracts. This was not done against the lane's own cache.
- All arithmetic was re-run with `nice -n 19 python3 -I` (§FC.7).
- Evidence tags follow the file's legend:
  - [AR]: the authors report it in their own harness.
  - [IR]: a different team measured it.
  - [OD]: our derivation.
  - [V]: vendor card with no paper.
- Where a claim could not be confirmed from a primary source, it is marked **unverifiable**.

**Verdict counts (25 claims):** 4 confirmed outright, 6 confirmed with a scope, cost or licence note, 13 corrected, 2 refuted, 0 unverifiable. "Corrected" means the number is right but the reading, attribution or scope is wrong. The two refuted claims are the "unreproduced" MiniCPM5 GPQA-D and the gpt-oss-20b "low effort 57.5".

### FC.1 Verdicts

| # | Claim (where in this file) | Verdict | Primary source checked | What the source actually says / correction |
|---|---|---|---|---|
| V1 | OPD +14.5 mean vs RL +8.9 at ~1/10 GPU-h (§0.2, §2.1, §8 #2) | **confirmed** | 2505.09388 §4.5, Tab. 21 | 8B student only, math and code queries, same off-policy start, one run each [AR]. 5-column means 14.54 vs 8.86; including MMLU-Redux 12.43 vs 7.47; 17,920 / 1,800 = 9.96× GPU-h. **No Tab. 21 data at ≤2B.** OPD also raised pass@64 (AIME24 90.0 → 93.3; AIME25 83.3 → 86.7). RL left pass@64 unchanged (90.0, 83.3). |
| V2 | Gemma 2 2B logit-KD pre-training +7.4 (§0.2, §8 #17) | **confirmed** | 2408.00118 Tab. 6 | Scratch 60.3 vs distilled-from-7B 67.7: 500B tokens, 3-benchmark average [AR]. Pre-training only. |
| V3 | LFM3 mixed RL +13.3 = 69% of the post-SFT gain (§0.2, §2.4) | **confirmed** | 2612.00514 Tab. 12 | 29-score average 30.08 → 43.37 → 46.69 → 49.37. Shares 68.9 / 17.2 / 13.9% [AR, one run]. Liquid harness: vLLM BF16, T = 0.6, top-p 0.95 for every model. |
| V4 | Specialists + MOPD give "+3.3 on top of mixed RL", so use them instead of one mixed run (§3.3, R4, §8 #5) | **corrected** | 2612.00514 Tab. 11–12, §7.4 | +3.32 is the gain of an *extra sequential stage*, not a compute-matched comparison with continuing mixed RL. The paper has no such control. Recovery figures confirmed: tool use 65.12 → teacher 69.16 → student 70.40 (131%); long context 59%. MOPD also raised AIME25 by 18.78 while making AIME25 answers **64% longer** (Fig. 11 text). |
| V5 | Antidoom cut loops 20.5% → 0.4% and AIME25 length 31,561 → 12,254 "even after Antidoom", so 11–17 min per answer (§0.2, §0.4) | **corrected** | 2612.00514 Antidoom subsection; Fig. 11 and length-bonus text | Numbers confirmed [AR], but they come from the **SFT checkpoint**. Mixed RL's length bonus left AIME25 length unchanged (−30% only on GPQA-D, IFBench, MMLU-Pro and MATH-500). MOPD then added +64% on AIME25. The released model's AIME25 length is not reported. Our estimate is ≈20.1k tokens, i.e. **~19–28 min per answer at 12–18 tok/s** [OD]. The §0.4 conclusion gets *stronger*. |
| V6 | When2Call RPO: tool hallucination 16% → 1.9%, F1 +21.3 at 4B (§0.2, §3, §8 #4) | **confirmed, with cost** | When2Call (NAACL 2025) Tab. 3 | MNM 4B: F1 29.7 → 48.1 (SFT) → 51.0 (RPO); hallucination 16 → 4.3 → 1.9% [AR]. Cost: BFCL **v2 Live** AST 57.9 → 54.0 at 4B (−3.9); none at 8B (62.2 → 62.5). The training data were generated with Mixtral 8x22B from BFCL v2 Live and APIGen questions, so they **overlap BFCL Live**: hold BFCL Live out of any eval after training on When2Call. |
| V7 | Bolt: RL alone gave IFBench +21 and IHEval +17.75; 2:1 batches; "hard generation caps (1,024 tokens)" (§0.2–0.3, R1, §8 #7, §9) | **corrected (scope)** | 2611.20771 §3.1, §3.3, Tab. 3; HF API | Deltas confirmed: 63.79 vs 42.84 (+20.95) and 84.79 vs 67.04 [AR, NVIDIA harness]. Scope: Bolt-E4B has **8.0B total parameters** (HF API), so it is not a "≤4B" result. Caps are **4,096 tokens for reasoning and 1,024 for non-reasoning**. Same table: Tau2 55.10 vs Qwen3.5-4B 75.06 (−19.96); BFCL-v3 −2.44. |
| V8 | ToolRL: execution-verified SFT +21.3 BFCL v3 (§8 #1) and "RLVR +5.5 at 1.5B" (§8 #3) | **corrected** | 2504.13958 §4.3, BFCL table | Raw 19.41 → SFT4k 40.67 (+21.26) is right. But "+5.5" is **GRPO cold start from the instruct model** (46.20) minus SFT4k. **RL after SFT** gave 40.93 vs 40.21 (**+0.72**). Multi-turn accuracy 2.25%. SFT also cut irrelevance detection 82.49 → 60.14 (−22.35). This supports RL *instead of* SFT and an SFT mix that includes no-call examples. It does not support "RL after SFT gives +5.5". |
| V9 | Turn-level loss masking (Nanbeige4.2, LFM3, MiniCPM5) and Nanbeige4.2 "66 → 71, action errors −20%" (§0.3, R1, R3, §8 #10–11) | **corrected** | 2607.22083 §3.2.4; 2612.00514; MiniCPM5 card | The practice is confirmed (MiniCPM5 only [V]). No paper isolates its gain, so §8 #10's "+1 to +5" is unmeasured. Nanbeige4.2's 71.0 is the **peak during training on internal "Rapid Validation Tasks"**. The "easy, short tasks first" claim has no table. Evidence: weak. |
| V10 | Phi-4-mini-reasoning stage ablation; rollout DPO +6.7 AIME24 (§2.2, §8 #8, #16) | **confirmed (values), corrected (weight)** | 2504.21233 Tab. 1, 3; 2507.06607 Tab. 4 | Stages 10.0 → 30.0 → 43.3 → 50.0 → 57.5 (T = 0.6, 32K, 3 runs) [AR]. The two distillation stages give 70.1% (AIME24), 76.8% (MATH-500) and 75.5% (GPQA) of the gain. The rollout-DPO step is **2 of 30 problems**, about 0.9 SE of a difference: noise. It should not anchor ledger #8. The same model scores **48.13** AIME24 in SambaY's protocol (64 samples), 9.37 lower than its own paper's 57.5 [IR, same lab]. |
| V11 | OLMo 3 DPO +2.6; Tulu 3 DPO +4.1 and RLVR +0.4 (§1, §3, §8 #8) | **confirmed; table corrected** | OLMo 3 Tab. 22; 2411.15124 Tab. 6 | OLMo 3 7B, one run: 70.1 → 72.7. RLVR after SFT +1.8; after DPO +1.4. More SFT on Qwen3-32B traces hurt (Tab. 21). Tulu 3 8B 60.6 → 64.7 → 65.1 is in **Table 6, not Table 2** (§1 row). |
| V12 | Length-shaping inputs: Mix-Long +8 at 3B; ~5% truncated traces (§3, R1, §8 #9, #13) | **confirmed** | 2502.12143; 2508.14444 §3.4, Fig. 5 | Mix-Long: Qwen2.5-3B-Instruct, >8 points on MATH and AMC, 1:4 long:short, 7.5k MATH problems [AR]. Nemotron Nano 2: ~5% of samples truncated to 1–2k tokens to stop "compensation" under a budget [AR], measured at 9–12B. |
| V13 | SmolLM3: "APO hurt RULER"; a 0.9 / 0.1 soup recovered 128k (§1, R5) | **corrected** | SmolLM3 blog (huggingface.co/blog/smollm3) | The blog traces the RULER loss to the **reasoning mid-training stage**, not APO. The soup fix and the compute (384 H100 × 24 days) are confirmed. |
| V14 | MiniCPM5-2B card: BFCL v4 66.6, AIME25 86.5, IFBench 66.3, SWE-V 46.4 (§0.7, §9) | **confirmed [V], with scope note** | HF card openbmb/MiniCPM5-2B; HF API; 2612.00514 Tab. 12 | Card values match. The model has **2.52B parameters** (HF API), not 2B. Liquid's harness measured lower: BFCL v4 62.65 (−3.95), IFBench 62.08 (−4.22), GPQA-D 65.15 (−5.05) [IR]. |
| V15 | "MiniCPM5 GPQA-D 70.2 is unreproduced"; "no independent cross-harness check" (§0.7, §9) | **refuted** | MiniCPM5 card dagger note; 2612.00514 Tab. 12 | Every GPQA-D cell in the card carries a dagger: "from the official **Artificial Analysis** release", i.e. a third party. Liquid also measured MiniCPM5-2B independently (V14). Independent numbers therefore exist and put it at 65–70 GPQA-D and 62.7 BFCL v4. |
| V16 | LFM3-1.7B BFCL v4 71.39 and IFBench 72.45 (§0.7, §2.4, §9) | **corrected** | 2612.00514 Tab. 12 | BFCL v4 71.39 is the released model [AR]. The released model's IFBench is **73.03**; 72.45 is the mixed-RL checkpoint. |
| V17 | Granite-4.2-30B BFCL v4 61.39 and 8B 52.39 as the "20B-class" reference (§0.7, §9) | **confirmed [V], with scope note** | HF cards for Granite 4.2 3B, 8B and 30B | 3B 52.41 / 8B 52.39 / 30B 61.39; AIME25 78.33 / 86.67 / 89.17; GPQA-D 54.80 / 64.14 / 66.41. 8B and 30B are **dense** (30B = 29.3B). The card's training sections still say "TODO", so there is no recipe to audit. |
| V18 | gpt-oss-20b AIME25 91.7 (high) and GPQA-D 71.5 (§9) | **confirmed, with scope note** | 2508.10925 (model card) | No tools, low / medium / high: AIME25 37.1 / 72.1 / 91.7; GPQA-D 56.8 / 66.0 / 71.5 [V/AR]. It is an MoE: **20.9B total, 3.6B active** (32 experts, top-4), only 1.8× the active parameters of a 2B dense model. |
| V19 | gpt-oss-20b "low effort AIME25 57.5" (§9, math at product budgets) | **refuted** | 2508.10925 | 57.5 is low effort **with tools**. Without tools it is **37.1**. Tools add +20.4 at low effort. That is the strongest published signal for our route of a short call where Rust computes. |
| V20 | "No" on knowledge and hard science QA vs 20B (§0.7, §9) | **corrected** | 2508.10925; MiniCPM5 card; 2612.00514 Tab. 12; 2404.05405 | Holds for factual recall: LFM3 AA-Omniscience accuracy 7.07 and HLE 7.17. Also holds against dense 9B+ (Qwen3.5-9B GPQA-D 80.40). **Does not hold for GPQA-D against the named 20B-class models**: MiniCPM5-2B 70.2 (AA) vs gpt-oss-20b high 71.5 and Granite-4.2-30B 66.41. gpt-oss-20b is also weak at recall (SimpleQA 6.7%, hallucination rate 91.4%). |
| V21 | VibeThinker-1.5B AIME25 74.4 "[AR, disputed base]" (§9) | **corrected** | 2511.06221; 2507.10532 | 2507.10532 found Qwen2.5 contamination on MATH-500, AMC and AIME24, and **used AIME25 as its clean set**. The dispute does not cover AIME25. Authors' own limits: GPQA-D 46.7 and a 20–40-point GPQA gap. Cost $7.8K for 3,900 H800-h. pass@1 over 64 samples at 40k tokens. |
| V22 | xLAM-2-3b-fc-r 14th on BFCL v3 (65.11, 2025-04-03) (§9) | **confirmed, with licence note** | 2504.03601 Tab. 1 | Rank 14, 0.01 behind o3-mini (prompt mode). The model is **CC-BY-NC-4.0** (HF API): usable as evidence, not as a base or teacher. |
| V23 | Licences in §4 | **confirmed, with one provenance gap** | HF API dataset and model metadata (fetched 2026-12-15) | OpenThoughts3 Apache-2.0; xlam-60k CC-BY-4.0 (gated:auto); When2Call CC-BY-4.0; Nemotron post-training and instruction-hierarchy sets CC-BY-4.0; UltraData SFT-Agent/RL Apache-2.0; Tulu 3 preference mix ODC-BY; OpenMathReasoning CC-BY-4.0; **APIGen-MT-5k CC-BY-NC-4.0**. ToolACE is Apache-2.0, but **the model that generated it is not disclosed** in the paper or card, so whether upstream model terms bind its outputs is unverifiable. |
| V24 | Compute and money: 96k H100-h / $190–385k to pre-train; ~480 h mid-train; tier costs (§0.6, §7, §10) | **confirmed / corrected** | Our arithmetic (§FC.7) | 96,297 h and $192.6k–385.2k confirmed. **Tier 1 = $600–2,000** (300–500 h × $2–4), not "~$1–2k". Tier 2 = $1,400–4,800. H100 prices are unverifiable in this pass. Sanity check: SmolLM3 ran at **26.3% MFU** (2.07e23 FLOPs over 221,184 H100-h), so the 35% assumption is optimistic and GPU-h may be ~1.3× higher. |
| V25 | Q4 penalty: base Qwen3.5-2B Tau2 61.48 → 35.85 at Q4_K_M (§8 #14) | **corrected** | `base-models.md` source; 2612.00514 QAD paragraph | Measured **in reasoning mode** on a competitor card's harness; the non-thinking penalty is unmeasured (other lanes already caveat this). Better primary evidence: LFM3 Q4_0 PTQ is −3.9 points vs BF16 on a 4-benchmark average; QAD is −1.4, closing ~64% of the gap [AR]. QAD at Q4_0 beat Q4_K_M by 1.2. |

### FC.2 Corrections to apply, in order of how much they change the plan

1. **§9 math at product budgets: "No published data" is wrong.**
   - gpt-oss-20b at low effort scores 37.1 without tools and 57.5 with tools.
   - Tool-integrated reasoning (TIR) is a published, commercially licensed route. OpenMathReasoning has 1.7M TIR solutions under CC-BY-4.0, and the AIMO-2 winner is 2504.16891.
   - This matches the product rule that Rust computes all figures. See M4.
2. **§0.2 "at ≤4B" is not what two of the three headline examples measured.**
   - Qwen3's OPD result is 8B.
   - Bolt-E4B has 8.0B total parameters.
   - Only Gemma 2 (2B), LFM3 (1.7B) and When2Call (4B) are actually ≤4B.
3. **§8 #3 RLVR: replace "ToolRL +5.5" with "+0.72 after SFT; +5.5 when RL replaces SFT".**
   - In Qwen3 Tab. 21, RL does not move pass@64; OPD does.
   - 2504.13837 reports that RLVR narrows pass@k at large k, whereas distillation adds new capability.
   - Conclusion: RL sharpens what the SFT/OPD checkpoint already has, so the "intelligence" lever is distillation.
4. **§2.4 and R4: MOPD's +3.32 is not evidence against "one longer mixed RL run".** If MOPD matters to the plan, budget one compute-matched A/B: specialists + MOPD vs mixed RL extended by the same GPU-hours.
5. **§0.4: the released LFM3 answers are longer, not shorter.** Use ~20k tokens and ~19–28 min per AIME25 answer on our CPU [OD].
6. **§9 knowledge row: "No" becomes "No for recall and vs dense 9B+; near parity with gpt-oss-20b on GPQA-D (third-party AA)".** Add that int4 cuts knowledge capacity to ~0.7 bit/param (2404.05405 Result 8), so Q4 shipping widens the recall gap.
7. **§9 BFCL row: "no independent cross-harness check" becomes "Liquid's harness measured MiniCPM5-2B at 62.65 (card 66.6)".** It is still above the Granite-4.2-30B card (61.39), but that comparison is itself cross-harness.
8. **R3 length penalty: mark it disputed.**
   - JustRL (2512.16649) reports that explicit length penalties can collapse exploration.
   - LFM3 used a *capped* length bonus that did not shorten AIME25.
   - Make it an A/B, not a default.
9. **Small fixes:**
   - Tulu 3 → Tab. 6.
   - SmolLM3 RULER loss → reasoning mid-train.
   - LFM3 IFBench → 73.03.
   - Bolt caps → 4,096 / 1,024.
   - MiniCPM5-2B → 2.52B parameters.
   - Tier-1 cost → $600–2,000.
   - VibeThinker AIME25 is not "disputed base".

### FC.3 Overclaims found

| # | Where | Overclaim | Why it is too strong |
|---|---|---|---|
| O1 | §2.1, first bullet | "Post-training a small model is a distillation problem, not an RL problem" | One 8B ablation, math and code only, one run, with a 32B/235B same-family teacher. Suggestive at 1–2B, not shown. |
| O2 | §8 #3 | ToolRL "+5.5" cited as RL gain after SFT | It is RL *instead of* SFT. After SFT it is +0.72 (V8). |
| O3 | §0.7, §9 | MiniCPM5 GPQA "unreproduced"; "no independent cross-harness check" | Artificial Analysis and Liquid both measured it (V15). |
| O4 | §9 | "No" on knowledge, applied to GPQA-D | 70.2 (AA) vs 71.5 for gpt-oss-20b (V20). |
| O5 | §9 | VibeThinker AIME25 "disputed base" | The contamination study used AIME25 as its clean set (V21). |
| O6 | §8 #8 | Phi rollout DPO +6.7 as evidence for a preference stage | 2 of 30 problems, ~0.9 SE (V10). |
| O7 | §9 | gpt-oss-20b "low effort 57.5" | That is with tools; without tools it is 37.1 (V19). |
| O8 | §8 #14 | Q4 Tau2 cliff 61.48 → 35.85 stated without context | Reasoning mode, competitor harness (V25). |
| O9 | §3.3, §8 #5 | MOPD "+2 to +5 over a single mixed RL run" | No compute-matched control; two vendor teams; MiniCPM5 is [V] only (V4). |
| O10 | §0.2 | "Largest measured single-stage gains at ≤4B" | Qwen3 and Bolt examples are 8B (FC.2 item 2). |
| O11 | §0.4 | "12,254 tokens even after Antidoom" as the shipped length | SFT checkpoint; the released model is ~1.6× longer (V5). |
| O12 | §7 | Tier 1 "~$1–2k" | Arithmetic gives $600–2,000. With SmolLM3's measured 26% MFU, GPU-h may be ~1.3× higher. |
| O13 | §8 #1 | "+20 to +40 task success" from SFT | Anchored on a raw-model BFCL baseline that is partly a format failure (19.41). The same table shows cold-start RL beating SFT. The range is extrapolation [OD], not a measurement. |
| O14 | §0.7, §9 | "Beat 20B" read as 2B vs 20B | gpt-oss-20b is 3.6B active; per token it is a 1.8× comparison. For knowledge, total parameters matter: ~32 Gbit vs 1.4–4 Gbit (§FC.7 [L]). |

### FC.4 Missed items

| # | Item | Importance | Why it matters |
|---|---|---|---|
| M1 | **Total vs active parameters for "20B-class"** (2508.10925: 20.9B total / 3.6B active; 2404.05405 Result 9: MoE stores knowledge nearly like dense of the same *total* size, ~1.3× lower) | **major** | "Beat 20B" means different things by axis. Reasoning per token: gpt-oss-20b uses only 1.8× our active compute, so near-parity on math is less surprising. Knowledge: it holds ~8× more (32 vs 4 Gbit), so recall parity is not achievable by post-training. |
| M2 | **Int4 knowledge-capacity drop** (2404.05405 Result 8: 0.7 bit/param at int4 GPTQ vs 2 bits at int8) plus LFM3 QAD data (−3.9 → −1.4 points) | **major** | We ship Q4/Q6. Knowledge-heavy answers should use Q6_K or QAD. The §8 #14 evidence should be replaced with these primary numbers. |
| M3 | **Harness variance larger than model gaps** (Qwen3.5-4B IFBench 58.91 NVIDIA vs 38.16 Liquid, Δ 20.75; MiniCPM5 card vs Liquid −4 to −5) | **major** | Every cross-table "beats" in §9 is within harness noise. Only same-harness comparisons, ideally our own, at fixed budgets and the shipping quant, can support a claim. |
| M4 | **Tool-integrated reasoning for math** (2504.16891 OpenMathReasoning: 540K problems, 3.2M CoT + **1.7M TIR** solutions, CC-BY-4.0, AIMO-2 winner, GenSelect; gpt-oss tools +20.4 AIME25 at low effort; rStar-Math 2501.04519 uses code-verified steps) | **major** | This is the published lever for "complex mathematics in a tiny model" at short budgets, and it fits our rule that Rust computes. It is absent from §3, §8 and §9. Proposed ledger rank 2 (FC.5). |
| M5 | **Controls needed before any in-domain "beats 20B" claim** | **major** | Without (a) the same data and recipe on a 7–9B model (e.g. LoRA on Qwen3.5-9B) and (b) a 20B-class model given the same schema, grammar-constrained decoding and few-shot, the comparison is "fine-tuned vs not fine-tuned", not "small vs large". |
| M6 | **RLVR narrows pass@k; distillation adds capability** (2504.13837; Qwen3 Tab. 21 pass@64 unchanged by RL) | **major** | Directly answers "drive intelligence into the model". RL raises reliability (pass@1). New capability comes from the teacher via OPD or SFT. Spend the budget accordingly. |
| M7 | JustRL counter-evidence on length penalties (2512.16649) | minor | Conflicts with R3's default length penalty (FC.2 item 8). |
| M8 | Distillation Scaling Laws (2502.08606) | minor | When a teacher already exists, distillation beats supervised training up to a compute level that grows with student size. This supports R4/R6 and gives a principled way to size the teacher. |
| M9 | GKD (2306.13649) as the origin of on-policy distillation | minor | OPD is a 2023 method, not a 2025–2026 vendor invention. GKD's student-generated-sequence and divergence ablations are the reference for R4 settings. |
| M10 | When2Call data derived from BFCL v2 Live questions | minor | Contamination: hold BFCL Live out after training on it (V6). |
| M11 | ToolACE generator undisclosed | minor | Licence provenance cannot be cleared (V23). |
| M12 | xLAM-2-3b-fc-r is CC-BY-NC | minor | The §9 evidence row cites a model we cannot use (V22). |
| M13 | MiniCPM5-2B is 2.52B parameters | minor | It is 26% larger than the nominal size: memory and latency budgets, and "2B beats" claims (V14). |
| M14 | Nanbeige4.2 66 → 71 is a peak on an internal set | minor | Downgrade ledger #11 to weak (V9). |
| M15 | SFT on tool data cuts irrelevance detection (ToolRL −22.35) | minor | The R1 SFT mix must include no-call and abstain items, not only When2Call later (V8). |
| M16 | MathArena (2505.23281): strong signs of AIME 2024 contamination | minor | Prefer AIME25/HMMT25, MathArena and our own held-out math for any math claim. |

### FC.5 Ranked technique ledger, corrected

This is for a 1–2B model on our in-domain verified tasks, plus the owner's math goal. The gain columns keep §8's ranges where the evidence held and say so where it did not.

| New rank | Technique | §8 rank | Change | Evidence after fact-check |
|---|---|---|---|---|
| 1 | Execution-verified in-domain SFT **including no-call and abstain items** | 1 | keep; add no-call data | Direction strong. The "+20 to +40" is extrapolation; SFT alone costs irrelevance detection (V8). |
| 2 | **Tool-integrated reasoning for math: a short plan, then an engine or code call, then a check; Rust computes** | — | **new** | gpt-oss-20b +20.4 AIME25 with tools at low effort; OpenMathReasoning 1.7M TIR solutions (CC-BY-4.0). Moderate–strong at 7B+; untested at 1–2B at ≤4k tokens. This is the experiment to run. |
| 3 | OPD from a same-tokenizer teacher | 2 | keep | Strong at 8B (V1); moderate at 1–2B. The only stage in Tab. 21 that raised pass@64. |
| 4 | Abstain/clarify RPO (When2Call) | 4 | keep; hold out BFCL Live | Strong (2 sizes), with AST cost at 4B (V6). |
| 5 | Multi-domain RLVR with binary state-checked rewards | 3 | down one | Direction strong. Size after SFT is small (+0.72 ToolRL; Tulu +0.4; OLMo +1.4–1.8). Sharpens pass@1, not pass@k (M6). |
| 6 | Loop/doom removal | 6 | keep | Strong effect, one vendor paper, measured at the SFT stage (V5). |
| 7 | Instruction-hierarchy / injection RL | 7 | keep | Moderate. Evidence is from an 8B-total model (V7). |
| 8 | Length control: caps 1,024 non-reasoning and 4,096 reasoning, 2:1 batches, ~5% truncated traces | 9 | up one; penalty vs bonus disputed | Moderate. JustRL counter-evidence (M7). |
| 9 | QAD/QAT for Q4, and Q6_K for knowledge-heavy paths | 14 | **up five** | LFM3 QAD closes ~64% of the Q4_0 gap; int4 stores ~0.7 bit/param (M2). |
| 10 | Preference stage before RL (delta-learning DPO) | 8 | down two | Moderate: OLMo 3 +2.6 and Tulu +4.1, one run each at 7–8B. Phi +6.7 is noise (V10). |
| 11 | Multi-teacher OPD merge of RL specialists | 5 | **down six** | Weak–moderate. No compute-matched control; two vendor teams (V4). |
| 12 | Turn-level loss masking | 10 | down two | Practice converges; gain unmeasured (V9). |
| 13 | Model merging / soups for regressions | 12 | keep | Weak–moderate (SmolLM3). |
| 14 | Easy/short agentic tasks first | 11 | down three | Weak: a peak on an internal set (V9). |
| 15 | Mix-Long (only if thinking mode ships) | 13 | keep | Moderate (V12). |
| 16 | Agentic mid-training | 15 | keep | Weak at 2B. |
| 17 | Long-CoT-only distillation for competition math | 16 | keep as research-only | Released LFM3 is ~20k tokens per AIME answer (V5). |
| 18 | Pre-training KD / from-scratch pre-training | 17 | keep, excluded | Prohibitive (V24). |

### FC.6 "Beat 20B" (§9), corrected verdicts

| Area | §9 verdict | Corrected verdict |
|---|---|---|
| Narrow in-domain actions | Yes, likely | **Plausible, unproven.** It needs the two controls in M5, measured at the shipping quant on held-out tasks. Without them, any win is "fine-tuned vs not". |
| Single-turn function calling | Yes on vendor tables | **Yes on vendor tables. Shrinks under an independent harness** (MiniCPM5 66.6 → 62.65), still at or above the Granite-4.2-30B card value. LFM3 71.39 is in its own harness. |
| Instruction following | Plausible | Plausible. Harness spread reaches 20.75 points, more than most model gaps (M3). |
| Competition math, large budgets | Near parity on paper | Same, and the 20B-class reference is 3.6B active (M1). Not shippable at ~20k tokens per answer (V5). |
| Math at product budgets | Unknown, no data | **Partly known.** Tools take gpt-oss-20b at low effort from 37.1 to 57.5 on AIME25. No 1–2B data at ≤4k tokens with tools: our experiment (FC.5 rank 2). |
| Knowledge and science QA | No | **No for recall and vs dense 9B+. Near parity on GPQA-D** with gpt-oss-20b (70.2 AA vs 71.5). At Q4 the capacity gap widens: 1.4 vs ~32 Gbit (§FC.7 [L]). |
| Long multi-turn agents | No | **No, confirmed** (Bolt Tau2 −19.96 vs Qwen3.5-4B; ToolRL multi-turn 2.25%). |

**Bottom line of the fact-check.**
- The file's overall direction holds: post-train only, verifier-driven SFT and RL, distillation, and honest "on our tasks" claims.
- Its caution on "beat 20B" is, if anything, slightly too pessimistic on GPQA-D and too optimistic on recall at Q4.
- Its biggest gap is **tool-integrated math**. That is the one published route by which a 1–2B model can plausibly approach 20B-class math *at product budgets*. It is also the lane the owner's "complex mathematics" goal should be measured on.
- No source supports "a 1–2B model beats ~20B models in raw intelligence". The defensible claim stays: "matches or beats much larger general models on the app's own verified tasks, at the shipped quantisation, against a fine-tuned larger-model control."

### FC.7 Arithmetic (re-run: `nice -n 19 python3 -I work-sota-recipes/fc/scripts/fc_arith.py`)

All inputs are copied from the tables named in each block. [OD] throughout.

```
[A] Qwen3 2505.09388 Tab.21 (8B, same off-policy start)
mean gain RL, 5 cols                                           8.86
mean gain OPD, 5 cols                                          14.54
mean gain RL, 6 cols incl. MMLU-Redux                          7.47
mean gain OPD, 6 cols incl. MMLU-Redux                         12.43
GPU-h ratio RL/OPD (17,920 / 1,800)                            9.96

[B] LFM3 2612.00514 Tab.12 29-score average: SFT, mixed RL, MOPD, agentic RL (released)
  mixed RL: +13.29, share of post-SFT gain                     68.9%
  MOPD: +3.32, share of post-SFT gain                          17.2%
  agentic RL: +2.68, share of post-SFT gain                    13.9%
IFBench released (agentic RL col) vs value quoted in §9 (72.45) 73.03 vs 72.45 (72.45 = mixed-RL checkpoint)
AIME25 mean length after Antidoom (SFT stage), tokens          12254
x1.64 (MOPD +64% on AIME25, §7.4 Fig.11 text), no RL change    20097
x0.90 (mixed RL -10% avg) x1.64, illustrative only             18087
  minutes at 18..12 tok/s for 12254 tokens                     11.3 .. 17.0
  minutes at 18..12 tok/s for 18087 tokens                     16.7 .. 25.1

[C] Gemma 2 2408.00118 Tab.6 (2B, 500B tokens, 3-bench avg)
distilled - scratch                                            7.4

[D] Phi-4-mini-reasoning 2504.21233 Tab.3 (AIME24 / MATH500 / GPQA; T=0.6, 32K, 3 runs)
  AIME24: total +47.5, two distillation stages share           70.1%
  MATH500: total +22.8, two distillation stages share          76.8%
  GPQA: total +15.1, two distillation stages share             75.5%
rollout-DPO step AIME24 (+6.7) in problems of 30               2.0

[E] AIME n=30 noise (binomial, p=0.5)
SE one run, pp                                                 9.13
95% half-width one run, pp                                     17.89
SE mean of 3 runs (90 draws; lower bound, ignores problem effects) 5.27
SE of a difference between two 3-run means, pp                 7.45
rollout DPO +6.7 in units of that difference SE                0.90
Phi-4-mini-r AIME24: 57.5 (own, 3 runs) - 48.13 (SambaY 2507.06607 Tab.4, 64 samples) 9.37
  that gap in one-model 3-run SEs                              1.78

[F] Cross-harness gaps (same model, different harness)
Qwen3.5-4B IFBench: NVIDIA Bolt Tab.3 58.91 - Liquid Tab.12 38.16 20.75
MiniCPM5-2B BFCL v4: card 66.6 - Liquid 62.65                  3.95
MiniCPM5-2B GPQA-D (card value is Artificial Analysis): card 70.2 - Liquid 65.15 5.05
MiniCPM5-2B IFBench: card 66.3 - Liquid 62.08                  4.22

[G] ToolRL 2504.13958 BFCL v3 overall, Qwen2.5-1.5B-Instruct
raw 19.41 -> SFT4k 40.67                                       21.26
GRPO cold start 46.20 - SFT4k 40.67 (the '+5.5')               5.53
SFT400+GRPO 40.93 - SFT400 40.21 (RL after SFT)                0.72
irrelevance detection raw 82.49 -> SFT400 60.14                -22.35

[H] When2Call (MNM 4B, Tab.3): base -> SFT -> RPO
F1 SFT gain 48.1-29.7                                          18.40
F1 RPO total 51.0-29.7                                         21.30
F1 RPO over SFT                                                2.90
BFCL v2 Live AST change base->RPO (4B)                         -3.90

[I] Bolt 2611.20771 Tab.3: Bolt - Gemma4-E4B-it / - Qwen3.5-4B
  IFBench                                                      +20.95 / +4.88
  Tau2                                                         +16.60 / -19.96
  IHEval                                                       +17.75 / +24.22
  BFCL-v3                                                      +2.12 / -2.44
  When2Call-MT                                                 +0.46 / +25.51

[J] OLMo 3 Tab.22 (7B, one run): SFT 70.1, +DPO 72.7, +RLVR 71.9, +DPO+RLVR 74.1
DPO over SFT                                                   2.6
RLVR over SFT                                                  1.8
RLVR over DPO                                                  1.4
Tulu 3 8B (Tab.6) SFT 60.6 -> DPO 64.7 -> RLVR 65.1: DPO, RLVR +4.1, +0.4

[K] Compute and money
6ND, 2B x 10T, FLOPs                                           1.200e+23
H100-h at 35% MFU of 989 TF dense BF16                         96,297
US$ at $2..$4/h                                                192,595 .. 385,189
50B-token mid-train, H100-h at 35% MFU                         481
SmolLM3 6ND FLOPs                                              2.070e+23
SmolLM3 H100-h (384 x 24 d)                                    221,184
SmolLM3 achieved TF/s per GPU                                  260
SmolLM3 MFU vs 989 TF                                          26.3%
Tier 1: 300..500 GPU-h x $2..$4                                $600 .. $2,000  (file says ~1k-2k)
Tier 2: 700..1,200 GPU-h x $2..$4                              $1,400 .. $4,800  (file says ~2k-5k)
VibeThinker $7,800 / 3,900 H800-h                              2.00

[L] Knowledge capacity (Physics of LMs 3.3, 2404.05405)
2B dense, 2 bits/param (int8+), Gbit                           4.0
2B dense at int4 GPTQ, 0.7 bit/param, Gbit                     1.4
gpt-oss-20b 20.9B total, MoE ~1.3x below dense, Gbit           32.2
ratio gpt-oss-20b / 2B-int4                                    23.0x
param ratio vs 2B: total 20.9B / active 3.6B                   10.45x / 1.80x
MiniCPM5-2B real size 2.52B vs nominal 2B                      1.26x
```

Notes on the arithmetic:
- AIME SEs assume p = 0.5 and independent draws. The 3-run SE is a lower bound because problem-level effects are ignored.
- The ~20.1k-token released-LFM3 estimate applies MOPD's +64% to the post-Antidoom 12,254 tokens. It assumes no AIME25 length change in mixed RL, which the paper reports for the step-400-to-end window only.
- H100 dense BF16 is taken as 989 TFLOP/s.

### FC.8 Sources checked in this pass (fetched 2026-12-15)

- **Qwen3 Technical Report**, arXiv 2505.09388.
  - §4.5: strong-to-weak distillation.
  - Tab. 21: RL vs OPD at 8B, GPU-hours, pass@64.
- **LFM3 report**, arXiv 2612.00514 (2026-11-30).
  - Tab. 11: MOPD recovery.
  - Tab. 12: stages, competitors, harness note.
  - The Antidoom paragraph: loops, 31,561 → 12,254.
  - The length-bonus paragraph: −30% except AIME25.
  - Fig. 11 text: MOPD +30% mean length, +64% AIME25, +18.78 AIME25.
  - The QAD paragraph: Q4_0 −3.9 vs −1.4.
- **Nemotron 3.5 Bolt**, arXiv 2611.20771 (2026-11-16).
  - §3.1: 2:1 batches, 4,096 / 1,024 caps.
  - §3.3: SFT dropped.
  - Tab. 3.
- **Phi-4-Mini-Reasoning**, arXiv 2504.21233, Tab. 1 and Tab. 3.
- **SambaY / Phi-4-mini-flash-reasoning**, arXiv 2507.06607, Tab. 4.
- **OLMo 3**, arXiv 2512.13961, Tab. 21 and Tab. 22.
- **Tulu 3**, arXiv 2411.15124, Tab. 6.
- **ToolRL**, arXiv 2504.13958, §4.3 BFCL table.
- **Tool-N1**, arXiv 2505.00024: SFT-then-RL vs pure RL.
- **Small Models Struggle to Learn from Strong Reasoners (Mix-Long)**, arXiv 2502.12143.
- **Gemma 2**, arXiv 2408.00118, Tab. 6.
- **Gemma 3**, arXiv 2503.19786, §5.4: teacher size vs horizon.
- **NVIDIA Nemotron Nano 2**, arXiv 2508.14444, §3.4 and Fig. 5.
- **Nanbeige4.2**, arXiv 2607.22083, §3.2.4.
- **gpt-oss-120b and gpt-oss-20b model card**, arXiv 2508.10925: AIME25 and GPQA-D by effort, with and without tools; SimpleQA; MoE shape.
- **Physics of Language Models 3.3**, arXiv 2404.05405: 2 bits/param; Result 8 (int4 0.7); Result 9 (MoE).
- **VibeThinker**, arXiv 2511.06221.
- **Reasoning or Memorization?**, arXiv 2507.10532: AIME25 used as the clean set.
- **MobileLLM-R1**, arXiv 2509.24945, Tab. 2 and Tab. 9.
- **JustRL**, arXiv 2512.16649: abstract, including the length-penalty ablation.
- **Does RL Really Incentivize Reasoning Capacity…**, arXiv 2504.13837 (abstract).
- **AIMO-2 / OpenMathReasoning**, arXiv 2504.16891 (abstract).
- **Distillation Scaling Laws**, arXiv 2502.08606 (abstract).
- **rStar-Math**, arXiv 2501.04519 (abstract).
- **GKD**, arXiv 2306.13649 (abstract).
- **MathArena**, arXiv 2505.23281 (abstract).
- **APIGen-MT**, arXiv 2504.03601, Tab. 1: BFCL v3 snapshot of 2025-04-03, from the lane cache.
- **When2Call**, Tab. 3: values from the lane cache, re-read.
- **Hugging Face model cards and API metadata.**
  - Models:
    - openbmb/MiniCPM5-2B, including the GPQA-D dagger note and the 2.52B parameter count.
    - openbmb/MiniCPM5-15B-A2.5B.
    - ibm-granite Granite 4.2 3B, 8B and 30B cards.
    - openai/gpt-oss-20b.
    - Salesforce/xLAM-2-3b-fc-r (CC-BY-NC-4.0).
    - The Bolt-E4B parameter count.
    - Qwen3.5 0.8B, 2B, 9B and 27B configs (vocabulary 248,320).
    - The LFM3 licence ($10M revenue threshold).
  - Datasets: OpenThoughts3, APIGen-MT-5k, xlam-function-calling-60k, When2Call, the Nemotron sets, UltraData, ToolACE, the Tulu 3 preference mix and OpenMathReasoning.
- **SmolLM3 blog**, huggingface.co/blog/smollm3: 384 H100 × 24 days; RULER loss from reasoning mid-training; 0.9 / 0.1 soup.

**Not verified in this fact-check:**
- H100 rental prices.
- The JustRL II Notion post.
- MiniCPM5's internal ablations (card only).
- Granite 4.2 training details (the card says "TODO").
- Any 1–2B result with tool-integrated math at ≤4k tokens. None was found, and that absence is itself a finding.

---

## Gap-fill

*Written 2026-12-15. This section researches the six **major** omissions listed in FC.4 (M1–M6) from primary sources. Nothing above this line was changed. Where a finding changes an earlier conclusion, the change is stated in GF.0 and applied in GF.7 (ledger) and GF.8 ("beat 20B").*

**Method.**
- Papers were read as arXiv HTML converted to text. Model facts came from Hugging Face API metadata and model cards (README files only; no weights were downloaded).
- Arithmetic is in `work-sota-recipes/gap/scripts/gap_arith.py`, run with `nice -n 19 python3 -I`. Its full output is in GF.9.
- Tags are as at the top of this file: [AR] authors report, [IR] independently reproduced, [OD] our derivation, [V] vendor-only, [U] unverified.
- **Blocked:** the Artificial Analysis website (the network proxy refused the host). Its GPQA methodology is therefore [U]. Allowing that host in the session's network settings would let a later pass check it.

### GF.0 What changes (plain statement)

| # | Finding | Changes what |
|---|---|---|
| 1 | gpt-oss-20b, the usual "20B-class" reference, has 20.91B total but **3.61B active** parameters, ships natively at ~4.25 bits, and needs a 12.8 GiB checkpoint. Against a 2.27B dense model it is a **9.2× memory** gap but only a **1.6× compute-per-token** gap. A dense **4.66B** model (Qwen3.5-4B) already scores above it on 4 of 7 axes in the vendor's own table. The 2B sibling scores **8 to 54 points below** it on every axis in the same vendor's cards. | "Beat 20B" answer: **still no** for a 1–2B in general intelligence, now with numbers from a single harness. **New:** the 1–4B agent tier can plausibly reach gpt-oss-20b on several general axes at ~4B. That ability comes mostly from the base, so we must say so. |
| 2 | At Q4, the loss falls mainly on **instruction following and structured output**, not on GPQA. LFM3-1.7B Q4_0 PTQ: IFStruct −6.6, IFBench −5.1, GPQA −1.0. Quantisation-aware distillation (QAD) recovers 91% of the IFStruct gap and 64–65% of the average gap. Heavily over-trained small models (~21,000 tokens/param) lose more under PTQ. | Ledger: **QAD / shipping-quant choice moves from rank 9 to rank 5** and becomes a release gate. If there is no QAD, ship Q5_K_M/Q6_K. |
| 3 | The same model scored 20.75–21.04 points apart on IFBench in two harnesses. Seed-to-seed pass@1 spread on AIME-style sets is 5–15 points. One AIME item is 3.33 points. | Every cross-table "beats" claim is inside harness noise. We adopt the controls protocol in GF.5 (paired items, ≥10 seeds, sample sizes from a power analysis). |
| 4 | Tool-integrated reasoning (TIR) helps math, **but not in the form FC.5 assumed** at 1.5B. In long, SFT-trained TIR (OpenMath-Nemotron-1.5B), pass@1 is **−9.6 / −9.8** on AIME24/25 versus CoT, and 40% of runs are unfinished at 32k tokens. TIR traces are 1.41× **longer**. The gains come from majority voting, GenSelect, or **RL with execution feedback**: ToRL-1.5B +13.4 AIME24, which is 4 problems; RL-TIR 8B +15 to +16.6. | Ledger rank 2 stays, but it is redefined as **short engine-call reasoning (≤1k tokens, ≤2 calls) trained with SFT then RL on execution rewards**. Long OpenMath-style TIR distillation is research-only. The math target becomes "formula/program correctness at ≤1k tokens on our own set", not AIME. |
| 5 | Published "small beats large" wins compare a fine-tuned small model with an **untuned** large one. Train the same data on a larger model and it wins again: TinyAgent 7B +4.89 over 1.1B; LoRA Land fine-tuned 7B beats fine-tuned 2B on 29/31 tasks; OmniSQL +1.0 / +2.0 from 7B to 14B / 32B. The margin over the untuned large model is small (TinyAgent 1.1B vs GPT-4-Turbo **+0.98**). | "Narrow in-domain: plausible, unproven" stands. The protocol now has concrete sample sizes. A 5-point paired claim needs ~470–1,100 items; a 3-point non-inferiority claim needs ~1,000–1,700. |
| 6 | RLVR raises pass@1 but leaves pass@k flat or lower. Distillation and OPD raise pass@k (Qwen3-8B: OPD +3.3 / +3.4 pass@64 over RL, at 1/10 the GPU hours). Counter-evidence exists: ProRL and edge-of-competence data can expand pass@k. It needs ~16k H100-h (13× our tier-2 ceiling) or a base with headroom. | Budget split: **capability from SFT + OPD; RL for reliability (pass@1, format, abstention)** on edge-of-competence in-domain prompts. Always report pass@k next to pass@1. |

**Net effect on the bottom line.**
- The overall direction of this file and of the fact-check holds: post-train only, verifier-driven, distillation first, honest claims about our own tasks.
- Four concrete changes:
  - QAD becomes a release gate.
  - The math lane becomes short engine-call reasoning measured on our own set.
  - RL is re-scoped to reliability.
  - Any claim must come with the controls in GF.5.
- The "1–2B beats 20B in raw intelligence" answer becomes a **firmer no**, because the evidence now comes from one vendor's own harness.

---

### GF.1 (M1) Total vs active parameters: what "20B-class" actually is

**gpt-oss-20b facts.** Source: gpt-oss model card, arXiv 2508.10925, 2025-08 [AR].

| Item | Value | Where |
|---|---|---|
| Total parameters | 20.91B | Tab. 1 |
| Active per token | 3.61B (unembedding counted, embeddings not) | Tab. 1 |
| Split | MLP 19.12B, attention 0.64B, embed+unembed 1.16B | Tab. 1 |
| Layers / experts / routing | 24 layers, 32 experts, top-4 | §2 |
| Weight format | MoE weights post-trained with quantisation to MXFP4. The card's numeral was lost in HTML conversion; the MX spec gives 4-bit elements + 1 shared 8-bit scale per 32 = **4.25 bits** [OD]. | §2.1 |
| Checkpoint | 12.8 GiB; "runs on systems with as little as 16GB memory" | §2.1 |
| Training compute | 120b used 2.1M H100-h; 20b "almost 10x fewer" | §2 |
| Recall | SimpleQA accuracy **0.067**, hallucination rate 0.914; PersonQA 0.155 / 0.532 | Tab. 9 |
| Authors' own caveat | 20b "lags behind [on knowledge tasks like GPQA] due to its smaller size" | §3 |

**gpt-oss-20b Tab. 3.** pass@1, reasoning effort low / medium / high. "Tools" means a Python and browsing tool set; the table does not say which tool each row used [AR].

| Benchmark | No tools | With tools | Tools − none [OD] |
|---|---|---|---|
| AIME24 | 42.1 / 80.0 / 92.1 | 61.2 / 86.0 / 96.0 | +19.1 / +6.0 / +3.9 |
| AIME25 | 37.1 / 72.1 / 91.7 | 57.5 / 90.4 / 98.7 | +20.4 / +18.3 / +7.0 |
| GPQA-D | 56.8 / 66.0 / 71.5 | 58.0 / 67.1 / 74.2 | +1.2 / +1.1 / +2.7 |
| HLE | 4.2 / 7.0 / 10.9 | 6.3 / 8.8 / 17.3 | +2.1 / +1.8 / +6.4 |
| MMLU | 80.4 / 84.0 / 85.3 | — | — |
| SWE-bench Verified | 37.4 / 53.2 / 60.7 | — | — |

- At high effort the card says gpt-oss-20b uses "over 20k CoT tokens per problem on average for AIME" [AR].
- Per-effort CoT lengths appear only in a figure, so they are [U].

**MoE knowledge capacity.** Physics of LMs Part 3.3, 2404.05405, 2024-04-08 [AR]. The synthetic-biography setup uses GPT-2-style models up to ~0.5B.
- Result 1/5: about **2 bits/param** after 1,000 exposures.
- Result 4: about **1 bit/param** at 100 exposures (rare facts).
- Result 9 (§9): MoE with 32 experts is "nearly fully efficient in storing knowledge". Measured against *total* parameters, peak capacity falls only **1.3×** at 1,000 exposures and **1.5×** at 100 exposures, even with top-1 routing (Remark 9.1).
- Remark 9.2: MoE's weaker results versus dense models of the same total size are not caused by knowledge storage.
- Caveats: these are upper bounds from synthetic data on small GPT-2-style models. Real models sit below them.

**Ratios for us.** [OD], GF.9. Qwen3.5-2B = 2,274,069,824 parameters per HF API, which may include non-text components [U].

| Axis | gpt-oss-20b | Qwen3.5-2B | Ratio |
|---|---|---|---|
| Total parameters (memory, knowledge) | 20.91B | 2.27B | **9.19×** |
| Active parameters (compute per token) | 3.61B | 2.27B | **1.59×** (1.80× against a nominal 2.0B) |
| Knowledge upper bound, 1,000 exposures | 32.2 Gbit (÷1.3) | 4.55 Gbit | 7.07× |
| Knowledge upper bound, 100 exposures | 13.9 Gbit (÷1.5) | 2.27 Gbit | 6.13× |
| Knowledge upper bound, our model at int4 GPTQ (0.7 bit/param) | 32.2 Gbit | 1.59 Gbit | **20.2×** |
| Bytes read per decoded token (memory-bound CPU decode) | 2.57 GB (experts at 4.25 bits, attention/unembedding at Q8_0; split assumed) | 1.38 GB at Q4_K_M; 1.87 at Q6_K; 2.42 at Q8_0 | Our model decodes only **1.86× / 1.38× / 1.06×** faster |
| Resident memory | 12.8 GiB | ~1.38 GB at Q4_K_M | ~10× |

Interpretation [OD]:
1. **On CPU, a "20B" MoE is a memory problem, not a speed problem.** Per token, gpt-oss-20b reads about as many bytes as a 2B dense model at Q8_0. It is out of reach for us as a local sidecar because of its 12.8 GiB footprint, not its decode speed.
2. **"Beating 20B" on reasoning per token means beating a 3.6B-active model.** That is a 1.6× compute gap, which explains why near-parity results on reasoning benchmarks are less surprising than the name suggests.
3. **On stored knowledge the gap is 6–20×**, and no post-training closes it. But the 20B model is itself poor at closed-book recall (SimpleQA 6.7%). Recall is a **retrieval** problem for both models: our local index and Rust engines, not weights.

**The vendor's own comparison.** Qwen cards, [V]. All columns come from Qwen's harness. The gpt-oss-20b column is from the Qwen3.5-4B card. Its effort level is not stated; GPQA 71.5 equals OpenAI's "high" value.
- The Qwen3.5-2B column is from a different card by the same vendor. It is thinking mode with T=1.0, top_p 0.95, top_k 20 and presence_penalty 1.5.
- Comparing across the two cards assumes the same harness [U].

| Benchmark | gpt-oss-20b | Qwen3.5-4B | 4B − 20B | Qwen3.5-2B | 2B − 20B |
|---|---|---|---|---|---|
| MMLU-Pro | 74.8 | 79.1 | +4.3 | 66.5 | −8.3 |
| GPQA-D | 71.5 | 76.2 | +4.7 | 51.6 | −19.9 |
| IFEval | 88.2 | 89.8 | +1.6 | 78.6 | −9.6 |
| IFBench | 65.1 | 59.2 | −5.9 | 41.3 | −23.8 |
| HMMT Feb25 | 76.7 | 74.0 | −2.7 | 22.9 | **−53.8** |
| AA-LCR | 30.7 | 57.0 | +26.3 | 25.6 | −5.1 |
| LiveCodeBench v6 | 74.6 | 55.8 | −18.8 | — | — |

Two more points from the cards:
- Qwen3.5-4B has 4.66B parameters, **1.29× gpt-oss-20b's active count** and 4.49× fewer in total.
- Both Qwen models are Apache-2.0.

So, by vendor claim, "a ~4–5B dense model matches or beats gpt-oss-20b on several general axes" is already true. "A 2B model does" is far from true: −8 to −54 points in the vendor's own harness, before any quantisation.

**What M1 changes.**
- The "beat 20B" question must name the comparator and the axis. "20B" is mostly a statement about memory.
- For the **agent tier (1–4B)**, a ~4B base fine-tuned on our tasks can plausibly sit at or above gpt-oss-20b on GPQA, MMLU-Pro and IFEval-type axes. Most of that is the base's achievement, and it should be presented that way.
- For the **inline tier (0.3–1.5B)** and any 2B model, general parity with gpt-oss-20b is not supported by any source.

### GF.2 (M2) Int4 costs capacity; QAD buys most of it back

**Primary numbers.**

| Source (date) | Setting | Finding [tag] |
|---|---|---|
| Physics 3.3, 2404.05405 (2024-04), Result 8 | GPT-2-style ≤0.5B, synthetic facts, auto_gptq | int8: negligible loss. int4 "reduces their capacity by more than 2x", to ~0.7 bit/param. "For high-quality int4 models, incorporating quantization during training may be necessary" [AR]. Caveats: 2024 GPTQ, not llama.cpp k-quants; small synthetic models. |
| Qwen3 quantisation study, 2505.02214 (2025-05-04), Tab. 4 | Qwen3-1.7B, 5-shot MMLU | FP16 60.0 → AWQ w4g128 52.5 (**−7.5**), GPTQ w4g128 55.7 (**−4.3**); 8-bit ≈ 59.8–59.9 [AR]. Qwen3-0.6B loses ~10% at 4-bit GPTQ vs ~1% at 14B. Qwen3 is more sensitive than LLaMA3 at ≤3 bits [AR]. |
| "Quantization Hurts Reasoning?", 2504.04823 (2025-04-07) | R1-distilled reasoning models | W4A16 / W8A8 are near-lossless on average (≤1%). At 1.5B, 4-bit weight-only costs −2.1% vs −0.4% at 32B; 3-bit −7%. Harder tasks (AIME) degrade up to 4× more than GSM8K [AR]. |
| Low-bit QiD, 2411.17691 (2024-11-26) | Pythia 160M–12B, GPTQ 2/3/4-bit | "Low-bit quantization favors undertrained LLMs"; models trained on more tokens suffer larger degradation [AR]. |
| Scaling Laws for Precision, 2411.04330 (2024-11-07) | Fitted law | PTQ degradation "increases as models are trained on more data, eventually making additional pretraining data actively harmful" [AR]. |
| LFM3, 2612.00514 (2026-12), §12, Tab. 28 | LFM3-1.7B GGUF files, thinking on, T 0.6, top-p 1.0, 32,768 context, measured on MI325X | See next table [AR]. |

LFM3-1.7B, change versus BF16 [AR values; deltas OD]:

| File | Size | GPQA-D | IFBench | IFStruct | MATH-500 | Avg (Δ) |
|---|---|---|---|---|---|---|
| BF16 | 3.47 GB | 62.6 | 74.1 | 93.8 | 96.6 | 81.8 |
| Q8_0 | 1.85 GB | +0.3 | −1.0 | +0.1 | −1.0 | 81.4 (−0.4) |
| Q5_K_M | 1.26 GB | −1.6 | −0.6 | −0.2 | −1.3 | 80.9 (−0.9) |
| Q4_K_M | 1.10 GB | −2.0 | −2.4 | −3.4 | −2.4 | 79.2 (−2.6) |
| Q4_0, PTQ | — | −1.0 | **−5.1** | **−6.6** | −2.8 | 77.9 (−3.9) |
| **QAD-Q4_0** | 1.05 GB | −0.6 | −2.6 | −0.6 | −1.6 | 80.4 (−1.4) |

How the QAD file was made [AR]:
- The student simulates the exact llama.cpp formats: Q4_0 linears, Q6_K tied embedding, activations rounded to Q8_0.
- Gradients pass through the rounding with a straight-through estimator.
- The loss is forward KL over the full vocabulary, computed on the model's own SFT mixture.
- Training ran for 20B tokens.
- Results: QAD-Q4_0 is +1.2 over Q4_K_M and within 0.5 of Q5_K_M (a 20% larger file). On LFM3-VL-2B, QAD closes 83% of the gap.

Interpretation [OD]:
1. **The Q4 loss falls on what our product does.** IFStruct −6.6 and IFBench −5.1 under naive Q4_0, versus GPQA −1.0. GPQA's ±3.45-point standard error at n=198 means its movement is noise. QAD recovers **90.9% of the IFStruct gap** and 65% of the average gap; the paper says "about 64%" from rounded figures.
   - Grammar-constrained decoding will mask part of the *syntactic* loss, but not argument or field choice.
   - How much of IFStruct's loss is syntactic is [U]. We must measure our tool-call accuracy at the shipping quant with grammar on.
2. **Modern small bases are extremely over-trained.** Qwen3-1.7B saw ~36T tokens, about 21,000 tokens/param, ~1,000× the Chinchilla ratio. QiD and precision scaling laws predict larger PTQ damage for exactly these models, consistent with Qwen3-1.7B's −4.3 to −7.5 MMLU drop at 4-bit.
3. **The 20B reference does not pay this tax.** gpt-oss-20b was post-trained *with* MXFP4 quantisation (§2.1). Comparing our PTQ'd Q4 against its native 4.25-bit weights handicaps us unless we also train with quantisation.
4. **Cost.** Our estimate counts 6ND for the student plus 2ND for the teacher forward pass, at 989 TFLOP/s:

   | QAD run (1.7B student) | 35% MFU | 26% MFU |
   |---|---|---|
   | 20B tokens, LFM3 setting | ~218 H100-h | ~294 H100-h |
   | 5B tokens | ~55 H100-h | — |

   Whether 2–5B tokens is enough is **unvalidated** [U].

**What M2 changes.**
- **Shipping-quant policy (new release gate).** Every reported number is measured at the shipping quant. If the tier budget has no QAD, ship Q5_K_M/Q6_K for the agent tier and use Q4 only for the inline tier, with a measured tool-call delta.
- **Per tier:**
  - Tier 0: no QAD; Q5_K_M/Q6_K.
  - Tier 1: a short QAD on the inline-tier model, as an experiment.
  - Tier 2: the full 20B-token QAD for both tiers. It was already listed in tier 2 as "QAT".
- **Ledger:** QAD moves up from rank 9 to rank 5 (GF.7).

### GF.3 (M3) Harness variance is larger than most model gaps

**Same model, different harness** [AR per row; deltas OD]:

| Model, benchmark | Harness A | Harness B | Δ |
|---|---|---|---|
| Qwen3.5-4B IFBench | Qwen card 59.2; NVIDIA Bolt 2611.20771 Tab. 3: 58.91 (BF16, NeMo-Gym, reasoning on) | Liquid LFM3 2612.00514 Tab. 12: 38.16 (vLLM BF16, T 0.6, top-p 0.95) | **+21.04 / +20.75** |
| Qwen3.5-9B IFBench | card 64.5 | Liquid 48.84 | +15.66 |
| Gemma-4-E4B IFBench | NVIDIA 42.84 | Liquid 44.56 | +1.72 (consistent) |
| Qwen3.5-4B BFCL-V4 | card 50.3 | Liquid 55.12 (greedy, ≤32,768 output tokens) | −4.82 (Liquid higher) |
| Qwen3.5-9B BFCL-V4 | card 66.1 | Liquid 62.83 | +3.27 |
| Qwen3.5-4B TAU2 | card 79.9 | NVIDIA 75.06 | +4.84 |
| MiniCPM5-2B BFCL / IFBench / GPQA-D | card 66.6 / 66.3 / 70.2 (GPQA from Artificial Analysis, method [U]) | Liquid 62.65 / 62.08 / 65.15 | +3.95 / +4.22 / +5.05 |

Our hypothesis [OD, U]: the Qwen-family IFBench collapse in Liquid's harness comes from sampling settings. Liquid used T 0.6 with no presence penalty; Qwen recommends T 1.0 with presence_penalty 1.5. The table does not show the cause.

**"A Sober Look at Progress in LM Reasoning"**, 2504.07086, 2025-04-09 [AR, an independent re-evaluation of many published models]:
- Pass@1 standard deviation across 20 seeds is **5–15 points** on small sets; up to 15 on AIME24 and 13 on AMC23. One AIME item is 3.33 points [OD].
- Temperature changes move scores by up to 15 points; top_p by up to 8.
- Hardware alone (five clusters) moves AIME24 by up to 8 points (OpenRS-1.5B) and 6 points (R1-Distill-7B).
- Even back-to-back runs on the same A100 vary: Bespoke-Stratos-7B scored 19.3–23.0.
- Evaluation frameworks (lighteval vs evalchemy) differ by 1–2 points.
- Under standardised evaluation, many RL gains on R1-Distill-1.5B were **"not statistically significant"**, and several RL models dropped on AIME25 (overfitting). SFT-distilled models generalised better.
- They recommend ≥10 seeds and paired, sample-wise tests.

**What M3 changes.**
- No row in §9 or FC.6 that compares numbers across tables can support "beats". The gaps there (1–6 points) are smaller than the harness spread (up to 21 points).
- Only comparisons we run ourselves count: one harness (our Rust sidecar + llama.cpp), fixed sampling, the shipping quant for us and the native format for the comparator, paired items, ≥10 seeds. The full protocol is in GF.5.
- AIME-size sets (n=30, 95% half-width ±17.9 points) cannot support any claim smaller than ~18 points.

### GF.4 (M4) Tool-integrated reasoning for math: what holds at 1–2B

**OpenMathReasoning / AIMO-2 winner.** 2504.16891, 2025-04 [AR].

Data:
- 540K problems.
- 3.2M long-CoT solutions: DeepSeek-R1 2.7M plus QwQ-32B 0.5M, filtered from 5.2M.
- **1.7M TIR solutions** and 566K GenSelect samples. Dataset licence: **CC-BY-4.0**.

How the TIR data was built:
- Stage 0: prompted LIMO-Qwen-32B produced 1.2M generations. Qwen2.5-32B-Instruct filtered them for novel, significant code use, down to 15k samples with ≤2 code blocks.
- QwQ-32B was then fine-tuned on that data and produced 700K → 260K samples.
- An intermediate 14B model generated the final 1.7M.
- The code budget is steered by an in-prompt "remaining executions" counter (1–8).

Training: SFT of Qwen2.5-Math-1.5B/7B and Qwen2.5-14B/32B, 6 epochs on 5.5M samples, then a second SFT on 2.2M hard samples (≥5,000 tokens).

Teacher licences:
- DeepSeek-R1: MIT.
- QwQ-32B: Apache-2.0.
- Qwen2.5-32B-Instruct: Apache-2.0.
- LIMO: MIT per its README; the HF metadata declares no licence [U].
- Released models: OpenMath-Nemotron-1.5B/7B under CC-BY-4.0, on Apache-2.0 Qwen2.5-Math bases.

Tab. 7, max 32,768 output tokens; pass@1 averaged over 64 samples, maj@64 in brackets. Column order was inferred from the HTML parse; check against the PDF [U].

| Model | AIME24 | AIME25 | HMMT-24-25 | HLE-Math |
|---|---|---|---|---|
| R1-Distill-Qwen-1.5B | 26.8 (60.0) | 21.4 (36.7) | 14.2 (26.5) | 2.9 (5.0) |
| OpenMath-Nemotron-1.5B, CoT | **61.6** (80.0) | **49.5** (66.7) | 39.9 (53.6) | 5.4 (5.4) |
| OpenMath-Nemotron-1.5B, TIR | 52.0 (83.3) | 39.7 (70.0) | 37.2 (60.7) | 2.5 (6.2) |
| 1.5B TIR + self-GenSelect (64 samples) | 83.3 | 70.0 | 62.2 | 7.9 |
| OpenMath-Nemotron-7B, CoT / TIR | 74.8 / 72.9 | 61.2 / 57.5 | 49.7 / 54.6 | 6.6 / 7.8 |
| OpenMath-Nemotron-14B, TIR | 76.3 (86.7) | 61.3 (76.7) | 58.6 (70.9) | 9.5 |
| QwQ-32B | 78.1 (86.7) | 66.5 | 55.9 | 9.0 |
| DeepSeek-R1 | 79.1 (86.7) | 64.3 (73.3) | 53.0 (59.2) | 10.5 |

Derived from Tab. 7 and Tab. 8 [OD]:

| Comparison | AIME24 | AIME25 | HMMT | HLE-Math |
|---|---|---|---|---|
| 1.5B, TIR − CoT, pass@1 | **−9.6** | **−9.8** | −2.7 | −2.9 |
| 1.5B, TIR − CoT, maj@64 | +3.3 | +3.3 | +7.1 | +0.8 |
| 7B, TIR − CoT, pass@1 | −1.9 | −3.7 | +4.9 | +1.2 |

- **Unfinished runs within 32k tokens (Tab. 8):**

  | Size | CoT | TIR |
  |---|---|---|
  | 1.5B | 12.23% | **40.31%** (3.3×) |
  | 7B | 10.98% | 16.45% |
  | 14B | 11.13% | 14.06% |

  The authors say smaller models do as well or worse with TIR at pass@1 because more solutions are left unfinished [AR].
- **TIR traces are longer, not shorter.** Tab. 10 (14B Kaggle models):

  | Mode | maj@16 | pass@16 | Mean tokens | Code calls |
  |---|---|---|---|---|
  | CoT | 62.9 | 76.2 | 11,203 | — |
  | TIR | 66.8 | 80.1 | **15,834** (1.41×) | 2.73 |

  Kaggle sandbox: ≤6 code calls, 2 s timeout, first 200 characters of output fed back.
- **A "1.5B beats R1" claim with no control.** 1.5B TIR + GenSelect over 64 samples beats DeepSeek-R1 pass@1 by +4.2 / +5.7 / +9.2. That compares 64 samples plus a selector against a single sample, the kind of mismatch GF.5 exists to catch.

**ToRL.** 2503.23383, 2025-03-30 [AR]. RL (GRPO) directly from the Qwen2.5-Math base with code execution in the loop, greedy evaluation.
- ToRL-1.5B: AIME24 26.7, AIME25 26.7, MATH-500 77.8, average 48.5.
- Qwen2.5-Math-1.5B-Instruct-TIR, the SFT-TIR baseline, averages 41.3 with AIME24 13.3.
- Difference: **+13.4 on AIME24 = 4 problems out of 30** [OD]. That is inside the 5–15-point seed spread from GF.3, so it is suggestive, not decisive.
- ToRL-7B: AIME24 43.3, average 62.1.

**"Understanding Tool-Integrated Reasoning".** 2508.19201, 2025-08-26 [AR].
- Formal result: TIR strictly expands both the empirical and the feasible support under a token budget, because code expresses algorithms compactly.
- Setup: Qwen3-8B, DAPO on 10k problems, 16,384 max tokens.
- Tab. 6, TIR model (RL-trained) vs pure-text Qwen3-8B:

  | Benchmark | pass@1 TIR / text | Δ | pass@256 TIR / text | Δ |
  |---|---|---|---|---|
  | AIME24 | 0.7829 / 0.6331 | **+14.98** | 0.9667 / 0.9000 | +6.67 |
  | AIME25 | 0.6841 / 0.5184 | **+16.57** | 0.9667 / 0.8667 | +10.00 |
  | Omni-MATH-512 | 0.5128 / 0.3585 | +15.43 | — | — |

- **Confound:** they also trained a pure-text RL model (Fig. 1), but Tab. 6 and Fig. 2 compare the RL-trained TIR model with the *untrained* base. The gain mixes RL and tools.
- Gains are largest on "algorithmically friendly" problems.

**rStar-Math.** 2501.04519, 2025-01 [AR].
- A 1.5B policy plus a **7B process preference model**, with MCTS over 8–64 trajectories:

  | Setting | MATH | AIME24 | AMC23 |
  |---|---|---|---|
  | Qwen2.5-Math-1.5B-Instruct | 60.0 | 10.0 | — |
  | rStar-Math, 8 trajectories | 87.8 | 46.7 | 80.0 |
  | rStar-Math, 64 trajectories | 88.6 | 46.7 | 85.0 |

- Round 1 was bootstrapped with DeepSeek-Coder-V2 236B on 10 nodes of 8×H100 for ~2 weeks.
- Caveats:
  - The Qwen2.5 base family is reported contaminated on MATH/AIME24 (2507.10532).
  - Inference needs 8–64 rollouts plus a 7B scorer, which is **not feasible on our CPU budget**. Offline data generation only.

**Latency on the worst-case target CPU** (decode 12–18 tok/s) [OD]:

| Output tokens | Wall-clock |
|---|---|
| 500 | 0.5–0.7 min |
| 1,000 | 0.9–1.4 min |
| 4,000 | 3.7–5.6 min |
| 11,203 (14B CoT, Tab. 10) | 10.4–15.6 min |
| 15,834 (14B TIR) | 14.7–22.0 min |
| 20,000 (gpt-oss-20b high, AIME) | 18.5–27.8 min |
| 64 × 11,203 at 15 tok/s | **13.3 hours** |

**Interpretation [OD].**
1. The published TIR gains come from three things:
   - majority voting or a selector over many samples;
   - **RL with execution feedback** (ToRL; Understanding-TIR);
   - large reasoning budgets (gpt-oss at low effort +20.4 AIME25, shrinking to +7.0 at high effort).
2. **Long, SFT-distilled TIR at 1.5B lowers pass@1.** It is also unusable at our latency.
3. The theoretical result (code compresses computation under a budget) is the reason to keep TIR. It supports the architecture we already have: **the model writes a short formula, query or program, and the Rust engine computes**.
4. The product version is "≤1k output tokens, ≤2 engine calls, then a check". No published 1–2B result exists at that budget. That absence remains a finding.

**What M4 changes.**
- FC.5 rank 2 is kept but **redefined**:
  1. SFT on short engine-call traces in our schema.
  2. RL with execution-checked rewards (answer matches engine ground truth; call parses; ≤2 calls).
  3. Measure on our own held-out set of formula, finance and sheet problems at ≤1k tokens.
- Trace sources with acceptable licences:
  - OpenMathReasoning TIR (CC-BY-4.0) for general math style.
  - gpt-oss-120b/20b (Apache-2.0) as a teacher for short tool-using traces, as Nemotron 3 Nano did.
  - gpt-oss uses a different tokenizer from Qwen, so **SFT on its traces only, not OPD**.
- **Research-only:** long OpenMath-style TIR distillation and rStar-style MCTS + PPM at inference.
- The owner's "complex mathematics" goal is measured as **engine-call correctness**, not AIME pass@1.

### GF.5 (M5) Controls needed before any "beats 20B" claim

**What happened to published "small beats large" claims once a control existed** [AR; margins OD]:

| Claim (source, date) | Headline | What the control shows |
|---|---|---|
| TinyAgent, 2409.00608 (2024-09-01): Mac function-calling planner, 80K synthetic training examples generated by GPT-4-Turbo | TinyAgent-1.1B 80.06% success vs GPT-4-Turbo 79.08%. The 4-bit 1.1B scores 80.35% in a 0.68 GB file. | The margin is **+0.98 points** on the authors' own test set, whose size is not stated [U]; the teacher is the comparator. **Same data on 7B: 84.95% (+4.89 over 1.1B).** |
| LoRA Land, 2405.00732 (2024-04-29): 310 LoRA models, 31 tasks | Fine-tuned models beat GPT-4 by ~10 points on average. | GPT-4 was prompted zero/single-shot, completion-style, with no prompt engineering, and SQL was scored with ROUGE-L. That is "fine-tuned vs not". With the same LoRA recipe, **fine-tuned 7B beat fine-tuned 2B on 29/31 tasks (93.5%)**. |
| OmniSQL, 2503.02240 (2025-03-04): the same 2.5M synthetic examples on 7B/14B/32B | OmniSQL-7B 87.9% on the Spider test set, above GPT-4 + self-consistency (86.6%). | After fine-tuning, size still helps, but less: average greedy 61.2 / 62.2 / 63.2 (**+1.0 / +2.0**). The fine-tuning gain shrinks with size: +8.4 at 7B vs +2.4 at 32B. |
| FLAME, 2301.13779 (2023-01-31): 60M T5 trained only on Excel formulas | Beats Codex-Cushman 12B and Davinci 175B in **10 of 14** repair/completion settings. | Codex was used few-shot, not fine-tuned. Still, it shows a *very* narrow formula domain can be matched by a tiny specialised model, which is relevant to our formula lane. |
| Scaling of fine-tuning, 2402.17193 (2024-02-27): 1B–16B bilingual LLMs | — | Fine-tuning "benefits more from LLM model scaling than pretraining data scaling". The best method is task- and data-dependent. |

Interpretation [OD]:
- When the large model is **fine-tuned on the same data**, it wins again, by a few points in narrow domains (OmniSQL) and on almost every task in broad suites (LoRA Land).
- The honest claim available to a 1–2B model is therefore one of these two:
  - "On our tasks, at our latency and memory, we match or beat an *untuned* 20B-class model given the same tools, schema and grammar". This is plausible.
  - "We are within X points of a same-data 7–9B control". This is the right way to show the size cost.
- "We beat a same-data 20B" is not supported anywhere.

**Controls protocol (required before any public "beats" wording).**

| # | Control | Detail |
|---|---|---|
| C1 | **Same-data size control** | Train the identical recipe on a 7–9B model (LoRA on Qwen3.5-9B is enough). Report our model against it. |
| C2 | **Best-effort large comparator** | gpt-oss-20b (Apache-2.0) at low and medium effort, plus one 20–30B model (e.g. Granite-4.2-30B), given the **same tool schema, the same grammar-constrained decoding, the same few-shot examples and the same retrieved context**. |
| C3 | **One harness** | Our Rust sidecar + llama.cpp. Fixed sampling parameters, published. Our model at the **shipping quant**; comparators at their native or best format. Report both. |
| C4 | **Fixed budgets** | Same max output tokens and thinking budget. Report mean tokens and **wall-clock on the worst-case CPU**. |
| C5 | **Paired items, sized by power** | Two-sided α 0.05, power 0.80 (GF.9). A 10-point difference needs ~116–273 paired items. A 5-point difference needs **~469–1,097**, depending on the discordant rate (0.15–0.35). Non-inferiority within 3 points needs ~1,031–1,718. Unpaired designs need 393–1,570 per arm. Benchmarks of n=30 (AIME) or n=198 (GPQA-D) cannot carry a 5-point claim. |
| C6 | **Seeds** | ≥10 seeds for any sampled metric (2504.07086). Report mean ± sd. Use McNemar or a paired bootstrap, with Holm correction across benchmarks. |
| C7 | **Fresh held-out items** | Items written after the training-data freeze, plus an n-gram contamination check against training data. Hold out BFCL Live if When2Call data is used (FC.4 M10). Prefer AIME25/HMMT25 or our own math over AIME24 (FC.4 M16). |
| C8 | **Pre-registration** | Write the metric, threshold, test and comparator settings down before the run. |
| C9 | **pass@1 and pass@k** | Report pass@1 and pass@8/64, so that RL narrowing (GF.6) is visible. |
| C10 | **Report losses** | Publish the axes where we lose (knowledge, long multi-turn) next to the wins. |

Claim template [OD]:

> "On N held-out [domain] tasks, [model] at [quant] scores X ± s (10 seeds) vs Y for gpt-oss-20b at [effort], same tools, schema and grammar (paired McNemar p = …). A same-data 9B scores Z. On general knowledge it scores below both."

### GF.6 (M6) RLVR narrows pass@k; distillation adds capability

**Primary evidence** [AR]:
- **Yue et al., "Does RL Really Incentivize Reasoning Capacity…?"**, 2504.13837, 2025-04-18, NeurIPS 2025.
  - Across math, code and visual reasoning, RLVR models beat their base at small k, but **the base wins at large k**. The reasoning boundary often *narrows* as training proceeds.
  - The paths RLVR finds are already in the base's distribution.
  - Six RL algorithms perform similarly and all sit well below the base's best-of-k.
  - Distilled models (R1-Distill-Qwen-7B) have pass@k curves "consistently and significantly above" the base.
- **Qwen3 report**, 2505.09388, Tab. 21 (8B; also FC V1). From the same off-policy checkpoint:

  | Stage | pass@64 AIME24 | pass@64 AIME25 | GPU-h |
  |---|---|---|---|
  | RL | 90.0 (unchanged) | 83.3 (unchanged) | 17,920 |
  | OPD | 93.3 | 86.7 | 1,800 |

  - In the text: "reinforcement learning does not lead to any improvement in pass@64 scores".
  - OPD minus RL is **+3.3 / +3.4 at 9.96× less compute** [OD].

**Counter-evidence and limits** [AR]:
- **ProRL**, 2505.24864, 2025-05-30.
  - Prolonged RL on R1-Distill-Qwen-1.5B: >2k steps, KL penalty and reference resets, **~16k H100-h**.
  - It expands pass@128 mainly where the base's pass@128 was low. Where the base is already strong, as in math, the expansion "diminish[es]".
  - 16k H100-h is **13.3× our tier-2 ceiling** [OD].
- **"Interplay of pre-training, mid-training and RL"**, 2512.07783, 2025-12-08, controlled synthetic study.
  - RL gives true pass@128 gains (up to +42%) only with pre-training headroom and RL data at the **edge of competence**.
  - Contextual transfer needs ~1% pre-training exposure (+60%).
  - Mid-training plus RL beats RL alone by +10.8% on out-of-distribution hard tasks.
  - Process rewards reduce reward hacking.
- **"From f(x) and g(x) to f(g(x))"**, 2509.25123, 2025-09-29: RL can teach genuinely new skills by **composing** atomic skills the model already has (synthetic string transforms).
- **Sober Look**, 2504.07086: many RL gains at 1.5B are not statistically significant under standardised evaluation.
- OpenMathReasoning: smaller models needed longer training to benefit.

**Interpretation [OD].**
- RL is the right tool for **reliability**: pass@1, format adherence, abstention, short engine-call policies, and composing skills the model already has.
- New capability comes from the teacher, via SFT on traces and OPD.
- For a 1–2B student with a strong 2026 base, "edge of competence" means prompts where the student's pass@8 is strictly between 0 and 1. Filtering RL prompts that way is common practice (DAPO dynamic sampling) and matches 2512.07783.

**What M6 changes.**

| Tier | Capability spend | RL spend |
|---|---|---|
| 0 | SFT only | 1 short RL run for format and abstention |
| 1 | SFT + OPD (inline tier from agent tier) | Specialists on edge-of-competence in-domain prompts, including the short engine-call experiment from GF.4 |
| 2 | Adds mid-training (the 2512.07783 result supports it) | As tier 1 |

- ProRL-scale RL is **out of scope at every tier**.
- Every RL run reports pass@k next to pass@1 (C9). A falling pass@k is a stop signal.

### GF.7 Ranked technique ledger after gap-fill (delta to FC.5)

| New rank | Technique | FC.5 rank | Change and reason |
|---|---|---|---|
| 1 | Execution-verified in-domain SFT, including no-call and abstain items | 1 | Keep. |
| 2 | **Short engine-call reasoning (≤1k tokens, ≤2 calls): SFT on short traces, then RL with execution rewards** | 2 | **Redefined** (GF.4). Evidence: moderate at 7–8B with RL (+15 to +16.6 pass@1, confounded by training); ToRL 1.5B +13.4 AIME24 (4 items). **Negative** for long SFT-TIR at 1.5B (−9.6 pass@1). Untested at our budget, so it is the key experiment. |
| 3 | OPD from a same-tokenizer teacher | 3 | Keep, with stronger reasoning: the only stage shown to raise pass@k (GF.6). |
| 4 | Abstain/clarify RPO (When2Call) | 4 | Keep. |
| 5 | **QAD to the exact shipping GGUF format; otherwise ship Q5_K_M/Q6_K** | 9 | **Up four** (GF.2). Q4 loss falls on IF and structured output (IFStruct −6.6); QAD recovers 91% of it. A release gate. |
| 6 | Multi-domain RLVR with binary state-checked rewards, on edge-of-competence prompts | 5 | Down one. Re-scoped to reliability; report pass@k (GF.6). |
| 7 | Loop/doom removal | 6 | Down one (displaced). |
| 8 | Instruction-hierarchy / injection RL | 7 | Down one (displaced). |
| 9 | Length control | 8 | Down one (displaced). |
| 10–16 | Preference stage; multi-teacher OPD merge; turn-level masking; merging; easy-first agentic tasks; Mix-Long; agentic mid-training | 10–16 | Unchanged order. |
| 17 | Long-CoT-only distillation, **and long OpenMath-style TIR distillation, and rStar-style MCTS + PPM at inference** | 17 | Research-only. Latency is 10–28 min per answer on target CPU, and 1.5B pass@1 is lower with long TIR. |
| 18 | Pre-training KD / from-scratch pre-training | 18 | Excluded. |
| gate | **Controls protocol C1–C10** (GF.5) | — | **New.** Not a training technique, but no result is reported without it. |

### GF.8 "Beat 20B" verdicts after gap-fill (delta to FC.6)

| Area | FC.6 verdict | Verdict now | Why |
|---|---|---|---|
| Narrow in-domain actions | Plausible, unproven | **Plausible against an untuned 20B; unlikely against a same-data 20B; unproven until C1–C10** | TinyAgent +0.98 over GPT-4-Turbo, but 7B +4.89 over 1.1B on the same data; LoRA Land 29/31; OmniSQL +1/+2 (GF.5). |
| Single-turn function calling | Yes on vendor tables; shrinks under independent harness | Unchanged; **every number is inside a harness spread of 4–5 points (BFCL) and up to 21 points (IFBench)** | GF.3. |
| Instruction following | Plausible | Plausible in bf16. **At Q4 it is the most damaged axis** unless QAD is used. | LFM3 Tab. 28: IFBench −5.1, IFStruct −6.6 (GF.2). |
| Competition math, large budgets | Near parity on paper | **No against gpt-oss-20b at medium/high effort; parity only against low effort, cross-harness; not shippable either way** | A 2B base is −53.8 on HMMT Feb25 in the vendor's own table. A math-specialised 1.5B (49.5 AIME25 CoT) sits between gpt-oss-20b low (37.1) and medium (72.1), in different harnesses. 20k tokens is 18–28 min on our CPU. |
| Math at product budgets | Partly known | **Still unknown at ≤1k tokens. The route is short engine calls trained with RL, not long TIR** | GF.4: long TIR hurts 1.5B pass@1; RL-trained TIR helps (+13.4 at 1.5B, 4 items; +15–16.6 at 8B, confounded). |
| Knowledge and science QA | No for recall; near parity on GPQA-D | **No.** "Near parity" was one model (MiniCPM5-2B), cross-harness, and shrinks to −6.4 under an independent harness. The Qwen3.5-2B base is −19.9. At int4 the capacity upper-bound ratio is ~20×. | GF.1, GF.2, GF.3. Recall goes to retrieval for both models (gpt-oss-20b SimpleQA is 6.7%). |
| Long multi-turn agents | No, confirmed | Unchanged. | — |
| **New: general axes for the ~4B agent tier** | — | **Plausible on GPQA, MMLU-Pro, IFEval and long-context reasoning, mostly inherited from the base; not on IFBench, competition math or code** | Vendor table: Qwen3.5-4B is +4.3 MMLU-Pro, +4.7 GPQA, +1.6 IFEval, +26.3 AA-LCR, but −5.9 IFBench, −2.7 HMMT, −18.8 LCB v6 against gpt-oss-20b. It has 1.29× the active parameters. [V], uncontrolled for harness. |

**Bottom line after gap-fill.**
- **"A 1–2B model beats ~20B models in raw intelligence": no.** The best same-harness evidence (the vendor's own cards) puts a 2B base 8–54 points behind gpt-oss-20b. gpt-oss-20b is itself only a 3.6B-active model with 20B of memory.
- What the evidence supports, in decreasing order of confidence:
  1. A **~4B agent tier** at or above gpt-oss-20b on several general axes, credited to the base.
  2. A 1–2B model that **matches an untuned 20B-class model on our own verified tasks** at the shipping quant, with the same tools and grammar, within a stated gap to a same-data 9B. This needs C1–C10.
  3. **Engine-call math** at ≤1k tokens as the measurable form of "complex mathematics". Unproven, and the experiment to run first.

### GF.9 Arithmetic (`nice -n 19 python3 -I work-sota-recipes/gap/scripts/gap_arith.py`, output verbatim)

```

[G1 parameters (2508.10925 Tab.1; HF API counts)]
gpt-oss-20b total / Qwen3.5-2B (2.27B)                           9.19
gpt-oss-20b active / Qwen3.5-2B                                  1.59
gpt-oss-20b active / nominal 2.0B                                1.80
gpt-oss-20b total / Qwen3.5-4B                                   4.49
Qwen3.5-4B / gpt-oss-20b active                                  1.29
active MoE MLP params (B) = 3.61-0.64-0.58 (assumed split)       2.39

[G1 knowledge-capacity upper bounds, Gbit (2404.05405 R1/R4/R8/R9)]
Qwen3.5-2B dense, 2 bit/param (1000 exposures)                   4.55
Qwen3.5-2B dense, 1 bit/param (100 exposures)                    2.27
Qwen3.5-2B at int4 GPTQ, 0.7 bit/param                           1.59
gpt-oss-20b MoE, 2 bit/param / 1.3 (1000 exposures)              32.17
gpt-oss-20b MoE, 1 bit/param / 1.5 (100 exposures)               13.94
ratio at 1000 exposures (bf16 student)                           7.07
ratio at 100 exposures (bf16 student)                            6.13
ratio vs int4 student (1000-exp teacher bound)                   20.21

[G1 bytes read per decoded token (memory-bound CPU decode)]
MXFP4 bits/param                                                 4.25
gpt-oss-20b, all active at 4.25 bit (GB/token)                   1.92
gpt-oss-20b, experts 4.25 + attn/unembed Q8_0 8.5 (GB/token)     2.57
Qwen3.5-2B dense at Q4_K_M ~4.85 bit (GB/token)                  1.38
  speed ratio 2B Q4_K_M ~4.85 vs gpt-oss mixed (x faster)        1.86
Qwen3.5-2B dense at Q6_K ~6.56 bit (GB/token)                    1.87
  speed ratio 2B Q6_K ~6.56 vs gpt-oss mixed (x faster)          1.38
Qwen3.5-2B dense at Q8_0 8.5 bit (GB/token)                      2.42
  speed ratio 2B Q8_0 8.5 vs gpt-oss mixed (x faster)            1.06
gpt-oss-20b resident checkpoint GiB (card)                       12.8
2B Q4_K_M resident GB (approx)                                   1.38
resident memory ratio                                            9.97

[G1 Qwen3.5-2B (thinking) vs gpt-oss-20b, Qwen cards [V]]
mmlupro: 2B - 20B | 4B - 20B                                     
                                                                 -8.3 | +4.3
gpqa: 2B - 20B | 4B - 20B                                        
                                                                 -19.9 | +4.7
ifbench: 2B - 20B | 4B - 20B                                     
                                                                 -23.8 | -5.9
hmmt: 2B - 20B | 4B - 20B                                        
                                                                 -53.8 | -2.7
ifeval: 2B - 20B | 4B - 20B                                      
                                                                 -9.6 | +1.6
aalcr: 2B - 20B | 4B - 20B                                       
                                                                 -5.1 | +26.3

[G2 LFM3-1.7B Table 28 deltas vs BF16 (GPQA, IFBench, IFStruct, MATH500, avg)]
Q8_0         [0.3, -1.0, 0.1, -1.0]  avg 81.38 (d -0.40)
Q5_K_M       [-1.6, -0.6, -0.2, -1.3]  avg 80.85 (d -0.92)
Q4_K_M       [-2.0, -2.4, -3.4, -2.4]  avg 79.23 (d -2.55)
Q4_0 PTQ     [-1.0, -5.1, -6.6, -2.8]  avg 77.90 (d -3.87)
QAD-Q4_0     [-0.6, -2.6, -0.6, -1.6]  avg 80.42 (d -1.35)
QAD gap closed (avg)                                             65.16
IFStruct gap closed by QAD                                       90.91
SE of GPQA-D (n=198, p=0.62) in pp                               3.45

[G2 QAD cost estimate (6ND student + 2ND teacher fwd), 1.7B x 20B tokens]
H100-h at 35% MFU (989 TFLOP/s bf16 dense)                       218
H100-h at 26% MFU (989 TFLOP/s bf16 dense)                       294
same at 5B tokens, 35% MFU                                       55

[G2 other quantisation numbers]
Qwen3-1.7B MMLU AWQ w4g128 delta                                 -7.5
Qwen3-1.7B MMLU GPTQ w4g128 delta                                -4.3
Qwen3-1.7B tokens/param at 36T tokens                            21,176
Chinchilla-style 20 tokens/param multiple                        1,059

[G3 same model, different harnesses]
Qwen3.5-4B IFBench card - Liquid                                 +21.04
Qwen3.5-4B IFBench NVIDIA - Liquid                               +20.75
Qwen3.5-9B IFBench card - Liquid                                 +15.66
Gemma-4-E4B IFBench Liquid - NVIDIA                              +1.72
Qwen3.5-4B BFCL-V4 Liquid - card                                 +4.82
Qwen3.5-9B BFCL-V4 Liquid - card                                 -3.27
Qwen3.5-4B TAU2 card - NVIDIA                                    +4.84
MiniCPM5 BFCL card - Liquid                                      +3.95
MiniCPM5 IFBench card - Liquid                                   +4.22
MiniCPM5 GPQA AA - Liquid                                        +5.05
one AIME item in pp (n=30)                                       3.33

[G4 OpenMath-Nemotron 1.5B TIR - CoT (Tab.7; AIME24, AIME25, HMMT, HLE-Math)]
pass@1 : [-9.6, -9.8, -2.7, -2.9]
maj@64 : [3.3, 3.3, 7.1, 0.8]
7B pass@1 TIR-CoT: [-1.9, -3.7, 4.9, 1.2]
1.5B TIR+GenSelect(64 samples) - DeepSeek-R1 pass@1: [4.2, 5.7, 9.2, -2.6]
unfinished at 32k: 1.5B TIR / CoT ratio (Tab.8)                  3.30
14B Kaggle tokens TIR / CoT (Tab.10)                             1.41

[G4 wall-clock on worst-case CPU decode 12..18 tok/s (minutes)]
   500 tokens:   0.5 ..   0.7 min
  1000 tokens:   0.9 ..   1.4 min
  4000 tokens:   3.7 ..   5.6 min
 11203 tokens:  10.4 ..  15.6 min
 15834 tokens:  14.7 ..  22.0 min
 20000 tokens:  18.5 ..  27.8 min
64 samples x 11,203 tokens at 15 tok/s (hours)                   13.3

[G4 ToRL and Understanding-TIR]
ToRL-1.5B AIME24 - 1.5B-Instruct-TIR (pp)                        +13.4
  in AIME problems (x30/100)                                     4.0
ToRL-1.5B avg - Instruct-TIR avg                                 +7.2
Understanding-TIR 8B pass@1 TIR - text, AIME24 (pp)              +14.98
Understanding-TIR 8B pass@1 TIR - text, AIME25 (pp)              +16.57
Understanding-TIR 8B pass@1 TIR - text, Omni-MATH-512 (pp)       +15.43
  pass@256 AIME24 (pp)                                           +6.67
  pass@256 AIME25 (pp)                                           +10.00

[G4 gpt-oss-20b tools - no tools (low, medium, high) (Tab.3)]
AIME24   [19.1, 6.0, 3.9]
AIME25   [20.4, 18.3, 7.0]
GPQA-D   [1.2, 1.1, 2.7]
HLE      [2.1, 1.8, 6.4]

[G5 published 'small beats large' claims, margins]
TinyAgent-1.1B (16-bit) - GPT-4-Turbo, success %                 +0.98
TinyAgent-7B - TinyAgent-1.1B (same data)                        +4.89
TinyAgent-1.1B 4-bit - 16-bit                                    +0.29
OmniSQL avg greedy 14B - 7B (same data)                          +1.0
OmniSQL avg greedy 32B - 7B (same data)                          +2.0
OmniSQL-7B FT gain over base                                     +8.4
OmniSQL-32B FT gain over base                                    +2.4
LoRA Land: share of tasks where FT-7B > FT-2B                    93.5%

[G5 binomial SE at p=0.5 (pp) and 95% half-width]
n=30    SE  9.13  half-width 17.89
n=198   SE  3.55  half-width  6.96
n=500   SE  2.24  half-width  4.38
n=1000  SE  1.58  half-width  3.10

[G5 paired (McNemar) items needed, alpha .05 two-sided, power .80]
diff 0.05, discordant 0.15: n = 469
diff 0.05, discordant 0.25: n = 783
diff 0.05, discordant 0.35: n = 1097
diff 0.10, discordant 0.15: n = 116
diff 0.10, discordant 0.25: n = 194
diff 0.10, discordant 0.35: n = 273
unpaired two-proportion, diff 0.05 at p=.5: n per arm = 1570
unpaired two-proportion, diff 0.10 at p=.5: n per arm = 393

[G5 noninferiority: items so that 95% upper bound of (20B - ours) < 3 pp]
discordant 0.15, margin 3 pp, true diff 0: n = 1031
discordant 0.25, margin 3 pp, true diff 0: n = 1718

[G6 Qwen3-8B Tab.21 pass@64 and cost]
OPD - RL pass@64 AIME24                                          +3.3
OPD - RL pass@64 AIME25                                          +3.4
GPU-h ratio RL / OPD                                             9.96
ProRL ~16k H100-h vs tier-2 max 1,200 GPU-h (x)                  13.3
```

Notes on the arithmetic:
- Bits per weight assumed: Q4_K_M ≈ 4.85, Q6_K = 6.5625, Q8_0 = 8.5 (llama.cpp block formats), MXFP4 = 4.25.
- The gpt-oss embedding/unembedding split (0.58B each) is assumed. Real GGUF files of gpt-oss may store attention in other formats [U].
- QAD cost uses the 989 TFLOP/s dense BF16 H100 peak.
- The McNemar sample size is n = (z_α·√p_d + z_β·√(p_d − d²))² / d². Non-inferiority uses n = (z_0.95 + z_0.80)²·p_d / m² with a true difference of 0.

### GF.10 Sources read in this pass (fetched 2026-12-15)

| Source | Date | Used for |
|---|---|---|
| gpt-oss-120b & gpt-oss-20b model card, arXiv 2508.10925 (Tab. 1, 3, 9; §2.1) | 2025-08 | M1 parameters, tools deltas, recall, MXFP4 |
| Physics of Language Models 3.3, arXiv 2404.05405 (Results 1, 4, 5, 7, 8, 9) | 2024-04-08 | M1, M2 capacity bounds |
| Qwen3.5-4B / Qwen3.5-9B / Qwen3.5-2B model cards (HF READMEs) and HF API parameter counts | 2026 | M1 vendor tables [V] |
| An Empirical Study of Qwen3 Quantization, arXiv 2505.02214 (Tab. 4) | 2025-05-04 | M2 |
| Quantization Hurts Reasoning?, arXiv 2504.04823 | 2025-04-07 | M2 |
| Low-Bit Quantization Favors Undertrained LLMs, arXiv 2411.17691 | 2024-11-26 | M2 |
| Scaling Laws for Precision, arXiv 2411.04330 | 2024-11-07 | M2 |
| LFM3 technical report, arXiv 2612.00514 (§12, Tab. 12, Tab. 28) | 2026-12 | M2 QAD, M3 harness |
| NVIDIA Bolt report, arXiv 2611.20771 (Tab. 3) | 2026-11 | M3 harness |
| A Sober Look at Progress in LM Reasoning, arXiv 2504.07086 | 2025-04-09 | M3, M6 |
| AIMO-2 winning solution / OpenMathReasoning, arXiv 2504.16891 (Tab. 6, 7, 8, 10) | 2025-04 | M4 |
| rStar-Math, arXiv 2501.04519 | 2025-01 | M4 |
| ToRL, arXiv 2503.23383 | 2025-03-30 | M4 |
| Understanding Tool-Integrated Reasoning, arXiv 2508.19201 (Tab. 6, Fig. 1–2) | 2025-08-26 | M4 |
| Reasoning or Memorization (Qwen2.5 contamination), arXiv 2507.10532 | 2025-07 | M4 caveat (cited via FC; not re-read) [U] |
| TinyAgent, arXiv 2409.00608 (Tab. 1–2) | 2024-09-01 | M5 |
| LoRA Land, arXiv 2405.00732 (§5) | 2024-04-29 | M5 |
| OmniSQL, arXiv 2503.02240 (§5) | 2025-03-04 | M5 |
| FLAME, arXiv 2301.13779 | 2023-01-31 | M5 |
| When Scaling Meets LLM Finetuning, arXiv 2402.17193 | 2024-02-27 | M5 |
| Does RL Really Incentivize Reasoning Capacity…, arXiv 2504.13837 | 2025-04-18 | M6 |
| Qwen3 technical report, arXiv 2505.09388 (Tab. 21) | 2025-05 | M6 |
| ProRL, arXiv 2505.24864 | 2025-05-30 | M6 counter-evidence |
| Interplay of pre-, mid-training and RL, arXiv 2512.07783 | 2025-12-08 | M6 counter-evidence |
| From f(x) and g(x) to f(g(x)), arXiv 2509.25123 | 2025-09-29 | M6 counter-evidence |
| HF API metadata: OpenMath-Nemotron-1.5B/7B, OpenMathReasoning, LIMO, QwQ-32B, DeepSeek-R1, Qwen2.5-32B-Instruct, gpt-oss-120b, Qwen2.5-Math-1.5B | fetched 2026-12-15 | Licences |

### GF.11 Still unverified or open

- Artificial Analysis GPQA methodology: the host was blocked by the network proxy.
- gpt-oss per-effort CoT lengths: they are in a figure only.
- Which tool each gpt-oss Tab. 3 "with tools" row used.
- TinyAgent test-set size.
- OpenMath Tab. 7 column order (HTML parse).
- LIMO licence: the README says MIT; the HF metadata is empty.
- How much of the Q4 IFStruct loss grammar-constrained decoding removes.
- Whether 2–5B QAD tokens suffice.
- Any 1–2B result with **short (≤1k-token) engine-call math**. None was found; this is the first experiment to run.
