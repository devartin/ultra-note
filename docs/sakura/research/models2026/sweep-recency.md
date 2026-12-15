# Small open-weight base models from 2026: Hugging Face recency and popularity sweep

Data pulled from the Hugging Face Hub API on 2026-12-15. All dates are the Hugging Face `createdAt` of the repo unless
marked "card". "Downloads" is the Hub API `downloads` field, which is a rolling 30-day count, not an all-time total. Every row links to
`https://huggingface.co/<repo_id>`, which is the source for its date, size (safetensors total), downloads, likes and
licence tag unless another source is named.

## 1. Answer first

Yes, several 2026 releases qualify. Nothing from before 2026 is needed except as a baseline.

**Default tier (6 GB VRAM GPU, or an 8–16 GB laptop with no discrete GPU):**

| Rank | Base to fine-tune (exact repo ids) | Why it is here | Main risk |
|---|---|---|---|
| 1 | `Qwen/Qwen3.5-4B-Base` → instruct reference `Qwen/Qwen3.5-4B` | Apache-2.0. The most downloaded 2026 small model. Hybrid Gated DeltaNet with only 8 of 32 layers keeping a KV cache, so the cache is about 32 KiB per token (32k context ≈ 1 GiB). Native 262,144 context. The best Tau2 and long-context scores in its class: Tau2 75.06, RULER-64K 95.15 and LongBench v2 59.93 in NVIDIA's harness. | Weak at knowing when not to call a tool (When2Call multi-turn 37.85, RelyToolBench 43.35) and at InverseIFEval (30.98). Tau2 drops from 75.06 to 61.74 at Q4_K_M, so it is sensitive to quantisation. There is no official Qwen GGUF repo, so the file size is an estimate. |
| 2 | `google/gemma-4-E4B` → instruct `google/gemma-4-E4B-it` (or NVIDIA's RL'd derivative `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16`) | Apache-2.0. Better restraint: When2Call 62.90 for E4B-it and 63.36 for Bolt; RelyToolBench 61.60 for E4B-it and 63.16 for Bolt. The KV cache is tiny: 18 KV-shared layers and SWA-512, about 16 KiB per token (estimate). NVIDIA's Bolt shows that GRPO multi-environment RL on this base lifts IFBench from 42.84 to 63.79 and Tau2 from 38.50 to 55.10, which is close to the recipe planned here. | 8B total parameters with Per-Layer Embeddings. The official files are larger than the "4B effective" name suggests: q4_0 QAT is 5.15 GB and Bolt Q4_K_M is 6.18 GB. A 6 GB GPU is only comfortable if the embedding tables stay in system RAM (unverified for llama.cpp). Context is 128K, or 64K for Bolt. |
| 3 | `openbmb/MiniCPM5-2B-Base` (also `-Midtrain` and `-SFT` stages) → instruct `openbmb/MiniCPM5-2B` | Apache-2.0. Plain Llama architecture, which is the easiest to run in pure Rust (candle or mistral.rs) and in llama.cpp. The official Q4_K_M is 1.56 GB. Vendor-reported BFCL v4 66.6, τ²-Telecom 97.1 and AA-LCR 59.0. Intermediate checkpoints are published, so the fine-tune can start from Midtrain or SFT. | Full attention in all 42 layers gives about 42 KiB per token (32k ≈ 1.3 GiB). The numbers are vendor-reported only. |
| 4 | `LiquidAI/LFM3-1.7B-Base` → instruct `LiquidAI/LFM3-1.7B` | Best CPU-laptop option on size: Q4_K_M is 1.10 GB and the cache is about 12 KiB per token. Vendor-reported BFCL V4 71.39, τ³ average 68.01, IFEval 96.66, IFBench 73.03. 262K context. | Not an OSI licence: commercial use is unlicensed above US$10M annual revenue (quoted below). The card says it is not recommended for complex multi-step reasoning. RULER-128K is 65.56. |
| 5 | `Qwen/Qwen3.5-2B-Base` → `Qwen/Qwen3.5-2B` | Same architecture and licence as rank 1, about 12 KiB per token, about 1.4 GB at Q4 (estimate). A low-RAM laptop fallback. | Much weaker out of the box: BFCL-V4 43.6 and TAU2 48.8 in thinking mode, per the Qwen card. |

**Optional larger tier (8–12+ GB VRAM, or 16–32 GB RAM / Apple Silicon):** `Qwen/Qwen3.5-9B(-Base)` (same small KV
design; BFCL-V4 66.1, TAU2 79.1, AA-LCR 63.0 per the Qwen card), `google/gemma-4-12B(-it)`, `openbmb/MiniCPM5-15B-A2.5B(-Base)`
(MoE with 2.5B active; Q4_K_M is 9.12 GB; 524K context), and `LiquidAI/LFM2.5-8B-A1B` (MoE; Q4_K_M is 5.16 GB, fast on CPU; LFM licence).

