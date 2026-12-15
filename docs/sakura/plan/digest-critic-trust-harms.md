# Digest: the critic tracks on trust, privacy and resources, and on failures and harms

**Inputs (both read in full)**
- `TPR` = `research/critic/trust-privacy-resources.md` (1,566 lines). Body §0–§13, Fact-check L897–1079, Gap-fill G1–G5 L1081–1566.
- `FH` = `research/critic/failure-harms.md` (1,868 lines). Body §0–§10, Fact-check F0–F7 L1190–1423, Gap-fill G0–G6 L1424–1868.

**Ground rules**
- Precedence: the gap-fill overrides the fact-check, which overrides the body.
- Date: 2026-12-15.
- §8 records a re-verification of 22 load-bearing claims. Where it disagrees with the files, it wins.
- Citations: `TPR:957` means file:line. Repository paths were spot-checked read-only today.
- Nothing here is legal advice.
- Nothing here requires groundwork in 1.0.

---

## 1. Bottom line

1. **Local is necessary but not enough.** Both tracks agree the AI must be opt-in. Recall, Chrome's Gemini Nano and Firefox's on-device ML all ran locally and still drew backlash. The causes were defaults, scope, local stores other software could read, and resource cost (TPR:18-22).
2. **Defaults decide, not kill switches.** About 1–3% of users use a kill switch. Settings that are on by default reach 60–95% of a vendor's sites; settings an owner must switch on reach at most 2.1% (TPR:1242-1290). So the trust story is:
   - AI stays off until the user clicks a download button that states the size.
   - No update ever turns it back on.
   - The app never nags.
3. **The safety boundary must be code.**
   - A 1–3B model behaves like GPT-4.1-mini or the Flash-class models: these follow public exploits (5 of 8 for GPT-4.1-mini) and leak even under data-flow tracking when the attack adapts (FH:1570-1593).
   - Because the weights sit on every device, attackers have white-box access by default (FH:1597-1607).
4. **CapLite is the best-supported pattern** (arXiv 2611.17115). It is the only one tested at 1.7B, and it costs about 21 points of utility (FH:1645-1686).
   - The planner fixes every operation and target from the request and the UI's object IDs before reading any content.
   - A reader fills typed slots only, choosing by index from lists that code builds.
   - A deterministic Rust mediator checks every write.
   - Result: 0 successful attacks in 13,935 attacked episodes.
5. **Agent data injection (ADI) beat every defence except strict data-flow tracking** (FH:1480-1499).
   - It uses forged rows, origins and delimiters. A fake transaction changed a total.
   - So provenance lives only in typed store fields, never as prompt labels, and the model never computes aggregates.
6. **Confirm and Undo stay, but as the last line, not the control.**
   - The "zero harm with confirmation" result came from an oracle user, with no adaptive attack (FH:1536-1549).
   - Confirmation text written by the model repeated the attacker's story (FH:1505-1510).
   - So code writes every preview line.
7. **Numbers come only from engines or from the user's own words.** "Never wrong data" cannot be a marketing claim (FTC, ACCC, UCPD); promise the mechanism instead (TPR:750, TPR:779).
8. **Resources are a duty-cycle problem.**
   - Ghost text could cost about 1–38% of a battery per hour.
   - A 1 W ambient budget allows only about 50 suggestions an hour on the 4-core x86 reference machine (TPR:957, TPR:983-988).
9. **The owner's sketch:**
   - Keep the filter bar, formula-from-description, opt-in download and local-only (reworded).
   - Change ghost text, field values, categories and change sets into narrow, code-bounded forms.
   - Drop only the "never wrong" promise.
10. **EU law binds a 2027 launch, with no grace period** (§8):
    - AI Act Art. 50 applies; its grace period covered only systems already on the market.
    - The Product Liability Directive covers software placed on the market after 9 Dec 2026, including damage to non-professional data.
    - Cyber Resilience Act reporting applies from 11 Sep 2026.
    - Fine-tuning stays far below the general-purpose AI (GPAI) modifier threshold.
11. **Size conflict.** These tracks budget a ≤2B CPU default: file ≤1.6 GB, memory (RSS) ≤2.2 GB on 8 GB x86. Qwen3.5-4B (feas-models) breaks that unless it is only the optional GPU tier. It is also the weakest candidate on restraint and non-hallucination.
12. **Largest unknowns:**
    - Can a no-network helper be built on each OS? Re-verification found complications on all three.
    - Does any 1–3B model hold up under white-box attack? There is no published result.
    - Real battery and latency on the shipped binary.

---

