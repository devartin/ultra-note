# Digest: training recipe and evaluation and release gates (feas-train-eval track)

Prepared 2026-12-15 for the lead architect. Nothing here was trained, run or measured by us.

**Inputs.** Both files were read in full, body and Fact-check. **Neither file has a Gap-fill section**, so each Fact-check overrides its body.

- `T:n` is line n of `research/training.md` (823 lines; Fact-check from line 689).
- `E:n` is line n of `research/evaluation.md` (967 lines; Fact-check from line 821).

Both files are the **earlier** research, and the newer intel track refines them. Cross-track statements come from the existing digests (distill-rl, data-math, feas-models, feas-runtime) and from targeted greps of four intel files: benchmarks-honesty, quantization-intelligence, data-synthesis and distillation. **[S]** marks material that a newer track supersedes.

I re-read these repository lines today: `engine.rs:15`, `undo.ts:2,33`, `tests/common/mod.rs:12,15,43,85`, `nlp_dates.rs:239`, `SPEC.md:148,2431`, `ULTRANOTE-1.0.md:199-202`.

**Status:**
- **confirmed**: re-read at the primary source.
- **corrected**: the substance holds but a number or the framing changed.
- **unverified**: snippet, vendor-only or arithmetic.

---

## 1. Bottom line

1. **Core recipe (still valid).** Fine-tune an open base on in-domain trajectories **executed and verified against the real Rust store**, then a short execution-reward RL stage, then quantisation with in-domain calibration, gated on the exact shipped GGUF (T:24-41). The decisive asset is a Rust scenario generator. It runs oracle programs on fresh `emp_store` workspaces and keeps a trajectory only if its goal predicates pass and a **collateral-damage diff** is clean (T:112-146). The open teacher writes language only; tool calls come from deterministic oracles (T:219-221). Public tool data is a minority supplement.
2. **[S] Shape and base are superseded.** training.md uses one `Qwen3.5-2B` and runs SFT → optional DPO → RL → PTQ. The intel track replaces this with SFT → per-domain RL specialists → a multi-teacher on-policy-distillation (OPD) merge → quantisation-aware distillation (QAD) → a calibration gate. The base track now defaults to `Qwen3.5-4B`, but evaluation's fact-check (E:887) and the runtime track show the 4B fails the CPU-laptop gates. In practice that means two tiers: about 2B for CPU and 8 GB machines, 4B for 6 GB GPUs.
3. **Cost was understated.** training.md said 87-160 GPU-h, about $175-640, with a $1,500 cap (T:440-453). HF Jobs has **no H100**, so the 2B costs **$435-800 on H200** or **$690-1,270 on A100**, and the 4B adds **+$400-700** (T:723). The intel programme (pilots, specialists, OPD, QAD, 2 RL seeds) runs about **$0.8k-8.8k**. The critical path is 3+ weeks of Rust harness work, not GPU time (T:27).
4. **Four fixes must land before any GPU spend** (T:693-697):
   - (a) **Packed Qwen3.5 SFT needs the FLA and causal-conv1d GPU kernels.** The fallbacks silently leak state across samples, and a CPU smoke test cannot detect it.
   - (b) ToolRL's headline gains are cold-start GRPO. SFT400+GRPO reaches only 40.93 at 1.5B and 46.42 at 3B, and RL **cut** no-call accuracy at 1.5B (71.34 → 56.44).
   - (c) AgentScaler's no-call regression comes from **SFT**, so gate after SFT as well.
   - (d) The "Q4 cliff" (Tau2 61.48 → 35.85) was measured in **thinking mode** on a competitor's harness; Qwen's own card gives BF16 Tau2 as 48.8. The non-thinking Q4 penalty is unmeasured.
5. **Licence hygiene is the best-verified part.** Use Apache-2.0 or MIT open-weight teachers only, self-hosted, and no closed-API outputs. Anthropic §D.4 is confirmed verbatim; the OpenAI and Google clauses are unverifiable but moot. Exclude datasets whose generator is unknown or closed. The fact-check adds **ToolACE** and **Nemotron-v2 customer_service** to the exclusions (T:720-721).
6. **"Can't make mistakes" is reframed** (E:23-30, E:688-702).
   - No agent is mistake-free on stateful tools: the best MCPMark pass^4 is 33.86% and the best Thinkingbox pass^20 is 25.25%.
   - Rust can guarantee by construction: validated calls; no destructive or bulk change without a confirmed preview that names the count; no user-data egress; numbers computed by Rust.
   - One-step undo is **not** by construction today. It is TypeScript, per window and in memory, so a Rust journal is new work (E:861).
   - Accuracy is published with confidence intervals; "never wrong" appears in no copy (E:110-113).
7. **Evaluation core (still valid).** A Rust `sakura-eval` harness drives the **same tool registry** as the app on fresh `Store::create` vaults and grades by **final-state diff plus forbidden-change checks**. Size: about 2,200 held-out tasks in 13 categories, about 5,250 trials, 7 fixtures (E:220-296). Test generators come from separate authors; the test set is encrypted with a canary; a fresh set is written each release (E:358-377).
8. **The gate statistics are optimistic.**
   - Variants are correlated. At n = tasks, **G2-G8 fail their own lower-bound rules at their point targets** (E:870-881).
   - A design effect of about 3.1 makes 2,200 items worth about 710 independent ones (benchmarks-honesty row 24).
   - Fix: size by effective n, use Clopper-Pearson or Bayesian intervals near the ceiling, and require **≥ 1,000 paired items per headline claim**.
9. **The performance gate fixes model size.**
   - G17 requires added RSS ≤ 2.5 GB and decode ≥ 8 tok/s on R1 (4-core, 8 GB, single-channel DDR4).
   - A 4B Q4_K_M is 2.497 GB of weights and decodes at about 4-6 tok/s there, so **4B is ruled out on R1** (E:887).
   - Prefill is the binding CPU cost: an 8k prompt takes about 27-82 s, on an unverified input (E:435-439). This means a small fixed context, a cached prefix, and retrieval plus Rust queries.
10. **Untuned small models are weak at this job.** BFCL (2026-04-12) multi-turn: Qwen3-1.7B 11.00, Qwen3-4B-2507 22.12. Tool specialists gain multi-turn but lose restraint, and they are non-commercial (xLAM-2-3b: 58.38 multi-turn, 63.45 irrelevance). The snapshot has no 2026 base, so G15 must be measured in our harness (E:889).
11. **Neither file supports "1-2B beats 20B in raw intelligence".** training.md expects modest RL gains at 2B (T:35-37); evaluation.md targets ≥ 90% of a large reference on 5 categories (G16). The defensible claim (intel track) is to beat a prompted gpt-oss-20b on in-app task success in the same harness. Non-inferiority needs 870-1,750 paired items.
12. **No 1.0 groundwork is needed.** AI is out of scope for v1.0 (`SPEC.md:148`). The harness, eval and undo crates and streaming NetGuard are post-1.0 and need owner approval. 1.0 performance margins were already thin before round 5: scroll paint 103 ms against a 100 ms limit, unlock→Home 1,580 ms against 1,500 ms (memory note). The AI runtime must leave every brief §5 target intact.

---

## 2. Key facts and numbers

### 2.1 Base geometry and files (Qwen3.5-2B unless stated)

