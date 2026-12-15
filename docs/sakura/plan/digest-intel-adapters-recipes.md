# Digest: merging and adapters, and state-of-the-art small-model recipes (intel track)

**Inputs** (both read in full, including Fact-check and Gap-fill), under `<session scratch folder, not kept>/sakura/`:
- `MA` = `research/intel/merging-adapters.md`: body §0–§12; Fact-check F1–F7 from line 767; Gap-fill G0–G10 from line 1220.
- `SR` = `research/intel/sota-recipes.md`: body §0–§11; Fact-check FC.1–FC.8 from line 661; Gap-fill GF.0–GF.11 from line 983.

**Conventions.**
- Precedence: Gap-fill over Fact-check over body. All numbers are post-gap-fill. `MA:1239` = file:line.
- Status: confirmed, corrected, refuted or unverified. Tags: [A]/[AR] authors; [R]/[IR] independent; [S] source read, not run; [D]/[OD] our derivation (run); [V] vendor card; [U] unverified.
- Cross-track facts come from sibling digests in `plan/` (feas-models, feas-runtime, feas-train-eval, intel-distill-rl, intel-arch-quant, native-model). They are not re-verified here.
- **Nothing was run on a model.** No conversion, load, run or GPU timing was done (MA:1232, SR:979). All memory and latency figures are derivations.
- Budget tiers: T0 = 80–160 GPU-h; T1 = 300–500 GPU-h; T2 = 700–1,200 GPU-h (SR:445-450).

---

## 1. Bottom line

1. **Ship one merged checkpoint per tier, with no runtime LoRA adapters in the first AI release.**
   - llama.cpp applies an adapter unmerged on every token, and every switch re-reserves the compute graph (MA:884-885).
   - llama-server also clears the prompt cache on a switch (MA:886).
   - On CPU, re-reading 1,000 tokens costs 11–22 s at the file's 45–90 tok/s, and 16–32 s at the runtime track's 31–63 tok/s.
   - Stock-converted Qwen3.5 adapters are **rejected loudly** by fused base GGUFs. rsLoRA and `alpha_pattern` adapters are **silently** mis-scaled (×0.177 at r=32; MA:1423-1424).
   - The body's "silently skipped tensors" claim was refuted (MA:887).
2. **Build one multitask model, not a weight-merge of specialists.**
   - RLVR-specialist merges at 1.5B lose 5.6–26.8 HumanEval points (MA:813-818).
   - 1.5B SFT pairs lose 6–23 points to the better parent (MA:1250-1251).
   - MergeBench keeps 91.6–98.6% of specialist quality on an instruct 2–3B base, but only 76.8–80.7% on a pretrained base. Multitask is "generally stronger in-domain" (MA:1263-1271).
   - Combine skills with a data mix or logit-level multi-teacher OPD.
3. **Merge only toward the model's own parent** (WiSE-FT, averaging or LiNeS), with α swept (including 1.0) and chosen by gates at the shipping quantisation.
   - Evidence covers 3–15B only; there is no 2B data.
   - A fixed α=0.5 cost 16.9 GSM8K points at 7B (MA:951).
4. **Shared training shape (post-training only):**
   1. execution-verified in-domain SFT with no-call and abstain items;
   2. optional OPD from a same-tokenizer teacher;
   3. RL on verifiable rewards, for reliability;
   4. loop and length clean-up;
   5. a merge-back sweep;
   6. QAD to the exact GGUF, or Q5_K_M/Q6_K;
   7. gates.

   Specialists + MOPD is a **pilot**: its +3.32 has no compute-matched control (SR:684).
5. **Capability comes from the teacher; RL buys reliability.**
   - At Qwen3-8B, RL left pass@64 flat, while OPD added +3.3/+3.4 at 1/9.96 of the GPU-hours (SR:1359-1363).
   - RL after SFT gave only +0.72 (ToolRL), +0.4 (Tulu) and +1.4–1.8 (OLMo) (SR:688, 691).
   - The distill-rl track disputes this framing (§5).
6. **Full fine-tuning for SFT and RL at 0.8B and 2B.** The 2B needs 30.1 GB of weights, gradients and optimiser state, which fits one 80 GB GPU (MA:922).
   - For RL on the 4B, use DoRA or LoRA+, merged before conversion.
   - LoRA r=32 captured only 45% of full fine-tuning's RL gain at 1.5B, from a single seed (MA:853).
   - PiSSA collapses under RL (0.2).
7. **Quantisation is a release gate.**
   - Q4 damage lands on instruction following and structured output. LFM3-1.7B Q4_0 PTQ: IFStruct −6.6, IFBench −5.1, GPQA −1.0.
   - QAD recovers 91% of the IFStruct gap and about 65% of the average (SR:1109-1129).
   - Without QAD, ship Q5_K_M/Q6_K. This conflicts with CPU prefill speed (§5).
8. **6 GB GPU: one merged 4B in a single `llama_context`** with `n_seq_max=2`, `kv_unified=true` and flash attention.
   - At unsloth Q4_K_M it needs 5.47 GB, or 5.22 GB with agent `n_ubatch` 256.
   - Two default contexts need 6.09 GB and do not fit. Options A and B do not fit at 32k (MA:1299-1321).
   - **My recomputation** at a 32k agent context, `n_ubatch` 512/256:

     | Weight file | 32k agent | 16k agent |
     |---|---|---|
     | Stock Q4_K_M | 5.76 / 5.51 GB | — |
     | Q5_K_M | 5.87 / 5.62 GB | — |
     | **Q6_K** | **6.26 / 6.00 GB: does not fit** | 5.72 / 5.46 GB |
9. **Maths: long chain of thought and long TIR cannot ship on CPU.**
   - The released LFM3 runs about 20k tokens per AIME25 answer, 19–28 min (SR:685).
   - Long SFT-TIR lowers 1.5B pass@1 by about 9.7 points (SR:1219).
   - The product route is **short engine calls**: the model writes a formula, query or program and Rust computes. ≤2 calls, ≤1k tokens on GPU, ≤256 on CPU. Train with SFT, then RL on execution rewards.
   - It is untested at 1–2B, so it is the first experiment. Measure engine-call correctness on our own set, not AIME.
10. **"Beat 20B": no on raw intelligence.**
    - The vendor's own cards put Qwen3.5-2B 5.1–53.8 points below gpt-oss-20b on the six general axes they share.
    - A win is plausible only on narrow in-app tasks, against an **untuned** 20B given the same tools, grammar and context and its best prompt.
    - It is unlikely against a same-data 20B, and unproven until controls C1–C10. The published 1–2.7B ceiling is **parity** (§9).
11. **Evaluation is the binding constraint.**
    - Harness spread for one model reaches 21 points (IFBench). Seed spread on AIME-size sets is 5–15 points.
    - A 5-point paired claim needs about 469–1,097 items (SR:1152-1176, 1336).
    - Only comparisons in our own harness, at the shipping quantisation, count.
