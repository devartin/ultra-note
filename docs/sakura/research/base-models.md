# Base-model survey for a 1–3B on-device assistant (as of 2026-12-15)

Dimension: **base-models**. This report surveys the open-weight models of about 0.5–4B parameters that exist as of mid-December 2026 and could serve as the base for the in-app assistant. It covers architecture, context, tokenizer, tool-call format, licence, published scores, GGUF and llama.cpp support, and CPU speed. It ends with a ranked shortlist, with KV-cache and RAM arithmetic for the worst-case hardware: a 4-core x86 laptop with 8 GB RAM and no GPU, and an 8 GB Apple Silicon machine.

How to read the evidence:

- Every number has a source in the Sources section at the end. Model-card numbers are **self-reported by the vendor** unless marked "third-party".
- **[UNVERIFIED]** marks anything I could not confirm from a primary source.
- **[ESTIMATE]** marks my own arithmetic. The working is shown.
- No weights were downloaded. File sizes come from the Hugging Face API tree listings (metadata only).

---

## 1. Bottom line

| Rank | Model (exact repo id) | Role | Licence | Why |
|---|---|---|---|---|
| **1** | `Qwen/Qwen3.5-2B` | **Default (8 GB laptop)** | Apache-2.0 | See 1.1 below. |
| **2** | `Qwen/Qwen3.5-4B` | **Optional larger tier (16 GB+, or 8 GB Apple with short context)** | Apache-2.0 | See 1.2 below. |
| **3** | `openbmb/MiniCPM5-2B` | **Challenger for the default; run in the same bake-off** | Apache-2.0 | See 1.3 below. |

**1.1 Why Qwen3.5-2B is the default**

- It is a hybrid model: 18 Gated DeltaNet layers and 6 full-attention layers. That gives the smallest KV cache of any clean-licence candidate, **12 KiB per token at fp16**. 128k tokens of KV cost 1.5 GiB at fp16, or 0.8 GiB at q8_0.
- Native context is 262,144 tokens.
- It has the best third-party long-context score at 2B: NVIDIA harness, RULER 64K **90.65 (BF16) / 92.02 (Q4_K_M)**.
- Tool use is solid at full precision: BFCL-v3 65.33 (NVIDIA harness).
- Tooling is mature: llama.cpp `qwen35`, official ggml-org and unsloth GGUFs, and MLX.
- **Caveat:** its agentic score falls sharply at Q4_K_M (Tau2 61.48 → 35.85). Ship Q5_K_M/Q6_K or a QAT checkpoint and verify.

**1.2 Why Qwen3.5-4B is the larger tier**

- Same family, so it uses the same tool format, tokenizer and fine-tuning pipeline as the default.
- It has the best third-party tool and long-context numbers at Q4_K_M of anything ≤ 4B: BFCL-v3 70.56, RULER 64K 95.37, LongBench v2 58.28 (NVIDIA harness).
- KV is 32 KiB per token.
- The Q4_K_M file is 2.74 GB, which is too heavy next to Windows plus the app on an 8 GB x86 box.

**1.3 Why MiniCPM5-2B is the challenger**

- It has the strongest *self-reported* tool scores at 2B: BFCL v4 66.6, τ²-Telecom 97.1. LiquidAI's card also measures it at BFCL V4 62.65 and τ³ 69.44.
- It is a plain `LlamaForCausalLM`, so it runs on every runtime: llama.cpp, candle, mistral.rs and MLX.
- **But** it is dense with 42 layers, so KV is **42 KiB per token** (3.5× Qwen3.5-2B). 128k context does not fit 8 GB at fp16 KV.
- LiquidAI measured its RULER 128K at only 37.96.

**Strong alternative (not in the top 3 because of licence risk):** `LiquidAI/LFM3-1.7B`.

- It has the best vendor-reported tool and agent scores of any model ≤ 4B: BFCL V4 71.39, τ³ 68.01, IFEval 96.66, RULER 128K 65.56.
- It has the smallest footprint: Q4_K_M 1.10 GB, KV 12 KiB per token.
- **But** the LFM Open License v1.0 removes commercial rights from any entity with **≥ $10M annual revenue**, and it terminates automatically on any breach.
- It also needs llama.cpp ≥ b12088; older builds "produce incorrect output".
- Use it as an evaluation reference point, and as a base only if the owner accepts the revenue cap in writing.

**Disqualified by licence:**

- Llama 3.2 1B/3B: model name must start with "Llama".
- EXAONE 4.0 1.2B: non-commercial, and the name must start with "EXAONE".
- Hammer2.1-3b: non-commercial.
- Arch-Function-3B: name must start with "DigitalOcean", and a separate commercial licence is required.
- xLAM-2-1b/3b: CC-BY-NC-4.0.

**What this means for the "large datasets / long context" goal:** on the worst-case 4-core x86 laptop, prompt processing for a 2B model is roughly **40–90 tokens/s** [ESTIMATE, §8]. A 32k-token prompt therefore takes **about 8–14 minutes** to read. No base model fixes this. Large datasets have to reach the model through Rust-side retrieval, query and aggregation tools, plus KV/prompt caching. Raw long context is a capability for Apple Silicon and better machines, not for the worst-case box.

---

## 2. What exists in the 0.5–4B range (December 2026)

I enumerated these through Hugging Face API author listings, sorted by recency, for each major lab. Release dates are the repo `createdAt` or the card date.

| Family | Newest small instruct models | Date | Licence | Notes |
|---|---|---|---|---|
| Qwen (Alibaba) | `Qwen/Qwen3.5-0.8B`, `Qwen/Qwen3.5-2B`, `Qwen/Qwen3.5-4B` (also 9B) | Feb 2026 | Apache-2.0 | Unified vision-language; text decoder is a hybrid Gated DeltaNet + attention. See note 1. |
| Qwen (older) | `Qwen/Qwen3-4B-Instruct-2507`, `Qwen/Qwen3-1.7B` | 2025 | Apache-2.0 | Dense; large KV. |
| Google | `google/gemma-4-E2B-it`, `google/gemma-4-E4B-it` | 2026-03-02 | Apache-2.0 (per card) | Per-Layer Embeddings (PLE), shared KV, sliding window 512. `functiongemma-270m` also exists (too small). |
| LiquidAI | `LiquidAI/LFM3-1.7B` | 2026-10-23 | LFM Open License v1.0 | Hybrid conv + sliding + full attention; official GGUF/MLX/ONNX. |
| LiquidAI (older) | `LiquidAI/LFM2.5-2.6B`, `LiquidAI/LFM2.5-1.2B-Instruct` | 2026 | LFM Open License v1.0 | Hybrid conv + attention. |
| IBM | `ibm-granite/granite-4.2-3b`, `granite-4.1-3b`, `granite-4.0-h-1b`, `granite-4.0-micro` | 4.2: 2026-08-25 | Apache-2.0 | 4.2-3b is dense; 4.0-h-1b is Mamba2 hybrid. Official GGUF. |
| OpenBMB | `openbmb/MiniCPM5-2B`, `openbmb/MiniCPM5-1B` | 2026-09-06 | Apache-2.0 | Plain Llama architecture; official GGUF. |
| Microsoft | `microsoft/Aion-1.0-Instruct-2.3B`, `microsoft/Phi-4-mini-instruct` | 2026-11-18 / Feb 2025 | MIT | Aion: 32K context, custom code, no tool benchmarks published. |
| NVIDIA | `nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-*`, `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-*` | late 2026 | OpenMDW-1.1 | Post-trained from Gemma-4-E2B/E4B-it; 64K context. |
| Tencent | `tencent/WePocketModel1.0-2B`, `tencent/WePocketModel1.0-4B` | 2026 | Apache-2.0 (+ third-party notices) | Fine-tunes of Qwen3.5. |
| Hugging Face | `HuggingFaceTB/SmolLM3-3B` | 2025 | Apache-2.0 | 64K context, YaRN to 128K. |
| Mistral | `mistralai/Ministral-3-3B-Instruct-2512` | Dec 2025 | Apache-2.0 | 256K context; includes vision. |
| TII | `tiiuae/Falcon-H1-3B-Instruct` | 2025 | Falcon LLM licence (terms not fetched) | Mamba2 hybrid. |
| Meta | `meta-llama/Llama-3.2-1B/3B-Instruct` | 2024 | Llama 3.2 Community | **Disqualified** (naming). Nothing newer at this size. |
| LG | `LGAI-EXAONE/EXAONE-4.0-1.2B` | 2025 | EXAONE research licence | **Disqualified.** |
| Tool specialists | `Salesforce/xLAM-2-3b-fc-r`, `MadeAgents/Hammer2.1-3b`, `katanemo/Arch-Function-3B` | 2024–25 | NC / research / custom | **All disqualified.** |
| AllenAI | `allenai/olmicro-2.7b-base` (base only), `allenai/DR-Tulu2-4B` (Qwen3.5-4B fine-tune) | 2026 | Apache-2.0 | No instruct olmicro; DR-Tulu is a research-agent fine-tune. |

Notes:

1. **No official small Qwen3.6, Qwen3.8 or Qwen4.** Qwen3.8 exists only as 27B, Flash-Next and 2.4T. Qwen4 exists only as 35B-A3B (2026-12-03). Repos named "Qwen3.8-2B/4B-Distill" are community distills, not Alibaba releases.
2. Hunyuan small models were seen in listings but not examined.

---

## 3. Architecture details from each `config.json`

"KV layers" means the layers that store their own per-token K/V. Sliding-window layers hold only up to their window. Linear, conv and SSM layers hold a fixed-size state.

