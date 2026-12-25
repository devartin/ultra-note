# Fact-check of the 8 finalists (2026 small base models)

Checked 2026-12-15 by a skeptical second pass over dive-1 to dive-8. I tried to refute each claim against primary sources. The sources were Hugging Face API JSON, `config.json`, LICENSE files, model cards, llama.cpp master source, and the original licence texts.

Target restated: **the default must fit 6 GB VRAM** (weights plus KV for at least 8k, ideally 32k, inside about 5-5.5 GB), **or run on a CPU/iGPU laptop with 8-16 GB RAM**. The optional tier is 8-12+ GB.

**Status key**
- **confirmed**: I read it in a primary source myself.
- **corrected**: true in substance, but a detail in a dive is wrong or mislabelled.
- **refuted**: the source says otherwise.
- **unverifiable**: I could not reach a primary source from this container.

**Benchmark provenance tags**
- **[vendor]**: the model's own lab, reporting its own model.
- **[competitor]**: another lab's card, which compares itself against this model. This is third-party, but **not neutral**.
- **[independent]**: a party with no model in the comparison.

**Blocked hosts.** These were unreachable here: ai.google.dev (proxy 403 and ENOTFOUND), opensource.googleblog.com (ENOTFOUND), and openmdw.ai (403). I did not use the GitHub web UI or REST API, only raw.githubusercontent.com. artificialanalysis.ai was used only through search snippets.

**Method notes.** No weights were downloaded. All size figures come from the HF tree API (`/api/models/<id>/tree/main`). Small JSON, text and source files fetched during this check are in `<session scratch folder, not kept>/fc/`; that is scratch only.

---

## 0. Summary table

| # | Repo (finalist) | Released (2026?) | Licence: commercial / rename | Params (HF safetensors.total) | Context (config / card) | llama.cpp master | Default 6 GB / laptop fit |
|---|---|---|---|---|---|---|---|
| 1 | `Qwen/Qwen3.5-4B` (base: `Qwen/Qwen3.5-4B-Base`) | yes: created 2026-02-27, announced 2026-03-02 | Apache-2.0 verbatim: yes / yes | 4,659,865,088 | 262,144 / "262,144 natively and extensible up to 1,010,000" | `qwen35` | **yes** (Q4_K_M, 32k: about 4.2-4.4 GB) |
| 2 | `google/gemma-4-E4B-it` (base: `google/gemma-4-E4B`) | yes: created 2026-03-02, launched 2026-04-02 | Apache-2.0 per card; **licence page unverifiable here**: yes / yes | 7,996,156,490 (card: "4.5B effective") | 131,072 / 128K | `gemma4` | **yes, if the PLE table stays in host RAM** (llama.cpp does this) |
| 3 | `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16` (no Bolt base; parent `google/gemma-4-E4B-it`) | yes: created 2026-10-05, card GA 10/23/2026 | OpenMDW-1.1 plus Apache-2.0 (Gemma): yes / yes | 7,996,156,490 | **65,536** / 64K | `gemma4` | **yes, if the PLE table stays in host RAM**; NVIDIA's own Q4_K_M GGUF is 6.18 GB on disk |
| 4 | `openbmb/MiniCPM5-2B` (base: `openbmb/MiniCPM5-2B-Base`) | yes: created 2026-09-06, released 2026-09-07 | Apache-2.0: yes / yes | 2,516,756,480 | 131,072 / 131,072 | `llama` arch plus `minicpm5` pre-tokenizer | **yes** (Q4_K_M 32k: about 3.3 GB) |
| 5 | `LiquidAI/LFM3-1.7B` (base: `LiquidAI/LFM3-1.7B-Base`) | yes: created 2026-10-23, public 2026-10-27 | LFM Open License v1.0: **only under $10M annual revenue** / yes | 1,728,801,536 | 262,144 / 256K | `lfm3` | **yes**, easily (Q4_K_M 32k: under 2 GB) |
| 6 | `Nanbeige/Nanbeige4.3-3B` (base: `Nanbeige/Nanbeige4.2-3B-Base`) | yes: created 2026-12-08 | Apache-2.0 (**metadata only, no LICENSE file**): yes / yes | 4,169,800,704 | 524,288 / 512K | `nanbeige` (looped) | **8k yes; 16k only with q8_0 KV; 32k no** (f16/q8) |
| 7 | `Qwen/Qwen3.5-9B` (base: `Qwen/Qwen3.5-9B-Base`) | yes: created 2026-02-27, announced 2026-03-02 | Apache-2.0 verbatim: yes / yes | 9,653,104,368 | 262,144 / same as 4B | `qwen35` | **no** (measured 5.7 GiB peak at 8k for Q4_K_M) |
| 8 | `openbmb/MiniCPM5-15B-A2.5B` (base: `...-A2.5B-Base`) | yes: created 2026-11-18, **announced 2026-12-03** | Apache-2.0: yes / yes | 15,002,556,640 | 524,288 / 524,288 | `minicpm5_moe` | **no** (Q4_K_M file is 9.12 GB) |

**Bottom line.** The dives hold up on dates, licences, architecture, context and llama.cpp support. The corrections are about **who ran the benchmarks**, two **"not found" claims that are wrong** (the sources do exist), one **missed AA attribution** (Qwen3.5-4B τ²-Telecom 92.1), the **MiniCPM5-15B public date**, and several **Nanbeige numbers that are implausible**.

---

## 1. Qwen/Qwen3.5-4B (default-tier primary)

**Sources:**
- https://huggingface.co/api/models/Qwen/Qwen3.5-4B
- https://huggingface.co/api/models/Qwen/Qwen3.5-4B-Base
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/config.json
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/README.md
- https://www.apache.org/licenses/LICENSE-2.0.txt

