# Complex mathematics in 1–2B models: what is real, what tools buy, and a plan

Research date: 2026-12-15. Dimension: math-reasoning. Role: senior ML researcher.
Scope: the small on-device model tiers (inline ~0.3–1.5B, agent ~1–4B) of a local-first productivity app whose Rust
engines (`crates/emp-sheets`, `crates/emp-finance`) compute every figure. Inference is llama.cpp GGUF at 4–6 bit on a
laptop CPU (2B Q4: decode ~12–18 tok/s, prefill ~45–90 tok/s). Training is on rented GPUs.

This file builds on sibling research and does not repeat it: `rl-verifiable.md` (RL recipes and budget tiers),
`distillation.md` (teachers, stage tables), `benchmarks-honesty.md` (20B-class roster, contamination),
`test-time-compute.md` (verifier ladder, latency, voting), `architecture-capacity.md` (knowledge capacity), and
`../native/data-accuracy.md` (PoT/PAL patterns P1–P9, closed AiAction set).

## Evidence labels

| Label | Meaning |
|---|---|
| **A** | Authors report; I read the number in the primary text (arXiv HTML or model card) this session |
| **A\*** | Authors report, carried over from a sibling intel file where it was read in primary text; not re-read here |
| **I** | Independent or third-party measurement (a different group re-ran the model) |
| **D** | Our derivation; the arithmetic is shown in a code block whose output I actually ran (`nice -n 19 python3 -I`) |
| **U** | Unverified (from memory, an abstract only, or a single unreplicated source); treat as a lead, not a fact |

"pass@1" below means the mean accuracy over k samples per problem (avg@k) unless the row says greedy. "maj@k" is
majority vote over k samples. "No tools" means pure text reasoning. Token budgets are maximum output tokens.

---

## 0. Bottom line

1. **Two different problems hide under "maths".** Competition maths (AIME, HMMT) measures search over insight with long
   thinking. App maths (budgets, loans, NPV/IRR/XIRR, dates, currencies, tax brackets, aggregations) is mostly *choosing
   the right formula and arguments* followed by exact computation. The product rule (the model never produces numbers;
   Rust computes every figure) already removes the part small models are worst at: long exact computation.
2. **Competition maths, no tools, at a product budget (≤1–4k tokens): a 1–2B model is far behind 20B-class models.**
   L1-Max 1.5B at ~860 tokens scores 11.9 on AIME and 78.3 on MATH [A, 2503.04697 T1]. Qwen3-1.7B without thinking
   scores AIME24 13.4 [A\*]. gpt-oss-20b at *low* effort scores AIME25 37.1 without tools and 57.5 with tools; at high
   effort 91.7 and 98.7 [A\*, 2508.10925 T3].
3. **With long thinking (16–82k tokens), the best 1.5–2B models match or beat 2025-generation 20–30B models on AIME —
   in vendor reports.** OpenMath-Nemotron-1.5B: AIME25 49.5 [A]. VibeThinker-1.5B: 74.4 [A\*]. MiniCPM5-2B: 86.5
   [A\*, vendor] vs Qwen3-30B-A3B-Thinking-2507 85.0 [A]. Against late-2026 20B-class models (AIME26: Qwen3.5-27B 92.6,
   Gemma 4 31B 89.2 [A\*]) only two 3B vendor claims are ahead, and neither is independently reproduced. On the target
   CPU, 16k tokens take 15–23 minutes per answer [D], so this is not a product capability.
4. **Tools close the gap less for small models than the headlines suggest, and only after training.** At 1.5B, TIR
   *lowers* pass@1 versus CoT (OpenMath-Nemotron-1.5B AIME25 39.7 vs 49.5; 40.31% of TIR solutions unfinished vs 12.23%
   for CoT) but raises maj@64 (70.0 vs 66.7) [A, 2504.16891 T2/T8]. Prompting an untrained model to use tools can hurt
   badly [A, 2509.02479]. Trained tool use helps: ToRL-1.5B +12.6 avg over the CoT instruct model [A, 2503.23383].
5. **Tools close the gap *completely* on long deterministic computation**, which is what app maths is. Tool delegation
   lifts 7–8B models from 17–18% to 76–78% on deep permutation tracking [A, 2606.00376]. A deterministic router in
   front of a 3.8B model reaches 98.3% vs 72.0% for program-of-thought and 58.7% for a tool-calling agent [A, 2609.35833].
   PoT gets GPT-4o to R1-level accuracy on hard finance problems with 54k vs 742k tokens [A, 2506.05828].
6. **Small models are fragile under perturbation.** Gemma2-2b drops from 40.1 (GSM-Symbolic) to 4.5 on P2 (two
   added clauses) and to 15.7 with an irrelevant clause (NoOp); Gemma2-27b drops to 63.4 and 30.0 [A, 2410.05229 T1].
   The engines cannot fix a misread question: they compute the wrong thing exactly. Formula/argument choice and
   distractor handling are where training and UI must focus.
7. **Small models are poor step verifiers.** Prompted as critics on ProcessBench, Llama-3.1-8B scores F1 5.1 and
   Qwen2.5-Math-7B-Instruct 19.9; the best 1.5B PRM 36.4 [A, 2412.06559]. Verification must come from the engines
   (recompute, tie-out, sanity checks), not from the model judging itself.
8. **Quantisation hurts small reasoners more.** R1-Distill-1.5B: W4 costs about 2 points, W3-AWQ costs 18.9 points on
   AIME-120 (81% relative), and 4-bit KV-cache with QuaRot collapses accuracy (−46.6 avg) [A, 2504.04823].
9. **The engines are a strong base but lack a few maths tools**: a general 1-D solver/Goal Seek, unit conversion,
   matrix/regression functions (`LINEST`, `MMULT`), t/binomial/Poisson distributions, and lambdas. The single most
   useful addition is a closed, grammar-constrained maths tool surface that wraps what already exists and returns
   "show math" lines (§4.4).
10. **Plan:** (i) deterministic fast path for calculator-like asks; (ii) engine-backed maths tools; (iii) an in-domain
    AppMath benchmark and training set generated by the Rust engines with GSM-Symbolic-style perturbations;
    (iv) SFT then RL with the tool in the loop and a short length budget; (v) a number-provenance guard so no figure
    reaches the user unless the engine produced it. Expected result: near-exact app maths limited only by intent and
    formula-choice errors. Competition-maths parity with 20B models at product budgets is **not** a realistic goal.

---

## 1. State of the art: small models next to 20B-class models

### 1.1 Table A — 2024/2025 competition sets (AIME 2024/2025, HMMT Feb 2025, MATH-500)

AIME 2024 is contaminated for most 2025+ models (MathArena, 2505.23281 [A\*]); read it as a ceiling, not a skill
measure. MATH-500 is saturated at 95–98 for 20B-class reasoners.

