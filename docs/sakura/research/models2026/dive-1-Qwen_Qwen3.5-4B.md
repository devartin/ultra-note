# Deep dive: Qwen/Qwen3.5-4B (role: default 6 GB tier, primary candidate)

Analyst date: 2026-12-15. All facts carry a source. Evidence tags:
**[V]** verified by me from a primary source (Hugging Face API/files, GitHub API, official card);
**[S]** secondary source (third-party page, search summary), not independently verified;
**[E]** my own estimate/arithmetic; **[U]** could not verify (host blocked or no source found).

Raw files fetched for this dive (small text files only, no weights) are in
`docs/sakura/research/models2026/raw-q35-4b/`.

---

## 0. Verdict (TL;DR)

**Do not disqualify. Qwen3.5-4B remains the strongest 2026 candidate for the default 6 GB tier.**

- 2026 model (public 2 March 2026), Apache-2.0 for both Base and instruct, so a renamed commercial fine-tune is allowed.
- Hybrid Gated DeltaNet means only 8 of 32 layers keep a KV cache: **32 KiB/token at f16** plus a constant **50.25 MiB** recurrent state. Q4_K_M weights are 2.55-2.82 GiB.
- **32k context fully offloaded comes to about 4.1-4.4 GiB.** That fits a 6 GB card with headroom. Q6_K at 32k is about 4.8 GiB and also fits. 128k needs a q8_0 KV cache and is borderline at about 5.2-5.5 GiB.
- It has the best multi-turn tool use and long-context results in its class under NVIDIA's independent single harness:
  - Tau2 75.06
  - BFCL-v3 70.95
  - ToolSandbox 69.54
  - RULER-64K 95.15
  - LongBench v2 (48K) 59.93
- It has three real weaknesses that the training plan must target:
  1. **Restraint and hallucinated tool use** (When2Call MT 37.85, RelyToolBench 43.35, IHEval 60.57). A naive LoRA on xLAM made the irrelevance category 38 pp worse.
  2. **Agentic score drops at Q4_K_M** (Tau2 75.06 to 61.74).
  3. **Runtime friction from the hybrid state.** There is no KV-shift cache reuse, prefix reuse depends on about 50 MiB checkpoints, draft-model speculation is slower than no speculation, Candle has no support, and mistral.rs cannot load its GGUF.
- **Base vs instruct:** the pipeline names `Qwen/Qwen3.5-4B-Base`. That is legal and clean for identity, but it gives up Qwen's large-scale agentic RL (the self-reported TAU2 79.9 belongs to the instruct model). I recommend running both as an A/B (Base+SFT+RL against instruct+SFT+RL) before committing (section 12).
- No newer Qwen small dense model exists as of today. Qwen3.6, Qwen3.8 and Qwen4 open weights are 27B or larger, or 35B-A3B MoE (section 1).

---

## 1. Identity, release date, variants

| Item | Value | Source |
|---|---|---|
| Instruct repo | `Qwen/Qwen3.5-4B` (pipeline tag `image-text-to-text`, a VLM) | [V] https://huggingface.co/api/models/Qwen/Qwen3.5-4B |
| Base repo | `Qwen/Qwen3.5-4B-Base` | [V] https://huggingface.co/api/models/Qwen/Qwen3.5-4B-Base |
| HF createdAt (instruct) | 2026-02-27T14:45:03Z; lastModified 2026-03-02T00:52:52Z | [V] HF API |
| HF createdAt (Base) | 2026-02-27T13:20:09Z; LICENSE file added 2026-04-23 | [V] HF API, https://huggingface.co/api/models/Qwen/Qwen3.5-4B-Base/commits/main |
| Public announcement | 2 March 2026 ("Qwen 3.5 Small Model Series": 0.8B/2B/4B/9B plus Base versions) | [S] https://www.marktechpost.com/2026/03/02/alibaba-just-released-qwen-3-5-small-models-a-family-of-0-8b-to-9b-parameters-built-for-on-device-applications/ ; https://gigazine.net/gsc_news/en/20260303-qwen-3-5-small |
| Citation in card | "Qwen3.5: Towards Native Multimodal Agents", Qwen Team, February 2026, https://qwen.ai/blog?id=qwen3.5 | [V] model card |
| Downloads / likes | instruct 3,466,237 / 1,348; Base 199,883 / 133 | [V] HF API (2026-12-15) |
| Newer Qwen small dense? | No. Newest Qwen open weights are Qwen3.6-27B and 35B-A3B (Apr 2026), Qwen3.8-27B / Flash-Next / 2.4T (Aug 2026) and Qwen4-35B-A3B (2026-12-03). None is under 9B. Qwen has promised smaller Qwen4 weights but given no date. | [V] https://huggingface.co/api/models?author=Qwen&sort=createdAt ; [S] https://thenewstack.io/alibaba-qwen4-open-weights/ |

**Base vs instruct:**
- Both repos have identical `config.json` and the same chat template (the Base template differs only by a trailing newline). The template is in the Base `tokenizer_config.json` [V].
- The Base card says: "The intended use cases are fine-tuning, in-context learning experiments, and other research or development purposes, not direct interaction. However, the control tokens, e.g., `<|im_start|>` and `<|im_end|>` were trained to allow efficient LoRA-style PEFT with the official chat template, mitigating the need to finetune embeddings" [V] https://huggingface.co/Qwen/Qwen3.5-4B-Base/raw/main/README.md

---

## 2. Parameters and architecture (from config.json)

Source: [V] https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/config.json (identical to the Base config).

