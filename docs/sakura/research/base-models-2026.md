# Base model for the in-app assistant: 2026 decision

Date: 2026-12-15. Author: decision lead.

Inputs:
- Four scout sweeps, the finalist selection, eight deep dives and the fact-check, all in `research/models2026/`. Where the fact-check corrects a dive, the fact-check wins.
- My own check of the one important model the fact-check said was missed: `inclusionAI/Ling-3.0-tiny` (§6).

Nothing was downloaded beyond metadata and text files, nothing was run, and nothing in the repository was touched.

**Hardware rule from the owner:** "the default should be like 6 gb vram or laptops".
- **Default tier:** a 6 GB GPU must hold weights, KV/state and buffers in about 5-5.5 GB at 8k context or more (ideally 32k). The model must also be usable on an ordinary laptop with no discrete GPU (8-16 GB RAM, including Apple Silicon).
- **Optional larger tier:** 8-12+ GB VRAM, or 16-32 GB RAM.

**Evidence tags:**

| Tag | Meaning |
|---|---|
| [V] | The vendor, on its own card |
| [N] | NVIDIA's single NeMo-Gym table on the Bolt card. It is competitor-run, but it is the only harness that covers several families. |
| [L] | Liquid's LFM3 card harness (competitor-run) |
| [Nb] | Nanbeige card (competitor-run) |
| [M5] | MiniCPM5 card (competitor-run) |
| [AA] | Artificial Analysis, read via the cards that quote it or via search snippets |
| [M] | A measurement by a third party |
| [E] | My arithmetic, or the deep dives' estimates |
| [U] | Unverified |

GiB = 2^30 bytes, GB = 10^9 bytes.

---

## 1. Decision

| Role | Model to fine-tune | Score /100 | One-line reason |
|---|---|---|---|
| **DEFAULT** (6 GB VRAM or an ordinary laptop) | **`Qwen/Qwen3.5-4B`**. Start from the instruct checkpoint; run `Qwen/Qwen3.5-4B-Base` as the A/B arm. | **82** | Best multi-turn tool and long-context results of anything that fits 6 GB. Its 32k context fits even at Q6_K (≈4.8 GiB). Plain Apache-2.0 licence file. Largest fine-tuning ecosystem. |
| **OPTIONAL LARGER TIER** (8-12+ GB VRAM, 16 GB+ Mac) | **`Qwen/Qwen3.5-9B`**. Train from `Qwen/Qwen3.5-9B-Base` or the instruct checkpoint, and use it as the teacher for the 4B. | 75 (86 when fit is scored against the larger tier) | Same architecture, tokenizer, chat template, tool parser and KV geometry as the default. It adds no runtime work, distils straight into the 4B, and improves single-call accuracy, abstention, knowledge and long context. |
| **RUNNER-UP** for the default | **`openbmb/MiniCPM5-2B`** (train from `-SFT` or the final checkpoint). Its larger-tier and teacher sibling is `openbmb/MiniCPM5-15B-A2.5B`. | 74 | Apache-2.0. Fits 6 GB at 32k even at Q8_0. Best fit for GPU-less laptops among the clean licences. A plain Llama architecture, so it is the easiest pure-Rust path. All training stages and agent data are published. Its tool lead is mostly self-reported. |

**This is a 2026 recommendation.** All three models were released in 2026; no 2023-2025 model is needed.

**Decision rule before committing training compute:**
1. Run the in-house tool harness on the exact shipped GGUF, through the Rust/llama.cpp runtime, using the app's real tool schemas.
2. Compare Qwen3.5-4B at Q5_K_M against MiniCPM5-2B at Q8_0 and Bolt-E4B at Q4_K_M. Cover single, parallel and multi-turn calls, restraint and clarification, error recovery and long tool outputs. Run every model in both thinking and non-thinking mode.
3. Keep Qwen3.5-4B unless MiniCPM5-2B comes within about 3 points on multi-turn task completion and beats it on restraint. Switch to the MiniCPM lane if both hold, or if GPU-less laptops dominate the installed base.

Vendor tables cannot settle this. The same model's IFBench reads 38.16 to 66.67 depending on whose table you read (fact-check).

---

## 2. Comparison table (all finalists, plus the missed model I checked)

**Release dates** are the Hugging Face `createdAt`, with the public announcement where it differs.

**Memory** is GiB or GB for Q4_K_M fully offloaded, with f16 KV, unless noted. GPU columns assume llama.cpp.

**Tool-score sources** use the tags above. NVIDIA's single harness [N] is the only like-for-like comparison, and it covers only the first three rows.

