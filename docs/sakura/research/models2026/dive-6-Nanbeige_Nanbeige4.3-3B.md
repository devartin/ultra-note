# Deep dive 6: Nanbeige/Nanbeige4.3-3B (wildcard: long-horizon tool use and long context)

Researched 2026-12-15. Everything below comes from live primary sources: Hugging Face API, model cards, config, chat template, modelling code, arXiv and HF discussions. Some items could only be seen through web-search snippets because the proxy blocks the host (artificialanalysis.ai, github.com, newreleases.io, and the HF LFS CDN that serves `report.pdf`). Those items are marked **[snippet]**. **[V]** means I checked it myself in a primary source. **[U]** means unverified.

## TL;DR verdict

- **Licence:** Apache-2.0, so commercial use and a renamed fine-tune are both allowed. **[V]** The catch is that the licence appears only in the YAML front matter. No repo in the Nanbeige org ships a LICENSE file (all return 404). Keep a dated snapshot of the metadata, ship the Apache-2.0 text yourselves, and ideally ask the lab to add a LICENSE file.
- **Capability:** the strongest agentic claims of any model at 4B or below, and the top open-weights model under 20B on the Artificial Analysis Intelligence Index (15). **[snippet]** But it is one week old, almost every number is self-reported, and early field reports are mixed: it misses facts that are sitting in tool results at 64K context, it is weak on Windows/PowerShell, it is very verbose, and it is slow.
- **6 GB VRAM fit (Q4_K_M, all layers on GPU):**
  - **8k:** yes, even with fp16 KV (about 4.9 GB).
  - **16k:** yes with q8_0 or q5_1 KV (about 4.5-5.0 GB).
  - **32k:** borderline, and only with the trained q5_1/q5_1 KV (about 5.2-5.6 GB). q4_0 KV is the alternative, but it is not the trained target.
  - **128k:** not on a 6 GB card (about 12 GB even with q5_1 KV).
  - **Why:** it uses full attention in all 22 layers, the layers run twice, and each pass keeps its own KV cache. That makes 44 KV layers, **176 KiB/token at fp16**.
- **CPU-only laptop:** a poor fit. Each token costs about twice the compute and weight traffic of a normal 3B model, so it behaves like a 7-8B dense model. Combined with very long thinking (121k output tokens per AA task **[snippet]**), the "ordinary laptop without a discrete GPU" leg of the target is weak. Reported speeds: 4.8 tok/s CPU-only on a laptop, 3-10 tok/s on a MacBook Air M4.
- **Recommendation:** **not disqualified**, because it meets the 6 GB GPU leg at 8-16k and borderline at 32k. It should **not be the single default**. Treat it as:
  - a wildcard or GPU-only option,
  - a strong comparison baseline,
  - a source of a teacher (Nanbeige4.3-33B, Apache-2.0) and of recipe ideas.
- **Watch the successors:** the lab says 4.3 is "our last model based entirely on full attention" and that Nanbeige4.4/4.5 are "coming soon".

## 1. Identity, release date, variants

