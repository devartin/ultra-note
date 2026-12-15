# Deep dive: google/gemma-4-E4B-it (Gemma 4 "E4B")

Research date: 2026-12-15. Desk research only: no weights were downloaded and nothing was run.

**Markings:**
- **[self]**: reported by Google.
- **[ind]**: reported by a third party.
- **[est]**: my own arithmetic.
- **[unverified]**: from a search snippet, or a page I could not open from this container.

**Bottom line.** Do **not disqualify** it. It fits the default tier on a 6 GB GPU with everything on the GPU:
- At 8k context it needs about 3.9 GiB of VRAM. At 32k it needs about 4.2 GiB (measured on a twin model).
- Another 2–2.8 GB of host RAM holds the per-layer embedding table. A disk-read mode in llama.cpp brings that close to zero.
- Apple Silicon and 16 GB CPU laptops are comfortable.

The licence is plain Apache-2.0, so a renamed commercial fine-tune is allowed.

The catch is quality:
- **Restraint is good:** it knows when *not* to call a tool, scores at the top of its class there, and loses little at Q4.
- **Finishing multi-step tool tasks is weak:** Tau2 is about 38–42, and newer agent benchmarks are low.
- **Long context past 64K is weak.**
- **The tool-call syntax is not JSON**, and llama.cpp still has open grammar and parser bugs for it.

Treat it as a strong default-tier **challenger**, not the clear winner.

---

## 1. Identity, variants and release

| Item | Value | Source |
|---|---|---|
| Instruct repo | `google/gemma-4-E4B-it`. createdAt **2026-03-02T19:57:40Z**; commit "Preparing for release!" 2026-04-02; lastModified 2026-11-03; `gated: false`; about 3.5M downloads, about 2.1k likes | https://huggingface.co/api/models/google/gemma-4-E4B-it , https://huggingface.co/google/gemma-4-E4B-it |
| Public launch | **2026-04-02**. Google Open Source Blog, "Gemma 4: Expanding the Gemmaverse with Apache 2.0" | https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html [page via search snippet], https://thenextweb.com/news/google-gemma-4-open-models-apache-2-launch [snippet] |
| **Base (pre-trained) repo** | `google/gemma-4-E4B`, createdAt 2026-03-02T19:57:53Z. It has **no chat template** (`chat_template.jinja` returns 404) | https://huggingface.co/google/gemma-4-E4B , https://huggingface.co/api/models/google/gemma-4-E4B |
| QAT (unquantised weights) | `google/gemma-4-E4B-it-qat-q4_0-unquantized`, created 2026-04-30, 7,941,100,874 params. Its `base_model` is the **instruct** model, so it is *not* a base checkpoint | https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-unquantized |
| QAT GGUF (official) | `google/gemma-4-E4B-it-qat-q4_0-gguf`, created 2026-05-01. Files: `gemma-4-E4B_q4_0-it.gguf` = 5,154,941,280 B; mmproj = 991,552,256 B | https://huggingface.co/google/gemma-4-E4B-it-qat-q4_0-gguf |
| Other QAT forms | `-qat-w4a16-ct` (compressed-tensors for vLLM), mobile wNa8o8, QAT drafters | HF `google/` org listing (API search) |
| MTP drafter | `google/gemma-4-E4B-it-assistant`, created 2026-04-23. About 159 MB, `Gemma4AssistantForCausalLM`, 4 layers, hidden 256 | https://huggingface.co/google/gemma-4-E4B-it-assistant |
| Tech report | "Gemma 4 Technical Report", arXiv **2607.02770**, 2026-07-02. Abstract only; arxiv.org is blocked here | https://huggingface.co/papers/2607.02770 |
| Family | E2B, **E4B**, 12B Unified (encoder-free), 26B-A4B MoE, 31B | model card |
| Training-data cutoff | January 2025 | model card |
| Same-architecture twin | `google/medgemma-2-E4B-it` (2026-12-01) has identical parameter counts and arch `gemma4`. Its llama.cpp memory logs apply directly | https://huggingface.co/google/medgemma-2-E4B-it/raw/main/config.json |

**Repo maintenance after launch** (from the HF commit history; these matter for GGUFs made earlier):
- `chat_template.jinja` changes:
  - tool-call fixes on 04-10 and 04-28
  - multimodal tool responses on 05-18
  - null handling and reasoning on 07-15
  - template header "Published: 2026-07-09 … Fixed tool-calling loops"
- `response_template` added on 07-20.
- **"Remediate 219 glitch tokens in tokenizer.json"** on 2026-11-03, in both the instruct and base repos. **GGUFs converted before 2026-11-03 carry the old tokenizer.** Re-convert or re-download before fine-tuning or shipping.

## 2. Parameters

| Count | Value | Source |
|---|---|---|
| Safetensors total (text + vision + audio) | **7,996,156,490** (BF16, 15.99 GB) | HF API `safetensors.total` |
| Text-only GGUF | **7,518,069,290** | HF GGUF metadata, `ggml-org/gemma-4-E4B-it-GGUF` |
| Card wording | "**4.5B effective** (8B with embeddings)". Vision encoder about 150M; audio encoder about 300M | model card |
| Per-Layer Embedding (PLE) table | 262,144 × (42 × 256) = **2.82B** [est from config] | config.json |
| `token_embd` (tied input/output) | 262,144 × 2,560 = **0.671B** [est] | config.json |
| Transformer blocks | about **4.0B** [est: 7.52 − 2.82 − 0.67] | |

