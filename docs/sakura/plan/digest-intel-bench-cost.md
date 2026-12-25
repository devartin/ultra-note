# Digest: benchmark honesty, scaling maths and cost (intel track)

Prepared 2026-12-15 for the lead architect. Nothing here was trained, run or measured by us. Every forecast is a planning prior.

**Inputs.** Both files were read in full, including the body, the Fact-check (FC) and the Gap-fill (GF).
- `BH` = `research/intel/benchmarks-honesty.md` (1,573 lines). FC starts at BH:859 and GF at BH:1008.
- `SM` = `research/intel/scaling-math.md` (1,641 lines). FC starts at SM:883 and GF at SM:1110.

**Precedence.** GF overrides FC, and FC overrides the body. Numbers below are post-GF. `BH:892` means file and line. SM's FC defers to BH's FC on benchmark comparisons (SM:885).

**Cross-track context** comes from the sibling digests in `plan/` (feas-models, feas-train-eval, feas-runtime, arch-quant, data-math, distill-rl, ttc-rel, native-model), read at bottom-line and grep level only and not re-verified.

**Tags.** [AR] authors about their own work; [V] vendor card; [IR] independently reproduced; [OD] research-script arithmetic; [UV] unverified.

**Status.** confirmed (matches the primary source); corrected (substance holds, but a number, setting or reading changed, including claims an FC marked "refuted as used"); unverified (not checked at source, prior-dominated, or an extrapolation).

---

## 1. Bottom line

1. **Raw general intelligence against late-2026 20B-class models: no**, at any budget ($300 / $3k / $30k) and by any published method.
   - On one vendor card with one recipe, Gemma 4 E2B trails 26B-A4B by 19–51 pp on every row (BH:874).
   - Knowledge capacity scales with stored parameters (BH:875, SM:911).
   - 2B models score 0.4–46 on SWE-bench Verified, against 52–75 for 27–35B models (BH:265).
2. **"20B-class" mostly means 3–4B active parameters.** gpt-oss-20b is 20.91B total but 3.61B active (BH:871).
   - On reasoning, a 2B model faces a 1.5–1.6× gap in active parameters (MiniCPM5-2B), not 10×.
   - On knowledge, the gap is 6–24× (SM:1166-1170).
   - Any "N times its size" claim must say "total parameters".
3. **Competition maths parity exists only on paper, and only at budgets the CPU tier cannot afford.**
   - Authors and vendors report 1.5–2B models at or above gpt-oss-20b *medium* effort without tools on AIME: MiniCPM5-2B 86.5 and VibeThinker-1.5B 74.4, against 72.1.
   - They are 5–17 points below *high* effort, and more than 12 below gpt-oss-20b *with tools* (98.7) (SM:1584-1586).
   - All of it is unreplicated, cross-source, and needs 20–40k thinking tokens, which is 20–71 min per problem on the worst laptop (SM:1516-1519).
   - The only independent same-harness datapoint (cross-track ttc-rel, Sober Look) puts the best 1.5B of April 2025 at 33.0 against 72.7.
4. **In-app, as a full system, the honest expectation is non-inferiority, not superiority.** The comparator is a 20B-class model given the same tools, grammar, Rust engines, retrieval and *retrieved exemplars*, and our edge is about a tenth of the weight memory.
   - Every ≤2B "small beats large" precedent turned out to be a tie: TinyAgent-1.1B +0.98 (not significant), Octopus v2 +2 items out of 210, and LoRA Land's 2B bases about 0.
   - Significant wins appear only at 7B (BH:1036-1053).
5. **Do not quote the Monte Carlo "P = 0.80 at $3k, probably will".** Two unmeasured baseline priors drive it. Under an equally defensible prior it is 0.24, or 0.09 with correlated baselines. Its implied training gain of +19 to +32 pp exceeds the cited evidence (SM:930, SM:982-989).
6. **Against a 20B fine-tuned on the same data: no** (P ≤ 0.04, a judgement; SM:1019). That is why wording must say "versus off-the-shelf models" and why the test-task control is reported whatever its result (BH:558).
7. **Base selection outweighs post-training on general benchmarks.**
   - On one vendor harness, MiniCPM5-2B leads Qwen3.5-2B by 43–58 points on AIME and HMMT (SM:1143, SM:1564). That is more than ProRL or PRM search adds.
   - Its cost is 42 full-attention layers: 2.7× the 32k prefill and 3.5× the KV of Qwen3.5-2B (SM:567, SM:479).
   - Choose by bake-off in our own harness.
8. **Harness noise is as large as the advertised gaps.**
   - The same model scores 45.6 pp apart in two vendors' harnesses, and −21 to +19 pp apart under one vendor (BH:1290-1292).
   - n = 30 cannot resolve gaps under about 15–18 pp, and GPQA-D (n = 198) under about 7–9 pp (BH:538).
9. **The app suite carries a 3–5 pp claim only if its paired effective n allows it.** About 2,200 items support non-inferiority margins of 2.7–4.6 pp, depending on the paired design effect. That effect is driven by model×template interaction and must be measured on a 400–600-item pilot (BH:1336-1352).
10. **Training a 2B model is cheap; evaluation and data are the cost.**
    - SFT costs about $23 per billion tokens on an H100 at 35% MFU (SM:928). The H100 price is [UV], and HF Jobs lists no H100.
    - $300 / $3k / $30k ≈ 120 / 1,200 / 12,000 H100-hours (SM:633).
    - Pretraining a 2B on 36T tokens would cost about $0.87M, so we post-train a 2026 base.
    - Reserve about 30% for evaluation (SM:732).
11. **Quantisation risk is real but smaller on average than first reported.** The "Q4 collapse" (Tau2 −25.6) is one competitor-run cell; the 20-row mean is about −2 pp (SM:926). Measure on the shipped GGUF, and use QAD or Q5/Q6 if the Q4 loss exceeds about 3 pp (SM:1571).
12. **Honest pitch:** "Inside the app, our 1–2B model does the app's jobs about as well as general 20–35B models given the same tools, in about a tenth of the weight memory. Here is the pre-registered test. Outside the app, use a bigger model." Superiority wording is unlocked only by a passed pre-registered row (BH:550-560, BH:1055).

---

## 2. Key facts and numbers

