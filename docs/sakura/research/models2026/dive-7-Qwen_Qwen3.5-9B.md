# Deep dive: Qwen/Qwen3.5-9B (role: optional 8-12 GB tier and distillation teacher)

Analyst date: 2026-12-15. All facts carry a source. Evidence tags:
**[V]** verified by me from a primary source (Hugging Face API/files, GitHub API, official card, a third-party card read in full);
**[X]** a number from another vendor's model card or harness (third party, the file read by me, the harness not reproduced);
**[S]** secondary source (search summary or page I could not open), not independently verified;
**[E]** my own estimate or arithmetic; **[U]** could not verify.

Raw files fetched for this dive (small text files only, no weights) are in
`docs/sakura/research/models2026/dl7/`.
Facts shared with the 4B (template, licence text, runtime history) were re-checked on the 9B files. Where only the 4B dive holds the evidence, I say so:
`docs/sakura/research/models2026/dive-1-Qwen_Qwen3.5-4B.md`.

---

## 0. Verdict (TL;DR)

**Not disqualified for its assigned role, the optional 8-12 GB tier and the teacher. It does NOT fit the 6 GB default tier.** The user asked for the default to be "6 GB VRAM or laptops", so the 9B must stay optional.

**Licence and provenance.**
- It is a 2026 model: HF createdAt 2026-02-27, announced 2 March 2026.
- Both the Base and the instruct model are Apache-2.0, so a renamed commercial fine-tune is allowed.
- The training base exists: `Qwen/Qwen3.5-9B-Base`.

**Memory: why it fails the 6 GB budget.**
- The cache geometry is the same as the 4B: KV is 32 KiB/token at f16, plus a constant recurrent state of 50.25 MiB.
- The weights are much larger. Q4_K_M is 5.29 GiB, IQ4_XS 4.81 GiB, Q8_0 8.87 GiB.
- An untied 2 B-parameter embedding and output head takes 23 % of the LM.
- **Measured peak GPU memory at only 8k context** (independent card, RTX 5090, llama.cpp, f16 KV, one slot, no projector):
  - Q4_K_M: **5.7 GiB**
  - IQ4_XS: **5.3-5.4 GiB**
  - Q8_0: 8.8 GiB
- So it misses the 5-5.5 GB default budget even at 8k, except IQ4_XS, which is borderline. At 32k, Q4_K_M needs about 6.45 GiB [E].
- **It fits well on 8 GB cards** (Q4 at 16-32k) **and 12 GB cards** (Q6_K or Q8_0 at 32k).
- **CPU-only:** measured peak RSS is 8.2 GiB at 8k. That suits 16 GB laptops, not 8 GB ones.

**Where it is better than the 4B:**

| Measure | 9B | 4B | Source |
|---|---|---|---|
| BFCL-V4 | 66.1 | 50.3 | Qwen card, self-reported |
| BFCL V4 | 62.83 | — | third-party harness |
| MCP-Atlas | 42.7-46.8 | — | third-party |
| RULER-128K | 87.11 | 84.63 | third-party |
| AA-LCR v1.1 | 70.0 | — | Artificial Analysis official, via the MiniCPM5 card |
| AA-Omniscience non-hallucination | 52.59 | 13.64 | third-party |
| GPQA-D | about 81 | — | |

- The last row suggests the 9B is much better at saying "I don't know".

**Where it is not better than the 4B:**
- Multi-turn agentic RL results are flat: self-reported TAU2 is 79.1 for the 9B against 79.9 for the 4B.
- Office, spreadsheet and finance agent benchmarks are near zero in third-party tables:
  - SpreadsheetBench v2: 0.93
  - OfficeQA-Pro: 1.11
  - FinFIRST: 1.28
  - tau3-Banking: 7.2
  - AutomationBench: 4.3-15.1
- There is no independent restraint data (When2Call or RelyToolBench) for the 9B.

**Quantisation is robust on simple tool calls.** An independent card measured BFCL live_simple at 213-221/258 for Q4 builds against 216/258 for BF16, with mean KLD 0.0135-0.0334 at 4-bit [V].

**Speed:**

| Hardware | Generation | Source |
|---|---|---|
| RTX 4070 | 74.5 tok/s | measured [V] |
| 8 GB RX 5700 XT | 44-52 tok/s | measured [V] |
| Lunar Lake iGPU | 18 tok/s | measured [V] |
| Core Ultra 7 255H iGPU | 11-12 tok/s | measured [V] |
| Radeon 680M laptop, CPU | 8 tok/s | measured [V] |
| Apple M5, Metal | 20 tok/s | measured [V] |
| RTX 4060 Laptop 8 GB | about 38 tok/s | estimate [E] |

- It is about 1.6x slower than the 4B on the same GPU.

**Runtime support.** It is the same as the 4B: llama.cpp is fully supported (`qwen35`). mistral.rs cannot load the GGUF. Candle is not supported upstream.

**As a teacher.**
- It shares the 248,320 vocabulary and the chat template with the 0.8B, 2B and 4B, so logit-level KD and on-policy distillation are straightforward.
- But its TAU2 does not beat the 4B's. Larger Qwen models with the same vocabulary and Apache-2.0 metadata exist: Qwen3.6-27B, Qwen3.6-35B-A3B, Qwen3.8-27B and Qwen4-35B-A3B [V vocab_size, licence tag]. They are probably stronger agentic teachers. Use the 9B as the cheap logit teacher and on-policy critic. Do not use it as the only trace generator.

---

## 1. Identity, release date, variants

| Item | Value | Source |
|---|---|---|
| Instruct repo | `Qwen/Qwen3.5-9B` (pipeline tag `image-text-to-text`; a VLM with a text LM, vision tower and MTP head). Card metadata `base_model: Qwen/Qwen3.5-9B-Base`. | [V] https://huggingface.co/api/models/Qwen/Qwen3.5-9B |
| Base repo | `Qwen/Qwen3.5-9B-Base` (not gated) | [V] https://huggingface.co/api/models/Qwen/Qwen3.5-9B-Base |
| HF createdAt (instruct) | **2026-02-27T12:58:26Z**; lastModified 2026-03-02 | [V] HF API |
| HF createdAt (Base) | **2026-02-26T16:20:10Z**. Commits: folder upload 2026-02-27; tokenizer_config updated and `chat_template.json` deleted 2026-03-01; LICENSE file uploaded 2026-04-23. | [V] https://huggingface.co/api/models/Qwen/Qwen3.5-9B-Base/commits/main |
| Public date | Weights were public by 2026-02-27: `bartowski/Qwen_Qwen3.5-9B-GGUF` was created 2026-02-27T15:45:47Z and `unsloth/Qwen3.5-9B-GGUF` 2026-02-28T14:04:29Z. | [V] HF API |
| Announcement | 2 March 2026, "Qwen 3.5 Small Model Series" (0.8B/2B/4B/9B plus Base) | [S] https://www.marktechpost.com/2026/03/02/alibaba-just-released-qwen-3-5-small-models-a-family-of-0-8b-to-9b-parameters-built-for-on-device-applications/ ; https://gigazine.net/gsc_news/en/20260303-qwen-3-5-small ; VentureBeat; Qwen X post |
| Card citation | "Qwen3.5: Towards Native Multimodal Agents", Qwen Team, February 2026, https://qwen.ai/blog?id=qwen3.5 | [V] card |
| Downloads / likes | instruct 4,442,813 / 2,498; Base 204,523 / 167 | [V] HF API (2026-12-15) |
| Interpretability | Qwen published SAEs for the Base: `Qwen/SAE-Res-Qwen3.5-9B-Base-W64K-L0_50` and `_L0_100` (2026-04-27) | [V] HF API |
| Newer Qwen model at about 9B? | **No.** Later Qwen open weights are Qwen3.6-27B / 35B-A3B (April 2026), Qwen3.8-27B / Flash-Next / 2.4T-A95B (August 2026), Qwen-AgentWorld-35B-A3B (June 2026) and Qwen4-35B-A3B (2026-12-03). Qwen-Drive-1.0-4B (August 2026) is a driving model. | [V] https://huggingface.co/api/models?author=Qwen&sort=createdAt&direction=-1 |

