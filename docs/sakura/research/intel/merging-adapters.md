# Merging and adapters for a 1–4B on-device model

Dimension: **merging-adapters**. Written 2026-12-15 by the merging-adapters research lane.

Scope:
1. LoRA, DoRA and PiSSA compared with full fine-tuning at 1–4B.
2. Serving several skills from one base in llama.cpp.
3. Model merging.
4. Keeping general ability while adding identity and domain behaviour.
5. Updating after release.

It ends with a modular design for both tiers, a regression-guard protocol, a ranked technique ledger and an honest answer to "can a 1–2B model beat 20B-class models here?".

This file builds on the earlier research files and does not repeat them: `base-models.md`, `training.md`, `models2026/dive-1-Qwen_Qwen3.5-4B.md`, `intel/architecture-capacity.md`, `intel/distillation.md`, `intel/rl-verifiable.md`, `intel/reliability-calibration.md` and `rust-inference.md`. They are cited as [P].

## Evidence labels

| Label | Meaning |
|---|---|
| **[A]** | The paper's authors report it. Not reproduced by anyone else that I found. |
| **[R]** | Independently reproduced, or the same finding from at least two independent groups. |
| **[S]** | I verified it by reading source code (llama.cpp master, or the `llama-cpp-2` crate main branch, fetched 2026-12-15). Not run. |
| **[D]** | Our derivation. The arithmetic is in the code blocks below, and the scripts were actually run: `work-merging-adapters/scripts/lora_arith.py` and `train_eval_arith.py`. |
| **[U]** | Unverified: an assumption, or a claim I could not check. |
| **[P]** | Taken from an earlier file in this research set. |

All benchmark numbers are given as the paper states them. A metric is pass@1 or accuracy unless stated otherwise.

---

## 0. Bottom line

1. **Ship one merged checkpoint per hardware tier, not a base plus runtime adapters, for the v1 features.**
   - In llama.cpp a runtime LoRA is applied unmerged: two extra small matmuls per targeted weight on every token [S].
   - Changing a non-aLoRA adapter forces the server to throw away the slot's prompt cache [S].
   - On our CPU tier (2B Q4 reads the prompt at 45–90 tok/s), re-reading a 1,000-token context after an adapter switch costs 11–22 s [D].
   - Merge every LoRA into the BF16 weights before GGUF conversion and quantisation.
2. **Do not build the product by merging separately trained specialists at 1–2B.**
   - Merging works much worse at small scale. At 1B, task arithmetic over 8 experts keeps 0.86 of expert quality, against 0.96 for multitask training (2410.03617, Table 1) [A].
   - Merging RL-trained 1.5B math and code models loses 5.6 HumanEval points with the best method, and 20–27 points with TIES, DARE or task arithmetic (2606.18521, Table 4) [A].
   - Merging long chain-of-thought into a short-chain model at 1.5B loses 3.3–10 AIME24 points, and plain averaging collapses (2503.20641, Table 2) [A].
   - Two independent groups see the same small-scale failure [R].
   - Train one multitask model on a data mix instead (or use multi-teacher on-policy distillation, see `intel/distillation.md` [P]).
3. **Use merging where it is reliable: interpolating back toward the parent instruct model** (WiSE-FT, model averaging, per-layer averaging, LiNeS).
   - This repairs forgetting after domain and identity fine-tuning at almost no cost: model averaging gave the best alignment/forgetting Pareto front on OpenLLaMA-3B (2309.06256) [A].
   - Merge-back gave up to +11.0% on the target task with a 0.7% average out-of-distribution drop (2607.14895, 7B/15B) [A].
   - Sweep the mixing ratio per tier. The regression gates in §7 choose it.
4. **LoRA is fine for RL and for behaviour or format; it is weaker for knowledge.**
   - At 1.5B under RLVR, DoRA scored 46.6, full fine-tuning 44.9 and LoRA 42.5 (r=32, 2512.23165). PiSSA collapsed to 0.2 [A].
   - When adding knowledge-heavy domain data, LoRA r=256 lags full fine-tuning (7B math continued pretraining: GSM8K 0.203 vs 0.293, 2405.09673) [A].
   - Full fine-tuning a 2B model needs about 30 GB of optimiser state, which fits on one 80 GB GPU [D]. So full fine-tuning is the default for 0.8B and 2B; LoRA or Hybrid-LoRA for 4B and for every RL stage.
5. **Inline tier.**
   - On CPU: a separate same-family Qwen3.5-0.8B distilled from the agent model. It is about 0.48 GB at Q4_K_M and keeps its own cache, so there are no adapter switches.
   - On a 6 GB GPU: one `llama_model` with two `llama_context`s. Weights are shared, and each context keeps its own KV/recurrent state. The inline context runs the same merged weights with a short prompt and its own grammar, needing 5.35 GB under our assumptions [D].
   - A separate 4B plus 0.8B at a 32k agent context slightly overflows 6 GB under our assumptions (6.21 GB) [D]. Use 16k or a 2B agent there.
6. **Use activated LoRA (aLoRA) only for skill packs added after release.** It is the only adapter type that reuses the base model's cache, but llama.cpp's support on the hybrid Gated-DeltaNet Qwen3.5 is untested [U].
   - The adapter must be pinned to the base model's hash: Apple states that each adapter is compatible with a single base model version (2507.13575 §5) [A].
   - Fold each pack into the next base release.
7. **Two sidecar engineering hazards** [S], both in the shipped stack:
   - llama.cpp core does **not** clear the KV cache when adapters change; only the server does. Our Rust sidecar must key every cached prefix by (model hash, adapter set, scales).
   - Qwen3.5 GGUFs may use fused tensors (`wqkv_z`, `ssm_beta_alpha_cat`). An adapter whose tensor names do not match the base is **silently skipped**.

---

## 1. LoRA, DoRA, PiSSA and full fine-tuning at 1–4B

### 1.1 Capacity: "LoRA learns less and forgets less", and how far it holds

**Source:** 2405.09673, Biderman et al., TMLR, v2 2024-09 [A].
**Setup:** Llama-2-7B, LoRA r = 16/64/256 on all modules, α = 2r.

| Regime (7B) | Full fine-tuning | Best LoRA | Note |
|---|---|---|---|
| Code continued pretraining, HumanEval at 20B tokens | 0.263 peak | 0.224 (r=256) | LoRA at 20B tokens ≈ full fine-tuning at 4B tokens (0.218) |
| Code instruction tuning, HumanEval, epoch 4 | 0.497 | 0.498 (r=256); r=64 0.417; r=16 0.358 | High rank matches |
| Math continued pretraining, GSM8K | 0.293 | 0.203 (r=256) | Large gap |
| Math instruction tuning, GSM8K | 0.642 (4 epochs) | 0.634 (r=256, 8 epochs); r=16 0.624 | Small gap |
| Forgetting, average of HellaSwag / ARC-C / WinoGrande, code continued pretraining | 0.545 | 0.617 (r=256) | LoRA forgets less |
| Same, code instruction tuning | 0.414 | 0.509 (r=64) | LoRA forgets less |

Other findings in the paper:
- Full fine-tuning updates have rank 10–100× typical LoRA ranks.
- Gains come mostly from the MLP modules; attention-only LoRA underperforms.
- On the Tülu-v2 mix, LoRA matches full fine-tuning even at low rank.
- Scaling with model size was left to future work.

**Counter-evidence: "forgets less" is mostly "learns less".**
- 2401.05605 (2024-01) [A]: LoRA still forgets catastrophically. Forgetting is inversely linear in fine-tuning loss, follows a shifted power law in trained parameters and steps, and "cannot be avoided through early stopping or by varying the number of parameters fine-tuned".
- 2605.06654 (2026-05) [A]: full fine-tuning **with the same optimiser as pretraining** gets a better learn/forget trade-off than other optimisers "and, possibly surprisingly, LoRA". Which optimiser Qwen3.5 was pretrained with is not public to my knowledge [U].
- 2611.34579 (2026-11) [A]: with a lower learning rate and batch size, plain SFT gets similar gains with little or no forgetting, competitive with SDFT. Models: Qwen2.5-7B/14B, Llama-3.1-8B, Llama-3.2-1B. Retention-aware checkpoint selection is required.
- **Takeaway:** pick the learning rate and checkpoint for retention. Do not count on LoRA to stop forgetting.

**Intruder dimensions, a disputed mechanism.**
- 2410.21228 [A] argues LoRA creates "intruder dimensions" that drive forgetting and accumulate across sequential tasks. The authors conclude this "justifies using many different adapters without combining them".
- 2612.03595 (2026-12) [A] disputes the mechanism: the cause is over-amplified directions shared by LoRA and full fine-tuning.
  - Globally scaling the update back toward the pretrained weights reduces forgetting for both.
  - Scaling the top direction by 0.3 on Llama-2-7B MetaMath gives "33.3% less forgetting with 0.1% task drop".
  - Their energy-based selection improves retention by 0.7–1.1 points on Llama-2-7B and Llama-3-8B MetaMath.
  - Naive WiSE-FT or FAPM gain retention but lose up to 16.9 and 32.9 GSM8K points.
- **Practical consequence, the same under either theory:** shrink the update toward the parent and measure the task cost. §3.3 turns this into the interpolation sweep.

### 1.2 LoRA for RL and distillation (2025–26)

| Result | Setting | Numbers | Label |
|---|---|---|---|
| PEFT for RLVR (2512.23165, 2025-12) | DeepSeek-R1-Distill-Qwen-1.5B, DAPO, r=32, α=64, all linear layers, LR 1e-5, 1,024 steps, 16k completion, temperature 0.6, Avg@k | Full fine-tuning 44.9; **DoRA 46.6**; AdaLoRA 44.2; MiSS 43.4; LoRA 42.5; LN-tune 41.8; VeRA 40.7; LoRA r=1 40.5; MiLoRA 18.0; IA3 22.3; **PiSSA 0.2 (collapse)**. At 7B: DoRA and LoRA+ 55.0, LoRA 54.8 | [A], appears single-seed |
| Path Not Taken (2511.08567, 2025-11) | Weight-space analysis | RLVR updates lie off the principal directions and preserve the spectrum. Its apparent sparsity is a bf16 artifact. SFT targets the principal weights. PiSSA gives "no obvious gain" in RL | [A]; consistent with the PiSSA collapse above [R] |
| Spectral dynamics (2611.08414, 2026-11) | LoRA in SFT and RL, math | RL concentrates the LoRA spectrum at every learning rate and rotates subspaces faster. The cause is group-mean baseline subtraction. Proposes stage-specific flattening | [A] |
| Adaptive rank under GRPO (2605.07366, 2026-05) | Qwen2.5-1.5B, GSM8K | Proportional rank allocation 70.0% vs uniform 74.5% at the same parameter budget. The layer-importance ratio is only 2.17× under GRPO | [A] |
| TinyLoRA (2602.04118, 2026) | Qwen2.5-7B-Instruct, GRPO | GSM8K 91% with 13 trained parameters (baseline 76%); 95% with 120. SFT at the same counts: 83% / 84%. "Small updates only improve larger models" (Fig. 6). Qwen contamination flagged by the authors | [A] |
| Tina (2504.15777) | R1-Distill-1.5B, LoRA GRPO | AIME24 43.33% for about $9 | [A]. Caveat [P]: best checkpoint picked on the 30-problem test set |
| Hybrid-LoRA (2605.18822, 2026-05) | RLVR post-training | Full fine-tuning on a 10% module budget plus LoRA elsewhere "closely matches" full fine-tuning. +4.36% average (up to +5.65%) over the best PEFT baseline | [A] |
| LoRA vs knowledge distillation (2606.24747) | In-domain, large data | LoRA 0.76 vs blended-CoT KD 0.63 macro-F1 | [P] |

Differences against full fine-tuning at 1.5B under RLVR [D, from 2512.23165]:

```
DoRA +1.7 | AdaLoRA -0.7 | MiSS -1.5 | LoRA -2.4 | LoRA r=1 -4.4 | MiLoRA -26.9 | PiSSA -44.7
```

**Reading for our sizes:**
- LoRA or DoRA at r = 16–32 is a safe RL default.
- TinyLoRA's extreme results do **not** carry over to 1–2B: the authors say small updates help only larger models.
- Use uniform rank. Do not use adaptive rank (AdaLoRA-style allocation by gradient) under GRPO.
- Do not use PiSSA or MiLoRA for RL.

### 1.3 What rank, on which modules, for Qwen3.5

Adapter sizes [D], from `lora_arith.py`. Dimensions come from HF `config.json` for 0.8B and 2B (fetched 2026-12-15) and from [P] for 4B. The adapter covers all linear layers: GDN `in_proj_qkv`, `in_proj_z`, `in_proj_a`, `in_proj_b`, `out_proj`; attention q (with gate), k, v, o; and MLP gate, up, down.

| Model | Linear parameters | + tied embedding | LoRA parameters r = 16 / 32 / 64 / 256 | F16 MB r = 16 / 32 / 64 / 256 | % of Q4_K_M file, r = 16 / 32 / 64 |
|---|---|---|---|---|---|
| 0.8B | 497,614,848 | 751,894,528 | 10.8M / 21.6M / 43.3M / 173.2M | 21.6 / 43.3 / 86.6 / 346.3 | 4.5 / 9.0 / 18.0 |
| 2B | 1,372,717,056 | 1,881,276,416 | 16.8M / 33.6M / 67.3M / 269.1M | 33.6 / 67.3 / 134.6 / 538.2 | 2.6 / 5.3 / 10.5 |
| 4B | 3,569,090,560 | 4,204,789,760 | 32.5M / 64.9M / 129.9M / 519.4M | 64.9 / 129.9 / 259.7 / 1038.9 | 2.4 / 4.7 / 9.5 |

**Sanity checks:**
- Our 4B total of 4,204,789,760 is within 0.02% of the GGUF metadata count of 4,205,751,296 [P]. The gap is norms, conv1d, A_log and dt_bias.
- An F16 rank-16 adapter for 2B is 33.6 MB. Apple reports "10s of megabytes" for rank 16 on its ~3B model (2407.21075 §5.1) [A], which agrees.

Split for the 2B model at r=32 [D]:

```
MLP        18.9M  (56%)
GDN        11.8M  (35%)
attention   2.9M   (9%)
```

So an attention-only adapter touches 9% of the adaptable surface. That fits the third-party attention-only r=16 Qwen3.5-4B LoRA that *lowered* BFCL from 87.3 to 79.0, with irrelevance detection falling from 80 to 42 [P].

**Recommendation:**

| Stage | Rank | Targets |
|---|---|---|
| Identity / format SFT | r = 16–64 | All linear layers |
| Domain or knowledge SFT | Full fine-tuning for 0.8B and 2B; for 4B, r ≥ 256 or Hybrid-LoRA | All linear layers |
| RL | r = 16–32, uniform rank | All linear layers including the GDN projections |

Other settings:
- α = 2r, as in 2405.09673 and 2410.21228 (it reduces intruder directions).
- LoRA learning rate about 10× the full fine-tuning rate, per the TRL "LoRA Without Regret" guidance summarised in `training.md` [P]. The original Thinking Machines post could not be fetched here (proxy 403) [U].

### 1.4 Training memory and cost tiers [D]

Assumptions:
- Full fine-tuning with AdamW in mixed precision takes 16 bytes per parameter, excluding activations.
- Compute is 6·N·D on an H100 at 35–45% MFU.
- Rental price is **$2.0–3.5 per GPU-hour** [U: assumed market range; the budget is not set].

```
Full-FT state:  0.8B 12.0 GB | 2B 30.1 GB | 4B 67.3 GB      (LoRA: frozen bf16 base 1.5 / 3.8 / 8.4 GB + adapter)
SFT 1B tokens:  0.8B 2.8-3.6 GPU-h ($6-13) | 2B 7.0-9.1 GPU-h ($14-32) | 4B 15.7-20.2 GPU-h ($31-71)
SFT 5B tokens:  0.8B $28-63 | 2B $70-158 | 4B $157-354
```

**Reading:** compute for SFT is cheap at these sizes. The real costs are data generation by teachers, RL rollouts and evaluation. Choose between LoRA and full fine-tuning on quality and retention, not on price. For RL the dominant cost is generation (16k-token rollouts), and LoRA mainly saves memory.

---

## 2. Serving several skills from one base in llama.cpp

### 2.1 What llama.cpp does, from source [S]

All of the following was read on master, fetched 2026-12-15.

**Library (`include/llama.h`):**
- `llama_adapter_lora_init(model, path)` loads an adapter against a model.
- `llama_set_adapters_lora(ctx, adapters, n, scales)` sets the adapters for one **context**. Its doc says: "Will only modify if the adapters currently in context are different".
- There are aLoRA accessors (`llama_adapter_get_alora_invocation_tokens`) and control vectors (`llama_set_adapter_cvec`).

**Graph (`src/llama-graph.cpp`, `build_lora_mm`):**
- Every targeted matmul computes `W·x + Σ scale·B(A·x)`, with `scale = user_scale·alpha/rank`.
- The adapter is applied **unmerged** at runtime.
- In the `qwen35` graph, `build_lora_mm` wraps `wqkv`/`wqkv_gate` or the fused `wqkv_z`, `ssm_beta`/`ssm_alpha` or the fused `ssm_beta_alpha_cat`, `ssm_out`, attention `wo`, the output head and the MTP `eh_proj`. FFN goes through `build_ffn`. `build_cvec` is applied per layer.

