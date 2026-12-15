# Deep dive 8: openbmb/MiniCPM5-15B-A2.5B

Role under review: the **optional larger tier** (12 GB GPU, or a 16-32 GB RAM / Apple Silicon machine) and the **teacher model for MiniCPM5-2B**. Fine-tuning would start from `openbmb/MiniCPM5-15B-A2.5B-Base`, or from the `-Midtrain` or `-SFT` checkpoints.

Research date: 2026-12-15. All facts were fetched live today unless marked otherwise. Nothing was downloaded except small text files: the config, chat template, README, licence, tokenizer config and a few llama.cpp and transformers source files, all into the scratchpad.

## Verdict in one paragraph

This is a strong 2026 model for its role, but it cannot be the default. With 15.0B total parameters, the weights alone are about 8.5 GiB at Q4_K_M. So it does **not** fit a 6 GB card fully offloaded at any quantisation that keeps tool calling reliable, and it cannot run on an 8 GB laptop. For the optional tier it fits well: a 12 GB GPU at Q4_K_M with 32k-64k context, or a 16 GB+ unified-memory Mac or 16-32 GB RAM laptop running on the CPU. Because only about 2.5B parameters are active, it decodes at roughly the speed of a 2.5B dense model. It also has the best agentic and tool-use scores in its class among the vendor's comparisons, carries a plain Apache-2.0 licence, and shares its tokenizer exactly with MiniCPM5-2B, which makes it a good teacher for logit-level distillation. Its weak spots are the vendor's own instruction-following and long-context-QA numbers (IFBench 64.3, LongBench v2 51.1). Most of its scores are internal, it thinks by default, which slows the time to first answer, and runtime support is new (llama.cpp b12847+, with nothing in mistral.rs or candle).

**Disqualified as the default 6 GB model: yes. Disqualified for its stated role (larger tier and teacher): no.**

---

## 1. Identity, release date, variants

| Repo | HF `createdAt` | Notes |
|---|---|---|
| `openbmb/MiniCPM5-15B-A2.5B` | 2026-11-18T12:49:58Z | Final release, "post-trained with RL + OPD". lastModified 2026-12-14. 55,167 downloads, 1,368 likes |
| `openbmb/MiniCPM5-15B-A2.5B-Base` | 2026-11-18T12:58:46Z | "BF16 base checkpoint (pre-training only)" |
| `openbmb/MiniCPM5-15B-A2.5B-Midtrain` | 2026-11-18T12:58:30Z | "mid-training checkpoint (before SFT)" |
| `openbmb/MiniCPM5-15B-A2.5B-SFT` | 2026-11-18T12:58:15Z | "SFT-only checkpoint (before RL / OPD)" |
| `openbmb/MiniCPM5-15B-A2.5B-GGUF` | 2026-11-18 | BF16, Q8_0, Q4_K_M only |
| `openbmb/MiniCPM5-15B-A2.5B-MLX` | 2026-11-18 | MLX 4-bit (9.22 GB) |
| `openbmb/MiniCPM5-15B-A2.5B-DSpark` / `-DSpark-GGUF` | 2026-11-23 | Speculative-decoding draft model (0.86 GB GGUF) |
| `openbmb/MiniCPM5-15B-A2.5B-GPTQ` | 2026-11-24 | 4-bit GPTQ (8.60 GB) |
| `openbmb/MiniCPM5-15B-A2.5B-LiteRT` | 2026-11-25 | `.litertlm`: sparse_int4 7.58 GB, sparse_mixed 8.28 GB, sparse_int8 15.08 GB |
| `openbmb/MiniCPM5-15B-A2.5B-Q4_K_M-LCO-GGUF`, `-Q3_gud-LCO-GGUF` | 2026-11-26 | For the **llama.cpp-omni fork** (expert-prefetch "LCO"), 9.19 GB and 6.82 GB, plus a 35 MB expert-prefetch predictor |

Sources: `https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B?expand[]=createdAt...`, `https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B-Base?...`, `https://huggingface.co/api/models?author=openbmb&sort=createdAt&direction=-1`, and the file trees at `https://huggingface.co/api/models/<repo>/tree/main`.

The Base repo's `config.json` and `chat_template.jinja` are **byte-identical** to the instruct repo's. Even `_name_or_path` reads `openbmb/MiniCPM5-15B-A2.5B`. The Base README is the instruct README with only the "you are here" marker moved. **The vendor publishes no base-model benchmark table.** (diff of `/raw/main/config.json`, `/raw/main/chat_template.jinja` and `/raw/main/README.md` across both repos.)

Exact parameter count: safetensors report BF16 15,002,552,320 plus F32 4,320 = **15,002,556,640** (HF API `safetensors.total`). My arithmetic from config.json, given below, reproduces 15.002B total and **2.504B active** per token, counting the LM head but not the input-embedding lookup. Artificial Analysis lists about 2.8B active (search-result summary; the AA site itself is blocked from this container). The difference is consistent with AA also counting the 0.27B input embedding.

## 2. Architecture (from config.json and the transformers modeling code)

`https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B/raw/main/config.json`:

```
architectures: MiniCPM5MoEForCausalLM, model_type: minicpm5_moe
hidden_size 2048, num_hidden_layers 28, num_attention_heads 32, num_key_value_heads 2, head_dim 128
intermediate_size 8192 (layer 0 dense MLP), first_k_dense_replace 1
n_routed_experts 160, num_experts_per_tok 16, n_shared_experts 1, moe_intermediate_size 512
routed_scaling_factor 3.66, use_gated_attention true
vocab_size 130560, tie_word_embeddings false
max_position_embeddings 524288, rope_theta 5,000,000, rope_scaling null
bos 0 (<s>), eos [1 (</s>), 130073 (<|im_end|>)]
```

From the transformers implementation (`https://raw.githubusercontent.com/huggingface/transformers/main/src/transformers/models/minicpm5_moe/modeling_minicpm5_moe.py`):
- **Attention:** full causal attention in all 28 layers. The code comment reads "diff with mixtral: no sliding". GQA is 32Q/2KV with head_dim 128. A Qwen3-Next-style **elementwise sigmoid output gate**: `q_gate_proj` projects to 2x(heads x head_dim), and `attn_output * gate_states.sigmoid()`.
- **There are no SSM, linear-attention or sliding-window layers.** The KV cache grows linearly with context in every layer.
- **Router:** DeepSeek-V3 style. Scores pass through a sigmoid, an `e_score_correction_bias` is added (aux-loss-free load balancing), group-limited top-k selects 16 of 160 experts, weights are normalised, and the result is scaled by 3.66. `_keep_in_fp32_modules_strict = ["e_score_correction_bias", "gate.weight"]`.
- **Experts** are stored as a fused 3-D parameter `gate_up_proj [E, 2*512, 2048]` plus `down_proj`. The shared expert is an ordinary MLP.

Parameter arithmetic (python, from the config):
- Attention per layer: q+gate 2048x8192 + k,v 2x(2048x256) + o 4096x2048 = 26.2M; x28 = 0.734B
- Embedding 0.267B + untied LM head 0.267B
- Dense layer-0 MLP 3x2048x8192 = 0.050B
- Each expert is 3x2048x512 = 3.146M. Routed experts: 27 layers x 160 = **13.59B**. Shared experts plus routers: about 0.094B.
- **Total 15.002B. Non-routed weights 1.413B. Active per token 2.504B.**

Model card: "Context Length: 524,288"; "Gated Attention ... 32 Q heads / 2 KV heads"; "Layers 1-27: MoE ... 16 routed + 1 shared" (`https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B/raw/main/README.md`).

Training (card, "Training Recipe"): pre-training, then mid-training, then post-training. Post-training synthesised "millions of interactive environments", ran RL with JustRL-II, then used "multi-teacher on-policy distillation (MOPD) to consolidate the capabilities of 22 specialized teachers". MOPD takes the full-vocabulary reverse KL between student and teacher as the advantage. The card claims "RL + OPD improves scores by an average of ↑7.85 points over the SFT baseline" on agent benchmarks.

## 3. Context

- **Native context: 524,288 tokens**, with `rope_scaling: null`, `rope_theta 5e6` and tokenizer `model_max_length 524288`. No YaRN extension is needed or documented. vLLM and SGLang default to the full 524,288 (card).
- Long-context quality is mixed (vendor-internal numbers): GraphWalks 128K 92.3, AA-LCR v1.1 76.0, but **LongBench v2 128K only 51.1**. That is below Qwen3.5-9B (56.1) and Gemma-4-12B-it (60.0) in the same table.
- Field report on HF discussion #9 (2026-12-09, a user, not the vendor): at about 122k and 158k tokens of context, the model ended its turn once in 172 tool-use turns right after a one-line preamble such as "Now update the next file:", without emitting the promised call. The `<|im_end|>` probability at that point was about 0.19-0.20. The suggested mitigation is required-tool grammar or end-of-turn suppression (`https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B/discussions/9`).

## 4. Chat template and tool-calling format (template read in full)

Source: `https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B/raw/main/chat_template.jinja`, identical in the Base repo.

- **ChatML framing:** `<s>` (BOS), then `<|im_start|>role\n ... <|im_end|>\n`.
- **Tool definitions** go into the system turn. If the system message contains the placeholder `<tool_def_sep>`, the definitions are spliced in at that point; otherwise they are appended. The verbatim injected text is:
  > `# Tools\n\nYou are provided with function signatures within <tools></tools> XML tags:\n<tools>` … one JSON schema per line … `</tools>\n\nTool usage guidelines:\n- You may call zero or more functions. If no function calls are needed, just answer normally and do not include any <function ... </function>.\n- When calling a function, return an XML object within <function ... </function> using:\n<function name="function-name"><param name="param-name">param-value</param></function>\n- param-value may be multi-line. If it contains <, & or newline characters, wrap it in a CDATA block: <param name="param-name"><![CDATA[...multi-line value...]]></param>`