| Model (release) | Params (active) | AIME24 | AIME25 | HMMT Feb25 | MATH-500 | Setting | Source | Label |
|---|---|---|---|---|---|---|---|---|
| gpt-oss-20b, high effort, no tools (2025-08) | 21B (3.6B) | 92.1 | 91.7 | 76.7 † | – | pass@1 | 2508.10925 T3; † Qwen3.5-4B card | A\* |
| gpt-oss-20b, high, **with Python** | 21B (3.6B) | 96.0 | 98.7 | – | – | pass@1 | 2508.10925 T3 | A\* |
| gpt-oss-20b, medium, no / with tools | 21B (3.6B) | 80.0 / 86.0 | 72.1 / 90.4 | – | – | pass@1 | 2508.10925 T3 | A\* |
| gpt-oss-20b, **low**, no / with tools | 21B (3.6B) | 42.1 / 61.2 | 37.1 / 57.5 | – | – | pass@1 | 2508.10925 T3 | A\* |
| Qwen3-30B-A3B-Thinking-2507 (2025-07) | 30.5B (3.3B) | – | 85.0 | 71.4 | – | ≤81,920 out tokens | HF card | A |
| Qwen3-30B-A3B thinking, original (2025-04) | 30.5B (3.3B) | – | 70.9 | 49.8 | – | as above | HF card | A |
| Magistral Small 24B (2025-06) | 24B | 70.7 | 62.8 | 35.7 | 95.9 | as listed in rStar2 T3 (rStar2's own rows: avg@16, ≤30K, T=0.6; provenance of the Magistral row not stated) | 2508.20722 T3 | A (as listed) |
| Mistral Small 3.2 24B Instruct (non-reasoning) | 24B | – | – | – | MATH (full) 69.42 | card | HF card | A |
| rStar2-Agent-14B (with Python, 2025-08) | 14B | 80.6 | 69.8 | 52.7 | 97.8 | avg@16, ≤30K | 2508.20722 | A |
| Qwen3-4B-Thinking-2507 | 4B | – | 81.3 | 55.5 | – | ≤81,920 | HF card | A |
| Qwen3-4B thinking (2025-04) | 4B | 73.8 | 65.6 | – | – | avg@64, 38,912 | Qwen3 report | A\* |
| POLARIS-4B | 4B | 81.2 | 79.4 | – | – | vendor eval | POLARIS card | A\* |
| Phi-4-mini-reasoning | 3.8B | 57.5 (authors) / **48.13** (re-measured) | – / 31.77 | – | 91.20 | re-measure: avg@64, 32K | 2504.21233 / 2507.06607 T4 | A / A |
| Phi-4-mini-flash-reasoning (SFT+DPO, no RL) | 3.8B | 52.29 | 33.59 | – | 92.45 | avg@64, 32K | 2507.06607 T4 | A |
| Qwen3-1.7B thinking | 1.7B | 48.3 | 36.8 | 10.2 † | 93.4 | avg@64, 38,912 | Qwen3 report; † Qwen3.5-2B card | A\* |
| Qwen3-1.7B non-thinking | 1.7B | 13.4 | – | – | 73.0 | – | Qwen3 report | A\* |
| POLARIS-1.7B | 1.7B | 66.9 | 53.0 | – | – | vendor eval | POLARIS card | A\* |
| OpenMath-Nemotron-1.5B, CoT | 1.5B | 61.6 (maj@64 80.0) | 49.5 (66.7) | 39.9 (53.6) ‡ | – | 32,768 tok, T=0.6 | 2504.16891 T2 | A |
| OpenMath-Nemotron-1.5B, TIR | 1.5B | 52.0 (83.3) | 39.7 (70.0) | 37.2 (60.7) ‡ | – | as above, Python | 2504.16891 T2 | A |
| OpenMath-Nemotron-1.5B, TIR + self-GenSelect | 1.5B | 83.3 | 70.0 | 62.2 ‡ | – | 64 samples + selection | 2504.16891 T2 | A |
| VibeThinker-1.5B (2025-11) | 1.5B | 80.3 | 74.4 | 50.4 | – | vendor | 2511.06221 | A\* (contamination concern) |
| DeepScaleR-1.5B (2025-02) | 1.5B | 43.1 | – | – | – | vendor | card | A\* |
| rStar-Math, 1.5B policy + **7B PPM**, MCTS ×64 | 1.5B + 7B | 46.7 | – | – | MATH 88.6 | 64 search trajectories | 2501.04519 T5 | A |
| R1-Distill-Qwen-1.5B | 1.5B | 29.58 / 26.8 | 20.78 / 21.4 | 14.2 ‡ | 84.50 | Microsoft avg@64 / NVIDIA 32K | 2507.06607 T4 / 2504.16891 T2 | I |
| Qwen3.5-2B (2026) | 2B | – | 29.6 | 22.9 | – | T=1.0, up to 81,920 | MiniCPM5 card / Qwen3.5-2B card | A\* |
| Qwen3.5-4B (2026) | 4B | – | 78.8 | 74.0 | – | as above | cards | A\* |
| MiniCPM5-2B (2026) | 2B | – | 86.5 | – | – | vendor | card | A\* (vendor only) |

‡ OpenMath reports "HMMT-24-25" (Feb 2024 + Feb 2025 combined), not HMMT Feb25 alone; column order confirmed from
the HF model card (AIME24 | AIME25 | HMMT-24-25 | HLE-Math).

### 1.2 Table B — 2026 sets (AIME 2026, HMMT Feb 2026), no tools

All from vendor model cards collected in `benchmarks-honesty.md` [A\*] unless marked. Settings differ per vendor
(Qwen: T=1.0, ≤81,920 tokens). These sets post-date most training corpora, so they are the fairest comparison
available, but only one row is independently measured.

| 20B-class | AIME26 | HMMT Feb26 | | 1–4B | AIME26 | HMMT Feb26 |
|---|---|---|---|---|---|---|
| Qwen3.6-35B-A3B | 92.7 | 83.6 | | VibeThinker-3B (2606.16140) | 94.3 | – |
| Qwen3.5-27B | 92.6 | 84.3 | | Nanbeige4.3-3B (vendor, suspicious) | 95.08 | – |
| Qwen3.5-35B-A3B | 91.0 | 78.7 | | MiniCPM5-2B | 86.5 | 63.8 |
| Gemma 4 31B | 89.2 | 77.2 | | granite-4.2-3B | 83.5 | 60.8 |
| Gemma 4 26B-A4B | 88.3 | 79.0 | | Qwen3.5-4B | 82.7 | 64.0 |
| Gemma 4 12B (reference; not 20B-class) | 77.5 | – | | Nemotron-3-Nano-4B | 62.1 | 51.3 |
| *Independent:* Qwen3.5-9B on MathArena | 92.5 [I] | – | | LFM2.5-2.6B | 45.2 | 33.7 |
| | | | | Gemma 4 E4B | 42.5 | – |
| | | | | Gemma 4 E2B | 37.5 (Gemma card) / 39.8 (MiniCPM card) | 17.8 |
| | | | | Qwen3.5-2B | 29.0 | 20.5 |

Reading: among genuinely 2B models, one vendor (MiniCPM5-2B) claims to sit ~3–6 points under Gemma 4 26B–31B on
AIME26 and ~14–20 points under on HMMT Feb26. The other 2B models sit 50–60 points under. HMMT, which is harder and
less template-like, shows the gap more clearly than AIME.

### 1.3 Table C — what happens at a product budget

The app's interactive budgets are ~60–300 tokens inline and ≤1–4k tokens for the agent (`test-time-compute.md` §4).

| Model | Budget | AIME | MATH / MATH-500 | Source | Label |
|---|---|---|---|---|---|
| L1-Max 1.5B (LCPO on DeepScaleR) | ~860 tok | 11.9 | 78.3 | 2503.04697 T1 | A |
| L1-Max 1.5B | ~400 tok | 5.0 | 70.8 | 2503.04697 | A |
| L1-Max 1.5B | 1,024 tok | AIME24 16.3 → AIME25 11.9 | – | 2503.04697 T3 | A |
| GPT-4o (same table) | ~870 tok | 10.0 | 78.4 | 2503.04697 T1 | A |
| Qwen2.5-1.5B-Instruct | ~880 tok | 7.7 | 73.4 | 2503.04697 T1 | A |
| Qwen3-1.7B non-thinking | short | AIME24 13.4 | 73.0 | Qwen3 report | A\* |
| DeepScaleR-1.5B | 24K | AIME24 40.2 → AIME25 27.3 (−12.9) | – | 2503.04697 T3 | A |
| gpt-oss-20b low effort | short, length not stated in what I read | AIME25 37.1 / 57.5 with tools | – | 2508.10925 T3 | A\* (budget U) |

Wall-clock on the target CPU (prompt 1,500 tokens; script output, [D]):

```
prompt 1500 + out    60:    20.0 s ..    38.3 s  (  0.3-  0.6 min)
prompt 1500 + out   300:    33.3 s ..    58.3 s  (  0.6-  1.0 min)
prompt 1500 + out  1000:    72.2 s ..   116.7 s  (  1.2-  1.9 min)
prompt 1500 + out  4000:   238.9 s ..   366.7 s  (  4.0-  6.1 min)
prompt 1500 + out 16000:   905.6 s ..  1366.7 s  ( 15.1- 22.8 min)
```

(The prefill term assumes no cached prefix; with the system prompt cached, subtract most of the 17–33 s.)

### 1.4 Table D — robustness benchmarks, side by side

GSM-Symbolic (2410.05229 T1, 8-shot, greedy) [A]:

| Model | GSM8K | GSM-Symbolic | P1 (+1 clause) | P2 (+2 clauses) | NoOp (irrelevant clause) |
|---|---|---|---|---|---|
| Gemma2-2b-it | 47.5 | 40.1 | 19.5 | 4.5 | 15.7 |
| Phi-3-mini (3.8B) | 83.7 | 80.7 | 63.4 | 37.5 | 18.0 |
| Phi-3.5-mini (3.8B) | 84.9 | 82.1 | 64.8 | 44.8 | 22.4 |
| Gemma2-27b-it | 89.7 | 88.3 | 80.7 | 63.4 | 30.0 |
| GPT-4o | 95.2 | 94.9 | 93.9 | 88.0 | 63.1 |
| o1-preview | – | – | 95.4 | 94.0 | – |

```
Gemma2-2b: P2 -89% vs Symbolic; NoOp -61%      (our derivation)
Gemma2-27b: P2 -28%; NoOp -66%
```

The authors also report that the drop is not an arithmetic problem (models add accurately to 4 digits) and that
fine-tuning on P1 does not fix P2 [A, 2410.05229 §4].

MATH-Perturb (2502.06453, zero-shot CoT, no tools) [A]: Qwen2.5-Math-7B-Instruct 58.78 original → 51.61 simple →
27.24 hard; Phi-3.5-mini 26.16 → 28.67 → 14.34; o1-mini 94.27 → 94.98 → 78.49; GPT-4o 67.03 → 62.01 → 39.43. The
authors note many hard items "can be trivially solved by writing a brute-force search program", which is an argument
for tools.

GSM-∞ (2502.05252 T1, zero-noise "Hard" subtask) [A]: the first operation count where accuracy drops below 50% is
6 for Llama3.1-8B, 7 for Qwen2.5-7B, 12 for GPT-4o-mini, 18 for GPT-4o, 70 for o3-mini and 100 for DeepSeek-R1. No
1–2B model was tested; extrapolating the trend, a 2B model would fall below 50% at fewer than 6 operations [U].

### 1.5 Disputes, failed replications and noise

- **Phi-4-mini-reasoning:** 57.5 AIME24 in its own paper (2504.21233) but 48.13 when the same company re-measured it
  with avg@64 at 32K (2507.06607 T4). A 9.4-point gap from the harness alone [A/A].
- **R1-Distill-Qwen-1.5B AIME24:** 28.9 (DeepSeek, [U] from memory), 29.58 (Microsoft), 26.8 (NVIDIA): ~3 points of
  spread between labs on the same weights [I].
- **Gemma 4 E2B AIME26:** 37.5 on Google's card vs 39.8 on MiniCPM's card [A\*].
- **Qwen3-30B-A3B-Thinking-2507 HMMT:** 71.4 "HMMT25" on its own card [A] vs 63.1 "HMMT Feb25" on the Qwen3.5-4B card
  [A\*]. Same vendor, different harness or budget.
- **ARCHER (2611.18494):** reports Qwen3-1.7B (thinking) MATH-500 46.29 with CoT, far below Qwen's own 93.4, and Gemma
  4 E2B AIME scores above its MATH-500 score. The baseline harness looks broken; treat its +26.7 AIME25 gain as weak
  evidence [A, our reading].
- **VibeThinker-1.5B** builds on Qwen2.5-Math-1.5B; `benchmarks-honesty.md` flags contamination risk [A\*].
- **Nanbeige4.3-3B AIME26 95.08** is a vendor claim above every 20–30B model; not reproduced [A\*].
- **RL ceilings:** rStar2-Agent's 14B run peaked at step 510; further RL collapsed policy and reward despite five
  attempted fixes, and the authors hypothesise RL cannot extend reasoning beyond what pretraining gave [A, 2508.20722,
  "On the upper limit of RL-improved reasoning"]. Expect the same ceiling, earlier, at 1–2B.
- **Spurious rewards:** RL on Qwen2.5-Math bases improves maths even with random rewards (see `rl-verifiable.md`);
  any small-model RL gain needs a random-reward control.
- **Noise:** AIME has 30 problems; one problem is 3.33 points. A greedy single run has a standard error of 8–9 points
  ([D] below). Differences under ~5 points between avg@16+ numbers, and under ~15 points between greedy runs, are not
  meaningful (cf. 2504.07086 [A\*]).

```
1 problem = 3.33 pts
p=0.3: SE greedy (1 sample/problem) = 8.4 pts; 95% CI +/- 16.4
p=0.5: SE greedy (1 sample/problem) = 9.1 pts; 95% CI +/- 17.9
p=0.7: SE greedy (1 sample/problem) = 8.4 pts; 95% CI +/- 16.4
```

---

## 2. Tool-integrated reasoning (TIR): how much do tools close the gap?

### 2.1 Evidence table

| Work (date) | Model | Benchmark | Without tool | With tool | Δ | Notes | Label |
|---|---|---|---|---|---|---|---|
| gpt-oss (2025-08) | 20B, low effort | AIME25 | 37.1 | 57.5 | +20.4 | Python tool | A\* |
| gpt-oss | 20B, high effort | AIME25 | 91.7 | 98.7 | +7.0 | | A\* |
| Qwen2.5-Math (2024-09) | 1.5B-Instruct | 7-benchmark EN avg | 56.9 (CoT) | 60.8 (TIR) | +3.9 | greedy | A (T3) |
| | | OlympiadBench | 38.1 | 49.2 | +11.1 | | A |
| | | GSM8K | 84.8 | 83.7 | −1.1 | tools slightly hurt easy problems | A |
| | | MMLU-STEM | 57.5 | 56.9 | −0.6 | | A |
| ToRL (2025-03) | Qwen2.5-Math-1.5B | 5-benchmark avg | 35.9 (Instruct CoT) | 48.5 (ToRL) | +12.6 | RL from base with tool; vs prompted Instruct-TIR 41.3: +7.2 | A |
| | | AIME24 / AIME25 | 10.0 / 10.0 | 26.7 / 26.7 | +16.7 | | A |
| OpenMath-Nemotron (2025-04) | 1.5B | AIME24 / AIME25 pass@1 | 61.6 / 49.5 | 52.0 / 39.7 | **−9.6 / −9.8** | TIR unfinished 40.31% vs CoT 12.23% (T8) | A |
| | | maj@64 | 80.0 / 66.7 | 83.3 / 70.0 | +3.3 / +3.3 | TIR helps through voting | A |
| | 14B Kaggle model | Comp-Math-24-25 maj@16 | 62.9 (11,203 tok) | 66.8 (15,834 tok, 2.73 calls) | +3.9 | merge 0.3·CoT+0.7·TIR: 69.1, 12,489 tok, 0.85 calls (T10) | A |
| ZeroTIR (2025-05) | Qwen2.5-1.5B (general base), PPO | avg AIME24/25/MATH500 | 10.6 (0 calls) | 16.3 (≤4 calls) / 17.2 (≤20) | +5.7 / +6.6 | gains taper after 4 calls; 7B reaches AIME24 46.7 | A (T2) |
| SimpleTIR (2025-09) | Qwen2.5-7B prompted with tools, untrained | AIME24 / MATH500 | (no-tool MATH500 51.9) | 1.7 / 18.0 | **negative** | multi-turn TIR collapses without training; fix: drop "void turns" | A |
| ReTool (2025-04) | Qwen2.5-32B-Instruct | AIME24 | 40.0 (text RL, 1,080 steps) | 67.0 (400 steps) | +27.0 | cold-start SFT alone 40.9 | A |
| rStar2-Agent (2025-08) | Qwen3-14B-base | AIME24 / AIME25 | DAPO-14B no tool 45.2 / 38.1 (2,000 steps) | 80.6 / 69.8 (510 steps) | – | 9,340/10,943 tokens vs 14,748/17,522 for Qwen3-14B; GPQA-D 42.1→60.9 | A |
| ToRA (2023-09) | 7B | MATH | – | 44.6 | +13 to +19 avg over open baselines | interleaved rationale + program | A |
| Deterministic Horizon (2026) | Qwen-2.5-7B / Llama-3.1-8B | PermutationProbe, depth >20 | 17.2 / 18.4 | 76.1 / 78.3 | +58.9 / +59.9 | o3-mini 42.1 → 94.2 | A |
| Neurosymbolic edge routing (2026-09) | Phi-4-mini Q6_K, Raspberry Pi 4B | 100 prompts ×3 (DeepMind Maths, GSM8K, RuleTaker) | PoT 72.0 / tool agent 58.7 | learned router → solvers 98.3 | +26.3 / +39.6 | 1–11 ms for routed queries; 8.8× faster than PoT | A |
| FinanceReasoning (2025-06) | GPT-4o / R1 / o1 | Hard subset | GPT-4o CoT used 173k tokens; R1 CoT 83.2 with 742k tokens | GPT-4o PoT 54k tokens at R1-like accuracy; o1 PoT 89.1; GPT-4o + function library 91.6 | – | a library of finance functions is the biggest lever | A |
| ARCHER (2026-11) | Qwen3-1.7B thinking | AIME25 | 16.67 (CoT-FSP) | 43.33 | +26.66 | calculator-grounded traces + hierarchical RL; **harness red flag** (§1.5) | A (weak) |
| EAPO (2026-06) | Qwen2.5-3B | maths with tools | GRPO baseline | +10.45% | – | learns when *not* to call; 18% fewer calls | U (abstract) |
| Adaptive-TIR (2026-12) | 8B | harmful-call rate | 16.6% | 6.6% | – | tool overuse is a real failure mode | U (abstract) |
| IH-GRPO (2026-05) | Qwen3-1.7B TIR | maths | – | +1.87 | – | small | U (abstract) |

Our derivation of the deltas:

```
tools gain gpt-oss-20b low: +20.4; high: +7.0
ToRL-1.5B avg vs Instruct CoT: +12.6; vs Instruct-TIR: +7.2
Qwen2.5-Math-1.5B-Instruct TIR vs CoT avg: +3.9; OlympiadBench +11.1; GSM8K -1.1
OMN-1.5B TIR vs CoT pass@1 AIME24/25: -9.6 / -9.8; maj@64: +3.3 / +3.3
ZTRL-1.5B 4 calls vs 0 avg: +5.7
PermutationProbe tool vs CoT Qwen2.5-7B: +58.9; Llama-3.1-8B: +59.9
Neurosymbolic router vs PoT vs tool agent: 98.3 / 72.0 / 58.7 -> +26.3 and +39.6
```

### 2.2 What the numbers say

- **On insight-heavy competition maths, tools give a 20B model more than a 1.5B model.** gpt-oss-20b at low effort
  gains 20 points; trained 1.5B models gain 4–13 points on averages; an SFT-only 1.5B TIR model *loses* 10 points of
  pass@1 because it fails to finish 40% of solutions. The tool computes; it does not find the idea.
- **On computation-heavy, long-horizon, deterministic work, tools dominate at every size.** PermutationProbe (+59 at
  7–8B), the router result (+26 over PoT), FinanceReasoning (PoT reaches reasoning-model accuracy at a fraction of the
  tokens), and MATH-Perturb's remark that hard variants yield to brute-force programs all point the same way.
- **Small models need training to use tools.** Untrained prompting hurts (SimpleTIR), TIR traces at 1.5B often do
  not finish (OpenMath T8: "smaller models are less consistent in using tools effectively"), and gains taper after
  about 4 calls (ZeroTIR T2). Tool overuse is a measured failure mode (Adaptive-TIR, EAPO).
- **Tools shorten traces when trained with RL** (rStar2-Agent: ~35–40% fewer tokens than Qwen3-14B), and merging CoT
  and TIR checkpoints keeps most of the accuracy at a third of the code calls (OpenMath T10, at 14B).
- **The cheapest "tool" is a deterministic path that skips the model.** The router paper's best system did not let the
  model call tools at all for structured queries; a classifier sent them straight to solvers.

### 2.3 Failure modes specific to small-model TIR

| Failure | Evidence | Mitigation in this product |
|---|---|---|
| Unfinished solutions, loops of code calls | OpenMath T8: 40.31% unfinished at 1.5B TIR | Cap calls (≤4), short budget, RL with void-turn filtering |
| Untrained tool use hurts | SimpleTIR: 7B AIME24 1.7 | Never ship prompted TIR; train it |
| Overuse on easy problems | Qwen2.5-Math GSM8K −1.1; Adaptive-TIR 16.6% harmful calls | Deterministic fast path; EAPO-style call penalty |
| Wrong formula, exact answer | Not measured in papers; follows from GSM-NoOp | Show assumptions; engine sanity checks; user preview |
| Code that runs but answers a different question | "Validity is not correctness" (`test-time-compute.md` §2.3) | Execution-equivalence voting where compute allows; preview |

---

## 3. Robustness, compounding errors and verification

### 3.1 Why exact computation must leave the model

If each reasoning step is independently right with probability 1−e, a chain of n steps is right with (1−e)^n.

```
== 1. Compounding: P(all n steps right) = (1-e)^n
 e=0.01: n=3: 97.0%  n=5: 95.1%  n=10: 90.4%  n=20: 81.8%
 e=0.02: n=3: 94.1%  n=5: 90.4%  n=10: 81.7%  n=20: 66.8%
 e=0.05: n=3: 85.7%  n=5: 77.4%  n=10: 59.9%  n=20: 35.8%
== 2. Steps until P(all right) < 50%: n = ln(0.5)/ln(1-e)
 e=0.01: n50=69.0
 e=0.02: n50=34.3
 e=0.05: n50=13.5
== 3. Model-written program (k formula steps), engine computes: arithmetic error 0;
   only the k choices of formula can be wrong. With per-choice error c:
 c=0.02: k=1: 98.0%  k=3: 94.1%  k=5: 90.4%
 c=0.05: k=1: 95.0%  k=3: 85.7%  k=5: 77.4%
```

A 12-month amortisation schedule written out in text has well over 20 arithmetic steps; an IRR by hand is an
iterative root search. With the engine, the n arithmetic steps vanish and only the k ≈ 1–5 *choices* (which function,
which rate period, which sign convention) remain. Independence is a simplification; real errors correlate. [D]

### 3.2 Long chains: three independent lines of evidence

- **Faith and Fate (2305.18654) [A]:** GPT-4 multiplies two 3-digit numbers correctly 59% of the time zero-shot
  (ChatGPT 55%), and accuracy falls towards zero as the digit count grows. Transformers pattern-match sub-graphs rather
  than run the algorithm.
- **GSM-∞ (2502.05252) [A]:** accuracy declines along a sigmoid as operation count grows, and "exponentially
  increasing inference computation yields only linear performance gains". GSM8K needs 2–12 operations, mostly 3–4,
  which is why GSM8K looks solved while longer problems are not.
- **Deterministic Horizon (2606.00376, 2026) [A, single paper]:** beyond a depth d* of about 19–31 steps, CoT
  accuracy falls to 17–42% while tool delegation holds 76–94%. Training on optimal-length traces adds under 3 points.
  The authors fit d* ≈ 0.314·√d_model (open models with head dim 128). Extrapolated to small models [D, not validated
  below 7B]:

```
 d_model=1536: d*=12.3
 d_model=2048: d*=14.2
 d_model=2560: d*=15.9
 d_model=4096: d*=20.1
```

  The authors say GSM8K-style problems sit inside the horizon; a multi-year cash-flow or schedule does not.

### 3.3 Quantisation

| Setting (R1-Distill-Qwen-1.5B) | AIME-120 | MATH-500 | Avg drop vs BF16 | Label |
|---|---|---|---|---|
| BF16 | 23.3 | 84.7 | – | A (2504.04823) |
| W4 AWQ / W4 GPTQ | 21.1 / 21.4 | 81.4 / 83.0 | −2.1 / −2.4 | A |
| W3 AWQ / W3 GPTQ | 4.4 / 15.6 | 48.1 / 75.3 | −18.6 / −7.6 | A |
| KV4 KVQuant / KV4 QuaRot / KV3 KVQuant | – | – | −1.4 / **−46.6** / −12.3 | A |

- The same paper finds 32B at W4 loses only 0.4, and that low-bit small models produce *longer* outputs [A].
- Counter-evidence on size: OpenMath's 14B Kaggle model lost 10.0 / 6.0 points (AIME24/25 maj@12) going from BF16 to
  int4 W4A16, while int8 and FP8 lost nothing (T9) [A]. Damage depends on the method, so the shipped GGUF must be
  measured, not assumed.
- LFM3-1.7B Q4_K_M loses 2.6 on an average that includes MATH-500; quantisation-aware distillation to Q4_0 loses 1.4
  [A\*, `models2026/dive-*.md`]. RECAP (2610.15259) reports +13.3 MATH-500 for W4A4KV4 calibration on R1-Distill-1.5B
  [U, abstract].

```
W4 loss -2.2 pts; W3 loss -18.9 pts (-81%)     (our derivation, AIME-120)
```

### 3.4 Verification: PRMs, critics and search

| Verifier | Result | Implication | Label |
|---|---|---|---|
| ProcessBench (2412.06559), F1 avg of GSM8K/MATH/OlympiadBench/Omni-MATH | Llama-3.1-8B critic 5.1; Qwen2.5-Math-7B-Instruct critic 19.9; Skywork-PRM-1.5B 36.4; Skywork-PRM-7B 42.1; Qwen2.5-Math-7B-PRM800K 56.5; Llama-3.3-70B 58.0; QwQ-32B-Preview 71.5; o1-mini 87.9 | Small models cannot find the first wrong step reliably | A |
| Qwen PRM lessons (2501.07301) | Monte-Carlo step labels are worse than LLM-judge or human labels and need consensus filtering; "all other open-sourced PRMs demonstrate detection accuracy rates below 50%" except the two Qwen PRMs | A good PRM is a separate, expensive model | A |
| rStar-Math (2501.04519) | Qwen2.5-Math-1.5B 51.2 → 88.6 on MATH and AIME24 46.7 with a 7B process preference model and 64 MCTS trajectories | Strong, but 64 trajectories ≈ 59–89 CPU-minutes at 1k tokens each | A; cost D |
| Reward granularity (2607.02869) | Qwen2.5-0.5B GSM8K: process-only reward 63.73 vs outcome-only 53.75 | Single setup with a GPT-4o judge; weak | U |
| Execution-equivalence voting | see `test-time-compute.md` §2.2–2.3: validity filtering saturates by k = 2–4 | Use the engine as the verifier | A\* |

```
== 11. CPU cost of maj@k: k samples x 1000 tokens at 12-18 tok/s
 k= 1:    0.9-   1.4 min
 k= 4:    3.7-   5.6 min
 k= 8:    7.4-  11.1 min
 k=64:   59.3-  88.9 min
```

### 3.5 What this means for the app

- Arithmetic slips and compounding errors are solved by construction if the product rule holds: the model emits a
  typed call, the engine computes, and the model's prose may only *quote* engine outputs.
- The remaining failure classes are (a) misreading the request (distractors, NoOp), (b) choosing the wrong function or
  convention, (c) wrong arguments (monthly vs annual rate, sign conventions, inclusive date ranges), and (d) answering
  a different question. Engines catch none of these by validity alone. Countermeasures: closed tool schemas with
  required, explicit assumption fields; engine-side sanity checks (§4.7); showing the assumptions in the UI as editable
  "show math" lines; and in-domain training with perturbations.
- Do not ship a learned verifier at 1–2B. Use the engine checks of `test-time-compute.md` §2.2 instead.

---

## 4. App maths vs competition maths

### 4.1 What the app's maths actually is

| Class | Examples in this app | Competition-maths skill needed | What decides correctness |
|---|---|---|---|
| Arithmetic and percentages | "15% of 2,340", "percent change since last month" | none | parsing; percent vs percentage points |
| Aggregations | sum/average/median by category, filters | none | the right rows and columns (query) |
| Time value of money | loan payment, amortisation, savings goal, compound growth, CAGR | none | rate period, compounding, sign convention, timing (begin/end) |
| Return measures | NPV, IRR, MIRR, XIRR, TWR, Modified Dietz | none | cash-flow signs and dates; multiple IRR roots |
| Dates | days between, add months, business days, year fraction | none | inclusive/exclusive, month-end rule, day-count basis, holidays, time zone |
| Currencies | convert at a date, totals across currencies | none | which rate date; minor-unit rounding (JPY 0 digits) |
| Taxes | bracket tax, marginal vs effective rate | none | the right table; marginal vs effective |
| Statistics | stdev, percentiles, trend, correlation | light | sample vs population; outliers; regression assumptions |
| Equation solving | "what rate gets me to $X by 2030?", break-even | light | a numeric root; existence and uniqueness |

None of these needs AIME-level insight. All of them need careful reading and correct conventions. This is why the
right benchmark for the product is in-domain (§5.4), with competition sets kept only as a regression check on general
reasoning.

### 4.2 What the engines already provide (read-only inspection)

**`crates/emp-sheets`** (Excel dialect; values are `Number(f64)`, `value.rs:250`):

| Category | Functions |
|---|---|
| Math | ABS ACOS AGGREGATE ASIN ATAN ATAN2 CEILING(.MATH) COMBIN COS DEGREES EVEN EXP FACT FLOOR(.MATH) GCD INT LCM LN LOG LOG10 MOD MROUND ODD PERMUT PI POWER PRODUCT QUOTIENT RADIANS RAND RANDBETWEEN ROUND ROUNDDOWN ROUNDUP SIGN SIN SQRT SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT SUMSQ TAN TRUNC |
| Statistics | AVERAGE(A/IF/IFS) CORREL COUNT(A/BLANK/IF/IFS) COVARIANCE.P/.S FORECAST(.LINEAR) GEOMEAN GROWTH INTERCEPT LARGE MAX(A/IFS) MEDIAN MIN(A/IFS) MODE(.SNGL) NORM.DIST/.INV NORM.S.DIST/.INV NORMDIST NORMINV PERCENTILE(.EXC/.INC) PERCENTRANK.INC QUARTILE(.INC) RANK(.AVG/.EQ) RSQ SLOPE SMALL STDEV(.P/.S) TREND VAR(.P/.S) |
| Finance (23) | CUMIPMT CUMPRINC DB DDB EFFECT FV FVSCHEDULE IPMT IRR MIRR NOMINAL NPER NPV PDURATION PMT PPMT PV RATE RRI SLN SYD XIRR XNPV |
| Date | DATE DATEDIF DATEVALUE DAY DAYS DAYS360 EDATE EOMONTH HOUR ISOWEEKNUM MINUTE MONTH NETWORKDAYS(.INTL) NOW SECOND TIME TIMEVALUE TODAY WEEKDAY WEEKNUM WORKDAY(.INTL) YEAR YEARFRAC |
| Logic / lookup / dynamic arrays | AND IF IFERROR IFNA IFS LET NOT OR SWITCH XOR; INDEX MATCH XLOOKUP XMATCH VLOOKUP HLOOKUP OFFSET INDIRECT …; FILTER SORT SORTBY UNIQUE SEQUENCE TAKE DROP VSTACK HSTACK TEXTSPLIT … |
| External | CRYPTO FX STOCK |

Numerics: `RATE` uses Newton with a secant fallback (`finance.rs:378`); a shared `solve_rate` does Newton from a guess,
then bracketing bisection (`finance.rs:496`); the inverse normal CDF is Acklam plus a Newton step (`stats.rs:1156`).
The Row (database formula) dialect has its own evaluator (`dialect/eval.rs`) with fv, npv, irr, pmt, pv, fx, dateadd,
datebetween, months_between, round, pow, sqrt, mean, median, sum, map and filter.

**`crates/emp-finance`** (pure: no IO, no clock reads; money is `rust_decimal::Decimal` with scale ≤ 8; ratios f64):
amortize (`level_payment`, `schedule`), debt (`order`, `simulate`, `plan`; avalanche/snowball), forecast (`cashflow`,
`Schedule::occurrences`), goals (`months_left`, `monthly_needed`, `plan`, `recommend_ef_months`), fx (`RateTable`,
`convert`, rate by date), money (`Currency`, `minor_digits`, rounding modes, `parse_decimal`), tax engine (`TaxInput`,
`BracketLine`, `MathLine{label,value,pack_ref}` for "show math", ±10% balance range), budget (`compute`,
`fifty_thirty_twenty`, `pace`), portfolio performance (`xirr`: Newton from 0.1, ≤50 iterations, tol 1e-7, bisection
fallback; `twr`; `modified_dietz`), risk (returns, stdev, volatility, max drawdown, Sharpe, beta), rebalance, net worth,
calendar (US federal/IRS holidays, business days), period (`YearMonth`, `add_months`).

### 4.3 Gaps that matter for a maths assistant

| Gap | Why it matters | Suggested fix |
|---|---|---|
| No general 1-D solver / Goal Seek | "What rate/payment/date reaches X?" is the most common planning question | Generalise `solve_rate` into Brent's method over any engine expression; expose as `math.solve` and as a sheet Goal Seek |
| IRR/XIRR return a single root silently | Non-conventional cash flows (more than one sign change) can have several IRRs or none; Newton from 0.1 picks one | Scan a rate grid for sign changes, bisect each, return *all* roots or "no IRR"; let the model explain, not choose |
| Two XIRR implementations (sheets f64, finance Decimal/f64) | Answers could differ in the last digits across surfaces | Tie-out tests: same inputs, results equal after rounding to minor units |
| No unit conversion (no `CONVERT`) | "km per litre to mpg", "kWh cost" | Small in-house table, or `numbat`/`fend-core` (§4.5) |
| No `LINEST`/`LOGEST`, `MMULT`/`MINVERSE`/`MDETERM` | Multi-variable trends, small systems | `nalgebra` |
| No t, binomial, Poisson, chi-square, F distributions | Basic stats questions; confidence intervals | `statrs` |
| No `LAMBDA`/`MAP`/`REDUCE`/`SCAN` in the Excel dialect | Users of modern Excel expect them | P1; not needed for the model |
| f64 in sheets vs Decimal in finance | 0.1 + 0.2 style artefacts in money columns | Money answers from the maths tool use Decimal; display rounding for f64 |
| `eval_formula` evaluates at (0,0) (sibling `data-accuracy.md`) | Relative references break when a model tests a formula | An `eval_at(sheet, cell)` entry point |

### 4.4 Proposed maths tool surface (closed set, grammar-constrained)

Design rules: every call is a typed JSON object validated by the existing grammar machinery; every *assumption* is a
required field (no silent defaults inside the model); every result returns `value` (Decimal string for money, f64
otherwise), `unit` or `currency`, `steps: [MathLine]` for "show math", and `assumptions` echoed back for the UI to show
and let the person change.

| Tool | Required inputs | Backed by | Status |
|---|---|---|---|
| `math.eval` | expression in the sheet dialect, named inputs | emp-sheets parser/evaluator via an eval-at-cell wrapper | exists; wrapper needed |
| `math.solve` | expression, variable, target, bracket or guess | generalised `solve_rate` → Brent; all roots in bracket | new, small (~150 lines) |
| `math.solve_linear` | small matrix, vector | nalgebra LU | new |
| `fin.loan` | principal, annual rate, term, payments per year, start date, timing | `amortize::level_payment`, `schedule` | exists |
| `fin.npv` / `fin.irr` / `fin.xirr` | cash flows (+ dates), rate or guess | sheets NPV/IRR/XIRR; finance `xirr` | exists; multi-root scan new |
| `fin.growth` | PV, rate, periods, contribution, compounding | FV, RRI, NPER, PDURATION, EFFECT/NOMINAL | exists |
| `fin.goal` | target, date, current, contribution | `goals::monthly_needed`, `months_left` | exists |
| `fin.debt_plan` | debts, strategy, extra payment | `debt::plan` | exists |
| `fin.budget` | period, categories | `budget::compute`, `pace`, `fifty_thirty_twenty` | exists |
| `tax.estimate` | TaxInput | tax engine with `MathLine` | exists |
| `fx.convert` | amount, from, to, date | `fx::RateTable::convert` | exists |
| `date.diff` / `date.add` / `date.business_days` | dates, unit, inclusive flag, basis, calendar | `period::add_months`, calendar, DATEDIF/YEARFRAC/NETWORKDAYS | exists |
| `units.convert` | value, from unit, to unit | none today | gap |
| `stats.describe` / `stats.test` | column reference, sample/population | sheets stats; `statrs` for tests | partial |
| `data.query` / `data.summarize` | database/table reference, filter | `query_rows`, `summarize_rows` (sibling `tool-surface.md`) | exists |

**Number-provenance guard.** After generation, every number in the model's prose must match a number in the user's
input or in a tool result (after unit/format normalisation); otherwise the sentence is blocked or the number is replaced
by the engine's value. This enforces the product rule mechanically. [D: design; no paper measures it.]

### 4.5 Rust crates for solving, units and statistics (crates.io API, read 2026-12-15)

| Crate | Version | Licence | Last update | Downloads | Use | Verdict |
|---|---|---|---|---|---|---|
| exmex | 0.22.0 | MIT OR Apache-2.0 | 2026-12-10 | 0.24M | expression parse/eval with partial derivatives | **Use** if a free-form expression evaluator beyond the sheet dialect is needed |
| evalexpr | 14.0.0 | **AGPL-3.0-only** (since 12.0.0, 2024-10-17; MIT before) | 2026-11-21 | 12.5M | expression evaluator | **Avoid**: licence changed to AGPL |
| fasteval | 0.2.4 | MIT | 2020-01-25 | 0.54M | fast evaluator | Unmaintained since 2020 |
| meval | 0.2.0 | Unlicense/MIT | 2018-09-30 | 2.2M | evaluator | Unmaintained |
| numbat | 1.24.0 | MIT OR Apache-2.0 | 2026-08-23 | 54K | statically typed language with physical units | **Candidate** for `units.convert` (heavier; whole language) |
| fend-core | 1.5.9 | MIT | 2026-10-21 | 0.19M | arbitrary-precision unit-aware calculator | **Candidate** for `units.convert` and the deterministic fast path |
| rink-core | 0.9.0 | MPL-2.0 | 2026-04-25 | 0.20M | units calculator | File-level copyleft; acceptable but needs care |
| uom | 0.38.0 | Apache-2.0 OR MIT | 2026-02-14 | 16M | compile-time units | Not for runtime strings |
| argmin | 0.11.0 | MIT OR Apache-2.0 | 2025-09-28 | 6.0M | optimisation framework (Brent, Newton…) | Usable; a hand-written Brent is simpler |
| roots | 0.0.8 | BSD-2-Clause | 2022-12-21 | 4.5M | polynomial and 1-D roots | Stale; prefer own Brent |
| levenberg-marquardt | 0.15.0 | MIT | 2025-08-03 | 1.7M | non-linear least squares | For curve fits (P1) |
| nalgebra | 0.35.0 | Apache-2.0 | 2026-05-24 | 111M | linear algebra | **Use** for `LINEST`, `MMULT`, small systems |
| statrs | 0.19.1 | MIT | 2026-08-11 | 53M | distributions | **Use** for t/binomial/Poisson/chi-square |
| good_lp + microlp | 1.16.0 / 0.9.0 | MIT / Apache-2.0 | 2026-12 | 4.7M / 2.1M | LP modelling + pure-Rust solver | P1: budget or rebalance optimisation |
| clarabel | 0.11.1 | Apache-2.0 | 2025-06-11 | 2.8M | QP/conic solver | P1: portfolio optimisation |
| rust_decimal | 1.43.0 | MIT | 2026-09-02 | 196M | already used (1.40, "maths" feature) | Keep |
| fraction / num-rational | 0.17.1 / 0.4.2 | MIT OR Apache-2.0 | 2026-12-14 / 2025-01-25 | large | exact rationals | Optional for exact fractions |
| dashu | 0.6.3 | MIT OR Apache-2.0 | 2026-12-06 | 2.8M | big integers/floats, pure Rust | Optional |
| malachite | 0.15.0 | **LGPL-3.0-only** | 2026-11-23 | 13M | big numbers | Avoid (LGPL in a statically linked app) |
| rug | 1.30.0 | **LGPL-3.0+** + GMP C | 2026-04-27 | 6.9M | GMP bindings | Avoid (LGPL, C, unsafe FFI) |
| egg | 0.11.0 | MIT | 2025-12-04 | 4.6M | e-graph rewriting toolkit | Not a CAS; research only |
| symbolica | 3.0.2 | **non-standard** | 2026-10-30 | 54K | computer algebra system | Licence not OSI; commercial terms needed [U on exact terms] |
| z3 | 0.25.0 | MIT (bindings) | 2026-11-23 | 2.8M | SMT solver | Needs the Z3 C++ library; heavy; skip |
| rhai | 1.27.0 | MIT OR Apache-2.0 | 2026-10-21 | 17M | scripting | Too broad for a closed tool set |

There is no mature, permissively licensed, pure-Rust computer algebra system. App maths does not need one; the
router paper's SymPy solver path would mean shipping Python. Recommendation: numeric only in v1 (Brent, nalgebra,
statrs, a units table), no symbolic algebra.