| Model | Params | Layers | Hidden | Q heads / KV heads | head_dim | Layer mix | Native ctx (extension) | Vocab (tied?) |
|---|---|---|---|---|---|---|---|---|
| Qwen3.5-0.8B | ~0.8B | 24 | 1024 | 8 / 2 | 256 | 18 Gated DeltaNet + 6 full | 262,144 | 248,320 (tied) |
| **Qwen3.5-2B** | 2,274,069,824 (incl. vision) | 24 | 2048 | 8 / 2 | 256 | 18 Gated DeltaNet (16 QK / 16 V heads, dim 128, conv kernel 4) + 6 full (every 4th) | 262,144 | 248,320 (tied) |
| **Qwen3.5-4B** | 4,659,865,088 (incl. vision) | 32 | 2560 | 16 / 4 | 256 | 24 Gated DeltaNet (16 QK / 32 V heads, dim 128) + 8 full | 262,144; YaRN ×4 to 1,010,000 | 248,320 (tied) |
| Qwen3-4B-Instruct-2507 | 4.02B | 36 | 2560 | 32 / 8 | 128 | dense | 262,144 | 151,936 |
| Qwen3-1.7B | 2.03B | 28 | 2048 | 16 / 8 | 128 | dense | 40,960 | 151,936 |
| gemma-4-E2B-it | 2.3B effective / 5.1B with PLE | 35 | 1536 | 8 / 1 | 256 sliding, 512 global | 28 sliding (window 512) + 7 global (idx 4, 9, …, 34). See note 1. | 131,072 | 262,144 (tied) + PLE 262,144 × 256 per layer |
| gemma-4-E4B-it | 4.5B effective / 8B total | 42 | 2560 | 8 / 2 | 256 / 512 | sliding 512 + global every 6th (idx 5, …, 41). See note 2. | 131,072 | 262,144 (tied) |
| **LFM3-1.7B** | 1,728,801,536 | 24 | 2048 | 16 / 4 | 128 | 13 short-conv (L_cache 7) + 5 sliding (window 256) + 6 full (idx 2, 6, 10, 14, 18, 22) | 262,144 | 128,000 |
| LFM2.5-2.6B | 2.70B | 30 | 2048 | 32 / 8 | 64 | 22 conv + 8 full | 131,072 | 128,000 |
| LFM2.5-1.2B-Instruct | 1.17B | 16 | 2048 | 32 / 8 | 64 | 10 conv + 6 full | 32,768 | 65,536 |
| granite-4.2-3b | 3.66B (untied) | 40 | 2560 | 40 / 8 | 64 | dense | 131,072 (card cites extension to 512K) | 100,352 |
| **MiniCPM5-2B** | 2,516,756,480 (1.98B non-embedding) | 42 | 2048 | 16 / 2 | 128 | dense, `LlamaForCausalLM` | 131,072 | 130,560 (untied) |
| MiniCPM5-1B | 1.08B | 24 | 1536 | – / 2 | 128 | dense | 131,072 | 130,560 |
| Aion-1.0-Instruct-2.3B | 2.3B | 28 | – | 24 / 8 | 128 | 21 sliding (window 2048) + 7 full | 32,768 | 200,029 |
| SmolLM3-3B | 3.08B | 36 | 2048 | 16 / 4 | 128 | dense; NoPE every 4th layer | 65,536 (YaRN to 128K) | 128,256 |
| Ministral-3-3B-Instruct-2512 | 3.85B (incl. vision) | 26 | 3072 | 32 / 8 | 128 | dense | 262,144 (YaRN from 16,384) | 131,072 |
| Phi-4-mini-instruct | 3.84B | 32 | 3072 | 24 / 8 | 128 | dense, LongRoPE | 131,072 | 200,064 |
| Falcon-H1-3B-Instruct | ~3B | 32 | – | – / 2 | 128 | parallel attention + Mamba2 (d_state 256) | – | – |
| granite-4.0-h-1b | ~1.5B | 40 | – | – | – | 36 Mamba2 + 4 attention | – | – |

"–" means I did not record the value.

Config notes:

1. Gemma-4-E2B: `num_kv_shared_layers = 20`, so only layers 0–14 hold their own KV: 12 sliding and 3 global (at 4, 9 and 14). `attention_k_eq_v = False` and `num_global_key_value_heads = None`, so global layers use 1 KV head with head_dim 512.
2. Gemma-4-E4B: `num_kv_shared_layers = 18`, so only layers 0–23 hold their own KV: 20 sliding and 4 global (at 5, 11, 17 and 23).

Source: each repo's `config.json` (Sources §S1). Gemma fields re-checked from the saved configs: `head_dim 256`, `global_head_dim 512`, `num_key_value_heads 1` (E2B) / `2` (E4B), `sliding_window 512`.

**Notes that matter for training a derivative:**

- Qwen3.5 small models are *unified vision-language* checkpoints. The text weights are what we fine-tune. GGUF conversions already put vision in a separate `mmproj` file, so text-only inference does not load it. Training needs the vision tower frozen or stripped.
- Gated DeltaNet layers need linear-attention kernels (flash-linear-attention) for efficient training. This is supported in Hugging Face transformers. Whether every fine-tuning framework supports it is not verified here (open question).
- MiniCPM5-2B is a standard Llama graph, which is the least friction for any trainer or runtime.

---

## 4. Native tool-call formats (from each `chat_template.jinja`)

| Model | Tool declaration | Tool call emitted | Tool result | Notes |
|---|---|---|---|---|
| Qwen3.5 (all sizes) | JSON schemas inside `<tools>…</tools>` in the system turn | `<tool_call>\n<function=NAME>\n<parameter=ARG>\nVALUE\n</parameter>\n</function>\n</tool_call>` | `<tool_response>…</tool_response>` in a user turn | XML "Qwen3-Coder" style. The template instructs: "Required parameters MUST be specified". |
| granite-4.2-3b | `<tools>` | same XML as Qwen3.5 (`<function=…><parameter=…>`) | `<tool_response>` | Card names the `qwen3_coder` parser. Template supports `defer_loading`. |
| LFM3-1.7B | `<tools>` | same XML as Qwen3.5 | `<tool_response>` | Template supports `defer_loading` + `tool_reference` (deferred tool lists), useful for large tool catalogues. |
| MiniCPM5-2B | `<tools>` | `<function name="NAME"><param name="ARG">VALUE</param></function>`; multi-line values in `<![CDATA[…]]>` | `<tool_response>` | Card recommends SGLang parser `minicpm5`. |
| Gemma 4 E2B/E4B | `<\|tool>declaration:…` | `<\|tool_call>call:NAME{…}<tool_call\|>` with string-quote token `<\|"\|>` | `<\|tool_response>…<tool_response\|>` | Custom token format; vLLM parser `gemma4` (per Nemotron-Bolt card). |

Implication: Qwen3.5, Granite 4.2 and LFM3 share one XML tool format, so tool-use training data and the Rust parser carry over between them. Whatever base is chosen, the app should **constrain decoding** of the tool-call block with a grammar. llama.cpp ships GBNF grammars and JSON-schema constraints (README links "GBNF grammars"). That makes malformed calls impossible, though it cannot prevent a wrong-but-well-formed call.

---

## 5. Licence analysis

### 5.1 Clause table

| Model(s) | Licence | (a) Commercial use | (b) Derivatives / fine-tunes | (c) Naming requirement | (d) Attribution | (e) Acceptable-use limits | (f) User / revenue caps | Verdict |
|---|---|---|---|---|---|---|---|---|
| Qwen3.5-0.8B/2B/4B, Qwen3-4B-2507, WePocketModel | Apache-2.0 ("Copyright 2026 Alibaba Cloud") | Yes | Yes, may distribute under own terms (§4) | **None**; §6 grants no trademark rights | §4(a)–(d): ship licence copy, mark modified files, keep notices, carry NOTICE | None in licence | None | **Allowed** |
| MiniCPM5-2B/1B | Apache-2.0 ("This repository and MiniCPM model weights are released under the Apache-2.0 License.") | Yes | Yes | None | Apache §4 | None | None | **Allowed** |
| granite-4.x | Apache-2.0 ("Fully open for commercial and research use.") | Yes | Yes | None | Apache §4 | None | None | **Allowed** |
| SmolLM3-3B, Ministral-3-3B | Apache-2.0 | Yes | Yes | None | Apache §4 | None | None | **Allowed** |
| Gemma 4 E2B/E4B | Card: "License: Apache 2.0" with link to ai.google.dev/gemma/docs/gemma_4_license. See note 1. | Yes (per card) | Yes (per card) | None (Apache) | Apache §4 | **[UNVERIFIED]**, note 1 | None | **Allowed, with an open question** |
| Nemotron-3.5-Bolt E2B/E4B | OpenMDW-1.1. See note 2. | Reported yes | Reported yes | **[UNVERIFIED]** | Reported: retain licence and notices | **[UNVERIFIED]** | **[UNVERIFIED]** | **Not shortlisted** (unverifiable text) |
| Aion-1.0-2.3B, Phi-4-mini | MIT | Yes | Yes | None | "The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software." | None | None | **Allowed** (not shortlisted on merit) |
| LFM3-1.7B, LFM2.5-* | LFM Open License v1.0 | **Only below the revenue threshold** | Yes, subject to §5 | None | Apache-like §4 | – | **≥ $10M annual revenue loses commercial rights** | **Allowed with material risk** |
| Llama 3.2 1B/3B | Llama 3.2 Community Licence | Yes | Yes | **Must start with "Llama"** | "Built with Llama" | AUP | > 700M MAU | **Disqualified** (naming) |
| EXAONE-4.0-1.2B | EXAONE AI Model License 1.2-NC | **No** | Research only | **Must start with "EXAONE"** | – | – | – | **Disqualified** |
| Hammer2.1-3b | Qwen RESEARCH LICENSE | **No** | Non-commercial only | – | – | – | – | **Disqualified** |
| Arch-Function-3B | Katanemo Community License (DigitalOcean) | **Separate commercial licence required** | – | **Must start with "DigitalOcean"** | "Built with DigitalOcean" | DigitalOcean AUP | – | **Disqualified** |
| xLAM-2-1b/3b | CC-BY-NC-4.0 | **No** | NC only | – | Yes | – | – | **Disqualified** |
| Falcon-H1-3B | Falcon LLM licence | **[UNVERIFIED]**, terms not fetched | – | – | – | – | – | Not assessed |

Notes:

1. **Gemma 4 licence.** The licence page was unreachable from this sandbox. A Google Open Source Blog post, found by web search, says Gemma 4 is the first Gemma release under OSI Apache 2.0. Its title is "Gemma 4: Expanding the Gemmaverse with Apache 2.0" (opensource.googleblog.com/2026/03/…); I did not fetch it directly. Whether Google's Gemma Prohibited Use Policy still applies to Gemma 4 is **[UNVERIFIED]**.
2. **OpenMDW-1.1.** The licence text was unreachable: openmdw.ai blocked, and the GitHub repo is not enabled for this session. Secondary sources (OSI license-review threads, Aug 2026) describe it as permissive: retain the licence and notices, no copyleft. The Nemotron card says use of the Gemma 4 base is governed by Apache 2.0.

### 5.2 Verbatim clauses

**Apache-2.0** (from `Qwen/Qwen3.5-4B/LICENSE`, the same text as the other Apache models):

> §4 "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices …; and (d) If the Work includes a "NOTICE" text file …"

> §6 "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."

