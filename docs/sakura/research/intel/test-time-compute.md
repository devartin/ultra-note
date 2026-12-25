# Test-time compute for a 1–2B on-device model

**Dimension:** test-time compute (thinking, sampling, verification, speed-ups, latency budgets).
**Date:** 2026-12-15. **Scope:** a 1–2B model (or the 4B default on a 6 GB GPU) running llama.cpp GGUF Q4–Q6 in a Rust sidecar, with grammar-constrained tool calls. It writes formulas, queries and patch sets. The Rust engines compute every number, and the user previews every change. There is no chatbot.

**Labels used throughout**

| Tag | Meaning |
|---|---|
| **[AR]** | Authors report: the paper or vendor card states it. Not checked by anyone else that we know of. Vendor model-card numbers are [AR] and use the vendor's own harness. |
| **[IR]** | Independently reproduced: a second party ran it (for example the Hugging Face reproduction of Snell/DeepMind-style search). |
| **[OD]** | Our derivation: arithmetic or modelling done here. The script is `work-test-time-compute/scripts/ttc_arith.py`; its output is in Appendix A. |
| **[UV]** | Unverified: recalled, read from an image we could not open, or estimated. Do not build on it without checking. |

**How the sources were read (limits).** arXiv, OpenReview, Semantic Scholar, ACL Anthology, github.io and GitHub HTML returned HTTP 403 from this environment. Paper titles, dates and abstracts come from the Hugging Face papers API. Model facts come from Hugging Face model cards (raw README). llama.cpp facts come from raw GitHub files on `master`, fetched 2026-12-15. Full-text tables were *not* readable, so any number that is not in an abstract, README or card is marked [UV]. The shared web-search budget for this session ran out partway through, so the 2026 literature is covered less fully than 2024–25.

---

## 0. Bottom line

1. **Test-time compute adds steps, not knowledge.** A 2B model stores at most about 4 Gbit of facts; a 20B model stores about 40 Gbit (2 bits/parameter, Allen-Zhu & Li [S74], [OD] arithmetic). No sampling or thinking closes that gap. The 2026 vendor numbers agree. In thinking mode, Qwen3.5-2B scores MMLU-Pro 66.5 and GPQA-Diamond 51.6, against 86.1 and 85.5 for Qwen3.5-27B [AR, S77, S78].
2. **Where it does work, it needs a verifier.** "1B beats 405B" [S2] and "3B beats 70B" [S3, IR] hold on MATH-500, with a separate 1.5B–72B process reward model (PRM) and N up to 512. The 1B system fails on AIME24 [S2]. Count the PRM's parameters and the "1B" system is really 2.5B–73B of weights (1B policy + 1.5B–72B PRM); in the reproduction it is 9B (1B + 8B PRM). Imperfect verifiers cap resampling below a strong model's single-sample accuracy [S26]. Counting memory traffic, compute spent on small models looks better on paper than it is in practice [S36].
3. **This product has an unusually good verifier for free:** its own engines. A formula must parse, type-check and evaluate. A filter must compile and return rows. A patch set must apply in a dry run and keep invariants. Generate → execute → repair → vote by execution result is the best-documented way for small models to gain on code and SQL [S40–S42, S46, S48]. It is cheap here because the engines are in-process Rust. **The engines check validity, not intent.** The ceiling is set by outputs that are wrong but valid, which only user preview catches ([OD] §2.3).
4. **Thinking at 2B is expensive on the default hardware and easily wasted.** On a 4-core laptop at 12–18 tok/s, 512 thinking tokens take 28–43 s and 2,048 take 2–3 min ([OD] §4). Vendor maths scores at 2B, such as MiniCPM5-2B AIME25 86.5 [AR, S80], come from budgets of 32K–82K tokens. That is 30–75 minutes per problem on that CPU. Thinking also loops more often at 2B (the Qwen3.5-2B card warns of this [S77]), and longer thinking can lower accuracy [S13, S14, S18–S20].
5. **Default policy.** Answer at once, grammar-constrained, with the engine checking the result, and repair once using the engine's error message. Sample 2–4 times and vote on execution results only where the tier has idle compute: always on a GPU or Apple Silicon; on a 4-core CPU only when k ≤ 3, which the roofline says is nearly free. Think only for multi-step plans on GPU or Apple Silicon, and for background work. Cap thinking with `--reasoning-budget` or a counter in our own sampler. Show nothing rather than a doubtful answer.
6. **Speed.** llama.cpp `master` now has self-speculation with Qwen3.5's own MTP head (`--spec-type draft-mtp`, merged 2026-05-16; vendor reports about 1.5–2× [AR, S82, S83]). It also has `ngram-mod` speculation, which suits edits that copy the input, and DSpark/DFlash/EAGLE-3 drafters. Two catches. (a) The safe API of the `llama-cpp-2` crate we chose [sibling rust-inference.md] has no speculative loop or reasoning budget; those live in llama.cpp's `common/` and `server` code. We must write them in Rust or use the `llama-server` fallback. (b) On a 4-core CPU, speculative verification and parallel sampling compete for the same idle compute ([OD] §3.5).
7. **Inline (<200 ms) on the worst CPU tier is out of reach for a 2B model.** Generating 8 tokens takes 0.47–0.93 s there. The first token can appear in about 0.13 s if the prompt is prefilled while the user types ([OD] §4.2). Inline needs streaming and the 300 ms p50 / 600 ms p95 budget from ambient-ux, or a smaller model. It is easy on a GPU, about 0.08 s.

**Can a 1–2B model beat 20B-class models?** On broad knowledge, open-ended reasoning and long-horizon agents: **no**. On competition maths: **only in vendor reports, only against 2025-generation 20–30B models, and only with tens of thousands of thinking tokens** (MiniCPM5-2B 86.5 against Qwen3-30B-A3B-Thinking-2507 85.0 on AIME25, both [AR]). That does not fit an interactive app on our hardware. On *this app's narrow structured tasks* (formulas, filters, queries, patch sets), with domain fine-tuning, retrieval of the schema, grammar constraints and engine-verified sampling: **plausibly yes against a general-purpose 20B used zero-shot**. Precedent: FLAME, a 60M formula model, beat 12B and 175B Codex in 10 of 14 settings [S55]; CSC-SQL 3B reaches 65.28% on BIRD dev [S48]. It would **not** beat a 20B given the same fine-tuning and the same verifiers. See §7.

---

## 1. What the literature says about test-time scaling

### 1.1 Compute-optimal allocation

| Claim | Setting | Label | Source |
|---|---|---|---|
| Allocating compute per prompt (by difficulty) is **>4× more efficient** than best-of-N. In a FLOPs-matched test, a small model with test-time compute **beats a 14× larger model**, but only on problems where the small model already has "somewhat non-trivial" success. | PaLM 2-S*, MATH; PRM search and sequential revision | AR | Snell et al. 2408.03314 [S1] |
| With compute-optimal test-time scaling, **Llama-3.2-1B beats Llama-3.1-405B on MATH-500**. 0.5B beats GPT-4o; 3B beats 405B; 7B beats o1 and R1 on MATH-500 and AIME24. The best strategy depends on the policy model, the PRM and the difficulty. | Policy 0.5B–72B; PRMs Math-Shepherd-7B, RLHFlow-8B, Skywork-PRM 1.5B/7B, Qwen2.5-Math-PRM-7B/72B; N up to 512; 1×A100-80GB per policy ≤14B | AR | Liu et al. 2502.06703 (2025-02-10) [S2] |
| The 1B result **does not hold on AIME24**: at N=512 the 1B is below 405B there. | Same | AR (paper text, via repo README) | [S2] |
| Exact numbers: Llama-3.2-1B 72.2 vs 405B 71.4 on MATH-500 | Table 3 | **UV** (recalled; table not readable) | [S2] |
| **Reproduction:** Llama-3.2-1B-Instruct with an **8B PRM** (RLHFlow Llama3.1-8B-PRM-Deepseek-Data). Majority vote plateaus near N=64; weighted best-of-N plateaus near N=256. Beam search at N=4 equals best-of-N at N=16 (4× cheaper); at N=16 it equals best-of-N at N=256. Beam search at N=32 matches Llama-3.1-8B-Instruct. DVTS is better at large N. Compute-optimal 3B beats Llama-3.1-70B. | MATH-500, T=0.8, beam width 4, ≤40 steps | **IR** | Beeching, Tunstall, Rush (HF, Dec 2024) [S3] |
| Llemma-7B with tree search is competitive with Llemma-34B on MATH500 at 2× fewer FLOPs. | MATH500 | AR | Wu et al. 2408.00724 [S4] |
| A 3B model reaches **72.4% on MATH-500 within 10 s** and a 32B reaches 82.3% within 1 min, using branch-parallel search plus speculative decoding. Compute-optimal is **not** latency-optimal. | GPU serving | AR | Wang et al. 2505.19634 [S38] |

**Caveats for us.**
- Every headline "small beats big" result uses a **second model** (a PRM of 1.5B–72B). Our constraints rule out a second model, and memory rules out a 7–8B PRM on 8 GB machines.
- The gains come from MATH-500-type problems, where the small model already has a reasonable success rate. On hard problems (AIME24) they shrink or reverse [S1, S2].
- These are GPU-FLOP comparisons. Our default hardware is bandwidth-bound and latency-bound (see §1.9 Kinetics and §4).

### 1.2 Repeated sampling: coverage grows, selection does not keep up

- **Coverage scales log-linearly with samples [AR, S5].** On SWE-bench Lite, solve rate rises from 15.9% (1 sample) to 56% (250 samples) when unit tests can pick. On GSM8K and MATH, coverage passes 95% at 10,000 samples. Majority voting and reward models **plateau after several hundred samples**.
- **Imperfect verifiers cap resampling [AR, S26].**
  - With imperfect unit tests (HumanEval, MBPP), a model's false-positive rate correlates strongly with its single-sample accuracy.
  - So "no amount of inference scaling of weaker models can enable them to match the single-sample accuracy of a sufficiently strong model".
  - When a false positive costs more than abstaining, "the optimal number of samples can be less than 10".
- **Inference-time scaling for complex tasks [AR, S37].** Gains shrink as task complexity rises. Gains from perfect verifiers are large.
- **RL with verifiable rewards narrows exploration [AR, S35].** Base models have higher pass@k at large k than their RL-tuned versions. RL raises pass@1, which is what an interactive product uses.

### 1.3 Search with process reward models (PRMs)

- **PRM quality decides everything.**
  - Qwen's PRM lessons [AR, S24]: PRMs trained with Monte-Carlo labels are weak, and best-of-N evaluation is biased.
  - ThinkPRM [AR, S27]: generative PRMs at 1.5B/7B/14B trained with 1% of PRM800K labels.
  - Setlur et al. [AR, S25]: methods that use a verifier beat methods without one as compute grows.
- **GenRM vs self-consistency.** Self-consistency is **more compute-efficient** than generative verification at practical budgets. GenRM needs **up to 8× the compute** just to match self-consistency [AR, S28].
- **rStar-Math [AR, S10].** MCTS plus a process preference model. Qwen2.5-Math-7B goes from 58.8 to 90.0 on MATH; Phi3-mini-3.8B from 41.4 to 86.4; AIME 53.3%. It uses 64 rollouts per problem and a 7B preference model: far beyond an on-device budget.
- **Verdict for us:** PRM search is the strongest maths lever in the literature, but it is a background-only, larger-tier technique. It also breaks the "no second model" rule unless the policy model scores its own steps, which is weak at 2B [S31].

### 1.4 Self-consistency and cheaper variants

| Method | Result | Label | Source |
|---|---|---|---|
| Self-consistency (majority vote over sampled chains) | GSM8K +17.9, SVAMP +11.0, AQuA +12.2 (large models, 40 samples) | AR | Wang et al. 2203.11171 [S6] |
| Adaptive-Consistency (stop when the vote is settled) | Up to **6.0× fewer samples**, <0.1% average accuracy drop (13 datasets) | AR | 2305.11860 [S29] |
| Early-stopping self-consistency (ESC) | Samples cut by 33.8% on MATH, 80.1% on GSM8K at comparable accuracy | AR | 2401.10480 [S30] |
| DeepConf (filter or stop traces by token confidence) | AIME25 up to 99.9% at @512; **up to 84.7% fewer tokens** than full parallel thinking | AR | 2508.15260 [S23] |
| Shortest-chain voting (short-m@k) | The shortest chain is up to **34.5% more accurate** than the longest for the same question. short-1@k matches majority vote with up to 40% fewer thinking tokens; short-3@k cuts wall time by up to 33%. | AR | 2505.17813 [S19] |

**[OD] model (Appendix A §6).** Assume independent samples. A problem's correct-answer probability is p, and its most common wrong answer has probability q.
- **Majority vote only helps where p > q.**
  - (p, q) = (0.5, 0.1) rises from 0.50 to 0.94 at k=8.
  - (0.4, 0.4) stays at 0.50.
  - (0.3, 0.4) barely moves: 0.30 → 0.32–0.37, then falls back to 0.32 at k=16.
- **On an illustrative benchmark of mixed difficulty**, single-sample accuracy is 0.63.
  - maj@k reaches 0.69 at k=3, 0.75 at k=8 and 0.79 at k=64. It plateaus.
  - A perfect verifier would reach 0.84 at k=3 and 0.94 at k=8.
  - This matches the reproduced plateau at N≈64 [S3] and Brown's plateau [S5].
- **Independence overstates the gains.** Samples from one small model are correlated, so real gains are smaller.

### 1.5 Sequential scaling: long chains of thought and budget control

- **s1 [AR, S9].** 1K curated examples plus "budget forcing", which appends "Wait" to extend thinking or forces the end of thinking. AIME24 rises from 50% to 57% when extrapolating (32B model).
- **DeepSeek-R1 [S11] and Qwen3 [S12]** (thinking budget built into the Qwen3 report). Distilled 1.5B reasoners exist.
  - DeepScaleR-1.5B-Preview: AIME24 **43.1** (pass@1 averaged over 16 samples), up from 28.8 for R1-Distill-Qwen-1.5B; MATH-500 87.8 [AR, S76].
  - Its training context grew 8K → 16K → 24K, so its scores assume long traces.
- **L1 / LCPO [AR, S21].** Training for length control lets a 1.5B model obey a token budget. At equal reasoning length it beats GPT-4o.
- **Phi-4-mini-reasoning (3.8B) [AR, S75].** AIME 57.5, MATH-500 94.6, GPQA-D 52.0. Generation used `max_new_tokens=32768`, temperature 0.8. The card itself says the model "does not have the capacity to store too much factual knowledge".

### 1.6 Overthinking and adaptive thinking

This is the strongest counter-evidence to "always think".

| Finding | Label | Source |
|---|---|---|
| Reasoning models spend far too many tokens on easy problems ("2+3=?"). | AR | Chen et al. 2412.21187 [S13] |
| **Inverse scaling:** longer reasoning can lower accuracy. Five failure modes, including distraction, overfitting to how a problem is framed, and loss of focus on deduction. | AR | 2507.14417 [S14] |
| Longer chains of thought do not consistently help o1-like models; **correct answers are often shorter**; **parallel scaling beats sequential** for coverage. | AR | 2502.12215 [S18] |
| Accuracy is an inverted U in CoT length. The best length **rises with difficulty and falls with capability**. | AR | 2502.07266 [S20] |
| **NoThinking** (skip the thinking block by prompting) beats Thinking at matched tokens, e.g. **51.3 vs 28.9** on "ACM 23" [sic, presumably AMC 2023] at 700 tokens. Parallel NoThinking with a verifier or confidence selection matches Thinking that takes up to **9× longer**. | AR | 2504.09858 [S17] |
| **AdaptThink:** RL teaches R1-Distill-Qwen-**1.5B** when to think. Average length −53%, accuracy +2.4 points on three maths sets. | AR | 2505.13417 [S15] |
| **Thinkless:** control tokens `<short>` and `<think>`; long-thinking use cut by 50–90% (Minerva Algebra, MATH-500, GSM8K). The model chooses to think on 100% of AIME, 51% of MATH-500 and 13% of GSM8K questions (repo README). | AR | 2505.13379 [S16] |
| Qwen3.5-2B card: non-thinking is the default; in thinking mode the model is "more prone to entering thinking loops". | AR (vendor) | [S77] |

**Implication.** At 2B, "think" has to be *chosen*: by task type in our router, and ideally by the model itself through AdaptThink/Thinkless-style training in the fine-tune. It must also be *capped*.

### 1.7 Parallel thinking

- **ParaThinker [AR, S22]:** the model is trained to produce 8 reasoning paths in parallel and merge them. **+12.3 points at 1.5B** and +7.5 at 7B on average, for **+7.1% latency** on GPU. It needs training, and the latency figure assumes GPU batch parallelism. On CPU, parallel paths cost real time once the batch passes about 4 ([OD] §3.5).
- **NoThinking-parallel [S17] and short-m@k [S19]** point the same way: several short attempts beat one long one.

### 1.8 Self-correction without outside feedback

| Finding | Label | Source |
|---|---|---|
| LLMs cannot reliably self-correct reasoning without outside feedback; accuracy can fall. | AR | Huang et al. 2310.01798 [S32] |
| Self-Refine gains about 20% on average, but with GPT-3.5/4-class models. | AR | 2303.17651 [S33] |
| Self-repair for code: with compute matched (pass@t), gains are reliable only for GPT-4; **feedback quality is the bottleneck**. | AR | Olausson et al. 2306.09896 [S34] |
| **Small LMs need strong verifiers to self-correct reasoning.** A weak self-verifier limits the gain. | AR | 2404.17140 [S31] |
| CRITIC: tool-based (outside) feedback is what makes self-correction work. | AR | 2305.11738 [S44] |

**Implication.** A repair loop is only worth running at 2B when the critique comes from **an engine error message or a failed check**, not from the model judging itself.

### 1.9 Counter-evidence and disputes (summary)

| Dispute | Side A | Side B | Our reading |
|---|---|---|---|
| Is compute spent on small models efficient? | Snell [S1], Liu [S2]: yes, in FLOPs | **Kinetics** [S36, 2025-06]: counting memory access, "the effectiveness of smaller models is significantly overestimated"; spend compute on models above a size threshold; attention dominates the cost of long chains of thought | Kinetics' argument is about **attention** memory traffic. For the hybrid Qwen3.5-2B (6 of 24 layers use attention), reading the KV cache costs only 8% of the weight bytes at 8K context and 33% at 32K. For a dense Qwen3-1.7B the figures are 91% and 365% ([OD] Appendix A §9). So Kinetics hits dense small models hard and hybrids much less. It also argues for staying on hybrid or sparse-attention bases. |
| Does more thinking help? | s1 [S9], R1 [S11] | [S14, S18, S19, S20] | Helps on hard maths when the model is strong enough. Hurts or wastes tokens on easy or framing-sensitive tasks. Our tasks are mostly short. |
| Do grammar constraints hurt reasoning? | "Let Me Speak Freely?" [S56]: format restrictions hurt reasoning | A rebuttal by the authors of a constrained-generation library (not fetched here, [UV]) disputes the method; the authors' later updates defend it; classification tasks *improve* under constraints | Settled in practice by **CRANE** [S57]: let reasoning run unconstrained, then constrain the answer. That is up to +10 points over strictly constrained decoding (GSM-Symbolic, FOLIO). |
| Is compute-optimal also latency-optimal? | Compute-optimal [S1, S2] | Latency-aware TTS [S38]: no | We are latency-bound. Use the latency-aware framing. |
| Overtrain small models? | Chinchilla-optimal | T² scaling laws [S39, 2026-04]: once inference cost is counted (including repeated sampling), the best pretraining sits deep in the overtrained regime | This supports buying already heavily overtrained 2B bases (Qwen3.5, MiniCPM5) rather than training our own. |

### 1.10 How gains scale with N for small models (maths, code, tool use)

