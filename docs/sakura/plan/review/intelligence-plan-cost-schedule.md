# Review: INTELLIGENCE-PLAN.md, cost, GPU hours and schedule

**Reviewer's angle:** an engineering manager who has run GPU training projects on a small budget. **Date:** 2026-12-15.
**Scope:** whether the GPU hours, prices and durations hold up, what a solo owner with coding agents can deliver and in
what order, what can be done now without a GPU, where the budget will overrun, whether gates come before the big spends,
and what the cheapest path to a first proven win is.
**Read:** the whole plan; `OWNER-ASKS.md`; `_bottomlines.md`; the cost and effort sections of digest-feas-train-eval,
digest-intel-distill-rl, digest-intel-bench-cost, digest-intel-data-math, digest-intel-ttc-rel and digest-feas-runtime;
the repository (read only: `deny.toml`, crate list, git HEAD).
**Primary checks made today:** the huggingface.co pricing page and the Jobs hardware table in the huggingface_hub Jobs
guide (both fetched 2026-12-15), and an hn.algolia.com search of GPU rental comments since September 2026.

---

## Verdict

The plan's structure is right for a small budget. The gates are tiered, the first gate costs no GPU money, there are
kill criteria, nothing is pretrained, and the probabilities are honest. **The money and the calendar are not right.**
The owner is asked to pick a budget tier now, but the tier figures leave out the two largest costs: human-written test
items with gold programs, and the reference hardware. The GPU figures also do not add up from the plan's own stage table:

- the Pilot stages alone reach $865 against a $600 cap;
- the main RL row gives one seed's hours but labels them "2 seeds";
- the 4B is costed at "+$400-700", a figure the train-eval digest worked out for a much smaller recipe;
- the low price ($2.50/h) is an A100 price, but the hours are H100 hours.

Fixed, Main for both models is about $2.5k-12k on the optimistic RL cost model (the low end gives the 4B SFT only), not $1.5k-3.5k. Phase A is scheduled at 6-10 weeks, but the digests'
own estimates for the same work add up to 15-29 engineer-weeks. No phase builds the UI for the six surfaces, though
Phase E runs a beta on them. The cheapest proven win, one surface (the filter bar) on the 2B with one SFT run for under
$150, is not in the plan. The speed bench that decides the hardware tiers can run this week with no GPU and no 1.0
change, yet the plan holds it until the end of Phase A.

---

## Keep (right, and must survive revision)

1. **Three gated tiers with written go/no-go rules and kill criteria K1-K12**, including "ship nothing" (K2, K12) and
   "no comparative claim" (K11). That is the right shape for a small budget.
2. **The first gate costs no GPU money** (G0 before any rental), and "no training spend before measured speeds" (FR D44).
3. **Honest probabilities.** The plan refuses to quote "P = 0.80 at $3k", says "not quoted" where priors drive the
   forecast, and states the expected results per tier.
4. **Big-ticket items are excluded with their prices:** ProRL-scale RL (about $80k), logit-KD mid-training ($11-36k),
   pretraining ($190-385k), competition-maths RL, and long chains of thought at inference.
5. **Cheaper defaults where the evidence is weak:** one mixed RL run instead of specialists plus MOPD; QAD only for a
   Q4_0 CPU file; the 9B rather than the 27B as teacher; one merged checkpoint per tier with no runtime LoRA.
6. **The reward checker and the evaluation checker are the same Rust code.** Trajectories are rejected, never
   repaired. A random-reward control runs with every RL run, and a calibration gate follows every weight-changing
   stage. This is cheap insurance against paying for illusory RL gains.
7. **One tokenizer across the 0.8B, 2B, 4B and 9B.** Teacher traces can be shared by both students and OPD needs no
   cross-tokenizer work. This saves money.
8. **The "Not included" disclosure** (harness work, laptops, human time). It needs numbers, not deletion.
9. **About 30% of each budget goes to evaluation**, and prices are re-checked before each tier.
10. **Licence hygiene** (self-hosted Apache/MIT teachers, no closed-API outputs). A forced retrain (K6) is the costliest
    surprise a small project can have.

---

## Corrected arithmetic (from the plan's own numbers)

