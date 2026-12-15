# Digest: distillation and RL with verifiable rewards (intel track)

Prepared 2026-12-15 for the lead architect. Inputs: `research/intel/distillation.md` and `research/intel/rl-verifiable.md`, each read in full (body, Fact-check, Gap-fill). Precedence: **Gap-fill > Fact-check > body**. Nothing here was trained or measured by us.

**Keys.**
- `D:n` = line n of `distillation.md`; `R:n` = line n of `rl-verifiable.md`.
- Tags: [AR] authors report; [vendor] a vendor about its own model; [IR] independently reproduced; [OD] our arithmetic; [UV] unverified.
- Status: **confirmed**, **corrected** (substance holds, number or framing changed), **refuted** (does not hold as used), **unverified**.
- Section 5.3 compares with other intel tracks, read only at the level of their bottom lines.

---

## 1. Bottom line

1. **Where the gains are.** After base choice, the two post-training levers are distillation and RL with verifiable rewards (RLVR). For a vendor-post-trained 2B student (Qwen3.5-2B, MiniCPM5-2B), neither has much headroom on general benchmarks. The measurable gains are inside the app's own harness, where the Rust engines give exact, unlimited, licence-clean verifiers (R:376-401).
2. **Corrected training shape.** Both gap-fills and the sota-recipes track agree on this sequence:
   1. harness SFT on engine-verified trajectories;
   2. per-domain RL specialists trained on checker rewards from that SFT checkpoint;
   3. a multi-teacher on-policy distillation (OPD) merge into one student;
   4. quantisation-aware distillation (QAD) into the exact shipped GGUF format;
   5. a calibration gate run on the GGUF.

   Plain OPD from a larger same-family teacher now runs only if a one-day teacher-gap pilot passes (D:1105-1122). A larger teacher from the same pipeline has little to teach a vendor-distilled student, while a same-size RL'd teacher recovers more than 80% of the gap (2604.13016, D:1098).
3. **Planning gains, in-harness [OD].**
   - SFT: +15 to +35 over the off-the-shelf base.
   - RL on top: +2 to +9 on region-disjoint holdouts (median about +4), and up to about +10 in-distribution.
   - QAD: recovers about 60-90% of the Q4 loss, i.e. +2 to +6 on the shipped file.
   - General benchmarks: about 0 to +5 at best.
4. **Two widely cited beliefs were weakened by the fact-checks.**
   - "OPD is 10× cheaper than RL" comes from one 8B ablation that excludes teacher cost.
   - "RL never expands pass@k" is disputed. RL expands where the base is weak, and our harness tasks are exactly where the base is weak.
5. **Small-model RL results are fragile.** An independent re-evaluation kept between 15% and 100% of claimed AIME gains; only ProRL's 16k-H100-hour run fully reproduced (R:1475-1483). Spurious rewards "work" on Qwen bases. So every RL claim needs:
   - our own held-out generators;
   - a random-reward control;
   - paired tests on at least 1,000 tasks per family;
   - at least 2 training seeds when the effect is under 5 points.
6. **Calibration is the product-critical risk.**
   - OPD and self-distillation with privileged context make students overconfident.
   - Quantisation amplifies existing failure modes up to 2.5×.
   - Success-only GRPO cut irrelevance detection by 26 points at 1.5B.

   So act/ask/abstain decisions take student-grounded targets. Every weight-changing stage passes a gate backed by an abstain suite of at least 456 items.
7. **Thinking budgets.** Hardware makes the inline tier non-thinking and limits the agent tier to about 256 thinking tokens per turn on CPU. At 12-18 tok/s, a 32k-token trace takes 30-46 minutes.
8. **Can a 1-2B model beat 20B-class models?**
   - **No** on raw intelligence, knowledge (8-12× fewer fact-bits) or competition maths at matched compute.
   - **The target:** beat zero-shot or schema-prompted gpt-oss-20b on in-app task success through the same harness. This is plausible but untested.
   - **Stretch:** come within 3 points (non-inferior) of a gpt-oss-20b LoRA-tuned on the same data. Possible, not expected.
   - Either result comes at about 1/13 of the weight memory, on 8 GB machines where the 20B cannot run.
9. **Cost.** Pilots plus core, with 2 RL seeds, is about **330-1,750 GPU-h, roughly $0.8k-8.8k** [OD; prices UV].
   - The files' two RL cost models disagree by 3-8×, so the first spend (about $75-515) should go on pilots that measure step time and the teacher gap.
   - Not recommended: ProRL-scale RL (about $80k) and logit-KD mid-training ($11k-36k).
10. **No 1.0 groundwork is needed.** The RL harness will later need small public constructors in emp-store and emp-sheets. That is a post-1.0 change for the owner to approve (R:396-401).

---

## 2. Key facts and numbers

