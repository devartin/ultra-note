# 2026 small models: tool calling and agent quality

Sweep date: 2026-12-15. Angle: function calling, multi-turn agentic tool use, restraint (knowing when *not* to call),
and MCP-style tool environments, for a model that must fit a **6 GB VRAM GPU or an 8–16 GB laptop (CPU / iGPU /
Apple Silicon)**, with an optional 8–12+ GB tier. Only 2026 releases count as candidates; older models are baselines.

Evidence rules used here:
- Every number carries its source.
- **[V]** means vendor-reported, i.e. on the card of the model's own maker.
- **[X]** means a vendor reporting a *competitor's* model. It is still not independent, but it is a cross-check.
- **[I]** means independent: Artificial Analysis, the official BFCL board, or a third-party harness.
- **Unverified** marks anything I could not confirm at the primary source.

---

## 1. Answer first

### 1.1 The headline facts that shape the choice

1. **No 2026 small model is on the official BFCL V4 leaderboard.**
   - The board was last updated 2026-04-12 and its latest changelog entry is 2025-10-01.
   - Its 109 rows contain no Qwen3.5, Gemma 4, LFM2.5/3, MiniCPM5, Nemotron 3, Granite 4.2 or Nanbeige4.2/4.3.
   - So every 2026 BFCL number is self-reported, and vendors disagree with each other by up to ~15 points on the same competitor model (§4.1).
2. **The only independent tool-use numbers for 2026 small models** come from three places:
   - Artificial Analysis (AA): τ²-Telecom and τ³-Banking, which the MiniCPM5 card cites and marks with †, plus the AA Intelligence Index.
   - NVIDIA's NeMo-Gym harness. It is the vendor for its own models but a third party for Qwen3.5 and Gemma 4.
   - One small CPU-laptop hobby benchmark.
3. **Restraint is the biggest gap between families.**
   - On When2Call (multi-turn) in NVIDIA's harness, Gemma 4 E4B and the NVIDIA Bolt derivative score about 63, while Qwen3.5-4B scores 37.85 and Nemotron-3-Nano-4B 27.70.
   - On RelyToolBench the pattern repeats: Gemma 4 and Bolt about 61–63, Qwen3.5-4B 43.35.
   - Qwen3.5 is the strongest multi-turn task solver (τ²) and the weakest at declining.
   - So whichever base we pick, our fine-tune must teach restraint and clarification explicitly.
4. **Quantisation hits agentic scores hard on some bases.**
   - Qwen3.5-4B's Tau2 falls from 75.06 (BF16) to 61.74 (Q4_K_M) in NVIDIA's harness.
   - Bolt-E4B barely moves: 55.10 to 52.32.
   - Single-turn BFCL barely moves for either.
   - We must evaluate the *shipped quant*, not BF16.
5. **The tool-specialist lineages are dormant in 2026.**
   - xLAM, Hammer, ToolACE, Arch-Function, Gorilla/OpenFunctions, NexusRaven and Functionary had no new releases this year (§7).
   - Tool skill moved into general small models trained with multi-environment RL: LFM3, MiniCPM5, Nanbeige4.x, Bolt, K2-Horizon and Granite 4.2.
   - Only *tiny* (30M–300M) on-device tool routers are new, such as Cactus needle2/needle3, Falcon-H1-Tiny-Tool-Calling and LittleLamb.

### 1.2 Ranked recommendation (tool-calling angle, default tier)

| Rank | Model (instruct repo → base to fine-tune) | Why, for tool calling | Main risk |
|---|---|---|---|
| 1 | **`Qwen/Qwen3.5-4B`** → `Qwen/Qwen3.5-4B-Base` | The best-corroborated multi-turn agent in class: AA τ²-Telecom **92.1 [I]**; NVIDIA harness Tau2 **75.06 [X]**, ToolSandbox 69.54, BFCL-v3 70.95; Qwen card TAU2 79.9, BFCL-V4 50.3 [V]. The most fine-tunes and agent derivatives (QwenPaw, Agents-A1, DR-Tulu2, Tev1) show the base takes agent RL well. Hybrid DeltaNet keeps the KV cache at ~32 KiB/token (32k ≈ 1 GiB), so 4-bit weights plus 32k fit a 6 GB card. Apache-2.0. | Poor restraint: When2Call MT 37.85, RelyToolBench 43.35 [X]. Q4 sensitivity on Tau2 (−13 pts). AA τ³-Banking only 6.8 [I]. Vendors' BFCL v4 figures for it range 50.3–56.8. |
| 2 | **`openbmb/MiniCPM5-2B`** → `openbmb/MiniCPM5-2B-Base` (also `-Midtrain`, `-SFT`) | The strongest Apache-licensed tool scores per GB: BFCL v4 **66.6**, τ²-Telecom 97.1, Claw-Gym 59.2, GAIA-text 88.7 [V, internal]. Its **τ³-Banking 20.8 is the highest AA-sourced figure in the table [I†]**, against 6.8 for Qwen3.5-4B. Plain Llama architecture, the easiest for a pure-Rust runtime (candle or mistral.rs). Intermediate checkpoints are published, so we can start our SFT from Midtrain. Q4_K_M is 1.56 GB, so it fits even an 8 GB laptop at 32k. | Most numbers are internal and only the † cells are AA. Full attention in every layer means 42 KiB/token. Needs its own tool parser (`minicpm5`, which llama.cpp has). |
| 3 | **`google/gemma-4-E4B-it`** → `google/gemma-4-E4B`; or NVIDIA's RL'd **`nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16`** | The best restraint of any small family: When2Call MT 62.90 (E4B) and **63.36 (Bolt)**; RelyToolBench 61.60 / 63.16 [V/X, NVIDIA harness]. Bolt shows multi-env GRPO on this base lifts Tau2 from 38.50 to 55.10 and IFBench from 42.84 to 63.79, which is a public template for our own RL. Robust to Q4 (ToolSandbox *rose* at Q4). | 8B total parameters with Per-Layer Embeddings. The q4_0 QAT file is 5.15 GB and Bolt Q4_K_M is 6.18 GB, so a 6 GB card fits only if the PLE tables stay in host RAM (unverified). Weak τ² out of the box (AA τ²-Telecom 20.8 [I]). Bolt's licence is OpenMDW-1.1. |
| 4 | **`LiquidAI/LFM3-1.7B`** → `LiquidAI/LFM3-1.7B-Base` | The top single-call scores of any 2026 small model: BFCL V4 **71.39**, ToolSandbox **80.36**, τ³ 4-domain average 68.01, IFEval 96.66, IFBench 73.03 [V]. Trained with GRPO on a 108-tool phone-app environment. The smallest and fastest on CPU: Q4_K_M 1.10 GB, ~12 KiB/token KV. llama.cpp has a dedicated LFM3 parser that supports deferred tools. | Licence: not licensed for commercial use above US$10M revenue (quoted §11). Weak at long-horizon work: MCP-Atlas 32.57 [V]; Toolathlon 1.85 and Terminal-Bench 2.1 12.92 per the Nanbeige card [X]. RULER-128K 65.56. |
| 5 | **`Nanbeige/Nanbeige4.3-3B`** → `Nanbeige/Nanbeige4.2-3B-Base` | The strongest long-horizon agent claims at ≤4B: Toolathlon-verified **64.80**, Terminal-Bench 2.1 **68.57**, Claw-Eval 71.97, AutomationBench 57.17 [V]. Independently, it is **AA Intelligence Index 15, the highest open-weights model under 20B total (AA, 2026-12-09) [I]**. Apache-2.0. Has a non-thinking mode. | One week old (2026-12-08). Extremely verbose: ~121k output tokens per AA task. It is a looped transformer (22 layers × 2), and llama.cpp gives each loop its own KV, so the cache is 176 KiB/token and **32k needs ~5.5 GiB for KV alone**. That rules it out of the 6 GB default beyond ~8–16k context. Belongs on the watch list or the larger tier. |
| 6 | `IFM/K2-Horizon-3.7B` | BFCL v4 64.6, Terminal-Bench 2.1 39.7 [V]. A paper exists (HF papers 2611.21003). Apache-2.0. | 5.06B total parameters despite the name. τ³-Banking 17.7 [V]. Little third-party use yet. |
| 7 | `ibm-granite/granite-4.2-3b` | τ³-bench 50.99, IFBench 74.33, BFCL v4 52.41 [V]. Apache-2.0, enterprise provenance. Claw-Gym 60.0 per the MiniCPM5 card [X]. | KV cache is 80 KiB/token, so 32k ≈ 2.5 GiB; RULER-128K 55.30. Scored 0.520 in the hobby CPU test and 40% on AgentFloor (granite4:3b, the older 4.0 version). |
| fallback | `Qwen/Qwen3.5-2B` | Same stack as rank 1, about 1.4 GB at Q4, and AA τ²-Telecom 69.0 [I]. | BFCL-V4 43.6, TAU2 48.8 [V]. |