### 2.1 Size, footprint and comparators

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 1 | gpt-oss-20b: 20.91B total / 3.61B active; checkpoint 12.8 GiB; all evals at MXFP4 | unembedding counted as active | 2508.10925 T1; BH:871; SM:1161 | confirmed |
| 2 | Ratio to gpt-oss-20b: 1.5–1.6× active (MiniCPM5-2B), 2.3× active (VibeThinker-1.5B), 8.3× total | MiniCPM5-2B has 2.52B total, 1.98B non-embedding | SM:1166-1170 | corrected (was "10×") |
| 3 | Q4_K_M weights: 2B 1.21 GB, 21B 12.7 GB, 35B 21.2 GB. Q5_K_M: 2B 1.42 GB, MiniCPM5-2B 1.79 GB. Qwen3.5-2B: Q4_K_M 1.34 GB, Q6_K 1.64 GB | 4.85 / 5.69 bits per weight assumed | BH:84-86, BH:974; SM:477, SM:415 | confirmed [OD] |
| 4 | Decode speed relative to a 2B (bandwidth proxy): Qwen3.6-35B-A3B 0.67×, gpt-oss-20b 0.56×, a dense 27B 0.07× | active bytes per token | BH:87-89 | confirmed [OD] |
| 5 | Parameter-term floor, 2B vs 21B: 0.154 nats on total parameters, 0.110 on √(3.6×21), 0.051 on active. The Joint-MoE fit gives 0.07–0.08 (gpt-oss-20b ≈ a 4.4B dense model on that term, 9–11B in loss) | Hoffmann fit; Joint-MoE extrapolated | SM:907, SM:954-956, SM:1174-1187 | corrected; the MoE fit is unverified |
| 6 | Nanbeige4.3-3B stores 4.17B parameters; its GPQA 89.4 and SWE-Pro 67.9 are vendor-only (released 2026-12-08). Qwen4-35B-A3B stores 56.8B and publishes benchmarks only as an image | HF API | BH:230, BH:897, BH:901 | corrected / confirmed |

