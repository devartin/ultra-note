# On-device inference stack for the in-app assistant (dimension: rust-inference)

Date: 2026-12-15. Research only. No model weights were downloaded and nothing was built or benchmarked; the rules of this task forbid it.
Speed figures come from cited third-party sources or are derived by arithmetic shown in section 6. Anything not checked
against a primary source is marked **[unverified]**. The repository was read only; file:line references point at
`/home/user/ultra-note`.

---

## 0. Answer on one page

**Recommended stack: our own Rust sidecar process built on `llama-cpp-2` (llama.cpp) with the `llguidance` feature.**

| Layer | Choice |
|---|---|
| Engine | llama.cpp through the `llama-cpp-2` crate (crates.io, MIT OR Apache-2.0), exact-pinned version (`=0.1.161` today). It vendors llama.cpp `1579b02`, which already knows every candidate architecture (qwen3, qwen35, gemma3, gemma4, smollm3, granitehybrid, lfm2, lfm3, phi3) [S9]. |
| Process model | Separate binary `emp-infer` (its own crate, `#![forbid(unsafe_code)]`, safe `llama-cpp-2` API only), spawned lazily by the app over stdin/stdout. No TCP port. Killed on vault lock and after an idle timeout, so idle CPU and RAM are zero. |
| Tool-call validity | A grammar built from the tool registry, compiled by **llguidance** (Rust, MIT) inside the sampler (`llama-cpp-2` feature `llguidance`) [S5]. Every tool call is then validated again in Rust before it runs. |
| Model format | GGUF. Default quant is Q4_0 (fastest CPU prefill through runtime repacking) or a vendor QAT/QAD Q4_0. Q4_K_M only if the evaluation shows a quality gap. Avoid IQ quants on CPU (about half the prefill speed) [S20]. |
| Hardware | CPU everywhere (x86 AVX2 build plus a no-AVX fallback build chosen at spawn time). Metal on Apple Silicon (switched on automatically by the crate). Vulkan and CUDA are not in v1. |
| App side | New crate `emp-assist` (forbid unsafe): supervisor, protocol, prompt/template, tool registry, grammar generator, model manager (download, resume, SHA-256, import). It plugs into `src-tauri` through commands plus a `tauri::ipc::Channel<AssistantEvent>` stream, the same pattern as `jobs.rs`. |
| Fallback | The pinned upstream **`llama-server`** release binary as the sidecar, behind the same `InferenceBackend` trait. It listens on a UNIX socket or loopback with a random `--api-key`, with `--no-webui`, never `--tools`/MCP, and `--sleep-idle-seconds`. |
| Watch item | **mistral.rs** (pure Rust, MIT, llguidance built in). It becomes viable once crates.io catches up with master (0.8.1 vs 0.10.0) and its CPU speed on the worst-case laptop is measured. |
| Rejected | candle (no quantized qwen3.5/gemma4/lfm3/granite-hybrid, no IQ quants, no grammar engine). burn (no GGUF path for these models). ONNX Runtime GenAI (no Rust API, ONNX not GGUF, separate export pipeline). Stale bindings (`llama_cpp` 2024, `llama_cpp_rs` 2023). |

**The finding that matters most for the product:** on the stated worst case (4-core x86 laptop, 8 GB, no GPU) a
~2B Q4 model should *decode* at roughly 12–18 tokens/s. It will *read the prompt* (prefill) at only roughly 45–90
tokens/s, so a 4,000-token prompt takes 45–90 s and 32,000 tokens take 6–12 minutes (section 6). The UX cannot depend
on putting large datasets into the context window, so:
- the static system prompt plus tool schemas must be pre-computed once and reloaded from a cached state file;
- each turn must add only a few hundred tokens;
- "working over large datasets" must happen through Rust-side tools (query, filter, aggregate, search) that return
  compact results.

Hybrid attention models (Qwen3.5, LFM2.5/LFM3, Granite-4.0-H) also keep 32k–128k context inside an 8 GB budget, where
dense 4B models do not (section 6.1).

---

## 1. Scope, method and limits

- **Question answered:** which on-device inference stack to use for a 1–4B assistant model inside a Tauri 2 + Rust desktop app. CPU-only must work on Windows, macOS and Linux; GPU is optional. The answer covers how the stack fits the repository's `unsafe` policy, model distribution, memory, idle behaviour, crash isolation, the module layout and the IPC.
- **Sources used:**
  - crates.io API;
  - raw GitHub source and docs of llama.cpp, llama-cpp-rs, mistral.rs, candle, llguidance, onnxruntime-genai and tauri-docs;
  - the Hugging Face model API and `config.json` files;
  - one HEAD request on a public GGUF file (to see redirect, size and hash headers, no body downloaded);
  - web search for benchmarks;
  - the repository (read only).
- **Blocked hosts:** docs.rs, cdn.jsdelivr.net, docs.mistralrs.dev, www.mgroeber.de and v2.tauri.app were refused by the network proxy. The GitHub REST API returned 403 for this session. Workarounds: raw.githubusercontent.com, the crates.io API, and the tauri-docs source on GitHub. The mistral.rs `docs/*.md` files on GitHub master are now 14-byte stubs (the docs moved to the blocked docs.mistralrs.dev), so per-architecture GGUF/CPU support in mistral.rs was read from source code only.
- **Gated model:** `google/gemma-3-1b-it` `config.json` needs authentication and was not read.
- **Privacy:** no search, URL or request contained the owner's name, the product name or the model name.

---

## 2. What the codebase dictates

| Fact (read only) | Where | Consequence for the inference stack |
|---|---|---|
| Every library crate forbids `unsafe` | `crates/emp-crypto/src/lib.rs:50`, `emp-finance/src/lib.rs:18`, `emp-integrations/src/lib.rs:20`, `emp-sheets/src/lib.rs:17`, `emp-store/src/lib.rs:44`, `src-tauri/src/main.rs:3` | New crates (`emp-assist`, `emp-infer`) must also `#![forbid(unsafe_code)]`. `forbid` is a per-crate lint: it does not look into dependencies, so depending on `llama-cpp-2` (which uses `unsafe` internally for FFI) is compliant as long as *our* code calls only its safe functions. |
| App crate uses `deny`, and only `platform` may use `unsafe` | `src-tauri/src/lib.rs:18` `#![deny(unsafe_code)]`; `src-tauri/src/platform/mod.rs:3` `#![allow(unsafe_code)]` | Raw OS calls the supervisor needs (Windows Job Object kill-on-close, process priority) go into `src-tauri/src/platform`. |
| Process hardening exists | `platform/mod.rs:7-15` (`prctl(PR_SET_DUMPABLE,0)`, `setrlimit(RLIMIT_CORE,0)`, `SetErrorMode`); called at `lib.rs:328` | `RLIMIT_CORE` is inherited by children, so the sidecar gets no core dumps. Dumpability is reset on `execve` (prctl(2)), so the sidecar must set it again itself, e.g. via a safe wrapper (`nix::sys::prctl`, [unverified API name]). |
| Jobs stream over `Channel`, with panics caught | `src-tauri/src/jobs.rs:5` (`catch_unwind`), `jobs.rs:46` (`#[serde(tag="kind")]`), `jobs.rs:102` (`impl JobSink for tauri::ipc::Channel<JobEvent>`), `jobs.rs:20` (`PROGRESS_INTERVAL` 100 ms) | Model download and import fit the job system as-is. A C/C++ `abort()` (e.g. `GGML_ASSERT`), a `SIGILL` or an OOM kill **cannot** be caught by `catch_unwind`, which argues for a separate process. |
| Vault lock sequence | `src-tauri/src/state.rs:657` `lock_now`; `:683` `jobs.cancel_all()`; `:687` `drop_volatile_state` | The assistant shutdown (kill sidecar, drop conversation) hooks in here. The KV cache holds user content. |
| No idle CPU is a hard target | `docs/design/ULTRANOTE-1.0.md:202` ("…; no idle CPU.") | No resident model process while idle: unload on a timer, no OpenMP spin-waiting, no polling loops. |
| Git dependencies are banned | `deny.toml:70` `unknown-git = "deny"`, `deny.toml:72` `allow-git = []` | Only crates.io releases are usable. This excludes mistral.rs master today. |
| License allow-list | `deny.toml:31` (MIT, Apache-2.0, BSD, ISC, Zlib, MPL-2.0, Unicode, CC0, …) | llama.cpp (MIT), llama-cpp-2 (MIT OR Apache-2.0), llguidance/toktrie (MIT) all fit. |
| Network guard | `crates/emp-integrations/src/netguard/mod.rs:6` ("host allowlists, enforced on the first request *and* every redirect hop"), offline switch `:227`/`:233`; `reqwest` 0.12 rustls + `sha2` 0.10 already present (`emp-integrations/Cargo.toml:28,33`) | Model downloads go through NetGuard. The allowlist must include the CDN redirect host (section 9). |
| Vault path | `src-tauri/src/lib.rs:267` `app.path().app_data_dir()` | Models go under `app_local_data_dir()` (not roaming, not in the vault, not in backups). |
| No shell plugin, no `externalBin` | `src-tauri/Cargo.toml` (plugins: opener, dialog, notification, clipboard-manager, window-state, single-instance, process); `src-tauri/tauri.conf.json` (no `externalBin`) | Spawn the sidecar from Rust with `tokio::process`. No JavaScript shell permission is needed. `externalBin` must be added to bundle the binary. |
| Release matrix | `.github/workflows/release.yml`: macOS `--target universal-apple-darwin`, Linux x64 on ubuntu-22.04, Windows x64 | Sidecar builds for 4 Rust targets, plus `lipo` for macOS universal. The x86_64 macOS slice is cross-compiled (section 8.3). |
| Toolchain | `rust-toolchain.toml` 1.97.0; workspace `rust-version` 1.89; release `panic = "unwind"` | `llguidance` 1.9.1 needs rust 1.87 and `ort` rc.15 needs 1.92, so both are fine. |

---

## 3. Options compared

### 3.1 Summary table

| Option | Latest release (crates.io) | License | GGUF + quants | CPU path | GPU | Candidate architectures | Guaranteed tool-call syntax | Caching / state | Build | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| **llama.cpp via `llama-cpp-2`** [S1–S7] | 0.1.161, 2026-11-03 (~2.36 M downloads); `llama-cpp-sys-2` crate is 5.8 MB | MIT OR Apache-2.0 (llama.cpp MIT [S8]) | All GGUF types incl. Q4_0, Q4_K_M, IQ4_XS, Q8_0 | ggml CPU kernels for SSE/AVX/AVX2/AVX-512/NEON. Q4_0 runtime repack (`GGML_CPU_REPACK` default ON [S11:152]). Thread control via `with_n_threads` / `with_n_threads_batch` | Features `metal` (on by default on aarch64 macOS), `vulkan`, `cuda`, `rocm`, `opencl`, `webgpu` [S3] | All present in the pinned llama.cpp `1579b02` [S9] | `llguidance` feature: pure-Rust sampler (`llguidance_build_tok_env` → `Matcher` → `LlamaSampler`) [S5]. GBNF also available | Safe `state_seq_save_file`/`load_file`/`get`/`set` [S6 lines 352/401/596/642]; mmap/mlock; KV type, SWA-full, unified KV [S7] | `cmake` crate + C/C++ compiler. Static CRT supported on MSVC [S4:449,700]. `dynamic-backends` feature for CPU variants [S4:1011-1018] | **Primary** |
| Other llama.cpp bindings | `llama_cpp` 0.3.2 (2024-04-29), `llama_cpp_rs` 0.3.0 (2023) | various | Old llama.cpp | — | — | Predate Qwen3/Gemma 3+ | — | — | — | Reject (stale) |
| **mistral.rs** [S23,S24] | `mistralrs` 0.8.1, 2026-04-02; GitHub master `Cargo.toml` is 0.10.0 | MIT | README: "GGUF (2-8 bit)" | candle kernels; README CPU wheels "MKL, Accelerate" | Metal, CUDA | Master loaders: `qwen3`, `qwen3_5`, `smollm3`, `granitemoehybrid`, `lfm2`, `lfm3`, `phi3` (`normal_loaders.rs:284-307`); GGUF arch map has `gemma3`, `gemma4`, `lfm2`, `lfm3`, `qwen35` (`pipeline/gguf.rs:1750-1764`) | README: "Integrated tool calling with grammar enforcement and strict schema mode" (llguidance 1.2.0 dependency) | README: "PagedAttention … prefix caching on CUDA or Apple Silicon" (CPU not listed) | Pure Rust, no cmake | **Watch** (crates.io lags master by 2 minor versions; CPU benchmarks unpublished; per-arch GGUF+CPU coverage [unverified]) |
| candle + candle-transformers [S25] | candle-core 0.11.1, 2026-10-31 | MIT/Apache-2.0 | GGUF k-quants Q2K–Q8K and Q4_0/1, Q5_0/1, Q8_0/1. **No IQ types** | Hand-written SIMD in candle | Metal, CUDA | Quantized modules: `quantized_qwen3`, `quantized_gemma3`, `quantized_lfm2`, `quantized_phi3`, `quantized_qwen3_moe`, … Only non-quantized `gemma4`, `granitemoehybrid`; **no** `qwen3_5`, `lfm3` at all (`models/mod.rs:45-124`) | None built in (would add llguidance by hand) | Write it yourself | Pure Rust | Reject as primary |
| burn [S26] | 0.22.1, 2026-11-30 | MIT/Apache-2.0 | No GGUF loader evidence; burn-lm (alpha) lists Llama 3.x / TinyLlama | burn kernels | wgpu, CUDA, … | None of the candidates | None | — | Pure Rust | Reject |
| ort / ONNX Runtime GenAI [S27,S28] | `ort` 2.0.0-rc.15, 2026-10-19 (general ONNX runtime only) | MIT/Apache-2.0 (ORT MIT) | ONNX INT4, **not GGUF** | MLAS | DirectML, CUDA, CoreML, QNN (NPU) | GenAI README lists Gemma, Granite, Granite MoE Hybrid, LFM2, LFM3, Phi, Qwen, SmolLM3 | GenAI uses LLGuidance | GenAI KV management | GenAI has Python/C#/C/C++/Java APIs, **no Rust API**: we would need our own FFI to the C API (unsafe) plus shipping ORT shared libraries | Reject for v1 (possible NPU path later) |
| **llama-server sidecar (prebuilt)** [S16,S17] | Release b13304, 15 Dec 2026 | MIT | Same as llama.cpp | Same. Upstream ships per-variant CPU backends | Upstream assets: `win-cpu-x64.zip` 26 MB, `win-vulkan-x64` 29.1 MB, `macos-arm64.tar.gz` 16.8 MB, `ubuntu-x64` 23.2 MB, `ubuntu-vulkan-x64` 27.5 MB, CUDA 200+ MB. **No Intel-macOS asset** | Same as llama.cpp master | `json_schema`, `grammar`, `response_format`. Tool calling via `--jinja` [S16:1543]. llguidance only if built with `LLAMA_LLGUIDANCE` [S14:9-12] (whether upstream release builds include it is [unverified]) | `cache_prompt`, `--cache-reuse`, slot save/restore, `--ctx-checkpoints` (default 32), `--sleep-idle-seconds` [S16:167,228,232,255] | No C++ build of our own: download, verify, re-sign | **Fallback** |