| # | Fact (value) | Setting | Source | Status |
|---|---|---|---|---|
| 1 | **Qwen3-8B, OPD vs RL** from the same SFT start (AIME'24 55.0). AIME'24: **74.4 vs 67.6**. AIME'25: 65.5 vs 55.5. pass@64 AIME'24: 93.3 vs 90.0. GPU-h: **1,800 vs 17,920** | thinking; 32-38.9k tokens; 64 samples | 2505.09388 T21; D:96-103, D:761, R:977 | confirmed. One 8B ablation; teacher (4-30× larger) cost excluded; not reproduced |
| 2 | **OPD pass@n ceiling:** OPD never lifted a small student's p@1 above its starting p@n (27 of 27 cases) | pretrained-only base students; 7,168-token rollouts | 2609.37326 T1; D:762 | confirmed (single paper) |
| 3 | **Thinking vs non-thinking at 1.7B** (absolute p@1): non-thinking OPD 0.440, thinking 0.392. At 4B, thinking wins (0.651 vs 0.549). The "0.739 vs 0.458 of teacher" figures compare shares of different teachers | 3-benchmark mean | D:763 | corrected (framing) |
| 4 | **Teacher size.** Student error tracks teacher error almost 1:1 (ζ 0.952). The benefit of teacher size saturates at the student's own size (β −0.267) | Qwen2.5 0.5-14B; math only | 2609.32722; D:764 | confirmed, with collinearity caveat |
| 5 | **Teacher type.** A same-size RL'd teacher recovers >80% of the gap; a same-pipeline 7B teacher fails. A rise in top-k overlap (72% → >91%) predicts success at step 0 | math | 2604.13016 v2; D:1093-1103 | AR (some numbers only in figures) |
| 6 | **Direct-OPD:** Qwen3-1.7B AIME'24 48.3 → 58.3 for 32 A100-h. Excluded: the teacher's 11,520 A800-h RL run, so the transfer is 0.28% of total compute | RL-delta transfer from a weak teacher | 2607.05394; R:978 | corrected (not a replication of Qwen3 OPD) |
| 7 | **Knowledge capacity:** about 2 bit/param at 1,000 exposures per fact (about 1 at 100). int4 PTQ cuts it by more than 2× | synthetic | 2404.05405 R8-9; D:766, R:994 | corrected. "0.7 bit/param" is disputed (§5.2) |
| 8 | **Knowledge ratio, 2B vs gpt-oss-20b** (like-for-like, MoE-corrected): **8.0-10.5×** (D) or **8.6-11.8×** (R). Earlier bodies said 30× and 11× | 2 bit/param | D:767, R:993 | corrected |
| 9 | **gpt-oss-20b:** 20.9B total / 3.61B active; MXFP4; 13.74 GB. At low / medium / high effort: AIME25 no tools 37.1 / 72.1 / 91.7; with tools 57.5 / 90.4 / 98.7; GPQA-D 56.8 / 66.0 / 71.5; HLE 4.2 / 7.0 / 10.9. SimpleQA 0.067 (Table 9, not Table 3) | — | 2508.10925; D:768, R:979-980 | confirmed; citation corrected |
| 10 | **Tool gain for gpt-oss-20b, AIME25:** +7.0 at high effort, **+18.3 at medium, +20.4 at low** | — | D:769 | corrected. Strengthens the delegation design |
| 11 | **MiniCPM5-2B** AIME25 86.5; GPQA-D 70.2 (Artificial Analysis); BFCL v4 66.6 vs Qwen3.5-4B 56.8 | max thinking | HF card; D:209, D:770 | vendor. Independent SynthDCB: 8.70 vs Qwen3.5-4B 34.67 (D:407) |
| 12 | **MiniCPM5 recipe:** 400B-token SFT → 16 RL experts branched from the SFT checkpoint → full-vocab OPD merge. SFT → final: +10.96 reasoning, +6.96 agentic; BFCLv4 55.4 → 66.59; AIME25 66.46 → 86.46. A pre-RL `MiniCPM5-2B-SFT` checkpoint is public (Apache-2.0) | internal evaluation | HF cards; D:1047, D:1080-1081 | vendor; SFT tokenizer hash [UV] |
| 13 | **Qwen3-1.7B, thinking vs non-thinking:** AIME'24 48.3 vs **13.4**; AIME'25 36.8 vs 9.8; BFCL v3 56.6 vs 52.2 | 64 samples; ≤38,912 tokens | 2505.09388 T19/20; D:772 | confirmed |
| 14 | **Long CoT and large teachers at small sizes.** 1.5B: long-CoT −7.1; large teacher −0.8 (noise). 3B: Mix-Long (about 1:4) 45.9 vs short 43.4 vs long 40.3 | 7.5k prompts | 2502.12143 T1-3; D:773 | corrected (citation; Mix-Large is 72B + 3B data) |
| 15 | **Lightning (offline) OPD**, 4B ← 8B, AIME'24: SFT 56.7 → online OPD 65.4 → Lightning 68.1. Cost: online OPD 72 / 120 GPU-h (4B / 8B), Lightning 20 / 30 | 150 steps; ≤4,096 tokens | 2604.13010; D:776, D:1134-1141 | confirmed |
| 16 | **Real cost of online OPD:** 4.4-12.1× ideal FLOPs. Lightning: 1.1-3.4×. Qwen3's figure: 4.2× | response length unreported | D:1143-1166 | OD; corrects F.4's "10× cheaper" |
| 17 | **Teacher logits** cost 4.1-5.2× a plain SFT token (body said "roughly double") | 27B → 2B | D:775 | refuted (body) |
| 18 | **SOD** (step-wise OPD for tools): +18.5% (1.7B) / +20.9% (0.6B) relative over vanilla OPD. At 0.6B, neither SFT nor GRPO beat the untouched model | Qwen3-4B+GRPO teacher | 2605.07725; D:777 | confirmed (single paper) |
| 19 | **QAD into exact llama.cpp Q4_0** (LFM3-1.7B): BF16 81.8, PTQ 77.9, QAD 80.4. Closes **64%** of the average loss and **91%** of the structured-output loss | 20B tokens; KL to BF16 self | 2612.00514 T28; D:999 | AR (only source for this exact format) |
| 20 | **QAD on agents** (Qwen3.5-4B, average): BF16 61.68, GPTQ 54.22, on-policy QAD 58.59, SteerDistill 60.95 (90% of the loss recovered) | W4 g64; 5 agent benchmarks | 2611.13410; D:1000 | AR, single paper |
| 21 | **Quantisation and failure modes:** the aggregate score stays flat, but existing failure modes grow up to 2.5× (tool-name hallucination +17.6 pp) | τ²-bench, INT4 | 2607.27275; D:1001 | AR |
| 22 | **CaOPD**, Qwen3-8B Tool Use: SDFT 67.6 / ECE 0.321 → 70.6 / 0.228; SDPO 66.2 / 0.298 → 70.9 / 0.133; needs K ≥ 8. Calibrating through the RL reward (RLCR / CAR) costs 8.7-12.9 points | self-distillation only | 2604.16830; D:1179-1199 | AR, not reproduced |
| 23 | **Privileged-context self-distillation** cuts out-of-distribution reasoning by up to 40%. OPSD at 1.7B: +5.4 (about 1 SE); forward KL beats reverse KL | 1.7-8B | 2603.24472; 2601.18734; D:1202-1218 | AR |
| 24 | **Gate size:** ±2 points on a 5% false-action rate needs **n = 456** abstain items | binomial | D:1250-1253 | OD |
| 25 | **LoRA Land:** a fine-tuned 7B beats a fine-tuned 2B on **29 of 31** tasks | 310 LoRA models | 2405.00732; D:1289 | AR |
| 26 | **gpt-oss-20b deployability:** 13.74 GB; does not fit 8 GB; needs expert offload on 6 GB VRAM; decodes 1.8-2.4× slower than a 2B Q4_0 (1.06 GB). A LoRA run on harness data costs 3-30 H100-h per seed | — | D:1264-1283 | OD / AR |
| 27 | **Same-family tokenizers are byte-identical** from student to teacher. Qwen3.5 0.8B to 397B: `5f9e4d49…`. MiniCPM5 1B to 15B-A2.5B: `ec0bf9a3…`. Qwen3.8-27B differs by 1,338 B | HF API 2026-12-15 | D:305-317, D:782 | confirmed [IR] |
| 28 | **DAPO ablation**, AIME'24: 30 → 36 → 38 → 41 → 42 → **50**. Dynamic sampling contributes +8 | 32B; 1 run per row | 2503.14476; R:989 | confirmed |
| 29 | **ScaleRL:** CISPO / GSPO raise the RL *asymptote* over DAPO, and so does a larger model | >400k GPU-h | 2510.13786 Fig 5a; R:991 | corrected (body: "mostly efficiency") |
| 30 | **Spurious rewards,** Qwen2.5-Math-7B MATH-500: random +21.4, incorrect labels +24.1, ground truth +29.1. Mostly absent on Llama3 / OLMo2 | — | 2506.10947; R:988 | confirmed |
| 31 | **ToolRL irrelevance, raw → GRPO cold start:** 1.5B 82.49 → 56.44 (**−26.05**); 3B 56.01 → 84.85; 7B 62.66 → 76.68. SFT400 at 3B: 8.11 | BFCL v3 | 2504.13958 T1; R:986, R:1011-1017 | refuted framing (wrong arms); risk real at 1.5B |
| 32 | **Fortune formula RL vs full SFT:** cold-start SFT + RL **+7.60 / +9.10** (Qwen-7B / Llama-8B): in-distribution +9.30 / +10.44, out-of-distribution +3.35 / +5.75. RL without SFT: +2.51 / −0.88 | greedy; single runs | 2505.23667 v4 T2; R:1340-1350 | AR; v4 text contradicts its tables |
| 33 | **Partial credit for exec-but-wrong** (RL-only, HiTab): 0.0 → 57.98; **0.2 → 72.32**; 0.4 → 70.53 | correct = 1.1 | Fortune T5; R:1363 | AR; untested after SFT |
| 34 | **SLM-SQL 1.5B, BIRD dev:** SFT 54.18 → +RL 61.87 (+7.69) → +voting 67.08. Hidden test: 70.49 vs XiYan-32B 69.03 (diff/SE 0.95, a tie) using **64+8 vs ≤7 samples**. OOD (Spider) RL gain at 1.5B ≈ 0 | work in progress | 2507.22478; R:1407-1451 | AR; 1.5B table cell recomputed |
| 35 | **Sober Look** (share of claimed AIME'24 gain kept): ProRL 100% (reproduced); DeepScaleR 58% (n.s.); STILL-3 57% (n.s.); Open-RS 15%. RL lowers pass@k below the base at every k ≤ 128 | 1.5B; standard harness | 2504.07086 v2 T3; R:1475-1483 | third-party; [R] for ProRL |
| 36 | **JustRL length penalty:** AIME'24 55 → about 50 with the overlong penalty → about 45 with a robust verifier added; entropy 1.3 → 0.55. DLER: −77% length with AIME'24 up 4.6 | single runs | 2512.16649; 2510.15110; R:1519-1536 | AR, confounded |
| 37 | **POLARIS-1.7B** AIME25 53.0 needs >64k tokens at T 1.4: **59-125 min per answer** on the target CPU (not 15-22) | — | R:981-982 | corrected |
| 38 | **GiGPO 1.5B,** ALFWorld: 86.1-86.7 vs GRPO 72.8; prompted GPT-4o 48.0 | trained in-domain vs prompted | 2505.10978; R:983 | confirmed (framing caveat) |
| 39 | **Prove,** BFCL multi-turn gain over the base: +10.2 / +0.9 / +3.7 / +0.1 (median +2.3) | 4-8B | 2606.03892 T6; R:984 | corrected ("+10.2" is the maximum, not typical) |
| 40 | **Finance engines:** `xirr`, `twr`, forecast, budget and tax use `f64`; amortize, debt and goals use `Decimal` | repo grep | R:1002 | corrected (not all decimal) |
| 41 | **Repo verifiers:** 598 Excel-verified TOML cases; about 231 `fspec!` calls (230 unique, not 238); `MAX_FILTER_DEPTH` 3; 24 `FilterOp`; 18 `AggFn`; `catch_unwind` on entry points | emp-sheets / store / finance | R:384-394, R:1001 | confirmed (one count corrected) |
| 42 | **CPU speeds:** decode 12-18 tok/s, prefill 45-90 tok/s. 256 tokens: 14-21 s; 1,024: 57-85 s; 8k: 7.4-11.1 min; 32k: 30-46 min | 4-core laptop, 2B Q4 | D:483-486, D:784, R:782 | arithmetic confirmed; **rates [UV]** |
| 43 | **AIME noise:** 3.3 points per problem; single-sample SE 8-9 points. For multi-sample averages the binomial SE is 5.0-6.2 | 30 problems | D:771, R:1144 | confirmed / corrected |
| 44 | **Paired-test power:** at n = 1,000 the minimum detectable effect is 2.8-4.0 points; at n = 300 it is 5.1-7.2 | McNemar, 80% power | R:1667-1675 | OD |

---

## 3. Recommendations as concrete design decisions

### 3.1 Pipeline (per hardware class: about 2B on CPU laptops, about 4B on 6 GB GPUs)

| Step | Decision | Cost [OD] | Gate |
|---|---|---|---|
| 0 | **Rust harness and evaluation first.** A JSON-lines `emp-rl-env` (reset / step / score), deterministic in (family, seed, difficulty), over the sheets, row, query, finance, doc, store and nlp_dates engines; generators F1-F9 (R:403-520). Evaluation: ≥1,000 tasks per family, plus a **separate ≥456-item abstain suite**, plus a hand-written real-user set. Holdouts are region-disjoint by function family, schema, phrasing and top difficulty | engineering | — |
| 1 | **Baselines** at the shipped quantisation: student bases (B0); gpt-oss-20b zero-shot (A0) and with schema plus in-context examples (A1); the teacher (A3) | inference | — |
| 2 | **Pilots before any SFT spend.** (a) Teacher-gap pilot: 6 pairs drawn from Qwen3.5-2B, MiniCPM5-2B and MiniCPM5-2B-SFT against 9B / 27B / 15B-A2.5B teachers or a same-size RL'd teacher; a step-0 probe plus 50 OPD steps (D:1105-1122). (b) RL T0 smoke: F1 and F4 with LoRA GRPO for 100-150 steps, plus a random-reward control (R:584-602). Measure real step time | 30-103 GPU-h ($75-515) | Teacher: overlap rises, gap recovery ≥ 0.3, retention ≥ −1. RL: holdout +5 points with the CI excluding 0 on ≥1,000 tasks; the control does not improve |
| 3 | **Harness SFT** on checker-passing teacher trajectories, blended with general chat/CoT data; 15-25% abstain cases; non-thinking inline targets; Mix-Long about 1:4 short CoT for the agent tier | 107-179 GPU-h (trace generation plus SFT) | calibration gate (§3.3) |
| 4 | **RL specialists** from the SFT checkpoint: formulas (F1 / F3), queries (F4), finance arguments (F5), document edits (F6), abstain/clarify (F8). Multi-turn store episodes (F7) only after single-turn works. Zero-success curriculum with teacher prefixes. Reward as in §3.2 | 82-224 GPU-h for 4 specialists (D model) or 320-640 (R model), ×2 for seeds | gate, per-channel errors, random-reward control per family |
| 5 | **Merge by multi-teacher OPD** (Lightning / offline where the teacher is fixed), with decision tokens target-replaced (§3.3). Add OPD from a larger teacher only if pilot 2a passed | 1.4-30 GPU-h | gate; general retention |
| 6 | **QAD into the exact shipped format:** Q4_0 linears, Q6_K embedding, Q8_0 activations; forward KL to the BF16 self; STE; LR 1e-5 → 1e-7; start at 0.5-2B tokens. Final 50-150 agent steps on-policy in the harness. Redo after every weight release | 18-72 GPU-h | per-channel Q4 errors ≤ 1.5× BF16; calibration gate |
| 7 | **Fair baseline A2:** gpt-oss-20b LoRA-tuned on exactly the step-3 trajectories, 1 epoch, 3 seeds | 9-90 H100-h | — |
| 8 | **Final paired comparison** of B3 vs A0 / A1 / A2 under the same grammar, checkers, error budget and latency cap. Claims only as in §9 | inference | pre-registered thresholds |

### 3.2 RL reward (R:432-458 as corrected by FC.3 and GF.1)

```
r = gate * (r_task + r_abstain) - p_collateral - p_forbidden - p_provenance        (no p_length term)

gate         1 if the output parses under the tool grammar, passes validate/check/limits and was NOT truncated
             by the tier's hard token cap; else 0
r_task       1 if execution/state match exactly on the original instance AND 3 perturbed instances;
             Decimal paths exact; f64 paths (xirr, twr, forecast, budget, tax) use ~1e-9 relative (1e-6 for xirr)
             only for families with SFT pass rate <10%: exec-fail 0 < exec-wrong ~0.2 < correct 1;
             switch to binary once pass rate > 0.2
r_abstain    answerable:   act-correct +1 | ask/decline 0 | act-wrong -1
             unanswerable: ask/decline +1 | act -c   (c set by the owner's false-action cost ratio)
p_collateral 1.0 for any state change outside the allowed set (snapshot diff)
p_forbidden  1.0 for delete without confirm, undo of user data, network, export
p_provenance 0.5 if user-facing text holds a number no engine or tool output produced (normalise locale/currency/rounding)
```

Hardening rules:
- The checker compares against a snapshot computed from the initial state.
- Undo is forbidden unless the task is "undo".
- Literal-only answers equal to the target are rejected.
- Use no LLM judge and no lenient verifier. JustRL's lenient-verifier arm got worse (R:479-491, R:1545).

### 3.3 Calibration and abstention gate (unifies D:1229-1253 and R:647-656)

**Decision-token targets.** The first act / ask / abstain token gets a **student-grounded target**:
- µ̂ = the Rust-checker pass rate over K = 8 student rollouts;
- the target is "act" if µ̂ ≥ τ;
- τ comes from the owner's cost ratio. At 4:1, τ = 0.8.

Reasoning and argument tokens keep the teacher's distribution. Privileged context is limited to hints (tool name or schema), never the full reference call. Calibration through RL reward shaping (RLCR / CAR) is not the default, because it costs 8.7-12.9 points of capability (fact 22).

**Gate.** It runs on the GGUF after every weight-changing stage. The thresholds are proposals to tune on the pilot.

| Metric | Threshold |
|---|---|
| False-action rate (≥456-item suite) | upper 95% bound ≤ 8%; paired rise ≤ 2 points |
| Unnecessary-abstain rate | ≤ 10%; rise ≤ 3 points |
| ECE of p(act) (15 equal-mass bins) | ≤ 0.10; rise ≤ 0.03 |
| AURC | no regression beyond the bootstrap CI |
| Per-channel errors (tool-name hallucination, schema, wrong argument, premature act, missed abstain) | no channel rises > 1.5× |
| Collateral-damage and provenance-violation rates | no rise |
| General suite (IFEval, short-budget maths, MMLU-Redux slice, When2Call / BFCL irrelevance) | release gate −1 point; early stop at −1.5 (digest reconciliation of D:1121, R:600, R:654) |
| Tokens per solved task | ≤ +20% |

### 3.4 Evaluation protocol (R:1556, R:1576)

**Method.**
- Paired McNemar tests or bootstrap on ≥1,000 tasks per family. The 20B non-inferiority claim needs about 870-1,750 paired items (benchmarks-honesty track).
- Use the shipping GGUF with a pinned llama.cpp build and thread count, and greedy decoding.
- Use ≥2 training seeds when an effect is under 5 points, and 10-30 evaluation runs for sets under 100 items.
- Report evaluation variance and training variance separately, plus the train-to-holdout gap.

**Never count as evidence:**
- spurious or format-only rewards;
- 1-shot Qwen-Math results;
- single-seed AIME deltas under about 10 points;
- runs that failed re-evaluation (Open-RS, STILL-3);
- Fortune's headline text numbers;
- SLM-SQL's 1.5B "All" cell.

### 3.5 Teachers, data and licences

- **Teacher.**
  - Same family and tokenizer, 3-7× the student, and ≥5 points better than the student on the same 512 harness tasks (D:1116).
  - Pairings: Qwen3.5-9B for a 2B student, Qwen3.5-27B for a 4B, MiniCPM5-15B-A2.5B for MiniCPM5.
  - Qwen3.5-397B-A17B only as a hard-case generator; its 20% mix is untested (D:773).
  - Use the same teacher for SFT traces and OPD. Cross-tokenizer methods are not needed.
- **Licences.** Only Apache-2.0 or MIT open-weight teachers. Excluded:
  - closed APIs;
  - CC-BY-NC models (Nemotron-Research-Reasoning, ProRL's release, xLAM-2, most SLM-SQL sizes);
  - GPT-4o-distilled data (Fortune's SFT set);
  - Qwen Community Licence variants;
  - Kimi, MiniMax, Llama and Hunyuan terms.

  Pin revisions and archive the licence text at download.
- **UltraData.**
  - No SFT or SFT-Agent trajectories until their generator models are named.
  - UltraData-RL prompts and answers are usable for general-skill replay. Keep the CC-BY-SA rows apart pending legal review [UV].
- **Packing.** Disable sequence packing on Qwen3.5 (Gated DeltaNet), or confirm the TRL #8499 fix first [UV].

### 3.6 Tiers, thinking and inference

- **Inline:** non-thinking, ≤150 output tokens. RL is optional and short (F1 / F3 / F4 / F9, group size 16); skip it if T0 fails (R:606-626).
- **Agent on CPU:** about 256 thinking tokens per turn, trained with RL. Fortune shows short reasoning helps only *after* RL (+2.91) and hurts zero-shot (−3.11) (R:1366).
- **Agent on GPU:** an A/B up to 512-1,024 tokens.
- **Length control:**
  - a hard cap, where truncation fails the gate;
  - dynamic sampling;
  - entropy and truncation-rate alarms, firing when entropy drops below 50% of its step-0 value.

  The soft overlong penalty is out of the default; it appears only as a DLER-configured A/B arm with 2 seeds (R:1538-1546).
- **Voting:** k = 3 on CPU (the test-time track caps CPU voting at k ≤ 3) and 3-5 on GPU, choosing by engine-result agreement. Only for explicit agent actions, never for ghost text.
- **Shipping:** one merged checkpoint per tier, with no runtime LoRA adapters (merging-adapters track; supersedes D:511-514). If measured CPU latency requires it, the CPU inline model may be a separate 0.8B same-family sibling.

### 3.7 RL algorithm defaults

- **Loss:** CISPO (or GSPO), token-level, with DAPO dynamic sampling and overlong *filtering*. Clip-Higher (0.2 / 0.28, up to 0.4) is a fallback.
- **KL:** β = 0 with checkpoint gates. Raise it to 0.001-0.01 only if the forgetting gate fails (R:97-103).
- **Prompts:** filter to a 10-90% SFT pass rate, with a per-family curriculum on the current pass rate.
- **Multi-turn:** mask tool-output tokens, filter void and low-variance turns, and grow the horizon from 2 to 10 turns.
- **Frameworks:** TRL first; verl / verl-agent if multi-turn stability or throughput forces a switch. LoRA RL for iteration only; full fine-tuning of a 2B fits one 80 GB GPU.
- **Grammar:** train unconstrained with the gate and constrain at inference. If format failures stay above 1% after SFT, constrain only the JSON skeleton (R:460-477).

### 3.8 Budget envelope [OD, this digest; GPU price $2.50-5.00/h UV]

| Phase | GPU-h | Cost |
|---|---|---|
| Pilots (teacher gap 18-91; RL T0 about 12) | 30-103 | $75-515 |
| Core, D cost model, 2 RL seeds (91 + 16 + 164 + 1.4 + 18 + 9) | about 300 | about $750 |
| Core, R cost model, 2 RL seeds (152 + 27 + 1,280 + 30 + 72 + 90) | about 1,650 | about $8,250 |
| **Total** | **about 330-1,750** | **about $0.8k-8.8k** |
| Reference: D Tier M / R Tier T2 | 972-1,622 / about 960 | $2.4k-8.1k / about $4.8k |
| Not recommended: D Tier L / R T3 (ProRL-scale) | 4,293-7,157 / about 16,000 | $10.7k-35.8k / about $80k |

Engineering time for the harness is excluded and is the real critical path.

---

## 4. Corrections and overclaims removed

### 4.1 Distillation file (F.1 / F.3 / G.0)

- **Teacher-logit cost:** "roughly double" → 4.1-5.2× (D:775).
- **"RL never expands pass@k"** → disputed; RL expands the boundary where the base is weak (D:781, D:1041-1060).
- **2606.24747 was misread three ways (D:780):**
  - "LoRA 0.76 vs KD 0.63" is not in the paper; blended-CoT KD is the strongest method.
  - MMLU ≈82 holds only for unpruned models; at 16% compression it falls to about 25 (random guessing).
  - The "base + LoRA adapters" rationale falls with it.
- **"2B specialist ≥ general 20B: plausibly yes"** → a hypothesis to test. No cited study compares 2B with 20B, and the 20B had no fine-tuning baseline (D:837).
- **OPD gain:** +5 to +15 → +3 to +10 (F.5) → **+0 to +8, conditional** (G.8). The basis was pretrained-only students (D:783).
- **Knowledge gap:** 30× → 8.0-10.5×; the int4 haircut had been applied to one side only (D:767).
- **"86.5 vs 91.7 is inside seed variance"** → wrong statistic. The binomial SE is 5.0-6.2, so the gap is about 1 SE, and contamination dominates (D:771).
- **Busbridge "≈0 benefit" for logit-KD mid-training** → loss deltas do not map to benchmark deltas (Gemma 2 2B +7.4 where the law predicts −0.013 nats). Skip it on cost grounds (D:774).
- **Teacher-assistant chains and off-policy cold start "negative"** → tested only weak-to-strong. Strong-to-weak is untested, and 2604.13016 *recommends* a cold start (D:765).
- **"Lightning makes OPD about 10× cheaper"** (F.4) → per token, online OPD costs 4.4-12.1× ideal; Lightning is cheap because its runs are short (D:1156-1166).
- **Vendor agentic gains** are in-harness only. They did not transfer to SynthDCB (D:407).

### 4.2 RL file (FC.3 / FC.4 / GF.1)

- **ToolRL "71.34 → 56.44"** compared the wrong arms. Raw → GRPO is −26 at 1.5B but +29 at 3B and +14 at 7B, and SFT can do worse. Abstention becomes a guard metric, not a "+3 to +8" gain (R:1007-1017).
- **Direct-OPD** is not a replication; 99.7% of its cost is the teacher's RL run. **"OPD 10× cheaper"** rests on one 8B ablation (R:978, R:1019-1027).
- **Ledger #1 gain:** "+3 to +15, median +8" → FC: +1 to +10, median +3, based on misreading Fortune's no-SFT arm → GF: **+2 to +9 on holdouts, median about +4** (R:1240-1252).
- **Maths "Partly"** → **no at matched compute.** Untuned Qwen3-1.7B already ties gpt-oss-20b at low effort (36.8 vs 37.1), and POLARIS needs 64-90k tokens, 1-2 h per answer on CPU (R:1030-1039).
- **"Yes, likely" on app tasks** → **plausible, untested (low-medium).** The cited evidence is trained vs prompted (GiGPO), 14B vs 32B (Arctic), non-commercial SFT (xLAM-2) or no RL at all (FLAME) (R:1065-1068).
- **New:** against a domain-tuned 20-32B the answer is **no at matched test-time compute** (SLM-SQL; R:1599).
- **Length control:** the soft overlong penalty is removed from the default, and partial credit drops from 0.5 to about 0.2 (R:1254-1274).
- **ScaleRL "mostly efficiency"** → the choice of loss sets the asymptote, so CISPO / GSPO are the default (R:1052-1058).
- **"Reliably +10 to +20 AIME at 1.5B"** → +8 to +20 only for long runs that were independently re-evaluated (R:1288-1296).
- **"11× fewer fact-bits"** → 8.6-11.8×. **"`rust_decimal` exact"** → `f64` paths need a tolerance. **"No direct formula-RL paper"** → Fortune exists (R:993, R:1002, R:1097).
- **StateAlign** omitted that no-tool hallucination stays at 56.1%. **RHB's** result is a cross-model snapshot, not measured during training (R:985, R:987).

---

## 5. Contradictions

### 5.1 Within each file (resolved by precedence)

| File | Earlier claim | Later claim (wins) |
|---|---|---|
| D | OPD gain +5 to +15 (body), then +3 to +10 (FC) | +0 to +8, conditional (G.8) |
| D | RL "+0 to +8, can be negative" (body) | +5 to +12 over SFT (G.2) |
| D | "OPD about 10× cheaper" (F.4) | 4.4-12.1× ideal for online OPD (G.5) |
| R | Fortune "+2.5 over SFT" (FC) | +7.6 / +9.1 (GF) |
| R | soft overlong penalty as default (body), then A/B (FC) | removed (GF) |

Fortune v4's text and tables also disagree by 2.3-5.0 points (R:1371-1385). Use the tables.

### 5.2 Between the two files

1. **Role of OPD from a larger teacher.**
   - R keeps "OPD from a stronger teacher before RL" at #2, "most of the general gain", even after its gap-fill.
   - D's gap-fill makes it conditional and puts "RL specialists → OPD merge" first.
   - **Follow D.** Its evidence is the full text of 2604.13016. R's own Direct-OPD example uses a same-size RL'd teacher, which supports D.
2. **Stage order.** R runs SFT → OPD → RL. D runs SFT → RL specialists → OPD merge → QAD. No paper measures either order for small-model program synthesis (R:1717). Default to D's vendor-validated order and include an R-order arm in the pilot.
3. **RL gain size.** D: +5 to +12 over SFT, in-harness. R: +2 to +9 over SFT+OPD on disjoint holdouts. Use R's range for held-out claims and D's as the in-distribution upper end.
4. **Agent thinking budget.** D caps it at 512-1,024 tokens (D:536); R at 256 per turn; the test-time track says think on GPU only. **Resolution:** about 256 or 0 on CPU after an A/B; 512-1,024 on GPU.
5. **RL cost.** R's T1 is 320-640 GPU-h for 300 steps (it assumes 100-300 s steps). D's FLOP model gives 20-56 GPU-h per 300-step specialist. That is a 3-8× gap; T0 must measure step time.
6. **Retention thresholds.** −1 point (D:1121, R:600) vs −1.5 (R:654). Abstention: −2 points (R) vs false-action-rate bounds (D). Unified in §3.3.
7. **Calibration method.** R §4.3 offers RLCR. D's G.6 shows it costs −8.7 vs GRPO. Prefer student-grounded decision targets.
8. **int4 "0.7 bit/param".** D's FC treats it as text in 2404.05405 Result 8. R's FC says the text gives only ">2×" and the figure may come from a plot. The architecture-capacity track repeats 0.7. **Unverified.**
9. **Knowledge ratio.** 8.0-10.5× (D) vs 8.6-11.8× (R). Other tracks give 10.5-11.8×. All agree on about 8-12×.
10. **Inline size.** D says 0.8-2B; R 0.3-1.5B; architecture-capacity 0.35-0.8B; merging-adapters 0.8B on CPU. Decide by measured latency.

### 5.3 With other tracks (bottom lines only)

- **merging-adapters:** no runtime LoRA, because a switch costs 11-22 s of prompt re-read on CPU. This contradicts D's §10.1. It also says weight-merging specialists fails at 1-2B; OPD merging is consistent with that, but the two must not be conflated.
- **scaling-math:** forecasts P(beat prompted 20B) = 0.80 at $3k. That is a model output; keep "plausible, untested" until A0-A2 are measured.
- **benchmarks-honesty:** a 2026 2B is close to the 2025-era gpt-oss-20b on GPQA (70.2 vs 71.5), which contradicts R §10's "GPQA: No" built on 2025 Qwen3 numbers. Both agree there is no parity with late-2026 20B models and that the 2B scores need 32-82k tokens.
- **quantization-intelligence:** at Q4_K_M, Qwen3.5-2B loses 13.6% on agentic tasks (Tau2 −25.6) but 4B loses only 1.0%. This strengthens "QAD mandatory" and "4B on GPU".
- **math-reasoning:** untrained tool use lowers pass@1 at 1.5B, and small models break under distractor clauses. This qualifies D's "tools help" claim and argues for distractor training in the generators.
- **test-time-compute:** CPU voting k ≤ 3, against R's 3-5. Use k = 3 on CPU.
- **sota-recipes and data-synthesis:** agree with the pipeline shape and with skipping mid-training for v1.

---

## 6. Risks and open questions

**Risks.**
1. **Thin evidence at our size and task.** None of these has been measured:
   - QAD to Q4_0 on a 2B tool agent;
   - CaOPD with a separate larger teacher;
   - Lightning OPD on multi-turn tools;
   - RL after OPD for program synthesis.
2. **Saturated students.** OPD from a same-pipeline teacher may add about 0. RL's out-of-distribution gain falls toward 0 as the base strengthens (SLM-SQL 1.5B on Spider). Expect the low end of every range.
3. **The MiniCPM5-2B-SFT arm gives up the vendor's RL gains** (+10 to +20 on general benchmarks). General retention must be checked.
4. **Abstention erosion and overconfidence** from four sources: OPD with privileged context, success-only RL (−26 points at 1.5B), success-only SFT, and Q4 amplification (2.5×).
5. **Reward hacking** in multi-turn state (undo, writes to checked cells, prose claims, blanket asking), plus Qwen spurious-reward artefacts.
6. **Generator overfitting:** the model learns the templates rather than the task.
7. **Thinking runaway at 2B.** Small students "fail to learn to stop", and the Qwen3.5-2B card warns of loops.
8. **Evaluation noise.** Hardware alone moves AIME by up to 8 points, and no key paper reports training-seed variance.
9. **Grammar mismatch** between training rollouts and constrained inference; size unknown.
10. **Licence contamination:** CC-BY-NC models, GPT-4o-distilled sets, UltraData provenance, CC-BY-SA rows, R1-derived outputs (terms not re-checked).
11. **Tooling:** TRL #8499; custom-code MoE teachers; LoRA on gpt-oss experts in llama.cpp [UV].
12. **Product:** a confident model may act where the user expected a preview. The preview and undo journal stay regardless of accuracy (R:696-698).

**Open questions** (mostly answered by the pilots):
- per-pair teacher gap;
- real RL step time and per-call harness latency;
- whether about 0.2 partial credit helps after SFT;
- whether formulas beat Python and SQL at 1-2B;
- k = 1 / 3 / 5 voting in wall-clock time on the CPU GGUF;
- whether inline RL pays;
- Qwen3.5 vs MiniCPM5;
- measured decode and prefill speeds (12-18 / 45-90 tok/s are inherited [UV]);
- the Qwen3.8-27B tokenizer diff and the MiniCPM5-2B-SFT tokenizer hash.

---

## 7. Decisions only the owner can make (recommended default in bold)

1. **Ambition.** Replace "beats 20B-class in raw intelligence, including complex maths" with **"beats off-the-shelf gpt-oss-20b on in-app task success through the same harness; non-inferior within 3 points to a 20B tuned on the same data as a stretch; never claim raw intelligence, knowledge or competition maths."**
2. **Budget.** **Approve the pilots ($75-515). Then a go/no-go review. Then core capped at about $9k (330-1,750 GPU-h).** Do not fund ProRL-scale (about $80k) or logit-KD mid-training ($11k-36k).
3. **GPU provider and price.** **Re-price on-demand H100/H200 before the core spend;** the $2.50-5.00/h figures are unverified.
4. **Cost of a false action vs an unnecessary abstain.** This sets τ and the act penalty. **Default 4:1: act only if µ̂ ≥ 0.8.**
5. **Thinking.** **Inline none. Agent on CPU ≤256 tokens per turn after an A/B (0 if no gain). GPU up to 512-1,024.**
6. **Base arms.** **Pilot Qwen3.5-2B, MiniCPM5-2B and MiniCPM5-2B-SFT for CPU, and Qwen3.5-4B for 6 GB GPUs. Choose on harness score plus general retention, both on the Q4 GGUF.**
7. **Data licence policy.** **Apache-2.0 / MIT open-weight teachers only. No closed APIs, CC-BY-NC models or GPT-4o-distilled data. No UltraData SFT trajectories until their generators are named. UltraData-RL prompts allowed, except CC-BY-SA rows pending legal review.**
8. **Fair baseline A2** (LoRA gpt-oss-20b, $8-150 per seed). **Fund it. Without it, no comparative claim.**
9. **Public claims.** **None until A0-A2 have run with pre-registered thresholds. Any wording names the comparator setting, harness, quantisation and hardware.**
10. **1.0 groundwork.** The harness needs public constructors that are currently `#[cfg(test)]` or in `tests/common`. **No 1.0 change; add them post-1.0, agreed with the store and sheets owners.**
11. **Competition-maths RL (stage C).** **Do not run it.**
12. **Tier sizes.** **2B agent on CPU laptops, 4B on 6 GB GPUs. Inline uses the same weights in non-thinking mode, unless CPU latency forces a 0.8B sibling.**

---

## 8. Merged technique ledger (after fact-check and gap-fill)

Gains are [OD] planning estimates for a 1-2B student, in-harness on region-disjoint holdouts at the shipped Q4, unless stated. **Rows are not additive.**

| # | Technique | Expected gain, 1-2B | Evidence after FC/GF | Cost | Tier | Verdict |
|---|---|---|---|---|---|---|
| 1 | Harness-verified trajectory SFT (same-family open teacher, exact Rust checkers, abstain cases, general blend) | +15 to +35 over base; little transfer outside the harness | moderate (2505.17612; vendor BFCL; SynthDCB counter) | 107-179 GPU-h | both | **adopt** |
| 2 | Execution-verified RLVR on F1/F3/F4 with differential testing; binary reward after SFT | +2 to +9 (median about +4); up to about +10 in-distribution | moderate (Fortune 7-8B; SLM-SQL 1.5B; all single runs) | $30-800 | both | **adopt** (after T0 passes) |
| 3 | RL specialists from the SFT checkpoint, merged by multi-teacher OPD | +5 to +12 over SFT (overlaps #2) | moderate (MiniCPM5 [vendor]; 2604.13016; 2606.30406) | 82-640 GPU-h per seed | agent / shared base | **adopt** |
| 4 | QAD into the exact shipped GGUF format, on-policy for the last agent steps | 60-90% of the PTQ loss: +2 to +6 | moderate (LFM3; SteerDistill; 2601.20088); untested on a 2B tool agent | 18-72 GPU-h | both | **adopt (mandatory)** |
| 5 | Student-grounded decision targets (K = 8) plus a GGUF calibration gate | ECE much lower; accuracy 0 to +4.7 | weak-moderate (CaOPD, 8B, self-distillation) | about 0 | both | **adopt (mandatory)** |
| 6 | Anti-hacking hardening plus a random-reward control on Qwen bases | prevents fake gains | strong (2506.10947; RHB −87.7%) | low | both | **adopt** |
| 7 | Evaluation protocol (paired, ≥1,000 per family, ≥456 abstain items, pinned GGUF, ≥2 seeds) | avoids 5-15-point false wins | strong (2504.07086; 2607.27275) | inference | both | **adopt** |
| 8 | Difficulty filtering (10-90%), dynamic sampling, zero-success curriculum with teacher prefixes | DAPO +8 (32B) | strong (single run) | about 0 | both | **adopt** |
| 9 | CISPO/GSPO token-level loss; overlong filtering; hard cap that fails the gate; entropy alarms | higher asymptote; stability | moderate-strong (ScaleRL; DLER; JustRL) | config | both | **adopt** |
| 10 | Ternary abstain/ask/decline reward with F8 pairs, as a guard | keeps irrelevance from falling | mixed (ToolRL size-dependent; TruthRL) | low | both | **adopt** |
| 11 | Graded exec reward (0 / about 0.2 / 1) only for low-pass-rate families | about +14 from a weak start; about 0 after SFT | moderate (Fortune T5, single run) | config | both | **adopt** (A/B after SFT) |
| 12 | Non-thinking / short-CoT targets, Mix-Long about 1:4 | +2.5 at 3B | moderate (2502.12143) | none | both | **adopt** |
| 13 | Teacher 3-7× the student, same family; ≥5-point teacher-gap rule | avoids −0.8 to −3.5 at 0.5-1.5B | moderate | saves compute | both | **adopt** (20% from 397B: pilot) |
| 14 | Lightning (offline) OPD whenever the teacher is fixed | ≈ online quality | moderate; untested multi-turn | 1.1-3.4× vs 4.4-12.1× ideal | both | **adopt** (as the "how") |
| 15 | Plain OPD from a larger same-family teacher | +0 to +8; about 0 if the teacher has nothing new | strong for base students; weak for post-trained ones | low | both | **pilot** (G.4 gate) |
| 16 | SOD step-wise OPD for tool trajectories | +18.5 to +20.9% relative over OPD | moderate (single paper) | low | agent | **pilot** |
| 17 | Short RL-trained thinking (≤256 tokens on CPU, ≤1,024 on GPU) | about +3; negative without RL | weak-moderate (Fortune App. I, 7B) | latency | agent | **pilot** (A/B) |
| 18 | State-checked multi-turn RL (F7) with collateral and forbidden-call penalties, horizon curriculum | +0 to +15 (median about +4) | moderate (GiGPO; Prove median +2.3) | $800-4,800 plus store harness | agent | **pilot** |
| 19 | GiGPO step-level grouping | +8 to +14 over GRPO at 1.5B | moderate (one group) | verl-agent switch | agent | **pilot** |
| 20 | Small-k execution voting (k = 3 on CPU, 3-5 on GPU) for explicit actions | +1 to +4 [D/U]; 5-25 s on CPU | moderate; unmeasured on CPU | runtime | agent | **pilot** |
| 21 | Start from MiniCPM5-2B-SFT (pre-RL) | unknown | weak (one vendor) | pilot arm | both | **pilot** |
| 22 | General-skill RL replay from UltraData-RL prompts | protects general scores | weak (vendor) | low | both | **pilot** (licence decision) |
| 23 | OPSD with hint-level context, forward KL, under #5 | +5.4 at 1.7B (about 1 SE) | weak-moderate; OOD −40% risk | very low | both | **pilot** (low priority) |
| 24 | Negative-sample-weighted updates (NSR) | keeps pass@k diversity | weak-moderate | low | agent | **pilot** (low priority) |
| 25 | LoRA RL (Tina-style) | iteration speed only | weak as gain evidence | very low | both | **adopt for iteration only** |
| 26 | Soft overlong penalty (DLER-configured) | about 0 for short outputs | disputed (+3 / −5) | config | agent | **A/B only** |
| 27 | Rollout DPO between SFT and RL | +6.7 AIME at 3.8B (2 problems) | weak | low | agent | **skip** (v1) |
| 28 | Cross-tokenizer OPD; teacher-assistant chains | not needed / untested at 2B | weak / none | medium | — | **skip** |
| 29 | Logit-KD mid-training | unknown for a vendor-distilled 2B | none for our case | 4-5× SFT per token | — | **skip** (v1) |
| 30 | Training-free teacher memory (AMD) | +3.4 to +27.2 at 4-8B | weak-moderate | CPU prefill cost | GPU agent | **skip** (CPU) |
| 31 | ProRL-scale RL; competition-maths RLVR (POLARIS / JustRL / DeepScaleR) | gains only at 64-90k tokens; about 0 at 256-1k | strong for benchmarks, irrelevant to the product | 16k H100-h | — | **skip** |
| 32 | BroRL, pass@k training, 80/20 tokens, QeRL, weight extrapolation | 0 to +1 | weak | medium | — | **skip** |
| 33 | UltraData SFT trajectories; LIMO/s1 tiny SFT; best-of-N with a PRM | — / negative / prohibitive | provenance unknown / moderate | — | — | **skip** |

---

## 9. Can a 1-2B model beat 20B-class models here? (corrected answer)

**Short answer.**
- **No** on raw intelligence, broad knowledge or competition maths at a product budget.
- **Plausibly yes, but untested,** on the app's own verifiable tasks against an *off-the-shelf* gpt-oss-20b used through the same harness.
- **Not expected** against a gpt-oss-20b fine-tuned on the same data.
- The 2B wins outright only on **deployability**.

| Area | Verdict | Basis |
|---|---|---|
| Raw / general intelligence | **No; never claim it** | Model size raises the RL asymptote (ScaleRL). Matched fine-tuning favours the larger model (LoRA Land 29/31) |
| Broad knowledge | **No** | 8-12× fewer fact-bits like-for-like. gpt-oss-20b itself scores 6.7% on SimpleQA, so the answer is retrieval over the user's workspace at any size |
| Competition maths at a product budget (≤1-4k tokens) | **No** | Qwen3-1.7B non-thinking: AIME'24 13.4, against gpt-oss-20b-low's AIME25 37.1. The untuned 1.7B in thinking mode merely *ties* low effort |
| Competition maths at huge budgets (vendor numbers) | **Close on paper only** | 86.5 vs 91.7 is about 1 binomial SE; vendor-reported; contamination risk; needs 32-82k tokens (30-75+ min per problem on CPU) |
| App maths (formulate, then Rust computes) | **Arithmetic exact by construction**; formulation must be measured | Tools add +7 / +18 / +20 for gpt-oss-20b at high / medium / low effort. Small models stay fragile to distractors |
| App tasks vs zero-shot or schema-prompted gpt-oss-20b, same harness | **Plausible, untested (low-medium): the target** | GiGPO 1.5B in-domain 86.7 vs prompted GPT-4o 48.0; SLM-SQL single-sample 61.87 vs GPT-4o 58.47 (different harnesses) |
| App tasks vs gpt-oss-20b LoRA-tuned on the same trajectories | **Not expected**; within 3 points is a stretch | SLM-SQL ties a tuned 32B only with 72 vs ≤7 generations and trails by 5.14 with one sample; LoRA Land |
| Deployment on default hardware | **2B wins** | 1.06 vs 13.74 GB (about 1/13). The 20B does not fit 8 GB and needs expert offload on 6 GB VRAM. Decode is 1.8-2.4× faster |

**Permitted claims** (D:1316-1319). All require paired tests at shipped quantisation, with the same holdouts, grammar, checkers, error budget and latency cap.
- B3 > A0/A1 with the CI excluding 0 → "beats a general 20B used through our harness".
- B3 within 3 points of A2 (one-sided 95%) → "matches a 20B fine-tuned on the same data, at about 1/13 the weight memory".
- "Smarter than a 20B" or "beats a fine-tuned 20B" → never without data.

**Overclaims removed by the fact-checkers:**
- Maths "close" justified by seed variance (wrong statistic).
- Maths "partly" via POLARIS 53.0 > 37.1 (low effort, which untuned 1.7B already ties; needs 64-90k tokens).
- App tasks "yes, likely / plausibly" (no study with equal tools and tuning).
- Knowledge gaps of 30× and 11× (now 8-12×).
- "+7 from tools" (that is high effort only).
- "Task-specific students keep most quality at 16-37% size" (general knowledge collapses at 16%).
