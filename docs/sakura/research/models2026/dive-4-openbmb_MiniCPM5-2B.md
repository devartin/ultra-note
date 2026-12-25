# Deep dive 4: openbmb/MiniCPM5-2B

Role under review: default model for CPU-only laptops, and the lowest-risk pure-Rust option. Training would start from `openbmb/MiniCPM5-2B-Base`, `-Midtrain`, `-SFT` or the final release.

Date of research: 2026-12-15. Evidence labels used below:
- **[V]** vendor or self-reported (OpenBMB model card, GitHub or discussions).
- **[I]** independent third party.
- **[M]** measured or computed here from primary files (config.json, file sizes, template).
- **[E]** my estimate (arithmetic from bandwidth and FLOPs, not a measurement).
- **[U]** unverified (I could not reach the source, or found none).

Hosts this session could not reach: artificialanalysis.ai, betterstack.com, mindstudio.ai, the HF xet/CDN host for byte-range reads of weights, and the GitHub REST API for OpenBMB/MiniCPM. raw.githubusercontent.com and huggingface.co worked. No weights were downloaded.

---

## 1. Identity and release

| Repo | Role | HF `createdAt` | Params (safetensors) |
|---|---|---|---|
| `openbmb/MiniCPM5-2B` | final release (SFT, then RL, then OPD) | 2026-09-06T11:12:19Z | 2,516,756,480 (BF16) |
| `openbmb/MiniCPM5-2B-Base` | pre-training only (stable + decay) | 2026-08-27T09:28:30Z | 2,516,756,480 |
| `openbmb/MiniCPM5-2B-Midtrain` | after mid-training, before SFT | 2026-09-01T06:21:58Z | 2,516,756,480 |
| `openbmb/MiniCPM5-2B-SFT` | SFT only, before RL/OPD | 2026-08-27T09:28:38Z | 2,516,756,480 |
| `openbmb/MiniCPM5-2B-GGUF` | official GGUF: F16, Q8_0, Q4_K_M | 2026-09-05T01:44:34Z | - |
| `openbmb/MiniCPM5-2B-MLX` | MLX 4-bit | 2026-09-05 | - |
| `openbmb/MiniCPM5-2B-GPTQ` | GPTQ 4-bit | 2026-09-07 | - |
| `openbmb/MiniCPM5-2B-DSpark` (+ `-DSpark-GGUF`) | speculative-decoding draft head, 324M params | 2026-09-06 / 2026-09-09 | 323,776,001 |
| `litert-community/MiniCPM5-2B` | LiteRT-LM int4 (1.55 GB) and int8 (2.55 GB) | 2026-09-07 | - |