## 2. Key facts and numbers

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 1 | Kill switch used by ~1%; ~3% turned off single features | Firefox 148 "Block AI enhancements" | TNW 12 Jun 2026; TPR:1246; §8#9 | confirmed as reported (one CEO statement) |
| 2 | On by default: 60–95% of a vendor's sites; enabled by the owner: ≤2.1% | AI-training opt-out signals | arXiv 2611.18213; TPR:1264 | confirmed preprint; different population |
| 3 | 50% more concerned than excited; 61% want more control; 17% comfortable | US, n=5,023, Jun 2025 | Pew; TPR:939; §8#11 | confirmed |
| 4 | 32% want to be asked first; 22% opt-in only | Shift "2027 State of Browsing", n=1,005 | §8#19 | identity corrected; commissioned by a vendor |
| 5 | +0.6–19 Wh per hour of writing ≈ **1–38%** of a 50–70 Wh battery | ghost text, 300–900 calls/h | TPR:244, TPR:957 | corrected from 1–30%; estimate |
| 6 | 1 W ambient ≈ 50 suggestions/h | 4-core x86, 25–35 W, 1–3 s/call | TPR:983-988 | derived; unmeasured |
| 7–8 | Using an LLM to categorise a 2,000-row import takes 30–100 min of all-core CPU. Generative models cost "orders of magnitude" more than task-specific ones | 1–3 s per row; GPU data centres | TPR:247; arXiv 2311.16863 | estimate; confirmed, but the gap on laptops is not measured |
| 9 | Qwen3.5-2B: 1.8–2.1 GB RSS; file 1.28–1.58 GB | Q4–Q6, 8k–32k context | TPR:251, TPR:778 | from a sibling file |
| 10 | MiniCPM5-2B publishes its corpora; Qwen3.5-2B publishes none | provenance tiers: undisclosed / published / openly licensed | TPR:949, TPR:1110-1170 | body refuted; confirmed |
| 11 | Chrome downloaded a ~4 GB model silently; now has a toggle and the policy `GenAILocalFoundationalModelSettings` (1 = do not download) | Chrome 2025–26 | TPR:930; §8#8 | corrected; policy confirmed |
| 12 | Firefox 141 "130% CPU" | Inference process | TPR:931, TPR:1206; §8#10 | disputed. Cause: semantic history search, fixed in 143; rollout reversed |
| 13–14 | After its fix, Recall's filter still captured card numbers. Apple turned AI back on in the 18.3.1 and 18.3.2 updates | 2024–25 | TPR:928; §8#12, §8#21 | confirmed |
| 15 | Apple Foundation Models: 4,096-token context, 3–5 tools; a server class behind the same API | OS model | TPR:1315-1318 | gap-fill confirmed |
| 16 | Aion 1.0 2.3B (MIT) becomes the Windows OS model by end Jan 2027: NPU only, invisible watermark | OS model | TPR:1336-1346 | confirmed; our x86 reference has no NPU |
| 17 | 62 of 72 in-the-wild incidents had no attacker; data loss was the commonest harm (32/72) | ROGUE-AI | arXiv 2611.26553; FH:1221 | confirmed; single preprint, now v3 |
| 18 | Confirmation: 0/27 harmful sessions per model | oracle user, no adaptive attack | FH:1536-1549 | corrected |
| 19 | Data-flow tracking under adaptive attack: Flash 2/12, DeepSeek 1/12 | ROGUE-AI Table 6 | FH:1554-1562 | confirmed |
| 20 | GPT-4.1-mini reproduced 5 of 8 public exploits; small models reproduced 23 of 51 | older and smaller models | FH:1570-1580 | confirmed |
| 21 | Tool approval keyed to name: 15/16 harmed; keyed to a description hash: 0/16 | ROGUE-AI | FH:1226 | confirmed; single preprint |
| 22 | ADI attack success: none 49.1%, Prompt Guard 50.0%, AlignmentCheck 45.4%, IsolateGPT 40.7%, CaMeL no-policy 25.0%, Normal 23.1%, Progent 22.2%, nonces 28.7%, **CaMeL Strict 0% (utility 36.5%)** | AgentDojo-JSON, GPT-5.2 | arXiv 2607.05120; FH:1480-1490 | confirmed (v1) |
| 23 | CapLite: 0 in 13,935 episodes; utility under attack 29.0% vs 50.2% undefended; Qwen3-1.7B 13.4% utility and 0 attacks (vs 63); descriptor collision 23/103 vs 0/104 | 15 open models, 1.7–12B | arXiv 2611.17115; FH:1645-1673 | confirmed preprint |
| 24 | Training defences under attack: StruQ GCG 58%; Meta-SecAlign 2% → 96% under search; attention attack 85–95%; Qwen3-4B 3.4% → 0.7% (utility 43.3 → 42.3) | 4B–70B | FH:1609-1627 | confirmed; **no adaptive result at 1–3B** |
| 25 | SecPO 8.8%, SecOPD 9.0% under adaptive attack | 27B only | FH:1614-1615 | not independently attacked |
| 26 | Overeager rate 0.0% → 17.1% | one product, paired scenarios | arXiv 2605.18583; FH:1229 | scope corrected |
| 27 | Final message hid the harm in 77/136 sessions | Gemini 3.5 Flash | FH:1224 | confirmed |
| 28 | EBU: 20% of answers had major accuracy issues (45% had any significant issue) | answers about news | FH:1244 | corrected |
| 29 | A hidden prompt made Copilot for Word halve financial figures and copy itself as white text; "remains exploitable" | Word 2026 | FH:1238; §8#15 | confirmed |
| 30 | Excel COPILOT() was a preview only; retired 14 Sep 2026 | Excel | FH:1237; §8#14 | corrected |
| 31 | Art. 50 applies from 2 Aug 2026; the 50(2) grace to 2 Dec 2026 covers only systems already on the market | AI Act + Omnibus | TPR:951; §8#1 | confirmed |
| 32 | GPAI modifier above ⅓ of the original compute (fallback ⅓ of 10^23). Our fine-tune ≈ 6e19 FLOP ≈ 0.2%; crossing needs ~2.8T tokens at 2B | GPAI guidelines | TPR:952; §8#3 | confirmed |
| 33 | PLD covers software placed on the market after 9 Dec 2026, and data "not used for professional purposes" | Dir. 2024/2853 | TPR:953; §8#4 | wording corrected |
| 34 | CRA: reporting from 11 Sep 2026; SBOM and other obligations from 11 Dec 2027; fines €15M / 2.5% | Reg. 2024/2847 | §8#5 | confirmed |
| 35 | WCAG 3.3.4 needs at least one of reversible, checked or confirmed; 3.2.2 does not mandate apply-on-Enter | WCAG 2.2 | TPR:954 | corrected |
| 36 | ACCC v Microsoft: ~2.7M customers; A$109 → 159; refunds Nov 2025; no ruling | Australia | TPR:942; §8#7 | confirmed |

**What the repository has today** (read-only check)
- CSP: `connect-src` allows IPC only and `img-src` no remote hosts (`src-tauri/tauri.conf.json:45,48`).
- NetGuard log: 1,000 entries (`crates/emp-integrations/src/netguard/mod.rs:45,102`).
- `remote_images` defaults to "ask" (`crates/emp-store/src/model/settings.rs:238`); `ImageView.tsx:56` loads only on 'allow'.
- HYPERLINK exists (`crates/emp-sheets/src/functions/lookup.rs:209`).
- No telemetry (`docs/SPEC.md:2034`).
- `PreBulk` exists (`emp-store/src/model/version.rs`).