- `architectures: Qwen3_5ForConditionalGeneration`, `model_type: qwen3_5` (text sub-config `qwen3_5_text`).
- **Layers:** 32. `layer_types` is 3 x `linear_attention` then 1 x `full_attention`, repeated 8 times (`full_attention_interval: 4`). So there are **24 Gated DeltaNet layers and 8 gated-attention layers.**
- hidden_size 2560; FFN intermediate 9216 (SiLU, gated); every layer has a dense FFN (no MoE in the 4B).
- **Gated attention (8 layers):** 16 Q heads, **4 KV heads**, head_dim **256**, `attn_output_gate: true`, partial rotary factor 0.25 (64 RoPE dims), interleaved M-RoPE sections [11, 11, 10], rope_theta 1e7.
- **Gated DeltaNet (24 layers):** 16 QK heads and 32 V heads, head dims 128/128, causal conv kernel 4, `mamba_ssm_dtype: float32`.
- **Vocabulary:** 248,320 (padded). Embeddings are tied (`tie_word_embeddings: true`).
- **MTP:** `mtp_num_hidden_layers: 1`. One multi-token-prediction block ships in the checkpoint (`mtp.*` tensors) [V] `model.safetensors.index.json`.
- **Vision tower:** 24 blocks, width 1024, patch 16, outputs into 2560.

**Parameter counts:**
- Safetensors total is **4,659,865,088** (BF16 4,659,861,248 + F32 3,840). This includes the vision tower and MTP [V] HF API.
- **The text LM alone is 4,205,751,296** [V] HF GGUF metadata (`gguf.total` for `ggml-org/Qwen3.5-4B-GGUF`, architecture `qwen35`). My per-tensor arithmetic gives the same number exactly:
  - Embedding: 248,320 x 2,560 = 635,699,200
  - FFN: 32 x 70,778,880
  - Attention layers: 8 x 36,700,672
  - GDN layers: 24 x 42,139,840
  - Plus norms
- So about 0.45 B sits in vision plus MTP. Non-embedding LM parameters are about 3.57 B. The embedding/head is about 15 % of the LM [E].
- Tensor names, which matter for LoRA targeting:
  - GDN layers: `linear_attn.{in_proj_qkv,in_proj_z,in_proj_a,in_proj_b,conv1d,A_log,dt_bias,norm,out_proj}`
  - Attention layers: `self_attn.{q_proj,k_proj,v_proj,o_proj,q_norm,k_norm}`
  - MLP: `mlp.{gate,up,down}_proj` [V] safetensors index

**Context:**
- `max_position_embeddings: 262144`. The card says: "Context Length: 262,144 natively and extensible up to 1,010,000 tokens" (YaRN, factor 4) [V] card.
- The card also says: "we advise maintaining a context length of at least 128K tokens to preserve thinking capabilities". This is a serving recommendation for thinking mode, not a hard requirement [V].

**Sister models share the cache geometry:** Qwen3.5-9B has the same 32-layer / 8-attention layout, KV 4x256 and GDN 16/32x128 [V] https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/config.json. Its KV cost per token and its state size are therefore **identical** to the 4B. This makes the 9B the natural optional 8-12 GB tier with the same runtime code and the same vocabulary.

---

## 3. Chat template and tool-calling format (read in full)

Source: [V] https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/chat_template.jinja (and the same template in the Base `tokenizer_config.json`).

**Tools in the prompt.** When `tools` is passed, the template opens a system turn:

```
# Tools

You have access to the following functions:

<tools>
{tool JSON 1}
{tool JSON 2}
</tools>

If you choose to call a function ONLY reply in the following format with NO suffix:

<tool_call>
<function=example_function_name>
<parameter=example_parameter_1>
value_1
</parameter>
...
</function>
</tool_call>

<IMPORTANT>
Reminder:
- Function calls MUST follow the specified format: an inner <function=...></function> block must be nested within <tool_call></tool_call> XML tags
- Required parameters MUST be specified
- You may provide optional reasoning for your function call in natural language BEFORE the function call, but NOT after
- If there is no function call available, answer the question like normal with your current knowledge and do not tell the user about function calls
</IMPORTANT>
```

The user's system prompt is appended after this block.

**Call format.** Calls use the **Qwen3-Coder XML format**: `<tool_call><function=NAME><parameter=ARG>value</parameter>...</function></tool_call>`.
- Argument values are rendered with `tojson` only when they are mappings or sequences. Everything else is rendered with `| string`. **Strings and numbers are therefore indistinguishable on the wire** ("123" and 123 look the same).
- The parser must coerce types against the JSON schema. vLLM and SGLang use `--tool-call-parser qwen3_coder` [V] card.
- In llama.cpp the format is handled by the `peg-native` chat format [V] llama.cpp issues #20260 and #33134.

**Parallel calls.** The template loops over `message.tool_calls` and emits consecutive `<tool_call>` blocks in one assistant turn, so parallel calls are native.
- Tool results: consecutive `tool` messages are merged into **one** `user` turn holding several `<tool_response>...</tool_response>` blocks.
- **There are no call IDs.** Results are matched to calls by order [V] template.

**Thinking.**
- Thinking is on by default. The generation prompt ends with `<think>\n`.
- `enable_thinking=false` inserts an empty `<think>\n\n</think>\n\n`.
- The card says: "Qwen3.5 does not officially support the soft switch of Qwen3, i.e., `/think` and `/nothink`" [V].
- History handling: reasoning is dropped from assistant turns **before** the last real user query, but **kept** for the assistant/tool steps after it (interleaved thinking in multi-step tool loops) [V] template (`loop.index0 > ns.last_query_index`). This raises context use inside long agent loops.

**Special tokens** [V] `tokenizer_config.json`:
- `<tool_call>` 248058, `</tool_call>` 248059, `<tool_response>` 248066, `</tool_response>` 248067, `<think>` 248068, `</think>` 248069. All are added tokens but `special=false`.
- EOS is `<|im_end|>` (248046). `bos_token: null`.