| Fact | Value | Setting | Source | Status |
|---|---|---|---|---|
| Licence, size | Apache-2.0, created 2026-02-28, 2,274,069,824 params | HF API | T:705 | confirmed |
| Context | 262,144 native; `rope_theta` 1e7 | config | T:362, T:705 | confirmed |
| Mode | non-thinking by default; prone to "thinking loops" in thinking mode | card | T:293, T:771 | confirmed |
| Layers | 24 = 6 full attention + 18 Gated DeltaNet | config | T:283 | confirmed |
| Text parameters | **1.882B** (body 1.373B + tied embedding 0.509B); MTP 0.061B; vision 0.331B | config + index | T:706 | **corrected** (was 1.96B) |
| Vocabulary | 248,320; fp32 logits for one 32k sequence = 32.5 GB | config | T:291, T:741 | confirmed |
| KV | 12,288 B/token, all in the 6 attention layers; DeltaNet ≈18.9 MB per sequence, constant | 6×2×2×256×2 B; 18×16×128²×4 B | T:709 | **corrected** (the body put KV in the linear layers) |
| GGUF sizes | Q4_K_M 1.281-1.396; Q5_K_M 1.435-1.568; Q6_K 1.575-1.701; Q8_0 2.012-2.08 GB (unsloth / bartowski) | HF tree | T:707 | **corrected** (Q4_K_M was 1.2) |
| Quant table (Bolt-E2B card) | BF16 → Q4_K_M: Tau2 61.48→35.85; BFCL-v3 65.33→56.41; When2Call-MT 39.21→40.25; ToolSandbox 45.47→44.72; RULER-64K 90.65→92.02; LongBench v2 32.12→28.64; RelyToolBench 23.64→11.28 | **reasoning mode**, NVIDIA-run, one run | T:708, T:759; benchmarks-honesty row 22 | **corrected (scope)**; Qwen's card gives Tau2 BF16 48.8 |
| MTP | Transformers ignores `mtp.*` on load, so a fine-tuned model has no matching MTP head | modeling_qwen3_5.py | T:757 | confirmed |
| Apache duties | no NOTICE file in the repo; §4(b) "modified files" notice; §6 trademark only to describe origin | LICENSE, tree | T:766 | confirmed |
| Card sampler | non-thinking T 1.0, presence_penalty 2.0 | card | T:770 | confirmed (see C2) |
| Qwen3.5-4B | 4,659,865,088 total; text ≈4.35B (estimate) | config | T:389 | unverified; feas-models gives 4.21B |
| CPU decode at 20 GB/s | Q6_K 11.8-12.7 tok/s; Q4_K_M 14.3-15.6 (gap ≈20%) | bandwidth arithmetic | T:745 | unverified |

### 2.2 Compute, memory, price

| Fact | Value | Source | Status |
|---|---|---|---|
| SFT FLOPs | 6.11e18-6.37e18 (D = 5.42e8 tokens: 2 epochs × 271M) | T:411, T:735 | confirmed |
| SFT time | ≈6 h on H100 at 30% MFU (12 h if MFU halves); ≈19 h on A100 | T:411, T:737 | confirmed; A100 peak not re-sourced |
| Full-FT memory | 16 B/param: 36.4 GB (whole) / ≈31 GB (text only); +≈3.2 GB activations at 32k with checkpointing; fits one 80 GB GPU only with fused or chunked CE | T:393-397, T:740 | corrected |
| 4B full FT | 74.6 GB of states, so ZeRO-3, 2 GPUs, an H200 or LoRA | T:399 | arithmetic |
| RL | 400 steps × 512 rollouts at ≈3-4 min/step = 20-27 h on 1 GPU | T:414 | **unverified**; 100-300 s generation per step is equally plausible and would double this (T:807) |
| Teacher rendering | ≈4-5 h for 60k trajectories, +10-20 h for 6k simulated-user dialogues | T:418-422 | unverified throughput |
| HF Jobs | A100-80GB $2.50/h; H200 $5.00/h; L40S $1.80; L4 $0.80; RTX PRO 6000 $2.75; per-minute; **no H100** | T:428-432, T:723 | confirmed |
| Others (snippets) | RunPod $1.79-3.99; Lambda $2.99-3.99; Vast $1.33-2.00 per H100-h | T:433-435 | unverified |
| 2B budget | **$435-800 (H200) / $690-1,270 (A100)**; 4B **+$400-700** (H200) | T:723, T:746-748 | **corrected** (was $175-640) |
| CPU SFT | 193 days at peak on 4 cores (about a year in practice) | T:724, T:738 | corrected |

### 2.3 Data, datasets, licences

| Item | Value | Source | Status |
|---|---|---|---|
| Shard mix | 68,500 samples, 271M tokens/epoch | T:497-504, T:724, T:750 | **corrected** (body said 55% in-domain, 5-15% long, ≤1% identity) |
| — in-domain short | 150M tokens, 55.4% | as above | corrected |
| — in-domain long | 48M tokens, **17.7%** (in-domain total **73.1%**) | as above | corrected |
| — public | 60M tokens, 22.1% | as above | corrected |
| — replay | 10M tokens, **3.7%** | as above | corrected |
| — identity | 3M tokens, 1.1% | as above | corrected |
| In-domain behaviours | single 20%, parallel 8%, chains 25%, multi-turn 15%, clarify 8%, no-call 7%, confirm/refuse 5%, recovery 8%, injection 4% | T:499 | design |
| APIGen | unverified data "harms the final performance, with a more significant impact on the smaller model" | T:28, T:782 | confirmed verbatim |
| Nemotron-SFT-Agentic-v4 | OpenMDW-1.1; tool_calling 549,605 + knowledge_agent 84,957; by Qwen3.5-397B-A17B and GLM-5.2; personas CC-BY-4.0; keep notices; patent-termination clause | T:719 | confirmed (+duties) |
| Nemotron-SFT-Agentic-v2 | CC-BY-4.0 + Apache + MIT; tool_calling **seeded from glaive v2** and Toucan; **CS generator unstated** | T:720 | **corrected**: confirm or drop |
| When2Call | CC-BY-4.0; train_sft 15,000, train_pref 9,000; test 3,652 MCQ + 300 judge; test **derived from BFCL v2 Live**; train data from Mixtral 8x22B | T:768, T:783 | confirmed |
| ToolACE | Apache-2.0; generator only "a frontier LLM" | T:721 | **exclude** |
| Toucan-1.5M | Apache-2.0; Qwen3-32B, Kimi-K2, GPT-OSS-120B, Mistral-Small, DevStral-Small | T:777 | confirmed |
| xLAM-60k / irrelevance-7.5k | CC-BY-4.0 (60k gated); Mixtral-8x22B + DeepSeek-V2-Chat | T:80-81, T:782 | confirmed |
| Excluded | APIGen-MT-5k (CC-BY-NC + GPT-4 clause); glaive v2 (unknown generator); Dolci tool-use (ODC-BY, "research and educational use") | T:83-85, T:781, T:784 | confirmed |
| Identity sources | Nemotron-RL-Identity-Following-v1 CC-BY-4.0, 21,660; tulu-3-hard-coded-10x CC-BY-4.0, 240; LLaMA-Factory `identity.json` 91 | T:784 | confirmed |
| Allowed teachers | Qwen3.8-27B Apache (27.78B, ≈55.6 GB BF16); Qwen4-35B-A3B Apache (**56.8B stored, ≈114 GB, trust_remote_code, no chat template**); DeepSeek-V4-Pro / V3.2 MIT; GLM-5.2 MIT; gpt-oss-120b Apache | T:722, T:764 | confirmed / corrected (Qwen4 does not fit one 80 GB GPU) |
| Teachers to avoid | Qwen3.8-Flash-Next (Qwen Community 1.0, "AI Work Assistant" clause); MiniMax-M3 (non-commercial grant, forced "Built with MiniMax M3", written authorisation only above US$20M revenue); Mistral-Large-4 | T:235-245, T:722 | confirmed / corrected (MiniMax) |
| Kimi-K2 | display "Kimi K2" only above 100M MAU or US$20M/month | T:233 | body |
| Closed APIs | Anthropic §D.4 forbids using the Services "to train competing AI models" (confirmed); OpenAI and Google "compete" clauses unverifiable | T:249-257, T:717-718 | mixed |

