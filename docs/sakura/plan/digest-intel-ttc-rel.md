# Digest: test-time compute and reliability/calibration (intel track)

Prepared 2026-12-15 for the lead architect from `research/intel/test-time-compute.md` and `research/intel/reliability-calibration.md`, each read in full. Precedence: **Gap-fill > Fact-check > body**. Nothing here was trained, run or measured; hardware numbers are rooflines or estimates unless marked.

**Keys.** `T:n` = line n of `test-time-compute.md`; `R:n` = line n of `reliability-calibration.md`. Tags: [AR] authors report; [V] vendor card (own or competitor); [IR] a second party measured it; [OD] researchers' arithmetic (scripts named in the files); [UV] unverified. Status: **confirmed**, **corrected**, **refuted**, **unverified**. Repo references re-checked read-only today: `crates/emp-sheets/src/dialect/eval.rs:327` (`fn arity`), `crates/emp-sheets/src/lib.rs:58` (`eval_scalar`), `crates/emp-sheets/tests/arity.rs`, `docs/SPEC.md:148` (AI out of scope for v1.0), `docs/SPEC.md:2034` (no telemetry, ever). Cross-track comparisons (§5.2) use only the sibling digests in `plan/`.

---

## 1. Bottom line

1. **Test-time compute adds steps, not knowledge.** At ~2 bit/param a 2B model stores ~4 Gbit vs ~40 Gbit for a 20B (T:21, confirmed). At int4 the synthetic-data result is ~0.7 bit/param, so a Q4 1.7–2B model may hold up to 28.6–33.6× less than a bf16 20B (R:1108, R:1663-1665; upper bound, GPTQ on GPT-2, transfer to GGUF k-quants [UV]). No sampling, thinking or search closes that.
2. **Small models gain most from an external verifier, and this app has a strong one for free: its Rust engines.** Grammar → parse/type → dry-run execute → semantic sanity → execution-equivalence vote → human preview (T:189-202). Engines check validity, not intent; "wrong but valid" is the ceiling (T:204-217).
3. **With grammar on, the cheap levers are smaller than the bodies claimed.** One engine-error repair adds ~+1 to +5 points, not +3 to +15 (T:744, T:871); the evidence is from models ≥15.5B (T:745). Voting at k ≤ 3–4 adds +3 to +8 only where the right answer is the plurality (T:872).
4. **Thinking at 1–2B on default hardware is mostly unaffordable and often harmful.** 512 thinking tokens cost 28–43 s on a 4-core CPU (T:326); vendor maths scores use 32K–82K tokens = 30–114 CPU-minutes per problem (T:755). Thinking mode raised no-tool hallucination 8.65× on Qwen3-4B-2507 (29.4% vs 3.4%, R:1113). Default: non-thinking, grammar-constrained, engine-checked.
5. **Speed levers are smaller on CPU than advertised.** MTP with Qwen3.5's full 248K-vocab head: ~1.15–1.6× at k = 1–2 on a 4-core CPU; k = 3 can be slower than none (T:1159-1169). A draft-vocab-trimmed (`d2t`) MTP head could give ~1.5–2.2× at k = 2, but no such GGUF exists and fine-tuning drops the MTP head (T:1136-1141; feas-models Q23). Roofline only.
6. **"It can't make mistakes" is not achievable; a certified shown-error rate on a subset of requests is.** Per feature and per frozen configuration (weights, GGUF, llama.cpp build, template, sampler, Rust filter version), a Learn-then-Test/CRC gate can certify e.g. ≤1% error among shown suggestions at 95% confidence by staying silent otherwise (R:578-592, R:1641-1646).
7. **Certification is expensive and coverage-limited.** The floor for 1% is 299 shown labelled items with zero errors (R:1106). Simulation: **4,000–8,000 labelled items per feature per configuration** certify 60–85% coverage at base accuracy 0.95 and AUROC ≥0.90; at accuracy 0.85 and AUROC ≤0.85 nothing certifies at 1% at affordable sizes (R:1514-1549). Only engine-gradable features (filter, formula, query) make this affordable.
8. **Restraint must be trained in and protected; quantisation and RL destroy it first.** Trained restraint at 1.5B: tool hallucination 77% → 28% (Hammer, R:1455-1459). Current 0.6–1.7B models sit at 19–24% on BFCL v4, level with Qwen3-32B and Granite-20B (R:1460-1481, IR). That is ~7× the plan's ≤3% target, so the runtime gate and Rust validation carry the promise, not training. Q4 amplified one invented-tool failure 2.5× with a flat aggregate (R:1655).
9. **Injection: architecture is the guarantee; training lowers the base rate.** No egress tools; tainted context produces previews only; plan-then-execute. Meta-SecAlign-style DPO works at 4B (SEP ASR 97.3% → 5.8%, R:1121), but adaptive GCG still succeeds 20.7% (8B) to 47.1% (70B) (R:1719-1722). Its published data is licence-tainted (Alpaca/davinci-003, CC-BY-NC); rebuild it (R:1682-1699).
10. **Evaluation decides everything and comes first.** Maths scores move 5–15 pp with seeds, ≤15 pp with temperature, 2–8 pp with hardware (T:933-938). Qwen-family MATH-500/AMC/AIME-24 scores are contamination-suspect (T:979-995). A 30-item set cannot resolve <~17 pp (T:1017-1025). Our own engine-generated, contamination-free, paired evaluation on the shipped GGUF gates every technique (T:1080-1085).
11. **Beat 20B-class?** Knowledge, maths, multi-turn agents, coverage: **no** (int4 widens the gap). Single-turn tool restraint: **parity** with typical 20–32B open models. Narrow engine-verified in-app tasks vs a **zero-shot** 20B: **plausibly yes, untested**; ~620–780 paired generated items are needed to show a 5 pp edge, and it would not beat a 20B given the same fine-tuning and verifiers (§9).
12. **No 1.0 groundwork is required.** A Rust undo journal (R:781) and Rust formula read-back (R:660) would also help non-AI users; both are owner decisions.

---

## 2. Key facts and numbers

