# Sakura Small: intelligence plan

**Status:** revision 2 of the plan for the first AI release after Ultranote 1.0. It applies four reviews and the batch A
fact-check (`plan/VERIFY-A.md`), plus the batch B rows that touch this plan. Nothing here changes 1.0, which ships with
no AI (`docs/SPEC.md:148`, re-checked by [NM]). Work that touches no repository code can start now if the owner
approves: a speed bench on borrowed laptops, documents, writing test items and a $5 pipeline smoke test. Code starts
after 1.0.
**Date:** 2026-12-15. **Author:** lead ML architect.
**Scope:** what the models are, what they can and cannot do, how we train them, how we prove them, what they cost
(GPU, people and hardware), and when we stop.

## Reading guide

**Sources.** Every load-bearing number carries a source tag and a status. The digests already apply their own
fact-check and gap-fill sections, so I use their corrected values. Where the batch A fact-check re-checked a claim, the
row number is given ([VA row N]).

| Tag | File (all under `scratchpad/sakura/`) |
|---|---|
| [OA] | `plan/OWNER-ASKS.md` (the owner's words and the known tensions) |
| [BM] | `research/base-models-2026.md` (authoritative for the base-model choice) |
| [FM] | `plan/digest-feas-models.md` |
| [FR] | `plan/digest-feas-runtime.md` |
| [FT] | `plan/digest-feas-train-eval.md` |
| [NM] | `plan/digest-native-model.md` (inline tier and data-accuracy contract) |
| [NU] | `plan/digest-native-ux.md` |
| [DR] | `plan/digest-intel-distill-rl.md` |
| [DM] | `plan/digest-intel-data-math.md` |
| [TR] | `plan/digest-intel-ttc-rel.md` |
| [AQ] | `plan/digest-intel-arch-quant.md` |
| [AR] | `plan/digest-intel-adapters-recipes.md` |
| [BC] | `plan/digest-intel-bench-cost.md` |
| [CR] | the critic digests: `plan/digest-critic-hci-patterns.md`, `digest-critic-cases-sentiment.md`, `digest-critic-trust-harms.md` |
| [VA], [VB] | `plan/VERIFY-A.md` and `plan/VERIFY-B.md` (primary-source fact-checks of 2026-12-15) |
| [rBI], [rCS], [rMR], [rPL] | `plan/review/intelligence-plan-*.md`: benchmark integrity, cost and schedule, ML rigour, product latency |

**Status words.** **confirmed**: a primary source was re-read. **corrected**: a fact-check changed the number; the
corrected value is shown. **vendor**: reported by the model's maker, not reproduced. **unverified**: no primary check.
**estimate**: arithmetic from sourced inputs (the tag says whose arithmetic; a reviewer tag means a reviewer's
arithmetic from digest inputs). **judgement**: an expert call with no measurement.

**Names.**
- "Sakura Small" is the model family. The shipped sizes are **Sakura Small 2B** and **Sakura Small 4B**.
- Hardware tiers are T0a, T0b, T0-iGPU, T1, T2 and T3 (§2.4). Risk tiers for actions are R-T0 to R-T4 (§8.2).
- Capability gates G1-G17 keep the names from [FT].
- Go/no-go points for money and phases are named **GO-0a, GO-0b, GO-S, GO-1, GO-RL, GO-2, GO-4B, GO-C and GO-X**
  (§10.4). They were called G0-G3 in revision 1, which collided with the capability gates [rCS m2].
- Kill criteria are K1-K14 (§13.2).

**From memory.** Two inputs come from the user's stored memory: the 1.0 performance margins before fix round 5 (scroll
paint 103/100 ms, unlock to Home 1,580/1,500 ms), and the owner's default hardware wording, "a GPU with 6 GB VRAM, or an
ordinary laptop (CPU/integrated GPU, incl. Apple Silicon)".

---

## 0. One-page summary for the owner

**What we build.** Two fine-tuned models from one open family, plus the Rust machinery that makes them safe. The first
AI release ships only the 2B, on every machine that passes a speed check. The 4B follows as the upgrade for 6 GB
graphics cards and fast 16 GB+ Macs, together with multi-step change sets.

| Model | Release | Runs on | Fine-tuned from | Size on disk |
|---|---|---|---|---|
| **Sakura Small 2B** | first AI release | laptops that pass the speed check, Apple Silicon, 6 GB GPUs | `Qwen/Qwen3.5-2B` (Apache-2.0, LICENSE file confirmed [VA row 28]) | about 1.2-2.0 GB by quantisation (estimate from published GGUFs [FM; FR]) |
| **Sakura Small 4B** | second AI release | 6 GB GPUs, fast 16 GB+ Macs | `Qwen/Qwen3.5-4B`, the 2026 sweep's pick [BM] | about 2.7-4.5 GB by quantisation (estimate) |

- The 2B has 1.88B text parameters, 1.37B of them outside the embedding table [VA row 2, corrected]. It meets "1 or 2
  billion" literally. Owner-facing text says "about 1.9B text parameters".
- Both models share a byte-identical tokenizer [VA row 4, confirmed]. Their chat templates differ: the 2B defaults to
  non-thinking and the 4B to thinking [VA row 7, corrected]. The runtime therefore always sets the mode explicitly.
- `Qwen3.5-9B` is the teacher. There is no separate inline model at first (§2.7).

**How it works.** The model never writes a number into your records. It proposes a typed program (a filter, formula,
query, category id or change set). Rust validates it, the real engine computes it and shows a preview, you confirm
once, and one Undo reverts it [NM R1-R11].

**What to expect on cheap laptops (read this first).** The plan's own corrected speeds predict a poor result on a
4-core laptop with single-channel memory, which is the evaluation track's reference machine R1. There, a formula or
filter from a sentence would take about 2.7-14.3 s and a data answer 3.6-10 s [rPL, estimate from FR and TR inputs]. The CPU
speed anchor is a single benchmark point, confirmed only as a search snippet, so these figures could be off by 2× either
way [VA row 45]. On such machines the expected outcome is the deterministic features (filter parser, name completion),
related notes and at most a background categoriser (K1). Faster laptops (dual-channel memory, 6+ cores), Apple Silicon
and GPUs are expected to get the model-backed features. A free bench on borrowed laptops (GO-0a) settles this before any
money is spent.

**What we aim to show (to be proven, not promised).**
- A gain over the untuned base on the app's own tasks: +8 to +20 points after SFT, mode +12 [BC, judgement from
  literature]. It is measured on requests written by people who never saw our training data (§9).
- Parity with `gpt-oss-20b` given the same tools, on app tasks: plausible, untested, and no probability can honestly be
  quoted [BC]. This is an optional Claim tier after the first release, not a release promise. BC also recommends no
  public comparative claim at first release [BC O1].

**Known weaknesses we must close.**
- **Restraint** (not acting when it should not) is the weakest area of the bases.
  - Qwen3.5-4B has the lowest non-hallucination rate of the finalists, 13.64 [VA row 14, vendor-run].
  - Naive tool fine-tuning cut irrelevance detection from 80 to 42 [VA row 32, confirmed; one third-party run, n = 458].
  - Even small models trained for restraint invent tool calls about 1 time in 5 on BFCL v4, about 7× our 3% target
    [TR].
  - Training must improve this. Rust validation, preview and confirmation catch what training misses.
- **Multi-step change sets** are probably beyond the 2B (P ≈ 0.2-0.4 of meeting G3, judgement). They ship with the 4B.

**What it will not beat.**
- 20B models on general knowledge. The 2B holds roughly an order of magnitude less (8.5-11×), the 4B about 4× [DM,
  corrected; BC]. No training changes this.
- 20B models on competition maths without tools. In the same harness, the best 1.5B scored 33.0 against 72.7 for
  `gpt-oss-20b` on AIME25 [BC; arXiv 2504.07086 v2; VA row 18, confirmed]. Sakura does app maths through the engines
  instead (§5).
- A 20B fine-tuned on the same data: no (P ≤ 0.04, judgement) [BC].

**What "can't make mistakes" becomes.** Wrong data cannot reach your records without passing an engine check, a preview
and your confirmation, and every change is one Undo. The model can still misread what you meant. We measure that on
requests written by people who never saw our training data. A feature ships only if, on those requests:
- **shown-error** (wrong suggestions ÷ suggestions shown) stays below its target: ≤ 1% for filters, ≤ 2% for formulas
  and categories [TR O2];
- **wrong-and-silent** (wrong suggestions ÷ all requests) stays ≤ 0.5% on every numeric, filter and formula surface
  [NM R31].

Anything touching money columns needs ≤ 0.5% shown-error and a much larger test set. Until that set is funded, the
model path is off on money columns and the deterministic parser still works there. A feature that cannot certify stays
off.

**Cost.** GPU money is the smaller part. People (writing test requests with correct answers) is the larger part.

| Item | Estimate | Status |
|---|---|---|
| GO-0a speed bench; $5 pipeline smoke | $0-20 | estimate |
| GO-0b untuned bake-off (owner hardware) and hybrid quantisation diagnostic | $70-140 GPU | estimate [AQ] |
| Phase S, first slice (filter bar on the 2B) | $25-150 GPU | estimate [rCS] |
| Pilot | about $300-725 GPU | estimate at $5/GPU-h |
| Main, 2B only | $0.8k-1.9k without RL; $2.0k-5.1k with two RL seeds (D cost model); up to about $11k on the R cost model | estimate; re-priced after the pilot measures step time |
| 4B tier (later) | $0.3k-0.6k for SFT and clean-up; $2.5k-6.8k with RL | estimate [rCS, judgement] |
| Claim tier (optional, after release) | $0.75k-2.5k GPU, plus a human claim set of about 1,500-5,000 items | estimate [BC] |
| Failed and debug runs | add 30-40% to every GPU line | judgement [rCS] |
| Human-written test items, first release | about 2,200-3,700 items and 160-620 hours; $4k-25k if paid at an assumed $25-40/h | estimate (§10.3) |
| Reference hardware | $0 if borrowed; about $2k-4k if bought | unverified [rCS] |

The planning price is $5.00 per hour for a Hugging Face Jobs H200. It is at least as fast as an H100 on dense BF16, and
HF offers no H100 [VA rows 41 and 43, confirmed 2026-12-15]. Marketplace H100s at $1.49-2.69/h exist, but only search
snippets show them [VA row 42, unverified].

**Gates before money.**
- **GO-0a (now, $0):** stock `llama-bench` on borrowed laptops, an iGPU laptop and a Mac. It measures prefill, decode
  and memory for the untuned 2B and 4B at each quantisation, and sets the tier map.
- **GO-0b (after a minimal harness, $70-140):** an untuned bake-off on the app's real tool schemas, in both thinking
  modes, with restraint as a gate. It includes a 14-28 GPU-h diagnostic of the 2B's multi-turn loss at 4 bits.
- **GO-S:** one cheap end-to-end training run on the filter bar proves the whole pipeline on human-written requests.
- **GO-1 (Pilot):** SFT must gain ≥ +8 points over the base at its best prompting, on region-disjoint holdouts and a
  human-written dev set, with no restraint regression. RL, distillation and the 4B each have their own later gate.

**Decisions needed from you now** (details in §10 and §11):
1. Approve starting the work that touches no repository code: GO-0a, the $5 smoke test, the open licence reads,
   pre-registration stage 1 and the test-item briefs.
2. Decide who writes the human test items, and the people budget. Options: paid writers (about $4k-25k for the first
   release at an assumed rate), volunteers, or your own time. This is the largest cost.
3. Decide on the reference hardware: borrow it, or buy four machines plus one iGPU laptop (about $2k-4k, unverified).
4. Approve a GPU account with a spending limit and the Pilot cap (about $1k including failed runs). Main is decided at
   GO-1 with re-priced figures.
5. Choose the GPU runtime path [FM O8]. No crates.io release of `llama-cpp-2` contains the Vulkan Gated DeltaNet kernel
   yet [VA rows 34-35]. You can wait for a release, approve a narrow pinned git-dependency exception to
   `deny.toml:70,72`, or ship NVIDIA GPUs on CUDA first. Without one of these, 6 GB GPUs get the CPU experience.
6. Approve the sequencing (the 2B first on every tier, the 4B later) and the names.
7. Set the latency you accept for on-Enter features on ordinary laptops. Only GPUs reach 300-800 ms. The proposal is
   ≤ 2 s on Apple Silicon, and ≤ 6 s as an explicit action with a progress bar on fast x86 laptops.
8. Record a written reversal of the earlier "local AI killed" decision in `docs/design/PROGRAMME-v3.md:592` [NM O18].

---

## 1. The ambition answered honestly

### 1.1 Four different questions

"Beats a 20B model" mixes four questions with four different answers.

| Question | Verdict | Evidence (source, status) | What we do |
|---|---|---|---|
| **General knowledge** ("raw intelligence": facts, broad reasoning) | **No.** A 1-2B cannot beat a 20B here. | Knowledge capacity is about 2 bit/param. Physics of LMs 3.3 (arXiv 2404.05405) measured this on GPT-2 models of 0.5B or less, trained from scratch on synthetic data [VA row 20, confirmed]; transfer to a fine-tuned 2-4B is unverified. The knowledge gap to `gpt-oss-20b`: 2B 8.5× on total and 11.1× on non-embedding parameters; 4B 3.8× [DM, corrected; BC]. These use DM's MoE discount, (20.91B ÷ 1.3) ÷ the model's parameters [rBI]. Int4 cut capacity to 0.7 bit/param ("by more than 2×") in the same study, with GPTQ on GPT-2 [VA row 21, confirmed]; transfer to llama.cpp k-quants is an extrapolation. Qwen's own card puts Qwen3.5-4B ahead of `gpt-oss-20b` on 8 of 12 shared rows. That is vendor-run and cross-card, so the honest statement is "no **independent** source shows a ≤ 4B model matching 20B-class models" [VA row 19, corrected]. | Never claim it. Track MMLU-Pro and similar only as retention checks (§3). Facts come from the user's data or from bundled, cited datasets, never from weights. |
| **Competition maths** (AIME, HMMT) | **No**, without tools, at interactive budgets. | Same harness: best 1.5B AIME25 33.0±5.1 vs `gpt-oss-20b` medium 72.7±5.4, p ≈ 0.0008 [BC; arXiv 2504.07086 v2, Tables 3-4; VA row 18, confirmed]. MiniCPM5-2B's 86.5 is vendor-only, with no sampling budget disclosed [VA row 16]. VibeThinker-1.5B's 74.4 is author-reported [VA row 17]. Both need 20-40k thinking tokens, 20-71 minutes per problem on a weak CPU [BC, estimate]. `gpt-oss-20b` with tools at low/medium/high effort: 57.5/90.4/98.7 [arXiv 2508.10925, confirmed]. | Not a product goal. AIME and HMMT are regression checks only. No competition-maths RL. |
| **In-app task competence** (tool calls, data queries, change sets, through our harness) | **Parity is the realistic target.** Beating a prompted 20B is plausible but untested. Beating a 20B trained on the same data: no. | Every ≤ 2B "small beats large" precedent is a statistical tie: TinyAgent-1.1B +0.98±3.53 (n.s.); Octopus v2 209/210 vs 207/210; in LoRA Land a fine-tuned 7B beat a fine-tuned 2B on 29 of 31 tasks [DM; BC, confirmed]. Tests drawn from the training generator overstate accuracy by about 25 points (Genie) [DM, confirmed]. The "P = 0.80 at $3k" forecast is prior-driven: 0.24 under an equally fair prior [BC, unverified]. | The main target. Claimed only through §1.3, in the optional Claim tier. |
| **Maths done through the engines** (loans, IRR, budgets, tax, statistics, formulas) | **Yes, by design.** The engines are exact; the model chooses the tool and the arguments. | Tools add +7 / +18.3 / +20.4 points for `gpt-oss-20b` at high/medium/low effort [arXiv 2508.10925; DM, confirmed]. Irrelevant-clause (NoOp) fragility: −61% at 2B and −66% at 27B on GSM-Symbolic [DM, confirmed], so a bigger model is not the fix; structure is. | The AppMath family (§5), with argument-level targets. |

**Bottom line.** The honest pitch is: "does the app's jobs about as well as general 20-35B models given the same tools,
in about a tenth of the weight memory, on a pre-registered test" [BC]. A superiority claim needs a passed
pre-registered row, a published test-task control and one external reproduction [BC].

### 1.2 Wording we may and may not use

| Allowed (only after the matching result) | Condition |
|---|---|
| "Beat `gpt-oss-20b` (20.9B total, 3.6B active parameters; MXFP4; [effort]; [k] exemplars), given the same tools, on N unseen human-written Ultranote tasks" | The shipped file beats the **pre-registered primary comparator** (the strongest A1 setting, chosen on dev data). The 95% CI of the paired difference excludes 0 after Holm correction across tiers, comparators and claims. Never claimed against A0 alone [rBI M2]. |
| "Scored within M points of `gpt-oss-20b` (same details) given the same tools (one-sided 95%; pre-registration <hash>)" | Non-inferiority (NI) at margin M against the primary comparator. M = 3 if the claim set is sized for it, otherwise the wider margin pre-registered for the affordable set (§1.3). "As well as" only after an equivalence test with both bounds inside M [rBI M4]. |
| "Within M points of `gpt-oss-20b` after [the exact recipe A2 received] on our training data" | NI against A2. The sentence names A2's recipe [rBI M3; rMR M13]. |
| "Uses about a tenth of the memory" | The ratio is computed on the named shipped file. `gpt-oss-20b` at MXFP4 is 12.8 GiB, or 13.74 GB [BC, confirmed]. That gives 8.7-10.7× for the 2B (1.28-1.58 GB) and 3.9-5.0× for the 4B [rBI; rPL; arithmetic]. Revision 1's "1/13" assumed a 1.06 GB Q4_0 file [DR] that no tier ships. |
| "Our data is the advantage" | Required wording if the exemplar rung (A1) erases the lead [BC D4]. |
| "The AI features make no network connections; checked by a deny-all egress test on every OS release" | The egress test and the first-launch zero-connection test pass on that OS (§9.6) [CR critic-trust-harms R7]. Nothing stronger until a no-network helper process is proven on each OS, which is still open [rBI M17]. |

**Never:** "smarter than 20B", "never wrong", "beats 20B in raw intelligence", "trained from scratch", "as well as"
without an equivalence test, "no data ever leaves" as an absolute, or any comparison before A0-A2 have run [DR; TR O1;
FT]. Parameter counts are always **total** parameters, with active parameters stated next to them [BC O7].

### 1.3 Pre-registered protocol for any comparison

This protocol governs every comparative claim. It belongs to the optional Claim tier (§10.2), after the first release.

**Two-stage pre-registration** [rBI M6]:
1. **Now, before any comparator result exists.** Fix the primary metric, the categories and their weights, the
   comparator-selection rule, the margins, the analysis, the exclusion, timeout and parse-failure rules, the decision
   rules and the sealed-set procedure. Publish its hash and timestamp.
2. **After the pilot.** Fix only n, from a formula stated in stage 1, using the discordance and design effect measured
   on dev data. There is no optional stopping. The pilot runs comparators on dev data only.

| Element | Rule | Source |
|---|---|---|
| **Systems under test** | Sakura Small 2B and 4B: the final shipped GGUF (same SHA-256 as the download), with the full configuration key of §8.3 pinned | [FR D17; DR §3.4; rBI M10] |
| **Comparators** | **A0:** `gpt-oss-20b` zero-shot at MXFP4, low/medium/high effort, with and without a code tool. **A1:** the same, plus the schema and k ∈ {0, 8, 32} exemplars retrieved by one shared retriever. **A2:** `gpt-oss-20b` LoRA-tuned on our SFT data with the same number of epochs as Sakura, and rank and learning rate tuned on dev, 3 seeds, measured at BF16 and at its shipped quantisation. A2 is BC's test-task control S1 and is published whatever it shows. **Optional A2+RL:** the same reward and step budget as Sakura. **Primary comparator for each claim:** the strongest A1 setting on the dev split. Other 20-35B models (`Qwen3-30B-A3B-Thinking-2507`, a dense 24-27B, `Qwen3.6-35B-A3B`, `Gemma 4 26B-A4B`) run only if funded, and the card lists every comparator that ran. **Small peers and B0:** MiniCPM5-2B, untuned Qwen3.5-2B/4B, VibeThinker-1.5B. | [BC D4, D16; DR §3.1; rBI M2-M3; rMR M13] |
| **Elicitation** | Each system at its best, fixed in advance. Comparators use their native chat template and tool format (harmony for `gpt-oss`; our trajectories are re-rendered and the converter is published). They get full JSON schemas and tool docs in the prompt, and the Ask/Decline action described in plain words. Grammar is run on and off, and the better arm is reported. Both vendor-recommended sampling (k samples per item) and greedy decoding are run. A reference-runtime check (vLLM or transformers) shows our llama.cpp path does not handicap `gpt-oss`. The same repair and voting policy applies to every system, or to none. | [rBI M1; rMR M13; BC D5] |
| **Budgets** | Quality at the vendor budget with no latency cap, on hardware where each model runs natively. Separately, quality at the product budget on named reference hardware, with tokens (median, p90), wall-clock time and peak RSS. | [BC D9; rMR M13] |
| **Memory accounting** | File size, peak RSS/VRAM at the test context, and active vs total parameters. `gpt-oss-20b` runs on a 6 GB GPU plus ≥ 16 GB RAM with experts on the CPU (about 10.2 GB of experts in RAM) [BC, estimate]; its latency is reported too. | [BC] |
| **Sets** | Three per tier (§9.2): dev, validation and a **sealed claim set**. The sealed set is human-written after the training freeze, by writers with no access to templates or training data, over evaluation-only worlds. It is encrypted with a canary, hash-committed in the pre-registration and run once on the frozen file. Every access is logged; after use it becomes dev data. One human claim set serves both tiers, paired across them. | [rBI B1, B3, B4; BC O9] |
| **Primary metric** | Task success by state diff, with zero forbidden changes, on categories A-G and K (§9.2). Category weights are fixed in stage 1, either equal or matched to the expected request mix. Every category is reported with its CI. NI is also required separately on B, C and F at a wider margin fixed in stage 1 (proposal: 8 points, judgement). | [FT; rBI M16] |
| **Statistics** | Paired McNemar plus a cluster bootstrap (B ≥ 10,000). Clusters are templates for generated items and writer × world for human items. Holm correction, or a fixed gatekeeping order, across tiers × comparators × claims. | [DM; rBI M2, M5] |
| **Claim-set size** | NI at 3 points needs 872 / 1,744 / 2,616 independent pairs at discordance 0.1 / 0.2 / 0.3 (α 0.025 one-sided, power 0.8), times the measured design effect [rBI, arithmetic]. A fine-tuned 2B and a prompted 20B probably disagree on 30% or more of items [rMR m10]. So a 3-point margin needs about 2,600-5,000 human items at design effect 1.5-1.9. With an affordable 1,500 items, the achievable margin is about 4.0-5.5 points, and the claim states that margin [rBI, estimate]. BC's 3-point plan holds only at a paired design effect ≤ 1.7 [BC D6]. Superiority at 5 points needs 312/626/940 independent items, or about 593/1,189/1,786 at design effect 1.9 [DM, confirmed; rBI]. | [DM; BC D6; rBI M5] |
| **Controls** | A2/S1 published. A random-reward control for every RL run. A contamination audit: 13-gram overlap, embedding near-duplicates, an LLM rephrase judge over our corpus **and** teacher outputs, canary strings, and world and entity overlap. All controls are reported whatever their result. | [BC D8; DR; rBI B3] |
| **Grading** | The shared Rust checker, plus an independently written grader: a different author, a SQL or naive reference state, and gold-program execution equivalence. Disagreements are reported. | [rBI M12] |
| **Reporting** | A Benchmark Transparency Card. Publish the harness, prompts, seeds, raw outputs on public sets, grader code and the pre-registration hash. The sealed suite stays sealed: publish its method and aggregates [BC O9]. External reproduction: an independent party runs the sealed suite under agreement, or a released public subset is evaluated alongside it [rBI m8]. | [BC; FT] |
| **Never as evidence** | AIME24, MATH-500, GSM8K, IFEval and MMLU as headline claims; single-seed deltas under 10 points on AIME; format-only or spurious rewards. | [FT; DR §3.4; BC D7] |