| Domain | Method | Model | N or budget | Result | Label |
|---|---|---|---|---|---|
| Maths (MATH-500) | Beam search + 8B PRM | Llama-3.2-1B | 4 / 16 / 32 | beam@4 ≈ BoN@16; beam@16 ≈ BoN@256; beam@32 ≈ Llama-3.1-8B | IR [S3] |
| Maths (MATH-500) | Majority vote | Llama-3.2-1B | → 64 | plateaus around 64 | IR [S3] |
| Maths (MATH-500 / AIME24) | Compute-optimal TTS + PRM up to 72B | Llama-3.2-1B | 512 | beats 405B on MATH-500; loses on AIME24 | AR [S2] |
| Maths (mixed) | ParaThinker | 1.5B | 8 paths | +12.3 points | AR [S22] |
| Maths | AdaptThink | R1-Distill-1.5B | 1 | −53% tokens, +2.4 points | AR [S15] |
| Maths (AIME24) | RL-trained long CoT | DeepScaleR-1.5B | ≤24K context; avg@16 | 43.1 | AR [S76] |
| Knowledge / instruction following | Thinking on vs off | Qwen3.5-2B | unbounded (card advises 32,768-token outputs) | MMLU-Pro +11.2, MMLU-Redux +10.4, SuperGPQA +7.1, C-Eval +8.0, IFEval +17.4, MMMLU +6.2 | AR [S77] |
| Code (LiveCodeBench) | S*: parallel + sequential + execution-grounded pairwise selection | 3B | — | 3B beats GPT-4o-mini | AR [S46] |
| Code (HumanEval) | CodeT: generated tests + dual execution agreement | Codex | — | pass@1 65.8 (+18.8) | AR [S40] |
| Code / SQL | Self-Debug with execution feedback | Codex-class | ≤10 turns | Spider +2–3 (+9 on hardest); MBPP and TransCoder up to +12; matches 10× more candidates | AR [S42] |
| SQL (BIRD dev) | CSC-SQL: corrective self-consistency, RL | 3B / 7B | — | 65.28 / 69.19 EX | AR [S48] |
| SQL | OmniSQL greedy vs majority vote at 8 | 7B/14B/32B | 8 | README reports both; numbers are in an image | AR, values **UV** [S47] |
| Tool use | ToolACE-R adaptive self-refinement | several sizes | adaptive | improves over no refinement; no numbers in abstract | AR [S51] |
| Agents | Test-time scaling for agents | large models | — | list-wise verification works best; "knowing when to reflect is important" | AR [S52] |
| Tool use, quantised | Q4_K_M vs BF16 | Qwen3.5-2B | 1 | Tau2 61.48 → 35.85; RelyToolBench 23.64 → 11.28 | AR (NVIDIA harness; sibling base-models.md) |

**Honest gap.** No paper we could find measures how *tool-use* accuracy scales with N at 1–2B. The tool-use rows above are large-model or format-only. The quantisation row shows something bigger: at 2B, losing 25 Tau2 points to Q4_K_M dwarfs any plausible gain from test-time compute. **Quantisation choice matters more than sampling** for tool use at this size.

---

## 2. Cheap verification with the app's own engines

### 2.1 What published generate–execute–verify results show

| Work | Verifier | Gain | Label |
|---|---|---|---|
| AlphaCode [S45] | Run samples on example tests, then cluster by behaviour | Very large sampling plus filtering made competitive programming feasible | AR |
| CodeT [S40] | Model-written tests + dual execution agreement | HumanEval pass@1 +18.8 | AR |
| LEVER [S41] | Learned verifier over (program, execution result) | +4.6 to +10.9 (table QA, maths QA, Python) | AR |
| Self-Debug [S42] | Execution feedback; on Spider (no tests), explanation-based | +2–3 Spider, +9 hardest; +12 MBPP/TransCoder; matches 10× more samples | AR |
| Reflexion [S43] | Test feedback + verbal memory | HumanEval 91% (GPT-4) | AR |
| S* [S46] | Execution on inputs generated to tell candidates apart | 3B > GPT-4o-mini (LiveCodeBench) | AR |
| CHASE-SQL [S50] / Alpha-SQL [S49] / CSC-SQL [S48] | Multi-path generation + execution-based selection / MCTS / corrective self-consistency | 73.0 BIRD (CHASE, large); 69.7 (Alpha-SQL, 32B, zero-shot); 65.28 (CSC 3B) | AR |
| Spreadsheet agents: SheetCopilot [S54], SpreadsheetBench [S53] | Execute in spreadsheet software | SheetCopilot single-generation success about 44%; SpreadsheetBench shows real-world spreadsheet tasks remain hard for LLMs | AR |
| **FLAME [S55]** | none (a small in-domain model) | 60M formula model beats Codex-175B/12B in 10 of 14 repair and completion settings | AR |
| Inference fLaws [S26] | Unit tests with limited coverage | Puts a ceiling on resampling | AR (counter-evidence) |

**Reading.** Execution-grounded selection reliably adds a few points to about ten, sometimes more. That covers SQL, table QA and code at small sizes. It works best when the checker can tell candidates apart on outcomes (S*, CodeT), not just on validity.

### 2.2 A verifier ladder for this product (no second model)

Each step is cheap Rust code that already exists or nearly exists. Run them in order and stop at the first failure.

| Rung | Formula | Filter / sort / database query | Patch set (documents, databases, sheets) | Multi-step plan |
|---|---|---|---|---|
| 1. Grammar (at decode time) | The formula grammar from the sheet engine's parser (references, function names, arity) | Query DSL grammar; column names as a closed enum from the schema | Patch-op JSON schema; ids as an enum of existing ids | Plan-step schema; tool names enum |
| 2. Parse and type | Parse; types of referenced ranges; arity (an "arity copy" check already exists in the sheet engine) | Compile; types of columns and literals | Schema validation; referenced ids exist; no duplicates | Each step's arguments validate |
| 3. Execute or dry run | Evaluate in a sandbox copy: no `#REF!`, `#NAME?`, `#VALUE!`, no cycle; the spill fits | Run on the real table read-only: row count > 0 unless the request says otherwise; no runtime error | Apply to a copy-on-write snapshot; the store's invariants hold; undo is possible | Dry-run all steps on a snapshot; state checks after each step |
| 4. Semantic sanity | Result type and units match the request (money stays money; a date stays a date); value within the column's observed range | The filter keeps a plausible fraction (not 0%, not 100% unless asked) | Diff size within bounds; nothing deleted unless the request said "delete" | Final state matches the stated goal predicates |
| 5. Agreement | Cluster k samples by **evaluated result**, not text | Cluster by **result row set (ids)** | Cluster by **resulting state hash** | Cluster by final state hash |
| 6. Human preview | The value preview the product already shows | Row-count preview | Diff preview | Step list preview |

**Why rung 5 matters.** It turns self-consistency into **execution-equivalence voting**, the idea behind CodeT/AlphaCode/MBR-exec. Two different formula strings that give the same values on this sheet count as one vote. This is stronger than voting on strings and needs no second model.

### 2.3 The ceiling: validity is not correctness ([OD], Appendix A §6)

Model each sample as one of three cases: correct (p), wrong but valid (w), or invalid and caught by the engine (1−p−w). Taking the first valid sample of k gives:

```
P(correct) = p/(p+w) * (1 - (1-p-w)^k)
p=0.55, w=0.20:  k=1 0.550  k=2 0.688  k=4 0.730  k=8 0.733   ceiling 0.733
p=0.40, w=0.20:  k=1 0.400  k=2 0.560  k=4 0.650  k=8 0.666   ceiling 0.667
p=0.70, w=0.15:  k=1 0.700  k=2 0.805  k=4 0.823  k=8 0.824   ceiling 0.824
```

- **The validity filter helps most when invalid outputs are common**: +14 to +25 points here.
- **It saturates by k = 2–4.**
- **Beyond that ceiling, only agreement voting (rung 5) or the user (rung 6) helps.** This matches the fLaws result [S26] and the reproduced plateau of majority voting [S3]. It also argues for k ≤ 4 in interactive paths.

### 2.4 Repair with the engine's error message (one round)

- **Pattern (Self-Debug [S42], CRITIC [S44]).** Feed back the exact engine error, the failing sub-expression and a few cell values, then regenerate once. Self-Debug matched 10× more samples on its tasks.
- **Self-repair caution [S34].** Gains depend on feedback quality. Engine errors are precise; model-written critique at 2B is not [S31, S32]. So: **one** repair round on an engine error, never "critique yourself" loops.
- **Cost.** Repair re-prefills about 50 tokens of error context plus a fresh decode of 30–60 tokens. On a 4-core CPU that is roughly another 2–4 s ([OD] §4.2), so on CPU offer repair as a visible "fix it" action, not as a hidden retry.

### 2.5 Constrained decoding

- **Grammar-constrain the artefact, not the thinking** (the CRANE pattern [S57]). If the model thinks, it thinks unconstrained, then switches to the grammar for the answer. llguidance supports switching grammars mid-generation, and its mask costs about 50 µs per token at a 128K vocabulary [sibling rust-inference.md].
- **Without thinking (the default), constrain everything.** Our artefacts are short programs, the setting where "Let Me Speak Freely" itself found constraints harmless or helpful (classification-like tasks) [S56].
- **Interaction with speculative decoding.** Drafted tokens must pass the same grammar mask during verification. llama.cpp `common/speculative.cpp` does not mention grammar, so whether llama.cpp applies the grammar sampler when verifying drafts needs a test **[UV]**. In our own Rust loop we control this directly.

---

## 3. Speed multipliers on weak hardware

### 3.1 What llama.cpp offers today (master, read 2026-12-15) [S83]

| Mechanism | llama.cpp flag | Status for our candidate models | Notes |
|---|---|---|---|
| Self-speculation with MTP heads | `--spec-type draft-mtp` | **Supported for `qwen35` / `qwen35moe` ("a single trained MTP head")** in `common/speculative.cpp`; recurrent/hybrid targets handled by stash plus `llama_n_rs_seq` | Unsloth card: "MTP speculative decoding for ~1.5–2× faster generation … merged 16th May 2026"; recommends `--spec-draft-n-max 6`; "**`-np > 1` and `--mmproj` are not yet supported with MTP**" [AR, S82]. ggml-org ships a separate `mtp-Qwen3.5-4B-Q8_0.gguf` (815 MB). |
| Block drafters: DFlash, DFlash2, DSpark, LiLiCorr | `draft-dflash`, `draft-dflash2`, `draft-dspark`, `draft-lilicorr` | Docs: for DSpark, "**Currently only drafts with a Qwen3 backbone are supported**". The MiniCPM5-2B-DSpark card gives a llama-server command anyway: **conflict, [UV]** | MiniCPM5-2B-DSpark: 5 layers, 323.8M parameters, 7 drafted tokens per pass, trained on 7.05B tokens of MiniCPM5-2B output; BF16 GGUF 653 MB [AR, S80]. LFM2.5-1.2B DSpark: mean acceptance 5.02 of 10; 2.10× on H100, 2.54× on M4 Max (138 → 350 t/s) [AR, S81]. |
| EAGLE-3 | `draft-eagle3` | Supported list includes AngelSlim Qwen3-1.7B and Qwen3-4B EAGLE-3 heads, **not Qwen3.5** | EAGLE-3 paper: up to 6.5×, 1.4× over EAGLE-2 [AR, S61] (GPU, large models). |
| Classic small draft model | `draft-simple` | Any model with the same tokenizer | Leviathan et al.: 2–3× [AR, S58]. Needs a second model. |
| n-gram speculation | `ngram-mod` (enabled by `--spec-default`), `ngram-simple`, `ngram-map-k(4v)`, `ngram-cache` | Model-independent | Docs: about 16 MB, constant memory; suited to "reasoning models that repeat thinking in the answer", summarisation and code rewriting. Example acceptance 0.70. Prompt-lookup decoding: 2.4× average on summarisation and context QA, "never worse than greedy" (Mistral-7B, GPU) [AR, S65]. |
| Reasoning budget | `--reasoning-budget N`, `--reasoning-budget-message`, `--reasoning on/off/auto`, `--reasoning-effort`; real-time `reasoning_end` control | Server only | Matches s1's budget forcing [S9], but only the "end now" direction. |
| Parallel slots and batching | `-np/--parallel`, `--kv-unified`, `--kv-unified-per-slot` | Server | `batched-bench` sample (GPU, 7B F16): aggregate decode 41.6 → 74.4 → 139.4 t/s at B=1/4/8 [AR, S83]. |
| Prompt and prefix cache | `--cache-prompt` (default on), `--cache-ram` (8 GiB default), `--cache-reuse`, `--ctx-checkpoints` (32), `--slot-save-path` | Server; hybrid models rely on checkpoints | Sibling rust-inference.md: issue #22384 (hybrid models re-processed the whole prompt, about 15 s at 15K tokens) means **chat templates must be strictly append-only**. |
| Logprobs | `n_probs`, `post_sampling_probs` | Server | Usable as a confidence signal (§5). |

**Integration catch (important).** The recommended stack is the `llama-cpp-2` crate (safe API; vendored llama.cpp `1579b02`; crate 0.1.161) [sibling rust-inference.md]. Speculative decoding, n-gram drafting, the reasoning budget and the prompt cache are implemented in llama.cpp's **`common/` and `tools/server`** C++, not in `llama.h`. So we must either:

1. **re-implement** them in Rust on top of `decode` / `state_seq_*` / sampling. A greedy speculative loop with n-gram or MTP drafts is about 300 lines, plus rollback via sequence-state snapshots for the recurrent layers. Or:
2. **use the `llama-server` fallback sidecar**, which has all of them.

Whether the safe crate API can run Qwen3.5's MTP head at all (in a separate GGUF) is **[UV]**. This answers the sibling report's open question 9 in part: llama.cpp supports it; our binding may not expose it.

### 3.2 Expected speculative speed-up ([OD], Appendix A §4)

With per-token acceptance α and k drafted tokens, the expected tokens per verification step is (1−α^(k+1))/(1−α) [S58].

**CPU roofline model.** Decoding one token is bandwidth-bound: 1.2 GB of weights read per token is about 15–22 GB/s effective. Verifying k+1 tokens costs about max(1/decode rate, (k+1)/prefill rate). The 4-core CPU's prefill/decode ratio is only about 3.8–5.0, so **verifying more than about 3–4 drafted tokens starts to cost real time on CPU**, unlike on a GPU (ratio about 20).

| Tier | α=0.6, k=2 | α=0.6, k=3 | α=0.75, k=3 | α=0.75, k=6 |
|---|---|---|---|---|
| 4-core CPU, low | 1.78× | 1.79× | 2.25× | 1.60× |
| 4-core CPU, high | 1.78× | 1.89× | 2.38× | 2.04× |
| Apple M-series / 6 GB GPU | 1.78× | 1.89× | 2.38× | 2.67× |

**Policy.**
- **On CPU, use k = 2–3** (MTP: `--spec-draft-n-max 2–3`, not the 6 that Unsloth suggests for GPU).
- **On GPU, use k up to 6–7.**
- DSpark-class drafters with the measured MiniCPM5 acceptance lengths (5.52 at T=0, 4.05 at T=1, 3.10 for "general" at T=1; GPU, vendor) work out to about 1.35–3.1× on the 4-core CPU and 2.7–4.8× on a GPU under this model ([OD]). The vendor's GPU measurements for LFM2.5 DSpark were 2.1–2.6×, so our GPU estimate is optimistic. **These must be measured on target hardware.**

### 3.3 Which speculation fits which feature

- **Patch sets, rewrites, "apply to these rows", reformatting:** much of the output copies the input. Use **n-gram / prompt-lookup / ngram-mod**: no drafter memory, model-independent, and "never worse than greedy" [S65].
- **Formulas, queries, short structured outputs:** outputs are short (20–60 tokens), so speculation saves little absolute time (§4.2). MTP with k=2 is the cheap default where available.
- **Thinking traces and long plans:** MTP or a DSpark-class drafter. These give the largest absolute savings. For a reasoning model, ngram-mod also helps because the answer repeats the thinking (llama.cpp docs).
- **Sampling at T≈1 lowers acceptance** (MiniCPM5 DSpark 5.52 → 4.05). Speculation pays most on the greedy paths.

### 3.4 Caching, state snapshots, quantised KV

- **Prefill dominates on CPU.** 45–90 t/s means a 2,000-token context takes 22–44 s cold [sibling rust-inference §6.4]. Every interactive feature must run from a **cached prefix state**: system prompt, tool grammar text and the current sheet's or database's schema digest. Prefill that state in the background when the document opens. Then send only the delta.
- **Hybrid (recurrent) models cannot rewind arbitrarily.** Snapshot the state after the shared prefix with `state_seq_get` (about 18 MiB of DeltaNet state plus 12 KiB per token for Qwen3.5-2B; [OD] Appendix A §1). Restore it per request and per parallel sample. Sibling measurements put snapshots at about 24–60 MB each.
- **Memory per parallel sample is small for the hybrid 2B.** 4 samples × 2K context ≈ 168 MiB; 8 × 4K ≈ 528 MiB ([OD]). So k=4 fits even on 8 GB machines.
- **Quantised KV** (q8_0) halves KV memory but needs flash attention for the V cache [sibling]. Little benefit for hybrids at short context (KV is 2–8% of traffic below 8K); it matters for dense models and long contexts. KIVI (2-bit KV) reports 2.35–3.47× throughput on GPU serving [AR, S73], which is not our setting.
- **Prefix sharing across samples** (SGLang RadixAttention, up to 5× [AR, S72]) is what the unified KV pool and slots give us in llama.cpp. All k samples must fork from one prefix snapshot.

### 3.5 Speculation and parallel sampling compete on CPU ([OD], Appendix A §5)

Under the same roofline, a batch of B parallel samples costs about max(1/decode rate, B/prefill rate) per step:
- 4-core CPU: **B ≤ 3.8–5 is about free** (B=4: 1.00–1.07× the time of one sample; B=8: 1.6–2.1×).
- Apple M-series: about 11. 6 GB GPU: about 20.

Both speculation and batching spend the **same** idle compute. On the 4-core CPU you can have **either** about 2× from MTP **or** about 3–4 nearly free parallel samples, not both. And today's llama.cpp cannot combine MTP with `-np > 1` anyway [S82].

**Rule:** on CPU, use speculation for single-answer paths and batching for vote paths. This is an untested roofline: CPU batched-decode overheads in llama.cpp (threading, small-matrix efficiency) are **[UV]** and must be measured with `llama-batched-bench` on a 4-core laptop.

---

## 4. Latency budgets per hardware tier and feature

### 4.1 Tier inputs

| Tier | Prefill t/s (2B Q4) | Decode t/s (2B Q4) | Source |
|---|---|---|---|
| 4-core laptop CPU, dual-channel | 45–90 | 12–18 | Task brief; sibling rust-inference §6.4 |
| 4-core laptop, single-channel RAM | ~45 | ~6.9 | Sibling (Qwen3.5-2B Q5_K_M) |
| Apple M1/M2 base | ~400 | ~35 | **[UV] estimate** scaled from llama.cpp #4167 (M1, 7B Q4_0: PP512 108–118, TG 14.2) |
| 6 GB GPU (RTX 3050/3060 laptop class) | ~2,000 | ~100 | **[UV] estimate**; sibling long-context notes measured 50–60 t/s decode for Qwen3.5-4B |

### 4.2 What one greedy sample costs, cached prefix, no thinking ([OD], Appendix A §3)

| Feature (budget) | Uncached delta prompt / output tokens | 4-core low | 4-core high | 1-channel | Apple M | 6 GB GPU |
|---|---|---|---|---|---|---|
| Ghost text (inline, 200 ms) | 12 / 8 | 0.93 s | 0.58 s | 1.43 s | 0.26 s | 0.09 s |
| Ghost text, prompt prefilled while typing | 2 / 8 | 0.71 s (first token about 0.13 s) | 0.47 s | 1.20 s | 0.23 s | 0.08 s |
| Formula or filter from text (~1 s) | 40 / 30 | 3.39 s | 2.11 s | 5.24 s | 0.96 s | 0.32 s |
| Query or patch from text (~1 s) | 60 / 60 | 6.33 s | 4.00 s | 10.03 s | 1.86 s | 0.63 s |
| Multi-step plan (a few s) | 150 / 250 | 24.2 s | 15.6 s | 39.6 s | 7.5 s | 2.6 s |

**Thinking adds** (decode only; divide by about 1.8 with good speculation):

| Thinking tokens | 4-core low | 4-core high | Apple M | 6 GB GPU |
|---|---|---|---|---|
| 256 | 21 s | 14 s | 7.3 s | 2.6 s |
| 512 | 43 s | 28 s | 14.6 s | 5.1 s |
| 2,048 | 171 s | 114 s | 59 s | 20 s |
| 8,192 | 11.4 min | 7.6 min | 3.9 min | 82 s |
| 32,768 (vendor maths budgets) | 46 min | 30 min | 15.6 min | 5.5 min |

### 4.3 What fits where

| Feature | 4-core CPU | Apple M-series | 6 GB GPU (4B default) |
|---|---|---|---|
| **Inline suggestion** (<200 ms first visible; ambient-ux allows ≤300 ms p50 / ≤600 ms p95 after a 300–500 ms pause) | Greedy only, prompt prefilled while typing, streamed so the first word shows at about 0.13 s; grammar; n-gram or MTP k=2. **No sampling, no thinking, no retry.** Otherwise use a smaller model or non-model completion. | Greedy plus MTP; fits | Greedy; k=2 possible, rarely worth it |
| **Formula / filter from text** (~1 s) | **Over budget even greedy (2.1–3.4 s).** Use a cached schema digest, MTP, short outputs and a progress affordance. k ≤ 3 batched costs about the same wall time; engine check plus one repair only as a visible action | Greedy + k=3–4 batched execution vote ≈ 1 s; engine check; repair on error (+1 s) | k=4–8 + execution vote + one silent repair within 1 s |
| **Query / patch set** (1–2 s) | 4–6 s: an explicit action with progress; ngram-mod for copy-heavy patches | About 2 s; k=2–3 vote | k=4 vote + dry run |
| **Multi-step plan** (a few s) | 15–24 s with no thinking. Use the template or skeleton plans the engines produce, with the model filling slots. **Thinking only in background** | 7.5 s no-think; thinking 256 adds 7 s. Prefer no-think + dry-run state check + one repair | 2.6 s no-think; + 256–512 thinking = 5–8 s; dry run; one repair |
| **Background analysis** (minutes; idle, on AC power) | Thinking 512–2K (0.5–3 min per sample), k ≤ 3, engine verification, sleep-time pre-computation | Thinking 2–8K, k=4 | Thinking 8K, k=4–8, DeepConf-style early stop |