| # | Fact | Value | Setting | Source | Status |
|---|---|---|---|---|---|
| 1 | Knowledge capacity | ~2 bit/param (needs ~1,000 exposures; 1 bit at 100); int8 keeps it; **int4 ≈ 0.7** | Synthetic bios, GPT-2, GPTQ | 2404.05405 R8; T:738, R:1108 | confirmed (AR); GGUF transfer [UV] |
| 2 | Gap vs 20B | 2B 10×; 1.7B 11.8×; **28.6–33.6×** int4 small vs bf16 20B | OD | T:811-813, R:1663-1665 | corrected (upper bound) |
| 3 | Size ladder | Gemma 3 TriviaQA 39.8/65.8/78.2/85.5 at 1/4/12/27B | Tokens 2T–14T, not same recipe | R:109-114, R:1109 | corrected |
| 4 | Qwen3.5-2B vs 27B (thinking) | MMLU-Pro 66.5 vs 86.1; GPQA-D 51.6 vs 85.5; TAU2 48.8 vs 79.0; HMMT-Feb25 22.9 vs 92.0 | Vendor cards | T:425-434, T:739-740 | confirmed [V] |
| 5 | "1B beats 405B" | MATH-500 72.2 vs 71.4 (+4 problems, p≈0.78); **AIME24 10.0 vs 23.3** | TTS N=512 + MATH-trained PRM + 32B extractor vs single CoT | 2502.06703 T3; T:731, T:779-781 | corrected: tie, second model |
| 6 | "7B beats R1 on MATH-500" | 95.2 vs 97.3 | Same table | T:732 | **refuted** |
| 7 | HF reproduction | 1B + 8B PRM: beam@4 ≈ BoN@16; beam@32 ≈ Llama-3.1-8B; MV plateaus ~N=64 | MATH-500 | T:43, T:734 | confirmed (single party) |
| 8 | Same-harness 1.5B vs 20B | Best 1.5B AIME25 **33.0 ± 5.1** vs gpt-oss-20b (medium) **72.7 ± 5.4**; p≈0.0008 | Sober Look, 10 seeds, 32K | 2504.07086 T3-4; T:941-943, T:1041 | confirmed (IR; OD test) |
| 9 | Vendor 2B maths | MiniCPM5-2B AIME25 86.5 vs Qwen3-30B-A3B-Thinking 85.0 = tie (0.45 problem) | Different harnesses, 32K–82K tokens | T:741, T:785 | corrected |
| 10 | Benchmark noise | Seeds 5–15 pp; temperature ≤15; top-p ≤8; hardware 2–8; irreducible 2–5%; DeepScaleR vendor 43.1 vs re-run 37.0 ± 6.6 | Reasoning models | T:933-957 | confirmed (AR/IR) |
| 11 | Contamination | 60%-prefix exact completion: Qwen2.5-Math-7B MATH-500 54.6%, Qwen3-4B-Base 21.8%, AIME25 0.0 | Partial-prompt EM | 2507.10532; T:979-986 | confirmed (AR); Qwen3.5/MiniCPM5 [UV] |
| 12 | MDE, 30 items | ≥17 pp at any K; 12–24 pp at n=60 | Miller, 80% power | 2411.00640; T:1015-1025 | OD |
| 13 | Items for decisions (paired, K=4) | Voting 460–780; L1 on/off 460–2,200; "beats zero-shot 20B" ~620–780 | OD | T:1073-1078 | OD |
| 14 | First-valid-of-k | P = p/(p+w)·(1−(1−p−w)^k), saturates by k=2–4; with grammar (5% invalid) one repair = **+3.3 pts** | OD | T:204-217, T:803-804 | confirmed (OD) |
| 15 | fLaws | Imperfect verifiers cap resampling; optimum often <10 samples | HumanEval+/MBPP+ | 2411.17501; T:743 | confirmed |
| 16 | Self-Debug | Spider +2–3 (+9 hardest), ≤+12 MBPP; most gain in round 1 | **Smallest model 15.5B** | 2304.05128; T:745 | confirmed; not 1–2B evidence |
| 17 | CSC-SQL 3B | 65.28 BIRD needs n=64 + second RL'd 3B; at n=4: 58.15 vs SC 56.76 | | T:747 | corrected |
| 18 | S* 3B | 42.7 vs **zero-shot** GPT-4o-mini 40.9; 16 samples + 2 debug rounds; GPT-4o-mini + S* 61.3 | LCB v2 | T:748 | corrected |
| 19 | FLAME | 60M beats Codex 12B/175B in 10 of 14 settings | **2021 few-shot Codex** | 2301.13779; T:760 | confirmed, dated baseline |
| 20 | ParaThinker | +12.3 (1.5B) vs single path; **+4.3 / +2.0 vs majority vote** | A800 GPU | T:749 | corrected |
| 21 | Adaptive thinking | NoThinking 51.3 vs 28.9 at 700 tokens (**not tested ≤2B**); AdaptThink −53% length, +2.4 pts at 1.5B | 32B / R1-Distill-1.5B | T:757-758 | confirmed (AR) |
| 22 | Early stop | Adaptive-Consistency **up to 7.9×** fewer samples (17 sets); ESC −33.8% MATH; DeepConf −84.7% tokens on **GPT-OSS-120B**, and "head-based confidence has weak correlation with final correctness" | | T:750, T:759 | corrected / confirmed with caveat |
| 23 | RSA (same model) | Qwen3-4B AIME25 73.18 vs budget-matched MV 68.33 (+1.46 problems; population p 0.19–0.56); HMMT +12.55 plausible; LCB +7.09; nothing <4B | N=16,K=4,T=10 | 2509.26626; T:1188-1211 | confirmed (AR), AIME gain n.s. |
| 24 | RSA cost | 27–53 min/problem on 6 GB GPU (ideal batching); tiny N=4,K=2,T=2 at 1K: 3.7–15 min CPU | OD | T:1217-1232 | OD |
| 25 | Kinetics | Batch-4K serving; Limitations exclude local use; batch 1: 14B@8K budget = Qwen3.5-2B@~53K tokens | | 2506.05333; T:1087-1127 | corrected → rejected on device |
| 26 | Hybrid vs dense | KV/token: Qwen3.5-2B 12 KiB (+~18 MB state), MiniCPM5-2B 42 KiB (dense, 2.52B, 1.53 GB Q4, decode 24–46% slower as context grows), Qwen3-1.7B 112 KiB | config.json | T:807-809, T:1243-1265 | confirmed (OD) |
| 27 | Tier throughput (2B Q4) | 4-core CPU prefill 45–90 / decode 12–18 t/s; 1-channel 45/6.9; Apple M ~400/35 [UV]; 6 GB GPU ~2,000/100 [UV] | | T:302-309 | partly UV; see §5.2 #11 |
| 28 | Latency, greedy, cached | Formula/filter 2.1–3.4 s CPU, 0.96 s M, 0.32 s GPU; 8-token inline 0.47–0.93 s CPU | OD | T:311-319 | OD |
| 29 | Thinking cost | 256 tok 14–21 s CPU / 2.6 s GPU; 32,768: 30–46 min CPU; 81,920: 76–114 min CPU, 39 min M, 13.7 min GPU | Decode only | T:321-329, T:755 | corrected |
| 30 | Parallel samples, CPU | B ≤ ~4 about free (B=8: 1.6–2.1×) | Roofline | T:288-296 | **[UV]** |
| 31 | MTP, CPU | Full head 1.15–1.6× (k=1–2), k=3 0.92× low tier; 32K `d2t` ~1.5–2.2× (k=2). LM head = 27–35% of a step | OD; FR-Spec 1B GPU 1.28→1.59× [AR] | T:752, T:1143-1170 | OD [UV α]; d2t in llama.cpp source verified |
| 32 | ngram-mod, CPU | Doc defaults (48–64 drafts) cost 9.8–17.3 decode steps per verify; cap at 3–4 | OD | T:753 | corrected |
| 33 | Integration gap | Spec loop, n-gram drafter, reasoning budget, prompt cache are in llama.cpp `common/`/`server`, not `llama.h` | | T:249-254 | confirmed; crate MTP exposure [UV] |
| 34 | Q4 hurts 2B tool use | Qwen3.5-2B Tau2 61.48 → 35.85; RelyToolBench 23.64 → 11.28 | **Competitor card, reasoning mode** | T:742, R:1127 | card confirmed; unreplicated |
| 35 | Quant amplifies failures | 4-bit: existing invented-tool error 2.5× (+17.6 pts/task), flat aggregate; int4 recalibration cut Gemma-3-4B coverage 80% | τ²-bench; HG-CRC | 2607.27275; 2607.24562; R:1655-1656 | confirmed (AR) |
| 36 | CP floor at 1%, 95% | 299 (0 errors) / 473 / 628 / **1,049 (5)** / 1,693 (10) shown items | Clopper-Pearson | R:509-528, R:1106 | confirmed |
| 37 | Certified coverage (sim) | 1%, s=3: a=0.95/AUROC 0.90 → 44% (N=2k), 60% (4k), 68% (8k); a=0.85/0.90 → 0.2–24%; a=0.85/0.85 → ~0–4% | Binormal LTT, 200 reps | R:1514-1549 | OD (supersedes R:539-552) |
| 38 | Confidently-wrong floor | (1−a)f/(a+(1−a)f); hits 1% at a=0.85 when f = 5.7% | | R:554-560, R:1134 | corrected |
| 39 | Grader misses | Certify at α(1−m); m=0.2 → 0.8%, floor 373 | OD | R:1630-1635 | OD |
| 40 | Configuration shift | Cross-quant under-coverage 0.20 (temperature 0.46, prompt 0.31) vs ≤0.03; weighted CP fails; ACI ±1 pt needs ~19,900 shown labels | | 2608.01460; R:1622-1638 | confirmed (AR) / OD |
| 41 | When2Call RPO | 4B tool hallucination 16% → 1.9%; BFCL Live AST 57.9 → 54.0 | MC log-prob protocol | 2504.18851; R:1110 | confirmed |
| 42 | "0.5B 20% < GPT-4o 26%" | Protocol mix; 4-way MC chance ≈25% | | R:1111 | corrected (invalid) |
| 43 | Hammer-1.5B | Tool hallucination 77.1% → 27.8% (÷2.77); AST 41.4 → 65.5; ~10% irrelevance data best | BFCL 2024-09 | 2410.04587; R:1403-1432 | confirmed (AR) |
| 44 | BFCL v4 irrelevance | Tool halluc.: Qwen3-0.6B 19.2%, Hammer2.1-1.5b 20.6%, Qwen3-1.7B 23.5%, Qwen3-32B 23.6%, Granite-20B 24.9%, Llama-3.3-70B 46.5%, GPT-4.1 13.5%, Gemini-2.5-Flash 6.3%; multi-turn 1.5B 15.6 vs 32B 47.9 | Board 2026-04-12 | R:1436-1481 | IR; item counts [UV] |
| 45 | Relign 8B | 50.8% → 14.6%; RePR 65.3 → 77.2; GPT-4o 8.3% | GPT-4o judge | R:1112 | confirmed |
| 46 | Thinking vs tools | Qwen3-4B-2507 no-tool hallucination 3.4% → 29.4% with thinking | R1 judge | 2510.22977; R:1113 | confirmed |
| 47 | RL vs refusal | Correctness-only RFT cuts refusal >80%; 1.5B needed 30–50% unanswerable mix (10% did nothing); reasoning FT −24% abstention | n=1 maths model; 2 pairs, 88% judge | R:1114-1115 | confirmed, weak |
| 48 | Confidence signals | Verbal AUROC 0.52 (2023) but 0.825 ID / 0.715 OOD (Qwen3-14B, 2026); probe "+0.05–0.10 over MSP" unsupported (RLCR table: probe 0.55 vs answer prob 0.72) | | R:1116-1118 | corrected / **refuted** |
| 49 | Calibration RL | Brier-1 (RLCR): AUROC up, ECE ÷2.5–13 at Qwen2.5-3B, Qwen3-4B, Gemma 4 E2B, accuracy ±2.1; Log-1, Brier-2, plain log/Brier hackable | 2607.04332 App. H | R:1553-1616 | IR (direction); ≤2B untested |
| 50 | Kalai threshold reward | +1 / 0 / −t/(1−t); answer iff p ≥ t; weakly non-hackable | | R:121-146, R:1583 | confirmed |
| 51 | Meta-SecAlign Qwen3-4B | SEP 97.3 → 5.8%; AgentDojo ASR 3.4 → 0.7%; utility 43.3 → 42.3%. Fair comparator: defended Qwen3.6-27B ASR 2.2% at utility 87.6% | Table 6 | 2507.02735; R:1121-1123 | confirmed / corrected framing |
| 52 | Injection residual | Adaptive GCG: 8B 87.0 → 20.7%; 70B 98.1 → 47.1%; none ≤4B. Randomised injection position: +69.0 pts utility | | R:1719-1741 | confirmed (AR) |
| 53 | CaMeL | 77% of AgentDojo tasks with provable security vs 84% undefended | Frontier planners | R:1124 | corrected (no small-planner data) |
| 54 | Vectara | Qwen3-4B 5.7% vs qwen3-32b 5.9%, gpt-5-high 15.1%; no ≤2B rows | HHEM judge | R:186-217, R:1125 | confirmed; family/length, not size |
| 55 | Licences | SecAlign/Meta-SecAlign → Cleaned Alpaca → tatsu-lab/alpaca CC-BY-NC (davinci-003); Hammer2.1, xLAM-2 small CC-BY-NC; When2Call, xLAM-60k CC-BY-4.0 (Mixtral; DeepSeek-V2 "Derivatives") | HF cards | R:1680-1690 | tags confirmed; legal effect [UV] |

