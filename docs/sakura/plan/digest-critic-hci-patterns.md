# Digest: HCI research and respected product patterns (critic track)

Written 2026-12-15 for the lead architect. Sources digested in full, including their Fact-check and Gap-fill sections
(precedence applied: Gap-fill > Fact-check > body):

- **H** = `research/critic/hci-research.md` (1,676 lines). Body §0-§15; Fact-check L1065-1208; Gap-fill L1210-1676.
- **RP** = `research/critic/respected-patterns.md` (1,563 lines). Body §0-§9; Fact-check L788-919; Gap-fill L923-1564.

Citations use `H:L123` / `RP:L123` for line numbers. Status words: **confirmed** (primary text or abstract read by a
checker, or several independent outlets agree on the same quoted text), **corrected**, **unverified**. 
Re-checks done in this pass are in 2b; hosts refused: pubmed.ncbi.nlm.nih.gov,
www.mmi.ifi.lmu.de, digital-strategy.ec.europa.eu. WebSearch worked; arXiv export API worked.

---

## 1. Bottom line

1. The strongest finding is that **people cannot tell whether AI helped them**: METR's experienced developers were 19%
   slower while believing they were 20% faster (arXiv 2507.09089, confirmed). Self-report, satisfaction and acceptance
   rate cannot be the ship gate; the product's structure, not user vigilance, has to catch errors.
2. **A better model makes the remaining errors more dangerous**, because complacency and automation bias rise with
   reliability and hit experts too (Parasuraman & Manzey 2010 abstract, re-verified; Dratsch 2023: very experienced
   radiologists fell from 82% to 45.5% under wrong AI advice, re-verified). The owner's ambition for a much stronger
   1-2B model does not relax any rule below; it raises the stakes of the structural checks.
3. "Never wrong data" must be restated as two guarantees: **the model never asserts a value** (numbers come from engines,
   verbatim source spans or deterministic resolvers) and **every proposed structure is shown in a form cheaper to check
   than to produce** (filter chips, formula + read-back + row preview). The engine computes the wrong intent perfectly,
   so read-back, inferred-slot marking and app-side ambiguity handling are required (H:L268-287, H:L1548-1565).
4. **Best-supported surfaces: programs, not answers.** Plain-language filter and formula-from-description (with engine
   preview) are KEEP in both files; formula-bar repair/completion is the best first use of a small model (FLAME;
   H:L1365-1378). Suggested field values, categories and change sets are CHANGE. AI prose ghost text is the most
   contradicted element: drop it as a default; ship workspace-grounded completion as ordinary deterministic autocomplete.
5. **Anger in 2024-2026 was mostly about consent where scope or cost was large** (defaults flipped, bundling, price,
   silent multi-GB downloads, generated text in authoritative slots). Narrow, validated, free, local help was tolerated
   even on by default (JetBrains 100M local completion; Smart Compose) (RP:L1173-1198). Our 1-3 GB download fails the
   "small" test, so the explicit download dialog stands.
6. **Kill switches buy trust, not usage**: about 1% of Firefox users flipped it, 3% disabled some features
   (re-verified, multi-outlet). Build one master switch that hides every offer and covers future features.
7. **No telemetry ever** (`docs/SPEC.md:2034`, `docs/BRAINSTORM.md:427`) removes the A/B evaluation route JetBrains
   relied on. Gates must be offline ground-truth sets, timed lab tasks and dogfooding; on-device counters stay local.
8. **EU AI Act Art. 50 applies to a post-1.0 local AI feature from day one** (applies since 2026-08-02; omnibus grace
   only for systems on the market before that date, and it ended 2026-12-02 anyway). Generated prose needs
   machine-readable marking; programs, choices among the user's own data and standard editing are probably outside
   50(2). Proposed mechanism: provenance metadata that survives export, no hidden watermark. Needs counsel.
9. Pick features where checking is far cheaper than doing (Vasconcelos 2023); a model-filled empty cell costs as much
   to check as to find, so nobody checks it. Read-backs serve verification, not skill (Gajos & Mamykina 2022).
10. Writing suggestions shift opinions and homogenise text, and **warnings do not stop the shift** (Williams-Ceci,
    Sci. Adv. 2026, N = 2,582). Small models cannot detect ambiguity (CLAMBER, AMBROSIA), so the app must, via a phrase
    list, schema clashes and disagreement among executed candidates, with convention chips. Most numeric gates in both
    files are invented proposals; calibrate them on baselines.

---

## 2. Key facts and numbers

### 2a. Table (value, setting, source, status after fact-check, gap-fill and this pass)

