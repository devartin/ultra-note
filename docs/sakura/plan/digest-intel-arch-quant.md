# Digest: architecture/capacity and quantisation (intel track)

Prepared 2026-12-15 for the lead architect. Nothing here was trained, benchmarked or measured on hardware by us.

**Inputs.** Both were read in full: body, Fact-check (FC) and Gap-fill (GF).
- `AC` = `research/intel/architecture-capacity.md` (1,555 lines; FC from line 705, GF from line 954).
- `QI` = `research/intel/quantization-intelligence.md` (1,786 lines; FC from line 957, GF from line 1228).

**Precedence:** GF > FC > body; all numbers below are post-GF. `AC:757` means file:line.

**Cross-track context.** The bottom lines and targeted greps of four sibling digests: `digest-feas-models.md`, `digest-feas-runtime.md`, `digest-intel-distill-rl.md` and `digest-intel-data-math.md` (cited as feas-models, feas-runtime, distill-rl and data-math).

**Labels.**
- [A]: authors about their own work.
- [V]: vendor-run evaluation of its own model.
- [C]: a third party's single run, often a competitor.
- [R]: independently reproduced.
- [D]: our arithmetic.
- [SRC]: read in llama.cpp or binding source.
- [U]: unverified.

**Status.**
- **confirmed**: the number matches the primary source.
- **corrected**: substance holds, but the number, setting or reading changed. This includes claims the FC called refuted.
- **unverified**: not re-checked, abstract-only, or an assumption.

---

## 1. Bottom line

1. **Parameters cap knowledge, and no shape changes the cap.**
   - The ideal ceiling is about 2 bits of fact per parameter.
   - A 2B model holds **11.1×** less than gpt-oss-20b and **14.1×** less than a 20B dense model, counting non-embedding parameters (AC:740).
   - Junk-diluted real data can lower both ceilings 2–20× (AC:1094-1105).
   - Looping, latent CoT, depth and MatFormer do not raise the cap. Retrieval over the user's workspace is the only fix for the product's questions.
2. **Reasoning can be bought, but the architectural ways to buy it are weaker than first reported.**
   - Loop retrofits help at 0.8–1.7B at equal parameters.
   - At 4–9B, or against fair controls (matched training compute, or longer thinking at equal latency), the gains shrink or reverse (AC:1143-1159).
   - The loop cost was corrected to **≈50–75 H100-h** (AC:751), but loops were demoted to contested (AC:1431).
3. **Choose a base; do not invent one.**
   - One same-tokenizer family: about 2B for CPU and 8 GB machines, about 4B for 6 GB GPUs.
   - The choice is made by bake-off in a frozen in-house harness: hybrid (GDN or conv + ¼–⅓ attention) vs PLE vs dense.
   - For v1: no MoE, loops, latent CoT, pruning or pretraining.
4. **Quantisation never adds intelligence. The goal is to lose least.**
   - W8 loses about 0. Good 4-bit PTQ loses about 2–5% at 1–2B.
   - 3-bit costs reasoning models 15–40% and inflates CoT by up to +276% (QI:23-32).
   - **No ≤3-bit PTQ anywhere.**
5. **The multi-turn Q4 loss is model-specific and its cause is open.**
   - Qwen3.5-2B lost Tau2 61.48 → 35.85 in one third-party run.
   - BFCL compounding does not predict Tau2 across 7 models (QI:1062-1087).
   - Same-engine studies at 9–27B show no INT4 collapse for Qwen3.5-family hybrids (QI:1396-1397).
   - The lead hypotheses are now thin-margin amplification at small scale and/or the engine path. A ≈14–28 GPU-hour diagnostic decides (QI:1443-1508).
6. **QAD was downgraded from rank 1 "strong" to "moderate, gated".**
   - It was measured once: +1.2 over Q4_K_M, which is **46%** of the gap, and still 0.5 below Q5_K_M (QI:994-996).
   - distill-rl calls it mandatory; see §5.
7. **On x86, kernels decide the format.**
   - Q5_K and Q6_K have no x86 GEMM path, so they have the worst prefill.
   - Q8_0 has tinyBLAS, but at 2.0 GB it decodes too slowly (≈9.9 tok/s).
   - The lead hypothesis is a **Q4_K MLP / Q8_0 attention+DeltaNet / Q6_K embedding mix (1.42 GB)** (QI:1296-1388).
   - Apple: Q6_K/Q5_K_M. 6 GB GPU: 4B at Q5_K_M/Q6_K.
8. **A build trap can silently cripple CPU speed.**
   - With `SOURCE_DATE_EPOCH` set, or when cross-compiling, llama.cpp builds an SSE2-only backend with no repack and no tinyBLAS.
   - A plain AVX2 build crashes with SIGILL on pre-Haswell CPUs.
   - The fix costs nothing: dynamic CPU backends plus a CI assertion (QI:1319-1336).
9. **Design the fine-tune schedule for quantisation before training.**
   - Do not anneal the LR to ≈0. Use LAWA/EMA. Select checkpoints on quantised metrics. Require ≥80% RL-gain retention (QI:1702-1713).
   - The evidence is pretraining-scale, but adopting it is free and it cannot be retrofitted.
10. **Harness variance is as large as the gaps people quote.**
    - Same checkpoint, different harnesses: AIME24 48.3 / 47.0 / 32.0; MATH 54.1 / 40.5 (AC:996-1007).
    - The bodies' sample sizes had 50% power. Gates must be paired non-inferiority tests: ≈2,000 items per capability, and ≥1,100 multi-turn tasks × 3 trials (QI:1623-1638).
11. **"Beats 20B": no on raw intelligence, knowledge or complex maths.**
    - gpt-oss-20b runs at native MXFP4 on a 6 GB GPU with ≥16 GB RAM via `--cpu-moe` (QI:1579-1586).
    - Honest, still-to-measure claims:
      - the most capable model within the memory allotted to AI;
      - ≈3–15× faster first token on cold turns;
      - parity or better on **schema-bound, single-step, retrieval-backed** in-app tasks. Precedent exists at 2.7–8B, not at 1–2B for multi-step agentic flows (AC:1402-1411).
12. **This track needs no 1.0 groundwork.**

---

## 2. Key facts and numbers

