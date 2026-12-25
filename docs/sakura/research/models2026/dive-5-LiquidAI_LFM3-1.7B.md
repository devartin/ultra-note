# Deep dive 5: LiquidAI/LFM3-1.7B (fine-tune base: LiquidAI/LFM3-1.7B-Base)

Role under review: the fastest default for CPU laptops, pending an owner decision on the licence.
Date of this pass: 2026-12-15. Every fact below has a source. Tags: **[V]** verified from a primary source in this pass. **[S]** self-reported by the vendor (Liquid AI). **[E]** my own estimate or arithmetic. **[U]** unverified, or could not be checked from here.

Network notes: liquid.ai, docs.liquid.ai, llm-stats.com, benchlm.ai, artificialanalysis.ai and gorilla.cs.berkeley.edu were refused by this session's proxy. The GitHub REST API was not enabled for ggml-org/llama.cpp. So llama.cpp, mistral.rs, candle, transformers and the cookbook were verified from raw.githubusercontent.com source files. The tech report was read from arxiv.org.

---

## 0. Verdict

- **Not disqualified on technical grounds.** It is a 2026 model. It fits the 6 GB VRAM target with large headroom (even BF16 fits at 32k). It fits an 8 GB RAM CPU laptop. It is the fastest and smallest-KV model in its class. Its self-reported tool-calling and instruction-following scores are the best per byte in 2026.
- **The licence is the gate.** The LFM Open License v1.0 permits commercial use and renamed derivatives, but only while the user's Legal Entity, together with its affiliates, stays below **US$10M annual revenue**. The cap also applies to every downstream licensee, including business customers who run the bundled model. Breach terminates the licence automatically and requires deleting all copies, fine-tunes included. The owner must decide on this; it is not a technical question.
- **Corrections to the finalist summary:**
  1. "GRPO-trained on a 108-tool phone-app environment" is wrong. The 108-tool phone app is the example in Liquid's public **GRPO fine-tuning notebook**, not the model's own training. The model's own post-training was SFT (1.75T tokens), mixed RL, MOPD from six specialist teachers (one of them tool-use RL), then agentic RL inside agent harnesses (Hermes Agent, Pi, OpenClaw).
  2. "Toolathlon 1.85" **could not be verified**. Toolathlon appears nowhere in the model card or the 2612.00514 tech report (zero mentions), and web search found no LFM3 entry. Treat it as [U] until the source is produced.
  3. The release date is better stated as **public 2026-10-27**. The createdAt of 2026-10-23 is when the private repo was created.
- **Key planning insight: fine-tune from the instruct model, not the Base, unless there is a reason not to.** Both carry the same licence, so the Base offers no licence advantage. Liquid's own SFT-only checkpoint scored BFCL V4 58.52 and IFBench 48.16. The released model, after RL, MOPD and agentic RL, scores 71.39 and 73.03. An SFT-from-Base run would forfeit most of that unless the RL pipeline is reproduced. Liquid also reports that 20.5% of responses fell into repetition loops right after SFT, and it needed a dedicated FTPO "Antidoom" step to fix them.

---

## 1. Identity, release date, parameters

| Item | Value | Source |
|---|---|---|
| Instruct repo | `LiquidAI/LFM3-1.7B` | https://huggingface.co/LiquidAI/LFM3-1.7B [V] |
| Base repo | `LiquidAI/LFM3-1.7B-Base` (README: "pre-trained checkpoint behind LFM3-1.7B") | https://huggingface.co/LiquidAI/LFM3-1.7B-Base [V] |
| HF createdAt (instruct) | 2026-10-23T21:35:42Z | https://huggingface.co/api/models/LiquidAI/LFM3-1.7B [V] |
| HF createdAt (base) | 2026-10-26T16:28:49Z | https://huggingface.co/api/models/LiquidAI/LFM3-1.7B-Base [V] |
| First content commit (public release) | instruct 2026-10-27T05:58:29Z "LFM3-1.7B"; base 2026-10-27T17:35:24Z; GGUF 2026-10-27T17:09:06Z | https://huggingface.co/api/models/LiquidAI/LFM3-1.7B/commits/main , .../LFM3-1.7B-Base/commits/main , .../LFM3-1.7B-GGUF/commits/main [V] |
| HF eval-result entries dated | "2026-10-27" | https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/.eval_results/LFM3-1.7B.yaml [V] |
| Tech report | "LFM3 Technical Report", arXiv:2612.00514, submitted 30 Nov 2026 | https://arxiv.org/abs/2612.00514 [V] |
| Parameters | 1,728,801,536 (BF16 safetensors, same for base and instruct). Report: "262M are in the tied embedding matrix, 1.13B in the FFNs, 218M in the convolution operators, and 116M in the attention operators" | HF API safetensors field [V]; arXiv 2612.00514 §3.1 [V] |
| Last modified | 2026-12-02 (README edits only) | HF commits API [V] |
| Downloads / likes (at time of check) | 155,967 / 1,456 (instruct); GGUF repo 402,220 downloads | HF API [V] |