"Effective 4.5B" means about 4B of block weights plus the embedding cost per token. The PLE table is read with a row lookup per token and is never multiplied, so it can live in CPU RAM or on disk.

## 3. Architecture (config.json, `text_config`)

Source: https://huggingface.co/google/gemma-4-E4B-it/blob/main/config.json (copied to `dive2raw/config_it.json`; base config identical).

**Model class and size**

| Field | Value |
|---|---|
| Architecture | `Gemma4ForConditionalGeneration` (text + vision + audio). transformers ≥ 5.5 (`5.5.0.dev0` in config) |
| `hidden_size` | 2560 |
| `intermediate_size` | 10240 |
| `num_hidden_layers` | **42** |
| `num_attention_heads` / `num_key_value_heads` | 8 / **2** (GQA 4:1) |
| `num_global_key_value_heads` | null |
| `attention_k_eq_v` | false |

**Attention layout**

| Field | Value |
|---|---|
| `head_dim` | **256** on sliding layers |
| `global_head_dim` | **512** on full-attention layers |
| `layer_types` | every 6th layer is full attention (indices 5, 11, 17, 23, 29, 35, 41): **7 global, 35 sliding** |
| `sliding_window` | **512** |
| `num_kv_shared_layers` | **18**: the last 18 layers (24–41) reuse KV from earlier layers of the same type, so **only layers 0–23 own a KV cache** |

**RoPE**

| Layer type | Settings |
|---|---|
| Full attention | `rope_type: proportional`, θ = 1,000,000, `partial_rotary_factor` 0.25 ("p-RoPE") |
| Sliding | θ = 10,000 |

**Other fields**

| Field | Value |
|---|---|
| `hidden_size_per_layer_input` | 256 (PLE width per layer) |
| `vocab_size` | **262,144** |
| `tie_word_embeddings` | true |
| `final_logit_softcapping` | 30 |
| `max_position_embeddings` | **131,072** |
| EOS ids | config [1, 106]; `generation_config.json` [1, 106, 50] |

**KV-owning layers.** Of layers 0–23, **4 are global** (5, 11, 17, 23) and **20 are sliding**.

## 4. Context

**Native context is 128K** (card: "128K" for E2B/E4B; config `max_position_embeddings` 131,072). There is no YaRN or extension beyond that.
- The LiteRT-LM build is limited to **32k**: https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm

**Quality across lengths:**

| Benchmark | Score | Source |
|---|---|---|
| RULER-64K | 86.55 BF16 / 86.14 Q4_K_M | [ind] NVIDIA |
| MRCR v2 8-needle 128k | 25.4% | [self] |
| RULER 128K | 18.82 | [ind] Liquid |
| NoLiMa | 2.3 | [ind] OpenBMB |

Good to 64K, weak at 128K. Detail is in §7.

## 5. Chat template and tool calling

Source: https://huggingface.co/google/gemma-4-E4B-it/blob/main/chat_template.jinja (copied to `dive2raw/chat_template_it.jinja`; header "Published: 2026-07-09 … Fixed tool-calling loops").

**Turns.** `<|turn>system\n…<turn|>`, `<|turn>user\n…<turn|>`, `<|turn>model\n…<turn|>`. The **system role is native**; there is no need to fold it into the user turn as Gemma 3 did.

**Thinking.**
- `<|think|>` at the start of the system turn switches thinking on.
- The model writes `<|channel>thought\n…<channel|>` before the answer.
- With thinking off, E2B/E4B do not emit empty thought tags.
- `preserve_thinking` keeps reasoning on turns that contain tool calls.

**Tool declarations** go in the system turn. This is a custom JSON-like syntax, **not JSON**: strings are wrapped in `<|"|>` and types are upper-case.
```
<|tool>declaration:get_weather{description:<|"|>…<|"|>,parameters:{properties:{city:{type:<|"|>STRING<|"|>}},required:[<|"|>city<|"|>],type:<|"|>OBJECT<|"|>}}<tool|>
```

**Tool calls** emitted by the model:
```
<|tool_call>call:get_weather{city:<|"|>Paris<|"|>}<tool_call|>
```
- Arguments must be a mapping; otherwise the template raises an exception.
- **Parallel calls** are several consecutive `<|tool_call>` blocks. The `response_schema` uses an `x-regex-iterator` to parse them.

**Tool results.** `<|tool_response>response:get_weather{temp:21,…}<tool_response|>`. OpenAI-style `role: tool` messages are matched by `tool_call_id`.

**Recommended sampling:** temperature 1.0, top_p 0.95, top_k 64 (card).

**What this means for us:**
1. Our runtime must parse this format, or rely on llama.cpp's Gemma 4 parser (PR #21418) and mistral.rs's parser.
2. If we fine-tune, we can keep this format, which is what pre-training saw, or retrain to JSON calls. Retraining risks losing the format's quality and its llama.cpp grammar support.
3. **Open llama.cpp bugs** (§8):
   - **#32561** (open, 2026-11-18): the Gemma 4 tool-call grammar refuses JSON-quoted values, so the model loops to the token cap.
   - **#32362** "Gemma 4 tools use (again)" (open).
   - Earlier bugs, now closed: #29655 unstable tool calls while streaming; #29089 PEG→GBNF `until()` left calls unconstrained; #28827 trailing garbage with thinking.
   - #32232 (2026-11-14) added tool calls *inside* the thought channel.