### 2.1 Capacity, harnesses and reference models

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 1 | ≈2 bit/param at 1,000 exposures, ≈1 at 100. int8 lossless; int4 GPTQ 0.7 bit/param; a 32-expert MoE loses 1.3×. Embeddings counted only for used tokens | Synthetic bioS, ≤0.5B | 2404.05405; AC:50-57, AC:738-739 | confirmed [A] (a cross-track dispute over 0.7: §5) |
| 2 | Knowledge ratio vs gpt-oss-20b (MoE ÷1.3): 8.6× on total, **11.1× on non-embedding**; **14.1×** vs 20B dense | Qwen3.5-2B non-embedding 1.37B | AC:740, AC:846-851 | corrected (body: 8–10×) |
| 3 | 7/8 junk at 100 exposures → **20×** capacity loss (3× / 1.5× / 1.3× at 300 / 600 / 1,000). A domain tag → 2×. Repetitive junk is harmless. 2B ideal ceiling 343 MB → 17 MB → 171 MB with a tag | Synthetic R10–12 | AC:1059-1101 | confirmed [A]; MB figures [D] |
| 4 | URL tags save data: MeCo 33% (1.6B, 160B vs 240B tokens); EPFL 40% | Pretraining 1.5–1.6B | 2501.01956; 2505.16570; AC:1070-1090 | confirmed [A]/[R] |
| 5 | Densing law: density doubles every ≈95 days (R² 0.912), 12.4–14.3× per year. Compressed models are *less* dense than their parents | Base models | 2412.04315; AC:79-91, AC:746 | confirmed [A] |
| 6 | gpt-oss-20b: 20.91B total / 3.61B active; MoE in MXFP4; 12.8 GiB checkpoint; **GGUF 12.11 GB (≈4.64 bpw)**; Apache-2.0 | Evaluated at MXFP4 | 2508.10925; AC:743; QI:1015, QI:1571-1573 | confirmed [V]; size corrected |
| 7 | gpt-oss-20b low/medium/high: AIME25 37.1/72.1/91.7; AIME24 42.1/80.0/92.1; GPQA-D 56.8/66.0/71.5; MMLU 80.4/84.0/85.3; SWE-V 37.4/53.2/60.7. SimpleQA 6.7% with 91.4% hallucination | No tools | AC:742-744; QI:1561-1569 | confirmed [V] |
| 8 | Qwen3-1.7B AIME24: **48.3 / 47.0 / 32.0** across three harnesses (spread 16.3). Qwen3-4B-Base MATH 54.10 vs 40.5. Qwen3-1.7B "BFCL v3" 56.6 is the overall score; 87.9 is the non-live AST subset | Same weights | AC:996-1007 | corrected (harness-dependent) |
| 9 | A Sober Look (third party): seed swings 5–15 pp on AIME24, temperature ≤15 pp, hardware ≤8 pp, and 2–5 pp under strict control. SFT-on-traces gains replicate; most small-model RL gains do not | ~30 models, 1.5–7B | 2504.07086; AC:1009-1019 | confirmed [R] |
| 10 | Qwen3 base, 4B vs 1.7B: MMLU-Pro +13.82, MATH +10.60, GSM8K +12.35 | Same vendor harness | 2505.09388 T7–8; AC:887 | confirmed [V] |
| 11 | Gemma 4, same vendor table: E4B vs 26B-A4B MMLU-Pro 69.4 vs 82.6, τ2 42.2 vs 68.2, AIME26 42.5 vs 88.3. E2B vs Gemma 3 27B (no thinking): AIME +16.7 but MMLU-Pro −7.6 | Gemma 4 thinking setting unstated | AC:1263-1281 | confirmed [V] |

### 2.2 Shape: depth, hybrids, MoE, loops, pruning

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 12 | MobileLLM: depth alone **+0.9 / +1.1** (+2.7 / +4.3 is the whole recipe). Falcon-H1 deep shapes: −25–30% training and inference speed; "≈7–10B" is against 2024 models in the authors' harness | 125M/350M; 1.5B | AC:747-748 | corrected / confirmed with nuance |
| 13 | Hybrids beat homogeneous models by up to 2.9%. Attention ratio ~1:1 for quality, ~1:5 for efficiency | ≤3B | 2510.04800; AC:754 | confirmed [A] |
| 14 | LFM2-8B-A1B vs Qwen3-4B: decode 74.9 vs 31.0 t/s (2.4×); MMLU-Pro 37.42 vs 52.31; MATH500 74.2 vs 85.6. MoE prefill 0.65× Qwen3-1.7B's | HX 370, Q4_0; internal harness | 2511.23404; AC:287-288, AC:755 | confirmed [V] |
| 15 | Closing the Loop: "at equal inference compute the larger dense model is ahead or level on every benchmark". Retrofitted Qwen3-1.7B trails Qwen3-4B-Base (MMLU-Pro 34.52 vs 49.52). Cost 1.4–2.1k H100-h | 60B tokens, 3 steps | 2610.00673; AC:749, AC:864 | corrected |
| 16 | LoopRes: 1.7B 43.2 → 55.8, but SFT on 2× data reaches 49.5 (**50%** of the gain is compute). ~15–18k output tokens per question. **3.1B tokens ≈ 48–72 H100-h**. 4B+loop 45.8 vs its own 8B-SFT 42.9; 8B+loop 51.5 | ≤32k thinking | 2611.31094; AC:750-752, AC:1122-1123 | corrected (cost refuted) |
| 17 | No Free Loop (third party): 4B 82.7 → 82.3; 9B 86.5 → 85.9; 0.8B +4.1. **Budget forcing lifts the unlooped 0.8B 43.9 → 54.2, above the loop's 48.2.** TaH2: 4B+loop 49.6 vs 8B 56.1. UpLoop: 2.67× per-token cost | Qwen3/3.5 | AC:1124-1129 | confirmed [R]/[A] |
| 18 | Looped tool calling: Ouro-1.4B BFCL AST 78.7 beats a *broken* Qwen3-1.7B SFT (41.0) but loses to the released model (87.9) | v2 tables | 2608.18171; AC:753 | corrected |
| 19 | Pruning vs scratch: pruned init beats equal-token scratch; scratch matches it at equal total tokens. **No KD; 200B-token parent.** Ministral 3's MATH "win" is 60.1 vs 40.5, but Qwen's own harness gives 54.10 | — | 2606.14150; 2601.08584; AC:758-759 | corrected |
| 20 | Distillation cost: prune 4B → 2.5B with 50B / 100B tokens = 718–1,077 / 1,436–2,153 H100-h; a 2B from scratch on 4T tokens = 30–45k H100-h | 30–45% MFU; $2–3/h assumed | AC:439-450, AC:892-895 | confirmed [D]; price unverified |