**Optional larger tier (8–12+ GB VRAM / 16–32 GB unified memory):**
- **`Qwen/Qwen3.5-9B`**: BFCL-V4 66.1, TAU2 79.1 [V]. LFM3 card [X]: BFCL V4 62.83, ToolSandbox 76.41, MCP-Atlas 42.67.
- **`IFM/K2-Horizon-7B`**: BFCL v4 67.0 [V].
- **`openbmb/MiniCPM5-15B-A2.5B`**: MoE, 2.5B active.
- **`LiquidAI/LFM2.5-8B-A1B`**: fast on CPU, LFM licence. Its tau numbers conflict sharply, see §4.2.
- **`ibm-granite/granite-4.2-8b`**: τ³-bench 66.34 [V].
- **`Nanbeige/Nanbeige4.3-3B`** belongs here too because of its KV footprint.

**My pick for this angle.**
- Fine-tune from **Qwen3.5-4B-Base** as the primary, with **MiniCPM5-2B (Midtrain/SFT)** as the low-RAM or pure-Rust variant.
- Borrow the Bolt recipe (multi-env GRPO with explicit restraint and relevance environments) to close Qwen's When2Call gap.
- If Gemma's PLE tables can be kept off-GPU in our runtime, E4B becomes the safest "won't call a tool wrongly" base.
- Do **not** pick on BFCL v4 alone: the spread across vendors' harnesses is larger than the gaps between candidates.

---

## 2. Method

**Official leaderboard data.**
- Pulled from `raw.githubusercontent.com/ShishirPatil/gorilla/gh-pages/` (`data_overall.csv` and `leaderboard.html`).
- Pulled the BFCL CHANGELOG from the `main` branch.
- The leaderboard host gorilla.cs.berkeley.edu was blocked by the proxy, so I read the GitHub Pages source instead.

**Model discovery on the Hugging Face API.**
- Hub searches and tag filters: `function-calling`, `tool-calling`, `tool-use`, `agent`, `mcp`.
- Author listings for Salesforce, MadeAgents, Team-ACE, katanemo, Nexusflow, watt-ai, gorilla-llm, meetkai, janhq, nvidia, Cactus-Compute, LiquidAI, openbmb, Qwen, ibm-granite, Nanbeige and IFM.
- Every 2026 hit was filtered by `createdAt`.

**Model cards.** I read the README, chat template, config and api JSON for about 90 repos, cached under `raw/cards/` and `raw/tc/cards/`.
- Benchmark tables were transcribed from the cards.
- Where one vendor reports another vendor's model, I recorded that as a cross-check **[X]**.

**Independent sources.**
- Artificial Analysis pages, reached through WebSearch.
- A third-party CPU benchmark on GitHub: MikeVeerman/tool-calling-benchmark.
- arXiv abstracts through WebSearch snippets only, because arxiv.org was blocked.

**Runtime support.**
- llama.cpp `master`: `common/chat.cpp` (tool-call parsers), `src/llama-arch.cpp` (architectures) and `src/models/nanbeige.cpp` (looped KV).
- Read via raw.githubusercontent.com.

**Not done.** No weights were downloaded and nothing was run: the container has no GPU and a shared disk. All numbers are as reported by their sources.

---

## 3. Official BFCL V4 leaderboard: status and pre-2026 small baselines

**Sources:**
- https://raw.githubusercontent.com/ShishirPatil/gorilla/gh-pages/data_overall.csv
- https://raw.githubusercontent.com/ShishirPatil/gorilla/gh-pages/leaderboard.html (header: "Last Updated: 2026-04-12")
- https://raw.githubusercontent.com/ShishirPatil/gorilla/main/berkeley-function-call-leaderboard/CHANGELOG.md (newest entry: Oct 1, 2025)

The board has 109 rows. A grep for `qwen3.5`, `gemma-4`, `LFM`, `MiniCPM5`, `Nemotron-3`, `granite-4.2` and `2026` finds **0 rows**.

The BFCL V4 overall score is weighted: agentic 40% (web search plus memory), multi-turn 30%, live 10%, non-live 10%, irrelevance and hallucination 10%.

**Small models on the official board (all pre-2026, baselines only):**

| Rank | Model | Overall | Non-live | Live | Multi-turn | Web search | Memory | Relevance | Irrelevance | Licence |
|---|---|---|---|---|---|---|---|---|---|---|
| 25 | Nanbeige4-3B-Thinking-2511 (FC) | **51.40** | 81.58 | 79.42 | 51.12 | 21.50 | 36.77 | 75.00 | 83.09 | apache-2.0 |
| 42 | xLAM-2-3b-fc-r | 41.22 | | | | | | | | cc-by-nc-4.0 |
| 54 | Qwen3-4B-Instruct-2507 (FC) | 35.68 | 87.88 | 76.39 | 22.12 | 3.00 | 17.63 | 87.50 | 84.93 | apache-2.0 |
| 56 | Arch-Agent-3B | 35.36 | | | | | | | | katanemo-research |
| 68 | Hammer2.1-3b | 29.71 | | | | | | | | cc-by-nc-4.0 / qwen-research |
| 71 | Qwen3-1.7B (FC) | 28.41 | | | | | | | | apache-2.0 |
| 98 | Llama-3.2-3B-Instruct | 21.95 | | | | | | | | llama3.2 |
| 101 | Gemma-3-4b-it | 19.62 | | | | | | | | gemma |
| 103 | Granite-4.0-350m | 18.98 | | | | | | | | apache-2.0 |

