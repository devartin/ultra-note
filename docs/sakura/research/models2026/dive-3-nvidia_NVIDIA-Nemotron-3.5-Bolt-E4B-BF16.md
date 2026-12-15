# Deep dive 3: nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16

Role in the shortlist: an alternative starting checkpoint for the default 6 GB tier, and the RL model our own model has to beat.
Researched 2026-12-15. Every fact below has a source. Anything marked **(est.)** is my own arithmetic, **(secondary)** comes from a non-primary write-up, and **(unverified)** could not be checked against a primary source from this container. research.nvidia.com, arxiv.org, openmdw.ai and most news sites were blocked by the network proxy, so I could not read the technical report PDF itself. I read only its abstract, through the Hugging Face papers API.

## 1. Identity, variants and dates

| Repo | What it is | HF createdAt | Size / params |
|---|---|---|---|
| `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16` | Full-precision release, "intended primarily for customization and post-training" | 2026-10-05T04:25:48Z (lastModified 2026-12-04) | safetensors 7,996,156,490 params (BF16), 15.88 GB plus a 110 MB `model-frozen-shared-kv.safetensors` |
| `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB` | Official llama.cpp GGUF, **Q4_K_M only** (imatrix), plus mmproj | 2026-10-05T04:26:43Z | `Nemotron-3.5-Bolt-E4B-Q4_K_M.gguf` = **6,180,446,624 B (5.76 GiB)**; GGUF total 7,518,069,290 params; `mmproj-BF16` 991.6 MB |
| `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB-DFlash` | DFlash speculative drafter (GGUF BF16) | 2026-10-05 | 736,812,096 B |
| `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16-DFlash-NVFP4` | DFlash drafter for vLLM | 2026-10-09 | n/a |
| Base (pretrained) | **None for Bolt.** The nearest is `google/gemma-4-E4B` (Apache-2.0, createdAt 2026-03-02, 7,996,156,490 params) | | |
| Instruct parent | `google/gemma-4-E4B-it` (Apache-2.0, createdAt 2026-03-02); Bolt's `base_model` | | |

