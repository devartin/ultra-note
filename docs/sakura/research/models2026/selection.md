# Base-model selection: finalists for the deep dives

Date: 2026-12-15. Author: the selection lead.

Inputs:
- The four scout sweeps in this folder: `sweep-recency.md`, `sweep-orgs.md`, `sweep-toolcalling.md` and `sweep-ondevice.md`, covering 37 candidates.
- A verification pass made for this document (§7). It re-read the Hugging Face API, cards, configs, chat templates, licence files and GGUF trees for every finalist.
- Nothing was downloaded beyond metadata and text files, and nothing was run.
- Raw files from this pass are in `raw/sel/`.

Conventions:
- **[V]** is vendor-reported on the model's own card.
- **[X]** is a vendor reporting a competitor's model.
- **[I]** is independent (Artificial Analysis, AA).
- **[est]** is my arithmetic from `config.json`.
- **unverified** means no primary source was reachable.
- Dates are the Hugging Face `createdAt` from `https://huggingface.co/api/models/<repo>`, re-read on 2026-12-15, unless noted.

---

## 1. Answer first

**Yes: 2026 models qualify comfortably.** No pre-2026 model is needed except as a baseline. All eight finalists were created on Hugging Face between 2026-02-27 and 2026-12-08.

### Hardware target

| Tier | Hardware | What must fit |
|---|---|---|
| DEFAULT | 6 GB VRAM GPU | Weights, KV cache and buffers within about 5–5.5 GB, at 8k context at least and ideally 32k |
| DEFAULT | Ordinary laptop with no discrete GPU | 8–16 GB RAM shared with the OS and the app, including Apple Silicon |
| Optional larger | 8–12+ GB VRAM, or 16–32 GB RAM | — |

### The eight finalists