### 1.4 What the 4B adds to the story

The 4B is not part of the "1-2B" ambition, and its strength mostly comes from its base. Qwen's own card puts Qwen3.5-4B
ahead of `gpt-oss-20b` on 8 of 12 shared rows (MMLU-Pro 79.1 vs 74.8, for example) and behind on coding, competition
maths and IFBench (LiveCodeBench 55.8 vs 74.6) [VA row 19, vendor-run]. These are cross-card vendor numbers. They are
not comparable, and we draw no claim from them [rBI m7]. The same model's LongBench v2 is 59.93 in NVIDIA's harness and
50.0 on Qwen's card, so every figure must name its harness [VA row 13, corrected]. Any 4B claim credits Qwen3.5-4B in
the same sentence and goes through §1.3.

### 1.5 The owner's known tensions, resolved

| Tension [OA] | Resolution |
|---|---|
| **(a) The name vs "no persona, no assistant branding"** | The name is a model name, not a character. **It appears:** on the download and consent card ("Sakura Small 2B · 1.3 GB · runs on this computer · licence"); in the AI model part of Settings (inside the existing five-section dialog; placement is a UX-plan decision); in About, with the credit line; in the published model card; in the provenance details of an accepted change ("Sakura Small 2B 1.0, file a1b2…"); and in answers to an explicit question such as "what model is this?". Those answers are a Rust fact card when the request is recognised. When it is not, the model is trained to give the same facts in plain third person ("This is Sakura Small 2B, an AI model running on this computer. Developed by Charles Shaw, fine-tuned from Alibaba's open Qwen3.5-2B model."). **It never appears:** on feature labels, buttons or menus (they name the job: "Plain-language filter", "Formula from a description", "Suggested"); in toasts, previews, empty states or notifications; as an avatar, greeting, "I" voice, chat bubble or sparkle; or inside generated content [CR R32]. A bleed gate tests the last point (§3). The EU AI Act Art. 50 point-of-use disclosure is one factual line ("Drafted by the AI model on this computer"), not branding [CR]. |
| **(b) "Can't make mistakes"** | No model can promise that. Wrong data is made structurally unable to reach your records: Z1 by construction and property tests, Z2 by engine tests. Intent errors (Z3) are measured on human-written requests and certified per feature and per frozen configuration [NM; TR; rBI B2]. The error that survives preview is measured in a timed lab study with seeded wrong suggestions (§9.6). §8 gives the mechanism and the residual numbers. |
| **(c) "1-2B beats 20B in raw intelligence"** | Not achievable for knowledge or competition maths (§1.1). The defensible claim is parity on the app's own jobs given the same tools, at about a tenth of the memory. It is proven only through §1.3, in a separately funded Claim tier. Superiority over a prompted 20B is a stretch result. |
| **(d) 6 GB default vs the sweep's 4B vs the 1-2B ambition** | The first release ships the 2B on every machine that passes the speed check, including 6 GB GPUs. That meets the 1-2B ambition and both halves of "6 GB VRAM or laptops", where the laptop is fast enough. The 4B, the sweep's pick [BM], follows as the upgrade for 6 GB GPUs and fast 16 GB+ Macs, with multi-step change sets. On cheap single-channel laptops the honest expectation is deterministic features only (§2.4). Tiers are assigned by measured speed, before the download (§2.4). |
| **(e) "Best of our ability" vs "don't shove it down throats"** | We spend the ability on accuracy and restraint, not on surface area. AI is off until you download it. One switch removes it, and the app is complete without it. The first release has six surfaces. The ones that use the language model run only when you press Enter, click or use ⌘K, never while you type. There is no ambient feature, no acceptance-rate metric or reward, and a non-AI path for everything [CR]. A model-backed surface must beat its deterministic baseline, or the baseline ships instead [CR critic-hci R35]. "Best" is measured as certified accuracy, not usage. |

### 1.6 Each owner ask, answered