---

## 3. Recommendations as concrete design decisions

### 3.1 Evaluation (blocks everything)
- **D1. Evaluation gate before anything ships** (T:1080-1085): engine-generated items with seeds drawn after the base release, plus a frozen hand-written set; partial-prompt contamination check on any public set (base checkpoint); paired design; K ≥ 4 at the shipped temperature (never lower it to cut variance, T:1003); pin llama.cpp commit, GGUF hash, sampler, template, token cap, hardware tier; cluster-robust SEs; state the MDE; ship only if the CI lower bound > 0 (or above a stated non-inferiority margin for speed-only changes); keep per-item results.
- **D2. Sizes.** Comparisons: 460–2,200 paired items per decision. "Beats zero-shot 20B": ~620–780. Certification: 4,000–8,000 labelled items per feature per configuration (R:1547). Human-graded features (prose, grounded Q&A) cannot be certified at 1% this way.
- **D3. Never cite Qwen-family MATH-500/AMC/AIME-24 or vendor cards as reasoning evidence** (T:991); every RL/fine-tune ablation has a random-reward control (T:995).

### 3.2 Inference policy
- **D4. L0 default: greedy, non-thinking, grammar-constrained, from a cached prefix snapshot** (schema digest, tool grammar, system prompt prefilled when a document opens; all samples fork from it; append-only templates) (T:282-286, T:360).
- **D5. L1 for every structured artefact: Rust validation ladder + one repair with the exact engine error** (T:221-223, T:361). One round: the cited gain is from round 1 (T:745) and the expected gain with grammar is +1 to +5 (T:871). On CPU the repair is a visible "Fix it" action. This overrides R:771 ("≤2 repairs") for interactive paths.
- **D6. L2 execution-equivalence voting only where measured to pay**: k ≤ 3–4 (greedy first, others T≈0.7, same snapshot), cluster by evaluated value / row-id set / state hash, adaptive stop when two agree (T:199-202, T:362). GPU and Apple M first; CPU only after `llama-batched-bench` confirms B ≤ 4 is near-free (T:296). Its main value is abstention.
- **D7. No thinking on tool-call turns** (R:405-413). Capped thinking (256–512 tokens, CRANE-style: free reasoning, then grammar-constrained answer; T:142, T:227) only for plan drafting on GPU/Apple M, after measurement, with loop detection (T:474). On CPU: background or never (T:388).
- **D8. Abstain rather than show a doubtful answer; thresholds come from a calibration set** (T:379-382).
- **D9. Background deep work (L4) is opt-in, AC power, GPU/M only, output as optional suggestions** (T:364, T:480). RSA out of v1 (T:1235-1239).