**Base vs instruct:**
- `config.json` is identical in both repos.
- The chat template is the same. The Base template sits in `tokenizer_config.json` and differs only by a trailing newline. The instruct template is `chat_template.jinja` and is byte-identical to the 4B's [V].
- The Base card says: "The intended use cases are fine-tuning, in-context learning experiments, and other research or development purposes, not direct interaction. However, the control tokens, e.g., `<|im_start|>` and `<|im_end|>` were trained to allow efficient LoRA-style PEFT with the official chat template, mitigating the need to finetune embeddings" [V] https://huggingface.co/Qwen/Qwen3.5-9B-Base/raw/main/README.md
- All benchmark numbers in section 5 are for the **instruct** model (`Qwen/Qwen3.5-9B`) unless marked otherwise. Qwen published no Base benchmark table for the 9B.

---

## 2. Parameters and architecture (config.json)

Source: [V] https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/config.json. It is identical to the Base config.

- `architectures: Qwen3_5ForConditionalGeneration`, `model_type: qwen3_5` (text sub-config `qwen3_5_text`).
- **32 layers.** `layer_types` is 3 x `linear_attention` then 1 x `full_attention`, repeated 8 times (`full_attention_interval: 4`). That gives **24 Gated DeltaNet (GDN) layers and 8 gated-attention layers**.
  - The card describes the layout as "Hidden Layout: 8 × (3 × (Gated DeltaNet → FFN) → 1 × (Gated Attention → FFN))" [V].
- hidden_size **4096**; FFN intermediate **12288** (gated SiLU, dense in every layer, no MoE).
- **Gated attention:**
  - 16 Q heads, **4 KV heads**, head_dim **256**, `attn_output_gate: true`, q_norm/k_norm.
  - partial_rotary_factor 0.25, i.e. 64 RoPE dims.
  - Interleaved M-RoPE (sections [11, 11, 10]), rope_theta 1e7.
- **GDN:**
  - 16 QK heads and 32 V heads, head dims 128/128.
  - conv kernel 4.
  - `mamba_ssm_dtype: float32`.
- **Vocabulary** 248,320. **`tie_word_embeddings: false`.** The 9B has a separate `lm_head`. The 4B, 2B and 0.8B are tied.
- `eos_token_id` in config: 248044 (`<|endoftext|>`). The tokenizer's EOS is `<|im_end|>` (248046) (see section 9).
- **No `generation_config.json`** in either repo [V] tree listing.
- **MTP:** `mtp_num_hidden_layers: 1` (15 `mtp.*` tensors in the safetensors index).
- **Vision tower:** depth 27, width 1152, out_hidden 4096.

**Parameter counts:**
- Safetensors total **9,653,104,368** (BF16 9,653,100,528 + F32 3,840). This includes the vision tower and MTP [V] HF API `safetensors`.
- **The text LM alone is 8,953,803,264** [V] `gguf.total` of `unsloth/Qwen3.5-9B-GGUF` and `lmstudio-community/Qwen3.5-9B-GGUF`.
  - My per-tensor arithmetic reproduces this exactly [E]:
    - embed 248,320 x 4,096 = 1,017,118,720
    - untied lm_head 1,017,118,720
    - FFN 32 x 150,994,944
    - attention layers 8 x 58,720,768
    - GDN layers 24 x 67,403,968
    - norms
  - GGUFs with MTP (bartowski, unsloth-MTP) total 9,197,093,888, so the MTP head is 243,290,624 params [V].
- **Embedding plus head is about 2.03 B, roughly 23 % of the LM.** That matters for size: llama.cpp quantises `token_embd` and `output` too, but neither shrinks with depth. Non-embedding parameters are about 6.92 B [E].

**Context** [V] card:
- "Context Length: 262,144 natively and extensible up to 1,010,000 tokens" (YaRN, factor 4).
- "we advise maintaining a context length of at least 128K tokens to preserve thinking capabilities". This is a serving recommendation for thinking mode, not a hard limit.

**Tensor names** (for LoRA) [V] `model.safetensors.index.json`:
- GDN: `linear_attn.{in_proj_qkv,in_proj_z,in_proj_a,in_proj_b,conv1d,A_log,dt_bias,norm,out_proj}`
- Attention: `self_attn.{q,k,v,o}_proj`, `q_norm`, `k_norm`
- FFN: `mlp.{gate,up,down}_proj`

---

## 3. Chat template and tool-calling format

Source: [V] https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/chat_template.jinja (byte-identical to the 4B template). The full walkthrough is in dive-1 section 3. Summary:

- **Tools in the prompt.** They go in the system turn as `# Tools` / "You have access to the following functions:" / `<tools>{one JSON schema per line}</tools>`.
  - Then come the format instructions and an `<IMPORTANT>` reminder ("Function calls MUST follow the specified format ...", "Required parameters MUST be specified", "You may provide optional reasoning for your function call in natural language BEFORE the function call, but NOT after", "If there is no function call available, answer the question like normal ...").
  - The user's system prompt follows.
- **Call format (Qwen3-Coder XML):**
  ```
  <tool_call>
  <function=NAME>
  <parameter=ARG>
  value
  </parameter>
  </function>
  </tool_call>
  ```
  - Values are rendered with `tojson` only for mappings and sequences, and with `| string` otherwise. **Strings and numbers look the same on the wire**, so the parser must coerce types against the schema.
  - Parsers: vLLM and SGLang `--tool-call-parser qwen3_coder` [V] card; llama.cpp `peg-native` [V] llama.cpp #33134.
- **Parallel calls:** consecutive `<tool_call>` blocks in one assistant turn.
  - Tool results: consecutive `tool` messages are merged into one `user` turn of `<tool_response>...</tool_response>` blocks.
  - **There are no call IDs.** Results are matched to calls by order.
- **Thinking** is on by default: the generation prompt ends with `<think>\n`.
  - `enable_thinking=false` inserts an empty `<think>\n\n</think>\n\n`.
  - "Qwen3.5 does not officially support the soft switch of Qwen3, i.e., /think and /nothink" [V] card.
  - Reasoning is kept only for the assistant and tool steps after the last real user query (interleaved thinking in tool loops).
- **Recommended sampling** [V] card:
  - thinking: temp 1.0, top_p 0.95, top_k 20, presence_penalty 1.5
  - non-thinking: temp 0.7, top_p 0.8, top_k 20, presence 1.5
  - Output budget: 32,768 tokens (81,920 for competition maths).
- **Tokens** [V] `tokenizer_config.json`:

  | Token | ID |
  |---|---|
  | `<|im_start|>` | 248045 |
  | `<|im_end|>` (EOS) | 248046 |
  | `<tool_call>` / `</tool_call>` | 248058 / 248059 |
  | `<tool_response>` / `</tool_response>` | 248066 / 248067 |
  | `<think>` / `</think>` | 248068 / 248069 |

  - All of the tags are added tokens with `special=false`.
  - pad is `<|endoftext|>`; `bos_token: null`; `model_max_length` 262144.
- **9B-specific runtime reports** [V] GitHub search API, ggml-org/llama.cpp:
  - **#20837** (closed 2026-11-14): "Qwen3.5 9B often prints tool calls in XML and stops when thinking is enabled - tool calls inside thinking block". This is the headline thinking/tool-call interaction bug. It was fixed in parser and template handling, but the model behaviour (starting a call inside `<think>`) is something our SFT should train out.
  - **#32348** (OPEN, RTX 4060 Laptop 8 GB, Qwen3.5-9B UD-Q4_K_XL, 16k): `tool_choice=required` fails to reach a tool call when the prompt cache is reused.
  - #33134 (closed 2026-12-04): named `tool_choice` was not enforced for peg-native.
  - TRL #8050 (OPEN): `parse_response` puts tool calls in `reasoning_content` when the model skips the prefilled `<think>`.