| Item | Value | Source |
|---|---|---|
| Repo (post-trained, hybrid think/non-think, tool use) | `Nanbeige/Nanbeige4.3-3B` | [HF API](https://huggingface.co/api/models/Nanbeige/Nanbeige4.3-3B?expand[]=createdAt&expand[]=safetensors) **[V]** |
| createdAt / lastModified | 2026-12-08T01:40:01Z / 2026-12-11T05:36:43Z | same **[V]** |
| Announcement | AA article dated 2026-12-09; AA model page lists 2026-12-10 **[snippet]**; Nanbeige X post | [AA article](https://artificialanalysis.ai/articles/nanbeige4-3-3b-is-the-highest-scoring-open-weights-model-under-20b-total-parameters), [Nanbeige X](https://x.com/nanbeige/status/2130603795818389678) |
| Declared base_model | `Nanbeige/Nanbeige4.2-3B` (the post-trained 4.2) | [README front matter](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/README.md) **[V]** |
| Pretrained (non-instruct) checkpoint | `Nanbeige/Nanbeige4.2-3B-Base`, created 2026-07-21. Same architecture, max_position_embeddings 131072, rope_theta 1e7. Pretrained from scratch on 28T tokens. No 4.3 base exists. | [config](https://huggingface.co/Nanbeige/Nanbeige4.2-3B-Base/raw/main/config.json), [card](https://huggingface.co/Nanbeige/Nanbeige4.2-3B-Base), [arXiv 2607.22083](https://arxiv.org/abs/2607.22083) **[V]** |
| Teacher used for on-policy distillation | `Nanbeige/Nanbeige4.3-33B` (2026-10-24, Apache-2.0 per HF metadata; AA Index 20 **[snippet]**) | [org listing](https://huggingface.co/api/models?author=Nanbeige) **[V]** |
| Official quantised / other formats | `-GGUF` (BF16, Q8_0, Q6_K, Q4_K_M), `-FP8`, `-INT8`, `-INT4`, `-Dflash2` (872M speculative-decoding drafter, SGLang/vLLM) | [GGUF card](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF), [Dflash2](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-Dflash2) **[V]** |
| Languages | en, zh only (no plans stated for others; Vietnamese request open) | front matter **[V]**, [disc #8](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/8) |
| Lineage | 4.2-3B-Base (Jul) → 4.2-3B (Jul) → 4.3-3B (Dec) | org listing **[V]** |

## 2. Parameters and architecture (from config.json and modeling_nanbeige.py)

Sources: the [config.json](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/config.json) and the [modeling code](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/modeling_nanbeige.py). Both **[V]**.

- **Shape:** `NanbeigeForCausalLM`, a Llama-style dense decoder with:
  - 22 physical layers, `num_loops: 2`
  - hidden 3072, FFN 10752 (SiLU-gated)
  - 48 query heads, **8 KV heads (GQA 6:1)**, head_dim 128
  - vocab 166,144, untied embeddings (`tie_word_embeddings: false`)
  - RMSNorm eps 1e-5, no attention bias
  - **full attention in every layer**: no sliding window, no SSM or linear layers
- **Loop mechanics, verified in code:**
  - The whole 22-layer stack runs twice.
  - `NanbeigeLoopAttention` is described as "Parameter-free dispatch with a distinct KV cache index for each loop".
  - `cache_layer_idx = loop_idx * len(self.layers) + layer_idx`, giving **44 KV-cache slots**.
  - The final RMSNorm is applied after *each* loop, because `skip_loop_final_norm: false`. Any Rust port must reproduce this.
  - Both loops use the same position ids and RoPE.
- **Parameter count, recomputed exactly** (matches safetensors `4,169,800,704` **[V]**):
  - per layer: attention 44,040,192 + MLP 99,090,432 + norms 6,144 = 143,136,768
  - 22 layers = **3,149,008,896 non-embedding** (the "3B")
  - embed + lm_head = 2 × 510,394,368 = 1,020,788,736
  - total = **4.17B**
  - Compute per decoded token is roughly 2 × (2 × 3.15B + 0.51B) ≈ **13.6 GFLOP**, about a 6.8B dense model.
- **Why two loops:** the arXiv paper (Nanbeige4.2-3B, [2607.22083](https://arxiv.org/abs/2607.22083)) says a two-pass loop "retains approximately 75% of the token efficiency" with "a significant capacity gain". On KV sharing it says: "Although the sharing configuration reduces the KV-cache by half, its performance gains are consistently lower than those of the full, non-sharing loop configuration. We therefore retain the full loop." **[V]**
- **RoPE:** rope_theta 1.2e8, `rope_scaling: null`. Theta was raised across versions: base 1e7, 4.2 7e7, 4.3 1.2e8.

## 3. Context length

| | Value | Source |
|---|---|---|
| 4.3-3B advertised | **524,288 (512K)**; `max_position_embeddings: 524288` | README, config **[V]** |
| 4.2-3B | 262,144; SFT curriculum 64K → 128K → 256K | [4.2 config](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/raw/main/config.json), arXiv §3.2.1 **[V]** |
| Base (pretrain) | 131,072 | base config **[V]** |
| How 512K was reached | Bigger rope_theta plus post-training. No YaRN or rope_scaling. Not documented for 4.3; the report PDF could not be fetched (CDN blocked). **[U]** | |
| Practical local context | Bounded by KV memory, see §7. 128K needs about 8.9 GB of KV even at q5_1. | computed |

## 4. Chat template and tool-calling format (read from tokenizer_config.json; the GGUF embeds the same template)

Sources: [tokenizer_config.json](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/tokenizer_config.json) and the [GGUF API](https://huggingface.co/api/models/Nanbeige/Nanbeige4.3-3B-GGUF?expand[]=gguf). Both **[V]**.

**Wire format**
- ChatML framing (`<|im_start|>role ... <|im_end|>`).
- Special tokens: `<think>` 166103, `</think>` 166104, `<tool_call>` 166105, `</tool_call>` 166106.

**Tool definitions**
- Passing `tools` injects a system block: `# Tools ... <tools>{json per tool}</tools>`.
- **Default `tool_call_format` is `xml`, Qwen3-Coder style:**
  ```
  <tool_call>
  <function=NAME>
  <parameter=ARG>
  value (may span lines)
  </parameter>
  </function>
  </tool_call>
  ```
- `tool_call_format='json'` gives the Hermes/Qwen style instead: `<tool_call>{"name":..., "arguments":...}</tool_call>`.
- The README says: "We recommend `tool_call_format="xml"` for the best tool-calling performance; `json` is also supported for compatibility." vLLM/SGLang use `--tool-call-parser qwen3_coder --reasoning-parser qwen3`.

**Parallel and multi-step calls**
- The system text says "You may call one or more functions".
- The template renders several `tool_calls` in one assistant turn, one after another. Parallel calls are therefore representable.
- Tool results are rendered as a `user` turn containing `<tool_response>...</tool_response>`. Consecutive tool messages are merged into one turn.
- A namespace tracks `last_query_index` so multi-step tool loops are recognised.

**System prompts and thinking**
- With tools and no system message, a **Chinese default system prompt** is injected. Paraphrased: you are a function-calling expert; make one or more calls; reply in natural language if no function applies; ask the user for missing parameters; summarise when results suffice.
  - This gives explicit "when not to call" and "ask for missing args" guidance. The model was trained with it.
- Without tools and without a system message, the default system prompt is **「你是南北阁，一款由BOSS直聘自主研发并训练的专业大语言模型。」**, which means "You are Nanbeige, a professional LLM developed and trained by BOSS Zhipin". **A renamed product must override this and retrain identity.**
- **Thinking:** the generation prompt always opens `<think>\n`. `enable_thinking=false` injects an empty `<think>\n\n</think>\n\n`.
- `preserve_thinking`:
  - Unless it is explicitly `false`, all past reasoning stays in history. The README recommends `True` for multi-turn tool use, which costs context.
  - The benchmarks were run with `preserve_thinking=true`.
- **Documented behaviour:** the recipe "upsample[s] failure-recovery cases (tool errors and repetition loops) alongside critical structural turns (planning, summarization, and completion)" ([README §2](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/README.md)). The 4.2 SFT used turn-level loss masking so the model learns to recover from mistakes it can see in context (arXiv §3.2.1). **[V]**

**Runtime parser caveat**
- On 4.2 with a llama.cpp fork, about one call in six was dropped at temperature 1.0 because the auto-parser required a literal `<tool_call>\n`, and the model sometimes emits `<tool_call> \n`.
- A two-line fix took the 35-case suite from 83% to 100% parseable calls.
- Measured after the fix on 4.2 Q8_0: 93% correct tool, 92% arguments correct, 6/6 correct abstentions.
- Source: [4.2 disc #17](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/discussions/17). An upstream PR was linked as llama.cpp #26324; I could not see whether it merged **[U]**. A Rust parser should trim whitespace around markers.

## 5. Licence: full analysis

**What exists**
- `license: apache-2.0` in the YAML front matter of 4.3-3B, the GGUF, the 4.2-3B, the 4.2-3B-Base and the 33B repos. **[V]**
- No `LICENSE`, `LICENSE.txt` or `LICENSE.md` in any Nanbeige repo checked: 4.3-3B, 4.3-3B-GGUF, 4.2-3B, 4.2-3B-Base, 4.1-3B, 4.3-33B, 4-3B-Base, Dflash2. All return HTTP 404. **[V]**
- No NOTICE file and no acceptable-use policy. The cards contain no use restrictions, no user or revenue caps, and no naming rules.
- The 4.2/4.1 cards have only a disclaimer: "the model may still generate unexpected or inappropriate outputs ... Please do not propagate such content. We do not assume responsibility for consequences of disseminating inappropriate information." ([4.2 card](https://huggingface.co/Nanbeige/Nanbeige4.2-3B)) **[V]**
- `configuration_nanbeige.py` carries an Apache-2.0 header: "Copyright 2022 EleutherAI and the HuggingFace Inc. team ... Licensed under the Apache License, Version 2.0". **[V]**
- Artificial Analysis also describes it as "Apache 2.0 license, permitting commercial use". **[snippet]**

**Verbatim Apache-2.0 clauses that matter** ([apache.org text](https://www.apache.org/licenses/LICENSE-2.0.txt) **[V]**)
- §2: "each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- §4: "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work ... (d) If the Work includes a "NOTICE" text file ..." (there is no NOTICE file). Also: "You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole".
- §3: a patent licence that terminates if you sue claiming the Work infringes.
- §6: "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work".

**Decision**
- **Commercial use: yes.**
- **Publish a fine-tune under a new name: yes.** Apache-2.0 has no naming requirement, and §6 actually argues *against* putting "Nanbeige" in the name. Crediting "fine-tuned from Nanbeige/Nanbeige4.3-3B" in the model card counts as customary origin description.
- **Obligations:**
  - ship the Apache-2.0 text,
  - state the changes,
  - keep the upstream notices,
  - override the built-in identity prompt.
- **Risk:** the licence grant rests only on repository metadata. Mitigate by archiving a dated copy of the HF metadata and README, and by asking nanbeige@kanzhun.com to add a LICENSE file.

## 6. Benchmarks

### Self-reported by the vendor (4.3-3B card, thinking mode, `preserve_thinking=true`) [V]
Source: [README §3](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/README.md). Comparators are LFM3-1.7B, MiniCPM5-2B, Spark-X2.6-4B, Qwen3.5-9B, Ornith1.5-9B, NeoHorse1-9B and MiniCPM5-15B-A2.5B, all run by the vendor.

| Area | Benchmark | 4.3-3B thinking | 4.3-3B non-thinking | Best other ≤15B |
|---|---|---|---|---|
| Tool use | Toolathlon-verified | **64.80** | n/a | 52.78 (Ornith1.5-9B) |
| Tool use | Claw-Eval | 71.97 | n/a | 60.51 (Spark-X2.6-4B) |
| Tool use | AutomationBench | 57.17 | n/a | 33.67 |
| Tool use | EnterpriseOps-Gym | 43.20 | n/a | 34.36 |
| Tool use | SkillsBench | 50.68 | n/a | 34.27 |
| Tool use | DeepPlanning | 35.80 | n/a | 32.50 |
| Office | WorkspaceBench Lite | 58.17 | 50.41 | 45.98 |
| Office | SpreadsheetBench v2 | 19.70 | 11.84 | 10.59 |
| Office | BankerToolBench | 41.10 | 34.52 | 34.66 |
| Office | OfficeQA-Pro v2 | 25.56 | 6.67 | 3.33 |
| Office | GDPval | 71.37 | 62.35 | 74.50 (MiniCPM5-15B-A2.5B) |
| Office | FinFIRST | 50.79 | 28.89 | 32.55 |
| Coding/terminal | Terminal-Bench 2.1 | 68.57 | n/a | 65.17 |
| Coding/terminal | Terminal-Bench 4.1 | 12.15 | n/a | 1.52 |
| Coding/terminal | SWE-bench Pro | 67.85 | n/a | 54.30 |
| Coding/terminal | DeepSWE | 21.24 | n/a | 0.88 |
| Long context | AA-LCR | **79.12** | n/a | 72.25 |
| Long context | MLCR | 72.68 | n/a | 73.17 (Qwen3.5-9B) |
| Reasoning | GPQA Diamond | 89.40 | n/a | 86.87 |
| Reasoning | AIME 2026 | 95.08 | n/a | 95.20 |
| Reasoning | LiveCodeBench v6 | 80.15 | n/a | 88.55 |
| Average | 40 benchmarks (thinking) | 50.67 | n/a | 39.25 |
| Average | 19 office/research benchmarks | 43.42 | **32.96** | 31.89 (Spark-X2.6-4B, thinking) |

**Coverage gaps**
- No BFCL, tau2-bench, IFEval or IFBench numbers are reported for 4.3.
- For 4.2-3B (arXiv Table 3, vendor): IF-Bench 54.6 (Gemma4-12B 73.5, Qwen3.5-9B 54.1), MCP-Atlas 57.8, AA-LCR 58.7.
- Predecessor Nanbeige4.1-3B: tau2-bench 48.57 ([arXiv 2602.13367](https://arxiv.org/pdf/2602.13367)) **[snippet]**.

### Independent
- **Artificial Analysis Intelligence Index: 15.** This is the highest open-weights model under 20B total parameters; MiniCPM5-15B-A2.5B scores 11 and K2 Horizon 3.7B scores 8.
  - Progress Index 281.
  - AA-Omniscience net −3: accuracy 19%, hallucination rate 27%.
  - **121k output tokens per Index task**, against 84k for MiniCPM5 and 91k for K2 Horizon.
  - AA's own Terminal-Bench 4.1 run gives **9.6%** against the vendor's 12.15. Also HLE-Diamond 11.5%, GDP.pdf 9.2%, FrontierCode-AA 2.0 3.9%.
  - Sources: [AA article](https://artificialanalysis.ai/articles/nanbeige4-3-3b-is-the-highest-scoring-open-weights-model-under-20b-total-parameters), [AA model page](https://artificialanalysis.ai/models/nanbeige4-3-3b), [AA on X](https://x.com/ArtificialAnlys/status/2130592721077465270). All **[snippet]**; the host is blocked so I could not open them.
- The HF "community evaluation results" PR ([disc #2](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/2)) only copies the vendor table. It is **not** independent.
- **Field reports (anecdotal):**
  - 6 GB GPU, Windows, Q4_K_M + q5_1 KV, 32K context, DeepSeek Harness: the model failed a CMake hello-world. It used bash syntax in PowerShell, misdiagnosed its own errors, and ran out of 32K context. The vendor replied it is "not yet optimised for Windows harnesses" ([disc #9](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/9)).
  - At 64K context: it did not see output that was present in tool results and hallucinated ([disc #12](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/12)).
  - A user called it a "record breaking race car" that is impractical; another said it overthinks ([disc #13](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/13)).
  - On 4.2: a report of it "spirals into questionable solutions once it fails something" ([4.2 disc #21](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/discussions/21)).
  - On the positive side: on a 4 GB RTX 3050 it gave 15 of 18 ready-to-use code answers, "the best we've seen on that machine" ([GGUF disc #2](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/discussions/2)).

## 7. Memory: weights + KV at 8k / 32k / 128k

### KV-cache arithmetic [V via config and code; matches an HF measurement]
- Per token per KV layer: K+V = 2 × 8 heads × 128 = 2,048 elements. There are 44 KV layers (22 × 2 loops).
- fp16: 2,048 × 2 B × 44 = **180,224 B = 176 KiB/token**.
- q8_0 (8.5 bit): **93.5 KiB/token**.
- q5_1 (6.0 bit): **66 KiB/token**.
- q4_0 (4.5 bit): **49.5 KiB/token**.
- q8_0 K + q5_1 V (the Q6_K training target): **79.75 KiB/token**.

| KV type | 8k (8,192) | 16k | 32k (32,768) | 128k (131,072) |
|---|---|---|---|---|
| fp16 | 1.375 GiB (1.48 GB) | 2.75 GiB | 5.50 GiB (5.91 GB) | 22.0 GiB (23.6 GB) |
| q8_0 | 0.73 GiB (0.78 GB) | 1.46 GiB | 2.92 GiB (3.14 GB) | 11.7 GiB (12.5 GB) |
| q5_1 | 0.52 GiB (0.55 GB) | 1.03 GiB | 2.06 GiB (2.21 GB) | 8.25 GiB (8.86 GB) |
| q4_0 | 0.39 GiB (0.42 GB) | 0.77 GiB | 1.55 GiB (1.66 GB) | 6.19 GiB (6.64 GB) |

**Cross-checks**
- The HF transformers PR ([disc #11](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/11)) measured BF16 KV VRAM of 1.375 GiB at 8,192, 5.500 GiB at 32,768 and 22.000 GiB at 131,072. That matches exactly.
- A llama.cpp user measured a 2× RTX 4090 Q4_K_M run at 128K peaking at 30.9 GB with "~169 KB/token" ([disc #3](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/3)).

### Weights (official GGUF file sizes) [V]
[GGUF tree API](https://huggingface.co/api/models/Nanbeige/Nanbeige4.3-3B-GGUF/tree/main):

| Format | Size | Method |
|---|---|---|
| Q4_K_M | 2,793,675,360 B = 2.79 GB / 2.60 GiB | QAD-trained for q5_1/q5_1 KV |
| Q6_K | 3.72 GB / 3.47 GiB | QAD + RL-QAT for q8_0/q5_1 KV |
| Q8_0 | 4.43 GB / 4.13 GiB | |
| BF16 | 8.34 GB / 7.77 GiB | |

The card text says Q4_K_M and Q6_K both used "QAD + Online RL-QAT", while its table lists Q4_K_M as "Sensitivity-aware mixed-precision + QAD". The card is inconsistent on this point.

### Totals (weights + KV + about 0.4-0.7 GB compute buffer and CUDA context)
The 166k vocabulary alone makes a 325 MiB fp32 logits buffer at ubatch 512. Weights are counted fully on the GPU, which is an upper bound; llama.cpp usually keeps `token_embd` in system RAM, saving about 0.3-0.4 GB.

| Quant + KV | 8k | 16k | 32k | 128k | Fits 5-5.5 GB budget? |
|---|---|---|---|---|---|
| Q4_K_M + fp16 KV | ~4.6-4.9 GB | ~6.1 GB | ~9.1 GB | ~27 GB | 8k yes |
| Q4_K_M + q8_0 KV | ~4.0 GB | ~4.8 GB | ~6.3 GB | ~16 GB | 8k/16k yes |
| **Q4_K_M + q5_1 KV (trained target)** | ~3.7 GB | **~4.3 GB** | **~5.2-5.6 GB (borderline)** | ~12.3 GB | 8k/16k yes; 32k only on an otherwise idle 6 GB card |
| Q4_K_M + q4_0 KV (untrained target) | ~3.6 GB | ~4.0 GB | ~4.9 GB | ~10 GB | 32k yes, quality risk |
| Q6_K + q8_0/q5_1 KV | ~5.0 GB | ~5.5 GB | ~7.0 GB | ~15 GB | 8k only |
| Q8_0 + q8_0 KV | ~5.6 GB | ~6.4 GB | ~8.0 GB | n/a | no (8 GB tier) |

**Empirical anchors**
- **4 GB RTX 3050:** Q4_K_M with `-ctk q5_1 -ctv q5_1 -ngl 99` fit 16,384 context fully offloaded; 24,576 did not ([GGUF disc #2](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/discussions/2)). That puts weights plus overhead at about 2.6-3.1 GiB on the GPU. On a 6 GB card that leaves about 2.0-2.9 GiB for KV, roughly 32-45k tokens at q5_1. So 32k fits, with little headroom once the desktop compositor takes its share of VRAM on Windows.
- **6 GB GPU:** a user ran Q4_K_M + q5_1 KV at 32K ([disc #9](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/9)). The vendor itself labels Q4_K_M for "8 GB devices or longer context windows" and Q6_K for "8-16 GB devices" ([GGUF card](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF)), so it does not target 6 GB.

**Optional tier**
- 8 GB: Q6_K + q8_0/q5_1 KV at 32k, about 7 GB.
- 12 GB: about 64k.
- 16 GB: 128k with Q4_K_M + q5_1 KV.
- On a 12 GB RTX 3060, 128k ran at Q6_K with q4_0 KV ([GGUF disc #1](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/discussions/1)).
- The vendor admits the problem: "The high KV-cache cost is largely because Nanbeige4.3-3B does not yet use a more efficient attention architecture. It will be our last model based entirely on full attention." ([disc #3](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/3)) **[V]**

**Quirk:** uncalibrated FP8 KV in vLLM "caused early turn-1 repetition loops on the looped architecture" ([harness-hub adapter card](https://huggingface.co/harness-hub/Nanbeige4.3-3B-pi-adapted)). Use the trained q5_1/q8_0 KV targets in llama.cpp, not arbitrary KV quantisation.

## 8. Runtime support

**llama.cpp: supported upstream.**
- The GGUF card says: "Requires **`llama.cpp >= v0.4.0`** (with `nanbeige` architecture support)." **[V]**
- llama.cpp now reports semantic versions, e.g. "0.4.0-dev (build 10819)" in [4.2 disc #35](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/discussions/35).
- A v0.4.0 release summary (about 2026-09-04) lists nanbeige4.2-3B among newly supported models ([newreleases mirror](https://newreleases.io/project/github/ggml-org/llama.cpp/release/v0.4.0) **[snippet]**).
- A user reported that b10199 loaded it after llama.cpp issue #26086 closed ([4.2 disc #23](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/discussions/23)).
- 4.3 runs on the official `ghcr.io/ggml-org/llama.cpp:server-cuda13` image (b12949), including a `draft-dflash2` speculative mode ([GGUF disc #1](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/discussions/1)), and on Vulkan b12816 ([GGUF disc #2](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/discussions/2)).
- Exact PR number that added the architecture: **[U]**; GitHub is blocked.
- Before upstream support, the lab maintained a fork (`Nanbeige/llama.cpp`, branch `nanbeige42`).

**Other runtimes**
- **Ollama / LM Studio:** official tags `nanbeige/Nanbeige4.3-3B:{q4_k_m,q6_k,q8_0,bf16}` (GGUF card). **[V]**
- **vLLM / SGLang:** supported through remote code. The README gives commands. Quant repos initially shipped stale modelling code that crashed vLLM; this was fixed ([disc #4](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/4), [#5](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/5)).
- **HF transformers:** `trust_remote_code` only, not native.
  - Until 2026-12-10 the HF path had a per-loop KV-cache collision and transformers 5.x breakage. Both were fixed by merged PR [disc #11](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/11), which reports a 1.9×-111.6× decode speed-up.
  - A dead RoPE buffer that wasted 5.5 GiB was removed in [disc #7](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/7).
  - The code is still churning.
- **mistral.rs / candle:** no support found in searches **[snippet; absence unproven]**. A port is conceptually simple (Llama-style block run twice, 44 KV slots, norm between loops, ChatML + XML tool parser), but it is custom work.
- **ONNX:** no official export.
  - Community: [`nicolasembleton/Nanbeige4.2-3B-ToolACE-n3000-ONNX`](https://huggingface.co/nicolasembleton/Nanbeige4.2-3B-ToolACE-n3000-ONNX) is **prefill-only** (`use_cache=False`), with the loop unrolled to 44 layer calls.
  - Community: [`litert-community/Nanbeige4.2-3B`](https://huggingface.co/litert-community/Nanbeige4.2-3B) is a LiteRT-LM int4 build with 4,096 KV.
- **MLX:** community 4.3 MLX quantisations exist (e.g. `Abhijit-2k5/Nanbeige4.3-3B-MLX-6bit`). Upstream mlx-lm support was reported as pending a PR for 4.2 **[snippet]**.
- **Official GGUF:** yes, `Nanbeige/Nanbeige4.3-3B-GGUF`, created 2026-12-08, 133k downloads. Many third-party GGUFs exist too: mradermacher i1, bartowski for 4.2, and others.

## 9. Speed (reported, then estimated)

**Why it is slow:** each token reads the layer weights twice plus the head. At Q4_K_M that is about 2 × 2.1 GB + 0.4 GB ≈ **4.6 GB read per token**, plus the whole KV cache: about 1.5 GB at 8k fp16, or 2.2 GB at 32k q5_1. In bandwidth terms that is a 7-8B dense Q4 model. Compute is about 13.6 GFLOP/token.

### Reported measurements
| Hardware | Setup | Decode | Prefill | Source |
|---|---|---|---|---|
| RTX 3050 **4 GB** laptop (Vulkan b12816) | Q4_K_M, KV q5_1, 16K, all layers on GPU | **~23 tok/s**, first words under 8 s | n/a | [GGUF disc #2](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/discussions/2) |
| Same laptop | 40,960 context, auto-split (5 of 45 layers on GPU) | ~4 tok/s | n/a | same |
| Same laptop | CPU only | **4.8 tok/s** | n/a | same |
| **6 GB GPU** (model not stated), Windows | Q4_K_M + q5_1 KV, 32K, agent run | **~11.2 tok/s** average over 12,522 output tokens (18.6 min); one 3,078-token turn took 361 s at about 25K depth | n/a | [disc #9](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/9) |
| RTX 3060 12 GB (CUDA b12949) | Q6_K, KV q4_0, 128K ctx, 3.9K prompt | 38 tok/s; **~80 tok/s with DFlash2 drafter** (25-43% acceptance) | ~1,770 tok/s | [GGUF disc #1](https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/discussions/1) |
| RTX 5060 8 GB (4.2-3B, same architecture) | Q4_K_M, KV q4_0, 64K | 53-63 tok/s early; ~20 tok/s on later, deeper turns | 2,000-2,450 tok/s | [4.2 disc #18](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/discussions/18) |
| 2× RTX 4090 | Q4_K_M @128K | 27.7 tok/s | 1,307 tok/s | [disc #3](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/3) |
| MacBook Air M4 16 GB (4.2) | llama.cpp | **3-10 tok/s** | n/a | [4.2 disc #31](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/discussions/31) |
| RTX 3060 12 GB (4.2) | llama.cpp | 45-55 tok/s | n/a | same |
| Apple M4 Max (4.2, LiteRT-LM int4) | GPU (Metal) / CPU | 39.7 / 12.5 tok/s | 409 / 56 tok/s | [litert card](https://huggingface.co/litert-community/Nanbeige4.2-3B) |
| RX 6600M 8 GB (4.2) | 4K context | Q4_K_M 14.1 tok/s vs Q8_0 24.6 tok/s (anomaly) | n/a | [4.2 disc #35](https://huggingface.co/Nanbeige/Nanbeige4.2-3B/discussions/35) |
| 4 GB GPU, KV spilled to RAM | Unsloth Studio / llama.cpp | 23.8 → 9.6 → 3.5 → 0.98 tok/s as context fills | n/a | [disc #13](https://huggingface.co/Nanbeige/Nanbeige4.3-3B/discussions/13) |

### Estimates for the target hardware (bandwidth-bound, Q4_K_M; read these as ceilings, real speed is lower)
- **RTX 3050/4050 6 GB laptop** (~170-192 GB/s): about 30-40 tok/s ceiling at short context, about 25 tok/s at 32k. Real-world figure: ~20-30 tok/s at 8-16k, falling with depth.
- **RTX 2060 6 GB** (336 GB/s): about 1.7× those figures.
- **CPU laptop:**
  - DDR5 dual-channel (~80 GB/s): ≤17 tok/s ceiling, about 6-10 tok/s real.
  - DDR4 (~50 GB/s): about 4-7 tok/s, consistent with the measured 4.8.
  - Prefill on CPU is about 50-150 tok/s, so an 8k-token prompt takes 1-3 minutes.
- **8-16 GB Apple Silicon** (100-120 GB/s): about 10-20 tok/s on Metal.
- **Effect of verbosity:** at 121k tokens per AA task, thinking mode is impractical on CPU. Non-thinking mode is the only realistic laptop mode; it averaged 32.96 against 43.42 for thinking on the vendor's 19-benchmark office/research set.

## 10. Fine-tuning

- **Base and instruct:** fine-tune from `Nanbeige4.3-3B` (instruct, hybrid thinking). The only pretrained base is `Nanbeige4.2-3B-Base` (128K positions, July 2026). There is no 4.3 base.
- **Tooling evidence (community, last week):**
  - **QLoRA with PEFT on one Kaggle T4 with 6.74 GB VRAM**: r 32 / alpha 64, q/k/v/o/gate/up/down, seq 1,024, 2h40 ([puihl481723 adapter](https://huggingface.co/puihl481723/nanbeige4-3-3b-token-efficient)).
  - **TRL LoRA for an agent harness**: r 32, merged and served with vLLM 0.35 / transformers 5.25.1 ([harness-hub adapter](https://huggingface.co/harness-hub/Nanbeige4.3-3B-pi-adapted)).
  - TRL `SFTTrainer` LoRA on 4.2, with the note "Nanbeige generation on transformers 5.x is broken". The 4.3 repo has since been patched ([ToolACE ONNX card](https://huggingface.co/nicolasembleton/Nanbeige4.2-3B-ToolACE-n3000-ONNX)).
  - QLoRA nf4 on 4.2 notes `use_cache=False` and `transformers>=4.42,<4.47` ([Parable card](https://huggingface.co/AnkitAI/Parable-Nanbeige4.2-3B-Claude-Fable-5)).
  - About 15 fine-tunes and adapters of 4.3 exist within a week (HF `base_model:` filters).
- **Unsloth:** no official Unsloth page for Nanbeige was found. The README only mentions Unsloth for running GGUF; one user reference to "Nanbeige-specific Unsloth kernels" is **[U]**.
- **Axolotl:** no evidence.
- **RL rollouts:** vLLM/SGLang support exists. An official DFlash2 drafter (SGLang/vLLM) can speed rollouts.
- **Quirks:**
  1. Custom remote code that changes often; pin a revision.
  2. Each training token costs about 2× the activation memory and FLOPs of a 3B model (44 layer passes).
  3. **The official GGUF's quality depends on QAD/RL-QAT under q5_1 KV. A fine-tune quantised with plain `llama-quantize` loses that benefit unless you rebuild a QAD/QAT step.** This is the biggest hidden cost.
  4. Identity is baked into the default system prompt (Nanbeige / BOSS Zhipin) and must be retrained for a renamed model.
  5. Keep the XML tool format and the `<think>` framing.
  6. Do not use FP8 KV during RL rollouts; it caused repetition loops.
  7. The Apache-2.0 33B sibling (Nanbeige4.3-33B) can serve as an on-policy distillation teacher, the same recipe the lab used.

## 11. Strengths
- The strongest published multi-step agent and tool-use profile at ≤4B. The recipe targets error recovery (upsampled tool-error and repetition-loop recovery, turn-level loss masking).
- **AA Intelligence Index 15**, the top open-weights model under 20B. It is also better calibrated than many models on AA-Omniscience (hallucination rate 27%). **[snippet]**
- Native tool template: XML or JSON, multi-call, `<tool_response>` turns, default system prompt that covers abstaining and asking for missing parameters. vLLM and SGLang parsers exist; it is a Qwen3-Coder-compatible format.
- Hybrid thinking. The non-thinking mode is still competitive (32.96 vs ≤4B thinking baselines at ≤31.89 on the vendor's 19-benchmark set).
- An official QAD/QAT-trained Q4_K_M at 2.79 GB that is designed for quantised KV. Upstream llama.cpp support, Ollama and LM Studio.
- Apache-2.0 with no AUP, no caps and no naming clause. An Apache-2.0 33B teacher and an official speculative drafter are available.
- Very strong maths and STEM for its size (GPQA-D 89.4, AIME 2026 95.1, vendor-reported). Field reports also rate its code highly.

## 12. Weaknesses / risks
- **The KV cache is huge for its size: 176 KiB/token at fp16** (44 full-attention KV layers). 32k is borderline on 6 GB, 128k is impossible locally on 6-8 GB, and the advertised 512K is irrelevant on consumer hardware.
- **About 2× compute and weight traffic per token.** It runs like a 7-8B model, so it is slow on CPU and integrated GPUs (4.8 tok/s CPU; 3-10 tok/s MacBook Air M4) and slows sharply as context fills.
- **Extremely verbose thinking:** 121k output tokens per AA task. Thinking mode is costly for latency.
- **One week old; vendor numbers not replicated.** AA's own Terminal-Bench 4.1 run is lower (9.6 vs 12.15). Comparators are niche 2026 models run by the vendor. There are no BFCL, tau2 or IFBench numbers for 4.3. The 4.2 IF-Bench score (54.6) is mediocre.
- **Field reports of long-context attention failures:** it ignored content present in tool results at 64K under Q4_K_M + q5_1 KV. Weak Windows/PowerShell knowledge, and it spirals after failures.
- **Immature software stack:** the HF modelling code needed fixes this week (KV collision across loops, transformers 5.x breakage, a wasted 5.5 GiB RoPE buffer). llama.cpp tool-call parsing was fragile on 4.2. There is no mistral.rs, candle or official ONNX path.
- **Licence only in metadata** (no LICENSE file). Identity prompt to override. English and Chinese only.
- **Short shelf life:** the vendor says 4.4/4.5 (efficient attention) are "coming soon". This is a planning risk and also a possible upgrade path.

## 13. Disqualify?
**No, but conditional.**
- **What it meets:** the hard 6 GB VRAM rule, with weights and KV fully offloaded at 8k (any KV type) and 16k (q8_0/q5_1 KV). 32k is reachable only with the trained q5_1/q5_1 KV on an otherwise idle 6 GB card. The licence permits a commercial, renamed fine-tune.
- **What it fails:** the CPU and integrated-GPU laptop leg is weak.
- **Recommendation:** do not make it the single default for both hardware legs.
  - Use it as a GPU-only or optional-tier candidate, and as a strong benchmark and recipe reference.
  - If chosen, run it in non-thinking mode by default.
  - Budget a QAD/QAT step after fine-tuning.
  - Write a whitespace-tolerant XML tool parser.
  - Re-evaluate when Nanbeige4.4/4.5 (efficient attention) ship.