### 3.3 Speed
- **D10. MTP only (no separate draft model), k = 1–2 on CPU, up to 6–7 on GPU** (T:269-270, T:1169-1171). Ship only if fine-tuning keeps or retrains the MTP head (feas-models Q23) and α is measured per task family on the shipped GGUF. A 32K `d2t` head is a pilot (T:1175-1178).
- **D11. ngram-mod/prompt lookup for copy-heavy patches only, drafts ≤3–4 on CPU**, with `--spec-draft-p-min`-style truncation (T:753, T:862).
- **D12. Jump-forward for grammar-forced tokens** (T:855).
- **D13. On CPU, speculation for single-answer paths and batching for vote paths, not both** (T:294-296; MTP also excludes `-np > 1`, T:239).
- **D14. Speculative loop, reasoning budget and prompt cache written in our Rust sidecar**, with grammar enforced during draft verification (T:229, T:251); `llama-server` as prototype/fallback only.
- **D15. Input to the base decision: for any token-spending lever, hybrid Qwen3.5 is cheaper than dense MiniCPM5** (T:1261-1268). Not a verdict on MiniCPM5 as a model.

### 3.4 Reliability architecture
- **D16. The model never produces a number**: Rust fills typed slots; a digit scan blocks digits not from a slot or the user's text (R:779-780). Removes arithmetic error, not wrong-operand/field error (R:1268-1271).
- **D17. Dynamic-enum grammar of live ids, fields, option values, plus "none / ask / cannot" at every decision point** (R:767-769); never show an irrelevant tool without "none of these" (R:276-277).
- **D18. Rust semantic checklist per feature** (R:655-664). Filter: field exists, operator fits type, option real, non-empty unless asked, no no-op. Formula: refs in bounds, arity, types, no #errors on the live sheet, units, sanity ranges, and a **plain-language read-back rendered by Rust from the parsed formula**. Actions: target exists and not trashed, risk tier, dry-run diff, bulk cap, idempotency, re-read after commit. Grounded answers: verbatim substring check per quote, numbers from Rust, a "not in your notes" path.
- **D19. Per-feature, per-segment conformal gate**: LTT fixed sequence, label-free start rule s≈3, HG-CRC group thresholds, certify at α(1−m) with m from a double-graded audit subset (R:1541-1549, R:1641-1646). Score = vote agreement (when L2 runs) + MSP over the constrained span + Rust features (repairs, fuzzy id resolution, out-of-set enum, zero rows, unit mismatch) in a small per-feature logistic model (R:466-472). A hidden-state probe only if an in-domain A/B beats this (R:1299).
- **D20. A configuration is the unit of certification; any change re-certifies before suggestions show** (R:1642). Choose the quant by certified coverage: certify Q4_K_M/Q5_K_M/Q6_K and ship the smallest within a set margin of Q8; in-domain imatrix; per-error-type counters (R:1674-1676).
- **D21. Release gate per feature**: certified target met on the shipped quant at 95%; coverage ≥25%; over-ask ≤5% (R:828-833). Otherwise off, or "preview and confirm, no auto-suggestion" (R:1549).
- **D22. Field monitor is local-only and can only tighten** thresholds (undo/edit-within-N-s proxy); never loosen without re-certification (R:1645); nothing leaves the device (SPEC:2034).
- **D23. Ask only when Rust cannot resolve; one ask chip, then abstain; never ask on inline paths** (R:611-621).
- **D24. Preview, confirm for T2+, transaction, re-read verify, Rust undo journal** (R:776-781). "Executed error ≈10–20% of shown error" is an assumption until the catch rate is measured.
- **D25. Injection**: no egress tool; taint bit on imported/shared/synced content; tainted turns yield T0 reads or T2 previews only; destructive/bulk actions need the user's own words naming the target; plan-then-execute with untrusted content filling typed slots; datamarking, not base64 (R:728-740). Never market immunity.