- **Implication:** the same as the 4B. Own the template, parser and grammar in Rust. Constrain decoding to the XML grammar plus each tool's JSON schema. Run non-thinking or short-thinking tool turns.

---

## 4. Licence (full text read) and the renaming decision

The `LICENSE` file in both `Qwen/Qwen3.5-9B` and `Qwen/Qwen3.5-9B-Base` is the standard **Apache License, Version 2.0** text, ending "Copyright 2026 Alibaba Cloud" [V]:
- https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/LICENSE
- https://huggingface.co/Qwen/Qwen3.5-9B-Base/raw/main/LICENSE (uploaded 2026-04-23)

The two files are the same after whitespace normalisation. Card metadata: `license: apache-2.0`. **There is no NOTICE file** in either repo [V] tree listing.

Verbatim clauses:
- **Section 2, copyright grant (commercial use, derivatives):** "each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- **Section 3, patent grant:** "...a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable (except as stated in this section) patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer the Work..."
  - It terminates for you if "You institute patent litigation against any entity (including a cross-claim or counterclaim in a lawsuit) alleging that the Work or a Contribution incorporated within the Work constitutes direct or contributory patent infringement".
- **Section 4, redistribution:** "You may reproduce and distribute copies of the Work or Derivative Works thereof in any medium, with or without modifications, and in Source or Object form, provided that You meet the following conditions:
  - (a) You must give any other recipients of the Work or Derivative Works a copy of this License; and
  - (b) You must cause any modified files to carry prominent notices stating that You changed the files; and
  - (c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work, excluding those notices that do not pertain to any part of the Derivative Works; and
  - (d) If the Work includes a "NOTICE" text file as part of its distribution, then any Derivative Works that You distribute must include a readable copy of the attribution notices contained within such NOTICE file ..."
  - (d) does not apply: there is no NOTICE file.
  - The section continues: "You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole, provided Your use, reproduction, and distribution of the Work otherwise complies with the conditions stated in this License."
- **Section 6, trademarks and naming:** "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."
- **Sections 7-8:** no warranty and no liability ("provided on an "AS IS" BASIS").
- **Not present:**
  - no acceptable-use policy;
  - no user or revenue cap;
  - no rule that a derivative must carry the base name;
  - no field-of-use restriction;
  - no gating (the Base repo is not gated).

**Decisions:**
- **Rename: yes.** Publish under a new name without "Qwen". Credit the origin in the card (for example "fine-tuned from Qwen/Qwen3.5-9B-Base"), which section 6 expressly allows.
- **Commercial use: yes.**

Obligations:
- ship the licence text;
- mark the files as modified;
- keep "Copyright 2026 Alibaba Cloud".

Our own changes may carry our own terms.

Separate check, outside the licence: any teacher outputs or datasets used in training must also allow commercial use.

---

## 5. Benchmarks

**No single independent harness has scored the 9B together with the default-tier candidates** (NVIDIA's NeMo Gym tables in dive-1 cover the 4B, not the 9B). Every source below is either Qwen's own number or another vendor's harness. Compare rows only within one source.

### 5a. Self-reported by Qwen (model card; instruct, thinking mode) [V]

Source: https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/README.md

| Area | Benchmark | 9B | 4B, same table |
|---|---|---:|---:|
| Knowledge | MMLU-Pro | 82.5 | 79.1 |
| Knowledge | MMLU-Redux | 91.1 | — |
| Knowledge | C-Eval | 88.2 | — |
| Knowledge | SuperGPQA | 58.2 | — |
| Knowledge | GPQA-D | 81.7 | — |
| Instruction following | IFEval | 91.5 | 89.8 |
| Instruction following | IFBench | 64.5 | — |
| Instruction following | MultiChallenge | 54.5 | — |
| Long context | AA-LCR | 63.0 | — |
| Long context | LongBench v2 | 55.2 | — |
| Reasoning and code | HMMT Feb25 | 83.2 | — |
| Reasoning and code | HMMT Nov25 | 82.9 | — |
| Reasoning and code | LiveCodeBench v6 | 65.6 | — |
| Reasoning and code | OJBench | 29.2 | — |
| **General agent** | **BFCL-V4** | **66.1** | **50.3** |
| **General agent** | **TAU2** | **79.1** | **79.9** |
| General agent | VITA | 29.8 | — |
| General agent | DeepPlanning | 18.0 | — |
| Multilingual | MMMLU | 81.2 | — |
| Multilingual | MMLU-ProX | 76.3 | — |
| Multilingual | NOVA-63 | 55.9 | — |
| Multilingual | INCLUDE | 75.6 | — |
| Multilingual | Global PIQA | 83.2 | — |
| Multilingual | PolyMATH | 57.3 | — |
| Multilingual | WMT24++ | 72.6 | — |
| Multilingual | MAXIFE | 83.4 | — |
| Vision and GUI | MMMU | 78.4 | — |
| Vision and GUI | MMMU-Pro | 70.1 | — |
| Vision and GUI | ScreenSpot Pro | 65.2 | — |
| Vision and GUI | OSWorld-Verified | 41.8 | — |
| Vision and GUI | AndroidWorld | 57.8 | — |
| Vision and GUI | V* | 90.1 / 88.5 | — |
| Vision and GUI | TIR-Bench | 45.6 / 31.9 | — |

Notes on the table:
- The TAU2 footnote says the airline domain uses the fixes from the Claude Opus 4.5 system card.
- The same card lists GPT-OSS-20B on some rows: AA-LCR 30.7, IFBench 65.1, LCB v6 74.6.
- **Reading for us:**
  - The 9B gains about 16 points over the 4B on BFCL-V4, which covers single- and multi-call function selection and argument filling.
  - It gains **nothing on TAU2**, the multi-turn policy-following agent benchmark.
  - Knowledge and instruction-following gains are 2-3 points.

### 5b. Third-party vendor harnesses (instruct model) [X]

Each table was parsed from the vendor's own card. These are the vendors' internal evaluations, not reproduced.

**LiquidAI LFM3-1.7B card**

Source: https://huggingface.co/LiquidAI/LFM3-1.7B. Setup: vLLM BF16, full context, temp 0.6 (BFCL greedy). The 4B is shown where the same table has it.

| Group | Benchmark | 9B | 4B |
|---|---|---:|---:|
| Tool use | BFCL V4 | 62.83 | — |
| Tool use | ToolSandbox | 76.41 | — |
| Tool use | MCP-Atlas | 42.67 | — |
| Tool use | tau3 4-domain avg | 67.11 | — |
| Agents | LiveClaw | 35.77 | — |
| Agents | Claw-Eval avg | 66.53 | — |
| Agents | Claw-Eval pass^3 | 51.87 | — |
| Agents | BrowseComp-Plus | 38.00 | — |
| Agents | WebArena-Verified | 28.94 | — |
| Agents | EnterpriseOps-Gym | 28.97 | — |
| Agents | AutomationBench | 15.10 | — |
| Coding | SWE-bench Verified | 51.20 | — |
| Coding | SWE-bench Multilingual | 35.00 | — |
| Coding | Terminal-Bench 2.1 | 17.98 | — |
| Coding | LiveCodeBench v6 | 69.86 | — |
| Coding | LCB Pro | 34.43 | — |
| Coding | SciCode | 31.60 | — |
| Instruction following | IFEval | 92.08 | — |
| Instruction following | **IFBench** | **48.84** | — |
| Instruction following | IFStruct | 89.20 | — |
| Instruction following | Multi-IF | 84.44 | — |
| Knowledge | GPQA-D | 80.40 | — |
| Knowledge | HLE (no tools / tools) | 16.41 / 17.50 | — |
| Knowledge | AA-Omniscience | -28.00 | — |
| Knowledge | AA-Omniscience accuracy | 13.17 | — |
| Knowledge | **AA-Omniscience non-hallucination** | **52.59** | **13.64** |
| Long context | AA-LCR | 62.00 | — |
| Long context | **RULER 128K** | **87.11** | **84.63** |
| — | Average | 47.24 | — |

- Note: IFBench here is 48.84, against Qwen's self-reported 64.5.

**OpenBMB MiniCPM5-15B-A2.5B card** (inline SVG chart, Qwen3.5-9B column)

Source: https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B. The card says "Except where marked with *, all scores are internal evaluations (think mode)". * = the official Artificial Analysis value.

| Group | Benchmark | 9B |
|---|---|---:|
| Knowledge | MMLU-Pro | 81.6 |
| Knowledge | MMLU-Redux | 90.9 |
| Knowledge | GPQA-D | 80.6 |
| Knowledge | RBench | 76.2 |
| Knowledge | AA-HLE-Diamond | 4.8* |
| Maths | AIME25 | 86.3 |
| Maths | AIME26 | 87.9 |
| Maths | HMMT Feb26 | 71.6 |
| Maths | HMMT Nov26 | 86.7 |
| Maths | Apex | 1.6 |
| Maths | IMO-AnswerBench | 71.0 |
| Maths | IMO-ProofBench | 22.7 |
| Coding | LCB-Pro Easy / Medium | 66.7 / 10.7 |
| Coding | LCB v6 | 65.1 |
| Coding | SciCode | 28.8 |
| Coding | NL2Repo | 15.8 |
| Coding | SWE-V | 59.8 |
| Coding | SWE-Pro | 35.2 |
| Coding | TB2.1 | 29.2 |
| Instruction following | Multi-IF | 78.2 |
| Instruction following | MultiChallenge | 56.0 |
| Instruction following | IFBench | 65.3 |
| Long context | LongBench v2 128K | 56.1 |
| Long context | **AA-LCR v1.1** | **70.0*** |
| Long context | GraphWalks 128K | 93.5 |
| Tools and agents | BFCL v4 | 66.1 |
| Tools and agents | AutomationBench | 4.3 |
| Tools and agents | **tau3 Banking** | **7.2** |
| Tools and agents | tau3 Telecom | 90.4 |
| Tools and agents | tau3 Airline | 80.5 |
| Tools and agents | tau3 Retail | 79.6 |
| Tools and agents | Claw-Gym | 56.5 |
| Tools and agents | QwenClaw | 44.2 |
| Tools and agents | AA-Briefcase | 0.0* |
| Tools and agents | GDPval-AA | 11.3 |
| — | Average | 53.7 |

**Nanbeige4.3-3B card**

Source: https://huggingface.co/Nanbeige/Nanbeige4.3-3B.

| Group | Benchmark | 9B |
|---|---|---:|
| Coding and terminal | Terminal-Bench 2.1 | 29.20 |
| Coding and terminal | SWE-bench Pro | 33.80 |
| Coding and terminal | SkillsBench | 8.37 |
| Tools and agents | Toolathlon-verified | 26.85 |
| Tools and agents | Claw-Eval | 47.10 |
| Tools and agents | AutomationBench | 6.87 |
| Tools and agents | EnterpriseOps | 27.73 |
| Tools and agents | DeepPlanning | 23.13 |
| Tools and agents | WorkspaceBench Lite | 38.66 |
| Office and finance | BankerToolBench | 16.74 |
| Office and finance | **OfficeQA-Pro v2** | **1.11** |
| Office and finance | **SpreadsheetBench v2** | **0.93** |
| Office and finance | GDPval | 55.27 |
| Office and finance | **FinFIRST** | **1.28** |
| Search | BrowseComp | 27.77 |
| Knowledge and maths | GPQA | 81.70 |
| Knowledge and maths | AIME26 | 88.20 |
| Long context | AA-LCR | 70.28 |
| Long context | MLCR | 73.17 |
| — | Average | 30.72 |

- A harness table on the same card adds JobBench avg 1.69, BrowseComp 23.14 and DRACO 29.64.

**Ornith-1.5-9B card**

Source: https://huggingface.co/ornith-ai/Ornith-1.5-9B (MIT; a derivative-model vendor).

| Group | Benchmark | 9B |
|---|---|---:|
| Terminal | TB2.1 Terminus | 21.3 |
| Terminal | TB2.1 Claude Code | 18.9 |
| SWE | SWE-V | 53.2 |
| SWE | SWE-Pro | 31.3 |
| SWE | SWE-Multi | 39.7 |
| SWE | NL2Repo | 16.2 |
| SWE | SWE Atlas | 9.2 |
| Knowledge | HLE | 14.7 / 24.5 |
| Knowledge | GPQA | 81.7 |
| Tools and agents | **MCP-Atlas** | **46.8** |
| Tools and agents | Toolathlon | 29.6 |
| Tools and agents | WideSearch | 53.6 |
| Tools and agents | BrowseComp | 41.5 |
| Tools and agents | ClawEval | 53.2 |

### 5c. Quantisation fidelity, measured independently [V]

Source: TurinTech `turintech/Qwen3.5-9B-Artemis-GGUF`, RESULTS.md, https://huggingface.co/turintech/Qwen3.5-9B-Artemis-GGUF/blob/main/RESULTS.md. Setup: RTX 5090, llama.cpp b11617, greedy, thinking off.

| File | BFCL live_simple (/258) | Mean KLD (wiki) |
|---|---:|---:|
| BF16 | 216 | — |
| unsloth Q4_K_M | 213 | 0.0275 |
| unsloth UD-Q4_K_XL | — | 0.0135 |
| unsloth IQ4_XS | 213 | 0.0334 |
| unsloth Q5_K_S | — | 0.0084 |
| unsloth Q8_0 | — | 0.0015 |
| bartowski Q4_K_M | 213 | — |
| Artemis Q4_K_M (imatrix) | 221 | 0.0145 |
| Artemis IQ4_XS | 218 | — |

- IFEval (/539): BF16 457, 4-bit builds 445-454. GSM8K (/250): about 238-243. MMLU-Pro sample (/280): 147-157.
- Their summary: "no test separated any of our three files from the original".
- **Caveat:** this covers single-turn simple calls only. The 4B lost 13 points of Tau2 at Q4_K_M under NVIDIA's harness (dive-1 section 5a). **Multi-turn agentic quant sensitivity for the 9B is unmeasured [U].**

### 5d. Community evals attached to the HF repo [V, unverified flags]

Source: https://huggingface.co/api/models/Qwen/Qwen3.5-9B?expand[]=evalResults

- SynthDCB overall 40.85 (Home 38.10, Car 41.23, Phone 47.16); the 4B scored 34.67.
- ExtractBench mean 86.1 (short 92.31, medium 81.12, long 32.22).
- ParseBench mean 31.9.
- MathArena AIME 2026 92.5; HMMT Feb 2026 71.21.
- LongShOTBench 27.26; MDPBench 65.7.

### 5e. Artificial Analysis [S]

The host is blocked from this session, so these come from search summaries only.
- Intelligence Index 32 (reasoning), per the AA article of 5 March 2026 on the Qwen3.5 small models: https://artificialanalysis.ai/articles/qwen3-5-small-models. Other AA pages show about 21, and 14-20 for non-reasoning. The index version is unclear [U].
- tau2-Bench Telecom 86.8 (reasoning) [S].

### 5f. What is missing

- **No When2Call, RelyToolBench, IHEval or other restraint/hallucinated-call benchmark exists for the 9B** [U].
- The 4B is the class-worst on these (When2Call MT 37.85, RelyToolBench 43.35; dive-1).
- Indirect evidence that the 9B is better at abstaining: AA-Omniscience non-hallucination 52.59 against 13.64 for the 4B (LFM3 harness).

---

## 6. Runtime support

The same code path as the 4B (identical architecture string `qwen35`). Evidence is from the GitHub search API, repo ggml-org/llama.cpp, unless noted.

| Runtime | Status | Evidence |
|---|---|---|
| **llama.cpp** | **Supported.** Series support came in **PR #19468 "[MODEL] support qwen3.5 series"** (JJJYmmm, merged 2026-02-10). An earlier PR #19435 (merged 2026-02-08) was reverted by #19453 (2026-02-09). Fixes: #19730 beta/gate shapes (2026-02-19); #19660 graph dedup; #19504 dedicated `GATED_DELTA_NET` op (2026-03-07); #28068 GDN normalisation fix (2026-09-06); **MTP #22673** (2026-05-16); #29143 draft-vocab trim (2026-12-05). | [V] |
| llama.cpp backends | CUDA, HIP, Metal, SYCL, Vulkan (chunked GDN #30207, 2026-11-20), CPU, OpenVINO (9B measured in #27682). See the speed table for per-backend 9B numbers. | [V] |
| llama.cpp open issues touching the 9B | **#34640** Vulkan on Windows: decode is 5-10x slower on NVIDIA Turing (GTX 1660 SUPER 6 GB) and RDNA1 (RX 5700 XT), also seen with 9B Q4_K_M. #34519 Vega iGPU flash-attention register spill at head_dim 256. #33632 SYCL tg regression (-8 %). #30039 RDNA1 prefill regression. #34157 CUDA illegal memory access with `-fa` on Windows. #32316 cache reuse disabled for IMROPE. **#34250** "Qwen3.5-9B checkpoint is 50.25 MiB", about 2 per request, about 38 ms each. #32776 draft-model speculation slows the 9B (x0.60). #32348 `tool_choice=required` with prompt-cache reuse. | [V] |
| **mistral.rs** (Rust) | **Partial.** The safetensors Qwen3.5 path works (PR #1993, merged 2026-03-14, per dive-1); ISQ/UQFF from safetensors. **GGUF `qwen35` does not load**: issue #2125 is OPEN ("Unknown GGUF architecture qwen35") and quantised-GGUF PR #2129 is OPEN. Adaptive speculation fix #2542 merged 2026-11-08; prefix-cache PR #2465 open. | [V] GitHub search API |
| **candle** (Rust) | **Not supported upstream.** Issue #3393 is OPEN. PRs #3461, #3890, #3897, #3906 are OPEN; #3821 closed unmerged. | [V] GitHub search API |
| ONNX | Community only. `onnx-community/Qwen3.5-9B-Onnx` (2026-04-02; one `model.onnx` + data, 49 downloads); assorted others (`luiszx21/Qwen3.5-9B-ONNX-int4-cpu`, an MTP WebGPU export, NVFP4). Not tested through Rust `ort` [U]. | [V] HF API |
| OpenVINO | `OpenVINO/Qwen3.5-9B-int4-ov` (2026-06-11). OVMS reached 61 tok/s on an Arc B580 (#27682). | [V] |
| MLX (Apple) | `mlx-community/Qwen3.5-9B-4bit` (2026-03-02); `lmstudio-community/Qwen3.5-9B-MLX-4bit` (2026-06-02, 573,923 downloads). | [V] HF API |
| vLLM / SGLang / transformers | Card commands use `--tool-call-parser qwen3_coder`, MTP via `qwen3_next_mtp`, and `--language-model-only` for text-only serving. Quantised server builds: RedHatAI FP8-dynamic, AxionML NVFP4, Intel int4-AutoRound, cyankiwi AWQ-4bit. A DFlash speculative draft exists (`z-lab/Qwen3.5-9B-DFlash`). | [V] card, HF API |

**Official GGUF: none.**
- `Qwen/Qwen3.5-9B-GGUF` returns 401 (does not exist or is not public).
- `ggml-org` has no 9B GGUF; it has only the 0.8B, 4B and 35B-A3B [V] HF API.

**Community GGUF repos** [V] HF API:
- `unsloth/Qwen3.5-9B-GGUF` (2026-02-28, 3.07 M downloads)
- `bartowski/Qwen_Qwen3.5-9B-GGUF` (2026-02-27; files include the MTP tensors)
- `lmstudio-community/Qwen3.5-9B-GGUF` (2026-03-02)
- `unsloth/Qwen3.5-9B-MTP-GGUF` (2026-05-13)
- `turintech/Qwen3.5-9B-Artemis-GGUF` (2026-10-15; imatrix Q4_K_M / IQ4_XS / Q5_K_S with published eval)

**Implication.** The 9B tier needs no extra runtime work beyond the 4B tier: same arch, template, parser, state snapshotting and vocabulary. llama.cpp through Rust bindings is the only mature path.

---

## 7. Memory: weights + KV + recurrent state

### 7a. Weights (text-only GGUF, no mmproj) [V] HF tree sizes

| File | Bytes | GiB |
|---|---:|---:|
| unsloth UD-IQ3_XXS | 4,016,235,744 | 3.740 |
| unsloth Q3_K_M | 4,673,643,744 | 4.353 |
| unsloth UD-Q3_K_XL | 5,053,834,464 | 4.707 |
| **unsloth IQ4_XS** | **5,168,653,536** | **4.814** |
| unsloth Q4_K_S | 5,394,097,376 | 5.024 |
| lmstudio Q4_K_M | 5,627,044,256 | 5.241 |
| **unsloth Q4_K_M** | **5,680,522,464** | **5.290** |
| unsloth UD-Q4_K_XL | 5,966,095,584 | 5.556 |
| unsloth Q5_K_M | 6,577,841,376 | 6.126 |
| unsloth Q6_K | 7,458,301,152 | 6.946 |
| unsloth Q8_0 | 9,527,502,048 | 8.873 |
| BF16 | about 17.92 GB | 16.7 |

- bartowski builds carry MTP and are about 0.3-0.5 GB larger:
  - Q4_K_M 6,169,341,984
  - IQ4_XS 5,501,202,464
  - Q6_K 7,958,818,848
  - Q8_0 9,804,541,984
- `unsloth/Qwen3.5-9B-MTP-GGUF` Q4_K_M is 5,868,826,976.
- The vision projector (mmproj) is about 0.92 GB and should be left out for a text assistant.

### 7b. KV cache: only the 8 attention layers. Identical to the 4B [E from V config]

- Per token: 8 layers x 2 (K,V) x 4 KV heads x 256 dims x 2 B = **32,768 B (32 KiB) at f16**.
- q8_0: 17,408 B. q4_0: 9,216 B.

| Context | f16 | q8_0 | q4_0 |
|---|---:|---:|---:|
| 8,192 | 256 MiB | 136 MiB | 72 MiB |
| 32,768 | 1,024 MiB | 544 MiB | 288 MiB |
| 131,072 | 4,096 MiB | 2,176 MiB | 1,152 MiB |

### 7c. Recurrent state [E], matching a measurement [V]

- SSM: 24 layers x 32 V-heads x 128 x 128 x 4 B = 48 MiB.
- Conv: 24 x 3 x 8,192 x 4 B = 2.25 MiB.
- **Total 50.25 MiB per sequence.** llama.cpp #34250 measured exactly "Qwen3.5-9B checkpoint is 50.25 MiB".
- Each prefix-cache checkpoint costs the same in host RAM.

### 7d. Measured peak memory [V] (Artemis RESULTS.md)

Setup: RTX 5090, llama.cpp b11617, all layers on GPU, **8,192 context, f16 KV, `-np 1`, no projector, `--cache-ram 0`**.

| File | Peak GPU | Peak host |
|---|---:|---:|
| unsloth IQ4_XS | **5.3 GiB** | 5.3 GiB |
| Artemis IQ4_XS | 5.4 GiB | 5.3 GiB |
| unsloth / Artemis Q4_K_M | **5.7 GiB** | 5.7 GiB |
| unsloth UD-Q4_K_XL | 6.1 GiB | 6.0 GiB |
| Q5_K_S | 6.2 GiB | 6.2-6.4 GiB |
| bartowski Q4_K_M (with MTP) | 6.0 GiB | 6.2 GiB |
| Q8_0 | 8.8 GiB | 9.3 GiB |
| BF16 | 15.9 GiB | 17.1 GiB |

- With the projector: 7.0 GiB GPU.
- With llama-server's default 8 GiB prompt cache (`--cache-ram` not set), host memory grew to 9.3-9.9 GiB over a long run.
- **CPU-only** (Ryzen 9 5900X, Q4_K_M, 8k, llama-server default slots, cache off): **peak RSS 8.21 GiB** (8.15 GiB just after load).

### 7e. Fully offloaded estimates [E]

**Calibration.** In llama.cpp the `token_embd` table stays in host memory when all layers are offloaded. So:

VRAM ≈ (file − token_embd) + KV + 0.05 GiB state + about 0.64 GiB buffers and CUDA context.

This reproduces the measured Q4_K_M 5.70, IQ4_XS 5.25 and Q8_0 8.81 GiB. Assumed token_embd sizes, in GiB:

| Quant | token_embd |
|---|---:|
| Q3_K | 0.41 |
| IQ4_XS | 0.50 |
| Q4_K | 0.53 |
| Q5_K | 0.65 |
| Q6_K | 0.78 |
| Q8_0 | 1.01 |

**Estimated totals (GiB):**

| Quant | 8k f16 | 16k f16 | 32k f16 | 32k q8_0 | 32k q4_0 | 128k f16 | 128k q8_0 | 128k q4_0 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| UD-IQ3_XXS | about 4.3 | about 4.55 | about 5.05 | about 4.58 | — | — | — | — |
| Q3_K_M | 4.88 | 5.13 | 5.63 | 5.16 | 4.92 | 8.6 | 6.76 | 5.76 |
| **IQ4_XS** | **5.25 (meas. 5.3)** | 5.50 | 6.00 | **5.53** | 5.28 | 9.0 | 7.13 | 6.13 |
| **Q4_K_M** | **5.70 (meas. 5.7)** | 5.95 | 6.45 | 5.98 | 5.73 | 9.45 | 7.57 | 6.57 |
| Q5_K_M | 6.41 | 6.66 | 7.16 | 6.69 | — | — | — | — |
| Q6_K | 7.11 | 7.36 | 7.86 | 7.39 | — | — | — | — |
| Q8_0 | 8.81 (meas. 8.8) | 9.06 | 9.56 | 9.09 | — | — | — | — |

Two more IQ4_XS points: 8k with q8 KV is 5.13 GiB; 16k with q8 KV is 5.27 GiB.

### 7f. Fit against the tiers

**6 GB VRAM (default, budget 5-5.5 GB): does not fit at a quality quant.**
- 8k: only IQ4_XS fits, at 5.25-5.4 GiB, which is at or above the budget's edge. Q4_K_M is 5.7 GiB measured.
- 32k: needs Q3-class weights (Q3_K_M with q8 KV is 5.16 GiB) or q4_0 KV on IQ4_XS (5.28 GiB). Both are quality risks.
- Windows desktops that drive the display from the same GPU lose another 0.3-0.8 GB.
- **Partial offload** is a fallback [E], for example `-ngl` about 26-28 of 32 layers with the rest on the CPU:
  - With about 85 % of the weights on the GPU and DDR5 at about 60 GB/s effective, decode would be about 22-24 tok/s on an RTX 4050 Laptop (192 GB/s) and about 30-33 tok/s on an RTX 3060 Laptop 6 GB (336 GB/s). The 4B fits entirely on the same cards and runs at about 40-75 tok/s (dive-1). So partial offload is usable, but it is slower than the 4B and leaves no VRAM headroom for long context.
  - A third-party estimate of 19-23 tok/s on a 4060 8 GB "with offload" [S] (willitrunai) is consistent.

**8 GB VRAM:** fits.
- Q4_K_M at 16k f16 (5.95 GiB) or 32k f16 (6.45 GiB), or q8 KV at 32k (5.98 GiB).
- Real report: RTX 4060 Laptop 8 GB ran UD-Q4_K_XL at 16k (#32348) [V]. RX 5700 XT 8 GB ran a 9B Q4_K_M at 128K with q4_0 KV (#30039) [V].
- 128k needs q8 KV (7.57 GiB, tight) or q4_0 KV.

**12 GB VRAM:** fits comfortably. Q6_K at 32k is 7.86 GiB; Q8_0 at 32k is 9.56 GiB; Q4_K_M at 128k f16 is 9.45 GiB.

**CPU or iGPU laptops:**
- **16 GB RAM:** workable. Measured 8.2 GiB RSS at 8k with default slots. With `-np 1` and `--cache-ram 0` I expect about 6-6.5 GiB at 8k and about 7 GiB at 32k [E].
- **8 GB RAM: not viable** next to the OS and the app.

**Apple Silicon:**
- 16 GB Mac: fits (about 6.8 GiB at 32k) [E]. macOS gives the GPU about two thirds of unified memory by default, roughly 10.7 GB on a 16 GB machine [E, general knowledge, not checked here].
- 8 GB Mac: no.

### 7g. Comparison with the 4B (dive-1)

| | 9B | 4B |
|---|---:|---:|
| Q4_K_M at 32k f16 | 6.45 GiB | 4.10 GiB |
| Q4_K_M weights | 5.29 GiB | 2.55 GiB |

The KV cost is identical; the weights alone are 2.1x larger.

---

## 8. Speed

All rows are measured on the 9B in llama.cpp [V] from issue bodies read via the GitHub search API, unless marked.

| Hardware | Quant / settings | Prompt (tok/s) | Generation (tok/s) | Source |
|---|---|---:|---:|---|
| RTX 4070 12 GB (504 GB/s), CUDA | Q4_K_M, b12602, 4k, thinking off | — | **74.5** (4B on the same run: 116.7) | #32776 |
| RX 7800 XT 16 GB, Vulkan | Q4_K_M | about 1,856-1,888 | 83 | #30841 |
| **RX 5700 XT 8 GB**, Vulkan, Windows, b10000 | Q4_K_M | 387 | **51.8** | #34640 |
| RX 5700 XT 8 GB | 9B fine-tune Q4_K_M, q4_0 KV, 10.9k prompt | 270 (151.6 after regression) | 44.5 | #30039 |
| Intel Arc A770 16 GB, Vulkan | Q6_K fine-tune, MTP, 256K ctx, q4_1 KV | 48 | 49 | #24199 |
| Intel Arc B580, llama.cpp OpenVINO backend | Q4_K_M | 2,996 | 18.4 | #27682 |
| Intel Arc B580, OVMS | int4 | — | 61 | #27682 |
| SYCL Intel GPU | Q4_K_M | — | 56.0, MTP 61.2 (+9 %) | #27373 |
| SYCL Intel GPU | IQ4_XS | — | 39.0, MTP 57.6 | #27373 |
| SYCL Intel GPU | Q3 / IQ3 | — | slower with MTP | #27373 |
| **Core Ultra 9 288V (Lunar Lake), Arc 140V iGPU**, SYCL | Q4_K_M | **502** | **18.2** | #28134 |
| **Core Ultra 7 255H iGPU** (DDR5-5600), SYCL | Q4_K_M | **168.6** | **11.7** (10.84 after an 8 % regression) | #33632 |
| **Ryzen 7 7735HS + Radeon 680M** (DDR5-4800), `-ngl 0` | Q4_K_M | — | **7.9-8.5** | #31229 |
| **Apple M5 32 GB, Metal** | Q4_K_M, pp256 | **597** | **20.2** | #25547 |
| Apple M5, CPU only, 4 threads | Q4_K_M | 27.8 | 11.9 | #25547 |
| Snapdragon 865 (Adreno), patched | Q4_0 | — | 5.0 | #33929 |

**Estimates for cards nobody measured** [E], scaled by bandwidth from the RTX 4070 (74.5 tok/s at 504 GB/s, about 75 % bandwidth efficiency):

| Card | Bandwidth | Estimated generation | Fits fully at 8k Q4_K_M? |
|---|---:|---:|---|
| RTX 3070 / 3070 Laptop 8 GB | 448 GB/s | about 66 | yes |
| RTX 4060 desktop 8 GB | 272 GB/s | about 40 | yes |
| RTX 4060 Laptop 8 GB | 256 GB/s | about 38 | yes |
| RTX 3060 Laptop 6 GB | 336 GB/s | about 50 | **no** (IQ4_XS borderline) |
| RTX 4050 Laptop 6 GB | 192 GB/s | about 28 | **no** |

- Third-party data points: modelfit reports 45.5 tok/s on a 4060 Ti [S]; willitrunai estimates 19-23 tok/s on a 4060 8 GB with offload [S].

**Prefill on laptops is the user-visible cost.**
- At 168-502 tok/s on iGPUs, a 32k prompt takes about 65-195 s.
- On CPU at about 28 tok/s it takes about 20 minutes.
- The 9B is therefore only a sensible long-context tier on a discrete GPU or Apple Silicon. On CPU or iGPU laptops the 4B is the better default: about 1.6-2x faster at the same context, and it fits in 8 GB RAM.

**MTP self-speculation:**
- Measured +9 % on SYCL Q4_K_M and about +48 % on IQ4_XS (#27373).
- Unsloth claims about 1.5-2x in general [V card claim, not measured on the 9B].
- Classic draft-model speculation makes the 9B slower: x0.60 (#32776).

---

## 9. Fine-tuning tooling and quirks

- **Start point:** `Qwen/Qwen3.5-9B-Base` (Apache-2.0, ungated). Its control tokens are trained for chat-template LoRA (Base card quote in section 1).
- **transformers:**
  - `Qwen3_5ForCausalLM` loads the text LM and **drops `mtp.*` and `model.visual.*`**, so the MTP head is lost unless grafted back [V] modeling_qwen3_5.py (dive-1).
  - The GDN fast path needs the `fla` / `causal_conv1d` kernels.
  - Packing needs `cu_seq_lens_q` to reach the GDN kernels (transformers #45034, merged 2026-05-13).
- **No `generation_config.json` + config `eos_token_id` 248044 (`<|endoftext|>`).**
  - Chat turns end with `<|im_end|>` (248046).
  - TRL #8564 (closed) describes a model saved after SFT that does not stop because generation config lacked the end-of-turn token.
  - **Write a `generation_config.json` with `eos_token_id: [248046, 248044]`** in our published model, and set the EOS explicitly in llama.cpp GGUF metadata [V issue, E remedy].
- **TRL:**
  - #5213 (closed): prompt/completion tokenisation mismatch warning on Qwen3.5-9B.
  - #8050 (OPEN): `parse_response` puts tool calls into `reasoning_content`.
  - #8499 (OPEN): AsyncDistillation leaks GDN state across packed samples. This directly affects 9B-to-4B distillation; disable packing or fix it.
  - #8923 (open): AsyncGRPO tree packing memory at GDN head dim 256.
  - [V] GitHub search API.
- **Axolotl:**
  - #3453 (closed): Qwen3.5-9B sample packing gave loss 0.
  - GDN-aware packing fixes #4030 and #4214.
  - #4141: merged adapter carries the base's MTP weights [V].
- **LlamaFactory:**
  - **#10637 (OPEN):** 9B + Unsloth initial loss abnormally low on a tool-call SFT. Likely a label masking or template issue; verify the loss mask on tool turns.
  - #10287 (closed): attribute error.
  - #10258: exported LoRA model is smaller because vision and MTP are dropped [V].
- **Unsloth:**
  - Qwen3.5 guide and notebooks exist. Docs give **bf16 LoRA VRAM of about 22 GB for the 9B** [S], and a third party reports that Unsloth "advises against 4-bit QLoRA for Qwen 3.5" [S] (unsloth.ai is blocked here).
  - So bf16 LoRA fits a single 24 GB card only at short sequence lengths. Realistically use a 40-80 GB GPU.
- **Full fine-tune:** about 9 B trainable parameters, so 2-4 x 80 GB with ZeRO-3/FSDP. The untied head adds 1 B parameters versus a tied model of the same depth.
- **248k vocabulary:** logits at 8k sequence length are 248,320 x 8,192 x 2 B = **4.07 GB (bf16)**. Use chunked or fused cross-entropy [E].
- **LoRA to GGUF:** #21125 (closed), a V-head reorder crash in `convert_lora_to_gguf`; #28324 fix (dive-1). Merge before converting [V].
- **LoRA targets [E]:** `in_proj_qkv`, `in_proj_z`, `out_proj`, `q/k/v/o_proj`, `gate/up/down_proj`.

**As a distillation teacher:**
- **Same tokenizer size (248,320) and chat template as the 0.8B, 2B and 4B** [V configs]. Logit KD (forward or reverse KL on full or top-k logits) and on-policy distillation (student samples, teacher scores) need no vocabulary mapping.
- Teacher inference at 8k for logit KD needs about 18 GB BF16 weights plus the logits. One 24-48 GB GPU is enough.
- **Teacher quality caveat:** TAU2 79.1 (9B) against 79.9 (4B, self-reported) means the 9B adds little for multi-turn policy-following traces. Its gains are BFCL-style call construction (+16), knowledge, long context and abstention.
- Larger Qwen teachers on the same `vocab_size` 248,320 with `apache-2.0` card metadata exist [V config + HF API; full licence text and tokenizer identity not checked]:
  - `Qwen/Qwen3.6-27B`
  - `Qwen/Qwen3.6-35B-A3B`
  - `Qwen/Qwen3.8-27B`
  - `Qwen/Qwen4-35B-A3B`
- **Suggested split:**
  - a large teacher for sequence-level SFT traces and RL reference;
  - the 9B for cheap logit KD and on-policy distillation into the 4B/2B;
  - the 9B fine-tuned itself as the 8-12 GB tier.
- There is no published data on 9B-to-4B self-distillation gains [U].

---

## 10. Strengths for this use case

1. **2026, Apache-2.0, Base published, rename and commercial use allowed.** No caps and no acceptable-use policy.
2. **Same runtime and data path as the 4B.** Identical architecture, KV geometry, state size, template, parser and vocabulary. A second tier costs only a second GGUF and a second training run.
3. **Better single-call tool construction:**
   - BFCL-V4 66.1 against 50.3 for the 4B (self-reported); 62.83 in the LFM3 harness.
   - ToolSandbox 76.41; MCP-Atlas 42.7-46.8; tau3 Telecom 90.4, Airline 80.5, Retail 79.6.
4. **Strong long context for its size:**
   - RULER-128K 87.11 (4B 84.63); GraphWalks-128K 93.5.
   - AA-LCR 62-70 (70.0 is the official AA value via the MiniCPM5 card); LongBench v2 55-56.
   - KV is only 32 KiB/token, so 32k fits 8 GB cards.
5. **Much better abstention than the 4B** on AA-Omniscience (non-hallucination 52.59 against 13.64). This is the best available proxy for the restraint weakness found in the 4B.
6. **Quantisation-robust on simple calls and fidelity metrics.** Q4_K_M and IQ4_XS stay within 3 calls of BF16 on BFCL live_simple; mean KLD is 0.014-0.033 at 4-bit (Artemis).
7. **Knowledge and instruction following:** MMLU-Pro 82.5, GPQA-D 80.4-81.7, IFEval 91.5-92.1.
8. **Natural teacher for the 4B/2B student:** same vocabulary and template, so logit-level KD works.
9. **Broad ecosystem:**
   - 4.4 M downloads.
   - Many GGUF, MLX, OpenVINO, FP8 and NVFP4 builds.
   - An MTP GGUF; a DFlash drafter.
   - SAEs for the Base (useful for interpretability and safety checks).

## 11. Weaknesses and risks

1. **Fails the 6 GB default tier** (the user's stated default):
   - Q4_K_M is 5.7 GiB measured at 8k and about 6.45 GiB at 32k.
   - IQ4_XS is borderline at 8k only.
   - It also fails 8 GB-RAM laptops (8.2 GiB RSS measured).
2. **No multi-turn agentic gain over the 4B on Qwen's own TAU2** (79.1 against 79.9). Its agentic RL ceiling appears similar.
3. **Office, spreadsheet and finance agent tasks are near zero in third-party tables:**
   - SpreadsheetBench v2 0.93
   - OfficeQA-Pro 1.11
   - FinFIRST 1.28
   - BankerToolBench 16.74
   - tau3 Banking 7.2
   - AA-Briefcase 0.0
   - AutomationBench 4.3-15.1

   These are our app's core domains. In-domain tool SFT and RL are required whichever size we pick. (These harnesses are agentic and file-based, so the numbers partly reflect missing harness skills rather than missing knowledge [E].)
4. **Benchmark spread between harnesses:**
   - IFBench 64.5 (Qwen) against 48.84 (LFM3) against 65.3 (MiniCPM5).
   - BFCL V4 66.1 against 62.83.

   Treat any single number with caution and run our own eval at the shipped quant.
5. **Restraint is unmeasured for the 9B** (no When2Call or RelyToolBench). The 4B is the class-worst; the 9B is only inferred to be better via AA-Omniscience.
6. **Same hybrid-state runtime friction as the 4B:**
   - no KV-shift cache reuse (#32316);
   - 50.25 MiB checkpoints at about 38 ms each (#34250);
   - draft models slow it down (#32776);
   - tool calls inside `<think>` (#20837, the 9B was the reporter's model);
   - `tool_choice=required` with cache reuse (#32348, open, on an 8 GB laptop).
7. **Windows/Vulkan regressions affecting likely optional-tier cards:**
   - #34640: 5-10x decode slowdown on Turing and RDNA1 under Vulkan;
   - #34157: CUDA `-fa` crash on Windows;
   - #33632: SYCL regression.

   Pin and test a known-good llama.cpp build per backend.
8. **Rust-native runtimes lag:** no upstream candle support; mistral.rs cannot load the GGUF.
9. **Untied 2 B embedding and head:** the quantised file is about 0.5 GB larger than a tied equivalent. The head also gets quantised (a quality-sensitive tensor); prefer Q6_K/Q8_0 `output` tensors in our own quant.
10. **No `generation_config.json`, and config EOS differs from the chat EOS.** This is a stop-token trap in fine-tuning and export (section 9).
11. **Thinking-by-default verbosity:** a 32k output budget is recommended in thinking mode. On a 40 tok/s laptop GPU that is minutes. Use non-thinking or short-thinking tool turns.
12. **CPU and iGPU speed:** 8-18 tok/s generation and slow prefill make it a poor fit for non-GPU laptops.
13. **Unverified items:**
    - Artificial Analysis figures (host blocked);
    - measured speeds on 6-8 GB NVIDIA laptop GPUs;
    - multi-turn agentic quant loss;
    - 9B ONNX through `ort`.

## 12. Recommendation and conditions

**Do not disqualify. Use it as the optional 8-12 GB tier and as a logit/on-policy teacher. Do not make it the default.**

**Optional tier ship plan:**
- **8 GB GPUs:** Q4_K_M (imatrix, Q6_K `output`) with 32k q8_0 KV (about 6.0 GiB) or 16k f16 (about 5.95 GiB).
- **12 GB GPUs or 16 GB Apple:** Q6_K at 32k (about 7.9 GiB).
- Detect VRAM at startup and pick the tier automatically. Fall back to the 4B below 7.5 GB free VRAM.

**Training:**
- Start from `Qwen/Qwen3.5-9B-Base`, or A/B against the instruct model as recommended for the 4B in dive-1 section 12.
- Use the same SFT data as the 4B: tool traces with many negative and irrelevance cases, plus error recovery.
- Use the same execution-checked RL.
- Set an explicit EOS and `generation_config.json`.
- Disable packing in TRL distillation until #8499 is fixed.

**Teacher role:**
- Use the 9B for logit KD and on-policy distillation into the 4B (same vocabulary).
- Use a larger same-vocabulary Apache-2.0 Qwen model (Qwen3.6-27B / 35B-A3B, Qwen3.8-27B or Qwen4-35B-A3B) for trace generation where multi-turn agentic quality matters, after checking each licence text.

**Evaluation gate:** measure When2Call-style restraint, Tau2-style multi-turn success and in-app spreadsheet/finance tool tasks on the shipped 9B and 4B GGUFs. Keep the 9B tier only if it beats the 4B on these by a margin that justifies about 1.6x slower decoding.

---

## Sources (primary unless noted)

**Qwen (Hugging Face):**
- https://huggingface.co/api/models/Qwen/Qwen3.5-9B (also `?expand[]=evalResults`, `?expand[]=safetensors`), https://huggingface.co/api/models/Qwen/Qwen3.5-9B-Base, `/commits/main`, `/tree/main`
- https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/README.md, `/config.json`, `/chat_template.jinja`, `/tokenizer_config.json`, `/LICENSE`, `/model.safetensors.index.json`
- https://huggingface.co/Qwen/Qwen3.5-9B-Base/raw/main/README.md, `/config.json`, `/LICENSE`, `/tokenizer_config.json`
- https://huggingface.co/api/models?author=Qwen&sort=createdAt&direction=-1
- https://huggingface.co/Qwen/Qwen3.6-27B/raw/main/config.json (and Qwen3.6-35B-A3B, Qwen3.8-27B, Qwen4-35B-A3B configs and API licence tags)

**GGUF and other builds:**
- https://huggingface.co/unsloth/Qwen3.5-9B-GGUF, https://huggingface.co/unsloth/Qwen3.5-9B-MTP-GGUF, https://huggingface.co/bartowski/Qwen_Qwen3.5-9B-GGUF, https://huggingface.co/lmstudio-community/Qwen3.5-9B-GGUF (HF API `expand[]=gguf` and tree sizes)
- https://huggingface.co/turintech/Qwen3.5-9B-Artemis-GGUF/blob/main/RESULTS.md (measured memory, KLD, BFCL/IFEval fidelity)
- https://huggingface.co/onnx-community/Qwen3.5-9B-Onnx, https://huggingface.co/OpenVINO/Qwen3.5-9B-int4-ov, https://huggingface.co/mlx-community/Qwen3.5-9B-4bit, https://huggingface.co/lmstudio-community/Qwen3.5-9B-MLX-4bit, https://huggingface.co/z-lab/Qwen3.5-9B-DFlash

**Third-party benchmark tables [X]:**
- https://huggingface.co/LiquidAI/LFM3-1.7B
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B
- https://huggingface.co/ornith-ai/Ornith-1.5-9B

**Community evals:** https://huggingface.co/datasets/X-LANCE/SynthDCB, https://huggingface.co/datasets/llamaindex/ExtractBench (via the evalResults API)

**GitHub (GitHub search API):**
- llama.cpp:
  - PRs #19435, #19453, #19468, #19504, #19660, #19730, #22673, #28068, #29143, #30207
  - issues #20837, #21125, #24199, #25547, #27373, #27682, #28134, #30039, #30841, #31229, #32316, #32348, #32776, #33134, #33632, #33929, #34157, #34250, #34519, #34640
- mistral.rs: #1993, #2125, #2129, #2465, #2542
- candle: #3393, #3461, #3821, #3890, #3897, #3906
- TRL: #5213, #8050, #8499, #8564, #8923
- Axolotl: #3453, #4030, #4141, #4214
- LlamaFactory: #10258, #10287, #10637
- transformers: #43830, #45034; modeling_qwen3_5.py (via dive-1)

**Secondary [S]:**
- Release coverage: https://www.marktechpost.com/2026/03/02/alibaba-just-released-qwen-3-5-small-models-a-family-of-0-8b-to-9b-parameters-built-for-on-device-applications/ , https://gigazine.net/gsc_news/en/20260303-qwen-3-5-small , VentureBeat coverage
- Artificial Analysis: https://artificialanalysis.ai/articles/qwen3-5-small-models
- Speed and fit estimates: willitrunai.com, modelfit.io
- Unsloth docs (VRAM table)

**Blocked from this session** (could not verify directly): artificialanalysis.ai, unsloth.ai, *.github.io benchmark pages.