Reading: a fine-tune may carry any product name. It must ship the Apache licence and keep the copyright notices. It must not use "Qwen", "Gemma" or "MiniCPM" as a brand. Honest disclosure of the base in the model card and about-box ("fine-tuned from Qwen3.5-2B, Apache-2.0") is both compliant and consistent with the owner's rule against just renaming an open model.

**LFM Open License v1.0** (`LiquidAI/LFM3-1.7B/LICENSE`):

> ""Threshold" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."

> §5 "(a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold."
> "(b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement."

> §11 "This License will terminate automatically and immediately if You fail to comply with any of its terms and conditions. Upon termination, You must cease all use of the Work and any Derivative Works and delete all copies in Your possession."

**Llama 3.2 Community License** (raw.githubusercontent.com/meta-llama/llama-models/main/models/llama3_2/LICENSE):

> "… (B) prominently display “Built with Llama” on a related website, user interface, blogpost, about page, or product documentation. If you use the Llama Materials or any outputs or results of the Llama Materials to create, train, fine tune, or otherwise improve an AI model, which is distributed or made available, you shall also include “Llama” at the beginning of any such AI model name."

> "… is greater than 700 million monthly active users in the preceding calendar month, you must request a license from Meta …"

The naming clause conflicts with the chosen model name, so Llama is **disqualified**.

**EXAONE-4.0-1.2B**:

> "If the Model is modified, the modified Model must include "EXAONE" at the beginning of its name."

> "3.1 Commercial Use: The Licensee is expressly prohibited from using the Model, Derivatives, or Output for any commercial purposes, including but not limited to, developing or deploying products, services, or applications that generate revenue, whether directly or indirectly."

**Hammer2.1-3b** (Qwen RESEARCH LICENSE):

> "… to use, reproduce, distribute, copy, create derivative works of, and make modifications to the Materials FOR NON-COMMERCIAL PURPOSES ONLY."

**Arch-Function-3B** (Katanemo Community License):

> "If you use the Katanemo Materials or any outputs or results of the Katanemo Materials to create, train, fine tune, or otherwise improve any AI model, which is distributed or made available, you shall also include “DigitalOcean” at the beginning of any such AI model name."

> "4. ADDITIONAL COMMERCIAL TERMS — If you use, reproduce, modify, distribute, and create derivative works from the Katanemo Materials for commercial purposes, you must obtain a separate commercial license from DigitalOcean …"

---

## 6. Published benchmark scores

### 6.1 Third-party, same harness: NVIDIA NeMo Gym (Nemotron-3.5-Bolt cards)

These are the most comparable numbers available, because one party ran all models the same way. The card states: "Accuracy numbers are measured by NVIDIA under a consistent harness (NeMo Gym); they may differ from vendors' self-reported numbers." Reasoning mode is on except for RULER.

**2B class** (BF16 → Q4_K_M):

| Benchmark | Qwen3.5-2B | Gemma-4-E2B | Bolt-E2B (BF16) |
|---|---|---|---|
| BFCL-v3 | 65.33 → 56.41 | 60.33 → 59.74 | 62.69 |
| Tau2 | **61.48 → 35.85** | 27.78 → 25.42 | 31.27 |
| When2Call multi-turn | 39.21 → 40.25 | 61.29 → 61.38 | 61.50 |
| RULER 64K | **90.65 → 92.02** | 79.25 → 77.92 | 80.57 |
| LongBench v2 (48K) | 32.12 → 28.64 | 40.89 → 37.25 | – |
| IFBench | 41.75 → 46.04 | 37.50 → 35.88 | 49.08 |

**4B class** (BF16 → Q4_K_M):

| Benchmark | Qwen3.5-4B | Gemma-4-E4B | Bolt-E4B (BF16) |
|---|---|---|---|
| BFCL-v3 | **70.95 → 70.56** | 66.39 → 65.03 | 68.51 |
| Tau2 | **75.06 → 61.74** | 38.50 → 38.72 | 55.10 |
| When2Call multi-turn | 37.85 → 42.88 | 62.90 → 61.12 | – |
| ToolSandbox | 69.54 → 74.51 | – | – |
| RULER 64K | **95.15 → 95.37** | 86.55 → 86.14 | – |
| LongBench v2 (48K) | **59.93 → 58.28** | 49.34 → 45.70 | – |
| IFBench | 58.91 → 66.67 | – | – |
| RelyToolBench | 43.35 → 38.34 | 61.60 → 67.15 | – |

Takeaways:

- Qwen3.5 leads on agentic (Tau2), BFCL and long context.
- Gemma 4 leads on *When2Call* (knowing when **not** to call a tool) and RelyToolBench, and barely degrades at Q4.
- Qwen3.5-2B is **quantization-sensitive** on multi-turn agentic tasks: Tau2 −25.6 points at Q4_K_M. Q5/Q6 or QAT must be evaluated before choosing a shipping quant.
- Some Q4 numbers go *up* (IFBench, When2Call). That reflects run-to-run noise in small benchmarks, so treat differences under about 3 points as noise.

### 6.2 Vendor-reported comparisons

**LFM3-1.7B card** (LiquidAI ran every column; vLLM BF16, full context, temperature 0.6):

| Benchmark | LFM3-1.7B | LFM2.5-2.6B | MiniCPM5-2B | Gemma4-E4B | Qwen3.5-4B | Qwen3.5-9B |
|---|---|---|---|---|---|---|
| BFCL V4 (greedy) | **71.39** | 55.89 | 62.65 | 48.25 | 55.12 | 62.83 |
| ToolSandbox | **80.36** | 78.04 | 68.16 | 69.27 | 75.40 | 76.41 |
| τ³-bench avg | 68.01 | 56.77 | **69.44** | 33.53 | 65.98 | 67.11 |
| MCP-Atlas | 32.57 | 16.45 | 26.38 | 6.19 | 41.37 | **42.67** |
| IFEval | **96.66** | 95.39 | 87.83 | 90.02 | 92.52 | 92.08 |
| IFBench | **73.03** | 60.48 | 62.08 | 44.56 | 38.16 | 48.84 |
| RULER 128K | 65.56 | 1.15 | 37.96 | 18.82 | 84.63 | **87.11** |
| AA-LCR | 52.83 | 6.00 | 49.34 | 39.33 | 52.67 | **62.00** |

The LFM3 card also reports agent scores of LiveClaw 45.60 and WebArena-Verified 38.42. It cautions: "not recommended for agentic coding or complex multi-step reasoning due to its small size."

**MiniCPM5-2B card** (OpenBMB ran every column):

| Benchmark | MiniCPM5-2B | LFM2.5-2.6B | Qwen3.5-2B | Gemma-4-E2B | Qwen3.5-4B | granite-4.2-3B |
|---|---|---|---|---|---|---|
| BFCL v4 | **66.6** | 61.1 | 43.6 | 36.6 | 56.8 | 52.2 |
| IFEval | 86.7 | 93.4 | 77.5 | 31.4 | 90.2 | **93.7** |
| LongBench v2 | 43.7 | 30.3 | 24.9 | 33.2 | **47.3** | 36.0 |
| NoLiMa | **68.1** | – | – | – | 43.5 | – |
| τ²-Telecom | 97.1 | – | – | – | – | – |

Gemma-4-E2B's IFEval of 31.4 in this table is implausibly low, given that Gemma 4 E4B scores 90.02 on LiquidAI's card. This looks like a harness or template mismatch, which is a reminder that cross-vendor tables are unreliable.

**Qwen3.5 cards** (self-reported; Qwen3.5-4B defaults to thinking mode, Qwen3.5-2B to non-thinking):

| Model | IFEval | IFBench | LongBench v2 | AA-LCR | BFCL-V4 | TAU2 | MMLU-Pro | GPQA-D |
|---|---|---|---|---|---|---|---|---|
| Qwen3.5-4B (thinking) | 89.8 | 59.2 | 50.0 | 57.0 | 50.3 | 79.9 | 79.1 | 76.2 |
| Qwen3.5-2B (thinking) | 78.6 | – | 38.7 | – | 43.6 | 48.8 | – | – |
| Qwen3.5-2B (non-thinking) | 61.2 | – | – | – | – | – | – | – |
| Qwen3-4B-2507 (same table) | 83.4 (non-thinking) / 87.4 (thinking) | – | – | – | 39.9 | 43.2 | – | – |

From the Qwen3-4B-Instruct-2507 card itself: BFCL-v3 61.9, IFEval 83.4, TAU2-Retail 40.4.

**Other cards:**

- **granite-4.2-3b** (NeMo Evaluator): τ³-bench 50.99 (average 45.78), BFCL v4 52.41, IFBench 74.33, RULER 64K 67.52, RULER 128K 55.30, AIME25 78.33, MMLU-Pro 67.84. The card says "Use temperature=1.0 and top_p=0.95".
- **Gemma 4 card** (E2B / E4B): Tau2 avg-of-3 24.5% / 42.2%, MRCR v2 8-needle 128k 19.1% / 25.4%, MMLU-Pro 60.0 / 69.4. No BFCL or IFEval reported.
- **SmolLM3-3B:** IFEval 76.7, RULER 64k 67.85, RULER 128k 61.03.
- **Aion-1.0-2.3B:** IFEval 83.90, IFBench 32.00, MMLU-Pro 33.35. No tool benchmarks reported.
- **LFM2.5-2.6B:** BFCL v4 56.88.

**Benchmarks requested but not found for these models:** ACEBench, NexusRaven and HELMET. No small-model card I read reports them. When2Call is reported only by NVIDIA (above). These are gaps to fill in our own evaluation.

---

## 7. GGUF availability and llama.cpp / Rust runtime support

### 7.1 llama.cpp architecture support (master `src/llama-arch.cpp`)

The registry contains:

- `qwen35` and `qwen35moe`
- `gemma4`, `gemma4-assistant` and `gemma3n`
- `lfm2`, `lfm2moe` and `lfm3`
- `granite`, `granitehybrid` and `granite_swa`
- `minicpm`, `minicpm3` and `minicpm5_moe`
- `smollm3`, `mistral3`, `phi3`, `falcon-h1`, `exaone4`, `olmo2`, `nemotron_h` and `llama`

MiniCPM5-2B dense loads as plain `llama`.

llama.cpp `docs/models.md` documents splitting the Gemma 4 per-layer-embedding table into a separate file (`--no-ple`, `--ple-only`, `--shard`). It notes that "a PLE file be shared across quants and releases".

### 7.2 GGUF files (sizes from the Hugging Face API tree listings)