### 2.3 Candidate bases and memory

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 21 | Qwen3.5-2B: 248k tied vocabulary; embeddings 0.509B = **27%**; 18 GDN + 6 attention layers; KV 12 KiB/token (0.375 GiB at 32k). 4B: 32 KiB/token | config.json | AC:764, AC:858-860 | confirmed |
| 22 | MiniCPM5-2B is untied: **2.52B total**, embeddings 21%, KV 42 KiB/token | config.json | AC:763 | corrected (body: tied, 13%) |
| 23 | AA-Omniscience non-hallucination MiniCPM5-2B 84.44 vs Qwen3.5-4B 13.64, but accuracy **9.13 vs 15.67**. It measures abstention, not calibration | Liquid-run | AC:762 | corrected |
| 24 | Gemma 4 E2B: 2.3B effective core + 2.35B PLE; official QAT Q4_0 text GGUF **3.35 GB** (E4B 5.15 GB); Apache-2.0 and ungated per the HF API; llama.cpp keeps PLE on the CPU | — | AC:1215-1260 | confirmed [V]/[SRC]; licence text and CPU speed [U] |
| 25 | Totals at 32k: 2B Q4_K_M 2.46 GB; 4B Q4_K_M 4.54; 4B Q6_K 5.33 (tight); 8B-A1B 5.83 (no headroom). AI budget: 8 GB laptop ≈2.5–3.5 GB; 6 GB GPU ≈5.0–5.4 GB usable | — | AC:351-364; QI:599-605 | [D]/unverified; stock GGUFs ~10% larger (feas-runtime) |

### 2.4 Quantisation quality

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 26 | KLD on Llama-3-8B: q8_0 0.00136; q6_K 0.00545; q5_K_M 0.01076; q4_K_M 0.02815 (imatrix) / 0.03127 (none); q4_0 0.07194; q2_K 0.332. Llama-3 is 2.47× Llama-2 at q4_K_M (cause disputed: LR decay) | RTX 4090 | QI:147-168, QI:1008 | confirmed exactly |
| 27 | LFM3-1.7B: BF16 81.8; Q8_0 81.4; Q5_K_M 80.9 (1.26 GB); Q4_K_M 79.2 (1.10 GB); Q4_0 77.9; **QAD-Q4_0 80.4 (1.05 GB)**. QAD closes 64% of the Q4_0 gap but **46% of the Q4_K_M gap**, and is 0.5 below Q5_K_M | llama.cpp, thinking, 4-benchmark mean, single run; GPQA-D SE 3.5 pp | 2612.00514 T28; QI:174-175, QI:993-994 | confirmed / corrected |
| 28 | QAD recipe: BF16 self-teacher, STE, forward KL over the full vocabulary, Q6_K embedding, Q8_0 activations, 20B tokens. Cost for the 2B: **$36–126 per 1B tokens**, $719–2,515 per 20B; 1–2 engineer-weeks; re-run per release | $2–3.5/h assumed | QI:422, QI:464-489, QI:1019 | confirmed [A]; cost unverified |
| 29 | MobileLLM-Pro PTQ −17 vs QAT **−0.4 (T17) or −0.73 (T5)** | 1B base benchmarks | QI:423, QI:997 | confirmed; internally inconsistent |
| 30 | Qwen3-4B-Thinking INT4: RTN −11.3 (g128); GPTQ −0.9; **AWQ +0.7**. INT3 AWQ −26.8 with +276% CoT. BFCLv4 multi-turn 52.12 / 50.88 / 31.38, with CoT +13.3% at INT4 | n = 100, single run | 2606.25519; QI:212-216, QI:247-250, QI:998-999 | corrected (AWQ sign) |
| 31 | 1.5B W3 AWQ: MATH-500 85.6 → 47.0, CoT 5.2K → 23.4K. KL concentrates on hesitation tokens; a penalty cuts CoT 12–23% | — | 2606.00206; QI:218-228, QI:1001 | confirmed [A] |
| 32 | R1-Distill-1.5B: W4 −2.1 to −2.4; W3 −7.6 to −18.6; KV4 KVQuant* −1.4. **QuaRot KV4 −46.6 is a Qwen2.5 QKV-bias artefact**. In-domain calibration: W3 GPTQ +9.8, AWQ +1.8 | — | 2504.04823; QI:205-211, QI:1002-1003 | confirmed; KV reading corrected |
| 33 | Qwen3 W4 GPTQ MMLU: 1.7B 60.0 → 55.7; 4B 69.7 → 67.6. 1.7B at W3 = 26.7 (chance) | — | 2505.02214; QI:219-223 | confirmed [A] |
| 34 | Long context at 4 bits: AWQ −1.8%, GPTQ −2.7%, NF4 −6.9%; non-English up to 5× more. ACBench: tool use −1–3% at 4-bit, real-world −10–15%; JSON degrades more | 7–72B; ACBench confounded | 2505.20276; 2505.19433; QI:305-310, QI:237-243, QI:1032-1034 | confirmed [A] |
| 35 | Precision law: 4 → 5 bits cuts PTQ loss 3.4×, 4 → 6 bits 9.3×; doubling N only 1.17× | ≤206B tokens | 2411.17691; QI:495-498 | confirmed [A]; out of range |

### 2.5 Multi-turn agents and hybrids under quantisation

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 36 | Qwen3.5-2B BF16 → Q4_K_M: overall −5.0%; agentic −13.6% (−8.7% without Tau2); **Tau2 61.48 → 35.85**; BFCL-v3 65.33 → 56.41; IFBench **+4.3**. 4B: agentic −1.0%, Tau2 75.06 → 61.74. **4B@Q4 beats 2B@BF16 on 21/21 (+15.16)** | NVIDIA Bolt cards; BF16 on vLLM, Q4 on llama.cpp; thinking; single run | QI:255-278, QI:534-539, QI:1004-1006 | arithmetic confirmed; [C] (relabelled from [IR]) |
| 37 | BFCL^5 compounding misses Tau2 by +10 to −34 across 7 models. The three largest losses are on hybrid recurrent models | Same cards | QI:1062-1087 | [D]; refutes "no special mechanism" |
| 38 | Same engine (vLLM), τ² BF16 → INT4: Qwen-3.5-27B 98.2 → 96.3; 9B 91.6 → 95.2; not significant. Quantisation **amplifies existing failure channels** (tool-name hallucination 19.5% → 38.3% at 31B) | 456 episodes per arm | 2607.27275; QI:1396 | confirmed [A] (GF) |
| 39 | GDN at 27B NVFP4: −0.52. Error lives in out/qkv/z, not in gates a/b; state error plateaus. A fused-GEMM bug corrupted only the gates (AIME 80.8 vs 86.7) while PPL improved | — | 2609.04098; QI:1397 | confirmed [A] (GF) |
| 40 | llama.cpp prefix reuse: episode divergence 37.4% (F16) → 82.5% (Q4_K_M), with no net accuracy change; the cache-erase endpoint leaves state intact. Running-state compression costs up to 11 points; llama.cpp keeps the state in F32 | Transformer; SGLang | 2609.04748; 2612.07603; QI:1398-1399 | confirmed [A]+[SRC] |
| 41 | Hybrid multi-turn in llama.cpp: `seq_rm` needs experimental `n_rs_seq`, otherwise re-prefill or checkpoint restore; the sidecar must implement `llama_state_seq_*` itself. Qwen's own Int4 releases leave all `.*attn.*` (incl. `linear_attn`) unquantised | — | QI:1401-1406 | confirmed [SRC]/vendor practice |