| # | Role | Instruct / chat repo (exact) | Checkpoint to train from | Created (HF) | Licence | Fit at 4-bit [est] | Why it is a finalist | Main risk to settle in the deep dive |
|---|---|---|---|---|---|---|---|---|
| F1 | **DEFAULT, 6 GB GPU, primary** | `Qwen/Qwen3.5-4B` | `Qwen/Qwen3.5-4B-Base` (2026-02-27) or the instruct model | 2026-02-27 | Apache-2.0 (LICENSE file) | Q4_K_M 2.74–3.03 GB, plus 1.0 GiB KV at 32k, ≈ 4.1–4.6 GB with buffers. **Q6_K (3.53 GB) still fits 32k** (≈ 4.9–5.2 GB). | Best multi-turn agent and long-context scores in its class. In NVIDIA's single harness: Tau2 75.06, BFCL-v3 70.95, RULER-64K 95.15, LongBench v2 59.93 [X]. AA τ²-Telecom 92.1 [I]. The hybrid Gated DeltaNet means only 8 of 32 layers keep a KV cache. Largest fine-tuning ecosystem. Same tokenizer as 9B and 2B. | Weak restraint: When2Call multi-turn 37.85, RelyToolBench 43.35 [X]. Tau2 drops to 61.74 at Q4_K_M [X]. No candle support. The hybrid state makes prefix-cache reuse harder. |
| F2 | **DEFAULT, 6 GB GPU, challenger (restraint)** | `google/gemma-4-E4B-it` | `google/gemma-4-E4B` (2026-03-02), or the QAT checkpoint `google/gemma-4-E4B-it-qat-q4_0-unquantized` (2026-04-30) | 2026-03-02 (public launch 2026-04-02) | Apache-2.0 (card; Google blog) | Q4_0 4.59 GB file. llama.cpp keeps the Per-Layer Embeddings on the CPU, so about 3.0 GB sits on the GPU, plus 0.5 GiB KV at 32k ≈ 3.5–4.0 GB VRAM, plus about 1.6 GB host RAM [est]. | Best restraint of any small family: When2Call multi-turn 62.90, RelyToolBench 61.60 [X]. Robust to Q4 (Tau2 38.50 → 38.72). Official QAT Q4_0. Runs in all three runtimes: llama.cpp, mistral.rs and candle. Best measured laptop speeds (LiteRT-LM). | Weak multi-turn task completion: Tau2 38.50 [X], AA τ²-Telecom 20.8 [I]. Weak beyond 64K: RULER-128K 18.82 [X], MRCR v2 128k 25.4% [V]. The PLE host-RAM split is computed from source, not measured. |
| F3 | **DEFAULT, 6 GB GPU, RL'd starting point and target to beat** | `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16` (Q4_K_M: `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB`) | Itself, as already-RL'd Gemma-4-E4B-it | 2026-10-05 (card: "Hugging Face 10/23/2026") | OpenMDW-1.1, plus Apache-2.0 for the Gemma 4 base | Same architecture as F2. The Q4_K_M file is 6.18 GB including PLE; GPU share [est] as F2. Context 65,536. | The closest public example of our planned recipe: multi-environment GRPO for tool use, instruction following, multi-turn and structured output. It lifted Gemma-4-E4B-it on IFBench (42.84 → 63.79), Tau2 (38.50 → 55.10) and IHEval (67.04 → 84.79) while keeping restraint (When2Call 63.36). The most Q4-robust model in the only single-harness table. | A derivative of a derivative, so provenance is two steps removed. OpenMDW puts rights clearance on the user (§4.3). Tau2 is still well below Qwen's. 64K context. |
| F4 | **DEFAULT, CPU laptop, primary; lowest-risk pure-Rust option** | `openbmb/MiniCPM5-2B` | `openbmb/MiniCPM5-2B-Base` (2026-08-27), `-SFT` (2026-08-27) or `-Midtrain` (2026-09-01) | 2026-09-06 | Apache-2.0 (card links the plain Apache-2.0 GitHub LICENSE) | Q4_K_M 1.56 GB, plus 1.31 GiB KV at 32k ≈ 3.3–3.6 GB. Q8_0 (2.68 GB) fits 32k on 6 GB. | Plain `LlamaForCausalLM`, so it runs in llama.cpp, mistral.rs and candle with no new kernels. Strong vendor tool scores: BFCL v4 66.6, τ²-Telecom 97.1 [V]. AA τ³-Banking 20.8 [I], the best AA-sourced figure at ≤4B. All training stages are public, which suits our SFT and RL. Same vocabulary as F8. | Mostly internal numbers. Full attention costs 42 KiB/token. RULER-128K 37.96 in Liquid's table [X] against NoLiMa 68.1 in its own [V]. Weak at long-horizon work: Toolathlon 4.63 [X]. |
| F5 | **DEFAULT, CPU laptop, fastest; gated on a licence decision** | `LiquidAI/LFM3-1.7B` | `LiquidAI/LFM3-1.7B-Base` (2026-10-26) | 2026-10-23 | LFM Open License v1.0: no commercial licence above **US$10M annual revenue** | Q4_K_M 1.10 GB, plus 0.38 GiB KV at 32k ≈ 1.5–2.0 GB. Even BF16 (3.47 GB) fits 6 GB. | Best per-byte tool scores of 2026 [V]: BFCL V4 71.39, ToolSandbox 80.36, τ³ 4-domain average 68.01, IFBench 73.03. GRPO-trained on a 108-tool phone-app environment, the closest analogue to an in-app tool set. Vendor claims ≥2.5× faster prefill and ≥1.8× faster decode than 4B peers at 32K. Official QAD Q4_0. Runs in llama.cpp and mistral.rs. | The licence ceiling (§4.4). The card says "not recommended for agentic coding or complex multi-step reasoning". Toolathlon 1.85 [X], MCP-Atlas 32.57 [V]. RULER-128K 65.56. |
| F6 | **WILDCARD: long-horizon tool use and long context** | `Nanbeige/Nanbeige4.3-3B` | `Nanbeige/Nanbeige4.2-3B-Base` (2026-07-21); the 4.3 line has no base of its own | 2026-12-08 | Apache-2.0 (front matter only; no LICENSE file) | Q4_K_M 2.79 GB. Looped ×2, and each loop keeps its own KV: 176 KiB/token in fp16. **16k fits (≈ 4.3 GB with q5_1 KV). 32k only with the trained q5_1/q5_1 KV (≈ 5.3–5.5 GB, at the limit).** | Strongest long-horizon agent claims at ≤4B [V]: Toolathlon-verified 64.80, Terminal-Bench 2.1 68.57, Claw-Eval 71.97, WorkspaceBench Lite 58.17, SpreadsheetBench v2 19.70, AA-LCR 79.12. Independent signal: AA Intelligence Index 15, the highest open-weights model under 20B total (AA, 2026-12-09) [I]. Recipe upsamples "failure-recovery cases (tool errors and repetition loops)". Official GGUF trained under quantised KV. | One week old. Custom looped architecture: about 2× compute and weight traffic per token, so slow on CPU laptops. Very verbose in thinking mode (about 121k output tokens per AA task [I]). llama.cpp only. Vendor numbers not replicated. |
| F7 | **LARGER TIER (8–12 GB VRAM, or 16 GB+ RAM); teacher for F1** | `Qwen/Qwen3.5-9B` | `Qwen/Qwen3.5-9B-Base` (2026-02-26) | 2026-02-27 | Apache-2.0 | Q4_K_M 5.68 GB (IQ4_XS 5.17 GB), plus 1.0 GiB KV at 32k ≈ 6.5–7.4 GB. Fits an 8 GB GPU at about 16k, or comfortably at 12 GB. | Same small-KV design as F1, so one training pipeline, chat format and tool parser serve both. Vocabulary matches F1 (248,320), which makes it the natural distillation teacher. BFCL-V4 66.1, TAU2 79.1, IFBench 64.5, AA-LCR 63.0 [V]. RULER-128K 87.11 [X]. | Same restraint weakness as F1 [X]. Does not fit the default tier. |
| F8 | **LARGER TIER, MoE (12 GB GPU or 16–32 GB RAM, Apple Silicon); teacher for F4** | `openbmb/MiniCPM5-15B-A2.5B` | `openbmb/MiniCPM5-15B-A2.5B-Base` (2026-11-18) | 2026-11-18 | Apache-2.0 (same wording as F4) | Q4_K_M 9.12 GB, plus about 0.9 GiB KV at 32k (28 KiB/token) ≈ 10.3 GB. **2.5B active**, so CPU and Metal decode runs at roughly 2.5B-dense speed. | The strongest tool table in the larger tier. Internal think-mode numbers, extracted from the card's inline SVG: BFCL v4 65.1 (Qwen3.5-9B 66.1); τ³-Banking **27.6** (Qwen3.5-9B 7.2); τ³-Telecom 96.9 (90.4); τ³-Airline 86.0 (80.5); AutomationBench 26.2 (Qwen3.5-9B 4.3). Context 524,288. Same vocabulary as F4 (130,560), so it can teach F4. | Needs llama.cpp b12847 or later. No mistral.rs or candle support. Numbers are internal except the AA-starred cells. Too big for 8 GB GPUs. |

### How the finalists map to a product decision

The deep dives should settle one **family** per lane, because each family shares a tokenizer, chat format and tool parser across its sizes.

| Lane | Default 6 GB GPU | CPU laptop | Larger tier |
|---|---|---|---|
| **Qwen lane** | F1 Qwen3.5-4B | `Qwen/Qwen3.5-2B` (reserve, see §6) | F7 Qwen3.5-9B |
| **MiniCPM lane** | F4 MiniCPM5-2B at Q8, which also fits 6 GB | F4 | F8 MiniCPM5-15B-A2.5B |
| **Gemma lane** | F2 or F3 | E2B or Bolt-E2B (reserves) | `google/gemma-4-12B-it` (excluded on tool scores, §6) |
| **LFM3** (licence-gated) | — | F5, the CPU-laptop specialist | — |
| **Nanbeige** (wildcard) | F6, decided by measurement | — | — |