**Plan for** a pinned llama.cpp build and our own validation layer.

## 6. Licence

**Card front matter:** `license: apache-2.0`, `license_link: https://ai.google.dev/gemma/docs/gemma_4_license`.
- **I could not open that page here** (ai.google.dev is blocked for both curl and WebFetch). **[unverified]**
- **Supporting evidence:**
  - Google's blog says Gemma 4 is the first Gemma release under the OSI-approved **Apache 2.0** licence [snippet].
  - The Gemma Terms of Use page (last modified 2026-04-01) lists the models it covers in an appendix and sends Gemma 4 users to the Gemma 4 licence [snippet].
  - A secondary write-up says the licence page is the standard Apache text with no added use policy [snippet, unverified].
  - NVIDIA's Gemma-4-derived Bolt card says use "is governed by [Apache License, Version 2.0]": https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
  - HF API: `gated: false`, so there is no click-through agreement.
- **Gap:** the Gemma 4 repos contain **no LICENSE file**. HF discussion #44 "Missing Apache 2.0 LICENSE File" (2026-07-25) is open with no reply: https://huggingface.co/google/gemma-4-E4B-it/discussions/44. Ship the standard Apache-2.0 text ourselves.

**Apache License 2.0, verbatim clauses** (text from `dive2raw/lic/apache.txt`, the standard ASF text):

- **§2 Grant of Copyright License (commercial use, derivatives):** "Subject to the terms and conditions of this License, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- **§4 Redistribution (attribution):**
  - "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and"
  - "(b) You must cause any modified files to carry prominent notices stating that You changed the files; and"
  - "(c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work…"
  - "(d) If the Work includes a "NOTICE" text file as part of its distribution, then any Derivative Works that You distribute must include a readable copy of the attribution notices contained within such NOTICE file…"
  - "You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole…"