- **Calls** are XML, not JSON: `<function name="get_weather"><param name="city">Beijing</param></function>`. Non-string argument values are JSON-encoded inside the param. Values containing `<`, `&` or a newline are wrapped in `<![CDATA[...]]>`. If arguments arrive as a JSON string, the template raises "tool_call.arguments must be a dict/mapping".
- **Parallel calls:** several `<function>` elements in one assistant turn, separated by newlines. The card says it "natively supports thinking mode, single-turn parallel multi-tool calling, and long-horizon multi-turn agentic workflows".
- **Tool results:** `role: tool` messages are rendered inside a **user** turn as `<tool_response>\n...\n</tool_response>`, and consecutive tool messages are merged into one user turn. There is no tool-call ID in the prompt, so results are matched by order.
- **"When not to call"** is stated in the template's own guideline: "You may call zero or more functions. If no function calls are needed, just answer normally".
- **Thinking:** on by default. The generation prompt ends with `<|im_start|>assistant\n<think>\n`. With `enable_thinking=false` it emits an empty `<think>\n\n</think>\n\n`. **Historical thinking is NOT stripped.** The card says: "The current chat_template.jinja does not strip historical thinking ... passing back prior thinking ... is strongly recommended". That improves prefix-KV reuse, but in multi-turn agent loops the context grows quickly.
- **Special tokens** (tokenizer_config.json): `<|im_start|>` 130072, `<|im_end|>` 130073, `<think>`/`</think>` ids 8/9 (non-special), legacy `<tool_call>` 2/3, `<|tool_call|>` 130077, `/think` and `/no_think` 130080/130081, 80+ `<unused_token_n>`. `<function` and `<param` are **ordinary text tokens**, so a parser must work on text.
- **Parsers:**
  - llama.cpp master now has a dedicated MiniCPM5 handler, `common/parsers/minicpm5.cpp`. It detects the template, uses a PEG parser with CDATA handling, applies a schema-typed grammar per argument, triggers a lazy grammar on `<function`, and honours `parallel_tool_calls` and `tool_choice=required` (`https://raw.githubusercontent.com/ggml-org/llama.cpp/master/common/parsers/minicpm5.cpp`, `common/chat.cpp` lines 1608-1613).
  - OpenBMB's own llama.cpp guide still points at a fork branch (`tc-mb/llama.cpp`, `xcy/minicpm5-xml-tool-parser`) "for the extended MiniCPM5 XML parser and Codex tool discovery" (`https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/docs/deployment/minicpm5-15b-a2.5b/llama_cpp.md`).
  - vLLM uses `--tool-call-parser minicpm5 --reasoning-parser qwen3`, and SGLang needs PRs #52071 and #52072 (card).
- MiniCPM5-2B uses the **same XML tool format** with small template differences: the 2B template does not JSON-encode non-string arguments and has a different thinking default (diff of `MiniCPM5-2B/raw/main/chat_template.jinja`).

Documented behaviour and anecdotes: the card shows agent-harness use with Claude Code, Codex, DeepSeek Harness and WorkBuddy. In one user's report (GGUF discussion #3), the model in an IDE harness preferred shell commands over built-in file tools until nudged (`https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B-GGUF/discussions/3`).

## 5. Licence

- HF metadata: `license: apache-2.0`. The card says: "This repository and MiniCPM model weights are released under the [Apache-2.0](https://github.com/OpenBMB/MiniCPM/blob/main/LICENSE) License." The Base card and the MiniCPM5-2B card use identical wording.
- **The HF repo has no LICENSE or NOTICE file** (`/raw/main/LICENSE` returns 404 and `/raw/main/NOTICE` returns 404). The licence text is at `https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/LICENSE`: standard Apache 2.0, with the appendix line "Copyright [OpenBMB]". The GitHub repo has no NOTICE file either (404).
- The GitHub README "Model LICENSE" section says: "This repository and MiniCPM models are released under the Apache-2.0 License." **There is no separate "MiniCPM Model License", no registration requirement, and no user or revenue cap**; older MiniCPM generations did have such a model licence.

Verbatim clauses (Apache-2.0, from the GitHub LICENSE):
- **Commercial use and derivatives, §2:** "each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- **Patents, §3:** "...patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer the Work... If You institute patent litigation against any entity ... alleging that the Work ... constitutes direct or contributory patent infringement, then any patent licenses granted to You under this License for that Work shall terminate..."
- **Redistribution and attribution, §4:** "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work... (d) If the Work includes a "NOTICE" text file..." No NOTICE file exists, so (d) does not apply. Also in §4: "You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole, provided Your use ... otherwise complies with the conditions stated in this License."
- **Naming, §6 Trademarks:** "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file." So a new name that does **not** contain "MiniCPM" is the correct approach. Crediting "fine-tuned from openbmb/MiniCPM5-15B-A2.5B" in the model card counts as "describing the origin".
- **Acceptable use:** the licence has none. The README "Limitations and Disclaimer" section, which is not part of the licence text, says: "Users must employ the model only for lawful, compliant, and ethical purposes, configure their own safeguards, and label AI-generated content where required; deliberate jailbreaking, injection attacks, or inducing harmful output is prohibited". Treat this as a vendor request or policy statement rather than a licence term, though following it costs nothing.
- **Training data published with the model:** UltraData-SFT-Agent-2609 (100K-1M rows, apache-2.0, not gated), UltraData-SFT-2605 (apache-2.0, gated "auto") and UltraData-RL-2609 (apache-2.0) (`https://huggingface.co/api/datasets/openbmb/UltraData-SFT-Agent-2609` and related).

