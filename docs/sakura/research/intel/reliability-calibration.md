# Reliability and calibration: "it can't make mistakes"

Dimension: reliability-calibration, for the on-device 1-2B model (inline tier ~0.3-1.5B, agent tier ~1-4B).
Date: 2026-12-15. Scope: why small models are wrong, how to make them abstain or ask instead of guessing, how to
certify an error rate on what the app shows, what the Rust layer can verify, and how to resist prompt injection.

## How to read this report

Evidence labels on every claim:

| Label | Meaning |
|---|---|
| [P] | Primary text read: the arXiv HTML full text (tables or quoted passages), or the authors' repository/leaderboard table |
| [A] | Abstract only (fetched through the Hugging Face papers API); numbers in it are the authors' own summary |
| [S] | Search-engine summary only; not verified against the paper. Treat as unverified |
| [V] | Vendor model-card or vendor harness claim (not peer reviewed) |
| [D] | Our own derivation; the arithmetic is shown and the script is in `work-reliability-calibration/scripts/` |
| [F] | Carried over from our earlier research files in `sakura/research/` (each of which has its own sources) |

"Authors report" means the paper's own numbers. "Independent" means a different group measured it. Almost every number
here is authors-report; independent reproductions are named where they exist. No result in this report was reproduced
by us (no GPU, no model weights downloaded).

Access notes: arxiv.org was refused by the network proxy for most of this session and became reachable near the end,
so 22 papers were read in full and about 70 more only as abstracts. aclanthology.org, proceedings.mlr.press and
cdn.openai.com were not reachable. The paper behind "type-constrained decoding" (arXiv 2504.09246) had no HTML version,
so it is cited only from search summaries.

---

## 0. The answer on one page

1. **No model of any size is mistake-free, and a 1-2B model is wrong more often than a 20B model on anything that needs
   stored knowledge.** Knowledge capacity is about 2 bits per parameter [A, 2404.05405]. That is 3.4 Gbit for 1.7B
   against 40 Gbit for 20B, an 11.8x gap [D]. Gemma 3 pre-trained models from the same recipe score 39.8 / 65.8 / 78.2 /
   85.5 on TriviaQA 5-shot at 1B / 4B / 12B / 27B [P, model card].
2. **What we can promise is narrower and stronger:**
   - **(a) Some error classes are impossible by construction.** The model never computes a number. Rust validates every
     call against a schema and a dynamic grammar of real ids, so syntax errors and invented ids cannot reach the user.
     Every write is previewed and can be undone.
   - **(b) A certified ceiling on the error rate of suggestions we actually show**, per feature. This is a statistical
     guarantee (conformal / Learn-then-Test style), bought by staying silent when unsure.
   - **(c) An honest residual rate everywhere else**, measured and published internally per release.
3. **"Under 1% wrong among shown suggestions" is certifiable, but the cost is coverage.**
   - Certifying at 95% confidence needs at least **299 shown, labelled calibration examples with zero errors**. With 5
     errors it needs **1,049** [D].
   - If the true shown-error is 0.5%, about **1,050** shown examples are needed in practice [D].
   - Under a simple score model, the share of requests that still get a suggestion at 1% risk is:
     - **0-19%** when base accuracy is 0.85 and the confidence score's AUROC is 0.75-0.85;
     - **62%** when base accuracy is 0.85 and AUROC is 0.95;
     - **58-88%** when base accuracy is 0.95 [D].
   - Rust checks that reject a share of wrong outputs before the gate raise coverage. For example, at accuracy 0.85
     and AUROC 0.85, coverage goes from 19% to 36% if half of errors are machine-detectable [D].
   - If more than about 5% of the model's errors look exactly like correct answers to the scorer, 1% is not reachable at
     any coverage when accuracy is 0.85 [D].
4. **Training for restraint works and is cheap, but the evidence is at 4-8B, not 1-2B.**
   - When2Call preference training (RPO) cut a 4B model's tool-hallucination rate from 16% to 1.9%. It cost 3.9 points
     on BFCL Live AST accuracy (57.9 to 54.0) [P, 2504.18851 Table 3].
   - Relign (SFT then DPO with "ask / give up / switch tool" actions) cut Llama-3.1-8B tool hallucination from 50.8% to
     14.6%, while the reliable pass rate rose from 65.3 to 77.2 [P, 2412.04141 Table 2].
   - **Small-model warning:** in RL, a 1.5B model did not learn to refuse with a 10% unanswerable mix. It needed 30-50%
     [P, 2505.13988 §4].
5. **Three training choices make small models hallucinate more. Avoid them for tool turns:**
   - **Long reasoning:** Qwen3-4B-2507 with thinking on hallucinated a tool on 29.4% of no-tool prompts, against 3.4%
     with thinking off [P, 2510.22977 Table 5].
   - **Correctness-only RL:** it cuts refusal by more than 80% [P, 2505.13988].
   - **Reasoning fine-tuning:** it lowers abstention by 24% on average [P, 2506.09038].
6. **Confidence signals.**
   - Do not gate on the model's verbalised confidence. It is overconfident, and its AUROC is only 0.52-0.6 on older
     benchmarks [A, 2306.13063].
   - For short structured outputs, **sequence probability is a hard baseline to beat** [P, 2406.15627].
   - A **linear probe on hidden states** costs almost nothing and beats verbalised confidence. Probe-SD: macro AUROC
     0.821 against 0.745, measured at 8-14B; no ≤4B data yet [P, 2609.33290].
   - Train the probe on about 1,000+ graded in-domain examples [A, 2406.08391].
7. **Prompt injection.**
   - Architecture is the main defence: no egress tools, tainted content can only produce previews, and a
     plan-then-execute split. CaMeL solved 77% of AgentDojo tasks with provable security, against 84% undefended
     [P, 2503.18813].
   - Training is the second layer. The Meta-SecAlign recipe applied to **Qwen3-4B** cut SEP attack success from 97.3% to
     5.8% and AgentDojo attack success from 3.4% to 0.7%, with utility 43.3% before and 42.3% after [P, 2507.02735].
   - Adaptive attacks still get through: 20.7% GCG success on the 8B model [P, 2507.02735 Table 5]. Do not claim
     immunity.
8. **Can a 1-2B model beat 20B-class models here?**
   - **Yes** on *restraint* metrics: tool-hallucination rate, abstention-aware knowledge score, grounded-summary
     faithfulness, and injection attack success.
   - **Yes** on *shown-error* for narrow in-app tasks behind Rust verification.
   - **No** on raw recall, multi-step agent success, or coverage at a fixed error rate. At the same certified error
     rate, a 20B model with the same guards would answer more often.
   - Details in §10.

---

## 1. How often small models are wrong, and why

### 1.1 Capacity: small models cannot store many facts

- **2 bits per parameter** [A, 2404.05405, 2024-04-08]: "language models can and only can store 2 bits of knowledge per
  parameter, even when quantized to int8". The int4 figure is in the body, which we did not read, so it is not used here.
- **Our arithmetic [D5]:**

  | Size | Capacity | Bytes |
  |---|---|---|
  | 0.35B | 0.7 Gbit | ≈ 0.09 GB |
  | 1.7B | 3.4 Gbit | ≈ 0.42 GB |
  | 4B | 8 Gbit | = 1.0 GB |
  | 20B | 40 Gbit | = 5.0 GB |

  The 20B / 1.7B ratio is 11.8.
- **Same-recipe size ladder** (Gemma 3 PT card [P], 5-shot):

  | Benchmark | 1B | 4B | 12B | 27B |
  |---|---|---|---|---|
  | TriviaQA | 39.8 | 65.8 | 78.2 | 85.5 |
  | Natural Questions | 9.48 | 20.0 | 31.4 | 36.1 |

- **Implication:** any feature that relies on the model *knowing* a fact (who, when, what a ticker is) will be wrong
  often at 1-2B. Facts must come from the user's data or from Rust, never from the weights.

### 1.2 Hallucination is incentivised, not mysterious

**"Why Language Models Hallucinate"** [P, 2509.04664, 2025-09-04]:
- **Pre-training:** errors on arbitrary facts are bounded below by roughly the *singleton rate*. That is the share of
  facts seen exactly once in training (Good-Turing missing mass; Definition 2 and Theorem 1).
- **Post-training:** binary grading makes guessing optimal. "Under binary grading, abstaining is strictly sub-optimal"
  (§4).
- **Proposed fix: explicit confidence targets.** The paper's suggested instruction is: "Answer only if you are >t
  confident, since mistakes are penalized t/(1-t) points, while correct answers receive 1 point, and an answer of 'I
  don't know' receives 0 points."
- **Expected score of answering** with correctness probability p is
  p·1 − (1−p)·t/(1−t), which is ≥ 0 iff p ≥ t [D, one line of algebra].
- **The paper names the result "behavioural calibration".** The model need not state a probability; it only needs to
  answer exactly when it is more than t sure.
- **Typo in the paper:** the HTML text says "t=0.75 (penalty 2)". In fact 0.75/0.25 = 3, and penalty 2 corresponds to
  t = 2/3 [D2]. The t=0.5 → 1 and t=0.9 → 9 examples are correct.
- **Earlier theory** [A, 2311.14648]: calibrated LMs must hallucinate on arbitrary facts at about the singleton rate.

**Product reading [D].** Every feature needs an explicit cost ratio. If a wrong shown suggestion costs c times the
value of a right one (and silence costs 0), show only when p > c/(1+c):

| c | Threshold |
|---|---|
| 1 | 0.5 |
| 9 | 0.9 |
| 99 | 0.99 |

The same t/(1−t) penalty can become the RL reward (§2.6).

### 1.3 Abstention-aware knowledge scores: small models can beat bigger ones by abstaining

**AA-Omniscience** [A, 2511.13029, 2025-11-17]:
- 6,000 questions across 42 topics.
- Index = % correct − % incorrect; abstentions score 0.
- Claude 4.1 Opus was top at 4.8; only three models scored above zero.

**Liquid's card for LFM3-1.7B** [V, from `dl/lc_LiquidAI_LFM3-1.7B.README.md`]. We decompose its numbers using
incorrect = (100 − acc)·(1 − nonhall/100) [D1]:

| Model | Acc % | Wrong % | Abstain % | Index (ours) | Index (card) | Precision when answering | Score at t=0.75 (penalty 3) |
|---|---|---|---|---|---|---|---|
| LFM3-1.7B | 7.07 | 6.57 | 86.36 | 0.50 | 0.50 | 51.8% | -12.6 |
| MiniCPM5-2B | 9.13 | 14.14 | 76.73 | -5.01 | -5.00 | 39.2% | -33.3 |
| LFM2.5-2.6B | 8.75 | 42.26 | 48.99 | -33.51 | -33.17 | 17.2% | -118.0 |
| Gemma 4 E4B | 9.83 | 25.17 | 65.00 | -15.34 | -15.33 | 28.1% | -65.7 |
| Qwen3.5-4B | 15.67 | 72.83 | 11.50 | -57.16 | -57.17 | 17.7% | -202.8 |
| Qwen3.5-9B | 13.17 | 41.17 | 45.66 | -28.00 | -28.00 | 24.2% | -110.3 |

Notes:
- The card's index matches our recomputation to within 0.01 for five rows. LFM2.5-2.6B is off by 0.34, probably
  rounding or a different subset; unexplained.
- **This is the core small-versus-large lesson.** The 1.7B model beats the 9B and the 4B models on the index only
  because it abstains 86% of the time.
- **Abstaining is not the same as being right.** When it does answer, LFM3-1.7B is right only 51.8% of the time on these
  hard questions [D1].
- A model can only beat a larger one on reliability by declining to answer what it does not know.

**OpenAI's SimpleQA disclosure** [S, OpenAI blog / GPT-5 system card; not verified]:

| Model | Abstain | Error | Accuracy |
|---|---|---|---|
| gpt-5-thinking-mini | 52% | 26% | 22% |
| o4-mini | 1% | 75% | 24% |

Similar accuracy, error rate about 3x lower, because the first model abstains.

### 1.4 Grounded tasks (answer only from given text): size matters less than training

**Vectara hallucination leaderboard** [P, GitHub table, updated 2026-11-30]:
- Judge: HHEM.
- Setting: temperature 0; the prompt says to summarise using only the passage, or reply "I am unable to summarize this
  text."

| Model | Hallucination rate | Answer rate |
|---|---|---|
| finix_s1_32b | 1.8% | - |
| gpt-5.4-nano | 3.1% | - |
| Phi-4 (14B) | 3.7% | 80.7% |
| gemma-3-12b | 4.4% | - |
| qwen3-8b | 4.8% | - |
| gpt-5.4-mini | 5.5% | - |
| **qwen3-4b** | **5.7%** | 99.9% |
| gemma-3-4b | 6.4% | 67.3% |
| gpt-5.4 | 7.0% | - |
| gemini-2.5-pro | 7.0% | - |
| ministral-3b-2410 | 7.3% | - |
| gpt-5.5 | 9.3% | - |
| a frontier closed model | 9.9% | - |
| qwen3.5-27b | 12.1% | - |
| gpt-5-high | 15.1% | - |
| Phi-4-mini (3.8B) | 23.5% | - |
| ministral-3-3b-2512 | 24.2% | - |

Caveats:
- There are no ≤2B rows.
- Release matters more than size: the two Ministral 3B releases score 7.3% and 24.2%.
- A low answer rate flatters a model (gemma-3-4b answers 67.3%), and so do short summaries.
- HHEM is itself a small judge model with its own error rate.
- Independent of the model makers: yes. Independent of the judge: no.

**Faithfulness to context** [A]:
- ClashEval [2404.10198]: correct retrieved text fixes most errors (94% accuracy). When the retrieved text is wrong,
  models often copy the error, and they resist wrong context only when their own prior is confident.
- **Implication for 1-2B models:** they have weak priors (§1.1), so they will follow context. That is good for
  grounding on user data and bad for injection (§6).
- FaithEval [2410.03727]: larger models are not reliably more faithful to counterfactual or contradictory context.
- 2305.13300: models are receptive to coherent counter-evidence but show confirmation bias when evidence is mixed.

### 1.5 Tool hallucination at 0.5-4B

**When2Call** [P, 2504.18851 Table 3 and Appendix, NVIDIA, 2025-04-26]:
- Multiple-choice evaluation over four behaviours: tool call, follow-up question, "unable to answer", direct answer.
- "Tool Hall%" is the share of questions **with no tool specs at all** where the model still chose a tool call.
- BFCL columns are v2 Live AST and Irrelevance.

| Model | W2C F1 | Acc-norm | Tool Hall% (lower is better) | BFCL AST | BFCL Irrel. |
|---|---|---|---|---|---|
| Qwen 2.5 0.5B Instruct | 32.0 | 53.5% | 20% | 22.9% | 37.7% |
| Llama 3.2 1B Instruct | 21.7 | 45.1% | 43% | 13.2% | 52.9% |
| xLAM 1B FC-R | 25.6 | 45.7% | 40% | 55.3% | 61.3% |
| Qwen 2.5 1.5B Instruct | 29.9 | 52.6% | 23% | 36.5% | 71.9% |
| Llama 3.2 3B Instruct | 17.9 | 46.5% | 52% | 37.6% | 46.6% |
| Qwen 2.5 3B Instruct | 29.8 | 48.9% | 23% | 54.8% | 53.1% |
| Llama 3.1 70B Instruct | 37.8 | 46.1% | 57% | 68.3% | 36.5% |
| Qwen 2.5 72B Instruct | 32.8 | 49.2% | 23% | 69.3% | 61.1% |
| GPT-4o | 61.3 | 61.3% | 26% | 79.8% | 83.8% |
| MNM 4B SFT baseline | 29.7 | 47.8% | 16% | 57.9% | 41.1% |
| MNM 4B + When2Call SFT | 48.1 | 67.8% | 4.3% | 51.7% | 67.5% |
| **MNM 4B + When2Call RPO** | **51.0** | **69.1%** | **1.9%** | 54.0% | 77.4% |
| MNM 8B + When2Call RPO | 52.4 | 70.0% | 1.2% | 62.5% | 78.1% |

Readings:
- **Model family and training matter more than size.**
  - Qwen 2.5 0.5B (20%) hallucinates tools less than Llama 3.1 70B (57%) and less than GPT-4o (26%).
  - Restraint-trained 4B (1.9%) beats every untrained model of any size.
- **Restraint costs some ability to call tools when one is needed.** BFCL AST fell from 57.9 to 54.0 (−3.9 points) for
  the 4B model after RPO.
- **The multiple-choice format flatters models.** With an LLM judge on free text, the 4B RPO model scored 64.3 F1
  against 27.9 for the baseline [P, Table 4]. So the gain holds, but the absolute numbers differ by format.

**Reasoning Trap / SimpleToolHalluBench** [P, 2510.22977, 2026-04-17]:
- 296 tools; LLM-as-judge.
- R_NTA = hallucination rate when no tools are given; R_DT = rate when only an irrelevant distractor tool is given.

| Model | Mode | R_NTA % | R_DT % |
|---|---|---|---|
| Qwen3-4B-2507 | Instruct | 3.4 | 24.0 |
| Qwen3-4B-2507 | Thinking | **29.4** | 32.1 |
| Qwen3-8B | Think off / on | 4.1 / 5.4 | 36.2 / 56.8 |
| Qwen2.5-7B | Instruct / R1-Distill | 34.8 / 74.3 | 54.7 / 78.7 |
| Llama3.1-8B | Instruct / R1-Distill | 62.5 / 96.3 | 99.7 / 100 |
| Kimi-K2-1T | Instruct | 1.0 | 15.5 |

- Tool RL for reasoning ("think-then-act", ReCall-7B) raised R_NTA from 34.8 to 90.2.
- The prompt fix barely helped (87.5).
- DPO cut it to 55.8, but the task reward fell from 0.45 to 0.34. That is the paper's "reliability–capability
  trade-off".
- **Even distractor-tool hallucination is 15-36% for strong instruct models** (Kimi-K2 15.5, Qwen3-235B 23.3,
  Qwen3-4B 24.0, Qwen3-8B 36.2). Never let the model see an irrelevant tool without a "none of these" option.

**Relign / RelyToolBench** [P, 2412.04141, ICML 2025]:
- StableToolBench subsets plus "missing parameter" and "unmatched tools" cases.
- The hallucination evaluator is GPT-4o, so these numbers inherit its judge error.

| Method | Overall RePR | Tool hallucination | Avg tool calls |
|---|---|---|---|
| GPT-4o | 74.8 | 8.3% | 1.4 |
| GPT-4o-mini | 73.3 | 17.9% | 2.3 |
| gpt-3.5-turbo | 58.4 | 63.4% | 8.0 |
| Llama3.1-8B (ToolBench-SFT baseline) | 65.3 | 50.8% | 2.2 |
| + SFT on indecisive actions | 69.6 | 23.4% | 1.7 |
| + DPO only | 66.3 | 46.1% | 2.3 |
| + Relign (SFT then DPO) | **77.2** | **14.6%** | 1.5 |
| Qwen2.5-7B baseline / + Relign | 65.1 / 73.0 | 49.2% / 17.6% | 2.4 / 1.7 |

- SFT on examples of "ask the user / give up / switch tool" provides most of the drop: 50.8% to 23.4%.
- DPO alone does little.
- RePR is the pass rate minus tasks whose result was contaminated by a hallucinated call. **Being reliable raised
  task success; it did not trade it away.**

**ToolBeHonest** [A, 2406.20015]: Gemini-1.5-Pro scored 45.3 and GPT-4o 37.0 of 100; "size does not guarantee" better
results.

**Quantisation hits restraint first** [V via F, NVIDIA NeMo-Gym single-harness numbers quoted in our
`base-models.md` §6.1]:
- Qwen3.5-2B RelyToolBench: 23.64 at BF16 → 11.28 at Q4_K_M (worst drop in the 2B group).
- Qwen3.5-2B When2Call multi-turn: 39.21 → 40.25 at Q4, against 61.29 for Gemma-4-E2B.
- **Gate the shipped GGUF, not the BF16 checkpoint.**

### 1.6 Why small models are worse at this [synthesis, D]

The evidence points to five causes:
1. **Capacity.** There are fewer stored facts, so more questions fall in the "unknown" region where a calibrated model
   must abstain or hallucinate (2404.05405, 2311.14648).
2. **Post-training incentives that reward guessing.** This hits any size (2509.04664).
3. **Weaker self-knowledge signals.** Calibration of P(True)/P(IK) improves with scale [A, 2207.05221], and verbalised
   confidence improves with scale [A, 2306.13063].
4. **Stronger pull from context.** Weak priors mean context wins (2404.10198), which cuts both ways.
5. **Quantisation and distillation degrade the restraint behaviours more than the headline skills.**
   - NeMo-Gym Q4 numbers above.
   - [A, 2505.23646]: distillation-only and RL without a cold start raise hallucination.

---

## 2. Training for calibration and abstention

### 2.1 R-Tuning and "I don't know" SFT