### 2.6 Runtime, kernels and speed

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 42 | x86 AVX2 prefill: Q4_0/Q4_K/IQ4_NL/MXFP4 are repacked; **Q8_0/Q5_0 use tinyBLAS; Q5_K/Q6_K/IQ4_XS are vec_dot only**. ARM i8mm repacks K-quants (no tinyBLAS) | llama-cpp-sys-2 0.1.161 | QI:1272-1308, QI:1010 | confirmed [SRC] |
| 43 | Build: tinyBLAS ON; `INS_ENB` OFF if cross-compiling or `SOURCE_DATE_EPOCH` is set (**SSE2 only**). AVX2 builds need a Haswell (2013+) CPU. `ggml_cpu_has_avx2()` reports compile time | `build.rs`, CMake | QI:1310-1336 | confirmed [SRC] |
| 44 | AVX-512 server pp512 (8B): Q4_0 97.4; Q4_K_M 87.7; Q8_0 71.4; Q6_K 59.8; Q5_K_M 58.2 | 2601.14277 T3 | QI:1342 | confirmed [A] (ratios only) |
| 45 | 2B on a 4-core laptop, cold turn (3k in + 150 out): Q4_0 39–69 s; Q4_K_M 43–76; mix 47–83; Q6_K 61–110. Q8_0 decode 9.9 t/s. The mix is 1.423 GB (Q5_K_M 1.435); attention + GDN = 34% of non-embedding weights | Illustrative | QI:1364-1371, QI:1423-1428 | [D] (hypothesis) |
| 46 | Worst-case 4-core: 2B Q4 decode 12–18 t/s, prefill 45–90 (feas-runtime: 31–63). **HX 370, Qwen3-1.7B Q4_0: prefill 2,019 / 1,491 t/s (1K / 4K), decode 60.8: a 4k prompt in 2.7 s, 23–46× faster.** A 2k-token trace: 113–167 s old CPU, ≈33 s HX 370 | LFM2 T3 | AC:40, AC:757, AC:873-900 | corrected (the CPU tier spans >30×) |
| 47 | Effective llama.cpp bandwidth ~59–73 GB/s for transformers, conv and LFM2-MoE; **31 GB/s** for Granite-4.0-H-Tiny (Mamba-2/MoE) | HX 370 | AC:238-251, AC:755 | [D]; kernel maturity varies |
| 48 | gpt-oss-20b with `--cpu-moe` on a 6 GB GPU: 3.6 GB VRAM at 32k, **≈10.2 GB of experts in RAM**, decode ≤24–47 t/s (bound), cold 3k turn 2.8–5.8 s vs 0.4–1.0 s for the 2B. A short tool turn touches 51–74% of a big MoE's experts | Bounds | QI:1512-1557, QI:1577 | [SRC]+[D]; unmeasured |

### 2.7 Evaluation statistics, schedule, and narrow fine-tunes

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 49 | The body's sizes give **50% power**. At 80% power, 2-point paired: 979 / 1,960 / 3,922 items (d = 5/10/20%). Non-inferiority at 2 points: 1,546. Bonferroni over 6: 2,617. τ-style 278 × 3: MDE 9–10.8; 1,100 × 3: 5.0. Clustered SEs up to 3× | McNemar | QI:1017, QI:1590-1621 | corrected |
| 50 | One pass@1 run on 30 AIME items at p = 0.4: SE 8.9, 95% CI ±17.5 | — | AC:1023 | [D] |
| 51 | PTQ error spikes with LR decay, "largely independent of data scale". LAWA ≥ cool-down after 3-bit PTQ. QAT share grows with tokens per parameter-byte; fusing with the cool-down saves 2.2–13.6% of tokens | Pretraining, 86M–2.2B | 2510.06213; 2509.22935; QI:1644-1678 | confirmed [A] |
| 52 | Q4_0 step ≈0.293σ. A 1%-σ RL delta moves 3.4% of codes; dot-product SNR ≈8.5, so RL gains are noisy but not erased | — | QI:1685-1700 | [D] |
| 53 | LoRA Land: **mean fine-tune +2.7 over GPT-4**; the "+10" is an oracle pick per task; base → fine-tune +38.7. GPT-4 keeps HumanEval (0.829 vs 0.433) and MMLU. Wins are mostly format/label tasks | ≤7B QLoRA | 2405.00732; AC:1300-1344 | confirmed [V] |
| 54 | xLAM-2: 8b BFCL v3 72.83 vs GPT-4o 72.08 (multi-turn 69.25 vs 47.62). **1b 58.90 ≈ DeepSeek-V3**, but single-turn AST −11.2 and **τ-bench 21.8 vs 52.9** in-domain. cc-by-nc-4.0 | — | 2504.03601; AC:1353-1398 | confirmed [A] |

---

## 3. Recommendations as design decisions

- **D1. Build the frozen in-house harness first; it is a hard gate** (AC:1025-1045; QI:1623-1638).
  - Pin code, templates and a rule-based extractor. Use vendor decoding per model, logged.
  - Use ≥30 seeds on sets under 100 items, with paired statistics.
  - A "beats" claim needs the 95% CI to exclude 0 **and** a margin over 5 pp.
  - Release gates are paired non-inferiority tests: ≈2,000 items per capability at a 2-point margin; multi-turn ≥1,100 tasks × 3 with clustered SEs and process channels.
  - Nightly KLD screen on ≥200k in-app tokens: mean ≤0.010, same-top ≥97%, ≥99.5% at tool-name positions.
  - Run the shipped GGUF through the shipped build on reference hardware.
  - Offloaded gpt-oss-20b is a reference arm. Vendor numbers are never in our rows.
- **D2. Retrieval-first with trained abstention.** Keep prompts at 1–4k tokens (AC:553).
- **D3. Two sizes, one family, one pipeline.** About 2B for CPU and 8 GB laptops; about 4B for 6 GB GPUs and 16 GB+ Apple (opt-in). See O1.
- **D4. Choose the base by bake-off in D1.**
  - Candidates: Qwen3.5-2B/4B, MiniCPM5-2B (2.52B; think-only per feas-models), and Gemma 4 E2B/E4B once their licence text is read.
  - Judge on quality at shipped quantisation, llama.cpp effective GB/s on our CPUs, and real long-context results (AC:253-259).
- **D5. Not in v1:** default MoE, loops, latent CoT, extreme depth, memory layers, pruning, MatFormer extraction, pretraining.
- **D6. Never ship ≤3-bit PTQ or ternary/binary models.**
- **D7. Choose the format per tier by measurement on the shipped flags.**
  - x86 2B: Q4_0, Q4_K_M + in-domain imatrix, or the mix. Not Q5_K/Q6_K (worst prefill), and not Q8_0 (decode).
  - Apple: 2B at Q6_K; 4B at Q5_K_M/Q6_K on 16 GB+.
  - 6 GB GPU: 4B at Q5_K_M, or Q6_K with ≤16k f16 / 32k q8_0 KV.
  - Inline: Q6_K.