### 3.5 Training (inputs to the distill/RL/data tracks)
- **D26. SFT on behaviours, not facts**; negatives interleaved (no-tool, missing argument, unanswerable, injected); Hammer function masking and ~10% irrelevance data as a starting ratio (R:754, R:1403-1432); never teach facts by SFT (R:359-360).
- **D27. Four-way decision preference stage** (call/ask/cannot/answer; Relign correct > indecisive > hallucinated), with enough "call is right" pairs (R:755). Report irrelevance only with relevance and AST (gaming, R:1434).
- **D28. Any RL**: non-thinking tool turns; negative-mix sweep (10/30/50%) with an over-refusal check; Kalai threshold reward for abstain; Brier-1 (or clipped Log-(1/ln 202), or Brier-log hybrid) if a confidence output is trained; Log-1, Brier-2, plain log loss and plain Brier banned (R:757, R:1761-1762).
- **D29. Injection DPO rebuilt on clean data**: own templates and synthetic documents, randomised injection position, self-generated labels; keep 10–20% injection items in later stages (R:739, R:1693-1697).
- **D30. Provenance manifest; any NC or OpenAI-output chain is blocked from shipped-model training**; Hammer2.1 and xLAM-2 small models as evaluation baselines only (R:1690, R:1698-1699).
- **D31. Restraint regression suite on every checkpoint at the shipped quant** (R:413, R:759).

---

## 4. Corrections and overclaims removed by the fact-checks and gap-fills

**Test-time compute**
1. "1B beats 405B" (T:22, T:40): tie (+4/500, p≈0.78), TTS vs single CoT, 32B extractor, MATH-trained PRMs, Qwen2.5 contamination; reverses on AIME24 (T:731, T:821-825).
2. "3B beats 405B; 0.5B beats GPT-4o; 7B beats o1/R1": none significant; 7B < R1 on MATH-500 (T:732).
3. "Every headline small-beats-big uses a second model" (T:48): false; RSA, ParaThinker use one (T:733).
4. "MiniCPM5-2B above Qwen3-30B-A3B-Thinking": tie (T:741).
5. CSC-SQL 3B and S* 3B as cheap precedents: n=64 + second 3B; 16 samples + 2 debug rounds vs zero-shot (T:747-748).
6. LEVER as evidence for one repair: it is a trained reranker (T:746).
7. L1 "strong" at our size with +3 to +15: evidence ≥15.5B; ~+1 to +5 with grammar (T:744-745, T:871).
8. MTP 1.5–2.4× on CPU: ignores the 25–35% LM-head cost per draft; 1.15–1.6× (T:752, T:1159-1169).
9. ngram-mod "never worse than greedy": false on CPU with long drafts (T:753).
10. ParaThinker +12.3: +2 to +4 vs majority voting (T:749).
11. Kinetics on batch-1 devices: authors exclude local use; rejected (T:1093, T:1302).
12. Thinking time "30–75 min CPU, 5–15 min M/GPU": 30–114 min CPU, 15.6–39 min M, 5.5–13.7 min GPU (T:755).
13. Q4 Tau2 61.48 → 35.85 as fact: unreplicated competitor card, reasoning mode (T:742, R:1127).
14. Minor: Adaptive-Consistency 7.9×/17 sets (T:750); LiLiCorr 2026-08-20 (T:762); (0.4,0.4) → 0.50 (T:756); NoThinking, inverse scaling are ≥7B evidence (T:757, T:863).

**Reliability**
15. Coverage at 1% (R:44-53, R:539-552) is a population value at exactly 1%; certified coverage is 0–97% of it depending on N, a, AUROC and procedure (R:1107, R:1543-1549).
16. "Yes on restraint metrics" vs 20B (R:83-89, R:866-901): no same-protocol 1–2B win was cited; gap-fill finds **parity** with 20–32B open models on BFCL v4 irrelevance, loss to frontier and on multi-turn (R:1130, R:1388).
17. "0.5B 20% beats GPT-4o 26%": protocol mix, near chance (R:1111).
18. Injection "beats 20B" (0.7% vs GPT-4o 20.4%): undefended comparator; defended 27B: 2.2% at 2.07× utility (R:1123).
19. Probe "+0.05 to +0.10 AUROC over MSP": refuted; direct comparison −0.17 (R:1118).
20. "2607.04332 says RLCR lowers AUROC": refuted; it proves Brier-1 strictly non-hackable and reproduces RLCR's gain at 3–4B (R:1120, R:1611-1614).
21. "Restraint-preserving RL: strong (three groups)": three different effects; 30–50% rests on one 1.5B maths model (R:1255-1259).
22. Verbal AUROC "0.52–0.6" as current: 2023 models (R:1116). CaMeL "0–10% utility cost": frontier planners only (R:1124). Vectara "4B beats frontier": family and length (R:1265). Gemma "same recipe": 7× token difference (R:1109).
23. "Numeric hallucination → 0": arithmetic and unslotted digits only (R:1268-1271). Knowledge gap 11.8× → up to 33.6× at int4 (R:1108). PoT +12% vs PAL +15% GSM8K, Codex-class (R:1129). Floor "5%" → 5.7% (R:1134).
24. Drift: weighted CP fails under configuration shift; ACI is a monitor, not a certificate (R:1391, R:1623).
25. LFM3-1.7B AA-Omniscience lead: unverifiable vendor row with a suspicious pattern; dropped (R:1126).

---

## 5. Contradictions

### 5.1 Within and between these two files
1. **Repair rounds:** one (T:222) vs up to two (R:771). Resolution: one interactive, two only in background (D5).
2. **Thinking:** TTC L3 allows 256–512 tokens for plans on GPU/M (T:363, T:376-378); REL forbids thinking on tool turns (R:410, R:757). Resolution: thinking only in plan drafting, tool calls non-thinking (D7); measure tool hallucination with and without the plan step.
3. **Confidence signal:** TTC gates on token log-prob (T:353) while citing DeepConf's "weak correlation" (T:759); REL says MSP is hard to beat on short outputs (R:457). Resolution: vote agreement first, then MSP + Rust features; measure AUROC (T:499, R:953).
4. **CPU sampling cost:** k ≤ 3 near-free under a batched roofline [UV] (T:291) vs k=5 sequential 8.3–12.5 s (R:459, R:1148). Unmeasured either way.
5. **"No second model"** (T:48, T:507) vs REL's ~400M injection classifier and probe head (R:860). Resolution: no separately loaded model in v1 (O8).
6. **Evaluation sizes:** 460–2,200 per decision (T:1073-1078) vs 4,000–8,000 per feature × configuration (R:1547): different questions; certification binds shipping.
7. **Knowledge ratio:** 10× for 2B (T:811-813) vs 11.8× / 33.6× for 1.7B (R:1108); quote "10–34×, int4 an upper bound". **REL §10.6 still lists "3B beat 405B" as a can-win** (R:898-902); TTC's check shows it n.s. and PRM-dependent (T:732). Drop it.