**Calibration: vendor versus official on the same model.**
- The Qwen3-4B-2507 card reports BFCL-V4 **39.9**; the official board shows **35.68**.
- So expect vendor BFCL v4 figures to run a few points above an official run.
- The xLAM-2, Hammer and Arch tool specialists are non-commercial or research-licensed, and are beaten by Nanbeige4-3B (2025-11) on the same board.

---

## 4. Cross-model score tables (2026 small models)

Each table keeps one source's numbers together, so the harness stays constant inside a table.

### 4.1 BFCL v4 overall: who reports what (all vendor harnesses; none official)

| Model ↓ / reported by → | Own card [V] | LFM3 card [X] | MiniCPM5 card [X] | K2-Horizon card [X] | LFM2.5-2.6B card [X] | LFM2.5-8B card [X] |
|---|---|---|---|---|---|---|
| Qwen3.5-4B | 50.3 (thinking) | 55.12 | 56.8 | 55.7 | 50.56 | 54.01 |
| Qwen3.5-9B | 66.1 | 62.83 | — | — | — | — |
| Qwen3.5-2B | 43.6 | — | 43.6 | — | — | — |
| LFM3-1.7B | **71.39** | — | — | — | — | — |
| MiniCPM5-2B | **66.6** | 62.65 | — | — | — | — |
| K2-Horizon-3.7B | 64.6 | — | — | — | — | — |
| LFM2.5-2.6B | 56.88 | 55.89 | 61.1 | — | — | — |
| granite-4.2-3b | 52.41 | — | 52.2 | 50.8 | — | — |
| LFM2.5-8B-A1B | 49.73 or 48.50 (two tables) | — | 49.2 | — | — | — |
| Gemma-4-E4B-it | — | 48.25 | 47.0 | — | — | 33.92 |
| Gemma-4-E2B-it | — | — | 36.6 | — | — | 31.91 |
| Nemotron-3-Nano-4B | — | — | 43.7 | 36.8 | — | — |
| LFM2.5-350M | 21.86 | — | — | — | — | — |

What the table shows:
- On Qwen3.5-4B, vendors disagree within a 50.3–56.8 band.
- Gemma-4-E4B ranges from 33.92 to 48.25, a 14-point spread.
- So BFCL v4 gaps under ~5 points between candidates are not meaningful.

**Sources (each card):**
- https://huggingface.co/Qwen/Qwen3.5-4B
- https://huggingface.co/Qwen/Qwen3.5-9B
- https://huggingface.co/Qwen/Qwen3.5-2B
- https://huggingface.co/LiquidAI/LFM3-1.7B
- https://huggingface.co/openbmb/MiniCPM5-2B
- https://huggingface.co/IFM/K2-Horizon-3.7B
- https://huggingface.co/LiquidAI/LFM2.5-2.6B
- https://huggingface.co/LiquidAI/LFM2.5-8B-A1B
- https://huggingface.co/ibm-granite/granite-4.2-3b
- https://huggingface.co/LiquidAI/LFM2.5-350M