| Model (instruct repo / trainable base) | Released | Total / active params | Context | Licence | Tool-calling scores (key) | Memory @8k | Memory @32k | Fits 6 GB VRAM? | CPU-only laptop speed (decode) |
|---|---|---|---|---|---|---|---|---|---|
| **Qwen3.5-4B** `Qwen/Qwen3.5-4B` / `Qwen/Qwen3.5-4B-Base` | 2026-02-27 (both); announced 2026-03-02 | 4.66B total incl. vision and MTP (4.21B text LM) / dense | 262,144 native (YaRN to 1.01M) | Apache-2.0 (LICENSE file, "Copyright 2026 Alibaba Cloud") | Tau2 75.06 BF16 / 61.74 Q4 [N]. BFCL-v3 70.95 [N]. ToolSandbox 69.54 [N]. When2Call-MT 37.85 [N]. RelyToolBench 43.35 [N]. BFCL-V4 50.3 [V]. AA τ²-Telecom 92.1, τ³-Banking 6.8 [AA via M5 card]. SynthDCB 34.67 [community]. | 3.35 GiB (unsloth Q4_K_M); 4.08 at Q6_K [E] | 4.10 GiB; 4.48 at Q5_K_M; 4.83 at Q6_K [E; fact-check: ≈4.2-4.4 GB] | **Yes, 32k even at Q6_K.** 128k only with Q4 weights and q8/q4 KV. | 6-10 tok/s DDR4, 10-18 DDR5 [E]. Apple M1 8 GB MLX 21.6 [secondary]. CPU prefill 50-200 tok/s [E]. |
| **Gemma 4 E4B** `google/gemma-4-E4B-it` / `google/gemma-4-E4B` | 2026-03-02; public 2026-04-02 | 8.0B total incl. 2.82B PLE lookup table / ≈4.5B effective | 131,072 (quality collapses past 64K) | Apache-2.0 per card and Google blog. Licence page unreachable here; no LICENSE file. | Tau2 38.50 [N] / 42.2 [V]. BFCL-v3 66.39 [N]. When2Call-MT 62.90 [N]. RelyToolBench 61.60 [N]. AA τ²-Telecom 20.8. MCP-Atlas 6.19 [L]. SynthDCB 7.60. | ≈3.86 GiB VRAM [E] + ≈2.8 GB host RAM for PLE | 4.24 GiB VRAM [M, same-architecture twin, llama.cpp #33631] + ≈2.8 GB host | **Yes, 32k**, only because llama.cpp keeps PLE in host RAM | M4 Pro CPU 65.2 tok/s [M, #31356]. Lunar Lake CPU 16.8 [M, LiteRT-LM]. Radeon 780M iGPU 23.5 [M]. |
| **Nemotron-3.5-Bolt-E4B** `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16` / no base of its own (RL'd from gemma-4-E4B-it) | createdAt 2026-10-05; GA 2026-10-23 (card) | Same as Gemma E4B | 65,536 | OpenMDW-1.1 + Apache-2.0 (Gemma part) | Tau2 55.10 / 52.32 Q4. BFCL-v3 68.51. When2Call-MT 63.36. RelyToolBench 63.16. ToolSandbox 68.77. IFBench 63.79. All NVIDIA self-reported. | ≈3.5-4.2 GB VRAM [E] + 2.7-3.7 GB host | ≈3.9-4.6 GB VRAM [E] | **Yes, 32k**, same PLE caveat. The "4GB" GGUF file is 6.18 GB. | Same architecture as Gemma E4B. "8 CPU cores 10.9 tok/s" [U]. |
| **MiniCPM5-2B** `openbmb/MiniCPM5-2B` / `-Base`, `-Midtrain`, `-SFT` | 2026-09-06 (Base 2026-08-27); announced 2026-09-07 | 2.52B / dense | 131,072 | Apache-2.0 (card links plain GitHub LICENSE; none in HF repo) | BFCL v4 66.6 [V] / 62.65 [L]. τ²-Telecom 97.1 [V internal]. **AA τ³-Banking 20.8**, best under 4B. τ³ average 69.44 [L]. SynthDCB 8.70. Toolathlon 4.63 [Nb]. | 2.08 GiB; 3.12 at Q8_0 [E] | 3.07 GiB; 4.11 at Q8_0 [E] | **Yes, 32k even at Q8_0.** 128k needs q8 KV. | 18-25 tok/s DDR4, 30-40 DDR5 [E]. AMD XDNA2 NPU 63 [community]. CPU prefill 50-150 [E]. |
| **LFM3-1.7B** `LiquidAI/LFM3-1.7B` / `LiquidAI/LFM3-1.7B-Base` | 2026-10-23; public 2026-10-27 | 1.73B / dense (tri-hybrid conv / SWA / global) | 262,144 | **LFM Open License v1.0: commercial use only under US$10M revenue** | BFCL V4 71.39. ToolSandbox 80.36. τ³ average 68.01. MCP-Atlas 32.57. All [V]. Toolathlon 1.85 [Nb]. | ≈1.7 GB [E] | ≈2.0 GB [E]; vendor-measured peak 2.25 GB [V] | **Yes, 128k+** (12 KiB/token) | 20-30 tok/s DDR4, 30-50 DDR5 [E]. Ryzen AI Max iGPU 129.7 at 32K [V]. |
| **Nanbeige4.3-3B** `Nanbeige/Nanbeige4.3-3B` / `Nanbeige/Nanbeige4.2-3B-Base` | 2026-12-08 (base 2026-07-21) | 4.17B / dense, looped ×2 (compute ≈6.8B dense) | 524,288 (unusable on consumer hardware) | Apache-2.0 in metadata only; no LICENSE file | Toolathlon-verified 64.80, Claw-Eval 71.97, AutomationBench 57.17 [V; fact-check: implausible]. AA Index 15 [AA snippet]. No BFCL or τ² for 4.3. | 4.6-4.9 GB (f16 KV); ≈4.0 with q8 KV [E] | f16 KV alone is 5.5 GiB. ≈5.2-5.6 GB only with q5_1 KV [E]. | **8-16k only; 32k borderline** | **4.8 tok/s CPU-only [M, community].** MacBook Air M4 3-10 [M, 4.2]. |
| **Qwen3.5-9B** `Qwen/Qwen3.5-9B` / `Qwen/Qwen3.5-9B-Base` | 2026-02-27 (Base 2026-02-26) | 9.65B total incl. vision and MTP (8.95B text LM) / dense | 262,144 | Apache-2.0 (LICENSE file) | BFCL-V4 66.1 [V] / 62.83 [L]. TAU2 79.1 [V]. ToolSandbox 76.41 [L]. MCP-Atlas 42.67 [L]. SynthDCB 40.85. τ³-Banking 7.2. AA-Omniscience non-hallucination 52.59 [L]. | **5.7 GiB peak [M, turintech, RTX 5090]** | ≈6.45 GiB (5.98 with q8 KV) [E] | **No** | Ryzen 7735HS CPU 7.9-8.5 tok/s [M, #31229]. Apple M5 CPU 11.9 [M]. CPU RSS 8.2 GiB. |
| **MiniCPM5-15B-A2.5B** `openbmb/MiniCPM5-15B-A2.5B` / `-Base` | createdAt 2026-11-18; public 2026-12-03 | 15.0B / **2.5B active** (MoE) | 524,288 | Apache-2.0 (as MiniCPM5-2B) | BFCL v4 65.1. τ³ Banking / Telecom / Airline / Retail 27.6 / 96.9 / 86.0 / 81.6. AutomationBench 26.2. All [V internal]. AA-Briefcase 14.6 [AA]. | ≈9.2 GiB [E] (measured 9.35 GiB at 16k [M]) | ≈9.9 GiB [E] | **No** (only 2-bit quants fit) | 12-20 tok/s DDR4, 20-35 DDR5 [E]. Needs 16 GB+ RAM. |
| **Ling-3.0-tiny** (missed model, checked in §6) `inclusionAI/Ling-3.0-tiny` / `inclusionAI/Ling-3.0-tiny-base` | 2026-08-10 (base 2026-08-11) | 7.89B / **1.3B active** (MoE, KDA + MLA hybrid) | 131,072 native (256K with YaRN ×2 per card) | MIT in metadata; no LICENSE file in HF repo | BFCL-v4 62.72, IFBench 63.61 [third-party listing of vendor image; U]. AA Agentic Index 16 [V card citing AA]. AA τ³-Banking ≈20.8 [aggregator; U]. | ≈5.0 GiB [E] | ≈5.2 GiB [E]; another internal estimate gives 5.83 GB | **Borderline, no headroom.** Yes if routed experts stay on the CPU. | ≈20-40 tok/s DDR5 [E]. Needs about 5.5 GB RAM, so 16 GB laptops only. |

**Tool-call wire formats:**

| Format | Models |
|---|---|
| Qwen3-Coder XML | Qwen3.5-4B/9B, LFM3, Nanbeige |
| `<\|tool_call>call:NAME{…}` | Gemma E4B, Bolt |
| `<function name=…><param name=…>` | MiniCPM5 2B and 15B |
| `<tool_call>NAME<arg_key>…<arg_value>…` | Ling-3.0-tiny |

All have a dedicated llama.cpp parser on master.

---

## 3. Rubric scores

**Weights:**

| Criterion | Weight |
|---|---|
| Tool calling and agentic quality | 30 |
| Fits the default hardware (6 GB VRAM at 8k-32k, usable CPU-only laptop, long-context memory) | 20 |
| Licence and rename safety | 15 |
| Instruction following and general quality | 10 |
| Long-context quality | 10 |
| Runtime support reachable from Rust (llama.cpp / mistral.rs / candle) | 10 |
| Fine-tuning ecosystem | 5 |

**Licence rule:** a licence that forbids renaming or commercial use disqualifies. None does outright. LFM's revenue cap is scored, not disqualified (§7).

**Hard gate for the DEFAULT role:** the model must fit 6 GB at 8k or more. Qwen3.5-9B and MiniCPM5-15B fail it. They are scored only for completeness and for the larger tier.

| # | Model | Tool / agent (30) | Default-HW fit (20) | Licence (15) | IF / general (10) | Long ctx (10) | Runtime (10) | FT eco (5) | **Total** | Default gate |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Qwen3.5-4B | 22 | 16 | 15 | 8 | 9 | 7 | 5 | **82** | pass |
| 2 | Qwen3.5-9B | 24 | 5 | 15 | 9 | 10 | 7 | 5 | **75** | **fail** (larger tier) |
| 3 | MiniCPM5-2B | 18 | 17 | 14 | 7 | 5 | 9 | 4 | **74** | pass |
| 4 | Nemotron-3.5-Bolt-E4B | 20 | 14 | 12 | 8 | 5 | 6 | 3 | **68** | pass |
| 5 | LFM3-1.7B | 19 | 20 | 5 | 7 | 6 | 7 | 3 | **67** | pass (licence-gated) |
| 5 | MiniCPM5-15B-A2.5B | 25 | 4 | 14 | 8 | 8 | 5 | 3 | **67** | **fail** (larger tier) |
| 7 | Gemma 4 E4B-it | 15 | 15 | 13 | 5 | 5 | 7 | 4 | **64** | pass |
| 8 | Ling-3.0-tiny | 17 | 11 | 12 | 7 | 5 | 5 | 2 | **59** | borderline |
| 9 | Nanbeige4.3-3B | 17 | 7 | 11 | 6 | 5 | 5 | 2 | **53** | partial (≤16k) |

### Why each score

**Qwen3.5-4B**
- **Tool 22.** Best multi-turn completion at ≤4B in the one shared harness: Tau2 75.06 against 55.10 (Bolt) and 38.50 (Gemma) [N]. Also AA τ²-Telecom 92.1 and the best independent SynthDCB at ≤4B (34.67).
- Penalised on restraint: When2Call-MT 37.85 and RelyToolBench 43.35 are the worst in the table. AA τ³-Banking is only 6.8.
- Penalised on quantisation: Tau2 falls 13 points at Q4_K_M.
- **Fit 16.** 32k fits at Q4-Q6 with headroom. GPU-less laptops are slower than the 2B class: estimated 6-18 tok/s decode, and minutes to prefill 32k on CPU.
- **Licence 15.** Verbatim Apache-2.0 file.
- **IF 8.** IFEval 89.8, IFBench 59.2 [V] / 58.91 [N]. Weak IHEval (60.57).
- **Long context 9.** RULER-64K 95.15 [N], RULER-128K 84.63 [L], LongBench v2 59.93 [N].
- **Runtime 7.** Full llama.cpp support with a dedicated parser. mistral.rs cannot load the qwen35 GGUF, and candle has no support. Hybrid-state caveats: no KV shift, and prefix reuse through 50 MiB checkpoints.
- **Fine-tuning 5.** TRL, Unsloth, Axolotl and NeMo all handle the GDN layers.

**Qwen3.5-9B**
- **Tool 24.** Better single-call accuracy (BFCL-V4 66.1 / 62.83) and far better abstention (non-hallucination 52.59 vs 13.64) than the 4B. But no multi-turn gain: TAU2 79.1 vs 79.9.
- **Fit 5.** Measured 5.7 GiB at 8k, and CPU RSS of 8.2 GiB.

**MiniCPM5-2B**
- **Tool 18.** Strong self-reported scores, plus AA τ³-Banking 20.8, the best under 4B. Against that: independent SynthDCB is only 8.7 (Qwen3.5-4B 34.67), Toolathlon 4.63, and users report tool over-reliance and a fabricated tool result.
- **Fit 17.** Even Q8_0 fits at 32k, and it suits laptops. Its 42 KiB/token full-attention KV makes 128k hard.
- **Runtime 9.** Plain `LlamaForCausalLM`, with a llama.cpp minicpm5 tokenizer and tool parser. The candle and mistral.rs Llama paths are plausible but untested.
- **Fine-tuning 4.** All stages are public, with cookbooks and Apache data. Template bugs #30 and #32 must be fixed.

**Bolt-E4B**
- **Tool 20.** The best balance of restraint and completion in NVIDIA's table (the best 21-benchmark mean: 63.85 at BF16, 63.58 at Q4). All of it is self-reported, and it is still 20 points below Qwen on Tau2.
- **Licence 12.** OpenMDW puts rights clearance on us, and provenance is two steps from the base.
- **Long context 5.** 64K maximum.
- **Fine-tuning 3.** No base of its own. The 512-dim global heads rule out FlashAttention-2.

**LFM3-1.7B**
- **Fit 20.** Best fit of all: 12 KiB/token and fastest on every device the vendor measured.
- **Tool 19.** Best per-byte tool scores, but every one is vendor-run.
- **Licence 5.** A US$10M revenue cap that terminates the licence and requires deleting derivatives on breach.

**MiniCPM5-15B-A2.5B**
- **Tool 25.** Strongest larger-tier agent table: τ³-Banking 27.6 vs 7.2, AutomationBench 26.2 vs 4.3. All internal except AA-Briefcase.
- **Fit 4.** Needs about 9-10 GiB.
- **Runtime 5.** llama.cpp b12847 or later only.

**Gemma 4 E4B-it**
- **Tool 15.** Best restraint, but weak task completion: Tau2 38.5, τ²-Telecom 20.8, MCP-Atlas 6.19.
- **IF 5.** IFBench 42.8.
- **Long context 5.** RULER-128K 18.82, NoLiMa 2.3.

**Ling-3.0-tiny:** see §6.

**Nanbeige4.3-3B**
- **Fit 7.** 176 KiB/token KV and 4.8 tok/s measured on CPU.
- **Tool 17.** Its extraordinary vendor claims are flagged as implausible by the fact-check.
- **Licence 11.** Licence in metadata only, plus a built-in identity prompt that must be overridden.

### Larger tier: fit re-scored against 8-12+ GB VRAM or 16-32 GB RAM

| Model | Fit (larger tier, /20) | Total | Note |
|---|---|---|---|
| Qwen3.5-9B | 16 | **86** | Q4_K_M at 16-32k on an 8 GB GPU (≈6.0-6.45 GiB). Q6_K / Q8_0 at 32k on 12 GB. 16 GB Mac fits. |
| MiniCPM5-15B-A2.5B | 14 | **77** | Q4_K_M at 32-64k on 12 GB. Not on 8 GB without expert offload. 16 GB Mac tight, 24-32 GB comfortable. Fast decode (168-189 tok/s measured on an RTX 5070). |
| Ling-3.0-tiny | 18 | **66** | Comfortable on 8 GB and 16 GB laptops, but evidence and fine-tuning tooling are thin. |

**Baseline the larger tier must beat:** the default Qwen3.5-4B at Q8_0 with 128k context on the same hardware. Re-scored the same way it is about 86, level with the 9B. The 9B earns its slot only through measured gains in single-call accuracy, abstention and knowledge.

### Sensitivity

- The default pick is robust:
  - Qwen3.5-4B leads the next default-eligible model (MiniCPM5-2B) by 8 points.
  - MiniCPM5-2B would win only if it scored about 4 points higher on tools than Qwen in our own harness, or if laptop fit were weighted roughly twice as heavily.
- Bolt would need to close the multi-turn gap (Tau2 55 vs 75) and the licence and provenance gap to overtake.
- LFM3 would rank second (77) if its licence scored like Apache. **The licence alone keeps it out.**

---

## 4. Recommendation in plain words

### 4.1 Default: `Qwen/Qwen3.5-4B` (Apache-2.0)

**Why**
1. Of the models that fit a 6 GB card, it finishes multi-step tool tasks best. In the one harness that tests rivals side by side, Tau2 is 75.06 against 55.10 for Bolt and 38.50 for Gemma E4B [N]. Artificial Analysis puts its τ²-Telecom at 92.1.
2. It is also the best of them on long documents: RULER-64K 95.15, RULER-128K 84.63, LongBench v2 59.93.
3. The hybrid Gated DeltaNet design means only 8 of 32 layers keep a KV cache: 32 KiB per token plus a fixed 50 MiB state.
   - 32k context fits a 6 GB card at Q4_K_M (≈4.1 GiB), Q5_K_M (≈4.5 GiB) or even Q6_K (≈4.8 GiB).
   - A 16 GB laptop holds it easily.
4. The licence is the cleanest possible: an actual Apache-2.0 file with no acceptable-use policy, caps or naming clause.
5. It has the largest fine-tuning ecosystem.
6. Its 2B and 9B siblings share the tokenizer, template and parser. That gives one pipeline for a laptop student, the default and a larger tier, and makes logit distillation trivial.

**How to ship it**

*Checkpoint*
- Fine-tune the **instruct** `Qwen/Qwen3.5-4B` first, because Qwen's large agentic RL lives in those weights.
- Run `Qwen/Qwen3.5-4B-Base` as an A/B arm. Rebuilding that RL from Base would cost a large distillation and RL budget.
- Load it text-only (`Qwen3_5ForCausalLM`) and strip the vision tower.
- The MTP head is dropped by transformers. Graft it back or retrain it if you want MTP self-speculation.

*Training must fix restraint*
- Include explicit negative examples: no tool applies, missing arguments, ask the user.
- Include preference and RL rewards for not calling.
- A third-party xLAM LoRA cut irrelevance detection from 80 to 42. Naive tool SFT makes restraint worse.

*Thinking*
- Train a reliable non-thinking mode for tool turns. There is no `/nothink` switch.
- Match the template rule for keeping reasoning in history.

*Quantisation*
- On 6 GB GPUs, ship Q5_K_M or Q6_K with 32k f16 KV, because Tau2 lost 13 points at Q4_K_M.
- On GPU-less laptops, ship Q4_K_M at 8-16k on 8 GB RAM, or 32k on 16 GB.
- Score the exact shipped GGUF. Consider QAT or imatrix quants.

*Runtime*
- Use llama.cpp through Rust bindings, pinned to a build after the GDN normalisation fix (2026-09-06) and the Vulkan chunked-GDN kernel (2026-11-20).
- Cache the fixed system and tool prefix with state snapshots. Hybrid layers cannot shift or truncate the KV cache.
- Own the template, parser and grammar in Rust. Coerce argument types against the tool schema.
- Avoid `tool_choice=required` with prompt-cache reuse (llama.cpp #32348, still open).

*Naming*
- The published model needs its own name without "Qwen".
- Ship the Apache-2.0 text and mark the modified files.
- Keep "Copyright 2026 Alibaba Cloud" and credit "fine-tuned from Qwen/Qwen3.5-4B" in the model card. §6 of the licence allows describing origin.

**Key caveats**
- **Restraint is its weakest area.** When2Call-MT is 37.85 against about 63 for the Gemma-based models. Training must close this gap, and the harness must prove it did.
- **CPU-only laptops are the weak leg.** Decode is estimated at 6-18 tok/s, and a 32k prompt takes minutes to prefill on CPU. Mitigations, in order:
  1. iGPU offload (Vulkan or Metal);
  2. prefix-state caching;
  3. a shorter default context on GPU-less machines;
  4. if the harness shows latency is still unacceptable, a **distilled `Qwen/Qwen3.5-2B` student** for GPU-less 8 GB machines. It was created 2026-02-28 under Apache-2.0, shares the tokenizer, has 6 of 24 layers with full attention, and needs 12 KiB/token of KV [V config]. On its own it is too weak: BFCL-V4 43.6, TAU2 48.8, IFBench 41.3 [V].
- **Most cross-model numbers are competitor-run.** Our own harness decides.

### 4.2 Optional larger tier: `Qwen/Qwen3.5-9B` (Apache-2.0)

**Why**
- It uses the same training pipeline, chat format, tool parser and runtime path as the default, at no extra engineering cost.
- It serves as the distillation teacher for the 4B.
- It is better than the 4B where the 4B is weakest:
  - abstention: AA-Omniscience non-hallucination 52.59 vs 13.64 [L];
  - single-call accuracy: BFCL-V4 66.1 vs 50.3 [V];
  - knowledge: MMLU-Pro 82.5, GPQA-D 81.7;
  - long context: RULER-128K 87.11; AA-LCR 70.0 (official AA value).

**Where it fits**
- 8 GB GPUs: Q4_K_M at 16-32k (≈6.0-6.45 GiB).
- 12 GB GPUs: Q6_K / Q8_0 at 32k.
- 16 GB+ Apple Silicon.

**Caveats**
- No multi-turn gain over the 4B on Qwen's own TAU2 (79.1 vs 79.9).
- Decodes about 1.6× slower.
- Only community GGUFs exist.
- Ship a `generation_config` with both EOS IDs (248044 and 248046).
- **Alternative:** `openbmb/MiniCPM5-15B-A2.5B` (Apache-2.0, 2.5B active) for 12 GB GPUs and 24-32 GB Macs. Choose it if the harness confirms its large agentic lead (τ³-Banking 27.6 vs 7.2; AutomationBench 26.2 vs 4.3; mostly internal numbers). It brings a second tokenizer and parser, MoE fine-tuning quirks (LoRA probably misses the routed experts), and needs llama.cpp b12847 or later.

### 4.3 Runner-up: `openbmb/MiniCPM5-2B` (Apache-2.0)

**Why it is the runner-up**
- Fits 6 GB at 32k even at Q8_0 (≈4.1 GiB), and a GPU-less laptop at Q4_K_M in about 3.1 GiB.
- A plain Llama architecture: the lowest-risk pure-Rust path, and the only finalist likely to load in candle without new kernels.
- Base, Midtrain, SFT and final checkpoints are all public, with Apache-2.0 agent SFT and RL data.
- The tokenizer is byte-identical to MiniCPM5-15B-A2.5B, which would be its teacher and the larger tier.
- Its AA τ³-Banking of 20.8 is the best independent agent number under 4B.

**Why it is not the default**
- Its tool lead is mostly self-reported. Independent SynthDCB is 8.7 against 34.67 for Qwen3.5-4B.
- Users report tool over-reliance, refusing when no tool fits, and a fabricated tool result.
- It is think-only (no trained no-think mode) and loops under default llama.cpp sampling.
- Full attention costs 42 KiB/token, so 128k needs q8 KV.
- Long-context quality is weaker: RULER-128K 37.96 [L]; LongBench v2 43.7 [V].

**When to switch to it:** if our harness shows it within about 3 points of Qwen3.5-4B on multi-turn completion at the shipped quantisation, or if GPU-less laptops dominate.

---

## 5. Why not the strongest excluded models

**`LiquidAI/LFM3-1.7B`: on rubric merit alone it would be second; the licence keeps it out.**
- Commercial rights hold only while the publishing entity, including its affiliates, earns under US$10M a year.
- Downstream business users at or above that revenue are not licensed.
- Any breach terminates the licence and requires deleting every derivative.
- That is unacceptable for a renamed model that ships inside a commercial app.
- Revisit only if Liquid grants a commercial licence. If it did, LFM3 would be the best CPU-laptop model.

**`nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16`: the best evidence that our recipe works (+17 Tau2 and +21 IFBench over its parent), but not the best base.**
- It is a derivative of a derivative, with no base checkpoint of its own.
- OpenMDW makes rights clearance our responsibility.
- Tau2 still trails Qwen by 20 points.
- Context is cut to 64K.
- Gemma's non-JSON tool syntax has an open llama.cpp grammar-loop bug (#32561), and the 6.18 GB file needs PLE kept on the host.
- Keep it as the target to beat in our RL evaluation.

**`google/gemma-4-E4B-it`: best restraint, but it fails at finishing tasks.**
- Tau2 38.5; τ²-Telecom 20.8; MCP-Atlas 6.19.
- Long-context retrieval collapses past 64K: RULER-128K 18.82, NoLiMa 2.3.
- The licence page could not be verified, and the repo has no LICENSE file.

**`Nanbeige/Nanbeige4.3-3B`: the claims are too good, and the memory profile too heavy.**
- Each loop keeps its own KV, so the cache is 176 KiB/token: 32k is borderline on 6 GB, and only with q5_1 KV.
- Compute per token is about twice that of a 3B model: 4.8 tok/s measured CPU-only.
- About 121k output tokens per AA task.
- The fact-check found its vendor tool scores implausible.
- One week old, and its licence is in metadata only.
- Use it as a recipe reference (error-recovery upsampling) and possibly its 33B as a teacher.

**`inclusionAI/Ling-3.0-tiny`: an interesting ~1B-active hybrid MoE, but not a fit for 6 GB and under-evidenced (§6).**

**`Qwen/Qwen3.5-9B` and `openbmb/MiniCPM5-15B-A2.5B` as the default:** neither fits 6 GB. The 9B measures 5.7 GiB at 8k; the 15B needs about 9.2 GiB. Both are kept for the larger tier.

**`ibm-granite/granite-4.2-3b` (reserve, Apache-2.0, 2026-08-07):** clean provenance and IFBench 74.33 [V]. But KV is 80 KiB/token (32k ≈ 2.5 GiB), BFCL v4 is 52.41 and RULER-128K 55.30 [V, per the selection notes; not re-checked by me].

**`Qwen/Qwen3.5-2B` as the default:** too weak alone (BFCL-V4 43.6, TAU2 48.8). It is the planned distillation student for GPU-less 8 GB laptops if needed.

---

## 6. Missed model, checked myself: `inclusionAI/Ling-3.0-tiny`

What I read (2026-12-15): the HF API, README, config.json, chat_template.jinja, the GGUF tree, llama.cpp master source and web search.

**Release and size**
- Instruct `createdAt` 2026-08-10T02:44:06Z (last modified 2026-09-24). Base `inclusionAI/Ling-3.0-tiny-base` 2026-08-11T12:11:35Z. Official GGUF repo 2026-08-30.
- 7,893,392,800 parameters (instruct). The card says "7.9B total parameters and only 1.3B activated parameters per token".
- Not gated; 11,780 downloads in 30 days; 590 likes.

**Architecture** (`BailingMoeV3ForCausalLM`, config.json)
- 24 layers, hidden size 1536. The card describes "a 3:1 alternating stacking of KDA and MLA (3 Kimi Delta Attention layers followed by 1 Multi-Head Latent Attention layer per 4-layer block)". That gives 18 KDA layers and 6 MLA layers.
- MLA: kv_lora_rank 512, rope dimension 64.
- MoE: 128 experts, 8 routed plus 1 shared per token; first layer dense.
- Vocabulary 157,184; untied embeddings; `max_position_embeddings` 131,072. The card serves 262,144 with YaRN factor 2.

**Memory [E]**
- MLA latent cache: 6 layers × (512 + 64) × 2 B = 6.75 KiB/token. That is 54 MiB at 8k and 216 MiB at 32k.
- KDA state: 18 × 16 heads × 128 × 128 × 4 B ≈ 18 MiB.
- Official GGUF sizes:

  | Quant | Bytes | GiB |
  |---|---|---|
  | Q4_K_M | 4,823,894,944 | 4.49 |
  | Q5_K_M | 5,635,443,616 | — |
  | Q6_K | 6,499,262,368 | — |
  | Q8_0 | 8,408,187,808 | — |

- Fully offloaded at 32k this is about 5.2 GiB (≈5.6 GB) including the buffers a 157k vocabulary needs. That is at or over the 5-5.5 GB budget, with no headroom.
- It works on 6 GB only with the routed experts in system RAM (`--n-cpu-moe`). Speed in that mode is unmeasured.
- On a GPU-less laptop it needs about 5.5 GB resident, so 16 GB machines only. With 1.3B active parameters, decode should be quick (≈20-40 tok/s on DDR5 [E]).

**Licence**
- Front matter `license: mit`. The HF repo has **no LICENSE file** (HTTP 404).
- inclusionAI's GitHub `Ling-V2` repo carries the standard MIT text: "Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software … The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software."
- Renaming and commercial use are fine. Ask the vendor to add a LICENSE file for this model.

**Tool calling**
- Native. Tools are passed as JSON inside `<tools>`. Calls take the form `<tool_call>NAME\n<arg_key>k</arg_key>\n<arg_value>v</arg_value>…</tool_call>`, and results come back in an `<role>OBSERVATION</role>` turn.
- The template tells the model: "If none of the functions can be used, point it out. If the given question lacks the parameters required by the function, also point it out."
- Thinking is on by default and switchable with `enable_thinking`. History reasoning is always preserved (`preserved_thinking = true`), which inflates multi-turn context.

**Runtime**
- llama.cpp master has `LLM_ARCH_BAILINGMOE3` "bailingmoe3" (src/llama-arch.cpp) with KDA as recurrent attention (src/models/bailingmoe3.cpp).
- It also has a dedicated parser: common/chat.cpp says "Ling 3.0 / Bailing V3 - `<role>X</role>` sections with `<arg_key>/<arg_value>` tagged tool calls" → `common_chat_params_init_ling3`.
- No mistral.rs or candle support was found. Ollama support is an unmerged PR (#17643, per the card).
- Fine-tuning requires remote code (`trust_remote_code`), KDA kernels and a 128-expert MoE. No Unsloth or Axolotl support was found.

**Benchmarks**
- The card says "Ling-3.0-tiny achieves a score of **25** on the Artificial Analysis Intelligence Index v4.1.1 and **16** on the Artificial Analysis Agentic Index".
- Its benchmark table is an image on a host this container cannot reach.
- Search snippets give BFCL-v4 62.72 and IFBench 63.61 (a third-party listing of the vendor image), and AA τ³-Banking about 20.8 (an aggregator) [U]. AA pages show 23-25 across index versions.

**Verdict: 59/100.**
- It does not beat the default. It fails the 6 GB headroom requirement, its tool evidence is thin and unverifiable, only llama.cpp runs it, and fine-tuning is the hardest of the set.
- It would be a credible **GPU-less 16 GB laptop** or 8 GB-GPU option if our harness rated it highly. Re-check it if the app's installed base turns out to be mostly 16 GB laptops without a discrete GPU.

---

## 7. Licence clauses that decide the ranking (verbatim)

**Apache-2.0** (Qwen3.5-4B/9B, LICENSE file "Copyright 2026 Alibaba Cloud"; also MiniCPM5 via GitHub, Gemma 4 per card, Nanbeige per metadata):
- §2: "each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form."
- §4: "(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and (b) You must cause any modified files to carry prominent notices stating that You changed the files; and (c) You must retain … all copyright, patent, trademark, and attribution notices from the Source form of the Work".
- §6: "This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file."

**Effect:** a renamed commercial fine-tune is allowed. Keep the base's name out of the product name, and credit the origin in the model card.

**LFM Open License v1.0** (LFM3-1.7B and its Base):
- "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."
- §5: "(a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold. (b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement."
- §11: "This License will terminate automatically and immediately if You fail to comply with any of its terms and conditions. Upon termination, You must cease all use of the Work and any Derivative Works and delete all copies in Your possession."

**OpenMDW-1.1** (Bolt-E4B):
- "permission is hereby granted, free of charge, to deal in the Model Materials without restriction".
- "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin".
- "YOU ARE SOLELY RESPONSIBLE FOR (1) CLEARING RIGHTS OF OTHER PERSONS THAT MAY APPLY TO THE MODEL MATERIALS OR ANY USE THEREOF".

**MIT** (Ling-3.0-tiny, metadata only; text from inclusionAI's Ling-V2 repo): quoted in §6.

---

## 8. Key caveats and open risks

1. **No neutral leaderboard covers the finalists together.**
   - NVIDIA's table covers only Qwen3.5-4B, Gemma E4B and Bolt.
   - AA covers a few τ cells.
   - Every other comparison is competitor-run, and harness spread is 5-28 points for the same model.
   - The decision rule in §1 is the real gate.
2. **Quantisation hurts agentic scores unevenly.** Qwen3.5-4B loses 13 Tau2 points at Q4_K_M, while Bolt and Gemma lose about 0-3. Whether Q5 or Q6 recovers this is **unmeasured**.
3. **No measured tokens/s exists on 6 GB laptop GPUs or ordinary x86 CPUs for any finalist.** The speed columns are estimates, apart from the cited community and vendor runs.
4. **Hybrid-architecture runtime friction** for Qwen3.5 (and Ling, LFM3): no KV shift, state checkpoints for prefix reuse, and draft-model speculation is slower (MTP self-speculation is fine). Rust-native runtimes lag: no candle support, and mistral.rs cannot load the qwen35 GGUF. **llama.cpp through FFI is the only production path**, so pin the build.
5. **Thinking is on by default in every finalist.** Interactive tool turns need a trained, reliable non-thinking mode.
6. **Unverified items carried forward:**
   - the Gemma 4 licence page (blocked here);
   - all Artificial Analysis figures (snippets only, and index versions differ);
   - llama.cpp PR and build numbers in the dives (arch support on master is confirmed);
   - Ling-3.0-tiny's benchmark image;
   - Nanbeige's vendor claims.

---

## 9. Sources

Every URL below was cited by the deep dives or the fact-check, or read by me on 2026-12-15. Licences and configs were read from the raw files.

**Qwen3.5-4B, 2B and 9B**
- https://huggingface.co/api/models/Qwen/Qwen3.5-4B
- https://huggingface.co/Qwen/Qwen3.5-4B (card: BFCL-V4 50.3, TAU2 79.9, IFEval 89.8, IFBench 59.2)
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE
- https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/config.json
- https://huggingface.co/Qwen/Qwen3.5-4B-Base
- https://www.marktechpost.com/2026/03/02/alibaba-just-released-qwen-3-5-small-models-a-family-of-0-8b-to-9b-parameters-built-for-on-device-applications/
- https://huggingface.co/api/models/unsloth/Qwen3.5-4B-GGUF/tree/main
- https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF
- https://huggingface.co/sukhrobnurali/tooltuned-qwen-3.5-4b (LoRA restraint loss)
- https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16 (AA-LCR 64.7, GPQA)
- https://huggingface.co/api/models/Qwen/Qwen3.5-2B (createdAt 2026-02-28T23:56:16Z, apache-2.0)
- https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/config.json (6 full + 18 linear layers, kv 2 × 256)
- https://huggingface.co/Qwen/Qwen3.5-2B (BFCL-V4 43.6, TAU2 48.8, IFBench 41.3)
- https://huggingface.co/api/models/Qwen/Qwen3.5-9B
- https://huggingface.co/Qwen/Qwen3.5-9B
- https://huggingface.co/Qwen/Qwen3.5-9B/raw/main/LICENSE
- https://huggingface.co/turintech/Qwen3.5-9B-Artemis-GGUF/blob/main/RESULTS.md (5.7 GiB at 8k measured; CPU RSS 8.21 GiB; BFCL live_simple by quant)
- https://huggingface.co/datasets/X-LANCE/SynthDCB (SynthDCB 34.67 / 40.85 / 8.70 / 7.60)

**llama.cpp issues and PRs** (numbers cited in the dives; arch support re-checked on master):
- https://github.com/ggml-org/llama.cpp/issues/32776 (Qwen3.5-4B 99.1 / 116.7 tok/s; speculation slowdown)
- https://github.com/ggml-org/llama.cpp/issues/32348
- https://github.com/ggml-org/llama.cpp/issues/32316
- https://github.com/ggml-org/llama.cpp/issues/34250
- https://github.com/ggml-org/llama.cpp/pull/28068
- https://github.com/ggml-org/llama.cpp/pull/30207
- https://github.com/ggml-org/llama.cpp/issues/31229 and https://github.com/ggml-org/llama.cpp/issues/25547 (Qwen3.5-9B CPU speeds)
- https://github.com/EricLBuehler/mistral.rs/issues/2125 (qwen35 GGUF unsupported)

**Gemma 4 E4B and Bolt-E4B**
- https://huggingface.co/google/gemma-4-E4B-it
- https://huggingface.co/google/gemma-4-E4B-it/raw/main/config.json
- https://huggingface.co/api/models/google/gemma-4-E4B-it
- https://opensource.googleblog.com/2026/03/gemma-4-expanding-the-gemmaverse-with-apache-20.html (search snippet)
- https://9to5google.com/2026/04/02/google-gemma-4/
- https://www.eweek.com/news/google-gemma-4-apache-2-open-models/
- https://ai.google.dev/gemma/docs/gemma_4_license (blocked; unverified)
- https://github.com/ggml-org/llama.cpp/issues/33631 (measured VRAM, same architecture)
- https://github.com/ggml-org/llama.cpp/pull/31356 (M4 Pro speeds)
- https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm (Lunar Lake speeds)
- https://github.com/ggml-org/llama.cpp/issues/32561 (tool-grammar loop)
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16 and its raw README (NVIDIA 21-row table, release date, licence statement)
- https://huggingface.co/api/models/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB/tree/main (Q4_K_M 6,180,446,624 B)
- https://raw.githubusercontent.com/OpenMDW/OpenMDW/main/1.1/LICENSE.OpenMDW-1.1
- https://huggingface.co/api/papers/2611.20771

**MiniCPM5-2B and MiniCPM5-15B-A2.5B**
- https://huggingface.co/openbmb/MiniCPM5-2B (card: BFCL v4 66.6, IFBench 66.3, AA † cells including Qwen3.5-4B τ²-Telecom 92.1 and τ³-Banking 6.8)
- https://huggingface.co/api/models/openbmb/MiniCPM5-2B-GGUF/tree/main
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/LICENSE
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/README.md (release lines 2026-09-07 and 2026-12-03)
- https://huggingface.co/openbmb/MiniCPM5-2B/discussions/31 (SynthDCB)
- https://huggingface.co/openbmb/MiniCPM5-2B/discussions/25 and https://huggingface.co/openbmb/MiniCPM5-2B/discussions/26 (over-reliance, fabricated result)
- https://artificialanalysis.ai/articles/openbmb-releases-minicpm5-2b (snippet)
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B
- https://huggingface.co/api/models/openbmb/MiniCPM5-15B-A2.5B-GGUF/tree/main
- https://raw.githubusercontent.com/OpenBMB/MiniCPM/main/docs/deployment/minicpm5-15b-a2.5b/llama_cpp.md

**LFM3-1.7B**
- https://huggingface.co/LiquidAI/LFM3-1.7B
- https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE
- https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/config.json
- https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF
- https://arxiv.org/abs/2612.00514 (tables 4, 5, 12 and 28)
- https://www.marktechpost.com/2026/10/27/liquid-ai-lfm3-open-weight-2b-multimodal-models/

**Nanbeige4.3-3B**
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B-GGUF
- https://huggingface.co/api/models/Nanbeige/Nanbeige4.3-3B
- https://arxiv.org/abs/2607.22083
- https://artificialanalysis.ai/articles/nanbeige4-3-3b-is-the-highest-scoring-open-weights-model-under-20b-total-parameters (snippet)

**Ling-3.0-tiny** (read by me)
- https://huggingface.co/api/models/inclusionAI/Ling-3.0-tiny
- https://huggingface.co/api/models/inclusionAI/Ling-3.0-tiny-base
- https://huggingface.co/inclusionAI/Ling-3.0-tiny/raw/main/README.md
- https://huggingface.co/inclusionAI/Ling-3.0-tiny/raw/main/config.json
- https://huggingface.co/inclusionAI/Ling-3.0-tiny/raw/main/chat_template.jinja
- https://huggingface.co/inclusionAI/Ling-3.0-tiny/raw/main/LICENSE (404)
- https://huggingface.co/api/models/inclusionAI/Ling-3.0-tiny-GGUF/tree/main
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/models/bailingmoe3.cpp
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/common/chat.cpp
- https://raw.githubusercontent.com/inclusionAI/Ling-V2/main/LICENSE
- https://artificialanalysis.ai/models/ling-3-0-tiny (search snippet)
- https://benchmarklist.com/models/ling-3.0-tiny/ (search snippet)
- https://www.gradually.ai/en/ai-models/ling-3-0-tiny/ (search snippet; the host is not reachable from this session)
- https://openrouter.ai/inclusionai/ling-3.0-tiny (search snippet)

**Internal inputs** (this folder):
- `models2026/sweep-recency.md`, `sweep-orgs.md`, `sweep-toolcalling.md`, `sweep-ondevice.md`
- `models2026/selection.md`
- `models2026/dive-1` to `dive-8`
- `models2026/fact-check.md`