### 4.6 Deterministic fast path (no model)

Requests such as "15% of 2,340", "5 miles in km", "days until 3 March", "what is 1,200 a month for 5 years at 4%" can
be recognised by a small grammar (or `fend-core`-style parser) and answered by the engine in milliseconds. The edge
routing paper measured 1–11 ms and 98.3% accuracy against 72.0% for PoT on its mix [A, 2609.35833]. On the target CPU
even the shortest model reply costs 20–38 s with an uncached prompt ([D] §1.3), so every request the fast path takes
is a large latency and accuracy win. The model is used only when the parser abstains.

### 4.7 Engine-side sanity checks (cheap, deterministic)

- Money stays money and keeps its currency; dates stay dates; percentages stay in a plausible range (−100% to a few
  thousand %).
- Loan payment × number of payments ≥ principal for non-negative rates; schedule ends at zero balance.
- IRR/XIRR: report the number of sign changes; warn on multiple roots or none.
- Tax: effective rate ≤ top marginal rate; bracket lines sum to the total.
- Dates: inclusive/exclusive flag stated; month-end rule stated (Jan 31 + 1 month).
- Statistics: sample vs population stated; n shown.
- Cross-surface tie-out: sheet function and finance engine give the same value after minor-unit rounding.

---

## 5. Training recipe

### 5.1 Data (licences checked on the Hugging Face API, 2026-12-15)

| Dataset | Content | Licence tag | Teacher / origin | Use | Caveat |
|---|---|---|---|---|---|
| nvidia/OpenMathReasoning | 540K problems; 3.2M CoT (DeepSeek-R1 2.7M, QwQ-32B 0.5M), 1.7M TIR traces [A] | CC-BY-4.0 | R1 (MIT), QwQ (Apache-2.0) | SFT CoT + TIR, filtered to short traces | Problems scraped from AoPS forums: upstream copyright is not cured by the dataset licence |
| nvidia/Nemotron-Math-v2 (updated 2026-12-08) | ~347K problems, multi-mode traces (card) | **CC-BY-4.0 and CC-BY-SA-4.0** | NVIDIA | short-mode traces for SFT | Share-alike subsets: check per file before use |
| nvidia/Nemotron-Post-Training-Dataset-v1 | general + maths SFT | CC-BY-4.0 | NVIDIA | SFT mix | – |
| project-numina/NuminaMath-1.5 | competition problems + solutions | Apache-2.0 | mixed | SFT / RL problems | olympiad sources |
| open-r1/OpenR1-Math-220k | 220K problems, R1 traces | Apache-2.0 | R1 | SFT | long traces |
| open-thoughts/OpenThoughts3-1.2M | maths/code/science traces | Apache-2.0 | QwQ-32B | SFT | long traces |
| SynthLabsAI/Big-Math-RL-Verified | RL problems with verifiable answers | Apache-2.0 | – | RL | – |
| zwhe99/DeepMath-103K | 103K decontaminated hard problems | MIT | – | RL | – |
| BytedTsinghua-SIA/DAPO-Math-17k | 17K integer-answer problems | Apache-2.0 | – | RL | – |
| POLARIS-Project/Polaris-Dataset-53K | 53K difficulty-filtered problems | Apache-2.0 | – | RL | – |
| agentica-org/DeepScaleR-Preview-Dataset | ~40K AIME/AMC-style problems [U count] | MIT | – | RL | historic AIME: contaminates AIME24 evals |
| HuggingFaceTB/finemath, IFM/MegaMath | maths web corpora | ODC-BY | web | continued pretraining (if any) | – |
| **AppMath (new, in-house)** | 100–300K generated app-maths tasks | own | Rust engines compute ground truth; a permissive teacher writes tool-call programs | SFT + RL + eval | synthetic only; never user data |

Teachers must permit training other models: DeepSeek-R1 (MIT), QwQ-32B (Apache-2.0), gpt-oss-120b (Apache-2.0) and
Qwen3-235B (Apache-2.0) qualify (per sibling `distillation.md`). ProRL data and weights are CC-BY-NC and are excluded
(per `rl-verifiable.md`).

### 5.2 Building AppMath

1. **Templates per class in §4.1** (~60–100 templates), each a parameterised situation: names, amounts, currencies,
   dates, rates, compounding, timing, number of periods, tables of rows.