### 2.2 Small vs 20B-class evidence

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 7 | Gemma 4 E2B − 26B-A4B: −18.9 (MMMLU) to −50.8 (AIME26); GPQA −38.9, Tau2 −43.7. The same card shows thinking-mode E2B beating no-think Gemma 3 27B (AIME26 37.5 vs 20.8), a budget-mismatch artefact | one card, one recipe | BH:136-146, BH:874 | corrected (19–51, not 23–51) |
| 8 | Qwen3.5-4B card vs gpt-oss-20b: MMLU-Pro 79.1 vs 74.8, AA-LCR 57.0 vs 30.7, LCB 55.8 vs 74.6 | gpt-oss effort not stated; cells probably copied | BH:104-118, BH:872 | corrected (not same-harness) |
| 9 | MiniCPM5-2B: GPQA-D 70.2† (AA), IFBench 66.3, BFCL v4 66.6. gpt-oss-20b: 71.5 / 65.1 | cross-source | BH:873, SM:924, SM:1149 | corrected; the † value is unverified |
| 10 | One vendor harness, MiniCPM5-2B vs Qwen3.5-2B: AIME25 86.5 vs 29.6; AIME26 86.5 vs 29.0; HMMT Feb26 63.8 vs 20.5 | budget, max tokens and sample count undisclosed | SM:1461-1471 | confirmed [V]; settings unverified |
| 11 | Qwen3.5-2B gap to gpt-oss-20b high on AIME25: 62.1 | cross-source | SM:1134-1141 | corrected (the FC's 49.8 was the LFM2.5 column) |
| 12 | gpt-oss-20b AIME25 low / med / high: 37.1 / 72.1 / 91.7 without tools; 57.5 / 90.4 / 98.7 with tools. GPQA: 56.8 / 66.0 / 71.5, plus 1–3 with tools. More than 20k CoT tokens per AIME problem | Python tool and browsing | 2508.10925 T3; BH:880, BH:913; SM:1398-1403 | confirmed |
| 13 | VibeThinker-1.5B: AIME24 80.3, AIME25 74.4, HMMT25 50.4, GPQA 46.7 (base model 6.7 / 4.3 / 0.6); $7,800; MIT; `qwen2` architecture runs in llama.cpp | up to 40k tokens, avg@64 | 2511.06221; BH:888; SM:1279-1306 | confirmed [AR]; unreplicated |
| 14 | Best 1.5B vs gpt-oss-20b medium in one independent harness: AIME25 33.0 ± 5.1 vs 72.7 ± 5.4 | Sober Look, 10 seeds, 32K; predates VibeThinker and MiniCPM5 | cross-track ttc-rel #8 (2504.07086) | confirmed [IR] (cross-track) |
| 15 | Held-out in-domain maths pass@1: RL-tuned Qwen2.5-1.5B .138 vs 14B .488; Qwen3-1.7B .288 vs gpt-oss-20b .556 | RL training distribution; external settings noisy | 2509.25300 T4; SM:293-301, SM:915 | confirmed [AR] |
| 16 | SWE-bench Verified: 2B 0.4–46.4 vs 27–35B 52–75. gpt-oss-20b: 60.7 (OpenAI) vs 34.0 (others) | vendor cards | BH:265, BH:437 | confirmed [V] |
| 17 | Gemma 3 1B / 4B / 12B / 27B: SimpleQA 2.2 / 4.0 / 6.3 / 10.0; Bird-SQL 6.4 / 36.3 / 47.9 / 54.4. gpt-oss-20b SimpleQA 6.7 | instruction-tuned table; Seed card | 2503.19786; BH:876, BH:913 | confirmed |
| 18 | Artificial Analysis v4.3.2: Qwen3.5-4B 13 vs gpt-oss-20b 9–10 | site unreachable | BH:240, BH:900 | unverified; removed from the evidence chain |

### 2.3 Capacity and scaling laws

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 19 | Knowledge capacity:<br>• 2 bit/param at 1,000 exposures; ≥ 1 at 100; about 0.77 with a gated MLP;<br>• int4 (GPTQ) 0.7;<br>• MoE discount 1.3×;<br>• junk data 20× loss (2× with a domain token).<br>Morris's 3.6 bit/param measures random-bitstring memorisation, a different quantity | synthetic biographies; GPT-2 models ≤ ~0.8B; not K-quants | 2404.05405; 2505.24832; BH:875, BH:1244-1266 | corrected (scope) |
| 20 | Stored facts: 2B bf16 0.47–0.63 GB; 1.9B at int4 ≈ 0.17 GB; gpt-oss-20b ≈ 4.0 GB (3.5–5.25), a ratio of 6–24×. App procedures are tiny: 500 functions × 200 bits = 0.007% of 1.4 Gbit | [OD] | SM:911, SM:1168; BH:1264 | corrected |
| 21 | Densing law: density doubles every ≈ 3.3 months (R² 0.912), so a 10× gap closes in 10.4 months | base models on contamination-prone benchmarks | 2412.04315; BH:881; SM:927 | confirmed; weak prior |
| 22 | Inference-optimal N* = 7.00 / 6.35 / 4.27 / 2.32 / 1.45B at 0 / 10¹¹ / 10¹² / 10¹³ / 10¹⁴ lifetime inference tokens | Hoffmann fit | 2401.00448; SM:908, SM:948-953 | corrected (2B is optimal at ≈ 10¹³–10¹⁴, not 10¹²–10¹³) |
| 23 | Busbridge distillation advantage for a 2B: −0.234 nats at 10¹⁰ tokens, ≈ 0 at ≥ 10¹² | C4 law; fitted only where L_S > 2.3 | 2502.08606; SM:221-224, SM:913 | corrected (≥ 10¹¹ tokens is outside the fit) |
| 24 | RL efficiency k(N): 1.23% of remaining error removed per compute doubling at 2B vs 6.42% at 32B | Qwen2.5; in-domain only | 2509.25300; SM:282-289, SM:914 | confirmed; scope corrected |
| 25 | ScaleRL C_mid is 2,542 GB200-h at 8B; transferred to a 2B it gives ≈ 178 H100-h | fitted only after ~1.5k GPU-h | 2510.13786; SM:240-265, SM:916 | corrected (an extrapolation) |
| 26 | Agentic RL data exponents: environments 0.41 > tasks 0.26 > trajectories 0.11. Content-only re-seeding gives 0.07; task synthesis is about 23× cheaper | Qwen3-8B | 2610.23946; SM:303-310, SM:918 | confirmed [AR] |

### 2.4 Post-training, test-time compute and quantisation

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 27 | Low-data RLVR: −9.4 to +30.6 pp across 18 cells; 100 easy examples lose 9.4; mixed difficulty is up to 5× more sample-efficient | Qwen3-4B LoRA, single seed | 2604.18381; SM:917, SM:994-997 | corrected (was "+13 to +30") |
| 28 | Arctic-Text2SQL-R1-7B:<br>• RL adds +2.8 over SFT on average;<br>• it ties ExCoT-70B on BIRD-test (68.5);<br>• it averages +1.3 vs GPT-4o over six sets, wins 3 of 6, and loses EHRSQL by 8.2.<br>Prompting alone gives Llama-70B +7.7 | dev sets used for selection; smallest model 7B | 2505.20315; BH:1145-1185 | corrected (a tie, not "> 70B") |
| 29 | OPD vs RL on Qwen3-8B: AIME24 74.4 vs 67.6; AIME25 65.5 vs 55.5; 1,800 vs 17,920 GPU-h. Stochastic horizons save 42.6% of generation (45.1% measured) | teacher cost excluded (distill-rl) | 2505.09388 T21; 2611.20687; SM:919-920 | confirmed [AR] |
| 30 | ProRL 1.5B: AIME24 +19.6, AIME25 +10.6, maths average +15.7; about 16k H100-h; CC-BY-NC | from R1-Distill-1.5B | 2505.24864; SM:922, SM:1422-1448 | confirmed [AR]; reproduced on AIME24 per cross-track distill-rl |
| 31 | "1B beats 405B": MATH-500 72.2 at N = 512 vs 71.4, but AIME24 10.0–16.7 vs 23.3. The paper's Tables 3 and 5 disagree | PRMs of 1.5–72B; oracle difficulty bins | 2502.06703; BH:887; SM:1205-1233 | corrected (a tie, then a loss) |
| 32 | rStar-Math 1.5B with a 7B PPM: MATH 51.2 → 87.8; AIME24 0 → 46.7. Self-evolved training gives +23.6, search +13.8. Bootstrap ≈ 26,880 GPU-h | 5–16k tokens per trajectory | 2501.04519; SM:1235-1250 | confirmed [AR] |
| 33 | Q4_K_M deltas over 20 rows: Bolt −1.66, Gemma-4-E2B −2.00, Qwen3.5-2B −2.29 (median −0.66). One cell, Qwen3.5-2B Tau2, falls 61.48 → 35.85, from a BF16 baseline 12.7 above Qwen's own. TinyAgent's 4-bit QAT lost nothing (80.35 vs 80.06) | NVIDIA Bolt card, single run | BH:892, BH:1081; SM:926 | corrected |
| 34 | The overthinking-marker penalty cuts CoT tokens by 12–23%, saving 5–15 s at an 800-token cap | 1.5–32B models | 2606.00206; BH:895 | corrected (was "10–60 s") |
| 35 | Lookup memory:<br>• Memory+ with 19.8× Llama2-7B's parameters still trails it (NQ −4.3);<br>• a 10M × 2048 n-gram table is 5.1 GB at 2 bpw;<br>• Gemma 4 E2B with all 5.1B stored parameters is 3.09 GB at Q4 | [AR]/[OD] | BH:1219-1240 | confirmed (ruled out under a 1.5 GB cap) |
| 36 | Ouro-2.6B R4 vs Qwen3-8B base: MMLU-Pro 55.73 vs 53.72. No llama.cpp `ouro` architecture; 12.9 GB of KV at 32k; about 4× decode cost | in-house harness | 2510.25741; SM:1317-1392 | confirmed [AR] + [OD] |

### 2.5 In-domain "small beats large" precedents (all [AR])

| # | Value | Source | Status |
|---|---|---|---|
| 37 | TinyAgent-1.1B 80.06 vs GPT-4-Turbo 79.08 (+0.98 ± 3.53, not significant); 7B 84.95 (+5.87, significant). One generator wrote train and test; the percentages do not fit n = 1,000; independently, the 1.1B scores ≈ 19.7% on BFCL | 2409.00608; BH:1036, BH:1074-1096 | corrected (a tie at 1.1B) |
| 38 | Octopus v2 2B: 209/210 vs GPT-4 207/210, exact p ≥ 0.5; Gemini generated both sets; CC BY-NC-SA | 2404.01744; BH:1129-1143 | corrected (a tie at the ceiling) |
| 39 | LoRA Land: +9.5 is best-of-10 bases. Per base: Phi-2 +1.6, gemma-2b −0.4, gemma-2b-it −1.6. GPT-4 is unprompted (GSM8K 0.373 vs 0.92). Reasoning, knowledge and code average −5.5 | 2405.00732; BH:1107-1122 | corrected (was "+10") |
| 40 | xLAM-2-3b wins BFCL multi-turn (58.38 vs 41.75) but loses overall (41.22 vs 42.57) and on irrelevance (63.45 vs 79.07). The "Qwen3-4B-2507 +19.3 TAU2-Retail" result is a version effect: the same-generation 30B scores 58.8 | BH:889-890 | corrected (not domain-tuning precedents) |
| 41 | Many-shot ICL "≈ fine-tuning" was shown only on low-resource translation; most of the gain comes from "attending back to similar examples" | 2404.11018, 2405.00200; BH:1189-1196 | corrected |

### 2.6 Harness noise, contamination and statistics

| # | Value | Source | Status |
|---|---|---|---|
| 42 | Same-model cross-harness spreads: gpt-oss-20b SWE-V 60.7 vs 34.0; Gemma4-E4B IFEval 90.02 vs 44.4; gpt-oss-20b LCB 74.6 / 63.8 / 61.0 | BH:435-445, BH:893 | confirmed |
| 43 | LiquidAI-run minus self-report over 17 cells: mean −0.9, range −21.0 to +19.0. IFBench is consistently low (−21.0, −15.7, −4.2). Same-vendor drift −10.2 | BH:1275-1305 | corrected (bias is specific to IFBench) |
| 44 | 95% half-widths: n = 30, 17.9 pp; n = 198, 6.96; n = 1,000, 3.10. Expected seed SD on 30 items: 7.45 pp at avg@1, 1.86 at avg@16 | BH:378-391, BH:970-972 | confirmed [OD] |
| 45 | Paired McNemar for 5 pp: 312 / 626 / 940 items at ψ .1 / .2 / .3. Non-inferiority at 3 pp: 873 / 1,745. Holm m = 8: p < 0.00625 | BH:526-536, BH:966-969 | confirmed [OD]; assumes independence |
| 46 | Implied single-model ICC: DROP 0.54, RACE-H 0.09, MGSM 0.28. Simulated paired deff 1.01–2.96 | 2411.00640 T4; BH:1315-1337 | unverified for our suite |
| 47 | With 2,200 items at ψ .2, the smallest NI margin is 2.7 / 3.1 / 3.5 / 4.6 pp at paired deff 1.0 / 1.3 / 1.7 / 3.0. A 3 pp NI claim needs 1,745 / 2,268 / 2,966 / 5,233 items. A category of 169 items detects only ≥ 12.6 pp. With ICC 0.1, 100 templates cap effective n at 1,000 | BH:1339-1354, BH:1490-1502 | confirmed [OD] |
| 48 | Contamination and label errors:<br>• GSM1k v4 drops up to 8% (not 13%);<br>• retro-holdouts inflate up to 16 pp;<br>• spurious rewards: +21.4 random vs +29.1 ground truth (Qwen2.5-Math-7B);<br>• Nemotron-3-Nano-4B trains on data seeded from `cais/hle`;<br>• HLE-Verified certifies 641 of 2,500 items | BH:882-884, BH:896, BH:363 | corrected / confirmed |

### 2.7 Device rooflines and cost

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 49 | Qwen3.5-2B Q4_K_M decode at 0 / 32k context and short prefill:<br>• worst laptop: 16 / 12 tok/s, prefill 66;<br>• M1: 41 / 31, prefill 555;<br>• RTX 4050 Laptop: 125 / 96, prefill 8.5k | calibrated on llama.cpp #4167 / #15013 | SM:532-542 | unverified (calibration [UV]; GPUs reach 60–85%) |
| 50 | Prefill on the worst laptop: Qwen3.5-2B 134 s at 8k, 645 s at 32k, ≈ 72 min at 128k; MiniCPM5-2B 1,747 s at 32k | 0.18 TFLOPS [UV] | SM:558-567, SM:929 | unverified |
| 51 | KV per token at f16: Qwen3.5-2B 12,288 B; MiniCPM5-2B 43,008; Qwen3-4B 147,456; gpt-oss-20b 24,576 | config.json | SM:474-486, SM:929 | confirmed |
| 52 | Long-CoT time for one 20k-token answer: Qwen3.5-2B 22.6 / 9.0 / 2.9 min (worst CPU / M1 / 4050); MiniCPM5-2B 28.9 / 11.5 / 3.7. Up to 71 min at 40k. 81,920 tokens is 76–114 min; that is Qwen's *recommended* budget, not the one behind its table | single stream | SM:1493-1503; BH:877-878 | unverified (roofline) / corrected |
| 53 | The CPU parallel-sample crossover k* is ≈ 4 (practically 2–4); on an RTX 4050 it is ≈ 68 | optimistic | SM:372-381 | unverified |
| 54 | 8 exemplars × 300 tokens = 2,400 tokens of prefill, 27–53 s at 45–90 tok/s | | BH:1206, BH:1507 | confirmed [OD]; 38–77 s at feas-runtime's corrected 31–63 tok/s |
| 55 | SFT: 109M tok/h on an H100 at 35% MFU, $23 per billion tokens at $2.50/h. Pretraining a 2B on 36T: ≈ 346,671 H100-h ≈ $0.87M. HF Jobs: A100 $2.50, H200 $5.00, L40S $1.80; no H100 | | SM:605-609, SM:928, SM:967 | confirmed [OD]; H100 price unverified |
| 56 | Tiers:<br>• $300 ≈ 120 H100-h: SFT plus ≈ 2.5×10⁵ rollouts;<br>• $3k ≈ 1,200: adds OPD, ≈ 10⁶ rollouts, QAD and a 0.8B model;<br>• $30k ≈ 12,000: adds 100B tokens of mid-training, ProRL-scale RL and a 4B tier.<br>Evaluation: comparators ≈ 100–300 GPU-h; a LoRA-tuned comparator 50–200 GPU-h | | SM:633-642; BH:817, BH:827 | unverified (prices [UV]) |
| 57 | Monte Carlo P(beat prompted gpt-oss-20b) at $300 / $3k / $30k:<br>• base case 0.34 / 0.80 / 0.93;<br>• 20B prior at 75%: 0.02 / 0.24 / 0.48;<br>• 2B prior at 35%: 0.07 / 0.44 / 0.71;<br>• gains halved: 0.12 / 0.33 / 0.51 | 20,000 draws | SM:679-681, SM:982-986 | unverified (prior-dominated; do not quote) |

---

## 3. Recommendations as concrete design decisions

**D1. Claim scope.** The only headline comparison is in-app and full-system. It names each comparator with effort, quantisation, tool setting and total *and* active parameters (SM:1008, BH:568-584). Wording follows the highest rung passed (BH:1215).

**D2. Measure before training.**
- Build one frozen harness: the real Rust sidecar, the shipped GGUF, a pinned llama.cpp commit, fixed threads and a stated KV type (BH:466-472, BH:503-507).
- Comparators that do not fit the laptop run on a rented box with identical prompts and parsers, labelled "comparator hardware differs".
- The pilot's first job is to replace the two priors behind every P(beat): 45% for the prompted 2B and 60% for the prompted 20B (SM:659-661, SM:1563).

**D3. Pre-registered comparators** (BH:474-484, SM:1563):
- 2025 anchors: gpt-oss-20b at MXFP4 (low, medium and high effort, each with and without a code tool), Qwen3-30B-A3B-Thinking-2507, and one 24–27B dense model.
- 2026: Qwen3.6-35B-A3B and Gemma 4 26B-A4B, plus Qwen3.8-27B and Qwen4-35B-A3B as stretch.
- Small peers: MiniCPM5-2B, Qwen3.5-2B, Qwen3.5-4B and VibeThinker-1.5B.

**D4. The comparator fairness ladder is mandatory:** zero-shot → k ∈ {0, 8, 32} exemplars retrieved from our training split by one shared retriever → a LoRA-tuned comparator (S1) (BH:1209-1215, BH:1364). If the exemplar rung erases the lead, say "our data is the advantage".

**D5. Statistics.**
- Paired, template-clustered SEs or a template-level bootstrap; t(G−1) or a wild bootstrap below about 40–50 templates [UV].
- Holm across claims.
- NI margins: −3 pp on the app suite, −5 pp on public suites.
- k = 8 samples per item for ≥ 300 items, k = 16 below 100; Beta or Clopper-Pearson near the ceiling (BH:509-524, BH:1351-1355).

**D6. Suite sizing.**
- Estimate the paired ICC on a 400–600-item pilot sampled as whole templates.
- Plan for about 2,300–3,000 items over at least about 150 templates. That allows 3 pp NI at paired deff ≤ 1.7 (BH:1348).
- Report the template count, the paired ICC and the effective n with every headline.
- Make per-category claims only at about 12 pp or more.

**D7. Sets.**
- Never base a claim on AIME 2024, MATH-500, GSM8K, IFEval, MMLU, Arena or Arena-Hard, or raw HLE (BH:579-583).
- Use IFBench, BFCL v4 with When2Call, τ²/τ³ pass^k, HLE-Verified, SimpleQA Verified, post-cutoff MathArena and LCB windows.
- Quote irrelevance and over-calling next to every tool win (BH:922).
- Publish the negative rows (BH:560).

**D8. Contamination audit** (BH:540-546, BH:1365):
- 13-gram overlap, embedding near-duplicates and an LLM rephrase judge, applied to our corpus *and* teacher outputs;
- no data seeded from any eval set;
- an A-fresh set of ≥ 300 human-written items after the freeze;
- a fresh-versus-public delta check;
- a Benchmark Transparency Card.

**D9. Budget-matched reporting.** Every accuracy carries tokens (median and p90), wall-clock time on the reference laptop and peak RSS. Report at the product budget (inline ≤ 150 tokens; agent ≤ 800 tokens, ≤ 67 s; BH:610) and at the vendor budget. pass@k is admissible only if the product runs k samples with a verifier (BH:420).

**D10. Base by bake-off at shipped quantisation.**
- CPU arms: Qwen3.5-2B, MiniCPM5-2B (and its SFT checkpoint), and VibeThinker-1.5B as a maths reference.
- GPU arm: Qwen3.5-4B (cross-track feas-models, distill-rl).
- Weigh MiniCPM5-2B's maths lead against 2.7× the prefill, 3.5× the KV and 1.79 GB at Q5_K_M.

**D11. App maths is tool-integrated.** The model writes formulas, queries or programs, and Rust computes (SM:1414-1418). There is no long thinking on the CPU tier. Any "deep think" mode is opt-in, limited to GPU or Apple silicon, and later (SM:1521, SM:1574).

**D12. Quantisation by measurement.** Measure Q4/Q5/Q6 on the shipped GGUF in the product's thinking mode. Use QAD if a Q4 loss exceeds about 3 pp, and keep τ² Q4 loss ≤ 5 pp (BH:608, SM:1571). Settle T8's cap first (O5).

**D13. Knowledge is never claimed.** Use workspace retrieval and calibrated abstention. Keep the hallucination rate ≤ 15% with abstention (T7, BH:609), and report abstention-aware scores.

**D14. Staged spend** (SM:722-732, corrected):
- Pilot (≈ $300–500): baselines, then SFT and a small RLVR run on two bases. Gate: ≥ +8 pp in-domain over the prompted base at shipped quantisation, with no restraint regression.
- Main (≈ $3k): SFT; OPD only if the teacher-gap pilot passes (distill-rl); RLVR over many environment variants with a random-reward control on two base families; QAD.
- $30k only for a 4B tier or research.
- 30% of every tier to evaluation.

**D15. Test-time compute.** At runtime, verify-and-retry against exact Rust verifiers, k ≤ 2–4 on CPU. Use PRM or MCTS search only offline, as a trace engine (SM:1270-1273, SM:1542-1546).

**D16. Publication.** Publish the pre-registration hash, harness, prompts, seeds, raw outputs and grader code. Publish S1 whatever it shows (BH:558, BH:564). Get one external reproduction before any public comparative claim (BH:565).

---

## 4. Corrections and overclaims removed

**benchmarks-honesty** (FC-1/FC-2 at BH:871-922; GF-0/GF-9 at BH:1034-1383):
- **"Domain-tuned small beats large by 8–20 pp" is withdrawn.**
  - Qwen3-4B-2507 is a version effect.
  - xLAM-2-3b wins a sub-score but loses overall and on irrelevance.
  - LFM3's +8.6 is +5.3 against Qwen's own number.
  - TinyAgent-1.1B, Octopus and LoRA Land's 2B bases are ties, and Arctic is a 7B tie on BIRD-test.
  - Rank-1 gain cut to **0 to +5 pp** against an exemplar-prompted 20B.
- **MiniCPM5-2B "close to gpt-oss-20b" is cross-source.** It is not a densing-law fit point. Tier B is downgraded to **unproven**, and AA numbers are removed.
- **gpt-oss-20b is the easiest 20B-class comparator** (weak knowledge, budget-hungry), so a win over it must not be generalised.
- **Corrected numbers:**
  - T6 anchor 57.5 (with tools) → **37.1** (no tools, low effort);
  - "23–51" → **19–51**;
  - overthinking savings → **5–15 s**;
  - GSM1k → **8%**;
  - "+15 to +50 pp maths" (VibeThinker started from an untuned maths base) → unknown from a post-trained 2026 base.
- **Withdrawn framings:**
  - the Q4 "collapse" as fact;
  - "2,200 items support 3–5 pp" (now sized by paired effective n);
  - "2–3.6 bits/param" as one range;
  - "same-card is cleanest";
  - "many-shot ICL ≈ fine-tuning";
  - lookup memory as a technique;
  - "uniform LiquidAI bias" (it is specific to IFBench).
- **Targets:**
  - T1 becomes NI (−3 pp) to every exemplar-prompted comparator, with superiority secondary, needing 1,068–1,884 items at paired deff 1.7–3.0;
  - T3 and T4 become stretch targets with vendor-only evidence.

**scaling-math** (FC verdicts SM:904-930, overclaims SM:1021-1034; GF G0–G11):
- **Capacity floor:** 0.15 nats becomes **0.05–0.11** (Joint-MoE fit 0.07–0.08). Looped models are narrowed to "reasoning per parameter only".
- **Inference-optimal table:** 2B is optimal at **10¹³–10¹⁴** tokens.
- **Knowledge:** 0.47 vs 5.25 GB becomes **≈ 0.17 (Q4) vs ≈ 4.0 GB**.
- **Out-of-fit outputs:** Busbridge at ≥ 10¹¹ tokens and the ScaleRL fractions below 1.5k GPU-h.
- **RL claims:**
  - low-data RLVR "+13 to +30" → **−9.4 to +30.6**;
  - "ProRL at most +3–8" refuted (**+10.6 to +19.6**);
  - "post-training only sharpens" is disputed, not settled.
- **Maths:**
  - "never closes a 50-point gap" generalised from one base, and the gap is **62.1**;
  - "P ≤ 0.01 at every tier" → parity with gpt-oss-20b *low/medium* is likely on paper; *high* not shown; *with tools* no evidence.
- **Benchmarks:** MiniCPM5-2B "already matches or beats" on IFBench and BFCL is cross-source.
- **Q4 penalty prior:** anchored on a mislabelled single cell (Bolt is Gemma-based); the 20-row mean is ≈ −2.
- **Forecast:** "P = 0.80, probably will" is prior-dominated.
- **SFT prior:** +10 / +20 / +32 → **+8 to +20 (mode ≈ +12)**.
- **Wording:** "ten times its size" → "ten times its total parameters, about twice its active".

---

## 5. Contradictions

### 5.1 Within these files

| # | Conflict | Resolution |
|---|---|---|
| C1 | BH §0 and SM §7 say "23–51 pp"; BH §11 says 19–51 | 19–51 (BH:874, SM:925) |
| C2 | BH T6 allows ≤ 4,096 thinking tokens for fresh maths, but T8 caps agent tasks at 800 tokens (≤ 67 s). 4,096 tokens is 3.8–5.7 min at 12–18 tok/s | Open (my observation). Label T6 a benchmark budget, not a product budget |
| C3 | T8 caps weights at ≤ 1.5 GB while both files recommend Q5_K_M/Q6_K (Qwen3.5-2B Q6_K 1.64 GB; MiniCPM5-2B Q5_K_M 1.79 GB) | Open; owner decision O5 |
| C4 | SM §0 says "probably will beat (0.80)"; BH GF says NI is the honest expectation; SM FC says unverifiable | GF and FC win: no probability is quoted |
| C5 | BH §4.3 and SM §1.9 use MiniCPM5-2B ≈ gpt-oss-20b on GPQA as a densing observation | BH FC-2.2: cross-source, does not count |
| C6 | Tier B is "UNPROVEN" (BH FC-6) but "likely on paper" for maths vs low/medium effort (SM G11) | Compatible: likely on authors' numbers, unproven in one harness |
| C7 | Expected in-domain gain: +10 to +32 (SM body), +8 to +20 over the base (SM FC), 0 to +5 over an exemplar-prompted 20B (BH GF) | Different reference points. A large gain over our base can still mean parity with a fair comparator |
| C8 | RLVR: −9.4 to +30.6 from an untuned base (SM FC) vs +1 to +5 after SFT (BH GF, Arctic) | Plan on +1 to +5 after SFT |
| C9 | 2B Q4_K_M weights: 1.21 GB (BH formula) vs 1.34 GB (SM, real Qwen3.5-2B GGUF) | Use measured GGUF sizes; the difference is embeddings |

### 5.2 With other tracks

| # | Conflict | Note |
|---|---|---|
| X1 | **Base.** feas-models defaults to Qwen3.5-4B (4.66B, not 1–2B). SM GF leans toward MiniCPM5-2B for maths. feas-train-eval and arch-quant propose two tiers (~2B CPU, 4B GPU). distill-rl pilots Qwen3.5-2B, MiniCPM5-2B and MiniCPM5-2B-SFT | Bake-off (D10); the 1–2B ambition applies to the CPU tier |
| X2 | **Independent maths evidence.** ttc-rel's Sober Look [IR] puts the best 1.5B at 33.0 vs 72.7 for gpt-oss-20b medium, same harness, against SM G11's cross-source "likely parity" | Sober Look predates VibeThinker and MiniCPM5, so it is not a refutation. It is the only IR point, and it shows a 40-point gap: treat parity as unproven |
| X3 | **ProRL reproduction.** SM FC #17 says "not independently reproduced"; distill-rl says Sober Look kept 100% of its AIME24 gain | distill-rl is probably right for AIME24. The verdict is unchanged: NC licence, and above the $3k tier |
| X4 | **Design effect.** feas-train-eval still quotes "deff 3.1 → ≈ 710 effective" (BH FC row 24) | Superseded by BH GF-8: measure the paired deff. data-math's clustered sizes agree with GF-8 |
| X5 | **CPU prefill.** BH uses 45–90 tok/s; feas-runtime corrects it to 31–63; SM's roofline gives 66 for Qwen3.5-2B | BH's prefill-based figures may be about 1.4× optimistic |
| X6 | **Knowledge ratio.** 10.5× (BH), 6–24× (SM GF), 11.1× (arch-quant), 8.5× (data-math), 8–12× (distill-rl), up to 28.6–33.6× at int4 (ttc-rel) | Quote "about an order of magnitude, wider at int4"; all are synthetic-data ceilings |
| X7 | **Thinking budget.** distill-rl allows ≈ 256 thinking tokens per CPU turn; ttc-rel defaults to non-thinking (thinking raised hallucination 8.65× on Qwen3-4B); BH T6 allows ≤ 4,096; maths parity needs 20–40k | CPU default: non-thinking or ≤ 256 tokens. Benchmark claims at larger budgets must state the budget |
| X8 | **Q4 penalty.** feas-models reports Qwen3.5-4B Tau2 ≈ −13 at Q4. feas-train-eval says the "cliff" was measured in thinking mode. SM FC gives a 20-row mean of ≈ −2 | The average is small and specific agentic tasks may be larger. Measure in the product's mode |
| X9 | **LoRA Land.** BH GF gives +9.5 best-of-10 (2B bases tie); arch-quant gives a mean fine-tune of +2.7 | Compatible slices; neither shows small beating large |
| X10 | **Inline tier.** SM §4.5 calls sub-1B parity "well supported" (FLAME 60M). native-model and ttc-rel say FLAME is formula repair against 2021 Codex and no tuned sub-1B reaches large-model accuracy | native-model wins: accuracy unknown until a bake-off. BH bars 20B claims for this tier (BH:613) |
| X11 | **Telemetry.** BH §6.3 wants "real usage, consented" phrasings for A-fresh; `docs/SPEC.md:2034` (via ttc-rel) says no telemetry, ever | Owner decision O8 |
| X12 | **LFM3-1.7B.** BH uses it as an evaluation peer. feas-models excludes it (revenue cap), and the pinned `llama-cpp-2` lacks `lfm3` (feas-runtime) | Evaluation only, on a newer llama.cpp |
| X13 | **Cost.** SM assumes an H100 at $2.50. feas-train-eval says HF Jobs has no H100 and puts the intel programme at $0.8k–8.8k | Same magnitude; rescale by the real price |

---

## 6. Risks and open questions

**Risks**
1. **Unmeasured priors drive decisions** (SM:784).
2. **The exemplar rung may erase the lead** on a template-generated suite (BH:1200-1203).
3. **The suite may be underpowered.** The model×template interaction is likely large, because one model trains on sibling generators (BH:1337).
4. **±5–20 pp of harness noise** under every vendor-derived target and base prior (BH:1043).
5. **PTQ penalties are larger for heavily over-trained small bases** (2.21× a 20B's, as a trend; SM:391-393). Int4 cuts knowledge capacity (BH:1250). The non-thinking Q4 penalty is unmeasured.
6. **MiniCPM5-2B's maths rows** have undisclosed budgets and possible overlap with post-training data, and its GPQA † is [UV] (SM:1471-1483).
7. **Teacher outputs can carry benchmark contamination** (BH:543). Vendor data is often seeded from benchmarks (BH:896, BH:1365).
8. **Device numbers are rooflines** on a [UV] CPU calibration (SM:550-552). Prices are [UV], and a 2× price error is a 2× change in hours (SM:789).
9. **Licences.**
   - ProRL, xLAM-2 and Octopus are non-commercial.
   - LFM3 has a revenue cap.
   - Gemma 3's derivatives clause is [UV] (BH:939); Gemma 4 is Apache-2.0 per its card metadata.
10. **RL fits do not transfer across environments** (SM:326). Spurious rewards work on Qwen bases (BH:884).
11. **Any "smarter than 20B" or "ten times its size" copy without qualifiers would mislead** (BH:576-584).

**Open questions** (BH:640-646, SM:794-803, SM:1601-1613)
1. What are the measured app-suite scores of the prompted 2B candidates and of gpt-oss-20b (each effort level, with and without tools) at the shipped quantisation and equal budgets?
2. What is the app suite's paired ICC, and how many templates does it need?
3. How much of the lead survives the exemplar and LoRA rungs?
4. Does the Q4 agentic loss hold in non-thinking mode, and does QAD recover at least 75% of it?
5. How large is the tool-integrated-reasoning gain at 2B?
6. What are the measured decode and prefill rates on an RTX 4050 Laptop, an M1 and a 4-core DDR4 laptop? Does MiniCPM5-2B's prefill rule it out for the CPU tier?
7. What is vLLM's generation throughput for a 2B hybrid? (The assumed 10–40k tok/s drives RL and OPD cost.)
8. Do independent reproductions of VibeThinker-1.5B and of the MiniCPM5-2B maths rows exist? Does AA's GPQA 70.2 hold up?
9. Does llama.cpp lazily mmap Gemma 4 PLE rows (BH:1235)?

---

## 7. Decisions only the owner can make

| # | Decision | Recommended default |
|---|---|---|
| O1 | Is a public "beats 20B" claim a goal? | **No public comparative claim at first release.** Internally, gate on NI (−3 pp) to exemplar-prompted gpt-oss-20b and Qwen3.6-35B-A3B on the app suite. Public wording only after a passed pre-registered row, S1 published, and one external reproduction |
| O2 | How to read "beats ~20B in raw intelligence, including complex maths" | **Reframe it as "matches 20B-class models on the app's jobs, with exact maths via the engines".** Raw intelligence is not reachable (§9) |
| O3 | Size class | **Two tiers:** ≈ 2B as the CPU/8 GB default, and 4B as an optional 6 GB-GPU tier |
| O4 | Budget | **Approve evaluation first:** harness baselines, comparators (≈ 100–300 GPU-h) and a ≈ $300–500 pilot. Hold ≈ $3k behind the gate. Defer $30k. 30% to evaluation |
| O5 | T8 weight cap of ≤ 1.5 GB | **Raise it to ≤ 1.8 GB** so a 2B can ship at Q5_K_M. The alternative is to keep 1.5 GB and require QAD to Q4 |
| O6 | "Deep think" long-CoT maths mode | **Not in the first AI release.** Later, opt-in on GPU or Apple silicon only, with visible time estimates |
| O7 | Parameter wording | **Always "total parameters", with active parameters stated.** Never "smarter than", "20B-class intelligence" or "knows more" |
| O8 | Source of fresh human-phrased evaluation items | **Hired or assigned writers** with no training-data access, at least 300 items per release. No user data (no telemetry). Any opt-in donation scheme is a separate decision |
| O9 | What to publish | **Harness, prompts, seeds, raw public-set outputs, pre-registration hash and a Transparency Card.** The app suite stays sealed; publish its method and aggregates |
| O10 | 1.0 groundwork | **None.** Neither file needs a 1.0 change; the harness is built after 1.0 against the real Rust store |

---

## 8. Merged technique ledger

This merges BH GF-9 (ranked for credibility) with SM G10 (ranked by gain). Gains are for a 1–2B model on the app suite unless stated. Evidence is rated after FC and GF.

| # | Technique | Expected gain (range) | Evidence | Cost | Tier | Verdict |
|---|---|---|---|---|---|---|
| 1 | One frozen harness for baselines and comparators: shipped GGUF, equal budgets, each comparator under its own settings, with and without tools | Decides every claim; removes 4–46 pp of harness noise | strong (method) | ≈ 100–300 GPU-h | both | **adopt (first)** |
| 2 | Comparator ladder plus paired, template-clustered stats sized by paired effective n | 0 pp; stops vanishing claims. NI 2.7–4.6 pp on 2,200 items | strong | low to medium | both | **adopt** |
| 3 | Fresh, post-cutoff and held-out-template sets plus a contamination audit including teacher outputs | Avoids 8–16 pp of illusory gain | strong | low–medium | both | **adopt** |
| 4 | Base bake-off (Qwen3.5-2B, MiniCPM5-2B, VibeThinker-1.5B; 4B for GPU) | 43–58 pp AIME/HMMT spread; about 25 pp on IFBench (cross-source) | moderate (vendor, unreplicated) | ≈ $50 | both | **adopt** |
| 5 | SFT on engine-verified, rejection-sampled teacher traces with a diverse mix | +8 to +20 over the base (mode ≈ +12); 0 to +5 over an exemplar-prompted 20B | moderate–strong (over the base); weak for superiority | $50–300 | both | **adopt** |
| 6 | Tool-integrated reasoning (the model writes formulas and queries; Rust computes) | +7 to +20 AIME for gpt-oss-20b; unknown at 2B; +1–3 on GPQA | moderate [AR] | engineering plus data | both | **adopt** |
| 7 | Retrieval-aware training: Tool RAG, negatives, 0–2 retrieved exemplars | +1.2 at 1.1B, +1.9 at 7B; basic RAG −4.0 | moderate | low | both | **adopt** |
| 8 | Calibrated abstention plus workspace retrieval | Accuracy +0; large gain in abstention index | moderate | low–medium | both | **adopt** |
| 9 | Execution-reward RLVR over many environment variants, mixed difficulty, random-reward control, two bases | +1 to +5 after SFT (median ≈ +3); −9 to +31 per narrow task from an untuned base | moderate | $100–1,000 | agent | **pilot, then adopt** |
| 10 | QAD/QAT or Q5_K_M/Q6_K when the measured Q4 loss is > ~3 pp | ≈ 2 pp on average; up to 9–26 on some agentic tasks (one run) | moderate | $50–200 or +0.2–0.4 GB | both | **adopt** (measure first) |
| 11 | Variance control (k ≥ 8, seeds, clustered bootstrap, Bayesian intervals for small n) | Prevents ±7 pp swings | strong | low | both | **adopt** |
| 12 | Runtime verify-and-retry against exact Rust verifiers, k ≤ 2–4 on CPU | +2 to +15 (bodies); +1 to +5 per repair with grammar on (ttc-rel) | moderate | latency ×k | agent | **adopt** (engine-gradable features) |
| 13 | Hybrid-attention base plus KV-prefix caching | 128k in 2.6 GB vs 13 GB; 2.7× cheaper 32k prefill | strong | none | both | **adopt** (weigh against #4) |
| 14 | OPD from a licence-clean mid-sized teacher with stochastic horizons | +1 to +12 (8B evidence); weak at ≤ 1.7B in thinking mode | moderate | $100–250 | agent | **pilot** |
| 15 | Offline search (MCTS, PRM or exact-verifier rollouts) as a trace engine | rStar 1.5B +23.6 on MATH from self-evolved training | moderate [AR] | small with exact verifiers [UV] | agent | **pilot** |
| 16 | Thinking budgets plus an overthinking penalty | −12 to −23% tokens; 5–15 s | moderate (one paper) | trivial | agent | **pilot** |
| 17 | Label-error audit; no benchmark-seeded data; no judge tuning | 0 pp; credibility | moderate | low | both | **adopt (policy)** |
| 18 | Long-CoT maths to AIME level (VibeThinker-style) | Claimed parity with gpt-oss-20b medium; 20–71 min per problem on CPU | weak–moderate | $3k–10k | GPU | **skip** for the first release |
| 19 | ProRL-scale RL | +10.6 to +19.6 AIME from a weak base, less from a strong one | moderate (IR on AIME24) | ≈ 16k H100-h; NC | agent | **skip** |
| 20 | Runtime PRM/MCTS search | +8 to +40 MATH-500, shrinking with policy strength; fails AIME24 at 1B | moderate [AR] | hours per problem on CPU | GPU | **skip** |
| 21 | Mid-training on ≈ 100B domain tokens | 0 to +10 (mode +4) | weak–moderate | ≈ $3.5k | agent | **skip** (v1) |
| 22 | Sub-4-bit QAT | Footprint −25–40% claimed; collapse risk | weak | $1–5k | — | **skip (P1)** |
| 23 | Lookup memory (memory layers, Engram, SCONE, n-gram tables) | Buys knowledge per FLOP, not per byte; 5–11 GB tables | negative for our cap | high | — | **skip** (Gemma 4 PLE mmap stays a base experiment [UV]) |
| 24 | Pretraining, continued pretraining, looped architectures | None at ≈ $0.87M per 36T tokens; no `ouro` in llama.cpp; ≈ 4× decode cost | strong (negative) | > $0.8M | — | **skip** |

---

## 9. Can a 1–2B model beat 20B-class models here? (corrected answer)

| Axis | Answer | Evidence and condition |
|---|---|---|
| Raw general intelligence vs late-2026 20B-class models | **No** | Same-card gaps 19–51 pp; SWE-V 0.4–46 vs 52–75; knowledge 6–24× |
| Knowledge recall | **No** | 0.17–0.63 GB vs ≈ 4 GB of storable facts; the fix is retrieval plus abstention |
| Science QA (GPQA-D) | **Open** | MiniCPM5-2B 70.2† ([UV], cross-source) vs 71.5; VibeThinker 46.7 |
| Competition maths without tools vs gpt-oss-20b low or medium | **Likely on paper, unproven** | 86.5 and 74.4 vs 72.1 (medium) and 37.1 (low). The only independent harness shows a 1.5B at 33.0 vs 72.7. Needs 20–40k tokens; unreplicated |
| Maths vs gpt-oss-20b high | **Not shown** | −5.2 (MiniCPM5-2B), −17.3 (VibeThinker) |
| Maths vs gpt-oss-20b with tools | **No evidence** | The best 2B without tools is 12.2 below 98.7 |
| Maths at product budgets (≤ 1–4k tokens) | **No published data** | A 1.5B scores ≈ 12–15 on AIME25 at 0.5–1k tokens (cross-track data-math) |
| App tasks, full system, vs a zero-shot prompted 20B | **Plausible, untested** | No probability can be quoted (0.80 → 0.24 under an alternative prior) |
| App tasks vs a 20B given the same tools and exemplars | **NI plausible; superiority ≥ 5 pp has no ≤ 2B precedent** | Every ≤ 2B precedent ties; significant wins only at 7B. Report irrelevance with every win |
| App tasks vs a 20B fine-tuned on our data | **No** | P ≤ 0.04 (judgement); report S1 regardless |
| Footprint on default hardware | **Yes** | ≈ 1.2–1.8 GB vs 12.7–21.2 GB of weights. gpt-oss-20b does not fit 8 GB machines |

**Overclaims the fact-checkers removed from this answer:**
- "Domain-tuned small beats large by 8–20 pp".
- "P = 0.80, probably will".
- "MiniCPM5-2B already matches or beats gpt-oss-20b".
- A "0.15-nat floor that no method gets around".
- "The maths gap never closes", and its converse, "maths parity" stated without the 20–40k-token and no-tools conditions.
- "Ten times its size" without "total parameters".
- TinyAgent, LoRA Land, Octopus and Arctic presented as wins.
- The Q4 "collapse" stated as fact.
- AA numbers presented as independent support.

**One-line answer.** A 1–2B model will not beat 20B-class models on raw intelligence or knowledge. It may match older or lower-effort 20B models on verifiable maths, but only at budgets a laptop CPU cannot spend. Inside the app, with Rust doing the arithmetic, it can plausibly *match* a 20B-class model given the same tools and exemplars, in about a tenth of the weight memory. That stays unproven until the pre-registered, same-harness test runs.