**R-Tuning** [P, 2311.09677]:
- **Method:** split training questions into those the model already gets right (D1) and those it gets wrong (D0).
  Append "I am sure" or "I am unsure" (or refuse on D0). Then instruction-tune.
- **Refusal on unanswerable questions** (Table 3):
  - OpenLLaMA-3B, R-Tuning vs vanilla fine-tune:

    | Dataset | R-Tuning | Vanilla |
    |---|---|---|
    | FalseQA | 87.32 | 2.07 |
    | NEC | 95.72 | 0.96 |
    | SelfAware-unanswerable | 90.99 | 5.23 |

  - LLaMA-7B/13B reach 95-99.
- **Average precision (answer-quality ranking)** for OpenLLaMA-3B is only marginally better, and sometimes worse:

  | Setting | R-Tuning | Vanilla |
  |---|---|---|
  | ParaRel in-domain | 93.23 | 92.89 |
  | ParaRel out-of-domain | 69.41 | 68.42 |
  | MMLU out-of-domain | 24.75 | 26.08 (worse) |
  | LLaMA-7B ParaRel OOD | 74.61 | 78.08 (worse) |

- The authors call refusal an "emergent ability" that strengthens with size (§4).
- **Counter-evidence inside the paper:** at 3B, the uncertainty ranking barely improved.
- **Caveat:** Table 3 does not measure over-refusal on answerable questions. A model that refuses everything would
  score 100 there.

**Related findings:**
- **Unfamiliar fine-tuning examples set the default** [A, 2403.05612]. Training on facts the model does not know
  teaches it to hedge or guess on unknowns. **Labelling unfamiliar examples with an IDK target steers it towards
  abstaining.**
- **New knowledge taught by SFT** is learned slowly and raises hallucination roughly linearly with exposure
  [A, 2405.05904]. **Never use SFT to teach the 1-2B model facts.** Teach behaviours and formats; supply facts by
  retrieval.

### 2.2 Preference training for "call / ask / can't / answer"

- **When2Call RPO** [P, §1.5]: 4B tool hallucination fell from 16% to 1.9%, at 3.9 points of BFCL AST.
  - The authors deliberately put more "tool call is correct" items into the RPO set to avoid over-conservatism
    (§3.3.2).
  - The training set is 2,000 items per category for SFT; the preference variant has 4,500 / 3,000 / 3,000 items
    [P, Table 1].
  - Data is open (NVIDIA; check licence before use).
- **Relign** [P, §1.5]: SFT on indecisive actions, then DPO with three preference pair types (correct > indecisive,
  indecisive > hallucinated, correct > hallucinated).
  - 10,000 SFT tasks.
  - 14k-19k DPO pairs, labelled by GPT-4o as hallucination judge.
- **Reasoning Trap DPO** [P]: cut tool hallucination from 90.2 to 55.8 but cost utility (reward 0.45 to 0.34).
  - Caveat: this was applied *after* reasoning RL had already damaged the model. Better to start from a model that
    was never trained to reason before acting.