My provisional ranking for the DEFAULT 6 GB tier, to be confirmed by our own harness at the shipped quantisation:
1. F1;
2. F3 or F2;
3. F4.

For CPU laptops:
1. F4;
2. F5, if the owner accepts the licence;
3. Qwen3.5-2B as the reserve.

**Choose on measured runs of our own app tools at the shipped quantisation, not on vendor BFCL tables.** §5 shows that vendors disagree with each other by 5–15 points on the same model.

---

## 2. Selection gates

A candidate had to pass every gate. Each finalist's evidence is in §4.

| Gate | Rule | How it was checked |
|---|---|---|
| G1 Recency | Created in 2026, both the instruct and the trainable checkpoint | HF `createdAt`, re-read 2026-12-15 (raw: `raw/sel/*.json`) |
| G2 Instruct with tool calling | A chat model whose template supports tools, and a known wire format | `chat_template.jinja` fetched for every finalist. All carry tool blocks (format table below). |
| G3 Fit | DEFAULT: 6 GB VRAM at ≥8k (ideally 32k) at 4-bit, and usable CPU-only. LARGER: labelled as such. | Official or major-quantiser GGUF tree sizes, plus KV arithmetic from `config.json` (§3) |
| G4 Licence | Plausibly allows commercial use and a renamed fine-tune | Licence text or card quoted (§4). LFM's revenue ceiling is flagged, not hidden. |
| G5 Runtime | Runs in llama.cpp master today; a pure-Rust path is a plus | Scout notes from llama.cpp, mistral.rs and candle source (`sweep-ondevice.md` §6) |
| G6 Interest | Native tool calling, agentic RL, long-context efficiency, small active parameters, Q4 behaviour | Benchmarks and architecture (§4, §5) |

**Tool-call wire formats** (grep of each fetched chat template, 2026-12-15):

| Format | Models |
|---|---|
| Qwen3-Coder XML: `<tool_call>` `<function=…>` `<parameter=…>` | F1, F5, F6, F7 |
| `<\|tool_call>call:NAME{…}<tool_call\|>` | F2, F3 |
| `<function name=…><param name=…>`, with tools injected at `<tool_def_sep>` | F4, F8 |

All eight templates have an `enable_thinking` switch.

---

## 3. Memory fit of the finalists

Method:
- Weights are GGUF file sizes from `https://huggingface.co/api/models/<repo>/tree/main` (metadata only).
- KV per token (fp16) = 2 × (layers with their own KV) × kv_heads × head_dim × 2 B.
- Allow 0.3–0.6 GB for compute buffers.
- All totals are [est]. None of this is measured.

| Finalist | GGUF used (repo) | Weights | KV/token fp16 | +KV 8k | +KV 32k | ≈ Total @8k | ≈ Total @32k | 6 GB GPU | 8 GB laptop, CPU | 16 GB laptop / Mac |
|---|---|---|---|---|---|---|---|---|---|---|
| F1 Qwen3.5-4B | unsloth Q4_K_M 2.74 / ggml-org Q4_K_M 3.03 / unsloth Q6_K 3.53 / Q5_K_M 3.14 | 2.74–3.53 GB | 32 KiB, plus ≈48 MiB DeltaNet state | 0.27 GB | 1.07 GB | 3.3–4.4 GB | 4.1–5.2 GB | **yes, 32k, even at Q6_K** | 8k–16k; slow prefill | yes |
| F2 gemma-4-E4B-it | ggml-org Q4_0 4.59 / google QAT q4_0 5.15 | 4.59 GB, of which about 3.0 on GPU and 1.6 in host RAM (PLE) | ≈16 KiB | 0.13 GB | 0.54 GB | GPU ≈3.5 GB | GPU ≈4.0 GB | yes, if PLE stays on the CPU (llama.cpp source says it does) | tight | yes |
| F3 Bolt-E4B | NVIDIA Q4_K_M 6.18 (`-4GB` repo); ggml-org only Q8_0 8.00 + DFlash 0.60 | 6.18 GB file; GPU share ≈ F2 | ≈16 KiB | 0.13 GB | 0.54 GB | as F2 | as F2 (64K max) | as F2 | tight | yes |
| F4 MiniCPM5-2B | openbmb Q4_K_M 1.56 / Q8_0 2.68 | 1.56–2.68 GB | 42 KiB | 0.35 GB | 1.41 GB | 2.2–3.6 GB | 3.3–4.7 GB | **yes, 32k, even at Q8_0** | yes, 32k | yes |
| F5 LFM3-1.7B | LiquidAI Q4_K_M 1.10 / QAD-Q4_0 1.05 | 1.05–1.10 GB | 12 KiB | 0.10 GB | 0.40 GB | ≈1.5 GB | ≈1.8 GB | yes, 128k+ | **best** | yes |
| F6 Nanbeige4.3-3B | Nanbeige Q4_K_M 2.79 (QAD under q5_1/q5_1 KV) / Q6_K 3.72 | 2.79 GB | 176 KiB fp16; ≈66 KiB at q5_1 | 1.4 GB fp16 / 0.52 GB q5_1 | 5.5 GB fp16 / 2.06 GB q5_1 | 3.8–4.7 GB | 5.3–5.5 GB with q5_1 KV only | 16k yes; 32k borderline | 8k only, and slow (looped ×2) | yes |
| F7 Qwen3.5-9B | unsloth Q4_K_M 5.68 / IQ4_XS 5.17 | 5.17–5.68 GB | 32 KiB | 0.27 GB | 1.07 GB | 5.8–6.6 GB | 6.5–7.4 GB | no (8 GB GPU at ≈16k, 12 GB at 32k+) | no | yes |
| F8 MiniCPM5-15B-A2.5B | openbmb Q4_K_M 9.12 | 9.12 GB | 28 KiB | 0.23 GB | 0.92 GB | ≈9.7 GB | ≈10.4 GB | no (12 GB GPU) | no | 16 GB tight; 24–32 GB comfortable |

### CPU-laptop reality check [est]

