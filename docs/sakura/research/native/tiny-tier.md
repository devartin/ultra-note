# Tiny model tier for inline, context-aware features (dimension: tiny-tier)

Date: 2026-12-15. Scope: post-1.0 planning only. AI is out of scope for v1.0 (`docs/SPEC.md:141-148`, "Other: AI").
Method: model cards and configs through the Hugging Face API, llama.cpp master source and docs (raw.githubusercontent.com),
papers through `huggingface.co/papers/<id>.md`, plus read-only reading of this repository. No weights were downloaded and
nothing was benchmarked on this machine. Every number below either has a source or is marked **(estimate)** or
**(unverified)**.

---

## 0. Answer on one page

**What you asked for.** You want AI that is part of the app, not a chat window. It should be context-aware first, fast,
and never put wrong data into a sheet or database. A small, trainable model like Liquid's fits that. This report says
that is the right instinct, with one design rule that matters more than which model you pick:

> **The model proposes, Rust decides.** A tiny model never writes a number, a cell or a row directly. It proposes a typed
> operation, such as a filter tree, a formula, a category id or a span of text. Existing Rust code checks that operation
> (`Filter`/`Sort` serde types, the `emp-sheets` parser and function registry, `CategoryLearner`, the `nlp_dates`
> pattern). The app shows a live preview computed by the real engine. The user accepts it with one key, and it is one
> undo step.

This is how "can't give me wrong data" becomes an engineering property rather than a hope. Constrained decoding makes
every output parse, and Rust validation plus a preview catches the outputs that parse but are wrong. The app computes
numbers; the model only chooses *which* computation.

**Recommendation: both, as two tiers.**

1. **A separate tiny model (0.35–0.8B) that stays loaded.** It carries one small LoRA adapter per task. It serves
   everything keystroke-bound or click-bound: ghost-text completion (FIM), property and category suggestions,
   natural language to filter/sort, natural language to formula, titles and short summaries, and paste-to-fields
   extraction.