### 3.2 llama.cpp via `llama-cpp-2`

**Maintenance.**
- The README states an "explicit goal of staying as up to date as possible with llama.cpp" and that it "does not follow semver meaningfully" [S2]. Exact-pin the version and upgrade deliberately, re-running the evaluation each time.
- It is by far the most-used Rust binding (~2.36 M downloads; release on 2026-11-03).

**Features that matter** [S3]:
- `default = ["openmp", "android-shared-stdcxx", "common"]`.
- `common` "drops `libcommon.a` (~14 MB)" when disabled. We do not need it, because llguidance compiles JSON Schema in Rust.
- `openmp` should be off for zero idle CPU and no `libgomp`/`vcomp`/`libomp` runtime dependency.
- `llguidance = ["dep:llguidance", "dep:toktrie"]` does not depend on `common`.
- `metal` is enabled automatically by a target-specific dependency on aarch64 macOS.
- `dynamic-backends` sets `GGML_BACKEND_DL` + `GGML_CPU_ALL_VARIANTS` [S4:1011-1018].

**Safe APIs we need** [S5–S7]:

| Area | Functions |
|---|---|
| Model loading | `with_use_mmap`, `with_use_mlock` (mapped to `llama_load_mode`), `with_progress_callback` (can abort loading) |
| Threads and KV | `with_n_threads`, `with_n_threads_batch`, `with_type_k`/`with_type_v`, `with_swa_full`, `with_kv_unified`, `with_n_seq_max`, `with_flash_attention_policy` |
| State | `state_seq_save_file`, `state_seq_load_file`, `state_seq_get`, `state_seq_set` (safe; only `set_state_data` and `state_seq_*_data_ext` are `unsafe fn`, and we avoid them) |
| Backends | `LlamaBackend::supports_mmap`, `supports_gpu_offload`, `load_backends_from_path`, `void_logs` |
| Constrained sampling | `llguidance_build_tok_env(model)` (walks the vocabulary once, hundreds of ms; cache it per loaded model) |

**Gap:** there is no safe wrapper for `llama_set_abort_callback` (`llama.h:1140` [S10]). Cancellation therefore happens between `decode` calls; see section 7.3.

**Load modes in current llama.cpp** [S10:209-224]:
- `LLAMA_LOAD_MODE_{AUTO,NONE,MMAP,MLOCK,MMAP_MLOCK,DIRECT_IO}`.
- `llama_lazy_mode`, where `AUTO` is "lazy only for marked tensors larger than 4 GiB (requires mmap)" and `ON` "read[s] the rows of tensors marked by the arch on demand". This may matter for Gemma 4 per-layer embeddings: [unverified] whether gemma4 marks them.

### 3.3 Upstream `llama-server` as a sidecar (fallback)

