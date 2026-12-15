# Digest: base-model feasibility (feas-models track)

Date: 2026-12-15. Digest for the lead architect.

**Inputs, all read in full, with the shorthand used below:**
- `bm26` = `research/base-models-2026.md`: the 2026 decision and AUTHORITATIVE for the base choice. It was written after the fact-check and has no Fact-check or Gap-fill section of its own.
- `fc26` = `research/models2026/fact-check.md`: the second pass over the deep dives.
- `sel` = `research/models2026/selection.md`: written before that fact-check.
- `bm` = `research/base-models.md`: the older survey. Its `## Fact-check` rows (`bm FC-n`) override its body.

No input has a Gap-fill section. To settle questions I also read dives `d1` (Qwen3.5-4B), `d4` (MiniCPM5-2B) and `d7` (Qwen3.5-9B). I grepped six other tracks for contradictions, and re-read five repository lines myself (§2.8).

**Evidence tags:** [V] vendor about its own model; [C] a competitor's card on its own harness (third-party, not neutral); [AA] Artificial Analysis via snippets or a † relay; [M] measured by a third party; [E] estimate; [U] unverified.

---

## 1. Bottom line

1. **The base pick is made and survives fact-check.**
   - **Default:** `Qwen/Qwen3.5-4B`, Apache-2.0, released 2026-02-27. Fine-tune the instruct checkpoint first, with `-Base` as the A/B arm.
   - **Optional larger tier and teacher:** `Qwen/Qwen3.5-9B`.
   - **Runner-up and alternative lane:** `openbmb/MiniCPM5-2B`, with `openbmb/MiniCPM5-15B-A2.5B` as its teacher and larger tier (bm26:37-39).
2. **It is not a 1-2B model.** Qwen3.5-4B has 4.66B parameters in total, about 4.21B of them in the text LM. That conflicts with the owner's stated 1-2B ambition. Choosing the size class is an owner decision (§7, O1).
3. **Why Qwen3.5-4B:** of everything that fits a 6 GB card, it has the best multi-turn tool completion.
   - In NVIDIA's single shared harness [C]: Tau2 75.06, against 55.10 for Bolt-E4B and 38.50 for Gemma-4-E4B.
   - Best long context: RULER-64K 95.15 and LongBench v2 59.93.
   - Small KV: 32 KiB/token plus about 50 MiB of fixed state.
   - A verbatim Apache-2.0 LICENSE file.
4. **It fits the 6 GB target with room.** At 32k context it needs about 4.1 GiB at Q4_K_M, 4.5 GiB at Q5_K_M and 4.8 GiB at Q6_K, all estimates. 128k fits only with Q4 weights and quantised KV.
5. **Its weaknesses are the owner's exact red lines:**
   - Restraint and abstention are the worst of the finalists: When2Call-MT 37.85 and RelyToolBench 43.35 [C].
   - AA-Omniscience non-hallucination is 13.64, against 52.59 for the 9B and 84.44 for MiniCPM5-2B [C].
   - Tau2 loses about 13 points at Q4_K_M [C].
   - Naive tool SFT made restraint worse in a public LoRA (irrelevance 80 to 42).
6. **Evidence gap:** every published tool score is from thinking (reasoning) mode. The product will run tool turns in non-thinking mode, where nothing has been measured.
7. **The GPU-less laptop leg is weak and unmeasured.** Estimates put 4B decode at 4-18 tok/s and CPU prefill of 8k tokens at minutes. The sources disagree on whether the 4B is acceptable on an 8 GB GPU-less machine at all. The fallback is a distilled `Qwen/Qwen3.5-2B` student, which shares the tokenizer and template; MiniCPM5-2B is the alternative.
8. **No tokens/s figure has been measured** on a 6 GB laptop GPU or an ordinary x86 CPU for any finalist.
9. **The only production runtime is llama.cpp over Rust FFI.** candle has no Qwen3.5, and mistral.rs cannot load the `qwen35` GGUF. The current `llama-cpp-2` release (0.1.161, 2026-11-03) predates the required Vulkan GDN kernel (2026-11-20), and the repo bans git dependencies (`deny.toml:70,72`).
10. **Hybrid-state runtime rules:** there is no KV shift, so the fixed prefix must be snapshotted and restored. Draft-model speculation is a net slowdown; use MTP only, and note that transformers fine-tuning drops the MTP head.
11. **Most cross-model numbers are competitor-run,** with 5-28 points of spread for the same model (Qwen3.5-4B IFBench: 38.16 to 66.67). The gate is an in-house harness: the exact shipped GGUF, through the Rust runtime, on the app's real tool schemas, in both thinking modes.
12. **Licensing is clean** for Qwen and MiniCPM (Apache-2.0), and a renamed, honestly-attributed fine-tune is permitted (Apache §6). LFM3-1.7B is excluded by its US$10M revenue cap with termination and deletion, though it would otherwise rank second.
13. **No 1.0 groundwork is required** by this track. SPEC lists AI as out of scope for v1.0 (`docs/SPEC.md:148`).

---

## 2. Key facts and numbers

Status values:
- **confirmed**: reproduced from a primary source by a fact-check, or by me for repo lines.
- **corrected**: the substance holds but a label or detail was fixed.
- **unverified**: no primary source was reachable, or no measurement exists.

### 2.1 Default: `Qwen/Qwen3.5-4B` (instruct) / `Qwen/Qwen3.5-4B-Base`