| # | Value | Setting | Source | Status |
|---|---|---|---|---|
| 1 | +19% time with AI; forecast -24%; believed -20%;; <44% of generations accepted | 16 experienced OSS devs, 246 issues, own repos, 2025 | arXiv 2507.09089; H:L661, H:L1087; RP:L811 | confirmed |
| 2 | Follow-up: 57 devs, 800+ tasks, 143 repos; METR calls it a poor proxy (selection); redesign Mar 2026; point estimates -18% / -4% | METR uplift update 2026-02-24 | METR blog (via search) | existence and selection caveat confirmed; point estimates unverified |
| 3 | beta -0.69 (confidence in AI) vs +0.26 (self-confidence) on critical thinking | 319 knowledge workers, self-report, cross-sectional | Lee et al. CHI 2025; H:L389-399, H:L1088 | confirmed |
| 4 | Proactive help +12.1% / +18% / +11.6% tests passed; Persistent Suggest preferred by 47% (vs 90% Suggest, 80% Suggest+Preview) | 65 **students** (novices) | Chen et al. CHI 2025, arXiv 2410.04596; H:L505-516, H:L1089 | confirmed; novice-only |
| 5 | Interpretation time 34.5 s / 19.8 s / 18.7 s | N = 18 within-subjects | Pu et al. arXiv 2502.18658 v4; H:L519-533 | confirmed |
| 6 | "Verifying suggestion" 22.4% of session; AI states 51.5%; waiting 4.2% | 21 programmers | CUPS arXiv 2210.14306; H:L578-583 | confirmed |
| 7 | Hide 25.3% of suggestions with 94.7% guarantee; acceptance-as-reward lowered quality | retrospective, logs of 535 programmers | CDHF arXiv 2306.04930; H:L675-680, H:L1092 | confirmed; simulation, not live |
| 8 | Acceptance rate best predicts perceived productivity (rho = 0.24); persistence measures weaker; Copilot acceptance 27% | 2,047 survey responses matched to logs | Ziegler et al. MAPS 2022, arXiv 2205.06537; RP:L1200-1247 | confirmed (full text) |
| 9 | Explanations "increased the chance that humans will accept the AI's recommendation, regardless of its correctness" | 3 datasets, AI accuracy comparable to humans | Bansal et al. CHI 2021, arXiv 2006.14779 | **upgraded to confirmed** (abstract, export API) |
| 10 | Confidence-based highlighting "substantially increases the rate at which users spot incorrect information" | consumer product search, LLM vs search | Spatharioti et al. arXiv 2307.03744 | confirmed; **contradicts** its use in H rule 7 |
| 11 | Highlighting lowest-probability tokens: no benefit; highlighting likely-edited tokens: faster, preferred | 30 programmers | Vasconcelos et al. arXiv 2302.07248; H:L341-344 | confirmed (abstract) |
| 12 | Designs that cut over-reliance most got the least favourable ratings | N = 199 | Bucinca et al. CSCW 2021, arXiv 2102.09692; H:L314-319 | confirmed |
| 13 | First-person uncertainty reduced over-reliance, not eliminated; impersonal hedges n.s. | N = 404, preregistered | Kim et al. FAccT 2024, arXiv 2405.00623 | confirmed |
| 14 | Opinionated assistant shifted written opinions and later attitudes; 10% noticed bias when it agreed with them, 30% when it disagreed | N = 1,506; same-session attitude survey | Jakesch et al. CHI 2023, arXiv 2302.00560; H:L1100 | confirmed |
| 15 | Biased autocomplete shifted attitudes; warnings before or after exposure did not mitigate | 2 preregistered studies, N = 2,582 | Williams-Ceci et al., Sci. Adv., 2026-03-11, DOI 10.1126/sciadv.adw5578 | **upgraded to confirmed** (abstract quotes; full text unread) |
| 16 | Captions with suggestions shorter, fewer unpredicted words, fewer adjectives; speed gain shrinks for fast typists | N = 109, 1,308 captions | Arnold, Chauncey, Gajos IUI 2020 | **confirmed** |
| 17 | Acceptance 25% (India) vs 19% (US); homogenised toward Western style; **interface was grey inline text accepted with Tab** | 118 participants | Agarwal et al. CHI 2025, arXiv 2409.11360; H:L1102 | confirmed (full HTML) |
| 18 | Next-sentence suggestions: no gain; paragraph scaffolding helped non-regular writers; ownership fell moderately | N = 131 | Dhillon et al. CHI 2024, arXiv 2402.11723 | confirmed |
| 19 | Acceptance 14.8%; non-native writers accept more, authorship OR 0.42; tau = -0.28 accepts vs authorship; list UI, use not quality | N = 156 | Buschek et al. CHI 2021, arXiv 2101.09157; H:L1420-1434 | confirmed (full text) |
| 20 | Rec + explanation: decisions up, learning none (0.206 vs 0.189); explanation only: learning 0.342 vs 0.138 (p = 0.0007) | always-correct simulated AI, nutrition task, n = 251/268/221 | Gajos & Mamykina IUI 2022, arXiv 2202.05402; H:L1463-1483 | confirmed (full text) |
| 21 | Quiz -15.4% (4.15 of 27 points), d = 0.738, p = 0.010; no significant speed-up; 3 of 6 patterns preserve learning | n = 52, crowd platform, assistant GPT-4o | Shen & Tamkin arXiv 2601.20245 **v3** (2026-11-23); H:L1104 | **corrected** (was "17%", "50% vs 67%") |
| 22 | GPT Base +48% on practice, -17% on exam; GPT Tutor largely removed harm | ~1,000 Turkish HS students | Bastani et al. PNAS 2025 122(26) | **upgraded to confirmed** (Wharton, SSRN, PsyPost); "+127% tutor" still unverified |
| 23 | Ambiguity yes/no: ChatGPT 54.25% acc; Llama2-70B F1 34.27; small models flag most queries ambiguous | ~12K queries; GPT-4 not tested | CLAMBER ACL 2024, arXiv 2405.12063; H:L1240-1248 | confirmed (full text) |
| 24 | Recall on ambiguous questions: GPT-4o 27.1, Llama3-70B 30.7; all readings found 0.4% (GPT-4o), max 1.9% | 846 DBs, 4,242 questions | AMBROSIA NeurIPS 2024 D&B, arXiv 2406.19073; H:L1250-1271 | confirmed (full text) |
| 25 | 60M FLAME beats 2021-22 Codex in 10 of 14 repair/completion settings; tokenizer and dedup drive results (global dedup -30 pts); **not NL-to-formula** | Excel formulas only | arXiv 2301.13779; H:L1317-1338 | confirmed; scope corrected |
| 26 | fCoder-Small 60M 65.5% EM / 70.4% exec vs GPT-3.5 10-shot 21.4%; **6.7% EM when table shifted one cell** | 70,799 NL-formula pairs, tables at A1 | NL2Formula EACL 2024, arXiv 2402.14853; H:L1340-1350 | confirmed (full text) |
| 27 | GPT-4o 18.35%; Llama-3-70B 1.32%; Excel experts 71.33% | 912 real forum tasks | SpreadsheetBench, arXiv 2406.14991; H:L1352-1358 | confirmed |
| 28 | 100M INT4 local model; avg time-to-show 150 ms; on by default, bundled; "only 1% of valuable suggestions" lost to validity filters; Tab conflicts -> remappable key + delay; no significant rise in undo | JetBrains IDEs, millions of users | arXiv 2405.08704; H:L1382; RP:L1093 | confirmed (full text) |
| 29 | Clicks on traditional result 8% with AI summary vs 15% without; links inside summary ~1% | ~900 US adults' browsing, March 2025 | Pew short read 2025-07-22 | **confirmed** (26% vs 16% session-end is page-level) |
| 30 | 50% more concerned than excited; 76% say telling AI-made content apart matters; 53% not confident they can | n = 5,023, June 2025 | Pew 2025-09-17 | confirmed incl. 53% |
| 31 | ~1% of Firefox users turned on the AI block; ~3% disabled some features | CEO interview (CNET), June 2026 | TNW 2026-06-12, mezha.ua, PiunikaWeb | **confirmed**, one underlying interview |
| 32 | Firefox "Blocked" state: "any models already downloaded are removed"; each feature starts "Available" (not opt-in) | Firefox main-branch strings | RP:L815 | confirmed (primary strings) |
| 33 | Art. 50 applies from 2026-08-02; 50(2) machine-readable marking of synthetic text; not where the system "performs an assistive function for standard editing or does not substantially alter the input data or the semantics thereof" | Reg. (EU) 2024/1689; Commission guidelines 2026-07-20 | Commission guidelines (snippets); arXiv 2609.09604; RP:L967 | confirmed (regulation text not fetched) |
| 34 | Omnibus provisional agreement 2026-05-07: 50(2) deadline moved to 2026-12-02 for generative systems already on the market before 2026-08-02 | law-firm alerts | search snippets | date confirmed; scope and formal adoption unverified |
| 35 | Excel `COPILOT()` docs: use native formulas (SUM, AVERAGE, IF) for any task requiring accuracy or reproducibility, incl. numerical calculations | Microsoft support page | Microsoft support (via search) | **upgraded to confirmed** |
| 36 | Automation bias in naive and expert users, "cannot be prevented by training or instructions"; complacency not removed by practice | integrative review | Parasuraman & Manzey, Human Factors 52(3), 2010 | **confirmed**; nuance: failure-experience training cut omission errors (Bahner 2008) |
| 37 | Wrong AI BI-RADS suggestions: inexperienced ~80% -> <20% correct; very experienced 82% -> 45.5% | 27 radiologists, 50 mammograms | Dratsch et al., Radiology, 2023-05-02 | **confirmed** |
| 38 | Polymorphic warnings resisted habituation (fMRI); field: adherence dropped less with polymorphic warnings; attention dropped over a 5-day week; "attractors" made informed decisions 2-3x more likely | lab fMRI, eye-tracking, field | Anderson CHI 2015; Vance MISQ 2018, CHI 2017; Bravo-Lillo SOUPS 2013/14 | **confirmed** (was [M]) |
| 39 | People chose imperfect algorithms far more when they could modify them, even slightly, "and they performed better as a result"; preference insensitive to modification size | forecasting experiments | Dietvorst, Simmons, Massey, Mgmt Sci 64(3) 2018 | **corrected** (H:L371 said forecasts got worse) |
| 40 | +15% resolutions/hour (QJE, arXiv v2); experts "small gains in speed and small declines in quality"; +14% average and +34% novices are from the 2023 NBER WP | 5,172 support agents | arXiv 2304.11771 v2; NBER w31161 | **corrected attribution** (H:L665 gave 14% as QJE) |
| 41 | Rules out earnings/hours effects > 2% two years after launch (current NBER w33777, retitled "Still Waters, Rapid Currents"); earlier 2025 BFI version said > 1% | ~25,000 Danish workers | NBER w33777; BFI WP 2025-56 | **resolved**: 2% is current |
| 42 | Outside frontier: 19 points less likely correct; inside: 12.2% more tasks, ~25% faster; quality +40% (WP) vs ~32% (one HBS summary) | 758 BCG consultants | Dell'Acqua et al., Org. Sci. 37(2) | 19 pts and speed confirmed; quality figure unresolved |
| 43 | Smart Compose banned gendered pronouns; <1% of predictions affected; launched with ban | Gmail | Reuters, NPR, Engadget 2018-11 | **upgraded to confirmed** |
| 44 | `disable_ai` global switch announced 2025-07-23 (Preview), Stable ~07-30; onboarding switch announced as a plan | Zed | zed.dev/blog/disable-ai-features (via search); RP:L818 | setting and date confirmed; onboarding shipping unverified |
| 45 | Apple summaries back in iOS 26 beta 4 (2025-07-22): per-category controls, italic, labelled; News default disputed | iOS 26 | MacRumors, 9to5Mac | partially confirmed; RP's "opt-in per category" is contested |
| 46 | "AI" in descriptions lowers purchase intention via emotional trust; stronger for high-risk products; finance examples only in secondary coverage | 6 experiments, >1,000 US adults, 8 categories | Cicek, Gursoy, Lu 2024, DOI 10.1080/19368623.2024.2368040 | finance example still unverified in the paper |
| 47 | Adenoma detection 28.4% -> 22.4% after AI exposure; Norwegian prospective null (Pedersen et al., Endoscopy 2026;58(9):1003-1014) | observational / prospective | Lancet GH 2025; LinkedIn posts only for the null | Budzyn numbers widely reported; Norwegian study still unverified |
| 48 | Placebic explanations produced trust similar to real ones | N = 30, CHI EA 2019 | Eiband et al., DOI 10.1145/3290607.3312787 | still unverified (paper host refused; only question confirmed) |
| 49 | Large providers began marking generated text after 2026-08-02; preprint: one vendor's watermark SynthID-based, no opt-out, quality effect small | preprint, cs.CY | arXiv 2609.09604 v1 (abstract re-read); TNW, Campus Technology, Artificial Lawyer | marking: several outlets; SynthID/no-opt-out: preprint only |