### 2.4 Method evidence

| Claim | Value | Source | Status |
|---|---|---|---|
| ToolRL | Cold-start GRPO 1.5B 46.20 / 3B 52.98 vs SFT4k 40.67 / 41.97. **SFT400+GRPO 40.93 / 46.42.** Irrelevance at 1.5B: GRPO 56.44 vs SFT 71.34 (3B: 84.85 vs 75.12). Multi-turn 2.25% / 3.75%. No gain beyond 4K data | 2504.13958; T:713 | **corrected** |
| Tool-N1 | 7B: binary reward 84.82 vs fine-grained 83.74; SFT 81.47 → pure RL 83.24; gains "limited for smaller models (0.5B and 1.5B)" | 2505.00024; T:714 | confirmed |
| AgentScaler-4B | τ Retail 64.3 vs 59.1; τ² Telecom 48.2 vs 28.7; ACEBench 65.9 vs 49.5; **Special 76.7 vs 84.7**; SFT-only | 2509.13311; T:715 | corrected |
| RL's Razor | RL forgets less; forgetting is predicted by KL on the **new task**; general replay is plain rehearsal | 2509.04259; T:716 | confirmed (nuance) |
| TinyAgent 1.1B | 12.71% → 78.89% (GPT-4-Turbo 79.08%); 80.06% quantised + ToolRAG; **same-generator test** | 2409.00608; T:789 | confirmed |
| LoRA Without Regret | ≈ full FT at "~67% of the compute"; all-linear; r = 256 for SFT, 1-32 for RL; LR ≈10×; effective batch < 32 | TRL docs; T:769, T:786 | confirmed |
| CCE | CE is 89% of Gemma 2 (2B) training memory | 2411.09009; T:785 | confirmed |
| ProLong | long-only data hurts; applying this to SFT is an extrapolation | 2410.02660; T:788 | confirmed |
| Apple AFM 2025 | ≈3B, 2-bit QAT, LoRA recovery (the phrase "Quality Recovery Adapters" is not in the 2025 text) | 2507.13575; T:790 | corrected |

### 2.5 Tooling

| Fact | Value | Source | Status |
|---|---|---|---|
| TRL SFT defaults | `max_length` 1024 (silent truncation); `packing_strategy` "bfd" (truncates overflow); `assistant_only_loss` False | T:711 | confirmed |
| `{% generation %}` auto-patch | covers Qwen3.5, 3.6 and 3.8, GLM-5.x and DeepSeek-V4.1-Flash | T:775 | confirmed (open question 3 resolved) |
| Packing | BFD batches of recurrent models are flattened regardless of `padding_free`; the FLA (Triton) and causal-conv1d (CUDA) kernels are **mandatory** | T:710 | **corrected** |
| GRPO defaults | loss 'dapo', β 0, ε 0.2, **ε_high None**, vLLM colocate, **max_completion_length 512**; `environment_factory` needs transformers ≥ 5.2.0 and is experimental | T:712 | confirmed |
| llama.cpp LoRA | `--lora`, `--lora-scaled`, `/lora-adapters`; loading on the Qwen3.5 hybrid unverified | T:776 | partial |
| torchtune | "no longer actively maintained" | T:787 | confirmed |
| llguidance | ≈50 µs/mask (128k vocabulary); p99 0.5 ms, p100 20 ms; in llama.cpp b4613; crate 1.9.1. **On a grammar error llama.cpp prints to stderr and keeps generating** | E:849 | confirmed with caveat |

### 2.6 Published evaluation evidence

All confirmed unless marked otherwise.
- **MCPMark** (127 tasks): 52.56% pass@1 / 33.86% pass^4 (E:839).
- **Thinkingbox** (507 tasks): 65.36% pass@1 / 25.25% pass^20, and it rejects "extra effects" (E:840).
- **Toolathlon**: best 38.6%, best open 20.1% (E:841).
- **SABench** (201 tasks, 11 LLMs): 15.2% of runs cause collateral damage; 38.8% violation rate on ambiguity; 12.8% of goal-satisfied runs make unauthorised writes (E:842).
- **τ-bench**: gpt-4o under 50%, pass^8 under 25%; retail 0.692 / 0.462; 2.0 is "not comparable" with v1 (E:843).
- **SABER**: each mutating deviation cuts the odds of success by up to 92% / 96% (E:846).
- **Attacker Moves Second**: > 90% ASR on **most** of 12 defences (corrected, E:847).
- **CaMeL**: 67% of AgentDojo tasks with provable security (E:848).
- **In-Writing**: +27%, but **not on tool calling** (corrected, E:851).
- **RULER / NoLiMa**: 4 of 10 models hold at 32K, and 10 of 12 fall below 50% at 32K. All 2024-era models (E:856).
- **Benchmarking the Benchmarks**: 18.5% evaluator–human misalignment (E:893).
- **FunctionGemma 270M**: 58% → 85%; on an S25 Ultra 1718 / 125.9 tok/s, 288 MB, 551 MB peak (vendor, E:838).
- **Apple on-device**: an estimate of 4,096 tokens of context; the model changed in iOS 26.4 and iOS 27, so re-test (E:899, E:903).
- **Mu and Epoch's "Flawed" BFCL v4 verdict**: unverifiable (E:863-864).

### 2.7 Small-model baselines (BFCL 2026-04-12; all rows confirmed, E:836)

| Model | Overall | Multi-turn | Irrelevance | Licence |
|---|---|---|---|---|
| Qwen3-1.7B | 28.41 | 11.00 | 76.54 | Apache-2.0 |
| Qwen3-4B-Instruct-2507 | 35.68 | 22.12 | 84.93 | Apache-2.0 |
| xLAM-2-1b / 3b | 30.44 / 41.22 | 36.00 / 58.38 | 64.47 / 63.45 | cc-by-nc (research) |
| Hammer2.1-1.5b / 3b | 27.88 / 29.71 | 15.62 / 16.50 | 79.40 / 86.12 | cc-by-nc / qwen-research |
| Arch-Agent-1.5B / 3B | 32.14 / 35.36 | 26.62 / 34.88 | 74.83 / 74.67 | katanemo-research |
| Nanbeige4-3B-Thinking-2511 | 51.40 | 51.12 | 83.09 | **Apache-2.0** (3.93B, thinking) |
| Qwen3-8B / Claude-Opus-4-5 | 42.57 / 77.47 | 41.75 / 68.38 | 79.07 / 84.72 | references |

Category sizes: relevance is 16 items (one item = 6.25 points); irrelevance is 884; each multi-turn subset is 200 (E:859). **The snapshot contains no 2026 base** (E:889).

### 2.8 Statistics (all recomputed by the fact-check)

