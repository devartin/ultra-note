# Small open-weight assistant base models of 2026: a lab-by-lab sweep

Date of sweep: 2026-12-15.

Method:
- I used the Hugging Face public API for each organisation: `https://huggingface.co/api/models?author=<org>&sort=createdAt&direction=-1&expand[]=createdAt&expand[]=safetensors`.
- For each model I read its card, `config.json`, `LICENSE`, `chat_template.jinja` and `tokenizer_config.json` from `https://huggingface.co/<repo>/raw/main/...`.
- GGUF file sizes come from `https://huggingface.co/api/models/<repo>/tree/main`, which returns metadata only. Nothing was downloaded.
- Raw dumps are in this folder under `raw/`: `raw/orgs`, `raw/cards`, `raw/trees` and `raw/licenses`.

Conventions in this report:
- "created" is the Hugging Face `createdAt` from the API, unless I say otherwise.
- Parameter counts are the safetensors totals from the API.
- Every benchmark number is self-reported by whoever published the card I cite, unless I mark it otherwise.
- Numbers from different cards were measured with different harnesses. Do not compare them across tables without care (see §6).
- **UNVERIFIED** marks anything I could not confirm from a primary source.

Network limits: these hosts did not resolve from this container, so their primary pages could not be read: `ai.google.dev`, `openmdw.ai`, `www.nvidia.com` and `artificialanalysis.ai`.
- The OpenMDW-1.1 text came instead from its canonical GitHub copy, which the Bolt card links.
- For NVIDIA licence terms and Artificial Analysis results I only had search snippets. These are marked as such.

---

## 0. Summary

**Recency:** 2026 models clearly qualify, so there is no need to fall back to 2023–2025 models. 2025 models appear only in the baseline list in §7.

**Default tier** (6 GB VRAM, or a laptop with 8–16 GB shared RAM). The strongest 2026 options, in order:

1. **`Qwen/Qwen3.5-4B`**: created 2026-02-27; announced around 2026-03-02 (secondary sources).
   - Licence: Apache-2.0.
   - Architecture: hybrid Gated DeltaNet with 3 linear-attention layers to 1 full-attention layer, so only 8 layers keep a KV cache, at about 32 KB per token in fp16.
   - Context: 262K native.
   - Base model `Qwen3.5-4B-Base` is published.
   - It has the largest 2026 fine-tuning ecosystem. Microsoft, AllenAI, h2o and others released fine-tunes of it.
   - Tool and instruction scores are good but not the best in class (see §2).
   - The Q4_K_M GGUF is 2.74 GB. Weights plus 32k of fp16 KV come to about 3.8 GB.
   - Risk: in NVIDIA's measurement, Tau2 dropped from 75.1 at BF16 to 61.7 at Q4_K_M.
2. **`Nanbeige/Nanbeige4.3-3B`**: created 2026-12-08, so it is one week old.
   - Licence: Apache-2.0.
   - It has the strongest self-reported agentic, office and long-context scores at this size.
   - Artificial Analysis ranked it "the highest-scoring open weights model under 20B total parameters" on 2026-12-09. I saw this only as a search snippet; the page itself was not reachable.
   - The training recipe targets exactly what we need: "upsample failure-recovery cases (tool errors and repetition loops)".
   - Risks:
     - It is a **Looped Transformer**: 22 physical layers run twice.
     - It needs a custom `nanbeige` architecture in llama.cpp. Whether upstream llama.cpp supports it is UNVERIFIED.
     - It may need roughly twice the KV per token (my assumption, UNVERIFIED).
     - The base model for the 4.3 line is `Nanbeige4.2-3B-Base`.
3. **`LiquidAI/LFM3-1.7B`**: created 2026-10-23.
   - Its self-reported tool-calling and instruction scores are the best per byte: BFCL v4 71.4, IFBench 73.0, τ³ 68.0.
   - It is a tri-hybrid with a tiny KV cache: 1.1 GB of Q4 weights plus about 0.4 GB of KV at 32k.
   - **Licence caveat:** the LFM Open License v1.0 cuts off commercial use above US$10M annual revenue.
   - A base model is published.
4. **`nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16`** and its `-4GB` Q4_K_M packaging: created 2026-10-05.
   - It is post-trained from Gemma 4 E4B for "multi-turn tool use, instruction following, and input grounding". RL used GRPO over multi-step tool use.
   - It leads Qwen3.5-4B on these:
     - When2Call multi-turn, which measures knowing when to call a tool: 63.4 vs 37.9;
     - RelyToolBench, which measures tool hallucination: 63.2 vs 43.4;
     - IHEval and InverseIFEval.
   - It trails Qwen3.5-4B on Tau2 and BFCL.
   - Licence: OpenMDW-1.1, which is permissive.
   - Its context is 64K. Memory is dominated by Per-Layer-Embedding tables: the Q4_K_M file is 6.18 GB even though the repo is branded "4GB".