### 2b. RE-VERIFY (load-bearing claims that were (S), [M], unverified or unverifiable)

| Claim (what rests on it) | Result 12-15 |
|---|---|
| Williams-Ceci: warnings do not stop opinion shift (R17, prose off) | confirmed (abstract quotes; full text unread) |
| Parasuraman & Manzey: bias in experts, not fixed by training (R22, R23) | confirmed wording; nuance: failure-experience training cut omission errors |
| Dratsch: experts also follow wrong AI (bottom line 2) | confirmed |
| Habituation / polymorphic warnings / attractors (R22) | confirmed (was [M]) |
| Bansal: explanations raise acceptance of wrong answers (R3) | confirmed (abstract) |
| Spatharioti: confidence highlighting helps (R10, R11) | confirmed; contradicts H's use |
| Pew 8% vs 15%, 1% (R4) | confirmed |
| Pew 76% / 53% (R32) | confirmed |
| Firefox ~1% / 3% (R26) | confirmed, one underlying interview |
| Excel `COPILOT()` "use native formulas for accuracy" (R1, R2) | confirmed |
| Art. 50 applies 2026-08-02; 50(2) standard-editing exception (R33, R34) | confirmed via guidelines/preprint, regulation text not fetched |
| Omnibus grace to 2026-12-02, legacy systems only | agreement date confirmed; scope and formal adoption unverified (moot) |
| Smart Compose pronoun ban <1% (R6) | confirmed |
| Arnold: predictable, shorter text (R17) | confirmed |
| Bastani +48% / -17% (R20) | confirmed; "+127%" unverified |
| Dietvorst: modifiable algorithms used more (R22) | corrected: performance improved net |
| Brynjolfsson 14% / 34% | corrected: 2023 WP figures; QJE says 15% |
| METR follow-up (gate design) | existence and selection caveat confirmed; -18% / -4% unverified |
| Cicek finance example; Eiband placebic explanations; Norwegian deskilling null | still unverified |