---

## 5. Policy: when to think, sample, verify or answer at once

### 5.1 Router inputs

1. **Artefact kind:** inline text, formula, filter/query, patch set, plan, analysis.
2. **Verifier strength:**
   - exact (an engine evaluates the result and the user gave expected values or examples);
   - validity only (parses, executes, dry-runs);
   - none (free text).
3. **Measured tier:** a 2–3 s micro-benchmark of prefill and decode t/s on first idle, re-checked after OS updates. Battery or AC.
4. **Confidence:** mean and min token log-probability over the artefact span (llama.cpp `n_probs`, or our own sampler). Agreement among samples. DeepConf-style low-confidence windows [S23].
5. **Budget:** the feature's latency target (§4.3).

### 5.2 Levels

| Level | What runs | Used for | Expected gain over plain greedy ([OD] priors; replace with measurements) |
|---|---|---|---|
| **L0 Answer at once** | Greedy, grammar-constrained, no thinking, cached prefix, n-gram/MTP speculation | Inline; every artefact's first attempt on CPU | Baseline. Grammar makes it 100% syntactically valid. |
| **L1 Answer + engine check + one repair** | L0, then rungs 2–4; on failure, regenerate once with the engine error; still failing → **show nothing** (or "couldn't build this" with the closest partial) | All structured artefacts, all tiers (on CPU the repair is a visible action) | **+3 to +15 points** of exact-match where the invalid rate is 10–30% ([OD] §2.3; Self-Debug +2–12 [S42], LEVER +4.6–10.9 [S41]). Precision of what is shown goes up more than accuracy. |
| **L2 Sample and vote by execution** | k=3–4 (first greedy, others T≈0.7 from the same prefix snapshot), run all through rungs 2–4, cluster by result, take the largest cluster. **Adaptive stop** when two samples agree [S29, S30]. If no two agree, show the greedy one only when its log-probability is high; otherwise show nothing | Formula/filter/query on Apple M and GPU always; on CPU when k ≤ 3 fits the measured free batch; patch sets on GPU | **+3 to +8 points** over L1 where p > q (§1.4); 0 where the model is usually wrong. Main benefit: **knowing when to abstain**. |
| **L3 Short thinking + constrained answer** | Reasoning budget 256–512 tokens (`--reasoning-budget` or our own counter), CRANE-style switch to the grammar for the answer, dry run, one repair | Multi-step plans and harder transforms on GPU and Apple M; only when L2 disagrees on a task already marked "hard" | Unknown for our tasks. Qwen3.5-2B thinking adds +6 to +17 points on knowledge and instruction-following benchmarks with **unbounded** thinking [S77]. At 256–512 tokens the gain may be small or negative [S17, S20]. **Must be measured.** |
| **L4 Background deep work** | Thinking 2–8K + k=4–8 + engine verification + DeepConf/short-m@k early stopping [S19, S23] + sleep-time pre-computation [S71] | Analyses, period reviews, "explain this sheet", rule suggestions; runs idle and on AC power; results appear as optional suggestions | Largest per-task gains; maths-like analyses benefit most. Sleep-time compute cuts test-time compute about 5× on stateful tasks [AR, S71]. |

### 5.3 Escalation rules

```
plan(task):
  if task.kind == inline:            return L0                     # never sample, never think
  r = L1(task)                                                     # always check structured output
  if r.ok and r.confidence >= HIGH:   return r                      # most requests end here
  if tier.free_batch >= 3 and task.verifier != none:
       r = L2(task, k = min(4, tier.free_batch))
       if r.agreement >= 2:          return r
  if task.kind in {plan, hard_transform} and tier.decode_tps >= 30 and budget allows:
       r = L3(task, think_budget = 256 if tier.decode_tps < 60 else 512)
       if r.ok:                      return r
  return ABSTAIN                                                   # show nothing / visible "couldn't" state
```

**Thresholds (HIGH confidence, free batch) are set from a calibration set**, not by hand. Their job is precision: a wrong formula shown confidently is worse than no suggestion [S26].

### 5.4 Product rules this implies

- **Never show the k samples.** Show the winner and its preview. Alternatives appear only on request ("other ways").
- **The model never states a number.** The engine computes every value shown, so a "wrong but valid" formula still shows *true* values for the wrong formula. The preview must make the formula's meaning legible: the referenced ranges highlighted in plain words.
- **Thinking runs in the background or not at all on CPU.** No spinner lasting tens of seconds in an interactive path.

---

## 6. Ranked technique ledger

Ranking is by expected value for this product: (gain × how often it applies) ÷ cost, weighted by evidence. The gain ranges are our priors for a 1–2B model on our tasks unless marked otherwise.

| # | Technique | Expected gain (1–2B, our tasks) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | **Cached prefix / state snapshots** (schema digest prefilled when the document opens; fork samples from one snapshot) | Removes 3–44 s of CPU prefill per request; enables everything else | Strong (sibling measurements; [S72]) | Engineering; 20–60 MB per snapshot | both |
| 2 | **Engine check + one repair from the engine's error** (L1) | +3 to +15 points exact-match; large precision gain | Strong for code/SQL [S41, S42, S44]; moderate for our artefacts | One extra decode on failure (CPU 2–4 s, GPU 0.3 s) | both |
| 3 | **Grammar-constrained answer; free thinking only when thinking** (CRANE) | Syntactic validity → 100%; 0 to +10 points vs naive constraints | Moderate [S57]; disputed for constrained reasoning [S56] | About 50 µs per token mask | both |
| 4 | **Execution-equivalence voting, k=3–4, adaptive stop** (L2) | +3 to +8 points where p > q; enables abstention | Strong in maths/code/SQL at large sizes [S6, S40, S45, S48]; moderate at 1–2B | k× decode compute; about free in wall time on GPU/M and on CPU up to B≈4 (roofline, [UV]) | both (inline only on GPU/M) |
| 5 | **Speculative decoding: MTP (Qwen3.5) k=2–3 on CPU; ngram-mod for copy-heavy edits** | 1.3–2.0× decode (vendor 1.5–2× [S82]; roofline 1.5–2.4×) | Moderate (vendor + docs; no independent CPU measurement) | Rust loop or server fallback; MTP GGUF about 0.4–0.8 GB; conflicts with `-np>1` | both |
| 6 | **Adaptive thinking**: no-think by default; think only for plans and analysis; cap with a reasoning budget; train think/no-think choice into the fine-tune | Plans/analysis: maybe +5 to +15 points (unbounded-thinking evidence); short tasks: about 0, avoids −x losses and loops; −50–90% thinking tokens [S15, S16] | Strong that thinking helps hard reasoning [S11, S77]; strong that over-thinking hurts [S14, S18, S20]; weak for our tasks | Seconds (GPU) to minutes (CPU) | agent |
| 7 | **Confidence-gated abstention** (log-probability margin, sample disagreement) | Precision +10–30 points on shown suggestions at a recall cost (OD; to calibrate) | Moderate [S23, S26, S29] | Nearly free | both |
| 8 | **Short-m@k / shortest-majority / DeepConf early stop** for thinking ensembles | Same accuracy with 30–85% fewer tokens | Moderate [S19, S23, S18] | Nearly free | agent |
| 9 | **Sleep-time pre-computation** (schema digests, column summaries, likely next questions, precomputed by engines and the model while idle) | About 5× less test-time compute on stateful tasks; +13–18% accuracy at higher sleep budgets (synthetic tasks) | Weak–moderate (one paper [S71]) | Background CPU; encrypted storage | agent |
| 10 | **Block drafters (DSpark/DFlash) for MiniCPM5-2B or LFM** | 1.4–3× decode (roofline); vendor GPU 2.1–2.6× | Moderate (vendor [S80, S81], paper [S66, S67]); llama.cpp backbone limit | About 0.3–0.65 GB drafter; T=1 acceptance drops | both |
| 11 | **Natively parallel thinking (ParaThinker-style training)** | +7 to +12 points on maths at 1.5B with 8 paths | Weak (one paper [S22]) | Training; GPU-only latency claim | agent |
| 12 | **Best-of-N / beam / DVTS with a PRM** | Large on maths (1B ≈ 8B at N=32 [S3]) | Strong in maths (IR) | **Second model of ≥1.5B**, 4–32× decode; breaks the no-second-model rule | agent (larger tier only) |
| 13 | **MCTS (rStar-style)** | Very large on maths (7B: 58.8 → 90.0) | Strong at 7B [S10] | 64+ rollouts + 7B preference model: not on device | agent (no) |
| 14 | **KV quantisation q8_0** | Memory −47%; speed small for hybrids under 8K | Moderate | Needs flash attention | both |
| 15 | **Budget forcing to extend thinking ("Wait")** | Negative or 0 at 2B (loops, inverse scaling) | Weak at small size [S9, S14, S77] | Minutes | not recommended |
| 16 | **Model self-critique without engine feedback** | ≤0, can hurt | Negative evidence [S31, S32, S34] | One extra pass | not recommended |

---

## 7. Can a 1-2B model beat 20B-class models here?

**Short answer: in narrow, verifiable, in-domain tasks, yes against a general 20B used zero-shot. In general intelligence and competition maths on our hardware, no.**

### 7.1 Where it cannot

- **Knowledge.** The ceiling is about 2 bits per parameter [S74]: 2B → 4 Gbit, 20B → 40 Gbit, 27B → 54 Gbit ([OD]). About 25% of Qwen3.5-2B's parameters are the tied embedding (509M; [OD] from the card), which shrinks the effective budget further. (Allen-Zhu & Li also reported that int4 cuts the capacity to about 0.7 bit/parameter, **[UV]**: not in the abstract we read.) Vendor numbers in thinking mode:

  | Benchmark | Qwen3.5-2B | MiniCPM5-2B | Qwen3.5-27B | Qwen3.5-35B-A3B |
  |---|---|---|---|---|
  | MMLU-Pro | 66.5 | 70.8 | 86.1 | 85.3 |
  | GPQA-Diamond | 51.6 | 70.2 (from Artificial Analysis) | 85.5 | 84.2 |
  | SuperGPQA | 37.5 | 40.8 | 65.6 | 63.4 |
  | IFEval | 78.6 | 86.7 | 95.0 | 91.9 |

  All [AR, S77, S78, S80]. The harnesses differ between vendors, so cross-vendor columns are only indicative.

- **Agentic multi-turn tool use.** TAU2: Qwen3.5-2B 48.8 vs Qwen3.5-27B 79.0 [AR]. Q4_K_M cuts the 2B's Tau2 from 61.48 to 35.85 [AR, sibling]. Sampling does not repair weak decision-making over many turns [S52]. Long-horizon agents: no.

- **Competition maths on our hardware.**
  - MiniCPM5-2B reports AIME25 **86.5** and AIME26 86.5 [AR, S80]. That is above Qwen3-30B-A3B-Thinking-2507's AIME25 85.0 [AR, S79; 81,920-token output budget].
  - But the 2026 20–35B class has moved on: Qwen3.5-27B HMMT Feb25 92.0, and Qwen3.5-35B-A3B 89.0 [AR, S78]. Qwen3.5-2B scores 22.9 on the same HMMT Feb25. MiniCPM5-2B scores 63.8 on HMMT Feb 2026, a different contest.
  - Small-model maths scores come from 32K–82K-token reasoning: **30–75 minutes per problem on a 4-core CPU, 5–15 minutes on Apple M or GPU** ([OD] §4.2). That is not an interactive feature.
  - Even with search, the reproduced "1B ≈ 8B" needed an 8B verifier [S3]. "1B > 405B" held on MATH-500 but **not AIME24** [S2].

### 7.2 Where it can

- **Structured program synthesis inside our app**, given:
  - (a) domain fine-tuning on our formula, query and patch languages;
  - (b) the schema and examples in a cached prefix;
  - (c) grammar constraints;
  - (d) engine checks, execution voting and one repair;
  - (e) abstention.

  Precedents:
  - FLAME's **60M** formula model beat Codex **12B and 175B** in 10 of 14 repair and completion settings [AR, S55].
  - CSC-SQL **3B** reaches 65.28 EX on BIRD dev [AR, S48].
  - S* lets a **3B** beat GPT-4o-mini on LiveCodeBench [AR, S46].
  - MiniCPM5-2B's vendor BFCL-v4 is 66.6 vs Qwen3.5-27B's 68.5 [AR], near parity on *function-call formatting*. Grammar-constrained decoding removes most of that axis anyway.
- **Bounded maths whose final number the engines compute.** For example: "what monthly saving reaches X by date Y" becomes a formula or solver call. The 2B only has to *set up* the computation, which is program synthesis, not arithmetic.

### 7.3 The fair comparison

**These wins are against a general-purpose 20B used without our fine-tuning and engines.** A 20B given the same fine-tuning, grammar and verifiers would score higher still. The verifier ceiling (§2.3) depends on the model's wrong-but-valid rate, and that falls with model strength [S26].

So the honest product claim is:

> On this app's own tasks, the on-device model is checked by the same engines that compute your numbers. It is accurate enough that you rarely notice it is small. When it isn't sure, it stays quiet.

The claim is **not** "smarter than a 20B model".

---

## 8. Risks

1. **Vendor numbers are not comparable across harnesses.** MiniCPM5's table mixes internal reproductions with Artificial Analysis figures. Thinking budgets are unstated, so 2B-vs-27B comparisons are indicative only.
2. **Quantisation can erase test-time-compute gains.** Tau2 61.48 → 35.85 at Q4_K_M for Qwen3.5-2B. Measure Q5_K_M and Q6_K for tool paths before tuning sampling.
3. **Thinking loops at 2B** [S77] and inverse scaling [S14]. Always cap with a budget and detect loops (repeated n-grams in the trace).
4. **Wrong but valid.** Engine checks give *false confidence*. A plausible formula that evaluates cleanly can mean the wrong thing. The preview has to make the meaning visible, not only the value.
5. **Latency targets are infeasible on the worst CPU tier** for a 2B (inline about 0.5–0.9 s; formulas 2–3.4 s). Either relax budgets on that tier, ship a smaller inline model, or mark features as "needs a faster machine".
6. **Integration cost.** `llama-cpp-2` lacks the speculative loop, n-gram drafter, reasoning budget and prompt cache. Re-implementing them is real work and must match upstream semantics (hybrid-model rollback, grammar during verification).
7. **Speculation vs parallel slots.** MTP is unsupported with `-np > 1` (card, May 2026), and they compete for CPU compute anyway.
8. **DSpark backbone restriction** in llama.cpp ("Qwen3 backbone only") conflicts with the MiniCPM5 card. It may not work for our CPU default.
9. **Battery and thermals.** k=4 sampling and thinking on a laptop CPU on battery can throttle the whole app. Gate L2+ on AC power or on a measured thermal headroom.
10. **Sleep-time pre-computation stores derived data.** It must stay inside the encrypted vault and be dropped on lock, as the sidecar KV already is.
11. **Kinetics risk for dense models.** If the base changes to a dense 1.7B (Qwen3-1.7B), KV traffic per token reaches 91% of the weight traffic at 8K context ([OD]). Long thinking and parallel samples then get much more expensive.
12. **Over-engineering ahead of evidence.** Most of §5's gains are priors. Without our own evaluation set, the router could add latency for no accuracy.

## 9. Open questions and what to measure first

**Measurement plan.** Run on real target hardware: a 4-core laptop, an M1 and a 6 GB GPU. Use Q4_K_M and Q5_K_M.
1. `llama-bench` / `llama-batched-bench`: prefill and decode t/s, and batched decode at B=1/2/3/4/8, for Qwen3.5-2B and MiniCPM5-2B on the 4-core CPU. Confirms or refutes the "B ≤ 4 is free" roofline.
2. MTP (`draft-mtp`, k=1/2/3/6) acceptance and t/s on CPU for Qwen3.5-2B and 4B. Check with a grammar active, and check whether `-np > 1` now works.
3. ngram-mod speed-up on our patch-set and rewrite tasks.
4. On an in-house evaluation set (at least 300 formula, filter, query and patch tasks with gold *results*), compare:
   - greedy;
   - greedy + L1;
   - L2 at k=2/3/4 with execution voting;
   - L3 at budget 256/512.

   Report exact match on results, invalid rate, wrong-but-valid rate, abstention rate, and precision at a fixed coverage.
5. Loop rate and accuracy of Qwen3.5-2B and MiniCPM5-2B at reasoning budgets 256/512/1024 on plan tasks.
6. Calibration: do token log-probabilities at Q4 separate right from wrong artefacts (AUROC)? Pick the HIGH threshold for 90–95% precision.
7. Does MiniCPM5-2B-DSpark load and accelerate in llama.cpp (the backbone restriction)?
8. Does the `llama-cpp-2` safe API expose enough to run MTP from a separate GGUF (separate context plus batch verification)?

**Open research questions**
- How much of L2's gain survives when samples come from one quantised 2B at T=0.7 (correlated errors)?
- Is adaptive think/no-think worth training into our fine-tune (AdaptThink/Thinkless), or is routing by task type enough?
- Does a small amount of thinking help *formula* synthesis at all? The FLAME precedent suggests in-domain models do not need it.
- Could a tiny on-device verifier trained on our engine outcomes (a 100–300M classifier on (request, artefact, preview) → accept) beat log-probability confidence? It would be a second, small model; weigh it against the rule.

## 10. Unverified items

| Item | Why unverified |
|---|---|
| Liu et al. Table 3 numbers (Llama-3.2-1B 72.2 vs 405B 71.4 on MATH-500) | Recalled; the full text was blocked |
| Allen-Zhu & Li: int4 cuts capacity to about 0.7 bit/parameter | Recalled; not in the abstract read |
| Apple M-series and 6 GB GPU t/s for 2B Q4 | Estimates scaled from other models |
| CPU batched decode "about free up to B≈4" | Roofline model; llama.cpp CPU overheads not measured |
| MTP `-np > 1` limitation still current | Unsloth card statement from around May 2026 |
| MiniCPM5-2B-DSpark in llama.cpp | Docs say Qwen3 backbone only; the card shows a command |
| Grammar sampler applied during speculative verification in llama.cpp | `common/speculative.cpp` does not mention grammar; needs a test |
| `llama-cpp-2` exposing what MTP needs | Not checked in the crate source |
| OmniSQL greedy vs maj@8 values; HF reproduction's exact percentages | Tables are images |
| Qwen3-1.7B config (28 layers, 8 KV heads, head dimension 128) used in the Kinetics check | Recalled |
| The constrained-decoding rebuttal of "Let Me Speak Freely" | Not fetched this session |
| Thinking budgets behind MiniCPM5-2B's AIME and HMMT scores | Not stated on the card; its RL recipe names 128K reasoning |

---

## Appendix A. Arithmetic (script output, run 2026-12-15)

Script: `docs/sakura/research/intel/work-test-time-compute/scripts/ttc_arith.py`. Python standard library only, run with `nice -n 19 python3 -I`.