| Claim (dive-1) | Status | Evidence |
|---|---|---|
| 2026 model: createdAt 2026-02-27T14:45:03Z; Base 2026-02-27T13:20:09Z; announced 2026-03-02 | confirmed | HF API. Announcement: https://www.marktechpost.com/2026/03/02/alibaba-just-released-qwen-3-5-small-models-a-family-of-0-8b-to-9b-parameters-built-for-on-device-applications/ and https://gigazine.net/gsc_news/en/20260303-qwen-3-5-small |
| Licence Apache-2.0, commercial use and renaming allowed | confirmed | The LICENSE files in the instruct and Base repos are the Apache-2.0 text. After whitespace normalisation they differ from apache.org only in the appendix line "Copyright 2026 Alibaba Cloud". cardData `license: apache-2.0`; not gated. See §9 for the verbatim clauses. |
| 4.66B params; hybrid 24 Gated DeltaNet + 8 full-attention layers; 16 Q / 4 KV heads, head_dim 256; vocab 248,320 | confirmed | safetensors.total 4,659,865,088. config: 32 layers, `full_attention_interval` 4, `partial_rotary_factor` 0.25, mrope sections [11,11,10], rope theta 1e7, 1 MTP layer, hidden 2560, FFN 9216, tied embeddings. Linear-attention heads are 16 K / 32 V at dim 128. |
| KV 32 KiB/token plus a fixed state of about 50 MiB | confirmed | 8 layers × 4 KV heads × 256 × 2 (K,V) × 2 B = 32,768 B/token. Recurrent state: 24 × 32 × 128 × 128 × 4 B = 48 MiB, plus a small conv state. |
| Context 262,144 native, up to 1,010,000 with YaRN | confirmed | Card: "Context Length: 262,144 natively and extensible up to 1,010,000 tokens." config `max_position_embeddings` 262,144. **Caveat the dive under-weights:** the Qwen3.5 card says "we advise maintaining a context length of at least 128K tokens to preserve thinking capabilities". On 6 GB, 128k needs q8_0 KV and is borderline. |
| Benchmarks [vendor]: BFCL-V4 50.3, TAU2 79.9, IFBench 59.2, IFEval 89.8, MMLU-Pro 79.1, GPQA-D 76.2 | confirmed | Qwen card table (4B column). TAU2 is reported with airline fixes taken from the "Claude Opus 4.5 system card". |
| NVIDIA table numbers: Tau2 75.06, BFCL-v3 70.95, IFBench 58.91, RULER-64K 95.15 | **corrected (label)** | The numbers match the Bolt card. dive-1 calls them "independent". They are **[competitor]**: NVIDIA's table promotes its own Bolt. |
| "τ²-Telecom 92.1 could not be verified" (dive-1 §5e) | **refuted** | It appears in the MiniCPM5-2B model card's Qwen3.5-4B column as 92.1 with a dagger. The card's footnote reads: "Scores marked † come from the official Artificial Analysis release; all others are reproduced internally." It is AA-sourced, relayed by a competitor card. https://huggingface.co/openbmb/MiniCPM5-2B/raw/main/README.md |
| Harness spread for this model | new finding | IFBench is 59.2 (Qwen), 58.91 (NVIDIA) and **38.16 (LFM3 card)**. BFCL V4 is 50.3 (Qwen), 56.8 (MiniCPM5-2B card) and 55.12 (LFM3 card). Do not mix tables. |
| GGUF: no official Qwen GGUF; ggml-org Q4_K_M 3.03 GB; unsloth Q4_K_M 2.74 GB, IQ4_XS 2.48 GB, Q6_K 3.53 GB | confirmed | `Qwen/Qwen3.5-4B-GGUF` returns 401, so it does not exist. The HF tree API gives ggml-org Q4_K_M 3,032,091,584 B and Q8_0 4,482,403,264 B (plus MTP GGUFs), and unsloth Q4_K_M 2,740,937,888, Q5_K_M 3,143,656,608, Q6_K 3,525,956,768 and IQ4_XS 2,477,053,088. |
| llama.cpp support | confirmed (arch); PR and build numbers unverifiable | `src/llama-arch.cpp` has `{ LLM_ARCH_QWEN35, "qwen35" }` (line 45). `src/models/qwen35.cpp` exists, and `src/llama-vocab.cpp` has the QWEN35 pre-tokenizer. https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp |
| 6 GB fit: 32k is about 4.1-4.4 GiB | confirmed (my arithmetic) | 2.74 GB of weights + 1.07 GB KV at 32k + 0.05 GB state + about 0.3-0.5 GB compute buffers ≈ 4.2-4.4 GB. Add the vision projector only if it is loaded. |

## 2. google/gemma-4-E4B-it

**Sources:**
- https://huggingface.co/api/models/google/gemma-4-E4B-it
- https://huggingface.co/api/models/google/gemma-4-E4B
- https://huggingface.co/google/gemma-4-E4B-it/raw/main/config.json
- https://huggingface.co/google/gemma-4-E4B-it/raw/main/README.md