- **§6 Trademarks (naming):** "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."
- **Use restrictions and caps:** Apache 2.0 has **no acceptable-use policy, no user or revenue caps and no field-of-use limits**. (Gemma 1–3 used the Gemma Terms of Use plus a Prohibited Use Policy; Gemma 4 does not, according to Google's blog [snippet].)

**Verdict:**
- **commercial_allowed = yes.**
- **rename_allowed = yes.** §6 means we should give the product its own name and may only say "based on Gemma 4 E4B" when describing its origin.
- Obligations: ship the licence text, a change notice and attribution.
- Remaining risk: the licence page itself is unverified here. Confirm it from a machine that can reach ai.google.dev before shipping.

## 7. Benchmarks (E4B instruct unless stated)

### 7a. Google, self-reported [self] (model card)
| Benchmark | Score |
|---|---|
| Tau2 (average of 3 domains) | 42.2% |
| MRCR v2 8-needle 128k | 25.4% |
| MMLU-Pro | 69.4% |
| GPQA Diamond | 58.6% |
| AIME 2026 | 42.5% |
| LiveCodeBench v6 | 52.0% |
| Codeforces Elo | 940 |
| BBEH | 33.1% |
| MMMLU | 76.6% |
| MMMU-Pro | 52.6% |

### 7b. NVIDIA NeMo-Gym harness [ind]

Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16. Reasoning mode except RoleBench, EQ-Bench and RULER. **This is the best apples-to-apples source, and it includes a Q4_K_M column.**

| Benchmark | E4B BF16 | E4B Q4_K_M |
|---|---|---|
| BFCL-v3 | 66.39 | 65.03 |
| When2Call (multi-turn) | **62.90** | 61.12 |
| ToolSandbox | 65.43 | 68.31 |
| Tau2 | 38.50 | 38.72 |
| RelyToolBench | 61.60 | 67.15 |
| IHEval | 67.04 | 66.61 |
| SysBench | 65.85 | 65.62 |
| AgentIF | 21.89 | 20.05 |
| StructEval-T | 79.27 | 77.28 |
| IFBench | 42.84 | 42.67 |
| InverseIFEval | 42.00 | 39.75 |
| MultiChallenge | 42.08 | 39.36 |
| RULER-64K | **86.55** | 86.14 |
| LongMemEval | 70.95 | 67.95 |
| LongBench v2 (48K) | 49.34 | 45.70 |

**Same table, for context:**

| Model | Tau2 | BFCL-v3 | When2Call | IFBench |
|---|---|---|---|---|
| Qwen3.5-4B BF16 | 75.06 | 70.95 | 37.85 | — |
| Nemotron-3.5-Bolt-E4B (NVIDIA's fine-tune of this model) | 55.10 | — | — | 63.79 |

Bolt is evidence that post-training on this base **can** raise task completion a lot.

### 7c. Liquid AI, LFM3-1.7B card [ind, competitor-run]

Source: https://huggingface.co/LiquidAI/LFM3-1.7B. Run with vLLM, BF16, full context, temperature 0.6.

| Area | Benchmark | Score |
|---|---|---|
| Tool use | BFCL V4 | 48.25 |
| Tool use | ToolSandbox | 69.27 |
| Tool use | **MCP-Atlas** | **6.19** |
| Tool use | τ³-bench average | 33.53 |
| Agents | Claw-Eval average | 56.14 |
| Agents | Claw-Eval pass^3 | 22.43 |
| Agents | LiveClaw | 20.36 |
| Agents | WebArena-Verified | 17.06 |
| Agents | EnterpriseOps-Gym | 9.86 |
| Agents | AutomationBench | 1.92 |
| Agentic coding | SWE-bench Verified (OpenCode) | 0.50 |
| Instruction following | IFEval | 90.02 |
| Instruction following | IFBench | 44.56 |
| Instruction following | IFStruct | 78.45 |
| Instruction following | Multi-IF | 81.03 |
| Long context | AA-LCR | 39.33 |
| Long context | **RULER 128K** | **18.82** |
| Knowledge | GPQA-D | 57.88 |
| | Table average | 31.74 |

### 7d. OpenBMB, MiniCPM5-2B card [ind, competitor-run; † = taken from Artificial Analysis]

Source: https://huggingface.co/openbmb/MiniCPM5-2B. E4B is the 8th value column.

| Area | Benchmark | Score |
|---|---|---|
| Tool use | BFCL v4 | 47.0 |
| Tool use | τ²-Telecom | 20.8† |
| Tool use | τ³-Banking | 4.1 |
| Instruction following | IFBench | 28.3 |
| Instruction following | IFEval | 44.4 (**outlier**: every other source gives 88–91, so probably a harness or template issue) |
| Instruction following | Multi-IF | 45.9 |
| Long context | AA-LCR | 33.0† |
| Long context | **NoLiMa** | **2.3** |
| Long context | LongBenchPro | 53.5 |
| Long context | LongBench v2 | 42.7 |
| Agents | GAIA-Text | 39.5 |
| Agents | Terminal-Bench 2.1 | 1.9† |
| Agents | Claw-Gym | 37.9 |

### 7e. Other third-party cards [ind]

| Source | Benchmark | Score |
|---|---|---|
| Liquid AI, LFM2.5-2.6B card (https://huggingface.co/LiquidAI/LFM2.5-2.6B) | BFCLv4 | 46.39 |
| | ToolSandbox | 65.00 |
| | τ³-Banking | 4.12 |
| | IFBench | 39.24 |
| | Multi-IF | 77.35 |
| | IFStruct | 76.65 |
| JetBrains Mellum2.1 card, non-think / think (https://huggingface.co/JetBrains/Mellum2.1-12B-A2.5B-Instruct) | BFCL v4 | 42.7 / 52.5 |
| | WorkBench | 32.2 / 45.5 |
| | ToolHop | 39.0 / 39.3 |
| | IFEval | 89.1 / 90.8 |
| | SWE-bench Verified | 6.4 / 16.8 |
| Zyphra ZAYA1-8B card (https://huggingface.co/Zyphra/ZAYA1-8B) | BFCL-v4 | 31.7 |
| | τ² | 37.7 |
| | IFEval | 88.50 |
| | IFBench | 42.67 |
| CloudSurf-4B-FC card, a QLoRA fine-tune of E4B (https://huggingface.co/cloudsurf-software/CloudSurf-4B-FC) | BFCL V4 overall, stock E4B-it | **34.81** (fine-tune 55.73; average of 3 runs; leaderboard PR not merged) |

The CloudSurf figures come from a search snippet **[unverified]**. They show that one QLoRA fine-tune gained about 21 points.

**Official BFCL leaderboard:** I found no Gemma-4-E4B row (search snippet), https://gorilla.cs.berkeley.edu/leaderboard.html **[unverified]**. Epoch AI rates BFCL v4 "Flawed" (48% of 50 sampled tasks have defects): https://epoch.ai/benchmarks/berkeley-function-calling-leaderboard/review [snippet].

### 7f. Artificial Analysis [ind, search snippets only; site blocked here, unverified]

| Index | Score |
|---|---|
| Intelligence Index at launch (April 2026 article) | 19 |
| Index v4.1, reasoning | 12 |
| Index v4.1, non-reasoning | 9 |
| Index v5.0.1 | 5 |

Pages: https://artificialanalysis.ai/models/gemma-4-e4b , https://artificialanalysis.ai/models/gemma-4-e4b-non-reasoning

### Reading of the numbers

**Tool restraint and selection is a strength:**
- When2Call 62.9 is the best in NVIDIA's table; Qwen3.5-4B scores 37.85.
- RelyToolBench 61.6–67.2.
- ToolSandbox 65–69.
- BFCL v3 about 66.

**Finishing multi-step tasks is the weakness:**
- Tau2 38.5–42.2.
- τ³ 33.5; banking 4.1.
- MCP-Atlas 6.2.
- AA τ²-Telecom 20.8.

**Instruction following:**
- IFEval about 89–90 is good.
- IFBench 28–45 and AgentIF 21.9 are weak.

**Long context:**
- Good to 64K: RULER-64K 86.5, LongMemEval 71.
- Collapses at 128K: RULER-128K 18.8, MRCR 25.4%, NoLiMa 2.3.

**Q4_K_M costs about 0–4 points.** Some tool scores even rise (ToolSandbox, RelyToolBench). Long-context scores fall about 3.6 (LongBench v2).

## 8. Runtime support

### llama.cpp: mature, but tool-call parsing still has open bugs

**Support**
- Arch `gemma4` was added by **PR #21309** "model: support gemma 4 (vision + moe, no audio)", merged **2026-04-02** (launch day): https://github.com/ggml-org/llama.cpp/pull/21309
- Official GGUF from `ggml-org` (created 2026-04-01): https://huggingface.co/ggml-org/gemma-4-E4B-it-GGUF

**Follow-up PRs**
- #21418 Gemma 4 chat/tool parser.
- #21421 audio (2026-04-12).
- #21277: the SWA KV cache is not quantised.
- #22673 MTP speculative decoding (2026-05-16) and #22738 `gemma4-assistant` drafter.
- **#30772 `-lzm direct`** (2026-10-19): reads PLE rows straight from disk. Peak RSS for E4B Q8_0 falls from 4.17 GiB to 1.38 GiB.
- #31185 `--ple`/`--shard`: loads PLE from a separate GGUF (2026-11-09).
- **#31356** graph optimisations (2026-11-03): a large prompt-processing gain for E2B/E4B.
- #31394: `token_embd` created before the tied output. "With -ngl 99 … the output layer is on the GPU and still gets its own copy of token_embd."
- #32232 tool call during thought (2026-11-14).
- #32342 multi-sequence prompt processing.
- llama.cpp **1.0.0** (#32190, 2026-11-13).

**Open issues**

| Issue | Problem |
|---|---|
| **#32561** | Tool grammar rejects JSON-quoted values, so the model loops |
| **#32362** | Tool use (again) |
| **#32935 / #32900** | CUDA crash on an **RTX 2060 Mobile 6 GB** with `--draft-mtp` plus q8_0 KV on E4B |
| **#34157** | CUDA illegal memory access with `-fa` on Windows |
| **#33908** | `-ot per_layer_token_embd=CPU` ignored when `--fit on` |
| #33625 | Vulkan 780M prompt-processing regression |
| various | Several other Vulkan/iGPU bugs |

URL pattern: https://github.com/ggml-org/llama.cpp/issues/NNNNN

### mistral.rs: supported; its GGUF path is young

- **PR #2046** "Implement the Gemma 4 model", merged 2026-04-02 (safetensors plus ISQ in-situ quantisation): https://github.com/EricLBuehler/mistral.rs/pull/2046
- Tool-call fixes #2059 and #2073; MTP #2159.
- **GGUF backend PR #2172** "Add GGUF backend for Gemma 4 (text-only, E2B-it first)", merged 2026-05-28.
  - Supports Q4_K_M, Q5_K_M and Q8_0.
  - **No smoke test against real E4B weights** in the PR.
- Open problems:
  - #2051: E4B hangs forever on some prompts (UQFF).
  - #2577: tool-call parse panics on multibyte text (fix PR open).
  - #2334: HTML in string arguments (fix PR open).
  - #2100: imatrix IQ quant types unsupported.

### candle: does not work for E4B in mainline

- Issue **#3967** (open, 2026-09-09): E4B fails to load ("`model.embed_tokens.weight` not found") and "output random words": https://github.com/huggingface/candle/issues/3967
- Issue #3492 (open): the text model does not work.
- Fix PRs #3608 and #3488 are open and unmerged.
- Quantised-GGUF PR **#3932** is open and unmerged; its author reports E4B Q4_0 "OK" on Metal.
- **This corrects the earlier selection.md note** that E4B runs in all three Rust runtimes.

### ONNX: possible, not attractive

- `onnx-community/gemma-4-E4B-it-ONNX` (2026-04-02) offers fp16, q4, q4f16 and quantized decoders. But `embed_tokens`/PLE is about **14 GB in fp32**, which is not laptop-friendly: https://huggingface.co/onnx-community/gemma-4-E4B-it-ONNX
- onnxruntime-genai:
  - Gemma 4 builder scaffolding PR #2088 (merged 2026-10-24).
  - Multimodal PR #2103.
  - Open issue #2149 on handling the PLE architecture.
  - https://github.com/microsoft/onnxruntime-genai

### LiteRT-LM (Google)

- `litert-community/gemma-4-E4B-it-litert-lm` (2026-03-26): a 3.49 GB `.litertlm` file limited to 32k context. Not a Rust runtime.

### GGUF files available (sizes in bytes or GB as listed on HF)

| Repo | Files |
|---|---|
| `ggml-org/gemma-4-E4B-it-GGUF` | Q4_0 4,590,807,392; Q8_0 8,031,237,344; BF16 15.05 GB; MTP head Q4_0 59.7 MB / Q8_0 98.7 MB / BF16 171.8 MB |
| `google/gemma-4-E4B-it-qat-q4_0-gguf` (official QAT) | Q4_0 5,154,941,280; mmproj 991,552,256 |
| `unsloth/gemma-4-E4B-it-GGUF` (https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF) | **Q4_K_M 4,977,171,584**; Q4_0 4.84 GB; IQ4_XS 4.72; Q5_K_M 5.48; Q6_K 7.07; Q8_0 8.19; UD-Q4_K_XL 5.13; UD-Q3_K_XL 4.59; UD-Q2_K_XL 3.76 |
| `bartowski` | Q4_K_M 5.41; Q5_K_M 5.82; Q6_K 6.33; Q8_0 8.03 GB |
| `lmstudio-community` | Q4_K_M 5.34; Q6_K 6.22; Q8_0 8.03 GB |
| Unsloth extras | `-qat-GGUF`, `-qat-q4_0-unquantized`, bnb-4bit, NVFP4 |

**Why the files are large for a "4B" model:** the 2.82B-parameter PLE table and the 262k vocabulary. A big share of every file is embeddings that never need to be on the GPU. I could not read tensor-level quant types because the HF CDN refused range requests here; sizes are from the HF file listings.

## 9. Memory

### 9a. KV cache [est from config; matches a measurement]

**Global layers** (4 KV-owning; head_dim 512; 2 KV heads; f16):
- 2 (K+V) × 2 heads × 512 × 2 B × 4 layers = **16,384 B = 16 KiB per token**.

**Sliding layers** (20 KV-owning; head_dim 256):
- 2 × 2 × 256 × 2 B × 20 = 40 KiB per cell.
- llama.cpp sizes the SWA cache at n_swa + n_ubatch = 512 + 512 = **1,024 cells, about 40 MiB**, whatever the context.
- **Avoid `--swa-full`**: it makes the SWA cache 40 KiB × n_ctx, which is 1.25 GiB at 32k.

**Totals:**

| Context | Global KV f16 | Global KV q8_0 (×0.53) | + SWA (f16, fixed) | Total f16 |
|---|---|---|---|---|
| 8k | 128 MiB | 68 MiB | 40 MiB | **168 MiB** |
| 32k | 512 MiB | 272 MiB | 40 MiB | **552 MiB** |
| 128k | 2,048 MiB | 1,088 MiB | 40 MiB | **2,088 MiB** |

**Measurement:** llama.cpp issue **#33631** (medgemma-2-E4B-it Q4_K_M, same architecture, Vulkan, `-c 32768`) reports **context buffer = 552 MiB**, exactly the figure above. https://github.com/ggml-org/llama.cpp/issues/33631

### 9b. Weights and buffers, fully offloaded (`-ngl 99`)

The same #33631 log at 32k context:

| Buffer | Size | Detail |
|---|---|---|
| **Device (VRAM) total** | **4,338 MiB** | |
| model | 3,167 MiB | transformer blocks plus the tied output copy of `token_embd` (#31394) |
| context (KV) | 552 MiB | |
| compute | 619 MiB | large because of 262k-vocab logits × ubatch |
| **Host (RAM) total** | **2,837 MiB** | |
| model | 2,730 MiB | `token_embd` 525 MiB (Q6_K) + `per_layer_token_embd` 2,205 MiB (Q6_K) |
| compute | 107 MiB | |

### 9c. Fit on a 6 GB GPU (5–5.5 GB budget)

| Config (Q4_K_M, FA on, `-ngl 99`) | VRAM | Fits 5–5.5 GB? |
|---|---|---|
| 8k, f16 KV | about 4,338 − 384 = **about 3,950 MiB (3.86 GiB)** [est] | **Yes**, with about 1.2 GB headroom |
| 32k, f16 KV | **4,338 MiB (4.24 GiB)** [measured, twin] | **Yes**, with about 0.9 GB headroom |
| 32k, q8_0 global KV | about 4,100 MiB [est] | Yes |
| 128k, f16 KV | about 5,874 MiB [est] | **No** |
| 128k, q8_0 global KV | about 4,914 MiB [est] | Borderline. Depends on driver/desktop overhead and FA with head_dim 512 on CUDA (not verified; open FA bugs) |

**Real-world 6 GB report:** an RTX 2060 Mobile 6 GB user ran E4B QAT UD-Q4_K_XL at **ctx 131072** with q8_0 KV and `-ot per_layer_token_embd=CPU`. It crashed only when MTP drafting was enabled (#32935).

**Higher quants (VRAM part only)** [est; block share is about 60% of the file, the rest is PLE and embeddings]:
- Q5_K_M adds about 0.35 GB of VRAM over Q4_K_M; 32k still fits (about 4.6 GiB).
- Q6_K adds about 0.6 GB (about 4.9 GiB at 32k), tight.
- Q8_0 adds about 1.4 GB (about 5.6 GiB at 32k), which does **not** fit 6 GB with headroom. Keep Q8 for 8 GB+ cards.

**Host RAM for PLE and embeddings:**
- About 2.8 GB with Q6_K embeddings (as in #33631).
- About 1.9–2.1 GB if PLE is Q4_0 [est: 2.82B × 4.5 bits / 8 ≈ 1.59 GB, plus `token_embd`].
- Close to zero for PLE with `-lzm direct` (#30772), at the cost of disk reads per token.

### 9d. CPU / iGPU laptop (8–16 GB RAM)

**Whole model in RAM.** At Q4_K_M: file about 5.0 GB + KV 0.17–0.55 GB + compute about 0.7 GB = **about 6–6.3 GB at 8k–32k** [est].
- On a 16 GB laptop: **comfortable**.
- On 8 GB: **tight but possible**, using `-lzm direct` (PLE on disk, peak RSS about 1.4 GiB at Q8_0 per #30772) or the official QAT Q4_0.

**Apple Silicon unified memory:** the same figures apply. 16 GB Macs are comfortable.

## 10. Speed

| Hardware | Runtime / quant | Prefill t/s | Decode t/s | Source |
|---|---|---|---|---|
| Apple M4 Pro (Metal) | llama.cpp, QAT Q4_0 (4.79 GiB) | pp512 **1,318.6** (was 806 before #31356); pp8192 1,213 | tg128 **63.6** | PR #31356 [ind] |
| Apple M4 Pro (CPU only) | llama.cpp, QAT Q4_0 | pp512 543 | 65.2 | PR #31356 |
| Snapdragon (S26+, HTP) | llama.cpp, QAT Q4_0 | pp512 1,995 | 19.5 | PR #31356 |
| AMD Radeon 780M iGPU (Vulkan) | llama.cpp Q4_K_M | pp512 963 → 795 (regression) | tg128 **23.5** | issue #33625 |
| RTX 5090 | llama.cpp Q8_0 | 11,852 | 166 | issue #22097 |
| RTX 3090 | llama.cpp Q8_0 | — | about 100 | issue #22097 |
| Apple M5 24 GB | llama.cpp Q8_0 | about 415–534 | (a 13% decode regression was reported, later fixed) | issue #26470 |
| Intel Lunar Lake CPU | LiteRT-LM | 173 | 16.8 | LiteRT-LM card [self] |
| Intel Lunar Lake GPU | LiteRT-LM | 1,202 | 25.1 | LiteRT-LM card |
| Apple M4 Max GPU / CPU | LiteRT-LM | 2,560 / 277 | 101 / 27 | LiteRT-LM card |
| RTX 4090 | LiteRT-LM | 7,260 | 91.2 | LiteRT-LM card |
| Arm CPU (mobile) | LiteRT-LM | 82 | 17.5 | LiteRT-LM card |

LiteRT-LM figures use 1,024 prefill and 256 decode tokens with 4 threads.

**6–8 GB NVIDIA cards:** I found **no measured llama.cpp number**.
- Estimate sites give about **23–49 tok/s** decode on an RTX 4060 8 GB [unverified]: https://modelfit.io/can-i-run/gemma4-e4b-q4-on-rtx-4060/ , https://willitrunai.com/es/can-run/gemma-4-e4b-on-rtx-4060-8gb
- My expectation [est]: about **40–60 tok/s** decode on a 4060/3060-class card. The weights read per token are about 2.6 GB and these cards have about 270–360 GB/s of memory bandwidth.
- The MTP drafter can add 1.5–2× in principle, but see the 6 GB crash reports (#32935).

## 11. Fine-tuning

**Checkpoints**
- **Base:** `google/gemma-4-E4B` (true pre-trained checkpoint).
- **Instruct:** `google/gemma-4-E4B-it`.
- Unsloth mirrors: `unsloth/gemma-4-E4B`, `unsloth/gemma-4-E4B-it`, and `-bnb-4bit` versions of each.
- `-qat-q4_0-unquantized` is **instruct-derived**. Use it only to keep Q4 quality after SFT, not as a base.

**Tooling and known issues**

*Unsloth*
- Supports Gemma 4 SFT, GRPO and vision.
- PR #20914: LoRA training directly on Gemma 4 GGUFs.
- #17888 / #17946 / #18294: DDP, FSDP2 and pipeline-parallel fixes for PLE and KV-shared layers (an fp16 gradient blow-up was fixed).
- **Issue #7903:** the base model tokenizer has no `add_bos_token`, and output degenerates without `<bos>`. Add BOS explicitly. https://github.com/unslothai/unsloth/issues/7903
- Issue #12708: think toggle bug on the QAT GGUF.

*TRL*
- **#8104** (closed 2026-12-01): AsyncGRPO failed because FlashAttention supports head_dim ≤ 256, but the global layers use **head_dim 512**. Use SDPA/eager or a patched FA for RL. https://github.com/huggingface/trl/issues/8104
- #8095 → #8493 (2026-11-20): assistant-only loss for Gemma 4 templates.
- #8521: tool suffix fix.
- #8861 / #8865: FA refusal on image inputs.

*Axolotl*
- #3701: shared-KV keyed by `layer_type` on transformers ≥ 5.8.
- #3708: Liger RMSNorm crash.
- #3596: VRAM leak when saving.

*transformers (needs ≥ 5.5)*
- #45953: strip the `language_model.` prefix to load into `Gemma4ForCausalLM` (text-only).
- #45874: costly reverse embedding lookup with `inputs_embeds`.
- #49640: stop prefill at the last KV-owning layer.
- #51566: PLE under tensor parallel.

**Quirks to plan for**
1. **Global head_dim 512** limits FlashAttention kernels, in both training and inference.
2. **The KV-shared last 18 layers** and **PLE** need recent versions of every tool. Pin versions.
3. Fine-tuning breaks the match with the **MTP drafter** (acceptance drops) and with **QAT** (Q4 quality drops). Retrain the drafter and/or re-run QAT, or accept plain Q4_K_M; the Q4_K_M loss is small per §7b.
4. **Ideas:**
   - Freeze PLE during LoRA/SFT, so the large PLE shard stays identical to Google's and can be shipped as a separate shared file (`--ple`, #31185).
   - Strip the vision and audio towers for a text-only build.
5. **Use the re-tokenised repos** (after 2026-11-03 glitch-token fix) for training data and conversion.
6. **The tool format is custom.** Training data must be rendered with the official `chat_template.jinja` (tool declarations in the system turn, `<|"|>` strings), or llama.cpp's parser will not match it.

**Evidence that post-training helps:**
- NVIDIA's Bolt-E4B raised Tau2 from 38.5 to 55.1 and IFBench from about 43 to 63.8 on this architecture.
- A community QLoRA raised BFCL V4 from 34.8 to 55.7 [unverified].

## 12. Strengths

- **Fits the default tier well.** About 3.9 GiB VRAM at 8k and 4.2 GiB at 32k (Q4_K_M, f16 KV, all on the GPU), measured on a twin model. The KV cache is tiny: 16 KiB/token global plus a fixed 40 MiB SWA. 128k is possible on 6 GB with q8_0 KV (reported by one user).
- **Plain Apache-2.0.** No acceptable-use policy, no caps, not gated. Renamed commercial derivatives are allowed.
- **Best-in-class restraint.** It is good at deciding *whether* to call a tool: When2Call 62.9 and RelyToolBench 61.6–67.2 lead NVIDIA's table. BFCL v3 about 66; ToolSandbox 65–69.
- **Robust to Q4.** There is an official QAT Q4_0 GGUF and a Q4_K_M loss of about 0–4 points. An official MTP drafter is available for speed.
- **Mature llama.cpp support since launch day** (PR #21309; 1.0.0 release), with official ggml-org GGUFs. mistral.rs supports it natively.
- **Fast on Apple Silicon** (about 63 tok/s decode, about 1,300 t/s prefill on M4 Pro). Usable on iGPU (about 23 tok/s on a 780M).
- **Native system role, thinking switch and parallel tool calls** in the template.
- **Strong base for post-training**, as Bolt-E4B and the QLoRA result show. A true base checkpoint is available.

## 13. Weaknesses and risks

- **Weak at finishing multi-step tasks:**
  - Tau2 38.5–42.2 (versus Qwen3.5-4B 75.1).
  - τ³ 33.5; τ³-Banking 4.1.
  - MCP-Atlas 6.2.
  - AA τ²-Telecom 20.8.
  - AgentIF 21.9.
  - BFCL V4 31.7–48.3 across third-party runs.
- **Long context collapses past 64K:** RULER-128K 18.8, MRCR 128k 25.4%, NoLiMa 2.3. The advertised 128K is not usable for retrieval-heavy work.
- **Custom, non-JSON tool syntax.** llama.cpp has open grammar/parser bugs (#32561 loops; #32362). Fixes keep landing (template revised 4 times, tokenizer fixed 2026-11-03), so we must pin versions and add our own validation.
- **Rust runtimes:**
  - candle is broken for E4B (#3967 open; GGUF PR unmerged).
  - mistral.rs GGUF support is "E2B first", with no E4B smoke test, and has open hang/panic bugs.
  - In practice llama.cpp (through bindings or a sidecar) is the only solid path.
- **Memory shape:**
  - About 2–2.8 GB of host RAM is needed for the PLE and embeddings, on top of VRAM.
  - The compute buffer is large (619 MiB at 32k) because of the 262k vocabulary.
  - Files are about 5 GB at Q4 for a "4B" model, which costs download size.
- **6 GB reliability:** open CUDA crash reports on an RTX 2060 Mobile 6 GB with MTP + q8_0 KV (#32935, #32900), and with FA on Windows (#34157). `-ot` is ignored with `--fit on` (#33908).
- **Training friction:**
  - head_dim 512 breaks FlashAttention in GRPO (TRL #8104).
  - The base tokenizer lacks BOS (Unsloth #7903).
  - The KV-shared layers and PLE need recent tool versions.
  - The QAT checkpoint and MTP drafter must be redone after fine-tuning.
- **Instruction-following beyond IFEval is mediocre:** IFBench 28–45, MultiChallenge 39–42.
- **No LICENSE file in the repos** (discussion #44), and the licence page was unverifiable from here.

## 14. Verdict

**Not disqualified.** It is a solid candidate for the **default (6 GB / laptop) tier**:
- Memory fits with headroom at 8k and 32k.
- The licence is the cleanest possible.
- Restraint and selection behaviour are good and survive Q4.

It is a **challenger rather than the clear winner**. Out of the box it trails Qwen3.5-4B badly on task completion (Tau2) and is weak at long context past 64K. The shipping runtime would need to be llama.cpp, pinned, with our own tool-call validation.

**If chosen:**
- Fine-tune from `google/gemma-4-E4B` (base) or `-it`, with BOS fixed.
- Train on multi-step tool trajectories (Bolt-E4B shows +17 points on Tau2 is achievable).
- Keep context at 32k by default.
- Freeze PLE.
- Ship Q4_K_M (or redo QAT) without MTP on 6 GB Turing cards until #32935 is fixed.

## Raw evidence

Saved under `docs/sakura/research/models2026/dive2raw/`:
- `config_it.json`, `config_base.json`
- `chat_template_it.jinja`, `tokcfg_it.json`, `tree_it.json`
- `README_it.md`, `README_base.md`, `README_qat.md`
- the HF API JSON files
- `bolt_README.md`, `lfm3_README.md`, `minicpm5_2b_README.md`, `litert_README.md`, `assistant_README.md`
- `lic/apache.txt`

**Blocked from this container:**
- ai.google.dev (licence page)
- arxiv.org
- artificialanalysis.ai
- ollama.com
- the HF CDN range reads for GGUF headers
- GitHub REST `repos/` and `gists/` (GitHub search API used instead)