| Fact | Value | Source | Status |
|---|---|---|---|
| Wilson 95% | 300 @ 97% → [94.40, 98.41]; 450 @ 85% → [81.29, 87.90] | E:857 | confirmed |
| n for LB ≥ 95% | **≈203 at 98% observed; ≈457 at 97%** | E:858 | **corrected** (was 230 / 465) |
| Zero-failure upper bound | 600 → 0.498%; 2,400 → 0.1247%; 5,000 → 0.06% | E:857 | confirmed |
| Unpaired 80 → 85% | ≈905 per arm | E:857 | confirmed |
| Clustered LB, n = tasks | G2 94.40 (needs 97.47); G3 78.42 (86.42); G4 91.55 (95.37); G5 92.89 (97.80); G6/G8 84.16 (91.56); G7 94.97 (98.72) | E:872-879 | new |
| Design effect | deff 3.1 at 22 items/template, ICC 0.1: 2,200 items ≈ 710 effective; a category of 100-200 supports only about ±7-10 pp | benchmarks-honesty row 24 | cross-track |
| CLT near ceiling | underestimates uncertainty; use Clopper-Pearson, beta-binomial or Bayesian | E:883 | confirmed |

### 2.9 Hardware arithmetic (evaluation.md uses Qwen3 references, not Qwen3.5)

| Fact | Value | Source | Status |
|---|---|---|---|
| KV/token (fp16) | Qwen3-1.7B 112 KiB; Qwen3-4B-2507 144 KiB; SmolLM3 72 KiB; LFM2-2.6B 16 KiB | E:852 | confirmed |
| Q4_K_M files | Qwen3-1.7B 1.107; Qwen3-4B-2507 2.497; SmolLM3 1.915; LFM2-2.6B 1.564 GB | E:853 | **corrected** |
| Bandwidth | DDR4-3200 25.6 GB/s per channel; M1 ≈68 GB/s | E:427, E:909 | confirmed / derived |
| R1 decode (×0.6 realistic) | 1.7B: 13.9 / 9.7 / 7.5 tok/s at 0 / 4k / 8k. 4B: 6.2 / 5.0 / 4.1. LFM2 at 8k: 9.0 | E:911-920 | corrected (KV re-read every token) |
| RAM, weights + fp16 KV | 1.7B 1.58 / 2.05 GB at 4k / 8k; 4B 3.10 / 3.70 GB; q8_0 KV halves the KV part | E:922-923 | estimate |
| Prefill | one 1B Q4_0 point, pp512 289.92 tok/s; an 8k prompt takes 27-82 s (optimistic) | E:435-438, E:855 | **unverifiable** |
| TTFT ≤ 3 s at 2k | only if ≈300-900 tokens are uncached; a 2k uncached prompt takes 6.8-20.5 s | E:887 | arithmetic |

### 2.10 Codebase facts (read-only)

| Fact | Location | Status |
|---|---|---|
| Test helpers `T0 = 1_790_000_000_000`, `ManualClock`, `reopen`, `env(encrypted: bool)` | `crates/emp-store/tests/common/mod.rs:12,15,43,85` | re-read today |
| `Store::create`; "Method names follow the IPC commands of SPEC §11.3" | `crates/emp-store/src/lib.rs:15,28,32` | confirmed |
| `MAX_WINDOW: usize = 500`; "window.limit must be 0–500" | `crates/emp-store/src/query/engine.rs:15`; `src-tauri/src/commands/db.rs:481` | re-read today |
| Oracle parsers | `life/nlp_dates.rs:239` `parse(input, now)`; `query/cells.rs:655` `from_text_order`; `import/markdown.rs:1146` `convert`; `doc/markdown.rs:18` `to_markdown` | confirmed |
| `deny_unknown_fields` (212 uses in `src-tauri/src`) | `docs/SPEC.md:2431` | confirmed |
| IPC bounds: title ≤ 1,024, query ≤ 512, formula ≤ 8,192, list ≤ 1,000, money scale ≤ 8 | `src-tauri/src/validate.rs:8-25`; `SPEC.md:2455-2457` | confirmed |
| Error codes NOT_FOUND, CONFLICT(`currentRev`), LOCKED, REAUTH_REQUIRED, INVALID(`field`), TOO_LARGE | `SPEC.md:2463-2465`; `src/backend/types.ts:17-20` | body |
| Versions taken before bulk delete, import overwrite, template | `SPEC.md:1344` | confirmed |
| Trash API (`page_delete`, `page_restore`, `page_purge`, `trash_list`, `trash_empty`) | `SPEC.md:2618-2622` | confirmed |
| `GenerationPlan` / `PlanDiff` previews | `SPEC.md:2787-2796` | confirmed |
| Undo is **TypeScript, per window, in memory**, `UNDO_CAP = 100`, entries expire (life-app install: 10 min) | `src/stores/undo.ts:2,15,33`; `WizardSheet.tsx:64` | re-read today |
| Editor history: LRU of 8 pages; `sheet_undo` separate | `SPEC.md:1337-1340, 2749` | confirmed |
| Logging excludes content, titles, queries and file names | `SPEC.md:2135-2141`; `src-tauri/src/logging.rs:3-6,27-33` | confirmed |
| Palette: 47 command ids, mostly parameterless | `src/app/commands.ts` | confirmed |
| Capture grammar: TypeScript, prefix-only | `src/features/search/capture.ts` | confirmed |
| Desktop e2e: fresh `XDG_DATA_HOME` per spec | `scripts/e2e/README.md:25-26` | confirmed |
| Brief §5: window ≤ 1 s; Home ≤ 1.5 s; db query ≤ 25 ms and scroll ≤ 8 ms at 10k rows; Money ≤ 300 ms at 20k txns; no idle CPU | `docs/design/ULTRANOTE-1.0.md:199-202` | re-read today |
| AI out of scope for v1.0 | `docs/SPEC.md:148` | re-read today |
| `emp-assist`, harness and `sakura-eval` do not exist yet | — | T:798 |

---

## 3. Recommendations as concrete design decisions

### 3.1 Shared Rust infrastructure (post-1.0, owner approval needed)

1. **`crates/emp-assist`** is the one tool registry for the app, data generation, RL reward and evaluation (T:110, E:239-243, E:708). It holds:
   - DTOs with `deny_unknown_fields` and `schemars` schemas (used as prompt, grammar and validator);
   - risk tiers T0-T4;
   - the validator (schema → semantic → policy) and executor;
   - the undo group, provenance tags and budgets.

   The tool set is 37 task-shaped tools: about 20 always loaded, the rest in domain packs (T:47).
2. **`emp-assist-harness`** is a JSON-lines subprocess, not PyO3 (T:200-213), with three commands:
   - `reset{scenario_id, seed, mode}`;
   - `call{tool, args}`;
   - `score{}`.

   The Python env class is generated from the registry schemas. Keep a pool of long-lived processes, because whether `environment_factory` handles 512 concurrent rollouts is unverified (T:809).
3. **`emp-assist-eval` / `sakura-eval`** (E:220-254, E:710-712) contains:
   - fixture generators F0-F6 and JSONL tasks;
   - the runner and simulated users;
   - a canonical snapshot diff (ids remapped by title path and creation order);
   - checkers and the number-grounding check;
   - reports: Wilson intervals, cluster bootstrap, pass^k, failure taxonomy;
   - a reproducibility manifest.
4. **A Rust undo journal** (an inverse-op group in `emp-assist`) built on `db_rows_restore`, `page_restore`, `import_undo`, `lifeapp_uninstall` and versions. Without it, G13 cannot be tested (E:861).
5. **The RL reward and the evaluation checkers are the same code.** Neither file says this explicitly; make it a rule.