2. **A larger agent model (the 2B/4B tier from the sibling reports), loaded on demand.** It does multi-step, long-context
   work, also through adapters. It is *not* fast enough for as-you-type work on CPU laptops: Qwen3-1.7B decodes at
   60.8 tok/s even on a fast 12-core laptop CPU ([LFM2 report, Table 3](https://huggingface.co/papers/2511.23404)).
   Running every task on one base is therefore only viable on machines with a GPU.
3. **Deterministic Rust runs before both tiers.** Rules, payee history, the date parser and BM25 search answer most
   cases. The model is called only when they have no answer.

**Top two tiny candidates to compare head to head (both Apache-2.0):**

| Rank | Model | Why | Main doubt |
|---|---|---|---|
| 1 | **Qwen3.5-0.8B** (Feb 2026) | Apache-2.0. Same 248,320-token vocabulary as Qwen3.5-2B/4B (configs), so it shares a training pipeline and chat template with the likely agent tier, and can act as a speculative draft for it. Context 262K, FIM tokens present, built-in MTP. | 29% of its weights are the tied 248K-vocabulary embedding/LM head, which makes CPU decoding expensive. No measured CPU tok/s were found. Hybrid DeltaNet makes cache rollback on backspace harder. It was not verified that it was *trained* on FIM. |
| 2 | **Granite-4.0-350M / Granite-4.0-H-350M** (Oct 2025) | Apache-2.0. The card explicitly lists FIM completion and tool calling. Q4_K_M files are about 223 MB. Measured 225 tok/s (dense) and 135 tok/s (H) decode on a laptop CPU. The dense variant has simple KV truncation for backspace. | Released 2025, not 2026. Weaker general knowledge; it needs a fine-tune for every task. |
| Reference | **LFM2.5-350M / LFM2.5-1.2B / LFM3-1.7B** (Liquid, 2026) | The fastest and strongest tiny models measured (LFM2.5-350M: IFEval 76.96, BFCLv3 44.11; 313 tok/s CPU decode). This is the model family you named. | The **LFM Open License v1.0 does not license commercial use by any company with $10M+ annual revenue**. The licence ends automatically on breach. Use it only with a signed commercial licence from Liquid. |

**Speed budget, in short.** With the stable part of the prompt cached, a 350M model on a fast laptop CPU produces a
10-token suggestion in about **55–90 ms**. A 0.6–1.2B model takes **about 105–125 ms**, and a 1.7B model about 200 ms.
These are computed from measured rates. On a budget 4-core laptop, assume 2–3× slower **(estimate)**. So true
as-you-type ghost text on the default CPU target means **the 350M class**; 0.8B is fine on Apple Silicon, a GPU, or for
tasks that run on Enter rather than on every keystroke (filters, formulas, titles).

---

## 1. What the tiny tier is for, mapped to your words

| You said | What it means in practice | Where it is handled |
|---|---|---|
| "context aware … context to be number one" | Every call gets a prompt assembled in Rust from the page title and outline, neighbouring blocks, linked pages, the DB schema and nearby rows, sheet headers and selection, and recent edits, under a token budget | §10 |
| "performance as well" | p95 under 150 ms for ghost text on the reference laptop; no work while idle; typing never waits on the model | §4, §7 |
| "can't make any mistakes … wrong data in spreadsheets" | The model never writes values. It proposes typed operations; grammar, Rust validation, a live preview and abstention stand between it and the data | §6, §11 |
| "more integrated … not a chat bot" | Ghost text, suggestion chips, a filter bar and formula bar that understand plain language, paste-to-fields, title placeholders. No chat panel | §11 |
| "more agentic and native" | The agent tier uses the same IPC commands the UI uses, shows a plan as a diff, and applies it as one undo group | §11.3, §13 |
| "smaller model … like the liquid … that we can train" | A 0.35–0.8B base with per-task LoRA adapters trained on our own synthetic data. Liquid's models are the speed reference, but licence-gated | §2, §3, §5 |

---

## 2. Candidates

All metadata comes from the Hugging Face API, model cards and configs (links in Sources). GGUF sizes come from HF repository
file listings (`/api/models/<repo>/tree/main`) and are **weights only**.

| Model | Released (HF createdAt / card) | Params | Licence | Architecture | Context | FIM | Tool / structured | GGUF Q4_K_M / Q8_0 |
|---|---|---|---|---|---|---|---|---|
| **Qwen3.5-0.8B** | 2026-02-28 | 873M (vocab 248,320 × 1024 tied, so about 254M are embedding) | Apache-2.0 | Hybrid: 6×(3×Gated DeltaNet + 1×Gated Attention), 24 layers, MTP; also has a vision encoder | 262,144 | `<\|fim_prefix\|>/<\|fim_suffix\|>/<\|fim_middle\|>` tokens exist; FIM training **unverified** | Qwen tool template; IFEval 59.94, BFCLv3 35.08 (non-thinking, as reported on Liquid's card) | 532 MB / 812 MB (unsloth) |
| **Granite-4.0-H-350M** | created 2025-10-07, card says Oct 28 2025 | ~350M | Apache-2.0 | Hybrid Mamba-2 + attention | (see card) | Card lists "Fill-In-the-Middle (FIM) code completions"; `<\|fim_*\|>` tokens | OpenAI-schema tool calling; BFCLv3 43.07 (Liquid card) | 223 MB / 366 MB |
| **Granite-4.0-350M** (dense) | same | ~350M | Apache-2.0 | Dense transformer | (see card) | as above | as above | (not listed here; similar size) |
| Granite-4.0-H-1B / 4.0-1B | same | ~1–1.6B (exact counts not checked; the GGUF sizes suggest 1.5–1.6B) | Apache-2.0 | hybrid / dense | | as above | as above | 901 MB / 1,024 MB |
| **MiniCPM5-1B** | 2026-05-21 | 1.08B (679.5M non-embedding) | Apache-2.0 | Plain Llama-style, 24 layers, GQA 16Q/2KV | 131,072 | FIM tokens present; training **unverified** | (not evaluated here) | 688 MB / 1,154 MB |
| **LFM2.5-350M** | 2026-03-31 | 354M | LFM Open License v1.0 | 16 layers: 10 double-gated short convolution + 6 GQA; 28T tokens | 32K | FIM tokens; FIM was pretrained on **code only** (LFM2 report) | IFEval 76.96, BFCLv3 44.11, BFCLv4 21.86; Pythonic or JSON tool calls | 229 MB / 379 MB |
| LFM2.5-230M | 2026-06-24 | 229.7M | LFM v1.0 | 14 layers (8 conv + 6 GQA); 19T tokens | 32K | as above | | (not listed) |
| LFM2.5-1.2B-Instruct | 2026-01-06 | 1.17B | LFM v1.0 | 16 layers, as above | 32K | as above | BFCLv3 table on card | 731 MB / 1,246 MB |
| LFM3-1.7B | 2026-10-23 | 1.73B | LFM v1.0 | LFM3 hybrid | 256K | (not checked) | "designed for local agents, tool calling, structured outputs" | 1,100 MB / 1,846 MB |
| Gemma 3 270M / 1B IT | 2025-07-30 / 2025-03-10 | 270M / 1B | Gemma Terms of Use (not OSI) | dense | (not checked) | none found | FunctionGemma-270M variant for function calls | — |
| Qwen3-0.6B / 1.7B | 2025-04-27 | 0.6B / 1.7B | Apache-2.0 | dense | (not checked) | FIM tokens | yes | — |
| SmolLM2-360M | 2024 | 360M | Apache-2.0 | dense | (not checked) | no FIM tokens | weak | — |

**Excluded:**
- MobileLLM-R1/R1.5/Pro and MobileMoE: FAIR non-commercial licence.
- Llama-3.2-1B: Llama 3.2 licence with a naming clause.
- EXAONE: non-commercial.
- Gemma 4 E2B: 5.1B parameters including embeddings, so not tiny.
- AllenAI olmicro (Nov 2026): base models only.
- Falcon-H1-Tiny: Falcon licence; possible, but not evaluated.

**Specialised Liquid variants** worth knowing about, all under the same licence caveat:
- LFM2-1.2B-Extract (2025-08-22), LFM2-350M-Extract (2025-09-03), LFM2-1.2B-Tool, LFM2-1.2B-RAG.
- LFM2.5 encoders (spell-checker, PII detector, prompt router; Jun–Jul 2026).
- The d1 decision models (§9).

They show that the "one tiny base plus a narrow fine-tune per job" approach is what the leading tiny-model vendor ships
for itself.

**FIM caveat for prose (important).** Every candidate's FIM ability, where documented, is for **code**:
- the LFM2 report says "For code data, 50% of examples use a fill-in-the-middle (FIM) objective";
- the Granite card says "FIM code completions".

Ghost text in notes needs a **prose FIM adapter**. The data is cheap to make: cut random spans from any text and ask
the model to fill them (the standard FIM transform). Do this for whichever base is chosen.

---

## 3. Licences

| Licence | Models | Commercial use in a paid desktop app | Publish a fine-tune under our own name | Notes |
|---|---|---|---|---|
| Apache-2.0 | Qwen3.5, Qwen3, Granite 4.0, MiniCPM5, SmolLM2, Gemma 4 | Yes | Yes. Keep the LICENSE and NOTICE, and mark modified files | Patent grant. Cleanest option |
| **LFM Open License v1.0** | All LiquidAI LFM2/2.5/3, d1 | **Only for entities under $10M annual revenue** | Yes, renaming is allowed (§4 requires a licence copy, change notices and retained notices; §7 grants no trademark rights) | §5(b): "Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement." §11 ends the licence automatically on breach. **Open question:** whether a large company's employees using a shipped app commercially counts as that company's "use of the Work". Get legal advice, or a commercial licence from Liquid |
| Gemma Terms of Use | Gemma 3, FunctionGemma | Allowed under the ToU | Allowed with flow-down terms (not reviewed in detail here, **unverified**) | Custom terms rather than OSI; prefer Gemma 4 (Apache) if Gemma is wanted |
| FAIR non-commercial | MobileLLM-R1/Pro | No | No | Excluded |

Source for the LFM terms: [LICENSE](https://huggingface.co/LiquidAI/LFM2.5-350M/raw/main/LICENSE). The threshold text is
"annual revenue of 10 million United States dollars ($10,000,000) or more".

**Practical answer on "the liquid model":** LFM2.5-350M is the best tiny model measured for structured and tool work, and
the fastest on CPU. It is a reasonable choice **only** with a commercial agreement, or if the business will stay below the
threshold *and* legal review accepts the end-user question. Otherwise, use it as the bar the Apache candidates must reach.

---

## 4. Latency: measured data and the 100–200 ms budget

### 4.1 Measured CPU throughput (primary source)

LFM2 technical report ([arXiv 2511.23404](https://huggingface.co/papers/2511.23404)). Setup: llama.cpp, Q4_0, CPU
backend, batch 1. Prefill is tok/s for a 1K or 4K prompt; decode is tok/s after a 1K or 4K prefix.

**AMD Ryzen AI 9 HX 370 (12-core laptop CPU), Table 3:**

| Model | Prefill 1K | Prefill 4K | Decode @1K | Decode @4K |
|---|---:|---:|---:|---:|
| LFM2-350M | 7,534 | 5,540 | 207.7 | 170.5 |
| Granite-4.0-350M | 5,499 | 2,938 | 225.0 | 166.2 |
| Granite-4.0-H-350M | 4,568 | 4,250 | 134.7 | 123.2 |
| LFM2-700M | 4,214 | 3,311 | 134.6 | 118.4 |
| Qwen3-0.6B | 3,594 | 2,204 | 116.0 | 53.4 |
| Gemma-3-1B | 3,972 | 3,809 | 103.6 | 99.3 |
| LFM2-1.2B | 2,784 | 2,302 | 99.7 | 89.0 |
| Llama-3.2-1B | 2,912 | 1,890 | 97.3 | 73.5 |
| Granite-4.0-1B | 1,823 | 1,256 | 64.5 | 43.6 |
| Granite-4.0-H-1B | 1,565 | 1,523 | 59.6 | 57.1 |
| Qwen3-1.7B | 2,019 | 1,491 | 60.8 | 38.5 |

**Galaxy S25 (Snapdragon 8 Elite) CPU, Table 2.** Used here as a lower-bound proxy for weak laptops:

| Model | Prefill 1K | Decode @1K | Decode @4K |
|---|---:|---:|---:|
| LFM2-350M | 1,067 | 194.1 | 143.8 |
| Granite-4.0-H-350M | 784 | 150.7 | 119.3 |
| Qwen3-0.6B | 318 | 76.7 | 41.8 |
| LFM2-1.2B | 335 | 69.8 | 55.5 |
| Gemma-3-1B | 377 | 67.5 | 67.1 |
| Qwen3-1.7B | 140 | 39.7 | 26.9 |

**Other vendor numbers:**
- LFM2.5-350M card: "313 tok/s decode on AMD CPU".
- LFM2.5-1.2B card: "239 tok/s decode on AMD CPU". On a Galaxy S25 Ultra (llama.cpp Q4_0, 1K prefill + 100 decode) it
  measured 335 prefill / 70 decode tok/s and 719 MB; Qwen3-1.7B measured 181 / 40 tok/s and 1,306 MB on the same setup.
- Liquid's blog (seen only as a search snippet; the site was blocked here, **unverified**) gives LFM2.5-350M at Q4 on a
  Ryzen AI Max 395+ CPU as 2.9K prefill and 313 decode tok/s, with 434 MB peak memory.

Measured CPU numbers for Qwen3.5-0.8B, MiniCPM5-1B or LFM3-1.7B were not found.

### 4.2 Budget anatomy for ghost text

Precedents and constraints:
- Gmail Smart Compose targeted "90th percentile latency to be under 60ms" and runs inference on nearly every keystroke
  ([arXiv 1906.00080](https://arxiv.org/abs/1906.00080)).
- Ultranote 1.0 rules: typing is "Instant (0 ms)", and there must be "No idle loops" and "no idle CPU"
  (`docs/design/ULTRANOTE-1.0.md:179`, `:189`, `:201`). The model must therefore never sit on the typing path, and
  nothing may run while the user is idle.

The pipeline, with a time for each step:

| Step | Time | Source |
|---|---|---|
| Debounce after the last key | 30–60 ms | (estimate, a tuning knob) |
| Rust context assembly from in-memory indexes | ≤ 2 ms | (estimate) |
| Tokenise the volatile tail | < 1 ms | (estimate) |
| Prefill new tokens only | new_tokens ÷ prefill rate | |
| Decode N tokens | N ÷ decode rate | |
| Render ghost text | | 1.0 micro tier: 100 ms opacity fade, or instant under reduced motion (`ULTRANOTE-1.0.md:180`) |

Cancel any generation still in flight on the next key.

### 4.3 Worked budget

Assumptions: 64 new prompt tokens and a 10-token suggestion (about 7 words). "Warm" means the stable prefix is cached;
"cold" means a 1K-token prompt from scratch. The HX 370 columns are computed from the measured rates in §4.1. The last
column is an estimate that divides by 2.5 for a budget 4-core laptop with dual-channel DDR4.

| Model (Q4_0) | Warm on HX 370 | Cold on HX 370 | Warm on budget laptop **(estimate)** |
|---|---:|---:|---:|
| LFM2-350M | 8.5 + 48 = **57 ms** | 181 ms | ~140 ms |
| Granite-4.0-350M | 11.6 + 44 = **56 ms** | 226 ms | ~140 ms |
| Granite-4.0-H-350M | 14 + 74 = **88 ms** | 293 ms | ~220 ms |
| Qwen3-0.6B | 18 + 86 = **104 ms** | 364 ms | ~260 ms |
| Gemma-3-1B | 16 + 97 = **113 ms** | 349 ms | ~280 ms |
| LFM2-1.2B | 23 + 100 = **123 ms** | 459 ms | ~310 ms |
| Qwen3-1.7B | 32 + 164 = **196 ms** | 660 ms | ~490 ms |
| Granite-4.0-1B | 35 + 155 = **190 ms** | 704 ms | ~475 ms |

**Qwen3.5-0.8B (estimate).** CPU decode is roughly limited by memory bandwidth ÷ bytes read per token. Its Q4_K_M file is
532 MB, against 229 MB for LFM2.5-350M and 223 MB for Granite-H-350M. So expect roughly **0.4–0.5× the decode rate of
the 350M models**: about 85–110 tok/s on an HX 370, and about 40–50 tok/s on a 25–30 GB/s budget laptop. Warm ghost text
would then take about 110–140 ms on the HX 370 and 230–300 ms on a budget laptop. DeltaNet CPU kernels may make this
worse. **This must be measured before committing.**

**6 GB GPU (RTX 4050/3060 laptop class), estimate.**
- Bandwidth is 192–336 GB/s, so a ≤ 1B Q4 model is limited by kernel-launch overhead and plausibly decodes at
  150–400 tok/s.
- Prefill runs at thousands to tens of thousands of tok/s.
- Warm suggestions should take 25–80 ms.
- No verified measurements were found.
- Possible wake-up latency of a discrete GPU after idle on hybrid-graphics laptops is **unverified**.

**Apple Silicon.** The only number seen is about 137–140 tok/s baseline decode for LFM2.5-1.2B on an M4 Max (DSpark card,
precision not stated). Base M-series chips have much lower bandwidth, so expect less **(estimate)**.

### 4.4 What follows

- **Ghost text on CPU-only laptops needs the 350M class**, a warm cache and short outputs: 6–12 tokens, stopping at a
  word or sentence boundary. 0.6–1.2B models fit on fast CPUs, Apple Silicon and GPUs.
- **Run the tiny model on the CPU (or Metal) by default**, even when a discrete GPU exists. That keeps the GPU's memory
  for the agent tier and avoids contention when both run at once. Make this a setting and measure it (recommendation,
  not a sourced fact).
- **Non-keystroke tasks have a looser budget.** Natural language to filter or formula runs on Enter: 30–120 output
  tokens with a 300–800 ms target, shown behind a skeleton and a live preview. Category or property suggestions are 1–3
  tokens, or a single forward pass with a decision model (§9), so they are dominated by prefill and take tens of ms.
- **Prefill is the hidden cost.** A cold 1K prompt costs 130–700 ms on the HX 370 (table above). Caching (§7) is not
  optional.

---

## 5. Accuracy: how far fine-tuning closes the gap

| Evidence | Finding | Source |
|---|---|---|
| FunctionGemma 270M | Fine-tuning raised Mobile Actions accuracy from 58% to 85% | [deepmind.google/models/gemma/functiongemma](https://deepmind.google/models/gemma/functiongemma/), [ai.google.dev mobile-actions](https://ai.google.dev/gemma/docs/mobile-actions) |
| FLAME (AAAI 2024) | A **60M** model trained for Excel formulas beats Codex-Davinci (175B), Cushman (12B) and CodeT5 in 10 of 14 formula repair and completion settings | [arXiv 2301.13779](https://arxiv.org/abs/2301.13779) |
| LoRA Land | 310 LoRA fine-tunes (10 bases ≤ 8B, 31 narrow tasks): "4-bit LoRA fine-tuned models outperform base models by 34 points and GPT-4 by 10 points on average" | [arXiv 2405.00732](https://huggingface.co/papers/2405.00732) |
| Distil Labs benchmark | 12 small models × 8 tasks. Qwen3-4B-Instruct-2507 matches or beats the teacher on 7 of 8. Below 2B, Llama-3.2-1B and Qwen3-0.6B "gain the most from fine-tuning". LoRA rank 64, 4 epochs | [distillabs.ai blog](https://www.distillabs.ai/blog/we-benchmarked-12-small-language-models-across-8-tasks-to-find-the-best-base-model-for-fine-tuning) |
| JetBrains Full Line Code Completion | A **100M** LLaMA-like model, local, served by a native llama.cpp-based server, with hidden-state caching that significantly speeds up more than 90% of real cases. 1.3–1.5× more code produced through completion | [arXiv 2405.08704](https://arxiv.org/abs/2405.08704) |
| Apple Foundation Models 2025 | One on-device base of about 3B, with features shipped as **LoRA adapters** (rank 32 toolkit). An adapter is tied to one base version | [arXiv 2507.13575](https://huggingface.co/papers/2507.13575) |
| Zed edit prediction | A 7B fine-tune (Qwen2.5-Coder-7B) trained with SFT and DPO on a published dataset, served with n-gram speculation because "many of the tokens are already present in the prompt" | [zed-industries/zeta](https://huggingface.co/zed-industries/zeta) |

**Reading.** On a narrow task with a fixed output language (a filter JSON shape, a formula grammar, a category id), a
fine-tuned 0.35–1B model gets close to, or beats, a general model ten to a hundred times larger. The gap stays larger
for open-ended writing, such as summaries or long completions. So:
- give the tiny tier short, structured outputs;
- send open-ended writing longer than a sentence or two to the agent tier;
- measure accuracy per adapter against held-out sets (§12) before shipping it.

---

## 6. Grammar-constrained decoding

**What it guarantees.** In a study of 0.6–4B models on 14 tasks with Outlines/XGrammar
([arXiv 2609.23742](https://huggingface.co/papers/2609.23742), Sep 2026):
- schema validity rose from 78.6–92.9% to **100%**;
- type coercion errors were rescued;
- but "instruction-semantic failures (e.g., multi-step function calling) remain CD-resistant", and "Schema conformance
  is necessary but not sufficient".

JSONSchemaBench (10K real schemas, [arXiv 2501.10868](https://huggingface.co/papers/2501.10868)) found Guidance
(llguidance) the best engine. It also found constrained decoding *improves* task accuracy by up to 4%, and grammar
compilation can overlap prefill.

**Cost.** llama.cpp's llguidance integration is built with `-DLLAMA_LLGUIDANCE=ON` and is written in Rust. Computing the
token mask takes about 50 μs on average for a 128K-vocabulary tokenizer, with p99 0.5 ms and a worst case of 20 ms. It
supports JSON Schema and Lark grammars ([docs/llguidance.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/llguidance.md)).
At 10–100 output tokens the overhead is negligible. Apple calls the same technique "guided generation" and says it "can
guarantee the structural correctness of tool calls by preventing hallucinated tool names"
([arXiv 2507.13575](https://huggingface.co/papers/2507.13575)).

**How it maps onto Ultranote's existing types.** Build grammars per request from live data, so the model *cannot* name
a property or function that does not exist.

| Task | Grammar built from | Validator after decoding | Code anchor |
|---|---|---|---|
| Natural language to filter | JSON Schema of `Filter` (untagged `and`/`or`/`cond`, "at most 3 levels deep"). `prop` limited to the property ids in this `DbSchema`. `op` limited to the `FilterOp` values valid for that `PropType`. `value` typed by `PropType`; select options limited to existing options | `serde_json::from_str::<Filter>` and the existing query path, then show the result count and first rows from the real query as a preview | `crates/emp-store/src/query/model.rs:885` (`FilterOp`), `:912-915` (`Filter`), `:221` (`PropType`), `:583` (`DbSchema`), `:1337` (`QueryRequest`) |
| Natural language to sort | `Sort` (`deny_unknown_fields`; `prop` may be `$created`/`$updated`/`$manual`) | serde | `query/model.rs:962` |
| Natural language to formula | A Lark grammar of the formula dialect with function names limited to `all_functions()`. Arity can be checked from `parse_signature_args` | `emp_sheets::parser::parse(src, dialect)`, then `lookup_function`/`is_supported`, then evaluate on the selection for a preview. DB formulas return `FormulaCheck { ok, type, error span, preview }` | `crates/emp-sheets/src/parser.rs:46`, `functions/mod.rs:208`, `:223`, `:228`, `:265`, `:299`; `query/model.rs:855` |
| Category suggestion | An enum of the existing category ids, plus `"none"` | Category exists, and the user's rules did not already decide | `crates/emp-finance/src/rules.rs:413` (`RuleSet::apply`), `:488-534` (`CategoryLearner`) |
| Dates in extracted fields | A free string slot | The Rust `nlp_dates` parser is authoritative ("this parser validates the result and is authoritative") | `crates/emp-store/src/life/nlp_dates.rs:1-12`, `:239` |

**What it cannot do.** A filter can be valid and still wrong: "over 500" might be turned into `Gte` instead of `Gt`. That
is why every structured suggestion is shown as a **preview computed by the engine** (the matching row count, a formula
result on the current cells) before it is applied, and why the model never writes values.

---

## 7. KV and prompt caching while the user types

### 7.1 Dense versus hybrid models

**Dense transformers** (Granite-4.0-350M, MiniCPM5-1B, Qwen3-0.6B) can truncate the KV cache to any position. After a
backspace, drop the tail and re-prefill a few tokens.

**Hybrid models** (Qwen3.5 DeltaNet, Granite-H Mamba, LFM conv) carry a recurrent state that cannot be rolled back.
llama.cpp works around this with *checkpoints*, which are restore points. From llama.cpp master (Dec 2026):
- `cache_reuse` is turned off for these contexts ("cache_reuse is not supported by this context, it will be disabled").
  See `tools/server/server-context.cpp`, around lines 1462–1471.
- If no checkpoint fits, the server logs "forcing full prompt re-processing due to lack of cache data (likely due to SWA
  or hybrid/recurrent memory …)" (around line 4293).
- Checkpoints are created at user-message boundaries, and **4 and 4 + n_ubatch tokens before the end of each prompt**
  (around lines 4512–4530, PR [#20288](https://github.com/ggml-org/llama.cpp/pull/20288)).
- They are kept with a minimum spacing of `--checkpoint-min-step` (default 8192) and capped at 32 per slot
  (`--ctx-checkpoints`) ([server README](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)).
- Issues around invalidation loops have been reported: #18497, #21383, #23322, #24587, #24714 and #20697.

### 7.2 Design for typing

1. **Order the prompt from stable to volatile.** Put the system/task header first, then the page title, outline and DB
   schema, then neighbouring blocks, and finally the cursor region. Use **suffix-prefix-middle (SPM)** FIM ordering so
   that typing only *appends* at the end of the prompt. llama.cpp has `--spm-infill` ("use Suffix/Prefix/Middle pattern
   for infill … as some models prefer this"). The model's adapter must be trained in the same order.
2. **Snapshot the state once, after the stable prefix.** In our own runtime (the sibling `rust-inference` report
   recommends a Rust sidecar on `llama-cpp-2`), save the sequence state after the stable segment. On each keystroke,
   restore it and prefill only the volatile tail of 30–150 tokens, which takes about 10–40 ms at measured 350M rates.
   This works the same for dense and hybrid models. The snapshot size for a 0.35–0.8B hybrid model is a few MB to tens
   of MB **(estimate**; the Tandem paper reports about 50 MiB per checkpoint for its model,
   [arXiv 2610.26660](https://huggingface.co/papers/2610.26660)).
3. **Cancel on every key.** Debounce for about 30–60 ms, abort any generation in flight, and drop suggestions whose
   prefix no longer matches what the user typed. If the user's typing still matches the start of the shown suggestion,
   keep showing it without a new call (Smart Compose-style prefix matching).
4. **Use n-gram speculation for edit-like completions.** When the expected text repeats nearby text (list items, table
   rows), llama.cpp's `ngram-*` speculative types draft for free with no second model (Zed's Zeta uses the same idea).
5. **Expect small non-determinism with caching.** llama.cpp warns that with `cache_prompt` "logits are **not**
   guaranteed to be bit-for-bit identical for different batch sizes". This is harmless for suggestions, but tests must not
   depend on exact strings.
6. **No idle CPU.** Never pre-compute while the window is unfocused or the user is idle; keep the stable snapshot and
   compute only on input.

---

## 8. Sharing memory with the agent model

### 8.1 Options

| Option | What runs | Pros | Cons |
|---|---|---|---|
| A. One base (the 2B/4B agent) with all task adapters | 1 model | One download; least RAM | **Too slow for ghost text on CPU**: about 196 ms warm on an HX 370 for a 1.7B model and about 490 ms on a budget laptop (§4.3). Agent and inline work compete for one runtime |
| B. Two plain models | tiny + agent | Each sized to its job | Prompting a tiny model without fine-tuning is weak (§5) |
| **C. Both (recommended)** | Tiny base + per-task LoRA (always loaded); agent base + its adapters (loaded on demand, unloaded when idle) | Meets the latency budget; adapters are small; the agent tier is optional per machine | Two bases to qualify. Adapters must be retrained when a base changes (Apple: an adapter is tied to one base version) |

### 8.2 How llama.cpp handles adapters (verified in master, Dec 2026)

- Per-request `lora: [{"id":0,"scale":…}]`. "If a LoRA adapter is not specified in the list, its scale will default to
  0.0 … requests with different LoRA configurations will not be batched together"
  ([server README](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)).
- **Changing the LoRA set clears that slot's prompt cache**, unless every adapter is an **aLoRA**:
  `lora_should_clear_cache()` (`tools/server/server-common.cpp:312-323`) and the slot logic "clearing cache for lora
  change" (`server-context.cpp:1956-1968`).
- The prompt cache stores the LoRA set alongside each prompt (`prompt_cache.load(prompt, tokens, lora_new, …)`, around
  line 388).
- **aLoRA is supported.** Activated LoRA turns on at an invocation token sequence, so the base model's KV for the shared
  prefix is reused across adapters (`server-context.cpp:1970-2009`; method in
  [arXiv 2504.12397](https://arxiv.org/abs/2504.12397)).
- What this means:
  - With plain LoRA, give **each adapter its own slot or context** (shared weights, separate KV/state) so caches stay warm.
  - Alternatively, train the inline adapters as **aLoRA**, so a single cached page context serves every task. That is
    attractive, because the same page context feeds the ghost-text, title and filter adapters. aLoRA training is
    supported in PEFT, per the aLoRA authors (**unverified** for the chosen base's architecture).

### 8.3 Memory arithmetic

Weights are from HF listings at Q4_K_M. KV, state and buffer overheads are **estimates**.

| Scenario | Tiny tier | Agent tier | Total | Verdict |
|---|---|---|---|---|
| 6 GB VRAM, tiny on CPU (recommended) | Qwen3.5-0.8B 532 MB, or Granite-H-350M 223 MB, + 3 slots × ~0.1–0.3 GB in RAM | Qwen3.5-4B 2,741 MB + KV/state + buffers ≈ 3.5–4.2 GB VRAM | VRAM ≈ 4 GB; RAM ≈ 0.6–1.4 GB | Fits, with headroom for the desktop's own VRAM use |
| 6 GB VRAM, both on GPU | 0.53 GB + ~0.3–1 GB | ≈ 3.5–4.2 GB | ≈ 4.4–5.8 GB | Tight; only with a 350M tiny model |
| 8 GB RAM laptop, CPU only | Granite-H-350M / LFM2.5-350M ≈ 0.23 GB + ~0.2–0.5 GB | Qwen3.5-2B 1,281 MB + ~0.3–0.5 GB, loaded only during agent use | ≈ 0.5 GB resident; ≈ 2.3 GB at peak | Feasible. 4B is not advisable on 8 GB |
| 16 GB RAM / Apple Silicon 16 GB | Qwen3.5-0.8B | Qwen3.5-4B | ≈ 4–5 GB at peak | Comfortable |

**Adapter size (estimate).** Rank 8–16 on all linear layers is about 5–25 MB per adapter on a 0.35–0.8B base, and about
30–70 MB on a 4B base. Six inline adapters therefore add tens of MB.

### 8.4 The tiny model as a speculative draft

- **A separate draft must share the vocabulary.** llama.cpp allows at most a 128-token difference in vocabulary size
  (`SPEC_VOCAB_MAX_SIZE_DIFFERENCE 128`), checks token text from id 5 onward, and otherwise refuses with "draft model
  vocab type must match target model to use speculation"
  ([common/speculative.cpp](https://github.com/ggml-org/llama.cpp/blob/master/common/speculative.cpp)).
- **Qwen3.5-0.8B qualifies for Qwen3.5-2B/4B**: all three configs have `vocab_size` 248,320. NVIDIA even publishes a
  Qwen3.5-0.8B draft for Qwen3.8-27B. Granite, MiniCPM and LFM do not share the Qwen vocabulary.
- **It is only a bonus, not a reason to choose a model.** Qwen3.5 has built-in multi-token prediction (`--spec-type
  draft-mtp`), which needs no second model. Liquid ships DSpark drafters: LFM2.5-1.2B-Instruct-DSpark is 295.7M
  parameters with a mean acceptance of 4.81 tokens per step, going from 138 to 350 tok/s on an M4 Max (2.54×) with
  "exact" output. Gemma 4 ships separate 78M MTP drafters. llama.cpp lists `draft-mtp`, `draft-dspark`, `draft-eagle3`,
  `draft-dflash` and n-gram types ([docs/speculative.md](https://github.com/ggml-org/llama.cpp/blob/master/docs/speculative.md)).
- Apple's on-device stack likewise pairs its base with a small draft model
  ([arXiv 2507.13575](https://huggingface.co/papers/2507.13575)).

---

## 9. Decision models for classification with abstention

A new 2026 category: a model returns a **calibrated** answer in a single forward pass, with no token generation.

| Model | Size | Licence | Notes |
|---|---|---|---|
| Liquid d1 (d1-2B, d1-3B, d1-omni-600M on LFM2.5-Encoder-350M) | 0.6–3B | LFM v1.0 | "calibrated answers in one forward pass, without generating tokens". llama.cpp `POST /v1/systemone` supports choice, score and no-answer ("noul") question types |
| convaiinnovations/laya | 421M | Apache-2.0 | Calibrated abstention, a conformal `prediction_set`, and `route` auto/review. Preprint quality |
| granite-switch 4.1 | 8B/30B | Apache-2.0 | Too large for this tier |

**Use:** transaction category and select-property suggestions when `CategoryLearner` has no history for the payee. The
abstention output maps directly to "show no suggestion". Treat this as a promising experiment, not a dependency: the
models are two months old.

---

## 10. Context assembly in Rust

### 10.1 What exists today (read-only survey)

| Context item | Existing code | Notes |
|---|---|---|
| Blocks of a page in order, with depth and container | `crates/emp-store/src/doc/walk.rs:9` (`BlockRef`), `:21` (`for_each_block`), `:104` (`block_text`), `:146` (`find_block`) | Neighbours of the cursor block |
| Page extract: blocks, outline, links, text size | `crates/emp-store/src/doc/index.rs:17` (`BlockInfo`), `:39` (`DocExtract`), `:193` (`extract`), `:55` (`full_text`) | The outline is ready-made, cheap context |
| Backlinks and outgoing links with ±60-character snippets | `doc/index.rs:28` (`OutLink`), `:303` (`LinkIndex`), `:342` (`backlinks`), `:358` (`outgoing`) | The "linked pages" context comes for free |
| Page as Markdown | `crates/emp-store/src/doc/markdown.rs:18` (`to_markdown`) | A compact, model-friendly serialisation |
| Database schema and query types | `query/model.rs:221`, `:301`, `:583`, `:1139`, `:1337` | Schema in the prompt; also the source of the grammar |
| Sheet cells | `crates/emp-sheets/src/workbook/sheet.rs:163` (`cell`) | Headers plus the selected range |
| Search over the workspace | `crates/emp-store/src/search/rank.rs:1` ("BM25 over fields (titles boosted), fuzzy-title bonus and a mild recency boost"), `:28` | Retrieval of related pages without an embedding model |
| Payee normalisation and history | `crates/emp-finance/src/payee.rs:39`, `:138`, `:176`; `rules.rs:488-534` | Deterministic tier first |
| Values that must never reach a model | `secret` property type: "Excluded from search, export, previews and AI" (`docs/SPEC.md:1398`) | The assembler must filter these out |

**Missing:** a cheap **recent-actions ring buffer** (block id, operation, timestamp; in memory only, never persisted).
It would be new code when the AI work starts. It is not needed for 1.0.

### 10.2 Assembler design

- **Inputs:** the surface (editor, DB cell, filter bar, formula bar, sheet, transaction), the cursor or selection, and
  the token budget per task (for example 512–1,536 for ghost text; 1–3K for filter or formula).
- **Candidates**, each with a priority, a stability class (stable, semi-stable or volatile) and a token cost:
  - Editor: task header; page title and outline; parent and sibling blocks (±2–4 blocks); the current block's prefix and
    suffix; backlink snippets; the top-k BM25 hits on the current heading; recent actions.
  - Database: schema (names, types, select options); 3–10 nearby or most-similar rows (only properties the target
    needs); the view's current filter and sort.
  - Sheet: header row, the selection, and its dtype summary (numeric, date, text).
- **Selection:** fill mandatory slots first (task header, cursor region), then greedily by priority per token, with a
  per-class cap. Order the result stable, then semi-stable, then volatile, so the prefix snapshot (§7.2) stays valid
  for as long as possible.
- **Token counting:** use the model's own tokenizer through the runtime. Cache the tokenised stable segments keyed by
  `(page_id, rev)` and `(db_id, schema_rev)`, so each keystroke tokenises only the volatile tail.
- **Speed target:** ≤ 2 ms per call **(estimate)**. All inputs are already in memory, and extracts are computed on save.
- **Privacy:** everything stays local. Drop `secret` values and keep the prompt out of logs (`CLAUDE.md` "Never log
  secrets").

---

## 11. Native, not a chatbot: UX patterns

The 1.0 motion and performance rules still apply (`docs/design/ULTRANOTE-1.0.md:175-191`, `:199-213`).

### 11.1 Inline (tiny tier)

| Surface | Trigger | Model output | Check | What the user sees | Accept / dismiss |
|---|---|---|---|---|---|
| Editor ghost text | Pause in typing at the end of a block or line | ≤ 12 tokens, stopping at a sentence boundary | Abstain if confidence (`n_probs`) < τ; never inside code or secret fields | Grey inline text after the caret; no layout shift | Tab accepts; any mismatching key dismisses; Esc hides it for this block |
| Property value | Focus on an empty select, status or tag cell | Option id or "none" | Must be an existing option | Faint chip "Suggested: Groceries · from similar rows" | Enter or click accepts; it is otherwise ignored |
| Transaction category | Import or new transaction | Category id or abstain | Rules → `CategoryLearner` → model | The category cell shows the suggestion with a provenance dot (rule / history / model) | One click confirms; two identical re-categorisations suggest a rule (existing behaviour, `rules.rs:534`) |
| Filter bar | User types words instead of picking a property | `Filter` + `Sort` JSON | serde plus the real query | The words become normal filter chips, with a live row count | Enter applies; the chips are then ordinary filters the user can edit |
| Formula bar | User types `=` then words, or uses "Describe a formula" | Formula text | parse → function registry → evaluate | The formula with its computed result on the current cells, and an error span if invalid | Enter inserts the **formula**, never the values |
| Title or summary | Empty page title, or selection → "Summarise" | ≤ 15 words, or 1–3 sentences | Length cap | Placeholder in the empty title; the summary is inserted as a normal block marked "suggested" until edited | Tab or Enter accepts |
| Paste to fields | Pasting a receipt, email or address into a row or form | Field JSON for that schema | Types per field; dates through `nlp_dates`; amounts must match the pasted text exactly (a substring check) | Fields fill with a highlight; uncertain fields stay empty | Confirm saves one row |

### 11.2 What makes it trustworthy

- **Provenance** on every suggestion: rule, history or model.
- **Abstention** over guessing: no suggestion is better than a wrong one.
- **Amounts are never generated.** Extracted numbers must appear literally in the source text; computed numbers come
  from the engine.
- **One undo step** per accepted suggestion.

### 11.3 Agentic (agent tier)

The agent is an action layer reached from the command palette or a selection menu ("Turn these notes into a task
database", "Split this budget by month"). It is not a conversation.

- It plans with the app's **existing IPC commands** as tools (the SPEC §11 contract), so model output goes through the
  same validation as a click.
- It shows the plan as a **diff of concrete changes** (pages created, rows changed, formulas set), applies it as one
  undo group, and highlights what changed. The sibling `tool-surface` and `ux` reports cover this in depth.

---

## 12. Metrics and evaluation

| Metric | Definition | Why | Starting target (to be set from data) |
|---|---|---|---|
| Acceptance rate | accepted ÷ shown | Ziegler et al.: "acceptance rate of shown suggestions is a better predictor of perceived productivity than the alternative measures" (2,631 survey responses, [arXiv 2205.06537](https://arxiv.org/abs/2205.06537)) | Track per surface |
| Keystrokes saved | characters inserted by accepted suggestions ÷ characters typed | Smart Compose / JetBrains style value metric | Track |
| **Wrong-suggestion rate** | Accepted, then undone or edited within N seconds; for structured tasks, accepted but different from the gold answer in offline evaluation | The user's "can't make mistakes" | Structured tasks ≤ 0.5% accepted-wrong; ghost text: track |
| Abstain rate / coverage | Fraction of triggers with no suggestion | The price of accuracy | Tune τ per adapter |
| Calibration | ECE of confidence against correctness | Makes abstention honest | Measure |
| Latency | p50/p95 from trigger to render, and **stale-drop rate** (suggestions discarded because the user moved on) | Budget | Ghost text p95 ≤ 150 ms on the reference laptop (Smart Compose's p90 < 60 ms is the aspiration) |
| Cost | CPU-ms per shown and per accepted suggestion; energy on battery; idle CPU = 0 | 1.0 "no idle CPU" | Measure |
| Validity (offline) | Fraction that parses or validates before the Rust check, without and with the grammar | Shows grammar is doing its job | 100% with grammar |
| Execution accuracy (offline) | Filter returns the same row set as the gold filter; formula gives the same value on test sheets | Semantic correctness beyond schema | ≥ 95% on held-out sets before shipping an adapter |

**Telemetry is local and opt-in.** Offline evaluation sets are built from synthetic workspaces (the demo seed style),
never from user data unless the user opts in.

---

## 13. Who owns which task

| Tier | Runs | Owns |
|---|---|---|
| **0. Deterministic Rust** | Always, first | Rule-based categorisation (`RuleSet::apply`), payee history (`CategoryLearner::suggest`), payee normalisation, date parsing (`nlp_dates`), BM25 search, formula parse/validate/evaluate, filter/sort validation and execution, all arithmetic and money |
| **1. Tiny (0.35–0.8B + adapters, CPU or Metal, resident)** | Every keystroke or click | Ghost text (prose FIM adapter); select/status/tag property values; transaction category when tier 0 has no answer (or a decision model, §9); natural language to filter and sort; natural language to formula (single formula); page title; 1–3 sentence summary of a selection; paste-to-fields extraction; small rewrites (fix grammar, shorten) on a selection |
| **2. Agent (2B on 8 GB, 4B on 16 GB / 6 GB VRAM, on demand)** | Palette or selection actions | Multi-step changes across pages, databases and sheets; long-document summaries and Q&A over the workspace; building a database or sheet from notes; formulas spanning several sheets or lookups; anything needing more than about 3K tokens of context or more than about 120 output tokens; falling back when the tiny tier abstains on an explicit request |

Handoff rule: if the tiny tier abstains on a *user-invoked* request (not ghost text), offer "Ask the assistant" with the
same assembled context. Never escalate silently.

---

## 14. Rollout (after 1.0)

1. **1.0: no AI work** (`docs/SPEC.md:148`). Nothing in this report requires a 1.0 change. The validators it relies on
   already exist and are pure functions.
2. **Bake-off, about 2 weeks.**
   - Models: Qwen3.5-0.8B against Granite-4.0-350M and Granite-4.0-H-350M, with LFM2.5-350M as the reference.
   - Hardware: one budget 4-core laptop, one Apple M-series base model, one RTX 4050/3060 laptop.
   - Measure warm and cold latency and adapter accuracy on four synthetic evaluation sets: prose FIM, filter, formula
     and category.
3. **Adapters.** LoRA (or aLoRA) per task, trained on synthetic data generated by a larger teacher and checked by the
   Rust validators. Rejected samples never enter training.
4. **Runtime.** The sidecar from the `rust-inference` report hosts both tiers: one model and context per tier, one slot
   per adapter (or aLoRA), a stable-prefix snapshot, cancellation on input, and llguidance.
5. **Ship order, by risk:**
   1. category and property suggestions (tiny output, easy to verify);
   2. filter bar;
   3. formula bar;
   4. titles;
   5. ghost text (hardest latency);
   6. extraction;
   7. agent actions.

---

## 15. Risks

- **LFM licence:** no licence for commercial use by entities with $10M+ revenue, and it ends automatically on breach.
  Shipping LFM weights without a commercial agreement is a business risk.
- **Qwen3.5-0.8B CPU speed is unmeasured.** A 248K-token tied LM head plus DeltaNet CPU kernels may miss the ghost-text
  budget on budget laptops; the fallback is a 350M model for ghost text only.
- **Hybrid-model caching** in llama.cpp has reported bugs (invalidation loops, forced full re-processing). Our own
  snapshot management in the sidecar reduces, but does not remove, this risk.
- **FIM for prose is untested** on every candidate, since their FIM training was for code. A custom adapter is required.
- **Semantic errors survive grammar.** Without previews and abstention, a valid-but-wrong filter or formula would erode
  trust quickly.
- **Adapter lock-in:** adapters must be retrained whenever a base model is upgraded (Apple's experience).
- **GPU contention and wake latency** on hybrid-graphics laptops (**unverified**).
- **Decision-model ecosystem** (d1, laya, `/v1/systemone`) is two months old, and laya is preprint quality.
- **Feature creep toward AI-centred design.** The 1.0 brief makes the app, not the AI, the product. Every suggestion
  must be dismissible and the feature fully disableable.

## 16. Open questions

1. Will legal accept LFM's $10M threshold, or will we negotiate a commercial licence? If yes, LFM2.5-350M becomes the
   first choice for the tiny tier.
2. What are the real warm-cache latencies of Qwen3.5-0.8B and Granite-H-350M on a budget 4-core laptop and a base M1/M2?
3. Does aLoRA training work for the chosen hybrid base (DeltaNet or Mamba) in PEFT, and does llama.cpp's aLoRA path
   handle hybrid state correctly?
4. Which machine is the "reference laptop" for the p95 ≤ 150 ms gate?
5. Should the tiny tier ever use the discrete GPU by default, or only Metal/CPU?
6. Is a single 0.8B base good enough for both ghost text and structured tasks, or should ghost text get its own 350M
   model (a third model, about 0.23 GB)?

## 17. Items the main session may want to remember

- From the relayed user request in this task (not from memory): the user wants AI to be **native and agentic, not a
  chatbot**. Context comes first, then performance and accuracy, with zero tolerance for wrong spreadsheet or database
  data. The user is interested in **Liquid (LFM) models** and in training a small model.
- From this research: the LFM Open License v1.0 has a **$10M annual-revenue commercial threshold**. Granite 4.0 Nano and
  Qwen3.5 small models are Apache-2.0.
- From the sibling `rust-inference.md`: it recommends a Rust sidecar on `llama-cpp-2` with llguidance. This report
  assumes the same runtime.
- No facts in this report came from stored memory. The memory note about the 1.0 pause, dated 2026-12-08, was not
  relevant here.

---

## Sources

**Models (HF cards, configs, file listings):**
- Qwen3.5-0.8B: https://huggingface.co/Qwen/Qwen3.5-0.8B ; config https://huggingface.co/Qwen/Qwen3.5-0.8B/raw/main/config.json
- Qwen3.5-2B config: https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/config.json ; Qwen3.5-4B config: https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/config.json
- NVIDIA Qwen3.5-0.8B draft: https://huggingface.co/nvidia/Qwen3.5-0.8B-Qwen3.8-27B-Draft
- Granite 4.0 Nano: https://huggingface.co/ibm-granite/granite-4.0-h-350m , https://huggingface.co/ibm-granite/granite-4.0-350m , https://huggingface.co/ibm-granite/granite-4.0-h-1b , https://huggingface.co/ibm-granite/granite-4.0-1b
- MiniCPM5-1B: https://huggingface.co/openbmb/MiniCPM5-1B
- LiquidAI: https://huggingface.co/LiquidAI/LFM2.5-350M , https://huggingface.co/LiquidAI/LFM2.5-230M , https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct , https://huggingface.co/LiquidAI/LFM3-1.7B , https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-DSpark , https://huggingface.co/LiquidAI/d1-2B-GGUF , https://huggingface.co/LiquidAI/d1-omni-600M
- LFM Open License v1.0: https://huggingface.co/LiquidAI/LFM2.5-350M/raw/main/LICENSE
- Liquid blog (search snippet only, unverified): https://www.liquid.ai/blog/lfm2-5-350m-no-size-left-behind
- Gemma: https://huggingface.co/google/gemma-3-270m-it , https://huggingface.co/google/functiongemma-270m-it , https://deepmind.google/models/gemma/functiongemma/ , https://ai.google.dev/gemma/docs/mobile-actions , https://huggingface.co/google/gemma-4-E2B-it-assistant
- laya: https://huggingface.co/convaiinnovations/laya
- Zeta: https://huggingface.co/zed-industries/zeta
- GGUF file listings: https://huggingface.co/api/models/unsloth/Qwen3.5-0.8B-GGUF/tree/main , .../LiquidAI/LFM2.5-350M-GGUF/tree/main , .../LiquidAI/LFM2.5-1.2B-Instruct-GGUF/tree/main , .../LiquidAI/LFM3-1.7B-GGUF/tree/main , .../ibm-granite/granite-4.0-h-350m-GGUF/tree/main , .../ibm-granite/granite-4.0-h-1b-GGUF/tree/main , .../ibm-granite/granite-4.0-1b-GGUF/tree/main , .../openbmb/MiniCPM5-1B-GGUF/tree/main , .../unsloth/Qwen3.5-2B-GGUF/tree/main , .../unsloth/Qwen3.5-4B-GGUF/tree/main

**llama.cpp (master, fetched Dec 2026):**
- Server README: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- Server context: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-context.cpp
- Server common: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-common.cpp
- Speculative: https://github.com/ggml-org/llama.cpp/blob/master/common/speculative.cpp , https://github.com/ggml-org/llama.cpp/blob/master/docs/speculative.md
- llguidance: https://github.com/ggml-org/llama.cpp/blob/master/docs/llguidance.md
- PRs and issues: https://github.com/ggml-org/llama.cpp/pull/15293 , https://github.com/ggml-org/llama.cpp/pull/20288 , https://github.com/ggml-org/llama.cpp/pull/13194 , issues #18497 #20697 #21383 #23322 #24587 #24714

**Papers:**
- LFM2 technical report: https://huggingface.co/papers/2511.23404
- Constrained decoding for small models: https://huggingface.co/papers/2609.23742
- JSONSchemaBench: https://huggingface.co/papers/2501.10868
- Apple Foundation Models 2025: https://huggingface.co/papers/2507.13575
- Tandem (checkpoint sizes): https://huggingface.co/papers/2610.26660
- LoRA Land: https://huggingface.co/papers/2405.00732
- Activated LoRA: https://arxiv.org/abs/2504.12397
- Smart Compose: https://arxiv.org/abs/1906.00080 ; https://research.google/blog/smart-compose-using-neural-networks-to-help-write-emails/
- JetBrains Full Line Code Completion: https://arxiv.org/abs/2405.08704
- Productivity of code completion (Ziegler et al.): https://arxiv.org/abs/2205.06537
- FLAME: https://arxiv.org/abs/2301.13779
- Distil Labs small-model fine-tuning benchmark: https://www.distillabs.ai/blog/we-benchmarked-12-small-language-models-across-8-tasks-to-find-the-best-base-model-for-fine-tuning

**Repository (read-only):**
- `docs/SPEC.md:141-148`, `:1398`
- `docs/design/ULTRANOTE-1.0.md:175-191`, `:199-213`
- `CLAUDE.md` (quality bar, never log secrets)
- `crates/emp-store/src/doc/walk.rs:9,21,104,146`
- `crates/emp-store/src/doc/index.rs:17,28,39,55,193,303,342,358`
- `crates/emp-store/src/doc/markdown.rs:18`
- `crates/emp-store/src/query/model.rs:221,301,583,855,885,912-915,962,1139,1337`
- `crates/emp-sheets/src/parser.rs:16,46`
- `crates/emp-sheets/src/functions/mod.rs:208,223,228,265,299`
- `crates/emp-sheets/src/workbook/sheet.rs:163`
- `crates/emp-finance/src/rules.rs:336,413,488,514,524,534`
- `crates/emp-finance/src/payee.rs:39,138,176`
- `crates/emp-store/src/life/nlp_dates.rs:1-12,239`
- `crates/emp-store/src/search/rank.rs:1,28`

---

## Fact-check

Date: 2026-12-15. Reviewer stance: try to refute every claim the plan depends on. Method: Hugging Face API, model cards,
configs and file listings; llama.cpp master files fetched from raw.githubusercontent.com (`server-common.cpp`,
`server-context.cpp`, `server/README.md`, `common/speculative.cpp`, `common/arg.cpp`, `docs/llguidance.md`,
`docs/speculative.md`); papers through `huggingface.co/papers/<id>.md`, `export.arxiv.org` and `arxiv.org/html`; and a
read-only pass over the repository. No weights were downloaded and nothing was benchmarked. GitHub's API was not
available to this session, so the llama.cpp issue numbers could not be checked. `www.distillabs.ai` and `ai.google.dev`
were blocked.

### F.1 Verdicts on the claims the plan depends on

| # | Claim in the report | Verdict | What the primary source says |
|---|---|---|---|
| 1 | LFM2 report Table 3 (HX 370, llama.cpp Q4_0, CPU): decode @1K is 207.7 / 225.0 / 134.7 / 116.0 / 99.7 / 60.8 tok/s for LFM2-350M / Granite-4.0-350M / Granite-H-350M / Qwen3-0.6B / LFM2-1.2B / Qwen3-1.7B | **Confirmed** | Every number in §4.1 matches Table 3 and Table 2. Setup: batch 1, Q4_0, CPU backend, 100 decode tokens after a 1K or 4K prefix ([2511.23404](https://huggingface.co/papers/2511.23404)). |
| 2 | Warm 10-token suggestion: 57 / 56 / 88 / 104 / 113 / 123 / 196 / 190 ms; cold 181–704 ms | **Confirmed (arithmetic)**, with caveats | The figures recompute exactly (64 ÷ prefill + 10 ÷ decode). Caveats: (a) prefill rates were measured on 1K prompts, and a 64-token tail is a small batch, so real per-token prefill is likely slower **(estimate)**; (b) the 30–60 ms debounce is not included, so what the user feels is debounce plus compute; (c) the Granite "1B" rows are 1.63B (dense) and 1.46B (H) parameters (HF API safetensors totals). |
| 3 | Budget laptop ≈ 2–3× slower, applied evenly | **Corrected** | Slowdown is not uniform. On the weaker CPU the report itself measured (Galaxy S25, Table 2), decode barely changes for 350M models (LFM2-350M 194.1 against 207.7 tok/s), but prefill is 7–11× slower (1,067 against 7,534; Qwen3-0.6B 318 against 3,594). Warm latency recomputed from S25 numbers with a 64-token tail: LFM2-350M 60 + 52 = **112 ms**; Granite-H-350M 82 + 66 = **148 ms**; Qwen3-0.6B 201 + 130 = **332 ms**; LFM2-1.2B **334 ms**; Qwen3-1.7B **709 ms**. With a 24-token tail: 74 / 97 / 206 / 215 / 423 ms. On weak CPUs the volatile-tail **prefill**, not decode, is the bottleneck. The ranking also flips: dense Granite-4.0-350M (528 prefill / 132.9 decode on S25) falls behind Granite-H-350M (784 / 150.7). The conclusion that ghost text needs the 350M class survives, but the design must keep the volatile tail very short (about 24–32 tokens) and choose a model by its prefill rate on the reference laptop. A phone CPU is only a proxy for a budget x86 laptop **(unverified)**. |
| 4 | LFM Open License v1.0: no licence for commercial use by entities with $10M+ annual revenue; §5(b); ends automatically on breach (§11); renaming a fine-tune is allowed | **Confirmed, with nuance** | LICENSE text: Threshold "annual revenue of 10 million United States dollars ($10,000,000) or more"; §5(b) quoted correctly; §11 "terminate automatically and immediately". Further points from the same text: (a) "Legal Entity" includes every affiliate under 50% common control, so group revenue counts; (b) §4(a) requires a copy of the licence to go to every recipient, so end users take the model under the same terms. This makes it **likely, not just possible**, that a $10M+ customer using the app for work is outside the licence (a reading of the text, not legal advice). "Renaming allowed" overstates the text: the licence has **no naming clause** and §7 grants no trademark rights. ([LICENSE](https://huggingface.co/LiquidAI/LFM2.5-350M/raw/main/LICENSE)) |
| 5 | LFM2.5-350M is the strongest tiny model for structured and tool work (IFEval 76.96, BFCLv3 44.11, 313 tok/s CPU), ahead of Qwen3.5-0.8B (59.94 / 35.08) and Gemma 3 1B (BFCLv3 16.61) | **Confirmed numbers; corrected framing** | The card's table matches. But Qwen3.5-0.8B Instruct beats it on MMLU-Pro (37.42 against 20.01), and Qwen3.5-0.8B Thinking beats it on BFCLv4 (25.39 against 21.86). It leads on instruction following and BFCLv3, not on knowledge. "313 tok/s decode on AMD CPU" gives no CPU model or quantisation, so it cannot be compared with Table 3. Card knowledge cutoff: mid-2024. All figures are vendor-reported. ([card](https://huggingface.co/LiquidAI/LFM2.5-350M)) |
| 6 | Qwen3.5-0.8B: Apache-2.0, released 2026-02-28, vocab 248,320 shared with 2B/4B, tied embeddings, 262K context, MTP; about 29% of weights are embeddings | **Confirmed; one correction** | Configs: `text_config.vocab_size` = 248320 and `tie_word_embeddings` = true in 0.8B, 2B and 4B; `max_position_embeddings` = 262144; `mtp_num_hidden_layers` = 1. The card says it runs non-thinking by default. **Correction:** the 873.4M total includes the vision tower; mmproj-BF16 is 207 MB, about 100M parameters **(estimate)**. 254.3M embedding parameters are therefore about **33% of the text weights**, not 29%. The NVIDIA draft exists (created 2026-11-11) but is under the NVIDIA Open Model Agreement, not Apache. ([config](https://huggingface.co/Qwen/Qwen3.5-0.8B/raw/main/config.json), [GGUF listing](https://huggingface.co/api/models/unsloth/Qwen3.5-0.8B-GGUF/tree/main)) |
| 7 | llama.cpp refuses draft models whose vocabulary differs by more than 128 tokens | **Confirmed** | `common/speculative.cpp:30-31` (`SPEC_VOCAB_MAX_SIZE_DIFFERENCE 128`, check from token id 5); `:121`, `:149`, `:291` ("draft model vocab type must match target model to use speculation"). `draft-mtp` is listed in `docs/speculative.md:290` and `:437`. |
| 8 | Changing the LoRA set clears the slot cache unless every adapter is an aLoRA; aLoRA is supported | **Confirmed, plus limits** | `server-common.cpp:312-323` (`lora_should_clear_cache`), `server-context.cpp:1962` ("clearing cache for lora change") and `:1965` ("keeping cache for alora"). Two limits the report omits: `server-context.cpp:1979` rejects requests that ask for more than one aLoRA ("Cannot run multiple aLoRAs in a single request"); and the aLoRA paper's timing runs used rank 32 for aLoRA against rank 8 for LoRA, which suggests aLoRA may need a higher rank for parity. The PEFT implementation was contributed upstream ([2504.12397](https://huggingface.co/papers/2504.12397)). Whether aLoRA works correctly with hybrid recurrent state in llama.cpp remains **unverified**. |
| 9 | Hybrid/recurrent models: `cache_reuse` is disabled; "forcing full prompt re-processing …"; checkpoints at 4 and 4 + n_ubatch tokens before the prompt end; defaults are 32 checkpoints with a minimum spacing of 8,192 | **Confirmed** | `server-context.cpp:1462-1471`, `:4293`, `:4512-4530`; `server/README.md:167-168`; `common/arg.cpp:1689-1703`. Note for raw completion or infill requests with no user-message spans: only the two end-of-prompt checkpoints apply. That suits append-only typing, and backspace past 4 + n_ubatch tokens forces re-processing. Issues #18497, #21383, #23322, #24587, #24714 and #20697 are **unverifiable** here (no GitHub API access). |
| 10 | Grammar-constrained decoding gives 100% schema validity (from 78.6–92.9%) but semantic failures remain; JSONSchemaBench reports up to a 4% accuracy gain with llguidance best; mask costs about 50 μs for a 128K vocabulary | **Confirmed; caveats** | The abstract of [2609.23742](https://huggingface.co/papers/2609.23742) matches. It is a small study: 5 models (Qwen3, Llama 3.2, Phi-4-mini), no hybrid architectures, and 13 real semantic failures after normalisation. Its related work cites studies in which constrained decoding pushes models toward "locally valid yet semantically incorrect" output and lowers maths accuracy for 7–9B models. The "+4%" from [JSONSchemaBench](https://huggingface.co/papers/2501.10868) therefore does not generalise. That benchmark is published by the guidance-ai organisation, whose engine ranked best. The 50 μs / p99 0.5 ms / p100 20 ms figures match `docs/llguidance.md:28` for a 128K vocabulary. Qwen3.5's 248K vocabulary roughly doubles the mask cost **(estimate)**, which is still negligible. |
| 11 | Fine-tuning tiny models on narrow tasks "closes most of the gap" to much larger models | **Partly refuted for the sub-1B range** | FunctionGemma 58% → 85% is Google's own single evaluation (Google blog and DeepMind page, via search). FLAME: "10 of 14" is confirmed, but Davinci was few-shot, not fine-tuned, and the fine-tuned Cushman (12B) "shows the most consistently strong performance" on repair. LoRA Land: +34 over base models and +10 over GPT-4 is confirmed, but its smallest base was 2B (Phi-2), and **fine-tuned 7B models beat fine-tuned 2B models on 29 of 31 tasks**. None of these sources shows 0.35–0.8B models closing the gap; size still matters after fine-tuning. The Distil Labs claim is **unverifiable** (host blocked). |
| 12 | JetBrains ships a local 100M LLaMA-like completion model served by a llama.cpp-based server; 1.3–1.5× more code; hidden-state caching speeds up more than 90% of cases | **Corrected** | The paper's focus release (PyCharm/DataSpell 2023.3) used a **100M GPT-2 model on ONNX Runtime**. LLaMA and llama.cpp were adopted later for nightly builds. Figures: 1.5× more code (v1 HTML), 1.3× more Python code (current abstract). Hidden-state caching "in over 90% of the real-world scenarios" is confirmed ([2405.08704](https://arxiv.org/abs/2405.08704)). |
| 13 | Documented FIM training is for code only; prose FIM needs a custom adapter | **Confirmed** | LFM2 report: "For code data, 50% of examples use a fill-in-the-middle (FIM) objective". Granite-H-350M card line 38: "Fill-In-the-Middle (FIM) code completions". The Qwen3.5-0.8B tokenizer has `<\|fim_prefix\|>`, `<\|fim_suffix\|>`, `<\|fim_middle\|>` and `<\|fim_pad\|>`, but its card says nothing about FIM training. |
| 14 | Apple AFM 2025: rank-32 adapter toolkit, adapters tied to one base version, guided generation "can guarantee the structural correctness of tool calls by preventing hallucinated tool names", optional draft model, about 37.5% lower TTFT from KV sharing | **Confirmed, plus one point** | All quotes match [2507.13575](https://huggingface.co/papers/2507.13575). Omitted from the report: Apple also **post-trains the base on the guided-generation format** ("the model is able to understand and adhere to it because of post-training on a special dataset"). Grammar alone is not Apple's recipe; adapters should be trained with the same schema and grammar in the loop. |
| 15 | Codebase anchors (query model, sheets parser and registry, CategoryLearner, nlp_dates, DocExtract, LinkIndex, to_markdown, BM25, SPEC:1398) | **Confirmed, with corrections** | All cited lines exist as described: `query/model.rs:221,301,583,855,885,912-915,962,1139,1337`; `parser.rs:16,46`; `functions/mod.rs:208,223,228,265,299`; `rules.rs:336,413,488,524,534`; `payee.rs:39,138,176`; `nlp_dates.rs:1-12,239`; `doc/index.rs:17,28,39,55,193,303,342,358`; `markdown.rs:18`; `walk.rs:9,21,104,146`; `sheet.rs:163`; `rank.rs:1`; `SPEC.md:148,1398`. **Corrections:** (a) `ULTRANOTE-1.0.md` "Instant (0 ms)" is line **180**, "No idle loops" **190**, "no idle CPU" **202**, and the Micro tier **181** (the report is off by one). (b) The report validates filters with serde alone, but serde enforces none of the depth, size, property or operator rules. The real validator already exists: `crates/emp-store/src/query/filter.rs:154-205` (`validate`: depth ≤ 3 via `MAX_FILTER_DEPTH` at `:15`, ≤ 100 conditions at `:17`, known property, operator allowed for the type via `ops_for` at `:68` and `class_of` at `:44`). `ops_for` is also the right source for the per-type operator grammar. (c) Other existing gates it missed: `query/cells.rs:284` `validate(p, v)` for typed cell values (for paste-to-fields); `repo/databases.rs:2517-2519` `db_formula_check`; sheet undo groups `emp-sheets/src/workbook/ops.rs:155` (`UndoGroup`) and `:672` (`set_cells(…, undo_group)`); database undo in the frontend `src/features/databases/ViewController.ts:15,341`. |
| 16 | GGUF Q4_K_M sizes: Qwen3.5-0.8B 532 MB, Granite-H-350M 223 MB, LFM2.5-350M 229 MB, MiniCPM5-1B 688 MB, LFM3-1.7B 1,100 MB, Qwen3.5-2B 1,281 MB, Qwen3.5-4B 2,741 MB | **Confirmed** | HF tree listings: 532.5 / 222.7 / 229.3 / 688.1 / 1,099.6 / 1,280.8 / 2,740.9 MB. Vision projectors are separate files (Qwen3.5-0.8B mmproj-BF16 is 207 MB; 2B and 4B about 670 MB) and need not be loaded. KV, state and buffer overheads are still estimates. |
| 17 | Acceptance rate is the best online metric (Ziegler et al., 2,631 responses); Smart Compose targets p90 < 60 ms with inference on nearly every keystroke | **Confirmed** | "We analyze 2,631 survey responses … acceptance rate of shown suggestions is a better predictor of perceived productivity" ([2205.06537](https://arxiv.org/abs/2205.06537)). Smart Compose: "requires the 90th percentile latency to be under 60ms … inference … on almost every keystroke" ([1906.00080](https://arxiv.org/abs/1906.00080)). Caveat: Smart Compose served from Cloud TPUs, not client CPUs. |
| 18 | Decision models: Liquid d1 gives "calibrated answers in one forward pass, without generating tokens"; llama.cpp `/v1/systemone` supports "choice, score and no-answer ('noul')"; laya offers calibrated abstention and conformal sets | **Corrected** | d1-omni-600M (created 2026-10-05, 587M parameters, LFM licence) returns answers "with **zero output tokens**", calibrated with per-type temperatures. That is the substance of the claim, but the exact quoted wording is not on that card. **`noul` is not "no-answer"**: it returns "the probability that the answer is true" (`server/README.md:1952-1998`). The endpoint has no abstain type, so the app must threshold `confidence` and `probabilities` itself. laya: Apache-2.0, 421M, with `abstain`, `prediction_set` and `route`, but it is a Preprints.org preprint (not peer-reviewed), and its own card says the `unbound` flag fired on 71% of normal banking77 rows. |
| 19 | DSpark drafter for LFM2.5-1.2B: 295.7M parameters, mean acceptance 4.81, 138 → 350 tok/s on M4 Max (2.54×), output "exact" | **Corrected (minor)** | 4.81 is the mean on the H100 benchmark table. The M4 Max 2.54× row has a mean acceptance of 5.02. On chat-like prose (MT-Bench) the gain falls to **1.72×** (137 → 237 tok/s). Prose ghost text will gain less than code or maths ([card](https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct-DSpark)). |
| 20 | Model dates and licences in §2 | **Confirmed, with two fills** | HF API createdAt: Qwen3.5-0.8B 2026-02-28; Granite-4.0-H-350M 2025-10-07 (card "October 28, 2025"), 340.3M parameters, Apache-2.0, **context 32,768** (the report's "see card"); MiniCPM5-1B 2026-05-21, 1.08B, Apache-2.0; LFM2.5-350M 2026-03-31 (card context 32,768; `config.json` says 128,000); LFM2.5-230M 2026-06-24; LFM2.5-1.2B-Instruct 2026-01-06; LFM3-1.7B 2026-10-23, context 262,144; Gemma 4 E2B 5.12B parameters, Apache-2.0; Gemma 3 270M/1B under Gemma terms. |

### F.2 Corrections that change the plan

1. **Weak-CPU latency comes from prefill.** Size the volatile tail, not only the model. Measured phone-CPU numbers
   (claim 3) give 350M models 74–148 ms and 0.6–1.2B models 206–334 ms, before debounce. Tie the tier-1 choice to a
   measured prefill rate on the reference laptop. A 0.8B tier-1 model is only realistic on fast CPUs, Apple Silicon or
   GPUs, which strengthens the report's own fallback of a 350M model for ghost text.
2. **Use `filter::validate`, not serde, as the filter gate** (`query/filter.rs:154`). Build the grammar's operator enum
   from `ops_for(class_of(prop.kind))` (`:68`, `:44`), so the grammar and validator cannot drift apart.
3. **Do not cite fine-tuning results as evidence that sub-1B models reach large-model accuracy.** LoRA Land's smallest
   base was 2B, and 7B beat 2B on 29 of 31 tasks after fine-tuning. Treat tier-1 accuracy as unknown until the bake-off,
   and keep tier 1 on the narrowest outputs (enum choice, filter or formula skeletons).
4. **LFM licence.** The question of end users at large companies is closer to "no licence" than "unresolved" (§4(a)
   plus affiliate-wide revenue). Treat LFM as unusable without a signed commercial agreement.
5. **Abstention comes from the app, not the endpoint.** llama.cpp's decision API has no abstain answer (`noul` is a
   boolean probability). Calibrate thresholds per surface.

### F.3 What the research missed

**Privacy and security (codebase-anchored)**
- **Vault lock must flush AI state.** `crates/emp-store/src/vault.rs:5-6`: lock "zeroizes the DEK-derived keys … and
  discards caches and the search index". The tiny-tier runtime holds plaintext of encrypted vaults in several places:
  KV and recurrent-state snapshots, the tokenised stable segments cached by `(page_id, rev)` (§10.2), and the sidecar's
  process memory. All of it must be dropped, or the sidecar restarted, on lock.
- **Disable llama.cpp's host-RAM prompt cache.** `--cache-ram` defaults to 8,192 MiB (`server/README.md:169`), and slot
  save paths write prompt state to disk. Both are wrong defaults for an encrypted vault. The report only says "keep the
  prompt out of logs".

**Editor integration (codebase-anchored)**
- **Tab is already bound.** `src/features/editor/extensions/keymap.ts:428-433` uses it to indent code, move between
  table cells and indent lists. "Tab accepts ghost text" needs explicit precedence, only while a suggestion is visible,
  and a fallback key such as → or End.
- **IME composition.** The editor already skips work while composing (`extensions/suggest.ts:133`,
  `extensions/blockSelection.ts:244`). Ghost text must reuse that guard and never request or render during composition
  (CJK and dead-key input).

**Accuracy patterns**
- **Extract by pointing, not by writing values.** For paste-to-fields, have the model output **source spans** (offsets
  into the pasted text) under a grammar. Rust then parses each span with the app's own parsers:
  `emp-finance/src/import/amount.rs:11` (`parse_amount(raw, decimal_comma)`), `query/cells.rs:480` (`parse_number`),
  `:515` (`parse_money_text`) and `nlp_dates`. A raw substring check fails on locale formats ("1.234,56" against
  "1234.56").
- **A formula preview value is not proof of correctness.** A wrong range such as `SUM(B2:B10)` instead of `B2:B11`
  previews a plausible number. Add two checks:
  - highlight the referenced ranges in the grid;
  - show a deterministic explanation generated from the parsed AST, never by the model (`emp-sheets/src/printer.rs`
    already exists).

  Microsoft's documentation for Excel's `COPILOT()` function supports the "formula, not values" rule. It warns against
  using the function for "any task requiring accuracy or reproducibility" such as numerical calculations, and notes
  that results can change as the model changes ([Microsoft support](https://support.microsoft.com/en-us/Excel/functions/copilot-function),
  [PC Gamer](https://www.pcgamer.com/software/ai/microsoft-launches-copilot-ai-function-in-excel-but-warns-not-to-use-it-in-any-task-requiring-accuracy-or-reproducibility)).
- **Summaries in tier 1 conflict with "never wrong".** Rust cannot validate a free-text summary. Apple paused its
  on-device notification summaries for news apps in iOS 18.3 after false alerts, then added italics and beta labelling
  ([TechCrunch](https://techcrunch.com/2025/01/16/apple-pauses-ai-notification-summaries-for-news-after-generating-false-alerts),
  [MacRumors](https://www.macrumors.com/2025/01/16/ios-18-3-news-notifications-removed/)). Make summaries user-invoked
  only, visibly marked and linked to their source blocks (or extractive), or move them to the agent tier.
- **Evaluation set size.** A target of "≤ 0.5% accepted-wrong" needs about **600 held-out cases per adapter and
  surface** with zero errors to support it at 95% confidence (rule of three: upper bound ≈ 3/n). Set the size of
  §12's evaluation sets to match.
- **Small models loop.** The LFM2.5-350M card notes that Qwen3.5-0.8B (Thinking) could not finish MMLU-Pro "due to doom
  looping". Use non-thinking mode (the 0.8B default per its card), hard token caps and repetition stops on every
  surface.

**Product risk**
- **Ghost text changes what people write.** In Arnold, Chauncey and Gajos (IUI 2020), captions written with
  suggestions were shorter and contained fewer words the system did not predict
  ([paper](https://iis.seas.harvard.edu/papers/arnold20predictive.pdf)). This supports making ghost text **off by
  default or invoked on demand**, in line with the owner's wish not to push AI on people.

**Hardware and models not considered**
- **NPUs** on Copilot+ class laptops are absent from the report. The LFM2.5-1.2B card lists a Snapdragon X Elite NPU
  run (NexaML) at 2,591 prefill / 63 decode tok/s. Tandem ([2610.26660](https://arxiv.org/abs/2610.26660)) notes
  that "a loaded model can further hold the NPU awake between tasks", which matters for "no idle CPU" and battery. The
  same applies to a resident tier 1 on any accelerator **(unverified for desktop GPUs)**.
- **Small MoE models.** IBM's Granite-SWASH-3B-a600M (Apache-2.0, released July 2026, 3.02B total / 0.60B active, 8K
  context, experimental base model only) is not a tier-1 candidate yet
  ([card](https://huggingface.co/ibm-granite/granite-swash-3b-a600m)). It does show the small-MoE direction. Table 3
  of the LFM2 report already shows LFM2-8B-A1B decoding at 74.9 tok/s on the HX 370 against 31.0 tok/s for Qwen3-4B,
  which is relevant to the agent tier on CPU-only laptops (sibling scope).

### F.4 Unverifiable here

- Distil Labs benchmark (host blocked).
- llama.cpp issues #18497, #20697, #21383, #23322, #24587 and #24714 (no GitHub API access).
- Liquid blog figures for the Ryzen AI Max 395+.
- All GPU and Apple Silicon latency estimates.
- Wake-up latency of discrete GPUs.
- aLoRA training on DeltaNet or Mamba bases in PEFT, and aLoRA with hybrid recurrent state in llama.cpp.
- Gemma terms flow-down details.
- Whether llama.cpp `draft-mtp` supports Qwen3.5's MTP head specifically.

### F.5 Bottom line

The report is well sourced. Its central rule, "the model proposes typed operations, Rust validates, the engine
previews, the user accepts as one undo step", stands. The codebase already has stronger gates than the report cites
(F.1 #15). The main corrections:
- latency on weak CPUs is dominated by prefill;
- fine-tuning evidence does not reach below 2B;
- the LFM licence is effectively unusable for business customers;
- the decision-API semantics were misread (`noul` is not an abstain answer).

The main omissions:
- flushing AI state on vault lock, and the llama.cpp host prompt cache;
- Tab and IME conflicts in the editor;
- span-pointer extraction;
- deterministic formula explanations;
- the risk of free-text summaries;
- evaluation set sizing;
- default-off ghost text.

No facts in this fact-check came from stored memory.