- **D8. Build hygiene.**
  - Use `dynamic-backends`, or set `GGML_NATIVE=OFF GGML_AVX2=ON GGML_FMA=ON GGML_F16C=ON GGML_LLAMAFILE=ON` explicitly.
  - Never use `SOURCE_DATE_EPOCH` or unflagged cross-builds for x86.
  - Log system info at start-up. Fail CI without AVX2 and LLAMAFILE.
- **D9. KV and state.**
  - 2B: f16 KV up to 32k. 4B: f16 up to 16k. q8_0 beyond.
  - Never q4 K. Never quantise the running recurrent state; int8 at-rest checkpoints are acceptable (QI:644-649, QI:1730).
- **D10. Run the hybrid multi-turn diagnostic before any agent-tier format or base commitment** (QI:1443-1508).
  - Stage A, six 2B arms: vLLM BF16; llama.cpp BF16 with cache off and on; Q8_0; Q4_K_M with cache off and on.
  - Setup: τ² 278 tasks × 3 trials, fixed full-precision user simulator, batch 1, plus per-turn teacher-forced KLD.
  - Stage B adds Q6_K, the mix, partial protection, the 4B and a Gemma-4-E2B transformer control.
  - Decision rules are at QI:1479-1486.
- **D11. Use a quantisation-aware schedule** (QI:1702-1713).
  - Decay to ≥10% of peak. Checkpoint every 2–5% of steps; keep an EMA during RL.
  - The candidate pool is the endpoint, the LAWA average and their mean, **selected on quantised KLD plus the smoke suite**.
  - RL-gain retention must be ≥80%, otherwise QAD-after-RL or a higher format.
- **D12. Treat QAD into exact Q4_0 as a gated pilot** (QI:703-726, QI:1728).
  - Run it only if D7 formats fail size or speed, or RL retention is below 80%.
  - Recipe: forward KL; Q6_K embedding; 0.5–2B tokens first; branch pre-decay with the cool-down fused in.
  - The bit-exact round-trip test is mandatory. Re-run per release.
- **D13. Grammar-constrained tool calls everywhere.** They guarantee validity, not semantics.
- **D14. Length control.** Thinking caps, a hesitation penalty, and ≤+10% thinking tokens vs F16.
- **D15. Mixed precision as Stage B arms.** `attn_qkv`/`attn_gate`/`ssm_out` at Q8_0. `ssm_alpha`/`ssm_beta` at F16 only because it is free (QI:1441).
- **D16. Data.**
  - APIGen-MT-style verified synthetic trajectories on our schemas, from licence-clean teachers.
  - Source tags only if continued pretraining is added.
  - Fact-dense synthetic data with no one-off filler entities (AC:1110-1112).
- **D17. Short answers on CPU.** Long traces only on GPU and fast-CPU machines (AC:485-488, AC:777).
- **D18. "Beats 20B" policy as in §9.**
- **D19. No separate draft model.** See §5, item 2.

---

## 4. Corrections and overclaims removed

### 4.1 architecture-capacity.md

| Body claim | After FC/GF | Ref |
|---|---|---|
| 8–10× knowledge gap; GB figures as facts | 11.1× / 14.1× on a non-embedding basis; GB figures are ideal-data ceilings, 2–20× lower on real data | AC:740, AC:1094-1109 |
| "Pruning **plus distillation** beats scratch" (2606.14150) | That paper uses no KD; the KD evidence is Minitron, Ministral 3 and LFM2 | AC:758, AC:776 |
| LoopRes 60B tokens, 760–1,150 H100-h | 3.1B tokens, ≈48–72 H100-h; Closing the Loop costs 1.4–2.1k | AC:751 |
| Loops: "≤4B dense at equal FLOPs" → FC "looped 4B > SFT 8B" | Not established. Third party finds no gain at ≥4B; TaH2 leaves the 4B 6.5 behind the 8B. **Rank 9, contested; not a "beats 20B" lever** | AC:752, AC:1143-1168 |
| Closing the Loop says concurrent work finds loops behind | Partly inaccurate: TaH2 (adaptive) and SMELT (looped MoE) are ahead | AC:1135-1141 |
| Looped tool tables "images, no numbers" | Text in v2. Ouro loses to the released Qwen3-1.7B (78.7 vs 87.9) | AC:753 |
| MobileLLM depth +2.7 / +4.3 | Depth alone +0.9 / +1.1 | AC:747 |
| "1–12 min CPU prefills" for the CPU tier | Only the slowest 4-core machine; HX 370 does 4k tokens in 2.7 s | AC:757 |
| 1.7B ≈ gpt-oss-20b at low effort (AIME24) | Harness-dependent: 47.0 vs 32.0, against 42.1 | AC:745 |
| "Calibration is not size-bound" | It is an abstention metric, and the 4B answers 1.7× more items correctly | AC:762 |
| "Same-size tool spread ⇒ size not binding" | Does not follow: no 20B on that harness | AC:787 |
| "QAT/Q5–Q6 recovers 5–25 points" | One model; Q4 *raised* IFBench by +4.3 in the same table; measure first | AC:761 |
| MiniCPM5-2B ≈2.0B, tied, 13% embeddings | 2.52B, untied, 21% | AC:763 |
| Ministral MATH 60.1 vs 40.5 as a KD win; Falcon-Deep ≈7–10B | Qwen's harness gives 54.10; Falcon's references are 2024 models | AC:748, AC:759 |
| LoRA Land "+10 over GPT-4"; xLAM "small surpass large" (FC-6) | Oracle pick (mean +2.7). xLAM-1.5B loses single-turn AST and τ-bench (−31.1) even in-domain | AC:1313-1398 |

### 4.2 quantization-intelligence.md