**Decode** on CPU is memory-bandwidth bound. A Q4 model reads about this much per token:

| Model | Read per token |
|---|---|
| F1 Qwen3.5-4B | ≈3 GB |
| F4 MiniCPM5-2B | ≈1.5 GB |
| F5 LFM3-1.7B | ≈1.1 GB |
| F6 Nanbeige4.3-3B | ≈5.6 GB (2 loops × 2.8 GB) |

**Prefill** is compute bound.
- Gemma-4-E4B on a Lunar Lake laptop CPU prefills at 173 tok/s and decodes at 16.8 tok/s with LiteRT-LM (https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm).
- At that rate an 8k-token prompt takes about 47 s on a 4B-class model.
- That is why the GPU-less default should be the 2B class (F4 or F5).
- It is also why a fixed system and tool prefix must be cached with state snapshots, since hybrid models cannot truncate their KV (`sweep-ondevice.md` §7).

---

## 4. Evidence per finalist (seed for the deep dives)

### 4.1 F1: `Qwen/Qwen3.5-4B` (train from `Qwen/Qwen3.5-4B-Base`)

**Dates.**
- Instruct createdAt 2026-02-27T14:45:03Z; Base 2026-02-27T13:20:09Z (API).
- Secondary coverage gives the public release as 2026-03-02 (`sweep-orgs.md` §2.1).

**Size and architecture.**
- 4,659,865,088 parameters, including the vision tower (API safetensors).
- `Qwen3_5ForConditionalGeneration`; 32 layers, 8 of them full attention; kv 4; head_dim 256; vocab 248,320; tied embeddings; context 262,144 (config.json).

**Licence.**
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE begins "Apache License / Version 2.0, January 2004".
- No naming clause, so a renamed fine-tune only needs Apache §4 notices.