12. **No 1.0 groundwork is needed from this track.** The `emp-infer` sidecar and the `llama-cpp-2` dependency do not exist yet (MA:985).
13. **Budget.**
    - T1 is about $600–2,000 at $2–4 per H100-hour (SR:704).
    - feas-train-eval notes HF Jobs has no H100, so plan higher.
    - Pre-training is out: $190k–385k.

---

## 2. Key facts and numbers

### 2a. Serving (llama.cpp, `llama-cpp-2`)

| # | Fact and value | Setting | Source | Status |
|---|---|---|---|---|
| A1 | Runtime LoRA is unmerged: `W·x + Σ scale·B(A·x)` on every targeted matmul | `llama-graph.cpp:1917` | MA:884 | confirmed [S] |
| A2 | Adapters are set per context. A switch sets `sched_need_reserve` (graph re-reservation). The core does **not** clear KV or recurrent state | `llama-context.cpp:1816` | MA:885 | confirmed [S] |
| A3 | The server clears the slot cache on any non-aLoRA change, including aLoRA → none. Our sidecar must implement this itself | `server-common.cpp:299,312` | MA:886 | confirmed [S] |
| A4 | A name or shape mismatch **throws** at load. The converter exits on non-lora_A/B tensors such as the DoRA magnitude | `llama-adapter.cpp:333-335` | MA:887, 893-901 | body **refuted** |
| A5 | The Qwen3.5 base converter always fuses qkv+z (`wqkv_z`) and β+α (`ssm_beta_alpha_cat`) in GDN layers, but skips fusion for LoRA tensors. Stock LoRA GGUFs carry unfused names, so a fused base **rejects them at load** | `conversion_qwen.py:528-545` | MA:1412-1424 | corrects F3#5 [S] |
| A6 | Silent hazard: the converter ignores `use_rslora` and `alpha_pattern`, giving ×0.177 (r=32), ×0.250 (r=16), ×0.125 (r=64). `lora_alpha=0` disables scaling | `llama-adapter.h:52-56` | MA:1419-1424, 1596 | new [S+D] |
| A7 | `llama-cpp-2` 0.1.161/0.1.162: one adapter per context, no aLoRA, no `n_outputs_max` setter | `context.rs` | MA:888, 1297 | confirmed [S] |
| A8 | Per-context logits reserve = vocab × min(n_ubatch, n_outputs_max) × 4 B = **0.509 GB** at n_ubatch 512 (vocab 248,320) | `llama-context.cpp:364, 884` | MA:1289 | [S+D]. "Other" 0.112 GB is from one Gemma log [U] |
| A9 | 6 GB budget (4B, unsloth Q4_K_M 2.741 GB, 32k agent + 4k inline, 0.8 GB desktop): D1 one context **5.47**; D1b 5.22; D2 two contexts **6.09**; D2s inline n_ubatch 128 5.71; A2 6.35; A2s 5.97; B 6.46 (5.92 at 16k); C (2B Q6_K + 0.8B) 4.59 | Derivation | MA:1299-1313 | corrected twice (5.35 → 5.85 → these) |
| A10 | One context without a unified KV needs n_ctx 65,536 (+0.94 GB). CPU contexts reserve about 0.51 GB of logits each; inline n_ubatch 128 frees about 0.38 GB | Derivation | MA:1315, 1322 | [S+D] |
| A11 | Unmerged r=32 adapter on the 2B adds +5.25% of the real file (the body's +5.9% assumed 4.85 bpw; the real file is 5.45). Wall-clock cost unmeasured | — | MA:890 | corrected |
| A12 | Prompt re-read after a cache clear: 1,000 tokens = 11.1–22.2 s on CPU (45–90 tok/s), 0.25–0.67 s on GPU [U] | Derivation | MA:244-246 | [D] |
| A13 | aLoRA's 58× end-to-end / >100× TTFT speed-up was measured at **65k-token prompts** on vLLM | 2512.17910 | MA:932 | corrected |
| A14 | F16 adapters (all linear layers incl. GDN): 2B r=16/32/64 = 33.6/67.3/134.6 MB; 4B r=32 = 129.9 MB. KV 12,288 B/token (2B) and 32,768 B/token (4B) | HF config | MA:131-135, 258-261 | [D] |
| A15 | The repository has no `emp-infer` crate and no `llama-cpp-2` dependency. Merge-before-convert is exact (max error 2.27e-13) | repo grep; numpy | MA:985, 1599 | confirmed |

### 2b. PEFT and training cost

| # | Fact and value | Setting | Source | Status |
|---|---|---|---|---|
| B1 | RLVR at 1.5B: base 40.5; full FT 44.9; **DoRA 46.6**; AdaLoRA 44.2; LoRA+ 43.9; LoRA r=16 43.9; r=32 42.5; r=1 40.5; MiLoRA 18.0; **PiSSA 0.2**. LoRA r=32 = 45% of full FT's gain; DoRA 139% | R1-Distill-1.5B, DAPO, seed 42 | 2512.23165; MA:852-867, 1136 | confirmed [A], single seed |
| B2 | LoRA learns less on knowledge data: maths CPT GSM8K full 0.293 vs LoRA r=256 0.203 (LoRA at 16B tokens, full at 20B). Code IFT: full 0.497 (epoch 8) vs LoRA 0.498 (epoch 4) | Llama-2-7B | 2405.09673; MA:870-872 | confirmed, slips fixed |
| B3 | Adaptive rank 70.0 vs uniform 74.5 is **1.0σ** (n=200, one seed). Hybrid-LoRA is +4.36% *relative* over the best PEFT baseline (1.5–7B, one group) | — | MA:856, 876 | confirmed; advice downgraded |
| B4 | Full-FT state at 16 B/param: 2B **30.1 GB**; 4B 67.3 GB (text only; cross-track 74.6 GB with vision). SFT: 7.05–9.06 H100-h per 1B tokens at 35–45% MFU; real MFU 26.3% (×1.3) | Derivation | MA:922, 1129-1131; SR:704 | [D] |

### 2c. Merging evidence

| # | Fact and value | Setting | Source | Status |
|---|---|---|---|---|
| C1 | 1B task arithmetic 0.91 (2 experts) / 0.86 (8) vs multitask 0.97 / 0.96. At 64B: 0.93 vs 0.99. Non-instruct: 0.66→0.39 is **1B**; 8B is 0.68→0.42 | PaLM-2, T0 held-in tasks only | 2410.03617; MA:802-803 | confirmed / corrected |
| C2 | RLVR specialist merges vs coder parent (HumanEval 36.58): SAR −5.64; TIES −20.12; linear −21.34; RAM −21.95; TA −25.00; DARE −26.83 | 1.5B maths+code; anomalous parent scores | 2606.18521 Tab. 4; MA:813-818 | confirmed [A] |
| C3 | SFT pairs in the same paper: 1.5B best merge −6.07 GSM8K and −11.86 MATH vs the better parent (range −6.1 to −22.6); 7B +8.65 GSM8K | Tabs. 2–3 | MA:1248-1255 | overturns F3 |
| C4 | MergeBench (normalised, 100 = specialists): Gemma-2-2b pretrained 76.8, -it 91.6; Llama-3.2-3B pretrained 80.7, Instruct 98.6. An instruct base adds +14.8 / +17.9 | SFT specialists, independent group | 2505.10833; MA:1263-1270 | [A] |
| C5 | Long-to-short merge: Sens-Merging at parity with 4.3–8.1× fewer tokens, against R1 **truncated at 10K** (MATH500 69.6; 80.6 at 16K). Independent 16K replication: **−17.6 MATH500**. The same group's later paper reports Sens-Merging −10 GSM8K | 1.5B | MA:1336-1344 | contested |
| C6 | Merge-back: up to +11.0% on the target, −0.7% OOD, under $10. 7–15B only | 2607.14895 | MA:929, 941-945 | confirmed |
| C7 | Naive WiSE-FT α=0.5: GSM8K 53.8→36.9 (7B LoRA). Scaling the top direction ×0.3: −33.3% forgetting for −0.1% task | 2612.03595 | MA:948-952 | confirmed |
| C8 | Averaging pre/post-RLHF weights gives the best alignment/forgetting front (3B) | 2309.06256 | MA:930 | confirmed |
| C9 | PTM at 7B: 50–95% more efficient, "nearly all" general skills kept | 2410.12937 | MA:983 | confirmed |
| C10 | SynthSelf: acquisition 56.4 vs SFT 52.2; retention 41.7 vs 40.5. Aligners are **7B/14B** for 0.5–3B students; beats OPD by 9.3–16.9 | One seed | 2610.13113; MA:934-939 | aligner corrected |
| C11 | Merged RL specialists ≈ joint RL means "indistinguishable within the noise wall" | Qwen3-8B AppWorld | 2607.16062; MA:980 | corrected |

### 2d. Small-model recipes

| # | Fact and value | Setting | Source | Status |
|---|---|---|---|---|
| D1 | OPD +14.54 vs RL +8.86 (mean of 5 columns); 1,800 vs 17,920 GPU-h. pass@64 AIME24 93.3 (OPD) vs 90.0 (RL, flat) | **Qwen3-8B**, one run | 2505.09388 Tab. 21; SR:681, 1355-1363 | confirmed. Teacher cost excluded (cross-track) |
| D2 | LFM3 29-score average: 30.08 → mixed RL 43.37 → MOPD 46.69 → agentic RL 49.37 (shares 68.9 / 17.2 / 13.9%) | 1.7B, own harness | 2612.00514; SR:683 | confirmed [AR] |
| D3 | MOPD's +3.32 is an extra stage with **no compute-matched control**. Tool student 70.40 vs teacher 69.16 (131%). Length +30%; AIME25 length +64% | — | SR:684 | corrected |
| D4 | Antidoom: loops 20.5% → 0.4% and AIME25 length 31,561 → 12,254 **at the SFT checkpoint**. The released model is about 20.1k tokens (19–28 min on CPU) | — | SR:685, 838-842 | corrected (worse) |
| D5 | When2Call RPO: F1 29.7 → 51.0; hallucination 16 → 1.9%. BFCL v2 Live AST −3.9 at 4B, ≈0 at 8B. The data overlaps BFCL Live | MNM 4B | SR:686 | confirmed |
| D6 | Bolt: IFBench +20.95, IHEval +17.75 vs Gemma-4-E4B-it; Tau2 −19.96 vs Qwen3.5-4B. Caps 4,096 / 1,024 tokens; 2:1 batches; SFT dropped | **8.0B total** | 2611.20771; SR:687 | corrected scope |
| D7 | ToolRL BFCL v3: raw 19.41 → SFT 40.67. GRPO **instead of** SFT 46.20 (+5.53); RL **after** SFT +0.72. SFT cut irrelevance detection −22.35. Multi-turn 2.25% | Qwen2.5-1.5B | 2504.13958; SR:688 | corrected |
| D8 | Phi-4-mini-reasoning: distillation stages give 70–77% of the gain. Rollout-DPO's +6.7 = 2/30 problems (noise). Same lab measures 48.13 vs 57.5 | 3.8B | SR:690 | corrected |
| D9 | DPO before RL: OLMo 3 70.1 → 72.7 (DPO) → 74.1 (DPO+RLVR). Tulu 3 60.6 → 64.7 → 65.1 (Tab. 6). One run each | 7B / 8B | SR:691 | confirmed |
| D10 | Mix-Long +8 MATH/AMC (3B). ~5% truncated traces stop answer bloat under caps (Nemotron Nano 2) | — | SR:692 | confirmed |
| D11 | SmolLM3's RULER loss came from reasoning mid-training (not APO), repaired by a 0.9/0.1 soup | 3B | SR:693 | corrected |
| D12 | MiniCPM5-2B card: BFCL v4 66.6, IFBench 66.3, GPQA-D 70.2 (AA). Liquid: 62.65 / 62.08 / 65.15. **2.52B parameters** | — | SR:694-695 | "unreproduced" **refuted** |
| D13 | LFM3 released IFBench is 73.03. Granite-4.2-30B BFCL v4 61.39 [V]. Nanbeige4.2 "66→71" is a peak on an internal set | — | SR:689, 696-697 | corrected |
| D14 | Pretraining a 2B on 10T tokens: 96,297 H100-h, $192.6k–385.2k. T1 $600–2,000; T2 $1,400–4,800 | $2–4/h | SR:704, 893-903 | confirmed / corrected |
| D15 | JustRL: single-stage RL matches multi-stage at about half the compute; explicit length penalties can collapse exploration | 1.5B, abstract | SR:212-214, 726-727 | [AR] |

### 2e. The 20B comparator, quantisation, noise, TIR and controls

| # | Fact and value | Setting | Source | Status |
|---|---|---|---|---|
| E1 | gpt-oss-20b: 20.91B total / **3.61B active**; MXFP4 ≈4.25 bits; 12.8 GiB | — | 2508.10925; SR:1021-1027 | [AR] |
| E2 | gpt-oss-20b AIME25 (no tools, low/med/high): 37.1 / 72.1 / 91.7; with tools 57.5 / 90.4 / 98.7. GPQA-D 56.8 / 66.0 / 71.5. SimpleQA 0.067 | — | SR:1033-1038 | "low = 57.5 without tools" **refuted** |
| E3 | vs Qwen3.5-2B: total 9.19×, active 1.59×. Knowledge bound 7.07× (bf16) / 20.2× (int4). Decode only 1.86× faster at Q4_K_M | Bounds from ≤0.5B synthetic | SR:1054-1062 | [OD] |
| E4 | Vendor cards, gpt-oss-20b / Qwen3.5-4B / Qwen3.5-2B: MMLU-Pro 74.8/79.1/66.5; GPQA-D 71.5/76.2/51.6; IFEval 88.2/89.8/78.6; IFBench 65.1/59.2/41.3; HMMT 76.7/74.0/22.9; AA-LCR 30.7/57.0/25.6 | Cross-card | SR:1073-1081 | [V] |
| E5 | LFM3-1.7B change vs BF16: Q8_0 −0.4; Q5_K_M −0.9; Q4_K_M −2.6; Q4_0 PTQ −3.9 (IFBench −5.1, IFStruct −6.6, GPQA −1.0); **QAD-Q4_0 −1.4** (IFStruct −0.6). QAD trained on 20B tokens | GGUF, thinking on | SR:1109-1123 | [AR] |
| E6 | Qwen3-1.7B MMLU at 4-bit: AWQ −7.5, GPTQ −4.3. QAD cost 218–294 H100-h (20B tokens), about 55 (5B tokens, sufficiency [U]) | — | SR:1101, 1131-1138 | [AR] / [OD] |
| E7 | Same model, different harness: Qwen3.5-4B IFBench 59.2 vs 38.16 (≈21). Seed spread 5–15 points on AIME-size sets | — | SR:1152-1170 | [AR] |
| E8 | 1.5B long TIR vs CoT pass@1: −9.6 (AIME24), −9.8 (AIME25). 40.31% of TIR runs unfinished at 32k. TIR traces 1.41× longer | OpenMath-Nemotron | SR:1206-1239 | [AR]; column order [U] |
| E9 | ToRL-1.5B +13.4 AIME24 = 4 problems. RL-TIR at 8B +15–16.6 (confounded with RL) | — | SR:1242-1259 | [AR] |
| E10 | Paired items, α 0.05, power 0.8: 5-point difference 469–1,097; 10-point 116–273; non-inferiority within 3 points 1,031–1,718. AIME (n=30) half-width ±17.9 | McNemar | SR:1336, 1561-1578 | [OD] |
| E11 | TinyAgent 1.1B +0.98 over GPT-4-Turbo; the same data on 7B gives +4.89. LoRA Land: fine-tuned 7B beats fine-tuned 2B on 29/31 tasks. OmniSQL 7→32B +2.0 | — | SR:1315-1317 | [AR] |
| E12 | LoRA Land: fine-tuned Phi-2 0.677 vs **prompted** GPT-4 0.661: 20 wins / 1 tie / 10 losses. GPT-4 GSM8K 0.373 under the protocol vs 0.920 in its own report | Rank 8, 4-bit | MA:1380-1393 | corrected (FC said 22) |
| E13 | ProRL needs about 16k H100-h, 13.3× the T2 ceiling | — | SR:1366-1369 | [OD] |
| E14 | CC-BY-NC: APIGen-MT-5k and xLAM-2-3b-fc-r. ToolACE's generator is undisclosed. CC-BY-4.0: Nemotron instruction-hierarchy data ("silver") and OpenMathReasoning (1.7M TIR). UltraData-RL has CC-BY-SA rows. Llama-Nemotron contains Llama-generated rows | HF API | SR:309-323, 702-703 | confirmed |

---

## 3. Recommendations as concrete design decisions

**D-01. Delivery.**
- Merge every LoRA or DoRA in BF16, then convert to GGUF, then quantise.
- The first AI release ships no runtime adapters, control vectors or aLoRA packs.
- Each artifact carries a signed manifest (MA:466-475): base, tokenizer and template hashes; tool-schema version; grammar hash; `eval_report_sha256`; MTP-head state.

**D-02. Cache keys.** Key every cached prefix (KV plus GDN state) by (model hash, adapter set and scales, prefix tokens). The core never clears state on an adapter change (A2).

**D-03. 6 GB GPU layout.**
- One model and one context: `n_seq_max=2`, `kv_unified=true`, flash attention on. Co-batch inline and agent tokens in a single `llama_decode`.
- Agent context:
  - 32k only for weight files of about 3.1 GB or less, with agent `n_ubatch` 256;
  - for Q6_K, 16k.
- Fallback: two contexts with the inline context at `n_ubatch` 128.
- Measure first: per-context buffer sizes at `n_ubatch` 512/256/128, and inline latency with a resident 32k agent sequence.

**D-04. CPU tier.**
- A 2B agent model plus a separate same-family inline model, each in its own context (inline `n_ubatch` 128).
- Size the inline model by measured latency. native-model says sub-150 ms as-you-type needs the ~350M class; 0.6–1.7B models measured 206–423 ms per warm suggestion.

**D-05. Training pipeline.**
1. **SFT**: execution-verified, with no-call, abstain and clarify items; turn-level masking; 2:1 non-reasoning batches; ~5% truncated traces; a compact schema; full fine-tuning at ≤2B.
2. **OPD**, only if the teacher-gap pilot passes.
3. **RL** with binary execution-checked rewards on edge-of-competence prompts (pass@8 strictly between 0 and 1).
   - Caps of 1,024 / 4,096 tokens; advantage 0 on infrastructure failure; token-in/token-out rollouts.
   - DoRA or LoRA+ at 4B, merged.
   - Report pass@k; stop if it falls.
4. **Loop and verbosity** preference pass.
5. **When2Call RPO** plus instruction-hierarchy rubric RL.
6. **Merge-back sweep**: α ∈ {0.5…1.0} plus LiNeS.
7. **QAD**, or Q5_K_M/Q6_K.
8. **Gates.**

**D-06. Stage order.** Domain SFT → identity/format SFT → RL → merge-back. This ordering makes NB-LoRA unnecessary.

**D-07. Retention.**
- Low learning rate and batch size, general replay in every stage, and retention-aware checkpoint selection.
- In RL, add a KL or NLL term on a fixed general replay set, not only on task prompts [U].

**D-08. Merging policy.**
- **Allowed:** merge-back to our own parent, checkpoint averaging within a run, and merging LoRAs into our own weights.
- **Test only:** SFT-specialist merges on our instruct 2B (RegMean/TIES/TA, validation-tuned) against multitask.
- **Forbidden:** RLVR-specialist weight merges; long/short averaging; pretrained-base merges; third-party checkpoints; evolutionary search; learned routers.

**D-09. Maths lane.**
- Short engine-call reasoning: ≤2 calls, ≤1k tokens on GPU, ≤256 on CPU.
- SFT on short traces in our schema:
  - OpenMathReasoning TIR (CC-BY-4.0) for style;
  - gpt-oss-120b/20b traces for SFT only (different tokenizer, so no OPD).
- Then RL on execution rewards.
- Metric: engine-call correctness on held-out formula, finance and sheet problems.
- No long CoT, long TIR or MCTS at inference.

**D-10. Thinking.**
- Non-thinking by default on CPU. Thinking only under a hard cap, trained with truncated traces.
- A length-penalty RL term is an A/B, not a default.

**D-11. Quantisation gate.**
- Every number is measured at the shipping quantisation, in our sidecar, with the grammar on, and the tool-call delta vs BF16 is reported.
- QAD-Q4_0 (Q6_K embedding): pilot on the inline model at T1; both tiers at T2.

**D-12. Gates** (MA §7):
- **Gate 0.** Parent baseline at the shipping quantisation, in the sidecar.
- **Gate 1.** Invariants at 100%: identity; every digit traced by Rust; grammar parse; manifest and tensor coverage; 50 golden desktop flows.
- **Gate 2.** Paired against the parent: MMLU-Pro ≤1.0, GSM8K ≤2.0, IFEval ≤2.5, MATH-500 ≤3.0, RULER ≤3.0, over-refusal ≤+2, harmful no rise.
- **Gate 3.** Tools: BFCL v4 ≤2 overall, irrelevance ≤3; When2Call; RelyToolBench; Tau2. Hold out BFCL Live if When2Call data was used.
- **Gate 4.** In-app: ≥300 items per feature; at most 1 failure per 200 regressed.
- **Gate 5.** Performance: no regression above 5%; report MTP acceptance.
- Gate 4 is a **regression** gate. Claims need C1–C10 and 469–1,097+ paired items.

**D-13. Tool schemas.**
- Additive changes only within a major version; the version goes in the system prompt.
- Train with randomised field order, descriptions and tool subsets.
- A Rust shim maps old calls. A major schema change means a new base release.

**D-14. MTP head.** Measure speculative acceptance on every release; retrain the head or disable MTP if it falls.

**D-15. Licences.**
- Exclude APIGen-MT-5k, xLAM-2 models and Llama-generated rows.
- ToolACE only after legal review; legal check for CC-BY-SA rows.
- Keep an attribution file.

**D-16. Runtime adapters, if they return after v1.**
- G5 option (d): a hand-built fused adapter with `lora_alpha=0` and scales folded into B. Or option (c): an unfused base.
- Mandatory 32-prompt logit round-trip test against the PEFT-merged model.
- Reject unfolded rsLoRA or `alpha_pattern`; exact `requires_base_sha256` match.
- Needs a fork of, or raw FFI around, `llama-cpp-2` (MA:1427-1436).

**D-17. Claim wording**, only after C1–C10: "matches or beats much larger general models on the app's own verified tasks, at the shipped quantisation, within X of a same-data 9B; below them on general knowledge."

---

## 4. Corrections and overclaims removed

| # | Original (file) | After fact-check / gap-fill | Ref |
|---|---|---|---|
| 1 | Mismatched adapter tensors are "silently skipped" (MA) | Loud failure. The silent hazard is the rsLoRA/`alpha_pattern` mis-scale | MA:887, 1423 |
| 2 | Qwen3.5 adapters "may be unconvertible" (MA F3) | The converter skips fusion, so a fused base rejects at load. An exact fused adapter can be built by hand | MA:1242, 1422-1425 |
| 3 | Option D: "two contexts, 5.35 GB" (MA) | Two contexts need 6.09 GB and do not fit; one context needs 5.47 GB | MA:1239, 1318 |
| 4 | Option A 5.61 GB; inline "saves 0.48 GB plus a buffer" (MA) | A2 6.35 GB; B − D = 0.365 GB | MA:913, 1308 |
| 5 | "Non-IT 8B 0.66→0.39" (MA) | That is the 1B row; 8B is 0.68→0.42 | MA:803 |
| 6 | "[R] two groups see the same failure" (MA) | [R] only for "merging worsens at small scale" | MA:841-846 |
| 7 | Blanket ban on specialist merging (MA), then F3's "SFT merges work at 1.5B–7B" | RLVR merges banned. 1.5B SFT pairs lose 6–23 points; SFT merges are test-only on an instruct base | MA:1238, 1274-1281 |
| 8 | Long-to-short merging as a CPU tool (MA F3) | Contested: −17.6 MATH500 in the independent replication, and the baseline was truncated | MA:1240, 1341 |
| 9 | "LoRA is fine for RL" (MA) | 45% of full FT's gain, one seed | MA:853 |
| 10 | "Do not use adaptive rank" (MA) | No evidence it helps (1σ); uniform rank is the default | MA:878 |
| 11 | aLoRA 58× / >100× (MA) | Measured at 65k-token prompts | MA:932 |
| 12 | SynthSelf's "slightly larger aligner" (MA) | 7B/14B aligners | MA:935 |
| 13 | +5.9% decode bytes; "30 GB optimiser state" (MA) | +5.25% vs the real file; 30.1 GB is weights + gradients + optimiser | MA:890, 922 |
| 14 | LoRA Land bases "7B, not 2B"; FC's "22 of 31" (MA) | Includes Phi-2 and Gemma-2B. Phi-2 goes 20/1/10 against a protocol-depressed GPT-4 | MA:1380-1393 |
| 15 | "A specialised 2B should match or beat a 20B" (MA) | A pre-registered hypothesis with a best-prompted comparator; parity is the ceiling | MA:1002-1009, 1480 |
| 16 | "Largest gains at ≤4B" (SR) | The Qwen3 OPD and Bolt examples are 8B | SR:713-716 |
| 17 | "Post-training is a distillation problem, not RL" (SR) | One 8B ablation, one run | SR:742 |
| 18 | ToolRL "+5.5 from RL after SFT" (SR) | +0.72 after SFT; +5.5 is RL instead of SFT | SR:688 |
| 19 | MOPD "+2 to +5 over one mixed RL run" (SR) | No compute-matched control; ledger rank 5 → 11 | SR:684, 794 |
| 20 | 12,254 tokens as the shipped LFM3 length (SR) | That was the SFT checkpoint; the release is about 20.1k tokens | SR:685 |
| 21 | Bolt as "≤4B" with "hard caps of 1,024" (SR) | 8.0B total; caps 4,096/1,024 | SR:687 |
| 22 | Phi rollout DPO +6.7 (SR) | 2/30 problems: noise | SR:690 |
| 23 | MiniCPM5 GPQA "unreproduced" (SR) | AA and Liquid measured it; the model is 2.52B | SR:694-695 |
| 24 | gpt-oss-20b "low effort 57.5" (SR) | With tools; 37.1 without | SR:699 |
| 25 | GPQA verdict "No" → FC "near parity" (SR) | **No**: −6.4 independent; the 2B base is −19.9 | SR:1422 |
| 26 | VibeThinker AIME25 on a "disputed base" (SR) | AIME25 was the clean set | SR:701 |
| 27 | Q4 Tau2 cliff stated bare (SR) | Reasoning mode, competitor harness; replaced by LFM3 Tab. 28 | SR:705 |
| 28 | T1 "about $1–2k" (SR) | $600–2,000; GPU-h ×1.3 at the real MFU | SR:704 |
| 29 | SFT "+20 to +40" (SR) | Extrapolated from a format-failing raw model | SR:754 |
| 30 | TIR "OpenMath-style at rank 2" (SR FC) | Long TIR hurts 1.5B pass@1; redefined as short engine-call SFT+RL | SR:1000, 1298 |
| 31 | Length penalty as an R3 default (SR) | Disputed (JustRL): an A/B | SR:725-728 |
| 32 | Small fixes (SR) | Tulu is Tab. 6; SmolLM3's RULER loss came from mid-training; LFM3 IFBench 73.03; xLAM-2 is NC (evidence only) | SR:691-702 |

---

## 5. Contradictions

**Within the files (resolved by precedence; do not revert).**
1. **Specialist merging:** ban all (body) → allow SFT merges (F3) → RLVR ban plus SFT test-only on an instruct base (G1).
2. **Long-to-short merging:** failure → CPU tool → contested, test only.
3. **GPQA vs gpt-oss-20b:** No → near parity → No.
4. **TIR:** absent → OpenMath-style at rank 2 → short engine-call TIR, with long TIR research-only.
5. **6 GB numbers:** 5.35 → 5.85 / 6.11 → 6.09 (two contexts) / 5.47 (one context).
6. **MA's own advice clashes twice:**
   - §3 says small orthogonal deltas merge well, but 2606.18521 blames sparse, near-orthogonal RL updates for failure (MA:825).
   - §4 prefers on-policy data for retention, but SynthSelf beat OPD by 9.3–16.9 (MA:938).
7. **SR's "8 to 54 points below" range** (SR:997, 1427) does not match its own table: AA-LCR is −5.1, so the range is 5.1–53.8 (SR:1080).
8. *Editor's note, not from the fact-checkers.* MA ledger #6/#7 "quantisation-recovery adapter merged before quantisation" (+3 to +10 [U]) does not reproduce Apple's method.
   - Apple's recovery adapter is trained on the already-quantised base and runs as an adapter.
   - Merging it into BF16 and re-quantising adds fresh rounding error.
   - In a merged-checkpoint design, the right form is QAD.

**With other tracks (unresolved).**
1. **Base and size.**
   - SR R0 cites `base-models.md` (2B bake-off) as authoritative.
   - feas-models cites `base-models-2026.md`: Qwen3.5-4B default, MiniCPM5-2B runner-up. The runtime track says the 4B is not viable on a T0 CPU.
   - **Net:** two tiers, ~2B on CPU and 4B on 6 GB GPUs. MA already assumes this.
2. **Weight files in the 6 GB arithmetic.**
   - MA uses unsloth's 2.741 GB file. Stock ggml-org is 3.032 GB (feas-runtime).
   - feas-models recommends Q5_K_M/Q6_K on 6 GB, because Tau2 loses ~13 points at Q4_K_M.
   - Q6_K does not fit at 32k (§1 item 8).
3. **Quantisation on CPU.**
   - SR says: without QAD, Q5_K_M/Q6_K. feas-train-eval: Q6_K in v1, QAD-Q4_0 in v1.1.
   - feas-runtime: x86 prefill favours Q4_0/Q4_K_M; Q5_K/Q6_K have no GEMM path (Q6_K about 0.68× prefill).
   - Quality and prefill pull in opposite directions.
4. **Prefill speed.** 45–90 tok/s (MA) vs 31–63 (feas-runtime). Both rest on one unverified snippet, so CPU latencies here may be about 1.5× optimistic.
5. **OPD from a larger teacher.**
   - SR ranks it 3rd.
   - distill-rl gates it on a teacher-gap pilot: a larger teacher from the same pipeline teaches a vendor-distilled student little, while a same-size RL'd teacher recovers more than 80% of the gap (2604.13016). "10× cheaper" excludes teacher cost.
6. **What RL is for.**
   - SR GF.6: RL is for reliability.
   - distill-rl: RL expands pass@k where the base is weak, and our harness tasks are exactly that.
   - Practice agrees (edge-of-competence prompts, report pass@k); budget weight differs.
7. **MOPD.** distill-rl and feas-train-eval treat specialists → MOPD as the core shape. SR FC demotes it (no control). **Default:** one mixed RL run, with MOPD only if it wins a compute-matched A/B.
8. **CPU thinking budget.** SR allows ≤1k tokens: 56–83 s at 12–18 tok/s, or 145 s at 6.9 tok/s. distill-rl allows ~256. Use 256 on CPU and 1k on GPU.
9. **Inline size.** MA: a 0.8B on CPU. native-model: the ~350M class for sub-150 ms. distill-rl: 0.3–1.5B across tracks.
10. **Fair baseline.** SR's C1 is a same-data 9B. distill-rl's A2 is gpt-oss-20b LoRA-tuned on the same data. Complementary; run both.
11. **Cost.** SR assumes $2–4 per H100-hour. feas-train-eval: no H100 on HF Jobs; T0 costs $435–800 (H200) or $690–1,270 (A100), plus $400–700 for the 4B.
12. **LoRA Land framing.** arch-quant: "+10" is an oracle pick per task, the mean fine-tune is +2.7, and Phi-2 is +0.016. Never quote "+10".
13. **4B full-FT memory.** 67.3 GB (MA, text only) vs 74.6 GB (feas-train-eval, with vision). Drop vision, or plan ZeRO-3 or an H200.

---

## 6. Risks and open questions

**Risks**
1. **Nothing is measured.** All CPU speeds rest on one snippet. The D-03/D-04 layouts need hardware confirmation.
2. **Merges are untested on GDN hybrids.** Merge-back evidence starts at 3B (averaging) and 7B (merge-back).
3. **Single-seed literature.** This covers 2512.23165, SynthSelf, Hybrid-LoRA, LFM3's stages, OLMo 3 and Tulu. Expect smaller effects when we replicate.
4. **Harness and seed noise** (up to 21 and 5–15 points) exceed most published gaps.
5. **Q4 damage hits our core behaviour.** Grammar masks syntax but not field choice. The non-thinking quantisation penalty is unmeasured.
6. **Calibration** (distill-rl): OPD and self-distillation cause overconfidence, and quantisation amplifies failure modes up to 2.5×. Every weight-changing stage, merge-back included, must pass the abstain suite.
7. **Sidecar.**
   - The cache is not cleared on adapter changes.
   - Co-batching may make inline keystrokes wait for the agent.
   - A unified KV can be slower when sequences share no prefix.
   - `llama-cpp-2` lags llama.cpp.
8. **The MTP head goes stale** after fine-tuning.
9. **Contamination:**
   - When2Call overlaps BFCL v2 Live.
   - AIME24 is contaminated.
   - The Qwen2.5-Math family is contaminated on MATH-500, AMC and AIME24.
10. **Licence provenance:** ToolACE, CC-BY-SA rows, LIMO's licence, and Llama rows inside "permissive" aggregates.
11. **Evaluation cost:** 469–1,718 paired items per comparison, at ≥10 seeds.

**Open questions (each is an experiment)**
1. Does short engine-call maths work at 1–2B? **Run first.**
2. Teacher-gap pilot for OPD from a 9B/27B teacher.
3. Specialists + MOPD vs extended mixed RL, compute-matched.
4. Where is the merge-back α optimum at 2B/4B, and does LiNeS beat uniform on GDN hybrids?
5. Are 2–5B QAD tokens enough? What is the tool-call delta at Q4/Q5/Q6 with the grammar on, in non-thinking mode?
6. On hardware: buffer sizes, inline latency beside a 32k agent sequence, and the real 6 GB fit.
7. Which replay fraction and which general KL set protect IFEval and BFCL irrelevance in RL?
8. Does llama.cpp's aLoRA path handle GDN state correctly? This matters only if packs return.
9. Unverified inputs: AA's GPQA methodology, gpt-oss CoT lengths, the TinyAgent test size, and the OpenMath Tab. 7 column order.

---

## 7. Decisions only the owner can make

| # | Decision | Recommended default |
|---|---|---|
| O1 | **Size vs the "1–2B" ambition** | Two tiers: ~2B on CPU (smaller inline model) and 4B on 6 GB GPUs. Say publicly that the 4B's general strength comes from its base |
| O2 | **Runtime adapters or skill packs** | None in the first AI release; merged checkpoints only. Revisit aLoRA after the sidecar exists and the round-trip tests pass |
| O3 | **Training budget** | Pilots first at T0 scale: teacher-gap, engine-call maths, short QAD, MOPD A/B. Then T1 (300–500 GPU-h). Plan **$1–3k**, given H200/A100 pricing. No T2 or pre-training |
| O4 | **Controls before claims** | Fund C1 (same-data 9B LoRA) and C2 (gpt-oss-20b best-prompted, plus LoRA-tuned), about 10–100 GPU-h, and ≥1,000 paired items per claim. No "beats" wording without C1–C10 |
| O5 | **Public wording** | "Matches or beats much larger general models on the app's own verified tasks at the shipped quantisation", with the gap to a 9B and the losses stated. Never "beats 20B in raw intelligence" |
| O6 | **"Complex maths" goal** | Engine-call correctness on our own held-out set, ≤1k tokens on GPU and ≤256 on CPU. Competition maths is not a target |
| O7 | **Thinking mode** | Non-thinking on CPU. Capped thinking on the GPU agent only if it passes the gates and the latency bar |
| O8 | **Quantisation** | Agent v1 at Q5_K_M (Q6_K only at a 16k context on 6 GB) until QAD-Q4_0 passes every gate. On x86, decide by measured prefill and the tool-call delta |
| O9 | **Data licences** | Exclude NC data, Llama rows and ToolACE. Legal review of CC-BY-SA rows. Ship an attribution file |
| O10 | **Third-party merges** | Never; only our own checkpoints and the vendor parent |
| O11 | **MOPD vs mixed RL** | Mixed RL by default; MOPD only if it wins a compute-matched A/B |
| O12 | **1.0 groundwork** | None from this track |

---

## 8. Merged technique ledger

Gains are for 1–2B on our in-domain verified tasks unless a benchmark is named. Ranges are the files' extrapolations, not measurements.

| # | Technique | Expected gain at 1–2B (range) | Evidence after FC/GF | Cost | Tier | Verdict |
|---|---|---|---|---|---|---|
| 1 | Execution-verified SFT with no-call/abstain/clarify items, turn masking, compact schema | +15 to +35 in-harness over base (cross-track [OD]). Without no-call items, irrelevance detection drops ~22 | Direction strong (ToolRL +21.3; When2Call +18.4 F1); size unmeasured | 5–50 GPU-h; data work | both, T0 | **adopt** |
| 2 | One merged multitask checkpoint per tier; no runtime adapters | Avoids an 11–32 s CPU re-read per switch and +2.5–12% decode. Multitask beats merging by 0.06–0.10 (1B) | Strong ([S]; 2410.03617; MergeBench) | Low | both, T0 | **adopt** |
| 3 | Full FT ≤2B for SFT and RL; DoRA or LoRA+ (merged) for 4B RL | vs LoRA r=32: +2.4 (full), +4.1 (DoRA) at 1.5B | Moderate–weak (one seed) | 30.1 GB on one 80 GB GPU | both, T0 | **adopt** (replicate once) |
| 4 | Merge-back to parent, α swept incl. 1.0, gated | Recovers general skills. 7–15B: +11% target at −0.7% OOD. A fixed α=0.5 can cost 14.5–16.9 | Moderate 3–15B; none at 2B | Evaluation only | both, T0 | **adopt** |
| 5 | Retention-aware SFT (low LR/batch, replay, retention-aware checkpoints) | +0.5 to +1.5 retention | Moderate (includes a 1B) | Low | both, T0 | **adopt** |
| 6 | RLVR, binary state-checked rewards, edge-of-competence prompts | After SFT +0.4 to +1.8 general; +2 to +9 in-harness (cross-track). LFM3 +13.3 (own harness) | Direction strong; size after SFT small | 40–60 GPU-h/run | agent, T0 | **adopt**; report pass@k |
| 7 | Abstain/clarify RPO (When2Call) | Hallucination 16% → 1.9%; F1 +21.3 (4B); BFCL Live AST −3.9 | Strong (two sizes) | 2–4 GPU-h | both, T0 | **adopt**; hold out BFCL Live |
| 8 | Loop/doom removal (FTPO or DPO) | Loops −15 to −20 points; length −61% (SFT stage) | Moderate (one paper, large effect) | Very low | both, T0 | **adopt**; test with `min_p=0` |
| 9 | Length control: 1,024/4,096 caps, 2:1 batches, ~5% truncated traces | −30 to −60% tokens at ≈ equal accuracy | Moderate | Very low | both, T0 | **adopt** |
| 10 | Instruction-hierarchy / injection RL with rubrics | IHEval +10 to +18 (8B-total evidence) | Moderate | Low–moderate | both, T1 | **adopt** |
| 11 | Shipping-quant gate (all numbers at the shipped GGUF, grammar on) | Exposes hidden −2.6 to −6.6 Q4 losses | Strong | Evaluation only | both, T0 | **adopt** |
| 12 | QAD to the exact shipping format | Closes ~65% of the average Q4 gap, 91% of IFStruct's | Moderate (one 1.7B paper); token budget [U] | 55–294 H100-h | inline T1, both T2 | **pilot** (Q5/Q6 until then) |
| 13 | Short engine-call reasoning: SFT, then RL on execution rewards | Unknown at budget. ToRL 1.5B +13.4 (4 problems); 8B +15–16.6 (confounded) | Untested at 1–2B; long SFT-TIR is **negative** | Moderate | agent, T1 | **pilot** (first) |
| 14 | OPD from a same-tokenizer teacher | 8B: +14.5 vs RL +8.9; pass@64 +3.3. No data at ≤2B | Strong at 8B, weak at 2B | Teacher inference | both, T1 | **pilot** (teacher-gap first) |
| 15 | SynthSelf-style target rewriting | +4.2 acquisition, +1.2 retention | Moderate, one seed; a 9B aligner is untested | Teacher inference | both, T1 | **pilot** |
| 16 | RL specialists + multi-teacher OPD | +3.32 as an extra stage; 131% tool recovery; +30% length | Weak–moderate (vendor) | 20–60 GPU-h + specialists | agent, T1 | **pilot** (compute-matched A/B) |
| 17 | Delta-learning DPO before RL | +2 to +4 (7–8B, one run each) | Moderate | Low | both, T1 | **pilot** |
| 18 | RL length term (AdaptThink / ThinkPrune / L1) | +1.4 MATH500 at −64% tokens (1.5B) | Moderate; penalties can collapse exploration | Very low | CPU first, T1 | **pilot** (A/B) |
| 19 | Separate same-family inline model on CPU (`n_ubatch` 128) | −0.38 GB RAM; better time to first token [U] | [S+D]; sub-150 ms may need 350M | Low | inline CPU, T1 | **pilot** (size by latency) |
| 20 | One context, two sequences, unified KV, flash attention on 6 GB | 5.22–5.47 GB (Q4); 5.46–5.72 GB (Q6_K at 16k) | [S+D], unmeasured | Sidecar work | GPU | **adopt** (verify) |
| 21 | In-run checkpoint averaging; soup with pre-RL to repair regressions | +0 to +2; recovers long context | Weak–moderate | Very low | both, T0 | **adopt** (sweep candidates) |
| 22 | Schema versioning, randomised-schema training, Rust shims | Prevents regressions | Engineering | Low | agent | **adopt** |
| 23 | Easy/short agentic tasks first; action-rubric rewards | +3 to +5 (a peak on an internal set) | Weak | Low–moderate | agent, T1 | **pilot** |
| 24 | Mix-Long short/long CoT | +5 to +8 maths (3B) | Moderate | Low | agent, T1 | **pilot** (only if thinking ships) |
| 25 | SFT-specialist weight merge on the instruct 2B | 90–99% of specialists; ≤ multitask. 1.5B pairs −6 to −23 | Weak at our scale | Low | — | **pilot** (low priority; packs only) |
| 26 | Adapter-conversion and merge round-trip tests | Prevents silent ×0.18–0.25 scale errors and V-reorder bugs | [S+D] | Low | any adapter | **adopt** (if adapters return; reuse for merges) |
| 27 | PTM train-then-merge for later packs | "Nearly all" skills kept (7B) | Moderate at 7B | Low | next release | **skip** for v1 |
| 28 | aLoRA skill packs | Small at short prompts; conversion work | Weak | Medium | — | **skip** for v1 |
| 29 | NB-LoRA | Unknown at 2B | Weak | Medium | — | **skip** (stage order avoids it) |
| 30 | Agentic mid-training (20–50B tokens) | Unknown at 2B | Weak | 200–480 GPU-h | — | **skip** (T2 only if a ceiling) |
| 31 | Long-to-short weight merge | −17.6 MATH500 in the independent replication | Contested | Low | — | **skip** |
| 32 | RLVR-specialist weight merging | −5.6 to −26.8 HumanEval | Strong **against** | Low | — | **skip** |
| 33 | Long CoT / long TIR distillation; MCTS + PRM at inference | +20 to +50 AIME on paper; 10–28 min per answer on CPU | Irrelevant to the product | Moderate–high | — | **skip** (research only) |
| 34 | PiSSA/MiLoRA for RL; LoRA routers; control vectors; evolutionary merge; recovery adapter merged before quantisation | Collapse / ≈0 / unknown / costly / superseded by QAD | Weak or against | — | — | **skip** |
| 35 | Pre-training or pre-training KD | +7.4 (Gemma 2), but needs pre-training | Out of scope | $190k–385k | — | **skip** |
| gate | Regression gates 0–5 + controls C1–C10 (paired, ≥10 seeds, power-sized, fresh items, pre-registered) | Not a gain; makes every row decidable | — | Evaluation and labelling | all | **adopt** (mandatory) |

---

## 9. Can a 1–2B model beat 20B-class models here?

**Corrected answer: no in raw intelligence, and the evidence is now from one vendor's own harness. A win is plausible only on the app's own narrow, verified tasks, against an untuned 20B-class model given the same tools, and it is unproven until the controls are run.**

| Axis | Verdict | Key evidence |
|---|---|---|
| General intelligence | **No** | Qwen3.5-2B vs gpt-oss-20b on the vendor's cards: MMLU-Pro −8.3, GPQA −19.9, IFEval −9.6, IFBench −23.8, HMMT −53.8, AA-LCR −5.1 [V]. A same-recipe fine-tuned 7B beats a fine-tuned 2B on 29/31 tasks |
| Knowledge and recall | **No** | The knowledge bound is 7× lower (bf16) and 20× lower (int4). Recall goes to retrieval for both models (gpt-oss-20b SimpleQA 6.7%) |
| Narrow in-app actions (Rust computes) | **Plausible vs an untuned 20B; unlikely vs a same-data 20B; unproven** | Ceiling is parity: Phi-2 0.677 vs prompted GPT-4 0.661 (20/1/10); TinyAgent +0.98, but the same-data 7B +4.89 |
| Single-turn function calling | Vendor tables say yes, **inside harness noise** | MiniCPM5 66.6 card vs 62.65 Liquid; spread 4–5 (BFCL), up to 21 (IFBench) |
| Instruction following | Plausible in bf16; **most damaged at Q4** without QAD | LFM3 Q4_0: IFBench −5.1, IFStruct −6.6 |
| Competition maths | **No** against medium/high effort; not shippable | ~20k tokens per answer = 18–28 min on CPU |
| Maths at product budgets | **Unknown.** Route: short engine calls with RL | Tools +20.4 AIME25 for gpt-oss-20b at low effort; long TIR hurts 1.5B |
| Long multi-turn agents | **No** | Bolt Tau2 −19.96 vs Qwen3.5-4B; ToolRL 1.5B multi-turn 2.25% |
| ~4B agent tier, general axes | **Plausible** on GPQA, MMLU-Pro, IFEval, AA-LCR; **not** on IFBench, maths or code. Credit the base | Qwen3.5-4B vs gpt-oss-20b: +4.3, +4.7, +1.6, +26.3; −5.9, −2.7, −18.8 [V] |

**What "20B-class" means.** gpt-oss-20b is 20.91B total but 3.61B active. That is 9.19× our memory but only 1.59× our compute per token, and it decodes only 1.86× slower than a 2B at Q4_K_M. Near-parity on reasoning benchmarks is less surprising than the name suggests; the real gap is stored knowledge.

**Overclaims the fact-checkers and gap-fills removed:**
1. Reading "20B" as 20B of compute. It is a 3.6B-active MoE (SR FC O14, GF.1).
2. "Yes, likely" on narrow tasks. Now "plausible vs an untuned 20B; unproven" (SR GF.8).
3. GPQA "near parity". It is −6.4 independent; the 2B base is −19.9.
4. gpt-oss-20b "low 57.5" as a no-tools score. It is 37.1 without tools (SR V19).
5. LoRA Land as "+10 over GPT-4" or "22 of 31". It is +0.016, 20/1/10, against a depressed GPT-4 (MA G4; arch-quant).
6. MA's "a specialised 2B should match or beat a 20B". Now a pre-registered hypothesis with a best-prompted comparator, matched budgets, paired 2σ and a same-data 9B (MA F2, G7).
7. Every cross-table "beats". All sit inside harness spread (SR GF.3).
8. AIME-based claims. At n=30 the half-width is ±17.9, so no difference under about 18 points is supported.

**The only defensible claim (after C1–C10):**

> "On N held-out [domain] tasks, [model] at [quant] scores X ± s (10 seeds) vs Y for gpt-oss-20b at [effort], same tools, schema and grammar (paired McNemar p = …). A same-data 9B scores Z. On general knowledge it scores below both." (SR:1343-1345)