**Documented quirks in runtimes.** All were reported against GGUF serving in llama.cpp [V] GitHub search API, repo ggml-org/llama.cpp:
- #20837 (closed 2026-11-14, 60 comments): "Qwen3.5 9B often prints tool calls in XML and stops when thinking is enabled - tool calls inside thinking block".
- #21118 (closed 2026-03-28): "Qwen3.5 sometimes does not emit closing `</think>` tag when calling tools".
- #22684 (closed): tool call emitted in `reasoning_content` instead of `delta.tool_calls`.
- #33134 (closed 2026-12-04): "named tool_choice is not enforced for peg-native chat format (Qwen3.5 / 3.6 XML tool calls)".
- #32348 (OPEN, 2026-11-15, RTX 4060 Laptop): "tool_choice=required fails to reach tool call with prompt-cache reuse".
- TRL #8050 (OPEN): `parse_response` puts Qwen3.5 tool calls into `reasoning_content` when the model skips the prefilled `<think>` [V] GitHub search, huggingface/trl.

**Implication for us:** own the template, the parser and the grammar in Rust.
- Constrain decoding to the XML call grammar plus the JSON schema of each tool.
- Train the model to always close `</think>` before `<tool_call>`, or run non-thinking by default.

---

## 4. Licence (full text read) and the renaming decision

The `LICENSE` file in both repos is the standard **Apache License 2.0** text, ending "Copyright 2026 Alibaba Cloud" [V] https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE and https://huggingface.co/Qwen/Qwen3.5-4B-Base/raw/main/LICENSE. The two files differ only in whitespace/CR. Card metadata: `license: apache-2.0`. **There is no NOTICE file in either repo** [V] tree listing.

