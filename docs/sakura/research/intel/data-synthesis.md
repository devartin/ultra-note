# Data as an intelligence multiplier: synthesis, selection and curriculum for a 1–2B on-device model

Dimension: **data-synthesis**. Written 2026-12-15. Scope: how much capability we can buy for the inline tier (~0.3–1.5B) and the agent tier (~1–4B, default ~2B) through data alone. This covers selection, synthetic and procedural generation, mid-training, decontamination and licences. Companion files, which this one builds on and does not repeat:

- `../training.md`: in-domain pipeline §4, public tool-data licences §3, teachers §5, compute and prices §8.
- `distillation.md`: on-policy distillation, capacity, budget tiers.
- `rl-verifiable.md`: RLVR and the Rust engines as an RL environment.
- `architecture-capacity.md`.

**Evidence labels.**

| Label | Meaning |
|---|---|
| **AR** | Authors report. Numbers are copied from the paper; the table or section is named. |
| **IR** | Independently reproduced by a different group. Cited. |
| **OD** | Our derivation. The arithmetic is shown in §A, from a Python script run here with `nice -n 19 python3 -I`. |
| **UV** | Unverified. An assumption or a vendor claim not re-checked here. |

The arXiv id gives the month of first posting (YYMM). Results that are disputed or only partly replicated are flagged inline.

**How this was researched.**

- The shared WebSearch budget ran out partway through. Literature was then found through the arXiv API (date-filtered queries), the Hugging Face dataset API and direct fetches of arXiv HTML and HF paper pages.
- About 90 papers were downloaded (8.8 MB, deleted after use). Only some were read in full. Many 2026 papers were read at abstract plus main-result level, and the source list marks which.
- All searches were generic. The repository was read but not modified.

---

## 0. Bottom line

1. **At 1–2B, data quality and data targeting are the largest levers we control, but they buy coverage of a distribution, not general capacity.**
   - In favour (AR): Phi-1 (1.3B) reached 50.6% on HumanEval against 41.5% for the 15.5B StarCoder-prompted.
   - The catch (AR): on the 93 HumanEval problems with no close match in its synthetic exercises, phi-1 scored 26.9% against StarCoder's 29.0% (2306.11644 Table 3, τ=0.95).
   - Synthetic-heavy training also costs knowledge (AR): Phi-4's 13B synthetic-only ablation lost 14.8 points on TriviaQA (2412.08905 Table 3).
2. **Our single best data asset is procedurally generated tasks, produced by our own Rust engines with exact ground truth.**
   - The relevant engines are emp-store query/aggregation, emp-sheets parse/print/eval/lint, emp-finance, nlp_dates and the lifeapps sample generators.
   - This data is unlimited, licence-clean, decontaminable by construction and checkable by re-execution.
   - It is the one regime where the literature shows small models reaching or beating much larger general models: Phi-1 on covered problems; rStar-Math 1.5B with search; SynSQL/OmniSQL; the 1.7B arithmetic SFT at +13.0 points on GSM8K. All AR (§2, §3).
   - Sizing (OD, §3.5): about 197k positive instances plus about 93k negatives, roughly 300M tokens. The pool is regenerable at will.
3. **Do not pretrain. Do not rely on tiny curated SFT.**
   - Pretraining SmolLM2-1.7B on 11T tokens cost about 1e23 FLOPs, roughly $250k (AR, 2502.02737 §1).
   - LIMO-style 817-sample SFT gives a 3B model 2.5 on AIME24, against 63.3 at 32B (AR, 2502.03387).
   - LIMR reports that LIMO/s1-style SFT "significantly underperforms at 7B" (AR, 2502.11886).
   - At 1–2B, scale of verified data beats curation of a handful of examples.
4. **Mid-training works on base models.** It is not yet proven for our path, which post-trains a vendor instruct checkpoint.
   - PRISM: about 27B high-quality tokens gives +15 to +40 on math across 3–24B models, and RL only works after it (AR, 2603.17074).
   - MidTool: a 20.3B-token tool-use mid-training mix lifts BFCL multi-turn by more than 10 points at 4B (AR, 2608.20314).
   - All of these start from base models.
   - **Verdict for v1:** post-training only (SFT plus RLVR on engine-verified data).
   - **v1.1 experiment:** a 2–5B-token domain anneal with 50–65% replay on the base checkpoint, then our full post-training on top. Compute is about $70–$420 (OD, §A.3). Adopt it only if it beats v1 by more than the eval confidence interval and loses under 1 point on general regressions.
5. **Self-play is not our engine.**
   - With exact verifiers, our generator is a strictly gated proposer. "Survive or Collapse" finds a strict data gate is sufficient for self-play stability under every reward variant tested (AR, 2605.22217).
   - Ungrounded self-play degrades: R-Zero pseudo-label accuracy fell from 79.0% to 63.0% over three iterations (AR, 2508.05004).
   - Self-play gains shrink with model size: Absolute Zero gains +5.7 / +10.2 / +13.2 at 3B / 7B / 14B (AR, 2505.03335).
6. **Verification is not magic for free-text reasoning traces, but it is mandatory for actions.**
   - OpenThoughts ran more than 1,000 ablations and found that no verification or answer-filtering method "gave significant performance improvements" for reasoning SFT (AR, 2506.04178 §key findings).
   - For tool calls, an unverified label is simply a wrong action. So we verify every action sample by re-execution, and we do not spend effort filtering chain-of-thought text.
7. **Decontamination must be semantic, not n-gram.**
   - Rephrased test items evade n-gram and embedding checks and let a 13B reach GPT-4-level scores (AR, 2311.04850).
   - Semantic duplicates raise held-out benchmark accuracy by 10–11 points at realistic rates and up to 22 points in controlled tests, mostly without transfer (AR, 2602.12413, 2026).
   - Because our eval and training data come from the same generator, we must split by template family, world seed and paraphrase family, and keep a human-written eval set that never touches the generator.
8. **Licences.**
   - Clean: our own procedural data; Cosmopedia (Apache-2.0, generated by Mixtral); DCLM-baseline (CC-BY-4.0); OpenThoughts3 (Apache-2.0, QwQ-32B traces); smoltalk2 new subsets (Apache-2.0, Qwen3/DeepSeek generated); When2Call and xLAM-60k (CC-BY-4.0).
   - Exclude: anything generated by Llama 3 (clause forbids improving other LLMs), e.g. Magpie-Pro-300K. Also anything generated by Llama 3.1 that would force "Llama" into our model name, e.g. OpenMathInstruct-2.
   - Ask counsel: FineWeb-Edu, FineMath and Stack-Edu were *selected* by classifiers trained on Llama-3/3.1-70B annotations. NVIDIA excluded the FineWeb-Edu classifier "for license issue" (AR, 2412.02595).
   - NVIDIA Nemotron-CC data is gated under an internal-training-only agreement that either party can end on 30 days' notice, after which the data must be deleted (read here, §5.3).
9. **Expected gains** (OD, wide ranges; §6.6):
   - In-domain agent task success: +25 to +45 points over the prompted base from engine-verified SFT data, plus +3 to +8 from RL on the same generator.
   - General reasoning: 0 to +3 from data choices alone.
   - Forgetting is a real risk: −1 to −5 general points if replay is skipped.
10. **Can 1–2B beat 20B here?**
    - Yes, on our closed, enumerable, verifiable in-harness tasks, against an *untuned* general 20B.
    - No on raw intelligence, knowledge or novel compositions. Knowledge capacity is about 10.6 times smaller (OD), and data gains are shallow outside the covered distribution.
    - A 20B fine-tuned on the same data would beat our 2B. See §8.

---

## 1. Quality over quantity at small scale

### 1.1 What the evidence says

| Study (date) | Scale | Intervention | Result (setting) | Label |
|---|---|---|---|---|
| Phi-1 (2306.11644, Jun 2023) | 1.3B, ~7B unique tokens (6B filtered web + <1B GPT-3.5 textbooks + ~180M exercises), ~8 passes | "textbook quality" filtered + synthetic | HumanEval 50.6% pass@1, MBPP 55.5% | AR |
| Phi-1 contamination study (same, Table 3) | retrain on pruned exercises | removed exercises with AST match to HumanEval at τ | τ=0.95: total stays 50.6%. τ=0.9/0.8: total 45.1% (−5.5). StarCoder-prompted 41.5% | AR |
| Phi-4 (2412.08905, Dec 2024) | 14B | mix (Table 5): web 15% (1.3T unique, 1.2 epochs), web rewrites 15% (290B, 5.2 ep), synthetic 40% (290B, 13.8 ep), code 20%, acquired 10% | 12 epochs of synthetic beat 4 epochs plus more web on MMLU. Exceeds teacher GPT-4o on GPQA and MATH | AR |
| Phi-4 synthetic-only ablation (Table 3) | 13B vs phi-3-medium | 100% synthetic | MMLU +0.8, MMLU-Pro +4.0, GSM8K +2.2, HumanEval +12.1, MATH +4.9, **TriviaQA −14.8** (−7.7 with web rewrites) | AR |
| Phi-4-mini (2503.01743, Mar 2025) | 3.8B, 5T tokens | better quality classifier, reuses Phi-4 synthetic data, rejection-sampled CoT, more function-calling data | strong for size (see distillation.md for numbers) | AR |
| SmolLM2 (2502.02737, Feb 2025) | 1.7B, 11T tokens (~2 epochs) | 60/40 FineWeb-Edu/DCLM; staged mixes; decay = last 10% with math 14%, Stack-Edu 24% | FineMath4+ (10B tokens) gives 2× GSM8K and 6× MATH vs InfiMM-WebMath in annealing ablations. Infi-WebMath4+ plateaus after ~80B tokens (~10 epochs) | AR (table values are images; qualitative claims from §3–4) |
| SmolLM3 (HF blog, Jul 2025) | 3B, 11.2T tokens, 3 stages | math/code upsampled in stages 2–3; 35B-token reasoning mid-training (140B seen); SFT 1.8B tokens (1B non-reasoning, 0.8B reasoning, Qwen3-32B traces) | reasoning mid-training hurt RULER. Merge 0.9 APO soup + 0.1 mid-training checkpoint restored 128k | AR |
| DCLM (2406.11794, Jun 2024) | 1B-1x / 7B-1x | quality filters compared | 1B Core: fastText OH-2.5+ELI5 30.2 vs RefinedWeb 27.5, AskLLM 28.6, perplexity 29.0, PageRank 26.1. 7B Core: top-10% 41.0 vs Wikipedia-ref 35.7. 7B on 2.6T tokens reaches MMLU 64 | AR |
| Nemotron-CC (2412.02595, Dec 2024) | 8B, 1T tokens | classifier ensemble + LLM rephrasing of low-quality docs (Mistral NeMo 12B, 1.8T synthetic tokens) | HQ subset +5.6 MMLU over DCLM. Rephrasing LQ data +1.50 average. Full 6.3T matches DCLM with 4× more unique real tokens | AR |
| WRAP (2401.16380, Jan 2024) | small LMs (sizes not re-checked) | rephrase web into Wikipedia / QA styles | ~3× faster pretraining; Qwen-1.8B is an adequate rephraser; real data still needed for noise robustness | AR |
| BeyondWeb (2508.10975, Aug 2025) | 3B / 8B | targeted rephrasing | +5.1 points over Cosmopedia, +2.6 over Nemotron-Synth (14-benchmark average). A 3B at 180B tokens beats an 8B trained on Cosmopedia. "No silver bullet" | AR |
| ReWire (2506.04689, Jun 2025) | 1B/3B/7B | rewrite *discarded* low-quality docs with reasoning-guided prompts | +1.0 / +1.3 / +2.5 points (22 tasks); beats 2× web data. 82% of mixed-in synthetic text comes from documents that would have been discarded | AR |
| FinePhrase (2604.13977, Apr 2026) | >1T tokens generated, 486B kept | prompt formats × generator size | structured formats (table, math, FAQ, tutorial) win. **Generator size above ~1B gives no benefit** except for a complex prompt. A SmolLM2-1.7B generator is up to 30× cheaper; table prompt took 8 GPU-days vs >15 GPU-months for a 27B guided rewrite | AR |
| Book-level synthetic textbooks (2607.28109, Jul 2026) | mid-training mix, 8B | 686K generated books (32B tokens), organised by table of contents | +1.09 average over natural books. Book packaging alone +1.02; beats per-document rephrase by +1.17 | AR (abstract + §4 read) |
| Synthetic Bootstrapped Pretraining (2509.15248, Sep 2025) | 3B/6B, up to 1T tokens | learn inter-document relations, synthesise | up to 60% of the gain of an oracle with 20× more unique data | AR |
| SynthLLM (2503.19551, Mar 2025) | math domain | concept-graph recombination | rectified scaling law; **gains diminish near 300B tokens**; 3B peaks at 4T, 8B at 1T | AR |
| Procedural pretraining (2601.21725, Jan 2026) | up to 1.3B | front-load formal-language / algorithmic data | 0.1% procedural data beats C4/code/math baselines. Same loss with 55% / 67% / 86% of the data. Needle recall 10% → 98% after Dyck pretraining | AR |
| Front-loading reasoning (2510.03264, Oct 2025) | 8B pretrained to 1T tokens | reasoning data in pretraining vs SFT | +19% average from pretraining inclusion, "cannot be fully replicated by later-stage SFT". Pretraining favours diversity (+11%), SFT favours quality (+15%). **Naively scaling SFT data can wash away the early gains** | AR |
| MiniCPM4 (2506.07900, Jun 2025) | 0.5B / 8B | UltraClean filtering + UltraChat v2 SFT | "satisfactory performance" with 8T tokens | AR |

### 1.2 Counter-evidence and limits

- **Coverage, not general skill.**
  - Phi-1's original model is no better than StarCoder on non-covered problems: 26.9 vs 29.0 at τ=0.95 (AR, 2306.11644 Table 3).
  - All models in that study score lower on the non-similar subset, so "similar" problems are also easier ones. The authors' own reading is that the boost is not due to contamination, and the retrained model holds 45.1–50.6% total.
  - Both readings fit the data. Synthetic data that matches the target distribution yields large gains there and little elsewhere.
- **Overfitting to a benchmark's style is measurable.**
  - GSM1k, a fresh GSM8K-style set, showed drops of up to 8 points (AR).
  - The Phi and Mistral families showed systematic gaps across sizes (AR, 2405.00332 Fig. 1).
  - Memorisation probability correlates with the gap (r² = 0.36).
- **Knowledge loss under synthetic-heavy mixes.** Phi-4 synthetic-only lost 14.8 TriviaQA points (AR). Knowledge needs real, diverse text.
- **Augmentation is required for knowledge to become extractable.** Physics of LMs 3.1 found that facts seen without paraphrase or shuffling augmentation during pretraining can be memorised but extracted at 0%, regardless of later instruction tuning (AR, 2309.14316 abstract).
  - This is a direct argument for **paraphrase diversity** in our procedural data (§3.4).
- **Synthetic scaling saturates.** Gains diminish near 300B synthetic tokens (AR, 2503.19551). BeyondWeb's "no silver bullet" (AR).
- **Theory warns that synthetic contamination of a corpus can break scaling.** "Strong model collapse": even 1% synthetic data can stop larger training sets from helping in a regression setting. Larger models can amplify collapse below the interpolation threshold and mitigate it above (AR, 2410.04840, theoretical plus small experiments).
  - This is a regime result (supervised regression with label noise from a fitted model). It does not contradict the empirical successes above, which use filtered or verified synthetic data mixed with real data.

### 1.3 Mid-training and annealing: the strongest evidence for small models

| Study | Finding | Label |
|---|---|---|
| Llama 3 (2407.21783 §3.1.3) | Annealing on GSM8K/MATH train data improved the 8B by 24.0% and 6.4% on the validation sets, with negligible gain at 405B. Small models benefit most from in-domain annealing. Annealing is also used to *judge* new data (50%-trained 8B, 40B tokens, 30% new data) | AR |
| Spark Joy / domain upsampling (2406.03476) | Upsample domain data in the last 10–20% of training: up to +6.90 MMLU, +8.26 GSM8K, +6.17 HumanEval (7B, 1T tokens) | AR |
| OLMo 2 (2501.00656) | Mid-training is 5–10% of FLOPs. 19 microanneals totalling 130B tokens; effects visible with <10B tokens. GSM* 28.5 → 63.5 with a 35/65 math/DCLM mix (~200M math tokens) vs 61 at 10/90. Duplicating math data 2× gives 66 and 4× gives 65. **Code-form TinyGSM hurt; a natural-language rewrite (MIND) helped.** Souping 3×50B anneals | AR |
| PRISM (2603.17074, Mar 2026) | 7 base models, 3–24B. ~27B mid-training tokens: +15 to +40 math, +5 to +12 code, +6 to +13 GPQA-Diamond. Macro-average 12 → 29–42 after RL. RL on raw base models leaves AIME near 0. **Data composition matters at mid-training (science data unlocks +17 to +28 GPQA in RL); the RL mix changes <2 points.** Mid-training changes >90% of weights; RL changes ~5% | AR (abstract + §1) |
| MidTool (2608.20314, Aug 2026) | Qwen3-4B/8B-**Base** mid-trained on MidTool-Mix: 20.3B tokens, 11.22M samples; web 42%, code 26%, PDF 23%, native agentic trajectories 9%. Then SFT ± RL. BFCLv3 multi-turn average >10 points over SFT-only at 4B; gains on τ²-Bench and MCP-Universe | AR |
| OctoThinker (2506.20512) | Math mid-training quality (MegaMath-Web-Pro-Max) determines Llama-3.2-3B's RL scalability | AR |
| Interplay of pre-, mid-training and RL (2512.07783, Dec 2025) | Controlled synthetic tasks. RL produces real pass@128 gains only when (a) pretraining leaves headroom and (b) RL data sits at the "edge of competence". Mid-training beats RL-only at fixed compute. Process rewards reduce hacking | AR |
| Self-generated mid-training data (2605.08472, May 2026) | Several correct solution variants per question (Pólya-style approaches), fine-tuned before RL. Consistent RL gains on math and OOD tasks | AR (abstract) |
| KD during mid-training (2609.01532, Sep 2026) | Forward-KL distillation in mid-training **slows factual-recall acquisition** while still helping reasoning. "Switch Distillation" (distil only on teacher-confident tokens) reaches 1.61–1.71× NTP reasoning and keeps 96.7–96.8% of recall | AR |

### 1.4 Small curated SFT (LIMA, LIMO, s1) does not transfer to 1–2B

- LIMA: 65B, 1,000 examples, the "superficial alignment hypothesis" (AR, 2305.11206).
- LIMO: Qwen2.5-32B with 817 samples reaches AIME24 63.3 and MATH500 95.6. It fails at small size and with weak backbones (AR, 2502.03387):
  - **3B: 2.5** on AIME24; 72B: 68.3.
  - Qwen1.5 backbone: 9.2.
  - Training on NuminaMath-100k scored 32.3, *below* the 49.9 base. OpenThoughts-114k scored 58.3.
- s1 (2501.19393 Table 2, AIME24 / MATH500 / GPQA with budget forcing, AR):

  | Data | AIME24 | MATH500 | GPQA |
  |---|---|---|---|
  | 1K-random | 36.7 | 90.6 | 52.0 |
  | 1K-diverse | 26.7 | 91.2 | 54.6 |
  | 1K-longest | 33.3 | 90.4 | 59.6 |
  | 59K-full | 53.3 | 92.8 | 58.1 |
  | s1K | 50.0 | 93.0 | 57.6 |

  - AIME has 30 problems, so one problem is 3.33 points (OD).
  - The authors' own paired-bootstrap CI for 59K-full vs s1K spans [−13%, +20%]. The headline differences sit inside noise.