2. **Ground truth from the engines**: run the template through the real Rust functions (through a small JSON CLI that
   shares the product's code path) and store the value, the MathLines and the canonical tool calls.
3. **GSM-Symbolic-style perturbations**: P0 (base), P1 (+1 clause that changes the computation), P2 (+2 clauses),
   NoOp (an irrelevant number or clause), and convention flips (monthly vs annual, begin vs end, inclusive vs
   exclusive, sample vs population).
4. **Paraphrase** each item 2–4 ways with a permissive teacher; verify the paraphrase did not change the answer by
   re-solving it with the teacher plus engine.
5. **Programs, not numbers, as targets**: the target is the tool-call program plus a short explanation that quotes
   engine values. Keep only programs whose engine result equals the ground truth (rejection sampling).
6. **Prefer on-policy traces**: the Quality-Utility Paradox paper finds that a small model's own rejection-sampled
   traces beat oracle-refined ones (2606.16152 [A]); generate from the student after a first SFT round and keep the
   correct ones.
7. **Hold out** whole templates (not just values) for evaluation, so the benchmark measures transfer.

### 5.3 Stages

| Stage | What | Data | Key settings | Evidence for the step |
|---|---|---|---|---|
| S0 | Evaluation harness first | AppMath hold-out (P0/P1/P2/NoOp), GSM-Symbolic, MATH-500, AIME25/26, FinanceReasoning | Q4_K_M GGUF on CPU, the real budget, ≥8 samples, CIs | §1.5 noise; quant effects §3.3 |
| S1 | SFT: short CoT + TIR + AppMath programs | OpenMathReasoning short subset, Nemotron-Math-v2 (CC-BY only), AppMath | traces ≤4k tokens; ≤4 tool calls; LoRA under 500M params (Fine-Tuning Trap, 2606.06920 [U]) | Phi-4-mini stage gains; ToRL; OpenMath |
| S2 | RL with verifiable reward, tool in the loop | AppMath + DeepMath/Big-Math/Polaris subsets | GRPO/DAPO; Resample-on-Correct (rStar2); void-turn filtering (SimpleTIR); call-count penalty (EAPO); length penalty to ≤1k (L1/LCPO); random-reward control | ToRL +12.6; rStar2; ZeroTIR; L1 |
| S3 | Merge CoT and TIR checkpoints | – | linear 0.3/0.7, then tune | OpenMath T10 (+2.3 over TIR at 1/3 the calls, 14B) |
| S4 | Distil the agent model to the inline tier | AppMath programs only | the inline model only selects a tool and fills arguments | – |
| S5 | Quantisation check and QAT/QAD if needed | – | Q4_K_M/Q5_K_M; no 4-bit KV; reject Q3 | 2504.04823; OpenMath T9 |
| S6 | Ship gate | – | AppMath P2 and NoOp above target; no regression in general evals | GSM-Symbolic |

Avoid LIMO/s1K-style tiny SFT sets for 3–4B students: they lowered Phi-4-mini to AIME24 6.7/3.0 (per
`distillation.md` [A\*]).

### 5.4 Compute and budget tiers

Idealised GPU-hours for a 1.7B student (our derivation; assumptions in the code; real runs cost 3–10× more because
of ablations, evals, tool latency and failed runs):

```
SFT small: 0.40B tokens, 4.08e+18 FLOPs, 2.9 H100-h, $6-$9 at $2-3/h
SFT large: 3.00B tokens, 3.06e+19 FLOPs, 21.5 H100-h, $43-$64 at $2-3/h
RL small: 0.23B generated tokens, gen 5 GPU-h, train ~3 GPU-h, total ~9 GPU-h, $17-$26
RL large: 6.14B generated tokens, gen 142 GPU-h, train ~88 GPU-h, total ~230 GPU-h, $460-$691
rStar2-Agent reference: 64 GPUs x 7 days = 10752 GPU-h (MI300X, 14B)
```

Mapped to the tiers in `rl-verifiable.md` [A\*]:

| Tier | Budget | What fits for maths |
|---|---|---|
| T0 | ~$30 | AppMath generator + harness; LoRA SFT on AppMath for a 1.7B; one short RL smoke run |
| T1 | ~$800–1,600 | Full S1 + S2 with 3–5 ablations (tool penalty, length budget, random-reward control); teacher program generation (~1B tokens with gpt-oss-120b) |
| T2 | ~$4,800 | Two base models compared end to end; perturbation curriculum; QAD |
| T3 | ~$80,000 | rStar2-scale agentic RL across sizes; only worth it if T1/T2 show headroom |

### 5.5 Expected gains (ranges, honest)

| Metric | Today's off-the-shelf 1.7–2B (estimate) | After S1–S3 (target range) | Basis |
|---|---|---|---|
| AppMath P0 task accuracy, with tools | 60–80% | 90–97% | compounding §3.1; FinanceReasoning; router; ToRL-like gains [D] |
| AppMath P2 / NoOp | 30–60% | 75–90% | GSM-Symbolic drops; P1 training does not transfer to P2 → perturbation curriculum needed [D, weak] |
| MATH-500 at ≤1k tokens | ~73 | 76–82 | L1-Max 78.3 at 860 tokens [A] |
| AIME25 at ≤1k tokens | ~10–13 | 12–20 | L1 Table 3 [A]; RL short-budget gains [D] |
| AIME25 at 32k tokens (not product) | 37–53 | unchanged by app training | Qwen3-1.7B, POLARIS-1.7B [A\*] |

These are targets to test in S0, not results.

---

## 6. Honest conclusion: what level of maths a 1–2B model can reach

| Level | Example | 1–2B, no tools, ≤1k tokens | 1–2B + engine tools, trained | 20B-class reference |
|---|---|---|---|---|
| L1 arithmetic, percentages, units | "15% of 2,340" | mostly right, digit slips on long numbers | exact (fast path, no model) | exact with tools |
| L2 multi-step word problems | GSM8K-style budgets | 70–88% clean; collapses on P2/NoOp (Gemma2-2b P2 4.5) | 90–97% target; limited by reading | GPT-4o P2 88.0; Gemma2-27b P2 63.4 |
| L3 finance and date formulas | amortisation, NPV/IRR/XIRR, business days | unreliable (iterative roots, long schedules) | near-exact when the formula and conventions are right | same with tools |
| L4 high-school competition | MATH-500 | 73–78 | +2–8 with trained code use | 95–97 |
| L5 olympiad | AIME/HMMT | 10–20 at short budgets; 35–75 (vendor 86.5) at 16–82k tokens, 15–75 min on CPU | 1.5B TIR maj@64 AIME25 70.0 (64 samples) | gpt-oss-20b low 37.1 / 57.5 tools; high 91.7 / 98.7 |
| L6 proofs and research maths | – | out of reach | out of reach | weak as well |

What a 1–2B model can honestly do in this product: translate a request into the right engine calls with explicit
assumptions, explain the engine's "show math" lines, and refuse or ask when the request is ambiguous. With the engines,
L1–L3 can be near-exact; the error budget is in reading and convention choice, not arithmetic. Without tools, keep it
away from figures entirely (the product rule already does).

---

## 7. Risks

- **Silent wrong-formula answers.** The engine computes the wrong thing exactly; users trust exact-looking numbers.
  Mitigation: assumptions shown and editable; sanity checks; preview before writing.
- **Benchmark contamination and vendor-only numbers** (AIME24/25, MiniCPM5-2B, Nanbeige, VibeThinker). Do not set
  goals from vendor tables; measure on AIME26/HMMT Feb26 and on held-out AppMath templates.
- **Harness variance** of 3–9 points between labs on the same weights (§1.5).
- **Spurious-reward effects** on Qwen-family bases; always run a random-reward control.
- **Quantisation**: W3 and 4-bit KV caches can destroy maths at 1.5B; int4 hurt a 14B by 6–10 points in one setup.
- **Tool misuse at small scale**: unfinished TIR (40% at 1.5B), overuse, loops.
- **Licences**: evalexpr is AGPL since 12.0.0; malachite and rug are LGPL; Symbolica is non-standard; some
  Nemotron-Math-v2 files are CC-BY-SA; AoPS-derived problems carry upstream copyright risk.
- **Two implementations of the same maths** (XIRR in sheets and finance; f64 vs Decimal) can disagree in the last
  digits; tie-out tests needed.
- **Multiple IRR roots** returned silently by Newton.
- **Latency**: any thinking or voting on a 4-core CPU costs minutes (§1.3, §3.4).
- **Single-paper results**: Deterministic Horizon, the edge router, reward granularity and ARCHER are each one paper.

## 8. Open questions

1. What is the real mix of maths requests in this app? With no telemetry, use dogfooding and synthetic scenarios to
   weight AppMath classes.
2. Which 1.5–2B base gives the best AppMath accuracy *after* S1–S2 at Q4 on CPU? (Needs the S0 harness; the base-model
   choice belongs to the base-model research.)
3. Can a 0.5–1B inline model choose the right tool and arguments for L1–L3 at ≥95% if the fast path takes the easy
   cases?
4. Does length-controlled RL at ≤1k tokens keep TIR benefits at 1.5B, given OpenMath's unfinished-solution rate at
   32k?
5. How much does a perturbation curriculum reduce P2/NoOp drops, given that P1 fine-tuning did not help P2 in
   GSM-Symbolic?
6. What token length does gpt-oss-20b use at low effort on AIME? (Needed for a like-for-like budget comparison.)
7. Exact licence terms of Symbolica and per-file licences of Nemotron-Math-v2.
8. Is `fend-core` or `numbat` small enough (binary size, startup) for the deterministic fast path, or is a hand-written
   units table better?

## 9. Sources (primary; read this session unless marked)

| # | Source | Date | Used for |
|---|---|---|---|
| 1 | arXiv 2504.16891, AIMO-2 winning solution / OpenMathReasoning (T2, T8, T9, T10) | 2025-04 | 1.5B CoT vs TIR, unfinished rate, int4, merging, data |
| 2 | arXiv 2508.20722, rStar2-Agent (T1, T6) | 2025-08 | agentic RL, Magistral numbers, token counts |
| 3 | arXiv 2503.23383, ToRL | 2025-03 | 1.5B tool RL gains |
| 4 | arXiv 2505.07773, ZeroTIR (T2) | 2025-05 | tool-call count scaling at 1.5B |
| 5 | arXiv 2509.02479, SimpleTIR | 2025-09 | untrained TIR collapse, void turns |
| 6 | arXiv 2504.11536, ReTool | 2025-04 | 32B tool RL vs text RL |
| 7 | arXiv 2309.17452, ToRA | 2023-09 | early TIR |
| 8 | arXiv 2409.12122, Qwen2.5-Math (T3) | 2024-09 | 1.5B CoT vs TIR per benchmark |
| 9 | arXiv 2501.04519, rStar-Math (T5) | 2025-01 | MCTS + PPM at 1.5B |
| 10 | arXiv 2410.05229, GSM-Symbolic (T1) | 2024-10 | perturbation fragility |
| 11 | arXiv 2502.06453, MATH-Perturb | 2025-02 | hard perturbations |
| 12 | arXiv 2502.05252, GSM-∞ (T1) | 2025-02 | operation-count decay |
| 13 | arXiv 2305.18654, Faith and Fate | 2023-05 | multiplication and compositionality |
| 14 | arXiv 2606.00376, Deterministic Horizon | 2026 | CoT vs tool delegation by depth |
| 15 | arXiv 2504.04823, quantisation and reasoning | 2025-04 | W4/W3/KV quant at 1.5B |
| 16 | arXiv 2503.04697, L1/LCPO (T1, T3) | 2025-03 | short-budget accuracy |
| 17 | arXiv 2412.06559, ProcessBench | 2024-12 | small critics and PRMs |
| 18 | arXiv 2501.07301, lessons on PRMs | 2025-01 | PRM labelling |
| 19 | arXiv 2611.18494, ARCHER | 2026-11 | calculator-grounded traces (weak) |
| 20 | arXiv 2609.35833, neurosymbolic edge routing | 2026-09 | deterministic routing |
| 21 | arXiv 2506.05828, FinanceReasoning | 2025-06 | PoT vs CoT in finance; function library |
| 22 | arXiv 2311.09797, FinanceMath | 2023-11 | finance maths difficulty (GPT-4o CoT 60.9%, experts 92%) |
| 23 | arXiv 2507.06607, Phi-4-mini-flash-reasoning (T4) | 2025-07 | 3.8B results; re-measured Phi-4-mini-reasoning |
| 24 | arXiv 2606.16152, Quality-Utility Paradox | 2026-06 | self-generated traces for small models |
| 25 | arXiv 2508.10925, gpt-oss model card (T3) [A\*] | 2025-08 | 20B with/without tools |
| 26 | arXiv 2511.06221, VibeThinker-1.5B [A\*] | 2025-11 | small-model AIME claims |
| 27 | arXiv 2505.23281, MathArena [A\*] | 2025-05 | contamination, independent AIME26 |
| 28 | arXiv 2504.07086, variance in reasoning evals [A\*] | 2025-04 | harness noise |
| 29 | arXiv 2504.21233, Phi-4-mini-reasoning [A\*] | 2025-04 | stage gains, 57.5 claim |
| 30 | arXiv 2606.02132 EAPO; 2612.18312 Adaptive-TIR; 2605.18500 IH-GRPO; 2607.02869 reward granularity; 2606.06920 Fine-Tuning Trap; 2610.15259 RECAP [U, abstracts] | 2026 | tool overuse, small-model RL, PEFT, quant calibration |
| 31 | HF model cards: Qwen3-30B-A3B-Thinking-2507, Qwen3-4B-Thinking-2507, Mistral-Small-3.2-24B-Instruct-2506 [A]; Gemma 4, Qwen3.5-2B/4B, MiniCPM5-2B, POLARIS, DeepScaleR [A\*] | 2025–2026 | vendor numbers and settings |
| 32 | Hugging Face datasets API and crates.io API, queried 2026-12-15 | 2026-12-15 | licences, versions |
| 33 | Repository read-only: `crates/emp-sheets` (`value.rs`, `finance.rs`, `stats.rs`, `dialect/eval.rs`), `crates/emp-finance` | 2026-12-15 | engine inventory |

---

## (a) Ranked technique ledger

Expected gains are for a 1–2B model in this product; "in-domain" means AppMath. Ranges are our estimates from the cited
evidence, not measurements.

| Rank | Technique | Expected gain (range) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | **Engine-backed maths tools**: closed, grammar-constrained calls; Rust computes; required assumption fields; "show math" results | +20 to +40 pts task accuracy on multi-step finance/date problems vs CoT arithmetic; computation errors → ~0 | Strong for direction (PermutationProbe +59; router +26 over PoT; FinanceReasoning; compounding maths), moderate for size | 2–4 engineer-weeks (wrappers, `math.solve`, multi-root IRR, units) | both |
| 2 | **Deterministic fast path** before the model (arithmetic, %, units, dates, simple TVM) | ~100% on the covered subset; latency from 20–60 s to milliseconds | Moderate (one paper, 2609.35833; logic is clear) | 1–2 weeks | inline |
| 3 | **Number-provenance guard** (every number in prose must come from input or a tool result) | Removes model-made figures that reach the user; enforces the product rule | Weak in literature (design), strong in logic | Days | both |
| 4 | **AppMath SFT** on engine-verified programs, with perturbations and on-policy rejection sampling | +10 to +30 pts in-domain, larger on P1/NoOp than P2 | Moderate (ToRL, Qwen2.5-Math TIR, FLAME in `test-time-compute.md`, 2606.16152) | T0–T1 ($30–$1,600) | both |
| 5 | **RL with verifiable reward and the tool in the loop** (GRPO + Resample-on-Correct + void-turn filter + call penalty + length penalty + random-reward control) | +5 to +15 pts in-domain beyond SFT; +3 to +10 AIME at short budgets | Moderate (ToRL, rStar2 at 14B, ZeroTIR weak at 1.5B, EAPO [U]) | T1–T2 ($800–$4,800) | agent (distil to inline) |
| 6 | **Engine sanity checks and tie-out tests** (units, signs, ranges, multi-root IRR, cross-engine equality) | Catches a share of wrong-formula answers; prevents cross-surface mismatches | Moderate (verifier ladder in `test-time-compute.md`) | 1–2 weeks | both |
| 7 | **Quantisation discipline** (Q4_K_M or better, no 4-bit KV, reject Q3, QAD if needed) | Avoids −2 to −19 pt losses (−46 with bad KV quant) | Strong (2504.04823), method-dependent (OpenMath T9) | Low; QAD ~T1 | both |
| 8 | **Length control** (L1/LCPO) to ≤1k tokens | Keeps MATH-level accuracy at 1/10 the tokens (78.3 at ~860); AIME stays low | Moderate (2503.04697) | Inside RL budget | agent |
| 9 | **Execution-equivalence voting**, k ≤ 3, only with idle compute | +3 to +8 pts on ambiguous multi-step tasks | Moderate (OpenMath maj@64 shows TIR gains via voting; `test-time-compute.md` §2.3 ceiling) | Latency ×k | agent |
| 10 | **CoT + TIR checkpoint merge** | +2 to +4 pts at a third of the tool calls | Weak–moderate (OpenMath T10, 14B only) | Hours | agent |
| 11 | **Perturbation curriculum** (P1/P2/NoOp, convention flips) | 0 to +10 pts on P2/NoOp | Weak (P1 training did not transfer to P2 in GSM-Symbolic) | Inside AppMath | both |
| 12 | **PRM + MCTS search** (rStar-Math style) | +20 to +35 on MATH-level for 1.5B, but needs a 7B PRM and 8–64 trajectories | Strong in research, infeasible on CPU (59–89 min at k=64) | Very high | background only |
| 13 | **Long thinking** (16–82k tokens) | +30 to +60 AIME points | Strong (vendor and papers) | 15–75 min per answer on the CPU | not for the product |
| 14 | **Symbolic algebra (CAS)** | ~0 for app maths | – (no permissive pure-Rust CAS) | High; licence risk | skip in v1 |

## (b) Can a 1–2B model beat 20B-class models here?

**On competition maths at a product budget: no.** At ≤1k tokens a 1.5–2B model scores about 10–16 on AIME and 73–78 on
MATH-500 (L1-Max, Qwen3-1.7B non-thinking). gpt-oss-20b at its *lowest* effort scores AIME25 37.1 without tools and 57.5
with them; 20B-class reasoners score 95–97 on MATH-500. No technique in the literature closes a 20–45 point AIME gap at
equal short budgets.

**On competition maths with unlimited thinking: only in vendor reports, and only against 2025-generation models.**
MiniCPM5-2B AIME25 86.5 vs Qwen3-30B-A3B-Thinking-2507 85.0; OpenMath-Nemotron-1.5B AIME25 49.5 beats gpt-oss-20b *low*
(37.1) but not medium or high. Against late-2026 20B-class models (AIME26 88–93; HMMT Feb26 77–84) the best real 2B
claim sits 3–6 points under on AIME26 and 14–20 under on HMMT Feb26, with no independent reproduction. Those budgets mean
15–75 minutes per answer on the target CPU, so this does not count for the product.

**On robustness: no.** Small models lose far more under perturbation (Gemma2-2b P2 4.5 vs Gemma2-27b 63.4) and are poor
step verifiers (8B critic F1 5.1 vs o1-mini 87.9). Nothing found shows a 1–2B model matching a 20B model on robustness.

**On this app's maths, with the engines: yes in task outcome, with a caveat.** For budgets, loans, NPV/IRR/XIRR, dates,
currencies, taxes and aggregations, a trained 1–2B model that writes engine calls should match or beat a 20B model that
computes in text, because the engine removes arithmetic and compounding errors entirely, and the remaining work (reading
the request, picking the function and conventions) is narrow enough for in-domain training to cover. That is a
comparison of *system* against *model*. A 20B model with the same tools, schemas and training would still read
distractor-laden requests better. The fair claim is: "on in-domain app maths, a 1–2B model plus exact engines gives
answers as correct as a 20B model with the same engines on most requests, and far faster on a laptop CPU." It must be
proven on the held-out AppMath P2/NoOp sets before anyone says it publicly.

---

## Fact-check (skeptical review, 2026-12-15)

Reviewer: fact-checker and senior ML researcher. Everything above this heading is unchanged; this section only adds to it.

**Method.**
- Picked the 25 claims a final plan would lean on most.
- Re-read the primary text for each: arXiv HTML converted to text, Hugging Face model and dataset cards, the crates.io API, and a read-only look at the repository.
- Re-ran every derived number with `nice -n 19 python3 -I` (output in FC.5).
- Where a claim could not be confirmed, it is marked unverifiable.

**Labels used in this section.**
- **AR**: authors report; I read the number in the primary text during this pass.
- **AR-abs**: authors report; abstract only.
- **IND**: independent re-measurement.
- **OD**: our derivation; the script output is shown.
- **U**: could not confirm.

**Result.**
- The file's central argument survives: the engines compute; the small model chooses formulas, arguments and conventions; matching 20B-class models on competition maths at product budgets is not a realistic goal.
- Of 25 claims checked: 10 confirmed (most with caveats), 13 corrected, 1 refuted, 1 unverifiable.
- Several citations were stronger in the file than in the source.
- Three pieces of counter-evidence that favour small models were missing:
  - L1's matched-budget comparison against GPT-4o and Llama-3.3-70B.
  - Trained small process reward models (PRMs) that beat GPT-4o as step verifiers.
  - ProRL's evidence against a hard reinforcement-learning ceiling.

### FC.1 Verdicts (25 claims)

| # | Claim (where in the file) | Verdict | Checked against | Correction / note |
|---|---|---|---|---|
| 1 | L1-Max 1.5B "at ~860 tokens" scores 11.9 on AIME and 78.3 on MATH (§0.2, Table C) | corrected | 2503.04697 v2, Table 1 and Table 3 | The AIME column is **AIME 2025**. 11.9 is at 858 tokens, but MATH 78.3 is at **541** tokens. In the GPT-4o comparison block of the same table, L1-Max MATH is 79.4 at 631 tokens, so Table 1 has internally inconsistent L1-Max rows. The "~400" row is AIME 5.0 at 401 tokens and MATH 70.8 at 299 tokens. Table 3 at 1,024 tokens (AIME24 16.3, AIME25 11.9) is confirmed. [AR] |
| 2 | Qwen3-1.7B non-thinking: AIME24 13.4 and MATH-500 73.0 at a "short" budget (§0.2, Tables A and C, §(b)) | corrected | 2505.09388, Table 20 and evaluation settings | The numbers are right, and AIME25 is also reported: **9.8** (the file shows "–"). It is **not** a short-budget result: non-thinking mode ran at T=0.7, top-p 0.8, top-k 20 and presence penalty 1.5, with up to 32,768 output tokens (38,912 for AIME). Actual lengths are not reported. Take it out of the product-budget table or mark the budget U. The thinking row (Table 19: AIME24 48.3, AIME25 36.8, MATH-500 93.4) is confirmed. [AR] |
| 3 | gpt-oss-20b, all efforts with and without tools (e.g. low AIME25 37.1 / 57.5; high 91.7 / 98.7) (§0.2, Table A, §2.1) | confirmed | 2508.10925, Table 3 | All 12 cells match. Reasoning length per effort is only shown in a plot (Fig. 3), so the low-effort budget stays U. The model has 21B total parameters but only **3.6B active**. [AR] |
| 4 | OpenMath-Nemotron-1.5B: CoT 61.6/49.5/39.9, TIR 52.0/39.7/37.2, GenSelect 83.3/70.0/62.2, cited as "T2"; unfinished 40.31% vs 12.23% (T8); int4 −10.0/−6.0 (T9); merge 69.1 (T10) | corrected (citation only) | 2504.16891 v1, Tables 7–10 | Every number matches, but the results table is **Table 7**, not T2. Table 9 is maj@12 on the 14B merged model; Table 10 is maj@16. [AR] |
| 5 | VibeThinker-1.5B scores AIME25 74.4 (§0.3, Table A) | confirmed (vendor) | 2511.06221 abstract (2025-11-09) | AIME24 / AIME25 / HMMT25 = 80.3 / 74.4 / 50.4; its base model scores 6.7 / 4.3 / 0.6. The authors claim it "performs on par with GPT OSS-20B Medium", which is the strongest "small beats 20B" claim found. Not independently reproduced, and the contamination concern stands. [AR-abs] |
| 6 | MiniCPM5-2B AIME25 86.5 beats Qwen3-30B-A3B-Thinking-2507 at 85.0, and is "genuinely 2B" (§0.3, Tables A and B, §(b)) | corrected | HF cards: MiniCPM5-2B and Qwen3-30B-A3B-Thinking-2507 | Qwen's 85.0 (HMMT25 71.4) is confirmed. MiniCPM5-2B has **2,516,756,480 total parameters** (1.98B non-embedding), so it is a 2.5B model. Its card shows AIME 2025 = 86.5 **and** AIME 2026 = 86.5 (identical) plus HMMT Feb26 63.8. It states no harness, budget or sample count, only recommended sampling (T=1.0, top-p 0.95). The comparator is a 30.5B MoE with **3.3B active** parameters. Vendor-only. [AR] |
| 7 | GSM-Symbolic Table 1 numbers, and "small models are fragile" (§0.6, Table D) | confirmed, with a nuance | 2410.05229, Table 1 (8-shot, greedy) | All cells match. o1-preview also has Symbolic 92.7 and NoOp 77.4 (the file shows "–"). Relative drops [OD]: the P2 drop shrinks steadily with model size (2b −88.8%, 27b −28.2%, GPT-4o −7.3%). The **NoOp drop does not** (2b −60.8%, Phi-3.5 −72.7%, 27b −66.0%, GPT-4o −33.5%). Distractor fragility is shared by 27B open models; it is not specific to small models. [AR + OD] |
| 8 | "Fine-tuning on P1 does not fix P2" (§1.4, §5.3, ledger rank 11) | corrected | 2410.05229, Appendix A.4 | Fine-tuning Phi-3.5-mini on 10k P1 items from 50 templates slightly improves P1 and *lowers* P2. Training on P2 or NoOp variants was **never tested**. The paper is silent on a P2/NoOp curriculum, so its evidence is "untested", not "weak negative". [AR] |
| 9 | "Small models are poor step verifiers" (critic F1: Llama-3.1-8B 5.1, Qwen2.5-Math-7B-Instruct 19.9; best 1.5B PRM 36.4) (§0.7, §3.4, §(b)) | refuted (as a general claim) | 2412.06559 Table 3; 2501.07301; 2504.00891 | The numbers are right, but 5.1 is the **worst** critic in the table. Others: Qwen2.5-7B-Instruct 32.6, Qwen2.5-14B-Instruct 52.2 (open critics use majority vote over 8). Trained small verifiers do much better: Qwen2.5-Math-PRM-7B scores avg F1 **73.5**, and GenPRM-1.5B scores **57.3** at pass@1 and **63.4** at maj@8. Both beat GPT-4o (61.9); the GenPRM authors state "GenPRM-1.5B surpasses GPT-4o". *Prompted* small critics are poor; trained small verifiers are not. "No learned verifier at runtime on CPU" still holds, but for latency reasons. [AR] |
| 10 | Quantisation: W4 ≈ −2; W3-AWQ −18.9 on AIME-120 (−81%); "4-bit KV collapses (−46.6)"; "no 4-bit KV" (§0.8, §3.3, S5, ledger rank 7) | corrected | 2504.04823, Table 1 | Weight losses [OD from T1]: W4 AWQ −2.2, W4 GPTQ −1.9, W3 AWQ −18.9 (−81% relative), W3 GPTQ −7.7. The −46.6 is **QuaRot only**: KVQuant costs −1.4 at KV4 and −12.3 at KV3. The authors attribute the QuaRot collapse to bias outliers in the K/V projections of Qwen 1.5B/7B. AWQ and GPTQ are not llama.cpp K-quants, and llama.cpp's q8_0/q4_0 KV caches were not tested. The rule should be "measure KV quantisation on AppMath", not "no 4-bit KV". [AR] |
| 11 | Deterministic Horizon: tools lift 17.2 → 76.1 (Qwen-2.5-7B) and 18.4 → 78.3 (Llama-3.1-8B); d* ≈ 0.314·√d_model; d* between 19 and 31; optimal-length traces add under 3 points (§0.5, §3.2) | confirmed, with caveats | 2606.00376 v2 (2026-08-08) | The numbers match. Caveats the file leaves out: (a) the √d_model law is fitted on **four** points, and the authors say d* ∝ N^0.16 "fits the same data at least as well"; (b) the tool condition uses an exact BFS solver, so its accuracy is an upper bound; (c) the paper discloses a conflict of interest (an author is affiliated with companies interested in tool-augmented systems); (d) GSM8K-style tasks are out of scope; (e) at α=0.95 the fitted model gives **d* ≈ 2.4** for GPT-4o. That last value is extrapolated below the shallowest measured depth, but it argues for tools at almost any depth when reliability matters. Single paper. [AR] |
| 12 | Edge router: 98.3% vs program-of-thought 72.0% vs tool agent 58.7%; "1–11 ms; 8.8× faster than PoT" (§0.5, §2.1, §4.6) | corrected | 2609.35833 v1 (2026-09-24) | The accuracies are confirmed: 100 prompts × 3 repeats at a 512-token budget, with the agent baselines run once. The **8.8× speed-up is from the 30-token configuration**, where accuracy is 78.0% (word problems 12%), not 98.3%. Routed inputs are formatted queries, about three-quarters of the benchmark; word problems reach 93.3 only through the model's CoT. [AR] |
| 13 | FinanceReasoning: GPT-4o with program-of-thought (PoT) matches R1-level accuracy using 54k tokens vs R1's 742k; R1 CoT 83.2; o1 PoT 89.1; function library 91.6 (§0.5, §2.1) | confirmed (one part U) | 2506.05828 v2, Table 3 | The hard subset is 238 problems. GPT-4o CoT 65.6 / PoT 83.6; R1 CoT 83.2 / PoT 85.3; o1 PoT 89.1. The 91.6 is GPT-4o PoT with LLM-instructed retrieval from a 3,133-function library, graded by an LLM judge (n=3). Token ratio 742/54 = 13.7× [OD]. The "GPT-4o CoT 173k tokens" figure was not found [U]. [AR] |
| 14 | ToRL-1.5B: average 48.5 vs 35.9 (+12.6), AIME 10.0 → 26.7; Qwen2.5-Math-1.5B-Instruct CoT 56.9 → TIR 60.8 (§0.4, §2.1) | confirmed | 2503.23383 Table 3 (greedy); 2409.12122 Table 3 | All match. The ToRL AIME gain of +16.7 is **5 of 30 problems in one greedy run**, which is under 2 standard errors (SE ≈ 8.4 points at p=0.3) [OD]. Trust the average gain more than the AIME gain. [AR + OD] |
| 15 | ZeroTIR: "avg AIME24/25/MATH500" 10.6 → 16.3 (≤4 calls) / 17.2 (≤20 calls); "7B reaches AIME24 46.7" (§2.1) | corrected | 2505.07773, Table 2 | The average covers **seven** benchmarks: AIME25, AIME24, HMMT Feb25, HMMT Feb24, CMIMC, OlymMATH and MATH500. The **2-call** run scores 10.3, so it gains nothing (−0.3). The 7B model with 20 calls reaches AIME24 **50.0**; 46.7 does not appear in Table 2. All rows are single runs on 30-problem sets, so the +0.9 from 4 to 20 calls is noise. [AR + OD] |
| 16 | SimpleTIR: "Qwen2.5-7B prompted with tools, untrained" collapses (AIME24 1.7; MATH500 51.9 → 18.0), hence "never ship prompted TIR" (§0.4, §2.1, §2.3) | corrected | 2509.02479, Table 1 | The model is the **base** Qwen2.5-7B, not an instruct model. A base model given a multi-turn TIR prompt says little about instruct models that are already trained for tool calls. "Train it" is still sound advice, but the evidence is weaker than the file states. [AR] |
| 17 | rStar-Math (1.5B policy + 7B PPM): MATH 51.2 → 88.6, AIME24 46.7; ledger rank 12 claims "+20 to +35 on MATH-level" | corrected | 2501.04519, Table 5 | The numbers match (64 trajectories; 8 trajectories already reach 87.8). The gain **depends on the baseline** [OD]: +37.4 vs the base model; +28.6 vs the Instruct model as rStar measured it (60.0); +12.8 vs Qwen's own Instruct CoT score (75.8, 2409.12122 T3); +5.2 vs Instruct with a 72B ORM best-of-N (83.4, same table). Two labs disagree by 15.8 points on the same Instruct model, another harness dispute for §1.5. The AIME24 gain of +36.7 is 11 problems. [AR + OD] |
| 18 | RL ceiling: rStar2-Agent peaked at step 510; "RL cannot extend reasoning beyond pretraining"; "expect the same ceiling, earlier, at 1–2B" (§1.5) | corrected (disputed) | 2508.20722; 2504.13837; 2505.24864 | Confirmed: the peak, the collapse, and the five fixes tried (temperature 1.2, longer max length, 10 → 20 tool turns, higher clip_high, optimizer reset). The capacity explanation is the authors' **hypothesis**. The literature is split: Yue et al. (2504.13837, 2025-04-18) find base models match RL models at large pass@k; ProRL (2505.24864, 2025-05-30) reports that prolonged RL with KL control and reference-policy resets expands pass@k, including where base models fail at any k. "Earlier at 1–2B" is our extrapolation [U]. [AR / AR-abs] |
| 19 | Spurious rewards: random rewards improve Qwen2.5-Math, so run a random-reward control (§1.5, S2) | confirmed | 2506.10947 v2 abstract (2025-06-12) | Qwen2.5-Math-7B gains +21.4 on MATH-500 with random rewards vs +29.1 with ground truth. The effect **depends on the model family**: spurious rewards "often fail to produce gains" on Llama3 and OLMo2. The control is mandatory on Qwen-family bases and cheap insurance on others. [AR-abs] |
| 20 | GSM-∞ thresholds (Llama3.1-8B 6, Qwen2.5-7B 7, GPT-4o-mini 12, GPT-4o 18, o3-mini 70, R1 100) and MATH-Perturb (Qwen2.5-Math-7B 58.78 → 51.61 → 27.24, …) (§1.4) | confirmed | 2502.05252 Table 1; 2502.06453 | All match. MATH-Perturb's brute-force remark is about "many problems" in general, not specifically the hard items. "A 2B model would fall below 50% at fewer than 6 operations" is correctly marked U. [AR] |
| 21 | Licences: Nemotron-Math-v2 is "CC-BY-4.0 and CC-BY-SA-4.0" with teacher "NVIDIA", and S1 uses "CC-BY only"; evalexpr is AGPL since 12.0.0 (§5.1, §4.5, §7) | corrected (Nemotron) / confirmed (evalexpr) | HF dataset card (modified 2026-12-08); 2512.15489 Table 2; crates.io API | **Nemotron-Math-v2:** traces come from **gpt-oss-120b** in six modes, not from "NVIDIA". The licence is split **per row** by `data_source`: AoPS (~85K problems) is CC-BY; StackExchange-Math (~262K) and MathGenSelect are CC-BY-SA. Files are split by reasoning mode (high_part00–02, medium, low), so "CC-BY files only" is impossible. Filter rows instead, which drops **75.5% of problems and 78.0% of traces** [OD]. Rows also carry `user_url` and `user_name`; drop them. The card links its CC BY-SA sentence to the CC BY URL, an ambiguity for legal review. **evalexpr:** 11.3.1 (2024-10-13) is MIT; 12.0.0 (2024-10-17) through 14.0.0 (2026-11-21) are AGPL-3.0-only. Confirmed. [AR] |
| 22 | CPU cost: 16k tokens take 15–23 min; maj@64 at 1k tokens takes 59–89 min; AIME SE is 8.4–9.1; the compounding table (§1.3, §1.5, §3.1, §3.4) | confirmed (arithmetic) | re-run in FC.5 | Every figure reproduces from the stated throughput (prefill 45–90 tok/s, decode 12–18 tok/s; those inputs come from a sibling file and were not re-measured). maj@64 counts decoding only, so for rStar-style search it is a **lower bound**: the 7B PPM's step scoring comes on top. [OD] |
| 23 | Engine inventory: 23 finance functions; `RATE` Newton + secant; `solve_rate` Newton + bisection; Acklam inverse normal; XIRR Newton from 0.1, ≤50 iterations, tol 1e-7, bisection fallback; Decimal scale ≤ 8; no CONVERT, LINEST, MMULT, t/binomial/Poisson distributions or LAMBDA (§4.2–4.3) | confirmed (minor path fix) | read-only: `crates/emp-sheets/src/{value.rs,functions/finance.rs,functions/stats.rs}`, `crates/emp-finance/src/{portfolio/perf.rs,money.rs}`, workspace `Cargo.toml` | All confirmed: `value.rs:250 Number(f64)`, `MAX_SCALE: u32 = 8`, rust_decimal 1.40 with the `maths` feature. The correct paths are `functions/finance.rs:378`, `functions/finance.rs:~496` and `functions/stats.rs:~1156`; the file leaves out `functions/`. |
| 24 | ARCHER: +26.66 on AIME25 for Qwen3-1.7B (§1.5, §2.1) | corrected | 2611.18494 abstract | The abstract's headline is **+5.51 macro average and +5.34 on AIME25 over the strongest tool-augmented baseline**. The +26.66 is against a CoT few-shot baseline that the file already flags as broken. Cite +5.34. [AR-abs] |
| 25 | Table B's 2026 rows (Qwen3.5/3.6, Gemma 4, Nanbeige, granite, LFM2.5), the independent MathArena score for Qwen3.5-9B (AIME26 92.5), and Phi-4-mini-reasoning's "57.5" | unverifiable | not re-read in this pass | MiniCPM5's card does repeat the file's numbers for LFM2.5-2.6B (41.9/45.2/33.7), Qwen3.5-2B (29.6/29.0/20.5), Gemma4-E2B (31.7/39.8/17.8), Qwen3.5-4B (78.8/82.7/64.0), granite-4.2-3B (79.4/83.5/60.8) and Nemotron-3-Nano-4B (56.3/62.1/51.3). That is a competitor's card, not the vendors' own. Not re-read: the 20B-class rows, the MathArena 92.5, and 57.5 (the 2504.21233 abstract gives no AIME number). The 48.13 re-measurement is confirmed (2507.06607 T4). [U] |

### FC.2 Overclaims

1. **§(b) "On this app's maths, with the engines: yes in task outcome."**
   - The text does hedge it, but the headline compares a *system* (1–2B model plus engines) with a *bare* 20B model.
   - No 1–2B app-maths measurement exists; the supporting evidence comes from 7–8B models (PermutationProbe), a 3.8B model on formatted inputs (router) and GPT-4o (FinanceReasoning).
   - Honest form: "plausible, untested; compare against a 20B model with the same tools on held-out AppMath P2/NoOp."
2. **§(b) "No technique in the literature closes a 20–45 point AIME gap at equal short budgets."**
   - The budgets are not known to be equal, because gpt-oss-20b's low-effort length is unreported.
   - L1 does show a 1.5B model matching or beating GPT-4o and Llama-3.3-70B at matched ~0.5–1k-token budgets on AIME25 and MATH.
   - Those comparators are non-reasoning models, and the margin over GPT-4o is within noise. Reword as "no evidence against 20B-class *reasoning* models at matched budgets".
3. **§0.7 / §3.4 / §(b) "Small models are poor step verifiers (8B critic F1 5.1)."**
   - This picks the worst prompted critic in the table.
   - Trained 1.5–7B PRMs score 57–74 and beat GPT-4o (claim 9).
4. **§0.4 / §2.3 "Prompting an untrained model to use tools can hurt badly."** The evidence is a *base* model (claim 16).
5. **§0.8 / S5 / ledger rank 7 "No 4-bit KV."**
   - The evidence applies to QuaRot only; KVQuant at 4-bit costs −1.4 (claim 10).
   - llama.cpp's KV quantisation was never tested.
6. **§2.1 ZeroTIR.**
   - The average is mislabelled.
   - The 2-call run gains nothing.
   - The "+5.7 / +6.6" comes from single runs on 30-problem sets (claim 15).
7. **Ledger rank 12 "+20 to +35 on MATH-level" for PRM + MCTS.** Depending on the baseline, the true range is +5.2 to +37.4 (claim 17).
8. **§1.5 / §2.1 ARCHER "+26.7".** The authors' own headline gain over the strongest tool-augmented baseline is +5.34 (claim 24).
9. **MiniCPM5-2B called "2B" and set against 20–30B models.**
   - It has 2.52B parameters and only vendor numbers.
   - Its card reports identical AIME25 and AIME26 scores, with no harness or budget.
   - The "20–30B" comparators are MoE models with 3.3–3.6B active parameters (claim 6).
10. **§1.5 "Expect the same [RL] ceiling, earlier, at 1–2B."** Presented as a planning expectation, though the ceiling is disputed (claim 18).
11. **Table C lists Qwen3-1.7B non-thinking as a "short" budget.** It was evaluated with up to 38,912 tokens (claim 2).
12. **§2.1 / §4.6 pairs "8.8× faster than PoT" with 98.3% accuracy.** The speed-up belongs to the 78.0% operating point (claim 12).
13. **Ledger rank 1, "+20 to +40 pts".**
    - Labelled "strong for direction". The direction is well supported, but the size is extrapolated from 7–8B and GPT-4o-scale results, and the PermutationProbe tool arm is an exact-solver upper bound.
    - It should be presented as a hypothesis to test in S0.
14. **The "beats 20B" headline in general.** No source in this file shows a ≤2B model beating a 20B-class *reasoning* model under the same harness, budget and sampling, with an independent reproduction. Every case where a small model "beats 20B" is one of:
    - a vendor card;
    - a comparison against non-reasoning models (L1);
    - a comparison against a 21B MoE with 3.6B active parameters (VibeThinker vs gpt-oss-20b medium).

### FC.3 What the research missed

| Item | Importance | Why it matters |
|---|---|---|
| **L1's matched-budget comparison** (2503.04697 T1/T3). At ~0.5–1k tokens, L1-Max 1.5B scores AIME25 11.9–15.0 vs GPT-4o 10.0 and Llama-3.3-70B 3.8, and MATH 78.3–79.4 vs 78.4 and 74.9. The authors call it a 1.5B model that "competes with frontier models under identical short CoT lengths". | major | This is the only paper-level "small beats much larger at the same budget" maths result in the file's own sources. Three things limit it: the comparators are non-reasoning models; the AIME margin over GPT-4o is 0.57 problems; and the result reverses on AIME24, where Llama-3.3-70B scores 27.3 vs L1-Max 16.3 (T3). §(b) should cite it, with these limits. |
| **Trained small verifiers.** GenPRM-1.5B scores ProcessBench 57.3 at pass@1 and 63.4 at maj@8 (2504.00891, 2025-04-01); Qwen2.5-Math-PRM-7B scores 73.5 (2501.07301); ThinkPRM is data-efficient and uses 1% of PRM800K labels (2504.16828, 2025-04-23) [AR-abs]. | major | Overturns "small models are poor step verifiers". It suggests a 1.5B verifier used **offline**: filtering teacher and student traces, scoring RL steps, and gating AppMath generation, all at no runtime cost. |
| **The RL-ceiling dispute** (Yue et al. 2504.13837 vs ProRL 2505.24864). | major | Sets the RL budget tier and how many steps to run. The file states the ceiling as an expectation. ProRL's data and weights are CC-BY-NC, but its finding still bears on planning. |
| **Total vs active parameters.** gpt-oss-20b has 21B total and 3.6B active (5.8×); Qwen3-30B-A3B has 30.5B and 3.3B (9.2×); MiniCPM5-2B has 2.52B total [OD]. | major | Any "beats 20B" claim against these MoE models is a comparison with 3–4B of per-token compute. That is honest framing for the brief, and it also shows that a 21B MoE needs ~11–13 GB of weights at Q4, outside a laptop budget even though it is fast per token. |
| **TinyGSM** (2312.09241, 2023-12-14). A 1.3B generator plus a 1.3B verifier, trained on 12.3M GPT-3.5-generated Python solutions, reaches 81.5% on GSM8K vs its GPT-3.5 teacher's 77.4%. Verifier selection over multiple samples [AR-abs]. | major | The closest precedent for the AppMath design (programs as targets, a small verifier, synthetic data at scale) beating a much larger model on word problems. A sibling file covers it, but this file's plan should cite it. The GPT-3.5 data itself is not usable under OpenAI's terms; the *method* is. |
| **Nemotron-Math-v2 structure.** The licence is split per row; the teacher is gpt-oss-120b; a "low" reasoning-mode split has 1,718,159 samples; 88.2% of traces are ≤16K tokens [OD from 2512.15489 T2]. | major | S1 says "Nemotron-Math-v2 (CC-BY only)". In practice that keeps only the AoPS rows (~22% of traces). The low-mode split is a ready source of short traces for a ≤4k-token SFT budget. |
| **Small Model Learnability Gap / Mix Distillation** (2502.12143). Models ≤3B learn better from short or mixed CoT than from long CoT [AR-abs]. | minor | Supports the S1 "traces ≤4k tokens" rule; covered in `distillation.md`. |
| **Format constraints can hurt reasoning** (Let Me Speak Freely, 2408.02442), and **CRANE** (2502.09061) fixes this by reasoning first, then constraining [AR-abs]. | minor | The maths tool surface is "grammar-constrained". Use reason-then-constrain, or constrain only the tool-call span, not the whole output. |
| **GSM-IC** (2302.00093), irrelevant context in word problems. | minor | Earlier evidence for NoOp-style distractors and for instruction-based mitigation [U, not re-read]. |
| **Deterministic Horizon at α=0.95**: d* ≈ 2.4. | minor | Stronger product argument than d* ≈ 20: for product-level reliability, delegate at nearly any depth. |
| **Router operating points.** The 30-token point gives 78.0% (word problems 12%); the 512-token point gives 98.3%; inputs are formatted. | minor | The fast path's accuracy depends on parser coverage and on the model's budget for whatever it does not cover. |
| **o1-preview Symbolic 92.7 / NoOp 77.4; Qwen3-1.7B non-thinking AIME25 9.8.** | minor | Fills the "–" cells. |
| **rStar's own Qwen2.5-Math-1.5B-Instruct MATH score of 60.0**, vs Qwen's 75.8. | minor | A 15.8-point harness dispute on one model; belongs in §1.5. |
| **Spurious rewards depend on the model family** (fail on Llama3 and OLMo2). | minor | The random-reward control matters most if the base is from the Qwen family; the base-model choice interacts with RL evidence. |

### FC.4 Corrected key rows

Table C (product budgets), corrected:

| Model | Budget actually used | AIME | MATH / MATH-500 | Source | Label |
|---|---|---|---|---|---|
| L1-Max 1.5B | 858 tok (AIME25) / 541 tok (MATH) | AIME25 11.9 | 78.3 | 2503.04697 T1 (Qwen-1.5 block) | AR |
| L1-Max 1.5B | 1,059 tok / 631 tok | AIME25 15.0 | 79.4 | T1 (Llama block) | AR |
| L1-Max 1.5B | 401 tok / 299 tok | AIME25 5.0 | 70.8 | T1 | AR |
| GPT-4o | 867 tok / 591 tok | AIME25 10.0 (AIME24 6.7) | 78.4 | T1, T3 | AR |
| Llama-3.3-70B | 1,024 tok / 573 tok | AIME25 3.8 (AIME24 27.3) | 74.9 | T1, T3 | AR |
| Qwen2.5-1.5B-Instruct | 877 tok / 554 tok | AIME25 7.7 | 73.4 | T1 | AR |
| Qwen3-1.7B non-thinking | **up to 38,912 tok; lengths not reported** | AIME24 13.4, AIME25 9.8 | 73.0 | 2505.09388 T20 | AR (not a short budget) |
| gpt-oss-20b low | not reported (plot only) | AIME25 37.1 / 57.5 with tools | – | 2508.10925 T3 | AR (budget U) |

Reading: at matched ~0.5–1k-token budgets, a length-controlled 1.5B model matches or beats *non-reasoning* frontier and 70B models on AIME25 and MATH. Against a 20B-class *reasoning* model there is no matched-budget evidence either way.

### FC.5 Arithmetic re-run (`nice -n 19 python3 -I fc/scripts/fc_arith.py`, output verbatim)

```
== A. L1 (2503.04697 T1, AIME = AIME 2025): accuracy and tokens at matched budgets
 L1-Max 1.5B              AIME25  11.9 @ 858 tok | MATH  78.3 @ 541 tok
 GPT-4o                   AIME25  10.0 @ 867 tok | MATH  78.4 @ 591 tok
 Qwen2.5-1.5B-Instruct    AIME25   7.7 @ 877 tok | MATH  73.4 @ 554 tok
 L1-Max vs Llama-3.3-70B at ~1k tokens: AIME 15.0 vs 3.8 (+11.2); MATH 79.4 vs 74.9 (+4.5)
 AIME +1.9 over GPT-4o = 0.57 problems of 30
== B. GSM-Symbolic relative drops (2410.05229 T1), from the Symbolic score
 Gemma2-2b     P2  -88.8%   NoOp  -60.8%
 Phi-3.5-mini  P2  -45.4%   NoOp  -72.7%
 Gemma2-27b    P2  -28.2%   NoOp  -66.0%
 GPT-4o        P2   -7.3%   NoOp  -33.5%
== C. AIME noise: SE of a greedy run over 30 problems
 p=0.1: SE 5.5 pts, 95% CI +/-10.7
 p=0.3: SE 8.4 pts, 95% CI +/-16.4
 p=0.5: SE 9.1 pts, 95% CI +/-17.9
 p=0.7: SE 8.4 pts, 95% CI +/-16.4
 one problem = 3.33 pts; ToRL +16.7 = 5.0 problems
== D. Compounding
 e=0.01: n=10 90.4%  n=20 81.8%  n50=69.0
 e=0.02: n=10 81.7%  n=20 66.8%  n50=34.3
 e=0.05: n=10 59.9%  n=20 35.8%  n50=13.5
== E. CPU wall clock (prefill 45-90 tok/s, decode 12-18 tok/s), prompt 1500
 out     60:    20.0 s ..    38.3 s
 out    300:    33.3 s ..    58.3 s
 out   1000:    72.2 s ..   116.7 s
 out   4000:   238.9 s ..   366.7 s
 out  16000:   905.6 s ..  1366.7 s
 maj@1 x 1000 tok decode only: 0.9-1.4 min (lower bound; excludes PPM scoring)
 maj@8 x 1000 tok decode only: 7.4-11.1 min (lower bound; excludes PPM scoring)
 maj@64 x 1000 tok decode only: 59.3-88.9 min (lower bound; excludes PPM scoring)
== F. Deterministic Horizon extrapolations (2606.00376; fitted on 4 points)
 sqrt law d_model=1536: d*=12.3
 sqrt law d_model=2048: d*=14.2
 sqrt law d_model=2560: d*=15.9
 sqrt law d_model=4096: d*=20.1
 N^0.16 law anchored at 7B d*=19.5: 1.0B -> 14.3
 N^0.16 law anchored at 7B d*=19.5: 1.7B -> 15.5
 N^0.16 law anchored at 7B d*=19.5: 2.5B -> 16.5
== G. rStar-Math T5 (MATH, 1.5B policy + 7B PPM, 64 traj = 88.6) gain by baseline
 vs Qwen2.5-Math-1.5B base (rStar T5)                 51.2: +37.4
 vs 1.5B-Instruct as measured in rStar T5             60.0: +28.6
 vs 1.5B-Instruct CoT, Qwen report (2409.12122 T3)    75.8: +12.8
 vs 1.5B-Instruct + 72B ORM best-of-N (rStar T5)      83.4: +5.2
 AIME24: 46.7 vs Instruct 10.0 = +36.7 (= 11 problems)
 same model, two harnesses, MATH: 75.8 vs 60.0 -> 15.8 pt spread
== H. Tool deltas
 gpt-oss-20b low +20.4 high +7.0; ToRL +12.6 vs CoT, +7.2 vs TIR
 OMN-1.5B TIR-CoT pass@1 AIME24 -9.6 AIME25 -9.8; maj@64 +3.3 +3.3
 ZeroTIR 1.5B 7-bench avg: 2 calls -0.3, 4 calls +5.7, 20 calls +6.6
 OpenMath 14B merge vs TIR +2.3, vs CoT +6.2; calls ratio 0.31
 FinanceReasoning tokens R1 CoT / GPT-4o PoT = 13.7x
== I. Quantisation (2504.04823 T1, AIME-120)
 W4 AWQ -2.2, W4 GPTQ -1.9, W3 AWQ -18.9 (-81% relative), W3 GPTQ -7.7
== J. Nemotron-Math-v2 (card + 2512.15489 T2)
 problems SE share 75.5%; traces AoPS 1547K SE 5478K -> SE share 78.0%; <=16K share 88.2%
== K. Parameter counts
 MiniCPM5-2B total 2.52B; gpt-oss-20b total/active 21/3.6 = 5.8x; Qwen3-30B-A3B 30.5/3.3 = 9.2x
== L. 6PT GPU-hours check (1.7B)
 0.4B tok: 4.08e+18 FLOPs; implied 391 TFLOP/s per H100 (~40% of 989 dense BF16)
 3.0B tok: 3.06e+19 FLOPs; implied 395 TFLOP/s per H100 (~40% of 989 dense BF16)
```

Notes on the derivations:
- The §5.4 GPU-hour figures imply ~40% MFU on H100s. That is plausible for SFT but optimistic for RL rollouts, which spend most of their time in generation.
- Section F's two scaling laws agree within ~1 step at 1–2.5B, but neither was measured below 7B.
- The script lives at `work-math-reasoning/fc/scripts/fc_arith.py`.

### FC.6 Revised ranked technique ledger (replaces ledger (a) for planning)

| Rank | Technique | Revised expected gain | Evidence grade after fact-check | Change vs ledger (a) |
|---|---|---|---|---|
| 1 | **Engine-backed maths tools**: closed schemas, required assumption fields, "show math"; constrain only the tool-call span (reason, then constrain) | Computation errors ≈ 0 by construction. The task-accuracy gain over text arithmetic is plausible but **unmeasured at 1–2B**; the +20–40 is a hypothesis for S0 | Direction strong: PermutationProbe at 7–8B (exact-solver upper bound), the router on formatted inputs, FinanceReasoning at GPT-4o scale, compounding [OD]. Size U | Same rank; adds a reason-then-constrain note (2408.02442, 2502.09061) |
| 2 | **Deterministic fast path** | Near-exact on the formatted inputs the parser covers; millisecond latency | One paper (100 prompts × 3, formatted inputs); word problems still need the model | Scope narrowed |
| 3 | **Number-provenance guard** | Stops model-made figures reaching the user | Design logic; no paper | Unchanged |
| 4 | **AppMath SFT**: engine-verified *programs* as targets, short traces, on-policy rejection sampling | +10–30 in-domain (estimate) | Moderate to strong: TinyGSM (1.3B + 1.3B verifier beats its GPT-3.5 teacher on GSM8K), ToRL, Qwen2.5-Math TIR, Mix Distillation | Evidence upgraded |
| 5 | **RL with verifiable reward, tool in the loop**, random-reward control, call and length penalties | +5–15 in-domain beyond SFT; +3–10 AIME at ≤1k tokens (estimates) | Moderate: ToRL +12.6 average (the AIME part is 5 problems, greedy); ZeroTIR's 2-call run shows no gain; ceiling disputed (Yue vs ProRL); spurious rewards Qwen-specific | Ceiling marked as disputed; control made mandatory on Qwen bases |
| 6 | **Engine sanity checks and tie-out tests** (multi-root IRR, signs, units, cross-engine equality) | Catches a share of wrong-formula answers | Logic plus sibling verifier ladder | Unchanged |
| 7 | **Small trained verifier used offline** (GenPRM- or ThinkPRM-style, ~1.5B) to filter SFT traces and score RL steps; never at runtime | Better training data at no runtime cost (size U) | Moderate: GenPRM-1.5B 57.3/63.4 and Qwen2.5-Math-PRM-7B 73.5 on ProcessBench, both above GPT-4o | **New**; ledger (a) ruled verifiers out on wrong evidence |
| 8 | **Quantisation discipline**: Q4_K_M or better; reject Q3; **measure** KV cache type (f16 / q8_0 / q4_0) on AppMath; QAD if needed | Avoids −2 to −19 points from weights; KV loss ranges from −1.4 (KVQuant) to −46.6 (QuaRot) by method | Strong but method-specific (2504.04823; OpenMath T9 int4 −6/−10 at 14B) | "No 4-bit KV" → "measure" |
| 9 | **Length control** (L1/LCPO) to ≤1k tokens | MATH ~78–79 at 541–631 tokens; AIME25 ~12–15 | Moderate (single paper; Table 1 has inconsistent rows) | Token figures corrected |
| 10 | **Execution-equivalence voting**, k ≤ 3, only when compute is idle | +3–8 on ambiguous multi-step tasks (estimate) | Moderate | Unchanged |
| 11 | **CoT + TIR checkpoint merge** | +2.3 over TIR at 0.31× the tool calls (14B, maj@16) | Weak to moderate (one 14B result) | Unchanged |
| 12 | **Perturbation curriculum** (P1/P2/NoOp, convention flips) | Unknown; 0 to +10 is a guess | **Untested** (GSM-Symbolic trained only on P1). NoOp fragility affects 27B models too, so a curriculum is worth an ablation | Evidence relabelled from "weak negative" to "untested" |
| 13 | **PRM + MCTS at runtime** | +5 to +37 on MATH depending on baseline | rStar T5; on CPU, ≥59–89 min at k=64 for decoding alone | Range corrected; background only |
| 14 | **Long thinking** (16–82k tokens) | +30–60 AIME (vendor) | Vendor reports; 15–75 min per answer on CPU | Not for the product |
| 15 | **Symbolic algebra (CAS)** | ~0 for app maths | No permissive pure-Rust CAS | Skip in v1 |

### FC.7 Suggested wording for "can a 1–2B model beat 20B-class models?"

- **Competition maths at matched short budgets.** One paper (L1, 2503.04697) shows a 1.5B model matching GPT-4o and beating Llama-3.3-70B on AIME25 and MATH at ~0.5–1k tokens. Those comparators are *non-reasoning* models; the margin over GPT-4o is under one AIME problem; and the result reverses on AIME24 against Llama-3.3-70B. Against 20B-class *reasoning* models at matched budgets there is no evidence either way: gpt-oss-20b's low-effort length is unreported.
- **Long thinking.** Only vendor claims put a ≤2.5B model level with a 20B-class reasoner: VibeThinker-1.5B "on par with gpt-oss-20b medium"; MiniCPM5-2B (2.5B) at AIME25 86.5. Both comparators are MoE models with 3.3–3.6B active parameters, and none is independently reproduced. At 15–75 CPU-minutes per answer this does not matter for the product.
- **App maths with the engines.** Plausible but unmeasured. Say it publicly only after a trained 1–2B model plus engines matches a 20B model *with the same tools* on held-out AppMath P2/NoOp templates, under a published harness, with confidence intervals.

### FC.8 Sources checked in this pass

| Source | Date | What was checked |
|---|---|---|
| arXiv 2503.04697 v2, L1/LCPO (T1, T3, §setup) | 2025-03 | AIME 2025 eval set; matched-budget rows; AIME24 vs AIME25 |
| arXiv 2505.09388, Qwen3 technical report (T19, T20, eval settings) | 2025-05 | 1.7B thinking and non-thinking rows; 32,768/38,912-token budgets |
| arXiv 2508.10925, gpt-oss model card (T3, Fig. 3) | 2025-08 | 20B with and without tools; active parameters |
| arXiv 2504.16891 v1, OpenMathReasoning / AIMO-2 (T7–T10) | 2025-04 | 1.5B CoT vs TIR, unfinished rate, int4, merge |
| arXiv 2511.06221, VibeThinker-1.5B (abstract) | 2025-11-09 | vendor AIME/HMMT claims; "≈ gpt-oss-20b medium" |
| arXiv 2606.16140, VibeThinker-3B (abstract) | 2026-06-15 | AIME26 94.3 (97.1 with test-time scaling), vendor |
| HF cards: openbmb MiniCPM5-2B; Qwen3-30B-A3B-Thinking-2507 | read 2026-12-15 | parameter count; AIME25/AIME26/HMMT; settings |
| arXiv 2410.05229, GSM-Symbolic (T1, App. A.4) | 2024-10 | perturbation table; P1 fine-tuning |
| arXiv 2412.06559, ProcessBench (T3) | 2024-12 | critic and PRM F1 |
| arXiv 2501.07301, lessons on PRMs | 2025-01 | Qwen2.5-Math-PRM-7B 73.5; "below 50%" quote |
| arXiv 2504.00891, GenPRM | 2025-04-01 | GenPRM-1.5B 57.3 / 63.4 on ProcessBench |
| arXiv 2504.16828, ThinkPRM (abstract) | 2025-04-23 | data-efficient generative PRM |
| arXiv 2504.04823, quantisation and reasoning (T1) | 2025-04 | W4/W3/KV results and causes |
| arXiv 2606.00376 v2, Deterministic Horizon | 2026-08-08 | depth results, fit, α=0.95, COI, scope |
| arXiv 2609.35833 v1, neurosymbolic edge routing | 2026-09-24 | accuracies, budgets, operating points, speed |
| arXiv 2506.05828 v2, FinanceReasoning (T3) | 2025-06 | PoT vs CoT; function library; token counts |
| arXiv 2503.23383, ToRL (T3); arXiv 2409.12122, Qwen2.5-Math (T3) | 2025-03; 2024-09 | 1.5B tool gains |
| arXiv 2505.07773, ZeroTIR (T2) | 2025-05 | 7-benchmark average; call counts; 7B row |
| arXiv 2509.02479, SimpleTIR (T1) | 2025-09 | base-model prompt collapse |
| arXiv 2501.04519, rStar-Math (T5) | 2025-01 | baselines and trajectories |
| arXiv 2508.20722, rStar2-Agent | 2025-08 | step-510 peak; five fixes; hypothesis |
| arXiv 2504.13837, Yue et al. (abstract); arXiv 2505.24864, ProRL (abstract) | 2025-04-18; 2025-05-30 | RL-ceiling dispute |
| arXiv 2506.10947 v2, Spurious Rewards (abstract) | 2025-06-12 | random-reward gains; model dependence |
| arXiv 2504.11536 v2, ReTool (abstract) | 2025-04-15 | 67% at 400 steps vs 40% text RL at 1,080 (matches the file) |
| arXiv 2502.05252, GSM-∞ (T1); arXiv 2502.06453, MATH-Perturb | 2025-02 | operation thresholds; perturbation numbers |
| arXiv 2507.06607, Phi-4-mini-flash-reasoning (T4) | 2025-07 | avg@64 re-measurement |
| arXiv 2611.18494 ARCHER; 2606.06920 Fine-Tuning Trap; 2606.16152 Quality-Utility Paradox; 2606.02132 EAPO; 2612.18312 Adaptive-TIR; 2607.02869 reward granularity; 2610.15259 RECAP; 2605.18500 IH-GRPO (abstracts / HF paper metadata) | 2026 | existence; headline numbers |
| arXiv 2312.09241, TinyGSM (abstract) | 2023-12-14 | 1.3B + 1.3B verifier, 81.5 vs 77.4 |
| arXiv 2502.12143; 2408.02442; 2502.09061 (abstracts) | 2025-02; 2024-08; 2025-02 | short-CoT learnability; format constraints; CRANE |
| HF dataset card nvidia/Nemotron-Math-v2 (modified 2026-12-08); arXiv 2512.15489 (T2) | 2025-12 / 2026-12 | licence per row; teacher; trace counts by length |
| crates.io API: evalexpr versions and licences | read 2026-12-15 | MIT → AGPL change at 12.0.0 |
| Repository, read-only: `crates/emp-sheets/src/{value.rs,functions/finance.rs,functions/stats.rs}`, `crates/emp-finance/src/{portfolio/perf.rs,money.rs}`, `Cargo.toml` | 2026-12-15 | engine inventory and constants |


---

## Gap-fill (2026-12-15): the six omissions from the fact-check

This section answers FC.3's six major omissions from primary sources. It adds to the file and rewrites nothing above
it. Where it disagrees with §0–§9, ledger (a), (b) or FC.6/FC.7, **this section wins for planning**, and each
subsection says exactly what changes.

### GF.0 Method, labels and limits

- **Labels**:
  - **AR**: the authors report it; I read it in the paper's full HTML this session.
  - **AR-abs**: the authors report it; I read only the abstract or the arXiv API record.
  - **IND**: another group reproduced or re-measured it.
  - **OD**: our own derivation (the arithmetic is in GF.8).
  - **V**: checked this session on a primary API (Hugging Face model and dataset API: licence tags, safetensors
    parameter totals, dates).
  - **U**: unverified.
- **Blocked this session**:
  - The web-search budget was used up, so the literature sweep used arXiv API keyword queries and the HF papers API.
    A small-beats-large result that neither surfaces may exist and was missed.
  - openai.com does not resolve from this container.
  - The proxy refused `datasets-server.huggingface.co` and the HF file CDN (403). So **no row of Nemotron-Math-v2 was
    sampled**; its statistics come from the paper and the dataset card only.
- **Arithmetic**: `work-math-reasoning/gf/scripts/gf_arith.py`, run with `nice -n 19 python3 -I`. GF.8 has the output
  verbatim.

#### Verdict per gap

| # | Omission | What the primary sources show | Changes conclusions? |
|---|---|---|---|
| 1 | L1 matched-budget comparison | It is real and it is the only one found. The comparators are **non-reasoning** models (GPT-4o, Llama-3.3-70B-Instruct). Results are mixed by benchmark. The comparison with the large models has not been reproduced. | **Yes, wording of (b)**: there is a matched-budget "1.5B beats 70B/GPT-4o" result, but not against a 20B-class reasoner |
| 2 | Trained small PRMs | Trained 1.5B verifiers work on competition-style steps. GenPRM-1.5B is **weak on GSM8K-level steps** (52.8 F1, under Skywork-PRM-1.5B's 59.0). Untrained 1.5B judges fail. | **Yes, §3.4 and ledger rank 7**: offline verifier kept but specified per data type; still no runtime verifier |
| 3 | RL ceiling dispute | The dispute is mostly about pass@k at large k. ProRL itself reports flat or falling maths pass@128. A 2026 paired-inference study certifies only small crossovers, and only at 32k tokens. | **Yes, RL plan (S2, §5.4)**: SFT first; a simple single-stage RL run; a short cap; step budget made explicit |
| 4 | Total vs active parameters | Every MoE "20B-class" comparator activates **3.0–3.8B** per token, which is 1.2–1.5× the compute per token of a 2.52B dense model | **Yes, framing of (b)** |
| 5 | TinyGSM | It beats its GPT-3.5 teacher only with **48 samples plus a verifier**, against the teacher's single sample. A single sample from the student is 9.2 points **below** the teacher. SVAMP falls 5.9. The data comes from GPT-3.5, so it is excluded. | **Yes, evidence for ledger rank 4 qualified**; the method kept, the data dropped |
| 6 | Nemotron-Math-v2 structure | The licence is per row. The teacher is gpt-oss-120b. The low split has 1.72M rows. 88.2% of traces are ≤16K tokens. Training on CC-BY rows only (AoPS) costs only **0.1–0.7 points** in low-effort TIR mode (30B-A3B student). | **Partly**: S1 stays CC-BY only but gets a concrete filter; the teacher entry in §5.1 is corrected |

---

### GF.1 L1's matched-budget comparison (Aggarwal and Welleck, 2503.04697, v1 2025-03-06)

**Setup (AR)**:
- L1 is DeepScaleR-1.5B-Preview trained with LCPO (GRPO with a target-length term in the reward) for 700 steps at a
  4K context.
- Evaluation targets budgets of 512, 1,024, 2,048 and 3,600 tokens, at temperature 0.6 with 16 samples per problem.
- In Table 1, the "matched budget" comparison sets L1's target to the number of tokens the comparator used.

**Table 1, short-CoT accuracy (tokens / accuracy). The rows this gap concerns (AR):**

| Comparator block | Model | AIME25 | MATH | AMC | OlympiadBench | Average |
|---|---|---|---|---|---|---|
| Llama | Llama-3.3-70B-Instruct | 1024 / 3.8 | 573 / 74.9 | 838 / 48.6 | 859 / 37.3 | 824 / 41.2 |
| Llama | L1-Max | 1059 / 15.0 | 631 / 79.4 | 921 / 59.2 | 853 / 40.5 | 866 / 48.5 |
| GPT-4o | GPT-4o | 867 / 10.0 | 591 / 78.4 | 990 / 51.8 | 911 / **42.4** | 840 / 45.6 |
| GPT-4o | L1-Max | 858 / 11.9 | 631 / 79.4 | 921 / 59.2 | 853 / 40.5 | 816 / 47.8 |

**Table 3, AIME24 vs AIME25 (AR)**:
- With L1 at a 1,024-token budget: L1-Max scores AIME24 16.3. GPT-4o scores 6.7 and Llama-3.3-70B scores **27.3**.
- At L1's full budget, L1-Max scores AIME24 27.3, a tie with Llama.

**What the numbers do and do not show (OD; GF.8):**
- **Margins over GPT-4o**:
  - AIME25 +1.9, which is **0.57 of one problem** out of 30.
  - MATH +1.0, AMC +7.4, average +2.2.
  - OlympiadBench **−1.9**. So the authors' claim that L1 "consistently outperforms or matches all models across all
    datasets" fails for that cell.
- **Margins over Llama-3.3-70B**: AIME25 +11.2, MATH +4.5, AMC +10.6, OlympiadBench +3.2, average +7.3.
- **On AIME24 the result flips**: 16.3 vs 27.3 is −11.0, i.e. 3.3 problems behind Llama at 1K. Llama's AIME25 score of
  3.8 against its AIME24 score of 27.3 (a drop of 23.5 points) suggests that AIME24 contamination or variance in
  Llama drives part of the AIME25 margin. This is our reading, not the authors' [U].
- **Budgets are only roughly matched.** L1-Max used 0.93–1.10× the comparator's tokens per benchmark, including
  10% more than Llama on MATH and AMC.
- **The two blocks share one run.** L1-Max's MATH, AMC and OlympiadBench cells are identical in the Llama and GPT-4o
  blocks, so one L1 run is compared with two baselines. Llama's AIME25 length equals the 1,024 cap exactly, which
  suggests it was truncated.
- **Budget overruns**: L1-Exact misses its hard budget 9% of the time on average; soft overruns are ≤3% (AR).
- **The comparators are not reasoning models.** GPT-4o and Llama-3.3-70B-Instruct answer in plain chain of thought.
  No 20B-class reasoning model (gpt-oss-20b at low effort, Qwen3-30B-A3B in non-thinking mode, Magistral Small) is
  in the comparison.

**Independent evidence:**
- **The checkpoint reproduces on AIME24 at full budget.** Elastic Reasoning (2505.05315, 2025-05-08) re-measured
  L1-Max at **27.1%** on AIME2024 [IND]. L1's own figure is 27.3, a gap of 0.2. The same paper puts its E1-Math-1.5B at
  35.0, L1-Exact at 24.2 and the original model at 41.0. So at full budget, L1 loses accuracy compared with its own
  base.
- **Disputed: whether L1's objective is needed.** DLER (2510.15110, 2025-10) reports that a plain truncation
  penalty, done carefully, is "competitive with or superior to" L1-Max and Laser on the accuracy/length frontier
  [IND, AR for DLER's own runs].
- **Not reproduced: the GPT-4o and Llama comparison.** No paper found re-runs it at matched budgets.

**What changes:**
- **(b) and FC.7.**
  - L1 is the **only matched-budget "small beats large" result found** in this pass.
  - Its comparators are non-reasoning models.
  - On AIME25 it wins by less than one problem against GPT-4o. It loses OlympiadBench to GPT-4o and loses AIME24 to
    Llama at 1K.
  - It does not show that a 1.5B model beats a 20B-class reasoning model at a matched budget. That comparison does
    not exist, because gpt-oss-20b's token use at low effort is unreported (open question §8 #6 stays open).
- **Ledger rank 9 (length control).**
  - The evidence becomes: "one paper; the checkpoint was independently re-measured on AIME24; the comparison with
    large models has not been reproduced; a simpler truncation penalty matches it (DLER)".
  - **S2 change**: use truncation (zero reward beyond the cap) as the default length control. Run L1's target-length
    reward as an ablation, not the default. JustRL (GF.3) also found that an added overlong penalty *lowered* its
    plateau.
- **Unchanged**: L1-Max's MATH score of ~78–79 at ~540–630 tokens is still the best public anchor for "1.5B at a
  product-like budget" (Table C, FC.4).

---

### GF.2 Trained small process reward models (PRMs)

**ProcessBench F1** (2412.06559's metric: the harmonic mean of accuracy on erroneous samples, where the model must
find the first wrong step, and accuracy on correct samples). Figures from GenPRM Table 1 (2504.00891, 2025-04-01) [AR]:

| Verifier | Size | GSM8K | MATH | OlympiadBench | Omni-MATH | Average |
|---|---|---|---|---|---|---|
| Skywork-PRM-1.5B | 1.5B | 59.0 | 48.0 | 19.3 | 19.2 | 36.4 |
| **GenPRM-1.5B**, pass@1 | 1.5B | **52.8** | 66.6 | 55.1 | 54.5 | **57.3** |
| GenPRM-1.5B, maj@8 | 1.5B | 51.3 | 74.4 | 65.3 | 62.5 | **63.4** |
| Qwen2.5-Math-7B-PRM800K | 7B | – | – | – | – | 56.5 |
| **Qwen2.5-Math-PRM-7B** (2501.07301) | 7B | 82.4 | 77.6 | 67.5 | 66.3 | **73.5** |
| GenPRM-7B, pass@1 / maj@8 | 7B | – | – | – | – | 75.2 / 80.5 |
| GenPRM-32B, pass@1 / maj@8 | 32B | – | – | – | – | 77.6 / 82.6 |
| Qwen2.5-Math-PRM-72B | 72B | – | – | – | – | 78.3 |
| GPT-4o-0806, as a critic | – | 79.2 | 63.6 | 51.4 | 53.5 | 61.9 |
| o1-mini, as a critic | – | 93.2 | 88.9 | 87.2 | 82.4 | 87.9 |

**Notes on GenPRM:**
- **Typo in Table 7.** The maj@8 GSM8K cell for GenPRM-1.5B is 81.0 there. Only 51.3 reproduces the stated average of
  63.4 (63.375 vs 70.8; GF.8), so 51.3 is the right value.
- **Training (AR)**:
  - Base: R1-Distill-Qwen at 1.5B, 7B and 32B.
  - 23K training examples derived from MATH.
  - Rationales from QwQ-32B, with **code verification executed in Python**.
  - Licence: MIT [V].
- **Cost (AR, Table 9)**: 345–503 generated tokens per step and 2,771–4,877 per response. The limitations section
  names "additional computation during inference".

**ThinkPRM (2504.16828, 2025-04-23) [AR]**:
- **Training**: it fine-tunes R1-Distill-Qwen-1.5B, 7B and 14B on only **1K synthetic verification chains** from
  QwQ-32B-Preview. These were filtered against about 8K PRM800K step labels, about 1% of PRM800K. Training the 1.5B
  takes four A6000 GPUs.
- **Its metric is not ProcessBench F1.** ThinkPRM reports a *binary* F1 ("is there a mistake anywhere?") on the
  OlympiadBench and Omni-MATH subsets. Random baselines score 39.1 and 32.7 on that metric, so these numbers are not
  comparable with the table above.
- **Table 3 results**:

  | Model | OlympiadBench | Omni-MATH |
  |---|---|---|
  | ThinkPRM-1.5B | 76.3 | 75.7 |
  | ThinkPRM-14B | 87.3 | 85.7 |
  | R1-Distill-Qwen-1.5B as an *untrained* LLM-judge | **5.0** | **5.4** |

  The untrained judge produced invalid outputs 51–55% of the time.
- **Ablations**:
  - Training on short, compressed chains drops the 1.5B to 64.8 / 66.7.
  - Math-Shepherd-style automatic labels work as well as PRM800K labels (75.8 / 76.5).
- **Cost and scaling**:
  - Verification chains run up to 8,192 tokens.
  - At matched compute, ThinkPRM is level with self-consistency at low budgets and ahead at high budgets.
  - It also verifies the long thinking chains of Qwen3-1.7B.
- **Licence**: Apache-2.0 [V].

**Licences [V]:**

| Verifier | Licence | Effect on use |
|---|---|---|
| GenPRM | MIT | Free to use |
| ThinkPRM | Apache-2.0 | Free to use |
| Qwen2.5-Math-PRM-7B | `other`, the Qwen licence | The repo's licence text (read earlier this session) requires a "Built with Qwen"/"Improved using Qwen" notice when its outputs help train a distributed model, and a separate licence above 100M monthly active users. Using it to filter data means taking on that notice. |
| Skywork-PRM-1.5B | `other` | Not checked further |

**What this means for the app (OD):**
- **Runtime verification stays off.** A generative verifier needs 2,771–4,877 tokens per response, which is
  **2.6–6.8 minutes** on the laptop CPU at 12–18 tok/s. §3.5 ("do not ship a learned verifier at 1–2B") stands for
  runtime.
- **Offline, verification is cheap, and the choice of verifier depends on the data:**

  | Data | Verifier | Why |
  |---|---|---|
  | AppMath (GSM8K-like word problems on money, dates and units) | The **Rust engines** first: execution-checked outcomes | The engines already check every outcome |
  | AppMath, catching right answers from wrong reasoning | A **7B** verifier: Qwen2.5-Math-PRM-7B (82.4 on the GSM8K subset; the Qwen notice applies) or GenPRM-7B (MIT; its GSM8K-subset number was not transcribed [U]) | **Not GenPRM-1.5B**, which is 29.6 points behind Qwen2.5-Math-PRM-7B on the GSM8K subset |
  | General competition-style traces (Nemotron-Math AoPS, OpenMathReasoning) | ThinkPRM-1.5B or GenPRM-7B | Both are strong on these subsets |

- **Offline cost for 500K traces (OD; GPU throughputs are assumptions [U])**:
  - Generative verification: **77–339 GPU-h, about $154–$1,016**. At the top of that range it is a large share of
    T1.
  - A discriminative PRM (one forward pass per trace, ~1.5K tokens): **4–10 GPU-h, about $8–$31**.
  - So: **discriminative first, generative only on the borderline slice.**
- **Using a PRM as an RL reward is unproven here.**
  - For: 2512.07783 (controlled study, AR) finds process rewards reduce reward hacking.
  - Against: JustRL (GF.3) found that adding machinery to a simple recipe lowered its plateau.
  - Keep PRM rewards as an S2 ablation, not the default.
- **A cheap option to test**: train our own ThinkPRM-style verifier on AppMath.
  - The engines give outcome labels.
  - Step labels come from Math-Shepherd-style rollouts, which ThinkPRM shows are as good as human labels.
  - ThinkPRM needed only 1K chains.

**What changes:**
- **§3.4.** "Small models are poor verifiers" becomes "**untrained** small models are poor judges (F1 ~5 with half
  of outputs invalid); **trained** 1.5B verifiers are usable on competition-style steps and weak on GSM8K-level
  steps".
- **Ledger rank 7 → rank 8, specified per data type.** The details are in GF.7. It moves below quantisation
  discipline because, for AppMath, the engines already check outcomes and a PRM adds a second-order gain.

---

### GF.3 The RL ceiling dispute and what it means for the RL budget

| Paper (date) | Claim | Setting | Label |
|---|---|---|---|
| Yue et al., 2504.13837 (2025-04-18) | RLVR does not expand the reasoning boundary: at large k, base models overtake their RLVR versions. Distillation does expand it. | Qwen2.5-7B/14B/32B, Llama-3.1-8B, Magistral-Medium. The gap in sampling efficiency stays >40 points across algorithms (GRPO 43.9, RLOO 42.6). Going from 8 to 32 rollouts helps only slightly. A KL penalty lowers pass@128. | AR |
| ProRL, 2505.24864 (2025-05-30) | Long, stable RL **can** expand the boundary | R1-Distill-Qwen-1.5B, 136K problems, 2K+ steps, KL + reference resets, 8K→16K context, **~16K H100-h**. Maths average 44.45 → 60.14 (R1-Distill-7B: 63.19). **But the authors report maths pass@128 often flat or falling** (their "diminish" category). Expansion is clearest on code, logic puzzles and OOD tasks. Gains are larger where the base model's pass@128 is low. | AR |
| CoT-pass@k, 2506.14245 (2025-06) | pass@k misreads RLVR: counting only correct chains, RLVR improves at all k | Re-scored with a CoT checker | AR |
| Invisible Leash, 2507.14843 (2025-07) | RLVR acts as a conservative reweighting within base support | Theory plus experiments | AR-abs |
| BroRL, 2510.01180 (2025-10) | ProRL saturates at ~3K steps. Hundreds of rollouts per prompt revive the gains. | 1.5B | AR |
| ScaleRL, 2510.13786 (2025-10) | RL compute follows sigmoidal curves; asymptotes depend on the recipe | 400K GPU-h of sweeps | AR-abs |
| 2512.07783 (2025-12, CMU, controlled) | RL raises pass@128 only with pretraining headroom and data at the edge of competence. At fixed compute, mid-training beats RL alone. Process rewards reduce hacking. | Controlled pretraining experiments | AR |
| **JustRL, 2512.16649 (2025-12-18)** | A **single-stage GRPO, no KL**, clip-higher [0.8, 1.28], lr 1e-6, batch 256, n = 8, 16K cap, DAPO-Math-17k improves **monotonically for 4,000+ steps** with no plateau | JustRL-DeepSeek-1.5B 54.87 (9-benchmark average) vs ProRL-V2 53.08, at **half the tokens** (BroRL used 4.9× JustRL's). JustRL-Nemotron-1.5B 64.32 (AIME24 69.69, AIME25 62.92). 32 A800s × ~15 days. **An added overlong penalty plateaued AIME24 at 50%; adding a "robust" verifier as well plateaued at 45%, against 55% for the plain recipe.** | AR |
| 2606.15455 (2026-06) | Diversity collapse is "overtraining". Restricting late updates to problems with zero successes lifts pass@256 above the base. | – | AR |
| **2609.22547 (2026-09), paired inference** | Among 9 public RLVR checkpoints at 3K–16K token limits, **only one narrowly meets the crossover criterion, and none survives multiplicity correction**. Truncation alone can create or hide crossovers (DeepScaleR: none at 8K, supported only at 32K). At 32K on 1,060 new problems, DeepScaleR-1.5B and ProRL-1.5B show **small certified crossovers** (κ ∈ [11, 61] and [12, 63]); AceReason-Nemotron-7B and Skywork-OR1-7B **do not**. | Formal confidence intervals for the first k at which the base wins | AR |
| 2609.13997 (2026-09) | A teacher-guided backward curriculum on 128 problems the model cannot solve matches GRPO on 2,000 problems (~16× data efficiency) and expands pass@k | – | AR-abs |
| 2610.39295 (2026-10) | "No free lunch": under an exponential-tilt model, every pass@1 gain costs some pass@k | Theory | AR-abs |
| 2611.11260 (2026-11), "Primitives and Paths" | RL fails when complete solutions are never sampled. Modest composition SFT that creates nonzero support enables large RL gains. | – | AR-abs |

**Reading for the app (OD):**
1. **The dispute is about large-k coverage. The product uses pass@1 at ≤1–2K tokens.** At ≤8K tokens no public
   checkpoint shows a certified crossover (2609.22547). Sharpening the existing distribution, which is the thing
   critics say RL "only" does, is what the product needs. The ceiling matters for **"beat 20B"** claims: RL alone is
   unlikely to give a 1.5B model skills its SFT base never shows. It does not matter for in-domain AppMath.
2. **Do SFT before RL, and train RL at the edge of competence.**
   - 2611.11260 and 2512.07783 both say RL works where the policy already sometimes succeeds.
   - So the RL pool is filtered to problems with a pass rate in (0, 1) under the SFT model (DAPO dynamic sampling).
   - Zero-success items go to a teacher-guided curriculum (2609.13997), or to late updates restricted to zero-success
     problems (2606.15455).
3. **Prefer the simplest recipe that works.** Start from JustRL's single-stage setup and change one thing: a
   1–2K-token cap.
   - JustRL is simpler than ProRL and beat it at half the tokens.
   - JustRL's own ablations show that added penalties hurt.
   - Do not combine KL + resets + penalties until an ablation shows a need.
4. **Do not build on ProRL's released 1.5B checkpoint.** `nvidia/Nemotron-Research-Reasoning-Qwen-1.5B` is
   **CC-BY-NC-4.0** [V], so neither the product nor teacher outputs can come from it. JustRL's checkpoints
   (`hbx/JustRL-DeepSeek-1.5B`, `hbx/JustRL-Nemotron-1.5B`) are Apache-2.0 [V]. Their bases are DeepSeek-R1-Distill-Qwen-1.5B
   (MIT [V]) and OpenMath-Nemotron-1.5B (CC-BY-4.0 [V], itself built on Qwen2.5-Math-1.5B, Apache-2.0 [V]).
5. **Steps and budget (OD; GF.8).**

   | Run | Compute | Cost |
   |---|---|---|
   | ProRL | ~16K H100-h | ≈ $32–48K |
   | JustRL | 32 × 15 days = 11,520 A800-h | ≈ $23–35K (assumes A800 rental falls in the same $2–3/h band) |

   Both are long-context competition-maths runs, between tiers T2 and T3.

   **A JustRL-shaped run with a 1K cap instead of 16K.** Scaling by the cap gives at most ~720 GPU-h for 4,000
   steps, i.e. ≤0.18 GPU-h per step. This is a crude upper bound: it scales by the maximum length rather than the
   mean, and ignores fixed per-step overhead.
   - T1 ($800–1,600) therefore buys **one** main run of roughly **1,500–4,400 steps**, *or* the 3–5 ablations the
     plan lists at ~300–900 steps each, **not both**.
   - **§5.4 change**: run the ablations as short runs (~200–500 steps) in T0/T1. Budget the main RL run as the first
     T2 line item.
   - Report pass@1 and pass@k on held-out AppMath with 2609.22547's paired protocol before claiming any new
     capability.

---

### GF.4 Total vs active parameters: what "20B-class" means

Parameter counts below are safetensors totals from the HF API this session [V], unless marked otherwise. Active
counts come from the model cards. Q4 sizes come from sibling `benchmarks-honesty.md` §2.

| Model | Total | Active per token | Active / total | sqrt(total × active), the folk heuristic | Active vs a 2.52B dense model | Q4 size on disk |
|---|---|---|---|---|---|---|
| gpt-oss-20b | 20.91B (card: 21B) | 3.6B | 0.172 | 8.7B | 1.43× | 12.7 GB |
| Qwen3-30B-A3B(-Thinking-2507) | 30.53B ("30.5B total, 3.3B activated") | 3.3B | 0.108 | 10.0B (the Qwen3 report says ≈14B dense) | 1.31× | 18.5 GB |
| Qwen3.5-35B-A3B | 35.95B | 3.0B (8 routed + 1 shared experts) | 0.083 | 10.4B | 1.19× | – |
| Gemma 4 26B-A4B | 25.2B (sibling, [V] there) | 3.8B | 0.151 | 9.8B | 1.51× | – |
| Qwen3.6-35B-A3B (Table B) | – | ~3B by name [U] | – | – | – | – |
| Dense 20B-class: Magistral Small 24B, Mistral Small 3.2 24B, Qwen3.5-27B (27.78B [V]), Gemma 4 31B | 24–31B | all of it | 1 | – | ~9.5–12.3× | – |
| **MiniCPM5-2B** | **2.52B** [V] (the file's tables say "2B") | 2.52B | 1 | – | 1× | – |
| Qwen3.5-2B | 2.27B including the vision encoder [V] | – | – | – | – | – |

**Reading (OD, plus sibling evidence):**
- **Five of the nine distinct 20B-class models in Tables A and B are MoE models with 3.0–3.8B active.**
  - In compute per token they are within **1.2–1.5×** of a 2.5B dense model.
  - In stored weights they are **8–14×** larger, which matters for what they *know*.
  - Mixture of Parrots (2410.19034, per `architecture-capacity.md`) finds that extra experts mostly add
    memorisation, while reasoning tracks active size.
  - Physics of LMs 3.3 (2404.05405) puts knowledge at ~2 bits per parameter.
- **The fair targets are the dense ones.** The 20B-class models that are ~9.5–12.3× a 2.52B model per token are
  Magistral Small 24B, Mistral Small 3.2, Qwen3.5-27B and Gemma 4 31B.
- **For the product the relevant axis is memory.**
  - gpt-oss-20b needs 12.7 GB at Q4 and does not fit the 6 GB VRAM tier.
  - A 2.5B model at Q4 does fit.
  - "Beats a 20B model" is therefore an honest product claim only as **"in the memory a 2B model needs"**. As a
    claim about raw compute per token it is much weaker.

**What changes:**
- **(b) and FC.7**: name active parameters every time a MoE model is a comparator. Separate MoE and dense targets in
  any claim.
- **Tables A and B**: MiniCPM5-2B is 2.52B, not 2B. Qwen3.5-2B's 2.27B includes a vision encoder.

---

### GF.5 TinyGSM (Liu et al., 2312.09241, 2023-12-14; Microsoft Research / CMU)

**Data (AR)**: 12.3M grade-school problems, 1.8B tokens, written by **GPT-3.5-turbo** with Python-function solutions.

| System (GSM8K test) | Accuracy | Samples per answer | Label |
|---|---|---|---|
| Phi-1.5 1.3B before TinyGSM (as listed) | 44.6 | 1 | AR |
| 1.3B fine-tuned on TinyGSM | **68.2** | 1 | AR |
| 125M / 350M / Phi-2 2.7B fine-tuned | 63.1 / 65.9 / 74.3 | 1 | AR |
| **1.3B generator + 1.3B verifier (verify48@1)** | **81.5** | **48 + verifier** | AR |
| 125M + 125M / 350M + 350M | 68.9 / 71.3 | 48 + verifier | AR |
| 125M generator + 1.3B verifier / 1.3B generator + 125M verifier | 76.1 / 71.7 | 48 + verifier | AR |
| GPT-3.5-turbo-0613, the teacher (authors' run, code prompt) | **77.4** | **1** | AR |
| GPT-4 | 97.0 | 1 | AR |
| 1.3B + 1.3B on **SVAMP** | **75.6** | 48 + verifier | AR |
| 350M generator + 1.3B verifier on SVAMP | 79.0 | 48 + verifier | AR |

**Details (AR):**
- **The verifier is trained on the student's own samples.** It sees 48 generations for each of GSM8K's 7.4K
  training questions, labelled by the outcome.
- **Diverse training data for the verifier helps.** Mixing checkpoints (1K, 6K and 12K steps) and temperatures
  (0.5 and 0.7) raises the score from 78.9 to 81.5.
- **Verifiers transfer across generators.** The 1.3B generator with the 350M verifier scores 78.1.
- **The 1.3B model's pass@32 is 94%.**
- **Contamination check**: 22 test questions have 13-gram matches, and 0.35% of the data (~43K) has 8-gram matches.

**What the "beats its teacher" claim needs (OD; GF.8):**
- It is **not compute-matched**: 48 generations plus a verifier against one teacher sample, a 48× difference in
  test-time generations.
- **Like for like, with one sample each, the student is 9.2 points below its teacher** (68.2 vs 77.4).
- It holds on **one benchmark**. On SVAMP the same system falls 5.9 points, to 75.6. No GPT-3.5 SVAMP figure was
  transcribed to compare against.
- **It costs too much on the product CPU.** 48 samples × ~150 tokens take **6.7–10 minutes** to decode at
  12–18 tok/s, plus 2.2–4.4 minutes of verifier prefill.
- **Execution-equivalence voting with k = 3–4 programs costs 25–50 s of decoding.** That fits ledger rank 10 ("only
  when compute is idle").

**Licence**:
- The HF dataset `TinyGSM/TinyGSM` is tagged MIT (11.8M rows, 8.2 GB; noted earlier this session).
- But it is GPT-3.5 output. OpenAI's service terms restrict using output to develop competing models. I could not
  check that text this session, because openai.com is unreachable [U]; the snippet is in sibling `training.md`.
- Under this task's rule (teacher outputs only from models whose terms allow training other models), **exclude the
  TinyGSM data**.
- **Keep the method**:
  - Generate GSM-style problems with Python or engine programs from a permissive teacher: gpt-oss-120b
    (Apache-2.0 [V]), Qwen3 (Apache-2.0) or DeepSeek-R1 (MIT).
  - Check them by **executing against the Rust engines**.
  - If a learned verifier is needed at all, train it on the student's own samples with outcome labels, using
    several checkpoints and temperatures.

**What changes:**
- **Ledger rank 4's evidence.** FC.6's "TinyGSM (1.3B + 1.3B verifier beats its GPT-3.5 teacher on GSM8K)" is
  restated. "A 1.3B student reaches 68.2 at one sample, 9.2 under its teacher. With 48 samples and a 1.3B verifier it
  reaches 81.5, 4.1 above the teacher's single sample, on GSM8K only. SVAMP is 5.9 lower."
- **(b)**: a test-time-compute "beat" has to be reported at matched samples.

---

### GF.6 Nemotron-Math-v2: structure, licence per row, teacher and lengths

**Sources**: paper 2512.15489 (v1 submitted 2025-12-17) [AR]; HF dataset card for `nvidia/Nemotron-Math-v2` (created
2025-12-15, last modified 2026-12-08; tags `cc-by-4.0` and `cc-by-sa-4.0`) [V].

| Item | Value | Label |
|---|---|---|
| Problems | ~347K. AoPS: 85K, from OpenMathReasoning, **CC BY 4.0**. Math StackExchange + MathOverflow: 262K, **CC BY-SA 4.0**. Before easy-problem removal there were 175K and 651K. | AR, card |
| Easy-problem filter | Problems that low mode solved **>80%** of the time (16 attempts: 8 with TIR, 8 without) were removed. Low-mode traces are therefore short solutions to problems low mode finds hard. | AR §2.2 |
| Teacher | **gpt-oss-120b** (Apache-2.0 [V]; the usage policy requires lawful use [U, sibling `training.md`]). **The §5.1 entry "NVIDIA" is wrong.** | AR |
| Modes | High, medium and low reasoning, each with and without Python TIR: 6 configurations, 8 solutions each at T = 1.0, top-p 1.0. Wrong-answer traces are discarded. Answers are checked with Qwen2.5-32B-Instruct as judge. | AR |
| Splits | low **1,718,159**, medium 2,502,305, high 2,865,375 (total 7,085,839), about 143 GB | card [V] |
| Files | low.parquet 3.12 GB, low.jsonl 10.58 GB, medium.parquet 9.52 GB, high ~3 × 12.6 GB | card / API [V] |
| Licence | **Per row**, via the `data_source` field. Rows also hold `url`, `user_url` and `user_name`: **drop the user fields**. They also hold `tool` and `metadata` (pass rates). | card [V] |
| Trace length | Table 2: AoPS 1,175K ≤16K tokens, 235K at 16–32K, 114K at 32–64K, 23K ≥64K. StackExchange: 5,022K / 254K / 182K / 20K. **≤16K: 88.2%** of all traces; 76.0% of AoPS traces. **No finer bucket and no split by mode**, so the share ≤4K is **unknown**. | AR, OD |
| CC-BY share | **22.0%** of traces (1,547K / 7,025K) and 24.5% of problems (85K / 347K) | OD |

**Internal inconsistencies (flagged, OD):**
- Table 1 is captioned as the distribution "of the 7.5M generated solutions", but its cells sum to **11,497K**:
  - TIR: high 466 / 1,106, medium 401 / 1,945, low 271 / 1,719.
  - No TIR: high 438 / 1,086, medium 354 / 1,899, low 191 / 1,621.
  - That is 1.62× the card's 7,085,839 rows and Table 2's 7,025K.
- The text says data size "increases from the low to the high reasoning mode". But the StackExchange column has
  medium > high under both tool settings.
- Per mode, the card's rows are 0.93× (high), 0.54× (medium) and 0.45× (low) of Table 1's.
- So Table 1 cannot be used to estimate the AoPS share of the low split. The proportional estimate (12.2% → ~209K
  CC-BY low-mode traces) is **weak [U]**. Count `data_source` in low.parquet on the training machine.

**Does training on CC-BY rows only cost accuracy?** Table 4 [AR] fine-tunes Qwen3-30B-A3B at a fixed number of
examples:
- **AoPS-only**: all AoPS traces.
- **AoPS + StackExchange**: half the AoPS examples swapped for StackExchange ones.

Scores are pass@1 (maj@16).

| Configuration | AoPS-only AIME24 / AIME25 / HMMT / HLE-Math | AoPS + SE | Gain from SE (OD) |
|---|---|---|---|
| High, no TIR | 86.88 / 83.96 / 70.06 / 12.22 | 90.00 / 86.40 / 71.40 / 13.60 | +3.12 / +2.44 / +1.34 / +1.38 |
| High, TIR | 92.67 / 94.89 / 81.53 / 22.54 | 94.58 / 97.29 / 81.76 / 24.67 | +1.91 / +2.40 / +0.23 / +2.13 |
| Low, no TIR | 51.25 / 41.25 / 31.44 / 3.92 | 52.50 / 45.00 / 33.64 / 4.10 | +1.25 / +3.75 / +2.20 / +0.18 |
| **Low, TIR** | **66.00 / 63.11 / 58.16 / 7.91** | 66.67 / 63.75 / 58.80 / 7.99 | **+0.67 / +0.64 / +0.64 / +0.08** |

**Reading (OD):**
- **The CC-BY-only rule costs little in the mode closest to the product.** In low effort with tools, the CC BY-SA
  StackExchange rows add **under 0.7 points**. The largest cost anywhere is 3.75 (low, no TIR, AIME25).
- **Tools matter far more than the licence rule.** In AoPS-only low mode, TIR traces beat no-TIR traces by
  **+14.75 / +21.86 / +26.72** (AIME24 / AIME25 / HMMT).
- **Caveat**: these are results at 30B-A3B. Whether they transfer to a 1.5–2B student is **unknown**.
- **Trace quality is the main reason to use this set.** Table 3 [AR] fine-tunes Qwen3-30B-A3B, high mode, no TIR, on
  the *same* 50K AoPS problems. gpt-oss-120b traces beat OpenMathReasoning's R1-0528 traces by **+17.7 on AIME25**
  (77.08 vs 59.38).
- **"CC-BY only" also keeps OpenMathReasoning** (CC-BY-4.0 [V]). It covers the same AoPS problems with R1 traces
  (MIT) and QwQ traces (Apache-2.0), including 1.7M TIR traces. So the restriction removes less than "22%" suggests.

**What changes:**
- **§5.1 table**: the teacher is gpt-oss-120b, not "NVIDIA". The licence is per row, set by `data_source`.
- **S1, concretely**:
  - Rows with `data_source` = AoPS only (CC BY 4.0).
  - Low and medium modes, **TIR rows first**.
  - Keep traces ≤4K tokens; the retention rate is unknown, so measure it.
  - Drop `user_name` and `user_url`.
  - Pass the rows through the offline verifier (GF.2), then mix with the OpenMathReasoning short subset and AppMath.
  - **Keep "CC-BY only"** as the legal default. Whether CC BY-SA's ShareAlike reaches model weights is unsettled; this
    note is not legal advice. The measured cost of the rule is small.
- **New open question: Python in the traces.** TIR traces call **Python**, and the product's maths tools are a
  closed, engine-backed set with no general Python (§4.4). There are two options:
  - (a) Map simple Python calls onto the closed tool grammar.
  - (b) Use no-TIR traces for reasoning and AppMath programs for tool use.

  Decide this in an S1 ablation.

---

### GF.7 Revised conclusions, technique ledger and "beat 20B" answer

#### Conclusions: what changes and what stays

- **§0 point 10 and §6 stand.** Parity with 20B-class models in competition maths at product budgets is still not a
  realistic goal. Near-exact app maths through the engines is still the plan.
- **§3.4 changes** (GF.2): untrained small judges fail; trained 1.5B verifiers work offline on competition-style
  steps; 7B verifiers are needed for GSM-level steps.
- **§3.5 stands for runtime**: no learned verifier ships in the app.
- **S1 changes** (GF.6): a concrete per-row licence filter, TIR first, ≤4K tokens, user fields dropped, the teacher
  corrected.
- **S2 changes** (GF.1, GF.3):
  - SFT first.
  - A pass-rate-filtered pool.
  - A single-stage JustRL-like recipe with a 1–2K cap.
  - Truncation instead of an L1 reward as the default length control.
  - PRM reward as an ablation only.
  - No CC-BY-NC checkpoints.
- **§5.4 changes** (GF.3): T1 cannot fund both the ablations and a long main RL run; the main run moves to T2.

#### Revised ranked technique ledger (replaces FC.6 for planning)

| Rank | Technique | Expected gain | Evidence after the gap-fill | Change vs FC.6 |
|---|---|---|---|---|
| 1 | **Engine-backed maths tools** (closed schemas; reason first, then constrain only the tool-call span) | Computation errors ≈ 0 by construction; the task-level gain is unmeasured at 1–2B | As in FC.6 | – |
| 2 | **Deterministic fast path** | Near-exact on formatted inputs | As in FC.6 | – |
| 3 | **Number-provenance guard** | No model-made figures reach the user | Design logic | – |
| 4 | **AppMath SFT with engine-verified programs**. Plus Nemotron-Math-v2 AoPS rows (low and medium, TIR first, ≤4K), the OpenMathReasoning short subset, and TinyGSM-*style* synthetic data from a permissive teacher, checked by execution | +10–30 in-domain (estimate) | Moderate. TinyGSM: SFT alone takes 1.3B from 44.6 to 68.2, still 9.2 under its teacher at one sample. Nemotron traces beat R1 traces by +17.7 AIME25 on the same problems (30B-A3B). CC-BY-only costs <0.7 in low-TIR mode. | Evidence restated (GF.5); data made concrete (GF.6) |
| 5 | **RL with verifiable reward and the tool in the loop, after SFT** | +5–15 in-domain pass@1 beyond SFT (estimate) | Moderate. JustRL's monotonic 4K+ steps; ProRL's gains (an NC checkpoint, not usable). The large-k ceiling dispute does not affect in-domain pass@1 at ≤2K (no certified crossover below 32K). | Recipe simplified; budget made explicit (GF.3) |
| | | Recipe: single stage (JustRL-like), cap 1–2K with truncation, pool filtered to pass rate in (0, 1), teacher-guided curriculum for zero-success items, random-reward control, paired pass@k reporting | | |
| 6 | **Engine sanity checks and tie-out tests** | Catches some wrong-formula answers | Logic | – |
| 7 | **Quantisation discipline** (Q4_K_M or better, measure the KV-cache type) | Avoids −2 to −19 points | Strong but specific to the method | Up from 8 |
| 8 | **Offline verifier, chosen per data type** | Cleaner training data at zero runtime cost; size of the gain unknown | Moderate | Down from 7, specified (GF.2) |
| | | Per data type: engines for AppMath outcomes; a 7B PRM (Qwen2.5-Math-PRM-7B with the Qwen notice, or GenPRM-7B) for GSM-level steps; ThinkPRM-1.5B or GenPRM-7B for competition-style traces; discriminative scoring first, generative on the borderline. Never at runtime. | ProcessBench: GenPRM-1.5B 57.3/63.4 but **52.8 on GSM8K**; Qwen2.5-Math-PRM-7B 73.5 (82.4 on GSM8K). ThinkPRM-1.5B binary F1 76.3/75.7 from 1K training chains; untrained 1.5B judge F1 ~5. Offline cost 4–10 GPU-h (discriminative) vs 77–339 GPU-h (generative) per 500K traces. | |
| 9 | **Length control to ≤1K tokens** | MATH ~78–79 at ~540–630 tokens (1.5B) | Moderate. One paper. The checkpoint was re-measured on AIME24 [IND]. The comparison with large models has not been reproduced. DLER finds plain truncation as good as L1. | Default switched to truncation; L1 reward as an ablation (GF.1) |
| 10 | **Execution-equivalence voting (verify@k through the engines)**, k ≤ 3–4, only when compute is idle | +3–8 on ambiguous multi-step tasks (estimate) | Moderate. TinyGSM shows sample-and-verify adds +13.3 over a single sample at k = 48. At k = 3–4 the CPU cost is 25–50 s of decoding. | TinyGSM added as support, with its cost |
| 11 | **CoT + TIR checkpoint merge** | +2.3 at 0.31× the calls (14B) | Weak to moderate | – |
| 12 | **Perturbation curriculum** (P1/P2/NoOp) | Unknown | Untested. TinyGSM's −5.9 on SVAMP is one more sign of fragility on rephrased problems. | Motivation strengthened |
| 13 | **PRM + MCTS at runtime** | +5 to +37 on MATH | ≥59–89 CPU-minutes at k = 64 | – |
| 14 | **Long thinking** (16–82K tokens) | +30–60 AIME (vendor) | 15–75 min per answer on CPU | – |
| 15 | **Symbolic algebra (CAS)** | ~0 for app maths | – | – |

#### Revised answer: can a 1–2B model beat 20B-class models here?

- **Competition maths at matched short budgets: not shown against any 20B-class reasoning model.**
  - The only matched-budget result found, L1 (2503.04697), beats *non-reasoning* GPT-4o and Llama-3.3-70B on
    average.
  - It wins AIME25 against GPT-4o by 0.57 of a problem.
  - It loses OlympiadBench to GPT-4o by 1.9 points, and loses AIME24 to Llama by 11.0 points at 1K (a tie at full
    budget).
  - The comparison with the large models has not been reproduced.
  - gpt-oss-20b at low effort scores AIME25 37.1 without tools and 57.5 with Python, but its token use is
    unreported, so no matched comparison is possible.
- **"20B-class" mostly means 3–4B active.**
  - gpt-oss-20b, the Qwen3/3.5/3.6 A3B models and Gemma 4 26B-A4B activate 3.0–3.8B parameters per token:
    1.2–1.5× a 2.52B dense model's compute, but 8–14× its stored weights.
  - Any claim must name active parameters and separate these from the dense 24–31B models.
  - The honest product framing is "**20B-class results in a 2B-class memory footprint**" (gpt-oss-20b needs
    12.7 GB at Q4). "2B beats 20B in raw intelligence" is not an honest framing.
- **Long thinking**: vendor claims only (for example MiniCPM5-2B, 2.52B: AIME26 86.5 vs Gemma 4 26B-A4B 88.3). None
  is reproduced, and at 15–75 CPU-minutes per answer they do not matter for the product.
- **Beating a model with extra test-time compute must be reported at matched samples.**
  - TinyGSM beats its teacher only at 48 samples plus a verifier against one.
  - At one sample the student is 9.2 points behind.
- **App maths with the engines**: plausible and still unmeasured. Make the claim publicly only after a trained 1–2B
  model plus engines matches a 20B-class model *given the same tools* on held-out AppMath P2/NoOp templates, under a
  published harness, with confidence intervals. Report active parameters, memory and samples per answer alongside.

#### Open questions added by the gap-fill

1. **The share of Nemotron-Math-v2 low-mode AoPS rows at ≤4K tokens, and the AoPS share of the low split.** This
   needs low.parquet (3.12 GB) on the training machine; the HF CDN was blocked here.
2. **GenPRM-7B's per-subset GSM8K F1** (not transcribed). Also: how *any* PRM scores AppMath-style finance word
   problems. Build a ~200-item AppMath set in the ProcessBench style, with the first wrong step labelled by the
   engines.
3. **Does RL at a 1K cap on AppMath plateau well before 1K steps?** Measure in T0/T1 smoke runs before committing a
   T2 main run.
4. **Python TIR traces against the closed tool surface**: map them or drop them (GF.6).
5. **gpt-oss-20b's token length at low effort** (still §8 #6). Until it is known, no matched-budget comparison with a
   20B-class reasoner exists.
6. **Whether CC BY-SA ShareAlike reaches model weights**: a legal question. The plan stays conservative.
7. **OpenAI's terms text for GPT-3.5 outputs** [U] (openai.com unreachable). This does not change the decision:
   TinyGSM data is excluded either way.
8. **Qwen3.6-35B-A3B's active parameters** [U].

### GF.8 Arithmetic (`nice -n 19 python3 -I work-math-reasoning/gf/scripts/gf_arith.py`, output verbatim)

GPU throughputs, the per-trace token count, the $2–3/h rate and the CPU token rates are assumptions. They are
labelled in the script's comments.

```
== G1 L1 (2503.04697) margins, L1-Max minus comparator ==
L1-Max(GPT-4o block) vs GPT-4o {'AIME': 1.9, 'MATH': 1.0, 'AMC': 7.4, 'Oly': -1.9, 'Avg': 2.2}
L1-Max(Llama block) vs Llama-3.3-70B {'AIME': 11.2, 'MATH': 4.5, 'AMC': 10.6, 'Oly': 3.2, 'Avg': 7.3}
AIME25 margin vs GPT-4o in problems: 0.57 of 30
AIME24 L1-Max(1024)=16.3: vs GPT-4o 6.7 -> +9.6 ; vs Llama-3.3-70B 27.3 -> -11.0
AIME24 margin vs Llama in problems: -3.30 of 30
Elastic Reasoning reproduction gap, L1-Max AIME24 full budget: -0.2 points

== G2 PRMs ==
GenPRM-1.5B maj@8 average with GSM8K=51.3: 63.375
  with GSM8K=81.0 (Table 7 value): 70.800
GenPRM-1.5B pass@1 average: 57.250
GenPRM-1.5B GSM8K deficit vs Qwen2.5-Math-PRM-7B: -29.6 ; vs GPT-4o: -26.4 ; vs Skywork-PRM-1.5B: -6.2
ThinkPRM-1.5B binary F1 lift over random baseline: Olympiad 37.2, Omni 43.0
GenPRM-7B-style generative verify, 500000 traces, 2000 tok/s/GPU: 192-339 GPU-h, $385-$1016 at $2-3/h
GenPRM-7B-style generative verify, 500000 traces, 5000 tok/s/GPU: 77-135 GPU-h, $154-$406 at $2-3/h
Discriminative PRM (one forward pass), 20000 tok/s/GPU: 10.4 GPU-h, $21-$31
Discriminative PRM (one forward pass), 50000 tok/s/GPU: 4.2 GPU-h, $8-$12

== G3 RL budgets ==
ProRL ~16000 H100-h -> $32000-$48000 at $2-3/h
JustRL 32 GPUs x 15 days = 11520 A800-h -> $23040-$34560 at $2-3/h (A800 priced like A100/H100 band, assumption)
JustRL vs ProRL-V2 token budget ratio: 2.00 ; BroRL vs JustRL: 4.86
ProRL maths average gain over R1-Distill-1.5B: +15.69 ; gap to R1-Distill-7B: -3.05
JustRL-DeepSeek-1.5B vs ProRL-V2: +1.79
Short-context RL at 1024 max tokens: rollout tokens per step ~0.062 x JustRL's 16K cap -> naive scale 720 GPU-h (upper bound, same steps/batch/n)
Short-context RL at 2048 max tokens: rollout tokens per step ~0.125 x JustRL's 16K cap -> naive scale 1440 GPU-h (upper bound, same steps/batch/n)

== G4 total vs active ==
gpt-oss-20b      total  20.91B active 3.6B active/total 0.172  sqrt(t*a) 8.7B
Qwen3-30B-A3B    total  30.53B active 3.3B active/total 0.108  sqrt(t*a) 10.0B
Qwen3.5-35B-A3B  total  35.95B active 3.0B active/total 0.083  sqrt(t*a) 10.4B
Gemma 4 26B-A4B  total  25.20B active 3.8B active/total 0.151  sqrt(t*a) 9.8B
gpt-oss-120b     total 117.00B active 5.1B active/total 0.044  sqrt(t*a) 24.4B
MiniCPM5-2B: 2.52B = 0.70x gpt-oss-20b active, 0.76x Qwen3-30B-A3B active
Qwen3.5-2B (incl. vision): 2.27B = 0.63x gpt-oss-20b active, 0.69x Qwen3-30B-A3B active

== G5 TinyGSM (2312.09241) ==
verify48@1 gain over SFT-only 1.3B: +13.3 ; over GPT-3.5 pass@1: +4.1 ; GPT-4 gap: -15.5
SVAMP drop vs GSM8K for 1.3B+1.3B: -5.9
Checkpoint/temperature diversity in verifier data: +2.6
Contamination share (8-gram): 0.35% of 12.3M = 43K
CPU decode 48 samples x 150 tok at 12 tok/s: 10.0 min
CPU decode 48 samples x 150 tok at 18 tok/s: 6.7 min
  verifier prefill 48 x 250 tok at 45 tok/s: 4.4 min
  verifier prefill 48 x 250 tok at 90 tok/s: 2.2 min
k=3 programs at 12-18 tok/s: 25-38 s decode
k=4 programs at 12-18 tok/s: 33-50 s decode

== G6 Nemotron-Math-v2 (2512.15489 + HF card) ==
Table 1 sum (K traces): 11497
Low-mode AoPS share in Table 1: 462/3802 = 12.2%
  applied to card low split 1,718,159 -> 209 K CC-BY low traces (weak estimate)
Low TIR AoPS in Table 1: 271K
Table 2 totals: AoPS 1547, SE 5478, all 7025
<=16K share: 88.2% ; AoPS share: 22.0% ; AoPS <=16K share within AoPS: 76.0%
Card split total: 7085839 ; Table 2 total 7025K ; Table 1 total 11497K ; Table1/card 1.62
Table 4 High noTIR AoPS+SE minus AoPS-only (AIME24, AIME25, HMMT, HLE): [3.12, 2.44, 1.34, 1.38]
Table 4 High TIR   AoPS+SE minus AoPS-only (AIME24, AIME25, HMMT, HLE): [1.91, 2.4, 0.23, 2.13]
Table 4 Low noTIR  AoPS+SE minus AoPS-only (AIME24, AIME25, HMMT, HLE): [1.25, 3.75, 2.2, 0.18]
Table 4 Low TIR    AoPS+SE minus AoPS-only (AIME24, AIME25, HMMT, HLE): [0.67, 0.64, 0.64, 0.08]
Low TIR minus Low noTIR, AoPS-only (AIME24, AIME25, HMMT): [14.75, 21.86, 26.72]
Table 3 AIME25 Nemotron-Math vs OpenMathReasoning traces (same 50K AoPS problems): +17.70

== Extra checks ==
L1-Max token ratio vs Llama (AIME, MATH, AMC, Oly): [1.034, 1.101, 1.099, 0.993]
L1-Max token ratio vs GPT-4o (AIME, MATH, AMC, Oly): [0.99, 1.068, 0.93, 0.936]
L1-Max full-budget AIME24 27.3 vs Llama-3.3-70B 27.3: +0.0
GenPRM 2771 tokens on CPU at 12-18 tok/s: 2.6-3.8 min
GenPRM 4877 tokens on CPU at 12-18 tok/s: 4.5-6.8 min
T1 $800 at $2/h -> 400 GPU-h -> ~2222 steps at 0.180 GPU-h/step (1K cap, JustRL batch)
T1 $800 at $3/h -> 267 GPU-h -> ~1481 steps at 0.180 GPU-h/step (1K cap, JustRL batch)
T1 $1600 at $2/h -> 800 GPU-h -> ~4444 steps at 0.180 GPU-h/step (1K cap, JustRL batch)
T1 $1600 at $3/h -> 533 GPU-h -> ~2963 steps at 0.180 GPU-h/step (1K cap, JustRL batch)
TinyGSM 1.3B SFT pass@1 68.2 vs GPT-3.5 pass@1 77.4: -9.2
TinyGSM samples per answer: 48 vs 1 -> 48x test-time generations
AoPS problems share: 85/347 = 24.5%
Table 1 per-mode totals (K): High 3096, Medium 4599, Low 3802; card rows: 2865375, 2502305, 1718159
card/Table1 ratio per mode: High 0.926 Medium 0.544 Low 0.452
gpt-oss-20b active / MiniCPM5-2B total: 1.43x ; total / MiniCPM5-2B: 8.3x
Qwen3-30B-A3B active / MiniCPM5-2B total: 1.31x ; total / MiniCPM5-2B: 12.1x
Qwen3.5-35B-A3B active / MiniCPM5-2B total: 1.19x ; total / MiniCPM5-2B: 14.3x
Gemma 4 26B-A4B active / MiniCPM5-2B total: 1.51x ; total / MiniCPM5-2B: 10.0x
Dense 20B-class vs 2.52B dense: 24B 9.5x, 27.78B 11.0x, 31B 12.3x
```

### GF.9 Sources used in the gap-fill

Read in full HTML this session unless marked. "V" means a Hugging Face API record was checked this session.

| Source | Date | Used for | Label |
|---|---|---|---|
| 2503.04697, L1 / LCPO (Aggarwal and Welleck), Tables 1 and 3 | 2025-03 | GF.1 | AR |
| 2505.05315, Elastic Reasoning (re-measures L1-Max on AIME2024) | 2025-05 | GF.1 | IND |
| 2510.15110, DLER (truncation penalty vs L1-Max) | 2025-10 | GF.1 | IND / AR |
| 2504.00891, GenPRM, Tables 1, 7 and 9, limitations | 2025-04-01 | GF.2 | AR |
| 2504.16828, ThinkPRM, Tables 1 and 3 | 2025-04-23 | GF.2 | AR |
| 2501.07301, Qwen2.5-Math-PRM (lessons on PRMs) | 2025-01-13 | GF.2 | AR |
| 2412.06559, ProcessBench (definition of the metric, cited via GenPRM) | 2024-12 | GF.2 | not re-read |
| 2504.13837, Yue et al., does RL incentivise reasoning beyond the base model | 2025-04-18 | GF.3 | AR |
| 2505.24864, ProRL | 2025-05-30 | GF.3 | AR |
| 2506.14245, CoT-pass@k | 2025-06 | GF.3 | AR |
| 2507.14843, The Invisible Leash | 2025-07 | GF.3 | AR-abs |
| 2510.01180, BroRL | 2025-10 | GF.3 | AR |
| 2510.13786, ScaleRL | 2025-10 | GF.3 | AR-abs |
| 2512.07783, controlled study of pretraining, mid-training and RL | 2025-12 | GF.3, GF.2 | AR |
| 2512.16649, JustRL | 2025-12-18 | GF.3 | AR |
| 2606.15455, diversity collapse as overtraining | 2026-06 | GF.3 | AR |
| 2609.22547, paired-inference crossover certification | 2026-09 | GF.3 | AR |
| 2609.13997, teacher-guided backward curriculum | 2026-09 | GF.3 | AR-abs |
| 2610.39295, no-free-lunch theory for pass@k | 2026-10 | GF.3 | AR-abs |
| 2611.11260, Primitives and Paths | 2026-11 | GF.3 | AR-abs |
| 2312.09241, TinyGSM | 2023-12-14 | GF.5 | AR |
| 2512.15489, Nemotron-Math, Tables 1–4, §2.2 | 2025-12-17 | GF.6 | AR |
| HF `nvidia/Nemotron-Math-v2` card and API (splits, files, fields, licence tags) | 2026-12-08 (last modified) | GF.6 | V |
| HF API licence tags: GenPRM-1.5B/7B (MIT), ThinkPRM-1.5B/14B (Apache-2.0), Qwen2.5-Math-PRM-7B (other), openai/gpt-oss-120b (Apache-2.0), nvidia/OpenMathReasoning (CC-BY-4.0), nvidia/Nemotron-Research-Reasoning-Qwen-1.5B (**CC-BY-NC-4.0**), hbx/JustRL-DeepSeek-1.5B and hbx/JustRL-Nemotron-1.5B (Apache-2.0), nvidia/OpenMath-Nemotron-1.5B (CC-BY-4.0), Qwen/Qwen2.5-Math-1.5B (Apache-2.0), deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B (MIT) | read 2026-12-15 | GF.2, GF.3, GF.6 | V |
| HF API safetensors totals: gpt-oss-20b, Qwen3-30B-A3B-Thinking-2507, Qwen3.5-35B-A3B, Qwen3.5-27B, Qwen3.5-4B, Qwen3.5-2B, MiniCPM5-2B; model cards for the active counts | read 2026-12-15 | GF.4 | V |
| Sibling `benchmarks-honesty.md` §2 (Gemma 4 26B-A4B 25.2B/3.8B, Q4 sizes) and `architecture-capacity.md` (Mixture of Parrots 2410.19034; sqrt heuristic; Physics of LMs 3.3, 2404.05405) | this project | GF.4 | as labelled there |
| Sibling `training.md` (OpenAI terms snippet; gpt-oss usage policy) | this project | GF.5, GF.6 | U here |

**Not reachable this session**:
- Web search (budget used up).
- openai.com (does not resolve).
- `datasets-server.huggingface.co` and the HF file CDN (proxy 403). No network or environment settings were changed.