| Model | Official GGUF? | Q4_0 | **Q4_K_M** | Q5_K_M | Q6_K | Q8_0 | Notes |
|---|---|---|---|---|---|---|---|
| Qwen3.5-0.8B | ggml-org / unsloth | 0.507 GB | 0.533 GB | 0.590 | 0.639 | 0.812 | vision in a separate mmproj |
| **Qwen3.5-2B** | unsloth (also ggml-org, lmstudio) | 1.215 | **1.281** | 1.435 | 1.575 | 2.012 | mmproj BF16 0.671 GB (optional) |
| **Qwen3.5-4B** | ggml-org (Q4_K_M 3.032, Q8 4.482) / unsloth | 2.583 | **2.741** (unsloth) | 3.144 | 3.526 | 4.482 | ggml-org also ships `mtp-Qwen3.5-4B-Q4_0.gguf` 0.436 GB (multi-token-prediction head for speculative decoding) |
| **MiniCPM5-2B** | **openbmb official** | – | **1.561** | – | – | 2.680 | F16 5.039 GB |
| **LFM3-1.7B** | **LiquidAI official** | QAD-Q4_0 1.050 | **1.100** | 1.259 | 1.428 | 1.846 | needs llama.cpp ≥ b12088 |
| gemma-4-E2B-it | **google official QAT** `gemma-4-E2B-it-qat-q4_0-gguf` 3.350 GB; ggml-org Q4_0 2.841 | 2.841–3.041 | 3.107 (unsloth) | 3.356 | 4.502 | 4.967–5.048 | includes the PLE table; mmproj 0.987 GB |
| gemma-4-E4B-it | unsloth | 4.836 | 4.977 | 5.482 | 7.075 | 8.193 | includes PLE |
| granite-4.2-3b | **IBM official** | 2.129 | **2.244** | 2.614 | 3.006 | 3.893 | – |

### 7.3 Rust-side runtimes

- **`llama-cpp-2`** (utilityai/llama-cpp-rs) is close to the raw bindings and tracks llama.cpp. Its README says the project "was created with the explict goal of staying as up to date as possible with llama.cpp". crates.io shows version 0.1.161, updated 2026-11-03. Every architecture llama.cpp supports is available through it, including `qwen35`, `lfm3` and `gemma4`, provided the vendored llama.cpp is new enough. **This is the most practical Rust path.**
- **mistral.rs** (pure Rust). Its README "Latest" section lists the LFM3 family (with GGUF) and Gemma 4. I did not find Qwen3.5 small or MiniCPM5 named in the README. Its supported-models page did not download (14 bytes returned), so support for the other models is **[UNVERIFIED]**.
- **candle.** Its README lists older families (Qwen1.5/Qwen3-MoE, Gemma 1/2, Phi 1–3). There is no mention of Qwen3.5, Gemma 4, LFM3 or MiniCPM5, so these newer architectures would need custom work. MiniCPM5 is the exception: as a plain Llama graph it should run on candle's `llama` and quantized-llama paths (**[UNVERIFIED]** for its tokenizer).

---

## 8. CPU speed: evidence and estimates

### 8.1 Measured data points (sparse)

| Source | Hardware | Model / quant | Prompt processing (pp) | Token generation (tg) | Status |
|---|---|---|---|---|---|
| ik_llama.cpp discussion #164 (mainline llama.cpp numbers) | Ryzen 9 7950X, 16 cores, DDR5 | 8B Q4_0 | pp512 153.52 t/s | tg128 11.23 t/s | primary (GitHub) |
| same | same | 8B Q4_K_S | 108.40 | 9.57 | primary |
| same | M2 Max | 8B Q4_0 | 114.63 | 23.89 | primary |
| LFM2.5-1.2B card | Galaxy S25 CPU, llama.cpp Q4_0 | LFM2.5-1.2B (Qwen3-1.7B) | 335 (181) | 70 (40) | vendor |
| LFM2.5-2.6B card | "AMD Ryzen CPU" | LFM2.5-2.6B | – | 113 t/s ("in under 2.5 GB") | vendor; CPU model unspecified |
| b4ph/qwen3-4b-lowram-bench README | 16-core AVX-512 | Qwen3-4B Q4_K_M | pp512 2064.8 | tg128 6.50 | **excluded**: pp implies about 16 TFLOPS and tg is far below bandwidth limits, so it is internally inconsistent |
| deemwar llama-cpu-benchmarks (seen only in a search snippet; host blocked) | Xeon E-2176G, AVX2 | ~4B Q4_K_M | ~31 t/s | ~8.6 t/s | **[UNVERIFIED]** |
| LFM3-1.7B card | three devices, Q4_0, GPU offload, llama.cpp b11744 | LFM3 vs others | "prefills at least 2.5x faster and decodes at least 1.8x faster than every compared model" at 32K | – | vendor; not CPU-only |

There is **no independent measurement of any shortlisted model on a 4-core, 8 GB x86 laptop.** That is the first thing to measure (§11).

### 8.2 Decode (token generation) estimate [ESTIMATE]

On CPU, decode is memory-bandwidth bound. Each generated token reads all weights once, plus the KV of the attention layers, so:

> tokens/s ≈ B_eff ÷ (W + KV_read)

Bandwidth assumptions:

- A cheap 8 GB laptop is often **single-channel** DDR4-2666/3200 (21–26 GB/s peak). llama.cpp typically achieves about 55–65% of peak, so **B_eff ≈ 12–15 GB/s**.
- Dual-channel DDR4-3200 (51.2 GB/s peak) gives **B_eff ≈ 25–30 GB/s**.

The Xeon datapoint above (8.6 t/s × ~2.5 GB ≈ 21.5 GB/s) is consistent with this model.

| Model (Q4_K_M) | W (GB) | tg at short ctx, B_eff 12–15 GB/s | tg at short ctx, B_eff 25–30 GB/s | tg at 32k ctx (fp16 KV read added), B_eff 25–30 GB/s |
|---|---|---|---|---|
| LFM3-1.7B | 1.100 | 11–14 | 23–27 | 25–30 ÷ (1.10 + 0.40) = 17–20 |
| **Qwen3.5-2B** | 1.281 | 9–12 | 20–23 | 25–30 ÷ (1.28 + 0.40) = 15–18 |
| **MiniCPM5-2B** | 1.561 | 8–10 | 16–19 | 25–30 ÷ (1.56 + 1.41) = 8–10 |
| Gemma-4-E2B | ~1.7 core (PLE rows are sparse reads) | 7–9 | 15–18 | – |
| **Qwen3.5-4B** | 2.741 | 4–5 | 9–11 | 25–30 ÷ (2.74 + 1.07) = 7–8 |

KV_read at 32k uses the fp16 KV size from §9 in GB.

Apple Silicon M1/M2 8 GB (68–100 GB/s unified memory, Metal): roughly 3–5× the dual-channel x86 figures, for example about 40–60 t/s for Qwen3.5-2B Q4_K_M. **[ESTIMATE; not measured here]**

### 8.3 Prefill (prompt processing) estimate [ESTIMATE]

Prefill is compute-bound. The cost is about 2 FLOPs per non-embedding weight per token, plus attention.

**Peak compute:**

- A 4-core AVX2 laptop at about 2.5–3 GHz sustained has roughly 300–400 GFLOPS fp32 peak. llama.cpp Q4 GEMM on such CPUs realistically reaches **150–250 GFLOPS**.
- This is consistent with scaling down the 7950X datapoint: 153 t/s × ~16 GFLOP/token ≈ 2.4 TFLOPS on 16 Zen4 cores with AVX-512. Divided by 4 for core count, about 1.5 for clock and about 1.5 for AVX2, that gives roughly 270 GFLOPS.

**Weight FLOPs per token** = 2 × text non-embedding parameters:

- **Qwen3.5-2B ≈ 2.9 GFLOP**: 2.27B total − 0.51B embedding (248,320 × 2048) − ~0.33B vision (mmproj BF16 0.671 GB ÷ 2) ≈ 1.43B.
- **Qwen3.5-4B ≈ 7.4 GFLOP**: 4.66 − 0.64 − 0.34 ≈ 3.69B.
- **MiniCPM5-2B = 4.0 GFLOP**: 1.98B non-embedding, from the card.
- **LFM3-1.7B ≈ 2.9 GFLOP**: 1.73 − 0.26.
- **Gemma-4-E2B ≈ 3.8 GFLOP**: about 1.9B effective non-embedding; an estimate.

**Attention FLOPs per token** at mean position p = 4 × p × (Q-heads × head_dim) × (number of layers that compute full attention). For a 32k prompt, p = 16,384 on average:

| Model | Full-attention compute per layer (heads × dim) | Layers | Attention GFLOP/token at p = 16k | Weight GFLOP/token | Slowdown 32k vs short |
|---|---|---|---|---|---|
| Qwen3.5-2B | 8 × 256 = 2048 | 6 | 4 × 16384 × 2048 × 6 = **0.81** | 2.9 | ×1.28 |
| LFM3-1.7B | 16 × 128 = 2048 | 6 | **0.81** (+ negligible sliding-256) | 2.9 | ×1.28 |
| Gemma-4-E2B | 8 × 512 = 4096 | 7 | **1.88** (+ 0.12 sliding) | 3.8 | ×1.53 |
| Qwen3.5-4B | 16 × 256 = 4096 | 8 | **2.15** | 7.4 | ×1.29 |
| MiniCPM5-2B | 16 × 128 = 2048 | 42 | **5.64** | 4.0 | **×2.41** |
| granite-4.2-3b | 40 × 64 = 2560 | 40 | **6.71** | ~6.3 (3.66B − 0.51B untied embedding) | ×2.1 |

DeltaNet state updates cost about 4 × heads × 128 × 128 per layer per token, roughly 19 MFLOP for Qwen3.5-2B, which is negligible. CPU attention kernels are also less efficient than GEMM, so the real penalty for dense models is larger than shown.

**Resulting prefill on the worst-case 4-core x86** (150–250 GFLOPS effective):

| Model | Short-context pp (t/s) | 32k-prompt pp (t/s) | Time to ingest 8k tokens | Time to ingest 32k tokens |
|---|---|---|---|---|
| Qwen3.5-2B | 52–86 | 40–67 | 1.6–2.6 min | 8–14 min |
| LFM3-1.7B | 52–86 | 40–67 | 1.6–2.6 min | 8–14 min |
| MiniCPM5-2B | 38–63 | 16–26 | 2.5–4 min | 21–34 min |
| Qwen3.5-4B | 20–34 | 16–26 | 4–7 min | 21–34 min |