- LIMR: 1,389 RL samples match 8,523. But "LIMO and s1 ... significantly underperforms at 7B-scale through SFT" (AR, 2502.11886 abstract).
- Phi-4-mini-reasoning (3.8B): tiny-data LIMO/s1 SFT dropped AIME24 from 10.0 to 6.7 / 3.0 (AR, 2504.21233 Table 1; already in distillation.md ledger #17).
- OpenThoughts (2506.04178): **sampling 16 answers per question** is an effective scale lever. QwQ-32B is a better teacher than DeepSeek-R1 despite lower benchmark scores. No verification or filter gave significant gains (AR).
- **Conclusion (OD):** at 1–2B, many diverse verified examples beat a few hand-picked ones. Curation should decide *what to cover*, not shrink the set to 1k.

### 1.5 Data selection that does work

| Method | Evidence | Fit for us |
|---|---|---|
| Model-based quality classifier (fastText / small encoder) | DCLM: fastText OH-2.5+ELI5 beats AskLLM, perplexity, PageRank and SemDedup at 1B (30.2 vs 26.1–29.0 Core). AskLLM correlates with human judgement but filters worse (AR, 2406.11794 Table 4) | Only for general replay text. Train our own classifier on Apache/MIT teacher labels to avoid the Llama-annotation chain (§5.3) |
| Gradient-based selection (LESS) | 5% subsets beat random by 2–5 points. Llama-2-7B MMLU: LESS 50.2 vs Full 51.6 (below full), BBH 41.5 vs 43.2 (below full), TydiQA 56.2 vs 54.0. Mistral-7B LESS beats full on all three. BM25, DSIR and RDS are worse (AR, 2402.04333 Tables 2–3) | Medium value: selecting a public general-SFT replay subset aimed at our eval. Mixed results vs full data |
| Token-level selection (Rho-1) | CPT on 15B OpenWebMath with reference-model-scored tokens: up to +30% few-shot on 9 math tasks. Rho-1-1B reaches 40.6% MATH after FT (AR, 2404.07965) | Plausible for a domain anneal; untested on tool data |
| Complexity × quality × diversity scoring (Deita) | 6K selected samples competitive with much larger sets at 7–13B (AR, 2312.15685) | Low: our data is generated to quota, not mined |
| Difficulty / learnability filtering for RL | Balanced online filtering to intermediate accuracy: +10% AIME and +4% average (AR, 2504.03380). Edge-of-competence data is needed for RL to add pass@k capability (AR, 2512.07783). Grounded teacher curricula (SOAR) beat intrinsic self-play rewards on 0/128-success problems (AR, 2601.18778) | **High.** Our generator has difficulty knobs, so we can hold the RL pool at 20–80% pass rate |
| Budgeted sampling (THRIFTY, 2611.27436, Nov 2026) | Thompson-sampling bandit for generation budget: up to 22% more *distinct* correct trajectories per token than uniform sampling (AR) | Medium: spending teacher budget on hard chains |
| Lineage-aware source attribution (ATLAS, 2605.26971, May 2026) | Traced 99.7% of 1.45M RLVR instances to 20 atomic sources. Most "new" RLVR sets are variants of the same upstream sets, many with contamination risk (AR) | **Use for any public data we add**: dedupe by upstream source, not dataset name |

### 1.6 What this means for us (OD)

- General ability comes from the vendor base. We cannot afford to improve it through pretraining data, and small-data curation at 2B does not work.
- What data can do: (1) teach the in-domain distribution exhaustively, (2) protect general ability with replay, (3) shape RL with edge-of-competence tasks.
- Use structured, natural-language formats for any procedural *text*: tables, worked examples, FAQs.
  - OLMo 2 found code-form math data hurt and natural-language rewrites helped.
  - FinePhrase found structured formats win.
- A ~1–2B rephraser is enough for paraphrase (FinePhrase), which keeps generation cheap.

---

## 2. Verified synthetic data, self-improvement and self-play

### 2.1 Generators with verifiers

| System | Mechanism | Key numbers | Label | Lesson for us |
|---|---|---|---|---|
| STaR (2203.14465) | generate rationale; keep if answer correct; "rationalise" failures with the answer as a hint | GPT-J 6B CommonsenseQA 72.5% vs 73.0% for a 30× larger fine-tuned GPT-3. Without rationalisation the loop stalls | AR | Keep hinted re-generation for hard cases |
| ReST-EM (2312.06585) | EM: sample (32/problem MATH, 64/problem APPS), filter by verifier, fine-tune | beats human-data SFT on PaLM 2. Most test gain in iteration 1. APPS regresses in later iterations; train-test gap grows | AR | **1–2 iterations, not more**. Refresh with new tasks, not the same pool |
| rStar-Math (2501.04519) | MCTS with code-verified steps + 7B process preference model, 4 rounds, 747k problems | Qwen2.5-Math-1.5B rStar: MATH 87.8 / AIME 46.7 (64 trajectories, 7B PPM; Table 1 gives MATH 88.6). Same 1.5B base, System 1: 51.2 / 0.0. Instruct + 72B ORM: 83.4 / 20.0 | AR | Small-model headline numbers rely on ~8.5B total parameters at test time and 64× sampling. Not a like-for-like 1.5B result |
| OpenThoughts3 (2506.04178) | question sourcing, mixing, filtering, 16 samples/question, QwQ-32B teacher | OpenThinker3-7B best open-data 7B. No verification filter helped significantly | AR | For CoT text, scale and teacher choice beat filtering |
| Reasoning Gym (2505.24760) | >100 procedural generators + verifiers with difficulty knobs | infinite data at adjustable complexity; used for RLVR | AR | Template for our generator API |
| SynSQL-2.5M / OmniSQL (2503.02240) | synthetic DBs (16,583) → SQL → NL question → CoT, all with execution | 2,544,390 samples. OmniSQL 7B/14B/32B match or beat leading closed LLMs on 9 text-to-SQL sets | AR | Closest public analogue to our QuerySpec task. Shows procedural DB generation scales |
| Arithmetic SLM (2607.18266, Jul 2026) | 21,250 GSM8K-variant problems with structured traces and distractors, LoRA on Apple M4 | Qwen3-1.7B GSM8K 53.5 → 66.5; Qwen3-0.6B 36.5 → 49.1 (4-shot exact match). MultiArith 98.9, SVAMP 73.0 | AR. Single small study; variants derived from GSM8K problems (which split seeded the variants was not verified here); **generator was GPT-5-mini, whose terms bar competing-model training, so not reusable by us** | Gains of +13 points at 0.6–1.7B from about 21k structured examples are realistic |
| SQuaD-SQL (2607.08161) / workload SFT (2612.20252) | SLM text-to-SQL via LLM-generated data | WikiSQL execution accuracy 86.9% (AR). Enterprise workload SFT on SLMs matches few-shot ICL with an LLM at lower latency (AR) | AR | Domain SFT of SLMs on a closed schema works |

### 2.2 Self-play and self-generated curricula

| System | Result | Failure dynamics | Label |
|---|---|---|---|
| Absolute Zero (2505.03335) | Python-executor-verified self-proposed tasks, no human data | gains scale with size (coder bases): **3B +5.7, 7B +10.2, 14B +13.2**. "Uh-oh moment": safety-concerning chains of thought observed with Llama-3.1-8B | AR |
| R-Zero (2508.05004) | Challenger/Solver from zero data. Qwen3-4B-Base +6.49 math, +7.54 general. Qwen3-8B average 49.18 → 54.69 after 3 iterations | pseudo-label accuracy 79.0% → 63.0% (iter 1 → 3). Removing the RL challenger costs 3.7 math / 4.1 general | AR |
| SPICE (2510.24684) | corpus-grounded challenger | Qwen3-4B-Base 35.8 → 44.9 (+9.1). OctoThinker-3B 14.7 → 25.2 (+10.5) | AR |
| Multi-solver disagreement (2608.30035, Aug 2026) | reward = entropy across a heterogeneous solver ensemble | single-solver uncertainty rewards collapse to 0 as the solver grows confident | AR (abstract) |
| SOAR (2601.18778, Jan 2026) | teacher rewarded by measured student progress on hard problems | grounded rewards avoid the instability and diversity collapse seen with intrinsic rewards | AR (abstract) |
| Survive or Collapse (2605.22217, May 2026) | controlled Python output prediction + DSL twin | **a strict data gate is sufficient for stability under every reward variant tested; no reward is sufficient without it**. "Grounded Proposer Paradox": with a self-consistency solver, ground-truth access *accelerates* collapse | AR |

**Reading for us (OD).**
- Our generator is a proposer with a perfect gate, because the Rust engine decides correctness.
- The relevant risks are therefore not label drift. They are (a) distribution narrowing, since the generator only emits what templates allow, and (b) shortcut learning on template artefacts.
- Both are handled by coverage quotas, paraphrase families and held-out template splits (§3.4, §5).
- A learned challenger that proposes new *compositions* (new chains of 3–6 tools) is a reasonable v2 add-on. Gate it by engine execution, and use a learnability reward (pass rate between 0.2 and 0.8) rather than self-consistency.

### 2.3 Failure modes: model collapse, diversity loss and verifier exploitation

- **Replace vs accumulate.**
  - Training each generation only on the previous generation's outputs collapses: distribution tails vanish (AR, 2305.17493).
  - Accumulating synthetic data *alongside* the original real data avoids collapse; test error stays bounded (AR, 2404.01413; theory plus LM experiments).
  - The rule we adopt: never train only on model outputs; always keep real or engine-grounded data in the mix.
- **Polarisation, not uniform decay.** In iterative instruction tuning, synthetic training reinforces strong skills and further degrades weak ones. Failure-guided generation plus boundary-aware curation (KITE) gives stable improvement (AR, 2607.17043, Jul 2026).
  - Implication: per-skill tracking in the coverage grid, with quota boosts for weak cells.
- **Interaction topology matters.** Whether collapse occurs depends on the graph of which models train on whose outputs. There is a necessary and sufficient condition for linear regression and M-estimators (AR, 2605.20151, theory).
  - Implication: do not train the rephraser on the student's outputs, or the student on its own paraphrases, in a loop.
- **Diversity loss** is measurable across recursive generations (AR, 2311.09807). FinePhrase's instruction-following trade-off: Qwen3-1.7B followed prompts 100% of the time while SmolLM2 produced complete solutions 68% of the time, yet SmolLM2's data trained better. Obedience is not the same as usefulness (AR, 2604.13977).
- **Verifier exploitation.**
  - Rule-based math verifiers have non-trivial false-negative rates, which grow as the policy improves.
  - Model-based verifiers are "highly susceptible to hacking" and inflate rewards during RL, especially after fine-tuning (AR, 2505.22203).
  - Our engines are exact for *what* was computed. They cannot judge *whether the user wanted it*. Goal predicates and collateral-diff checks (training.md §4.1) are the defence. Never use an LLM judge as the only reward.

---

## 3. Procedurally generated domain data from our own Rust engines

### 3.1 Why this is the core of the plan

- Exact labels: a filter's result set, a formula's value or a ledger balance is computed by the same code the app runs.
- Unlimited and seedable. A data bug can be fixed and the whole pool regenerated.
- Licence-clean: no teacher outputs are needed for the structured part.
- Decontaminable by construction: splits are drawn by seed and template family.
- Prior art at scale shows the pattern works: SynSQL (16,583 synthetic DBs), Reasoning Gym (>100 generators), rStar-Math (code-verified steps), APIGen-MT (training.md §4.2).

### 3.2 What the repository already provides (read, not modified)

| Asset | Location | What the generator reuses |
|---|---|---|
| Query model | `crates/emp-store/src/query/model.rs` | `QuerySpec { filter, sorts, group_by, search, aggs }`. `Filter::{And, Or, Cond{prop, op, value}}`, nesting at most 3 levels. `FilterOp` (24: Eq … Within, Checked, Unchecked). `PropType` (25: Title … Secret, Computed). `AggFn` (18: Count … PctChecked). `$created`/`$updated`/`$manual` pseudo-props |
| Op validity | `crates/emp-store/src/query/filter.rs:68` `ops_for(Class) -> &[FilterOp]` | enumerate only *valid* (type, op) pairs for positives; invalid ones become hard negatives |
| Query engine | `crates/emp-store/src/query/engine.rs` `run(ev, db, spec) -> QueryOutput`, `MAX_WINDOW = 500` | the oracle for db tasks |
| Formula checks | `FormulaCheck` / `FormulaError` with byte span and preview (model.rs) | negatives with exact error locations |
| Sheets engine | `crates/emp-sheets`: `parser::parse(src, Dialect)`, `printer::print(&Expr, names, opts)` with `parse(print(ast)) == ast`, `eval_scalar`, `functions::function_infos()` (name, category, signature, description, example), `Workbook::lint() -> Vec<LintFinding>`, charts, autofilter | formula NL→formula, formula explanation, repair from lint, round-trip validity, coverage of ~235 functions (count approximate: 222 `spec!`/`lspec!` macro registrations + ~15 literal entries) |
| Finance | `crates/emp-finance`: ledger, budget, recurring, rules, payee, dedupe, forecast, fx, goals, debt, amortize, networth, portfolio/{alloc, cash, dividends, holdings, indicators, lots, perf, rebalance, risk}, tax/{deadlines, documents, engine, estimated, pack, retention}, import/{csv, ofx, qif, sniff, …}; `rng::SplitMix64`, `rng::seed_from(&[&str])` | ledger/portfolio worlds; import negatives (malformed CSV/OFX/QIF); never-generate-numbers checks |
| Sample worlds | `crates/emp-store/src/lifeapps/sample.rs` `generate(id, seed, today, answers)`; `GENERATORS = [money_hq, portfolio, tax_organizer, spreadsheet_studio, life_os, habits]` | realistic seeded worlds that already make advisor rules fire (overspent category, stale price, overloaded day, missed habit) |
| Dates | `crates/emp-store/src/life/nlp_dates.rs` `parse(input, now)`, `parse_with(input, now, opts)` | gold labels for date and recurrence phrases |
| Import / docs | `emp-store/src/import/{markdown, notion, html, table, files, zipfs, guard}`, `doc/{markdown, html, clipboard, schema}` | document worlds; injection carriers (imported text) |
| Mock seed | `src/backend/mock/seed/` (3,618 lines) | a hand-written, human-realistic seed. Use as a **style reference and eval world only, not training data** |

### 3.3 Proposed architecture: a dev-only `emp-datagen` crate

- It is a workspace member that is never shipped in the app. Alternatively, a `datagen` feature of `emp-assist`; the harness in training.md §4.7 already exposes reset/call/score over JSON lines.
- **Ownership note:** creating the crate is a cross-team request. This research task edits nothing.

```
                    +-------------------+
 seed, persona ---> | WorldSampler      |  lifeapps::sample::generate + new persona/locale samplers
                    +---------+---------+  (SplitMix64; heavy tails: empty cells, dupes, unicode, currencies)
                              |
                    +---------v---------+
 coverage grid ---> | TaskPlanner       |  enumerates SkillCell = (family, op/fn, prop class, difficulty)
 (quotas, weak-cell |                   |  valid pairs from ops_for(); fn list from function_infos()
  boosts)           +---------+---------+
                              |
                    +---------v---------+
                    | Oracle            |  emp-store query::engine::run, emp-sheets parse/print/eval/lint,
                    |                   |  emp-finance modules -> gold calls (SPEC §11 shapes), gold result,
                    +---------+---------+  goal predicates, collateral diff
                              |
                    +---------v---------+
                    | Renderer          |  1) deterministic slot grammar -> canonical utterance
                    |                   |  2) paraphrase family via small rephraser (FinePhrase-style)
                    |                   |  3) teacher language layer for a slice (licence-OK teacher)
                    +---------+---------+
                              |
                    +---------v---------+
                    | Adversary         |  hard negatives, should-not-act, clarify, injection carriers
                    +---------+---------+  (categories: training.md §4.3)
                              |
                    +---------v---------+
                    | Verifier          |  re-execute the gold *and* any teacher/model trajectory on a fresh
                    |                   |  world copy; slot round-trip check on paraphrases; no-number rule
                    +---------+---------+
                              |
                    +---------v---------+
                    | Splitter/Dedup    |  split = hash(template_family, world_seed, para_family) ; MinHash,
                    |                   |  13-gram, embedding; canary GUID; manifest (all seeds + versions)
                    +---------+---------+
                              |
        +---------------------+----------------------+
        v                     v                      v
   SFT jsonl            RL task pool (harness)   mid-training docs (NL worked examples, book-organised)
```

Interface sketch (Rust; names of existing APIs as found in the repo; new types are proposals):

```rust
pub trait Family {                       // one per task family (db_query, sheets_formula, ...)
    fn cells(&self) -> Vec<SkillCell>;   // coverage grid entries this family can fill
    fn sample(&self, w: &World, cell: &SkillCell, rng: &mut SplitMix64) -> Option<TaskDraft>;
    fn oracle(&self, w: &mut World, t: &TaskDraft) -> Result<Gold, OracleError>; // calls the real engine
    fn negatives(&self, w: &World, t: &TaskDraft, rng: &mut SplitMix64) -> Vec<NegDraft>;
}
pub struct Gold { calls: Vec<ToolCall>, result: serde_json::Value, goals: Vec<Predicate>, diff: WorldDiff }
pub struct Instance { id: u128, split: Split, family: &'static str, template: TemplateId,
                      para_family: u64, world_seed: u64, difficulty: u8, messages: Vec<Msg>, gold: Gold }
```

**Family specifics.**

- **db_query / db_aggregate**
  - For each valid (PropType class, FilterOp) pair from `ops_for`, sample a database with 20–500 rows (`MAX_WINDOW`), then filters 1–3 levels deep with 1–6 conditions, sorts, group_by and aggs.
  - Gold is `QuerySpec` JSON plus the `QueryOutput` row ids.
  - Difficulty knobs: depth, number of conditions, distractor properties with near-synonym names, relative dates ("last quarter" via `nlp_dates`), and empty or ambiguous values.
- **sheets_formula**
  - For each `FunctionInfo`, generate a sheet region and a target, and produce a formula. Validity: `parse` then `print` must equal the canonical form, and `eval` must match the target value.
  - Tasks: NL→formula, formula→explanation (text only; the value is quoted from the engine, never generated), lint-driven repair (`LintFinding` → fix), and cross-dialect conversion (Excel/Row/Metric dialects).
- **finance**
  - Worlds from `money_hq` / `portfolio` / `tax_organizer` samples plus perturbations.
  - Tasks: categorise and rule creation (rules), recurring detection, budget questions answered by a tool call, debt payoff plans by calling amortize/debt, rebalance proposals by calling rebalance, tax-deadline lookups, import triage.
  - The model outputs tool calls and prose with placeholders; Rust fills every figure. The verifier rejects any digit in model prose that is not a quoted tool result (the "no numbers from the model" rule).
- **dates / recurrence**: `nlp_dates::parse_with` gives gold; locale and `now` are varied.
- **docs**: markdown/Notion/HTML worlds via the import modules. Edits are checked by document-schema diff; summaries must cite block ids.
- **chains**: the 60 chains of training.md §4.4, multi-turn, with CONFLICT / NOT_FOUND / LOCKED recovery injected by the world.
- **inline tier** (0.3–1.5B), cheap by-products of the same pools:
  - formula autocomplete (prefix → completion from printed formulas);
  - rewrite pairs (the paraphrase families give style-transfer pairs for free);
  - property-value suggestions (categorise a transaction, pick a status);
  - date-phrase normalisation.
  - No tool chains. Short contexts (≤1k tokens) to match ~45–90 tok/s prefill.

### 3.4 Coverage planning and paraphrase diversity control

- **Coverage grid.**
  - Each cell = (family, op or function, property class, difficulty band, negative type).
  - Quota per cell (training.md §4.4: at least 300 positives and 50 negatives per tool). Weak-cell boosting from eval error rates, the KITE lesson (2607.17043).
  - Cap any single template at ≤0.5% of a family (OD heuristic) to stop template-artefact learning.
- **Slot grammar first, paraphrase second.** Every instance has a canonical slot frame (entity names, property, op, value, time phrase). Paraphrases must keep the frame.
- **Paraphrase generator.**
  - A 1–2B Apache-licensed rephraser is enough (FinePhrase: no benefit from generators above ~1B for simple prompts).
  - Prompts span style axes: terse command, chatty, question form, typo/noisy, non-native phrasing, dictated (no punctuation), multilingual if v1 supports it.
  - Structured "format" prompts (FAQ, table, tutorial) for mid-training documents.
- **Slot round-trip filter** (back-translation consistency).
  - An independent licence-OK model, or a deterministic slot extractor where possible, re-derives the slot frame from each paraphrase. Drop it on mismatch. This is cheaper than full re-execution and catches meaning drift.
  - Then the full verifier re-executes the gold calls on a fresh world (labels are unchanged by paraphrase, but the check guards against renderer bugs).
- **Diversity metrics tracked per release:**
  - distinct-2/3 over utterances;
  - template entropy;
  - embedding-coverage radius against a human-written reference set (the mock seed and dogfood prompts);
  - share of the top-10 templates.
- **Why it matters.** Knowledge must be "sufficiently augmented" to be extractable (2309.14316). EntiGraph shows diverse synthetic re-expression of a 1.3M-token corpus into 455M tokens raises closed-book QA from 39.49% to 56.22% for Llama 3 8B, about 80% of the open-book gain (AR, 2409.07431). Our analogue is the knowledge of our tool surface and schemas.

### 3.5 Scale (OD; arithmetic in §A.4)

| Family | Skill cells (assumed) | Instances/cell | Instances | Mean tokens | Tokens |
|---|---|---|---|---|---|
| db_query | ~150 valid (type, op) pairs | 400 | 60,000 | 900 | 54.0M |
| db_aggregate / group | ~60 | 300 | 18,000 | 900 | 16.2M |
| sheets_formula | ~235 functions | 200 | 47,000 | 700 | 32.9M |
| sheets edit / lint / chart | ~40 ops | 400 | 16,000 | 1,100 | 17.6M |
| finance ops | ~45 | 500 | 22,500 | 1,200 | 27.0M |
| dates / recurrence | ~30 | 300 | 9,000 | 300 | 2.7M |
| docs edit / summarise-with-cites | ~25 | 400 | 10,000 | 1,500 | 15.0M |
| multi-step chains | 60 | 250 | 15,000 | 2,500 | 37.5M |
| **positives** | | | **197,500** | | **203M** |
| + negatives at 32% of total | | | 92,941 | | ~95M |
| **pool total** | | | **~290k** | | **~298M** |

- This is a *pool*, not the SFT set.
- SFT draws about 68.5k samples, 271M tokens per epoch, of which 73.1% is in-domain (training.md fact-check).
- RL draws fresh tasks per epoch from the generator.
- Mid-training documents (if used) are a separate 0.5–1.5B-token render of worked examples.
- Generation is CPU-only Rust; it was not measured here (no builds allowed). Expected to be minutes to hours on a laptop (UV). Paraphrase cost at 0.25–1B tokens is about $12–$139 on H200 (OD, §A.5, throughput assumed).

### 3.6 Hard negatives, should-not-act and injection

Categories and the 32% share are in training.md §4.3 and are not repeated. Additions from this research:

- **Near-miss negatives from the engine itself.**
  - Invalid (type, op) pairs (`ops_for` complement): answer with clarification or refusal, not a call.
  - `FormulaError` spans: the model must point at the error span.
  - Filters whose result set is empty: the model reports "none", not a hallucinated match.
  - Ambiguous property names (two properties named "Date" and "Due date").
- **Injection carriers that exist in our product.** Instructions embedded in:
  - cell text, document blocks and database titles;
  - imported CSV/OFX/QIF memo fields and Notion/HTML imports;
  - calendar event descriptions.
- **Injection training signal.**
  - Instruction-hierarchy data teaches models to ignore lower-privilege instructions, with generalisation to unseen attacks (AR, 2404.13208).
  - SecAlign preference pairs (secure vs insecure response) cut attack success to <10% while keeping utility, at 7–8B (AR, 2410.05451).
  - InstruCoT (2601.04666, Jan 2026) synthesises diverse injection vectors and trains instruction-level reasoning about them; it outperforms baselines on behaviour deviation, privacy leakage and harmful output (AR, abstract).
  - Small-model results are not reported in these papers. Expect weaker robustness at 1–2B, so the Rust policy layer (confirmations, no destructive actions from tool-result text) remains the primary defence (OD).
- **Should-not-act.** Informational questions answered from tool results without writes; "maybe later" phrasing; requests outside scope. These feed the "don't push AI on the user" principle: the model learns to *not* act unless asked.

---

## 4. Continued pretraining or mid-training on domain text vs post-training only

### 4.1 Evidence for a domain mid-training stage

- PRISM, MidTool, OLMo 2, Llama 3, OctoThinker, front-loading and the interplay study (§1.3).
- Consistent message (AR): for **base** models, a 5–30B-token domain mid-training stage beats post-training alone. It is especially strong for multi-turn agentic skills (MidTool: >10 points BFCL multi-turn at 4B) and for making RL work at all (PRISM).
- Don't Stop Pretraining: domain- and task-adaptive pretraining helps older encoders (AR, 2004.10964). Modern evidence is the list above.

### 4.2 Evidence against, and risks

- **Forgetting.**
  - CPT with LR re-warming causes forgetting.
  - Re-warm + re-decay + replay matches full re-training (405M at hundreds of billions of tokens, and 10B; AR, 2403.08763).
  - Replay is non-optional.
- **LoRA learns less and forgets less.** In ~20B-token CPT and ~100k-pair SFT on code and math, LoRA substantially underperforms full fine-tuning but preserves more out-of-domain ability. Full fine-tuning perturbations have 10–100× higher rank (AR, 2405.09673).
- **Knowledge vs reasoning trade.** KD-style mid-training slows factual recall (AR, 2609.01532). Synthetic-heavy mixes lose TriviaQA (Phi-4, AR).
- **Narrow domain fine-tuning can erase capability the base already had** (finance example; AR, 2609.10113 §1).
- **Long context.** SmolLM3's reasoning mid-training hurt RULER and needed a merge to recover (AR, blog). Our app relies on long context, so a domain anneal must re-check RULER-style retrieval.
- **We do not own a base-to-instruct pipeline.**
  - Mid-training must start from the *base* checkpoint, which discards the vendor's post-training (instruction following, safety, chat, multilinguality).
  - All of that must then be rebuilt by our SFT/RL. This is a large hidden cost not captured by FLOP arithmetic.

### 4.3 Verdict

- **v1 (both tiers): post-training only.**
  - SFT plus RLVR on the vendor instruct checkpoint.
  - Data: engine-verified in-domain pool, licence-clean general replay, tool data from training.md §3.
  - About 20–30% general replay in SFT to limit forgetting (training.md §7.2).
- **v1.1 experiment (agent tier only)**, on the base checkpoint:
  - A 2–5B-token anneal: 35% domain (procedural worked-example documents, book-organised, plus tool trajectories), 15% math/code (licence-clean), 50% general replay.
  - LR re-warm to about 10–30% of peak, then linear decay to 0 (UV; tune on a 0.5B-token pilot).
  - 2–3 anneal seeds souped (OLMo 2), then the identical v1 post-training.
  - Compute at 5B tokens: 35–53 H200-hours, $176–$264, or 112–168 A100-hours, $279–$419 (OD, §A.3).
  - **Decision rule:** adopt only if (a) held-out in-domain success exceeds v1 by more than the 95% CI (±3.5–4.4 points at n=500; OD, §A.6), (b) general regression ≤1 point on MMLU-Pro / IFEval / fresh math, and (c) long-context retrieval is unchanged.
- **Inline tier: no mid-training.** Its tasks are short, and the evidence for mid-training benefits is for multi-step reasoning and agentic skills.

---

## 5. Decontamination and licences

### 5.1 Threat model

1. **Generator leakage into our own eval.** This is the biggest risk, because train and eval come from the same templates.
2. **Public benchmark leakage via teachers or public datasets.**
   - 8–18% of HumanEval overlaps RedPajama-1T and StarCoder-Data (AR, 2311.04850).
   - The Olmo 3 post-training corpus contains semantic duplicates of 76% of the CodeForces test set and 100% of MBPP (AR, 2602.12413).
3. **Base-model contamination.** "Benchleaking" (2611.21315, Nov 2026, single preprint, not reproduced): some 2026 base models regenerate test items verbatim (one reported at 96% of HumanEval with reference solutions). Their proposed Anti-Hack score marks leaked items wrong. Treat vendor benchmark numbers for any base model, including ours, as upper bounds.
4. **Soft contamination of our own design.** Paraphrased near-copies of eval prompts produce *shallow generalisation*: gains on that benchmark that do not transfer (AR, 2602.12413).

### 5.2 Protocol

- **Splits by construction.** `split = H(template_family_id, world_seed_range, paraphrase_family_id)`.
  - Eval uses template families, world seeds and paraphrase families that never appear in training.
  - Add a **compositional split**: tool chains whose pairs are seen in training but whose full chain is not.
  - Add a **held-out function/op split**: about 10% of sheet functions and filter ops are seen only in documentation, never in examples. This tests generalisation from the docs (the Phi-1 non-similar analogue).
- **Human-written eval.** At least 500 prompts per tier, written by people who have not seen the templates, on mock-seed and real-style worlds. Never fed to any generator or rephraser. At p≈0.8 the 95% CI is about ±3.5 points; n=200 gives ±5.5 (OD, §A.6).
- **Detection stack.** Training.md §4.6 has 13-gram, MinHash 5-gram Jaccard ≥0.8, embedding cosine ≥0.90 and a canary GUID. Add:
  - an LLM-judge rephrase check on the top-k embedding neighbours (the 2311.04850 method), since n-gram and embedding checks miss rephrases;
  - AST/QuerySpec-level identity: two items with the same canonical gold program *and* the same world are duplicates whatever the wording (the Phi-1 AST-match idea).
- **Public data lineage.** Trace any public SFT or RL data to upstream atomic sources (ATLAS, 2605.26971), and decontaminate against every public benchmark we report: MMLU-Pro, GSM8K, MATH, BFCL, τ²-bench, IFEval.
- **Fresh evals.** Regenerate the in-domain eval each release from new seeds. For math and reasoning regression, prefer post-cutoff or freshly written sets (the GSM1k approach; Phi-4 used the Nov 2024 AMC).

### 5.3 Licence table (checked 2026-12-15 via the HF API or the files themselves)

| Source | Licence / terms | Generated by | Verdict |
|---|---|---|---|
| Our procedural data | ours | Rust engines (+ rephraser / teacher below) | **Use** (core) |
| FineWeb-Edu | ODC-BY | human web text; *selected* by a classifier trained on Llama-3-70B annotations | **Counsel.** NVIDIA excluded the classifier "for license issue" (2412.02595). Alternative: re-filter FineWeb (ODC-BY) with our own classifier labelled by an Apache/MIT model |
| FineMath | ODC-BY | selected using Llama-3.1-70B annotations | Counsel (Llama 3.1 naming clause if counted as "outputs used to train") |
| Stack-Edu | no card licence; "refer to the-stack-v2" | selected with Llama3-70B annotations | Counsel; code licences per file |
| DCLM-baseline | CC-BY-4.0 | human web; fastText trained on OpenHermes-2.5 + ELI5 | **Use** for replay (attribution) |
| Cosmopedia | Apache-2.0 | Mixtral-8x7B-Instruct (Apache-2.0) | **Use** for replay (textbook style) |
| smollm-corpus | ODC-BY | mix of the above | Same flags as components |
| dolmino-mix-1124 | ODC-BY | mix | Check components |
| fineweb-2 | ODC-BY | human web | Use (multilingual replay) |
| Nemotron-CC-v2 / v2.1 / CC-Math-v1 / Pretraining-SFT-v1 | "other": NVIDIA Data Agreement for Model Training | NVIDIA | **Usable with care.** "Solely for ... internal training of Company AI Solutions" (§2.1). No redistribution (§2.2.2). Model and outputs remain ours (§2.3.3). Either party may terminate on 30 days' notice, after which we must delete the data (§3.2.1, §3.3). Counsel |
| Nemotron-Post-Training-Dataset-v2 | CC-BY-4.0 (gated, auto) | NVIDIA, several generators | Check per-subset generator before use |
| OpenThoughts3-1.2M | Apache-2.0 | QwQ-32B (Apache-2.0) | **Use** (agent-tier reasoning replay, if any); question sources vary |
| OpenR1-Math-220k | Apache-2.0 | DeepSeek-R1 (MIT) | Use |
| smoltalk2 (new subsets) | Apache-2.0 | Qwen3-32B, DeepSeek-V3-0324 | **Use** for general SFT replay; other subsets inherit upstream licences |
| SynSQL-2.5M | Apache-2.0 | "entirely using open-source LLMs" | Use if SQL transfer is wanted (low priority) |
| When2Call, xLAM-function-calling-60k | CC-BY-4.0 | see training.md §3 | Use (training.md) |
| OpenMathInstruct-2 | CC-BY-4.0 | Llama-3.1-405B-Instruct | **Exclude.** Llama 3.1: a distributed model trained on outputs must include "Llama" at the beginning of its name |
| Magpie-Pro-300K | llama3 | Llama-3-70B-Instruct | **Exclude.** Llama 3: "You will not use ... any output or results of the Llama Materials to improve any other large language model" |
| s1K-1.1 / LIMO | MIT / Apache-2.0 | R1 traces (s1K-1.1); original s1K had Gemini traces | Not needed (tiny-data SFT fails at 2B) |
| NuminaMath-1.5, MegaMath | not resolved (API errors) | — | Unverified; skip unless resolved |
| Arithmetic-SLM style data from GPT-5-mini | OpenAI terms | OpenAI | **Exclude** as a pattern (API terms bar competing-model development; training.md §5.3) |

Teacher licences (Qwen Apache-2.0, DeepSeek MIT, GLM MIT; Anthropic, OpenAI and Gemini terms excluded) are in training.md §5. They are not repeated here.

---

## 6. Data plan

### 6.1 Sources and sizes

| Stage | Source | Size | Notes |
|---|---|---|---|
| Pool | `emp-datagen` procedural tasks | ~290k instances / ~298M tokens (OD) | regenerable; splits by family/seed |
| Pool | paraphrase families | 3–8 paraphrases per canonical frame for 30–50% of instances | small Apache rephraser; slot round-trip filter |
| Pool | teacher language layer | the slice defined in training.md §4.1 | licence-OK teacher only |
| SFT | in-domain from pool | ~50k of the 68.5k samples (73.1%) | training.md stage 1 |
| SFT | public tool data | training.md §3 table | licence-checked |
| SFT | general replay | 20–30% of tokens: smoltalk2 Apache subsets; OpenThoughts3 subset for the agent tier only | prevents forgetting |
| RL | fresh generator tasks | 20–50k unique tasks per run, held at 20–80% pass rate | online difficulty filter |
| Mid-training (v1.1 only) | domain worked-example docs + trajectories | 0.7–1.75B tokens of 2–5B total | book-organised, natural language |
| Mid-training (v1.1 only) | replay: DCLM-baseline + Cosmopedia (+ own-classifier FineWeb) | 50% of anneal tokens | licence-clean replay |
| Eval | held-out generator splits + human-written set | ≥500 human prompts per tier + 2–5k generated | never trained on |

### 6.2 Mixture per stage (OD)

- **SFT (agent):**
  - 73% in-domain: within it, about 68% positives and 32% negatives;
  - ~7% public tool data;
  - ~20% general replay.
- **SFT (inline):** 60% in-domain short tasks (autocomplete, rewrite, categorise, dates), 40% general short instruction replay. No reasoning traces.
- **RL (agent):** 100% generator tasks. Sample families inversely to current pass rate. Keep 10–15% negatives (should-not-act, injection) so RL does not erode abstention.
- **Anneal (v1.1):** 35% domain / 15% math+code / 50% replay. Domain docs duplicated at most 2–3×; OLMo 2 found 2–4× duplication harmless at microanneal scale.

### 6.3 Curriculum order

1. *(v1.1 only)* Domain anneal in the decay phase (Spark Joy and SmolLM2: domain upsampling in the last 10–20%). Soup the seeds. Merge with a small weight from the pre-anneal checkpoint if long context regresses (SmolLM3).
2. SFT, single epoch preferred, with a difficulty ladder: single tool → single tool with distractors → 2–3-step chains → 4–6-step chains with recovery.
   - Negatives are interleaved from the start, not appended at the end.
   - Do not scale SFT data past the point where the general regression set drops; front-loading found that naive SFT scaling can wash out earlier gains.
3. RLVR on fresh edge-of-competence tasks (the 2512.07783 and 2504.03380 evidence). Process-level checks (goal predicates per step) reduce hacking.
4. Optional distillation polish from a larger teacher on the same tasks. On-policy distillation is in distillation.md.
5. Quantise and re-verify on the held-out sets (training.md stage 4).

### 6.4 Verification gates (every sample)

1. The engine executes the gold calls on a fresh world. The result matches, goal predicates hold, and the collateral diff is empty or expected.
2. Paraphrase slot round-trip agrees.
3. No digits in model-authored prose except quoted tool results.
4. Schema validity against the SPEC §11 IPC shapes (grammar-constrained decoding uses the same grammar).
5. Dedup and decontam pass (§5.2).
6. The manifest records seed, template, paraphrase family, generator version and teacher id.

### 6.5 Data-side budget tiers (adds to the training budgets in distillation.md and training.md §8.5)

| Tier | What | Data-side cost (OD/UV) |
|---|---|---|
| A, minimal (~$100–$300) | generator + canonical renders + paraphrase of 0.25B tokens + human eval writing (people time not costed) | rephraser $12–$35 (UV throughput); CPU generation local |
| B, recommended (~$300–$900) | A + paraphrase 1B tokens + teacher slice + v1.1 5B-token anneal experiment | rephraser $46–$139; anneal $176–$419 |
| C, ambitious (~$1.5k–$4k) | B + 20B-token anneal with souping of 3 seeds + own quality classifier over FineWeb for replay | anneal $705–$1,676 per seed (OD); classifier labelling with a small Apache model (UV) |

### 6.6 Expected gains (OD; ranges are judgements anchored to the cited analogues, not measurements)

| Metric (agent tier, ~2B) | Expected change | Anchors |
|---|---|---|
| In-domain task success (held-out templates) | +25 to +45 points vs prompted base | arithmetic SFT +13 at 1.7B from 21k examples (2607.18266); OmniSQL; Phi-1 vs StarCoder +9.1 total |
| Same, on the human-written set | 60–80% of the held-out-template gain | shallow-generalisation evidence (2602.12413); Phi-1 non-similar subset |
| RL on top | +3 to +8 points | edge-of-competence RL (2512.07783, 2504.03380); training.md §6.3 |
| Wrong-action rate on should-not-act | −50% to −80% relative | When2Call-style data (training.md); instruction hierarchy |
| Injection attack success (in-domain carriers) | −50% to −90% relative | SecAlign <10% ASR at 7–8B (AR); small-model transfer unverified |
| General benchmarks (MMLU-Pro, IFEval, math) | −2 to +1 with replay; −1 to −5 without | 2403.08763; 2405.09673; Phi-4 TQA |
| v1.1 anneal over v1 (in-domain multi-turn) | 0 to +10 points (uncertain) | MidTool >10 at 4B from base; not tested on an instruct-reset path |

---

## 7. Ranked technique ledger

Ranked by expected value per unit cost for our product. Gains are for a 1–2B model, OD unless marked. "Evidence" grades the literature support for the *direction* of the effect at small scale.

| # | Technique | What | Expected gain (1–2B) | Evidence | Cost | Tier |
|---|---|---|---|---|---|---|
| 1 | Engine-grounded procedural tasks | `emp-datagen` worlds → oracle → gold calls/results (§3) | +25 to +45 points in-domain success | strong (Phi-1, SynSQL/OmniSQL, rStar, Reasoning Gym, arithmetic SLM) | low: engineering weeks; CPU-only | both |
| 2 | Re-execution verification of every action sample | gold and teacher trajectories replayed on fresh worlds; goal predicates + collateral diff | +3 to +10 points vs unverified labels; near-zero label noise | moderate (APIGen line; ReST-EM); counter: OpenThoughts found no gain for CoT filtering | low | both |
| 3 | Held-out-by-construction splits + semantic decontam | template/seed/paraphrase-family splits; human eval; LLM-judge rephrase check | prevents illusory +10 to +22 points | strong (2311.04850, 2602.12413, 2405.00332) | low | both |
| 4 | Coverage grid with weak-cell boosting | quotas per (family, op/fn, type, difficulty, negative); boost failing cells | +3 to +8 points; fewer blind spots | moderate (KITE 2607.17043; training.md §4.4) | low | both |
| 5 | Hard negatives, should-not-act, injection carriers | engine-derived near-misses; product-specific carriers | −50% to −80% wrong actions; −50% to −90% injection ASR (relative) | moderate (instruction hierarchy, SecAlign, InstruCoT; small-scale unverified) | low | both (inline: should-not-act only) |
| 6 | Paraphrase families with a small rephraser + slot round-trip | 3–8 styles per frame; ≤0.5% per template | +2 to +8 points on human-written prompts | moderate (Physics 3.1, EntiGraph, WRAP, FinePhrase) | $12–$139 | both |
| 7 | Edge-of-competence RL task pool | generator difficulty knobs hold pass rate at 0.2–0.8; fresh tasks each epoch | +3 to +8 points over SFT | moderate (2512.07783, 2504.03380, LIMR) | 40–60 GPU-h (training.md) | agent |
| 8 | General replay in SFT (20–30%) | licence-clean chat/instruction data | protects −1 to −5 general points | strong (2403.08763; training.md §7.2) | low | both |
| 9 | Domain mid-training anneal on base (v1.1) | 2–5B tokens, 35/15/50 domain/math-code/replay, seeds souped | 0 to +10 points multi-turn; risk −1 to −3 general and the cost of rebuilding post-training | moderate for base models (PRISM, MidTool, OLMo 2); weak for our instruct-reset path | $176–$419 compute + engineering | agent |
| 10 | Book-organised NL worked-example documents | render procedural knowledge as structured natural-language text for the anneal | +0.5 to +1.5 points within the anneal | weak-moderate (2607.28109 +1.09; OLMo 2 code-form hurt) | low | agent |
| 11 | Model souping / merge-back | average anneal seeds; merge a little pre-anneal weight to restore long context | +0.5 to +2 points; long-context recovery | moderate (OLMo 2, SmolLM3) | very low | agent |
| 12 | Teacher answer multiplicity (k samples per prompt) | several verified trajectories per task | +1 to +4 points | moderate (OpenThoughts 16×; THRIFTY) | teacher tokens | agent |
| 13 | LoRA for inline adapters | domain adapters on the inline base, low forgetting | in-domain gain somewhat below full FT; better retention | moderate (2405.09673) | very low | inline |
| 14 | LESS-style selection of public general SFT | gradient-similarity selection aimed at our eval | 0 to +2 points | moderate, mixed vs full data (2402.04333) | medium (gradient features) | agent |
| 15 | Token-level selection in anneal (Rho-1) | reference-model-scored tokens | 0 to +3 points domain | weak-moderate (2404.07965, math only) | medium | agent |
| 16 | Learned challenger for new chains (v2) | RL challenger proposing compositions, engine-gated, learnability reward | 0 to +3 points on compositional split | weak (R-Zero, AZR gains shrink at small scale; gate is key, 2605.22217) | high complexity | agent |
| 17 | Reasoning-trace SFT (OpenThoughts-style) | long CoT replay for agent reasoning | 0 to +3 points on math; risk of length blow-up at 1–2B | weak-moderate (distillation.md: small students fail to stop) | medium | agent |
| 18 | Tiny curated SFT (LIMO/s1) | ~1k hand-picked examples | **−5 to +2** | strong *negative* at small scale (LIMO 3B 2.5; Phi-4-mini-reasoning; LIMR) | low | none (do not use) |
| 19 | Ungrounded self-play / self-consistency rewards | self-generated labels without an engine | negative after 2–3 iterations | strong negative (R-Zero 79 → 63; 2605.22217; 2305.17493) | — | none |
| 20 | Procedural "abstract" pretraining warm-up (Dyck etc.) | only from-scratch pretraining | n/a for us | moderate (2601.21725) but inapplicable | — | none |

---

## 8. Can a 1-2B model beat 20B-class models here?

**Short answer.**
- **On our in-harness tasks, plausibly yes, against untuned general 20B models.**
- **On raw intelligence, no.**
- **Against a 20B fine-tuned on the same data, no.**

**Where it can win (data dimension).**

1. **The task distribution is closed and enumerable.** Every operation a user can ask of the database, sheet, finance and docs engines is a finite set of (operation, argument type, composition) cells. These can be covered exhaustively with exact labels.
   - The literature shows small models beating much larger general models exactly when training data covers the test distribution.
   - Phi-1 (1.3B) scored 50.6% on HumanEval against 41.5% for 15.5B StarCoder-prompted, driven by covered problems: similar subset 81.7 vs 57.7 (AR, 2306.11644 Table 3).
   - Qwen3-1.7B on GSM8K went from 53.5 to 66.5 after 21k structured examples (AR, 2607.18266).
   - OmniSQL at 7B rivals leading closed models on text-to-SQL (AR, 2503.02240).
2. **The model never computes numbers.** Rust does. That removes the arithmetic and knowledge burden where small models are weakest.
3. **Grammar-constrained calls and engine verification** turn the task into structured prediction over a known schema, a regime where distillation.md also finds that a 2B specialist can beat a general 20B.

**Where it cannot.**

1. **Knowledge capacity** (OD, §A.2). At about 2 bits per parameter (2404.05405, via distillation.md), 1.882B parameters store about 0.47 GB of knowledge versus about 5.0–5.25 GB at 20–21B, a 10.6–11.2× gap. Data quality changes *which* facts are stored, not how many.
   - Phi-4's synthetic-heavy ablation lost 14.8 TriviaQA points (AR).
   - gpt-oss-20b scores MMLU 80.4 / 84.0 / 85.3 (low/medium/high reasoning; distillation.md table, from its model card arXiv 2508.10925, not re-fetched here). No 1–2B model reaches that range from data alone in any source reviewed.
2. **Novel compositions and phrasings.**
   - On Phi-1's non-covered problems, the 1.3B was *not* better than 15.5B StarCoder (26.9 vs 29.0, AR).
   - Soft-contamination work shows that gains from semantically similar training items do not transfer to related benchmarks (AR, 2602.12413).
   - Expect parity or loss against a 20B on our compositional and human-written splits, unless RL and paraphrase diversity close the gap.
3. **Headline small-model math numbers are not like-for-like.**
   - rStar-Math 1.5B reaches MATH 87.8 / AIME 46.7 only with a 7B process reward model and 64 trajectories, about 8.5B parameters at test time (AR).
   - Vendor numbers such as MiniCPM5-2B AIME25 86.5 (distillation.md; UV, vendor) must be read against benchleaking evidence (2611.21315, single preprint) and GSM1k-style overfitting (2405.00332).
4. **Self-improvement gains shrink at small scale.** Absolute Zero: +5.7 at 3B vs +13.2 at 14B (AR).

**What to claim, and how to test it.**

- The claim worth making: our 2B agent beats gpt-oss-20b (and a comparable dense 20B), both *prompted with the same tool schema and grammar*, on our held-out human-written in-domain eval.
  - n ≥ 500, which gives a CI of about ±3.5–4.4 points.
  - Also report the compositional split and the held-out-function split separately.
- Expected outcome (OD): a win on the generated held-out templates (large margin) and a likely win on human-written in-domain prompts. Parity or loss on the compositional split and on everything general: MMLU-Pro, GPQA, AIME without tools.
- Note that gpt-oss-20b is a mixture-of-experts model with far fewer *active* parameters than 20B (model card, not re-fetched). It is a strong baseline per FLOP, and a fair one for latency.

---

## 9. Risks

1. **Template artefacts.** The model learns renderer quirks and passes generated evals but fails human prompts. Mitigation: paraphrase families, a template cap, a human-written eval, and reporting the generated-vs-human gap every release.
2. **Coverage illusion.** A high score on the generated held-out split can mask the shallow generalisation measured in 2602.12413. Only the human-written and compositional splits count toward release gates.
3. **Licence-chain exposure** through Llama-annotated selection classifiers (FineWeb-Edu, FineMath, Stack-Edu), mixed-provenance public sets, and NVIDIA's terminable agreement. Mitigation: counsel review before any public weight release; prefer DCLM-baseline, Cosmopedia and own-classifier FineWeb for replay.
4. **Forgetting** of general and long-context ability through SFT/RL on narrow data, and especially through a mid-training reset from base. Mitigation: replay, a regression gate, merge-back.
5. **Verifier blind spots.** The engine checks *what* was computed, not whether the user wanted it. Goal predicates can be wrong. Mitigation: human review of a stratified 1% sample per release; never use an LLM judge as the sole reward.
6. **Feedback loops.** Rephraser or teacher trained on student outputs, or student on its own paraphrases (the topology risk in 2605.20151). Mitigation: a fixed external rephraser, and accumulate rather than replace (2404.01413).
7. **Injection robustness at 1–2B is unproven.** The published defences report at 7–8B. The Rust policy layer must stay the primary control.
8. **Privacy.** Dogfood and real-usage prompts for the human eval need explicit consent and must never enter training by default (product principle: local-first).
9. **Effort drift.** The generator is a real engineering project (8–9 families). Underestimating it delays SFT. Mitigation: ship db_query + sheets_formula + chains first; they cover the most-used tools.

## 10. Open questions

1. Does a v1.1 base-checkpoint anneal plus rebuilt post-training beat post-training the instruct model, once the cost of rebuilding vendor alignment is counted? There is no published comparison on this exact path. It needs our own A/B.
2. How large is the generated-vs-human eval gap for tool-calling models at 2B? No source measures it for our kind of closed-schema tool use.
3. Legal status of datasets *selected* (not generated) by classifiers trained on Llama-annotated labels (FineWeb-Edu / FineMath / Stack-Edu). NVIDIA's exclusion suggests risk, but no ruling or licensor statement was found.
4. Measured CPU throughput of `emp-datagen` and real rephraser throughput on H200. Both are assumptions here (UV).
5. Whether SecAlign / instruction-hierarchy style training transfers to 1–2B models with grammar-constrained decoding.
6. Optimal paraphrase multiplicity per frame before diversity gains saturate. OpenThoughts' 16× answer sampling is the only nearby evidence, and it is for answers, not prompts.
7. Should the inline tier share the agent tier's base (one model with adapters), or be a separate 0.3–0.6B model? The data plan supports both; the decision belongs to architecture-capacity.md.

---

## A. Arithmetic (run here: `nice -n 19 python3 -I arith.py`)

```python
# A.1 Phi-1 pruning check (2306.11644 Table 3, tau=0.95); 71 similar + 93 non-similar = 164
phi-1              weighted total = 50.6%  (similar 81.7, non-similar 26.9)
retrained-pruned   weighted total = 50.6%  (similar 74.6, non-similar 32.3)
StarCoder          weighted total = 41.4%  (similar 57.7, non-similar 29.0)   # paper prints 41.5 (rounding)
phi-1 minus StarCoder on non-similar: -2.1 pp

# A.2 Knowledge capacity at ~2 bits/param
N=1.882B -> 0.47 GB ; N=20B -> 5.00 GB (10.6x) ; N=21B -> 5.25 GB (11.2x) ; N=4B -> 1.00 GB (2.1x)

# A.3 Mid-training compute C = 6*N*D, N = 1.882e9; H200 989 TFLOPS / A100 312 TFLOPS bf16 dense (vendor spec, UV);
#     MFU 30-45% (UV); prices H200 $5/h, A100 $2.50/h (training.md fact-check)
D= 2B : C=2.26e19 | H200 14.1-21.1 h, $70-106   | A100 44.7-67.0 h, $112-168
D= 5B : C=5.65e19 | H200 35.2-52.9 h, $176-264  | A100 111.7-167.6 h, $279-419
D=10B : C=1.13e20 | H200 70.5-105.7 h, $352-529 | A100 223.4-335.1 h, $559-838
D=20B : C=2.26e20 | H200 141-211 h, $705-1057   | A100 447-670 h, $1117-1676
D=40B : C=4.52e20 | H200 282-423 h, $1410-2114  | A100 894-1341 h, $2234-3351

# A.4 Procedural pool (cells assumed; see §3.5)
positives total 197,500; +32% negatives overlay -> 290,441 instances
tokens (positives) 203M; with negatives at same mean length 298M

# A.5 Paraphrase cost, ~1.7B rephraser, throughput 10k-30k output tok/s per H200 (UV)
0.25B tok: $12-35 ; 1B tok: $46-139 ; 3B tok: $139-417
FinePhrase reported 8 GPU-days vs >15 GPU-months -> ratio >= 56.2

# A.6 Eval noise, 95% CI half-width (normal approx)
n=30: +/-14.3-17.9 ; n=200: +/-5.5-6.9 ; n=500: +/-3.5-4.4 ; n=1000: +/-2.5-3.1 ; n=2000: +/-1.8-2.2  (p=0.8..0.5)
AIME: one problem of 30 = 3.33 pp

# A.7 Deltas of reported numbers (AR inputs, OD subtraction)
DCLM 1B-1x Core: fastText vs RefinedWeb            30.20 - 27.50 = +2.70
DCLM 7B-1x Core: top10% vs Wikipedia classifier    41.00 - 35.70 = +5.30
OLMo2 microanneal GSM*: 35/65 math vs base         63.50 - 28.50 = +35.00
R-Zero pseudo-label acc iter3 vs iter1             63.00 - 79.00 = -16.00
LIMO AIME24: 32B vs 3B (same 817 samples)          63.30 -  2.50 = +60.80
s1 Table 2 AIME24: s1K vs 1K-random                50.00 - 36.70 = +13.30
s1 Table 2 AIME24: 59K-full vs s1K                 53.30 - 50.00 = +3.30
LESS Llama2-7B MMLU: LESS 5% vs Full               50.20 - 51.60 = -1.40
LESS Mistral-7B MMLU: LESS 5% vs Full              61.80 - 60.40 = +1.40
EntiGraph QuALITY closed-book: CPT vs base         56.22 - 39.49 = +16.73
Arith SLM Qwen3-1.7B GSM8K                         66.50 - 53.50 = +13.00
Arith SLM Qwen3-0.6B GSM8K                         49.10 - 36.50 = +12.60
```

---

## B. Sources

Read depth key: **F** = main sections and tables read; **A** = abstract plus main result or key section only. All fetched 2026-12-15 from arxiv.org/html, huggingface.co/papers or the HF API.

Quality, selection and pretraining data

1. Gunasekar et al., *Textbooks Are All You Need* (Phi-1), arXiv 2306.11644, Jun 2023. F (Table 3)
2. Abdin et al., *Phi-4 Technical Report*, arXiv 2412.08905, Dec 2024. F (Tables 3–5)
3. *Phi-4-Mini Technical Report*, arXiv 2503.01743, Mar 2025. A
4. Allal et al., *SmolLM2*, arXiv 2502.02737, Feb 2025. F (text; tables are images)
5. Hugging Face, *SmolLM3: smol, multilingual, long-context reasoner*, blog (github.com/huggingface/blog smollm3.md), Jul 2025. F
6. Li et al., *DataComp-LM (DCLM)*, arXiv 2406.11794, Jun 2024. F (Tables 4–5)
7. Su et al., *Nemotron-CC*, arXiv 2412.02595, Dec 2024. F
8. Maini et al., *Rephrasing the Web (WRAP)*, arXiv 2401.16380, Jan 2024. A
9. *BeyondWeb*, arXiv 2508.10975, Aug 2025. A
10. *ReWire: recycling the web with guided rewrite*, arXiv 2506.04689, Jun 2025. A
11. *FinePhrase*, arXiv 2604.13977, Apr 2026. F
12. *Beyond Rephrasing: Book-Level Organization Improves Synthetic Textbook Data for Mid-Training*, arXiv 2607.28109, Jul 2026. A
13. Yang et al., *Synthetic Bootstrapped Pretraining*, arXiv 2509.15248, Sep 2025. A
14. *Scaling Laws of Synthetic Data for Language Models (SynthLLM)*, arXiv 2503.19551, Mar 2025. A
15. *Warming Up Language Models with Abstract Data* (procedural pretraining), arXiv 2601.21725, Jan 2026. A
16. *Front-Loading Reasoning*, arXiv 2510.03264, Oct 2025. A
17. *MiniCPM4*, arXiv 2506.07900, Jun 2025. A
18. Allen-Zhu & Li, *Physics of Language Models Part 3.1*, arXiv 2309.14316, Sep 2023. A
19. Allen-Zhu & Li, *Physics of LMs Part 3.3 (knowledge capacity)*, arXiv 2404.05405. Cited via distillation.md, not re-read
20. Xia et al., *LESS*, arXiv 2402.04333, Feb 2024. F (Tables 2–3)
21. Lin et al., *Rho-1*, arXiv 2404.07965, Apr 2024. A
22. Liu et al., *Deita*, arXiv 2312.15685, Dec 2023. A
23. Xu et al., *Magpie*, arXiv 2406.08464, Jun 2024. A (licence chain only)

Mid-training, annealing and continued pretraining

24. Llama Team, *The Llama 3 Herd of Models*, arXiv 2407.21783 §3.1.3, Jul 2024. F (section)
25. Blakeney et al., *Does your data spark joy? Domain upsampling*, arXiv 2406.03476, Jun 2024. A
26. OLMo Team, *2 OLMo 2 Furious*, arXiv 2501.00656, Jan 2025. F (mid-training section)
27. *PRISM: Demystifying Retention and Interaction in Mid-Training*, arXiv 2603.17074, Mar 2026. A
28. *MidTool: Mid-training Data Synthesis for Agentic Tool Use*, arXiv 2608.20314, Aug 2026. A plus §2–3
29. Wang et al., *OctoThinker*, arXiv 2506.20512, Jun 2025. A
30. *On the Interplay of Pre-Training, Mid-Training, and RL*, arXiv 2512.07783, Dec 2025. A
31. *Mid-Training with Self-Generated Data Improves RL*, arXiv 2605.08472, May 2026. A
32. *Knowledge Distillation During Mid-Training Favors Reasoning over Factual Recall*, arXiv 2609.01532, Sep 2026. A
33. Ibrahim et al., *Simple and Scalable Strategies to Continually Pre-train LLMs*, arXiv 2403.08763, Mar 2024. A
34. Biderman et al., *LoRA Learns Less and Forgets Less*, arXiv 2405.09673, May 2024. A
35. Gururangan et al., *Don't Stop Pretraining*, arXiv 2004.10964, Apr 2020. A
36. Yang et al., *Synthetic Continued Pretraining (EntiGraph)*, arXiv 2409.07431, Sep 2024. F (§4–5)
37. *Data-Centric Post-Training for Financial Reasoning*, arXiv 2609.10113, Sep 2026. A (§1)

Small curated SFT and reasoning data

38. Zhou et al., *LIMA*, arXiv 2305.11206, May 2023. A
39. Ye et al., *LIMO*, arXiv 2502.03387, Feb 2025. F
40. Muennighoff et al., *s1: Simple test-time scaling*, arXiv 2501.19393, Jan 2025. F (Table 2)
41. Li et al., *LIMR*, arXiv 2502.11886, Feb 2025. A
42. *Phi-4-Mini-Reasoning*, arXiv 2504.21233, Apr 2025. Via distillation.md ledger #17
43. Guha et al., *OpenThoughts: Data Recipes for Reasoning Models*, arXiv 2506.04178, Jun 2025. F (key findings)
44. *THRIFTY: Cost-Constrained Reasoning-Data Synthesis for SLMs*, arXiv 2611.27436, Nov 2026. A

Verified synthesis, self-improvement and self-play

45. Zelikman et al., *STaR*, arXiv 2203.14465, Mar 2022. A
46. Singh et al., *Beyond Human Data (ReST-EM)*, arXiv 2312.06585, Dec 2023. A
47. Guan et al., *rStar-Math*, arXiv 2501.04519, Jan 2025. F (Tables 1, 5)
48. Zhao et al., *Absolute Zero*, arXiv 2505.03335, May 2025. A plus limitations
49. Huang et al., *R-Zero*, arXiv 2508.05004, Aug 2025. F (§4–5)
50. *SPICE: Self-Play In Corpus Environments*, arXiv 2510.24684, Oct 2025. A
51. *Multi-Solver Disagreement Rewards for Self-Evolving Reasoning Curricula*, arXiv 2608.30035, Aug 2026. A
52. *Reasoning at the Edge of Learnability (SOAR)*, arXiv 2601.18778, Jan 2026. A
53. Pu et al., *Survive or Collapse: Data Gating and Reward Grounding in Self-Play RL*, arXiv 2605.22217, May 2026. A
54. Bae et al., *Online Difficulty Filtering for Reasoning-Oriented RL*, arXiv 2504.03380, Apr 2025. A
55. Stojanovski et al., *Reasoning Gym*, arXiv 2505.24760, May 2025. A
56. Li et al., *OmniSQL / SynSQL-2.5M*, arXiv 2503.02240, Mar 2025. A
57. *Structured Synthetic Reasoning Data for Arithmetic Fine-Tuning of SLMs*, arXiv 2607.18266, Jul 2026. A
58. *SQuaD-SQL*, arXiv 2607.08161, Jul 2026. A
59. *From ICL to SFT: Workload-Adapted Enterprise NL-to-SQL with Fine-Tuned SLMs*, arXiv 2612.20252, Dec 2026. A

Collapse, diversity and verifiers

60. Shumailov et al., *The Curse of Recursion*, arXiv 2305.17493, May 2023. A
61. Gerstgrasser et al., *Is Model Collapse Inevitable?*, arXiv 2404.01413, Apr 2024. A
62. Dohmatob et al., *Strong Model Collapse*, arXiv 2410.04840, Oct 2024. A
63. *Learning from Synthetic Data without Model Collapse in Iterative Instruction Tuning (KITE)*, arXiv 2607.17043, Jul 2026. A
64. *When Does Model Collapse Occur in Structured Interactive Learning?*, arXiv 2605.20151, May 2026. A
65. Guo et al., *The Curious Decline of Linguistic Diversity*, arXiv 2311.09807, Nov 2023. A
66. Huang et al., *From Accuracy to Robustness: A Study of Rule- and Model-based Verifiers in Mathematical Reasoning*, arXiv 2505.22203, May 2025. A

Contamination and evaluation integrity

67. Yang et al., *Rethinking Benchmark and Contamination with Rephrased Samples*, arXiv 2311.04850, Nov 2023. A
68. Zhang et al., *A Careful Examination of LLM Performance on Grade School Arithmetic (GSM1k)*, arXiv 2405.00332, May 2024. A plus Fig. 1
69. *Soft Contamination Means Benchmarks Test Shallow Generalization*, arXiv 2602.12413, Feb 2026. A
70. *Benchleaking Is Accelerating*, arXiv 2611.21315, Nov 2026. A (single preprint)
71. *RLVR Datasets and Where to Find Them (ATLAS)*, arXiv 2605.26971, May 2026. A

Injection robustness

72. Wallace et al., *The Instruction Hierarchy*, arXiv 2404.13208, Apr 2024. A
73. Chen et al., *SecAlign*, arXiv 2410.05451, Oct 2024. A
74. *Know Thy Enemy: InstruCoT*, arXiv 2601.04666, Jan 2026. A

Licences and dataset cards (HF API and files, 2026-12-15)

75. HF API `cardData.license` for: FineWeb-Edu, FineMath, Stack-Edu, Cosmopedia, smollm-corpus, DCLM-baseline, Nemotron-CC-v2/v2.1/CC-Math-v1/Pretraining-SFT-v1, Nemotron-Post-Training-Dataset-v2, OpenMathInstruct-2, OpenThoughts3-1.2M, SynSQL-2.5M, smoltalk2, dolmino-mix-1124, LIMO, s1K-1.1, OpenR1-Math-220k, Magpie-Pro-300K, fineweb-2, When2Call, xlam-function-calling-60k.
76. *NVIDIA Data Agreement for Model Training*, huggingface.co/datasets/nvidia/Nemotron-Pretraining-Dataset-sample/raw/main/LICENSE.md (§§1–3 read).
77. Meta Llama 3 Community License (clause on outputs) and Llama 3.1 Community License (naming and "Built with Llama"), fetched from the Meta repos on HF (read in full).

Project files (read-only)

78. `crates/emp-store/src/query/{model.rs, filter.rs, engine.rs}`, `crates/emp-store/src/lifeapps/sample.rs`, `crates/emp-store/src/life/nlp_dates.rs`, `crates/emp-sheets/src/{lib.rs, parser.rs, printer.rs, functions/mod.rs, workbook/tools.rs}`, `crates/emp-finance/src/rng.rs`.
79. Companion research: `../training.md` (§3–§5, §7–§9), `distillation.md`, `rl-verifiable.md`, `architecture-capacity.md`.

---

## Fact-check

Appended 2026-12-15 by an independent reviewer. Nothing above this heading was edited.

**Method.**
- 33 load-bearing claims were re-checked against primary sources:
  - full arXiv HTML text for 32 papers;
  - arXiv API records for 28 more (existence, dates, abstracts);
  - Hugging Face dataset cards and the API, and the NVIDIA Data Agreement;
  - the repository, read-only.
- All arithmetic was re-run with `nice -n 19 python3 -I fc_arith.py` (§FC.5).
- Labels:
  - **AR**: authors report, re-read in the primary source.
  - **IR**: independently reproduced by a different group.
  - **OD**: our derivation, recomputed here.
  - **UV**: unverified.
- Verdicts:
  - **confirmed**: the source says this, in this setting.
  - **corrected**: the number or wording needs changing.
  - **refuted**: the source says the opposite, or the claim does not follow.
  - **unverifiable**: no primary source settles it.

**Tally.** 33 claims: 22 confirmed (several with a scope caveat), 8 corrected, 1 refuted, 2 unverifiable.

### FC.0 What changes the plan

1. **The strongest "small beats large" anchor is mostly an elicitation artefact.**
   - The arithmetic-SFT paper reports Qwen3-1.7B going from 53.5 to 66.5 on GSM8K after SFT (AR, 2607.18266).
   - The Qwen3 technical report gives the *untuned* Qwen3-1.7B-Base **75.44** on GSM8K, 4-shot CoT (AR, 2505.09388 Table 8).
   - So the fine-tuned model sits **8.94 points below** the vendor's own base score (OD). The "+13" mostly recovers a baseline that the paper's harness under-elicits (4-shot, single sample, exact match).
   - Its seeds are GSM8K *training* problems rewritten by gpt-5-mini (§ line 182), which makes it in-distribution.
   - §0.2, §6.6 and §8 should stop using it as evidence of capability gains.
2. **"+25 to +45 points in-domain" is unanchored by the file's own citations, but a better anchor exists.**
   - Every anchor the file cites is +13 or less, and the largest of them (above) is mostly elicitation.
   - The closest like-for-like precedent is missing from this file: TinyAgent (AR, 2409.00608 §4). It fine-tunes a 1.1B model for 16 closed Mac tools on 80K GPT-4-Turbo-generated examples:
     - success rate 12.71% → 78.89% (+66.18, OD);
     - 80.06% with tool retrieval, against GPT-4-Turbo prompted at 79.08%.
   - That supports the *magnitude*, but only on an eval drawn from the same generator.
   - The direct precedent for the synthetic-vs-human gap that §10 Q2 calls unmeasured is AutoQA (AR, 2010.04806 abstract). It trains on synthetic data plus a filtered auto-paraphraser only:
     - Schema2QA: 62.9% on natural questions, **6.4 points below** training on crowdsourced human paraphrases;
     - Overnight: 69.8%, 5.2 points below.
   - Revised expectation (OD): large gains on generated held-out templates. Expect a **5–7-point haircut on human-written prompts** relative to human-paraphrased data. That replaces the file's "60–80% of the held-out-template gain".
3. **Knowledge-capacity gap versus gpt-oss-20b is about 8.5×, not 10.6–11.2×.**
   - Physics of LMs 3.3 (AR, 2404.05405) finds that a 32-expert MoE loses only about 1.3× capacity relative to dense, and gpt-oss-20b is a 32-expert MoE with 20.9B parameters in total.
   - So 20.9e9 × 2 / 8 / 1.3 = 4.02 GB against 0.47 GB, which is **8.5×** (OD).
   - Counting only non-embedding parameters on our side, as the paper does, gives 11.7×.
   - Against a dense 20B it is 10.6× (total) or 14.6× (non-embedding).
   - The same paper finds **int4 (GPTQ) quantisation cuts capacity to 0.7 bit/param while int8 is lossless**. That matters for a Q4 on-device build; how well it transfers to k-quants is UV.
4. **The v1.1 anneal is weaker for us than §4 implies.**
   - The anchors start from bases without a heavy reasoning stage (PRISM: Granite-3.3, Llama-3.1, Mistral-7B, Nemotron-H; AR, 2603.17074 §9.3).
   - Qwen3 bases already had a **"Reasoning Stage (S2)" of about 5T tokens**, with STEM, code, reasoning and synthetic data up-weighted and an accelerated LR decay (AR, 2505.09388 §3.2). Qwen3.5 is presumed similar (UV).
   - A 2–5B-token anneal is 0.04–0.1% of that stage (OD).
   - MidTool's ">10 points" is +11.13 against SFT-only but **+8.63 when RL follows** (AR, 2608.20314 Table 3).
   - Revised v1.1 expectation (OD): 0 to +5 points, uncertain. It remains an experiment, ranked lower (§FC.4).
5. **The v1.1 decision rule uses the wrong confidence interval.**
   - "±3.5–4.4 at n=500" is the CI of *one* proportion.
   - The difference of two independent runs is **±5.0–6.2**.
   - A *paired* test on the same 500 items gives ±2.8–4.8, depending on how often the two models disagree: discordance 10–30% (OD, §FC.5).
   - Use McNemar's test or a paired bootstrap, and state the discordance rate.

### FC.1 Verdict table (most load-bearing first)

| # | Claim (file §) | Verdict | What the primary source says (setting) | Source | Label |
|---|---|---|---|---|---|
| 1 | Qwen3-1.7B GSM8K 53.5 → 66.5 after 21k structured examples shows small models gaining or beating larger ones (§0.2, §6.6, §8) | **refuted** as interpretation; numbers confirmed | 19,125 train + 2,125 val examples generated by gpt-5-mini-2025-08-07 from GSM8K train problems. Eval: 4-shot, single-sample exact match. Vendor Qwen3-1.7B-Base reports 75.44 (0.6B-Base 59.59) | 2607.18266 §3 (line "Each GSM8K training problem is submitted to GPT-5-mini"); 2505.09388 Table 8 | AR + OD |
| 2 | Knowledge capacity ~10.6× smaller than 20B (§0.10, §8, §A.2) | **corrected** | 2 bit/param needs ~1000 exposures (1 bit/param at 100). MoE with 32 experts costs only 1.3×. int4 drops to 0.7 bit/param. Parameter counts exclude embeddings. Ratio vs gpt-oss-20b: 8.5× (total) / 11.7× (non-embedding) | 2404.05405 (results 1–12); 2508.10925 | AR + OD |
| 3 | rStar-Math 1.5B reaches MATH 87.8 / AIME 46.7 "with a 7B PRM and 64 trajectories" (§8.3) | **corrected** | 87.8 / 46.7 is with **8** trajectories. 64 trajectories gives 88.6 / 46.7. Base System 1: 51.2 / 0.0. Instruct + 72B ORM: 83.4 / 20.0 | 2501.04519 Table 1 | AR |
| 4 | Phi-1 non-similar subset 26.9 vs StarCoder 29.0, so it is not better on uncovered problems (§0.1, §8) | **confirmed, with nuance** | Holds at τ=0.95. At τ=0.9 phi-1 is *ahead* on non-similar (33.8 vs 32.4). The retrained-pruned model leads StarCoder on non-similar at τ=0.95/0.9/0.85. Read it as parity, not a deficit. The authors also report that phi-1 degrades with grammatical errors in prompts (§6) | 2306.11644 Table 3, §6 | AR + OD |
| 5 | Phi-1 50.6% vs StarCoder-prompted 41.5% HumanEval; retrained total 45.1% at τ=0.9/0.8 | confirmed | Weighted recompute (71 similar + 93 non-similar) gives 50.6 / 50.6 / 41.4 | 2306.11644 Table 3 | AR + OD |
| 6 | Phi-4 13B synthetic-only: TQA −14.8 (−7.7 with web rewrites); mix in Table 5 | confirmed | MMLU +0.8, MMLU-Pro +4.0, GSM8K +2.2, HumanEval +12.1, ARC-C 0.0, MBPP +5.0, MATH +4.9, TQA −14.8 vs phi-3-medium | 2412.08905 Tables 3, 5 | AR |
| 7 | LIMO: 3B scores 2.5 on AIME24 vs 63.3 at 32B; Qwen1.5 9.2; NuminaMath-100k 32.3 < base 49.9 | confirmed (scope) | Shows a backbone-size effect. There is no large-data control at 3B, so it does not show curation losing to scale *at 3B* | 2502.03387 | AR |
| 8 | s1 Table 2: "The headline differences sit inside noise" (§1.4) | **corrected** | True only for 59K-full vs s1K (CI [−13.3, +20.0]). 1K-random vs s1K on AIME has CI **[−26.7, −3.3]**, which excludes 0 | 2501.19393 §5 / Table 2 | AR |
| 9 | §1.4 heading: small curated SFT "does not transfer to 1–2B", with s1 cited | **corrected** | s1 is 32B and says nothing about 1–2B. The small-scale evidence is LIMO 3B, Phi-4-mini-reasoning 3.8B (10.0 → 6.7 LIMO / 3.0 s1K, confirmed) and LIMR at 7B. The smallest tested is 3B, so 1–2B is an extrapolation (OD) | 2501.19393; 2504.21233 Table 1; 2502.11886 | AR |
| 10 | LIMR: LIMO/s1 "significantly underperforms at 7B-scale through SFT" | confirmed | AIME24 32.5 (LIMR RL) vs 15.8; MATH500 78.0 vs 65.0 / 55.8 | 2502.11886 | AR |
| 11 | PRISM: +15 to +40 math, "RL only works after it" (§0.4, §4.1) | **corrected** | Gains confirmed (about 27B tokens; science gains "on Granite and hybrid models" only). RL directly on base is "substantially less effective", not useless: modest MATH500/code gains, near-zero AIME. On Granite-3.3-8B, base-RL trails PRISM→RL by about 37 math / 14 code / 5 science | 2603.17074 abstract, §9.3 | AR |
| 12 | MidTool lifts BFCL multi-turn by >10 points at 4B (§0.4, §4.1, §6.6) | **corrected** | SFT 15.50 → 26.63 (+11.13). SFT+RL 19.00 → 27.63 (**+8.63**). The comparison is against SFT-from-base. The released Qwen3-4B scores only 8.88 multi-turn in their harness, so numbers are harness-specific | 2608.20314 Table 3 | AR + OD |
| 13 | OLMo 2 microanneal GSM* 28.5 → 63.5 (35/65), 61.0 (10/90), 2× = 66, 4× = 65; code-form TinyGSM hurt | confirmed, with caveats | GSM* is **200 of the 1,319 GSM8K test items, used as the dev set to choose the mix**; GSM8K "was only partially held-out". The math mix was built to raise GSM8K. 95% CI on 200 items is about ±6.7. The OLMo 2 pretraining mix has little code, which may explain why code-form data hurt (UV for code-heavy Qwen) | 2501.00656 Table 12, §4 and appendix | AR + OD |
| 14 | Llama 3 annealing: +24.0% GSM8K / +6.4% MATH at 8B, negligible at 405B | confirmed, with nuance | The anneal used the GSM8K/MATH **training sets** and evaluated on their validation sets, so it is in-distribution. The production anneal says "We do not include any training sets from commonly used benchmarks". Whether "%" means points or relative is not stated | 2407.21783 §3.1.3 | AR |
| 15 | Domain upsampling: +6.90 MMLU, +8.26 GSM8K, +6.17 HumanEval | confirmed (scale) | The upsampling ran over the last 20% = **200B tokens** of a 1T-token from-scratch 7B run, 40–100× our 2–5B anneal. Best duration 10–20%. The DU mix "should not be used for the entire duration" | 2406.03476 §4, Fig. 2–3 | AR |
| 16 | EntiGraph 39.49 → 56.22, about 80% of the open-book gain | confirmed | RAG gives 60.35. (56.22 − 39.49) / (60.35 − 39.49) = 0.802. Llama 3 8B; 1.3M → 455M tokens from gpt-4-turbo; Rephrase-CPT scales poorly | 2409.07431 §4–5 | AR + OD |
| 17 | Re-warm + re-decay + replay matches re-training | confirmed (scope) | 405M and 10B; replay 5% (English) / 25% (German) of the **actual previous pretraining data**, base → base. Our DCLM/Cosmopedia replay is only a proxy for Qwen's undisclosed mix | 2403.08763 | AR |
| 18 | Survive or Collapse: a strict gate is sufficient under every reward variant | confirmed | Python output prediction plus a DSL twin, Qwen3-4B-Base; also reports a "Grounded Proposer Paradox" | 2605.22217 | AR |
| 19 | R-Zero pseudo-label accuracy 79.0 → 63.0 | confirmed, with nuance | The authors say the decline is "not the primary, nor even the sole" driver of collapse. 0.6B collapses at 70.6% accuracy while 4B tolerates 48.8%, so smaller models are *more* fragile | 2508.05004 | AR |
| 20 | Absolute Zero +5.7 / +10.2 / +13.2 at 3B / 7B / 14B | confirmed | Coder bases; "uh-oh moment" with Llama-3.1-8B | 2505.03335 | AR |
| 21 | OpenThoughts: 1,000+ ablations; 16× answers per question; QwQ-32B a better teacher; no verification or filter gave significant gains | confirmed | Also found but not mentioned in the file: picking questions from 1–2 strong sources beats mixing 8–16 sources. The student is 7B | 2506.04178 | AR |
| 22 | Soft contamination: +10–11 at natural rates, up to +22 controlled | confirmed | v2, Nov 2026. 76% of CodeForces and 100% of MBPP items have semantic duplicates. The effect varies by benchmark | 2602.12413 | AR |
| 23 | Rephrased test items let a 13B reach GPT-4 level; 8–18% HumanEval overlap | confirmed | Llama-2-13B MMLU 85.9 after rephrased-sample training; CodeAlpaca contains 12.8% rephrased HumanEval | 2311.04850 | AR |
| 24 | FinePhrase: generator size above ~1B gives no benefit; a 1.7B rephraser is about 30× cheaper | confirmed for **pretraining utility**; **corrected** as support for slot-preserving paraphrase | Gemma-3 1B 15.31 vs 27B 14.76. Instruction adherence: SmolLM2 produced complete outputs only 68% of the time, Qwen3 100%. Measured throughput is about 9,200 tok/s per **H100** with suffix-32 speculative decoding, so §A.5's 10–30k tok/s per H200 is optimistic at the top end | 2604.13977 | AR + OD |
| 25 | NVIDIA Data Agreement terms (§5.3) | confirmed + additions | Also §2.2.3: may not cause the data to become subject to an open-source licence. §3.3: stop using and delete **within 14 days** of termination | NVIDIA Data Agreement v. Aug 15 2025 (re-fetched) | AR |
| 26 | Llama 3 "will not use ... to improve any other large language model"; Llama 3.1 "Llama" name prefix; HF licence fields | confirmed + addition | smoltalk2's card has no licence field, but its README says new subsets are Apache-2.0. Some subsets are Llama-derived (e.g. a Llama-Nemotron reasoning subset, a Tulu-3 Llama-3.1 preference mix) and must be excluded subset by subset | Llama 3 / 3.1 licences; HF API 2026-12-15 | AR |
| 27 | Nemotron-CC skipped the FineWeb-Edu classifier "for license issue" | confirmed | Exact quote present; HQ subset +5.6 MMLU | 2412.02595 | AR |
| 28 | OmniSQL rivals leading closed models | confirmed (scope) | 2,544,390 samples, 16,583 DBs. Smallest model is **7B**; no 1–2B result | 2503.02240 | AR |
| 29 | gpt-oss-20b MMLU 80.4 / 84.0 / 85.3 ("not re-fetched") | confirmed | 20.9B total, 3.6B active, 32 experts with top-4, 24 layers | 2508.10925 | AR |
| 30 | Repo: FilterOp 24, PropType 25, AggFn 18, nesting ≤3, MAX_WINDOW 500, seed 3,618 lines | confirmed | `model.rs:221/885/1019`; `filter.rs` MAX_FILTER_DEPTH=3, MAX_CONDITIONS=100; `engine.rs:15` | repository (read-only) | OD |
| 31 | "~150 valid (type, op) pairs"; "~235 functions (222 spec!/lspec! + ~15 literal)" (§3.2, §3.5) | **corrected** | `ops_for` × `class_of` gives **229** (PropType, op) pairs and 70 class-level pairs. Sheets registers **238** functions (231 `fspec!` + 7 `lspec!`, no literal entries; a test asserts >230) | `filter.rs:68`; `emp-sheets/src/functions/*.rs` | OD |
| 32 | +25 to +45 points in-domain over prompted base (§0.9, §6.6, ledger #1) | **unverifiable** | No cited anchor supports this magnitude. TinyAgent (+66.18 at 1.1B, same-generator eval) supports it only for generated evals. AutoQA suggests a 5–7-point haircut on natural phrasing | 2409.00608; 2010.04806 | OD |
| 33 | Rephraser throughput 10–30k output tok/s per H200; 1B tokens for $46–139 (§A.5) | **unverifiable** (assumed); measured anchor is lower | 9,200 tok/s per H100 gives 30.2 H100-h per 1B tokens: $75–121 at $2.5–4/h. Scaling by H200/H100 bandwidth (about 1.4×, UV) gives about 13k tok/s, or about $107 at $5/h | 2604.13977; §FC.5 | OD |

Also checked and confirmed:
- SmolLM2 cost "around 1e23 FLOPs, or $250,000 USD" (2502.02737).
- GSM1k drops of up to 8%, r²=0.36 (2405.00332).
- SecAlign <10% optimisation-based ASR at about 7–8B (2410.05451).
- §A.3 compute rows.
- §A.4 pool arithmetic.
- 2026 preprints exist with the titles and dates the file gives, checked via the arXiv API: 2607.17043, 2611.21315, 2611.27436, 2605.26971, 2609.01532, 2607.28109, 2601.21725, 2609.10113, 2608.30035, 2601.18778, 2605.20151, 2605.08472, 2612.20252, 2607.08161, 2601.04666.

Minor date fix: 2510.03264 was first posted on **2025-09-26**, not in Oct 2025.

### FC.2 Overclaims

1. **§0.2 overstates the evidence for "small beats much larger general models".**
   - It names four examples. The arithmetic SFT does not beat anything; it ends below its own vendor base (FC.0-1).
   - OmniSQL's smallest model is 7B.
   - rStar-Math needs a 7B PPM, so about 8.5B parameters run at test time.
   - Phi-1's win is confined to covered problems.
   - Only TinyAgent and Octopus v2 (not cited in this file) show ≤2B models beating GPT-4-class models, and both use same-distribution in-domain evals.
2. **§0.10 and §8 use the dense-model capacity ratio (10.6–11.2×) against an MoE baseline.** The correct ratio against gpt-oss-20b is about 8.5× (FC.0-3). The qualitative conclusion stands.
3. **§6.6 and ledger #1 give "+25 to +45" with "strong" evidence.** The *direction* is strongly supported. The *magnitude* is OD with no matching anchor in the file. It should carry an "unmeasured" label until the pilot.
4. **§0.4 and §4.1 say "RL only works after it" and ">10 points".** Both are stronger than the sources (FC.1 #11, #12).
5. **§1.4 cites s1 as evidence about 1–2B** and calls all of s1's differences noise (FC.1 #8, #9).
6. **§8.3 attributes rStar's 87.8 to 64 trajectories.** It needs only 8; 64 gives 88.6. This understates rather than overstates rStar, but the number is wrong.
7. **§1.3 and §6.5 use FinePhrase's "1B generator is enough" for a slot-preserving paraphraser.** FinePhrase measured pretraining utility, not fidelity. Its 1.7B generator completed only 68% of outputs.
8. **§1.3 cites OLMo 2's GSM* +35 as a mid-training effect.** It was measured on the 200-item dev set used to *select* the mix, with GSM8K-style math data in the mix. It is in-distribution and has selection bias.
9. **The v1.1 decision rule** is a single-proportion CI applied to a two-model difference (FC.0-5).
10. **Ledger #13** ("LoRA ... low forgetting") is softer than the evidence. LoRA forgets less than full FT (2405.09673), but still forgets. Forgetting has an inverse linear relation to fine-tuning gain and grows with update steps, and early stopping does not avoid it (2401.05605).
11. **§3.5 cell counts** (~150 pairs, ~235 functions) are low. With 229 pairs × 400 the db_query family is 91,600 instances, not 60,000. Positives become 229,100 and the pool about 337k instances / about 330M tokens (OD, FC.5). This is minor and not a budget risk.

### FC.3 Missed items

| Item | Importance | Why |
|---|---|---|
| **AutoQA (2010.04806, Oct 2020) and Genie (1904.09020, Apr 2019)**: template-synthesised canonical utterances plus auto-paraphrase for database semantic parsing | **major** | This is direct prior art for `emp-datagen`'s Renderer + paraphraser, and it answers §10 Q2. AutoQA with synthetic data only: 62.9% on natural Schema2QA questions, 6.4 below human-paraphrase training; Overnight 69.8%, 5.2 below. Genie: 62% on realistic inputs, using crowdsourced paraphrases. Both are pre-LLM parsers, so the gap for a 2B LLM is UV, but this is the best available prior. AutoQA's *filtered* auto-paraphraser (keep only paraphrases the current parser maps to the same logical form) is the same idea as our slot round-trip filter |
| **Qwen3 base GSM8K 75.44 vs the arithmetic-SFT 66.5** | **major** | It removes the main numeric anchor for the in-domain gain and for "small beats large" (FC.0-1) |
| **Physics 3.3 MoE (1.3×), int4 (0.7 bit/param) and junk-data results** | **major** | They change the knowledge-gap ratio vs gpt-oss-20b (8.5×) and the deployed-model capacity. The paper also finds that junk data at a 1:7 ratio cuts capacity about 20×, and that **prepending a domain/source token** reduces this to about 2×. That is a near-free intervention for any anneal or SFT that mixes generated and web text |
| **Qwen3's ~5T-token reasoning stage (S2) already in the base** | **major** | Mid-training gains measured on bases without such a stage (PRISM, OLMo 2, Llama 3) overstate what a 2–5B anneal adds to a Qwen-family base (FC.0-4) |
| **TinyAgent (2409.00608) and Octopus v2 (2404.01744)** | **major** for §6.6 and §8 (cited only in training.md) | The closest ≤2B precedents: 1.1B 12.71 → 78.89% vs GPT-4-Turbo 79.08%; Octopus v2 2B 99.524% vs GPT-4 98.571% on in-domain Android function calls. Both use same-generator evals. They are also cautionary: TinyAgent trained on GPT-4-Turbo outputs, which our licence policy excludes |
| **Paired significance test for A/B decisions** | major (methodology) | See FC.0-5; affects every adopt/reject gate |
| Scaling laws for forgetting (2401.05605, Jan 2024) | minor | LoRA still forgets. There is an inverse-linear relation between fine-tuning gain and forgetting, and forgetting grows with steps. It tempers ledger #13 and supports replay |
| OpenThoughts: 1–2 high-quality question sources beat mixing 8–16 | minor | Relevant to the general-replay mix and the teacher-question pool |
| Phi-1's own robustness limitation (§6: degrades with grammatical errors in the prompt) | minor | Direct evidence of the template-artefact risk that paraphrase families address |
| FLAME (2301.13779): a 60M formula model beats Codex Davinci (175B) and Cushman (12B) in 10 of 14 repair/completion settings | minor | An inline-tier precedent for sheets formulas (cited in other companion files, not here) |
| NL2Formula (2402.14853): 70,799 NL–formula pairs, 21,670 tables, 37 functions | minor | A candidate external eval for the formula family (licence not checked, UV) |
| Hammer (2410.04587) function masking; ToolACE (2409.00920) API-pool synthesis | minor | Hammer tackles overfitting to function and parameter names, which is relevant to our fixed tool names; masking is a cheap augmentation |
| Faith and Fate (2305.18654) | minor | Transformers solve compositional tasks by linearised subgraph matching. This supports the file's expectation of losses on the compositional split |
| Let Me Speak Freely (2408.02442) | minor | Strict format constraints degrade reasoning. Keep free-form thinking before the grammar-constrained call, and measure with the grammar on and off |
| 2507.10532 (Qwen2.5 contamination; clean RandomCalculation generator) | minor | Cited in companion files. Relevant because our base is Qwen-family and our gates use public math evals |
| NVIDIA agreement §2.2.3 and the 14-day deletion window | minor | Operational: datasets must be deletable within 14 days, so keep the Nemotron-derived shards separable |
| Domain upsampling scale (200B tokens) and Llama 3's in-distribution anneal | minor | Both cited as anneal evidence. Neither is at our 2–5B-token, post-hoc scale |

### FC.4 Corrected ranked technique ledger

Re-ranked by expected value per cost for a 1–2B model. Δ marks a change from §7. Gains are OD unless marked.

| # | Technique | Revised expected gain | Evidence for magnitude at ≤2B | Δ vs §7 |
|---|---|---|---|---|
| 1 | Engine-grounded procedural tasks | Large on generated held-out templates. Human-written prompts lose about 5–7 points against human-paraphrase data. The +25–45 is unmeasured; set it in the pilot | direction strong; magnitude moderate (TinyAgent +66 on a same-generator eval, AR; AutoQA gap, AR). Arithmetic-SFT anchor removed | anchor replaced; magnitude now labelled unmeasured |
| 2 | Held-out splits + semantic decontam + **paired** A/B test | prevents illusory +10 to +22; makes v1/v1.1 decisions valid | strong (2311.04850, 2602.12413, 2405.00332) | ↑ from 3: it gates every other row |
| 3 | Re-execution verification of every action | +3 to +10 vs unverified labels | moderate | ↓ from 2 |
| 4 | Paraphrase families + slot round-trip (AutoQA-style filtered paraphraser) | +2 to +8 on human prompts | moderate (AutoQA, EntiGraph, WRAP). FinePhrase supports cost only, not fidelity | ↑ from 6; cost about $75–140 per 1B tokens at measured throughput |
| 5 | Coverage grid with weak-cell boosting (229 type-op cells) | +3 to +8 | moderate | cell count fixed |
| 6 | Hard negatives, should-not-act, injection carriers | −50% to −80% wrong actions (relative) | moderate; small-scale transfer UV | — |
| 7 | General replay 20–30% in SFT | protects −1 to −5 general points | strong; proxy replay is a caveat (2403.08763 used the real pretraining data) | — |
| 8 | Edge-of-competence RL pool | +3 to +8 over SFT | moderate | — |
| 9 | **Domain/source tag tokens on generated text (new)** | protects capacity when mixing generated and web text; gain UV | moderate (2404.05405: junk 1:7 costs 20× capacity, a domain token cuts that to 2×; synthetic biographies) | new |
| 10 | Teacher answer multiplicity; few high-quality question sources | +1 to +4 | moderate (OpenThoughts) | note added |
| 11 | Domain mid-training anneal on base (v1.1) | **0 to +5**, uncertain; risk −1 to −3 general plus the rebuild cost | weak for our path (Qwen3 base already has a ~5T reasoning stage; MidTool +8.63 with RL) | ↓ from 9; range cut |
| 12 | Book-organised NL worked-example docs | +0.5 to +1.5 within an anneal | weak-moderate | — |
| 13 | Souping / merge-back | +0.5 to +2; long-context recovery | moderate | — |
| 14 | LoRA inline adapters | in-domain gain below full FT; **forgets less, not none** | moderate (2405.09673; 2401.05605) | wording |
| 15 | Free-form thinking before grammar-constrained call | protects reasoning under constrained output; magnitude UV | weak-moderate (2408.02442) | new |
| 16 | LESS-style selection | 0 to +2 | moderate, mixed | — |
| 17 | Rho-1 token selection in an anneal | 0 to +3 | weak-moderate | — |
| 18 | Learned challenger (v2) | 0 to +3 on compositional split | weak; small models collapse *earlier* (R-Zero 0.6B at 70.6%) | caveat |
| 19 | Reasoning-trace SFT | 0 to +3 math | weak-moderate | — |
| 20 | Tiny curated SFT (LIMO/s1) | −5 to +2 | strong negative at 3–7B; 1–2B extrapolated | scope wording |
| 21 | Ungrounded self-play | negative | strong negative | — |
| 22 | Procedural abstract pretraining warm-up | n/a | inapplicable | — |

**"Beats 20B" bottom line (OD).** The §8 answer stands: yes on closed in-harness tasks against an *untuned, prompted* 20B; no on raw intelligence. Its evidence base needs three repairs:
- Drop the arithmetic-SFT anchor.
- Add TinyAgent and Octopus v2, and add AutoQA's 5–7-point natural-language haircut.
- Restate the knowledge gap as about 8.5× versus gpt-oss-20b.

No source reviewed shows a ≤2B model matching a 20B-class model on held-out, human-written, compositional prompts. The claim should stay scoped to the in-domain human-written eval, with a paired test.

### FC.5 Arithmetic (run here)

`nice -n 19 python3 -I work-data-synthesis/fc-scripts/fc_arith.py` — inputs are AR values from the cited tables; every line below is OD.

```text
== F1 Phi-1 Table 3 weighted totals (tau=0.95; n_sim=71, n_non=93)
  phi-1 total 50.6 | retrained (pruned) 50.6 | StarCoder-Prompted 41.4 (paper prints 41.5)
  non-similar gap phi-1 vs StarCoder by tau: 0.95 -2.1 | 0.9 +1.4 | 0.85 -1.7 | 0.8 -2.0
== F2 Qwen3 base vs 2607.18266
  1.7B: 66.5 - 53.5 = +13.0 ; vendor base 75.44 - 66.5 = 8.94 below
  0.6B: 49.1 - 36.5 = +12.6 ; vendor base 59.59 - 49.1 = 10.49 below
== F3 rStar-Math: 8 traj 87.8/46.7 ; 64 traj 88.6/46.7
== F4 OLMo 2 GSM* (n=200, p=0.635): 95% CI +/- 1.96*sqrt(p(1-p)/n) = +/-6.7 pts
== F5 EntiGraph: (56.22-39.49)/(60.35-39.49) = 0.802
== F7 Knowledge capacity at 2 bit/param (Physics 3.3)
  small total 1.882B -> 0.470 GB ; small non-emb 1.373B -> 0.343 GB
  dense 20B -> 5.00 GB ; gpt-oss-20b 20.9e9*2/8/1.3 -> 4.02 GB
  dense20 / small: 10.6x (total), 14.6x (non-emb)
  gpt-oss / small: 8.5x (total), 11.7x (non-emb)
  small at int4 GPTQ 0.7 bit/param: 0.165 GB (total), 0.120 GB (non-emb)
== F8 6ND for 5B-token anneal on 1.882B = 5.646e19 FLOPs
  H200 989 TF: MFU .45 35.2 h $176 | .30 52.9 h $264 | .20 79.3 h $396
  A100 312 TF: MFU .45 111.7 h $279 | .30 167.6 h $419 | .20 251.3 h $628
== F9 pool: negatives 197,500*0.32/0.68 = 92,941 ; total 290,441   (file correct)
   with 229 pairs*400: positives 229,100 ; negatives 107,812 ; total 336,912 (OD)
== F10 rephraser at measured 9,200 tok/s per H100: 1e9/9200/3600 = 30.2 h
   $75 at $2.5/h, $91 at $3/h, $121 at $4/h ; REWIRE/SmolLM2 ratio 15*30/8 = 56.25
== F11 eval CI at n=500 (95%)
   single proportion: +/-4.4 (p=.5), +/-3.5 (p=.8)
   unpaired difference: +/-6.2 (p=.5), +/-5.0 (p=.8)          = 1.96*sqrt(2p(1-p)/n)
   paired, discordance d: +/-2.8 (d=.10), +/-3.9 (.20), +/-4.8 (.30)  ~ 1.96*sqrt(d/n)
== F12 valid (PropType, op) pairs: Text 9x8 + Number 4x8 + Select 2x7 + Multi 1x6 + Date 3x9
   + Check 1x3 + Relation 1x4 + Files 1x2 + Dynamic 3x23 = 229 ; class level 70
== F13 sheets registrations: 231 fspec! + 7 lspec! = 238
== TinyAgent 1.1B: 78.89 - 12.71 = +66.18 ; AutoQA gap 6.4 (Schema2QA), 5.2 (Overnight)
== Qwen3 S2 share: 2e9/5e12 = 0.04% ; 5e9/5e12 = 0.10%
```

### FC.6 Sources consulted in this fact-check

Full text (arXiv HTML) was re-read for these papers. Each entry gives the date first posted.
- 2306.11644 Phi-1 (Jun 2023)
- 2311.04850 Rephrased samples (Nov 2023)
- 2403.08763 Continual pretraining (Mar 2024)
- 2404.05405 Physics of LMs 3.3 (Apr 2024)
- 2405.00332 GSM1k (May 2024)
- 2406.03476 Domain upsampling (Jun 2024)
- 2407.21783 Llama 3 (Jul 2024)
- 2409.00608 TinyAgent (Sep 2024)
- 2409.07431 EntiGraph (Sep 2024)
- 2404.01744 Octopus v2 (Apr 2024)
- 2410.05451 SecAlign (Oct 2024)
- 2412.02595 Nemotron-CC (Dec 2024)
- 2412.08905 Phi-4 (Dec 2024)
- 2501.00656 OLMo 2 (Jan 2025)
- 2501.04519 rStar-Math (Jan 2025)
- 2501.19393 s1 (Jan 2025)
- 2502.02737 SmolLM2 (Feb 2025)
- 2502.03387 LIMO (Feb 2025)
- 2502.11886 LIMR (Feb 2025)
- 2503.02240 OmniSQL (Mar 2025)
- 2504.21233 Phi-4-mini-reasoning (Apr 2025)
- 2505.03335 Absolute Zero (May 2025)
- 2505.09388 Qwen3 (May 2025)
- 2506.04178 OpenThoughts (Jun 2025)
- 2508.05004 R-Zero (Aug 2025)
- 2508.10925 gpt-oss (Aug 2025)
- 2602.12413 Soft contamination (Feb 2026, v2 Nov 2026)
- 2603.17074 PRISM (Mar 2026, v3)
- 2604.13977 FinePhrase (Apr 2026)
- 2605.22217 Survive or Collapse (May 2026)
- 2607.18266 Arithmetic SLM (v1 May 2026; CC BY-NC-SA)
- 2608.20314 MidTool (Aug 2026)

Abstract and metadata only (arXiv API):
- 1904.09020 Genie
- 2010.04806 AutoQA
- 2301.13779 FLAME
- 2305.18654 Faith and Fate
- 2401.05605 Forgetting scaling laws
- 2402.14853 NL2Formula
- 2408.02442 Let Me Speak Freely
- 2409.00920 ToolACE
- 2410.04587 Hammer
- 2507.10532
- 2510.03264
- the 2026 ids listed under FC.1

Licences:
- NVIDIA Data Agreement for Model Training (v. Aug 15 2025)
- Hugging Face API and cards for Nemotron-CC-v2, Nemotron-CC-Math-v1, FineWeb-Edu, FineMath, Cosmopedia, DCLM-baseline, OpenThoughts3, OpenMathInstruct-2, Magpie-Pro-300K-Filtered, When2Call, xLAM-60k, OpenR1-Math and smoltalk2, all fetched 2026-12-15
- the Llama 3 licence text and a saved copy of the Llama 3.1 licence (the 3.1 re-fetch was gated)

Repository (read-only):
- `crates/emp-store/src/query/{model.rs, filter.rs, engine.rs}`
- `crates/emp-sheets/src/functions/*.rs`
- `crates/emp-store/src/lifeapps/sample.rs`, where `generate` uses its own `Rng`, not SplitMix64
- `crates/emp-finance/src/rng.rs`
- `src/backend/mock/seed/`

Disputed or failed replication:
- None of the checked results has a published failed replication.
- Two are single-group harness results whose baselines disagree with the vendor's numbers: 2607.18266 and MidTool's Qwen3-4B baseline.
- 2611.21315 (benchleaking) is a single preprint.

## Gap-fill

Appended 2026-12-15 by a gap-filling researcher. Nothing above this heading was edited.

**Scope.** The six items that §FC.3 marked **major**:
1. AutoQA and Genie.
2. Qwen3-1.7B-Base GSM8K 75.44.
3. Physics of LMs 3.3: MoE, int4, junk data and domain tokens.
4. Qwen3's ~5T-token Reasoning Stage (S2).
5. TinyAgent and Octopus v2 as anchors.
6. Paired significance testing for v1 vs v1.1 and for model vs 20B.

**Method.**
- Full text re-read from arXiv HTML: 1904.09020, 2010.04806, 2010.06595, 2404.01744, 2404.05405, 2409.00608, 2411.00640, 2501.01956, 2505.09388, 2508.10925, 2607.18266.
- ACL Anthology PDFs: Koehn 2004 (W04-3250), Dror et al. 2018 (P18-1128).
- arXiv API record only: 1906.06442.
- Arithmetic: `nice -n 19 python3 -I work-data-synthesis/gf/scripts/gf_arith.py`. Output is in §GF.8.
- Builds on these companion files and does not repeat them:
  - `benchmarks-honesty.md` §6.6: paired bootstrap clustered by template, exact McNemar, Holm with m=8, sample-size table.
  - `evaluation.md` §4.9 (G15).
  - `base-models-2026.md` §1–2: the new model line-up.
- Labels as in §FC: **AR** authors report; **IR** independently reproduced; **OD** our derivation; **UV** unverified.

**Context change since §8 was written.** `base-models-2026.md` (same date) set the **default to Qwen3.5-4B** (4.21B text LM; 4.66B with vision and MTP). The runner-up is **MiniCPM5-2B** (2.52B). The arithmetic below covers both, plus the 1.882B this file assumed.

### GF.0 What changes (plain statement)

**Conclusions.**
1. **Direct prior art supports the template-plus-paraphrase plan in §3, with two corrections this file lacks.**
   - The paraphrase filter is not optional. AutoQA's *unfiltered* paraphrases scored **9.8 points below using no paraphrases at all**, and 18.1 points below the filtered pipeline (AR, 2010.04806 Table 5, dev set).
   - A test drawn from the generator's own distribution overstates accuracy on real inputs by about **25 points**. Genie scored 87% on its paraphrase test against 62–63% on realistic inputs (AR, 1904.09020 §5). Both systems are pre-LLM parsers; the size of this gap for a 2–4B LLM is UV.
2. **The anchors where a ≤2B model "matches" a frontier model show parity, not superiority.**
   - TinyAgent's 1.1B vs GPT-4-Turbo is +0.98 points, about 10 of ~1,023 items.
   - Octopus v2 vs GPT-4 is 2 of 210 items.
   - Neither difference is statistically significant (OD, §GF.5). Both evals come from the same generator as the training data.
3. **The knowledge-capacity gap shrinks with the new default.**
   - At 2 bit/param on both sides, Qwen3.5-4B stores about **3.8× less** than gpt-oss-20b, and 4.8× less than a dense 20B. The file's 1.882B was 8.5× (OD).
   - If Physics Result 8 transfers to llama.cpp quants, shipping our model at post-hoc 4-bit could widen the gap to ~10.9× (UV).
   - gpt-oss-20b does not pay that penalty in the same way: its MoE weights are MXFP4, applied during post-training (AR, 2508.10925 §2.1).
4. **The v1.1 anneal (§4.3) is undetectable with the planned eval.**
   - The fact-check already cut its expected gain to 0 to +5 points.
   - At n=500, the paired minimum detectable effect (80% power) is 4.0–6.9 points with independent items, and 5.5–9.5 points with template clustering at a design effect of 1.9 (OD).
   - So a v1.1 decision at n=500 will almost always read "no significant difference".
5. **Domain and source tags have stronger support than §FC.4 recorded.**
   - Physics Result 12 (synthetic data, AR).
   - MeCo, from an independent group, at 600M–8B on real web data: +1.0 average at 1.6B, equal to using 33% less data (IR for the direction; 2501.01956 Table 1).
   - Tagged back-translation in machine translation (AR, 1906.06442).
   - The effect on continued pretraining or SFT of an instruct model remains UV.
6. **The 53.5 → 66.5 GSM8K gain is real (z=6.9) but measures elicitation.**
   - The fine-tuned 1.7B stays 8.94 points below the vendor's own base score, and 12.1 points below Qwen3-4B in the same harness (OD).
   - FC.0-1 already covers this. New rule: score every baseline at its best elicitation before claiming a fine-tune gain (§GF.2).

**Technique ledger.** Changes against §FC.4 (full table in §GF.7):
- Filtered paraphrase plus lexical auto-annotation moves up to #3, and the filter becomes mandatory.
- New #9: canonical gold programs (Genie: +4.7 to +8.0).
- New #11: mix rendered and paraphrased data.
- New #12: deployment-precision gate.
- Source tags (#10) are upgraded to "moderate, IR for direction".
- The v1.1 anneal drops to #16 and runs only if the eval is large enough to detect it.
- The paired gate (#2) now has a concrete pre-registered design (§GF.6).

**"Beat 20B" answer.** The verdict is unchanged; the scope and numbers are sharper.
- **Plausible, in one setting only.** Our in-domain, human-written, held-out eval, against a *prompted* gpt-oss-20b with the same tool schema and grammar, shown by a pre-registered paired test (§GF.6).
  - The literature shows parity at best for ≤2B models, and only on same-generator evals. No source reviewed shows a ≤2B model significantly beating a frontier or 20B-class model.
- **No on raw intelligence or complex mathematics.**
  - The 4.21B default narrows the knowledge gap from 8.5× to ~3.8×. That model-size decision matters more here than any data technique.
  - No source reviewed closes the remaining gap.
- **n=500 is too small to support the claim.**
  - At a 5-point margin, a "beats" claim needs about 626–940 independent paired items (discordance ψ 0.2–0.3).
  - If items cluster by writer or scenario (design effect 1.9), it needs about 1,190–1,790 (OD).

### GF.1 AutoQA and Genie: direct prior art for `emp-datagen`

**Settings (AR).**

| | AutoQA (2010.04806; Oct 2020; EMNLP 2020) | Genie (1904.09020; Apr 2019; PLDI 2019) |
|---|---|---|
| Task | Natural language → ThingTalk queries over Schema.org data (Schema2QA domains), plus Overnight | Natural language → ThingTalk compound commands for the Almond assistant |
| Parser | BERT-LSTM, ~128M | MQAN (pre-BERT) |
| Synthesis | ~800 generic templates. Per domain: 270,081 synthesised sentences plus ~291,557 auto-paraphrases (§6.1) | 35 construct, 42 compound and 68 filter/parameter templates, plus 1,119 primitive templates (8.5 per function). 1,724,553 synthesised sentences (§3, §5) |
| Paraphrase | BART-large fine-tuned on ParaBank 2 (5M pairs). Top-p 0.9 at temperatures 0.3/0.5/0.7/1.0, 5 outputs per round. **A paraphrase is kept only if a parser trained on synthetic data alone maps it back to the same logical form** (§5.2) | 24,451 crowd paraphrases. PPDB augmentation and parameter expansion give 3,649,222 training sentences, 19% of them paraphrases (§5) |
| Test inputs | Schema2QA: crowdworkers were shown the list of attributes and asked for natural questions. Overnight: test set paraphrased from the same synthetic sentences as training (§6, §6.3) | Realistic inputs: cheatsheet users wrote commands *after the cheatsheet was removed* (n=227), plus IFTTT descriptions (n=113). Paraphrase test: n=1,274. Validation: n=1,480 (§5) |
| Metric | Exact logical-form match. Overnight also reports answer accuracy | Exact program match |

**Results (AR; differences OD).**

| Finding | Number | Source |
|---|---|---|
| AutoQA (no human data) vs manual annotation + human paraphrase | 62.9 vs 69.3 on the Schema2QA test: **−6.4** | 2010.04806 Table 4 |
| Synthetic only (canonical annotations, no paraphrase) | 37.6. AutoQA closes **79.8%** of the gap from 37.6 to 69.3 | Table 4 |
| Dev ablations against AutoQA's 67.4 | Without auto-annotation 53.5 (−13.9). Without auto-paraphrase 59.1 (−8.3). **Without the paraphrase filter 49.3 (−18.1)** | Table 5 |
| Unfiltered paraphrasing vs no paraphrasing | 49.3 vs 59.1: **−9.8** | Table 5 |
| Overnight | Answer accuracy 69.8 vs 75.0 (−5.2). Logical form 55.6 vs 61.6 (−6.0) | Table 6 |
| Diversity | ~35% higher distinct-1 and ~60% higher distinct-2 than Schema2QA's training set. Adding more synthetic data did not help | §6 |
| Cost and limits | ~$33 per domain. The authors "suspect the methodology to be less effective for domains full of jargon" (an expectation, not a measurement) | §6.1, §7 |
| Human paraphrasers changed the meaning | 17% of human paraphrases changed the logical form (cited from Wang et al. 2015) | §5.1 |
| Genie: paraphrase test vs realistic inputs | 87% vs 62% cheatsheet (Wilson 95% CI 55.7–68.2) and 63% IFTTT (53.6–71.2): **−24 to −25** | 1904.09020 §5 |
| Genie: validation on programs unseen in training | 68% overall vs 30% on unseen programs (−38) | §5 |
| Genie: synthesis + paraphrase vs either alone (paraphrase test / validation / cheatsheet / IFTTT) | Both: 87 / 68 / 62 / 63. Paraphrase only: 82 / 55 / 46 / 49. Synthesised only: 48 / 56 / 53 / 51. Combined beats each alone by **+9 to +16** on the realistic sets. The authors' summary: +15 realistic and +17 IFTTT against paraphrase only | §1, §5 |
| Genie: canonicalisation ablation (paraphrase test / validation / new programs) | Without it 80.0 / 63.2 / 21.9, against 87.1 / 67.9 / 29.9: **+7.1 / +4.7 / +8.0** | §5 ablation table |
| Genie: other ablations | Keyword parameters +3.1 / +1.3 / +4.9. Parameter expansion +8.8 / +1.6 / −0.6 | §5 ablation table |
| Earlier ThingTalk parser, trained on paraphrases only | 95% on its paraphrase test, 48% on new combinations, ~40% on realistic inputs | §1 |

**Status.** Every number is AR. No failed replication was found. Both papers come from the same Stanford group, so nothing here is IR. Both are pre-LLM.

**What this means for `emp-datagen` (OD).**
1. **Filter every paraphrase by round trip.**
   - The slot round-trip filter in §3.4 is the right idea, and AutoQA shows it is essential.
   - Implementation: parse each paraphrase with the v0 model and keep it only if the resulting call or QuerySpec executes to the same result as the gold.
   - Track the discard rate as a KPI.
2. **Lexical auto-annotation is worth more than sentence paraphrase.**
   - AutoQA's biggest single contributor (−13.9 without it) was generating many alternative phrases per attribute *before* the templates run.
   - The Renderer should therefore take per-field lexicons, generated once by a teacher and filtered the same way. This is far cheaper than paraphrasing every sentence.
3. **Mix rendered and paraphrased data; never replace one with the other.** Genie's combined data beat each source alone by 9–16 points on realistic sets.
4. **Canonicalise gold programs.**
   - Genie's canonical form (sorted parameters, normalised filters) is worth +4.7 to +8.0.
   - For us this means a normalised QuerySpec: filter conditions sorted, numbers normalised, one canonical form per meaning. The Rust engine can produce it, so the cost is low.
5. **Build the human-written eval like Genie's and Schema2QA's, not like Overnight's.**
   - Show writers the feature list, then hide it before they write.
   - Never ask writers to paraphrase our template outputs. Overnight's paraphrase-built test gave the smallest gap (5.2) because it shares the synthetic distribution.
6. **Report two gaps on every release; until they are measured, assume both are large.**
   - The 5–7-point "haircut" in §FC is the *training-data* gap: auto vs human paraphrase, measured on a natural test.
   - The *eval* gap (generated held-out vs natural inputs) was ~25 points for Genie.
   - Both are UV for a pretrained 2–4B LLM. LLM pretraining probably shrinks them (UV).
7. **Finance and tax wording is jargon-heavy.** AutoQA's authors expect weaker results in such domains (AR as an expectation; UV as a fact).

### GF.2 Qwen3-1.7B-Base GSM8K 75.44 and elicitation

| Model / checkpoint | GSM8K | Setting | Source |
|---|---|---|---|
| Qwen3-0.6B-Base | 59.59 | 4-shot CoT, vendor harness | 2505.09388 Table 8 (AR) |
| Qwen3-1.7B-Base | **75.44** (MATH 43.50, MMLU-Pro 36.76, GPQA 28.28) | 4-shot CoT (MATH 4-shot CoT, GPQA 5-shot CoT) | Table 8 (AR) |
| Qwen2.5-1.5B-Base | 68.54 | 4-shot CoT | Table 8 (AR) |
| Gemma-3-1B | 2.20 | 4-shot CoT | Table 8 (AR) |
| Qwen3-4B-Base | 87.79 (MATH 54.10, MMLU-Pro 50.58, GPQA 36.87) | 4-shot CoT | Table 7 (AR) |
| Qwen3-1.7B, **4-bit MLX**, released checkpoint (probably post-trained; UV) | 53.5 (706/1,319) → 66.5 (877/1,319) after SFT | 4-shot, one sample. A regex takes the answer after the last "####"; a missing marker scores as wrong | 2607.18266 Table 1, §3–4 (AR) |
| Qwen3-4B, same harness | 78.6 | same | 2607.18266 Table 1 (AR) |

**Gaps (OD).**
- Vendor 1.7B-Base minus the fine-tuned 1.7B: **8.94**.
- Same-harness Qwen3-4B minus the fine-tuned 1.7B: **12.1**.
- Vendor 4B-Base minus the same-harness 4B: 9.19.
- Vendor 1.7B-Base minus the harness 1.7B before fine-tuning: **21.94**.
- The 2607.18266 authors report no analysis of answer-format failures (AR, by absence).

**Reading (OD).**
- The +13 is statistically solid (two-proportion z = 6.9). It mostly recovers a deficit from the harness, the quantisation and the answer format.
- It says nothing about raising a 1.7B model above its own pretrained ability.

**Rule for our evals.**
- Score every baseline (base, instruct, gpt-oss-20b) at its best effort:
  - k-shot and zero-shot;
  - CoT on and off;
  - lenient answer extraction;
  - BF16 and the shipped quant.
- Report fine-tune gains over the **best** baseline, not the worst.
- No vendor GSM8K score for Qwen3.5-4B-Base was checked here (UV).

### GF.3 Physics of LMs 3.3: capacity, MoE, int4, junk data and domain tokens

**Results (AR, 2404.05405v1, Apr 2024).** Setting: GPT-2, LLaMA and Mistral architectures from ~1M to ~0.5B parameters, trained from scratch on synthetic biographies.

| Result | Statement | Setting |
|---|---|---|
| R1 | ≥2 bit/param | 1,000 exposures per fact |
| R4 | ≥1 bit/param | 100 exposures |
| R5 / R6 | LLaMA and Mistral (gated MLP) are comparable to GPT-2 at 1,000 exposures but "can be 1.3x worse" at 100 | Architecture matters only when training is insufficient |
| R8 | int8 (GPTQ via auto_gptq, after training): no loss. **int4: 0.7 bit/param** (a loss of more than 2×). The authors: "incorporating quantization during training may be necessary" | Applied to the 2 bit/param (1,000-exposure) models |
| R9 | A 32-expert MoE, with capacity counted on *total* parameters, is only 1.3× below dense. Holds even at topk=1 | GPT-2-MoE |
| R10 | 7/8 junk tokens (random biographies, N′=100M, each seen 0.05–0.2 times) cut capacity 20× at 100 exposures. At 300/600/1,000 exposures the cut is 3×/1.5×/1.3×, measured against the no-junk 100-exposure baseline | |
| R11 | Highly repetitive junk (N′=1K) has no effect | |
| R12 | A special token at the start of every **useful** document cuts the loss to 2× (instead of 20×) at 100 exposures, and to parity at 300. It also works with a unique token per junk piece. "The model autonomously identifies high-quality data" | Analogue: a "wikipedia.org" prefix |

**Independent extension of R12 (IR for the direction).** MeCo (2501.01956, Jan 2025, Princeton):
- Method: prepend the URL domain for the first 90% of pretraining, then run a 10% cooldown without it.
- Result: a 1.6B model on 160B DCLM tokens goes from 55.7 to 56.7 average, matching a standard run on 240B tokens (33% less data).
- The gain holds at 600M, 1.6B, 3B and 8B, and on C4, RefinedWeb and DCLM.
- Hashed URLs and model-generated topics work about as well, so what matters is grouping documents (AR, Table 1).

**Tagged back-translation** (1906.06442, Jun 2019): one tag token on synthetic source sentences beats noised back-translation (AR, abstract).

**Capacity arithmetic for the current line-up (OD; §GF.8 G6).**

| Model | Capacity at 2 bit/param | Gap to gpt-oss-20b (4.02 GB) | Gap to dense 20B (5.00 GB) | Gap to gpt-oss-20b if ours is post-hoc int4 (0.7 bit/param) |
|---|---|---|---|---|
| Qwen3.5-4B (4.21B text LM; default) | 1.05 GB | **3.8×** | 4.8× | 10.9× |
| MiniCPM5-2B (2.52B; runner-up) | 0.63 GB | 6.4× | 7.9× | 18.2× |
| This file's 1.882B | 0.47 GB | 8.5× | 10.6× | 24.4× |
| LFM3-1.7B (1.73B) | 0.43 GB | 9.3× | 11.6× | 26.6× |

**Caveats.**
- **gpt-oss-20b facts (AR, 2508.10925 Table 1, §2.1, §2.6).**
  - 20.91B parameters in total, 3.61B active, 1.16B embedding plus unembedding.
  - Its MoE weights (over 90% of parameters) were post-trained with MXFP4 quantisation at 4.25 bits. The 12.8 GiB checkpoint averages 5.26 bits/param (OD).
  - Its authors say it "lags behind due to its smaller size" on knowledge-heavy tasks such as GPQA.
- **Do not apply Result 8 to gpt-oss.** Its 4-bit weights come from quantisation-aware post-training, whereas Result 8's 0.7 bit/param is for post-hoc GPTQ (OD).
- **Result 8 may not transfer to our quants.** Physics tested GPTQ on small synthetic-knowledge models. llama.cpp k-quants (Q4_K_M at ≈4.8 bits/weight, mixed precision) and Q5/Q6 are untested in that framework (UV). Q8_0 is close to int8, so it is probably lossless (OD extrapolation).
- **Task evidence on quantisation is mixed.**
  - TinyAgent's 1.1B lost nothing at 4-bit on a closed tool task: 80.06 → 80.35 (AR, 2409.00608 Table 1).
  - Qwen3.5-4B fell from 75.06 to 61.74 on Tau2 at Q4, in NVIDIA's single harness ([N] in base-models-2026 §2; not re-fetched here).
- **Ratios use total parameters.** Non-embedding counts for Qwen3.5-4B were not checked.
- **The MoE penalty probably flatters gpt-oss less than R9 suggests.** R9 used top-1 or top-2 routing. gpt-oss routes to the top 4 of 32 experts, which should be at least as efficient (OD).

**What this means (OD).**
1. **The biggest lever on raw knowledge is the model-size decision already taken, not data.** Moving from 1.882B to 4.21B shrinks the gap from 8.5× to 3.8×.
2. **Shipping precision matters for knowledge, and possibly for agentic tasks.**
   - Gate on the shipped GGUF; base-models-2026's decision rule already says so.
   - Prefer Q6_K or Q8_0 for the default where VRAM allows.
   - If Q4 is needed, consider quantisation-aware training (R8's own suggestion).
3. **Tag sources in any continued pretraining or anneal that mixes generated text with web or replay text.**
   - Prefix each document with a source tag, for example `<src:datagen>`, `<src:replay-web>` or `<src:replay-math>`, for the first ~90% of training.
   - Drop the tags in a final ~10% cooldown (the MeCo recipe), so inference never depends on them.
   - For SFT, test tags (template-rendered vs paraphrased vs human-written prompts) only in an ablation arm. The risk is that the model treats untagged real inputs as out of distribution (UV).
   - The gain at our scale is UV, but the cost is near zero.

### GF.4 Qwen3's Reasoning Stage (S2) and what a 2–5B-token anneal can add

**AR (2505.09388 §3.2, May 2025).**
- 36T tokens in total, 119 languages and dialects.
- S1, General Stage: over 30T tokens at 4,096 context.
- **S2, Reasoning Stage:** "about 5T higher-quality tokens", with a higher share of STEM, coding, reasoning and synthetic data. "We also accelerate the learning rate decay during this stage."
- S3, Long-Context Stage: hundreds of billions of tokens at 32,768 context.
- Qwen2.5, Qwen2.5-Math and Qwen2.5-Coder synthesised "trillions of text tokens" across formats (§3.1).

**Shares (OD; §GF.8 G7).**
- A 2–5B-token anneal is **0.04–0.10% of S2**. S2 itself is 13.9% of Qwen3's pretraining.
- LFM3-1.7B: the last 3.5T of its 22T pretraining tokens were mid-training data with agentic and tool traces (per `models2026/dive-5`, from the vendor card; not re-fetched). Our anneal would be 0.06–0.14% of that.
- MiniCPM5-2B: 400B tokens of deep-thinking SFT (per `models2026/dive-4`, from the vendor card; not re-fetched). Our anneal would be 0.5–1.25% of that.
- Qwen3.5's stages were not checked here (UV). Assume an S2-like stage.

**Reading (OD).**
- Every base on the shortlist has already been through reasoning- or agent-heavy mid-training that dwarfs our planned anneal.
- So mid-training gains measured on bases without such a stage (PRISM, OLMo 2, Llama 3) do not transfer at face value.
- A v1.1 anneal can plausibly add **familiarity with our formats and schemas** (our tool grammar, our object model), not reasoning.
- MiniCPM5 publishes `-Base`, `-Midtrain` and `-SFT` checkpoints. If the runner-up lane is chosen, that allows a cheap controlled test: the same anneal data applied to the Midtrain and the SFT checkpoints.

### GF.5 TinyAgent and Octopus v2 as anchors

| | TinyAgent (2409.00608; Sep 2024, v3 Oct 2024) | Octopus v2 (2404.01744; Apr 2024; CC BY-NC-SA) |
|---|---|---|
| Domain | 16 macOS functions; plans are DAGs (LLMCompiler) | 20 Android APIs; single calls only. Parallel and nested calls need 4K examples per API (§4.5) |
| Base model and training | TinyLlama-1.1B (instruct-32k) and Wizard-2-7B; LoRA, 3 epochs, lr 7e-5 (§3.3) | Gemma-2B with "functional tokens" |
| Data | 80K train / 1K val / 1K test, all generated by GPT-4-Turbo for ~$500. Checks cover only a feasible DAG, function names and argument **types** (§3.2) | 1,000 examples per API plus equal negatives, generated and verified by Gemini. Eval queries were sampled with Gemini and labelled manually (§3–4) |
| Metric | Scores 1 only if the function set matches and the call DAG is isomorphic to the gold. **Argument values are not part of the metric** (§3.3, Fig. 2) | Accuracy of the generated call |
| Headline (Table 1) | 1.1B: 12.71 → 78.89; 80.06 with ToolRAG; 80.35 at 4-bit. 7B: 41.25 → 83.09 / 84.95 / 85.14. GPT-4-Turbo 79.08; GPT-3.5 65.04 | Octopus 99.524 (0.38 s). GPT-4 98.571 (1.02 s). GPT-3.5 97.143. GPT-3.5+RAG 98.095. Llama-7B+RAG 68.095 (13.46 s) |
| Use for us | Data is GPT-4-Turbo output, which our licence policy excludes. Use the pattern only | Data is Gemini output; excluded. Use the pattern only |

**Significance (OD; §GF.8 G3–G4).**
- **TinyAgent's test set is probably 1,023 items.**
  - Its percentages are exact multiples of 1/1,023 for 7 of the 8 main Table 1 rows, and for 10 of the 12 values reported. A chance fit is about 10% per value.
  - This is an inference from rounding (OD); the paper says only "1K" (UV).
- **1.1B with ToolRAG vs GPT-4-Turbo is parity, not a win.**
  - The difference is +0.98 points (819 vs 809 items).
  - Unpaired p = 0.59. Paired exact McNemar p = 0.37 at 10% discordance and 0.58 at 20%.
  - It would be significant only if the two models disagreed on fewer than 2.5% of items, which is implausible for a 1.1B LoRA against GPT-4-Turbo.
- **The 1.1B with LoRA alone is 2 items *below* GPT-4-Turbo.**
- **The 7B with ToolRAG beats GPT-4-Turbo:** +5.87 points, unpaired p = 0.001.
- **Octopus v2's eval set is probably 210 items.** All eight accuracies are exact multiples of 1/210. The paper does not state n (OD).
- **Octopus vs GPT-4 (209 vs 207 of 210) is 2 items.** Even if every discordant pair favoured Octopus, exact McNemar p = 0.5.
- **Octopus vs GPT-3.5 (204 of 210):** best case p = 0.0625.
- **The only significant comparison is against Llama-7B+RAG (143 of 210).** That baseline was scored by a different, lenient method: answers with missing parentheses counted as correct (AR, §4).
- **The Wilson 95% intervals overlap:** Octopus [97.4, 99.9], GPT-4 [95.9, 99.5].

**Reading (OD).**
1. **What the two papers show.**
   - They support the *magnitude* of in-domain gains at ≤2B: +66 points at 1.1B.
   - They show **parity** with a prompted frontier model on a closed set of functions, evaluated on data from the same generator.
   - Neither shows a ≤2B model *beating* such a model.
2. **Their verification is weaker than ours.**
   - TinyAgent ignores argument values; Octopus relies on an LLM verifier.
   - Our goal-predicate re-execution (§3) should give lower label noise. Our scores will look lower because the metric is stricter.
3. **Both are same-generator evals.** Per §GF.1, expect a large drop on human-written prompts.
4. **Patterns worth keeping.**
   - Irrelevant functions in the prompt as negatives (TinyAgent §3.3).
   - A small tool retriever: DeBERTa-v3-small with recall 0.998, cutting the prompt from 2,762 to 1,397 tokens (TinyAgent §3.4).
   - Single-token function names (Octopus). These apply only if our grammar can use custom tokens (UV for the GGUF path).

### GF.6 Paired significance testing for v1 vs v1.1 and model vs 20B

**Primary sources (AR).**
- **McNemar's test** is the standard for comparing two classifiers on the same items. It uses only the discordant pairs (Dror et al. 2018 §3; Card et al. 2020 §3, citing Dietterich 1998).
- **The paired bootstrap** resamples the test set with replacement. Koehn (2004 §5) used 1,000 resamples and 95% intervals.
- **Dror et al.'s decision tree** (Figure 1): use a bootstrap or randomisation test when the distribution of the statistic is unknown or the data are small.
- **Underpowered comparisons are common in NLP** and inflate significant effects (Type-M error). Do a power analysis *before* evaluating, never post hoc (Card et al. 2020 §1–2).
- **Miller 2024** (2411.00640):
  - Paired SE: `sqrt(Var(sA − sB)/n)`.
  - Use a clustered SE when questions are grouped. His clustered/naive SE ratios are 3.05 (DROP), 1.88 (MGSM) and 1.10 (RACE-H) (Table 4). Templates and writers are the analogue for us (OD).
  - Sample-size formula, Eq. 9: replicated here, n = 969 for δ = 0.03 and ω² = 1/9.
  - Answering each question K times cuts total variance by 1/3 at K=2 and 1/2 at K=4, and at most 2/3, in his uniform-difficulty example (§3.1).

`benchmarks-honesty.md` §6.6 already fixes the method: cluster bootstrap by template, exact McNemar, Holm over m=8, and the sample-size table. It is not repeated here. Below are the concrete rules for the two decisions this file owns.

**Numbers (OD; §GF.8 G9–G10).** ψ is the discordance rate; deff is the design effect from clustering.

| n = 500 paired items | ψ = 0.10 | ψ = 0.20 | ψ = 0.30 |
|---|---|---|---|
| 95% CI half-width of the difference | ±2.8 | ±3.9 | ±4.8 |
| Minimum detectable effect at 80% power, deff 1 | 4.0 | 5.6 | 6.9 |
| Same, deff 1.9 (e.g. 10 items per cluster, ICC 0.1) | 5.5 | 7.7 | 9.5 |
| Same, deff 3.1 | 7.0 | 9.9 | 12.1 |
| Simulated power of the exact McNemar test | 0.50 at δ=3 | 0.48 at δ=4; 0.68 at δ=5 | — |

| n needed (Connor 1987 formula; α = .05 two-sided; 80% power) | ψ = 0.10 | ψ = 0.20 | ψ = 0.30 |
|---|---|---|---|
| δ = 3 points | 870 (1,653 at deff 1.9) | 1,742 (3,310) | 2,614 (4,967) |
| δ = 5 points | 312 (593) | 626 (1,189) | 940 (1,786) |

Where they overlap (312/626/940 and 870/1,742), these figures match benchmarks-honesty §6.6, an independent recomputation.

**An underpowered gate in practice.** A simulated 500-item comparison had a true gain of +3 points, with 50 templates × 10 items. It observed **−0.8 points**. The template-cluster bootstrap CI was [−5.4, +3.8], with 1.32× the naive variance (demo, seed 7; G10).

**Decision rule for v1 → v1.1 (OD).** This replaces the single-proportion CI in §4.3.
1. **Pre-register before running:**
   - the primary metric: in-domain multi-turn task success on the human-written split;
   - n;
   - the expected ψ, from a pilot of v1 vs v0;
   - deff, from the pilot's cluster ICC (clusters are writer × scenario for human-written items, template for generated items);
   - the MDE;
   - α = 0.05, with Holm across the secondary metrics.
2. **Score both models on the same items with the same decoding.** If sampling, take K ≥ 2 samples per item and average per item.
3. **Statistic:** the paired difference, with a cluster bootstrap 95% CI (B ≥ 10,000). Exact McNemar is a secondary check.
4. **Adopt v1.1 only if both hold:**
   - the CI lower bound on the primary metric is above 0;
   - the general-regression suite is non-inferior: for each gated general metric, the one-sided 95% lower bound of (v1.1 − v1) is above −2 points.
5. **If the pre-registered MDE exceeds the plausible gain (0 to +5):**
   - either grow the human-written split to at least 1,742 items (ψ 0.2, independent items) or 3,310 (deff 1.9);
   - or do not run v1.1.
   - At n = 500, v1.1 should not be run (OD).

**Decision rule for the "beats 20B" claim (OD).**
1. **Comparator:** gpt-oss-20b at its best reasoning setting (low, medium or high, chosen on dev).
   - Give it the same tool schema, grammar and retrieved context, and the same decoding budget per item where possible.
   - Also run it without the grammar, in case the grammar hurts it (Let Me Speak Freely, §FC.3).
2. **Splits:**
   - Primary: in-domain, human-written, held-out.
   - Secondary, with Holm: compositional, held-out-function and should-not-act.
3. **Claims:**
   - Claim "beats" only if the paired cluster-bootstrap 95% CI lower bound is above 0 after Holm.
   - Claim "matches" only against a pre-set non-inferiority margin, for example a lower bound above −3 points.
   - Otherwise report "behind" or "inconclusive", with the CI.
4. **Sizing:**
   - Models from different families disagree more, so expect ψ 0.2–0.3 (UV).
   - For a 5-point margin, that needs 626–940 independent items, or ~1,190–1,790 at deff 1.9.
   - Writing that many human prompts is the binding cost. Plan on 20–40 writers × 30–60 prompts each, and measure deff in the pilot.
5. **Report the generated-vs-human gap alongside**, per §GF.1.

### GF.7 Revised ranked technique ledger

Ranked by expected value per unit cost, for the default (Qwen3.5-4B) and the 2B runner-up. Δ is the change from §FC.4. Gains are OD unless marked.

| # | Technique | Expected gain | Evidence for magnitude | Δ vs FC.4 |
|---|---|---|---|---|
| 1 | Engine-grounded procedural tasks | Large on generated held-out data. The gap on human-written input is unmeasured: Genie's eval gap was −25 (pre-LLM); AutoQA's gap was −6.4 against human-paraphrase data | Direction strong. TinyAgent +66 at 1.1B, but parity rather than superiority against GPT-4-Turbo (OD significance) | Anchors re-read; parity wording |
| 2 | Held-out splits + semantic decontamination + pre-registered paired gate | Prevents illusory gains; makes the v1/v1.1 and 20B decisions valid | Strong (Card 2020; Miller 2024; Dror 2018) | Design made concrete (§GF.6) |
| 3 | **Filtered** paraphrase + lexical auto-annotation of fields | AutoQA dev ablations: paraphrase +8.3, auto-annotation +13.9. Unfiltered paraphrase is −9.8 against none | Moderate (AutoQA, pre-LLM) | ↑ from 4; filter mandatory; lexicon step added |
| 4 | Re-execution verification of every action | +3 to +10 vs unverified labels | Moderate | ↓ from 3 (the #3 filter covers part of it) |
| 5 | Coverage grid with weak-cell boosting (229 cells) | +3 to +8 | Moderate | — |
| 6 | Hard negatives, should-not-act, injection carriers; irrelevant tools in the prompt | −50% to −80% wrong actions (relative) | Moderate. TinyAgent used irrelevant-function negatives (AR) | Note added |
| 7 | General replay, 20–30% of SFT | Protects −1 to −5 general points | Strong | — |
| 8 | Edge-of-competence RL pool | +3 to +8 over SFT | Moderate | — |
| 9 | **Canonical gold programs (new)** | +4.7 to +8.0 (Genie, pre-LLM) | Moderate (single study) | New |
| 10 | Source/domain tags on generated vs replay text in any anneal, with a MeCo-style cooldown | Protects capacity; +1.0 average at 1.6B in pretraining (MeCo). SFT effect UV | Moderate; **IR for the direction** (Physics R12 + MeCo + tagged back-translation) | Evidence upgraded |
| 11 | **Mix rendered and paraphrased data; never paraphrase only (new)** | +9 to +16 on realistic inputs against either source alone (Genie) | Moderate (single study) | New (split out of #4) |
| 12 | **Deployment-precision gate (new):** measure the shipped GGUF; prefer Q6_K/Q8_0 where VRAM allows; quantisation-aware training if Q4 is needed | Avoids losses from 0 (TinyAgent 1.1B at Q4) to 13 points (Qwen3.5-4B Tau2 at Q4 [N]) | Weak-moderate and task-dependent. Physics R8: int4 0.7 bit/param (synthetic) | New |
| 13 | Teacher answer multiplicity; a few strong question sources | +1 to +4 | Moderate | — |
| 14 | Book-organised natural-language worked-example docs | +0.5 to +1.5 within an anneal | Weak-moderate | — |
| 15 | Souping / merge-back | +0.5 to +2 | Moderate | — |
| 16 | Domain mid-training anneal on the base (v1.1) | 0 to +5. **Not detectable at n = 500** (MDE 4.0–9.5) | Weak for our bases: S2 is ≈5T tokens and our anneal is 0.04–0.10% of it | ↓ from 11; gated on eval size |
| 17 | LoRA inline adapters | Below full fine-tuning; forgets less, not none | Moderate | ↓ (renumbered) |
| 18 | Free-form thinking before the grammar-constrained call | Protects reasoning; magnitude UV | Weak-moderate | ↓ (renumbered) |
| 19 | LESS-style selection | 0 to +2 | Moderate, mixed | — |
| 20 | Rho-1 token selection | 0 to +3 | Weak-moderate | — |
| 21 | Learned challenger (v2) | 0 to +3 on the compositional split | Weak | — |
| 22 | Reasoning-trace SFT | 0 to +3 on math | Weak-moderate | — |
| 23 | Tiny curated SFT (LIMO/s1) | −5 to +2 | Strong negative at 3–7B | — |
| 24 | Ungrounded self-play | Negative | Strong negative | — |
| 25 | Procedural abstract pretraining warm-up | n/a | Inapplicable | — |

### GF.8 Arithmetic (run here)

Command: `nice -n 19 python3 -I work-data-synthesis/gf/scripts/gf_arith.py` (numpy 2.x; under 1 s).
- Inputs are AR values from the cited tables; every line of output is OD.
- The G3 header says "n=1,000 per §3.2" because that is the paper's nominal size. The best-fitting n is 1,023, as the G3 lines below show.

```text
== G1 AutoQA (2010.04806 Tables 4-6)
  Schema2QA test: human-paraphrase 69.3 - AutoQA 62.9 = 6.40
  AutoQA 62.9 - synthetic-only 37.6 = 25.30
  share of (human - synthetic-only) gap closed by AutoQA: 79.81 %
  dev ablation vs AutoQA 67.4: -auto-annotation 13.90 | -auto-paraphrase 8.30 | -paraphrase filter 18.10
  unfiltered paraphrase (49.3) vs no paraphrase (59.1): -9.80
  Overnight answer acc: 75.0 - 69.8 = 5.20 ; LF 61.6 - 55.6 = 6.00
  human paraphrases / synthesized per domain: 4697/270081 = 1.74 %
== G2 Genie (1904.09020 Tables 2-3)
  paraphrase test 87 vs cheatsheet 62 / IFTTT 63: gap 25 / 24
  validation 68 overall vs 30 on programs unseen in training: gap 38
  canonicalisation ablation (para/val/new-prog):  7.10 4.70 8.00
  keyword-param ablation: 3.10 1.30 4.90
  param-expansion ablation: 8.80 1.60 -0.60
  Wilson 95% CI cheatsheet 62% n=227: [55.7, 68.2]
  Wilson 95% CI IFTTT 63% n=113: [53.6, 71.2]
  Wilson 95% CI paraphrase 87% n=1274: [85.0, 88.7]
  Wilson 95% CI validation 68% n=1480: [65.6, 70.3]
== G3 TinyAgent (2409.00608 Table 1; test n=1,000 per §3.2)
  n in [200,1200] consistent with every reported % to 2 dp: none
  best-fitting n (count of the 8 rows that are exact k/n): [(7, 2046), (7, 1023), (6, 2738)]
  counts at n=1023: {'1.1B LoRA': 807, '1.1B +ToolRAG': 819, '1.1B ToolRAG 4-bit': 822, '7B LoRA': 850, '7B +ToolRAG': 869, '7B ToolRAG 4-bit': 871, 'GPT-4-Turbo': 809, 'GPT-3.5': 665}
  1.1B LoRA vs GPT-4-Turbo: -2 items; exact McNemar at discordance 10% (b=50, c=52): p=0.92
  1.1B LoRA vs GPT-4-Turbo: -2 items; exact McNemar at discordance 20% (b=101, c=104): p=0.89
  1.1B +ToolRAG vs GPT-4-Turbo: +10 items; exact McNemar at discordance 10% (b=56, c=46): p=0.37
  1.1B +ToolRAG vs GPT-4-Turbo: +10 items; exact McNemar at discordance 20% (b=107, c=98): p=0.58
  1.1B ToolRAG 4-bit vs GPT-4-Turbo: +13 items; exact McNemar at discordance 10% (b=57, c=45): p=0.28
  1.1B ToolRAG 4-bit vs GPT-4-Turbo: +13 items; exact McNemar at discordance 20% (b=109, c=96): p=0.40
  1.1B +ToolRAG vs GPT-4-Turbo: diff +0.98 | unpaired SE 1.80 z 0.54 p 0.587 | paired test significant only if discordance < 2.5%
  1.1B ToolRAG 4-bit vs GPT-4-Turbo: diff +1.27 | unpaired SE 1.80 z 0.71 p 0.480 | paired test significant only if discordance < 4.2%
  7B +ToolRAG vs GPT-4-Turbo: diff +5.87 | unpaired SE 1.71 z 3.43 p 0.001 | paired test significant only if discordance < 90.0%
== G4 Octopus v2 (2404.01744 Table 1)
  smallest n consistent with every reported % to 3 dp: 210 (others: [420, 630, 840] )
  counts: {'Octopus-0': 209, 'Octopus-1': 208, 'Octopus-2': 208, 'Octopus-3': 206, 'GPT-4': 207, 'GPT-3.5': 204, 'GPT-3.5+RAG': 206, 'Llama-7B+RAG': 143}
  Octopus-0 vs GPT-4: 2 items; best-case exact McNemar p (b=2, c=0) = 0.5
  Octopus-0 vs GPT-3.5: 5 items; best-case exact McNemar p (b=5, c=0) = 0.0625
  Octopus-0 vs GPT-3.5+RAG: 3 items; best-case exact McNemar p (b=3, c=0) = 0.25
  Octopus-0 vs Llama-7B+RAG: 66 items; best-case exact McNemar p (b=66, c=0) = 2.711e-20
  Wilson CI Octopus-0 209/210: [97.4, 99.9]
  Wilson CI GPT-4 207/210: [95.9, 99.5]
== G5 Qwen3 GSM8K anchors (2505.09388 Tables 7-8; 2607.18266 Table 1)
  vendor 1.7B-Base 75.44 - SFT'd 1.7B 66.5 = 8.94
  same-harness Qwen3-4B 78.6 - SFT'd 1.7B 66.5 = 12.10
  vendor 4B-Base 87.79 - same-harness 4B 78.6 = 9.19
  vendor 1.7B-Base 75.44 - harness 1.7B (4-bit MLX) 53.5 = 21.94
  Wilson CI 877/1319 = 66.5%: [63.9, 69.0]; 53.5->66.5 unpaired z 6.9 (real, but elicitation)
== G6 Knowledge capacity (2404.05405 R1/R4/R8/R9; gpt-oss 2508.10925 Table 1)
  Qwen3.5-4B text 4.21B: 1.052 GB @2b, 0.526 @1b, 0.368 @int4 0.7b
     ratio @2b both sides: gpt-oss-20b 3.8x | dense 20B 4.8x
     ratio small @int4-GPTQ vs ref @2b: gpt-oss-20b 10.9x | dense 20B 13.6x
  MiniCPM5-2B 2.52B: 0.630 GB @2b, 0.315 @1b, 0.221 @int4 0.7b
     ratio @2b both sides: gpt-oss-20b 6.4x | dense 20B 7.9x
     ratio small @int4-GPTQ vs ref @2b: gpt-oss-20b 18.2x | dense 20B 22.7x
  file's 1.882B: 0.470 GB @2b, 0.235 @1b, 0.165 @int4 0.7b
     ratio @2b both sides: gpt-oss-20b 8.5x | dense 20B 10.6x
     ratio small @int4-GPTQ vs ref @2b: gpt-oss-20b 24.4x | dense 20B 30.4x
  LFM3-1.7B 1.73B: 0.432 GB @2b, 0.216 @1b, 0.151 @int4 0.7b
     ratio @2b both sides: gpt-oss-20b 9.3x | dense 20B 11.6x
     ratio small @int4-GPTQ vs ref @2b: gpt-oss-20b 26.6x | dense 20B 33.0x
  refs @2b: {'gpt-oss-20b (20.91B, MoE /1.3)': 4.02, 'dense 20B': 5.0}
  gpt-oss-20b checkpoint 12.8 GiB -> avg bits/param: 5.26
  gpt-oss-20b non-embedding (minus 1.16B embed+unembed): 19.75B -> 3.80 GB
== G7 Pretraining-stage shares (2505.09388 §3.2; base-models-2026 for LFM3)
  2B-token anneal / Qwen3 S2 5T = 0.04% ; / LFM3 3.5T mid-train = 0.06% ; / MiniCPM5 400B SFT = 0.50%
  5B-token anneal / Qwen3 S2 5T = 0.10% ; / LFM3 3.5T mid-train = 0.14% ; / MiniCPM5 400B SFT = 1.25%
  S2 share of Qwen3 36T: 13.89 %
== G8 MeCo (2501.01956 Table 1)
  1.6B DCLM 160B: 56.7 - 55.7 = 1.00 ; data saving 1 - 160/240 = 33.33 %
== G9 Paired design for the v1 vs v1.1 gate and the 20B claim
  z(0.975)=1.960 z(0.80)=0.842
  n=500 psi=0.10: MDE80 4.0 pts (deff 1); 4.8 (1.45); 5.5 (1.9); 7.0 (3.1)
  n=500 psi=0.20: MDE80 5.6 pts (deff 1); 6.7 (1.45); 7.7 (1.9); 9.9 (3.1)
  n=500 psi=0.30: MDE80 6.9 pts (deff 1); 8.3 (1.45); 9.5 (1.9); 12.1 (3.1)
  Connor n for delta=3 pts: psi 0.10: 870 (x1.9 deff -> 1653); psi 0.20: 1742 (x1.9 deff -> 3310); psi 0.30: 2614 (x1.9 deff -> 4967)
  Connor n for delta=5 pts: psi 0.10: 312 (x1.9 deff -> 593); psi 0.20: 626 (x1.9 deff -> 1189); psi 0.30: 940 (x1.9 deff -> 1786)
  paired 95% CI half-width n=500 psi=0.10: +/-2.8; n=1000: +/-2.0
  paired 95% CI half-width n=500 psi=0.20: +/-3.9; n=1000: +/-2.8
  paired 95% CI half-width n=500 psi=0.30: +/-4.8; n=1000: +/-3.4
  Miller Eq.9 replication (omega^2=1/9, delta=.03, K=inf): n = 969
== G10 Simulation: exact McNemar power and clustered vs naive bootstrap (seed 7)
  exact McNemar power n=500 delta=0.03 psi=0.10: 0.50
  exact McNemar power n=500 delta=0.05 psi=0.20: 0.68
  exact McNemar power n=500 delta=0.04 psi=0.20: 0.48
  demo obs diff -0.8; naive item bootstrap 95% CI [-4.8, +3.2]; template-cluster bootstrap [-5.4, +3.8]; variance ratio (deff) 1.32
  same data, exact McNemar ignoring clusters: b=51 c=55 p=0.771
```

### GF.9 Disputes, gaps and dates

- **No failed replication was found** for any result used here. The search covered only the papers' own texts and the citing work met along the way; it was not exhaustive.
- **Single-group results:**
  - AutoQA and Genie come from the same lab.
  - TinyAgent and Octopus are single papers whose evals come from the same generator as their training data.
  - The 2607.18266 harness disagrees with the vendor's numbers by 21.94 points (§FC).
- **Pre-LLM caveat.** AutoQA (BERT-LSTM, 2020) and Genie (MQAN, 2019) predate LLMs. No LLM-era measurement of the synthetic-vs-human gap was checked in this pass (UV). That gap is the most valuable number our pilot can produce.
- **Physics 3.3** used synthetic biographies, training from scratch, at ≤0.5B parameters. Transfer to fine-tuning a 4B instruct model is UV.
- **MeCo** covers pretraining only. Its effect on continued pretraining or SFT is UV.
- **Inferred test-set sizes.** Octopus's n=210 and TinyAgent's n=1,023 are inferred from rounding (OD). Neither paper states them.
- **Date oddity.** 2607.18266's arXiv page shows "v1 … 21 May 2026", although the id implies July 2026. It is recorded as shown.

### GF.10 Sources (read 2026-12-15)

**Full text (arXiv HTML), with the date first posted:**
- 1904.09020: Campagna et al., *Genie* (Apr 2019; PLDI 2019). §1, §3, §5; Table 1; ablation table in §5.
- 2010.04806: Xu et al., *AutoQA* (Oct 2020; v2 2021; EMNLP 2020). §4.1, §5.1–5.2, §6, §6.3, §7; Tables 3–6.
- 2010.06595: Card et al., *With Little Power Comes Great Responsibility* (Oct 2020; EMNLP 2020). §1–3.
- 2404.01744: Chen & Li, *Octopus v2* (Apr 2024). §3–4, §4.5; Table 1.
- 2404.05405: Allen-Zhu & Li, *Physics of Language Models 3.3* (Apr 2024). Results 1–12; §7–10.
- 2409.00608: Erdogan et al., *TinyAgent* (Sep 2024). §3.2–3.5; Table 1; Fig. 2.
- 2411.00640: Miller, *Adding Error Bars to Evals* (Nov 2024). §3.1, §4; Eq. 9–10; Table 4.
- 2501.01956: Gao et al., *Metadata Conditioning Accelerates LM Pre-training* (MeCo; Jan 2025). Table 1.
- 2505.09388: *Qwen3 Technical Report* (May 2025). §3.1–3.3; Tables 7–8.
- 2508.10925: *gpt-oss-120b & gpt-oss-20b Model Card* (Aug 2025). Table 1; §2.1, §2.6.
- 2607.18266: O'Grady & Ramlan, *Structured Synthetic Reasoning Data for Arithmetic Fine-Tuning of SLMs* (page shows v1, 21 May 2026). §3–4; Table 1.

**ACL Anthology PDFs:**
- Koehn 2004, *Statistical Significance Tests for Machine Translation Evaluation* (EMNLP 2004, W04-3250). §4–5.
- Dror, Baumer, Shlomov & Reichart 2018, *The Hitchhiker's Guide to Testing Statistical Significance in NLP* (ACL 2018, P18-1128). §3; Figure 1.

**Abstract and metadata only (arXiv API):**
- 1906.06442: Caswell, Chelba & Grangier, *Tagged Back-Translation* (Jun 2019; WMT 2019).

**Cited, not re-fetched:**
- McNemar 1947 (Psychometrika 12).
- Dietterich 1998 (Neural Computation 10(7)).
- Connor 1987 (Biometrics 43), for the McNemar sample-size formula. The formula reproduces benchmarks-honesty's figures.

**Companion files (read-only):**
- `base-models-2026.md` §1–2.
- `benchmarks-honesty.md` §6.6.
- `evaluation.md` §4.9.
- `models2026/dive-4` (MiniCPM5-2B) and `dive-5` (LFM3-1.7B), for the training-token figures in §GF.4.
