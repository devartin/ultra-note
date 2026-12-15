# Long context and large datasets for a 1–4B local assistant (dimension: long-context)

Date: 2026-12-15. Scope: how a 1–4B on-device model should handle thousands to 100k+ database rows, hundreds of long
notes and years of transactions. Method: primary sources (benchmark READMEs and papers, model cards and `config.json`
files fetched from the Hugging Face API, llama.cpp headers and server docs, crates.io) plus a read-only pass over this
repository (file:line). Nothing was downloaded beyond small text files, nothing was installed, and no model was run.
This machine has no GPU and is shared, so **every speed figure here is either a published measurement (cited) or
arithmetic from one (marked [ESTIMATE])**.

Markers: **[UNVERIFIED]** = seen only in a search snippet or a secondary source; **[ESTIMATE]** = my arithmetic;
**[NOT FETCHED]** = a standard reference I cite but could not open in this session.

---

## 0. Answer on one page

1. **Claimed context is not usable context, and the gap is worst for small models.**
   - RULER: "almost all models fall below the threshold before reaching the claimed context lengths". Qwen3-4B's
     effective length is 64K, Phi3-mini-3.8B's is 32K and EXAONE-4.0-1.2B's is 32K, all against claims of 128K or more.
   - NoLiMa removes literal overlap between question and needle. On it, Gemma 3 4B scores 73.6 at base and falls to
     16.4 at 4K, 7.5 at 8K and 0.9 at 32K, an effective length under 1K. Llama 3.1 8B's effective length is 1K.
   - **Qwen3.5-2B is the default base.** On NVIDIA's harness it scores RULER 64K **92.02** at Q4_K_M but LongBench v2
     (48K) **28.64**. That is about random: 25% for 4-way multiple choice. Synthetic retrieval passes while reasoning
     over long text fails.
   - **Qwen3.5-4B** holds up better: LongBench v2 58.28 at Q4_K_M.
   - **Design rule:** the model never reads raw rows or whole note collections. It reads short, exact, Rust-computed
     results.
2. **On cheap hardware the binding limit is prefill time, not memory.**
   - Qwen3.5-2B has only 6 full-attention layers × 2 KV heads × 256, so its KV is **12,288 B/token**: 32k tokens
     cost 0.375 GiB. Memory does not stop long prompts.
   - A 4-core x86 laptop prefills about **45–90 tok/s** [ESTIMATE from a measured 7B point]. So an 8k prompt takes
     1.5–3 min and a 32k prompt about 8–17 min.
   - A 6 GB laptop GPU (RTX 4050 Laptop: measured 7B Q4_0 pp512 = 1,725.85 t/s) does Qwen3.5-4B 8k in about
     2.5–5.5 s [ESTIMATE].
   - So context limits are set **per tier by latency**, inside a model-quality ceiling (§5.1).
3. **Use tools, retrieval and map-reduce instead of stuffing the context.** The repo already has most of the machinery:
   - an exact filter, sort, group and aggregate engine: `crates/emp-store/src/query/engine.rs:45`, with `Decimal`
     money sums (`agg.rs:1-2`) and an exact `total` (`model.rs:1414`);
   - type-checked filter validation (`filter.rs:155`, `ops_for` `:68`, depth ≤ 3, ≤ 100 conditions);
   - block-level BM25 search with a sealed, encrypted snapshot (`search/mod.rs:37`, `:454`; `search/service.rs:85`);
   - cancellable jobs with progress (`lib.rs:78`, `src-tauri/src/jobs.rs:5`).

   What is missing:
   - a local vector index fused with BM25 (RRF), using **EmbeddingGemma-2** (Apache-2.0, MRL 256d) or
     **granite-embedding-small-english-r2** (47M, Apache-2.0);
   - schema summaries, top-N with an exact "other" remainder, truncation flags (charts truncate silently today:
     `chart.rs:102`);
   - a map-reduce job runner.
4. **Use the JSON query DSL, not SQL.** The existing `Filter`/`Sort`/`GroupBy`/`AggFn` model is serde-validated and
   computes formula and rollup columns in Rust. Two problems with SQL:
   - small models are unreliable at it: specialised 0.5–3B models reach only 57–67% execution accuracy on BIRD dev
     (SLM-SQL);
   - SQL over the store would bypass validation and miss computed properties.

   The DSL also maps directly onto grammar-constrained decoding.
5. **Long tasks run as jobs.** Each shows an up-front ETA from a measured device rate, streams `JobEvent` progress,
   can be cancelled per token or per ubatch, keeps partial results, and is gated by a confirmation when the ETA is
   over about 60 s. §5.3 gives expected latencies per task and tier.

---

## 1. Effective vs claimed context

### 1.1 What each benchmark measures

| Benchmark | What it tests | Why it matters here | Source |
|---|---|---|---|
| **RULER** (NVIDIA, COLM 2024) | 13 synthetic tasks: multi-key/multi-value needles, variable tracking, common/frequent-word aggregation, QA. "Effective length" = longest length that beats Llama-2-7B's 4K score (85.6) | Shows decay with length; aggregation tasks are close to "count things in a long list" | https://github.com/NVIDIA/RULER ; https://arxiv.org/abs/2404.06654 |
| **NoLiMa** (ICML 2025) | Needle with **minimal lexical overlap** with the question (latent association). Effective length = longest context with ≥ 85% of the base score | Real user questions rarely repeat the note's wording ("what did the plumber charge?" vs a note saying "paid Dan for the pipe fix") | https://huggingface.co/datasets/amodaresi/NoLiMa ; https://arxiv.org/abs/2502.05167 |
| **HELMET** (ICLR 2025) | 7 application categories (RAG, citation, re-ranking, ICL, long QA, summarisation, synthetic recall) | Finds synthetic NIAH a poor predictor of downstream tasks; recommends RAG-style tasks as proxies | https://arxiv.org/abs/2410.02694 ; https://princeton-nlp.github.io/HELMET |
| **LongBench v2** (ACL 2025) | 503 hard multiple-choice questions, 8k–2M words; human experts 53.7% (15-min limit); best direct model 50.1%, o1-preview 57.7% | Measures *reasoning* over long material; random = 25% | https://arxiv.org/abs/2412.15204 |
| **Lost in the Middle** (TACL 2024) | Position of the relevant passage among 10–30 retrieved docs | U-shaped accuracy: best at start/end, worst in the middle, sometimes below closed-book | https://aclanthology.org/2024.tacl-1.9/ |
| **Context Rot** (Chroma, July 2025) | 18 LLMs on deliberately simple tasks while input grows; distractors; needle–question similarity | Degradation appears even on trivial tasks; worse with low similarity and with distractors | https://research.trychroma.com/context-rot |
| **AA-LCR**, **MRCR v2** | Long-context reasoning (vendor-reported on cards) | Only source for 2026 small models | model cards below |

### 1.2 Numbers for small models at 8k / 32k / 64k / 128k

**RULER** (from the NVIDIA/RULER README table; average over 13 tasks):

| Model | Claimed | Effective | 4K | 8K | 16K | 32K | 64K | 128K |
|---|---|---|---|---|---|---|---|---|
| EXAONE-4.0-1.2B | 64K | 32K | 87.0 | 86.7 | 88.8 | 81.1 | 77.4 | – |
| Phi3-mini (3.8B) | 128K | 32K | 92.2 | 91.5 | 90.7 | 87.5 | 80.6 | 66.7 |
| Qwen3-4B | 128K | 64K | 95.1 | 93.6 | 91.0 | 87.8 | 77.8 | 66.0 |
| Llama3.1-8B (ref.) | 128K | 32K | 95.5 | 93.8 | 91.6 | 87.4 | 84.7 | 77.0 |
| Qwen3-8B (ref.) | 128K | 64K | 96.3 | 96.0 | 91.8 | 91.2 | 82.1 | 77.4 |
| Mistral-7B (ref.) | 32K | 16K | 93.6 | 91.2 | 87.2 | 75.4 | 49.0 | 13.8 |

**NoLiMa** (README table; effective = longest length with ≥ 0.85 × base):

| Model | Base (thr.) | Effective | 1K | 2K | 4K | 8K | 16K | 32K |
|---|---|---|---|---|---|---|---|---|
| Gemma 3 4B | 73.6 (62.6) | **< 1K** | 50.3 | 35.3 | 16.4 | 7.5 | 2.3 | 0.9 |
| Llama 3.1 8B | 76.7 (65.2) | 1K | 65.7 | 54.4 | 44.1 | 31.9 | 22.6 | 14.2 |
| GPT-4o mini | 84.9 (72.2) | < 1K | 67.7 | 58.2 | 44.1 | 32.6 | 20.6 | 13.7 |
| GPT-4o | 99.3 (84.4) | 8K | 98.1 | 98.0 | 95.7 | 89.2 | 81.6 | 69.7 |

The README says: "We evaluate 12 popular LLMs that claim to support contexts of at least 128K tokens … At 32K, for
instance, 10 models drop below 50% of their strong short-length baselines." (Gemma 3 rows were added later.)

**2026 small models.** These are model cards and one third-party harness. The vendor numbers are BF16 unless noted.

| Model | RULER 64K | RULER 128K | LongBench v2 | AA-LCR | Other | Source |
|---|---|---|---|---|---|---|
| **Qwen3.5-2B** | **90.65 → 92.02** (BF16 → Q4_K_M, NVIDIA harness) | – | **32.12 → 28.64** (48K, NVIDIA); 38.7 (card, thinking) | 25.6 (card) | — | NVIDIA Nemotron-3.5-Bolt cards; https://huggingface.co/Qwen/Qwen3.5-2B |
| **Qwen3.5-4B** | **95.15 → 95.37** (NVIDIA) | 84.63 (LiquidAI table) | **59.93 → 58.28** (48K, NVIDIA); 50.0 (card) | 57.0 (card) | — | NVIDIA cards; https://huggingface.co/Qwen/Qwen3.5-4B |
| Gemma-4-E2B | 79.25 → 77.92 (NVIDIA) | – | 40.89 → 37.25 (NVIDIA) | – | MRCR v2 8-needle 128k **19.1%** | NVIDIA cards; https://huggingface.co/google/gemma-4-E2B-it |
| Gemma-4-E4B | 86.55 → 86.14 (NVIDIA) | 18.82 (LiquidAI table) | 49.34 → 45.70 (NVIDIA) | 39.33 (LiquidAI table) | MRCR v2 128k **25.4%** | same + https://huggingface.co/LiquidAI/LFM3-1.7B |
| LFM3-1.7B | – | 65.56 (vendor) | – | 52.83 (vendor) | card: "not recommended for agentic coding or complex multi-step reasoning" | https://huggingface.co/LiquidAI/LFM3-1.7B |
| MiniCPM5-2B | – | 37.96 (LiquidAI table) | – | 49.34 (LiquidAI table) | — | same |
| granite-4.2-3b (dense) | 67.52 | 55.30 | – | – | — | https://huggingface.co/ibm-granite/granite-4.2-3b |
| SmolLM3-3B (base) | 67.85 | 61.03 | – | – | RULER 32k 76.35 | https://huggingface.co/HuggingFaceTB/SmolLM3-3B |
| Qwen3-1.7B-Base | 57.18 | 43.03 | – | – | RULER 32k 70.63 | SmolLM3 card |

NVIDIA's card says: "Accuracy numbers are measured by NVIDIA under a consistent harness (NeMo Gym); they may differ
from vendors' self-reported numbers." The NVIDIA numbers were collected by the base-model dimension; see
`base-models.md` §6.1.

### 1.3 What these numbers mean for us

- **Synthetic retrieval is not reasoning.** Qwen3.5-2B scores RULER 64K 92 and LongBench v2 28.6 under the same
  harness at Q4_K_M. A 2B model can *find* a planted fact in 64K tokens but cannot *reason* across 48K tokens of
  material. HELMET says the same in general: NIAH-style scores do not predict downstream performance.