| Body claim | After FC/GF | Ref |
|---|---|---|
| QAD rank 1 "strong": +1 to +3, 60–85% recovery, +5 to +20 multi-turn | +1.2 once; 46% of the Q4_K_M gap; below Q5_K_M; no multi-turn data. **Moderate, rank 8, gated** | QI:994-996, QI:1728 |
| "QAT wins accuracy and length [IR]" | Several vendors' own results, not [IR]. DiscQuant's numbers are INT3 and below BF16 | QI:996, QI:1000 |
| INT4 AWQ −0.7 | **+0.7**, within noise at n = 100 | QI:998 |
| Tau2 drop explained by BFCL compounding | Refuted across 7 models. GF ranking: thin margins > engine path > cache/noise > GDN fragility; state precision excluded | QI:1005, QI:1408-1413 |
| Bolt rows [IR] | [C]: a competitor's single run; engine per column unstated | QI:1004 |
| "Small models fragile to KV4 (−1.4 to −46.6)" | −46.6 is a QuaRot × Qwen2.5-bias artefact; KIVI deltas are noise. f16 KV on cost grounds only | QI:1003 |
| Q6_K/Q8_0 not repacked → slow; **v1 ships Q6_K on CPU** | Q8_0 has tinyBLAS; Q6_K/Q5_K have no x86 GEMM path. **Q6_K-on-x86 reversed**; the mix leads | QI:1010, QI:1376-1388 |
| Decode/dequantisation ratios from the README | GPU table; not CPU evidence | QI:1012 |
| `inkling2` keeps `ssm_beta`; protect alpha/beta | RAON1_MINI/GLM5_NEXT; protect qkv/gate/out instead | QI:1011, QI:1441 |
| gpt-oss-20b ≈11.2 GB | 12.11 GB GGUF (≈4.64 bpw) | QI:1015 |
| 2B beats any 20B runnable on **6 GB GPUs** | False with ≥16 GB RAM (`--cpu-moe`); true only within our AI memory budget. §13 replaced by GF.3.5 | QI:1016, QI:1579-1586 |
| KLD fit ⇒ "−11% or worse" at 2-bit | A 2-dof cross-model fit, 4.6× out of range; a damaged 20B can still beat a 2B | QI:1009, QI:1140-1142 |
| §11 sizes "resolve 2-point regressions" | 50% power; ×2.04 for 80%; non-inferiority gates | QI:1017, QI:1590-1638 |
| Q6_K "avoids the Tau2 collapse" | Never measured; the 4B lost 17.7% with flat BFCL | QI:1139 |
| RTN −11.3 as the Q4 headline; MobileLLM-Pro −0.4 | g128 is coarser than Q4_0 (g32); −0.4 vs −0.73 in the same paper | QI:997, QI:1146 |

---

## 5. Contradictions

### 5.1 Within these files (resolved by precedence)

1. **Loop rank:** body 8 → FC 6 → GF 9. The FC's "4B-loop > 8B" claim is overruled (AC:772, AC:1154).
2. **QAT payoff:** AC's body says "5–25 points, rank 2"; QI's FC measures +1.2. **Use QI's FC.**
3. **Cause of the Tau2 drop:** AC's body says quantisation; QI's FC.3 says hybrid architecture; QI's GF says thin margins or the engine path. **GF wins; D10 decides.**
4. **CPU format:** QI's body says Q6_K; QI's GF says it is the worst x86 prefill. **GF wins.**
5. **What to protect in mixed precision:** body alpha/beta vs GF qkv/gate/out. **GF wins.**
6. **Does the 20B run?** QI's body and AC §4.3 say not on 6 GB; QI's FC/GF say yes via expert offload. Both are right: VRAM only vs VRAM + RAM. **Use GF.3.5.**
7. **CPU speed:** AC's body uses the slowest machine; AC's FC adds the HX 370. The tier needs at least two rows.
8. **4B prefill on the worst laptop:** QI ≈20–34 t/s vs AC 23–45 t/s. Different derivations; unmeasured.
9. **MobileLLM-Pro:** −0.4 vs −0.73 in the same paper.
10. **"BFCL v3 87.9":** the non-live AST subset; the overall is 56.6.

### 5.2 With other tracks

1. **Size.**
   - feas-models' default base is **Qwen3.5-4B** for the 6 GB target, with the 2B only as the CPU fallback student.
   - This track splits by hardware.
   - Both conflict with the owner's 1–2B ambition → O1.
2. **Speculation.**
   - AC proposes a 0.8B draft for "1.5–2.5×" [U].
   - feas-models reports draft speculation on Qwen3.5 as **slower** (×0.41–0.46), recommends MTP only, and notes the MTP head is dropped by transformers fine-tuning.
   - **feas-models wins.**
3. **QAD.**
   - distill-rl says "adopt (mandatory)", recovering 60–90% (+2 to +6). It cites **2611.13410**, which this track never saw: Qwen3.5-4B on agent benchmarks, BF16 61.68, GPTQ W4 54.22, on-policy QAD 58.59, SteerDistill 60.95.
   - QI's FC says 46% of the Q4_K_M gap.
   - The baselines differ (GPTQ W4 vs llama.cpp Q4_K_M + imatrix). No source compares QAD with Q5_K_M, Q6_K or the mix on agents.
   - Reconciliation: budget QAD for the CPU tier, and ship it only if D7 + D10 say so.
4. **CPU format.**
   - feas-runtime (QAD-Q4_0 or Q4_K_M + imatrix; avoid Q5_K/Q6_K) agrees with QI's GF.
   - data-math's "Q6_K/Q8_0 where VRAM allows" applies to GPUs only.
   - QI's body Q6_K-on-CPU is superseded.
5. **CPU prefill.**
   - feas-runtime: 31–63 t/s worst case; 32k prompts take 7.7–24 min.
   - AC's FC: ≈2,000 t/s on an HX 370.
   - feas-models: Gemma-4-E4B at 173 t/s on Lunar Lake.
   - Not contradictory, but every latency budget must name its machine class.
6. **0.7 bit/param:**
   - AC's FC quotes Result 8 verbatim; distill-rl reports a sibling FC that found only ">2×".
   - Treat it as confirmed per AC, and hang no decision on the exact value.
7. **KV −46.6:** data-math uses it as gate evidence; QI's FC shows it is a Qwen2.5-bias artefact. **QI's FC wins.**
8. **Gemma 4 E-series:**
   - AC's GF adds it to the bake-off as Apache-2.0.
   - feas-models excludes E4B as a base (Tau2 38.50 [C]; collapses past 64K).
   - feas-runtime says the card links the Gemma-4 licence page and the licence text is unread.
   - Resolution: candidate only after the licence is read. Use it as D10's transformer control regardless.
9. **Knowledge ratio:**
   - Figures: AC 8.6× (total) / 11.1× (non-embedding); distill-rl 8.0–11.8×; data-math 8.5× (2B) and 3.8× (4B, total).
   - Consistent once the basis is stated.
10. **GGUF sizes:** QI uses unsloth files. Stock quantizer files are ~10% larger (4B Q4_K_M 3.03 vs 2.74 GB), so the 4B's 6 GB margins shrink by ~0.3 GB.
11. **gpt-oss-20b:**
    - Size: 13.74 GB is the checkpoint; 12.11 GB is the GGUF.
    - Decode: distill-rl says 1.8–2.4× slower than a 2B; QI's GF says 1.1–5.7× (bounds).
    - None of these is measured.
12. **Inline tier:** AC wants the ~0.8B as inline model and draft. feas-models rates the 0.8B "router or draft only", and the draft role fails per item 2.

---

## 6. Risks and open questions