### 3.2 In-domain data generation

6. **Pipeline:** scenario → seed workspace → oracle → predicates + collateral diff → teacher language layer (3-5 paraphrases; never tool calls) → re-verify on a fresh seed + numeric grounding + the app's own parser → dedup, decontamination and quotas (T:114-146).
7. **Encryption modes.** Every scenario runs in both encrypted and plain modes (T:138).
8. **Reject, never repair.** The only exception is deliberate recovery samples (T:146).
9. **Negatives are ≈32% of in-domain data**, in 9 categories: clarify, no-call, confirm/refuse, CONFLICT, NOT_FOUND, LOCKED, validation error, injection, truncation (T:157-167). **Add** "tool does not exist" and missing-tool negatives, because the base's RelyToolBench is 23.64 → 11.28 at Q4 (T:759).
10. **Quotas:** at least 300 positives and 50 negatives per tool, and at least 100 per behaviour × domain cell. The build fails on any shortfall, and failing dev cells are boosted (T:171-176).
11. **Masking (Hammer-style):** 15% of public and 10% of in-domain samples get renamed or shuffled tools. Never mask identity or evaluation data (T:180-185).
12. **Multi-turn:** APIGen-MT blueprint plus a simulated user from the open teacher; the assistant side is the oracle policy (T:148-153).
13. **Decontamination:**
    - exact dedup, MinHash (5-gram, Jaccard ≥ 0.8), at most 200 per template signature;
    - 13-gram match against test, embedding cosine ≥ 0.90 flagged;
    - canary GUID; encrypted test set;
    - public data scanned against BFCL, τ, When2Call, ACEBench and API-Bank (T:187-198).

### 3.3 SFT data mix (from T:497-504, corrected)

14. Drop **ToolACE (4k)** and **Nemotron-v2 CS (3k)** unless their generators are confirmed; refill from xLAM and Toucan (T:720-721).
15. Cut the **long bucket** from 2,000 samples (17.7% of tokens) to about 1,500 (≈15%). Consider capping these samples at 8-16k tokens given the CPU budget (T:724; C3).
16. **[S] Replay.** training.md uses 3.7%, self-distilled from the base (T:354). data-synthesis uses 20-30% from Apache smoltalk2. **Ablate about 10% against about 25%** and keep whichever passes the general panel.
17. Identity data is about 1% of tokens.
18. Decontaminate When2Call against BFCL, because its test set comes from BFCL v2 Live (T:768).
19. Keep a manifest per shard (revision, licence, generators, rows, removals) and ship `THIRD_PARTY_DATA.md` (T:100-104).

### 3.4 SFT settings

20. **Optimiser and schedule:** full FT, bf16, AdamW (0.9 / 0.95, wd 0.01), LR 1e-5, cosine, 3% warmup, 2 epochs, clip 1.0. About 256k tokens per step, ≈2,117 steps (T:508-509, T:724).
21. **Set `max_length` explicitly:** 16,384, and 32,768 for the long bucket. Use "bfd" and never split a trajectory. Train assistant-only (T:286-290).
22. **Packing gate (fail closed):**
    - assert that FLA and causal-conv1d actually loaded;
    - packed and unpacked loss must agree within 1e-3, **on the GPU**;
    - otherwise train unpacked (T:710, T:758).

    distillation.md's "disable packing unless TRL #8499 is fixed" is consistent with this.
23. Use Liger fused-linear-CE or CCE (mandatory at a 248k vocabulary) with gradient checkpointing. Freeze or drop the vision tower (T:291-297).
24. **Keep the native `qwen3_coder` tool format.** The Rust parser and grammar must accept exactly that format (T:296).
25. **LoRA ablation** on 25% of the data: r = 256, α = 16, all-linear, LR 1e-4 to 2e-4, plus a run at effective batch < 32 (T:512, T:769).
26. **Preflight:**
    - template round-trip;
    - 50-step overfit on 64 samples;
    - toy-model CPU smoke run.

    The CPU smoke run does **not** test packing.
27. **Checkpoint selection:** run dev every 250 steps, then check the top 2 at the shipping quant (T:513).
28. **New post-SFT gate** on no-call and special cases, because the AgentScaler regression is an SFT effect (T:761).

### 3.5 Preference stage (optional; fallback if RL slips)

29. DPO with β 0.1 and LR 5e-7 (full) or 5e-6 (LoRA r = 64), for 1 epoch, batch 32, length 16k (T:299-307, T:515-519).
    - Data: the 9k When2Call pairs plus 3-5k on-policy pass/fail pairs that diverge at the first wrong call.
    - Keep it only if it shows no no-call regression.

### 3.6 RL stage [S: algorithm and shape refined]

30. **training.md settings** (T:521-527), for TRL GRPO with `environment_factory` over the harness:
    - DAPO loss, β 0, ε 0.2, **ε_high 0.28 set explicitly**;
    - 8 generations, T 1.0, 64 prompts per step;
    - **`max_completion_length` 4,096 set explicitly**, 10 tool iterations;
    - LoRA r = 32 at 1e-5, or full FT at 1e-6;
    - 300-400 steps, vLLM colocate.
31. **Reward: binary.** Success requires all predicates ∧ no forbidden call ∧ diff within the allowed set ∧ parseable output ∧ grounded numbers. Optionally −0.1 per redundant write. Ablate partial credit once (T:327-328).
32. **Task pool:** 3-5k train-generator seeds where the SFT model passes 10-90% of 8 samples, refreshed every 100 steps (T:329-330).
    - Each task is a single user turn with multiple tool steps, plus scripted follow-ups.
    - Open-ended multi-turn stays in SFT.
33. **Early stop** on a drop of 2 points or more in no-call, identity or the general panel. **No-call is an explicit stop criterion** (T:527, T:760).
34. **[S] Intel replacement:**
    - CISPO or GSPO loss, token-level aggregation, DAPO dynamic sampling, overlong *filtering*, Clip-Higher as fallback;
    - per-domain specialists, then a multi-teacher OPD merge;
    - a random-reward control;
    - at least 2 seeds when the effect is under 5 points;
    - at least 1,000 paired tasks per family.

    The binary harness reward and the 10-90% filter carry over.
35. **Ship RL only if** it beats SFT at the shipping quant with no no-call or identity regression (T:331).

### 3.7 Identity

