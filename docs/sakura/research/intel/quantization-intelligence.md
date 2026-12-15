# Quantisation and intelligence: keeping a 1–4B model smart after compression

Dimension: **quantization-intelligence**. Written 2026-12-15 for the small-model programme (agent tier ~1–4B, inline tier ~0.3–1.5B, llama.cpp GGUF in a Rust sidecar, grammar-constrained tool calls).

**How to read this file.** Every claim is labelled.

- **[AR]** means the authors report it (a vendor or paper about its own method or model).
- **[IR]** means it was independently reproduced: a third party measured it, or several unrelated groups found the same thing.
- **[OD]** means our derivation. The arithmetic is shown, and the scripts were run (`work-quantization-intelligence/calc/*.py`).
- **[UNVERIFIED]** means I could not check it in this session.

**Research limits in this session.**

- The web-search budget ran out early. After that, every source was fetched directly by a known URL (arxiv.org/html, Hugging Face cards, raw.githubusercontent.com).
- OpenReview was blocked (HTTP 403), so the QAD workshop paper (Tadimeti & Maltsev 2026) was **not read**. Its method is taken from the LFM3 technical report, which describes the same recipe.
- The GitHub API was not available, so llama.cpp PR discussions (for example the KV-cache quantisation PR) were not read. Only llama.cpp source files and READMEs on `master` were read.
- No model weights were downloaded and nothing was benchmarked on hardware. Every speed figure is either from a cited source or a bandwidth/compute derivation.

---

## 0. Executive summary

1. **4 bits is where small models start to pay, and 3 bits is where they break.**
   - At W8, the loss is ≈0 in every study [IR: 2411.02355, 2504.04823, LFM3 Table 28].
   - At 4 bits, a 1–2B model loses **2–5% of its score** with good PTQ (GPTQ/AWQ/K-quants) [IR].
     - LFM3-1.7B: −3.2% relative at Q4_K_M [AR].
     - DeepSeek-R1-Distill-1.5B: −4–5% at W4 [AR, 2504.04823].
     - Qwen3-1.7B: MMLU −4.3 points at W4 GPTQ [AR, 2505.02214].
   - Plain round-to-nearest at 4 bits can be catastrophic for small models.
     - MobileLLM-Pro 1B: −17 points [AR].
     - Qwen3-4B-Thinking: INT4 RTN −11.3 points [AR].
   - At 3 bits, reasoning models lose 15–40% and start to *overthink*: chain-of-thought grows 2–4×, with up to +276% tokens [AR: 2504.04823, 2606.00206, 2606.25519].

2. **Agentic and multi-turn tool use degrades more than single-turn benchmarks suggest.**
   - The NVIDIA Bolt card is a third party measuring Qwen3.5 in one harness. Going from BF16 to Q4_K_M, **Qwen3.5-2B loses 5.0% on average over 21 benchmarks but 13.6% on the 10 agentic/IF benchmarks** [IR].
     - Tau2 61.48→35.85 (−25.6).
     - BFCL-v3 −8.9.
     - RelyToolBench −12.4.
   - Qwen3.5-4B loses only 1.0% on the same agentic subset, although Tau2 still drops 75.06→61.74 [IR].
   - Per-turn errors compound: a 2% per-turn loss becomes an 18% task loss over 10 turns [OD].

3. **The Tau2 drop is checked and is real in direction (§4), but its size is uncertain.**
   - **Arithmetic: confirmed.** 61.48→35.85.
   - **Noise:** the drop is 5.5 SD outside the other benchmarks' deltas, and about 6 binomial SE if the full task set was run.
   - **Size:**
     - It is consistent with the measured single-turn tool-call drop (BFCL −13.7% relative) compounding over about 5 turns.
     - It is confounded by a serving-stack change: the BF16 card deploys with vLLM, the Q4 card with llama.cpp.
     - It was measured in thinking mode.

4. **QAT/QAD is the one technique that wins on both accuracy and length** [IR across vendors].
   - LFM3 measured it in llama.cpp itself (Table 28) [AR]. For LFM3-1.7B, **QAD-Q4_0 at 1.05 GB scores 80.4, against 79.2 for Q4_K_M PTQ at 1.10 GB and 80.9 for Q5_K_M at 1.26 GB** (BF16 81.8).
     - QAD closes 64% of the Q4_0 gap.
     - It closes 83% for LFM3-VL-2B.
   - MobileLLM-Pro: PTQ −17 vs QAT −0.4 [AR].
   - The token-inflation study (2606.25519): QAT is the only Pareto-dominant fix [AR].

5. **Cost of QAD for us is modest.** It is forward-KL self-distillation from our own BF16 fine-tune into the exact llama.cpp Q4_0 format.
   - Qwen3.5-2B: about **$40–130 for 1B tokens** and **$0.7–2.5k for 20B tokens** on rented H100s [OD].
   - It must be re-run after every fine-tune: vendor QAT is lost when we fine-tune.

6. **Memory frontier: a bigger model at fewer bits beats a smaller model at more bits, down to about 4 bits (k-bit scaling laws) and sometimes 3 bits.** But on our CPU tier the binding constraint is *prefill compute*, not memory.
   - On the NVIDIA harness, Qwen3.5-4B at Q4_K_M beats Qwen3.5-2B at BF16 on **21/21 benchmarks (+15.2 points)** [IR, OD].
   - A 4B at ~3 bits (≈2.1–2.2 GB) is estimated to beat a 2B at Q8_0 (2.0 GB) even under pessimistic 3-bit penalties [OD].
   - On a 4-core laptop the 4B prefills 2.5× slower (≈20–34 tok/s) [from base-models.md, OD]. So:
     - **CPU 8 GB tier:** spend bits on precision (2B at Q6_K, or QAD-Q4_0).
     - **6 GB GPU and Apple 16 GB tiers:** spend bits on parameters (4B at Q4_K_M–Q6_K).

7. **KV cache: keep it f16 for Qwen3.5-2B.**
   - Only 6 of its 24 layers have attention (12 KiB/token), so q8_0 would save only **189 MB at 32k** [OD].
   - Small models are fragile to KV4: R1-Distill-1.5B KV4 −1.4 to −46.6 points depending on method [AR]. Per-token 4-bit K, which is how llama.cpp lays out its KV blocks, costs about 1.2–1.8 GSM8K points even at 7–13B [AR, KIVI].
   - Use q8_0 K/V only beyond 32k, or for the 4B (saves 0.5 GB at 32k).

8. **Speed:** decode is bandwidth-bound; prefill is compute-bound.
   - On x86 AVX2, llama.cpp repacks **Q4_0, Q4_K, IQ4_NL and MXFP4** into 8×8 interleaved GEMM layouts. It does **not** repack Q5_K, Q6_K, Q8_0, IQ4_XS or IQ2/IQ3 [verified in `ggml-cpu/repack.cpp`].
   - So on x86 laptops a Q4_0/Q4_K-dominant file should prefill faster than Q6_K [size of the effect UNVERIFIED].
   - This makes **QAD-Q4_0 the best CPU format**: Q5_K_M-level quality, the smallest file and the fastest kernels.

9. **Recommendation, in short.**
   - **v1 ships:**
     - 2B at **Q6_K** with an in-domain imatrix (or Q5_K_M), DeltaNet gate tensors kept in F16, KV f16.
     - **Larger tier:** 4B at Q5_K_M (6 GB GPU) or Q4_K_M (16 GB Apple/CPU opt-in).
   - **v1.1:** replace both with **QAD-Q4_0** (Q6_K embeddings) once it passes the gates in §11.
   - **Do not ship 3-bit or 2-bit PTQ.**
   - **Do not pursue native ternary models for v1.**

**Answer to "can a 1–2B beat 20B-class here?"** (§13): quantisation never adds intelligence. The best it can do is lose ≈1–2% instead of 3–14%. A 20B-class model cannot be deployed on our tiers at a usable bit width: 0.95–2.7 bits per weight are available, while IQ2-class quantisation alone loses about 11% [OD]. So on our hardware the small model wins by default. At equal precision it does not.

---

## 1. Background: what the GGUF quant types are

### 1.1 Formats and bits per weight

Bits per weight (bpw) come from llama.cpp `tools/quantize/README.md`, measured on Llama-3.1-8B [AR, llama.cpp]. The decode (tg128) and prompt (pp512) columns come from the same table; its hardware is not stated, and the F16 pp column suggests a GPU.

| Type | bpw | Structure | tg128 (t/s) | Notes |
|---|---|---|---|---|
| Q8_0 | 8.50 | blocks of 32, one fp16 scale | 50.93 | near-lossless |
| Q6_K | 6.56 | 256-weight super-blocks, 6-bit with 8-bit sub-scales | 58.67 | |
| Q5_K_M | 5.70 | mix of Q5_K and Q6_K | 67.23 | |
| Q4_K_M | 4.89 | Q4_K body with Q6_K on attn_v, ½ of ffn_down and output | 71.93 | pp512 821.8 |
| Q4_K_S | 4.67 | | 76.71 | |
| IQ4_NL | 4.68 | non-linear 4-bit codebook, blocks of 32 | 76.63 | |
| IQ4_XS | 4.46 | non-linear 4-bit, super-blocks | 77.51 | pp512 771.8 |
| Q4_0 | ≈4.5 | blocks of 32, one fp16 scale, symmetric RTN | – | simplest; the QAT target of Gemma 3/4 and LFM3 |
| IQ3_M | 3.76 | lattice codebook | – | |
| Q2_K | 3.16 | | – | |
| IQ2_M | 2.93 | | – | |
| F16 | 16.0 | | 29.17 | pp512 923.5 |

**The Q4_K_M recipe, read from `src/llama-quant.cpp` on master [verified]:**

- `attn_v` goes to Q6_K on "more bits" layers.
- `ffn_down` goes to Q6_K on "more bits" layers, where `use_more_bits(i,n) = i < n/8 || i >= 7n/8 || (i − n/8) % 3 == 2`. That is about half the layers.
- The output and tied-embedding tensors go to Q6_K.
- `ssm_conv1d` is never quantised.

**Qwen3.5 (arch `qwen35`) has no special rule.** Its Gated-DeltaNet gate projections (`ssm_alpha`, `ssm_beta`) are therefore quantised like any other matrix. Other hybrid architectures (`raon1_mini`, `inkling2`) explicitly keep `ssm_beta`/`ssm_f_a` unquantised [verified].

- **Hypothesis [UNVERIFIED]:** this adds avoidable fragility to Qwen3.5 GGUFs. These tensors are tiny (hidden → n_heads), so keeping them in F16 costs almost nothing:

  ```
  llama-quantize --tensor-type "ssm_alpha=f16" --tensor-type "ssm_beta=f16" ...
  ```

**New formats in 2026 llama.cpp [verified in source].**

- **Ternary formats:**
  - `TQ1_0`: 1.6875 bpw.
  - `TQ2_0`.
  - `PTQ1_0`: group-128 ternary, 1.75 bpw.
- **Binary and 2-bit formats:**
  - `Q1_0`: 128 weights in 18 bytes, **1.125 bpw**.
  - `Q2_0`: 64 weights in 18 bytes, **2.25 bpw**.
- **Rotation metadata:** a family of `prism.hadamard.*` GGUF keys for Hadamard-rotated low-bit models, including a `gdn_v_grouped` field for Gated-DeltaNet models.
  - This shows that native 1–2-bit models (including DeltaNet hybrids) are being shipped as GGUF in 2026.
  - I could not identify which models these are without search [UNVERIFIED].
- **Quantiser options** (`quantize/README.md`):
  - `--target-bpw` and `--target-size` search per-tensor types for a size budget.
  - `--tensor-type` takes regex overrides.
  - `--prune-layers` removes layers.

### 1.2 How much each type perturbs the model (KLD ladder)

The llama.cpp perplexity README has a scoreboard for Llama-3-8B: CUDA on an RTX 4090, KLD against FP16 on WikiText [AR, llama.cpp maintainers; widely re-measured by the community, not re-run here].

| Type (imatrix) | Size GiB | Mean KLD | Mean Δp | RMS Δp |
|---|---|---|---|---|
| q8_0 | 7.96 | 0.00136 | −0.02% | 1.20% |
| q6_K | 6.14 | 0.00545 | −0.01% | 2.30% |
| q5_K_M | 5.33 | 0.01076 | −0.11% | 3.16% |
| q4_K_M (WT 10m) | 4.58 | 0.02815 | −0.39% | 5.25% |
| q4_K_M (none) | 4.58 | 0.03127 | −0.60% | 5.52% |
| iq4_XS (WT 10m) | 4.14 | 0.03633 | −0.67% | 6.04% |
| q4_0 (none) | 4.34 | 0.07194 | −1.59% | 8.43% |
| q3_K_M (WT 10m) | 3.74 | 0.08436 | −1.20% | 9.29% |
| q3_K_M (none) | 3.74 | 0.10191 | −1.99% | 10.20% |
| iq3_M (WT 10m) | 3.53 | 0.10253 | −3.18% | 10.51% |
| q2_K (WT 10m) | 2.96 | 0.33222 | −6.50% | 18.88% |
| q2_K (none) | 2.96 | 0.44513 | −9.12% | 21.42% |

**Key readings.**

- **An imatrix helps more at lower bits.** KLD falls by −10% at q4_K_M, −17% at q3_K_M and −25% at q2_K [OD from the table].
- **The amount of generic calibration text barely matters:** q2_K KLD is 0.337 with 1k tokens and 0.332 with 10M tokens [AR]. "There seems to be no consistent improvement from using more Wikitext tokens."
- **More heavily trained models are more fragile.** Llama-3-8B (15T tokens) has **2.5× the KLD** of Llama-2-7B (2T tokens) at q4_K_M: 0.0313 vs 0.0127. Its same-top-token rate is 91.9% vs 94.7% [AR].
  - Qwen3.5-2B (about 36T tokens on a 2B model, so a far higher tokens-per-parameter ratio) should be at least as fragile [OD, hypothesis].
  - Contested: see §5.4, where counter-evidence attributes this to learning-rate decay rather than to token count.

### 1.3 Mapping KLD to task scores [OD]

The only same-runtime, small-model task ladder I found is **LFM3 Table 28**.

- Model: LFM3-1.7B, thinking on, llama.cpp GGUF on MI325X, average of GPQA-D, IFBench, IFStruct and MATH-500.
- Scores: BF16 81.8, Q8_0 81.4, Q5_K_M 80.9, Q4_K_M 79.2, Q4_0 77.9, QAD-Q4_0 80.4.

Fitting the LFM3 drops against the Llama-3-8B KLD of the same types gives a rough exchange rate (`calc/frontier.py`, run):

```
fit: delta_pts = 17.54 * KLD^0.590   (4 points, R^2 = 0.962)
  Q8_0        KLD 0.0014 -> drop 0.4 pts (0.4% rel)
  Q6_K        KLD 0.0055 -> drop 0.8 pts (1.0% rel)
  Q5_K_M      KLD 0.0108 -> drop 1.2 pts (1.5% rel)
  Q4_K_M+imat KLD 0.0282 -> drop 2.1 pts (2.6% rel)
  IQ4_XS+imat KLD 0.0363 -> drop 2.5 pts (3.0% rel)
  Q4_0        KLD 0.0719 -> drop 3.7 pts (4.5% rel)
  Q3_K_M+imat KLD 0.0844 -> drop 4.1 pts (5.0% rel)
  IQ3_M+imat  KLD 0.1025 -> drop 4.6 pts (5.6% rel)
  Q2_K+imat   KLD 0.3322 -> drop 9.2 pts (11.2% rel)
  QAD-Q4_0 measured drop 1.4 pts -> equivalent KLD 0.0138 (between Q6_K and Q5_K_M)
```

This mixes two models (KLD from Llama-3-8B, scores from LFM3-1.7B), so treat it as an *ordering with rough magnitudes*, not as a prediction.

**It is optimistic for 3-bit reasoning.** The direct reasoning measurements in §2.1 show far larger 3-bit losses than 5%. For that reason §6 uses a second, pessimistic scenario.

---

## 2. How quantisation affects each capability in 1–4B models

### 2.1 Reasoning

| Source | Model | Setting | Result |
|---|---|---|---|
| 2504.04823 (Apr 2025) [AR] | R1-Distill-Qwen-1.5B (avg 49.0) | W4 | AWQ −2.1, GPTQ −2.4 |
| | | W3 | AWQ −18.6, GPTQ −7.6 |
| | | KV4 (KVQuant*) | −1.4 |
| | | KV3 | −12.3 |
| | | QuaRot KV4 | **−46.6** (collapse) |
| | 32B | W4 | −0.4 |
| | 32B | W3 | ≈−3 |
| 2606.25519 (Jun 2026) [AR] | Qwen3-4B-Thinking-2507 | INT4 RTN | **−11.3** avg (AIME25 76.7→50.0) |
| | | INT4 GPTQ | −0.9 |
| | | INT4 AWQ | −0.7 |
| | | INT3 AWQ | −26.8, with **+276% CoT tokens** |
| | | INT3 GPTQ | −5.4 |
| 2606.00206 (2026) [AR] | 1.5B reasoning model | W4 AWQ/GPTQ | accuracy and length preserved |
| | | W3 AWQ | MATH-500 85.6→47.0; CoT 5.2K→23.4K; overthinking errors 19→139 (52% of errors vs 26%) |
| 2505.02214 [AR] | Qwen3, post-trained, MMLU | W4 GPTQ / AWQ | 0.6B 47.1→44.0 / 42.1 |
| | | | 1.7B 60.0→55.7 / 52.5 |
| | | | 4B 69.7→67.6 / 64.1 |
| | | | 14B 78.5→77.4 / 75.9 |
| | | W3 AWQ | 1.7B collapses (MMLU 26.7, Wiki2 PPL 84) |

**Mechanism.** The KL loss concentrates at high-entropy positions, around "hesitation" tokens such as *wait* and *alternatively*. Maths and format tokens have the *lowest* KL [AR, 2606.00206].

- Quantisation noise therefore tips the model into extra verification loops rather than into wrong arithmetic.
- **Relevance for us:** the model never produces numbers (Rust engines compute them), so arithmetic corruption matters less. Loop and length inflation matter a lot, because CPU decode runs at 12–18 tok/s.

**Who is affected [IR].** Every study above finds that harder tasks and smaller models lose more.

- 2504.04823: harder tasks lose up to 4× more.
- Qwen3 is more sensitive than LLaMA-3 (2505.02214, which attributes it to "less redundancy").

### 2.2 Tool calling and multi-turn agentic tasks

**ACBench (2505.19433) [AR]:**

- 4-bit keeps workflow and single tool-use within 1–3%.
- Real-world application tasks lose 10–15%.
- **JSON-structured output degrades more than string output.**
- Qwen2.5-3B loses up to 50% on ALFWorld/Lumos under GPTQ/AWQ.
- At the same bit budget, **for 1.5–3B models the BF16 small model beats the quantised larger one; from about 7B up, the quantised larger model wins**. This is counter-evidence to §6; see the discussion there.

**2606.25519, BFCL-v4 multi-turn [AR]:**

| Model | BF16 | GPTQ-INT4 | INT3 | Notes |
|---|---|---|---|---|
| Qwen3-4B | 52.12% | 50.88% | 31.38% | INT4: CoT +13.3%, tool calls per task 7.56→7.85 |
| Qwen3-30B | 55.88% | 54.12% | 47.25% | |

**NVIDIA Bolt model cards [IR — third party, one harness, single run].** BF16 → Q4_K_M, means over 21 benchmarks (`calc/nemo.py`, `calc/frontier.py`, run):

```
Bolt-E2B           mean -1.69  sd 2.07  min -7.75 (RelyToolBench)
Gemma4-E2B         mean -1.91  sd 1.40  min -4.22 (LongMemEval)
Qwen3.5-2B         mean -2.15  sd 6.84  min -25.63 (Tau2)   max +9.17
Bolt-E4B           mean -0.27  sd 2.58
Gemma4-E4B         mean -0.31  sd 3.20                      max +10.56
Qwen3.5-4B         mean +0.19  sd 5.19  min -13.32 (Tau2)   max +9.75
Nemotron3-Nano-4B  mean -2.42  sd 10.76 min -46.96 (StructEval-T)
Qwen3.5-2B overall: BF16 42.77 -> Q4_K_M 40.62 (-5.0%)
agent/IF subset (BFCL, When2Call, ToolSandbox, Tau2, RelyToolBench, StructEval-T, IFBench,
InverseIFEval, IHEval, AgentIF):
   2B BF16 40.91 -> Q4 35.33 (-13.6%)  |  4B BF16 54.37 -> Q4 53.82 (-1.0%)
```

**Qwen3.5-2B rows that drop** (BF16 → Q4_K_M):

| Benchmark | BF16 | Q4_K_M |
|---|---|---|
| BFCL-v3 | 65.33 | 56.41 |
| RelyToolBench | 23.64 | 11.28 |
| Tau2 | 61.48 | 35.85 |
| IHEval | 47.34 | 42.51 |
| StructEval-T | 54.64 | 49.75 |
| InverseIFEval | 13.59 | 10.60 |

**Nemotron-3-Nano-4B (Mamba hybrid)** collapses on StructEval-T: 63.50→16.54. That looks like a format or template break, which grammar-constrained decoding would prevent [OD].

**Reading.**

- Small hybrid models can lose tool reliability under Q4_K_M PTQ that the overall average hides.
- The 4B is far more robust.
- Grammar constraints remove *format* failures but not wrong-function or wrong-argument choices (the BFCL drop is mostly semantic [UNVERIFIED: the card gives no error breakdown]).

**Compounding [OD].** Task success ≈ (per-turn success)^T:

```
per-turn retention 0.995: 5 turns 0.975, 10 turns 0.951, 20 turns 0.905
per-turn retention 0.990: 5 turns 0.951, 10 turns 0.904, 20 turns 0.818
per-turn retention 0.980: 5 turns 0.904, 10 turns 0.817, 20 turns 0.668
```

### 2.3 Instruction following and structured output

- **LFM3-1.7B, Q4_K_M** [AR]: IFStruct 93.8→90.4 and IFBench 74.1→71.7. Q4_0 without QAD: IFStruct 87.2.
- **Qwen3.5-2B, Q4_K_M** (NVIDIA) [IR]: IHEval −4.8, StructEval-T −4.9 and InverseIFEval −3.0, but IFBench +4.3.
  - The positive deltas show the harness noise floor; see §4.