**Risks.**
1. No tokens/s has been measured on any target device for any candidate (AC:608; QI:1739).
2. If the 2B's multi-turn Q4 loss is architecture-intrinsic at small scale, Q6_K and QAD may not fix it, and a transformer base could win the agent tier (QI:1486).
3. Engine bugs that hit only hybrid blocks pass perplexity checks (2609.04098 §6). The Vulkan GDN kernel postdates the pinned crate (feas-runtime).
4. SSE2-only release builds pass the tests but lose a multiple of prefill speed. AVX2 builds crash on pre-2013 CPUs.
5. A fake-quant/llama.cpp mismatch silently wastes a QAD run. Vendor QAT is lost on fine-tune, so QAD must be repeated every release.
6. Quantisation amplifies existing failure channels, and a 2B has more thin margins than a 9B (QI:1396).
7. Prompt-cache and state handling adds divergence that quantisation amplifies. The erase endpoint is unreliable. Our sidecar needs state save/restore with a parity test (QI:1398, QI:1485).
8. Thinking-token inflation hurts latency even when accuracy holds.
9. Non-English slices can drop up to 5× more.
10. Underpowered gates let half of real 2-point regressions ship.
11. Licences:
    - xLAM-2 weights and data are cc-by-nc-4.0.
    - The gpt-oss usage policy and the Gemma 4 licence text are unread.
    - LFM3 has a revenue cap.
12. Scaling-law and schedule evidence comes from ≤206B tokens or 160M-scale runs, extrapolated to 36T-token models and to SFT/RL.

**Open questions** (merged from AC:612-620, QI:881-890, QI:1737-1744 and AC:1549-1555).
1. What are the format gaps (Q4_K_M, mix, Q5_K_M, Q6_K, QAD-Q4_0) for *our* fine-tuned 2B and 4B on multi-turn tasks, in one build?
2. What are the real x86 prefill and decode rates per format on the shipped flags, and how large is the SSE2 penalty?
3. Does 2607.27275's flat INT4 result hold at 2B?
4. Which engine produced the Bolt cards' BF16 column?
5. How many QAD tokens does a 36T-token 2B need to reach Q6_K parity?
6. Is q8_0 KV lossless on Qwen3.5 at 32–128k?
7. Does `llama-cpp-2` expose `tensor_buft_overrides`, `llama_state_seq_*` and per-request LoRA?
8. How fast is offloaded gpt-oss-20b on a real 6 GB laptop?
9. What are Gemma 4 E2B's CPU speed, QAT quality and licence text?
10. Does distillation from a 9B into the 2B beat a 4B → 2.5B prune?
11. Does RL-QAT beat QAD-after-RL?
12. Do source tags help at SFT or distillation time?

---

## 7. Decisions only the owner can make

| # | Decision | Recommended default |
|---|---|---|
| O1 | **Size class:** strict 1–2B everywhere, or 2B on CPU / 4B on 6 GB GPU (feas-models defaults to the 4B) | Two sizes, one family and pipeline: 2B on CPU and 8 GB machines, 4B on 6 GB GPUs and 16 GB+ Apple. The 4B is +10–15 points in shared harnesses (rows 10, 36) |
| O2 | **Public "beats 20B" claim** | Never a general-intelligence claim. Only scoped, measured claims that pass D1, with losses published |
| O3 | **Memory allotted to AI** | 8 GB laptop ≈2.5–3.5 GB; 6 GB GPU ≈5 GB VRAM; 16 GB laptop ≤6–8 GB RAM. Revisit once measured |
| O4 | **Opt-in "large local model" tier** (≥32 GB RAM) | Not in v1. Revisit only if the in-app comparison against offloaded gpt-oss-20b fails (QI:1586) |
| O5 | **Rented-GPU budget for this track** | Fund the harness, the Stage A diagnostic (≈14–28 GPU-h; Stage B ≈2×) and one QAD pilot (0.5–2B tokens on the 2B ≈9–72 GPU-h, ≈$18–252). Defer pruning (0.7–2.2k H100-h) and loops (≈50–75 H100-h per run plus runtime work) |
| O6 | **Minimum CPU** | Dynamic CPU backends, so old CPUs run slowly rather than crash. AVX2 is the performance target |
| O7 | **gpt-oss-20b as comparator and teacher** | Comparator: yes. Teacher: only after its usage policy is read |
| O8 | **Gemma 4 E-series** | Bake-off only after the licence text is read; E2B as the D10 control regardless |
| O9 | **Thinking on the CPU tier** | Off or tightly capped (distill-rl: ~256 tokens per turn). Longer only where measured latency allows |
| O10 | **Gate tolerances** | Non-inferiority at 2 points single-turn and 3 points multi-turn; KLD and length gates as in D1/D14 |
| O11 | **Number of shipped formats** | At most three (x86 CPU, Apple, GPU), each evaluated separately |
| O12 | **1.0 groundwork** | None from this track |

---

## 8. Merged technique ledger (architecture + quantisation)

This merges AC GF-6 (AC:1416-1451) and QI GF.6 (QI:1715-1735), with cross-track corrections. Gains are for 1–2B on in-app tasks. Quantisation gains are measured against Q4_K_M with a generic or no imatrix.