Verbatim clauses:
- **Grant (commercial use, derivatives), section 2:** "each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- **Patent grant, section 3:** "...patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer the Work..." It terminates if you "institute patent litigation against any entity ... alleging that the Work ... constitutes direct or contributory patent infringement".
- **Redistribution conditions, section 4:**
  - "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and
  - (b) You must cause any modified files to carry prominent notices stating that You changed the files; and
  - (c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work...;
  - (d) If the Work includes a "NOTICE" text file ..." (not applicable: no NOTICE file).
  - "You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole, provided Your use ... otherwise complies with the conditions stated in this License."
- **Naming and trademarks, section 6:** "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."
- **Not present:** no acceptable-use policy, no monthly-active-user or revenue cap, no "must include base name in derivative name" rule, no field-of-use restriction.

**Decision: yes.** A fine-tune may be published commercially under a **new name that does not contain "Qwen"**. Not using the Qwen name is in fact the course section 6 favours.

Obligations:
- Ship the Apache-2.0 text.
- State that the weights were modified.
- Keep "Copyright 2026 Alibaba Cloud".
- Credit the base in the model card ("fine-tuned from Qwen/Qwen3.5-4B-Base"), which section 6 permits as describing origin.
- Our own modifications may carry our own copyright and licence terms.

Separate check, outside the licence: the training data used for our fine-tune (teacher outputs, datasets) must also allow commercial use.

---

## 5. Benchmarks

### 5a. Independent: NVIDIA single harness (NeMo Gym), BF16 and Q4_K_M

Source: [V] https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16/raw/main/README.md (released 2026-10-23).
- "Accuracy numbers are measured by NVIDIA under a consistent harness (NeMo Gym); they may differ from vendors' self-reported numbers."
- "Evaluations are conducted in reasoning mode except for RoleBench, EQ-Bench v3, and RULER."

| Benchmark | Qwen3.5-4B BF16 | Qwen3.5-4B Q4_K_M | (Gemma4 E4B BF16) | (Nemotron-3.5 Bolt-E4B BF16) |
|---|---:|---:|---:|---:|
| BFCL-v3 | **70.95** | 70.56 | 66.39 | 68.51 |
| When2Call Multi-Turn | 37.85 | 42.88 | 62.90 | 63.36 |
| ToolSandbox | **69.54** | 74.51 | 65.43 | 68.77 |
| Tau2-Bench | **75.06** | **61.74** | 38.50 | 55.10 |
| RelyToolBench (tool hallucination) | 43.35 | 38.34 | 61.60 | 63.16 |
| IHEval (instruction hierarchy) | 60.57 | 62.87 | 67.04 | 84.79 |
| AgentIF | 20.44 | 22.24 | 21.89 | 25.81 |
| StructEval-T | 76.01 | 76.38 | 79.27 | 80.40 |
| IFBench | 58.91 | 66.67 | 42.84 | 63.79 |
| InverseIFEval | 30.98 | 22.04 | 42.00 | 46.84 |
| MultiChallenge | 51.76 | 52.23 | 42.08 | 53.10 |
| SysBench | 67.34 | 67.90 | 65.85 | 67.88 |
| RULER (64K) | **95.15** | 95.37 | 86.55 | 86.99 |
| LongMemEval | 66.85 | 76.60 | 70.95 | 72.10 |
| LongBench v2 (48K) | **59.93** | 58.28 | 49.34 | 50.50 |
| GaRAGe | 24.66 | 31.78 | 34.73 | 42.61 |
| RAGTruth | 75.60 | 74.08 | 76.97 | 77.59 |

Reading the table:
- Qwen3.5-4B is the best of the 4B class at **multi-step agentic tool use and long context**.
- It is the worst of the four at **restraint and hallucinated tool use** (When2Call, RelyToolBench) and is weak on grounded RAG (GaRAGe).
- At Q4_K_M, Tau2 loses about 13 points.
- Several Q4 rows move *up* (When2Call, IFBench, LongMemEval). That points to large run-to-run variance, so single-run deltas of a few points are noise.

### 5b. Independent: NVIDIA Dory card (second NVIDIA harness, BF16)

Source: [V] https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16/raw/main/README.md ("measured by NVIDIA under a consistent harness (NeMo Gym / Nemo Evaluator SDK)").

| Benchmark | Qwen3.5-4B |
|---|---|
| SciCode | 25.82 |
| SWE-bench Verified | 54.7 (surprisingly high for 4B; treat with caution) |
| Terminal-Bench 2.1 | 15 |
| τ³-bench (Banking) | 5.03 |
| GDPval-AA-V2 Elo | 424 |
| GPQA Diamond | 77.71 |
| HLE | 11.31 |
| IFBench | 53.83 |
| AA-LCR | 64.7 |
| AA-Omniscience | 15.02 |

### 5c. Self-reported by Qwen (model card, instruct, default thinking mode)

[V] https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/README.md

| Area | Scores |
|---|---|
| Knowledge | MMLU-Pro 79.1, MMLU-Redux 88.8, SuperGPQA 52.9, GPQA-D 76.2 |
| Instruction following | IFEval 89.8, IFBench 59.2, MultiChallenge 49.0 |
| Long context | AA-LCR 57.0, LongBench v2 50.0 |
| Reasoning and code | HMMT Feb25 74.0, LiveCodeBench v6 55.8 |
| General agent | **BFCL-V4 50.3**, **TAU2-Bench 79.9**, VITA-Bench 22.0, DeepPlanning 17.6 |
| Visual agent | ScreenSpot Pro 60.3, OSWorld-Verified 35.6, AndroidWorld 58.6 |

Footnote: "TAU2-Bench: we follow the official setup except for the airline domain, where all models are evaluated by applying the fixes proposed in the Claude Opus 4.5 system card."

### 5d. Community evals attached to the HF repo (unverified flags)

[V] that they are attached: https://huggingface.co/api/models/Qwen/Qwen3.5-4B?expand[]=evalResults

- **SynthDCB** (X-LANCE device-control tool-use benchmark): overall pass@1 34.67 (Home 35.42, Car 36.72, Phone 29.75).
- ExtractBench (schema-guided document extraction): mean 82.43, **long docs 27.31**.
- LiquidAI IFStruct v1.0: 36.25.

### 5e. Other independent numbers (unverified)

- Artificial Analysis Intelligence Index: 27 for the 4B in reasoning mode (5 March 2026 article) [S] https://artificialanalysis.ai/articles/qwen3-5-small-models (host blocked here; search summary only).
- **The "tau2-Telecom 92.1" figure could not be verified.** Only a reseller page (92 %, "sourced from Artificial Analysis") and Dataconomy (87.7 % Tau2, non-reasoning) mention it [S] https://doubleword.ai/models/qwen3-5-4b ; https://dataconomy.com/?p=93026. Treat it as **[U]**.
- **No official BFCL leaderboard row** for Qwen3.5-4B was found [U] https://gorilla.cs.berkeley.edu/leaderboard.html (host blocked).

### 5f. Fine-tuning cautionary data point (third party)

A rank-16 LoRA on xLAM-60k (Unsloth + TRL, attention-only targets, 2,048 seq) took the base from 87.3 % to 79.0 % on a 458-item in-tree BFCL subset [V] https://huggingface.co/sukhrobnurali/tooltuned-qwen-3.5-4b/raw/main/README.md.
- The loss is concentrated in restraint: irrelevance 80 to 42 (-38 pp), live_irrelevance 98 to 78.
- Lesson: tool SFT without negative ("don't call") examples destroys restraint.
- On Qwen3.5, `q_proj,k_proj,v_proj,o_proj` exist only in the 8 attention layers. That adapter therefore never touched the 24 GDN layers' mixers.

---

## 6. Runtime support

| Runtime | Status | Evidence |
|---|---|---|
| **llama.cpp** | **Supported** (arch `qwen35`). Text support came in PR #19435 (pwilkin, merged 2026-02-08). Full series incl. vision came in PR #19468 "[MODEL] support qwen3.5 series" (JJJYmmm, merged 2026-02-10, before the weights were public). | [V] GitHub search API |
| llama.cpp, MTP | **Supported.** PR #22673 "llama + spec: MTP Support" merged 2026-05-16. Use `--spec-type draft-mtp`. Unsloth notes "`-np > 1` and `--mmproj` are not yet supported with MTP" (May 2026). | [V] https://huggingface.co/unsloth/Qwen3.5-4B-MTP-GGUF |
| llama.cpp, backends | GDN kernels exist for CPU, CUDA, HIP, Metal and SYCL. **Vulkan chunked GDN** merged 2026-11-20 (#30207; coopmat2 work #32860, 2026-11-27). WebGPU and Hexagon kernels too. A correctness fix "models: fix GDN normalization from `max` to `rsqrt`" (#28068) landed 2026-09-06. **Pin a late-2026 build** (current llama.cpp is 1.1.x). | [V] GitHub search API |
| **mistral.rs** (Rust) | **Partial.** Safetensors Qwen3.5 (text/MoE/VL, `HybridCache`, hybrid prefix cache) in PR #1993 (merged 2026-03-14). CUDA perf and tool-call format in #2196 (2026-06-07). MTP in #2372 (2026-08-15). **GGUF `qwen35` does not load:** issue #2125 is open ("Unknown GGUF architecture `qwen35`") and PR #2129 (quantised GGUF path) is still open. You would use ISQ/UQFF from safetensors instead. | [V] GitHub search API |
| **candle** (Rust) | **Not supported upstream.** Issue #3393 and PRs #3396 / #3461 are open. #3869 and #3821 were closed unmerged. Separate GDN CUDA/Metal kernel PRs (#3890, #3897, #3906) are open. | [V] GitHub search API |
| ONNX | Community exports only, e.g. `onnx-community/Qwen3.5-4B-ONNX` (2026-03-02; fp32/fp16/q4/q4f16 decoder + embed + vision) and `onnx-community/Qwen3.5-4B-ONNX-OPT` (2026-04-22). AMD Ryzen AI NPU builds exist (`amd/Qwen3.5_4B_rai_1.9.0_npu`). How well these run through the Rust `ort` crate is untested. | [V] HF API |
| MLX (Apple) | `mlx-community/Qwen3.5-4B-MLX-8bit` and others | [V] HF API |
| transformers / vLLM / SGLang | transformers support merged 2026-02-09 (#43830). Card gives vLLM/SGLang commands with `--tool-call-parser qwen3_coder` and a vLLM `--language-model-only` flag. | [V] card, GitHub search |

**Official GGUF.** Qwen did **not** publish a `Qwen/Qwen3.5-4B-GGUF` (the request returns an auth/not-found error) [V]. Available builds:
- `ggml-org/Qwen3.5-4B-GGUF` (llama.cpp org, auto-converted, created 2026-11-12): BF16, Q4_K_M 3.03 GB, Q8_0 4.48 GB, `mmproj-*`, and separate `mtp-*` GGUFs [V].
- Community builds: `unsloth/Qwen3.5-4B-GGUF` (2026-03-02, Q2-Q8 + UD), `unsloth/Qwen3.5-4B-MTP-GGUF` (2026-05-13), `bartowski/Qwen_Qwen3.5-4B-GGUF`, `lmstudio-community/Qwen3.5-4B-GGUF` [V].
- QAT/GSQ variants exist (`ISTA-DASLab/Qwen3.5-4B-GGUF-GSQ`, `QUASAR-QAT/Qwen3.5-4B-QUASAR-Q4_0-GGUF`) [V] HF search.

**Hybrid-state caveats in llama.cpp server** [V] GitHub search API:
- **#32316 (OPEN):** "cache reuse disabled for IMROPE models (Qwen3.5)". `--cache-reuse` (KV shifting) is silently disabled because Qwen3.5 uses IMROPE. Exact-prefix reuse relies instead on **context checkpoints**.
- **#34250 (OPEN):** "A Qwen3.5-9B checkpoint is 50.25 MiB, and the server creates about two per request". These are held in host memory and add about 38 ms per request on an H200. The 4B has identical GDN geometry, so the figure applies (it also matches my arithmetic in section 7).
- **#21903 (closed 2026-07-13):** tool-calling turns used to force full prompt re-processing.
- **#32776 (OPEN, 2026-11-22):** classic draft-model speculation makes Qwen3.5-4B **slower**: x0.41 (RTX 3070) and x0.46 (RTX 4070) at 56 % acceptance, against x0.82-0.90 for dense Qwen3-4B. Use MTP, not a separate draft model.
- **Implication for an embedded Rust runtime:** prefix caching must snapshot the recurrent state at chosen boundaries (system prompt + tool schema, each turn) rather than truncate a KV cache. This is harder than for a pure-attention model, but it is a known pattern.

---

## 7. Memory: weights + KV + recurrent state

**Weights (text-only GGUF, no mmproj, no MTP)** [V] HF tree sizes:

| File | Bytes | GiB |
|---|---:|---:|
| unsloth Q4_K_M | 2,740,937,888 | 2.553 |
| lmstudio Q4_K_M | 2,707,513,696 | 2.522 |
| bartowski Q4_K_M | 3,013,027,808 | 2.806 |
| ggml-org Q4_K_M | 3,032,091,584 | 2.824 |
| unsloth UD-Q4_K_XL | 2,912,109,728 | 2.712 |
| unsloth Q5_K_M | 3,143,656,608 | 2.928 |
| unsloth Q6_K | 3,525,956,768 | 3.284 |
| bartowski Q6_K | 3,805,358,048 | 3.544 |
| Q8_0 | 4,482,403,488 | 4.175 |
| BF16 | 8,424,393,632 | 7.846 |

- The vision projector (`mmproj`, 0.37-0.68 GB) is optional and should be left out for a text assistant.
- The MTP-included Q4_K_M is 2,834,975,040 B, about 94 MB more [V].

**KV cache (only the 8 attention layers)** [E from V config]:
- Per token: 8 layers x 2 (K,V) x 4 KV heads x 256 dims x 2 B (f16) = **32,768 B = 32 KiB/token**.
- With q8_0 KV (34 B per 32 elements): 17,408 B/token. With q4_0: 9,216 B/token.

| Context | f16 KV | q8_0 KV | q4_0 KV |
|---|---:|---:|---:|
| 8,192 | 256 MiB | 136 MiB | 72 MiB |
| 32,768 | 1,024 MiB | 544 MiB | 288 MiB |
| 65,536 | 2,048 MiB | 1,088 MiB | 576 MiB |
| 131,072 | 4,096 MiB | 2,176 MiB | 1,152 MiB |
| 262,144 | 8,192 MiB | 4,352 MiB | 2,304 MiB |

**Recurrent state (24 GDN layers, constant regardless of context)** [E]:
- SSM state: 24 x 32 V-heads x 128 x 128 x 4 B (fp32) = 48 MiB.
- Conv state: 24 x 3 x 8,192 channels x 4 B = 2.25 MiB.
- **Total 50.25 MiB per sequence.** This exactly matches the measured 50.25 MiB checkpoint for the identical-geometry 9B in llama.cpp #34250 [V].
- Each prefix-cache checkpoint costs the same 50.25 MiB in host RAM.

**Fully offloaded totals** = weights + KV + 50.25 MiB state + about 0.5 GiB compute buffers. The 0.5 GiB is [E]; the CUDA context, about 0.3 GiB, is outside this budget.

| Quant | 8k f16 | 32k f16 | 128k f16 | 8k q8 | 32k q8 | 128k q8 |
|---|---:|---:|---:|---:|---:|---:|
| unsloth Q4_K_M | **3.35 GiB** | **4.10 GiB** | 7.10 | 3.23 | 3.63 | **5.23** |
| ggml-org Q4_K_M | 3.62 | 4.37 | 7.37 | 3.51 | 3.90 | 5.50 |
| unsloth Q5_K_M | 3.73 | 4.48 | 7.48 | 3.61 | 4.01 | 5.60 |
| unsloth Q6_K | 4.08 | **4.83** | 7.83 | 3.97 | 4.36 | 5.96 |
| Q8_0 | 4.97 | 5.72 | 8.72 | 4.86 | 5.25 | 6.85 |

**Fits a 6 GB card fully offloaded?** Against the owner's 5-5.5 GB budget:
- **8k:** yes, at every quant up to Q8_0.
- **32k:** yes at Q4_K_M, Q5_K_M and Q6_K with f16 KV. Q8_0 needs q8 KV and is borderline.
- **64k:** Q4_K_M with f16 KV is about 5.1 GiB, borderline; with q8 KV it is about 4.2 GiB and fits.
- **128k:** fits only at Q4 with q8_0 KV (about 5.2-5.5 GiB, borderline) or with q4_0 KV (about 4.2 GiB, quality risk).
- On Windows, a dGPU that also drives the display loses a further 0.3-0.8 GB. Optimus laptops normally leave the dGPU free.

**CPU or iGPU laptop with 8-16 GB RAM:** Q4_K_M at 32k needs about 3.9-4.1 GiB of RAM for the model process [E].
- 16 GB: comfortable.
- 8 GB with OS and app: workable at 8-16k, tight at 32k.

**Training-time memory note:** with a 248k vocabulary, full logits at 8k sequence length are 248,320 x 8,192 x 2 B = **4.07 GB in bf16, 8.1 GB if upcast to fp32** [E]. Use chunked or fused cross-entropy.

---

## 8. Speed

**Measured on GPU, llama.cpp b12602, Q4_K_M, temp 0, thinking off, 4k context, 160 new tokens** [V] llama.cpp #32776:
- **RTX 3070 8 GB: 99.1 tok/s** generation.
- **RTX 4070 12 GB: 116.7 tok/s.**
- For comparison, dense Qwen3-4B ran at 111.6 and 136.6 tok/s on the same cards, so the hybrid is about 11-15 % slower to decode at short context.

**6 GB cards, scaled by memory bandwidth from the 3070 figure (448 GB/s)** [E]:

| Card | Bandwidth | Estimated generation |
|---|---:|---:|
| RTX 2060 6 GB / RTX 3060 Laptop 6 GB | 336 GB/s | about 70-75 tok/s |
| RTX 4050 Laptop 6 GB / RTX 3050 Laptop 6 GB | about 192 GB/s | about 40-45 tok/s |
| RTX 3050 6 GB desktop | 168 GB/s | about 35-38 tok/s |

**Other GPU figures:**
- [S] A guide reports 25-40 tok/s on a "6 GB 3060". It is anecdotal and found only through search.
- [S] Calculator estimates of 48-76 tok/s for 8-12 GB cards are not measurements.

**Apple Silicon 8 GB (M1)** [S]:
- oMLX community run: 21.6 tok/s generation and 143.6 tok/s prompt at 4k, 3.9 GB peak.
- Ollama: 10.2 tok/s (M1 7-core GPU) and 16.5 tok/s (MLX runner).
- Sources: https://omlx.ai/benchmarks/rv5377lu and https://modelfit.io/r/w7t4dmizit/ (search summaries; hosts blocked here).

**CPU-only laptops:** no clean measurement found [U].
- Bandwidth bound with about 2.6-2.8 GB read per token [E]:
  - DDR5-5600 dual channel: about 10-18 tok/s.
  - DDR4-3200: about 6-10 tok/s.
- **Prefill is the real problem on CPU.** At roughly 50-200 tok/s, a 32k prompt takes about 3-10 minutes [E]. The M1 MLX prompt rate of about 144 tok/s puts a 32k prompt at about 4 minutes.
- So on non-GPU laptops, tools must keep the working context small (retrieve and aggregate in Rust, feed summaries), and prefix and state caching is essential.

**MTP self-speculation:** Unsloth says "~1.5-2x faster generation" [V] MTP GGUF card. That claim is generic and was not measured on a 4B or on 6 GB cards [U]. The PR author reports about 75 % acceptance with 3 drafts on Qwen3.6 27B/35B [V] #22673.

---

## 9. Fine-tuning tooling and quirks

**transformers**:
- `Qwen3_5ForCausalLM` (text-only) exists alongside `Qwen3_5ForConditionalGeneration` [V] modeling_qwen3_5.py (raw.githubusercontent.com, main).
- `Qwen3_5ForCausalLM` drops `^mtp.*` and `^model.visual.*` on load. **Anything trained through transformers loses the MTP head** unless it is grafted back or retrained [V] same file, `_keys_to_ignore_on_load_unexpected`. Axolotl has the matching open issue #4141, "merging adapter carries mtp weight from base model" [V] GitHub search.
- GDN fast paths come from hub kernels (`fla` `chunk_gated_delta_rule` / `fused_recurrent_gated_delta_rule`, `causal_conv1d`) with pure-torch fallbacks. The fallback is slow, so install the kernels [V] modeling file.
- **Packing:** sequence boundaries must reach the GDN kernels via `cu_seq_lens_q`. Otherwise the recurrent state leaks across packed samples. Fixed in transformers #45034 (merged 2026-05-13) [V].
- TRL still has an OPEN bug: #8499, "AsyncDistillation carries gated DeltaNet state across packed samples (wrong Qwen3.5 student log-probs, no warning)" [V].
- TRL #8923 (open): AsyncGRPO tree packing holds about 3 GB per process at GDN head dim 256 [V].

**Unsloth:** has a dedicated Qwen3.5 guide and notebooks [V] link in https://huggingface.co/unsloth/Qwen3.5-4B-GGUF.
- Docs list **bf16 LoRA VRAM: 0.8B 3 GB, 2B 5 GB, 4B 10 GB, 9B 22 GB** [S] (search summary of unsloth.ai docs; host blocked).
- A third-party card states "Unsloth advises against 4-bit quant for Qwen 3.5". Use bf16 LoRA or full fine-tuning, not QLoRA [S] tooltuned card.
- Recent fixes: #22236 (2026-12-08) "Qwen3.5: honor an explicit flex_attention request"; #21997 (2026-12-10) keeps the Qwen3.5 tokenizer pre-tokenizer under transformers 5.x; #21395 LoRA GGUF export for fused base GGUFs [V].

**Axolotl:** has GDN-aware packing ("Linear Attention Packing fixes" #4030; tree-recurrence prefix-shared packing #4214) and gated-delta context parallelism ("ringmaster", #4102, #4349) [V].

**NVIDIA NeMo AutoModel:** has a Qwen3.5-4B coverage page [S] (host blocked). **TRL** has a GRPO + OpenReward notebook PR on Qwen3.5-4B (#5747, open) [V].

**LoRA to GGUF:** llama.cpp fixed a LoRA conversion crash from the V-head reorder (#28324, merged 2026-09-30). Earlier converters produced wrong adapters (#23969). Merging full weights before converting is the safer route [V].

**Recommended LoRA targets [E]:** all of
- `in_proj_qkv`, `in_proj_z`, `out_proj` (GDN)
- `q_proj`, `k_proj`, `v_proj`, `o_proj` (attention)
- `gate_proj`, `up_proj`, `down_proj`

Not attention-only. Better still, full fine-tuning: about 4.2 B parameters is feasible on one 80 GB GPU with an 8-bit optimiser or ZeRO.

**Further quirks:**
- Thinking-by-default: decide training-time policy for `<think>` (always empty for fast tool turns, or short reasoning) and keep the template's history rule consistent.
- Identity: the instruct model self-identifies as Qwen. Starting from Base avoids most of that, but either way an identity SFT set is needed.
- The 248k vocabulary needs chunked loss (section 7).

---

## 10. Strengths for this use case

1. **2026, Apache-2.0, renaming allowed.** No caps and no acceptable-use policy. The Base checkpoint is published.
2. **Smallest working-memory footprint for long context in class.** It needs 32 KiB/token KV plus a 50 MiB fixed state, so 32k context fits a 6 GB card at Q4-Q6 with headroom. The same runtime and vocabulary scale to the 9B for an 8-12 GB tier (identical cache cost).
3. **Best independent multi-turn agentic and long-context scores among 4B models:** Tau2 75.06, ToolSandbox 69.54, BFCL-v3 70.95, RULER-64K 95.15, LongBench v2 59.93 (NVIDIA harness).
4. **Native, documented tool format** (Qwen3-Coder XML) with parallel calls. Qwen trained it with large-scale agentic RL (card). Mature parsers exist in vLLM, SGLang and llama.cpp.
5. **Strong instruction following and knowledge for its size:** IFEval 89.8, MMLU-Pro 79.1, GPQA-D 76-78.
6. **Broad runtime coverage through llama.cpp** (CUDA, Metal, Vulkan, SYCL, CPU), plus MTP self-speculation and a large quantisation ecosystem.
7. **Large fine-tuning ecosystem and many published derivatives.** TRL, Unsloth and Axolotl have explicit GDN handling. NVIDIA used the 4B as the base of a speculative draft model (`nvidia/Qwen3.5-4B-Qwen3.8-27B-Draft`) [V] HF API.

## 11. Weaknesses and risks

1. **Restraint and hallucinated tool use is the class worst:**
   - When2Call MT 37.85 and RelyToolBench 43.35, against about 62-63 for Gemma4-E4B and Nemotron-3.5 Bolt.
   - IHEval 60.57 (instruction hierarchy). This matters because user documents are untrusted input.
   - InverseIFEval 30.98; GaRAGe 24.66.
   - Naive tool SFT worsened irrelevance by 38 pp.
2. **Quantisation sensitivity on agentic tasks:** Tau2 75.06 to 61.74 at Q4_K_M. Mitigations: ship Q5_K_M/Q6_K (they fit at 32k), use QAT or imatrix quants, and evaluate the shipped quant, not BF16.
3. **Hybrid-state runtime friction:**
   - No KV-shift cache reuse (llama.cpp #32316, open).
   - About 50 MiB checkpoints per prefix snapshot.
   - Draft-model speculation slows decoding (#32776).
   - Past tool-turn re-prefill bugs.
   - Thinking/tool-call parsing bugs (`</think>` missing, calls inside think).
   - Named `tool_choice` enforcement only fixed 2026-12-04.
4. **Rust-native runtimes lag:** Candle has no upstream support, and mistral.rs cannot load `qwen35` GGUF (safetensors with ISQ only). In practice the path is llama.cpp through Rust bindings.
5. **CPU-only prefill is slow** (minutes for 32k). Long-context claims only become usable UX on a GPU or Apple Silicon.
6. **It is a VLM checkpoint.** It carries about 0.45 B of vision and MTP weights. Training through transformers drops MTP, so you lose MTP speed unless you retrain or graft the head.
7. **Thinking-by-default verbosity:** the card recommends 32k output budgets in thinking mode, which costs latency. Plan for non-thinking or short-thinking tool turns.
8. **Base vs instruct gap:** Qwen's agentic RL lives in the instruct weights. A small team starting from Base will probably not reproduce TAU2 79.9 or Tau2 75 without large distillation and RL budgets.
9. **Unverified items:** the AA tau2-Telecom figure, the official BFCL leaderboard row, and measured 6 GB-card and CPU-laptop speeds.

## 12. Recommendation and conditions

- **Keep as the default-tier primary. Not disqualified.**
- **Ship quant:** Q5_K_M or Q6_K with 32k f16 KV on 6 GB GPUs (about 4.5-4.8 GiB). Use Q4_K_M with q8_0 KV for 8 GB CPU or iGPU machines. Re-run the agentic eval on the exact shipped GGUF.
- **Base vs instruct:** A/B both on the in-app tool eval suite before choosing.
  - Option A: `Qwen3.5-4B-Base` + SFT (distilled multi-turn tool traces, including **many negative and irrelevance cases** and error recovery) + RL with execution-checked rewards.
  - Option B: `Qwen3.5-4B` instruct + identity/domain SFT + the same RL.
  - Both are Apache-2.0 and both are genuine training. Pick on measured restraint (When2Call/RelyToolBench-style), Tau2-style multi-turn success, and ToolSandbox-style error recovery at the shipped quant.
- **Runtime:** use llama.cpp (late-2026 build) through Rust bindings, with:
  - the template, XML-call parser and grammar owned in Rust;
  - non-thinking or short-thinking tool turns;
  - prefix-state snapshots after system+tools and after each turn;
  - MTP instead of draft models (only if the MTP head is retrained or grafted after fine-tuning).
- **Optional tier:** Qwen3.5-9B. It has the same cache geometry, vocabulary and runtime path. Q4_K_M is about 5.5-6 GB, so it targets 8-12 GB cards.

---

## Sources (primary unless noted)

- https://huggingface.co/api/models/Qwen/Qwen3.5-4B (and `?expand[]=evalResults`), https://huggingface.co/api/models/Qwen/Qwen3.5-4B-Base, `/commits/main`, `/tree/main`
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/README.md, `/config.json`, `/chat_template.jinja`, `/tokenizer_config.json`, `/LICENSE`, `/model.safetensors.index.json`
- https://huggingface.co/Qwen/Qwen3.5-4B-Base/raw/main/README.md, `/LICENSE`, `/tokenizer_config.json`
- https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/config.json, https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/config.json
- https://huggingface.co/api/models?author=Qwen&sort=createdAt&direction=-1
- GGUF: https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF, https://huggingface.co/unsloth/Qwen3.5-4B-GGUF, https://huggingface.co/unsloth/Qwen3.5-4B-MTP-GGUF, https://huggingface.co/bartowski/Qwen_Qwen3.5-4B-GGUF, https://huggingface.co/lmstudio-community/Qwen3.5-4B-GGUF (HF API `expand[]=gguf` for param totals)
- ONNX: https://huggingface.co/onnx-community/Qwen3.5-4B-ONNX
- NVIDIA harness: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16, https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16
- Fine-tune data point: https://huggingface.co/sukhrobnurali/tooltuned-qwen-3.5-4b
- SynthDCB: https://huggingface.co/datasets/X-LANCE/SynthDCB ; ExtractBench: https://huggingface.co/datasets/llamaindex/ExtractBench
- llama.cpp (via GitHub search API): PRs #19435, #19468, #22673, #30207, #32860, #28068, #28324, #23969; issues #20837, #21118, #21903, #22684, #32316, #32348, #32776, #33134, #34250
- mistral.rs (GitHub search API): PRs #1993, #2196, #2372, #2129 (open); issue #2125 (open)
- candle (GitHub search API): issue #3393; PRs #3396, #3461 (open), #3869, #3821 (closed unmerged)
- transformers: https://raw.githubusercontent.com/huggingface/transformers/main/src/transformers/models/qwen3_5/modeling_qwen3_5.py ; PRs #43830, #45034
- TRL issues #8050, #8499, #8923; Unsloth PRs #22236, #21997, #21395; Axolotl #4030, #4214, #4141 (GitHub search API)
- [S] release coverage: https://www.marktechpost.com/2026/03/02/alibaba-just-released-qwen-3-5-small-models-a-family-of-0-8b-to-9b-parameters-built-for-on-device-applications/ , https://gigazine.net/gsc_news/en/20260303-qwen-3-5-small , https://artificialanalysis.ai/articles/qwen3-5-small-models , https://thenewstack.io/alibaba-qwen4-open-weights/
- [S] speed: https://omlx.ai/benchmarks/rv5377lu , https://modelfit.io/r/w7t4dmizit/ , https://modelfit.io/r/h6zme3i5zf/ , https://willitrunai.com/zh/can-run/qwen-3.5-4b-on-rtx-2060-6gb
- [S] tau2 telecom claims: https://doubleword.ai/models/qwen3-5-4b , https://dataconomy.com/?p=93026
- Blocked from this session (could not verify directly): artificialanalysis.ai, unsloth.ai, docs.nvidia.com, gorilla.cs.berkeley.edu, *.github.io benchmark pages.