---

## 3. Recommendations as concrete design decisions

### 3a. Merged "Rules for us" (after Gap-fill changes)

Origin tags: H# = H §14 rule, RP# = RP §6 rule (both as amended). "Proposal" = number invented by the authors.

**A. What the model may produce**
- **R1 No model-originated values.** The model never writes a number, amount, date or identifier into user data unless
  it is verbatim in the request or a cited span, or produced by a deterministic resolver (date parser, formula engine,
  unit converter) and shown in the read-back. *Test:* validator on every proposal; unmatched model literal blocks it.
  *Evidence:* Apple HIG [P]; Passi 2024 [P]; #35. (H1 as fixed at
  H:L1131-1133; RP10)
- **R2 Programs, not answers.** Every data-changing output is a typed, schema-validated program or action (filter,
  formula, rule, change set) run by the Rust engines. *Test:* fuzzed outputs rejected by schema; zero code paths write
  model text into number/date/money fields. *Evidence:* Flash Fill (S); FLAME (#25). (RP10, P4)
- **R3 Deterministic explanations only.** Read-backs and reasons are pure functions of the AST / parse tree / ledger
  history ("same as 12 earlier payments"); no model-written "because" text anywhere. *Test:* unit tests on read-back
  functions; no model call on that path; copy lint. *Evidence:* #9; Si 2023 [A]; Liu 2023 grounded
  utterances [A]. (H3, H4)
- **R4 No generated answers in authoritative slots** (search, Home, Money, Taxes, Investments, backlinks,
  notifications), with or without numbers. Verbatim extracts allowed; summaries only on request, as marked drafts the
  user inserts; any digit run in generated text must match a linked source span. *Test:* DOM checks with AI on; digit
  matcher. *Evidence:* #29; Apple summaries (S). (RP13 replaced, RP:L1339-1351)
- **R5 Scope-outs.** No generative features in Taxes or Investments in the first AI release; Money gets only category
  and rule suggestions. Justify by error cost and automation bias (#36, #37), not by the label study (#46). (RP14)
- **R6 Excluded output categories per surface, enforced by tests:** all gendered pronouns in completions; secrets and
  credentials (emails, keys, tokens, passwords); legal, medical, tax, investment advice; names/amounts/dates not in the
  source. *Evidence:* #43, #28. (RP15 amended)
- **R7 Validity gate.** A proactive suggestion appears only after a deterministic workspace check passes (link target
  exists, person exists, date parses, option exists, formula parses and evaluates, filter maps to real properties);
  otherwise nothing. *Evidence:* #28. (RP30)
- **R8 Field values need a source.** A suggested value carries a span from the same row/page, or is a pick from the
  property's closed option set with the matched words shown. *Test:* validator. *Evidence:* Vasconcelos cost-benefit
  [A]. (H21 reconciled per H:L1162)

**B. Ambiguity and uncertainty**
- **R9 The app detects ambiguity.** (a) Maintained phrase list and schema clashes (relative periods, vague sizes,
  "recent", "top" without measure, a word matching two columns/accounts) each with a documented convention; (b)
  convention applied as an editable chip in the read-back ("Past week = Mon 7 - Sun 13 Dec", alternative one tap away);
  (c) ask, with 2-3 options built from data, only when no convention exists or k executed candidates disagree; (d)
  gates (proposals): surfaced >=90% on >=200 ambiguous requests; question <=5% on unambiguous; questions <=5% of all
  requests; wrong-and-silent <=0.5% for money filters/formulas, <=2% elsewhere. *Evidence:* #23, #24; Duckling
  conventions [P]. (H6 rewritten, H:L1548-1565)
- **R10 Mark inferred slots** with a text label; every proposal carries `inferred[]`. This is an inference, not a tested
  finding; evidence is mixed (#10, #11). (H7)
- **R11 No confidence percentages or bars.** At most a binary "Needs your check", only from a classifier with measured
  precision >=0.9 and recall >=0.8 on held-out real tasks (proposal). *Evidence:* Apple ML page [P]; Passi 2022 [P].
  (H5)

**C. Timing, proactivity, latency**
- **R12 Breakpoints only.** Unrequested surfaces appear only at page open, import finished, cell exit, or block
  completed + >=2 s idle. Trigger-character completions (`[[`, `@`, date prefix) count as invoked. *Test:* 60 s of
  continuous typing -> zero proactive surfaces. *Evidence:* Iqbal & Bailey [M]; #5. (H8 + H:L1139)
- **R13 Rate cap and quieting.** One unrequested surface visible at a time; 3 consecutive dismissals of a type -> quiet
  for the session; one-click re-enable; a global quiet mode. *Evidence:* #4 (novices). (H9)
- **R14 Higher bar for proactive.** Offline precision >=0.95 proactive vs >=0.85 invoked (proposal; better: a per-
  feature error-cost model, per Horvitz p*); a proactive feature that misses ships invoke-only. *Evidence:* Apple
  "less tolerance for low-quality information" [P]. (H10)
- **R15 Inline latency budget.** On the reference laptop: visible within p95 150 ms of the pause, cancelled on the
  next keystroke, never after the caret moved, no layout shift; otherwise off on that machine. *Evidence:* #28;
  `native/tiny-tier.md`. (H30)

**D. Editor and writing**
- **R16 Grounded completion is not AI.** `[[` page titles, `@` people, tags, dates being typed and list-pattern
  continuation ship as ordinary deterministic autocomplete: on, not gated behind the download, not labelled
  "Suggested". *Evidence:* H:L1142-1145; JetBrains validity filter (#28).
- **R17 Model-backed prose continuation is opt-in.** Listed unchecked in the setup dialog and in Settings with one plain
  line; when on: one line max, after a pause, never during IME composition, at line start, in an empty list item, in
  code blocks, or on money/tax/journal pages; no claims, numbers or names not already in the workspace; must pass a
  Jakesch-style stance-shift test before shipping; accepted spans marked (R33). *Evidence:* #14-#17, #19. (H13/H14 + RP16)
- **R18 Keys.** Tab accepts only where Tab has no other meaning at the caret; in lists, tables and the grid Tab keeps its
  meaning and dismisses the suggestion; arming delay before accept (start 150 ms, tune); accept key remappable per
  surface; Esc dismisses; typing through discards; a dismissed suggestion does not return at that spot this session.
  *Test:* keyboard e2e incl. Tab in lists. *Evidence:* #28, #8. (H15 narrowed, RP17)
- **R19 Selection rewrites** show every change inline (old/new) with per-change keep/revert before replacing.
  *Evidence:* iA on Writing Tools (S). (RP19)
- **R20 Skill is a separate, opt-in mode.** Read-backs and "explain the parts" are for verification only. An optional
  "Build it with me" mode has the user fill each slot; the engine shows rows where the user's draft and the candidate
  differ. Never default; evaluate for learning. *Evidence:* #20-#22; Kazemitabaar [P]. (H22 corrected)

**E. Change sets**
- **R21 Additive and on request.** Change sets come only from explicit requests (palette, selection menu); no
  overwrite of non-empty content unless the request named it, listed with before/after; deletes either absent from the
  schema (H18) or separately confirmed (RP §7) - owner decision 7.3. *Evidence:* Apple "Avoid automating destructive
  actions" [P].
- **R22 Itemised preview with attractors.** Counts by kind; every item listed and deselectable; inferred or risky items
  (amounts, dates, model-chosen columns) listed first, marked, and requiring one interaction before Confirm; one screen,
  no scrolling (proposal); no invented numbers (budget cells empty, formulas pre-built); one-line disclosure; template-
  backed scope preferred. *Test:* snapshot; lab catch rate of a seeded wrong inferred item, session 1 vs session >=5.
  *Evidence:* #36, #38, #39, #27. (H19 + H:L1592-1597)
- **R23 Undo is the real safeguard.** One Undo restores the whole applied set to a byte-identical prior state, survives
  navigation, lasts the session, has a descriptive label, and multi-object sets also create a checkpoint. *Test:*
  snapshot before/after apply-undo across navigation. (H20, RP18)

**F. Consent, defaults, cost**
- **R24 Explicit download.** No weights in the installer; no download until a dialog stating size, folder and memory
  with equal-weight "Download" / "Not now"; per-surface checkboxes in that dialog. Justified by the 1-3 GB size, not by
  precedent. *Test:* network log and disk scan on fresh install. (RP1, RP16)
- **R25 Defaults never change under the user.** No update flips an AI state, re-downloads a removed model or fetches new
  weights without a new size-stating confirmation. *Test:* set states, upgrade, compare. (RP2)
- **R26 Master switch.** Settings > Privacy & security; blocks current and future AI and hides every hint; per-surface
  switches under More options; never removes a non-AI feature; blocking deletes downloaded weights. *Test:* non-AI e2e
  unchanged with switch on. *Evidence:* #32, #44. (RP5)
- **R27 Zero cost when off.** No inference process/thread, no model in memory or on disk, idle CPU equal to a
  never-installed baseline over 10 min; "Remove" returns disk to baseline. (RP6, RP7)
- **R28 No cost to the brief's targets when on.** Typing latency and `ULTRANOTE-1.0.md` performance targets unchanged;
  model unloads after idle; no inference during continuous typing. *Test:* perf spec AI on vs off. (RP8, H §15.7)
- **R29 No promotion.** No AI offer in first run, Home, Getting Started, empty states, toasts or release notes; one
  Settings row plus at most one dismissible discovery line after a failed deterministic attempt (frequency: owner
  decision 7.5). *Test:* string scan with AI never set up; impression counter. (RP3, RP4, H27)
- **R30 AI never changes price or gates non-AI features.** *Evidence:* ACCC v Microsoft, Notion (S). (RP9)
- **R31 Non-AI path for everything.** Full e2e suite passes with AI never installed; palette with AI off byte-identical
  to today; deterministic matches always rank above AI rows. (H17, RP23)

**G. Words, provenance, law**
- **R32 Name the job; disclose plainly.** Labels: "Plain-language filter", "Formula from a description",
  "Suggested". No sparkles, persona, avatar, chat bubbles, "I" voice, "agent", "assistant", "intelligence". Once, in
  setup and Settings: an **AI model** runs on this computer, what it reads (never `secret` properties or locked pages,
  `docs/SPEC.md:1398`), that it can misread, and that the spreadsheet engine computes every number. At point of use
  for generated prose and change sets: one plain line (e.g. "Drafted by the AI model on this computer"). Counsel checks.
  *Evidence:* #33, #30, #3. (H23, H26, RP24 replaced)
- **R33 Provenance on writes.** Suggestions are not stored until accepted; accepted model text records origin, model id
  and state (accepted / edited) on the block or span, surviving native, HTML (`data-`), Markdown (comment/front matter)
  and HTML-clipboard export; a "Show text written by the model" view; no hidden statistical watermark without a
  separate published decision. Structural outputs (filters, formulas, categories) keep only a history note.
  *Evidence:* #33, #49; iA Authorship (S). (RP20, RP21; overrides H24's "simply the user's" for prose)
- **R34 Design for Art. 50.** Prefer outputs outside 50(2) (programs, choices among the user's data, standard editing);
  mark new text from day one; per-surface reading table signed by counsel. (RP29)

**H. Evaluation**
- **R35 Baseline first.** Each feature names its non-AI baseline (rule, parser, small classifier) and measured gap;
  if the baseline is within a small margin, ship the baseline. (RP26, RP20)
- **R36 Three-tier gate, no telemetry.** (a) Primary: fixed offline ground-truth sets (filters: same rows; formulas:
  same values on perturbed test sheets; change sets: same final state; categories: vs confirmed history; prose: blind
  pairwise) plus timed tasks with/without the feature; (b) secondary: acceptance in dogfooding, checked for gaming;
  (c) guardrail: undo/revert soon after accept not above baseline, "edited" counted separately from "reverted". Never
  use acceptance as success metric or training reward; on-device counters visible only to the user. *Evidence:* #8, #1, #7, #28,
  `docs/SPEC.md:2034`. (H11, RP27 replaced)
- **R37 Behaviour over self-report.** Pre-registered timed comparison per feature with expert users on their own kind of
  data; state a non-inferiority margin (H's "95% CI upper bound <=5%" is aspirational, not feasible per feature;
  H:L1150-1153) and add structured dogfooding. *Evidence:* #1, #40, #42.
  (H12, H28 amended)
- **R38 Formula path.** (a) First: formula-bar repair and completion, invoked by `=`; engine parses and evaluates before
  showing; (b) second: NL to a single formula that emits column names or structured references, bound by the engine;
  (c) evaluate by execution on held-out workbooks with moved tables, title rows, blank rows, merged headers (moved-set
  accuracy within 5 points of unmoved, proposal); (d) formula-aware tokenizer; dedup by measurement; test workbooks
  never in training. *Evidence:* #25, #26, #27. (H29)
- **R39 Accessibility.** Each AI surface: polite live-region announcement, keyboard-reachable list of pending
  suggestions, no colour-only distinction. *Test:* axe-core + screen-reader script. *Evidence:* Flores-Saviaga [A];
  WCAG 2.2 [M]. (H16)
- **R40 Categories.** Rules and payee history first (already in the repo: `confidence: 'rule'|'learned'|'none'`,
  `src/backend/types.ts:1176`; "Always categorise X as Y?", `Transactions.tsx:340`); model only for unknown payees;
  model guesses reviewed in a separate batch at import; "Accept all" never includes model-only guesses on tax-relevant
  categories; corrections become visible, editable, on-device rules. (H25, RP19)
- **R41 Local audit log** of what the model proposed and what was applied; user-visible, never sent. (H §15.7)
- **R42 Heuristic check:** would we ship it as a rule-based feature with the same error rate, preview and undo? Paired
  with R35's measured gap. (RP28)

### 3b. Verdict on each element of the owner's working sketch (merged)

| # | Element | H final | RP final | Merged verdict and design |
|---|---|---|---|---|
| 1 | Grey ghost text, Tab to accept | Drop as default; opt-in phrase path later, not v1 (H:L1604) | Change: grounded completions on by default after download, prose unchecked but visible (RP:L1477) | **CHANGE (split).** Grounded completion = deterministic autocomplete, shipped as a non-AI feature (R16). Model prose continuation = opt-in, off, not in the first AI release (R17, R18, R33). First inline model surface = formula bar (R38a). |
| 2 | Suggested values for empty DB fields | Change | Change (+ validity gate) | **CHANGE.** Invoked per column or at an import breakpoint; extraction with source span or closed-set pick (R8); never numbers/money/dates unless verbatim (R1); batch review with per-row deselect; "Suggested" until accepted; validity gate (R7). |
| 3 | Plain-language filter -> real editable filter | Keep; ambiguity handling replaced | Keep (strengthened) | **KEEP, first surface to build.** Deterministic parser for common phrases so it partly works with AI off; render as existing chips; deterministic read-back; matched-row count plus near-misses; inferred slots marked; convention chips (R9); nothing shown if unmappable; apply on Enter. Easiest offline ground truth (same rows). Probably outside Art. 50(2). |
| 4 | Description -> formula, engine-computed preview | Keep with changes | Keep (strengthened) | **KEEP.** Repair/completion first, NL-to-single-formula second (R38); read-back from parse tree; highlight referenced ranges; preview >=3 real rows incl. an edge row; insert as formula; constants named; ask or show nothing when ambiguous; optional "Build it with me" (R20). |
| 5 | Suggested transaction categories | Keep with changes | Change | **CHANGE.** Ship rule + payee-history tiers as Money features regardless of AI; small classifier before an LLM; model only for unknown payees (R40); deterministic reason; gate vs existing tiers (R35). |
| 6 | Bigger requests -> previewed change set, one Confirm, one Undo | Change, strengthened | Keep with more changes | **CHANGE.** On request only; template-backed small scope; additive (R21); itemised with attractors on inferred items, one-screen cap (R22); Undo first (R23); disclosure line and marked prose (R32, R33); offline eval on final state. Do not call it an "agent". |
| 7 | Everything local | Keep | Keep with changes | **KEEP with changes.** CPU/memory/battery/disk budgets; unload when idle; no inference while typing; network log as proof; local audit log (R41). Local does **not** exempt the app from Art. 50. |
| 8 | Off until 1-3 GB download | Keep with conditions | Keep with more changes | **KEEP with changes.** Size/folder/memory dialog, equal-weight choices, per-surface checkboxes (R24); no silent re-download (R25); master switch (R26); zero cost when off (R27); deterministic features never gated behind the download (R16, R31). |
| + | Missing controls | Add | Add | **ADD:** master + per-surface switches, quiet mode, local log, per-feature calibration/precision gates, outcome-based show/hide gate, expert lab-study gate, provenance marking, excluded-categories list. |

---

## 4. Corrections and overclaims removed by fact-checks and gap-fills

1. Anthropic skill-formation figures: "17% lower", "50% vs 67%" superseded by v3 -15.4% (4.15 of 27 points); assistant
   was GPT-4o; "against the vendor's interest" framing softened (H:L1104, H:L1178).
2. Spatharioti was cited for "probability highlighting does not help"; it found the opposite (confidence highlighting
   helped). Rule 7 is an untested inference (H:L1099, #10).
3. Simkute's Copilot quotes are secondary (Sarkar 2022, Prather 2023, Barke 2023) (H:L1097).
4. CDHF "reduced quality" is a retrospective simulation, weaker than implied (H:L1092).
5. Chen et al. sample was students; the proactivity benefit is a novice result (H:L1089).
6. "Warnings do not help" (Williams-Ceci) was the weakest link; now confirmed via abstract quotes (#15).
7. Ghost text: "change, close to drop" became "drop AI ghost text as default"; the allowed completion kinds need no model
   (H:L1142-1145).
8. "A non-Tab accept key" replaced by "Tab only where it has no other meaning, arming delay, remappable" (H:L1146-1149,
   H:L1572-1574).
9. "Local latency makes inline suggestions interruptions" withdrawn; JetBrains shows 150 ms local completion works at
   100M; replaced by a measured budget (H:L1408).
10. Rule 6's "ask on >=90%" infeasible with a model detector; rewritten to app-side detection with chips (H:L1548).
11. Rule 22's skill-preservation claim for read-backs withdrawn (H:L1589-1591).
12. Rule 1 too blunt: deterministic resolvers allowed (H:L1131).
13. Rules 12/28's 5% non-inferiority gate not feasible per feature (H:L1150).
14. Rule 11's "kept after 24 h" is unvalidated and lab-only; RP's 60 s retention gate dropped (H:L1154, RP:L1246).
15. Rule 23 (no "I" voice) is a product choice, not evidence-based (Kim 2024 favours first-person hedges) (H:L1158).
16. RP thesis "anger was about consent" amended to "consent where scope or cost was large" (RP:L1193).
17. Cicek "most of all for financial services": not in the abstract; finance exclusion re-grounded in error cost
    (RP:L813; #46 still unverified).
18. JetBrains: shipped model is LLaMA-like 100M INT4, not GPT-2; it was bundled and on by default (RP:L832).
19. Firefox switch: features start "Available" (shown by default), not opt-in; blocking deletes downloaded models;
    Archibald quote replaced (RP:L815-817).
20. GitHub "controls in Feb 2026" was a proposal; the discussion is still "Unanswered" (RP:L819).
21. ACCC/Microsoft: apology and refunds 2025-11-06 missed; bundling grew revenue (RP:L820).
22. Vivaldi quote likely from developer Julien Picalausa's earlier post, not the CEO (RP:L829).
23. "The no-AI page serves a minority of traffic" unsourced; remove (RP:L827).
24. Notion backlash downgraded to weak evidence (RP:L823).
25. RP rule 13 replaced (all authoritative slots, not only numeric summaries); rule 24 replaced (say "AI model" in
    setup/disclosures); rule 27 replaced (three-tier gate) (RP:L1320).
26. This pass: Dietvorst, Brynjolfsson, Humlum, Dell'Acqua, Apple iOS 26 and Parasuraman nuance (2a #36-#45).

---

## 5. Contradictions

**Within these two files**
1. Ghost-text default: H drops model ghost text as default and ships grounded completion as non-AI; RP gap-fill turns
   grounded completions **on by default after download** as a model surface with a validity gate (RP:L1361-1375).
   Resolution proposed: grounded completion is deterministic (no model needed), so it ships on and ungated; the dispute
   only concerns prose, where both agree on off/unchecked.
2. Provenance after acceptance: H rule 24 says accepted content "is simply the user's"; RP rules 20/21 keep a marker
   that survives export (Art. 50(2)). RP wins for generated prose; H's view holds for structural outputs.
3. Deletes: H rule 18 bans deletes from the change-set schema; RP §7 allows deletes behind a separate confirmation.
4. Discovery: H rule 27 allows one contextual mention **per install**; RP rule 4 allows one **per surface per
   workspace**.
5. Voice: H rule 23 bans "I", but Kim 2024 favours first-person hedges; resolved by asking concrete questions instead.
6. Rule 8 (no proactive during typing) vs allowed completions during typing: resolved by classing trigger-character
   completions as invoked (H:L1139-1141).
7. Metric: H "kept after 24 h" vs RP 60 s retention; Ziegler: persistence tracks perception worse; both now sit below
   offline ground truth (R36).
8. Labels: RP body said never "AI" in UI; RP gap-fill and Art. 50 require "AI model" in setup and point-of-use
   disclosures; H rule 24 says "Suggested" until accepted. Merged in R32.

**With other tracks (from greps of sibling files; not re-read in full)**
9. Ambiguity gates: `native/data-accuracy.md:395-396` sets "Ask recall >= 80%" and wrong-and-silent <=0.5%; H proposes
   "surfaced >=90%" (chips count) with <=0.5% for money and <=2% elsewhere. Needs one owner.
10. Inline latency: H rule 30 / `native/tiny-tier.md:61` p95 <150 ms; `native/ambient-ux.md:296` allows ghost visible
    <=300 ms p50 / <=600 ms p95 after a 300-500 ms trigger pause. Pick one budget.
11. Model size for inline: tiny-tier says as-you-type on CPU means the 350M class; the owner's plan is one 1-2B model.
    Inline surfaces (formula bar, any completion) may need a separate small model or must be invoked rather than
    as-you-type.
12. Gates: `native/action-layer.md:1014` uses "proposal acceptance rate" and "undo within 10 min < 5%" as AI-alpha
    gates; R36 says acceptance is secondary only and fixed windows are unvalidated. action-layer line 98 also mentions
    "telemetry" for `editor.insertSuggestion`, which conflicts with `docs/SPEC.md:2034` unless it means local-only.
13. Ghost-text Tab: trust-privacy-resources says "not Tab", backlash-cases "off by default even after the download",
    ambient-ux Tab only while a ghost is visible. R18 is the merged position.
14. Owner ambition vs copy: the owner wants a 1-2B model strong at complex maths; H rule 26 copy says "it can't do maths
    - the spreadsheet does". Product copy should say the engine computes every number regardless of model capability.
15. `docs/design/PROGRAMME-v3.md:592` records local AI "Killed unanimously" and warns against marketing "no AI" as
    identity (RP:L833). Reversing it is an owner decision.

---

## 6. Risks and open questions

1. **Complacency scales with quality**: only structural checks (R1-R3, R7, R22-R23) hold; R22's habituation test is
   the only planned measurement.
2. **No telemetry** means real-world error rates are unknown after release; dogfooding and offline sets may miss
   distribution shift. Consider an opt-in local "export my AI log" for bug reports (owner decision).
3. **Expert slowdown risk** (METR profile fits our users editing their own data). Feasible study sizes cannot prove
   non-inferiority tightly; a feature can feel helpful and still slow experts.
4. **Ambiguity convention mismatch.** Duckling-style conventions ("past week" = last calendar week) may differ from
   users' intent; the mismatch rate is unmeasured. The repo's own date parser conventions must be checked first.
5. **Art. 50 uncertainty:** whether the app vendor is the provider when shipping open weights; whether span metadata
   counts as "detectable"; what detection tool a local app owes; whether change sets fall under the agents section of
   the 50(1) guidelines. The omnibus' final text and Official Journal status were not verified.
6. **NL-to-formula brittleness:** 6.7% exact match when the table moves (#26); structured references are an untested
   mitigation.
7. **Inline latency on CPU with a 1-2B model** likely misses 150 ms p95; inline features may be Apple-Silicon/GPU-only
   or need a smaller model.
8. **Evidence base is skewed** (crowdworkers, students, programmers, short sessions; no notes or finance apps).
9. **Discovery may be near zero** with Settings-only entry plus at most one hint; the owner must accept low uptake.
10. **Prose features invite the strongest harms** (opinion shift, homogenisation, ownership loss, Art. 50 marking,
    watermark backlash) for the smallest measured gains at sentence level.
11. **Still open:** see 2b.

---

## 7. Decisions only the owner can make (with recommended defaults)

1. **Any 1.0 groundwork?** Default: **none that is AI or visible as AI.** Candidate non-AI work, only with approval:
   deterministic phrase parser for the filter bar, atomic change-set undo/checkpoints, provenance field reserved in the
   block schema.
2. **Grounded completion as a non-AI feature** (`[[`, `@`, dates, list patterns). Default: yes, deterministic, on,
   independent of the model.
3. **Deletes in change sets.** Default: excluded from the first AI release's schema (additive only); revisit with
   separate confirmation later.
4. **Proactive surfaces in the first AI release.** Default: invoked-only, plus one breakpoint surface (category review
   at import). No ambient suggestions while editing.
5. **Discovery hint.** Default: at most one dismissible line per install, after a failed deterministic attempt; never
   when blocked.
6. **Generative prose in the first AI release** (continuation, meaning-changing rewrites, summaries, page text in change
   sets). Default: **no**; first release = filter, formula, categories, structure-only change sets, which are probably
   outside Art. 50(2).
7. **Engage counsel on Art. 50** before any text-generating surface. Default: yes, before design freeze of such a
   surface.
8. **Taxes and Investments.** Default: no generative features in the first AI release.
9. **Disclosure wording.** Default: say "AI model" once in setup and Settings and in point-of-use lines; chips say
   "Suggested"; no sparkles, persona or "agent". Test "Suggested" vs "Suggested on this device".
10. **Numeric gates** (precision 0.95/0.85, wrong-and-silent 0.5%/2%, surfaced 90%, questions <=5%). Default: adopt as
    provisional, recalibrate on baselines; reconcile with `native/data-accuracy.md` under one owner.
11. **Budget for evaluation:** a small pre-registered expert lab study per surface plus dogfooding, and building the
    offline ground-truth sets **before** choosing or training the model (they double as the model benchmark,
    RP:L1499-1502). Default: yes.
12. **"Build it with me" learning mode.** Default: defer past the first AI release.
13. **Positioning.** Default: do not lead marketing with AI; do not market "no AI" as identity.
14. **Reversing the PROGRAMME-v3 "local AI killed" decision** is itself an owner decision; record the new rationale.
</content>
</invoke>