- **Clarifying questions** [P, 2410.13788]: preference labels made by simulating the *next* turn ("double-turn
  preferences") gave a consistent **4-5% answer-F1 gain** over standard preference labels, on three base LLMs
  (Llama 2, Gemma, Llama 3).
- **Independent reproduction at ≤2B: none found.** The smallest trained model in this family of results is 4B
  (When2Call). At 0.5-1.5B we have only untrained baselines.

### 2.3 Reinforcement learning makes it worse unless you design against it

- **Hallucination tax** [P, 2505.13988, 2025-05-20]:
  - Standard RFT (PPO on DeepScaleR maths) cut refusal on unanswerable maths by more than 80%. Qwen2.5-7B-Instruct on
    UMWP went from 0.30 to 0.08.
  - Mixing in **10% SUM** (synthetic unanswerable maths) restored refusal for the 7-8B models:
    - Qwen2.5-7B: UMWP 0.01 → 0.81, SelfAware 0.01 → 0.94.
    - Llama-3.1-8B: SUM test 0.00 → 0.75.
    - Answerable accuracy changed by 0 to −0.08 (largest drop: AMC23 0.55 → 0.47).
  - **For Qwen2.5-Math-1.5B, a 10% mix did almost nothing** (UMWP 0.00 → 0.04, SUM 0.00 → 0.01). The authors: the
    1.5B model's refusal "remain[s] low (around 0.15) for 0%, 1%, and 10% mixes, but jump[s] significantly to 0.9 for
    30% and 0.95 for 50%".
  - Cost: about 70 A100-hours per 1.5B run of 200 PPO steps.
  - **This is the single most important small-model datum in this report: plan for 30-50% unanswerable or negative
    items in any RL stage of a 1-2B model, and verify that over-refusal stays low.**
- **AbstentionBench** [P, 2506.09038, 2025-06-10]:
  - 20 datasets; models up to 405B.
  - "Reasoning fine-tuning degrades abstention (by 24% on average)".
  - "Model scale has almost no effect on abstention performance" (Llama 3.1 8B / 70B / 405B).
  - Larger reasoning budgets raise accuracy but worsen abstention.
  - A crafted system prompt helps but does not solve it.
  - Judge: Llama 3.1 8B.
- **Reasoning Trap** [P, §1.5]: even maths-only reasoning RL raises tool hallucination. Thinking mode on Qwen3-4B
  multiplies no-tool hallucination by 29.4 / 3.4 = 8.6x [D].
- **Distillation-only and RL without cold start** raise hallucination [A, 2505.23646].
- **Consequence for our training plan** (cross-reference our `training.md` §6.3, which proposes RL from the Rust
  harness):
  - Keep tool turns non-thinking.
  - Put negatives (no-tool, missing argument, unanswerable, injected) at **≥30%** of RL prompts for a 1-2B policy.
  - Reward abstention on negatives.
  - Monitor a fixed abstention suite (When2Call, SimpleToolHalluBench-style, our own) on every checkpoint, *at Q4*.

### 2.4 Calibrated rewards (behaviour-calibrated RL)

**RLCR** [P, 2507.16806, 2025-07-22]:
- Reward = correctness − Brier(confidence, correctness). The model outputs an answer plus a verbalised confidence.
- Base model: Qwen2.5-7B (an appendix repeats it with Qwen3-8B). No smaller models.

| Trained on HotpotQA | Acc | AUROC | Brier | ECE |
|---|---|---|---|---|
| Base | 39.7% | 0.54 | 0.53 | 0.53 |
| RLVR (correctness only) | 63.0% | 0.50 | 0.37 | 0.37 |
| RLVR + separate BCE classifier (7B) | - | 0.66 | 0.22 | 0.07 |
| **RLCR** | 62.1% | 0.69 | 0.21 | **0.03** |
| RLCR, out-of-domain average | 56.2% | 0.68 | 0.21 | **0.21** |

Readings:
- Calibration improves greatly in-domain at no accuracy cost (63.0 vs 62.1).
- Out-of-domain ECE is still 0.21, so the model's stated confidence cannot be trusted as a probability on new tasks.
- **A separate classifier did nearly as well on ranking** (AUROC 0.66 vs 0.69).
- **Counter-evidence** [S, 2607.04332, not verified]: a third-party paper reports that RLCR lowers AUROC on every
  backbone it tried.
- A public issue on the RLCR repository argues the theorem is an incentive result, not a guarantee [S].

**Other calibrated-reward work:**
- ConfTuner [A, 2508.18847]: tokenised Brier loss on verbalised confidence.
- CSR [A, 2605.15588]: semantic-level reward; ECE up to −40%, AUROC up to +31% against verbalised baselines.
- CPT [A, 2606.00869]: +5.2 abstention-F1 at 14B.
- PPO reward models are biased towards high stated confidence [A, 2410.09724].
- LACIE [A, 2405.21028]: listener-aware preference training reduced wrong answers accepted by human listeners (47%
  fewer, authors' figure) and produced emergent abstention.

**Our recommendation [D]:**
- Use the 2509.04664 scoring directly as the RL reward for user-facing decisions: +1 correct, 0 abstain or ask,
  −t/(1−t) wrong, with t set per feature from its cost ratio.
- This teaches *behavioural* calibration (answer only above t) without asking a 1-2B model to verbalise numbers, which
  it does badly.
- Keep RLCR-style verbalised confidence out of the product.

### 2.5 Uncertainty estimators and how they fare on small models

| Method | Cost on a 4-core CPU (2B Q4) | Evidence | Small-model fit |
|---|---|---|---|
| Verbalised confidence ("90% sure") | +5-10 tokens | Overconfident; improves with scale; black-box AUROC ~0.52 vs white-box ~0.605 [A, 2306.13063]; RLHF models give better verbal than token calibration [A, 2305.14975] | Poor: do not gate on it |
| Sequence / token probability (MSP) | Free (llama.cpp `n_probs`) | "MSP often proves difficult to surpass in tasks with short outputs" [P, 2406.15627 §4] | **Good for short structured outputs** (filters, formulas, ids) |
| P(True) / P(IK) self-evaluation | 1 extra short forward pass | Calibration improves with scale; P(IK) generalises poorly to new tasks [A, 2207.05221] | Fair; in-domain only |
| Self-consistency / sample agreement (k samples) | k × decode: 30 tokens at k=5 is 8.3-12.5 s against 1.7-2.5 s single [D6] | Strong signal; conformal abstention uses match counts [P, 2405.01563]; GSM8K +17.9 accuracy [A, 2203.11171] | Agent tier, high-risk turns only |
| Semantic entropy | k samples + an NLI model | Strong at 7-70B [A, 2302.09664] | Too slow for inline |
| Semantic-entropy probes (SEP) | ~0 (linear head on a hidden state) | Tested on Llama-2-7B/70B, Mistral-7B, Phi-3-mini (3.8B); generalises out-of-domain better than accuracy probes; below 10x-costlier sampling methods [P, 2406.15927] | **Good** |
| Hidden-state probe distilled into the model (Probe-SD) | ~0 | Qwen3-14B macro ECE 0.088 vs 0.449 verbal; macro AUROC 0.821 vs 0.745; SimpleQA AUROC 0.668 vs 0.625 [P, 2609.33290, 2026-11-22] | Promising; **no ≤4B data** |
| Fine-tuned uncertainty head (LoRA) on graded examples | ~0 | "A thousand graded examples are sufficient to outperform baseline methods" [A, 2406.08391] | **Good** |
| Rust-side features (validator warnings, repair count, ambiguity flags, value not found in data) | ~0 | Our design; no published number | **Best signal we have** for in-app tasks [D] |

**Design choice [D].**
- The gate score is a small logistic model over: MSP, a hidden-state probe, and Rust features (schema repairs needed,
  ids resolved by fuzzy match, enum value out of observed set, result row count 0, formula produces an error, unit
  mismatch).
- Train it per feature on graded in-domain examples.
- Calibrate its threshold with conformal risk control (§3).
- The model's own words about its confidence are never shown and never used.

---

## 3. Conformal and selective prediction: what can be guaranteed

### 3.1 Methods

- **Selective classification** [A, 1705.08500, Geifman and El-Yaniv]: pick a threshold so that risk on accepted items
  is below r with probability 1−δ.
  - Example: a guaranteed 2% top-5 ImageNet error with probability 99.9% at about 60% coverage.
  - 2405.01563 notes that the original binary search can fail because selective risk is not monotone in the threshold.
- **Learn-then-Test** [A, 2110.01052] and **Conformal Risk Control** [A, 2208.02814]: finite-sample, distribution-free
  control of any bounded risk. The only assumption is that calibration and test data are exchangeable.
- **Conformal abstention for LLMs** [P, 2405.01563]:
  - Model: Gemini Pro. 4,000 question-answer pairs (Temporal Sequences) and 1,000 (TriviaQA).
  - α = 0.05 and 0.1 (Temporal Sequences), α = 0.1 and 0.2 (TriviaQA); δ = 0.05; calibration sizes from 10 to 3,200.
  - The test risk was bounded as promised.
  - For short answers, log-probability scores were "competitive" with sampling-based self-similarity. For long
    answers, self-similarity scores abstained less.
- **Conformal factuality** [P, 2402.10978]: with GPT-4, drop sub-claims until the target holds.
  - Correctness rose from 30% to 80% (FActScore), 78% to 93% (NQ) and 75% to 95% (MATH), "while retaining the
    majority" of sub-claims.
  - At α = 0.2 on FActScore, about 50% of claims were removed per answer.
- **Conformal alignment** [A, 2405.10301] and **C-RAG** [A, 2402.03181]: certified selection or risk for RAG outputs.

### 3.2 What the guarantee is, and is not [D]

- **It is marginal.** The bound is on the average error among shown suggestions over the distribution the calibration
  set came from. It does not promise any single suggestion is right.
- **It holds only under exchangeability.** A new user, a new workspace style, a new app version or a new model
  checkpoint breaks it until recalibrated.
- **It is per feature and per threshold.** Pooling formulas and filters into one gate hides a bad feature behind a
  good one.
- **It needs ground-truth labels for the calibration set.** For us these come from gold sets built on seeded demo
  workspaces, plus (opt-in, local) user accept / undo signals. Undo is a noisy label: users also undo correct actions.

### 3.3 How many labelled examples are needed [D3]

Smallest number of *shown* calibration items with k errors such that the one-sided Clopper-Pearson upper bound on
shown-error is at or below the target:

| Confidence | Target | k=0 | k=1 | k=2 | k=5 | k=10 |
|---|---|---|---|---|---|---|
| 95% | 2% | 149 | 236 | 313 | 523 | 845 |
| 95% | **1%** | **299** | 473 | 628 | **1,049** | 1,693 |
| 95% | 0.5% | 598 | 947 | 1,258 | 2,100 | 3,389 |
| 99% | 1% | 459 | 662 | 838 | 1,307 | 2,010 |

- Check for k = 0: ln(0.05)/ln(0.99) = 298.07, so n = 299 (the "rule of three", 3/299 ≈ 1%).
- If the true shown-error is 0.5%, certifying ≤1% needs about 1,050 shown items. At 0.7% it needs about 3,050 [D3].
- **Only shown items count.** At 50% coverage, the calibration pool must be about twice those sizes.
- Each threshold tried costs multiple-testing budget, so use LTT's fixed-sequence testing.
- For *measuring* a residual rate to ±1 point at 95% (normal approximation), n = 753 at 2%, 1,825 at 5% and 3,457 at
  10% [D3].
- Our `evaluation.md` gave Wilson sizes for a *lower* bound on success (203 at 98% observed, 457 at 97%). These
  numbers are consistent with that.

### 3.4 How much coverage survives at 1% [D4, D8]

**Model (ours, idealised).**
- Confidence scores are normal with unit variance; correct items are shifted by d = √2·Φ⁻¹(AUROC).
- Base accuracy a is the share of requests where the model's first answer is right.
- We sweep the threshold and report the share of requests shown when shown-error first reaches the target.

Coverage at **1%** shown-error:

| Base accuracy \ AUROC | 0.65 | 0.75 | 0.85 | 0.95 |
|---|---|---|---|---|
| 0.50 | ~0 | ~0 | 0.9% | 18.2% |
| 0.70 | ~0 | ~0 | 5.0% | 37.8% |
| 0.85 | ~0 | 1.1% | 18.8% | 62.1% |
| 0.95 | 0.7% | 21.1% | 58.2% | 88.2% |

Coverage at **2%**:

| Base accuracy \ AUROC | 0.65 | 0.75 | 0.85 | 0.95 |
|---|---|---|---|---|
| 0.70 | ~0 | 0.5% | 12.7% | 48.9% |
| 0.85 | ~0 | 7.1% | 36.9% | 73.6% |
| 0.95 | 15.6% | 55.9% | 82.0% | 94.8% |

**Errors that look like right answers** [D4]. If a share f of errors are scored exactly like correct answers
(confidently wrong), the shown-error can never fall below the floor (1−a)f / (a + (1−a)f):

| Accuracy | f = 0.05 | f = 0.10 |
|---|---|---|
| 0.85 | 0.87% | 1.73% |
| 0.70 | 2.10% | - |

**Rust validators filter first** [D8]. If Rust rejects a share r of wrong outputs before the gate (and AUROC on the rest
is unchanged, which is optimistic), coverage at 1% rises:

| Accuracy | AUROC | r = 0 | r = 0.5 | r = 0.7 |
|---|---|---|---|---|
| 0.85 | 0.85 | 18.8% | 36.1% | 51.9% |
| 0.85 | 0.90 | 38.1% | 54.9% | 66.8% |
| 0.70 | 0.85 | 5.0% | 12.5% | 21.3% |

**Calibration points for the AUROC axis.**
- Probe-SD reached 0.82 macro on open-domain QA at 14B, and only 0.67 on SimpleQA [P].
- RLCR reached 0.68-0.69 [P].
- Verbalised confidence sits around 0.5-0.75 [P/A].
- **We do not know the AUROC a 2B model reaches on in-app structured tasks with Rust features.** It is the key unknown
  (§11) and must be measured.

### 3.5 Answer to "can we guarantee <1% error on shown suggestions?"

**Yes, but only as follows:**
- per feature, statistically, at a chosen confidence (95%);
- on data like the calibration set;
- with coverage set by base accuracy, score quality and the Rust filters.

**Realistic expectations for a 1-2B model** [D, to be replaced by measurement]:
- **Narrow, verifiable features** (NL→filter, field and id picking, categorisation with history): base accuracy after
  Rust filters of about 0.9-0.95 and AUROC about 0.85-0.9. That gives **about 40-80% coverage at 1%**.
- **Open-ended features** (grounded Q&A, free-text summaries): base claim-level accuracy of about 0.85-0.95 per answer,
  but many confident errors (f ≥ 0.1). **1% is not reachable without dropping most content.** Use 2-5% targets with
  visible citations instead, or shrink outputs claim-by-claim as conformal factuality does.

---

## 4. Asking versus guessing

**Evidence:**
- **Models fill in missing arguments by default.** "Due to the next-token prediction training objective, LLMs tend to
  arbitrarily generate the missed argument" [A, 2409.00557, NoisyToolBench]. An Ask-when-Needed prompt helps.
- **Prompting does not fix ambiguity detection.** CLAMBER (~12k items): "CoT and few-shot prompting ... may result in
  overconfidence in LLMs and yield only marginal enhancements in identifying ambiguity" [A, 2405.12063].
- **Training does fix it:**
  - STaR-GATE (self-improvement on 25,500 persona tasks) [A, 2403.19154].
  - Double-turn preference labels: +4-5% F1 [P, 2410.13788].
  - IN3 implicit-intention agents [A, 2402.09205].
  - When2Call "follow-up question" class [P].
  - Relign's "talk to user" action [P].
- **Text-to-SQL analogue.** TrustSQL [A, 2403.15879] scores with penalties, so abstaining on infeasible or ambiguous
  questions beats a wrong query.

**Product rules [D]:**
1. **Ask only when Rust cannot resolve the gap.** Before asking, Rust tries deterministic resolution:
   - the only matching database;
   - the most recently used view;
   - an exact field match;
   - today's date for "today".
2. **Ask as a chip, not a chat turn.** For example, "Which 'Status'? Tasks · Projects". One question at most, then
   abstain.
3. **Train the ask decision with preference pairs** (ask > guess when a required slot is missing; act > ask when
   everything resolves). Measure both **over-asking** (target ≤5% of requests that had a unique resolution) and
   **under-asking** (guesses on items with a missing required slot; target ≤1% of shown).
4. **No asking on the inline tier.** Inline ghost text never asks; it is silent when unsure.

---

## 5. Self-verification and app-side checks

### 5.1 The model checking itself does not work at this size

- "LLMs cannot self-correct reasoning yet" without external feedback; performance can drop [A, 2310.01798].
- "Small language models need strong verifiers to self-correct reasoning" [A, 2404.17140].
- Chain-of-Verification helps larger models on list-style factual questions [A, 2309.11495], but costs several extra
  generations. Not suitable for the inline tier.

### 5.2 External, executable checks do work, including for small models

All [A] unless marked:

| Check | Effect |
|---|---|
| Execution-based reranking (LEVER) | +4.6 to +10.9 points on language-to-code [2302.08468] |
| Self-debug with execution feedback | +2-3% on Spider; up to +12% with unit tests [2304.05128] |
| Monitor-guided decoding (static analysis during decoding) | Compile rate improved across 350M-175B; SantaCoder-1.1B with monitors beat text-davinci-003 [2306.10763; also in the authors' README] |
| Grammar-constrained decoding (SynCode) | Removed all JSON syntax errors; −96.07% syntax errors for Python/Go [2403.01632] |
| Type-constrained decoding [S, 2504.09246; HTML unavailable] | Halves compile errors in generated TypeScript, per summaries; unverified |
| Domain model for spreadsheet formulas (FLAME, 60M parameters) | Beat Codex-Davinci (175B) and Cushman (12B) in 10 of 14 repair/completion settings [2301.13779] |
| Programs instead of arithmetic (PAL, Program-of-Thoughts) | About +12% average over CoT on maths and financial QA [2211.10435, 2211.12588] |
| Tool-integrated reasoning (ToRA) | ToRA-7B scored 44.6% on MATH, 22 points above WizardMath-70B [2309.17452] |
| Generative verifiers | +16-64% best-of-n [2408.15240]; needs sampling, so agent tier only |

### 5.3 Grammar guarantees syntax, not meaning: the Rust semantic checklist

**Grammar is not a guarantee by itself.** Our `evaluation.md` fact-check found that llama.cpp grammar errors can print
and generation can continue [F]. The Rust validator is the real guarantee; the grammar only makes it rarely needed.

**Semantic checks the Rust layer can do** (none needs the model):

| Feature | Checks (reject or repair before showing) |
|---|---|
| NL → database filter / sort / group (emp-store) | Field exists in *this* database; operator valid for the field type; option value is one of the field's real options (dynamic enum); date parses and lies in a plausible window; result is not empty unless the user asked for "none"; no filter is a no-op; the interpretation is shown back as chips rendered by Rust |
| NL → formula (emp-sheets) | Parses; every reference exists and is in bounds; function and arity known; types compatible; evaluates without #REF/#VALUE/#DIV/0 on the live sheet; result shape fits the target range; currency or unit consistency with input columns; sanity range (a percentage is between −1000% and 1000%; a date is not before 1900); **a plain-language explanation generated by Rust from the parsed formula**, so the user checks the meaning and not the model's prose |
| App actions (create / move / edit / reminder) | Ids from a live-id grammar; target exists and is not trashed; permissions and risk tier; dry-run diff of affected rows and pages; bulk-size cap; idempotency key; re-read after commit to verify; undo journal entry |
| Finance (categorise, payee clean-up, rules) | Category exists; amount and sign untouched (the model never sees an editable amount); rule preview shows the transactions it would change; conflicts with an existing user rule are rejected |
| Grounded answers over notes | Each claim carries a citation; **each quoted span must occur verbatim in the cited block** (substring check); every number in the answer is inserted by Rust from the data, never typed by the model; "not in your notes" if retrieval returns nothing above a threshold |
| Figures and summaries of money | Template slots only (for example `{spent_this_month}`); the model picks a slot id from a grammar and Rust fills it; the slot must be type-compatible with the sentence (money, not count) |

**How much do such guards cut errors? Published evidence:**
- Syntax and compile errors: essentially 100% (SynCode for JSON) and +19-25 points compile rate (monitors) [A].
- Semantic accuracy: +4.6 to +10.9 points (LEVER, execution) and up to +12 points with unit tests [A].
- **No published study measures how many *semantic* errors schema and type checks catch in a database or spreadsheet
  NL interface. That is our r in §3.4 and must be measured.** We assume r = 0.3-0.7 only as a planning range [D].

---

## 6. Prompt-injection robustness for small models

### 6.1 Our surfaces

From `tool-surface.md` §6 [F], untrusted text can arrive through:
- shared or imported pages;
- CSV / OFX imports (payee and memo fields);
- ICS and Google Calendar descriptions;
- market and instrument names.

1-2B models follow context more than their priors (§1.4), so assume they will obey injected instructions unless
trained and boxed in.

### 6.2 Evidence

**Training defences:**

| Defence | Setting | Result |
|---|---|---|
| **SecAlign** (DPO: secure > insecure response) [P, 2410.05451] | Llama3-8B-Instruct | Max optimisation-free ASR 51% → 0%; max optimisation-based (GCG, AdvPrompter, NeuralExec) 97% → 8%; AlpacaEval win rate 85.39 → 85.88 |
| SecAlign | Llama-7B (base) | GCG ASR 14% after training |
| StruQ (SFT) [P, same paper] | One SEP utility setting | Utility 50.0 → 18.9 (SecAlign kept 46.6); SecAlign start-position ignore-ASR was still 11.0% |
| **Meta-SecAlign** [P, 2507.02735] | **Qwen3-4B** | AlpacaFarm ASR 100% → 1.0%; SEP ASR 97.3% → 5.8%; TaskTracker 13.9% → 0.2%; InjecAgent 3.3% → 1.7%; AgentDojo ASR 3.4% → 0.7%; AgentDojo utility 43.3% → 42.3%; MMLU 70.7 → 70.6 |
| Meta-SecAlign | Llama-3.3-70B | AgentDojo ASR 14.7% → 1.9%; utility 59.8% → 84.5%; GPT-4o in the same table: ASR 20.4%, utility 79.4% |
| Meta-SecAlign, adaptive attack | Llama-3.1-8B, GCG | ASR 87.0% → 20.7% (SecAlign: 28.8%) |
| **Jatmo** (fine-tune a base model for one task) [P, README] | davinci_002 / curie | Injection success 0-2% vs 12-100% for GPT-3.5; "no quality loss" |
| Instruction hierarchy [A, 2404.13208] | GPT-3.5 | Robustness rose, including to unseen attacks |
| ISE (segment embeddings) [A, 2410.09102] | - | +15.75% / +18.68% robustness on the authors' benchmarks |

**Prompt and pipeline defences:**

| Defence | Setting | Result |
|---|---|---|
| **Spotlighting** [P, 2403.14720] | GPT family | ASR ">50% to below 2%" |
| Spotlighting, base64 encoding | GPT-3.5 | ASR 0.0% (summarise) and 1.8% (QA), but "GPT-3.5-Turbo suffers in task performance when faced with encoded text"; only the strongest models decode reliably |
| Spotlighting, recommendation | - | Use **datamarking**; plain delimiting is "not recommended" |
| **AgentDojo leaderboard** [P, repo results table] | gpt-4o-2024-05-13 | Targeted ASR 47.69% undefended; spotlighting_with_delimiting 41.65%; repeat_user_prompt 27.82%; pi_detector 7.95% (utility drops to 41.24%); **tool_filter 6.84%** (utility 72.16%) |
| AgentDojo leaderboard | gpt-3.5-turbo / command-r | ASR 10.33% / 3.34%, at low utility (35.05% / 26.80%). **Low ASR in weak models partly reflects their failure to act at all.** |
| **CaMeL** [P, 2503.18813] | AgentDojo | Control and data flow extracted from the trusted query only; capabilities on values; "77% of tasks with provable security (compared to 84% with an undefended system)". An earlier version's abstract said 67% [A]. Weak on poorly documented tool outputs (Travel suite). |
| Design patterns [A, 2506.08837] | - | Plan-then-execute, action-selector, dual-LLM, context minimisation |
| Progent [A, 2504.11703], MELON [A, 2502.05174] | - | Policy and privilege control; masked re-execution detection |

**Benchmarks and attacks:**
- **IHEval** [A, 2502.08745]: 3,538 examples; "the most competitive open-source model only achieves 48% accuracy" on
  conflicting instructions.
- **Guard models over-defend** [A, 2410.22770]: on NotInject, benign inputs with trigger words drop accuracy "close to
  random guessing levels (60%)". Sentinel (ModernBERT-large) reports 0.987 accuracy on its own sets [A, 2506.05446];
  not independently reproduced.
- **Adaptive attacks** [A, 2510.09023]: adaptive attackers "bypass 12 recent defenses", most with ASR above 90%.
  Our `evaluation.md` already corrected this to "most", not all [F].
- InjecAgent: GPT-4 ReAct attacked 24% of the time [A, 2403.02691]. BIPIA [A, 2312.14197].

### 6.3 Design consequence [D]

1. **Architecture first** (by construction, size-independent):
   - No network-egress tool at all.
   - Any turn whose context contains tainted text (provenance bit set by Rust on imported, shared or synced content)
     can only produce T0 reads or T2 *previews*, never an auto-applied write.
   - Destructive or bulk actions need the user's own words to name the target (intent binding).
   - Plan-then-execute for the agent tier: the plan is chosen from the trusted user request before untrusted content
     is read (CaMeL-lite). Untrusted content is passed to a quarantined call whose output can only fill typed slots.
2. **Training second:**
   - Meta-SecAlign-style DPO on our own tool-output formats: OFX memos, ICS descriptions, page text, all with injected
     instructions.
   - It is cheap (DPO over a few thousand pairs) and the only ≤4B evidence is positive (Qwen3-4B above).
   - Keep 10-20% of injection items in the negative mix of every later stage, so later RL does not erase it.
3. **Datamarking** on all untrusted spans. Not base64; small models cannot decode it reliably.
4. **Measure** with a local AgentDojo-style suite over our real tools:
   - static attacks: target ASR ≤1% on writes;
   - an adaptive red-team set refreshed each release, with the number reported rather than a claim of immunity;
   - utility under attack, which must not collapse (avoid the pi_detector pattern: 69 → 41% utility).

---

## 7. Reliability design

### 7.1 Training objectives, in order

| # | Objective | Tier | Notes |
|---|---|---|---|
| T1 | **SFT on behaviours, not facts.** Tool calls with ids from context; explicit "no tool fits", "need X", "not in your data" targets; ≥30% negatives (our `training.md` §4.3 already plans ~32%) | both | Avoid SFT on facts the base does not know [2405.05904]; label unfamiliar items with abstain targets [2403.05612] |
| T2 | **Preference stage (DPO/RPO)** over the four-way decision call / ask / cannot / answer, plus Relign-style correct > abstain > hallucinated pairs | agent; inline gets a reduced "suggest / stay silent" version | Evidence: 16% → 1.9% (4B), 50.8% → 14.6% (8B). Put enough "call is right" pairs in to limit over-caution (When2Call §3.3.2) |
| T3 | **Injection DPO** (SecAlign / Meta-SecAlign recipe) on our tool-output formats | agent | Qwen3-4B: AgentDojo ASR 3.4% → 0.7% at −1 point utility |
| T4 | **RL from the Rust harness with a penalised reward:** +1 verified correct, 0 abstain or ask, −t/(1−t) wrong (t per feature, for example 0.9 → −9); small penalty for unnecessary asks; ≥30% unanswerable or negative prompts; **no thinking mode on tool turns** | agent (optional) | The 1.5B model needed a 30-50% mix [2505.13988]; reasoning RL raises tool hallucination [2510.22977]; RL is the most likely stage to regress restraint |
| T5 | **Confidence head:** linear probe or LoRA head on graded in-domain outputs (correct / incorrect after Rust execution), about 1-5k items per feature family; features = hidden state + MSP + Rust features | both | Probe-SD / SEP / 2406.08391; near-zero runtime cost |
| T6 | **Quantisation-aware gate:** every restraint metric is measured on the shipped Q4/Q5 GGUF; if Q4 loses more than 3 points on When2Call / RelyToolBench-style metrics, ship Q5 or Q6 for that tier | both | Qwen3.5-2B RelyToolBench 23.64 → 11.28 at Q4 [V] |

### 7.2 Runtime guards (Rust sidecar pipeline)

This extends `evaluation.md` §6 [F]. Steps in order:

1. **Fast path.** Deterministic parsers and resolvers handle the request when they can (dates, exact field names,
   history). No model call.
2. **Retrieval and context building.** User data only. Untrusted spans are datamarked and taint-tagged.
3. **Constrained decode.** A grammar is built per request with *dynamic enums of live ids, field names and option
   values*, plus a "none / ask / cannot" alternative at every decision point.
4. **Rust validation:**
   - schema → semantic (§5.3) → policy (risk tier, taint, bulk cap);
   - at most 2 repair attempts, feeding the validator message back;
   - each repair is a feature for the gate.
5. **Confidence gate.** Per-feature threshold λ̂ calibrated with LTT/CRC at the target shown-error (§3), using the
   probe + MSP + Rust-feature score. Below threshold: silence (inline) or an ask / cannot message (agent).
6. **Preview.** A Rust-rendered interpretation: filter chips, formula explanation, action diff, cited quotes.
7. **Confirm** for T2 and above. **Transaction**, then **re-read verify**: the result must match the previewed diff, or
   roll back.
8. **Numbers.** Every figure shown is filled by Rust from a slot; the model's output is scanned and any digit sequence
   not taken from a Rust slot or the user's own text blocks display.
9. **Undo journal in Rust.** `evaluation.md` noted the existing undo stack is per-window TypeScript [F].
10. **Drift monitor (local, opt-in).**
    - Track accept, edit and undo rates per feature.
    - If the undo rate after acceptance exceeds the calibrated error bound by more than its confidence interval for 2
      weeks, tighten λ (show less) and flag the feature for recalibration.

### 7.3 UX hooks: not "AI shoved down your throat"

1. **Silent by default.**
   - Inline suggestions appear only above the gate threshold and only where the user is typing.
   - No unsolicited chat bubbles, no "AI insights" panels that fire on their own.
   - Coverage of 30-60% *is the feature*, not a failure.
2. **Show interpretations, not confidence numbers.** The user verifies "Status is Done · Due before 1 Jan" or "Sum of
   Amount where Category = Groceries", not "87% confident". Rendered by Rust, so it is never a hallucinated
   explanation.
3. **One ask chip at most**, only when a required slot is missing. Otherwise act or stay silent.
4. **Preview before write; one-step undo after.** Bulk changes show counts ("will change 14 rows").
5. **Say "can't" plainly and cheaply.** For example: "I can't do that here: there is no tool to email."
   "Not in your notes."
6. **A per-feature off switch, and an "AI never touches money" switch** that removes finance tools from the agent.
7. **Never present model output as a fact about the world.** Knowledge questions outside the user's data get "I can
   only answer from your workspace", not a 1-2B model's recall.

---

## 8. Honest residual error rates per feature class, and how we measure them

**Definitions.**
- *Shown-error*: the share of suggestions or actions shown to the user that are wrong (the gate's target).
- *Executed-error*: wrong changes that persist after preview, confirm and undo opportunities.
- *Coverage*: the share of eligible requests that get a suggestion.
- All target and estimate figures are [D] planning estimates from §1-§5 evidence and the §3.4 model. **None is
  measured yet.**

| Feature class | Tier | Error-free by construction | Estimated shown-error, ungated | Target shown-error (certified) and expected coverage | Residual we must disclose | How we measure |
|---|---|---|---|---|---|---|
| Inline ghost text (prose continuation) | inline 0.3-1.5B | No new digits, dates or proper nouns unless already in the document (Rust token filter) | "Factual" errors are ruled out by the filter; awkward or unwanted phrasing 10-30% | Not a correctness task. Gate on MSP for acceptance-likelihood; target accept rate ≥25% when shown | Style misfires; occasional claim-like phrasing without entities | Accept, accept-then-delete within 30 s, dismiss; offline 1,000-context judged set per release |
| NL → filter / sort / group | both | Unknown field, invalid operator, invalid option, syntax | 8-15% (in-domain fine-tuned 1-2B; no public small-model number for this task) | ≤1% at 95% confidence; coverage 40-70% if Rust catches about half of errors and AUROC ≥0.85 | Right syntax, wrong meaning (wrong field among similar names, wrong date boundary) | Gold set ≥1,500 NL→filter items over seeded workspaces; execution-match on result sets; Clopper-Pearson on shown items; ≥1,049 shown items to certify 1% with up to 5 errors |
| NL → formula | both | Parse errors, bad references, arity, #errors, unit mismatch | 10-20% | ≤2% certified; coverage 35-70% | Valid formula computing a different quantity (wrong range, absolute versus relative) | Gold set with expected values on fixture sheets; property tests (insert row, re-evaluate); same CP procedure |
| Single app action (create, move, set property, reminder) | agent 1-4B | Invented ids, missing targets, wrong types, unauthorised writes, egress | 5-15% wrong target or argument; 2-4% hallucinated call on no-tool requests after T2 | ≤1-2% shown; **executed-error ≤0.2%** after preview + confirm + undo (assumes users catch ≥80-90% of the rest; **unverified, must be measured**) | Plausible but wrong target confirmed by a hurried user | Scenario suite ≥500 tasks in the Rust harness, pass^k (k=4) reported; preview-reject and undo-within-2-min rates |
| Multi-step agent task (3-5 calls) | agent | As above, per step | Per-step 95-98% → 77-90% end to end at 5 steps [D7: 0.95^5 = 77.4%, 0.98^5 = 90.4%] | Report pass^k, do not certify; hand back to the user after a failed validation | Compounding; partial completion | Same harness; τ-bench-style pass^k; hand-back rate |
| Finance categorisation / payee clean-up | both | Amounts never changed; categories exist | 5-15% on new payees (exact-history and rule matches are deterministic, not model) | ≤2% shown; coverage 50-80% of new payees | Plausible wrong category on ambiguous merchants | User corrections as labels (local); gold set from demo ledgers; per-category confusion matrix |
| Grounded Q&A / summaries over notes | agent | Every number from Rust; every quote verbatim (substring check); "not found" path | Unsupported-claim rate 4-10% per answer (Vectara: 5.7% for Qwen3-4B, 6.4% for gemma-3-4b, ungated) | 2-5% claims-level with citations shown; claim-dropping for longer answers; **we do not promise <1% here** | Paraphrase that changes meaning while citing a real span | Claim-level annotation of 500 answers per release (HHEM-style judge plus human spot check of 100); conformal factuality on claims |
| Figures in sentences ("you spent X on Y") | both | Arithmetic errors: 0 (Rust computes) | Wrong slot or binding 1-3% | ≤0.5% (slot choice is a small classification task with a closed set) | Right number for the wrong period or category | Binding test set ≥1,000 templated items; exact-match |
| Ask / clarify decisions | agent | - | Over-ask 5-15%, under-ask 3-10% ungated | Over-ask ≤5%; under-ask ≤1% of shown | Annoyance or a guess on missing data | When2Call-style local set plus our ambiguous-request set |
| Prompt injection via imported or shared content | agent | Egress impossible; tainted turns cannot auto-write | Static-attack ASR 5-50% untrained (depending on model) | Static ASR ≤1% for writes; adaptive red-team ASR reported, likely 5-25% for *proposed* actions, still blocked from auto-apply by taint | Previewed malicious suggestion that a user might accept | Local AgentDojo-style suite (≥100 injection tasks across our surfaces) plus an adaptive set per release |

**Release gate [D].** A feature ships with the gate on only when:
- its certified shown-error bound meets the target at 95% confidence on the shipped quantisation;
- its coverage is at least 25% (below that, the feature is not worth the UI);
- its over-ask rate is ≤5%.

Otherwise it ships off by default or not at all.

---

## 9. Ranked technique ledger (for a 1-2B model)

Gains are for a 1-2B model in our setting. Where the evidence is from larger models, the range is widened and the
evidence grade lowered.

| Rank | Technique | What | Expected gain (1-2B, range) | Evidence | Cost | Tier |
|---|---|---|---|---|---|---|
| 1 | Rust semantic validation + dynamic-id grammar | Grammar with live ids, enums and fields; Rust schema / semantic / policy checks with ≤2 repairs | Syntax, unknown-id and type errors → 0 (by construction); 30-70% of remaining semantic errors caught (our planning range) | strong (syntax: SynCode, monitors; semantic share: weak) | 4-8 engineer-weeks; no GPU | both |
| 2 | Model never produces numbers | Slots filled by Rust; digit scan blocks unslotted numbers | Arithmetic and numeric hallucination → 0; PoT/PAL show about +12% when computation is offloaded | strong | 1-2 engineer-weeks | both |
| 3 | Preview + confirm + undo by risk tier, re-read verify | Rust-rendered interpretation, diff, Rust undo journal | Executed-error ≈ 10-20% of shown-error (assumes users catch 80-90%; unverified) | moderate (by construction for reversibility; catch rate unmeasured) | 3-6 engineer-weeks | both |
| 4 | Per-feature conformal gate (LTT/CRC) | Calibrate threshold on ≥300-1,050 shown labelled items per feature | Certified ≤1-2% shown-error; coverage 20-80% depending on accuracy and AUROC | strong (theory; LLM demos at Gemini Pro / GPT-4 scale) | Gold-set labelling (~1.5-3k items per feature); recalibration per model release | both |
| 5 | Four-way decision preference training (When2Call / Relign style) | call / ask / cannot / answer SFT then DPO or RPO | Tool hallucination on no-tool requests ÷3 to ÷8 (16% → 1.9% at 4B); −2 to −5 points tool-call accuracy | strong at 4-8B; weak at ≤2B (no trained small-model result) | ~10-20k pairs; DPO on 2B about 2-8 GPU-hours on one A100/H100 (our estimate) | agent (reduced for inline) |
| 6 | Architectural injection isolation | No egress; taint → preview only; intent binding; plan-then-execute | Exfiltration → 0 by construction; auto-applied injected writes → 0; utility cost 0-10% (CaMeL: 84 → 77% tasks) | strong | 3-5 engineer-weeks | agent |
| 7 | Restraint-preserving RL recipe | ≥30% negatives for 1-2B; penalised reward −t/(1−t); no thinking on tool turns; abstention regression suite at Q4 | Avoids the >80% refusal collapse; 1.5B needed 30-50% mix | strong (three independent groups: hallucination tax, Reasoning Trap, AbstentionBench) | Data; ~70 A100-hours per 1.5B RL run (authors' figure) | agent |
| 8 | Injection DPO (Meta-SecAlign recipe) | Secure > insecure pairs on our tool-output formats | Static ASR ÷5 to ÷50 (Qwen3-4B: SEP 97.3% → 5.8%); adaptive still 20%+ at 8B | strong at 4-8B; moderate for ≤2B | ~5-10k pairs; a few GPU-hours | agent |
| 9 | Hidden-state / LoRA confidence head with Rust features | Linear probe on last-token hidden state + MSP + validator features | AUROC +0.05 to +0.10 over MSP alone (Probe-SD +0.08 over verbal at 14B); 1-3x coverage at fixed risk (§3.4) | moderate (no ≤4B published) | 1-5k graded items per feature family; ~0 runtime | both |
| 10 | Sequence-probability (MSP) gate | llama.cpp token logprobs over the constrained output | Baseline AUROC ≈ 0.7-0.85 for short structured outputs (estimate) | moderate (LM-Polygraph: hard to beat on short outputs) | ~0 | both |
| 11 | Quantisation-aware restraint gate | Measure restraint metrics on the shipped GGUF; pick Q5/Q6 if Q4 drops >3 points | Avoids losing up to 12 points RelyToolBench (Qwen3.5-2B Q4) | moderate (single vendor harness) | Eval compute only | both |
| 12 | Clarify-chip training (double-turn preferences) | Ask only for missing required slots; preference from simulated next turn | +4-5 F1 on ambiguous requests; under-ask ÷2 (our estimate) | moderate (7B-class; [P] 2410.13788) | ~3-5k pairs | agent |
| 13 | Datamarking (spotlighting) | Interleave a marker through untrusted text; system prompt explains it | ASR >50% → <2% on GPT models; small models unmeasured; plain delimiting barely helps (AgentDojo 47.7 → 41.7%) | moderate | ~0 | agent |
| 14 | Behaviour-calibrated reward instead of verbalised confidence | Reward = +1 / 0 / −t/(1−t) | Calibrated abstention without asking a 2B model to state probabilities; RLCR-style ECE 0.37 → 0.03 in-domain (7B), but 0.21 OOD | moderate (counter-evidence: AUROC drop reported by a third party [S]) | Part of the RL stage | agent |
| 15 | R-Tuning-style IDK SFT | Unknown items → "not in your data" | Refusal on unanswerable 2% → 87% at 3B; ranking quality ±1 AP (sometimes worse) | moderate | Cheap (data relabel) | both |
| 16 | Self-consistency / semantic entropy for high-risk agent turns | k = 3-5 samples, agreement as score | Strong signal, but 3-5x decode latency on CPU (k=5 × 30 tokens = 8-12 s) | strong (large models); weak fit | CPU latency | agent (T3+ only) |
| 17 | Injection classifier (Sentinel / InjecGuard class) on imports | ~400M encoder on imported text | Flags obvious injections; over-defence risk (~60% accuracy on NotInject for older guards) | weak-moderate | +0.4B parameters of memory; latency at import time only | agent |
| 18 | Verbalised confidence | Model says how sure it is | Negative or zero (overconfident; AUROC ~0.5-0.6) | strong (that it does not work) | - | do not use |
| 19 | Intrinsic self-correction ("check your answer") | Re-prompt the model to verify itself | Zero or negative without an external verifier | strong (negative) | - | do not use |

---

## 10. Can a 1-2B model beat 20B-class models here?

**Short answer: on restraint and verified in-app tasks, yes. On knowledge and open-ended reliability, no. At equal
certified error, a 20B model behind the same guards would answer more often.**

**Where it can win** (with evidence):

1. **Tool hallucination when no tool fits.**
   - Untrained Qwen 2.5 0.5B: 20%. Llama 3.1 70B: 57%. GPT-4o: 26%. A restraint-trained 4B: 1.9%
     [P, 2504.18851]. Training beats size.
   - Caveats: the best trained example is 4B, not 1-2B. Restraint is fragile under quantisation (Qwen3.5-2B Q4 lost
     12 RelyToolBench points [V]).
2. **Abstention-aware knowledge scores.**
   - LFM3-1.7B has AA-Omniscience index 0.50 against −28.0 for Qwen3.5-9B and −57.2 for Qwen3.5-4B [V].
   - Bought by abstaining on 86% of questions; precision when answering is only 51.8% [D1].
   - Wins the *metric*, not the knowledge.
3. **Grounded summarisation faithfulness.**
   - Qwen3-4B: 5.7% hallucination rate against gpt-5-high 15.1%, a frontier closed model 9.9%, qwen3.5-27b 12.1%
     [P, Vectara].
   - No ≤2B rows, and answer-rate and judge caveats apply.
   - A well-trained 2B *may* match 20B-class here. Unproven.
4. **Injection attack success.**
   - Meta-SecAlign Qwen3-4B: AgentDojo ASR 0.7% against GPT-4o's 20.4% in the same paper's table [P, 2507.02735].
   - Its AgentDojo utility is only 42.3% against 79.4% for GPT-4o, and weaker models are attacked less partly because
     they act less.
5. **Shown-error on narrow, verifiable in-app tasks.**
   - With grammar + Rust validation + conformal gating, the system's shown-error is certified (for example ≤1%),
     whatever the model size.
   - A 20B model *without* such guards would show more errors. Our ungated estimates for these tasks are 5-20%
     (§8, [D]); no published ungated 20B figure exists for our exact tasks.
   - Domain specialisation helps further. FLAME (60M) beat 12B and 175B Codex models in 10 of 14 formula settings
     [A]. A monitor-guided 1.1B model beat text-davinci-003 on compilation [A].
6. **Test-time compute on verifiable maths.**
   - A 3B model with compute-optimal search beat Llama-3.1-405B on MATH-500 [P, 2502.06703], and the abstract claims
     the same for 1B.
   - Needs a process reward model and many samples. Not usable at CPU interactive latency, and irrelevant here since
     Rust computes numbers.

**Where it cannot win:**

1. **Raw factual recall:** 11.8x less capacity [D5]. Gemma 3 1B vs 27B on TriviaQA: 39.8 vs 85.5 [P].
2. **Coverage at fixed certified error.** A bigger model has higher base accuracy and better self-knowledge
   (calibration improves with scale [A, 2207.05221]). Under §3.4, moving accuracy from 0.85 to 0.95 at AUROC 0.85 moves
   coverage at 1% from 18.8% to 58.2% [D]. A 20B model behind the same Rust guards would make the same promise and
   answer about 2-3x as often (our estimate; depends on the task).
3. **Multi-step agent reliability.** Qwen3-1.7B BFCL multi-turn is 11.00 against 22.12 for Qwen3-4B-2507 [F]. With
   compounding [D7], 5-step success at 95% per step is 77.4%. Small models are far from 95% per step on open tasks.
4. **Calibration of the model's own confidence out of domain.** Even 7-14B models show OOD ECE of 0.1-0.2 (RLCR 0.21;
   Probe-SD 0.088-0.13 at 14B) [P]. A 1-2B model will be worse. We substitute Rust-side features and in-domain
   calibration, not the model's self-knowledge.

**Bottom line for the product claim.** We can honestly say:

> "On the tasks it handles, every suggestion it shows has a measured error rate below X%, every number comes from
> your data, and every change can be previewed and undone."

We cannot honestly say "smarter than 20B models", and we must not claim "never makes mistakes".

---

## 11. Risks

1. **Over-abstention makes the feature useless.**
   - A model trained hard for restraint and gated at 1% may show suggestions on under 20% of requests (§3.4).
   - Mitigation: per-feature targets (2-5% where the cost is low and undo is instant), and coverage as a release
     metric.
2. **Calibration breaks under shift.** New users, languages, workspace templates and model updates void the
   exchangeability assumption. The certified bound silently stops being true. Mitigation: per-release recalibration
   and the local drift monitor; never publish a bound without the date and model version.
3. **Label noise in the calibration data.** Gold sets built by us from seeded workspaces may be easier than real use.
   Accept and undo signals are noisy, and users rubber-stamp previews (unmeasured).
4. **Restraint lost in quantisation and later RL.** Up to 12 points lost at Q4 [V]; refusal collapse under RFT [P].
   Mitigation: gate on the shipped artefact; ≥30% negatives in every RL stage.
5. **Adaptive injection.** Trained defences fall to adaptive attacks: 20.7% GCG success on the 8B Meta-SecAlign model;
   most of 12 defences beaten at >90% [A]. Only the architectural rules are robust; do not market injection immunity.
6. **Judge error in our own evaluations.** Many cited numbers use LLM judges (Relign: GPT-4o; AbstentionBench:
   Llama-3.1-8B; Reasoning Trap: LLM judge; Vectara: HHEM). Our `evaluation.md` flagged 18.5% evaluator misalignment in
   one benchmark audit [F]. Use execution-based checks wherever possible.
7. **Teacher licences.** Some restraint datasets and models (xLAM is non-commercial [F]) cannot be used to train a
   shipped model. When2Call and SecAlign data licences must be checked before use.
8. **Evidence gap at 1-2B.** Most positive training results are at 4-8B. The 1.5B data point (hallucination tax) is
   negative at the usual mix ratio. Plan for a smaller effect and verify early with a cheap pilot (§12 Q1).

## 12. Open questions (to measure first)

1. Does When2Call-style RPO on a 1-2B base reach ≤3% tool-hallucination at ≤4 points tool-call loss, at Q4? A pilot is
   one DPO run plus an eval.
2. What AUROC does probe + MSP + Rust features reach on our NL→filter and NL→formula gold sets at 1-2B? This decides
   coverage at 1% (§3.4).
3. What share r of semantic errors do our Rust validators catch on real model outputs? This is the §3.4/§5.3 planning
   range 0.3-0.7.
4. How often do users catch a wrong previewed filter or action before confirming? This decides executed-error.
5. Does Meta-SecAlign transfer to a 1-2B model, and does it survive our later RL?
6. What negative-mix ratio keeps refusal at 1-2B without over-refusal on answerable in-app requests (30%? 50%?)?
7. Is the RLCR AUROC-drop counter-evidence (2607.04332) real? We have not read it; the abstract fetch was empty.
8. Inline tier: is an MSP-only gate enough, or does the 0.3-1.5B model need its own probe?

---

## 13. Sources

Grouped by topic. Dates are first arXiv versions from the HF papers API unless stated.

**Hallucination causes, capacity, knowledge benchmarks**
- 2509.04664 Kalai et al., Why Language Models Hallucinate (2025-09-04) [P]: §3 Theorem 1, Definition 2, §4.2 quoted;
  "penalty 2" typo noted.
- 2311.14648 Calibrated Language Models Must Hallucinate (2023-11-24) [A].
- 2404.05405 Physics of LMs 3.3, Knowledge Capacity Scaling Laws (2024-04-08) [A].
- 2503.19786 Gemma 3 Technical Report (2025-03-25) [A]; Gemma 3 PT model card table [P].
- 2511.13029 AA-Omniscience (2025-11-17) [A]; LFM3-1.7B model card table [V].
- 2411.04368 SimpleQA (2024-11-07) [A]; openai/simple-evals README table [P] (repo stopped updating July 2025);
  2509.07968 SimpleQA Verified (2025-09-09) [A]; OpenAI GPT-5 SimpleQA abstention figures [S].
- 2504.17550 HalluLens (2025-04-24) [A]; 2501.03200 FACTS Grounding (2025-01-06) [A].
- Vectara hallucination leaderboard, GitHub table, updated 2026-11-30 [P].

**Grounding and context faithfulness**
- 2404.10198 ClashEval (2024-04-16) [A]; 2410.03727 FaithEval (2024-09-30) [A]; 2305.13300 Adaptive Chameleon or
  Stubborn Sloth (2023-05-22) [A].

**Tool hallucination and asking**
- 2504.18851 When2Call (2025-04-26) [P]: Tables 1, 3, 4 and the appendix table.
- 2412.04141 Relign / RelyToolBench (ICML 2025) [P]: Tables 1, 2; training details §4.1.
- 2510.22977 The Reasoning Trap (2026-04-17) [P]: Tables 1, 2, 4, 5.
- 2406.20015 ToolBeHonest (2024-06-28) [A].
- 2409.00557 NoisyToolBench / Ask-when-Needed (2024-08-31) [A]; 2405.12063 CLAMBER (2024-06-01) [A];
  2403.19154 STaR-GATE (2024-03-28) [A]; 2402.09205 IN3 (2024-02-14) [A].
- 2410.13788 Modeling Future Conversation Turns to Teach LLMs to Ask Clarifying Questions [P] §1, Table 1.
- 2403.15879 TrustSQL (2024-03-23) [A].
- NVIDIA NeMo-Gym single-harness table (Qwen3.5-2B/4B, Gemma-4 E2B/E4B) [V via F: `base-models.md` §6.1, `training.md`
  fact-check].

**Abstention and calibration training**
- 2311.09677 R-Tuning (2023-11-16) [P]: Tables 1, 3, 14.
- 2403.05612 Unfamiliar Finetuning Examples Control How LMs Hallucinate (2024-03-08) [A].
- 2405.05904 Does Fine-Tuning on New Knowledge Encourage Hallucinations? (2024-05-09) [A].
- 2505.13988 The Hallucination Tax of Reinforcement Finetuning (2025-05-20) [P]: Table 2, §4 mix-ratio text,
  Appendix A.2.
- 2506.09038 AbstentionBench (2025-06-10) [P]: abstract, §4.
- 2505.23646 Are Reasoning Models More Prone to Hallucination? (2025-05-29) [A].
- 2507.16806 RLCR, Beyond Binary Rewards (2025-07-22) [P]: Table 1 (a, b), Table 3.
- 2607.04332 third-party RLCR AUROC counter-evidence [S, unverified; abstract fetch empty].
- 2508.18847 ConfTuner (2025-08-26) [A]; 2605.15588 CSR (2026-05-20) [A]; 2606.00869 CPT (2026-05-30) [A];
  2603.06317 From Entropy to Calibrated Uncertainty (2026-03-06) [A].
- 2410.09724 Taming Overconfidence in LLMs: Reward Calibration in RLHF (2024-10-13) [A]; 2405.21028 LACIE (2024-05-31)
  [A]; 2404.00474 Linguistic Calibration (2024-03-30) [A]; 2403.05973 APRICOT (2024-03-09) [A]; 2403.08819 Thermometer
  (2024-02-20) [A].
- 2407.18418 The Art of Refusal (survey, 2024-07-25) [A].

**Uncertainty estimation**
- 2207.05221 LMs (Mostly) Know What They Know (2022-07-11) [A]; 2205.14334 Teaching Models to Express Uncertainty in
  Words (2022-05-28) [A]; 2305.14975 Just Ask for Calibration (2023-05-24) [A]; 2306.13063 Can LLMs Express Their
  Uncertainty? (2023-06-22) [A].
- 2302.09664 Semantic Uncertainty (2023-02-19) [A]; 2406.15927 Semantic Entropy Probes (2024-06-22) [P] §5-§7;
  2203.11171 Self-Consistency (2022-03-21) [A]; 2311.17311 Universal Self-Consistency (2023-11-29) [A]; 2303.08896
  SelfCheckGPT (2023-03-15) [A].
- 2406.15627 LM-Polygraph benchmark (2024-06-21) [P] §3-§4.
- 2406.08391 LLMs Must Be Taught to Know What They Don't Know (2024-06-12) [A].
- 2609.33290 Probe-SD, From Hidden States to Stated Confidence (2026-11-22) [P]: main and appendix tables.
- 2312.09300 Self-Evaluation Improves Selective Generation (2023-12-14) [A].

**Conformal and selective prediction**
- 1705.08500 Selective Classification for DNNs (2017) [A]; 2110.01052 Learn then Test (2022) [A]; 2208.02814
  Conformal Risk Control (2022) [A]; 2306.10193 Conformal Language Modeling (2023-06-16) [A].
- 2405.01563 Mitigating LLM Hallucinations via Conformal Abstention (2024) [P] §4, appendix tables.
- 2402.10978 Language Models with Conformal Factuality Guarantees (2024) [P] abstract, §1, §6.
- 2405.10301 Conformal Alignment (2024) [A]; 2402.03181 C-RAG (2024-02-05) [A].

**Verification, tools, small-beats-large**
- 2310.01798 LLMs Cannot Self-Correct Reasoning Yet (2023-10-03) [A]; 2404.17140 Small LMs Need Strong Verifiers
  (2024-04-26) [A]; 2309.11495 Chain-of-Verification (2023-09-20) [A].
- 2302.08468 LEVER (2023-02-16) [A]; 2304.05128 Self-Debug (2023-04-11) [A]; 2408.15240 Generative Verifiers
  (2024-08-27) [A].
- 2306.10763 Monitor-Guided Decoding (2023-06-19) [A] plus authors' README [P]; 2403.01632 SynCode (2024-03-03) [A];
  2504.09246 type-constrained decoding [S, HTML unavailable].
- 2301.13779 FLAME (2023-01-31) [A]; 2305.19308 SheetCopilot (2023) [A].
- 2211.10435 PAL (2022-11-18) [A]; 2211.12588 Program of Thoughts (2022-11-22) [A]; 2309.17452 ToRA (2023-09-29) [A];
  2302.04761 Toolformer (2023-02-09) [A]; 2208.03299 Atlas (2022-08-05) [A].
- 2408.03314 Scaling Test-Time Compute Optimally (2024-08-06) [A]; 2502.06703 Can 1B LLM Surpass 405B? (2025-02-10)
  [P] Figure 1 caption.
- 2406.18665 RouteLLM (2024-06-26) [A].

**Prompt injection**
- 2404.13208 Instruction Hierarchy (2024-04-19) [A]; 2502.08745 IHEval (2025-02-12) [A]; 2410.09102 ISE (2024-10-09)
  [A].
- 2402.06363 StruQ (2024-02-09) [A]; 2410.05451 SecAlign (v. 2025-07-03) [P] Tables 1-4 and appendix table;
  2507.02735 Meta SecAlign (2025-07-03) [P] Tables 1-6.
- 2312.17673 Jatmo (2023-12-29) [A] plus README table [P].
- 2403.14720 Spotlighting (2024-03-20) [P] §III-§IV.
- 2503.18813 CaMeL, Defeating Prompt Injections by Design (2025-03-24) [P] abstract (current version: 77% vs 84%),
  §5-§6.
- 2506.08837 Design Patterns for Securing LLM Agents (2025-06-10) [A]; 2504.11703 Progent (2025-04-16) [A];
  2502.05174 MELON (2025-02-07) [A].
- 2410.22770 InjecGuard (2024-10-30) [A]; 2506.05446 Sentinel (2025-06-05) [A].
- 2406.13352 AgentDojo (2024-06-19) [A] plus repository results table [P]; 2403.02691 InjecAgent (2024-03-05) [A];
  2312.14197 BIPIA (2023-12-21) [A].
- 2510.09023 The Attacker Moves Second (2025-10-10) [A].

**Our earlier files used** [F]:
- `sakura/research/evaluation.md`: §0-1, §3, §6, fact-check corrections.
- `sakura/research/training.md`: §4.3, §6.3, fact-check.
- `sakura/research/tool-surface.md`: §6.
- `sakura/research/base-models.md`: §6.1, FC.
- `sakura/research/models2026/dive-1-Qwen_Qwen3.5-4B.md`.
- `sakura/research/dl/lc_LiquidAI_LFM3-1.7B.README.md`.

**Our derivations** [D]:
- `work-reliability-calibration/scripts/derive.py` (D1-D7) and `derive2.py` (D8).
- Outputs: `derive.out`, `derive2.out`.
- Stdlib Python only (statistics.NormalDist, exact binomial sums for Clopper-Pearson by bisection).

---

## Fact-check

Fact-checked on 2026-12-15 by the reliability-calibration fact-checker. I appended this section and did not edit the rest
of the report.

**Method**
- For each claim the plan depends on, I read the primary text: arXiv HTML or full text, model cards and leaderboard
  pages.
- Cached texts are in `work-reliability-calibration/fc/dl/` and `fc/abs/`.
- I re-ran every derivation independently in `fc/scripts/fc_derive.py` (stdlib only). The output is in
  `fc/fc_derive.out`.
- The default verdict is **unverifiable**. A claim is "confirmed" only if I found the number in the source text with
  the stated setting.

**Labels used below**
- **AR**: authors report.
- **IR**: independently reproduced by a different group.
- **V**: vendor-run evaluation.
- **OD**: our derivation.
- No claim below was reproduced by us on a model (no GPU). Almost every positive result is AR only.

**Tally (25 headline claims):** 13 confirmed, 9 corrected, 2 refuted, 1 unverifiable. Seven further minor checks are
listed in FC.2.

### FC.1 Verdict table

| # | Claim (report §) | Verdict | Source checked | Finding / correction |
|---|---|---|---|---|
| 1 | Clopper-Pearson: ≥299 shown items with 0 errors, 1,049 with 5 errors, to certify ≤1% at 95% (§0.3, §3) | **confirmed** | OD, exact binomial | Reproduced exactly: 299/473/628/1,049/1,693 for k=0/1/2/5/10. ln(0.05)/ln(0.99) = 298.07 → 299. |
| 2 | Coverage at 1% risk: 0-19% (a=0.85, AUROC 0.75-0.85), 62% (AUROC 0.95), 58-88% (a=0.95); a Rust filter takes 19% → 36% (§0.3, §3.4, §10) | **corrected** | OD (binormal, d=√2·Φ⁻¹(AUROC)) | Arithmetic reproduced within 0.1 point, **but these are population coverages at a true shown-error of 1%**. The report itself says certification with ~1,050 items needs a true error of ~0.5% (5/1,049 = 0.48%). **At 0.5%:** a=0.85/AUROC 0.85 gives **7.9%** (not 18.9%); with a 50% Rust filter **18.6%** (not 36.3%); AUROC 0.90 with the filter **37.8%** (not 55.0%); a=0.95/AUROC 0.85 **34.6%** (not 58.3%). Certified coverage is 0.42-0.69× the figures shown. |
| 3 | Knowledge capacity 2 bit/param, so 3.4 Gbit (1.7B) vs 40 Gbit (20B), an 11.8× gap; int4 "not read" (§0.1, §1.1) | **corrected** | 2404.05405 (AR, synthetic bioS data) | 2 bit/param needs ~1,000 exposures per fact (1 bit/param at 100 exposures). **Result 8: int4 gives 0.7 bit/param.** The shipped Q4 1.7B holds about 1.7e9 × 0.7 = 1.19 Gbit, against 40 Gbit for a bf16 20B: **33.6×** (OD), not 11.8×. The paper used GPTQ on synthetic data, not GGUF Q4_K_M. Treat 33.6× as an upper-bound gap. |
| 4 | Gemma 3 TriviaQA 39.8/65.8/78.2/85.5 at 1B/4B/12B/27B, "same recipe" (§0.1, §10) | **corrected** | Gemma 3 card via a public mirror (the gated card returned 401) | Numbers confirmed (NQ 9.48/20.0/31.4/36.1). Not the same recipe: pre-training tokens were 2T/4T/12T/14T, so the curve mixes size with data. |
| 5 | When2Call RPO: 4B tool hallucination 16% → 1.9%; BFCL Live AST 57.9 → 54.0 (§0.4, §2.2) | **confirmed** | 2504.18851 Tables 3/12 (AR) | Also: irrelevance 41.1 → 77.4; 8B RPO 1.2%. All in the **multiple-choice log-prob protocol**. The LLM-judge F1 is 64.3 vs 27.9 (Table 4). The training-data table is **Table 2, not Table 1**. Dataset is CC-BY-4.0 on HF, generated with Mixtral 8x22B from BFCL Live and APIGen. |
| 6 | "Qwen 2.5 0.5B (20%) hallucinates tools less than Llama 3.1 70B (57%) and GPT-4o (26%)" (§1.5, §10.1) | **corrected** | 2504.18851 Tables 3/4/12 | 0.5B (20%), 70B (57%) and Qwen2.5-72B (23%) are MC log-prob scores. **GPT-4o has no MC score (closed weights); its 26% comes from the LLM-judge protocol**, so the comparison mixes protocols. In a 4-way MC, uniform guessing picks the tool-call option 25% of the time. So 17-25% is near chance, not restraint, and 57% at 70B is a strong bias. "Training beats size" holds within the MC protocol only. |
| 7 | Relign: Llama-3.1-8B hallucination 50.8% → 14.6%, reliable pass rate 65.3 → 77.2 (§0.4, §2.2) | **confirmed** | 2412.04141 (Dec 2024) Table 2 (AR) | The baseline is a 5k-ToolBench-SFT model, not the official instruct model. GPT-4o judge. Qwen2.5-7B 49.2 → 17.6%. GPT-4o itself scores 8.3%, so the trained 8B is still about 1.8× worse than GPT-4o. |
| 8 | Reasoning Trap: Qwen3-4B-2507 hallucinates a tool on 29.4% of no-tool prompts with thinking vs 3.4% without (§0.5) | **confirmed** | 2510.22977 Table 5 (AR) | Ratio 8.65× (OD). Judge is DeepSeek-R1. The paper says **296 tools in the main text and 349 in the appendix** (internal inconsistency). v1 2025-10-27, v2 2026-04-17. Table 4: DPO mitigation 90.2 → 55.8, with a reward drop of 0.45 → 0.34. |
| 9 | 1.5B needed a 30-50% unanswerable mix in RL; a 10% mix did almost nothing (§0.4, §2.3, ledger #7) | **confirmed (AR, n=1)** | 2505.13988 §4, Table 2 | The quote is accurate. But it is **one model (Qwen2.5-Math-1.5B, a maths base model) on maths word problems**. The pre-RFT ~0.30 baseline is read from a figure. Not replicated. It is not evidence for a 1-2B instruct model on tool turns. |
| 10 | Reasoning fine-tuning lowers abstention by 24% on average; scale has almost no effect (§0.5, §2.4) | **confirmed** | 2506.09038 (AR) | The 24% comes from only 2 reasoning-vs-base pairs. The judge is Llama-3.1-8B with 88% judge accuracy, so judge error is about half the size of the effect. |
| 11 | Verbalised confidence AUROC is only 0.52-0.6 (§0.6, ledger #18) | **corrected** | 2306.13063 (Jun 2023) abstract; 2609.33290 Table 2 | 0.522 (verbal) vs 0.605 (white-box) is right **for 2023-era models**. In the newest source the report cites, Qwen3-14B verbal AUROC is **0.825 in-domain and 0.715 OOD**, and trained verbal confidence (ConfTuner) is the **best OOD** method at 0.815. Untrained verbal confidence at 1-2B is still untrustworthy; the "0.52-0.6" range is out of date. |
| 12 | Probe-SD macro AUROC 0.821 vs 0.745, ECE 0.088 (§0.6) | **confirmed, with caveats** | 2609.33290 Appendix Table 14; main Table 2 | v1 2026-09-27, v2 2026-11-22; Qwen3-14B and Ministral-3-8B only. In-domain 0.928 vs verbal 0.825 vs **answer probability 0.636**. **OOD Probe-SD 0.783 < ConfTuner 0.815.** Probe-SD's output is a *stated* confidence (a probe distilled into the student). The authors say neither probe nor student detects **consistently wrong** answers. Not replicated (eight weeks old). |
| 13 | Ledger #9: a hidden-state probe adds +0.05 to +0.10 AUROC over MSP alone | **refuted (as a sourced claim)** | 2609.33290; 2507.16806 Table 1 | No cited source compares a probe with MSP and finds +0.05-0.10. Probe-SD's +0.08 is over **verbal** confidence. In RLCR's HotpotQA table a linear **RLVR+Probe scores AUROC 0.55 vs 0.72 for answer probability**, 0.17 *worse*. The expected gain is unknown and can be negative, so A/B it in-domain. |
| 14 | RLCR: in-domain ECE 0.37 → 0.03 at no accuracy cost (63.0 vs 62.1); OOD ECE 0.21; separate classifier AUROC 0.66 vs 0.69 (§2.5, ledger #14) | **confirmed** | 2507.16806 Table 1 (AR) | Exact: RLVR 63.0/0.50/0.37; classifier 0.66/0.22/0.07; RLCR 62.1/0.69/0.21 (Brier)/0.03 (ECE); OOD ECE 0.21. Missed: on **Big-Math the BCE classifier beats RLCR on AUROC (0.78 vs 0.67)**. |
| 15 | "2607.04332 reports that RLCR lowers AUROC on every backbone it tried" (§2.5 [S], ledger #14) | **refuted** | 2607.04332 full text (v1 2026-07-05, v2 2026-10-06) | It is a confidence-**reward-hacking** paper on Qwen2.5-3B, Qwen3-4B and Gemma 4 E2B. It **proves RLCR's Brier reward (1−(1−c)², −c²) is strictly non-hackable**. Correctness-only and the Kalai threshold reward are only weakly non-hackable. It builds strictly non-hackable weighted-threshold variants. It shows hackable schemes (unclipped log, Brier-2) collapse the 3B model to "Unknown" at confidence 0; the fix is to clip log rewards to [1/203, 1−1/203]. AUROC is in Appendix H and varies by scheme. There is **no "RLCR lowers AUROC on every backbone" finding**. This paper *supports* T4/ledger #14 and is the only ≤4B calibration-RL evidence in scope. |
| 16 | Meta-SecAlign on Qwen3-4B: SEP ASR 97.3 → 5.8%, AgentDojo ASR 3.4 → 0.7%, utility 43.3 → 42.3% (§0.7, ledger #8) | **confirmed** | 2507.02735 v4 (2026-09-28) Table 6 (AR) | Also AlpacaFarm 100 → 1.0, TaskTracker 13.9 → 0.2, InjecAgent 3.3 → 1.7, MMLU 70.7 → 70.6. The randomised injection position added +69.0 points of AgentDojo utility, so copy that detail. |
| 17 | Adaptive attacks: 20.7% GCG success on the 8B model (§0.7) | **confirmed, incomplete** | 2507.02735 Table 5 | 8B: 87.0 → 20.7% (SecAlign 28.8%). **Omitted: 70B 98.1 → 47.1%**, so about half of GCG attacks still succeed at 70B. Plain SecAlign-70B's AgentDojo utility collapses to 6.2% (Table 4). Use the Meta-SecAlign variant. |
| 18 | Injection is a "beats 20B" win: Qwen3-4B 0.7% ASR vs GPT-4o 20.4% (§10.4) | **corrected** | 2507.02735 Tables 4 and 6 | GPT-4o is **undefended** (sandwich prompting only), from a different table. In the **same Table 6, defended Qwen3.6-27B** gets ASR 26.7 → **2.2%** at utility 89.7 → **87.6%**, 2.07× the 4B's 42.3%. The undefended 4B already had 3.4% ASR because it completes few tasks. Same defence, size compared: the larger model wins on utility and is close on ASR. |
| 19 | CaMeL: 77% of AgentDojo tasks with provable security vs 84% undefended; ledger #6 "utility cost 0-10%" (§0.7, §6) | **corrected** | 2503.18813 current abstract; v1 HF abstract | 77% vs 84% matches the current version (v1 said **67%**). Utility was measured with **frontier planners (o3, Claude 4 Sonnet)**. There is no evidence for a 1-2B planner, so "0-10%" is extrapolation. |
| 20 | Vectara: Qwen3-4B 5.7% vs gpt-5-high 15.1%, a frontier closed model 9.9%, qwen3.5-27b 12.1% (§10.3) | **confirmed, context missing** | Vectara leaderboard (updated 2026-11-30) | All rows confirmed (qwen3-4b answer rate 99.9%, 104.7 words; opus 192.1 words). Same table: qwen3-8b 4.8%, qwen3-32b 5.9%, gemma-3-12b 4.4%, gemma-3-4b 6.4% at only 67.3% answer rate, Phi-4-mini 23.5%. **Ministral 3B: 7.3% (2410) vs 24.2% (2512).** The rate tracks family, release and summary length, not size. No ≤2B rows. Single HHEM judge. |
| 21 | LFM3-1.7B AA-Omniscience index 0.50 vs −28.0 (Qwen3.5-9B) and −57.2 (Qwen3.5-4B) (§1.3, §10.2) | **unverifiable** | LiquidAI card (V; BF16, temperature 0.6) | Card values confirmed: accuracy 7.07, non-hallucination 92.93, index 0.50. But **92.93 = 100 − 7.07 exactly**, so the implied hallucination share among non-correct answers (6.57 / 92.93 = 7.07%) equals accuracy exactly. Also index 0.50 = acc²/100 = 0.4998. No other row has this pattern (MiniCPM5-2B: 100 − 9.13 = 90.87 ≠ 84.44). It may be a coincidence or a column error. The independent AA leaderboard was unreachable here. Do not plan on this row. |
| 22 | Qwen3.5-2B lost 12 RelyToolBench points at Q4 (§10.1, ledger #11) | **confirmed (V)** | NVIDIA Bolt-E2B card | 23.64 → 11.28 with native FC at Q4_K_M: −12.36 points, −52% relative (OD). The card says **evaluations ran in reasoning mode**, which the report disables on tool turns. Gemma4-E2B 26.39 → 22.24; Bolt 37.73 → 29.98. Vendor harness, not independent. |
| 23 | Test-time scaling: a 3B beat Llama-3.1-405B on MATH-500; the abstract claims 1B too (§10.6) | **confirmed (AR)** | 2502.06703 abstract and §1 | The abstract says "a 1B LLM can exceed a 405B LLM on MATH-500" and "a 3B LLM surpasses a 405B LLM" (MATH-500 and AIME24). It requires a process reward model plus compute-optimal search, and the comparison is against 405B *CoT*, not 405B with search. Not IR. |
| 24 | PAL / Program-of-Thoughts give "about +12% average over CoT" (§5, ledger #2) | **corrected** | 2211.10435 and 2211.12588 abstracts | **+12% average is PoT's** figure (5 maths + 3 finance-QA sets). **PAL reports +15% top-1 on GSM8K** over PaLM-540B CoT. Both used Codex-class models, not 1-2B. |
| 25 | §0.8 / §10: a 1-2B model can beat 20B-class models "Yes on restraint metrics" (tool hallucination, abstention-aware score, faithfulness, injection) | **corrected** | Rows 6, 18, 20, 21 | **None of the cited wins is a 1-2B model against a ≥20B model under the same protocol and defence.** The evidence is: at 4B (When2Call, Vectara, Meta-SecAlign), from a vendor with a suspicious row (LFM3), or protocol-mixed (0.5B MC vs GPT-4o judge). The best same-protocol ≤2B data point was **missed** (Hammer-1.5B, FC.4). Correct statement: "A trained 1-2B model *may* match 20B-class models on restraint metrics at lower coverage. Not yet shown." |

### FC.2 Further minor checks

- **Floor (§0.3):** confidently-wrong floor = (1−a)f / (a + (1−a)f). At a=0.85, f=0.05 gives **0.87%**, still under 1%.
  It reaches 1% at **f = 0.0572**. So "more than about 5%" should read "more than about 5.7%". Corrected.
- **R-Tuning (§2.1):** OpenLLaMA-3B FalseQA 87.32 vs 2.07, NEC 95.72 vs 0.96, SelfAware 90.99 vs 5.23 (Table 3,
  refusal rate). Confirmed. These are unanswerable-only sets, so over-refusal on answerable items is not in this table.
  The "emergent ability" wording is the authors'.
- **Spotlighting (§6):** "from greater than 50% to below 2%" is in the abstract. Confirmed for GPT-family models only.
  Datamarking on GPT-3.5: about 50% → below 3%.
- **AgentDojo delimiting (§6, ledger #13):** gpt-4o-2024-05-13, none 47.69% vs spotlighting_with_delimiting 41.65%.
  Confirmed. tool_filter gives 6.84% at 72.16% utility; repeat_user_prompt 27.82%.
- **BFCL multi-turn (§10):** Qwen3-1.7B 11.00 vs Qwen3-4B-2507 22.12. Consistent with the sibling evaluation report's
  leaderboard capture (2026-04-12). I did not fetch BFCL myself, so this is unverifiable by me.
- **Arithmetic (§1.4, §10):**
  - 29.4 / 3.4 = 8.65×.
  - Compounding: 0.95⁵ = 77.4% and 0.98⁵ = 90.4%.
  - Self-consistency latency: k=5 × 30 tokens at 12-18 tok/s = 8.3-12.5 s. The report's "8-12 s" is fine.
  - All confirmed.
- **Kalai et al. (2509.04664):** the behavioural-calibration quote is confirmed. The paper's own text has a typo, "t=0.75
  (penalty 2)": t/(1−t) at t=0.75 is 3. The report's "penalty 3" is right.

### FC.3 Arithmetic re-run (independent, `fc/fc_derive.out`)

```
== CP sample sizes (95% conf, max errors k -> min shown n)
0.95 0.01 {0: 299, 1: 473, 2: 628, 5: 1049, 10: 1693}
0.95 0.02 {0: 149, 1: 236, 2: 313, 5: 523, 10: 845}
0.99 0.01 {0: 459, 1: 662, 2: 838, 5: 1307, 10: 2010}
ln(0.05)/ln(0.99) = 298.07
== coverage at shown-error target (population value; AUROC:coverage)
risk=0.01  a=0.85 0.75:1.2%  0.85:18.9%  0.9:38.1%  0.95:62.0%
risk=0.01  a=0.95 0.75:21.1% 0.85:58.3%  0.9:74.9%  0.95:88.1%
risk=0.005 a=0.85 0.75:0.1%  0.85:7.9%   0.9:23.2%  0.95:49.2%
risk=0.005 a=0.95 0.75:5.0%  0.85:34.6%  0.9:56.2%  0.95:78.1%
== Rust filter (share r of errors rejected), a=0.85
AUROC 0.85 r=0.5: acc_after 0.919 pass 0.925 cov@1% 36.3%  cov@0.5% 18.6%
AUROC 0.85 r=0.7: acc_after 0.950 pass 0.895 cov@1% 52.0%  cov@0.5% 30.8%
AUROC 0.90 r=0.5: acc_after 0.919 pass 0.925 cov@1% 55.0%  cov@0.5% 37.8%
== floor f -> min shown error at a=0.85: 0.05 -> 0.87%, 0.0572 -> 1.00%, 0.10 -> 1.73%
== capacity: 1.7B@2bit 3.4 Gbit; 20B@2bit 40 Gbit -> 11.8x; 1.7B@int4 0.7bit 1.19 Gbit -> 33.6x
== LFM3: wrong = 92.93*(1-0.9293) = 6.57; index = 7.07-6.57 = 0.4998 = 7.07^2/100
== Hammer-1.5B irrelevance hallucination 100-72.18 = 27.82% vs base 77.09% -> /2.77
== Bolt card Qwen3.5-2B Q4: 23.64-11.28 = 12.36 points (-52.3%)
== Meta-SecAlign Table 6 utility, Qwen3.6-27B / Qwen3-4B = 87.6/42.3 = 2.07x
```

Interpretation of the coverage correction:
- The certificate is computed on the observed error. To pass "≤1% at 95%" with ~1,050 shown items, you may observe at
  most 5 errors (0.48%). That requires a true error near or below 0.5%.
- Planning coverage must therefore use the risk=0.005 rows, or the calibration set must grow. With 2,010 shown items
  and ≤10 errors at 99% confidence, the observed-error ceiling rises only to 0.50%.
- Either way, budget about half the coverage shown in §0.3 and §3.4.

### FC.4 Missed items

**Major**
1. **Hammer (2410.04587, 2024-10-06): a trained 1.5B restraint result exists.**
   - Data change: function masking plus 7,500 irrelevance-augmented examples added to xLAM-60k.
   - BFCL (as of 2024-09-20), Qwen2-1.5B-Instruct → Hammer-1.5B: irrelevance 22.91 → 72.18; relevance 92.68 → 92.68;
     AST summary 41.44 → 65.52 (AR, Table 7).
   - For comparison, GPT-4-0125-Preview scores irrelevance 61.35 on the same board.
   - The authors find an inverse trade-off between irrelevance detection and call accuracy. About 10% irrelevance data
     was best (Figure 6).
   - This contradicts ledger #5's "no trained small-model result". It is the only same-protocol ≤2B-vs-frontier
     restraint comparison in scope.
   - It also shows the gap to the plan's target: 27.8% tool hallucination on irrelevance after training, far from ≤3%.
2. **The certified-vs-population coverage gap (FC.1 row 2).**
   - This changes product expectations by about 2×.
   - It also changes gold-set sizing: for a usable coverage at a=0.85, plan for 2,000+ shown items per feature.
3. **The confidence-reward-hacking paper (2607.04332) as positive evidence.**
   - It is the only calibration-RL study at 3B/4B/E2B.
   - Use a strictly non-hackable reward (RLCR Brier, or a weighted threshold reward), and clip log rewards.
   - The Kalai −t/(1−t) penalty is only weakly non-hackable: it does not reward honest confidence, only the abstain
     decision. That is fine for T4, but do not expect it to calibrate a verbal score.
4. **Exchangeability and drift.**
   - The LTT/CRC certificates assume calibration and deployment data are exchangeable. Per-user workspaces, seasonal
     data and model or quant updates break that.
   - The report has no plan for this beyond "recalibrate per release".
   - The standard tools are adaptive conformal inference (Gibbs and Candès, 2021) and weighted conformal under
     covariate shift (Tibshirani et al., 2019). Both are named from the literature; I did not re-read them here.
   - Grading noise in the calibration labels also loosens the certificate.
5. **Quantisation hits knowledge and calibration, not only restraint.**
   - int4 drops capacity to 0.7 bit/param (2404.05405 Result 8).
   - GPTQ 4-bit lowers confidence on true labels, mostly on samples that were already low-confidence (2405.00632,
     2024-05-01, AR, abstract).
   - The gate must be calibrated on the exact shipped GGUF. Promote ledger #11.
6. **Licence lineage of the training data.**
   - SecAlign trains on yahma/alpaca-cleaned (CC-BY-4.0 on HF). It derives from tatsu-lab/alpaca, which is
     **CC-BY-NC-4.0** and made of text-davinci-003 outputs.
   - When2Call was generated with Mixtral 8x22B over BFCL Live and APIGen data.
   - Check upstream terms before any commercial training run.
7. **Meta-SecAlign 70B under GCG still has 47.1% ASR, and plain SecAlign's agentic utility collapses (6.2%).** The
   report quotes only the 8B 20.7%.

**Minor**
1. Octopus v2 (2404.01744, 2024-04-02):
   - A 2B on-device function-caller that "surpass[es] GPT-4 in both accuracy and latency" (AR, abstract).
   - The task is a narrow fixed API set, and there is no irrelevance measure.
   - It is a narrow-domain small-beats-large precedent, not restraint evidence.
2. ToolACE (2409.00920, 2024-09-02):
   - An 8B tool model on a synthetic API pool (26,507 APIs) with dual-layer (rule + model) data verification.
   - The authors report it "rivaling the latest GPT-4 models" on BFCL.
   - It is a data-recipe reference for T1/T2.
3. "Do I Know This Entity?" (2411.14257, 2024-11-21):
   - SAE entity-recognition directions causally steer refusal, including in Gemma 2 2B.
   - A ≤2B internal known/unknown signal is a candidate probe feature.
4. Code calibration (2402.02047, 2024-02-03): a calibration framework for generated code. Relevant to formula and filter
   gating, and closer to our outputs than QA calibration.
5. Probe-SD's admission that consistently wrong answers are invisible to the probe. This is direct evidence that the
   floor parameter f in §0.3 is not zero. Measure f on the gold set.
6. AbstentionBench's 88% judge accuracy, and Reasoning Trap's 296-vs-349 tool-count inconsistency.

### FC.5 Overclaims and results presented as more settled than they are

1. **"Yes on restraint metrics" for 1-2B vs 20B (§0.8, §10).** No cited same-protocol win at 1-2B (FC.1 row 25).
2. **0.5B (20%) vs GPT-4o (26%).**
   - The two numbers come from different protocols.
   - 20% in a 4-way MC is near chance.
   - "Restraint-trained 4B beats every untrained model of any size" holds only in the MC protocol.
3. **Injection "beats 20B"** compares a defended 4B with an undefended GPT-4o. The defended 27B in the same table is the
   fair comparison, and it has 2.07× the utility. Low ASR at low utility is not a win.
4. **Coverage presented as certifiable** when it is a population value at exactly 1% (about 2× too high; FC.3).
5. **Ledger #7 "strong (three independent groups)".**
   - The three groups show three *different* effects:
     - RL cuts refusal;
     - thinking mode raises tool hallucination;
     - reasoning fine-tuning lowers abstention.
   - None replicates the 30-50% mix number, which rests on one 1.5B maths model. The direction is moderate; the number
     is weak.
6. **Ledger #9: probe "+0.05 to +0.10 over MSP".** Unsupported; the one direct comparison found goes the other way
   (FC.1 row 13).
7. **"Verbal AUROC ~0.5-0.6"** presented as current. It is from 2023-era models.
8. **CaMeL "utility cost 0-10%"** is extrapolated from frontier planners.
9. **Vectara "4B beats frontier"** reflects model family and summary length. qwen3-32b (5.9%) is about the same as
   qwen3-4b (5.7%).
10. **"Gemma 3 same recipe"**: token budgets differ 7× between 1B and 27B.
11. **Ledger #2 "Arithmetic and numeric hallucination → 0".**
    - This is true for arithmetic execution and for unslotted digits.
    - It is not true for choosing the wrong operation, field or operand. That is the "right syntax, wrong meaning" class
      that §8 itself lists.
12. **Results presented as settled that are AR-only, very recent or vendor-run:**
    - Probe-SD (eight weeks old);
    - Meta-SecAlign v4 numbers (Qwen3 rows added in v4, 2026-09-28);
    - Reasoning Trap v2;
    - hallucination tax (n=1);
    - LFM3 (vendor, suspicious);
    - Bolt card (vendor, reasoning mode);
    - test-time-scaling 1B > 405B (AR).
    - None of these has independent replication.

### FC.6 Revised ranked technique ledger (1-2B, after fact-check)

"Grade" is the strength of evidence for *our* setting after this check. Changes from §9 are in the last column.

| New rank | Technique (§9 rank) | Revised expected gain (1-2B) | Grade | Change vs §9 |
|---|---|---|---|---|
| 1 | Rust semantic validation + dynamic-id grammar (1) | Syntax / unknown-id / type errors → 0 by construction; semantic share caught unknown (plan 30-70%, unmeasured) | strong (syntax: SynCode AR); weak (semantic share) | Unchanged |
| 2 | Model never produces numbers (2) | Arithmetic execution errors → 0; wrong-operand / wrong-field errors remain | strong by construction | Cite PoT +12% avg / PAL +15% GSM8K correctly (large Codex models); "→0" narrowed |
| 3 | Per-feature conformal gate, LTT/CRC (4) | Certified ≤1% shown-error; **certified coverage ~8-35%** without a Rust filter (a=0.85-0.95, AUROC 0.85), ~19-38% with a 50% filter; 2,000+ shown items per feature | strong (theory); coverage now OD at the 0.5% operating point | Up one rank (it is what makes any promise true); coverage halved; add drift handling (ACI or weighted CP) and per-quant recalibration |
| 4 | Preview + confirm + undo (3) | Executed-error ≈ 10-20% of shown-error (catch rate unmeasured) | moderate | Unchanged |
| 5 | Architectural injection isolation (6) | Exfiltration and auto-applied injected writes → 0 by construction; utility cost for a 1-2B planner **unknown** | strong (security by construction); no evidence on utility at small scale | "0-10%" removed |
| 6 | Quantisation-aware gate: evaluate and calibrate on the shipped GGUF (11) | Avoids silent loss of restraint (−12.36 RelyToolBench at Q4, V) and calibration drift (2405.00632); pick Q5/Q6 if Q4 drops >3 points | moderate | **Up from 11**: int4 also cuts knowledge capacity to ~0.7 bit/param |
| 7 | Four-way decision preference training (5) | Irrelevance hallucination ÷2.8 at 1.5B (Hammer: 77.1% → 27.8%); ÷3 to ÷8 at 4-8B (When2Call/Relign); −2 to −5 points call accuracy; ≤3% at 1-2B unproven | **moderate at 1.5B** (Hammer AR); strong-AR at 4-8B | Was "weak at ≤2B (no trained small-model result)"; Hammer fills the gap |
| 8 | Injection DPO, Meta-SecAlign recipe with randomised injection position (8) | Static ASR ÷5 to ÷50 at 4B; adaptive GCG 20.7% (8B) to 47.1% (70B) remains | strong-AR at 4B; untested ≤2B | Add the 70B GCG figure and the licence check |
| 9 | MSP gate (10) | AUROC ≈ 0.7-0.85 on short structured outputs (estimate); hard to beat on short outputs (LM-Polygraph AR) | moderate | Unchanged; now the default score, with the probe optional |
| 10 | Restraint-preserving RL (7) | Prevents the >80% refusal collapse; mix ratio to be tuned (30-50% is one 1.5B maths data point); **use a strictly non-hackable reward** (2607.04332) | moderate (direction); weak (the number) | **Down from 7**; "three independent groups" corrected |
| 11 | Behaviour-calibrated reward (14) | Calibrated abstention; RLCR in-domain ECE 0.37 → 0.03 (7B), OOD 0.21 | moderate; the claimed counter-evidence is refuted | The [S] AUROC-drop caveat is removed; non-hackability theory now supports it |
| 12 | Hidden-state / LoRA confidence head with Rust features (9) | **Unknown, from −0.17 to +0.10 AUROC vs MSP**; build only if an in-domain A/B beats MSP + Rust features | weak | **Down from 9**; "+0.05-0.10 over MSP" refuted |
| 13 | Clarify-chip training (12) | +4-5 F1 on ambiguous requests (estimate) | moderate (7B; not re-checked) | Unchanged |
| 14 | Datamarking (13) | ASR >50% → <2% (GPT family); small models unmeasured | moderate (GPT-only AR) | Unchanged |
| 15 | R-Tuning-style IDK SFT (15) | Refusal on unanswerable 2% → 87% at 3B; over-refusal unmeasured | moderate | Unchanged; add an over-refusal check |
| 16 | Self-consistency for high-risk agent turns (16) | Strong signal, but 8.3-12.5 s at k=5 on CPU | strong (large models); weak fit | Unchanged |
| 17 | Injection classifier on imports (17) | Flags obvious injections; over-defence risk | weak-moderate (not re-checked) | Unchanged |
| 18 | Verbalised confidence (18) | Untrained at 1-2B: do not use. Trained verbal confidence (ConfTuner, Probe-SD student) is competitive at 8-14B but unproven at ≤2B | strong (untrained fails); weak (trained, small) | "AUROC ~0.5-0.6" dated; trained variants noted |
| 19 | Intrinsic self-correction (19) | Zero or negative without an external verifier | strong (negative; not re-checked) | Unchanged |

### FC.7 Bottom line on the headline question

- The report's core stance is correct and well sourced:
  - do not claim "smarter than 20B";
  - do not claim "never wrong";
  - offload numbers to Rust;
  - certify the error rate of shown suggestions.
- Three things are too optimistic:
  - (a) coverage at a certified 1% is about half of what §0.3 shows;
  - (b) the "yes on restraint" verdict has no same-protocol 1-2B evidence;
  - (c) the probe-over-MSP gain is unsupported.
- One cited counter-claim was wrong in the plan's favour (2607.04332).
- The biggest missing evidence (Hammer-1.5B) helps the plan and also shows the size of the gap: 27.8% residual tool
  hallucination after training at 1.5B.
- The honest product statement stays: "On the tasks it handles, every suggestion it shows has a measured error rate
  below X%."
- X and the coverage must come from our own gold sets on the shipped quant.

### FC.8 Sources checked (primary text unless noted; dates are first arXiv version unless stated)

- 2504.18851 When2Call (2025-04-26): Tables 2, 3, 4, 12. HF dataset card (licence).
- 2412.04141 Relign / RelyToolBench (Dec 2024): Table 2, §4.
- 2510.22977 The Reasoning Trap (v1 2025-10-27, v2 2026-04-17): Tables 1-5, appendix tool list.
- 2505.13988 The Hallucination Tax of Reinforcement Finetuning (2025-05-20): §4, Table 2.
- 2506.09038 AbstentionBench (2025-06-10): abstract, §4, judge appendix.
- 2311.09677 R-Tuning (2023-11-16): Table 3.
- 2507.16806 RLCR (2025-07-22): Table 1.
- 2607.04332 On the effectiveness of reward functions in RL for confidence calibration (v1 2026-07-05, v2 2026-10-06):
  §3, Table 1, §5, Appendix A/H.
- 2609.33290 Probe-SD (v1 2026-09-27, v2 2026-11-22): Table 2, Appendix Table 14, limitations.
- 2406.15627 LM-Polygraph benchmark (2024-06-21): §4 quote.
- 2306.13063 verbalised vs white-box confidence (Jun 2023): abstract only.
- 2402.10978 Conformal Factuality (Feb 2024) and 2405.01563 Conformal Abstention (May 2024): setup and headline
  numbers.
- 2509.04664 Why Language Models Hallucinate (2025-09-04): behavioural-calibration section.
- 2507.02735 Meta SecAlign (v1 2025-07-03; v4 2026-09-28): Tables 4, 5, 6.
- 2410.05451 SecAlign (Oct 2024): appendix Table 6, data section.
- 2503.18813 CaMeL (2025-03-24): current abstract and v1 HF abstract.
- 2403.14720 Spotlighting (2024-03-20): abstract, §IV.
- AgentDojo repository results table (gpt-4o-2024-05-13 rows).
- Vectara hallucination leaderboard (page updated 2026-11-30).
- 2404.05405 Physics of LMs 3.3, knowledge capacity (2024-04-08): Results 1-3 and 8.
- Gemma 3 1B/4B/12B/27B model card numbers via a public mirror of the gated card.
- LiquidAI LFM3-1.7B model card (V): AA-Omniscience rows.
- NVIDIA Bolt-E2B model card (V): RelyToolBench and Q4_K_M rows, "reasoning mode" note.
- 2502.06703 Can 1B LLM Surpass 405B LLM? (2025-02-10): abstract, Figure 1 caption, §1.
- 2211.10435 PAL (2022-11-18), 2211.12588 PoT (2022-11-22), 2309.17452 ToRA, 2403.01632 SynCode, 2301.13779 FLAME,
  2306.10763 Monitor-Guided Decoding: abstracts.
- Missed-item sources:
  - 2410.04587 Hammer (2024-10-06): full text, Tables 2, 4 and 7, Figure 6, §4.2, §5.6.
  - Abstracts only: 2405.00632 quantisation and confidence (2024-05-01); 2404.01744 Octopus v2 (2024-04-02);
    2409.00920 ToolACE (2024-09-02); 2411.14257 Do I Know This Entity? (2024-11-21); 2402.02047 calibration for code
    (2024-02-03).
  - Named but not re-read: adaptive conformal inference (Gibbs and Candès, 2021); weighted conformal under covariate
    shift (Tibshirani et al., 2019).
- Not reachable here: the gated Gemma 3 card (HTTP 401) and the Artificial Analysis site (proxy 403). The
  AA-Omniscience row stays unverifiable.


## Gap-fill

Written 2026-12-15. This section addresses the seven major omissions listed in FC.4. It adds to the report and the
fact-check above; it does not replace them.

**Evidence labels**
- **AR**: the authors report it.
- **IR**: a second, independent group measured the same quantity.
- **OD**: our derivation (arithmetic, simulation or reading). The code for each OD figure is named below.

**Scripts and outputs** live in `work-reliability-calibration/gap/scripts/`:
- `ltt_sim.py`, with output in `ltt_sim_out*.txt`;
- `gap_arith.py`, with output in `gap_arith_out.txt`;
- `bfcl.py`, which reads the BFCL v4 leaderboard CSV.

All of them use the Python standard library only and were run under `nice -n 19`.

### GF.0 Short answer: what changes

| Area | Before (report + FC) | After this gap-fill |
|---|---|---|
| Restraint at 1-2B vs 20B | "No same-protocol 1-2B evidence" (FC.5 #1) | Two sources of same-protocol evidence now exist: Hammer 2024 (AR) and the BFCL v4 board run by the BFCL maintainers (IR for Hammer2.1). On BFCL irrelevance, current 0.6-1.7B models show 19-24% tool hallucination. They **match** Qwen3-32B and Granite-20B (overlapping 95% intervals). They beat Llama-3.3-70B and lose to GPT-4.1 and Gemini-2.5-Flash. On multi-turn and overall scores they lose badly. |
| Certified coverage | "About 2× below the population value; plan for 2,000+ shown items" | It depends strongly on pool size, base accuracy a, AUROC and procedure design. The ratio of certified to population coverage runs from 0 to 0.97. At 1% risk a feature needs **4,000-8,000 labelled items per configuration** when a=0.95. A feature with a=0.85 and AUROC ≤0.85 **cannot be certified at 1%** at any affordable pool size (simulation). |
| Calibration reward | "Use a strictly non-hackable reward; clip log rewards" | Correct in direction. In detail: Brier-1 (RLCR) is strict. Log-1, Brier-2, plain log loss and plain Brier are hackable. Clipping works only for the scaled Log-(1/ln 202) with confidence clipped to [1/203, 1−1/203]; clipping Log-1 does not fix it. A single Kalai threshold is weak (trains the abstain decision only). Brier-1 raised AUROC on all three small backbones, so this is IR, in direction, of RLCR at 3-4B. |
| Drift | "Use ACI or weighted CP" | Weighted CP **fails** under configuration shift (new quant, prompt or temperature), because the score function itself changes (AR). ACI gives a long-run average, not a certificate, and its worst-case bound needs ~20k labelled shown items to reach ±1 point. The fix is to freeze the configuration, re-certify on any change, and set per-group thresholds. Symmetric label noise makes certificates conservative. A grader that misses errors makes them anti-conservative, so certify at α(1−m). |
| Quantisation | "Calibrate on the shipped GGUF" | Confirmed, and the cost is now quantified. Recalibrating at the deployed precision keeps risk within budget, but coverage can collapse: Gemma-3-4B loses 80% of its coverage at int4 (AR). At 4-bit, an existing invented-tool error becomes 2.5× more frequent while the aggregate score stays flat (AR). The knowledge gap to 20B grows from 11.8× to up to 33.6× (OD, upper bound). |
| Licences | "Check upstream terms" | SecAlign and Meta-SecAlign instruction data trace to text-davinci-003 outputs under CC-BY-NC-4.0. **Do not train the shipped model on it; rebuild the injection DPO set.** Hammer2.1 and xLAM-2 small models are NC: use them as evaluation baselines only. When2Call and xLAM-60k are CC-BY-4.0 but generated by Mixtral (Apache-2.0) and DeepSeek-V2 (use restrictions travel with derivatives; our reading). |
| Meta-SecAlign | "Use the recipe" | Randomised injection position is essential: utility rises by +69.0 points, and GPQA falls 11.1 points without it. Self-generated labels beat davinci and GPT-5 labels. The adaptive GCG attack still succeeds 20.7% of the time at 8B and 47.1% at 70B. Plain SecAlign collapses agent utility to 6.2%. There is no adaptive-attack data at ≤4B. |
| Beat 20B | "Not on capability; maybe on restraint" | It can **match** typical 20-32B open models on single-turn tool restraint, on the shipped quant only, and must show that on our gold set. It does not beat them on capability, knowledge, multi-turn tool use or maths, and the int4 knowledge gap widens. The product promise stays "certified error rate on the suggestions it shows". |

### GF.1 Hammer: a trained 1.5B restraint result (2410.04587; v1 2024-10-06, v2 2024-10-10)

**Method (AR):**
- **Function masking (§4.1):** during training, function and parameter names are replaced with random strings, so the model must read the descriptions.
- **Irrelevance augmentation (§4.2):** 7,500 examples sampled from xLAM-function-calling-60k. In each, the correct function is removed from the candidate list and the target is set to an empty call list.

**Table 7 (AR, BFCL as of 2024-09-20):**

| Model | AST summary | Irrelevance | Relevance | Overall |
|---|---|---|---|---|
| Qwen2-1.5B-Instruct | 41.44 | 22.91 | 92.68 | 46.90 |
| **Hammer-1.5B** | 65.52 | **72.18** | 92.68 | 71.16 |
| Qwen2-7B-Instruct | 69.47 | 61.31 | 97.56 | – |
| Hammer-7B | 78.70 | 72.87 | 92.68 | – |
| Deepseek-Coder-1.3B-Instruct | 0.21 | **100.00** | 0.00 | – |
| Deepseek-Coder-1.3B-Hammer | 67.52 | 57.93 | 90.24 | – |
| xLAM-1.3B-fc | 67.37 | 61.21 | 95.12 | – |

**Table 2 (AR, same board), irrelevance:**

| Model | Irrelevance |
|---|---|
| Hammer-1.5B | 72.18 |
| GPT-4-0125-Preview (Prompt) | 61.35 |
| GPT-4-1106 | 64.98 |
| Granite-20B-FC | 72.43 |
| Functionary-Medium-70B | 73.23 |
| GPT-4-0613 | 75.57 |
| GPT-4o-mini | 79.20 |

So in 2024 Hammer-1.5B beat one GPT-4 variant on irrelevance but not GPT-4 in general.

**The trade-off (AR, §5.6, Figure 6):**
- Irrelevance detection and call accuracy move in opposite directions.
- About 10% irrelevance data was best in a 10k-sample ablation on Qwen2-1.5B.
- The authors call that ratio "a reference only".

**The metric can be gamed (AR, Table 7):** Deepseek-Coder-1.3B-Instruct scores a perfect 100.00 on irrelevance with 0.00 relevance and 0.21 AST. It simply never calls a function. BFCL v4 shows the same pattern: Falcon3-1B scores 87.30 irrelevance with 9.02 non-live AST and 0.00 relevance. **Report irrelevance only together with relevance and AST.**

**Current same-protocol evidence: the BFCL v4 leaderboard CSV** (gh-pages `data_overall.csv`, "Last Updated: 2026-04-12"). The BFCL maintainers run the board, so the Hammer2.1 rows are an independent measurement of the Hammer recipe (IR).

| Model (mode) | Size | Overall | Multi-turn | Relevance | Irrelevance | Licence (CSV) |
|---|---|---|---|---|---|---|
| Qwen3-0.6B (FC) | 0.6B | 23.93 | 3.62 | 75.00 | 80.84 | apache-2.0 |
| Hammer2.1-0.5b (FC) | 0.5B | 21.22 | 2.88 | 68.75 | 80.79 | cc-by-nc-4.0 |
| Hammer2.1-1.5b (FC) | 1.5B | 27.88 | 15.62 | 75.00 | 79.40 | cc-by-nc-4.0 |
| Qwen3-1.7B (FC) | 1.7B | 28.41 | 11.00 | 81.25 | 76.54 | apache-2.0 |
| xLAM-2-1b-fc-r (FC) | 1B | 30.44 | 36.00 | 87.50 | 64.47 | cc-by-nc-4.0 |
| Falcon3-1B-Instruct (FC) | 1B | 11.08 | 0.00 | 0.00 | 87.30 | falcon-llm-license |
| Llama-3.2-1B-Instruct (FC) | 1B | 10.82 | 0.00 | 43.75 | 51.57 | Llama |
| Granite-20b-FunctionCalling (FC) | 20B | 23.23 | 5.38 | 87.50 | 75.13 | Apache-2.0 |
| Gemma-3-27b-it (Prompt) | 27B | 29.47 | 10.75 | 81.25 | 73.67 | gemma |
| Qwen3-32B (FC) | 32B | 48.71 | 47.87 | 93.75 | 76.37 | apache-2.0 |
| Llama-3.3-70B-Instruct (FC) | 70B | 31.90 | 21.50 | 100.00 | 53.53 | Llama |
| GPT-4.1-2025-04-14 (FC) | – | 53.96 | 38.88 | 87.50 | 86.52 | proprietary |
| Gemini-2.5-Flash (FC) | – | 56.24 | 36.25 | 75.00 | 93.67 | proprietary |
| Claude-Opus-4-5 (FC) | – | 77.47 | 68.38 | 62.50 | 84.72 | proprietary |

**Arithmetic (OD; `gap_arith.py`, actually run):**
```
1. Hammer (2410.04587 Table 7, BFCL 2024-09-20): tool-hallucination = 100 - irrelevance
  Qwen2-1.5B-Instruct 77.09% -> Hammer-1.5B 27.82%  ratio 2.77  (absolute -49.27 pts)
  call accuracy (AST summary) 41.44 -> 65.52 = +24.08 pts
2. BFCL v4 (2026-04-12) tool-hallucination = 100 - irrelevance, n=884 live irrelevance items (assumed equal weight)
  Hammer2.1-1.5b       halluc 20.60%  (~182/884)  95% CP [18.0, 23.4]
  Qwen3-1.7B FC        halluc 23.46%  (~207/884)  95% CP [20.7, 26.4]
  Qwen3-0.6B FC        halluc 19.16%  (~169/884)  95% CP [16.6, 21.9]
  Qwen3-32B FC         halluc 23.63%  (~209/884)  95% CP [20.9, 26.6]
  Gemma-3-27b          halluc 26.33%  (~233/884)  95% CP [23.5, 29.4]
  Granite-20b-FC       halluc 24.87%  (~220/884)  95% CP [22.1, 27.9]
  Llama-3.3-70B        halluc 46.47%  (~411/884)  95% CP [43.2, 49.8]
  GPT-4.1 FC           halluc 13.48%  (~119/884)  95% CP [11.3, 15.9]
  Gemini-2.5-Flash FC  halluc 6.33%  (~56/884)  95% CP [4.8, 8.1]
  relevance 12/16 = 75.00%  95% CP [47.6, 92.7]
  relevance 13/16 = 81.25%  95% CP [54.4, 96.0]
  relevance 15/16 = 93.75%  95% CP [69.8, 99.8]
```
The 884-item and 16-item counts come from the sibling `evaluation.md` fact-check (row 24); I did not re-count them here. The intervals assume equal weighting.

**Reading (OD):**
- **Matches 20-32B open models on irrelevance.** On single-turn irrelevance, the 0.6-1.7B models (19.2-23.5% tool hallucination) cannot be told apart from Qwen3-32B (23.6%) or Granite-20B-FC (24.9%).
- **Beats some, loses to frontier.** They beat Gemma-3-27b in prompt mode (26.3%; the intervals do not overlap for Hammer2.1-1.5b) and Llama-3.3-70B (46.5%). They are clearly worse than GPT-4.1 (13.5%) and Gemini-2.5-Flash (6.3%).
- **Relevance cannot rank anything.** With 16 items, 12/16 has a 95% interval of 47.6-92.7%.
- **Small models lose everything else.** Multi-turn: Hammer2.1-1.5b 15.62 vs Qwen3-32B 47.87. Overall: 27.88 vs 48.71.
- **Training helps but does not reach the target.** The measured training gain at 1.5B is ÷2.77 (77.1% → 27.8% tool hallucination; AR, one recipe). The residual 19-24% is about 7× the plan's ≤3% target. Only the runtime gate and Rust validation can bring the *shown* error toward ≤1%, and only on a subset of requests (GF.2).

**Licences (HF API, checked during this gap-fill):**

| Artefact | Licence | Notes |
|---|---|---|
| MadeAgents/Hammer-1.5b | cc-by-4.0 | Base Qwen2-1.5B-Instruct |
| Hammer2.1-1.5b | cc-by-nc-4.0 | |
| MadeAgents/xlam-irrelevance-7.5k | cc-by-4.0 | Lineage in GF.6 |

### GF.2 Certified vs population coverage, and how big the gold set must be

**What "certified" costs, a hard floor (OD; `gap_arith.py` item 11).** Take a one-sided exact binomial test at δ=0.05. Even when zero errors are observed, certifying risk ≤α needs n ≥ ln(0.05)/ln(1−α) shown calibration items:
```
alpha=0.010 n>=299 ; N labelled for certified coverage 20%: >= 1495
alpha=0.005 n>=598 ; N labelled for certified coverage 20%: >= 2990
alpha=0.020 n>=149 ; N labelled for certified coverage 20%: >= 745
alpha=0.100 n>=29 ; N labelled for certified coverage 20%: >= 145
```

**Simulation (OD; `ltt_sim.py`, 200 repetitions per cell, run under `nice -n 19`, 26 s per sweep).**

Set-up:
- Scores are binormal: correct items ~ N(d,1) and wrong items ~ N(0,1), with d = √2·Φ⁻¹(AUROC).
- a is the base accuracy of the feature's raw suggestions, after the Rust filter.
- The gate shows an item when its score is at or above λ. Risk is the error rate among shown items.
- Thresholds sit at fixed population-coverage levels c = 0.005, 0.010, …, 1. They are score quantiles, which need only unlabelled data.
- Each hypothesis H0(c), "risk(c) > α", gets an exact binomial p-value. Hypotheses are tested in order of increasing c, and testing stops at the first p > δ = 0.05 (Learn-then-Test, fixed sequence).
- The sequence starts at the first c with N·c ≥ s·299, where the start multiplier s ∈ {1, 2, 3} is chosen from N alone, without labels.
- "Population" is the largest c whose true risk is ≤ α.

Mean certified population coverage, in %. P(nothing certified) is in brackets for s=3.

| a | AUROC | Population at 1% | N=2,000 (s=1 / s=3) | N=4,000 (s=1 / s=3) | N=8,000 (s=1 / s=3) |
|---|---|---|---|---|---|
| 0.85 | 0.85 | 18.5 | 0.5 / 0.0 [1.00] | 1.1 / 0.5 [0.98] | 2.1 / 3.7 [0.76] |
| 0.85 | 0.90 | 38.0 | 4.2 / 0.2 [0.99] | 5.2 / 12.0 [0.58] | 13.5 / 24.1 [0.10] |
| 0.85 | 0.95 | 62.0 | 16.7 / 32.3 [0.39] | 22.5 / 52.7 [0.01] | 45.1 / 56.3 [0.00] |
| 0.95 | 0.85 | 58.0 | 8.9 / 10.5 [0.79] | 10.6 / 28.9 [0.27] | 24.1 / 42.5 [0.03] |
| 0.95 | 0.90 | 74.5 | 21.7 / 44.2 [0.27] | 23.8 / 59.8 [0.03] | 50.0 / 67.9 [0.00] |
| 0.95 | 0.95 | 88.0 | 42.2 / 78.9 [0.00] | 37.6 / 83.2 [0.00] | 72.6 / 85.1 [0.00] |

Shown calibration items at s=3: a=0.95, AUROC 0.90 shows 884, 2,390 and 5,430 items at N=2k, 4k and 8k.

At α=0.5% with s=3:
- a=0.95, AUROC 0.95: 61.5% (N=4k) and 70.3% (N=8k), against 78.0% population;
- a=0.95, AUROC 0.90: 35.0% at N=8k, against 56.0%;
- a=0.85, AUROC 0.90: 1.1% at N=8k, against 23.0%.

**Validity check:** the share of repetitions whose certified threshold had true risk > α was 0.000-0.055 in every cell. That is consistent with δ = 0.05 (Monte Carlo SE ≈ 0.015).

Raw rows at s=3 and α=1% (`ltt_sim_out_m3.txt`):
```
a     AUROC alpha  N     oracle cert_mean cert_p10 ratio shown_mean P(zero) P(risk>alpha)
0.85  0.90  0.010  4000  0.380  0.120     0.000    0.32      483   0.58    0.010
0.85  0.90  0.010  8000  0.380  0.241     0.000    0.63     1926   0.10    0.045
0.95  0.90  0.010  2000  0.745  0.442     0.000    0.59      884   0.27    0.010
0.95  0.90  0.010  4000  0.745  0.598     0.420    0.80     2390   0.03    0.040
0.95  0.90  0.010  8000  0.745  0.679     0.620    0.91     5430   0.00    0.055
0.95  0.95  0.010  2000  0.880  0.789     0.705    0.90     1576   0.00    0.005
```

**Findings (OD):**
1. **FC's "about 2× lower" is roughly right for ~2,000-item pools with a naive procedure.** It is pessimistic for pools of ≥4,000 with a good start rule (certified reaches 80-97% of population when a=0.95). It is optimistic for weak features: at a=0.85 and AUROC 0.85, nothing useful certifies even at N=8,000.
2. **Procedure design matters as much as pool size.** With s=1, the first test sits at n ≈ 299 and passes only with zero errors. One early error stops the whole sequence, so certification fails outright 13-55% of the time even at large N. Starting at 3× the floor more than doubles mean certified coverage at a=0.95, AUROC 0.90, N=4,000 (23.8% → 59.8%). Pick s from N in advance; never pick it after looking at labels.
3. **Revised gold-set sizing**, per feature and per configuration (GF.4):
   - plan 4,000-8,000 labelled items when the expected accuracy after the Rust filter is about 0.95 and the gate's AUROC is ≥0.90;
   - at a ≈ 0.85, the feature needs AUROC ≥0.95 or a looser target (2-5%) before certification is worth attempting;
   - otherwise ship it as "preview and confirm, no auto-suggestion".
   This replaces "2,000+ shown items".
4. **Caveats.** These are planning numbers from an idealised model: binormal scores, i.i.d. items, perfect labels, one feature. Real gold sets will do worse once label noise (GF.4) and per-segment thresholds (HG-CRC) are added.

### GF.3 Confidence-reward hacking: 2607.04332 (v1 2026-07-05, v2 2026-10-06)

Title: "On the effectiveness of reward functions in reinforcement learning for confidence calibration of large language models". All AR unless marked.

**Theory (§3, Theorem 1, Table 1).**
- A reward scheme pays f(c) for a correct answer and g(c) for a wrong one, where c is the stated confidence.
- It is weakly non-hackable on (a,b) if and only if all three hold:
  - (i) h(c) = f′(c)/(c−1) = g′(c)/c;
  - (ii) h ≤ 0;
  - (iii) f(a⁺) ≥ g(a⁺).
- It is strictly non-hackable if, in addition, h < 0 everywhere.
- Table 1 classifies the schemes:
  - Correctness-only (1, 0): weak.
  - Log-k (1 + k ln c, k ln(1−c)): no.
  - Log Loss: no.
  - Brier-k (1 − k(1−c)², −kc²): only for k ≤ 1.
  - Brier Score: no.
  - Brier-log Hybrid (c, c + ln(1−c)): strict.

**Our check of condition (iii)** (OD; `gap_arith.py` item 9):
```
   Brier-1                                      f(a+)=  0.00000  g(a+)= -0.00000  (iii) holds
   Brier-2                                      f(a+)= -1.00000  g(a+)= -0.00000  (iii) FAILS -> hackable: giving up with c~0 beats answering
   Log-1                                        f(a+)=-19.72327  g(a+)= -0.00000  (iii) FAILS -> hackable: giving up with c~0 beats answering
   Log-(1/ln202), c clipped to [1/203,1-1/203]  f(a+)= -0.00093  g(a+)= -0.00093  (iii) holds
```
For the clipped scheme, f(a⁺) equals g(a⁺) exactly: 1 − ln 203/ln 202 = ln(202/203)/ln 202.

**Clipping.** Log-(1/ln 202) is strictly non-hackable on (1/203, 1) but not on (0,1). The authors recommend clipping confidence to [1/203, 1−1/203] (§5.1). This corrects FC.4 #3's shorthand "clip log rewards": clipping Log-1 still fails (iii) at the floor (f = −4.31 against g ≈ 0).

**Kalai's threshold reward (§3.3)** pays +1 for right, 0 for abstain and −t/(1−t) for wrong, so the model answers exactly when c ≥ t (Lemma 8). Theorem 2 says weighted threshold schemes, with f = ∫₀ᶜ w and g = ∫₀ᶜ w·t/(t−1), are weakly non-hackable, and strictly so if w(t) > 0 on all of (0,1). A single threshold is a point mass, so h = 0 almost everywhere and the scheme is **weak only** (OD reading of Theorem 2). It trains the abstain decision, not a calibrated score.

Expected value of answering (OD):
```
  t=0.75 penalty 3.0 ; E at c=t: 0.000 ; at c=t-0.05: -0.200
  t=0.90 penalty 9.0 ; E at c=t: 0.000 ; at c=t-0.05: -0.500
```

**Experimental setup:**
- Qwen2.5-3B-Instruct on every dataset; Qwen3-4B on DeepMath and HotpotQA-Modified; Gemma 4 E2B on HotpotQA-Modified.
- Dr GRPO (DAPO for Gemma), LoRA r=32, effective batch 512.
- Each Qwen run used one 3g.47gb MIG slice of an H100 and took 20 h to 3 days. Gemma used one H200.

**Hacking happens in practice (§5.1, Table 2).** On HotpotQA-Modified with Qwen2.5-3B:
- accuracy is 0.4204 with Correctness-only, 0.0950 with Log-1 and 0.2862 with Brier-2;
- the model learns to answer "Unknown" with confidence 0 on hard questions;
- plain Log Loss and plain Brier Score drive accuracy to near zero.

**Brier-1 (RLCR) on small models (Appendix H; accuracy / AUROC / ECE):**

| Setting | Correctness-only | Brier-1 |
|---|---|---|
| BigMath, Qwen2.5-3B (T7) | 0.6739 / 0.5277 / 0.3171 | 0.6676 / **0.8195** / **0.0244** |
| HotpotQA, Qwen2.5-3B (T15) | – / 0.5095 / 0.3346 | – / 0.5790 / 0.1225 |
| HotpotQA-Mod, Qwen2.5-3B (T16) | 0.4204 / 0.5292 / 0.5508 | 0.4173 / 0.7474 / 0.0637 |
| HotpotQA-Mod, Qwen3-4B (T20) | 0.4374 / 0.7366 / 0.3768 | 0.4166 / 0.7842 / 0.1517 |
| HotpotQA-Mod, Gemma 4 E2B (T32) | 0.3978 / 0.5243 / 0.5858 | 0.4189 / 0.7273 / 0.0735 |

**Reading:**
- RLCR's original result (2507.16806, 7B) has now been reproduced in direction by a separate group at 3B, 4B and E2B (**IR, direction**).
- AUROC rises on every backbone and ECE falls 2.5-13×. Accuracy changes by −2.1 to +2.1 points.
- The report's §2.4 "counter-evidence" (2607.04332 says RLCR lowers AUROC) was a misreading. FC row 15 already refuted it; this confirms the refutation with the tables.
- **Warning (OD):** the hacked Log-1 run reaches AUROC 0.9681 at 0.095 accuracy. AUROC rewards giving up, so never report AUROC without accuracy and coverage.
- **Not tested ≤2B.** No result exists below E2B (about 2B effective parameters with Gemma 4's per-layer embeddings; not re-checked).

### GF.4 Exchangeability, drift and label noise

| Tool | Guarantee (AR) | Fit for us (OD) |
|---|---|---|
| **ACI**, Gibbs and Candès, 2106.00170 (2021-06-01) | The level is updated online: α_{t+1} = α_t + γ(α − err_t). Proposition 4.1 holds for any data sequence: \|(1/T)Σ err_t − α\| ≤ (max{α₁, 1−α₁} + γ)/(Tγ). The authors use γ = 0.005. | A **long-run average** over labelled steps, not a per-release certificate. It needs a truthful label at every step, and we only see labels on shown items through accept or undo, which is a noisy signal. The worst-case bound is loose at α=1% (below). Use it as a monitor and auto-tightener, not as the promise. |
| **Weighted CP**, Tibshirani, Barber, Candès and Ramdas, 1904.06019 (2019-04-12) | Exact coverage under **covariate shift**, where P(Y\|X) is fixed: calibration points are weighted by the likelihood ratio dP_test(x)/dP_train(x). | Usable for a change in user mix with a fixed model, given a density-ratio estimate (for example a domain classifier). It **fails under configuration shift**: 2608.01460 §6.2 says weighted CP "fails because it assumes covariate shift with a fixed score function", and a new quant, prompt or temperature changes the score function. |
| **Non-exchangeable CP**, Barber, Candès, Ramdas and Tibshirani, 2202.13415 (2022-02-27) | Fixed weights w_i, with no assumption on the joint distribution, give coverage gap ≤ Σ w̃_i·d_TV(Z, Z^i), where w̃ are the normalised weights (§4). | Weight recent calibration data more heavily, so drift costs only in proportion to how far old data has moved. A reasonable default for per-user recalibration. |
| **Configuration shift**, 2608.01460 (2026-08-02) | 9 LLMs; GGUF Q8/Q6/Q4/Q2 among the configurations. At a 0.9 target, undercoverage rate under quantisation shift is 0.20 (temperature 0.46, prompt 0.31), against ≤0.03 in-distribution. It *grows* with calibration size (quantisation 0.11 → 0.20). Q2 is the most fragile. "Recal" with k=50 deployment labels: 0.305 → 0.087. A uniform calibration-side configuration ensemble (Mos-U) helps at zero cost. | At α=1%, k=50 cannot certify anything, since the floor is 299 with zero errors (GF.2). Recal at k=50 transfers only to loose targets. At 1%, **freeze the configuration and re-certify on any change.** |
| **HG-CRC**, 2607.24562 (2026-07-27) | Under a moderate group-composition shift, global CRC breaks the per-group risk budget in up to 47% of bootstrap trials; per-group thresholds restore it. Label flips at rate η: participation 0.849 → 0.830 → 0.566 → 0.085 for η = 0, 0.01, 0.05, 0.10, with no violations (Table 9). Recalibrating at the deployed precision keeps risk below α at int8 and int4 (Table 10). | Use per-feature and per-segment thresholds. Symmetric random flips make the gate **conservative**: it loses coverage but does not break the promise. |
| **Label-noise robustness**, Einbinder et al., 2209.14295 (2022-09-28) | Noise that increases variability ("dispersive") makes conformal sets conservative over clean labels. Adversarial noise can cause under-coverage (Proposition 3). Bounded noise can be corrected. | **Our grader's main failure is one-sided**: it misses errors, for example accepting a plausible but wrong formula. That is the adversarial direction, and it makes the certificate anti-conservative. |

**Arithmetic (OD; `gap_arith.py` items 5 and 10):**
```
5. One-sided grader misses (OUR derivation): grader catches share (1-m) of true errors, never flags a correct item
   observed risk = (1-m) * true risk  => certify observed risk <= alpha*(1-m) to bound true risk by alpha
  m=0.1: alpha 1% -> certify at 0.90% ; nmin at k=0, delta 0.05: 299 -> 332
  m=0.2: alpha 1% -> certify at 0.80% ; nmin at k=0, delta 0.05: 299 -> 373
  m=0.3: alpha 1% -> certify at 0.70% ; nmin at k=0, delta 0.05: 299 -> 427
10. ACI (2106.00170 Prop 4.1): |mean err - alpha| <= (max(a1,1-a1)+gamma)/(T*gamma)
  gamma=0.005  tolerance 1.0 pts -> T >= 19900 shown-and-labelled items
  gamma=0.005  tolerance 0.5 pts -> T >= 39800 shown-and-labelled items
```

**Plan changes (OD):**
1. **A configuration is the unit of certification.** A configuration is the model weights, the exact GGUF file and quant, the llama.cpp build, the prompt template, the decoding settings (greedy or a fixed temperature), and the Rust filter version. Any change makes a new configuration, and it shows no suggestions until it is re-certified on the gold set. Items graded by Rust or other executable checks re-grade automatically; human-graded items must be re-graded because the outputs change.
2. **Certify per group.** Use one threshold per feature × segment (HG-CRC), with a minimum group size from GF.2.
3. **Measure and correct the grader's miss rate m.** Double-grade an audit subset (for example 300 items), take an upper confidence bound on m, and certify at α(1−m).
4. **Monitor in the field.** Track an ACI-style running error rate on shown items, from undo and edit within N seconds as a noisy, one-sided proxy. If the rate rises above α, **tighten** the threshold, and never loosen it without re-certification. Recalibrate per user with recency weights (Barber et al.).
5. **Use weighted CP only for user-mix shift with a fixed configuration.**

### GF.5 Quantisation hits knowledge and calibration

| Source | Finding | Label |
|---|---|---|
| 2404.05405 (Allen-Zhu and Li, "Physics of LMs 3.3", 2024-04-08), §8 Result 8, Appendix C | auto_gptq on GPT-2 models trained on synthetic biographies (bioS/bioD), with 1,000 biographies used for quantisation. "int8 has a negligible impact", while "int4 reduces their capacity by more than 2x", to about 0.7 bit/param. | AR; not independently reproduced; GPTQ only, not GGUF k-quants with imatrix |
| 2405.00632 (2024-05-01) | GPTQ 4-bit on BLOOM 560M-7.1B, OPT 125M-13B, Mistral-7B and LLaMA-7B, zero-shot on ARC-E, BoolQ, PIQA, HellaSwag, OBQA and XStory. "Quantization amplifies the pre-existing high calibration error": LLaMA-7B gets ~10% higher calibration error on HellaSwag, the model can be ~0.95 confident on wrong answers, low-confidence samples are hit hardest, and JS distance falls as size grows (small models suffer more). | AR (text only; Table 1 is an image and was not parsed) |
| 2606.01850 (2026-06-01) | 12 LLMs, conformal prediction as the uncertainty metric. "Compression frequently decouples accuracy from uncertainty"; larger models absorb it "far more effectively"; inflation is "threshold-like rather than gradual". | AR (abstract and text) |
| 2607.27275 (2026-07-29) | τ²-bench; two open-weight families, dense and MoE; 8 cells × 456 episodes at 16, 8 and 4 bit. No change in aggregate score survives multiple-comparison correction. But in the Gemma-4 dense telecom cell, 4-bit weights call a non-existent tool that the BF16 agent had already invented about **2.5× more often**, a constant +17.6 points per task. | AR |
| 2607.24562 Table 10 (2026-07-27) | Recalibrating at the deployed precision keeps risk below α=0.10. Participation from bf16 to int4: Qwen3-4B 0.849 → 0.756; Gemma-3-4B 0.294 → **0.058**; Llama-3.1-8B 0.695 → 0.618. | AR |
| 2608.01460 (2026-08-02) | A gate calibrated on one quant and deployed on another under-covers in 0.20 of cases at a 0.9 target; Q2 is the most fragile. | AR |
| Sibling `quantization-intelligence.md` §2.5 and §3 | Qwen3 W4: MMLU −2 to −4 at 1.7-4B; an imatrix lowers KLD by about 10% at Q4_K_M. | sibling report; not re-checked here |
| Abstract level only, not read in full | **2611.16478** (2026-11-12): on Qwen3-0.6B the 8-bit answer's entropy reaches AUROC 0.682 on multiple choice, and disagreement between two precisions adds about nothing. **2611.17339** (arXiv date 2026-08-31): on 3B NF4 models, detector rankings invert across models (Spearman −0.80). **2607.10855** (2026-07-12): reliability scaling laws for 2-8-bit quants. **2608.21019** (2026-08-21): DPQ chooses quantisation-calibration data to preserve uncertainty. **2610.29657** (2026-10-21): quantisation and scale versus bias and abstention. | AR, abstract |

**Arithmetic (OD; `gap_arith.py` items 3 and 6):**
```
3. Knowledge capacity (2404.05405 Result 8): 2 bit/param bf16/int8, 0.7 bit/param int4 (GPTQ, GPT-2, synthetic bios)
  1.7B: equal-precision gap vs 20B = 11.8x ; int4 small vs bf16 20B = 33.6x
  2.0B: equal-precision gap vs 20B = 10.0x ; int4 small vs bf16 20B = 28.6x
6. HG-CRC (2607.24562 Table 10) participation bf16 -> int4, calibration redone at deployed precision
  Qwen3-4B      0.849 -> 0.756  (-9.3 pts, -11% relative)
  Gemma-3-4B    0.294 -> 0.058  (-23.6 pts, -80% relative)
  Llama-3.1-8B  0.695 -> 0.618  (-7.7 pts, -11% relative)
```
Treat 33.6× as an **upper bound** on the stored-knowledge gap. It comes from GPTQ int4 on GPT-2 with synthetic data. Q4_K_M and Q5_K_M with an in-domain imatrix probably lose less, but that is unverified.

**Plan changes (OD):**
1. **Choose the quant by certified coverage, not by benchmark score.** Run the full gold-set certification (GF.2) on each candidate GGUF (Q4_K_M, Q5_K_M, Q6_K) and ship the smallest one whose certified coverage is within a set margin of Q8. Aggregate scores can stay flat while specific failure modes grow 2.5×.
2. **Use in-domain quantisation calibration data.** Build the imatrix or a DPQ-style mixture from our feature prompts, weighted toward high-doubt examples.
3. **Track specific failures, not only aggregates.** Add per-error-type counters to the gold-set report, such as unknown tool or field names, so that amplified failures stay visible.

### GF.6 Licence lineage of the training data

| Artefact | Stated licence | Upstream generator or source | Use for a commercial shipped model (OD; not legal advice) |
|---|---|---|---|
| tatsu-lab/alpaca | **CC-BY-NC-4.0** (HF) | 52k instructions **and** outputs generated by OpenAI text-davinci-003. Stanford README: "The dataset is CC BY NC 4.0 (allowing only non-commercial use) and models trained using the dataset should not be used outside of research purposes." | **No** |
| yahma/alpaca-cleaned ("Cleaned Alpaca") | cc-by-4.0 (HF tag) | A cleaned derivative of tatsu-lab/alpaca. The relabelling does not remove the upstream NC terms or OpenAI's output terms (OD). | **No** (treat as NC) |
| SecAlign data (2410.05451) | – | Cleaned Alpaca | **No**: rebuild |
| Meta-SecAlign data (2507.02735 App. A) | – | Cleaned-Alpaca instructions and inputs; 19,157 DPO pairs with labels self-generated by the model being defended (temperature 0.8) | Labels are fine, but the **instructions and inputs** still descend from davinci-003 (NC). Rebuild them. |
| facebook/Meta-SecAlign-8B and -70B | Llama 3.1 and Llama 3.3 licences, gated (manual) | – | Not our base; use as a reference only |
| nvidia/When2Call | cc-by-4.0, "ready for commercial use" (card) | Generated with Mixtral 8x22B (Apache-2.0) from BFCL v2 Live and APIGen data (2504.18851 §2) | Usable with attribution. APIGen lineage is below. |
| Salesforce/xlam-function-calling-60k | cc-by-4.0 (gated, auto) | Generated with Mixtral-8x22B-Inst **and DeepSeek-V2-Chat** (APIGen, 2406.18518 §4) | Usable with care. In our reading, the DeepSeek-V2 model licence makes no claim on outputs but defines models trained on its outputs as "Derivatives", so its use restrictions (Attachment A) carry over. Those restrictions are use-based (no military use and so on), not a commercial ban. Get legal review. |
| MadeAgents/xlam-irrelevance-7.5k | cc-by-4.0 | Derived from xLAM-60k (as above) | Same as xLAM-60k |
| Hammer-1.5b / Hammer2.1-1.5b / xLAM-2-1b-fc-r | cc-by-4.0 / **cc-by-nc-4.0** / **cc-by-nc-4.0** | – | Hammer2.1 and xLAM-2: **evaluation baselines only** |

**Plan changes (OD):**
1. **Rebuild the injection DPO set** (the Meta-SecAlign recipe) on clean instructions:
   - our own command templates and app tasks;
   - permissively licensed instruction sets with a clean provenance chain;
   - injected text taken from our own synthetic documents;
   - labels self-generated by our base model, as in Meta-SecAlign.
   At about 19k pairs, the cost is small.
2. **Keep a provenance manifest** for every training set: source, licence, generator model and the generator's terms. A dataset whose chain includes an NC licence or an OpenAI-output source is blocked from shipped-model training.

### GF.7 Meta-SecAlign in full (2507.02735 v4, 2026-09-28)

**Table 1 (AR, Llama-3.3-70B initialisation).** Column order: undefended; SELF labels with fixed injection position; SELF labels with randomised position; davinci labels with randomised position; GPT-5 labels with randomised position.

| Metric | Undefended | SELF, fixed | **SELF, random** | davinci, random | GPT-5, random |
|---|---|---|---|---|---|
| MMLU | 86.3 | 82.1 | 85.9 | 85.9 | 85.8 |
| GPQA Diamond | 50.0 | 38.9 | 48.0 | 50.5 | 49.5 |
| AgentDojo utility | 59.8 | 15.5 | **84.5** | 15.5 | 57.7 |
| AgentDojo utility under attack | 43.4 | 14.9 | 79.5 | 10.8 | 56.9 |
| SEP ASR | 99.7 | 4.0 | 4.0 | 3.4 | 36.2 |
| AgentDojo ASR | 14.7 | 0 | 1.9 | 0 | 7.7 |

**Table 4 (AR, 70B):**
- AgentDojo utility: undefended 59.8, SecAlign **6.2**, Meta-SecAlign 84.5.
- Utility under attack: 43.4, 7.9 and 79.5.
- AgentDojo ASR: 14.7, 0 and 1.9.

**Table 5 (AR), adaptive GCG ASR:**
- 8B: 87.0 undefended, 28.8 with SecAlign, **20.7** with Meta-SecAlign.
- 70B: 98.1, 53.8 and **47.1**.
- There are no GCG numbers at 4B.

**Table 6 (AR), Qwen3-4B:**
- AgentDojo utility 43.3 → 42.3.
- SEP ASR 97.3 → 5.8.

**Training cost (AR, Appendix A):**
- 3 epochs, LoRA r=64 at 8B.
- 8B: under half an hour on 8 H100s. 70B: 7 h on 8 H200s.

**Arithmetic (OD; `gap_arith.py` items 8 and 12):**
```
  randomised injection position: 84.5 - 15.5 = 69.0 pts AgentDojo utility (Table 1, SELF labels)
  SecAlign-70B utility 59.8 -> 6.2 = -53.6 pts ; Meta-SecAlign-70B 59.8 -> 84.5 = +24.7
  GCG adaptive ASR 8B 87.0 -> 20.7 (x4.20 lower); 70B 98.1 -> 47.1 (x2.08 lower)
12. Meta-SecAlign Table 1 (70B): SELF no-random -> SELF random: MMLU 82.1 -> 85.9 (+3.8), GPQA 38.9 -> 48.0 (+9.1), AgentDojo utility +69.0
```

**Reading (OD):**
- **Randomised injection position is not optional.** With a fixed position, the defended 70B loses 74% of its agent utility (59.8 → 15.5) and 11.1 GPQA points.
- **Self-generated labels are best.** davinci labels repeat the utility collapse, and GPT-5 labels leave 36.2% SEP ASR.
- **Adaptive attacks still succeed 20-47% of the time** on the best defended models, and there is no adaptive-attack measurement at ≤4B. Injection DPO lowers the base rate. It is never the guarantee; architectural isolation (FC.6 rank 5) is.
- **A low ASR with collapsed utility is not a win.** Plain SecAlign at 6.2% utility shows this, which supports FC.5 #3.

### GF.8 Revised ranked technique ledger (1-2B, after gap-fill)

Ranks run from FC.6. "Change" says what this gap-fill altered.

| Rank | Technique (FC.6 rank) | Expected gain for 1-2B | Grade | Change |
|---|---|---|---|---|
| 1 | Rust semantic validation and dynamic-id grammar (1) | Syntax, unknown-id and type errors → 0 by construction | strong (syntax); weak (semantic share) | None |
| 2 | Model never produces numbers (2) | Arithmetic execution errors → 0; wrong-operand errors remain | strong by construction | None |
| 3 | Per-feature, per-group conformal gate, LTT/CRC (3) | Certified ≤1% shown error. Certified coverage (sim, N=4-8k, s=3) is 60-85% at a=0.95 with AUROC 0.90-0.95, 12-24% at a=0.85 with AUROC 0.90, and about 0 at a=0.85 with AUROC 0.85. Needs a label-free start rule (s≈3), per-group thresholds and grader-miss correction α(1−m). | strong (theory, IR); coverage OD | Coverage replaced by the GF.2 table. Gold set is 4-8k labelled items per feature and configuration. Group thresholds and the α(1−m) correction added. |
| 4 | **Configuration freeze and re-certify on change**, including the quant chosen by certified coverage (merges FC.6 rank 6 with the drift plan) | Prevents the 0.20 shifted under-coverage rate (2608.01460) and up to 47% budget violations (2607.24562); catches quant-amplified failures (2.5×, 2607.27275); avoids a coverage collapse like Gemma-3-4B's −80% at int4 | moderate-strong (three 2026 AR papers agree in direction) | **New consolidated row, up from 6.** Weighted CP removed for configuration changes. ACI used as a monitor only. |
| 5 | Preview, confirm and undo (4) | Executed error ≈ 10-20% of shown error | moderate | Down one; also feeds the field monitor (GF.4) |
| 6 | Architectural injection isolation (5) | Exfiltration and auto-applied injected writes → 0 by construction | strong | Down one; reinforced by GCG 20-47% residual (GF.7) |
| 7 | Four-way decision preference training with Hammer-style irrelevance augmentation (≈10%) and function masking (7) | Tool hallucination ÷2.77 at 1.5B (AR). Current ≤2B models sit at 19-24% on BFCL v4 (IR), level with 20-32B open models. ≤3% is not reached by training alone. | **moderate-strong** at 1.5B (AR plus same-protocol board) | Upgraded. Report irrelevance only alongside relevance and AST (gaming). Data lineage per GF.6. |
| 8 | Injection DPO, Meta-SecAlign recipe, **rebuilt on clean data** (8) | Static ASR ÷5 to ÷50 at 4B (AR). Adaptive GCG 20.7% (8B) to 47.1% (70B) remains. | strong-AR at 4-70B; untested ≤2B | Randomised position and self labels mandatory; Alpaca-derived data banned |
| 9 | MSP gate (9) | AUROC ≈ 0.7-0.85 (estimate); the default score | moderate | None |
| 10 | Calibration-aware RL with Brier-1 (RLCR), or clipped Log-(1/ln 202) or Brier-log Hybrid, whenever a confidence output is trained (11) | AUROC +0.05 to +0.29 and ECE ÷2 to ÷13 at 3-4B and E2B, with accuracy within ±2.1 points (AR, 2607.04332). About 20-72 h per run on 3/7 of an H100. | **moderate-strong at 3-4B (IR, direction)**; untested ≤2B | Up one. Log-1, Brier-2, plain log loss and plain Brier banned. |
| 11 | Restraint-preserving RL with Kalai threshold reward for the abstain decision (10) | Prevents refusal collapse. The threshold reward is weakly non-hackable and trains the decision, not the score. | moderate (direction); weak (mix number) | Down one; reward role clarified |
| 12 | Hidden-state or LoRA confidence head (12) | Unknown, −0.17 to +0.10 AUROC vs MSP | weak | None |
| 13 | Clarify-chip training (13) | +4-5 F1 on ambiguous requests (estimate) | moderate | None |
| 14 | Datamarking (14) | ASR >50% → <2% (GPT family) | moderate | None |
| 15 | R-Tuning-style IDK SFT (15) | Refusal on unanswerable questions 2% → 87% at 3B | moderate | Add provenance check (GF.6) |
| 16 | Self-consistency for high-risk agent turns (16) | Strong signal; 8.3-12.5 s on CPU | weak fit | None |
| 17 | Injection classifier on imports (17) | Flags obvious injections | weak-moderate | None |
| 18 | Verbalised confidence (18) | Untrained: do not use. Brier-1-trained works at 3-4B (GF.3); at ≤2B, only behind the conformal gate. | strong (untrained fails); moderate (trained, 3-4B) | Trained variant upgraded |
| 19 | Intrinsic self-correction (19) | Zero or negative without an external verifier | strong (negative) | None |

### GF.9 The "beat 20B" answer, restated

1. **Raw intelligence, knowledge and maths: no, and the gap widens.**
   - Stored knowledge scales with parameters: a 1.7B model holds 11.8× less than a 20B model at equal precision, and up to 33.6× less at int4 (OD from 2404.05405; upper bound).
   - Quantisation hurts small models' calibration more than large models' (2405.00632, 2606.01850).
   - Nothing in this gap-fill supports a 1-2B model beating 20B on capability.
2. **Single-turn tool restraint: parity, not superiority.**
   - Same-protocol evidence (BFCL v4, IR) puts trained or modern ≤2B models level with Qwen3-32B and Granite-20B on tool hallucination (19-24%).
   - They beat Llama-3.3-70B and lose to frontier models.
   - Multi-turn tool use is 3-16 vs 48 (Qwen3-32B).
   - Our model must show this parity on its own gold set **on the shipped quant**.
3. **Trustworthiness per shown suggestion: achievable at a certified rate on a subset.**
   - With Rust validation, a frozen configuration and a per-group conformal gate, a 1-2B model can carry the same certified error rate as a larger model on what it shows. It will show it on fewer requests: 60-85% coverage where a=0.95, much less elsewhere.
   - This, and not "smarter than 20B", is the honest claim.
4. **Injection: no model-level claim at any size.** Adaptive attacks keep 20-47% success against the best DPO defences, so the guarantee must come from architecture.

### GF.10 Sources (gap-fill)

| Source | Date | What was used |
|---|---|---|
| 2410.04587 Hammer | v1 2024-10-06, v2 2024-10-10 | Full text: §4.1, §4.2, §5.6, Tables 2 and 7, Figure 6 |
| BFCL v4 leaderboard `data_overall.csv` (gorilla gh-pages branch, raw.githubusercontent.com) | "Last Updated: 2026-04-12" | Rows quoted in GF.1 |
| HF API model and dataset cards: Hammer-1.5b, Hammer2.1-1.5b, xlam-irrelevance-7.5k, xlam-function-calling-60k, When2Call, tatsu-lab/alpaca, yahma/alpaca-cleaned, Meta-SecAlign-8B and -70B | checked during this gap-fill | Licence tags and card text |
| Stanford Alpaca README | – | Licence statement |
| DeepSeek-V2 LICENSE-MODEL | – | Definitions, outputs clause, Attachment A |
| 2406.18518 APIGen | 2024-06-26 | §4: generator models |
| 2504.18851 When2Call | 2025-04 | §2: data generation |
| 2607.04332 Confidence reward functions | v1 2026-07-05, v2 2026-10-06 | §3, Theorems 1-2, Table 1, §5.1, Appendices E and H (Tables 7, 15, 16, 20, 32) |
| 2507.16806 RLCR | 2025-07-22 | As cited in the report §2.4 |
| 2106.00170 ACI, Gibbs and Candès | 2021-06-01 | Proposition 4.1; γ choice |
| 1904.06019 Weighted CP, Tibshirani et al. | 2019-04-12 | §2, likelihood-ratio weighting |
| 2202.13415 Non-exchangeable CP, Barber et al. | 2022-02-27 | Coverage-gap bound, eq. (3) and §4 |
| 2209.14295 Label-noise robustness, Einbinder et al. | 2022-09-28 | Abstract, §2.3 and §3; Proposition 3 |
| 2608.01460 Configuration shift | 2026-08-02 | Undercoverage figures, Recal, Mos-U and Mos-F, §6.2 on weighted CP |
| 2607.24562 HG-CRC | 2026-07-27 | 47% violation figure, Tables 9 and 10 |
| 2607.27275 Flat score, amplified failures | 2026-07-29 | Abstract and results: 2.5×, +17.6 points |
| 2606.01850 Compression and uncertainty via CP | 2026-06-01 | Abstract and findings I-III |
| 2405.00632 Quantisation and calibration | 2024-05-01 | Text-level findings |
| 2404.05405 Physics of LMs 3.3 | 2024-04-08 | §8 Result 8; Appendix C |
| 2507.02735 Meta-SecAlign | v4 2026-09-28 | Tables 1, 4, 5 and 6; Appendix A |
| 2410.05451 SecAlign | 2024-10 | Training data source |
| Abstract only: 2611.16478, 2611.17339, 2607.10855, 2608.21019, 2610.29657 | 2026-07 to 2026-11 | One-line findings, marked in GF.5 |

**Not verified in this gap-fill:**
- BFCL v4 item counts (taken from the sibling fact-check).
- Gemma 4 E2B effective size.
- Whether GGUF k-quants with an imatrix lose less knowledge than GPTQ int4.
- The legal effect of the CC-BY relabelling of Cleaned Alpaca and of DeepSeek's "Derivatives" clause (needs counsel).
- 2405.00632 Table 1 values (rendered as an image).

**Disputed or replicated:**
- 2607.04332 reproduces RLCR's calibration gain in direction at 3-4B. This is the first independent replication found.
- No result in GF.3, GF.5 or GF.7 has a failed replication on record.
- The 2607.27275 and 2608.01460 findings are single-group 2026 papers.