**Decision:** a fine-tune **may** be published commercially under a new name. Ship the Apache-2.0 text, state the changes, keep upstream notices, and credit the base in the model card. Rename allowed: yes. Commercial use: yes.

## 6. Benchmarks

### 6a. Vendor table (card SVG, parsed in this pass)

From the card footnote: "Except where marked with *, all scores are internal evaluations (think mode)" and "* = official Artificial Analysis value". Columns: **M5-15B** | Qwen3.5-9B (10B-class dense) | Qwen3.6-35B-A3B | Gemma-4-12B-it | Gemma-4-26B-A4B-it.

| Benchmark | M5-15B | Qwen3.5-9B | Qwen3.6-35B-A3B | Gemma-4-12B | Gemma-4-26B-A4B |
|---|---|---|---|---|---|
| Average (36 benchmarks) | 64.4 | 53.7 | 59.9 | 51.9 | 55.1 |
| **BFCL v4** | 65.1 | 66.1 | 64.4 | 37.4 | 62.8 |
| **AutomationBench v1.0.6** | 26.2 | 4.3 | 8.3 | 8.2 | 13.8 |
| **τ³-Bench Banking** | 27.6 | 7.2 | 8.8 | 7.2 | 12.9 |
| **τ³-Bench Telecom** | 96.9 | 90.4 | 97.4 | 37.3 | 39.5 |
| **τ³-Bench Airline** | 86.0 | 80.5 | 80.5 | 71.0 | 80.0 |
| **τ³-Bench Retail** | 81.6 | 79.6 | 82.2 | 73.7 | 75.4 |
| Claw-Gym | 73.2 | 56.5 | 64.5 | 69.4 | 72.0 |
| QwenClaw | 52.0 | 44.2 | 53.4 | 37.2 | 39.1 |
| AA-Briefcase v1.1 | **14.6*** (AA official) | 0.0* | 10.7* | -- | 0.0* |
| GDPval-AA v2.1 (internal AA-aligned) | 36.7 | 11.3 | 32.6 | 6.3 | 30.4 |
| **IFBench** | 64.3 | 65.3 | 66.7 | 76.7 | 83.7 |
| **Multi-IF** | 80.7 | 78.2 | 79.5 | 83.8 | 83.2 |
| **MultiChallenge** | 53.5 | 56.0 | 56.1 | 61.1 | 58.8 |
| **LongBench v2 128K** | 51.1 | 56.1 | 59.4 | 60.0 | 58.5 |
| **AA-LCR v1.1** | 76.0 (internal) | 70.0* | 71.7* | 63.7* | 65.7* |
| GraphWalks 128K | 92.3 | 93.5 | 96.0 | 67.1 | 68.9 |
| MMLU-Pro | 83.5 | 81.6 | 84.7 | 77.2 | 83.9 |
| GPQA-Diamond | 84.4 | 80.6 | 84.1 | 75.3 | 79.2 |
| AA-HLE-Diamond | **8.0*** (AA official) | 6.2* | 6.9* | 4.8* | 5.2* |
| AIME 2026 | 95.8 | 87.9 | 89.2 | 82.1 | 87.5 |
| HMMT Feb 2026 | 90.0 | 71.6 | 80.9 | 63.8 | 76.0 |
| IMO-ProofBench | 64.1 | 22.7 | 28.0 | 21.3 | 19.5 |
| LiveCodeBench v6 | 82.1 | 65.1 | 73.0 | 72.0 | 76.0 |
| SWE-Bench Verified | 68.4 | 59.8 | 67.8 | 44.2 | 58.4 |
| Terminal-Bench v2.1 | 50.2 | 29.2 | 44.9 | 27.3 | 39.0 |

Source: `https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B/raw/main/README.md`, lines 196-772. I checked the asterisk positions in the raw SVG: the M5 AA-LCR value of 76.0 has **no** asterisk, so it is internal, while AA-HLE-Diamond 8.0 and AA-Briefcase 14.6 **do** carry one, so they are Artificial Analysis values. Benchmark versions per the footnote: τ³ v1.0.1 domain tasks, IFBench 0830 build, think mode.

Other vendor claims (self-reported): AA Intelligence Index **11**, "ranks first among models under 20B". A gold medal at CMO 2026, 123/126, "official gold-medal certification". IMO 2026 **self-evaluation** score of 32, above the 29 gold cut-off.

### 6b. Independent figures
- **Artificial Analysis Intelligence Index: 11** (median for its size class is 11). AA reports **28.2 s time to first answer token** because of thinking, and 10.2 min per Index task. These come from search-result summaries of `https://artificialanalysis.ai/models/minicpm5-15b-a2-5b`. The AA site is blocked from this container, so I could not fetch the page. **Partially verified**: the card independently states AA-Index 11.
- The AA official per-eval values carried in the vendor table are AA-HLE-Diamond 8.0 and AA-Briefcase 14.6.
- **BFCL leaderboard:** I could not verify an independent entry because gorilla.cs.berkeley.edu is blocked here and searches surfaced no number. **Unverified.**
- I found no independent τ²/τ³, IFEval or RULER numbers.

