# Review: INTELLIGENCE-PLAN.md, latency / memory / disk / battery lens

Reviewer lens: on-device inference performance on the stated targets (6 GB VRAM GPU; 4-core CPU-only laptop with 8-16 GB;
Apple Silicon 8 GB), with the app itself running. Date 2026-12-15. Document reviewed read-only.

## Verdict

The architecture is the right one for weak hardware. Rust computes; the model emits a short program; answers are shown
Rust-first; prefix state is snapshotted; budgets are counted in tokens; the 2B serves CPU laptops and the 4B serves GPUs.
The performance arithmetic built on top of it does not hold together, though.

- **§6.2 latency table.** It mixes the digests' corrected per-token speeds with latencies derived from the pre-correction
  speeds (TR row 28 says so itself). Some rows count prefill only but are labelled as full turns.
- **Decode, not prefill, dominates on T0.** With a cached prefix and short tails, decode is the larger cost on the
  bandwidth-starved T0 laptop, and the plan sets no output-token caps. The lead T0 file (the 1.42 GB "mix") would fail
  the eval track's own decode floor (≥ 8 tok/s on R1, a single-channel laptop).
- **6 GB fit table.** It compares display-inclusive and model-only figures against one budget, and uses unsloth file
  sizes for our own stock-quantised files.
- **Unbudgeted costs.** Resident memory (the 248k-vocabulary logits reservation, embedder, snapshots, inline sibling),
  cold-load time, cancel latency, thread contention with the UI, and dGPU idle power are all left out.
- **What the owner is not told.** Recomputed with consistent inputs, the plan's own numbers predict that on the cheapest
  laptops the owner asked for, none of the model-backed surfaces meets its latency gate. K1 is the expected G0 outcome
  there, not a contingency. The T2 tier also depends on a Vulkan kernel absent from the pinned crate, through an owner
  decision §0 does not list.

None of this needs a new architecture. It needs one consistent latency/memory model per tier, explicit runtime knobs
(threads, n_ubatch, n_ctx, idle unload, co-residency) and an honest per-surface routing table for the weakest machine.

## Keep (right, and must survive revision)

1. "Rust reads the data, the model reads summaries" with the Rust-first answer card (FR D24). This is the only design
   under which T0 is viable at all.
2. Two sizes of one family by hardware (2B for CPU/8 GB, 4B for 6 GB GPUs). The 4B is kept off CPU laptops by G17 and the
   corrected prefill (§2.2).
3. Hybrid Gated-DeltaNet base. KV of 12,288 B/token (2B) and 32,768 B/token (4B) makes 16-32k context cheap in RAM/VRAM;
   the arithmetic (192 MiB at 16k, 384 MiB at 32k, 1 GiB for the 4B at 32k) checks out.
4. Prefix-state snapshot computed in the post-download setup job, append-only template, no context shift, compaction with
   Rust one-line digests (35-70 s rebuild on T0 is correctly computed: 2.2k tokens at 31-63 tok/s).
5. x86 format chosen by kernel path (Q5_K/Q6_K have no x86 GEMM path), the AVX2 gate with no no-AVX build, and CI binary
   inspection for silent SSE2 builds.
6. No runtime LoRA (an adapter switch re-reads the prompt: 11-32 s on CPU); one merged file per tier, gated by SHA-256.
7. Thinking off by default; 32k prompts are never interactive; long work is a job with an ETA; background jobs pause on
   battery and never run while a user request waits.
8. KV f16 by default, q8_0 only for the 4B at ≥ 64k, no 4-bit KV without passing evals.
9. Measure before spend: G0 on reference machines including an iGPU, the K1 and K5 kill criteria, G17 on T0 for every
   model or runtime update, and a full re-run on every `llama-cpp-2` bump.
10. The candour already present: the T0 column rests on one unverified CPU snippet (±2×), and on-Enter features on T0
   default to off.
11. On Enter or click only, never per keystroke; prose ghost text deferred.
12. Vectors: 256-d int8 brute force (31 MB per 120k chunks, 2-5 ms), sealed in the vault.

## Issues