**Prices, verified 2026-12-15** (huggingface.co/pricing; Jobs hardware table in the huggingface_hub Jobs guide):
`a100-large` 80 GB $2.50/h; `h200` 141 GB $5.00/h (`h200x2` $10); `rtx-pro-6000` 96 GB $2.75/h; `l40sx1` 48 GB
$1.80/h; `l4x1` 24 GB $0.80/h; `a10g-small` $1.00/h; **no H100**. Billing is per second. The default Jobs timeout is
**30 minutes** unless `timeout` is set, and availability can read "low", which means a queue. Private storage costs
$18/TB/month, and "egress and CDN [are] included at no extra cost". **Secondary, not verified:** Hacker News comments
from October and November 2026 put a rented H100 at about $2.75/h and an H200 at about $5/h.

**The A100 is not the cheap option.** feas-train-eval prices the same 2B job at $435-800 on an H200 and $690-1,270 on
an A100. The same SFT takes about 6 h on an H100 and about 19 h on an A100 (3.2×). The plan's hours are H100 hours
(DR and BC derive them from H100 FLOPs), so "$2.50-5.00 per GPU-hour" applies the cheapest price to the fastest GPU's
hours. **On HF Jobs the honest planning price is about $5 per H100-equivalent hour.** A marketplace H100 might bring
it to about $2.75, but that figure is unverified.

**Pilot stages against the Pilot cap:** S1 $25-150 plus S2 $125-715 gives $150-865, against a cap of $300-600. The
negative-share and replay sweeps listed in §10 come on top.

**RL seeds.** DR §3.1 gives 82-224 GPU-h for the D cost model "×2 for seeds", and its core total uses 164 GPU-h for
2 seeds. The plan's S5 writes "2 seeds | 80-220", and its ledger (§12) halves that to "40-110 per seed" without a
source. The correct 2-seed range is **164-448 GPU-h on the D model** and **640-1,280 on the R model**.

**2B Main from §4.1** (S3-S10, plan figures): $560-3,035. Rebuilt at $5/h with 2 RL seeds and the 30% evaluation
share:

| 2B Main | D cost model | R cost model |
|---|---|---|
| Training GPU-h (S3 107-179, S4 0-30, S5 2 seeds, S7 5-15, S9 0-72) | 276-744 | 752-1,576 |
| With the 30% evaluation share (÷ 0.7) | 394-1,063 | 1,074-2,251 |
| Cash at $5/h | **$2.0k-5.3k** | **$5.4k-11.3k** |

**4B.** "+$400-700" is FT's figure for the older training.md recipe (SFT plus one short RL). Phase D runs S3-S9 and A2
on the 4B. Rollouts and gradient steps scale roughly with the parameter count, about 2.2×. The 9B teacher's traces can
be shared, so S3 trace generation is not repeated. My estimate: an SFT-plus-clean-up path costs about $0.3k-0.6k; with
2 RL seeds it costs about $2.5k-6.8k on the D model. **Judgement, from the plan's own per-stage hours.**