- **ACBench:** structured JSON degrades more than free text [AR].
- **Implication:** structure must come from the grammar, not from the weights, and the remaining IF loss has to be measured on our own format rules.

### 2.4 Long context

**2505.20276 [AR]** (7–72B models only):

- 8-bit costs ≈0.8%.
- 4-bit costs AWQ 1.8%, GPTQ 2.7%, NF4 6.9% on average, and up to **59%** on OneRuler (Llama-70B NF4).
- Non-English drops up to 5× more.
- Effects are model- and method-specific.

**Qwen3.5 under Q4_K_M** (NVIDIA) [IR]:

| Model | RULER-64K | LongMemEval | LongBench v2 |
|---|---|---|---|
| Qwen3.5-2B | 90.65→92.02 | +0.5 | 32.12→28.64 |
| Qwen3.5-4B | 95.15→95.37 | 66.85→76.60 | −1.7 |

- The +9.75 on LongMemEval for the 4B is not plausible as a real gain. It is noise or a harness change.

**ACBench:** needle-in-a-haystack degrades with compression [AR].

**Reading.** Retrieval-style long context survives Q4 on Qwen3.5. Long *reasoning* over context (LongBench v2) loses 2–3.5 points at 2B. Our product uses retrieval plus 2–4k-token prompts, so the risk is moderate. The non-English slice must be tested.

### 2.5 Knowledge

- **Qwen3 W4:** MMLU −2 to −4 at 1.7–4B [AR].
- **Knowledge capacity:** int4 GPTQ drops stored knowledge to about 0.7 bit/param, against about 2 bit/param in full precision (Allen-Zhu, cited in sibling `architecture-capacity.md`) [AR].
- Small models hold little knowledge anyway, and the product relies on retrieval, so this is the least important loss for us.

---

## 3. Calibration: imatrix on in-domain data

**Evidence.**

- **Imatrix vs none:** −10% KLD at Q4_K_M, −17% at Q3_K_M, −25% at Q2_K. Generic calibration-set size (1k–10M tokens) does not matter [AR, llama.cpp scoreboard].
- **Domain matters for GPTQ.** On R1-Distill-1.5B at W3, WikiText2 calibration scores 28.3 and Numina-Math calibration scores 38.1 (+9.8) [AR, 2504.04823 Table 2].
- **It barely matters for other methods:** AWQ +1.8, KVQuant +0.4, FlatQuant +0.2.
  - The llama.cpp imatrix weights the error by activation magnitude, which is closer to AWQ than to GPTQ's Hessian. The expected in-domain gain at Q4/Q5/Q6 is therefore **small, about 0–1 point** [OD, UNVERIFIED for llama.cpp].
- **Calibration data is weaker than QAT.** In the token-inflation study, calibration-data optimisation stayed "strictly below QAT on both axes" [AR, 2606.25519].

**What to calibrate on [OD].**

- 0.5–1M tokens (sibling `training.md` §7.4) rendered with the **exact chat template**. It should contain:
  - system prompt;
  - tool schemas;
  - user turns;
  - `<think>` blocks;
  - tool calls;
  - tool results;
  - final answers.
- Mix:
  - 60% app trajectories (documents, sheets, finance tool calls, multi-turn);
  - 20% general chat/IF;
  - 10% long-context retrieval prompts (8–32k);
  - 10% non-English.
- Keep a **disjoint** held-out set for KLD evaluation.
- Size matters little; coverage of the tool-call token positions matters most.

**Rule.** The imatrix is cheap (minutes of CPU) and never hurts at ≤5 bits. At Q6_K and Q8_0 it is nearly irrelevant. For a **QAD-trained Q4_0** student, quantise *without* an imatrix, or verify bit-exact round-trip with one (§9.2).

---

## 4. Checking the Tau2 drop (Qwen3.5-2B, BF16 61.48 → Q4_K_M 35.85)

**What the card says** (`nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-2GB`, Q4_K_M table, line 174 of the downloaded card, and the BF16 card):

- Reasoning mode for every benchmark except RoleBench, EQ-Bench and RULER.
- The BF16 card deploys with vLLM v0.31.0. The Q4_K_M card deploys with llama.cpp server b11459 `--jinja`.
- The cards do not say which engine produced each column, which Q4_K_M files were used, or whether an imatrix was used [UNVERIFIED].

**Arithmetic: confirmed.**

- 61.48 − 35.85 = −25.63 points, or −41.7% relative.
- The same drop appears in base-models.md line 29.

**Is it noise?** (`calc/nemo.py`, run)

```
Qwen3.5-2B other 20 rows: mean -0.98, sd 4.49  ->  Tau2 z = -5.5
Binomial SE (p=0.61): n=50 6.9 pp; n=114 4.6 pp; n=278 2.9 pp  (difference of two runs: x1.41 -> 4.1 pp at n=278)
```

- The tau2 task counts (airline 50, retail 114, telecom 114) are from memory [UNVERIFIED].
- The harness also produced implausible *gains* of +9.2 (Qwen3.5-2B RoleBench), +9.75 (Qwen3.5-4B LongMemEval) and +10.6 (Gemma4-E4B RoleBench). So per-benchmark run-to-run noise in this harness is about **±10 points**.
- The 2B Tau2 drop (−25.6) is 2.5× that noise floor, so it is unlikely to be noise. The 4B Tau2 drop (−13.3) is only marginally above it.

**Is it explained by single-turn degradation?**

```
extra per-turn failure that explains 61.48 -> 35.85:
  5 turns 10.2% | 10 turns 5.3% | 15 turns 3.5% | 20 turns 2.7%
```

- BFCL-v3 single-turn accuracy fell 65.33→56.41, which is **13.7% relative**. That is larger than the 10.2% needed even at 5 turns.
- So no special mechanism is needed: the measured single-call degradation compounding over a multi-turn conversation is enough [OD].

**Other contributors, which cannot be separated from the card.**

1. **Serving-stack change.** vLLM BF16 vs llama.cpp Q4 differ in chat-template rendering, tool-call parsing and sampler defaults.
   - Against this as the *main* cause: the same Qwen3.5 template family on the 4B shows BFCL unchanged (70.95→70.56).
2. **Thinking-mode token inflation.** Quantised small models write longer CoT (2606.25519: +13% CoT at INT4 for Qwen3-4B). Over a long Tau2 dialogue this pushes against the context and turn budgets.
3. **Harness mismatch with the vendor.** Qwen's self-reported Tau2 for Qwen3.5-2B (thinking) is 48.8, far below NVIDIA's BF16 61.48 (sibling base-models.md).
   - **Never compare across harnesses.**

**Verdict.**

- The drop is **real in direction and probably mostly quantisation**: tool-calling fragility of the 2B under Q4_K_M PTQ, compounded over turns.
- Its **size is uncertain**: single run, mixed serving stack, thinking mode.
- It is the strongest single argument for **not shipping Q4_K_M PTQ for the 2B agent model**. Ship Q6_K/Q5_K_M, or QAD-Q4_0, and re-measure in our own llama.cpp harness (§11).

---

## 5. QAT and QAD: training the model to live on the quantisation grid

### 5.1 The evidence

| Work | What | Result | Label |
|---|---|---|---|
| **LFM3 Tech Report** (2612.00514, Table 28) | QAD of LFM3-1.7B into exact llama.cpp Q4_0 (Q6_K tied embedding, Q8_0 activations) | QAD-Q4_0 80.4 (1.05 GB) vs Q4_K_M 79.2 (1.10 GB), Q4_0 77.9, Q5_K_M 80.9 (1.26 GB), BF16 81.8. Closes 64% of the gap (83% for LFM3-VL-2B) | [AR], measured in llama.cpp |
| LFM3 QAD recipe | Teacher = student init = BF16 checkpoint; STE; forward KL(T‖S) over the full vocabulary on the supervised tokens of the model's own SFT mix | 20B tokens, AdamW, LR 1e-5 → 1e-7 cosine. Omni SFT used 4-bit QAT ramped in over the first 4B tokens | [AR] |
| **MobileLLM-Pro** (2511.06719) | 1B; INT4 group-32 weights, INT8 activations; QAT with self-KD from the FP checkpoint | PTQ (RTN) regression **−17** vs QAT **−0.4** (Table 17); KD adds +2.43; learnable range +4.79 for channel-wise. QAT = 80B tokens (5% of the FP budget). 61.81 → 61.08 | [AR] |
| **Gemma 3** (2503.19786) | QAT of about 5,000 steps using the non-quantised checkpoint's probabilities as targets; per-channel int4, per-block int4 (block 32 = Q4_0) and SFP8 | No quality numbers in the report | [AR] |
| Gemma 4 | Official `qat-q4_0` GGUFs and `-qat-q4_0-unquantized` checkpoints (sibling dive) | Fine-tuning loses QAT unless it is re-run | [AR] |
| **Apple AFM 2025** (2507.13575) | ~3B on-device model at **2 bits/weight** via QAT: learnable scale, Newton-style clip initialisation, balanced set {−1.5, −0.5, 0.5, 1.5}, AdamW, EMA of weights | Plus **LoRA "quality recovery" adapters** trained on the base recipe. No before/after numbers given | [AR] |
| **DiscQuant** in 2606.25519 | QAT/rounding optimisation on Qwen3-4B-Thinking | 68% at 9.5k CoT tokens vs BF16 73% at 8.5k; beats every PTQ on accuracy *and* length; "only Pareto-dominant mitigation" | [AR] |
| **EfficientQAT** (2407.11062) | Block-wise training of all parameters, then end-to-end training of step sizes; 4096 RedPajama samples | 2-bit Llama-2-70B in 41 A100-hours, 69.48 vs 72.41 FP; 7B in 4.8 h; ≈+5 points over uniform PTQ at 2-bit | [AR] |
| **LLM-QAT** (2305.17888) | Data-free QAT: generate data from the model itself, distil the teacher's logits; weights and KV to 4 bits | Larger QAT models beat smaller FP16 models of similar size | [AR] |
| **Nanbeige4.3-3B** official GGUF (sibling dive) | "QAD + online RL-QAT under quantised KV cache" (q5_1/q5_1 for Q4_K_M; q8_0/q5_1 for Q6_K) | The card is internally inconsistent | [AR] |
| **ParetoQ** (2502.02631) | QAT scaling across 1–4 bits | Best split ≈90% FP / 10% QAT training. 3–4-bit QAT saturates at ≈10B tokens, 1.58–2-bit at ≈30B. A 2-bit MobileLLM-1B is +1.8 over a 4-bit 600M while smaller. Learning transition between 2 and 3 bits. Commonsense/Wiki2 only | [AR] |
| **Compute-optimal QAT** (2509.22935, Apple) | 86M–2.2B models | The optimal QAT fraction **grows** with compute (tokens per parameter-byte), contrary to the fixed 10%. A fixed 10% can waste up to 50% of compute. Fusing QAT with the LR cool-down saves compute | [AR] |
| **QAT scaling law** (2505.14302) | 268 runs, 74M–973M, W4A4 | QAT error falls with N, **rises with training tokens D** and with coarser groups. FC2 input activations are the bottleneck; keep them 8-bit | [AR] |
| **BitNet b1.58 2B4T** (2504.12285) | Native ternary, 4T tokens | Avg 54.19 vs Qwen2.5-1.5B 55.23; GSM8K 58.38, MATH-500 43.40, IFEval 53.48; 0.4 GB non-embedding; needs bitnet.cpp kernels. Qwen2.5-1.5B INT4 GPTQ/AWQ: 52.15/51.17 avg (≈−3.6 from PTQ) | [AR] |
| **BitCPM4** (2506.07900) | Ternary QAT from an FP checkpoint, 350B tokens | BitCPM4-1B avg 56.03 vs Qwen3-0.6B 44.93 and BitNet-2B 43.31 (their eval); weak on maths/code at 0.5B; QAT from an FP checkpoint needs about 40% of the tokens to match ternary-from-scratch | [AR] |
| **BitDistill** (2510.13998) | Fine-tune Qwen3 0.6–4B into 1.58-bit *task-specific* models (SubLN, 10B-token continued pretraining, attention distillation) | Matches FP on MNLI/QNLI/SST-2/CNNDM; 10× memory, 2.65× CPU speed. Classification and summarisation only | [AR] |

**What is independently reproduced [IR]:**

- QAT or QAD recovers most of the PTQ gap at 4 bits.
- Self-distillation from the FP checkpoint is the standard target: Gemma 3, MobileLLM-Pro, LFM3, Apple and LLM-QAT all use it.
- These are separate vendors reaching the same conclusion on their own models. No single number has been reproduced by a third party.

**What is not established:**

- QAT gains on **multi-turn tool use** for a hybrid DeltaNet model. Nobody has measured it.
- Whether ternary or 2-bit models keep tool and IF skill. Native low-bit evaluations are on commonsense, GSM8K and classification only.

### 5.2 Why Q4_0 is the right QAT target in llama.cpp [OD]

1. **It can be simulated exactly.** Q4_0 is a block of 32 with one fp16 scale `d = max_signed/−8` and `q = round(x/d) + 8` clamped to [0, 15]. The STE fake-quant can match llama.cpp bit for bit.
   - K-quants use super-blocks with an iterative scale/min search (`make_qkx`), which is harder to mirror exactly.
2. **It has the fastest CPU kernels.** It is repacked to `q4_0_8x8` on AVX2 and `q4_0_4x8`/`4x4` on NEON (§8).
3. **It is the industry choice:** Gemma 3/4 QAT and LFM3 QAD both target Q4_0, so tooling and know-how exist.
4. **It keeps the output head precise.** Keep the tied embedding/output at Q6_K (as LFM3 did) or Q8_0. For Qwen3.5-2B it is 0.51B parameters, **26% of the weights read per token** [OD: 248,320 × 2048 = 0.508B of ≈1.94B text parameters].

### 5.3 QAD cost for us [OD]

`calc/qadcost.py`, run:

- FLOPs per token = (6N for the student's forward and backward + 2N for the teacher's forward) × 1.25 for fake-quant and full-vocabulary KL overhead.
- Effective H100 throughput is 150–300 TFLOPS for a small model; rented H100s at $2.0–3.5/h.

| Model | 0.1B tokens | 1B tokens | 5B tokens | 20B tokens |
|---|---|---|---|---|
| Qwen3.5-2B (N≈1.94B) | 2–4 GPU-h, $4–13 | 18–36 GPU-h, **$36–126** | 90–180 GPU-h, $180–629 | 359–719 GPU-h, **$719–2,515** |
| Qwen3.5-4B (N≈4.33B) | 4–8 GPU-h, $8–28 | 40–80 GPU-h, $80–281 | 200–401 GPU-h, $401–1,403 | 802–1,604 GPU-h, $1,604–5,613 |
| 0.8B inline | 1–2 GPU-h, $1–5 | 7–15 GPU-h, $15–52 | 37–74 GPU-h, $74–259 | 148–296 GPU-h, $296–1,037 |

**Token budget guidance.**

| Source | Tokens | Notes |
|---|---|---|
| EfficientQAT | ~17–34M | Block-AP plus E2E-QP |
| Gemma 3 | "~5k steps" | |
| ParetoQ | ≈10B | saturation at 4 bits |
| LFM3 | 20B | |
| MobileLLM-Pro | 80B | pretraining-stage QAT |

- **Start at 0.5–2B tokens of our own SFT/trajectory mix plus general replay**, measure the KLD and task gap, and scale toward 5–20B only if the gap is still more than 1 point.
- Compute-optimal QAT (2509.22935) says a heavily trained model wants a *larger* QAT share. The 20B end is plausible for Qwen3.5-2B (≈36T tokens).

**Engineering costs [OD]:**

- A fake-quant module for Q4_0 and Q6_K.
- Chunked full-vocabulary KL (248k vocab, about 1 MB of logits per row per model).
- Export and round-trip tests.
- Estimate: 1–2 engineer-weeks the first time.
- **It must be re-run after every SFT/RL release.** Budget it into each training cycle.

### 5.4 Scaling-law context and counter-evidence

**More tokens, more fragility:**

- **2411.17691** [AR] (Pythia, GPTQ) fits ΔqLoss = 0.017 · D^0.5251 / (N^0.2261 · P^5.4967). The fit covers only ≤206B training tokens, so extrapolating to 36T is out of range [OD]. Read literally, it gives:
  - Going from 4 to 5 bits divides the degradation by (5/4)^5.5 ≈ 3.4×; going to 6 bits divides it by ≈9.3×.
  - Doubling N divides it by only 2^0.226 ≈ 1.17×.
  - **Bits matter far more than parameters for PTQ loss.**
- **Scaling Laws for Precision** (2411.04330) [AR]: post-training quantisation degradation grows with pretraining tokens; past a point, more data makes the PTQ'd model *worse*.

**Counter-evidence: 2510.06213 (Oct 2025) [AR].**

- PTQ error spikes when the **learning rate decays**, largely independently of data scale. The earlier "more tokens hurt" results are confounded by the LR schedule.
- Higher LR and **weight averaging (LAWA)** improve PTQ robustness. Averaged OLMo-1B checkpoints are better both in full precision and after quantisation.
- **Actionable:** average the last K checkpoints of SFT/RL (or keep an EMA, as Apple does for QAT) before quantising.
- This dispute is **unresolved**. Either way the practical advice is the same: give a heavily trained small model more bits, or QAT.

---

## 6. The memory-optimal frontier: bigger at fewer bits, or smaller at more bits?

### 6.1 What the literature says

| Source | Finding | Label |
|---|---|---|
| Dettmers & Zettlemoyer, k-bit inference scaling (2212.09720) | 35k experiments, 19M–176B (OPT, BLOOM, Pythia, GPT-2). For fixed total model bits, **4-bit is almost universally optimal**; 3-bit reverses the trend; small blocks (64–128) and float/quantile types help | [IR] (several model families) |
| ParetoQ (2502.02631) | With QAT, 2–3-bit and ternary models join the size-accuracy Pareto frontier and beat 4-bit (commonsense only) | [AR] |
| LLM-QAT (2305.17888) | Larger 4-bit QAT models beat smaller FP16 models | [AR] |
| 2504.04823 | A 3-bit 32B (~14.5 GB) beats a BF16 7B by ~17% on LiveCodeBench | [AR] |
| **ACBench** (2505.19433) — counter | At **1.5–3B**, the BF16 small model beats the quantised larger one at the same bit budget; from about 7B up it reverses | [AR] |
| Compute-optimal QAT (2509.22935) | Its law predicts which QAT bit-width is optimal under a memory constraint | [AR] |

**How to reconcile ACBench [OD].**

- ACBench compares *different* model sizes at PTQ 2–4 bits.
- A 3B at 4 bits sits next to a 1.5B at 8 bits, and small models are hit hardest by PTQ.
- With **QAT**, or with a **large capability gap between sizes** (as in Qwen3.5-2B → 4B), the bigger model wins.

### 6.2 Same-harness evidence for Qwen3.5 [IR + OD]

From the NVIDIA Bolt cards (21 benchmarks, reasoning mode):

```
Qwen3.5-2B BF16 42.77  Q4_K_M 40.62
Qwen3.5-4B BF16 57.75  Q4_K_M 57.94
4B@Q4_K_M minus 2B@BF16 = +15.16 pts ; 4B@Q4_K_M beats 2B@BF16 on 21/21 benchmarks
```

- 2B BF16 (≈3.9 GB) vs 4B Q4_K_M (2.74 GB): the larger, lower-bit model wins **everywhere** while using less memory.
- This is the cleanest frontier datapoint we have for our base family.

### 6.3 Our frontier computation [OD]

**Sizes:**

- Measured unsloth GGUFs:
  - Qwen3.5-2B: Q4_0 1.215, Q4_K_M 1.281, Q5_K_M 1.435, Q6_K 1.575, Q8_0 2.012 GB.
  - Qwen3.5-4B: Q4_K_M 2.741, Q6_K 3.526 GB.
- The other 4B sizes are estimated from Llama-3-8B size ratios. A check against the real file: estimated Q6_K 3.675 vs measured 3.526 (+4%).

**Estimated quality** is BF16 mean × (1 − relative penalty). Two scenarios:

- **"kld":** the §1.3 fit.
- **"pess":** reasoning-heavy, from 2504.04823 for the 1.5B. W4 ≈ −4.9%, W3 GPTQ ≈ −15.5%; IQ3_M is set to −20% and Q2_K to −38%.

```
                 size    est (kld)   est (pess)
2B Q8_0         2.01 GB    42.6        42.6
2B Q6_K         1.57 GB    42.4        42.3
4B Q2_K         1.77 GB    51.3        35.8
4B IQ3_M        2.11 GB    54.5        46.2
4B Q3_K_M       2.24 GB    54.9        48.8
4B IQ4_XS       2.48 GB    56.0        54.6
4B Q4_K_M       2.74 GB    56.2        54.9   (measured 57.9)
```

**Totals** = weights + KV + recurrent state + 0.4 GB buffers. KV per token is 12 KiB (2B) or 32 KiB (4B) at fp16. The q8_0 factor is 34/64; q4_0 is 18/64.

```
             8k [f16/q8/q4]       32k [f16/q8/q4]      128k [f16/q8/q4]
2B Q6_K      2.10/2.05/2.02       2.40/2.21/2.11       3.61/2.85/2.45
2B Q8_0      2.53/2.49/2.46       2.83/2.65/2.55       4.04/3.29/2.88
4B IQ3_M     2.83/2.71/2.64       3.64/3.13/2.86       6.86/4.84/3.77
4B Q4_K_M    3.46/3.33/3.27       4.26/3.76/3.49       7.49/5.47/4.40
4B Q6_K      4.24/4.12/4.05       5.05/4.55/4.28       8.27/6.26/5.18
```

- 4B at Q5_K_M (3.19 GB, estimated) at 32k f16 ≈ 3.19 + 0.05 + 0.4 + 1.07 = **4.71 GB**.

**Decode upper bound** = effective bandwidth ÷ bytes read per token (≈ file size + KV at 4k). For small models with a big vocabulary, the tied output head is read in full on every token, so the file size is a good proxy.

```
                       2B Q4_K_M  2B Q6_K  2B Q8_0  4B IQ3_M  4B Q4_K_M  4B Q6_K
4-core laptop 20 GB/s     15.0      12.3      9.7      8.9       7.0       5.5
Apple M1/M2 ~55 GB/s      41.3      33.8     26.7     24.5      19.1      15.0
6 GB dGPU ~180 GB/s      135.2     110.7     87.3     80.1      62.6      49.2
```