### 5.2 With other tracks (sibling digests)
8. **Size.** feas-models picks `Qwen3.5-4B` (4.21B text) for 6 GB GPUs, a 2B student for CPU; these files assume 1.7–2B. Latencies scale ~2× for the 4B, not viable on the 4-core CPU tier (feas-runtime §1.7). The 4B is stronger in capability but weakest on restraint (When2Call-MT 37.85, AA non-hallucination 13.64).
9. **MTP after fine-tuning.** TTC's MTP and `d2t` levers assume the head exists; feas-models Q23: transformers fine-tuning drops `mtp.*` unless grafted or retrained. Build the `d2t` head in that step.
10. **Crate.** TTC says `llama-cpp-2` 0.1.161 vendors `1579b02` (T:249); feas-runtime (RI-FC#2) refutes it, and the crate predates the 2026-11-20 Vulkan GDN kernel. Expect a newer crate before AI work.
11. **CPU prefill.** TTC 45–90 t/s (T:306) vs feas-runtime 31–63 t/s by the same method, both resting on one unverified snippet. TTC's prefill-heavy latencies are optimistic by up to ~1.5×.
12. **Inline prose ghost text.** TTC §4 and REL §8 plan it; both critic digests defer it (name completion only, possibly non-AI). CPU numbers here (0.47–0.93 s per 8 tokens, T:315-316) agree.
13. **RL negative mix.** REL ≥30% (R:411; n=1) vs data-math D25 10–15% in RL (~32% in SFT); Hammer ~10% best for SFT (R:1431); distill-rl: success-only GRPO cut irrelevance 26 pts at 1.5B. A sweep decides (O12).
14. **Telemetry.** REL uses local accept/undo labels and a drift monitor (R:507, R:782-785, R:1645); SPEC:2034 and the critic digests forbid telemetry. Compatible only if strictly local; certification comes from offline gold sets.
15. **CPU thinking.** distill-rl allows ~256 thinking tokens per agent turn on CPU; TTC says background only (14–21 s per 256 tokens); REL forbids it on tool turns. This digest: no interactive thinking on CPU.
16. **"20B-class"** often means ~3–4B active (gpt-oss-20b: 3.6B; data-math), which the 4B default approaches more than the 1.7–2B framing implies. **Disclosure:** REL's UX hooks (R:789-802) omit the EU AI Act Art. 50 at-point-of-use line the critic tracks require.

---

## 6. Risks and open questions

**Risks**
1. **Over-abstention**: at a=0.85, AUROC ≤0.85, a 1% target certifies nothing (R:1516). Use 2–5% where undo is instant; coverage ≥25% as a release metric.
2. **Wrong but valid**: engine checks create false confidence (T:475). Rust read-back of meaning is mandatory (D18).
3. **Configuration drift silently voids certificates** (under-coverage 0.20–0.46 at a 0.9 target, R:1625). Freeze and re-certify (D20).
4. **Grader blind spots** make certificates anti-conservative (R:1627). Certify at α(1−m).
5. **Quantisation erases restraint and calibration** (Tau2 −25.6 at Q4 for the 2B [V]; 2.5× amplified failures; −80% coverage at int4 for Gemma-3-4B). Certify per quant; Q5/Q6 on tool paths.
6. **RL erodes restraint** (>80% refusal collapse; 8.65× with thinking; −26 irrelevance at 1.5B GRPO). D28, D31.
7. **CPU tier misses budgets** even without thinking: formula 2.1–3.4 s, query/patch 4–6 s, plan 15–24 s, before the prefill correction (T:311-319). Gate L2+ on AC power (T:480).
8. **Integration cost**: Rust spec loop with hybrid rollback and grammar during verification (T:477); llama.cpp grammar errors can print and continue (R:652-653), so the Rust validator is the guarantee.
9. **Sleep-time caches are derived data**: encrypted vault, dropped on lock (T:481).
10. **Adaptive injection** 20–47% on the best defences, unmeasured ≤4B (R:1722); **licence contamination** needs counsel (R:1680-1699); **over-engineering** before evidence (T:483).

**Open questions (measure first, real hardware, shipped GGUF)**
1. `llama-batched-bench` B=1/2/3/4/8 on a 4-core laptop: is B ≤ 4 free (T:488)?
2. MTP α per task family at k=1–3, full head vs 32K `d2t`; `-np > 1`; grammar mask during verification (T:489, T:1175-1178).
3. AUROC of MSP + Rust features (+ agreement) on NL→filter and NL→formula at 2B and 4B (R:953). This sets coverage.
4. Share r of semantic errors Rust catches (planning 0.3–0.7) and confidently-wrong share f (R:955, R:1240).
5. User catch rate on previews (decides executed error; R:957).
6. Does restraint training reach ≤3% at ≤4 pts call loss, at Q4 (R:951)? Evidence says not by training alone (19–24%).
7. Negative-mix ratio for RL at 1–2B without over-refusal (R:959).
8. Meta-SecAlign transfer to ≤2B and survival through later RL (R:958).
9. Contamination of Qwen3.5/MiniCPM5 on maths sets (T:1308). 10. Does short thinking help formula synthesis (T:506); loop rate at 256/512/1024 (T:498); is MSP alone enough inline (R:961)?

---

## 7. Decisions only the owner can make (recommended default)

| # | Decision | Recommended default |
|---|---|---|
| O1 | Product claim wording | "On the tasks it handles, every suggestion it shows has a measured error rate below X%, every number comes from your data, and every change can be previewed and undone" (R:919-920). No "smarter than 20B", no "never wrong", no comparative claim before a paired, CI-backed result. |
| O2 | Shown-error target per feature | ≤1% for NL→filter and single actions; ≤2% for formulas and categorisation; 2–5% claim-level with citations for grounded Q&A, never <1% there (R:815-826). A feature that cannot certify at ≥25% coverage ships off. |
| O3 | Labelling budget | Start with engine-gradable features (filter, formula, query), where 4–8k items per configuration are generated and graded automatically; human-graded features wait. |
| O4 | Quant and download size | Choose by certified coverage; accept Q5_K_M/Q6_K on tool paths if Q4 loses >3 pts on restraint (R:759, R:1674). |
| O5 | CPU-tier policy | No model-driven inline features on the 4-core CPU tier; structured features, voting and repair as explicit, visible actions; heavy features marked "needs a faster machine". |
| O6 | Thinking | Off on all tool turns and all interactive CPU paths; capped thinking only for plan drafting on GPU/Apple M after measurement. |
| O7 | Background deep work (L4, RSA) | Not in the first AI release; later opt-in, AC power, GPU/M only, output as optional suggestions. |
| O8 | A second loaded model (verifier, injection classifier) | None in v1; revisit only if an A/B beats MSP + Rust features. |
| O9 | Local field monitor | Allowed, strictly on-device, visible and clearable, can only tighten; nothing transmitted (SPEC:2034). |
| O10 | Speed engineering spend (Rust spec loop, MTP head retention, `d2t` head) | Prototype on `llama-server`; fund the Rust loop and MTP retention only after CPU α is measured to give ≥1.3×. |
| O11 | Training-data provenance | Manifest rule: no NC or OpenAI-output chains in shipped-model training; rebuild injection DPO data; counsel review of xLAM-60k before use. |
| O12 | Budget order | Evaluation harness and gold sets before training spend; then pilots (one restraint DPO run + eval; negative-mix sweep 10/30/50%), not TTC research. |
| O13 | 1.0 groundwork | None. Rust undo journal and Rust formula read-back would help non-AI users but stay post-1.0 unless approved separately. |
| O14 | Size class | 4B on the 6 GB GPU tier, 2B on CPU (feas-models); for TTC-heavy features prefer the hybrid Qwen3.5 family over dense MiniCPM5. |

---

## 8. Merged technique ledger (after fact-check and gap-fill)

Gains are for a 1–2B model on this app's tasks unless stated, mostly priors to replace with measurement. Merged from TTC GF.9 (T:1279-1302) and REL GF.8 (R:1746-1770). Tier: inline = typing-time; agent = explicit actions/plans.

| # | Technique | Expected gain (1–2B, range) | Evidence after check | Cost | Tier | Verdict |
|---|---|---|---|---|---|---|
| 0 | Evaluation gate (D1) | Decides whether any row is real | Strong (Miller AR, Sober Look IR, Wu AR) | Engineering; engine-generated items | both | **Adopt (precondition)** |
| 1 | Configuration freeze + re-certify; quant by certified coverage | Avoids 0.20–0.46 under-coverage; catches 2.5× amplified failures | Moderate–strong (3 AR papers) | Gold-set rerun per change | both | **Adopt** |
| 2 | Rust semantic validation + dynamic-id grammar with "none/ask/cannot" | Syntax, unknown-id, type errors → 0; 30–70% of semantic errors caught [UV] | Strong (syntax); weak (semantic share) | 4–8 eng-weeks; ~50 µs/token mask | both | **Adopt** |
| 3 | Model never produces numbers (slots + digit scan) | Arithmetic execution errors → 0; wrong operand/field remains | Strong by construction | 1–2 eng-weeks | both | **Adopt** |
| 4 | Cached prefix / state snapshots | Removes 3–44 s CPU prefill per request | Strong (sibling measurements) | 20–60 MB per snapshot | both | **Adopt** |
| 5 | Grammar-constrained answer (CRANE when thinking) + jump-forward | Validity ≈100%; 0 to +10 vs naive constraints; faster decode | Moderate (CRANE AR) | Low | both | **Adopt** |
| 6 | Engine check + one engine-error repair (L1) | +1 to +5 pts; larger precision gain | Moderate at ≥15B; unknown 1–2B | One decode on failure (CPU 2–4 s) | both (CPU visible) | **Adopt**; confirm with 460–2,200 items |
| 7 | Per-feature, per-group conformal gate (LTT/CRC, s≈3, α(1−m)) | Certified ≤1–2%; coverage 60–85% at a=0.95/AUROC ≥0.90, ~0–24% at a=0.85 | Strong (theory); coverage OD | 4–8k labels per feature × config | both | **Adopt** |
| 8 | Preview + confirm + undo + re-read verify (Rust journal) | Executed error ≈10–20% of shown [UV catch rate] | Moderate | 3–6 eng-weeks | both | **Adopt** |
| 9 | Architectural injection isolation | Exfiltration and auto-applied injected writes → 0; utility cost at 1–2B unknown | Strong (by construction) | 3–5 eng-weeks | agent | **Adopt** |
| 10 | MSP + Rust features (+ vote agreement) gate score | AUROC ≈0.7–0.85 on short outputs (estimate) | Moderate (LM-Polygraph AR) | ~0 | both | **Adopt (default)** |
| 11 | Four-way decision preference + Hammer masking + ~10% irrelevance | Tool halluc. ÷2.8 at 1.5B (77→28%); ÷3–8 at 4–8B; −2 to −5 call accuracy; ≤3% not reached | Moderate–strong (Hammer AR + BFCL IR) | ~10–20k pairs; few GPU-h | agent (reduced inline) | **Adopt after pilot** |
| 12 | Restraint-preserving RL (D28) | Prevents >80% refusal collapse | Moderate (direction); weak (ratio) | ~70 A100-h per 1.5B run | agent | **Adopt direction; pilot ratio** |
| 13 | Injection DPO (Meta-SecAlign recipe, clean data) | Static ASR ÷5–50 at 4B; adaptive 20–47% remains | Strong-AR 4–70B; untested ≤2B | ~19k pairs; <1 h on 8 H100 at 8B | agent | **Pilot ≤2B, then adopt** |
| 14 | Datamarking untrusted spans | ASR >50% → <2% (GPT); small models unmeasured | Moderate (GPT-only) | ~0 | agent | **Adopt**, measure |
| 15 | R-Tuning-style "not in your data" targets | Refusal on unanswerable 2% → 87% at 3B; over-refusal unmeasured | Moderate | Relabel | both | **Adopt** (in SFT negatives) |
| 16 | Execution-equivalence voting, k ≤3–4, adaptive stop (L2) | +3 to +8 where p > q; 0 otherwise; main value abstention | Strong at large sizes; CSC-SQL 3B n=4 +1.4 | k× decode; CPU wall time [UV] | both (inline GPU/M) | **Pilot** (GPU/M first) |
| 17 | Adaptive thinking (no-think default; capped plans; trained choice) | Short tasks ~0; plans maybe +5 to +15; −50–90% thinking tokens | NoThinking untested <7B; AdaptThink 1.5B AR; length signal IR | Seconds (GPU) to minutes (CPU) | agent | **Adopt no-think; pilot capped plans** |
| 18 | MTP self-speculation (CPU k=1–2; `d2t` 32K head) | 1.15–1.6× full head; ~1.5–2.2× with `d2t` (conditional) | Vendor + llama.cpp source + FR-Spec AR; OD | Rust loop; MTP head must survive fine-tune | both | **Pilot** |
| 19 | ngram-mod / prompt lookup, drafts ≤3–4 on CPU | Copy-heavy patches only; larger on GPU | Docs; OD | Low | agent | **Pilot** |
| 20 | Short-m@k / ESC / DeepConf early stop | Same accuracy, 30–85% fewer tokens (large models) | Moderate AR + IR length signal | ~0 | agent (background) | **Adopt where ensembles run** |
| 21 | Clarify-chip training (double-turn preferences) | +4–5 F1 on ambiguous requests | Moderate (7B-class) | ~3–5k pairs | agent | **Pilot** |
| 22 | Calibration RL (Brier-1 / clipped Log / Brier-log) for a trained confidence output | AUROC +0.05–0.29, ECE ÷2–13 at 3–4B, accuracy ±2 | Moderate–strong at 3–4B (IR direction); ≤2B untested | 20–72 h per run on part of an H100 | agent | **Pilot** (only if used) |
| 23 | Sleep-time pre-computation (engine digests first) | ~5× less test-time compute (synthetic) | Weak–moderate (one paper) | Background CPU; encrypted | agent | **Pilot** |
| 24 | Hidden-state / LoRA confidence head | −0.17 to +0.10 AUROC vs MSP | Weak (claimed gain refuted) | 1–5k graded items | both | **Pilot only as A/B vs #10** |
| 25 | Self-consistency / semantic entropy, high-risk turns | Strong signal; 8.3–12.5 s at k=5 on CPU | Strong (large); weak fit | CPU latency | agent (GPU/M) | **Pilot** |
| 26 | KV q8_0 | Memory −47%; small speed effect for hybrids <8K | Moderate | Flash attention | both | **Skip** (hybrid short context) |
| 27 | Block drafters (DSpark/DFlash) | CPU 1.16–2.6×; Qwen3-backbone only | AR (GPU) | 0.3–0.65 GB | both | **Skip** unless base = MiniCPM5 and support lands |
| 28 | RSA | ≥4B: AIME +4.85 over voting n.s.; code +7.1; ≤2B unknown; 27–53 min/problem GPU | One group, no repro | 160 generations | background | **Skip v1** |
| 29 | ParaThinker-style parallel thinking | +2 to +4 vs voting | One paper, GPU | Training | agent | **Skip** |
| 30 | PRM best-of-N / beam / DVTS | n.s. on AIME; needs ≥1.5B second model; contamination-suspect | AR | 4–32× + second model | larger tier | **Skip** |
| 31 | MCTS (rStar-style) | Large at 7B with a 7B preference model | AR, Qwen2.5 | 64+ rollouts | — | **Skip** |
| 32 | Injection classifier on imports (~400M) | Flags obvious attacks; over-defence (~60% NotInject) | Weak–moderate | +0.4B memory | agent | **Skip v1** |
| 33 | Budget forcing ("Wait"); self-critique without engine feedback; untrained verbal confidence | ≤0 at 2B (loops, no outside signal, overconfident) | Weak / strong negative | — | — | **Skip** |
| ✗ | Kinetics "prefer ≥14B" | — | Batch-4K assumption; authors exclude local use; 14B Q4 (9 GB) does not fit | — | — | **Reject** (attention-cost point still favours hybrid) |

---

## 9. Can a 1-2B model beat 20B-class models here? (corrected answer)

**Short answer.** Not in raw intelligence, knowledge, competition maths, multi-turn agents or coverage. Level with typical 20–32B open models on single-turn tool restraint. Plausibly better than a **zero-shot** general 20B on this app's narrow, engine-verified tasks; untested, and it would not hold against a 20B given the same fine-tuning and verifiers. The honest claim is a certified error rate on what it shows.

| Area | Answer | Evidence |
|---|---|---|
| Knowledge / general reasoning | **No; int4 widens the gap** | 2B ≈ 4 Gbit vs 20B ≈ 40 Gbit; int4 → up to 28.6–33.6× (upper bound) (T:811-813, R:1663-1665). Qwen3.5-2B vs 27B: MMLU-Pro 66.5 vs 86.1, GPQA-D 51.6 vs 85.5 [V]. TTC barely helps knowledge: RSA +5.5, voting +6.4 on SuperGPQA (T:1276). |
| Competition maths | **No, with a significant same-harness gap** | Best 1.5B AIME25 33.0 ± 5.1 vs gpt-oss-20b (medium) 72.7 ± 5.4, p≈0.0008 [IR] (T:1041). Vendor 2B scores (MiniCPM5-2B 86.5) are [V], contamination unknown, ties within noise, 30–114 CPU-minutes per problem (T:741, T:755). A 4B + RSA (73.18) only *matches* a single-sample 20B at 100–300× compute (T:1275). |
| Multi-turn agents | **No** | TAU2 Qwen3.5-2B 48.8 vs 27B 79.0 [V]; BFCL v4 multi-turn 11–16 vs Qwen3-32B 47.9 [IR] (R:1442-1449); 0.95⁵ = 77% at 5 steps (R:821). |
| Single-turn tool restraint | **Parity, not superiority** | BFCL v4: 0.6–1.7B 19–24% tool hallucination vs Qwen3-32B 23.6%, Granite-20B 24.9% (overlapping CIs); better than Llama-3.3-70B 46.5%; worse than GPT-4.1 13.5%, Gemini-2.5-Flash 6.3% (R:1460-1481). Must be re-shown on our gold set at the shipped quant. |
| Narrow engine-verified in-app tasks vs a **zero-shot** 20B | **Plausibly yes; untested** | Needs domain fine-tuning, cached schema, grammar, engine checks, voting, one repair, abstention (T:444-450). Precedents are weaker than claimed: FLAME beat 2021 few-shot Codex; S* 3B beat zero-shot GPT-4o-mini by +1.8 with 16 samples + 2 debug rounds; CSC-SQL 3B needed n=64 + a second 3B (T:747-748, T:760). Proof: ~620–780 paired, generated, contamination-free items (K=4) on the shipped backend, CI lower bound > 0 (T:1277). |
| Same tasks vs a 20B with the same fine-tuning and verifiers | **No** | The verifier ceiling depends on the wrong-but-valid rate, which falls with model strength (T:460, T:743). |
| Certified shown-error | **Same certified rate, fewer answers** | Same guards certify the same rate at any size; the small model shows on fewer requests (60–85% coverage only where a≈0.95; R:1783-1785); a 20B behind the same guards would answer ~2–3× as often (REL estimate, R:907-910). |
| Injection resistance | **No model-level claim at any size** | Adaptive GCG 20.7% (8B) to 47.1% (70B) after the best DPO defence; defended 27B 2.2% static ASR at 2× the 4B's utility (R:1123, R:1719-1722). The guarantee is architectural. |

**Overclaims removed (detail in §4):** "1B beats 405B" (tie, PRM, fails AIME24); "7B beats R1 on MATH-500" (refuted); "MiniCPM5-2B above Qwen3-30B-A3B" (tie); "small-beats-big always needs a second model" (false); "yes on restraint" (parity at best); "0.5B beats GPT-4o on tool hallucination" (protocol mix); "4B beats GPT-4o on injection" (undefended comparator); LFM3-1.7B AA-Omniscience lead (unverifiable); Vectara "4B beats frontier" (family, length); "3B beats 405B" (REL §10.6, n.s.).

**Framing.** "20B-class" often means ~3.6B active (gpt-oss-20b; §5.2 #16). Defensible ambition: "20B-class results on our own tasks in a 2–4B footprint, proven on our gate".