Reading the numbers: the model is clearly strongest on **agentic and tool tasks** (τ³ Banking 27.6 vs ≤12.9 for peers; AutomationBench 26.2 vs ≤14.5) and on math and code. **Instruction-following precision (IFBench 64.3, MultiChallenge 53.5) and long-document QA (LongBench v2 51.1) trail** Gemma-4 and even Qwen3.5-9B. Since we will fine-tune for exact instruction following, our SFT and RL stages need to address this directly. On BFCL v4 it is level with Qwen3.5-9B (65.1 vs 66.1).

## 7. Runtime support

| Runtime | Status | Evidence |
|---|---|---|
| **llama.cpp (upstream)** | Supported from **PR #32644, merged 2026-11-29**. Use **release b12847 or later**; "Prebuilt llama.cpp releases cut before that date, including v1.1.0, do not include this architecture". Today's master has `LLM_ARCH_MINICPM5_MOE` / `"minicpm5_moe"` and a dedicated MiniCPM5 tool-call PEG parser | `https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/docs/deployment/minicpm5-15b-a2.5b/llama_cpp.md`; `src/llama-arch.cpp` line 132; `src/llama-model.cpp` line 306; `common/parsers/minicpm5.cpp` (raw.githubusercontent.com, fetched 2026-12-15). One secondary blog says an *earlier* PR was closed unmerged, which is consistent with a later merge |
| llama.cpp-omni fork (`tc-mb/llama.cpp-omni`) | Needed for the LCO expert-prefetch GGUFs (Q3_gud-LCO, Q4_K_M-LCO) behind the vendor's phone numbers | card |
| Ollama / LM Studio | Vendor cookbooks exist. LM Studio use is reported in GGUF discussion #3 | card table; HF discussion |
| vLLM | ≥ 0.35.0, with `--tool-call-parser minicpm5` | card |
| SGLang | main with PRs #52071 and #52072; "recommended for tool calling" | card |
| Transformers | native `minicpm5_moe` from 5.25.0, no `trust_remote_code` | card; `models/minicpm5_moe/` exists in transformers main |
| MLX (MLX-VLM) | official 4-bit repo | card |
| LiteRT-LM | official `.litertlm` int4/mixed/int8 | card, repo tree |
| **mistral.rs** | **No evidence of support.** Not in the README; the supported-models docs host is blocked; search found nothing | `https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/README.md` |
| **candle** | **Not supported**: no minicpm module in `candle-transformers/src/models/mod.rs` | raw GitHub |
| ONNX | No official export. Only a third-party ONNX of the DSpark draft model exists (`liodon-ai/MiniCPM5-15B-A2.5B-DSpark-ONNX`) | HF search |

For a Rust app, **llama.cpp through FFI bindings is the only practical path.** We would need to pin llama.cpp ≥ b12847, which is newer than any build our bindings may vendor. A pure-Rust runtime would need a new port covering the gated attention, the sigmoid-bias router and the fused experts.

**Official GGUF:** `openbmb/MiniCPM5-15B-A2.5B-GGUF` offers only BF16 (30.03 GB), Q8_0 (15.97 GB) and Q4_K_M (9.116 GB). Community quants fill the gaps:
- bartowski: IQ2_S 5.29 GB to Q8_0. Note that bartowski's Q4_K_M is 9.78 GB.
- mradermacher i1: IQ1_S 3.18 GB, IQ2_XXS 4.06, IQ2_M 5.02, IQ3_XXS 5.87, IQ3_M 6.67, IQ4_XS 8.09, Q4_K_M 9.12, Q5_K_M 10.68, Q6_K 12.34 GB.
- Base-model GGUFs exist: `mradermacher/MiniCPM5-15B-A2.5B-Base-(i1-)GGUF`.

Source: HF tree API for each repo.

## 8. Memory at each quant plus KV cache (arithmetic)

**KV cache per token (f16):** 2 (K,V) x 28 layers x 2 KV heads x 128 dims x 2 bytes = **28,672 B = 28 KiB/token**. There are no SSM or linear layers, so all of it is KV.

| Context | f16 KV | q8_0 KV (x34/64) | q4_0 KV (x18/64) |
|---|---|---|---|
| 8,192 | 0.219 GiB (0.235 GB) | 0.116 GiB | 0.062 GiB |
| 32,768 | 0.875 GiB (0.940 GB) | 0.465 GiB | 0.246 GiB |
| 131,072 | 3.50 GiB (3.76 GB) | 1.86 GiB | 0.98 GiB |
| 524,288 | 14.0 GiB (15.0 GB) | 7.44 GiB | 3.94 GiB |

**Totals.** These are weights plus f16 KV plus an estimated 0.45-0.6 GiB of compute buffers. The 130k vocab makes the logits buffer alone 0.27 GB at a 512-token ubatch. Sizes are in GiB.