**Comparators.** S1 budgets 10-30 GPU-h. BC (fact 56, O4, ledger #1) budgets **100-300 GPU-h** for comparators and
**50-200** for the LoRA-tuned comparator. The plan uses DR's 9-90 GPU-h for A2.

**Overall.** Pilot, Main for both models and the comparison add up to roughly **$5k-15k** on the D model. The plan's
Main tier ($1.5k-3.5k) buys about **the 2B alone, on the optimistic cost model.**

**Non-GPU costs the plan leaves unpriced:**
- **Human items.** The plan needs about 1,000 human-written items per tier for the v1 gates, 1,200-1,800 per tier for
  the 20B claim, at least 300 fresh items per release, and two raters for at least 300 sessions per release (DM O4,
  D19: "20-40 writers × 30-60 prompts"). That is 2,000-3,600 items. At about 8-12 minutes per item (request, gold
  program, audit), it comes to **270-720 hours**. At the plan's "2-4 hours a week" that is **67-360 weeks**. If the
  writers are paid (my assumption: $25-40/h) it costs **$7k-29k**. Otherwise it is owner time.
- **Reference hardware.** Four machines plus an iGPU laptop. My estimate is **$2k-4k** if bought, $0 if borrowed.
  Prices are unverified.

---

## Issues

Severity: **blocker** = the plan would fail or mislead the owner; **major** = a real weakness that must be fixed;
**minor** = worth fixing.

| # | Sev. | Section | Problem | Evidence | Fix |
|---|---|---|---|---|---|
| B1 | blocker | §0 Cost, §10, §11 | **The budget the owner is asked to choose leaves out the two largest costs: human-written gold items and reference hardware.** The "Not included" line names them but gives no figure. "2-4 hours a week" cannot produce the item counts the gates require. | §1.3, §9.2-9.3: about 1,000 items per tier for v1, 1,200-1,800 for the claim, at least 300 per release, at least 600 per inline surface for 0.5%, 2 raters × 300 per release; DM O4 and D19 (20-40 writers). Arithmetic: 2,000-3,600 items × 8-12 min = 270-720 h, which is 67-360 weeks at 2-4 h/week; $7k-29k if paid (assumed rate). Hardware: 4 machines plus 1 iGPU, about $2k-4k if bought (estimate). Both are the size of, or larger than, the Main GPU tier. | Add a "People and hardware" row to §0 and §10 with figures. Decide between paid writers and volunteers. Size the human sets per surface, and only for surfaces in the release. Raise gold-audit time to 10-15 h/week during Phase A, or cut scope. Borrow hardware for G0 and buy only what G0 shows is needed. Make "decision (1)" a decision on **total cost**, not GPU cost. |
| B2 | blocker | §0, §4.1 Totals, §10 | **The GPU tiers do not reconcile with the plan's own stage table.** RL is under-counted by 2×, the 4B by about 2-7×, and the Stretch tier cannot hold what it lists. | (a) Pilot: S1 + S2 = $150-865 against a $300-600 cap. (b) S5 "2 seeds, 80-220 GPU-h" is DR's **per-seed** D-model figure; 2 seeds is 164-448 (DR §3.1, §3.8). (c) "4B adds $400-700" is FT's figure for SFT plus one short RL, but Phase D runs S3-S9 plus A2 on the 4B (estimated $2.5k-6.8k with RL). (d) "300-900 GPU-h × $2.50-5.00" is $750-4,500 before the 30% evaluation share; the high end with the share is about $6.4k, not $3.5k. (e) Stretch "up to about $9k total" contains R-model RL for the 2B alone ($1.6k-6.4k), the MOPD A/B (82-640 GPU-h per seed, DR), QAD for both tiers (≤ $750) and a **9B tier priced nowhere**. | Rebuild §10 bottom-up from §4.1 at one planning price, with D-model and R-model columns (see "Corrected arithmetic"). Either raise Main to about $2.5k-12k for both models (low end: SFT only on the 4B), or (recommended) **scope Main to the 2B**: $2.0k-5.3k on the D model, with the cap re-set after the pilot measures step time. Fund the 4B as its own tier after the 2B certifies. Price the 9B tier or remove it from Stretch. |
| M1 | major | §4.1 header, §10 "Prices to re-check" | **The price band mixes an A100 hourly price with H100-denominated hours,** so the low end cannot be reached on the provider the digests recommend. | Verified 2026-12-15: HF Jobs has no H100; `a100-large` $2.50, `h200` $5.00. FT's corrected figures give the same 2B job at $690-1,270 on an A100 against $435-800 on an H200, and SFT at 19 h on an A100 against about 6 h on an H100. | Plan at **about $5 per H100-equivalent hour on HF Jobs**, or name a marketplace H100 and re-check its price. Never train on A100s. Use `l4x1` ($0.80) for debugging and batch-1 GGUF evaluation, `h200` for training and batched generation, and benchmark `rtx-pro-6000` (96 GB, $2.75) in the pilot. Mark the HF prices **confirmed 2026-12-15**. Always set `timeout` (default 30 min) and `scheduling_timeout`, and put a spending limit on the account. |
| M2 | major | §1.3, §4.1 S1/S10, §10 | **Comparator inference is budgeted at about a tenth of what the cost digest says,** and the 20B claim's apparatus sits on the ship path. | S1: 10-30 GPU-h. BC fact 56, O4 and ledger #1: comparators about 100-300 GPU-h, LoRA comparator 50-200. The §1.3 list: A0 × 3 efforts × tool on/off; A1 × k ∈ {0, 8, 32}; A2 × 3 seeds; four 20-35B models; four small peers; B0. A same-harness comparator through a batch-1 llama.cpp sidecar is slow. | Split the **ship path** from the **claim path.** Ship path: B0 on owner hardware ($0), plus A0 (medium effort only) on the 400-600-item pilot slice, on one `l40sx1`. Claim path: a separate optional **Claim tier** (about $0.75k-2.5k) after the first release, limited to `gpt-oss-20b` A0/A1/A2 unless a public claim names other models. |
| M3 | major | §4.1 S5, §10 G1, §13 K3 | **The largest uncertain spend (Main RL) is sized on the optimistic cost model and has no re-budget gate. Its expected gain is at or below what the suite can detect.** | RL after SFT: +1 to +5 [BC]; DR median about +4. DR fact 44: at n = 1,000 paired items the minimum detectable effect is 2.8-4.0 points. The D and R cost models differ by 3-8× (DR §3.8). G1's RL smoke is LoRA GRPO from the **untuned base**, which does not predict post-SFT gains (ToolRL: SFT400 + GRPO 40.93 against cold-start GRPO 46.20 at 1.5B [FT]). | After the pilot, **re-price Main from the measured step time** and record a go/no-go on RL in its own right. Run RL only if post-SFT error analysis puts a stated share of failures in RL-fixable classes **and** the projected gain is at least the suite's minimum detectable effect; otherwise run SFT plus clean-up. Run one seed first, and a second only if the first shows a gain of at least the MDE. Split G1 into three separate decisions: SFT decides Main, the RL smoke decides RL, the teacher gap decides OPD. A failed RL smoke should shrink Main, not stop it. |
| M4 | major | §11 Roadmap, §0 "Not included" | **Phase A at 6-10 weeks contradicts the digests' own engineering estimates, and no phase builds the product UI.** | TR ledger: semantic validation and grammar 4-8 eng-weeks; slots and digit scan 1-2; preview, confirm and undo journal 3-6; injection isolation 3-5. DM ledger: closed tool surface 2-4; fast path 1-2; sanity checks 1-2. Total 15-29 eng-weeks **before** the sidecar, datagen, rl-env, sakura-eval ("3+ weeks", FT), streaming NetGuard, the Vulkan variant and the §5.5 engine work. Phase E's desktop e2e and beta need six surfaces, a download and consent card, a Settings section, About and the model card, provenance views and the kill switch; none is scheduled. The repo's own 1.0 lanes needed 3-5 review rounds each (this session's task list). Agents write fast, but owner review is serial. | Add **Phase U** (surface UI, download and consent, Settings, About and model card, kill switch) with an estimate. Re-estimate full-scope Phase A at about 12-20 weeks, or cut it to a one-surface slice (M6). State the earliest **full-scope** release as about 6-9 months after 1.0 (judgement) and a **one-surface** release as about 2-3 months. Add 2-4 weeks of buffer per training phase for first-time pipelines. |
| M5 | major | §0 G0, §11 Phase A, "Now" list | **The speed bench that decides the tier map is placed at the end of Phase A, after 6-10 weeks of building.** It needs no app code and no GPU, and could run this week. | FR D44: a 2-3-day bench with `llama-bench` or `emp-infer bench`, "before any training spend". It changes Phase A's scope: if T0 fails (K1) the CPU agent tier, and much of the 2B's purpose, drops away. The 1.0 constraint covers code seams, and a bench outside the repo is not one. | Split G0. **G0a (now):** stock `llama-bench` on borrowed machines; Qwen3.5-2B/4B GGUFs at Q4_0, Q4_K_M, Q5_K_M and Q6_K; prefill, decode and RSS; about 3 days, $0. **G0b (later):** the untuned bake-off on the real schemas, once the harness exists. Re-scope Phase A after G0a. |
| M6 | major | §10, §11 | **No cheap vertical slice.** The plan is breadth-first (F1-F9, 13 categories, two tiers, 20B comparators), so the first proven win waits for all of Phase A and roughly $2-4k. | The critic digests rank the plain-language filter first ("offline ground truth is easy"). One SFT run is cheap: about 6 H100-h for the full 542M tokens (FT), so a filter-only slice is a few GPU-hours plus traces. | Add **Phase S (first slice)** before full Phase A: a deterministic filter parser, shippable in 1.x as a non-AI feature; FilterSpec grammar plus `validate_strict`; datagen for F4 only; 400-600 human-written filter requests; B0 on the owner's laptop ($0); one 2B SFT run (about 5-20 GPU-h with traces, **≤ $150**); a Q4 GGUF; certification at ≤ 1% shown error on the human set. This proves the whole pipeline and earns the name honestly ("actually trained"). Expand family by family only after it passes. |
| M7 | major | §10 G2 vs §11 Phases C-E | **The 4B spend comes before any surface certifies.** §10 says G2 (two surfaces certified) comes "before the 4B spend"; §11 makes G2 the exit of Phase D (the 4B) and puts certification in Phase E. | Text of §10 and §11. The 4B is the second-largest spend. | Reorder: 2B Main → certify 2B surfaces on T0/T1, and on T2 running the 2B → private beta → G2 → then the 4B. Ship the 2B on every tier first (it fits 6 GB easily). Bring in the 4B with the multi-step change-set surface, which the 2B probably cannot carry (P 0.2-0.4 for G3). |
| M8 | major | §10, §13 K10 | **No allowance for failed or debug runs, and a weak stop rule.** K10 stops only at 1.5× a tier's cap, and only when the gate has also failed. | New pipelines run on rented GPUs: a Rust env inside TRL RL, QAD with STE in exact GGUF formats, GGUF conversion of a fine-tuned hybrid with the MTP head dropped, LiNeS merges. Contingency is folded into "$1.5k-3.5k" with no figure. | **Debug every pipeline end to end on Qwen3.5-0.8B** (same tokenizer and architecture) on an `l4x1` before any 2B/4B run on an H200. Add an explicit 30-40% failed-run line (judgement). Put a spending limit on the account, a cost ceiling and timeout on every run, and burn reviews at 50% and 80%. Set K10 to 1.0× the cap, with a written re-approval to go beyond it. |
| M9 | major | §8.3, §9.7 | **The recurring cost of re-certification is not estimated.** Every weights, quantisation, template or runtime change, and every `llama-cpp-2` bump, re-runs the suite and re-certifies every threshold on every shipped file. | §8.3: 4,000-8,000 labelled items per feature per configuration. With 4 model-backed surfaces that is 16k-32k items. On T0 at about 5-28 s per item (200-600-token tail at 31-63 tok/s prefill, plus 30-120 tokens at about 13 tok/s; my arithmetic) it takes **about 22-250 machine-hours per T0 file**, plus T1-T3. A solo owner shipping a llama.cpp security fix cannot wait 1-10 days on each. | Estimate the cost per update in machine-days and owner-hours. Automate a reference-machine runner. Use sequential testing to stop early. Set a model-update cadence (for example quarterly), plus an emergency path for runtime security fixes: a re-run of the frozen suite with a no-regression check on a fixed subset. |
| m1 | minor | §0 "Decisions needed from you now" | Asking for the **budget tier** now is premature. The Main figure is only meaningful after the pilot measures step time and MFU. | §10 "Prices to re-check"; DR's 3-8× gap between cost models. | Ask now for: G0a, the Phase S slice (≤ $150), the Pilot cap, the people and hardware budget, and the provider account with a spending limit. Decide Main at G1 with re-priced figures. |
| m2 | minor | §3, §10, §0 | **The gate names collide.** G1/G2/G3 are capability gates in §3 (valid calls, single action, multi-step) and budget gates in §10. §10's G2 contains "(G1, G10-G13…)", meaning the §3 G1. That is a governance risk when money depends on the names. | Text. | Rename the budget gates (for example PG0-PG3, or "Go/No-go 1"). |
| m3 | minor | §10 prices, §4.3 | "$23 per billion tokens" assumes an H100 at $2.50 and 35% MFU. On HF Jobs ($5 H200) it is about $46 per billion tokens if the H200 runs at H100 speed. Gated DeltaNet MFU is unknown, and the fail-closed "train unpacked" fallback adds padding. All of this is small in absolute terms, since SFT is about 6 H100-h. | BC fact 55; FT §2.2; the plan's packing preflight. | Restate it at the chosen provider's price. Batch by length if training unpacked. Measure MFU in the pilot. |
| m4 | minor | §4.1 S2, §10 Pilot | The pilot is broad for a small budget. The teacher-gap probe uses 6 pairs (including the 27B and MiniCPM5-15B-A2.5B), and Bolt-E4B is a baseline. | DR: teacher-gap probe 18-91 GPU-h. | Cut it to 1-2 pairs (2B ← 9B, and optionally a same-size RL-trained teacher). Drop Bolt and MiniCPM unless the §2.1 switch rule fires. This saves about $50-300. |
| m5 | minor | not covered | **Hosting and storage have no line item.** Distribution choice also carries a policy decision. | HF private storage $18/TB/month; egress included (2026-12-15). Checkpoints (2B full state about 31 GB each, EMA/LAWA, α sweeps, seeds, two tiers) reach about 0.5-2 TB, roughly $9-36/month. A public HF repo gives free download egress but makes the weights public, against data-math's "app-only first release" default. | Add a storage line. Decide public repo vs own mirror. A public repo needs the model card and licence notices ready at release. |
| m6 | minor | §11 Phase E | The "private beta" has no source of users and no evidence rule. There is no telemetry, so beta evidence is local or self-reported. | SPEC no-telemetry rule (via the plan); critic digests on self-report. | Name the beta group (the owner plus N volunteers), how long it runs, and what counts: invariant violations reported by hand, or local logs the user chooses to export. |
| m7 | minor | §11 "Now, without a GPU" | The "now" list holds documents only. | See M5 and M6. | Add, with no change to 1.0 code: **G0a** with `llama-bench`; an HF account with a spending limit and a **$5 smoke** (50 TRL SFT steps on the 0.8B on `l4x1`, plus the packing and FLA-kernel equality preflight); writing the 400-600 filter items; the design of the deterministic filter parser; the licence reads already listed. |