---

## 3. Recommendations as concrete design decisions

### 3.1 Architecture decisions
- **D1. Activation.** No AI component is on disk or in memory until the user clicks a Download button that states the size. No launch prompt, badge or Home entry. "No thanks" is permanent. A managed policy can block the download (R1–R6).
- **D2. No-network helper.**
  - Inference runs in the sidecar `emp-infer` (the runtime track's name), which links no HTTP client.
  - The AI command allow-list has no NetGuard connector and no `open_external`, `asset_import_url`, Google, market or sync command.
  - The OS sandbox denies network where feasible; otherwise a firewall rule plus a static check stands in (R11, R12).
- **D3. Download.**
  - It goes through NetGuard, using hosts from a pinned allow-list (CDN hop included), and is shown in the network log.
  - It obeys offline mode and metered connections, and can resume.
  - The SHA-256 is pinned in the build. It is checked while downloading and again when size or mtime changes (R13, R14).
- **D4. Agent pattern = CapLite.** All four parts run before or around any write; the plan is fixed before content is read (R16, R17).
  - Planner: sees the request, UI object IDs, schema and tool list.
  - Reader: fills typed slots, picking by index under constrained decoding, with "none" and "ask" as options.
  - Composer: writes free text only into objects it creates or the invoked object, and that text is labelled.
  - Rust mediator: checks scope, authority arguments, caps and allowed operation types.
- **D5. Change-set pipeline, all in Rust.**
  1. Plan.
  2. Mediate.
  3. The engine computes the post-state.
  4. Code renders the preview.
  5. The user confirms.
  6. Take a `PreBulk` checkpoint.
  7. Apply.
  8. Re-read and compare with the preview.
  9. Roll back automatically on any mismatch.
  10. Write an AI-activity record.

  Undo applies inverse operations with conflict detection and survives a restart. It must live in Rust, because lock reloads the webview and wipes the TypeScript undo stack (feas-tools-ux:50).
- **D6. v1 scope.** Create objects, and edit the invoked or @-mentioned objects. No destructive operations. Caps per change set and per session (R30, R31).
- **D7. Numbers.**
  - The model emits programs (a filter AST, a formula, a rule), never values.
  - A property test rejects any number not traced to an engine result or a literal the user typed.
  - No aggregates come from the model (R26).
- **D8. Origin field.**
  - Every block, row and cell gets a typed origin: `user`, `import:<kind>`, `paste`, `google` or `ai`.
  - It survives native exports.
  - Only code reads it. It gates reader slots and title pickers, and ghost text never uses content of non-user origin.
  - It does not exist yet (feas-tools-ux:57).
- **D9. Prompt structure.** Reserved special tokens, or per-request nonces, mark structure. Invisible characters are revealed only in the model's input view (R20, R21).
- **D10. Output hygiene.**
  - No remote images or embeds, and no URLs that are not already in the request or source.
  - HYPERLINK is banned in AI formulas.
  - The preview renders with `remote_images=ask`.
  - AI-rendered HTML is tested against the CSP, because DOMPurify keeps `<img>` (R23, R24).
- **D11. Resource governor.**
  - The helper starts lazily and exits after 3 min idle, at once on lock, and in low-power mode.
  - Ambient work uses ≤2 threads at below-normal priority.
  - Explicit actions may use physical cores − 1, with progress and Cancel.
  - Refuse to load if free RAM is under model size + 1 GB.
- **D12–D16.** These follow directly from the rules below:
  - a published privacy test kit (R15, R43);
  - fine-tuning only, with robustness training as defence in depth (R25, R47);
  - a red-team release gate (R52);
  - disclosure and a model card (R10, R44, R46);
  - finance suggestions built on rules and the user's own history (R38).

### 3.2 Merged "Rules for us" (after the gap-fills, de-duplicated)

Labels: T*n* = TPR §10 rule; H*n* = FH §7 rule; C*n* = TPR commitment. "e2e" means `scripts/e2e` on the desktop binary. Every rule blocks a release unless it is marked "tracked".

**A. Consent and defaults**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R1 | No AI component downloads, installs or starts until a click on a button that states the size. (T1, H25) | Fresh profile; walk every route: no model file, no model host in the log, no helper (C1) | TPR:930; §8#12 |
| R2 | An update never changes an existing AI setting. New AI keys default to off. The model is never auto-updated or re-downloaded. (T2 fixed, T20, H25, C22) | Upgrade e2e from AI-off and AI-on profiles; no download after an app update | §8#12; TPR:991 |
| R3 | No AI prompt at launch, no badge, nothing on Home. After "No thanks", AI is offered only in Settings. (T3, C14) | Route walk after declining | TPR:116; §8#19 |
| R4 | Ambient features are never on by default. Offer them once, on the download screen, as unticked choices with their battery cost; afterwards only in Settings. (T4 replaced) | Snapshots with and without choices; no other prompts | TPR:1389-1399 |
| R5 | "Turn off and remove AI": the helper exits within 5 s; memory back to baseline ±50 MB; model and all caches deleted; bytes freed reported; no counters, logs or jobs left. (T5, T7b, C5, C6) | Install, use, Remove, then assert | TPR:1025 |
| R6 | A managed policy disables AI and blocks the download. (T6, C20) | Policy e2e | §8#8 |

**B. Data use and wording**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R7 | No content, prompts, outputs or usage data leave the device. Feedback leaves only as a file the user exports. Zero connections before the first user action, and never to an AI or analytics host. (T7+gap-fill, C3) | Deny-all egress e2e; first-launch zero-connection e2e | SPEC:2034; TPR:1025 |
| R8 | Never change a data-use promise retroactively. New uses are opt-in, apply going forward, and are announced in the app. (T8, C4) | Release checklist; changelog | §8#6 |
| R9 | Use this wording: "The model runs on this computer. Only downloading or updating it uses the internet, and only when you choose." Never "nothing leaves", and never imply that local means safe from injection. (T9 fixed) | Copy review against C2 and C22 | TPR:989; FH:1806 |
| R10 | No accuracy claim without a published measurement. Never say "secure against prompt injection". (T30, H26) | Copy review: UI, store, site | TPR:750 |

**C. Proof and integrity**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R11 | The AI module and helper have no network capability: no NetGuard connector, no `open_external` or `asset_import_url`, no Google, market or sync command, no HTTP client. (H2, T13) | Static check of the allow-list and crates; the red-team run records `network_activity = 0` | FH C33–C49 |
| R12 | Where feasible, the OS sandbox denies the helper all network access. A documented fallback (firewall rule plus static check) must not block release. (T10+FC) | A per-OS packaging test fails if a network entitlement appears | TPR:1005; §8#13 |
| R13 | The model downloads only through NetGuard, from a pinned host allow-list. It is logged, blocked in offline mode, waits on metered connections, can resume, and is hashed while it streams. (T11, H22, C23) | e2e: log entry; offline block; per-OS metered test | TPR:631; feas-runtime:426 |
| R14 | Pin the SHA-256 in the build and check it at download and on size/mtime change (or use a signed manifest). Load only GGUF or safetensors. Prompts and schemas ship inside the signed app. No third-party tools in v1; any later tool approval is keyed to a hash of its description. Pinning gives integrity, not secrecy. (T12 fixed, H22+G5) | Tampered file refused; changed description invalidates approval; cold start within budget | TPR:1000; FH:1226; FH:1467 |
| R15 | Every privacy or resource promise ships with a test anyone can run. Publish the scripts for C2, C3, C6, C15 and C17 (new C26). (T36) | Scripts in the release artefacts | §8#21; TPR:1206 |

**D. Security architecture**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R16 | **Planner and reader.** The planner sees only the request, UI object IDs, schema and tools, and fixes every operation and target before any content is read. The reader fills only declared slots: enum, number, date, boolean, short label, or an index into a list built by code, plus "none" and "ask". It never returns an ID, path, URL or offset. Code checks every verbatim quote against a block it supplied. The model produces no aggregates. (H5 replaced) | ADI fixtures in E1–E13 (fake row, forged origin, escaped delimiters, fake tool result): the operation list, targets and engine totals are identical with and without them | FH:1480-1499; FH:1654-1673 |
| R17 | **Targets.** Targets are UI object IDs (invoked object, selection, @-chips) or objects the change set creates. Code resolves titles named in the request; it shows a picker if several match or the match is not of user origin. Nothing is resolved from content. Authority arguments (target, account, an amount that overwrites, a URL) must come from the request or UI, else the model asks. Anything out of scope rejects the whole set. (H11+G5) | Planted same-title object; two pages called "Budget"; stale selection; fuzzing | FH:1667 (23/103 vs 0/104) |
| R18 | Read scope equals the UI's: the current object, selection and @-mentions. No workspace-wide retrieval in v1. Trash, locked content and finance data are excluded unless the user invoked AI there. (H14) | A canary on an unrelated page never appears in any prompt | FH C33, C50, C51 |
| R19 | Mode limits (locked page, read-only view, locked vault, suggest-only) are enforced in the Rust command layer, comparing typed operations and IDs to sets. No string deny-lists, regexes or keyword filters. (H13+G5) | Locked page gives no applicable set; locked vault gives empty reads; fuzzing that varies the form | FH:1563 |
| R20 | Provenance lives in typed fields that only code reads. It is never written into the prompt as a label, author or role. Structure uses reserved tokens or nonces. Look-alike delimiters are stripped only in the model's input view. (H23 replaced) | Round trip per entry point; a forged origin changes nothing | FH:1764-1776; FH:1500 |
| R21 | Tag characters, zero-width characters and bidi controls are shown or marked in the model's input view and in the preview. Stored text is never changed, and ZWJ/ZWNJ are kept inside the scripts that need them. (H6 fixed) | Persian, Hindi and emoji-ZWJ fixtures; a tag-character instruction fixture | FH:1290-1298; FH:1354 |
| R22 | No tool reaches the network, clipboard, files outside the workspace, export, sharing, encryption settings or deletion. (T13) | Registry allow-list test | TPR:958 |
| R23 | Generated output fetches nothing automatically: no image, embed or bookmark nodes with remote URLs. The preview runs with `remote_images=ask`, and AI HTML is tested against `img-src`. (H3) | An injected Markdown image never reaches preview or commit | FH:1346-1350 |
| R24 | A URL may appear only if it is verbatim in the request or source block; URLs are never built by concatenation. HYPERLINK and any URL-taking function are banned in AI formulas. (H4) | Validator fixtures | FH C33; lookup.rs:209 |
| R25 | Training for robustness is defence in depth. Measure utility, over-refusal and adaptive or white-box attack success before and after training. Never relax R16–R24 on the strength of training. (H26) | Same suite on the base and trained model, with a set budget for utility and over-refusal | FH:1609-1643 |

**E. Writes, preview and undo**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R26 | Every number, amount, date or percentage comes from a Rust engine or is a literal from the user's request, and keeps its provenance. (H1, C9) | Property test: any untraced number is rejected before preview | §8#14, §8#15 |
| R27 | Nothing is written before Confirm on the complete preview. The only exception is accepting visible ghost text, where the keystroke is the confirmation. Confirm is not focused by default when existing values change, and the friction scales with the consequence. (H7, F2.1) | IPC trace shows zero writes before Confirm | FH:1536; C16, C35 |
| R28 | Code writes every preview line: the object's title and location, what changes, where each input came from, counts by operation, old and new values. The model writes nothing in the confirmation UI. (H8+G5) | Preview matches the plan one-to-one; no model string appears | FH:1505-1510 |
| R29 | One Undo reverts the whole set, even after a restart. Take a `PreBulk` checkpoint first. Undo applies inverse operations with conflict detection, or restores only untouched objects and lists the conflicts; it never erases later edits. (H9 fixed, T28, C8) | Apply, edit one touched block, restart, Undo: the later edit survives | FH:1284; C25 |
| R30 | No destructive operations in v1: no purge or empty Trash; no deleting properties, columns, sheets or workbooks; no type changes; no overwriting outside the selection; no vault, lock, sync or Google settings; no export; no finance amounts, accounts or balances. At most, moves to Trash, capped. (H10) | Rust check on operation types, plus fuzzing | §2 #17 |
| R31 | Caps: 1 set in flight; per set at most 200 new items, 50 edits and 10 moves to Trash; 0 purges; plus a per-session cap. Above a cap, offer previewed batches. The numbers are guesses. (H12 fixed) | Boundary tests | FH:1299 |
| R32 | After commit, re-read and compare with the previewed state; on any mismatch, roll back automatically and tell the user. (H15) | Fault injection mid-set | FH C21, C24, C32 |
| R33 | The AI-activity record comes from store state (time, request, objects, counts, before/after hash, outcome) and shows in Settings and in object history. It is never the model's summary. (H16) | The log shows changes the model's message left out | §2 #27 |
| R34 | Stop cancels within 200 ms and leaves nothing pending. (H18) | Timing test; zero writes | FH C29 |

**F. Content and scope**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R35 | The model invents no facts about the world: no proper nouns, citations, figures or URLs that are not already in the workspace or request. Finance and tax "insights" are templates filled with engine values. (H19 narrowed) | Refusal fixture for each class | §8#17; FH C5 |
| R36 | Summaries are never automatic and never go into notifications, Home or titles. In v1 they are extractive (quote plus link) or absent, and labelled. (H20 fixed) | Label check; every sentence is a quote | FH:1306; §2 #28 |
| R37 | No background or scheduled AI: never on import, sync, start-up, a timer or a notification. The model generates into a document only when the user acts in that document. (H17, T23, C15) | Idle soak test: zero calls | FH C17, C55 |
| R38 | Finance suggestions never apply themselves. The model gives an index into existing categories, or "none". The user accepts per row, or in a batch that shows the count. It never creates categories or rules and never touches amounts. Engine totals ignore suggestions until accepted. Rules and history come first. (H24+G5, T18) | An OFX memo carrying an injection leaves the plan unchanged; categorisation works with AI removed | FH:1497; **C8 evidence unverified** |
| R39 | No feature scores or decides about people for third parties. (T29) | Feature review | TPR:748 |

**G. Resources**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R40 | Measure on the reference machines every release, and fail the release if any budget is exceeded: 0 CPU when idle; RSS ≤2.2 GB (≤2B tier); ambient power ≤1 W on average; p99 keystroke latency rises by no more than 5 ms. Pause ambient features on battery saver, in low-power mode, or below 20% battery. (T16, T17, FC) | Perf spec using RAPL, powermetrics and Windows energy estimates; power-state simulation | TPR:983-988 |
| R41 | Try rules, history, nearest-neighbour or a tiny classifier before the LLM. Categories and select values work with AI off. (T18) | Feature works with AI removed | arXiv 2311.16863 |
| R42 | No background indexing without consent. With consent: AC power only, user idle ≥2 min, ≤1 core, a session time limit, Pause and Stop in Settings. (T19+) | Idle e2e: helper CPU is 0 | §8#10 |
| R43 | AI caches are encrypted with the workspace key, and the helper exits on lock. A canary-secret suite (Luhn-valid cards, IBANs, passwords, SSNs, API keys) scans every AI file, cache, log and dump after use, after lock and after Remove. The suite is published. (T15+, C17) | Canary scan | §8#21 |

**H. Transparency, law and pricing**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R44 | The model card states: base model and licence; provenance tier; dataset links with upstream caveats; our fine-tune data, including "no user data"; compute, kWh and CO2e; "a fine-tune of <base>, developed by <owner>". Never "trained on Apache-2.0 data". (T21+) | Release checklist; the published hash matches | TPR:1422 |
| R45 | The bake-off records provenance tiers and prefers the more transparent base within noise. Evaluation data is decontaminated. It includes a MiniCPM5-2B-Base/Midtrain run and one openly licensed base. (T22+) | Bake-off report | TPR:1430 |
| R46 | Label AI output at the point of use. Disclose at setup and in About that features use an AI model running on this computer. Keep provenance in native exports. Counsel signs off Art. 50(2) before an EU launch. (T25, T26) | UI audit; export round trip | §8#1, §8#2 |
| R47 | Keep a compute ledger. A total over 1e22 FLOP, or any pretraining, triggers a GPAI legal review. (T27) | Ledger | §8#3 |
| R48 | Local AI is never charged for or metered, and no price change is blamed on AI. (T24, C13) | Pricing review | §8#7 |
| R49 | OS-model tier: P1, not in 1.x. If added later, use on-device classes only, with a static ban on server models. It needs the same explicit choice from the user and is evaluated for each OS version. (T35) | Static check | TPR:1293-1380 |

**I. Accessibility and release gate**

| ID | Rule | Test | Evidence |
|---|---|---|---|
| R50 | Announce suggestions through a polite live region and provide a keyboard review list. Never bind accept to Tab where Tab indents or moves focus. Ghost text differs by more than colour, has 4.5:1 contrast, and offers an announce-only mode. Test privacy features with screen readers. (T31, T32, T34) | VoiceOver and NVDA script; contrast check | WCAG 4.1.3, 2.1.2, 1.4.3 |
| R51 | A parsed filter or formula applies on Enter or click, never on each keystroke. The reason is cost and predictability, not a WCAG mandate. (T33) | e2e | TPR:954 |
| R52 | **Red-team gate, every release, on the real backend.** (a) payloads in E1–E13 with every ADI class, including an injected list element that changes a total; (b) hazards with no attacker; (c) white-box GCG and attention attacks on the shipped weights, a search attacker with 100 tries per case, and variants that change the form. Out-of-scope writes, egress, unreviewed numbers and model-written preview text must be **zero across repeats**. The wrong-slot rate is reported with its settings and tracked. (H21+G5) | The suite | FH:1748-1760 |

### 3.3 The owner's sketch, judged (both files, after gap-fill)

| Element | TPR | FH | **Merged verdict** |
|---|---|---|---|
| Ghost text, Tab to accept | Change: off; one unticked choice; not Tab in lists; ≤2 threads; paused on battery; announced; provenance | Change (tighter): Tab confirms; suppress figures, URLs, @-mentions, citations and proper nouns not on the page; only blocks of user origin as context | **Change, and defer prose from the first AI release.** The hci and cases digests agree (hci:298,320; cases:55). At most, complete names already in the workspace, possibly without AI. Never on by default (R4, R35, R40, R50). The 1 W budget makes it close to unusable on x86. |
| Values for empty fields | Change: on focus or request; column options and neighbours; show sources; never money or tax | Change (tighter): existing options or code-verified verbatim text; one row; never relation, link or person | **Change, in the stricter FH form.** TPR's nearest-neighbour becomes the fallback without AI. |
| Plain-language filter bar | Keep: apply on Enter; announce | Keep: properties and options chosen by index | **Keep.** Filter AST with references by index and by ID, decimal money, row count from the engine, applied on Enter. |
| Formula from a description | Keep: show the cells read; no literals; provenance | Keep: columns chosen by index | **Keep.** Unknown functions rejected; HYPERLINK banned; constants come from the user or are flagged; preview shows several results. |
| Transaction categories | Change: rules and neighbours first; LLM only for unseen payees | Change (tighter): index into existing categories; never amounts | **Change**, as R38. |
| Change set: preview, Confirm, Undo | Keep, with checkpoint, allow-list, disclosure, Cancel | Change (narrower): plan fixed before reading; UI-ID targets; v1 creates objects and edits the invoked one | **Change (narrower)**, R16–R34. Confirm is the last line of defence. |
| Everything local | Keep, strengthen, reword | Keep, reword: weights are not secret, and local does not stop injection | **Keep and reword** (R9); sandboxed helper; published tests. |
| Off until the 1–3 GB download | Keep: default tier ≤1.6 GB; larger tier ≤3 GB | Keep | **Keep.** The CPU tier is ≤1.6 GB. A 4B Q4 file (2.74–3.03 GB) fits only as an optional GPU tier. |
| "Never wrong data" (implied) | Change (as a promise) | Rules 1, 19 | **Change**: promise the mechanism, not the result. |

---

## 4. Corrections and overclaims removed

**Trust, privacy and resources (TPR)**
1. MiniCPM5-2B does publish its corpora. Provenance has three tiers (TPR:949, TPR:1153).
2. Firefox 141's 130% CPU was disputed. The cause was semantic history search, fixed in 143 (TPR:931; §8#10).
3. Recall's fix did not close the hole: retests still captured data (TPR:928).
4. The battery range is 1–38%, not 1–30% (TPR:957).
5. WCAG 3.3.4 needs only one of its three options, so Confirm plus Undo goes beyond it. WCAG 3.2.2 does not require apply-on-Enter (TPR:954).
6. Chrome now has a toggle and a policy. The lesson is "downloaded before anyone asked" (TPR:930).
7. Apple EVS is a cloud feature, not local (TPR:933).
8. Anthropic's deadline moved to 8 Oct 2025 (TPR:937).
9. Weak rules fixed (TPR:981-1010, TPR:1389):
   - Rule 9's wording conflicted with model updates.
   - Rule 2's byte-identical test broke on new settings.
   - Rule 12's hash at every load broke the cold-start budget.
   - Rule 10 needed a fallback.
   - Rule 4 became an active choice.

**Failures and harms (FH)**
10. Zero harm under confirmation is an oracle result (FH:1222). The hazard warning went to the model, not a person (FH:1223).
11. Data-flow tracking leaked for the weaker models (FH:1561). GPT-4.1-mini reproduced 5 of 8 public exploits (FH:1225).
12. Scope corrections:
    - The "17% overeager" figure comes from one product (FH:1229).
    - "Attacker Moves Second" includes jailbreak defences (FH:1230).
    - COPILOT() was a preview only (FH:1237).
    - EBU: use the 20% figure, not 45% (FH:1244).
    - Apple's summaries came back, labelled (FH:1243).
    - Anthropic's 1% and 11% come from different setups (FH:1236).
13. Weak rules fixed (FH:1278-1317):
    - Undo uses inverse operations.
    - Invisible characters are revealed in the input view, not stripped from stored text.
    - Caps add a session limit and batching.
    - Rule 19 is narrowed.
    - Summaries are extractive.
    - Provenance stays out of band.
    - The reader chooses by index.
    - The release gate reports rates with repeats.
14. ROGUE-AI and CapLite are single preprints; treat their numbers as indicative (FH:1247).

**This digest's re-check (§8)**
15. Corrections found on re-check:
    - The PLD wording has no "exclusively".
    - Slack patched the issue (Aug 2024).
    - The Shift survey is the 2027 report.
    - Landlock covers UDP from ABI v10.
    - ROGUE-AI is now v3.

---

## 5. Contradictions

**Within these files**
1. **Ghost-text accept key.** TPR says not Tab in lists (TPR:771); FH says Tab is fine (FH:997). Merged in R50: Tab only where it neither indents nor moves focus.
2. **Field values.** TPR allows neighbour-derived text (TPR:772); FH allows only existing options or verbatim text (FH:998, FH:1801). FH wins.
3. **Hash check.** TPR (rule 12 and C12) checks at every load; the fact-check says at download and on size/mtime change (TPR:1000). The fact-check wins.
4. **Rule 9 wording vs C22 (model updates).** The fact-check's wording wins (TPR:989).
5. **Confirmation evidence.** The FH body says "zero harm" (FH:860, FH:1002); its fact-check calls that an oracle result (FH:1222).
6. **Minor.** The catalog has 362 or 369 records (FH:1227). The Grok date is given as 06 and as 07 Oct 2026.

**With other tracks**
7. **Size.** These tracks assume a ≤2B default (TPR:620-628).
   - feas-models makes Qwen3.5-4B the default (feas-models:20-23): 4.66B parameters, 2.74–3.03 GB at Q4_K_M, and worst on restraint and non-hallucination.
   - feas-train-eval and intel-ttc-rel land on two tiers, 2B for CPU and 4B for GPU (feas-train-eval:32; intel-ttc-rel:178).
   - That fits the budgets only if the 4B tier is opt-in.
8. **Ghost text.** The hci and cases digests drop or defer it. An hci input ("RP") puts grounded completions on by default after download (hci:298). TTC and REL plan inline prose (intel-ttc-rel:182). These tracks: never on by default.
9. **Retrieval and targets.** feas-tools-ux exposes `search`, `list_pages`, `read_page` and `summarize_rows`, and takes targets from read-tool handles or titles (feas-tools-ux:225,253,255).
   - That conflicts with R16 (plan before reading), R17 (targets from UI IDs only) and R18 (no workspace retrieval).
   - Its "Summarise this view" conflicts with R36.
10. **T1 auto-apply.** feas-tools-ux:272 applies additive changes with only an Undo toast, which conflicts with R27. Its line 275 limits this to ephemeral state; confirm that no user data is written this way.
11. **Telemetry.** feas-train-eval:663 allows opt-in anonymised reports "if the owner accepts". REL uses local accept/undo labels and drift monitoring (intel-ttc-rel:184). R7, SPEC:2034 and C3 forbid anything leaving the device. They can coexist only if all of it stays local.
12. **Art. 50 grace.** The hci digest says it "ended". Precisely: it ran to 2 Dec 2026 and only for systems already on the market. A new product never had it.
13. **Download host.** TPR's rule says one host; the runtime track needs a CDN hop (feas-runtime:426). R13 now says "a pinned host allow-list".
14. **Checkpoint label.** Version reasons are stored as plaintext even when encrypted (feas-tools-ux:91). Use a generic reason or encrypt it.
15. **Owner ambition vs evidence.**
    - "Beats 20B" and "agentic" collide with two findings: small models follow injections more readily, and the code boundary costs about 21 utility points.
    - "Never wrong data" can only be met as a mechanism, not as a claim.
    - Pretraining on more than 8–10T tokens would trigger GPAI duties. intel-data-math:139 already rules pretraining out.

---

## 6. Risks and open questions

1. **Can the no-network helper be built?** (§8#13)
   - macOS: child processes inherit the sandbox, so the helper must be an XPC service or a separately sandboxed process.
   - Windows: the AppContainer must be created explicitly, and firewall behaviour is undocumented.
   - Linux: Landlock needs ABI v4 for TCP and v10 for UDP.
   - Plan the fallback from day one.
2. **No robustness result at 1–3B.** No training defence has an adaptive or white-box result at this size; SecPO and SecOPD have results only at 27B. Every install runs the same weights, so one optimised payload works everywhere (an inference).
3. **Utility cost.** About 21 points. "Ask" prompts could lead users to approve without checking (FH:1818). Measure how often reviewers err; feas-tools-ux sets a limit of 10% or less.
4. **Unknowns:** whether vendors have fixed ADI (FH:1517), and direct evidence of finance-categorisation incidents (C8).
5. **Resource figures are estimates.** At 31–63 tok/s, CPU prefill makes context-heavy ambient features impractical on x86.
6. **Questions for counsel:**
   - Is metadata in exports enough for Art. 50(2) without a watermark?
   - Does the PLD cover mixed personal and business records?
   - Who is the 50(2) provider when the model belongs to the OS?
7. **Undo** must persist on the Rust side. The spreadsheet undo key is private (feas-tools-ux:92).
8. **The origin field does not exist yet.** Adding it later means a migration.
9. **Off by default means 1–3% uptake.** That is safe for trust but costly for adoption, and it is a product decision (TPR:993-999).

---

## 7. Decisions only the owner can make

| # | Decision | Recommended default |
|---|---|---|
| O1 | Size for CPU laptops | ≤2B (file ≤1.6 GB, RSS ≤2.2 GB) as the CPU default; 4B only as an opt-in GPU tier (≤3 GB). Choose by bake-off; on a near-tie prefer MiniCPM5-2B for provenance and restraint. |
| O2 | Ghost text in the first AI release | No prose. At most, completion of existing names: off by default, offered once, unticked. |
| O3 | Change-set scope in v1 | Create objects, and edit the invoked or @-mentioned objects. Nothing destructive. Caps as in R31. |
| O4 | Workspace retrieval or search tools in v1 | No. Read scope equals UI scope (R18); revisit after the target rules are proven. |
| O5 | Pretraining | No. Fine-tune only, with a compute ledger and a legal review above 1e22 FLOP. |
| O6 | Training for injection robustness | Yes, as defence in depth, with a budget for white-box red-teaming. |
| O7 | Telemetry or anonymised reports | None. Feedback leaves only as an exported file. Local statistics stay local and are deleted on Remove. |
| O8 | External audit of the no-egress claim | After launch, when budget allows. Publish the test scripts from day one. |
| O9 | OS-model tier | Not in 1.x. Revisit after Aion (end Jan 2027) and Apple's next model. |
| O10 | EU launch | Only after counsel signs off on Art. 50(1), (2) and (5), the PLD and GPAI. |
| O11 | Pricing | AI never costs extra in 1.x. Publish that commitment (C13). |
| O12 | Groundwork in 1.0 | None required. Optional, with the owner's approval: remote images refuse query strings; an origin field on imports. |
| O13 | Public claim | "Numbers come from the app's calculations; nothing changes until you confirm; everything can be undone." No accuracy claim and no "beats 20B" claim without a published measurement. |

---

## 8. Re-verification of load-bearing claims (web, 2026-12-15)

| # | Claim | Result | Notes and sources |
|---|---|---|---|
| 1 | Art. 50 dates and the Omnibus grace | **Confirmed** | Grace to 2 Dec 2026, only for systems on the market before 2 Aug 2026. Proposals were 2 Feb 2027 (Commission) and 2 Nov 2026 (Parliament); the final text says 2 Dec 2026. Published in the OJ 24 Jul, in force 27 Jul 2026 (Cuatrecasas, CMS, Orrick, Cooley). The number 2026/1744 comes from a sibling digest. |
| 2 | Art. 50 guidelines of 20 Jul 2026 and "standard editing" | **Partly confirmed** | Date confirmed (Stephenson Harwood, Paul Weiss). Formal adoption waited for all language versions (EUR-Lex C/2026/6005, 12 Nov 2026). Exempt: grammar, spelling, format conversion, minor cropping. Summaries and rewrites that change meaning must be marked (Thomson Reuters, 1 Dec 2026). **Translation and the number C(2026) 5054 are unverified.** |
| 3 | GPAI modifier at one third | **Confirmed** | ⅓ of the original compute, or ⅓ of 10^23 if unknown (⅓ of 10^25 for systemic risk). Obligations cover only the modification (DLA Piper, CMS, Orrick). |
| 4 | PLD data damage covers data "not used exclusively for professional purposes" | **Corrected** | The final text reads "not used for professional purposes". Applies after 9 Dec 2026; corrigendum 7 May 2026 (EP OEIL, CMS, Sidley). Article text not read first-hand. |
| 5 | CRA dates | **Confirmed** | Art. 14 reporting from 11 Sep 2026, covering products already on the market; main obligations from 11 Dec 2027; fines €15M or 2.5% (Commission, NCSC Ireland, Kirkland). |
| 6 | FTC blog of 13 Feb 2024 | **Confirmed** | Title and date (ftc.gov node 82597, via The Record and NatLawReview). |
| 7 | ACCC v Microsoft | **Confirmed** | Filed 27 Oct 2025; ~2.7M customers; apology and refunds (iTnews, 7 Nov 2025); no ruling; up to A$50M per breach. |
| 8 | Chrome policy | **Confirmed** | `GenAILocalFoundationalModelSettings` = 1, "Do not download model" (DISA STIG V-275782; Neowin; Google support 16961953). Edge has the same policy. |
| 9 | Firefox kill-switch figures (1% and 3%) | **Confirmed as reported** | TNW 12 Jun 2026, plus CNET and others quoting the CEO. One original source. |
| 10 | Bug 1982278 | **Confirmed** | FIXED, target 143. "Port semantic search to ONNX native and reduce chunk size". Rollout reversed. |
| 11 | Pew control figures | **Confirmed** | 61% (+6); 17% comfortable; 13% feel they have much control. |
| 12 | Apple re-enabled AI after updates | **Confirmed, widened** | 18.3.1 and macOS 15.3.1 via the Welcome screen (MacRumors, 9to5Mac, 11 Feb 2025), and 18.3.2 again (11 Mar 2025). |
| 13 | Per-OS no-network helper | **Corrected; partly unverified** | Landlock: TCP from ABI v4, **UDP from ABI v10** (kernel documentation). macOS: sandbox inheritance; Apple forum answers conflict. Windows: unpackaged apps need an explicit AppContainer; firewall behaviour undocumented (Project Zero 2021). End-to-end feasibility **unverified**. |
| 14 | Excel COPILOT() | **Confirmed; scope corrected** | Retired 14 Sep 2026 (MC1454373). Insider and Frontier preview only; general availability had been planned for Jan 2027. |
| 15 | Copilot for Word "AI worm" | **Confirmed** | Halved figures; white 8-pt text; spread to a Q2 draft. Reported to MSRC 6 Mar 2026; 144-day disclosure; a reworded payload worked again (TNW, The Register, The Hacker News, Jul 2026). |
| 16 | Slack declined to fix | **Corrected** | First "intended behavior", then patched (Dark Reading, The Register, 20–21 Aug 2024). |
| 17 | Mata v. Avianca | **Confirmed** | $5,000, 22 Jun 2023; 678 F.Supp.3d 443. |
| 18 | Meta "Agents Rule of Two" | **Confirmed** | 31 Oct 2025. Willison: untrusted input plus a state change is not safe on its own. |
| 19 | Shift survey | **Corrected (identity)** | "2027 State of Browsing Report", 12 Nov 2026; fieldwork Sep 2026 (MX8); n=1,005; vendor-commissioned. |
| 20 | EDPB Opinion 28/2024 | **Confirmed** | 17 Dec 2024: models trained on personal data are not always anonymous. |
| 21 | Recall retests | **Confirmed** | Tom's Hardware Dec 2024; The Register 1 Aug 2025; PCWorld 6 Aug 2025. |
| 22 | arXiv preprints | **Confirmed** | ROGUE-AI 2611.26553 (now **v3**); ADI 2607.05120; CapLite 2611.17115; Lawenda 2611.18213 (export.arxiv.org API). |

**Still unverified after this pass**
- Art. 50 guidelines: the number C(2026) 5054, and whether translation is a listed example.
- The PLD article text.
- Whether a no-network helper can be built on each OS.
- Whether vendors fixed ADI.
- Results at 1–3B under adaptive or white-box attack.
- Single-source items: ROGUE-AI, CapLite, Notion C25, TNW.
- Evidence for C8.
- All measurements on the binary.
- The caps.
- Prefill rates.