| Weights (file) | 8k | 32k | 128k (f16 KV) | 128k (q8_0 KV) |
|---|---|---|---|---|
| IQ2_XXS i1 3.78 | ~4.5 | ~5.2 | ~7.8 | ~6.2 |
| IQ2_M i1 4.68 | ~5.4 | ~6.1 | ~8.7 | ~7.1 |
| IQ3_XXS i1 5.47 | ~6.2 | ~6.8 | ~9.5 | ~7.9 |
| IQ4_XS i1 7.53 | ~8.2 | ~8.9 | ~11.6 | ~10.0 |
| **Q4_K_M official 8.49** (9.116 GB, 4.86 bpw) | **~9.2** | **~9.9** | ~12.6 | ~10.9 |
| Q5_K_M i1 9.95 | ~10.7 | ~11.3 | ~14.0 | ~12.4 |
| Q6_K i1 11.49 | ~12.2 | ~12.9 | ~15.6 | ~13.9 |
| Q8_0 14.87 | ~15.6 | ~16.2 | ~18.9 | ~17.3 |

**Measured cross-check** (third party, GGUF discussion #5, 2026-12-14): the official Q4_K_M on an RTX 5070 12 GB, all 29 layers offloaded, 16,384 ctx, FP16 KV, peaked at a **sampled 9.35 GiB** of VRAM. The arithmetic gives 8.49 + 0.44 + ~0.42 = 9.35 GiB, which matches (`https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B-GGUF/discussions/5`).

**Does it fit a 6 GB card fully offloaded (budget 5-5.5 GiB)?**
- At 8k, only IQ2_XXS fits (~4.5 GiB). IQ2_M at ~5.4 GiB is at the limit.
- At 32k, only IQ2_XXS with q8_0 KV fits (~4.8 GiB).
- These are 2.1-2.4 bpw quants of a fine-grained MoE with 512-wide experts. No quality data exists for them, and they are not acceptable for precise tool calling. **Answer: NO at a usable quant, at both 8k and 32k.**

**6 GB card in hybrid mode** (llama.cpp `--n-cpu-moe` / `-ot exps=CPU`):
- Non-routed weights (1.41B params, about 0.9-1.0 GB at Q4-Q6) plus KV plus compute go on the GPU: about 2.3 GiB at 32k.
- The routed experts (13.59B params, about 8.3 GB at Q4_K_M) stay in system RAM. This needs ≥ 16 GB of system RAM, and it leaves little for the OS and the app on a 16 GB machine.
- Each token reads 16 experts x 27 layers of routed weights, about 0.83 GB from RAM. On dual-channel DDR4/DDR5 (35-60 GB/s effective) that puts an upper bound near 40-70 tok/s. **This is an estimate; I found no measurement.** Expect perhaps 15-30 tok/s.
- This works for owners of a 6 GB card with 32 GB of RAM, but it does not meet the "default fits in 6 GB VRAM" rule.

**Other targets:**
- **8 GB GPU:** IQ3_XXS/IQ3_M at 32k (~6.8-7.6 GiB) fully offloaded, or Q4_K_M in hybrid mode. A user posted the title "Running with 8 GB VRAM at 50+ tokens per second with 100k+ context" (discussion #7), but the post body is hidden, so this is **unverified**.
- **12 GB GPU:** Q4_K_M at 32k (~9.9 GiB) or 64k (~10.7 GiB), or 128k with q8_0 KV (~10.9 GiB, tight). This is the natural home for the larger tier.
- **CPU-only, 16 GB RAM laptop:** Q4_K_M at 32k is ~9.9 GiB resident, leaving ~6 GiB for the OS and app. That is feasible but heavy. IQ4_XS (~8.9 GiB) is more comfortable. **8 GB RAM laptops: no.**
- **Apple Silicon 16 GB:** Metal's default GPU working-set limit is roughly 65-75% of RAM (about 10.5-12 GiB). Q4_K_M at 32k (~9.9 GiB) is borderline; IQ4_XS or the 3-bit quants are safer. 24-32 GB Macs are comfortable. The official MLX 4-bit is 9.22 GB.

## 9. Speed

| Setting | Number | Source / status |
|---|---|---|
| RTX 5070 12 GB, Q4_K_M, full offload, 16k ctx | **189 tok/s** decode (short prompt), **168 tok/s** with a 3,629-token prompt | Third-party measurement, GGUF discussion #5 (custom llama.cpp CUDA build 7258196, FP16 KV, FA off, no speculation) |
| RTX 3060 12 GB, Q4_K_M | ~129 tok/s | Hardware site via search summary (llmrun.dev); **unverified** |
| iPhone 18 Pro Max | 52 tok/s with no memory limits; 30 tok/s at ~3 GB of memory using expert prefetch (LCO fork) | Vendor card |
| Time to first answer token (API, thinking) | 28.2 s | Artificial Analysis via search summary; **not fetched** |
| 6-8 GB GPU (hybrid), CPU-only laptop | **No measurements found** | Estimates below |

Bandwidth-bound estimates (my arithmetic): at Q4_K_M, each token reads about 1.52 GB of active weights.
- DDR4-3200 dual-channel CPU: about 12-20 tok/s.
- DDR5-5600 laptop: about 20-35 tok/s.
- Apple M-base (100-120 GB/s): about 35-50 tok/s.
- Pro/Max chips: proportionally more.

**CPU prefill** is compute-bound at about 5 GFLOP per token, so a 32k-token prompt on a laptop CPU could take minutes. Thinking mode, which is the default, adds hundreds to thousands of tokens before the answer. For interactive in-app use we would default to non-thinking mode or a capped reasoning budget.

DSpark speculative decoding (0.86 GB draft, up to 7 tokens per step) is supported in llama.cpp with `--spec-type draft-dspark`. The vendor notes the "acceptance rate may drop" with quantised weights.

## 10. Fine-tuning

- **Checkpoints:** Base (pre-training only), Midtrain, SFT and final RL+OPD are all public under Apache-2.0. That lets us choose the starting point: Base for a clean SFT, Midtrain to inherit long-context and agent-data adaptation, or SFT/final for a light-touch adapter.
- **Official cookbooks** (`https://github.com/OpenBMB/MiniCPM/tree/main/docs/finetune/minicpm5-15b-a2.5b/`, fetched as raw):
  - **TRL + PEFT:** native with transformers ≥ 5.25. Assistant-only loss needs a special training chat template with `{% generation %}` tags. LoRA r16 at 4k seq on one GPU peaks at about 43 GiB.
  - **Unsloth** 2026.11.6: pins transformers ≤ 5.17, so it needs OpenBMB's "compat_model_code" loaded with `trust_remote_code`. BF16 LoRA uses about 40 GiB; **QLoRA uses about 20 GiB**. Full fine-tuning needs `UNSLOTH_DISABLE_FLOAT32_UPCAST=1` because the upcast "changes router math".
  - **LLaMA-Factory:** built-in `minicpm5` template plus the compat code. LoRA about 42 GiB; ZeRO-3 full SFT about 36 GiB per GPU on 8 GPUs.
  - **ms-swift:** plugin loader with the `minicpm5_2b` template; ZeRO-3 needs leaf modules.
  - **Axolotl:** no documentation found (**unverified**).
- **Quirks:**
  - Under ZeRO-3 you must add `"leaf_module": {"classes": ["MiniCPM5MoESparseMoeBlock"]}`, or training hangs because ranks route to different experts.
  - DDP needs `ddp_find_unused_parameters` because of unused experts.
  - The router weights and `e_score_correction_bias` are kept in fp32 (strict).
  - Routed experts are stored as fused 3-D parameters. The cookbook's LoRA targets (`gate_proj/up_proj/down_proj`) therefore probably adapt only the dense layer-0 MLP, the shared experts and attention, not the 160 routed experts. This is my inference from the transformers code and is **unverified** for the compat code. Expert LoRA may need parameter targeting.
  - Thinking traces must be formatted consistently: an empty `<think>\n\n</think>\n\n` for non-thinking turns.
- **RL:** vLLM ≥ 0.35 and SGLang serve it for rollouts. The vendor used JustRL-II (`openbmb/JustRL-II-base-model` is public). MoE RL carries the usual training-inference routing mismatch risk.
- **Training cost:** about 15B parameters of weights means even LoRA SFT needs a 48-80 GB GPU (or a 24 GB GPU with QLoRA). That is an order of magnitude more than for a 1-3B dense model.

## 11. As a teacher for MiniCPM5-2B

- **Tokenizer identical:** `tokenizer.json` has the same git blob id (`ec0bf9a34dc884738494ed1f74d0c5327b06d690`, 9,894,271 bytes) in both repos. Both have vocab_size 130,560.
- That means full-vocabulary logit distillation (forward or reverse KL, or on-policy distillation like the vendor's MOPD) works with no vocabulary mapping.
- The tool-call XML format is the same; only small template differences exist, listed in §4.
- MiniCPM5-2B is `LlamaForCausalLM`: 42 layers, 16 heads / 2 KV, head_dim 128, 131,072 context (`https://huggingface.co/openbmb/MiniCPM5-2B/raw/main/config.json`).
- Teacher inference is cheap: about 2.5B active parameters per token, so on-policy distillation rollouts with the 15B as teacher cost roughly what a dense 3B model costs to serve.

## 12. Strengths
- A 2026 release (2026-11-18) under plain Apache-2.0 with every stage published (Base, Midtrain, SFT, final). A renamed commercial fine-tune is clearly allowed.
- Top agentic and tool scores among the vendor's MoE comparisons: τ³ Banking 27.6, Airline 86.0, Telecom 96.9; AutomationBench 26.2; BFCL v4 65.1. AA-Briefcase 14.6 is an AA official value.
- Native XML tool calling with parallel calls, CDATA for multi-line arguments, and explicit "zero or more functions" guidance. llama.cpp master has a grammar-constrained parser for it.
- About 2.5B active parameters give fast decode (measured 168-189 tok/s on a 12 GB RTX 5070), and it runs reasonably on CPU or Metal with 16 GB+.
- A small KV cache for a full-attention model: 28 KiB/token, so 32k costs 0.875 GiB and 128k costs 3.5 GiB in f16. Native 512k context.
- Very strong reasoning, maths and code (AIME 2026 95.8, LCB v6 82.1, SWE-bench Verified 68.4, internal). Useful as a teacher.
- Same tokenizer and tool format as MiniCPM5-2B, which makes it an ideal distillation teacher.
- Some agent SFT and RL data is published under Apache-2.0.

## 13. Weaknesses and risks
- **Does not fit the 6 GB default** at any usable quant. Q4_K_M needs about 9.2-9.9 GiB at 8k-32k, it cannot run on 8 GB-RAM laptops, and it is tight on 16 GB Macs.
- Instruction-following precision lags: IFBench 64.3, the lowest of its MoE peers, and MultiChallenge 53.5. Long-document QA lags too (LongBench v2 128K 51.1 < Qwen3.5-9B's 56.1).
- Nearly all scores are vendor-internal in think mode. The only independent figures are AA Index 11 and AA HLE-Diamond / Briefcase. I found no independent BFCL or τ entries.
- Full attention in every layer: there is no SSM or linear attention, so KV and prefill cost grow with context, and CPU prefill of long prompts is slow.
- Thinking is on by default (AA time to first answer token 28.2 s), and the template keeps historical thinking, which bloats multi-turn context.
- One field report of a premature end-of-turn before a tool call at 120k+ context. One anecdote of preferring shell over built-in tools.
- Runtime support is new: llama.cpp ≥ b12847 (merged 2026-11-29). **No mistral.rs, candle or official ONNX support.** The vendor's own llama.cpp tool-calling guide still points at a fork branch.
- Fine-tuning tooling needs compat shims: Unsloth, LLaMA-Factory and ms-swift pin older transformers. MoE training adds ZeRO-3 leaf-module, unused-parameter and router-precision quirks, and needs 20-43 GiB of GPU memory even for (Q)LoRA.
- The HF repo ships no LICENSE file; the licence text lives on GitHub. Minor, but we should ship the Apache text ourselves.

## 14. Recommendation for its role
- **Larger tier (12 GB GPU, or 16-32 GB unified or system RAM):** recommended candidate. Ship our fine-tune as GGUF Q4_K_M (plus IQ4_XS for 16 GB Macs). Default to non-thinking mode or a capped reasoning budget. Use `--min-p 0`, the vendor's advice to avoid repetition loops. Use grammar-constrained tool calls (`tool_choice=required` while an agent step is pending) to guard against the premature end-of-turn. Pin llama.cpp ≥ b12847.
- **Teacher for MiniCPM5-2B:** strongly suitable. Its tokenizer is identical and its tool format is the same, so it supports on-policy logit distillation directly.
- **Default 6 GB tier:** disqualified on memory.

## Sources (all fetched 2026-12-15 unless noted)
- https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B?expand[]=safetensors&expand[]=createdAt&expand[]=cardData
- https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B-Base?expand[]=safetensors&expand[]=createdAt&expand[]=cardData
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B/raw/main/README.md (and /config.json, /chat_template.jinja, /tokenizer_config.json, /generation_config.json, /special_tokens_map.json)
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B-Base/raw/main/README.md (and /config.json, /chat_template.jinja)
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/LICENSE ; https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/README.md
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/docs/deployment/minicpm5-15b-a2.5b/llama_cpp.md
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/docs/finetune/minicpm5-15b-a2.5b/{unsloth,trl,llamafactory,ms_swift}.md
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp ; .../src/llama-model.cpp ; .../common/chat.cpp ; .../common/parsers/minicpm5.cpp ; .../common/parsers/parsers.h
- https://raw.githubusercontent.com/huggingface/transformers/main/src/transformers/models/minicpm5_moe/modeling_minicpm5_moe.py
- https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/README.md ; https://raw.githubusercontent.com/huggingface/candle/main/candle-transformers/src/models/mod.rs
- https://huggingface.co/api/models/{openbmb/MiniCPM5-15B-A2.5B-GGUF, bartowski/MiniCPM5-15B-A2.5B-GGUF, mradermacher/MiniCPM5-15B-A2.5B-i1-GGUF, openbmb/MiniCPM5-15B-A2.5B-LiteRT, ...}/tree/main
- https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B/discussions/{7,8,9} ; https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B-GGUF/discussions/{3,5}
- https://huggingface.co/openbmb/MiniCPM5-2B/raw/main/config.json ; /chat_template.jinja ; HF tree API (tokenizer.json oid)
- https://huggingface.co/api/datasets/openbmb/UltraData-SFT-Agent-2609 (and -SFT-2605, -RL-2609)
- Artificial Analysis (https://artificialanalysis.ai/models/minicpm5-15b-a2-5b): via WebSearch summary only; the host is blocked in this container
- Hosts blocked here (not verified): artificialanalysis.ai, gorilla.cs.berkeley.edu (BFCL), docs.mistralrs.dev; the GitHub REST API is not enabled for llama.cpp in this session