- Public release: the model card's "Release Date" reads "Hugging Face 10/23/2026" and "Build.NVIDIA.com 10/23/2026"; its "Model Version(s)" reads "GA (10/23/2026)". Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16/raw/main/README.md. NVIDIA announced it on 2026-10-15 together with Nemotron 3.5 Super VL and Bolt 74B-A9B **(secondary)**: https://artificialanalysis.ai/articles/nemotron-3-5-super-and-bolt and https://www.hpcwire.com/aiwire/2026/10/15/nvidia-expands-nemotron-family-with-highest-efficiency-super-vl-and-bolt-models/. The HF createdAt of 2026-10-05 is when the repo was created privately. **So it is a 2026 model.**
- Paper: "Nemotron 3.5 Bolt E4B 4GB: An Open and Efficient Small Language Model for Fast Conversational Agents", arXiv 2611.20771, published 2026-11-16 (https://huggingface.co/api/papers/2611.20771). The card also links https://research.nvidia.com/labs/nemotron/files/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB-Technical-Report.pdf (blocked here).
- Do not confuse it with "Nemotron 3.5 Bolt 74B-A9B 24GB". That is a different model, a hybrid Mamba MoE (llama.cpp PR #30520, issues #30610 and #33249).
- Lineage: Gemma 4 E4B pretrain, then Google's instruct tuning (gemma-4-E4B-it), then NVIDIA's multi-environment GRPO. That is **two derivation steps** from the base.
- Model dates on the card: "December 2025 - May 2026"; "post-training data has a cutoff date of May 2026". Elsewhere the same card says "Time period for training data collection: 2013 to December 2025", which is an internal inconsistency.

## 2. Architecture (from `config.json`; verified against the transformers and llama.cpp source)

Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16/raw/main/config.json. It is identical to `google/gemma-4-E4B-it`'s `text_config` except `max_position_embeddings` (Gemma: 131072; Bolt: **65536**).

- `Gemma4ForConditionalGeneration`, a multimodal wrapper. The checkpoint still holds the vision tower (16 layers, ~150M) and the audio tower (12 layers, ~300M), but Bolt's card describes Inputs/Outputs as "Text / text".
- Text decoder: 42 layers, hidden 2560, MLP intermediate 10240 (GeGLU, `gelu_pytorch_tanh`), 8 query heads, **2 KV heads**. `head_dim` is 256 on sliding layers and **`global_head_dim` 512** on global layers. `attention_k_eq_v=false` (separate K and V). `num_global_key_value_heads=null`, so global layers also use 2 KV heads (configuration_gemma4.py: `num_key_value_heads = num_global_key_value_heads if attention_k_eq_v ...`, otherwise unchanged).
- Attention pattern: 5 sliding-window (512) layers to 1 global layer, repeated, so 35 SWA layers and 7 global layers (indices 5, 11, 17, 23, 29, 35, 41). RoPE: sliding uses theta 1e4; global uses "proportional" p-RoPE (theta 1e6, partial_rotary_factor 0.25).
- **KV sharing:** `num_kv_shared_layers=18`. Layers 24–41 have no K/V of their own; each reuses the KV of the last non-shared layer of the same type (transformers `kv_sharing_modes`: "reuse"/"store"). The BF16 repo keeps those layers' unused `k_proj`, `v_proj` and `k_norm` in `model-frozen-shared-kv.safetensors` (54 tensors, layers 24–41). llama.cpp implements this sharing with a `reuse` callback on the KV cache for `LLM_ARCH_GEMMA3N || LLM_ARCH_GEMMA4` (src/llama-model.cpp).
  - Layers with their own KV: 24, of which **4 are global** (5, 11, 17, 23) and **20 are SWA**.
- **Per-Layer Embeddings (PLE):** `hidden_size_per_layer_input=256`, `vocab_size_per_layer_input=262144`, so the table `embed_tokens_per_layer` is 262144 × (42 × 256) = **2,818.6M params**, used only as a lookup. That is why the model is "8B total / ~4–4.5B effective". In llama.cpp, `per_layer_token_embd` is an input-layer `GGML_OP_GET_ROWS` tensor (src/llama-arch.cpp line 1241: `{LLM_TENSOR_PER_LAYER_TOKEN_EMBD, {LLM_TENSOR_LAYER_INPUT, GGML_OP_GET_ROWS}}`), so it stays in host RAM and does not take VRAM.
- Vocabulary 262,144 (Gemma tokenizer), tied embeddings, `final_logit_softcapping` 30.0.
- Parameter breakdown (my arithmetic from config; it sums to 7,517.5M against the GGUF total of 7,518.07M):
  - PLE table 2,818.6M
  - token embedding / tied LM head 671.1M
  - MLPs 3,303.0M
  - attention q/o 513.8M
  - own k/v 73.4M
  - shared-layer (unused) k/v 55.1M
  - PLE gates/projections 82.6M
- It is not a hybrid SSM or linear-attention model. Its long-context memory efficiency comes from SWA, global KV with only 2 heads, and 18 KV-shared layers.

## 3. Context

- Native in Bolt: **65,536 tokens** (`max_position_embeddings`; card: "Input: up to 64K tokens; output: up to 64K tokens"). The GGUF metadata says the same: `context_length 65536` (HF API `expand[]=gguf`).
- Parent Gemma 4 E4B: 128K ("The small models feature a 128K context window", https://huggingface.co/google/gemma-4-E4B-it/raw/main/README.md). NVIDIA lowered the declared limit to 64K. Running Bolt at 128K is not validated by NVIDIA **(unverified)**.
- NVIDIA's long-context scores: RULER (64K) 86.99, LongBench v2 (48K) 50.50, LongMemEval 72.10. Google's MRCR v2 8-needle at 128K is 25.4% for the parent E4B-it.

## 4. Tool calling: native format (I read `chat_template.jinja`)

Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16/raw/main/chat_template.jinja. The header reads "Nemotron updated Gemma4 chat template, reasoning-off suffix ablation, Published: 2026-08-20", and there is a later "Fix A (16 Nov 2026)". The template is Gemma 4's own non-JSON syntax. Special tokens (tokenizer_config.json):
- turns: `<|turn>` / `<turn|>`
- tool declarations: `<|tool>` / `<tool|>`
- calls: `<|tool_call>` / `<tool_call|>`
- results: `<|tool_response>` / `<tool_response|>`
- string delimiter: `<|"|>`
- thinking: `<|think|>`, `<|channel>thought\n … <channel|>`

- **Tool declaration** (in the system turn): `<|turn>system\n[<|think|>\n]{system}<|tool>declaration:NAME{description:<|"|>…<|"|>,parameters:{properties:{city:{description:<|"|>…<|"|>,type:<|"|>STRING<|"|>}},required:[<|"|>city<|"|>],type:<|"|>OBJECT<|"|>}}<tool|><turn|>\n`. Types are uppercased; enum, items, nullable and nested properties are supported.
- **Call** (inside the model turn): `<|tool_call>call:get_weather{city:<|"|>Santa Clara<|"|>}<tool_call|>`. Values are Gemma-escaped strings, numbers, booleans, `null`, `{}` or `[]`. Arguments in the history must be a JSON object; the template raises an exception if `arguments` is a string.
- **Parallel calls:** yes. The template loops over `message.tool_calls`, emitting consecutive `<|tool_call>…<tool_call|>` blocks, and the `response_schema` in tokenizer_config uses `x-regex-iterator` over them.
- **Results** are rendered inside the same model turn as `<|tool_response>response:NAME{value:<|"|>…<|"|>}<tool_response|>`, mapped by `tool_call_id`. The model ends a calling step by emitting `<|tool_response>`, which is a stop string in `response_template`. The host injects the result, and the model continues in the same turn. With thinking on, generation resumes at `<|channel>thought\n`.
- Thinking: the `enable_thinking` kwarg defaults to **false in the template**, but the card says "thinking enabled (the default)", so it is inconsistent. `preserve_thinking` keeps reasoning across tool steps. `conversational_mode` adds a brevity system instruction.
- Stray tool messages are not allowed. The card's own text: "Bolt-E4B's chat template currently does not allow stray tool responses". For async tools it recommends answering with a pending `tool` result first, then a later `user` message prefixed "TOOL UPDATE:".
- Card guidance relevant to an in-app assistant: "Send tools through the native tools array"; "Describe prerequisites, argument meanings, units, defaults, effects, and failure conditions"; "Preserve genuine conversation history. Do not insert fabricated assistant actions".
- Restraint and robustness, measured by NVIDIA: When2Call multi-turn 63.36 (Qwen3.5-4B 37.85); RelyToolBench (tool hallucination) 63.16 (Qwen 43.35).
- Runtime parser caveats:
  - llama.cpp has a dedicated Gemma 4 parser (PR #21418, 2026-04-04) with later fixes: #29115 required-tool grammar (2026-09-19), #31915 loose schema rules (2026-11-12), #32232 tool call during thought (2026-11-14).
  - **Open issue #32561** (2026-11-18): the lazy tool-call grammar "refuses JSON-quoted values, so the model loops until the token cap" when the model writes nested JSON inside a call.
  - mistral.rs has open Gemma 4 tool-parse fixes (#2577, #2334).
  - Our Rust side needs a robust parser and decoder for this syntax that does not rely on a grammar.

## 5. License: full text read; verdict on a renamed commercial fine-tune

The HF repo has **no LICENSE file** (it is absent from the siblings list). The card's YAML says `license: other`, `license_name: openmdw-1.1`. Its "Governing Terms" section reads, verbatim:
> "Use of this model is governed by the OpenMDW License Agreement, version 1.1. This model has been post-trained on the Google Gemma 4 model, and use of the Google Gemma 4 model is governed by Apache License, Version 2.0"

and the card adds: "This model is ready for commercial or non‑commercial use."

**OpenMDW-1.1**, full text from https://raw.githubusercontent.com/OpenMDW/OpenMDW/main/1.1/LICENSE.OpenMDW-1.1. The key clauses, verbatim:
- Scope: "'Model Materials' means … (1) one or more machine learning models (including architecture and parameters); and (2) all related artifacts (including associated data, documentation and software)".
- Grant (covers commercial use and derivatives): "Subject to your compliance with this agreement, permission is hereby granted, free of charge, to deal in the Model Materials without restriction, including under all copyright, patent, database, and trade secret rights included or embodied therein."
- Attribution / notice: "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution."
- Patent/copyright retaliation: "If you file, maintain, or voluntarily participate in a lawsuit against any person or entity asserting that the Model Materials directly or indirectly infringe any patent or copyright, then all rights and grants made to you hereunder are terminated, unless that lawsuit was in response to a corresponding lawsuit first brought against you."
- Outputs: "This agreement does not impose any restrictions or obligations with respect to any use, modification, or sharing of any outputs generated by using the Model Materials."
- Rights clearance on the user: "YOU ARE SOLELY RESPONSIBLE FOR (1) CLEARING RIGHTS OF OTHER PERSONS THAT MAY APPLY TO THE MODEL MATERIALS OR ANY USE THEREOF … (2) OBTAINING ANY NECESSARY CONSENTS … (3) PERFORMING ANY DUE DILIGENCE …"
- There is **no naming clause, no acceptable-use policy, no user or revenue caps, and no "built with" requirement.**

**Apache-2.0** (Gemma 4 component; https://www.apache.org/licenses/LICENSE-2.0.txt), verbatim:
- §4: "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain … all copyright, patent, trademark, and attribution notices".
- §6 Trademarks: "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work".

The card's other text is advisory, not a license term: "We advise against circumvention of any provided safety guardrails contained in the Model without a substantially similar guardrail appropriate for your use case."

**Verdict.** A fine-tune may be published commercially under a new name that does not contain "Nemotron", "NVIDIA" or "Gemma". Naming the bases in the model card counts as customary description of origin. Obligations:
1. Ship the OpenMDW-1.1 text and the Apache-2.0 text.
2. Keep NVIDIA's notice-of-origin statement and Gemma's notices.
3. Mark the files we changed.
4. Accept the patent-litigation termination clause.
5. We carry the rights-clearance responsibility for training-data provenance. NVIDIA lists third-party and vendor datasets, so this is a due-diligence item, not a blocker.

The community derivative `litert-community/NVIDIA-Nemotron-3.5-Bolt-E4B` shows the pattern: it ships LICENSE plus a NOTICE quoting NVIDIA's terms.
- rename_allowed: **yes**
- commercial_allowed: **yes**

## 6. Benchmarks

### 6a. NVIDIA's single-harness table (self-reported, NeMo Gym; reasoning mode except RoleBench, EQ-Bench v3 and RULER)
Source: the model card. Its note reads: "Accuracy numbers are measured by NVIDIA under a consistent harness (NeMo Gym); they may differ from vendors' self-reported numbers."

| Benchmark | Bolt BF16 | Gemma4-E4B-it BF16 | Qwen3.5-4B BF16 | Nemotron-3-Nano-4B BF16 | Bolt Q4_K_M | Gemma4 Q4_K_M | Qwen3.5-4B Q4_K_M |
|---|---:|---:|---:|---:|---:|---:|---:|
| BFCL-v3 | 68.51 | 66.39 | **70.95** | 61.10 | 67.31 | 65.03 | **70.56** |
| When2Call multi-turn | **63.36** | 62.90 | 37.85 | 27.70 | 60.50 | 61.12 | 42.88 |
| ToolSandbox | 68.77 | 65.43 | **69.54** | 57.88 | 74.13 | 68.31 | **74.51** |
| Tau2-Bench | 55.10 | 38.50 | **75.06** | 29.20 | 52.32 | 38.72 | **61.74** |
| RelyToolBench | **63.16** | 61.60 | 43.35 | 41.20 | **69.29** | 67.15 | 38.34 |
| IFBench | **63.79** | 42.84 | 58.91 | 60.10 | 64.00 | 42.67 | **66.67** |
| IHEval | **84.79** | 67.04 | 60.57 | 51.31 | **82.40** | 66.61 | 62.87 |
| InverseIFEval | **46.84** | 42.00 | 30.98 | 35.25 | **45.26** | 39.75 | 22.04 |
| AgentIF | **25.81** | 21.89 | 20.44 | 20.08 | **22.95** | 20.05 | 22.24 |
| StructEval-T | **80.40** | 79.27 | 76.01 | 63.50 | **79.99** | 77.28 | 76.38 |
| SysBench | **67.88** | 65.85 | 67.34 | 60.88 | 67.22 | 65.62 | **67.90** |
| MultiChallenge | **53.10** | 42.08 | 51.76 | 35.30 | **55.60** | 39.36 | 52.23 |
| RULER (64K) | 86.99 | 86.55 | **95.15** | 91.51 | 85.76 | 86.14 | **95.37** |
| LongBench v2 (48K) | 50.50 | 49.34 | **59.93** | 31.40 | 48.67 | 45.70 | **58.28** |
| LongMemEval | **72.10** | 70.95 | 66.85 | 25.20 | 69.92 | 67.95 | **76.60** |
| GaRAGe | **42.61** | 34.73 | 24.66 | 25.18 | **40.73** | 30.91 | 31.78 |
| RAGTruth | **77.59** | 76.97 | 75.60 | 71.40 | **77.88** | 77.17 | 74.08 |
| Brevity | **82.52** | 79.99 | 75.35 | 73.60 | **82.84** | 78.49 | 75.17 |
| RoleBench / RoleMRC / EQ-Bench v3 | 67.05 / 80.63 / 39.40 | 49.95 / 74.62 / 41.17 | 53.66 / 65.81 / 32.92 | … | 71.21 / 79.12 / 38.15 | 60.51 / 75.24 / 39.77 | 52.35 / 62.61 / 32.07 |

My arithmetic over all 21 rows:
- Mean BF16: Bolt **63.85**, Gemma4-E4B-it 58.10, Qwen3.5-4B 57.75, Nano-4B 44.77. This matches the "63.9% average … at 672 mean output tokens" figure attributed to the report **(secondary)**.
- Mean Q4_K_M: Bolt **63.58**, Gemma 57.79, Qwen 57.94.
- **Q4 robustness** (mean |BF16 − Q4_K_M|): Bolt **2.08**, Gemma 2.22, Qwen 3.65, Nano 4.61. Bolt's worst drop is −2.86 (When2Call, AgentIF). Qwen3.5-4B loses 13.3 points on Tau2 at Q4_K_M, so the Tau2 gap shrinks from 20.0 points (BF16) to 9.4 (Q4_K_M).
- Paper abstract: "achieves the highest average accuracy while generating the fewest output tokens in both reasoning and non-reasoning modes, compared with Gemma-4-E4B-it and Qwen3.5-4B" (https://huggingface.co/api/papers/2611.20771).

### 6b. Parent model, Google self-reported (gemma-4-E4B-it card)
- MMLU Pro 69.4
- AIME 2026 (no tools) 42.5
- LiveCodeBench v6 52.0
- Codeforces ELO 940
- GPQA Diamond 58.6
- Tau2 (avg of 3) 42.2
- BigBench Extra Hard 33.1
- MMMLU 76.6
- MRCR v2 8-needle 128K 25.4

**Bolt publishes no MMLU-Pro, GPQA, AIME, math or coding scores**, so any regression or gain in general reasoning after RL is unknown.

### 6c. Independent results
- No Artificial Analysis Intelligence Index for Bolt E4B. Its AA page lists the index as unavailable **(secondary, search summary)**.
- No official BFCL leaderboard entry. A community BFCL V4 run of stock gemma-4-E4B-it reports 34.81 overall **(secondary**, https://huggingface.co/cloudsurf-software/CloudSurf-4B-FC).
- A Korean RAG community benchmark exists (https://braindetox.kr/en/posts/nemotron_3_5_bolt_korean_rag_benchmark.html, not read).
- **Every Bolt number above is NVIDIA-measured.** We need our own harness.

## 7. Runtime support

- **llama.cpp: supported.**
  - The Gemma 4 architecture was added by PR **#21309** "model: support gemma 4 (vision + moe, no audio)", merged 2026-04-02.
  - Follow-up fixes: tokenizer #21343, softcapping #21390, newline split #21406, Gemma 4 parser #21418, bos #21500, "kv-cache: do not quantize SWA KV cache" #21277 (2026-04-02).
  - PR **#31356** (merged 2026-11-03) skips the KV-shared layers for non-output prompt tokens. It raised E4B prompt processing about 1.6× (M4 Pro Metal pp512 806 → 1,319 t/s) with token generation unchanged.
  - NVIDIA's reference command uses `ghcr.io/ggml-org/llama.cpp:server-cuda13-b11459 … -c 65536 -ngl 999 --jinja`, and with the drafter adds `--spec-type draft-dflash --spec-draft-n-max 7`. The card still says "Deployment: llama.cpp (recipe pending)".
  - Open risks:
    - #32561 (tool-call grammar loops)
    - #34157 (Windows CUDA illegal memory access with `-fa` while an mmproj is loaded; text-only use is less exposed)
    - #31793 (PLE contiguity, open)
  - A Vulkan crash loading Gemma 4 E4B, #28997, is fixed.
- **Official and community GGUF:**
  - NVIDIA: Q4_K_M only, 6.18 GB. It is heavier than community Q4_K_M, probably because the PLE and embedding tables are kept at about 8-bit **(est.)**: the file is 1.02 GB larger than bartowski's, about what 2.82B PLE plus 0.67B embedding params going from roughly 6- to 8-bit would add.
  - `ggml-org/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF`: BF16, Q8_0 (8.00 GB), DFlash NVFP4.
  - `unsloth/...-GGUF`: UD-IQ2_M 3.53 GB … UD-Q4_K_XL 5.06 GB, UD-Q5_K_XL 5.83, UD-Q6_K_XL 7.26, UD-Q8_K_XL 8.19, DFlash Q8_0 0.40 GB.
  - `bartowski/...-GGUF`: Q4_K_M 5.16 GB, Q5_K_M 5.98, Q6_K 6.45, Q8_0 8.03, IQ4_XS 4.77.
  - Also lmstudio-community GGUF and MLX 4/8-bit.
- **mistral.rs** (pure Rust): PR **#2046** "Implement the Gemma 4 model", merged 2026-04-02. `mistralrs-core/src/vision_models/gemma4/text.rs` handles `num_kv_shared_layers`. Later merged work added CUDA/Metal speedups and MTP. GGUF loading of `gemma4` in mistral.rs is **unverified**. Tool-parse fixes are still open (#2577, #2334).
- **candle: not usable as-is.** Gemma 4 E2B/E4B support is still in **open** PRs (#3488 shared-KV layers, #3608 "get E2B, E4B, 12B and 31B to load", #3968 fix random outputs, #3932 quantized Gemma 4 GGUF). Only #3457 (index handling) is merged.
- **ONNX:** `onnx-community/gemma-4-E4B-it-ONNX` exists (2026-04-02), so the architecture exports. Community Bolt ONNX repos exist (`RASMUS/...-ONNX`, `j4ys0n/...-ONNX`, `danyalmalik/...-ONNX-WebGPU`) but are unofficial. The onnxruntime-genai model builder's Gemma 4 support (PR #2473, merged 2026-09-28) names only 12B and 26B-A4B, so E4B there is **unverified**.
- Others: LiteRT-LM (`litert-community/NVIDIA-Nemotron-3.5-Bolt-E4B`, int4 with a 2,048-token fixed KV), FastFlowLM (AMD NPU), vLLM v0.31.0 with `--tool-call-parser gemma4 --reasoning-parser gemma4` (server only).

## 8. Memory: Q4_K_M weights plus KV at 8k / 32k / 64k / 128k

### KV cache arithmetic (llama.cpp iSWA cache with KV reuse; batch 1)
- Global, own KV: 4 layers × 2 (K, V) × 2 KV heads × 512 dim × 2 B (F16) = **16,384 B per token (16 KiB)**.
- SWA, own KV: 20 layers × 2 × 2 × 256 × 2 B = 40,960 B per token. This is capped by the window: llama.cpp sizes the SWA cache at about n_swa + n_ubatch, roughly 1,024 cells, so about **40 MiB** flat **(est.)**.
- Layers 24–41 store nothing (reuse).
- In llama.cpp, the SWA cache is never quantized (PR #21277), so `-ctk/-ctv q8_0` (8.5 bits, ×0.531) shrinks only the global part.

| Context | Global KV F16 | SWA KV | **Total F16** | Total with q8_0 global KV |
|---|---:|---:|---:|---:|
| 8,192 | 128 MiB | 40 MiB | **168 MiB** | 108 MiB |
| 32,768 | 512 MiB | 40 MiB | **552 MiB** | 312 MiB |
| 65,536 (Bolt max) | 1,024 MiB | 40 MiB | **1,064 MiB** | 584 MiB |
| 131,072 (Gemma parent only; not supported by Bolt) | 2,048 MiB | 40 MiB | **2,088 MiB** | 1,128 MiB |

For comparison, a plain 42-layer model with 2×256 KV heads everywhere would need 2.6 GiB at 32K. Bolt is about 5× smaller there.

### Weights, placed the way llama.cpp places them
PLE table and input embedding stay in host RAM; layers and the tied output head go to the GPU.
- GPU part, about 4.0B layer params plus a 0.67B LM head **(est.)**:
  - Q4_K_M (~4.9 bpw layers, LM head Q6_K–Q8_0): **~3.0–3.2 GB**
  - Q5_K_M: ~3.4–3.6 GB
  - Q6_K: ~3.8–4.0 GB
  - Q8_0: ~4.9–5.0 GB
- Host part: PLE 2.82B plus embedding 0.67B at ~6–8 bit, about **2.7–3.7 GB**. It is memory-mapped and touched sparsely, one 10,752-value row per token.
- Compute buffers (CUDA, n_ubatch 512): about 0.3–0.8 GB **(est.)**.

### Total VRAM, fully offloaded (`-ngl 999`)
All **(est.)**:

| Quant | 8K | 32K | 64K F16 KV | 64K q8 KV |
|---|---|---|---|---|
| Q4_K_M | ~3.5–4.2 GB | ~3.9–4.6 GB | ~4.4–5.1 GB | ~3.9–4.6 GB |
| Q5_K_M | ~3.9–4.5 GB | ~4.3–5.0 GB | n/a | n/a |
| Q6_K | ~4.3–5.0 GB | ~4.7–5.4 GB (borderline) | n/a | n/a |
| Q8_0 | ~5.4–6.0 GB (does not fit with headroom) | n/a | n/a | n/a |

- Cross-checks **(secondary)**: NVIDIA's tests are quoted as "3.1 to 4.3 GB VRAM" for Q4_K_M on RTX; TRAIL Labs says 3.5–4.2 GB; one demo reports "just over 4 GB" (https://www.traillabs.ai/en/blog/nvidia-nemotron-3-5-bolt-local-llm-4gb, https://runaihome.com/blog/nemotron-bolt-e4b-local-ai-hardware-guide-2026/). "4GB" is a GPU-memory target, not the file size.
- **6 GB VRAM verdict:** fits fully offloaded at 8K and at 32K with 1–2 GB of headroom (Q4_K_M or Q5_K_M; Q6_K at 8K). 64K also fits with q8 KV.
  - The condition is that the runtime keeps the PLE table off the GPU, as llama.cpp does.
  - A runtime that loads the whole 5–6 GB GGUF into VRAM (or vLLM/transformers in BF16, ~16 GB) does **not** fit.
  - The DFlash drafter adds 0.40–0.74 GB and still fits at 8K–32K **(est.)**.
- **CPU-only / iGPU laptops:** the whole file is mmapped (5.1–6.2 GB virtual); the resident set is about 3.5–4.5 GB at 8–32K **(est.)**. On M4 16 GB, 2.3 GB of memory was observed in use **(secondary**, note.com Hack-Log).
  - 16 GB RAM machines: comfortable.
  - 8 GB machines (including 8 GB Apple Silicon, whose Metal working-set limit is about 5.3 GB): tight next to the app and OS.

## 9. Speed

- **Primary**, Gemma-4-E4B Q4_0 (same architecture), llama.cpp PR #31356:
  - M4 Pro Metal: tg128 **63.6 t/s**; pp512 1,319 t/s; pp8192 1,213 t/s.
  - M4 Pro CPU (10 threads): tg128 **65.2 t/s**; pp512 543 t/s.
  - Snapdragon S26+ (HTP): tg 19.5 t/s; pp512 1,995 t/s.
- **NVIDIA:** with DFlash, "2.74× the per-user decode speed … at concurrency 1" (paper abstract, BF16/vLLM). The drafter's acceptance length is 3.63 (MT-Bench) and 3.42 (SPEED-Bench) at t=1 with draft 7 on an RTX 5090 (DFlash card).
- **Secondary:**
  - RTX 5070: 133 t/s, TTFT 548 ms (news.hamidun.com); 272.6 t/s with DFlash.
  - DGX Spark: 128.79 t/s with DFlash (dev.classmethod.jp).
  - Apple M4 16 GB: 26.6 t/s (note.com).
  - 8 CPU cores: 10.9 ± 2.8 t/s (hackernoon.com).
  - RTX 4060 8 GB: 38–52 t/s (runaihome, method not shown).
- **6 GB cards (est.):** decode is bandwidth-bound at about 3.1 GB read per token, at about 60% efficiency (the RTX 5070 figure implies 61%).
  - RTX 4050 Laptop or RTX 3050 6 GB Laptop (192 GB/s): ~35–40 t/s
  - RTX 3050 6 GB desktop (168 GB/s): ~30 t/s
  - RTX 2060 6 GB (336 GB/s): ~60–65 t/s
  - Prefill on these cards: probably about 1–3K t/s (est.)
- **CPU-only laptops (est.):** decode about 10–18 t/s on DDR4/DDR5 (50–90 GB/s); prefill about 50–250 t/s, so an 8K-token prompt takes roughly 30 s to 3 min. On CPU, keep prompts short and let tools do the data work.

## 10. Fine-tuning

- Stack: transformers ≥ 5.5 (config `transformers_version: 5.5.0.dev0`). The card names NVIDIA's recipe as "SFT, RL via NeMo RL and NeMo Gym, or distillation", and the model card positions the BF16 release for "customization and post-training".
- TRL has Gemma 4 support, including "Support assistant-only loss for the Gemma 4 chat templates" (PR #8493, merged 2026-11-24). Bolt's modified template needs checking for correct assistant masks.
- Unsloth has a Gemma 4 guide (https://unsloth.ai/docs/models/gemma-4/train) **(secondary, figures conflict)**:
  - E4B QLoRA ~10 GB, LoRA ~17 GB, GRPO ~9 GB.
  - E2B/E4B losses of 13–15 are "normal".
  - Older versions corrupted generation with `use_cache=False` because of KV sharing; fixed in recent unsloth / unsloth_zoo.
- Axolotl moved to transformers 5.27 (PR #4350). Its Gemma 4 E4B status is **unverified**.
- Quirks, from config, source and community:
  - Multimodal wrapper: load the text model only, or freeze or drop the vision (~150M) and audio (~300M) towers.
  - Global `head_dim` 512 exceeds FlashAttention-2's 256 maximum, so global layers need SDPA, flex or eager attention. This is an inference from the config, and TRL has special cases for models that refuse FA.
  - Freeze the 2.8B-param PLE table. Use LoRA on attention and MLP.
  - The 262K vocab with tied head makes the logits and LM-head gradients heavy; chunked cross-entropy is recommended.
  - Layers 24–41 have no K/V (kept in the "frozen-shared-kv" file).
  - SFT data must reproduce the exact `<|"|>`, `<|tool_call>` and `<|channel>` token syntax.
  - NVIDIA recommends temperature 1.0, top_p 0.95 (generation_config adds top_k 64). For tool use we will probably evaluate lower temperatures.
- It has demonstrably been fine-tuned and re-quantized by others: `turintech/Nemotron-3.5-Bolt-E4B-Artemis-*`, `iapp/OpenThai2.1-Nemotron-3.5-Bolt-E4B-GGUF`, `infosecn1nja/soc-triage-nemotron-bolt-e4b-lora-gguf` and others.
- Training data: the card lists `nvidia/nemotron-post-training-v3` and `nvidia/nemotron-pre-training-datasets`. Neither resolves through the public HF datasets API from here **(unverified; they may be gated or not public)**.

## 11. Strengths

1. It is the closest public instance of our planned recipe: multi-environment GRPO over instruction following, multi-step tool use, multi-turn and structured output (NeMo RL / NeMo Gym). The gains over its parent are large: IFBench 42.84 → 63.79, Tau2 38.50 → 55.10, IHEval 67.04 → 84.79, MultiChallenge 42.08 → 53.10. Restraint holds up: When2Call 63.36, RelyToolBench 63.16.
2. It is the most quantization-robust of the four models in NVIDIA's one-harness table (mean |Δ| 2.08), and at Q4_K_M it has the best mean score (63.58 vs 57.94 for Qwen3.5-4B).
3. It fits the 6 GB target well. About 3.5–4.6 GB of VRAM at 8–32K (est.), with only 16 KiB of KV per token, thanks to SWA, 2-head global KV, 18 KV-shared layers and the PLE table kept in host RAM.
4. Permissive licensing: OpenMDW-1.1 plus Apache-2.0, with no naming, AUP, user or revenue clauses and no output restrictions. A renamed commercial fine-tune is allowed.
5. A rich runtime ecosystem: day-0 llama.cpp (PR #21309), pure-Rust mistral.rs, official GGUF, a DFlash drafter (about 2.7× decode), MLX, LiteRT, ONNX community builds.
6. Strong grounding and RAG: GaRAGe 42.61 vs 24.66 for Qwen; RAGTruth 77.59. It is brief by design (Brevity 82.52), which suits in-app answers.

## 12. Weaknesses and risks

1. Two derivation steps (Gemma 4 E4B → E4B-it → Bolt). Every Bolt score is NVIDIA-measured, and there are no independent leaderboard entries.
2. Tau2 (55.1 BF16 / 52.3 Q4) is still well below Qwen3.5-4B (75.1 / 61.7). BFCL-v3 and ToolSandbox are also slightly below Qwen. Long context is weaker: RULER 64K 87 vs 95, LongBench v2 50.5 vs 59.9.
3. Context is capped at 64K, down from the parent's 128K. 128K is not validated.
4. No math, coding or knowledge scores are published for Bolt, so the effect of RL on general reasoning is unknown.
5. The 8B-total footprint: the GGUF is 5.1–6.2 GB, so CPU-only machines with 8 GB of RAM are tight, and runtimes that do not keep the PLE table on the host will not fit 6 GB of VRAM.
6. Gemma's non-JSON tool syntax. llama.cpp grammar issue #32561 is still open, candle has no E4B support, and mistral.rs GGUF support is unverified. We will need our own robust parser.
7. Card inconsistencies:
   - thinking default (card says on, template defaults off)
   - a stray "Mamba cache dtype" line copied from another card
   - data-period contradictions
   - "llama.cpp (recipe pending)"
   - training datasets not publicly resolvable
8. OpenMDW puts rights clearance on us, and NVIDIA lists third-party vendor data. Its optimisation focus (voice, personas, brevity) is close to, but not the same as, data-heavy productivity work.
9. Training quirks: global head_dim 512 blocks FlashAttention-2; the multimodal towers; the PLE table; KV sharing combined with `use_cache=False` bugs in older tooling.

## 13. Disqualification decision

**Not disqualified.** It is a 2026 model (released 2026-10-23) with a permissive commercial licence that allows renaming. It fits 6 GB of VRAM at 8K and 32K with headroom in llama.cpp, has native parallel tool calling, and its RL recipe mirrors ours.

Recommended roles:
- (a) the primary or secondary candidate for the default 6 GB tier, and the RL target-to-beat in our harness, at both BF16 and Q4_K_M;
- (b) if chosen as the starting checkpoint, fine-tune with LoRA on attention and MLP with PLE frozen, and validate Tau2-style multi-turn tasks and 32K+ data tasks against Qwen3.5-4B.

Before committing: re-run BFCL, Tau2, When2Call and our own app-tool environments independently on the Q4_K_M build, and test llama.cpp tool parsing with nested arguments (#32561).