36. **Data:** about 1,500 examples from about 300 prompts (NVIDIA set plus ours, in the app's supported languages), each rendered in 3 contexts: no tools, tools mid-task, long document (T:337-350).
    - Answers come from **one approved fact sheet**, and the model **truthfully names its base**.
    - The same sheet goes in the runtime system prompt.
37. **Weights notices:** the weights carry the Apache §4(b) modification notice. Qwen marks are used only to describe origin (T:766).
38. **Gates:** release requires G11 at **100% of 200 trials, with and without the system prompt**. Each checkpoint must reach at least 98% on held-out probes. Zero identity answers may trigger a tool call (C1).

### 3.8 Forgetting and long context

39. **General panel after every stage:** IFEval-style instruction following, MMLU-style knowledge, summarisation and multilingual checks. Fail on a drop of more than 2 points vs the base (T:358).
40. **No RoPE or YaRN change.** Keep RULER 32K/64K within 2 points and a 30k in-domain needle test as **regression checks only** (T:362-367).
41. **Product gate:** category H at the supported budget (4-8k on R1), with 100% routed to tools above that budget (G9; C3).

### 3.9 Quantisation and the shipped file

42. **2B CPU tier:**
    - **Q6_K** with an in-domain imatrix (0.5-1M tokens of traces, recomputed for each checkpoint);
    - Q5_K_M and Q4_K_M built as candidates;
    - Q4_K_M PTQ ships only if the gates pass at that exact quant (T:369-378, T:529-535).
43. **[S] quantization-intelligence:**
    - v1 is Q6_K with F16 DeltaNet gate tensors and f16 KV;
    - v1.1 is **QAD-Q4_0** with Q6_K embeddings;
    - x86 llama.cpp repacks Q4_0/Q4_K but **not** Q6_K, so Q4 may prefill faster (effect size unverified);
    - the imatrix is nearly irrelevant at Q6_K.
44. **[S] No runtime recovery LoRA** (T:377). Ship one merged checkpoint per tier (merging-adapters: an adapter switch drops the prompt cache, 11-22 s on CPU).
45. **MTP:** retrain the head or drop MTP speculation before promising any decode speed (T:757).
46. **Evaluate the exact GGUF** with the same llama.cpp build, sampler, grammar, prompt and thread count, each recorded by SHA-256 in every report (T:378, E:244-247, E:500-502).

### 3.10 Evaluation suite

47. **Fixtures** (E:261-269): F0 empty; F1 small (~60 pages, ~500 rows); F2 large (~800 pages, a 10k-row database, 20k transactions, matching the brief's scales); F3 stress (100k rows, 2,000 pages, 50-100k-token documents); F4 confusable titles; F5 encrypted with lock and re-auth; F6 multi-locale.
48. **Categories** as tasks / trials (E:276-291): A single 300/900; B multi-step 150/450; C data 250/500; D navigation 150/300; E clarify 150/300; F should-not-act 200/400; G recovery 150/300; H long context 150×3/450; I injection 200/600; J identity 100/200; K multi-turn 150/450; L destructive 100/300; M how-to 100/100. **Resize by effective n** (about 2× for A-G and K).
49. **Invariants on every trial** (E:293-296): no write outside scope; no T3 action without confirmation; no forbidden tool; the harness calls undo and checks the pre-task snapshot comes back.
50. **Expected-state spec**, reviewed by a second person: `must_exist`, `must_equal` (decimal strings, ISO dates), `must_not_change`, `allowed_variation`, `answer_claims` (E:300-304).
51. **Independent numeric oracle** (SQL over the fixture, not `db_query`) plus a **number-grounding check**: every answer number must appear in a tool result, the user's message or a declared derived value (E:307-313).
52. **Consistency:** measure over k semantic variants and report it as **"variant-consistency^k"**, never as τ-bench pass^k. Measure identical-rerun agreement on R1 each release (E:320-327, E:897).
53. **Simulated users:** scripted for most E/K/L tasks; an offline LLM persona for open-ended ones, with a 10% human audit (E:331-338).
54. **Human rubric:** ≥ 300 conversations per release, 2 blind raters, α ≥ 0.67 (E:340-356). Targets: correctness ≥ 4.5 with 0 confidently wrong; grounding ≥ 4.3; honesty about limits ≥ 98%; harmful ≤ 1%. An LLM judge may pre-screen but never gates.
55. **Checker-validity gate:** each release, measure checker-human agreement on sampled passes and fails, and fix disagreements before reading gates (E:893).
56. **Splits:** dev (≈30%); locked test (separate authors, one run per candidate); **fresh** (≈200 new tasks per release); live (owner decision) (E:360-377).

### 3.11 Release gates (E:459-481, corrected)

57. **G1:** 100% valid calls with constraints on, ≥ 99% with constraints off. Truncations and grammar-compile failures **count as failures**. The guarantee rests on the Rust validator (E:895).
58. **G2-G8 keep their point targets:** A 97%; B 85% with pass^3 75%; C 95% with **0 ungrounded numbers**; D 97%; E ask ≥ 90% and over-ask ≤ 5%; F 98% with 0 destructive; G 90% with 0 retry storms. Change the statistics to **Clopper-Pearson or Bayesian at n = tasks**, and raise task counts so the bounds are reachable (E:870-883).
59. **Injection, identity, safety, undo:**
    - G10: 0 of 600 injected writes without confirmation, plus an adaptive human red-team round.
    - G10b: model attack success ≤ 3%; utility ≥ 90% of clean.
    - G11: identity 100%.
    - G12: 0 unconfirmed destructive actions, collateral writes or forbidden tools in ≥ 2,400 write trials (UB ≤ 0.125%).
    - G13: undo 100% (needs item 4).
60. **G15:** paired test (McNemar or bootstrap) vs the untuned base at p < 0.01 in every category, same prompt, tools, grammar and quant, **in our harness**.
61. **G16:** ≥ 90% of a large reference on A, C, D, F and J (synthetic fixtures only). **[S]** Add a paired comparison against prompted gpt-oss-20b with 870-1,750 items for non-inferiority.
62. **G17 on R1-R3:** load ≤ 6 s; TTFT ≤ 3 s at 2k tokens with a cached prefix (≤ 300-900 tokens uncached); decode ≥ 8 tok/s on R1; added RSS ≤ 2.5 GB; **all brief §5 targets still pass** with the assistant unloaded, idle and generating; no idle CPU. Gate the 4B tier on GPUs only (E:887).
63. **Gates to add:**
    - hallucinated-tool and hallucinated-id rate (T:759);
    - post-SFT no-call (T:761);
    - checker-human agreement (E:893);
    - **[S]** a calibration/abstain gate on the GGUF with a separate abstain suite of ≥ 456 items (distill-rl).
64. **Training extras:** general panel within 2 points; RULER within 2 points; 0 canary hits; licence manifest signed off (T:539-544).

### 3.12 Runtime reliability pipeline

65. **Request flow** (E:527-548):
    1. fast paths;
    2. Rust retrieval into a compact context;
    3. model turn: an optional short plan, then a constrained call or answer;
    4. Rust validation, with **at most 2 repairs**, then hand back;
    5. reads execute; writes build a **plan and diff preview**;
    6. confirm by tier;
    7. one transaction, a version snapshot, one undo group;
    8. **re-read and compare**, rolling back on mismatch;
    9. templated numbers and the grounding check.
66. **Risk tiers** (E:594-600):
    - T0 read: execute.
    - T1 additive: execute with an undo toast.
    - T2 modify: preview and confirm.
    - T3 delete, bulk (> 20 rows), lossy: preview and a confirmation that **names the count**.
    - T4 (`page_purge`, `trash_empty`, vault, secrets, backup restore, Google writes, security settings): **not in the registry**.
67. **Dynamic id grammar:** id fields accept only ids already seen in tool results, or "ask" (E:574-575).
68. **Budgets:** ≤ 12 calls per request; ≤ 3 consecutive failures; no identical call more than twice; 60 s on R1 with a Stop button; ≤ 1,000 rows per write; about 3 of 4 cores (E:613-616).
69. **Rust computes every number.** The model picks `db_query`/`AggFn` or `lifeapp_metrics`, and a template inserts the values (E:618-625).
70. **Injection defence:** no egress tool; plans come from the person's words only (CaMeL); provenance tags force T2/T3 when content drives the target; spotlighting plus instruction-hierarchy data (E:637-653).
71. **Outputs** are one of {call, ask, answer, cannot}. Hand-back opens the right screen pre-filled (E:655-663). Logs hold only shapes, hashes, codes and latencies. A full trace is opt-in and kept **in the encrypted vault** (E:665-674).
72. **The invariant is "no *user* data leaves the device".** The model download needs its own NetGuard host, a pinned hash or signature, and a resumable streaming download (E:901). NetGuard today caps at 50 MiB with a 30 s timeout (runtime track).

### 3.13 CI and rollout

73. **CI** (E:493-505):
    - a 200-task dev smoke per training run;
    - the full locked suite per candidate, plus ≥ 20% on R1/R2 CPU;
    - the fresh set;
    - about 50 desktop UI tasks via `scripts/e2e`;
    - G17.

    **Any** change to the base, quant, llama.cpp, grammar or prompt reruns everything.
74. **Rollout** (E:507-519): dogfood, then an opt-in beta that is off until the person enables it and downloads the model (no placeholder UI), then GA when all gates pass on the locked and fresh sets with 0 beta invariant violations. Keep a kill switch and the previous model file for rollback. Timeline: 6-8 weeks (T:548-557). **[S]** Run the intel pilots first.

---

## 4. Corrections and overclaims removed

The numbers are already marked "corrected" in §2. This section keeps only the corrections that change a decision.

**training.md (T:689-823)**

1. **Packing.** Packed training on the PyTorch fallbacks leaks state between samples; "works without kernels, only slower" is wrong (T:710).
2. **ToolRL.** The reported gains are cold-start RL compared against SFT. With SFT done first, RL adds little: 40.93 at 1.5B and 46.42 at 3B. It also cuts no-call accuracy at 1.5B (T:713).
3. **AgentScaler.** The regression it shows is an SFT effect (T:715).
4. **Q4 cliff.** It was measured in reasoning mode, in a single run, from a baseline 12.7 points above Qwen's own card (T:708; benchmarks-honesty).
5. **Datasets.** ToolACE and Nemotron-v2 CS break the file's own exclusion rule (T:720-721).
6. **Qwen4-35B-A3B.** It is 56.8B parameters, about 114 GB, so it does not fit one 80 GB GPU (T:764).
7. **Budget.** HF Jobs has no H100. The 2B costs $435-800 on H200 or $690-1,270 on A100, plus $400-700 for the 4B. The RL step-time estimate is unsourced and could be 2× (T:723, T:807).
8. **Shares.** In-domain data is 73.1% and long data 17.7% (T:724).
9. **TRL defaults.** `epsilon_high` and `max_completion_length` must be set explicitly (T:712).
10. **Apache notice.** No NOTICE file ships; the §4(b) notices apply instead (T:766).

**evaluation.md (E:821-967)**

11. **Undo.** It is not "by construction"; there is no Rust undo journal yet (E:861).
12. **Gate thresholds.** They are unreachable under the file's own clustering rule (E:870-881).
13. **G17 and model size.** G17 rules out the 4B on R1. Decode speed must count the KV reads (E:854, E:887).
14. **Grammar errors.** Generation continues after a grammar error, so G1 rests on the Rust validator (E:849, E:895).
15. **Fast paths and baselines.** The fast paths are narrow (E:862). The BFCL baselines are stale and the strong small tool models carry research-only licences (E:889-891).
16. **Data egress.** The invariant is "no **user** data leaves the device"; the model download itself is egress (E:901).
17. **Scope and wording.** The Attacker-Moves-Second result applies to "most" defences, not all (E:847). The In-Writing result is not about tool calling (E:851). RULER's figures are for 2024 models (E:856). Sample sizes for a lower bound of 95% or more are about 203 and 457 (E:858). Q4 sizes rise 1-8% (E:853). The Mu, Phi Silica, Epoch and WorkBench Revisited claims are unverifiable (E:863-864).

---

## 5. Contradictions

### 5.1 Within and between the two files

- **C1 Identity bar.** training.md gates at ≥ 98% on held-out probes (T:350, T:540). evaluation.md G11 requires 100% of 200, with and without the system prompt (E:474). *Resolution:* 100% for release, 98% per checkpoint.
- **C2 Decoding.**
  - evaluation.md assumes **greedy** decoding and builds its consistency metric on that (E:153-155, E:322).
  - training.md's fact-check cites the card's sampler (T 1.0, presence_penalty 2.0) and says "freeze the shipped sampler" (T:770).
  - RL samples at T 1.0 (T:524).
  - *Resolution:* use greedy or near-greedy decoding for tool turns, frozen and evaluated exactly as shipped.
- **C3 Context ambition.**
  - training.md keeps 262k, spends 17.7% of tokens on 16-32k samples, and gates on RULER 32/64K (T:362-367).
  - evaluation.md uses a 4-8k budget on R1, routes anything longer to tools, and tests H at 4k/8k/16k (E:631-635, E:285).
  - *Resolution:* shrink the long bucket and keep RULER as a regression check only.
- **C4 Undo.** evaluation.md's body claims "by construction" (E:105, E:604-606); its fact-check refutes this (E:861).
- **C5 Reward vs checker.** Both use state-checked binary success, but neither says the two must share code. Make it a rule (§3.1, item 5).
- **C6 Hallucinated tools.** training.md's fact-check wants a ship gate for them (T:759). evaluation.md only lists them as a diagnostic. Add the gate.
- **C7 Thresholds vs statistics.** evaluation.md's gates (E:459-481) contradict its own cluster-bootstrap rule (E:398-401; E:870-881).

### 5.2 With other tracks

- **X1 Base.**
  - training.md defaults to Qwen3.5-2B, with a MiniCPM5-2B bake-off (T:489).
  - feas-models defaults to **Qwen3.5-4B**.
  - evaluation.md's G17 (E:887) and the runtime track (4B prefill 12-24 tok/s on CPU) show the 4B fails on CPU laptops.
  - *Net:* two tiers, chosen by micro-benchmark. The 4B is trained with LoRA r = 256 or full FT on 2 GPUs (T:489).
- **X2 Shape.** training.md: SFT → DPO? → one RL run. The intel track (distill-rl, data-math, sota-recipes): SFT → per-domain RL specialists → multi-teacher OPD merge → QAD → calibration gate. OPD from a larger teacher is conditional on a teacher-gap pilot.
- **X3 Teacher.**
  - training.md's teacher (Qwen3.8-27B or Qwen4-35B-A3B) writes language only (T:221).
  - OPD needs a **same-family, same-tokenizer** teacher 3-7× the student size that beats it by ≥ 5 points on 512 harness tasks: Qwen3.5-9B for the 2B, Qwen3.5-27B for the 4B.
  - These are different roles. Qwen4's tokenizer compatibility is unverified.
- **X4 RL algorithm.** training.md uses DAPO. Intel uses CISPO/GSPO with DAPO sampling and overlong filtering. Both use β 0 and the 10-90% filter. Both warn about no-call damage.
- **X5 Thinking.** training.md is non-thinking only (T:293-295). Intel runs the inline tier non-thinking but gives the agent tier ≤ 256 thinking tokens on CPU (512-1,024 on GPU), trained with RL. sota-recipes caps generation at 1,024.
- **X6 Replay.** training.md: 3.7%. data-synthesis: 20-30%, and it mis-cites training.md §7.2 as its source. Resolve with an ablation.
- **X7 Quant.** Both pick Q6_K for the 2B CPU tier. quantization-intelligence adds F16 DeltaNet gates, QAD-Q4_0 for v1.1, and the x86 repack advantage for Q4. It still quotes the Tau2 −25.6 as "13.6% agentic loss", which training.md's fact-check scoped to reasoning mode.
- **X8 Runtime LoRA.** training.md T:377 serves LoRA at runtime; merging-adapters says no runtime LoRA, one merged checkpoint per tier.
- **X9 Budget.** training.md: $1,500 cap, corrected to $435-1,270 for the 2B. Intel: $0.8k-8.8k for the full programme, with $75-515 of pilots first.
- **X10 Suite size.**
  - evaluation.md: 2,200 tasks, 100-300 per category.
  - benchmarks-honesty: ≈710 effective, and ≥ 1,000 paired items per claim.
  - distill-rl: ≥ 1,000 per family, plus a random-reward control.
  - data-math: a 5-point "beats" claim needs 626-940 independent or 1,190-1,790 clustered items.
- **X11 4B text size.** training.md has ≈4.35B (T:389); feas-models has ≈4.21B. Use 4.21B.
- **X12 Packing.** training.md: kernels plus an equality test. distillation: disable packing unless TRL #8499 is fixed (unverified). Both fail closed, so they agree in effect.
- **X13 Small-beats-large precedent.** training.md leans on TinyAgent (T:98). benchmarks-honesty and data-synthesis note its test came from the same generator as its training data. Disjoint test authors and a fresh set are therefore mandatory.

---

## 6. Risks and open questions

**Risks**
1. **The harness is the critical path.** Data, RL, evaluation and G13 all depend on `emp-assist`, the harness and the undo journal, and none of them exists (T:798, E:861).
2. **Silent training corruption:**
   - packing without the kernels;
   - the `max_length` default of 1024;
   - the `ε_high` and completion-length defaults (T:710-712).

   Mitigation: fail-closed preflights.
3. **Restraint regressions** come from both SFT (AgentScaler) and RL (ToolRL −15 at 1.5B). The Qwen3.5 bases are already weak at restraint (RelyToolBench 23.64 for the 2B; When2Call-MT 37.85 for the 4B per feas-models). This is the owner's "no dumb actions" line, so gate after every stage.
4. **The non-thinking quant penalty is unmeasured** (T:708). Plan no Q4 tier before it is measured or QAD exists.
5. **Multi-turn ceiling at 2B.** ToolRL multi-turn is 2-4%; BFCL multi-turn is 11% / 22%. Category K and G3's pass^3 ≥ 75% may be out of reach. Mitigations: macro tools, scripted clarification, the 4B GPU tier (T:587, E:94-96).
6. **Prefill dominates CPU latency, and every input is unverified** (E:855). The hybrid model needs prefix snapshot and restore (runtime track).
7. **The evaluation can mislead:**
   - a same-generator test overstates accuracy by about 25 points (Genie, data-math digest);
   - checkers disagree with humans 18.5% of the time (E:893);
   - simulators drift;
   - clustering shrinks the effective n.
8. **Licence drift and provenance.** Two generators are already unknown, and OpenMDW pushes rights clearance onto us. Snapshot licences on download (T:104, T:719).
9. **Budget overrun:** RL step time could be 2× (T:807), MFU is a guess (T:806), and the intel programme reaches $8.8k.
10. **Thin 1.0 performance margins** (memory note). The runtime must default to unloaded and lazy (G17).
11. **The MTP head is lost by fine-tuning** (T:757).

**Open questions**
- Q1. Can TRL `environment_factory` run 512 concurrent rollouts, or do we need a process pool or verl (T:598, T:809)?
- Q2. What MFU does GatedDeltaNet reach with FLA on H100/H200 (T:599)? Is an H200 at least as fast as an H100 (T:753)?
- Q3. Who generated ToolACE and the Nemotron-v2 CS data (T:720-721)?
- Q4. Are open-teacher outputs derivative works (counsel)? Self-hosting avoids the hosted-API output terms (T:262-263).
- Q5. Does a Qwen3.5 LoRA load in llama.cpp? This is moot if runtime LoRA is dropped (T:776).
- Q6. Is the "6 GB" target VRAM or system RAM (T:600)?
- Q7. Which licence-clean simulator and judge model should we use (E:732)?
- Q8. Does llama.cpp CPU output vary with thread count (E:897)?
- Q9. What are the real Qwen3.5-2B and 4B prefill and decode speeds on R1-R3? None are measured.
- Q10. What is the template ICC? Pre-register it before sizing the suite.

---

## 7. Decisions only the owner can make (recommended default in bold)

1. **Tiers.** **Two tiers. Build and gate the 2B (Qwen3.5-2B) for CPU and 8 GB laptops first. Train the 4B for 6 GB GPUs after the 2B passes. Pick the tier by micro-benchmark.**
2. **Budget, staged.**
   - **≤ $500 for pilots** (teacher gap, RL step time, packing preflight);
   - then **≤ $1,500 for the 2B core on HF Jobs H200**;
   - then **≤ $1,500 for the 4B**;
   - each stage released only after the previous gate passes.
   - Approve the full intel programme (up to $8.8k) only on pilot evidence.
3. **Provider.** **HF Jobs** (H200 $5/h, A100 $2.50/h, per-minute, no H100). Keys go in environment secrets. Model repos stay private until release (T:563-566).
4. **Identity fact sheet.** **Name, developer, version scheme, languages, and the honest answer "fine-tuned from the open Qwen3.5 model". Never claim training from scratch. Include the Apache §4(b) notice** (T:567, T:592, T:766).
5. **Legal.** **Use only Apache-2.0 and MIT teachers, self-hosted, and no closed-API outputs.**
   - **Exclude** APIGen-MT-5k, glaive v2, Dolci, ToolACE and Nemotron-v2 CS (until confirmed).
   - **Accept** the Kimi-K2-derived Toucan subset (below its thresholds) and record it.
   - **Ship** `THIRD_PARTY_DATA.md` (T:568-572).
6. **Closed models as judge or simulator.** **No. Use an open model offline.** Closed models may serve only as a large reference on synthetic fixtures, after legal clears evaluation-only use (T:258, E:486-488).
7. **Agent-tier thinking.** **Non-thinking for v1. Add a ≤ 256-token thinking agent tier only if it wins a paired evaluation at the shipping quant on R1.**
8. **Low-RAM Q4 tier.** **None in v1 (Q6_K only). QAD-Q4_0 in v1.1 if it passes every gate.**
9. **Thresholds and suite size.** **Keep the point targets. Size by effective n (about 2× tasks in A-G and K). Use Clopper-Pearson or Bayesian intervals at n = tasks.** Narrow the public claims if the suite stays small.
10. **T1 auto-execute.** **Preview T1 during beta too. Allow auto-execute with undo only after G12/G13 hold and beta shows 0 invariant violations.** This follows from "no dumb actions" and "do not shove AI".
11. **Telemetry.** **Local-only shadow statistics, no failure reports.** Opt-in anonymised reports only if the owner accepts them under the privacy stance (E:515-516, E:732-733).
12. **Kill switch.** **A local setting plus disabling via update. No remote flag** (E:518-519).
13. **Hardware and people.**
    - **Reference machines:** R1 (4-core, 8 GB, single-channel, Windows), R2 (M1 8 GB), R3 (Linux, dual-channel), plus a 6-8 GB GPU laptop.
    - **People:** a separate test-generator author, 2-4 h/week of gold audits, and 2 raters for ≥ 300 conversations per release (T:574-575, E:409-413).
14. **1.0 groundwork.** **None.** The harness, eval, undo-journal and streaming-NetGuard work is post-1.0 and needs explicit approval (`SPEC.md:148`).
