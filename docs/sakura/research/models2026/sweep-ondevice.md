# 2026 small models for a local in-app assistant: the on-device efficiency and long-context view

Swept 2026-12-15. Angle: what fits a **6 GB VRAM GPU** (about 5–5.5 GB for weights plus KV/state at 8k, ideally 32k) or an
**ordinary laptop with no discrete GPU** (8–16 GB shared RAM, Apple Silicon included). Inference runs in Rust (llama.cpp/GGUF
through bindings, or a pure-Rust runtime: mistral.rs, candle).

Method:
- Model cards, `config.json` and file listings came from the Hugging Face API (`api/models/<repo>`, `api/models/<repo>/tree/main`). Nothing was downloaded.
- llama.cpp, mistral.rs and candle sources were read on raw.githubusercontent.com (master/main as of 2026-12-15).
- KV sizes are computed from `config.json` (formula in §2).
- Every benchmark number is **vendor-reported** unless marked otherwise. No independent long-context evaluation of these models was found.
- `gh api` and WebFetch were refused in this container, so GitHub sources were read as raw files with curl. Non-HF licence pages were not reachable.

Labels: **[est]** = my calculation or estimate. **[unverified]** = secondary source or search snippet, not checked against a primary source.

---

## 1. Answer first

### Default tier (6 GB VRAM, or an 8–16 GB laptop with no GPU)