- Public announcement: GitHub news line "[2026.09.07] MiniCPM5-2B is released" (https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/README.md, line 46). An Artificial Analysis article is dated "September 7, 2026" (https://artificialanalysis.ai/articles/openbmb-releases-minicpm5-2b; search snippet only, **[U]** directly).
- API sources: https://huggingface.co/api/models/openbmb/MiniCPM5-2B?expand[]=createdAt&expand[]=safetensors and the same call for each variant.
- Popularity: 1.13M downloads and 1,410 likes on the main repo; 827k downloads on the official GGUF (HF API, 2026-12-15).
- Family: MiniCPM5-1B (2026-05-21, 1.08B) and MiniCPM5-15B-A2.5B MoE (2026-11-18, 15.0B total, Apache-2.0). All three share a byte-identical `tokenizer.json`: the HF `x-linked-etag` is `ec0bf9a34dc884738494ed1f74d0c5327b06d690` for each **[M]**.
- **Conclusion: a 2026 model. It qualifies under the "modern" rule.**

## 2. Architecture (config.json) [M]

Source: https://huggingface.co/openbmb/MiniCPM5-2B/raw/main/config.json

```
architectures: LlamaForCausalLM   model_type: llama
num_hidden_layers 42   hidden_size 2048   intermediate_size 6144 (SwiGLU, silu)
num_attention_heads 16   num_key_value_heads 2 (GQA 8:1)   head_dim 128
rope_theta 5,000,000   rope_scaling null   max_position_embeddings 131072
rms_norm_eps 1e-6   tie_word_embeddings false   vocab_size 130,560
bos 0 (<s>), eos [1 (</s>), 130073 (<|im_end|>)], pad 1
```

- Every layer uses full causal attention. There is no sliding window, no SSM and no linear-attention layer. OpenBMB confirms in discussion #6 (https://huggingface.co/openbmb/MiniCPM5-2B/discussions/6): "MiniCPM5-2B is dense full attention, so there's no SWA or linear-attention variant of this checkpoint". Their hybrid sparse/linear design (MiniCPM-SALA) was not applied to this model.
- The parameter count checks out exactly:
  - attention per layer = 2048x2048 (q) + 2x(2048x256) (k, v) + 2048x2048 (o) = 9,437,184
  - MLP per layer = 3 x 2048 x 6144 = 37,748,736
  - norms per layer = 4,096
  - 47,190,016 per layer x 42 + 2,048 final norm = **1,981,982,720 non-embedding**, which matches the card
  - plus 2 x (130,560 x 2,048) untied embeddings = **2,516,756,480 total**. There are no biases.
- The Base, Midtrain and SFT configs are identical, except that **Base sets `max_position_embeddings` to 524,288**. This is undocumented. Midtrain, SFT and final use 131,072.

## 3. Context

- Native context is 131,072 tokens (config, and the card's "Context Length: 131,072") **[V/M]**. No YaRN or extension recipe is documented. `rope_scaling` is null.
- LongBench v2 was run at the native 128K: "Prompts are truncated to 120,000 tokens... Middle truncation", on all 503 examples (OpenBMB in discussion #7, https://huggingface.co/openbmb/MiniCPM5-2B/discussions/7) **[V]**.
- Long-context ability comes from the "LongDeca stage" of pre-training and from long-context RL data. The SFT data has short prompts (OpenBMB in discussion #15) **[V]**.

## 4. Chat template and tool-calling format [M]

Source: https://huggingface.co/openbmb/MiniCPM5-2B/raw/main/chat_template.jinja (5,435 bytes). `tokenizer_config.json` carries no `chat_template` key, so the `.jinja` file is authoritative.

**Prompt layout.** ChatML-style turns: `<|im_start|>role\n...<|im_end|>`, with BOS `<s>` first.

**Tool definitions.** These go into the system turn as:

```
# Tools

You are provided with function signatures within <tools></tools> XML tags:
<tools>
{json schema per line}
</tools>

Tool usage guidelines:
- You may call zero or more functions. If no function calls are needed, just answer normally and do not include any <function ... </function>.
- When calling a function, return an XML object within <function ... </function> using:
<function name="function-name"><param name="param-name">param-value</param></function>
- param-value may be multi-line. If it contains <, & or newline characters, wrap it in a CDATA block: <param name="param-name"><![CDATA[...multi-line value...]]></param>
```

A system prompt can contain the placeholder `<tool_def_sep>` to choose where the tool block is inserted. Otherwise the block is appended after the system text.

**Calls emitted by the model.**
- Format: `<function name="X"><param name="a">v</param>...</function>`, written after the visible content.
- Several calls are rendered back to back, separated by a newline. This is how **parallel calls** are represented.
- There is no call id.

**Tool results.**
- Results come back as a *user* turn: `<|im_start|>user\n<tool_response>\n...\n</tool_response>...<|im_end|>`.
- Consecutive `tool` messages are merged into a single user turn holding several `<tool_response>` blocks.
- Matching results to calls is positional only.

**Special tokens** (from `tokenizer.json` added_tokens):
- `<function` (18), `</function>` (19), `<param` (20), `</param>` (21), `<tool_response>` (10/11) and `<tools>` (12/13) are single special tokens. That makes calls cheap to emit and easy to constrain with a grammar.
- `<think>` (8) and `</think>` (9) are **not** special, so a decoder will print them unless it handles them.
- Unused legacy specials are also present (`<tool_call>`, `<|tool_call|>`, `<arguments>`, `<parameters>`, `<|execute_start|>`, ...).

**Reasoning.** The model is **think-first**:
- Generation opens `<think>\n` when `enable_thinking=true`. With `enable_thinking=false` the template pre-fills `<think>\n\n</think>\n\n`.
- Past assistant turns without reasoning get an empty think block.
- `ns.last_query_index` is computed but **never used**, so any `reasoning_content` supplied for earlier turns is re-rendered into the history. The client must strip old reasoning itself to save context.

**Known template defects** (open community reports):
1. Discussion #30 (https://huggingface.co/openbmb/MiniCPM5-2B/discussions/30): OpenAI-style **string `arguments` crash the template** (`'str object' has no attribute 'items'`). Non-string values are written with `{{ param_value }}`, so a boolean `false` renders as Python `False` and objects render as Python repr, for example `{'cabin': 'economy'}`. Typed arguments (numbers, booleans, arrays, objects) are therefore not represented as JSON in the training format. We must normalise this in our own training and inference template.
2. Discussion #32: list-of-parts message content is **silently dropped**, and a list-type system message raises a `TypeError`.
3. Discussion #19 (merged 2026-09-21) removed a dead `<tool_sep>` branch from the final repo's template. **The Base, Midtrain and SFT repos, plus the MLX and GPTQ repos, still ship the older 9,060-byte template with that branch.** Fine-tuning from those checkpoints should use the final repo's template, or our own fixed version.

**Documented tool behaviour.**
- OpenBMB recommends SGLang `--tool-call-parser minicpm5` (model card, "Tool Calling").
- vLLM has a `minicpm5xml` tool parser (https://docs.vllm.ai/en/latest/api/vllm/tool_parsers/minicpm5xml_tool_parser/).
- llama.cpp has a dedicated MiniCPM5 handler (section 7).
- The template tells the model it "may call zero or more functions". Community reports show weak "knowing when not to call" behaviour (section 10).

## 5. Licence

- **Model card metadata:** `license: apache-2.0`. The card's License section says: "This repository and MiniCPM model weights are released under the [Apache-2.0](https://github.com/OpenBMB/MiniCPM/blob/main/LICENSE) License."
- **The HF repo has no LICENSE or NOTICE file** (HTTP 404 for both).
- The GitHub LICENSE (https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/LICENSE, 11,335 bytes) **matches the official Apache 2.0 text word for word**. I normalised whitespace and diffed it against https://www.apache.org/licenses/LICENSE-2.0.txt. The only difference is the appendix boilerplate, filled in as "Copyright [OpenBMB]".
- The GitHub README says: "This repository and MiniCPM models are released under the Apache-2.0 License."
- There is **no separate "MiniCPM Model License"** file at the repo root. The legacy filenames return 404, and no NOTICE file exists.

Verbatim clauses (Apache-2.0):
- **Commercial use and derivatives, §2:** "each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- **Patent, §3:** grant to "make, have made, use, offer to sell, sell, import, and otherwise transfer the Work". It terminates "If You institute patent litigation ... alleging that the Work ... constitutes direct or contributory patent infringement".
- **Redistribution and attribution, §4:**
  - "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and"
  - "(b) You must cause any modified files to carry prominent notices stating that You changed the files; and"
  - "(c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work..."
  - "(d) If the Work includes a "NOTICE" text file ..." There is none, so (d) does not apply.
  - "You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole..."
- **Naming, §6 Trademarks:** "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file." So a new name that does not contain "MiniCPM" is the cleanest route. A line such as "fine-tuned from openbmb/MiniCPM5-2B" in the model card is the permitted "describing the origin" use.
- **Acceptable use:** the licence has no AUP. The model card's "Limitations and Disclaimer" (not part of the licence) asks that users "employ the model only for lawful, compliant, and ethical purposes, configure their own safeguards, and label AI-generated content where required; deliberate jailbreaking, injection attacks, or inducing harmful output is prohibited". This is advisory card text, but it is cheap to honour.
- **User or revenue caps:** none.
- **Released training data:**
  - UltraData-SFT-Agent-2609: Apache-2.0, not gated. Configs: Code-Agent, Search-Agent, General-Agent, Tool-Use.
  - UltraData-RL-2609: Apache-2.0, not gated. Configs: Math, Knowledge, Long-Context, Code.
  - UltraData-SFT-2605: Apache-2.0, gated "auto".
  - Source: HF dataset API.

**Verdict:** a fine-tune may be published commercially under a new name. Include the Apache-2.0 text, state the modifications, and credit the base in the card. rename_allowed = yes; commercial_allowed = yes.

## 6. Benchmarks

### 6.1 Vendor table [V]

Source: model card evaluation table, https://huggingface.co/openbmb/MiniCPM5-2B. The card says: "Scores marked † come from the official Artificial Analysis release; all others are reproduced internally."

| Area | Benchmark | MiniCPM5-2B | Qwen3.5-2B | LFM2.5-2.6B | Qwen3.5-4B |
|---|---|---|---|---|---|
| Tool use | BFCL v4 | **66.6** | 43.6 | 61.1 | 56.8 |
| Tool use | tau2-Bench Telecom | **97.1** | 69.0† | 90.4 | 92.1† |
| Tool use | tau3-Bench Banking | **20.8†** | 2.1 | 7.2† | 6.8† |
| IF | IFEval | 86.7 | 77.5 | 93.4 | 90.2 |
| IF | IFBench | 66.3 | 46.0 | 59.0 | 59.0 |
| IF | Multi-IF | 71.8 | 57.1 | 76.8 | 73.6 |
| Long ctx | AA-LCR | 59.0† | 28.7† | 5.3† | 61.0† |
| Long ctx | NoLiMa | 68.1 | 17.1 | 0.7 | 43.5 |
| Long ctx | LongBench v2 | 43.7 | 24.9 | 30.3 | 47.3 |
| Long ctx | LongBenchPro | 44.8 | 8.2 | 23.7 | 58.4 |
| Knowledge | MMLU-Pro | 70.8 | 64.3 | 65.2 | 78.0 |
| Knowledge | GPQA-Diamond | 70.2† | 45.6† | 55.8† | 77.1† |
| Knowledge | HLE | 8.9† | 2.6† | 6.2† | 9.9† |
| Math | AIME 2025 / 2026 | 86.5 / 86.5 | 29.6 / 29.0 | 41.9 / 45.2 | 78.8 / 82.7 |
| Code | LiveCodeBench v6 | 69.1 | 20.2 | 42.1 | 56.4 |
| Coding agent | SWE-bench Verified / Pro | 46.4 / 14.4 | 5.0 / 0.8 | 6.0 / 0.6 | 33.6 / 28.2 |
| Coding agent | Terminal-Bench v2.1 | 8.6† | 3.0† | 4.5† | 25.8† |
| Agents | GAIA Text-103 | 88.7 | 47.9 | 49.5 | 78.6 |
| Agents | GDPval-AA v2 | 19.6† | 0.0 | 4.5 | 11.7 |
| Agents | Claw-Gym / WildClaw / QwenClaw | 59.2 / 23.9 / 42.9 | 25.5 / 9.2 / 18.2 | 19.3 / 10.2 / 19.3 | 51.6 / 17.0 / 37.1 |
| | **Average (34 tasks)** | **53.9** | 28.0 | 33.2 | 51.1 |

The comparison set was chosen by the vendor. The hardest long-horizon agent tests (SWE-bench Pro, Terminal-Bench) are where it trails Qwen3.5-4B badly.

### 6.2 Independent [I]

- **SynthDCB** (X-LANCE device-control tool-agent benchmark; ReAct; 20 max turns; mean Pass@1 over 3 attempts; eval_20261115). Sources: https://huggingface.co/openbmb/MiniCPM5-2B/discussions/31 and the leaderboard API https://huggingface.co/api/datasets/X-LANCE/SynthDCB/leaderboard?task_id=Overall.
  - MiniCPM5-2B: **Overall 8.70** (Home 5.36, Car 11.07, Phone 13.50)
  - Qwen3.5-4B 34.67; Qwen3.5-9B 40.85; Qwen3.5-27B 55.26; gemma-4-E4B-it 7.60
  - Qwen3.5-2B 1.64; MiniCPM5-1B 1.64; gemma-4-E2B-it 1.67
  - Takeaway: the best model at 2B scale, but **4x worse than Qwen3.5-4B** on multi-turn stateful tool use. This is the strongest independent caution against the vendor's tau2 and BFCL story.
- **Artificial Analysis.** The site was unreachable here, so these figures come from search snippets of https://artificialanalysis.ai/articles/openbmb-releases-minicpm5-2b and secondary coverage **[U-direct]**.
  - Intelligence Index v4.2 = 15, one point behind Ling 3.0 Tiny (16), and the top open-weights model under 4B.
  - tau3-Banking 21%, joint first with Ling 3.0 Tiny; next best was Granite 4.2 8B at 8%.
  - 19k output tokens per index task, joint lowest in its comparison set.
  - One secondary source gives 13 on index v4.3. The two versions are not directly comparable.
- **Hands-on reviews** (MindStudio, Better Stack, a gitconnected article; seen only via search snippets **[U]**):
  - basic function calling passed consistently, with about 80% consistency on harder repeated tests;
  - "falls well behind Qwen on harder agentic tests".
- **Not found:**
  - **RULER-128K 37.96**: not in the model card, not on the HF `simonjegou/ruler` leaderboard (empty), and no web hit **[U]**.
  - **Toolathlon 4.63**: not on the HF `hkust-nlp/Toolathlon` leaderboard (19 rows, all at 9.7B or above), and no web hit **[U]**.
  - Treat both figures as unverified and drop them from the decision unless their source is produced.
- No BFCL leaderboard or tau2-bench official-site entry was reachable.

## 7. Runtime support

**llama.cpp (mainline)**
- The architecture is `llama`, so no new kernels are needed.
- **Tokenizer:** a dedicated pre-tokenizer `minicpm5` (`LLAMA_VOCAB_PRE_TYPE_MINICPM5`) is in `src/llama-vocab.cpp`, and `convert_hf_to_gguf_update.py` registers `{"name": "minicpm5", ... "repo": ".../openbmb/MiniCPM5-1B"}`. Both verified on master **[M]**.
  - Release notes mirrored on newreleases.io attribute this to **PR #23384 "convert: add MiniCPM5 tokenizer support", release b9354** (https://newreleases.io/project/github/ggml-org/llama.cpp/release/b9354; snippet **[U-direct]**).
  - **Builds older than b9354 will mis-tokenise or refuse these GGUFs. Pin a newer build.**
- **Tool calls:** `common/chat.cpp` detects the template by "Tool usage guidelines:", `<function name="` and `<param name="`, and routes it to `common_chat_params_init_minicpm5` (verified on master **[M]**). Release notes attribute this to **PR #24889 "chat : implement minicpm5 parser", release b9833** (https://newreleases.io/project/github/ggml-org/llama.cpp/release/b9833; snippet **[U-direct]**).
- **Speculative decoding:** `--spec-type draft-dspark` is in `common/speculative.cpp` on master **[M]**. The official draft is `MiniCPM5-2.6B-DSpark.gguf` (BF16, 653 MB), per https://huggingface.co/openbmb/MiniCPM5-2B-DSpark-GGUF.
- **Official GGUF:** F16 5.04 GB, Q8_0 2.68 GB, Q4_K_M 1.56 GB. Community GGUFs cover every K and IQ quant, for example `mradermacher/MiniCPM5-2B-GGUF` and the imatrix set `-i1-GGUF`.

**mistral.rs and candle (pure Rust)** **[U]**
- Both support the Llama architecture, with GQA and rope_theta, from safetensors and GGUF. Neither was tested here.
- Safest path: load `tokenizer.json` with the HF `tokenizers` crate rather than rebuilding the tokenizer from GGUF metadata. That avoids depending on the runtime knowing the `minicpm5` pre-tokenizer regex.
- I found no evidence of a built-in parser for this XML tool format. The app would parse `<function name=...><param ...>` itself. That is simple, and the tags are single special tokens.

**Other runtimes**
- ONNX: no official build. ORT GenAI's Llama builder should handle the architecture **[U]**.
- Officially provided by OpenBMB: LiteRT-LM (CPU and GPU on Android, iOS and desktop), MLX, GPTQ, and vLLM (>= 0.21) / SGLang (>= 0.5.16).
- Community ports: MLC/WebLLM, Core AI, and an AMD XDNA2 NPU build.

## 8. Memory [M for sizes and KV; E for overheads]

**KV cache per token (f16):** 2 (K,V) x 42 layers x 2 KV heads x 128 x 2 bytes = **43,008 B (42 KiB)**.

| Context | KV f16 | KV q8_0 (1.0625 B/elem) | KV q4_0 (0.5625 B/elem) |
|---|---|---|---|
| 8,192 | 352,321,536 B = 336 MiB | 178.5 MiB | 94.5 MiB |
| 32,768 | 1,409,286,144 B = 1,344 MiB (1.31 GiB) | 714 MiB | 378 MiB |
| 131,072 | 5,637,144,576 B = 5,376 MiB (5.25 GiB) | 2,856 MiB (2.79 GiB) | 1,512 MiB |

**Weight files:**

| Quant | Bytes | GiB |
|---|---|---|
| Q4_K_M | 1,561,318,368 | 1.454 |
| Q5_K_M | 1,808,063,872 | 1.684 |
| Q6_K | 2,070,228,352 | 1.928 |
| Q8_0 | 2,679,710,688 | 2.496 |
| F16 | 5,039,006,688 | 4.693 |

Q5_K_M and Q6_K come from `mradermacher/MiniCPM5-2B-GGUF`; the others are official.

**Totals, fully offloaded.** Weights + f16 KV + about 0.3 GiB compute buffer **[E]**. The CUDA or Vulkan driver context, roughly 0.3-0.5 GiB, is not included. The input embedding may stay in system RAM, which saves about 0.15 GiB of VRAM.

| Quant | 8k | 32k | 128k (f16 KV) | 128k (q8_0 KV) |
|---|---|---|---|---|
| Q4_K_M | 2.08 GiB | 3.07 GiB | 7.0 (no) | 4.54 (fits, tight) |
| Q5_K_M | 2.31 | 3.30 | 7.2 (no) | 4.77 (tight) |
| Q6_K | 2.56 | 3.54 | 7.5 (no) | 5.02 (borderline) |
| Q8_0 | 3.12 | 4.11 | 8.0 (no) | 5.59 (no) |
| F16 | 5.32 (borderline/no) | 6.3 (no) | no | no |

**Fit on a 6 GB GPU** (target: 5-5.5 GB in use):
- At **8k and 32k, Q4_K_M through Q8_0 all fit**. Q8_0 at 32k uses about 4.1 GiB plus context.
- 128k fits only with a quantised KV cache, and only at Q4/Q5 weights.
- Recommended default on 6 GB: **Q6_K or Q8_0 with 32k f16 KV**, which leaves headroom.

**8-16 GB RAM laptops** (CPU, iGPU or Apple):
- Q4_K_M at 32k needs about 3.1 GiB of process memory. That is feasible on 8 GB but tight next to the app and OS, and comfortable on 16 GB.
- On 8 GB machines, cap the context at 8-16k.

## 9. Speed

**Measured or reported:**
- AMD XDNA2 NPU (Ryzen AI Max+ 395 and Strix Point), community port: **63.1-63.6 tok/s decode**, 81.5-128.1 tok/s prefill, about 2-4 W, 1.88 GB in Q4NX. Source: discussion #5, https://huggingface.co/openbmb/MiniCPM5-2B/discussions/5 **[I, community]**.
- Apple M5 Pro, MLX 4-bit: 144 tok/s decode (community run cited by https://llmcheck.net/models/minicpm5-2b-on-m5-pro/; snippet **[U]**).
- No published llama.cpp numbers exist for RTX 6 GB cards or x86 CPUs. A review notes that "no ... systematic tokens/sec sweep" exists.

**Estimates [E].** Decode is bandwidth-bound. Bytes read per token are about 1.41 GB at Q4_K_M and about 2.40 GB at Q8_0 (excluding the input embedding), plus 42 KiB x current context for the KV read. Efficiency assumed at 60-75% of peak bandwidth.

| Hardware | Q4_K_M, short context | Q4_K_M, 32k | Prefill |
|---|---|---|---|
| RTX 4050 Laptop 6 GB (192 GB/s) | ~85-100 tok/s | ~45-50 tok/s | ~2-5k tok/s (8k prompt ~2-4 s; 32k prompt ~15-30 s with quadratic attention) |
| RTX 3050 Laptop 6 GB (~168 GB/s) | ~75-85 tok/s | - | - |
| RTX 2060 6 GB (336 GB/s) | ~120-160 tok/s | - | - |
| x86 laptop, DDR5-5600 dual channel | ~30-40 tok/s | - | ~50-150 tok/s, so an 8k prompt takes ~1-2.5 min |
| x86 laptop, DDR4-3200 | ~18-25 tok/s | - | - |
| Apple M1-M4 base (68-120 GB/s) | ~35-65 tok/s | - | ~0.5-1.5k tok/s |

Q8_0 decode on the RTX 4050 Laptop is about 55 tok/s.

Practical effects:
- **On CPU-only laptops, prefill is the bottleneck**, not decode. Tools must keep prompts small (2-4k), or the app needs prompt caching or KV reuse.
- The think-first style means many output tokens before the answer (AA: about 19k per hard task). Interactive latency depends on training a no-think or short-think mode.
- DSpark speculative decoding could raise GPU decode speed. The gain is unmeasured.

## 10. Quality issues seen in the wild [I, community; vendor acknowledged]

- **Over-reliance on tools and poor "when not to call" behaviour.** Discussion #26 (https://huggingface.co/openbmb/MiniCPM5-2B/discussions/26): with a browser MCP attached, the model refused to translate because no "translate tool" existed. It then **fabricated a tool result** to pretend it had called one. Discussion #25: attaching knowledge-base tools made it refuse general-knowledge answers ("no relevant knowledge"), where Qwen3.5-4B fell back to its own knowledge. OpenBMB replied that they are "continuing to improve MiniCPM's post-training data".
- **Repetition loops.** Discussions #9 and #13: endless loops on simple prompts (F16 and Q8_0 in llama.cpp), and in long creative Chinese text. OpenBMB attributes this to llama.cpp's default `min_p=0.05`. They recommend `temperature=1.0, top_p=0.95, min_p=0.0` and, if it persists, `repetition_penalty=1.05`.
- **Poor agent heuristics.** Discussion #27: it scans the filesystem with `find /` where `which` would do.
- **Languages:** tagged `en` and `zh` only. Discussions #8 and #14 ask for other languages.
- **Template bugs:** see section 4 (#30, #32).

## 11. Fine-tuning

**Tooling.** The model is a standard LlamaForCausalLM, and OpenBMB ships cookbooks for TRL+PEFT, LLaMA-Factory, ms-swift and Unsloth (https://github.com/OpenBMB/MiniCPM/tree/main/docs/finetune):
- **Unsloth** recipe pins `unsloth==2026.5.2`. It needs `transformers==4.57.3` if vLLM is in the same environment.
- **TRL** recipe uses `assistant_only_loss=True` with a training-only template containing `{% generation %}` blocks, and warns: "Don't save this template to disk".
- **LLaMA-Factory** needs `template: minicpm5` (PR #10801; install from source until v0.9.6). It warns that `template: empty` or `llama3` "silently produces a token layout the model has never seen".
- **Axolotl** is not documented. It should work through the generic Llama path **[U]**.
- **RL:** TRL GRPO with vLLM (>= 0.21) as the rollout engine should work, since the architecture is plain Llama.

**Checkpoints to start from** (all BF16, all Apache-2.0):
- Base: pre-training only. Its config says 524,288 max positions.
- Midtrain: before SFT.
- SFT: before RL/OPD.
- Final.

Starting from **SFT** keeps the general chat skills while letting our SFT, preference and RL stages own tool behaviour. Starting from **Midtrain** gives the most control, but we would have to rebuild chat skills ourselves.

**Quirks**
1. Use the final repo's template (or our fixed one) everywhere. The Base, Midtrain and SFT repos still ship the old `<tool_sep>` template.
2. Fix the argument typing (#30). Render non-string values as JSON in training data and in the runtime template, and accept string `arguments`.
3. The model is **think-only** for the 2B. Its post-training used "400B tokens of deep-thinking SFT". The 1B, by contrast, had 200B deep plus 200B hybrid and documents Think and No-think modes. The LLaMA-Factory cookbook lists only "MiniCPM5-2B Think mode". So `enable_thinking=false` is not a trained mode for the 2B. We would need to add a no-think or short-think mode in our SFT.
4. Embeddings are untied (separate 267M-parameter `lm_head`). If we add special tokens, train both `embed_tokens` and `lm_head`.
5. The recommended sampling is high-temperature (1.0). For tool calls, evaluate greedy or low temperature against loops.

**Distillation and data**
- The tokenizer is identical to **MiniCPM5-15B-A2.5B** (MoE, Apache-2.0, 2026-11-18) and to **MiniCPM5-1B**. Logit-level on-policy distillation from the 15B teacher needs no vocab mapping. The teacher uses a custom `MiniCPM5MoEForCausalLM` architecture, needed only at training time.
- Apache-2.0 agent and RL data (UltraData-SFT-Agent-2609, about 500K samples; UltraData-RL-2609) can seed our mixture.

**Compute.** Full fine-tuning at 2.5B with bf16 and AdamW needs about 40 GB of model and optimiser state plus activations, so one 80 GB GPU or two 48 GB GPUs. LoRA fits on a 24 GB GPU.

## 12. Strengths
- Clean licence: verbatim Apache-2.0, no AUP, no caps, renaming allowed, commercial use allowed. The released training data is Apache-2.0 too.
- Plain Llama architecture: no new kernels in any runtime, which makes it the lowest-risk pure-Rust option (candle or mistral.rs with the HF `tokenizers` crate).
- Mainline llama.cpp has a dedicated tokenizer pre-type, a dedicated MiniCPM5 tool-call handler and DSpark speculative decoding. Official GGUF, MLX, LiteRT and GPTQ builds exist.
- Small: Q4_K_M is 1.45 GiB. **Even Q8_0 with 32k f16 KV (about 4.1 GiB) fits a 6 GB GPU.** Q4_K_M at 32k runs within a 16 GB laptop's budget.
- Best-in-class at 2B on the vendor's tool, agent and long-context numbers. AA tau3-Banking 21% is the best figure under 4B. Independent SynthDCB also ranks it top at 2B scale, though far below 4B.
- Every training stage checkpoint is public (Base, Midtrain, SFT, final), with open data and documented recipes.
- Shared tokenizer with the 15B MoE (distillation teacher) and the 1B (draft or tiny tier).
- XML tool tags are single special tokens, so calls are cheap and easy to constrain with a grammar.

## 13. Weaknesses
- Full attention costs 42 KiB of KV per token. 128k is not usable on 6 GB at f16, and long prompts are slow to prefill on CPU. There is no hybrid or SSM option for this model.
- The 2B is a think-only model. The verbose reasoning hurts interactive latency, and a no-think mode must be trained.
- Most tool benchmarks are self-reported. The independent SynthDCB score of 8.7 is about 4x below Qwen3.5-4B (34.7). Long-horizon agent results are weak: SWE-bench Pro 14.4 and Terminal-Bench 8.6 (vendor).
- Users report tool over-reliance, refusals when no tool matches, and **fabricated tool results**. These are exactly the behaviours the assistant must avoid, so fine-tuning has to fix them.
- Repetition loops occur under default llama.cpp sampling.
- Template bugs: string-argument crash, Python-repr typed arguments, dropped list content.
- Only English and Chinese are tagged.
- Independent long-context evidence is missing. RULER-128K 37.96 and Toolathlon 4.63 remain unverified.

## 14. Disqualify?

**No.** It meets every hard requirement: a 2026 release, a permissive licence that allows a renamed commercial fine-tune, fit on 6 GB at 8k and 32k with room to spare, and usable CPU decode speed. It is the most portable option across runtimes.

Recommended position:
- **Keep it as the default for CPU and 8-16 GB laptops, and as the low-risk pure-Rust baseline.** Ship Q4_K_M or Q5_K_M on CPU, and Q6_K or Q8_0 on 6 GB GPUs.
- **Do not assume its vendor tool-calling numbers carry over.** Before committing, run a head-to-head on our own tool suite (multi-turn, no-call cases, error recovery) against Qwen3.5-4B. The independent SynthDCB gap is large.
- Budget the fine-tune to cover:
  - a no-think or short-think mode;
  - abstaining from tools and answering directly when no tool fits;
  - never fabricating `<tool_response>`;
  - JSON-typed arguments;
  - loop resistance under greedy decoding.