5. Strong but more specialised or riskier alternatives:
   - `openbmb/MiniCPM5-2B` (Apache-2.0, BFCL v4 66.6);
   - `ibm-granite/granite-4.2-3b` (Apache-2.0, IFBench 74.3, but dense KV);
   - `XHToken/Spark-X2.6-4B` (Apache-2.0, strong agentic scores in Nanbeige's table; the organisation is not well documented);
   - `IFM/K2-Horizon-3.7B` (Apache-2.0, BFCL v4 64.6, but full-attention KV is heavy);
   - `nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16` (Mamba hybrid with RULER 128k 91.1, but weak Tau2);
   - `google/gemma-4-E4B-it` and `gemma-4-E2B-it` (Apache-2.0, QAT q4_0 releases exist, but Tau2 is only 42.2/24.5).

**Small-active MoE options (about 1B active):**
- `LiquidAI/LFM2.5-8B-A1B`: 1.5B active, Q4_K_M 5.16 GB. It is tight on 6 GB and carries the LFM licence.
- `inclusionAI/Ling-3.0-tiny`: 7.9B total, 1.3B active, MIT. It uses KDA linear attention plus MLA, so KV is about 7 KB per token. Q4_K_M is 4.82 GB. Runtime support for KDA is UNVERIFIED.
- `OVHaiLLM/Olala-v1.0-mini-7A1B`: about 1B active, Mamba-3 hybrid, Apache-2.0. Context is only 32K and there is no official Q4.

**Optional larger tier** (8–12 GB VRAM or 16–32 GB RAM):
- `Qwen/Qwen3.5-9B` (Apache-2.0; BFCL-V4 66.1; TAU2 79.1);
- `google/gemma-4-12B-it` (Apache-2.0; Tau2 69.0%; QAT q4_0 is 6.98 GB);
- `openbmb/MiniCPM5-15B-A2.5B` (Apache-2.0; 2.5B active);
- `ibm-granite/granite-4.2-8b` (Apache-2.0; τ³ 66.3);
- `IFM/K2-Horizon-7B` (Apache-2.0).

**Labs with no qualifying small model in 2026:** meta-llama, Microsoft (no Phi; only a 2.3B Aion model and VLM/GUI models), Mistral (Ministral 3 was created 2025-10-31), DeepSeek, Zhipu/zai-org, Moonshot, MiniMax, StepFun, Xiaomi MiMo, Baidu, Tencent, LG EXAONE, Cohere (non-commercial), HuggingFaceTB (no new SmolLM), Salesforce (no new xLAM), Katanemo and Arcee. See §5.

---

## 1. Lab-by-lab table: small 2026 instruct or chat models

"Small" here means dense models up to about 9B, or MoE models whose 4-bit weights are up to about 7 GB.

| Org | Repo id (instruct/chat) | Created (HF) | Total params | Arch / attention | Ctx | Licence | Base repo |
|---|---|---|---|---|---|---|---|
| Qwen | `Qwen/Qwen3.5-0.8B` | 2026-02-28 | 0.87B | Gated DeltaNet 3:1 hybrid (6 full / 18 linear), VLM | 262K | apache-2.0 | `Qwen/Qwen3.5-0.8B-Base` (2026-02-28) |
| Qwen | `Qwen/Qwen3.5-2B` | 2026-02-28 | 2.27B | same (6 full / 18 linear) | 262K | apache-2.0 | `Qwen/Qwen3.5-2B-Base` (2026-02-28) |
| Qwen | **`Qwen/Qwen3.5-4B`** | 2026-02-27 | 4.66B | same (8 full, 4 KV heads × 256 / 24 linear) | 262K (→1.01M) | apache-2.0 | `Qwen/Qwen3.5-4B-Base` (2026-02-27) |
| Qwen | `Qwen/Qwen3.5-9B` | 2026-02-27 | 9.65B | same (8 full / 24 linear) | 262K | apache-2.0 | `Qwen/Qwen3.5-9B-Base` (2026-02-26) |
| google | `google/gemma-4-E2B-it` | 2026-03-02 (announced 2026-04-02 per press) | 5.12B (2.3B effective) | SWA-512 + global; Per-Layer Embeddings; 20 KV-shared layers | 128K | apache-2.0 | `google/gemma-4-E2B` |
| google | `google/gemma-4-E4B-it` | 2026-03-02 | 8.00B (4.5B effective) | 35 SWA / 7 global; 18 KV-shared; 2 KV heads | 128K | apache-2.0 | `google/gemma-4-E4B` (2026-03-02) |
| google | `google/gemma-4-12B-it` (optional tier) | 2026-05-23 | 11.96B | SWA + global | 256K | apache-2.0 | — |
| LiquidAI | **`LiquidAI/LFM3-1.7B`** | 2026-10-23 | 1.73B | 13 short-conv + 5 SWA-256 + 6 global (4 KV × 128) | 256K | LFM Open License v1.0 | `LiquidAI/LFM3-1.7B-Base` (2026-10-26) |
| LiquidAI | `LiquidAI/LFM2.5-8B-A1B` | 2026-05-28 | 8.47B (1.5B active per card) | MoE 32 experts, 4 active; 18 conv + 6 attention (8 KV × 64) | 128K | LFM Open License v1.0 | `LiquidAI/LFM2.5-8B-A1B-Base` (2026-05-28) |
| LiquidAI | `LiquidAI/LFM2.5-2.6B` | 2026-07-28 | 2.70B | 22 conv + 8 attention | 131K | LFM | — |
| LiquidAI | `LiquidAI/LFM2.5-1.2B-Instruct` and `-Thinking` | 2026-01-06 and 2026-01-20 | 1.2B | 10 conv + 6 attention | 128K | LFM | — |
| nvidia | **`nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16`** | 2026-10-05 (card: "Hugging Face 10/23/2026") | 8.00B | Gemma-4-E4B | 64K | OpenMDW-1.1 | post-trained from `google/gemma-4-E4B-it` |
| nvidia | `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB` (Q4_K_M GGUF) | 2026-10-05 | — | same | 64K | OpenMDW-1.1 | — |
| nvidia | `nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16` and `-E2B-2GB` | 2026-11-18 | 5.12B | Gemma-4-E2B | — | OpenMDW-1.1 | from `gemma-4-E2B-it` |
| nvidia | `nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16` | 2026-03-07 (card "Release Date: 3/16/2026") | 3.97B | NemotronH: 21 Mamba2 + 4 attention (8 KV × 128) + 17 MLP | 262K | NVIDIA Nemotron Open Model License | pruned/distilled from Nemotron-Nano-9B-v2 |
| nvidia | `nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16` (research) | 2026-10-16 | 3.98B | looped nGPT, SWA + full | 256K | openmdw-1.1 | — |
| nvidia | `nvidia/Nemotron-Labs-Sigma-3B-instruct` and `-8B-instruct` (research) | 2026-10-05 | 3.83B | — | 8K (yarn ×16) | Nemotron open | — |
| ibm-granite | `ibm-granite/granite-4.2-3b` | 2026-08-07 (card "Release Date: August 25, 2026") | 3.66B | dense GQA, 40 layers, 8 KV × 64 | 128K (→512K) | apache-2.0 | (base repo not found under the obvious name) |
| ibm-granite | `ibm-granite/granite-4.2-8b` | 2026-08-07 | 8.79B | dense GQA, 40 layers, 8 KV × 128 | 128K | apache-2.0 | — |
| ibm-granite | `ibm-granite/granite-4.1-3b` and `-8b` | 2026-04-06 | 3.40B and 8.79B | dense | 128K | apache-2.0 | bases 2026-04-06 |
| ibm-granite | `ibm-granite/granite-swash-3b-a600m` | 2026-07-01 | ~3B (600M active) | MoE + SWA; no chat template; 8K | 8K | apache-2.0 | appears base-like |
| openbmb | `openbmb/MiniCPM5-2B` | 2026-09-06 | 2.52B | dense llama-style, 42 layers, 2 KV × 128 | 131K | apache-2.0 | `openbmb/MiniCPM5-2B-Base` (2026-08-27) |
| openbmb | `openbmb/MiniCPM5-1B` | 2026-05-21 | 1.08B | dense | 131K | apache-2.0 | SFT and Base variants |
| openbmb | `openbmb/MiniCPM5-15B-A2.5B` (optional tier) | 2026-11-18 | 15.00B (2.5B active) | MoE 160 routed experts, 16 active, + 1 shared | 512K | apache-2.0 | — |
| openbmb | `openbmb/MiniCPM-SALA` | 2026-02-11 | 9.48B | sparse + linear attention | 524K | apache-2.0 | — |
| Nanbeige | **`Nanbeige/Nanbeige4.3-3B`** | 2026-12-08 | 4.17B (3B non-embedding) | **Looped** Transformer: 22 layers × 2 loops, 8 KV × 128 | 512K | apache-2.0 | `Nanbeige/Nanbeige4.2-3B-Base` (2026-07-21) |
| Nanbeige | `Nanbeige/Nanbeige4.2-3B` and `4.1-3B` | 2026-07-21 and 2026-02-10 | ~4B | looped (4.2) | — | apache-2.0 | — |
| XHToken | `XHToken/Spark-X2.6-4B` | 2026-10-19 | 4.11B | 27 SWA-512 + 9 full (4 KV × 256) | 1M | apache-2.0 | `XHToken/Spark-X2.6-4B-Base` (2026-10-19) |
| XHToken | `XHToken/Spark-X2.6-1.7B` and `X2.5-4B/1.7B` | 2026-10-19 and 2026-08-24 | — | — | — | apache-2.0 | — |
| IFM | `IFM/K2-Horizon-3.7B` | 2026-09-01 | 5.06B (3.7B per card) | dense, 36 layers, 8 KV × 128, full attention | 512K | apache-2.0 | (not found under `-Base`) |
| IFM | `IFM/K2-Horizon-7B` and `-0.9B` | 2026-09-01 | 9.00B and 1.08B | dense | 512K and 131K | apache-2.0 | — |
| inclusionAI | `inclusionAI/Ling-3.0-tiny` | 2026-08-10 | 7.89B (1.3B active) | 3:1 KDA (linear) : MLA; MoE 128 experts, 8 active, + 1 shared | 131K (256K YaRN) | mit | `inclusionAI/Ling-3.0-tiny-base` (2026-08-11) |
| OVHaiLLM | `OVHaiLLM/Olala-v1.0-mini-7A1B` | 2026-10-30 | 6.77B (~1B active) | 29 Mamba-3 + 7 attention; MoE 256 experts, 6 active, + 1 shared | 32K | apache-2.0 | — |
| KRAFTON | `KRAFTON/Raon-1-nano` | 2026-10-29 | 3.53B (1.5B effective) | MLA (kv_lora 512) + Per-Layer Embeddings | 262K | apache-2.0 | — |
| ai21labs | `ai21labs/AI21-Jamba2-3B` | 2026-01-06 | 3.03B | Jamba (Mamba + attention) | 256K | apache-2.0 | — |
| microsoft | `microsoft/Aion-1.0-Instruct-2.3B` | 2026-11-18 | 2.29B | 21 SWA + 7 full | 32K | mit | — |
| allenai | `allenai/Olmo-Hybrid-Instruct-DPO-7B` | 2026-02-20 | 7.43B | 24 linear + 8 full | 32K | apache-2.0 | `allenai/Olmo-Hybrid-7B` (2026-01-28) |
| kakaocorp | `kakaocorp/kanana-2-3b-instruct` and `-1.3b-instruct` | 2026-07-24 | 3.51B and 1.29B | qwen3-style / SWA hybrid | 32K | Kanana Open License (restrictive) | — |
| EssentialAI | `EssentialAI/rnj-1.5-instruct` | 2026-04-22 | 8.31B | gemma3-style chunked + full | 163K | apache-2.0 | — |
| Zyphra | `Zyphra/ZAYA1-8B` | 2026-05-04 | 8.84B | hybrid MoE, 16 experts, top-1 | — | apache-2.0 | — |
| swiss-ai | `swiss-ai/Apertus-v1.1-4B-Instruct` | 2026-05-01 | 3.83B | dense | 4K | apache-2.0 | — |
| Cactus-Compute | `Cactus-Compute/needle3` | 2026-09-16 | tiny | NeedleForToolCalling | — | apache-2.0 | — |
| tiiuae | `tiiuae/Falcon-H1-Tiny-Tool-Calling-90M` and Falcon-H1-Tiny 90M–0.6B | 2026-01-12 | ≤0.6B | Mamba hybrid | — | falcon-llm-license | — |

Fine-tunes of Qwen3.5-4B published in 2026 show how widely that base is used. All are Apache-2.0 unless noted:
- `microsoft/FrogNano-4B-2609` (2026-09-17);
- `allenai/DR-Tulu2-4B` (2026-11-30);
- `allenai/tmax-4b` (2026-06-17);
- `h2oai/h2o-lightning-4b` (2026-10-02);
- `maritaca-ai/S5-nano`;
- `janhq/Jan-v3.5-4B` (2026-03-20, Qwen3 architecture).

Sources:
- the organisation listings `https://huggingface.co/api/models?author=<org>` for each org above;
- the model pages `https://huggingface.co/<repo>`;
- the configs `https://huggingface.co/<repo>/raw/main/config.json`.

---

## 2. Deep dive on the leading candidates

Memory estimates below are mine and are marked as such. KV cache per token (fp16) = 2 × (layers that keep KV) × KV heads × head_dim × 2 bytes. Sliding-window layers count only up to their window. On top of weights and KV, llama.cpp needs compute buffers, which I have not measured; budget about 0.3–0.8 GB for them.

### 2.1 Qwen/Qwen3.5-4B (Qwen, Alibaba)

**Repos:**
- `Qwen/Qwen3.5-4B` (instruct, created 2026-02-27T14:45);
- `Qwen/Qwen3.5-4B-Base` (created 2026-02-27T13:20).

**Release date:**
- HF createdAt is 2026-02-27.
- Secondary coverage says the small series was released on 2026-03-02 ([rits.shanghai.nyu.edu](https://rits.shanghai.nyu.edu/ai/qwen-3-5-small-models-9b-parameters-that-beat-120b/), [venturebeat](https://venturebeat.com/technology/alibabas-small-open-source-qwen3-5-9b-beats-openais-gpt-oss-120b-and-can-run)).

**Architecture:**
- `Qwen3_5ForConditionalGeneration`, a VLM with a vision encoder; it can be run text-only.
- Card layout: "8 × (3 × (Gated DeltaNet → FFN) → 1 × (Gated Attention → FFN))".
- Context: "262,144 natively and extensible up to 1,010,000 tokens".
- Trained with MTP.
- Tool parser: `qwen3_coder`.

**Benchmarks:**
- The model card, Thinking mode: BFCL-V4 50.3, TAU2-Bench 79.9 ("official setup except airline domain fixes"), IFEval 89.8, IFBench 59.2, AA-LCR 57.0, LongBench v2 50.0, MMLU-Pro 79.1.
- Third-party self-reports that include Qwen3.5-4B as a baseline:
  - NVIDIA Bolt card, BF16 → Q4_K_M:
    - BFCL-v3 70.95 → 70.56;
    - When2Call multi-turn 37.85 → 42.88;
    - ToolSandbox 69.54 → 74.51;
    - **Tau2 75.06 → 61.74**;
    - IFBench 58.91 → 66.67;
    - RULER 64K 95.15 → 95.37;
    - LongBench v2 (48K) 59.93 → 58.28;
    - RelyToolBench 43.35 → 38.34.
    - Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
  - LFM3 card: BFCL V4 55.12, ToolSandbox 75.40, MCP-Atlas 41.37, τ³ avg 65.98, IFEval 92.52, IFBench 38.16, AA-LCR 52.67, RULER 128K 84.63. Source: https://huggingface.co/LiquidAI/LFM3-1.7B
  - K2-Horizon card: BFCL v4 55.7, tau3-Banking 6.8, Terminal-Bench 2.1 25.8. Source: https://huggingface.co/IFM/K2-Horizon-3.7B
  - Dory card: IFBench 53.83, AA-LCR 64.7, τ³ Banking 5.03. Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16
  - Olala card: IFBench 49.7, BFCL V3 67.8. Source: https://huggingface.co/OVHaiLLM/Olala-v1.0-mini-7A1B

**Memory (my estimate):**
- Weights: Q4_K_M 2.74 GB, IQ4_XS 2.48 GB, Q8_0 4.48 GB, per `unsloth/Qwen3.5-4B-GGUF`. Qwen publishes no official GGUF repo under `Qwen/`.
- KV: 8 × 4 × 256 × 4 B ≈ 32 KB per token, so about 0.26 GB at 8k and 1.05 GB at 32k (fp16). The DeltaNet state is a small fixed size.
- **Total at 32k ≈ 3.8 GB**, which fits a 6 GB GPU.
- On an 8 GB laptop it fits with q8 KV. The optional vision projector (mmproj) is 0.68 GB.

**Why it is interesting:**
- Apache-2.0.
- Small KV through the hybrid linear attention.
- Strong Tau2.
- Mature support in llama.cpp, Ollama and MLX.
- Base model available.
- Largest fine-tuning ecosystem.

**Weaknesses:**
- BFCL v4 and IFBench are below LFM3, MiniCPM5-2B and K2-Horizon in their own tables.
- When2Call (deciding when to call a tool) is weak in NVIDIA's table.
- Tau2 is sensitive to quantisation in NVIDIA's table.

### 2.2 Nanbeige/Nanbeige4.3-3B (Nanbeige LLM Lab)

**Repos:**
- `Nanbeige/Nanbeige4.3-3B` (created 2026-12-08T01:40);
- `Nanbeige/Nanbeige4.3-3B-GGUF` (2026-12-08);
- base model of the line: `Nanbeige/Nanbeige4.2-3B-Base` (2026-07-21).

**Architecture:**
- The card: "featuring a Looped Transformer architecture with only **3B non-embedding parameters**".
- Config: `NanbeigeForCausalLM`, 22 layers, `num_loops: 2`, 48 heads, 8 KV heads, head_dim 128, hidden 3072, vocab 166,144, max_position 524,288.
- Needs `trust_remote_code`.

**Training:**
- On-policy distillation from Nanbeige4.3-33B between SFT and RL.
- The card says it upsamples "failure-recovery cases (tool errors and repetition loops)".
- Recommended settings: `preserve_thinking=True` "for multi-turn tool use"; `tool_call_format="xml"` recommended, and JSON is supported.

**Benchmarks:**
- Card, Thinking mode. Columns are Nanbeige4.3-3B | LFM3-1.7B | MiniCPM5-2B | Spark-X2.6-4B | Qwen3.5-9B | MiniCPM5-15B-A2.5B:

  | Benchmark | Nanbeige4.3-3B | LFM3-1.7B | MiniCPM5-2B | Spark-X2.6-4B | Qwen3.5-9B | MiniCPM5-15B-A2.5B |
  |---|---|---|---|---|---|---|
  | Toolathlon-verified | 64.80 | 1.85 | 4.63 | 30.60 | 26.85 | 25.22 |
  | Claw-Eval | 71.97 | 45.86 | 30.57 | 60.51 | 47.10 | 54.14 |
  | EnterpriseOps-Gym | 43.20 | 19.57 | 14.95 | 34.36 | 27.73 | 31.12 |
  | WorkspaceBench Lite | 58.17 | 24.09 | 22.16 | 34.14 | 38.66 | 28.75 |
  | SpreadsheetBench v2 | 19.70 | 0.00 | 1.87 | 10.59 | 0.93 | 9.66 |
  | AA-LCR | 79.12 | 52.83 | 59.44 | 67.30 | 70.28 | 72.25 |
  | Terminal-Bench 2.1 | 68.57 | 12.92 | 12.36 | 65.17 | 29.20 | 50.20 |

- Non-thinking mode: WorkspaceBench Lite 50.41, SpreadsheetBench v2 11.84.
- **Treat these with caution:**
  - They are all self-reported.
  - A 3B model scoring 68.6 on Terminal-Bench 2.1 is extraordinary.
  - No independent BFCL, Tau2 or IFEval numbers are on the card.

**Independent signal (secondary only):**
- A search snippet of an Artificial Analysis article dated 2026-12-09 says Nanbeige4.3-3B "is the highest-scoring open weights model under 20B total parameters", with Intelligence Index 15. I could not open the page because `artificialanalysis.ai` is unreachable from here.
- A MindStudio hands-on test (vLLM) reported "mixed results" (search snippet).
- URLs:
  - https://artificialanalysis.ai/articles/nanbeige4-3-3b-is-the-highest-scoring-open-weights-model-under-20b-total-parameters
  - https://www.mindstudio.ai/blog/nanbeige4-3-3b-looped-model/

**Runtime support:**
- The GGUF card says "Requires **`llama.cpp >= v0.4.0`** (with `nanbeige` architecture support)".
- The official Q4_K_M was trained with "QAD + Online RL-QAT under quantized KV cache (`q5_1 / q5_1`)".
- A secondary source says the 4.2 GGUF needed an authors' `nanbeige42` branch of llama.cpp.
- Upstream llama.cpp support for 4.3 is **UNVERIFIED**.

**Memory (my estimate):**
- Weights: Q4_K_M 2.79 GB (`Nanbeige/Nanbeige4.3-3B-GGUF` tree).
- KV with one cache per physical layer: 22 × 8 × 128 × 4 B ≈ 90 KB per token, so 2.9 GB at 32k in fp16, or about 1.0 GB at q5_1.
- If each loop keeps its own KV, those figures double. That is my **UNVERIFIED** assumption.
- At 32k with q5_1 KV it fits 6 GB in either case. At 32k with fp16 KV it fits only if the cache is shared across loops.

**Why it is interesting:**
- Best self-reported office, spreadsheet and agentic results at 3B.
- Apache-2.0.
- 512K context.
- Its recipe targets error recovery.

**Risks:**
- A brand-new, non-standard architecture: custom runtime work for a Rust or llama.cpp stack.
- Benchmark claims not yet replicated.
- Its 4.3 line has no 4.3 base model; the base is 4.2-3B-Base.

### 2.3 LiquidAI/LFM3-1.7B (Liquid AI)

**Repos:**
- `LiquidAI/LFM3-1.7B` (2026-10-23);
- `LiquidAI/LFM3-1.7B-Base` (2026-10-26);
- `LiquidAI/LFM3-1.7B-GGUF` (2026-10-24).
- Secondary coverage dated 2026-10-27: https://www.marktechpost.com/2026/10/27/liquid-ai-lfm3-open-weight-2b-multimodal-models/

**Architecture:**
- 24 layers: 13 gated short convolutions, 5 sliding-window attention layers (window 256) and 6 global attention layers.
- 4 KV heads × 128.
- 256K context.
- The card: "at 4-bit precision, it takes about 1 GB of memory".
- Tool calls use the XML form `<tool_call><function=...>`.
- Supports deferred tool search (`defer_loading`).

**Benchmarks (card, vLLM BF16).** Columns are LFM3-1.7B / Qwen3.5-4B / Qwen3.5-9B / Gemma 4 E4B:

| Benchmark | LFM3-1.7B | Qwen3.5-4B | Qwen3.5-9B | Gemma 4 E4B |
|---|---|---|---|---|
| BFCL V4 | 71.39 | 55.12 | 62.83 | 48.25 |
| ToolSandbox | 80.36 | 75.40 | 76.41 | 69.27 |
| MCP-Atlas | 32.57 | 41.37 | 42.67 | 6.19 |
| τ³-bench avg | 68.01 | 65.98 | 67.11 | 33.53 |
| IFEval | 96.66 | 92.52 | 92.08 | 90.02 |
| IFBench | 73.03 | 38.16 | — | 44.56 |
| AA-LCR | 52.83 | 52.67 | 62.00 | — |
| RULER 128K | 65.56 | 84.63 | 87.11 | 18.82 |

Note: in Nanbeige's table LFM3-1.7B scores near zero on long-horizon office tasks (Toolathlon 1.85). It does well on single-call and short multi-turn tool use, not on long agent loops.

**Memory:**
- Weights: Q4_K_M 1.10 GB; QAD-Q4_0 1.05 GB; Q8_0 1.85 GB.
- KV (my estimate): 6 global layers × 4 × 128 × 4 B ≈ 12 KB per token, so about 0.4 GB at 32k, plus a negligible SWA and conv state.
- **Total about 1.6 GB at 32k.** It runs comfortably on any target, including 8 GB laptops, and even at BF16 (3.47 GB).

**Licence:** "LFM Open License v1.0". Verbatim clauses are in §4. Commercial use is not licensed above US$10M annual revenue.

### 2.4 nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B (NVIDIA, built on Gemma 4 E4B)

**Repos:**
- `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16` (created 2026-10-05);
- `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB`, which holds `Nemotron-3.5-Bolt-E4B-Q4_K_M.gguf` at 6.18 GB plus an mmproj of 0.99 GB;
- E2B variants `-E2B-BF16` and `-E2B-2GB` (Q4_K_M 4.09 GB), created 2026-11-18.

**From the card:**
- "further improves multi-turn tool use, instruction following, and input grounding for fast local voice/device assistants".
- "The model underwent multi-environment reinforcement learning using GRPO ... across instruction following, multi-step tool use, multi-turn conversations, and structured output environments".
- Context "up to 64K tokens".
- `enable_thinking` and a runtime thinking budget.
- Governing terms: "Use of this model is governed by the OpenMDW License Agreement, version 1.1 ... This model has been post-trained on the Google Gemma 4 model, and use of the Google Gemma 4 model is governed by Apache License, Version 2.0".

**Benchmarks (card).** Values are BF16 → Q4_K_M, with Gemma 4 E4B BF16 for comparison:

| Benchmark | Bolt BF16 → Q4_K_M | Gemma 4 E4B BF16 |
|---|---|---|
| BFCL-v3 | 68.51 → 67.31 | 66.39 |
| When2Call Multi-Turn | 63.36 → 60.50 | 62.90 |
| ToolSandbox | 68.77 → 74.13 | — |
| Tau2-Bench | 55.10 → 52.32 | 38.50 |
| IHEval | 84.79 → 82.40 | — |
| AgentIF | 25.81 → 22.95 | — |
| IFBench | 63.79 → 64.00 | 42.84 |
| InverseIFEval | 46.84 → 45.26 | — |
| RULER 64K | 86.99 → 85.76 | — |
| LongBench v2 (48K) | 50.50 → 48.67 | — |
| RelyToolBench | 63.16 → 69.29 | — |
| MultiChallenge | 53.10 → 55.60 | — |

**Memory:**
- The Q4_K_M file is 6.18 GB because the Per-Layer-Embedding tables are large. Gemma's card says: "These embedding tables are large but are only used for quick lookups".
- I did not verify how NVIDIA counts "4GB". Presumably the PLE tables stay in system RAM or are memory-mapped, which is UNVERIFIED.
- KV estimate: about 16 KB per token (4 non-shared global layers × 2 KV × 512 global head_dim), so about 0.5 GB at 32k.
- It is a good fit for laptops with 16 GB shared RAM. On a 6 GB GPU it depends on the runtime keeping PLE tables off the GPU.

### 2.5 Other notable default-tier candidates

**`openbmb/MiniCPM5-2B`** (2026-09-06; base 2026-08-27; Apache-2.0)
- Card: IFBench 66.3, IFEval 86.7, Multi-IF 71.8, MMLU-Pro 70.8, AA-LCR 59.0, LongBench v2 43.7, τ²-Telecom 97.1, τ³-Banking 20.8, BFCL v4 66.6.
- LFM3's table gives it BFCL V4 62.65, τ³ 69.44 and RULER 128K 37.96.
- Secondary: Artificial Analysis article dated 2026-09-07, "openbmb-releases-minicpm5-2b".
- Memory: Q4_K_M 1.56 GB. KV is 42 × 2 × 128 × 4 B ≈ 43 KB per token, so 1.4 GB at 32k.
- Source: https://huggingface.co/openbmb/MiniCPM5-2B

**`ibm-granite/granite-4.2-3b`** (2026-08-07; Apache-2.0)
- Card: τ³-bench 50.99, BFCL v4 52.41, IFBench 74.33, RULER 64K 67.52, RULER 128K 55.30, MMLU-Pro 67.84.
- 8B: τ³ 66.34, BFCL v4 52.39, IFBench 79.33, RULER 128K 71.41.
- Dense attention: 80 KB per token for 3B (2.6 GB at 32k fp16) and 160 KB per token for 8B.
- Official GGUF: 3B Q4_K_M is 2.24 GB; 8B Q4_K_M is 5.35 GB.
- Source: https://huggingface.co/ibm-granite/granite-4.2-3b

**`XHToken/Spark-X2.6-4B`** (2026-10-19; Apache-2.0)
- Benchmarks on its own card are images only. Its numbers in the Nanbeige table are given above in §2.2.
- Three reasoning levels: none, low and high.
- KV: 9 full × 4 × 256 × 4 B ≈ 36 KB per token, so 1.2 GB at 32k.
- Official Q4_K_M: 3.54 GB.
- The card reports Transformers incompatibilities: version 5.0.0 produced "repeated the same token".
- Org identity: UNVERIFIED. The card uses "SparkLLM" branding.
- Source: https://huggingface.co/XHToken/Spark-X2.6-4B

**`IFM/K2-Horizon-3.7B`** (2026-09-01; Apache-2.0)
- Card: BFCL v4 64.6 (Qwen3.5-4B 55.7, Granite 4.2-3B 50.8, Nemotron 3 Nano-4B 36.8); tau3-Banking 17.7; IFEval 83.6; IFBench 47.7; Terminal-Bench 2.1 39.7; SWE-bench Verified 65.6.
- Pretrained on 22.9T tokens with staged context extension to 512K.
- Dense full attention: 36 × 8 × 128 × 4 B ≈ 147 KB per token, so 4.8 GB at 32k fp16. **This fails the 32k-in-6 GB budget unless KV is quantised to 4 bits.**
- Q4_K_M GGUF: 3.16 GB.
- Source: https://huggingface.co/IFM/K2-Horizon-3.7B

**`nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16`** (2026-03-07; card "Release Date: 3/16/2026")
- Card: BFCL v3 61.1, IFEval-Prompt 82.8, IFBench-Prompt 43.2, RULER (128k) 91.1, Tau2 airline / retail / telecom 28.0 / 34.8 / 24.9.
- Mamba2 hybrid with only 4 attention layers: about 16 KB per token of KV plus a fixed state of about 80 MB.
- Q4_K_M: 2.84 GB.
- Strong at long context, weak at agentic tasks.
- Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16

**`google/gemma-4-E4B-it` and `gemma-4-E2B-it`** (2026-03-02; Apache-2.0)
- Card:
  - Tau2 (average of 3): 42.2% (E4B) and 24.5% (E2B);
  - MRCR v2 8-needle 128k: 25.4% and 19.1%;
  - MMLU Pro: 69.4% and 60.0%.
- Official QAT GGUFs: `gemma-4-E4B-it-qat-q4_0-gguf` (5.15 GB) and `gemma-4-E2B-it-qat-q4_0-gguf` (3.35 GB).
- Weak on tool use as shipped. NVIDIA's Bolt post-training shows what further training can add.
- Source: https://huggingface.co/google/gemma-4-E4B-it

### 2.6 MoE models with about 1B active parameters

**`LiquidAI/LFM2.5-8B-A1B`** (2026-05-28)
- Card: "8.3B total / 1.5B active".
- Benchmarks vs Qwen3.5-4B in the same table:

  | Benchmark | LFM2.5-8B-A1B | Qwen3.5-4B |
  |---|---|---|
  | BFCLv3 | 64.79 | 71.06 |
  | BFCLv4 | 49.73 | 54.01 |
  | Tau² Telecom | 88.07 | 87.72 |
  | Tau² Retail | 39.82 | 71.93 |

  Also: IFEval 91.84, IFBench 56.47.
- KV: 6 × 8 × 64 × 4 B ≈ 12 KB per token.
- GGUF: Q4_0 4.84 GB; Q4_K_M 5.16 GB. Tight on 6 GB; fast on laptop CPUs.
- Licence: LFM.

**`inclusionAI/Ling-3.0-tiny`** (2026-08-10; base 2026-08-11; MIT)
- Card: "**7.9B** total parameters and only **1.3B** activated parameters per token", using "3 Kimi Delta Attention layers followed by 1 Multi-Head Latent Attention layer per 4-layer block".
- Olala's table measures it at IFBench 57.3, Multi-IF 75.2, BFCL V3 68.3.
- KV estimate: 6 MLA layers × (512 + 64) × 2 B ≈ 7 KB per token.
- Official Q4_K_M GGUF: 4.82 GB.
- KDA support in llama.cpp: UNVERIFIED.

**`OVHaiLLM/Olala-v1.0-mini-7A1B`** (2026-10-30; Apache-2.0)
- "6.8B total, about 1B active", Mamba-3 hybrid. Card: "32K tokens ... A 128K-context version is coming soon".
- Card: IFBench 57.7, Multi-IF 71.2, BFCL V3 59.6.
- Official GGUF starts at q5_k_m, which is 5.99 GB.

---

## 3. Memory fit at a glance

These are my estimates: weights from listed GGUF file sizes, KV from config arithmetic (fp16 unless noted). Compute buffers are excluded.

| Model | Q4 file | KV per token | Weights + KV at 8k | Weights + KV at 32k | 6 GB GPU at 32k? | 8 GB laptop? |
|---|---|---|---|---|---|---|
| Qwen3.5-4B | 2.74 GB (Q4_K_M) | ~32 KB | ~3.0 GB | ~3.8 GB | yes | yes |
| Qwen3.5-2B | — (not checked) | ~12 KB | — | — | yes | yes |
| Qwen3.5-9B | 5.68 GB (Q4_K_M); 5.17 GB (IQ4_XS) | ~32 KB | ~5.9 GB | ~6.7 GB | no; marginal with IQ4_XS and q8 KV | no |
| Nanbeige4.3-3B | 2.79 GB | ~90 KB (×2 if per-loop, UNVERIFIED) | 3.5–4.3 GB | 5.7–8.7 GB; 3.8–4.8 GB with q5_1 KV | yes with quantised KV | yes with quantised KV |
| LFM3-1.7B | 1.10 GB | ~12 KB | ~1.2 GB | ~1.5 GB | yes | yes |
| LFM2.5-8B-A1B | 4.84–5.16 GB | ~12 KB | ~5.1–5.3 GB | ~5.2–5.6 GB | tight | 16 GB laptops |
| Bolt-E4B / Gemma-4-E4B | 6.18 / 5.15 GB (incl. PLE) | ~16 KB | depends on PLE placement | — | only if PLE stays in RAM (UNVERIFIED) | 16 GB laptops |
| Gemma-4-E2B (QAT) | 3.35 GB | ~6 KB | ~3.4 GB | ~3.6 GB | yes | yes |
| MiniCPM5-2B | 1.56 GB | ~43 KB | ~1.9 GB | ~3.0 GB | yes | yes |
| Granite-4.2-3B | 2.24 GB | ~80 KB | ~2.9 GB | ~4.9 GB | yes, tight; q8 KV recommended | yes with q8 KV |
| Spark-X2.6-4B | 3.54 GB | ~36 KB | ~3.9 GB | ~4.7 GB | yes | yes |
| K2-Horizon-3.7B | 3.16 GB | ~147 KB | ~4.4 GB | ~8.0 GB | 8k only | 8k only |
| Nemotron-3-Nano-4B | 2.84 GB | ~16 KB | ~3.0 GB | ~3.4 GB | yes | yes |
| Ling-3.0-tiny | 4.82 GB | ~7 KB | ~4.9 GB | ~5.0 GB | tight | 16 GB laptops |
| Raon-1-nano | 2.08 GB | ~28 KB (MLA) | ~2.3 GB | ~3.0 GB | yes | yes |

Sources for the file sizes:
- `https://huggingface.co/api/models/unsloth/Qwen3.5-4B-GGUF/tree/main`
- `.../unsloth/Qwen3.5-9B-GGUF/...`
- `.../Nanbeige/Nanbeige4.3-3B-GGUF/...`
- `.../LiquidAI/LFM3-1.7B-GGUF/...`
- `.../LiquidAI/LFM2.5-8B-A1B-GGUF/...`
- `.../nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB/...`
- `.../google/gemma-4-E4B-it-qat-q4_0-gguf/...`
- `.../google/gemma-4-E2B-it-qat-q4_0-gguf/...`
- `.../openbmb/MiniCPM5-2B-GGUF/...`
- `.../ibm-granite/granite-4.2-3b-GGUF/...`
- `.../XHToken/Spark-X2.6-4B-GGUF/...`
- `.../IFM/K2-Horizon-3.7B-GGUF/...`
- `.../nvidia/NVIDIA-Nemotron-3-Nano-4B-GGUF/...`
- `.../inclusionAI/Ling-3.0-tiny-GGUF/...`
- `.../KRAFTON/Raon-1-nano-gguf/...`

Saved copies are under `raw/trees/`.

---

## 4. Licences (verbatim where I could read the text)

**Apache-2.0**
- Used by Qwen3.5, Gemma 4, Granite, MiniCPM5, Nanbeige, Spark-X, K2-Horizon, Olala, Raon and Jamba2.
- From `https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE`, §2: "Grant of Copyright License. Subject to the terms and conditions of this License, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, ..."
- Gemma 4:
  - The card front matter says `license: apache-2.0` with `license_link: https://ai.google.dev/gemma/docs/gemma_4_license`.
  - The card body: "License: Apache 2.0".
  - Google's open-source blog post is titled "Gemma 4: Expanding the Gemmaverse with Apache 2.0" (https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html). Press dated 2026-04-02 says Gemma 4 is "the first in the Gemmaverse to be released under the OSI-approved Apache 2.0 license". I read this via search snippets; ai.google.dev was unreachable.

**LFM Open License v1.0** (`LiquidAI/LFM3-1.7B/raw/main/LICENSE`; identical for LFM2.5-8B-A1B)
- "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."
- "5. Commercial Use Limitation. (a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold. (b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement."
- "7. Trademarks. This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except for the reasonable and customary use in describing the origin of the Work..."

**OpenMDW-1.1** (NVIDIA Bolt and Dory)
- Text from https://raw.githubusercontent.com/OpenMDW/OpenMDW/main/1.1/LICENSE.OpenMDW-1.1, which the Bolt card links.
- "permission is hereby granted, free of charge, to deal in the Model Materials without restriction, including under all copyright, patent, database, and trade secret rights included or embodied therein."
- "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution."
- "If you file, maintain, or voluntarily participate in a lawsuit against any person or entity asserting that the Model Materials directly or indirectly infringe any patent or copyright, then all rights and grants made to you hereunder are terminated..."
- "This agreement does not impose any restrictions or obligations with respect to any use, modification, or sharing of any outputs generated by using the Model Materials."

**NVIDIA Nemotron Open Model License** (Nemotron-3-Nano-4B; Nemotron-Labs-Sigma)
- The card says "Governing Terms: Use of this model is governed by the NVIDIA Nemotron Open Model License".
- The `LICENSE` file in the repo is 0 bytes, and nvidia.com was unreachable.
- A search snippet of the licence text says "Works are commercially usable." It also mentions a conditional NOTICE-file attribution requirement.
- **UNVERIFIED; the full text needs review.** Index entry: https://scancode-licensedb.aboutcode.org/nemotron-open-model-2025-12-15.html

**MIT** (Ling-3.0-tiny, Aion): from cardData only. I did not read the licence text.

**Kanana Open License** (kakaocorp; `kanana-2-3b-instruct/raw/main/LICENSE`). **Excluded for our use.**
- §3.1(v): "clearly display the phrase **\"Powered by Kanana\"** on related websites, user interfaces ..."
- §4.1: "you must obtain a separate commercial license ... (iii) Offering or (re)selling to third parties Kanana Materials or any Derivative Works embedded in on-device domains."

**Non-commercial licences (excluded):**
- `CohereLabs/tiny-aya-global`: cc-by-nc-4.0, gated.
- `facebook/MobileLLM-R2-2.5B`: fair-noncommercial-research-license, gated.
- `black-forest-labs/flung-8b`: cc-by-nc-4.0.
- webAI TwIL models: non-commercial.

---

## 5. Orgs with nothing qualifying in 2026

Each entry gives the reason and is checked against the API listing.

**Only large 2026 models:**
- deepseek-ai: V4 and V4.1 Flash/Pro. `DeepSeek-OCR-2` (3.39B, 2026-01-27) is OCR only.
- zai-org: GLM-5.x; `GLM-4.7-Flash` is 31B (2026-01-19). THUDM is empty.
- moonshotai: Kimi K2.5–K3.1.
- MiniMaxAI: M2.5 to M3.1-Flash.
- stepfun-ai: Step-3.5/3.7 Flash. `Step3-VL-10B` is a VLM.
- XiaomiMiMo: V2.5/2.6. `MiMo-V2.6-Distill-Qwen-9B` (2026-09-21) is a Qwen distill.
- baidu: ERNIE 5.5 Flash and OCR models.
- LGAI-EXAONE: EXAONE-4.5-33B and K-EXAONE.
- Motif-Technologies: 314B. skt: 691B. sarvamai: 30B and 105B.
- ServiceNow-AI: SuperApriel-15B.
- meta-models: `Muse-Glimmer-30B` (2026-08-09).
- thinkingmachines: `Inkling-2-Mini` (26.39B).
- poolside: Laguna-XS (33B).
- KRAFTON: `Raon-1-mini` (28.78B). Raon-1-nano is listed above.

**Small 2026 releases that do not fit our use:**
- mistralai: `Shieldstral-1.0-3B` is a guard model and `Voxtral-Mini-4B` is speech. Ministral-3 3B/8B were created 2025-10-31.
- microsoft: no Phi small model in 2026. `Aion-1.0-Instruct-2.3B` scores weakly (IFBench 32.0, MMLU-Pro 33.35). FrogNano is a Qwen3.5-4B derivative.
- Snowflake: Arctic-AWM 4B/8B (2026-02-08) are RL environment models.
- Salesforce: ST-Evidence 3B/7B; no new xLAM.
- arcee-ai: Trinity-Nano-Preview was created 2025-12-01.

**No 2026 LLM at all:**
- meta-llama (latest 2025-04-28);
- katanemo (2025-12-04);
- OpenGVLab;
- naver-hyperclovax (2025-12-23);
- nomic-ai;
- HuggingFaceTB (no new SmolLM; only fine-tunes and a 100M model);
- openai (only the `privacy-filter` 1.4B token classifier, 2026-04-17);
- tencent-hunyuan, xai-org, 01-ai, LLM360, upstage (TinySolar only), rednote-hilab (base only).

---

## 6. Caveats on benchmark comparability

The same model gets very different scores depending on who measured it. For Qwen3.5-4B:

| Benchmark | Qwen's card | Other cards |
|---|---|---|
| BFCL v4 | 50.3 | 54.0 (LFM2.5 card), 55.1 (LFM3 card), 55.7 (K2-Horizon card) |
| IFBench | 59.2 | 58.9 (NVIDIA BF16), 66.7 (NVIDIA Q4_K_M), 53.8 (Dory card), 49.7 (Olala card), 38.2 (LFM3 card) |
| Tau2 | 79.9 | 75.1 (NVIDIA BF16), 61.7 (NVIDIA Q4_K_M) |

Vendors' harnesses, thinking modes and prompt templates differ.

**Recommendation for the next step:** before choosing, run one in-house harness at the quantisation we will actually ship (for example Q4_K_M with q8 KV). It should cover BFCL v4 multi-turn, τ²/τ³ telecom and retail, When2Call, IFBench and RULER 32k. Shortlist:
- Qwen3.5-4B;
- Nanbeige4.3-3B, once the runtime is confirmed;
- LFM3-1.7B, if the licence is acceptable;
- Bolt-E4B;
- MiniCPM5-2B;
- Granite-4.2-3B.

---

## 7. 2025 comparison baselines (not candidates)

Dates are HF createdAt:
- `Qwen/Qwen3-4B-Instruct-2507` (2025-08-05);
- `HuggingFaceTB/SmolLM3-3B` (2025-07-08);
- `ibm-granite/granite-4.0-h-micro` and `-h-tiny` (2025-09-16);
- `LiquidAI/LFM2-8B-A1B` (2025-10-07);
- `openai/gpt-oss-20b` (2025-08-04, 20.9B);
- `nvidia/NVIDIA-Nemotron-Nano-9B-v2` (2025-08-12);
- `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B` (2025-12-04);
- `tiiuae/Falcon-H1R-7B` (2025-10-29);
- `google/gemma-3n-E4B-it` (2025-06-03);
- `microsoft/Phi-4-mini-instruct` (2025-02-19);
- `meta-llama/Llama-3.2-3B-Instruct` (2024-09-18);
- `LGAI-EXAONE/EXAONE-4.0-1.2B` (2025-07-11);
- `katanemo/Arch-Function-3B` (2024-09-24);
- `Salesforce/xLAM-2-3b-fc-r` (2025-03-27);
- `google/functiongemma-270m-it` (2025-10-08);
- `Youtu-LLM-2B` (2025-12-31; org not re-checked);
- `mistralai/Ministral-3-3B/8B-Instruct-2512` (2025-10-31);
- `arcee-ai/Trinity-Nano-Preview` (2025-12-01).