```
1. Hardware tiers (INPUTS; ranges, 2B-class model at Q4_K_M)
cpu4_lo   prefill      45 t/s   decode   12.0 t/s   pp/tg ratio   3.8
cpu4_hi   prefill      90 t/s   decode   18.0 t/s   pp/tg ratio   5.0
cpu4_1ch  prefill      45 t/s   decode    6.9 t/s   pp/tg ratio   6.5
m1_base   prefill     400 t/s   decode   35.0 t/s   pp/tg ratio  11.4
gpu6gb    prefill    2000 t/s   decode  100.0 t/s   pp/tg ratio  20.0
Consistency check: decode is weight-bandwidth bound on CPU
  weights 1.21 GB x 12 t/s =  14.6 GB/s effective bandwidth
  weights 1.21 GB x 18 t/s =  21.8 GB/s effective bandwidth
  prefill 45 t/s x 4 GFLOP/token =   180 GFLOP/s effective compute
  prefill 90 t/s x 4 GFLOP/token =   360 GFLOP/s effective compute
Qwen3.5-2B memory per parallel sample (from model card architecture)
  KV per token f16 12288 B (12 KiB); q8_0 ~6.4 KiB
  recurrent DeltaNet state per sequence ~18.0 MiB (f32)
  1 samples x 2048 ctx ->     42 MiB
  4 samples x 2048 ctx ->    168 MiB
  8 samples x 4096 ctx ->    528 MiB
  tied embedding/LM head params 509 M = 25% of 2B

2. Thinking-token cost per tier (seconds of decode only)
tier              64      256      512     2048     8192    32768
cpu4_lo          5.3     21.3     42.7    170.7    682.7   2730.7
cpu4_hi          3.6     14.2     28.4    113.8    455.1   1820.4
cpu4_1ch         9.3     37.1     74.2    296.8   1187.2   4749.0
m1_base          1.8      7.3     14.6     58.5    234.1    936.2
gpu6gb           0.6      2.6      5.1     20.5     81.9    327.7

3. Feature latency: single greedy sample, cached prefix, no thinking
feature                          budget   cpu4_lo   cpu4_hi  cpu4_1ch   m1_base    gpu6gb
ghost text (inline)                 0.2      0.93      0.58      1.43      0.26      0.09
ghost text, typed-ahead prefill     0.2      0.71      0.47      1.20      0.23      0.08
formula/filter from text            1.0      3.39      2.11      5.24      0.96      0.32
query/patch from text               1.0      6.33      4.00     10.03      1.86      0.63
multi-step plan                     4.0     24.17     15.56     39.57      7.52      2.58

4. Speculative decoding: E[tokens/step] = (1 - a^(k+1)) / (1 - a)
 0.6 k=1:1.60  k=2:1.96  k=3:2.18  k=4:2.31  k=6:2.43
 0.7 k=1:1.70  k=2:2.19  k=3:2.53  k=4:2.77  k=6:3.06
 0.8 k=1:1.80  k=2:2.44  k=3:2.95  k=4:3.36  k=6:3.95
Speed-up, roofline: step = max(1/tg, (k+1)/pp) + k*0.05/tg
  cpu4_lo  a0.6/k2:1.78x a0.6/k3:1.79x a0.6/k6:1.12x a0.75/k2:2.10x a0.75/k3:2.25x a0.75/k6:1.60x
  cpu4_hi  a0.6/k2:1.78x a0.6/k3:1.89x a0.6/k6:1.43x a0.75/k2:2.10x a0.75/k3:2.38x a0.75/k6:2.04x
  gpu6gb   a0.6/k2:1.78x a0.6/k3:1.89x a0.6/k6:1.87x a0.75/k2:2.10x a0.75/k3:2.38x a0.75/k6:2.67x
DSpark-style (vendor acceptance length L; step = max(1/tg, 8/pp) + 0.16/tg)
  L=5.52 (T=0)       cpu4_lo 2.41x  cpu4_hi 3.14x  gpu6gb 4.76x
  L=4.05 (T=1)       cpu4_lo 1.77x  cpu4_hi 2.30x  gpu6gb 3.49x
  L=3.10 (T=1 gen.)  cpu4_lo 1.35x  cpu4_hi 1.76x  gpu6gb 2.67x

5. Parallel samples: step time = max(1/tg, B/pp)
  cpu4_lo  B=2: 1.00x  B=4: 1.07x  B=8: 2.13x   (B <= 3.8 ~free)
  cpu4_hi  B=2: 1.00x  B=4: 1.00x  B=8: 1.60x   (B <= 5.0 ~free)
  m1_base  B<=11.4 ~free;  gpu6gb B<=20 ~free

6. Self-consistency (plurality vote, independent samples)
   p     q     k=1    k=3    k=5    k=8    k=16
 0.70  0.20    0.700  0.819  0.901  0.947  0.989
 0.50  0.30    0.500  0.580  0.683  0.738  0.817
 0.50  0.10    0.500  0.620  0.821  0.936  0.989
 0.40  0.40    0.400  0.432  0.490  0.500  0.500
 0.30  0.40    0.300  0.315  0.365  0.366  0.316
 0.30  0.10    0.300  0.360  0.528  0.723  0.900
Mixed benchmark (50% p=.9/q=.05, 30% p=.5/q=.3, 20% p=.15/q=.4):
  k=1 maj 0.630 / pass 0.630;  k=3 0.692 / 0.839;  k=8 0.751 / 0.944;  k=64 0.790 / 1.000
Partial checker, first valid of k:  see section 2.3

7. Knowledge capacity at 2 bits/param
  1.2B 2.4 Gbit | 2B 4.0 Gbit | 4B 8.0 Gbit | 20B 40.0 Gbit | 27B 54.0 Gbit  (20B/2B = 10x)

9. Kinetics check: KV bytes read per decoded token as % of weight bytes (f16 KV)
  Qwen3.5-2B hybrid (6/24 attn layers)   2k: 2%   8k: 8%   32k: 33%   80k: 83%
  Qwen3-1.7B dense (recalled config)     2k: 23%  8k: 91%  32k: 365%  80k: 912%
```

---

## Sources

Papers: titles and dates are from the Hugging Face papers API (arXiv mirror), and the numbers come from abstracts unless marked otherwise. Model cards are Hugging Face raw READMEs. llama.cpp files are raw GitHub on master, fetched 2026-12-15.

**Test-time scaling and search**
- S1. Snell, Lee, Xu, Kumar. *Scaling LLM Test-Time Compute Optimally can be More Effective than Scaling Model Parameters.* arXiv 2408.03314 (2024-08-06).
- S2. Liu et al. *Can 1B LLM Surpass 405B LLM? Rethinking Compute-Optimal Test-Time Scaling.* arXiv 2502.06703 (2025-02-10); repo README `RyanLiu112/compute-optimal-tts`.
- S3. Beeching, Tunstall, Rush. *Scaling test-time compute with open models.* Hugging Face blog (Dec 2024; read from the Space source `HuggingFaceH4/blogpost-scaling-test-time-compute`). Independent reproduction.
- S4. Wu et al. *An Empirical Analysis of Compute-Optimal Inference for Problem-Solving with Language Models* (later titled *Inference Scaling Laws*). arXiv 2408.00724 (2024-08-01).
- S5. Brown et al. *Large Language Monkeys: Scaling Inference Compute with Repeated Sampling.* arXiv 2407.21787.
- S6. Wang et al. *Self-Consistency Improves Chain of Thought Reasoning in Language Models.* arXiv 2203.11171.
- S7. Cobbe et al. *Training Verifiers to Solve Math Word Problems.* arXiv 2110.14168.
- S8. Lightman et al. *Let's Verify Step by Step.* arXiv 2305.20050.
- S9. Muennighoff et al. *s1: Simple test-time scaling.* arXiv 2501.19393.
- S10. Guan et al. *rStar-Math: Small LLMs Can Master Math Reasoning with Self-Evolved Deep Thinking.* arXiv 2501.04519.
- S11. DeepSeek-AI. *DeepSeek-R1.* arXiv 2501.12948.
- S12. Qwen Team. *Qwen3 Technical Report.* arXiv 2505.09388.

**Adaptive thinking and overthinking**
- S13. Chen et al. *Do NOT Think That Much for 2+3=? On the Overthinking of o1-Like LLMs.* arXiv 2412.21187.
- S14. *Inverse Scaling in Test-Time Compute.* arXiv 2507.14417 (2025-07-19).
- S15. Zhang et al. *AdaptThink: Reasoning Models Can Learn When to Think.* arXiv 2505.13417 (2025-05-19).
- S16. Fang et al. *Thinkless: LLM Learns When to Think.* arXiv 2505.13379 (2025-05-19); repo README table.
- S17. Ma et al. *Reasoning Models Can Be Effective Without Thinking.* arXiv 2504.09858 (2025-04-14).
- S18. Zeng et al. *Revisiting the Test-Time Scaling of o1-like Models.* arXiv 2502.12215 (2025-02-17).
- S19. Hassid et al. *Don't Overthink it. Preferring Shorter Thinking Chains for Improved LLM Reasoning.* arXiv 2505.17813 (2025-05-23).
- S20. Wu et al. *When More is Less: Understanding Chain-of-Thought Length in LLMs.* arXiv 2502.07266.
- S21. Aggarwal, Welleck. *L1: Controlling How Long A Reasoning Model Thinks With Reinforcement Learning.* arXiv 2503.04697 (2025-03-06).

**Parallel thinking and confidence**
- S22. *ParaThinker: Native Parallel Thinking as a New Paradigm to Scale LLM Test-time Compute.* arXiv 2509.04475 (2025-08-30).
- S23. Fu et al. *Deep Think with Confidence.* arXiv 2508.15260 (2025-08-21).

**Verifiers and their limits**
- S24. Zhang et al. *The Lessons of Developing Process Reward Models in Mathematical Reasoning.* arXiv 2501.07301.
- S25. Setlur et al. *Scaling Test-Time Compute Without Verification or RL is Suboptimal.* arXiv 2502.12118.
- S26. Stroebl, Kapoor, Narayanan. *Inference Scaling fLaws: The Limits of LLM Resampling with Imperfect Verifiers.* arXiv 2411.17501 (2024-11-26).
- S27. Khalifa et al. *Process Reward Models That Think (ThinkPRM).* arXiv 2504.16828.
- S28. Singhi et al. *When To Solve, When To Verify.* arXiv 2504.01005 (2025-04-01).
- S29. Aggarwal et al. *Let's Sample Step by Step: Adaptive-Consistency.* arXiv 2305.11860 (2023-05-19).
- S30. Li et al. *Escape Sky-high Cost: Early-stopping Self-Consistency.* arXiv 2401.10480 (2024-01-19).
- S31. Zhang et al. *Small Language Models Need Strong Verifiers to Self-Correct Reasoning.* arXiv 2404.17140.
- S32. Huang et al. *Large Language Models Cannot Self-Correct Reasoning Yet.* arXiv 2310.01798.
- S33. Madaan et al. *Self-Refine.* arXiv 2303.17651.
- S34. Olausson et al. *Demystifying GPT Self-Repair for Code Generation* (published as *Is Self-Repair a Silver Bullet for Code Generation?*). arXiv 2306.09896 (2023-06-16).
- S35. Yue et al. *Does Reinforcement Learning Really Incentivize Reasoning Capacity in LLMs Beyond the Base Model?* arXiv 2504.13837.
- S36. Sadhukhan et al. *Kinetics: Rethinking Test-Time Scaling Laws.* arXiv 2506.05333 (2025-06-05).
- S37. Balachandran et al. *Inference-Time Scaling for Complex Tasks: Where We Stand and What Lies Ahead.* arXiv 2504.00294.
- S38. Wang et al. *Faster and Better LLMs via Latency-Aware Test-Time Scaling.* arXiv 2505.19634 (2025-05-26).
- S39. *Test-Time Scaling Makes Overtraining Compute-Optimal (T² scaling laws).* arXiv 2604.01411 (2026-04-01).

**Code, SQL, spreadsheets and tools**
- S40. Chen et al. *CodeT: Code Generation with Generated Tests.* arXiv 2207.10397.
- S41. Ni et al. *LEVER: Learning to Verify Language-to-Code Generation with Execution.* arXiv 2302.08468.
- S42. Chen et al. *Teaching Large Language Models to Self-Debug.* arXiv 2304.05128.
- S43. Shinn et al. *Reflexion.* arXiv 2303.11366.
- S44. Gou et al. *CRITIC: LLMs Can Self-Correct with Tool-Interactive Critiquing.* arXiv 2305.11738.
- S45. Li et al. *Competition-Level Code Generation with AlphaCode.* arXiv 2203.07814.
- S46. Li et al. *S\*: Test Time Scaling for Code Generation.* arXiv 2502.14382 (2025-02-20).
- S47. Li et al. *OmniSQL.* arXiv 2503.02240; model card `seeklhy/OmniSQL-7B`.
- S48. *CSC-SQL: Corrective Self-Consistency in Text-to-SQL via Reinforcement Learning.* arXiv 2505.13271 (2025-05-19).
- S49. *Alpha-SQL: Zero-Shot Text-to-SQL using Monte Carlo Tree Search.* arXiv 2502.17248.
- S50. Pourreza et al. *CHASE-SQL.* arXiv 2410.01943.
- S51. *ToolACE-R: Tool Learning with Adaptive Self-Refinement.* arXiv 2504.01400 (2025-04-02).
- S52. *Scaling Test-time Compute for LLM Agents.* arXiv 2506.12928 (2025-06-15).
- S53. Ma et al. *SpreadsheetBench.* arXiv 2406.14991.
- S54. Li et al. *SheetCopilot.* arXiv 2305.19308.
- S55. Joshi et al. *FLAME: A small language model for spreadsheet formulas.* arXiv 2301.13779 (2023-01-31).