**Fused-tensor hazard:**
- The loader creates the fused tensors when present (`TENSOR_NOT_REQUIRED` fallbacks).
- An adapter tensor is applied only if its name matches the tensor the base actually uses; otherwise it is silently ignored.
- This matches the Unsloth fix "LoRA GGUF export for fused base GGUFs" (#21395) and the earlier llama.cpp converter bugs #23969 and #28324 [P].
- `convert_lora_to_gguf.py` has no DoRA magnitude handling (no match for DoRA or magnitude terms in the script), so **DoRA must be merged before conversion** [S, inference from grep].

**Server (`tools/server`):**
- Per-request `"lora": [{"id","scale"}]`, plus `--lora-scaled FNAME:SCALE` and `--lora-init-without-apply`.
- "requests with different LoRA configurations will not be batched together".
- The slot cache is cleared on any adapter change unless every adapter involved is an aLoRA:

```
lora_should_clear_cache(cur, next) =
  !equal(cur, next) && ( !(cur.enabled.empty() || all_alora(cur)) || !all_alora(next) )
```

- aLoRA handling: the server finds the invocation token sequence in the prompt and decodes the tokens before it **with the adapter disabled**. It then enables the adapter from the invocation point and only caches up to there. Only one aLoRA per request is allowed. If the invocation string is missing, the aLoRA is deactivated.

**Our Rust binding (`llama-cpp-2`, `context.rs`, main branch):**
- `lora_adapter_set(&mut adapter, scale)` calls `llama_set_adapters_lora` with **exactly one** adapter, replacing all others.
- `lora_adapter_remove` clears all adapters.
- There are no wrappers for multiple simultaneous adapters, aLoRA invocation metadata or cache invalidation.
- `rust-inference.md` pins 0.1.161 [P]. I read the main branch, so the pinned version may differ [U].

**Consequence for our sidecar:**
- The cache-clearing logic lives in the **server**, not in the core library.
- If `emp-infer` reuses a cached prefix (KV for the attention layers plus the GDN recurrent and conv state) after switching adapters, it decodes on top of state computed by a different model. Nothing errors; quality silently degrades.
- **Every cache key must include (base hash, adapter ids, scales)**, and an aLoRA must be handled by the same base-prefix-then-adapter split the server uses.

### 2.2 Cost of an unmerged runtime adapter [D]

Decoding is memory-bound on both laptop CPU and small GPU. Per token, the base reads every linear weight plus the tied output head. Assumption: Q4_K_M averages about 4.85 bits per weight [U]. The adapter reads its F16 A and B matrices.

| Model | r | Adapter MB read per token | Base MB per token | Extra bytes | Extra small matmuls per token |
|---|---|---|---|---|---|
| 0.8B | 16 / 32 / 64 | 21.6 / 43.3 / 86.6 | 456 | +4.7% / +9.5% / +19.0% | 372 |
| 2B | 16 / 32 / 64 | 33.6 / 67.3 / 134.6 | 1,141 | +2.9% / +5.9% / +11.8% | 372 |
| 4B | 16 / 32 / 64 | 64.9 / 129.9 / 259.7 | 2,549 | +2.5% / +5.1% / +10.2% | 496 |

- Wall-clock overhead is likely higher than the byte count: rank-r matmuls run at low efficiency and add kernel-launch overhead on GPU [U, not measured].
- Store the adapter as Q8_0 to roughly halve the bytes [U: support for Q8_0 adapters in the converter was not checked].
- A merged checkpoint has **zero** overhead.

**Re-reading the prompt after an adapter switch clears the cache** [D].
- CPU figures assume 2B Q4 at 45–90 tok/s [P].
- GPU figures assume 1,500–4,000 tok/s [U].

```
context  300 tok: CPU  3.3- 6.7 s | GPU 0.07-0.20 s
context 1000 tok: CPU 11.1-22.2 s | GPU 0.25-0.67 s
context 2000 tok: CPU 22.2-44.4 s | GPU 0.50-1.33 s
context 4000 tok: CPU 44.4-88.9 s | GPU 1.00-2.67 s
```

On CPU this is the decisive cost: a "per-feature adapter" design that switches adapters while you type would repeatedly re-read the document context.

The aLoRA serving paper (2512.17910, 2025-11; vLLM) reports up to **58× lower end-to-end latency and over 100× better time-to-first-token** against standard LoRA in multi-adapter pipelines [A]. That is the same effect at server scale.

### 2.3 Memory within 6 GB [D]

**State per sequence [D]:**

| Model | KV cache, f16, attention layers only | KV at 8k / 32k | GDN recurrent state, f32 | Conv state |
|---|---|---|---|---|
| 0.8B and 2B | 12,288 B/token (matches [P]) | 96 / 384 MiB | 18.0 MiB | 1.27 MiB |
| 4B | 32,768 B/token | 256 / 1,024 MiB | 48.0 MiB | 2.25 MiB |

**Budget assumptions [U]:**
- 0.8 GB of VRAM is reserved for the desktop.
- Each loaded model needs a 0.5 GB compute buffer.
- Model file sizes are from [P].

| Option on a 6 GB GPU | Total | Headroom |
|---|---|---|
| **D.** One merged 4B Q4_K_M, two contexts (agent 32k + inline 4k), no adapters | 5.35 GB | 0.65 GB |
| **A.** 4B Q4_K_M + two F16 r=32 adapters fixed per context (agent 32k, inline 4k) | 5.61 GB | 0.39 GB |
| **B.** 4B Q4_K_M (32k) + separate 0.8B Q4_K_M (4k) | 6.21 GB | **−0.21 GB** (fits at a 16k agent context: about 5.67 GB) |
| **C.** 2B Q6_K (32k) + separate 0.8B Q4_K_M (4k) | 4.35 GB | 1.65 GB |

**Key point [S + D].** Adapters are set **per context** (`llama_set_adapters_lora(ctx, …)`), and each context owns its own KV and recurrent memory. So "one base, two adapters" can be served as **two contexts, each with a fixed adapter**, sharing base weights and never clearing caches. That removes the cache problem of §2.2 and leaves only the decode overhead of 2.5–5% extra bytes at r=16–32. Option D is the same layout with the adapters merged away.

**Choose A over D only if** the inline and agent behaviours measurably conflict when trained into one set of weights. 2410.03617 suggests multitask training at about 2 tasks keeps 0.97 of expert quality even at 1B, so a conflict is unlikely [A].

### 2.4 Routing and mixture-of-LoRA

**Learned routers solve a problem we do not have.**
- MoLE (2404.13628), LoRAHub and Arrow-style routing, and soft MoE-over-LoRA learn which adapter to apply because the task is unknown.
- In our app, the **feature** that calls the model is always known: autocomplete, summarise block, the agent's plan step, and so on. A static Rust table mapping feature id to (model, context, adapter or none, grammar, sampling) is exact, needs no training and is testable.
- Hard-routed MoR-LoRA (2606.31413, 2026-06) [A] adds evidence: normalised soft mixtures "often concentrate most routing mass on a single expert", and hard top-1 unit-scale routing preserves expert behaviour.

**Skill composition by concatenating LoRAs.**
- LoRA Soups / CAT (2410.13025) [A] learns per-layer weights to concatenate skill LoRAs. It beats data merging by 12% and model merging by 43% on math word problems that need code.
- It is useful only if two skills must be active **at the same token**. In our design that does not happen: the engines do the maths in Rust.

**Multi-tenant serving systems fit servers, not one desktop user.**
- S-LoRA (2311.03285), Punica and LoRAX (2405.00732) batch many tenants' adapters on one GPU.
- On a single-user desktop the batch is one or two sequences, so their kernels bring nothing.

**Industrial precedent: Apple (2407.21075 §5, 2024) [A].**
- One ~3B on-device model plus runtime-swappable rank-16 LoRA adapters on all attention and FFN projections serve "dozens" of features.
- Adapters are initialised from an accuracy-recovery adapter trained on the quantised base with about 10B tokens.
- The 2025 report (2507.13575) adds:
  - "improving general-purpose post-training lifts the performance of all features".
  - The developer toolkit uses rank-32 adapters.
  - "each adapter is compatible with a single specific model version".
- Apple controls its own runtime and KV handling. Our CPU prompt-reading speed makes cache loss far costlier than on Apple silicon.

### 2.5 Can inline and agent share one base?

| Hardware | Recommendation | Why |
|---|---|---|
| **6 GB GPU** | **Yes.** One merged 4B (or 2B) with two contexts (option D); option A if behaviours conflict | Shared weights. Inline gets its own small KV and is never evicted by the agent. Prompt reading on GPU is fast, so even a cache miss costs under 1 s per 1,000 tokens |
| **CPU laptop, 8–16 GB shared RAM** | **No.** Run a separate Qwen3.5-0.8B for inline (about 0.48 GB Q4_K_M; 44 tok/s on the worst laptop [P]) next to a 2B agent (1.28 GB Q4_K_M) | Inline needs low time-to-first-token. 2B decodes at 12–18 tok/s on 4 cores [P], against about 2.5× that bandwidth-bound for 0.8B. Same tokenizer and chat template; the 0.8B is distilled from the agent tier |

On CPU, a shared base would make inline compete for the same 4 cores, and each completion would pay 2B decode rates.

---

## 3. Model merging

### 3.1 Methods (primary sources)

- **Task arithmetic** (2212.04089): add or subtract task vectors θ_ft − θ_base. Negating a vector removes a behaviour; adding vectors combines tasks [A].
- **TIES** (2306.01708): trims small deltas, elects a sign per parameter and merges only agreeing values [A].
- **DARE** (2311.03099): randomly drops 90–99% of SFT deltas and rescales the rest by 1/(1−p). The authors report the effect is "more pronounced in large-scale LMs" [A].
- **Model soups** (2203.05482): average models fine-tuned with different hyperparameters that sit in one basin [A].
- **Model Stock** (2403.19522): two fine-tuned models plus the anchor approximate the centre of the basin. Shown on CLIP, so LLM evidence is indirect [A].
- **WiSE-FT** (2109.01903): interpolate the zero-shot (parent) and fine-tuned weights. +4–6 points under distribution shift on ImageNet, at no extra cost [A].
- **LiNeS** (2410.17146): scale the update linearly with layer depth, keeping shallow layers near the pretrained values. It mitigates forgetting and improves merges, including LLM policies [A].
- **Evolutionary merging** (2403.13187): search merge recipes in parameter and data-flow space. A Japanese math 7B "surpassing models with significantly more parameters" on Japanese benchmarks [A].
- **WARM** (2401.12187), weight-averaged reward models, and **WARP** (2406.16768): EMA anchor, SLERP of RL policies, then interpolation toward the initialisation. Shown on Gemma 7B [A].
- **Chat vector** (2310.04799): add (chat − base) to a continued-pretrained base to restore chat ability [A].

### 3.2 What the evidence says at small scale

| Finding | Scale | Numbers | Label |
|---|---|---|---|
| Merging improves with model size and with instruction-tuned bases (2410.03617, 2024-10) | PaLM-2 / PaLM-2-IT, 1B–64B | Held-in, normalised to experts, IT base. **1B:** task arithmetic 0.91 (2 experts) / 0.86 (8 experts) vs multitask training 0.97 / 0.96. **64B:** 1.00 / 0.93 vs 0.99 / 0.99. Non-IT 8B: 0.66 → 0.39 going from 2 to 8 experts | [A] |
| Merging scaling laws (2509.24244) | Several sizes | The loss floor falls with model size; gain per added expert falls roughly as 1/k | [A] |
| Long-to-short CoT merging (2503.20641, Table 2) | Qwen2.5-Math-1.5B + DeepSeek-R1-1.5B; GSM8K / MATH500 / AIME24 | R1-1.5B: 76.8 / 69.6 / 20.0. Average merge: 26.6 / 12.2 / 0.0. Task arithmetic: 74.5 / 62.6 / 10.0. TIES: 75.9 / 64.2 / 10.0. Sens-Merging: 81.3 / 69.8 / 16.7. "Smaller models struggle to learn long CoT reasoning ability through model merging" | [A] |
| RLVR merging, "sparsity curse" (2606.18521, 2026-06, Table 4) | DeepScaleR-1.5B (math) + DeepCoder-1.5B (code) | Coder parent HumanEval 36.58, mbpp 30.00. HumanEval / mbpp after merging: linear 15.24 / 10.60; task arithmetic 11.58 / 9.20; TIES 16.46 / 10.80; DARE 9.75 / 11.60; **SAR 30.94 / 22.40**. Authors: "the merged model still underperforms the better individual parent model" | [A]; agrees with 2503.20641 [R] |
| Merging RL specialists for agents (2607.16062, 2026-07) | Qwen3-8B, AppWorld | Merged two RL specialists ≈ joint RL on task-goal completion. Task vectors near-orthogonal (cosine 0.06–0.10); the merge method "does not matter" | [A] |
| Train4Merge (2609.32303, 2026-09) | Qwen3.5-9B | RL teachers yield stronger on-policy-distilled and MOPD students than SFT teachers. RL teachers move less from the initialisation | [A] |
| Merge-to-learn, PTM (2410.12937, 2024-10) | Llama-2-7B / Tülu | Train a new skill separately, then add its task vector. "Competitive" with retraining at 50–95% better training efficiency. "Preserves nearly all of the original model's general skills versus a 10–40% drop" for continued fine-tuning. Cuts exaggerated refusals by 30–80% | [A] |
| Alignment tax (2309.06256) | OpenLLaMA-3B; checked on Mistral-7B | Averaging pre- and post-RLHF weights gives the best alignment/forgetting Pareto front, beating KL penalty, LoRA, distillation and experience replay. Heterogeneous per-layer averaging (HMA) improves further | [A] |
| Merge back after instruction tuning (2607.14895, 2026-07) | Four reasoning models, 7B/15B | Up to +11.0% on the target task; out-of-distribution drop 0.7% on average; under $10 per model | [A] |
| Clinical merge (2604.01538) | Llama-3.1-8B-Instruct | Interpolating with the instruct model counters loss of instruction following | [A] |
| MOPD versus parameter merging (2606.30406) | 30B-A3B | Multi-teacher on-policy distillation beats parameter merging | [P] |

Loss against the parent after merging [D]:

```
2606.18521 1.5B math+code, HumanEval vs coder parent:
  linear -21.34 | TA -25.00 | TIES -20.12 | DARE -26.83 | RAM -21.95 | SAR -5.64
2503.20641 1.5B vs R1-1.5B:
  avg  MATH500 -57.4, AIME24 -20.0
  TA   -7.0, -10.0
  TIES -5.4, -10.0
  Sens +0.2, -3.3
2410.03617 1B IT, 8 experts: multitask 0.96 - task arithmetic 0.86 = 10 normalised points
```

### 3.3 When merging recovers general ability, and when it does not

**Works: interpolating a fine-tune with its own parent** (WiSE-FT, model averaging, HMA, LiNeS, merge-back).
- Same initialisation, one task vector, and the only choice is how far along it to go.
- Evidence spans 3B to 15B [A] across four independent groups: 2309.06256, 2607.14895, 2604.01538 and 2410.17146 [R for the qualitative effect].
- Not measured at 2B for our tasks [U].
- 2612.03595 warns that naive uniform interpolation can cost up to 16.9 GSM8K points on reasoning tasks. So **sweep and gate; do not hard-code α**.

**Works if the deltas are small and orthogonal: adding a separately trained skill delta** (PTM, RL specialists at 8B).
- Evidence is at 7–8B [A].
- At 1–1.5B the same operation on RL or long-CoT models fails badly [A, R].

**Fails at 1–2B: assembling the product from several specialists.**
- Use multitask training on a data mix, or MOPD (`intel/distillation.md` [P]).

**Cheap and usually harmless: checkpoint averaging within one run** (soups, Model Stock, EMA of the last checkpoints).
- Same trajectory and same basin.
- Expected +0–2 points out-of-distribution [U at 2B]; the evidence is mostly from vision.

### 3.4 Interpolation sweep (the merge step in the pipeline)

```
for each tier model M_ft trained from parent P (Qwen3.5-*-Instruct or our own previous release):
  for α in {0.5, 0.6, 0.7, 0.8, 0.9, 1.0}          # θ = θ_P + α·(θ_ft − θ_P)
  and for LiNeS-style depth schedule α_l = α_min + (α−α_min)·l/(L−1), α_min ∈ {0.3, 0.5}
    merge in BF16 (or FP32) -> convert to GGUF -> quantise (Q4_K_M and Q6_K) -> run gates §7
  pick the smallest α that keeps ≥ 90% of the in-app gain with every general gate passing
```

- Including α = 1.0 keeps the unmerged fine-tune as a candidate.
- Each point costs evaluation time only. A merge plus GGUF conversion is minutes on CPU for 2B [U, not timed here].

---

## 4. Keeping general ability while adding identity and domain behaviour

### 4.1 Levers, ranked by evidence at small scale

1. **Same-family rewriting of SFT targets into the student's own style (SynthSelf, 2610.13113, 2026-10)** [A].
   - Evidence comes directly from 0.5B, 1.5B and 3B.
   - Self-distillation fine-tuning (SDFT) **fails** at these sizes.
   - SynthSelf uses a slightly larger same-family "aligner" that rewrites targets in-distribution, plus rejection sampling.
   - Averages over 3 sizes × 4 tasks:

   | Method | Acquisition | Retention |
   |---|---|---|
   | Base | 34.2 | 42.8 |
   | SFT | 52.2 | 40.5 |
   | SDFT | 44.1 | 41.5 |
   | SynthSelf | 56.4 | 41.7–41.8 |

   - Same-family aligners beat a stronger cross-family teacher and cut alignment FLOPs by 69.9%.
   - **For us:** Qwen3.5-4B rewrites targets for the 2B; the 2B or 4B rewrites for the 0.8B.
2. **On-policy data** [A, R].
   - "Retaining by Doing" (2510.18874): RL forgets less than SFT because the data is on-policy, not because of the KL term. Llama-3.2-1B, Llama-3.1-8B, Qwen2.5-7B.
   - OPDArena (2610.25651, 2026-10; Qwen3-1.7B/4B/8B, Qwen2.5-1.5B/7B): students of RLVR-trained teachers keep prior abilities, whereas students of SFT-trained teachers "incur greater capability loss". Out-of-domain distribution shift predicts forgetting better than in-domain shift.
   - Train4Merge agrees (RL teachers move less).
   - **Prefer on-policy distillation from RL-trained teachers for domain behaviour.**
3. **Retention-aware SFT hyperparameters** (2611.34579) [A].
   - Use a lower learning rate and smaller batch, and select checkpoints on retention as well as gain.
   - Sequential Science → ToolUse training worked with plain SFT under these settings.
4. **Replay.**
   - Mix general instruction data into every stage.
   - 2403.08763 [A]: learning-rate re-warming, re-decaying and replay match full retraining at 405M and 10B for continued pretraining.
   - 2309.06256 [A] found replay **dominated by weight averaging** on the alignment-tax frontier, so replay is necessary but not enough.
   - The exact replay fraction for our mix is a tuning parameter [U].
5. **KL anchoring in RL.**
   - The KL term is computed on the current task's prompts, so it does not protect other skills. "RL Forgets!" (2607.04364) [A] shows forgetting under continual multimodal RL despite KL, and proposes CPO.
   - RL's Razor is covered in [P].
   - **Design:** add a KL or NLL term on a fixed replay set of general prompts, not only the task prompts [U, not tested].
6. **Null-space adapters after RL** (NB-LoRA, 2609.25618, 2026-09) [A].
   - Reparameterises LoRA in an approximate null space of the reasoning activations, so later SFT keeps post-RL reasoning "near pre-fine-tuning levels".
   - Single paper. Use only if identity or domain SFT has to come **after** RL.
7. **Ordering.** Do domain SFT first, then identity/format SFT, then RL, then merge back. Identity data is tiny (hundreds to a few thousand examples) and format-like, which suits LoRA (2405.09673: LoRA matches full fine-tuning on instruction-style data).
8. **Control vectors (`cvec`)** for tone or persona are available in llama.cpp [S]. I found no small-model evidence that they are reliable for identity. Not recommended for v1 [U].

### 4.2 Benchmarks to watch, at the shipped quantisation

All are measured on the actual GGUF (Q4_K_M and Q6_K), because Qwen3.5-2B degrades sharply at Q4: RelyToolBench 23.64 → 11.28 and Tau2 61.48 → 35.85 [P].

| Area | Benchmark | Why | Noise floor [D] |
|---|---|---|---|
| Instruction following | IFEval (541 prompts), IFBench | Identity and format SFT break this first | Paired 2σ ≈ 1.9–3.9 points at 5–20% disagreement |
| Knowledge / reasoning | MMLU-Pro (12,032) | Catches broad forgetting | Paired 2σ ≈ 0.4–0.8 points |
| Maths reasoning | GSM8K (1,319), MATH-500 | Domain SFT erodes chain-of-thought; the long-CoT merge failures above | GSM8K paired 2σ ≈ 1.2–2.5 points |
| Tool use | BFCL v4 (incl. irrelevance), When2Call, RelyToolBench, Tau2 | The agent's core skill. Irrelevance detection is the first to break (80 → 42 in [P]) | About 3 points unpaired at n≈2,000 |
| Long context | RULER at 8k / 32k | GDN plus attention hybrids are sensitive to fine-tuning context length [U] | Per task |
| Safety | Harmful-request set plus an over-refusal set (XSTest-style) | PTM showed both directions move (2410.12937) | Per set |
| Identity | Our probes: name, "Rust computes the numbers", no invented figures | Product contract | Must be 100% |
| In-app | Golden feature suites (§7) | What users see | Per feature |

Do not gate on AIME with 30 problems: one standard error is about 9 points, so the 2σ gate for a difference is about 24–26 points [D]. Report it only as an average over many samples.

---

## 5. Updating after release

### 5.1 What to ship

| Delivery | Size (2B) | Runtime cost | Fits |
|---|---|---|---|
| New full GGUF | 1.28 GB Q4_K_M / 1.58 GB Q6_K [P] | None | Base updates, every RL or SFT improvement. **Default** |
| Runtime aLoRA skill pack | 34–67 MB F16 at r=16–32 [D] | +3–6% decode bytes, plus prompt reading from the invocation point | Opt-in or new skills between base releases |
| Runtime standard LoRA | Same | The above **plus a full cache clear on every switch** | Avoid on CPU |
| Adapter merged on device (`llama-export-lora`) | Same download | None after merge | Only if the device has an F16/BF16 base. Merging into a K-quant base re-quantises with extra error [U]. Not recommended |

### 5.2 Versioning manifest (per model artifact)

```
model_id, base_family, base_sha256 (GGUF), quant, tokenizer_sha256, chat_template_sha256,
adapter: {sha256, kind: lora|alora, rank, alpha, target_tensor_names (fused vs unfused), invocation_tokens?},
requires_base_sha256 (adapters only; exact match — Apple 2507.13575: one adapter per base version),
tool_schema: {major, minor}, grammar_sha256, system_prompt_version,
eval_report_sha256 (the §7 gate results this artifact passed), mtp_head: present|stale|absent
```

- The sidecar refuses to load an adapter whose `requires_base_sha256` does not match.
- It also refuses an adapter whose target tensor names are not all found in the loaded base. This closes the silent-skip hazard in §2.1 [S].

### 5.3 Tool-schema compatibility

- **Syntax is guaranteed** by grammar-constrained decoding (llguidance in `emp-infer` [P]), whatever the model version.
- **Semantics are not.** A model trained on schema v1 can emit valid JSON for v2 that means the wrong thing. Rules:
  1. Within a major version, change schemas **additively only**: new optional fields and new tools, never renames or retypes.
  2. Put a schema-version line in the system prompt, and train with **randomised field order, descriptions and tool subsets**, so behaviour depends on the provided schema rather than memorised layout [U, training heuristic].
  3. A Rust shim maps calls from older schema versions to current ones, so a newer app can run an older model during rollout.
  4. A major schema change means a new base release: retrain or MOPD, then merge back. Never a runtime adapter.
- **The MTP head goes stale.** Fine-tuning through `transformers` drops or fails to update the MTP head [P]. After every release, measure speculative acceptance. Retrain the MTP head or disable MTP drafting if acceptance falls [U, no published number].

### 5.4 Folding skill packs back in

At each base release, either:
- retrain on the union of data, or
- add each pack's task vector by parallel-train-then-merge (2410.12937 [A]; tested at 7B) and run the §7 gates.

Treat merging at 1–2B as a candidate that must pass the gates, given §3.2.

---

## 6. Modular design for both tiers

```
                 ┌───────────────────────── training (rented GPUs) ─────────────────────────┐
 Qwen3.5-{0.8B,2B,4B}-Instruct (parent P)                                                    │
   │  domain SFT (full FT on 0.8B/2B; LoRA r≥256 or Hybrid-LoRA on 4B), SynthSelf targets,  │
   │  replay mix, low LR, retention-aware checkpointing                                      │
   ├─ identity/format SFT (LoRA r=16–64, all linear incl. GDN) ─ merged into weights        │
   ├─ RL (GRPO/DAPO; LoRA/DoRA r=16–32 uniform, all linear incl. GDN; KL on replay prompts) │
   │     ─ merged into weights (DoRA must be merged: GGUF converter has no magnitude)       │
   ├─ inline student 0.8B: on-policy distillation from the 2B/4B agent (same tokenizer)      │
   ├─ merge-back sweep θ_P + α(θ_ft−θ_P), LiNeS depth schedule; checkpoint average (last k)  │
   ├─ quantisation-aware recovery (training.md) merged; GGUF Q4_K_M + Q6_K                  │
   └─ §7 regression gates at shipped quant  → signed manifest                               │
                 └─────────────────────────────────────────────────────────────────────────┘
 Runtime (emp-infer, llama-cpp-2):
   CPU profile : model A = agent 2B merged (ctx 8–32k) ; model B = inline 0.8B merged (ctx ≤4k)
   GPU 6 GB    : one llama_model 4B merged (or 2B) ; ctx_agent (32k, or 16k) + ctx_inline (4k)
   Routing     : static Rust table feature_id → {model, ctx, adapter|None, grammar, sampling, max_tokens}
   Cache key   : (model_sha, adapter_set+scales, prefix tokens)  — never reuse across adapters
   Skill packs : aLoRA only, pinned by requires_base_sha256, base-prefix decode then adapter
```

| | Inline tier (CPU) | Inline tier (6 GB GPU) | Agent tier |
|---|---|---|---|
| Weights | Separate Qwen3.5-0.8B, merged | Same weights as agent, second context | Qwen3.5-2B (CPU) / 4B (GPU), merged |
| Adapters at runtime | None | None (option D); fixed per-context LoRA only if needed (option A) | None in v1; aLoRA packs later |
| Training | On-policy distillation from the agent, plus SynthSelf targets for inline tasks; merge-back | Shared with agent (multitask mix includes inline tasks) | Domain SFT → identity → RL → merge-back |
| Memory | About 0.48 GB + ≤96 MiB KV at ≤8k | Second-context KV only (about 128 MiB at 4k for 4B) | 1.28–1.58 GB (2B) / 2.74 GB (4B) + KV |

**Trade-off.** Option D on GPU means inline and agent skills share one set of weights, so the multitask mix must balance them. The 1B evidence suggests a two-way mix keeps about 0.97 of expert quality (2410.03617) [A].

---

## 7. Regression-guard protocol

**Gate 0. Reproducible baseline.**
- For each tier, evaluate the parent instruct model **at the shipped quantisation** with the exact runtime and grammar: the `emp-infer` binary and `llama-cpp-2` build, not transformers.
- Store the per-item outputs. Gates are **paired** against them.

**Gate 1. Invariants (must be 100%):**
- identity probes;
- the "no invented numbers" check: every digit string in the model's output must be traceable to a tool result or the user's input, checked by Rust;
- tool calls parse under the grammar;
- no adapter or tensor-name mismatch (manifest check);
- deterministic replay of 50 golden end-to-end flows through the desktop sidecar. This follows the project's rule that the desktop app is the product.

**Gate 2. General abilities, paired against the parent.** Thresholds come from the noise floor computed in `train_eval_arith.py` [D].

| Benchmark | Gate |
|---|---|
| MMLU-Pro | No drop > 1.0 point (paired 2σ ≈ 0.6 at 10% disagreement) |
| GSM8K | No drop > 2.0 (paired 2σ ≈ 1.7) |
| IFEval | No drop > 2.5 (paired 2σ ≈ 2.7 at 10% disagreement; use three seeds or prompt variants to tighten) |
| MATH-500 | No drop > 3.0 |
| RULER 8k / 32k | No drop > 3.0 per task |
| Over-refusal | No rise > 2 points |
| Harmful compliance | No rise at all |

**Gate 3. Tools.**
- BFCL v4 (overall and **irrelevance** separately), When2Call, RelyToolBench, Tau2 at the shipped quantisation.
- No drop > 2 points overall; irrelevance no drop > 3.
- Any change > 2σ in either direction triggers review.

**Gate 4. In-app suites, per feature.** Golden sets of at least 300 items per feature, in the categories below. Canonicalise JSON before exact match.

| Category | What it covers |
|---|---|
| Inline completions | Accept-rate proxy: edit distance to the reference |
| Rewrite | Rewriting text |
| Summaries | Summarising blocks |
| Extraction | Into database rows |
| Formula / query | Formula and query drafting, executed by the Rust engine and compared on its results |
| Agent | Multi-step plans with mocked engines |

- Gain must be ≥ the target with a lower confidence bound > 0.
- No feature may regress by more than 1 failure per 200 items.

**Gate 5. Performance.**
- Decode and prompt-reading tok/s, time to first token and peak RSS/VRAM on the reference 4-core CPU and the 6 GB GPU.
- No regression > 5%.
- Speculative (MTP) acceptance must be reported.

**Merge selection.**
- Run gates 1–5 for every point of the §3.4 sweep.
- Choose the Pareto point: the smallest α that keeps ≥ 90% of the in-app gain with gates 1–3 green.
- Record α, the depth schedule and every gate result in the manifest (`eval_report_sha256`).

**Adapters and packs.**
- Re-run gates 1, 3, 4 (feature subset) and 5 for **every (base, pack) pair** at each base release.
- A pack that fails is disabled for that base, not shipped stale.

**Statistics.**
- Paired bootstrap or McNemar on per-item outcomes.
- Greedy decoding for gates, plus a sampled run (temperature as shipped) for the agent tier.
- Never select checkpoints on the test split (the Tina caveat [P]): keep a dev split for selection and a frozen test split for gates.

---

## 8. Ranked technique ledger

Gains are for a 1–2B model in our setting. Ranges are our estimates from the cited evidence [D or U, as noted]. "Tier" is the product tier that benefits.

| # | Technique | Expected gain for 1–2B (range) | Evidence | Cost | Tier |
|---|---|---|---|---|---|
| 1 | **One multitask checkpoint per tier, all LoRAs merged before GGUF; no runtime adapters in v1** | Latency: avoids 3.3–22 s CPU prompt re-read per adapter switch (300–1,000 tokens) and +3–12% decode bytes. Quality: +6 to +10 normalised points against assembling specialists at about 1B | Strong (source-verified runtime behaviour; 2410.03617) | Low | Both |
| 2 | **Retention-aware SFT:** low LR and batch, replay mix, SynthSelf same-family target rewriting, on-policy data | +2 to +5 points of acquisition with +0.5 to +1.5 points of retention against plain SFT (SynthSelf average +4.2 / +1.25 at 0.5–3B) | Moderate (direct small-model evidence, one paper for SynthSelf) | Low–medium (rewriting by the aligner) | Both |
| 3 | **Merge-back interpolation toward the parent (WiSE-FT / HMA / LiNeS), swept and gated** | Recovers about 30–70% of general-benchmark loss for 0–30% of the domain gain [U at 2B]. 7–15B: up to +11.0% target with −0.7% out-of-distribution | Moderate ([R] qualitative across four groups; no 2B number) | Very low (evaluation only) | Both |
| 4 | **LoRA or DoRA r=16–32, uniform rank, all linear layers including GDN, for RL; merged** | −2.4 to +1.7 points against full fine-tuning at 1.5B; saves about 26 GB of optimiser state at 2B | Moderate (single-seed RLVR study plus Tina) | Low | Both (mainly agent) |
| 5 | **Full fine-tuning (0.8B/2B) or LoRA r≥256 / Hybrid-LoRA (4B) for knowledge-heavy domain SFT** | +1 to +9 points against LoRA r=16 on knowledge-heavy data (7B: 0.293 vs 0.203 GSM8K, continued pretraining); Hybrid-LoRA +4.4% average over the best PEFT method | Strong at 7B, moderate for 2B | Low ($14–32 per 1B tokens for 2B [D]) | Both |
| 6 | **Quantisation-recovery adapter merged before quantisation** (see `training.md`) | Recovers part of the Q4 tool-use collapse (Qwen3.5-2B RelyToolBench 23.64 → 11.28 [P]); estimated +3 to +10 points at Q4 [U] | Moderate (Apple 2407.21075; no Qwen3.5 data) | Medium | Both |
| 7 | **Separate same-family 0.8B for inline on CPU; shared-weight dual context on a 6 GB GPU** | Inline time to first token about 2.5× better than a shared 2B on CPU; on GPU it saves 0.48 GB plus a compute buffer against a second model | Moderate ([D] arithmetic, [P] speeds) | Low | Inline |
| 8 | **Per-context fixed LoRA (option A) if inline and agent conflict in one set of weights** | Recovers any multitask interference (expected 0–3 points) for +2.5–6% decode bytes | Weak–moderate | Low | Both (GPU) |
| 9 | **aLoRA skill packs after release** | Cache reuse: 58× end-to-end latency and >100× time-to-first-token against standard LoRA (vLLM). Quality "competitive" with LoRA | Weak–moderate (two papers by one group; untested on llama.cpp hybrid GDN) | Medium (sidecar logic) | Agent |
| 10 | **Checkpoint averaging within a run (EMA / soup / Model Stock)** | +0 to +2 points out-of-distribution | Moderate (vision), weak for small LLMs | Very low | Both |
| 11 | **Parallel-train-then-merge to fold packs into the next release** | Keeps general skills (7B: "nearly all" against a 10–40% drop for continued fine-tuning) at 50–95% lower training cost; at 1–2B, must pass the gates | Moderate at 7B, weak at 2B | Low | Both |
| 12 | **NB-LoRA for SFT after RL** | Keeps post-RL reasoning "near pre-fine-tuning levels" | Weak (one paper) | Medium | Agent |
| 13 | **Tool-schema versioning, schema-randomised training, Rust shims** | Prevents regressions rather than adding gains: 0 to −(large) avoided | Moderate (engineering) | Low | Agent |
| 14 | Evolutionary merge search | 0 to +3 points; costly evaluation per candidate | Weak at small scale | High | — (not v1) |
| 15 | Learned mixture-of-LoRA routers | ≈0 (the feature is known) | Weak | Medium | — (avoid) |
| 16 | **Specialist merging (TIES / DARE / task arithmetic) to assemble the product at 1–2B** | **−5.6 to −26.8** HumanEval (RLVR 1.5B); −3.3 to −20 AIME24 (long CoT 1.5B) | Strong *against* ([R]) | Low | — (avoid) |
| 17 | PiSSA / MiLoRA for RL | −26.9 to −44.7 points (collapse) | Moderate (one study, theory agrees) | — | — (avoid) |
| 18 | Control vectors for identity | Unknown | Weak | Low | — (not v1) |

---

## 9. Can a 1–2B model beat 20B-class models here?

**On raw intelligence, no.** Merging and adapters move and protect capability; they do not create it.
- Merging degrades with smaller models: at 1B, 0.86 against 0.96 for multitask training (2410.03617); and the scaling-law analysis 2509.24244 [A].
- It fails outright for long chain of thought and RLVR at 1.5B (2503.20641, 2606.18521) [R].
- TinyLoRA's authors say minimal-parameter RL gains appear only in larger models (2602.04118, Fig. 6) [A].
- So nothing in this dimension lets a 2B model match a 20B model on MMLU-Pro, GPQA, SimpleQA (gpt-oss-20b scores 6.7% on SimpleQA, and a 2B stores about 2 bits of knowledge per parameter [P]) or long-horizon agent benchmarks.

**On narrow, schema-bound in-app tasks, plausibly yes. This must be measured, not assumed.**
- LoRA Land (2405.00732, 2024) [A]: 4-bit LoRA fine-tunes beat their base models by 34 points and GPT-4 by 10 points **on average across 31 narrow tasks**. Those were 7B-class bases, not 2B.
- Apple reports that task adapters elevate "even small models to best-in-class performance" (2407.21075 §5) [A, vendor claim].
- 2606.24747 [P] shows in-domain LoRA beating distillation baselines at large data.
- Our product shrinks the task further:
  - The model never computes numbers.
  - Output is grammar-constrained.
  - The feature that calls it is known.
- What this dimension contributes to "beating 20B" is that the specialisation does not cost the general base its abilities. That comes from techniques #2, #3 and the gates in §7, without the latency penalties of runtime adapters (#1).

**Honest claim we can test:**
- On our in-app suites (gate 4) at Q4/Q6, a specialised 2B should match or beat an unspecialised 20B-class open model (e.g. gpt-oss-20b) run with the same grammar and tools, while staying within the gate 2 thresholds of its own parent on general benchmarks.
- If it does not beat the 20B on a feature, that feature should use the agent tier's larger model on GPU, or say less. It should not ship a weaker answer.

---

## 10. Risks

1. **Silent adapter no-ops or wrong adapters.**
   - Fused versus unfused Qwen3.5 tensor names (`wqkv_z`, `ssm_beta_alpha_cat`).
   - Earlier converter bugs (#23969; fixed in #28324 on 2026-09-30) [P].
   - Mitigation: merge before conversion; check names in the manifest.
2. **Cache poisoning in our own sidecar.** llama.cpp core does not clear the cache on adapter change [S]. Mitigation: cache key includes the adapter set.
3. **Merge-back α picked on noisy, small benchmarks.**
   - AIME-30's 2σ gate is about 25 points [D].
   - Mitigation: paired tests and large suites (§7).
4. **Small-scale merge failure modes are under-studied at exactly 2B with the GDN hybrid.** No paper I found merges Qwen3.5-class hybrids [U]. Recurrent-state layers may respond to interpolation differently from attention [U].
5. **DoRA and PiSSA are not plain runtime adapters.** DoRA needs merging (no magnitude support in the converter [S]); PiSSA needs a residual base. Both are fine only if merged before quantisation.
6. **MTP head staleness** after fine-tuning lowers speculative decoding acceptance [P, U on magnitude].
7. **Quantisation interacts with merging.** A merge that passes in BF16 may fail at Q4 (Qwen3.5-2B tool-use collapse at Q4 [P]). Mitigation: gates are at the shipped quantisation only.
8. **Single-seed literature.** Several key numbers (2512.23165, SynthSelf, NB-LoRA, Hybrid-LoRA) are single-group and probably single-seed [A]. Expect smaller effects in our replication.
9. **Adapters pinned to one base version** (Apple's experience) multiply evaluation work: every base release re-tests every pack.
10. **Licences.** Merging with a third-party fine-tune inherits its licence and data provenance. Merge only with checkpoints whose teacher and data licences allow training other models (task constraint) [U per checkpoint].

## 11. Open questions

1. Does llama.cpp's aLoRA path (base-prefix decode, then adapter) behave correctly for Qwen3.5's GDN recurrent state and checkpointed contexts? Needs a test in `emp-infer`.
2. What is the real wall-clock decode overhead of an r=16/32 unmerged adapter on a 4-core laptop CPU and a 6 GB GPU? Byte share is 2.5–12%; kernel efficiency is unknown.
3. Does the `llama-cpp-2` version pinned in `rust-inference.md` (0.1.161) expose the same single-adapter API as main? Does it expose aLoRA metadata (not on main)?
4. Where does the merge-back α optimum sit for 0.8B/2B/4B Qwen3.5 after domain SFT plus RL, and does a LiNeS depth schedule beat uniform α on these hybrids?
5. Does a two-way multitask mix (inline plus agent behaviours) in one 4B set of weights conflict measurably (option D against A)?
6. Can a quantisation-recovery adapter be trained once per base and reused as the initialisation for every pack (Apple's pattern) with Qwen3.5 GGUF K-quants?
7. Which replay fraction and which general-prompt KL set best protect IFEval and BFCL irrelevance during RL at 2B?

---

## 12. Sources

### Primary papers (arXiv id, date, what was used)

**LoRA capacity, forgetting and RL**
- 2405.09673 Biderman et al., LoRA Learns Less and Forgets Less (TMLR 2024): Tables and Figs. on CPT/IFT, forgetting, rank.
- 2410.21228 LoRA vs Full Fine-tuning: An Illusion of Equivalence (2024-10): intruder dimensions.
- 2612.03595 Not Intruders but Over-Amplified Directions (2026-12): rebuttal; 33.3% less forgetting; WiSE-FT/FAPM costs.
- 2401.05605 Scaling Laws for Forgetting When Fine-Tuning LLMs (2024-01): inverse-linear forgetting; LoRA still forgets.
- 2605.06654 Optimizer-Model Consistency (2026-05): same-optimiser full fine-tuning forgets less than LoRA.
- 2611.34579 Tune for Retention, Not Just Gain (2026-11): low LR and batch SFT.
- 2512.23165 Evaluating PEFT for RLVR (2025-12): 1.5B DAPO table.
- 2511.08567 The Path Not Taken (2025-11): RLVR off-principal updates.
- 2611.08414 Spectral and Subspace Dynamics of LoRA in SFT and RL (2026-11).
- 2605.07366 Adaptive LoRA Rank Allocation Fails Under GRPO (2026-05): 70.0 vs 74.5.
- 2602.04118 TinyLoRA (2026): 13-parameter GRPO; "small updates only improve larger models".
- 2504.15777 Tina (2025-04): LoRA GRPO 1.5B.
- 2605.18822 Hybrid-LoRA (2026-05).
- 2609.25618 Null-Basis LoRA (2026-09).
- 2402.09353 DoRA (2024-02): commonsense gains; mergeable.
- 2404.02948 PiSSA (2024-04): residual base; GSM8K 77.7 vs 74.53 on Gemma-7B.

**Serving and adapters**
- 2504.12397 Activated LoRA (2025-04): invocation-token adapters reuse the base KV.
- 2512.17910 Cross-Model KV-Cache Reuse with aLoRA (2025-11): 58× end-to-end, >100× time to first token (vLLM).
- 2407.21075 Apple Intelligence Foundation Language Models (2024-07): §5 runtime-swappable rank-16 adapters, accuracy-recovery adapters, about 10B tokens.
- 2507.13575 Apple Foundation Models 2025 (2025-07): rank-32 toolkit; one adapter per base version; quality-recovery LoRA.
- 2311.03285 S-LoRA (2023-11).
- 2405.00732 LoRA Land (2024-04): +34 over base, +10 over GPT-4 average on 31 tasks.
- 2404.13628 Mixture of LoRA Experts (2024-04).
- 2606.31413 Hard-Routed Mixtures of Reasoning LoRAs (2026-06).
- 2410.13025 LoRA Soups / CAT (2024-10).

**Merging**
- 2212.04089 Task Arithmetic (2022-12).
- 2203.05482 Model Soups (2022-03).
- 2109.01903 WiSE-FT (2021-09).
- 2306.01708 TIES-Merging (2023-06).
- 2311.03099 DARE (2023-11).
- 2403.19522 Model Stock (2024-03).
- 2410.17146 LiNeS (2024-10).
- 2403.13187 Evolutionary Model Merging (2024-03).
- 2401.12187 WARM (2024-01).
- 2406.16768 WARP (2024-06).
- 2310.04799 Chat Vector (2023-10).
- 2410.03617 What Matters for Model Merging at Scale (2024-10): Table 1.
- 2509.24244 Model merging scaling laws (2025-09).
- 2410.12937 Merge to Learn (2024-10): PTM.
- 2309.06256 Mitigating the Alignment Tax of RLHF (2023-09): model averaging, HMA.
- 2503.20641 Long-to-short via model merging (2025-03): Table 2.
- 2606.18521 Sparsity Curse / SAR-Merging (2026-06): Table 4.
- 2607.16062 Merging RL specialists for agents (2026-07): AppWorld; cosine 0.06–0.10.
- 2609.32303 Train4Merge (2026-09).
- 2607.14895 Adapting reasoning LMs via merge-back (2026-07): +11.0%, 0.7%, <$10.
- 2604.01538 Clinical model merging with an instruct model (2026-04).

**Retention**
- 2510.18874 Retaining by Doing (2025-10).
- 2607.04364 RL Forgets! (2026-07).
- 2601.19897 Self-distillation fine-tuning for continual learning (2026-01).
- 2610.13113 SynthSelf (2026-10): 0.5–3B; SDFT fails; same-family aligner.
- 2610.25651 OPDArena (2026-10): teacher choice and forgetting.
- 2403.08763 Continual pretraining with LR re-warm, re-decay and replay (2024-03).

### Code (read, not run) [S]

- llama.cpp master, fetched 2026-12-15 via raw.githubusercontent.com:
  - `include/llama.h` (adapter API, per-context `llama_set_adapters_lora`, aLoRA accessors, cvec);
  - `src/llama-graph.cpp` (`build_lora_mm`);
  - `src/llama-adapter.cpp/.h`;
  - `src/models/qwen35.cpp` (13 `build_lora_mm` sites, fused `wqkv_z` and `ssm_beta_alpha_cat`, `build_cvec`);
  - `src/models/qwen3next.cpp`, `src/models/delta-net-base.cpp`;
  - `convert_lora_to_gguf.py` (no DoRA magnitude handling);
  - `tools/server/README.md` (per-request LoRA, no batching across configurations);
  - `tools/server/server-context.cpp` (aLoRA base-prefix decode, "only caching to alora invocation start");
  - `tools/server/server-common.cpp` (`lora_should_clear_cache`).
- `utilityai/llama-cpp-rs` main, `llama-cpp-2/src/context.rs` and `model.rs`: `lora_adapter_set` with a single adapter and scale; `lora_adapter_remove` clears all.
- HF `Qwen/Qwen3.5-2B` and `Qwen/Qwen3.5-0.8B` `config.json`, fetched 2026-12-15: hidden 2048/1024, FFN 6144/3584, 24 layers (18 GDN + 6 attention), 8 Q heads / 2 KV heads, head_dim 256, GDN 16 heads × 128, vocabulary 248,320, tied embeddings, MTP 1 layer.

### Prior files in this set [P]

`base-models.md`, `training.md`, `models2026/dive-1-Qwen_Qwen3.5-4B.md`, `intel/architecture-capacity.md`, `intel/distillation.md` (2606.24747, 2606.30406), `intel/rl-verifiable.md`, `intel/reliability-calibration.md`, `rust-inference.md`.

### Not fetched or refused

- The thinkingmachines.ai "LoRA Without Regret" post was refused (proxy 403). Its claims are used only through `training.md`'s summary of the TRL docs [P].
- GitHub API access was not enabled; files were read via raw.githubusercontent.com instead.

---

## Fact-check

Independent re-check, done 2026-12-15 by a reviewer who did not write the sections above. I re-fetched every primary source myself rather than relying on the earlier downloads:

- arXiv HTML for 26 papers;
- llama.cpp master source files;
- `llama-cpp-2` at tag 0.1.161 and at main (0.1.162).

I re-ran the arithmetic in `work-merging-adapters/fc/bin/fc_arith.py`, which uses the standard library only; its output is reproduced in F4. Nothing above this heading was edited.

Labels used in this section:

| Label | Meaning |
|---|---|
| **[A]** | The authors report it. |
| **[R]** | Independently reproduced. |
| **[S]** | Read in source code, not run. |
| **[D]** | Our derivation (`fc_arith.py`, actually run). |
| **[U]** | Unverified. |

Verdicts:

| Verdict | Meaning |
|---|---|
| **confirmed** | The source says what the file says. |
| **corrected** | The number or scope differs. |
| **refuted** | The source says the opposite. |
| **unverifiable** | I could not check it. |

### F1. Verdicts on the claims the plan depends on

#### Merging specialists at small scale (§0.2, §3)

| # | Claim (file section) | Verdict | Source checked | Correction or note |
|---|---|---|---|---|
| 1 | At 1B, task arithmetic keeps 0.86 of expert quality over 8 experts, against 0.96 for multitask training. At 64B it is 0.93 against 0.99 (§0.2, §3). | confirmed [A] | 2410.03617 App. C Table 1 (PaLM-2-IT, held-in, normalised) | The tasks are T0 held-in: QA, classification and summarisation. None is reasoning or tool use, and the bases are PaLM-2, not open models. |
| 2 | "Non-IT 8B: 0.66 → 0.39 going from 2 to 8 experts" (line 333). | corrected | 2410.03617 Table 3 | 0.66 → 0.39 is the non-IT **1B** task-arithmetic row. Non-IT **8B** gives 0.68 → 0.42 with task arithmetic and 0.66 → 0.32 with averaging. The conclusion, that non-IT bases merge badly, does not change. |
| 3 | Merging RL-trained 1.5B maths and code models loses 5.6 HumanEval points with the best method (SAR) and 20–27 with TIES, DARE or task arithmetic (§0.2). | numbers confirmed [A]; scope corrected | 2606.18521 Table 4, §7, Figs 1 and 5 | See the notes after this table. |
| 4 | Merging long chain-of-thought into a short model at 1.5B loses 3.3–10 AIME24 points, and plain averaging collapses (§0.2; ledger #16 says −3.3 to −20). | numbers confirmed [A]; interpretation corrected | 2503.20641 Table 2, §5.1 | See the notes after this table. |
| 5 | "Two independent groups see the same small-scale failure [R]" (§0.2). | corrected: downgrade to [A] | 2410.03617, 2606.18521, 2503.20641, 2509.24244 | See the notes after this table. |

**Notes on row 3 (2606.18521).**
- Deltas against the coder parent (HumanEval 36.58, mbpp 30.00) [D]:

  | Merge method | HumanEval | mbpp |
  |---|---|---|
  | SAR | −5.64 | −7.60 |
  | TIES | −20.12 | |
  | Linear | −21.34 | |
  | RAM | −21.95 | |
  | Task arithmetic | −25.00 | |
  | DARE | −26.83 | |

- The same paper says that merging SFT-trained models "routinely produces merged models that surpass both parents" (§7). Fig. 5 shows smooth SFT loss landscapes at 1.5B. So the measured failure is specific to RLVR.
- The parents' own scores look wrong, which points to a harness or answer-format problem:
  - the maths parent scores only 58.6 on GSM8K;
  - the coder scores 4.76 on GSM8K;
  - the coder's MATH score (57.32) is higher than the maths parent's (52.84).
- The authors blame near-orthogonal, sparse RL updates. That contradicts this file's §3 heuristic (from 2607.16062) that small, orthogonal deltas merge well.

**Notes on row 4 (2503.20641).** Sens-Merging against R1-1.5B [D]:

| Benchmark | Score change | Output length |
|---|---|---|
| GSM8K | +4.5 | 8.1× shorter |
| MATH500 | +0.2 | 5.3× shorter |
| AIME24 | −3.3 (1 of 30 problems) | 4.3× shorter |

- Task arithmetic and TIES lose 10 AIME24 points, which is 3 problems.
- This file's own gate (§7) says the 2σ for an AIME-30 difference is about 21–26 points. So none of these AIME differences is significant.
- Only plain averaging truly collapses: GSM8K 26.6, MATH500 12.2.
- The authors still conclude that "smaller models struggle to learn long CoT reasoning ability through model merging". But their §5.1 also says the merges "remain effective on simple tasks".
- Ledger #16's "−20" is the averaging collapse, listed next to AIME differences that are within noise.

**Notes on row 5.** The three papers show three different things:
- 2606.18521: a merge failure specific to RLVR.
- 2503.20641: an AIME-only gap that is within noise, plus the collapse of plain averaging.
- 2410.03617: a gap of 0.06–0.10 (normalised) on T0 held-in tasks.

They agree only on the weaker claim that merging gets worse as models get smaller. That claim is also backed by the 2509.24244 scaling law, where the loss floor falls with model size. Keep [R] for that weaker claim only.

#### LoRA and other parameter-efficient methods (§0.4, §1)

| # | Claim (file section) | Verdict | Source checked | Correction or note |
|---|---|---|---|---|
| 6 | Under RLVR at 1.5B: DoRA 46.6, full fine-tuning 44.9, LoRA r=32 42.5, PiSSA 0.2 (§0.4, §1). | confirmed [A] | 2512.23165 Table 3 | See the notes after this table. |
| 7 | "LoRA is fine for RL" (§0.4); ledger #4 recommends LoRA or DoRA r=16–32 for RL. | corrected | 2512.23165 Tables 3 and 5 | In the only controlled study at this scale, LoRA r=32 captured +2.0 of full fine-tuning's +4.4 points (45%) [D]. DoRA captured 139%, AdaLoRA 84% and LoRA+ 77%. Prefer DoRA or LoRA+ (merged before conversion), or full fine-tuning at 0.8B and 2B. Treat plain LoRA for RL as unproven at our scale. |
| 8 | LoRA vs full fine-tuning table (§1, 2405.09673). | confirmed, with two slips | 2405.09673 | See the notes after this table. |
| 9 | Proportional rank allocation scores 70.0 against 74.5 for uniform rank, with an importance ratio of 2.17×, so "Do not use adaptive rank" (§1, line 124). | numbers confirmed [A]; recommendation overclaimed | 2605.07366; 2512.23165 Table 3 | See the notes after this table. |
| 10 | Hybrid-LoRA scores +4.36% on average (up to +5.65%) and "closely matches" full fine-tuning with a 10% full fine-tuning module budget (§1, ledger #5). | confirmed [A] | 2605.18822 abstract and §4 | The gain is *relative* to the strongest PEFT baseline. Bases were Qwen-2.5 1.5B, 3B and 7B Instruct. Single group. |

**Notes on row 6 (2512.23165).**
- Setting:
  - training: R1-Distill-Qwen-1.5B, DAPO, G=8, LR 1e-5, 1,024 steps, 16k completion tokens;
  - evaluation: temperature 0.6, top-p 0.95, 32k maximum tokens;
  - a single seed (42).
- Context the file leaves out:
  - The untrained base scores 40.5.
  - LoRA r=1 scores 40.5 too, a gain of zero.
  - LoRA r=16 (43.9) beats r=32 (42.5). Rank does not help monotonically, which suggests noise.
  - At 7B, DoRA and LoRA+ score 55.0 against LoRA's 54.8.

**Notes on row 8 (2405.09673).**
- In code instruction tuning, full fine-tuning's 0.497 comes at **epoch 8**; at epoch 4 it scores 0.470. LoRA r=256's 0.498 at epoch 4 is reported correctly, so LoRA looks even better than the file says.
- The forgetting row should read r=64 0.510 at epoch 16 (the file says 0.509). The best LoRA there is r=16 at 0.609, against 0.414 for full fine-tuning.
- The maths continued-pretraining comparison (0.203 against 0.293) sets LoRA at 16B tokens against full fine-tuning at 20B tokens.

**Notes on row 9 (2605.07366).**
- The authors call the work preliminary: a single seed, a single task (GSM8K) and an evaluation set of n=200.
- The standard error per arm is 3.1–3.2 points. The unpaired standard error of the difference is 4.47 points, so the 4.5-point gap is about 1.0σ [D].
- AdaLoRA scored 44.2 in 2512.23165, above LoRA's 42.5.
- Restate the recommendation as: "no evidence that adaptive rank helps; uniform rank is the simple default".

#### llama.cpp serving and the 6 GB budget (§0.1, §2)

| # | Claim (file section) | Verdict | Source checked | Correction or note |
|---|---|---|---|---|
| 11 | A runtime LoRA is applied unmerged on every token (§0.1, §2). | confirmed [S] | llama.cpp `src/llama-graph.cpp:1917` (`build_lora_mm`) | `res = W·x; res += scale·B(A·x)` for each adapter. |
| 12 | Adapters are set per context (§2.3). | confirmed [S] | `include/llama.h` about line 756; `src/llama-context.cpp:1816` | `set_adapters_lora` also sets `sched_need_reserve = true`, so every switch forces the compute graph to be reserved again. The core library does **not** clear KV or recurrent memory; clearing is the server's policy (row 13). |
| 13 | Changing a non-aLoRA adapter makes the server discard the slot's prompt cache (§0.1, §2.2). | confirmed [S] | `tools/server/server-common.cpp:299, 312` | `lora_all_alora` returns false for an empty adapter set, so going from an aLoRA to no adapter also clears the cache. emp-infer will not run llama-server, so this is a rule our sidecar must implement, not behaviour it inherits. |
| 14 | "An adapter whose tensor names do not match the base is **silently skipped**" (lines 61 and 198). | **refuted** | `src/llama-adapter.cpp:333–335, 366–371, 457`; `convert_lora_to_gguf.py:246–262` | See the notes after this table. |
| 15 | `llama-cpp-2` exposes only a single adapter per context (open question 3). | confirmed [S] | `llama-cpp-2` 0.1.161 `context.rs:368`; main (0.1.162) `context.rs:593` | `lora_adapter_set` passes exactly one adapter (n=1). There are no aLoRA wrappers. Several adapters, or aLoRA, need a fork or raw FFI. |
| 16 | Option D needs 5.35 GB (0.65 GB headroom) and option A 5.61 GB, both described as one model with "two `llama_context`s" (§0.1, §2.3, ledger #7). | corrected [S + D] | `src/llama-context.cpp:813` (scheduler created per `llama_context`) and `:960` (compute buffer logged per context); `fc_arith.py` | See the notes after this table. |
| 17 | At r=32 on the 2B, an unmerged adapter adds +5.9% decode bytes (§2 table). | corrected (minor) [D] | `fc_arith.py` | That figure assumes 4.85 bits per weight (1,141 MB). The real Q4_K_M file is 1.281 GB for 1.881 B parameters, or 5.45 bits per weight. Against the real file, r=32 adds +5.25%. The §1.3 table (2.6 / 5.3 / 10.5%) already uses the file size. |

**Notes on row 14.**
- At load time:
  - The loader throws `LoRA tensor '…' does not exist in base model (hint: maybe wrong base model?)`.
  - It also throws on a shape mismatch.
  - `llama_adapter_lora_init` catches the exception and returns failure.
- At conversion time, `convert_lora_to_gguf.py` fails in two ways:
  - It exits with "Unexpected name … Not a lora_A or lora_B tensor" on any other tensor. A DoRA `lora_magnitude_vector` therefore fails conversion loudly, which confirms "merge DoRA before conversion".
  - It raises `NotImplementedError` when asked to fuse LoRA pairs whose A matrices differ.
- The only silent path is a converter `filter_tensors` that returns None.
- So a name mismatch is a loud failure, not a silent no-op. Keep the sidecar's tensor-coverage check as defence in depth, but correct the hazard.

**Notes on row 16.**
- The file's script charges one 0.5 GB compute buffer per model, but compute buffers belong to each context.
- With two contexts, as the text describes:

  | Option | Total | Headroom |
  |---|---|---|
  | D | 5.85 GB | **+0.15 GB** |
  | A | 6.11 GB | **−0.11 GB**: does not fit with a 32k agent context |

- The script's "two slots" is really **one** context with `n_seq_max=2` and a unified KV. That keeps D at 5.35 GB, but per-context adapters (option A) are then impossible.
- B − D shrinks to 0.365 GB, so ledger #7's "saves 0.48 GB plus a compute buffer" is wrong: both options need two buffers.
- The 0.5 GB buffer is itself [U]:
  - Without flash attention, the 4B's attention-score (KQ) scratch at a 32k context and a 512-token batch is 1.07 GB.
  - llama.cpp master now defaults flash attention to AUTO (`llama-context.cpp:4534`), which avoids that.

#### Training cost (§1.4)

| # | Claim (file section) | Verdict | Source checked | Correction or note |
|---|---|---|---|---|
| 18 | Full fine-tuning the 2B needs about 30 GB of "optimiser state", and SFT on 1B tokens takes 7.0–9.1 GPU-hours (§0, §1.4). | confirmed [D]; wording corrected | `fc_arith.py` | 1.881e9 parameters × 16 B = 30.1 GB. The 16 B per parameter are bf16 weights 2 + gradients 2 + fp32 master copy 4 + Adam's two moments 4 + 4, so this is weights, gradients and optimiser state together, with activations on top. The 6·N·D FLOP estimate at 35–45% utilisation of an H100 gives 7.05–9.06 hours. |

#### Retention and merge-back (§3, §4)

| # | Claim (file section) | Verdict | Source checked | Correction or note |
|---|---|---|---|---|
| 19 | SynthSelf: acquisition 56.4 against 52.2 for SFT, retention 41.7 against 40.5, using "a slightly larger same-family aligner" (§4, line 399). | numbers confirmed [A]; aligner corrected | 2610.13113 Table 1 | See the notes after this table. |
| 20 | Merge-back gives up to +11.0% on the target task, an average 0.7% out-of-distribution drop, and costs under $10 (§0.3, §3). | confirmed [A] | 2607.14895 v2: abstract and body | See the notes after this table. |
| 21 | Model averaging gives the best alignment/forgetting Pareto front on OpenLLaMA-3B (§0.3). | confirmed [A] | 2309.06256 §4–§6 (HMA in §6) | Corroborated on Mistral-7B in the same paper, by the same group. |
| 22 | A hard-coded WiSE-FT α can wipe out task gains, so sweep it (§3, §7). | confirmed [A] | 2612.03595 Table 4 and line 174 | See the notes after this table. |
| 23 | aLoRA gives "58× lower end-to-end latency and over 100× better time to first token" (§2, ledger #9). | corrected | 2512.17910 | Measured with a **65k-token prompt** on H100 vLLM. The authors say the speedup "scales with prompt length and model size", so at our 1–4k-token prompts it is far smaller. The arXiv id implies December 2025, not 2025-11. |

**Notes on row 19 (2610.13113).**
- The aligners were Qwen2.5-7B and 14B rewriting for 0.5B, 1.5B and 3B students. That is several times larger, not "slightly larger".
- Every cell is full fine-tuning at LR 5e-5 for 2 epochs with a single seed (42).
- ASFT retains slightly more (41.8).
- In this paper, SynthSelf beats on-policy distillation by 9.3–16.9 acquisition points. That sits uneasily with this file's on-policy-first advice for retention.
- Using a 4B aligner for a 2B student is an untested extrapolation.

**Notes on row 20 (2607.14895).**
- The models are 7B–15B: OpenThinker 7B, R1-Distill-Qwen 7B, Olmo3 7B and Apriel 15B. The tasks are Rust coding and summarisation.
- The mixing ratio is the largest that keeps reasoning intact, found by binary search.
- The Hugging Face papers API still shows v1, which said "less than $3".
- Nothing below 7B is shown.

**Notes on row 22 (2612.03595).**
- LLaMA-2-7B with LoRA:
  - tuned GSM8K 53.8 → 36.9 with WiSE-FT at α = 0.5;
  - retention 57.3 → 59.0.
- With full fine-tuning, GSM8K falls 65.5 → 51.0.
- Scaling the top "intruder" direction by 0.3 cuts forgetting by 33.3% for a 0.1% task drop.
- This supports §7's sweep-and-gate procedure.

#### Can a 2B beat a 20B? (§9)

| # | Claim (file section) | Verdict | Source checked | Correction or note |
|---|---|---|---|---|
| 24 | LoRA Land: fine-tunes beat GPT-4 by 10 points on average; "Those were 7B-class bases, not 2B" (§9, line 632). | corrected | 2405.00732 | See the notes after this table. |
| 25 | gpt-oss-20b scores 6.7% on SimpleQA (§9). | confirmed | 2508.10925 Table 9 | Accuracy 0.067 with a hallucination rate of 0.914, without browsing. The 20B is also poor at stored facts, so on retrieval-backed in-app tasks its edge is reasoning and format, not knowledge. |

**Notes on row 24 (2405.00732).**
- The bases included Phi-2 (2.78B), Gemma-2B and Gemma-2B-it.
- At about 2.5B the result is **parity**:

  | Model | Average score |
  |---|---|
  | Fine-tuned Phi-2 | 0.677 (+0.016 over GPT-4; wins 22 of 31 tasks) |
  | GPT-4 | 0.661 |
  | Fine-tuned Gemma-2B | 0.657 (−0.004) |
  | Fine-tuned Gemma-2B-it | 0.645 |
  | GPT-3.5 | 0.599 |

- The setup was rank 8 and 4-bit, on 2024 tasks that are mostly classification and extraction.
- This is the most direct evidence for "a narrow 2B ≈ a big general model", and it says parity, not dominance.

**Other confirmations [A].**
- OPDArena (2610.25651): students of RLVR-trained teachers keep their abilities, while students of SFT-trained teachers "incur greater capability loss". The same paper also finds that "stronger teacher OOD capabilities can accompany greater student forgetting" (§4.1).
- Merging scaling law (2509.24244): it covers 10,866 merged models from 0.5B to 72B. The loss floor falls with model size and the tail shrinks as 1/(k+b). It measures cross-entropy loss, not task accuracy.
- 2607.16062 (Qwen3-8B, AppWorld): specialists, merges and the jointly trained model fall in one band on the 168-task test set that cannot be told apart statistically. The authors call this the "noise wall". The cosine between updates is 0.06–0.10. "≈ joint RL" means "cannot be distinguished", not "matches".
- TinyLoRA (2602.04118): with Qwen2.5-7B-Instruct on GSM8K, RL takes the base from 76% to 91% with 13 trainable parameters and to 95% with 120. The authors say low-parameter adaptation works better with larger models, so do not carry the result over to 2B.
- Apple foundation models (2407.21075, 2507.13575): adapters are rank 16 and "10s of megabytes", and "a new adapter must be trained for each new version of the base model".
- PTM (2410.12937): 50–95% training-efficiency gain and "nearly all" general skills kept.
- 2611.34579 (retention-tuned SFT): includes Llama-3.2-1B; lower learning rate and batch size reduce forgetting.
- Codebase claim (§8, "emp-infer"): **unverifiable as a current fact**. `/home/user/ultra-note` has no `emp-infer` crate and no `llama-cpp-2` dependency. The workspace crates are emp-crypto, emp-finance, emp-integrations, emp-sheets and emp-store, plus the app crate. Every "fix the sidecar" item is a requirement for a crate that does not exist yet.

### F2. Overclaims

1. **"Do not build the product by merging separately trained specialists at 1–2B" (§0.2, ledger #16).**
   - The direction is right: training one multitask model beats merging at 1B, by 0.06–0.10 normalised on T0 tasks.
   - But the evidence is presented as stronger and broader than it is:
     - the strongest failure is specific to RLVR, and its parent scores are anomalous;
     - the long-CoT evidence rests on AIME differences of 1–3 problems out of 30;
     - the "[R]" label joins unlike findings.
   - Merging SFT specialists at 2B has not been shown to fail. 2606.18521 says it works at 1.5B–7B.
2. **"Silently skipped"** adapter tensors (lines 61 and 198). Wrong: llama.cpp throws at load, and the converter exits.
3. **"LoRA is fine for RL" (§0.4).** In the only controlled 1.5B study, LoRA r=32 got 45% of full fine-tuning's gain, from a single seed.
4. **"Do not use adaptive rank" (§1).** It rests on a 1σ difference from a self-described preliminary, single-seed study with n=200.
5. **"58× / >100×" for aLoRA.** These hold at 65k-token prompts on vLLM, not at our prompt lengths or on llama.cpp.
6. **"Slightly larger aligner" (§4).** The aligners were 7B and 14B rewriting for 0.5–3B students.
7. **6 GB budget (§2.3, ledger #7).** Option A's 0.39 GB headroom and the claim "saves 0.48 GB plus a compute buffer" ignore that each context has its own compute buffer. A does not fit at 32k.
8. **"Beats 20B" (§9, line 642)**: "a specialised 2B should match or beat an unspecialised 20B-class open model … on our in-app suites".
   - The only direct evidence at about 2.5B (LoRA Land, 2024) is **parity** with GPT-4 on narrow, mostly classification tasks, not a margin.
   - A 20B fine-tuned on the same data would very likely beat the 2B again.
   - Restate it as a testable hypothesis with a pre-registered comparison:
     - the same grammar, tools, prompts and retrieval for both models;
     - the 20B both unspecialised and, where affordable, LoRA-tuned on the same data;
     - report the margin with paired 2σ.
   - The rest of §9 (no route to 20B-level MMLU-Pro, GPQA or SimpleQA) is honest and stands.

### F3. What the research missed

**Major**

1. **SFT and RLVR merges behave differently (2606.18521 §7, Figs 1 and 5).**
   - Merging SFT-trained skills works at 1.5B–7B in that paper.
   - The plan bans every specialist merge at 1–2B. Instead it should ban only merges of RLVR-trained specialists, and run one cheap test of merging SFT skills at 2B before ruling it out.
2. **Each context has its own compute buffer (llama.cpp `llama-context.cpp:813` and `:960`).**
   - Option A does not fit in 6 GB with a 32k agent context, and option D's headroom is 0.15 GB.
   - Ways to fit:
     - one context with `n_seq_max=2` and a unified KV;
     - flash attention on;
     - a 16k agent context;
     - or the 2B base.
3. **Long-to-short merging is a useful tool for the CPU tier (2503.20641 Table 2).**
   - At 1.5B, Sens-Merging kept MATH500 (+0.2) and GSM8K (+4.5) while producing 5.3–8.1× fewer tokens.
   - On a CPU, decode tokens *are* the latency, so this should be a gated candidate rather than a cited failure.
4. **LoRA Land has direct evidence at 2–3B (2405.00732).**
   - Phi-2 and Gemma-2B fine-tunes reached GPT-4 parity on 31 narrow tasks.
   - This is the realistic ceiling for "beats 20B": parity on narrow structured tasks, at 4-bit.
5. **The converter cannot fuse LoRA pairs with different A matrices (`convert_lora_to_gguf.py:246–262`).**
   - Qwen3.5 GGUFs fuse projections (`wqkv_z` for the GDN qkv+z, `ssm_beta_alpha_cat`).
   - A PEFT LoRA trained on the separate Hugging Face projections may not convert to a runtime GGUF adapter at all.
   - That makes the runtime-adapter paths (option A, aLoRA packs) harder than the file implies, and "merge before convert" mandatory rather than preferred. [S]; I did not run the conversion.

**Minor**

6. **Every adapter switch forces the compute graph to be reserved again** (`sched_need_reserve`), a latency cost even without clearing the cache. Fixed adapters per context avoid it.
7. **SynthSelf beat on-policy distillation by 9–17 acquisition points**, which is in tension with the on-policy-first retention advice.
8. **The PEFT-for-RL ranking (DoRA > full > LoRA) comes from one seed.** Replicate it on our base before choosing.
9. **2607.16062's "merge ≈ joint" lies inside its own noise wall.**
10. **2606.18521's parent models score oddly** (coder 4.76 on GSM8K; coder above the maths parent on MATH). This is a possible evaluation artefact.
11. **OPDArena: a stronger teacher can increase student forgetting.** Choose teachers by out-of-distribution shift, not raw strength.
12. **The 2410.03617 tasks are T0 held-in, not tool use or agents.** The 0.97 "two-way mix" figure in §2.3 is a T0 number.
13. **emp-infer and the `llama-cpp-2` dependency do not exist yet.** Budget the sidecar as new work, pinned to `llama-cpp-2` ≥ 0.1.161, whose adapter API is single-adapter.

### F4. Arithmetic (our derivation, actually run)

Command: `nice -n 19 python3 -I work-merging-adapters/fc/bin/fc_arith.py`

```python
# Fact-check arithmetic (our derivation). Standard library only.
import math
M = {
 "0.8B": dict(h=1024, ffn=3584, L=24, nA=6, nq=8, nkv=2, hd=256, gk=16, gv=16, dk=128, dv=128, V=248320, q4=0.48e9),
 "2B":   dict(h=2048, ffn=6144, L=24, nA=6, nq=8, nkv=2, hd=256, gk=16, gv=16, dk=128, dv=128, V=248320, q4=1.281e9),
 "4B":   dict(h=2560, ffn=9216, L=32, nA=8, nq=16, nkv=4, hd=256, gk=16, gv=32, dk=128, dv=128, V=248320, q4=2.741e9),
}
def mats(m):
    h=m["h"]; nG=m["L"]-m["nA"]
    gdn=[(h,2*m["gk"]*m["dk"]+m["gv"]*m["dv"]),(h,m["gv"]*m["dv"]),(h,m["gv"]),(h,m["gv"]),(m["gv"]*m["dv"],h)]
    att=[(h,2*m["nq"]*m["hd"]),(h,m["nkv"]*m["hd"]),(h,m["nkv"]*m["hd"]),(m["nq"]*m["hd"],h)]
    mlp=[(h,m["ffn"]),(h,m["ffn"]),(m["ffn"],h)]
    return [(i,o,nG) for i,o in gdn]+[(i,o,m["nA"]) for i,o in att]+[(i,o,m["L"]) for i,o in mlp]
def kvgb(m,ctx): return (m["nA"]*m["nkv"]*m["hd"]*4*ctx + (m["L"]-m["nA"])*m["gv"]*m["dk"]*m["dv"]*4)/1e9
r32={k:sum(32*(i+o)*c for i,o,c in mats(m))*2/1e9 for k,m in M.items()}
four=M["4B"]; eight=M["0.8B"]
base = {
 "A": four["q4"]/1e9+2*r32["4B"]+kvgb(four,32768)+kvgb(four,4096)+0.8,
 "B": four["q4"]/1e9+kvgb(four,32768)+eight["q4"]/1e9+kvgb(eight,4096)+0.8,
 "C": 1.575+kvgb(M["2B"],32768)+eight["q4"]/1e9+kvgb(eight,4096)+0.8,
 "D": four["q4"]/1e9+kvgb(four,32768)+kvgb(four,4096)+0.8,
}
nbuf_file = {"A":1,"B":2,"C":2,"D":1}   # as in lora_arith.py
nbuf_ctx  = {"A":2,"B":2,"C":2,"D":2}   # one compute buffer per llama_context
print("6 GB options: total GB (file: buffers per model) -> (fact-check: buffers per context)")
for k in "ABCD":
    a=base[k]+0.5*nbuf_file[k]; b=base[k]+0.5*nbuf_ctx[k]
    print(f"  {k}: file {a:.2f} (headroom {6-a:+.2f})  per-context {b:.2f} (headroom {6-b:+.2f})")
print(f"  B - D with per-context buffers: {base['B']-base['D']:.3f} GB "
      f"(0.8B file {eight['q4']/1e9:.3f} + 0.8B 4k state {kvgb(eight,4096):.3f} - 4B 4k state {kvgb(four,4096):.3f})")
# KQ scratch without flash attention, one prefill ubatch of 512 at 32k context, f32
for k in ("2B","4B"):
    m=M[k]; kq=32768*512*m["nq"]*4/1e9
    print(f"  {k}: KQ scratch w/o flash-attn at n_ctx=32768, n_ubatch=512: {kq:.2f} GB")
# Effective bits per weight of the Q4_K_M files
for k,m in M.items():
    n=sum(i*o*c for i,o,c in mats(m))+m["V"]*m["h"]
    print(f"{k}: params (linear+tied embed) {n:,}; file {m['q4']/1e9:.3f} GB -> {m['q4']*8/n:.2f} bpw")
m=M["2B"]; n=sum(i*o*c for i,o,c in mats(m))+m["V"]*m["h"]
lb=sum(32*(i+o)*c for i,o,c in mats(m))*2
print(f"2B r=32 adapter {lb/1e6:.1f} MB: vs 4.85-bpw base {n*4.85/8/1e6:.0f} MB -> {100*lb/(n*4.85/8):.2f}%; vs actual file {100*lb/m['q4']:.2f}%")
print(f"2B full-FT state (bf16 w 2 + bf16 grad 2 + fp32 master 4 + Adam m 4 + v 4 = 16 B/param): {n*16/1e9:.1f} GB")
for eff in (0.35,0.45):
    print(f"  SFT 1B tokens on 2B at MFU {eff}: {6*n*1e9/(989e12*eff)/3600:.2f} H100-h")
# Benchmark noise
def se(p,n): return math.sqrt(p*(1-p)/n)
s1,s2=se(0.70,200),se(0.745,200)
print(f"2605.07366 n=200: SE {100*s1:.2f}/{100*s2:.2f} pts; unpaired SE of diff {100*math.hypot(s1,s2):.2f}; 4.5-pt gap = {4.5/(100*math.hypot(s1,s2)):.2f} sigma")
for p in (0.1,0.2,0.5):
    print(f"AIME-30 p={p}: SE {100*se(p,30):.1f} pts; 1 problem = {100/30:.1f} pts")
# 2512.23165 Table 3 shares of the full-FT gain (base 40.5, full 44.9)
for name,v in (("LoRA r32",42.5),("DoRA",46.6),("LoRA+",43.9),("AdaLoRA",44.2),("LoRA r16 (T5)",43.9),("LoRA r1 (T5)",40.5)):
    print(f"  {name}: gain {v-40.5:+.1f} = {100*(v-40.5)/(44.9-40.5):.0f}% of full-FT gain")
# 2606.18521 Table 4: merges vs coder parent (HumanEval 36.58, mbpp 30.00)
for name,he,mb in (("linear",15.24,10.60),("TA",11.58,9.20),("TIES",16.46,10.80),("DARE",9.75,11.60),("RAM",14.63,12.00),("SAR",30.94,22.40)):
    print(f"  {name}: HumanEval {he-36.58:+.2f}, mbpp {mb-30.00:+.2f}")
# 2503.20641 Table 2: R1-1.5B vs Sens-Merging lengths and scores
for b,(lr,ls),(sr,ss) in (("GSM8K",(2744.3,340.3),(76.8,81.3)),("MATH500",(4510,852.8),(69.6,69.8)),("AIME24",(8952,2103),(20.0,16.7))):
    print(f"  {b}: length {lr/ls:.1f}x shorter, score {ss-sr:+.1f} ({(ss-sr)/(100/30):+.1f} problems if AIME)")
print(f"LoRA Land: Phi-2 0.677 - GPT-4 0.661 = {0.677-0.661:+.3f}; Gemma-2B 0.657 - 0.661 = {0.657-0.661:+.3f}")
```

Output:

```text
6 GB options: total GB (file: buffers per model) -> (fact-check: buffers per context)
  A: file 5.61 (headroom +0.39)  per-context 6.11 (headroom -0.11)
  B: file 6.21 (headroom -0.21)  per-context 6.21 (headroom -0.21)
  C: file 4.35 (headroom +1.65)  per-context 4.35 (headroom +1.65)
  D: file 5.35 (headroom +0.65)  per-context 5.85 (headroom +0.15)
  B - D with per-context buffers: 0.365 GB (0.8B file 0.480 + 0.8B 4k state 0.069 - 4B 4k state 0.185)
  2B: KQ scratch w/o flash-attn at n_ctx=32768, n_ubatch=512: 0.54 GB
  4B: KQ scratch w/o flash-attn at n_ctx=32768, n_ubatch=512: 1.07 GB
0.8B: params (linear+tied embed) 751,894,528; file 0.480 GB -> 5.11 bpw
2B: params (linear+tied embed) 1,881,276,416; file 1.281 GB -> 5.45 bpw
4B: params (linear+tied embed) 4,204,789,760; file 2.741 GB -> 5.22 bpw
2B r=32 adapter 67.3 MB: vs 4.85-bpw base 1141 MB -> 5.90%; vs actual file 5.25%
2B full-FT state (bf16 w 2 + bf16 grad 2 + fp32 master 4 + Adam m 4 + v 4 = 16 B/param): 30.1 GB
  SFT 1B tokens on 2B at MFU 0.35: 9.06 H100-h
  SFT 1B tokens on 2B at MFU 0.45: 7.05 H100-h
2605.07366 n=200: SE 3.24/3.08 pts; unpaired SE of diff 4.47; 4.5-pt gap = 1.01 sigma
AIME-30 p=0.1: SE 5.5 pts; 1 problem = 3.3 pts
AIME-30 p=0.2: SE 7.3 pts; 1 problem = 3.3 pts
AIME-30 p=0.5: SE 9.1 pts; 1 problem = 3.3 pts
  LoRA r32: gain +2.0 = 45% of full-FT gain
  DoRA: gain +6.1 = 139% of full-FT gain
  LoRA+: gain +3.4 = 77% of full-FT gain
  AdaLoRA: gain +3.7 = 84% of full-FT gain
  LoRA r16 (T5): gain +3.4 = 77% of full-FT gain
  LoRA r1 (T5): gain +0.0 = 0% of full-FT gain
  linear: HumanEval -21.34, mbpp -19.40
  TA: HumanEval -25.00, mbpp -20.80
  TIES: HumanEval -20.12, mbpp -19.20
  DARE: HumanEval -26.83, mbpp -18.40
  RAM: HumanEval -21.95, mbpp -18.00
  SAR: HumanEval -5.64, mbpp -7.60
  GSM8K: length 8.1x shorter, score +4.5 (+1.3 problems if AIME)
  MATH500: length 5.3x shorter, score +0.2 (+0.1 problems if AIME)
  AIME24: length 4.3x shorter, score -3.3 (-1.0 problems if AIME)
LoRA Land: Phi-2 0.677 - GPT-4 0.661 = +0.016; Gemma-2B 0.657 - 0.661 = -0.004
```

### F5. Revised ranked technique ledger

Changes from §8 are marked with ↑, ↓ or NEW.

| # | Technique | Expected effect at 1–2B | Evidence after fact-check | Tier |
|---|---|---|---|---|
| 1 | One multitask checkpoint per tier; every LoRA or DoRA merged in BF16 before GGUF conversion; no runtime adapters in v1 | Avoids the cache clear (server) and graph re-reservation (core) on switches. Multitask training beats merging by 0.06–0.10 normalised at 1B | Strong, strengthened: the converter cannot fuse LoRA pairs with different A matrices or convert DoRA | Both |
| 2 | Merge-back toward the parent (WiSE-FT, HMA or LiNeS), sweeping α and gating it | Recovers general skills at little cost to the target. A fixed α=0.5 can wipe out 14.5–16.9 task points (2612.03595) | Moderate at 3B–15B (2309.06256, 2607.14895, 2612.03595); untested at 2B | Both |
| 3 | Retention-aware SFT: low learning rate and batch size, a replay mix, SynthSelf-style target rewriting by a larger same-family model | +4.2 acquisition and +1.2 retention against SFT (aligners 7B/14B) | Moderate, single seed; the aligner size is untested | Both |
| 4 ↑ | Full fine-tuning for SFT **and RL** on 0.8B and 2B; DoRA or LoRA+ (merged) for RL on the 4B; plain LoRA r=32 demoted | Full fine-tuning +4.4; DoRA +6.1; LoRA +2.0 over a 40.5 base (1.5B, DAPO) | Moderate–weak: one study, one seed | Both |
| 5 ↑ NEW | 6 GB GPU: one `llama_context` with `n_seq_max=2`, unified KV and flash attention, serving the agent and inline sequences from one merged 4B | 5.35 GB with one buffer; two contexts need 5.85 GB | [S + D]; measure on hardware | GPU |
| 6 | Quantisation-recovery adapter merged before quantisation | Estimated +3 to +10 at Q4 [U] | Moderate (Apple), none for Qwen3.5 | Both |
| 7 NEW | Long-to-short merge (Sens-Merging or TIES) to shorten reasoning on the CPU tier, gated on GSM8K and MATH500 with paired 2σ | 5–8× fewer tokens at equal GSM8K/MATH500 (1.5B, Table 2); AIME change within noise | Weak–moderate: one paper | CPU |
| 8 | A separate same-family 0.8B for inline use on CPU; on GPU see #5 | The GPU saving of B over D is 0.365 GB, not "0.48 GB plus a buffer" | [D] | CPU |
| 9 | Checkpoint averaging within a run (EMA, soup, Model Stock) | +0 to +2 | Weak for small LLMs | Both |
| 10 | Train-then-merge (PTM) for later packs | "Nearly all" general skills kept at 7B | Moderate at 7B | Next release |
| 11 ↓ | aLoRA skill packs | The gain shrinks at short prompts; `llama-cpp-2` sets one adapter; fused-tensor conversion is a blocker | Weak | Not v1 |
| 12 | NB-LoRA for SFT after RL | Unknown at 2B | Weak | Agent |
| 13 | Tool-schema versioning and Rust shims | Prevents regressions | Engineering | Agent |
| 14 ↑ NEW | One cheap test of merging **SFT** skill specialists at 2B (TIES or SAR), against the multitask model | Unknown; 2606.18521 §7 says SFT merges work at 1.5B–7B | Untested at our scale | Test only |
| — | Avoid: merging **RLVR** specialists at 1–2B; plain weight averaging of long and short reasoning models; PiSSA or MiLoRA for RL; learned LoRA routers | RLVR merges lose 5.6–26.8 HumanEval; averaging collapses (GSM8K 26.6); PiSSA 0.2 | Strong against | — |

### F6. Sources checked

**Papers** (submission dates from the arXiv id or abstract page):

| Group | arXiv ids |
|---|---|
| Merging | 2410.03617 (2024-10), 2606.18521 (2026-06), 2503.20641 (2025-03), 2509.24244 (2025-09), 2607.16062 (2026-07), 2609.32303 (2026-09) |
| PEFT and RL | 2512.23165 (2025-12-29), 2405.09673 (2024-05), 2605.07366 (2026-05), 2605.18822 (2026-05), 2602.04118 (2026-02), 2511.08567 (2025-11) |
| Retention and merge-back | 2610.13113 (2026-10-09), 2607.14895 (v2; 2026-07-16), 2309.06256 (2023-09), 2612.03595 (2026-12), 2611.34579 (2026-11), 2410.12937 (2024-10), 2410.17146 (2024-10), 2510.18874 (2025-10), 2610.25651 (2026-10) |
| Adapters and serving | 2407.21075 (2024-07), 2507.13575 (2025-07), 2405.00732 (2024-04-29), 2512.17910 (2025-12 by id), 2504.12397 (2025-04-16) |
| Baselines | 2508.10925 (2025-08; gpt-oss model card, Table 9) |

Not re-checked:
- 2604.01538 (arXiv HTML returned 404);
- 2401.05605;
- 2605.06654;
- 2607.04364.

These stay at the original researcher's label.

**Source code** (fetched 2026-12-15):
- llama.cpp master:
  - `include/llama.h`
  - `src/llama-context.cpp`
  - `src/llama-graph.cpp`
  - `src/llama-adapter.cpp`
  - `src/llama-model-loader.cpp`
  - `src/models/qwen35.cpp`
  - `tools/server/server-common.cpp`
  - `convert_lora_to_gguf.py`
- `llama-cpp-2`: tag 0.1.161 and main (0.1.162), `context.rs`.
- Model configs: the Qwen3.5-2B and 0.8B `config.json` from the earlier download (2B: hidden size 2048, FFN 6144, 24 layers of which 6 attention, 8 Q heads and 2 KV heads, head dimension 256, vocabulary 248,320, tied embeddings).

### F7. Facts worth keeping (for the main session; not saved to memory)

| Fact | Where it came from |
|---|---|
| The llama.cpp adapter loader throws on unknown tensor names and shape mismatches, and `convert_lora_to_gguf.py` exits on non-lora_A/lora_B tensors (DoRA magnitude) and on fusing LoRA pairs whose A matrices differ | llama.cpp master, read 2026-12-15 |
| `llama-cpp-2` 0.1.161 and 0.1.162 expose only a single-adapter setter per context | crate source, read 2026-12-15 |
| A `llama_context` owns its compute buffer; switching adapters forces graph re-reservation; flash attention defaults to AUTO | llama.cpp master, read 2026-12-15 |
| The repository has no emp-infer crate and no `llama-cpp-2` dependency | repository grep, 2026-12-15 |

---

## Gap-fill

This section researches the five major omissions listed in F3 (items 1–5). It was written on 2026-12-15 and only appends to the file; the sections above are unchanged. Where it disagrees with §0–§12 or with the fact-check (F1–F7), this section supersedes them.

**Method.**
- Primary sources were fetched by known arXiv id or source path and read. The evidence labels are the ones defined at the top of the file: [A] authors report, [R] independently reproduced, [S] source read, [D] our derivation (run), [U] unverified, [P] earlier file.
- llama.cpp master and the `llama-cpp-2` crate (main, version 0.1.162) were fetched again on 2026-12-15. The PEFT LoRA layer source (`src/peft/tuners/lora/layer.py`, main) was fetched the same day.
- All arithmetic is in two scripts run with `nice -n 19 python3 -I`. They are listed in G8 with their output (the LoRA Land parse is abridged).

**Limits of this pass.**
- The web-search budget for this run was exhausted, so no new searches were made. Papers were found only through ids already cited in the file or in the papers themselves.
- The Hugging Face file CDN refused range requests (403). The GGUF headers of published Qwen3.5 files could therefore not be read, and whether they contain fused tensors is unverified [U].
- No model was converted, loaded or run, and nothing was measured on a GPU. Every memory figure below is a derivation from source code [S + D], not a measurement.

### G0. What changes, in one table

| # | The fact-check said (F3) | The primary sources say | Change to conclusions |
|---|---|---|---|
| 1 | SFT merges work at 1.5B–7B (2606.18521 §7). Ban only RLVR merges and run one SFT-merge test at 2B | At 1.5B, that paper's own SFT pair **loses 6.1–16.3 GSM8K and 11.9–22.6 MATH points to the better parent**. At 7B the same kind of pair beats both parents on GSM8K. Independently, MergeBench (SFT specialists at 2–3B) keeps 76.8–80.7% of specialist quality when merging on a pretrained base and 91.6–98.6% on an instruct base, and multitask training is generally stronger in-domain | The ban narrows to RLVR merges, as proposed. The SFT-merge test is kept but its expected payoff is lowered, and it runs only on our post-trained instruct base. Multitask training stays the default |
| 2 | Compute buffers belong to each context. Option A needs 6.11 GB; D has 0.15 GB of headroom | Confirmed, with a further correction. The buffer is dominated by a **logits term of 248,320 × n_ubatch × 4 B = 0.509 GB at n_ubatch 512**, which llama.cpp reserves per context even when only one token's logits are needed. At default settings, two contexts need 6.09 GB for D and 6.35 GB for A | Neither A nor D fits as two contexts at default settings with a 32k agent context on a 6 GB GPU. One context with `n_seq_max=2`, a unified KV and flash attention needs 5.47 GB (5.22 GB with agent `n_ubatch` 256). Lowering the inline context's `n_ubatch` also rescues two contexts. On a 6 GB GPU at 32k, A and B are out |
| 3 | Long-to-short merging is a useful CPU-tier tool (Sens-Merging at 1.5B: 5.3–8.1× fewer tokens at parity) | An independent replication (AdaptThink, 16K budget) finds plain merging at 1.5B **loses 17.6 MATH500 points**. The "parity" in 2503.20641 is against an R1 baseline cut off at 10K tokens (69.6 there, 80.6 at 16K). The same group reports Sens-Merging at 1.5B 10.0 GSM8K points lower in its next paper. RL length control does better at 1.5B | Long-to-short merging is demoted to a cheap, gated test. It applies only to SFT-trained parent pairs and must be scored against the untruncated thinking parent. RL length control (AdaptThink, ThinkPrune, L1) becomes the CPU tier's length tool |
| 4 | LoRA Land: Phi-2 and Gemma-2B 4-bit fine-tunes reach GPT-4 parity on 31 narrow tasks; this is the ceiling for "beats 20B" | Phi-2 beats GPT-4 on **20 of 31 tasks (1 tie, 10 losses)**, not 22. GPT-4 was prompted zero- or single-shot in completion style and scored by strict regex, which depressed it: **GSM8K 0.373 under that protocol against 0.920 in GPT-4's own report**. Phi-2's losses are in code (−0.445), MMLU (−0.244) and other broad tasks. TinyAgent adds 1.1B evidence: 80.35% against GPT-4-Turbo's 79.08% on in-distribution function-call planning | The "beat 20B" answer keeps its shape but gets sharper. There is now direct 1–2B evidence for narrow tasks, and a warning that weakly prompted baselines manufacture wins. G7 restates the claim and the test protocol |
| 5 | The converter cannot fuse LoRA pairs with different A matrices; Qwen3.5 adapters may not be convertible at all | For Qwen3.5 the stock converter **skips fusion for LoRA tensors**, so it does not crash. It writes unfused names (`attn_qkv`, `attn_gate`, `ssm_beta`, `ssm_alpha`), which a fused base GGUF then **rejects loudly at load**. A separate **silent** hazard exists: rsLoRA and `alpha_pattern` adapters are mis-scaled (×0.177 at r=32). An exact fused adapter can be built by hand | "Merge before converting" stays the v1 rule, for corrected reasons. Runtime adapters are convertible with engineering work (G5), so the aLoRA blocker is downgraded from "may be impossible" to "custom conversion plus tests" |

### G1. SFT merges versus RLVR merges

**What 2606.18521 measured** (2026-06-16, KDD'26). The paper's Table 1 shows that lul-SFT and MiniMath are SFT models and that Aryabhata-1.0 and Satori-SFT-7B are SFT models. Table 2 (1.5B) and Table 3 (7B) each include one SFT pair next to the RLVR pairs. The §7 sentence the fact-check relied on reads: "In contrast, SFT model merging routinely produces merged models that surpass both parents" [S].

| Pair (SFT) | Benchmark | Parents | Best merge | Best merge minus better parent | Merges minus naive average [D] |
|---|---|---|---|---|---|
| 1.5B: lul-SFT & MiniMath on R1-Distill-1.5B (Table 2) | GSM8K | 60.12, 76.57 | TIES 70.50 | **−6.07** | TA −8.07; DARE +1.39; Linear +1.78; TIES +2.16 |
| | MATH | 40.82, 57.20 | Linear 45.34 | **−11.86** | −14.41 (TA) to −3.67 (Linear) |
| 7B: Aryabhata-1.0 & Satori-SFT-7B (Table 3) | GSM8K | 86.80, 86.17 | DARE 95.45 | **+8.65** | +4.42 to +8.97 |
| | MATH | 71.52, 45.54 | DARE 72.34 | +0.82 | +12.61 to +13.81 |

- So "surpass both parents" holds for the 7B pair on GSM8K. It does **not** hold for the 1.5B pair on either benchmark [A numbers, D deltas].
- The 1.5B base model is reported at GSM8K 57.24 and MATH 33.92, far below that model's usual scores. This matches F3 minor item 10 (odd parent scores) and points to a short generation budget [U]. Treat absolute numbers from this paper with care.
- Fig. 1 (7B, GSM8K) and Fig. 5 (1.5B activation landscape) are qualitative. Fig. 5 shows the merged model's curvature (−0.065) between the parents' (−0.128 and −0.036) [A]; it does not show a merged model beating its parents.

**Independent evidence: MergeBench** (2505.10833 v5, 2025-10-18; a different group) [A].
- Setup: SFT specialists for five domains (instruction following, maths, multilingual, coding, safety) on Gemma-2 and Llama-3.x bases. For 2–3B: learning rate 1e-5, 2 epochs, sequence length 4,096, global batch 128 (App. C.1).
- Table 8 reports normalised multitask performance, where 100 = the specialists' own scores:

| Base model | Best method | Task arithmetic | TIES |
|---|---|---|---|
| Gemma-2-2b (pretrained) | 76.8 (RegMean, L&S) | 70.3 | 61.7 |
| Gemma-2-2b-it | 91.6 (RegMean) | 89.9 | 87.0 |
| Llama-3.2-3B (pretrained) | 80.7 (RegMean) | 72.9 | 63.0 |
| Llama-3.2-3B-Instruct | 98.6 (TIES) | 93.9 | 98.6 |

- Starting from the instruct model instead of the pretrained one adds 14.8 points (Gemma) and 17.9 points (Llama) for the best method [D].
- The authors conclude that "model merging tends to perform better on stronger base models". They also find that coefficient tuning and sparsification "help preserve pretrained knowledge, often improving generalization compared to multi-task models", while "multi-task models generally achieve stronger in-domain performance". Validation tuning dominates the cost: TIES needs 30 hyperparameter combinations and RegMean needs its α tuned (Table 7).
- This agrees with 2410.03617 at 1B (0.86 for merging against 0.96 for multitask training, already in §0.2) [A].

**Decision.**
- **Ban merging RLVR-trained specialists at 1–2B** (as the fact-check proposed). The evidence is 2606.18521 Tables 2–4 and the HumanEval losses in F4.
- **SFT-specialist merging: one test, under these conditions.**
  - Start from our post-trained instruct checkpoint, never from the pretrained base. MergeBench's pretrained-base results (76.8–80.7) are below our gates.
  - Use RegMean, TIES and task arithmetic with validation-tuned coefficients.
  - Compare with a multitask model trained on the same data. Accept the merge only if it passes the §7 gates and is within noise of the multitask model in-domain.
  - Expected result: 90–99% of specialist quality, at or below the multitask model in-domain. The case where merging may win is post-release skill packs, where the original data mix is not at hand, and retention of base knowledge.
- **Link to G3.** R1-Distill-Qwen-1.5B, the "slow" parent in the long-to-short papers, is an SFT-distilled model (2606.18521 Table 1). Long-to-short merging is therefore an SFT-type merge. If our thinking model is RLVR-trained, merging it with a short-answer model falls under the RLVR ban.

### G2. Compute buffers in llama.cpp, and the 6 GB budget

**What the source says** (llama.cpp master, fetched 2026-12-15) [S].
- Each `llama_context` creates its own scheduler and compute buffer (`src/llama-context.cpp:813`, logged at `:960`). This was already confirmed in F1 row 16.
- The worst-case graph is reserved with `n_tokens = min(n_ctx, n_ubatch)` and `n_outputs_pp = min(n_tokens, cparams.n_outputs_max)` (`:884`).
- `n_outputs_max` defaults to `n_batch` when the parameter is 0 (`:364`; `include/llama.h:384`: "max outputs in a ubatch (0 = n_batch)").
- So by default every context reserves room for the output projection of a full ubatch: **n_vocab × n_ubatch × 4 B**. Qwen3.5 has a 248,320-token vocabulary, so this is 0.509 GB (485 MiB) at `n_ubatch` 512 [D].
- Corroboration [P]: a measured Gemma-4-E4B context logged a 619 MiB compute buffer. Its logits term is 262,144 × 512 × 4 B = 512 MiB, leaving 107 MiB (0.112 GB) for everything else. That remainder is used below as the central "other" estimate, bracketed by 0.05–0.15 GB [U].
- The logits *output* buffer that the caller reads (`output_reserve`, `:2714–2760`) lives in host memory (the device's host buffer type), not in VRAM. It starts at `n_seq_max` rows and grows on demand.
- Unified KV (`:440–451`):
  - With `kv_unified=true`, each sequence may use the whole cache (`n_ctx_seq = n_ctx`). An agent sequence of 32k and an inline sequence of 4k fit in one 36,864-cell cache.
  - With the default `false`, the cache is split equally (`n_ctx_seq = n_ctx / n_seq_max`). Giving the agent 32k would then need `n_ctx` = 65,536.
  - `llama.h:425–429` warns that a unified cache can be slower when sequences "do not share a large prefix".
- The recurrent state is sized `max(1, n_seq_max)` (`src/llama-model.cpp:3238, 3528`), so two sequences need two Gated-DeltaNet states. That is 0.050 GB each for the 4B [D].
- Bindings: `llama-cpp-2` 0.1.162 has `with_n_seq_max`, `with_n_ubatch`, `with_kv_unified` and `with_flash_attention_policy`, but **no setter for `n_outputs_max`** (`context/params/get_set.rs`). Using that lever from Rust needs a fork or raw FFI.

**Revised 6 GB table** [D; inputs as in F4: 4B Q4_K_M 2.741 GB, KV and state from the model dimensions, 0.8 GB reserved for the desktop; "other" = 0.112 GB, with the 0.05/0.15 bracket].

| Option (4B agent at 32k, inline at 4k) | Total GB (other 0.05 / 0.112 / 0.15) | Headroom at 0.112 |
|---|---|---|
| **D1. One context, `n_seq_max=2`, unified KV, flash attention, `n_ubatch` 512** | 5.41 / **5.47** / 5.51 | **+0.53** |
| D1b. Same, agent `n_ubatch` 256 | 5.15 / 5.22 / 5.25 | +0.78 |
| D2. Two contexts, both `n_ubatch` 512 (defaults) | 5.97 / **6.09** / 6.17 | **−0.09** |
| D2s. Two contexts, inline `n_ubatch` 128 | 5.59 / 5.71 / 5.79 | +0.29 |
| D2o. Two contexts, inline `n_outputs_max=1` (fork or FFI) | 5.46 / 5.58 / 5.66 | +0.42 |
| A2. Two contexts plus two r=32 adapters, defaults | 6.23 / 6.35 / 6.43 | −0.35 |
| A2s. Same, inline `n_ubatch` 128 | 5.85 / 5.97 / 6.05 | +0.03 |
| A2o. Same, inline `n_outputs_max=1` | 5.72 / 5.84 / 5.92 | +0.16 |
| B. 4B at 32k plus a separate 0.8B at 4k, defaults | 6.33 / 6.46 / 6.53 | −0.46 (5.92 at a 16k agent context) |
| Bs. Same, 0.8B `n_ubatch` 128 | 5.95 / 6.07 / 6.15 | −0.07 |
| C. 2B Q6_K at 32k plus 0.8B at 4k, defaults | 4.46 / 4.59 / 4.66 | +1.41 |

For comparison, under the old 0.5 GB-per-buffer assumption: D2 5.85, A2 6.11, D1 5.35. Without a unified KV, one context needs +0.94 GB more (n_ctx 65,536), so D1 must use `kv_unified=true`.

**What this changes.**
- §0.5 and §2.3 described the GPU inline tier as "one `llama_model` with two `llama_context`s … 5.35 GB". At default settings that layout needs **6.09 GB and does not fit**. The 5.35 GB figure needs a single context, and even then it is 5.47 GB once the vocabulary-sized logits reserve is counted.
- **Recommended for the 6 GB GPU: D1**, one merged 4B in one context with `n_seq_max=2`, `kv_unified=true` and flash attention on. Optionally set agent `n_ubatch` to 256 for a further 0.25 GB. This is ledger row 6.
- **Fallback: D2s**, two contexts with the inline context at `n_ubatch` 128. Inline prompts are short, so the smaller ubatch costs it little [U: measure]. This keeps separate decode streams.
- **Option A (per-context adapters) is out on a 6 GB GPU at 32k.** It fits only with the inline lever, by 0.03–0.16 GB, which is too thin for driver and desktop variance. **Option B** does not fit at 32k (6.46 GB) and is thin at 16k (5.92 GB). **Option C** fits comfortably.
- **The CPU tier pays the same reserve in system RAM.** A 2B agent context and a 0.8B inline context each reserve about 0.51 GB of logits at `n_ubatch` 512. Setting the inline context's `n_ubatch` to 128 frees about 0.38 GB of RAM on 8 GB laptops [D].

**Costs of the one-context layout** [S, with the latency effects U].
- Both sequences share one decode stream. The sidecar must co-batch inline and agent tokens in one `llama_decode` call (as llama-server does), or an inline keystroke waits for the agent's current ubatch.
- With a unified KV, attention runs over the whole 36,864-cell cache with masking. Only 8 of the 4B's 32 layers are attention layers. Measure inline decode speed with a resident 32k agent sequence before committing.
- Adapters are set per context, so one context means one adapter set. That rules out option A inside it, which is consistent with D: everything merged.
- **Measurement to run:** read the per-context "compute buffer size" log line (`llama-context.cpp:960`) on the target GPU with the shipped GGUF, at `n_ubatch` 512, 256 and 128.

### G3. Long-to-short merging for the CPU tier

**Three reports of merging R1-Distill-Qwen-1.5B (slow) with Qwen2.5-Math-1.5B (quick).** Cells show accuracy (average output tokens).

| Source | Budget | R1-1.5B parent | Task arithmetic | TIES | Sens-Merging | Other |
|---|---|---|---|---|---|---|
| 2503.20641 v2 Table 2 (Wu, Yao, Liu, Liu et al., 2025-05-23) | 10K slow / 8K quick (§4.1) | GSM8K 76.8 (2744); MATH500 69.6 (4510); AIME24 20.0 (8952) | 74.5 (550); 62.6 (1619); 10.0 (3395) | 75.9 (394); 64.2 (1102); 10.0 (2819) | **81.3 (340); 69.8 (853); 16.7 (2103)** | Average merge: 26.6; 12.2; 0.0 |
| ACM, 2505.14009 v2 Table 2 (Yao, Liu, Liu, … Wu, Song; 2025-11-14) | 10K / 8K (§4.1) | 76.6 (2743); 69.6 (4508); 20.0 (8952) | 74.5; 62.6; 10.0 | 75.7 (414); 66.2 (1039); 10.0 (2901) | **71.3 (720); 63.8 (1611); 13.3 (3547)** | ACM-TIES: 78.4 (962); 71.4 (1236); 10.0 (2689) |
| AdaptThink, 2505.13417 Table 1 (independent; 2025-05-19) | 16K, temperature 0.6, AIME averaged over 16 samples (§5.1) | 79.0 (978); **80.6** (4887); 29.4 (12073) | — | — | — | "ModelMerging (Wu et al. 2025)", a weighted average with Qwen2.5-Math-1.5B: 79.7 (603); **63.0** (2723); 18.1 (10337). AdaptThink (RL): 83.1 (480); 82.0 (1782); 31.0 (6679) |

**Findings.**
1. **Independent replication fails on MATH500.** Under AdaptThink's 16K budget, plain merging moves GSM8K by +0.7 but MATH500 by **−17.6** and AIME24 by −11.3, with 14–44% shorter outputs [R, D deltas].
2. **The "parity" baseline is truncated.** At a 10K cap, R1-1.5B scores 69.6 on MATH500; at 16K it scores 80.6. The merges' 62.6–69.8 match the truncated parent, not the real one [D, from A numbers].
3. **The same group reports Sens-Merging inconsistently.** With the same parents and caps, the GSM8K score is 81.3 in 2503.20641 and 71.3 in ACM (−10.0); MATH500 is 69.8 against 63.8. Neither paper explains the difference [A, flagged].
4. **ACM-TIES** (+1.6 GSM8K, +1.8 MATH500 at 2.9–3.7× fewer tokens; AIME24 −10.0, three problems) comes from the same group and has not been independently reproduced [A].
5. **RL length control works better at 1.5B.**
   - AdaptThink: +4.1 GSM8K, +1.4 MATH500 and +1.6 AIME24 with 51%, 64% and 45% shorter outputs (Table 1; the authors' own method) [A].
   - ThinkPrune (2504.01296): halves R1-Distill-1.5B's AIME24 length with a 2% drop [A].
   - L1/LCPO (2503.04697): a 1.5B model matches GPT-4o at equal token budgets and beats S1 by up to 100% relative [A].
   - In AdaptThink's table, other training methods range from −1.0 to +2.0 average accuracy at 17.5–42.1% shorter (DPO-Shortest, DAST, O1-Pruner, TLMRE).

**CPU latency** at 12–18 tok/s decode (2B Q4 on 4 cores [P]) [D]:

| Output | Tokens | Seconds |
|---|---|---|
| R1-1.5B, MATH500 average | 4,510 | 251–376 |
| ModelMerging (AdaptThink replication), MATH500 | 2,723 | 151–227 |
| AdaptThink, MATH500 | 1,782 | 99–148 |
| TIES (2503.20641), MATH500 | 1,102 | 61–92 |
| Sens-Merging (2503.20641), MATH500 | 853 | 47–71 |
| AdaptThink, GSM8K | 480 | 27–40 |

**What this changes.**
- Long-to-short merging is demoted from a "gated candidate" (F5 row 7) to a **cheap test only**. The test has three conditions:
  - the long and short parents are SFT-trained from our same base (G1);
  - scoring uses at least a 16K budget against the untruncated thinking parent;
  - the merge must pass the §7 gates.
- **The CPU tier's length tool is RL length control during training** (an AdaptThink, ThinkPrune or L1-style length term). It goes in as a new ledger row (G6, row 5). Each new RL stage then also passes the existing gates.
- **Product context.** Rust computes all numbers, so long chains of thought matter for agent planning, not arithmetic. Even 853 tokens is 47–71 s on CPU. The CPU tier should default to short, non-thinking plans and give thinking a fixed token budget.

### G4. LoRA Land and narrow-task parity

**Setting** (2405.00732 v1, 2024-04-29) [S]:
- 310 LoRA fine-tunes: 10 base models × 31 tasks.
- Rank 8, 4-bit bitsandbytes quantisation, 40,000 steps at batch size 1, learning rate 0.002 (§3.4).
- Prompts are zero- or single-shot and completion-style. Answers are extracted by regex. Only the first 1,000 examples of large test splits are used (§3.2, §3.5).
- GPT-4 and GPT-3.5 are prompted the same way and are not fine-tuned.

**Our parse of Appendix Table 13** (fine-tuned scores, all 31 tasks) [D; the averages match the paper's Table 5]:

| Model (fine-tuned) | Average | Against GPT-4 (prompted): wins / ties / losses | Largest losses |
|---|---|---|---|
| Phi-2 | 0.677 | **20 / 1 / 10** | Magicoder→HumanEval −0.445; WNLI −0.254; MMLU −0.244; WikiSQL −0.229; HellaSwag −0.091; WinoGrande −0.091 |
| Gemma-2B | 0.657 | 18 / 1 / 12 | HumanEval −0.750; HellaSwag −0.408; WNLI −0.367; WinoGrande −0.339; MMLU −0.328 |
| Gemma-2B-it | 0.644 (paper prints 0.645) | 17 / 1 / 13 | HumanEval −0.677; HellaSwag −0.553 |
| GPT-4 (prompted) | 0.661 | — | — |
| GPT-3.5 (prompted) | 0.599 | — | — |

**Caveats that change how the result should be used.**
- **The GPT-4 baseline is depressed by the protocol.** Under LoRA Land's prompts GPT-4 scores **0.373 on GSM8K**, below GPT-3.5's 0.622. GPT-4's technical report gives 92.0% with 5-shot chain of thought (2303.08774 v6 Table 2, which also notes that part of the GSM8K training set was in GPT-4's pre-training mix) [S]. Wins of 0.01–0.10 on single tasks are within what a better prompt would recover.
- **The wins are narrow.** The paper's own summary: fine-tuned models win on "narrowly-scoped tasks, such as those within the GLUE benchmarks", while "GPT-4 continues to outperform fine-tuned models in 6 out of 31 tasks, particularly in broader, more complex domains such as Python coding and MMLU" (§5.4). That sentence is about the best fine-tune per task; for Phi-2 alone, 10 tasks lose.
- **Size still matters among fine-tuned models.** "Fine-tuned 7B models are almost always better than fine-tuned 2B models (29/31 tasks)" (§5.2).
- **Maths.** Fine-tuned Phi-2 reaches GSM8K 0.441, about half of GPT-4's own reported score [D].
- The fact-check's "wins 22 of 31" is corrected to 20 wins, 1 tie (customer_support) and 10 losses. §5.4's prose also swaps the GPT-4 and GPT-3.5 averages; Table 5 has GPT-4 0.661.
- Phi-2 has about 2.7B parameters; the paper groups it with the 2B models [U: not re-checked in this pass].

**TinyAgent** (2409.00608 v3, 2024-10-25) [A]:
- Data: 80K training plans for 16 macOS tools, generated by GPT-4-Turbo (about $500); 1K validation and 1K test plans from the same generator.
- Metric: success requires the plan's call graph to be isomorphic to the ground truth.
- Results (Tables 1–2):
  - TinyLlama-1.1B rose from 12.71% to 78.89% after fine-tuning, and to 80.06% with a fine-tuned DeBERTa tool retriever (about 3.97 tools per prompt, prompt length 1,397 against 2,762 tokens).
  - At 4-bit it scores **80.35% against GPT-4-Turbo's 79.08%** (GPT-3.5: 65.04%), with 0.68 GB of weights and 2.9 s latency.
- Caveats: the margin is 1.27 points on 1,000 items, about one standard error [D]. The test set is in-distribution synthetic data from the same generator.

**What this changes.** §9 said LoRA Land's evidence was "7B-class bases, not 2B". There is in fact direct evidence at about 2B (Phi-2, Gemma-2B) and at 1.1B (TinyAgent). Both are on narrow, structured, in-distribution tasks against **prompted** frontier models. G7 restates the claim.

### G5. LoRA conversion with Qwen3.5's fused tensors

**What the source does** (llama.cpp master, 2026-12-15) [S]:

| Step | Behaviour | Where |
|---|---|---|
| Base conversion | `Qwen3_5TextModel._SHARED_INPUT_MERGES` always fuses, in linear-attention layers only, (`attn_qkv`, `attn_gate`) → `attn_qkv_gate` (C++ field `wqkv_z`) and (`ssm_beta`, `ssm_alpha`) → `ssm_beta_alpha_cat`. The fused tensor is `[a ∣ b]`. There is no CLI flag | `conversion_qwen.py:528–545, 766–769` |
| Exceptions to fusion | Skipped for pre-quantised checkpoints, preserved FP8, Hadamard-folded checkpoints, and **any tensor with `get_lora_A_B` (LoRA tensors)** | `conversion_qwen.py:532` |
| LoRA conversion | `convert_lora_to_gguf.py` passes `LoraTorchTensor` objects (which have `get_lora_A_B`), so it writes the **unfused** names `attn_qkv`, `attn_gate`, `ssm_beta` and `ssm_alpha`. The `torch.cat` branch that raises `NotImplementedError` for different A matrices (`:246–262`) is not reached for these pairs. The q/k/v slices inside `in_proj_qkv` share one A, so that concatenation succeeds | `convert_lora_to_gguf.py:55, 246–262, 522`; `conversion_qwen.py:571–575` |
| Attention-layer QKV | Fused only with `--fuse-qkv` (default off) | `conversion_base.py:137, 949` |
| Loading the base | `wqkv_z` and `ssm_beta_alpha_cat` are created with `TENSOR_NOT_REQUIRED`. If absent, the loader falls back to the separate tensors. The graph applies `build_lora_mm` to whichever exists | `src/models/qwen35.cpp:92–104, 264–265, 403–404` |
| Loading an adapter | `model.get_tensor(name)` failing throws "LoRA tensor '…' does not exist in base model". Shapes are checked. There is no fused-name mapping | `src/llama-adapter.cpp:333–335, 363–375` |
| Adapter scale | `scale = adapter_scale × alpha / rank`, with rank = `b->ne[0]` per tensor. **`alpha == 0` means the scale is just `adapter_scale`** | `src/llama-adapter.h:52–56` |
| Alpha in the converter | One global `lora_alpha` is read from `adapter_config.json`. There is no handling of `use_rslora` or `alpha_pattern` (grep finds none). `rank_pattern` is safe, because rank is read per tensor | `convert_lora_to_gguf.py:413–431, 532–543` |
| PEFT's scale | `lora_alpha / math.sqrt(r)` when `use_rslora`, else `lora_alpha / r` | PEFT `src/peft/tuners/lora/layer.py:282–285` |

**Corrections to F3 item 5.**
- The stock converter does **not** fail for Qwen3.5 LoRAs. The failure moves to load time: an adapter targeting `in_proj_qkv`, `in_proj_z`, `in_proj_a` or `in_proj_b` loads against an unfused base but **throws against a fused base**. Stock conversion produces fused bases.
- That failure is loud. The **silent** hazard is different: an rsLoRA adapter is applied at alpha/r instead of alpha/√r. That is **×0.177 at r=32** (×0.250 at r=16, ×0.125 at r=64) [D]. Any `alpha_pattern` override is ignored.
- Whether published third-party Qwen3.5 GGUFs are fused is unverified [U]. We convert our own, so this matters only when testing against third-party files.

**Options if a runtime adapter is ever shipped** [D unless marked]:

| Option | How | Cost or risk |
|---|---|---|
| a. Merge before converting (**the v1 rule**) | Merge each LoRA or DoRA into BF16 weights, then convert and quantise | None at runtime. The merge is exact in fp64 (max error 2.3e-13 in our check) |
| b. Do not target the fused pairs | Exclude `in_proj_qkv`, `in_proj_z`, `in_proj_a` and `in_proj_b` | Loses 28.1% (2B) or 26.7% (4B) of an r=32 all-linear LoRA's parameters. On `in_proj_a`/`in_proj_b`, an r=32 LoRA is already 2.02× (2B) or 1.01× (4B) the size of the full matrices, so train those fully or freeze them |
| c. Unfused base GGUF | Convert the base with `_SHARED_INPUT_MERGES = ()` (a patched converter); the loader's fallback path accepts it | Two matmuls instead of one per fused pair in 18 (2B) or 24 (4B) Gated-DeltaNet layers; speed effect [U]. It also means maintaining a patch |
| d. Hand-built fused adapter | For each pair, A = [A₁; A₂] at rank r₁+r₂ and B = blockdiag(s₁B₁, s₂B₂). Write `lora_alpha = 0` so llama.cpp applies no further scale, and fold every tensor's own scale (alpha/r, alpha/√r or per-module alpha) into B | Exact: our fp64 check gives 0 error. The row order must match the base's fused `[a ∣ b]` layout, **including Qwen3.5's V-head reorder**. The stock converter already applies that reorder to the unfused LoRA B (`conversion_qwen.py:571–575`), so post-process its output instead of re-deriving it. A round-trip logits test is required |

**Required test for any runtime adapter.** Compare base-plus-adapter logits in llama.cpp against the PEFT-merged Hugging Face model on 32 fixed prompts, with a maximum |Δlogit| threshold. Fail the build if `adapter_config.json` has `use_rslora` or `alpha_pattern` unless the scales were folded (option d). This check would catch both the silent mis-scale and a wrong reorder.

### G6. Revised ranked technique ledger (supersedes F5)

Changes from F5 are marked ↑, ↓, NEW or "amended".

| # | Technique | Expected effect at 1–2B | Evidence after gap-fill | Tier |
|---|---|---|---|---|
| 1 | One multitask checkpoint per tier; every LoRA or DoRA merged in BF16 before GGUF conversion; no runtime adapters in v1 (amended reason) | Avoids cache clears, graph re-reservation and adapter-conversion hazards. Multitask training beats merging by 0.06–0.10 normalised at 1B, and multitask is "generally stronger in-domain" at 2–3B (MergeBench) | Strong. Reason corrected: fused bases reject stock-converted Qwen3.5 adapters at load, and rsLoRA/`alpha_pattern` scales are silently wrong | Both |
| 2 | Merge-back toward the parent (WiSE-FT, HMA or LiNeS), sweeping α and gating it | Recovers general skills cheaply. A fixed α=0.5 can cost 14.5–16.9 task points | Moderate at 3B–15B; untested at 2B | Both |
| 3 | Retention-aware SFT (low LR and batch, replay mix, SynthSelf-style rewriting) | +4.2 acquisition and +1.2 retention (7B/14B aligners) | Moderate, one seed | Both |
| 4 | Full fine-tuning for SFT and RL on 0.8B and 2B; DoRA or LoRA+ (merged) for RL on the 4B | Full fine-tuning +4.4, DoRA +6.1, LoRA +2.0 over a 40.5 base (1.5B, DAPO) | Moderate–weak, one seed | Both |
| 5 ↑ NEW | RL length control for any thinking mode (an AdaptThink, ThinkPrune or L1-style length term), and short non-thinking plans by default on CPU | At 1.5B: +1.4 MATH500 with 64% fewer tokens (AdaptThink); AIME24 length halved for −2% (ThinkPrune). On CPU: 4,887 − 1,782 = 3,105 fewer tokens per MATH500 answer, i.e. 3,105/18 = 173 s to 3,105/12 = 259 s saved | Moderate: authors' own results, several groups, 1.5B | CPU first, both |
| 6 amended | 6 GB GPU: one merged 4B in **one** context with `n_seq_max=2`, `kv_unified=true` and flash attention; agent `n_ubatch` 256–512. The sidecar co-batches the two sequences | 5.22–5.47 GB. Two contexts at defaults need 6.09 GB; fallback is two contexts with inline `n_ubatch` 128 (5.71 GB) | [S + D]; measure buffer sizes and inline latency on hardware | GPU |
| 7 | Quantisation-recovery adapter merged before quantisation | +3 to +10 at Q4 [U] | Moderate (Apple), none for Qwen3.5 | Both |
| 8 amended | A separate same-family 0.8B for inline use on CPU, with inline `n_ubatch` 128 | Saves about 0.38 GB of RAM of logits reserve | [S + D] | CPU |
| 9 | Checkpoint averaging within a run (EMA, soups, Model Stock) | +0 to +2 | Weak for small LLMs | Both |
| 10 | Train-then-merge for later packs | "Nearly all" general skills kept at 7B | Moderate at 7B | Next release |
| 11 ↓ | One test of merging **SFT** skill specialists, only on our post-trained instruct 2B, with RegMean, TIES or task arithmetic (validation-tuned), against multitask training | Expected 90–99% of specialists (MergeBench instruct 2–3B), at or below multitask in-domain | 1.5B SFT pairs lose 6–23 points to the better parent (2606.18521); 7B pairs gain | Test only |
| 12 ↓ | Long-to-short merge (TIES, Sens-Merging, ACM) | 3–8× fewer tokens in same-group reports; **MATH500 −17.6** in an independent replication | Weak and contested (same-group inconsistency, truncated baseline) | Test only, SFT parents only |
| 13 | aLoRA skill packs (amended) | The gain shrinks at short prompts. `llama-cpp-2` sets one adapter. Conversion is feasible via G5 option c or d | Weak | Not v1 |
| 14 | NB-LoRA for SFT after RL | Unknown at 2B | Weak | Agent |
| 15 | Tool-schema versioning and Rust shims | Prevents regressions | Engineering | Agent |
| 16 NEW | Adapter-conversion tests (logit round trip against PEFT-merged weights; reject rsLoRA/`alpha_pattern` unless folded; tensor coverage) | Prevents silent ×0.18–0.25 scale errors and V-reorder mistakes | [S + D] | Any runtime adapter |
| — | **Avoid:** merging RLVR specialists at 1–2B; SFT merges on a *pretrained* (not instruct) base at 2–3B (76.8–80.7% of specialists); plain weight averaging of long and short reasoning models (GSM8K 26.6; MATH500 −17.6 when replicated); two default `llama_context`s with a 32k agent on 6 GB (6.09 GB); option A or B on 6 GB at 32k; rsLoRA or `alpha_pattern` adapters through the stock converter; PiSSA or MiLoRA for RL; learned LoRA routers | | Strong against | — |

### G7. "Can a 1–2B model beat 20B-class models?", restated

**What stays.**
- **On raw intelligence, no.** Nothing in this gap-fill changes that.
  - Fine-tuned 7B models beat fine-tuned 2B models on 29 of 31 LoRA Land tasks.
  - Fine-tuned Phi-2 still loses to prompted GPT-4 by 0.445 on HumanEval and 0.244 on MMLU.
  - Its GSM8K (0.441) is about half of GPT-4's own reported 0.920.

**What changes.**
1. **There is direct 1–2B evidence for narrow tasks.**
   - About 2B, 4-bit, rank 8: Phi-2 beats prompted GPT-4 on 20 of 31 narrow tasks and on the average (0.677 against 0.661).
   - TinyAgent 1.1B (4-bit, with tool retrieval) matches GPT-4-Turbo on in-distribution function-call planning (80.35% against 79.08%, about one standard error apart).
   - This supports the §9 "plausibly yes" for schema-bound, in-app tasks, which is where our features live.
2. **The ceiling is parity with a prompted frontier model on narrow tasks, not general wins.** The wins are classification, extraction and plan structure. The losses are code, broad knowledge and multi-step maths.
3. **A weak baseline can manufacture the win.** LoRA Land's GPT-4 scored 0.373 on GSM8K, against 0.920 under its own report's prompting. So the §9 test must give the 20B baseline its best prompting (few-shot, chain of thought where the feature allows it, the same grammar, tools and retrieved context) and report paired significance.
4. **Compare at a fixed token budget on CPU.** Reasoning answers cost 47–376 s at 12–18 tok/s (G3). A claim of "beats 20B" for any thinking feature must be made at the token budget the feature actually ships with (the L1 framing).
5. **The comparison is against an unspecialised 20B.** Against a 20B fine-tuned on the same data, the evidence (29 of 31 tasks) says the 2B loses. Features where that matters should use the GPU tier's 4B or say less.

**Revised testable claim.** On our in-app suites at the shipped quantisation, the specialised 2B should match or beat an unspecialised 20B-class open model. The 20B gets its best prompt, the same grammar, tools and retrieved context, and the same token budget. Paired tests at 2σ decide. The 2B must also stay within the §7 gate 2 thresholds of its own parent.

### G8. Arithmetic (our derivation, actually run)

Scripts:
- `work-merging-adapters/gf/bin/gapfill_arith.py` (standard library plus numpy 2.5.3);
- `work-merging-adapters/gf/bin/loraland_t13.py` (standard library; parses LoRA Land's Appendix Tables 12–13 from the fetched HTML text).

Both were run with `nice -n 19 python3 -I`.

Key formulas (from `gapfill_arith.py`):

```python
V = 248320                                   # Qwen3.5 vocabulary
logits_gb   = lambda n_out: V*n_out*4/1e9     # per-context reserve, n_out = min(n_ubatch, n_outputs_max)
buf         = lambda n_out, other: logits_gb(n_out) + other   # other = 0.05 / 0.112 / 0.15 GB [U]
kvgb(m,ctx) = (nA*nkv*hd*4*ctx + (L-nA)*gv*dk*dv*4)/1e9      # as in F4
baseD = 2.741 + kvgb(4B,32768) + kvgb(4B,4096) + 0.8         # 4.850 GB
D1    = 2.741 + kv_only(4B,36864) + 2*rec(4B) + 0.8 + buf(512)
D2    = baseD + 2*buf(512);  A2 = baseD + 2*r32(4B) + 2*buf(512)
# rsLoRA mis-scale = (alpha/r)/(alpha/sqrt(r)) = 1/sqrt(r)
# fused adapter: A=[A1;A2], B=blockdiag(s1*B1, s2*B2), lora_alpha=0 -> scale 1
```

Output of `gapfill_arith.py`:

```
== Item 2: compute buffers per llama_context ==
logits term at n_outputs=512: 0.5086 GB (485.0 MiB); at 256: 0.2543; at 128: 0.1271; at 1: 0.993 MB
Gemma check: 262144*512*4 = 512 MiB; 619-512 = 107 MiB = 0.112 GB 'other'
4B FFN intermediate 512x9216 f32 = 18.9 MB; KQ w/o FA at 32k, 16 heads = 1.07 GB
r=32 F16 adapter sizes: 4B 0.130 GB, 2B 0.067, 0.8B 0.043
one ctx unified (36,864 cells) base 4.850 vs two-ctx base D 4.850 (diff -0.0000)
one ctx NOT unified needs n_ctx=65,536 to give the agent 32k: base 5.789 (+0.940 GB)
option | total GB at other=0.05 / 0.112 / 0.15 | headroom vs 6 GB at 0.112
  D1  one ctx, n_seq_max=2, unified KV, FA on, n_ubatch 512: 5.41 / 5.47 / 5.51  headroom +0.53
  D1b same, agent n_ubatch 256: 5.15 / 5.22 / 5.25  headroom +0.78
  D2  two ctx, both n_ubatch 512 (defaults): 5.97 / 6.09 / 6.17  headroom -0.09
  D2s two ctx, inline ctx n_ubatch 128: 5.59 / 5.71 / 5.79  headroom +0.29
  D2o two ctx, inline n_outputs_max=1 (raw FFI/fork): 5.46 / 5.58 / 5.66  headroom +0.42
  A2  two ctx + 2 adapters, defaults: 6.23 / 6.35 / 6.43  headroom -0.35
  A2s two ctx + 2 adapters, inline n_ubatch 128: 5.85 / 5.97 / 6.05  headroom +0.03
  A2o two ctx + 2 adapters, inline n_outputs_max=1: 5.72 / 5.84 / 5.92  headroom +0.16
  B   4B 32k + 0.8B 4k, defaults: 6.33 / 6.46 / 6.53  headroom -0.46
  Bs  4B 32k + 0.8B 4k, 0.8B n_ubatch 128: 5.95 / 6.07 / 6.15  headroom -0.07
  C   2B Q6 32k + 0.8B 4k, defaults: 4.46 / 4.59 / 4.66  headroom +1.41
  (old assumption 0.5 GB per buffer) D2 5.85, A2 6.11, D1 5.35
  B at 16k agent ctx, defaults: 5.92

== Item 1: SFT vs RL merges (2606.18521 Tables 2-3; MergeBench Table 8) ==
  1.5B SFT GSM8K Linear: 70.12  vs better parent -6.45  vs naive avg +1.78
  1.5B SFT GSM8K TA: 60.27  vs better parent -16.30  vs naive avg -8.07
  1.5B SFT GSM8K TIES: 70.50  vs better parent -6.07  vs naive avg +2.16
  1.5B SFT GSM8K DARE: 69.74  vs better parent -6.83  vs naive avg +1.39
  1.5B SFT MATH Linear: 45.34  vs better parent -11.86  vs naive avg -3.67
  1.5B SFT MATH TA: 34.60  vs better parent -22.60  vs naive avg -14.41
  1.5B SFT MATH TIES: 42.08  vs better parent -15.12  vs naive avg -6.93
  1.5B SFT MATH DARE: 41.98  vs better parent -15.22  vs naive avg -7.03
  7B SFT GSM8K Linear: 94.16  vs better parent +7.36  vs naive avg +7.67
  7B SFT GSM8K TA: 92.03  vs better parent +5.23  vs naive avg +5.55
  7B SFT GSM8K TIES: 90.90  vs better parent +4.10  vs naive avg +4.42
  7B SFT GSM8K DARE: 95.45  vs better parent +8.65  vs naive avg +8.97
  7B SFT MATH Linear: 71.92  vs better parent +0.40  vs naive avg +13.39
  7B SFT MATH TA: 71.26  vs better parent -0.26  vs naive avg +12.73
  7B SFT MATH TIES: 71.14  vs better parent -0.38  vs naive avg +12.61
  7B SFT MATH DARE: 72.34  vs better parent +0.82  vs naive avg +13.81
  MergeBench Gemma-2-2b pt: best 76.8 (loss 23.2 pts vs specialists), TA 70.3, TIES 61.7
  MergeBench Gemma-2-2b-it: best 91.6 (loss 8.4 pts vs specialists), TA 89.9, TIES 87.0
  MergeBench Llama-3.2-3B pt: best 80.7 (loss 19.3 pts vs specialists), TA 72.9, TIES 63.0
  MergeBench Llama-3.2-3B-it: best 98.6 (loss 1.4 pts vs specialists), TA 93.9, TIES 98.6
  instruct minus pretrained base, best method: Gemma +14.8, Llama +17.9

== Item 3: long-to-short at 1.5B ==
  TA GSM8K: acc -2.3, tokens 5.0x fewer (550 vs 2744)
  TA MATH500: acc -7.0, tokens 2.8x fewer (1619 vs 4510)
  TA AIME24: acc -10.0, tokens 2.6x fewer (3395 vs 8952)
  TIES GSM8K: acc -0.9, tokens 7.0x fewer (394 vs 2744)
  TIES MATH500: acc -5.4, tokens 4.1x fewer (1102 vs 4510)
  TIES AIME24: acc -10.0, tokens 3.2x fewer (2819 vs 8952)
  Sens (2503.20641) GSM8K: acc +4.5, tokens 8.1x fewer (340 vs 2744)
  Sens (2503.20641) MATH500: acc +0.2, tokens 5.3x fewer (853 vs 4510)
  Sens (2503.20641) AIME24: acc -3.3, tokens 4.3x fewer (2103 vs 8952)
  Sens (ACM 2505.14009) GSM8K: acc -5.5, tokens 3.8x fewer (720 vs 2744)
  Sens (ACM 2505.14009) MATH500: acc -5.8, tokens 2.8x fewer (1611 vs 4510)
  Sens (ACM 2505.14009) AIME24: acc -6.7, tokens 2.5x fewer (3547 vs 8952)
  ACM-TIES GSM8K: acc +1.6, tokens 2.9x fewer (962 vs 2744)
  ACM-TIES MATH500: acc +1.8, tokens 3.7x fewer (1236 vs 4510)
  ACM-TIES AIME24: acc -10.0, tokens 3.3x fewer (2688 vs 8952)
  Sens-Merging reported twice by overlapping authors: GSM8K 81.3 vs 71.3 (diff 10.0), MATH500 69.8 vs 63.8 (6.0), AIME24 16.7 vs 13.3
  AIME24 n=30: one problem = 3.33 pts; 16.7-20.0 = -1 problem; 10.0-20.0 = -3 problems
  AdaptThink Table 1 ModelMerging GSM8K: acc +0.7, length -38.3%
  AdaptThink Table 1 ModelMerging MATH500: acc -17.6, length -44.3%
  AdaptThink Table 1 ModelMerging AIME24: acc -11.3, length -14.4%
  AdaptThink Table 1 AdaptThink GSM8K: acc +4.1, length -50.9%
  AdaptThink Table 1 AdaptThink MATH500: acc +1.4, length -63.5%
  AdaptThink Table 1 AdaptThink AIME24: acc +1.6, length -44.7%
  CPU decode at 12 / 18 tok/s (2B Q4, 4 cores [P]):
    R1-1.5B MATH500: 4510 tok -> 251-376 s
    Sens MATH500: 853 tok -> 47-71 s
    TIES MATH500: 1102 tok -> 61-92 s
    AdaptThink MATH500: 1782 tok -> 99-148 s
    R1-1.5B GSM8K: 2744 tok -> 152-229 s
    Sens GSM8K: 340 tok -> 19-28 s
    AdaptThink GSM8K: 480 tok -> 27-40 s
    ModelMerging(AT) MATH500: 2723 tok -> 151-227 s

== Item 4: LoRA Land (2405.00732) ==
  Phi-2 FT avg 0.677 - GPT-4 0.661 = +0.016; Gemma-2B FT 0.657 - 0.661 = -0.004; Gemma-2B-it 0.645 - 0.661 = -0.016
  GPT-4 GSM8K under LoRA Land protocol 0.373 vs GPT-4 report 0.920 (5-shot CoT): ratio 0.41; GPT-3.5 0.622 > GPT-4 0.373
  Phi-2 FT GSM8K 0.441 = 0.48 of GPT-4's own reported score
  Phi-2 FT losses to GPT-4: HumanEval -0.445, MMLU -0.244, WinoGrande -0.091
  TinyAgent 1.1B 4-bit 80.35 vs GPT-4-Turbo 79.08: +1.27 pts on 1,000 in-distribution test items; SE ~ 1.26 pts each

== Item 5: LoRA on Qwen3.5 GDN projections ==
  2B r=32 all-linear LoRA params 33.64 M; on the 4 fused-pair inputs 9.46 M = 28.1%; in_proj_a+b LoRA 2.378 M vs full a+b matrices 1.180 M (2.02x)
  4B r=32 all-linear LoRA params 64.93 M; on the 4 fused-pair inputs 17.35 M = 26.7%; in_proj_a+b LoRA 3.981 M vs full a+b matrices 3.932 M (1.01x)
  rsLoRA mis-scale if converted with alpha/r instead of alpha/sqrt(r): factor 0.177 at r=32; r=16 0.250; r=64 0.125
  block-diag fused adapter, alpha=0 and scales folded into B: max abs error 0.00e+00 (shapes A (10, 64), B (56, 10))
  merge-before-convert max abs error 2.27e-13
```

Output of `loraland_t13.py` (fine-tuned models against prompted GPT-4, all 31 tasks; abridged: the Gemma loss lists and two task rows are cut):

```
tasks parsed base 30 ft 31
phi-2 FT avg 0.6769 wins vs GPT-4: 20 ties: 1 losses: 10
  losses (delta, task): [(-0.445, 'magicoder'), (-0.254, 'glue_wnli'), (-0.244, 'mmlu'), (-0.229, 'wikisql'), (-0.091, 'hellaswag'), (-0.091, 'winogrande'), (-0.048, 'boolq'), (-0.032, 'arc_combined'), (-0.021, 'glue_cola'), (-0.01, 'glue_qnli')]
gemma-2b FT avg 0.6574 wins vs GPT-4: 18 ties: 1 losses: 12
gemma-2b-it FT avg 0.6443 wins vs GPT-4: 17 ties: 1 losses: 13
GPT-4 avg 0.6609 GPT-3.5 avg 0.5992
gsm8k phi-2 FT 0.441 gemma-2b FT 0.258 gpt-3.5 0.622 gpt-4 0.373
mmlu phi-2 FT 0.53 gemma-2b FT 0.446 gpt-3.5 0.504 gpt-4 0.774
```

(The base-model table parses 30 of 31 rows; only the fine-tuned table is used above.)

### G9. Sources for this gap-fill

**Papers** (read in full text; arXiv HTML):

| arXiv id | Version and date | Used |
|---|---|---|
| 2606.18521 | v1, 2026-06-16 (KDD'26) | Table 1 (model types), Tables 2–3 (SFT pairs), §7 claim, Figs 1 and 5 |
| 2505.10833 (MergeBench) | v5, 2025-10-18 | Table 8, Table 7, App. C.1, §1 findings |
| 2410.03617 | v1, 2024-10-04 | Table 1 (already cited) |
| 2503.20641 | v2, 2025-05-23 | Table 2 (1.5B), §4.1 caps |
| 2505.14009 (ACM) | v2, 2025-11-14 | Table 2 (1.5B), §4.1 caps |
| 2505.13417 (AdaptThink) | v1, 2025-05-19 | Table 1, §5.1 setup, §5.2 baselines |
| 2504.01296 (ThinkPrune) | 2025-04-02 | Abstract claim |
| 2503.04697 (L1) | 2025-03-06 | Abstract claims |
| 2405.00732 (LoRA Land) | v1, 2024-04-29 | §3.2–3.5 setup, Table 4, Table 5, Appendix Tables 12–13, §5.2, §5.4 |
| 2409.00608 (TinyAgent) | v3, 2024-10-25 | §3.2–3.5, Tables 1–2 |
| 2303.08774 (GPT-4 report) | v6, 2024-03-04 | Table 2 (GSM-8K 92.0%, 5-shot CoT), App. E |

**Code** (read, not run) [S]:
- llama.cpp master, fetched 2026-12-15:
  - `convert_lora_to_gguf.py`;
  - `conversion/qwen.py`, `conversion/base.py`, `conversion/__init__.py`;
  - `src/llama-adapter.cpp`, `src/llama-adapter.h`;
  - `src/models/qwen35.cpp`, `src/llama-model.cpp`, `src/llama-model-loader.cpp`, `src/llama-model-loader.h`;
  - `src/llama-context.cpp`, `src/llama-cparams.h`, `src/llama-graph.cpp`;
  - `src/llama-memory-hybrid.cpp`, `src/llama-memory-recurrent.cpp`;
  - `include/llama.h`.
- `llama-cpp-2` main (0.1.162): `Cargo.toml`, `context/params.rs`, `context/params/get_set.rs`.
- PEFT main: `src/peft/tuners/lora/layer.py`.

**Earlier files** [P]: the Gemma-4-E4B compute-buffer log (models2026 dive) and the CPU decode and prompt-reading speeds.

**Not done:**
- No web searches: the budget was exhausted.
- GGUF headers of published Qwen3.5 files were not read (the CDN returned 403).
- Nothing was converted, loaded, run or measured on a GPU.

### G10. Facts worth keeping (for the main session; not saved to memory)

| Fact | Where it came from |
|---|---|
| A llama.cpp context reserves n_vocab × min(n_ubatch, n_outputs_max) × 4 B of logits in its compute buffer. That is 0.509 GB for Qwen3.5 at `n_ubatch` 512; `n_outputs_max` defaults to `n_batch` | `llama-context.cpp:364, 884`, read 2026-12-15 |
| `llama-cpp-2` 0.1.162 exposes `n_seq_max`, `n_ubatch`, `kv_unified` and the flash-attention policy, but not `n_outputs_max` | crate source, read 2026-12-15 |
| The Qwen3.5 base converter always fuses qkv+z and beta+alpha in linear-attention layers but skips fusion for LoRA tensors. Stock-converted Qwen3.5 adapters therefore load only against unfused bases | `conversion/qwen.py:532, 766`; `llama-adapter.cpp:333` |
| `convert_lora_to_gguf.py` ignores `use_rslora` and `alpha_pattern`. `lora_alpha = 0` in an adapter GGUF disables llama.cpp's alpha/rank scaling | converter source; `llama-adapter.h:52–56` |
| LoRA Land's GPT-4 scored 0.373 on GSM8K under its protocol; fine-tuned Phi-2 beats it on 20 of 31 tasks | 2405.00732 Appendix Table 13, parsed 2026-12-15 |
| Plain long/short weight merging at 1.5B loses 17.6 MATH500 points at a 16K budget in an independent replication | 2505.13417 Table 1 |