- **Low lexical overlap is the realistic case, and the hardest.** On NoLiMa, a 4B dense model (Gemma 3 4B) is
  already below half its base score at 2K. Our users ask in their own words, not the note's words. This argues for
  hybrid retrieval: dense embeddings catch paraphrase and BM25 catches exact names and amounts.
- **Position matters.**
  - Lost in the Middle shows a U-curve.
  - Context Rot shows decay even on trivial tasks, and more decay with distractors.
  - So put at most 5–8 retrieved chunks right before the question, put the best-scoring chunk last (next to the
    question), and repeat the key instruction after the evidence.
- **Quantization.**
  - RULER barely moves at Q4_K_M for Qwen3.5.
  - LongBench v2 loses 3.5 points (2B) and 1.7 points (4B).
  - The agentic Tau2 loses 25.6 points (2B) per `base-models.md`.
  - Long-context evaluation must run on the shipped GGUF and quant.
- **Hybrid architectures help memory, not reasoning quality.** Gated DeltaNet (Qwen3.5), conv + attention (LFM) and
  sliding + global with KV sharing (Gemma 4) all shrink the KV cache, but they do not guarantee long-context quality.
  In one vendor table, RULER 128K ranges from 1.15 (LFM2.5-2.6B, beyond its native 32K) to 65.56 (LFM3-1.7B) within
  the same family. LongBench-style reasoning still tracks parameter count.

**Working ceilings, whatever the hardware** [judgement from the tables above; must be confirmed by our own eval, which
`evaluation.md` category H defines]:

| Model | Raw text the model should *reason* over in one prompt | Raw text it may *scan for a fact* | Above that |
|---|---|---|---|
| Qwen3.5-2B (Q4/Q5) | **≤ 8k tokens** | ≤ 32k | retrieval + map-reduce, always |
| Qwen3.5-4B (Q4_K_M) | **≤ 32k tokens** | ≤ 64k | retrieval + map-reduce |

---

## 2. Speed and memory in llama.cpp

### 2.1 KV cache per token (arithmetic from `config.json`)

KV bytes per token at f16 = 2 (K, V) × full-attention layers × KV heads × head_dim × 2 B. Configs come from
`https://huggingface.co/<repo>/raw/main/config.json`. The table matches `rust-inference.md` §6.1.

| Model | Layout | KV/token f16 | 8k | 32k | 64k | 128k | q8_0 at 32k (× 34/64 = 0.53125) |
|---|---|---|---|---|---|---|---|
| **Qwen3.5-2B** | 24 = 18 DeltaNet + 6 full; 2 × 256 | 2·6·2·256·2 = **12,288 B** | 96 MiB | **384 MiB** | 768 MiB | 1.5 GiB | 204 MiB |
| **Qwen3.5-4B** | 32 = 24 linear + 8 full; 4 × 256 | 2·8·4·256·2 = **32,768 B** | 256 MiB | **1 GiB** | 2 GiB | 4 GiB | 544 MiB |
| LFM3-1.7B | 24 = 13 conv + 6 global + 5 sliding(256); 4 × 128 | 12,288 B | 96 MiB | 384 MiB | 768 MiB | 1.5 GiB | 204 MiB |
| Gemma-4-E2B | 35 = 28 sliding(512) + 7 global; 20 layers share KV | ≤ 7,168 B (upper bound) | ≤ 56 MiB | ≤ 224 MiB | ≤ 448 MiB | ≤ 896 MiB | — |
| Qwen3-4B-Instruct-2507 (dense, for contrast) | 36 full; 8 × 128 | 147,456 B | 1.125 GiB | **4.5 GiB** | 9 GiB | 18 GiB | 2.39 GiB |

The hybrid models also keep a fixed recurrent state: about 18 MiB for Qwen3.5-2B and 48 MiB for Qwen3.5-4B
(`rust-inference.md` §6.1).

**Conclusion.** For hybrid 2B models, memory never limits context below 64k. Even on 8 GB machines, the limit is
prefill latency (§2.2). KV quantization only matters for the 4B at ≥ 64k on a 6 GB GPU.

### 2.2 Prefill (prompt processing) speed and time to first token

Prefill is compute-bound. Speed scales with FLOPs per token: about 2 × non-embedding parameters, plus attention, which
grows with context but only in the full-attention layers.

- **Base FLOPs.** Qwen3.5-2B has about 1.37 B non-embedding parameters (`rust-inference.md` §6.4 counts it from the
  config), so about 2.74 GFLOP/token. LLaMA-2-7B has about 6.5 B, so about 13 GFLOP/token. Ratio ≈ 4.7.
- **Attention overhead at 32k.**
  - Qwen3.5-2B: 6 full layers with q-dim 8 × 256 = 2,048. Average extra = 2 × 2,048 × 32,768 × 6 ≈ 0.8 GFLOP/token,
    about **+29%** over the base.
  - Qwen3.5-4B: 8 layers with q-dim 4,096. Extra ≈ 2.1 GFLOP on about 6.8 GFLOP, about **+31%**.
  - At 8k both overheads are under 8%.
  - A dense 36-layer model would pay that attention cost on every layer.

**Measured reference points:**

| Hardware | Measured (LLaMA-2-7B Q4_0, llama-bench) | Source |
|---|---|---|
| i7-8550U, 4 cores / 8 threads, 4 threads | pp512 13.40 t/s, tg 5.64 t/s | search snippet only, host blocked → **[UNVERIFIED]** (also used in `rust-inference.md` §6.3) |
| Apple M1, 7/8 GPU cores (68 GB/s) | pp512 107.81 / 117.96, tg128 14.19 / 14.15 | https://github.com/ggml-org/llama.cpp/discussions/4167 |
| Apple M2 8-core (100 GB/s) | pp512 145.91, tg128 21.7 | same |
| Apple M3 10-core (100 GB/s) | pp512 186.75, tg128 21.34 | same |
| Apple M4 10-core (120 GB/s) | pp512 221.29, tg128 24.11 | same |
| Apple M1 Pro 14-core (200 GB/s) | pp512 232.55, tg128 35.52 | same |
| **RTX 4050 Laptop, 6 GB** | **pp512 1,725.85, tg128 43.72** (no FA) | https://github.com/ggml-org/llama.cpp/discussions/15013 |
| RTX 2060 SUPER 8 GB | pp512 1,420.24 / 1,563.77 (FA), tg128 60.04 / 61.13 | same |
| RTX 3060 12 GB | pp512 2,137.50 / 2,407.67 (FA), tg128 75.57 / 76.92 | same |
| RTX 4060 Ti 8 GB | pp512 3,394.63 / 3,803.45 (FA), tg128 63.86 / 64.03 | same |

**Scaled time to first token (TTFT)** [ESTIMATE]. Method: pp × 4.7 (2B) or × 1.9 (4B), with a 0.5–1.0 range factor
because the Gated-DeltaNet kernels are newer and less tuned on every backend. Then 32k is divided by about 1.3 for
attention on GPU and Metal, and about 1.4 on CPU, where attention is less efficient.

| Tier | Model | pp (short ctx) | TTFT 2k (cold prefix) | TTFT 8k | TTFT 32k |
|---|---|---|---|---|---|
| T0: 4-core x86 laptop, 8 GB, iGPU unused | Qwen3.5-2B Q4 | 45–90 t/s | 22–44 s | **1.5–3 min** | **8–17 min** |
| T0 | Qwen3.5-4B Q4 | 18–36 t/s | 1–2 min | 4–7.5 min | 21–42 min |
| T1: Apple M1/M2 8 GB (Metal) | Qwen3.5-2B Q4 | 300–700 t/s | 3–7 s | **12–27 s** | 1–2.5 min |
| T2: **6 GB laptop GPU** (RTX 4050 Laptop class) | Qwen3.5-4B Q4_K_M | 1,500–3,300 t/s | 0.6–1.3 s | **2.5–5.5 s** | **13–28 s** |
| T2 | Qwen3.5-2B Q4/Q5 | 3,000–8,000 t/s | 0.3–0.7 s | 1–2.7 s | 5–14 s |
| T3: M1 Pro / M-series 16 GB+ | Qwen3.5-4B Q4_K_M | ~350–440 t/s | 5–6 s | 19–23 s | 1.6–2.1 min |

**Decode.** Decode speed is bandwidth-bound; see `rust-inference.md` §6.3:
- T0, 2B: about 12–17 t/s.
- M1, 2B: about 30–40 t/s.
- RTX 4050 Laptop, 4B: about 50–55 t/s [ESTIMATE]. The arithmetic: the 7B Q4_0 file is 3.82 GB, and 3.82 GB ×
  43.72 t/s ≈ 167 GB/s effective. 167 / 2.74 GB ≈ 61 t/s as an upper bound.

**Consequences:**
- On T0, every token in the prompt costs 11–22 ms. A 25-row × 6-column pipe table is about 900 tokens, which adds
  10–20 s before the first word. **Tool results must be budgeted in tokens per tier (§5.1), not in rows.**
- The static prefix is the system prompt plus tool signatures, about 2–2.5k tokens. It must be computed once and
  restored from a state file. Without that, every new conversation on T0 starts with a 22–44 s stall.
- The user's default target, "like 6 GB VRAM or laptops", spans a 40–100× prefill gap (T0 vs T2). One fixed context
  size cannot serve both. Measure the device at first load and pick the tier (§5.1).

### 2.3 KV-cache quantization, flash attention and caching across turns

**KV types.** llama-server allows `-ctk/-ctv` ∈ {f32, f16, bf16, f8_e4m3, q8_0, q4_0, q4_1, iq4_nl, q5_0, q5_1};
the default is f16 (`tools/server/README.md`, saved under `dl/lcpp/tools_server_README.md:71-72`). The C API marks
`type_k`/`type_v` as **"[EXPERIMENTAL]"** (`include/llama.h:407-408`).

**Quality evidence:**
- One user benchmark on **Qwen3.5-9B** (hybrid) reports "Token-level identical output between f16 and q4_0 KV cache"
  (BLEU 1.000, n = 50).
- In the same thread, another user measured trajectory scoring on Qwen3.6-35B-A3B and found "q4_0/q4_0 is DEGRADED —
  path score 65.70 vs 100".

Source: https://github.com/ggml-org/llama.cpp/issues/21385 (closed "not planned"; user reports, not maintainer
results).

**Verdict:**
- Keep **f16** wherever it fits. For a hybrid 2B it costs only 384 MiB at 32k.
- Use **q8_0 K and V** for the 4B at ≥ 64k on a 6 GB GPU. This saves 0.94 GiB at 64k.
- Never use q4_0 KV without passing our long-context and tool-use eval.
- I could not verify from a primary source whether current master needs flash attention for a quantized V cache
  **[UNVERIFIED]**. Set FA to `auto`/`on` whenever the KV cache is quantized.

**Flash attention:**
- llama-server documents `-fa, --flash-attn [on|off|auto]` with default `'auto'` (`tools_server_README.md:56`). The
  C API has `flash_attn_type` (`llama.h:194`, `:393`).