---

## What a solo owner plus coding agents can realistically deliver, in order

This is judgement, based on the plan's and digests' own figures.

| Order | When | Work | GPU cash | Exit |
|---|---|---|---|---|
| 0 | **Now**, while 1.0 finishes (repo HEAD on 2026-12-15 is still a fix-round-5 WIP) | G0a speed bench with stock `llama-bench`; HF account with a spending limit; $5 pipeline smoke on the 0.8B; licence reads; pre-registration draft; brief for the filter test items | about $5-20 | Tier map decided by measurement |
| 1 | 1.0 + 0-6 weeks | No-regret engine work that helps users without AI (mixed-currency aggregate bug, truncation flags, `compile_strict`, `validate_strict`, undo journal); deterministic filter parser shipped in 1.x | $0 | Ships as ordinary 1.x features |
| 2 | 1.0 + 3-10 weeks | Phase S: minimal CPU sidecar, filter grammar and validator, F4 datagen, filter-only eval, 400-600 human filter items, B0, **one 2B SFT run** | ≤ $150 | First proven, certified win on one surface, or a cheap no-go |
| 3 | 1.0 + 2-4 months | Pilot (re-scoped), then formula and category families, then Main-2B. RL only if M3's rule says so | $0.3k-0.85k pilot; $2.0k-5.3k Main-2B (D model) | Two or three single-step surfaces certified on the 2B; private beta |
| 4 | 1.0 + 5-9 months | The 4B plus the multi-step change-set surface; UI polish; re-certification automation | $0.3k-0.6k (SFT only) to $2.5k-6.8k (with RL) | Change sets on T2/T3 |
| 5 | Optional, later | The Claim tier: A0/A1/A2 against `gpt-oss-20b`, 1,200-1,800 human items, external reproduction | $0.75k-2.5k plus people | The pre-registered comparative claim |