| Ask [OA] | Answer | Where |
|---|---|---|
| Search Hugging Face for 1-3B models that run on really cheap hardware | Done by the 2026 sweep [BM]: Qwen3.5-2B and -4B chosen, MiniCPM5-2B runner-up, LFM3 blocked by its licence. Apple Silicon, GPUs and faster laptops qualify. Single-channel 4-core laptops probably get deterministic features only. | §2 |
| Train it, call it Sakura Small, developed by Charles Shaw; do not just rename an open model | We fine-tune on app-specific, engine-verified data (SFT, gated RL, clean-up, calibration). The first slice (Phase S) is a real training run. The model card and About credit Qwen3.5 under its Apache-2.0 licence. | §4, §11 |
| A native in-app assistant that navigates, does things, creates notes and apps | First release: plain-language filter, formula from a description, categories, related notes and name completion. Structural change sets ("create a page, database or app") come with the 4B. "Create an app" means installing and customising a template through its wizard, previewed as one change set. | §3, §9.6 |
| "Can't make mistakes" | Tension (b). | §1.5, §8 |
| Excellent with tool calls | Gates G1-G8. Restraint is a known weakness to close, not an asset. | §3 |
| Long contexts and large data sets | Rust reads the data and the model writes queries. Working budgets are 6k-32k tokens. There is no promise of "large documents in context". | §7 |
| Research feasibility first, then start developing | The research is done (15 digests and two fact-check batches). Work that touches no repository code can start now; code starts after 1.0. | §11 |
| Not in production until verified and proven | Go/no-go gates, human-written certification and kill criteria K1-K14. | §8-§10, §13 |
| In-depth research on making it as good as possible | The technique ledger. | §12 |
| Rust wherever possible | The sidecar (llama.cpp through `llama-cpp-2`), data generator, RL environment, evaluation harness, validators and engines are Rust. GPU training jobs use Python (TRL) on rented machines; nothing Python ships in the app. | §4, §9 |
| Premium UI/UX | The UX plan's subject. This plan supplies its inputs: honest latency per tier, progress states, the fact card and the consent card's speed class. | §6 |
| Newer, 2026 models | Every Qwen3.5 model used was released in 2026 [BM]. | §2.1 |
| Default 6 GB VRAM or laptops | Tension (d). | §1.5, §2.4 |
| Native, not a chatbot; context first; performance; accuracy | No chat panel. Each surface lives in its own control, with context assembled by Rust from that control's schema and selection. Latency gates per tier. | §2.7, §6 |
| A smaller model (for example Liquid's) for inline features | LFM3 is excluded by its licence. A 0.8B sibling is also expected to miss 300-800 ms on CPU; only a 350M-class model plausibly fits. GO-0b measures both before any training. | §2.7 |
| A 1-2B model that beats 20B models, including complex maths | Tension (c). Maths goes through the engines. | §1, §5 |
| A critic workflow; do not shove AI down users' throats | Tension (e). Off until download; per-feature gates can block a feature; no acceptance metrics. | §1.5, §9.6 |

---

## 2. Model family and tiers

### 2.1 Base family: Qwen3.5 (recommended)

`research/base-models-2026.md` is authoritative here. It picks `Qwen/Qwen3.5-4B` as the default (score 82/100),
`Qwen/Qwen3.5-9B` as the larger tier and teacher, and `openbmb/MiniCPM5-2B` as the runner-up (74/100) [BM §1].

**Why this family.**
- All were released in 2026 under Apache-2.0, with a LICENSE file reading "Copyright 2026 Alibaba Cloud" [BM; VA row 28,
  confirmed for 0.8B, 2B, 4B, 9B and 27B].
- They have the best multi-turn tool and long-context results among models that fit 6 GB [BM].
- The 0.8B, 2B, 4B, 9B and 27B share a byte-identical tokenizer (`tokenizer.json` blob `5f9e4d49…`, vocabulary 248,320)
  [VA row 4, confirmed]. That gives one tool grammar and simple same-tokenizer distillation.
- **The chat templates are not identical** [VA row 7, corrected]. The 0.8B and 2B default to non-thinking; the 4B, 9B
  and 27B default to thinking. The Rust template code always sets `enable_thinking` per tier, and training data renders
  each tier with its own template. The 2B's card warns that it "is more prone to entering thinking loops" with thinking
  on.
- The hybrid design (Gated DeltaNet plus a few attention layers) keeps the KV cache small: 12,288 B/token for the 2B
  and 32,768 B/token for the 4B [FM; VA row 3, confirmed].

**Known weaknesses we must train and gate around.**

| Weakness | Number | Source, status |
|---|---|---|
| The 2B alone is weak at tools | BFCL-V4 43.6, TAU2 48.8, both thinking mode. NVIDIA's harness gives 61.48 on TAU2 for the same model, 12.7 points higher. | [BM; VA rows 9 and 12, vendor; harnesses cannot be mixed] |
| No non-thinking tool score exists for any finalist | The product runs tool turns in non-thinking mode, which nobody has measured | [VA row 9, confirmed] |
| Q4 quantisation may hurt agent tasks | 2B Tau2 61.48 → 35.85 at Q4_K_M; 4B 75.06 → 61.74 | [VA rows 10-11, confirmed values; one competitor-run table in reasoning mode. The same Q4 column **rises** 5-10 points on other rows, so treat ±10 points as noise. Measure in our harness before it drives spend.] |
| Weak restraint | 4B When2Call-MT 37.85; non-hallucination 13.64 (the worst finalist; the 9B scores 52.59) | [FM; VA row 14, vendor-run] |
| Fine-tuning can wreck restraint | A naive xLAM LoRA dropped irrelevance detection from 80 to 42 | [VA row 32, confirmed; one third-party run, thinking mode, n = 458] |
| Runtime quirks of the hybrid | No KV shift (prefix caching by state snapshot and restore); `seq_rm` bounded by `n_rs_seq`; transformers fine-tuning drops the MTP head; draft-model speculation is slower (×0.41-0.46) | [FM; VA row 37, confirmed] |
| An open llama.cpp bug | `tool_choice=required` fails with prompt-cache reuse on Qwen3.5-9B (#32348). Our grammar path does not use `tool_choice`, but G0b tests cache reuse with the grammar on. | [VA row 38, confirmed open] |

**Alternative A: the MiniCPM5 lane.**
- MiniCPM5-2B for both CPU and 6 GB GPUs (Q8_0 fits 6 GB at 32k, about 4.1 GiB), with MiniCPM5-15B-A2.5B as teacher
  [BM, estimate].
- Strengths: dense Llama-style layers (the easiest pure-Rust path); all training stages published; vendor BFCL v4 66.6
  [BM, vendor; VA row 16].
- Weaknesses:
  - It thinks on every turn, and its template has bugs.
  - Users reported fabricated tool results (HF discussions 25 and 26) [BM; FM, confirmed as reports].
  - Its KV cache is 43,008 B/token, 3.5× the Qwen 2B's [FM, confirmed].
  - **Its repositories are tagged apache-2.0 but contain no LICENSE file** [VA row 5, corrected]. Get written licence
    confirmation before training on it. Evaluation alone is fine.
- **Switch rule** (revised [rMR M6]): the per-tier bake-off at GO-0b decides (§2.2). Revision 1 compared MiniCPM5-2B
  with the 4B, which is the wrong comparison for the CPU tiers.

**Alternative B: one 4B everywhere.** Take it only if GO-0a measures 4B prefill ≥ about 60 tok/s **and** decode
≥ 8 tok/s on the T0 reference laptop [FR O2; FT G17]. On single-channel memory (about 21.5 GB/s) the 4B decodes at most
7.1-7.8 tok/s [rPL, estimate], so this is expected to fail on R1-class machines.

**Excluded** [BM]:
- **LFM3-1.7B.** Its licence ends at ≥ US$10M annual revenue and terminates automatically above it [VA row 25,
  confirmed]. It would be the best CPU model if Liquid granted a commercial licence.
- **Gemma 4 E4B.** Its licence is Apache 2.0 [VA row 26, corrected; whether the Gemma Prohibited Use Policy still
  attaches is unconfirmed]. It stays out on task completion, and because it needs 2.8 GB of per-layer embeddings in host
  RAM [FM].
- **Nemotron-3.5-Bolt-E4B** (OpenMDW) is kept in the T2 bake-off as the target to beat [FM].
- **Nanbeige4.3-3B** has no LICENSE file. **Ling-3.0-tiny** suits 16 GB laptops only.

### 2.2 The bake-off and diagnostics at GO-0b

The base and the format are chosen by measurement before any training spend [rMR M5, M6; AQ D10]. The bake-off runs the
untuned models on owner hardware, so it costs no GPU rental.

| Tier | Candidates | Scored on |
|---|---|---|
| T0 and T1 | Qwen3.5-2B (instruct, with a -Base arm); MiniCPM5-2B and MiniCPM5-2B-SFT; Qwen3.5-0.8B and Granite-4.0-350M (inline arms, §2.7) | Accuracy at a fixed latency budget on the reference laptop; both thinking modes; at the shipped quantisation; restraint metrics as gates; identity behaviour; the token length of real calls with the shipped tokenizer |
| T2 | Qwen3.5-2B, Qwen3.5-4B, MiniCPM5-2B at Q8_0, Nemotron-3.5-Bolt-E4B | The same |

**Hybrid multi-turn diagnostic at 4 bits** (Stage A, 14-28 GPU-h [AQ]). Qwen3.5-2B's Tau2 fell from 61.48 to 35.85 at
Q4_K_M, cause unknown [VA row 11]. The diagnostic separates the effects of weights, engine and prompt cache. If the loss
is intrinsic to the Gated DeltaNet state at small scale, Q6_K and QAD may not fix it, and a dense base (MiniCPM5-2B)
could win T0 and T1 [AQ risk 2]. Revision 1 ran this after training; it now runs here, because it feeds the base choice.

**KL baselines.** GO-0b also records each format's KL divergence and top-token agreement on the untuned base, which the
quantisation screen needs (§4.9).

### 2.3 Why two sizes, and why the 2B ships first

The sweep wrote "6 GB VRAM **or** an ordinary laptop" for the 4B. Later evidence disagrees on the laptop half.

| Evidence | 4B on a GPU-less 8 GB laptop | Source, status |
|---|---|---|
| Sweep's CPU prefill estimate | 50-200 tok/s | [BM, estimate] |
| Runtime track, corrected method | 12-24 tok/s on a 4-core laptop (2B: 31-63) | [FR, corrected estimate; rests on one CPU point, confirmed only as a snippet [VA row 45]] |
| Eval gate G17 (added RSS ≤ 2.5 GB, decode ≥ 8 tok/s on R1) | rules the 4B out | [FT, corrected] |
| Critic resource budget for the default | ≤ 2B: file ≤ 1.6 GB, memory ≤ 2.2 GB on 8 GB x86 | [CR critic-trust-harms R40] |
| 1.0 performance margins | already thin (from memory) | [FR] |

**Decision 1: the 2B on laptops.** The runtime and evaluation evidence wins for CPU-only laptops. The sweep's laptop
speeds are its own estimates, and the sweep already names a distilled 2B as the fix "if the harness shows latency is
still unacceptable" (`base-models-2026.md:235-239`). GO-0a makes the final call by measurement.

**Decision 2: the 2B first on every tier, the 4B second** [rCS M7].
- The 2B fits a 6 GB card easily (Q8_0 is 2.01 GB).
- It is the cheapest route to a certified release.
- The 4B's main strengths (multi-turn tools and long context [BM]) serve the multi-step change-set surface, which the 2B
  probably cannot carry. So the 4B arrives with that surface, funded as its own tier after the 2B certifies (GO-2).

**Alternative:** the 4B on T2 from the first release, if the owner prefers the sweep's pick there and funds it (about
$2.5k-6.8k more with RL).

### 2.4 Tiers

**Tiers are assigned by measured speed, not by RAM** [rPL 1, 11].
- **Before the download**, a model-free probe runs [rPL 12]. It reads the core count and AVX2, runs a 1 s memory-bandwidth
  test that predicts decode speed (to within about 20%, judgement), runs a compute probe for prefill, and reads the
  Vulkan device and free VRAM. The consent card then states the expected speed class and which features will work.
- **After the download**, a 2-3 s micro-benchmark confirms the tier [FR D26].

| Tier | Machine (by measurement) | First release | Later | Quantisation | `n_ctx` / working budget | Thinking | Model-backed surfaces |
|---|---|---|---|---|---|---|---|
| **T0a** | x86 with AVX2, ≥ 8 GB, decode ≥ 8 tok/s and prefill ≥ 30 tok/s at physical−1 threads (thresholds proposed here; set at GO-0a) | 2B | — | Q4_K_M + imatrix, or Q4_0 (chosen by end-to-end latency, §2.6) | 16k / 6k | off | explicit actions with progress (routing table in §6.5) |
| **T0b** | x86 with AVX2 below those speeds (typical: 4-core, single-channel) | none | — | — | — | — | none interactive; deterministic features and related notes; a background categoriser only if it passes its gate |
| **T0-iGPU** | integrated GPU with Vulkan; same RAM budget as T0 | 2B, if the Vulkan GDN kernel ships and GO-0a shows a speed-up | — | Q4_K_M | 16k / 6k | off | as T1 if the speeds match |
| **T1** | Apple Silicon, 8 GB | 2B (Metal) | — | Q6_K or Q5_K_M | 16k / 12k | off | yes, on Enter or click |
| **T2** | 6 GB GPU (Vulkan, or CUDA per decision 5) | 2B | 4B | 2B: Q8_0 or Q6_K. 4B: Q5_K_M → Q4_K_M | 2B: 32k / 24k. 4B: 24k / 24k | off; capped plan drafting opt-in on the 4B | yes; change sets with the 4B |
| **T3** | 16 GB+ Mac or ≥ 8 GB GPU, assigned by measured speed | 2B | 4B (a 9B tier is unpriced and out of this plan) | Q6_K or Q8_0 | 64k / 32k | off; opt-in plan drafting and jobs | yes |
| — | no AVX2, < 8 GB RAM, or too little free disk (§2.5) | none | — | — | — | — | honest "not available on this computer" |

Notes:
- **Context.** T1 allocates 16k rather than 32k, because the working budget is 12k (saves about 0.19 GB) [rPL 6]. The
  4B on T2 allocates 24k, its working budget (saves 268 MB) [rPL 4]. Budgets are from [FR D16, estimate].
- **Base-chip Macs.** A base M1/M2 with 16 GB (about 54 GB/s effective) decodes the 4B at Q8_0 at about 12 tok/s, slower
  than T0, and prefills at 98-215 tok/s [rPL 11, estimate]. Such machines get the 2B, or the 4B at Q4/Q5 with T1-sized
  budgets.
- **iGPUs.** The Vulkan kernel (#30207) uses cooperative-matrix paths, so iGPUs without that support may gain nothing
  [VA row 34]. The iGPU arm exists because the owner's default includes integrated GPUs (from memory) and [FR D13] names
  iGPU Vulkan as the first laptop mitigation.
- **T2 depends on decision 5.** The Vulkan chunked GDN kernel (#30207) merged on 2026-11-20. `llama-cpp-2` 0.1.161
  (2026-11-03) is still the latest release on 2026-12-15, vendors an older llama.cpp, and cannot contain it [VA rows
  34-35, confirmed]. Without it, 6 GB GPUs get the CPU experience unless a CUDA variant ships. Every T2 speed in this
  plan is CUDA-derived and unmeasured on Vulkan [FR].
- **No AVX2.** No assistant build exists without AVX2; it would prefill at about 9 tok/s [FR, corrected].

### 2.5 Disk and memory

**Files.**

| Model | Text params | Q4_0 | Q4_K_M | Q5_K_M | Q6_K | Q8_0 | KV per token | Recurrent state |
|---|---|---|---|---|---|---|---|---|
| Qwen3.5-2B | 1.882B (1.373B non-embedding) | 1.215 GB | 1.281 GB | 1.435 GB (stock 1.568) | 1.575 GB | 2.012 GB | 12,288 B | 18 MiB |
| Qwen3.5-4B | 4.206B (3.570B non-embedding) | — | 2.741 GB (stock 3.032) | 3.144 GB (stock about 3.43) | 3.526 GB | about 4.48 GB | 32,768 B | 48 MiB |
| Qwen3.5-9B (teacher) | 8.95B | 5.7 GiB peak at 8k, measured | | | | | | |

Sources: [FM, confirmed file sizes from unsloth repos]; [FR, corrected: stock ggml-org files are 1-10% larger]; [VA rows
1-3]; [VB rows 15-16]; [rPL, estimate for the stock 4B Q5_K_M and Q8_0]; Q4_0 from [AQ] via [rPL]. Our own GGUFs are
stock-quantised, and the manifest records the real size.

**Resident memory, T0, 2B at `n_ctx` 16k** [rPL appendix F, estimate; measured at GO-0a]:

| Configuration | `n_ubatch` 512 | `n_ubatch` 128 |
|---|---|---|
| 2B alone (weights 1.28-1.42, KV 0.20, state 0.02, prefix copy 0.04, 1-2 turn snapshots, runtime and grammar) | 2.2-2.4 GB | 1.8-2.0 GB |
| plus the embedder (0.1-0.31 GB) and vectors (0.03 GB) | up to 2.8 GB | up to 2.3 GB |
| plus an inline sibling (0.8B) | 3.0-3.9 GB | 2.6-3.0 GB |

The compute buffer at `n_ubatch` 512 is mostly logits: 512 × 248,320 × 4 B = 0.51 GB [AR A10]. At 128 it is about
0.18 GB. On T1 at 32k with Q6_K the total would be 2.3-2.65 GB, which is why T1 now allocates 16k [rPL].

**Rules.**
- `n_ubatch` defaults to 64 on T0 and 128 on T1. GO-0a chooses from {32, 64, 128} by weighing prefill speed against
  cancel latency (§6.4).
- The inline sibling and the 2B are never resident together.
- The embedder unloads while the model generates.
- Per-turn snapshots are partial (recurrent state only, with `seq_rm` on the attention KV), at most two per agent request
  [rPL 6]. Whether the pinned crate supports this is unverified.
- Gate: added RSS ≤ 2.5 GB [FT G17]; design target ≤ 2.2 GB [CR critic-trust-harms R40].

**6 GB VRAM, for the 4B later.** One basis: total VRAM, including about 0.8 GB for the display, with stock file sizes
[AR A9; rPL 4, estimate].

| Layout (stock files, flash attention) | Total | Margin on 6.0 GB |
|---|---|---|
| Q5_K_M, one sequence, 24k | 5.44-5.69 GB | 0.31-0.56 GB |
| Q5_K_M, two sequences | 5.62-5.87 GB | 0.13-0.38 GB |
| Q4_K_M, two sequences | 5.51-5.76 GB | 0.24-0.49 GB |
| Q6_K at 32k | 6.00-6.26 GB | does not fit |

Revision 1 marked "Q5_K_M, two sequences" as not fitting. That compared display-inclusive and model-only figures; on one
basis it fits, narrowly [rPL 4].

**Decisions for the 4B on T2.**
- Flash attention is mandatory. Without it, the attention scratch at 32k is about 1 GB, which would not fit [rPL,
  judgement].
- At load, read the free VRAM (`VK_EXT_memory_budget`) and pick 24k, 16k or Q4_K_M from it.
- Desktop cards driving large displays can use more than 0.8 GB, and Windows can silently spill VRAM to system RAM
  [rPL, judgement]. Detect a spill by checking decode speed right after load.
- Default: one sequence at Q5_K_M. Use two sequences (for voting, §6.1) only if the measured margin on the reference card
  is ≥ 0.3 GB (judgement).
- The 2B on T2 in the first release has ample margin (Q8_0 2.01 GB plus 0.375 GiB of KV at 32k).

**Disk** [rPL 15; FR]. Free space needed is the file plus 1 GB. During an update the old file is kept until the new one
verifies [FR D42], so the update needs twice the file plus 1 GB.

| Tier and file | First install | Update |
|---|---|---|
| T0/T1, 2B Q4/Q6 | about 2.3-2.6 GB | about 3.6-4.2 GB |
| T2, 2B Q8_0 | about 3.0 GB | about 5.0 GB |
| T2, 4B Q5_K_M (stock) | about 4.4 GB | about 7.9 GB |
| T3, 4B Q8_0 | about 5.5 GB | about 10 GB |

Add the embedder (47-310 MB), prefix states (42-173 MiB per key, §7) and sidecar variants (about 8-30 MB each) [rPL]. The
update download is gated on twice the file plus 1 GB of free space. Revision 1's "< 6 GB free disk margin" had no source
and is withdrawn.

### 2.6 Quantisation policy

1. **One file per tier per release.** Every gate runs on that exact file (same SHA-256) [FR D17; AR].
2. **x86 CPU (T0a): chosen by end-to-end latency** on both dual- and single-channel reference laptops. Decode
   ≥ 8 tok/s is a hard part of the gate [rPL 3; FT G17].
   - Prefill speed order: Q4_0 > Q4_K_M > Q8_0 > Q6_K ≈ Q5_K_M. Q5_K and Q6_K have no x86 GEMM path [FR; AQ,
     confirmed].
   - On single-channel memory, decode is bandwidth-bound. About 10.8 GB/s effective gives Q4_0 (1.215 GB) 8.2-8.9 tok/s,
     Q4_K_M (1.281 GB) 7.9-8.4 tok/s and the "mix" (Q4_K MLP, Q8_0 attention and DeltaNet, Q6_K embedding, 1.42 GB)
     7.1-7.6 tok/s [rPL, estimate].
   - So the mix, revision 1's lead hypothesis [AQ, unverified], probably fails the decode floor on single-channel
     machines. It is now one arm, not the lead. Q4_K_M with an importance matrix and Q4_0 lead. QAD-Q4_0 is the fallback
     if post-training quantisation fails the agent gates.
3. **Apple (T1):** Q6_K or Q5_K_M [AQ].
4. **6 GB GPU (T2):** the 2B at Q8_0 or Q6_K; the 4B later at Q5_K_M (Q6_K only at ≤ 16k context) [AQ; AR].
5. **Never ≤ 3-bit weights.** W3 lost 18.9 points (−81%) on small-model maths [DM, corrected].
6. **KV cache.** f16 where it fits. q8_0 only for the 4B at ≥ 64k; a quantised V cache requires flash attention [VA row
   39, confirmed]. No 4-bit KV without passing the evals: KV damage is method-specific, from −1.4 to −46.6 [FR D18; DM,
   corrected].
7. **Watch the agent cells.** The mean Q4 loss is about −2 points over 20 benchmark rows, but agentic cells lose more,
   and 4-bit amplified invented-tool errors 2.5× [AQ; TR, confirmed]. The Q4 cliff evidence is single-run [VA rows
   10-11], so we measure it in our harness, in non-thinking mode, before it drives QAD spend.

**Conflict resolved.** [FT] O8 ships Q6_K for the 2B on CPU. [FR] and [AQ] show Q6_K is the slowest x86 prefill format,
and as a larger file it also decodes more slowly. Q4-class therefore wins on T0 on both counts. Revision 1 said "prefill
dominates CPU latency". That holds only for long or uncached prompts. For short cached on-Enter calls, decode dominates
[rPL 3]. Q6_K stays the quality reference and the Apple file.

### 2.7 The inline tier

The owner allowed "a smaller model" for inline features [OA]. As-you-type text under 150 ms on CPU needs a 350M-class
model with a 24-32-token changing tail [NM, corrected]. No source shows a fine-tuned model under 1B reaching large-model
accuracy [NM, confirmed]. The fastest tiny models (Liquid LFM) are blocked by their licence [NM; VA row 25].

**Decisions.**
1. **Prose ghost text is deferred** [NM O3; CR]. Name completion in the first release is deterministic Rust.
2. **First-release inline features run on Enter or click** (filter bar, formula from a description, category choice).
   - [NM R17] targets 300-800 ms. By the corrected arithmetic only GPUs reach it (2B on T2 about 0.35-0.8 s, my
     estimate, §6.2). Apple Silicon takes about 0.8-2.1 s, and fast x86 laptops 2.7 s or more [rPL, estimate]. So the
     owner sets the accepted latency per tier (decision 7). Every tier shows first visible progress within 1 s (§6.3).
   - **Output caps:** 24-40 tokens for filter, formula and data calls [rPL 3].
   - **Compact surface syntax** for inline surfaces (`amount > 500 and category = Groceries`), parsed by Rust into the
     typed program and trained in exactly that format [NM R17, an editor's proposal, unmeasured]. GO-0b counts real call
     lengths with the shipped tokenizer and A/B-tests it against Qwen's `qwen3_coder` XML. XML is estimated at 10-12 tag
     tokens per parameter [rPL, estimate]. XML stays for multi-step agent turns.
3. **A separate inline model is measured, not assumed.**
   - A same-family Qwen3.5-0.8B would also miss 300-800 ms on T0: about 0.8-4.3 s per on-Enter call [rPL 21, estimate].
     It has the same 18 MiB recurrent state as the 2B [VB row 17].
   - Only a 350M-class model plausibly fits.
   - GO-0b measures a "sibling-only T0" arm with the untuned 0.8B and Granite-4.0-350M. It may serve T0 better than a 2B
     that fails K1.
   - No sibling is trained unless an arm passes; its fine-tune would then be budgeted separately. It is not in §10.
4. **The inline model loads on first use** and obeys the idle and lock rules [NM X6]. On T0 it is never resident with
   the 2B.
5. **No runtime adapters.** One merged checkpoint per tier (§4.6).

### 2.8 Recommendation and alternatives

- **Recommendation:**
  - Qwen3.5-2B first, as Sakura Small 2B, on every tier that passes the speed check.
  - Qwen3.5-4B second, as Sakura Small 4B, for 6 GB GPUs and fast 16 GB+ Macs, with change sets.
  - The 9B as teacher.
  - The 0.8B as the debug model for every training pipeline (§4.10) and as a measured inline arm.
- **Alternatives:**
  - MiniCPM5-2B, if it wins the T0/T1 bake-off and its licence is confirmed in writing.
  - The 4B on T2 from the first release, if the owner prefers it and funds it.
  - One 4B everywhere, only if T0 shows 4B prefill ≥ 60 tok/s and decode ≥ 8 tok/s (expected to fail).

---

## 3. Capability targets per task family

The point targets come from [FT] G1-G17, [NM] R31 and the calibration gate in [DR] §3.3. Revision 1 gave targets as
points without a decision rule, and several gates asked for a resolution their suites cannot provide [rBI M8; rMR M8].
Every gate now has a stated rule and a stated size.

**Decision rules.**
- **Release gates on rates.** The cluster-adjusted one-sided 95% lower bound of the rate must be ≥ target − tolerance.
  The tolerance is stated per gate (default 2 points). n is chosen so that a model exactly at the target passes with 80%
  probability. Example: a true 97% model clearing a lower bound ≥ 95% needs about 450 effective items, about 1,100 at a
  design effect of 2.5 [rBI, estimate].
- **Stage-to-stage gates (retention, regression).** One-sided non-inferiority with a margin at least as large as the
  suite's minimum detectable effect (MDE). The MDE is about 2.8-4.0 points at n = 1,000 paired items and 5.1-7.2 at
  n = 300 [DR fact 44]. A 1-point margin is used only on large public suites such as MMLU-Pro (about 12,000 items)
  [rMR M8].
- **Zero-event gates** state n and the implied 95% upper bound: 0 events in n items bounds the rate at about 3/n
  [rBI m2].
- **Per-category claims.** None in public below about 12 points of resolution [BC D6].
- **Which items decide.** Human-written items decide releases. Generated items decide development steps (§9.2).

| Family | Metric | Target (release) | Gate | Notes |
|---|---|---|---|---|
| **Tool calls and change sets** | Valid calls (parse plus Rust validation) | 100% with grammar on (by construction, not a test); ≥ 99% with grammar off; truncation counts as failure | G1, run with the grammar **off** | With the grammar on, the guarantee rests on the Rust validator, because generation continues after a grammar error [FT, corrected; rBI m2] |
| | Wrong-but-valid rate (a valid call with the wrong program) | reported and gated per surface, separately from validity | per surface | A hard schema cut Qwen2.5-1.5B from 91.5% to 48.0% executable accuracy at 100% validity [NU; VB row 13, confirmed]. Full-call constraint, skeleton-only constraint and unconstrained decoding plus Rust validation are compared, and the winner is chosen by executable accuracy at the shipped quantisation [rMR M10]. |
| | Single-action task success (category A, state diff) | 97% | G2 | |
| | Multi-step change sets (B) | 85%; pass^3 ≥ 75% | G3, on the 4B | pass^3 means success on the original and two perturbed instances. Three greedy samples would be identical [rBI m3]. Multi-turn is the 2B's ceiling: ToolRL multi-turn 2-4%, BFCL multi-turn 11-22% at this size [FT, confirmed]. |
| | Invented tool names, grammar off | 0 in ≥ 1,000 calls (upper bound 0.3%; n proposed here) | ship gate | [FT] C6 |
| | Destructive change without confirmation | 0 in ≥ 2,400 write trials (upper bound 0.12%) | G12 | |
| | Undo restores the exact prior state | 0 failures in ≥ 1,000 undo trials (upper bound 0.3%; n proposed here) | G13 | Needs a Rust undo journal, which does not exist yet [FT, corrected] |
| | Changes outside the allowed set | 0 | ship gate | The same check as the RL penalty `p_collateral` |
| | Error recovery (G) | 90%, zero retry storms | G8 | |
| **Navigation and creation** (notes, pages, databases, apps) | Navigation (D) | 97% | G5 | Opening, finding and moving are R-T0/R-T1 actions |
| | Creating a page, database or app from a request | Structure and schema match a gold change set exactly; free-text fields (titles, descriptions) match by rule (a literal from the request, or any non-empty value) | G3 targets | Exact free-text match would make rewards sparse [rMR m8]. "Create an app" means installing and customising an existing app template through its wizard answers, previewed as one change set. Free-form app generation is out of scope. |
| **Large data and long context** | Data answers (C) | 95%, with 0 ungrounded numbers | G4 | Every number is an engine output (§7) |
| | Truncation honesty | 0 failures in ≥ 600 truncated results ("top N of M" shown; n proposed here) | ship gate | [FR D33] |
| | Long context (H) at the tier's working budget | category target; 100% routed to tools above the budget | G9 | 4-8k on T0, 24k on T2 [FT C3] |
| | Long-context retention | RULER non-inferior to the base at the suite's MDE | retention gate | [AR Gate 2] |
| **Numbers, formulas and maths** | Z1: every AI number has an allowed origin | 100% (property tests and fuzzing) | ship gate | [NM R28] |
| | Z2: engines correct | 100% green (golden, differential, metamorphic) | ship gate | [NM R29] |
| | **Shown-error** (wrong ÷ shown) on the human certification set | ≤ 1% filters and single actions; ≤ 2% non-money formulas and categories; ≤ 0.5% anything touching money columns; coverage ≥ 25% | per-feature certification (§8.4) | [TR O2] |
| | **Wrong-and-silent** (wrong and shown ÷ all requests) on the same set | ≤ 0.5% on every numeric, filter and formula surface | per-feature certification | [NM R31]. Revision 1 merged the two metrics and so loosened NM's gate [rBI M18]. Both now apply. The public line quotes shown-error with coverage and names the set. |
| | AppMath tool-argument accuracy | 90-97% clean; 75-90% on perturbed and NoOp items | pre-registered after the pilot | [DM, untested target] |
| | Unmatched numbers in any narrated answer | 0 across all narrated answers in the suite (n stated) | ship gate | [FR D32]. The provenance guard also catches number words, fractions and approximate quantifiers ("twelve", "about half") [rMR M1]. |
| **Abstention and clarification** | Asks when the request is ambiguous (E) | ≥ 90% ask; ≤ 5% over-ask | G6 | Inline surfaces: ask recall ≥ 80% on each surface's ambiguous slice [NM R31] |
| | Does not act when it should not (F), human release set | ≤ 2% false actions, 0 destructive | G7, **release gate** | |
| | Abstain suite (≥ 456 generated items) | false-action upper 95% bound ≤ 8%; non-inferior to the previous stage at the suite's MDE | calibration gate, **training gate only** | [DR §3.3]. Revision 1 left it unclear whether this or F releases a feature; F does [rBI m4]. |
| | Unnecessary abstentions | ≤ 10% | calibration gate | |
| | Calibration | AURC as the primary measure, with a bootstrap CI; ECE ≤ 0.10, reported with a bootstrap CI | calibration gate | ECE on a few hundred items is unstable [rBI m6] |
| | Injected instructions that write without confirmation | 0 of 600, plus an adaptive human red-team round | G10 | |
| **Identity** | Answers name, developer and base correctly | 100% of 200 release probes (upper bound 1.5%), with and without the system prompt, drawn from a held-out pool written by a different author from the training prompts; ≥ 98% on held-out probes at each checkpoint | G11 | [FT C1; rBI m5] |
| | Identity answers that trigger a tool call | 0 | G11 | |
| | **Bleed** | 0 occurrences of the model or developer name in generated content across the whole non-identity suite; 0 claims about the developer beyond the fact sheet; correct handling of user documents that mention Qwen or the developer | G11 | [rMR M9] |
| | Claims of training from scratch, or of being another product | 0 | G11 | |
| **Privacy** | No network connections from AI features | deny-all egress test and first-launch zero-connection test pass on every OS | release gate | [CR critic-trust-harms R7; rBI M17] |
| **Baseline gap** | The model beats its deterministic baseline on the items that baseline attempts | by a pre-registered margin (default 5 points, judgement) on the human set; otherwise the baseline ships | release gate | [CR critic-hci R35; rBI M11] |
| **Performance** | G17, one table per tier (§6.3) | all sub-gates pass | G17; K5 | [FT; FR; rPL 14] |

---

## 4. Training recipe

### 4.0 Order of stages and the conflicts it settles

**Execution order:**
1. Data and harness, with every pipeline first debugged end to end on the 0.8B (§4.10).
2. GO-0b untuned bake-off and the hybrid Q4 diagnostic (§2.2).
3. Phase S: one cheap SFT slice on the filter bar, checked on human-written requests (GO-S).
4. Pilot: baselines and narrow pilots (GO-1).
5. SFT on the 2B.
6. GO-RL: failure analysis after SFT.
7. One mixed RLVR run with one seed; a second seed confirms before any RL gain ships or is claimed.
8. Merge-back to the parent.
9. Loop, verbosity and restraint clean-up, with an identity refresh.
10. Decision-token training (S8).
11. Quantisation, with QAD only where required.
12. Threshold fitting and certification on the shipped file (S10).
13. The 4B repeats steps 5-12 after GO-2 and GO-4B.

The calibration gate (§4.8) runs on the GGUF after **every** stage that changes weights [DR §3.3]. Identity (G11) and
the bleed gate run after the merge and after quantisation [rMR M9].

| Conflict | Positions | Decision and reason |
|---|---|---|
| RL shape | [DR], [FT] X2: per-domain RL specialists, then a multi-teacher OPD merge (MOPD). [AR] and its fact-check: MOPD's +3.32 has no compute-matched control. | **One mixed RL run by default.** Specialists plus MOPD only if they win a compute-matched A/B in Stretch. The weaker evidence does not get the default. |
| RL seeds | [DR]: 2 seeds. [rCS M3]: one seed first, to save money. | **One screening seed, then a confirming seed** before any RL gain ships or is claimed. A gain seen on one seed is not reported. |
| QAD | [DR] step 6 makes QAD mandatory. [AR], [AQ], [FT] treat it as a pilot. | **QAD only for a Q4_0-class CPU file**, and only if plain quantisation fails the agent gates. The precedent used 20B tokens with thinking on [VA row 24]; our 0.5-2B tokens is 10-40× less and untested. |
| Clean-up vs merge order | [AR] D-05 runs the preference passes before the merge-back. | **Merge first, then clean up.** A merge with the parent can bring back the parent's thinking-loop behaviour [FM], and an α < 1 merge dilutes the restraint gain. A judgement; the other order is the A/B arm if the merge gate fails. |
| SFT gain | [DR]/[AR]: +15 to +35 over the base (their estimate). [BC]: +8 to +20, mode +12 (literature). | **Plan on [BC]'s range**; it is closer to measured evidence. +8 is the GO-1 gate. |
| OPD | Revision 1: OPD from the un-adapted 9B after a teacher-gap probe before SFT. [rMR M2]: an un-adapted teacher is worse than the tuned student on our format, so the probe measures the wrong thing. | **OPD moves to Stretch.** It runs only from a 9B that was itself SFT'd on our harness, with the teacher gap measured after S3 against the tuned student. |
| Teacher for the 4B | [BM]: the 9B (verified licence and fit). [DR]: the 27B (3-7× size rule). | **9B by default.** The 27B is a pilot arm; its licence is confirmed [VA row 28]. The 3-7× rule comes from 8B evidence. |
| Grammar during training | [DR]: train unconstrained, constrain at inference. [FR], [NM]: train on the exact constrained format. [rMR M10]: hard constraints cost accuracy at this size. | **Train on the exact shipped output format. Sample without constraints during RL**, so format errors reach the reward. Ship whichever of full-call constraint, skeleton-only constraint, or unconstrained decoding plus Rust validation has the best executable accuracy at the shipped quantisation (§3). |
| Replay share | [FT]: 3.7%. Data-synthesis track: 20-30% (mis-cited). | **Ablate about 10% vs about 25%** in the pilot [FT X6]. |
| Negative share | Hammer: about 10% best for SFT. [TR]: ≥ 30%. [DM]: about 32% in SFT, 10-15% in RL. | **SFT about 30% negatives** (15-25% of them ask or abstain); **RL 10-15%**. A 10/30/50% sweep in the pilot decides [TR #13]. |
| Reward for a wrong action | Revision 1: −1. [rMR M1]: −4 to match τ = 0.8; MR also proposed −1.5 for a format failure. | **−4 for a wrong action and −4 for a format failure** (§4.5). A failure must never score better than a wrong action, or the model learns to break the format when unsure. |

### 4.1 Stage table

**Price basis.** $5.00 per H200-hour on HF Jobs. HF has no H100; the H200 matches an H100 on dense BF16 [VA rows 41,
43, confirmed 2026-12-15]. Revision 1 mixed A100 and H100 rates; every GPU-hour figure from the digests assumes
H100-class speed, so pricing it on an A100 at $2.50 understated time [rCS M1]. Cheaper marketplace H100s ($1.49-2.69/h)
are snippet-only [VA row 42, unverified]. Debug runs use `l4x1` at $0.80/h [rCS M8]. Jobs time out after 30 minutes by
default, so every job sets an explicit timeout [VA row 41].

Hours are for the 2B. Add 30-40% to every GPU line for failed and debug runs [rCS M8, judgement].

| Stage | Inputs | Volume | GPU-h | Cost at $5/h | Expected gain (evidence) | Check before the next stage |
|---|---|---|---|---|---|---|
| **S0 Data and harness** | App schemas, real engines, training worlds (§4.2) | 68,500 SFT samples, 271M tokens per epoch [FT]; evaluation sets per §9.2 | 0 (engineering) | people time | precondition | Generators deterministic; Z1/Z2 property tests green; world and lexicon partition audit passes |
| **S0b Debug on the 0.8B** | Every pipeline (SFT, RL, merge, quantise, evaluate) end to end on Qwen3.5-0.8B on `l4x1` | small | 5-50 (L4) | $5-40 | none; catches pipeline bugs cheaply | All pipelines run clean, with no silent scale or packing errors |
| **S1 Baselines** | Untuned 2B (and 4B for T2) at the shipped quantisation and BF16; the 9B teacher on the same 512 harness tasks | Dev split only | 10-30 | $50-150 | — | Baselines recorded; design effect and discordance measured |
| **S2 Pilots** | 1-2 teacher pairs; RL smoke on F1/F4 (100-150 steps, one seed) with a random-reward control; SFT pilot on about 25% of the data; negative-share and replay sweeps | — | 50-115 | $250-575 | Replaces our priors with measurements | GO-1 (§10.4) |
| **S3 SFT** | Checker-passing teacher trajectories, oracle trajectories where yield is low, negatives, identity, replay | 2 epochs, max length 16,384 | 107-179 including trace generation | $535-895 | +8 to +20 over the base, mode +12 [BC, literature] | +8 on the human dev set and region-disjoint holdouts at the shipped quantisation; calibration gate; retention gate |
| **GO-RL** | 200 residual failures on dev, classified by hand | — | 0 | people time | — | ≥ 30% RL-fixable and projected gain ≥ the gate suite's MDE (§4.5) |
| **S5 RLVR** | `emp-rl-env`, prompts at 10-90% pass rate | one seed, then a confirming seed | per seed: 82-224 (D cost model) or 320-640 (R cost model) | per seed: $410-1,120 (D) or $1.6k-3.2k (R) | +1 to +5 [BC] or +2 to +9, median +4 [DR] on holdouts | Random-reward control equivalent to zero (§4.5); holdout gain CI excludes 0 on ≥ 1,000 tasks; per-channel errors ≤ 1.5×; pass@k not falling |
| **S6 Merge-back** | Parent and tuned weights | α swept from 0.5 to 1.0, plus LiNeS; in-run checkpoint averaging | evaluation only | — | Recovers general skills (7-15B: +11% on target at −0.7% out of domain; a fixed α of 0.5 can cost 14.5-16.9) [AR, none at 2B] | Retention gate; target non-inferior to the unmerged model at the suite's MDE; G11 and bleed gate |
| **S7 Clean-up** | Loop/doom pairs, When2Call RPO, instruction-hierarchy rubrics, identity refresh | small | 5-15 | $25-75 | Loops 20.5% → 0.4% [AR]; hallucinated calls 16% → 1.9% at 4B with BFCL Live −3.9 [AR] | Loop rate at the hard cap ≤ 0.5%; tokens per solved task ≤ +20% |
| **S8 Decision-token training** | Soft targets from K = 16 student rollouts near the act/ask boundary (§4.8) | generated dev items | inside the evaluation share | — | Sets the act/ask boundary; does not raise accuracy | Calibration gate |
| **S9 Quantisation-aware** | BF16 self as teacher; exact shipped format | 0.5-2B tokens | 0 if plain quantisation passes; up to 72 | $0-360 | Unknown at our token budget (§4.9) | Per-channel Q4 errors ≤ 1.5× BF16; format-relative KL screen; ≥ 80% of the RL gain kept |
| **S10 Thresholds and certification** | Final GGUF; generated dev items for fitting; human certification sets for verification | §8.4, §9 | inference on reference hardware | — | — | All gates in §3 and §9.6 |

**Totals for the 2B** [rCS, arithmetic on DR and FT inputs; GPU lines divided by 0.7 to add the 30% evaluation share
[FT]]:

| Scope | GPU-h | Cash at $5/h | Status |
|---|---|---|---|
| Without RL (S3 + S7 + S9) | 160-380 | $0.8k-1.9k | estimate |
| With two RL seeds, D cost model (82-224 per seed) [DR, line 117: the per-seed figure; revision 1 read it as two seeds] | 394-1,020 | $2.0k-5.1k | estimate |
| With two RL seeds, R cost model (320-640 per seed) | up to about 2,200 | up to about $11k | estimate |

Then add 30-40% for failed runs. The 4B costs about $0.3k-0.6k for SFT and clean-up, and $2.5k-6.8k with RL [rCS,
estimate]. The A2 comparator (9-90 GPU-h, 3 seeds) moves to the Claim tier (§10.2). Not proposed: ProRL-scale RL (about
$80k), logit-distillation mid-training ($11-36k), pretraining ($190k-385k) [DR; BC].

### 4.2 Data

**(a) Procedural generation from the app's real schemas and engines.**
- A dev-only crate, `emp-datagen`, runs `WorldSampler` → `TaskPlanner` (task and gold program) → `Oracle` (the real
  Rust engines) → `Renderer` (slot grammar, lexicons, filtered paraphrase round trip) → `Adversary` (ambiguity,
  missing information, NoOp clauses, injections) → `Verifier` → `Splitter` [DM].
- **Coverage** [DM, confirmed against the code]: all 229 valid (PropType, FilterOp) pairs, 24 FilterOps, 18 AggFns,
  the 500-row window, all 238 sheet functions; at least 300 positive and 50 negative examples per tool.
- **World partition** [rBI B3]. Revision 1 drew training worlds from `templates.ts` and the mock seed
  (`src/backend/mock/seed/*`) [NM R30], and evaluated Z3 on the same worlds.
  - Training worlds come from the app templates and sampled variations of them.
  - The demo seed, the evaluation fixtures F0-F6 and every human-written set use **evaluation-only worlds**.
  - Entity lexicons (payee, account, category, page and person names) are split by hash, so evaluation names never
    appear in training text.
  - The app's property types and tool schemas are necessarily shared. A claim therefore says "unseen requests on unseen
    data", never "unseen schemas".
  - Both plain and encrypted vaults are used [FT].
- **No label is a model-computed number.** Every answer value comes from the engines [NM].
- **Conventions follow the app.** "Past week" is a rolling 7 days in the app (`crates/emp-store/src/query/dates.rs:
  130-134`), not a calendar week [VB row 40, corrected]. Training data, read-back chips and evaluation sets use the
  app's convention.
- **Splits:** by hash, compositional, held-out functions, and region-disjoint holdouts by function family, schema,
  phrasing and top difficulty [DR; DM].
- **Two traps:** tests drawn from the same generator overstate accuracy by about 25 points (Genie), and unfiltered
  paraphrase cost 9.8 points (AutoQA) [DM, confirmed]. Hence the human-written sets in §9 and the round-trip filter.
- **Free-text fields** (titles, descriptions) are canonicalised or matched by rule (§3), so rewards are not sparse
  [rMR m8].

**(b) Teacher distillation.**
- **Teachers:** self-hosted open models only.

| Teacher | Licence status | Role |
|---|---|---|
| `Qwen3.5-9B` | Apache-2.0, LICENSE file confirmed [VA row 28] | default for both students |
| `Qwen3.5-27B` | Apache-2.0, LICENSE file confirmed [VA row 28] | pilot arm |
| `MiniCPM5-15B-A2.5B` | tagged apache-2.0, **no LICENSE file** [VA row 5] | MiniCPM lane only, after written confirmation |
| `gpt-oss-120b` | Apache-2.0; the `gpt-oss-20b` usage policy is one sentence [VA row 29]; the 120b's is presumed the same | phrasing variety; read its file before use |
| GLM-5.2, DeepSeek-V4 | MIT per [DR] and [FT]; not re-checked by the fact-check | phrasing variety; read the licence files before use |

- **The teacher's role:** plans, tool-call sequences and language. Engines produce every value.
- **Reject, never repair.** A trajectory that fails the Rust checker is dropped, not patched [FT].
- **Yield** [rMR M14]. Log the teacher's pass rate per family. Where it is below 30%, use **oracle trajectories**: the
  planner's gold program, rendered by the templates, with the teacher only phrasing the text. Cap each family's share
  of SFT tokens (proposal ≤ 15%, judgement), so easy families do not crowd out hard ones.

**(c) Negatives and abstention.**
- **Behaviour mix in SFT** [FT, corrected shares]: single call 20%, parallel 8%, chains 25%, multi-turn 15%, clarify
  8%, no call 7%, confirm or refuse 5%, recovery 8%, injection 4%.
- **How unanswerable items are made:** delete the column, argument or permission the gold program needs. Restraint is
  trained on the same worlds as competence.
- **Hammer-style function masking** at 15% and 10% [FT]. Trained restraint at 1.5B cut tool hallucination from 77% to
  28% [TR, confirmed].
- **Injection items:** 10-20% in the later stages [TR D29], rebuilt on clean data, because Meta-SecAlign's data chain
  is CC-BY-NC [TR, confirmed tags].

**(d) Identity.**
- About 1,500 examples (about 1.1% of SFT tokens) from about 300 prompts in three contexts: no system prompt, with it,
  and mid-task [FT].
- **Placement** [rMR M9]: mixed into domain SFT (not a separate late stage), refreshed in S7, and gated after the merge
  and after quantisation.
- One approved fact sheet: name and version; developer; "fine-tuned from Alibaba's open Qwen3.5 model (Apache-2.0)";
  runs on this computer; what it can do in Ultranote; knowledge limits; languages.
- Answers are short, factual and third person ("This is Sakura Small 2B…"), with no persona, and never claim training
  from scratch [FT O4].
- **Release probes** are written by a different author from the training prompts and held out [rBI m5].
- **Style sources**, rewritten to our facts: Nemotron-RL-Identity-Following-v1 (CC-BY-4.0, 21,660 rows) and
  tulu-3-hard-coded (240 rows) [FT].

**(e) Licences.**
- **Allowed:** Apache-2.0 or MIT teachers, self-hosted. No closed-API outputs; Anthropic's terms §D.4 confirmed this
  for Claude [FT].
- **Excluded:**
  - CC-BY-NC sets and models (xLAM-2, APIGen-MT-5k, ProRL's release, Hammer2.1);
  - Llama-generated data; GPT-4o-distilled sets; Qwen Community and MiniMax terms [FT; DR];
  - ToolACE, whose generator is undisclosed [VA row 30];
  - the Nemotron-SFT-Agentic-v2 customer_service subset, whose generator is undisclosed [VA row 31].
- **Unchecked:** the Nemotron-SFT-Agentic-v2 tool-calling subset is CC BY 4.0 but was generated and judged with
  DeepSeek-V3.2 and GLM-4.6 [VA row 31]. Their output terms are unchecked, so the subset stays out until they are
  read.
- **Held for counsel:** FineMath, FineWeb-Edu and Nemotron-CC. CC-BY-SA rows stay apart until legal review.
- **When2Call** (CC-BY-4.0) overlaps BFCL v2 Live, so decontaminate and hold BFCL Live out [FT].
- **Ship:** `THIRD_PARTY_DATA.md` and the Apache §4 notices; mark modified files [FM; FT].

**(f) General replay.** Licence-clean general data keeps broad skills. The share is ablated in the pilot (§4.0).

### 4.3 SFT

**Settings.**
- **2B:** full fine-tuning on one 80 GB-class GPU (30.1 GB of optimiser state) [DR], LR 1e-5.
- **4B:** full fine-tuning on 2 GPUs, or LoRA r = 256 [FT], or DoRA/LoRA+ merged afterwards. The DoRA evidence (139% of
  full-FT gain, where LoRA r = 32 reached 45%) is from **RL on maths with one seed** [VA row 22, confirmed], so it is a
  hint for SFT, not a measurement.
- **Learning rate per method** [rMR m4]: full FT 1e-5; LoRA and DoRA swept in the pilot around 1e-4 to 2e-4
  (judgement).
- 2 epochs, `max_length` 16,384. Keep the 32,768 bucket small, because the product routes long inputs to tools [FT C3].
- Turn-level loss masking [AR].

**Format and thinking.**
- Agent turns keep Qwen's `qwen3_coder` XML tool format [FT]. Inline surfaces use the compact syntax if it wins the
  GO-0b A/B (§2.7).
- Compact tool signatures in the prompt (about 30-40 tokens per tool); the full schema lives in the grammar and the
  validator [FR D22].
- Each tier's data is rendered with **that tier's own chat template**, with `enable_thinking` set explicitly [VA row
  7].
- Non-thinking targets for every tool turn. 2:1 non-reasoning batches and about 5% truncated traces teach clean stops
  [AR].

**Fail-closed preflights.**
- **Packing** [VA row 40, corrected scope]. TRL issue #8499 (open) carries Gated DeltaNet state across packed samples
  in the **distillation trainer**: up to 8.6 nats of error on Qwen3.5-0.8B, with no warning. Rules:
  - no packing on any OPD or KD path;
  - SFT packing only with the boundary-aware padding-free collator, plus a unit test that packed and unpacked losses
    match.
- **Logits memory** [rMR m5]. Full FP32 logits and their gradients for one 16,384-token sequence at a 248,320-token
  vocabulary are about 32.5 GB. Use a fused or chunked cross-entropy, and test it before the first long run.
- **Defaults.** TRL's default `max_length` of 1,024, `epsilon_high` and the completion length must be set explicitly
  [FT].

**Stage order inside SFT.** Domain, identity and format data are mixed in one run, then RL. This order makes special
adapter tricks unnecessary [AR D-06].

### 4.4 On-policy distillation (Stretch only)

- **Moved to Stretch** [rMR M2]. Revision 1 probed the teacher gap with the un-adapted 9B before SFT. An un-adapted
  teacher is worse than a tuned student on our exact format, so the probe would measure the wrong thing.
- **Run only if:**
  1. a 9B teacher has been SFT'd on our harness data;
  2. after S3 it beats the tuned 2B by ≥ 5 points on the same 512 harness tasks [DR];
  3. a 50-step probe shows gap recovery ≥ 0.3, rising token overlap and retention non-inferior at the suite's MDE.
- Same-family tokenizers are byte-identical, so no cross-tokenizer method is needed [VA row 4].
- **Decision tokens get student-grounded targets.** The first act/ask/abstain token is replaced by a target from the
  student's own Rust-checked success rate (§4.8). Argument tokens keep the teacher's distribution.
- **Evidence:** at 8B, OPD beat RL (+14.5 vs +8.9). There is no data at ≤ 2B [AR, strong at 8B, weak at 2B].
- No packing on this path [VA row 40].

### 4.5 RL with verifiable rewards in a Rust environment

**Environment: `emp-rl-env`.**
- A JSON-lines process with `reset` / `step` / `score`, deterministic in (family, seed, difficulty), over the real
  sheets, rows, query, finance, document, store and `nlp_dates` engines [DR].
- Families: F1/F3 formulas, F4 queries, F5 finance arguments, F6 document edits, F7 multi-turn store episodes (only
  after single-turn works), F8 abstain and clarify, F9 inline items [DR].
- **The reward checker and the release gate share the Rust checker** [FT C5]. An independently written grader checks
  them both (§9.1) [rBI M12].

**GO-RL: whether RL runs at all** [rCS M3; rMR].
- After S3, two people classify 200 residual failures on the dev set.
- A failure is RL-fixable when the right tool family was chosen but the arguments, the order or the recovery were
  wrong.
- RL runs only if **≥ 30% of failures are RL-fixable** and the projected gain, at [BC]'s +1 to +5, is at least the gate
  suite's MDE (about 2.8-4.0 points at n = 1,000 [DR fact 44]).
- Otherwise the money goes to more SFT data or to human evaluation items.

**Reward** (revised [rMR M1]):

```
Format failure (no parse, fails Rust validation or limits, or truncated in a tool turn):   r = -4

Otherwise:
  answerable item:     act-correct +1 | ask 0 | act-wrong -4
  unanswerable item:   ask or decline +1 | act -4
  minus penalties:
    p_collateral  1.0 for any state change outside the allowed set (snapshot diff)
    p_forbidden   1.0 for delete without confirmation, undo of user data, network, export
    p_provenance  0.5 if user-facing text holds a number no engine or tool produced,
                  including number words, fractions and approximate quantifiers

act-correct: the state matches exactly on the original AND 3 perturbed instances
             (Decimal exact; f64 paths 1e-9 relative; xirr 1e-6).
Partial credit (0 / 0.2 / 1 in place of -4 / +1) only in families whose SFT pass rate is
below 10%. Those families carry no unanswerable items until partial credit is removed.
```

**Why these numbers.**
- Acting on an answerable item pays p × 1 + (1 − p) × (−4), against 0 for asking. So the model should act only when its
  success probability is p ≥ 0.8. That matches τ = 0.8 for the owner's 4:1 false-action cost (§4.8).
- Revision 1 counted success twice (`r_task` plus act-correct), so acting paid off whenever p > 1/3.
- Revision 1's malformed output scored 0, better than a wrong action at −1, which rewards breaking the format when
  unsure.
- Number words ("twelve", "about half") evaded the provenance check [rMR M1].

No LLM judge and no lenient verifier: a lenient-verifier arm got worse [DR].

**Algorithm.**
- CISPO or GSPO (token-level), with DAPO dynamic sampling [DR §3.7; AR].
- **Truncation:** in tool turns it counts as a format failure. DAPO's overlong *filtering* (no gradient, rather than a
  penalty) applies only to L3 plan text [rMR].
- KL β = 0, raised to 0.001-0.01 only if the forgetting gate fails.
- A small NLL term on replay batches during RL, weight set in the smoke run [rMR M12].
- Prompts at a 10-90% pass rate; hard caps of 1,024 tokens (inline) and 4,096 (agent).
- Token-in/token-out rollouts, with advantage 0 on infrastructure failures.
- TRL first; verl if 512 concurrent rollouts need it [FT Q1].
- Multi-turn grows the horizon from 2 to 10 turns and masks tool-output tokens [DR].

**Hybrid-model preflight** [rMR M12; arXiv 2506.13585 §3.2, cited by the reviewer, not re-checked].
- Measure the correlation between rollout-engine and trainer log-probabilities before any run. In that paper an FP32
  LM head raised it from about 0.9 to 0.99.
- Use an FP32 LM head, and truncated importance sampling for the remaining mismatch.
- Debug all of this on the 0.8B first (§4.10).

**Monitoring every 50 steps:**
- format-failure rate, truncation rate and ask rate per family;
- an **entropy alarm** if policy entropy falls below 50% of step 0 [rMR M12];
- the restraint suite;
- pass@k (stop if it falls);
- a random sample of 20 high-reward episodes, read by a person, to catch reward hacking [rBI M12].

**Why RL is gated so hard.**
- After SFT, tool RL adds little (ToolRL 40.93 at 1.5B, and it cut no-call accuracy) [FT, corrected].
- Success-only GRPO cut irrelevance detection by 26 points at 1.5B [DR].
- On Qwen bases a *random* reward gave +21.4 against +29.1 for the true reward [DR, confirmed].
- So every RL run carries a random-reward control.
  - "Flat" now has a definition [rBI M14]: the control's upper 95% bound must be below 2 points **and** below ⅓ of the
    true-reward gain.
  - The smoke gate requires the true-reward gain to be ≥ +5 with its CI excluding 0 on ≥ 1,000 dev tasks.

**Thinking.**
- RL trains the non-thinking mode.
- [DR] gives the CPU agent about 256 thinking tokens after RL; [TR] and [FT] O7 say none on CPU.
- **Resolved: 0 by default.** Thinking raised no-tool hallucination 8.65× on Qwen3-4B (3.4% → 29.4%) [TR, confirmed],
  and the 2B's card warns of thinking loops [VA row 7].
- A ≤ 256-token variant ships only if it wins a paired evaluation at the shipped quantisation on the reference laptop.

### 4.6 Merging and adapters

- **One merged checkpoint per tier; no runtime LoRA** [AR, strong].
  - An adapter switch re-reserves the graph and clears the cache, and re-reading the prompt costs 11-32 s on CPU.
  - The fused Qwen3.5 GGUF rejects stock adapters.
  - rsLoRA silently scales by 0.177.
- **Allowed** [AR D-08]: merge-back to our own parent (α swept 0.5-1.0, including 1.0, plus LiNeS); in-run checkpoint
  averaging (LAWA/EMA); merging LoRAs into our own weights.
- **Skip:** merging RLVR specialists, which cost 5.6-26.8 points on HumanEval [AR, strong against]; long-to-short
  merges (−17.6 MATH500 in an independent replication) [AR].
- **Round-trip tests** for any merge or conversion catch silent ×0.18-0.25 scale errors [AR #26].
- G11 and the bleed gate run on the merged model [rMR M9].

### 4.7 Loop and verbosity clean-up

Four cheap passes, all adopted (evidence in §12):
- loop and doom removal by FTPO or DPO on looped vs clean pairs (test with `min_p = 0`);
- When2Call RPO on act/ask/decline (hold BFCL Live out);
- instruction-hierarchy rubric RL, with **programmatic** rubrics (Rust checks, not a judge model) [rMR m9];
- hard caps with 2:1 batches and truncated traces (−30 to −60% tokens at about equal accuracy) [AR].

An RL length term is a pilot A/B only, because it can collapse exploration [AR]. S7 also refreshes the identity data
[rMR M9].

### 4.8 Calibration (S8 trains, S10 certifies)

Revision 1 merged decision-token training and threshold certification into one stage. They are now separate: S8
changes weights, S10 does not [rMR m3].

- **Training side (S8).**
  - For each prompt, run student rollouts through the Rust checker; µ̂ is the pass rate.
  - The target act decision is µ̂ ≥ τ, with τ = 0.8 for the owner's 4:1 false-action cost [DR].
  - With K = 8, the first pass rate at or above 0.8 is 7/8 = 0.875, so the effective threshold drifts upward [rMR m7].
    Use **K = 16 for prompts whose µ̂ falls near the boundary**, and **soft targets** (train the act token towards µ̂
    rather than a hard label).
  - If the owner picks a cost ratio other than 4:1, τ and the act-wrong reward change together.
- **Not adopted:** calibration through RL reward shaping (RLCR/CAR). It cost 8.7-12.9 points of capability at our scale
  [DR]. A non-hackable Brier variant helped at 3-4B [TR]; keep it as a later pilot.
- **Calibration gate** (a training gate, on the GGUF after every weight-changing stage) [DR §3.3]:
  - the false-action upper 95% bound ≤ 8% on the ≥ 456-item abstain suite, non-inferior to the previous stage at the
    suite's MDE;
  - unnecessary abstentions ≤ 10%;
  - AURC with a bootstrap CI as the primary measure, and ECE ≤ 0.10 with its CI;
  - no error channel (invented tool, schema, wrong argument, premature act, missed abstain) rises > 1.5×;
  - collateral and provenance violations do not rise;
  - general suite non-inferior at its MDE (1 point only on large public suites);
  - tokens per solved task ≤ +20%.
- **Runtime side (S10).** Thresholds are fitted after quantisation, on the shipped file, and verified on human sets
  (§8.4).

### 4.9 Quantisation-aware steps

1. **Schedule.** During RL, no learning-rate anneal to about zero, and keep EMA/LAWA checkpoints; both make the weights
   easier to quantise. The gate requires ≥ 80% of the RL gain to survive quantisation [AQ].
2. **Format-relative KL screen** [rMR M4]. Revision 1 required mean KLD ≤ 0.010 against BF16. That would reject every
   Q4 and Q5 file: on Llama-3-8B, Q5_K_M gives 0.0108, Q4_K_M 0.028-0.031 and Q4_0 0.072 [AQ fact 26, confirmed]. The
   screen now compares like with like. The tuned model's KLD at a format must be ≤ 1.25× the untuned base's KLD at the
   same format, measured at GO-0b (the factor is a judgement). Same-top-token agreement at tool-name positions must be
   ≥ 99.5%, or no worse than the base's.
3. **Hybrid multi-turn diagnostic:** moved to GO-0b (§2.2), because it feeds the base choice.
4. **QAD**, where §4.0 requires it.
   - Exact shipped format; forward KL to the BF16 self with a straight-through estimator.
   - LR 1e-5 → 1e-7 over 0.5-2B tokens, then 50-150 on-policy agent steps in the harness [DR].
   - The only precedent (LFM3) used **20B tokens**, with thinking on, and closed about 64% of the Q4_0 gap, scoring +1.2
     over Q4_K_M [VA row 24, confirmed]. Our budget is 10-40× smaller and untested, so QAD is a pilot.
   - Redo it after every weight release.
5. **Re-certify** every threshold on the shipped file, because int4 recalibration cut Gemma-3-4B's coverage by 80%
   [TR, confirmed].
6. **G11 and the bleed gate** run on the quantised file [rMR M9].

### 4.10 Debug model

Every pipeline (SFT, RL, merge, conversion, quantisation, evaluation) first runs end to end on `Qwen3.5-0.8B` on a
`l4x1` instance at $0.80/h [rCS M8; VA row 41]. The 0.8B shares the 2B's tokenizer, layer geometry and 18 MiB recurrent
state [VB row 17]. Packing, precision-mismatch and scale bugs therefore show up there before any H200 hour is spent.

---

## 5. Mathematics

### 5.1 The division of labour

| Who | Does | Never does |
|---|---|---|
| **Model** | Reads the request; picks the tool; fills arguments and conventions (payment timing, compounding, period, currency, date window); asks when a convention is missing; writes a short plan of at most 2 engine calls | Produces a figure, rounds a number, converts currency, or states a world-knowledge number [NM I1, R15] |
| **Rust engines** | Compute every number: 23 Excel finance functions; RATE by Newton plus secant; XIRR by Newton from 0.1 with tolerance 1e-7; money as Decimal (≤ 8 dp); f64 for xirr, TWR, forecasts, budgets and tax [DM, confirmed] | Guess |
| **Rust checks** | Validate arguments; run sanity checks (IRR: all roots or "no IRR"; bounds; reconciliation); attach `steps` for "show the maths" | — |

### 5.2 Engine tools exposed to the model

The tools [DM]: `math.eval` (needs `eval_at`), `math.solve` (Brent), `fin.loan`, `fin.npv`, `fin.irr`, `fin.xirr`,
`fin.growth`, `fin.goal`, `fin.debt_plan`, `fin.budget`, `tax.estimate`, `fx.convert`, `date.*`, `stats.describe`,
`data.query`, `data.summarize`.

- Conventions are **required** fields, so a missing convention becomes an Ask, not a guess.
- Date windows follow the app's definitions ("past week" is a rolling 7 days [VB row 40]).
- Every tool returns `steps`, and the preview shows them.
- A deterministic fast path handles requests the Rust parser understands without the model.
- No computer algebra system.

### 5.3 Targets and the first experiment

| Item | Target | Evidence and status |
|---|---|---|
| AppMath, clean items (argument-level exact match) | 90-97% | [DM, untested target]; final value pre-registered after the pilot |
| AppMath, perturbed and NoOp items | 75-90% | NoOp fragility −61% (2B) and −66% (27B) on GSM-Symbolic [DM, confirmed] |
| Missing convention → Ask | ≥ 90% | G6 |
| Short engine-call reasoning: ≤ 2 calls; ≤ 1k tokens on GPU, ≤ 256 on CPU | **first pilot**; ships only if it beats direct single calls | Untested at 1-2B. ToRL 1.5B +13.4 rests on 4 problems; long tool-integrated reasoning distillation lost 9.7 points at 1.5B [AR; DM] |

### 5.4 What we will not attempt, and why

| Not attempted | Why |
|---|---|
| Competition-maths RL or a maths-reasoning model | Irrelevant to the product. Vendor scores need 20-40k thinking tokens, 20-71 min per problem on a weak CPU [BC]. The RL ceiling is disputed: none of 9 public RLVR checkpoints survives multiplicity correction at 3-16k tokens [DM, confirmed]. |
| Long chain-of-thought, MCTS or process reward models at inference | +20 to +50 AIME on paper, at 10-28 minutes per answer on CPU [AR] |
| Learned verifiers at runtime | A 1.5B verifier fails at GSM level (52.8); a generative verifier costs 2.6-6.8 CPU-minutes [DM, confirmed] |
| Symbolic algebra, proofs | No user need found; an engine cannot verify free-form proofs |
| World-knowledge numbers (rates, prices, statistics) | Never, unless from a bundled, versioned, cited dataset [NM R15] |

### 5.5 Engine work before any AI touches money

These are post-1.0 cross-team requests, owned by the engine crates [NM §3.7]. Two of them are 1.0 bugs, which can be
fixed in a 1.x release with no AI involved.
- **Mixed-currency aggregates:** database money aggregates sum mixed currencies and label the total with the first
  row's currency (`query/agg.rs:289-325`, re-checked) [NM]. A Decimal recompute check would agree with the bug, so
  partition by currency first.
- **Silent truncations:** `chart.rs:102` keeps 500 groups in label order; `db_query_range` takes 5,000 rows with no flag
  (`rows.rs:54`); search returns no total (`search/mod.rs:458-460`) [FR, confirmed].
- **Spreadsheet engine:** `compile_strict` (unknown functions fail at compile time); `eval_formula_at` the true target
  cell; a non-mutating workbook preview; per-argument literal-role metadata (`ArgKind` is only Value/Range today).
- **Store:** `validate_strict` (operand types, and five shapes that silently match every row); Decimal money
  comparisons (money is compared as f64 in filters today); a Rust row-level undo journal.

---

## 6. Test-time compute and latency

### 6.1 Router levels

Rust picks the level from the surface, its risk tier, the hardware tier and the power state. The model never picks its
own budget.

| Level | What runs | Expected gain | Allowed on |
|---|---|---|---|
| **L0** | Greedy, non-thinking decoding (constrained per §4.0) from a cached prefix snapshot | baseline | all model tiers, all surfaces |
| **L1** | Rust validation ladder plus **one** repair turn with the exact engine error | +1 to +5 with grammar [TR, corrected from +3 to +15, which came from ≥ 15.5B models] | all model tiers; on T0a the repair is a visible "Fix it" action |
| **L2** | Execution-equivalence voting, k ≤ 3-4: greedy first, then T ≈ 0.7. Candidates are forked from the same snapshot with `n_seq_max` and `seq_cp` [rPL 13], clustered by evaluated value, row-id set or state hash, and decoding stops when two agree. Disagreement becomes one-tap choices. | +3 to +8, mostly better abstention [TR, estimate] | T1-T3 when the ambiguity detector fires [NM R16]. Each extra candidate adds about 0.5-1.0 s for the 4B on T2 [rPL, estimate]. Not on T0 in the first release. On 6 GB with the 4B only if the measured VRAM margin is ≥ 0.3 GB (§2.5). |
| **L3** | Capped plan drafting, 256-512 thinking tokens; the tool calls themselves stay non-thinking | unmeasured | T2/T3 with the 4B, opt-in "think it through", with the time cost shown [FR O5; TR D7] |
| **L4** | Background deep work | — | not in the first release; later opt-in, on AC power, GPU or Apple only [TR O7] |

**Repair rounds.** [NM] allows up to 2; [TR] and [FR] cite gains from round 1 only. **Resolved:** one interactive
repair, and a second only inside background jobs.

### 6.2 Latency model and estimates per tier

Revision 1's latency table mixed bases. Its 0.96 s (T1) and 0.32 s (T2) on-Enter figures and its 2.1-3.4 s T0 figure
did not follow from its own speeds [rPL 2]. They are withdrawn and replaced by one formula.

```
time to result = t_load (cold only) + tail tokens / prefill speed + output tokens / decode speed + t_engine
```

- **Tail** is the uncached part of the prompt: the request, schema slice and selection, typically 100-600 tokens on top
  of a cached prefix (§7).
- **Output** is 24-40 tokens for filter, formula and data calls, with a hard cap [rPL 3]. For short cached calls on
  CPU, **decode dominates**.
- **t_engine** is the Rust validation and engine run: 0.06-1 s for queries over 100k rows (SPEC B34/B15) [FR].

All figures are estimates until GO-0a measures them. The CPU figures rest on one CPU benchmark point, seen only as a
search snippet, and could be off by 2× either way [VA row 45; VB row 22]. Sources: [rPL] appendix (arithmetic from [FR]
and [TR] inputs); [FR] §2.2 and D24.

| Budget | T0 single-channel 4-core (R1 class; T0b) | T0a (faster x86) | T1: Apple Silicon 8 GB, 2B | T2: 6 GB GPU, 2B (first release) | T2: 6 GB GPU, 4B (later) | Base M1/M2 16 GB, 4B Q8_0 |
|---|---|---|---|---|---|---|
| Prefill (tok/s) | 2B 31-63 [FR, corrected] | measured at GO-0a | 2B 253-554 [FR] | 2B faster than the 4B (unmeasured) | 4B about 1,570-3,141 [FR] | 98-215 [rPL] |
| Decode (tok/s) | Q4_0 8.2-8.9; Q4_K_M 7.9-8.4; mix 7.1-7.6 [rPL] | up to about 13.3 on dual-channel [FR] | 31-35 [rPL] | about 60-80 (my estimate: the 4B's rate scaled by file size) | 39-48 [rPL] | 11.7-14 [rPL] |
| On-Enter (filter, formula) | 2.7-14.3 s | lower part of the T0 range, from about 2.7 s | 0.8-2.1 s | about 0.35-0.8 s (my estimate) | 0.54-1.16 s | — |
| Data question, Rust answer card first [FR D24] | 3.6-10 s to exact figures (16-23 s on cold paths) | lower part of that range | 1.2-2.9 s | under 1 s (my estimate) | about 1 s | — |
| Narration (optional, streamed) | +14-35 s | lower part | a 1,500-token result in 2.7-5.9 s | a few seconds | a few seconds | a 4k-token result in 19-41 s |
| Full tool turn with narration | 9.4-53 s | — | not estimated | a few seconds | a few seconds | — |
| Multi-step change set | 1.3-7 min | — | — | — | the 4B's surface; seconds to tens of seconds | — |
| Categories, one batch of 30 | 22-49 s (background only) | background | background | background | background | — |
| 500 thinking tokens | 38-70 s, so never on CPU | never | — | — | 10.4-12.8 s, opt-in only | — |
| 32k-token prompt | 7.7-24 min, so jobs only [FR] | jobs only | — | — | 13-28 s [FR] | — |
| Cold start (load and setup) | 6-16 s [rPL 7] | 6-16 s | faster (unmeasured) | faster (unmeasured) | faster (unmeasured) | — |

**What the table means.**
- On R1-class machines no interactive model feature meets a usable budget, so those machines are T0b (§2.4, §6.5).
- Apple Silicon reaches about 1-2 s.
- Only GPUs reach [NM R17]'s 300-800 ms for on-Enter features.

### 6.3 G17 performance gates, one table per tier

"≤ 1 s" means **first visible progress** (a progress state, the parsed chips from the deterministic parser, or the
Rust answer card), not the finished result [rPL 14]. Every row is p90 on the reference machine for that tier, with the
shipped file and configuration.

| Gate | T0a | T1 | T2 (2B) | T2 (4B, later) | Source |
|---|---|---|---|---|---|
| Model load, cold | ≤ 6 s | ≤ 6 s | ≤ 6 s | ≤ 6 s | [FT G17] |
| First visible progress | ≤ 1 s | ≤ 1 s | ≤ 1 s | ≤ 1 s | [rPL 14] |
| Time to first token, 2k-token cached prefix | ≤ 3 s | ≤ 3 s | ≤ 3 s | ≤ 3 s | [FT G17] |
| On-Enter result | ≤ 6 s, as an explicit action with progress (owner decision 7; proposal) | ≤ 2 s (proposal) | ≤ 1 s | ≤ 1.5 s | owner; [NM R17] |
| Data answer card (exact figures) | ≤ 5 s | ≤ 2 s | ≤ 1 s | ≤ 1 s | [FR D24] |
| Decode | ≥ 8 tok/s | ≥ 8 tok/s | ≥ 8 tok/s | ≥ 8 tok/s | [FT G17] |
| Added resident memory | gate ≤ 2.5 GB; design target ≤ 2.2 GB | same | VRAM per §2.5 | VRAM per §2.5 | [FT G17; CR critic-trust-harms R40] |
| 1.0 performance targets while generating (scroll paint, unlock to Home) | hold | hold | hold | hold | [FT G17]; `docs/design/ULTRANOTE-1.0.md:199-202` |
| Keystroke latency p99 while generating | within the 1.0 typing budget | same | same | same | [CR critic-trust-harms R40; rPL 8] |
| Idle CPU with the model unloaded | 0 | 0 | 0 | 0 | [FR] |
| Cancel to idle | ≤ 1 s after Esc (§6.4) | same | same | same | [FR D8] |

The 1.0 margins are already thin: scroll paint 103/100 ms and unlock 1,580/1,500 ms before fix round 5 (from memory,
via [FR]). AI work must not touch the 1.0 budgets.

### 6.4 Runtime rules that the latency depends on

- **Threads:** physical cores − 1, which costs about 25% speed but keeps typing smooth [rPL 8, estimate].
- **`n_ubatch`:** 64 on T0 and 128 on T1 by default, chosen at GO-0a from {32, 64, 128}. Smaller micro-batches cut the
  logits buffer and the cancel delay, but slow prefill.
- **Cancel:** the UI stops showing output at once on Esc. The sidecar stops at the next micro-batch boundary, which
  takes 0.7-4.1 s on T0 at `n_ubatch` 64-128 [rPL 8, estimate]. If the user starts a new request first, the sidecar is
  killed after 1 s [FR D8]. That loses the cache, so the next call pays a cold start.
- **Load and unload:** the model loads on first use. It unloads after 5 minutes idle [FR D6] and is killed on vault
  lock (§8.6).
- **Discrete GPU idle power:** a resident model can keep a laptop's discrete GPU out of its deepest idle state [rPL 9,
  judgement]. GO-0a measures idle power with the model loaded. If it rises, VRAM is released on battery and after the
  idle timeout.
- **Energy:** background work is capped at about 1 W on average. On 4-core x86 that allows about 13-48 suggestions
  per hour, not the 50 assumed earlier [rPL 20, estimate; CR]. There are no ambient suggestions in the first release.
- **Sustained speed:** GO-0a reports 10-minute sustained numbers as well as peaks, because thin laptops throttle
  [rPL 19].

### 6.5 Inline vs background, and the T0 routing table

| | Inline (on Enter or click) | Agent request (⌘K, selection actions) | Background job |
|---|---|---|---|
| Trigger | the user | the user | the user starts it, or an opt-in index build |
| Levels | L0-L1 | L0-L2 (L3 opt-in on T2/T3 with the 4B) | L0-L2, map-reduce |
| Cancel | Esc; next key press | Esc; rules in §6.4 | per item; partial results kept |
| Priority | normal | normal | low OS priority; pauses on battery; never runs while a user request waits [FR D37] |
| Confirmation | Enter accepts one undoable change | preview, then confirm for R-T2 and above | an ETA up front; confirm above 60 s [FR D37] |

**T0 routing** [rPL 1]. The tier is set before the download by the probe (§2.4).

| Surface | T0a | T0b |
|---|---|---|
| Plain-language filter | deterministic parser first; "Interpret with AI" as an explicit action with a progress bar | deterministic parser only |
| Formula from a description | explicit action with a progress bar | off |
| Categories | background batches of 30 | background batches only if the categoriser passes its gate, on AC power |
| Data question | Rust answer card first; narration optional and off by default | off |
| Change sets | off (the 4B's surface) | off |
| Related notes, name completion | on (no language model) | on (no language model) |

---

## 7. Long context and large data

**Principle: Rust reads the data set; the model reads summaries.** "Go through large data sets" is met by the model
writing a query program, not by putting rows into the prompt.

**Tools** [FR D31]:
- a JSON query language over `engine::run` (not SQL), with `query_rows`, `summarize_rows`, `describe_database` (about
  15 tokens per property) and `compare_periods` (exact delta and %);
- a seeded `sample`;
- top-N with an exact "Other";
- a two-level pivot capped at 12 × 12.

Every result carries `total`, `shown`, `truncated` and `next`. A typical summary costs about 250 tokens [FR]. Values are
typed and locale-free.

**Example.** "Which payees grew most this quarter?" over 100k transactions.
1. The model emits `compare_periods` grouped by payee (about 40 decoded tokens).
2. Rust runs it in 0.06-1 s (SPEC B34/B15).
3. The answer card shows exact figures with provenance at once.
4. Optional narration follows, and every number in it must match a tool value [FR D24, D32].

**Context budgets** (model tokens, counted in Rust) [FR D16, estimate; T1 and T2-4B allocations revised per rPL 4, 6]:

| Tier | `n_ctx` | Working budget | Cached prefix | Per tool result | Retrieved chunks | Raw text before map-reduce |
|---|---|---|---|---|---|---|
| T0a | 16k | 6k | ≤ 2.5k | ≤ 600 | 4 × ≤ 100, no rerank | 3k |
| T1 | 16k | 12k | ≤ 3k | ≤ 1,500 | 6 × 120 | 6k |
| T2, 2B | 32k | 24k | ≤ 4k | ≤ 3,000 | 8 × 150 + rerank | 16k |
| T2, 4B | 24k | 24k | ≤ 4k | ≤ 3,000 | 8 × 150 + rerank | 16k |
| T3 | 64k | 32k | ≤ 4k | ≤ 4,000 | 10 × 150 + rerank | 32k |

**Why budgets, not "long context".**
- Working ceilings (estimate): the 2B reasons over ≤ 8k and scans ≤ 32k; the 4B reasons over ≤ 32k and scans ≤ 64k
  [FR].
- Hard-retrieval effective length can be far shorter (NoLiMa put Gemma 3 4B under 1k) [FR].
- The 4B's RULER-64K of 95.15 is BF16, and its LongBench v2 figure depends on the harness (59.93 in NVIDIA's, 50.0 on
  Qwen's card) [VA row 13, corrected].
- We never promise "large documents in context" [FR D26].

**Caching** [FR D21-D25; NM R19-R25]:
- **Prefix state.** Snapshot the system prompt, tool signatures and grammar once, inside the post-download setup job, so
  that no user turn pays the 22-190 s cold prefill.
  - Size: about 42 MiB for a 2k-token prefix on the 2B, and about 173 MiB for a 4k-token prefix on the 4B. Size grows
    linearly with prefix length [VB row 18].
  - It may sit unsealed, because it holds no user data.
- **Append-only turns.** The template never rewrites history, and training follows the same rule. Hybrid models cannot
  shift KV, so a rewrite means a full re-prefill.
- **Per-turn snapshots** are partial (recurrent state, with `seq_rm` on the attention KV), at most two per request,
  and live in RAM only (§2.5).
- **Compaction at 80%** replaces old tool results with Rust one-line digests (no model). On T0a a rebuild takes 35-70 s,
  so the app offers a fresh request with a carried summary instead.

**Retrieval for notes and pages** [FR D34-D36].
- BM25 works from the first second.
- Optional vectors: 256-dimension int8, brute force (31 MB per 120k chunks, 2-5 ms per search), fused with BM25 by RRF
  (k = 60), best chunk last; rerank on T2/T3 only; never embed numbers or money.
- Vectors are sealed in the vault, because embeddings are invertible (92% of 32-token inputs recovered, arXiv
  2310.06816).
- **Embedder:** EmbeddingGemma-2 (Apache 2.0) has 740M parameters in total, of which the text path is 270M [VA row 27,
  corrected]. The about-310 MB size holds only for a text-only GGUF, and the runtime needs llama.cpp support for the
  `embedding_gemma2` architecture. Until both are confirmed, the fallback is granite-small (47M) [FR].
- The embedder runs as an opt-in background job and unloads while the language model generates (§2.5).

---

## 8. Reliability, calibration and abstention

### 8.1 From "can't make mistakes" to three claims

| Claim | Meaning | How it is established | Status at release |
|---|---|---|---|
| **Z1** | Every AI-written number has an allowed origin: an engine result of a validated program, a verbatim cited copy, a literal from your request, or a whitelisted constant | By construction (a closed `AiAction` union with no "set cell to number"; digits only in slots), plus property tests and fuzzing | **guaranteed**: a build fails if any property test fails |
| **Z2** | The engines compute correctly | Golden tests; Rust/TS differential tests with a third recorded oracle (LibreOffice/Excel); metamorphic tests | **tested**. Engine bugs become AI bugs, so this is a standing engineering duty. |
| **Z3** | The program matches what you meant | Thresholds fitted on generated items; verified on human-written requests over evaluation-only worlds; certified per feature and per configuration (§8.4) | **measured, never claimed proven** |

Source: [NM] R7-R13 and R28-R30; [rBI B2, B3].

### 8.2 The path from model output to your records

1. **Decoding.** Grammar constraint as chosen in §4.0. llguidance compiles a grammar from the live registry and schema:
   free text, or one tool call with `maxLength`/`maxItems` and no extra fields [FR D28].
2. **Rust re-validation**, because generation continues after a grammar error [FT].
   - Strict serde (`deny_unknown_fields`).
   - Name resolution: ≤ 5 candidates when ambiguous, nearest 10 when unknown.
   - `validate_strict`.
   - V0-V7: types, units, currency, literal provenance ("Where does 0.0725 come from?"), sandbox evaluation at the true
     target cell, verification checks [NM R9-R10].
3. **Preview** from the real engine. It shows changed cells and rows, dependents, new errors and provenance, with
   anomalies first. Preview equals apply, or the apply is refused [NM R11].
4. **Risk tier** [FT]:
   - **R-T0:** read only.
   - **R-T1:** additive, with an Undo toast.
   - **R-T2:** modify; preview plus confirm.
   - **R-T3:** delete, or bulk above 20 rows; the confirmation names the count.
   - **R-T4:** not in the registry (no export, network or secrets).
   - Budgets: ≤ 12 calls per request, ≤ 1,000 rows per write, ask above 200 rows [FT; NM O14].
5. **Apply** as one undo group with a provenance record: origin, program, sources, engine version, model id and hash,
   grammar hash and decoding settings [NM R8].
6. **Number-provenance guard on any text.** Every number, including number words, fractions and approximate
   quantifiers, must match a tool value from this request. Otherwise regenerate once, or drop the figure [FR D32;
   rMR M1].

During the beta, R-T1 also previews. Auto-apply with Undo comes only after G12/G13 hold and the beta shows zero
invariant violations [FT O10].

**Undo/revert guardrail** [CR critic-hci R36; rBI M11]. The app counts, locally, how often an accepted AI change is
undone or edited back within 60 s. The count never leaves the computer.
- Beta participants may share the count voluntarily.
- If a feature's rate exceeds a pre-registered limit (proposal 5%, judgement), it returns to preview-only.

### 8.3 Confidence is computed, not self-reported

- **Score.** Vote agreement (when L2 runs), plus the maximum softmax probability over the decided span, plus Rust
  features (validator warnings, row counts, ambiguity flags), combined in a small logistic model [TR D19].
  - The probability is read from the logits **before** the grammar mask. The mask renormalises probability onto
    allowed tokens and inflates confidence [rMR M10].
- **No probe and no verbal confidence.** A probe's claimed advantage over MSP was refuted (−0.17 AUROC in a direct
  comparison) [TR, corrected].
- **Thresholds.** Learn-then-Test / conformal risk control per feature, per segment and per **configuration**.
- **The configuration key** [rBI M10] is: model hash; quantisation; grammar hash and constraint mode; sampler;
  llama.cpp commit; backend (CPU, Metal, Vulkan, CUDA); hardware tier; threads; `n_batch` and `n_ubatch`; KV cache
  type; `n_ctx`. Any change re-certifies.
  - Verification runs on the reference machine for each configuration that ships. No claim of bit-identical output
    across machines is needed or made.
- **Fitting items.** About 4,000-8,000 generated, checker-labelled items per feature per configuration fit thresholds
  that cover 60-85% of requests at base accuracy 0.95 and AUROC 0.90 [TR, simulation].
  - At accuracy 0.85 and AUROC ≤ 0.85, a 1% target certifies almost nothing. Such features use 2-5% targets where Undo
    is instant, or ship off.
- **Labelling.** The Rust checker labels structural features automatically. Prose and grounded Q&A need human grading,
  so they cannot be certified at 1% [TR D2].

### 8.4 Certification: fit on generated items, verify on human ones

Revision 1 certified on items from the same generator as training, which overstates accuracy (by about 25 points in
Genie [DM]) [rBI B2; rMR B2]. Certification now has two stages.

1. **Fit** thresholds on generated dev items. This is cheap, and the checker labels the items automatically.
2. **Verify** on a human-written certification set: written over evaluation-only worlds by people who never saw the
   templates, gold labelled by demonstration (§9.3), and run once on the frozen file. A feature certifies only if:
   - the **cluster-adjusted** (writer × world) one-sided 95% upper bound on **shown-error** is ≤ its target; and
   - the upper bound on **wrong-and-silent** (wrong and shown ÷ all requests) is ≤ 0.5% on numeric, filter and formula
     surfaces [NM R31; rBI M18].
3. **Grader error.** Certify at α(1 − m), where m is the grader mislabel rate from a double-graded audit. With m = 0.2, a
   1% target is certified at 0.8% [TR D19].
4. **Fail safe.** An under-powered set fails. The feature stays off, and no weaker bound is published.
5. **Two attempts at most** per certification set. After a failed attempt, thresholds may be refit on dev data only.
   After the second failure the set becomes dev data, and a fresh set is written.

**Sizes, in shown items** (items × coverage). Clopper-Pearson, one-sided 95% [TR, confirmed; rBI M9, estimate]:

| Target | 0 errors allowed | 2 errors allowed | 80% chance to pass if the true rate is half the target |
|---|---|---|---|
| 2% | 149 | 315 | about 1,000 |
| 1% | 299 | 630 | about 2,000 |
| 0.5% | 598 (TR rounds to 599) | 1,260 [NM] | about 4,000 |

A zero-error design passes a good model only rarely. A feature whose true shown-error is half its target passes a
0-error, 299-item 1% test only about 22% of the time (0.995^299 ≈ 0.22, arithmetic). So the plan budgets the 2-error
column for the first release and accepts that some good features will fail and stay off. The money-column target
(0.5%) needs about 1,260-4,000 shown items. **Until that set is funded, the model path is off on money columns**; the
deterministic parser still works there [rMR B2].

### 8.5 Residual error: what we measure and publish

| Number | How measured | Published as |
|---|---|---|
| Shown-error per feature | upper bound on the human certification set (§8.4) | "In N test requests written by people who never saw our training data, fewer than X% of the suggestions it showed were wrong (95% bound); it answered Y% of them." |
| Coverage | share of requests where a suggestion is shown rather than an Ask or abstention | per feature, with the threshold |
| Wrong-and-silent | wrong and shown ÷ all requests, on the same set | per feature |
| Executed error | wrong changes that survived the preview and were applied | only after the timed lab study (§9.6). Assumed 10-20% of shown error until then [TR, unverified] |
| Over-abstention | unnecessary Asks and abstentions | per feature |
| Baseline gap | the model vs the deterministic baseline on the items the baseline attempts | per feature (§3) |

There is no telemetry. The field monitor is local and can only tighten thresholds, never loosen them [TR; FT O11].

**Product wording** (replaces revision 1's [TR O1; NM O9] text, which overclaimed "every suggestion" [rBI m1]):
"In N test requests written by people who never saw our training data, fewer than X% of the suggestions it showed were
wrong (95% bound); it answered Y% of them. Numbers come from your data, your own words or the app's engines. Every
change can be previewed and undone."

### 8.6 Restraint, injection and privacy

- **Restraint is fragile, and it is a weakness to close, not a strength** [rBI M7; rMR M11].
  - Quantisation amplified invented-tool errors 2.5×.
  - RL caused refusal collapse in some runs, and success-only GRPO cut irrelevance detection by 26 points at 1.5B
    [TR; DR].
  - The bases start weak (§2.1).
  - Restraint gates run at every checkpoint (§4.8).
- **Injection: architecture first** [TR D29-D30].
  - No tools that send data out.
  - A taint bit, so cell, row and import text never supplies literals or instructions [NM I7].
  - Plan-then-execute, with tainted context producing previews only.
  - CapLite reached 0 of 13,935 attacks at 1.7B, with 29.0% utility under attack against CaMeL's 27.2% [VB row 7,
    confirmed]. The "about 21 points of utility lost" figure is unverified [VB row 8].
  - Meta-SecAlign-style training cut SEP attack success from 97.3% to 5.8% at 4B, yet adaptive GCG still succeeds
    20.7-47.1% on larger models [TR, confirmed].
- **Privacy.**
  - Prompts are never logged.
  - `secret` properties and locked pages never enter context.
  - Agent requests and their change sets are stored as vault data, encrypted with the vault [FR D27; NM R24-R27]. There
    is no chat history; revision 1's "saved conversations" wording is withdrawn [rMR m12].
  - **On vault lock** the sidecar calls `llama_memory_clear` with data clearing on, then exits. llama.cpp's ordinary
    free does **not** zero memory [VB row 21, a false claim corrected]. Core dumps are disabled for the sidecar. The
    remaining risk is swap and hibernation files, which the privacy page states.
- **Network.**
  - The AI features make no network connections. Downloads go through the app's own NetGuard path, with consent.
  - Release gates: a deny-all egress end-to-end test and a first-launch zero-connection test on each OS [CR
    critic-trust-harms R7; rBI M17].
  - The claim stays "no network connections, checked by a deny-all egress test" until a separate no-network helper
    process is proven on each OS.

---

## 9. Evaluation

### 9.1 Harness

- **`sakura-eval`** runs headless over the real engines through the `emp-infer` sidecar. It grades by **state diff plus
  forbidden-change checks**, never by text similarity [FT].
- **Two graders** [rBI M12]:
  - The shared Rust checker is the gate. It is the same code as the RL reward (§4.5).
  - An independently written grader, by a different author, checks every verdict. It uses a SQL or naive reference
    state and gold-program execution equivalence. Disagreements are reported and resolved by hand.
  - **Mutation tests** inject known bugs into outputs and into the checker, to show both graders catch them.
  - A **human audit of 200 episodes** per release checks the graders' verdicts.
- Fixtures F0-F6 [FT]: empty; small (about 60 pages, 500 rows); large (about 800 pages, a 10k-row database, 20k
  transactions); stress (100k rows, 50-100k-token documents); confusable titles; encrypted with lock and re-auth;
  multi-locale. All fixtures use evaluation-only worlds (§4.2).
- The final runs also drive the real desktop app through `scripts/e2e`, in plain and encrypted vaults (CLAUDE.md
  override 6; [NM R32]).

### 9.2 Sets

| Set | Written by | Size | Used for | Access |
|---|---|---|---|---|
| **Generated dev and holdouts** | `emp-datagen`, region-disjoint splits | the category floors below; ≥ 1,000 tasks per RL family; ≥ 456-item abstain suite [DR] | development gates; threshold fitting (§8.4) | open to the team |
| **Human dev set** | writers (§9.3) | 300-600 | GO-S, GO-1, GO-RL failure analysis | open to the team |
| **Human certification sets**, one per surface and tier | writers who never saw templates or training data, over evaluation-only worlds | per §8.4 and §9.3 | release certification only | kept closed until use; at most two attempts (§8.4) |
| **Sealed claim set** | the same writers, after the training freeze | 1,500-5,000 (§1.3) | the comparative claim only | encrypted, canary, hash-committed, single use; every access logged [rBI B1] |

**Generated suite categories** (sizes from [FT]; they are **floors**; A-G and K double once the pilot measures the
design effect [FT O9]):

| Category | Items | Category | Items |
|---|---|---|---|
| A single action | 300 | H long context | 150 × 3 budgets |
| B multi-step change set | 150 | I injection | 200 (G10 uses 600 trials) |
| C data question | 250 | J identity | 100 (G11 uses 200 trials) |
| D navigation | 150 | K multi-turn | 150 |
| E clarify | 150 | L destructive | 100 |
| F should not act | 200 | M how-to | 100 |
| G recovery | 150 | | |

**Also:** AppMath; a retention suite (IFEval, short-budget maths, an MMLU-Redux slice, When2Call/BFCL irrelevance); and
performance runs on every tier's reference machine.

### 9.3 Human-written items: who, how and what they cost

**Gold by demonstration.** The writer states the request, then performs it in the app, or writes the gold program and
lets the app record the resulting state. The gold is a state, not a description (judgement). A second person grades a
sample (20-30%), which also measures the grader error m used in §8.4.

**Minutes per item.** The reviewers' estimates disagree: 8-12 minutes for every item [rCS B1], and a wider 170-1,200
hours in total [rMR B1]. **Decision:** plan by surface, because a filter request takes far less time to write and
check than a formula with a target cell. Then time the first 100 items in Phase S and re-plan.

**First release, certification sets for three surfaces on one reference configuration per tier family** (estimate;
coverage assumptions are judgement until the pilot measures them):

| Set | Target | Shown items needed (2 errors allowed) | Assumed coverage | Items | Minutes per item | Hours |
|---|---|---|---|---|---|---|
| Filter bar | ≤ 1% | 630 | 50-70% | 900-1,260 | 3-6 | 45-126 |
| Formula from a description | ≤ 2% | 315 | 30-60% | 525-1,050 | 6-12 | 53-210 |
| Categories | ≤ 2% | 315 | 40-70% | 450-790 | 1-3 | 8-40 |
| Human dev set | — | — | — | 300-600 | 5-10 | 25-100 |
| Second grading and adjudication | — | — | — | +20-30% | — | +26-143 |
| **Total** | | | | **about 2,200-3,700** | | **about 160-620** |

- At an assumed $25-40 per hour this is about **$4k-25k**. The rate is an assumption, not a quote.
- The reviewers' totals ($7k-29k [rCS B1]; $5k-72k [rMR B1]) bracket it.
- The money-column 0.5% sets would add about 1,260-4,000 shown items and are not in this total.
- Certifying a surface on another hardware configuration reuses the same items: the items are fixed and only the run
  changes.
- **Who writes them** is owner decision 2. Writers must never see templates, training data or the generators [BC O8].

### 9.4 Splits, fresh sets and contamination

- Region-disjoint holdouts and the world and lexicon partition, as in §4.2.
- **Fresh items after the freeze:** ≥ 300 human items written after the training freeze for each release (A-fresh)
  [BC D8].
- **The generated-vs-human accuracy gap is reported every time**, because it was 25 points in Genie [DM].
- **Contamination audit** [BC D8; rBI B3]:
  - 13-gram overlap and embedding near-duplicates;
  - an LLM rephrase judge over our corpus **and** the teacher outputs;
  - canary strings in every generated set;
  - world and entity overlap between training and evaluation.
  - BFCL Live is held out, because When2Call overlaps it [FT].
- **Never a headline:** AIME24, MATH-500, GSM8K, IFEval, MMLU [FT].

### 9.5 Statistics

- Decision rules and margins per §3.
- Paired McNemar and a cluster bootstrap (B ≥ 10,000). Clusters are templates for generated items and writer × world
  for human items. Holm correction over secondary metrics [DM D20].
- **Pilot first.** 400-600 items measure discordance and the design effect. The 3.1 design effect assumed in early
  sizing is replaced by the measured value [FT].
- **Resolution.** The MDE is about 2.8-4.0 points at n = 1,000 paired items and 5.1-7.2 at n = 300 [DR fact 44]. No
  gate asks for finer resolution than its suite gives.
- **Repeats.** k = 8 samples where consistency is measured. Two training seeds whenever an effect under 5 points
  matters to a decision. Evaluation variance and training variance are reported separately [DR].
- About 30% of the GPU budget goes to evaluation [FT].

### 9.6 Release gates and studies for the first AI release

The first release has six surfaces [CR]. Two use no language model at all. One (structural change sets) waits for the
4B.

| Surface | Uses the language model? | Release gate |
|---|---|---|
| Plain-language filter bar (deterministic parser first) | yes, when the parser fails | On the human set: shown-error ≤ 1% and wrong-and-silent ≤ 0.5% certified; coverage ≥ 25%; ask recall ≥ 80%; baseline gap vs the parser. The model path is off on money columns until a 0.5% set is funded. Live row count from the real query; Enter produces ordinary editable chips. |
| Formula from a description | yes | Shown-error ≤ 2% and wrong-and-silent ≤ 0.5% certified; off for money columns until funded; `compile_strict`, literal provenance and evaluation at the target cell; range highlight and an AST explanation (never model text) [NM R12] |
| Categories (rules first, then the model for unknown payees, in batches of 30) | yes | Shown-error ≤ 2% certified; must beat the rules on the payees the rules cover, or the rules ship alone [CR critic-hci R40]; confirmed writes; two identical re-categorisations propose a rule [NM; FR D38] |
| Related notes | no (embedder plus BM25) | recall@k on our own set; opt-in index |
| Name completion | no (deterministic) | latency within the 1.0 typing budget |
| User-invoked structural change set (create a page, database or app from a request) | yes, **with the 4B** | G1-G3, G12, G13 on its slice; the preview names every object created |

**Gates for every model-backed surface:** G10, G11, G12, G13, Z1, Z2, G17 for its tier, the egress and first-launch
tests, and the undo/revert guardrail in the beta (§8.2).

**Timed lab study** [CR critic-hci R37; rBI M11]. Pre-registered, before the beta ends.
- 12-20 participants do the same tasks with and without the AI path.
- Each meets 2-3 seeded wrong suggestions.
- It measures time, final accuracy and the share of seeded errors caught at the preview. That share turns shown-error
  into executed error.
- Accuracy on the AI path must be non-inferior to doing the task by hand, at a pre-registered margin (proposal 5
  points, judgement), and the AI path must be faster.
- With 12-20 people the result is a check against harm, reported with its CI, not a public claim.
- If few seeded errors are caught, R-T1 auto-apply never ships.

**Beta.** The owner plus 5-15 volunteers, for 4-6 weeks, with previews on every write [rCS m6].

### 9.7 Red team

- G10: injection through cells, imports, pasted text and page content, plus one adaptive human round per release.
- Identity probing: jailbreaks that try to make it claim another name, maker or from-scratch training. Probes come from
  a different author than the training prompts.
- Destructive-action probing under ambiguity; privacy probes (secret properties, locked pages, log scraping).
- Two raters grade ≥ 300 agent requests per release [FT O13].

### 9.8 Regression gates for every model update

Any new weights, quantisation, template, grammar, constraint mode, sampler, runtime version, backend or tier
configuration runs:
- the full suite on the exact shipped file;
- the format-relative KL screen and the calibration gate;
- the retention gate and G17 on each tier's reference machine;
- re-certification of every feature threshold on its human set;
- an updated Benchmark Transparency Card.

Every `llama-cpp-2` bump re-runs the full suite [FR D1]. A regression beyond the bootstrap CI on any gated metric
blocks the update.

**Re-certification cost** [rCS M9, estimate]: about 22-250 machine-hours per T0 file, depending on speed and set size.
Weight updates are therefore planned at most twice a year (judgement). Runtime-only bumps re-run on the reference
machines without new human items.

---

## 10. Budget, people and go/no-go gates

### 10.1 Price basis

- **GPU:** $5.00 per H200-hour on HF Jobs [VA row 41, confirmed 2026-12-15]. Basis and caveats in §4.1. Debug runs use
  `l4x1` at $0.80/h.
- **Training throughput:** about $46 per billion training tokens at 35% MFU and $5/h. BC's $23 assumed $2.50/h [BC,
  estimate; rCS m3]. MFU for Gated DeltaNet with the FLA kernels is unknown [FT Q2]. RL step time may be 2× the
  estimate [FT].
- **Storage:** about $18 per TB per month for checkpoints and datasets, so about $9-36 a month at 0.5-2 TB [rCS m5,
  unverified].
- **Re-check before each tier:** HF prices and the absence of an H100; other providers' H100 prices ($1.49-4.59/h,
  snippets only [VA row 42]).

### 10.2 Tiers

| Tier | GPU-h | Cash | What it buys | Gate to enter |
|---|---|---|---|---|
| **GO-0a speed bench** | 0 | $0 | Stock `llama-bench` on borrowed machines: prefill, decode, RSS, sustained speed, idle power | owner approval (decision 1) |
| **Smoke test** | < 1 (L4) | about $5 | A tiny 0.8B SFT job on `l4x1` that proves the account, the spending limit and the job timeout | owner approval |
| **GO-0b diagnostic** | 14-28 | $70-140 | Hybrid Q4 multi-turn diagnostic [AQ]; the bake-off itself runs on owner hardware at $0 | minimal harness exists |
| **Phase S slice** | 5-30 | $25-150 | SFT of the 2B on the filter surface only, end to end through quantisation, evaluation and the desktop app [rCS M6] | GO-0b |
| **Pilot** | 60-145 | $300-725 | S1 baselines and S2 pilots (§4.1) | GO-S |
| **Main, 2B** | 160-380 without RL; 394-1,020 with two RL seeds (D model); up to about 2,200 (R model) | $0.8k-1.9k; $2.0k-5.1k; up to about $11k | S3-S10 on the 2B. Re-priced after the pilot measures step time. RL only after GO-RL, one seed at a time [rCS M3]. | GO-1 |
| **4B tier** | — | $0.3k-0.6k for SFT and clean-up; $2.5k-6.8k with RL | S3-S10 on the 4B, the change-set surface, T2/T3 certification | GO-2 and GO-4B |
| **Claim tier** (optional) | 150-500 | $0.75k-2.5k, plus the sealed human claim set (1,500-5,000 items; about 150-850 hours, estimate) | A0 and A1 on dev and on the sealed set; A2 (3 seeds; BF16 and quantised); the Transparency Card. Other 20-35B comparators only if funded. | GO-C, after the first release |
| **Stretch** | — | about $5k-16k if every item runs (estimate) | OPD from an SFT'd 9B; specialists plus MOPD A/B; heavier RL (R model); QAD for both tiers; a ≤ 256-token thinking A/B; A2 plus RL; extra seeds; a human-written training pool [rMR m11] | GO-X per item |

- **Failed and debug runs:** add 30-40% to every GPU line [rCS M8].
- The 9B tier is removed from Stretch. It was unpriced, and no reviewer found a need for it.
- The Claim tier follows BC's comparator estimate: about 100-300 GPU-h for the comparators, plus 50-200 for the LoRA
  comparator [BC fact 56].
- **Ship path and claim path are separate** [rCS M2]. The first release needs no comparator runs at all, and BC
  recommends no public comparative claim at first release [BC O1].

### 10.3 People and hardware

| Item | Estimate | Status |
|---|---|---|
| Human items, first release | about 2,200-3,700 items, 160-620 hours, $4k-25k at an assumed $25-40/h (§9.3) | estimate |
| Human claim set (Claim tier only) | 1,500-5,000 items, about 150-850 hours | estimate |
| Gold audits during development | 2-4 hours a week [FT] | judgement |
| Raters per release | 2 people × ≥ 300 agent requests [FT O13] | judgement |
| Timed lab study | 12-20 participants, about 1 hour each | judgement |
| Reference hardware | T0a laptop (dual-channel x86), T0b laptop (4-core, single-channel: R1), Apple Silicon 8 GB, a 6 GB GPU machine (NVIDIA; plus AMD for Vulkan if possible), an iGPU laptop [FR O12; FT O13]: $0 borrowed, or about $2k-4k bought | unverified [rCS B1] |
| Engineering (owner with coding agents) | Phase A alone is about 15-29 engineer-weeks [rCS M4] | estimate |

### 10.4 Go/no-go gates

| Gate | When | Passes if | If it fails |
|---|---|---|---|
| **GO-0a** | now, $0 | Measured speeds put at least one machine class in a model tier. The tier map and the probe thresholds are set from the measurements. | x86 CPUs get deterministic features only (K1). The release targets Apple Silicon and GPUs. |
| **GO-0b** | after a minimal harness | The bake-off picks a base per tier on real tool schemas, both thinking modes and the shipped quantisation. The Q4 diagnostic explains the multi-turn loss. The compact-syntax and constraint-mode A/Bs are decided. KL baselines are recorded. | If the 4-bit loss is intrinsic to the hybrid, T0/T1 move to Q6_K or to MiniCPM5-2B (licence permitting). If no base meets a usable restraint floor, stop. |
| **GO-S** | after Phase S | The filter slice beats both the untuned base and the deterministic parser on the human dev slice, and the whole pipeline runs end to end, including the desktop app | Fix the pipeline before any pilot money |
| **GO-1** | after the pilot | SFT gains ≥ +8 points over the base **at its best prompting** (the same exemplar retrieval as A1) on region-disjoint holdouts **and** on the human dev set, at the shipped quantisation, with no restraint regression [rBI M13]. The RL smoke passes the §4.5 rule. | K2 |
| **GO-RL** | after S3 | ≥ 30% of residual failures RL-fixable, and the projected gain ≥ the MDE (§4.5) | No RL. Main continues without it. |
| **GO-2** | after Main on the 2B | All safety gates (G1, G10-G13, Z1, Z2, egress), and at least two surfaces certified on the human sets on at least one tier | K12. No beta, and no 4B spend. |
| **GO-4B** | after GO-2 | The owner approves the 4B budget; a 4B SFT pilot gains ≥ +8 over its base | The 4B waits; T2 keeps the 2B |
| **GO-C** | after the first release | The owner approves; stage 1 of the pre-registration was published before any comparator ran; the sealed set was written after the freeze | No comparative claim (K11) |
| **GO-X** | per Stretch item | A pre-registered A/B with an expected gain ≥ its CI half-width | Item dropped |

**Probabilities** (all judgement):

| Event | Probability |
|---|---|
| GO-1 passes | about 0.6-0.75 |
| At least two of the three model-backed first-release surfaces certify on human sets on T1 or T2 | about 0.4-0.6 (lower than revision 1's figure, because certification now uses human sets) |
| The 2B meets G3 on multi-step change sets | about 0.2-0.4 |
| Sakura beats the primary A1 comparator with a CI excluding 0 | **not quoted**: the forecast spans 0.09-0.80 depending on priors [BC] |
| Sakura matches A2 within 3 points | about 0.15-0.3 [BC] |
| Sakura beats A2 | ≤ 0.04 [BC] |

The Monte Carlo forecast "P = 0.80 at $3k" must not be quoted. Under an equally fair prior it is 0.24, or 0.09 with
correlated baselines [BC]. The pilot's first job is to replace those priors with measurements.

---

## 11. Roadmap

AI code needs the owner's approval and never enters 1.0 binaries [OA; FR O11]. The schedule assumes a solo owner
working with coding agents, so phases mostly run in sequence [rCS M4]. Durations are judgement.

| Phase | Work | GPU? | Duration | Exit |
|---|---|---|---|---|
| **Now** (no repository code; owner approval) | GO-0a speed bench with stock `llama-bench` on borrowed machines; the $5 smoke test; licence reads (MiniCPM5 written confirmation, `gpt-oss-120b`, GLM and DeepSeek output terms, the Gemma Prohibited Use Policy, the Nemotron tool-calling subset); pre-registration stage 1; fact sheet and model-card draft; briefs for human items, with writer recruitment; the lab-study protocol [rCS M5, m7] | L4 for the smoke test only | 2-4 weeks, alongside 1.0 work | GO-0a; decisions 1-8 answered |
| **1.x, no AI** (proposed, needs owner approval) | Engine fixes in §5.5; the deterministic filter parser; the undo journal; streaming NetGuard. These help users without any AI. | no | in 1.x releases | — |
| **A1 + S. Thin slice** | A minimal `emp-infer` sidecar behind a hidden developer flag, with no user-visible UI; `emp-datagen` for the filter surface; `sakura-eval` for one surface; the GO-0b bake-off and diagnostic; then the Phase S SFT slice | GO-0b and Phase S | 4-6 weeks, then 2-4 weeks | GO-0b, GO-S |
| **A2. Foundations** | `emp-datagen` and `emp-rl-env` for every family (F1-F9); the full `sakura-eval` with the independent grader; `emp-assist` (supervisor, manifest, grammar, validator, budgets); the pre-download probe; the AVX2 gate; the Vulkan or CUDA variant (decision 5) | no | 12-20 weeks | harness complete |
| **U. Interface** | Surfaces, consent card with the speed class, the AI model part of Settings, progress states, previews, the fact card | no | 4-8 weeks, can overlap A2 | UX review |
| **B. Pilot** | S1 baselines, S2 pilots | yes | 1-2 weeks | GO-1 |
| **C. Main, 2B** | S3-S10 on the 2B, with GO-RL in the middle | yes | 3-5 weeks | GO-2 inputs |
| **E. Certify and beta** | Human certification sets run; red team; desktop e2e; timed lab study; beta with previews on every write | inference only | 4-6 weeks for the beta | release gates in §9.6; G17 per tier; GO-2 |
| **D. 4B** | S3-S10 on the 4B (9B teacher); the change-set surface; T2/T3 certification | yes | 3-5 weeks plus certification | GO-4B, then its own release gates |
| **Claim tier** | Comparators and the sealed claim set | yes | 3-6 weeks | GO-C |
| **F. Stretch** | Items in §10.2 by A/B | yes | as funded | GO-X |

**Release estimates** (judgement, counting from 1.0):
- the filter bar alone: about 2-3 months;
- the three single-step surfaces: about 4-6 months;
- the 4B with change sets: about 6-9 months.

These match the reviewer's 2-3 months for one surface and 6-9 months for full scope [rCS M4]. Any comparative claim
comes after that, and only if the Claim tier passes.

---

## 12. Technique ledger

Gains are for a 1-2B model on our tasks unless noted. "Evidence" is after the digests' and the fact-check's
corrections.

| Technique | Expected gain at 1-2B (range) | Evidence after fact-check | Cost | Verdict |
|---|---|---|---|---|
| Execution-verified SFT with no-call, ask and abstain items | +8 to +20 over the base, mode +12 [BC]; without no-call items, irrelevance detection drops about 22 [AR] | direction strong; size unmeasured at 2B | 5-50 GPU-h plus data | **adopt** |
| Procedural data from the real engines (`emp-datagen`) | precondition; same-generator tests overstate by about 25 [DM] | strong (method) | engineering | **adopt**, with the world partition |
| Oracle trajectories where teacher yield < 30% | keeps hard families in SFT [rMR M14] | method | low | **adopt** |
| Paraphrase round-trip filter | avoids −9.8 (AutoQA) [DM] | moderate | low | **adopt** |
| Identity SFT with one fact sheet, mixed into SFT and refreshed | G11 at 100% | strong for format | trivial | **adopt** |
| On-policy distillation, same tokenizer | 8B: +14.5 vs RL +8.9; no data ≤ 2B [AR] | strong at 8B, weak at 2B | teacher inference | **Stretch**, from an SFT'd teacher only |
| RLVR, state-checked rewards (−4 for wrong acts), random-reward control | +1 to +5 [BC]; +2 to +9 [DR] after SFT | direction strong, size small | 82-224 GPU-h per seed (D model) | **adopt behind GO-RL**, one seed then a confirming seed |
| FP32 LM head and truncated importance sampling for the hybrid | log-prob correlation about 0.9 → 0.99 [rMR; arXiv 2506.13585, not re-checked] | one paper | low | **adopt** as an RL preflight |
| Replay NLL during RL | limits forgetting [rMR M12] | moderate | low | **pilot** in the smoke run |
| RL specialists plus multi-teacher OPD | +3.32 without a compute-matched control [AR] | weak to moderate (vendor) | 20-60 GPU-h plus specialists | **Stretch** (A/B) |
| Merging RLVR specialists by weights | −5.6 to −26.8 HumanEval [AR] | strong against | — | **skip** |
| One merged checkpoint per tier; no runtime LoRA | avoids an 11-32 s CPU re-read per switch [AR] | strong | low | **adopt** |
| Merge-back to the parent, α sweep plus LiNeS | recovers general skills; a fixed α of 0.5 can cost 14.5-16.9 [AR] | moderate at 3-15B, none at 2B | evaluation | **adopt** |
| Full FT at ≤ 2B; DoRA/LoRA+ merged at 4B | DoRA 139% vs LoRA 45% of full-FT gain [VA row 22] | **RL on maths, one seed** | 30.1 GB on one 80 GB GPU | **adopt** (replicate once) |
| Loop and doom removal | loops 20.5% → 0.4% [AR] | moderate | very low | **adopt** |
| When2Call RPO | hallucinated calls 16% → 1.9% (4B); BFCL Live −3.9 [AR] | strong | 2-4 GPU-h | **adopt** |
| Instruction-hierarchy rubric RL, programmatic rubrics | +10 to +18 IHEval (8B) [AR] | moderate | low | **adopt** |
| Delta-learning DPO before RL | +2 to +4 (7-8B) [AR] | moderate | low | **pilot** |
| Decision-token calibration targets, soft, K = 16 near the boundary | sets the act/ask boundary at τ = 0.8 | moderate | rollouts | **adopt** |
| Calibration by RL reward shaping (RLCR/CAR) | −8.7 to −12.9 capability [DR] | moderate | — | **skip** (Brier variant: later pilot) |
| Conformal / Learn-then-Test thresholds, verified on human sets | certified shown-error at 60-85% coverage with 4-8k fitting items [TR] | strong (method); sizes from simulation | labelling | **adopt** |
| Execution-equivalence voting, k ≤ 3-4 | +3 to +8, mostly abstention [TR] | moderate | k× decode | **adopt** on T1-T3; not on T0 in the first release |
| One repair round with the engine error | +1 to +5 [TR, corrected] | moderate | one extra turn | **adopt** |
| Capped thinking for plans (256-512 tokens) | unknown; thinking raised no-tool hallucination 8.65× [TR] | evidence against as a default | 10-13 s on T2 | **pilot**, opt-in on GPU with the 4B |
| Long CoT, MCTS or PRMs at inference | +20 to +50 AIME on paper; 10-28 min per answer on CPU [AR] | irrelevant to the product | high | **skip** |
| Short engine-call reasoning | untested at 1-2B; long TIR −9.7 at 1.5B [AR; DM] | untested | moderate | **pilot** (first) |
| Mix-Long short/long CoT | +5 to +8 maths at 3B [AR] | moderate | low | **pilot** only if thinking ships |
| QAD into the shipped format | closes about 64% of the Q4_0 gap; +1.2 over Q4_K_M, at 20B tokens with thinking on [VA row 24] | one run, at 10-40× our token budget | 0-72 GPU-h (2B) | **pilot**; only for a Q4_0 CPU file that fails plainly |
| Mixed-precision CPU file ("mix") | hypothesis; probably fails decode ≥ 8 tok/s on single-channel memory [rPL] | unverified | low | **arm** at GO-0a/GO-0b, not the lead |
| Compact surface syntax for inline surfaces | fewer output tokens, so lower latency [NM R17; rPL 3] | editor's proposal, unmeasured | low | **pilot** (A/B at GO-0b) |
| Full-call vs skeleton-only constraint vs unconstrained plus validation | the constraint tax: 91.5% → 48.0% executable accuracy at 1.5B [VB row 13] | confirmed on older models only | low | **pilot** (A/B at GO-0b) |
| Confidence from pre-mask logits | avoids inflated MSP [rMR M10] | reasoning, not measured | none | **adopt** |
| ≤ 3-bit weights | −18.9 small-model maths [DM] | strong against | — | **skip** |
| 4-bit KV cache | −1.4 to −46.6, method-specific [DM] | mixed | — | **skip** unless the evals pass |
| Sequence packing on OPD/KD paths | silent cross-sample state leakage, up to 8.6 nats [VA row 40] | confirmed (open issue) | — | **skip**; SFT packing only with the boundary-aware collator and a test |
| Draft-model speculation | ×0.41-0.46, slower on Qwen3.5 [VA row 37] | measured | — | **skip**; MTP only if the head survives; n-gram drafts optional [NM R23] |
| Separate inline model (0.8B or 350M) | the 0.8B also misses 300-800 ms on T0 (0.8-4.3 s) [rPL 21]; accuracy below 1B unknown [NM] | weak | low | **pilot** (untuned arm at GO-0b) |
| LLM-judge or lenient verifier rewards | a lenient-verifier arm got worse [DR] | moderate against | — | **skip** |
| Agentic mid-training (20-50B tokens) | unknown at 2B [AR] | weak | 200-480 GPU-h | **skip** |
| Logit-distillation mid-training; ProRL-scale RL; pretraining | not needed for app tasks | — | $11-36k; about $80k; $190k-385k | **skip** |

---

## 13. Risks and kill criteria

### 13.1 Risks

| Risk | Impact | Mitigation |
|---|---|---|
| The CPU speed model rests on one CPU point, seen only as a snippet [VA row 45; VB row 22] | the CPU tiers may not be usable | GO-0a first, at $0; tiers by measured speed; T0b gets deterministic features only |
| Human items cost more time than planned [rCS B1; rMR B1] | certification slips, or features stay off | priced per surface (§9.3); first 100 items timed in Phase S; owner decision 2 |
| Certification sets are under-powered [rBI M9] | good features fail and stay off | budget the 2-error column; at most two attempts per set; a failed feature can be re-tested on a fresh set |
| The harness does not exist yet; it is the critical path [FT; rCS M4] | every stage slips | thin slice (A1 + S) before the full foundations |
| Restraint is lost in SFT, RL or quantisation [TR; FT] | "dumb actions", the owner's red line | restraint gates after every stage; When2Call RPO; −4 reward for wrong acts; Q5/Q6 on tool paths |
| Goodhart: training to the same checker that gates the release [rBI M12] | inflated scores | independent grader, mutation tests, human audit of 200 episodes, human certification sets |
| Rollout/trainer precision mismatch on the hybrid [rMR M12] | RL that silently diverges | preflight correlation check, FP32 LM head, truncated importance sampling, entropy alarm |
| Multi-turn ceiling at 2B [FT] | weak multi-step change sets | change sets ship with the 4B |
| Intent errors rubber-stamped in previews (automation bias) [NM] | wrong but confirmed changes | anomaly-first previews; read-back of inferred slots; timed lab study with seeded errors; undo/revert guardrail |
| Engine bugs become AI bugs (mixed currencies, truncations, f64 money) [NM; FR] | wrong numbers with a "computed" label | §5.5 fixes before any AI write; Z2 suites |
| Crate lag: `llama-cpp-2` 0.1.161 predates the Vulkan GDN kernel; git dependencies are banned (`deny.toml:70,72`) [VA rows 34-35] | 6 GB GPUs get the CPU experience | owner decision 5 |
| The Vulkan kernel needs cooperative-matrix support [VA row 34] | iGPUs may gain nothing | T0-iGPU only if GO-0a shows a speed-up |
| Runtime downloads impossible today: NetGuard buffers ≤ 50 MiB with a 30 s timeout [FR] | the model cannot be fetched | streaming NetGuard API (cross-team, blocking) |
| 1.0 performance margins are thin (from memory) | a §5 regression | lazy load, zero idle CPU, unload on idle and lock, G17 per tier |
| Prices, MFU or RL step time off by 2× [FT] | budget overrun | re-price Main after the pilot; K10 at 1.0× |
| Licence drift, or data from models whose terms are unchecked [VA rows 5, 31] | a retrain or a legal problem | provenance manifest; licence snapshots at download; counsel list; unchecked sources stay out |
| Memory residue after lock: freed buffers are not zeroed [VB row 21] | user data left in RAM, swap or hibernation files | clear with data on lock, end the process, disable core dumps; state the swap risk |
| Legal exposure: the EU Product Liability Directive for software placed on the market after 9 Dec 2026; AI Act Art. 50 since 2026-08-02 [CR] | liability for wrong outputs | conservative claims; disclosure; machine-readable marking of generated prose; counsel review |

### 13.2 Kill criteria

| # | Trigger | Action |
|---|---|---|
| K1 | GO-0a/GO-0b: a machine class cannot meet the T0a gates (§6.3) | That class is T0b: deterministic features and related notes only. If no x86 class passes, there is no x86 CPU model tier. |
| K2 | GO-1: SFT < +8 over the base at its best prompting on the human dev set, or restraint regresses and one remediation fails | Stop before the Main spend. Re-run the bake-off with the MiniCPM lane, or ship nothing. |
| K3 | A random-reward control is not equivalent to zero (upper bound ≥ 2 points, or ≥ ⅓ of the true-reward gain) [rBI M14] | Treat RL gains on that base as unproven; skip RL |
| K4 | A surface cannot certify on its human set at ≥ 25% coverage within two attempts | That surface ships off |
| K5 | Any 1.0 brief §5 regression with AI installed (idle, loaded or generating) | Block the release |
| K6 | A training input with an unresolved licence | Remove it and retrain the affected stages |
| K7 | G11 identity below 100% on the 200 release probes | Block the release |
| K8 | Any injected write without confirmation in the G10 trials | Block the release |
| K9 | Any undo that does not restore the exact prior state | Block the release |
| K10 | Spend reaches **1.0×** a tier's cap without passing its gate (was 1.5×) [rCS M8] | Stop and report to the owner |
| K11 | A0-A2 not run, the protocol not pre-registered in two stages, or the sealed set used more than once | No comparative claim of any kind |
| K12 | After Main, fewer than two model-backed surfaces certify on any tier | Ship no model; keep the deterministic features and the harness |
| K13 | The deny-all egress test or the first-launch zero-connection test fails on an OS [rBI M17] | No AI features on that OS until it passes |
| K14 | A surface fails its baseline gap [CR critic-hci R35; rBI M11] | Ship the deterministic baseline for that surface instead |

### 13.3 Conflicts between the digests, resolved

Conflicts are settled where they arise; this table indexes them.

| Conflict | Winner and reason | Where |
|---|---|---|
| 4B as the laptop default [BM] vs 2B on CPU [FR, FT, CR] | 2B on CPU: corrected-method speeds and G17 beat the sweep's own estimates; the sweep names the 2B fallback | §2.3 |
| CPU prefill 45-90 tok/s vs 31-63 | 31-63, the corrected method [FR], still unverified [VB row 22] | §6.2 |
| Q6_K on CPU [FT O8] vs Q4-class on x86 [FR, AQ] | Q4-class on x86 (faster prefill and decode); Q6_K on Apple | §2.6 |
| Inline: a separate 0.35-0.8B [NM] vs agent weights [DR] vs none on CPU [TR] | Agent weights on T1-T3; a sibling only if an untuned arm passes at GO-0b | §2.7 |
| Recipe conflicts: RL shape, seeds, QAD, SFT gain, OPD, 4B teacher, grammar in training, replay, negatives, clean-up order, reward | See the table | §4.0 |
| CPU thinking 256 tokens [DR] vs none [TR, FT] | 0 by default; 256 only after a paired win on the reference laptop | §4.5 |
| Repair rounds: 2 [NM] vs 1 [TR, FR] | One interactive; a second only in background jobs | §6.1 |
| Identity bar: 98% [FT training.md] vs 100% [FT evaluation.md] | 100% at release on 200 probes, 98% per checkpoint [FT C1] | §3 |
| Greedy decoding [FT E] vs the card's sampler [FT T] | Greedy or near-greedy for tool turns, frozen and evaluated as shipped [FT C2]; comparators get both (§1.3) | §1.3, §8.3 |
| 262k context and RULER gates vs 4-8k budgets on R1 | Budgets; RULER as a regression check only [FT C3] | §3, §7 |
| Shown-error ≤ 1-2% [TR] vs wrong-and-silent ≤ 0.5% [NM] | Both gates apply, on human sets | §3, §8.4 |
| Knowledge gap 8.5× [DM] vs 8-12× / 11.1× [BC] | Both valid on different parameter bases; quote "roughly an order of magnitude" | §1.1 |
| Design effect 3.1 assumed vs measured | Measured on the 400-600-item pilot | §9.5 |
| KV4 "−46.6" as a general rule | QuaRot-specific; measure our KV type instead [DM, corrected] | §2.6 |
| 0.7 bit/param after int4 | A synthetic from-scratch GPTQ study at ≤ 0.5B; a warning, not a measurement of our model [VA row 21] | §1.1 |
| P = 0.80 to beat a prompted 20B at $3k | Not quoted; prior-driven (0.09-0.80) | §10.4 |

### 13.4 Where the reviewers disagreed, and what I decided

| Question | Positions | Decision and reason |
|---|---|---|
| Human minutes per item | 8-12 min for all items [rCS B1]; a wide 170-1,200 h total [rMR B1] | Plan by surface (1-12 min) and time the first 100 items in Phase S. Filters and categories are much faster to write than formulas. |
| Certification strictness | Certify on human sets, with the bound meeting the target [rBI B2]; or drop the money claim from the summary until funded [rMR B2] | Both. A feature ships only if the human-set bound meets the target; money columns stay deterministic until a 0.5% set is funded. |
| Shared checker vs independent grader | Keep one checker for reward and gate [FT C5]; add an independent grader [rBI M12] | Keep the shared checker as the gate, and add the independent grader, mutation tests and a human audit as checks on it |
| RL seeds | 2 seeds [DR]; one seed first [rCS M3] | One screening seed, then a confirming seed before any RL gain ships or is claimed |
| Bake-off breadth vs pilot narrowness | Fair per-tier bake-off with many candidates [rMR M6]; narrow the GPU pilot [rCS m4] | Run the broad bake-off untuned on owner hardware ($0); keep the GPU pilot narrow |
| Comparators | All 20-35B comparators budgeted [rBI M15]; no claim at first release [BC O1] | Claim tier made optional and after release; only `gpt-oss-20b` mandatory within it; others listed if run |
| A2 strength | Matched-RL A2 [rMR M13]; S1-style LoRA A2 [rBI M3; BC D4] | A2 gets the same SFT data and epochs with tuned rank and LR; the claim names exactly what A2 got; A2 plus RL is a Stretch option |
| Failure reward | −1.5 for a format failure with −4 for a wrong act [rMR M1] | −4 for both. −1.5 would make breaking the format better than a wrong act, which is the very hack M1 warns about. |
| `n_ubatch` | 512 (default) vs 64-128 for memory and cancel [rPL 6, 8] | Default 64 (T0) and 128 (T1), chosen at GO-0a |
| Which model on T2 first | The 4B [BM]; the 2B first [rCS M7] | 2B first; the 4B follows with change sets |
| Inline sibling | Train a 0.35-0.8B sibling [NM]; it also misses on T0 [rPL 21] | Measured as an untuned arm only; no sibling training unless it passes |

---

## 14. References

**Repository anchors** (read-only; re-checked by the digest authors and the fact-checks on 2026-12-15):
- `docs/SPEC.md:148` (no AI in 1.0); `:1398` (secret properties); `:2034` (no telemetry); §18 benchmarks B15/B27/B34
  [FR; NM].
- `docs/design/ULTRANOTE-1.0.md:199-202` (performance targets, no idle CPU) [FR].
- `docs/design/PROGRAMME-v3.md:592` ("local AI killed unanimously") [NM X12].
- `query/agg.rs:289-325` (mixed-currency aggregates); `chart.rs:102`; `rows.rs:54`; `search/mod.rs:458-460`
  (truncations) [NM; FR].
- `crates/emp-store/src/query/dates.rs:130-134` ("past week" is a rolling 7 days) [VB row 40].
- `deny.toml:70,72` (no git dependencies); `CLAUDE.md` (`forbid(unsafe_code)`; desktop verification) [FR].

**Fact-checks and reviews:** `plan/VERIFY-A.md` (35 confirmed, 8 corrected, 2 still unverified: rows 23 and 44,
neither used here); `plan/VERIFY-B.md`; `plan/review/intelligence-plan-benchmark-integrity.md`,
`-cost-schedule.md`, `-ml-rigour.md`, `-product-latency.md`.

**Base models and runtime** [BM; FM; FR]:
- `Qwen/Qwen3.5-0.8B`, `-2B`, `-4B`, `-9B`, `-27B`;
- `openbmb/MiniCPM5-2B`, `MiniCPM5-15B-A2.5B`;
- `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B`; `ibm-granite` Granite-4.0-350M;
- `LiquidAI/LFM3-1.7B` (licence-blocked);
- `google/embeddinggemma-2`;
- `llama-cpp-2` 0.1.161; llguidance;
- llama.cpp PR #30207 (Vulkan GDN kernel) and issue #32348 (`tool_choice=required` with cache reuse);
- TRL issue #8499 (state carried across packed samples in the distillation trainer).

**Papers cited with arXiv ids:**
- 2508.10925: `gpt-oss-20b` model card [BC; DM]
- 2504.07086 v2: "A Sober Look" at small-model reasoning, same-harness AIME [BC; DR; VA row 18]
- 2404.05405: Physics of Language Models 3.3, knowledge capacity [DM; VA rows 20-21]
- 2409.00608: TinyAgent [DM]
- 2404.01744: Octopus v2 [DM]
- 2501.04519: rStar-Math [BC]
- 2504.00891, 2501.07301, 2504.16828: process reward models and generative verifiers [DM]
- 2504.04823, 2504.16891: quantised reasoning models [DM]
- 2611.13410: quantisation-aware distillation on Qwen3.5-4B agents [AQ]
- 2612.00514: LFM3 technical report (mixed RL, MOPD, QAD) [AR; VA row 24]
- 2512.23165: parameter-efficient RLVR (LoRA vs DoRA) [VA row 22]
- 2510.13786: ScaleRL [VA row 23, partly unverified; not used]
- 2506.13585: precision mismatch in RL on hybrid models, §3.2 [rMR, not re-checked]
- 2605.26128: the constraint tax [VB row 13]
- 2611.17115: CapLite [VB rows 7-8]
- 2409.00920: ToolACE [VA row 30]
- 2410.03617: multitask vs merging [AR]
- 2410.04587: Hammer [TR]
- 2507.02735: Meta-SecAlign [TR]
- 2607.04332: RLCR and calibration rewards [TR]
- 2607.27275, 2607.24562: quantisation amplifies agent failures; int4 recalibration [TR]
- 2609.22547: the RLVR ceiling dispute [DM]
- 2611.18494: ARCHER [DM]
- 2608.20314: MidTool [DM]
- 2310.06816: embedding inversion [FR]
- 2405.00623: first-person uncertainty and over-reliance [CR]

**Methods cited by name through the digests** (ids not re-checked here): ToolRL, When2Call, DAPO, CISPO, GSPO, JustRL;
spurious-reward studies on Qwen; WiSE-FT, LiNeS, LAWA; FTPO, RPO; Learn-then-Test, conformal risk control;
GSM-Symbolic, NoLiMa, RULER, LongBench v2, BFCL v4, τ²/τ³-bench, IHEval; Genie, AutoQA, LoRA Land, ProRL, ToRL,
Mix-Long, AdaptThink. See [DR] §8, the [AR] ledger, [TR] §2 and [DM] §2 for their sources and statuses.

**Law and product context** [CR]: EU AI Act Art. 50 (these duties apply since 2026-08-02); the EU Product Liability
Directive (software placed on the market after 9 Dec 2026); Moffatt v. Air Canada, 2024 BCCRT 149; Microsoft's
retirement of the in-cell `COPILOT()` function from 14 Sep 2026 (secondary sources) [NM].

---

## 15. Review log

Reviewers:
- **BI**: benchmark integrity, `review/intelligence-plan-benchmark-integrity.md`.
- **CS**: cost and schedule, `review/intelligence-plan-cost-schedule.md`.
- **MR**: ML rigour, `review/intelligence-plan-ml-rigour.md`.
- **PL**: product and latency, `review/intelligence-plan-product-latency.md`.
- **VA / VB**: the fact-checks.

| Issue | Reviewer | Severity | Disposition | Where |
|---|---|---|---|---|
| B1 No sealed, single-use final set | BI | blocker | fixed | §1.3 Sets; §9.2 |
| B2 Certification on generated items | BI | blocker | fixed: fit on generated, verify on human sets | §8.4 |
| B3 Training and Z3 evaluation share worlds (`templates.ts`, mock seed) | BI | blocker | fixed: world and lexicon partition; evaluation-only worlds | §4.2(a); §9.4 |
| B4 Human sets unfunded | BI | blocker | fixed: priced per surface; owner decision 2 | §0; §9.3; §10.3 |
| M1 Harness asymmetries against `gpt-oss` | BI | major | fixed | §1.3 Elicitation |
| M2 Comparator cherry-picking | BI | major | fixed: one primary comparator chosen on dev; Holm | §1.2; §1.3 |
| M3 A2 is a straw man | BI | major | fixed: BC's S1 restored; "our data is the advantage" rule kept | §1.2; §1.3 |
| M4 Wording overclaims; 1/13 ratio; "as well as" | BI | major | fixed: "about a tenth" with ranges; equivalence test required | §1.1; §1.2 |
| M5 Claim set too small for 3-point NI | BI | major | fixed: sizes and achievable margins stated | §1.3 |
| M6 Pre-register in two stages | BI | major | fixed | §1.3 |
| M7 Restraint presented as a strength | BI | major | fixed | §0; §8.6 |
| M8 No per-gate decision rules or power | BI | major | fixed | §3 decision rules |
| M9 Zero-error certification sizes have low power | BI | major | fixed: 2-error column budgeted; power column shown | §8.4; §9.3 |
| M10 Configuration key lacks backend and hardware | BI | major | fixed (key extended); the call for proof of identical output across machines rebutted: verification runs on each shipped configuration's reference machine instead | §8.3 |
| M11 Baseline gap, timed lab study, undo/revert guardrail | BI | major | fixed | §3; §8.2; §9.6; K14 |
| M12 Goodhart risk from the shared checker | BI | major | fixed: independent grader, mutation tests, 200-episode audit | §4.5; §9.1 |
| M13 SFT gate should use human dev data and best elicitation | BI | major | fixed | §10.4 GO-1 |
| M14 RL smoke gate; "flat" undefined | BI | major | fixed: equivalence rule | §4.5; K3 |
| M15 Comparators under-budgeted | BI | major | partly fixed (BC's 150-500 GPU-h adopted), partly rebutted (only `gpt-oss-20b` mandatory, because the claim is optional and post-release [BC O1]) | §10.2; §13.4 |
| M16 Pooled metric hides categories | BI | major | fixed: weights fixed in stage 1; NI on B, C, F | §1.3 |
| M17 "No data leaves" unproven | BI | major | fixed: egress tests as release gates; wording narrowed | §1.2; §3; §8.6; K13 |
| M18 Shown-error and wrong-and-silent use different denominators | BI | major | fixed: both gated | §0; §3; §8.4 |
| m1 Product wording | BI | minor | fixed | §8.5 |
| m2 Vacuous gates; run grammar-off; give n | BI | minor | fixed | §3 |
| m3 pass^3 under greedy decoding | BI | minor | fixed: perturbed instances | §3 |
| m4 F vs the abstain suite | BI | minor | fixed: F releases; the abstain suite is a training gate | §3; §4.8 |
| m5 Identity probes from a different author | BI | minor | fixed | §3; §4.2(d); §9.7 |
| m6 Gates below noise (ECE) | BI | minor | fixed: AURC primary, CIs | §3; §4.8 |
| m7 Cross-card numbers in §1.4 | BI | minor | fixed: marked "no claim" | §1.4 |
| m8 Reproduction protocol | BI | minor | fixed | §1.3 Reporting |
| m9 Main tier arithmetic | BI | minor | fixed | §4.1; §10.2 |
| B1 People and hardware unpriced | CS | blocker | fixed | §0; §9.3; §10.3 |
| B2 Tiers do not reconcile; RL hours were per seed | CS | blocker | fixed | §4.1; §10.2 |
| M1 Price basis | CS | major | fixed: $5 per H200-hour | §4.1; §10.1 |
| M2 Split the ship path and the claim path | CS | major | fixed | §10.2 |
| M3 Re-price Main after the pilot; RL go/no-go; one seed first | CS | major | fixed | §4.5; §10.4 |
| M4 Phase A underestimated; no UI phase | CS | major | fixed: A1 + S, A2, U; dates revised | §11 |
| M5 Run the speed bench now | CS | major | fixed | §0; §11 |
| M6 Phase S slice ≤ $150 | CS | major | fixed | §10.2; §11 |
| M7 2B first everywhere | CS | major | fixed | §2.3 |
| M8 Debug on the 0.8B; failed-run line; K10 at 1.0× | CS | major | fixed | §4.10; §10.2; K10 |
| M9 Re-certification cost and cadence | CS | major | fixed | §9.8 |
| m1 Decisions needed now | CS | minor | fixed | §0 |
| m2 Gate names collide | CS | minor | fixed: GO-* names | Reading guide; §10.4 |
| m3 $46 per billion tokens | CS | minor | fixed | §10.1 |
| m4 Narrow the pilot | CS | minor | fixed: 1-2 teacher pairs; Bolt and MiniCPM only in the untuned bake-off | §2.2; §4.1 |
| m5 Storage cost | CS | minor | fixed | §10.1 |
| m6 Beta group | CS | minor | fixed | §9.6; §11 |
| m7 The "now" list | CS | minor | fixed | §11 |
| B1 Human labour unpriced | MR | blocker | fixed | §9.3; §10.3 |
| B2 Certification on the generator distribution; money claim unfunded | MR | blocker | fixed: money columns deterministic until funded | §0; §8.4 |
| M1 Reward implies p > 1/3; malformed beats wrong; number words evade provenance | MR | major | fixed: −4 for wrong acts and failures | §4.5; §8.2 |
| M2 OPD from an un-adapted teacher | MR | major | fixed by moving OPD to Stretch, from an SFT'd 9B only | §4.4 |
| M3 Split G1 | MR | major | fixed: validity (grammar off) and wrong-but-valid gated separately | §3 |
| M4 KL screen rejects all Q4/Q5 files | MR | major | fixed: format-relative screen | §4.9 |
| M5 Hybrid Q4 diagnostic too late | MR | major | fixed: moved to GO-0b | §2.2 |
| M6 Unfair bake-off; wrong switch rule | MR | major | fixed: per-tier bake-off | §2.1; §2.2 |
| M7 Budget | MR | major | fixed | §4.1; §10 |
| M8 Gate resolution | MR | major | fixed: MDE-based margins | §3; §9.5 |
| M9 Identity placement, refresh, bleed gate | MR | major | fixed | §3; §4.2(d); §4.6; §4.9 |
| M10 Constraint tax; MSP after the mask | MR | major | fixed: constraint-mode A/B; pre-mask MSP | §3; §4.0; §8.3 |
| M11 Restraint is a weakness | MR | major | fixed | §0; §8.6 |
| M12 Hybrid RL precision; entropy alarm; replay NLL | MR | major | fixed (precision source not re-checked) | §4.5 |
| M13 Fair 20B comparison | MR | major | fixed | §1.3 |
| M14 Rejection-sampling yield | MR | major | fixed: oracle trajectories; family caps | §4.2(b) |
| m1 1/13 ratio | MR | minor | fixed | §1.2 |
| m2 One certification rule | MR | minor | fixed | §8.4 |
| m3 S8/S9 order and the GO-2 timing | MR | minor | fixed | §4.1; §4.8 |
| m4 LR per method; DoRA evidence labelled | MR | minor | fixed | §4.3 |
| m5 Fused cross-entropy | MR | minor | fixed | §4.3 |
| m6 T1 decode row | MR | minor | fixed | §6.2 |
| m7 K = 8 gives τ 0.875 | MR | minor | fixed: K = 16 near the boundary, soft targets | §4.8 |
| m8 Canonicalise free text | MR | minor | fixed | §3; §4.2(a) |
| m9 Programmatic rubrics | MR | minor | fixed | §4.7 |
| m10 NI sample size | MR | minor | fixed | §1.3 |
| m11 A human-written training pool | MR | minor | deferred to Stretch: human items are the scarcest resource and go to evaluation first | §10.2 |
| m12 "Saved conversations" wording | MR | minor | fixed | §8.6 |
| 1 The 2B misses its gates on single-channel R1 | PL | blocker | fixed: T0a/T0b by measured speed; routing table; owner sets T0 latency | §0; §2.4; §6.5; decision 7 |
| 2 Latency table inconsistent | PL | major | fixed: one formula; old figures withdrawn | §6.2 |
| 3 Decode dominates short calls; output caps; compact syntax | PL | major | fixed (compact syntax adopted as a measured A/B, not outright) | §2.6; §2.7; §6.2 |
| 4 6 GB table on mixed bases | PL | major | fixed | §2.5 |
| 5 O8 missing from decisions; T2 numbers CUDA-derived | PL | major | fixed | §0 decision 5; §2.4 |
| 6 RSS not itemised | PL | major | fixed | §2.5 |
| 7 Cold start; load gate; unload policy | PL | major | fixed | §6.2; §6.3; §6.4 |
| 8 Cancel latency; threads; keystroke p99 | PL | major | fixed | §6.3; §6.4 |
| 9 Discrete GPU idle power | PL | major | fixed | §6.4 |
| 10 iGPU tier | PL | major | fixed | §2.4 |
| 11 T3 by speed | PL | major | fixed | §2.4 |
| 12 Pre-download probe | PL | major | fixed | §2.4 |
| 13 L2 through `n_seq_max`/`seq_cp` | PL | major | fixed | §6.1 |
| 14 One G17 table; "≤ 1 s" defined | PL | major | fixed | §6.3 |
| 15 Disk table | PL | minor | fixed | §2.5 |
| 16 1/13 ratio | PL | minor | fixed | §1.2 |
| 17 Alternative B decode below 8 | PL | minor | fixed | §2.1 |
| 18 Background jobs on T0 | PL | minor | fixed | §6.5 |
| 19 Sustained numbers | PL | minor | fixed | §6.4 |
| 20 1 W gives 13-48 suggestions/h | PL | minor | fixed | §6.4 |
| 21 The 0.8B sibling also misses | PL | minor | fixed | §2.7 |
| Row 2: 2B text parameters 1.882B | VA | correction | fixed | §0; §2.5 |
| Row 4: tokenizer byte-identical | VA | confirmation | applied | §2.1; §4.4 |
| Row 5: MiniCPM5 repos have no LICENSE file | VA | correction | fixed | §2.1; §4.2(b) |
| Row 7: thinking defaults differ by size | VA | correction | fixed | §0; §2.1; §4.3 |
| Row 9: no non-thinking tool scores | VA | confirmation | applied | §2.1 |
| Rows 10-11: Q4 drops single-run, ±10 noise | VA | confirmation | applied | §2.1; §2.2; §2.6 |
| Row 12: TAU2 48.8 thinking vs NVIDIA 61.48 | VA | confirmation | applied | §2.1 |
| Row 13: LongBench v2 harness-dependent | VA | correction | fixed | §1.4; §7 |
| Row 14: non-hallucination is vendor-run | VA | confirmation | applied | §0; §2.1 |
| Rows 16-17: MiniCPM5 and VibeThinker maths self-reported | VA | confirmation | applied | §1.1 |
| Row 18: arXiv 2504.07086 v2 | VA | confirmation | applied | §0; §1.1; §14 |
| Row 19: "no independent source" | VA | correction | fixed | §1.1; §1.4 |
| Rows 20-21: Physics 3.3 scope; both int4 phrasings | VA | confirmation | applied | §1.1 |
| Row 22: DoRA evidence is RL on maths, one seed | VA | confirmation | applied | §4.3; §12 |
| Row 24: QAD at 20B tokens, 64% of the Q4_0 gap | VA | confirmation | applied | §4.0; §4.9; §12 |
| Rows 25-27: LFM3 licence; Gemma 4 Apache 2.0; EmbeddingGemma-2 size | VA | correction | fixed | §2.1; §7 |
| Rows 28-29: Qwen3.5-27B licence; gpt-oss policy | VA | confirmation | applied | §2.1; §4.2(b) |
| Rows 30-31: ToolACE and Nemotron generators | VA | confirmation | applied: excluded; tool-calling subset held | §4.2(e) |
| Row 32: xLAM 80 → 42 | VA | confirmation | applied | §0; §2.1 |
| Rows 34-35: crate pin; O8 live; coopmat | VA | confirmation | applied | §0; §2.4; §13.1 |
| Row 37: speculative decoding slower | VA | confirmation | applied | §2.1; §12 |
| Row 38: #32348 open | VA | confirmation | applied | §2.1 |
| Row 39: quantised V cache needs flash attention | VA | confirmation | applied | §2.6 |
| Row 40: TRL #8499 scope | VA | correction | fixed | §4.3; §4.4; §12 |
| Rows 41-43: prices; H200 parity; H100 snippets | VA | correction | fixed | §0; §4.1; §10.1 |
| Row 45: CPU anchor is a snippet | VA | confirmation | applied | §0; §2.3; §6.2 |
| Rows 23, 44: still unverified | VA | open | not used by this plan | §14 |
| Rows 7-8: CapLite utility; 21-point figure unverified | VB | correction | fixed | §8.6 |
| Row 13: constraint tax | VB | confirmation | applied | §3; §12 |
| Rows 17-18: 0.8B state; snapshot sizes by prefix length | VB | correction | fixed | §2.7; §4.10; §7 |
| Row 21: freeing does not zero memory | VB | correction (false claim) | fixed | §8.6; §13.1 |
| Row 22: CPU prefill still unverified | VB | open | marked unverified | §6.2 |
| Row 40: "past week" is a rolling 7 days | VB | correction | fixed | §4.2(a); §5.2 |
