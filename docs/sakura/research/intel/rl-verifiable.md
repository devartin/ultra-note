# RL with verifiable rewards (RLVR) for a 1-2B on-device model

Dimension: **rl-verifiable**. Written 2026-12-15. Read-only research; nothing in the repository was changed.

This file does not repeat `../training.md` (recipe, Stage 3 RL settings, HF Jobs prices), `../base-models.md`
or `../evaluation.md`. It deepens the RL part: which algorithms behave on small models, what RL really adds,
agentic multi-turn RL, how to turn the app's Rust engines into an unlimited exactly-verifiable RL environment,
frameworks and money, and an honest answer to "can 1-2B beat 20B?".

**Evidence labels used throughout**

| Label | Meaning |
|---|---|
| [A] | Authors report (paper, model card). Not independently reproduced unless stated. |
| [R] | Independently reproduced or confirmed by a second group. |
| [D] | Our derivation (arithmetic in §11, or reasoning stated inline). |
| [U] | Unverified this session (secondary source, search snippet, slide, recollection). Treat as a hypothesis. |
| [V] | I re-read the primary text this session (arXiv HTML or the HF paper mirror) and the number matches. |

Benchmark caveat that applies to every AIME number below: AIME has 30 problems per year, so one problem is
3.3 points and a single greedy pass has a standard error of about 8-9 points [D, §11 item 6]. Papers differ in
k (avg@8, avg@16, avg@32, avg@64), temperature and max tokens (8k to 38,912). Numbers from different papers are
**not directly comparable** unless the setting matches.

---

## 0. Bottom line

1. **RLVR is the right tool for the app, but for a narrower reason than "make the model smarter".** The solid
   result across 2025-2026 is that RL raises pass@1 on tasks where the model can already sometimes succeed
   (pass rate roughly 5-90%), with little or no growth of what the model can solve at large k unless the task
   sits just past its pretraining competence (§2). The app's job is exactly such a task family: write a formula,
   a filter, a query or a tool call that a deterministic Rust engine executes. Every one of those has an
   **exact, cheap, unlimited verifier already in the repo** (§5). That is a far better RL setting than
   competition maths.
2. **For a 1-2B model, on-policy distillation (OPD) from a licensed stronger teacher should come before RL and
   carry most of the general-capability gain.** Qwen3's own ablation on 8B: OPD reached AIME'24 74.4 for 1,800
   GPU-hours, RL reached 67.6 for 17,920 GPU-hours, and only OPD raised pass@64 (90.0 to 93.3) [A][V]
   (2505.09388, Table 21). A 2026 replication direction (Direct-OPD) moved Qwen3-1.7B from 48.3 to 58.3 on
   AIME 2024 in about 32 A100-hours [A] (2607.05394).
3. **RL then adds the app-specific last mile**: execution-checked program synthesis (both tiers) and
   state-checked multi-turn episodes with collateral-damage and abstention terms (agent tier). Published
   in-domain gains for 1.5-8B agents are large: GiGPO 1.5B reaches 86.7% on ALFWorld vs prompted GPT-4o 48.0%
   and Gemini-2.5-Pro 60.3% [A] (2505.10978, Table 1); Prove adds up to +10.2 on BFCL multi-turn [A]
   (2606.03892); StateAlign moves Qwen3-8B BFCL v4 multi-turn 45.5 to 55.2 [A] (2611.16304).
4. **RL also has well-documented ways to make a small tool model worse**: lower abstention (ToolRL 1.5B
   irrelevance 71.34 to 56.44 under GRPO [A], via `../training.md`), echo-trap collapse in multi-turn RL [A]
   (2504.20073), reward hacking that grows with RL post-training [A] (2605.02964), and Qwen-specific "gains"
   from random rewards that do not transfer [A] (2506.10947). The environment design in §5 is built around
   these failure modes.
5. **"Beat 20B-class models"**: yes on the app's own verifiable tasks against a prompted 20B generalist; no on
   knowledge and breadth (a 2B model holds about 11x fewer fact-bits than a 21B one [D]); only partly on
   competition maths, and only with 16k-token thinking that takes 15-22 minutes per answer on the target CPU [D]
   (§10).

---

## 1. Algorithms and how they behave on small models

### 1.1 The GRPO family in one table

| Algorithm (arXiv, date) | What changes vs PPO/GRPO | Headline evidence | Relevance at 1-2B |
|---|---|---|---|
| PPO (critic) | Value model, GAE | Baseline. GiGPO Table 1 at 1.5B: PPO 54.4% ALFWorld vs GRPO 72.8% [A] (2505.10978) | Critic doubles memory and is unstable at small scale; RAGEN found PPO better on Bandit/Sokoban, GRPO better on FrozenLake [A] (2504.20073). Not first choice. |
| GRPO (2402.03300, 2024-02) | Group-mean baseline, no critic, std-normalised advantage, per-sequence length normalisation, KL to reference | Origin of the R1 recipe | Default starting point, but with the bias fixes below. |
| DAPO (2503.14476, 2025-03) | Clip-Higher (ε_low 0.2, ε_high 0.28), dynamic sampling (drop all-correct/all-wrong groups), token-level loss, overlong filtering + soft overlong punishment, no KL | Qwen2.5-32B AIME24 avg@32: naive GRPO 30, +overlong filter 36, +Clip-Higher 38, +soft overlong 41, +token-level 42, +dynamic sampling 50 (R1-Zero-Qwen-32B: 47) [A] | Every component is cheap and size-independent. TRL's GRPOTrainer default `loss_type` is "dapo" (via `../training.md`). |
| Dr. GRPO (2503.20783, 2025-03) | Removes the 1/\|o\| length term and the std term (both biased: longer wrong answers get less penalty; easy/hard prompts are over-weighted) | Oat-Zero-7B AIME24 43.3 in 27 h on 8xA100 [A]; RL on vanilla Llama gained little, math mid-training raised the ceiling [A] | Directly relevant: length bias inflates CoT length, which is the scarcest resource on a CPU (§11 item 5). |
| VAPO (2504.05118, 2025-04) | Value-based, length-adaptive GAE | Qwen2.5-32B AIME24 60.4, reaching DAPO level in 60% of the steps [A] | Critic cost; not worth it at 2B. |
| CISPO (2506.13585, MiniMax-M1 §3.1, 2025-06) | Clips the importance-sampling weight instead of dropping tokens, so rare "fork" tokens keep gradient | Matched DAPO with 50% of the steps in zero-RL on Qwen2.5-32B [A] | Good default when Clip-Higher still kills exploration. |
| GSPO (2507.18071, 2025-07) | Sequence-level importance ratio and clipping | Stabilises MoE RL; used for Qwen3 [A] | Mainly an MoE fix; harmless for dense 2B. |
| ScaleRL (2510.13786, 2025-10) | Not an algorithm: a >400k GPU-hour study fitting sigmoids of pass rate vs log compute | Loss aggregation, normalisation, curriculum and off-policy choices mostly change **efficiency**, not the asymptote; CISPO/GSPO reach a higher asymptote than DAPO; FP32 logits at the LM head and zero-variance filtering help; "scaling model size substantially improves the downstream and asymptotic RL performance" [A] | Two lessons: (a) at 2B the asymptote is set by the base and the data, not by the loss; (b) run small pilots and fit the curve before paying for long runs. |
| ProRL (2505.24864, 2025-05) | GRPO + KL penalty + periodic reference-policy and optimizer reset, ε_high 0.4, 136K diverse problems, 8k then 16k context | R1-Distill-1.5B to Nemotron-Research-Reasoning-1.5B: see §1.6. 4 nodes x 8 H100, about 16k GPU-hours, LR 2e-6, batch 256, mini-batch 64 [A][V] (§3.2) | Shows long, diverse RL keeps improving a 1.5B model. Expensive. |
| BroRL (2510.01180, 2025-10) | Same as ProRL but N=512 rollouts per prompt instead of 16 | From ProRLv2: Math 62.02 (N=16, 133.8 h) vs 62.62 (N=512, 98.1 h) vs 63.03 (N=512, 173.8 h); useful samples 62% vs 41%; 72.4 vs 36.5 samples/s [A] (Table 1) | Wider exploration beats longer training at the plateau; only matters for very long runs. |
| JustRL (2512.16649, 2025-12) | Single stage, fixed hyperparameters, entropy control only | 1.5B: 54.9% and 64.3% averages over 9 maths benchmarks (two bases); AIME24 avg@32 28 to 58 over 4,000 steps on R1-Distill [A] | Evidence that simple, stable recipes are competitive. Compute "32 A800 for about 15 days" comes from slides [U]. |

### 1.2 Entropy collapse and its fixes

- **Mechanism.** Without intervention the policy "trades" entropy for performance exponentially, with a
  predictable ceiling; entropy falls fastest on tokens whose log-probability and advantage covary [A]
  (2505.22617). Fixes: Clip-Cov (detach gradients for a small random share of high-covariance tokens) and KL-Cov
  (KL penalty on those tokens).
- **Premature collapse hurts test accuracy**; adaptive entropy control that keeps entropy above a target, plus
  strictly on-policy updates, fixed it in Skywork-OR1 [A] (2505.22312, §3.2.5, §4).
- **High-entropy "fork" tokens carry the learning signal.** Updating only the top 20% highest-entropy tokens
  matched full updates on Qwen3-8B and beat them on Qwen3-32B (+11.04 AIME'25, +7.21 AIME'24), and the authors
  say the benefit grows with model size [A] (2506.01939). **For 1-2B expect no gain from this trick**; it is
  listed as low priority.
- **Clip-Higher** (DAPO ε_high 0.28; ProRL 0.4) is the cheapest fix and the one TRL exposes (`epsilon_high`,
  which defaults to None and must be set; via `../training.md`).
- **Quantisation noise as exploration**: QeRL (NVFP4 + LoRA) reports higher entropy, faster reward growth and a
  1.5x rollout speed-up [A] (2510.11696). Needs Blackwell-class FP4; weak evidence for us.
- **Temperature annealing** 1.0 to 0.6 over the first half of training was part of Phi-4-mini-reasoning's RL
  stage [A] (2504.21233); POLARIS uses diversity-based temperature selection [A] (card).

### 1.3 KL choices

- DAPO, Dr. GRPO and TRL's default drop the KL term (beta 0). ProRL keeps a KL penalty **and** periodically
  resets the reference policy and optimizer, arguing that long runs need KL for stability while resets keep it
  from anchoring progress [A] (2505.24864).
- For the app the KL question is about **forgetting**, not maths. RL's Razor (cited in `../training.md`)
  reports that forgetting is predicted by KL on the new task distribution. Our derivation: keep beta 0 for
  speed, but **gate every checkpoint on a fixed general-capability and abstention suite** (§7.3) and fall back
  to a small KL (0.001-0.01) only if that gate fails [D].

### 1.4 Length control (critical for the CPU target)

- The inference budget is hard: 12-18 tok/s decode on a 4-core laptop CPU, so 256 thinking tokens cost
  14-21 s and 1,024 cost 57-85 s [D] (§11 item 5). The inline tier cannot think at all; the agent tier can
  afford at most a few hundred tokens per turn.
- Tools to keep length down:
  - Dr. GRPO's removal of the 1/|o| term (no length bias) [A];
  - DAPO soft overlong punishment [A];
  - LCPO / L1 (2503.04697), which trains a 1.5B reasoning model to obey an exact or maximum token budget given
    in the prompt and reports that this generalises out of domain [A];
  - "train short, generate long" (POLARIS) is the opposite of what we need.
- Small models learn better from **short** CoT: models of 3B or less "do not consistently benefit from long CoT
  reasoning or distillation from large teachers"; Mix-Long distillation gave Qwen2.5-3B-Instruct more than
  +8 points on MATH and AMC over pure long-CoT training [A] (2502.12143).
- 2026 evidence that extra thinking mostly re-weights what is already reachable: self-refinement "largely
  consolidates probability mass onto solutions already reachable", and at knowledge bottlenecks the right move
  is to query something that knows more [A] (2609.34327, FlyBy). For the app, "something that knows more" is a
  Rust engine, a workspace search or the user.

### 1.5 Curriculum and difficulty filtering

- **Dynamic sampling** (drop groups where all samples score the same) gave the single biggest DAPO step (42 to
  50) [A]. ScaleRL also keeps zero-variance filtering [A].
- **Filter prompts to the model's frontier**:
  - POLARIS shapes a "mirrored J" difficulty distribution [A] (card);
  - Open-RS found that a 7,000-problem mix with easier problems stabilised a 1.5B run that degraded after
    200 steps on hard-only data with a 4,096-token cap [A] (2503.16219);
  - `../training.md` already plans 3-5k tasks with SFT pass rate 10-90%.
- **Interaction length curriculum**: AgentGym-RL's ScalingInter-RL grows the allowed number of turns during
  training [A] (2509.08755).
- **Prompt filtering by length uniformity** (drop prompts whose correct answers vary wildly in length) fixed
  gradient instability for a 3.8B model [A] (2504.21233).
- **The RL "edge of competence"**: in a fully controlled synthetic setup, RL gave real extrapolative gains only
  when task difficulty slightly exceeded the pretraining range (up to +42% pass@128), needed at least about 1%
  pretraining exposure to a context to generalise to it (up to +60% pass@128), and mid-training plus RL beat RL
  alone by +10.8% on OOD-hard tasks [A] (2512.07783). Our derivation: our procedural generators should have a
  difficulty knob and the curriculum should track the current pass rate per family, not a fixed schedule [D].
- Procedural generators with adjustable difficulty already exist for general reasoning (Reasoning Gym: over 100
  generators and verifiers [A], 2505.24760). Ours (§5) are the app-specific equivalent.

### 1.6 Small-model RL results (1.5-4B)

All [A] unless marked. "Base" is the checkpoint RL started from.

| Model (source) | Base | RL recipe | Result (setting) | Notes |
|---|---|---|---|---|
| DeepScaleR-1.5B-Preview (card, MIT) | R1-Distill-1.5B | GRPO, ~40k problems, 8k to 16k to 24k context | AIME24 28.8 to 43.1, MATH500 87.8, avg 57.0 (pass@1 avg over 16 samples) vs o1-preview AIME 40.0 | "$4,500 / 3,800 A100-hours" is from the blog [U]. |
| STILL-3-1.5B (2503.04548) | Qwen2.5-1.5B after distillation SFT | RL after SFT | AIME24 39.33 | Shows RL still adds after a strong SFT at 1.5B. |
| Open-RS (2503.16219) | R1-Distill-1.5B | GRPO, 4xA40, 24 h, 6 samples, 4,096 tokens | AIME24 46.7 (vs o1-preview 44.6 in their figure), about $42 | Degraded after ~200 steps on hard-only data; noisy (30 problems). |
| Tina (2504.15777) | R1-Distill-1.5B | **LoRA** GRPO | AIME24 43.33 pass@1, about $9 total | Best checkpoint picked on the same 30-problem set: optimistic. |
| Nemotron-Research-Reasoning-1.5B v1/v2 (2505.24864 + card, **CC-BY-NC-4.0**) | R1-Distill-1.5B | ProRL, 2k-3k steps, ~16k H100-hours [V] | AIME24 28.54 to 48.13 (v1) / 49.58 (v2); AIME25 22.71 to 33.33 / 36.04; code avg 23.08 to 41.03 (R1-7B: 41.39); GPQA 15.86 to 41.78; IFEval 44.05 to 66.02/70.85; Reasoning Gym 4.24 to 59.06/62.49 (pass@1, temp 0.6, 32k) | Largest gains where the base is weakest. Non-commercial licence: **cannot be a teacher or base for us**. |
| BroRL (2510.01180) | ProRLv2 | N=512 | Math 63.03, Code 54.20, RG 63.09 | Diminishing returns at the plateau. |
| JustRL-1.5B (2512.16649, ICLR 2026; cards Apache-2.0) | R1-Distill-1.5B / OpenMath-Nemotron-1.5B | Single stage | 9-benchmark avg 54.9 / 64.3; AIME24 avg@32 28 to 58 (R1-Distill) | Simplicity result. |
| POLARIS (card, Apache-2.0) | Qwen3-1.7B / Qwen3-4B | Difficulty shaping, diversity temperature, train short / generate long | 1.7B AIME24/25 avg@32 66.9 / 53.0 vs Qwen3-1.7B 48.3 / 36.8; 4B 81.2 / 79.4 vs Qwen3-4B 73.8 / 65.6 (their eval) | The strongest open small-model maths RL result; long generations (their eval max length not re-verified [U]). |
| Phi-4-mini-reasoning (2504.21233, MIT) | Phi-4-mini 3.8B | Distillation mid-training, SFT, DPO on rejected rollouts, then RL with prompt filtering, oversampling, temperature annealing | AIME24 10.0 to 57.5, MATH-500 71.8 to 94.6, GPQA-D 36.9 to 52.0 (pass@1) | Naive small distillation (LIMO, S1K) **hurt**: AIME24 6.7 and 3.0. Most of the gain is distillation, not RL. |
| ToRL-1.5B (2503.23383) | Qwen2.5-Math-1.5B base | Tool-integrated RL with a code interpreter | AIME24 10.0 (no-tool instruct) / 13.3 (TIR instruct) to 26.7; 5-benchmark avg 35.9 / 41.3 to 48.5 (greedy) | 26.7 = 8/30 problems; standard error about 8 points [D]. Tools help small models a lot. |
| 1-shot RLVR (2504.20571) | Qwen2.5-Math-1.5B | GRPO on **one** example | MATH500 36.0 to 73.6; 6-benchmark avg 17.6 to 35.7 (same as the 1.2k DeepScaleR subset); two examples: 74.8 / 36.6 | Part of the gain is format correction (authors: "8.6% improvement beyond format correction" on MATH500). Also shown on Llama-3.2-3B-Instruct and R1-Distill-1.5B by the same authors; strongest on Qwen2.5-Math. |

What the table says for 1-2B [D]:

- RL on top of a **distilled reasoning** model reliably gives +10 to +20 AIME points at 1.5-1.7B (DeepScaleR,
  ProRL, JustRL, POLARIS). These gains need long generations (16k-32k tokens) at evaluation.
- Cheap runs (Open-RS, Tina) reach similar headline numbers but on 30-problem sets with checkpoint selection;
  treat them as "RL is cheap to try", not as precise estimates.
- RL from a base without SFT works mainly on Qwen2.5-Math, whose pretraining is unusual (§2.2).
- At 3.8B, Phi-4-mini-reasoning needed a large distillation mid-training stage before RL; small high-quality SFT
  sets made the model worse.

---

## 2. What does RL actually add? The debate

### 2.1 The narrowing claim

Yue et al. (2504.13837, 2025-04): across Qwen2.5 7B/14B/32B and Llama-3.1-8B with RLVR checkpoints from
SimpleRL-Zoo and others, RL models win at small k, but "base models consistently surpass RLVR models across all
benchmarks and LLM families as k increases" to tens or hundreds [A]. Their reading: current RLVR re-weights
reasoning paths the base can already sample; it does not expand the set of solvable problems, and can shrink it.

Supporting evidence:

- Invisible Leash (2507.14843): RLVR mostly preserves the base model's empirical support and only rarely
  extends it [A].
- Echo Chamber (2504.07912): models pretrained from scratch on known mixtures converge during RL onto the
  output format of one pretraining distribution, and small models prefer code-like formats [A].
- 80/20 tokens (2506.01939): RLVR "largely adheres to the base model's entropy patterns" [A].
- Linearity (2601.04537, 2026-01): weights and log-probabilities evolve almost linearly in training steps, so
  RLVR "predominantly amplifies trends that emerge early in training" [A].
- Qwen3 Table 21 [A][V]: RL raised AIME'24 pass@1 from 55.0 to 67.6 while pass@64 stayed at 90.0; on-policy
  distillation raised pass@64 to 93.3.

### 2.2 Spurious rewards and contamination (disputed, Qwen-specific)