| # | Section | Severity | Problem | Fix |
|---|---|---|---|---|
| 1 | §0, §2.3, §6.1-6.2 | **blocker** | The owner summary sells the 2B as the model "for ordinary laptops without a GPU" (the owner's explicit "or laptops" default). Recomputed with the plan's own corrected speeds (appendix A-B), it misses its own gates there. On R1 (FT's reference: 4-core, 8 GB, **single-channel**), the minimal Rust-first data card takes 5.7-10 s against the ≤ 5 s p90 gate. On-Enter filter/formula takes 4-14 s against 300-800 ms; a full tool turn 9-53 s; a change set of ≤ 8 calls 1.3-7 min. So K1 is the expected G0 result on cheap laptops, not a contingency. The plan also has no per-surface routing table for T0, so "what the router does on the weakest machine" is undefined. | Say plainly in §0 that on single-channel 4-core laptops the expected outcome is deterministic features plus related notes and at most a background categoriser, with model-backed interactive features only on faster CPUs, iGPU, Apple or GPU. Split T0 by **measured** pp/tg, not by RAM: T0a (tg ≥ 8, pp ≥ 30 at physical−1 threads) and T0b (below that: no generator offered, or offered with honest "slow" copy). Add a T0 per-surface table. **Filter and formula:** deterministic, with an explicit "Try with AI" action showing progress, or off. **Data question:** Rust-first card with a realistic p90 (≈ 8 s) and a progress bar; narration off by default. **Categories:** background job with ETA (≈ 22-49 s per batch of 30). **Change sets:** off on T0. Ask the owner to set the acceptable on-Enter latency for T0 instead of borrowing 300-800 ms. |
| 2 | §6.2 table, §2.6 | major | The table mixes bases. The on-Enter cells (2.1-3.4 s CPU, 0.96 s M1, 0.32 s GPU) are TR row 28, which TR marks "before the prefill correction" and which assumed 45-90 / 12-18 tok/s CPU and about 100 tok/s GPU decode. "Full tool turn with narration 6-29 s" is FR's **prefill-only** figure (400/63 to 900/31 s). "Data question 3-6 s" uses the uncorrected 12-17 tok/s decode. The T1 decode cell quotes the **4B** on MLX although T1 runs the 2B on Metal. T2 "≤ 55 tok/s" is for the 3.03 GB Q4_K_M, but T2 ships Q5_K_M. §2.6 says 30-120 tokens take 1.8-10 s on T0; with the plan's own ≤ 13.3 / 6.9 tok/s that is 2.3-17 s. Recomputed (appendix B-D): T0 on-Enter 2.7-14 s; T1 on-Enter 0.8-2.1 s; T2 on-Enter 0.54-1.16 s; T0 narration +14-35 s; 500 thinking tokens 38-70 s on T0 and 10-13 s on T2. | Rebuild §6.2 from one formula per row: t = [cold load] + tail/pp + out/tg (+ snapshot restore). State per row the tail tokens (including the surface context: schema, selection), output tokens, thread count, RAM channels and quant file. Show ranges, not points (0.96 s / 0.32 s). Add a T3 column (#11) and a cold-start row (#7). Mark T2 as CUDA-derived (#5). |
| 3 | §2.5, §4.3, §6, §7 | major | "Prefill dominates CPU latency" is wrong for the plan's own design. With a cached prefix and a 40-100-token tail, decoding a 40-token call on single-channel R1 takes 4.9-5.8 s, against 0.6-3.2 s of prefill. Bandwidth-bound single-channel decode (FR: 6.9 tok/s at 1.568 GB means about 10.8 GB/s) gives Q4_0 1.215 GB about 8.2-8.9, Q4_K_M 1.281 GB about 7.9-8.4, and the lead "mix" 1.42 GB about 7.1-7.6 tok/s. The mix therefore **fails FT's G17 floor (decode ≥ 8 tok/s on R1)**. The plan also keeps the verbose `qwen3_coder` XML format (`<tool_call><function=…><parameter=…>`, an estimated 10-12 tag tokens per parameter), so the §7 example `compare_periods` is closer to 80-110 tokens than 40. It sets no per-surface output cap at inference: the RL caps are 1,024/4,096, and DR's inline cap is ≤ 150. | Choose the T0 file by **end-to-end** latency on both dual- and single-channel R1, with decode ≥ 8 tok/s as a hard part of the format gate (on this arithmetic it favours Q4_0/Q4_K_M over the mix). Count real call lengths with the shipped tokenizer at G0. Set per-surface output caps (for example ≤ 24-40 tokens for filter, formula and data calls). Adopt the compact surface syntax for inline surfaces (NM R17), enforced by grammar and trained in exactly that format; keep XML for multi-step agent turns only if measured affordable. |
| 4 | §2.4 (6 GB layout table) | major | Mixed accounting. The stated budget is model-only, 5-5.5 GB. The AR figures it cites (5.22-5.47, 6.09) **include a 0.8 GB display reserve** (AR A9: 2.741 + 1.208 KV + 0.1 states + ≈ 0.6 compute + 0.8 = 5.45), while the BM figure (4.48 GiB) is model-only and based on the unsloth file. Our own files will be stock-quantised: about +9-11%, giving 4B Q5_K_M ≈ 3.43 GB (estimate). AR's own recomputation shows Q5_K_M with two sequences at 5.62-5.87 GB against a 6.0 GB total, which **fits**, yet the plan says "no" and builds the one-sequence decision on it. Real margins are 0.05-0.56 GB. Flash attention is stated only for one row, but without FA the attention-score scratch at 32k × 512 is on the order of 1 GB (my estimate), which would not fit. n_ctx 32k is allocated against a 24k working budget (wasting 268 MB). Desktop cards driving 1440p/4K displays can use more than 0.8 GB, and Windows can silently spill VRAM to system RAM rather than fail (judgement). | Use one basis (total VRAM, including the display) and stock sizes. Make FA mandatory on T2, or fall back to a smaller n_ctx. Set n_ctx to the working budget plus headroom (24k), and n_ubatch to 256 (AR: −0.25 GB). Read the free VRAM budget (VK_EXT_memory_budget) at load and choose 32k/24k/16k or Q4_K_M from it. Detect spill by checking tg right after load against the self-test. Redo the one-vs-two-sequence decision on corrected numbers (it matters for #13). |
| 5 | §0 decisions, §6.2 T2 column, §13.1 | major | T2 (the owner's first default, 6 GB VRAM) runs Qwen3.5 on Vulkan. FM: GDN kernels "exist for CPU, CUDA, HIP, Metal and SYCL", and the Vulkan chunked GDN (#30207, 2026-11-20) is **not** in the pinned `llama-cpp-2` 0.1.161, and git dependencies are banned. Without it the GDN ops presumably fall back to the CPU (my inference), and the T2 figures (1,570-3,141 tok/s, ≤ 55 tok/s) do not apply. Those figures are also derived from one CUDA data point (RTX 4050 Laptop 7B pp512 1,725.85, FR) and are unmeasured on Vulkan. The needed owner decision (FM O8: wait for a crates.io release, a narrow git exception, or no Vulkan) is missing from §0's "Decisions needed from you now". | Add O8 to §0 with its consequence ("without it, 6 GB GPUs get the CPU experience"). Label every T2 latency "CUDA-derived; conditional on #30207 in the shipped crate". Make G0 run Vulkan on the crate actually pinned. Define the T2 fallback explicitly (T0a/T0b routing). |
| 6 | §2.4 memory, §3 G17 | major | The resident set is never added up. Missing items: the 248k-vocabulary logits reservation (≈ 0.51 GB per context at n_ubatch 512, AR A10; ≈ 0.13 GB at 128); the embedder (0.1-0.31 GB, FR D35/D39) plus vectors (31 MB); per-turn snapshots (2B 24-60 MB each; the 4B at T2's 24k budget ≈ 0.85 GB each, 24,576 × 32,768 B plus state); and the optional 0.8B sibling (0.53 GB plus its own compute buffer). T0 sums (appendix F): 2B alone 2.2-2.4 GB at ubatch 512; with the embedder 2.3-2.8 GB; with the sibling 3.0-3.9 GB. G17 is ≤ 2.5 GB and the critic's R40 is ≤ 2.2 GB. T1 at 32k with Q6_K is 2.3-2.65 GB. | Add an itemised RSS/VRAM table per tier. Use n_ubatch 128 on T0/T1 (−0.38 GB; also bounds cancel latency, #8). Never keep the sibling and the 2B co-resident; unload the embedder while generating. Use partial (recurrent-only) checkpoints with `seq_rm` on the attention KV instead of full-state snapshots, capped at 2 per conversation (pinned-crate support unverified). Set T1 n_ctx to 16k (the working budget is 12k; saves 0.19 GB). |
| 7 | §6.2, §3 G17, §2.6 | major | Cold start is unbudgeted. The plan states no idle-unload timeout (FR D6: 5 min) and drops FT/FR's "load ≤ 6 s" gate. Its first-feedback gates do not say warm or cold. On-Enter features are used sporadically, minutes apart, so with a 5-minute unload most requests are **cold**: spawn, mmap plus re-pack of about 1.2 GB anonymous weights, prefix restore, then the request. A cold T0 request is therefore roughly 6-16 s before any of #1's numbers. The sidecar is killed on vault lock, so the first request after unlock is always cold. The first open of a fresh 1.3-3.5 GB file may also be slowed by antivirus scanning (judgement). | Define warm and cold gates separately, and restore "load ≤ 6 s" on R1. Choose the unload policy by a measured trade-off: keep the model resident while the surface that uses it is open and unload on leaving it, rather than a fixed timer, because 1.2-2.4 GB of anonymous memory on 8 GB is the other side of the trade. Show "waking up" and a Prefill{done,total} bar (FR D26). Measure the first load after download separately. |
| 8 | §6.3 cancel, K5, §3 performance rows | major | Cancel and contention. On T0, prefill cancels at ubatch granularity: 0.7-4.1 s at ubatch 64-128 (FR) and roughly 8-16 s at 512. "Hard kill after about 1 s" therefore means most T0 cancels kill the sidecar, and the next request pays a cold load (#7). The plan sets no thread or priority policy. FR D7 (physical−1 threads while focused) costs about 25% of prefill, which is not applied to the table: 31-63 becomes about 23-47 tok/s. K5 blocks on any brief §5 regression "while generating". A saturated 4-core plus saturated memory bandwidth during decode puts warm query ≤ 25 ms, scroll window ≤ 8 ms and the critic's keystroke p99 +5 ms at real risk, and the 1.0 margins were already thin (from memory). | Use n_ubatch 32-64 for interactive prefill on T0, or get the safe abort-callback wrapper upstream before T0 ships. Use physical−1 threads, below-normal OS priority, and yield on input events. Apply the 25% to §6.2. Add keystroke p99 and the §5 targets measured **during generation on R1** to G17 explicitly. |
| 9 | §6.2 energy row, §3 G17 | major | Battery on 6 GB GPU laptops is not covered (judgement, unmeasured). Weights and KV resident in dGPU VRAM keep a hybrid-graphics laptop's dGPU out of its power-off state, which costs several watts while the app is "idle". "Zero idle CPU" does not catch this. NM also lists dGPU wake latency as unknown, and the ≤ 1 s T2 gate ignores it. The 1 W ambient row is moot for a release with no ambient features. | On idle unload on GPU tiers, exit the Vulkan sidecar rather than only freeing the weights, and use a shorter timeout on battery. Add "idle platform power with AI loaded minus unloaded" and "dGPU wake to first token" to G17 on the T2 reference laptop. |
| 10 | §2.3 tier map | major | There is no iGPU tier. The owner's default is "an ordinary laptop (CPU/**integrated GPU**, incl. Apple Silicon)" (user memory note), and FR D13 and base-models-2026 name iGPU Vulkan as the first laptop mitigation. Vulkan on a modern iGPU could lift T0 prefill several-fold (judgement) and is the most likely way to rescue the cheap-laptop experience in #1. | Add a T0-iGPU arm to G0 and to the tier map, with the same RAM budget as T0 because memory is shared. It is conditional on the same Vulkan GDN kernel (#5). |
| 11 | §2.3 T3 | major | T3 is keyed on RAM ("16 GB+ Mac"), so base M1/M2 16 GB machines (about 54 GB/s effective) get the 4B at Q6_K/Q8_0. Q8_0 (4.48 GB) decodes at about 12 tok/s, slower than T0's 13.3. Prefill is about 98-215 tok/s (108-118 × 1.82 × 0.5-1.0), slower than T1's 253-554 with the 2B. Yet T3 has the largest budgets: a 4,000-token tool result takes 19-41 s. §6.2 has no T3 column. | Tier by measured pp/tg, not RAM. Base-chip 16 GB Macs get the 2B, or the 4B at Q4/Q5 with T1-sized budgets. Add a T3 column with the same formula. |
| 12 | §2.3 tier assignment, §0 consent | major | "A first-load micro-benchmark (2-3 s) assigns the tier" runs **after** a 1.3-3.5 GB download. A single-channel, 2-core or thermally limited machine finds out it is too slow only after the user consented and downloaded, which is the trust failure the critic track warns about. | Run a model-free probe before download: core count, AVX2, a 1 s memory-bandwidth test to predict tg within about 20%, a compute probe for pp, and the Vulkan device and VRAM budget. The consent card then states the expected speed class and which features will work. The post-load benchmark only confirms. |
| 13 | §6.1 L2, §2.4 decision | major | L2 voting (k ≤ 3-4; "stop when two agree") is the plan's main abstention lever and an input to certified confidence, but its cost is not budgeted. With T2 fixed to one sequence, candidates are sequential: +1-2 extra decodes is 1.0-3.1 s on T2 and 2.3-5.2 s on T1, which breaks the ≤ 1 s gates. The memory table conflates "two full 32k contexts" with "k short candidates sharing one prefix". | Implement voting as n_seq_max = k with unified KV and `seq_cp` of the shared prefix: the extra cost is about k × recurrent state (18-48 MiB) plus k × output tokens, batch-decoded at close to single-stream time on GPU and Metal. Budget its latency per tier, or run L2 only where the user already waits on a preview. |
| 14 | §2.2 vs §3 G17 vs FT | major | G17 has three different definitions. §2.2 says "RSS ≤ 2.5 GB, decode ≥ 8 tok/s". §3 says "first visible feedback ≤ 5 s p90 T0; ≤ 1 s M1/T2". FT says "load ≤ 6 s; TTFT ≤ 3 s at 2k tokens with cached prefix; decode ≥ 8; RSS ≤ 2.5 GB; §5 targets with AI generating". The ≤ 1 s gate is infeasible by decode arithmetic for a 40-token call: 40 tokens at about 31-35 tok/s on M1 is 1.15-1.3 s, and at about 39-48 tok/s on T2 is 0.8-1.0 s, before prefill. | Publish one G17 table per tier with every sub-gate: cold load; warm time-to-first-visible-progress; warm time-to-result at stated tail and output sizes; decode floor; RSS/VRAM; idle CPU and power; keystroke p99; §5 targets while generating. Make "≤ 1 s" apply to first visible progress (the Prefill bar or first chip), or cap outputs at ≤ 25 tokens. |
| 15 | §2.3 last row, §0 sizes | minor | "< 6 GB free disk margin" has no source. FR says free ≥ model + 1 GB, and D42 keeps the old file until the new one verifies. T0 first install needs only about 2.3-2.4 GB, but a T2 update needs about 3.43 × 2 + 1 ≈ 7.9 GB and a T3 Q8_0 update about 10 GB. The §0 sizes omit the embedder (47-310 MB), prefix states (42-173 MiB per key), sidecar variants (about 8-30 MB each) and T3's 4.48 GB Q8_0. | Add a per-tier disk table (first install, steady state, during update) and gate the update download on 2 × file + 1 GB. |
| 16 | §1.2 | minor | "About 1/13 of the weight memory" uses "about 1 GB" for the 2B. The shipped files are 1.28-1.65 GB, so 13.7 GB / 1.28-1.575 GB gives about 1/9-1/11. | Compute the ratio on the shipped file and say "about a tenth". |
| 17 | §2.1 Alternative B | minor | "One 4B everywhere if 4B prefill ≥ 60 tok/s on T0" ignores decode. 21.5 GB/s divided by 2.74-3.03 GB is ≤ 7.1-7.8 tok/s before KV reads, below G17's 8 tok/s, whatever the prefill. | Add decode ≥ 8 to the switch rule, which makes it infeasible on R1-class machines, or drop the alternative. |
| 18 | §7, §2.6 setup and index jobs | minor | Background costs on T0 are not scheduled. The prefix setup job takes 22-81 s per key at full CPU, multiplied by the number of per-surface tool packs, and is re-run on every model or crate bump. The embedder index takes 25-40 min (EmbeddingGemma-2) or 7-11 min (granite-small) per 1M tokens. Loading and incrementally rebuilding sealed vectors near unlock would hit unlock→Home, already 1,580/1,500 ms (from memory). | Run all setup and re-snapshot jobs at low priority, on AC power, after Home is interactive, with progress shown. Load vectors lazily on the first related-notes request. State how many prefix keys exist. |
| 19 | §6.2, G0 | minor | Every speed is a burst figure (pp512/tg128). Thin and fanless laptops throttle under 30-60 s loads (FR open question 6), which is exactly the T0 tool-turn and categorisation regime. | G0 should record the third consecutive request and a 10-minute categorisation job, and the tables should use sustained numbers. |
| 20 | §6.2 energy row, §6.1 power state | minor | The "1 W ≈ 50 suggestions/h" figure assumes 1-3 s per call. At the corrected T0 on-Enter of 3-8 s at 25-35 W, it is about 13-48 per hour. There is no power-state policy for interactive requests, although each T0 turn at full load is about 0.1-0.4 Wh. | Recompute the figure. Add a power-state row: on battery saver on T0, Rust-first card only, no narration, no L2. |
| 21 | §2.6 inline sibling | minor | By the plan's own scaling, Qwen3.5-0.8B (≈ 519M non-embedding versus 1,371M, so about 2.6× the 2B's prefill: 61-166 tok/s; decode 40-50 tok/s per NM) takes 0.8-4.3 s for an on-Enter call, so it will also miss 300-800 ms; only a 350M-class model plausibly fits. Training the sibling is in neither §4.1 nor §10. | Say so. Add a "sibling-only T0" arm to G0 (it may serve T0 better than a 2B that fails K1). Budget the sibling's fine-tune, or reclassify on-Enter AI on T0 as a 2-3 s action with visible progress. |

## Appendix: arithmetic

Inputs are digest values unless marked as mine ("est."). pp = prefill tok/s, tg = decode tok/s.

**A. T0 speeds.**
- Prefill: pp 31-63 at 4 threads (FR, corrected: 13.40 × 4.7 × 0.5-1.0). At physical−1 = 3 threads (FR D7, about
  −25%): 23-47.
- Decode, dual channel: tg ≤ 13.3 at 32k for Q4-class.
- Decode, single channel: about 10.8 GB/s effective (6.9 tok/s × 1.568 GB). Weights only: Q4_0 1.215 GB → 8.9; Q4_K_M
  1.281 → 8.4; mix 1.42 → 7.6. At 6k context with KV and state reads of about 0.09 GB/token: 8.2 / 7.9 / 7.1.

**B. T0 warm latencies (cached prefix).** Formula: t = tail/pp + out/tg. "Best" is 4 threads, dual channel; "worst" is
3 threads, single channel.

| Surface | Tail / output tokens | Best | Worst | Plan says |
|---|---|---|---|---|
| On-Enter filter or formula | tail 50-200 (schema cached or in tail), out 25-40 | 50/63 + 25/13.3 = 2.7 s (dual, 3 threads: 50/47 + 25/13.3 ≈ 2.9 s) | 200/23 + 40/7.1 = 14.3 s; single channel at its best ≈ 4.1 s | 2.1-3.4 s |
| Data card (D24) | tail 40-100, out 40 | 40/63 + 40/13.3 = 3.6 s | 100/23 + 40/7.1 = 10.0 s; single channel at its best ≈ 5.7 s (already > 5 s). With a 300-token schema in the tail: up to 16-23 s | 3-6 s |
| Narration | +600 prompt tokens, about 60 out | 600/63 + 60/13.3 = 14 s | 600/23 + 60/7.1 = 35 s | +7-19 s |
| Full tool turn | tail 400-900, out 40-100 | 9.4 s | 900/23 + 100/7.1 = 53 s | 6-29 s (prefill only) |
| Change set, ≤ 8 calls | — | 1.3 min | 7 min | not stated |
| Categories, batch of 30 | tail about 550, out about 180 (est.) | 22 s | 49 s | not stated |
| 500 thinking tokens | out 500 | 500/13.3 = 38 s | 500/7.1 = 70 s | 30-40 s |

**C. T1 (M1 8 GB, 2B Q5_K_M/Q6_K, about 1.57-1.65 GB).**
- Effective bandwidth 14.19 × 3.82 ≈ 54 GB/s, so tg ≈ 31-35 including KV at 12k (est.). pp 253-554.
- On-Enter: 0.09-0.79 + 0.71-1.29 = 0.8-2.1 s (plan: 0.96 s).
- Data card: 1.2-2.9 s (plan: ≤ 1 s target).
- Prefill of a 1,500-token tool result: 2.7-5.9 s.

**D. T2 (RTX 4050 Laptop class, 4B Q5_K_M stock ≈ 3.43 GB est.).**
- Effective bandwidth 43.72 × 3.82 ≈ 167 GB/s, so tg ≈ 48 at short context and ≈ 39 at 24k (3.43 + 0.79 + 0.05 GB read
  per token).
- pp 1,570-3,141 (CUDA-derived, not Vulkan).
- On-Enter: 0.02-0.13 + 0.52-1.03 = 0.54-1.16 s (plan: 0.32 s).
- 500 thinking tokens: 10.4-12.8 s (plan: 8-10 s).
- Each extra sequential L2 candidate: +0.5-1.0 s.

**E. T3 on a base M1 16 GB (4B).**
- tg: Q8_0 4.48 GB → about 11.7; Q6_K about 3.7 GB (est.) → about 14.
- pp: 108-118 × 1.82 × 0.5-1.0 = 98-215.
- A 4,000-token tool result takes 19-41 s.

**F. Resident memory, T0 2B at n_ctx 16k.**
- Weights 1.28-1.42 GB; KV 0.20; state 0.02; prefix copy 0.04; 1-2 turn snapshots 0.02-0.12; runtime and grammar about
  0.05 (est.).
- Compute buffer: about 0.56 at n_ubatch 512, of which 512 × 248,320 × 4 B = 0.51 GB is logits (AR A10); about 0.18 at
  n_ubatch 128.

| Configuration | n_ubatch 512 | n_ubatch 128 |
|---|---|---|
| 2B alone | 2.2-2.4 GB | 1.8-2.0 GB |
| + embedder 0.1-0.31 and vectors 0.03 | up to 2.8 GB | up to 2.3 GB |
| + 0.8B sibling (0.53 + 0.13-0.51 + 0.05) | 3.0-3.9 GB | 2.6-3.0 GB |

Limits: G17 ≤ 2.5 GB; critic R40 ≤ 2.2 GB.

- T1 at 32k with Q6_K: 1.575 + 0.40 + 0.02 + 0.18-0.56 + 0.1 = 2.3-2.65 GB.
- T2 full-state snapshot at 24k: 24,576 × 32,768 B + 48 MiB ≈ 0.85 GB.

**G. T2 VRAM (6.0 GB physical; AR totals include 0.8 GB for the display).**
- Stock Q4_K_M, two sequences: 5.51-5.76 GB.
- Q5_K_M, two sequences: 5.62-5.87 GB (fits).
- Q6_K at 32k: 6.00-6.26 GB (does not fit).
- Q5_K_M, one sequence: about 5.44-5.69 GB, a margin of 0.31-0.56 GB.
- Allocating n_ctx 32k instead of 24k wastes 8,192 × 32,768 B = 268 MB.

**H. Disk.**

| Tier | First install (free space needed) | Update with the old file kept |
|---|---|---|
| T0 | 1.28-1.42 + 1 GB | 2 × 1.42 + 1 = 3.8 GB |
| T2 | 3.43 + 1 = 4.4 GB | 7.9 GB |
| T3 (Q8_0) | — | about 10 GB |

**I. Other checks.**
- Alternative B decode: 21.5 / 2.741-3.032 = 7.1-7.8 tok/s, below 8.
- 0.8B sibling: (873.4 − 100 − 254.3)M ≈ 519M non-embedding against 1,371M, about 2.64×, so pp 61-166 and on-Enter
  0.8-4.3 s.
- Weight-memory ratio: 12.8 GiB = 13.7 GB; 13.7 / 1.28-1.575 = 8.7-10.7×.

**Sources outside the digests.** dGPU residency power, Windows VRAM spill, the flash-attention scratch size, the
`qwen3_coder` tag-token counts and antivirus first-open cost are my judgement or estimates and must be measured at G0.
The owner's "integrated GPU" wording and the 1.0 margins (103/100 ms, 1,580/1,500 ms) come from the user's memory
notes, which the plan and digests already cite.