- Measured decode gains are **smaller than these size ratios predict**. In the llama.cpp README (Llama-3.1-8B), Q4_K_M/Q8_0 tg is 1.41× against a size ratio of 1.74×, and Q4_K_M/Q6_K is 1.23× against 1.34×. Dequantisation compute matters [AR].

**Prefill on the worst-case 4-core x86** is compute-bound (sibling base-models.md §8.3):

- 2B: ≈52–86 tok/s.
- 4B: ≈20–34 tok/s, because weight FLOPs per token are 7.4 vs 2.9 GFLOP.
- A 4k-token prompt therefore takes 48–79 s on the 2B and **2.0–3.4 min on the 4B**.

### 6.4 Frontier verdict per tier [OD]

| Tier | Budget for the model | Binding constraint | Frontier choice |
|---|---|---|---|
| 8 GB x86 laptop, CPU only | ≈2.5–3.5 GB (Windows idle 3–4 GB, app 0.3–0.6 GB) | **Prefill compute** and decode bandwidth | **2B at Q6_K/Q5_K_M now, QAD-Q4_0 later.** The 4B at IQ3_M fits (2.8 GB at 8k) and is estimated smarter (46–55 vs 42.6) but prefills 2.5× slower and decodes at 7–9 tok/s. It fails the latency budget |
| 8 GB Apple Silicon | ≈3–4 GB (Metal working set ≈5.3 GB [UNVERIFIED]) | Memory pressure | 2B at Q6_K default. 4B at Q4_K_M (3.5 GB at 8k) only as opt-in |
| 6 GB VRAM GPU | ≈5.0–5.4 GB usable [ESTIMATE] | VRAM for weights plus KV | **4B at Q5_K_M** (4.7 GB at 32k f16), or Q6_K with 16k f16 or 32k q8_0 KV (4.5–4.55 GB), or 4B QAD-Q4_0. GPU prefill is thousands of tok/s, so params beat precision here |
| 16 GB laptop (CPU or iGPU) | ≈6–8 GB | Prefill compute (CPU) | 2B default. 4B at Q4_K_M or QAD-Q4_0 as an opt-in "larger, slower" tier |
| 16 GB+ Apple Silicon | ≈6–8 GB | – | 4B at Q5_K_M/Q6_K or QAD-Q4_0 |

**Do not go below 4 bits with PTQ on any tier.**

- 3-bit only makes sense where memory binds and compute does not. That is nowhere in our tiers once the 4B fits at 4 bits on the GPU and Apple tiers.
- The pessimistic scenario shows a 3-bit 4B could lose 15–20% on reasoning.
- 2-bit (Q2_K) can fall *below* the 2B.

---

## 7. KV-cache quantisation and long context

**llama.cpp facts.**

- K and V cache types are set separately (`-ctk`, `-ctv`): f16, bf16, q8_0, q4_0, q4_1, iq4_nl, q5_0, q5_1.
- **A quantised V cache requires flash attention.** Verified in `llama-context.cpp` (sibling base-models.md §9).
- The KV formats are the same 32-element block formats as the weights, applied along the head dimension. That makes them **per-token** quantisation of K as well as V.
  - **No per-channel K and no pre-RoPE quantisation** [OD from the block layout; UNVERIFIED that no special path exists].

**Evidence.**

| Source | Model | Setting | Result | Label |
|---|---|---|---|---|
| **KIVI** (2402.02750) | Llama-2-13B | 2-bit, group 32. Keys have fixed outlier channels, so K should be per-channel and V per-token | CoQA 66.37 → 52.93 with both per-token, → 2.88 with both per-channel, → 63.53 with K per-channel and V per-token | [AR] |
| | Llama-2-7B / 13B / Mistral-7B | **4-bit per-token K and V**, group 32, asymmetric (closest llama.cpp analogue: q4_1; q4_0 is symmetric) | CoQA/TruthfulQA ≈ unchanged; **GSM8K −1.2 / −1.75 / −1.5** (13.50→12.28, 22.67→20.92, 38.36→36.85) | [AR] |
| **KVQuant** (2401.18079) | LLaMA, Mistral | Per-channel, pre-RoPE K | 3-bit with <0.1 PPL loss | [AR] |
| **KV benchmark** (2407.01527) | | KV quantisation is "reliable across all task categories" vs token dropping | | [AR] |
| 2504.04823 | R1-Distill-1.5B | KV4 / KV3 | KVQuant* −1.4 / −12.3; QuaRot KV4 **−46.6** | [AR] |
| LLM-QAT | | Weights and KV at 4 bits | Workable with QAT | [AR] |
| Nanbeige4.3 | | RL-QAT under a q5_1 KV cache | Shipped | [AR] |

**Our numbers [OD].**

- Qwen3.5-2B has full attention in only 6 of 24 layers, with 2 KV heads × 256 dimensions: **12 KiB/token**.
  - At 32k, f16 KV is 0.40 GB and q8_0 saves only **189 MB**.
  - Not worth any quality risk at ≤32k.
- Qwen3.5-4B: 32 KiB/token; q8_0 saves **503 MB at 32k**. That is worth it on 8 GB machines once tested.
- Hybrid models put all exact retrieval on a few attention layers. Each attention layer's KV error therefore matters more [hypothesis, also raised in base-models.md].

**Rules.**

- **2B:** K = V = f16 up to 32k; q8_0/q8_0 for 32–128k.
- **4B:** f16 up to 16k; q8_0/q8_0 beyond.
- **Never q4_0 K.**
- If we want q8_0 or q5_1 KV by default, include **KV fake-quant in QAD**, as Nanbeige did.

---

## 8. Speed by quant type on AVX2 CPUs, Apple Metal and 6 GB GPUs

**Decode** is bandwidth-bound everywhere (§6.3). Smaller files decode faster, but less than proportionally.

**Prefill** is compute-bound, and the kernel choice matters. From `ggml/src/ggml-cpu/repack.cpp`, `ggml_repack_get_optimal_repack_type` on master [verified]:

| Type | x86 AVX2 | x86 AVX-512 | ARM NEON + dotprod | ARM NEON + i8mm (Apple M2+, Snapdragon X) |
|---|---|---|---|---|
| Q4_0 | **q4_0_8x8** | (AVX2 path) | q4_0_4x4 | q4_0_4x8 |
| Q4_K | **q4_K_8x8** | (AVX2 path) | q4_K_8x4 | q4_K_8x8 |
| IQ4_NL | **iq4_nl_8x8** | | iq4_nl_4x4 | |
| MXFP4 | mxfp4_8x8 | | mxfp4_4x4 | |
| Q5_K | – (not repacked) | – | q5_K_8x4 | q5_K_8x8 |
| Q6_K | – (not repacked) | – | q6_K_8x4 | q6_K_8x8 |
| Q8_0 | – (not repacked) | – | q8_0_4x4 | q8_0_4x8 |
| Q2_K | – | q2_K_8x8 | | |
| Q1_0 | – | – | q1_0_4x4 | q1_0_4x8 |
| IQ4_XS, IQ3_*, IQ2_* | – | – | – | – |

**Implications [OD].**

1. On **x86 laptops** (the worst-case device), Q4_0, Q4_K and IQ4_NL tensors run prefill through interleaved GEMM kernels; Q6_K and Q8_0 do not.
   - A Q6_K file is therefore likely to prefill *slower* than Q4_K_M on AVX2, on top of decoding about 18% slower (training.md: 11.8–12.7 vs 14.3–15.6 tok/s at 20 GB/s).
   - **The prefill gap has not been measured [UNVERIFIED].** Run `llama-bench -p 512,4096 -n 128` on the reference laptop.
   - This is a strong reason to make **QAD-Q4_0** the long-term CPU format.
2. **Avoid IQ types on CPU.** IQ4_XS and the IQ2/IQ3 types are not repacked, and their codebook lookups cost compute [community knowledge, UNVERIFIED here].
   - IQ4_NL is repacked on AVX2 and is a reasonable 4-bit alternative.