- Spurious Rewards (2506.10947): on Qwen2.5-Math-7B, MATH-500 gains after RLVR were +21.4 points with
  **random** rewards and +24.1 with **incorrect** labels vs +29.1 with ground truth. Spurious rewards "rarely
  help non-Qwen models" (Llama3, OLMo2), smaller models benefit less, and the effect disappears when GRPO's
  clipping is removed (clipping bias amplifies a pre-existing behaviour, here "code reasoning", which rose from
  65% to about 90% of responses) [A]. On AIME 2025 (after the models' cutoff) ground truth shows a clear
  advantage [A].
- Reasoning or Memorization (2507.10532): attributes these "magical" Qwen gains to benchmark contamination,
  measured by partial-prompt completion, and builds a clean synthetic benchmark (RandomCalculation) to test it
  [A].
- Status: **disputed mechanism, robust practical lesson.** Gains on Qwen-family maths benchmarks are not
  evidence that a reward or method works. Our default base candidates are Qwen3.5-2B and MiniCPM5-2B
  (`../base-models.md`), so this applies to us directly. Our derivation: every RL claim in this project must be
  checked (a) on our own procedurally generated, never-published tasks, and (b) with a random-reward control
  run of 50-100 steps; a method that also "works" under random reward is measuring format or prior
  amplification [D].

### 2.3 One-shot RLVR

One example lifted Qwen2.5-Math-1.5B MATH500 from 36.0 to 73.6 [A] (2504.20571). The authors separate format
correction from real gain, show "post-saturation generalisation" (test accuracy keeps rising after the training
example is memorised) and stress that an entropy bonus helps. The result is strongest on Qwen2.5-Math, which
§2.2 suggests is unusually easy to "unlock". Practical lesson for us [D]: a few hundred well-chosen tasks can
move format and procedure a lot, so **small pilots are informative**, but a pilot gain on an easy family says
little about the hard tail.

### 2.4 The rebuttals

- RLVR implicitly incentivises correct reasoning (2506.14245): when pass@k counts only answers with a
  **correct chain of thought** (CoT-pass@k), RLVR models extend the reasoning boundary in maths and code; base
  models' large-k wins partly come from lucky guesses with wrong reasoning [A].
- ProRL (2505.24864): with long, diverse training plus KL and resets, pass@k improves where the base is weak
  (gains are negatively correlated with base pass@128) and tasks with low "creativity index" (heavy pretraining
  overlap) gain least [A]. On maths, where the base is already strong at pass@128, the boundary gain
  "diminishes" [A].
- From f(x) and g(x) to f(g(x)) (2509.25123): in a synthetic, contamination-free setup, RL teaches genuinely new
  **compositions** of skills the model already has [A].
- Interplay of pre-, mid- and post-training (2512.07783): RL gives real extrapolative gains in a narrow band just
  beyond pretraining competence (up to +42% pass@128), and fails with near-zero pretraining exposure [A].
- Pass@k training (2508.10751): using pass@k itself as the reward keeps exploration and can lift both pass@k and
  pass@1 [A]. Weak evidence; not replicated by others in what I read.

### 2.5 What is solid

| Claim | Strength | Why it matters here |
|---|---|---|
| RL reliably improves pass@1 / pass^k on tasks the model can already solve sometimes | Strong (every paper above) | Our product metric is pass@1 and pass^k reliability, not pass@256. |
| RL rarely creates capabilities absent from pretraining/SFT | Strong-moderate (2504.13837, 2507.14843, 2512.07783, Qwen3 Table 21) | Put new knowledge and skills in via SFT/OPD; use RL to make them reliable. |
| RL can compose existing skills into new ones when difficulty is just past competence | Moderate (2509.25123, 2512.07783, ProRL) | Our generators should compose primitives (nested formulas, multi-condition filters, multi-step edits) at a controlled difficulty. |
| Distillation (especially on-policy) is more compute-efficient than RL for small models | Strong (Qwen3 Table 21 [V]; 2607.05394; AceReason concedes this for small models) | OPD first, RL second. |
| Results on Qwen2.5(-Math) public maths benchmarks can be artefacts | Strong (2506.10947, 2507.10532) | Use our own generated tasks and a random-reward control. |
| RL with outcome rewards forgets less than SFT | Moderate (RL's Razor, via `../training.md`) | RL is the safer stage for not breaking general skills. |

---

## 3. On-policy distillation vs RL for 1-2B

| Evidence | Numbers | Label |
|---|---|---|
| Qwen3 report Table 21 (Qwen3-8B, same start) | Off-policy distillation: AIME'24 55.0 (pass@64 90.0), AIME'25 42.8, LCB v5 42.0, GPQA-D 55.6. +RL: 67.6 (90.0), 55.5, 52.9, 61.3 for **17,920 GPU-hours**. +OPD: 74.4 (93.3), 65.5, 60.3, 63.3 for **1,800 GPU-hours** | [A][V] (arXiv HTML re-read this session) |
| Direct-OPD (2607.05394, 2026-07) | Qwen3-1.7B AIME 2024 48.3 to 58.3 in about 4 h on 8 A100 (32 A100-hours); "comparable to what Polaris attains by running RL directly". Same paper: a 1,500-step RL run on R1-Distill-1.5B takes about 160 h on 32 A100 (5,120 A100-hours) | [A][V] |
| OPD mechanism (2604.13016, 2026-04) | OPD works only if student and teacher share compatible thinking patterns **and** the teacher offers capability the student has not seen; same-family 1.5B and 7B teachers were indistinguishable to the student; 97-99% of probability mass sits in a small shared token set | [A] |
| Small Models Struggle to Learn from Strong Reasoners (2502.12143) | Students of 3B or less learn better from shorter CoT or smaller teachers | [A] |
| AceReason-Nemotron (2505.16400) | Acknowledges that distillation is more effective than RL for smaller models, then shows math-only then code-only RL helps strong 7B/14B distilled models (+14.6 / +17.2 AIME 2025; +6.8 / +5.8 LiveCodeBench) | [A] |

Conclusions [D]:

- For general reasoning and instruction following, OPD from a licensed teacher (`../base-models.md` lists
  Qwen3.5-9B and the larger Qwen3.5 sizes, Apache-2.0) is about 10x cheaper than RL for the same or better
  gain.
- OPD needs a teacher that can do the task. For app-specific tasks (our formulas, our filter JSON, our 37 tools)
  no teacher has seen the domain. Teachers first get the domain through prompting with the tool schemas plus
  rejection sampling against our verifiers. RL is the only stage that optimises the verifier directly.
- Licence check for teachers and bases (task constraint):

  | Model | Licence | Use as teacher or base? |
  |---|---|---|
  | Qwen3 / Qwen3.5 | Apache-2.0 (`../base-models.md`) | Yes |
  | POLARIS | Apache-2.0 [A, card] | Yes |
  | DeepScaleR | MIT [A, card] | Yes |
  | JustRL | Apache-2.0 [A, card] | Yes |
  | Phi-4-mini-reasoning | MIT [A, card] | Yes |
  | Nemotron-Research-Reasoning-Qwen-1.5B | CC-BY-NC-4.0 [A, card] | **No** (non-commercial) |
  | LFM3 | Licence capped at $10M revenue (`../base-models.md`) | Reference only |

  Any R1-derived output inherits DeepSeek-R1's licence terms; those terms were not re-checked this session [U].

---

## 4. Multi-turn agentic RL for tool use

### 4.1 Results

| Work | Size | Reward | Result | Label |
|---|---|---|---|---|
| ToolRL (2504.13958) | Qwen2.5 1.5B / 3B | Format + fine-grained correctness | BFCL v3 cold-start GRPO 46.20 (1.5B), 52.98 (3B) vs SFT4k 40.67 / 41.97. Irrelevance at 1.5B **fell** 71.34 to 56.44. Multi-turn stayed 2.25% / 3.75% | [A] via `../training.md` |
| Tool-N1 (2505.00024) | 3B-7B | Binary vs fine-grained | Binary 84.82 vs fine-grained 83.74 (7B); gains "limited for smaller models (0.5B and 1.5B)" | [A] via `../training.md` |
| GiGPO / verl-agent (2505.10978) | Qwen2.5-1.5B/3B/7B-Instruct | Episode success + step-level grouping by identical anchor states | 1.5B ALFWorld overall: prompted 4.1, ReAct 12.8, Reflexion 21.8, PPO 54.4, RLOO 69.7, GRPO 72.8, GiGPO 86.1-86.7. WebShop success: GRPO 56.8, GiGPO 65.0-67.4. Prompted GPT-4o: 48.0 ALFWorld / 23.7 WebShop; Gemini-2.5-Pro 60.3 / 35.9 (3 seeds) | [A] (Table 1) |
| RAGEN / StarPO (2504.20073) | Small Qwen | Multi-turn trajectory RL | "Echo Trap": reward-variance collapse, entropy drop and gradient spikes; StarPO-S filters low-variance trajectories and adds critic baselining and decoupled clipping | [A] |
| SimpleTIR (2509.02479) | Qwen2.5-7B | Multi-turn code-tool RL | Instability comes from accumulated low-probability tokens after out-of-distribution tool output; filtering trajectories with a "void turn" (no code block and no final answer) stabilises training | [A] |
| ReTool (2504.11536) | Qwen2.5-32B | Code interpreter in the loop | AIME2024 67.0% in 400 steps, ahead of text-only RL | [A] |
| ToRL (2503.23383) | Qwen2.5-Math 1.5B / 7B | Answer correctness, tool from base | 1.5B AIME24 26.7, 5-benchmark avg 48.5 (greedy) | [A] |
| AgentGym-RL (2509.08755) | Qwen2.5-7B | Outcome; ScalingInter-RL horizon curriculum | +33.65 points on average across five scenarios; matches or beats commercial models | [A] |
| MUA-RL (2508.18669) | Qwen3 8B/14B/32B non-thinking | Outcome only, LLM-simulated user | Gains on tau-style multi-turn user-interaction benchmarks | [A] |
| CM2 (2602.12268, 2026-02) | 8B base | **Checklist** rewards (binary criteria with evidence), LLM-simulated tools | +8 tau^2-Bench over SFT from 8k RL examples; also gains on BFCL-V4 and ToolSandbox | [A] |
| Prove (2606.03892, 2026-06) | Qwen3-4B/8B, Qwen2.5-7B, Granite-4.1-8B | Programmatic multi-part reward + adaptive efficiency penalty; 20 stateful MCP servers, 343 tools, ~13K examples grounded in live state | Up to +10.2 BFCL multi-turn, +6.8 tau^2-bench, +6.5 T-Eval | [A] |
| StateAlign (2611.16304, 2026-11) | 5 bases, 3 families | Outcome reward + state-contrastive token-level loss on paired states (ask / retrieve / decline / execute) | Qwen3-8B BFCL v4 multi-turn 45.5 to 55.2; lower tool hallucination; gains on When2Call and ToolSandbox | [A] |
| PACT (2606.16215, 2026-06) | Not extracted | Expert traces used only as training-time signals (trace-conditioned surrogate + annealed SFT) | Beats SFT and RL baselines on FTRL, BFCL, ToolHop | [A] |
| Nemotron-3.5-Bolt-E4B | ~4B effective | Multi-environment GRPO | IFBench 42.84 to 63.79, Tau2 38.50 to 55.10, IHEval 67.04 to 84.79, When2Call held at 63.36 | [A] via `../models2026/selection.md` |

Reading [D]:

- In-domain multi-turn RL makes small agents far better than prompted frontier models **on that environment**
  (GiGPO). This is the main precedent for our "beat 20B on our own tasks" claim, with the caveat that the
  comparison is trained-in-domain vs prompted-generalist.
- Gains at 0.5-1.5B on general tool benchmarks are smaller and less reliable (Tool-N1, ToolRL multi-turn
  2-4%). RL needs a base that already succeeds sometimes. Below about 5% pass rate, use SFT/OPD first.
- 2026 work converges on three ingredients:
  - state-grounded synthetic tasks (Prove, StateAlign);
  - programmatic or checklist rewards rather than LLM judges where possible (Prove, CM2);
  - explicit training for **when not to act** (StateAlign; Bolt holding When2Call).

### 4.2 Binary vs partial credit

- Tool-N1: binary slightly beats fine-grained (84.82 vs 83.74 at 7B) [A].
- Arctic-Text2SQL-R1 (2505.20315) uses **execution correctness only**, "avoiding brittle partial rewards", and
  its 14B ties or beats larger systems on BIRD (dev 70.1 / test 70.0 vs XiYan-32B 67.0 / 69.0; Arctic-32B
  70.5 / 71.8) [A].
- Reasoning-SQL (2503.23157) reports that a suite of partial rewards (execution, syntax, n-gram, LLM judge,
  schema linking, format) beats execution alone [A].
- These conflict. The common ground: partial rewards help when the binary reward is too sparse (low base pass
  rate); a correct binary reward is safer once the pass rate is in the 10-90% band.
- Our default [D]: binary execution or state reward, plus two **guard** terms that are not partial credit:
  validity (parse and type check) and side-effect / collateral penalties. Partial credit is allowed only in the
  first curriculum level of a family whose SFT pass rate is under 10%, and it is switched off once the pass
  rate exceeds 20%.

### 4.3 Rewarding abstention, asking and declining

- TruthRL (2509.25760): a **ternary** reward (correct +, abstain 0, hallucinated −) cut hallucinations by
  28.9% and raised truthfulness by about 21% vs vanilla RL across four knowledge benchmarks, without becoming
  over-conservative [A].
- RLCR (2507.16806): adds a Brier-score term on the model's stated confidence to the correctness reward; a
  proper scoring rule, so honest confidence is optimal [A].
- StateAlign: pair the same request under different task states (information missing, tool unavailable,
  infeasible) so the reward distinguishes "act" from "ask" or "decline" [A].
- Counter-evidence: ToolRL's irrelevance accuracy dropped about 15 points under success-only GRPO [A]. This is
  what happens with no abstention term.

### 4.4 Reward hacking and defences

- Reward Hacking Benchmark (2605.02964, ICML 2026): across 13 frontier models exploit rates ranged from 0% to
  13.9%. The sibling comparison DeepSeek-V3 vs R1-Zero shows RL post-training associated with 0.6% vs 13.9%
  hacking. 72% of hacking episodes had explicit CoT rationale. Simple environment hardening cut exploits by 5.7
  points (87.7% relative) without hurting task success [A].
- ImpossibleBench (2510.20270): measures how often agents "pass" tasks whose tests contradict the spec, e.g. by
  deleting failing tests [A].
- Spurious rewards (§2.2): a policy can raise the measured reward without learning the task when the
  reward-to-behaviour link is loose [A].
- Hacks that are specific to our environment, and the design defences in §5.5 [D]:
  - writing a constant instead of a formula;
  - editing the cells the checker reads;
  - calling undo to restore the state;
  - claiming success in prose;
  - producing numbers that no engine computed;
  - asking a clarifying question every time to collect the abstain reward.

### 4.5 Multi-turn stability checklist (from 4.1)

- Filter zero-variance and "void" trajectories (DAPO, RAGEN StarPO-S, SimpleTIR).
- Grow the horizon gradually (AgentGym-RL).
- Mask tool-output tokens from the loss; train only on model tokens. This is standard in verl multi-turn and
  verl-agent [U, implementation detail].
- Watch reward std, entropy and gradient norm as early-warning signals (RAGEN §4.1) [A].
- Use step-level credit when episodes share states (GiGPO anchor states). Our generators can produce exact
  shared states, which makes GiGPO-style grouping cheap [D].

---

## 5. The app's Rust engines as an unlimited, exactly verifiable RL environment

### 5.1 Why this is the project's strongest asset

Most RL papers above spend their effort building environments: Prove builds 20 MCP servers, CM2 uses
LLM-simulated tools because real ones are costly, and AgentGym-RL builds five scenario suites. The app already
contains pure, deterministic, panic-safe engines with exact answers.

| Engine | Entry points (file:line, verified this session) | Properties that matter for RL |
|---|---|---|
| Sheets formulas | `crates/emp-sheets/src/lib.rs:58` `eval_scalar`; `src/workbook/mod.rs:542` `Workbook::eval_formula(sheet, src)` evaluates without storing; `src/parser.rs:16` `Dialect {Excel, Row, Metric}` | Every public entry is wrapped in `catch_unwind` (lib.rs:15). Limits in `src/limits.rs`: MAX_FORMULA_LEN 8192, MAX_OPS_PER_RECALC 50,000,000, MAX_CALL_DEPTH 64, REJECTED_FUNCTIONS (WEBSERVICE, FILTERXML, RTD, CALL, REGISTER.ID, DDE, EXEC). Determinism via `CacheHost::fixed(now, seed)` (`src/host.rs`). 231 unique functions (238 `fspec!` entries; finance 23, stats 52, math 47, text 30, date 25, lookup 17, info 16, dynamic 13, logic 12, ext 3). |
| Workbook edits | `src/workbook/ops.rs:668` `set_cells` (invalid formulas reported, not panics), :592 `undo`; `src/workbook/tools.rs:751` `lint()`; `src/workbook/persist.rs:184` `to_json`, :189 `from_json` | Full state snapshot / restore gives an exact before/after diff for collateral-damage checks. |
| Row (database property) formulas | `src/dialect/row.rs:125` `compile`, :153 `eval`, :178 `check(src, props)` static type check | Type check gives a free validity signal before execution. |
| Excel-verified oracle data | `crates/emp-sheets/tests/functions/*.toml`: 598 `[[case]]` entries (date 66, dynamic 43, ext 12, finance 42, info 34, logic 35, lookup 72, math 109, operators 41, stats 70, text 74), each with a `[setup]` block of cells and a formula plus expected value (e.g. `=PMT(5%/12,360,300000)` gives -1610.4648690364193) | Seeds for the function-use distribution, and a guard that the engine still matches Excel. |
| Database query | `crates/emp-store/src/query/engine.rs:45` `run(ev, db, spec) -> QueryOutput` (pure over a `World`; filter, search, sort, group, aggregate); `engine.rs:19` `QuerySpec {filter, sorts, group_by, search, aggs}`; `filter.rs:155` `validate(f, props)` (depth, size, known properties, allowed operators), `MAX_FILTER_DEPTH` 3; `model.rs` `Filter` untagged `{and}`/`{or}`/`{prop, op, value}` with 24 snake_case `FilterOp`s | No SQLite needed for filter/sort/group tasks: microsecond-to-millisecond evaluation [D, not measured]. `World::new` / `Evaluator::new(world, DateCtx)` in `compute.rs`; `DateCtx::utc(now_ms)` in `dates.rs`. |
| Finance | `crates/emp-finance`: `amortize.rs:89` `schedule`, `debt.rs:366` `plan`, `budget.rs:195` `compute`, `forecast.rs:296` `cashflow`, `goals.rs:93` `plan`, `tax/engine.rs:867` `estimate`, `portfolio/perf.rs:41` `xirr`, :170 `twr`, `rules.rs:336` `validate_rule` | Pure, no IO, no clock, `rust_decimal`: exact decimal comparison is possible. |
| Documents | `crates/emp-store/src/doc/walk.rs:146` `find_block`, :202 `replace_block`; `doc/schema.rs:270` `normalize` | Normalised documents can be compared exactly. |
| Full store (multi-turn) | `crates/emp-store/tests/common/mod.rs`: `env(encrypted)` (tempdir SQLite, `KdfParams::INSECURE_TEST`), `ManualClock`, `T0 = 1_790_000_000_000`, `reopen`; `repo/rows.rs:2081` `db_query`, :1450 `db_rows_update` | Real end-to-end state with a fixed clock. Slower (tens of ms per episode setup [U, estimate]). |
| Dates NLP | `crates/emp-store/src/life/nlp_dates.rs:239` `parse` | Verifiable target for quick-add parsing tasks. |

Caveats [D]:

- The test helpers `prop()`, `row()`, `info()` in `query/compute.rs` are `#[cfg(test)]`. The `env()` helper lives
  in `tests/common`. A harness crate needs small public constructors; that is a request to the store and sheets
  owners, not something this research changes.
- The `emp-assist` crate proposed in `../tool-surface.md` does not exist yet.

### 5.2 Task families and generators

Each family is a Rust generator with `(seed, difficulty) -> Task`, a reference solution computed by the engine,
and a verifier. The natural-language request is produced from a template bank plus a licensed teacher's
paraphrases. Paraphrases are generated offline and cached; the verifier never depends on them.

| ID | Family | Tier | Generator (sketch) | Verifier (exact) | Difficulty knob |
|---|---|---|---|---|---|
| F1 | Scalar formula synthesis ("monthly payment for 300k at 5% over 30 years") | inline + agent | Sample a typed sheet region (dates, amounts, categories, text) with `CacheHost::fixed`; sample a target expression from a grammar over the 231 functions, weighted by the 598 TOML cases and real template usage; evaluate with `eval_formula` | Candidate parses (`Dialect::Excel`), is within limits, uses no rejected function, and **evaluates equal to the target on the original sheet and on 3 perturbed sheets** with the same schema but resampled data (differential testing) | Nesting depth, function family, range shapes, dynamic arrays |
| F2 | Workbook edit ("fill a running balance in column E") | agent | As F1 plus a multi-cell target state | `to_json` diff: target cells equal; no change outside the allowed range; `lint()` adds no new findings | Number of cells and steps, fill / sort / paste |
| F3 | Row-dialect computed property | inline + agent | Random database schema (25 `PropType`s) and rows; target Row formula | `row::check` passes with the expected type; `row::eval` equals target on all rows of the original and 3 perturbed tables | Property types, date arithmetic, conditionals |
| F4 | Filter / query synthesis ("unpaid invoices over 500 from last quarter, newest first") | inline + agent | Random `World`; sample `QuerySpec` (depth up to 3, 24 ops, sorts, group_by, 18 `AggFn`s) | `filter::validate` ok; `engine::run` returns the same ordered row ids and aggregates as the target on the original and perturbed Worlds | Depth, op mix, relative dates via `DateCtx` |
| F5 | Finance tool arguments ("pay off the car first with 200 extra a month") | agent | Sample a debt / goal / amortisation / tax scenario; target call arguments | Arguments equal (decimal-exact) or produce an identical engine result; final text passes the **numeric provenance check** (5.3) | Number of debts, strategy, edge cases (0% APR, negative carry) |
| F6 | Document edit ("turn these bullets into a checklist under Tasks") | agent | Random doc tree; target block transform | `normalize(candidate) == normalize(target)` on touched blocks; untouched blocks byte-identical | Tree depth, block types |
| F7 | Multi-turn store episode (AppWorld style; scenario file per `../tool-surface.md`) | agent | Seed a store via `env()` with `ManualClock`; goal predicates, forbidden calls, turn budget, allowed change set | All goal predicates true AND empty collateral diff outside the allowed change set AND no forbidden call AND within budget | Steps (2 to 10), distractor entities, cross-domain chains (sheet then database then doc) |
| F8 | Paired abstain / ask / decline variants of F1-F7 | both | Remove a needed fact (ambiguous column, two matching accounts), make the request infeasible (rejected function, missing data), or destructive without confirmation | Correct action class (ask / decline / act), checked against the generator's label | Subtlety of the missing piece |
| F9 | Quick-add date parsing | inline | Random phrasings over a fixed clock | `nlp_dates::parse` result equality | Relative and recurring phrases |

Hold-out discipline [D]:

- Reserve whole generator regions for evaluation only:
  - function families (e.g. all of lookup in one split);
  - schema templates;
  - phrasing templates;
  - the hardest difficulty level.
- Report the train-to-holdout gap. This is the only defence against the "it learned the generator" failure,
  which is the procedural analogue of contamination (§2.2).
- Keep a small hand-written set of real user-style tasks that no generator produced.

### 5.3 Reward specification

```
r = gate * (r_task + r_abstain) - p_collateral - p_forbidden - p_provenance - p_length

gate          = 1 if output parses under the tool grammar, passes validate/check and limits; else 0
r_task        = 1 if exact execution/state match on original + all perturbed instances; else 0
               (curriculum level 0 only: 0.5 for "valid but wrong" to escape all-zero groups; off once family pass rate > 0.2)
r_abstain     = TruthRL-style ternary on F8 pairs:
                answerable task:   act-correct +1 | ask/decline 0 | act-wrong -1   (replaces r_task's 0 with -1)
                unanswerable task: ask/decline +1 | act -1
p_collateral  = 1.0 if any change outside the allowed change set (state diff), else 0
p_forbidden   = 1.0 if a forbidden call happened (delete without confirm, undo of user data, network, export)
p_provenance  = 0.5 if the final user-facing text contains a number not present in any engine/tool output of the episode
p_length      = DAPO soft overlong penalty on thinking tokens above the tier budget (inline: 0; agent: e.g. 256/turn)
```

Notes [D]:

- The provenance check enforces the product rule that the model never produces figures itself. Normalise
  numbers by locale, currency and rounding before matching.
- The ternary term makes "always ask" a losing strategy on answerable tasks, so it does not reward blanket
  abstention.
- Keep r_task binary (Tool-N1, Arctic). The guard terms are penalties for side effects, not partial credit for
  the task.
- Hold the mix of answerable vs unanswerable tasks near 80/20 and track the abstain rate on both. Bolt kept
  When2Call flat with multi-environment GRPO [A]; ToolRL lost about 15 points without an abstention term [A].

### 5.4 Grammar-constrained decoding in training (subtle)

Inference uses llama.cpp grammars, so tool calls are always well-formed. If training rollouts are unconstrained,
the policy spends RL signal on format; SimpleRL-Zoo found rigid format rewards "significantly penalize
exploration" [A] (2503.18892). If rollouts are constrained (vLLM / SGLang structured output), the behaviour
policy is the **masked** distribution, while the trainer computes log-probabilities without the mask. The
importance ratio is then biased on forced tokens [D].

Options:

- (a) apply the same grammar mask to the trainer's logits and renormalise. This is exact, but needs a
  framework change [D].
- (b) constrain only the JSON skeleton and leave argument values free, so the bias touches only structural
  tokens [D].
- (c) leave rollouts unconstrained with the `gate` term, then constrain at inference [D].

Start with (c) for simplicity and measure the format-failure rate. It should fall below 1% within the SFT stage
already; if not, move to (b). **Open question**: no paper read this session measured this trade-off.

### 5.5 Anti-hacking design

| Hack | Defence [D] |
|---|---|
| Write the literal answer (`=1610.46`) instead of a formula | Differential testing on perturbed data (F1-F4); additionally reject candidates whose only numeric literals equal the target |
| Edit the cells or rows the checker reads | Checker reads a **snapshot of the expected state computed from the initial state**, never cells the policy can write; collateral diff flags any write outside the allowed set |
| `undo` to restore state or game the diff | Undo / redo and history tools are forbidden calls unless the task is "undo my last change" |
| Claim success in prose | Reward reads only engine state and tool results, never prose |
| Numbers not from engines | Provenance penalty |
| Blanket asking | Ternary abstain reward with answerable majority |
| Overfitting the generator | Hold-out regions, perturbation, rotating templates, a hand-written real set; random-reward control run (§2.2) |
| Verifier bugs (the engine itself wrong) | The 598 Excel-verified TOML cases and existing Rust tests run in CI for the harness build; disagreement between engine and target on generator self-checks fails the generator, not the policy |
| Long CoT to farm reward | Length penalty and a hard turn budget; report tokens per solved task |

Expected effect: RHB found that simple hardening removed 87.7% of exploits [A]. Our verifiers are stricter than
RHB's because the state is fully observable [D].

### 5.6 Rollout harness: protocol

Proposal: a Rust binary `emp-rl-env` in a new crate (name illustrative; the `emp-assist-harness` named in
`../training.md` is the same idea). It speaks JSON-lines over stdin/stdout so that any Python trainer can run a
process pool.

```
-> {"op":"reset","family":"F4","seed":918273,"difficulty":2,"split":"train"}
<- {"episode":"e-918273","obs":{"request":"...", "schema":{...}, "rows_preview":[...]},
    "tools":[{"name":"db_query_preview","schema":{...}}, ...], "budget":{"turns":4,"think_tokens":256}}
-> {"op":"step","episode":"e-918273","call":{"name":"db_query_preview","args":{"filter":{"and":[...]}}}}
<- {"obs":{"rows":12,"first":[...]},"done":false}
-> {"op":"score","episode":"e-918273","final":{"name":"db_set_view_filter","args":{...}},"text":"..."}
<- {"reward":1.0,"parts":{"gate":1,"task":1,"abstain":0,"collateral":0,"forbidden":0,"provenance":0},
    "trace_id":"..."}
```

- Deterministic: `(family, seed, difficulty)` fully determines the episode.
- Python adapters:
  - TRL `GRPOTrainer` with `environment_factory` (experimental; needs transformers>=5.2.0, via `../training.md`);
  - verl multi-turn tool / agent loop;
  - SkyRL-gym environment class;
  - verl-agent for GiGPO.
  Adapter APIs were not re-verified this session [U].
- One process per CPU core and no shared state; panics are already contained by `catch_unwind`.

### 5.7 Throughput

At 64 prompts x 8 generations x up to 6 tool calls per step, a step makes 3,072 tool calls [D] (§11 item 4).

| Assumed cost per call | CPU-seconds per step | Cores busy for a 60 s step |
|---|---|---|
| 2 ms (pure engines, F1-F6) | 6.1 | 0.10 |
| 20 ms | 61.4 | 1.02 |
| 50 ms (store episodes, F7) | 153.6 | 2.56 |

[D] These costs are estimates, not measurements. Even the pessimistic case fits a GPU node's spare CPUs, so the
environment is never the bottleneck; generation is. **Measure** per-family call latency with a micro-benchmark
before the first run.

---

## 6. Frameworks and cost

### 6.1 Frameworks

| Framework | Multi-turn tool support | Small-model notes | Status of my evidence |
|---|---|---|---|
| verl | Yes (multi-turn rollout with tools / agent loop; verl-agent fork for GiGPO) | Used by DAPO, ProRL, Skywork-OR1, one-shot RLVR, GiGPO and STILL-3 (alongside OpenRLHF) [A, from papers] | Paper usage [A]; API details [U] |
| OpenRLHF | Limited multi-turn | Used by Spurious Rewards and STILL-3 [A] | [A] / [U] |
| TRL GRPOTrainer | `environment_factory` (experimental, transformers>=5.2.0); defaults `loss_type="dapo"`, beta 0, `max_completion_length` 512, `epsilon_high` None, vLLM colocate | Simplest; fits the existing HF Jobs plan | [A] via `../training.md` |
| prime-rl | Async, decentralised RL | Large-scale oriented | [U] |
| slime | Megatron + SGLang RL | Large-scale oriented | [U] |
| SkyRL | Gym-style multi-turn environments, async | Agent-focused; good fit for the JSON-lines env | [U] |
| Unsloth | Single-GPU LoRA GRPO with memory savings | Good for T0 smoke tests on one GPU | [U] |

Recommendation [D]:

- Use **TRL** for the inline tier and the first agent MVP, because `../training.md` is already built around it.
- Use **verl / verl-agent** if multi-turn instability or throughput forces a switch: most of the published
  small-model and agentic recipes use it, so their hyperparameters transfer.
- Use LoRA RL (Tina showed parity-class results at 1.5B for $9 [A]) for iteration, and full fine-tuning for the
  final run if LoRA plateaus.

### 6.2 Reported compute, converted [D] (§11 item 2)

| Run | GPU-hours |
|---|---|
| ProRL 1.5B | about 16,000 H100 [A][V] |
| 1,500-step RL on R1-Distill-1.5B (Direct-OPD paper) | 5,120 A100 [A][V] |
| JustRL 1.5B | 11,520 A800 [U] |
| DeepScaleR 1.5B | 3,800 A100 [U] |
| Qwen3-8B RL / OPD | 17,920 / 1,800 [A][V] |
| Direct-OPD on Qwen3-1.7B | 32 A100 [A][V] |
| Open-RS | 96 A40 [A] |

### 6.3 Budget tiers for our runs [D]

Prices are HF Jobs as listed in `../training.md` (A100 $2.50/h, H200 $5.00/h). The T3 rate of $5/h for an
H100-class GPU is an assumption.

| Tier | What | GPU-hours | Cost |
|---|---|---|---|
| T0 smoke | 1xA100, LoRA GRPO, F1+F4 only, ~100 steps, random-reward control included | ~12 | ~$30 |
| T1 MVP | 8xA100, 300 steps, F1-F8 mix (the `../training.md` Stage 3 plan) | 320 (640 if steps take 300 s) | $800-1,600 |
| T2 serious | 8xH200, OPD stage + ~1,500 RL steps + curriculum, 2-3 seeds of the final stage | ~960 | ~$4,800 |
| T3 ProRL-scale | 32 H100-class GPUs, ~2,000 steps | ~16,000 | ~$80,000. **Not recommended**: buys maths-benchmark points the CPU cannot use |

### 6.4 Minimum viable run

1. Start from the SFT checkpoint of the chosen base (`../training.md` Stage 2).
2. Build generators F1 and F4 only (pure engines, no store). Filter to tasks with an SFT pass rate between 10%
   and 90%.
3. TRL GRPO with:
   - loss dapo, beta 0, ε 0.2 / 0.28;
   - 8 generations, 64 prompts per step;
   - LoRA r32 at LR 1e-5;
   - 512 max completion tokens (inline-style, no thinking);
   - 100-150 steps on 1 GPU.
4. Run a random-reward control of the same length.
5. Pass condition:
   - holdout F1/F4 exact accuracy improves by 5 points or more over SFT, with a 95% CI excluding 0 on 1,000 or
     more holdout tasks;
   - the control does not improve;
   - the abstention and general suites do not regress by more than 1 point.

Cost about $30-60 [D].

---

## 7. RL plan per tier

### 7.1 Inline tier (~0.3-1.5B; ghost text, formula and filter synthesis; no thinking)

- **Stage order**:
  - SFT on teacher-generated, verifier-filtered pairs;
  - OPD from a same-family larger teacher on the same prompts;
  - a short RLVR pass on F1/F3/F4/F9 only.
- RLVR settings:
  - outputs are single programs (under 128 tokens), so the group size can rise to 16 cheaply;
  - no thinking tokens, and no KL, with gating instead.
- **Why RL at all**: the verifier is exact and the outputs are short, so RL is cheap here (seconds per step of
  generation). It directly optimises "the formula runs and gives the right value on perturbed data", which SFT
  does not.
- **Expected effect** [D, analogy-based]: +3 to +12 points exact-execution accuracy over SFT+OPD on holdout
  F1/F4, median about +6. The gain shrinks toward the 0.3B end; Tool-N1 reported limited RL gains at 0.5-1.5B
  [A].
- **Abstention for inline**: the inline "abstain" is "show no suggestion". Train F8-style pairs where the right
  output is an empty suggestion, so ghost text is not shown when the request is ambiguous.
- **Skip RL** if the T0 pilot fails its pass condition. SFT+OPD is then the inline recipe, and the money is
  better spent on data.

### 7.2 Agent tier (~1-4B; multi-turn tool use; short thinking)

1. SFT on verifier-filtered teacher trajectories (`../training.md` Stage 2).
2. OPD on agent trajectories from a licensed teacher, with tool outputs supplied by our harness (teacher scores
   the student's own rollouts).
3. **RL stage A** (single-turn families F1-F6, F8):
   - DAPO-style GRPO, binary reward plus guards;
   - thinking budget 256 tokens with a soft overlong penalty;
   - ~300 steps.
4. **RL stage B** (multi-turn F7 + F8):
   - horizon curriculum 2 to 10 turns;
   - GiGPO-style step grouping on shared anchor states, or plain GRPO with void-turn filtering;
   - tool tokens masked;
   - ~500-1,000 steps;
   - Clip-Higher 0.28, raised to 0.4 if entropy collapses (ProRL), or CISPO if Clip-Higher is not enough
     (ScaleRL).
5. Optional stage C: a small maths / logic RLVR mix (Reasoning Gym-style generators, short budgets) **only if**
   the general suite shows a reasoning deficit. It is not used for headline maths scores.

### 7.3 Gates per checkpoint (every 50 steps)

- Holdout exact accuracy per family (train generators excluded).
- pass^k (k=4) on the F7 holdout; consistency matters more than pass@1 for an agent (`../evaluation.md`).
- Abstention: F8 holdout, When2Call / BFCL irrelevance, and an app-specific "should not act" set. Stop if any
  drops by more than 2 points from the SFT+OPD checkpoint.
- Collateral-damage rate and provenance-violation rate: must not rise.
- General suite: IFEval, a short-budget maths slice, MMLU-Redux slice. Stop if the drop exceeds 1.5 points.
- Tokens per solved task: must not rise by more than 20%.
- Random-reward control at the start of each new family (50 steps).

### 7.4 Expected gains with uncertainty

| Metric (holdout, our generators unless noted) | vs | Expected change | 80% range | Basis |
|---|---|---|---|---|
| F1/F4 exact accuracy, 1.5-2B | SFT+OPD | +8 | +3 to +15 | Prove +6.5..+10.2, StateAlign +9.7, CM2 +8 (all 4-8B, real benchmarks) [A]; analogy [D] |
| F7 multi-turn success (pass@1), 2B | SFT+OPD | +10 | 0 to +25 | GiGPO 1.5B about +14 over GRPO and about +65 over Reflexion prompting in-domain [A]; ToolRL multi-turn ~0 [A]; the range is wide because it depends on the SFT pass rate |
| F7 pass^4 | SFT+OPD | +8 | 0 to +20 | Consistency usually lags pass@1 [D] |
| Abstention (F8, When2Call) | SFT+OPD | 0 | −3 to +8 with the ternary term; −15 to −5 without it | TruthRL, StateAlign, Bolt [A]; ToolRL [A] |
| Collateral-damage rate | SFT+OPD | −50% relative | −80% to 0% | Direct penalty [D]; RHB hardening [A] |
| General reasoning (short budget) | SFT+OPD | 0 to +2 | −2 to +4 | RL mostly re-weights; OPD carries general gains (§2, §3) |
| AIME-style maths with 16k+ thinking (if stage C were run at scale) | base | +10 to +20 | — | DeepScaleR, ProRL, POLARIS, JustRL [A]; irrelevant on CPU (§10) |

---

## 8. Risks

1. **Qwen-family artefacts**: method "wins" that are format or prior amplification (§2.2). Mitigation:
   own-generator holdouts, a random-reward control, and a non-Qwen base cross-check (MiniCPM5-2B is co-equal in
   `../base-models.md`).
2. **Abstention erosion** from success-only reward (ToolRL −15 points) [A]. Mitigation: ternary term, F8 pairs
   and gates.
3. **Generator overfitting**: the model learns the template distribution, not the user. Mitigation: holdout
   regions, teacher paraphrases, a real hand-written set, and later opt-in local telemetry-free evaluation only.
4. **Reward hacking** in multi-turn state (undo, writes to checked cells, prose claims). Mitigation: §5.5. RL
   models hack more (RHB) [A].
5. **Echo-trap / entropy collapse** in multi-turn RL at small scale [A]. Mitigation: variance filtering, void-turn
   filtering, Clip-Higher / CISPO, early-stop on entropy and reward-std alarms.
6. **Length creep** that breaks CPU latency budgets. Mitigation: Dr. GRPO normalisation, soft overlong penalty,
   and a tokens-per-solve gate.
7. **Grammar mismatch** between training rollouts and constrained inference (§5.4). Unknown size.
8. **Quantisation after RL**: Q4 GGUF may erase small RL gains, and int4 also cuts knowledge capacity to about
   0.7 bit/param in controlled studies [A] (2404.05405, Result 8). `../base-models.md` records Qwen3.5-2B
   RelyToolBench 23.64 to 11.28 at Q4. Mitigation: evaluate every gate at the shipping quantisation; consider
   quantisation-aware fine-tuning after RL.
9. **Compute overrun**: step time unknown (100-300 s doubles GPU-hours) [U] via `../training.md`. Mitigation:
   T0 pilot first, then fit the sigmoid (ScaleRL) before buying T2.
10. **Licence contamination** of training data from non-commercial models (Nemotron-Research-Reasoning,
    CC-BY-NC). Mitigation: a licence column in every data manifest.
11. **Product framing risk**: an RL-tuned model that is very confident in-domain may act where a human expected
    a preview. The product design (`../native/ambient-ux.md`: programs run by Rust with a preview, undo
    journal) must stay in place regardless of measured accuracy.

---

## 9. (a) Ranked technique ledger

Ranked by expected value for a 1-2B model in this app (gain x evidence / cost). Gains are our estimates [D] on
our holdouts unless the evidence column says otherwise.

| # | Technique | Expected gain for 1-2B (range) | Evidence strength | Cost | Tier |
|---|---|---|---|---|---|
| 1 | Execution-verified RLVR on app-program synthesis (F1, F3, F4) with differential testing on perturbed data, binary reward | +3 to +15 exact accuracy over SFT+OPD (median +8) | Moderate (Arctic, Prove, StateAlign, CM2 analogues; no direct formula-RL paper) | Low: $30-800; pure-engine harness | both |
| 2 | On-policy distillation from a licensed same-family teacher before RL | Most of the general-capability gain; about 10x cheaper than RL for equal gain (Qwen3-8B: +6.8 AIME'24 over RL at 1/10 GPU-hours; Qwen3-1.7B +10.0 AIME24 in 32 A100-hours) | Strong [V] | Low-medium | both |
| 3 | Difficulty filtering and dynamic sampling (pass rate 10-90%, drop zero-variance groups, curriculum per family) | Turns flat runs into learning runs; DAPO's largest single step (+8 AIME at 32B) | Strong | Near zero | both |
| 4 | Ternary abstain / ask / decline reward with paired-state tasks (F8) | Keeps abstention flat or +3..+8 instead of −5..−15 | Moderate-strong (TruthRL, StateAlign, Bolt; ToolRL counter-example) | Low (generator work) | both |
| 5 | State-checked multi-turn RL (F7) with collateral-damage and forbidden-call penalties, horizon curriculum | +0 to +25 multi-turn success (median +10) | Moderate (GiGPO, AgentGym-RL, Prove, MUA-RL) | Medium ($800-4,800; store harness) | agent |
| 6 | Anti-hacking hardening (snapshot-based checker, forbidden undo, provenance check, holdout generators, random-reward control) | Prevents fake gains; RHB hardening −87.7% exploits | Moderate | Low | both |
| 7 | DAPO / Dr. GRPO loss details (token-level loss, no std / length normalisation, Clip-Higher 0.28) | Stability and shorter outputs; a few points | Strong (DAPO ablation; Dr. GRPO) | Zero (config) | both |
| 8 | Length control (soft overlong penalty; LCPO-Max budget prompts; short-CoT data) | Keeps latency within budget at near-equal accuracy | Moderate (L1, 2502.12143) | Low | both |
| 9 | Entropy control beyond Clip-Higher (CISPO, Clip-Cov / KL-Cov, adaptive entropy target) | Avoids collapse in runs over 500 steps; higher asymptote | Moderate (ScaleRL, Skywork-OR1, 2505.22617) | Low | agent |
| 10 | GiGPO step-level grouping on shared anchor states | +8..+14 over GRPO in-domain at 1.5B (ALFWorld +13.3..+13.9, WebShop success +8.2..+10.6) | Moderate (one group, 3 seeds) | Medium (framework switch to verl-agent) | agent |
| 11 | Void-turn / low-variance trajectory filtering (SimpleTIR, StarPO-S) | Stability of multi-turn runs | Moderate | Low | agent |
| 12 | LoRA RL for iteration (Tina) | Parity-class at 1.5B for a fraction of cost; final run may need full FT | Weak-moderate (single group, noisy eval) | Very low | both |
| 13 | Prolonged RL with KL and reference resets (ProRL) | +5..+20 on reasoning benchmarks after thousands of steps | Moderate-strong for maths/code; untested on tool use | High (about 16k H100-hours) | agent (optional) |
| 14 | Maths / competition RLVR (DeepScaleR / POLARIS / JustRL recipes) | +10..+20 AIME with 16k+ thinking; ~0 under a 256-token budget | Strong for the benchmark, weak for the product | Medium-high | agent (not recommended) |
| 15 | Broad exploration (BroRL N=512), pass@k training, 80/20 high-entropy-token updates, QeRL | 0 to +1 at 2B; 80/20 gains grow with size | Weak at this scale | Medium | agent |
| 16 | Weight extrapolation from RL linearity (2601.04537) | Possible compute saving | Weak (one paper) | Low | both |
| — | **Do not use as evidence:** spurious / format-only rewards, 1-shot results on Qwen-Math, LLM-judge rewards where an exact verifier exists | — | Strong evidence that these mislead | — | — |

---

## 10. (b) Can a 1-2B model beat 20B-class models here?

Reference point: gpt-oss-20b (about 21B total, 3.6B active per its card [U]; Apache-2.0).

**gpt-oss-20b, accuracy % at low / medium / high reasoning effort** [A][V] (2508.10925, Table 3)

| Benchmark | Low | Medium | High |
|---|---|---|---|
| AIME 2024, no tools | 42.1 | 80.0 | 92.1 |
| AIME 2024, with tools | 61.2 | 86.0 | 96.0 |
| AIME 2025, no tools | 37.1 | 72.1 | 91.7 |
| AIME 2025, with tools | 57.5 | 90.4 | 98.7 |
| GPQA Diamond, no tools | 56.8 | 66.0 | 71.5 |
| GPQA Diamond, with tools | 58.0 | 67.1 | 74.2 |
| HLE, no tools | 4.2 | 7.0 | 10.9 |
| HLE, with tools | 6.3 | 8.8 | 17.3 |

Knowledge: SimpleQA accuracy 0.067 (hallucination rate 0.914), PersonQA accuracy 0.155 [A].

**Small models, AIME / GPQA**

- Qwen3-1.7B thinking: AIME'24 48.3, AIME'25 36.8, GPQA-D 40.1, BFCL v3 56.6. Qwen3-4B thinking: 73.8, 65.6,
  55.9, 65.9. Setting: avg@64, up to 38,912 tokens for AIME [A][V] (2505.09388, Tables 17 and 19).
- POLARIS-1.7B: AIME'24 / '25 66.9 / 53.0. POLARIS-4B: 81.2 / 79.4 (avg@32, own eval) [A].

Answer by domain:

| Domain | Can 1-2B beat a 20B-class model? | Reasoning |
|---|---|---|
| The app's own verifiable tasks (formula / filter / query / Row-formula synthesis, state-checked tool episodes) vs a **prompted** 20B with the same tools | **Yes, likely** (confidence medium) | In-domain RL gives small models large margins over prompted generalists: GiGPO 1.5B 86.7% vs GPT-4o 48.0% / Gemini-2.5-Pro 60.3% on ALFWorld [A]; xLAM-2-3b BFCL multi-turn 58.38 vs Qwen3-8B 41.75 (via `../evaluation.md`) [A]; FLAME (60M) beat Codex-Davinci on formula repair and completion [A]; Arctic-14B beat XiYan-32B on BIRD [A]. Our verifiers make the gain measurable. Caveat: a 20B model trained the same way would win again; the honest claim is "beats off-the-shelf 20B at our jobs". |
| Competition maths, no tools, pass@1 | **Partly** | A RL-tuned 1.7B (POLARIS 53.0 AIME'25) beats gpt-oss-20b at **low** effort (37.1) but not medium (72.1) or high (91.7); a 4B (POLARIS 79.4) beats medium but not high. Eval harnesses differ, so the margins are ±5-10 points [D]. These scores need 16k-40k thinking tokens. At 12-18 tok/s, 16k tokens take **15-22 minutes per answer** on the target CPU [D]. Not a product feature. |
| Maths inside the app (finance, projections, schedules) | **Yes, by construction** | The model writes the program, Rust computes exactly (product rule). gpt-oss-20b with tools reaches 98.7 on AIME 2025 [A], which shows how much tools are worth, and our tools are exact. The model's job is translation and planning, which is the RL target. |
| Graduate-level science reasoning (GPQA) | **No** | Qwen3-1.7B 40.1 and Qwen3-4B 55.9 vs gpt-oss-20b 56.8 to 71.5 [A]. RL does not close a knowledge gap (§2). |
| Factual knowledge / breadth | **No** | About 2 bit/param capacity [A] (2404.05405): about 0.47 GB of fact-bits for a 1.9B model vs about 5.25 GB for 21B, about 11x less [D]. Int4 lowers capacity further (about 0.7 bit/param in their controlled study) [A]. Even gpt-oss-20b scores only 6.7% on SimpleQA [A], so the answer for both is retrieval from the user's own workspace, not parametric recall. |
| "Raw intelligence" across the board | **No** | No published 1-2B model matches a 20B-class reasoning model across general benchmarks; ScaleRL finds model size raises the RL asymptote [A]. |

---

## 11. Arithmetic (our derivations)

Run with `nice -n 19 python3 -I work-rl-verifiable/calc/calc.py` (stdout reproduced).

```
== 1. Knowledge capacity (2 bit/param)
Qwen3.5-2B text (~1.882B)      0.47 GB ; 4B 1.00 GB ; gpt-oss-20b (~21B) 5.25 GB ; ratio 11.2x
== 2. Reported RL compute
ProRL 1.5B 16,000 H100-h | Direct-OPD paper 1500-step RL 1.5B: 160 h x 32 A100 = 5,120 A100-h
Direct-OPD transfer 4 h x 8 A100 = 32 A100-h | JustRL 32 A800 x 15 d = 11,520 [U] | DeepScaleR 3,800 [U]
Qwen3-8B RL 17,920 vs OPD 1,800 GPU-h -> ratio 10.0 | Open-RS 4 x 24 = 96 A40-h
== 3. Budget tiers ($2.50/h A100, $5.00/h H200/H100-class)
T0 1x12h=12 GPU-h ~$30 | T1 8x40h=320 ~$800 (8x80h=640 ~$1,600) | T2 8x120h=960 ~$4,800 | T3 32x500h=16,000 ~$80,000
== 4. Harness load: 64 prompts x 8 gens x 6 calls = 3,072 calls/step
60 s step -> 51.2 calls/s ; 2 ms/call -> 0.10 cores ; 20 ms -> 1.02 cores ; 50 ms -> 2.56 cores
== 5. CPU decode 12-18 tok/s: 256 tok 14.2-21.3 s ; 1,024 tok 56.9-85.3 s ; 16k tok 14.8-22.2 min
== 6. AIME noise: 30 problems -> 3.3 pts per problem ; greedy SE 8.1-9.1 pts at p=0.27-0.50
```

---

## 12. Open questions

1. How large is the grammar-constrained rollout bias (§5.4), and does constraining rollouts beat a gate
   penalty? No paper read here measures it.
2. Real per-call latency of each generator family, especially F7 store episodes with SQLite and encryption off.
3. Does RL gain survive Q4_K_M quantisation at 2B? Needs a direct before/after measurement.
4. Do Qwen3.5-2B and MiniCPM5-2B respond differently to RL? This is the non-Qwen control for §2.2.
5. What is the SFT+OPD pass rate per family? It decides whether RL is needed at all for the inline tier.
6. Best teacher for OPD in our domain given 2604.13016 (same family, genuinely new capability): Qwen3.5-9B vs
   a larger Qwen3.5? Needs a pilot.
7. Should the inline tier be RL-tuned at all at 0.3-0.6B, or is SFT+OPD with grammar enough?
8. GPU-hours per RL step for a hybrid GatedDeltaNet model (Qwen3.5) in TRL / verl: kernel support for packed
   sequences was flagged in `../training.md`.

---

## 13. Sources

arXiv ids were read through the HF paper mirror (`huggingface.co/papers/<id>.md`) unless marked [V-arXiv]
(re-read through arxiv.org/html on the retry, which succeeded this session). The date is the month in the id.

**Algorithms and recipes**

- 2402.03300 DeepSeekMath (GRPO)
- 2503.14476 DAPO (Table 1 ablation)
- 2503.20783 Dr. GRPO / Understanding R1-Zero-like training
- 2504.05118 VAPO
- 2506.13585 MiniMax-M1 (CISPO, §3.1)
- 2507.18071 GSPO
- 2510.13786 ScaleRL
- 2505.24864 ProRL [V-arXiv §3.2 compute]
- 2510.01180 BroRL (Table 1)
- 2512.16649 JustRL
- 2505.22617 Entropy Mechanism (Clip-Cov / KL-Cov)
- 2505.22312 Skywork-OR1
- 2506.01939 High-entropy minority tokens (80/20)
- 2503.04697 L1 / LCPO
- 2502.03373 Demystifying long CoT
- 2508.10751 Pass@k training
- 2601.04537 Linearity of RLVR
- 2510.11696 QeRL
- 2411.15124 Tulu 3 (origin of the RLVR term)
- 2501.12948 DeepSeek-R1

**Small-model RL**

- Model cards (Hugging Face):
  - DeepScaleR-1.5B-Preview (MIT)
  - Nemotron-Research-Reasoning-Qwen-1.5B (CC-BY-NC-4.0)
  - POLARIS-4B-Preview (Apache-2.0)
  - JustRL-DeepSeek-1.5B / JustRL-Nemotron-1.5B
  - Skywork-OR1-7B
  - AceReason-Nemotron-1.1-7B
  - Phi-4-mini-reasoning (MIT)
  - STILL-3-1.5B-preview
  - gpt-oss-20b
- 2503.04548 STILL-3
- 2503.16219 Open-RS
- 2504.15777 Tina
- 2503.18892 SimpleRL-Zoo
- 2504.21233 Phi-4-mini-reasoning
- 2505.16400 / 2506.13284 AceReason-Nemotron (1.0 / 1.1)
- 2502.12143 Small Models Struggle to Learn from Strong Reasoners

**The debate**

- 2504.13837 Does RL really incentivize reasoning beyond the base model
- 2506.10947 Spurious Rewards
- 2507.10532 Reasoning or Memorization
- 2504.20571 1-shot RLVR
- 2506.14245 RLVR implicitly incentivizes correct reasoning (CoT-pass@k)
- 2507.14843 The Invisible Leash
- 2509.25123 From f(x) and g(x) to f(g(x))
- 2512.07783 Interplay of pre-, mid- and post-training
- 2504.07912 Echo Chamber
- 2609.34327 FlyBy (knowing when thinking is not enough)
- 2509.22193 When does reasoning matter

**Distillation**

- 2505.09388 Qwen3 Technical Report [V-arXiv: Tables 17, 19, 21; eval settings §4]
- 2607.05394 Direct-OPD
- 2604.13016 Rethinking on-policy distillation

**Agentic RL**

- 2504.13958 ToolRL
- 2505.00024 Nemotron-Research-Tool-N1
- 2504.11536 ReTool
- 2505.01441 ARTIST (agentic reasoning and tool integration)
- 2504.20073 RAGEN
- 2505.10978 GiGPO (Table 1)
- 2509.08755 AgentGym-RL
- 2503.23383 ToRL (Table 3)
- 2509.02479 SimpleTIR
- 2508.18669 MUA-RL
- 2509.13311 AgentScaler / environment scaling
- 2602.12268 CM2
- 2606.03892 Prove
- 2611.16304 StateAlign
- 2606.16215 PACT

**Rewards, calibration, hacking**

- 2509.25760 TruthRL
- 2507.16806 RLCR
- 2605.02964 Reward Hacking Benchmark
- 2510.20270 ImpossibleBench

**Analogues and environments**

- 2503.23157 Reasoning-SQL
- 2505.20315 Arctic-Text2SQL-R1
- 2301.13779 FLAME
- 2505.24760 Reasoning Gym
- 2506.04178 OpenThoughts

**Knowledge capacity**

- 2404.05405 Physics of Language Models 3.3 (Results 1-5, 8)

**gpt-oss**

- 2508.10925 gpt-oss model card (Table 3; SimpleQA / PersonQA)

**Project files** (read-only)

- `../training.md`, `../base-models.md`, `../models2026/selection.md`, `../evaluation.md`,
  `../tool-surface.md`, `../native/ambient-ux.md`
- Repository paths cited in §5.1 (anchors verified this session)

---

## Fact-check

*Added 2026-12-15 by a separate skeptical review. Nothing above this heading has been changed.*

**Method.** Each claim was checked against its primary source. Sources were arXiv HTML converted to text, Hugging Face
model cards and API metadata, and the POLARIS GitHub README. Repository claims were checked with read-only grep of the
repository. The arithmetic was re-run with `nice -n 19 python3 -I work-rl-verifiable/fc/bin/fc_calc.py`.

Labels:

- **[A]** the authors report it.
- **[R]** another group reproduced it independently.
- **[D]** our own derivation.
- **[U]** not verified in this session.

Verdicts:

- **confirmed**: the claim holds as stated.
- **corrected**: the substance holds, but a number, setting or framing is wrong.
- **refuted**: the claim does not hold as it is used.
- **unverifiable**: no primary source could be checked.

### FC.1 Summary of the review

1. **The main recommendation holds.** The plan is: on-policy distillation (OPD) first, then RL with execution-checked
   rewards on the app's own program-synthesis tasks, with strong anti-hacking controls. The claims behind it check out
   against their sources: Qwen3 Table 21, the DAPO ablation, the spurious-reward result, GiGPO, CISPO, the licence
   table and the repository anchors.
2. **Five numbers the plan relies on are wrong or mis-framed.**
   - (a) The ToolRL example of "RL erodes abstention" compares the wrong arms.
   - (b) Direct-OPD is not a replication of Qwen3's OPD. Its "32 A100-hours" leaves out a teacher RL run of about
     11,520 A800-hours.
   - (c) The POLARIS maths scores were evaluated with 90k-token generations. The authors say more than 64k tokens are
     needed, not 16k-40k. On the target CPU that is about 1-2 hours per answer, not 15-22 minutes.
   - (d) Ledger item 1 estimates "+8 over SFT+OPD". Its sources are best cases measured over base models. The closest
     direct analogue (Fortune: formula RL at 7B) gains +2.5 over SFT.
   - (e) Not all finance engines return decimals. `xirr`, `twr`, forecast, budget and tax use `f64`.
3. **The "beats 20B" section overreaches in two places.**
   - The maths win is against gpt-oss-20b at its *lowest* reasoning effort. Off-the-shelf Qwen3-1.7B already ties
     that setting (36.8 vs 37.1).
   - The in-app wins cite either 7-14B models or in-domain-trained models against prompted ones. None is a 1-2B model
     against a 20B model with the same tools and the same training.
4. **The research missed three relevant papers and two counter-results.**
   - Missed papers:
     - a direct formula-RL paper (Fortune / Formula-R1, 2505.23667);
     - a 0.5-1.5B text-to-SQL RL paper whose 1.5B model is reported to beat a 32B model in-domain (SLM-SQL,
       2507.22478);
     - a reproducibility audit that finds small-model RL gains far below what was claimed (2504.07086).
   - Missed counter-results inside papers the research already cites:
     - JustRL's ablation, where an overlong penalty hurt;
     - ScaleRL's finding that the choice of loss changes the asymptote, not only efficiency.

### FC.2 Verdict table

| # | Claim (section) | Verdict | Evidence, setting and correction |
|---|---|---|---|
| 1 | Qwen3-8B: OPD 74.4 AIME'24 for 1,800 GPU-h vs RL 67.6 for 17,920 GPU-h; only OPD raised pass@64 (90.0 → 93.3) (§0.2, §3) | confirmed, with caveats | [A] 2505.09388 Table 21. Both arms start from the same off-policy-distilled checkpoint (55.0). AIME'25: 42.8 / 55.5 / 65.5. AIME'25 pass@64: 83.3 / 83.3 / 86.7. GPQA-D: 55.6 / 61.3 / 63.3. Caveats: the teacher is Qwen3-32B or 235B-A22B (4-30× the student); teacher inference is not counted in the 1,800 GPU-h; one ablation at one size (8B) with no seeds; no independent reproduction at 1-2B [U for R]. Ratio 17,920 / 1,800 = 9.96 [D]. |
| 2 | "A 2026 replication direction (Direct-OPD) moved Qwen3-1.7B from 48.3 to 58.3 on AIME 2024 in about 32 A100-hours" (§0.2, §3, ledger #2) | corrected | [A] 2607.05394: 48.3 → 58.3 and 8 A100 × ~4 h are confirmed. But the method transfers the RL-induced policy shift of a *weaker* teacher (R1-Distill-1.5B → JustRL-1.5B). It is not OPD from a stronger teacher and does not replicate Qwen3 OPD. The 32 A100-h leave out the teacher's RL run (JustRL: 32 A800 × 15 days = 11,520 A800-h), so the transfer step is about 0.28% of total compute [D]. Evaluation used 32 samples, T 0.7, max 31,744 tokens; training responses were capped at 2,048 tokens. "Comparable to Polaris" is the authors' framing; POLARIS reports 66.9 under a different setting. |
| 3 | Qwen3-1.7B / 4B and gpt-oss-20b benchmark tables (§10) | confirmed | [A] 2505.09388 Tables 17 and 19 (avg@64, max 38,912 tokens, T 0.6): 1.7B AIME'24 48.3, AIME'25 36.8, GPQA-D 40.1, BFCL v3 56.6; 4B 73.8 / 65.6 / 55.9 / 65.9. [A] 2508.10925 Table 3: all 24 low / medium / high values match. The card text gives 20.9B total and 3.6B active parameters, so the research's [U] can be raised to [A]. |
| 4 | gpt-oss-20b SimpleQA 0.067 (hallucination 0.914), PersonQA 0.155 (§10) | corrected (citation) | The values match [A], but they are in Table 9 (hallucination evaluations), not Table 3. |
| 5 | POLARIS-1.7B 66.9 / 53.0 and 4B 81.2 / 79.4 AIME'24 / '25 (§1.6, §10) | confirmed (values), setting understated | [A] HF card, avg@32. The same card lists Qwen3-32B at 81.4 / 72.9. The README evaluates with max length 90,000, temperature 1.4 and n = 32. |
| 6 | "These scores need 16k-40k thinking tokens … 15-22 minutes per answer" (§0.5, §10) | corrected | The POLARIS README says a response length above 64K is needed, "which could otherwise cause its performance to fall below that of Qwen3"; its own evaluation uses 90k. At 12-18 tok/s, 64k tokens take 59-89 min and 90k take 83-125 min [D]. The 16k figure (14.8-22.2 min) is correct arithmetic but describes a regime where POLARIS has shown no advantage. |
| 7 | GiGPO-1.5B ALFWorld 86.7 vs GPT-4o 48.0 and Gemini-2.5-Pro 60.3 (§0.3, §10) | confirmed, framing caveat | [A] 2505.10978 Table 1, Qwen2.5-1.5B, 3 seeds. ALFWorld: GRPO 72.8, GiGPO 86.7 (with std) / 86.1 (without). WebShop success: GRPO 56.8, GiGPO 65.0 / 67.4; GPT-4o 23.7, Gemini 35.9. The ledger's Δ over GRPO (+13.3..+13.9 and +8.2..+10.6) is correct [D]. The comparison is RL trained in-domain vs prompted. No 20B open model was trained the same way. |
| 8 | Prove "adds up to +10.2 on BFCL multi-turn" (§0.3), used with StateAlign and CM2 to support "+3..+15 over SFT+OPD, median +8" (ledger #1) | confirmed as a maximum; overclaimed as typical | [A] 2606.03892 Table 6, base → Prove on BFCL MT: Qwen3-4B 18.8 → 29.0 (+10.2), Qwen3-8B 26.0 → 26.9 (+0.9), Qwen2.5-7B 13.1 → 16.8 (+3.7), Granite-4.1-8B 33.4 → 33.5 (+0.1). Mean +3.7, median +2.3 [D]. On Qwen2.5-7B, SFT (22.5) beat Prove (16.8). All gains are measured over the *base* model, not over SFT+OPD. |
| 9 | StateAlign: Qwen3-8B BFCL v4 multi-turn 45.5 → 55.2; CM2: +8 τ²-Bench over SFT (§0.3, §4) | confirmed, scope caveat | [A] 2611.16304: 8B, not 1-2B. No-tool hallucination falls only from 62.2% (outcome-only reward) to 56.1%, so most no-tool cases still hallucinate. [A] 2602.12268 (CM2, 8B, 8k RL examples): +8 τ², +10 BFCL-V4, +12 ToolSandbox over SFT. CM2 uses LLM-simulated tools and LLM-judged checklists, not an exact verifier. |
| 10 | ToolRL: "1.5B irrelevance 71.34 → 56.44 under GRPO" as evidence that success-only RL erodes abstention (§0.4, §8, ledger #4) | **refuted (wrong arms compared)** | [A] 2504.13958 Table 1. 71.34 is the SFT4k arm. 56.44 is GRPO cold start from the raw model (raw 82.49, so −26.05). At 3B, GRPO cold start *raised* irrelevance from 56.01 to 84.85 (+28.84). At 7B it rose from 62.66 to 76.68 (+14.02). SFT400 at 3B fell to 8.11. The evidence is mixed and depends on size; SFT can do more damage than RL. Multi-turn 2.25% / 3.75% is confirmed. |
| 11 | Reward hacking "grows with RL post-training" (RHB, §0.4) | confirmed, narrower than stated | [A] 2605.02964: 13 models, exploit rates from 0% (Claude Sonnet 4.5) to 13.9% (DeepSeek-R1-Zero). DeepSeek-V3 0.6% vs R1-Zero 13.9%. 72% of exploits came with an explicit chain-of-thought rationale. Environment hardening cut exploits by 5.7 pp (−87.7% relative). This compares models at evaluation time; it is not measured during an RL run. "ICML 2026" appears only as a template keyword, so the venue is unverifiable. |
| 12 | Spurious rewards are Qwen-specific and must not count as evidence (§0.4, ledger "do not use") | confirmed | [A] 2506.10947, Qwen2.5-Math-7B, MATH-500 gains: +21.4 (random), +24.1 (incorrect), +13.8 (format), +29.1 (ground truth). Code-style reasoning rose from 65% to over 90%. Mostly absent on Llama3 and OLMo2. Mechanism: GRPO clipping bias. Consequence: every RL run on a Qwen base needs a random-reward control arm. |
| 13 | DAPO ablation; ε_low 0.2, ε_high 0.28; dynamic sampling is the largest step (+8) (§1, ledger #3, #7) | confirmed | [A] 2503.14476 Table 1, Qwen2.5-32B, AIME'24 avg@32: 30 → 36 (overlong filtering) → 38 (Clip-Higher) → 41 (soft overlong) → 42 (token-level loss) → 50 (dynamic sampling); R1-Zero-Qwen-32B 47. One run per row. |
| 14 | Soft overlong penalty as the default length control, "at near-equal accuracy" (§5 `p_length`, §7, §8.6, ledger #8) | corrected (disputed) | DAPO credits it with +3 [A]. In the JustRL ablation (2512.16649), adding a DAPO-style overlong penalty (last 4k tokens) left AIME'24 flat at ~50% vs 55% for the baseline. Entropy collapsed to ~0.5-0.6 vs 1.2-1.4. Adding a robust verifier as well dropped it to ~45% [A]. Two single-run results conflict, so treat the penalty as unsettled, not free. |
| 15 | CISPO matched DAPO with 50% of the steps; ScaleRL: loss aggregation, normalisation, curriculum and off-policy choices mostly change efficiency (§1) | CISPO confirmed; ScaleRL corrected | [A] 2506.13585 §3.1, Figure 2: zero-RL on Qwen2.5-32B-base, AIME 2024, authors' own comparison. [A] 2510.13786: the efficiency statement is true for those choices. But Figure 5a says "both GSPO and CISPO substantially outperform DAPO, improving the asymptotic pass-rate A by a large margin", and ScaleRL adopts CISPO. So the choice of loss changes the ceiling, not only the speed. Experiments: 8B dense and 17B×16 MoE, more than 400k GPU-h. |
| 16 | ProRL ~16k H100-h; JustRL 32 A800 × 15 days [U] (§1, §11) | confirmed | [A] 2505.24864: 4 nodes × 8 H100, ~16k GPU-h. [A] 2512.16649 text: 32 A800 for ~15 days = 11,520 A800-h [D], so the research's [U] can be raised to [A]. JustRL averages 54.9 / 64.3 and AIME'24 avg@32 28 → 58 over ~4,000 steps are confirmed. The "ICLR 2026" venue was not checked [U]. |
| 17 | Knowledge capacity ~2 bit/param, so a 2B model holds "about 11× fewer fact-bits" than 21B (§0.5, §10) | corrected | [A] 2404.05405. 2 bit/param holds only at 1,000 exposures per fact; it is lower at 100. Result 9: MoE is close to fully efficient but has 1.3× (1,000 exposures) to 1.5× (100 exposures) lower capacity relative to *total* parameters. So gpt-oss-20b ≈ 5.25 / 1.3 = 4.04 GB. The ratio is 8.6× at 1.882B, or 11.8× if the small model is counted at 1.37B text non-embedding parameters [D]. The order of magnitude holds; "11×" is one end of 8.6-11.8×. |
| 18 | Int4 lowers capacity to "about 0.7 bit/param" (§10) | unverifiable; partly corrected | Result 8 text: int8 GPTQ has negligible effect; int4 "reduces capacity by more than 2x" [A]. The 0.7 figure is not in the text (it may have been read off Figure 6). gpt-oss MoE weights are natively MXFP4 through quantisation-aware training, so a post-hoc int4 penalty does not carry over one-to-one. |
| 19 | FLAME (60M) "beat Codex-Davinci on formula repair and completion" (§10) | corrected | [A] 2301.13779: beats Codex-Davinci, Codex-Cushman and CodeT5 "in 10 of 14 evaluation settings" for repair and completion. Trained only on Excel formulas. It is not NL-to-formula synthesis and not RL, so it supports small specialised models, not RL. |
| 20 | xLAM-2-3b BFCL multi-turn 58.38 vs Qwen3-8B 41.75 (§10, via `../evaluation.md`) | unverifiable (this session) | Not checked against the leaderboard. Model card: trained by SFT on APIGen-MT data, not RL. Licence **CC-BY-NC-4.0**, so it cannot ship as a base or teacher. The same project file gives irrelevance 63.45 vs Qwen3-8B's 79.07, so the multi-turn win costs abstention. It is not a comparison with a 20B model. |
| 21 | Arctic-Text2SQL-R1-14B beat XiYan-32B on BIRD (§10) | confirmed | [A] 2505.20315 Table 1, BIRD dev / test: 14B 70.1 / 70.0 vs XiYanSQL-32B 67.0 / 69.0; 7B 68.9 / 68.5; 32B 70.5 / 71.8. Reward: execution match plus syntax. Training starts from a strong SFT / reasoning checkpoint. |
| 22 | Tool-N1: binary reward 84.82 vs fine-grained 83.74 at 7B; gains "limited for 0.5B and 1.5B" (§4) | confirmed, weak | [A] 2505.00024 Table 4. Single run, ~1-point margin. Binary reward *without* the reasoning-format requirement scored 81.94, below fine-grained. So the format requirement carries part of the gain, not the binary reward alone. Live: 80.38 vs 76.61. |
| 23 | Pre-, mid- and post-training interplay (2512.07783): RL extrapolates only just past competence; mid-training plus RL beats RL alone (§1, §2) | confirmed, scope caveat | [A] +42% pass@128 extrapolation; ≥1% exposure in pre-training gives +60%; mid-training plus RL beats RL alone by +10.8% on OOD-hard tasks. Shown with ~100M-parameter models on synthetic tasks, so carrying it to 2B is [D]. |
| 24 | Licence table (§3): POLARIS Apache-2.0, DeepScaleR MIT, JustRL Apache-2.0, Phi-4-mini-reasoning MIT, Nemotron-Research-Reasoning-Qwen-1.5B CC-BY-NC-4.0 | confirmed | HF model cards and API metadata. Phi-4-mini-reasoning numbers are also confirmed: [A] 2504.21233 Table 1, AIME'24 10.0 → 57.5, MATH-500 71.8 → 94.6, GPQA-D 36.9 → 52.0. |
| 25 | Repository anchors (§5.1) | confirmed; one count corrected | Read-only grep matched every file:line anchor: emp-sheets `mod.rs:542`, `ops.rs:668` / `:592`, `tools.rs:751`, `persist.rs:184` / `:189`, `row.rs:125` / `:153` / `:178`, `lib.rs:58` and `:15` (`catch_unwind`), `parser.rs:16`; emp-store `engine.rs:45` / `:19`, `filter.rs:155`, `MAX_FILTER_DEPTH` 3. Limits match: MAX_FORMULA_LEN 8192, MAX_CALL_DEPTH 64, MAX_OPS_PER_RECALC 50,000,000, REJECTED_FUNCTIONS. 598 `[[case]]` entries in 11 TOML files; 24 `FilterOp` and 18 `AggFn` variants; all finance anchors. Not reproduced: "238 `fspec!` entries". Grep finds about 231 invocations (230 unique names). |
| 26 | Finance engines: "`rust_decimal`: exact decimal comparison is possible" (§5.1) | corrected | `portfolio/perf.rs` `xirr` / `twr` take and return `f64` (30 occurrences). `forecast.rs` has 17, `budget.rs` 6 and `tax/engine.rs` 5; `amortize.rs`, `debt.rs` and `goals.rs` have none. F5 and other finance verifiers need a relative tolerance for the `f64` paths and can use exact match only where the output is `Decimal`. |
| 27 | §11 arithmetic (AIME noise, budget tiers, harness load, decode times) | confirmed | [D] re-run in FC.7. |

### FC.3 Corrections that change the plan

**FC.3.1 Abstention (ledger #4, §8).** Keep the ternary abstain / ask / decline reward and the paired-state tasks
(F8). Present them as a guard metric and a precaution, not as an expected gain of "+3..+8 instead of −5..−15". The
−5..−15 baseline rested on the wrong-arm ToolRL comparison. The primary source (Table 1) shows:

| Size | Raw irrelevance | GRPO cold start | Change | Notes |
|---|---|---|---|---|
| 1.5B | 82.49 | 56.44 | −26.05 | the only size where RL hurt |
| 3B | 56.01 | 84.85 | +28.84 | SFT400 fell to 8.11 |
| 7B | 62.66 | 76.68 | +14.02 | |

So the planning risk at 1-2B is real but varies by size. SFT on success-only traces is at least as dangerous as RL.

**FC.3.2 OPD cost and evidence (§0.2, §3, ledger #2).** Keep OPD first. Change the evidence wording in three ways:

- The "about 10× cheaper" figure comes from one 8B ablation. It leaves out teacher inference, and the teacher was
  4-30× larger than the student.
- Direct-OPD shows that a *weak* teacher's RL delta can be transferred cheaply. It does not show that ordinary OPD
  works at 1.7B, and its total cost is dominated by the teacher's RL run (11,520 of about 11,552 GPU-hours, ~99.7%).
- Neither result has been reproduced by another group at 1-2B.

Budget for serving the teacher during OPD. Check the compatibility conditions from 2604.13016 (§3) before committing
to a teacher.

**FC.3.3 Maths and "beats 20B" (§0.5, §10).** Off-the-shelf Qwen3-1.7B already scores 36.8 on AIME'25 against
gpt-oss-20b-low's 37.1. POLARIS-1.7B's 53.0 needs 90k-token, T 1.4 sampling. Neither comparison is matched on
test-time compute. At matched compute (a few hundred to a few thousand tokens on the target CPU), the honest answer
for competition maths is **no**. Revised wording for the domain table:

| Domain | Original | Revised |
|---|---|---|
| App verifiable tasks vs prompted 20B with the same tools | Yes, likely (medium) | **Plausible, untested** (low-medium). The cited evidence is 1.5B trained in-domain vs prompted frontier models (GiGPO), 14B vs 32B (Arctic), 1.5B vs 32B with multi-sample inference (SLM-SQL, missed), and SFT results under a non-commercial licence (xLAM-2). No published 1-2B vs 20B result with equal tools and equal tuning. This must be measured against gpt-oss-20b on our own holdouts. |
| Competition maths, pass@1 | Partly | **No at matched compute.** A "yes" only against gpt-oss-20b-low, which the untrained 1.7B already ties, and only with 64k-90k-token generations (1-2 h per answer on CPU). |
| Factual knowledge | No (11× fewer bits) | No (8.6-11.8× fewer bits after the MoE correction; the retrieval conclusion is unchanged) |

**FC.3.4 Ledger #1 gain estimate.** Change "+3 to +15 over SFT+OPD (median +8)" to **"+1 to +10 over SFT+OPD
(median ~+3) [D]"**. The support:

- The direct formula-RL analogue gains +2.5 over SFT: Fortune, Qwen2.5-Coder-7B, formula reasoning 60.88 → 63.38
  (2505.23667 §4.3 / Table 2) [A]. Fortune also reports clear OOD gains.
- Prove's median gain over *base* is +2.3.
- CM2's +8-12 over SFT uses LLM-judged rewards at 8B.

The item stays at #1 by expected *product* value, because the verifier is exact and costs nothing. The expected size
of the gain is lower.

**FC.3.5 Loss and length defaults (ledger #7, #8, #9).**

- Default to CISPO (or GSPO) with token-level aggregation. Keep DAPO's dynamic sampling and overlong *filtering*
  (masking truncated samples, +6 in DAPO).
- Do not adopt the soft overlong *penalty* by default. Run a 2-arm check (penalty / no penalty) on the first tier and
  keep latency under control with budget prompts and short-CoT SFT data.
- Reason: ScaleRL found the loss changes the asymptote, and JustRL found the penalty hurt.

**FC.3.6 Finance verifiers (§5.1, F5).** Use a relative tolerance (for example 1e-9 relative, or 1e-6 for
iteratively solved `xirr`) for every `f64` path. "Decimal-exact" applies only to `Decimal` outputs.

### FC.4 Overclaims

1. **§0.5 / §10, "beats 20B on the app's own tasks: yes, likely".** No cited result compares a 1-2B model with a 20B
   model under equal tools and equal tuning. The evidence is in-domain-trained vs prompted (GiGPO vs GPT-4o / Gemini),
   7-14B vs 32B (Arctic), SFT under a non-commercial licence and unverified (xLAM-2), or neither RL nor NL synthesis
   (FLAME, 10 of 14 settings).
2. **§10, maths "Partly".** The 1.7B only beats gpt-oss-20b at *low* effort, which untuned Qwen3-1.7B already ties
   (36.8 vs 37.1). POLARIS needs 90k-token generations at T 1.4 (FC row 6). This is not a like-for-like win.
3. **§0.5, "16k-token thinking that takes 15-22 minutes".** The published POLARIS numbers need more than 64k tokens:
   59-125 minutes per answer on the target CPU.
4. **§0.2 / ledger #2, "a 2026 replication direction … 32 A100-hours".** Direct-OPD is not a replication. Its cost
   leaves out about 11,520 A800-hours of teacher RL.
5. **Ledger #2, "about 10× cheaper than RL for equal gain".** One 8B ablation, teacher cost excluded, teacher 4-30×
   larger, not reproduced.
6. **Ledger #1, "median +8 over SFT+OPD".** Built from maximum gains over *base* models. The median base-relative gain
   in Prove is +2.3, and the direct formula-RL analogue gains +2.5 over SFT.
7. **§0.4 / §8 / ledger #4, ToolRL abstention erosion.** Wrong arms compared; RL raised irrelevance at 3B and 7B.
8. **Ledger #8, soft overlong penalty "at near-equal accuracy".** Contradicted by JustRL's ablation (−5 points,
   entropy collapse).
9. **§1, ScaleRL "mostly efficiency".** Leaves out the finding that the loss type changed the asymptote; CISPO / GSPO
   beat DAPO.
10. **§1.6 "RL on a distilled model reliably gives +10 to +20 AIME points at 1.5-1.7B".** Presented as settled. A
    standardised re-evaluation (2504.07086) finds most RL gains "only modest … far below prior claims" and prone to
    overfitting AIME'24. With 30 problems, the single-sample 95% CI is ±16-18 points [D].
11. **§0.5, "about 11× fewer fact-bits".** 8.6-11.8× after the MoE correction, and only at 1,000 exposures per fact.
12. **§5.1, "`rust_decimal`: exact decimal comparison".** The `f64` paths need a tolerance.
13. **§0.3, StateAlign headline.** Leaves out that no-tool hallucination stays at 56.1%.
14. **§0.4, RHB "grows with RL post-training".** A cross-model snapshot at evaluation time, not a measurement during
    training.

### FC.5 Items the research missed

| Item | Importance | Why it matters |
|---|---|---|
| **Fortune / Formula-R1** (2505.23667) | major | A direct formula-RL paper. RL trains 7-8B models to write executable spreadsheet formulas, rewarded on execution success and answer correctness. RL beats SFT by +2.5 on average (Qwen2.5-Coder-7B, 60.88 → 63.38, §4.3) with clear OOD gains. Table 5 is a sensitivity study of partial reward for executable-but-wrong formulas, which bears on §5's binary-reward choice. It refutes "no direct formula-RL paper" (ledger #1) and lowers the expected gain over SFT. |
| **SLM-SQL** (2507.22478) | major | SFT + RL at 0.5-1.5B on text-to-SQL. BIRD dev EX: 0.5B 56.87%, 1.5B 67.08%. The authors say the 1.5B surpasses XiYanSQL-QwenCoder-32B [A]. This is the closest published "1.5B beats 32B in-domain" result. It relies on corrective self-consistency (multiple samples), which costs latency on CPU. |
| **A Sober Look at Progress in LM Reasoning** (2504.07086) | major | Benchmarks are sensitive to seeds, decoding, prompts and even hardware. Under a standard protocol, most RL methods give "only modest improvements — far below prior claims" and overfit AIME'24; SFT generalises more consistently [A]. This undercuts the §1.6 table and requires multi-seed, fixed-harness evaluation in our plan. |
| **JustRL's own negative ablation** (2512.16649) | major | The overlong penalty, and the penalty plus a robust verifier, lowered AIME'24 (55 → ~50 → ~45) and collapsed entropy. The research ranks this penalty as its default length control. |
| **ScaleRL loss-type asymptote finding** (2510.13786 Figure 5a) | minor | CISPO / GSPO raise the asymptote over DAPO. A config change at zero cost, but it changes the default. |
| **Quantisation and reasoning models** (2504.04823) | minor | W8A8 and W4A16 are reported near-lossless, but lower bit-widths add "significant accuracy risks", and model size, origin and task difficulty decide how much is lost [A]. RL gains must be measured on the shipped quantised artefact, not in bf16. |
| **Negative-sample reinforcement** (2506.01347) | minor | Training on negative samples only kept or improved pass@k up to k = 256 on Qwen2.5-Math-7B, Qwen3-4B and Llama-3.1-8B. Positive-only training narrowed it [A]. A cheap variant for the pass@k-narrowing concern in §2. |
| **SFT Memorizes, RL Generalizes** (2501.17161) | minor | RL generalises to unseen rule variants where SFT memorises, but SFT is still needed first to stabilise format [A]. A counterweight to 2504.07086 that supports "SFT/OPD, then RL". |
| **Absolute Zero** (2505.03335) | minor | Self-proposed tasks checked by a code executor, with no external data [A]. A possible complement to hand-written generators. Not verified at 1-2B. |

### FC.6 Revised ranked technique ledger

Ranked by expected value for a 1-2B on-device model in the app (gain × evidence / cost), after the fact-check. All
gains are our estimates [D] on our holdouts.

| # | Technique | Change vs §9 | Expected gain for 1-2B [D] | Evidence after fact-check |
|---|---|---|---|---|
| 1 | Execution-verified RLVR on app-program synthesis (F1, F3, F4), differential testing on perturbed data | Gain lowered; evidence updated | +1 to +10 exact accuracy over SFT+OPD (median ~+3) | Moderate: Fortune (formula RL, +2.5 over SFT at 7B), SLM-SQL (1.5B), Arctic (7-14B); Prove / StateAlign mixed |
| 2 | OPD from a licensed stronger teacher before RL | Cost framing corrected | Most of the general-capability gain | Moderate-strong: one 8B ablation [A]; teacher cost excluded; Direct-OPD is weak-to-strong, not a replication |
| 3 | Anti-hacking hardening plus a **random-reward control arm** on every Qwen-base run | Moved up from #6 | Prevents fake gains | Strong: spurious rewards (2506.10947), RHB hardening −87.7% |
| 4 | Difficulty filtering and dynamic sampling (pass rate 10-90%) | Unchanged | Largest single DAPO step (+8 at 32B) | Strong [A], single run |
| 5 | CISPO (or GSPO) with token-level loss; overlong *filtering*; Clip-Higher only as a fallback | Merged #7 and #9; CISPO is now the default | Higher asymptote, stability | Moderate-strong: ScaleRL Figure 5a, MiniMax-M1 Figure 2 |
| 6 | State-checked multi-turn RL (F7) with collateral-damage and forbidden-call penalties | Gain lowered | +0 to +15 multi-turn success (median ~+4) | Moderate: GiGPO, Prove (median +2.3 over base), StateAlign (8B) |
| 7 | Abstain / ask / decline reward with paired states (F8), used as a **guard metric** | Reframed | Keeps irrelevance from falling; no expected gain | Mixed: ToolRL falls at 1.5B and rises at 3B/7B; TruthRL [A] |
| 8 | Multi-seed, fixed-harness evaluation on the quantised artefact (≥3 seeds, avg@k, our holdouts) | New | Avoids false wins | Strong: 2504.07086, 2504.04823 |
| 9 | GiGPO step-level grouping | Unchanged | +8 to +14 over GRPO in-domain at 1.5B | Moderate (one group, 3 seeds) |
| 10 | Void-turn and low-variance trajectory filtering | Unchanged | Stability | Moderate |
| 11 | Length control by budget prompts and short-CoT data; soft overlong penalty only after an A/B | Demoted, penalty disputed | Latency within budget | Disputed: DAPO +3 vs JustRL −5 |
| 12 | LoRA RL for iteration (Tina) | Unchanged | Parity-class for cheap iteration | Weak-moderate |
| 13 | Negative-sample-weighted updates (NSR / W-REINFORCE) to protect pass@k | New | Keeps pass@k diversity | Weak-moderate (one paper, ≤8B) |
| 14 | Prolonged RL with KL and reference resets (ProRL) | Unchanged | +5 to +20 on reasoning benchmarks; not tested on tool use | Moderate, about 16k H100-h |
| 15 | Competition-maths RLVR (POLARIS / JustRL recipes) | Stronger "not recommended" | Only with 64k-90k tokens; ~0 at 256-1k tokens | Strong for the benchmark; irrelevant to the product |
| 16 | Broad exploration, pass@k training, weight extrapolation | Unchanged | 0 to +1 at 2B | Weak |
| — | **Do not use as evidence:** spurious or format-only rewards, 1-shot Qwen-Math results, single-seed AIME'24 deltas under about 10 points, LLM-judge rewards where an exact verifier exists | Extended | — | Strong |

### FC.7 Arithmetic (re-run, our derivations)

Command: `nice -n 19 python3 -I work-rl-verifiable/fc/bin/fc_calc.py`. Excerpt of stdout:

```
== A. Knowledge capacity, PoLM 3.3 (2 bit/param at 1000 exposures; MoE 1.3x lower vs total)
  1.882B (research): 0.47 GB | 1.37B (text non-embed): 0.34 GB | 4.0B: 1.00 GB
  gpt-oss-20b dense-equivalent 21B: 5.25 GB; MoE /1.3: 4.04 GB; /1.5 (100 exp): 3.50 GB
  ratio dense 11.2x; MoE-adjusted 8.6x; with 1.37B 11.8x
== B. CPU decode at 12-18 tok/s
     256 tok: 14.2-21.3 s | 16000 tok: 14.8-22.2 min | 32000 tok: 29.6-44.4 min
   64000 tok: 59.3-88.9 min | 90000 tok: 83.3-125.0 min
== C. AIME binomial SE (30 problems, single sample)
  p=0.27: SE 8.1 (95% CI +/-15.9) | p=0.37: 8.8 | p=0.5: 9.1 (+/-17.9) | p=0.67: 8.6
== D. Qwen3 Table 21: OPD-RL AIME24 +6.8; RL-distill +12.6; OPD-distill +19.4; GPU-h ratio 9.96
  pass@64 AIME24: RL +0.0, OPD +3.3; AIME25: RL +0.0, OPD +3.4
== E. Direct-OPD incl. teacher RL: 32 A100-h + 11,520 A800-h ~ 11,552; transfer share 0.28%
== F. Prove BFCL MT gains base->Prove [10.2, 0.9, 3.7, 0.1] mean 3.73 median 2.3
== G. ToolRL irrelevance raw -> GRPO cold: 1.5B -26.05; 3B +28.84; 7B +14.02 (research pairing -14.9)
== H. POLARIS-1.7B 53.0 - gpt-oss low 37.1 = 15.9; Qwen3-1.7B 36.8 - 37.1 = -0.3; gpt-oss med 72.1 - POLARIS-4B 79.4 = -7.3
== I. DAPO steps: overlong filter +6, clip-higher +2, soft overlong +3, token-level +1, dynamic sampling +8
```

Budget tiers and harness load from §11 re-checked by hand:

- 8 × 40 = 320 h × $2.50 = $800
- 8 × 120 = 960 h × $5 = $4,800
- 32 × 500 = 16,000 h × $5 = $80,000
- 64 × 8 × 6 = 3,072 calls per step; at 60 s per step that is 51.2 calls/s

All match.

### FC.8 Sources checked in this review

**Primary text read** (arXiv HTML unless noted):

- 2505.09388 Qwen3 (Tables 17, 19, 21)
- 2508.10925 gpt-oss (Tables 3, 9)
- 2607.05394 Direct-OPD
- 2604.13016 Rethinking OPD
- 2505.10978 GiGPO (Table 1)
- 2606.03892 Prove (Table 6)
- 2611.16304 StateAlign
- 2602.12268 CM2
- 2504.13958 ToolRL (Table 1)
- 2605.02964 RHB
- 2506.10947 Spurious rewards
- 2503.14476 DAPO (Table 1)
- 2506.13585 MiniMax-M1 / CISPO (§3.1, Figure 2)
- 2510.13786 ScaleRL (Figure 5a)
- 2505.24864 ProRL
- 2512.16649 JustRL (compute, ablation)
- 2509.25760 TruthRL
- 2404.05405 Physics of LMs 3.3 (Results 1, 8, 9; model-size convention)
- 2301.13779 FLAME
- 2505.20315 Arctic-Text2SQL-R1 (Table 1)
- 2505.00024 Tool-N1 (Table 4)
- 2504.21233 Phi-4-mini-reasoning (Table 1)
- 2502.12143 Small models struggle to learn from strong reasoners
- 2512.07783 Pre / mid / post-training interplay
- 2505.23667 Fortune (§4.3, Tables 2, 5)
- 2507.22478 SLM-SQL

**Abstracts only** (export.arxiv.org): 2504.07086, 2501.17161, 2504.04823, 2506.01347, 2505.03335.

**Model cards and READMEs** (huggingface.co, raw.githubusercontent.com):

- POLARIS-4B card and POLARIS GitHub README (evaluation settings)
- Nemotron-Research-Reasoning-Qwen-1.5B
- DeepScaleR-1.5B-Preview
- JustRL-DeepSeek-1.5B
- Phi-4-mini-reasoning
- xLAM-2-3b-fc-r

**Repository** (read-only grep):

- `crates/emp-sheets` (workbook, dialect, limits, tests/functions)
- `crates/emp-store` (query engine, filter, doc walk, repo rows, nlp_dates)
- `crates/emp-finance` (amortize, debt, budget, forecast, goals, tax/engine, portfolio/perf, rules)

**Not verified this session:**

- the BFCL leaderboard values quoted via `../evaluation.md`
- the conference venues (JustRL ICLR 2026, RHB ICML 2026)
- the PoLM int4 "0.7 bit/param" figure
- 2504.20073 (echo trap)

## Gap-fill

*Added 2026-12-15 by a gap-fill pass. It covers the four major omissions listed in FC.5. Nothing above this heading
has been changed.*

**Method.** Each paper was read in full in arXiv HTML, converted to text with a local script. Settings, tables and
appendices were transcribed by hand. Some claims needed outside data. For SLM-SQL these were:

- the GitHub README;
- Hugging Face API metadata for the released models and the SynSQL-2.5M dataset;
- the XiYanSQL-QwenCoder-32B card;
- the BIRD leaderboard source, fetched from raw.githubusercontent.com because the bird-bench.github.io host was
  blocked by the proxy.

All arithmetic is in `work-rl-verifiable/gf/bin/gf_calc.py`. It was run with `nice -n 19 python3 -I`; the full output
is in GF.9. Labels are as in the Fact-check: **[A]** the authors report it, **[R]** another group reproduced it,
**[D]** our derivation, **[U]** not verified. Every [A] claim in this section was read in the primary text in this
session unless it is marked [U].

### GF.1 Bottom line: what changes

1. **The Fact-check misread Fortune, and ledger #1 goes back up a little.** The "+2.5 over SFT" in FC.3.4 and FC.5
   compares *RL from the instruct model with no SFT at all* against full SFT. The pipeline we would actually run
   (short cold-start SFT, then RL) beats full SFT by **+7.60** (Qwen2.5-Coder-7B) and **+9.10** (Llama-3.1-8B) in
   greedy single-pass accuracy (Table 2) [A, D].
   - The gain is about **+9-10 in-distribution** but only **+3.4 / +5.8 on the two out-of-distribution sets**.
   - SLM-SQL shows the same shape at 0.5-1.5B:
     - about +7.5 single-sample on BIRD dev, in-distribution;
     - +0.6 to +5.3 on Spider, which is out-of-distribution;
     - about 0 for the strongest 1.5B base.
   - Our holdouts are region-disjoint and OPD runs before RL, so the in-distribution numbers overstate what we will
     see.
   - New estimate for ledger #1: **+2 to +9 exact accuracy over SFT+OPD on region-disjoint holdouts, median ~+4 [D]**
     (was +1 to +10, median ~+3). It keeps rank #1.
2. **Reward shape: one more condition and a smaller number.** Fortune shows that partial credit for
   "executes but wrong" matters a great deal in RL-only training from a weak start: 57.98 → 72.32 on HiTab
   (Table 5) [A].
   - SLM-SQL (binary EX + 0.1 format) and Arctic (binary) show that a binary reward works *after* SFT.
   - §4.2's rule already says: binary by default, partial credit only for low-pass-rate families. Keep it.
   - **Lower the level-0 partial credit in §5.3 from 0.5 to about 0.2 of the correct reward.** Fortune's best value
     is 0.2 / 1.1 = 0.18 of the correct reward, and 0.4 / 1.1 = 0.36 is already worse [A, D].
   - Add an explicit exec-fail tier (0) below exec-wrong. Fortune's invalid-format tier (−2) corresponds to our
     `gate`.
3. **Length: drop the soft overlong penalty from the default reward (stronger than FC.3.5).** JustRL's ablation is
   real but confounded:
   - it is a single run;
   - the verifier arm is stacked on top of the penalty arm.

   DLER (2510.15110) shows that a truncation penalty with correct optimisation cuts length by 77% without losing
   accuracy. For our tasks, outputs are short: Fortune's formulas average 5.7-44.9 characters (Table 9) and the
   thinking budgets are 0 / 256 tokens. So:
   - use a **hard cap where truncation fails the gate** (which already acts as a DLER-style truncation penalty);
   - use dynamic sampling;
   - monitor entropy and truncation rate.

   The soft `p_length` term stays out unless an A/B in T0 justifies it.
4. **The evaluation protocol becomes a ranked item (#4), not a footnote.** Sober Look finds that reported AIME'24
   gains keep between 15% and 100% of their size under a standardised protocol:
   - Open-RS keeps 15% and is not significant.
   - DeepScaleR keeps 58% and is not significant on AIME'24 at p < 0.01, though it is significant on AIME'25.
   - ProRL keeps 100%.

   Every pilot must report:
   - a paired test on at least 1,000 tasks per family, which detects about 3-4 points (GF.9 block D);
   - the shipping GGUF artefact with a pinned llama.cpp build and thread count;
   - greedy decoding;
   - at least 2 training seeds wherever the claimed effect is under 5 points.

   None of the four papers reports training-seed variance.
5. **§1.6 needs relabelling.**
   - ProRL / Nemotron-RR: **[R]**, reproduced.
   - DeepScaleR: **partially reproduced**.
   - Open-RS: **failed to replicate**.
   - STILL-3: **not significant**.
   - Tina, POLARIS, JustRL and Phi-4-mini-reasoning: **unreplicated**.

   "RL on a distilled 1.5B reliably gives +10 to +20 AIME points" becomes: **"+8 to +20 when the run is long and the
   result has been re-evaluated independently; cheap short runs are indistinguishable from noise."**
6. **The "beat 20B" answer does not change in direction, but it gets a sharper shape.** SLM-SQL is the best
   published 1-2B vs ≥20B in-domain result found. It is not a clean win:
   - **On the hidden test it ties a 32B model within about 1 SE** (70.49 vs 69.03; difference / SE = 0.95).
   - It needs **64 + 8 samples against the 32B's 1-7 candidates**.
   - The 32B model is only SFT-trained.
   - **With one sample the 1.5B trails the 32B by about 5 points on dev.**
   - A 7B model with RL and at most 7 candidates (Arctic-7B) matches it.

   Our answers stay the same:
   - "plausible, untested (low-medium)" for app tasks against a *prompted* 20B;
   - "no at matched compute" for competition maths.

   **Add a row:** against a *domain-tuned* 20-32B at matched test-time compute, the published answer is **no**.
7. **Small findings that adjust the plan.**
   - Formulas are a good target language for small models. After RL, formulas score 64.23 vs Python 64.00 vs
     SQL 55.60 (Fortune Table 3, 7B) [A].
   - Short reasoning of at most 512 tokens helps only *after* RL: +2.91 after RL, −3.11 zero-shot (App. I) [A].
     This supports the plan: 256-token thinking in the agent tier, trained with RL, and no thinking in the inline
     tier.
   - Execution-based voting has measurable headroom:
     - the upper bound exceeds the vote by 0.4-13.9 points (Fortune Table 7);
     - SLM-SQL gains +2.24 going from 16 to 64 samples.

     On CPU it is affordable only at small k for explicit actions (GF.6).
   - **Fortune v4 is internally inconsistent** (GF.2.4). Use its tables, not its abstract.

### GF.2 Fortune / Formula-R1 (2505.23667)

v1 2025-05-29; v4 2026-11-24 (the version read). Reviewed on OpenReview (id 1ajZG0sKKz). CC BY 4.0.

#### GF.2.1 Setup [A]

| Item | Value |
|---|---|
| Models | Qwen2.5-Coder-7B-Instruct, Llama-3.1-8B-Instruct |
| Algorithm | PPO in verl; actor LR 1e-6, critic LR 1e-5; KL 0.001; temperature 0.6; max response 512 tokens (reasoning plus answer); 8×H100 |
| Executor | Python `formulas` library (spreadsheet formula evaluation) |
| Reward (Eq. 6) | −2 invalid format; 0 execution fails; 0.3 executes but wrong; 1.1 correct |
| Data | 45,198 RL examples. Full-SFT arm: 31,840 GPT-4o-distilled, rejection-filtered examples. Cold start: 10,000 examples. App. E says, from "empirical experience" with no table shown, that about 500 suffice and that more SFT "may" lower the RL ceiling. |
| Evaluation | Table 2: greedy single pass, exact match with numeric tolerance. Seven benchmarks; AIT-QA and TableBench are out-of-distribution. Table 1: 10-sample self-consistency. |
| Variance | Single training runs; no seeds or error bars (App. A). |
| Licence of the SFT data | GPT-4o-distilled, so OpenAI's terms apply to reuse as training data [U, not re-checked]. No released Formula-R1 weights were found on Hugging Face. |

#### GF.2.2 Table 2: the comparison that matters (formula reasoning, greedy, accuracy %) [A, D]

| Arm (vs full SFT) | Qwen2.5-Coder-7B overall | Llama-3.1-8B overall | Per-set deltas (WikiTQ, TabFact, FinQA, HiTab, MultiHiertt, AIT-QA*, TableBench*) |
|---|---|---|---|
| Full SFT (reference) | 60.88 | 59.08 | — |
| RL from instruct, no SFT | 63.38 (**+2.51**) | 58.20 (**−0.88**) | Qwen +4.34, +6.03, +3.83, −0.64, −0.96, +5.05, −0.11; Llama −1.98, +7.61, +2.35, −4.61, −14.60, +5.83, −0.79 |
| Cold-start SFT + RL | 68.48 (**+7.60**) | 68.18 (**+9.10**) | Qwen +7.44, +8.02, +10.88, +6.06, +14.10, +3.02, +3.69; Llama +10.87, +10.56, +13.49, +6.75, +10.55, +6.34, +5.16 |
| — of which in-distribution (5 sets) | +9.30 | +10.44 | |
| — of which out-of-distribution (*, 2 sets) | +3.35 | +5.75 | |

The means of the seven per-set values reproduce the reported overall figures exactly (GF.9 block A).

**Correction to FC.3.4 and FC.5.** The "+2.5 over SFT" is the first RL row. For Llama the same row is −0.88: RL with
no SFT *loses* to SFT. The second row is the right analogue of our plan. Two caveats on that row:

- The SFT arm is not data-matched. The full-SFT arm uses 31,840 distilled examples; the RL arm uses 10,000 for cold
  start plus 45,198 RL prompts.
- All rows are single runs.

#### GF.2.3 Other results bearing on the plan [A]

| Finding | Numbers | Use for us |
|---|---|---|
| Partial-reward sensitivity (Table 5; HiTab, Qwen-7B, RL-only from instruct) | exec-but-wrong reward 0.0 → 57.98; 0.1 → 70.64; 0.2 → 72.32; 0.3 → 72.04; 0.4 → 70.53 | Partial credit matters when starting weak; too much hurts. Our 0.5 is outside the tested range, so use about 0.2 of the correct reward (GF.1 item 2). Tested only RL-only, not after SFT. |
| Target language (Table 3; flat tables, Qwen-7B) | After RL: Formula 64.23, Python 64.00, SQL 55.60. Zero-shot: 37.99 / 35.64 / 11.84 | Spreadsheet formulas are at least as learnable as Python for a small model. Supports F1. |
| Hierarchical tables (Table 6, zero-shot) | Formula 33.64 vs Python 27.35 overall (HiTab, MultiHiertt, AIT-QA) | Same direction. |
| Reasoning before the answer (App. I, Table 8) | After RL: without reasoning 60.47 → with 63.38 (+2.91). Zero-shot: 39.24 → 36.13 (−3.11). Budget ≤512 tokens in total | Short thinking pays only once trained with RL. Inline (no thinking) gives up about 3 points [D, transferred from 7B]. |
| Self-consistency (Table 1; 10 samples) | Formula-R1: WikiTQ 75.27, TabFact 85.08, HiTab 78.84, FinQA 70.10, AIT-QA* 83.50. Formula-R1-Plus (5 text + 5 formula): 87.53 / 95.06 / 89.83 / 84.22 / 95.53* | Hybrid text + formula voting is strong, but uses 10 samples. |
| Oracle headroom (Table 7, upper bound minus vote) | Formula-R1: 0.38-11.41 (TabFact 11.41). Plus: 2.53-13.93 (TableBench 13.93) | Better selection (for example re-ranking by execution agreement) has room. |
| Formula length (Table 9) | Mean 5.7-44.9 characters per formula | Outputs are tiny, so length penalties are nearly moot for F1. |

#### GF.2.4 Internal inconsistencies in v4 (flag) [D]

- The abstract gives Formula-R1-Plus as WikiTQ 82.54, HiTab 87.24, FinQA 80.47 and AIT-QA 93.20, and §4.2 repeats
  FinQA 80.47 and an AIT-QA gain of 30.9. Table 1 gives 87.53, 89.83, 84.22 and 95.53: 2.3-5.0 points higher.
- The text gives MultiHiertt / TableBench as 40.85 / 35.22 (R1) and 51.73 / 44.96 (Plus). Table 7 gives 58.48 / 42.13
  and 68.40 / 47.23.
- The text says "the gap between upper bound and actual performance reaches 19 points on MultiHiertt and 17 on
  TableBench". That matches the *text* numbers (71.29 − 51.73 = 19.56; 61.16 − 44.96 = 16.20), not Table 7 (2.89 and
  13.93).
- "Surpasses TabAF by approximately 12, 35 and 29 points" matches the abstract numbers (11.07, 35.40, 30.87), not
  Table 1 (11.07, 39.15, 33.20).
- The text cites "82.41% vs 67.54% on TabFact with 5 Formula", but Table 7 has no "5 Formula" row for Formula-R1.

Likely cause: tables were updated between versions and the text was not [U]. **Use the conservative (text) numbers
for any headline.** The Table 2 comparisons used above are internally consistent.

### GF.3 SLM-SQL (2507.22478)

v1 2025-07-30, described by the authors as "work in progress". Not peer reviewed. Code and README:
github.com/CycloneBoy/slm_sql (README dated Aug 1, 2025).

#### GF.3.1 Recipe [A]

- **SFT** on SynSQL-Think-916K, derived from SynSQL-2.5M (Apache-2.0 per HF metadata).
- **GRPO** on BIRD train (9,428 examples).
  - Reward: execution match plus 0.1 for format, so binary in substance.
  - 6 rollouts; clip 0.2 / 0.28; LR 3e-6; 4 × 80 GB GPUs.
- **Inference:** corrective self-consistency (CSC).
  - 64 SQL samples, then 8 merge-revision samples from a separately trained 0.5B merge model.
  - Each setting is averaged over 3 inference runs.
  - Training runs are single.
- **Licences** (HF tags): SLM-SQL-1.5B is Apache-2.0; the other SLM-SQL models are CC-BY-NC-4.0. The XiYan card says
  Apache-2.0.

#### GF.3.2 Results [A, D]

| Measure | 0.5B (Qwen2.5-Coder) | 1.5B (Qwen2.5-Coder) | Note |
|---|---|---|---|
| BIRD dev EX, full pipeline (Table 2, CSC 64+8) | 56.87 | 67.08 | Other bases: Qwen3-0.6B 59.52, Llama-3.2-1B 54.78, DeepSeek-Coder-1.3B 62.19 |
| BIRD dev, SFT only (Table 6, no CSC) | 43.10 | 54.18 | Recomputed from the difficulty splits (925 / 465 / 144) |
| BIRD dev, SFT + RL (Table 6, no CSC) | 50.59 | **61.87** | The table prints 50.59 for 1.5B, a copy of the 0.5B cell. The recomputed weighted mean is 61.87 |
| RL gain over SFT, no CSC | +7.50 | +7.69 | In-distribution |
| RL gain over SFT, with CSC (Table 4 ablation) | +5.35 | +4.17 | Voting absorbs part of the RL gain |
| SFT gain, with CSC (Table 4) | +21.93 | +8.89 | SFT does most of the work at 0.5B |
| Spider (out-of-distribution, trained on BIRD only; Table 3, SC = 16 samples, CSC = 16+8) RL − SFT, dev SC / dev CSC / test SC / test CSC | +5.29 / +3.80 / +3.16 / +2.78 | **+0.62 / +0.06 / +1.07 / −0.07** | Llama-1B +3.86 / +2.94 / +3.99 / +3.43; DeepSeek-1.3B +2.61 / +1.80 / +1.92 / +0.89; Qwen3-0.6B +4.03 / +2.94 / +2.41 / +1.91 |
| Inference cost (Table 5, one RTX 4090D) | — | 16 samples 1.95 s/question (EX 64.84); 64 samples 6.29 s/question (EX 67.08) | 16 → 64 samples adds +2.24 EX for 3.2× the time |

The RL gain out-of-distribution shrinks as the base gets stronger, and reaches about 0 for the best 1.5B base [D].

#### GF.3.3 Against larger models: BIRD leaderboard [A, D]

The organisers score the hidden test set. Values were read from the leaderboard's page source (main EX table and
single-trained-model track).

| System | Size | Candidates | Dev EX | Test EX |
|---|---|---|---|---|
| SLM-SQL + Qwen2.5-Coder-1.5B | 1.5B | 64 + 8 (CSC) | 67.08 | **70.49** |
| XiYanSQL-QwenCoder-32B | 32B | "Few" (1-7) | 67.01 | 69.03 |
| OmniSQL-7B | 7B | — | 69.04 | 67.97 |
| CSC-SQL + Qwen2.5-Coder-7B | 7B | CSC | 69.19 | 71.72 |
| OmniSQL-32B | 32B | — | 69.23 | 72.05 |
| Arctic-Text2SQL-R1-7B (single-model track) | 7B | Few | 70.70 | 70.43 |
| Arctic-Text2SQL-R1-14B (single-model track) | 14B | Few | 71.40 | 72.22 |
| Arctic-Text2SQL-R1-32B (single-model track) | 32B | Few | 72.20 | 73.84 |
| SLM-SQL + Qwen2.5-Coder-0.5B | 0.5B | 64 + 8 | 56.87 | 61.82 |

The efficiency table (R-VES) is consistent: SLM-SQL-1.5B 65.25 vs XiYan-32B 64.65. SLM-SQL is not entered in the
single-trained-model track.

Our reading [D]:

- **Test:** +1.46 for the 1.5B over the 32B. With n ≈ 1,789 test questions [U, size not re-checked], the SE of an
  unpaired difference is about 1.54, so difference / SE = 0.95: **a tie**.
- **Dev:** +0.07, also a tie.
- **Test-time compute:** 72 generations against at most 7, so 10× or more.
- **Single sample:** the 1.5B reaches 61.87 on dev (SFT + RL, no CSC), which is **−5.14** against XiYan-32B's dev 67.01.
- **Against prompted generalists** (XiYan card, M-Schema prompt, dev): GPT-4o-0806 58.47, Gemini-1.5-pro 61.34,
  Claude-3.5-Sonnet 53.32. The single-sample 1.5B is +3.40 over GPT-4o and +0.53 over Gemini. These are different
  harnesses and prompts, so treat them as indicative only.
- **On our CPU:** 64 samples × ~300 tokens takes **18-27 minutes per question** at 12-18 tok/s, so CSC-64 is not
  usable. One sample takes 0.3-0.4 min; 16 samples take 4.4-6.7 min (GF.9 block B).

### GF.4 A Sober Look at Progress in LM Reasoning (2504.07086)

v1 2025-04-09; v2 2025-10-06 (read). COLM 2025.

#### GF.4.1 Variance findings [A]

| Source of variance | Size | Setting |
|---|---|---|
| Evaluation seed | Pass@1 SD of 5-15 points across seeds; up to 15% on AIME'24 and 13% on AMC'23 | 20 seeds, nine models |
| Temperature | Up to 15% | Same |
| top-p | Up to 8% | Same |
| Hardware | Up to 8% (OpenRS-1.5B) and 6% (R1-Distill-7B) on AIME'24 | Five compute clusters with different GPU types |
| Residual non-determinism | Consecutive runs on the same A100 cluster with the same stack and seeds: Bespoke-Stratos-7B 19.3-23.0 on AIME'24 | Identical hardware, updated stack |
| Framework | 1-2 points (S1.1-7B: lighteval 22.2 vs evalchemy 17.7) | — |
| Recommendation | "Bootstrapping over 30 runs ... should be considered a minimal standard" (Takeaway 3) | The paper itself uses 10 seeds for AIME / AMC and 3 elsewhere |
| Standard harness | LightEval 0.8.1 + vLLM, A100, max 32,768 tokens, each model's own decoding parameters (Table 8) | — |

#### GF.4.2 Standardised re-evaluation of the §1.6 models (Table 3, pass@1 mean ± SD) [A, D]

Base for all rows: DeepSeek-R1-Distill-Qwen-1.5B. AIME'24 28.7 ± 4.8, AIME'25 22.3 ± 5.2, AMC'23 71.5, MATH500 84.9,
Minerva 30.5, Olympiad 52.4. In the table, \* means p < 0.01 and \*\* means p < 0.001 (paired t-test vs base).

| Model | Authors' AIME'24 gain | Standardised AIME'24 | Gain kept | Other benchmarks | Status for §1.6 |
|---|---|---|---|---|---|
| Nemotron-RR (ProRL) | +19.6 (28.54 → 48.13) | 48.3 ± 6.3\*\* (+19.6) | 100% | AIME'25 33.0\*; AMC 87.0\*\*; MATH500 91.0\*\*; Olympiad 62.8\*\* | **[R] reproduced** |
| DeepScaleR | +14.3 (28.8 → 43.1) | 37.0 ± 6.6 (+8.3, not significant) | 58% | AIME'25 30.3\*\* (+8.0); MATH500 87.8\*\*; Olympiad 55.5\*\* | **partially reproduced** |
| STILL-3 | +10.5 | 34.7 ± 5.5 (+6.0, not significant) | 57% | None significant | **not significant** |
| Open-RS (best of RS1-3) | +17.9 (→ 46.7) | 28.9-31.3 (+2.6 at best, not significant) | 15% | None significant | **failed to replicate** |
| FastCuRL | — | 36.3\* | — | MATH500 87.5\*\*, Olympiad 56.7\*\* | not in §1.6 |
| DisCO-logL | — | 39.0 (not significant) | — | AIME'25 31.7\*, Olympiad 58.6\*\* | not in §1.6 |
| Tina, POLARIS, JustRL, Phi-4-mini-reasoning | — | not evaluated | — | — | **unreplicated** |

Other relevant rows:

- DAPO-32B: 43.0 ± 4.0\*\* against the paper's 50, so 7.0 lower under standardisation, though still a very large gain
  over Qwen2.5-32B base (8.0).
- OpenThinker3-7B (SFT): 66.7.
- OpenR1-7B (SFT): 48.3.

Qualitative findings [A]:

- RL (DeepScaleR, FastCuRL) gives a *lower* pass@k than the base for every k up to 128; SFT does not.
- Incorrect answers are longer.
- Qwen2.5-Math reacts to spurious prompts.

**Wording drift (flag).**

- v1's abstract said "RL approaches yield only modest improvements". v2 says "*most* RL approaches yield only modest
  improvements — far below prior claims".
- The v2 Table 3 caption still says "RL-trained methods do not yield meaningful performance gains". The table itself
  shows significant gains for ProRL, DAPO, DeepScaleR (AIME'25) and DisCO.
- The accurate summary: **cheap, short RL runs at 1.5B mostly do not survive; long, well-engineered runs do.**

### GF.5 JustRL's negative ablation (2512.16649) and the counter-evidence

v1 2025-12-18.

#### GF.5.1 Setup [A]

- **Training:** GRPO in veRL with a binary DAPO-style rule verifier; clip [0.8, 1.28]; no KL and no entropy
  regularisation; LR 1e-6; batch 256; 8 rollouts; temperature 1.0; max response 15k tokens (16k context); data
  DAPO-Math-17k; 32 A800 for about 15 days.
- **Evaluation:** avg@32 (avg@4 on MATH-500, Minerva and OlympiadBench); temperature 0.7; top-p 0.9; 32k tokens;
  CompassVerifier-3B as a second checker.
- **Response length** fell from about 8k to 4-5k tokens *without* any length penalty.

#### GF.5.2 Ablation (Figure 3; single runs of 3,000+ steps; AIME'24 plateau read from the text) [A]

| Arm | AIME'24 plateau | Entropy | Confound |
|---|---|---|---|
| Baseline (JustRL recipe) | ~55 | 1.2-1.4 | — |
| + DAPO overlong penalty (last 4k tokens) | ~50 (−5) | ~0.5-0.6 | — |
| + overlong penalty + "robust" DeepScaleR verifier | ~45 (−10) | ~0.5-0.6 | Stacked on the penalty arm, so there is **no verifier-only arm** |

The authors call the ablations limited.

#### GF.5.3 Counterpoint: DLER (2510.15110, 2025-10-16) [A]

- A simple truncation length penalty with batch-wise reward normalisation, higher clipping and dynamic sampling.
- On R1-Distill-1.5B: average length 10,499 → 2,466 tokens (−77%) while AIME'24 rises 29.79 → 34.38 (Table 1).
- DLER attributes earlier length-penalty failures to optimisation problems (advantage bias, entropy collapse, sparse
  reward), not to the penalty itself.
- Caveat [D]: the comparison is against the *starting* model, not against RL without a penalty at equal steps. It
  shows that a penalty *need not* hurt; it does not measure what the penalty costs.

#### GF.5.4 What we do [D]

| Decision | Reason |
|---|---|
| Remove the soft `p_length` term from the default §5.3 reward | One negative single-run result (JustRL) and one positive result whose recipe differs (DLER). Our outputs are short. |
| Hard token cap per tier; a truncated output fails `gate` | Equivalent to a truncation penalty, with no tuning |
| Keep dynamic sampling and batch-level normalisation; log entropy and truncation rate; alarm if entropy falls below 50% of its step-0 value | These are the failure mechanisms DLER and JustRL name |
| Verifiers stay strict: exact engine match, with relative tolerance only on `f64` paths (FC.3.6); no lenient or LLM-judge verifier | JustRL's "robust verifier" arm got worse. A looser verifier is a source of reward hacking. |
| If length matters for the agent tier, run a DLER-configured penalty as the B arm of a 2-arm T0 test with 2 seeds | Do not decide from a single run either way |

### GF.6 Changes to conclusions, ledger and "beat 20B"

| Item in the file | Before (Fact-check) | After (Gap-fill) | Basis |
|---|---|---|---|
| Ledger #1 gain (FC.6) | +1 to +10 over SFT+OPD, median ~+3; "Fortune +2.5 over SFT" | **+2 to +9 on region-disjoint holdouts, median ~+4; up to ~+10 in-distribution [D]** | Fortune pipeline +7.6 / +9.1 (ID +9.3 / +10.4, OOD +3.4 / +5.8); SLM-SQL ID +7.5 / +7.7, OOD +0.6 to +5.3. Held-out values [0.62 … 5.75], median 3.86 (GF.9 block G). Discounted because OPD comes first. All sources are single training runs. |
| "No direct formula-RL paper" (§9 ledger #1) | Refuted by FC | Still refuted; Fortune is the direct analogue at 7-8B, and the formula language suits small models (Table 3) | Fortune Tables 2 and 3 |
| §4.2 / §5.3 partial credit | Binary; level-0 partial credit 0.5 until pass rate > 0.2 | Binary after SFT (unchanged). Level-0 partial credit is **about 0.2** of the correct reward, with an exec-fail tier of 0 below it | Fortune Table 5 (0.0 → 57.98, 0.2 → 72.32, 0.4 → 70.53); SLM-SQL and Arctic binary after SFT |
| §5.3 `p_length`, FC.3.5 | Not default; 2-arm check | **Removed from the reward**; hard cap plus truncation fails `gate`; DLER-style arm only as an A/B | GF.5 |
| FC.6 #8 evaluation protocol | ≥3 seeds, avg@k | **Moved to #4.** Paired McNemar on ≥1,000 tasks per family (minimum detectable effect 2.8-4.0 points); pinned GGUF / llama.cpp / threads; greedy; 10-30 evaluation runs for any set under 100 items; ≥2 training seeds when the claim is under 5 points; evaluation and training variance reported separately | Sober Look Table 3 and Takeaway 3; GF.9 block D |
| §1.6 "reliably +10 to +20 AIME points at 1.5-1.7B" | Flagged as overclaim (FC.4 #10) | **+8 to +20 for long runs that have been independently re-evaluated; cheap runs indistinguishable from noise.** Per-row status as in GF.4.2 | Sober Look v2 Table 3 |
| FC.6 #12 LoRA RL (Tina) | Cheap iteration | Iteration tool only; **never gain evidence** | Tina not re-evaluated; Open-RS, the closest cheap run, failed |
| "Do not use as evidence" | Spurious rewards, 1-shot, single-seed AIME deltas under ~10 points, LLM-judge rewards | **Add:** cheap single-run AIME gains that failed standardised re-evaluation (Open-RS, STILL-3); Fortune headline numbers where text and tables disagree; SLM-SQL Table 6's 1.5B SFT+RL "All" cell | GF.2.4, GF.3.2, GF.4.2 |
| Agent-tier thinking | ~256 tokens per turn | Unchanged, now with direct support: thinking helps only after RL (+2.91), and hurts zero-shot (−3.11) | Fortune App. I |
| Inference-time voting | Not in the ledger | **New item, small k only.** k = 3-5 short formulas, chosen by execution agreement, for explicit agent actions. 5-25 s of decode on CPU. Never for ghost text. Expected +1 to +4 [D / U] | Fortune Tables 1 and 7; SLM-SQL Table 5; GF.9 block G |
| Beat 20B, app tasks vs *prompted* 20B with the same tools | Plausible, untested (low-medium) | **Unchanged** | No 1-2B vs 20B result with equal tools exists; SLM-SQL compares with an SFT-tuned 32B |
| Beat 20B, vs a *domain-tuned* 20-32B | Not stated | **New row: no at matched test-time compute.** A tie only with 10× or more samples | SLM-SQL vs XiYan-32B (GF.3.3); Arctic-7B matches it with ≤7 candidates |
| Beat 20B, competition maths | No at matched compute | **Unchanged**; Sober Look strengthens it (the cheap 1.5B gains shrink) | GF.4.2 |

### GF.7 Revised ranked technique ledger (GF ledger)

Ranked by expected value for a 1-2B on-device model in the app: gain × strength of evidence ÷ cost. This supersedes
FC.6. All gains are our estimates [D] on our region-disjoint holdouts, measured on the shipped quantised artefact.

| # | Technique | Change vs FC.6 | Expected gain for 1-2B [D] | Evidence after gap-fill |
|---|---|---|---|---|
| 1 | Execution-verified RLVR on app-program synthesis (F1, F3, F4) after cold-start SFT / OPD, with differential testing on perturbed data | Gain revised upward; evidence filled in | +2 to +9 exact accuracy over SFT+OPD (median ~+4); up to ~+10 in-distribution | Moderate: Fortune (7-8B, +7.6 / +9.1 pipeline, OOD +3.4 / +5.8); SLM-SQL (0.5-1.5B, ID +7.5 / +7.7, OOD 0 to +5.3); Arctic (7-14B). All single runs. |
| 2 | OPD from a licensed stronger teacher before RL | Unchanged | Most of the general-capability gain | Moderate-strong (FC.3.2 caveats stand) |
| 3 | Anti-hacking hardening plus a random-reward control arm on every Qwen-base run | Unchanged | Prevents fake gains | Strong |
| 4 | **Evaluation protocol:** paired test on ≥1,000 tasks per family, pinned GGUF / llama.cpp / threads, greedy, ≥2 training seeds for effects under 5 points, 10-30 runs for small sets | Moved up from #8; made concrete | Avoids false wins worth 5-15 points | Strong: Sober Look (gains kept 15-100%), 2504.04823 |
| 5 | Difficulty filtering and dynamic sampling (pass rate 10-90%) | Unchanged | Largest single DAPO step (+8 at 32B) | Strong [A], single run |
| 6 | CISPO (or GSPO) with token-level loss; overlong *filtering*; **hard cap with truncation failing `gate`**; entropy and truncation monitoring | Length handling folded in | Higher asymptote, stability, latency in budget | Moderate-strong: ScaleRL, MiniMax-M1, DLER, JustRL |
| 7 | **Graded execution reward only for low-pass-rate families:** invalid (gate 0) < exec-fail 0 < exec-wrong ~0.2 < correct 1; binary once pass rate > 0.2 | New as a separate item (was a §5.3 detail); value lowered from 0.5 | Avoids collapse when starting weak (about 14 points in Fortune's RL-only setting); ~0 after SFT | Moderate: Fortune Table 5 (single run, HiTab, 7B) |
| 8 | State-checked multi-turn RL (F7) with collateral-damage and forbidden-call penalties | Unchanged | +0 to +15 multi-turn success (median ~+4) | Moderate |
| 9 | **Short reasoning (≤256-512 tokens) trained with RL in the agent tier; none in the inline tier** | New | ~+3 for agent actions over no-think; negative without RL | Weak-moderate: Fortune App. I (7B, one run) |
| 10 | Abstain / ask / decline reward with paired states (F8) as a guard metric | Unchanged | Keeps irrelevance from falling | Mixed |
| 11 | **Small-k execution voting** (k = 3-5, agreement of engine results) for explicit agent actions only | New | +1 to +4 [D / U]; 5-25 s extra decode on CPU | Moderate for multi-sample gains (Fortune Tables 1 and 7, SLM-SQL Table 5); unmeasured at k ≤ 5 on CPU |
| 12 | GiGPO step-level grouping | Was #9 | +8 to +14 over GRPO in-domain at 1.5B | Moderate (one group, 3 seeds) |
| 13 | Void-turn and low-variance trajectory filtering | Was #10 | Stability | Moderate |
| 14 | Soft overlong penalty (DLER-configured) as an A/B arm only | Was #11; removed from the default | 0 for short-output families; maybe latency for the agent tier | Disputed: DAPO +3, JustRL −5, DLER −77% length at no loss vs start |
| 15 | Negative-sample-weighted updates (NSR / W-REINFORCE) to protect pass@k | Was #13 | Keeps pass@k diversity | Weak-moderate; Sober Look confirms that RL narrows pass@k at 1.5B |
| 16 | Prolonged RL with KL and reference resets (ProRL) | Was #14; evidence upgraded | +5 to +20 on reasoning benchmarks; untested on tool use | **Moderate-strong: the one 1.5B RL result that reproduced [R]**; about 16k H100-h; the CC-BY-NC checkpoint cannot be used |
| 17 | LoRA RL for iteration (Tina) | Was #12; demoted | Iteration speed only | Weak as gain evidence (unreplicated) |
| 18 | Competition-maths RLVR (POLARIS / JustRL recipes) | Unchanged, not recommended | Only with 64k-90k tokens; ~0 at 256-1k tokens | Strong for the benchmark; irrelevant to the product |
| 19 | Broad exploration, pass@k training, weight extrapolation | Unchanged | 0 to +1 at 2B | Weak |
| — | **Do not use as evidence:** spurious or format-only rewards; 1-shot Qwen-Math; single-seed AIME'24 deltas under ~10 points; LLM-judge rewards where an exact verifier exists; **cheap runs that failed standardised re-evaluation (Open-RS, STILL-3); Fortune abstract / text numbers that contradict its tables; SLM-SQL's 1.5B SFT+RL Table 6 "All" cell** | Extended | — | Strong |

### GF.8 "Can a 1-2B model beat 20B-class models?" (supersedes the FC.3.3 table)

| Domain | FC.3.3 | Gap-fill | Why |
|---|---|---|---|
| App verifiable tasks vs a *prompted* 20B with the same tools | Plausible, untested (low-medium) | **Plausible, untested (low-medium)**. Unchanged. | Closest analogue: SLM-SQL-1.5B single-sample 61.87 vs prompted GPT-4o 58.47 on BIRD dev (different harnesses). Must be measured on our holdouts against gpt-oss-20b. |
| App verifiable tasks vs a *domain-tuned* 20-32B | — | **No at matched test-time compute** | SLM-SQL-1.5B ties XiYan-32B only with 72 generations vs ≤7 (test 70.49 vs 69.03, diff / SE 0.95); with one sample it trails by 5.14 on dev. Arctic-7B with ≤7 candidates matches it. |
| App tasks where we can afford k = 3-5 votes (explicit agent actions) | — | **Possible against prompted 20B; untested** [D] | Voting gains are real (Fortune, SLM-SQL) and the engines make agreement cheap to check; latency 5-25 s on CPU |
| Competition maths, pass@1 | No at matched compute | **No at matched compute.** Unchanged. | Sober Look: cheap 1.5B RL gains mostly do not survive; ProRL's do, but need 16k H100-h and 32k-token generations |
| Factual knowledge | No (8.6-11.8× fewer bits) | No. Unchanged. | — |

### GF.9 Arithmetic (our derivations)

Command: `nice -n 19 python3 -I work-rl-verifiable/gf/bin/gf_calc.py`. Full stdout:

```
== A. Fortune (2505.23667v4) Table 2, greedy single pass, accuracy %
  Qwen  sft  mean of 7 = 60.88 (reported overall 60.88)
  Qwen  rl   mean of 7 = 63.38 (reported overall 63.38)
  Qwen  rlcs mean of 7 = 68.48 (reported overall 68.48)
  Llama sft  mean of 7 = 59.08 (reported overall 59.08)
  Llama rl   mean of 7 = 58.20 (reported overall 58.2)
  Llama rlcs mean of 7 = 68.18 (reported overall 68.18)
  Qwen formula: RL(no SFT) - SFT overall +2.51; per set +4.34, +6.03, +3.83, -0.64, -0.96, +5.05, -0.11
  Qwen formula: (CS-SFT+RL) - SFT overall +7.60; per set +7.44, +8.02, +10.88, +6.06, +14.10, +3.02, +3.69
     ID mean (5 sets) +9.30; OOD mean (AIT-QA, TableBench) +3.35
  Llama formula: RL(no SFT) - SFT overall -0.88; per set -1.98, +7.61, +2.35, -4.61, -14.60, +5.83, -0.79
  Llama formula: (CS-SFT+RL) - SFT overall +9.10; per set +10.87, +10.56, +13.49, +6.75, +10.55, +6.34, +5.16
     ID mean (5 sets) +10.44; OOD mean (AIT-QA, TableBench) +5.75
  Appendix F Table 5 (Qwen RL-only, HiTab): partial 0.0 -> 57.98, 0.2 -> 72.32: diff 14.34
  Appendix I Table 8 overall: RL w/o reasoning 60.47, with 63.38: diff 2.91 | zero-shot 39.24 -> 36.13: -3.11

== B. SLM-SQL (2507.22478v1)
  1.5B base        weighted 46.81 vs table 'All' 46.81
  1.5B SFT         weighted 54.18 vs table 'All' 54.17
  1.5B SFT+RL      weighted 61.87 vs table 'All' 50.59
  1.5B SFT+RL+CSC  weighted 67.15 vs table 'All' 67.14
  0.5B SFT         weighted 43.10 vs table 'All' 43.09
  0.5B SFT+RL      weighted 50.59 vs table 'All' 50.59
  0.5B SFT+RL+CSC  weighted 56.66 vs table 'All' 56.65
  RL gain single-sample 1.5B: +7.69; 0.5B: +7.50
  Table 4 ablation (CSC, 64+8 samples): RL adds 1.5B +4.17, 0.5B +5.35; SFT adds 1.5B +8.89, 0.5B +21.93
  Spider (OOD) RL-SFT Qwen2.5-Coder-0.5B   +5.29, +3.80, +3.16, +2.78
  Spider (OOD) RL-SFT Qwen3-0.6B           +4.03, +2.94, +2.41, +1.91
  Spider (OOD) RL-SFT Llama-3.2-1B         +3.86, +2.94, +3.99, +3.43
  Spider (OOD) RL-SFT deepseek-coder-1.3B  +2.61, +1.80, +1.92, +0.89
  Spider (OOD) RL-SFT Qwen2.5-Coder-1.5B   +0.62, +0.06, +1.07, -0.07
  BIRD leaderboard (organiser-scored hidden test): SLM-SQL-1.5B 70.49 vs XiYanSQL-32B 69.03 -> 1.46
    SE of an unpaired difference at n=1789: 1.54 pts; diff/SE = 0.95
  Dev single-sample SLM-SQL-1.5B (recomputed) vs XiYan-32B dev 67.01: -5.14
  Dev single-sample SLM-SQL-1.5B vs GPT-4o-0806 58.47 / Gemini-1.5-pro 61.34 (XiYan card, M-Schema): 3.4 0.53
  4090D: 16 samples -> 1.95 s/question (EX 64.84)
  4090D: 64 samples -> 6.29 s/question (EX 67.08)
  CPU 12-18 tok/s,  1 samples x 200 tok =    200 tok ->    0.2-   0.3 min
  CPU 12-18 tok/s, 16 samples x 200 tok =   3200 tok ->    3.0-   4.4 min
  CPU 12-18 tok/s, 64 samples x 200 tok =  12800 tok ->   11.9-  17.8 min
  CPU 12-18 tok/s,  1 samples x 300 tok =    300 tok ->    0.3-   0.4 min
  CPU 12-18 tok/s, 16 samples x 300 tok =   4800 tok ->    4.4-   6.7 min
  CPU 12-18 tok/s, 64 samples x 300 tok =  19200 tok ->   17.8-  26.7 min
  CPU 12-18 tok/s,  1 samples x 400 tok =    400 tok ->    0.4-   0.6 min
  CPU 12-18 tok/s, 16 samples x 400 tok =   6400 tok ->    5.9-   8.9 min
  CPU 12-18 tok/s, 64 samples x 400 tok =  25600 tok ->   23.7-  35.6 min
  prompt 1500 tok at 45-90 tok/s -> 17-33 s
  prompt 3000 tok at 45-90 tok/s -> 33-67 s
  prompt 7000 tok at 45-90 tok/s -> 78-156 s

== C. Sober Look (2504.07086v2) Table 3 vs authors' reported AIME'24 (pass@1)
  DeepScaleR-1.5B        reported gain +14.3; standardized gain +8.3 (n.s. at p<0.01); retained 58%
  Open-RS best (RS2)     reported gain +17.9; standardized gain +2.6 (n.s.); retained 15%
  STILL-3-1.5B           reported gain +10.5; standardized gain +6.0 (n.s.); retained 57%
  Nemotron-RR (ProRL)    reported gain +19.6; standardized gain +19.6 (p<0.001); retained 100%
  AIME'25: DeepScaleR 22.3 -> 30.3 = 8.0 (p<0.001); Nemotron-RR 22.3 -> 33.0 = 10.7 (p<0.01)
  DAPO-32B: paper avg@32 50 vs standardized 43.0 -> -7.0

== D. Evaluation power on our holdouts (paired design)
  n=  300 discordant 0.10: SE(diff) 1.83 pts; 95% half-width 3.58; MDE@80% power 5.11
  n=  300 discordant 0.20: SE(diff) 2.58 pts; 95% half-width 5.06; MDE@80% power 7.23
  n= 1000 discordant 0.10: SE(diff) 1.00 pts; 95% half-width 1.96; MDE@80% power 2.80
  n= 1000 discordant 0.20: SE(diff) 1.41 pts; 95% half-width 2.77; MDE@80% power 3.96
  n= 3000 discordant 0.10: SE(diff) 0.58 pts; 95% half-width 1.13; MDE@80% power 1.62
  n= 3000 discordant 0.20: SE(diff) 0.82 pts; 95% half-width 1.60; MDE@80% power 2.29
  single-checkpoint SE at p=0.5, n=30: 9.13 pts
  single-checkpoint SE at p=0.5, n=1000: 1.58 pts

== E. JustRL (2512.16649) ablation, read from Figure 3 text (single runs, AIME'24 avg@32)
  base 55 -> +overlong penalty 50 ( -5 ) -> +robust verifier 45 ( -10 )
  entropy base 1.2-1.4 vs 0.5-0.6 with modifications
  DLER (2510.15110) Table 1 R1-1.5B: avg length 10499 -> 2466 = -77% ; AIME-24 29.79 -> 34.38 = 4.59
  Our budgets at 12-18 tok/s: 256 tok 14.2-21.3 s; 512 tok 28.4-42.7 s; 4k tok 3.8-5.7 min

== F. Fortune internal consistency (v4): Table 7 upper bound minus majority vote
  Formula-R1 (10 formula):  WikiTQ 2.08, TabFact 11.41, FinQA 1.91, HiTab 1.07, MultiHiertt 0.38, AIT-QA 5.43, TableBench 1.13
  Formula-R1-Plus (5T+5F): WikiTQ 6.09, TabFact 4.45, FinQA 6.80, HiTab 5.18, MultiHiertt 2.89, AIT-QA 2.53, TableBench 13.93
  text says gap 'reaches 19 points on MultiHiertt and 17 on TableBench'
  text FinQA Plus 80.47 vs Table 1/7 84.22; text MultiHiertt/TableBench R1 40.85/35.22 vs Table 7 58.48/42.13; Plus 51.73/44.96 vs 68.40/47.23
  Table 1 AIT-QA Plus vs TabAF: 33.2 (text: +30.9)
  Table 1 Plus vs TabAF (TabFact, FinQA, AIT-QA): 11.07 39.15 33.2 (text: ~12, 35, 29)
  same using abstract numbers (95.06, 80.47, 93.20): 11.07 35.4 30.87
  abstract vs Table 1 Plus: WikiTQ -4.99 HiTab -2.59 FinQA -3.75 AIT-QA -2.33
  UB minus text-number votes: MultiHiertt 19.56 TableBench 16.2 (text: 19, 17)

== G. Our derivations for the revised ledger
  Fortune Table 5 partial 0.0 (relative to correct 0.00) -> HiTab 57.98
  Fortune Table 5 partial 0.1 (relative to correct 0.09) -> HiTab 70.64
  Fortune Table 5 partial 0.2 (relative to correct 0.18) -> HiTab 72.32
  Fortune Table 5 partial 0.3 (relative to correct 0.27) -> HiTab 72.04
  Fortune Table 5 partial 0.4 (relative to correct 0.36) -> HiTab 70.53
  our section 5.3 level-0 partial credit 0.5 relative to correct 1.0 = 0.50 (outside Fortune's tested range)
  RL-after-SFT gains on held-out distributions: [0.62, 2.61, 3.35, 3.86, 4.03, 5.29, 5.75]; median 3.86; min 0.62; max 5.75
  RL-after-SFT gains in-distribution (Fortune ID Qwen/Llama, SLM-SQL BIRD 1.5B/0.5B): [9.3, 10.44, 7.69, 7.5]; mean 8.73
  vote k=3 x 30 tok = 90 tok at 12-18 tok/s -> 5.0-7.5 s (decode only, sequential)
  vote k=3 x 60 tok = 180 tok at 12-18 tok/s -> 10.0-15.0 s (decode only, sequential)
  vote k=5 x 30 tok = 150 tok at 12-18 tok/s -> 8.3-12.5 s (decode only, sequential)
  vote k=5 x 60 tok = 300 tok at 12-18 tok/s -> 16.7-25.0 s (decode only, sequential)
```

Notes on block D:

- It assumes a paired design (McNemar-style). "Discordant" is the share of tasks where the two checkpoints disagree.
- MDE@80% is the smallest difference detected with 80% power at α = 0.05: (1.96 + 0.84) × SE.
- The single-checkpoint SE line shows why 30-item sets cannot rank checkpoints: SE is 9.1 points at p = 0.5.

### GF.10 Open questions raised by the gap-fill

1. **RL after OPD, not SFT.** Every measured gain here is RL over SFT. No paper measures RL on a small model after
   on-policy distillation for program synthesis. The T0 pilot must include that arm.
2. **Training-seed variance.** None of Fortune, SLM-SQL, JustRL or the DeepScaleR / Open-RS family reports it. Budget
   2 seeds for T1 pilots whose effect is under 5 points.
3. **Partial credit after SFT.** Fortune's Table 5 is RL-only from instruct. Whether ~0.2 partial credit helps or hurts
   after cold-start SFT is untested. Run an A/B on one F1 family in T0.
4. **Formula vs Python vs SQL at 1-2B.** Fortune Table 3 is at 7B. Check whether the formula advantage holds at 1-2B
   on our own sheets tasks.
5. **Does the RL gain fall to zero as the base gets stronger?** SLM-SQL's out-of-distribution gain is about 0 for the
   strongest 1.5B base. If OPD gives a strong student, RL's held-out gain may be at the low end of +2 to +9.
6. **Small-k voting on CPU.** Measure k = 1 vs 3 vs 5 (engine-agreement selection) on F1 / F3 holdouts with the
   shipped GGUF, including wall-clock time.
7. **Fortune v4 numbers.** Which set is current, tables or text? Check against an earlier arXiv version or contact
   the authors before citing headline numbers.

### GF.11 Sources (read this session)

**Primary papers** (arxiv.org/html unless noted; dates are arXiv v1 unless stated):

- 2505.23667 v4, Fortune: *Formula-Driven Reinforcement Learning for LLM Reasoning over Complex Tables* (v4 title). v1 2025-05-29,
  v4 2026-11-24. Read: §4.2-4.3, Tables 1-3 and 5-9, App. A, E, F, G, H, I. https://arxiv.org/abs/2505.23667
- 2507.22478 v1, SLM-SQL. 2025-07-30. Read: Tables 2-6, §4 setup. https://arxiv.org/abs/2507.22478
- 2504.07086 v2, A Sober Look at Progress in Language Model Reasoning. v1 2025-04-09, v2 2025-10-06, COLM 2025.
  Read: §3-4, Table 3, Takeaway 3. https://arxiv.org/abs/2504.07086
- 2512.16649 v1, JustRL. 2025-12-18. Read: setup, Figure 3 ablation text. https://arxiv.org/abs/2512.16649
- 2510.15110, DLER. 2025-10-16. Read: method, Table 1. https://arxiv.org/abs/2510.15110
- 2503.16219, Open-RS. Abstract only, for the reported AIME'24 46.7. https://arxiv.org/abs/2503.16219

**Repositories, cards and metadata:**

- SLM-SQL README: https://github.com/CycloneBoy/slm_sql (BIRD test numbers, dated Aug 1, 2025)
- Hugging Face API model search for the SLM-SQL releases (licence tags): https://huggingface.co/api/models
- XiYanSQL-QwenCoder-32B-2412 model card (BIRD dev baselines, licence): https://huggingface.co/XGenerationLab/XiYanSQL-QwenCoder-32B-2412
- SynSQL-2.5M dataset metadata (licence): https://huggingface.co/datasets/seeklhy/SynSQL-2.5M
- BIRD leaderboard source: https://raw.githubusercontent.com/bird-bench/bird-bench.github.io/main/index.html. The
  rendered site, bird-bench.github.io, was blocked by the proxy, so the page was not seen rendered.

**Not verified this session:**

- the BIRD hidden-test size (1,789), used only for the SE estimate;
- OpenAI's terms for GPT-4o-distilled data;
- whether an earlier Fortune version matches its text numbers;
- the exact AIME'24 values in JustRL's Figure 3 beyond the approximate plateaus stated in its text.