**Conclusion:** on the worst-case device, long context is *possible* in memory, but reading it is slow, so long prompts must be avoided at runtime:

- Keep the system prompt and tool schemas short.
- Cache their KV once (llama.cpp can save and restore sequence state).
- Feed only retrieved snippets and query results, at most about 2–4k tokens per turn.

Hybrid models (Qwen3.5, LFM3) degrade far more gently with context than dense MiniCPM5 or Granite.

---

## 9. KV-cache memory and total RAM for the shortlist

### 9.1 Formula

KV bytes = 2 (K and V) × (layers holding their own full-length KV) × KV heads × head_dim × bytes per element × tokens, plus fixed sliding-window and recurrent state.

- fp16: 2 bytes per element.
- q8_0: 34 bytes per 32 elements = 1.0625 bytes per element, a ratio of **0.53125×** fp16.
- GiB = 1024³ bytes.

### 9.2 Per-token KV

- **Qwen3.5-2B:** 2 × 6 × 2 × 256 × 2 = **12,288 B/token**. Recurrent DeltaNet state is fixed per sequence: 18 layers × 16 heads × 128 × 128 × 4 B (fp32) ≈ 18.9 MB, plus conv state ≈ 1.3 MB, about **20 MB** in total [ESTIMATE: assumes fp32 state as in llama.cpp's recurrent cache].
- **Qwen3.5-4B:** 2 × 8 × 4 × 256 × 2 = **32,768 B/token**. Recurrent state: 24 × 32 × 128 × 128 × 4 ≈ 50 MB, plus conv, about **53 MB** [ESTIMATE].
- **MiniCPM5-2B:** 2 × 42 × 2 × 128 × 2 = **43,008 B/token**. No fixed state.
- Reference models:
  - LFM3-1.7B: 2 × 6 × 4 × 128 × 2 = **12,288 B/token**, plus 5 sliding layers × window 256 = 2 × 5 × 4 × 128 × 2 × 256 = 2.6 MB, plus conv state about 0.6 MB.
  - Gemma-4-E2B: 2 × 3 × 1 × 512 × 2 = **6,144 B/token** for the 3 global layers that own KV, plus 12 sliding layers × 512 window = 2 × 12 × 1 × 256 × 2 × 512 = 6.3 MB. This assumes the runtime honours `num_kv_shared_layers`, as llama.cpp does for Gemma 3n/4 [UNVERIFIED for the Gemma 4 path].
  - granite-4.2-3b: 2 × 40 × 8 × 64 × 2 = **81,920 B/token**.
  - Qwen3-4B-2507: 2 × 36 × 8 × 128 × 2 = **147,456 B/token**.

### 9.3 KV at 8k, 32k and 128k (8,192 / 32,768 / 131,072 tokens; GiB)

| Model | B/token (fp16) | 8k fp16 | 8k q8_0 | 32k fp16 | 32k q8_0 | 128k fp16 | 128k q8_0 |
|---|---|---|---|---|---|---|---|
| **Qwen3.5-2B** | 12,288 | **0.094** | 0.050 | **0.375** | 0.199 | **1.500** | 0.797 |
| **Qwen3.5-4B** | 32,768 | **0.250** | 0.133 | **1.000** | 0.531 | **4.000** | 2.125 |
| **MiniCPM5-2B** | 43,008 | **0.328** | 0.174 | **1.312** | 0.697 | **5.250** | 2.789 |
| LFM3-1.7B | 12,288 (+2.6 MB) | 0.096 | 0.051 | 0.377 | 0.201 | 1.502 | 0.798 |
| Gemma-4-E2B | 6,144 (+6.3 MB) | 0.053 | 0.028 | 0.193 | 0.103 | 0.756 | 0.402 |
| Gemma-4-E4B | 16,384 (+21 MB) | 0.145 | 0.077 | 0.520 | 0.276 | 2.020 | 1.073 |
| granite-4.2-3b | 81,920 | 0.625 | 0.332 | 2.500 | 1.328 | 10.000 | 5.312 |
| Qwen3-4B-2507 (dense reference) | 147,456 | 1.125 | 0.598 | 4.500 | 2.391 | 18.000 | 9.562 |

Example for Qwen3.5-2B at 128k fp16: 12,288 × 131,072 = 1,610,612,736 B = 1.500 GiB. At q8_0: × 0.53125 = 0.797 GiB.

Runtime notes:

- In llama.cpp, a quantized **V** cache requires flash attention to be enabled. Flash attention also avoids the n_ctx-sized attention-score buffer. Without it, 8 heads × 512 ubatch × 32,768 × 4 B = 512 MiB extra for Qwen3.5-2B at 32k. This is well known about llama.cpp but **not re-verified in this session**.
- q8_0 KV is normally near-lossless, but on hybrid models with few attention layers each layer matters more. Check quality with the long-context eval before shipping it.

### 9.4 Total RAM at Q4_K_M weights [ESTIMATE]

Total = GGUF file (weights mmapped and resident) + KV + recurrent state + compute and runtime buffers. The buffers are taken as **~0.4 GB** with flash attention, ubatch 512 and last-token logits only. The large Qwen vocabulary (248k) adds about 1 MB per logits row, which is negligible in this mode.

| Model | Weights | 8k fp16 KV | 8k q8 KV | 32k fp16 KV | 32k q8 KV | 128k fp16 KV | 128k q8 KV |
|---|---|---|---|---|---|---|---|
| **Qwen3.5-2B** (1.281 GB + 0.02 GB state) | 1.28 GB | **1.80** | 1.75 | **2.10** | 1.91 | **3.31** | 2.56 |
| Qwen3.5-2B at **Q6_K** (1.575 GB; see §6.1) | 1.58 GB | 2.09 | 2.04 | 2.40 | 2.21 | 3.61 | 2.85 |
| **Qwen3.5-4B** (2.741 GB + 0.05 GB state) | 2.74 GB | **3.46** | 3.33 | **4.26** | 3.76 | **7.49** | 5.47 |
| **MiniCPM5-2B** (1.561 GB) | 1.56 GB | **2.31** | 2.15 | **3.37** | 2.71 | **7.60** | 4.96 |
| LFM3-1.7B (1.100 GB) | 1.10 GB | 1.60 | 1.56 | 1.91 | 1.72 | 3.11 | 2.36 |
| Gemma-4-E2B (3.107 GB incl. PLE) | 3.11 GB | 3.56 | 3.54 | 3.71 | 3.62 | 4.32 | 3.94 |
| Gemma-4-E2B with PLE split off and mostly paged out (~1.7 GB resident) [ESTIMATE] | ~1.7 GB | ~2.2 | ~2.1 | ~2.3 | ~2.2 | ~2.9 | ~2.5 |

All totals are in GB. They use 1 GiB ≈ 1.074 GB for the KV terms; for example, Qwen3.5-2B at 32k fp16 = 1.281 + 0.02 + 0.375 × 1.074 + 0.4 = 2.10 GB.

**8 GB budget check.** Windows 11 typically uses about 3–4 GB at idle, and the Tauri app with WebView2 uses about 0.3–0.6 GB [ESTIMATE; not measured here]. That leaves roughly **2.5–3.5 GB** for the model on the worst-case x86 box.

- **Qwen3.5-2B fits at 32k with fp16 KV (2.1 GB), and at 128k with q8_0 KV (2.6 GB).** Prefill time (§8.3), not RAM, is what limits it.
- **MiniCPM5-2B fits at 8k–32k with q8 KV only; 128k does not fit.**
- **Qwen3.5-4B does not fit safely beside Windows on 8 GB.** It is the larger tier for 16 GB machines.
- On an **8 GB Mac**, Metal can only wire part of unified memory. The commonly cited working-set limit is about 5.3 GB on 8 GB machines, but this is **[UNVERIFIED]** here. Qwen3.5-4B at 8k (3.5 GB) is feasible there, but leaves little room for the OS and app.

---

## 10. Scoring the candidates against the brief

Weights reflect the owner's brief: tool calls first, then long context and data, then cheap hardware. Licence is a gate.

| Candidate | Licence gate | Tool use (evidence) | Long context (evidence) | 8 GB fit (RAM / prefill) | Runtime / tooling | Trainability | Overall |
|---|---|---|---|---|---|---|---|
| **Qwen3.5-2B** | Pass (Apache) | Good at BF16 (BFCL-v3 65.3 third-party); weak after Q4 on Tau2 | **Best at 2B** (RULER 64K 90–92 third-party) | **Best** (12 KiB/token; 2.1 GB at 32k) | llama.cpp qwen35, unsloth/ggml-org GGUF, MLX | Hybrid DeltaNet + VL wrapper: moderate friction | **1st (default)** |
| **Qwen3.5-4B** | Pass | **Best ≤ 4B** (BFCL-v3 70.6 and Tau2 61.7 at Q4) | **Best ≤ 4B** (RULER 64K 95.4, LongBench v2 58.3 at Q4) | Too big for 8 GB x86; fine at 16 GB | same | same | **2nd (larger tier)** |
| **MiniCPM5-2B** | Pass | **Strong** (self BFCL v4 66.6; LFM-measured 62.65 and τ³ 69.44) | Mixed (self LongBench v2 43.7; LFM-measured RULER 128K 37.96) | Heavy KV (42 KiB/token); dense prefill slows ×2.4 at 32k | **Best** (plain Llama; every runtime) | **Easiest** | **3rd (challenger)** |
| LFM3-1.7B | **Conditional** (≥ $10M revenue, auto-termination) | **Best vendor-reported** (BFCL V4 71.4, ToolSandbox 80.4) | Good (RULER 128K 65.6) | **Best** (1.1 GB; 12 KiB/token) | llama.cpp ≥ b12088, mistral.rs, official GGUF/MLX/ONNX | New architecture | Reference / contingency |
| Gemma-4-E2B | Pass (Apache; AUP question open) | Weak Tau2 (27.8), but best When2Call (61.3) and robust at Q4 | Moderate (RULER 64K 79) | PLE makes the file 3.1 GB unless split | llama.cpp gemma4, official QAT GGUF | PLE + KV sharing: unusual | Not shortlisted |
| granite-4.2-3b | Pass | Middling (BFCL v4 52.4) | Middling (RULER 128K 55.3) | Heavy KV (80 KiB/token) | official GGUF | dense, easy | Not shortlisted |
| SmolLM3-3B, Ministral-3-3B, Phi-4-mini, Aion | Pass | No small-model tool scores found or weak | – | dense KV | supported | easy | Not shortlisted |

---

## 11. Risks

1. **Quantization sensitivity (Qwen3.5-2B).** Third-party Tau2 drops from 61.48 to 35.85 at Q4_K_M, and BFCL from 65.33 to 56.41. A Q4 default could undo fine-tuning gains. Mitigations: ship Q5_K_M/Q6_K (1.44/1.58 GB), use quantization-aware fine-tuning, and evaluate the shipped GGUF rather than BF16.
2. **Vendor-reported numbers disagree.** For example, MiniCPM's table gives Gemma-4-E2B an IFEval of 31.4, while LiquidAI's gives Gemma-4-E4B 90.02. Rankings must come from our own harness, run on the actual quantized files and the app's real tool set.
3. **CPU prefill speed** on the worst-case device makes long-context features slow (minutes for 32k). The product design must rely on retrieval and tool-mediated data access.
4. **Rust runtime maturity for hybrid architectures.** `qwen35` (DeltaNet) and `lfm3` are recent llama.cpp additions; LFM3 needs ≥ b12088. CPU kernels for DeltaNet may be less tuned than dense attention. Pure-Rust engines (candle) lack these architectures.
5. **Licence drift / unverifiable terms.** The Gemma 4 licence page and the OpenMDW text could not be fetched. LFM's revenue cap and auto-termination make it a poor long-term base.
6. **VL checkpoint overhead.** Qwen3.5 small models are vision-language. Text-only fine-tuning must freeze or drop the vision tower, and the published parameter counts include it.
7. **"Can't make mistakes" is not achievable by base choice.** Constrained decoding removes *format* errors only. Semantic correctness needs tool-side validation, confirmation for destructive actions, and an evaluation gate.
8. **Thinking mode vs latency.** Qwen3.5-4B scores are reported in thinking mode, which multiplies output tokens on a 4–10 t/s CPU. The default must be evaluated in the mode it will ship in.

---

## 12. Open questions / what to measure next

1. Measure `llama-bench` pp512, pp8192 and tg128 for Qwen3.5-2B (Q4_K_M, Q6_K), MiniCPM5-2B, LFM3-1.7B and Qwen3.5-4B on a real 4-core, 8 GB, single-channel x86 laptop (Windows and Linux) and an 8 GB M1/M2 Mac. No independent data exists.
2. Measure quality at each candidate quant (Q4_K_M, Q5_K_M, Q6_K, QAT if available) on BFCL v4, τ²/τ³, When2Call and RULER/HELMET, using our harness.
3. Obtain the Gemma 4 licence page text and confirm whether the Gemma Prohibited Use Policy still applies.
4. Obtain the OpenMDW-1.1 text, which is needed only if Nemotron-Bolt is reconsidered.
5. Confirm the cleanest way to fine-tune Qwen3.5-2B text-only (drop vs freeze vision) and framework support for Gated DeltaNet training: transformers + flash-linear-attention, unsloth, axolotl.
6. Check whether `llama-cpp-2` (0.1.161) vendors a llama.cpp new enough for `qwen35` (and `lfm3` ≥ b12088), and how its tool-call or grammar API maps to each format.
7. Check whether the llama.cpp `qwen35` path supports quantized KV and state save/restore for prompt caching with recurrent layers. Recurrent state cannot be partially rolled back the way KV can, which affects prefix reuse and speculative decoding.
8. Check whether the Qwen3.5 MTP heads (ggml-org ships `mtp-*.gguf`) give a usable decode speed-up on CPU.
9. The requested ACEBench, NexusRaven and HELMET scores do not exist for any of these models; run them in-house.

---

## Sources

**S1. Model cards, configs, chat templates and licences** (Hugging Face; each read at `/raw/main/README.md`, `/raw/main/config.json`, `/raw/main/chat_template.jinja` or `tokenizer_config.json`, and `/raw/main/LICENSE` where present):

- https://huggingface.co/Qwen/Qwen3.5-2B
- https://huggingface.co/Qwen/Qwen3.5-4B (and /blob/main/LICENSE)
- https://huggingface.co/Qwen/Qwen3.5-0.8B
- https://huggingface.co/Qwen/Qwen3.5-4B-Base
- https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507
- https://huggingface.co/Qwen/Qwen3-1.7B
- https://huggingface.co/google/gemma-4-E2B-it
- https://huggingface.co/google/gemma-4-E4B-it
- https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf
- https://huggingface.co/LiquidAI/LFM3-1.7B (and /raw/main/LICENSE)
- https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF
- https://huggingface.co/LiquidAI/LFM2.5-2.6B
- https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct
- https://huggingface.co/openbmb/MiniCPM5-2B
- https://huggingface.co/openbmb/MiniCPM5-2B-GGUF
- https://huggingface.co/openbmb/MiniCPM5-1B
- https://huggingface.co/ibm-granite/granite-4.2-3b
- https://huggingface.co/ibm-granite/granite-4.2-3b-GGUF
- https://huggingface.co/ibm-granite/granite-4.1-3b
- https://huggingface.co/ibm-granite/granite-4.0-h-1b
- https://huggingface.co/ibm-granite/granite-4.0-micro
- https://huggingface.co/microsoft/Aion-1.0-Instruct-2.3B
- https://huggingface.co/microsoft/Phi-4-mini-instruct
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-2GB
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB
- https://huggingface.co/tencent/WePocketModel1.0-2B
- https://huggingface.co/tencent/WePocketModel1.0-4B
- https://huggingface.co/HuggingFaceTB/SmolLM3-3B
- https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512
- https://huggingface.co/allenai/DR-Tulu2-4B
- https://huggingface.co/allenai/olmicro-2.7b-base
- https://huggingface.co/tiiuae/Falcon-H1-3B-Instruct
- https://huggingface.co/meta-llama/Llama-3.2-3B-Instruct (gated; licence read from S3)
- https://huggingface.co/LGAI-EXAONE/EXAONE-4.0-1.2B
- https://huggingface.co/MadeAgents/Hammer2.1-3b
- https://huggingface.co/katanemo/Arch-Function-3B
- https://huggingface.co/Salesforce/xLAM-2-3b-fc-r

**S2. GGUF file sizes** (Hugging Face API `https://huggingface.co/api/models/<repo>/tree/main`, metadata only):

- unsloth/Qwen3.5-0.8B-GGUF
- unsloth/Qwen3.5-2B-GGUF
- unsloth/Qwen3.5-4B-GGUF
- ggml-org/Qwen3.5-4B-GGUF
- openbmb/MiniCPM5-2B-GGUF
- LiquidAI/LFM3-1.7B-GGUF
- ggml-org/gemma-4-E2B-it-GGUF
- unsloth/gemma-4-E2B-it-GGUF
- unsloth/gemma-4-E4B-it-GGUF
- google/gemma-4-E2B-it-qat-q4_0-gguf
- ibm-granite/granite-4.2-3b-GGUF

**S3. Llama 3.2 licence:** https://raw.githubusercontent.com/meta-llama/llama-models/main/models/llama3_2/LICENSE

**S4. llama.cpp:**

- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/README.md
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/models.md

**S5. Rust runtimes:**

- https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/README.md
- https://crates.io/api/v1/crates/llama-cpp-2
- https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/README.md
- https://raw.githubusercontent.com/huggingface/candle/main/README.md

**S6. CPU benchmarks:**

- https://github.com/ikawrakow/ik_llama.cpp/discussions/164
- https://huggingface.co/b4ph/qwen3-4b-lowram-bench (excluded as inconsistent)
- deemwar-products.github.io/llama-cpu-benchmarks: seen only in a web-search snippet; host blocked by proxy, **[UNVERIFIED]**

**S7. Gemma 4 licence context:** opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html (seen via web search; page fetch blocked, **[UNVERIFIED]**). https://ai.google.dev/gemma/docs/gemma_4_license is unreachable from the sandbox.

**S8. OpenMDW context** (secondary): OSI license-review list, Aug 2026:

- https://lists.opensource.org/pipermail/license-review_lists.opensource.org/2026-August/006125.html
- …/006147.html
- …/006149.html
- …/006150.html
- …/006160.html

https://openmdw.ai/license/1-1/ is unreachable.

---

## Fact-check

Checked on 2026-12-15 by an independent reviewer who tried to refute the 20 claims a plan would lean on most. I re-fetched primary sources: Hugging Face model cards, `config.json` files, chat templates, LICENSE files and API tree metadata, the llama.cpp source, the source files vendored in the published `llama-cpp-sys-2` crate, and this repository. No weights were downloaded. Working files are in `scratchpad/sakura/research/fc_dl/`. Status meanings:

- **confirmed:** reproduced from a primary source.
- **corrected:** the core is right but a detail or the conclusion is wrong.
- **refuted:** the claim is wrong.
- **unverifiable:** I could not reach a primary source or no measurement exists.

### FC-1. Verdict table

| # | Claim in this report | Verdict | What the primary source says |
|---|---|---|---|
| 1 | Llama 3.2: a derivative's name must start with "Llama". | **confirmed, wider than stated** | LICENSE line 35: "If you use the Llama Materials **or any outputs or results** of the Llama Materials to create, train, fine tune, or otherwise improve an AI model ... you shall also include "Llama" at the beginning of any such AI model name." Synthetic training data generated *by* a Llama model triggers the clause too, so Llama can't be used as a teacher either. |
| 2 | EXAONE 4.0 1.2B is non-commercial and its name must start with "EXAONE". | **confirmed** | "EXAONE AI Model License Agreement 1.2 - NC". §2.1(c): "If the Model is modified, the modified Model must include "EXAONE" at the beginning of its name." §3.1: "expressly prohibited from using the Model, Derivatives, or Output for any commercial purposes". Line 56 also bars using Output "to develop or improve any models that compete". |
| 3 | Hammer2.1-3b is non-commercial. | **confirmed** | Qwen RESEARCH LICENSE (base model Qwen2.5-Coder-3B-Instruct): "...FOR NON-COMMERCIAL PURPOSES ONLY." It also has an outputs clause: "If you use the Materials or any outputs ... to create, train, fine-tune, or improve an AI model ... you shall prominently display "Built with Qwen" or "Improved using Qwen"". |
| 4 | Arch-Function-3B: name must start with "DigitalOcean", and a separate commercial licence is required. | **confirmed** | KATANEMO COMMUNITY LICENSE, "Version Release Date: April 2, 2026". Naming clause (which also covers outputs) at line 32. §4: "you must obtain a separate commercial license from DigitalOcean". |
| 5 | xLAM-2 is CC-BY-NC-4.0. | **confirmed (3b only)** | HF API `cardData.license = cc-by-nc-4.0` for `Salesforce/xLAM-2-3b-fc-r`. I did not re-check the 1b repo. |
| 6 | Qwen3.5-2B/4B, MiniCPM5-2B and granite-4.2-3b are Apache-2.0, with no naming or revenue terms. | **confirmed, one caveat** | Qwen3.5 LICENSE is Apache-2.0, "Copyright 2026 Alibaba Cloud". MiniCPM5 and Granite cards declare `license: apache-2.0`. **Caveat:** the MiniCPM5-2B and granite-4.2-3b repos contain no LICENSE or NOTICE file (empty `siblings` match). Apache §4(a) still requires shipping the licence text, so it must be sourced from apache.org. |
| 7 | LFM Open License v1.0: commercial rights lost at ≥ $10M revenue; automatic termination on breach. | **confirmed** | Line 33 "Threshold" = "$10,000,000 or more". §5(a)/(b) and §11 are quoted exactly as in this report. The only name-related term is §7 Trademarks (no naming requirement). |
| 8 | Gemma 4 E2B/E4B are Apache 2.0, with the Prohibited Use Policy question open. | **confirmed (licence) / unverifiable (PUP)** | HF API for both repos: `license: apache-2.0`, `license_link: https://ai.google.dev/gemma/docs/gemma_4_license`. The repos have no LICENSE file. The Google Open Source Blog post "Gemma 4: Expanding the Gemmaverse with Apache 2.0" and several outlets agree (found by search). ai.google.dev is blocked here, so whether the PUP still applies remains unverified. |
| 9 | OpenMDW-1.1 text unreachable, so Nemotron-3.5-Bolt is "not shortlisted (unverifiable text)". | **corrected** | The text is reachable at raw.githubusercontent.com/OpenMDW/OpenMDW/main/1.1/LICENSE.OpenMDW-1.1. It is permissive: "permission is hereby granted, free of charge, to deal in the Model Materials without restriction". The only duty is to keep "a copy of this agreement" and "all copyright notices and other notices of origin". Rights terminate only if you sue over patents or copyright. "This agreement does not impose any restrictions ... of any outputs". There is **no naming clause, AUP or revenue cap**, so Bolt is licence-clean. Its real blocker is size: the "-2GB" Bolt-E2B Q4_K_M GGUF is **4.094 GB** and the "-4GB" E4B is **6.180 GB** (HF tree API). |
| 10 | NVIDIA NeMo Gym 2B and 4B tables (BFCL-v3, Tau2, When2Call, RULER, LongBench v2, IFBench, ToolSandbox, RelyToolBench). | **confirmed (numbers) / corrected (omissions)** | Every number in §6.1 matches the Bolt-E2B card (lines 180–195) and the Bolt-E4B card (lines 213–228) exactly. The **2B table left out two rows that hurt Qwen3.5-2B**: ToolSandbox 45.47 → 44.72, and **RelyToolBench (tool hallucination) 23.64 → 11.28**, the lowest of the 2B group (Bolt-E2B 37.73 → 29.98, Gemma-4-E2B 26.39 → 22.24). Both cards state: "Evaluations are conducted in reasoning mode except for ... RULER." |
| 11 | Qwen3.5-2B has "the best third-party long-context score at 2B" and is "best at 2B" for long context. | **corrected** | True for RULER 64K only (a synthetic retrieval test). In the same NVIDIA table, **LongBench v2 (48K) puts Qwen3.5-2B last at 2B**: 32.12 → 28.64, against Gemma-4-E2B 40.89 → 37.25 and Bolt-E2B 41.56 → 37.42. The MiniCPM5 card (vendor-run, but its Qwen BFCL figure matches Qwen's own) gives Qwen3.5-2B vs MiniCPM5-2B: LongBench v2 24.9 vs 43.7, NoLiMa 17.1 vs 68.1, LongBenchPro 8.2 vs 44.8. The 12 KiB/token KV is a **memory** advantage, not evidence of long-context **quality**. |
| 12 | Qwen3.5-2B tool use is "solid/good" (BFCL-v3 65.33), justifying it as default over MiniCPM5-2B. | **corrected** | 65.33 is BFCL-**v3** in **reasoning mode**. On BFCL-**v4**, Qwen's own card gives 43.6 (thinking), and the MiniCPM5 card reproduces 43.6. That compares with MiniCPM5-2B 66.6 (self-reported) / 62.65 (LiquidAI-measured) and LFM3-1.7B 71.39. The Qwen3.5-2B card also says: "**Qwen3.5-2B operates in non-thinking mode by default**" (line 585), and "In thinking mode ... Qwen3.5-2B is more prone to entering thinking loops" (line 893). No non-thinking tool score is published, and its non-thinking IFEval is 61.2. On tool-call evidence the two are at least a tie, and MiniCPM5-2B is ahead on BFCL v4. |
| 13 | LFM3-1.7B card numbers (BFCL V4 71.39, ToolSandbox 80.36, τ³ 68.01/69.44, IFEval 96.66, RULER 128K 65.56, etc.). | **confirmed** | Parsed from the card's HTML table. The same table has a hallucination signal this report missed: **AA-Omniscience non-hallucination: Qwen3.5-4B 13.64**, MiniCPM5-2B 84.44, LFM3 92.93, Gemma-4-E4B 72.09. Qwen3.5-2B is not in that table. |
| 14 | MiniCPM5-2B card: BFCL v4 66.6, IFEval 86.7, LongBench v2 43.7, NoLiMa 68.1, τ²-Telecom 97.1; Gemma-4-E2B IFEval 31.4. | **confirmed** | Card lines 228–244. Footnote: "Scores marked † come from the official Artificial Analysis release; all others are reproduced internally." Several τ² baselines carry †. |
| 15 | Architecture and KV per token: Qwen3.5-2B 12,288 B; 4B 32,768 B; MiniCPM5-2B 43,008 B; granite-4.2-3b 81,920 B; LFM3 12,288 B; Gemma-4-E2B 6,144 B. | **confirmed** | Recomputed from each `config.json`. Qwen3.5-2B: 24 layers, `full_attention_interval 4` (full layers at 3, 7, …, 23), 2 KV heads, head_dim 256. Qwen3.5-4B: 8 full layers, 4 KV heads. MiniCPM5: `LlamaForCausalLM`, 42 layers, 2 KV heads, head_dim 128. Granite: 40 layers, 8 KV heads, 2560/40 = 64. LFM3: full at 2, 6, …, 22; sliding (256) at 4, 8, 12, 16, 20. Gemma E2B: `num_kv_shared_layers 20`, global head_dim 512, 1 KV head. Both Qwen3.5 configs also have `mtp_num_hidden_layers 1` and a 24-layer vision tower. |
| 16 | GGUF sizes, and "official ggml-org and unsloth GGUFs" for Qwen3.5-2B. | **confirmed (sizes) / corrected (ggml-org)** | Every size in §7.2 matches the HF tree API, e.g. unsloth Qwen3.5-2B Q4_K_M 1.281 GB, Q6_K 1.575 GB; MiniCPM5 Q4_K_M 1.561 GB; LFM3 1.100 GB; Gemma E2B QAT 3.350 GB. **There is no `ggml-org/Qwen3.5-2B-GGUF`**: ggml-org has only the 0.8B and 4B. Qwen3.5-2B GGUFs come from unsloth, lmstudio-community and bartowski, plus `unsloth/Qwen3.5-2B-MTP-GGUF`. |
| 17 | Total RAM at Q4_K_M (Qwen3.5-2B about 2.1 GB at 32k, Qwen3.5-4B 4.26 GB, MiniCPM5 3.37 GB). | **confirmed (arithmetic) / unverifiable (inputs)** | Re-derived: 1.281 + 0.02 + 0.375 × 1.074 + 0.4 = 2.10. 2.741 + 0.05 + 1.0 × 1.074 + 0.4 = 4.27. 1.561 + 1.312 × 1.074 + 0.4 = 3.37. The 0.4 GB compute buffer, the 3–4 GB Windows idle figure and the 5.3 GB Metal working set are still unmeasured. Search found no primary source for the 8 GB Mac `recommendedMaxWorkingSetSize`. |
| 18 | llama.cpp master registers `qwen35`, `gemma4`, `lfm3`, `granite*` and `minicpm*`. | **confirmed** | `src/llama-arch.cpp` lines 45, 67, 146, 117–121 and 61–62/132. The `--no-ple`/`--ple-only`/`--shard` PLE split is confirmed in `docs/models.md` lines 33–46. |
| 19 | `llama-cpp-2` 0.1.161 (2026-11-03) gives access to "every architecture llama.cpp supports, including `qwen35`, `lfm3` and `gemma4`". | **refuted for lfm3** | crates.io confirms 0.1.161, published 2026-11-03T16:26. The `llama-arch.cpp` vendored in **`llama-cpp-sys-2` 0.1.161** registers `qwen35` (line 41), `gemma4` (line 60), `lfm2`/`lfm2moe` (lines 129–130), `smollm3` and `mistral3`, but **not `lfm3`** (and not `minicpm5_moe`). LFM3 through the Rust crate therefore needs a git or path dependency on a newer llama.cpp. Recurrent-state caveats from the same vendored source are in FC-2.4. |
| 20 | candle lacks Qwen3.5, Gemma 4 and LFM3; mistral.rs lists LFM3 (GGUF) and Gemma 4. | **confirmed** | candle README lists only Qwen1.5/Qwen3-MoE, Gemma v1/v2/Recurrent and Phi 1–3. mistral.rs README line 29: "LFM3 family ... text/VL also support GGUF"; line 39: "Gemma 4". |
| 21 | CPU prefill 150–250 GFLOPS on a 4-core AVX2 laptop, derived from a 7950X "with AVX-512". | **corrected (premise) / unverifiable (result)** | ik_llama.cpp #164 labels the 7950X runs "**AVX2**" ("AVX2/Zen4 performance is on a Ryzen-7950X"), not AVX-512. tg128 used **2 threads** and pp512 used 16. Re-derivation for Llama-3.1-8B (about 6.98B non-embedding parameters, so about 14 GFLOP per token): Q4_0 pp512 153.52 → about 2.1 TFLOPS. **Q4_K_S 108.40 → about 1.5 TFLOPS (0.71×).** Scaling the K-quant figure to 4 cores at 2.5–3 GHz instead of about 4.8 GHz gives about 155–235 GFLOPS. The report's range holds for the K-quants it recommends shipping, while Q4_0 could prefill about 1.4× faster. No measurement exists on the target laptops. |
| 22 | No official small Qwen3.6, Qwen3.8 or Qwen4. | **confirmed** | HF API, author=Qwen. Qwen3.6: 27B and 35B-A3B. Qwen3.8: 27B, Flash-Next and 2.4T-A95B. Qwen4: 35B-A3B (2026-12-03). |
| 23 | Qwen3.5, Granite 4.2 and LFM3 use the XML `<tool_call><function=…><parameter=…>` format; MiniCPM5 uses `<function name><param name>` with CDATA. | **confirmed** | Chat templates: Qwen3.5-2B "Required parameters MUST be specified"; LFM3 `defer_loading`; MiniCPM5 `<param name="param-name"><![CDATA[...`. The card names `--tool-call-parser qwen3_coder` for Qwen3.5-2B. |
| 24 | Release dates. | **minor correction** | granite-4.2-3b HF `createdAt` is 2026-08-07, not 08-25 (the card date may differ). The others match: Qwen3.5-2B 2026-02-28, MiniCPM5-2B 2026-09-06, LFM3 2026-10-23, Gemma 4 2026-03-02. |

### FC-2. Corrections that change the plan

**FC-2.1. Choosing the default.**

The case for Qwen3.5-2B over MiniCPM5-2B rests on three things:
- NVIDIA's reasoning-mode BFCL-v3 and Tau2;
- RULER;
- KV size.

Against that:
- On BFCL v4 (two independent sources agree on Qwen at 43.6), Qwen3.5-2B is about 20 points behind MiniCPM5-2B.
- On realistic long-document QA (LongBench v2, NoLiMa), Qwen3.5-2B is last or near last.
- On tool hallucination and abstention (RelyToolBench, When2Call), Qwen3.5-2B is the weakest 2B model in NVIDIA's own harness, and it collapses at Q4 (RelyToolBench 11.28).
- It would ship in non-thinking mode, where no tool scores are published.

The plan should treat **Qwen3.5-2B and MiniCPM5-2B as co-equal default candidates** decided by the in-house evaluation, not as default and challenger. For an assistant that "must not make mistakes", add tool-hallucination and abstention suites (RelyToolBench, When2Call) as **gating** metrics.

**FC-2.2. Nemotron-3.5-Bolt-E2B is licence-clean (OpenMDW-1.1).**

It has the best When2Call and RelyToolBench at 2B and is robust under Q4. It is out only on footprint: 4.09 GB Q4_K_M with the PLE table. It is worth one row in the evaluation if the PLE table can be split off and paged (`--no-ple` + `--shard`, verified in llama.cpp docs). The same split applies to Gemma-4-E2B.

**FC-2.3. LFM3 cannot be loaded through the current `llama-cpp-2` release.**

As the "reference/contingency" model, it needs a newer vendored llama.cpp (≥ b12088, per its GGUF card "Older builds load the file but produce incorrect output"). Keep this in mind if the evaluation harness is meant to run through the same Rust crate as the app.

**FC-2.4. Prompt caching on hybrid models (answers open question 7 in part).**

In the vendored `llama-memory-recurrent.cpp`, `seq_rm` supports "partial rollback via per-token snapshot index (bounded by n_rs_seq)" (lines 200–215). Larger truncations return `false`.

- Truncating a long conversation back to the system prompt does **not** work for `qwen35` or `lfm3`.
- The plan must snapshot the sequence state at the end of the fixed prefix (`state_write`/`state_read`, lines 784 and 865) and restore it per turn.
- Quantized V cache requires flash attention: `llama-context.cpp` lines 469 and 3843–3849, "quantized V cache requires flash_attn to be enabled". This confirms the report's unverified note.

### FC-3. Things the research missed

1. **Output-use clauses decide which teacher models may generate training data.**
   - Llama (name prefix), Katanemo (name prefix), Qwen Research licence ("Built with Qwen"/"Improved using Qwen") and EXAONE (no use of Output to improve competing models) all attach conditions to *outputs*.
   - The training pipeline must use teachers whose terms allow distillation into a commercial, renamed model.
   - Commercial-API teachers' terms of service were not checked here.
2. **Tencent Hunyuan 0.5B/1.8B/4B are disqualified by territory.** The licence says: "THIS LICENSE AGREEMENT DOES NOT APPLY IN THE EUROPEAN UNION, UNITED KINGDOM AND SOUTH KOREA". That is fatal for a desktop app shipped worldwide (tencent/Hunyuan-4B-Instruct LICENSE, lines 3, 17 and 34).
3. **The hallucination and abstention evidence was left out** (RelyToolBench row; AA-Omniscience non-hallucination on the LFM3 card). For the brief, this matters more than BFCL.
4. **Qwen3.5-2B thinking-mode loop warning and non-thinking default** (card lines 585 and 893). Qwen3.5 headline scores come from a mode the product will probably not use on CPU.
5. **Codebase constraints that bind the integration:**
   - `docs/SPEC.md:148` lists "AI" under "Out of scope for v1.0 (P1 unless noted)". The assistant is a post-1.0 feature and must not block the paused 1.0 release.
   - `docs/SPEC.md:1398`: values of the `secret` property type are "Excluded from search, export, previews and AI". Assistant tools and retrieval must never return them.
   - `docs/design/ULTRANOTE-1.0.md:202`: "window visible ≤ 1 s after launch ... no idle CPU". The model must load lazily, off the startup path, and leave no spinning llama.cpp threads when idle.
   - `CLAUDE.md:46`: "`#![forbid(unsafe_code)]` in every crate (except `src-tauri/src/platform`)". Any `unsafe` call into `llama-cpp-2` must live in the exempt platform module, or the orchestrator must grant an exception.
6. **Useful training assets next to the bases:**
   - MiniCPM5 publishes a DSpark draft model with GGUF (speculative decoding) and its agent SFT and RL data (`openbmb/UltraData-SFT-Agent-2609`, `UltraData-RL-2609`; card lines 174–175 and 268).
   - The LFM3 card ships a GRPO notebook for "Call the right tools in a 108-tool phone app".
   - Apache-2.0 tool and agent fine-tunes of Qwen3.5 exist (e.g. `internlm/Intern-Decision-2B`; `microsoft/FrogNano-4B-2609` uses the Qwen3.5 architecture). None was evaluated.
7. **A discrete-GPU tier was not analysed.** Laptops with a small dGPU (for example 4–6 GB VRAM via Vulkan/CUDA offload) change prefill from minutes to seconds and could host the 4B tier. The report covers only CPU-only and 8 GB Apple machines.
8. **MiniCPM5-2B and granite repos ship no LICENSE file** (see #6). This is a packaging detail for the model card and about-box.

### FC-4. Sources used in this fact-check

- Licences:
  - https://raw.githubusercontent.com/meta-llama/llama-models/main/models/llama3_2/LICENSE
  - https://huggingface.co/LGAI-EXAONE/EXAONE-4.0-1.2B/raw/main/LICENSE
  - https://huggingface.co/MadeAgents/Hammer2.1-3b/raw/main/LICENSE
  - https://huggingface.co/katanemo/Arch-Function-3B/raw/main/LICENSE
  - https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE
  - https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/LICENSE
  - https://raw.githubusercontent.com/OpenMDW/OpenMDW/main/1.1/LICENSE.OpenMDW-1.1
  - https://huggingface.co/tencent/Hunyuan-4B-Instruct/raw/main/LICENSE
- Model metadata: `https://huggingface.co/api/models/<repo>` for Qwen/Qwen3.5-2B, Qwen/Qwen3.5-4B, openbmb/MiniCPM5-2B, ibm-granite/granite-4.2-3b, LiquidAI/LFM3-1.7B, google/gemma-4-E2B-it, google/gemma-4-E4B-it, Salesforce/xLAM-2-3b-fc-r, microsoft/FrogNano-4B-2609, internlm/Intern-Decision-2B.
- Configs: `https://huggingface.co/<repo>/raw/main/config.json` for the six shortlisted models.
- Cards:
  - https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16
  - https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
  - https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-2GB
  - https://huggingface.co/LiquidAI/LFM3-1.7B
  - https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF
  - https://huggingface.co/openbmb/MiniCPM5-2B
  - https://huggingface.co/Qwen/Qwen3.5-2B
  - https://huggingface.co/Qwen/Qwen3.5-4B
- Chat templates: `/raw/main/chat_template.jinja` for Qwen3.5-2B, MiniCPM5-2B and LFM3-1.7B.
- GGUF trees: `https://huggingface.co/api/models/<repo>/tree/main` for unsloth/Qwen3.5-2B-GGUF, unsloth/Qwen3.5-4B-GGUF, ggml-org/Qwen3.5-4B-GGUF, openbmb/MiniCPM5-2B-GGUF, LiquidAI/LFM3-1.7B-GGUF, ibm-granite/granite-4.2-3b-GGUF, unsloth/gemma-4-E2B-it-GGUF, google/gemma-4-E2B-it-qat-q4_0-gguf, nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-2GB and nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB. The listing `https://huggingface.co/api/models?author=ggml-org&search=Qwen3.5` shows no 2B.
- Qwen listings: `https://huggingface.co/api/models?author=Qwen&search=Qwen3.6|Qwen3.8|Qwen4`.
- llama.cpp:
  - https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp
  - https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/models.md
- Rust crates:
  - https://crates.io/api/v1/crates/llama-cpp-2
  - https://crates.io/api/v1/crates/llama-cpp-sys-2
  - https://static.crates.io/crates/llama-cpp-sys-2/llama-cpp-sys-2-0.1.161.crate (only `llama-arch.cpp`, `llama-memory-recurrent.cpp` and `llama-context.cpp` extracted)
  - https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/README.md
- Other runtimes:
  - https://raw.githubusercontent.com/huggingface/candle/main/README.md
  - https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/README.md
- CPU data:
  - https://github.com/ikawrakow/ik_llama.cpp/discussions/164
  - https://raw.githubusercontent.com/geerlingguy/ai-benchmarks/master/README.md (secondary; not used for any number above)
- Gemma 4 licence, secondary (found by web search; ai.google.dev blocked):
  - https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html
  - https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/
- Repository: `/home/user/ultra-note/docs/SPEC.md` lines 148 and 1398; `/home/user/ultra-note/docs/design/ULTRANOTE-1.0.md` line 202; `/home/user/ultra-note/CLAUDE.md` line 46.
- Unreachable from this sandbox (proxy refused): ai.google.dev, docs.rs, and the GitHub API for utilityai/llama-cpp-rs.