My parameter check [E], from config.json: embed 128000×2048 = 262.1M. FFN 24×3×2048×7680 = 1132.5M. Conv 13×(2048×6144 + 2048×2048 + 2048×7) = 218.3M. Attention 11×(q 4.19M + k 1.05M + v 1.05M + o 4.19M + gate 32.8K) = 115.7M. Total ≈ 1,728.6M, which matches the safetensors count.

---

## 2. Architecture (config.json + modeling code + report)

Sources: https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/config.json , https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/modeling_lfm3.py , arXiv 2612.00514 §3 and Table 3 [V]. The base config.json is byte-identical to the instruct one [V].

- `model_type: lfm3`, `Lfm3ForCausalLM`. On HF it is still loaded via `auto_map` remote code (tag `custom_code`). Transformers supports it natively from **5.23.0**, per the official notebook text, and `src/transformers/models/lfm3/` exists on transformers main (https://raw.githubusercontent.com/huggingface/transformers/main/src/transformers/models/lfm3/__init__.py) [V].
- **24 layers, a "tri-hybrid":** 13 gated short convolutions (`conv`), 5 sliding-window GQA layers (`sliding_attention`, window 256) and 6 global GQA layers (`full_attention`). The `layer_types` order is: C C G C S C G C S C G C S C G C S C G C S C G C (C = conv, G = global, S = SWA).
- hidden 2048; SwiGLU FFN 7680; 16 query heads; **4 KV heads**; head_dim 128; vocab 128,000; tied embeddings.
- Gated short conv: `Linear d→3d`, then causal depthwise Conv1D with **k=7** (LFM2 used k=3), then `Linear d→d`. "During decoding, each convolution layer caches only its last k−1=6 inputs" (report §3.1).
- Attention: QK-RMSNorm and a **per-head sigmoid output gate**. Global layers use **partial RoPE** (ρ=0.5, θ=1e6), so half of each head is unrotated. SWA layers use full RoPE with θ=1e4. **Sandwich RMSNorm** is applied around every mixer and FFN.
- Context: `max_position_embeddings: 262144`, i.e. **256K native** (no YaRN or extension needed). Extension used 3T tokens at 32K, then 500B at 128K, then 50B at 256K. "The RoPE base of the global layers is not changed during the extension" (report §5.2).
- Tokenizer: 128K byte-level BPE (from LFM2.5-8B-A1B), 16 languages. The report gives 2.4× fewer tokens for Hindi and 4.0× fewer for Thai versus LFM2.
- KV that grows with context: **only the 6 global layers**. The report says: "12 KiB per token at 16-bit precision ... A full 128K-token context therefore needs 1.6 GB of KV cache." Measured peak-memory growth with llama.cpp on an M5 Max was 14.1 KiB/token between 32K and 128K.

---

## 3. Memory arithmetic and the 6 GB VRAM verdict

Weight files, as exact byte sizes from https://huggingface.co/api/models/LiquidAI/LFM3-1.7B-GGUF/tree/main [V]:

| GGUF file | Bytes | GB (1e9) | GiB |
|---|---|---|---|
| LFM3-1.7B-QAD-Q4_0.gguf | 1,049,615,680 | 1.05 | 0.98 |
| LFM3-1.7B-Q4_K_M.gguf | 1,099,627,808 | 1.10 | 1.02 |
| LFM3-1.7B-NVFP4.gguf (FFN NVFP4, rest Q8_0) | 1,280,019,776 | 1.28 | 1.19 |
| LFM3-1.7B-Q5_K_M.gguf | 1,258,663,200 | 1.26 | 1.17 |
| LFM3-1.7B-Q6_K.gguf | 1,427,638,304 | 1.43 | 1.33 |
| LFM3-1.7B-Q8_0.gguf | 1,846,238,496 | 1.85 | 1.72 |
| LFM3-1.7B-BF16.gguf / F16 | 3,466,626,336 | 3.47 | 3.23 |

KV cache and recurrent state per sequence [E], computed from config.json:

- Global layers, F16: 6 layers × 2 (K,V) × 4 KV heads × 128 dims × 2 B = **12,288 B/token = 12 KiB/token**. This matches the report.
  - 8k (8,192): 100,663,296 B = **96 MiB (0.10 GB)**
  - 32k (32,768): 402,653,184 B = **384 MiB (0.40 GB)**
  - 128k (131,072): 1,610,612,736 B = **1.5 GiB (1.61 GB)**
  - 256k (262,144): **3.0 GiB (3.22 GB)**
- Global layers, q8_0 KV (1.0625 B/element): 6,528 B/token, giving 8k 51 MiB, 32k 204 MiB, 128k 816 MiB, 256k 1.6 GiB.
- SWA layers: 5 × 2 × 4 × 128 × 2 B = 10,240 B per cached position. Only about the window (256) plus the micro-batch is kept: about 768 cells ≈ **7.5 MiB** [E]. The exact llama.cpp sizing is [U]. Do **not** run with `--swa-full`, which would add about 320 MiB at 32k.
- Conv state: 13 layers × 2048 channels × 6 × 4 B (f32) ≈ **0.64 MB** (fixed).
- Compute and scratch buffers: about 0.3–0.6 GB [E], dominated by the 128K-vocab logits and the ubatch activations.

Totals = weights + F16 KV + about 0.5 GB of buffers [E]. The target budget is 5.0–5.5 GB.

| Quant | 8k | 32k | 128k | 256k |
|---|---|---|---|---|
| QAD-Q4_0 | 1.65 GB | 1.95 GB | 3.16 GB | 4.77 GB (q8 KV: 3.3 GB) |
| Q4_K_M | 1.70 GB | 2.00 GB | 3.21 GB | 4.82 GB (q8 KV: 3.4 GB) |
| Q6_K | 2.03 GB | 2.33 GB | 3.54 GB | 5.15 GB (q8 KV: 3.7 GB) |
| Q8_0 | 2.45 GB | 2.75 GB | 3.96 GB | 5.57 GB (q8 KV: 4.2 GB) |
| BF16 | 4.07 GB | 4.37 GB | 5.58 GB (over budget) | no |

Measured by the vendor (llama.cpp, QAD-Q4_0, GPU offload; arXiv 2612.00514 Tables 4 and 5) [S]: peak memory at 32K was 2.25 GB on an M5 Max (process footprint) and 1.90 GB on an iPhone 17 Pro. At 128K it was 3.67 GB on the M5 Max. On the iPhone 17 Pro the model "ran prompts up to the full 262,144 tokens with a peak memory of 5.24 GB".

**6 GB VRAM, fully offloaded: fits at 8k and at 32k with every quant up to BF16 (yes/yes).** Q8_0 at 128k also fits (about 4 GB). For an 8–16 GB CPU or iGPU laptop, Q4_K_M or QAD-Q4_0 at 32k needs about 2 GB of RAM, so it fits easily alongside the app and the OS.

Quality versus quantisation for the instruct model (report Table 28; average of GPQA-D, IFBench, IFStruct and MATH-500) [S]: BF16 81.8. Q8_0 81.4 (−0.4). Q5_K_M 80.9 (−0.9). **Q4_K_M 79.2 (−2.6; IFStruct 93.8→90.4)**. Q4_0 without QAD 77.9 (−3.9). **QAD-Q4_0 80.4 (−1.4)**. The implication [E] is that a fine-tuned derivative loses the QAD benefit unless QAD is re-run (Liquid's recipe: forward-KL distillation from the BF16 model, 20B tokens, Q4_0 linears, Q6_K embedding, Q8_0 activations). On a 6 GB GPU, ship Q6_K or Q8_0. On CPU, re-run QAD or accept the Q4_K_M loss.

---

## 4. Chat template and tool-calling format (read in full)

Source: https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/chat_template.jinja (12,129 B; identical in the Base repo) and https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/tokenizer_config.json [V].

- ChatML: `<|startoftext|><|im_start|>system\n...<|im_end|>\n<|im_start|>user\n...`. eos is `<|im_end|>` (id 124900). The template injects **no default system prompt**.
- **Tools:** each non-deferred tool's function object is rendered as one JSON line inside `<tools>\n...\n</tools>`, appended to the system prompt.
- **Assistant turn:** opens with `<think>` (reasoning is **on by default**). `enable_thinking=False` prefills `<think></think>`. The README warns: "this behavior can be inconsistent, especially for reasoning-heavy tasks."
- **Tool call format: Qwen3-Coder-style XML.** The report calls it "a superset of the qwen3_coder format":
  ```
  <tool_call>
  <function=get_weather>
  <parameter=city>
  Paris
  </parameter>
  </function>
  </tool_call>
  ```
  **Parallel calls are supported.** Multiple `<tool_call>` blocks are joined with `\n\n`, and the tokenizer's `response_template` marks `tool_calls` as `"repeats": true`.
- Argument values are rendered raw: strings verbatim, booleans as `true`/`false`, `null`, and objects or arrays as JSON. The parser spec in tokenizer_config uses `value_parser: text, strip: false`, so **parsed values come back as strings**. The host must coerce them to the schema types, as Qwen3-Coder parsers do. History arguments must be a mapping; the template raises an exception on a JSON-encoded string.
- **Tool results:** role `tool`, rendered as `<tool_response>\n...\n</tool_response>`. Consecutive tool messages with the same `tool_call_id` are merged.
- **Deferred tools / tool search (built in):** tools marked `defer_loading: true` stay out of the prompt. When a tool result contains `{"type":"tool_reference","name":...}`, the template inlines that tool's schema inside `<additional_tools>`. The report: "Only the schemas of the tools the model asks for enter the context, so the size of the catalog does not grow the prompt or the KV cache." This is directly useful for an app with a large tool surface.
- **Reasoning history:** reasoning from turns before the latest user message is stripped unless `preserve_thinking=True`. Reasoning within the current tool loop is kept, and the README says to pass it back.
- `{% generation %}` markers wrap assistant turns, so TRL's assistant-only loss works out of the box.
- **When not to call / abstention:** the mixed-RL data includes "Tool use 5%: Deciding whether and how to call a tool at the next step of a conversation" (report Table 32) [S]. AA-Omniscience non-hallucination is 92.93 [S], meaning it "declines most questions it cannot answer instead of guessing". Error-recovery behaviour is not specifically documented [U]; the agentic RL ran in real harnesses (report §7.4).
- Recommended sampling (README, generation_config) [V]: chat, tools and agents use `temperature=0.1, top_k=50, repetition_penalty=1.1`; math and STEM use `temperature=1.0, top_p=0.95, top_k=20`. Note [E]: a 1.1 repetition penalty can distort repeated tokens in JSON or tool arguments. Test with 1.0 for structured output.
- **Stale template in the official LEAP manifests.** `https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/raw/main/leap/Q4_K_M.json` (updated 2026-11-03, "Update 4 LEAP sdk manifests") embeds an **LFM2-style** template with `List of tools: <|tool_list_start|>[...]` and `<|tool_response_start|>`, not the LFM3 XML template [V]. Do not take a template from those manifests. Use the repo's chat_template.jinja, or `--chat-template-file` in llama.cpp, which the README itself recommends: "use a GGUF with the current chat template or load it with `--chat-template-file`".

---

## 5. Licence: LFM Open License v1.0 (full text read)

Source: https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE (10,574 B). It is byte-identical in `-Base`, `-GGUF`, `-ONNX`, `-MLX-4bit` and `-FP8`. Model card metadata: `license: other, license_name: lfm1.0` [V]. The licence is Apache-2.0-derived, with an added revenue cap and a termination clause. There is **no NOTICE file** in the repo (tree listing) [V], and **no acceptable-use policy** in the text [V].

Clauses, quoted verbatim:

- **Definitions**:
  - "\"Commercial Use\" shall mean any use of the Work for direct or indirect commercial advantage or monetary compensation."
  - "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."
  - "\"Legal Entity\" shall mean the union of the acting entity and all other entities that control, are controlled by, or are under common control with that entity." Affiliates' revenue therefore counts.
  - "\"Derivative Works\" shall mean any work ... that is based on (or derived from) the Work ..."
- **Grant (s.2)**: "Subject to the terms and conditions of this License, including the Commercial Use limitation set forth in Section 5, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- **Redistribution (s.4)**:
  - "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work ..."
  - "You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole, provided Your use, reproduction, and distribution of the Work otherwise complies with the conditions stated in this License."
- **Commercial Use Limitation (s.5)**:
  - "(a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold."
  - "(b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement."
  - "(c) The Threshold shall not apply to a Qualified Non-Profit Organization's use of the Work or a Derivative Work for Non-Commercial or Research Purposes."
- **Trademarks (s.7)**: "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except for the reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."
- **Termination (s.11)**: "This License will terminate automatically and immediately if You fail to comply with any of its terms and conditions. Upon termination, You must cease all use of the Work and any Derivative Works and delete all copies in Your possession."
- Patent retaliation (s.3) is the standard Apache clause.

### Decision: can a fine-tune be published under a new name for commercial use?

- **Rename: yes.** No clause requires the derivative to carry the base name. Section 7 actually forbids using Liquid's marks except to describe origin, so a new name, with "fine-tuned from LiquidAI/LFM3-1.7B(-Base)" in the model card, is the compliant pattern. Community derivatives already ship under new names, for example `alexc09/PhoneAgent-1.7B`, `LISNlab/Triolet-1.7B` and `Infatoshi/phonon-refiner-1.7b` (https://huggingface.co/api/models?filter=base_model:finetune:LiquidAI/LFM3-1.7B) [V]. This is precedent, not legal proof.
- **Commercial use: conditional.** It is licensed only while the publisher's Legal Entity, including controlling and controlled affiliates, has annual revenue **below US$10M**.
- **Obligations:** ship a copy of the LFM Open License with the weights, mark modified files, and retain notices.
- **Downstream flow:** every recipient of the bundled derivative is a "You". Under s.5(b), **any business customer at or above US$10M revenue that uses the app's model for commercial advantage is not licensed**. For a productivity app sold to or used by companies, this has to be handled in the EULA or by obtaining a commercial licence from Liquid AI [E, legal reading, not legal advice].
- **Growth risk:** if the owner's entity crosses US$10M, s.5(a) ends the commercial grant, and under s.11 non-compliance terminates the licence and requires deleting "all copies" of the Work *and any Derivative Works*, which means losing the fine-tune itself unless a commercial licence is negotiated first.
- No MAU or user caps, no acceptable-use policy, no attribution-display requirement beyond the notices and the licence copy.

---

## 6. Benchmarks

All numbers below are **vendor-run [S]**. Liquid AI served every model itself with vLLM in BF16 at full context, temperature 0.6 / top-p 0.95 unless noted. Sources: model card https://huggingface.co/LiquidAI/LFM3-1.7B and arXiv 2612.00514 Table 12. **No independent reproduction was found.** Web search found only third-party re-posts of the card numbers. The BFCL leaderboard site was unreachable from here [U].

| Benchmark | LFM3-1.7B | Qwen3.5-4B | Qwen3.5-9B | MiniCPM5-2B | Gemma 4 E4B | Notes |
|---|---|---|---|---|---|---|
| BFCL V4 | **71.39** | 55.12 | 62.83 | 62.65 | 48.25 | greedy, up to 32,768 output tokens, reasoning on |
| ToolSandbox | **80.36** | 75.40 | 76.41 | 68.16 | 69.27 | greedy, ≤1,024 tokens/turn |
| τ³-bench (4 domains), avg | 68.01 | 65.98 | 67.11 | **69.44** | 33.53 | |
| MCP-Atlas | 32.57 | 41.37 | **42.67** | 26.38 | 6.19 | weakest tool score; up to 256 turns |
| IFEval | **96.66** | 92.52 | 92.08 | 87.83 | 90.02 | |
| IFBench | **73.03** | 38.16 | 48.84 | 62.08 | 44.56 | |
| IFStruct (Liquid's own structured-output IF set) | **93.72** | 87.05 | 89.20 | 72.65 | 78.45 | |
| Multi-IF | **89.10** | 80.32 | 84.44 | 73.19 | 81.03 | |
| Claw-Eval General avg / pass^3 | 68.64 / 51.40 | 61.96 / 42.99 | 66.53 / 51.87 | | | |
| AutomationBench (public) | **41.29** | 8.67 | 15.10 | 4.71 | 1.92 | |
| EnterpriseOps-Gym | 28.20 | 25.96 | 28.97 | | | |
| GPQA Diamond | 63.37 | 75.76 | **80.40** | 65.15 | 57.88 | knowledge gap |
| HLE no tools / with tools | 7.17 / 13.90 | 12.84 / 11.60 | 16.41 / 17.50 | | | |
| AA-Omniscience index / accuracy / non-halluc. | **0.50** / 7.07 / **92.93** | −57.17 / 15.67 / 13.64 | −28.00 / 13.17 / 52.59 | | | abstains rather than guesses |
| AA-LCR | 52.83 | 52.67 | **62.00** | 49.34 | 39.33 | |
| RULER 128K | 65.56 | 84.63 | **87.11** | 37.96 | 18.82 | long-context retrieval weaker |
| LiveCodeBench v6 | **73.46** | 61.99 | 69.86 | 70.52 | 71.00 | |
| SWE-bench Verified (OpenCode) | 43.40 | 41.20 | **51.20** | | | |
| Terminal-Bench 2.1 | 12.92 | 13.48 | 17.98 | | | |
| Average of 29 scores | **49.37** | 39.27 | 47.24 | 39.19 | 31.74 | |

Checkpoints along the post-training stages (Table 12) [S]:

| Stage | BFCL V4 | IFBench | IFStruct | τ³-bench | RULER-128K |
|---|---|---|---|---|---|
| SFT only | 58.52 | 48.16 | 61.80 | 51.73 | 47.77 |
| Mixed RL | 68.22 | 72.45 | 94.75 | 56.36 | 60.55 |
| MOPD | 70.48 | 71.16 | 95.35 | 68.19 | 67.47 |
| Final (agentic RL) | 71.39 | 73.03 | 93.72 | 68.01 | 65.56 |

This is why starting from the Base and running only SFT is expected to land far below the released instruct model [E].

- Vendor statements (README and report §15.1): "It is not recommended for agentic coding or complex multi-step reasoning due to its small size." and "Use retrieval or search for knowledge-heavy tasks."
- Response length [S]: after MOPD, the mean response averages about **9.9K tokens** across AIME 2025, GPQA-D, IFBench and MMLU-Pro (report Fig. 11). On reasoning-heavy prompts, thinking is long. This is a latency concern for a local assistant [E].
- **Toolathlon: not found** in the card, the tech report (0 mentions) or web results [U]. The "1.85" figure in the finalist summary is unverified.
- No base-model (pre-trained) benchmark table is published (report §5.3 gives only prose) [V].

---

## 7. Runtime support

| Runtime | Status | Evidence |
|---|---|---|
| **llama.cpp (upstream)** | **Supported since release b11960 (v0.8.0).** Before the merge, support lived in a Liquid fork (`Liquid4All/llama.cpp` commit 03b8373). On master: `LLM_ARCH_LFM3 "lfm3"`, a dedicated `src/models/lfm3.cpp` graph using **hybrid ISWA memory** (conv recurrent state, SWA cache and full KV), LFM3 in `llm_arch_is_hybrid` and in `llm_arch_supports_rs_rollback`. The chat template is auto-routed to the **Qwen3-Coder XML tool parser** in `common/chat.cpp` (it matches `<tool_call>`, `<function=`, `<parameter=`). The NVFP4 GGUF needs b12088 or newer (#31608): "Older builds load the file but produce incorrect output." | GGUF README https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF ; arXiv 2612.00514 §3.2 and §12 ; https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp ; https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/models/lfm3.cpp ; https://raw.githubusercontent.com/ggml-org/llama.cpp/master/common/chat.cpp [V]. I could not open the release page or PR number itself (GitHub web/API blocked) [U]. |
| Rust bindings to llama.cpp (`llama-cpp-2`) | Latest 0.1.161, published 2026-11-03, after b11960. Whether its vendored llama.cpp is at b11960 or newer was **not verified** [U]. | https://crates.io/api/v1/crates/llama-cpp-2 [V] |
| **mistral.rs** (pure Rust) | The master README "Latest" section says: "**LFM3 family**: text with LFM3, ... Includes ISQ, paged attention, and chunked prefill; text/VL also support GGUF." But the **newest crates.io release is mistralrs 0.8.1 (2026-04-02)**, which predates LFM3. In practice it needs a git dependency [V]. The README mentions v0.9.5, which is not on crates.io [U]. | https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/README.md ; https://crates.io/api/v1/crates/mistralrs [V] |
| candle | **No LFM3.** Only `lfm2` and `quantized_lfm2` modules exist. A port would add SWA layers, per-head gates, partial RoPE, sandwich norm and k=7 conv to the LFM2 code. | https://raw.githubusercontent.com/huggingface/candle/main/candle-transformers/src/models/mod.rs [V] |
| ONNX Runtime | **Official** `LiquidAI/LFM3-1.7B-ONNX` (created 2026-10-24). Variants: fp32, fp16, q8, q8f16, q4 (1.63 GB of data), **q4f16 (1.38 GB)** and q4f32. A Rust host (`ort`) would need its own generate loop with conv and SWA state [E]. | https://huggingface.co/api/models/LiquidAI/LFM3-1.7B-ONNX/tree/main/onnx [V] |
| OpenVINO (Intel iGPU/NPU) | `OpenVINO/LFM3-1.7B-int4-ov` (created 2026-10-27), linked from the model card | https://huggingface.co/OpenVINO/LFM3-1.7B-int4-ov [V] |
| MLX (Apple) | `LiquidAI/LFM3-1.7B-MLX-4bit` (973 MB) | https://huggingface.co/LiquidAI/LFM3-1.7B-MLX-4bit [V] |
| vLLM / SGLang / Transformers | Listed on the model card. Transformers native from 5.23.0. | README; cookbook notebook [V]. A third-party blog claimed "vLLM does not have Lfm3ForCausalLM" [U, conflicting]. |
| Ollama / LM Studio | Ollama `lfm3` (v0.40.12 or newer); LM Studio llama.cpp engine 2.65.1 or newer | GGUF README [V] |
| Official GGUF | `LiquidAI/LFM3-1.7B-GGUF`: QAD-Q4_0, NVFP4, Q4_K_M, Q5_K_M, Q6_K, Q8_0, BF16, F16. Community quantisations include bartowski, AtomicChat and others, plus `software-mansion/LFM3-ExecuTorch`. | HF tree; https://huggingface.co/api/models?filter=base_model:quantized:LiquidAI/LFM3-1.7B [V] |

---

## 8. Speed

### Measured by the vendor [S]

Source: arXiv 2612.00514 Tables 4 and 5. Setup: llama.cpp, QAD-Q4_0, batch size 1, 100 generated tokens, GPU offload.

| Device | 32K: prefill tok/s | 32K: decode tok/s | 32K: peak mem | 128K: prefill | 128K: decode | 128K: peak mem |
|---|---|---|---|---|---|---|
| AMD Ryzen AI Max+ 395 (Radeon 8060S iGPU, Vulkan, Windows) | 3,799 | 129.7 | 2.75 GB (host and GPU added together) | 1,639 | 73.7 | 4.47 GB |
| Apple M5 Max (Metal) | 8,025 | 230.5 | 2.25 GB | 3,669 | 142.5 | 3.67 GB |
| iPhone 17 Pro (A19 Pro) | 1,054 | 43.7 | 1.90 GB | 487 | 22.0 | 3.33 GB |

Against the best baseline on each metric (MiniCPM5-2B, Qwen3.5-4B, Qwen3.5-9B, Gemma 4 E4B, on llama.cpp b11744): prefill **2.51–2.80×** faster, decode **1.85–2.77×** faster, memory **1.40–1.66×** lower at 32K. At 128K all four baselines were killed on the iPhone. The finalist claim of "at least 2.5x prefill and 1.8x decode" is **verified as a vendor claim** [S].

Normalised by parameter count, LFM3-1.7B decodes as fast as LFM2-1.2B on short prompts, and about 25% faster at 8K context, averaged over 7 CPU and on-device GPU targets (report §3) [S].

### Not measured anywhere I could reach

There are **no measurements for 6–8 GB discrete GPUs or ordinary x86 laptop CPUs** [U]. A third-party site (llmcheck.net) lists about 93 tok/s decode on an M4 16 GB with MLX 4-bit [U, not opened].

### Estimates [E]

Method: decode is bound by memory bandwidth. Bytes per token ≈ weight file plus KV read (ctx × 12 KiB). Efficiency is calibrated on the AMD row: (1.05 + 0.40 GB) × 129.7 ≈ 188 GB/s of 256 GB/s, about 73%. The M5 Max works out to about 55%. I use 55–75%.

| Hardware | Decode at 8k (Q4_K_M, ≈1.2 GB/token) | Decode at 32k (≈1.5 GB/token) |
|---|---|---|
| RTX 4050 Laptop 6 GB (≈192 GB/s) | ≈ 90–120 tok/s | ≈ 70–95 tok/s |
| RTX 3050 6 GB (≈168 GB/s) | ≈ 75–105 tok/s | ≈ 60–85 tok/s |
| RTX 2060 6 GB (≈336 GB/s desktop) | ≈ 150–210 tok/s | ≈ 120–170 tok/s |

With Q8_0, decode is about 0.65× these figures. Prefill on these GPUs should run to thousands of tok/s.

- CPU-only laptop with DDR5-5600 dual channel (≈60–65 GB/s usable): about **30–50 tok/s** decode. With DDR4-3200 dual channel: about 20–30 tok/s. Single-channel 8 GB laptops: about 12–25 tok/s.
- **CPU prefill is the bottleneck.** About 3.5 GFLOP/token puts it at roughly 100–400 tok/s on laptop CPUs, so an 8k prompt takes about 20–80 s and a 32k prompt several minutes. Use an iGPU (Vulkan/Metal/OpenVINO), prompt caching, and keep the context lean.
- Apple M1/M2 at 8–16 GB (68–100 GB/s): about 35–85 tok/s decode.

---

## 9. Fine-tuning tooling and quirks

- **Official TRL notebooks** for LFM3 (Liquid4All/cookbook), all pinned to transformers 5.24.1, trl 1.16.0 and peft 0.21.2:
  - SFT (JSON extraction): "A free T4 is enough."
  - DPO ("Answer from retrieved documents, or decline").
  - **GRPO/RLVR on a 108-tool phone assistant**: "An A100 is recommended". Uses LoRA r=32, lr 1e-5, β 0.04 and a check-in-code reward. The task is close to what this assistant needs.
  - CPT.
  - LoRA targets: `q_proj, k_proj, v_proj, o_proj, in_proj, out_proj, w1, w2, w3`. The per-head `gate_proj` is not listed.
  - Sources: https://raw.githubusercontent.com/Liquid4All/cookbook/main/finetuning/notebooks/lfm3_sft_with_trl.ipynb , .../lfm3_grpo_with_trl.ipynb , .../lfm3_dpo_with_trl.ipynb [V]
- Unsloth: the README has no LFM mention, and web search found Unsloth notebooks only for LFM2/LFM2.5 [U, likely not yet supported].
- Axolotl: the README lists LFM2 only [V]; LFM3 [U].
- NVIDIA NeMo AutoModel: a search snippet shows an LFM3-1.7B coverage page on docs.nvidia.com [U, not opened].
- Quirks:
  1. **Repetition loops.** After Liquid's own SFT, "about a fifth of the model's responses ... fall into loops". They fixed it with Antidoom/FTPO: LoRA r=512, about 12k pairs, stopped at 35% win rate. Looping fell from 20.5% to 0.4% (report §7.1). Expect the same when fine-tuning from the Base, and budget for an anti-loop step.
  2. Thinking is on by default, and MOPD lengthened responses. The fine-tune should teach a concise or no-think mode for interactive turns, because the think-off prefill is unreliable.
  3. The template uses `{% generation %}` for assistant-only loss.
  4. Tool-call history must carry arguments as mappings.
  5. The Triton conv decode kernel needs Triton ≥3.3, with a PyTorch fallback (`lfm3_conv.py`).
  6. GPUs without BF16 (T4) load the model in FP16; the notebook says "the conversion is exact for almost every weight".
  7. The QAD Q4_0 benefit does not carry over to a derivative unless QAD is re-run.
- Base checkpoint: `LiquidAI/LFM3-1.7B-Base`. Pre-trained on 22T tokens. The last 3.5T are mid-training data with agentic and tool-call traces plus chat data in the **same chat template**: "The base model therefore already follows the chat template" (report §5.2). Liquid recommends it "only ... for tasks that require heavy fine-tuning" (Base README).

---

## 10. Strengths

1. **Smallest KV in its class.** 12 KiB/token, with only 6 of 24 layers growing a cache: 96 MiB at 8k, 384 MiB at 32k, 1.5 GiB at 128k. The full 256K context fits in about 5 GB.
2. **Fits every target with large margins.** Even BF16 fits at 32k on 6 GB. Q4 needs about 2 GB of RAM at 32k on CPU laptops.
3. **Fastest decode and prefill per device** among 2026 small models (vendor measured, 1.85–2.8× better).
4. **Best self-reported tool and instruction scores per byte in 2026:** BFCL V4 71.39, ToolSandbox 80.36, IFEval 96.66, IFBench 73.03, IFStruct 93.72. Built for agents (agentic RL in real harnesses).
5. **Abstains instead of hallucinating** (AA-Omniscience non-hallucination 92.93). This suits an app where tools do the exact data work.
6. **Native deferred-tool / tool-search support** in the template keeps a large tool catalog out of the prompt.
7. **Full official quant suite and runtime coverage:** QAD-Q4_0 GGUF, ONNX, OpenVINO, MLX, FP8, NVFP4. Upstream llama.cpp, plus mistral.rs on master.
8. **Official SFT, DPO, GRPO and CPT recipes**, including a multi-tool GRPO example. The Base model is published under the same licence. The community ecosystem is active.

## 11. Weaknesses

1. **The licence revenue cap (US$10M, affiliates included) flows down to business users. Breach terminates the licence and requires deleting the fine-tunes.**
2. Knowledge is limited: GPQA-D 63 vs 80 for Qwen3.5-9B; AA-Omniscience accuracy 7.07, the lowest in the table. The vendor does not recommend it for complex multi-step reasoning or agentic coding.
3. Long-context retrieval is weaker than Qwen3.5: RULER-128K 65.56 vs 84–87. MCP-Atlas is 32.57 vs about 42.
4. **All benchmarks are vendor-run.** No independent BFCL, τ-bench or RULER reproduction was found. The Toolathlon figure is unverifiable.
5. Reasoning is on by default and verbose (about 9.9K mean tokens on reasoning sets). The think-off switch is inconsistent, which hurts CPU latency unless fixed in fine-tuning.
6. CPU-only prefill is slow for long prompts (minutes at 32k) [E].
7. Pure-Rust paths are immature: candle has no LFM3, and mistral.rs support is on git master only (crates.io 0.8.1 predates it). Unsloth and Axolotl support is unconfirmed.
8. Tool-argument values are untyped text, so the host must coerce them. The official LEAP manifests ship a stale LFM2 template.
9. Q4_K_M PTQ costs about 2.6 points (IFStruct −3.4). QAD has to be redone for any derivative.

## 12. Disqualify?

**No, as a conditional finalist.** It meets every hardware, recency and tool-calling criterion, and it is the strongest pick for the CPU-laptop default tier. The decision depends on the owner accepting the LFM Open License: entity revenue under US$10M, and downstream business users above that cap not licensed. If the owner needs unrestricted commercial distribution, or expects to cross the threshold, this model should be **excluded** in favour of an Apache-2.0 or MIT 2026 alternative, or Liquid's commercial licence should be negotiated first.

If chosen, the recommendations are:

1. Fine-tune from **LFM3-1.7B (instruct)**, not the Base, unless the RL pipeline is being rebuilt.
2. Ship Q6_K or Q8_0 on 6 GB GPUs, and re-run QAD for a Q4_0 CPU build.
3. Train a concise no-think mode for interactive turns.
4. Use llama.cpp at b11960 or newer with the repo's chat_template.jinja, and coerce argument types by schema.