**Trending but immature for production:** `Nanbeige/Nanbeige4.3-3B` (trending #1, created 2026-12-08, Apache-2.0)
and `XHToken/Spark-X2.6-4B` (1M context, Apache-2.0) have strong vendor agentic claims, but both use custom
architectures and their benchmarks are vendor-only. Nanbeige is a looped transformer: 2 loops means about twice the
compute per token, and possibly twice the KV cache.

## 2. Method

1. Listing API: `GET https://huggingface.co/api/models?pipeline_tag={text-generation|image-text-to-text|any-to-any}&sort={downloads|likes|trendingScore}&direction=-1&limit=1000&expand[]=createdAt,safetensors,tags,config,gated,downloads,likes,trendingScore,pipeline_tag`,
   paginated through the `Link` header. 42 listing requests returned **17,282 unique models created between 2026-01-01 and 2026-12-15**.
2. Filtered to originals: dropped repos whose `base_model:{finetune|quantized|merge|adapter}:X` tag points to another organisation, and dropped
   quant/GGUF/MLX re-uploads, personal fine-tunes and merges. Kept total ≤ ~13B, or MoE whose 4-bit weights are around 9 GB or less. This left **411 candidate rows**.
   Then: `author=<org>&search=<family>` look-ups per major lab. Plain `author=X&sort=createdAt` listings proved incomplete: they missed
   Qwen3.5 small and Qwen4, so search queries were used to confirm.
3. For about 50 shortlisted repos, fetched `config.json` (layers, KV heads, head dim, attention layout, context), the model card
   (benchmark tables, licence lines) and the official GGUF file sizes through `api/models/<repo>/tree/main`, with no downloads.
4. KV-cache figures below are **my estimates** from config.json: `2 (K,V) × layers-with-own-cache × kv_heads × head_dim × 2 bytes` (fp16).
   SWA, linear-attention and conv state is constant-size and small. These are not measurements.

Labs checked that had **no qualifying small 2026 original**: meta-llama (nothing in 2026); microsoft Phi (only
Phi-4-reasoning-vision-15B, Jan 2026); mistralai (Ministral-3 3B/8B created 2025-10-31, so baseline only; Shieldstral-1.0-3B is a
safety classifier); HuggingFaceTB (no SmolLM4); Qwen after Feb 2026 (Qwen3.6 / 3.8 / Qwen4-35B-A3B, created 2026-12-03, are all
27B or larger); zai-org (GLM-4.7-Flash is 31B); LG EXAONE 4.5 (33B only).

## 3. The 37 most relevant 2026 originals

Columns: instruct/chat repo | base repo | createdAt | total params B (safetensors) | active/effective | attention layout (config.json) | max context | downloads (30 d) | likes | licence tag

### Default-tier sizes (fit 6 GB VRAM or a CPU laptop at 4-bit)

| # | Instruct repo | Base repo | createdAt | Total B | Active/eff. | Layout | Ctx | DL 30d | Likes | Licence |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Qwen/Qwen3.5-4B | Qwen/Qwen3.5-4B-Base (2026-02-27, 199,883 dl) | 2026-02-27 | 4.66 (incl. vision) | dense | 24 Gated DeltaNet + 8 gated full-attn, kv4, hd256 | 262,144 (card: extensible to 1,010,000) | 3,466,237 | 1,348 | apache-2.0 |
| 2 | Qwen/Qwen3.5-2B | Qwen/Qwen3.5-2B-Base (288,283 dl) | 2026-02-28 | 2.27 | dense | 18 DeltaNet + 6 full, kv2, hd256 | 262,144 | 2,955,097 | 524 | apache-2.0 |
| 3 | Qwen/Qwen3.5-0.8B | Qwen/Qwen3.5-0.8B-Base | 2026-02-28 | 0.87 | dense | 18 DeltaNet + 6 full, kv2 | 262,144 | 1,774,335 | 889 | apache-2.0 |
| 4 | google/gemma-4-E4B-it | google/gemma-4-E4B (281,380 dl) | 2026-03-02 | 8.00 | 4.5B effective | 35 SWA-512 + 7 global (global hd512), kv2, 18 KV-shared layers, PLE | 131,072 | 3,497,324 | 2,092 | apache-2.0 |
| 5 | google/gemma-4-E2B-it | google/gemma-4-E2B (75,267 dl) | 2026-03-02 | 5.12 | 2.3B effective | 28 SWA-512 + 7 global, kv1, 20 KV-shared | 131,072 | 2,592,877 | 1,204 | apache-2.0 |
| 6 | nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16 (Q4_K_M: nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB, 245,407 dl, 785 likes) | post-trained from google/gemma-4-E4B-it | 2026-10-05 (card: "Hugging Face 10/23/2026") | 8.00 | 4B effective | Gemma-4-E4B | 65,536 | 24,307 | 98 | openmdw-1.1 (+ Apache-2.0 for Gemma) |
| 7 | nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16 | from google/gemma-4-E2B-it | 2026-11-18 | 5.12 | ~2B effective | Gemma-4-E2B | — | 3,838 | 17 | openmdw-1.1 |
| 8 | nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16 | compressed from nvidia/NVIDIA-Nemotron-Nano-9B-v2 (Nemotron Elastic) | 2026-03-07 (card: 3/16/2026) | 3.97 | dense | Mamba2 hybrid, 42 layers, 4 attention, kv8 hd128 | 262,144 | 263,778 | 140 | NVIDIA Nemotron Open Model License |
| 9 | openbmb/MiniCPM5-2B | openbmb/MiniCPM5-2B-Base (2026-08-27; also -Midtrain, -SFT) | 2026-09-06 | 2.52 | dense | Llama, 42L, kv2, hd128, full attention | 131,072 | 1,130,960 | 1,410 | apache-2.0 |
| 10 | openbmb/MiniCPM5-1B | openbmb/MiniCPM5-1B-Base (2026-05-21; also -SFT) | 2026-05-21 | 1.08 | dense | Llama | 131,072 | 253,163 | 999 | apache-2.0 |
| 11 | LiquidAI/LFM3-1.7B | LiquidAI/LFM3-1.7B-Base (2026-10-26) | 2026-10-23 | 1.73 | dense | 13 conv + 6 full + 5 SWA-256, kv4, hd128 | 262,144 | 155,967 | 1,456 | lfm1.0 (LFM Open License v1.0) |
| 12 | LiquidAI/LFM2.5-2.6B | LiquidAI/LFM2.5-2.6B-Base | 2026-07-28 | 2.70 | dense | 22 conv + 8 attn | 131,072 | 14,058 | 829 | lfm1.0 |
| 13 | LiquidAI/LFM2.5-1.2B-Instruct | LiquidAI/LFM2.5-1.2B-Base | 2026-01-06 | 1.17 | dense | conv + attn | — | 52,989 | 671 | lfm1.0 |
| 14 | ibm-granite/granite-4.2-3b | ibm-granite/granite-4.1-3b-base | 2026-08-07 | 3.66 | dense | 40L, kv8, hd64, full attention | config 131,072 (card claims "512K Context Window", unverified) | 37,368 | 145 | apache-2.0 |
| 15 | ibm-granite/granite-4.1-3b | ibm-granite/granite-4.1-3b-base (2026-04-06) | 2026-04-06 | 3.40 | dense | same family | — | 88,456 | 118 | apache-2.0 |
| 16 | Nanbeige/Nanbeige4.3-3B (trending #1) | Nanbeige/Nanbeige4.2-3B-Base (2026-07-21) | 2026-12-08 | 4.17 (3B non-embedding) | dense, looped ×2 | 22L × 2 loops, kv8, hd128 | 524,288 | 12,974 | 1,515 | apache-2.0 |
| 17 | Nanbeige/Nanbeige4.2-3B | Nanbeige/Nanbeige4.2-3B-Base | 2026-07-21 | 4.17 | dense, looped | as above | 524,288 | 11,162 | 861 | apache-2.0 |
| 18 | XHToken/Spark-X2.6-4B | XHToken/Spark-X2.6-4B-Base (2026-10-19) | 2026-10-19 | 4.11 | dense | 27 SWA-512 + 9 full, kv4, hd256 (`spark2_5`) | 1,048,576 | 23,224 | 1,046 | apache-2.0 |
| 19 | XHToken/Spark-X2.5-4B | XHToken/Spark-X2.5-4B-Base | 2026-08-24 | 4.11 | dense | same | 1,048,576 | 5,891 | 1,352 | apache-2.0 |
| 20 | microsoft/Aion-1.0-Instruct-2.3B | — | 2026-11-18 | 2.29 | dense | SWA + full | 32,768 | 14,135 | 175 | mit |
| 21 | ai21labs/AI21-Jamba2-3B | — | 2026-01-06 | 3.03 | dense | Mamba + attention (Jamba) | 262,144 | 3,822 | 53 | apache-2.0 |
| 22 | KRAFTON/Raon-1-nano | — | 2026-10-29 | 3.53 | dense | — | 262,144 | 6,213 | 181 | apache-2.0 |
| 23 | CohereLabs/North-Micro-Vision-Instruct | — | 2026-08-10 | 2.48 | dense | — | 500,000 | 18,930 | 157 | apache-2.0 |
| 24 | IFM/K2-Horizon-3.7B | — | 2026-09-01 | 5.06 | — | — | 524,288 | 14,317 | 128 | apache-2.0 |
| 25 | nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16 | — | 2026-10-16 | 3.98 | looped latent-recurrent | SWA + full | 262,144 | 12,107 | 298 | openmdw-1.1 (research; llama.cpp support only in an unmerged PR) |

### Optional larger tier (8–12+ GB VRAM / 16–32 GB RAM)

| # | Instruct repo | Base repo | createdAt | Total B | Active | Layout | Ctx | DL 30d | Likes | Licence |
|---|---|---|---|---|---|---|---|---|---|---|
| 26 | Qwen/Qwen3.5-9B | Qwen/Qwen3.5-9B-Base (2026-02-26) | 2026-02-27 | 9.65 | dense | 24 DeltaNet + 8 full, kv4, hd256 | 262,144 | 4,442,813 | 2,498 | apache-2.0 |
| 27 | google/gemma-4-12B-it | google/gemma-4-12B (50,006 dl) | 2026-05-23 | 11.96 | dense | 40 SWA-1024 + 8 global (1 global KV head, hd512) | 262,144 | 1,388,989 | 1,795 | apache-2.0 |
| 28 | openbmb/MiniCPM5-15B-A2.5B | openbmb/MiniCPM5-15B-A2.5B-Base | 2026-11-18 | 15.00 | 2.5 | MoE 160 experts, top-16, 28L, kv2 | 524,288 | 55,167 | 1,368 | apache-2.0 |
| 29 | LiquidAI/LFM2.5-8B-A1B | LiquidAI/LFM2.5-8B-A1B-Base | 2026-05-28 | 8.47 | ~1–1.5 (unverified) | MoE 32 experts top-4; 18 conv + 6 attn | 128,000 | 25,295 | 811 | lfm1.0 |
| 30 | ibm-granite/granite-4.2-8b | ibm-granite/granite-4.1-8b-base | 2026-08-07 | 8.79 | dense | — | — | 66,796 | 139 | apache-2.0 |
| 31 | inclusionAI/Ling-3.0-tiny | — | 2026-08-10 | 7.89 | MoE 128e top-8 | bailing_hybrid | 131,072 | 11,780 | 590 | mit |
| 32 | OVHaiLLM/Olala-v1.0-mini-7A1B | OVHaiLLM/Olala-v1.0-mini-7A1B-SFT | 2026-10-30 | 6.77 | ~1 (MoE 256e top-6) | — | 100,000 | 69,654 | 164 | apache-2.0 |
| 33 | IFM/K2-Horizon-7B | — | 2026-09-01 | 9.00 | dense | — | 524,288 | 19,258 | 317 | apache-2.0 |
| 34 | Zyphra/ZAYA1-8B | Zyphra/ZAYA1-reasoning-base | 2026-05-04 | 8.84 | MoE 16e top-1 | — | 131,072 | 4,826 | 600 | apache-2.0 |
| 35 | allenai/Olmo-Hybrid-Instruct-DPO-7B | allenai/Olmo-Hybrid-7B (2026-01-28) | 2026-02-20 | 7.43 | dense | 24 linear + 8 full | 32,768 | 3,219 | 21 | apache-2.0 (fully open data) |
| 36 | ai-sage/GigaChat3.1-10B-A1.8B-bf16 | ai-sage/GigaChat3-10B-A1.8B-base | 2026-03-21 | 11.48 | 1.8 | DeepSeek-V3-style MLA MoE, 64e top-4 | 262,144 | 3,448 | 14 | mit |
| 37 | openbmb/MiniCPM-SALA | — | 2026-02-11 | 9.48 | dense | sparse + linear attention | 524,288 | 4,184 | 519 | apache-2.0 |

## 4. Memory fit (default tier)

Weights are official GGUF file sizes read through the HF tree API on 2026-12-15, with nothing downloaded. "Est." means my estimate at about
0.6 bytes per parameter. The KV figure is fp16 per token at 32k context. Add about 0.3–0.5 GB of compute buffers.

| Model | Q4 weights | KV per token | KV @32k | Total @32k | 6 GB GPU? | 8 GB laptop (CPU/shared) |
|---|---|---|---|---|---|---|
| Qwen3.5-4B | est. 2.6–2.9 GB (no official GGUF repo found; vision tower can be dropped) | 32 KiB | 1.0 GiB | ~4.2 GB | yes; 64k ≈ 5.2 GB; 128k needs q8 KV | tight but OK at 8k–16k |
| Qwen3.5-2B | est. 1.3–1.5 GB | 12 KiB | 0.38 GiB | ~2.1 GB | yes, even at 128k | yes |
| gemma-4-E4B-it | 5.15 GB (`gemma-4-E4B_q4_0-it.gguf`, QAT) + 0.99 GB mmproj (optional) | ~16 KiB (est., 4 own-cache global layers) | 0.5 GiB | 5.6+ GB | only if PLE / embedding tables stay in system RAM (unverified) | needs 16 GB |
| Bolt-E4B (Q4_K_M) | 6.18 GB (`Nemotron-3.5-Bolt-E4B-Q4_K_M.gguf`) | as above | 0.5 GiB | 6.7 GB | same caveat; the "4GB" name presumably refers to resident memory with PLE offloaded (unverified) | 16 GB |
| gemma-4-E2B-it | 3.35 GB (q4_0 QAT) | ~6 KiB (est.) | 0.19 GiB | ~3.8 GB | yes | yes |
| Nemotron-3-Nano-4B | 2.84 GB (Q4_K_M) | 16 KiB | 0.5 GiB | ~3.6 GB | yes | yes |
| MiniCPM5-2B | 1.56 GB (Q4_K_M); 2.68 GB Q8_0 | 42 KiB | 1.31 GiB | ~3.2 GB | yes, even Q8 | yes |
| LFM3-1.7B | 1.10 GB (Q4_K_M); 1.05 GB QAD-Q4_0 | 12 KiB | 0.38 GiB | ~1.7 GB | yes | yes (best) |
| granite-4.2-3b | 2.24 GB (Q4_K_M) | 80 KiB | 2.5 GiB | ~5.0 GB | tight; q8 KV → ~3.8 GB | 8k only |
| Spark-X2.6-4B | 3.54 GB (Q4_K_M) | 36 KiB | 1.1 GiB | ~5.0 GB | tight | 8k only |
| Nanbeige4.3-3B | 2.79 GB (Q4_K_M) | 88 KiB per loop; 176 KiB if each loop keeps its own cache (unverified) | 2.75–5.5 GiB | 5.8–8.6 GB | 8k–16k only | 8k only |
| LFM2.5-8B-A1B | 5.16 GB (Q4_K_M) | ~12 KiB (est.; head_dim assumed 64) | 0.38 GiB | ~5.8 GB | borderline | needs 16 GB; fast on CPU (few active params) |
| Qwen3.5-9B | est. 5.4–5.9 GB | 32 KiB | 1.0 GiB | ~7 GB | no → 8 GB tier | 16 GB |
| MiniCPM5-15B-A2.5B | 9.12 GB (Q4_K_M) | 28 KiB | 0.88 GiB | ~10.3 GB | no → 12 GB tier | 16–32 GB |

GGUF sources: https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf ,
https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf , https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB ,
https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-GGUF , https://huggingface.co/openbmb/MiniCPM5-2B-GGUF ,
https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B-GGUF , https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF ,
https://huggingface.co/LiquidAI/LFM2.5-8B-A1B-GGUF , https://huggingface.co/ibm-granite/granite-4.2-3b-GGUF ,
https://huggingface.co/XHToken/Spark-X2.6-4B-GGUF , https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF .
`Qwen/Qwen3.5-{2B,4B,9B}-GGUF` returned "not found / not authorised", so Qwen sizes are estimates.

Runtime notes from the cards: Spark needs llama.cpp `b10828` or later for `spark2_5`. MiniCPM5-15B-A2.5B needs llama.cpp b12847 or later. Bolt's card says
"Deployment | llama.cpp (recipe pending)" but shows a `llama.cpp:server-cuda13-b11459` container. Dory has only an unmerged llama.cpp PR.
Qwen3.5 (DeltaNet), Gemma 4 (PLE / KV sharing), LFM (conv) and Nemotron-H (Mamba2) all need non-trivial kernels in a pure-Rust
runtime. MiniCPM5 (Llama) and Granite 4.2 (plain dense) are the easiest to port.

## 5. Benchmarks (all vendor-reported; source given for each table)

### 5.1 NVIDIA's head-to-head of 4B-class models, one harness (NeMo Gym), reasoning mode
Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB (README table; same table on the -BF16 card). The card notes:
"Accuracy numbers are measured by NVIDIA under a consistent harness ([NeMo Gym]); they may differ from vendors' self-reported numbers."
"Evaluations are conducted in reasoning mode except for RoleBench, EQ-Bench v3, and RULER."

| Benchmark | Bolt-E4B BF16 | Gemma4-E4B-it BF16 | Qwen3.5-4B BF16 | Nemotron-3-Nano-4B BF16 | Bolt Q4_K_M | Gemma4-E4B Q4_K_M | Qwen3.5-4B Q4_K_M | Nano-4B Q4_K_M |
|---|---|---|---|---|---|---|---|---|
| BFCL-v3 | 68.51 | 66.39 | **70.95** | 61.10 | 67.31 | 65.03 | **70.56** | 59.07 |
| When2Call Multi-Turn | **63.36** | 62.90 | 37.85 | 27.70 | 60.50 | **61.12** | 42.88 | 35.96 |
| ToolSandbox | 68.77 | 65.43 | **69.54** | 57.88 | 74.13 | 68.31 | **74.51** | 59.78 |
| Tau2-Bench | 55.10 | 38.50 | **75.06** | 29.20 | 52.32 | 38.72 | **61.74** | 14.89 |
| RelyToolBench | **63.16** | 61.60 | 43.35 | 41.20 | **69.29** | 67.15 | 38.34 | 38.97 |
| MultiChallenge | **53.10** | 42.08 | 51.76 | 35.30 | **55.60** | 39.36 | 52.23 | 34.53 |
| IFBench | **63.79** | 42.84 | 58.91 | 60.10 | 64.00 | 42.67 | **66.67** | 58.58 |
| InverseIFEval | **46.84** | 42.00 | 30.98 | 35.25 | **45.26** | 39.75 | 22.04 | 36.02 |
| IHEval | **84.79** | 67.04 | 60.57 | 51.31 | **82.40** | 66.61 | 62.87 | 53.75 |
| AgentIF | **25.81** | 21.89 | 20.44 | 20.08 | **22.95** | 20.05 | 22.24 | 21.25 |
| StructEval-T | **80.40** | 79.27 | 76.01 | 63.50 | **79.99** | 77.28 | 76.38 | 16.54 |
| RULER (64K) | 86.99 | 86.55 | **95.15** | 91.51 | 85.76 | 86.14 | **95.37** | 91.31 |
| LongMemEval | **72.10** | 70.95 | 66.85 | 25.20 | 69.92 | 67.95 | **76.60** | 27.15 |
| LongBench v2 (48K) | 50.50 | 49.34 | **59.93** | 31.40 | 48.67 | 45.70 | **58.28** | 37.42 |
| SysBench | **67.88** | 65.85 | 67.34 | 60.88 | 67.22 | 65.62 | **67.90** | 60.45 |
| GaRAGe | **42.61** | 34.73 | 24.66 | 25.18 | **40.73** | 30.91 | 31.78 | 24.80 |

What this means for choosing a base: Qwen3.5-4B leads on multi-step task completion (Tau2) and long context. The Gemma-4-E4B line
leads on restraint and tool-hallucination resistance (When2Call, RelyToolBench) and on instruction hierarchy (IHEval). Bolt is
Gemma-4-E4B-it after NVIDIA's SFT plus multi-environment RL. It is evidence that RL on the planned axes moves a 4B-effective
model a lot, especially IFBench, which rose by 20.95 points.

### 5.2 Qwen3.5 small models (Qwen's own card; thinking mode)
Sources: https://huggingface.co/Qwen/Qwen3.5-4B , https://huggingface.co/Qwen/Qwen3.5-2B
- Qwen3.5-4B: IFEval 89.8, IFBench 59.2, MultiChallenge 49.0, AA-LCR 57.0, LongBench v2 50.0, BFCL-V4 50.3, TAU2-Bench 79.9, VITA 22.0, DeepPlanning 17.6.
- Qwen3.5-9B: IFEval 91.5, IFBench 64.5, AA-LCR 63.0, LongBench v2 55.2, BFCL-V4 66.1, TAU2-Bench 79.1.
- Qwen3.5-2B: thinking IFEval 78.6, IFBench 41.3, AA-LCR 25.6, LongBench v2 38.7, BFCL-V4 43.6, TAU2 48.8; non-thinking IFEval 61.2.
- Qwen3.5-0.8B: BFCL-V4 25.3, TAU2 11.6.

### 5.3 Gemma 4 (Google's card)
Source: https://huggingface.co/google/gemma-4-E4B-it . Tau2 (average over 3): 31B 76.9, 26B-A4B 68.2, 12B 69.0, E4B 42.2, E2B 24.5.
MRCR v2 8-needle 128k: 12B 43.4, E4B 25.4, E2B 19.1. LiveCodeBench v6: E4B 52.0, E2B 44.0. The card advertises "native function-calling support" and configurable thinking.

### 5.4 MiniCPM5-2B vendor table
Source: https://huggingface.co/openbmb/MiniCPM5-2B . Columns: MiniCPM5-2B, LFM2.5-2.6B, Qwen3.5-2B, Gemma-4-E2B-it, Qwen3.5-4B, granite-4.2-3B, Nemotron-3-Nano-4B, Gemma-4-E4B-it, LFM2.5-8B-A1B. Some cells are marked † as Artificial Analysis numbers.
- BFCL v4: 66.6 / 61.1 / 43.6 / 36.6 / 56.8 / 52.2 / 43.7 / 47.0 / 49.2
- τ²-Bench Telecom: 97.1 / 90.4 / 69.0 / 20.8 / 92.1 / 40.9 / 28.1 / 20.8 / 16.1
- τ³ Banking: 20.8 / 7.2 / 2.1 / 3.9 / 6.8 / 5.6 / 1.2 / 4.1 / 3.4
- AA-LCR: 59.0 / 5.3 / 28.7 / 17.0 / 61.0 / 24.3 / 17.3 / 33.0 / 0.0
- LongBench v2: 43.7 / 30.3 / 24.9 / 33.2 / 47.3 / 36.0 / 32.0 / 42.7 / 30.4
- IFBench: 66.3 / 59.0 / 46.0 / 25.7 / 59.0 / 73.0 / 58.3 / 28.3 / 51.0
- IFEval: 86.7 / 93.4 / 77.5 / 31.4 / 90.2 / 93.7 / 88.0 / 44.4 / 90.8. The Gemma IFEval cells (31.4, 44.4) disagree with LiquidAI's table, which has Gemma4-E4B at 90.02, so treat them as suspect.

### 5.5 LFM3-1.7B vendor table
Source: https://huggingface.co/LiquidAI/LFM3-1.7B . Columns: LFM3-1.7B | LFM2.5-2.6B | MiniCPM5-2B | Gemma4-E4B | Qwen3.5-4B | Qwen3.5-9B.
- BFCL V4: 71.39 / 55.89 / 62.65 / 48.25 / 55.12 / 62.83
- τ³-bench avg: 68.01 / 56.77 / 69.44 / 33.53 / 65.98 / 67.11
- IFEval: 96.66 / 95.39 / 87.83 / 90.02 / 92.52 / 92.08
- IFBench: 73.03 / 60.48 / 62.08 / 44.56 / 38.16 / 48.84
- AA-LCR: 52.83 / 6.00 / 49.34 / 39.33 / 52.67 / 62.00
- RULER 128K: 65.56 / 1.15 / 37.96 / 18.82 / 84.63 / 87.11
- The card says the model is "not recommended for agentic coding or complex multi-step reasoning due to its small size".
- The Qwen3.5-4B IFBench figure here (38.16) disagrees with Qwen's 59.2 and NVIDIA's 58.91. Vendor tables are not comparable.

### 5.6 Granite 4.2 (IBM card)
Source: https://huggingface.co/ibm-granite/granite-4.2-3b . 3B / 8B / 30B: τ³-bench 50.99 / 66.34 / 68.05; τ³ (avg) 45.78 / 58.06 / 62.00;
BFCL (v4) 52.41 / 52.39 / 61.39; IFBench (prompt) 74.33 / 79.33 / 77.17; RULER 64K 67.52 / 80.99 / 89.96; RULER 128K 55.30 / 71.41 / 81.38;
Arena-Hard-V2 34.96 / 65.19 / 67.93. Training includes GRPO with "multi-step tool use" agentic RL phases. The card says
"Use `temperature=1.0` and `top_p=0.95` across all tasks".

### 5.7 Nemotron-3-Nano-4B (NVIDIA card)
Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16 . BFCL v3 61.1, IFEval-Prompt 82.8 (87.9 in the reasoning table),
RULER (128k) 91.1, Tau2 Airline / Retail / Telecom 28.0 / 34.8 / 24.9 (reasoning 33.3 / 39.8 / 33).

### 5.8 Nanbeige4.3-3B (vendor card, very new)
Source: https://huggingface.co/Nanbeige/Nanbeige4.3-3B . The card claims it "Outperforms every ≤4B baseline across all 41 benchmarks".
Examples: BankerToolBench 41.10 vs Spark-X2.6-4B 29.84, MiniCPM5-2B 15.64 and LFM3-1.7B 4.72; SpreadsheetBench v2 19.70 vs 10.59, 1.87 and 0.00;
AA-LCR 79.12 vs 52.83 (LFM3), 59.44 (MiniCPM5-2B) and 67.30 (Spark). Training uses on-policy distillation from Nanbeige4.3-33B
and "upsample[s] failure-recovery cases (tool errors and repetition loops)". These numbers are unverified by any third party. Spark-X2.6
benchmarks are images on its card and were not extracted.

## 6. Licences (verbatim where fetched)

- **Qwen3.5 (all sizes), Apache-2.0.** The repo `LICENSE` file begins: "Apache License / Version 2.0, January 2004 / http://www.apache.org/licenses/"
  (https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE). No naming restriction beyond Apache §4 notices, so a renamed fine-tune is fine.
- **Gemma 4, Apache-2.0.** The card front matter says `license: apache-2.0`, the card text says "License: Apache 2.0", and `license_link` is
  https://ai.google.dev/gemma/docs/gemma_4_license . That page was **refused by this container's proxy, so it is unverified** whether it adds terms.
  The repo has no LICENSE file.
- **OpenMDW-1.1** (NVIDIA Bolt-E4B, Bolt-E2B, Dory), from https://github.com/OpenMDW/OpenMDW/blob/main/1.1/LICENSE.OpenMDW-1.1 :
  "Subject to your compliance with this agreement, permission is hereby granted, free of charge, to deal in the Model Materials
  without restriction, including under all copyright, patent, database, and trade secret rights included or embodied therein." and
  "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2)
  all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution." and
  "This agreement does not impose any restrictions or obligations with respect to any use, modification, or sharing of any outputs
  generated by using the Model Materials." The Bolt card adds: "This model has been post-trained on the Google Gemma 4 model, and use of
  the Google Gemma 4 model is governed by [Apache License, Version 2.0]".
- **LFM Open License v1.0** (all LiquidAI rows), from https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE :
  "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more." and §5 "(a) The rights granted under
  this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold. (b) Any Commercial Use of the
  Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement." This is a growth risk for a
  commercial product.
- **NVIDIA Nemotron Open Model License** (Nemotron-3-Nano-4B): https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-nemotron-open-model-license/ .
  Not fetched (non-HF host), so **its clauses are unverified here**.
- **MiniCPM5, Apache-2.0.** The card says "released under the Apache-2.0 License". There is no LICENSE file in `openbmb/MiniCPM5-2B` ("Entry not found").
- **Granite 4.2, Apache-2.0.** Card: "Apache 2.0 Licensed: Fully open for commercial and research use."
- **Spark-X2.6, Apache-2.0.** Card: "The Spark-X2.6 model series is licensed under the [Apache 2.0 License]".
- **Nanbeige, K2-Horizon, Raon, North-Micro, Olala, ZAYA1, Olmo-Hybrid, Jamba2: `license: apache-2.0`** (front matter only; LICENSE files not read).
  **Ling-3.0-tiny, Aion-1.0, GigaChat3.1: `mit`** (front matter only).

## 7. Excluded or downgraded

- Derivatives (not originals) that sit on a 2026 base: h2oai/h2o-lightning-4b, allenai/DR-Tulu2-4B, janhq/Jan-v3.5-4B, InternScience/Agents-A1-4B,
  microsoft/FrogNano-4B-2609 (Qwen3.5 architecture), XiaomiMiMo/MiMo-V2.6-Distill-Qwen-9B, tencent/ContextPilot-E4B, openbmb/AgentCPM-Explore
  (from Qwen3-4B-Thinking-2507). ornith-ai/Ornith-1.5-9B (MIT, 564,675 dl) says it "was developed on top of Qwen3.5 and Gemma4 with additional
  continued pretraining", so it is a derivative. sensenova/SenseNova-Loop-9B uses the qwen3_5 architecture (likely a derivative; unverified).
- Non-commercial licences: CohereLabs tiny-aya (cc-by-nc), facebook/MobileLLM-R2-2.5B (FAIR non-commercial), black-forest-labs/flung-8b (cc-by-nc).
- Too large for either tier: Qwen4-35B-A3B (2026-12-03), Qwen3.6-35B-A3B / 27B, Qwen3.8-27B, GLM-4.7-Flash 31B, Laguna-XS.2 33B,
  Inkling-2-Mini 26B, EXAONE 4.5 33B, Gemma-4-26B-A4B / 31B.
- Special-purpose: JetBrains/Mellum2.1-12B-A2.5B-Instruct (code), kakaocorp/kanana-2-3b-instruct (kanana licence, not reviewed),
  ibm-granite/granite-swash-3b-a600m (8,192 context), mistralai/Shieldstral-1.0-3B (safety).

## 8. Pre-2026 baselines only

mistralai/Ministral-3-3B-Instruct-2512 (createdAt 2025-10-31, 3.85B, apache-2.0), Ministral-3-8B, ibm-granite/granite-4.0-h-1b / -350m
(2025-10-07), google/functiongemma-270m-it (2025-10-08), Youtu-LLM-2B (2025-12-31), arcee Trinity-Nano-Preview, Olmo-3-7B,
Jamba-Reasoning-3B, Falcon-H1R-7B.

## 9. Unverified or open items

- No third-party leaderboard (BFCL or Tau2 official boards) was checked in this sweep. All scores are from vendor cards. NVIDIA's table (§5.1)
  is the only one that runs a single harness across Qwen3.5-4B, Gemma-4-E4B and Nemotron-3-Nano-4B.
- Gemma-4-E4B / Bolt GPU residency: does llama.cpp keep PLE tables in host RAM? This decides whether E4B fits a 6 GB card. Measure it.
- Qwen3.5 small has no official GGUF repo, so sizes are estimates. Tau2 quantisation sensitivity (75.06 → 61.74 at Q4_K_M per NVIDIA) should be re-measured
  with Q5_K_M / Q6_K or a QAT fine-tune.
- Nanbeige looped KV behaviour, Spark benchmark numbers, LFM2.5-8B-A1B active-parameter count, and the granite-4.2 card's 512K claim against its
  config (131,072) are all unverified.
- Gemma 4 licence page and the NVIDIA Nemotron Open Model License text were not reachable or fetched.