**Benchmarks.**
- Qwen card, thinking mode [V]: IFEval 89.8, IFBench 59.2, AA-LCR 57.0, LongBench v2 50.0, BFCL-V4 50.3, TAU2 79.9 (https://huggingface.co/Qwen/Qwen3.5-4B).
- NVIDIA NeMo-Gym, BF16 → Q4_K_M [X] (https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16):

  | Benchmark | BF16 | Q4_K_M |
  |---|---|---|
  | BFCL-v3 | 70.95 | 70.56 |
  | When2Call multi-turn | 37.85 | 42.88 |
  | ToolSandbox | 69.54 | 74.51 |
  | Tau2 | 75.06 | 61.74 |
  | RelyToolBench | 43.35 | 38.34 |
  | IFBench | 58.91 | 66.67 |
  | InverseIFEval | 30.98 | 22.04 |
  | RULER-64K | 95.15 | 95.37 |
  | LongBench v2 | 59.93 | 58.28 |

- AA τ²-Telecom 92.1 and τ³-Banking 6.8 [I], as quoted on https://huggingface.co/openbmb/MiniCPM5-2B with † marks.
- LFM3 card [X]: RULER-128K 84.63; MCP-Atlas 41.37.

**Runtime and tools.**
- llama.cpp `qwen35`; mistral.rs `qwen3_5`; not candle.
- Tool format: Qwen3-Coder XML, with a llama.cpp parser.
- An MTP draft is published: `mtp-Qwen3.5-4B-Q4_0.gguf`, 0.44 GB (https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF).

**Deep-dive questions.**
1. Can SFT and RL fix restraint (When2Call, RelyToolBench) without losing Tau2?
2. Does Q5_K_M or Q6_K recover the −13-point Tau2 loss at Q4? Q6_K still fits 32k on 6 GB.
3. How does hybrid-state prefix caching behave in our Rust runtime?
4. Should the vision tower be stripped for training and inference?
5. What does training the Gated DeltaNet layers cost with fla kernels?

### 4.2 F2: `google/gemma-4-E4B-it` (train from `google/gemma-4-E4B` or `google/gemma-4-E4B-it-qat-q4_0-unquantized`)

**Dates.**
- createdAt 2026-03-02T19:57:40Z (instruct) and 19:57:53Z (base).
- Public launch 2026-04-02, per the Google Open Source Blog post "Gemma 4: Expanding the Gemmaverse with Apache 2.0" (https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html) and press (https://thenextweb.com/news/google-gemma-4-open-models-apache-2-launch). Both were read via search results.

**Size and architecture.**
- 7,996,156,490 parameters in total, 4.5B effective, with Per-Layer Embeddings.
- 42 layers (SWA-512 plus global); kv 2; vocab 262,144; context 131,072.

**Licence.**
- Card front matter `license: apache-2.0`; card text "License: Apache 2.0".
- Google's blog states that Gemma 4 is the first Gemma release under the OSI-approved Apache 2.0 licence (search snippet).
- The `license_link` page https://ai.google.dev/gemma/docs/gemma_4_license is **blocked by this container's proxy**, so whether it adds terms is unverified. The pre-Gemma-4 "Gemma Terms of Use" page says it covers the older models in its appendix and points Gemma 4 users to the Gemma 4 licence (search snippet).
- There is no LICENSE file in the repo (HTTP 404).

**Benchmarks.**
- NVIDIA harness [X], BF16 / Q4_K_M:

  | Benchmark | BF16 | Q4_K_M |
  |---|---|---|
  | When2Call multi-turn | 62.90 | 61.12 |
  | RelyToolBench | 61.60 | 67.15 |
  | BFCL-v3 | 66.39 | 65.03 |
  | Tau2 | 38.50 | 38.72 |
  | IFBench | 42.84 | 42.67 |
  | RULER-64K | 86.55 | — |

- Google card [V]: Tau2 42.2; MRCR v2 8-needle 128k 25.4%.
- AA τ²-Telecom 20.8 [I].
- LFM3 card [X]: RULER-128K 18.82.

**Runtime and tools.**
- Runs in llama.cpp, mistral.rs and candle.
- Official QAT q4_0 GGUF.
- MTP drafter: `mtp-gemma-4-E4B-it-Q4_0.gguf`, 0.06 GB.
- Tool format `<|tool_call>call:…`, with a llama.cpp Gemma4 parser.

**Deep-dive questions.**
1. Measure the real VRAM against host RAM split on a 6 GB card.
2. Can RL lift Tau2 past about 55 (Bolt's level) toward Qwen's 75?
3. Context is effectively ≤64K.
4. Can fine-tuning from the QAT checkpoint keep Q4_0 quality?

### 4.3 F3: `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16`

**Dates.**
- createdAt 2026-10-05T04:25:48Z; the card says "Hugging Face 10/23/2026".
- `base_model: google/gemma-4-E4B-it` (API cardData).

**Size and architecture.** 7,996,156,490 parameters; Gemma-4-E4B architecture; context 65,536 (config.json).

**Licence: OpenMDW-1.1.**
- The text is on GitHub, which the card links (https://github.com/OpenMDW/OpenMDW/blob/main/1.1/LICENSE.OpenMDW-1.1; cached at `raw/licenses/OpenMDW-1.1.txt`). Verbatim clauses:
  > "Subject to your compliance with this agreement, permission is hereby granted, free of charge, to deal in the Model Materials without restriction, including under all copyright, patent, database, and trade secret rights included or embodied therein."

  > "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution."

  > "YOU ARE SOLELY RESPONSIBLE FOR (1) CLEARING RIGHTS OF OTHER PERSONS THAT MAY APPLY TO THE MODEL MATERIALS OR ANY USE THEREOF …"
- The card says: "This model is ready for commercial or non‑commercial use."
- The card adds that use of the Gemma 4 model "is governed by [Apache License, Version 2.0]".
- There is no naming clause, so renaming is fine. We would ship the OpenMDW text plus Apache notices.

**Benchmarks.** NVIDIA card [V], BF16 → Q4_K_M:

| Benchmark | BF16 | Q4_K_M |
|---|---|---|
| BFCL-v3 | 68.51 | 67.31 |
| When2Call multi-turn | 63.36 | 60.50 |
| ToolSandbox | 68.77 | 74.13 |
| Tau2 | 55.10 | 52.32 |
| RelyToolBench | 63.16 | 69.29 |
| IFBench | 63.79 | 64.00 |
| IHEval | 84.79 | 82.40 |
| StructEval-T | 80.40 | 79.99 |
| RULER-64K | 86.99 | 85.76 |
| LongMemEval | 72.10 | 69.92 |

**Deep-dive questions.**
1. Is starting from Bolt better than running our own RL on E4B-it, given compute and how far our results diverge from NVIDIA's?
2. What did NVIDIA train on? This matters for rights clearance under the OpenMDW clause above.
3. What is the GPU share of the Q4_K_M file?

### 4.4 F5 licence detail: LFM Open License v1.0

Verbatim, from https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE, fetched in this pass to `raw/sel/lfm_license.txt`:

> "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."

> "5. Commercial Use Limitation. (a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold. (b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement."

> "7. Trademarks. This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except for the reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."

> "11. Termination. This License will terminate automatically and immediately if You fail to comply with any of its terms and conditions. Upon termination, You must cease all use of the Work and any Derivative Works and delete all copies in Your possession."

There is **no** requirement to keep the "LFM" name in a derivative's name, so renaming is allowed. Redistribution needs the licence copy, change notices and attribution notices (§4(a)–(d)).

**Owner decision needed:** commercial rights end once annual revenue reaches US$10M. §11 would then require deleting the derivative.

### 4.5 F4 and F8: MiniCPM5 (`openbmb/MiniCPM5-2B`, `openbmb/MiniCPM5-15B-A2.5B`)

**Dates (API).**

| Repo | createdAt |
|---|---|
| MiniCPM5-2B | 2026-09-06T11:12:19Z |
| -Base | 2026-08-27T09:28:30Z |
| -SFT | 2026-08-27T09:28:38Z |
| -Midtrain | 2026-09-01T06:21:58Z |
| MiniCPM5-15B-A2.5B | 2026-11-18T12:49:58Z |
| MiniCPM5-15B-A2.5B-Base | 2026-11-18T12:58:46Z |

**Size and architecture.**
- F4: 2,516,756,480 parameters; `LlamaForCausalLM`; 42 layers; kv 2; hd 128; vocab 130,560; context 131,072.
- F8: 15,002,556,640 parameters; `MiniCPM5MoEForCausalLM`; 28 layers; kv 2; hd 128; vocab 130,560; context 524,288.
- The vocabulary sizes match, so a shared tokenizer is likely; compare tokenizer.json to confirm.

**Licence.**
- Both cards say: "This repository and MiniCPM model weights are released under the [Apache-2.0](https://github.com/OpenBMB/MiniCPM/blob/main/LICENSE) License."
- That GitHub LICENSE (fetched to `raw/sel/minicpm_gh_LICENSE.txt`) is the **plain Apache License 2.0**. It contains none of the registration or "MiniCPM Model License" terms that older MiniCPM releases used.
- There is no LICENSE file in the HF repos (404).

**F4 benchmarks.**
- Own card [V/I†] (https://huggingface.co/openbmb/MiniCPM5-2B): BFCL v4 66.6; τ²-Telecom 97.1 (internal); τ³-Banking 20.8 (AA†); AA-LCR 59.0; NoLiMa 68.1; IFBench 66.3; IFEval 86.7.
- LFM3 card [X]: BFCL V4 62.65; τ³ average 69.44; RULER-128K 37.96.
- Nanbeige card [X]: Toolathlon 4.63; Terminal-Bench 2.1 12.36.

**F8 benchmarks.**
- Own card. The inline SVG chart was parsed in this pass. Columns: MiniCPM5-15B-A2.5B | Qwen3.5-9B | Gemma-4-12B-it.
- Footnote: "Except where marked with *, all scores are internal evaluations (think mode)"; * marks an official AA value.

  | Benchmark | MiniCPM5-15B-A2.5B | Qwen3.5-9B | Gemma-4-12B-it |
  |---|---|---|---|
  | BFCL v4 | 65.1 | 66.1 | 37.4 |
  | τ³-Banking | 27.6 | 7.2 | 7.2 |
  | τ³-Telecom | 96.9 | 90.4 | 37.3 |
  | τ³-Airline | 86.0 | 80.5 | 71.0 |
  | τ³-Retail | 81.6 | 79.6 | 73.7 |
  | AutomationBench | 26.2 | 4.3 | 8.2 |
  | AA-LCR v1.1 | 76.0 (internal) | 70.0* | 63.7* |
  | LongBench v2 128K | 51.1 | 56.1 | 60.0 |
  | GraphWalks 128K | 92.3 | 93.5 | 67.1 |
  | IFBench | 64.3 | 65.3 | 76.7 |

- Source: https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B (cached at `raw/cards/openbmb__MiniCPM5-15B-A2.5B/README.md`, lines ~200–770).
- The card says post-training used "millions of interactive environments" with JustRL-II, plus multi-teacher on-policy distillation. Parts of the SFT data are public: `openbmb/UltraData-SFT-Agent-2609`.

**Runtime.**
- F4: llama.cpp, mistral.rs and candle.
- F8: llama.cpp b12847 or later only. The card's own command sets `--min-p 0` to avoid repetition loops.
- Tool format: XML `<function name=…>` with the `minicpm5` parser.

**Deep-dive questions.**
1. Can F4 at 2.5B reach F1-level multi-turn reliability on our tools after SFT, RL and distillation from F8?
2. The 42 KiB/token KV limits 128k on 6 GB to Q8 KV.
3. Is the published UltraData agent SFT usable as seed data?

### 4.6 F6: `Nanbeige/Nanbeige4.3-3B`

**Dates.**
- createdAt 2026-12-08T01:40:01Z; `base_model: Nanbeige/Nanbeige4.2-3B`.
- Base for the line: `Nanbeige/Nanbeige4.2-3B-Base`, 2026-07-21T03:05:20Z.

**Size and architecture.**
- 4,169,800,704 parameters (3B non-embedding per card); `NanbeigeForCausalLM`; 22 layers × 2 loops; kv 8; hd 128; vocab 166,144; context 524,288.
- llama.cpp keeps a separate KV per loop. `src/models/nanbeige.cpp` says: "Share physical weights across loops; each slot still has its own KV index" (verified from source in `sweep-toolcalling.md` §5.5).

**Licence.** Front matter `license: apache-2.0` only. There is no LICENSE file (404) and no licence section in the README. Ask the vendor to add a LICENSE before shipping.

**Official GGUF** (https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF/raw/main/README.md):
- "The `Q6_K` and `Q4_K_M` checkpoints are quantized with sensitivity-aware mixed precision and **QAD + Online RL-QAT** under quantized KV cache (`q8_0 / q5_1` for `Q6_K` and `q5_1 / q5_1` for `Q4_K_M`)".
- "Requires **`llama.cpp >= v0.4.0`** (with `nanbeige` architecture support)".
- Files: Q4_K_M 2.79 GB, Q6_K 3.72 GB, Q8_0 4.43 GB.

**Benchmarks.**
- Own card [V], with competitors [X], from https://huggingface.co/Nanbeige/Nanbeige4.3-3B:

  | Benchmark | Nanbeige4.3-3B | LFM3-1.7B | MiniCPM5-2B | Qwen3.5-9B |
  |---|---|---|---|---|
  | Toolathlon-verified | 64.80 | 1.85 | 4.63 | 26.85 |
  | Terminal-Bench 2.1 | 68.57 | — | — | 29.20 |
  | AA-LCR | 79.12 | — | — | — |

  Further own-card figures: WorkspaceBench Lite 58.17; SpreadsheetBench v2 19.70.
- AA article, 2026-12-09 [I] (https://artificialanalysis.ai/models/nanbeige4-3-3b; read via search snippet): Intelligence Index 15, about 121k output tokens per task.

**Why it is a wildcard rather than a default pick.** Each of these needs measuring before it could be more:
1. KV and compute: about 2× per token.
2. CPU speed: poor.
3. Verbosity.
4. Age: one week old.
5. Runtime: llama.cpp only.

If our harness confirms even half of its long-horizon advantage, it becomes the default-GPU contender at 16k context.

### 4.7 F7: `Qwen/Qwen3.5-9B` (train from `Qwen/Qwen3.5-9B-Base`)

- **Dates.** Instruct 2026-02-27T12:58:26Z; Base 2026-02-26T16:20:10Z.
- **Size and architecture.** 9,653,104,368 parameters; same layout as F1 (8 full-attention layers, kv 4, hd 256); vocab 248,320; untied embeddings.
- **Licence.** Apache-2.0.
- **Benchmarks.**
  - Qwen card [V]: BFCL-V4 66.1, TAU2 79.1, IFEval 91.5, IFBench 64.5, AA-LCR 63.0, LongBench v2 55.2.
  - LFM3 card [X]: RULER-128K 87.11, MCP-Atlas 42.67.
  - MiniCPM5-15B card [X]: AA-LCR v1.1 70.0 (AA official).
- **Role.** Optional larger tier, plus the distillation teacher for F1, or for Qwen3.5-2B if the Qwen lane wins.

---

## 5. Why the vendor tables cannot pick the winner

These are the same models measured by different vendors (`sweep-toolcalling.md` §4.1, `sweep-orgs.md` §6):

| Model | Benchmark | Reported range | Sources |
|---|---|---|---|
| Qwen3.5-4B | BFCL v4 | 50.3–56.8 | Qwen, LFM3, MiniCPM5 and K2-Horizon cards |
| Qwen3.5-4B | IFBench | 38.16–66.67 | Qwen, NVIDIA, LFM3, Dory and Olala cards |
| Gemma-4-E4B-it | BFCL v4 | 33.92–48.25 | — |
| LFM2.5-8B-A1B | τ²-Telecom | 88.07 [V] vs 16.1 [I] | — |

Only two sources run one harness across families:
- NVIDIA's NeMo-Gym table (F1, F2, F3 and Nemotron-3-Nano-4B, at BF16 and Q4_K_M);
- Artificial Analysis (τ²-Telecom and τ³-Banking for some models).

Neither covers F4–F8 together. So the deep dives must run **one in-house harness at the shipped quantisation**, through the Rust runtime, on the app's real tool schemas. It should cover:
- single, parallel and multi-turn calls;
- restraint and clarification;
- error recovery;
- long tool outputs;
- the public smoke suites BFCL v4, τ²/τ³, When2Call, ToolSandbox, RelyToolBench, IFBench and RULER-32k/64k.

---

## 6. Notable exclusions (with reasons)

### Reserves: close calls that are kept on the bench

| Repo | Reason |
|---|---|
| `Qwen/Qwen3.5-2B` (2026-02-28, Apache-2.0) | Same family and tokenizer as F1 and F7, 12 KiB/token, Q4_K_M 1.28 GB. A good distillation student for a Qwen-lane CPU tier. Too weak out of the box to be a finalist: BFCL-V4 43.6, TAU2 48.8, IFBench 41.3 [V]; AA τ²-Telecom 69.0 [I]. |
| `inclusionAI/Ling-3.0-tiny` (2026-08-10, MIT) | The best ~1B-active MoE: 7.9B total, 1.3B active, KDA + MLA at ≈6.75 KiB/token, Q4_K_M 4.82 GB, llama.cpp `bailingmoe3`. Excluded for now because its benchmark table is an image on a host this container cannot reach, and AA figures conflict across sources: Intelligence Index 11 vs 25, Agentic Index 16 vs 4.4 (search snippets of artificialanalysis.ai and openrouter.ai). It runs only in llama.cpp, and 4.82 GB of weights is borderline on 6 GB. Re-check if a CPU-only 16 GB tier matters. |
| `nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16` (2026-11-18, OpenMDW) and `google/gemma-4-E2B-it` | The small Gemma lane. Tool completion is weak: Tau2 31.27 and 27.78 [V/X], and Google gives E2B 24.5. Long context is weak: MRCR 128k 19.1%. |
| `ibm-granite/granite-4.2-3b` (2026-08-07, Apache-2.0) | IFBench 74.33 and an agentic RL recipe, a plain dense model that is easy to port. But KV is 80 KiB/token (32k ≈ 2.5 GiB), RULER-128K is 55.30, and BFCL v4 is 52.41 [V]. |

### Excluded on fit or architecture

| Repo | Reason |
|---|---|
| `IFM/K2-Horizon-3.7B` | 5.06B total. KV is about 147 KiB/token, so 32k ≈ 4.8 GB in fp16; fails the 32k-in-6 GB budget. |
| `XHToken/Spark-X2.6-4B` | Benchmarks are images, unverified. Organisation identity unverified. The card reports a Transformers incompatibility. Custom `spark2_5` architecture, llama.cpp only. |
| `domyn/Domyn-Edge-SFT` | No tool-calling scores. 96 KiB/token. |
| `ai21labs/AI21-Jamba2-3B` | Post-trained from Jamba 1.5 pre-training. No tool benchmarks. No official GGUF. Low adoption. |
| `nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16` | Weak tool use: Tau2 29.20, which drops to 14.89 at Q4_K_M; When2Call 27.70 [V]. NVIDIA Nemotron Open Model License text not reviewed. llama.cpp only. |

### Excluded on licence

| Repo | Reason |
|---|---|
| `LiquidAI/LFM2.5-8B-A1B` | LFM licence. Its τ² claim conflicts with AA (88.07 [V] vs 16.1 [I]). AA-LCR 0.0 and NoLiMa 0.5 [X]. 5.15 GB is borderline on 6 GB. |
| `LiquidAI/LFM2.5-2.6B` | Superseded by F5. RULER-128K 1.15 [X]. |
| `kakaocorp/kanana-2-3b-instruct` | The Kanana licence requires "Powered by Kanana" and a separate commercial licence for on-device embedding. |
| `CohereLabs/tiny-aya-global`, `facebook/MobileLLM-R2-2.5B`, `black-forest-labs/flung-8b` | Non-commercial licences. |

### Excluded as too weak, too small, or poorly supported

| Repo | Reason |
|---|---|
| `microsoft/Aion-1.0-Instruct-2.3B` | 32K context. Not in llama.cpp. Weak: IFBench 32.0. |
| `OVHaiLLM/Olala-v1.0-mini-7A1B` | Not in llama.cpp. 32K context. |
| `allenai/Olmo-Hybrid-Instruct-DPO-7B`, `CohereLabs/North-Micro-Vision-Instruct`, `KRAFTON/Raon-1-nano` | No upstream llama.cpp support: Raon needs a fork, and the others are absent from the conversion map. Raon's prefill is sequential. |
| `nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16` | Research model. Only an unmerged llama.cpp PR. |
| `openbmb/MiniCPM5-1B`, `Qwen/Qwen3.5-0.8B` | Too small to be the assistant. Kept only as draft or router ideas. |
| Cactus-Compute `needle3`, `tiiuae/Falcon-H1-Tiny-Tool-Calling-90M`, LittleLamb | Tiny tool routers, at most 0.3B. |

### Larger-tier alternatives not chosen

| Repo | Reason |
|---|---|
| `google/gemma-4-12B-it` | Weaker tool use than F7 and F8 in the same table (BFCL v4 37.4, τ³-Telecom 37.3, from the MiniCPM5-15B card [X]). Google gives Tau2 69.0 [V]. |
| `ibm-granite/granite-4.2-8b` | KV is about 160 KiB/token. |

### Excluded as derivatives or old releases

| Repo | Reason |
|---|---|
| `InternScience/Agents-A1-4B`, `allenai/DR-Tulu2-4B`, `microsoft/FrogNano-4B-2609`, `h2oai/h2o-lightning-4b`, `janhq/Jan-v3.5-4B`, `ornith-ai/Ornith-1.5-9B` | Derivatives of 2026 or 2025 bases. They are useful as recipe evidence but not as bases. Agents-A1 does not declare its base. |
| `Qwen/Qwen3-4B-Instruct-2507`, `mistralai/Ministral-3-3B-Instruct-2512` (created 2025-10-31), `HuggingFaceTB/SmolLM3-3B`, `Salesforce/xLAM-2-3b-fc-r` (cc-by-nc) and others | Released before 2026. Baselines only. |

---

## 7. What this pass verified, and what is still open

### New or re-confirmed in this pass (2026-12-15)

1. **Dates, parameters, gating and licence tags** for all eight finalists and their base checkpoints, from `api/models/<repo>?expand[]=createdAt,safetensors,cardData,gated`. None are gated. Raw: `raw/sel/*.json`.
2. **Chat templates.** All eight are tool-capable and use the formats in §2. Raw: `raw/sel/ct_*.jinja`.
3. **Vocabulary sharing.** Qwen3.5 2B, 4B and 9B are all 248,320. MiniCPM5 2B and 15B-A2.5B are both 130,560. Gemma-4-E4B and Bolt are both 262,144.
4. **LFM licence.** It has no derivative-naming clause. §5 sets the revenue threshold and §11 terminates the licence on breach (quotes in §4.4).
5. **MiniCPM5 licence.** The card's linked GitHub LICENSE is plain Apache 2.0, with no custom MiniCPM model-licence terms.
6. **Gemma 4 licence.** Google's own Open Source Blog title confirms Apache 2.0, and launch press dates it 2026-04-02. The licence page itself is still unreachable here.
7. **MiniCPM5-15B-A2.5B benchmarks** were extracted from the inline SVG on its card. The scouts had marked them as only available in a chart.
8. **Nanbeige official GGUF.** The Q4_K_M is QAD-trained under q5_1/q5_1 KV, and the card requires llama.cpp v0.4.0 or later. This turns its 32k fit from "impossible" into "borderline".
9. **GGUF sizes**, from the HF tree API:

   | File | Size |
   |---|---|
   | ggml-org Qwen3.5-4B Q4_K_M | 3.03 GB |
   | unsloth Qwen3.5-4B Q4_K_M / Q5_K_M / Q6_K | 2.74 / 3.14 / 3.53 GB |
   | unsloth Qwen3.5-9B Q4_K_M / IQ4_XS | 5.68 / 5.17 GB |
   | ggml-org gemma-4-E4B-it Q4_0 | 4.59 GB |
   | ggml-org Bolt-E4B | Q8_0 only (8.00 GB) |
   | MiniCPM5-15B-A2.5B Q4_K_M | 9.12 GB |
   | Nanbeige4.3-3B Q4_K_M / Q6_K | 2.79 / 3.72 GB |

### Still unverified

To be measured or read in the deep dives:
- The Gemma 4 licence page (ai.google.dev is blocked by the proxy).
- The NVIDIA Nemotron Open Model License, which matters only for an excluded model.
- Gemma-4-E4B and Bolt real VRAM against host-RAM residency on a 6 GB card (computed from llama.cpp source, not measured).
- Every KV and total-memory figure in §3. All are arithmetic.
- The Qwen3.5-4B Q4 Tau2 loss at Q5 and Q6.
- Any third-party replication of Nanbeige4.3, MiniCPM5 and LFM3 tool scores.
- Ling-3.0-tiny's AA figures, which conflict.
- Whether tokenizers are byte-identical within each family (only vocab sizes were compared).
- Whether the Rust llama.cpp bindings vendor a llama.cpp new enough for `qwen35`, `gemma4`, `lfm3` (b11960+), `minicpm5_moe` (b12847+) and `nanbeige`.

---

## 8. Sources

**Hugging Face API and repos** (all accessed 2026-12-15):
- https://huggingface.co/api/models/<repo>, for each repo named in §1.
- https://huggingface.co/<repo>/raw/main/{config.json, chat_template.jinja, README.md, LICENSE}.
- https://huggingface.co/api/models/{ggml-org/Qwen3.5-4B-GGUF, unsloth/Qwen3.5-4B-GGUF, unsloth/Qwen3.5-9B-GGUF, ggml-org/gemma-4-E4B-it-GGUF, ggml-org/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF, openbmb/MiniCPM5-15B-A2.5B-GGUF, Nanbeige/Nanbeige4.3-3B-GGUF}/tree/main.

**Model cards:**
- https://huggingface.co/Qwen/Qwen3.5-4B
- https://huggingface.co/Qwen/Qwen3.5-9B
- https://huggingface.co/google/gemma-4-E4B-it
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB
- https://huggingface.co/openbmb/MiniCPM5-2B
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B
- https://huggingface.co/LiquidAI/LFM3-1.7B
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF
- https://huggingface.co/inclusionAI/Ling-3.0-tiny
- https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm

**Licences:**
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE
- https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/LICENSE
- https://github.com/OpenMDW/OpenMDW/blob/main/1.1/LICENSE.OpenMDW-1.1

**Gemma 4 licence and launch** (via web search results):
- https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html
- https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/
- https://thenextweb.com/news/google-gemma-4-open-models-apache-2-launch
- https://www.eweek.com/news/google-gemma-4-apache-2-open-models/
- https://ai.google.dev/gemma/terms (older terms; points to the Gemma 4 licence)

**Independent and secondary sources** (search snippets):
- https://artificialanalysis.ai/models/nanbeige4-3-3b
- https://artificialanalysis.ai/models/releases/ling-3-0-tiny
- https://openrouter.ai/inclusionai/ling-3.0-tiny

**Scout sweeps in this folder:** `sweep-recency.md`, `sweep-orgs.md`, `sweep-toolcalling.md` and `sweep-ondevice.md`. Benchmarks marked [X] and [I] in §4 were taken from their cited cards and re-checked where noted.