| # | Fact | Value | Setting | Source | Status |
|---|---|---|---|---|---|
| Q1 | Release | createdAt 2026-02-27T14:45:03Z (Base 13:20:09Z); announced 2026-03-02 | HF API | fc26:53; marktechpost 2026-03-02 | confirmed |
| Q2 | Licence | Apache-2.0 LICENSE file, identical to apache.org except "Copyright 2026 Alibaba Cloud"; not gated | instruct and Base repos | fc26:54; huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE | confirmed |
| Q3 | Parameters | 4,659,865,088 in total, including vision and MTP. About 0.45B is vision plus MTP, so the text LM is about 4.21B and the non-embedding LM about 3.57B | safetensors | fc26:55; d1:68-75 | confirmed (split is [E]) |
| Q4 | Architecture | 32 layers: 24 Gated DeltaNet + 8 full attention (every 4th). 16 Q / 4 KV heads, head_dim 256, hidden 2560, FFN 9216, vocab 248,320, tied embeddings, 1 MTP layer, rope theta 1e7, partial rotary 0.25. Class `Qwen3_5ForConditionalGeneration` (VL) | config.json | fc26:55; sel:145 | confirmed |
| Q5 | KV and state | 32,768 B/token (8 × 4 × 256 × 2 × 2), plus a recurrent state of 24 × 32 × 128 × 128 × 4 B = 48 MiB, plus a small conv state | f16 KV | fc26:56; bm:455 | confirmed |
| Q6 | Context | 262,144 native; YaRN to 1,010,000. The card says "advise maintaining a context length of at least 128K tokens to preserve thinking capabilities" | card | fc26:57; d1:83 | confirmed |
| Q7 | Vendor scores (thinking) | BFCL-V4 50.3, TAU2 79.9 (with airline fixes), IFBench 59.2, IFEval 89.8, MMLU-Pro 79.1, GPQA-D 76.2, AA-LCR 57.0, LongBench v2 50.0 | Qwen card | fc26:58; sel:152 | confirmed [V] |
| Q8 | NVIDIA NeMo-Gym, BF16 → Q4_K_M | BFCL-v3 70.95→70.56; When2Call-MT 37.85→42.88; ToolSandbox 69.54→74.51; **Tau2 75.06→61.74**; RelyToolBench 43.35→38.34; IFBench 58.91→66.67; InverseIFEval 30.98→22.04; RULER-64K 95.15→95.37; LongBench v2 59.93→58.28 | reasoning mode except RULER | sel:155-165; Bolt-E4B card | corrected: label [C], not "independent" (fc26:59) |
| Q9 | NVIDIA 21-row mean, BF16 / Q4 | Qwen 57.75 / 57.94; Bolt 63.85 / 63.58; Gemma 58.10 / 57.79. Mean absolute Q4 change: Qwen 3.65, Bolt 2.08, Gemma 2.22 | same | fc26:104 | confirmed (recomputed) |
| Q10 | AA cells | τ²-Telecom 92.1; τ³-Banking 6.8 | relayed with † on the MiniCPM5-2B card | fc26:60 | confirmed as an AA relay. dive-1's "could not verify" was refuted |
| Q11 | Hallucination | AA-Omniscience non-hallucination **13.64**, against Qwen3.5-9B 52.59, MiniCPM5-2B 84.44, LFM3 92.93 and Gemma-4-E4B 72.09 | LFM3 card [C], vLLM BF16 | bm FC-13 (bm:669); bm26:248 | confirmed as published [C] |
| Q12 | Other competitor cells | LFM3 card: BFCL V4 55.12, IFBench 38.16, RULER-128K 84.63, MCP-Atlas 41.37. MiniCPM5-2B card: BFCL v4 56.8 | [C] | bm:263-273; fc26:61 | confirmed; shows the harness spread |
| Q13 | SynthDCB (community leaderboard) | 34.674 (best ≤4B); Qwen3.5-9B 40.846 | HF dataset X-LANCE/SynthDCB | fc26:191 | unverified (the leaderboard carries its own "unverified" flag) |
| Q14 | GGUF sizes | No official `Qwen/Qwen3.5-4B-GGUF` (HTTP 401). ggml-org Q4_K_M 3,032,091,584 B and Q8_0 4,482,403,264 B. unsloth Q4_K_M 2,740,937,888, Q5_K_M 3,143,656,608, Q6_K 3,525,956,768, IQ4_XS 2,477,053,088. MTP draft `mtp-Qwen3.5-4B-Q4_0.gguf` 0.436 GB | HF tree API | fc26:62; bm:336 | confirmed |
| Q15 | 6 GB fit, 32k | Q4_K_M ≈4.10 GiB (fc26: ≈4.2-4.4 GB); Q5_K_M ≈4.48 GiB; Q6_K ≈4.83 GiB (sel: 4.9-5.2 GB). At 8k: 3.35 GiB at Q4_K_M, 4.08 at Q6_K. Budget 5-5.5 GB | f16 KV, no mmproj, 0.3-0.5 GB buffers | bm26:62; fc26:64; sel:107 | confirmed as [E]; not measured |
| Q16 | 128k on 6 GB | Only with Q4 weights and q8/q4 KV. 4.0 GiB of f16 KV at 128k; 2.125 GiB at q8_0 | — | bm26:62; bm:468 | confirmed [E] |
| Q17 | CPU-laptop RAM | 8k ≈3.46 GB; 32k ≈4.26 GB at Q4_K_M | Q4_K_M + 0.4 GB buffers | bm:491; bm FC-17 | confirmed arithmetic; inputs unmeasured |
| Q18 | CPU decode | 6-10 tok/s DDR4, 10-18 DDR5 (bm26). Worst case (single-channel DDR4, 12-15 GB/s): 4-5 tok/s. Dual-channel: 9-11 short, 7-8 at 32k (bm) | Q4_K_M | bm26:62; bm:387 | unverified [E] |
| Q19 | CPU prefill | Worst case, 4-core AVX2: 20-34 tok/s short, 16-26 at 32k. Ingesting 8k takes 4-7 min; 32k takes 21-34 min (bm). bm26 says "50-200 tok/s" | 150-250 GFLOPS effective | bm:430; bm FC-21; bm26:62 | unverified [E]; FC-21 corrected the premise but kept the range for K-quants |
| Q20 | Measured GPU decode | RTX 3070 8 GB **99.1 tok/s**; RTX 4070 12 GB 116.7 tok/s | llama.cpp, issue #32776 | d1:371-372; bm26:452 | unverified (issue text, not re-run) |
| Q21 | Measured Apple | M1 8 GB MLX: 21.6 tok/s generation, 143.6 tok/s prompt at 4k, 3.9 GB peak | oMLX community | d1:388 | unverified [secondary] |
| Q22 | Speculation | Classic draft-model speculation is **slower**: x0.41 (RTX 3070) and x0.46 (RTX 4070) at 56% acceptance. MTP self-speculation via `--spec-type draft-mtp` (PR #22673, 2026-05-16); "~1.5-2x" is generic and unmeasured on a 4B | llama.cpp | d1:283, 300, 399 | unverified (PR and issue numbers) |
| Q23 | MTP lost in training | `Qwen3_5ForCausalLM` drops `^mtp.*` and `^model.visual.*` on load. Fine-tuning through transformers loses the MTP head unless it is grafted back or retrained | transformers | d1:407 | confirmed [V source file] |
| Q24 | Thinking control | `enable_thinking=false` inserts an empty `<think></think>`. The card: "Qwen3.5 does not officially support the soft switch … `/think` and `/nothink`" | template | d1:138-139 | confirmed [V] |
| Q25 | Restraint under naive tuning | A third-party xLAM LoRA dropped irrelevance from 80 to 42 (−38 pp) and live_irrelevance from 98 to 78 | huggingface.co/sukhrobnurali/tooltuned-qwen-3.5-4b | d1:272; bm26:211 | unverified (third party) |
| Q26 | Training memory | With a 248k vocabulary, full logits at 8k sequence length are 4.07 GB in bf16 (8.1 GB in fp32). Needs chunked or fused cross-entropy | — | d1:364 | [E] |
| Q27 | Fine-tuning and wire format | TRL, Unsloth, Axolotl and NeMo handle GDN layers (fla kernels). Tool calls use Qwen3-Coder XML (`<tool_call><function=NAME><parameter=ARG>`); results go in `<tool_response>` | — | bm26:126; bm FC-23 | format confirmed; per-framework support unverified (bm:134) |

### 2.2 Larger tier and teacher: `Qwen/Qwen3.5-9B`

| # | Fact | Value | Setting | Source | Status |
|---|---|---|---|---|---|
| N1 | Release and licence | createdAt 2026-02-27T12:58:26Z (Base 2026-02-26); Apache-2.0 verbatim | HF API | fc26:186-187 | confirmed |
| N2 | Parameters | 9,653,104,368 in total (8.95B text LM); untied embeddings; same 32 KiB/token KV and layer layout as the 4B; vocab 248,320 | config | fc26:188 | confirmed |
| N3 | Vendor scores | BFCL-V4 66.1, TAU2 **79.1** (no gain over the 4B's 79.9), IFBench 64.5, IFEval 91.5, AA-LCR 63.0, GPQA-D 81.7, MMLU-Pro 82.5, LongBench v2 55.2 | Qwen card | fc26:190; sel:383 | confirmed [V] |
| N4 | Competitor cells | LFM3 card: RULER-128K 87.11, non-hallucination 52.59. MiniCPM5-15B card: τ³-Banking 7.2, AA-LCR 70.0*. Nanbeige card: Toolathlon 26.85 | [C] | fc26:191; sel:313-324 | confirmed as published |
| N5 | Measured memory | Peak GPU memory at 8k, f16 KV, `-np 1`, no projector, llama.cpp b11617 on an RTX 5090: unsloth Q4_K_M **5.7 GiB**; IQ4_XS 5.3; UD-Q4_K_XL 6.1; Q5_K_S 6.2; Q8_0 8.8; bartowski Q4_K_M 6.0. **7.0 GiB with the projector.** CPU-only Q4_K_M RSS 8.21 GiB | turintech RESULTS.md | fc26:192 | confirmed [M] (the only hard memory measurement in the set) |
| N6 | GGUF | unsloth Q4_K_M 5,680,522,464; IQ4_XS 5,168,653,536; Q5_K_M 6,577,841,376; Q6_K 7,458,301,152; Q8_0 9,527,502,048 B. Only community GGUFs exist | tree API | fc26:193 | confirmed |
| N7 | Fit | Fails 6 GB. 8 GB GPU: Q4_K_M at 16-32k (≈6.0-6.45 GiB; sel says about 16k). 12 GB: Q6_K/Q8_0 at 32k. 16 GB+ Mac | — | bm26:170, 254-256; sel:113 | [E] |
| N8 | CPU speed | Ryzen 7735HS CPU 7.9-8.5 tok/s; Apple M5 CPU 11.9 tok/s; about 1.6× slower than the 4B | llama.cpp #31229 and #25547 | bm26:68, 260 | unverified [M, issue text] |
| N9 | EOS | config `eos_token_id` 248044 (`<\|endoftext\|>`); chat EOS `<\|im_end\|>` 248046. No generation_config.json ships, so write `eos_token_id: [248046, 248044]` | — | d7:125, 695-698; bm26:262 | confirmed [V] |
| N10 | Larger-tier bar | It must beat the 4B at Q8_0 with 128k on the same hardware, which re-scores to about 86, level with the 9B | rubric | bm26:174 | [E] |

### 2.3 Runner-up lane and CPU-tier candidates

| # | Fact | Value | Source | Status |
|---|---|---|---|---|
| M1 | MiniCPM5-2B identity | 2,516,756,480 params; `LlamaForCausalLM`; 42 layers; hidden 2048; FFN 6144; 16 Q / 2 KV; head_dim 128; vocab 130,560, untied; context 131,072; eos [1, 130073]. createdAt 2026-09-06 (Base 2026-08-27); released 2026-09-07 | fc26:120-124 | confirmed |
| M2 | MiniCPM5-2B licence | Apache-2.0 via the card and GitHub `OpenBMB/MiniCPM` LICENSE; **no LICENSE file in the HF repo** | fc26:121; bm FC-6 | confirmed |
| M3 | MiniCPM5-2B KV | 43,008 B/token. 32k f16 KV is 1.31 GiB; 128k is 5.25 GiB, which needs q8 | fc26:123; bm:469 | confirmed |
| M4 | MiniCPM5-2B scores | [V]: BFCL v4 66.6; τ²-Telecom 97.1 (internal); IFBench 66.3; IFEval 86.7; NoLiMa 68.1; LongBench v2 43.7; AA τ³-Banking **20.8** (†, best under 4B). [C]: BFCL V4 62.65, τ³ avg 69.44, RULER-128K 37.96, non-hallucination 84.44 (LFM3 card); Toolathlon 4.63 (Nanbeige card). SynthDCB 8.70 | fc26:125-127; sel:305-307 | confirmed as published. dive-4's "not found" was refuted |
| M5 | MiniCPM5-2B fit | Q4_K_M 1,561,318,368 B; Q8_0 2,679,710,688 B. Q8_0 at 32k ≈4.3-4.5 GB on 6 GB; Q4_K_M at 32k ≈3.3 GB | fc26:128-130 | confirmed [E] |
| M6 | MiniCPM5-2B behaviour | **Think-only**: 400B tokens of deep-thinking SFT, and `enable_thinking=false` is not a trained mode. Template bugs #30 (string arguments crash; booleans render as Python `False`) and #32 (list content dropped). Users report tool over-reliance and a **fabricated tool result** (#25, #26). Repetition loops at the default `min_p=0.05`; vendor recommends temperature 1.0, top_p 0.95, min_p 0 | d4:110-111, 290-291, 316 | confirmed [V community threads] |
| M7 | MiniCPM5-2B runtime | llama.cpp arch `llama` + `minicpm5` pre-tokenizer (b9354, unverified) + MiniCPM5 parser (b9833, unverified). DSpark draft GGUF 653 MB. candle and mistral.rs Llama paths are plausible but untested | d4:204-215 | arch confirmed; build numbers unverified |
| M8 | MiniCPM5-2B training assets | Base, Midtrain, SFT and final checkpoints are public; Apache agent data `openbmb/UltraData-SFT-Agent-2609` and `UltraData-RL-2609` | sel:288-290, 327; bm FC-3.6 | confirmed |
| M9 | MiniCPM5-15B-A2.5B | 15,002,556,640 total / 2.5B active; 160 routed + 1 shared experts, 16 routed active; 28 layers; KV 28,672 B/token; context 524,288. **Public 2026-12-03** (createdAt 2026-11-18). Q4_K_M 9,115,883,936 B (8.49 GiB); measured 9.35 GiB at 16k; RTX 5070 decode 168-189 tok/s; needs llama.cpp b12847+. Scores are internal: τ³-Banking 27.6 against 7.2 for Qwen3.5-9B; AutomationBench 26.2 against 4.3 | fc26:206-214; sel:313-324; bm26:171 | confirmed (date corrected); scores [V internal] |
| M10 | `Qwen/Qwen3.5-2B` (planned CPU student) | 2,274,069,824 params including vision; createdAt 2026-02-28; 24 layers (18 GDN + 6 full); 12,288 B/token; state ≈20 MB. GGUF Q4_K_M 1.281 GB, Q6_K 1.575 GB (unsloth; **no ggml-org GGUF**). Total RAM: 32k fp16 2.10 GB; 128k q8 2.56 GB | bm:103, 489; bm FC-15, FC-16 | confirmed |
| M11 | Qwen3.5-2B scores | [V]: BFCL-V4 43.6, TAU2 48.8, IFBench 41.3. [AA]: τ²-Telecom 69.0. NVIDIA [C], BF16→Q4: BFCL-v3 65.33→56.41; **Tau2 61.48→35.85**; When2Call 39.21→40.25; ToolSandbox 45.47→44.72; **RelyToolBench 23.64→11.28**; RULER-64K 90.65→92.02; LongBench v2 32.12→28.64 (last at 2B). Against MiniCPM5-2B (MiniCPM card): LongBench v2 24.9 vs 43.7; NoLiMa 17.1 vs 68.1 | bm:232-239; bm FC-10, FC-11, FC-12; sel:420 | confirmed (FC added the omitted rows) |
| M12 | Qwen3.5-2B mode | "operates in non-thinking mode by default"; "more prone to entering thinking loops" in thinking mode. Non-thinking IFEval is 61.2. No non-thinking tool score is published | bm FC-12; card lines 585 and 893 | confirmed |
| M13 | LFM3-1.7B (excluded, licence) | 1.73B params; 12 KiB/token; Q4_K_M 1.10 GB. [V]: BFCL V4 71.39, ToolSandbox 80.36, IFBench 73.03. Peak 2.25 GB at 32k | fc26:144-151 | confirmed |
| M14 | Ling-3.0-tiny (reserve) | 7.89B total / 1.3B active MoE; MIT (metadata only); Q4_K_M 4.49 GiB, ≈5.2 GiB at 32k; llama.cpp only | bm26:325-379 | size confirmed; scores unverified |

### 2.4 Rejected finalists (facts that justify rejection)

| # | Model | Decisive facts | Source | Status |
|---|---|---|---|---|
| X1 | `google/gemma-4-E4B-it` | Tau2 38.50 [C] / 42.2 [V]; AA τ²-Telecom 20.8; MCP-Atlas 6.19; RULER-128K 18.82 [C]; NoLiMa 2.3 (probably a broken run). Best restraint: When2Call 62.90, RelyToolBench 61.60. 7,996,156,490 total params including a 2.82B PLE table that must stay in host RAM (1.6-3.0 GB). **Licence page unreachable; no LICENSE file** | fc26:77-87, 260 | confirmed / licence unverified |
| X2 | `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16` | RL'd from Gemma-4-E4B-it: Tau2 +17 (55.10), IFBench +21 (63.79), IHEval 84.79. Context 65,536. OpenMDW-1.1 (commercial OK, rights clearance on us). The "-4GB" Q4_K_M is **6,180,446,624 B**. No base of its own. Repo history squashed (single commit 2026-12-04) | fc26:99-106; bm FC-9 | confirmed (naming corrected) |
| X3 | `LiquidAI/LFM3-1.7B` | LFM Open License v1.0: commercial rights only below US$10M group revenue; §11 auto-terminates and requires deletion. Not loadable through `llama-cpp-sys-2` 0.1.161 | fc26:143; bm FC-19 | confirmed |
| X4 | `Nanbeige/Nanbeige4.3-3B` | KV 180,224 B/token (44 slots); about 2× compute per token; 4.8 tok/s CPU [M community]; about 121k output tokens per AA task. Vendor claims (Toolathlon 64.80, SWE-bench Pro 67.85, Terminal-Bench 2.1 68.57) are implausible. No LICENSE file; built-in identity prompt; 6 days old | fc26:163-173 | confirmed / claims flagged |
| X5 | Licence-disqualified | Llama 3.2 (name prefix; also covers outputs, so no Llama teacher); EXAONE 4.0 (NC); Hammer2.1 (NC, outputs clause); Arch-Function ("DigitalOcean" prefix); xLAM-2-3b (CC-BY-NC); Hunyuan (not licensed in EU, UK or South Korea); kanana-2 | bm FC-1 to FC-5, FC-3.2; sel:441 | confirmed |
| X6 | Reserves | granite-4.2-3b (Apache, createdAt **2026-08-07**; IFBench 74.33, BFCL v4 52.41, 80 KiB/token); Bolt-E2B / Gemma-4-E2B (Tau2 31.27 / 27.78); Qwen3.5-0.8B and MiniCPM5-1B (router or draft only) | sel:420-423, 452; bm FC-24 | confirmed (date corrected) |

### 2.5 Runtime and Rust facts

| # | Fact | Value | Source | Status |
|---|---|---|---|---|
| R1 | llama.cpp master arch registry | `qwen35` (llama-arch.cpp line 45); `gemma4` (67); `minicpm5_moe` (132); `lfm3` (146); `nanbeige` (182); `bailingmoe3`. MiniCPM5-2B loads as `llama` | fc26:63, 129, 150, 172, 214; bm26:367 | confirmed |
| R2 | Qwen3.5 fixes to pin past | GDN normalisation fix (#28068, 2026-09-06); Vulkan chunked GDN (#30207, 2026-11-20; coopmat2 #32860, 2026-11-27). GDN kernels exist for CPU, CUDA, HIP, Metal and SYCL | d1:284; bm26:223 | unverified (PR history not re-read; fc26:317) |
| R3 | `llama-cpp-2` crate | 0.1.161, published 2026-11-03T16:26. The vendored `llama-arch.cpp` registers `qwen35` (line 41), `gemma4` (60) and `lfm2`/`lfm2moe` (129-130), but **not `lfm3` and not `minicpm5_moe`** | bm FC-19; rust-inference.md:702 | confirmed |
| R4 | Recurrent-state cache in the vendored crate | `seq_rm` allows only "partial rollback via per-token snapshot index (bounded by n_rs_seq)" (`llama-memory-recurrent.cpp:200-215`); larger truncations fail. Use `state_write`/`state_read` (lines 784, 865) to snapshot the fixed prefix | bm FC-2.4 | confirmed |
| R5 | Quantised KV | "quantized V cache requires flash_attn to be enabled" (`llama-context.cpp:469, 3843-3849`) | bm FC-2.4 | confirmed |
| R6 | Open llama.cpp bugs | #32348 `tool_choice=required` with prompt-cache reuse (open); #32561 Gemma tool-grammar loop; #32776 speculation slowdown | bm26:226, 299; d1:300 | unverified (issue numbers not opened by fc26) |
| R7 | mistral.rs | Qwen3.5 from safetensors only (PR #1993, 2026-03-14). GGUF `qwen35` fails: issue #2125 "Unknown GGUF architecture `qwen35`" is open, and PR #2129 is open. The master `gguf.rs` map entries for Qwen3_5, Gemma4 and Lfm3Vl are **multimodal** loaders, so text-only GGUF support is unverified | d1:285; rust-inference.md:720 | confirmed (master source) / issue state unverified |
| R8 | candle | No `qwen3_5` or `lfm3`. Gemma 4 only non-quantised. MiniCPM5-2B is likely to load via the Llama path (untested) | bm FC-20; rust-inference.md:720 | confirmed |
| R9 | Native tool parsers in llama.cpp | Qwen3-Coder XML; `peg-gemma4`; MiniCPM5 `<function name><param name>`; LFM3 (`additional_tools`); Ling3 `<arg_key>/<arg_value>` | bm26:72-81; fc26:86, 129, 150 | confirmed |
| R10 | Gemma PLE split | `--no-ple`, `--ple-only` and `--shard` documented in `docs/models.md:33-46` | bm FC-18 | confirmed |

### 2.6 Licence clauses (verbatim, Apache-2.0)

Confirmed (fc26:220-224; bm26:386-390):
- **§4:** "(a) You must give any other recipients … a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain … all copyright, patent, trademark, and attribution notices".
- **§6:** "This License does not grant permission to use the trade names … of the Licensor, except as required for reasonable and customary use in describing the origin of the Work".

**Effect:** a renamed commercial fine-tune is allowed (§2). It must keep "Qwen" out of the product name, ship the Apache text, mark modified files, keep "Copyright 2026 Alibaba Cloud" and state its origin in the model card.

### 2.7 Hardware and measurement facts other tracks will lean on

| # | Fact | Value | Source | Status |
|---|---|---|---|---|
| H1 | Owner hardware rule | Default tier: weights + KV + buffers in **5-5.5 GB** on a 6 GB GPU at ≥8k (ideally 32k), and also usable on an 8-16 GB laptop with no dGPU, including Apple Silicon. Larger tier: 8-12+ GB VRAM or 16-32 GB RAM | bm26:11-13; fc26:5 | owner requirement |
| H2 | No target-hardware measurements | No tokens/s measured on a 6 GB laptop GPU or ordinary x86 CPU for any finalist. The turintech RTX 5090 memory figures are the only hard measurement | bm26:414; fc26:319 | confirmed gap |
| H3 | 8 GB x86 budget | Windows 11 idle about 3-4 GB, plus the app and WebView2 about 0.3-0.6 GB, leaves about 2.5-3.5 GB for the model | bm:499 | unverified [E] |
| H4 | 8 GB Mac Metal working set | "about 5.3 GB" is commonly cited; no primary source was found | bm:504; bm FC-17 | unverified |
| H5 | Gemma-4-E4B laptop CPU | Lunar Lake (LiteRT-LM): 173 tok/s prefill, 16.8 decode, so an 8k prompt takes about 47 s on a 4B-class model | sel:128-129 | [M] |

### 2.8 Codebase facts (re-read today)

| # | Fact | File:line | Status |
|---|---|---|---|
| C1 | "Out of scope for v1.0 (P1 unless noted)" heading; "**Other:** AI, key rotation UI, …" | `docs/SPEC.md:141`, `:148` | confirmed |
| C2 | `secret` property values are "Excluded from search, export, previews and AI" | `docs/SPEC.md:1398` | confirmed |
| C3 | Release targets: "window visible ≤ 1 s after launch; Home interactive ≤ 1.5 s; … no idle CPU" | `docs/design/ULTRANOTE-1.0.md:201-202` (bm FC-3.5 cites :202 only) | confirmed, line corrected |
| C4 | "`#![forbid(unsafe_code)]` in every crate (except `src-tauri/src/platform`)" | `CLAUDE.md:46` | confirmed |
| C5 | cargo-deny bans git sources: `unknown-git = "deny"`, `allow-git = []` | `deny.toml:70`, `:72` | confirmed |

---

## 3. Recommendations as concrete design decisions

**Model choice**

- **D1. Default base.** `Qwen/Qwen3.5-4B` instruct. Load it text-only as `Qwen3_5ForCausalLM` and strip the vision tower; about 0.45B of the 4.66B is vision plus MTP. `Qwen/Qwen3.5-4B-Base` + SFT + RL is the A/B arm (bm26:37, 202-206; d1:29). Rebuilding Qwen's agentic RL from Base is the expensive path, so instruct-first is the budget default.
- **D2. Larger tier, also the teacher.** `Qwen/Qwen3.5-9B`, sharing tokenizer, template, parser and KV geometry with the 4B.
  - Ship it only if the harness shows gains over the 4B at Q8_0 with 128k on the same hardware (bm26:174).
  - Expected gains: single-call accuracy (BFCL-V4 66.1 vs 50.3 [V]), abstention (52.59 vs 13.64 [C]), knowledge (MMLU-Pro 82.5, GPQA-D 81.7) and RULER-128K 87.11.
  - Expect no multi-turn gain: TAU2 79.1 vs 79.9.
  - Targets: 8 GB GPU at Q4_K_M with 16-32k; 12 GB GPU at Q6_K/Q8_0 with 32k; 16 GB+ Apple Silicon.
- **D3. CPU-only student.** A distilled `Qwen/Qwen3.5-2B` for GPU-less 8 GB machines, if the harness shows the 4B too slow there.
  - Same 248,320 vocabulary, so logit distillation from the 4B/9B is direct.
  - 12 KiB/token; Q6_K 1.575 GB; about 2.1-2.4 GB total at 32k.
  - Not usable without training: BFCL-V4 43.6, Tau2 at Q4 35.85, RelyToolBench at Q4 11.28 (bm26:239; bm FC-10, FC-12).
- **D4. Alternative lane kept warm.** `openbmb/MiniCPM5-2B` (+ `MiniCPM5-15B-A2.5B` as teacher).
  - Switch if MiniCPM5-2B comes within about 3 points on multi-turn task completion **and** beats Qwen on restraint at the shipped quantisation, or if GPU-less laptops dominate the installed base (bm26:46, 281).
  - If chosen, it brings these obligations (d4:315-358): fix template bugs #30/#32; render non-string arguments as JSON; train a no-think mode; train to never fabricate `<tool_response>`; check loop resistance under greedy decoding; set min_p 0.
- **D5. Excluded as bases:** LFM3-1.7B (licence), Gemma-4-E4B (task completion; collapses past 64K), Nanbeige4.3-3B (memory, speed, implausible claims) and Ling-3.0-tiny (reserve for a 16 GB GPU-less tier). Keep Bolt-E4B as **the target to beat** in RL evaluation (bm26:294-300).

**Evaluation gate (before committing training compute)**

- **D6. Bake-off harness.** In-house, running the **exact shipped GGUF** through the Rust/llama.cpp runtime with the app's real tool schemas.
  - Arms: Qwen3.5-4B Q5_K_M vs MiniCPM5-2B Q8_0 vs Bolt-E4B Q4_K_M, each in thinking and non-thinking mode.
  - Coverage: single, parallel and multi-turn calls; restraint and clarification; error recovery; long tool outputs.
  - Public smoke suites: BFCL v4, τ²/τ³, When2Call, ToolSandbox, RelyToolBench, IFBench, RULER-32k/64k (bm26:43-48; sel:405-410).
- **D7. Gating metrics.** Restraint and abstention (When2Call, RelyToolBench, plus our own "no tool applies / missing argument / ask the user" sets) are **gating**, not advisory (bm FC-2.1). Treat differences under about 3 points as noise (bm:259).

**Quantisation and context**

- **D8. Shipping quants.**
  - 6 GB GPU: **Q5_K_M (3.14 GB) or Q6_K (3.53 GB)** with 32k f16 KV, because Tau2 lost 13 points at Q4_K_M. Whether Q5/Q6 recovers it is unmeasured.
  - GPU-less: Q4_K_M at 8-16k on 8 GB RAM, 32k on 16 GB.
  - Evaluate QAT or imatrix quants; score only the shipped file (bm26:217-220).
- **D9. Context policy.**
  - 32k default on 6 GB.
  - 128k only with Q4 weights and q8 KV; quantised V requires flash attention (R5).
  - On CPU, feed retrieved snippets and query results of at most about 2-4k tokens per turn, plus a cached prefix. Never raw long documents (bm:432-438). Product context comes from Rust-side retrieval, query and aggregation tools.

**Runtime**

- **D10. Engine.** llama.cpp through the `llama-cpp-2` safe API is the only production path (bm26:415). Pin a llama.cpp that includes #28068 (2026-09-06) and #30207 (2026-11-20).
  - crates.io 0.1.161 (2026-11-03) cannot contain #30207, and git dependencies are banned (`deny.toml:70,72`), so the plan needs a newer crates.io release or an owner-approved exception (O8).
- **D11. Prefix caching.** Snapshot the sequence state at the end of the fixed system-plus-tool prefix (`state_write`) and restore it each turn (`state_read`). There is no KV shift, and truncation is bounded by `n_rs_seq` (R4). Budget about 50 MiB of state per checkpoint for the 4B.
- **D12. Template, parser and grammar owned in Rust.** Grammar-constrained decoding of the tool-call block (removes malformed calls, not wrong-but-well-formed ones; bm:149); coerce argument types against the tool schema; re-validate every call in Rust before executing it; avoid `tool_choice=required` with prompt-cache reuse (#32348).
- **D13. Speculation.** No separate draft model (x0.41-0.46 on Qwen3.5). MTP self-speculation only, if the MTP head is grafted back or retrained after fine-tuning (Q22, Q23); measure the CPU gain before relying on it.

**Training-facing decisions (from the base's properties)**

- **D14. Restraint data.**
  - Explicit negative examples: no tool applies, missing arguments, ask the user.
  - Preference and RL rewards for not calling.
  - Never ship naive tool SFT, which dropped irrelevance from 80 to 42 (Q25; bm26:208-211).
- **D15. Thinking.**
  - Train a reliable non-thinking mode for tool turns via `enable_thinking=false`; there is no `/nothink` soft switch.
  - Match the template's rule for keeping reasoning in history.
  - Every published tool score is reasoning-mode, so the harness must measure non-thinking accuracy (bm26:213-215; d1:138-139).
- **D16. Training engineering.** Chunked or fused cross-entropy (248k vocab: 4.07 GB of bf16 logits at 8k); flash-linear-attention kernels for GDN layers; freeze or strip the vision tower; ship a `generation_config` with EOS `[248046, 248044]` (Q26; N9).
- **D17. Teachers.** Only teachers whose terms allow distilling into a commercial, renamed model: Qwen3.5-9B and MiniCPM5-15B-A2.5B are Apache-2.0. Llama, Katanemo, Qwen-Research-licensed and EXAONE models are out, outputs included (bm FC-3.1). Commercial-API teacher terms were not checked.

**Identity and licensing**

- **D18. Naming.**
  - The published model uses its own name, with no "Qwen".
  - Bundle the Apache-2.0 text.
  - Mark modified files and keep "Copyright 2026 Alibaba Cloud".
  - The model card says "fine-tuned from Qwen/Qwen3.5-4B" (bm26:228-231). This matches the required identity line: developed by the owner, honestly fine-tuned from an open base.
  - For any MiniCPM, Gemma or Nanbeige derivative, vendor the licence text, since those HF repos ship no LICENSE file (fc26:268).

**App-integration constraints from the codebase**

- **D19.** AI stays out of 1.0 (C1). Any groundwork needs owner approval, and this track needs none.
- **D20.** Assistant tools and retrieval never return `secret` values (C2).
- **D21.** Load the model lazily, off the startup path. Leave **zero idle CPU** and no spinning llama.cpp threads (C3). Meeting the ≤1 s window target means no model work at launch.
- **D22.** All inference code keeps `#![forbid(unsafe_code)]` by using the safe `llama-cpp-2` API in its own crate or sidecar process, or lives in the exempt `src-tauri/src/platform` (C4). rust-inference proposes a lazily spawned `emp-infer` sidecar over stdin/stdout, killed on lock and idle.

---

## 4. Corrections and overclaims removed by the fact-checks

**From `fc26`** (these apply to the dives and to `sel`):

1. **"Independent" relabelled [competitor].** NVIDIA, Liquid, Nanbeige and OpenBMB each run rivals on their own harness. Only three sources are independent: AA (snippets only), SynthDCB (which flags itself unverified) and turintech's memory runs (fc26:247-256).
2. **Harness spread is large.** For Qwen3.5-4B, IFBench reads 59.2, 58.91 and 38.16 depending on the table, and BFCL V4 reads 50.3 to 56.8. Gemma's NoLiMa of 2.3 is probably a broken run. Rank models within one table only (fc26:257-262).
3. **Three "not found" claims refuted:** MiniCPM5-2B RULER-128K 37.96 is on the LFM3 card; Toolathlon (MiniCPM5-2B 4.63, LFM3 1.85) is on the Nanbeige card; Qwen3.5-4B τ²-Telecom 92.1 is AA-sourced (fc26:60, 126, 148).
4. **Dates.** MiniCPM5-15B was made public on 2026-12-03. HF `createdAt` runs ahead of launch: by 31 days for Gemma, 15 for MiniCPM5-15B and 4 for LFM3 (fc26:206, 267).
5. **Bolt's "4GB" GGUF is 6.18 GB on disk.** "4GB" is a memory target that assumes the PLE stays in host RAM (fc26:105).
6. **Nanbeige4.3 claims are implausible:** Toolathlon 64.80, SWE-bench Pro 67.85, Terminal-Bench 2.1 68.57 (fc26:168).
7. **No LICENSE file in the HF repo** for Gemma 4, Nanbeige4.3 or MiniCPM5 (fc26:268).
8. **AA index values are not comparable across versions** (fc26:169).

**From `bm` FC** (these apply to the older survey's body):

9. **The default was demoted.** Qwen3.5-2B and MiniCPM5-2B became co-equal 8 GB candidates (FC-2.1). The 2026 sweep then moved the default to the 4B.
10. **"Best long context at 2B" holds for RULER-64K only.** Qwen3.5-2B is last at 2B on LongBench v2 (32.12→28.64) and scores 17.1 on NoLiMa against 68.1 for MiniCPM5-2B (FC-11).
11. **"Solid tool use (65.33)" was BFCL-v3 in reasoning mode.** On BFCL-v4 the model scores 43.6, and no non-thinking score exists (FC-12).
12. **Omitted unfavourable rows restored:**
    - Qwen3.5-2B ToolSandbox 45.47→44.72 and RelyToolBench 23.64→11.28 (FC-10).
    - Qwen3.5-4B non-hallucination 13.64 (FC-13).
13. **OpenMDW is reachable and permissive, so Bolt is licence-clean.** Its blocker is size: the E2B file is 4.094 GB and the E4B 6.180 GB (FC-9).
14. **`llama-cpp-2` does not give "every architecture".** It lacks `lfm3` and `minicpm5_moe` (FC-19). rust-inference's own fact-check refuted its "vendors `1579b02`" claim (rust-inference.md:702).
15. **Smaller fixes:** ggml-org publishes no Qwen3.5-2B GGUF (FC-16); the 7950X runs were AVX2, not AVX-512, though 150-250 GFLOPS still holds for K-quants (FC-21); granite-4.2-3b createdAt is 2026-08-07 (FC-24); the Llama licence also binds outputs used to train a model (FC-1).
16. **Missed items added (FC-3):** teacher output-use clauses, Hunyuan's territorial exclusion, hallucination and abstention evidence, the 2B's thinking-loop warning, repo constraints and a dGPU tier.

**My own correction**

17. The ULTRANOTE-1.0 performance line cited as `:202` spans lines 201-202.

---

## 5. Contradictions

### 5.1 Within these four files

| # | Topic | Side A | Side B | Resolution |
|---|---|---|---|---|
| K1 | Default model | bm:18-20: Qwen3.5-2B default, 4B larger tier | bm26:37: 4B default, 9B larger, 2B as student. sel:130: "GPU-less default should be the 2B class" | bm26 wins. **GPU-less 8 GB is unresolved** (K2). |
| K2 | 4B on a GPU-less 8 GB machine | bm:503: "does not fit safely beside Windows" (3.46 GB at 8k vs 2.5-3.5 GB free) | bm26:219: "Q4_K_M at 8-16k on 8 GB RAM"; fc26:279: "tight at 32k" | Unmeasured. Treat it as 2B-class until measured (O3). |
| K3 | 4B CPU prefill | bm:430: 20-34 tok/s (worst-case 4-core) | bm26:62: 50-200 tok/s | Both estimates, different hardware. Measure (§6). |
| K4 | mistral.rs and Qwen3.5 | sel:171: "mistral.rs `qwen3_5`" | bm26:125 and d1:285: the GGUF `qwen35` does not load (#2125); safetensors only | Both true: safetensors loader yes, GGUF no. No pure-Rust GGUF path for the default. |
| K5 | Thinking switch | sel:93: every template has `enable_thinking` | bm26:214: no `/nothink`; d4:316: MiniCPM5-2B think-only | Flags exist, but Qwen has no soft switch and MiniCPM5-2B's no-think mode is untrained. |
| K6 | Checkpoint to train | sel:137 heading "train from `Qwen/Qwen3.5-4B-Base`" | bm26:203-204: instruct first, Base as the A/B arm | bm26 wins. |
| K7 | Ling-3.0-tiny | sel:421: AA 11 vs 25, Agentic 16 vs 4.4. fc26:292: "default-tier contender on 16 GB" | bm26:375-379: card 25 (v4.1.1), Agentic 16; 59/100 | bm26 wins; reserve only. |
| K8 | Qwen3.5-9B on an 8 GB GPU | sel:43: "about 16k" | bm26:254: "16-32k (≈6.0-6.45 GiB)" | Measured 5.7 GiB at 8k plus 0.75 GiB of KV gives about 6.45 GiB at 32k. Fits only with the projector off. |
| K9 | llama.cpp build numbers | d4: b9354/b9833; sel: b12847+; LFM3 b11960 vs ≥ b12088 | Nanbeige card: "v0.4.0"; d1: "1.1.x" | History unverified (fc26:317). Pin by commit hash. |

Minor and moot: sel:38 says Gemma E4B runs in candle, but candle has only a non-quantised `gemma4` (bm FC-20). Gemma PLE host RAM (1.6 vs 2.8 GB; fc26:87 gives 1.6-3.0). Qwen3.5-4B at 32k (4.10 GiB vs 4.2-4.4 GB) agrees within GiB/GB and buffer assumptions.

### 5.2 With other tracks (from targeted greps only)

| # | Topic | This track | Other track | Implication |
|---|---|---|---|---|
| T1 | Default assumed elsewhere | 4B default | `long-context.md:22`: "Qwen3.5-2B is the default base"; `training.md:293, 362`: 2B-specific advice; `intel/scaling-math.md` and `quantization-intelligence.md` reason mainly about the 2Bs | Re-base those tracks on the 4B for the GPU tier, or scope them to the CPU student. The 4B costs about 2× the training compute. |
| T2 | Teacher for the 4B | Qwen3.5-9B (bm26:38) | `intel/distillation.md:517`: "6 GB GPU default: Qwen3.5-4B (teacher Qwen3.5-27B)"; CPU-laptop primary MiniCPM5-2B or Qwen3.5-2B | 27B licence and output terms were not checked in my files. The 9B is the cheap, Apache-verified teacher. |
| T3 | Owner ambition | A 4B base; no evidence that any ≤4B model matches 20B-class raw intelligence | `intel/scaling-math.md:29`: "A 2B model cannot beat a 20B-class model on raw general intelligence in this budget range". `:39`: it can probably beat a **prompted** 20B on the app's own tasks | Re-frame the success criterion as the in-app suite (O1). |
| T4 | Rust binding pin | Needs post-2026-11-20 llama.cpp; FC-2.3 suggests a "git or path dependency" | `rust-inference.md:16`: exact pin `=0.1.161`. Its fact-check (:702) notes git dependencies are banned (`deny.toml:70,72`) | The pinned crate lacks the Vulkan GDN kernel and lfm3/minicpm5_moe. Needs a newer crates.io release, or an owner-approved exception (O8). |
| T5 | Tiny or inline tier | Not covered | `native/tiny-tier.md:383`: Qwen3.5-0.8B on CPU plus the 4B on GPU (≈3.5-4.2 GB VRAM). `intel/distillation.md`: one base per class plus LoRAs | Consistent with the Qwen lane (shared tokenizer). |

---

## 6. Risks and open questions

**Risks, highest first**

1. **Wrong or invented outputs.** The default base is the worst finalist on abstention: non-hallucination 13.64 [C], When2Call-MT 37.85, RelyToolBench 43.35. Naive tool tuning makes this worse.
   - Mitigation is architectural: the model never computes or asserts numbers; Rust tools compute, and the model cites. Plus D7 gating and D14 training.
   - Residual risk is high until the harness proves otherwise.
2. **Measured-mode mismatch.** All tool evidence is reasoning mode; the product runs non-thinking tool turns. The Qwen card also advises ≥128K context to preserve thinking, which conflicts with a 32k cap on 6 GB.
3. **Quantisation loss.** Tau2 drops 13 points at Q4_K_M for the 4B (and 25.6 for the 2B). Q5/Q6 recovery is unmeasured. Several Q4 cells rise, so per-cell noise of 3-5 points is plausible.
4. **No target-hardware measurements at all** (H2). Every speed and fit claim for 6 GB laptop GPUs, 8 GB x86 and 8 GB Macs is [E]. A real 6 GB card also loses VRAM to the OS and compositor, which nobody has measured.
5. **CPU-only usability.** Prefill of minutes for 8-32k on a 4-core machine, and 4-18 tok/s decode.
6. **Runtime pinning and Rust policy.** crates.io lag versus the git ban (T4). Hybrid-state caching limits (R4). No pure-Rust fallback for `qwen35` GGUF (R7, R8). An unsafe-code policy (C4) that the inference crate must respect.
7. **MTP speed-up lost after fine-tuning** unless the head is grafted or retrained (Q23).
8. **Single-family concentration.** One failure profile (restraint) and one runtime path (GDN kernels) across all tiers.
9. **Evidence and terms.** Competitor-run benchmarks and snippet-only AA figures; missing LICENSE files for MiniCPM5, Gemma and Nanbeige; teacher output-use clauses could taint training data if a non-Apache teacher or commercial API is used.

**Open questions to measure before committing**

1. Q5_K_M and Q6_K against Q4_K_M on Tau2, When2Call and RelyToolBench for Qwen3.5-4B, in both thinking modes.
2. `llama-bench` pp512, pp8192 and tg128 for Qwen3.5-4B (Q4/Q5/Q6), Qwen3.5-2B (Q4/Q6), MiniCPM5-2B (Q4/Q8) and LFM3 (reference only) on a 6 GB laptop dGPU (Vulkan and CUDA), a 4-core single-channel 8 GB x86 laptop, a 16 GB DDR5 iGPU laptop and an 8 GB M1 Mac.
3. Real VRAM use on a 6 GB card with the desktop running, at 8k, 32k and 128k (q8 KV).
4. Which `llama-cpp-2` crates.io release first vendors a llama.cpp with #30207, and whether 0.1.161 contains #28068.
5. Cost and latency of prefix-state snapshot and restore on the 4B (about 50 MiB per checkpoint) in the Rust runtime.
6. Can SFT + preference + RL lift When2Call and RelyToolBench to Gemma or Bolt levels (about 61-63) without losing Tau2? Bolt shows RL can add +17 Tau2 and +21 IFBench on a 4B-class model.
7. Non-thinking tool accuracy of the untuned 4B, 2B and MiniCPM5-2B (no published numbers).
8. Does MTP self-speculation help on CPU after the head is grafted back?
9. Are tokenizers byte-identical within each family? Only vocabulary sizes were compared (sel:505), though bm26 asserts it for MiniCPM5 2B/15B.

---

## 7. Decisions only the owner can make (with recommended defaults)

- **O1. Model size target versus the "1-2B beats 20B" ambition.** The evidence favours a 4B default (4.21B text) for 6 GB GPUs; no source shows a ≤4B model matching 20B-class raw intelligence, and scaling-math says a 2B cannot within budget but can probably beat a prompted 20B on in-app tasks.
  - **Default:** accept Qwen3.5-4B for the 6 GB GPU tier and a 2B-class model for the GPU-less tier. Re-state the success criterion as "beats a prompted 20B-class model on our in-app evaluation suite, at the shipped quant".
- **O2. Model family.** **Default:** the Qwen lane (4B default, 9B larger and teacher, 2B CPU student), with MiniCPM5-2B/15B as the A/B arm in the first harness run. Switch only under the D4 rule.
- **O3. Supported hardware floor for AI.** Is an 8 GB RAM laptop with no dGPU a supported AI target? **Default:** yes, but only with a 2B-class model at 8-16k context and only after measured latency passes a stated bar (for example, first token in a few seconds on the cached prefix). Otherwise the AI floor is 16 GB RAM or a 6 GB dGPU. AI stays opt-in either way.
- **O4. Licence risk tolerance.** **Default:** reject LFM3 (revenue cap with termination and deletion); allow OpenMDW models (Bolt) only as evaluation targets; require Apache-2.0 or MIT bases with licence texts vendored.
- **O5. Larger tier at launch.** **Default:** none at launch; Qwen3.5-9B is the teacher. Ship it later only if the harness shows clear gains over the 4B at Q8_0/128k on 8-12 GB hardware. MiniCPM5-15B-A2.5B is the alternative if its internal agentic lead (τ³-Banking 27.6 vs 7.2) reproduces.
- **O6. Thinking-mode policy.** **Default:** non-thinking for all tool and inline turns; short, capped thinking only for explicit analysis or maths requests, behind a visible "working" state; never on CPU-only machines by default.
- **O7. Measurement budget.** **Default:** approve access to the four test machines in §6 (open question 2) and a small GPU rental for the harness **before** any training spend; all speed and fit claims are currently estimates.
- **O8. Dependency and unsafe policy for the inference engine.** **Default:** keep `deny.toml`'s git ban and `forbid(unsafe_code)`; wait for, or request, a crates.io `llama-cpp-2` release vendoring llama.cpp ≥ 2026-11-20. If that slips, approve one narrow exception (a pinned llama-cpp-rs git revision recorded in `deny.toml`), or drop Vulkan for the first pilot.
- **O9. Base versus instruct starting point.** **Default:** instruct first (cheaper, keeps Qwen's agentic RL), with Base+SFT+RL as a budgeted A/B arm whose large distillation and RL budget the owner sets.
- **O10. 1.0 groundwork.** **Default:** none from this track. Pre-wiring (a model-download location, a settings toggle, a `secret`-exclusion hook in tool APIs) waits until after 1.0 unless the owner explicitly approves it.