**BFCL v3 (older and saturating), for reference:**
- LFM2.5-8B-A1B 64.79 / 64.36 [V].
- LFM2.5-1.2B-Instruct 49.12 [V].
- LFM2.5-1.2B-Thinking 56.97 [V].
- LFM2.5-350M 44.11 [V].
- Nemotron-3-Nano-4B 61.1 [V].
- kakaocorp/kanana-2-3b-instruct: BFCL-v3 Live 71.94 and Multi-Turn 17.12, against Qwen3.5-2B 66.96 / 6.27 [V] (https://huggingface.co/kakaocorp/kanana-2-3b-instruct).
- OVHaiLLM/Olala-v1.0-mini-7A1B card: Olala 59.6, LFM3 74.1, LFM2.5-2.6B 67.9, Qwen3.5-4B 67.8, Qwen3.5-2B 59.2 [V/X] (https://huggingface.co/OVHaiLLM/Olala-v1.0-mini-7A1B).

### 4.2 Multi-turn customer-service agents: τ²-bench / τ³-bench

**Independent figures (Artificial Analysis).** These are quoted on the MiniCPM5-2B card, whose footnote reads: *"Scores marked † come from the official Artificial Analysis release; all others are reproduced internally."*

| Model | AA τ²-Telecom [I] | AA τ³-Banking [I] |
|---|---|---|
| Qwen3.5-4B | **92.1** | 6.8 |
| Qwen3.5-2B | 69.0 | — (2.1 internal) |
| Nemotron-3-Nano-4B | 28.1 | — (1.2 internal) |
| Gemma-4-E4B-it | 20.8 | — (4.1 internal) |
| Gemma-4-E2B-it | 20.8 | — (3.9 internal) |
| LFM2.5-8B-A1B | **16.1** | — (3.4 internal) |
| MiniCPM5-2B | — (97.1 internal) | **20.8** |
| LFM2.5-2.6B | — (90.4 internal) | 7.2 |
| granite-4.2-3b | — (40.9 internal) | 5.6 |

Source: https://huggingface.co/openbmb/MiniCPM5-2B (the † marks are verified in the cached README).

AA Intelligence Index v4.1 (June 2026) swapped τ²-Telecom for τ³-Banking. Banking is far harder: every small model scores 1–21 on it.

**Red flag: LFM2.5-8B-A1B.**
- Its own card reports Tau² Telecom **88.07** (up from 13.60 for LFM2-8B-A1B) and Retail 39.82 [V].
- AA's τ²-Telecom is **16.1** [I].
- In the same LFM table, Qwen3.5-4B scores 87.72 [X], close to AA's 92.1, and Gemma-4-E4B 26.75 [X], close to AA's 20.8.
- So the LFM harness is roughly AA-consistent for the other models but not for its own. This suggests a reasoning-mode, parser or chat-template difference.
- Treat LFM2.5-8B's τ² claim as unconfirmed.

**Vendor-reported τ² and τ³:**
- Qwen3.5-4B TAU2-Bench 79.9; Qwen3.5-9B 79.1; Qwen3.5-2B 48.8; Qwen3.5-0.8B 11.6 [V]. Qwen notes its τ² airline domain uses the corrections described in the Claude Opus 4.5 system card.
- Gemma 4 card, Tau2 average over 3 domains [V]: E4B 42.2%, E2B 24.5%, 12B 69.0%.
- NVIDIA-Nemotron-3-Nano-4B, Tau2 Airline / Retail / Telecom [V]:
  - one table gives 28.0 / 34.8 / 24.9;
  - another gives 33.3 / 39.8 / 33;
  - the card is internally inconsistent.
- LFM3-1.7B τ³ 4-domain average [V/X]: LFM3 68.01, LFM2.5-2.6B 56.77, MiniCPM5-2B 69.44, Gemma4-E4B 33.53, Qwen3.5-4B 65.98, Qwen3.5-9B 67.11.
- LFM2.5-2.6B τ³-Banking 5.67 [V]; LFM2.5-350M τ² Telecom 18.86 [V].
- granite-4.2 [V], for 3B / 8B / 30B: τ³-bench 50.99 / 66.34 / 68.05; τ³ average 45.78 / 58.06 / 62.00.
- K2-Horizon-3.7B τ³-Banking 17.7 [V]; NVIDIA-Nemotron-Labs-Dory1.0-4B τ³-Banking 11.6 [V].
- InternScience/Agents-A1-4B τ²-Bench **78.2**, against Qwen3.5-4B 79.9 in the same table, with VitaBench 40.3 against 22.0 and MatTools 49.3 against 10.9 [V] (https://huggingface.co/InternScience/Agents-A1-4B).
- MiniCPM5-1B: one aggregator in a WebSearch snippet lists 82.5% τ²-Telecom. **Unverified.**

### 4.3 NVIDIA NeMo-Gym head-to-head: the one harness that runs all four main families

Source: https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16; the same table is on https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB.

Values are BF16 / Q4_K_M.

| Benchmark | Bolt-E4B [V] | Gemma-4-E4B-it [X] | Qwen3.5-4B [X] | Nemotron-3-Nano-4B [V] |
|---|---|---|---|---|
| BFCL-v3 | 68.51 / 67.31 | 66.39 / 65.03 | **70.95 / 70.56** | 61.10 / 59.07 |
| When2Call (multi-turn) | **63.36** / 60.50 | 62.90 / 61.12 | 37.85 / 42.88 | 27.70 / 35.96 |
| ToolSandbox | 68.77 / 74.13 | 65.43 / 68.31 | **69.54 / 74.51** | 57.88 / 59.78 |
| Tau2 | 55.10 / 52.32 | 38.50 / 38.72 | **75.06** / 61.74 | 29.20 / 14.89 |
| RelyToolBench | **63.16 / 69.29** | 61.60 / 67.15 | 43.35 / 38.34 | 41.20 / 38.97 |
| IFBench | **63.79 / 64.00** | 42.84 / 42.67 | 58.91 / 66.67 | 60.10 / 58.58 |
| RULER-64K | 86.99 | 86.55 | **95.15** | 91.51 |

Bolt-E2B card (https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16, 2026-11-18). Values are BF16 for Bolt-E2B / Gemma4-E2B / Qwen3.5-2B:

| Benchmark | Bolt-E2B | Gemma4-E2B | Qwen3.5-2B |
|---|---|---|---|
| BFCL-v3 | 62.69 | 60.33 | 65.33 |
| When2Call MT | 61.50 | 61.29 | 39.21 |
| ToolSandbox | 49.60 | 44.20 | 45.47 |
| Tau2 | 31.27 | 27.78 | **61.48** |
| IFBench | 49.08 | 37.50 | 41.75 |
| RelyToolBench | 37.73 | 26.39 | 23.64 |

**Reading:**
- The Gemma 4 lineage is reliably better at *not* calling, through When2Call and RelyToolBench, at both 2B and 4B.
- The Qwen3.5 lineage is reliably better at *completing* multi-turn tasks (τ²).
- Bolt's RL closes part of Gemma's τ² gap (38.5 to 55.1) without losing restraint.
- Several scores move up at Q4 (Qwen When2Call 37.85 to 42.88; Bolt ToolSandbox 68.77 to 74.13). Run-to-run noise on these suites is therefore roughly ±5 points, so single runs should not decide close calls.

### 4.4 Long-horizon and MCP-style tool environments

**LFM3-1.7B card** (https://huggingface.co/LiquidAI/LFM3-1.7B). Columns: LFM3-1.7B / LFM2.5-2.6B / MiniCPM5-2B / Gemma4-E4B / Qwen3.5-4B / Qwen3.5-9B.

| Benchmark | LFM3-1.7B | LFM2.5-2.6B | MiniCPM5-2B | Gemma4-E4B | Qwen3.5-4B | Qwen3.5-9B |
|---|---|---|---|---|---|---|
| ToolSandbox | **80.36** | 78.04 | 68.16 | 69.27 | 75.40 | 76.41 |
| MCP-Atlas (up to 256 turns) | 32.57 | 16.45 | 26.38 | 6.19 | 41.37 | **42.67** |

Other LFM3 figures:
- RULER-128K: LFM3 65.56 against Qwen3.5-4B 84.63.
- MarkTechPost reports LFM3 WebArena-Verified 38.42 (secondary source, unverified).

**MiniCPM5-2B card.** Columns: MiniCPM5-2B / LFM2.5-2.6B / Qwen3.5-2B / Gemma4-E2B / Qwen3.5-4B / granite-4.2-3B / Nemotron-3-Nano-4B / Gemma4-E4B / LFM2.5-8B-A1B.

| Benchmark | MiniCPM5-2B | LFM2.5-2.6B | Qwen3.5-2B | Gemma4-E2B | Qwen3.5-4B | granite-4.2-3B | Nemotron-3-Nano-4B | Gemma4-E4B | LFM2.5-8B-A1B |
|---|---|---|---|---|---|---|---|---|---|
| Claw-Gym | 59.2 | 19.3 | 25.5 | 31.3 | 51.6 | **60.0** | 33.7 | 37.9 | 2.7 |
| WildClaw | **23.9** | 10.2 | 9.2 | 8.9 | 17.0 | 20.0 | 8.9 | 14.3 | 4.5 |
| QwenClaw | **42.9** | 19.3 | 18.2 | 14.5 | 37.1 | 36.4 | 16.8 | 16.7 | 4.5 |

MiniCPM5-2B also reports GAIA-text 88.7.

**Nanbeige4.3-3B card** (https://huggingface.co/Nanbeige/Nanbeige4.3-3B). Columns: Nanbeige4.3-3B / LFM3-1.7B / MiniCPM5-2B / Spark-X2.6-4B / Qwen3.5-9B / Ornith1.5-9B / NeoHorse1-9B / MiniCPM5-15B-A2.5B.

| Benchmark | Nanbeige4.3-3B | LFM3-1.7B | MiniCPM5-2B | Spark-X2.6-4B | Qwen3.5-9B | Ornith1.5-9B | NeoHorse1-9B | MiniCPM5-15B-A2.5B |
|---|---|---|---|---|---|---|---|---|
| Toolathlon-verified | **64.80** | 1.85 | 4.63 | 30.60 | 26.85 | 52.78 | 28.70 | 25.22 |
| Terminal-Bench 2.1 | **68.57** | 12.92 | 12.36 | 65.17 | 29.20 | 55.06 | 30.34 | 50.20 |

Other Nanbeige4.3-3B figures:
- Claw-Eval 71.97, AutomationBench 57.17, EnterpriseOps-Gym 43.20, WorkspaceBench Lite 58.17, BankerToolBench 41.10, SpreadsheetBench v2 19.70, AA-LCR 79.12.
- The card also shows cross-harness runs in CodeBuddy, DeepSeek Harness and Claude Code.

**Nanbeige4.2-3B card** (https://huggingface.co/Nanbeige/Nanbeige4.2-3B, 2026-07-21):
- MCP-Atlas **57.8**, against Qwen3.5-4B 40.8 and Gemma4-E4B 15.0.
- Claw-Gym 65.0; Terminal-Bench 2.0 44.1.

**K2-Horizon-3.7B card** (https://huggingface.co/IFM/K2-Horizon-3.7B):

| Benchmark | Before the anti-doom stage | Released checkpoint |
|---|---|---|
| BFCL v4 | 51.0 | 64.6 |
| Terminal-Bench 2.1 | 25.1 | 39.7 |

The 7B version reaches BFCL v4 67.0 and Terminal-Bench 2.1 44.6.

**Independent corroboration for Nanbeige4.3-3B.** Artificial Analysis, 2026-12-09:
- AA Intelligence Index **15** (v5.0.2), the highest open-weights model under 20B total.
- Output is very verbose: ~121k tokens per task, against 84k for MiniCPM5-15B-A2.5B and 91k for K2-Horizon-3.7B.
- Sources: https://artificialanalysis.ai/de/articles/nanbeige4-3-3b-is-the-highest-scoring-open-weights-model-under-20b-total-parameters and https://artificialanalysis.ai/models/nanbeige4-3-3b
- I found no independent AA τ³ or terminal sub-score for it.

**Public MCP leaderboards.** The Scale MCP-Atlas board (https://labs.scale.com/leaderboard/mcp_atlas) lists frontier models only. I found no small 2026 model on MCP-Atlas, MCPMark or MCP-Universe public boards (WebSearch, 2026-12-15).

### 4.5 Instruction following, which drives argument and format fidelity

IFBench [V], with the source card in brackets:
- LFM3-1.7B 73.03 [LFM3].
- granite-4.2-3b **74.33** [Granite].
- Bolt-E4B 63.79 [NVIDIA].
- Qwen3.5-4B 59.2 [Qwen] or 58.91 [NVIDIA].
- LFM2.5-2.6B 59.17 [LFM].
- Agents-A1-4B 69.1 [InternScience].
- Gemma-4-E4B-it 42.84 [NVIDIA].
- Qwen3.5-2B 41.3 [Qwen].

IFEval [V]: LFM3 96.66, Qwen3.5-4B 89.8, Agents-A1-4B 94.8.

### 4.6 Long context, which matters for big tool outputs and large datasets

- Qwen3.5-4B: RULER-64K 95.15 [X, NVIDIA]; RULER-128K 84.63 [X, LFM3 card]; AA-LCR 57.0 and LongBench v2 50.0 [V].
- Nemotron-3-Nano-4B: RULER-128K 91.1 [V].
- Gemma4-E4B: RULER-64K 86.55 [X].
- LFM3: RULER-128K 65.56 [V].
- granite-4.2-3b: RULER-128K 55.30 [V].
- Nanbeige4.3: AA-LCR 79.12 [V].

---

## 5. Per-candidate notes (repo ids, dates, licence, tool format, fit)

Notes on these figures:
- Dates are the Hugging Face `createdAt`, from the API JSON cached in `raw/cards/*/api.json`, unless an announcement is noted.
- Parameter counts are safetensors totals.
- Memory figures come from the sibling file `sweep-recency.md` §4: 4-bit weights, fp16 KV.

### 5.1 Qwen/Qwen3.5-4B (instruct, thinking by default) and Qwen/Qwen3.5-4B-Base
- **Release:** createdAt 2026-02-27 for both. **Size:** 4.66B including the vision tower. **Licence:** apache-2.0.
- **Architecture:** 24 Gated DeltaNet layers plus 8 full-attention layers; kv4, head dim 256. KV ≈ 32 KiB/token. 262,144 native context.
- **Tool format:** Qwen3-Coder XML, `<tool_call><function=NAME><parameter=ARG>…</parameter></function></tool_call>`. llama.cpp parses it ("Qwen3-Coder XML tool calls, also used by Nemotron Nano 3, Qwen3.5 …" in `common/chat.cpp`). vLLM uses `qwen3_coder` / `qwen3_xml`.
- **Fit:** ~4.2 GB total at 32k, so it fits a 6 GB card. 64k ≈ 5.2 GB. An 8 GB laptop is fine at 8–16k.
- **Strengths:** τ² (AA 92.1); long context; an ecosystem of agent fine-tunes (§8).
- **Weaknesses:** restraint; Q4 τ² drop; Banking (AA 6.8).
- **Larger sibling:** `Qwen/Qwen3.5-9B` (9.65B, BFCL-V4 66.1, TAU2 79.1).

### 5.2 openbmb/MiniCPM5-2B and openbmb/MiniCPM5-2B-Base (-Midtrain, -SFT)
- **Release:** instruct createdAt 2026-09-06; Base 2026-08-27. **Size:** 2.52B. **Licence:** apache-2.0.
- **Architecture:** Llama, 42 layers, kv2, head dim 128, full attention. KV 42 KiB/token. 131,072 context. Official Q4_K_M is 1.56 GB.
- **Tool format:** XML `<function name=…><param name=…>`. The system prompt carries a `<tool_def_sep>` placeholder. llama.cpp has a MiniCPM5 parser; the card recommends SGLang with the `minicpm5` parser.
- **Strengths:** best AA τ³-Banking among small models (20.8†); BFCL v4 66.6 [V]; Claw/WildClaw leader among 2B models [V]. Training-stage checkpoints are published.
- **Weakness:** independent coverage is limited to τ³-Banking. Toolathlon 4.63 per the Nanbeige card [X], so long-horizon terminal work is weak.

### 5.3 google/gemma-4-E4B-it and google/gemma-4-E4B; nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
- **Gemma release:** 2026-03-02. **Size:** 8.00B total (4.5B effective, with Per-Layer Embeddings). **Licence:** apache-2.0.
- **Gemma architecture:** 35 SWA-512 layers plus 7 global, 18 KV-shared layers. KV ≈ 16 KiB/token (estimate). 131,072 context.
- **Bolt:** createdAt 2026-10-05; the card says "Hugging Face 10/23/2026". Context 64K. Licence OpenMDW-1.1, with Gemma under Apache-2.0. Post-trained from gemma-4-E4B-it with multi-environment GRPO covering instruction following, multi-step tool use, multi-turn and structured output.
- **Quantised builds:** `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB` (Q4_K_M, 6.18 GB file). The card says deployment through "llama.cpp (recipe pending)".
- **Tool format:** `<|tool_call>call:NAME{…}<tool_call|>`, with `<|tool_response>`. llama.cpp has a Gemma4 parser.
- **Fit caveat:** q4_0 QAT is 5.15 GB. A 6 GB card works only if the PLE tables stay in host RAM. This is unverified and must be measured.

### 5.4 LiquidAI/LFM3-1.7B and LiquidAI/LFM3-1.7B-Base
- **Release:** createdAt 2026-10-23; Base 2026-10-26. **Size:** 1.73B. **Licence:** lfm1.0 (LFM Open License v1.0, with a revenue threshold; see §11).
- **Architecture:** 13 conv + 6 full-attention + 5 SWA-256 layers. KV ≈ 12 KiB/token. 262,144 context. Q4_K_M 1.10 GB.
- **Tool format:** Qwen3-Coder-style XML `<tool_call>` in the template. llama.cpp has a dedicated LFM2/LFM2.5/LFM3 path with `<additional_tools>` deferred-tool support.
- **Training note:** GRPO on "Call the right tools in a 108-tool phone app" (card). That is close to our use case: a fixed app tool set.

### 5.5 Nanbeige/Nanbeige4.3-3B (built on Nanbeige/Nanbeige4.2-3B / -Base)
- **Release:** createdAt 2026-12-08. **Size:** 4.17B total, 3B non-embedding. **Licence:** apache-2.0.
- **Architecture:** looped, 22 layers × 2, kv8, head dim 128. 524,288 context.
- **Training:** on-policy distillation from Nanbeige4.3-33B, then RL. Thinking with `preserve_thinking`; a non-thinking mode exists.
- **KV finding, verified from source.** In llama.cpp `src/models/nanbeige.cpp`:
  - the logical layer count is expanded "before load_tensors() allocates layers / KV" to `n_layer_phys * n_loops`;
  - the comment reads "Share physical weights across loops; each slot still has its own KV index."
  - So the KV is 44 × 8 × 128 × 2 × 2 B = **176 KiB/token** in fp16: 8k ≈ 1.4 GiB, 32k ≈ 5.5 GiB.
  - With Q4_K_M weights at 2.79 GB, a 6 GB card only fits ~8–16k context, or more with a q8/q4 KV cache.
  - The sibling file marked this as "unverified"; it is now confirmed from the code.
- **Tool format:** Qwen3-Coder XML `<tool_call>`. llama.cpp lists `nanbeige` as a native architecture.

### 5.6 Others worth tracking
- **`IFM/K2-Horizon-3.7B`.** 2026-09-01, apache-2.0, 5.06B total. Paper "K2-Horizon" on HF papers 2611.21003, published 2026-11-16.
- **`ibm-granite/granite-4.2-3b`.** 2026-08-07, apache-2.0, 3.66B. Base is `ibm-granite/granite-4.1-3b-base`. KV 80 KiB/token.
- **`nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16`.** 2026-03-07; the card says 3/16/2026. Licence: NVIDIA Nemotron Open Model License (`license: other`, link https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-nemotron-open-model-license/, not fetched, so its terms are **unverified**). Weak on τ² and restraint. Strong RULER-128K (91.1).
- **`LiquidAI/LFM2.5-2.6B`.** 2026-07-28, lfm1.0. BFCLv4 56.88, ToolSandbox 77.83 [V].
- **`XHToken/Spark-X2.6-4B`.** 2026-10-19, apache-2.0. Terminal-Bench 2.1 65.17 and Toolathlon 30.60 per the Nanbeige card [X]. I did not find tool benchmarks on its own card in this sweep.

---

## 6. Quantisation sensitivity (tool use)

**Source:** the NVIDIA Bolt-E4B card, which gives BF16 and Q4_K_M runs of the same harness (§4.3).

**Large drop, Qwen3.5-4B:**
- Tau2 75.06 → 61.74 (−13.3).
- RelyToolBench 43.35 → 38.34.

**Severe drop, Nemotron-3-Nano-4B:**
- Tau2 29.20 → 14.89.

**Stable, Gemma4-E4B and Bolt:**
- Gemma4-E4B Tau2 38.50 → 38.72.
- Bolt Tau2 55.10 → 52.32.

**Single-turn BFCL-v3 is nearly unaffected for all four (≤2 points).** Multi-turn, stateful tasks are where 4-bit hurts.

**Implication.**
- Measure our fine-tune at the shipped quant (Q4_K_M or Q5_K_M, or an MLX 4-bit).
- Consider QAT, or a Q5/Q6 default where VRAM allows. Qwen3.5-4B at Q6_K is ~3.5 GB of weights, which still fits 6 GB at 32k.

---

## 7. Tool-specialist landscape in 2026

Sources: HF author listings, https://huggingface.co/api/models?author=<org>&sort=createdAt, cached under `raw/tc/a_*.json`.

### 7.1 Dormant lineages (no 2026 small tool models)

| Lineage | 2026 status |
|---|---|
| Salesforce xLAM | No new xLAM. Only `Salesforce/RetailSim-GRPO-4B` (2026-06-16, from gemma-3-4b-it, no licence field) and BLIP-Live. |
| MadeAgents Hammer | Only `ColorGUI-32B`. |
| Team-ACE (ToolACE) | `Team-ACE/EnvACE-Qwen3-1.7B` and `-8B` (2026-06-12, apache-2.0): environment-synthesis RL on Qwen3, a 2025 base. |
| katanemo (Arch) | No 2026 releases. |
| Nexusflow | No 2026 releases. |
| watt-ai | No 2026 releases. |
| gorilla-llm | No 2026 releases. |
| meetkai | No 2026 releases. |

### 7.2 Jan (janhq)
- `janhq/Jan-v3-4B-base-instruct`: 2026-01-19, from Qwen3-4B-Instruct-2507, apache-2.0.
- `janhq/Jan-code-4b`: 2026-03-02.
- `janhq/Jan-v3.5-4B`: 2026-03-20.
- All are on 2025 bases. In the independent CPU test, `jan-v3:4b` scored 0.560 with restraint 0.000 (§9).

### 7.3 NVIDIA agent models (on older bases)
- `nvidia/Nemotron-Orchestrator-8B`: 2025-11-25.
- `nvidia/Nemotron-Terminal-8B`, `-14B` and `-32B`: 2026-02-17, licence "other".

### 7.4 Tiny on-device tool routers (new in 2026)
- `Cactus-Compute/needle`: 2026-03-16, MIT, ~30M.
- `Cactus-Compute/needle2`: 2026-07-29, apache-2.0, 45M. 14 MB binary, 28 MB RAM, confidence-gated, with a tool-retrieval head and a 256-token window.
- `Cactus-Compute/needle3`: 2026-09-16, apache-2.0, 343k downloads.
- `tiiuae/Falcon-H1-Tiny-Tool-Calling-90M`: 2026-01-12.
- `FrontiersMind/Nandi-Mini-150M-Tool-Calling`: 2026-04-16.
- `MultiverseComputingCAI/LittleLamb-ToolCalling`: 2026-04-28, 0.3B, apache-2.0. Its card reports τ² 18.70, against Qwen3-0.6B 19.59 and functiongemma-270m 5.05 [V/X].

These can't be the assistant. They are possible **pre-router or tool-retriever ideas**, for example narrowing 200 app tools to 10 before the main model sees them.

---

## 8. Agent fine-tunes of 2026 bases

These show what each base supports, and they suggest training recipes.

| Repo | createdAt | Base | Licence | Tool and agent evidence |
|---|---|---|---|---|
| `InternScience/Agents-A1-4B` | 2026-07-13 | Qwen3.5-4B class (4.54B; base not declared in metadata, and the card compares against Qwen3.5-4B) | apache-2.0 | τ²-Bench 78.2 (Qwen3.5-4B 79.9), VitaBench 40.3 (22.0), MatTools 49.3 (10.9), IFBench 69.1, GAIA 95.1 [V]. Uses the `qwen3_coder` parser. |
| `InternScience/Agents-K1` | 2026-05-06 | Qwen3-4B-Instruct-2507 | apache-2.0 | Agent model on a 2025 base. |
| `agentscope-ai/QwenPaw-Flash-2B/4B/9B` | 2026-03-30 | Qwen3.5 | apache-2.0 | Tuned for one agent product: tool invocation, command execution, memory. Evaluated only on its own benchmark. |
| `togethercomputer/Tev1-4B-experimental` | 2026-09-23 | Qwen3.5-4B | not stated | A *decision model*: it picks one of 2–24 labelled options and returns a letter. A pattern for a cheap "which tool or which app" router. |
| `togethercomputer/HybridAgent-8B-Agentic` | 2026-10-09 | Qwen3-8B-Base | MIT | Agentic 8B. |
| `alibaba-pai/AgenticQwen-8B` | 2026-03-16 | Qwen3-8B | — | Agentic 8B. |
| `LocoreMind/LocoOperator-4B` | 2026-02-23 | Qwen3-4B-2507 | MIT | Operator agent. |
| `openbmb/AgentCPM-Explore` | 2026-01-11 | 4B | — | Exploration agent. |
| `lightonai/colgrep-agent-2B` | 2026-10-03 | MiniCPM5-2B | — | Shows MiniCPM5-2B taking agent fine-tuning. |
| `allenai/DR-Tulu2-4B` | 2026-11-30 | Qwen3.5-4B (RL) | — | Deep research, SEAL-0 46.8 [V]. |
| `LiquidAI/d1-3B` | 2026-10-05 | LFM2.5-VL-3B | other | "Decision Index" with a Tools column; it is a decision and vision model, not a general assistant. |

Source for each row: https://huggingface.co/<repo>, with README and API cached in `raw/tc/cards/`.

---

## 9. Independent and small-sample tool tests

### 9.1 MikeVeerman/tool-calling-benchmark
Source: https://raw.githubusercontent.com/MikeVeerman/tool-calling-benchmark/master/README.md

- Setup: CPU laptop, Ollama 0.13.5, Round 3, 20 runs.
- It is a hobby-scale suite but independent, and it runs on exactly our target hardware class.

| Model (Ollama tag) | Agent score | Restraint |
|---|---|---|
| qwen3:1.7b | **0.960** | — |
| lfm2.5:1.2b | 0.920 | 1.000 |
| nanbeige4.1:3b | 0.800 | — |
| jan-v3:4b | 0.560 | 0.000 |
| granite4:3b | 0.520 | — |

### 9.2 AgentFloor (arXiv 2605.00334)
Known only from WebSearch snippets, because arxiv.org was blocked.
- 30 tasks in 6 tiers, 16 open models from 0.27B to 32B.
- Small open models are on par on single-tool tasks and collapse on long-horizon ones.
- granite4:3b reached 40% aggregate.
- **Partially verified** (snippet only).

### 9.3 Other papers (snippet only)
- arXiv 2609.07370 tests only old sub-2B models.
- arXiv 2608.22472 (IFFC) moves function calling to a smaller instruction-following model.

### 9.4 Secondary tracker
- A tracker on a blocked host lists Bolt-E4B When2Call MT 63.36 as the current top score.
- That figure is NVIDIA-reported.

---

## 10. Runtime: tool-call parsers and wire formats (llama.cpp master)

**Sources:**
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/common/chat.cpp
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/models/nanbeige.cpp
- The README shows `llama cli -hf ggml-org/Qwen3.5-0.8B-GGUF`.

**Native architectures** include: `qwen35`, `gemma4`, `lfm2`, `lfm2moe`, `lfm3`, `nanbeige`, `spark2_5`, `minicpm`, `minicpm5_moe`, `granite`, `granite_hybrid`, `nemotron_h`, `falcon-h1`, `jamba`.

**Dedicated tool-call parsers in `common/chat.cpp`:**
- LFM2 / LFM2.5 / LFM3, including `<additional_tools>` deferred tools.
- Gemma4 (`'<|tool_call>call:'`).
- MiniCPM5.
- "Qwen3-Coder XML tool calls, also used by Nemotron Nano 3, Qwen3.5 and StepFun-3.5-Flash".
- Ling 3.0, GigaChatV3, Inkling.

**Wire formats, from the cached chat templates (`tcscripts/ct_*.txt`):**

| Family | Call format |
|---|---|
| Qwen3.5, LFM3, granite-4.2, Nanbeige4.3, Nemotron-3-Nano-4B | `<tool_call>\n<function=NAME>\n<parameter=ARG>\nVALUE\n</parameter>\n</function>\n</tool_call>` (Qwen3-Coder XML) |
| Gemma 4 and Bolt | `<|tool_call>call:NAME{json-like args}<tool_call|>`; results go back in `<|tool_response>` |
| MiniCPM5 | `<function name="…"><param name="…">…</param></function>`; tool definitions are injected at `<tool_def_sep>` |

**Implications for a Rust runtime.**
- If we fine-tune, we control the format. Keeping the base's **native** format preserves the base's prior and makes llama.cpp parsing free.
- The Qwen3-Coder XML format is the most widely shared (five families), and XML-per-parameter is easier to stream-parse and repair than JSON. That favours Qwen3.5 or LFM3 bases for a constrained-decoding grammar in Rust.
- Gemma's format needs its own parser.

---

## 11. Licences (verbatim where they matter)

**Apache-2.0:** Qwen3.5 (LICENSE file in the repo), MiniCPM5, granite-4.2, Nanbeige4.x, K2-Horizon, Gemma 4. Gemma's card metadata is `license: apache-2.0` with `license_link: https://ai.google.dev/gemma/docs/gemma_4_license`; that page was not fetched, so it is **unverified** beyond the tag.

**OpenMDW-1.1**, used by the NVIDIA Bolt models. Source: https://github.com/OpenMDW/OpenMDW/blob/main/1.1/LICENSE.OpenMDW-1.1, cached at `raw/licenses/OpenMDW-1.1.txt`.
> "Subject to your compliance with this agreement, permission is hereby granted, free of charge, to deal in the Model Materials without restriction, including under all copyright, patent, database, and trade secret rights included or embodied therein."
>
> "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution."
>
> "This agreement does not impose any restrictions or obligations with respect to any use, modification, or sharing of any outputs generated by using the Model Materials."

**LFM Open License v1.0**, used by LFM3 and LFM2.5. Source: https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE.
> ""Threshold" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more."
>
> "(b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement."

**NVIDIA Nemotron Open Model License**, used by Nemotron-3-Nano-4B. Link: https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-nemotron-open-model-license/. Not fetched, so its terms are **unverified**.

**Non-commercial tool specialists (baselines only):**
- xLAM-2: cc-by-nc-4.0.
- Hammer: cc-by-nc-4.0 or qwen-research.
- Arch: katanemo-research.

---

## 12. What this means for our fine-tune and evaluation

1. **Build our own tool eval before training.** Public numbers disagree too much. Our harness should use the app's real tool schemas and cover:
   - single call;
   - parallel calls;
   - multi-turn stateful work;
   - restraint, meaning no call or a clarifying question;
   - long tool outputs, such as 10k-row sheet extracts;
   - error recovery.

   Run it on the *shipped quant* through the Rust runtime.
2. **Borrow these public suites as smoke tests:** BFCL v4 (local runner), τ²/τ³ (sierra-research), When2Call (NVIDIA), ToolSandbox (Apple) and RelyToolBench.
3. **RL recipe template.** Bolt and LFM3 both used GRPO over many tool environments, with explicit restraint, instruction-following and structured-output environments. LFM3 trained on a 108-tool phone-app environment, which is the closest public analogue to an in-app tool set.
4. **Base choice by tier:**
   - Qwen3.5-4B for the 6 GB tier: best multi-turn task completion and long context, and restraint can be trained in.
   - MiniCPM5-2B, or LFM3-1.7B if the licence is acceptable, for the CPU laptop tier.
   - Qwen3.5-9B for the larger tier.
5. **Watch Nanbeige4.3-3B.** If a KV-light runtime or a shared-KV loop variant appears, it is the strongest long-horizon agent at this size. Today its per-loop KV and its verbosity (~121k tokens per AA task) make it a poor laptop default.

---

## 13. Unverified items and blocked hosts

**Unverified:**
- Whether llama.cpp keeps Gemma 4 PLE tables in host RAM, which decides whether E4B and Bolt fit 6 GB.
- MiniCPM5-1B τ²-Telecom 82.5 (aggregator snippet).
- The full AgentFloor results (arXiv blocked).
- The NVIDIA Nemotron Open Model License terms.
- The Gemma 4 licence page.
- LFM3 WebArena-Verified 38.42 (secondary press).
- The Agents-A1-4B base model (not declared in metadata).
- The Tev1 licence (not stated).

**Contradictions noted:**
- LFM2.5-8B-A1B τ²-Telecom: 88.07 [V] against 16.1 [AA].
- Nemotron-3-Nano-4B Tau2: two different tables on one card.
- Qwen3.5-4B BFCL v4: 50.3–56.8 across vendors.
- Gemma-4-E4B BFCL v4: 33.92–48.25 across vendors.

**Blocked by the proxy (403 or ENOTFOUND)** during this sweep. Allowing them would let the next pass verify more:
- gorilla.cs.berkeley.edu (official BFCL site; I used the GitHub Pages source instead);
- arxiv.org;
- research.nvidia.com;
- presenc.ai;
- benchlm.ai;
- api.github.com (for these repos).

The HF papers API returned "Paper not found" for most 2026 arXiv ids; only 2611.21003 (K2-Horizon) resolved.

---

## 14. Source index

**Official BFCL:**
- https://raw.githubusercontent.com/ShishirPatil/gorilla/gh-pages/data_overall.csv
- https://raw.githubusercontent.com/ShishirPatil/gorilla/gh-pages/leaderboard.html
- https://raw.githubusercontent.com/ShishirPatil/gorilla/main/berkeley-function-call-leaderboard/CHANGELOG.md

**Model cards (Hugging Face), main candidates:**
- https://huggingface.co/Qwen/Qwen3.5-4B
- https://huggingface.co/Qwen/Qwen3.5-4B-Base
- https://huggingface.co/Qwen/Qwen3.5-2B
- https://huggingface.co/Qwen/Qwen3.5-9B
- https://huggingface.co/openbmb/MiniCPM5-2B
- https://huggingface.co/openbmb/MiniCPM5-2B-Base
- https://huggingface.co/google/gemma-4-E4B-it
- https://huggingface.co/google/gemma-4-E4B
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-BF16
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E2B-BF16
- https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-BF16
- https://huggingface.co/LiquidAI/LFM3-1.7B
- https://huggingface.co/LiquidAI/LFM3-1.7B-Base
- https://huggingface.co/Nanbeige/Nanbeige4.3-3B
- https://huggingface.co/Nanbeige/Nanbeige4.2-3B
- https://huggingface.co/IFM/K2-Horizon-3.7B
- https://huggingface.co/IFM/K2-Horizon-7B
- https://huggingface.co/papers/2611.21003
- https://huggingface.co/ibm-granite/granite-4.2-3b

**Model cards (Hugging Face), other models cited:**
- https://huggingface.co/LiquidAI/LFM2.5-2.6B
- https://huggingface.co/LiquidAI/LFM2.5-8B-A1B
- https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct
- https://huggingface.co/LiquidAI/LFM2.5-1.2B-Thinking
- https://huggingface.co/LiquidAI/LFM2.5-350M
- https://huggingface.co/OVHaiLLM/Olala-v1.0-mini-7A1B
- https://huggingface.co/kakaocorp/kanana-2-3b-instruct
- https://huggingface.co/nvidia/NVIDIA-Nemotron-Labs-Dory1.0-4B-BF16
- https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B

**Specialists and fine-tunes:**
- https://huggingface.co/Salesforce/RetailSim-GRPO-4B
- https://huggingface.co/Team-ACE/EnvACE-Qwen3-1.7B
- https://huggingface.co/janhq/Jan-v3-4B-base-instruct
- https://huggingface.co/Cactus-Compute/needle2
- https://huggingface.co/Cactus-Compute/needle3
- https://huggingface.co/tiiuae/Falcon-H1-Tiny-Tool-Calling-90M
- https://huggingface.co/FrontiersMind/Nandi-Mini-150M-Tool-Calling
- https://huggingface.co/MultiverseComputingCAI/LittleLamb-ToolCalling
- https://huggingface.co/InternScience/Agents-A1-4B
- https://huggingface.co/agentscope-ai/QwenPaw-Flash-4B
- https://huggingface.co/togethercomputer/Tev1-4B-experimental
- https://huggingface.co/togethercomputer/HybridAgent-8B-Agentic
- https://huggingface.co/alibaba-pai/AgenticQwen-8B
- https://huggingface.co/LocoreMind/LocoOperator-4B
- https://huggingface.co/openbmb/AgentCPM-Explore
- https://huggingface.co/lightonai/colgrep-agent-2B
- https://huggingface.co/allenai/DR-Tulu2-4B
- https://huggingface.co/nvidia/Nemotron-Terminal-8B

**Independent sources:**
- https://artificialanalysis.ai/de/articles/nanbeige4-3-3b-is-the-highest-scoring-open-weights-model-under-20b-total-parameters
- https://artificialanalysis.ai/models/nanbeige4-3-3b
- https://raw.githubusercontent.com/MikeVeerman/tool-calling-benchmark/master/README.md
- https://labs.scale.com/leaderboard/mcp_atlas

**Runtime:**
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/common/chat.cpp
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/models/nanbeige.cpp

**Licences:**
- https://github.com/OpenMDW/OpenMDW/blob/main/1.1/LICENSE.OpenMDW-1.1
- https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/LICENSE
- https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-nemotron-open-model-license/

**Sibling files in this folder:**
- `sweep-recency.md`: memory-fit table and parameter counts.
- `sweep-orgs.md`: lab-by-lab sweep.