| Pick | Fine-tune from → instruct reference | Why, from the efficiency and long-context angle | Main caveat |
|---|---|---|---|
| **1** | `Qwen/Qwen3.5-4B-Base` → `Qwen/Qwen3.5-4B` | Gated DeltaNet hybrid: only 8 of 32 layers keep a KV cache, about **32 KiB per token** [est]. Q4_K_M is 3.03 GB (ggml-org). At 32k context: weights + KV ≈ **4.1 GB** before compute buffers [est]. Best long-context numbers in the class: RULER-64K 95.15 (95.37 at Q4_K_M), LongBench v2 (48K) 59.93 in NVIDIA's harness; RULER-128K 84.63 in Liquid's table. llama.cpp, mistral.rs and the ggml-org MTP draft file are all available. | Not in candle. Hybrid recurrent state makes prefix-cache reuse harder (§7). Tau2 drops from 75.06 to 61.74 at Q4_K_M (NVIDIA). Apache-2.0. |
| **2** | `LiquidAI/LFM3-1.7B-Base` → `LiquidAI/LFM3-1.7B` | The smallest and fastest. Conv + SWA-256 + 6 full-attention layers: **12 KiB per token** [est]. Q4_K_M is 1.09 GB, so 32k context fits in about **1.5 GB** [est]. Official QAD Q4_0 GGUF, MLX, ONNX, LiteRT and NVFP4 builds. Vendor claim: at 32K it prefills at least 2.5x faster and decodes at least 1.8x faster than Qwen3.5-4B, MiniCPM5-2B and Gemma 4 E4B. RULER-128K 65.56, AA-LCR 52.83. Supported in llama.cpp and mistral.rs (with GGUF). | The licence is **not OSI**: commercial use is unlicensed above US$10M annual revenue (§8). Long-context retrieval is clearly below Qwen3.5-4B (RULER-128K 65.56 vs 84.63 in Liquid's own table). Not in candle. |
| **3** | `google/gemma-4-E4B` → `google/gemma-4-E4B-it` (QAT: `google/gemma-4-E4B-it-qat-q4_0-unquantized`; RL'd derivative `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16`) | SWA-512 + global layers with 18 KV-shared layers: about **16 KiB per token** [est]. Per-Layer Embeddings stay in host RAM in llama.cpp (verified in source, §6), so the GPU holds about 3 GB of weights [est]. Official QAT Q4_0. LiteRT-LM has the best measured laptop numbers in this sweep (§4). In all three runtimes (candle has gemma4). Best tool restraint in NVIDIA's table. | **Weak at long context:** RULER-128K 18.82 (Liquid table), NoLiMa 2.3 (OpenBMB table), MRCR v2 8-needle 128k 25.4% (Google). Context is 128K (Bolt: 64K). The file is larger than "E4B" suggests: Q4_0 is 4.59 GB. |
| **4** | `openbmb/MiniCPM5-2B-Base` (also `-Midtrain`, `-SFT`) → `openbmb/MiniCPM5-2B` | **Plain Llama architecture**, so it runs in llama.cpp, mistral.rs *and* candle with no new kernels. This is the lowest-risk choice for a pure-Rust runtime. Q4_K_M is 1.56 GB. Best NoLiMa in OpenBMB's table (68.1), AA-LCR 59.0. | Full attention in all 42 layers: **42 KiB per token**, so 32k ≈ 1.3 GiB and 128k ≈ 5.25 GiB [est]. RULER-128K is 37.96 in Liquid's table, which contradicts OpenBMB's NoLiMa claim. All numbers are vendor-run. |
| **5** | `nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16` | Mamba2 hybrid with only 4 attention layers: **16 KiB per token** + about 79 MiB constant state [est]. Official Q4_K_M 2.84 GB. **Best long-context retrieval among the default-tier models:** RULER-128k 91.1 (NVIDIA card); RULER-64K 91.51 (NVIDIA harness). | Weak at agentic and tool tasks: Tau2 29.20, LongBench v2 31.40, LongMemEval 25.20 (NVIDIA harness). Not in mistral.rs or candle. NVIDIA Nemotron Open Model License (text not fetched). |

**Low-RAM fallbacks:**
- `Qwen/Qwen3.5-2B(-Base)`: 12 KiB per token; Q4_K_M 1.28 GB (unsloth); weak at tools.
- `google/gemma-4-E2B-it`: about 6 KiB per token; weak at long context.

**For long-document work on the default tier, watch:**
- `domyn/Domyn-Edge-Base`/`-SFT` (Apache-2.0): best base RULER curve in its own table, out to 512k.
- `ai21labs/AI21-Jamba2-3B` (Apache-2.0): about 1 KiB of KV per token, 256K context.

Both need more evidence (§5, §9).

### Optional larger tier (8–12+ GB VRAM or 16–32 GB RAM)

- **`Qwen/Qwen3.5-9B(-Base)`**
  - Same 32 KiB-per-token design; Q4_K_M 5.68 GB (unsloth), so 32k ≈ 6.8 GB [est].
  - AA-LCR 63.0, LongBench v2 55.2 (Qwen card); RULER-128K 87.11 (Liquid table).
- **MoE with about 1B active, the best fit for CPU-only 16 GB laptops:**
  - `LiquidAI/LFM2.5-8B-A1B`: 8.3B total / 1.5B active; Q4_K_M 5.15 GB; 12 KiB per token; LFM licence.
  - `inclusionAI/Ling-3.0-tiny`: 7.9B / 1.3B active; KDA + MLA; Q4_K_M 4.82 GB; about 6.75 KiB per token; **MIT**.
  - Both decode at roughly the speed of a 1–1.5B dense model but need about 5 GB of RAM. On a 6 GB GPU they fit only with experts offloaded to the CPU [est].

---

## 2. KV-cache arithmetic (why architecture matters more than parameter count here)

**Formula.**
- KV bytes per token (fp16) = 2 (K and V) × (layers that keep their own full-length KV) × kv_heads × head_dim × 2 bytes.
- Sliding-window, linear-attention, SSM and conv layers add a **constant**, not per-token, state.
- MLA stores (kv_lora_rank + rope_dim) × 2 bytes per MLA layer.
- A q8_0 KV cache in llama.cpp roughly halves these numbers.

All values are computed from each repo's `config.json` on Hugging Face (https://huggingface.co/<repo>/blob/main/config.json). They are [est] unless noted.

| Model | Attention layout (config) | KV-bearing layers | KV / token fp16 | 8k | 32k | 128k | Constant state |
|---|---|---|---|---|---|---|---|
| Qwen3.5-4B | 32 layers; full attention every 4th (`full_attention_interval` 4) → 24 Gated DeltaNet + 8 full; kv 4, hd 256 | 8 | **32 KiB** | 256 MiB | 1.0 GiB | 4.0 GiB | DeltaNet ≈ 48 MiB (32 heads × 128 × 128 × 4 B × 24 layers) |
| Qwen3.5-2B | 24 layers → 18 DeltaNet + 6 full; kv 2, hd 256 | 6 | **12 KiB** | 96 MiB | 384 MiB | 1.5 GiB | ≈ 18 MiB |
| Qwen3.5-9B | 32 layers → 24 DeltaNet + 8 full; kv 4, hd 256 | 8 | 32 KiB | 256 MiB | 1.0 GiB | 4.0 GiB | ≈ 48 MiB+ |
| gemma-4-E4B | 42 layers: 35 SWA-512 + 7 global (global hd 512); kv 2; 18 KV-shared layers; PLE | ~4 global with own KV | **~16 KiB** | 128 MiB | 512 MiB | 2.0 GiB | SWA window ≈ 20 MiB |
| gemma-4-E2B | 35 layers: SWA-512 + 7 global; kv 1; 20 KV-shared | few | **~6 KiB** | 48 MiB | 192 MiB | 768 MiB | small |
| LFM3-1.7B | 24 layers: 13 short-conv + 5 SWA-256 + 6 full; kv 4, hd 128 | 6 | **12 KiB** | 96 MiB | 384 MiB | 1.5 GiB | conv + SWA-256, small |
| MiniCPM5-2B | 42 layers, full attention (Llama); kv 2, hd 128 | 42 | **42 KiB** | 336 MiB | 1.31 GiB | 5.25 GiB | none |
| Nemotron-3-Nano-4B | Nemotron-H: Mamba2 + 4 attention layers; kv 8, hd 128 | 4 | **16 KiB** | 128 MiB | 512 MiB | 2.0 GiB | Mamba2 ≈ 79 MiB |
| AI21-Jamba2-3B | 28 layers, 2 attention (Mamba1 elsewhere); kv 1, hd 128 | 2 | **~1 KiB** | 8 MiB | 32 MiB | 128 MiB | Mamba1 state (not computed) |
| Domyn-Edge (4B) | 12 full-attention NoPE layers (kv 8, hd 256) + 24 SWA-1024 (hd 64) | 12 | **~96 KiB** | 768 MiB | 3.0 GiB | 12 GiB | SWA-1024 window |
| Nanbeige4.3-3B | 22 layers × 2 loops; kv 8, hd 128; each loop slot keeps its own KV (llama.cpp source) | 44 logical | **~176 KiB** | 1.4 GiB | 5.5 GiB | 22 GiB | none |
| LFM2.5-8B-A1B (MoE) | 18 conv + 6 attention; kv 8, hd 64 | 6 | 12 KiB | 96 MiB | 384 MiB | 1.5 GiB | small |
| Ling-3.0-tiny (MoE) | 24 layers, KDA:MLA 3:1 → 6 MLA; kv_lora 512 + rope 64 | 6 | **~6.75 KiB** | 54 MiB | 216 MiB | 864 MiB | KDA state (not computed) |

Evidence for the less obvious rows:
- **Nanbeige KV doubling** is confirmed in `src/models/nanbeige.cpp`: "Share physical weights across loops; each slot still has its own KV index" (https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/models/nanbeige.cpp).
- **Ling MLA + KDA** is implemented in `src/models/bailingmoe3.cpp` (https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/models/bailingmoe3.cpp). The card says "a 3:1 alternating stacking of KDA and MLA (3 Kimi Delta Attention layers followed by 1 Multi-Head Latent Attention layer per 4-layer block)" (https://huggingface.co/inclusionAI/Ling-3.0-tiny).

**Takeaway.** At 32k, MiniCPM5-2B's cache (1.3 GiB) is larger than its own weights. Domyn-Edge and Nanbeige cannot hold 32k on a 6 GB card with fp16 KV. Qwen3.5, LFM3, Gemma 4 E-series, Nemotron-H, Jamba2 and Ling all stay under about 1 GiB at 32k.

---

## 3. Memory fit at 4-bit

**Basis.**
- Weights are the published GGUF file sizes, read from HF tree listings with nothing downloaded.
- Add roughly 0.3–0.6 GB for llama.cpp compute buffers [est; depends on batch size and backend].
- "Fits 6 GB" means weights + KV + buffers ≤ about 5.5 GB.

| Model | GGUF used for sizing | File | + KV @ 8k / 32k (fp16) | ≈ Total @ 32k (no buffers) | 6 GB VRAM | 8 GB laptop (no GPU) | 16 GB laptop |
|---|---|---|---|---|---|---|---|
| Qwen3.5-4B | `ggml-org/Qwen3.5-4B-GGUF` Q4_K_M (created 2026-11-12) | 3.03 GB | 0.27 / 1.07 GB | **4.1 GB** | yes, 32k | 8k–32k OK, tight with the OS | yes |
| Qwen3.5-2B | `unsloth/Qwen3.5-2B-GGUF` Q4_K_M (community) | 1.28 GB | 0.10 / 0.40 GB | 1.7 GB | yes | yes | yes |
| gemma-4-E4B-it | `ggml-org/gemma-4-E4B-it-GGUF` Q4_0 | 4.59 GB | 0.13 / 0.54 GB | GPU ≈ 3.0 + 0.5; host ≈ 1.6 GB of PLE [est] | yes [est] | tight | yes |
| gemma-4-E2B-it | `ggml-org/gemma-4-E2B-it-GGUF` Q4_0 | 2.84 GB | 0.05 / 0.2 GB | 3.0 GB | yes | yes | yes |
| LFM3-1.7B | `LiquidAI/LFM3-1.7B-GGUF` / `ggml-org/LFM3-1.7B-GGUF` Q4_K_M | 1.09 GB | 0.10 / 0.40 GB | **1.5 GB** | yes, even at 128k | yes | yes |
| MiniCPM5-2B | `openbmb/MiniCPM5-2B-GGUF` Q4_K_M | 1.56 GB | 0.35 / 1.41 GB | 3.0 GB | yes, 32k; 128k needs q8 KV | yes at 32k | yes |
| Nemotron-3-Nano-4B | `nvidia/NVIDIA-Nemotron-3-Nano-4B-GGUF` Q4_K_M | 2.84 GB | 0.13 / 0.54 GB + 0.08 | 3.5 GB | yes | yes | yes |
| AI21-Jamba2-3B | `bartowski/ai21labs_AI21-Jamba2-3B-GGUF` Q4_K_M (community) | 1.93 GB | ~0.01 / 0.03 GB + Mamba state | ~2.0 GB | yes | yes | yes |
| Domyn-Edge | no GGUF checked; 3.93B params → ~2.4 GB at Q4_K_M [est] | — | 0.8 / 3.2 GB | ~5.6 GB | 8k yes; 32k only with q8 KV | 8k | yes |
| LFM2.5-8B-A1B | `LiquidAI/LFM2.5-8B-A1B-GGUF` Q4_K_M (Q4_0 4.84) | 5.15 GB | 0.10 / 0.40 GB | 5.6 GB | only with experts on CPU [est] | no | **yes** |
| Ling-3.0-tiny | `inclusionAI/Ling-3.0-tiny-GGUF` Q4_K_M (created 2026-08-30) | 4.82 GB | 0.06 / 0.23 GB + KDA state | 5.1 GB | borderline | no | **yes** |
| Qwen3.5-9B | `unsloth/Qwen3.5-9B-GGUF` Q4_K_M (community) | 5.68 GB | 0.27 / 1.07 GB | 6.8 GB | no (8 GB+ tier) | no | yes |

Sources:
- File sizes: `https://huggingface.co/api/models/<repo>/tree/main` for each repo named.
- The ggml-org Qwen3.5-4B repo also ships `mtp-Q4_0` (0.43 GB, MTP draft head) and an `mmproj` Q8 (0.36 GB, vision). Neither is needed for a text-only assistant.

**Why Gemma-4-E4B fits 6 GB despite a 4.59 GB file.** This was resolved in this sweep from source.
- `src/llama-model.cpp` contains the comment "there is very little benefit to offloading the input layer, so always keep it on the CPU" (https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-model.cpp, around line 1969).
- `PER_LAYER_TOKEN_EMBD` is classed as an input-layer tensor (https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp).
- `src/models/gemma4.cpp` creates `per_layer_tok_embd` with `TENSOR_READ_LAZY`.
- So the PLE table (256 × 42 × 262,144 ≈ 2.82B parameters ≈ 1.6 GB at Q4_0 [est]) stays in host RAM.
- Google's LiteRT build behaves the same way. Its card says "text decoder with 2.24 GB of weights and 0.67 GB of embedding parameters ... embedding parameters are memory mapped" (https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm).

---

## 4. Measured speed at about 4-bit (CPU and Apple Silicon first)

There are few first-party CPU numbers for llama.cpp. The best measured laptop data is Google's LiteRT-LM tables. Those use a different runtime from the planned Rust/llama.cpp path, but they show what the architecture can do.

### 4.1 Gemma 4 E4B, LiteRT-LM (int4 mixed, 1024 prefill / 256 decode, context 2048)
Source: https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm (file 3,654 MB; supports up to 32k)

| Device | Backend | Prefill tok/s | Decode tok/s |
|---|---|---|---|
| MacBook Pro M4 Max | CPU | 277 | **27.0** (890 MB memory) |
| MacBook Pro M4 Max | GPU | 2,560 | **101.1** |
| Intel Lunar Lake laptop | CPU | 173 | **16.8** |
| Intel Lunar Lake laptop | GPU | 1,202 | **25.13** |
| Arm Linux | CPU | 82 | 17.5 |
| RTX 4090 | GPU | 7,260 | 91.2 |
| Raspberry Pi 5 | CPU | 51 | 3.2 |

The same card reports speculative decoding on a Galaxy S26 GPU raising decode from 21.9 to 36.7–49.4 tok/s.

### 4.2 Gemma 4 E2B, LiteRT-LM
Source: https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm (file 2,583 MB)

| Device | Backend | Prefill tok/s | Decode tok/s |
|---|---|---|---|
| M4 Max | CPU | 901 | 41.6 |
| M4 Max | GPU | 7,835 | 160.2 |
| M4 Pro | ANE | 6,746 | 54.8 |
| Lunar Lake | CPU | 435 | 29.8 |
| Lunar Lake | GPU | 3,751 | 48.4 |
| RTX 4090 | GPU | 11,234 | 143.4 |

### 4.3 LFM3-1.7B
- **LiteRT** (https://huggingface.co/litert-community/LFM3-1.7B-LiteRT):
  - Galaxy S26 GPU, mixed int4: prefill 1,308.5, decode 32.42 tok/s, about 1 GB peak memory.
  - Galaxy S26 CPU (4 threads): prefill 316.1, decode 35.53.
  - Pixel 8a GPU: decode 15.13.
  - The card warns that mixed int4 agrees with the top token only 79.9% of the time on Mac GPU, against 95.7% for int8. 4-bit LiteRT quality loss is real.
- **Vendor llama.cpp Q4_0, 32K context** (https://huggingface.co/LiquidAI/LFM3-1.7B):
  - Card quote: "At 32K context, LFM3-1.7B prefills at least 2.5x faster and decodes at least 1.8x faster than every compared model on all three devices, while using the least memory."
  - Compared against MiniCPM5-2B, Qwen3.5-4B, Qwen3.5-9B and Gemma 4 E4B on Ryzen AI Max+ 395 (Vulkan), M5 Max (Metal) and iPhone 17 Pro.
  - The figures themselves are only in an image. Secondary pages (ai-tldr.dev, runaihome) give decode 237.1 tok/s on M5 Max, 129.6 on Ryzen AI Max+ 395 and 43.6 on iPhone, with iPhone prefill 1,061. **[unverified]**
- **LFM2.5-2.6B card** (https://huggingface.co/LiquidAI/LFM2.5-2.6B): decode 220 tok/s on M5 Max and 113 on Ryzen AI Max+ 395, in under 2.5 GB. These are GPU-backend numbers, not CPU.

### 4.4 Others
- **Ling-3.0-tiny** (https://huggingface.co/inclusionAI/Ling-3.0-tiny):
  - FP8 MLX: "86-90 tokens/s on an M4 Pro MacBook, with approximately 8.34 GiB peak memory usage at an 8K context length".
  - Ollama support is "currently provided by ollama/ollama#17643 and is limited to running via MLX on Apple Silicon".
  - The card gives no llama.cpp speed, though the `bailingmoe3` architecture is in llama.cpp master.
- **Qwen3.5-4B** (third-party data only, all **[unverified]**):
  - Q4_K_M through Ollama on an M4 10-core GPU: about 27.3 tok/s generation, about 351 tok/s prompt (modelfit.io).
  - Search snippets: Q4_0 on a Rockchip-class Arm CPU with 4 threads, pp512 30.69 / tg128 6.90; Q4_K_M on CUDA, pp512 4,032 / tg128 59.88.
- **Olala-v1.0-mini-7A1B** (https://huggingface.co/OVHaiLLM/Olala-v1.0-mini-7A1B): "about 6 tokens/s on a 64-core server" in plain PyTorch. It is not in llama.cpp.
- **mistral.rs** README throughput tables cover Gemma 4 E4B on GB10, B200 and H100 only. No laptop numbers.

### 4.5 Rule of thumb for laptops without a GPU [est]
Decode on CPU is memory-bandwidth bound:

  tok/s ≈ effective bandwidth ÷ bytes of active weights per token

| Model | Bytes read per token at Q4 | Relative decode speed |
|---|---|---|
| Qwen3.5-4B | ≈ 3.0 GB | 1× |
| Gemma-4-E4B (PLE rows are a sparse lookup) | ≈ 2.9 GB | ≈ 1× |
| MiniCPM5-2B | ≈ 1.5 GB | ≈ 2× |
| LFM3-1.7B | ≈ 1.1 GB | ≈ 2.7× |
| MoE at about 1–1.5B active (LFM2.5-8B-A1B, Ling-3.0-tiny) | ≈ 0.8–1.0 GB active, but the full ≈ 5 GB must sit in RAM | ≈ 3× |

This matches the measured LiteRT ordering on Lunar Lake CPU: E2B 29.8 vs E4B 16.8 tok/s.

Long prompts are a separate matter. CPU prefill is compute bound, so a 32k-token prompt on a 4B model takes minutes on CPU (E4B CPU prefill is 173 tok/s on Lunar Lake). That argues for the 1.7–2B class, or for caching the fixed prefix (§7), on GPU-less laptops.

---

## 5. Long-context scores (all vendor-reported; no HELMET results found anywhere)

| Model | RULER | Other long-context | Source |
|---|---|---|---|
| Qwen3.5-4B | 64K: **95.15** (BF16), 95.37 (Q4_K_M); 128K: 84.63 | LongBench v2 (48K) 59.93; LongMemEval 66.85 (76.60 at Q4_K_M); AA-LCR 57.0 and LongBench v2 50.0 (Qwen card); NoLiMa 43.5, LongBenchPro 58.4 (OpenBMB) | NVIDIA Bolt card; LFM3 card; Qwen card; MiniCPM5 card |
| Qwen3.5-4B-Base | 4k 86.5 / 8k 87.3 / 16k 85.7 / 32k 86.9 / 64k 84.4 / 128k 79.8 | — | Domyn-Edge card (https://huggingface.co/domyn/Domyn-Edge-Base) |
| Qwen3.5-9B | 128K: 87.11 | AA-LCR 63.0, LongBench v2 55.2 | LFM3 card; Qwen card |
| LFM3-1.7B | 128K: 65.56 | AA-LCR 52.83 | https://huggingface.co/LiquidAI/LFM3-1.7B |
| MiniCPM5-2B | 128K: 37.96 (Liquid's table) | **NoLiMa 68.1**, AA-LCR 59.0 (59.44 in Nanbeige's table), LongBenchPro 44.8, LongBench v2 43.7 | https://huggingface.co/openbmb/MiniCPM5-2B |
| gemma-4-E4B-it | 64K: 86.55; 128K: **18.82** | LongBench v2 49.34; LongMemEval 70.95; MRCR v2 8-needle 128k 25.4%; NoLiMa 2.3 | NVIDIA; LFM3 card; Google (https://huggingface.co/google/gemma-4-E4B-it); OpenBMB |
| gemma-4-E2B-it | — | MRCR v2 8-needle 128k 19.1%; NoLiMa 3.9 | Google; OpenBMB |
| Nemotron-3.5-Bolt-E4B | 64K: 86.99 | LongMemEval **72.10**, LongBench v2 50.50 | https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB |
| Nemotron-3.5-Bolt-E2B | 64K: 80.57 | LongBench v2 41.56 | https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16 |
| Nemotron-3-Nano-4B | 128K: **91.1** (card); 64K: 91.51 (NVIDIA harness) | LongBench v2 31.40, LongMemEval 25.20; NoLiMa 1.1 (OpenBMB) | https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16; Bolt card |
| granite-4.2-3b | 64K: 67.52; 128K: 55.30 | NoLiMa 5.1 (OpenBMB) | https://huggingface.co/ibm-granite/granite-4.2-3b |
| Domyn-Edge-Base (4B, base) | 4k 92.6 / 8k 89.7 / 16k 87.5 / 32k 85.1 / 64k 81.3 / 128k 78.4 / 256k 74.5 / 512k 60.8 | Trained natively to 1M; 262,144 recommended | https://huggingface.co/domyn/Domyn-Edge-Base |
| Nanbeige4.3-3B | — | AA-LCR **79.12**, MLCR 72.68 (vs Spark-X2.6-4B 67.30 / 69.27) | https://huggingface.co/Nanbeige/Nanbeige4.3-3B |
| Nemotron-Labs-Dory1.0-4B | — | AA-LCR 63 / 71 / 73 at 1 / 2 / 4 loops | https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16 |
| LFM2.5-8B-A1B | — | NoLiMa 0.5 (OpenBMB); AA-LCR 0.0 (OpenBMB) | MiniCPM5 card |
| LFM2.5-2.6B | 128K: 1.15 (Liquid) | NoLiMa 0.7 | LFM3 card; MiniCPM5 card |

The OpenBMB NoLiMa column order, as published on the MiniCPM5-2B card:

| Model | NoLiMa |
|---|---|
| MiniCPM5-2B | 68.1 |
| LFM2.5-2.6B | 0.7 |
| Qwen3.5-2B | 17.1 |
| Gemma-4-E2B-it | 3.9 |
| Qwen3.5-4B | 43.5 |
| granite-4.2-3B | 5.1 |
| Nemotron-3-Nano-4B | 1.1 |
| Gemma-4-E4B-it | 2.3 |
| LFM2.5-8B-A1B | 0.5 |

**Reading the evidence.**
- Each vendor's table favours the vendor. For example, MiniCPM5-2B gets NoLiMa 68.1 in its own table but RULER-128K 37.96 in Liquid's. Nemotron-3-Nano-4B gets RULER-128K 91.1 but NoLiMa 1.1.
- Several near-zero cells (NoLiMa 0.5–1.1, AA-LCR 0.0) look like harness or template failures rather than real ability. Treat them as suspect.
- Only one source runs one harness across several models: NVIDIA's NeMo Gym table on the Bolt card (Bolt, Gemma-4-E4B, Qwen3.5-4B, Nemotron-3-Nano-4B; BF16 and Q4_K_M). There, **Qwen3.5-4B is clearly best at 64K and on LongBench v2**, and it keeps that at Q4_K_M.
- The consistent signal: Qwen3.5-4B (and 9B) is strong at 64–128K. Gemma 4 E-series degrades sharply past 64K. LFM3 sits in between. Nemotron-H retrieves well but reasons poorly over long inputs.
- No HELMET, LongBench v2 leaderboard or NoLiMa leaderboard entries from third parties were found for any of these models (search on 2026-12-15).

---

## 6. Runtime support today (llama.cpp, mistral.rs, candle)

Evidence files, read 2026-12-15:

**llama.cpp**
- Architecture list: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp
- HF-to-GGUF architecture map: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/conversion/__init__.py. `convert_hf_to_gguf.py` is now a thin wrapper around it.
- Backend kernels: `GGML_OP_GATED_DELTA_NET`, `SSM_CONV`, `SSM_SCAN` and `RWKV_WKV7` exist in the CPU, CUDA, Metal and Vulkan backends (for example https://raw.githubusercontent.com/ggml-org/llama.cpp/master/ggml/src/ggml-vulkan/ggml-vulkan.cpp). An earlier report of a Qwen3.5 crash on Vulkan therefore looks resolved on master.

**mistral.rs**
- Text models: https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/mistralrs-core/src/models/mod.rs
- Multimodal models: https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/mistralrs-core/src/vision_models/mod.rs
- The README states LFM3 text supports GGUF and Gemma 4 is fully multimodal.

**candle**
- Model list: https://raw.githubusercontent.com/huggingface/candle/main/candle-transformers/src/models/mod.rs

| Model family (HF architecture) | llama.cpp master | mistral.rs | candle |
|---|---|---|---|
| Qwen3.5 dense (`qwen35`, Gated DeltaNet) | **yes** | **yes** (`vision_models/qwen3_5`; `text.rs` uses GatedDeltaNet) | no (`qwen3` only; no `qwen3_5`/`qwen3_next`) |
| Gemma 4 incl. E-series (`gemma4`, `gemma4-assistant` drafter) | **yes** | **yes** (`gemma4`) | **yes** (`gemma4`) |
| LFM3 (`lfm3`) | **yes** (card: "Supported in llama.cpp b11960 (v0.8.0) and newer"; NVFP4 file needs b12088) | **yes** (`lfm3`, GGUF) | no (has `lfm2` / `quantized_lfm2` only) |
| LFM2.5 dense and MoE (`lfm2`, `lfm2moe`) | yes | yes (`lfm2`) | dense `lfm2` yes; MoE no |
| MiniCPM5-1B/2B (`LlamaForCausalLM`) | **yes** | **yes** (llama) | **yes** (llama) |
| MiniCPM5-15B-A2.5B (`minicpm5_moe`) | yes (card: b12847+) | not seen | no |
| Nemotron-H / Nemotron-3-Nano (`nemotron_h`) | **yes** | no | no |
| Jamba / Jamba2 (`jamba`) | yes | no | no |
| Ling-3.0 (`bailingmoe3`: KDA + MLA) | yes | no | no |
| Granite 4.x (`granite`, `granitehybrid`) | yes | yes (`granite`) | `granitemoehybrid` yes |
| Spark-X2.5/2.6 (`spark2_5`), Nanbeige (`nanbeige`), K2-Horizon (`k2-horizon`), ZAYA1 (`zaya1`), Domyn-Edge (`domynedge`) | yes | no | no |
| SmolLM3 (`smollm3`) | yes | yes | — |
| Olala, Olmo-Hybrid / olmicro, Aion-1.0, Raon-1-nano, Nemotron-Labs-Dory, MiniCPM-SALA, North-Micro (Cohere Compass) | **no** (absent from the conversion map) | no | no |

**Notes.**
- **Pure Rust today:**
  - Only Gemma 4 and MiniCPM5 (Llama) run in all three runtimes.
  - mistral.rs adds Qwen3.5 and LFM3, which makes it the most capable pure-Rust option for the top picks.
  - candle needs new DeltaNet or LFM3 kernels for picks 1–2.
- **Raon-1-nano** needs KRAFTON's llama.cpp fork (branch `raon-1-nano`). Its card says "RDA processes prompt tokens sequentially, so long-prompt prefill can be slow" (https://huggingface.co/KRAFTON/Raon-1-nano).
- **Search results only, not verified against source [unverified]:**
  - A fused Gated DeltaNet Metal kernel landed, followed by a fix for a 39% regression, and a `--fused-gdn` flag exists.
  - Qwen3.5 hybrid prompt-cache reprocessing is discussed in llama.cpp issue #21383.
- The Rust llama.cpp bindings (for example the `llama-cpp-2` crate) were **not** checked for how far they lag master. Recent architectures such as `lfm3` need a bindings release vendoring b11960 or later.

---

## 7. Details that matter for an in-app assistant

1. **Prefix caching with hybrid models.**
   - An assistant reuses a long fixed system prompt plus tool schemas.
   - With pure or SWA attention (MiniCPM5, Gemma 4) the KV prefix can be reused and truncated freely.
   - With recurrent or linear state (Qwen3.5 DeltaNet, LFM conv, Nemotron-H Mamba2, Jamba, Ling KDA), the state cannot be rolled back to an arbitrary token. The runtime must snapshot state at the end of the fixed prefix, for example with llama.cpp's per-sequence state save/restore, or keep checkpoints.
   - Plan for this in the Rust integration. The upstream issue above shows llama.cpp can fall back to reprocessing the whole prompt [unverified detail].
2. **Speculative decoding files are already published** (runtime support for each was not verified):
   - Qwen3.5-4B: `mtp-Q4_0` in the ggml-org GGUF repo.
   - Gemma 4 E4B: `google/gemma-4-E4B-it-assistant` (MTP drafter, created 2026-04-23) and `mtp-Q4_0` (0.05 GB) in the ggml-org repo.
   - Bolt-E4B: DFlash file (0.59 GB) in the ggml-org Bolt GGUF.
   - MiniCPM5-2B: `openbmb/MiniCPM5-2B-DSpark` and `-DSpark-GGUF`.
   - LFM2.5-8B-A1B: `-DSpark-GGUF`.
3. **Official QAT/QAD 4-bit**, which matters because a fine-tune loses the vendor's QAT unless it is re-run:
   - **Gemma 4.** Google publishes `google/gemma-4-E4B-it-qat-q4_0-gguf` (2026-05-01), `-qat-q4_0-unquantized` (2026-04-30), `-qat-w4a16-ct` (2026-06-04) and mobile variants. The card describes the unquantized checkpoints as "Unquantized QAT checkpoints (Q4_0)... ideal for custom downstream compilation". So a fine-tune can start from QAT weights and stay close to Q4_0-friendly.
   - **LFM3.** Liquid ships `LFM3-1.7B-QAD-Q4_0.gguf` (quantization-aware distillation) and an NVFP4 build.
   - **Qwen3.5 small.** No official QAT or GGUF from Qwen. NVIDIA's table shows a Tau2 drop of 75.06 → 61.74 at Q4_K_M, so evaluate the fine-tune at its shipping quantization.
4. **Context promises vs. reality.**
   - Qwen3.5 native context is 262,144 (card: extensible to 1,010,000).
   - Gemma 4 E-series: 131,072. Bolt-E4B: 65,536.
   - LFM3: 262,144. The HF blog says "the text model fits in about 1 GB at 4-bit precision ... 256K context window" (https://huggingface.co/blog/LiquidAI/lfm3).
   - MiniCPM5-2B: 131,072. Nemotron-3-Nano-4B: 262,144. Jamba2-3B: 256K. Domyn-Edge: 262,144 recommended, trained to 1M.
   - On a 6 GB budget the practical ceiling is about 32–64k for Qwen3.5-4B and 128k+ for LFM3 and Jamba2.
5. **Elastic and matryoshka.**
   - Nemotron-3-Nano-4B is itself "compressed from" Nemotron-Nano-9B-v2 with Nemotron Elastic (https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16).
   - Gemma 4 E-models are MatFormer-style "effective" sizes with PLE.
   - No 2026 small model in this sweep ships multiple nested sizes in one checkpoint that llama.cpp can select at load time [not found].

---

## 8. Licences (verbatim where fetched)

- **Apache-2.0:**
  - Qwen3.5. The repo `LICENSE` begins "Apache License / Version 2.0, January 2004" (https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE).
  - Gemma 4: card tag `apache-2.0`, card text "License: Apache 2.0". The `license_link` page https://ai.google.dev/gemma/docs/gemma_4_license was not reachable from this container, so **[unverified]** whether it adds terms.
  - MiniCPM5: card "released under the Apache-2.0 License".
  - Jamba2: card "Released under Apache 2.0 License with a 256K context window" (https://huggingface.co/ai21labs/AI21-Jamba2-3B).
  - Domyn-Edge: tag `license:apache-2.0`; LICENSE file not read.
- **MIT:** Ling-3.0-tiny (card front matter `license: mit`, https://huggingface.co/inclusionAI/Ling-3.0-tiny).
- **LFM Open License v1.0** (LFM3, LFM2.5; HF tag `license:other`), from https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE:
  - "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."
  - "(a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold. (b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement."
- **OpenMDW-1.1** (Bolt-E4B and Bolt-E2B; HF tag `license:other`):
  - "permission is hereby granted, free of charge, to deal in the Model Materials without restriction" (https://github.com/OpenMDW/OpenMDW/blob/main/1.1/LICENSE.OpenMDW-1.1).
  - The Bolt card adds that use of the underlying Gemma 4 model "is governed by [Apache License, Version 2.0]".
- **NVIDIA Nemotron Open Model License** (Nemotron-3-Nano-4B): https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-nemotron-open-model-license/. Not fetched; **clauses unverified**.

Licence quotes for Qwen, LFM and OpenMDW were collected by the sibling sweep (`sweep-recency.md`). They are repeated here with their URLs.

---

## 9. Excluded or flagged (from the efficiency angle)

| Model | Why it is not a default pick |
|---|---|
| `Nanbeige/Nanbeige4.3-3B` (2026-12-08, Apache-2.0) | Best AA-LCR claim (79.12). But the 2-loop design doubles both compute and KV (about 176 KiB per token), so 32k alone needs about 5.5 GiB. Supported in llama.cpp (`nanbeige`). |
| `domyn/Domyn-Edge-Base` / `-SFT` (repos created 2026-10-13, Apache-2.0) | Best published base RULER curve (85.1 at 32k, 78.4 at 128k). But 12 full-attention NoPE layers with hd 256 cost about 96 KiB per token. No tool-calling scores were found; instruct teachers (`-Teacher-Agentic`, `-Teacher-IF`, …) are listed. Worth a measurement if long documents are central. |
| `ai21labs/AI21-Jamba2-3B` (2026-01-06, Apache-2.0) | The cheapest long context (about 1 KiB per token, 256K) and strong instruction-following claims ("Excels on IFBench, IFEval, Collie, and FACTS"). But it is post-trained "starting from Jamba 1.5 pre-training", there is no official GGUF, no tool-calling benchmark was found, and llama.cpp is its only Rust-reachable path. A good RAG/grounding candidate, not a general agent base. |
| `XHToken/Spark-X2.6-4B` | 27 SWA-512 + 9 full layers, kv 4 hd 256 → about 36 KiB per token [est]; 1M context; llama.cpp `spark2_5`. Vendor-only benchmarks. |
| `Zyphra/ZAYA1-8B` | MoE with 760M active of 8.4B; weak at tools (BFCL-v4 39.22, IFBench 52.56 on its card). |
| `OVHaiLLM/Olala-v1.0-mini-7A1B` | Mamba-3 MoE. Not in llama.cpp. Context 32K ("128K coming soon"). |
| `KRAFTON/Raon-1-nano` | Needs a llama.cpp fork; prefill is sequential. |
| `allenai/Olmo-Hybrid-*`, `microsoft/Aion-1.0-Instruct-2.3B`, `nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16`, `openbmb/MiniCPM-SALA`, CohereLabs North-Micro | Not in llama.cpp master. Dory has only an unmerged PR. |
| `ibm-granite/granite-4.0-h-3b-ar` | 8K context, Arabic-focused. |
| `tencent/WePocketModel1.0-4B` | Uses the `Qwen3_5` architecture, so it is a Qwen3.5 derivative rather than a new base. |

---

## 10. Unverified items and the next measurements to make

**Unverified:**
- The LFM3 edge-speed numbers (image only on the card; the secondary figures are not confirmed).
- The Qwen3.5-4B speed figures from third parties.
- The fused-GDN Metal details and issue #21383.
- Whether the Gemma 4 licence page and the NVIDIA Nemotron licence add terms.
- The Ling-3.0-tiny benchmark table, which is published only as an image and was not extracted.
- The Domyn-Edge GGUF availability.
- The Mamba1 and KDA state sizes.
- The Gemma-4-E4B PLE host-RAM size (calculated, not measured).

**Measurements to make before choosing.** Run on target hardware with llama.cpp master, through the planned Rust bindings:
1. On a 6 GB card (for example an RTX 3060 Laptop or 4050) and on a 16 GB Intel/AMD laptop CPU and an M-series 16 GB Mac, run `llama-bench`:
   - prompt sizes pp512 and pp8192; decode tg128;
   - at depths 0 / 8k / 32k;
   - KV cache f16 and q8_0;
   - models: Qwen3.5-4B Q4_K_M, LFM3-1.7B QAD-Q4_0, gemma-4-E4B-it QAT Q4_0, MiniCPM5-2B Q4_K_M, Nemotron-3-Nano-4B Q4_K_M.
2. Record peak VRAM and RSS. Confirm the Gemma PLE host-RAM split.
3. Time to first token for a fixed 3–6k-token system+tools prefix, cold and with state restore. This tests the hybrid-model prefix-caching question.
4. Run one shared harness for long context on all candidates (RULER 32k/64k plus a NoLiMa subset) at the shipping quantization. The vendor tables disagree too much to choose from.