| Claim (dive-2) | Status | Evidence |
|---|---|---|
| 2026: createdAt 2026-03-02T19:57:40Z (Base 19:57:53Z); public launch 2026-04-02 | confirmed | HF API. The repo was created a month before launch. Press for the 2026-04-02 launch: https://9to5google.com/2026/04/02/google-gemma-4/ , https://infoq.com/news/2026/04/google-gemm4 , https://thenextweb.com/news/google-gemma-4-open-models-apache-2-launch |
| Licence Apache-2.0, no Google-specific terms | **confirmed via card plus secondary sources; licence page unverifiable** | The card YAML has `license: apache-2.0` and `license_link: https://ai.google.dev/gemma/docs/gemma_4_license`, and the card header says "License: Apache 2.0". **There is no LICENSE file in the repo.** The tree is .gitattributes, README.md, chat_template.jinja, config.json, generation_config.json, model.safetensors, processor_config.json, tokenizer.json and tokenizer_config.json. ai.google.dev is blocked here. eweek ( https://www.eweek.com/news/google-gemma-4-apache-2-open-models/ ) and Google's OSS-blog headline "Gemma 4: Expanding the Gemmaverse with Apache 2.0" (search snippet) both say Apache 2.0, OSI-approved. **Action:** read the licence page from a machine that can reach ai.google.dev, and archive it. |
| 7.996B total, "4.5B effective"; PLE table 2.82B | confirmed | safetensors.total 7,996,156,490. Card: "4.5B effective (8B with embeddings)". PLE: 262,144 vocab × 42 layers × 256 = 2,818,572,288 params. |
| Architecture: 42 layers (7 global, 35 sliding, window 512), 8 Q / 2 KV, head_dim 256 (global 512), 18 KV-shared layers | confirmed | config: global layers at 5, 11, …, 41; `num_kv_shared_layers` 18; softcap 30; tied embeddings; vocab 262,144. |
| KV is about 16 KiB/token global plus a small fixed SWA cost | confirmed | 4 non-shared global layers × 2 × 512 × 2 × 2 B = 16,384 B/token. SWA is about 40 KiB per cell for the 20 non-shared sliding layers, over a 512-token window plus the ubatch, so about 20-40 MiB. |
| PLE can stay in host RAM in llama.cpp | confirmed | `llama-arch.cpp`: `{LLM_TENSOR_PER_LAYER_TOKEN_EMBD, {LLM_TENSOR_LAYER_INPUT, GGML_OP_GET_ROWS}}`. It is an input-layer tensor, the same placement as `token_embd`. |
| Context 128K | confirmed | Card: "The small models feature a 128K context window". config `max_position_embeddings` 131,072. |
| Benchmarks [vendor]: MMLU Pro 69.4, GPQA-D 58.6, LiveCodeBench v6 52.0, AIME 2026 42.5, Tau2 (average of 3) 42.2, MRCR v2 8-needle 128k 25.4 | confirmed | Gemma card table, E4B column. |
| Third-party numbers: NVIDIA Tau2 38.50, BFCL-v3 66.39, IFBench 42.84; LFM3 card BFCL V4 48.25, IFBench 44.56; MiniCPM5-2B card NoLiMa 2.3, τ²-Telecom 20.8 (AA) | confirmed, **[competitor]** | All of these are competitor cards. The SynthDCB leaderboard (HF dataset API, flagged unverified) gives gemma-4-E4B-it 7.604. |
| GGUF sizes: QAT Q4_0 5.15 GB; ggml-org Q4_0 4.59 GB; Q8_0 8.03 GB | confirmed | Tree API: `google/gemma-4-E4B-it-qat-q4_0-gguf` 5,154,941,280 B; `ggml-org/gemma-4-E4B-it-GGUF` Q4_0 4,590,807,392 B and Q8_0 8,031,237,344 B. |
| llama.cpp support including tool-call parsing | confirmed (arch, chat); open issue numbers unverifiable | `gemma4` (line 67), `src/models/gemma4.cpp`, the GEMMA4 pre-tokenizer, and a specialised `peg-gemma4` template in `common/chat.cpp`. I did not open the issue numbers (#32561, #32935 and others). |
| 6 GB fit: about 3.9 GiB at 8k, 4.2 GiB at 32k | plausible [E]; measured "on a twin model", not checked by me | The GPU share is the file size minus the PLE bytes. The PLE quant type is unknown, so the PLE is about 1.6-3.0 GB. This is consistent with the dive. **The host needs an extra 1.6-3 GB of RAM for the PLE.** |

## 3. nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16

**Sources:**
- https://huggingface.co/api/models/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16/raw/main/README.md
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16/raw/main/config.json
- https://raw.githubusercontent.com/OpenMDW/OpenMDW/main/1.1/LICENSE.OpenMDW-1.1

| Claim (dive-3) | Status | Evidence |
|---|---|---|
| 2026: GA 10/23/2026 | confirmed (2026); exact date per card only | createdAt 2026-10-05. The card says "Hugging Face 10/23/2026" and "GA (10/23/2026)". The public repo shows **a single (squashed) commit dated 2026-12-04**, so its history cannot confirm 10/23. |
| No Bolt base; `base_model` is `google/gemma-4-E4B-it` | confirmed | cardData `base_model`. Bolt is a post-trained Gemma 4 E4B-it. |
| Licence: OpenMDW-1.1 plus Apache-2.0 for the Gemma part; commercial use OK; renaming OK | confirmed | Card: "**Governing Terms:** Use of this model is governed by the OpenMDW License Agreement, version 1.1. This model has been post-trained on the Google Gemma 4 model, and use of the Google Gemma 4 model is governed by Apache License, Version 2.0". Card: "This model is ready for commercial or non‑commercial use." The OpenMDW-1.1 text is read in full and quoted in §9. **Obligations:** ship the OpenMDW text and the notices of origin, **and** comply with Apache §4 for the Gemma part. |
| Params and architecture identical to Gemma E4B | confirmed | safetensors.total 7,996,156,490. The config is identical to Gemma E4B **except** `max_position_embeddings` 65,536. |
| Context 64K (lowered from Gemma's 128K) | confirmed | Card: "Input: up to 64K tokens; output: up to 64K tokens". config 65,536. |
| NVIDIA 21-row table: Bolt beats Gemma on agentic and instruction-following rows (Tau2 55.10 vs 38.50, IFBench 63.79 vs 42.84, IHEval 84.79 vs 67.04, When2Call MT 63.36 vs 62.90, BFCL-v3 68.51 vs 66.39) but trails Qwen3.5-4B on Tau2 (75.06), BFCL-v3 (70.95), RULER-64K (95.15) and LongBench v2 (59.93) | confirmed, **[vendor] for Bolt, [competitor] for the others** | Card table. My recomputed 21-row means match dive-3 exactly. BF16: 63.85 / 58.10 / 57.75 / 44.77 (Bolt / Gemma / Qwen3.5-4B / Nemotron-3-Nano-4B). Q4_K_M: 63.58 / 57.79 / 57.94 / 42.35. Mean absolute Q4 delta: 2.08 / 2.22 / 3.65 / 4.61. Footnote: "Evaluations are conducted in reasoning mode except for RoleBench, EQ-Bench v3, and RULER." |
| GGUF: the "4GB" repo | **corrected (naming)** | `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB` has a Q4_K_M of **6,180,446,624 B**. "4GB" refers to a memory target, not the file. It is about 1 GB larger than Google's QAT Q4_0 (5.15 GB). |
| 6 GB fit: 3.5-4.6 GB at 8-32k with the PLE on the host | plausible [E], unverified | Same mechanism as Gemma (§2). It depends on the PLE tensor type inside NVIDIA's GGUF, which I did not read. Runtimes that put the whole file on the GPU will not fit. |
| llama.cpp | confirmed | Same `gemma4` arch and parser as §2. |

## 4. openbmb/MiniCPM5-2B

**Sources:**
- https://huggingface.co/api/models/openbmb/MiniCPM5-2B
- https://huggingface.co/openbmb/MiniCPM5-2B/raw/main/README.md
- https://huggingface.co/openbmb/MiniCPM5-2B/raw/main/config.json
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/LICENSE
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/README.md

| Claim (dive-4) | Status | Evidence |
|---|---|---|
| 2026: createdAt 2026-09-06; Base 2026-08-27; released 2026-09-07 | confirmed | HF API. GitHub README line 46: "[2026.09.07] **MiniCPM5-2B** is released". |
| Apache-2.0 | confirmed | cardData `apache-2.0`. Card: "This repository and MiniCPM model weights are released under the Apache-2.0 License." It links GitHub `OpenBMB/MiniCPM/blob/main/LICENSE`, which is the verbatim Apache-2.0 text with "Copyright [OpenBMB]". There is no LICENSE file in the HF repo, so vendor the GitHub one. |
| 2.52B params; dense Llama-style, 42 layers, hidden 2048, FFN 6144, 16 Q / 2 KV, head_dim 128; vocab 130,560 | confirmed | safetensors.total 2,516,756,480, and the card says "Number of Parameters: 2,516,756,480". My per-tensor arithmetic matches exactly: 47,190,016 per layer × 42 + 2 × 267,386,880 embeddings (untied). config: theta 5e6, eos [1, 130073]. |
| KV 42 KiB/token | confirmed | 42 × 2 × 128 × 2 × 2 B = 43,008 B/token. |
| Context 131,072 | confirmed | Card: "Context Length: 131,072"; config max_pos 131,072. |
| Benchmarks [vendor]: BFCL v4 66.6, τ²-Telecom 97.1, IFBench 66.3, IFEval 86.7, Multi-IF 71.8; Average 53.9 (vs Qwen3.5-4B 51.1) | confirmed | Card table. Values marked † come from AA; "all others are reproduced internally". |
| "RULER-128K 37.96 and Toolathlon 4.63 not found / unverified" (dive-4 §5 and line 344) | **refuted** | Both have sources. **RULER 128K 37.96** is in the LFM3-1.7B card's MiniCPM5-2B column [competitor], https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/README.md . **Toolathlon-verified 4.63** is in the Nanbeige4.3-3B card's MiniCPM5-2B column [competitor], https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/README.md . Both are competitor-run. |
| Other third-party numbers | confirmed | LFM3 card: BFCL V4 62.65, IFBench 62.08, τ³ average 69.44, AA-Omniscience non-hallucination 84.44. SynthDCB 8.698 (HF dataset API, unverified flag). The AA Intelligence Index figure is snippet-only and **unverifiable**. |
| GGUF: official Q4_K_M 1.45 GiB | confirmed | `openbmb/MiniCPM5-2B-GGUF` Q4_K_M 1,561,318,368 B; Q8_0 2,679,710,688 B. |
| llama.cpp | confirmed | It loads as arch `llama` with the `minicpm5` pre-tokenizer (`llama-vocab.cpp`). `common/chat.cpp` has a MiniCPM5 XML tool-call format (`<function name="..."><param name="...">`). |
| 6 GB fit, including Q8_0 at 32k (about 4.1 GiB) | confirmed [E] | Q8_0 2.68 GB + KV 1.41 GB at 32k + compute ≈ 4.3-4.5 GB. 128k at f16 (5.6 GB of KV) does not fit, which matches the dive. |

## 5. LiquidAI/LFM3-1.7B

**Sources:**
- https://huggingface.co/api/models/LiquidAI/LFM3-1.7B
- https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE
- https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/README.md
- https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/config.json

| Claim (dive-5) | Status | Evidence |
|---|---|---|
| 2026: public 2026-10-27; createdAt 2026-10-23 (private) | confirmed | HF API createdAt 2026-10-23. The first content commit is "LFM3-1.7B" at 2026-10-27T05:58Z. Base created 2026-10-26. Press: https://www.marktechpost.com/2026/10/27/liquid-ai-lfm3-open-weight-2b-multimodal-models/ |
| Licence: LFM Open License v1.0; commercial use only under $10M revenue; renaming allowed; Base has the same licence | confirmed | I read the full text. The instruct and Base LICENSE files are byte-identical (md5 843b655a…). Verbatim clauses are in §9. **Nuance:** "Threshold" is defined as "$10,000,000 **or more**", but §5(a) says "**not exceeding** the Threshold". A company with exactly $10.0M revenue is therefore ambiguous. "Legal Entity" includes affiliates (control or 50% ownership), so group revenue counts. §11 terminates the licence automatically, with deletion. **For an app sold commercially by a company that may grow, treat this as conditional.** |
| 1.73B params; 24 layers (13 conv, 6 full attention, 5 sliding, window 256); 16 Q / 4 KV heads, head_dim 128 | confirmed | safetensors.total 1,728,801,536. config: hidden 2048, FFN 7680, vocab 128,000, tied, `conv_L_cache` 7, max_pos 262,144. |
| KV 12 KiB/token | confirmed | 6 × 4 × 128 × 2 × 2 B = 12,288 B/token, plus a tiny SWA and conv state. |
| Context 256K | confirmed | Card: "256K-token context window"; config 262,144. |
| Benchmarks [vendor]: BFCL V4 71.39, IFBench 73.03, IFEval 96.66, τ³ average 68.01, RULER 128K 65.56, AA-LCR 52.83, GPQA-D 63.37; Average 49.37 vs Qwen3.5-9B 47.24 | confirmed | Card table. Footnote: "All models were served with vLLM in BF16 at their full context length". The competitor columns in that table read low compared with their own cards (Qwen3.5-4B IFBench 38.16 vs Qwen's 59.2). **Treat LFM3's lead as harness-dependent.** |
| "Toolathlon 1.85 could not be verified / not found" (dive-5 lines 16, 203) | **refuted** | It is in the Nanbeige4.3-3B card table, LFM3-1.7B column: Toolathlon-verified **1.85** [competitor]. dive-5 is right that it is absent from Liquid's own card and report. |
| GGUF: QAD-Q4_0 1.05 GB; Q4_K_M 1.10 GB | confirmed | `LiquidAI/LFM3-1.7B-GGUF`: QAD-Q4_0 1,049,615,680; Q4_K_M 1,099,627,808; Q5_K_M 1,258,663,200; Q6_K 1,427,638,304; Q8_0 1,846,238,496 B. |
| llama.cpp "supported since b11960 (v0.8.0)" | confirmed (arch on master); **build and version number unverifiable** | `{ LLM_ARCH_LFM3, "lfm3" }` (line 146), `src/models/lfm3.cpp`. `common/chat.cpp` detects the LFM3 template, with deferred tools via `additional_tools`. |
| 6 GB and 8 GB-laptop fit | confirmed [E] | Q4_K_M 1.10 GB + 0.40 GB KV at 32k ≈ 1.8 GB with buffers. |

## 6. Nanbeige/Nanbeige4.3-3B

**Sources:**
- https://huggingface.co/api/models/Nanbeige/Nanbeige4.3-3B
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/README.md
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B/raw/main/config.json
- https://huggingface.co/api/models/Nanbeige/Nanbeige4.3-3B/tree/main

| Claim (dive-6) | Status | Evidence |
|---|---|---|
| 2026: createdAt 2026-12-08T01:40:01Z | confirmed | HF API. `base_model` is `Nanbeige/Nanbeige4.2-3B`; Base `Nanbeige4.2-3B-Base` was created 2026-07-21. AA covered it on 2026-12-09 (search snippet). **Six days old: very little community validation yet.** |
| Licence Apache-2.0 | confirmed, **metadata only** | README YAML `license: apache-2.0`. **There is no LICENSE file in the repo** (the tree lists figures, README, config, modelling code, report.pdf and tokenizer files). AA's snippet says "Apache 2.0". **Action:** archive the card, and ask the lab to add a LICENSE file before redistributing. |
| 4.17B params; looped transformer, 22 layers × 2 loops; 48 Q / 8 KV heads, head_dim 128 | confirmed | safetensors.total 4,169,800,704. My arithmetic matches exactly: 143,136,768 per layer × 22 + 2 × 510,394,368 + norm. config: `num_loops` 2, hidden 3072, FFN 10752, vocab 166,144, theta 1.2e8, untied, `skip_loop_final_norm` false. |
| KV 176 KiB/token (44 KV slots) | confirmed | 44 × 8 × 128 × 2 × 2 B = 180,224 B/token. This is the largest per-token KV of any default candidate. |
| Context 512K | confirmed | Card: "up to **524,288 tokens (512K)**"; config 524,288. |
| Benchmarks [vendor]: Toolathlon-verified 64.80, Claw-Eval 71.97, AutomationBench 57.17, GPQA-D 89.40, AIME 2026 95.08, AA-LCR 79.12 | confirmed as published | **These are extraordinary vendor-only claims for a 3-4B model.** The same card claims **SWE-bench Pro 67.85** and **Terminal-Bench 2.1 68.57**. Treat them as implausible until reproduced. The card's comparison columns (LFM3 1.85, MiniCPM5-2B 4.63, Qwen3.5-9B 26.85, MiniCPM5-15B 25.22 on Toolathlon) are [competitor]. Per a search snippet, OrcaRouter notes there is no blog or tech report beyond the card. |
| AA Intelligence Index 15, "highest open-weights under 20B" [independent] | **unverifiable** (snippet only) | AA article https://artificialanalysis.ai/articles/nanbeige4-3-3b-is-the-highest-scoring-open-weights-model-under-20b-total-parameters (site blocked; seen only through search). AA reports 121k output tokens per task, a heavy thinking cost on a laptop. **Do not compare AA index values across index versions:** Ling-3.0-tiny's card cites 25 on "v4.1.1". |
| Error-recovery training | confirmed | README: "upsample failure-recovery cases (tool errors and repetition loops)". |
| GGUF Q4_K_M 2.79 GB | confirmed | `Nanbeige/Nanbeige4.3-3B-GGUF` Q4_K_M 2,793,675,360; Q6_K 3,722,832,480; Q8_0 4,434,786,912 B. |
| llama.cpp support | confirmed (arch); PR #26324 merge status unverifiable | `{ LLM_ARCH_NANBEIGE, "nanbeige" }` (line 182). `src/models/nanbeige.cpp` reads `LLM_KV_NUM_LOOPS` / `n_loops` and handles `skip_loop_final_norm`. |
| 6 GB: 8-16k yes, 32k borderline, not the single default | confirmed [E] | Q4_K_M 2.79 GB. f16 KV: 8k ≈ 4.6 GB in total (fits); 16k ≈ 6.0 GB (no). q8_0 KV: 16k ≈ 4.7 GB (fits); 32k ≈ 6.2 GB (no). Only q4_0 or q5_1 KV reaches 32k, with a quality risk. The dive's verdict stands. |

## 7. Qwen/Qwen3.5-9B (optional tier and teacher)

**Sources:**
- https://huggingface.co/api/models/Qwen/Qwen3.5-9B
- https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/config.json
- https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/LICENSE
- https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/README.md
- https://huggingface.co/turintech/Qwen3.5-9B-Artemis-GGUF/raw/main/RESULTS.md

| Claim (dive-7) | Status | Evidence |
|---|---|---|
| 2026: createdAt 2026-02-27T12:58:26Z; Base 2026-02-26 | confirmed | HF API. Announced 2026-03-02, the same release as the 4B. |
| Apache-2.0 | confirmed | Same verbatim Apache text as the 4B, in the instruct and Base repos. |
| 9.65B params; same hybrid layout as the 4B (32 layers, 24 GDN + 8 full attention, 4 KV heads × 256) | confirmed | safetensors.total 9,653,104,368. config: hidden 4096, FFN 12288, **untied** embeddings. KV is 32,768 B/token, the same as the 4B. |
| Context 262,144 native, up to 1,010,000 | confirmed | Card, line 64. |
| Benchmarks [vendor]: BFCL-V4 66.1, TAU2 79.1, IFBench 64.5, IFEval 91.5, AA-LCR 63.0, GPQA-D 81.7 | confirmed | Qwen card. **Note:** the 9B's TAU2 (79.1) is not higher than the 4B's (79.9). |
| Third-party numbers | confirmed | SynthDCB 40.846 (top of the leaderboard; the 4B scores 34.674). LFM3 card [competitor]: BFCL V4 62.83, IFBench 48.84, RULER 128K 87.11. Nanbeige card [competitor]: Toolathlon 26.85. |
| Does not fit 6 GB at 8k | confirmed (measured by a third party) | turintech RESULTS.md: RTX 5090, llama.cpp b11617, 8k, f16 KV, `-np 1`, no projector. Peak GPU memory: Unsloth Q4_K_M 5.7 GiB, IQ4_XS 5.3 GiB, UD-Q4_K_XL 6.1 GiB, Q5_K_S 6.2 GiB, Q8_0 8.8 GiB; bartowski Q4_K_M 6.0 GiB. **7.0 GiB with the projector.** CPU-only Q4_K_M peak RSS 8.21 GiB. All of these are over the 5-5.5 GB budget. |
| GGUF | confirmed | `unsloth/Qwen3.5-9B-GGUF` Q4_K_M 5,680,522,464; IQ4_XS 5,168,653,536; Q5_K_M 6,577,841,376; Q6_K 7,458,301,152; Q8_0 9,527,502,048 B. |
| llama.cpp | confirmed | `qwen35`, as for the 4B. |

## 8. openbmb/MiniCPM5-15B-A2.5B (optional tier and teacher)

**Sources:**
- https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B/raw/main/README.md
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B/raw/main/config.json
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/README.md

| Claim (dive-8) | Status | Evidence |
|---|---|---|
| 2026: createdAt 2026-11-18 | **corrected (public date)** | createdAt 2026-11-18T12:49:58Z (weights uploaded 2026-11-20). **The public announcement is 2026-12-03**: GitHub README line 45 reads "[2026.12.03] **MiniCPM5-15B-A2.5B** is released". Still 2026, and still under two weeks old. |
| Apache-2.0 | confirmed | Same card sentence and GitHub LICENSE as MiniCPM5-2B. |
| 15.0B total / 2.5B active; 28 layers; 160 routed + 1 shared experts, 16 active | confirmed | safetensors.total 15,002,556,640 (Base 15,002,552,320). Card: "15B in total and 2.5B activated" and "**16 routed + 1 shared**". config: 32 Q / 2 KV heads, head_dim 128, `moe_intermediate_size` 512, `first_k_dense_replace` 1, `routed_scaling_factor` 3.66, `use_gated_attention`. |
| KV 28 KiB/token | confirmed | 28 × 2 × 128 × 2 × 2 B = 28,672 B/token. |
| Context 524,288 | confirmed | Card: "Context Length: 524,288". |
| Benchmarks [vendor]: BFCL v4 65.1, AutomationBench 26.2, τ³ Banking 27.6; Average 64.4 vs Qwen3.5-9B 59.9 | confirmed | Card table (Qwen3.5-9B column: BFCL v4 66.1, AutomationBench 4.3, τ³ Banking 7.2). |
| AA Intelligence Index 11 | **unverifiable** (snippet only) | AA blocked. |
| Does not fit 6 GB; Q4_K_M weights about 8.5 GiB | confirmed | `openbmb/MiniCPM5-15B-A2.5B-GGUF` Q4_K_M 9,115,883,936 B (8.49 GiB); Q8_0 15,971,711,008 B. On a 16 GB-RAM CPU laptop it is about 10 GB resident at 32k, which is feasible but heavy. |
| llama.cpp | confirmed | `{ LLM_ARCH_MINICPM5_MOE, "minicpm5_moe" }` (line 132), `src/models/minicpm5-moe.cpp`, and the MINICPM5 pre-tokenizer. |

---

## 9. Licence clauses (verbatim)

**Apache-2.0** applies to Qwen3.5-4B/9B (LICENSE in the repo), MiniCPM5-2B/15B (GitHub LICENSE), Gemma 4 (per card), Nanbeige4.3 (metadata only) and the Gemma portion of Bolt. Source: https://www.apache.org/licenses/LICENSE-2.0.txt
- §2: "Subject to the terms and conditions of this License, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- §4: "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain ... all copyright, patent, trademark, and attribution notices from the Source form of the Work ..."
- §6: "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."
- **Verdict:** commercial use is yes. Renaming a fine-tune is yes; the name just must not use the licensor's marks as our product name. Obligations: ship the licence, mark the modified files, keep the notices.

**LFM Open License v1.0** applies to LFM3-1.7B and its Base. Source: https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE
- Definition: "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."
- Definition: "\"Commercial Use\" shall mean any use of the Work for direct or indirect commercial advantage or monetary compensation."
- §2: "Subject to the terms and conditions of this License, including the Commercial Use limitation set forth in Section 5, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- §5: "(a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold. (b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement. (c) The Threshold shall not apply to a Qualified Non-Profit Organization's use of the Work or a Derivative Work for Non-Commercial or Research Purposes."
- §7: "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except for the reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."
- §11: "This License will terminate automatically and immediately if You fail to comply with any of its terms and conditions. Upon termination, You must cease all use of the Work and any Derivative Works and delete all copies in Your possession."
- **Verdict:** commercial use is **conditional** (below $10M group revenue). Renaming is yes. A fine-tuned derivative inherits the cap, and every downstream redistributor is bound by it too.

**OpenMDW-1.1** applies to Bolt. Source: https://raw.githubusercontent.com/OpenMDW/OpenMDW/main/1.1/LICENSE.OpenMDW-1.1
- Grant: "Subject to your compliance with this agreement, permission is hereby granted, free of charge, to deal in the Model Materials without restriction, including under all copyright, patent, database, and trade secret rights included or embodied therein."
- Attribution: "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution."
- Patent retaliation: "If you file, maintain, or voluntarily participate in a lawsuit against any person or entity asserting that the Model Materials directly or indirectly infringe any patent or copyright, then all rights and grants made to you hereunder are terminated ..."
- Outputs: "This agreement does not impose any restrictions or obligations with respect to any use, modification, or sharing of any outputs generated by using the Model Materials."
- Rights clearance: "YOU ARE SOLELY RESPONSIBLE FOR (1) CLEARING RIGHTS OF OTHER PERSONS THAT MAY APPLY TO THE MODEL MATERIALS OR ANY USE THEREOF ..."
- **Verdict:** commercial use is yes and renaming is yes, plus Apache-2.0 duties for the Gemma part. The rights-clearance clause puts third-party risk on us.

---

## 10. Cross-cutting corrections

1. **"Independent" is over-used.** Most third-party numbers in the dives come from **competitor model cards**:
   - NVIDIA (Bolt)
   - Liquid (LFM3)
   - Nanbeige
   - OpenBMB (MiniCPM5)

   Each promotes its own model and runs the rivals on its own harness. Only these are independent here:
   - Artificial Analysis (snippet-only here)
   - SynthDCB (an HF community leaderboard, flagged unverified)
   - turintech's memory measurements
2. **Harness spread is large:**
   - Qwen3.5-4B IFBench: 59.2, 58.91 and 38.16.
   - BFCL V4 for the same model ranges from 50.3 to 56.8.
   - Gemma E4B NoLiMa is 2.3 in the MiniCPM5-2B card, which suggests a broken run rather than a real capability.

   Rank models only within one table, and preferably on our own harness.
3. **Two "not found" claims are wrong:**
   - MiniCPM5-2B RULER-128K 37.96 is in the LFM3 card (dive-4).
   - MiniCPM5-2B Toolathlon 4.63 and LFM3 Toolathlon 1.85 are in the Nanbeige4.3 card (dive-4, dive-5).
4. **dive-1 missed an AA attribution.** Qwen3.5-4B τ²-Telecom 92.1 is in the MiniCPM5-2B card, marked † (official Artificial Analysis).
5. **Release-date semantics.** HF `createdAt` is when the repo was created, often privately, weeks before launch: Gemma by 31 days, MiniCPM5-15B by 15 days, LFM3 by 4 days. Every finalist is still a 2026 model.
6. **Licence files.** Gemma 4, Nanbeige4.3 and MiniCPM5 have **no LICENSE file in the HF repo**. Their licence comes from card metadata or an external link. Vendor a copy of the licence text with any redistributed derivative.
7. **Bolt's "4GB" GGUF is 6.18 GB on disk.** VRAM fit relies on llama.cpp keeping the PLE table in host RAM, which I confirmed from `llama-arch.cpp`.

## 11. Fit against the user's target (6 GB VRAM or 8-16 GB laptop)

All figures are my arithmetic [E]. Budget: 5-5.5 GB. Q4_K_M, f16 KV unless noted, plus about 0.3-0.5 GB of compute buffers.

| Model | Weights on GPU | KV at 8k / 32k | Total at 32k | 6 GB default? | 8 GB-RAM CPU laptop? |
|---|---|---|---|---|---|
| LFM3-1.7B | 1.10 GB | 0.10 / 0.40 GB | about 1.8 GB | yes | yes |
| MiniCPM5-2B | 1.56 GB | 0.35 / 1.41 GB | about 3.3 GB | yes (even Q8_0) | yes |
| Qwen3.5-4B | 2.74 GB (unsloth) | 0.27 / 1.07 GB (+0.05 GB state) | about 4.2-4.4 GB | yes | yes (tight at 32k with the OS) |
| Gemma 4 E4B / Bolt | about 1.6-3.0 GB on GPU (PLE on host) | 0.13 / 0.54 GB (+SWA about 0.03 GB) | about 3.5-4.2 GB | yes, with llama.cpp-style PLE offload | tight (5-6 GB file) |
| Nanbeige4.3-3B | 2.79 GB | 1.48 / 5.91 GB | 32k no; 8k about 4.6 GB | 8k yes; 16k with q8_0 KV | 8k yes |
| Qwen3.5-9B | 5.68 GB | measured 5.7 GiB in total at 8k | — | **no** | 16 GB only (8.2 GiB RSS measured) |
| MiniCPM5-15B-A2.5B | 9.12 GB | 0.23 / 0.94 GB | about 10 GB | **no** | 16 GB only, heavy |

## 12. Missed models (independent quick sweep)

**Method.** I pulled the HF API top-1000 text-generation lists by downloads, likes and trending score, then ran per-author queries over about 50 organisations. I filtered to 2026, 0.6-17B params and non-derivative models, and cross-checked against the exclusion tables in selection.md and the sweep files. The sweeps were thorough, and I found **no clearly superior model that was overlooked**. These deserve a second look:

1. **`inclusionAI/Ling-3.0-tiny`** (createdAt 2026-08-10; MIT licence; 7.89B total / 1.3B active MoE; 3:1 KDA + MLA hybrid; llama.cpp arch `bailingmoe3` with KDA keys on master)
   - The card says "Ling-3.0-tiny achieves a score of **25** on the Artificial Analysis Intelligence Index v4.1.1 and **16** on the Artificial Analysis Agentic Index", and gives "approximately 8.34 GiB peak memory usage at an 8K context length" (FP8).
   - Its benchmark table is an image. A third-party listing gives BFCL-v4 62.72 and IFBench 63.61 (unverified): https://www.gradually.ai/en/ai-models/ling-3-0-tiny/
   - The selection kept it as a reserve only because its benchmarks were unverifiable. The Q4_K_M GGUF is about 4.8 GB and the KV is tiny, so it is a real **default-tier contender on a 16 GB laptop and a borderline one on 6 GB VRAM**.
   - Thinking is on by default.
   - Source: https://huggingface.co/inclusionAI/Ling-3.0-tiny/raw/main/README.md
2. **`ibm-granite/granite-4.2-3b`** (2026-08-07, Apache-2.0, 3.65B, IFBench 74.33 per the selection notes)
   - Already a reserve. IBM's licence and provenance are the cleanest of any candidate.
   - Siblings: granite-4.1-3b/8b, and granite-switch-4.1 (llama.cpp `graniteswitch`).
3. **`JetBrains/Mellum2-12B-A2.5B-Instruct` / `Mellum2.1-12B-A2.5B`** (Apache-2.0, 12B MoE with 2.5B active, llama.cpp arch `mellum`)
   - The sweep dismissed it as code-only.
   - The tech report shows BFCL v4 of about 44-46 after RL, which is well below MiniCPM5-15B (65.1) and Qwen3.5-9B (66.1). It is not a better optional tier; the exclusion holds.
   - Sources: https://arxiv.org/abs/2605.31268 and https://www.marktechpost.com/2026/06/02/jetbrains-releases-mellum2-a-12b-moe-model-for-fast-specialized-tasks-in-multi-model-ai-pipelines/
4. **`Zyphra/ZAYA1-8B`** (2026-05-04, Apache-2.0, 8.84B MoE with about 760M active, llama.cpp `zaya1`)
   - It is excluded for weak tool use (BFCL-v4 39.22, IFBench 52.56 per sweep-ondevice). The exclusion holds.
5. **RWKV7-G1n series** (Apache-2.0; 1.5B, 2.9B and 7.2B; recurrent; llama.cpp `rwkv7`)
   - Constant memory per token makes it attractive for long context on 6 GB.
   - It was not evaluated on tool use in any table seen; useful only as a long-context fallback.
6. **`IFM/K2-Horizon-3.7B` and `XHToken/Spark-X2.6-4B`** (Apache-2.0)
   - These appear as comparators: AA index 8 for K2-Horizon, and Toolathlon 30.60 for Spark in the Nanbeige card.
   - Both were excluded, on KV size and on lack of verification respectively. Nothing found here overturns that.

No small 2026 general LLM from Mistral, Microsoft Phi, Meta or HuggingFaceTB surfaced. Microsoft's Aion-1.0-Instruct-2.3B (MIT, 2026-11-18) was already judged too weak. NVIDIA's Nemotron-Labs-Sigma-distill 3B/8B (2026-11-09) and Dory are under the NVIDIA research licence, so they are not candidates.

## 13. Unverifiable items (left open)

- Gemma 4 licence page text: ai.google.dev is blocked. It needs a read from an unblocked machine.
- All Artificial Analysis numbers (Nanbeige 15, MiniCPM5-15B 11, MiniCPM5-2B index, Ling-3.0-tiny 25 on v4.1.1). These are snippets only, and the index versions differ.
- llama.cpp PR and build numbers quoted in the dives: LFM3 b11960 / "v0.8.0", Nanbeige PR #26324, Gemma issues #32561, #32935, #33908 and #34157. Arch support on master is confirmed; the history is not.
- Bolt's exact public date (the repo history is squashed) and the PLE tensor type in NVIDIA's GGUF.
- Measured tokens/s on 6 GB laptop GPUs or x86 CPUs, for every model. No primary measurements exist; the turintech memory figures (on an RTX 5090) are the only hard measurement.
- Nanbeige4.3's Toolathlon, SWE-bench Pro and Terminal-Bench figures: vendor-only and implausible.