**Cheapest path to a first proven win:** steps 0-2. That is under $200 of GPU, about 6-10 weeks of agent-assisted
engineering, and 400-600 human filter items. It tests every link: generator → teacher traces → SFT → GGUF → Rust
harness → certification on the shipped file. It satisfies the owner's "actually train it" and "prove it before
production" on a surface where wrong output is cheap to catch.

## Where the budget will overrun (ranked)

1. **RL step time.** The D and R cost models differ by 3-8×, and Main uses the D model (M3).
2. **RL seeds** are counted once (B2b).
3. **The 4B** is costed for a smaller recipe than the one Phase D runs (B2c).
4. **A100 price against H100 hours** (M1).
5. **Comparator inference** is about 10× under BC's estimate (M2).
6. **Failed and debug runs** have no line (M8).
7. **People and hardware** are not priced at all (B1).
8. **Repeated re-certification** after every runtime bump (M9).

## Owner asks touched by this review

- **"Can't make it into production until it is verifiable and proven"** (ask 1). The gates do this, but the proof
  costs the human-item budget in B1. Without that budget, the certification falls back on generated items, which the
  plan itself says overstate accuracy by about 25 points.
- **"I guess you can start developing it"** (ask 1). The plan defers everything until after 1.0. Steps 0 and 2 above
  let the work start now, or right after 1.0, without touching 1.0 code.
- **"Default 6 GB VRAM or laptops"** (ask 3). Shipping the 2B on every tier first (M7) meets the default sooner and
  for less money. The 4B follows as the upgrade on 6 GB.