**Strengths:**
- Zero C++ build work: download a pinned release, verify SHA-256, rename with the target triple, re-sign.
- OpenAI-compatible SSE streaming.
- Tool-call parsing for many templates. Native formats include Hermes 2/3 and Qwen 2.5, with a Generic fallback; parallel tool calls are opt-in [S15].
- `json_schema` and `grammar` parameters [S16:592,1471].
- Prompt cache plus `--cache-reuse N` [S16:228].
- Slot save and restore to `--slot-save-path` [S16:232,1278-1298].
- "When the server enters sleep mode, the model and its associated memory (including the KV cache) are unloaded from RAM" (`--sleep-idle-seconds`, PR #18228) [S16:2651-2655].

**Weaknesses:**

1. **Attack surface.** It is an HTTP server with a web UI that is on by default (`--ui, --webui, --no-ui, --no-webui … (default: enabled)` [S16:214]). It also has built-in agent tools: `--tools … available tools: read_file, file_glob_search, grep_search, exec_shell_command, write_file, edit_file …` "do not enable in untrusted environments" [S16:207], plus MCP stdio servers [S16:398-400].
   - Mitigation: a UNIX socket (`--host` accepts "UNIX socket paths ending in .sock" [S16:194]) or loopback, `--api-key` with a random 256-bit key [S16:219], `--no-webui`, and never `--tools`, `--agent` or MCP config.
   - Windows UNIX-socket support in llama-server is [unverified].
2. **No Intel-macOS binary upstream.** No control over CPU variant selection beyond upstream's.
3. **Grammar errors.** In the llguidance path, "Errors are currently printed to `stderr`, and generation continues" [S14:53]. A bad grammar can silently become unconstrained output, so Rust-side validation is mandatory.
4. **Hybrid models and prompt caching.** In issue #22384 (Apr 2026), hybrid/recurrent models (Qwen3.5/3.6) re-processed the whole prompt every turn in llama-server, about 15 s per turn at 15K tokens. It was closed with "The fix is incorrect. There is nothing to fix in `llama-server`." [S18]. Context checkpoints (`--ctx-checkpoints`, default 32 [S16:167]) reduce but do not remove this. Our own runtime can keep sequences append-only and snapshot state where we want (section 7.4).

### 3.4 Why not "pure Rust" now

- **Same compliance as option 1.** mistral.rs and candle would remove cmake and the C++ toolchain. Their kernels and mmap still contain `unsafe` internally (e.g. memory-mapping is an `unsafe` call in the usual `memmap2` crate), so on the `forbid(unsafe_code)` question they are no different from `llama-cpp-2`.
- **What they would buy:** memory-safe GGUF parsing and simpler CI.
- **What they cost today:**
  - mistral.rs on crates.io (0.8.1, April 2026) is two minor versions behind master, and git dependencies are banned.
  - CPU speed for 1–4B models on 4-core laptops is unpublished. The README benchmarks are CUDA-only, e.g. Gemma 4 E4B Q8 prefill on GB10: 7395.7 vs llama.cpp 3973.7 t/s.
  - candle lacks the newest hybrid architectures in quantized form, has no IQ quants and has no grammar engine.
- **Revisit** when mistral.rs ships a crates.io release that has the chosen base architecture's GGUF loader, and a CPU benchmark on the reference laptop is within ~20% of llama.cpp.

---

## 4. Architecture support matrix

GGUF architecture names are from `src/llama-arch.cpp`.

| Base family (GGUF arch) | llama.cpp pinned in llama-cpp-2 (`1579b02`) [S9] | llama.cpp master [S9] | mistral.rs master [S23] | candle quantized [S25] | ORT GenAI [S28] |
|---|---|---|---|---|---|
| Qwen3 (`qwen3`) | Yes | Yes | Yes | Yes | Yes ("Qwen") |
| Qwen3.5 hybrid Gated DeltaNet (`qwen35`) | Yes | Yes | Yes (text loader `qwen3_5`; GGUF `qwen35`) | No | [unverified] |
| Gemma 3 (`gemma3`) | Yes | Yes | Yes (GGUF map) | Yes | Yes |
| Gemma 4 incl. E2B (`gemma4`) | Yes | Yes | Yes (GGUF map) | No (non-quantized only) | [unverified] |
| SmolLM3 (`smollm3`) | Yes | Yes | Yes | `smol` module, quantized support [unverified] | Yes |
| Granite 4.0-H hybrid Mamba2 (`granitehybrid`) | Yes | Yes | Yes (`granitemoehybrid`) | No (non-quantized only) | Yes ("Granite MoE Hybrid") |
| LFM2 / LFM2.5 (`lfm2`) | Yes | Yes | Yes | Yes | Yes |
| LFM3 (`lfm3`) | Yes | Yes | Yes | No | Yes |
| Phi-4-mini (`phi3`) | Yes | Yes | Yes | Yes | Yes |

**Conclusion:** only llama.cpp covers every candidate today in a quantized, CPU-ready form, and the version pinned in the current crates.io `llama-cpp-2` already includes all of them.

---

## 5. GGUF quantisation

### 5.1 File sizes

Sizes are in MB (10^6 bytes) from the Hugging Face API, and each `lfs.oid` is the file's SHA-256. Repositories: unsloth/Qwen3.5-2B-GGUF, unsloth/Qwen3.5-4B-GGUF, unsloth/gemma-4-E2B-it-GGUF, LiquidAI/LFM3-1.7B-GGUF, LiquidAI/LFM2.5-1.2B-Instruct-GGUF, unsloth/Qwen3-1.7B-GGUF, unsloth/Qwen3-4B-Instruct-2507-GGUF, ggml-org/SmolLM3-3B-GGUF, unsloth/Phi-4-mini-instruct-GGUF, ibm-granite/granite-4.0-h-micro-GGUF, ibm-granite/granite-4.2-3b-GGUF [S33].

| Model | Q4_0 | IQ4_XS | Q4_K_M | Q8_0 | Notes |
|---|---|---|---|---|---|
| Qwen3.5-2B | 1215 | 1173 | 1281 | 2012 | Q4_0 HEAD: `x-linked-size: 1214873856`, `x-linked-etag` = SHA-256 `cd70221b…` |
| Qwen3.5-4B | 2583 | 2477 | 2741 | 4482 | |
| gemma-4-E2B-it | 3041 | 2984 | 3107 | 5048 | Includes per-layer embeddings |
| LFM3-1.7B | — | — | 1100 | 1846 | Vendor QAD-Q4_0: 1050 |
| LFM2.5-1.2B-Instruct | 696 | — | 731 | 1246 | Vendor QAD-Q4_0: 696 |
| Qwen3-1.7B | 1057 | 1010 | 1107 | 1834 | |
| Qwen3-4B-Instruct-2507 | 2376 | 2271 | 2497 | 4280 | |
| SmolLM3-3B | — | — | 1915 | 3276 | |
| Phi-4-mini-instruct | — | — | 2492 | 4085 | |
| granite-4.0-h-micro | 1856 | — | 1943 | 3398 | |
| granite-4.2-3b | 2129 | — | 2244 | 3893 | |

### 5.2 Which quant on CPU

- **Q4_0 has the fastest CPU prefill.** ik_llama.cpp discussion #164, using mainline llama.cpp build 4384 (Dec 2024) with LLaMA-3.1-8B [S20]:

  | CPU | Q4_0 pp512 / tg128 | Q4_K_S pp512 / tg128 | IQ4_XS pp512 / tg128 |
  |---|---|---|---|
  | Ryzen 7950X (16 threads pp / 2 threads tg) | 153.52 / 11.23 | 108.40 / 9.57 | 74.39 / 8.15 |
  | M2-Max NEON (8 / 4) | 114.63 / 23.89 | 43.30 / 17.55 | 37.90 / 16.03 |

  IQ4_XS prefill is about half of Q4_0 (0.48× on Zen 4, 0.33× on M2-Max). The reason is that ggml repacks Q4_0 at load time into interleaved layouts ("runtime weight conversion of Q4_0 to Q4_X_X", default ON [S11:152]). These are December-2024 kernels; current numbers may differ [unverified].
- **Quality trade-off.** Plain Q4_0 is a little worse than Q4_K_M. We fine-tune ourselves, so we can:
  - (a) quantisation-aware train or distil to Q4_0 (Liquid ships "QAD-Q4_0" files, evidence that this is practical);
  - (b) let the tool-call evaluation pick between Q4_0, Q4_K_M and Q8_0.
- **Repack and mmap.** Repacked tensors live in an anonymous CPU buffer, not in the memory-mapped file, so they are not page-cache backed [unverified; check `CPU_REPACK` buffer size in load logs]. The 1.2 GB still fits the budget.
- **Ship one quant per release.** The evaluation must run on the exact shipped file (same SHA-256). Q8_0 can be an optional "higher quality" download for 16 GB+ machines.

---

## 6. Speed and memory arithmetic

### 6.1 KV cache and fixed state per model

Inputs are from each model's `config.json` [S33]. KV bytes per token at f16 = 2 (K and V) × full-attention layers × KV heads × head dim × 2 bytes.

| Model | Attention layout | KV/token (f16) | 32k ctx | 128k ctx | Fixed recurrent/sliding state |
|---|---|---|---|---|---|
| Qwen3.5-2B | 24 layers = 18 Gated DeltaNet + 6 full; 2 KV heads × 256 | 2×6×2×256×2 = **12,288 B** | 384 MiB | 1.5 GiB | 18 layers × 16 v-heads × 128 × 128 × 4 B = **18 MiB** (f32 assumed) |
| Qwen3.5-4B | 32 = 24 linear + 8 full; 4 × 256 | 2×8×4×256×2 = 32,768 B | 1 GiB | 4 GiB | 24 × 32 × 128 × 128 × 4 B = 48 MiB |
| LFM2.5-1.2B | 16 = 10 conv + 6 full; 8 × 64 | 2×6×8×64×2 = 12,288 B | 384 MiB | 1.5 GiB | conv state, tiny |
| LFM3-1.7B | 24 = 13 conv + 6 full + 5 sliding(256); 4 × 128 | 2×6×4×128×2 = 12,288 B | 384 MiB | 1.5 GiB | sliding 5×2×4×128×2×256 = 2.5 MiB |
| Granite-4.0-H-micro | 40 = 36 Mamba2 + 4 attention; 8 × 64 | 2×4×8×64×2 = 8,192 B | 256 MiB | 1 GiB | 36 × 64 heads × 64 × 128 × 4 B = 72 MiB |
| Gemma-4-E2B | 35 = 28 sliding(512) + 7 full; 1 × 256; 20 layers share KV | ≤ 2×7×1×256×2 = **≤ 7,168 B** | ≤ 224 MiB | ≤ 896 MiB | sliding ≤ 28×2×256×2×512 = 14 MiB |
| Qwen3-1.7B (dense) | 28 full; 8 × 128 | 114,688 B | 3.5 GiB | 14 GiB | — |
| Qwen3-4B-2507 (dense) | 36 full; 8 × 128 | 147,456 B | 4.5 GiB | 18 GiB | — |
| SmolLM3-3B (dense) | 36 full; 4 × 128 | 73,728 B | 2.25 GiB | 9 GiB | — |
| Phi-4-mini (dense) | 32 full; 8 × 128 | 131,072 B | 4 GiB | 16 GiB | — |
| Granite-4.2-3B (dense) | 40 full; 8 × 64 | 81,920 B | 2.5 GiB | 10 GiB | — |

### 6.2 Memory budget on an 8 GB machine at 32k context

Each total is weights (Q4_0, or the smallest Q4 listed) + KV (f16) + fixed state + roughly 0.25 GB compute buffers [assumption].

| Model | Weights | + KV 32k | + state | ≈ Total | Fits next to OS, webview and the user's apps on 8 GB? |
|---|---|---|---|---|---|
| LFM2.5-1.2B | 0.70 GB | 0.40 GB | ~0 | **≈ 1.35 GB** | Yes |
| LFM3-1.7B (QAD-Q4_0) | 1.05 GB | 0.40 GB | ~0 | **≈ 1.7 GB** | Yes |
| Qwen3.5-2B | 1.21 GB | 0.40 GB | 0.02 GB | **≈ 1.9 GB** | Yes |
| Granite-4.0-H-micro | 1.86 GB | 0.27 GB | 0.08 GB | ≈ 2.45 GB | Yes (tight) |
| Gemma-4-E2B | 3.04 GB file | ≤ 0.24 GB | 0.015 GB | ≤ 3.5 GB (less if per-layer embeddings are paged lazily [unverified]) | Marginal |
| Qwen3.5-4B | 2.58 GB | 1.07 GB | 0.05 GB | ≈ 3.95 GB | Marginal |
| SmolLM3-3B (Q4_K_M) | 1.92 GB | 2.42 GB | — | ≈ 4.6 GB | No |
| Qwen3-1.7B | 1.06 GB | 3.76 GB | — | ≈ 5.1 GB | No |
| Phi-4-mini (Q4_K_M) | 2.49 GB | 4.29 GB | — | ≈ 7.0 GB | No |
| Qwen3-4B-2507 | 2.38 GB | 4.83 GB | — | ≈ 7.5 GB | No |

- KV can be stored as q8_0 to halve the KV figures; llama-server allows `q8_0` for `--cache-type-k` [S16:71]. This cuts quality slightly and needs flash attention for a quantized V cache [unverified for current master].
- **Message to the base-model dimension:** for long context on 8 GB, prefer hybrid/linear-attention bases (Qwen3.5-2B, LFM2.5/LFM3, Granite-4.0-H). Dense 1.7–4B models only fit at 4–8k context.

### 6.3 Decode speed (bandwidth-bound)

**Worst-case 4-core laptop.** No first-party benchmark was found for a recent 1–2B model on a 4-core 8 GB laptop, so this is derived:

- Reference point: i7-8550U (4 cores / 8 threads, 15 W, dual-channel DDR4/LPDDR3), LLaMA-7B Q4_0, 4 threads: **tg128 = 5.64 t/s, pp512 = 13.40 t/s** [S21, search snippet only; host blocked; **unverified**].
- LLaMA-7B Q4_0 weighs 3.56 GiB = 3.82 GB (the size column of the llama-bench tables in [S19]).
- Effective memory bandwidth ≈ 5.64 tok/s × 3.82 GB ≈ **21.5 GB/s**. That is plausible for this chip: theoretical dual-channel DDR4-2400 is 38.4 GB/s.
- Qwen3.5-2B Q4_0 reads about the whole file per token. The tied 248,320 × 2,048 embedding/LM-head matrix (≈ 0.51 B parameters, about a quarter of the model) is read in full for the logits every token. So 21.5 / 1.21 ≈ **17.8 t/s upper bound**, or roughly **12–17 t/s** after overheads.
- Compute check: 2 × 1.9 B ≈ 3.8 GFLOP/token, about 65 GFLOP/s at 17 t/s, well under a 4-core AVX2 CPU's capacity. Decode is indeed bandwidth-bound.
- Grammar overhead: llguidance needs ~50 µs per mask at a 128k vocabulary (p99 0.5 ms) [S14:28]. At ~2× vocabulary that is about 0.1 ms, negligible against ~60–80 ms per token.

**Apple M1, 8 GB (Metal).** [S19] reports LLaMA-7B Q4_0 on M1 (68 GB/s): PP512 107.81 / TG128 14.19 (7 GPU cores) and 117.96 / 14.15 (8 GPU cores). M2 (100 GB/s): PP512 145.91–179.57, TG ~21.7. M3 (10 GPU cores): 186.75 / 21.34.
- Effective bandwidth ≈ 14.2 × 3.82 ≈ 54 GB/s. For 1.21 GB that gives ≤ 45 t/s, roughly **30–40 t/s** realistic.
- These are 2023–24 builds [unverified for current kernels and for Gated DeltaNet Metal kernels].

### 6.4 Prefill speed (compute-bound): the binding constraint

**Worst-case laptop.**
- Non-embedding parameters: LLaMA-7B ≈ 6.74 B − 0.26 B ≈ 6.5 B. Qwen3.5-2B ≈ 1.37 B, my own count from `config.json`:
  - MLP: 24 × 3 × 2048 × 6144 ≈ 906 M;
  - 6 gated full-attention layers ≈ 88 M;
  - 18 DeltaNet layers ≈ 378 M.
- Ratio ≈ 4.7. Applied to 13.40 t/s, that gives ≈ 63 t/s with an old build. Newer repack kernels may be faster.
- Working range: **45–90 t/s**.

| Prompt tokens | Worst-case laptop (45–90 t/s) | M1 8 GB Metal (~400–500 t/s, estimate = 108–118 × 4.7 [unverified]) |
|---|---|---|
| 300 (a typical turn: user text + compact tool result) | 3–7 s | < 1 s |
| 2,000 (system prompt + 25 tool schemas, first time only) | 22–44 s | ~4–5 s |
| 4,000 | 45–90 s | ~8–10 s |
| 32,000 | **6–12 min** | ~65–80 s |

**Design consequences:**
- Compute the static prefix (system prompt + tool catalogue) once and persist its state file. Reloading ~2k tokens of state (2,000 × 12 KiB ≈ 24 MiB + 18 MiB recurrent) takes about a second.
- Keep the conversation append-only.
- Return compact tool results (token-budgeted, paginated).
- Run large-data work in Rust (emp-store queries, sheet formulas, finance maths, full-text search), not "in context".
- Emit `prefill` progress events so the UI can show honest progress.
- An optional 2–3 s micro-benchmark at first load measures this device's prefill and decode rates. The app then sets the default context and the copy (e.g. "replies at about N words/s on this computer").

**Threads.** `n_threads` = physical cores − 1 (minimum 1) for decode. Decode saturates bandwidth early, and this leaves a core for the UI. `n_threads_batch` = physical cores for prefill. Physical-core detection needs a crate (`num_cpus::get_physical` or `sysinfo`), because `std::thread::available_parallelism` counts logical CPUs.

---

## 7. Runtime behaviour

### 7.1 Guaranteed-valid tool calls (grammar)

**How llguidance is used.**
- It accepts JSON Schema and "a variant of Lark syntax" [S14:5].
- Inside Lark, `%json { … }` embeds a JSON Schema, and special tokens can be referenced as `<|name|>` or `<[id]>` [S29].
- llama.cpp's own integration: "grammars starting with `%llguidance` are passed to LLGuidance" [S14:22].
- With `llama-cpp-2` we use the pure-Rust sampler [S5], so no `LLAMA_LLGUIDANCE` cmake flag is needed.

**Grammar shape** (sketch; exact syntax to be fixed against [S29] `syntax.md`). The sidecar receives it as text and the app generates it from the tool registry:

```lark
%llguidance {}
start: answer | calls
answer: TEXT <|im_end|>
calls: call+ <|im_end|>
call: "<tool_call>\n" %json {
        "oneOf": [
          { "type":"object", "properties": { "name": {"const":"create_page"},
              "arguments": { "type":"object", "properties": { "title": {"type":"string","maxLength":200},
                 "parentId": {"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"} },
                 "required":["title"], "additionalProperties": false } },
            "required":["name","arguments"], "additionalProperties": false },
          { "...": "one entry per registered tool" }
        ] } "\n</tool_call>\n"
TEXT: /[^<]+/          // free text; the real rule must allow '<' that does not start a tool tag
```

**Rules:**
1. **Schema subset.** Keep tool schemas inside llguidance's documented support. Per [S29] json_schema.md: `anyOf`, `oneOf` (~68% coverage note), `allOf` (98%), local `$ref` (no remote), `const`, `enum`, `pattern` (99%, no lookarounds), `format` (74%). "Unsupported schemas result in an error message—no keywords are silently ignored" [S14:38].
   - Use `maxLength` and `maxItems` on every string and array so a call cannot run away.
   - Use `additionalProperties: false`.
2. **Validate again in Rust.**
   - The grammar guarantees syntax and shape only if generation finishes. Treat `max_tokens` truncation as a failed call (retry once, then report).
   - Semantic checks (ids exist, user has the page open, amounts are sane) happen in `emp-assist` before execution.
3. **Same format in training and inference.** The fine-tune must emit exactly the constrained format (same tags, same JSON key order where the grammar fixes it).
   - Evaluate twice: grammar **on** (shipping configuration) and **off** (measures the model's native validity, so the grammar does not mask regressions).
4. **Lazy versus always-on.**
   - An always-on alternation (as above) is simplest and keeps free text unconstrained except for the tag.
   - llama.cpp also has `llama_sampler_init_grammar_lazy_patterns` [S10:1577], which constrains only after a trigger.
   - Pick by measurement. The always-on Lark form keeps one code path.
5. **Build-time cost.**
   - Build the llguidance `TokEnv` once per loaded model (vocabulary walk).
   - Compile the grammar once per tool-catalogue version and cache it by hash.
   - Per-turn mask cost is about 0.1 ms per token (section 6.3).
6. **Other grammar engines** (for completeness):
   - `outlines-core` 0.2.14 (Apache-2.0, regex/JSON-schema FSM, last release 2026-01-09).
   - `xgrammar` Rust bindings 0.7.0 (Apache-2.0).
   - llguidance is the one already wired into `llama-cpp-2`, mistral.rs, llama.cpp and ORT GenAI, so it keeps the fallback and watch options consistent.

### 7.2 Streaming

- The sidecar sends `delta` frames per token.
- The app coalesces them to at most ~30 UI events/s and forwards them over `tauri::ipc::Channel<AssistantEvent>` (ordered, per call, the same mechanism as `jobs.rs:102`).
- Detokenisation must handle partial UTF-8 across tokens: buffer bytes until a valid boundary.
- Text that could be the start of `<tool_call>` is held back so the tag never flashes in the UI.

### 7.3 Cancellation

- **Soft cancel.** `cancel{turnId}` is set as an `AtomicBool` in the sidecar and checked between `decode` calls. During decode that is per token (< 100 ms). During prefill it is per `n_ubatch` chunk, so a prefill chunk of 64–128 tokens keeps the worst case at ~1.5–3 s on the slow laptop.
- **Hard cancel.** If no acknowledgement arrives within ~1 s, the supervisor kills the process. It respawns lazily, and the cached prefix state makes the restart cost ~1–3 s on the next turn.
- **UI.** The UI stops rendering immediately on click either way.
- **Upstream request:** a safe `llama-cpp-2` wrapper for `llama_set_abort_callback` taking an `Arc<AtomicBool>`. That would allow cancellation inside a graph computation without `unsafe` in our code.

### 7.4 KV, prefix caching, sessions and mmap

- **Static prefix state.**
  - Key: hash of (model SHA-256, llama-cpp-2 version, template, tool catalogue, `n_ctx`, KV types).
  - Stored under `app_local_data_dir()/assistant/cache/<key>.state` via `state_seq_save_file` and loaded with `state_seq_load_file`.
  - It contains no user data.
  - If loading fails or the key does not match, recompute it in the background at low priority, with progress.
- **Conversation state** stays in RAM only and is never written to disk (it is derived from vault content). Conversations, if kept, are stored as text in the vault through `emp-store` (encrypted when the vault is).
- **Hybrid and sliding-window models cannot rewind.** Recurrent layers cannot be truncated to an earlier token, and sliding layers drop old tokens. So:
  - keep the sequence append-only;
  - take in-RAM snapshots with `state_seq_get` after the prefix and after each completed turn (~24–60 MB each);
  - "regenerate" and "edit last message" restore a snapshot instead of re-prefilling.
  - This is what llama-server's context checkpoints do; issue #22384 shows the cost of not doing it [S18].
- **Context compaction**: when near `n_ctx`, drop old tool results or summarise, then re-prefill from the cached prefix. It is expensive on slow CPUs, so do it rarely and show progress.
- **mmap.**
  - Use mmap with mlock off. Pages are file-backed and the OS can evict them under pressure: slower, but no OOM.
  - mlock would pin 1.2 GB and can need privileges.
  - Repacked Q4_0 tensors are anonymous memory (section 5.2).

### 7.5 Memory pressure and idle policy (no idle CPU)

| Situation | Action |
|---|---|
| App start | Nothing is loaded. The sidecar is not running. |
| User opens the assistant (or sends the first message) | Spawn the sidecar (~50 ms), mmap the model (~0.3–2 s depending on page cache, [estimate]), load the prefix state (~0.2–1 s), show "waking up". |
| Idle for N minutes (default 5, setting) | Send `shutdown` and the process exits: 0 CPU, 0 RSS. llama-server's equivalent is `--sleep-idle-seconds`. |
| Vault lock (`state.rs:657`) | Kill immediately, next to `jobs.cancel_all()` (`state.rs:683`), drop in-RAM conversation state, emit `assistant:state = stopped`. |
| Between turns while loaded | No OpenMP (it spin-waits). The ggml thread pool idles. Verify with an e2e test that the sidecar's CPU time over 30 s idle is ≈ 0 (`--poll` defaults to 50 in llama-server [S16:44], so check the library's default polling too). |
| OS memory-pressure signal (P1) | Unload if idle. Platform hooks: macOS dispatch memory-pressure source, Windows `CreateMemoryResourceNotification`, Linux PSI. These live in `src-tauri/src/platform`. |
| RAM tier at enable time | 8 GB: Q4 model, `n_ctx` 16k default (32k allowed). 16 GB+: 32k–64k and an optional Q8_0. Refuse with a clear message under ~6 GB total or when free disk < model size + 1 GB. |

### 7.6 Off the UI thread

- `emp-assist::supervisor` is a tokio task that owns `tokio::process::Child` and its stdin/stdout. Commands are `async` and return a `turnId` immediately. Nothing blocks the main thread.
- If an in-process mode is ever used (tests or the evaluation CLI), the llama context must live on a dedicated `std::thread`, not the tokio blocking pool, because decode is long-lived and CPU-heavy.

---

## 8. Sidecar versus in-process, and the `unsafe` policy

### 8.1 Decision table

| Criterion | In-process (`llama-cpp-2` inside `emp-app`) | **Own sidecar `emp-infer` (recommended)** | Upstream `llama-server` sidecar |
|---|---|---|---|
| `forbid(unsafe_code)` | Compliant if only safe APIs are used. `unsafe` extras such as the abort callback would have to go in `platform` | Compliant: own crate with `forbid`. OS extras in `src-tauri/src/platform` or via safe wrappers (`nix`/`rustix`) | Compliant (no Rust FFI at all) |
| Crash isolation (`GGML_ASSERT` abort, SIGILL on an unsupported CPU, OOM kill, Metal driver fault) | **Takes the whole app down** (`catch_unwind` cannot help) | App survives, shows an error, respawns | Same as own sidecar |
| Returning memory on unload | Mostly (allocator fragmentation, Metal residency) | Complete (process exit) | Complete |
| Hard cancel | Not possible without the abort callback | Kill and respawn | Kill and respawn |
| Network surface | None | None (stdin/stdout) | HTTP on a socket or loopback; web UI, tools and MCP must be disabled |
| Packaging | Nothing extra | `externalBin` + signing | `externalBin` + signing + upstream DLLs/dylibs |
| Grammar and caching control | Full | Full | Server's options only |
| C++ build in our CI | Yes | Yes | No |

### 8.2 Hardening the child

1. **Parent-death detection.**
   - Portable: the child exits when stdin reaches EOF.
   - Windows: a Job Object with kill-on-job-close (raw `windows-sys` calls, so `src-tauri/src/platform`).
   - Linux: `PR_SET_PDEATHSIG` via a safe wrapper.
2. **Dumps.** Inherit `RLIMIT_CORE=0` and call `PR_SET_DUMPABLE 0` in the child (Linux).
3. **Console and environment.** Spawn with `CREATE_NO_WINDOW` on Windows (`std::os::windows::process::CommandExt::creation_flags` is safe). Pass a minimal environment (no proxy variables; the child needs no network).
4. **Logs.** Route llama.cpp logs through a filter (`void_logs` or a log callback), and never log prompt text. CLAUDE.md says "Never log secrets", and prompts carry vault content.
5. **Validation.** The sidecar loads only a file whose SHA-256 matches the manifest. The GGUF parser is C++ and its attack surface should only ever see our own files.
6. **Sandboxing (P1).** macOS sandbox profile, Linux seccomp or Landlock, Windows AppContainer. The child needs only a read-only model file, a cache directory and stdio.

### 8.3 Build and CI notes

- **Targets.**
  - `x86_64-unknown-linux-gnu` (ubuntu-22.04, matching `release.yml`);
  - `x86_64-pc-windows-msvc`;
  - `aarch64-apple-darwin` and `x86_64-apple-darwin`, merged with `lipo`.
  - Toolchains: cmake and a C++ compiler (MSVC, Xcode clang, gcc).
  - The `cmake` crate drives the build [S4]. Cache with the usual Rust cache action. Build time increase per target is [unverified]; measure it in a spike.
- **Features.** `llama-cpp-2 = { version = "=0.1.161", default-features = false, features = ["llguidance"] }`. That turns off `openmp` (zero-idle, no OpenMP runtime DLL) and `common` (−14 MB).
- **CPU instruction sets (the SIGILL trap).**
  - `ggml/CMakeLists.txt` [S11:105-109,141-157] sets `GGML_NATIVE_DEFAULT` ON unless cross-compiling or `SOURCE_DATE_EPOCH` is set.
  - With `GGML_NATIVE=OFF` and `GGML_NATIVE_DEFAULT=ON`, `INS_ENB=ON`, which turns on `GGML_AVX`, `GGML_AVX2`, `GGML_BMI2`, `GGML_FMA`, `GGML_F16C` and `GGML_SSE42` by default.
  - `llama-cpp-sys-2` forces `GGML_NATIVE=OFF` unless `target-cpu=native` [S4:578-599], so a plain native build **requires AVX2/FMA/F16C/BMI2 at run time**. It would crash with SIGILL on AVX-less Celeron/Pentium Silver/Atom laptops, which fit the "very cheap hardware" target.
  - Fix, either:
    - (a) **two static x86 builds**: `emp-infer-avx2` (`-C target-feature=+avx2,+fma,+f16c,+bmi2,+sse4.2`) and `emp-infer-base`. Build with `SOURCE_DATE_EPOCH` set so `INS_ENB=OFF`, and `llama-cpp-sys-2` maps Rust target features to GGML flags [S4:614-650]. The supervisor picks the binary with the safe `is_x86_feature_detected!` macro. An optional third AVX-512/VNNI build is possible.
    - (b) the `dynamic-backends` feature: `GGML_BACKEND_DL` + `GGML_CPU_ALL_VARIANTS`, with x86 variants from `x64` / `sse42` / `sandybridge` / `haswell` … `zen4` / `sapphirerapids` chosen at run time [S12]. This needs shared libraries, rpath and signing of each `.dylib`/`.dll`.
  - Start with (a) because it is simpler to package. Verify in CI by running one decode step of `emp-infer-base` under `qemu-x86_64 -cpu Nehalem` (no AVX).
- **macOS universal.**
  - The x86_64 slice is cross-compiled on an arm64 runner, so `GGML_NATIVE_DEFAULT` turns OFF and the slice gets **no AVX** unless Rust target features are passed for `x86_64-apple-darwin`. Pass `+avx2,+fma,+f16c,+bmi2`: Macs supported by macOS 12 (`minimumSystemVersion` 12.0) are Haswell or newer, except the 2013 Mac Pro (Ivy Bridge-EP, no AVX2). The supervisor checks at run time and explains.
  - Whether the `cmake` crate marks Apple cross builds as `CMAKE_CROSSCOMPILING` is [unverified]; inspect the binary in CI.
  - Metal is embedded (`GGML_METAL_EMBED_LIBRARY` defaults to `GGML_METAL` [S11:244]), so no `.metallib` file ships.
  - With the hardened runtime on (`tauri.conf.json`), the sidecar must be signed with the same identity and notarised.
- **Tauri `externalBin`.**
  - The docs say "a binary with the same name and a `-$TARGET_TRIPLE` suffix must exist" [S32].
  - For `universal-apple-darwin` the expected name is `emp-infer-universal-apple-darwin` [unverified; secondary sources].
  - At run time, resolve the sibling executable next to `current_exe()` (Tauri strips the suffix when bundling [unverified version]). Confirm in a packaging spike for all bundle targets (app, dmg, nsis, msi, deb, rpm, appimage).
- **Windows.**
  - `+crt-static` for the sidecar together with `LLAMA_STATIC_CRT=1` so the C++ objects match [S4:449,700].
  - `#![windows_subsystem = "windows"]` for the sidecar.
  - Authenticode-sign it to avoid SmartScreen and antivirus friction.
  - The llama.cpp docs note MSVC NEON gaps on Windows on ARM and use clang for the CPU backend there [S13:204-210]; this is irrelevant for x64.
- **cargo-deny.** crates.io only. Run `cargo deny check` in the spike, including transitive dependencies of `llguidance` and `toktrie`.
- **Third-party notices.** Add the llama.cpp MIT notice ("Copyright (c) 2023-2026 The ggml authors", [S8]) to About / third-party notices.
- **Binary size.** Estimate 8–25 MB per sidecar build (libllama + ggml-base + one ggml-cpu + llguidance) [unverified estimate]. The upstream `win-cpu-x64.zip` (26 MB, including all CPU variants and many tools) is the right order of magnitude.
- **GPU backends.**
  - Metal: v1 on Apple Silicon.
  - Vulkan: P1 experiment, only if measured prefill gains on integrated GPUs justify a Vulkan SDK in CI. Ship it as a separate `emp-infer-vulkan` chosen after a device self-test.
  - CUDA: no (200+ MB upstream assets, NVIDIA-only, unnecessary for 1–4B models).
- **Tests.**
  - Protocol, grammar generator, manifest and download resume against a local test server (like the integrations fake server).
  - A sidecar smoke test with a tiny GGUF (tens of MB, cached in CI).
  - Per-release `emp-infer bench` on the CI matrix.
  - Manual numbers from the two reference devices (4-core no-GPU laptop, 8 GB M1) recorded in the evaluation report.

---

## 9. Model distribution

| Concern | Design |
|---|---|
| Manifest | Compiled into the app (Rust `const` / `include_str!` JSON). Per entry: `id`, `version`, `quant`, `fileName`, `sizeBytes`, `sha256`, `urls[]` (pinned commit), `license` + URL, `minRamGb`, `defaultCtx`, `chatTemplateHash`. The app accepts only files whose SHA-256 is in its manifest. |
| Hosting | A public Hugging Face model repo, addressed as `resolve/<commit-sha>/<file>` so it is immutable, optionally mirrored on our own CDN. Observed today: `huggingface.co/.../resolve/main/Qwen3.5-2B-Q4_0.gguf` → **302** to `us.aws.cdn.hf.co/xet-bridge-us/...`, with `x-linked-size: 1214873856`, `x-linked-etag` = the file's SHA-256, `accept-ranges: bytes`, `x-repo-commit` [S33]. The CDN hostname is the provider's choice and can change, so the NetGuard allowlist (checked on every redirect hop, `netguard/mod.rs:6`) must be maintained, or a mirror we control must be used. |
| Consent | Never download automatically. The assistant is optional. A first-use card shows size (e.g. "1.2 GB"), disk space, "runs on this computer; your data does not leave it", and the license link. Respect offline mode (`netguard/mod.rs:227-233`). Activity appears in the existing network log. |
| Transfer | A `jobs.rs` job with progress (`PROGRESS_INTERVAL` 100 ms), cancellable by `job_cancel`. Stream into `<sha256>.gguf.part`; `fsync`; streaming SHA-256 (`sha2` is already a dependency); on match, atomic `rename` to `<sha256>.gguf`, then write `model.json`. On mismatch, delete and report. Check the `x-linked-etag` header against the manifest before downloading. |
| Resume | On restart or failure, re-resolve the stable URL (signed redirect URLs expire) and send `Range: bytes=<partLen>-` with `If-Range`. Expect `206`. A `200` means start over. Hash state is not persisted: re-hash the existing `.part` first (~1–3 s for 1.2 GB, [estimate]). Retry with backoff. Pause and resume in the UI. |
| Disk | Check free space ≥ size + 1 GB before starting (a crate such as `fs4` or `sysinfo`, license to confirm). |
| Location | `app_local_data_dir()/models/<id>/<sha256>.gguf`, plus `assistant/cache/` for prefix state. Not Roaming on Windows (1.2 GB must not sync), not inside the vault, excluded from vault backups. The weights are public, so encrypting them adds nothing. Delete is a button. |
| Updates | A new app release can carry a new manifest entry. Offer "Update assistant model (1.2 GB)". Keep the old file until the new one has verified and loaded once, then delete it. No delta updates (GGUF diffs are not practical client-side). The model version is shown in About. |
| Offline install | "Import model file…" (dialog plugin) copies the file into the models directory and verifies SHA-256 against the manifest (a job with progress). Managed deployments can pre-seed the directory. |
| Sizes per quant | Section 5.1. For the leading 2B candidate: Q4_0 1.21 GB, IQ4_XS 1.17 GB, Q4_K_M 1.28 GB, Q8_0 2.01 GB. |
| Licenses (for the base-model dimension) | Hugging Face card metadata: Qwen3.5-2B `apache-2.0`; gemma-4-E2B-it `apache-2.0` with `license_link` `https://ai.google.dev/gemma/docs/gemma_4_license`; LFM3-1.7B `other` / `lfm1.0`. The LFM license states: "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more." and "(a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold." [S34]. |

---

## 10. Proposed Rust module layout

```
crates/
  emp-assist/                    # in-app logic; #![forbid(unsafe_code)]; no llama dependency
    src/lib.rs
    src/manifest.rs              # pinned model manifest (id, sha256, size, urls, license, minRam)
    src/models/{mod,download,import,storage}.rs   # NetGuard download, Range resume, SHA-256, disk checks, import, delete
    src/supervisor.rs            # spawn (picks avx2/base variant), stdio framing, idle timer, kill-on-lock, respawn
    src/backend/{mod,sidecar,server}.rs           # trait InferenceBackend; emp-infer (primary) / llama-server (fallback)
    src/prompt/{template,prefix}.rs               # chat template in Rust (render the GGUF's template with minijinja, golden-tested against training), prefix hashing
    src/tools/{registry,schema,validate,risk}.rs  # tool catalogue, JSON Schemas, Rust validation, read/write/destructive classes
    src/grammar.rs               # Lark grammar for llguidance generated from the registry (hash-cached)
    src/agent.rs                 # turn loop: generate -> parse -> validate -> confirm -> execute via app services -> append result
    src/budget.rs                # context budget, tool-result truncation and pagination, compaction policy
  emp-infer-proto/               # tiny serde-only crate shared by app and sidecar; versioned frames
  emp-infer/                     # sidecar binary; #![forbid(unsafe_code)]; llama-cpp-2 (=pinned, features=["llguidance"])
    src/main.rs                  # NDJSON loop on stdin/stdout, exits on EOF, sets dumpable 0 / pdeathsig (Linux)
    src/engine.rs                # model + context, sampler chain (llguidance + temp/top-p/min-p), snapshots, prefix cache
    src/bench.rs                 # `emp-infer bench` and headless `emp-infer eval` (the evaluation harness drives the shipping runtime)
src-tauri/src/assistant/{mod,commands,events}.rs   # Tauri commands, Channel streaming, lock hook, settings
src-tauri/src/platform/          # (unsafe allowed) Windows Job Object kill-on-close, priority class, memory-pressure hooks (P1)
src/backend/types.ts             # hand-written IPC types (CLAUDE.md override 2)
src/backend/mock/commands/assistant.ts   # browser mock: canned streaming + fake tool calls
```

Notes:
- `minijinja` (Rust, used for Hugging Face chat templates in other Rust servers) renders the GGUF's own `tokenizer.chat_template`, which gives byte-identical prompts between training and inference. A golden test compares its output with the Python template output for a few hundred conversations. Its license (believed Apache-2.0) is to be confirmed by cargo-deny.
- The evaluation harness must drive `emp-infer eval` with the same quant file, grammar, sampler and template. What is evaluated is then what ships. Record the platform: llama.cpp output is not guaranteed bit-identical across CPU and Metal or across thread counts [unverified; expected from floating-point reduction order].

---

## 11. IPC contract (commands and events)

**Sidecar protocol** (`emp-infer-proto`): NDJSON on stdio, max frame 16 MiB.
- Requests: `hello{protocol}`, `load{path, sha256, nCtx, nThreads, nThreadsBatch, nGpuLayers, typeK, typeV}`, `prefix{key, text}`, `generate{turnId, appendText, grammar, maxTokens, sampling{temperature, topP, minP, seed}}`, `cancel{turnId}`, `snapshot{name}`, `restore{name}`, `unload`, `shutdown`.
- Responses: `ready{llamaVersion, systemInfo, gpu}`, `loaded{ms}`, `prefixReady{cached, ms}`, `progress{turnId, done, total}`, `delta{turnId, text}`, `done{turnId, stop, usage, timings}`, `error{code, message}`.

**Tauri commands** (snake_case like `job_cancel`; DTOs `#[serde(rename_all = "camelCase")]`):

| Command | Input | Returns / stream |
|---|---|---|
| `assistant_status` | — | `AssistantStatus { enabled, runtime: "stopped"\|"starting"\|"loading"\|"ready"\|"busy"\|"error", model?: ModelInfo, device: { cpuFeatures, threads, gpu? }, ctxTokens, measured?: { prefillTps, decodeTps } }` |
| `assistant_models` | — | `ModelChoice[]` from the manifest, with `fits: { ram, disk }` flags |
| `assistant_model_download` | `modelId`, `onEvent: Channel<JobEvent>` | `JobRef { jobId }` (reuses `jobs.rs`; cancel with `job_cancel`) |
| `assistant_model_import` | `path`, `onEvent: Channel<JobEvent>` | `JobRef` (hash verification with progress) |
| `assistant_model_delete` | `modelId` | `()` |
| `assistant_set_enabled` | `enabled` | `()` (disabling also stops the runtime) |
| `assistant_send` | `{ conversationId?, text, context: { route, selectionIds[] } }`, `onEvent: Channel<AssistantEvent>` | `TurnRef { turnId }` |
| `assistant_cancel` | `turnId` | `()` |
| `assistant_confirm` | `turnId, callId, decision: "allow"\|"deny"` | `()` |
| `assistant_reset` | `conversationId` | `()` |
| `assistant_unload` | — | `()` (manual "free memory") |

**`AssistantEvent`** (`#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]`):

```rust
pub enum AssistantEvent {
    Started { turn_id: String, prompt_tokens: u32, cached_tokens: u32 },
    Prefill { done: u32, total: u32 },                 // honest "reading…" progress on slow CPUs
    Delta { text: String },                            // coalesced <= ~30/s
    ToolCall { call_id: String, name: String, args: serde_json::Value, risk: ToolRisk },
    NeedsConfirmation { call_id: String, summary: String },
    ToolResult { call_id: String, ok: bool, summary: String },
    Done { stop: StopReason, usage: Usage, timings: Timings },   // stop: end | cancelled | maxTokens
    Error { error: ApiError },
}
```

**Global event:** `assistant:state { runtime }` is added to `src-tauri/src/events.rs` and emitted to the main window for the status indicator. The lock hook in `lock_now` emits `stopped`.

The same shapes go into `src/backend/types.ts` and `docs/SPEC.md` §11 (cross-team request), plus a mock handler file.

---

## 12. Fallback plan and watch list

- **Fallback 1: upstream `llama-server` sidecar.** Pinned release tag, SHA-256 checked in CI, re-signed, behind `InferenceBackend`. Use it if the C++ build of `llama-cpp-sys-2` proves too costly on one platform, or as the week-1 prototype that unblocks UI and evaluation work while `emp-infer` is built.
  - Flags: `--host <path>.sock` (Linux/macOS) or `127.0.0.1:<random>` with `--api-key <random>`, `--no-webui`, `-np 1`, `--jinja --chat-template-file <ours>`, `--sleep-idle-seconds 300`, `--ctx-checkpoints`, `-t <physical-1>`.
  - Never `--tools`, `--agent` or MCP config.
  - Grammar through `json_schema` or GBNF if the release lacks llguidance.
- **Watch: mistral.rs.** Adopt only from a crates.io release covering the chosen base architecture in GGUF on CPU, with measured CPU speed within ~20% of llama.cpp on the reference laptop. It would remove cmake and C++ from CI.
- **Later: ORT GenAI** for Copilot+ NPUs (QNN) only if NPU acceleration becomes a goal. It would need our own C-API bindings in `platform` and an ONNX export pipeline.

---

## 13. Risks

1. **Slow prefill on the worst-case laptop.** "Long context over large datasets" is not realistic by stuffing the context. Mitigate with the prefix cache, small turns, Rust-side tools and honest progress UI. Product copy must not promise more.
2. **`llama-cpp-2` churn.** "Does not follow semver meaningfully" [S2]. Exact-pin; upgrade only with a full evaluation re-run.
3. **Illegal instructions.** SIGILL on CPUs without AVX2 if the default build flags are used, and a silently slow (no-AVX) macOS x86_64 slice when cross-compiled. CI checks under qemu and binary inspection.
4. **C++ build cost in CI.** cmake, MSVC, Xcode, cache size and time [unverified magnitude], plus shared-target contention with other agents.
5. **Hybrid-model caching subtleties.** Recurrent and sliding layers cannot rewind (#22384). Needs snapshots, which cost RAM (~24–60 MB each).
6. **Grammar and model mismatch.** Constraining a model to a format it was not trained on lowers quality. Grammar errors in llama.cpp's llguidance path print to stderr and continue [S14:53]. Always validate in Rust, and evaluate with the grammar on and off.
7. **GGUF parser attack surface** (C++). Load only manifest-hashed files. Sandboxing is P1.
8. **Download fragility.** The CDN hostname can change (Hugging Face xet bridge). Corporate proxies or TLS interception may break it. A mirror and import path mitigate this.
9. **Signing and notarisation** of the sidecar (and any dylibs/DLLs). The hardened runtime is on, and Windows SmartScreen/antivirus may flag unsigned executables.
10. **Memory on 8 GB machines.** mmap eviction under pressure slows decode. Metal's wired-memory limits on 8 GB M1 are [unverified]. Thermal throttling on fanless laptops lowers the arithmetic estimates.
11. **Licences of base weights.** The LFM Open License has a $10M revenue threshold (section 9). Gemma terms are linked separately. This belongs to the base-model dimension, but it constrains the choice.
12. **Fallback-only risks.** HTTP surface, built-in tools and MCP, and Windows socket support in llama-server [unverified].

---

## 14. Open questions

1. Which base model? It decides the architecture, speed and memory. The runtime supports all candidates, but the speed and context numbers above favour a hybrid ~2B (Qwen3.5-2B, LFM3-1.7B, LFM2.5-1.2B).
2. Acceptable first-token latency on the worst-case laptop (product decision), and the default `n_ctx` per RAM tier.
3. Are Intel Macs, Windows on ARM and Linux arm64 in scope for the assistant? (Linux arm64 is P1 per CLAUDE.md override 3.)
4. Where do the weights live (our Hugging Face org versus our own CDN), and who pays for the bandwidth?
5. Is Vulkan worth it for integrated-GPU prefill? This needs measurements on Intel UHD and AMD integrated GPUs [no data gathered].
6. Where does the assistant's setting go, given that the 1.0 brief fixes Settings at five sections (`ULTRANOTE-1.0.md` §2.4)?
7. Will `llama-cpp-2` accept a safe abort-callback wrapper (an upstream PR)?
8. Exact Tauri `externalBin` naming for `universal-apple-darwin` and suffix handling at run time, to confirm in a packaging spike.
9. Does llama.cpp support Qwen3.5's one MTP layer (`mtp_num_hidden_layers: 1` in `config.json`) for self-speculative decoding on CPU? It could raise decode speed [unverified].
10. Sandboxing the sidecar per OS (P1).

---

## 15. Unverified items (explicit list)

| Item | Status |
|---|---|
| i7-8550U llama.cpp numbers (pp512 13.40, tg128 5.64, 7B Q4_0, 4 threads) and the Yoga 7 2-in-1 Gen 10 numbers (31.37 / 10.49) | Search snippet only; host www.mgroeber.de blocked |
| Prefill and decode estimates for 2B models (sections 6.3–6.4) | Derived arithmetic. The kernels behind the cited data are Dec 2023 – Dec 2024 |
| Current CPU kernel speed relative to the Dec 2024 ik_llama.cpp data | Not measured |
| mistral.rs per-architecture GGUF+CPU support and CPU performance | Read from master source only; docs site blocked; no CPU benchmarks found |
| Tauri `externalBin` universal naming (`-universal-apple-darwin`) and suffix stripping | Secondary sources and a changelog only; v2.tauri.app blocked |
| Gemma 4 E2B per-layer-embedding residency with mmap/lazy mode | Not checked |
| Whether upstream llama-server release binaries include llguidance; Windows UNIX-socket support | Not checked |
| Repacked Q4_0 tensors living in anonymous (non-file-backed) memory | From knowledge of ggml; check load logs |
| `cmake` crate behaviour for Apple cross builds (`CMAKE_CROSSCOMPILING`) | Not checked; inspect the binary in CI |
| Sidecar binary size (8–25 MB) and CI build-time impact | Estimates |
| `nix::sys::prctl` safe wrappers, `minijinja` and `fs4` licenses | To confirm with cargo-deny in the spike |
| Metal performance of Gated DeltaNet kernels; M1 8 GB wired-memory limit | Not checked |
| ONNX Runtime GenAI support for Qwen3.5 and Gemma 4 specifically | Not checked (README lists families) |

---

## 16. Notes for the main session

- **Memory used:** none beyond the memory index line about the 1.0 pause (context only; not opened).
- **Possibly worth remembering** (learned in this research, not from the user):
  - (a) the recommended assistant runtime is a Rust sidecar on `llama-cpp-2` + llguidance, with llama-server as fallback;
  - (b) the worst-case-laptop prefill speed (~45–90 tok/s for a 2B Q4) is the binding constraint, so prefix caching and Rust-side data tools are required;
  - (c) a default x86 build of `llama-cpp-sys-2` needs AVX2, so a no-AVX variant is required for cheap laptops.
- **Cross-team requests** (no repository file was edited):
  - SPEC §11 additions for the assistant commands and events;
  - `events.rs` constant `assistant:state`;
  - `lock_now` hook;
  - `tauri.conf.json` `externalBin`;
  - CI jobs for `emp-infer`;
  - NetGuard connector entry for the model host and CDN.

---

## Sources

- [S1] crates.io `llama-cpp-2` (versions, dates, license, downloads): https://crates.io/crates/llama-cpp-2 , API https://crates.io/api/v1/crates/llama-cpp-2 ; `llama-cpp-sys-2`: https://crates.io/api/v1/crates/llama-cpp-sys-2
- [S2] llama-cpp-rs README: https://github.com/utilityai/llama-cpp-rs (raw: https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/README.md)
- [S3] `llama-cpp-2` features: https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/Cargo.toml
- [S4] `llama-cpp-sys-2` build script: https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-sys-2/build.rs (lines cited: 449, 578-650, 700, 1011-1018)
- [S5] llguidance sampler in llama-cpp-2: https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/llguidance_sampler.rs
- [S6] Session/state APIs: https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/context/session.rs
- [S7] Context/model params and backend: https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/context/params.rs , https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/context/params/get_set.rs , https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/model/params.rs , https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/src/llama_backend.rs
- [S8] llama.cpp repository and LICENSE (MIT, "Copyright (c) 2023-2026 The ggml authors"): https://github.com/ggml-org/llama.cpp
- [S9] Architecture names: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp and pinned https://raw.githubusercontent.com/ggml-org/llama.cpp/1579b02545274244eb159d204218d8dfab37baf0/src/llama-arch.cpp
- [S10] `include/llama.h` (load/lazy modes, abort callback, lazy grammar): https://raw.githubusercontent.com/ggml-org/llama.cpp/master/include/llama.h
- [S11] `ggml/CMakeLists.txt` (GGML_NATIVE_DEFAULT, INS_ENB, CPU_REPACK, CPU_ALL_VARIANTS, OPENMP, METAL_EMBED_LIBRARY): https://raw.githubusercontent.com/ggml-org/llama.cpp/master/ggml/CMakeLists.txt
- [S12] `ggml/src/CMakeLists.txt` (CPU variant list): https://raw.githubusercontent.com/ggml-org/llama.cpp/master/ggml/src/CMakeLists.txt
- [S13] Build docs: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/build.md
- [S14] LLGuidance in llama.cpp: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/llguidance.md
- [S15] Function calling: https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/function-calling.md
- [S16] llama-server README (flags, sleeping on idle, tools, MCP): https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/README.md ; PR #18228 https://github.com/ggml-org/llama.cpp/pull/18228 ; PR #15293 https://github.com/ggml-org/llama.cpp/pull/15293
- [S17] Release b13304 assets: https://github.com/ggml-org/llama.cpp/releases/expanded_assets/b13304
- [S18] Hybrid-model prompt reprocessing issue: https://github.com/ggml-org/llama.cpp/issues/22384
- [S19] Apple Silicon benchmarks (LLaMA 7B Q4_0, 3.56 GiB): https://github.com/ggml-org/llama.cpp/discussions/4167
- [S20] CPU quant-type benchmarks (mainline build 4384, LLaMA-3.1-8B): https://github.com/ikawrakow/ik_llama.cpp/discussions/164
- [S21] Legacy-laptop llama.cpp benchmarks (blocked; snippet only): https://www.mgroeber.de/benchmarking-llamacpp-on-legacy-hardware-2.html
- [S22] (reserved)
- [S23] mistral.rs README, Cargo.toml, loaders: https://github.com/EricLBuehler/mistral.rs ; https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/mistralrs-core/src/pipeline/loaders/normal_loaders.rs ; https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/mistralrs-core/src/pipeline/gguf.rs
- [S24] crates.io mistralrs: https://crates.io/crates/mistralrs
- [S25] candle: https://github.com/huggingface/candle ; https://raw.githubusercontent.com/huggingface/candle/main/candle-transformers/src/models/mod.rs ; https://raw.githubusercontent.com/huggingface/candle/main/candle-core/src/quantized/k_quants.rs
- [S26] burn: https://github.com/tracel-ai/burn ; burn-lm: https://burn.dev/blog/burn-lm-announcement
- [S27] ort: https://github.com/pykeio/ort ; https://crates.io/api/v1/crates/ort
- [S28] ONNX Runtime GenAI README: https://raw.githubusercontent.com/microsoft/onnxruntime-genai/main/README.md ; docs https://onnxruntime.ai/docs/genai/
- [S29] llguidance: https://github.com/guidance-ai/llguidance ; https://raw.githubusercontent.com/guidance-ai/llguidance/main/docs/syntax.md ; https://raw.githubusercontent.com/guidance-ai/llguidance/main/docs/json_schema.md ; crates.io https://crates.io/api/v1/crates/llguidance
- [S30] outlines-core: https://github.com/dottxt-ai/outlines-core
- [S31] xgrammar Rust bindings: https://crates.io/crates/xgrammar
- [S32] Tauri v2 sidecar docs (source): https://raw.githubusercontent.com/tauri-apps/tauri-docs/v2/src/content/docs/develop/sidecar.mdx
- [S33] Hugging Face model API and configs, e.g. https://huggingface.co/api/models/Qwen/Qwen3.5-2B , https://huggingface.co/Qwen/Qwen3.5-2B/resolve/main/config.json , https://huggingface.co/api/models/unsloth/Qwen3.5-2B-GGUF ; HEAD of https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/main/Qwen3.5-2B-Q4_0.gguf ; similarly for LiquidAI/LFM3-1.7B(-GGUF), LiquidAI/LFM2.5-1.2B-Instruct(-GGUF), google/gemma-4-E2B-it, unsloth/gemma-4-E2B-it-GGUF, ibm-granite/granite-4.0-h-micro(-GGUF), ibm-granite/granite-4.2-3b(-GGUF), HuggingFaceTB/SmolLM3-3B, ggml-org/SmolLM3-3B-GGUF, microsoft/Phi-4-mini-instruct, unsloth/Phi-4-mini-instruct-GGUF, Qwen/Qwen3-1.7B, unsloth/Qwen3-1.7B-GGUF, Qwen/Qwen3-4B-Instruct-2507, unsloth/Qwen3-4B-Instruct-2507-GGUF, Qwen/Qwen3.5-4B, unsloth/Qwen3.5-4B-GGUF
- [S34] LFM Open License v1.0 text: https://huggingface.co/LiquidAI/LFM3-1.7B/resolve/main/LICENSE ; Gemma 4 license link: https://ai.google.dev/gemma/docs/gemma_4_license ; Qwen3.5 license: https://huggingface.co/Qwen/Qwen3.5-2B/blob/main/LICENSE
- Repository (read only): `/home/user/ultra-note` files cited with line numbers in section 2.

---

## Fact-check

Independent check, 2026-12-15, written by a second agent. Nothing above this heading was changed.

**Method**
- The published crates `llama-cpp-2-0.1.161.crate` and `llama-cpp-sys-2-0.1.161.crate` were streamed from static.crates.io and inspected in memory (nothing written to disk). This was done because the research cites the GitHub `main` branch, not the pinned release.
- Sources also checked: crates.io API, raw.githubusercontent.com (llama.cpp master and commit 1579b02, llama-cpp-rs main, mistral.rs, candle, onnxruntime-genai, tauri-docs), the Hugging Face API, `config.json` and LICENSE files, and one HEAD request (headers only).
- github.com pages were read through WebFetch, which returns a summary rather than raw text.
- The repository was read only.
- Hosts that failed: ai.google.dev (DNS refused), www.mgroeber.de (not tried again; the research already reported it blocked), github.com via curl (403; WebFetch worked).
- No weights were downloaded. Nothing was built.

**Verdict counts (20 claims):** 14 confirmed (#19 and #20 with small corrections, and #19's Gemma 4 license text unverifiable), 1 refuted (#2), 4 corrected (#3, #9, #13, #16), 1 unverifiable (#11).

### Verdicts

| # | Claim (as stated in the research) | Verdict | Evidence / correction |
|---|---|---|---|
| 1 | `llama-cpp-2` 0.1.161 is the latest release: 2026-11-03, MIT OR Apache-2.0, about 2.36 M downloads; the `llama-cpp-sys-2` crate is 5.8 MB | **Confirmed** | crates.io API: max_version 0.1.161, created 2026-11-03, license "MIT OR Apache-2.0", downloads 2,358,165; sys crate_size 5,834,269 B [F1]. Note: GitHub `main` is already at **0.1.162** (unreleased) [F3]. |
| 2 | "It vendors llama.cpp `1579b02`, which already knows every candidate architecture … lfm3 …" (§0, §4, key finding 1) | **Refuted** | The published 0.1.161 sys crate ships `llama.cpp/src/llama-arch.cpp` (87,614 B, sha256 `3e3768da…`). It has 155 architecture names, including qwen3, qwen35, gemma3, gemma4, smollm3, granitehybrid, lfm2 and phi3, but **no `lfm3`**. It lists only `lfm2` and `lfm2moe` (crate lines 129-130). The same file at commit 1579b02 does have `{ LLM_ARCH_LFM3, "lfm3" }` at line 144 [F2]. So the crate does **not** vendor 1579b02; 1579b02 is newer than what 0.1.161 ships. **Consequence:** an LFM3 GGUF will not load with the pinned crates.io release. It needs a later release, because git dependencies are banned (`deny.toml:70,72`). Every other candidate architecture is present. |
| 3 | `build.rs` line citations: 449 / 578-599 / 614-650 / 700 / 1011-1018 | **Corrected** | These line numbers match the unreleased `main` build.rs (1,401 lines) [F3], not the pinned release. In the 0.1.161 crate build.rs (1,572 lines) the same code is at `LLAMA_STATIC_CRT` 501, GGML_NATIVE logic 795-816, the Rust-target-feature → GGML flag mapping 832-870, `static_crt` 917, OpenMP 1198-1202, and `dynamic-backends` → `GGML_BACKEND_DL` + `GGML_CPU_ALL_VARIANTS` 1222-1229 [F2]. The behaviour described is right; the evidence must cite the pinned crate. |
| 4 | Feature set: `default = ["openmp","android-shared-stdcxx","common"]`; `llguidance = ["dep:llguidance","dep:toktrie"]`; Metal on automatically on aarch64 macOS; `default-features = false` turns OpenMP off | **Confirmed** | 0.1.161 `Cargo.toml` lines 26, 55, 59-61 (target-specific `llama-cpp-sys-2` dependency with `"metal"`) [F4]. Sys build.rs 1198-1202: `GGML_OPENMP` is ON only `if cfg!(feature = "openmp")` [F2]. |
| 5 | Pure-Rust llguidance sampler; tool calls can be constrained from crates that `forbid(unsafe_code)` | **Confirmed** | `llguidance_sampler.rs` line 1: "//! Pure Rust llguidance sampler for constrained decoding." These are safe `pub fn`: `llguidance_build_tok_env` (line 33), `impl From<Matcher> for LlamaSampler` (175), `LlamaContext::decode` (context.rs:108) and `sampling.rs` `grammar` (365) [F4]. |
| 6 | Safe `state_seq_save_file`/`load_file`/`get`/`set`; only `set_state_data` and the `*_data_ext` functions are unsafe; no safe abort-callback wrapper | **Confirmed** (with one addition) | 0.1.161 session.rs: safe at 352, 401, 586 and 632; `pub unsafe fn` at 470 (`set_state_data`), 514 and 549 (`*_data_ext`), **and 460 (`copy_state_data`)**. The string "abort_callback" appears nowhere in the crate's Rust sources, although `llama_set_abort_callback` exists in the vendored `llama.h:1123` [F4][F2]. |
| 7 | Codebase facts: `forbid(unsafe_code)` lines, `lib.rs:18` deny, `platform/mod.rs:3` allow, `jobs.rs` catch_unwind / Channel sink / `PROGRESS_INTERVAL`, `state.rs` `lock_now` 657 / `cancel_all` 683 / `drop_volatile_state` 687, brief line 202 "no idle CPU", Settings has five sections (§2.4), `deny.toml` git ban (70, 72) and license allow-list (31), `release.yml` universal-apple-darwin + ubuntu-22.04, toolchain 1.97.0 / rust-version 1.89 / `panic = "unwind"`, `minimumSystemVersion` 12.0 + `hardenedRuntime`, no `externalBin`, plugin list | **Confirmed** | Every one was re-read at the cited file:line in `/home/user/ultra-note`. `catch_unwind` itself is at `jobs.rs:33` (the line-5 hit is the doc comment); `tauri.conf.json:95-97`. |
| 8 | A default x86 build needs AVX/AVX2/BMI2/FMA/F16C/SSE4.2 (SIGILL risk); `SOURCE_DATE_EPOCH` or cross-compiling turns `INS_ENB` off | **Confirmed** | The crate's vendored `ggml/CMakeLists.txt`: 105-109 (`if (CMAKE_CROSSCOMPILING OR DEFINED ENV{SOURCE_DATE_EPOCH})` → `GGML_NATIVE_DEFAULT OFF`), 141-144 (`if (GGML_NATIVE OR NOT GGML_NATIVE_DEFAULT) INS_ENB OFF else ON`), and 154-166 (SSE42, AVX, AVX2, BMI2, FMA, F16C all default `${INS_ENB}`). Sys build.rs 814-816 always defines `GGML_NATIVE OFF` unless `target-cpu=native` [F2]. |
| 9 | Q4_0 has the fastest CPU prefill (ik_llama #164 figures: 7950X 153.52/11.23 vs Q4_K_S 108.40/9.57 vs IQ4_XS 74.39/8.15; M2-Max 114.63/23.89, 43.30/17.55, 37.90/16.03; build 4384) | **Numbers confirmed; conclusion stale** | All twelve figures, the model (LLaMA-3.1-8B-Instruct) and the build ("14b699ec (4384)", Dec 23 2024) match [F5]. However, the **pinned crate's** ggml now also repacks **Q4_K** on AVX2 (`repack.cpp` crate lines 5006-5007: `GGML_TYPE_Q4_K` → `if (ggml_cpu_has_avx2())` → `q4_K_8x8_q8_K`), and master does the same [F2][F6]. The Dec-2024 gap between Q4_0 and Q4_K is therefore likely smaller today. Pick the quant by measurement on the reference laptop; do not assume Q4_0 wins. |
| 10 | Apple Silicon reference: LLaMA-7B Q4_0 = 3.56 GiB; M1 PP512 107.81 / TG 14.19 (7 GPU cores), 117.96 / 14.15 (8 cores); M2 145.91-179.57 / ~21.7; M3 (10 cores) 186.75 / 21.34 | **Confirmed** | Discussion #4167 table [F7]. These are Metal (GPU-offload) numbers. |
| 11 | Worst-case laptop reference: i7-8550U, LLaMA-7B Q4_0, 4 threads, pp512 13.40, tg128 5.64 | **Unverifiable** | Only a search-engine summary repeats the figures (13.40 ± 0.08, 5.64 ± 0.14; 8 threads pp512 16.29) and adds "16 GB RAM". The page host is still unreachable and the llama.cpp build is unknown [F8]. The whole worst-case speed model rests on this one unverified data point. |
| 12 | KV bytes/token at f16 and 32k totals (Qwen3.5-2B 12,288 B; LFM2.5-1.2B and LFM3-1.7B 12,288 B; Granite-4.0-H-micro 8,192 B; Qwen3-4B-2507 147,456 B; Phi-4-mini 131,072 B; Qwen3.5-2B ≈ 1.9 GB total; Qwen3-4B ≈ 7.5 GB) | **Confirmed** | From `config.json` [F9]:<br>• Qwen3.5-2B: 24 layers (18 `linear_attention` + 6 `full_attention`), `num_key_value_heads` 2, `head_dim` 256, vocab 248,320 (tied), `mtp_num_hidden_layers` 1 → 2×6×2×256×2 = 12,288. DeltaNet state 18×16×128×128×4 B = 18 MiB.<br>• LFM3-1.7B: 6 full + 5 sliding(256) + 13 conv, 4 KV heads × 128 → 12,288.<br>• LFM2.5-1.2B: 6 full, 8 KV heads × (2048/32 = 64) → 12,288.<br>• Granite-4.0-H-micro: 4 attention + 36 mamba, 8 KV × 64 → 8,192; mamba 36×64×64×128×4 B = 72 MiB.<br>• Qwen3-4B-2507: 36 × 8 × 128 → 147,456 → 4.5 GiB at 32k; 2.38 + 4.83 + 0.25 = 7.46 GB.<br>• Phi-4-mini: 32 layers, 8 KV, head 3072/24 = 128 → 131,072. |
| 13 | Prefill ~45-90 tok/s and decode ~12-18 tok/s for a 2B Q4 model on the worst-case laptop; 4k tokens take 45-90 s; 32k take 6-12 min | **Corrected** (long context is worse than stated) | The short-prompt arithmetic is internally consistent: 5.64 × 3.82 GB = 21.5 GB/s; 21.5 / 1.21 = 17.8 t/s; 1.37 B non-embedding params checked (MLP 24×3×2048×6144 = 906 M; gated full attention ≈ 14.7 M × 6 = 88 M; DeltaNet ≈ 21 M × 18 = 378 M); ratio 6.5/1.37 ≈ 4.7. It omits two long-context costs:<br>**(a) Attention FLOPs in prefill.** Per token at position p: 4 × 8 heads × 256 × p × 6 layers = 49,152·p FLOP. The average p over a 32k prompt is about 16.4k, giving about 0.81 GFLOP/token against about 2.74 GFLOP/token for weights (2 × 1.37 B). That makes 32k prefill about 1.3× slower: **≈ 7.7-15.5 min**, not 6-12. (For the LLaMA-7B pp512 reference this term is about 1%, so the ratio method holds only for short prompts.)<br>**(b) KV reads in decode.** At 32k the 0.40 GB f16 KV is read every token: 21.5 / (1.21 + 0.40) ≈ **13.3 t/s upper bound** at full context, not 17.8.<br>Both corrections strengthen the research's own conclusion (small turns plus Rust-side data tools). The base data point is still unverified (#11). |
| 14 | llguidance: about 50 µs per mask at a 128k vocabulary, p99 0.5 ms; "Unsupported schemas result in an error message—no keywords are silently ignored."; in llama.cpp "Errors are currently printed to `stderr`, and generation continues." | **Confirmed** | `docs/llguidance.md` lines 28, 38 and 53 [F10]. The same line 28 also gives "**p100 time is 20ms**", which the research omits. Size the per-token budget for the worst case too. |
| 15 | llama-server: web UI on by default; `--tools … exec_shell_command, write_file … do not enable in untrusted environments`; MCP children "run with the same privileges"; `--host` accepts `.sock`; `--api-key`; `--sleep-idle-seconds` unloads "the model and its associated memory (including the KV cache)"; `--ctx-checkpoints` default 32; `--poll` default 50 | **Confirmed** | server README lines 214, 207, 400, 194, 219, 2655, 167 and 44 [F11]. |
| 16 | Issue #22384: hybrid models re-processed the full prompt every turn (~15 s at 15K tokens); closed with "There is nothing to fix in `llama-server`" | **Corrected** (cause omitted) | Title: "server: fix context checkpoint restore for hybrid/recurrent models (DeltaNet/Mamba)". Opened and closed on 26 Apr 2026, about Qwen3.5-27B / Qwen3.6-27B. ggerganov said the fix was incorrect and that "There is nothing to fix in `llama-server`", and pointed users to enable **preserve_thinking**. In other words, the reprocessing was triggered by the chat template rewriting earlier turns (dropping reasoning), which breaks the shared prefix [F12; WebFetch summary]. The research's design (append-only prompts, state snapshots) is the right response, but the report should say the trigger is a **non-append-only template**, not a llama-server inability. Our own template and training format must never rewrite past turns. |
| 17 | Release b13304 assets: macos-arm64 16.8 MB, win-cpu-x64 26 MB, win-vulkan-x64 29.1 MB, ubuntu-x64 23.2 MB, ubuntu-vulkan-x64 27.5 MB, CUDA 200+ MB; no Intel-macOS build | **Confirmed** | Expanded assets list (39 entries): no macos-x64 asset and no asset named after llguidance [F13]. |
| 18 | HF download: 302 to `us.aws.cdn.hf.co/xet-bridge-us/…`, `x-linked-size: 1214873856`, `x-linked-etag` = SHA-256 `cd70221b…`, `accept-ranges: bytes`, `x-repo-commit`; GGUF sizes in §5.1 | **Confirmed** | HEAD today: 302, x-repo-commit `f6d5376be1edb4d416d56da11e5397a961aca8ae`, x-linked-etag `cd70221bebaee0503e0f6717e174250cd7825aa88438b3aabec9ad55731d9bb1` [F14]. Tree API sizes match §5.1 for Qwen3.5-2B (1173/1215/1281/2012 MB), LFM3-1.7B (QAD-Q4_0 1050, Q4_K_M 1100, Q8_0 1846), LFM2.5-1.2B (696/731/1246, QAD 696), gemma-4-E2B (2984/3041/3107/5048), granite-4.0-h-micro (1856/1943/3398) and Qwen3-4B-2507 (2271/2376/2497/4280) [F15]. |
| 19 | LFM license: "\"Threshold\" shall mean annual revenue of 10 million United States dollars ($10,000,000) or more." and "(a) The rights granted under this License for Commercial Use are conditioned upon You or Your Legal Entity not exceeding the Threshold." Card metadata: Qwen3.5-2B apache-2.0; gemma-4-E2B-it apache-2.0 with the gemma_4_license link | **Confirmed** (Gemma text unverifiable) | Verbatim in LFM3-1.7B LICENSE lines 33 and 53; line 55 adds "(b) Any Commercial Use of the Work or a Derivative Work by a Legal Entity that exceeds the Threshold is not licensed under this Agreement." LFM2.5-1.2B-Instruct LICENSE line 33 is identical [F16]. The HF API gives Qwen3.5-2B `apache-2.0` and gemma-4-E2B-it `apache-2.0` with `license_link` https://ai.google.dev/gemma/docs/gemma_4_license [F17]. The gemma repo has **no** LICENSE file ("Entry not found"), and ai.google.dev did not resolve from this session, so the Gemma 4 license text itself is **unverified**. |
| 20 | Alternatives: mistral.rs crates.io 0.8.1 vs master 0.10.0 with GGUF map entries; candle lacks quantized qwen3_5/gemma4/lfm3/granite-hybrid; ORT GenAI has no Rust API; burn 0.22.1 dated 2026-11-30 | **Confirmed** (two small corrections) | mistralrs 0.8.1 (2026-04-02; mistralrs-core is also 0.8.1) [F1]; master `Cargo.toml:40` is `version = "0.10.0"` [F18]. Correction: the `gguf.rs` entries (1750-1763) map to **`MultimodalLoaderType`** (`Gemma3`, `Gemma4`, `Lfm2Vl`, `Lfm3Vl`, `Qwen3_5`), i.e. vision pipelines, so text-only GGUF support for these is unverified. candle `models/mod.rs` has `quantized_gemma3`, `quantized_lfm2`, `quantized_phi3`, `quantized_qwen3` and non-quantized `gemma4`, `granitemoehybrid`, `lfm2`, with no `qwen3_5` or `lfm3` [F19]. ORT GenAI README line 20: API "Python, C#, C/C++, Java" [F20]. Correction: **burn 0.22.1 was released 2026-10-20**; 2026-11-30 is 0.23.0-pre.3 [F1]. |

The research's own **[unverified] item on repacked Q4_0 memory is now confirmed.** The crate's build.rs comment (lines 780-783) says `GGML_CPU_REPACK=OFF` "keeps Q4_0 weights in their original (mmap-friendly) layout instead of the runtime-repacked, anon-RAM one" [F2].

### Important things the research missed or got wrong

1. **NetGuard cannot carry a model download today.** This is a blocker for §9 as written.
   - `NetGuard::send` reads the whole response into a `Vec<u8>` (`read_capped`, `crates/emp-integrations/src/netguard/mod.rs:618-643`).
   - Every cap is clamped to `MAX_BODY_CAP = 50 * 1024 * 1024` (`netguard/connectors.rs:163,174`; "never above 50 MiB").
   - The default total timeout is 30 s (`netguard/mod.rs:93`), overridable per request (`request.rs:220-221`).
   - A 1.2 GB GGUF needs a new **streaming-to-file** NetGuard API that keeps the per-hop allowlist, offline mode and the network log, with a much larger size limit and a read-idle timeout instead of a total timeout. That changes SPEC §9.18 body caps, so it is a cross-team request.
2. **LFM3 is not loadable with the pinned crate** (verdict 2). If the base-model dimension picks LFM3, the runtime needs llama-cpp-2 ≥ 0.1.162 from crates.io (not yet published), because git dependencies are banned. LFM's $10M revenue threshold already argues against it.
3. **A no-AVX build avoids the crash but will not be usable.**
   - Q4_0 (and Q4_K) runtime repack on x86 requires AVX2: crate `repack.cpp:4974-4975`, `if (ggml_cpu_has_avx2() || …)` [F2]. The baseline variant therefore gets neither the repacked kernels nor AVX.
   - The only AVX-only data point is an unverified snippet: i7-2640M, about 2 t/s pp512 on 7B [F8]. Scaled ×4.7, that is about 9 t/s prefill for a 2B model, so a 300-token turn takes about 30 s and a 2k-token prefix about 3.5 min.
   - Recommendation: make AVX2 (or a measured prefill rate) an **eligibility gate**, with honest copy, instead of quietly shipping a slow baseline. Keep the baseline build only so the app never SIGILLs.
   - Today's cheapest x86 laptops (Intel N100, Alder Lake-N) have AVX2 (TechPowerUp) [F21]. That older Gemini Lake Celeron/Pentium Silver chips lack AVX was **not** confirmed from an authoritative source in this session.
4. **The §7.4 mmap reasoning conflicts with the Q4_0 recommendation.** With repack ON (the default, recommended for speed), most weights live in **anonymous** RAM, not in evictable file-backed pages (crate build.rs:780-783). Under memory pressure on 8 GB they are swapped or compressed, not dropped.
   - Options: accept it (about 1.2 GB anonymous RSS while loaded; the idle-unload policy limits the exposure), or build with `GGML_CPU_REPACK=OFF` through the build script's `GGML_*` environment passthrough (build.rs:788-793) and accept slower prefill.
   - The same passthrough, or `SOURCE_DATE_EPOCH`, is a simple way to produce the baseline x86 variant; this was not built or tested here.
5. **Long-context costs are understated** (verdict 13): 32k prefill takes ≈ 7.7-15.5 min, and decode at 32k is ≤ 13.3 t/s. The RAM-tier default of `n_ctx` 16k on 8 GB machines (§7.5) is reasonable for memory, but filling it would take about 3-6 min on the worst-case laptop. The UI should show that context is a budget, not a promise.
6. **llguidance p100 = 20 ms** (verdict 14). That is rare, but it is a worst case per token to include in latency budgets and tests.
7. **The quant choice rests on stale kernel data** (verdict 9). The Q4_0 vs Q4_K_M decision must come from the shipped runtime on the reference laptop, together with the tool-call evaluation; the Dec-2024 table should not decide it.
8. **#22384 lesson** (verdict 16): the training chat format and the inference template must be strictly append-only. For example, never strip earlier reasoning or tool results in the template; compaction is an explicit, rare event. Otherwise the prefix cache and snapshot design silently degrades into full re-prefill every turn.
9. **Hardware-target ambiguity.** Context copied in from the coordinator session (author not established, not an instruction) contains a line saying the default should be "like 6 gb vram or laptops". The research and this task assume a CPU-only worst case. The main session should confirm the target with the owner. If a 6 GB discrete GPU is a default target, excluding GPU backends from v1 deserves another look:
   - Vulkan builds are 27.5-29.1 MB in b13304, against 200+ MB for CUDA [F13].
   - On a 6 GB GPU, a 2B Q4 model plus 32k hybrid KV (about 1.9 GB) fits entirely in VRAM, and prefill would no longer be the binding constraint.
10. **Line-number hygiene.** Cite the pinned crate contents (as streamed here), not `main`, for everything the plan depends on. `main` is already 0.1.162 and its build.rs differs by about 170 lines.

### Fact-check sources

- [F1] crates.io API: https://crates.io/api/v1/crates/llama-cpp-2 , https://crates.io/api/v1/crates/llama-cpp-sys-2 , https://crates.io/api/v1/crates/mistralrs , https://crates.io/api/v1/crates/mistralrs-core , https://crates.io/api/v1/crates/llguidance , https://crates.io/api/v1/crates/toktrie , https://crates.io/api/v1/crates/candle-core , https://crates.io/api/v1/crates/burn/versions , https://crates.io/api/v1/crates/ort , https://crates.io/api/v1/crates/minijinja (Apache-2.0, which resolves the research's open license item), https://crates.io/api/v1/crates/outlines-core , https://crates.io/api/v1/crates/xgrammar
- [F2] Published crate, streamed and inspected (not saved): https://static.crates.io/crates/llama-cpp-sys-2/llama-cpp-sys-2-0.1.161.crate. Files inspected: `llama.cpp/src/llama-arch.cpp`, `llama.cpp/ggml/CMakeLists.txt`, `llama.cpp/ggml/src/ggml-cpu/repack.cpp`, `llama.cpp/include/llama.h`, `build.rs`, `Cargo.toml`, `.cargo_vcs_info.json` (llama-cpp-rs sha1 `e7af607ebd5ec2932709ef918c17cca2f9b0fce4`). Compared with https://raw.githubusercontent.com/ggml-org/llama.cpp/1579b02545274244eb159d204218d8dfab37baf0/src/llama-arch.cpp and https://raw.githubusercontent.com/ggml-org/llama.cpp/master/src/llama-arch.cpp
- [F3] https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-sys-2/build.rs , https://raw.githubusercontent.com/utilityai/llama-cpp-rs/main/llama-cpp-2/Cargo.toml (version 0.1.162)
- [F4] https://static.crates.io/crates/llama-cpp-2/llama-cpp-2-0.1.161.crate (streamed): `Cargo.toml` (cross-checked with https://raw.githubusercontent.com/utilityai/llama-cpp-rs/e7af607ebd5ec2932709ef918c17cca2f9b0fce4/llama-cpp-2/Cargo.toml), `src/llguidance_sampler.rs`, `src/context/session.rs`, `src/context.rs`, `src/sampling.rs`, `src/model.rs`
- [F5] https://github.com/ikawrakow/ik_llama.cpp/discussions/164 (via WebFetch)
- [F6] https://raw.githubusercontent.com/ggml-org/llama.cpp/master/ggml/src/ggml-cpu/repack.cpp
- [F7] https://github.com/ggml-org/llama.cpp/discussions/4167 (via WebFetch)
- [F8] WebSearch summary of https://www.mgroeber.de/benchmarking-llamacpp-on-legacy-hardware-2.html (page itself not reachable)
- [F9] https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/config.json , https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507/raw/main/config.json , https://huggingface.co/microsoft/Phi-4-mini-instruct/raw/main/config.json , https://huggingface.co/LiquidAI/LFM3-1.7B/raw/main/config.json , https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/raw/main/config.json , https://huggingface.co/ibm-granite/granite-4.0-h-micro/raw/main/config.json
- [F10] https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/llguidance.md
- [F11] https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/README.md
- [F12] https://github.com/ggml-org/llama.cpp/issues/22384 (via WebFetch, summarised)
- [F13] https://github.com/ggml-org/llama.cpp/releases/expanded_assets/b13304 (via WebFetch)
- [F14] HEAD https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/main/Qwen3.5-2B-Q4_0.gguf (headers only)
- [F15] https://huggingface.co/api/models/<repo>/tree/main for unsloth/Qwen3.5-2B-GGUF, LiquidAI/LFM3-1.7B-GGUF, LiquidAI/LFM2.5-1.2B-Instruct-GGUF, unsloth/gemma-4-E2B-it-GGUF, ibm-granite/granite-4.0-h-micro-GGUF, unsloth/Qwen3-4B-Instruct-2507-GGUF
- [F16] https://huggingface.co/LiquidAI/LFM3-1.7B/resolve/main/LICENSE , https://huggingface.co/LiquidAI/LFM2.5-1.2B-Instruct/resolve/main/LICENSE
- [F17] https://huggingface.co/api/models/Qwen/Qwen3.5-2B , https://huggingface.co/api/models/google/gemma-4-E2B-it (plus the other candidates' API records); https://huggingface.co/google/gemma-4-E2B-it/resolve/main/LICENSE → "Entry not found"
- [F18] https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/Cargo.toml , https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/mistralrs-core/src/pipeline/gguf.rs
- [F19] https://raw.githubusercontent.com/huggingface/candle/main/candle-transformers/src/models/mod.rs
- [F20] https://raw.githubusercontent.com/microsoft/onnxruntime-genai/main/README.md
- [F21] WebSearch: https://TECHPOWERUP.COM/cpu-specs/processor-n100.c3007 (N100 AVX/AVX2, no AVX-512); https://www.intel.com/content/www/us/en/products/sku/231803/specifications.html (no instruction-set section returned)
- [F22] Tauri sidecar naming ("a binary with the same name and a `-$TARGET_TRIPLE` suffix must exist"): https://raw.githubusercontent.com/tauri-apps/tauri-docs/v2/src/content/docs/develop/sidecar.mdx line 34. Universal-binary naming is still unverified.
- Repository (read only): `crates/emp-integrations/src/netguard/{mod.rs,connectors.rs,request.rs}`, `src-tauri/src/{jobs.rs,state.rs,lib.rs,main.rs,platform/mod.rs}`, `src-tauri/{Cargo.toml,tauri.conf.json}`, `deny.toml`, `Cargo.toml`, `rust-toolchain.toml`, `.github/workflows/release.yml`, `docs/design/ULTRANOTE-1.0.md`.
