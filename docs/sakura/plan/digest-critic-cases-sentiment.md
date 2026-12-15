# Digest: critic track, backlash cases and user sentiment

Date: 2026-12-15. For the lead architect.

**Inputs (read in full):**
- `research/critic/backlash-cases.md` (**BC:line**): 34 cases, rules 1–18, sketch verdicts, Fact-check BC:958-1131, Gap-fill BC:1136-1533.
- `research/critic/user-sentiment.md` (**US:line**): HN, GitHub and Obsidian data, study findings, rules 1–22, Fact-check US:943-1057, Gap-fill US:1061-1506.

**Precedence:** the Gap-fill sections win over the Fact-check sections, which win over the body.

**Re-verification:** 21 load-bearing claims were re-checked this pass (section 8) with WebSearch, the arXiv export API and the read-only repo. Search results are summaries of several outlets written by the tool. "Confirmed" means the outlets agree, plus a primary page where one is named. No article bodies were opened.

**Repo facts:**
- `src/features/editor/extensions/keymap.ts:428-439`: Tab and Shift-Tab are always consumed in editable contexts.
- `src/backend/types.ts:1176`: `confidence: 'rule' | 'learned' | 'none'`.

## 1. Bottom line

1. **What people reject is how AI is imposed, not AI itself.**
   - The objections: AI switched on by default, AI that cannot be removed, AI tied to a higher price, user data used for training, and branding.
   - Regulators acted on data use (LinkedIn, Meta), money (Microsoft 365 and the ACCC) and dominant-platform placement (Meta in WhatsApp).
   - A tribunal held a company liable for its chatbot's wrong answer (*Moffatt v. Air Canada*, confirmed this pass).
2. **The owner's instinct is right, but the defaults must be stricter than the sketch.** Both files converge on:
   - nothing exists until the user downloads the model;
   - one switch removes everything, side effects included;
   - the app is complete without the model;
   - the model produces programs (filter, formula, rule), never values;
   - every change is previewed, confirmed once and undone once;
   - no persona, no sparkle and no "agentic" copy.
3. **Local is necessary, not sufficient.**
   - Recall was local and drew the worst security backlash of 2024.
   - Chrome's ~4 GB on-device model drew a backlash (May 2026) because users did not start the download.
   - Firefox's local inference process was blamed for CPU load.
4. **The hostile group is loud in polls and small in behaviour.**
   - About 1% of Firefox users flipped the master AI block and about 3% turned off individual features (CEO via TNW; one origin).
   - About 90% of roughly 175,000 votes in DuckDuckGo's open poll said "no AI".
   - Defaults decide what most people experience. Off by default with no nagging means few users. That is acceptable only because the app is complete without AI.
5. **People praise and adopt narrow, checkable, local jobs.** The clearest revealed preference is Obsidian's Smart Connections (local related notes; 1.30M downloads, #23 of about 11,700 plugins). It runs on a 17–91 MB embedder, not a 1–3 GB generator.
6. **Wrong numbers are the least forgivable failure in finance and sheets.** The model is never the source of a number, date, category or relation.
7. **EU AI Act Art. 50 has applied since 2 Aug 2026.** The Omnibus (Reg. 2026/1744) is in force, and its grace period covers only systems already on the market.
   - Typed-request surfaces need a plain disclosure at the point of use.
   - Generated multi-word prose likely needs machine-readable marking.
   - Bans on the word "AI" become "no branding, plus one factual disclosure line".
8. **Provenance must be right in both directions.**
   - VS Code 1.117 credited users' own commits to Copilot. It was the largest 2026 thread on this topic (1,513 HN points; 370 thumbs-down on the PR).
   - "Off" must also stop side effects: attribution, indexing and logging.
9. **The evidence supports this first release:**
   - plain-language filter bar (deterministic parser first);
   - formula from a description (formula inserted, engine computes, explanation rendered from the formula);
   - category suggestions after the user's rules and history;
   - related notes (a small, separate model);
   - completion of existing names;
   - a user-invoked change set limited to structure.

   Defer multi-word prose ghost text. It breaks flow, takes Tab, lowers the writer's sense of ownership and falls under Art. 50(2).
10. **"Beat 20B with 1–2B" is in tension with this evidence.** Weak AI is called "slop" or "useless" even when it is opt-in and local (US:735-740). Per-feature quality gates on held-out tasks decide what ships, and several of the best features need no generator.
11. **GPAI provider duties probably do not attach to our fine-tune.**
    - The Commission's indicative test for a downstream modifier is fine-tune compute above one third of the base model's compute, and our fine-tune is far below that.
    - Art. 50 duties do attach.
    - The gap-fill's "near 10^23" figure assumed training from scratch.
    - Counsel must confirm.
12. **No rule here requires a 1.0 change.** Any groundwork needs the owner's approval.

## 2. Key facts and numbers

Status after fact-check, gap-fill and section 8: **C** confirmed, **Cor** corrected, **U** unverified.

