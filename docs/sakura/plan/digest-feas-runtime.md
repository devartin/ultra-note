# Digest: on-device runtime, memory, speed, caching, distribution, large-data design

Track: feasibility / runtime. Date 2026-12-15. For the lead architect.

**Inputs, read in full:**
- `research/rust-inference.md` (RI): body plus a Fact-check of 20 claims (RI-FC#n). No Gap-fill.
- `research/long-context.md` (LC): body plus a Fact-check of 27 claims (LC-FC#n). No Gap-fill.

**Precedence:** the Fact-check overrides the body.

**Cross-track material** (skimmed only to find contradictions):
- `base-models-2026.md` §1, §4;
- `intel/quantization-intelligence.md` §8, §9 and the start of its Gap-fill;
- `tool-surface.md` §2.4 and FC rows 20, 28, 30;
- `evaluation.md` G9, G17 and fact-check item 4;
- `ux.md` §18.

**Repo spot checks by me** (all matched): `netguard/connectors.rs:163`, `repo/kv.rs:19`, `query/chart.rs:102`,
`state.rs:657/683/687`, `ULTRANOTE-1.0.md:202`, `deny.toml:70,72`, `SPEC.md:4589-4590`.

**From user memory, not research:**
- 1.0 is paused in fix round 5 at WIP `b66c83c`.
- Before that round, two 1.0 perf limits were already missed: scroll paint 103 ms against 100 ms, and encrypted
  unlock→Home 1,580 ms against 1,500 ms. `evaluation.md:742` quotes the same figures.

Status codes: **C** confirmed, **Cor** corrected by a fact-check, **U** unverified, **E** estimate,
**Me** my recomputation from confirmed inputs.

---

## 1. Bottom line

1. **Runtime.** Use llama.cpp through `llama-cpp-2` 0.1.161 (MIT OR Apache-2.0), with its pure-Rust `llguidance`
   sampler, inside our own sidecar binary `emp-infer` (`#![forbid(unsafe_code)]`, stdin/stdout).
   - The upstream `llama-server` is a fallback and a week-1 prototype only.
   - Rejected: mistral.rs (crates.io 0.8.1 lags master 0.10.0, and git deps are banned at `deny.toml:70,72`); candle
     (no quantized Qwen3.5); ORT GenAI (no Rust API).
2. **The pinned crate lags.** It has **no `lfm3`** and does not vendor `1579b02` (RI-FC#2). `qwen35` is present.
   - Other tracks want llama.cpp fixes from 2026-09-06 (GDN normalisation, not verified in the crate) and 2026-11-20
     (Vulkan chunked GDN, certainly newer than the crate's 2026-11-03 release).
   - So expect to need a newer crates.io release.
3. **CPU prefill is the binding constraint. Memory is not.**
   - Worst-case laptop (4 cores, 8 GB, no GPU), 2B Q4: decode about 12–17 tok/s.
   - Prefill is 45–90 tok/s in the body, but **31–63** when the body's own method is applied (LC-FC#7).
   - A 32k prompt takes 7.7–15.5 min (RI-FC#13) or 12–24 min (LC-FC#7).
   - All of this rests on **one unverified snippet**: i7-8550U, pp512 = 13.40 t/s (RI-FC#11).
4. **Hybrid bases make context cheap in RAM.**
   - Qwen3.5-2B KV is 12,288 B/token plus an 18 MiB state, so 32k costs 384 MiB.
   - A 2B Q4 model at 32k needs about 1.9–2.0 GB in total.
   - Dense 1.7–4B models need 3.5–4.5 GiB of KV at 32k.
5. **Usable context is far below the claimed context.**
   - Qwen3.5-2B scores RULER-64K 92.02 but LongBench v2 only 28.64 at Q4_K_M (chance is 25%), and that score is in
     thinking mode, not the shipped mode.
   - So **Rust computes, the model plans and narrates.** Use the existing `emp-store` engine with exact `Decimal`,
     a JSON DSL rather than SQL, hybrid BM25 + vector retrieval, map-reduce jobs, and a numeric-provenance gate.
6. **Caching is mandatory.**
   - Persist the static prefix state (no user data in it).
   - Keep the conversation append-only, with snapshots for regenerate and edit.
   - The template must never rewrite past turns. The real cause of llama.cpp #22384 was a template that dropped prior
     reasoning (RI-FC#16).
7. **Tiers differ 40–100× in prefill.**
   - Pick the tier from RAM and VRAM plus a micro-benchmark.
   - The research puts the 2B on CPU and on 8 GB Macs, and the 4B on 6 GB GPUs and 16 GB+ Macs.
   - This **conflicts** with `base-models-2026.md`, which makes the 4B the default "6 GB VRAM *or* laptop" model. On a
     T0 CPU the 4B prefills at about 12–24 tok/s (Me), so a typical 400–900-token turn takes 17–74 s. It is not viable
     there.
8. **A GPU backend is missing from the runtime plan.**
   - RI ships CPU plus Metal, with Vulkan as P1 and no CUDA. LC's 6 GB-GPU tier uses **CUDA** scoreboard numbers.
   - Given the owner's hardware target, a Vulkan variant (27.5–29.1 MB, against 200+ MB for CUDA) belongs in the first
     AI release. Its speed is unmeasured.
9. **x86 build traps (verified in source).**
   - The default build needs AVX2/FMA/F16C/BMI2, so it crashes with SIGILL on older CPUs.
   - A no-AVX build is unusable (about 9 tok/s prefill).
   - Cross-compiled or `SOURCE_DATE_EPOCH` builds silently lose AVX2 and both GEMM paths.
   - So AVX2 is an eligibility gate, and CI fails a no-AVX2 build.
10. **Distribution design is sound, but NetGuard cannot carry it today.**
    - It reads the whole body into RAM, caps it at 50 MiB, and times out after 30 s (`netguard/mod.rs:618-643,93`,
      `connectors.rs:163,174`).
    - A streaming-to-file NetGuard API is a blocking cross-team item.
11. **Existing silent truncations would become wrong AI numbers.**
    - Charts keep the first 500 groups **in label order** (`chart.rs:102`, `group.rs:198-229`).
    - `db_query_range` stops at 5,000 rows with no flag.
    - Search returns no total.
    - kv holds JSON values of at most 1 MiB only.
12. **Nothing is measured.** No Qwen3.5 CPU prefill figure exists anywhere. A short bench on four reference devices
    (D44) should precede any training spend.

---

## 2. Key facts and numbers

### 2.1 Runtime, crates, build

| Fact | Value | Source | Status |
|---|---|---|---|
| Binding | `llama-cpp-2` 0.1.161, 2026-11-03, MIT OR Apache-2.0, 2,358,165 downloads; sys crate 5,834,269 B. `main` is already 0.1.162 | crates.io [S1][F1][F3] | C |
| Vendored architectures (0.1.161) | 155 names incl. qwen3, **qwen35**, gemma3, gemma4, smollm3, granitehybrid, lfm2, lfm2moe, phi3. **No lfm3** | crate `llama-arch.cpp`; RI-FC#2 | **Cor** |
| Semver | "does not follow semver meaningfully": exact-pin, re-evaluate on each bump | README [S2] | C |
| Features | default `openmp`, `android-shared-stdcxx`, `common`; `llguidance = [dep:llguidance, dep:toktrie]`; Metal auto on aarch64-macOS; OpenMP only with the feature | Cargo.toml l.26/55/59-61; build.rs 1198-1202; RI-FC#4 | C |
| llguidance sampler | Pure Rust, safe: `llguidance_build_tok_env` l.33, `From<Matcher>` l.175 | RI-FC#5 | C |
| State API (session.rs) | Safe: save_file 352, load_file 401, get 586, set 632. Unsafe: 460 (`copy_state_data`), 470, 514, 549 | RI-FC#6 | C (+ 460 added) |
| Abort callback | No safe wrapper. `llama_set_abort_callback` is at `llama.h:1123` (vendored) | RI-FC#6 | C |
| Short recurrent rollback | `n_rs_seq` (master `llama.h:383`, experimental, for MTP drafts); `with_n_rs_seq` is in llama-cpp-rs **main** | LC-FC#11 | C master; **U for 0.1.161** |
| On-device snapshots | `LLAMA_STATE_SEQ_FLAGS_ON_DEVICE` (`llama.h:937`) | LC-FC#11 | C |
| x86 ISA default | `GGML_NATIVE` forced OFF. `INS_ENB` ON turns on AVX/AVX2/BMI2/FMA/F16C/SSE4.2, so the CPU must be Haswell-class or newer | crate `ggml/CMakeLists.txt:105-109,141-144,154-166`; build.rs 814-816; RI-FC#8 | C |
| ISA-loss trap | Cross-compiling or setting `SOURCE_DATE_EPOCH` turns `INS_ENB` OFF: SSE2 only, no repack, no tinyBLAS | RI-FC#8; quant GF.1.2 | C |
| Repack | Q4_0 and Q4_K are repacked only on AVX2 (`repack.cpp:4974-4975`, `5006-5007`). Repacked weights are **anonymous RAM**; `GGML_CPU_REPACK=OFF` keeps them mmap-backed (build.rs:780-783) | RI-FC#9, item 3, closing note | C |
| x86 GEMM paths | Q4_0/Q4_K/IQ4_NL: repack. Q8_0/Q5_0: tinyBLAS. **Q5_K/Q6_K/IQ4_XS: vec_dot only** | quant Gap-fill GF.1.1 | C (other track, SRC) |
| Build lines (0.1.161) | static CRT 501/917; NATIVE 795-816; target-feature map 832-870; `GGML_*` passthrough 788-793; dynamic-backends 1222-1229 | RI-FC#3 | Cor (RI cited `main`) |
| llguidance cost | ~50 µs per mask at a 128k vocab; p99 0.5 ms; **p100 20 ms**. About 0.1 ms typical at Qwen's 248k vocab | `docs/llguidance.md:28`; RI-FC#14 | C |
| Grammar strictness | llguidance: "Unsupported schemas result in an error message" (l.38). In llama.cpp's own path, errors go to stderr and "generation continues" (l.53). GBNF from JSON Schema: "Unsupported features are skipped silently" | RI-FC#14; tool-surface FC#20 | C |
| llama-server hazards | Web UI on by default (l.214); `--tools` includes `exec_shell_command`/`write_file` (l.207); MCP (l.400); `.sock` host (l.194); `--api-key` (l.219); `--sleep-idle-seconds` unloads model and KV (l.2655); `--ctx-checkpoints` 32 (l.167); `--poll` 50 (l.44) | server README; RI-FC#15 | C |
| Upstream assets b13304 | macos-arm64 16.8 MB; win-cpu 26; win-vulkan 29.1; ubuntu 23.2; ubuntu-vulkan 27.5; CUDA 200+. No Intel-mac build, no llguidance-named asset | RI-FC#17 | C |
| Own sidecar size | 8–25 MB per build | RI §8.3 | U |
| Alternatives | mistralrs 0.8.1 (2026-04-02); its GGUF map entries are **multimodal** loaders. candle-core 0.11.1 has no quantized qwen3_5/lfm3. ORT GenAI APIs: Python/C#/C/C++/Java. burn 0.22.1 is **2026-10-20** | RI-FC#20 | C with corrections |
| Licences | minijinja, simsimd 6.5.16, usearch 2.26.6, fastembed 7.8.2: Apache-2.0. llguidance and toktrie: MIT. llama.cpp: MIT ("© 2023-2026 The ggml authors") | RI-FC [F1]; LC-FC#13 | C |

### 2.2 Model geometry, sizes and memory

| Fact | Value | Source | Status |
|---|---|---|---|
| Qwen3.5-2B | 24 layers = 18 DeltaNet + 6 full; 2 KV heads × 256; vocab 248,320 tied (0.51 B params, ~26% of the weights read per token); 1 MTP layer; ≈ 1.371 B non-embedding params; FLOP ratio to LLaMA-7B 4.7; **non-thinking by default** (card l.585) | config [F9]; RI-FC#12; LC-FC#5/#6 | C |
| Qwen3.5-4B | 32 = 24 linear + 8 full; 4 KV × 256; ≈ 3.57 B non-embedding params; FLOP ratio **1.82** (not 1.9); **thinking by default**; card advises ≥ 128K context to keep thinking (l.712/732) | LC-FC#6, item 1 | Cor |
| KV per token, f16 | 2B 12,288 B (8k 96 MiB; 32k 384 MiB; 128k 1.5 GiB). 4B 32,768 B (32k 1 GiB; 64k 2 GiB). LFM2.5-1.2B and LFM3-1.7B 12,288; Granite-4.0-H-micro 8,192; Gemma-4-E2B ≤ 7,168 | RI §6.1; LC §2.1 | C |
| Dense contrast | Qwen3-4B-2507 147,456 B (4.5 GiB at 32k); Phi-4-mini 131,072; Qwen3-1.7B 114,688; SmolLM3-3B 73,728 | RI §6.1 | C |
| Recurrent state | 2B 18 MiB; 4B 48 MiB; Granite-H 72 MiB | LC-FC#5 | C |
| q8_0 KV | × 0.53125 (2B 32k 204 MiB; 4B 32k 544 MiB) | LC-FC#5 | C |
| 2B GGUF (unsloth) | Q4_0 1,214,873,856 B; IQ4_XS 1,173 MB; Q4_K_M 1,281; Q5_K_M 1,435,238,656 B; Q8_0 2,012 | HF tree; RI-FC#18 | C |
| Stock-quantizer sizes | 2B Q5_K_M **1,568,476,256 B**; 4B Q4_K_M **3,032,091,584 B** (ggml-org), against unsloth's 2,740,937,888 B. Others: 4B Q4_0 2,583 MB, Q8_0 4,482 MB | LC-FC#10 | **Cor** (+~10%) |
| Extras | mmproj ≈ 0.67 GB (not needed for text); `mtp-Qwen3.5-4B-Q8_0.gguf` 814,560,704 B | LC-FC#10, item 3 | C |
| Memory totals | 2B Q4_0 at 32k ≈ **1.9 GB**. T0 2B Q5_K_M (stock) at 16k ≈ **2.0 GB**. T2 4B Q4_K_M (stock) at 32k ≈ **4.65 GB** of ~5–5.5 GB usable; ≈ 5.5 GB with MTP. Dense 3–4B at 32k: 4.6–7.5 GB, no fit | RI §6.2; LC-FC#10 | E / Cor |
| Prefix state file | 2B, ~2k tokens: ≈ **42 MiB**. 4B, 4k tokens: ≈ **173 MiB** (Me). Turn snapshots ~24–60 MB each (2B) | RI §6.4/§7.4 | E |

### 2.3 Measured reference speeds (llama-bench, LLaMA-7B Q4_0 = 3.82 GB)

| Hardware | pp512 / tg128 t/s | Source | Status |
|---|---|---|---|
| **i7-8550U, 4 threads** (the basis of every T0 estimate) | **13.40 / 5.64**; 8 threads pp 16.29 | mgroeber.de snippet | **U** (RI-FC#11) |
| i7-2640M (AVX, no AVX2) | ~2 pp512 | snippet | U |
| M1 7c / 8c (Metal) | 107.81/14.19; 117.96/14.15 | llama.cpp disc. #4167 | C |
| M2; M3; M4; M1 Pro | 145.91/21.7; 186.75/21.34; 221.29/24.11; 232.55/35.52 | #4167 | C |
| **RTX 4050 Laptop 6 GB (CUDA, no FA)** | **1,725.85 / 43.72**. A single data point; laptop TGP varies | disc. #15013 | C |
| 2060S; 3060; 4060 Ti (FA) | 1,563.77/61.13; 2,407.67/76.92; 3,803.45/64.03. FA gain +13% (3060), +23% (4090) | #15013 | C |
| CPU quant ratio, Dec 2024 | 7950X Q4_0 153.52 / Q4_K_S 108.40 / IQ4_XS 74.39 (pp512) | ik_llama #164 | C (conclusion stale, RI-FC#9) |
| CPU quant ratio, Jan 2026 (AVX-512 server) | pp512 Q4_0 97.35, Q4_K_M 87.70, Q8_0 71.42, Q6_K 59.81, Q5_K_M 58.24 | arXiv 2601.14277, via quant GF.1.3 | AR (ratios only) |

### 2.4 Derived speeds for our models

| Quantity | Body | After fact-check / Me | Source |
|---|---|---|---|
| T0 effective bandwidth | 5.64 × 3.82 ≈ 21.5 GB/s (dual channel) | — | RI §6.3 (E on U) |
| T0 decode, 2B Q4_0 | ≤ 17.8, so 12–17 t/s | ≤ **13.3** at 32k. Single-channel RAM: ≈ **6.9** (Q5_K_M), ≤ 8.9 (Q4_0) | RI-FC#13; LC-FC item 7; Me |
| T0 prefill, 2B | 45–90 t/s | **31–63** t/s (13.40 × 4.7 × 0.5–1.0) | LC-FC#7 |
| T0 prefill, 4B | 18–36 t/s | **12–24** t/s (× 1.82) | Me |
| T0 2B: 300-token turn / 400–900-token tool turn | 3–7 s / 5–20 s | 3.3–9.7 s / **6–29 s** | Me |
| T0 2B cold prefix | 2k: 22–44 s | 2–2.5k: 22–81 s. Full schemas for 37 tools (4.4–5.9k tokens): 49–190 s | Me; tool-surface §2.4 |
| T0 2B 8k / 32k | 1.5–3 min / 6–12 or 8–17 min | 8k **2.2–4.4 min**; 32k **7.7–15.5 min** (RI-FC) or **12–24 min** (LC-FC) | RI-FC#13; LC-FC#7 |
| Attention share at 32k | — | +29% (2B), +31% (4B); < 8% at 8k | LC §2.2 |
| T1 M1/M2 8 GB, 2B | prefill 300–700, decode 30–40 | prefill **253–554** | LC-FC#7 |
| T2 RTX 4050, 4B (CUDA-derived) | prefill 1,500–3,300; decode 50–55; 8k in 2.5–5.5 s; 32k in 13–28 s | prefill 1,570–3,141; decode ≤ 55 at the 3.03 GB file | LC §2.2; Me |
| T3 M1 Pro, 4B | prefill ~350–440 | 212–423 | Me |
| Thinking cost | — | 500 thinking tokens add 8–10 s on T2, ~30–40 s on T0 | LC-FC item 1; Me |
| Prefill cancel latency (ubatch 64–128) | 1.5–3 s | 0.7–4.1 s | Me |
| Embedding-index build, T0 | EmbeddingGemma-2: 400–700 tok/s, 1M tokens in 25–40 min. granite-small: 7–11 min. GPU: ≥ 10k tok/s | — | LC §3.3 (E on U) |
| Vector search | 120k × 256 B int8 = 31 MB, brute force 2–5 ms | — | LC §3.4 (E) |

### 2.5 Long-context quality

| Fact | Value | Source | Status |
|---|---|---|---|
| RULER effective vs claimed | Qwen3-4B 64K of 128K; Phi3-mini 32K of 128K; EXAONE-1.2B 32K of 64K | RULER README | C |
| NoLiMa (low lexical overlap) | Gemma 3 4B: 73.6 base, 16.4 at 4K, 7.5 at 8K, 0.9 at 32K; effective length < 1K | NoLiMa README | C |
| Qwen3.5-2B (NVIDIA harness) | RULER-64K 90.65 → 92.02; LongBench v2 32.12 → **28.64** (BF16 → Q4_K_M), in **reasoning mode**; SE ≈ 1.9 points | Bolt-E2B card l.189/191/199 | C + caveat (LC-FC#3) |
| Qwen3.5-4B | RULER-64K 95.15 → 95.37; LongBench v2 59.93 → 58.28 (reasoning mode) | Bolt-E4B card | C + caveat |
| Tau2 at Q4_K_M | 2B 61.48 → 35.85 (**−25.63**); 4B 75.06 → 61.74 (−13.32) | Bolt cards l.183/216 | C |
| Working ceilings | 2B: reason over ≤ 8k, scan ≤ 32k. 4B: reason ≤ 32k, scan ≤ 64k. Beyond that, retrieval or map-reduce | LC §1.3 | E |
| Long-reasoning alternatives | Bolt-E2B LongBench v2 37.42; LFM3-1.7B AA-LCR 52.83 (vendor) against 25.6 for Qwen3.5-2B | LC-FC item 9 | C (mixed harnesses) |
| SQL by small models | SLM-SQL BIRD EX 56.87% (0.5B), 67.08% (1.5B), with self-consistency. The "3B 65.28%" figure does not exist | arXiv 2507.22478 | Cor |
| KV q4_0 | User reports conflict: identical output (Qwen3.5-9B, n = 50) against "DEGRADED 65.70 vs 100" (35B-A3B, measured against q8_0) | llama.cpp #21385 | C |
| Eval size | n = 200 per tier gives SE ≈ 2.1 points at 90% | LC-FC item 10 | E |

### 2.6 Distribution and licences

| Fact | Value | Source | Status |
|---|---|---|---|
| HF download | 302 to `us.aws.cdn.hf.co/xet-bridge-us/…`; `x-linked-size` 1214873856; `x-linked-etag` = SHA-256 `cd70221b…`; `accept-ranges: bytes`; `x-repo-commit f6d5376b…` | HEAD request; RI-FC#18 | C |
| Qwen3.5-2B / -4B | Apache-2.0 (LICENSE file) | HF API | C |
| gemma-4-E2B-it, EmbeddingGemma-2 | Card says apache-2.0 but links the Gemma-4 licence page. No LICENSE file; the text was not read | RI-FC#19; LC-FC#15 | **U** |
| LFM Open License v1.0 | Commercial use only below US$10M annual revenue | LICENSE l.33/53/55 | C |
| jina v5 / jina-reranker-v3 | CC BY-NC 4.0, so excluded | cards | C |

### 2.7 Codebase facts other tracks depend on (all C; read-only)

- **Unsafe policy.**
  - `forbid(unsafe_code)`: `emp-crypto/src/lib.rs:50`, `emp-finance/src/lib.rs:18`, `emp-integrations/src/lib.rs:20`,
    `emp-sheets/src/lib.rs:17`, `emp-store/src/lib.rs:44`, `src-tauri/src/main.rs:3`.
  - `deny` at `src-tauri/src/lib.rs:18`; `allow` only in `platform/mod.rs:3`.
  - Hardening (`PR_SET_DUMPABLE 0`, `RLIMIT_CORE 0`, `SetErrorMode`) at `platform/mod.rs:7-15`, called at
    `lib.rs:328`.
- **Jobs.** `catch_unwind` at `jobs.rs:33` (Cor; line 5 is a doc comment); `#[serde(tag="kind")]` at `:46`;
  `Channel<JobEvent>` sink at `:102`; `PROGRESS_INTERVAL` 100 ms at `:20`.
- **Vault lock.** `state.rs:657` `lock_now`, `:683` `cancel_all`, `:687` `drop_volatile_state`.
- **Brief.** "No idle CPU" at `ULTRANOTE-1.0.md:202`; perf targets at `:199-202` (warm query ≤ 25 ms; Money HQ ≤ 300 ms
  at 20k rows); Settings has five sections (§2.4).
- **Dependencies.** `deny.toml:70,72` bans git deps; `:31` holds the licence allow-list.
- **NetGuard.**
  - Per-hop allowlist at `netguard/mod.rs:6`; offline switch at `:227/233`.
  - `read_capped` into a Vec (`:618-643`); 50 MiB cap (`connectors.rs:163,174`); 30 s timeout (`mod.rs:93`; override
    at `request.rs:220-221`).
  - reqwest 0.12 rustls and sha2 0.10 at `emp-integrations/Cargo.toml:28,33`.
- **Tauri and toolchain.**
  - No `externalBin`, no shell plugin. Plugins: opener, dialog, notification, clipboard-manager, window-state,
    single-instance, process.
  - `minimumSystemVersion` 12.0 and hardened runtime (`tauri.conf.json:95-97`).
  - Toolchain 1.97.0, `rust-version` 1.89, `panic = "unwind"`.
  - `release.yml`: macOS universal, ubuntu-22.04 x64, Windows x64.
- **Query engine.**
  - `engine.rs:45` `run()`, `:15` window ≤ 500, `:19` `QuerySpec`, `:34` `QueryOutput`, `:67` `aggregates()` (display
    strings; do not use).
  - `agg.rs:1-2` Decimal; `:98` `AggOut`; `:141` `to_cell()`.
  - `model.rs:149` `CellValue`, `:885` `FilterOp`, `:915` `Filter`, `:985` `GroupBy` (single level), `:1019` `AggFn`,
    `:1306` `QueryOverride` (`deny_unknown_fields`), `:1326` `QueryWindow`, `:1337` `QueryRequest`, `:1381`
    `QueryGroup`, `:1414` `QueryResult.total`.
  - `filter.rs:155` `validate`, `:68` `ops_for`, depth ≤ 3 (`:15`), ≤ 100 conditions (`:17`); `group.rs:126`
    `group_rows`.
  - `rows.rs:2081` `db_query` (rejects > 500 at `:2082`); `:2093` `db_query_all` (really all rows).
- **Silent truncations.**
  - `chart.rs:102` truncates to `clamp(1, 5000)` (default 500 at `:17`), keeping the first N in label order
    (`group.rs:198-229`). `ChartData` (`model.rs:1454-1463`) has no flag.
  - `db_query_range` uses `.take(5000)` (`rows.rs:54`, `:2277-2316`) with no flag; IPC at `commands/db.rs:517-519`;
    also used by Google export (`commands/google.rs:1488`).
- **Search.**
  - `search/mod.rs:37` `SearchDoc`; `:137` `parse_query`; `:454` `query` (limit clamped to 1..200 and no total at
    `:458-460`); `rank.rs:4-16`; `snippet.rs:7-9`.
  - Sealed snapshot `search.snapshot` (`service.rs:85`), chunked at 700,000 chars (`:89`); `search_reindex` `:511`;
    `search_upsert_doc` `:521`; query ≤ 512 chars (`:32`).
- **kv.** JSON values only (`kv.rs:24-27`), ≤ 1 MiB each (`:18-19`). 31 MB of int8 vectors becomes ≈ 41 MB of base64,
  about 59 sealed entries.
- **Other.**
  - `emp-store/src/lib.rs:78` `Progress` trait; `sheets.rs:305` `sheet_selection_stats`.
  - `types.ts:36` `JobEvent`, `:568` `FilterOp`, `:590` `AggFn`, `:692` `DbQueryReq`, `:711` `DbQueryResult`, `:886`
    `SearchHit`.
  - SPEC §18 (`:4586`): B15 100k-row cold 600 ms / 1.0 s; B27 idle memory 150/220 MB; B34 30/60 ms.
  - SPEC reference machines are M1/M2 and an i5-1235U with **16 GB** (`:4589-4590`), above the owner's 8 GB floor.

---

## 3. Recommendations as concrete design decisions

All of this is post-1.0. Nothing goes into 1.0 without the owner's approval (§7 item 11).

### 3.1 Runtime and process
- **D1 Engine.**
  - `llama-cpp-2`, exact-pinned (`=0.1.161` now, then the first crates.io release with the needed architectures and
    kernels).
  - `default-features = false, features = ["llguidance"]`: no OpenMP spin-wait and no `common` (−14 MB).
  - Re-run the full eval on every bump.
- **D2 Sidecar.**
  - `emp-infer` (forbid unsafe, safe API only), spawned lazily with `tokio::process`.
  - NDJSON over stdio (16 MiB max frame), no port; exits on stdin EOF.
  - It isolates `GGML_ASSERT` aborts, SIGILL and OOM kills, which `catch_unwind` cannot catch.
- **D3 Crates.**
  - `emp-assist`: supervisor, manifest, models, `InferenceBackend`, template (minijinja, golden-tested against the
    training template), tools (registry/schema/validate/risk), grammar, agent loop, budget.
  - `emp-infer-proto` (serde only) and `emp-infer` (engine, snapshots, prefix cache, `bench`, headless `eval`).
  - `src-tauri/src/assistant/*`.
  - OS hooks (Windows Job Object, priority, memory pressure) in `src-tauri/src/platform`.
- **D4 Protocol.**
  - Requests: `hello`, `load{path,sha256,nCtx,nThreads,nThreadsBatch,nGpuLayers,typeK,typeV}`, `prefix{key,text}`,
    `generate{turnId,appendText,grammar,maxTokens,sampling}`, `cancel`, `snapshot`, `restore`, `unload`, `shutdown`.
  - Responses: `ready`, `loaded`, `prefixReady{cached,ms}`, `progress`, `delta`, `done{stop,usage,timings}`, `error`.
- **D5 Tauri.**
  - Commands: `assistant_status`, `assistant_models`, `assistant_model_download` and `_import` (jobs),
    `assistant_model_delete`, `assistant_set_enabled`, `assistant_send` → `TurnRef`, `assistant_cancel`,
    `assistant_confirm`, `assistant_reset`, `assistant_unload`.
  - `Channel<AssistantEvent>`: `Started`, `Prefill{done,total}`, `Delta` (≤ 30/s), `ToolCall{risk}`,
    `NeedsConfirmation`, `ToolResult`, `Done`, `Error`.
  - Global `assistant:state` event. Types hand-written in `types.ts`, plus SPEC §11 and a mock handler.
- **D6 Lifecycle.**
  - Nothing loads at start. On first use: spawn (~50 ms), mmap (0.3–2 s), prefix state (0.2–1 s), "waking up".
  - Unload after 5 min idle; kill on vault lock next to `cancel_all`.
  - An e2e test asserts ≈ 0 CPU over 30 s idle.
  - Refuse below ~6 GB RAM, or when free disk < model + 1 GB.
- **D7 Threads.**
  - Decode: physical cores − 1.
  - Prefill: physical − 1 while the window is focused, physical in the background, with lower OS priority (ux.md;
    costs ~25% prefill, to be measured).
  - Physical cores via `num_cpus::get_physical` or `sysinfo`.
- **D8 Cancel.**
  - Soft: an `AtomicBool` checked between decodes; prefill in ubatches of 64–128 tokens (0.7–4 s worst case on T0).
  - Hard: kill after ~1 s without an acknowledgement, then lazy respawn.
  - Upstream request: a safe abort-callback wrapper.
- **D9 Fallback.**
  - Pinned `llama-server` behind the same trait.
  - Flags: `--host x.sock` or loopback with a 256-bit `--api-key`, `--no-webui`, `-np 1`, `--jinja --chat-template-file`,
    `--sleep-idle-seconds 300`, `--ctx-checkpoints`, `-t physical−1`.
  - **Never** `--tools`, `--agent` or MCP.

### 3.2 Build, ISA, GPU
- **D10 x86 variants.**
  - `emp-infer-avx2`: `+avx2,+fma,+f16c,+bmi2,+sse4.2`, or explicit
    `GGML_NATIVE=OFF GGML_AVX2=ON GGML_FMA=ON GGML_F16C=ON GGML_LLAMAFILE=ON`.
  - A minimal `-base` build exists **only to avoid SIGILL** and show an honest refusal. Select with
    `is_x86_feature_detected!`.
  - CI fails if the x86 build lacks AVX2 or LLAMAFILE. Inspect the binary (`ggml_cpu_has_avx2` is compile-time).
    Smoke-test `-base` under `qemu -cpu Nehalem`.
  - Alternative: `dynamic-backends` (needs shared libraries, rpath and per-library signing).
- **D11 macOS.**
  - Pass AVX2 target features explicitly for the cross-compiled x86_64 slice; otherwise it is silently SSE2-only.
  - Metal is embedded. Sign and notarise under the hardened runtime.
  - Check `externalBin` universal naming in a packaging spike.
- **D12 Windows.** `+crt-static` with `LLAMA_STATIC_CRT=1`, the windows subsystem, `CREATE_NO_WINDOW`, Authenticode
  signing.
- **D13 GPU (changes RI).**
  - Ship `emp-infer-vulkan` in the first AI release, chosen after a device self-test (load, prefill, decode, logits
    within tolerance of the CPU path).
  - No CUDA.
  - Measure Vulkan against the CUDA scoreboard before promising T2 latency. Test iGPU Vulkan as a T0 uplift.
- **D14 Compliance.** `cargo deny check` including llguidance and toktrie. Add the llama.cpp MIT notice to About.

### 3.3 Model files, quant, tiers
- **D15 Hybrid-attention base only.** Dense 1.7–4B models fit 8 GB only at 4–8k context.
- **D16 Tiers** (LC §5.1, stock sizes per LC-FC#10). Budgets are counted in model tokens, in Rust:

  | Tier | Model | `n_ctx` | Working budget | Cached prefix | Per tool result | Chunks | Raw text before map-reduce |
  |---|---|---|---|---|---|---|---|
  | T0 4-core x86 8 GB AVX2 | 2B | 16k (192 MiB KV) | **6k** | ≤ 2.5k | **≤ 600** | 4 × ≤ 100, no rerank | 3k |
  | T1 Apple 8 GB | 2B (Metal) | 32k | 12k | ≤ 3k | ≤ 1,500 | 6 × 120 | 6k |
  | T2 6 GB VRAM | 4B Q4_K_M/Q5_K_M (≈ 3.0–3.5 GB) | 32k f16, or 64k q8_0 | 24k | ≤ 4k | ≤ 3,000 | 8 × 150 + rerank | 16k |
  | T3 16 GB+ / ≥ 8 GB VRAM | 4B Q5_K_M/Q6_K (9B optional) | 64k f16, or 128k q8_0 | 32k | ≤ 4k | ≤ 4,000 | 10 × 150 + rerank | 32k |

- **D17 Quant by measurement** on the shipped runtime together with the tool eval.
  - Ship one quant per tier per release, and evaluate that exact file (same SHA-256).
  - On x86 the prefill order is Q4_0 > Q4_K_M > Q8_0 > Q6_K ≈ Q5_K_M. So for T0 prefer **QAD-Q4_0** (Q6_K
    embedding) or Q4_K_M + imatrix, and avoid Q5_K/Q6_K and IQ types.
  - Q8_0 (≈ 9.9 t/s decode on T0) only as an optional download on 16 GB+ machines.
- **D18 KV.** f16 where it fits. q8_0 only for the 4B at ≥ 64k on 6 GB, with FA on. Never q4_0 without passing the
  evals. FA `auto`; A/B pp8192 on T0.
- **D19 Thinking off by default** for tool turns on all tiers. Evaluate in the shipped mode.
- **D20 Memory mapping.** mmap on, mlock off. Accept ~1.2 GB of anonymous repack RSS while loaded; idle-unload bounds
  it.

### 3.4 Prefill-aware turns and caching
- **D21 Prefix state.**
  - Key: hash of (model SHA-256, crate version, template, catalogue, `n_ctx`, KV types).
  - File: `app_local_data_dir()/assistant/cache/<key>.state`, about 42 MiB (2B) or 173 MiB (4B at 4k). Unsealed is
    fine: it holds no user data.
  - **Compute it inside the post-download setup job**, so no user turn pays the 22–190 s cold prefill. Recompute in the
    background when the key changes.
- **D22 Compact signatures in the prompt, full schema in the grammar.** About 30–40 tokens per tool: 1.1–1.5k for 37
  tools, about 0.7k for the 20-tool core. T0 loads only the core pack.
- **D23 Append-only.**
  - The template never strips earlier turns, reasoning or tool results, and training follows the same rule.
  - Snapshots after the prefix and after each turn (RAM only); regenerate and edit restore them.
  - No `--context-shift`. `n_rs_seq` is used only for MTP.
- **D24 Rust-first answer card** (my derivation; required for ≤ 5 s p90 on T0).
  - For a data question the model emits only the tool call: ~40–100 prompt tokens plus ~40 decoded, about 3–6 s on T0.
  - Rust executes it in ≤ 0.06–1 s (B34/B15), and the UI shows the exact figures or chart immediately.
  - Narration of the result costs another ~600 prompt tokens (7–19 s on T0). It is optional and streams afterwards.
- **D25 Compaction.**
  - At 80% of the budget, replace old tool results with Rust one-line digests (no LLM), restore the prefix and
    re-prefill.
  - On T0, offer a fresh conversation with a carried summary instead (a rebuild there takes 35–70 s).
- **D26 Honesty.**
  - Show a `Prefill{done,total}` bar.
  - A first-load micro-benchmark (2–3 s) sets the tier, the context size and the speed copy.
  - Never promise "large documents in context".
- **D27 Conversations.** RAM only. A saved transcript is vault text, encrypted with the vault.

### 3.5 Tool-call validity
- **D28 Grammar.**
  - An llguidance Lark grammar generated from the registry: free text, or `<tool_call>{json}</tool_call>`.
  - `maxLength`/`maxItems` everywhere and `additionalProperties:false`, within the supported subset.
  - Compile once per catalogue hash; build `TokEnv` once per model. Not GBNF.
- **D29 Rust re-validation before execution.**
  - `deny_unknown_fields`.
  - Name resolution: ≤ 5 candidates when ambiguous, nearest 10 by `nucleo-matcher` when unknown.
  - `filter::validate` and semantic checks.
  - Truncation at `max_tokens` counts as a failed call. At most 2 retries, then tell the user.
- **D30 Evaluate with the grammar on and off.** Train on exactly the constrained format.

### 3.6 Large data (Rust computes)
- **D31 JSON DSL over `engine::run`, not SQL.**
  - Tools: `query_rows`, `summarize_rows`, `describe_database` (~15 tokens per property), `compare_periods` (exact
    delta and %), seeded `sample`, top-N + exact "Other", a two-level pivot capped at 12 × 12.
  - Typed, locale-free values via `AggOut`/`to_cell()`.
  - Every result carries `total`/`shown`/`truncated`/`next`. A typical summary is about 250 tokens (LC §4.4).
- **D32 Numeric provenance.** Every number in an answer must match a tool value from this conversation. Otherwise
  regenerate once, or drop the figure. Target: 0 unmatched money figures.
- **D33 Truncation honesty.** When truncated, say "top 10 of 412". Checked from the tool log.
- **D34 Hybrid retrieval.**
  - Chunks: `SearchDoc.blocks` merged into 128–384-token chunks with a heading path, keyed by
    `(doc_id, first_block_id, blake3)`.
  - Vectors: 256d MRL, int8, brute force (no HNSW below ~1M chunks).
  - RRF with k = 60 over BM25 top 50 and vector top 50, with the existing operators as pre-filters.
  - Rerank on T2/T3 only.
  - 4–10 chunks, best **last**; repeat the instruction after the evidence; validated `[p3#b12]` handles.
  - Never embed numbers or money.
- **D35 Embedder.**
  - EmbeddingGemma-2 (text Q8_0 GGUF, 310 MB) in the same runtime, if the architecture is supported and its licence is
    read.
  - Otherwise granite-small-english-r2 (47M) via `ort`/`fastembed`, which is a second native runtime.
  - Opt-in background job: low priority, resumable, pauses on battery. BM25 works from the first second.
- **D36 Vectors.** Sealed in kv `search.vectors` as base64 chunks (about 59 entries per 120k chunks), or a new blob
  store. Rebuilt incrementally on unlock. Never unsealed or logged: embeddings are invertible (2310.06816: 92% of
  32-token inputs recovered).
- **D37 Long tasks are jobs.**
  - ETA from the measured pp/tg rates; confirm above 60 s.
  - T0 gets a BM25 extractive pre-pass that cuts input 3–5×.
  - Progress labels, per-token cancel, partial results kept.
  - Hierarchical reduce that keeps handles.
  - GPU runs `n_seq_max` in parallel; CPU runs sequentially. Never while a user query waits.
- **D38 Categorisation.** Rust rules first. Only distinct unknown payees go to the model, in batches of 30 with JSON
  output and confirmed writes.
- **D39 Resident memory.** Model, embedder (~0.3 GB) and vectors (~31 MB) are resident only while the assistant is
  open, and dropped on idle or lock (B27).

### 3.7 Distribution
- **D40 Manifest compiled in.** Fields: `id`, `version`, `quant`, `fileName`, `sizeBytes`, `sha256`, commit-pinned
  `urls[]`, licence, `minRamGb`, `defaultCtx`, `chatTemplateHash`. Only manifest-hashed files load, because the GGUF
  parser is C++.
- **D41 Transfer as a job.**
  - Stream to `.part` with a streaming SHA-256; `fsync`; atomic rename.
  - Check `x-linked-etag` first. Resume with Range + If-Range (206; a 200 means restart), re-hashing the `.part`.
  - Require free space ≥ size + 1 GB.
  - **Requires a streaming NetGuard API**: per-hop allowlist including the CDN host, offline mode, network log, a large
    cap and an idle timeout. This changes SPEC §9.18.
- **D42 Consent and placement.**
  - Never download automatically. A card shows size, disk use, "runs on this computer", and the licence link.
  - Files live at `app_local_data_dir()/models/<id>/<sha>.gguf`: not Roaming, not in the vault, not in backups.
  - "Import model file…" is available. The old file is kept until the new one verifies and loads.
- **D43 Naming and licence.** Publish under our own name with the base licence text (Apache-2.0 for Qwen3.5). No
  LFM-licensed base. Read the Gemma-4 licence before shipping any Gemma-derived file.

### 3.8 Measure before spending
- **D44 Bench spike (2–3 days).**
  - Pinned crate, `emp-infer bench` or llama-bench.
  - Qwen3.5-2B and -4B at Q4_0, Q4_K_M, the "mix", Q5_K_M and Q6_K.
  - pp512, pp4096/8192 and tg128, with FA on and off, and KV f16 and q8_0.
  - Devices: a 4-core 8 GB x86 laptop with dual-channel RAM and one with single-channel RAM, an M1 8 GB, an RTX 4050
    Laptop (Vulkan, with CUDA as reference), and one iGPU.
- **D45 Performance gate** (aligned with G17).
  - The brief's §5 targets still pass with the assistant unloaded, idle and generating; no idle CPU.
  - Added RSS ≤ 2.0–2.5 GB on T0/T1; load ≤ 6 s.
  - TTFT targets per tier set from D44.
  - The perf suite runs on T0 hardware.

---

## 4. Corrections and overclaims removed

| # | Body claim | Now | Ref |
|---|---|---|---|
| 1 | The crate vendors `1579b02`, including lfm3 | No lfm3; it ships an older llama.cpp. An LFM3 GGUF will not load | RI-FC#2 |
| 2 | build.rs line numbers | Those were `main` lines; the pinned crate's lines differ (§2.1) | RI-FC#3 |
| 3 | Q4_0 is the fastest CPU prefill, so make it the default | The pinned ggml also repacks Q4_K on AVX2. Decide by measurement | RI-FC#9 |
| 4 | 32k in 6–12 min; decode 12–18 t/s | Attention FLOPs and KV reads were omitted: 7.7–15.5 min; decode ≤ 13.3 t/s at 32k | RI-FC#13 |
| 5 | Prefill 45–90 t/s (LC), T1 300–700 | The stated method gives 31–63 (8k 2.2–4.4 min, 32k 12–24 min) and 253–554 | LC-FC#7 |
| 6 | mmap pages are evictable | Repacked weights are anonymous RAM | RI-FC item 4 |
| 7 | A no-AVX build fixes cheap laptops | It is unusable (~9 t/s prefill). Use an AVX2 gate instead | RI-FC item 3 |
| 8 | #22384 shows llama-server cannot cache hybrids | The template dropped reasoning, which broke the shared prefix | RI-FC#16 |
| 9 | Hybrids cannot rewind | Short `n_rs_seq` rollback now exists (experimental); snapshots are still needed for edits | LC-FC#11 |
| 10 | 4B Q4_K_M 2.74 GB; 2B Q5_K_M 1.44 GB; T2 4.4 GB | Those are unsloth files. Stock: 3.03 / 1.57 GB; T2 ≈ 4.65 GB; T0 ≈ 2.0 GB | LC-FC#10 |
| 11 | 4B FLOP ratio 1.9 | 1.82 | LC-FC#6 |
| 12 | LongBench v2 28.64 / 58.28 describe shipped quality | Measured in reasoning mode. No non-thinking score exists | LC-FC#3 |
| 13 | SLM-SQL 3B 65.28% | Not in the source | LC-FC#18 |
| 14 | Charts truncate silently; add a flag | They also keep label order. Sort by measure and add an exact "Other" | LC-FC#20 |
| 15 | `db_query_range` truncation unknown | It has no flag (also used by Google export) | LC-FC#21 |
| 16 | kv may hold binary data | JSON only, ≤ 1 MiB; base64 adds 33% | LC-FC#23 |
| 17 | llguidance worst case 0.5 ms | p100 is 20 ms | RI-FC#14 |
| 18 | Download via NetGuard | Impossible today (Vec buffer, 50 MiB, 30 s) | RI-FC item 1 |
| 19 | burn date; mistral.rs text GGUF | burn 0.22.1 is 2026-10-20; mistral.rs map entries are multimodal | RI-FC#20 |
| 20 | Reranker +4.1 BEIR; EmbeddingGemma-2 scores | Measured on other pipelines at full precision. Run our own recall@k | LC-FC#15/#16 |
| 21 | T0 decode 12–17 | Single-channel budget laptops: ≈ 6.9 t/s | LC-FC item 7 |

---

## 5. Contradictions

### 5.1 Within these files
1. **Prefill range.** RI's 45–90 t/s, which LC copied, against LC's own method (31–63). Every T0 latency in LC §2.2
   and §5.3 inherits the higher figure.
2. **T0 quant.**
   - RI: Q4_0.
   - LC: Q5_K_M, which has no x86 GEMM path.
   - Quant track: Q6_K in v1 (the worst on x86 prefill, 0.68×), QAD-Q4_0 in v1.1, and a 1.42 GB "mix" in its Gap-fill.
   - Resolve by measurement (D17).
3. **T0 context.** RI defaults to 16k (32k allowed); LC allocates 16k with a 6k working budget. Filling 16k takes 3–6
   min on T0. They only agree if context is a budget, not a promise.
4. **Grammar.** RI: llguidance. LC §4.5: GBNF from schemars, which skips unsupported keywords silently. Use
   llguidance.
5. **mmap.** RI §7.4's eviction argument conflicts with RI §5.2's repack recommendation.

### 5.2 With other tracks
1. **Default model (largest conflict).**
   - `base-models-2026.md`: 4B for "6 GB VRAM *or* laptop", with an estimated 4B CPU prefill of 50–200 tok/s. The 2B
     is only a fallback.
   - LC: 18–36 tok/s, 12–24 corrected.
   - The quant track (§9.1) and the eval fact-check (G17 RSS ≤ 2.5 GB and decode ≥ 8 t/s rule out the 4B on R1) both
     put the 2B on CPU and on 8 GB.
2. **GPU.** RI has no Vulkan/CUDA in v1. The owner's target includes 6 GB VRAM; LC's T2 relies on CUDA numbers; and
   base-models-2026 lists iGPU Vulkan as the *first* laptop mitigation.
3. **llama.cpp version.** base-models-2026 wants the 2026-09-06 and 2026-11-20 fixes. The pinned crate is from
   2026-11-03 and lacks even 1579b02.
4. **Prefix size.**
   - RI: ~2k tokens (system plus 25 schemas).
   - LC: ≤ 2.5–4k.
   - tool-surface: 37 full schemas are 4.4–5.9k, compact signatures 1.1–1.5k.
   - Only compact signatures fit T0.
5. **TTFT targets.**
   - G17: ≤ 3 s at a 2k prompt with cached prefix, on R1.
   - ux.md: ≤ 1 s on M1 and ≤ 5 s p90 on the T0 laptop.
   - LC: 5–20 s (6–29 s corrected) for a T0 tool turn.
   - The eval fact-check says G17 needs 100–300 t/s prefill, above any T0 estimate.
   - Only D24 plus a tiny per-turn prompt can reconcile them.
6. **Prefill threads.** RI: physical cores. ux.md: physical − 1 while focused.
7. **Line numbers.** The quant Gap-fill cites build.rs from 0.1.162 (578-593, 1011-1018); RI-FC cites 0.1.161
   (795-816, 1222-1229).
8. **Embedder runtime.** LC's `ort`/fastembed path adds a second native runtime (ONNX Runtime libraries), which RI's
   single-runtime plan avoids.
9. **"Beat 20B".** The quant Gap-fill (GF.0 #3) says a 1–4B model does not beat an offloaded gpt-oss-20b on raw
   intelligence. The honest claim is "best within the AI memory budget, faster first token". This track supports the
   latency half only on GPU tiers.

---

## 6. Risks and open questions

**Risks**
1. **The T0 speed model rests on one unverified snippet**, with a 0.5–1.0 kernel factor for Gated DeltaNet on CPU. It
   could be off by 2× either way. D44 must come first.
2. **T0 may not feel premium.** 6–29 s to first word on tool turns, and decode of 12–17 t/s (about 7 t/s on
   single-channel RAM). Mitigations: D21–D26, thinking off, a small prefix. T0 may have to mean "actions and exact
   answers, brief narration".
3. **Crate lag.** No lfm3, missing GDN/Vulkan fixes, no meaningful semver, and git dependencies banned. The release
   depends on a third party's publish cadence.
4. **Silent wrong numbers** from `chart.rs:102`, `db_query_range` and search totals. These already exist in 1.0.
5. **Quantisation fragility.** Tau2 drops 25.6 points for the 2B at Q4_K_M, and the fastest CPU quants are the riskiest.
   QAD needs a training budget.
6. **Hybrid-cache misuse.** Any `seq_rm` assumption, or a template that rewrites history, silently degrades to a full
   re-prefill or a wrong state.
7. **ISA traps.** SIGILL on old CPUs; silently SSE2-only builds (macOS x86 slice, reproducible builds). Only CI binary
   inspection catches them.
8. **1.0 perf headroom is already thin** (from memory: 103/100 ms, 1,580/1,500 ms). Running a 1.2–3 GB model on 8 GB
   (below SPEC's 16 GB reference) and 4-core contention may break the brief's §5 targets.
9. **Privacy.** Embeddings are invertible, KV is derived from the vault, and prompts could end up in logs. Only the
   prefix state may sit unsealed on disk. Never log prompts.
10. **Download fragility.** The CDN host may change, TLS interception, and NetGuard needs a new API.
11. **Signing and notarisation** of each sidecar variant; AV/SmartScreen friction.
12. **Licences.** The Gemma-4 licence text is unread; LFM has a revenue cap.
13. **llguidance** has a 20 ms p100, and the C++ path prints grammar errors to stderr and continues. Rust validation is
    mandatory.

**Open questions**
1. Real Qwen3.5-2B/4B numbers on T0 (dual- and single-channel), M1 8 GB and RTX 4050 (Vulkan), and on an iGPU.
2. Does the next crate release include the GDN fix, `with_n_rs_seq`, Vulkan chunked GDN and `embedding_gemma2`?
3. CPU flash attention at pp8192: does it help? Does a quantized V cache still need FA?
4. The real token cost of the final catalogue in the Qwen3.5 template.
5. Tauri `externalBin` universal naming and suffix stripping for each bundle type.
6. M1 8 GB Metal wired-memory limits; thermal throttling on fanless laptops.
7. Does the tool fine-tune erode long-context retrieval? Run category H on every checkpoint.
8. Will upstream accept a safe abort-callback wrapper? Per-OS sidecar sandboxing (P1). llama-server Windows sockets
   and llguidance in releases (fallback only).

---

## 7. Decisions only the owner can make (recommended default)

1. **Hardware floor.**
   Default: AVX2 x86 with ≥ 8 GB, Apple Silicon ≥ 8 GB, or a ≥ 6 GB Vulkan GPU. Anything else gets an honest "not
   available on this computer". No no-AVX assistant.
2. **One model or two sizes.**
   Default: two sizes of one family sharing tokenizer, template, grammar and runtime: the 2B for T0/T1 and the 4B for
   T2/T3. Collapse to the 4B only if D44 shows ≥ ~60 t/s 4B prefill on T0.
3. **GPU backend in the first AI release.**
   Default: yes. Vulkan variant chosen by self-test, Metal on Mac, no CUDA.
4. **Latency promise.**
   Default: first visible feedback (the Rust result card or the first word) ≤ 5 s p90 on T0, and ≤ 1 s on M1 and T2.
   No "large documents" promise on T0. Long tasks are jobs with an ETA, confirmed above 60 s.
5. **Thinking.**
   Default: off for tool turns everywhere. An opt-in "think it through" for maths on T2/T3 only, with its time cost
   shown.
6. **Quant and QAD budget.**
   Default: choose by D44 plus the tool eval. Fund QAD-Q4_0 for the CPU tier if PTQ Q4 fails the agent gates.
7. **Hosting and bandwidth.**
   Default: a public Hugging Face repo pinned to a commit, plus "Import model file". An owned mirror later. 1.2–3.5 GB
   per install. Someone maintains the CDN host in NetGuard.
8. **Semantic search.**
   Default: opt-in. BM25 first. Vectors on T1+ in the background, paused on battery. EmbeddingGemma-2 only after its
   licence is read and its GGUF loads; otherwise granite-small (English only).
9. **Conversation storage.**
   Default: RAM only, discarded on lock or idle. Saving is explicit, encrypted in the vault.
10. **Platforms.**
    Default: Windows x64, Linux x64, macOS Apple Silicon, and Intel Macs only with AVX2. Windows on ARM and Linux
    arm64 later.
11. **1.0 groundwork.**
    Default: no AI code in 1.0. Consider fixing the chart label-order truncation (`chart.rs:102`) as an ordinary 1.0
    correctness bug, if the owner agrees. Everything else is post-1.0: NetGuard streaming, the kv blob store,
    truncation flags, SPEC §11 assistant contract, `externalBin`, sidecar CI.
12. **Bench hardware.**
    Default: approve four reference devices plus one iGPU laptop (buy or borrow). No training spend before the D44
    numbers exist.

*Nothing in the repository or the research folder was edited. No web requests were made. Memory facts are flagged at
the top.*