3. **Apple Silicon.**
   - Metal has kernels for all types, and decode is bandwidth-bound (≈27–41 tok/s for the 2B at 55 GB/s effective [OD]).
   - Measured datapoint: Gemma-4-E4B QAT Q4_0 on an M4 Pro (Metal) runs pp512 1318.6 and tg128 63.6. CPU-only: pp512 543, tg 65.2 (llama.cpp PR #31356, via sibling dive-2) [AR].
   - On the Apple CPU path (M2+ with i8mm), every main type is repacked.
4. **6 GB GPU (CUDA/Vulkan).**
   - At 2–4B the GPU decodes at 50–135 tok/s for any type [OD]. Quant choice there is about **fitting KV and quality**, not speed.
   - Prefer Q5_K_M/Q6_K for the 4B.
   - Vulkan/iGPU performance by type was not examined [UNVERIFIED].

---

## 9. Compression plan

### 9.1 Per tier

| Tier | Model | v1 ship | v1.1 target (after QAD passes gates) | KV | Size |
|---|---|---|---|---|---|
| Inline (≈0.3–1.5B, e.g. Qwen3.5-0.8B or LFM3-1.7B per the sibling lanes) | fine-tuned inline model | **Q6_K** (Q5_K_M if size-bound) + in-domain imatrix | QAD-Q4_0 only if it matches Q6_K; tiny models are the most fragile | f16 | ≈0.6–1.3 GB |
| Agent default (CPU 8 GB, Apple 8 GB) | Qwen3.5-2B fine-tune | **Q6_K** + in-domain imatrix, `ssm_alpha`/`ssm_beta` at F16, output/embedding Q6_K (default) | **QAD-Q4_0** (Q6_K embedding, F16 gates): ≈1.2 GB, faster decode and prefill | f16 ≤32k, q8_0 beyond | 1.58 → ≈1.2 GB |
| Larger (6 GB GPU) | Qwen3.5-4B fine-tune | **Q5_K_M** (or Q6_K with ≤16k context) | QAD-Q4_0 if VRAM is needed for context | f16 ≤16k, q8_0 beyond | ≈3.2–3.5 GB |
| Larger (16 GB Apple; 16 GB CPU opt-in) | Qwen3.5-4B fine-tune | **Q4_K_M** + imatrix (Apple: Q5_K_M) | QAD-Q4_0 | f16 ≤16k, q8_0 beyond | ≈2.7–3.2 GB |
| Not shipped | – | Any ≤3-bit PTQ; native ternary/binary | – | never q4 K | – |

### 9.2 The QAD step (agent tier, then larger tier)

1. **Finish SFT and RL in BF16.**
2. **Average the last K checkpoints** (LAWA) or keep an EMA (2510.06213, Apple). This is the teacher **T**.
3. **Build the student S = copy(T)** with fake-quant that mirrors llama.cpp exactly:
   - Q4_0 for all linear layers in attention, MLP and DeltaNet projections.
   - Q6_K for the tied embedding/output.
   - F16 for `ssm_alpha`/`ssm_beta` (`ssm_conv1d` is never quantised).
   - Optionally Q8_0 activation simulation, as LFM3 did.
   - STE for gradients.
4. **Loss:** forward KL(T‖S) over the full vocabulary (chunked), on response tokens.
   - Optionally add 0.1–0.25 × cross-entropy on gold tool calls.
   - Add a length-preservation check: the Meta penalty on hesitation markers if CoT inflates.
5. **Data:**
   - Our SFT mix, tool trajectories (including multi-turn) and both think and no-think formats.
   - 10–20% general replay and 10% non-English.
   - 0.5–2B tokens first; scale to 5–20B if the gap is still more than 1 point.
   - Optionally add the LLM-QAT trick: sample data from T itself.
6. **Optimiser:** AdamW, LR 1e-5 → 1e-7 cosine, short warm-up (LFM3), EMA of weights.
7. **Export:**
   - HF → GGUF F16 → `llama-quantize Q4_0 --output-tensor-type q6_k --token-embedding-type q6_k --tensor-type ssm_alpha=f16 --tensor-type ssm_beta=f16`.
   - **No imatrix** unless the round-trip test passes with it.
8. **Round-trip unit test:** the dequantised GGUF tensors must equal the student's fake-quant weights (max |Δ| = 0, or within fp16 rounding). If not, the QAD effort is wasted.
9. **Gates:** §11. Ship only if QAD-Q4_0 ≥ the Q6_K PTQ on every gate.

**Optional later steps.**

- **QAT-aware RL (Nanbeige):** run RL rollouts from the quantised policy so that the reward is optimised for the shipped model.
- **Recovery LoRA (Apple):** a cheaper alternative where full QAD is impractical. It needs runtime LoRA support (llama.cpp `--lora`) and costs some speed.

### 9.3 Calibration data

The imatrix set (§3):

- 0.5–1M tokens, chat-templated.
- 60% app trajectories, 20% general/IF, 10% long-context, 10% non-English.
- Disjoint from the KLD evaluation set.

The QAD data is described in §9.2.

---

## 10. Expected quality retention [OD, with ranges]

Retention is quantised score ÷ BF16 score of the same fine-tuned model, measured in the same llama.cpp runtime.

| Configuration | Single-turn in-app tasks (tool call, IF, extraction) | 10-turn agentic tasks | Basis |
|---|---|---|---|
| 2B Q8_0 | 99.3–100% | 97–99.5% | LFM3 Q8_0 −0.5% |
| **2B Q6_K + imatrix** | **98.5–99.5%** | **93–97%** | between LFM3 Q8_0 and Q5_K_M; KLD fit −1.0%; compounding over 10 turns |
| 2B Q5_K_M + imatrix | 98–99% | 90–96% | LFM3 Q5_K_M −1.1%; fit −1.5% |
| **2B QAD-Q4_0** | **98–99%** | **91–97%** | LFM3 QAD −1.7%; MobileLLM-Pro −0.4 points; DiscQuant |
| 2B Q4_K_M PTQ (not recommended) | 95–97.5% | **60–90%** | LFM3 −3.2%; NVIDIA 2B agentic subset −13.6%; Tau2 −42% |
| 4B Q4_K_M | 98–100% | 82–98% | NVIDIA 4B overall +0.3%, agentic −1.0%, Tau2 −18% |
| 4B Q5_K_M / Q6_K | 99–100% | 94–99% | fit plus the 4B's lower sensitivity |
| Inline 0.8B Q6_K | 97–99% | n/a | small models are most fragile; no direct data at 0.8B [UNVERIFIED] |
| Any model at 3-bit PTQ | 80–95% | 40–85% | 2504.04823, 2606.25519, 2606.00206 |

- Output length (thinking tokens) should stay within +10% at Q6_K/QAD-Q4_0. At Q4 PTQ, expect +5–15%; at 3 bits, +50–280% [AR ranges].
- Grammar keeps structural validity at 100% for all of these. The loss shows up as wrong function choices, wrong arguments, wrong abstentions and longer reasoning.

---

## 11. Evaluation protocol for compressed models

1. **Same runtime, always.**
   - Compare the F16/BF16 GGUF and the quantised GGUF in the **same llama.cpp build**, with the same template, grammar, sampler and seeds.
   - Never compare vLLM BF16 against llama.cpp quantised; that is the Bolt-card confound.
   - Run greedy decoding for single-turn, and 3 seeds at the product's sampling settings for thinking and multi-turn.
2. **Distribution level (cheap; runs on every build).**
   - `llama-perplexity --kl-divergence-base` from the F16 model on **≥200k held-out in-domain tokens** (chat-templated tool traces).
   - Report:
     - mean KLD;
     - 99.9th-percentile KLD;
     - same-top-token %;
     - the **same metrics restricted to tool-name and argument-key token positions and to `<think>`/answer boundaries**.
   - Gates for the agent tier:
     - mean KLD ≤ 0.010 (about Q5_K_M level);
     - same-top ≥ 97%;
     - same-top at tool-name positions ≥ 99.5%.
3. **Task level (paired; nightly).**
   - **Single-call tool exact match** (function plus arguments) under the grammar. Include When2Call-style abstention items.
   - **Multi-turn scenario suite.** Report per-turn success **and** pass^k (k = 3) over complete tasks. Per-turn regressions show up 5–10× larger at task level (§2.2).
   - **IF/format suite** on our own output rules, plus an IFBench-like set.
   - **Long-context retrieval** at 8k and 32k (NIAH plus in-app QA) at the shipped KV type.
   - **Non-English slice**, because quantisation hurts non-English up to 5× more.
   - **Sample sizes** (`calc/samplesize.py`). Paired designs, using McNemar or a paired bootstrap:

     ```
     detect 2 pt: unpaired n=4,610 | paired, 5% discordant n=480 | 10% n=960 | 20% n=1,921
     detect 3 pt: unpaired n=2,049 | paired 213 / 427 / 854
     detect 5 pt: unpaired n=738   | paired 77 / 154 / 307
     ```

     So the nightly suite needs **≈500–1,000 paired items per capability** to resolve 2-point regressions.
4. **Behaviour.**
   - Mean and p95 thinking tokens. Gate: no more than +10% vs F16.
   - Loop/repetition rate.
   - Grammar-fallback or retry rate.
   - Tool calls per task. 2606.25519 saw +4% under INT4.
5. **Hardware.**
   - `llama-bench -p 512,4096 -n 128` and peak RSS, for every candidate, on:
     - a 4-core AVX2 8 GB laptop (Windows and Linux);
     - an 8 GB M1/M2;
     - a 6 GB NVIDIA GPU.
   - Record quality and speed together, so the frontier in §6 is measured rather than derived.
6. **Release gate.**
   - A compressed model ships only if every task metric is within its CI of the F16 model, or within a declared tolerance: 1 point single-turn, 3 points pass^k.
   - It must also pass the KLD and behaviour gates and meet the tier's latency budget.

---

## 12. Ranked technique ledger

Expected gains are for a 1–2B model and are measured against **Q4_K_M PTQ with a generic or no imatrix** (the common default). Points are on a 0–100 benchmark scale unless stated.

| # | Technique | What | Expected gain (range) | Evidence | Cost | Tier |
|---|---|---|---|---|---|---|
| 1 | **QAD into exact llama.cpp Q4_0** | Forward-KL self-distillation from our BF16 fine-tune into a fake-quant student; Q6_K embedding; F16 DeltaNet gates | **+1 to +3 points** single-turn vs Q4_K_M at a smaller size; recovers 60–85% of the PTQ gap; likely +5 to +20 points on long multi-turn tasks via compounding (unmeasured) | Strong (LFM3 measured in llama.cpp; MobileLLM-Pro; DiscQuant; Gemma; Apple; LLM-QAT) | $40–130 per 1B tokens (2B); $0.7–2.5k for 20B; 1–2 engineer-weeks first time; re-run each release | both |
| 2 | **Higher-precision PTQ (Q6_K/Q5_K_M instead of Q4_K_M)** | Spend 12–23% more bytes on the 2B | **+1 to +2.5 points** single-turn; avoids the Tau2-type collapse | Strong (LFM3 ladder; KLD ladder; NVIDIA 2B vs 4B fragility) | +0.15–0.3 GB; −18% decode on CPU; possibly slower AVX2 prefill (Q6_K not repacked) | both |
| 3 | **Bigger model at 4–5 bits where compute allows** | 4B at Q4_K_M/Q5_K_M instead of 2B on GPU and 16 GB Apple tiers | **+10 to +15 points** on general agentic benchmarks (NVIDIA 4B Q4 vs 2B BF16: +15.2; 21/21) | Moderate (one third-party harness; reasoning mode; fine-tuning may narrow the gap) | 2.5× prefill compute; 2× decode bytes; needs ≥5 GB | agent |
| 4 | **Grammar-constrained decoding as quantisation insurance** | Constrain tool calls to schema grammars | Structural validity → 100%; removes format-type collapses (Nemotron StructEval −47; ACBench JSON); 0 points on semantics | Strong for validity, weak for semantics | Already in the plan | both |
| 5 | **Keep KV f16 (q8_0 only when needed); never q4 K** | Runtime flags | Avoids −1 to −12 points (KV4/KV3 on 1.5B reasoning; KIVI GSM8K −1.2 to −1.75 at 4-bit per-token K) | Strong | +0.19 GB (2B) / +0.5 GB (4B) at 32k | both |
| 6 | **Checkpoint averaging or EMA before quantising** | LAWA/EMA over the last SFT/RL checkpoints | +0.2 to +1 point after quantisation (also helps FP) | Moderate (2510.06213; Apple) | ≈0 | both |
| 7 | **In-domain imatrix** | Calibrate on chat-templated app traces | 0 to +1 point at Q4–Q5 (KLD −10% at Q4_K_M vs none); ≈0 at Q6_K; more at ≤3 bits | Moderate (llama.cpp KLD; GPTQ calibration +9.8 at W3); weak for in-domain vs generic in llama.cpp | Minutes of CPU | both |
| 8 | **Length control under quantisation** | Thinking-budget caps; logit penalty on hesitation markers | CoT −12 to −23% where inflated; protects latency more than accuracy | Moderate (2606.00206) | ≈0 | agent |
| 9 | **Mixed-precision overrides for sensitive small tensors** | `--tensor-type` F16 for `ssm_alpha`/`ssm_beta`; Q8_0 for `attn_v` or output if KLD shows outliers; `--target-bpw` search | 0 to +1 point | Weak (by analogy to other hybrid archs in llama.cpp; untested on Qwen3.5) | ≈0 size | both |
| 10 | **Recovery LoRA adapters** (Apple) | Train a LoRA on the quantised frozen base with the base data recipe | +0.5 to +2 points (no public numbers) | Weak–moderate | Small training; runtime LoRA overhead in llama.cpp | agent |
| 11 | **QAT with KV fake-quant / RL-QAT** (Nanbeige) | Include KV quantisation in QAD, or roll out RL from the quantised policy | Enables q8_0/q5_1 KV at ≈0 loss; RL-QAT gain unknown | Weak (one vendor card, inconsistent) | +10–30% QAD cost; RL infra | agent |
| 12 | **3-bit PTQ of a larger model for 8 GB CPU** | 4B at IQ3_M/Q3_K_M | −5 to −20% vs 4B BF16; may still beat 2B Q8_0 in quality, but fails CPU latency | Moderate (KLD; 2504.04823; 2606.25519) | Prefill 2.5× slower | none (rejected) |
| 13 | **Native ternary/binary models** (BitNet, BitCPM4, BitDistill; llama.cpp TQ/PTQ1_0/Q1_0) | Continued pretraining or QAT to 1–2 bits | Memory ÷2.5–4 vs Q4; quality −3 to −10 points vs FP of the same size on general tasks; tool use unknown | Moderate on commonsense; weak on tools and IF | 10–350B tokens ($1k–$50k+); Q1_0 has no AVX2 repack; loses Qwen3.5 base quality | inline (research only, P2) |

---

## 13. Can a 1–2B model beat 20B-class models here?

**Short answer: not through quantisation.** In this dimension the small model is playing defence. Quantisation can only *lose less* intelligence: about 1–2% with Q6_K or QAD-Q4_0, against 3–14% with careless Q4 PTQ. It never adds any.

**Where the small model does win: deployment reality on our hardware.**

- A 20B-class model has about 21B parameters. That holds for dense models and for MoE models such as gpt-oss-20b, whose total parameters must all sit in memory even though only ≈3.6B are active per token [UNVERIFIED parameter counts from memory].
- The bits per weight available on our tiers [OD]:

  ```
  8 GB laptop model budget:     2.5 GB -> 0.95 bits/weight for a 21B model
  6 GB GPU minus ~1 GB KV:      5.0 GB -> 1.90 bits/weight
  16 GB laptop budget:          7.0 GB -> 2.67 bits/weight
  gpt-oss-20b at ~4.25 bpw (MXFP4, assumed): ~11.2 GB
  ```

- At 1.9–2.7 bpw a model is in IQ1_M–IQ2_M territory. On Llama-3-8B that means KLD 0.33–1.39 and PPL ×1.4–4 [AR, llama.cpp scoreboard]. Expect −11% or worse even on easy tasks, and collapse on reasoning (§2.1).
- So **on 8 GB laptops and 6 GB GPUs, a well-quantised 2B (or 4B) beats any 20B-class model you can actually run there**. The 20B either does not fit, or runs at a bit width that destroys it.
- That is a real product advantage, but it is a *hardware-constrained* win, not "more raw intelligence".

**Where it does not.**

- At equal precision, or on a 32 GB machine where gpt-oss-20b runs at its native MXFP4, quantisation offers the small model no advantage.
- The 20B is *already* QAT'd (MXFP4 is its native format, so it loses ≈0 from quantisation), while we pay 1–5%.
- Any "beats 20B" claim on narrow in-app tool tasks has to come from fine-tuning, tools, grammar and Rust-side computation (other dimensions). This dimension's job is to keep that win intact through compression. The benchmark rule in sibling `benchmarks-honesty.md` applies: compare at shipped precision on both sides.

**What to claim.** "Retains ≥98% of its full-precision accuracy at 1.2–1.6 GB" (measured per §11). Not "beats 20B because of quantisation".

---

## 14. Risks

1. **The Qwen3.5-2B tool-calling fragility may persist even at Q6_K** for hybrid-specific reasons, such as quantised DeltaNet gates or a few attention layers carrying all the retrieval. Mitigation: KLD restricted to tool tokens; F16 gates; QAD.
2. **QAD depends on an exact format match.** Any mismatch between the fake-quant and llama.cpp's quantiser (rounding, scale sign convention, Q6_K embedding) silently wastes the training. Mitigation: a bit-exact round-trip unit test.
3. **Vendor QAT is lost when we fine-tune.** Every SFT/RL release must re-run QAD. Budget it per cycle.
4. **The serving-stack confound** in external numbers (Bolt cards) may have over- or under-stated the PTQ damage. Only our own same-runtime measurements count.
5. **AVX2 prefill may be slower for Q6_K than for Q4_K_M** (no repack). If so, the v1 Q6_K choice worsens the slowest path (CPU prefill). Mitigation: measure; fall back to Q5_K_M, or accelerate QAD-Q4_0.
6. **Thinking-mode token inflation** under quantisation silently harms latency even when accuracy holds. Mitigation: the length gate.
7. **Non-English users** may see up to 5× larger drops. Mitigation: a non-English evaluation slice and calibration share.
8. **llama.cpp moves fast:** new quant types, changed recipes (`--target-bpw`), new repack kernels. Re-run the speed and KLD matrix when the vendored llama.cpp in `llama-cpp-2` is bumped.
9. **Scaling-law extrapolations** (QiD laws fitted on ≤206B tokens) are out of range for 36T-token models. Treat them as direction only.

---

## 15. Open questions

1. What is the *actual* Q6_K vs Q4_K_M vs QAD-Q4_0 gap for **our fine-tuned** Qwen3.5-2B on multi-turn in-app tasks, in one llama.cpp harness?
2. How large is the AVX2 prefill penalty for non-repacked types (Q6_K, Q5_K, Q8_0) vs Q4_0/Q4_K on a 4-core laptop?
3. Does keeping `ssm_alpha`/`ssm_beta` (and possibly `attn_gate`) at F16 measurably reduce Qwen3.5 GGUF KLD?
4. How many QAD tokens does a 36T-token 2B need to reach Q6_K parity: 1B, 5B or 20B?
5. Does in-domain imatrix calibration beat generic calibration for llama.cpp K-quants at Q5/Q6, or only at ≤4 bits?
6. Is q8_0 KV lossless on Qwen3.5 hybrids at 32–128k, given that so few layers carry attention?
7. Which 2026 native 1–2-bit GGUF models are behind llama.cpp's `prism.hadamard.*` and `Q1_0`/`Q2_0` additions, and how do they score on tool use? (Not identifiable here without search.)
8. Would RL-QAT (rollouts from the quantised policy) beat QAD-after-RL for multi-turn tool tasks?

---

## 16. Sources

**Primary papers (read in this session unless noted):**

1. Liu et al., *Quantization Hurts Reasoning? An Empirical Study on Quantized Reasoning Models*, arXiv:2504.04823 (2025). https://arxiv.org/abs/2504.04823
2. Zheng et al., *An Empirical Study of Qwen3 Quantization*, arXiv:2505.02214 (2025). https://arxiv.org/abs/2505.02214
3. *Can Compressed LLMs Truly Act? An Empirical Evaluation of Agentic Capabilities in LLM Compression* (ACBench), arXiv:2505.19433 (2025). https://arxiv.org/abs/2505.19433
4. *Does quantization affect models' performance on long-context tasks?*, arXiv:2505.20276 (2025). https://arxiv.org/abs/2505.20276
5. Ouyang et al., *Low-Bit Quantization Favors Undertrained LLMs*, arXiv:2411.17691 (2024). https://arxiv.org/abs/2411.17691
6. Kumar et al., *Scaling Laws for Precision*, arXiv:2411.04330 (2024). https://arxiv.org/abs/2411.04330
7. *Training dynamics impact post-training quantization robustness*, arXiv:2510.06213 (2025). https://arxiv.org/abs/2510.06213 — counter-evidence
8. *Quantization Inflates Reasoning: Token Inflation as a Hidden Cost of Low-Bit Reasoning Models*, arXiv:2606.25519 (2026). https://arxiv.org/abs/2606.25519
9. *Quantized Reasoning Models Think They Need to Think Longer, but They Do Not*, arXiv:2606.00206 (2026). https://arxiv.org/abs/2606.00206
10. Liu et al., *ParetoQ: Improving Scaling Laws in Extremely Low-bit LLM Quantization*, arXiv:2502.02631 (2025). https://arxiv.org/abs/2502.02631
11. Ma et al., *BitNet b1.58 2B4T Technical Report*, arXiv:2504.12285 (2025). https://arxiv.org/abs/2504.12285
12. Wu et al., *BitNet Distillation*, arXiv:2510.13998 (2025). https://arxiv.org/abs/2510.13998
13. MiniCPM team, *MiniCPM4* (BitCPM4 section), arXiv:2506.07900 (2025). https://arxiv.org/abs/2506.07900 — read from a sibling lane's download
14. Gemma Team, *Gemma 3 Technical Report*, arXiv:2503.19786 (2025). https://arxiv.org/abs/2503.19786
15. Liquid AI, *LFM3 Technical Report*, arXiv:2612.00514 (Nov 2026), Table 28 and QAD section. https://arxiv.org/abs/2612.00514
16. Meta, *MobileLLM-Pro Technical Report*, arXiv:2511.06719 (2025). https://arxiv.org/abs/2511.06719
17. Apple, *Apple Intelligence Foundation Language Models (Tech Report 2025)*, arXiv:2507.13575. https://arxiv.org/abs/2507.13575
18. Chen et al., *EfficientQAT*, arXiv:2407.11062 (2024). https://arxiv.org/abs/2407.11062
19. Liu et al., *LLM-QAT: Data-Free Quantization Aware Training for LLMs*, arXiv:2305.17888 (2023). https://arxiv.org/abs/2305.17888
20. Chen et al., *Scaling Law for Quantization-Aware Training*, arXiv:2505.14302 (2025). https://arxiv.org/abs/2505.14302
21. *Compute-Optimal Quantization-Aware Training* (Apple), arXiv:2509.22935 (2025). https://arxiv.org/abs/2509.22935
22. Dettmers & Zettlemoyer, *The case for 4-bit precision: k-bit Inference Scaling Laws*, arXiv:2212.09720 (2022). https://arxiv.org/abs/2212.09720
23. Kurtić et al., *"Give Me BF16 or Give Me Death"? Accuracy-Performance Trade-Offs in LLM Quantization*, arXiv:2411.02355 (v4, 2026). https://arxiv.org/abs/2411.02355
24. Liu et al., *KIVI: A Tuning-Free Asymmetric 2bit Quantization for KV Cache*, arXiv:2402.02750 (2024). https://arxiv.org/abs/2402.02750
25. Hooper et al., *KVQuant*, arXiv:2401.18079 (2024). https://arxiv.org/abs/2401.18079
26. Yuan et al., *KV Cache Compression, But What Must We Give in Return?*, arXiv:2407.01527 (2024). https://arxiv.org/abs/2407.01527
27. Chee et al., *DiscQuant* (2025) — **not read directly**; results taken from source 8.
28. Tadimeti & Maltsev, QAD workshop paper (NeurIPS 2026 workshop, OpenReview Lc5ByfbARS) — **not read** (OpenReview blocked); recipe taken from source 15.

**Primary data and code:**

29. NVIDIA, model cards `nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16`, `…-Bolt-E2B-2GB` (Q4_K_M table) and `…-Bolt-E4B-4GB` (Hugging Face). BF16 vs Q4_K_M for Qwen3.5-2B/4B, Gemma-4-E2B/E4B and Nemotron-3-Nano-4B.
30. llama.cpp `src/llama-quant.cpp`, `src/llama-arch.cpp`, `ggml/src/ggml-cpu/repack.cpp` and `ggml/src/ggml-common.h` (master, fetched 2026-12-15). https://github.com/ggml-org/llama.cpp
31. llama.cpp `tools/quantize/README.md` (bpw table, PTQ1_0, `--target-bpw`) and `tools/perplexity/README.md` (Llama-3-8B KLD scoreboard; Llama-2 vs Llama-3 comparison).
32. Gemma 4 official QAT q4_0 GGUFs and llama.cpp PR #31356 speed datapoint — via sibling `models2026/dive-2-google_gemma-4-E4B-it.md`.
33. Nanbeige4.3-3B official GGUF card (QAD + RL-QAT under quantised KV) — via sibling `models2026/dive-6-Nanbeige_Nanbeige4.3-3B.md`.

**Sibling research used (not primary):**

- `research/base-models.md`:
  - §6.1 (NVIDIA tables);
  - §7.2 (GGUF sizes);
  - §8 (CPU prefill estimate);
  - §9 (KV sizes; quantised V needs flash attention).
- `research/training.md`:
  - §7.4 (Q6_K default, imatrix size);
  - fact-check (bartowski sizes, CPU decode estimate).
- `research/intel/architecture-capacity.md` (knowledge-capacity figure).
- `research/intel/benchmarks-honesty.md` (compare at shipped precision).

**Scripts** (all run with `nice -n 19 python3 -I`; directory `work-quantization-intelligence/calc/`):

- `nemo.py`: Bolt deltas, Tau2 noise and compounding.
- `frontier.py`: KLD→score fit, sizes, totals, decode bounds, frontier.
- `qadcost.py`: QAD GPU cost.
- `samplesize.py`: evaluation sample sizes and multi-turn compounding.

---

## Fact-check

*Independent check, 2026-12-15, by a sceptical reviewer.*

- **What was re-read.** Every claim below was checked against its primary source: arXiv HTML full text, the Hugging Face model cards and `config.json` files, llama.cpp master source fetched 2026-12-15, and the tau2-bench README and task files.
- **What was re-run.** Every number this file computes (`calc/*.py`, plus `fc/scripts/recheck.py`).
- **What was not done.** Nothing was measured on hardware: this container has no GPU, and no model weights were downloaded.

Labels: [AR] the authors report it; [IR] a second party independently reproduced it; [OD] our own derivation; [FC] re-checked in this fact-check.

### FC.0 Bottom line

**The transcription is mostly right.** Most numbers match their sources exactly. I found four outright errors:
- a sign error: INT4 AWQ is **+0.7**, not −0.7;
- a wrong file size: the gpt-oss-20b GGUF is **12.11 GB**, not about 11.2 GB;
- a wrong attribution in llama.cpp source: `ssm_beta`/`ssm_f_a` are kept unquantised for **RAON1_MINI and GLM5_NEXT**, not inkling2;
- a mislabelled statistic: the sample sizes in §11 give roughly 50% power, not detection at the usual 80%.

**The bigger problems are interpretive:**
1. **The Tau2 collapse is not "explained by BFCL compounding".**
   - The same compounding model mispredicts the other six models in the same harness (FC.3).
   - The two families with large unexplained Tau2 drops are the two hybrid recurrent ones: Qwen3.5 (Gated DeltaNet) and Nemotron-H (Mamba).
2. **"Small models are fragile to KV4" rests on an artefact.** The −46.6 comes from QuaRot, and the source paper attributes that collapse to QKV-bias outliers in Qwen2.5.
3. **The QAD evidence is moderate, not strong.**
   - It rests on one vendor and one run on four benchmarks.
   - The measured gain is +1.2 points over Q4_K_M.
   - Against Q4_K_M, QAD recovers **46%** of the gap, not 60–85%.
4. **"Beats any 20B you can run on a 6 GB GPU" ignores MoE expert offload.**
5. **"Q8_0 prefill is slow on x86 because it is not repacked" ignores llamafile's tinyBLAS GEMM, which covers Q8_0.**

**On "beats 20B".** Nothing in this file shows a 1–2B model beating a 20B model on raw intelligence. §13 already says so, and that framing should stay.

### FC.1 Verdicts on the load-bearing claims

| # | Claim (section) | Verdict | Primary source | Correction or note |
|---|---|---|---|---|
| 1 | LFM3-1.7B ladder: BF16 81.8, Q8_0 81.4, Q5_K_M 80.9, Q4_K_M 79.2, Q4_0 77.9, QAD-Q4_0 80.4; recipe as in §5 (§0.4, §1.3, §5) | **Confirmed** [AR] | 2612.00514, Table 28 and the QAD section | Settings: thinking on, T=0.6, 32k context, llama.cpp on AMD MI325X. Score = mean of GPQA-D, IFBench, IFStruct and MATH-500. Single run, no CIs. GPQA-D alone has n=198 (SE ≈3.5 pp at p=0.6), so the 0.5–1.2 point gaps between adjacent rungs are not resolved. No independent reproduction. Recipe confirmed: teacher = student init = BF16; Q4_0 on every linear layer incl. attention gates; Q6_K tied embedding; Q8_0 activations; STE; forward KL over the full vocabulary on the SFT mix; 20B tokens; AdamW 1e-5→1e-7 cosine |
| 2 | "QAD closes 64% of the Q4_0 gap (83% for LFM3-VL-2B)" (§0.4) | **Confirmed, context missing** | 2612.00514, Table 28 | Against Q4_0: 2.5/3.9 = 64%. Against **Q4_K_M**, our real alternative: (80.4−79.2)/(81.8−79.2) = 1.2/2.6 = **46%**. QAD-Q4_0 is still below Q5_K_M (80.4 vs 80.9), at 0.21 GB smaller. The VL row's BF16 baseline is marked "(vLLM)", so that row is not a same-runtime comparison |
| 3 | QAD "+1 to +3 points single-turn vs Q4_K_M … likely +5 to +20 on long multi-turn" (§12 row 1) | **Corrected** | 2612.00514, Table 28 | One measurement exists: **+1.2**, single run, within noise. The +3 end and the whole +5 to +20 multi-turn range are unmeasured [OD] |
| 4 | QAD evidence graded "Strong"; "QAT/QAD is the one technique that wins on both accuracy and length [IR across vendors]" (§0.4, §12) | **Corrected** | Rows 1–3, 5, 8; 2503.19786; 2507.13575 | The evidence is: one vendor's single run (LFM3); one base-model study (MobileLLM-Pro); one INT3 result (DiscQuant, row 8); and two recipes with no before/after numbers (Gemma 3, Apple). This is several vendors reporting their own results, not [IR]. Grade it **moderate** |
| 5 | MobileLLM-Pro: PTQ −17 vs QAT −0.4; KD +2.43; learnable range +4.79; QAT 80B tokens ≈5% of the FP budget; 61.81→61.08 (§5) | **Confirmed, internally inconsistent** [AR] | 2511.06719, Tables 5, 15, 16, 17 | Table 5 gives −0.73 (61.81→61.08); Table 17 gives −0.4. The file quotes both without noting the mismatch. These are base-model pretraining benchmarks: no tool use, no IF. Scheme: INT4 g32 weights, INT8 activations, 8-bit KV |
| 6 | Qwen3-4B-Thinking-2507 INT4: RTN −11.3 (AIME25 76.7→50.0), GPTQ −0.9, **AWQ −0.7** (§2.1) | **Refuted for AWQ**; rest confirmed [AR] | 2606.25519 v2 (29 Jun 2026), main results table | INT4 AWQ is **+0.7** (72.5→73.2). Settings: g128, greedy, vLLM, single run, **n=100 per benchmark (AIME25 n=30)**. At that n, ±1-point deltas are noise (SE ≈4.6 pp at p=0.7). RTN at g128 is coarser than llama.cpp Q4_0 (g32), so −11.3 overstates what Q4_0 RTN would lose |
| 7 | INT3 AWQ −26.8 with +276% CoT; INT3 GPTQ −5.4; BFCLv4 multi-turn 52.12 → 50.88 (INT4) → 31.38 (INT3) (§2) | **Confirmed** [AR] | 2606.25519 | At INT4 on BFCL multi-turn, CoT grows 6,556→7,425 tokens (+13.3%) and tool calls 7.56→7.85. Qwen3-30B-A3B: 55.88 / 54.12 / 47.25 |
| 8 | DiscQuant: 68% at 9.5k tokens vs BF16 73% at 8.5k; "only Pareto-dominant mitigation" (§5) | **Corrected** | 2606.25519, §5 / Fig. 5 | These numbers are from the **INT3 GPTQ** setting, not INT4. DiscQuant (Chee et al. 2025) is a rounding/calibration optimisation that the paper groups under QAT. It still sits strictly below BF16 on both accuracy and length; it dominates the other *mitigations*, not BF16. The file never read DiscQuant itself (its source 27) |
| 9 | 1.5B model at W3 AWQ: MATH-500 85.6→47.0; CoT 5.2K→23.4K; overthinking errors 19→139 (§2.1) | **Confirmed** [AR] | 2606.00206 (29 May 2026) | Overthinking errors are 52% of 265 errors at W3 vs 26% of 72 at BF16. High-KL tokens are hesitation markers (Spearman 0.92 with entropy). A 50-token logit penalty cuts CoT 12–23% across 5 models (1.5–32B), 3 methods and 5 benchmarks |
| 10 | R1-Distill-Qwen-1.5B (avg 49.0): W4 AWQ −2.1, GPTQ −2.4; W3 AWQ −18.6, GPTQ −7.6; KV4 KVQuant* −1.4; KV3 −12.3; QuaRot KV4 −46.6 (§2.1) | **Confirmed** [AR] | 2504.04823, Tables 1–2 | Calibration domain matters most for W3 GPTQ: WikiText 28.3 → NuminaMath 38.1 (+9.8); AWQ +1.8; KVQuant +0.4 |
| 11 | "Small models are fragile to KV4: −1.4 to −46.6 depending on method"; per-token 4-bit K "costs about 1.2–1.8 GSM8K points" (§0.7, §12 row 5) | **Corrected** (overclaim) | 2504.04823, KV discussion; 2402.02750; Qwen3.5 `config.json` | The authors attribute the QuaRot collapse to "huge outliers over biases in the key and value layers" of Qwen2.5-1.5B/7B. That is a method × model artefact. Qwen3 and Qwen3.5 attention has no QKV bias [FC]. The robust number is KVQuant* −1.4. KIVI's 4-bit per-token GSM8K drops (−1.22, −1.75, −1.51) are within ≈1–1.5 binomial SE, and its 4-bit per-token CoQA is unchanged (66.37 → 66.48–66.73). Keeping f16 KV on the 2B is still right, but because it costs only 0.19 GB, not because KV4 has been shown to be harmful |
| 12 | NVIDIA Bolt cards: Qwen3.5-2B BF16→Q4_K_M overall −5.0%, agentic −13.6%, Tau2 61.48→35.85; 4B agentic −1.0%, Tau2 75.06→61.74; labelled [IR] (§0.2, §4) | **Arithmetic confirmed; label corrected** | HF cards: Bolt-E2B/E4B, BF16 and Q4 | Re-run: overall 42.77→40.62 (−5.0%); agentic 40.91→35.33 (−13.6%); agentic without Tau2 38.63→35.27 (−8.7%); 4B 54.37→53.82 (−1.0%). Tau2 z = −5.49 (population SD) or −5.35 (sample SD) against the other 20 deltas. The Qwen3.5 rows are a **competitor's single run**. Neither card says which engine or sampling produced each column: the BF16 card deploys with vLLM v0.31.0, the Q4 card with llama.cpp b11459, and the recommended temperature is 1.0. Label: [AR, third party], not [IR] |
| 13 | "Consistent with the BFCL −13.7% compounding over ~5 turns … no special mechanism is needed" (§0.3, §4) | **Refuted** as an explanation | Same cards, all 7 models (FC.3) | The model fits Qwen3.5-2B only if T≈3.7 turns is chosen after the fact. On the other models it misses in both directions. Qwen3.5-4B: BFCL −0.5% predicts Tau2 −2.7%; observed −17.7%. Nemotron3-Nano-4B: −15.5% predicted, −49.0% observed. Gemma4-E4B: −9.8% predicted, +0.6% observed |
| 14 | Qwen3.5-4B at Q4_K_M beats Qwen3.5-2B at BF16 on 21/21 benchmarks (+15.2) (§0.6, §12 row 3) | **Confirmed** [FC] | Same cards; `calc/frontier.py` | Mean +15.16 points. Same single-run caveat as row 12. The 4B also loses 17.7% on Tau2 at Q4 |
| 15 | tau2 task counts 50 / 114 / 114 [UNVERIFIED] (§4) | **Confirmed, with a caveat** | tau2-bench README; `data/tau2/domains/*/tasks.json` (main, fetched 2026-12-15) | 50 airline / 114 retail / 114 telecom is the official leaderboard frame, per the README. The full telecom `tasks.json` holds **2,285** tasks. NVIDIA does not say which set or how many trials it ran, so the "≈6 binomial SE" argument (n=278) is an assumption |
| 16 | llama.cpp KLD scoreboard on Llama-3-8B: q8_0 0.001355, q6_K 0.005452, q5_K_M 0.010762, q4_K_M 0.028152 (imatrix) / 0.031273 (none), q4_0 0.071940, q2_K 0.332223, iq2_M 0.325989, iq1_M 1.393084 (§1) | **Confirmed exactly** [AR] | `tools/perplexity/README.md` (master) | Measured on CUDA (RTX 4090). Llama-2-7B vs Llama-3-8B at q4_K_M: 0.031273 / 0.012686 = **2.47×** KLD; same-top 94.665% vs 91.901%. Also confirmed: "no consistent improvement from more Wikitext tokens" |
| 17 | KLD→score exchange rate `delta = 17.54·KLD^0.590`, R² = 0.962; used to predict "−11% or worse" at Q2/IQ2 (§1.3, §13) | **Arithmetic confirmed; use corrected** | `calc/frontier.py` | The fit regresses **LFM3-1.7B** score drops on **Llama-3-8B** KLDs: two different models, 4 points, 2 parameters, 2 degrees of freedom. Inside the fitted range (KLD 0.0014–0.072) it is illustrative. Extrapolating to KLD 0.33 (4.6× beyond the largest fitted point) is not supported |
| 18 | On AVX2, only Q4_0, Q4_K, IQ4_NL and MXFP4 are repacked; Q5_K, Q6_K and Q8_0 are not; hence Q6_K/Q8_0 prefill may be slower (§0, §8, §14 risk 5) | **Confirmed; implication corrected** | `ggml/src/ggml-cpu/repack.cpp` (`ggml_repack_get_optimal_repack_type`); `ggml/src/ggml-cpu/llamafile/sgemm.cpp`; `CMakeLists.txt` | The repack table is right (Q2_K is repacked only with AVX-512). But llamafile's tinyBLAS provides AVX/AVX2 GEMM for **Q8_0, Q4_0, Q5_0 and IQ4_NL** (not K-quants). So Q8_0 prefill on x86 likely has a fast path; Q5_K and Q6_K have neither. `GGML_LLAMAFILE` defaults to ON in a top-level llama.cpp build but OFF when ggml is built on its own. Check how the Rust binding (`llama-cpp-sys-2`) builds it |
| 19 | llama-quant.cpp: `qwen35` has no special rule; "`raon1_mini`, `inkling2` keep `ssm_beta`/`ssm_f_a` unquantised"; `ssm_conv1d` is never quantised (§1) | **Partly refuted** | `src/llama-quant.cpp`, `src/llama-arch.cpp` (master, 2026-12-15) | Correct: there is no qwen35 rule; `ssm_conv1d` is never quantised; `blk.%d.ssm_alpha` is a real tensor name, so `--tensor-type ssm_alpha=f16` is addressable. Wrong: the `ssm_beta`/`ssm_f_a` exclusions belong to **RAON1_MINI and GLM5_NEXT**. inkling2 excludes conv, clip, res_query, rel_bias and loop tensors. The F16-gates recommendation is still an untested analogy |
| 20 | Decode: Q4_K_M/Q8_0 tg 1.41× against a size ratio of 1.74×; Q4_K_M/Q6_K 1.23× against 1.34×; "dequantisation compute matters" (§8) | **Arithmetic confirmed; applicability corrected** | `tools/quantize/README.md` (Llama-3.1-8B table) | 71.93/50.93 = 1.412; 7.95/4.58 = 1.736; 71.93/58.67 = 1.226; 6.14/4.58 = 1.341. The README names no hardware, but prompt processing at 780–920 t/s for an 8B, with F16 the fastest, means a GPU. This is not evidence about CPU decode |
| 21 | Precision law ΔqLoss = 0.017·D^0.5251 / (N^0.2261·P^5.4967); heavily trained models are more fragile (§1, §6) | **Confirmed** [AR]; **disputed** | 2411.17691 (Fig. 6; Fig. 10 for Llama/Qwen); 2510.06213 | Fitted on GPTQ-quantised Pythia checkpoints, capped at 98k steps (≈206B tokens) to avoid a second epoch. 2510.06213 attributes most of the token effect to the LR decay schedule ("largely independent of training data scale"). Present it as disputed, not settled |
| 22 | PTQ error spikes when the LR decays; LAWA / weight averaging improves robustness (§6, §12 row 6) | **Confirmed** [AR] | 2510.06213 | Evidence comes from pretraining runs (OLMo, OLMo2, SmolLM3, Apertus and others). Extending it to the end of SFT/RL schedules is [OD] |
| 23 | gpt-oss-20b: 21B total / 3.6B active; "~11.2 GB at ~4.25 bpw (MXFP4, assumed)" [UNVERIFIED] (§13) | **Parameter counts confirmed; size corrected** | HF `openai/gpt-oss-20b` card; `ggml-org/gpt-oss-20b-GGUF` file listing | The MXFP4 GGUF is **12.11 GB**, ≈4.6 bpw effective over 20.9B parameters, because attention, router and embeddings are not MXFP4. The MoE weights are post-trained in MXFP4, every vendor eval is at MXFP4, and it "runs within 16GB" |
| 24 | "On 8 GB laptops and 6 GB GPUs, a well-quantised 2B (or 4B) beats any 20B-class model you can actually run there" (§13) | **Corrected** (overclaim) | §13 arithmetic; llama.cpp `common/arg.cpp` (`--cpu-moe`, `--n-cpu-moe`, `-ot`) | True for the 8 GB laptop: the budget there is 0.95 bpw for a 21B model. False as stated for a 6 GB GPU with ≥16 GB system RAM: llama.cpp can keep gpt-oss-20b's expert tensors in system RAM and run it at native MXFP4 (3.6B active per token). What rules the 20B out is **our product memory budget**, not the hardware. Wording should say "within the memory we allot to AI", and offloaded gpt-oss-20b should be benchmarked as the honest comparator |
| 25 | Sample sizes: "detect 2 pt: unpaired n=4,610; paired, 5% discordant n=480 …"; "≈500–1,000 paired items per capability" (§11) | **Corrected** | `calc/samplesize.py`; standard McNemar power | These n make the **95% CI half-width** equal the effect, which is ≈50% power. For 80% power multiply by ((1.96+0.84)/1.96)² ≈ 2.04. For a 2-point effect, paired at 5/10/20% discordance: ≈980 / 1,960 / 3,920; unpaired ≈9,400 |
| 26 | Qwen3.5-2B KV is 12 KiB/token; q8_0 saves ≈189 MB at 32k; 4B is 32 KiB/token, saving ≈0.5 GB (§0.7, §7) | **Confirmed** [FC] | HF `config.json` for Qwen3.5-2B and -4B | Arithmetic in FC.4 |
| 27 | QAD cost $40–130 per 1B tokens and $0.7–2.5k per 20B tokens (§0.5); the 4B prefills 2.5× slower, at ≈20–34 tok/s (§0.6) | **Unverifiable** | `calc/qadcost.py`; sibling `base-models.md` | The cost arithmetic reproduces, but the H100 price and MFU are assumptions, and nobody has measured fake-quant throughput on a Gated-DeltaNet hybrid. The prefill figure was not measured here, and the tinyBLAS finding (row 18) may reorder the formats |

**Also confirmed** [AR], lower weight:

- **ParetoQ** (2502.02631). About 90% full-precision / 10% QAT is the best split. QAT saturates at 10B tokens for 3–4 bit and 30B for ≤2 bit. A 2-bit 1B model beats a 4-bit 600M model by +1.8.
  - Caveats: measured on MobileLLM-125M with a 100B-token budget, and evaluated only on commonsense reasoning and Wiki2.
- **Compute-optimal QAT** (2509.22935, 86M–2.2B models). The optimal QAT fraction grows with tokens per parameter-byte. A fixed 10% split wastes up to ≈50% of compute. QAT can be fused with the LR cool-down.
- **BitNet b1.58 2B4T** (2504.12285).
  - Table 1: average 54.19, against 55.23 for Qwen2.5-1.5B.
  - Table 2: BitNet 55.01, against Qwen2.5-1.5B at bf16 55.72, GPTQ-int4 52.15 and AWQ 51.17.
- **Gemma 3 QAT** (2503.19786 §2.3, Table 3). About 5,000 steps, with the non-quantised checkpoint's probabilities as targets. Formats: per-channel int4, per-block int4 ("blocks=32") and SFP8. No quality numbers are reported.
- **k-bit inference scaling** (2212.09720). More than 35k experiments, 19M–176B parameters; 4-bit is "almost universally optimal".
  - Caveat: these are zero-shot PTQ results on 2022 base models (OPT, Pythia, BLOOM, GPT-2). For an overtrained modern 2B the optimum may sit higher (row 21).
- **ACBench** (2505.19433). 4-bit costs 1–3% on workflow and tool use and 10–15% on real-world tasks. JSON output degrades more than string output. Qwen2.5-3B loses up to 50% on ALFWorld/Lumos.
  - Caveat: the authors say their same-bit-budget comparison (Fig. 7) "cannot perfectly control" for confounds.
- **Long-context quantisation** (2505.20276). Loss: FP8 0.2%, GPTQ-int8 0.8%, AWQ 1.8%, GPTQ-int4 2.7%, NF4 6.9%. Non-English drops are up to 5× larger.
  - Caveat: all models are 7–72B; none is ≤4B.
- **Apple AFM** (2507.13575 v3). Recipe:
  - 2-bit QAT with a learnable scale and a balanced level set {−1.5, −0.5, 0.5, 1.5};
  - EMA, weight decay 0, 4-bit embeddings, 8-bit KV;
  - LoRA adapters to recover quality.
  - No before/after numbers.
- **Qwen3 PTQ study** (2505.02214, Table 4: g128, post-trained models, 5-shot MMLU). Every value in §2.1 matches.
  - "Less redundancy" is the authors' hypothesis.
  - The 1.7B at W3 AWQ scores MMLU 26.7, which is about chance.

### FC.2 Corrections to make in the body (this section only lists them; the body is not edited)

1. **§2.1, 2606.25519 row:** "INT4 AWQ −0.7" should read **"+0.7 (72.5→73.2); n=100 per benchmark"**.
2. **§0.4 and §12 row 1:** add "**46% of the Q4_K_M gap; +1.2 points measured once; still below Q5_K_M**". Replace "+1 to +3", and drop "+5 to +20 multi-turn" or mark it [UNMEASURED]. Evidence: Strong → **Moderate**.
3. **§0.3 and §4:** remove "no special mechanism is needed". Replace with: "BFCL compounding does not predict Tau2 across the seven models in this harness. The large unexplained drops are in the hybrid recurrent families. The cause (quantised recurrent layers, the engine change, or multi-turn state handling) is open."
4. **§0.7 and §12 row 5:** drop "small models are fragile to KV4". Keep f16 KV on cost grounds. Cite KVQuant* −1.4 and note that the QuaRot −46.6 is a Qwen2.5 bias artefact.
5. **§1:** replace "`inkling2`" with "`glm5_next`". inkling2's exclusions are conv / clip / res_query / rel_bias / loop.
6. **§8 and §14 risk 5:** add that llamafile tinyBLAS gives Q8_0, Q4_0 and IQ4_NL an AVX2 GEMM path. Add Q8_0 to the CPU prefill benchmark, and check `GGML_LLAMAFILE` in the Rust binding's build.
7. **§8:** the Llama-3.1-8B speed table is from a GPU. Do not use its decode ratios for CPU.
8. **§13:** change the gpt-oss-20b size to **12.11 GB** (it is no longer [UNVERIFIED]). Change "6 GB GPUs" to "within our AI memory budget" and mention expert offload.
9. **§1.3 and §13:** mark the KLD fit as cross-model with 2 degrees of freedom. Do not extrapolate it to Q2/IQ2.
10. **§11:** relabel the sample sizes as "95% CI half-width ≈ effect (≈50% power)" and add the 80%-power column (×2.04).
11. **§5 MobileLLM-Pro row:** note that Table 5 (−0.73) and Table 17 (−0.4) disagree.
12. **§5 DiscQuant row:** the numbers are from the **INT3 GPTQ** setting, and the result is still below BF16 on both axes.
13. **§0.2 and §4:** relabel the Qwen3.5 Bolt rows from [IR] to "[AR, third party, single run]".
14. **§4:** the tau2 counts are confirmed for the leaderboard frame. The full telecom set has 2,285 tasks.

### FC.3 Tau2 vs BFCL across all seven models in the same harness [FC]

The Tau2 change predicted by compounding is (1 + BFCL relative change)^5, using the file's own "≈5 turns".

| Model (BF16 → Q4 card) | Architecture | BFCL rel. change | Tau2 rel. change | Predicted by BFCL^5 | Gap (observed − predicted) |
|---|---|---|---|---|---|
| Bolt-E2B | Gemma-4-E2B transformer (5B total, 2B effective) | −0.7% | +5.0% | −3.4% | +8.4 |
| Gemma4-E2B | transformer | −1.0% | −8.5% | −4.8% | −3.7 |
| **Qwen3.5-2B** | **Gated-DeltaNet hybrid** | −13.7% | **−41.7%** | −52.0% | +10.3 |
| Bolt-E4B | Gemma-4-E4B transformer (8B total, 4B effective) | −1.8% | −5.0% | −8.5% | +3.5 |
| Gemma4-E4B | transformer | −2.0% | +0.6% | −9.8% | +10.4 |
| **Qwen3.5-4B** | **Gated-DeltaNet hybrid** | −0.5% | **−17.7%** | −2.7% | **−15.0** |
| **Nemotron3-Nano-4B** | **Mamba hybrid** | −3.3% | **−49.0%** | −15.5% | **−33.5** |

What the table shows:

- **BFCL compounding does not predict Tau2.** The misses range from +10 to −34 points.
- **It fits the 2B only by luck of the exponent.** Qwen3.5-2B is matched only if the exponent is ≈3.7: ln(0.583)/ln(0.863) = 3.66.
- **The three largest Tau2 losses are all on hybrid recurrent models.** For two of them (Qwen3.5-4B, Nemotron3-Nano-4B) single-turn BFCL is almost unchanged.
  - This points to something that only shows up over long multi-turn contexts. Candidates: quantisation of the recurrent-layer weights or gates; recurrent-state or prompt-cache handling in llama.cpp multi-turn serving (the Q4 cards run on llama.cpp); or the engine change itself.
  - With one run per column, this is a hypothesis [OD], not a finding.
- **A test that would separate the causes:**
  - Run the same tau2 frame on BF16 GGUF vs Q8_0 vs Q6_K vs Q4_K_M, all in the same llama.cpp build.
  - Run it with prompt-cache reuse on and off.
  - Add BF16 on vLLM as a control.
  - Use k≥3 trials.

### FC.4 Arithmetic [FC]

```
LFM3 Table 28 (BF16 81.8):
  gap Q4_0    = 81.8-77.9 = 3.9 ; QAD gap = 81.8-80.4 = 1.4 ; closed = 2.5/3.9 = 64%
  gap Q4_K_M  = 81.8-79.2 = 2.6 ; closed by QAD = (2.6-1.4)/2.6 = 1.2/2.6 = 46%
  Q5_K_M - QAD-Q4_0 = 80.9-80.4 = +0.5 (Q5_K_M still ahead) ; Q8_0 - Q4_K_M = +2.2 ; Q5_K_M - Q4_K_M = +1.7
  GPQA-D SE at n=198, p=0.6: sqrt(0.6*0.4/198) = 3.5 pp

2606.25519: SE at n=100, p=0.7: sqrt(0.21/100) = 4.6 pp  (so INT4 GPTQ -0.9 / AWQ +0.7 are noise)

Bolt cards (recheck.py on calc/nemo.py data):
  2B overall 42.77 -> 40.62 (-5.0%) ; 4B 57.75 -> 57.94
  2B agentic 40.91 -> 35.33 (-13.6%) ; without Tau2 38.63 -> 35.27 (-8.7%) ; 4B 54.37 -> 53.82 (-1.0%)
  4B@Q4 > 2B@BF16 on 21/21, mean +15.16
  Tau2 vs other 20 deltas: mean -0.98, sd 4.49 (pop) / 4.61 (sample) -> z = -5.49 / -5.35
  Tau2 binomial: p=0.61, n=278 -> SE 2.9 pp ; difference of two runs x1.414 -> 4.1 pp ; 25.6/4.1 = 6.2 SE (only if n=278, 1 trial)
  Compounding: 0.863^5 = 0.479 (-52%) vs observed 35.85/61.48 = 0.583 (-41.7%) ; T fitting 2B = ln0.583/ln0.863 = 3.66

KLD ratio Llama-3-8B / Llama-2-7B at q4_K_M: 0.031273/0.012686 = 2.47
KLD fit range: max fitted KLD 0.0719 ; Q2_K+imat 0.3322 -> 4.6x outside

Speed table (GPU, unnamed): tg Q4_K_M/Q8_0 = 71.93/50.93 = 1.412 vs size 7.95/4.58 = 1.736
                            tg Q4_K_M/Q6_K = 71.93/58.67 = 1.226 vs size 6.14/4.58 = 1.341

Precision law sensitivity (2411.17691, P^-5.4967 term; N^-0.2261):
  (5/4)^5.4967 = 3.41x less degradation going 4 -> 5 bits ; (6/4)^5.4967 = 9.29x ; (8/4)^5.4967 = 45.2x
  2^0.2261 = 1.17x less degradation for 2x parameters at equal D, P

KV cache (HF config.json):
  Qwen3.5-2B: 6 attention layers x 2 KV heads x 256 dims x 2 (K,V) x 2 B = 12,288 B = 12 KiB/token
     32k: 12,288 x 32,768 = 402.7 MB f16 ; q8_0 = 34/64 of that = 213.9 MB ; saving 188.7 MB
  Qwen3.5-4B: 8 x 4 x 256 x 2 x 2 = 32,768 B = 32 KiB/token ; 32k: 1.074 GB f16 ; q8_0 saving 0.503 GB

"Beats 20B" budgets (21B params): 2.5 GB -> 2.5e9*8/21e9 = 0.95 bpw ; 5.0 GB -> 1.90 ; 7.0 GB -> 2.67
gpt-oss-20b GGUF 12.11 GB over 20.9B params -> 12.11e9*8/20.9e9 = 4.64 bpw effective (not 4.25)

Power: n(80%) / n(CI half-width) = ((1.96+0.8416)/1.96)^2 = 2.04
  paired 2 pt, 5% discordant: 1.96^2*0.05/0.02^2 = 480 -> x2.04 = 981 ; 10%: 1,962 ; 20%: 3,925
  unpaired 2 pt, p=0.6: 2*1.96^2*0.24/0.02^2 = 4,610 -> 9,419
```

### FC.5 Overclaims

1. **"No special mechanism is needed" for Tau2 (§0.3, §4).** Refuted across models in FC.3.
2. **"Small models are fragile to KV4 (−1.4 to −46.6)" (§0.7).** The −46.6 is a QuaRot × Qwen2.5-bias artefact, and the KIVI GSM8K deltas are within noise.
3. **"A well-quantised 2B beats any 20B-class model you can actually run" on 6 GB GPUs (§13).** MoE expert offload runs gpt-oss-20b at native MXFP4 on a 6 GB GPU with 16 GB RAM. The claim holds only within our memory budget, and on 8 GB laptops.
4. **QAD "+1 to +3 points", "recovers 60–85% of the PTQ gap", "+5 to +20 on multi-turn", evidence "Strong" (§0.4, §12).** The measurements show +1.2 once, 46% of the Q4_K_M gap, no multi-turn data, and moderate evidence.
5. **"QAT/QAD is the one technique that wins on both accuracy and length [IR across vendors]" (§0.4).** The DiscQuant result is INT3 and still below BF16, and nothing here is independently reproduced.
6. **The NVIDIA Qwen3.5 rows labelled [IR] (§0.2, §4).** They are a competitor's single run with the engine and sampling per column unstated.
7. **"Higher-precision PTQ avoids the Tau2-type collapse" (§12 row 2).** Nobody has measured Q6_K on Tau2, and the 4B lost 17.7% on Tau2 even where BFCL was flat.
8. **"At 1.9–2.7 bpw … expect −11% or worse" (§13) via the KLD fit (§1.3).** It extrapolates a 2-degree-of-freedom, cross-model fit 4.6× beyond its data.
   - The direction (2-bit 20B is badly damaged) is plausible.
   - But a much stronger 20B losing 11% could still beat a 2B. 2504.04823 shows a W3 32B beating a BF16 7B.
9. **"Q6_K/Q8_0 not repacked → slower AVX2 prefill" (§8, §14).** Q8_0 has a tinyBLAS GEMM path.
10. **"Decode gains are smaller than size ratios; dequantisation compute matters" (§8).** This is drawn from a GPU table.
11. **Sample sizes presented as what is needed "to resolve 2-point regressions" (§11).** They give ≈50% power.
12. **The 2606.25519 INT4 RTN "−11.3" used as a headline for Q4 PTQ risk (§0.1).** RTN at g128 is coarser than llama.cpp Q4_0 at g32, n=100, and a single run.

### FC.6 What the research missed

| Item | Importance | Why it matters |
|---|---|---|
| **llamafile tinyBLAS sgemm** (`ggml/src/ggml-cpu/llamafile/sgemm.cpp`) gives AVX/AVX2 prefill GEMM for Q8_0, Q4_0, Q5_0 and IQ4_NL; `GGML_LLAMAFILE` defaults ON only in a top-level llama.cpp build | **Major** | It can reorder the CPU format choice: Q8_0 may prefill as fast as or faster than Q6_K, which has neither repack nor tinyBLAS. The plan's CPU tier rests on that ranking, and the Rust binding's build flags decide whether the path exists at all |
| **Hybrid-recurrent multi-turn sensitivity across models** (FC.3), and the llama.cpp recurrent-state / prompt-cache confound | **Major** | The base model is a Gated-DeltaNet hybrid. If its Q4 multi-turn losses come from the architecture or the serving path, then Q6_K and QAD may not fix them, and a transformer base might quantise better. The plan has no test that separates these causes |
| **MoE expert offload** (`--cpu-moe` / `--n-cpu-moe`, verified in `common/arg.cpp`) makes gpt-oss-20b runnable at native MXFP4 on a 6 GB GPU with ≥16 GB RAM | **Major** | It changes the honest "vs 20B" comparison set and the claim wording (§13) |
| **Statistical power:** the eval sizes are CI half-widths (≈50% power) | **Major** | The nightly suite needs ≈2× the items (≈1,000–2,000 paired items per capability for 2-point effects). Otherwise half of all real 2-point regressions ship unseen |
| **Fine-tune schedule end-state.** Annealing the LR to ≈0 at the end of SFT/RL increases PTQ fragility, and weight averaging reduces it (2510.06213) | **Major** | Every release's fine-tune ends with an LR schedule. Designing it for quantisability (averaging, a non-zero final LR, QAT fused with cool-down per 2509.22935) is nearly free, and it must be decided before training, not after |
| **Benchmark noise in the sources.** 2606.25519 used n=100 per benchmark (AIME25 n=30); LFM3 is a single run; the Bolt cards are single runs | Minor | The literature cannot rank the top candidates (Q5_K_M, Q6_K, QAD-Q4_0, Q8_0): their gaps are within noise. Only our own paired evals can |
| **Online Hadamard rotation in llama.cpp master.** `ggml-cpu.c` has an FWHT fast path for matmuls hinted as Hadamard (`GGML_HINT_SRC0_IS_HADAMARD`), driven by `prism.hadamard.*` GGUF metadata, including Gated-DeltaNet grouping | Minor | Rotation-based PTQ (QuaRot 2404.00456, SpinQuant 2405.16406 — not re-read here) may now be deployable on CPU without forking. Its effect at Q4–Q6 is unknown [UNVERIFIED]; it matters mostly at ≤3 bits |
| MobileLLM-Pro Table 5 (−0.73) vs Table 17 (−0.4) inconsistency | Minor | The "−0.4" headline is the more favourable of two numbers in the same paper |
| The llama.cpp speed table is from a GPU | Minor | There are no CPU decode/prefill ratios for any quant type; they must be measured on the 4-core laptop tier |
| The tau2 telecom full set is 2,285 tasks; 114 is the leaderboard frame | Minor | It matters for SE estimates and for building our own multi-turn suite |
| RTN g128 (2606.25519) vs llama.cpp Q4_0 g32 | Minor | The −11.3 RTN figure overstates Q4_0 risk |
| The 2022 k-bit "4-bit is optimal" result comes from undertrained base models | Minor | For a heavily overtrained 2B, the optimum may be 5–6 bits (consistent with 2411.17691's P^−5.5 term) |
| DiscQuant itself was not read; as a rounding optimisation it is cheaper than QAD | Minor | It may be a cheaper first step than 20B-token QAD and is worth reading before committing GPU budget |

### FC.7 Revised ranked technique ledger

The baseline is unchanged: Q4_K_M PTQ with a generic or no imatrix. Gains are on a 0–100 scale. Grades follow FC.1.

| Rank (was) | Technique | Change vs §12 | Expected gain (evidence-weighted) | Evidence | Gate before adopting |
|---|---|---|---|---|---|
| 1 (new) | **Same-runtime measurement harness**: F16 GGUF in our llama.cpp build as the reference; KLD on in-app traces and tool tokens; paired task suite at 80% power; multi-turn pass^k (k≥3) | New first step: every later choice depends on it | None directly. It makes the ranking below decidable | n/a | Must exist before any format choice |
| 2 (2 + 7) | **Higher-precision PTQ + in-domain imatrix**: Q6_K, **or Q8_0 if tinyBLAS makes it faster on x86**, or Q5_K_M if size-bound | Q8_0 added as a real candidate; speed caveat corrected | +1.7 (Q5_K_M) to +2.2 (Q8_0) over Q4_K_M on LFM3, single run | Moderate | Measure prefill and decode for Q4_0, Q4_K_M, Q5_K_M, Q6_K and Q8_0 on AVX2 with the shipped build flags |
| 3 (new) | **Hybrid multi-turn diagnostic**: BF16 / Q8_0 / Q6_K / Q4_K_M GGUF on one tau2 frame, prompt cache on/off, plus BF16 on vLLM | New | Diagnostic: tells us whether Q4 multi-turn loss is quantisation, engine or recurrent state | n/a | Gate for keeping a hybrid base at ≤Q6 on agent tasks |
| 4 (4) | **Grammar-constrained decoding** | Unchanged | Structural validity → 100%; 0 on semantics | Strong for validity | — |
| 5 (3) | **Bigger model at 4–6 bits on GPU and Apple tiers** | Moved down; Tau2 caveat added | +10 to +15 on one third-party harness; but −17.7% Tau2 at Q4 | Moderate | After rank 3 |
| 6 (6, expanded) | **Quantisation-aware fine-tune schedule**: checkpoint averaging (LAWA/EMA); avoid annealing to ≈0 at the end of SFT/RL; fuse any QAT with the cool-down | Expanded; ranked higher | +0.2 to +1 after quantisation; also helps FP | Moderate (pretraining evidence only) | ≈0 cost; decide before training |
| 7 (1) | **QAD into exact llama.cpp Q4_0** (DiscQuant-style rounding optimisation as a cheaper first try) | Moved down from 1 | +1.2 over Q4_K_M, measured once (46% of the gap); below Q5_K_M; multi-turn unknown | Moderate | Only if rank 2 fails the size or speed budget. Needs a bit-exact round-trip test, and must beat Q5_K_M/Q6_K on our paired suite |
| 8 (8) | **Length control under quantisation** (hesitation-marker penalty, thinking budgets) | Unchanged | CoT −12 to −23% where inflated | Moderate (2606.00206) | Gate: ≤+10% thinking tokens vs F16 |
| 9 (5) | **KV f16 on the 2B; q8_0 beyond 32k or on the 4B** | Rationale is now cost, not proven KV4 harm | Avoids ≈0 to −1.4 points (KVQuant*); QuaRot −46.6 is not relevant | Moderate | q8_0 KV KLD test on the hybrid at 32–128k |
| 10 (9) | **Mixed-precision overrides** (`ssm_alpha`/`ssm_beta` F16; Q8_0 `attn_v` or output) | The analogy now cites RAON1_MINI/GLM5_NEXT | 0 to +1 | Weak (untested on Qwen3.5) | KLD on tool tokens |
| 11 (new) | **Rotation-based PTQ** via llama.cpp `prism.hadamard` (online FWHT on CPU) | New | Unknown at Q4–Q6; mostly helps ≤3 bits | Weak (source reading only) | Spike only |
| 12 (10) | Recovery LoRA adapters | Unchanged | Unknown (no public numbers) | Weak | — |
| 13 (11) | KV fake-quant in QAD / RL-QAT | Unchanged | Unknown | Weak | — |
| — (12) | 3-bit PTQ of a larger model on 8 GB CPU | Still rejected | — | — | — |
| — (13) | Native ternary/binary models | Research only (P2) | — | — | — |

### FC.8 Sources checked in this fact-check

All were fetched on 2026-12-15. The arXiv date is the first-version month unless stated.

- **LFM3 Technical Report** (Liquid AI), arXiv:2612.00514 (Dec 2026). Table 28; QAD recipe. https://arxiv.org/abs/2612.00514
- **MobileLLM-Pro Technical Report**, arXiv:2511.06719 (Nov 2025). Tables 5, 15, 16 and 17. https://arxiv.org/abs/2511.06719
- **Quantization Hurts Reasoning? An Empirical Study on Quantized Reasoning Models**, arXiv:2504.04823 (Apr 2025). Tables 1–2; KV discussion. https://arxiv.org/abs/2504.04823
- **Quantization Inflates Reasoning: Token Inflation as a Hidden Cost of Low-Bit Reasoning Models**, arXiv:2606.25519 (v2, 29 Jun 2026). Main table, BFCLv4 table, Fig. 5. https://arxiv.org/abs/2606.25519
- **Quantized Reasoning Models Think They Need to Think Longer, but They Do Not**, arXiv:2606.00206 (29 May 2026). https://arxiv.org/abs/2606.00206
- **An Empirical Study of Qwen3 Quantization**, arXiv:2505.02214 (May 2025). Table 4. https://arxiv.org/abs/2505.02214
- **Low-Bit Quantization Favors Undertrained LLMs**, arXiv:2411.17691 (Nov 2024). Figs. 6 and 10. https://arxiv.org/abs/2411.17691
- **Training dynamics impact post-training quantization robustness**, arXiv:2510.06213 (Oct 2025). https://arxiv.org/abs/2510.06213
- **Can Compressed LLMs Truly Act? (ACBench)**, arXiv:2505.19433 (May 2025). https://arxiv.org/abs/2505.19433
- **ParetoQ**, arXiv:2502.02631 (Feb 2025). https://arxiv.org/abs/2502.02631
- **Compute-Optimal Quantization-Aware Training**, arXiv:2509.22935 (Sep 2025). https://arxiv.org/abs/2509.22935
- **BitNet b1.58 2B4T Technical Report**, arXiv:2504.12285 (Apr 2025). Tables 1–2. https://arxiv.org/abs/2504.12285
- **KIVI**, arXiv:2402.02750 (Feb 2024). https://arxiv.org/abs/2402.02750
- **Does quantization affect models' performance on long-context tasks?**, arXiv:2505.20276 (May 2025). https://arxiv.org/abs/2505.20276
- **Apple Intelligence Foundation Language Models**, arXiv:2507.13575 (v3, 2025). https://arxiv.org/abs/2507.13575
- **Gemma 3 Technical Report**, arXiv:2503.19786 (Mar 2025). §2.3, Table 3. https://arxiv.org/abs/2503.19786
- **The case for 4-bit precision: k-bit Inference Scaling Laws**, arXiv:2212.09720 (Dec 2022). https://arxiv.org/abs/2212.09720
- **Hugging Face model cards and configs:**
  - NVIDIA Nemotron-3.5-Bolt-E2B and E4B, BF16 and Q4 cards;
  - `openai/gpt-oss-20b` card, and the `ggml-org/gpt-oss-20b-GGUF` file listing (12.11 GB);
  - Qwen3.5-2B and Qwen3.5-4B `config.json`.
- **llama.cpp master** (https://github.com/ggml-org/llama.cpp, fetched 2026-12-15):
  - `ggml/src/ggml-cpu/repack.cpp`;
  - `ggml/src/ggml-cpu/llamafile/sgemm.cpp`;
  - `ggml/src/ggml-cpu/ggml-cpu.c` (FWHT hint);
  - `src/llama-quant.cpp`;
  - `src/llama-arch.cpp` (`prism.hadamard.*`, `ssm_alpha`);
  - `tools/perplexity/README.md`;
  - `tools/quantize/README.md`;
  - `CMakeLists.txt` (`GGML_LLAMAFILE` default);
  - `common/arg.cpp` (`--cpu-moe`, `--n-cpu-moe`).
- **tau2-bench** (https://github.com/sierra-research/tau2-bench, main, fetched 2026-12-15): README (leaderboard frame 50/114/114) and `data/tau2/domains/{airline,retail,telecom}/tasks.json` (50 / 114 / 2,285).
- **Named but not re-read here:** QuaRot (arXiv:2404.00456) and SpinQuant (arXiv:2405.16406). DiscQuant (Chee et al. 2025) is known only through 2606.25519.

---

## Gap-fill

**Scope.** This section fills the five Major gaps listed in FC.6. Nothing above it has been edited. Where a finding contradicts the body or the Fact-check, the contradiction is stated here and **this section wins**.

**Labels.** The same labels are used as above: [AR] authors report, [IR] independently reproduced, [OD] our derivation, [UNVERIFIED], plus [SRC] for "read directly in source code".

**Date.** 2026-12-15.

**What was read.**
- The llama.cpp source vendored in the Rust crate `llama-cpp-sys-2` 0.1.161 (from static.crates.io), plus the sibling copy of its `build.rs` (0.1.162).
- Eleven arXiv papers in full-text HTML (listed in GF.8).
- The gpt-oss model card paper.
- The Qwen3.5 `config.json` files.

**Arithmetic.** All of it is in `work-quantization-intelligence/gf/calc/gapfill.py`, run with `nice -n 19 python3 -I`. Outputs are quoted verbatim below.

**Research limits.**
- The web-search budget for this turn was exhausted before this pass began. Every source here was fetched by a known URL.
- github.com, api.github.com, docs.rs and justine.lol were refused by the proxy. So:
  - llama.cpp PR discussions and Tunney's "LLaMA Now Goes Faster on CPUs" post (Mar 2024, cited in the `sgemm.cpp` header) could not be read.
  - No first-party tinyBLAS benchmark is quoted.
- Nothing was built or benchmarked: the container has no GPU, and the rules forbid builds. **Every speed figure below is literature or derivation, not measurement.**

### GF.0 Bottom line: what changes

| # | Gap | Verdict | Changes |
|---|---|---|---|
| 1 | tinyBLAS | **Confirmed in source.** On x86 with AVX/AVX2 compiled in, Q8_0 (and Q4_0, Q5_0, IQ4_NL) prefill goes through tinyBLAS. Q5_K and Q6_K have no GEMM path at all on x86: neither repack nor tinyBLAS. Our Rust binding builds tinyBLAS by default (OFF only for Android). It also compiles AVX2 in **unless the build is cross-compiled or `SOURCE_DATE_EPOCH` is set**; then it silently produces an SSE2-only CPU backend with neither GEMM path | **§8 implication 1 is wrong for Q8_0.** Q8_0 is still a poor default for the 2B on 8 GB x86 laptops: decode ≈9.9 tok/s at 20 GB/s misses the 12–18 tok/s band. **New lead x86 candidate [OD]:** a Qwen-style mix (MLP Q4_K, attention and DeltaNet Q8_0, embeddings Q6_K). It is 1.42 GB, the same size as Q5_K_M, with an estimated ≈1.4× faster prefill. **New ledger row 2:** audit the build flags and dispatch the CPU variant at runtime |
| 2 | Hybrid multi-turn | **Partly resolved; the cause is still open.** Same-engine evidence from vLLM at 9B–27B (2607.27275, 2609.04098) shows Qwen3.5-family hybrids losing **no** significant task score at 4-bit, and gives a mechanism for why Gated-DeltaNet bounds weight-quantisation noise. Running-state precision is excluded inside llama.cpp, which keeps the state in F32 [SRC]. llama.cpp's prompt cache is shown to inject quantisation-amplified run-to-run divergence, but no net bias (2609.04748, on a transformer) | The Bolt-card hybrid drops are now best explained by small-model thin-margin amplification and/or the engine path (llama.cpp vs a BF16 reference engine), not by the architecture alone. **A hybrid base stays acceptable, gated on the diagnostic.** The diagnostic (ledger row 4) gets a concrete design: arms, process metrics, power and cost. The mixed-precision row is retargeted: the error lives in `attn_qkv`, `attn_gate` and `ssm_out`, not in `ssm_alpha`/`ssm_beta` |
| 3 | MoE offload | **Confirmed in source** (`--cpu-moe`, `--n-cpu-moe`). gpt-oss-20b at native MXFP4 needs ≈2.0 GB on the GPU plus ≈10.2 GB of system RAM. Estimated decode is ≤24–47 tok/s (bandwidth bound; real-world lower) | **§13 is rewritten (GF.3.5).** gpt-oss-20b offloaded is the honest comparator on a 6 GB-GPU + ≥16 GB-RAM machine, and a 1–4B model does not beat it on raw intelligence. The small model's win is **within the memory we allot to AI, and on latency**. Offloaded gpt-oss-20b joins the benchmark harness as a reference arm |
| 4 | Power | **Confirmed.** The body's sizes give exactly 50% power | §11 sample sizes roughly double. Release gates become **non-inferiority tests**. Multi-turn suites need ≈1,100 tasks × 3 trials to resolve 5 points. KLD becomes the nightly high-power screen |
| 5 | Schedule | **Confirmed** [AR, pretraining]. LR decay drives the PTQ error spike; weight averaging matches or beats LR cool-down after 3-bit PTQ; QAT fused with the cool-down saves 2–14% of tokens at 4-bit | Ledger row moves up to 5. A concrete SFT/RL recipe is given (GF.5.3) [OD]. A new metric is added: **RL-gain retention after quantisation** |

**Effect on the "beat 20B" answer (§13).**
- Quantisation still cannot make a 1–2B model beat a 20B one. That part of the §13 answer stands.
- What changes is the **comparator set and the wording**. On a 6 GB-GPU machine with ≥16 GB RAM, gpt-oss-20b is runnable, and it is stronger on raw reasoning and maths.
- The honest claim becomes:
  - "most capable model within the AI memory budget";
  - "≈3–15× faster first token on cold turns on the same machine" [OD; GF.3];
  - "competitive on our in-app tool tasks" (to be measured).
- The claim is **not** "beats 20B".

### GF.1 llamafile tinyBLAS and the x86 CPU format choice

#### GF.1.1 What the source says [SRC]

The files are in `llama-cpp-sys-2-0.1.161/llama.cpp/ggml/src/ggml-cpu/`.

**Dispatch order for a CPU `MUL_MAT`** (`ggml-cpu.c`):
1. First, the extra-buffer ("repack") path: `ggml_cpu_extra_compute_forward`, around line 1748.
2. Then `llamafile_sgemm` (lines 1311 and 1393). This is called once with the F32 activations, then again after the activations are converted to the weight type's `vec_dot_type` (Q8_0 for every quantised type here).
3. Otherwise, the chunked `vec_dot` loop. It is register-blocked only along the dot product.

**`llamafile_sgemm` guards** (`llamafile/sgemm.cpp:3896–4238`):
- It returns false when `n < 2`, so it is prefill or batched only; decode is never affected.
- It returns false when the output type is not F32.
- It switches on the weight type:
  - **F32, BF16, F16**;
  - **Q8_0** (activations must be Q8_0);
  - **Q4_0**;
  - **Q5_0**;
  - **IQ4_NL**;
  - `default: return false`, which covers every K-quant and every other IQ type.
- Q8_0 and Q4_0 also have an ARM dot-product kernel (`tinyBLAS_Q0_ARM`). Q5_0 and IQ4_NL are x86-only.
- The x86 kernels are compiled under `#if defined(__AVX2__) || defined(__AVX512F__) || defined(__AVX__)`.

**`ggml-cpu.c:46–48`:** `#if defined(__ARM_FEATURE_SVE) || defined(__ARM_FEATURE_MATMUL_INT8) #undef GGML_USE_LLAMAFILE`. On ARM builds with i8mm (Apple M2+, Snapdragon X) tinyBLAS is compiled out, and the repack path covers K-quants instead (§8 table).

**Resulting CPU prefill paths** (repack column from §8, verified again in `repack.cpp:4925`):

| Weight type | x86 AVX2 build | ARM dotprod build | ARM i8mm build |
|---|---|---|---|
| Q4_0 | repack 8x8 (tinyBLAS shadowed) | repack 4x4 | repack 4x8 |
| Q4_K | repack 8x8 | repack 8x4 | repack 8x8 |
| IQ4_NL | repack 8x8 | repack 4x4 | – |
| MXFP4 | repack 8x8 | repack 4x4 | – |
| **Q8_0** | **tinyBLAS** | repack 4x4 | repack 4x8 |
| Q5_0 | tinyBLAS | – | – |
| **Q5_K** | **vec_dot only** | repack 8x4 | repack 8x8 |
| **Q6_K** | **vec_dot only** | repack 8x4 | repack 8x8 |
| Q3_K, IQ4_XS, IQ2/IQ3 | vec_dot only | vec_dot only | vec_dot only |

#### GF.1.2 How our Rust binding builds it [SRC]

The binding is `llama-cpp-sys-2` `build.rs` (sibling copy, 0.1.162), read together with llama.cpp's CMake files.

| Setting | Where | Effect for us |
|---|---|---|
| CMake source root = llama.cpp top level | `build.rs:527` `Config::new(&llama_src)` | The top-level `CMakeLists.txt:165–166` sets `GGML_LLAMAFILE_DEFAULT ON` (inside ggml alone it is OFF, `ggml/CMakeLists.txt:112–113`). **tinyBLAS is ON** |
| `GGML_LLAMAFILE=OFF` | `build.rs:762`, Android only | Not our targets |
| `GGML_NATIVE=OFF` unless `-C target-cpu=native` | `build.rs:578–593` | Portable build. The instruction set then comes from `INS_ENB` |
| `INS_ENB` | `ggml/CMakeLists.txt:105–110, 141–145` | ON only if **not cross-compiling and `SOURCE_DATE_EPOCH` is unset**. Then AVX, AVX2, FMA, F16C and BMI2 default ON (`:154–166`), so **the binary requires a Haswell-class CPU (2013+)** |
| Rust target features → `GGML_AVX2` etc. | `build.rs:620–660` | Only switches features ON. The Rust default x86_64 target has only sse/sse2, so this does not rescue an `INS_ENB=OFF` build |
| `dynamic-backends` feature → `GGML_BACKEND_DL` + `GGML_CPU_ALL_VARIANTS` | `build.rs:1011–1018` | Builds x64, sse42, sandybridge, haswell, skylakex, icelake, zen4, alderlake, … and loads the best variant at runtime (`ggml/src/CMakeLists.txt:489–538`, sibling copy) |
| Env `GGML_*` forwarded | `build.rs:562–576` | We can pin flags from CI |

**Two failure modes [OD].**

1. **A reproducible-build CI silently loses both GEMM paths.**
   - Nix, Debian and many release pipelines export `SOURCE_DATE_EPOCH`. Cross-compiling (for example macOS x86_64 on an arm64 runner) also triggers this.
   - The CPU backend is then SSE2-only: no AVX2 repack and no tinyBLAS.
   - The result still works, so tests pass, but CPU prefill becomes much slower.
   - The size of the slowdown is unmeasured [UNVERIFIED]. A multiple seems likely, since even the AVX2 `vec_dot` kernels drop out.
2. **An AVX2-baseline build crashes (SIGILL) on pre-Haswell or low-end Atom/Celeron CPUs.**

**Fix (cheap).**
- Ship with `dynamic-backends`, or set `GGML_NATIVE=OFF GGML_AVX2=ON GGML_FMA=ON GGML_F16C=ON GGML_LLAMAFILE=ON` explicitly in CI.
- At start-up, log `llama_print_system_info()` / `ggml_cpu_has_avx2()`. **Note:** `ggml_cpu_has_avx2` is a compile-time answer (`ggml-cpu.c:3651–3657`), so it reports what was *built*, not what the CPU has.
- Fail the release CI if the x86 build reports no AVX2 or no LLAMAFILE.

#### GF.1.3 Measured evidence on x86 CPUs

| Source | Setting | pp512 (tok/s) | Label |
|---|---|---|---|
| 2601.14277 Table 3 (Jan 2026) | Llama-3.1-8B, llama.cpp b7600, 2× Xeon Platinum 8488C (AVX-512, 96 cores) | Q4_0 97.35±0.68; Q4_K_M 87.70±0.70; Q8_0 71.42±3.15; Q6_K 59.81±1.07; Q5_K_M 58.24±2.05; F16 79.57±1.00 | [AR] |
| ik_llama.cpp discussion #164, via sibling `rust-inference.md` §5.2 (Dec 2024, mainline b4384) | Llama-3.1-8B, Ryzen 7950X | Q4_0 153.52; Q4_K_S 108.40; IQ4_XS 74.39 | [AR via sibling; UNVERIFIED here] |

**Caveats.**
- 2601.14277's own text says pp "varies more irregularly".
- Its tg128 column is implausible for that server (F16 2.83 tok/s; Q3_K_S 9.91 > Q4_0 4.36). That suggests NUMA or thread contention.
- Treat the **ratios only** as indicative, and only for AVX-512 server cores.
- Still, the ordering Q4_0 > Q4_K_M > **Q8_0 > Q6_K ≈ Q5_K_M** matches the source table in GF.1.1. Types with a GEMM path beat types without one.

```
ratio Q8_0/Q6_K = 1.19, Q4_K_M/Q6_K = 1.47, Q4_0/Q6_K = 1.63      (gapfill.py, from 2601.14277 Table 3)
```

#### GF.1.4 Latency model for the 2B on a 4-core x86 laptop [OD, illustrative]

**Assumptions.**
- Prefill is the product's 45–90 tok/s at Q4_K_M, scaled by the ratios above.
- The mix's prefill rate is a parameter-weighted harmonic mean over non-embedding weights. Prefill computes logits for the last token only, so the tied output head drops out.
- Decode is 20 GB/s ÷ file size, as in §8.
- Scenarios: a cold turn of 3,000 prompt tokens + 150 generated; a warm turn of 400 new tokens + 150 generated.

```
fmt     pp rel    pp tok/s tg tok/s  cold 3000+150 s  warm 400+150 s
Q4_0      1.11    50-100       16.5      39-69        13.1-17.1
Q4_K_M    1.00    45-90        15.6      43-76        14.1-18.5
mix       0.93    42-84        14.1      47-83        15.5-20.3
Q5_K_M    0.66    30-60        13.9      61-111       17.5-24.1
Q6_K      0.68    31-61        12.7      61-110       18.3-24.8
Q8_0      0.81    37-73         9.9      56-97        20.5-26.0
(mix = MLP Q4_K, attention + Gated-DeltaNet Q8_0, embedding/output Q6_K: 1.423 GB)
```

**What this changes [OD].**

1. **§8 implication 1 is corrected.**
   - The body says Q6_K and Q8_0 both lack GEMM kernels on x86. That is true for Q6_K and Q5_K, and false for Q8_0 in our default build.
   - In this model Q6_K is the worst x86 prefill choice among the candidates.
2. **Q8_0 is still out for the 2B on the 8 GB x86 tier.**
   - It is 2.01 GB and decodes at ≈9.9 tok/s, below the 12–18 tok/s band.
   - It wins nothing on cold turns either: tinyBLAS only lifts its prefill to ≈0.81× of Q4_K_M.
3. **The "Q4_K + Q8_0 mix" becomes the lead x86 candidate at ≈Q5_K_M size.**
   - About 66% of non-embedding weights stay on the Q4_K repack path.
   - The 34% in attention and DeltaNet get tinyBLAS at 8 bits.
   - That buys ≈1.4× the prefill of Q5_K_M (0.93 vs 0.66) at the same bytes. It also protects exactly the blocks Qwen's own 4-bit releases protect (GF.2.2).
   - This is a hypothesis to measure, not a result.
4. **On ARM CPU builds with i8mm,** Q5_K/Q6_K are repacked and tinyBLAS is absent, so §8's Apple advice stands.
5. **The §8 measurement step needs these candidates:** Q4_0, Q4_K_M, the mix, Q5_K_M and Q6_K, all on the **shipped** build flags. Run `llama-bench -p 512,3000 -n 128` and a 3,000-token cold-turn timer.

### GF.2 Hybrid-recurrent multi-turn sensitivity

#### GF.2.1 New evidence

| Source (date) | Setting | Finding | What it implies for FC.3 | Label |
|---|---|---|---|---|
| **2607.27275** Jang et al., "Flat Score, Amplified Failures" (29 Jul 2026) | τ²-bench retail + telecom; 456 episodes per arm (114 tasks × 4); **vLLM for both arms**; BF16 vs AWQ-INT4 (g32 Gemma, g128 zero-point Qwen); fixed BF16 user simulator | Table 1, telecom BF16→INT4: **Qwen-3.5-27B 98.2→96.3, Qwen-3.5-9B 91.6→95.2**, Gemma-4-31B 66.7→65.4. No cell's score change is significant; seven are TOST-equivalent at ±7.5. Underneath, quantisation **amplifies the model's existing failure channel** (Gemma-4-31B tool-name hallucination 19.51%→38.26% of calls; Qwen-3.5-27B 0.26%→1.21%) and creates almost none (0.18% novel). Cutting the error budget from 10 to 2 re-exposes a 16.7-point gap. Their account: quantisation noise flips **thin-margin** argmax decisions | Same-engine Qwen3.5-family hybrids at 9B and 27B do **not** collapse on τ² at INT4. Damage scales with the model's BF16 failure propensity. A 2B with Tau2 61.48 at BF16 has far more thin-margin decisions than a 9B at 91.6. This fits the Bolt-card pattern **without** an architecture-specific mechanism | [AR] |
| **2609.04098** Kozyrev & Maiboroda, "Why Gated DeltaNet Survives 4-Bit Quantization" (Sep 2026) | Qwen3.8-27B (48 GDN + 16 attention layers); NVFP4 W4A4 on all 496 linear layers; vLLM 0.27.1 | Table 1: 5-task mean 85.62→85.10 (−0.52), not CI-separated from two community recipes. §5.2 / Table 3, one projection at a time: gate projections a, b move the layer output 2.1% / 2.6% despite 11.0% / 8.5% GEMM error; the plain GEMMs carry the error (out 12.7%, qkv 10.4%, z 9.9%). §5.3: state error plateaus (12.96% at token 256, 12.31% at 32,768); a 1% state impulse decays to 1/10 within ≈2,200–2,900 tokens. §5.4: the weight-quantisation NLL gap is +0.081 nats in the first half of a 32K window, +0.011 in the second. §6: a fused-GEMM global-scale mismatch silently corrupted the GDN gates (AIME 80.8 vs 86.7 repaired, while PPL@32K *improved*) | The recurrence does not accumulate weight-quantisation error over long contexts. This matches RULER/LongMemEval not dropping for the 2B at Q4 (§2.4). **Serving-path bugs can hit hybrids specifically** and look plausible on PPL. Limits: 27B, single-turn plus RULER only, no agent evals, one group, not replicated | [AR] |
| **2609.04748** Patodiya, "Same Request, Different Answer" (v3, 5 Nov 2026) | 80-episode multi-turn tool workload; batch 1, fixed seed; llama.cpp b10434 + vLLM 0.11.0; Qwen2.5-7B (transformer) at F16/Q8_0/Q4_K_M/Q3_K_M | With prefix reuse off, every token and log-prob reproduced in all 10 configurations. With it on, cache-hit and recompute paths diverge: **37.4% of episodes at F16 → 82.5% at Q4_K_M** (odds ratio 2.30 per format step, 95% CI 1.76–3.15). Serving 4-bit weights through 16-bit kernels removed the amplification, so it comes from the quantised kernels. llama.cpp's **server-level prompt cache** (`--cache-ram`, default 8192 MiB) drives run-to-run divergence (20.0–28.7% across 5 episode orders). The cache-erase endpoint "returns success while leaving the cached state intact". Single-turn GSM8K bridge: correctness flips both ways, **no detectable net accuracy change** | Cache state is an uncontrolled variable in any llama.cpp multi-turn eval, and quantisation magnifies it. It adds variance, not (shown) bias. So it can explain run-to-run noise in single-run cards, not a systematic −25 points. Not tested on hybrids | [AR] |
| **2612.07603** Li et al., "Run Exact, Rest Compressed" (v2, 7 Dec 2026) | Hybrid serving (Qwen3.5-9B, Nemotron-Nano-9B-v2); SGLang baseline | Compressing the **running** recurrent state costs up to 11 points of reasoning accuracy. Int8 **resting** checkpoints for prefix caching preserve fp32 accuracy (they prove the recurrence contracts a one-off rounding) | llama.cpp keeps the running state in F32 (`llama-model.cpp:2490–2491, 2741–2742`, `recurrent_type_r/s = GGML_TYPE_F32`) [SRC]. So **state quantisation is excluded** as the cause in llama.cpp. Our sidecar must never lower it | [AR] + [SRC] |
| 2609.30950 Chen & He (25 Sep 2026) | Low-bit recurrent *states* | State-quantisation error persists according to per-channel decay; Gramian-based bit allocation | Relevant only if we ever quantise state. We do not | [AR] |
| Qwen's own quantised Qwen3.5 releases (HF configs, fetched 2026-12-15) | 27B and 35B-A3B GPTQ-Int4 and FP8 | GPTQ-Int4 `dynamic` excludes every `.*attn.*` module (full attention **and** `linear_attn`), plus shared experts, MTP and visual. FP8 keeps `linear_attn.conv1d`, `in_proj_a` and `in_proj_b` in BF16. No ablation is published; no official 2B/4B quants exist | The vendor protects the whole attention/DeltaNet block at 4 bits. That is cheap insurance on the 2B (GF.2.2) | [AR, vendor practice] |

**llama.cpp hybrid multi-turn mechanics [SRC].**
- Partial removal of a sequence's tail (`seq_rm`) for recurrent memory works only through per-token snapshots (`n_rs_seq`, `include/llama.h:370`, marked **[EXPERIMENTAL]**, default 0). Otherwise it returns false, and the prompt must be re-processed from scratch or from a context checkpoint.
- The server has `--ctx-checkpoints` / `--swa-checkpoints` (`common/arg.cpp:1701`) and `--cache-ram` (`:1719`, `0` disables).
- So a multi-turn conversation on a hybrid follows a **different code path from a transformer**: restore from a state checkpoint, or fully re-prefill. Our Rust sidecar will not get the server's checkpoint logic for free. It has to save and restore sequence state itself (`llama_state_seq_*`) [OD].

**Revised hypothesis ranking for the Bolt-card hybrid Tau2 drops [OD].**
1. **Thin-margin amplification at small scale.** 2607.27275 shows the mechanism and its dependence on baseline failure propensity. The 2B is at 61.48, not 90+.
2. **Engine-path confound.** The Q4 cards run on llama.cpp; the BF16 reference is likely a different engine. This was raised in FC.3 and is still unresolved. 2609.04098 §6 shows engine bugs that hit only hybrid blocks.
3. **Single-run noise plus cache-state divergence** (2609.04748). It can move individual episodes, but probably not by −25 points.
4. **Architecture-intrinsic fragility of GDN weights at 4 bits.** It is **less likely** than FC.3 implied: two same-engine studies at 9–27B show none. It is not excluded at 2B.
5. **Recurrent-state precision.** Excluded in llama.cpp (F32).

#### GF.2.2 Parameter breakdown and the cost of protecting attention and DeltaNet [OD]

Computed from Hugging Face `config.json`:
- 2B: h 2048, 24 layers, every 4th full attention with output gate, 16 linear key/value heads of dim 128.
- 4B: h 2560, 32 layers, 16 key / 32 value linear heads.
- Both: vocab 248,320, tied embeddings.

```
2B: full-attn/layer 14.68M x6, GDN/layer 21.06M x18, MLP/layer 37.75M, emb 508.6M, total 1.882B;
    attn+GDN 467M = 24.8% of total, 34.0% of non-embedding
4B: full-attn/layer 36.70M x8, GDN/layer 42.14M x24, MLP/layer 70.78M, emb 635.7M, total 4.206B;
    attn+GDN 1305M = 31.0% of total, 36.6% of non-embedding
2B mix MLP Q4_K / attn+GDN Q8_0 / emb Q6_K: 1.423 GB (Q4_K_M 1.281, Q5_K_M 1.435, Q6_K 1.575, Q8_0 2.012)
4B same mix: 3.182 GB (Q4_K_M 2.741, Q6_K 3.526)
2B alpha+beta params total: 1.18M (F16 cost 2.36 MB)
```

**`llama-quantize` override for the mix [OD; tensor names checked in `gguf-py/tensor_mapping.py` and `llama-arch.cpp`; not run]:**

```
llama-quantize --imatrix imatrix.dat \
  --tensor-type "attn_(q|k|v|output|qkv|gate)=q8_0" --tensor-type "ssm_out=q8_0" \
  --tensor-type "ssm_(alpha|beta)=f16" --token-embedding-type q6_k --output-tensor-type q6_k \
  model-f16.gguf model-mix.gguf Q4_K_M
```

**Retargeting ledger row 10.** The body suggested F16 `ssm_alpha`/`ssm_beta`. That costs nothing (2.4 MB), but 2609.04098 Table 3 says it is not where the error lives. If only part of the block can be protected, protect `attn_qkv`, `attn_gate` (z) and `ssm_out` [AR at 27B NVFP4; transfer to 2B GGUF is OD].

#### GF.2.3 Test that separates the causes

**Stage A** settles the question for the 2B.

| Arm | Engine | Weights | Prompt cache | Purpose |
|---|---|---|---|---|
| A1 | vLLM | BF16 | prefix caching off | Reference, like the Bolt BF16 |
| A2 | llama.cpp | BF16 GGUF | `cache_prompt:false`, `--cache-ram 0` | Engine effect = A1 − A2 |
| A3 | llama.cpp | BF16 GGUF | defaults (cache on, checkpoints on) | Cache path effect at full precision |
| A4 | llama.cpp | Q8_0 | off | Near-lossless weight control |
| A5 | llama.cpp | Q4_K_M | off | Weight-quantisation effect = A2 − A5 |
| A6 | llama.cpp | Q4_K_M | on | Cache × quantisation interaction (A5 vs A6) |

**Stage B** runs only after A.
- More 2B arms: Q6_K (off); the mix from GF.2.2 (off); Q4_K_M with Q8_0 only on `attn_qkv`/`attn_gate`/`ssm_out` (off).
- Qwen3.5-4B and **Gemma-4-E2B (transformer control)**, each at A2, A5 and A6.

**Protocol.**
- Use the τ² leaderboard frame of 278 tasks (50/114/114), k = 3 trials per task.
- Hold one user simulator fixed at full precision across arms, as 2607.27275 does.
- Use batch 1 and one slot per server instance; batching changes numerics (2609.04748 RQ1).
- Use a fresh server per arm and per trial order.
- Use the same chat template, grammar and sampler everywhere.

**Metrics.**
- pass^1 and pass^3.
- Process channels (2607.27275):
  - tool-name hallucination rate;
  - argument/entity error rate;
  - success re-scored at an error budget of K = 2;
  - turns per task;
  - thinking tokens.
- **Teacher-forced per-turn KLD:** replay A1's trajectories through each GGUF arm, bucketed by turn index and by tool-name/argument token positions.
  - KLD rising with turn index points to state or cache.
  - Flat KLD points to weights.

**Decision rules [OD].**
- A2 ≪ A1: fix the engine path before any format decision.
- A5 ≪ A2 while A4 ≈ A2:
  - It is weight quantisation.
  - If the mix arm recovers it, ship the mix.
  - If only Q8_0/Q6_K recovers it, the 2B agent tier needs ≥Q6_K or QAD.
- A6 ≪ A5: the cache path is at fault. Then build and test our sidecar's state save/restore against cache-off on every release (a parity test).
- Gemma control flat while Qwen drops at the same scale: the fragility is architecture-specific at small scale. Weigh a transformer base for the agent tier.

**Power** (`gapfill.py`; ICC ρ is assumed):

```
tau-style T=278 k=3 rho=0.4: Deff 1.8, n_eff 463, unpaired MDE(80%) 9.0 pt
tau-style T=278 k=3 rho=0.6: Deff 2.2, n_eff 379, unpaired MDE(80%) 10.0 pt
tau-style T=278 k=3 rho=0.8: Deff 2.6, n_eff 321, unpaired MDE(80%) 10.8 pt
```

- Stage A resolves the −25.6 (2B) and −13.3 (4B) card effects.
- It cannot resolve 5-point effects. Use paired-by-task analysis, the process channels and KLD for those, or scale up (GF.4).

**Cost [OD, UNVERIFIED throughput].**

```
stage A: 6 arms x 278 tasks x 3 trials = 5,004 episodes; at ~8k agent tokens/episode = 40.0M tokens
-> 27.8 GPU-hours at 400 tok/s aggregate, 13.9 at 800 tok/s (2B, several single-slot servers per 24 GB GPU)
```

- Add the user-simulator cost.
- Stage B is about 2× Stage A.
- It is cheap next to one QAD run (§5.3), and it decides whether QAD is even the right fix.

### GF.3 MoE expert offload and the honest 20B comparator

#### GF.3.1 Mechanism [SRC]

- `common/arg.cpp:2763–2776`:
  - `-cmoe, --cpu-moe`: "keep all Mixture of Experts (MoE) weights in the CPU".
  - `-ncmoe, --n-cpu-moe N`: the same for the first N layers.
  - Both are implemented as `tensor_buft_overrides` on the `_exps` tensors.
- `--op-offload` defaults to on (`:2950–2952`, `llama-context.cpp:3790`). With it, large-batch expert matmuls may be run on the GPU by copying the CPU-resident weights over PCIe.
- The batch threshold that triggers this was not verified, because the CUDA backend source is not in the extract [UNVERIFIED].
- These are llama.cpp CLI/server options. A Rust embedding would need `tensor_buft_overrides` exposed by the binding [UNVERIFIED for `llama-cpp-2`]. That does not matter for a benchmark arm, which can use `llama-server`.

#### GF.3.2 gpt-oss-20b bytes and speed [AR + OD]

Inputs from 2508.10925 (gpt-oss model card, Aug 2025):
- Table 1: 24 layers; MLP 19.12B, attention 0.64B, embed+unembed 1.16B; total 20.91B, active 3.61B; checkpoint 12.8 GiB.
- §2: 32 experts, top-4, residual 2880; MoE weights in MXFP4 at 4.25 bits/param; alternating dense and 128-token banded attention; 64 query heads of dim 64, 8 KV heads.
- The GGUF size is 12.11 GB (FC.1).

```
expert params 19.11B (Table 1 MLP 19.12B incl. router/bias); MXFP4 bytes 10.15 GB
non-expert part of 12.11 GB GGUF: 1.96 GB for 1.80B params -> 8.7 bpw
KV per token (12 dense layers, f16): 24576 B = 24 KiB; at 32k ctx 0.75 GiB
active expert bytes per token: 1.269 GB; active params 2.39B
  decode upper bound at 30 GB/s host BW: 23.6 tok/s
  decode upper bound at 40 GB/s host BW: 31.5 tok/s
  decode upper bound at 60 GB/s host BW: 47.3 tok/s
  3000-token prompt, ubatch 512, all experts copied per ubatch at 12 GB/s: 5.1 s of PCIe copy
  3000-token prompt, ubatch 512, all experts copied per ubatch at 25 GB/s: 2.4 s of PCIe copy
  GFLOP/token: gpt-oss-20b experts 4.78 vs 2B non-embedding 2.75; CPU short-turn prefill ratio 0.57x of the 2B's rate
  GPU need with --cpu-moe at 32k ctx: 1.96 + 0.81 KV + ~0.8 buffers = 3.6 GB; spare on 5.2 GB usable: 1.6 GB -> 3 expert layers could stay on GPU
```

**Reading [OD].**
- On a 6 GB GPU, `--cpu-moe` (or `--n-cpu-moe 21`) fits gpt-oss-20b with 32K context.
- **≈10.2 GB of expert weights sit in system RAM.** On a 16 GB Windows laptop (idle 3–4 GB, app 0.3–0.6 GB, per §6.4) that leaves ≈1–2.5 GB. It runs, but it will page under ordinary multitasking. On a 32 GB machine it is comfortable.
- Decode is bounded by host bandwidth to ≈24–47 tok/s. Real throughput is lower: CPU compute, plus per-layer GPU↔CPU synchronisation on 24 layers [UNVERIFIED; must be measured].
- **Short tool turns** are computed on the CPU at ≈0.57× the 2B's CPU prefill rate.
- **Long prompts** copy experts over PCIe (2.4–5.1 s per 3,000 tokens, plus compute). Ostinato (2611.11533, Nov 2026) reports exactly this behaviour at workstation scale:
  - llama.cpp's expert cache "copies tens of gigabytes over PCIe per turn";
  - cold experts are read at 87 GB/s by the CPU vs 25 GB/s over PCIe;
  - Ostinato cuts median tool-turn waits 2.5–6.6× on big MoEs [AR].
  - Its testbed is 4× RTX 4090D, not a laptop.
- **Against the 2B on the same 6 GB GPU** (fully resident; 50–135 tok/s decode per §8; prefill assumed at 3,000–8,000 tok/s):
  - Cold 3,000-token turn: offloaded gpt-oss-20b takes ≈2.8–5.8 s (PCIe copy plus ≈0.4–0.7 s of GPU compute at 20–40 TFLOPS effective). The 2B takes ≈0.4–1.0 s. So it is **≈3–15× slower to first token** [OD].
  - Decode: even at gpt-oss's bandwidth upper bound it is **≈1.1–5.7× slower** (50/47.3 to 135/23.6), and more in practice.
  - Short tool turns are worse still for gpt-oss, because they run on the CPU.
  - Even so, it is usable.

#### GF.3.3 Its capability (vendor numbers, 2508.10925 Table 3) [AR]

| Benchmark (accuracy %) | low | medium | high |
|---|---|---|---|
| AIME 2025 (no tools) | 37.1 | 72.1 | 91.7 |
| GPQA Diamond (no tools) | 56.8 | 66.0 | 71.5 |
| MMLU | 80.4 | 84.0 | 85.3 |
| HLE (no tools) | 4.2 | 7.0 | 10.9 |
| SWE-bench Verified | 37.4 | 53.2 | 60.7 |
| Tau-Bench Retail | 35.0 | 47.3 | 54.8 |
| Tau-Bench Airline | 32.0 | 42.6 | 38.0 |

- These were evaluated at native MXFP4 ("All evals were performed with the same MXFP4 quantization", HF card).
- Tau-Bench here is the original τ-bench, not τ², and the harness differs from NVIDIA's. **Do not compare these numbers with the Bolt-card Tau2 figures.**
- The licence is Apache-2.0 (HF card). That makes gpt-oss-20b both a comparator and an admissible distillation teacher. Its usage-policy terms were not re-read [UNVERIFIED].

#### GF.3.4 Ostinato in one line

A short tool turn on a large MoE touches most experts (51–74% on DeepSeek-V4-Flash). So offloaded MoE agents are bound by **host-memory bytes per turn**, not by active parameters. "3.6B active" does not mean "3.6B-model speed" [AR, 2611.11533 §2].

#### GF.3.5 Replacement text for §13 (this supersedes the body's §13 bullets and FC.1 row 24)

> **Can a 1–2B model beat 20B-class models here?** Not in raw intelligence. gpt-oss-20b (Apache-2.0, MXFP4-native, 3.6B active) runs on a 6 GB GPU with ≥16 GB RAM by keeping its experts in system RAM (`--cpu-moe`). There it scores AIME25 91.7 / GPQA-D 71.5 at high effort (vendor). No 1–4B model we can train matches that. What we can claim, and must measure:
> 1. Within the memory we allot to AI (≈2.5–3.5 GB on 8 GB laptops; ≈5 GB VRAM and ≤6–8 GB RAM elsewhere), a well-quantised 2B/4B is the most capable model that fits. gpt-oss-20b needs ≈12 GB.
> 2. On the same machine it answers ≈3–15× sooner on cold turns and decodes faster [OD, to be measured].
> 3. On our in-app tool tasks, with grammar and Rust-side computation, it matches or beats offloaded gpt-oss-20b on task success [hypothesis]. Run offloaded gpt-oss-20b (low and medium effort) as a reference arm in the harness (ledger row 1).
>
> If (3) fails, the honest product answer is an **opt-in "large local model" setting** for machines with ≥32 GB RAM, not a marketing claim.

### GF.4 Statistical power for the evaluation protocol (§11)

**Why the body's numbers are only half the story.**
- The body sizes n so that the 95% CI half-width equals the effect. That is 50% power. `gapfill.py` checks it with the exact McNemar formula (Connor 1987: n = [z_{α/2}√d + z_β√(d−δ²)]² / δ²):

```
power of the body's sizes (2-pt effect): n=480 d=5%: 50%, n=960 d=10%: 50%, n=1921 d=20%: 50%
```

- Half of all real 2-point regressions would ship unseen.

**Corrected sizes** (two-sided α = 0.05; d = discordant-pair rate; unpaired p = 0.6):

```
power 80% effect 1 pt: paired d=5/10/20%: 3,922 / 7,847 / 15,695 | unpaired per arm (p=0.6): 37,675
power 80% effect 2 pt: paired d=5/10/20%: 979 / 1,960 / 3,922 | unpaired per arm (p=0.6): 9,419
power 80% effect 3 pt: paired d=5/10/20%: 434 / 870 / 1,742 | unpaired per arm (p=0.6): 4,186
power 80% effect 5 pt: paired d=5/10/20%: 155 / 312 / 626 | unpaired per arm (p=0.6): 1,507
power 90% effect 2 pt: paired d=5/10/20%: 1,309 / 2,623 / 5,250 | unpaired per arm (p=0.6): 12,609
power 90% effect 5 pt: paired d=5/10/20%: 206 / 416 / 836 | unpaired per arm (p=0.6): 2,017
non-inferiority margin 2 pt, 80% power, paired d=5/10/20%: 773 / 1,546 / 3,091
non-inferiority margin 3 pt, 80% power, paired d=5/10/20%: 343 / 687 / 1,374
Bonferroni over 6 capabilities: paired 2 pt d=10% n=3,024 (vs 1,960)
smoke subset: 300 paired items, d=10%: power 0.78 for a 5-pt effect
```

**Multi-turn clustering.**
- Trials of the same task are correlated. Miller (2411.00640 §2.2, Table 4) finds clustered SEs up to 3× the naive ones on real evals.
- Resampling K answers per item cuts variance by at most the within-item share. In Miller's §3.1 example: 1/3 at K = 2, 1/2 at K = 4, with a ceiling of 2/3.

```
tau-style T=1100 k=3 rho=0.6: n_eff 1500, unpaired MDE(80%) 5.0 pt
tau-style T=2285 k=3 rho=0.6: n_eff 3116, unpaired MDE(80%) 3.5 pt     (2,285 = full tau2 telecom set, FC.1 row 15)
```

**Revised §11 protocol [OD].**
1. **Release gate = non-inferiority, paired.**
   - Per capability, test "compressed ≥ F16 − 2 points" at one-sided α = 0.05 and 80% power.
   - That needs ≈1,550 paired items at d ≈ 10%. Plan **≈2,000 items per capability** to absorb higher discordance.
   - With 6 capabilities, a Bonferroni-adjusted one-sided test (α = 0.05/6) needs ≈2,600 per capability at d = 10% (computed: 2,617). Holm needs at most that.
2. **Multi-turn gate:**
   - 3-point margin on pass^1.
   - Analysed paired by task, with task-clustered SEs (Miller §2.2).
   - ≥1,100 tasks × k = 3 (our scenario suite plus τ² telecom extras), **and** the process channels from GF.2.3.
   - The 278-task leaderboard frame alone only resolves ≈10-point effects.
3. **Nightly = distribution screen plus smoke.**
   - KLD on ≥200k in-app tokens, as in §11.2. It is continuous and per-token, so it is far more powerful than task accuracy.
   - A 300-item paired smoke set per capability (78% power for 5-point effects).
   - Only candidates that pass the KLD gates go to the full gate.
4. **Cluster** items generated from a shared template, and report the cluster count next to n.
5. **Report the MDE** next to every "no regression" claim.

### GF.5 A fine-tune schedule designed for quantisability

#### GF.5.1 Evidence [AR; pretraining unless noted]

**2510.06213**, Catalan-Tatjer, Ajroldi & Geiping, "Training dynamics impact post-training quantization robustness" (v2, 30 Jan 2026). It uses GPTQ at 3/4 bits on OLMo, OLMo2 (1–32B), SmolLM3-3B, Apertus-8B and others, plus controlled runs to 100B tokens.

- **§3:**
  - "once learning rates decay, validation loss and quantization error diverge, largely independent of training data scale".
  - In SmolLM3 the 4-bit error stays flat through 11T tokens of constant LR and spikes in the decay.
  - In OLMo2 it "rises sharply under steep linear annealing".
- **§3, SmolLM3 post-training stages** (the only post-training evidence):
  - mid-training amplifies 3-bit degradation;
  - SFT and APO reduce it;
  - the released model, a **weighted average of mid-training and APO weights**, degrades less than either ingredient.
  - These come from figures only (Fig. 3), with no table values.
- **§4.1:** after cool-down, runs of 10B–100B tokens reach comparable quantisation error. The spike tracks the decay, not the token count. **§4.2:** the "PTQ worsens with more data" trend of earlier work is largely confounded by the cosine schedule.
- **§5.1:** a higher peak LR gives lower quantisation error at similar validation loss. The cosine schedule's tiny final LR shows "sharp upward curvature near the end of training" at 3 bits.
- **§5.2 (160M model, 100B tokens, constant LR):**
  - LAWA checkpoint averaging falls short of LR cool-down in full precision;
  - **after 3-bit PTQ it matches or beats every cool-down**;
  - LAWA on OLMo-1B checkpoints improves both FP and quantised quality.
- **§5.3:** at equal loss, larger weight decay gives lower 3/4-bit error. The effect is smaller than the LR effect.

**2509.22935**, Dremov et al. (Apple), "Compute-Optimal Quantization-Aware Training" (v2, Feb 2026). Models are 86M–2.2B.

- The loss-optimal QAT fraction **grows** with tokens-per-parameter-byte. It is not a fixed 10%.
- §5 "QAT & Learning-Rate Cooldown Fusion": start QAT from the constant-LR phase, and do the cool-down inside QAT.
- Table 2, 4-bit, perplexity unfused → fused (wasted tokens saved as % of total):

| Model / tokens | Unfused | Fused | Tokens saved |
|---|---|---|---|
| 74M / 1.4T | 16.26 | 16.25 (−0.06%) | 2.2% |
| 163M / 901.3B | 13.51 | 13.49 (−0.15%) | 9.2% |
| 425M / 10.5B | 16.3 | 16.02 (−1.72%) | 9.6% |
| 425M / 31.8B | 13.9 | 13.76 (−1.01%) | 10.4% |
| 425M / 96.0B | 12.62 | 12.54 (−0.63%) | 13.6% |
| 816M / 281.9B | 11.07 | 11.02 (−0.45%) | 13.2% |

- It gains at 4 and 6 bits; results are mixed at 1–2 bits.

**Replication status.**
- Neither paper has been independently replicated as far as this pass could check.
- 2510.06213's controlled runs are 160M scale.
- None of it is measured on SFT/RL of an instruct model except the SmolLM3 stage curves.

#### GF.5.2 Will RL gains survive Q4 rounding? [OD]

```
E[absmax of 32] = 2.35 sigma -> Q4_0 step = 0.293 sigma; rounding noise sd = step/sqrt(12) = 0.085 sigma
  Q5 (32 levels): step ~ 0.147 sigma ; Q6 (64 levels): step ~ 0.073 sigma ; Q8_0 (256 levels): step ~ 0.018 sigma
  delta 0.1% of sigma: fraction of Q4_0 codes that move 0.003; per-weight SNR 0.06; coherent dot product over n=2048 inputs: SNR ~ 2.6
  delta 1.0% of sigma: fraction of Q4_0 codes that move 0.034; per-weight SNR 0.19; coherent dot product over n=2048 inputs: SNR ~ 8.5
  delta 3.0% of sigma: fraction of Q4_0 codes that move 0.102; per-weight SNR 0.34; coherent dot product over n=2048 inputs: SNR ~ 15.3
```

**Reading.**
- With round-to-nearest, a small fine-tuning delta δ moves only a fraction δ/step of the 4-bit codes, each by a whole step. That is unbiased on average, but noisy.
- Small RL updates are therefore **not erased** in aggregate. A coherent update over a 2048-wide dot product keeps an SNR of ≈3–15 for δ between 0.1% and 3% of the weight σ. But they are transmitted with sizeable extra noise.
- At Q6_K the step is 4× smaller.
- Real RL delta sizes for our recipe are unknown [UNVERIFIED].
- So this is an **empirical question per release**. Define **RL-gain retention** = (score of Q(RL) − score of Q(SFT)) / (score of RL − score of SFT) on the paired suite.

#### GF.5.3 Recipe for SFT and RL [OD; extrapolated from pretraining evidence]

1. **Schedule.** Warm-up → constant → short decay to **≥10% of peak, not ≈0**. Prefer a higher peak LR among configurations with equal validation loss. Prefer larger weight decay among configurations with equal loss.
2. **Checkpoints.** Save every ≈2–5% of steps through the constant and decay phases. Keep an EMA of weights during RL.
3. **Candidate pool.**
   - (a) the decayed endpoint;
   - (b) LAWA over the last 5–10 constant-phase checkpoints;
   - (c) the average of (a) and (b), SmolLM3-style.
   - **Select on quantised metrics:** KLD of each candidate's Q4_0/mix/Q6_K GGUF against the shared F16 reference, plus the paired smoke suite. Do not select on FP loss.
4. **QAD (§5, §9.2).** Branch QAD from the **pre-decay** checkpoint and run the decay inside QAD (fusion). Size the QAD fraction with 2509.22935's tokens-per-parameter-byte rule instead of a fixed 10%.
5. **After every RL stage,** measure RL-gain retention at the shipped format. If it is below 80% on any capability, run QAD after RL, or move that tier to Q6_K or the mix.
6. **Cost.** Steps 1–3 cost ≈0 extra GPU time (storage plus evals). Decide them before the first training run: they cannot be retrofitted.

### GF.6 Revised ranked technique ledger (supersedes FC.7)

The baseline is unchanged: Q4_K_M PTQ with a generic or no imatrix. Gains are on a 0–100 scale.

| Rank (FC.7) | Technique | Change vs FC.7 | Expected gain | Evidence | Gate / cost |
|---|---|---|---|---|---|
| 1 (1) | **Same-runtime measurement harness**: F16 GGUF reference; KLD on in-app traces and tool tokens; paired **non-inferiority** gates at 80% power (≈2,000 items per capability); multi-turn ≥1,100 tasks × k=3 with process channels; cache state controlled; **offloaded gpt-oss-20b as a reference arm** | Sizes doubled; non-inferiority; process metrics; comparator arm | None directly; makes everything below decidable | Strong (statistics) | Must exist first |
| 2 (new) | **CPU build-flag audit and runtime dispatch**: `dynamic-backends` (all CPU variants) or explicit AVX2/FMA/F16C + `GGML_LLAMAFILE=ON`; no `SOURCE_DATE_EPOCH` or cross-compile trap; log system info; CI assertion | New | Avoids a possible multiple-× CPU prefill loss and SIGILL on old CPUs [OD] | Strong (source) | ≈0 cost |
| 3 (2) | **Format choice per tier, with in-domain imatrix**. x86 candidates: Q4_0, Q4_K_M, **Q4_K + Q8_0 attention/DeltaNet mix (1.42 GB)**, Q5_K_M, Q6_K. Apple: Q6_K/Q5_K_M. GPU: 4B Q5_K_M/Q6_K | Q8_0 **dropped** for the 2B on 8 GB x86 (decode 9.9 tok/s); mix added as the lead x86 candidate; Q6_K is the slowest x86 prefill | +1.7 to +2.2 over Q4_K_M (LFM3, single run); the mix may match Q5_K_M quality at ≈1.4× its x86 prefill [OD] | Moderate | `llama-bench` on shipped flags; GF.1.4 cold/warm timers |
| 4 (3) | **Hybrid multi-turn diagnostic**, Stage A (6 arms) then Stage B, per GF.2.3 | Concrete design; prior for "architecture is fragile" lowered | Diagnostic | n/a | ≈14–28 GPU-hours + user simulator; gate for agent-tier format and base choice |
| 5 (6) | **Quantisation-aware fine-tune schedule**: no anneal to ≈0; LAWA/EMA; select on quantised metrics; RL-gain retention | Moved up; recipe and retention metric added | +0.2 to +1 after quantisation (pretraining-scale evidence); protects RL gains | Moderate (pretraining; one post-training observation) | ≈0; decide before training |
| 6 (4) | Grammar-constrained decoding | Unchanged | Validity → 100% | Strong | — |
| 7 (5) | Bigger model at 4–6 bits on GPU and Apple tiers | Unchanged; the 2607.27275 same-engine data softens the Tau2 caveat for larger hybrids | +10 to +15 (one harness) | Moderate | After rank 4 |
| 8 (7) | QAD into exact llama.cpp Q4_0, **with cool-down fusion** (2509.22935) | Fusion added | +1.2 over Q4_K_M measured once; fusion saves 2–14% of QAD tokens at 4 bits | Moderate | Only if rank 3 fails size/speed or RL retention < 80% |
| 9 (8) | Length control under quantisation | Unchanged | CoT −12 to −23% | Moderate | ≤+10% thinking tokens |
| 10 (9) | KV f16 on the 2B; q8_0 beyond 32k or on the 4B. **Never quantise the running recurrent state** (2612.07603: up to −11 points) | State rule added | Avoids 0 to −1.4 (KV); avoids up to −11 (state) | Moderate | KLD at 32–128k |
| 11 (10) | Mixed-precision overrides, **retargeted to `attn_qkv`/`attn_gate`/`ssm_out` (+ full attention) at Q8_0**; `ssm_alpha`/`ssm_beta` F16 kept only because it is free | Target corrected (2609.04098 Table 3) | 0 to +1 | Weak-to-moderate (27B NVFP4 transfer) | KLD on tool tokens; Stage B arm |
| 12 (11) | Rotation-based PTQ via `prism.hadamard` | Unchanged | Unknown at Q4–Q6 | Weak | Spike only |
| 13 (12) | Recovery LoRA adapters | Unchanged | Unknown | Weak | — |
| 14 (13) | KV fake-quant in QAD / RL-QAT | Unchanged | Unknown | Weak | — |
| — | 3-bit PTQ of a larger model on 8 GB CPU; native ternary/binary | Still rejected / P2 | — | — | — |

### GF.7 Still unverified after this pass

- **Real CPU numbers.** No x86 laptop prefill or decode figure for Q8_0 vs Q6_K vs the mix on AVX2 (only an AVX-512 server's ratios). Measure them.
- **Offload speed.** gpt-oss-20b `--cpu-moe` on an actual 6 GB-GPU laptop: the speeds in GF.3.2 are bounds. The PCIe op-offload batch threshold is not read.
- **Same-engine 2B data.** Whether 2607.27275's "flat score at INT4" holds for 2B hybrids, and whether its AWQ checkpoints quantised the `linear_attn` modules. Its text does not say.
- **The Bolt cards' BF16 engine.** Which engine produced the BF16 reference is still unconfirmed (FC.3).
- **Binding exposure.** Whether `llama-cpp-2` exposes `tensor_buft_overrides` and `llama_state_seq_*` cleanly enough for our sidecar.
- **gpt-oss licence detail.** Its usage-policy text beyond Apache-2.0.

### GF.8 Sources (gap-fill)

**Primary papers (arXiv full-text HTML, fetched 2026-12-15).**
- 2607.27275 — Jang, Yang, Lim, Park. "Flat Score, Amplified Failures: How the Error Budget Masks Damage in Quantized LLM Agents." v1, 29 Jul 2026. Abstract, §Setup, Table 1.
- 2609.04098 — Kozyrev, Maiboroda. "Why Gated DeltaNet Survives 4-Bit Quantization." Sep 2026. Table 1, §5.2–5.4 (Table 3, Figs. 1–2), §6.
- 2609.04748 — Patodiya. "Same Request, Different Answer: Quantization Amplifies Cache-Induced Divergence in LLM Serving." v3, 5 Nov 2026. Abstract, §III-B, §III-E, §IV-B to IV-F, Table VII.
- 2612.07603 — Li, Lu, Gao. "Run Exact, Rest Compressed: Slot-Efficient Recurrent State Caching for Hybrid LLM Serving." v2, 7 Dec 2026. Abstract, Fig. 1.
- 2609.30950 — Chen, He. "Low-Bit Recurrent States in Hybrid Language Models." v1, 25 Sep 2026. Abstract.
- 2611.11533 — Zhu, Guo. "Ostinato: Low-Latency CPU–GPU MoE Inference for Local Agents." v2, 25 Nov 2026. Abstract, §1, §2.4, §4.1.
- 2508.10925 — OpenAI. "gpt-oss-120b & gpt-oss-20b Model Card." Aug 2025. Table 1, §2.1, Table 3.
- 2411.00640 — Miller. "Adding Error Bars to Evals." v1, 1 Nov 2024. §2.2, §3.1, §5, Table 4.
- 2510.06213 — Catalan-Tatjer, Ajroldi, Geiping. "Training dynamics impact post-training quantization robustness." v2, 30 Jan 2026. §3, §4.1–4.2, §5.1–5.3.
- 2509.22935 — Dremov, Grangier, Katharopoulos, Hannun. "Compute-Optimal Quantization-Aware Training." v2, 26 Feb 2026. §3, §5, Table 2.
- 2601.14277 — llama.cpp quantisation study, Jan 2026. Table 3 (CPU pp512/tg128).

**Source code [SRC].** `llama-cpp-sys-2` 0.1.161, vendored llama.cpp:
- `ggml/src/ggml-cpu/llamafile/sgemm.cpp:3896–4238`
- `ggml/src/ggml-cpu/ggml-cpu.c:46–48, 1311, 1393, 1748, 3651–3657`
- `ggml/src/ggml-cpu/repack.cpp:4925`
- `ggml/CMakeLists.txt:103–166`
- `CMakeLists.txt:165–166`
- `common/arg.cpp:1701, 1719, 2763–2776, 2950–2956, 3592`
- `src/llama-model.cpp:2490–2491, 2741–2742`
- `src/llama-context.cpp:3790`
- `include/llama.h:370`

Sibling copies:
- `llama-cpp-sys-2` 0.1.162 `build.rs` (`:527, 562–593, 620–660, 762, 1011–1018`)
- `ggml/src/CMakeLists.txt:489–538`
- `gguf-py/tensor_mapping.py` (master) and `src/llama-arch.cpp` for the Qwen3.5 tensor names

**Model metadata.**
- Hugging Face `Qwen/Qwen3.5-2B` and `Qwen3.5-4B` `config.json`.
- Qwen3.5-27B / 35B-A3B GPTQ-Int4 and FP8 `config.json` (`quantization_config`).
- `openai/gpt-oss-20b` model card (licence; MXFP4 eval note).

**Secondary (sibling files, not re-verified here).** `rust-inference.md` §5.2 (ik_llama.cpp discussion #164 numbers); `base-models-2026.md:353`.

**Not reachable.** justine.lol (tinyBLAS write-up), github.com PR and discussion pages, and docs.rs. The web-search budget was exhausted.

**Arithmetic.** `work-quantization-intelligence/gf/calc/gapfill.py`. Earlier: `calc/samplesize.py` (FC.4).