| # | Fact / value | Setting | Source | Status |
|---|---|---|---|---|
| 1 | 34 cases. After gap-fill: PRV/DEF/CTL 12–13 each, FRC 9, WRG 8, CLT 6, PRC 5, ETH 4, PRF 3, NAG 1 | Press-covered, big-firm bias | BC:39-42, 1446-1448 | C |
| 2 | Recall: opt-in, Windows Hello required, index encrypted (7 Jun 2024). Pulled from the 18 Jun launch | Local index of screen activity | BC:94-107, 990 | C |
| 3 | M365 Australia: Personal A$109→159, Family A$139→179. ACCC sued 27 Oct 2025 (~2.7M subscribers). Apology and refunds 6 Nov 2025 | Copilot bundled with a price rise | BC:109-127, 991 | C |
| 4 | M365 consumer revenue +26% (FY26 Q3). Subscriber growth fell from 10% to 6–7% | Revenue rose because prices rose | BC:992 | C, inference narrowed |
| 5 | Snapchat My AI: US average rating 1.67, 75% one-star (from 3.05 and 35%) | Pinned above user content; removal paid-only | BC:286-295, 1001 | C |
| 6 | OneDrive face grouping could be turned off only 3 times a year | Preview, on by default | BC:185-195, 996 | C (preview) |
| 7 | Apple summaries: false BBC alert 13 Dec 2024; paused 16 Jan 2025; returned in iOS 26 beta 4 (22 Jul 2025): per-category opt-in, italic, "Summarized by Apple Intelligence", report option | Summarising others' words | BC:243-255, 1299-1316 | C. One outlet says on by default |
| 8 | Apple Intelligence on by default from 18.3. heise: 18.3.1 re-enabled it | Default changed by an update | BC:257-265, 999 | Default C; re-enable U |
| 9 | Meta EU training: DPC 21 May 2025; Cologne court refused injunction 23 May (15 UKl 2/25, summary proceedings); training from 27 May 2025 | Regulators delayed default-on training, did not stop it | BC:1265-1275 | C |
| 10 | LinkedIn: UK pause 20 Sep 2024. EU/EEA/CH/CA/HK training from 3 Nov 2025 (legitimate interest, opt-out). DPC 7 Nov 2025 | Same pattern | BC:1276-1284 | EU C; UK after 2025 U |
| 11 | *Moffatt v. Air Canada*, 2024 BCCRT 149: negligent misrepresentation. C$650.88 + C$36.14 interest + C$125 fees. "Chatbot is a separate entity" rejected | Liability for what the model says | BC:1318-1341 | C (was U) |
| 12 | WaPo test (Mar 2024): ~16 questions. TurboTax wrong on more than half, H&R Block ~30%. IRS Taxpayer Advocate: "up to 50 percent" | Tax assistants answering in prose | BC:492-503, 1009 | Cor |
| 13 | Firefox 141 "Inference" CPU, user-reported up to 130%. Bugzilla 1982278 fixed in 143: "Port semantic search to ONNX native and reduce chunk size" | Cost of local inference | BC:466-473, 1007 | Cor: vector search, not tab grouping alone; 130% not reproduced |
| 14 | Firefox 148 "Block AI enhancements" covers future features too. ~1% turned it on, ~3% turned off some features (TNW, 12 Jun 2026) | Kill switch on default-on AI | BC:475-488, 1209-1238 | C as reported (one origin) |
| 15 | Firefox main branch: `browser.ml.chat.enabled`, `linkPreview` and `tabs.groups.smart` true; `smartwindow` false | Source, Dec 2026 | BC:1214-1220 [P] | C (release builds may differ) |
| 16 | Chrome ~4 GB Gemini Nano `weights.bin`. Raised 4 May 2026 (Hanff); 1,755 HN points. Policy: unset → automatic download (Chrome 124+). Settings > System > On-device AI → Off deletes it | Unasked-for model download | BC:1167-1207 [P policy] | C. "Silent for everyone" contested: heise could not reproduce; Google says use triggers it |
| 17 | Ask Photos paused Jun 2025: "isn't where it needs to be, in terms of latency, quality and ux". Classic search merged in 26 Jun 2025. Toggle back to classic 10 Mar 2026 | AI replaced a deterministic path | BC:1240-1261 | C; wording Cor |
| 18 | *Brewer v. Otter.ai*, N.D. Cal. 5:25-cv-06911 (15 Aug 2025). Consolidated 5 Dec 2025 as *In re Otter.ai Privacy Litigation* | Agent recorded non-users; trained on recordings | BC:1343-1360 | Filing C; allegations only |
| 19 | GitHub "block Copilot issues/PRs": 500+ upvotes in under a day, later 1,239. Most popular discussion of the year | AI acting in the user's space | BC:414-425, 1006 | C; later block feature U |
| 20 | VS Code 1.117 `git.addAICoAuthor: all`, plus a bug crediting non-Copilot edits even with `disableAIFeatures` on. 1.119 reverted to `off`. HN 1,513/850; PR #310226: 370 👎; recurred as #348208 (Nov 2026) | Wrong provenance; "off" missed side effects | US:1093-1203 [P #314311] | C |
| 21 | Pew (9–15 Jun 2025, n=5,023): 50% more concerned (37% in 2021), 10% more excited, 38% both. Majority want more control. 76% want AI and human work told apart | US adults | BC:601-604, US:114 | 50/10/majority C; 38/76 C (sibling); "61%" U |
| 22 | DuckDuckGo open poll, Jan 2026: ~175,000 votes, ~90% "no AI" | Self-selected | BC:609-612 | C |
| 23 | Shift/MX8 (Sep 2026, n=1,005): 32% want to be asked before AI is on, 22% prefer opt-in. Separate Mar 2026 survey (n=1,448): 32% use AI daily | Vendor poll | US:115-116, 973 | Cor (two surveys) |
| 24 | Harris/Quad (Jul–Aug 2026, n=2,004): 74% open to AI recommendations if easy to ignore or turn off | Vendor poll | US:117 | 74% C; "73% want on/off" U |
| 25 | WSU (Cicek et al. 2024): "AI" in product descriptions lowered purchase intent | Marketing copy only | BC:1011, US:238 | C; over-applied to in-app labels |
| 26 | Kickstarter mandatory AI disclosure: funds −39.8%, backers −23.9%. Overly positive tone backfired | arXiv 2602.15698 | US:239, 976 | C |
| 27 | Nyilasy (N=401) attitude: honest negation 3.39 > honest disclosure 2.49 > deceptive denial 2.12 | arXiv 2507.04352 | US:242, 978 | Cor: disclosure costs nearly as much as denial |
| 28 | Kapadia: expert-style financial advice beat AI-style on 9/10 outcomes labelled, 8/10 unlabelled | arXiv 2608.09019 | US:243, 979 | Cor |
| 29 | Ownership −0.85 to −1.0 (7-point scale) with AI writing help; style personalisation +0.43 | arXiv 2601.10236, N=176 | US:429-431, 982 | C |
| 30 | HN "down our throats" naming AI: 2/18/86/74 (2023–26) | Algolia | US:966 | Cor: ~4.8× in 2025, then flat |
| 31 | "AI slop": 385 → 3,214 → 7,660. ~15% about app features, ~45% about web content | Algolia | US:969 | Cor |
| 32 | Obsidian: AI plugins ~8.45% of 173.0M downloads. Copilot #5 (4.55M); Smart Connections #23 (1.30M). Local share of AI-plugin downloads 6–15%; ~82% of related-notes downloads | Revealed preference among AI seekers | US:184-199, 984, 1352-1385 [P] | Cor (not "~6%") |
| 33 | Smart Connections failure modes: re-embed loops (#496), startup freezes (#473, #646), 500 MB index for a 705 MB vault (#356), notification noise (#641), hidden status (#1244), local options paywalled (#1269) | Engineering failures | US:1406-1431 [P] | C |
| 34 | all-MiniLM-L6-v2: 90.9 MB fp32 / 23.0 MB int8. bge-micro-v2: 34.8 / 17.4 MB | Related notes | US:1433-1441 [P] | C |
| 35 | Embedding inversion recovers 92% of 32-token inputs exactly | arXiv 2310.06816 | US:1443-1447 | C |
| 36 | "Not downloading ~3 gigs for a budget app" | One HN commenter | US:401-402 | C (quote) |
| 37 | Tab-to-accept complaints (251-point HN thread): "impossible to … indent my code" | Editors | US:412-416 | C (quote) |
| 38 | Art. 50 applies from 2 Aug 2026. Omnibus 2026/1744: OJ 24 Jul, in force 27 Jul 2026. 50(2) grace to 2 Dec 2026 only for systems already on the market | AI Act | US:1238-1249, BC:1362-1381 | C |
| 39 | Guidelines 20 Jul 2026 (non-binding): autocompletion, recommenders and retrieval are outside 50(1); typed prompt-and-reply is inside; agents disclose at key steps (para 31); "obvious" read narrowly (45); terms or docs alone are not enough (38, 142); short labels (68) and code are outside 50(2); summaries and rewrites are inside (92); each new person is a first interaction (143) | Interpretation | US:1254-1311 [2nd] | Date C; "C(2026) 5054" and paragraph text U |
| 40 | Art. 99(4): up to €15M or 3%; the lower of the two for SMEs | Fines | US:1236 [2nd] | U vs the official text |
| 41 | GPAI: 10^23 FLOP indicative (guidelines 18 Jul 2025). A downstream modifier becomes a provider if its compute exceeds 1/3 of the original's; duties cover the modification only | Our training | US:1345-1348 | C; arithmetic Cor (§4.23) |
| 42 | EU PLD 2024/2853: software is a product; applies to products placed on the market after 9 Dec 2026 | Liability | BC:1337-1339 | C |
| 43 | Anthropic watermark from 2 Aug 2026 (SynthID-Text based; no opt-out). BI interviewed 4 users who cancelled; the company saw no rise in cancellations. Preprint: prose effects no larger than a seed change | Text marking | BC:1382-1415; arXiv 2609.09604 | C; cancellations anecdotal |
| 44 | Zed #6756 "ethical boundary" (+309) closed once `disable_ai` shipped. Local-model requests #15968 (+487), #4424 (+246) | Editor users | US:986 | C |
| 45 | "Off" bugs in Joplin, AFFiNE, AppFlowy, Outline: 0–41 reactions | Notes apps | US:985 | C (thin) |

## 3. Rules for us (merged after the gap-fills)

Each rule is written as *rule / test / evidence*. Source rule numbers are in brackets.

**R1. Nothing exists until the user asks; updates never change that.** [BC1+G9, US1]
- *Rule:*
  - Before the user starts the download, there is no model file, inference process, index or AI interface. The only exceptions are one Settings section and one palette entry.
  - No update, migration, reinstall or cleanup changes the AI setting or re-downloads the model.
- *Test:*
  - Fresh install, and upgrade with AI off: zero model bytes, no inference process, no request for the model, and zero AI entry points in a DOM and string audit.
  - Upgrade with AI on: AI stays on.
  - After "Remove model and data", relaunch, update and touch every surface: the model never returns.
- *Evidence:* Chrome (#16), Apple 18.3 (#8), the "off" bugs (#45).

**R2. One switch gates everything, side effects included, and new subsystems inherit it.** [BC2+G9, US2+G-4]
- *Rule:*
  - One switch hides every current and future surface and stops the model process.
  - Through a single gate in code, it also stops provenance writers, attribution, indexers and AI logging.
  - It can be toggled without limit.
  - No update moves an AI default toward more AI. A new subsystem reads the current choice instead of shipping its own default.
  - The switch is a promise, not a metric: only about 1% use it.
- *Test:*
  - Toggle the switch 20 times.
  - With it off: zero model marks, zero index activity and zero model-process time.
  - Run an upgrade test starting from off.
  - CI fails when a feature skips the gate registry.
- *Evidence:* Firefox 148 (#14), VS Code (#20), Zed (#44), OneDrive (#6).

**R3. The app is complete without the model, and AI never changes the price.** [BC3, US18-19+G-4]
- *Rule:*
  - No 1.0 feature moves behind AI.
  - The base price never rises because of AI.
  - If AI ever costs money, the no-AI option is shown with equal weight.
  - A working local capability is never put behind a paywall later.
- *Test:*
  - The 1.0 end-to-end suite passes with no model installed.
  - Visual baselines with AI off match 1.0.
  - Pricing copy review.
- *Evidence:* Microsoft 365 and the ACCC (#3), Canva and Workspace (BC:209-218, 397-403), Smart Connections #1269 (#33). Whether to ever sell AI separately is a business choice the data do not decide (US:1026-1029).

**R4. No AI chrome while idle; at most one offer; never nag.** [BC4, BC17, US3]
- *Rule:*
  - No button, badge, sparkle, pinned item, panel, tab or hotkey exists only to advertise AI.
  - AI appears only inside a control the user opened, as another way to fill it.
  - No banners, coach marks, "Try…" prompts, "New" badges or upsells.
  - The AI offer appears at most once outside Settings and never again after a decline. Whether that one offer may appear in first run is decision D2.
- *Test:*
  - Idle screens show 0 AI-only elements.
  - A 30-day simulation after a decline shows no prompt across restarts and updates.
- *Evidence:* Copilot entry points cut (BC:157-172), Snapchat (#5).

**R5. Name the function, never brand it, and disclose at the point of use.** [replaces BC12; US4+G-4, US6]
- *Rule:*
  - Controls use task verbs: "Write formula", "Suggest categories", "Filter by description".
  - Banned words: copilot, assistant, agent, agentic, magic, smart, "powered by", "AI-first".
  - Banned visuals: sparkle, wand, star and brain icons; shimmer and glow; mascots, avatars and personas.
  - "AI" appears only in the disclosure line and in Settings.
  - Each typed-request surface (filter, formula, change set) shows one plain line at each person's first use. A small note stays at the input, for example "Descriptions you type are read by the AI model on this computer". Finance surfaces repeat it.
  - The change-set Confirm step says that the on-device model proposed the changes.
  - Surfaces outside 50(1) show a source tag instead: name completion, related notes and category chips.
- *Test:*
  - Copy lint over `src/**` with an allow-list.
  - An assertion that every typed-request surface renders its disclosure.
  - Icon and token audit.
- *Evidence:*
  - Art. 50(1), 50(5) and the guidelines (#38–39).
  - The WSU study covered marketing copy only (#25). Kickstarter (#26). The "agentic OS" reaction (BC:129-141).
  - Disclosure costs some goodwill (#27). We accept that cost to avoid the larger one of being exposed later.

**R6. Plain page-level disclosure; never deny.** [US5+G-4]
- *Rule:*
  - Settings, About and the privacy page name the model, its size and licence, the open base model and the data provenance.
  - Marketing never says "no AI" or "AI-free" while a model ships.
  - This does not replace R5.
- *Test:* the disclosure is present in all three places; marketing review.
- *Evidence:* Nyilasy (#27); guidelines para 38; "Don't market 'no AI' as identity" (US:731).

**R7. Content never leaves the device and never trains anything, including our model.** [BC5+G9, US10]
- *Rule:*
  - Model features have no network path.
  - The terms contain no machine-learning licence over user content.
  - No workspace content enters our training data, and an auditable data manifest proves it.
  - Any future improvement programme is opt-in per item with a preview. It is never a legitimate-interest opt-out.
- *Test:*
  - The AI suite passes with the network off, and a packet capture stays empty.
  - The terms are linted for "train", "machine learning" and "improve our models".
  - The training manifest is audited.
- *Evidence:* Zoom, Adobe and WeTransfer reversed within days (BC:1005); LinkedIn and Meta resumed training (#9–10); Otter (#18, allegations).

**R8. Local must also mean protected.** [BC6+G9]
- *Rule:*
  - Embeddings, caches and prompt history exist only after opt-in. They are encrypted with the workspace key and exclude locked pages.
  - "Remove model and data" deletes them, and they stay deleted.
  - If the app removes the model to free disk space, it says so and leaves AI off.
- *Test:*
  - An encrypted workspace has no plaintext AI artefacts.
  - Nothing remains after removal, relaunch and update.
- *Evidence:* Recall (#2), embedding inversion (#35).

**R9. Model text is never data: programs, not answers.** [BC7+G9, US7-8]
- *Rule:*
  - Numbers, amounts, dates, categories and relations reach records only from a deterministic engine, or as a visible program the user accepts.
  - There is no path from free text to a cell.
  - The model never states policy, prices, tax rules, deadlines or how the app works in prose.
- *Test:*
  - An architecture check that model output reaches write paths only as typed tool calls validated by the Rust engines.
  - Property tests on those paths.
  - Each output round-trips through the non-AI editor.
- *Evidence:* Moffatt (#11), the WaPo test (#12), Kapadia (#28), the EU PLD (#42). The Play Store "math issues" figure was dropped because it concerns homework apps (US:983).

**R10. Preview, Confirm, one Undo; no outbound or irreversible tools.** [BC9, US9]
- *Rule:*
  - Changes appear as a readable diff, grouped by object with counts.
  - They apply only on Confirm and revert with one labelled Undo that survives a reload.
  - There are no tools that send, share, publish, export, permanently delete or move money.
  - Every mutating tool has a dry-run twin.
- *Test:* the tool registry is checked against an allow-list in CI; dry-run tests; an end-to-end test per change type.
- *Evidence:* YouTube's undisclosed enhancement (BC:318-328), GitHub (#19), Cursor (BC:427-435).

**R11. Provenance is accurate both ways and minimal when content leaves the app.** [BC8+G9, US9b/9c]
- *Rule:*
  - (a) Suggestions are visually distinct and have a distinct accessible name.
  - (b) Accepted spans carry metadata: origin, "suggested, accepted" and model version. No user or device identifiers. The metadata is kept in native export, and there is a "show suggested text" view.
  - (c) A mark is added only when the user explicitly accepts model output. Typed text, rule-based suggestions and anything done with the model off are never marked.
  - (d) Marks leave the app only where counsel says 50(2) requires them, with a preview before export. Single words, labels, formulas, filters and selections are never marked.
  - (e) The wording is "suggested" or "generated", never authorship.
  - (f) A local "report a bad suggestion" action exists.
  - (g) No covert statistical watermark unless counsel requires one. If it does, it is disclosed before the download.
- *Test:*
  - With the model off, zero marks.
  - Typing the suggested text by hand adds no mark.
  - A rule-based category reads "from your rule".
  - Accessibility-tree assertions.
- *Evidence:* VS Code (#20), Apple's return (#7), the watermark backlash (#43), Pew's 76% (#21).

**R12. Every surface must earn its place: low eagerness, remembered dismissals, silence when unsure.** [BC10, US16]
- *Rule:*
  - Each suggestion type has a confidence threshold and abstains below it.
  - Nothing proactive appears while the user is typing.
  - After N consecutive dismissals (default 3, tunable), that type stops on that surface, and the user is told once how to turn it back on.
- *Test:* unit tests for the dismissal counter; per-feature evaluation of abstain rate and precision.
- *Evidence:* Smart Reply was shown on about 11% of messages, by design (BC:1059). The value 3 is arbitrary (BC:1056-1060).

**R13. Deterministic first, the model for the remainder, the source shown.** [US17]
- *Rule:*
  - Rules, history and exact matches run first and work with no model.
  - Labels read "from your rule", "from past transactions" or "suggested".
- *Test:* unit tests on pipeline order; the no-model end-to-end run.
- *Evidence:* `types.ts:1176`; YNAB4 learned categories without LLMs (US:517-521).

**R14. Never replace a deterministic path.** [BC19]
- *Rule:*
  - AI only adds to the 1.0 path, and the 1.0 path stays the default.
  - The deterministic parser answers first, without waiting for the model.
  - Each surface has its own "interpret plain language" switch.
- *Test:* the 1.0 interaction tests pass unchanged with AI on; simple queries never wait on the model.
- *Evidence:* Ask Photos (#17).

**R15. Idle costs nothing; background work only for a feature that needs it.** [BC11, US13+G-4]
- *Rule:*
  - With AI on but unused, CPU, memory and battery match AI off within a budget, for example under 1 point of CPU.
  - The model unloads after a timeout, with a first-token latency budget for the reload.
  - Nothing runs while idle, in the background or on battery, except a job the user started or an index for a feature the user enabled.
  - Indexing:
    - incremental, with no rebuild on update, sync or restart;
    - throttled and pausable;
    - never blocks startup, typing or file creation;
    - shows status on request, with no stream of notifications;
    - size-budgeted against the workspace text;
    - encrypted.
- *Test:* an idle-parity scenario in the desktop performance spec; typing latency with the model loaded; an indexing soak test on a large vault.
- *Evidence:* Firefox 141 (#13), Smart Connections (#33), Ask Photos latency (#17).

**R16. Never take a key that already means something.** [BC16, US15]
- *Rule:*
  - Never claim Tab, Enter, Space, the arrow keys or a global shortcut by default.
  - The accept key is configurable and shown next to the suggestion.
  - Any other key dismisses the suggestion.
- *Test:*
  - A conflict test against `keymap.ts:428-439` and the grid keymap.
  - With a suggestion visible in a list, a table and code, Tab still indents and Enter still makes a new line.
- *Evidence:* the repository keymap; Tab complaints (#37). The fact-check's Tab-with-precedence variant becomes decision D4.

**R17. Writing suggestions are requested, not ambient; no multi-word prose in the first release.** [US14+G-4, BC-G10]
- *Rule:*
  - The first release completes only existing names: pages, tags, mentions and options.
  - If prose ever ships:
    - it is unchecked on the download dialog;
    - it appears only at the end of a block after a pause;
    - it offers at most one short clause;
    - it never appears in titles, code, tables, money fields or locked pages.
- *Test:* the default after download shows no prose ghost text.
- *Evidence:* the loss of ownership (#29), Smart Compose quotes (US:419-422), Art. 50(2) scope (#39).

**R18. Never summarise or rewrite other people's words as theirs.** [BC15+G9]
- *Rule:*
  - No summaries of imported mail, web clips, shared pages or notifications.
  - Summaries of the user's own content carry a label and a link to the source.
  - Before revisiting this, require all of: opt-in per source, a label, a link to the original, a warning and a report action.
- *Test:* the feature list contains no such summaries; summary components require a source link.
- *Evidence:* Apple (#7), Wikipedia (BC:437-447).

**R19. No bystanders.** [BC20]
- *Rule:*
  - Never record, transcribe, join or act in meetings, calls or shared threads.
  - Never use calendar or integration access to act on an event or a person.
  - Read other people's communications only when the user selects them in the moment.
- *Test:*
  - No capture or join tools in the registry.
  - An integration-scope review at every AI release. Calendar access already exists in `crates/emp-integrations/src/google/calendar.rs`.
- *Evidence:* Otter (#18; allegations only).

**R20. Short, factual model copy.** [US20]
- *Rule:* one line or a structured artefact. No greetings, exclamation marks, praise or first-person persona.
- *Test:* a lint of output templates; an output-length evaluation.
- *Evidence:* Kickstarter's tone finding (#26), Kapadia (#28).

**R21. Download honesty, and the smallest model for the job.** [US12+G-4, BC-G9]
- *Rule:*
  - Before downloading, show the exact size, the free space and the jobs it enables, each with an example.
  - The download starts only on a click, can be resumed or cancelled, and needs a second confirmation on a metered connection.
  - Offer the smallest tier first. Related notes gets its own model of 17–91 MB.
  - Optional: a managed-configuration key that blocks the download and deletes any model already present.
- *Test:* the stated size matches the bytes on disk within 1%; removal frees at least 99%.
- *Evidence:* Chrome (#16), the "~3 gigs" comment (#36), embedder sizes (#34).

**R22. Lead with the job; state privacy as a fact.** [US11+G-4]
- *Rule:* download screens and release notes describe tasks. "On this device" is stated as a fact, not used as the headline.
- *Test:* copy review.
- *Evidence:* Smart Connections' copy (US:1387-1404). The quantitative support is weak (#32).

**R23. Gate on quality; measure trust only locally.** [BC13+fc, US21]
- *Rule:*
  - Each feature has its own flag and goes first to opted-in testers, labelled "preview".
  - Release gates use held-out error rate, abstain rate and undo rate. Acceptance rate is never the target.
  - Local signals (kept after 60 s, undone within 60 s, mutes) are never transmitted.
  - A failing feature is removed, not improved in public.
- *Test:* the release checklist records the gate results; no telemetry endpoint exists.
- *Evidence:* Ziegler (arXiv 2205.06537) shows acceptance drives perceived productivity. METR (arXiv 2507.09089) shows perception diverging from outcome: an estimated −20% against a measured +19%.

**R24. When wrong, own it within days.** [BC14+fc]
- *Rule:* a changelog entry, plus a fix or an off switch in the next point release. Never blame the user's question.
- *Test:* an incident template exists; a disable flag can ship in a point release. Never remotely, because that would break R7.
- *Evidence:* BC:702-704, 1068-1069.

**R25. Legal duties are a release gate.** [BC21, US23]
- *Rule:*
  - Before EU release, counsel signs a per-feature Art. 50 mapping covering interaction, prose beyond standard editing, the label and code exclusions, and timing.
  - Features outside 50(2) ship first.
  - Counsel confirms the downstream-modifier position for GPAI and reviews PLD exposure.
- *Test:* the signed mapping is part of the release checklist.
- *Evidence:* #38–#42.

**R26. Open data for people who bring their own AI (P1).** [US22]
- *Rule:* data stays in open, exportable formats. CLI or MCP access is P1.
- *Test:* the existing export round-trip tests.

### Verdict on each element of the owner's working sketch

| Element | Verdict | Conditions |
|---|---|---|
| Grey ghost text, accepted with Tab | **Change; defer multi-word prose** | The first release completes existing names only. Prose follows R17 if it ever ships. The accept key is not Tab by default (R16) |
| Suggested values for empty DB fields | **Change** | Select, multi-select, status and tag only, from options that already exist. A chip on a focused empty cell, or an explicit "Suggest values for empty cells" command with a preview. Nothing is written until accepted. Never for number, money, date, formula, relation or free-text fields in the first release (relation and free text are disputed, §5). The source is shown |
| Plain-language filter bar becomes a real, editable filter | **Keep, with conditions** | The deterministic parser runs first, and the classic builder stays the default. Chips are previewed before they apply. Never invent properties. Explain zero results. Fall back to text search. A per-surface switch. R5 disclosure |
| Describe a calculation, get a formula with the engine's preview | **Keep, with conditions** | Insert the formula, never a value. Highlight the ranges it uses. The engine computes on real rows. Offer alternatives, or abstain when the request is ambiguous. The explanation is rendered from the formula. No live AI cell function. Provenance on the cell. R5 disclosure |
| Suggested categories for new transactions | **Change** | Rules and history first; the model handles only the remainder, at the import review step. The source is shown, with batch accept and inline edit. "Always categorise X as Y" creates a rule. Can be muted per account. "Uncategorised" stays valid. No inferred sensitive categories |
| Bigger requests as one previewed change set, one Confirm, one Undo | **Change** (keep the pattern, narrow the scope) | Invoked by the user only. No persona or "agent" label. A readable diff with counts and a size cap. Deletes need a separate confirmation; money accounts, amounts and dates need per-item confirmation. Nothing outside the workspace, and no meetings, calls or other people. When it cannot act reliably, it abstains and says so. The first release does structure and the user's own words, not generated paragraphs. Disclosure at Confirm. Undo survives a reload |
| Everything local; nothing leaves the device | **Keep, and make it structural** | No upload path. A network-off test suite. Visible offline status. Encrypted artefacts. No telemetry. The same holds for training (R7, R8). Local is not an Art. 50 exemption |
| AI off until the 1–3 GB download | **Keep, and strengthen** | No AI interface before the download. The download dialog is the only point of choice: a checkbox per surface, size, free space and jobs, smallest tier first. Removal stays removed. "Off" covers side effects. A separate small model for related notes |
| *(missing)* Global switch, provenance, dismissal memory, release gates, deterministic default, no-bystander boundary, legal mapping | **Add** | R2, R11, R12, R23-24, R14, R19, R25 |
| *(new)* Related notes by meaning | **Add as a first-release candidate** | An on-demand "Related" section that inserts nothing and shows the shared passage. A multilingual quality gate. Indexing per R15. Removed together with its model (US:1482-1492) |
| *(implicit)* Branding | **Do not brand** | The model's name appears only in Settings, About and the disclosure link. No persona |

## 4. Corrections and overclaims removed

1. **"Regulators never act on wrong outputs":** removed. Moffatt is a tribunal finding (confirmed). Regulators' action on LinkedIn and Meta delayed default-on training by about 11–14 months; it did not reverse it (BC:1287-1293).
2. **"Data mistakes are fixed fast":** true only for wording (Zoom, Adobe, WeTransfer, Slack). Real default-on training outlasted the pauses (BC:1028, 1292).
3. **"'AI' as a verb survives"** (the Notepad rename): unsupported. Critics called it cosmetic, and Cursor and YouTube drew backlash precisely for not disclosing (BC:1030-1033).
4. **Microsoft revenue as counter-evidence:** the growth was mechanical, driven by the price rise, while subscriber growth slowed (BC:992).
5. **"No 'AI' in UI strings"** (BC12, US4): replaced by "no branding, plus one factual disclosure". WSU tested marketing copy, not labels (BC:1011, 1432; US:1458).
6. **"Disclosure earns trust":** wrong. The favourable comparison was against honest negation. Disclosure is close to deceptive denial on purchase intent: 2.04 against 1.95 (US:978).
7. **"Down our throats doubled":** it was about 4.8× from 2024 to 2025, then flat. About 40% of the 2025 jump in "disable AI" mentions was the Zed config key (US:966-967).
8. **"Slop is the fastest-growing complaint about app AI":** only about 15% of slop mentions concern app features (US:969).
9. **"About 6% of Obsidian AI downloads are local":** the range is 6–15%; for related-notes plugins it is about 82% (US:984, 1361).
10. **Play Store "Math issues: 36,353":** dropped, because it concerns homework apps (US:983).
11. **"SiYuan +3 shows thin demand for DB autofill":** unsupported. Repos like that rarely react, and Notion sells the feature (US:987, 1030).
12. **Kapadia "9/10 even without labels":** it was 8/10 (US:979).
13. **AIES 2026 AI-washing:** exploratory interviews, not a consumer study (US:980).
14. **Shift poll "date inconsistent":** resolved. There are two separate surveys (this pass).
15. **Harris/Quad "73% want on/off":** not found. The confirmed figure is 74% open to AI recommendations if they can easily ignore or turn them off (this pass).
16. **Firefox 141 as a tab-grouping CPU case:** the cause was semantic search, fixed by an ONNX port, and the 130% figure was not reproduced (this pass). The lesson about local inference cost stands.
17. **Chrome's "silent" download:** the file, its re-download and the off toggle are confirmed. "Silent for everyone" is contested.
18. **Ask Photos:** the quote says "latency, quality and ux", not "speed".
19. **The VS Code quote** is actually "it should not be on when disableAIFeatures is on and it should not be reporting changes that were not done by AI". There were two causes: a deliberate default change and a bug (US:1116-1125).
20. **VS Code `disableAIFeatures`** did not cover attribution in 1.117–1.118 (US:1188-1190).
21. **Smart Connections** sent embeddings to OpenAI by default before v2 (early 2024), so part of its download count predates local (US:1377-1384).
22. **"The privacy cohort reacted hardest"** is true of attitude, not behaviour (BC:1234-1236).
23. **GPAI arithmetic** (US:1345-1348): "1.5B × 10T ≈ 9×10^22, near 10^23" assumes training from scratch. For a fine-tune, compare the fine-tune's compute with one third of the base model's compute.
    - My 6ND arithmetic: a 1.5B base on 36T tokens is about 3.2×10^23, and one third of that is about 1.1×10^23.
    - A 100B-token fine-tune is about 9×10^20. Even 1T tokens of continued pre-training is about 9×10^21.
    - Distillation and cumulative modifications are unresolved. Counsel must confirm.
24. **Duolingo:** read only as "no visible short-term effect" (BC:1012).
25. **Meta/EC as evidence about "cannot remove":** only AGCM's July 2025 opening concerned placement (BC:1000).
26. **The 1% kill-switch use** measures opting out of AI that was on by default. It does not predict opt-in to a download (BC:1227-1228).
27. **Nielsen's "AI aesthetic"** (beige, orange, serif) is a personal association and disputed (US:990). The sparkle and shimmer ban rests on other evidence.
28. **safety1st's rename:** the sparkle icon stayed and the complaints stopped, so the word drew them, not the icon (US:988).

## 5. Contradictions

**Within these files (resolution adopted):**

| Topic | A | B | Resolution |
|---|---|---|---|
| Ghost-text default | BC §6: off even after the download | BC-G10: unchecked on the dialog; US14: separate opt-in; US-G-4: defer prose entirely | Names only in the first release (R17) |
| Tab to accept | BC16, US15: never Tab | BC fact-check: Tab is learned behaviour; precedence rules could make it safe | Non-Tab by default, configurable; user-test it (D4) |
| First-run offer | BC17: never in first run | US3, §7: one skippable mention | D2: recommend none |
| Suggestion styling | BC8: visually distinct | US6: same neutral style as rule-based suggestions | Neutral style, no sparkle, always a source tag and a distinct accessible name |
| DB suggestions | BC §6: relations allowed, no free text | US verdict 2: one suggestion for a focused text cell, never relations | Select, status and tag only; both excluded |
| Background work | BC11: none unless the user started it | US13 (reworded): indexing allowed for an opted-in feature | R15 takes the reworded rule, with failure-mode tests |
| Change-set verdict | BC: keep with changes | US: change | Same substance; recorded as Change |
| Price | BC3, US19: never charge for AI | US fact-check: the evidence supports only "never raise the base price" | R3 plus D5 |
| Branding words | US4 bans "copilot" | Smart Connections calls itself an "AI link discovery copilot" and is the top local plugin | Keep the ban. The evidence is mixed, and those users are self-selected seekers |
| Provenance on export | Sibling respected-patterns G1: provenance must survive export | US-G-1: outbound marks act as a "scarlet letter" | Only what counsel requires, with a preview (R11d) |
| Art. 50(1) "obvious" | Sibling G1: the filter bar is "obvious from context" | The guidelines read "obvious" narrowly | Disclose (R5) |

**With other tracks:**
- **"Native and agentic":** invoked, previewed and undoable behaviour is supported. The word "agentic" drew backlash by itself (Windows, Nov 2025), and agents must disclose at key steps. Agentic in behaviour, never in copy.
- **"Beat 20B" and the training track:**
  - Per-feature quality drives acceptance.
  - Several jobs need no generator: rules, a 17–91 MB embedder, engine validation.
  - This weighs against one 1–3 GB generator for everything.
- **Training data:** R7 bans user content from training forever, backed by a manifest. Any "learn from usage" plan conflicts.
- **Evaluation track:** with no telemetry, gates must rest on offline held-out sets and opted-in testers. Acceptance rate is not a valid target (Ziegler vs METR).
- **Earlier `research/ux.md`:** the owner rejected its side chat panel, and this track agrees.
- **Sibling `native/ambient-ux.md`:** consistent on low eagerness, grounded suggestions, related pages via small embeddings reranking BM25, and an encrypted index.
- **The 6 GB VRAM target** pulls toward a bigger model. R15 and R21 pull toward small and idle-neutral.
- **Model identity:** name, licence and base in Settings and About fit R6. A named model persona in the working UI conflicts with R5.

## 6. Risks and open questions

1. **Legal (high).**
   - The Art. 50 paragraph-level readings come from a third-party copy, and the document number is unverified.
   - Unresolved: whether metadata-only marking is "detectable" enough for a local app; how disclosure applies to a second person on the same device (para 143); PLD exposure for software placed on the market after 9 Dec 2026.
   - The fine figures are unverified against the official text.
2. **Under-discovery.** Off by default with no nagging means low use. This is acceptable only because R3 keeps the app complete without AI. The owner should accept it explicitly (D15).
3. **Download size against benefit.** A first release built on small models avoids most of the "3 gigs" objection.
4. **Quality of a 1–2B model.** Weak features are called "slop" even when opt-in. The R23 gates must be able to say no.
5. **Evidence quality.** HN skews sceptical, and the polls are self-selected or vendor-run. The theme-coding shares were not re-run (US:1056). There is almost no hard churn data. Test with the owner's own testers before building.
6. **Embedding inversion.** An unencrypted index is content, so R8 is mandatory.
7. **Provenance bugs.** As VS Code showed, a provenance bug is itself a scandal. R11(c) needs property tests.
8. **Bystanders via integrations.** Calendar access exists, so any future meeting feature must pass R19.

## 7. Decisions only the owner can make (recommended defaults)

| # | Decision | Recommended default |
|---|---|---|
| D1 | 1.0 groundwork (gate registry, provenance fields, copy lint) | **None in 1.0.** Add them in the first AI release as additive changes. The architect must confirm that provenance can be added to the block schema without a breaking migration (unverified) |
| D2 | Where the AI offer appears | Settings, one palette entry and one release-note line. **No mention in first run and no in-app prompt.** Alternative: one dismissible in-context offer, shown once |
| D3 | Features in the first release | Filter bar, formula, categories (rules first), related notes, name completion, and a change set limited to structure. Defer prose ghost text and generated paragraphs |
| D4 | Accept key | Configurable, not Tab by default. User-test Tab with precedence rules (plain paragraphs only, after a minimum visible time) before deciding |
| D5 | Price | AI is free and never a reason to raise the base price. Never paywall a local capability later. Whether to ever sell AI separately can wait; if it is sold, show the no-AI option with equal weight |
| D6 | Training data and an improvement programme | Never use workspace content. No programme at launch; any later one is opt-in per item with a preview |
| D7 | Text marking | Visible metadata only. No covert watermark unless counsel requires one, and then disclosed before download |
| D8 | EU availability | Only after counsel signs the Art. 50 mapping and the GPAI modifier position. Do not ship outside the EU first as a way to defer this |
| D9 | Downloads | A small separate model for related notes and a separate generator. Smallest tier first. Include the managed-configuration block key |
| D10 | Naming | Model name, creator, base and licence only in Settings, About and the disclosure link. No persona. Never "agent", "agentic", "copilot" or "AI-first" |
| D11 | Metrics | No telemetry. Offline gates, plus testers who share local reports by hand |
| D12 | Change-set limits | User-invoked only. Deletes need a separate confirmation; money amounts and dates need per-item confirmation. A size cap set by the architect. Structure and the user's own words only |
| D13 | Scope of DB suggestions | Select, multi-select, status and tag from existing options only |
| D14 | Dismissal threshold | 3 per surface, tunable, with a visible way to turn suggestions back on |
| D15 | Low discovery | Accept it. Judge success by the trust and quality gates, not by adoption |

## 8. Re-verification (this pass, 2026-12-15)

No request contained the owner's name, the product name or the model name.

| # | Claim (supports) | Prior | Result | Sources |
|---|---|---|---|---|
| V1 | Firefox kill switch used by ~1% / ~3% (R2, D15) | U | **Confirmed as reported**; a single original report of the CEO's statement | thenextweb.com/news/mozilla-firefox-ai-kill-switch-1-percent-smart-window-vpn |
| V2 | Moffatt v. Air Canada (R9) | U | **Confirmed**: 2024 BCCRT 149; amounts as in #11 | decisions.civilresolutionbc.ca; americanbar.org; mccarthy.ca |
| V3 | Otter.ai suit (R19) | U | **Filing and consolidation confirmed**. No merits ruling. Otter says users must obtain permission | npr.org 2025/08/15; theregister.com 2025/08/18; courtlistener |
| V4 | Chrome ~4 GB download (R1, R21) | S | **Confirmed with nuance**: heise could not reproduce it; Google says use triggers it | malwarebytes.com; ghacks.net 2026/05/06; heise.de/-11285401; androidauthority.com |
| V5 | Ask Photos pause, merge and toggle (R14) | S | **Confirmed**; wording corrected ("latency") | engadget.com; techcrunch.com 2025/06/26 and 2026/03/10 |
| V6 | Art. 50 dates and the Omnibus (R5, R11, R25) | 2nd | **Confirmed**; one firm's 2027 table is an outlier. Guidelines dated 20 Jul 2026. The number C(2026) 5054 is **still unverified** | whitecase.com; ropesgray.com; goodwinlaw.com; fpf.org |
| V7 | Watermark backlash (R11g, D7) | Preprint only | **Confirmed**. Cancellations are anecdotal. Preprint metadata confirmed | gizmodo.com; inc.com; betanews.com; arXiv API |
| V8 | Pew 2025 (R4, R6) | Partly U | **Corrected**: 50%, 10%, 37% and the majority wanting control confirmed; 61% not found | pewresearch.org 2025/09/17 |
| V9 | Shift poll | Inconsistent | **Corrected**: two separate surveys | ppc.land; studyfinds.org |
| V10 | Harris/Quad | U | **Corrected**: 74% confirmed; 73% not found | press release, 17 Nov 2026 (finviz/webull) |
| V11 | DuckDuckGo poll | C | **Confirmed** | techspot.com 111091; tweaktown.com 109898 |
| V12 | LinkedIn training (R7) | S | **Confirmed for the EU group**; the UK is **still unverified** | dataprotection.ie; theregister.com 2025/10/27 |
| V13 | Meta EU training (R7) | S | **Confirmed** | theregister.com 2025/05/22; taylorwessing.com; freshfields.com |
| V14 | Apple summaries return (R11, R18) | S | **Confirmed**. One outlet says on by default | macrumors.com 2025/07/22; appleinsider.com; 9to5mac.com |
| V15 | WaPo tax test (R9) | Cor | **Corrected**: per-product split; ~16 questions | accountingtoday.com; taxpayeradvocate.irs.gov |
| V16 | GPAI thresholds (R25, D8) | PK | **Confirmed**; arithmetic corrected (§4.23) | digital-strategy.ec.europa.eu FAQ; orrick.com; cms.law |
| V17 | EU PLD from 9 Dec 2026 (R9, R25) | S | **Confirmed** | europarl.europa.eu; reedsmith.com |
| V18 | Firefox 141 CPU (R15) | Disputed | **Corrected**: semantic search was the cause; fixed in 143 | bugzilla.mozilla.org 1982278 |
| V19 | arXiv 2602.15698, 2507.04352, 2310.06816, 2609.09604 | P/S | **Metadata confirmed** | export.arxiv.org |
| V20 | Tab always consumed (R16) | C | **Confirmed**: `keymap.ts:428-439` | repo |
| V21 | Deterministic category confidence (R13) | C | **Confirmed**: `types.ts:1176` | repo |

**Still unverified:**
- heise's report that 18.3.1 re-enabled Apple Intelligence.
- Whether the UK was in LinkedIn's November 2025 rollout.
- Pew's 61%.
- Whether GitHub shipped a way to block Copilot PRs.
- Whether Microsoft 365 Copilot auto-install resumed after June 2026.
- Thele's status after refiling.
- The ICO's action on Snap.
- Recall's general-availability date.
- WP VIP's 60% and the SellCell figures.
- The wording of the Notion/Fireworks incident.
- YouTube's creator opt-out.
- The Art. 50 paragraph text and fines in the official texts.
- Whether metadata-only marking satisfies 50(2) for a local app.
- The Tom's Hardware headline "one third of consumers reject AI on their devices". Seen, not opened. Probably the Circana figure in `docs/design/PROGRAMME-v3.md:592`.

**Notes for the main session:**
- Memory was not used. The only note (the 1.0 pause) is not relevant.
- Learned this session: WebSearch worked on 2026-12-15 and the arXiv export API is reachable. The proxy still refuses many news hosts.