- On GPUs the llama.cpp CUDA scoreboard shows FA faster at pp512: for example RTX 3060 2,137.50 → 2,407.67 (+13%)
  and RTX 4090 11,992.70 → 14,770.63 (+23%) (discussion #15013).
- On CPU I found no current long-context FA benchmark. An old ik_llama.cpp discussion (#25) reported CPU FA slower at
  the time **[dated; re-measure]**.
- Recommendation: `auto`, then A/B pp8192 with FA on and off on T0 hardware in CI's perf rig.

**Prompt and KV caching across turns:**
- **Prefix reuse within a session.** llama-server's `--cache-prompt` is on by default. `--cache-reuse N` reuses
  chunks "via KV shifting" (`:227-228`).
- **Hybrid and recurrent models cannot rewind.** `llama_memory_seq_rm` "Returns false if a partial sequence cannot be
  removed" (`llama.h:788-789`). A Gated-DeltaNet state cannot be cut back to an earlier token. So:
  - the conversation must be **append-only**;
  - "regenerate" and "edit message" must restore a **snapshot**.
- **Snapshots.**
  - API: `llama_state_seq_get_data_ext` / `llama_state_seq_set_data_ext`, with `LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY`
    for "partial states, such as SWA KV cache or recurrent cache" (`llama.h:928-947`).
  - File form: `llama_state_seq_save_file` / `load_file` (`:912`).
  - Rust: `llama-cpp-2` 0.1.161 (crates.io, 2026-11-03) wraps `state_seq_save_file`/`load_file`/get/set
    (`dl/lcrs/llama-cpp-2_src_context_session.rs`).
  - llama-server automates the same thing with `--ctx-checkpoints` (default 32 per slot), `--checkpoint-min-step`
    (default 8192) and `--cache-ram` (default 8192 MiB) (`:167-169`).
- **Static prefix on disk.** The system prompt and tool catalogue contain no user data, so their state can be
  persisted: about 2,000 × 12 KiB + 18 MiB ≈ 42 MiB for the 2B. Key it by model hash, template, tool catalogue,
  `n_ctx` and KV types (`rust-inference.md` §7.4).
- **Conversation state stays in RAM only.** It is derived from vault content, so writing it to disk would leak
  plaintext from an encrypted vault.
- **Context shift.** `--context-shift` is disabled by default (`:172`), and it cannot work on recurrent layers
  anyway. **Do not use it.** It drops the oldest tokens silently, which is exactly the "forgot the instructions"
  failure. Use explicit compaction instead (§5.2).
- **Sliding-window models** (Gemma 4, LFM3's sliding layers) need `--swa-full` (`:55`) or checkpoints to reuse a
  prefix. This is one more reason to prefer the Qwen3.5 layout for the multi-turn agent.

---

## 3. Architectures that beat "stuff it in the context"

### 3.1 Size of the problem

| Data | Typical size | Tokens if serialised [ESTIMATE: ~30 tokens/transaction row, ~1.3 tokens/word] | Fits in effective context? |
|---|---|---|---|
| 1 year of transactions | ~2,000 rows | ~60k | No for 2B; 4B only for scanning, and 8–17 min on T0 |
| 10 years of transactions | ~20,000 rows (Money HQ target: 20k, `ULTRANOTE-1.0.md:199-202`) | ~600k | No |
| 100k-row database | SPEC budget B15 (`SPEC.md:4586` §18) | ~3M | No |
| 300 long notes × ~1,200 words | — | ~470k | No |

**Every "large data" question must be answered by computation or retrieval in Rust.** The model plans the query and
narrates the result.

### 3.2 Pattern catalogue

| Pattern | When | What the model sees | Built on |
|---|---|---|---|
| **Exact query tools** (`query_rows`, `summarize_rows` in `tool-surface.md` #7/#8) | any numeric or list question over databases, money, tasks | ≤ N rows or ≤ N groups + exact `total`, exact sums, `truncated`, `next` | `engine::run` (`engine.rs:45`), `db_query` (`rows.rs:2081`), `db_query_all` (`rows.rs:2093`), `agg.rs` |
| **Schema summary** (`describe_database`) | before any query on an unfamiliar DB | property names, types, select options (top-k by count), row count, min/max/earliest/latest, % empty: ~15 tokens/property | `AggFn` count/min/max/earliest/latest/pct_empty/count_unique (`model.rs:1019`) in one `engine::run` pass |
| **Sampling** | "show me some examples", schema disambiguation, sanity checks | k rows drawn with a fixed seed, labelled "sample of k from N" | new tool-layer helper over `QueryOutput.rows` (`engine.rs:34`) |
| **Top-N + exact remainder** | group by a high-cardinality key (payee: hundreds–thousands) | top N groups by measure + "Other (M groups): exact sum" | new helper over `QueryGroup` (`model.rs:1381`) |
| **Hybrid retrieval** (BM25 + vectors, RRF, optional rerank) | questions about notes and text fields | 4–10 chunks of 80–150 tokens with page/block handles | BM25 exists (`search/mod.rs:454`); vector index is new (§3.4) |
| **Map-reduce** | "summarise these 40 notes", "find every mention of X across my journal" | one chunk at a time (map), then the partial results (reduce) | new job runner on `Progress` (`lib.rs:78`) and jobs (`jobs.rs`) |
| **Outline-first reading** | one long page | outline, then the blocks the model asks for | `outline`/`get_block` (`tool-surface.md` §3.5) |
| **Extract → structured → query** | "which receipts mention warranty?" across many notes | the model extracts fields per chunk into rows; Rust then queries exactly | map step writes typed rows (T2 confirm per `tool-surface.md`) |

**Evidence that LLMs should not do the arithmetic or table reading themselves:**
- TabSQLify reports that LLM accuracy degrades on large tables, while executing SQL is unaffected by table size
  (https://arxiv.org/abs/2404.10150).
- Small models are also unreliable at writing SQL (§4.1).
- So use a typed DSL that Rust executes.

### 3.3 Local embedder and reranker models

All facts below come from model cards fetched as `https://huggingface.co/<repo>/raw/main/README.md` plus the API
`cardData.license` field. Cards are saved under `research/lc_dl/`.

**Embedders:**

| Model | Licence (verbatim/field) | Params | Dim (MRL) | Max ctx | Quality (card) | Rust path | Verdict |
|---|---|---|---|---|---|---|---|
| **google/embeddinggemma-2** | `license: apache-2.0`; card: "**License**: Apache 2.0" | 740M total (multimodal); text path ≈ 270M (130M transformer + 140M embeddings) | 768 (512/256/128) | 8,192 | MTEB multilingual v2: 768d 61.36, 256d 60.41, 128d 57.89; MTEB eng v2 768d 68.46, 256d 67.78; code 78.68 | GGUF via the same llama.cpp runtime (ggml-org GGUF exists) or ONNX via `ort` | **Default** (multilingual, permissive, one runtime) |
| ibm-granite/granite-embedding-small-english-r2 | Apache-2.0 | 47M | 384 | 8,192 | BEIR 50.9, MTEB-v2 61.1, MLDR 39.8 | ONNX via `ort` / fastembed `try_new_from_user_defined` [ONNX file availability unverified] | **T0 fallback** (English) |
| ibm-granite/granite-embedding-97m-multilingual-r2 | Apache-2.0 | 97M | 384 | 32,768 | MTEB multilingual retrieval 59.6 | same | T0 multilingual fallback |
| Qwen/Qwen3-Embedding-0.6B | Apache-2.0 | 0.6B | 32–1024 | 32k | MTEB multilingual 64.33; MTEB eng v2 70.70 | fastembed `qwen3` feature (candle) or GGUF | Best quality; T2/T3 option (2× cost) |
| Alibaba-NLP/gte-modernbert-base | Apache-2.0 | 149M | 768 | 8,192 | MTEB-en 64.38, BEIR 55.33 | ONNX | English alternative |
| BAAI/bge-m3 | MIT | 568M | 1024 + sparse + ColBERT | 8,192 | MTEB multilingual 59.56 (per Qwen card) | fastembed (built-in) | Heavier; no advantage now |
| BAAI/bge-small-en-v1.5 | MIT | 33M | 384 | **512** | — | fastembed (built-in) | Context too short for notes |
| nomic-embed-text-v2-moe | Apache-2.0 | 475M total / 305M active | 768 → 256 | — | BEIR 52.86 | fastembed (candle) | Alternative |
| minishlab/potion-retrieval-32M (static) | MIT | 32M | — | — | MTEB retrieval 35.06 (vs all-MiniLM-L6-v2 42.92) | `model2vec-rs` | Too weak; not recommended |
| google/embeddinggemma-300m | Gemma terms, **gated** | 300M | 768 | — | — | fastembed built-in (incl. Q4) | Excluded: gated, non-Apache terms |
| jina-embeddings-v5-text-small/nano | "licensed under CC BY-NC 4.0. For commercial use, please contact us" | — | — | — | — | — | **Excluded** (non-commercial) |

**Rerankers (cross-encoders):**

| Model | Licence | Params | Effect (card) | Verdict |
|---|---|---|---|---|
| ibm-granite/granite-embedding-reranker-english-r2 | Apache-2.0 | 149M | Reranking granite-small-r2's top 20: BEIR 50.9 → **55.0**, MLDR 40.1 → **44.9** | T2/T3 optional |
| Alibaba-NLP/gte-reranker-modernbert-base | Apache-2.0 | 149M | BEIR 54.8, MLDR 50.4 | alternative |
| BAAI/bge-reranker-v2-m3 | Apache-2.0 | 568M | — | too heavy for T0/T1 |
| Qwen/Qwen3-Reranker-0.6B | Apache-2.0 | 0.6B | — | too heavy for T0/T1 |
| jinaai/jina-reranker-v3 | CC-BY-NC | — | — | **Excluded** |

**Rust inference crates** (crates.io, December 2026):
- `fastembed` 7.8.2, 2026-12-09. Its README says "fastembed-rs is licensed under Apache 2.0" and "Supports
  synchronous usage. No Tokio runtime needed". It uses `ort`, and loads local files through `try_new_from_user_defined`.
- `ort` 2.0.0-rc.15.
- `llama-cpp-2` 0.1.161, which has embeddings and reuses the chat model's runtime.
- `candle-core` 0.11.1.
- fastembed lists EmbeddingGemma-300m (incl. Q4) and Qwen3-Embedding natively. **It does not list EmbeddingGemma-2
  or granite r2**, so those need user-defined loading or the GGUF route.

**Indexing cost** [ESTIMATE; compute-bound, about 2 × transformer params FLOPs per token, 175 GFLOPS effective on T0
from the i7-8550U point]:

| Embedder | GFLOP/token | T0 throughput | 1M tokens (≈ 300 notes + 20k text rows) | 6M tokens (very large vault) |
|---|---|---|---|---|
| EmbeddingGemma-2 (text, 130M transformer) | ~0.26 | ~400–700 tok/s | **25–40 min** | 2.5–4 h |
| granite-small-english-r2 (47M) | ~0.08 | ~1,500–2,500 tok/s | **7–11 min** | 40–70 min |
| On a 6 GB GPU (either) | — | ≥ 10k tok/s | ≤ 2 min | ≤ 10 min |

So:
- embedding runs as a **background, low-priority, cancellable, resumable job**, only while the assistant is enabled;
- it covers text-bearing content only: page blocks, and the title and text properties of rows. It never embeds
  numbers, dates or money;
- BM25 serves queries from the first second, and vectors join as they become ready.

### 3.4 Hybrid BM25 + vector design (local, encrypted at rest)

**1. Chunking.**
- Reuse `SearchDoc.blocks: Vec<(String,String)>` (block id, text) (`search/mod.rs:37`).
- Merge adjacent blocks under the same heading into chunks of about 128–384 tokens.
- Prefix each chunk with the heading path ("Page › Heading") and key it by `(doc_id, first_block_id, blake3(text))`.
- `search_upsert_doc` (`service.rs:521`) then re-embeds only changed chunks.
- Database rows become one chunk each, from the title and text properties. Rows are already indexed as
  `SearchHitKind::Row` (`rows.rs:1125`).

**2. Vectors.**
- EmbeddingGemma-2 truncated to **256d** (MRL), L2-normalised, **int8** quantized.
- Arithmetic: 120k chunks × 256 B ≈ **31 MB** (768d f32 would be 369 MB).
- A 1-bit sign sketch adds 32 B per chunk (3.8 MB) if a pre-filter is ever needed.

**3. Search.**
- **Brute-force int8 dot product.** 120k × 256 ≈ 31M multiply-adds, about 2–5 ms with SIMD (bandwidth: 31 MB at
  ~15 GB/s ≈ 2 ms) [ESTIMATE].
- There is no need for HNSW (`usearch` 2.26.6, `hnsw_rs` 0.3.5, `arroy` 0.9.0) below about 1M chunks. Skipping it
  avoids index-build time, extra memory and approximate-recall bugs.
- `simsimd` 6.5.16 offers int8 dot-product kernels **[licence not checked in this session]**. Plain Rust with
  `chunks_exact` auto-vectorises acceptably.

**4. Fusion.**
- BM25 top 50 (the existing `SearchIndex::query`, limit clamped to 200: `mod.rs:454`) and vector top 50 are combined
  with **Reciprocal Rank Fusion**: score = Σ 1/(k + rank), with k = 60 (Cormack, Clarke & Büttcher, SIGIR 2009,
  https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf **[NOT FETCHED]**).
- RRF needs no score calibration between BM25 and cosine.
- Keep the existing operators (`in:`, `type:`, `db:`, `edited:`) as pre-filters on both lists. They are parsed by
  `parse_query` at `mod.rs:137`.

**5. Rerank (T2/T3 only).**
- A 149M cross-encoder reranks the fused top 20–30.
- T2 cost [ESTIMATE]: about 30 × 256 tokens × 0.3 GFLOP/token ≈ 2.3 TFLOP of total work, which is ≪ 1 s on a GPU.
  On T0 the same work is far too slow, so T0 skips reranking.

**6. Context assembly.**
- Take 4–10 chunks (§5.1 budget), dropping any chunk whose text duplicates one already picked.
- Order them best-last, so the strongest evidence sits next to the question (U-curve).
- Each chunk carries a handle such as `[p3#b12]`, and the answer must cite handles. Rust checks every cited handle
  exists before it renders a citation chip.

**7. Encryption at rest.**
- The existing BM25 snapshot is stored "in the kv namespace `search.snapshot`", sealed in encrypted vaults and
  chunked at 700,000 characters (`service.rs:1-10`, `:85`, `:89`).
- Store vectors the same way, in a new namespace (e.g. `search.vectors`), sealed with the vault key, and rebuild
  incrementally on unlock.
- Embeddings are **sensitive**: text can be largely reconstructed from them (Morris et al., "Text Embeddings Reveal
  (Almost) As Much As Text", https://arxiv.org/abs/2310.06816 **[NOT FETCHED; arxiv.org blocked here]**). They must
  never be written unsealed, logged or cached outside the vault.
- Whether the kv layer stores raw bytes or only strings is unverified. Base64 adds 33%.

**8. Memory budget.**
- SPEC B27 puts idle memory at 150/220 MB (`SPEC.md` §18).
- So the vector matrix (~31 MB at 120k chunks), the embedder (~0.3 GB) and the chat model load **only while the
  assistant is open**, and are dropped on idle timeout and on vault lock, like the model process
  (`rust-inference.md` §7.5).

---

## 4. The analyst tool surface

### 4.1 Query DSL vs SQL

| | JSON DSL over the existing engine | Free SQL over the store |
|---|---|---|
| Small-model accuracy | One `Filter`/`GroupBy`/`AggFn` object. Grammar-constrained decoding guarantees the syntax; `filter::validate` checks types and operators per property | SLM-SQL (https://arxiv.org/abs/2507.22478) reports BIRD dev execution accuracy of **56.87% (0.5B), 67.08% (1.5B), 65.28% (3B)** even after specialised SFT + RL |
| Computed columns | Formula, rollup and relation values are evaluated in Rust (`compute.rs:284` `Evaluator`, `MAX_WORLD_DBS` 16 at `:24`), so the DSL sees them | Not in SQL tables; SQL would see raw cells only |
| Money | Exact `Decimal` sums (`agg.rs:1-2`); SPEC §11.1 says money is a decimal string with scale ≤ 8 | Depends on storage; float risk |
| Safety | Read-only by construction; bounded (window ≤ 500 `engine.rs:15`, ≤ 100 conditions, depth ≤ 3) | Needs a sandbox and a parser; exposes internal schema |
| Encrypted vault | Runs on decrypted in-memory data like the UI does | Depends on at-rest layout [not investigated] |

**Decision: use the DSL.** The model writes property *names*, and a resolver maps them to ids. This is
`tool-surface.md` rule 2.

### 4.2 Reuse map (read-only inspection, file:line)

| Need | Already in the repo | Reuse as |
|---|---|---|
| Filter, sort, group, aggregate pipeline | `crates/emp-store/src/query/mod.rs` (filter → search → sort → group → aggregate → window); `engine.rs:19` `QuerySpec{filter, sorts, group_by, search, aggs}`; `engine.rs:45` `run()`; `engine.rs:34` `QueryOutput{rows, groups, aggs}` | Core of `query_rows` / `summarize_rows` |
| Filter vocabulary | `model.rs:885` `FilterOp` (eq … between, any_of/none_of/all_of, before/after/on_or_before/on_or_after/within, checked/unchecked); `model.rs:915` `Filter` (And/Or/Cond, untagged) | The tool's `where` maps 1:1 to it |
| Validation with helpful errors | `filter.rs:155` `validate`, `filter.rs:68` `ops_for(Class)` (operators allowed per type), `MAX_FILTER_DEPTH` 3 (`:15`), `MAX_CONDITIONS` 100 (`:17`) | Return "op `gt` is not valid for Text; allowed: eq, contains, …" so the model can fix itself |
| Grouping and time buckets | `model.rs:985` `GroupBy{prop, date_bucket, by_status_group, hide_empty, order}`; `DateBucket` relative/day/week/month/quarter/year; `group.rs:126` `group_rows` | "Spending by month over 5 years" = 60 buckets |
| Aggregates | `model.rs:1019` `AggFn` (count, count_values, count_unique, empty, not_empty, pct_*, sum, avg, median, min, max, range, earliest, latest, checked, unchecked, pct_checked); `agg.rs:98` `AggOut` (Money(Decimal, currency), Num, Pct, Date, Days, …); `agg.rs:141` `to_cell()` | Typed measures. Use `to_cell()`/`AggOut`, **not** `engine.rs:67` `aggregates()`, which returns display strings |
| Exact totals with a window | `model.rs:1414` `QueryResult{req_id, query_rev, total, rows, groups, aggs, took_ms}`; `model.rs:1326` `QueryWindow{offset, limit}`; `rows.rs:2081` `db_query` rejects limit > 500 (`:2082`) | `total` + `shown` + `truncated` + `next` |
| Whole-DB pass for Rust-side analytics | `rows.rs:2093` `db_query_all(database_id, view_id) -> Vec<RowDto>` | `summarize_rows` fallbacks, sampling, top-N + other |
| Ad-hoc overrides of a view | `model.rs:1306` `QueryOverride{filter, sorts, group_by, search}` (deny_unknown_fields); `model.rs:1337` `QueryRequest` | The tool builds a `QueryRequest` with an override; no view mutation |
| Charts | `rows.rs:2319` `db_chart_data`; `chart.rs:17` `DEFAULT_MAX_POINTS` 500; `model.rs:1454` `ChartData{x, series, currency}` | "Make a chart" returns a ChartSpec the UI renders, not numbers in text |
| Spreadsheet ranges | `sheets.rs:305` `sheet_selection_stats(sheet_id, rects)` (sum/count/countA/avg/min/max); `db_query_range`/`sheet_get_range` (SPEC `:2692`, `:2724`); `MAX_RANGE_ROWS` 5,000 (`rows.rs:54`) | Spreadsheet analyst questions |
| Full-text retrieval | `search/mod.rs:37` `SearchDoc` (per-block postings), `:454` `query` (BM25, title boost 3.0, prefix 0.8, fuzzy title, recency: `rank.rs:4-16`), `snippet.rs:7-9` (lead 60, max 180), `tokenize.rs` (UAX #29, case/diacritic folding) | BM25 leg of hybrid retrieval; snippets as chunk previews |
| Encrypted index persistence | `search/service.rs:1-10`, `:85` `SNAPSHOT_NS = "search.snapshot"`, `:89` `SNAPSHOT_CHUNK = 700_000`; `:511` `search_reindex(progress)` | Same pattern for `search.vectors` |
| Long-task plumbing | `crates/emp-store/src/lib.rs:78` `trait Progress { progress(done, total, label); cancelled() }`; `src-tauri/src/jobs.rs:5` jobs "cancellable with `job_cancel`; locking the vault cancels every job"; `src/backend/types.ts:36` `JobEvent` | Map-reduce and embedding jobs |
| IPC types (frontend) | `src/backend/types.ts:568` `FilterOp`, `:590` `AggFn`, `:692` `DbQueryReq`, `:711` `DbQueryResult`, `:886` `SearchHit` | Assistant UI renders tool results with the existing table and chart components |
| Budgets the assistant must not break | SPEC §18 (`SPEC.md:4586`): B11 10k-row first window 120/200 ms, B12 warm 25/50 ms, B13 filter change 45/80 ms, B15 100k-row cold 600 ms/1.0 s, B22 search keystroke 10/25 ms, B34 50k-transaction monthly rollup 30/60 ms; `ULTRANOTE-1.0.md:199-202` (warm query ≤ 25 ms, Money HQ ≤ 300 ms at 20k) | Tool execution adds ≤ ~0.1–1 s, which is negligible next to model prefill |

### 4.3 Gaps to close (requests for the store and assistant owners)

1. **Silent truncation in charts.**
   - `chart.rs:102`: `xs.truncate(max_points.clamp(1, 5_000))` drops categories without telling anyone.
   - Add `truncated: bool` and `total_points` to `ChartData`, or have the tool layer compute them.
   - The assistant must say "showing 500 of 1,240 payees".
2. **No truncation signal on range reads.** `db_query_range` uses `.take(MAX_RANGE_ROWS)` (`rows.rs:2313`). Check
   whether the caller learns it hit 5,000. If not, add a flag.
3. **Search has no total.**
   - `SearchIndex::query` returns at most `limit` hits and no count.
   - The tool must say "top N matches"; it may never say "N matches".
   - Optional: count the matching docs cheaply from the postings.
4. **Top-N with an exact remainder** for high-cardinality groups. This is new and lives in the tool layer: sort the
   `QueryGroup`s by measure, keep N, and sum the rest exactly with `Decimal`.
5. **Two-level pivot** (category × month).
   - `GroupBy` is single-level (`model.rs:985`).
   - Either run `group_rows` twice in the tool layer, or loop the top-level keys as filters.
   - Cap the output at about 12 × 12 cells.
6. **Typed, locale-free values for the model.**
   - Use `AggOut`/`CellValue` (`model.rs:149`) serialised as `{"type":"money","v":"1234.50","cur":"USD"}`, not
     display strings. Formatting belongs to the UI.
   - Numbers in the final answer must be **copied from tool output, never recomputed by the model**. Enforce this
     with a provenance check (§5.4).
7. **Period comparison** ("this year vs last year", "month-over-month").
   - A small Rust helper runs two filtered aggregates and returns the exact delta and the percentage.
   - Small models get percentage arithmetic wrong, so they should never do it.
8. **Deterministic sampling** (`sample: k`, seed = hash of the query) over `QueryOutput.rows`, labelled "sample".

### 4.4 Result shape the model sees (example)

```json
{"tool":"summarize_rows","db":"db2 Transactions","where":"Date within 2025; Category ≠ Transfer",
 "group_by":"Payee","measure":"sum:Amount",
 "total_rows":1873,"groups_total":412,"groups_shown":10,
 "groups":[{"key":"Whole Foods","rows":96,"sum":{"v":"4182.17","cur":"USD"}}, "…9 more…"],
 "other":{"groups":402,"rows":1311,"sum":{"v":"18240.66","cur":"USD"}},
 "grand_total":{"v":"31002.41","cur":"USD"},"truncated":true,"next":"c:7f3a"}
```

This is about 250 tokens, and it is exact. "The truncated part" is summarised exactly rather than dropped. In the
prompt it would be rendered as a compact pipe table (`tool-surface.md` §3.5).

### 4.5 Validation pipeline

1. **Constrained decoding.** GBNF generated from each tool's `schemars` schema guarantees parseable JSON
   (`tool-surface.md` §3.6; llama.cpp grammars README).
2. **serde with `deny_unknown_fields`.** `QueryOverride` already does this (`model.rs:1306`).
3. **Name resolution.** Property and database names resolve to ids. An ambiguous name returns ≤ 5 candidates. An
   unknown name returns an error that lists the valid names; for large schemas, the nearest 10 by fuzzy match
   (`nucleo-matcher` is already a dependency).
4. **Semantic validation.** `filter::validate` checks the operator against the type and enforces the depth and
   condition limits. Bounded strings: ≤ 512 characters for queries (SPEC §11.1; `service.rs:32`).
5. **Execution.** Execution checks `cancelled()`, then the tier's token budget is applied to the result (§5.1).
6. **Errors.** Errors are short, specific and actionable, so a 2B model can fix itself in one retry. Cap retries at
   2, then tell the user.

---

## 5. Recommendations

### 5.1 Context limits per hardware tier

Pick the tier at first load from detected RAM and VRAM plus a 2–3 s micro-benchmark of prefill and decode
(`rust-inference.md` §6.4). The user can lower it but never raise it above the model ceiling (§1.3).

| | **T0 Floor** | **T1 Apple 8 GB** | **T2 Default: 6 GB VRAM laptop** | **T3 16 GB+ unified or ≥ 8 GB VRAM** |
|---|---|---|---|---|
| Example | 4-core x86, 8 GB RAM, no usable GPU | M1/M2/M3 8 GB | RTX 3050/4050 Laptop 6 GB | M-Pro/Max, RTX 3060/4060 Ti+ |
| Model | Qwen3.5-2B Q5_K_M (1.44 GB) | Qwen3.5-2B Q5_K_M | **Qwen3.5-4B Q4_K_M (2.74 GB)** on GPU | Qwen3.5-4B Q5_K_M/Q6_K |
| `n_ctx` allocated | 16k (KV 192 MiB) | 32k (384 MiB) | 32k f16 (1 GiB), or 64k with **q8_0** KV (1.06 GiB) | 64k f16 (2 GiB), or 128k q8_0 (2.1 GiB) |
| **Working budget** (live prompt incl. cached prefix) | **6k** | **12k** | **24k** | **32k** |
| Cached static prefix (system + tool signatures) | ≤ 2.5k (state file) | ≤ 3k | ≤ 4k (more tool packs) | ≤ 4k |
| Per tool result | **≤ 600 tokens** (≈ 12–15 rows × 5 short columns, or 25 groups) | ≤ 1,500 | ≤ 3,000 | ≤ 4,000 |
| Retrieval chunks per question | 4 × ≤ 100 tokens, no rerank | 6 × 120 | 8 × 150 + rerank | 10 × 150 + rerank |
| Max raw text in one prompt before map-reduce | 3k | 6k | 16k | 32k |
| Typical turn TTFT (≈ 400–900 new tokens) [ESTIMATE] | **5–20 s** | 1–3 s | **0.2–0.6 s** | 1–2.5 s (Metal) / < 0.5 s (GPU) |
| Decode | 12–17 t/s | 30–40 t/s | 50–60 t/s | 40–90 t/s |
| VRAM/RAM check | weights 1.44 + KV 0.19 + state 0.02 + buffers ~0.25 ≈ **1.9 GB** | ≈ 2.1 GB | 2.74 + 1.07 + 0.05 + ~0.5 ≈ **4.4 GB** of ~5–5.5 usable (desktop takes the rest) | ≈ 6 GB |

**Rules for all tiers:**
- **Never fill past the working budget.** Compact first (§5.2).
- **Never put more than the "max raw text" figure into one prompt.** Route to retrieval or map-reduce. Category H in
  `evaluation.md` already tests that over-budget requests are *routed*, not truncated silently.
- Budgets are in **tokens, counted with the model tokenizer in Rust before the call**, never in rows or characters.

### 5.2 Per-turn composition and compaction

```
[cached prefix: system + tool signatures]   (restored from state file; 0 prefill)
[conversation, append-only]
   user → tool_call → tool_result (budgeted) → … → assistant
[evidence block, best-last]                  (only for the current question)
[question + 1-line instruction restated]
```

**Compaction** runs when the live context passes about 80% of the working budget:
- Replace the oldest tool results with **Rust-generated one-line digests**, for example `summarize_rows(db2 …) →
  412 groups, grand total $31,002.41 [details elided]`. No LLM call is needed, so this is deterministic and free.
- Then rebuild the context: restore the prefix snapshot and re-prefill the digested turns. Hybrid models cannot drop
  tokens in place (§2.3).
- On T0, rebuilding about 3k tokens takes 35–70 s. So on T0, prefer to **offer a fresh conversation with a carried
  summary** once the budget is reached, and keep tool results small so this rarely happens.

### 5.3 Long-task design: progress, cancellation and chunking

**Mechanics:**
- **Job, not chat turn.** A long task (map-reduce summary, bulk classify, building the embedding index) starts a job
  through the existing job system. The UI subscribes to `JobEvent` progress events (`{done, total, label}`,
  `types.ts:36`).
  - Labels are user-facing: "Reading note 12 of 40", "Combining 4 summaries".
  - They obey the 1.0 brief's motion and performance rules: no idle CPU, and a progress bar instead of a spinner.
- **ETA before starting.** ETA = Σ (planned prefill tokens / measured pp) + Σ (planned output tokens / measured tg).
  - If the ETA is over 60 s, show a confirmation such as "About 6 minutes on this computer. Run in the background?"
  - On T0, offer the cheaper plan: a Rust extractive pre-pass (BM25 top sentences per note) that cuts input 3–5×.
- **Cancellation.** `job_cancel` sets the flag.
  - The LLM loop checks it per decoded token and per ubatch of 64–128 prefill tokens. On T0 the worst case is about
    1.5–3 s (`rust-inference.md` §7.3).
  - Rust queries check `Progress::cancelled()` (`lib.rs:78`).
  - Locking the vault cancels every job (`jobs.rs:5`) and drops the in-RAM model state.
  - Upstream request (already noted by the rust-inference dimension): a safe `llama_set_abort_callback` wrapper in
    `llama-cpp-2` (`llama.h:1140`) for mid-graph aborts.
- **Partial results.** Map outputs are kept in RAM as they complete. On cancel the UI offers "Stopped after 6 of 20
  parts. Show what's done?"
  - Nothing is written to the vault without the normal T1/T2 confirmation from `tool-surface.md`.
- **Chunking rules:**
  - **Notes:** split by block/heading (`SearchDoc.blocks`) into chunks ≤ the tier's "max raw text" ÷ 2. Never split
    inside a block. Carry the heading path.
  - **Rows:** **never** sent for numeric work. For text-field tasks (classify a memo, extract a vendor), batch 20–50
    rows per call, with row handles and JSON-constrained output.
  - **Transactions categorisation over years:** apply Rust rules first (payee → known category). Send only the
    *distinct unknown payees* to the model, in batches of 30. That is typically hundreds of payees, not tens of
    thousands of rows.
  - **Reduce:** hierarchical. Fan-in is bounded so each reduce prompt stays ≤ the working budget. Every partial result
    keeps its source handles for citations.
- **Parallelism.**
  - On GPU, batch several map sequences (`n_seq_max`, `llama.h:382`) to raise throughput.
  - On CPU, prefill is compute-bound, so run sequentially.
  - Never run assistant jobs while a user-facing query is waiting. Database query budgets B11–B15 win.

**Expected latencies** [ESTIMATE from §2.2 rates; tool execution from SPEC budgets]:

| Task | Plan | T0 (2B, CPU) | T1 (2B, M1/M2) | T2 (4B, 6 GB GPU) |
|---|---|---|---|---|
| "How much did I spend on groceries in 2025 vs 2024?" (20k transactions) | 1 `compare_periods` call (~40 out tokens) → Rust ≤ 60 ms (B34) → ~150-token result → ~60-token answer | **10–15 s** | 3–4 s | **~2 s** |
| "Top 10 payees last year" (100k-row DB) | `summarize_rows` + top-N/other; Rust ≤ 0.6–1 s cold (B15) | 12–18 s | 4–5 s | 2–3 s |
| "What did the plumber say about the warranty?" (300 notes) | hybrid search (BM25 ≤ 25 ms + vectors ≤ 5 ms) → 4–8 chunks → answer with citations | 12–20 s | 4–6 s | 2–3 s |
| Summarise one 6k-token note (~300-token summary) | single prompt (within T1+ budget); T0: 2 map + 1 reduce | 2–3.5 min | 20–30 s | 7–10 s |
| Summarise 40 notes (~60k tokens) | map 20 × 3k + reduce | **15–30 min** (offer extractive pre-pass → ~5–10 min) | 3–5 min | **40–100 s** |
| Categorise 300 unknown payees | 10 batches × 30, JSON out (~600 tokens each; decode-bound) | 7–11 min | 3–4 min | ~2 min sequential; 20–40 s with parallel sequences |
| Build embedding index, 1M tokens | background job, resumable | 25–40 min (EmbeddingGemma-2) / 7–11 min (granite-small) | 3–6 min [ESTIMATE] | ≤ 2 min |

### 5.4 Verification gates specific to long context and large data

These add to `evaluation.md`.

1. **Numeric provenance.**
   - Every number in an answer must equal a value in a tool result from this conversation, or be flagged.
   - The check is a Rust post-check: extract the numbers, match them up to formatting, and if one is unmatched,
     regenerate once or show the answer without that figure.
   - Target: 0 unmatched money figures on the eval set.
2. **Truncation honesty.** When `truncated: true`, the answer must say so ("top 10 of 412"). Check this
   automatically from the tool log.
3. **Tests at the tier's budget.**
   - Category H runs at 4k, 8k and 16k (T0/T1) and at 24k and 32k (T2/T3).
   - Use NoLiMa-style questions with low lexical overlap, plus distractors (Context Rot).
   - Gate: ≥ 90% at the supported budget, and 100% routed to tools above it.
4. **The shipped artefact is what gets tested:** the GGUF quant, the KV type (f16 vs q8_0) and FA on/off. Failing
   any of these blocks a KV-type change.
5. **Performance.** Re-measure TTFT for "typical turn" and "cold prefix" on real T0, T1 and T2 machines. No
   independent data exists for Qwen3.5 on a 4-core laptop (see open questions). The 1.0 brief's budgets must still
   pass while the assistant is idle and while it is generating (`evaluation.md` G17).

---

## 6. Risks

- **The T0 experience may be too slow to feel premium.** 5–20 s TTFT per tool-using turn and 12–17 t/s decode on a
  4-core laptop. Mitigations:
  - tiny tool results;
  - a cached prefix;
  - "thinking" off by default on T0;
  - a Rust-first answer card (exact figures and a chart appear immediately; the model's narration streams after).
- **The 2B model's long-context reasoning is near random** (LongBench v2 28.64 at Q4_K_M). If users paste long text
  and ask analytic questions on T0/T1, quality will be poor unless map-reduce routing is enforced.
- **Fine-tuning for tool use can erode long-context ability,** and the reverse is also true. Category H must run on
  every checkpoint.
- **Quantization sensitivity.** Tau2 −25.6 at Q4_K_M for the 2B. KV q4_0 has had mixed user reports.
- **Hybrid models cannot rewind.** Any code path that assumes `seq_rm` works (edit, regenerate, compaction) will
  silently produce a wrong state unless it uses snapshots.
- **Embedding index cost on T0** (25–40 min per 1M tokens with EmbeddingGemma-2) plus battery drain. It must be
  background, low-priority, pausable on battery, and opt-in.
- **Leakage of vault plaintext** through embeddings, state files or logs. Only the user-data-free prefix state may
  touch disk unsealed.
- **Silent truncations already in the engine** (`chart.rs:102`, possibly `db_query_range`) will be passed to users
  as false totals unless flagged.
- **Idle memory budget** (B27 150/220 MB) will be violated if the vector index or embedder stays resident.

## 7. Open questions

1. Real Qwen3.5-2B/4B `llama-bench` pp512, pp8192 and tg128 on a 4-core 8 GB x86 laptop, an M1 8 GB and an RTX 4050
   Laptop. Gated DeltaNet CPU and Metal kernel efficiency is unknown; all T0/T1 figures here are scaled from 7B
   numbers.
2. Whether flash attention on CPU helps or hurts pp8192 with current builds, and whether a quantized V cache still
   requires FA.
3. Whether EmbeddingGemma-2's GGUF text path is supported in the pinned llama.cpp/`llama-cpp-2` version. Whether ONNX
   exports of granite r2 exist and work under `ort` 2.0.0-rc.15.
4. Whether the kv layer can store binary blobs (vectors) or only strings, and the sealing overhead for about 31 MB.
5. Whether `db_query_range` and `db_chart_data` report truncation to callers today.
6. The real token cost of the final tool catalogue in the Qwen3.5 chat template. This sets the cached-prefix size per
   tier.
7. Does our fine-tune keep Qwen3.5-2B's RULER 64K and improve its LongBench-style reasoning, or should the long-text
   tasks on T0/T1 always route to map-reduce? Decide after the first eval round.

## 8. Not verified, and blocked hosts

- i7-8550U llama-bench numbers: search snippet only; the host was blocked (`www.mgroeber.de` gave ENOTFOUND through
  WebFetch). To verify, that host would have to be allowed in the session's network settings. I did not try to
  change them.
- `arxiv.org`, `docs.cursor.com` and `research.microsoft.com` were refused by the proxy. arXiv papers are cited by
  their abs URL. Their numbers come from Hugging Face mirrors, project pages, ACL Anthology or the GitHub READMEs
  named, except where marked [NOT FETCHED].
- A "56.1%" lost-in-the-middle figure seen in a secondary source could not be confirmed and is not used.
- Gated cards (`google/gemma-3-*`, `google/embeddinggemma-300m`) could not be read in full.
- I did not use the GitHub REST API for llama.cpp, because this session has no GitHub access to that repository.
  Issue #21385 and discussion #15013 were read as web pages.

## 9. Scratch files written (all small text, outside the repository)

- `docs/sakura/research/lc_dl/`:
  `nolima.md`, the embedder and reranker cards (`*.md`), `fastembed_readme.html`.
- `docs/sakura/research/dl/`
  (shared): `*.config.json` and `lc_*.README.md`. `google_gemma-3-4b-it.config.json` was overwritten; it is a
  128-byte "restricted" error file either way.

## 10. Sources

**Benchmarks and papers**
- RULER README (table, threshold, quote): https://github.com/NVIDIA/RULER ; paper https://arxiv.org/abs/2404.06654
- NoLiMa README and table: https://huggingface.co/datasets/amodaresi/NoLiMa ; paper https://arxiv.org/abs/2502.05167
- HELMET: https://arxiv.org/abs/2410.02694 ; https://princeton-nlp.github.io/HELMET
- LongBench v2: https://arxiv.org/abs/2412.15204
- Lost in the Middle (TACL 2024): https://aclanthology.org/2024.tacl-1.9/
- Context Rot (Chroma, July 2025): https://research.trychroma.com/context-rot
- SLM-SQL: https://arxiv.org/abs/2507.22478
- TabSQLify: https://arxiv.org/abs/2404.10150
- RRF (Cormack et al., SIGIR 2009): https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf [NOT FETCHED]
- Embedding inversion (Morris et al., 2023): https://arxiv.org/abs/2310.06816 [NOT FETCHED]

**Model cards and configs** (`/raw/main/README.md` and `/raw/main/config.json`)
- https://huggingface.co/Qwen/Qwen3.5-2B ; https://huggingface.co/Qwen/Qwen3.5-4B ;
  https://huggingface.co/Qwen/Qwen3.5-0.8B ; https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507
- https://huggingface.co/google/gemma-4-E2B-it ; https://huggingface.co/google/gemma-4-E4B-it
- https://huggingface.co/LiquidAI/LFM3-1.7B ; https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct
- https://huggingface.co/ibm-granite/granite-4.2-3b ; https://huggingface.co/HuggingFaceTB/SmolLM3-3B ;
  https://huggingface.co/microsoft/Phi-4-mini-instruct ;
  https://huggingface.co/mistralai/Ministral-3-3B-Instruct-2512
- NVIDIA same-harness numbers: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16 ,
  https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16 (via `base-models.md` §6.1)
- Embedders and rerankers: https://huggingface.co/google/embeddinggemma-2 ;
  https://huggingface.co/google/embeddinggemma-300m ; https://huggingface.co/Qwen/Qwen3-Embedding-0.6B ;
  https://huggingface.co/Qwen/Qwen3-Reranker-0.6B ;
  https://huggingface.co/ibm-granite/granite-embedding-small-english-r2 ;
  https://huggingface.co/ibm-granite/granite-embedding-97m-multilingual-r2 ;
  https://huggingface.co/ibm-granite/granite-embedding-reranker-english-r2 ;
  https://huggingface.co/Alibaba-NLP/gte-modernbert-base ;
  https://huggingface.co/Alibaba-NLP/gte-reranker-modernbert-base ; https://huggingface.co/BAAI/bge-m3 ;
  https://huggingface.co/BAAI/bge-small-en-v1.5 ; https://huggingface.co/BAAI/bge-reranker-v2-m3 ;
  https://huggingface.co/nomic-ai/nomic-embed-text-v1.5 ; https://huggingface.co/nomic-ai/nomic-embed-text-v2-moe ;
  https://huggingface.co/jinaai/jina-embeddings-v5-text-small ; https://huggingface.co/jinaai/jina-embeddings-v5-text-nano ;
  https://huggingface.co/jinaai/jina-reranker-v3 ; https://huggingface.co/minishlab/potion-retrieval-32M

**llama.cpp and runtime**
- Apple Silicon numbers: https://github.com/ggml-org/llama.cpp/discussions/4167
- CUDA scoreboard (RTX 4050 Laptop etc.): https://github.com/ggml-org/llama.cpp/discussions/15013
- Per-head KV quantization issue (q4_0 on Qwen3.5 hybrid, user reports): https://github.com/ggml-org/llama.cpp/issues/21385
- Server flags: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md (saved as
  `dl/lcpp/tools_server_README.md`)
- C API: https://github.com/ggml-org/llama.cpp/blob/master/include/llama.h (saved as `dl/lcpp/include_llama.h`)
- Grammars: https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md
- ik_llama.cpp CPU FA note (dated): https://github.com/ikawrakow/ik_llama.cpp/discussions/25
- crates.io: https://crates.io/crates/llama-cpp-2 , https://crates.io/crates/fastembed , https://crates.io/crates/ort ,
  https://crates.io/crates/candle-core , https://crates.io/crates/tantivy , https://crates.io/crates/usearch ,
  https://crates.io/crates/simsimd , https://crates.io/crates/hnsw_rs , https://crates.io/crates/arroy ,
  https://crates.io/crates/sqlite-vec , https://crates.io/crates/model2vec-rs , https://crates.io/crates/llguidance

**Repository (read only)**
- `crates/emp-store/src/query/engine.rs:15,19,34,45,67`;
  `query/model.rs:149,885,915,985,1019,1306,1326,1337,1381,1414,1454`; `query/agg.rs:1-2,98,141`;
  `query/filter.rs:15,17,68,155`; `query/group.rs:126`; `query/chart.rs:17,102`; `query/compute.rs:24,284`
- `crates/emp-store/src/repo/rows.rs:54,1125,2081,2093,2278,2313,2319`; `repo/sheets.rs:305`
- `crates/emp-store/src/search/mod.rs:37,67,137,454`; `search/rank.rs:4-16`; `search/snippet.rs:7-9`;
  `search/service.rs:1-10,32,85,89,457,511,521`
- `crates/emp-store/src/lib.rs:78`; `src-tauri/src/jobs.rs:5`
- `src/backend/types.ts:36,568,590,692,711,886`
- `docs/SPEC.md` §11.1 (`:2427`), `:2688`, `:2692`, `:2693`, `:2724`, `:2777`, §18 (`:4586`);
  `docs/design/ULTRANOTE-1.0.md:199-202`
- Sibling dimensions: `research/base-models.md` (§6.1, §7.2), `research/rust-inference.md` (§6, §7),
  `research/tool-surface.md` (§2.1, §3.5, §3.6), `research/evaluation.md` (category H, G9, G17)

---

## Fact-check

Checked on 2026-12-15 by a skeptical reviewer. Method: primary sources re-fetched in this session (Hugging Face
cards, `config.json` files and the HF file-tree API, `raw.githubusercontent.com` for llama.cpp, RULER and
llama-cpp-rs, crates.io API, HF papers API for abstracts, GitHub web pages via WebFetch), plus a read-only pass over the
repository. No model weights were downloaded and nothing was installed. Saved copies are in
`docs/sakura/research/fc_lc/`.
`arxiv.org`, `aclanthology.org`, `research.trychroma.com` and `omlx.ai` were refused by the proxy; abstracts came
from `huggingface.co/api/papers/<id>` instead.

**Overall:** the document is accurate on almost every number, quote and file:line it cites. The architecture
conclusion (tools and retrieval, not context stuffing) stands. Six things need correcting or qualifying before a plan
relies on them:
1. the T0/T1 prefill ranges do not follow from the method the text states;
2. the GGUF sizes are unsloth's files, and stock quants are about 10% larger;
3. "hybrid models cannot rewind" is now only partly true;
4. Qwen3.5-4B thinks by default and its card asks for at least 128K context to keep thinking;
5. the NVIDIA LongBench v2 numbers were measured in reasoning mode;
6. the "3B 65.28%" SLM-SQL figure cannot be found in that paper's abstract, README or released models.

### Verdicts

| # | Claim | Verdict | Evidence / correction |
|---|---|---|---|
| 1 | RULER: Qwen3-4B effective 64K, Phi3-mini 32K, EXAONE-4.0-1.2B 32K (claimed 64K); "almost all models fall below the threshold before reaching the claimed context lengths" | **Confirmed** | RULER README rows 35-37 match every cell. The quote is verbatim (line 55). Threshold is Llama-2-7B at 4K = 85.6. EXAONE numbers are "reported by authors" (README line 61). |
| 2 | NoLiMa: Gemma 3 4B base 73.6 (thr. 62.6), 50.3/35.3/16.4/7.5/2.3/0.9 at 1K–32K, effective < 1K; "10 models drop below 50%" | **Confirmed** | NoLiMa dataset README line 36 and the abstract quote. Gemma 3 rows were added 2025-04-10 (line 43). |
| 3 | NVIDIA harness: Qwen3.5-2B RULER 64K 90.65 → 92.02, LongBench v2 (48K) 32.12 → 28.64; Qwen3.5-4B 95.15 → 95.37 and 59.93 → 58.28 | **Confirmed, with a caveat** | E2B card lines 189/191 and E4B card lines 222/224. The cards say "Evaluations are conducted in reasoning mode except for … RULER" (E2B l.199, E4B l.231). Qwen3.5-2B "operates in non-thinking mode by default" (Qwen card l.585). So 28.64 is a *thinking-mode* score, and no non-thinking long-context score exists for the shipped default. "About random" is fair: with n = 503, SE = √(0.25·0.75/503) = 1.9 pts, so 28.64 is about 1.9 SE above chance. |
| 4 | Qwen cards: AA-LCR 25.6 (2B), 57.0 (4B); LongBench v2 38.7 (2B), 50.0 (4B) | **Confirmed** | The 2B card table columns are Qwen3-4B-2507 / Qwen3-1.7B / **Qwen3.5-2B** / Qwen3.5-0.8B: AA-LCR 32.0/6.7/**25.6**/4.7, LongBench v2 42.8/26.5/**38.7**/26.1, under "Long Context (Thinking)". 4B: AA-LCR 57.0, LongBench v2 50.0. The LiquidAI table gives Qwen3.5-4B AA-LCR **52.67**, so vendor numbers differ by harness. |
| 5 | Qwen3.5-2B is 24 layers = 18 DeltaNet + 6 full, 2 KV heads × 256 → 12,288 B/token, 384 MiB at 32k. Qwen3.5-4B is 32 = 24 + 8, 4 × 256 → 32,768 B/token, 1 GiB at 32k. q8_0 factor 0.53125. Recurrent state about 18 / 48 MiB | **Confirmed** | `config.json` (text_config): 2B `num_hidden_layers` 24, 6 `full_attention` in `layer_types`, `num_key_value_heads` 2, `head_dim` 256; 4B 32 / 8 / 4 / 256. Arithmetic: 12,288 × 32,768 = 402,653,184 B = 384 MiB; 32,768 × 32,768 = 1 GiB. q8_0 = 34 B per 32 values vs 64 B in f16 → 0.53125. Recurrent state: 2B 18 layers × 16 v-heads × 128 × 128 × 4 B = 18 MiB; 4B 24 × 32 × 128 × 128 × 4 B = 48 MiB. |
| 6 | Qwen3.5-2B ≈ 1.37 B non-embedding params (ratio 4.7 vs LLaMA-2-7B); Qwen3.5-4B ≈ 6.8 GFLOP/token (ratio 1.9) | **2B confirmed; 4B slightly off** | My count from the config: 2B is 6 × 52.4M (gated attention + MLP) + 18 × 58.7M (DeltaNet + MLP) ≈ **1.371 B**. 4B: 8 × 107.5M + 24 × 113M ≈ **3.57 B** → 7.1 GFLOP/token, ratio **1.82** (not 1.9). This changes the T2 estimates by about 4%. |
| 7 | T0 prefill for Qwen3.5-2B Q4 = 45–90 t/s (8k: 1.5–3 min; 32k: 8–17 min), from i7-8550U LLaMA-2-7B Q4_0 pp512 13.40 t/s | **Unverifiable** (base point); **method inconsistent** | 13.40 ± 0.08 (4 threads; 16.29 at 8 threads) appears again only in a search snippet of mgroeber.de "Benchmarking llama.cpp on legacy hardware". The build is not named and the host is not reachable here. The §2.2 method ("pp × 4.7 with a 0.5–1.0 range factor") gives 13.40 × 4.7 × 0.5–1.0 = **31–63 t/s**, not 45–90. On that basis 8k takes **2.2–4.4 min** and 32k (÷ 1.4) takes **12–24 min**. The 45–90 range is copied from `rust-inference.md` §6.3 ("≈ 63 t/s … working range 45–90"). The same mismatch exists for T1: 107.81–117.96 × 4.7 × 0.5–1.0 = 253–554 t/s, not 300–700. No independent CPU prefill figure exists for Qwen3.5-2B. The Qualcomm card's Qwen3.5-2B llama.cpp table is *decode* ("Rate of response generation after the first response token"), not prefill. |
| 8 | RTX 4050 Laptop 6 GB: LLaMA-2-7B Q4_0 pp512 1,725.85, tg128 43.72, no FA | **Confirmed** | Discussion #15013, no-FA scoreboard: "RTX 4050 Laptop \| 6 GB / GDDR6 / 96 bit \| 1725.85 + 17.85 \| 43.72 + 0.41" (commit d79d8f3). There is no FA row for the 4050. RTX 3060 2,137.50 → 2,407.67 and RTX 4090 11,992.70 → 14,770.63 with FA are also confirmed. Decode arithmetic: 3.56 GiB = 3.82 GB × 43.72 ≈ 167 GB/s effective, out of the 96-bit GDDR6 nominal 192 GB/s. Caveat: 4050 Laptop TGP varies widely between laptops, and this is a single data point. |
| 9 | Apple M1/M2/M3/M4/M1 Pro Q4_0 pp512/tg128 values | **Confirmed** | Discussion #4167: M1 7c 107.81/14.19, M1 8c 117.96/14.15, M2 145.91/21.7, M3 186.75/21.34, M4 221.29/24.11, M1 Pro 232.55/35.52 (LLaMA-2-7B). |
| 10 | Qwen3.5-4B Q4_K_M = 2.74 GB; Qwen3.5-2B Q5_K_M = 1.44 GB; T2 VRAM ≈ 4.4 GB | **Corrected** | The HF tree API shows these are **unsloth's** files (2,740,937,888 B and 1,435,238,656 B). Stock llama-quantize builds are larger: ggml-org 4B Q4_K_M **3,032,091,584 B**, bartowski 3,013,027,808 B, bartowski 2B Q5_K_M **1,568,476,256 B**. A fine-tune quantized with stock tools will be about 3.0 GB, so T2 is 3.03 + 1.07 + 0.05 + 0.5 ≈ **4.65 GB**, still under 5–5.5 GB usable. T0 is 1.57 + 0.19 + 0.02 + 0.25 ≈ **2.0 GB**. The multimodal projector (mmproj, about 0.67 GB at F16) is a separate file and is not needed for text. |
| 11 | `llama_memory_seq_rm` "Returns false if a partial sequence cannot be removed"; `LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY`; `type_k`/`type_v` "[EXPERIMENTAL]"; `state_seq_save_file` at :912; abort callback at :1140; so hybrid models "cannot rewind" | **Quotes confirmed; conclusion corrected** | Current master `include/llama.h`: l.789, l.934 ("work only with partial states, such as SWA KV cache or recurrent cache (e.g. Mamba)"), l.407-408, l.912, l.1140. **But** l.383 adds `n_rs_seq; // number of recurrent-state snapshots per seq for rollback (0 = no rollback) [EXPERIMENTAL]`. llama-cpp-rs `get_set.rs` exposes `with_n_rs_seq`: "MTP speculative decoding uses this … so llama.cpp can roll recurrent state back after partially accepted drafts". So *bounded, short* rollback now exists. Arbitrary edit/regenerate still needs `state_seq` snapshots, so the append-only design stays right. Also new: `LLAMA_STATE_SEQ_FLAGS_ON_DEVICE` (l.937) keeps snapshots on the GPU for faster save/load. |
| 12 | llama-server defaults: `--ctx-checkpoints` 32, `--checkpoint-min-step` 8192, `--cache-ram` 8192 MiB, `--context-shift` disabled, `-fa auto`, KV types f16 default + list, `--cache-prompt` on | **Confirmed** | `tools/server/README.md` l.55, 56, 71, 167, 168, 169, 172, 227, 228. |
| 13 | `llama-cpp-2` 0.1.161 (2026-11-03) wraps `state_seq_save_file/load_file/get/set`; `fastembed` 7.8.2 (2026-12-09, Apache-2.0); `ort` 2.0.0-rc.15; `candle-core` 0.11.1; `simsimd` licence "not checked" | **Confirmed; licence filled in** | crates.io API: llama-cpp-2 0.1.161 2026-11-03T16:26Z, MIT OR Apache-2.0. fastembed 7.8.2 2026-12-09, Apache-2.0. ort 2.0.0-rc.15 2026-10-19. candle-core 0.11.1 2026-10-31. **simsimd 6.5.16, Apache-2.0** (last release 2026-03-07). usearch 2.26.6, Apache-2.0. llama-cpp-rs `context/session.rs` has `state_seq_save_file` (l.352), `state_seq_load_file` (l.401), `state_seq_get`/`state_seq_set` (l.596/642). |
| 14 | Issue #21385: "Token-level identical output between f16 and q4_0 KV cache" (Qwen3.5-9B, BLEU 1.000, n = 50) and "q4_0/q4_0 is DEGRADED — path score 65.70 vs 100" (Qwen3.6-35B-A3B); user reports | **Confirmed** | Both are by users (SCJedi; sztlink, 2026-05-06). The issue was closed "not planned" on 2026-06-21. The 65.70 is measured against a **q8_0/q8_0** reference, not f16 (Qwen3.6-35B-A3B Q4_K_M, RTX 3090). No maintainer comment. |
| 15 | EmbeddingGemma-2: Apache-2.0; 740M total, text path ≈ 270M (130M + 140M); MRL 768/512/256/128; 8,192 ctx; MTEB multilingual v2 61.36 → 60.41 @256d, eng v2 68.46 → 67.78 | **Confirmed** | Card frontmatter `license: apache-2.0`. "**License**: Apache 2.0" links to `ai.google.dev/gemma/docs/gemma_4_license`, and the repo has no LICENSE file (404). Card l.44, 53-55, 70, 98-101. API `safetensors.total` 744,371,512; created 2026-09-14; not gated. The scores are for "the full-precision checkpoint"; int8 vectors and a Q8_0 GGUF are not evaluated by the vendor. |
| 16 | granite-embedding-small-english-r2: Apache-2.0, 47M, 384d, 8,192, BEIR 50.9, MTEB-v2 61.1, MLDR 39.8. The reranker lifts BEIR to 55.0 and MLDR to 44.9 | **Confirmed, with a caveat** | Card l.5, 19, 29, 145, 174; reranker card l.231-241. The reranker gains are measured "on the top-20 documents retrieved from the granite-embedding-english-small-r2" retriever, not on a BM25 + EmbeddingGemma RRF list, so they may not transfer. |
| 17 | jina-embeddings-v5-text-small is excluded: "licensed under CC BY-NC 4.0" | **Confirmed** | Card l.350; API `cardData.license` cc-by-nc-4.0. |
| 18 | SLM-SQL BIRD dev EX: 56.87% (0.5B), 67.08% (1.5B), 65.28% (3B) | **0.5B/1.5B confirmed; 3B unverifiable** | The abstract (HF papers API) gives only 0.5B 56.87% and 1.5B 67.08%, and studies "SLMs ranging from 0.5B to 1.5B". The repo README and the released models (0.5B, 0.6B, 1B, 1.3B, 1.5B on HF) contain no 3B or 65.28. The results also use "corrective self-consistency", which samples several times, so single-shot accuracy is likely lower. The DSL-over-SQL decision is unaffected. |
| 19 | Repo query engine: `engine.rs:45` `run()`, `:15` window 500, `QuerySpec :19`, `QueryOutput :34` (aggs as `String`); `model.rs:885/915/985/1019/1306/1337/1381/1414/1454`; `agg.rs:1-2` "Money sums are exact (`Decimal`)"; `filter.rs:15/17/68/155`; `rows.rs:2081` rejects > 500; `rows.rs:2093` `db_query_all`; `compute.rs:284` `Evaluator`, `:24` `MAX_WORLD_DBS` 16 | **Confirmed** | Every line read; offsets are within ±2 lines. `db_query_all` really returns every row: `query_inner(…, all = true)` → `take = usize::MAX` (`rows.rs:2190`, `~2259`). `QueryOverride`, `QueryRequest` and `GroupBy` carry `deny_unknown_fields`. |
| 20 | Charts truncate silently (`chart.rs:102`, `DEFAULT_MAX_POINTS` 500 at :17) | **Confirmed, and worse than stated** | `ChartData` (`model.rs:1454-1463`) has no `truncated`/total field. Truncation keeps the **first N groups in option / date / natural-label order** (`group.rs:198-229`), **not the top N by measure**. A 1,240-payee chart keeps the alphabetically first 500 payees, whatever their amounts. A flag alone is not enough: the tool layer must sort by measure and add an exact "other" bucket. |
| 21 | Whether `db_query_range` reports hitting `MAX_RANGE_ROWS` (5,000) is "unverified" | **Resolved: it does not** | `rows.rs:2277-2316` returns `Vec<RowDto>` after `.take(MAX_RANGE_ROWS)`. The IPC command is `db_query_range(...) → RowDTO[]` (`src-tauri/src/commands/db.rs:517-519`). There is no flag; Google export also calls it (`commands/google.rs:1488`). |
| 22 | `SearchIndex::query` clamps the limit to 1..200 and returns no total; the sealed snapshot lives in `search.snapshot`, chunked at 700,000 | **Confirmed** | `search/mod.rs:458-460` (returns `Vec<SearchHit>`); `search/service.rs:1-10`, `:85`, `:89`. |
| 23 | Whether kv can hold binary vectors is "unverified" | **Resolved: JSON values only, ≤ 1 MiB each** | `repo/kv.rs:18-19` `MAX_VALUE_BYTES = 1024*1024`; values are `serde_json::Value` (`kv.rs:24-27`); `service.rs:88` "Base64 characters per kv entry (kv values are at most 1 MiB)". So 120k × 256 B = 30.7 MB of int8 → ×4/3 ≈ **41 MB base64** → about **59 entries** at 700,000 chars, each sealed. Loading these on unlock costs real time on T0, so measure it. |
| 24 | SPEC B27 idle memory 150/220 MB; B15 100k-row cold 600 ms/1.0 s; B34 30/60 ms; 1.0 brief: warm query ≤ 25 ms, Money HQ ≤ 300 ms at 20k | **Confirmed** | `docs/SPEC.md:4611`, `:4623`, `:4630`; `docs/design/ULTRANOTE-1.0.md:199-202`. SPEC §18 also names the reference machines as "Apple M1/M2" and "i5-1235U with 16 GB RAM", so the owner's T0 floor (4 cores, 8 GB) is **below the app's own reference hardware**. |
| 25 | Tau2 drops 25.6 for the 2B at Q4_K_M | **Confirmed** | E2B card l.183: Qwen3.5-2B BF16 61.48 → Q4_K_M 35.85 (−25.63). For the 4B (E4B l.216): 75.06 → 61.74 (−13.32). |
| 26 | Embedding inversion (Morris et al.); RRF k = 60; Lost in the Middle U-curve; LongBench v2 facts (503 Qs, human 53.7%, best direct 50.1%, o1-preview 57.7%); HELMET | **Confirmed** | HF papers API: 2310.06816 "recover 92% of 32-token text inputs exactly"; 2307.03172 "performance is often highest when relevant information occurs at the beginning or end"; 2412.15204 abstract numbers; 2410.02694 abstract. RRF: Cormack et al. SIGIR'09 text via search excerpt ("k = 60 was fixed during a pilot investigation"); the PDF itself was not fetched. |
| 27 | LFM3-1.7B quote and LiquidAI long-context table (RULER 128K 65.56 / AA-LCR 52.83; MiniCPM5-2B 37.96 / 49.34; Gemma-4-E4B 18.82 / 39.33; Qwen3.5-4B 84.63) | **Confirmed** | LFM3 card l.101 verbatim. Table columns are LFM3 1.7B / LFM2.5 2.6B / MiniCPM5 2B / Gemma 4 E4B / Qwen3.5 4B / Qwen3.5 9B; AA-LCR 52.83/6.00/49.34/39.33/52.67/62.00; RULER 128K 65.56/1.15/37.96/18.82/84.63/87.11. LFM3 licence: `license: other`, `license_name: lfm1.0`. |

### Things the research missed or got wrong

1. **Qwen3.5-4B thinks by default, and its card asks for ≥ 128K context.** The card (l.712) says "Qwen3.5 models operate in thinking mode by default". It also says "we advise maintaining a context length of at least 128K tokens to preserve thinking capabilities" (l.732). T2 plans `n_ctx` 32k/64k and only disables thinking on T0.
   - Decide non-thinking as the T2 default and evaluate in that mode, or budget for thinking.
   - Thinking tokens also invalidate the "0.2–0.6 s TTFT" for the time to the first *answer* token. At 50–60 t/s decode, 500 thinking tokens add about **8–10 s**.
2. **The benchmark mode does not match the shipped mode.**
   - All NVIDIA LongBench v2 numbers are reasoning mode, and the Qwen card's long-context numbers are "(Thinking)".
   - The 2B ships non-thinking, and no non-thinking long-context score exists for it.
   - Category H must run in the exact shipped mode, quant and KV type. This adds the thinking flag to §5.4 item 4.
3. **Bounded recurrent rollback and MTP exist.**
   - `n_rs_seq` (llama.h:383, experimental) and `with_n_rs_seq` in llama-cpp-2 give short rollback for MTP speculative decoding.
   - ggml-org ships `mtp-Qwen3.5-4B-Q8_0.gguf` (814,560,704 B) next to the 4B GGUF.
   - This could raise T2 decode speed, but it costs about 0.8 GB of VRAM (4.65 + 0.81 ≈ 5.5 GB, the edge of a 6 GB card).
   - It is unmeasured. It does not replace snapshots for edit or regenerate.
4. **Chart truncation keeps groups in label order, not by value** (row 20). The "showing 500 of 1,240 payees" copy would be misleading unless the tool re-sorts by measure first.
5. **The kv layer cannot hold raw bytes** (row 23). Vectors need base64 (+33%) and about 59 sealed entries per 120k chunks. Alternatively, design a binary blob store; that is a cross-team request to the store owners.
6. **GGUF sizes come from one repacker** (row 10). Every memory table should use stock-quant sizes for a model we quantize ourselves.
7. **Budget laptops often have single-channel RAM.**
   - Many 8 GB budget laptops ship with 1 × 8 GB, which halves bandwidth.
   - The i7-8550U point implies 5.64 t/s × 3.82 GB ≈ 21.5 GB/s effective, which is dual-channel.
   - At half that, Qwen3.5-2B Q5_K_M (1.57 GB) decodes at about 10.8 / 1.57 ≈ **6.9 t/s**, not 12–17 [ESTIMATE].
   - The T0 bench rig should include a single-channel machine.
8. **The T0 floor is below SPEC's reference hardware** (16 GB, row 24). The app's B1–B34 budgets have never been measured on 8 GB with a 2 GB model resident. Run the 1.0 brief's perf suite on T0 while the assistant is generating.
9. **Some alternatives score better on long-context reasoning.** This is a base-model decision, but this dimension should flag it:
   - On the same NVIDIA harness at Q4_K_M, Nemotron-3.5-Bolt-E2B scores LongBench v2 **37.42** against Qwen3.5-2B's 28.64. Its licence is "other" and its base model is Gemma-4-E2B-it.
   - LFM3-1.7B reports vendor AA-LCR **52.83** against Qwen3.5-2B's 25.6 (Qwen card), under a different harness. Its licence is `lfm1.0`, not Apache.
   - If T0/T1 long-text reasoning matters, these deserve an A/B in category H rather than relying on routing alone.
10. **The eval set must be large enough for its gate to mean anything.** For a "≥ 90% at the supported budget" gate, n = 200 items per tier gives SE = √(0.9·0.1/200) ≈ 2.1 pts. Fewer items cannot separate 88% from 92%.
11. **Vendor retrieval scores do not transfer as-is.** EmbeddingGemma-2 scores are full precision at 768/256d. int8 vectors, a Q8_0 GGUF and the granite reranker's lift on a fused list all need our own retrieval eval (recall@k on vault-like data) before T0/T1 defaults are fixed.
12. **Part of open question 3 is resolved.** These files exist on HF (existence only; loading under the pinned runtime is untested):
    - `ggml-org/embeddinggemma-2-GGUF`: text Q8_0 309,855,456 B and BF16 557,950,176 B, plus separate mmproj files;
    - `onnx-community/embeddinggemma-2-ONNX`;
    - `onnx-community/granite-embedding-small-english-r2-ONNX` and int8 ONNX variants.

    Whether llama-cpp-2 0.1.161's pinned llama.cpp knows the `embedding_gemma2` architecture, and whether the ONNX files load under `ort` 2.0.0-rc.15, is still **unverified**.

### Fact-check sources

- RULER README: https://raw.githubusercontent.com/NVIDIA/RULER/main/README.md (rows 35-37, l.54-61)
- NoLiMa: https://huggingface.co/datasets/amodaresi/NoLiMa/raw/main/README.md
- Qwen cards and configs: https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/README.md , https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/config.json , https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/README.md , https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/config.json
- NVIDIA same-harness cards: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16 , https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
- GGUF sizes (HF tree API): https://huggingface.co/api/models/unsloth/Qwen3.5-4B-GGUF/tree/main , https://huggingface.co/api/models/ggml-org/Qwen3.5-4B-GGUF/tree/main , https://huggingface.co/api/models/bartowski/Qwen_Qwen3.5-4B-GGUF/tree/main , https://huggingface.co/api/models/unsloth/Qwen3.5-2B-GGUF/tree/main , https://huggingface.co/api/models/bartowski/Qwen_Qwen3.5-2B-GGUF/tree/main
- Qualcomm Qwen3.5-2B (decode rate only): https://huggingface.co/qualcomm/Qwen3.5-2B
- llama.cpp header and server docs: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/include/llama.h , https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/README.md
- llama-cpp-rs: https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/context/session.rs , https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/context/params/get_set.rs
- Scoreboards: https://github.com/ggml-org/llama.cpp/discussions/15013 , https://github.com/ggml-org/llama.cpp/discussions/4167
- KV quant issue: https://github.com/ggml-org/llama.cpp/issues/21385
- crates.io API: https://crates.io/api/v1/crates/llama-cpp-2 (also fastembed, ort, candle-core, simsimd, usearch)
- Embedders and rerankers: https://huggingface.co/google/embeddinggemma-2/raw/main/README.md , https://huggingface.co/api/models/ggml-org/embeddinggemma-2-GGUF/tree/main , https://huggingface.co/ibm-granite/granite-embedding-small-english-r2/raw/main/README.md , https://huggingface.co/ibm-granite/granite-embedding-reranker-english-r2/raw/main/README.md , https://huggingface.co/jinaai/jina-embeddings-v5-text-small/raw/main/README.md
- LFM3 and granite-4.2: https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/README.md , https://huggingface.co/ibm-granite/granite-4.2-3b/raw/main/README.md
- Papers (HF papers API abstracts): https://huggingface.co/api/papers/2507.22478 (SLM-SQL), https://huggingface.co/api/papers/2310.06816 , https://huggingface.co/api/papers/2307.03172 , https://huggingface.co/api/papers/2412.15204 , https://huggingface.co/api/papers/2410.02694 , https://huggingface.co/api/papers/2404.06654 ; SLM-SQL repo README https://raw.githubusercontent.com/CycloneBoy/slm_sql/main/README.md
- RRF: https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf (search excerpt only, not fetched)
- i7-8550U data point: https://www.mgroeber.de/benchmarking-llamacpp-on-legacy-hardware-2.html (search snippet only, unverified)
- Repository (read only): `crates/emp-store/src/query/{engine.rs,model.rs,agg.rs,filter.rs,group.rs,chart.rs,compute.rs}`, `crates/emp-store/src/repo/{rows.rs,kv.rs,sheets.rs}`, `crates/emp-store/src/search/{mod.rs,service.rs}`, `crates/emp-store/src/lib.rs`, `src-tauri/src/{jobs.rs,commands/db.rs,commands/google.rs}`, `src/backend/types.ts`, `docs/SPEC.md` §18, `docs/design/ULTRANOTE-1.0.md:199-202`

**Not verifiable in this session:** the i7-8550U 13.40 t/s point (snippet only), the SLM-SQL "3B 65.28%" figure, the Chroma Context Rot page (host refused), the RRF PDF itself (not fetched), the oMLX Qwen3.5-2B Apple figures (host refused), and any real Qwen3.5 CPU prefill number.