**Constrained decoding**
- S56. Tam et al. *Let Me Speak Freely? A Study on the Impact of Format Restrictions on Performance of LLMs.* arXiv 2408.02442 (with the authors' later updates; a rebuttal from a constrained-generation vendor was not fetched).
- S57. Banerjee et al. *CRANE: Reasoning with constrained LLM generation.* arXiv 2502.09061 (2025-02-13).

**Speculative decoding and serving**
- S58. Leviathan, Kalman, Matias. *Fast Inference from Transformers via Speculative Decoding.* arXiv 2211.17192.
- S59. Cai et al. *Medusa.* arXiv 2401.10774.
- S60. Li et al. *EAGLE.* arXiv 2401.15077.
- S61. Li et al. *EAGLE-3.* arXiv 2503.01840.
- S62. Fu et al. *Break the Sequential Dependency of LLM Inference Using Lookahead Decoding.* arXiv 2402.02057 (2024-02-03).
- S63. Gloeckle et al. *Better & Faster Large Language Models via Multi-token Prediction.* arXiv 2404.19737.
- S64. DeepSeek-AI. *DeepSeek-V3 Technical Report* (MTP). arXiv 2412.19437.
- S65. Saxena. *Prompt Lookup Decoding* (GitHub README `apoorvumang/prompt-lookup-decoding`).
- S66. *DSpark: Confidence-Scheduled Speculative Decoding with Semi-Autoregressive Generation.* arXiv 2607.05147 (2026-07-06).
- S67. *LiLiCorr: Lightweight Likelihood Correlation of Parallel Drafts for Speculative Decoding.* arXiv 2608.20530 (2026-09-22).
- S68. Zhang et al. *Dovetail: A CPU/GPU Heterogeneous Speculative Decoding for LLM inference.* arXiv 2412.18934 (2024-12-25). Reports LLaMA2-7B at 5.86 t/s with 3 GB VRAM, 2.77x over CPU-only [AR].
- S69. Svirschevski et al. *SpecExec.* arXiv 2406.02532.
- S70. Xia et al. *Unlocking Efficiency in Large Language Model Inference: A Comprehensive Survey of Speculative Decoding.* arXiv 2401.07851 (2024-01-15).
- S71. Lin et al. *Sleep-time Compute: Beyond Inference Scaling at Test-time.* arXiv 2504.13171 (2025-04-17).
- S72. Zheng et al. *SGLang (RadixAttention).* arXiv 2312.07104.
- S73. Liu et al. *KIVI: A Tuning-Free Asymmetric 2bit Quantization for KV Cache.* arXiv 2402.02750.

**Capacity and model cards**
- S74. Allen-Zhu, Li. *Physics of Language Models: Part 3.3, Knowledge Capacity Scaling Laws.* arXiv 2404.05405 (2024-04-08).
- S75. Microsoft. *Phi-4-mini-reasoning.* arXiv 2504.21233; model card `microsoft/Phi-4-mini-reasoning`.
- S76. Agentica. Model card `agentica-org/DeepScaleR-1.5B-Preview`.
- S77. Qwen. Model card `Qwen/Qwen3.5-2B` (thinking vs non-thinking table; MTP; sampling settings; loop warning).
- S78. Qwen. Model cards `Qwen/Qwen3.5-27B`, `Qwen/Qwen3.5-35B-A3B`.
- S79. Qwen. Model card `Qwen/Qwen3-30B-A3B-Thinking-2507` (output length 81,920 for reasoning tasks).
- S80. OpenBMB. Model cards `openbmb/MiniCPM5-2B` and `openbmb/MiniCPM5-2B-DSpark` (acceptance length table).
- S81. LiquidAI. LFM2.5-1.2B DSpark draft card (sibling download `native/tiny_dl`).
- S82. Unsloth. Model card `unsloth/Qwen3.5-2B-MTP-GGUF` (llama.cpp MTP merge, flags, `-np` limitation).
- S83. ggml-org/llama.cpp master: `docs/speculative.md`, `common/speculative.cpp`, `tools/server/README.md`, `tools/batched-bench/README.md` (fetched 2026-12-15).

**Sibling research files** (same research folder): `rust-inference.md` (stack, prefill rates, snapshots, KV bytes), `base-models.md` (quantisation drops, candidates), `models2026/selection.md` (defaults per tier), `long-context.md` (thinking cost on 4B), `native/ambient-ux.md` (latency budgets), `training.md` §6.3 (RL).


---

## Fact-check

*Independent fact-check run on 2026-12-15 by a separate reviewer acting as a sceptical ML researcher. Nothing above this heading has been changed. Primary sources were re-fetched: arXiv HTML/abstract pages, model cards and llama.cpp docs. Every number was re-run in `work-test-time-compute/fc_scripts/fc_arith.py` and `fc_arith2.py` (outputs in `fc_arith_out.txt` and `fc_arith2_out.txt`, both run with `nice -n 19 python3 -I`). No GPU, model weights or datasets were used.*

**Labels used here:**
- **[C]** confirmed against the primary source.
- **[Cor]** the claim is broadly right, but a number, setting or attribution needs correcting.
- **[X]** refuted by the primary source.
- **[UV]** could not be verified, so it stays unverified.
- **AR** = authors report. **IR** = independently reproduced. **OD** = our derivation (arithmetic shown below).

### FC.1 Verdict table: the claims the plan depends on most

| # | Claim in this file (section) | Verdict | What the source says / correction | Source |
|---|---|---|---|---|
| 1 | Liu et al.: 1B (N=512) beats 405B on MATH-500 but not on AIME24 (§1.1, §7.1) | **[C]**, with a significance caveat | Table 3: MATH-500 1B **72.2** vs 405B **71.4**; AIME24 1B **10.0** vs 405B **23.3**. The 1B is compute-optimal TTS; the 405B is a **single CoT sample**. Footnote 5: the 1B's answers were extracted by Qwen2.5-32B-Instruct. The +0.8 points are 4 problems out of 500, z = 0.28, p ≈ 0.78 (OD). The two are statistically **tied**. | 2502.06703 Table 3, §5.1, fn. 5 |
| 2 | Liu et al.: "3B beats 405B; 0.5B beats GPT-4o; **7B beats o1 and R1 on MATH-500 and AIME24**" (§1.1 row, line 40) | **[X]** for the 7B-vs-R1 MATH-500 part; the others are not significant | Table 3: R1-Distill-Qwen-7B (TTS) **95.2** vs DeepSeek-R1 **97.3** on MATH-500. The 7B is *lower*. The paper's own text claims otherwise; it holds only on the average column (89.3 vs 88.6). The 3B beats 405B by 75.6 vs 71.4 (p ≈ 0.13) and 30.0 vs 23.3 on AIME24, which is 9 vs 7 problems (p ≈ 0.56). The 0.5B beats GPT-4o by 76.4 vs 74.6 (p ≈ 0.51) and 10.0 vs 9.3 (0.2 problems). None is significant at 0.05 (OD, unpaired z). | 2502.06703 Table 3, §5.1 obs. (1)–(4) |
| 3 | PRMs 1.5B–72B; the "small beats big" results need a second model (§1.1) | **[C]** for Liu. **[X]** as the general statement "every headline small-beats-big uses a second model" (line 48) | Liu's PRMs: Math-Shepherd-7B, RLHFlow-8B, Skywork 1.5B/7B, Qwen2.5-Math-PRM 7B/72B. **The PRMs are trained on MATH**, so MATH-500 is in-distribution for the verifier (text: "in-distribution data (e.g., the MATH dataset used to train the model)"). Counter-examples with no second model: RSA (Qwen3-4B-Instruct-2507 "competitive with … DeepSeek-R1 and o3-mini (high)", same model aggregates), ParaThinker (one model), Ouro LoopLM (1.4B/2.6B "match … up to 12B", architecture rather than TTS). | 2502.06703 §3–4; 2509.26626 abstract; 2510.25741 abstract |
| 4 | HF blog: 1B ≈ 8B at N=32 with beam search and an 8B PRM; 3B > 70B (§1.1, ledger row 12) | **[C]** (AR; single party) | RLHFlow Llama3.1-8B PRM. Majority vote plateaus near N=64; BoN near N=256; beam N=4 ≈ BoN N=16. The comparison is TTS-small vs greedy/CoT-large, not compute-matched. | HF blog "Scaling test-time compute" (Beeching, Tunstall, Rush, 2024-12) |
| 5 | Snell: compute-optimal is more than 4× more efficient than best-of-N; a small model beats a 14× larger model only where it already has "somewhat non-trivial" success (§1.1) | **[C]** (AR) | Matches the abstract, and the file already carries the qualifier. The comparison is FLOPs-matched, not latency-matched, and on the hardest problems pretraining compute wins. | 2408.03314 abstract |
| 6 | Kinetics: "effectiveness of smaller models is significantly overestimated"; the threshold is about 14B (§1.9) | **[C]** as a quote. **[Cor]** as applied to this product | The cost model **assumes large-batch serving**: it says "batch size 4K" and that "access to the model parameters will be amortized". So parameter reads are dropped and KV reads dominate. On a **batch-1 device**, weight reads dominate every decode step, so Kinetics' conclusion carries over only weakly. The file's own KV/weight-byte ratio (§8 risk 11) is the right on-device metric. | 2506.05333 §2–3 |
| 7 | Qwen3-1.7B config (28 L, 8 KV heads, head_dim 128) used in the Kinetics check (§10 marks it "Recalled") | **[C]** (was [UV]) | config.json matches. KV = 112 KiB/token, which is 91% of Q4 weight bytes at 8K and 365% at 32K (OD). | HF `Qwen/Qwen3-1.7B` config.json |
| 8 | Allen-Zhu & Li: about 2 bits/param; **int4 cuts it to about 0.7 bit/param** (§7.1, marked [UV]) | **[C]** (was [UV]) | Result 8: int8 keeps 2 bit/param; int4 gives about 0.7 bit/param. Also: at 100 exposures capacity is 1 bit/param; GatedMLP (LLaMA/Mistral style) is 1.3× lower; junk data cuts capacity up to 20×. For a 2B at Q4 that means 1.4 Gbit vs 4.0 Gbit nominal (OD). | 2404.05405 Results 1–10 |
| 9 | Qwen3.5-2B thinking: MMLU-Pro 66.5, GPQA 51.6, SuperGPQA 37.5, IFEval 78.6, HMMT Feb25 22.9, TAU2 48.8, BFCL-V4 43.6 (§7.1) | **[C]** (AR) | Card values and thinking-vs-non-thinking deltas match. The card warns about loops. Output caps are 32,768 tokens, and 81,920 for competition tasks. | HF card `Qwen/Qwen3.5-2B` |
| 10 | Qwen3.5-27B / 35B-A3B rows (§7.1) | **[C]** (AR) | 27B: 86.1 / 85.5 / 65.6 / 95.0, HMMT 92.0, BFCL 68.5, TAU2 79.0. 35B-A3B: 85.3 / 84.2 / 63.4 / 91.9, HMMT 89.0, BFCL 67.3, TAU2 81.2. | HF cards `Qwen/Qwen3.5-27B`, `Qwen/Qwen3.5-35B-A3B` |
| 11 | MiniCPM5-2B: AIME25 86.5 is "above" Qwen3-30B-A3B-Thinking-2507's 85.0 (§0, §7.1) | **[Cor]** | Both numbers are confirmed (AR, different vendors and harnesses; Qwen used an 81,920-token budget). The difference is 1.5 points on 30 problems, about 0.45 of a problem, z = 0.17, p ≈ 0.87 (OD). Call it a **tie**, not "above". MiniCPM5-2B is a **dense** 42-layer model; see row 21. | HF cards `openbmb/MiniCPM5-2B`, `Qwen/Qwen3-30B-A3B-Thinking-2507` |
| 12 | Q4_K_M cuts Qwen3.5-2B Tau2 from 61.48 to 35.85 (§7.1) | **[C]** that the source says so; **[UV]** as fact | This comes from a **competitor vendor's** card using its own harness, and nobody has replicated it. RelyToolBench drops 23.64 → 11.28 on the same card. Treat it as a warning to measure, not a known number. Note that 2504.04823 finds W4A16 near-lossless for reasoning models while smaller models are more sensitive. | NVIDIA Nemotron-3.5-Bolt-E2B card (sibling download), lines 183, 195; 2504.04823 |
| 13 | fLaws: imperfect verifiers cap resampling; the optimum is "often fewer than 10" samples (§2.3) | **[C]** (AR) | The abstract says "optimal sampling attempts are often fewer than 10". The body gives K ≤ 5 at a cost–benefit ratio of 4. Data: HumanEval+/MBPP+. | 2411.17501 abstract, §4 |
| 14 | First-valid-of-k formula P = p/(p+w)·(1−(1−p−w)^k) and its table (§2.3) | **[C]** (OD, reproduced exactly) | The prior that L1 adds "+3 to +15 points" (ledger row 2) implicitly assumes a 10–30% invalid rate. With grammar constraints the invalid share is small. At p = 0.65, w = 0.30, invalid 0.05, one repair adds **+3.3 points** (OD). | fc_arith §G |
| 15 | Self-Debug: Spider +2–3 (+9 hardest); TransCoder/MBPP up to +12; matches 10× more candidates (§1.6, §2.1) | **[C]** (AR) | The models were code-davinci-002, GPT-3.5, GPT-4 and StarCoder (15.5B; +6% on MBPP). "The major improvement comes from the first debugging turn", which supports a single repair. **But the smallest model tested is 15.5B**, so this is not evidence at 1–2B. | 2304.05128 §5, Tables 1–4 |
| 16 | LEVER: +4.6 to +10.9, cited for "engine check + one repair" (L1) (§2.1, ledger row 2) | **[C]** for the numbers. **[Cor]** for how it is used | LEVER **trains a separate verifier** and **reranks many samples** with code-davinci-002. It is evidence for learned reranking (L2/L3), not for check plus one repair, and it breaks the no-second-model rule. | 2302.08468 abstract, §3 |
| 17 | CSC-SQL 3B reaches 65.28 EX on BIRD dev (§1.10, §7.2) | **[C]** for the number. **[Cor]** for the setting | 65.28 needs XiYanSQL-QwenCoder-3B-2502 + GRPO, **n = 64** samples, a **separate GRPO-trained 3B merge-revision model** producing 8 samples, `<think>` reasoning, T = 0.8, and an average of 3 runs. At a device-realistic n = 4: CSC 58.15 vs SC 56.76 (AR). It needs a second model. | 2505.13271 Table 1, §3–4 |
| 18 | S* lets a 3B beat GPT-4o-mini on LiveCodeBench (§2.1, §7.2) | **[Cor]** | Qwen2.5-Coder-3B **with S\*** scores 42.7 vs **zero-shot** GPT-4o-mini 40.9 on LiveCodeBench v2 (+1.8). Setup: 16 samples, 2 debug rounds, single run. GPT-4o-mini with S\* scores 61.3. GPT-4o-mini generated inputs for the baselines; which model generated selection inputs for the 3B's own S\* run is unclear **[UV]**. | 2502.14382 Table 2, §4 |
| 19 | ParaThinker: +12.3 points at 1.5B and +7.5 at 7B, +7.1% latency (§1.5, ledger row 11) | **[Cor]** | +12.3 is measured **against sequential (single-path) decoding**. Against **majority voting at equal paths** the gain is **+4.3 (1.5B) and +2.0 (7B)**. Setting: R1-Distill-Qwen-1.5B/7B, maths set, vLLM on an A800 GPU. | 2509.04475 Tables 1–2, §5 |
| 20 | Adaptive-Consistency: up to 6.0× fewer samples, 13 datasets (§1.2) | **[Cor]** (version) | The current arXiv abstract (v2, EMNLP 2023) says "**up to 7.9 times**", **17 datasets**, < 0.1% average drop. The 6.0×/13 figures are from v1 and the repo README. | 2305.11860v2 abstract; repo README |
| 21 | MiniCPM5-2B as a better maths base (§7.1, §8) | **[Cor]** (OD) | config.json: dense, 42 layers, 2 KV heads × 128, untied 130,560-token vocabulary, about **2.52B parameters**, about **1.53 GB at Q4** vs 1.21 GB for Qwen3.5-2B. So decode is about 20% slower. KV is 42 KiB/token, i.e. 23% of weight bytes at 8K and 92% at 32K. Parallel samples need 2–2.5× the KV memory of Qwen3.5-2B (4×2K: 336 vs 168 MiB; 8×4K: 1,344 vs 528 MiB). | HF `openbmb/MiniCPM5-2B` config.json; fc_arith §C |
| 22 | MTP self-speculation 1.5–2× (vendor) and roofline 1.5–2.4× on CPU (§3, ledger row 5) | **[C]** that the vendor says "~1.5-2x", merged 2026-05-16, `-np > 1` unsupported. **[Cor]** on the CPU estimate | The vendor card does not say which hardware gave 1.5–2× (its example uses `-ngl 99`, i.e. GPU). The roofline assumed a draft cost of 0.05 of a step. For Qwen3.5-2B, though, the tied **LM head (248,320 × 2,048 = 509M params) is 25–33% of a decode step's bytes**, and every MTP draft token needs it. At a draft cost of 0.25–0.35 the CPU gain is **≈1.15–1.55× at k = 1–2**, and **k ≥ 3 does not help** (k = 6 gives 0.61–1.20×) (OD; unmeasured). | Unsloth `Qwen3.5-2B-MTP-GGUF` card; fc_arith §D–E |
| 23 | ngram-mod speculation is "never worse than greedy" (§3.3, line 275) | **[Cor]** | True where verification is almost free (GPU). On the 4-core CPU roofline, the doc's example settings (`--spec-ngram-mod-n-min 48 --spec-ngram-mod-n-max 64`) make one verify step cost **9.8–17.3 decode steps**. It breaks even only if that many draft tokens are accepted per step (OD). On CPU, cap drafts at about 3–4 tokens. | llama.cpp `docs/speculative.md`; fc_arith §F |
| 24 | DSpark/DFlash block drafters give 1.4–3× (roofline) (§3, ledger row 10) | **[C]** for the paper and docs facts. **[Cor]** for the CPU range | DSpark 2607.05147 (2026-07-06) reports +60–85% per-user speed vs MTP-1 in DeepSeek-V4 serving (AR, GPU). llama.cpp: "Currently only drafts with a Qwen3 backbone are supported". The CPU estimate depends on drafter precision: cost 0.16 → 1.35–3.14×; Q8 (0.28) → 1.28–2.94×; **BF16 GGUF 653 MB (0.54) → 1.16–2.58×** (OD). `--spec-draft-p-min` truncation is a CPU mitigation the file does not mention. | 2607.05147 abstract; llama.cpp docs |
| 25 | Thinking wall time: "30–75 minutes per problem on a 4-core CPU, 5–15 minutes on Apple M or GPU" (§7.1, line 439) | **[Cor]** (OD) | At 12–18 tok/s, 32,768 tokens take 30.3–45.5 min and 81,920 tokens take 75.9–113.8 min, so the CPU range is **30–114 min**. Apple M (base) is **15.6–39 min**; the 6 GB GPU tier is **5.5–13.7 min**. These are output *caps*, not mean lengths, so typical problems take less. | fc_arith §B |
| 26 | Plurality model: "(0.4, 0.4) stays at 0.50" (§1.2, line 85) | **[Cor]** (OD) | Appendix A §6's own row reads 0.400 → 0.432 → 0.490 → 0.500 → 0.500. It *rises* from 0.40 to the tie-break ceiling of 0.50; it does not "stay". The other rows match. | Appendix A §6 |
| 27 | NoThinking: 51.3 vs 28.9 at a 700-token budget; up to 9× lower latency (§1.4) | **[C]** (AR) | The primary model is R1-Distill-Qwen-32B, also checked at 7B/14B. **It was not tested at 1.5–2B**, so the default "no-think" policy for a 2B is an extrapolation. | 2504.09858 abstract, §3 |
| 28 | AdaptThink −53% length, +2.4 points at 1.5B; Thinkless 50–90% fewer long chains (§1.4) | **[C]** (AR) | Thinkless README: AIME 27.33% (100% think), MATH-500 81.84% (51%), GSM8K 84.18% (13%). | 2505.13417; 2505.13379 / repo README |
| 29 | DeepConf: 99.9% on AIME25 and −84.7% tokens (§1.3) | **[C]** (AR), with a scope caveat | The 99.9% is **GPT-OSS-120B** at @512. The paper also says "head-based confidence has weak correlation with final correctness", which matters for the log-probability gating in L0/L1. | 2508.15260 Table/§4, line 984 |
| 30 | FLAME 60M beats 12B and 175B Codex in 10 of 14 settings (§0, §7.2) | **[C]** (AR) | The baselines are **2021-era few-shot Codex** (Davinci 175B, Cushman 12B) and CodeT5, not a 2025–26 20B instruction model. | 2301.13779 abstract, Tables |
| 31 | Other paper numbers: short-m@k (34.5%, 40%, 33%), CRANE (up to +10), sleep-time (~5×, +13/18%, synthetic), ESC (−33.8% MATH, −80.1% GSM8K), Brown (15.9% → 56% SWE-bench Lite at 250 samples), GenRM (up to 8×), latency-aware (3B 72.4% in 10 s; 32B 82.3% in 1 min, GPU), L1 (1.5B ≥ GPT-4o at equal length), s1 (50 → 57% AIME24, 32B), rStar-Math (58.8 → 90.0; AIME 53.3% = 8/15), DeepScaleR (43.1 avg@16), Phi-4-mini-reasoning (57.5 / 94.6 / 52.0) | **[C]** (AR) | All match their abstracts or cards. Each is a single-party report. | respective arXiv abstracts / cards |
| 32 | T² scaling laws 2604.01411 (2026-04-01); DSpark 2607.05147 (2026-07-06); LiLiCorr 2608.20530 dated 2026-09-22 (Sources) | **[C]** for T² and DSpark. **[Cor]** for LiLiCorr | LiLiCorr v1 is dated **2026-08-20**. | arXiv listing |
| 33 | Codebase: the sheet engine already has an arity check that could serve as verifier rung 2/3 (§2.2) | **[C]** | `crates/emp-sheets/src/dialect/eval.rs:327` defines `fn arity(name, args, min, max)`, used throughout evaluation. `crates/emp-sheets/tests/arity.rs` builds a function table (min/max arity, argument kinds) from `emp_sheets::functions::all_functions()`. `crates/emp-sheets/src/lib.rs:58` exposes `pub fn eval_scalar(formula: &str)`. | repository, read-only grep |
| 34 | llama.cpp facts: `--spec-type draft-mtp`; ngram-mod about 16 MB; EAGLE-3 reduced draft vocabulary; `-np > 1` and `--mmproj` not supported with MTP (§3) | **[C]** | Matches `docs/speculative.md` and the Unsloth card (renamed to draft-mtp on 2026-05-13; merged 2026-05-16). **Whether the llama-cpp-2 Rust crate exposes MTP is [UV].** | llama.cpp docs; Unsloth card |

**Still [UV] after this check:**
- the Apple/GPU tier decode rates and the claim that CPU batched decode is "about free up to B≈4" (a roofline for small-batch CPU matmul is optimistic; measure it);
- whether a grammar mask applies during speculative verification in llama.cpp;
- MTP support in llama-cpp-2;
- the OmniSQL figure values;
- the "Let Me Speak Freely" rebuttal;
- MiniCPM5's thinking budgets;
- which model generated S\*'s selection inputs for the 3B run.

### FC.2 Corrected and extended arithmetic (run, not recalled)

```text
# fc_arith2.py  (nice -n 19 python3 -I), unpaired two-proportion z, approximate
MATH-500 1B(N=512) 72.2 vs 405B 71.4   diff +0.8 pts = +4 problems;   SE 2.8; z +0.28; p~0.78
AIME24   3B 30.0 vs 405B 23.3          diff +6.7 pts = +2 problems;   SE 11.4; z +0.59; p~0.56
AIME24   1B(N=512) 10.0 vs 405B 23.3   diff -13.3 pts = -4 problems;  SE 9.6;  z -1.38; p~0.17
MATH-500 3B 75.6 vs 405B 71.4          diff +4.2 pts = +21 problems;  SE 2.8;  z +1.50; p~0.13
MATH-500 0.5B 76.4 vs GPT-4o 74.6      diff +1.8 pts = +9 problems;   SE 2.7;  z +0.66; p~0.51
MATH-500 R1-Distill-7B 95.2 vs R1 97.3 diff -2.1 pts = -10.5 problems; SE 1.2; z -1.75; p~0.08
AIME25   MiniCPM5-2B 86.5 vs Qwen3-30B-A3B-Th 85.0  diff +1.5 = +0.4 problems; SE 9.0; z +0.17; p~0.87

# fc_arith.py §B  decode-only wall time at the vendor output caps
cap 32768: cpu4 12 t/s 45.5 min | cpu4 18 t/s 30.3 min | M1 base 15.6 min | 6 GB GPU 5.5 min
cap 81920: cpu4 12 t/s 113.8 min | cpu4 18 t/s 75.9 min | M1 base 39.0 min | 6 GB GPU 13.7 min

# §D  Qwen3.5-2B LM head share of decode bytes (tied 248320 x 2048 = 509M params)
head 4.85 bpw: 308 MB of 1212 MB = 25%;  head 6.56 bpw (Q6_K), body 4.6: 417 of 1275 MB = 33%

# §E  speculative speed-up, same roofline as Appendix A, draft cost per drafted token varied
draft cost 0.05 (file):  cpu4_lo a0.6/k2 1.78x  a0.75/k3 2.25x ; cpu4_hi a0.75/k3 2.38x
draft cost 0.25:         cpu4_lo a0.6/k1 1.28x  a0.6/k2 1.31x  a0.75/k2 1.54x  a0.75/k3 1.51x  a0.6/k6 0.72x
draft cost 0.35:         cpu4_lo a0.6/k1 1.19x  a0.6/k2 1.15x  a0.75/k2 1.36x  a0.75/k3 1.29x  a0.6/k6 0.61x

# §F  ngram-mod verify cost on CPU (doc example n-min 48 / n-max 64)
cpu4_lo draft 48: 13.07 decode steps per verify; draft 64: 17.33 ; cpu4_hi draft 48: 9.80; 64: 13.00
cpu4 draft 3: 1.00-1.07 (fine)

# §G  first-valid-of-k with grammar (p=0.65, w=0.30, invalid 0.05)
k=1 0.650  k=2 0.683  k=4 0.684   -> one repair adds +3.3 pts

# §C  KV per token and share of Q4 weight bytes
Qwen3.5-2B  12 KiB/tok:  2K 2%  8K 8%  32K 33%
Qwen3-1.7B 112 KiB/tok:  2K 23% 8K 91% 32K 365%
MiniCPM5-2B 42 KiB/tok:  2K 6%  8K 23% 32K 92%   (2.52B params, 1.53 GB at Q4)

# §H  capacity (2404.05405 Result 8)
2B: 4.0 Gbit (2 bit/p) | 2.0 Gbit (100 exposures) | 1.4 Gbit (int4)
20B: 40 | 20 | 14 Gbit

# DSpark drafter precision (inline python, same roofline, k=8 block)
cost 0.16: CPU 1.35-3.14x | Q8 cost 0.28: 1.28-2.94x | BF16 653 MB cost 0.54: CPU 1.16-2.58x, GPU 2.01-3.58x
```

### FC.3 Overclaims found

1. **"1B beats 405B" and "3B beats 405B on AIME24"** are repeated as settled. None of the Table 3 head-to-heads is significant at 0.05 (FC.2), and several other factors flatter the small models:
   - they compare TTS on the small model with a single CoT sample from the large one;
   - the 1B needed a 32B answer extractor;
   - the PRMs are in-distribution on MATH;
   - the policies and PRMs are Qwen2.5-based, a family with documented MATH-500/AIME contamination (2507.10532).
2. **"7B beats o1 and R1 on MATH-500 and AIME24"** (§1.1 row) is contradicted by the paper's own Table 3 on MATH-500 vs R1 (95.2 < 97.3).
3. **"MiniCPM5-2B above Qwen3-30B-A3B-Thinking-2507 on AIME25"** (§0, §7.1): 86.5 vs 85.0 is a tie within about half a problem, across different vendors' harnesses.
4. **CSC-SQL 3B and S\* 3B as small-model precedents** (§0, §7.2) leave out what they cost: n = 64 plus a second RL-trained 3B; and 16 samples plus 2 debug rounds against a zero-shot GPT-4o-mini.
5. **LEVER cited as evidence for check + one repair (L1).** It is a trained verifier with multi-sample reranking.
6. **"Strong" evidence for L1 at our sizes** (ledger row 2). Every cited study used models of 15.5B or more (Codex, GPT-3.5/4, StarCoder). At 1–2B the evidence is unknown or moderate at best.
7. **L1 gain prior of +3 to +15 points** assumes a high invalid rate. Grammar already removes most invalid outputs; the derived gain is about +3 points.
8. **MTP 1.5–2.4× on CPU** (roofline) ignores the LM-head cost of each draft token on a 248K-vocabulary model. Expect about 1.15–1.55×, at k = 1–2 only.
9. **ngram-mod "never worse than greedy"** is false on CPU with the documented 48–64-token drafts.
10. **ParaThinker +12.3** is against sequential decoding. Against majority voting it is +2 to +4.
11. **"Every headline small-beats-big uses a second model."** RSA and ParaThinker do not.
12. **Kinetics applied to batch-1 devices.** Its batch-4K serving assumption drops weight reads, which dominate on our hardware.
13. **Thinking wall time "30–75 min" on CPU and "5–15 min" on Apple M** understates the 12 tok/s end (114 min) and Apple M (15.6–39 min).
14. **The Q4_K_M Tau2 61.48 → 35.85 drop** is presented as a fact. It is an unreplicated number from a competitor vendor's card.

**The file's headline is not an overclaim.** It says: *no* on knowledge, agents and competition maths on our hardware; *plausibly yes* only on narrow, engine-verified, in-domain tasks against a zero-shot general 20B; and *not* against a 20B given the same fine-tuning and verifiers. That conclusion is sound and stands after this check. Some of the precedents and speed-ups used to support it are overstated, as listed above.

### FC.4 Missed items

| Item | Importance | Why it matters |
|---|---|---|
| Hochlehnert et al., *A Sober Look at Progress in LM Reasoning*, 2504.07086 (2025-04) | **major** | Maths benchmarks are "highly sensitive" to seeds, decoding, prompts and even hardware. RL gains are "modest … far below prior claims", with overfitting "especially on small-scale benchmarks like AIME'24". The plan's maths comparisons rest on 30-problem sets. |
| Wu et al., *Reasoning or Memorization?*, 2507.10532 (2025-07) | **major** | Qwen2.5 is contaminated on MATH-500/AMC/AIME. Liu's policies and PRMs, DeepScaleR and many 1.5B results are Qwen2.5-based. Our own evaluation needs clean or generated problems (e.g. RandomCalculation-style generators, or held-out sheets). |
| Statistical significance of 30-problem AIME/HMMT comparisons | **major** | One problem is 3.3 points. Every small-vs-large AIME claim in the file is within noise (FC.2). Decisions should use pass@1 averaged over ≥ 16 seeds, with confidence intervals. |
| Kinetics' batch-serving assumption | **major** | Its conclusion against small models does not transfer directly to batch-1 local decode (FC.1 row 6). |
| LM-head cost of MTP drafts on large-vocabulary small models | **major** | It changes the expected CPU speed-up from about 2× to about 1.3×, and the best k from 3 to 1–2 (FC.2 §E). |
| RSA, recursive self-aggregation, 2509.26626 (2025-09) | **major** | A same-model population-aggregation method. Qwen3-4B-Instruct-2507 becomes competitive with R1 and o3-mini (high) on AIME-25/HMMT-25/LiveCodeBench-v6 (AR). It is the strongest "no second model" TTS lever, and the file omits it. Its cost (population × steps) makes it a background, GPU-tier method only. |
| MiniCPM5-2B is dense (KV, memory and decode costs) | **major** | It changes the base-model trade-off: 42 KiB/token KV, 1.53 GB weights, 2–2.5× the parallel-sample memory (FC.1 row 21). |
| MBR-exec, 2204.11454 (2022-04) | minor | The origin of execution-result voting (rung 5). Cite it as the primary source. |
| Execution-guided decoding, 1807.03100 (2018-07) | minor | Prunes partial programs during decoding by executing them. This is a cheap, no-second-model fit for formulas and filters. |
| Jump-forward / compressed FSM (SGLang 2312.07104; XGrammar 2411.15100) | minor | Tokens forced by the grammar can be emitted as one prefill batch. On a CPU that is prefill-bound in this way, this is a real speed-up for structured outputs. |
| Self-certainty BoN, 2502.18581 (2025-02) | minor | Reward-free best-of-N selection from the model's own distribution. A no-second-model option for open-ended outputs where voting does not apply. |
| Weaver, 2506.18203 (2025-06) | minor | Combines several weak verifiers; relevant to stacking engine checks with log-probability signals. |
| *Quantization Hurts Reasoning?*, 2504.04823 (2025-04) | minor | W4A16 is near-lossless, but small models are more sensitive, and quantised models do **not** produce longer outputs. This partly counters the Bolt-E2B Tau2 drop. |
| Ouro LoopLM, 2510.25741 (2025-10) | minor | Looped 1.4B/2.6B models "match … up to 12B" (AR). An architectural route to more test-time compute per parameter. |
| Auto-Formula, 2404.12608 (2024-04) | minor | Recommends formulas by retrieving similar spreadsheets. A retrieval precedent that fits the cached-prefix/examples rung. |
| Kadavath et al., 2207.05221 (not re-fetched in this check) | minor | Calibration evidence behind confidence-gated abstention. Together with the DeepConf caveat, it says to calibrate per task. |
| `--spec-draft-p-min` draft truncation in llama.cpp | minor | A built-in way to shorten drafts when confidence is low, which avoids the CPU verify-cost trap. |
| Scope of inverse scaling (2507.14417) | minor | It studies frontier LRMs (Claude, o-series), not 2B models. The file uses it as small-model evidence; it is only indirect. |

### FC.5 Revised ranked technique ledger (supersedes §6 where they differ)

| # | Technique | Revised expected gain (1–2B, our tasks) | Evidence (after check) | Change vs §6 |
|---|---|---|---|---|
| 1 | Cached prefix / state snapshots | Removes seconds of CPU prefill per request | Sibling measurements (not re-checked here) | unchanged |
| 2 | Grammar-constrained output (CRANE-style: free thinking, constrained answer) + jump-forward | Syntactic validity about 100%; 0 to +10 vs naive constraints; faster structured decode | Moderate (CRANE AR); jump-forward is mechanical | **up from #3** |
| 3 | Engine check + one repair from the engine's error (L1) | **+1 to +5** points once grammar is on (OD); large precision gain from refusing invalid output | **Moderate at ≥15B** (Self-Debug); **unknown at 1–2B**; LEVER removed as support | gain range and evidence revised |
| 4 | Execution-equivalence voting, k ≤ 3–4, adaptive stop (MBR-exec / CodeT / Adaptive-Consistency) | +3 to +8 only where p > q; enables abstention | Strong at large sizes (AR); CSC-SQL 3B at n = 4: +1.4 over SC | k capped at 4; on CPU, cost is real until batching is measured |
| 5 | Confidence-gated abstention (vote disagreement first, log-probability margin second) | Precision up at a recall cost; calibrate per task | Moderate; DeepConf finds head-based confidence weakly correlated | vote-based signal preferred |
| 6 | Adaptive thinking (no-think default, think for plans, capped) | Short tasks about 0; avoids loops; plans maybe +5–15 | NoThinking not tested below 7B; AdaptThink/Thinkless at 1.5B (AR) | unchanged, caveat added |
| 7 | MTP self-speculation, **k = 1–2 on CPU** | **≈1.15–1.55× decode** (OD, unmeasured); GPU per vendor 1.5–2× | Vendor card, hardware unstated | **down from 1.3–2.0×**; k ≥ 3 not useful on CPU |
| 8 | ngram-mod / prompt-lookup, **drafts capped at 3–4 on CPU** | Copy-heavy edits only; large on GPU | Docs; OD on verify cost | CPU cap added |
| 9 | Short-m@k / ESC / DeepConf early stop | Same accuracy with 30–85% fewer tokens (AR, large models) | Moderate | unchanged |
| 10 | Sleep-time pre-computation | About 5× less test-time compute on stateful tasks (synthetic) | Weak–moderate, one paper | unchanged |
| 11 | Block drafters (DSpark/DFlash) | CPU **1.16–2.6×** depending on drafter precision; Qwen3-backbone limit | Paper/vendor AR (GPU) | range widened downwards |
| 12 | KV q8_0 | Memory −47%; small speed effect for hybrids | Moderate | unchanged |
| 13 | RSA / same-model aggregation (background, GPU tier) | Large on maths at 4B (AR) | One group, 2025-09 | **new**; no second model needed |
| 14 | ParaThinker-style native parallel thinking | **+2 to +4 vs majority voting** at equal paths | One paper, GPU | gain revised down |
| 15 | PRM best-of-N / beam / DVTS | Large on maths vs a *single-sample* large model; not significant on AIME | Strong in maths but in-distribution PRMs; needs a second model | background, larger tier only |
| 16 | MCTS (rStar-style) | Very large at 7B with a 7B preference model | AR | not on device |
| 17 | Budget forcing ("Wait") | ≤ 0 at 2B | Weak | not recommended |
| 18 | Self-critique without engine feedback | ≤ 0 | Negative | not recommended |

**Revised beats-20B statement:**
- **Maths and general knowledge: no.** A 2B carries at most about 1.4–4 Gbit of knowledge vs 14–40 Gbit for a 20B (2404.05405, OD). Every small-beats-big maths head-to-head we checked is within noise on 30-problem sets, uses TTS against a single sample, or needs a ≥ 1.5B second model.
- **Narrow, engine-verified, in-domain tasks: plausibly yes, against a zero-shot 20B.** Prove it with our own held-out, contamination-free evaluation, with confidence intervals, before any product copy says so.

### FC.6 Sources consulted for this fact-check

- **FC-S1.** Liu et al. 2502.06703, Table 3, §3–5, footnote 5 (fetched as arXiv HTML 2026-12-15).
- **FC-S2.** Beeching, Tunstall, Rush. HF blog "Scaling test-time compute with open models" (2024-12).
- **FC-S3.** Snell et al. 2408.03314, abstract.
- **FC-S4.** Sadhukhan et al. *Kinetics*, 2506.05333, §2–3 (batch-4K serving assumption).
- **FC-S5.** Allen-Zhu & Li 2404.05405, Results 1–10 (int8/int4 capacity).
- **FC-S6.** fLaws, 2411.17501, abstract and §4.
- **FC-S7.** Chen et al. *Self-Debug*, 2304.05128, §5 and Tables 1–4.
- **FC-S8.** Ni et al. *LEVER*, 2302.08468, abstract.
- **FC-S9.** *CSC-SQL*, 2505.13271, Table 1.
- **FC-S10.** *S\**, 2502.14382, Table 2.
- **FC-S11.** *ParaThinker*, 2509.04475, Tables 1–2.
- **FC-S12.** *NoThinking*, 2504.09858.
- **FC-S13.** *DeepConf*, 2508.15260.
- **FC-S14.** *Adaptive-Consistency*, 2305.11860v2, abstract; repo README (v1 figures).
- **FC-S15.** *RSA*, 2509.26626; *Ouro*, 2510.25741; *A Sober Look*, 2504.07086; Wu et al., 2507.10532; *Quantization Hurts Reasoning?*, 2504.04823; *Self-certainty*, 2502.18581; *Weaver*, 2506.18203; *MBR-exec*, 2204.11454; *Execution-guided decoding*, 1807.03100; *XGrammar*, 2411.15100; *Auto-Formula*, 2404.12608; *Inverse scaling in TTC*, 2507.14417 (export.arxiv.org API abstracts, 2026-12-15).
- **FC-S16.** HF model cards and config.json: `Qwen/Qwen3.5-2B`, `Qwen/Qwen3.5-27B`, `Qwen/Qwen3.5-35B-A3B`, `Qwen/Qwen3-1.7B`, `Qwen/Qwen3-30B-A3B-Thinking-2507`, `openbmb/MiniCPM5-2B`, `unsloth/Qwen3.5-2B-MTP-GGUF`; NVIDIA Nemotron-3.5-Bolt-E2B card (sibling download, lines 183 and 195).
- **FC-S17.** llama.cpp `docs/speculative.md` and server README (draft-mtp, draft-dspark backbone limit, ngram-mod settings, `--spec-draft-p-min`).
- **FC-S18.** Repository (read-only): `crates/emp-sheets/src/dialect/eval.rs:327`, `crates/emp-sheets/tests/arity.rs`, `crates/emp-sheets/src/lib.rs:58`.
- **FC-S19.** Arithmetic: `work-test-time-compute/fc_scripts/fc_arith.py` and `fc_arith2.py`; outputs in `fc_arith_out.txt` and `fc_arith2_out.txt`.


## Gap-fill

*Added 2026-12-15. This section only adds to the file; nothing above it was changed. It covers the seven **major** omissions listed in FC.4. Every item was researched from primary full text (arXiv HTML, HF `config.json`, llama.cpp source), and all arithmetic was run (script `work-test-time-compute/scripts/gap_arith.py`, output in `work-test-time-compute/gap_arith_out.txt`). The labels are the file's own. [AR]: the authors report it. [IR]: someone other than the authors reproduced it. [OD]: our derivation. [UV]: not verified. **Disputed** marks a result that other work contests or that does not survive a significance test. Where the GF ledger (GF.9) disagrees with FC.5, GF.9 wins. The web-search budget for this run was used up before the last two searches, so independent reproductions of RSA and measured CPU numbers for Qwen3.5 MTP could not be searched. Both stay [UV].*

### GF.0 What changes (plain statement)

| Area | Before (main body + FC.5) | After this gap-fill |
|---|---|---|
| **Conclusions (§0)** | Test-time compute (TTC) is worth it only with cheap engine verifiers. CPU speculation gives about 1.15–1.55×. Kinetics is a "risk for dense models". | **Three changes.** (1) Every accuracy decision now passes through an **evaluation gate** (GF.3.4): contamination-checked, generated test items; paired comparisons; K ≥ 4 samples at T > 0; a pinned harness; and a stated minimum detectable effect. Vendor or paper numbers on MATH-500, AMC or AIME-24 for Qwen-family models stop counting as evidence of reasoning (GF.2). (2) On CPU, MTP is capped by the full-vocabulary head **unless** we ship a draft-vocabulary-trimmed MTP head. llama.cpp master already supports this (`d2t`), which could raise CPU MTP to about 1.5–2.2× at k = 2 [OD, UV until measured] (GF.5). (3) Kinetics' case against small models **does not transfer** to batch-1 devices, and its authors say so. Its attention-cost point still holds and **favours the hybrid Qwen3.5 over dense MiniCPM5** for long thinking and parallel samples (GF.4, GF.7). |
| **Technique ledger** | FC.5, 18 rows | **One gate added in front of every row:** the evaluation gate. **MTP (row 7)** now has two numbers: about 1.15–1.6× with the full head, about 1.5–2.2× with a `d2t` head (conditional). **RSA (row 13)** stays background and GPU tier only. It is now quantified (27–53 min per problem in the paper's configuration even on a 6 GB GPU; 16 × 33K-token contexts need 6.5 GiB of KV for Qwen3.5-2B alone), and its AIME-25 gain over budget-matched voting is **not significant** at the question-population level. **Early stop / short-m@k (row 9)** gains an independent corroboration (Sober Look §5.1). **Kinetics "prefer ≥ 14B"** is added as **rejected for on-device use**. Full table in GF.9. |
| **"Beat 20B" answer (§7, FC.5)** | "Maths and general knowledge: no. Narrow engine-verified tasks: plausibly yes vs a zero-shot 20B." | **Maths: a firmer no.** The only same-harness head-to-head we found (Sober Look, independent): the best 1.5B scores AIME-25 **33.0 ± 5.1** and gpt-oss-20b (medium) **72.7 ± 5.4**. The gap is 39.7 pp, 95% CI 16.5–62.9, p ≈ 0.0008 [IR numbers, OD test]. A 4B reaches 20B-single-sample level only with RSA at 160 generations per problem [AR], which is 100–300× the compute and nowhere near our CPU tier. **Narrow in-domain: unchanged ("plausibly yes")**, but the bar is now concrete. A claimed ≥ 5 pp edge needs about 620–780 paired, generated, contamination-free items (GF.3.3). The 30-problem sets used in vendor claims cannot resolve anything under about 17 pp, however many seeds are run. |

### GF.1 Hochlehnert et al., *A Sober Look at Progress in LM Reasoning*, arXiv 2504.07086 (v1 2025-04; v2 2025-10-06, read)

**What it is.** An independent group re-ran about 30 open "reasoning" models under one standard harness. It also measured how much seeds, sampling settings, prompts and hardware move scores. Its numbers for other groups' models are therefore **[IR]**. Its own variance findings are **[AR]**.

| Finding | Exact numbers and settings | Where | Label |
|---|---|---|---|
| Seed variance | 20 seeds, 9 models. Pass@1 standard deviation 5–15 pp. AIME'24 moves by up to 15 pp and AMC'23 by up to 13 pp. One question moves AIME'24 by 2.5–3.3 pp. | §3.2, Fig. 2, Takeaways 1–2 | AR |
| Bootstrap | Variance of the mean is very high at K = 1, still large at K = 5, and falls sharply only from K ≥ 30. They recommend ≥ 30 seeds but used 10 as a compromise. | §3.2.1, App. A | AR |
| Sampling settings | Temperature changes move scores by up to 15 pp, top-p by up to 8 pp. They tune per model. | §3.2.2, App. G | AR |
| Prompt, template, length | Missing chat templates and truncated outputs lower scores, so they use a 32K token cap. | §3.3, App. B, D | AR |
| Hardware and software | Five clusters: up to 8 pp (OpenRS-1.5B) and 6 pp (R1-Distill-7B) on AIME'24. **Same Docker image on two A100 clusters:** Qwen2.5-Math-1.5B 7.3 ± 3.8 vs 11.3 ± 3.6. **With deterministic kernels, A100 vs H100:** OpenThinker2-7B 53.0 ± 4.6 vs 57.1 ± 5.2. **Consecutive runs on one cluster:** Bespoke-Stratos-7B 19.3–23.0. | §3.4 Stages 1–3, App. C | AR |
| Irreducible noise | "performance differences of 2-5% persisting even under stringent controls" | §3.4 Takeaway 6 | AR |
| Framework | AIME'24, lighteval vs evalchemy: R1-Distill-1.5B 26.6 vs 26.6; S1.1-7B 22.2 vs 17.7. | Table 2 | AR |
| Standard harness | LightEval 0.8.1 + vLLM, A100. 10 seeds for AIME/AMC and 3 for the rest. 32K max tokens. Paired t-test against the base model (\* p < 0.01, \*\* p < 0.001). | §4.2, Table 3 caption | AR |
| **1.5B re-runs** (AIME24 / AIME25 / AMC23 / MATH500) | R1-Distill-1.5B: 28.7 ± 4.8 / 22.3 ± 5.2 / 71.5 ± 3.9 / 84.9 ± 0.3. **DeepScaleR:** 37.0 ± 6.6 / 30.3 ± 4.3\*\* / 76.2 ± 4.6 / 87.8 ± 1.0\*\*. **Nemotron-RR:** 48.3 ± 6.3\*\* / 33.0 ± 5.1\* / 87.0 ± 4.8\*\* / 91.0 ± 0.5\*\*. | Table 3 | **IR** |
| **7B re-run** | R1-Distill-7B: 52.3 ± 6.3 / 39.0 ± 5.9 / 91.5 ± 2.7 / 94.1 ± 0.3 | Table 3 | IR |
| **20B re-run** | **gpt-oss-20b (medium), no tools:** AIME24 75.7 ± 5.0, AIME25 **72.7 ± 5.4**, AMC23 97.0 ± 3.3, MATH500 96.5 ± 0.8, Minerva 45.1 ± 1.1, OlympiadBench 77.0 ± 0.7 | Table 4 | IR |
| RL vs SFT | Most early RL variants of R1-Distill gain little. Several reported 10–15 pp gains (e.g. Open-RS) are not significant. SFT on good traces is robust. AIME'24 RL gains often do not carry to AIME'25, which suggests overfitting. | §4.3, Takeaway 1 | AR (**disputes** vendor claims) |
| Wrong answers are longer | Across models, incorrect responses are longer even far below the cap (10–15K tokens). Length is a practical heuristic for consensus@k. | §5.1, App. E | **IR** of an earlier claim |
| Diversity collapse | Pass@k gains of RL models shrink with k. DeepScaleR and FastCuRL show negative ΔPass@k vs R1-Distill at larger k (up to 128). | §5.2, App. F | IR |
| Spurious prompts | A `\lipsum` filler prompt still "works" on Qwen2.5-Math-7B. | §5.3 | IR |

**DeepScaleR, the vendor figure vs the re-run** ([OD], `gap_arith.py` §B2):

```
DeepScaleR-1.5B: vendor avg@16 43.1 vs Sober Look 10-seed 37.0 +/- 6.6
  if both were the same harness: SE(mean10) 2.09, SE(avg16) 1.65, z 2.29, p 0.022
  a single seed ranges roughly 24.1..49.9 (mean +/- 1.96 sd)
```

The 6.1 pp gap is larger than seed noise allows for a 16-sample average. The vendor harness or settings differ (**disputed** result). Lesson: a vendor card is [AR] and is not portable across harnesses.

**What it means for us [OD]:**
- (a) Numbers from GPU/vLLM runs do not transfer to llama.cpp on CPU with Q4 weights. Hardware alone moves scores 2–8 pp. Every decision must be measured on the backend and quantization we ship.
- (b) Pin and record everything:
  - the llama.cpp commit and GGUF hash;
  - sampler settings (temperature, top-p, min-p, seed);
  - the chat template and token cap;
  - the hardware tier.
- (c) Report mean ± sd over K ≥ 4 samples per item for any T > 0 configuration, together with a paired test.
- (d) §5.1 independently backs ledger row 9 (short-m@k, length-aware voting).

### GF.2 Wu et al., *Reasoning or Memorization?*, arXiv 2507.10532 (v1 2025-07; v3 2025-12-17, read)

**The test (§3.2).**
- Give the model the first x% of a benchmark problem: greedy decoding, no chat template.
- Measure whether it reproduces the rest **exactly** (EM, plus ROUGE-L).
- Also measure whether it still reaches the right answer from a partial problem.
- A clean model should almost never complete an unseen problem verbatim.

| Result | Exact numbers and settings | Where | Label |
|---|---|---|---|
| Qwen2.5-Math-7B, 60% prefix EM | MATH-500 **54.60**, AMC **42.17**, AIME2024 **20.00**, AIME2025 **0.00**, LiveMathBench **0.00** | Table 2 | AR |
| Prefix length | MATH-500 EM 65.80 at an 80% prefix, 39.20 at 40% | Table 2 / §4.2 | AR |
| Control: Llama3.1-8B | MATH-500 3.80, AIME2024 0.00 (60% prefix) | Table 2 | AR |
| Answer from part of the problem | Qwen2.5-Math-7B is right 63.8% of the time from 80% of the problem and 41.2% from 40%, vs 72.2% from the full problem | §4.2, App. D | AR |
| Spurious-reward RLVR | "Gains" from random or incorrect rewards on MATH-500 mostly restore the greedy, template-free behaviour, i.e. format adaptation plus memorization. The earlier spurious-reward results are **disputed** here. | §4.1 | AR |
| Clean control set | **RandomCalculation**: 20 sub-datasets × 1,000 generated problems, 1–20 arithmetic steps. Only correct rewards help; random or inverted rewards do not. Continuous reward `r = 1 − 0.5·min(|a−b|,1) − 0.5·min(|a−b|/(|b|+1e−6),1)`. | §4.3, App. B | AR |
| Code too | LiveCodeBench at an 80% prefix: Qwen2.5-Math-7B 56.59% vs Llama 4.40% | §4.4 / App. G | AR |
| **Qwen3, 60% prefix EM** (MATH-500 / AMC / AIME24 / AIME25) | **Qwen3-4B-Base** 21.80 / 33.73 / 16.67 / 0.00. 8B-Base 32.00 / 40.96 / 23.33 / 0. 14B-Base 43.60 / 48.19 / 33.33 / 0. **Post-trained Qwen3-4B** 5.20 / 0 / 0 / 0. The authors: Qwen3 "still exhibits pronounced evidence of data contamination". | App. E, Table 9 | AR |

**Not tested:** Qwen3.5 (our default), Qwen3.5-4B and MiniCPM5. Their contamination status is **[UV]**.

**What it means for us [OD]:**
1. **Treat every MATH-500, AMC or AIME-2024 score for a Qwen-family model as weak evidence of reasoning.** That includes vendor cards and the §1 papers built on Qwen2.5 or Qwen3 (Liu et al. 2502.06703, rStar-Math, most 1.5B RL papers). The "small beats big" literature leans heavily on exactly those sets.
2. **Post-training hides verbatim recall.** Qwen3-4B scores 5.2 against its base's 21.8, but a lower score does not prove the model is clean. Run the partial-prompt test on the **base** checkpoint (Qwen3.5-2B-Base, if published [UV]).
3. AIME 2025 was clean (0.00) for models trained before it existed. For 2026-trained models (Qwen3.5, MiniCPM5), AIME 2025 and possibly AIME 2026 may be in the training data [UV]. Vendor AIME-2026 claims (MiniCPM5-2B card: 86.5) are [AR] and cannot be checked.
4. **Our clean evaluation set should be generated, like RandomCalculation.** The app's own engines can produce unlimited fresh items with exact answers: formula targets, query-DSL targets, finance maths (amortisation, tax brackets) and date arithmetic. Seeds are drawn after the model's release, so the set cannot be contaminated. This is the evaluation gate's data source (GF.3.4).
5. **Every RL or fine-tuning ablation needs a random-reward control** (cross-file note for `rl-verifiable.md`). If random rewards recover more than about half of a gain, that gain is format or memorization, not reasoning.

### GF.3 Significance on 30-problem comparisons

Main source: Miller, *Adding Error Bars to Evals*, arXiv 2411.00640 (2024-11-01), §2–5 and App. B.
- The variance of a benchmark mean is `Var(μ̂) = (Var(x) + E[σ_i²]/K)/n` (between-question term plus within-question term). Resampling K only shrinks the second term.
- Paired comparison: `SE_paired = sqrt(SE_A² + SE_B² − 2·Cov)` (§4.2).
- Sample size (§5, Eq. 9): `n = (z_{α/2}+z_β)²·(ω² + σ_A²/K_A + σ_B²/K_B)/δ²`, with `ω² = Var(x_A)+Var(x_B)−2Cov(x_A,x_B)`.
- §3.3, "Don't touch the thermostat!": lowering temperature to cut variance can **raise** the irreducible variance or bias the estimate. Evaluate at the temperature you ship. [AR]

`benchmarks-honesty.md` §5.4 already has Wilson half-widths and McNemar sizes. This section adds the **population vs fixed-question** distinction, checks the TTC-specific claims, and gives sizes for our own decisions.

#### GF.3.1 Reproducing Miller, then the minimum detectable effect (MDE) for n = 30 [OD]

```
(z_0.025 + z_0.20)^2 = 7.849
Check Miller example 1: omega2=1/9, sigma2=0, delta=3 pp -> n = 969.0 (paper: ~969)
Check Miller example 2: n=198, omega2=1/9, sigma2=1/6, K=1: MDE = 13.3 pp (paper: K=1 13.2%, K=10 7.5%)
Check Miller example 2: n=198, omega2=1/9, sigma2=1/6, K=10: MDE = 7.6 pp (paper: K=1 13.2%, K=10 7.5%)

MDE (pp) at 80% power, alpha 0.05, paired, Miller's illustrative variances (omega2=1/9, sigma2=1/6):
  n      K=1    K=4    K=16   K=inf
     30   34.1   22.6   18.6   17.0
     60   24.1   15.9   13.1   12.1
    120   17.0   11.3    9.3    8.5
    198   13.3    8.8    7.2    6.6
    500    8.4    5.5    4.6    4.2
   1000    5.9    3.9    3.2    3.0
```

**Reading.** On one AIME year (n = 30), no number of seeds detects a difference below about **17 pp** for a claim about maths problems in general ("population" claim). Seeds tighten only the claim "on these 30 questions". This matches `benchmarks-honesty.md` ("cannot support any claim closer than about 15 pp") and Sober Look Takeaway 2. Pooling AIME 24 and 25 (n = 60) still leaves 12–24 pp.

#### GF.3.2 The specific TTC comparisons this file relies on [OD on AR/IR inputs]

```
AIME-25: 73.18 vs 68.33  diff +4.85 pp = +1.46 of 30 problems          (RSA vs budget-matched majority vote)
  fixed-question view (seed noise only; MV treated as exact): SE 1.10 pp, z +4.41, p 0.0000
  population view, near-binary per-question outcomes, Corr=0.5: SE 8.3 pp, z +0.58, p 0.559
  population view, near-binary per-question outcomes, Corr=0.7: SE 6.4 pp, z +0.75, p 0.451
  population view, near-binary per-question outcomes, Corr=0.9: SE 3.7 pp, z +1.30, p 0.193
HMMT-25: 47.55 vs 35.00  diff +12.55 pp = +3.76 of 30 problems
  fixed-question view (seed noise only; MV treated as exact): SE 0.50 pp, z +25.10, p 0.0000
  population view, near-binary per-question outcomes, Corr=0.5: SE 8.9 pp, z +1.41, p 0.159
  population view, near-binary per-question outcomes, Corr=0.7: SE 6.9 pp, z +1.82, p 0.070
  population view, near-binary per-question outcomes, Corr=0.9: SE 4.0 pp, z +3.13, p 0.002

AIME25 Nemotron-RR-1.5B 33.0 vs gpt-oss-20b 72.7: gap 39.7 pp = 11.9 problems; SE 11.8; 95% CI 16.5..62.9; z 3.36; p 0.0008
AIME25 R1-Distill-1.5B 22.3 vs gpt-oss-20b 72.7: gap 50.4 pp = 15.1 problems; SE 11.1; 95% CI 28.6..72.2; z 4.53; p 0.0000
AIME24 Nemotron-RR-1.5B 48.3 vs gpt-oss-20b 75.7: gap 27.4 pp = 8.2 problems; SE 12.0; 95% CI 3.8..51.0; z 2.28; p 0.0227
AIME25 R1-Distill-7B 39.0 vs gpt-oss-20b 72.7: gap 33.7 pp = 10.1 problems; SE 12.1; 95% CI 10.1..57.3; z 2.79; p 0.0052
```

**How to read these.**
- The "population view" assumes per-question outcomes are near-binary. That is a fair assumption once 160 generations are aggregated per question, and it makes Var(x) ≈ p(1−p). We had no per-question data, so the correlation between methods (Corr) is a sweep, not a measurement.
- The 1.5B-vs-20B rows are unpaired. Pairing with positive correlation would only make them **more** significant.

| Claim used in this file or its sources | Holds for "these 30 questions"? | Holds for maths in general? | Verdict |
|---|---|---|---|
| RSA beats budget-matched majority voting on AIME-25 (+4.85) | yes (seed SE 1.1) | **no** (p 0.19–0.56) | **Disputed / unresolved.** 1.46 problems' worth. |
| RSA beats majority voting on HMMT-25 (+12.55) | yes | only if Corr ≥ about 0.8 (p 0.002 at 0.9, 0.07 at 0.7) | plausible, not settled |
| A 2B ≈ or > a 20B on AIME (vendor cards, Liu et al.) | — | no (FC.2: all z < 1) | **noise** (already in FC) |
| A 1.5B < gpt-oss-20b on AIME-25 (same harness) | yes | **yes** (p ≈ 0.0008) | **robust:** a 40 pp gap is visible even at n = 30 |

#### GF.3.3 How many items our own TTC decisions need [OD]

Here ψ is the share of items on which two configurations disagree and σ² is the within-item sampling variance. With σ² = 0, Miller's formula gives 307 / 621 items at δ = 5 pp. That matches the McNemar sizes in `benchmarks-honesty.md` (312 / 626) as a cross-check.

```
  delta   psi   sigma2  K=1      K=4      K=16
     3pp  0.10   0.10    2609    1301     974
     3pp  0.20   0.10    3481    2173    1846
     5pp  0.10   0.10     935     464     346
     5pp  0.20   0.10    1248     778     660
    10pp  0.10   0.10     228     110      81
    10pp  0.20   0.10     307     189     159
  (sigma2 = 0 rows: 3pp 865/1737, 5pp 307/621, 10pp 71/150)
```

| Decision | Expected effect | Paired items needed (80% power) |
|---|---|---|
| L1 repair on vs off (FC.5 row 3: +1 to +5) | about 3–5 pp | **460–2,200** (K = 4). Generated items make this cheap. |
| Execution-equivalence voting k = 3 vs greedy (+3 to +8) | about 5 pp | **460–780** (K = 4) |
| Base model A vs B on an app suite | 10 pp to claim a "clear" winner | **110–190** (K = 4) |
| "Our 2B beats a zero-shot 20B on task X" | must show the sign of a ≥ 5 pp edge | **about 620–780** (K = 4, ψ about 0.2) |

#### GF.3.4 The evaluation gate (new precondition for every ledger row)

1. **Data.** Engine-generated items with fresh seeds (GF.2 point 4), plus a frozen hand-written set. Run the partial-prompt EM check on any public set used, on the base checkpoint.
2. **Protocol.** Paired design (same items, same seeds). K ≥ 4 at the shipped temperature (no temperature lowering, Miller §3.3). Pin the llama.cpp commit, GGUF hash, sampler settings, template, token cap and hardware tier (Sober Look §4.1).
3. **Statistics.** Paired difference with a cluster-robust SE when items share a template (Miller §2.2). State the MDE up front. A change ships only if its CI lower bound is above 0, or above a stated non-inferiority margin for speed-only changes.
4. **Report.** Per-item results are kept, so later comparisons can be paired.

### GF.4 Kinetics (Sadhukhan et al., arXiv 2506.05333, 2025-06-05) assumes large-batch serving

**Primary text (read).**
- §2 cost model: "In real serving scenarios, a large batch size will be used … The access to the model parameters will be amortized across requests in a batch; Figure 3 shows parameter access time is negligible when the batch size is large." Figure 3 uses batch 4K. The final cost `C_TTS` therefore has **no parameter-memory term**, only parameter FLOPs and KV-cache traffic [AR].
- §3.1 conclusions: a "critical size" of about 14B (7B for R1-Distill-Qwen), and "the effectiveness of smaller models is significantly overestimated" [AR].
- §3.2: "under the linear LP model, the cost of generating 8K tokens with a 14B model … is treated as equivalent to generating 24K tokens with a 4B model … However, under the L²D model, the same 14B@8K generation is only comparable in cost to a 4B@9K generation." [AR]
- **§6 Limitations (the authors' own words):** "our cost analysis assumes a cloud-based serving environment … In contrast, local deployment scenarios, such as those using ollama, often face limited VRAM where access to model parameters can dominate inference costs. Smaller models may be more appropriate in such settings, and our findings may not fully extend to these use cases." [AR]

**Re-derived for batch 1** [OD, `gap_arith.py` §C]:
- Model: bytes read per decoded token = Q4 weights (4.85 bpw) + f16 KV of the current context (+ DeltaNet state read/write for Qwen3.5).
- Prompt: 512 tokens.
- Parameter counts come from the downloaded `config.json` files.

```
  Qwen3-14B    params  14.77 B (config-derived)  KV 163840 B/token = 160 KiB  Q4 weights  8.95 GB
  Qwen3-4B     params   4.02 B (config-derived)  KV 147456 B/token = 144 KiB  Q4 weights  2.44 GB
  Qwen3-1.7B   params   1.72 B (config-derived)  KV 114688 B/token = 112 KiB  Q4 weights  1.04 GB
  MiniCPM5-2B  params   2.52 B (config-derived)  KV 43008 B/token = 42 KiB  Q4 weights  1.53 GB
  Qwen3.5-2B   text params  1.88 B (tied head 509 M = 27%), MTP block 61 M, KV 12288 B/token = 12 KiB, DeltaNet state 18.9 MB/seq
  Qwen3.5-4B   text params  4.20 B (tied head 636 M = 15%), MTP block 121 M, KV 32768 B/token = 32 KiB, DeltaNet state 50.3 MB/seq

  Budget = Qwen3-14B generating 8,192 tokens (prompt 512). Equivalent generation length for smaller models:
    Qwen3-4B     batch-1 model:  19,956 tokens   Kinetics KV-only model:     8,662 tokens
    Qwen3-1.7B   batch-1 model:  28,853 tokens   Kinetics KV-only model:     9,886 tokens
    MiniCPM5-2B  batch-1 model:  34,677 tokens   Kinetics KV-only model:    16,456 tokens
    Qwen3.5-2B   batch-1 model:  52,721 tokens   Kinetics KV-only model:    31,221 tokens
    Qwen3.5-4B   batch-1 model:  25,750 tokens   Kinetics KV-only model:    18,925 tokens
  share of 14B batch-1 bytes that are weights: 92%
```

**Reading.**
- **Our KV-only re-derivation reproduces Kinetics' own example:** 4B ≈ 8.7K tokens against their 9K, which also includes compute.
- **At batch 1, the same 14B@8K budget buys a 4B about 20K tokens and Qwen3.5-2B about 53K.** That is close to the "linear" view Kinetics rejects for servers.
- On our hardware the anti-small-model conclusion **does not transfer**.
- A 14B at Q4 (9.0 GB) also does not fit our 6 GB GPU or 8 GB laptop tiers at all.

**What survives.**
1. Kinetics' attention argument: KV traffic grows with length × KV-heads. That argument strongly favours **hybrid / linear-attention bases** for long thinking and parallel samples. Under the KV-only lens, Qwen3.5-2B gets 31K tokens per 14B@8K budget against 16K for dense MiniCPM5-2B and 10K for dense Qwen3-1.7B.
2. Its accuracy point: extra tokens cannot buy coverage a small model does not have. That matches §1.2 and FC.5.

**Ledger effect.** Kinetics was never in the ledger as a technique. Add "prefer ≥ 14B" as **rejected for on-device use**, and mark main-body §8 risk 11 ("Kinetics risk for dense models") **confirmed, with a reason**. FC.1 row 6 already marked the transfer [Cor]; the authors' own Limitations paragraph now settles it.

### GF.5 Every MTP draft token runs the full output layer

**Source check [verified from source, llama.cpp master `src/models/qwen35.cpp`, read 2026-12-15].**
- The Qwen3.5 MTP block is one dense full-attention decoder block plus `nextn.eh_proj` {2·n_embd, n_embd} (lines 131–137).
- The draft logits use `head_w = layer.nextn.shared_head_head ? … : model.output` (line 683). For the tied Qwen3.5-2B that is the **full 248,320 × 2,048 matrix on every drafted token**.
- The loader asserts a single MTP block (line 534).

**New: llama.cpp already supports a trimmed draft vocabulary for Qwen MTP (lines 40–46, 685–702).**
- When an MTP GGUF carries a `d2t` tensor, the draft model's `output` is created as {n_embd, n_vocab_out = |d2t|}. The loader logs "QWEN MTP using d2t draft-vocab trim".
- The trimmed logits are scattered back to the full vocabulary with `ggml_set_rows` into a tensor filled with −∞.
- The main model still verifies over the full vocabulary, so output is unchanged (lossless, as in EAGLE-3 and FR-Spec).

Whether any published Qwen3.5 MTP GGUF ships a `d2t` is **[UV]**. We would build one: frequency-rank tokens on app outputs plus general text, slice those rows of the tied embedding into a separate MTP GGUF, and add the `d2t` index tensor. The `-np > 1` restriction and the separate-file packaging are as in FC (Unsloth card; ggml-org `mtp-Qwen3.5-4B-Q8_0.gguf`, 815 MB [AR]). A Q8 head in a separate MTP file would raise the draft cost further [OD/UV].

**Supporting primary evidence: FR-Spec**, Zhao et al., arXiv 2502.14856 (v2 2025-03-11).
- §3.1: in EAGLE-2 drafting on Llama-3-8B (128K vocabulary), the LM head takes **49%** of drafting time, **62%** with softmax; the transformer layer takes 33% [AR].
- Table 1: trimming the draft vocabulary to 32K keeps acceptance length 3.89 → 3.63 (93.3%) with SlimPajama frequencies [AR].
- **App. A.2, Tables 7–8, Llama-3.2-1B on one RTX 3090** (drafting depth 3, 30 draft tokens, T = 0): EAGLE-2 **1.28×** → FR-Spec **1.59×**; a 32K vocabulary keeps 88.5% of acceptance length [AR]. This is the closest published analogue to our size class, but it is GPU and Llama, not CPU and Qwen3.5.

**Our numbers [OD, `gap_arith.py` §D].**
- The head is **27%** of a Q4 decode step (uniform 4.85 bpw) or **35%** with a Q6_K head. The MTP block adds about 3%.
- Verification needs logits at all k + 1 positions, so each verified token costs **1.37×** a prefill token in compute. The original §3.2 model left this out.
- Acceptance α is unknown for Qwen3.5 MTP, so it is swept. Trimming is assumed to cut α by ×0.95 (32K vocabulary) or ×0.92 (16K) [assumption, FR-Spec-like].

```
  uniform 4.85 bpw: head 308 MB of a 1141 MB step = 27%; MTP block 3.2%
     draft vocab 248320: draft cost per drafted token = 0.303 of a target step
     draft vocab  32768: draft cost per drafted token = 0.068 of a target step
     draft vocab  16384: draft cost per drafted token = 0.050 of a target step
  Verify compute: all k+1 positions need logits, so per-token verify FLOPs = 1.37x a prefill token (head included)
   cpu4_lo  a=0.60  full/32K/16K  k1: 1.23/1.47/1.48  k2: 1.15/1.54/1.55  k3: 0.92/1.25/1.26
   cpu4_lo  a=0.75  full/32K/16K  k1: 1.34/1.60/1.61  k2: 1.36/1.80/1.81  k3: 1.15/1.55/1.55
   cpu4_lo  a=0.85  full/32K/16K  k1: 1.42/1.69/1.70  k2: 1.51/2.00/2.00  k3: 1.34/1.79/1.78
   cpu4_hi  a=0.60  full/32K/16K  k1: 1.23/1.47/1.48  k2: 1.22/1.67/1.69  k3: 1.09/1.60/1.62
   cpu4_hi  a=0.75  full/32K/16K  k1: 1.34/1.60/1.61  k2: 1.44/1.95/1.97  k3: 1.36/1.99/2.00
   cpu4_hi  a=0.85  full/32K/16K  k1: 1.42/1.69/1.70  k2: 1.60/2.17/2.18  k3: 1.59/2.30/2.30
   gpu6gb   a=0.75  full/32K/16K  k1: 1.34/1.60/1.61  k2: 1.44/1.95/1.97  k3: 1.43/2.14/2.17
```

**Reading.**
- **Full head:** 1.15–1.6× at k = 1–2, and k = 3 can be *slower* than no speculation on the low CPU tier (0.92×). This confirms FC.5 row 7, slightly widened at the top.
- **With a 32K `d2t` head:** about **1.5–2.2× at k = 2** on CPU. k = 3 helps only on the high CPU tier with α ≥ 0.75. 16K buys almost nothing over 32K.
- On the 4B the head is only 15% of a step, so trimming matters less there.

**Domain angle [OD hypothesis, UV].** Formula, query-DSL and JSON tool-call outputs use a narrow token set, so an app-frequency trim could keep acceptance above FR-Spec's general-text figure. Pair it with `--spec-draft-p-min` (FC.4) so that low-confidence drafts stop early.

**Measure first** (adds to main-body §9):
1. α per task family for full-head MTP at k = 1, 2, 3 on the cpu4_lo tier.
2. The same with a 32K `d2t` GGUF.
3. Tokens/s and output equality (lossless check) at T = 0 and at T = shipped.

### GF.6 RSA: Venkatraman et al., *Recursive Self-Aggregation*, arXiv 2509.26626 (v1 2025-09; v2 2026-02-24, read)

**Method (§3, App. B).**
- Start with a population of N candidate solutions.
- At each of T steps, form N aggregation prompts, each with K randomly drawn candidates. The **same model** writes an improved solution from them.
- The final answer is drawn at random from the last population.
- No verifier and no second model are used (FC.3 item 11 already noted this).

**Table 1** (Qwen3-4B-Instruct-2507; N = 16, K = 4, T = 10, i.e. 160 generations; majority voting and rejection sampling budget-matched; 4 seeds except SuperGPQA with 1; response length 8,192; T = 1.0, top-p 1.0; vLLM) [AR]:

| Method | AIME-25 | HMMT-25 | LCB-v6 | RG Games | RG Cog+ARC | SuperGPQA |
|---|---|---|---|---|---|---|
| Reference (1 sample) | 43.91 | 27.17 | 49.63 | 53.88 | 42.31 | 41.85 |
| Rejection sampling | 48.23 | 32.76 | 50.90 | 56.41 | 45.11 | 46.18 |
| Self-refinement | 53.33 | 39.17 | 51.40 | 65.50 | 49.17 | 43.5 |
| Majority voting | 68.33 | 35.00 | – | 65.15 | 46.07 | **48.2** |
| RSA, T = 1 | 56.51 ± 3.06 | 36.15 ± 1.26 | 51.94 | 65.21 | 48.63 | 45.91 |
| **RSA** | **73.18 ± 2.20** | **47.55 ± 1.00** | **56.72 ± 0.65** | **68.98 ± 1.10** | **51.96 ± 2.24** | 47.39 |

Other findings:
- **§5.4 hyperparameters [AR]:** the largest gain is from K = 1 to K = 2, with "diminishing returns beyond K=3 … possibly because the model cannot effectively attend to very long contexts". Performance is monotone in T except RG Cognition + ARC after 5 steps. N sets the asymptote, and Pass@N predicts it.
- **§5.5 [AR]:** standard RL fine-tuning *hurts* RSA in 4 of 5 tasks. Aggregation-aware RL (RLOO, 300 steps) beats the reference in 4 of 5; AIME-25 is the outlier.
- **§5.1 [AR]:** Gemini 3 Flash on ARC-AGI-2 goes from 37.78 to 59.31.
- **Models tested (Table 2):** Qwen3-4B-Instruct-2507, Qwen3-30B-A3B-Instruct-2507, Qwen3-4B-Thinking-2507 (32,768 tokens), gpt-oss-20b medium (16,384), and NVIDIA-Nemotron-Nano-9B-v2 (hybrid SSM). **Nothing below 4B.** Effects at 1–2B are [UV].
- "Competitive with R1 / o3-mini (high)" is read off figures [UV].
- Independent reproduction: none found (search budget exhausted) [UV].

**Significance (GF.3.2).**
- The headline AIME-25 gain over budget-matched voting (+4.85 pp = 1.46 problems) holds only for those 30 questions (p 0.19–0.56 for the population). **Disputed / unresolved.**
- HMMT-25 (+12.55) is plausible.
- **Where RSA clearly adds something:** on tasks where majority voting does not apply (LCB-v6: +7.09 over the reference, with no voting row; open-ended outputs).
- On SuperGPQA, voting beats RSA (48.2 vs 47.39). It does not help knowledge recall, which matches §7.1.

**Cost on our tiers [OD, `gap_arith.py` §E].**
- Decode = N·T·L tokens. Aggregation prefill ≈ N·(T−1)·(q + K·L).
- "Ideal batched" uses the §3.5 roofline (N streams cost max(1, N·tg/pp)); real llama.cpp batching overhead is unmeasured [UV].

```
  paper 16/4/10, L=4K: 160 generations, decode 655,360 tokens, prefill 2,391,296 tokens, longest context 16,584
     cpu4_lo  sequential   1795.9 min   ideal 16-way batched   1128.4 min
     gpu6gb   sequential    129.2 min   ideal 16-way batched     26.8 min
  paper 16/4/10, L=8K cap: decode 1,310,720 tokens, prefill 4,750,592 tokens, longest context 32,968
     gpu6gb   sequential    258.0 min   ideal 16-way batched     53.2 min
  app 4/2/2, L=1K: 8 generations, decode 8,192 tokens, prefill 9,792 tokens, longest context 2,248
     cpu4_lo  sequential     15.0 min   ideal 4-way batched      6.7 min
     cpu4_hi  sequential      9.4 min   ideal 4-way batched      3.7 min
     m1_base  sequential      4.3 min   ideal 4-way batched      1.4 min
     gpu6gb   sequential      1.4 min   ideal 4-way batched      0.4 min
  KV for one aggregation context of 33,792 tokens (paper maximum), f16:
     Qwen3.5-2B    0.40 GiB per sequence; x16 population    6.5 GiB
     Qwen3.5-4B    1.08 GiB per sequence; x16 population   17.2 GiB
     MiniCPM5-2B   1.35 GiB per sequence; x16 population   21.7 GiB
     Qwen3-4B      4.64 GiB per sequence; x16 population   74.2 GiB
```

**Verdict.**
- RSA is the strongest same-model TTS method published to date [AR], but it is **not interactive on any of our tiers**. In the paper's configuration it is a 0.5–1 h GPU job per problem. Even a tiny version (N = 4, K = 2, T = 2, 1K tokens) takes 4–15 minutes on CPU.
- **Allowed use:** an opt-in **background** job on the GPU (or M-series) tier for open-ended plan or analysis outputs. That is where execution-equivalence voting (row 4) cannot apply. Small K (2–3) and short L, as §5.4 suggests.
- First run a 2B/4B ablation on our generated suite through the evaluation gate.
- **Training-side option:** aggregation-aware RL (§5.5) if RSA is ever shipped, because standard RL degrades it.

### GF.7 MiniCPM5-2B is dense: what that costs test-time compute

**Config [verified, HF `openbmb/MiniCPM5-2B` config.json and card, read 2026-12-15]:**
- `LlamaForCausalLM`, hidden 2048, **42 layers**, 16 Q heads / 2 KV heads, head_dim 128, intermediate 6144, vocab 130,560, untied embeddings.
- The card gives 2,516,756,480 parameters (1,981,982,720 non-embedding). Our config-derived count is 2.52 B, which matches.
- KV = 2 × 42 × 2 × 128 × 2 B = **43,008 B = 42 KiB/token**. Q4 weights ≈ **1.53 GB** (FC.1 already confirmed both).

**New arithmetic [OD, `gap_arith.py` §F]** (bandwidth-bound decode, so tokens/s ∝ 1/bytes):

```
  ctx   1024: MiniCPM5  1.57 GB/token, Qwen3.5-2B  1.19 GB/token -> MiniCPM5 decode   24% slower (bandwidth-bound)
  ctx   8192: MiniCPM5  1.88 GB/token, Qwen3.5-2B  1.28 GB/token -> MiniCPM5 decode   32% slower (bandwidth-bound)
  ctx  32768: MiniCPM5  2.93 GB/token, Qwen3.5-2B  1.58 GB/token -> MiniCPM5 decode   46% slower (bandwidth-bound)
  4 parallel samples x 2048 ctx: KV MiniCPM5    336 MiB vs Qwen3.5-2B    168 MiB (incl. recurrent state)
  8 parallel samples x 4096 ctx: KV MiniCPM5   1344 MiB vs Qwen3.5-2B    528 MiB (incl. recurrent state)
  16 parallel samples x 8192 ctx: KV MiniCPM5   5376 MiB vs Qwen3.5-2B   1824 MiB (incl. recurrent state)
```

"X% slower" means X% fewer tokens/s. The Qwen3.5 figures include reading and writing the DeltaNet recurrent state (18.9 MB per sequence, assumed f32 [UV dtype]).

**Implications [OD].**
- Every TTC lever that spends tokens costs more on MiniCPM5. That covers thinking, voting, RSA and long-context tool loops:
  - 24–46% lower decode speed as context grows;
  - 2–3× the KV memory for parallel samples;
  - 3.4× the KV per RSA aggregation context (1.35 vs 0.40 GiB).
- MiniCPM5 has no MTP. Its speculation path is the DSpark drafter. FC.4 notes llama.cpp's DSpark support is limited to Qwen3 backbones, so for MiniCPM5 it is **[UV]**.
- Its smaller, untied head (267 M) would make a draft head cheaper, if one existed.
- **This weighs against MiniCPM5 for TTC-heavy features, not against it as a model.** Its vendor scores are higher (AR, unverified, contamination unknown). The base decision belongs to `base-models-2026.md`, which should take these costs as inputs.

### GF.8 Changes to §7 "Can a 1–2B model beat 20B-class models here?"

| Claim | After gap-fill | Evidence |
|---|---|---|
| Competition maths (AIME/HMMT) | **No, and now with a significant same-harness gap.** 1.5B 33.0 vs 20B 72.7 on AIME-25 (p ≈ 0.0008). The 2026 2B models (Qwen3.5-2B, MiniCPM5-2B) have **no** independent same-harness numbers; vendor claims are [AR], possibly contaminated (GF.2), and need a harness check (GF.1, DeepScaleR −6.1 pp). | Sober Look Tables 3–4 [IR]; GF.3.2 [OD] |
| Maths via TTC at 4B | **Match, not beat, a single-sample 20B, at 100–300× compute.** Qwen3-4B-Instruct + RSA 73.18 vs gpt-oss-20b (medium) single sample 72.7 (different harnesses: 8K vs 32K tokens, vLLM vs LightEval). This takes 160 generations, about 0.66–1.3 M decoded tokens per problem. A fair comparison would give the 20B the same TTC, and the RSA paper ran gpt-oss-20b with RSA too. Not reachable on our CPU tier. | 2509.26626 Table 1 [AR]; 2504.07086 Table 4 [IR]; GF.6 [OD] |
| General knowledge (SuperGPQA-like) | **No.** TTC barely helps: RSA +5.5 and voting +6.4 over the reference, and both stay far below large models. Knowledge-capacity argument unchanged (FC.5). | 2509.26626 Table 1 [AR] |
| Narrow, engine-verified, in-domain tasks vs a zero-shot 20B | **Unchanged: plausibly yes.** Now it is falsifiable: the evaluation gate (GF.3.4), with about 620–780 paired, generated items (K = 4) to show a 5 pp edge, run on the shipped backend. No product copy until the CI lower bound is above 0. | GF.3.3 [OD] |

### GF.9 Ranked technique ledger after the gap-fill (supersedes FC.5 where they differ)

| # | Technique | Expected gain (1–2B, our tasks) | Evidence | Change vs FC.5 |
|---|---|---|---|---|
| G0 | **Evaluation gate**: generated, contamination-checked items; paired design; K ≥ 4 at the shipped temperature; pinned harness; stated MDE | Not a gain. It decides whether any row below is real. A 30-item set has an MDE of ≥ 17 pp. | Miller §3–5 [AR]; Sober Look §3–4 [AR/IR]; Wu §3–4 [AR]; GF.3 [OD] | **new; precondition for all rows** |
| 1 | Cached prefix / state snapshots | Removes seconds of CPU prefill per request | Sibling measurements | unchanged |
| 2 | Grammar-constrained output + jump-forward | Syntactic validity about 100% | CRANE [AR]; mechanical | unchanged |
| 3 | Engine check + one repair (L1) | +1 to +5 (OD) | Moderate at ≥ 15B; unknown at 1–2B | unchanged; **needs 460–2,200 paired items to confirm** |
| 4 | Execution-equivalence voting, k ≤ 3–4, adaptive stop | +3 to +8 where p > q | Strong at large sizes [AR] | unchanged; needs about 460–780 items |
| 5 | Confidence-gated abstention | Precision up, recall down | Moderate | unchanged |
| 6 | Adaptive thinking (no-think default, capped) | Short tasks about 0; plans maybe +5–15 | NoThinking / AdaptThink [AR] | cap **supported**: wrong answers run longer (Sober Look §5.1 [IR]) |
| 7 | MTP self-speculation | **Full head:** 1.15–1.6× (k = 1–2), k = 3 can be < 1× on CPU. **32K `d2t` draft head:** about 1.5–2.2× at k = 2 (CPU) | llama.cpp source (d2t supported) [verified]; FR-Spec 1B GPU 1.28× → 1.59× [AR]; GF.5 [OD] | **split.** Upgrade is conditional on building a `d2t` GGUF and measuring α (UV). |
| 8 | ngram-mod / prompt lookup, drafts ≤ 3–4 on CPU | Copy-heavy edits only | Docs; OD | unchanged |
| 9 | Short-m@k / ESC / DeepConf early stop | Same accuracy with 30–85% fewer tokens (large models) | Moderate [AR] + Sober Look §5.1 [IR] | **evidence up** (independent corroboration of the length signal) |
| 10 | Sleep-time pre-computation | About 5× less test-time compute on stateful tasks | Weak–moderate | unchanged |
| 11 | Block drafters (DSpark/DFlash) | CPU 1.16–2.6× | AR (GPU); Qwen3-backbone limit | unchanged; MiniCPM5 path [UV] |
| 12 | KV q8_0 | Memory −47% | Moderate | unchanged |
| 13 | RSA (background job, GPU/M tier, opt-in, open-ended outputs only) | AR at ≥ 4B: AIME-25 +29 over a single sample, but **+4.85 over budget-matched voting is not significant**; HMMT +12.6 plausible; code +7.1 over the reference. 1–2B: unknown. **Cost:** 27–53 min per problem (paper settings, 6 GB GPU, ideal batching); 4–15 min on CPU even for N = 4, K = 2, T = 2. | One group [AR], no reproduction found [UV] | **quantified.** Stays background; aggregation-aware RL noted as a training-side prerequisite. |
| 14 | ParaThinker-style parallel thinking | +2 to +4 vs majority voting | One paper, GPU | unchanged |
| 15 | PRM best-of-N / beam / DVTS | Not significant on AIME; needs a second model | AR, in-distribution PRMs | unchanged; **Qwen-family MATH-500 gains also contamination-suspect (Wu)** |
| 16 | MCTS (rStar-style) | — | AR, Qwen2.5-based (contamination-suspect) | not on device (unchanged) |
| 17 | Budget forcing ("Wait") | ≤ 0 at 2B | Weak | not recommended |
| 18 | Self-critique without engine feedback | ≤ 0 | Negative | not recommended |
| ✗ | "Prefer ≥ 14B; small models are overestimated" (Kinetics) | — | Batch-4K serving assumption; authors' Limitations exclude local use; at batch 1 a 14B@8K budget = Qwen3.5-2B@53K tokens, and 14B Q4 (9 GB) does not fit our tiers | **rejected for on-device use** (its attention-cost point is kept as support for a hybrid base) |

### GF.10 New unverified items

| Item | Why it matters | How to verify |
|---|---|---|
| Qwen3.5-2B / 4B and MiniCPM5-2B contamination on MATH-500, AMC, AIME-24/25/26 | Vendor maths claims and every Qwen-based TTC paper | Wu-style 40/60/80% partial-prompt EM on base checkpoints |
| Qwen3.5 MTP acceptance α per task family; any published `d2t` GGUF | MTP speed-up 1.15× vs 2.2× | llama.cpp at cpu4_lo, k = 1–3, full head vs 32K `d2t` |
| Effect of draft-vocabulary trimming on acceptance for app outputs (×0.95 assumed) | Row 7 upgrade | Token-frequency coverage of app outputs; measure acceptance |
| DeltaNet recurrent-state dtype in llama.cpp (f32 assumed) and its per-token traffic | GF.4/GF.7 hybrid advantage (minor) | Read `llama-memory-recurrent` code; profile |
| RSA at 1–2B; independent RSA reproduction; "competitive with R1 / o3-mini" (read off figures) | Row 13 | Small ablation on the generated suite; literature check when search budget allows |
| Real llama.cpp batched-decode efficiency for N = 4–16 streams on CPU and 6 GB GPU | RSA, voting and parallel-sample timings use an ideal roofline | Measure tokens/s at B = 1, 2, 4, 8, 16 |
| DSpark on a MiniCPM5 backbone in llama.cpp | GF.7 speculation path | Read `docs/speculative.md` and source at the time of decision |

### GF.11 Sources for the gap-fill

All read 2026-12-15 unless stated otherwise.
- **GF-S1.** Hochlehnert et al. *A Sober Look at Progress in Language Model Reasoning: Pitfalls and Paths to Reproducibility.* arXiv 2504.07086 v2 (2025-10-06; v1 2025-04). Used: §3.2–3.4, §4.1–4.3, §5.1–5.3, Tables 2–4, App. C.
- **GF-S2.** M. Wu et al. *Reasoning or Memorization? Unreliable Results of Reinforcement Learning Due to Data Contamination.* arXiv 2507.10532 v3 (2025-12-17; v1 2025-07). Used: §3.2, §4.1–4.4, Tables 2 and 9, App. B, D, E.
- **GF-S3.** Miller. *Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations.* arXiv 2411.00640 (2024-11-01). Used: §2–5 (Eq. 9–10, §3.3), App. B.
- **GF-S4.** Sadhukhan et al. *Kinetics: Rethinking Test-Time Scaling Laws.* arXiv 2506.05333 (2025-06-05). Used: §2 cost model (batch assumption), §3.1–3.2 (critical size; 14B@8K ≈ 4B@9K), §6 Limitations.
- **GF-S5.** Venkatraman et al. (Mila). *Recursive Self-Aggregation Unlocks Deep Thinking in Large Language Models.* arXiv 2509.26626 v2 (2026-02-24; v1 2025-09). Used: §3, §5.1–5.5, Table 1, Table 2 (models), App. B, D.
- **GF-S6.** W. Zhao et al. *FR-Spec: Accelerating Large-Vocabulary Language Models via Frequency-Ranked Speculative Sampling.* arXiv 2502.14856 v2 (2025-03-11). Used: §3.1 (49% / 62%), Table 1, App. A.2 (Tables 7–8, Llama-3.2-1B, RTX 3090).
- **GF-S7.** llama.cpp master, `src/models/qwen35.cpp` (raw.githubusercontent.com, 706 lines). Used: lines 40–54 (`d2t` load, trimmed `output`), 131–137 (NextN tensors), 534 (single MTP block), 683–702 (draft head selection, −∞ scatter).
- **GF-S8.** HF `config.json`: `Qwen/Qwen3.5-2B`, `Qwen/Qwen3.5-4B`, `Qwen/Qwen3-1.7B`, `Qwen/Qwen3-4B`, `Qwen/Qwen3-14B`, `openbmb/MiniCPM5-2B`. Also the MiniCPM5-2B model card (parameter counts, "dense 2B Transformer", AIME 2025/2026 86.5 [AR]).
- **GF-S9.** Sibling files (read-only cross-checks): `benchmarks-honesty.md` §5.4 (Wilson and McNemar sizes, 30-item conclusion); `evaluation.md` (cluster bootstrap, cites 2411.00640).
- **GF-S10.** Arithmetic: `work-test-time-compute/scripts/gap_arith.py`, run with `nice -n 19 python3 -I scripts/gap_arith.py gap_dl` (standard library only). Full output in `work-test-time-compute/gap_arith_out.txt`.