| # | Technique | Expected gain (range) | Evidence after FC/GF | Cost | Tier | Verdict |
|---|---|---|---|---|---|---|
| 1 | Frozen in-house harness (D1) | Prerequisite; removes 13–16-point harness artefacts; noise floor 2–5 pp | Strong ([R], statistics) | Engineering; ≈2k items per capability | both | **adopt** |
| 2 | CPU build-flag audit + runtime dispatch | Avoids a multiple-× prefill loss [D] and SIGILL | Strong [SRC] | ≈0 | CPU | **adopt** |
| 3 | Retrieval-first + trained abstention | Closes the user-data gap; real capacity is 2–20× below the ceilings | Strong | Engineering | both | **adopt** |
| 4 | Narrow in-app fine-tuning on verified synthetic trajectories | Large on schema/format tasks (base → FT +38.7; xLAM-1b ≈ DeepSeek-V3 on BFCL); **not enough for multi-step agentic at 1–2B** (τ-bench 21.8 vs 52.9) | Moderate–strong (two groups, in-domain) | Data generation; licence-clean teachers | both | **adopt** |
| 5 | Right size per tier (2B CPU / 4B GPU) | +10–14 (same harness); 4B@Q4 +15.2 over 2B@BF16 ([C]) | Strong | Two sizes, one pipeline | agent | **adopt** (O1) |
| 6 | Base bake-off: hybrid vs PLE vs dense | 3–4× smaller KV; quality up to +2.9%; CPU speed [U] | Moderate | Choice + kernel check | both | **adopt** |
| 7 | Grammar-constrained decoding | Validity 100%; semantics 0 | Strong (validity) | Planned | both | **adopt** |
| 8 | Format per tier + in-domain imatrix | +1.7 (Q5_K_M) to +2.2 (Q8_0) over Q4_K_M (single run); mix ≈1.4× Q5_K_M's x86 prefill [D] | Moderate | +0.15–0.3 GB | both | **adopt** (measure) |
| 9 | Hybrid multi-turn diagnostic | Separates weights, engine and cache | n/a | ≈14–28 GPU-h + simulator | agent | **adopt** (gate) |
| 10 | Quantisation-aware schedule + RL-gain retention | +0.2 to +1; protects RL gains | Moderate (pretraining-scale) | ≈0; decide pre-training | both | **adopt** |
| 11 | KV/state policy | Avoids 0 to −1.4 (KV) and up to −11 (state) | Moderate | +0.19 / +0.5 GB at 32k | both | **adopt** |
| 12 | Length control | CoT −12 to −23% where inflated | Moderate | ≈0 | agent | **adopt** |
| 13 | Same-tokenizer logit distillation from a larger sibling | +2–6 over SFT [D]; capacity gap; distill-rl: only if a teacher-gap pilot passes | Moderate | 0.3–3k H100-h | both | **pilot** |
| 14 | QAD into exact Q4_0 + cool-down fusion | +1.2 over Q4_K_M once (46%), below Q5_K_M; multi-turn unmeasured; cross-track 2611.13410: 59–90% vs GPTQ at 4B | Moderate | $36–126 per 1B tokens; 1–2 engineer-weeks; per release | CPU first | **pilot** (D12) |
| 15 | Mixed precision (qkv/gate/out Q8_0) | 0 to +1 | Weak–moderate | ≈0 | both | **pilot** (Stage B) |
| 16 | Source tags in a CPT/distillation corpus | 33–40% data saving in pretraining; SFT effect [U] | Moderate | ≈0 | — | **pilot** (only with CPT) |
| 17 | Separate draft-model speculation | ×0.41–0.46 (slower) on Qwen3.5 (feas-models); MTP unmeasured | Negative | — | — | **skip** |
| 18 | Minitron width prune 4B → 2.5B + KD | +1–4 over a stock 2B [D]; may vanish after post-training | Moderate, with counter-evidence | 0.7–2.2k H100-h + GDN pruning work | agent | **skip** (v1) |
| 19 | Loop retrofit (GPU only; adaptive preferred) | At 4B: −0.4 to +9.2 at equal parameters (half is compute); plain loops lose at equal FLOPs; latency 1.2–2.7× | Contested | ≈50–75 H100-h + runtime work | GPU | **skip** (v1); retry only if it beats 2×-data SFT and budget forcing |
| 20 | Small-active MoE (8B-A1B), 16 GB CPU | 2.4× decode; −11 to −15 reasoning vs a 4B dense | Moderate | A second model; ≈5 GB | 16 GB | **skip** |
| 21 | 3-bit PTQ of a larger model on 8 GB | −5 to −20%; fails latency | Moderate | — | — | **skip** |
| 22 | Native ternary/binary | −3 to −10; tool use unknown | Weak | 10–350B tokens | — | **skip** (P2) |
| 23 | Rotation PTQ; recovery LoRA; KV fake-quant / RL-QAT | Unknown | Weak | — | — | **skip** (watch) |
| 24 | MatFormer; memory layers / Engram | ~1% loss at 55% compute (850M); unknown at 1–2B | Weak; pretraining-only, no kernels | — | — | **skip** (watch) |
| 25 | Depth/vocabulary tweaks; extreme depth | +0.9 / +1.1 at ≤350M; −25–30% speed | Moderate / weak | Pretraining | — | **skip** (use as base criteria) |
| 26 | Latent CoT | ≤0; no llama.cpp path | Contested | — | — | **skip** |

---

## 9. Can a 1–2B model beat 20B-class models here? (corrected answer)

**Raw intelligence, closed-book knowledge and complex maths without tools: no.**
- A 2B stores 11–14× fewer facts than gpt-oss-20b or a 20B dense model, and real data lowers both ceilings.
- Same vendor and harness: Gemma 4 E4B trails 26B-A4B by 13.2 (MMLU-Pro), 26.0 (τ2) and 45.8 (AIME26).
- gpt-oss-20b scores AIME25 91.7 and GPQA-D 71.5 at high effort, at its native precision. Qwen3-1.7B's AIME24 is 32–48 depending on the harness.
- Looping, MatFormer and quantisation do not close the gap (AC:1440-1450; QI:839).

**Within the memory allotted to AI, the small model wins by default. That is a deployment win, not intelligence.**
- gpt-oss-20b needs ≈12 GB. With `--cpu-moe` it runs on a 6 GB GPU with ≥16 GB RAM (≈10.2 GB of experts in RAM), paging under multitasking on a 16 GB Windows laptop.
- There, the small model is an estimated **3–15× faster to first token** on cold turns and 1.1–5.7× faster at decode. These are bounds (QI:1543-1557).

**The app's bounded tasks: plausible, not shown.**
- Precedent exists at 2.7–8B, in-domain: the mean LoRA Land fine-tune beats GPT-4 by +2.7; xLAM-2-8b beats GPT-4o on BFCL v3 (+0.75 overall, +21.6 multi-turn).
- At 1–2B the evidence covers only **schema- or grammar-bound, single-step, retrieval-backed** tasks. xLAM-2-1b matches DeepSeek-V3 on the BFCL aggregate but trails GPT-4o by 11.2 on single-turn AST and by 31.1 on τ-bench, in-domain.
- Multi-step agentic flows go to the 4B GPU tier, or are decomposed into Rust-driven single steps.
- The claim must pass D1:
  - both models in the same harness at shipped precision;
  - named references: offloaded gpt-oss-20b plus a dense ~14B;
  - paired CI excluding 0 **and** a margin over 5 pp;
  - latency and memory reported, losses published.

**Honest headline, if measured:** "The most capable model that fits the memory we allot to AI on your machine; answers several times sooner than a 20B model run locally; matches or beats it on the app's own structured tasks."

If the last clause fails, offer an opt-in large-local-model setting for ≥32 GB machines instead of a marketing claim (QI:1586).

**Overclaims the fact-checks removed:**
1. "A 1.7B matches gpt-oss-20b at low effort on AIME24." It is harness-dependent (AC:745).
2. "A quantised 2B beats any 20B runnable on a 6 GB GPU." Expert offload makes the 20B runnable there (QI:1016).
3. "Calibration is not size-bound" (AC:762), and "same-size spread ⇒ size not binding" (AC:787).
4. "A looped 4B beats an 8B" (AC:1154); "Falcon-Deep ≈ 7–10B"; "Ouro ≈ 4–8B" (AC:748, AC:753).
5. "A 2-bit 20B loses ≥11%, so a 2B wins." This is an out-of-range extrapolation, and a W3 32B beats a BF16 7B (QI:1140-1142).
6. "QAD adds +5 to +20 on multi-turn." Unmeasured (QI:995).
7. "Fine-tunes beat GPT-4 by 10 points." That is an oracle pick; the mean is +2.7 (AC:1313).
8. "Densing law: a new 2B equals a 12× larger model." That holds against *older* models, not a same-generation 20B (AC:85-91).
