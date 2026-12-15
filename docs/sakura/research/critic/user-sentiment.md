# What people say about AI in notes, spreadsheets, finance and writing apps (2023 to Dec 2026)

Dimension: **user sentiment**. Prepared 2026-12-15 for the on-device assistant workstream (a 1–2B local model).
Written as a critic, not an advocate. It is meant to be read with the sibling critic files in this folder:
`backlash-cases.md` (34 verified backlash cases), `respected-patterns.md` (patterns people accept),
`trust-privacy-resources.md` (privacy, disk, CPU, ethics), `hci-research.md` (studies on writing, ownership and
spreadsheets) and `failure-harms.md`. Where they already verified a figure, this file cites it and does not repeat
the work.

---

## 0. The short version

1. **People mostly object to how AI is imposed, not to AI itself.** The recurring words are "forced", "shoved
   down", "can't turn it off", "pop-ups" and "paying for it". On Hacker News, comments containing "down our throats"
   doubled from 85 (2024) to 167 (2025) and stayed at 161 in 2026. "Disable AI" went from 10 to 53 to 49, and "turn
   off AI" went from 7 to 12 to 29. The control phrase was flat or falling over the same period (§2.3).
2. **The fastest-growing complaint is quality: "slop".** "AI slop" appeared in 385 comments in 2024, 3,214 in 2025
   and 7,660 in 2026 (to 15 Dec). In notes and writing tools this shows up as "generated garbage" in a space people
   treat as their own mind.
3. **The word "AI" costs you, and lying about AI costs more.** The 2024 WSU study (six experiments) found that
   mentioning AI lowered purchase intent through emotional trust, more so for high-risk products. Since then, field
   data and other experiments point the same way. Kickstarter's mandatory AI disclosure cut funds raised by 39.8%
   (arXiv 2602.15698, 2026). Text labelled "Human Generated" was preferred by more than 30% even when the labels
   were swapped (arXiv 2410.03723). The counterweight is that deceptively *denying* AI use is judged worse than
   honest disclosure (arXiv 2507.04352). The practical rule: name the function, disclose plainly, never deny (§3).
4. **What people praise is narrow, quiet and checkable.** The largest positive code in our HN sample was "accepted
   narrow jobs" (8.8% of 9,825 comments): search, OCR, transcription, categorisation, formula help and Q&A over
   one's own notes. People praise output they can check (a formula, a filter, a category) far more than output
   they must trust (a summary, an answer, a paragraph).
5. **When AI is opt-in, many people choose it.** Obsidian ships no AI of its own. Of 173.0M all-time community-plugin
   downloads, about 14.6M (about 8.5%) are AI-related plugins. The AI plugin "Copilot" is the #5 plugin overall
   (4.55M). That is real demand. The off switch is also rarely used: Mozilla's CEO reportedly said about 1% of
   Firefox users turned on its AI kill switch (single report). The loud group is real but small, and the quiet
   majority uses what helps.
6. **Local AI is welcome, but "private" alone does not sell it.** "Local LLM" mentions on HN rose from 478 (2024) to
   1,365 (2026). The two most-upvoted AI requests in the editors and notes apps we checked were for local models
   (Zed #15968, +487; Zed #4424, +246). Yet a Show HN for a local-AI budgeting app drew this reply: "I'm absolutely
   not downloading ~3 gigs for a budget app." Another reply said "“its private” is not a selling point". Only about
   6% of Obsidian AI-plugin downloads are for plugins that mention local or Ollama models.
7. **"Off" must mean gone.** Open-source notes apps keep getting bug reports that AI UI is still visible after AI is
   turned off: Joplin #15924 (2026), AFFiNE #13276 (2025), AppFlowy #6968 and #6751 (2024), and Outline #9437 (2025;
   the toggle did nothing).
8. **Visual tells are now a recognised genre of complaint.** People name sparkle buttons, shimmering text,
   gradients, Clippy-style mascots and the "AI aesthetic" (beige or cream, orange accents, serif display type).
9. **The finance and spreadsheet audience is the least forgiving of wrong numbers.** "Copilot in Excel is a global
   financial crisis waiting to happen" (Zack Korman on X, quoted on HN, 2025-10-27). The most-requested AI feature
   in finance apps is still dull: auto-categorising transactions (Actual Budget #4466, +16; #7128, +11).
10. **Evidence against the backlash narrative is real.** AI use is mass-market. The loudest polls are
    self-selected. LibreOffice's "no AI" download record was within normal variation. In 2026 Excel's Copilot was
    praised by some who had dismissed it in 2025. We should design for the middle: opt-in, quiet, checkable and
    removable.

---

## 1. Method, sources and limits

**What I could reach (2026-12-15):**
- The HN Algolia API (`hn.algolia.com/api/v1`). I used it for phrase counts per year, top stories and full comment
  trees. I downloaded 37 threads (about 10,000 comments) and coded them.
- arXiv: the export API and PDFs.
- GitHub issue search via `gh api search/issues`, which returns titles, bodies and reaction counts. Repository
  endpoints were refused.
- Obsidian's public plugin statistics on raw.githubusercontent.com.
- The sibling critic files, which verified Pew 2025, Cicek et al. 2024, the Shift and Harris polls, the DuckDuckGo
  poll and the Firefox kill-switch data from primary or press sources earlier in this workflow.

**What I could not reach:**
- The proxy refused `pewresearch.org`, `reddit.com`, `forum.obsidian.md`, `community.notion.so`,
  `news.ycombinator.com` and `support.microsoft.com`. HN content came through Algolia instead.
- `wpvip.com` did not resolve.
- This turn's shared WebSearch budget ran out. **I therefore could not open the 2026 Pew, Gallup, Edelman, YouGov,
  Ipsos or Reuters Institute reports.** Their titles are listed in §2.2 and marked unverified. Their figures are not
  used anywhere in the argument.
- Direct App Store or Play Store reviews, and Reddit threads, are covered only indirectly (a 2025 study of 894K Play
  Store reviews, and HN comments). Quicken, Copilot Money, Craft, Bear and Apple Notes produced almost no usable AI
  discussion on HN.
- To continue, send a follow-up message, or raise `CLAUDE_CODE_MAX_WEB_SEARCHES_PER_SESSION`, and the missing
  reports can be fetched.

**Evidence labels used below:**
- **[S]** peer-reviewed study or preprint
- **[P]** poll or survey (methodology noted)
- **[C]** company-reported
- **[R]** reputable press
- **[U]** individual user (HN comment or GitHub issue)
- **[X]** not verified in this pass

Every HN item is `https://news.ycombinator.com/item?id=<id>`. Quotes are exact, including users' typos.

**How the HN theme coding works (and why it is crude):**
- Each comment was matched against keyword regexes for 11 complaint themes (C01–C11) and 4 praise themes (P01–P04).
- "Weighted share" counts each comment once plus once per reply under it, as a rough measure of engagement.
- Keyword coding misses sarcasm and counts a comment once per theme. Read the shares as relative sizes, not as
  measurements.
- I hand-read the top-level comments with the most replies in every thread to check the coding.

**Known biases:**
- HN skews technical, privacy-minded and sceptical. It over-represents skeptics and ethical objectors and
  under-represents non-technical newcomers.
- The repo's own notes say "Our audience overlaps with the people who reacted hardest" (`backlash-cases.md`), so
  this bias partly matches our users.
- Obsidian plugin counts, GitHub reactions and the Play Store review study are revealed-preference checks against
  HN's tone.

---

## 2. How large the mood is

### 2.1 Surveys (verified earlier in this workflow, or noted otherwise)

| Survey | Dates, n | Finding | Grade | Source |
|---|---|---|---|---|
| Pew Research Center | 9–15 Jun 2025, 5,023 US adults; published 2025-09-17 | 50% more concerned than excited about AI in daily life (37% in 2021); 10% more excited; 38% both. About 6 in 10 want more control over how AI is used in their lives. 57% rate societal risks high | [P], independent | pewresearch.org/science/2025/09/17/how-americans-view-ai-and-its-impact-on-people-and-society/ (verified by sibling `trust-privacy-resources.md` [35]) |
| Shift Browser | US, Sep 2026, n=1,005 | 32% want to be asked before new AI features are turned on; 22% want them off unless they opt in | [P], vendor | Android Headlines / AdWeek wire (sibling [36]) |
| Shift Browser | US, Mar 2026 | 32% use AI daily | [P], vendor | same |
| Harris Poll for Quad | US, Jul–Aug 2026, n=2,004 | 73% interested in turning AI features on or off; 74% open to AI recommendations if they can easily ignore or turn them off | [P], vendor | ppc.land (sibling [36]) |
| Android Authority reader poll | Feb 2026, about 6,600 votes | about a third actively avoid AI features | [P], self-selected | sibling [36] |
| DuckDuckGo open poll | Jan 2026, about 175,000 votes | 90% chose "no AI" | [P], self-selected; DDG could not separate its own users | TechSpot (sibling `backlash-cases.md` [142]) |
| SellCell | Dec 2024 | "73% of Apple Intelligence users and 87% of Galaxy AI users stating the new features to be either 'not very valuable' or they 'add little to no value'" | [P], vendor; quoted on HN item 42431090 (9to5Mac story, 2024-12-16) | [X] for method |
| WP VIP "Future of the Web 2026" | 2026 | "Sixty percent of US consumers say 'AI' in brand messaging is a turnoff" (HN title, 1,084 points, 577 comments, item 48569278, 2026-06-17) | [P], vendor; an HN commenter noted the method was not disclosed; wpvip.com did not resolve for me | [X] |
| Circana (cited in repo `docs/design/PROGRAMME-v3.md`) | — | "35% of consumers reject AI on their devices" | [P] | [X]; not re-checked |
| Datos, quoted by Gabriel Weinberg (DuckDuckGo CEO) | 2026 | on desktop, 86% use search more than 10 visits a month versus 21% for AI chat | [C], quoted in HN item 48527700 ("Not everyone is using AI for everything", 512 points, 2026-06-14) | [X] |
| Mozilla (CEO, via TNW) | 2026-06-12 | about 1% of Firefox users turned on the AI kill switch; about 3% turned some features off | [C] via [R], single report | thenextweb.com (sibling `respected-patterns.md` [C1c]) |

**Reading.**
- The best independent number (Pew) shows **concern, not rejection**. Half are more concerned than excited, and
  most want *control*.
- Vendor polls agree on the shape. About a fifth to a third want AI off by default or avoid it. About three
  quarters accept it if they can ignore or turn it off.
- The self-selected polls (DuckDuckGo 90%, the Android Authority third) show how strongly the privacy-minded cohort
  feels. They do not show the market.

### 2.2 Reports found but not verified [X]

Seen as HN submissions (titles only). Their figures are **not used** here and should be fetched in a follow-up.
- Pew, all in 2026:
  - "Key findings" (03-12)
  - "Americans and AI 2026: Chatbots, Smart Devices and Views on Impact" (06-17)
  - "Why don't people use chatbots" (06-17)
  - "Young adults increasingly wary" (08-18)
  - "Americans open to AI in healthcare but want humans making final calls" (10-29)
  - "Americans increasingly say they see AI summaries" (12-07)
- Pew, "How people around the world view AI" (2025-10-15).
- Gallup:
  - "Americans Aren't Sold on Businesses Using AI in Advertising" (2026-08-31)
  - "Gen Z AI adoption steady, skepticism climbs" (2026)
  - A global AI study whose HN title says positive emotions outweigh negative in 34 of 37 countries (2026)
- Edelman 2025 Flash Poll "Trust and AI at a Crossroad" (Nov 2025). Its HN title contrasts trust in China (87%)
  with the US (32%).
- Reuters Institute, "Generative AI and News Report 2025" (Oct 2025).
- YouGov and Ipsos: nothing retrieved this pass.

### 2.3 What the language on HN shows (comments per calendar year; 2026 to Dec 15)

| Phrase | 2022 | 2023 | 2024 | 2025 | 2026 | Reading |
|---|---:|---:|---:|---:|---:|---|
| control: "in my experience" | 12,478 | 12,253 | 9,206 | 9,393 | 9,049 | overall comment volume roughly flat since 2024 |
| "AI slop" | 0 | 0 | 385 | 3,214 | 7,660 | the fastest-growing complaint by far: quality and sameness |
| "no AI" | 161 | 408 | 422 | 883 | 1,940 | ×4.6 since 2024 |
| "without AI" | 67 | 308 | 316 | 855 | 2,074 | includes neutral uses, but the trend is large |
| "AI-free" | 6 | 55 | 42 | 95 | 179 | "AI-free" is becoming a positioning term |
| "down our throats" | 70 | 82 | 85 | 167 | 161 | imposition complaints doubled in 2025 and held |
| "shoved down" | 92 | 99 | 72 | 156 | 149 | same |
| "forced AI" | 0 | 4 | 1 | 33 | 24 | 2025 peak |
| "disable AI" | 0 | 3 | 10 | 53 | 49 | demand for off switches |
| "turn off AI" | 1 | 3 | 7 | 12 | 29 | still rising |
| "kill switch" + AI | 10 | 25 | 15 | 23 | 81 | Firefox 148 (Feb 2026) |
| "AI fatigue" | 1 | 17 | 13 | 44 | 67 | rising |
| "AI button" | 1 | 9 | 26 | 45 | 69 | entry points themselves are discussed |
| "sparkle" + AI | 9 | 6 | 5 | 15 | 34 | the icon has become a talking point |
| "opt-in" + AI | 79 | 128 | 163 | 247 | 263 | |
| "opt out" + AI | 87 | 162 | 249 | 305 | 338 | |
| "AI features" | 27 | 225 | 666 | 1,077 | 1,050 | talk about features plateaued in 2025–26 |
| "local LLM" | 0 | 245 | 478 | 733 | 1,365 | local AI interest nearly doubled in 2026 |
| "on-device" + AI | 44 | 179 | 362 | 412 | 569 | |
| "runs locally" | 57 | 119 | 159 | 262 | 421 | |

Source: HN Algolia `search_by_date`, `tags=comment`, phrase queries (`exhaustiveNbHits` true), run 2026-12-15. Raw data
is in `work-user-sentiment/dl/hn_trend.json`. Grade [U] in aggregate.

### 2.4 What people actually do (revealed preference)

- **Obsidian**, which bundles no AI. Data from the community-plugin stats JSON, fetched 2026-12-15, all-time
  downloads (which probably include update downloads).
  - 11,699 plugins and 173.0M downloads in total.
  - Plugins with AI keywords in name or description: 1,310 plugins with 14.6M downloads (**about 8.5%**;
    keyword-classified, so approximate).
  - AI plugins that mention local or Ollama: 152, with 0.85M downloads (**about 6% of AI-plugin downloads**).
  - The leading AI plugins:
    - "Copilot", #5 overall, 4.55M. It now also drives Claude Code and Codex agents.
    - "Claudian", #10, 3.0M.
    - "Smart Connections" (related notes and chat over the vault), #23, 1.30M.
    - "Text Generator", #49, 0.60M.
  - 4 of the top 50 and 10 of the top 200 are AI plugins.
  - **Reading:** among people who chose a notes app partly *because* it is plain, a meaningful minority opt into
    AI, mostly cloud-backed. The company's own stance is: "We've explicitly focused on shipping things like Obsidian
    API, URI, and CLI instead of building everything into the app (most other teams in our space seem busy stuffing
    a bunch of AI junk in their apps)". That was Obsidian's CEO, kepano, on 2026-06-09 (HN 48461099) [C].
- **Google Play reviews of AI apps** [S]: Chhetri et al., "What Users Value and Critique: Large-Scale Analysis of User
  Feedback on AI-Powered Mobile Apps", arXiv 2506.10785 (2025).
  - Scope: 292 AI apps in 14 categories; 894K AI-specific reviews, from 2.2M cleaned (3.9M total); Productivity
    makes up 29.4% of the reviews.
  - Top negative topics, by review count:
    - Scanner Issues 62,598
    - Voice Limitations 38,999
    - Language Limitations 37,549
    - Math Issues 36,353
    - Answer Quality 32,040
    - Access & Pricing 31,927
    - AI Understanding 29,450
    - Usage Limits 26,359
    - AI Misbehavior 25,974
    - Slow Performance 23,162
    - Censorship 19,582
  - Top positive topics:
    - Smart & Personalized 49,682
    - AI Assistant 48,999
    - Helpful Answer 46,886
    - Enhanced Learning 40,587
    - Productivity 36,851
    - AI Writing 28,429
  - Caveat: these are people who installed an *AI app*. Their complaints are about competence (wrong maths, poor
    answers, slowness, paywalls), not about AI being imposed. **Privacy is not a top topic in this population.**
- **DuckDuckGo no-AI search** [R]: "web visits to its no-AI search page were up nearly 30% week-over-week ... U.S. app
  installs were also up 18.1%". From TechCrunch, 2026-06-01 (HN 48359130). Relative figures only; no absolute
  numbers.
- **LibreOffice "no AI" downloads** (HN 49610538, 722 points, 2026-09-08). It was reported as a record after the
  project declared it has no AI. HN commenters who checked the public stats found weekly downloads within normal
  variation, although it was the first release to pass 1M in a week. **The "no AI" effect is unproven.**

---

## 3. The "AI" label effect: the 2024 study and what came after

| Study | Design | Result | Grade |
|---|---|---|---|
| **Cicek, Gursoy and Lu**, *Journal of Hospitality Marketing & Management*, online 2024-06-19, DOI 10.1080/19368623.2024.2368040 (WSU press release 2024-07-30) | Six experiments; more than 1,000 US adults; eight product categories; marketing descriptions | Mentioning "artificial intelligence" lowered purchase intent through lower emotional trust. The effect "was stronger for high-risk products". The WSU release gives expensive electronics and medical devices as examples. "Financial services" is **not** in the abstract (corrected by sibling `respected-patterns.md` verification #3) | [S] |
| **Wang and Liang**, arXiv 2602.15698 (2026) | Field data: Kickstarter's mandatory AI-disclosure policy | Disclosure cut funds raised by 39.8% and backers by 23.9%. More AI involvement made it worse. Authenticity and explicitness reduced the penalty. Excessively positive tone backfired | [S], preprint |
| **Zhu et al.**, arXiv 2410.03723 (2024) | Raters compare texts with "Human Generated" or "AI Generated" labels, including swapped labels | Raters preferred text labelled human by more than 30%, even when the labels were swapped. Blind, they could not tell the texts apart | [S], preprint |
| **Schilke and Reimann**, *Organizational Behavior and Human Decision Processes* (2025) | Experiments on disclosing AI use | Disclosing AI use lowered trust in the person or organisation disclosing it (via sibling `trust-privacy-resources.md` §4.1) | [S] |
| **Nyilasy and Gangadharbatla**, arXiv 2507.04352 (2025) | N=401 | Deceptively *denying* AI use was judged worse than honest negation. Deceptive boasting had no effect. Betrayal mediated the effect | [S], preprint |
| **Kapadia et al.**, arXiv 2608.09019 (2026) | N=285, preregistered; financial advice | Expert-style advice beat AI-style advice on 9 of 10 outcomes (\|d\| 0.20–0.47), even without labels. Labelling AI-style advice as expert raised its ratings | [S], preprint |
| AIES 2026, arXiv 2610.11788 | German startups' "AI-washing" | Consumers who had met exaggerated AI claims later withdrew trust | [S], preprint |
| von Felten et al., FAccT 2026, arXiv 2605.00582 | AI placebo | Telling people AI was helping raised their expectations, not their performance | [S] |
| Field anecdote: safety1st, HN 48571170, 2026-06-17 | — | "We launched an AI feature and there was immediate blowback in the form of negative feedback. We then rebranded it as "Advanced Search," kept the sparkle icon and everything, literally just a find-and-replace of instances of "AI" with "Advanced," pretty much. The negative feedback stopped." | [U] |

**What this means for us:**
- The label effect is consistent across marketing (Cicek), crowdfunding (Kickstarter), text evaluation (Zhu) and
  financial advice (Kapadia). Finance is a high-risk category, so we should expect the effect to be strong there.
- **Two cautions.**
  1. Cicek measured purchase intent after reading a marketing description, not reactions to a label inside an app.
  2. Hiding AI backfires harder than disclosing it (Nyilasy; the AI-washing study).
- The safe path: **label features by what they do**, disclose the mechanism plainly in Settings and on the privacy
  page, and never claim "no AI".

---

## 4. The top 20 complaints, ranked

**How I ranked:**
- *Frequency* comes from the HN theme shares (36 threads, 9,825 comments), the phrase trends (§2.3), GitHub reaction
  counts and the Play Store review counts.
- *Intensity* comes from thread points, how often people say they will leave or have left, and strong language.
- The order combines both and is a judgement. Per-thread peaks show where a theme dominates.

HN theme shares (all 36 threads):
- **Complaints:**
  - hype/marketing 6.0% (weighted 9.1%, ≥5% in 15 threads)
  - ethics 4.7% (7.4%, 11 threads)
  - price/bundling 4.0% (4.2%)
  - slop/quality 3.5% (4.5%, 9 threads)
  - clutter/nagging UI 3.5% (4.1%, 7 threads)
  - privacy/training 3.2% (4.1%, 8 threads)
  - resources 2.8%
  - forced/default-on 2.8%
  - wrong/hallucinates 2.3%
  - deskilling/authorship 1.6%
  - vendor distrust 0.9%
- **Praise:**
  - accepted narrow jobs 8.8% (24 threads)
  - useful/helpful 4.4%
  - local/on-device 3.1%
  - opt-in/off switch 2.1%

| # | Complaint | Frequency signal | Intensity signal | Most relevant to |
|---|---|---|---|---|
| 1 | Forced on me, default-on, can't fully turn it off, AI UI still showing when "off" | "down our throats" ×2 in 2025; "disable AI" 10→53; 7 GitHub issues across 5 notes/editor apps | Firefox off-switch thread 586 points / 546 comments; Zed #6756 +309 and 87 hearts; people say they will switch apps | all |
| 2 | Marketing hype; "AI" as the selling point; features to satisfy investors or KPIs | largest complaint code (9.1% weighted, 15 threads) | 1,084-point WP VIP thread; "Microslop" 1,182 points | all, especially labels |
| 3 | My data leaves the device or trains their model; leaks through AI vendors | 4.1% weighted; 22% of the Gemini-trains thread | 738-point Gemini thread; people left Notion over it | notes, finance |
| 4 | Wrong, confidently wrong, especially numbers, dates and meaning | 2.3%, but 14% in the Copilot-in-Excel thread; "Math Issues" 36,353 Play reviews | "global financial crisis waiting to happen" | sheets, finance |
| 5 | Slop: generic, same-y text in my space | "AI slop" ×20 since 2024; 4.5% weighted | strong language; "garbage" | notes, writing |
| 6 | Clutter: buttons, pop-ups, nagging, upsell cards | 4.1% weighted; 20% of "The AI Aesthetic" thread; 18% of the web-Copilot thread | "go to hell" register | all |
| 7 | Paying for AI I don't use, bundling, price rises | 4.2% weighted; 15% of the Workspace price thread; "Access & Pricing" 31,927 Play reviews | anger, cancellations | all |
| 8 | Ethics: training data, energy, jobs | 7.4% weighted, 11 threads | "ethical boundary"; a moral, not practical, objection | all |
| 9 | Disk, RAM, CPU, battery cost of models | 22% of the Apple Intelligence disk thread (775 points) | "crapware"; "not downloading ~3 gigs" | local model |
| 10 | Breaks my flow: interruptions, ghost text, Tab conflicts | "tab to accept" threads; Smart Compose | 251-point thread on Tab; "focus destroyer" | editor |
| 11 | Takes away my thinking, voice or authorship | 1.6%, but 12% of the cognitive-debt thread | identity-level ("what am I even here for") | notes, writing, budgeting |
| 12 | Useless: solves no problem I have | SellCell 73% / 87% "little to no value" | resignation more than anger | all |
| 13 | Black box: I can't see what it did, can't audit or undo | recurring in Excel, Notion and finance threads | trust-breaking | sheets, DB, finance |
| 14 | Bloat: notes apps losing their core | Evernote, Notion and Anytype threads | people say they switched apps | notes |
| 15 | Vendor reversals: settings reset, opt-outs that expire, renaming instead of removing | MS photo-scan opt-out limited to 3 times a year (844 points); Copilot renamed rather than removed | betrayal language | all |
| 16 | Security: prompt injection; third-party AI vendors leaking data | Notion AI exfiltration demonstrations (2025-09, 2026-01); Fireworks breach (2026-11) | high, but discussed by a smaller technical group | notes |
| 17 | Mascots, personas, chatty assistants | Clippy references everywhere; "Be Like Clippy" thread 356 points | mockery | change sets, chat |
| 18 | Visual tells: sparkles, shimmer, gradients, the "AI aesthetic" | "sparkle" + AI 5→34; "The AI Aesthetic" 378 points | contempt | UI |
| 19 | Slow, laggy, usage limits | "Slow Performance" 23,162 and "Usage Limits" 26,359 Play reviews; Smart Compose arriving late | irritation | local model |
| 20 | Being suspected of using AI (writers); AI detectors | "AI Detectors Get It Wrong" 159 points; authors disclaiming AI | anxiety | writing |

### Details and quotes

**1. Forced, default-on, can't turn off, AI UI still visible when "off".**
- "If it gets taken seriously it would ship with an enable-AI button, not the other way round." (joduplessis,
  HN 46316675, 2025-12-18, Firefox thread) [U]
- "I should have to manually install this AI stuff." (999900000999, HN 46318784, 2025-12-18) [U]
- "I don't even dislike LLMs, I just want to know what I'm sending them and when." The same comment says they were
  looking to leave Notion because it "rolled out AI features without an opt-out (besides emailing them)". (dcre,
  HN 42555854, 2024-12-31) [U]
- "Things like "writing tools" were moved out of the global siri checkbox and enabled by default". (Shank, HN
  49959201, 2026-10-04, about macOS 27; user claim [X]) [U]
- GitHub issues:
  - Joplin #15924 (2026-07-14): "With AI features disabled in the Options (default setting), the "Toggle AI Chat"
    button is visible."
  - AFFiNE #6920 (+41, 12 hearts, 2024-05-13): "Please remove the AI feature popups, or make it possible to disable
    them, as they are also phoning home."
  - AppFlowy #6968 (+20, 2024-10-24): "the editor still shows lots trace of AI features that will definitely not be
    working."
  - Outline #9437 (2025-06-12): "enabled it for my new workspace and cant switch it off."
  - AFFiNE #13276 (2025-07-20), AFFiNE #7511 (+15), AFFiNE #8989 (+10) and AppFlowy #6751 (9 hearts). [U]
- HN 45762358 (134 points, 2025-10-30): "You can't turn off Copilot in the web versions of Word, Excel, or
  PowerPoint". Clutter, hype and privacy each made up 11–18% of that thread.

**2. Hype, marketing, "AI" as the selling point.**
- "I know the "AI label" drives me away. It means the product is unreliable and a black box." (lumb63, HN 41234619,
  2024-08-13, on the WSU study) [U]
- If the first thing said about a product is that it is powered by AI, that is a "strong signal that it isn't
  actually very useful". (bunderbunder, HN 37870751, 2023-10-13, "Every app that adds AI looks like this", 583
  points) [U]
- "Our customers hated it. I haven't seen anything in tech that is hated more." (victor106, HN 48572088, 2026-06-17)
  [U]
- "Our customer base about 70% can't stand AI, 20% doesn't care, and 10% thinks it's the greatest thing in the
  world." (trollbridge, HN 48569512, 2026-06-17; one B2B vendor's anecdote) [U]
- "Microslop" filtered in Microsoft's Copilot Discord (HN 47216047, 1,182 points, 2026-03-02, Windows Latest) [R].
  Microsoft walked back Windows 11 AI entry points (Windows Central, HN 46854951, 2026-02-02) [R]. Microsoft renamed
  rather than removed Copilot (HN 47751936, 2026-04-13). The Copilot+ PC brand was retired (HN 49854945,
  2026-09-26).

**3. Data leaving the device; training on my data; leaks.**
- "I switched to Anytype when Notion launched an AI tool that trains on your data." (staplers, HN 41683760,
  2024-09-28) [U]. This is the user's belief, not an established fact. Notion states it does not train models on
  customer content [C][X]; the point is the perception.
- Finance: "the idea of feeding health and financial data into a LLM is a wild idea ... (Sorry, I mean one ran by a
  company like this private local I'm not opposed to)". (onaclov2000, HN 50754681, 2026-12-04, "Personal Finance in
  Claude") [U]
- "Tell HN: Gemini trains on chat history, even for subscribers" (HN 50363461, 738 points, 2026-11-04). Privacy was
  22% of the comments. [U]
- Notion's help-centre notice, "Security incident involving a third-party AI vendor" (2026-11), covered "Notion AI
  chat transcripts used for the Insights feature" at Fireworks AI (HN 50437106, 167 points, 2026-11-10) [C]. Exact
  wording is from the HN title and summary [X].

**4. Wrong, especially numbers.**
- "Copilot in Excel is a global financial crisis waiting to happen." (Zack Korman on X,
  x.com/ZackKorman/status/1974828240679166396, quoted by teddyh, HN 45726711, 2025-10-27) [U]
- Simon Willison, "I'm worried that they put co-pilot in Excel" (simonwillison.net/2025/Nov/5/brenda/; HN 45820872,
  494 points, 2025-11-05). Wrong or untrustworthy output was 14% of that thread's comments. [U]
- Copilot in Excel "gave my partner a very poor impression on AI's ability to help with financial tasks"
  (tiangewu, HN 46852190, 2026-02-02) [U].
- Gmail: "A client emailed me for a meeting at Monday 2pm. The Gmail AI immediately marked Monday 2am on my calendar
  and it cannot even be deleted." (charlieyu1, HN 45849210, 2025-11-07; another commenter disputed it as
  unevidenced) [U]
- Apple's notification summaries "flip the meaning" (bangaroo, HN 42432335, 2024-12-16) [U]. The BBC false-alert
  case is verified in `respected-patterns.md` E2.

**5. Slop in my space.**
- "Note taking is supposed to be a map of my brain. Not generated garbage from LLMs." (saejox, HN 45343671,
  2025-09-23, Notion 3.0 thread) [U]
- In the same thread a commenter (crystal_revenge) blamed product managers shipping AI to hit KPIs [U].

**6. Clutter and nagging.**
- "AI sparkles and logos and autocompletes are everywhere ... It makes itself the star of the show instead of being
  a backup dancer to my work." (the_snooze, HN 44974841, 2025-08-21) [U]
- "Usually when I see people see a pop-off for Try our AI assistant I hear "Fuck off" or "leave me alone" while they
  close it. It's like everything has a modern Clippy." (saintfire, HN 48569705, 2026-06-17) [U]
- "A Copilot button in Notepad doesn't solve a problem anyone has" (OsamaJaber, HN 46855128, 2026-02-02) [U]
- "If the features are opt-in, fine. If however it seems like the sort of thing that's going to start spamming me
  with Clippy-style "let our AI do your work for you!" popups whilst I'm trying to learn your fucking software, I
  will get aggravated" (ToucanLoucan, HN 46139360, 2025-12-03) [U]

**7. Price and bundling.**
- "I'm angry that I'll have to pay more for features I don't use." (seanvelasco, HN 42711740, 2025-01-15, Workspace
  price rise with Gemini, 336 points / 459 comments) [U]
- A December 2026 HN comment says Notion AI is only on the Business plan ($20/seat) and up [U][X].
- Microsoft 365 Copilot pricing and the ACCC action are verified in `backlash-cases.md`.

**8. Ethics.**
- Zed #6756 (+309 and 87 hearts, 2024-01-26): "For some users/projects this is an ethical boundary, for others just a
  licensing issue". [U]
- Ethics was ≥5% of comments in 11 of 36 threads and 14% of "Not everyone is using AI for everything".

**9. Resources: disk, RAM, CPU, battery.**
- "I'm absolutely not downloading ~3 gigs for a budget app. Everything I need to "ask" the app is already available
  to me in the form of reports, charts, and tables ... anything important to track is already handled
  deterministically." (altmanaltman, HN 50080911, 2026-10-14, on a local-AI budgeting app) [U]
- "remove unwanted crapware" (ryandrake, HN 49958088, 2026-10-04, "Turn off Apple Intelligence on macOS 27 and get
  its disk space back", github.com/omlahore/RemoveMacAI, 775 points / 559 comments). Resources were 22% of that
  thread. [U]
- A local LLM "locked up my system for minutes" (2024throwaway, HN 39376343, 2024-02-14, Reor local-AI notes app)
  [U].
- Chrome's silent 4 GB model and Firefox's CPU-heavy "Inference" process are verified in
  `trust-privacy-resources.md` and `backlash-cases.md` #31.

**10. Breaks my flow.**
- "It's because Tab accepts copilot suggestion, you have to press Enter instead to accept the language server
  suggestion." (diath, HN 46380891, 2025-12-25, "Microsoft please get your tab to autocomplete shit together", 251
  points) [U]
- "I had to disable the auto-complete, because it uses tab to accept, which made it impossible to simply use the tab
  key... you know, to indent my code." (al_borland, HN 39729089, 2024-03-16) [U]
- "the "fancy autocomplete" is a focus destroyer ... Focus shifts from writing to code review." (kibibu, HN 44295017,
  2025-06-17) [U]
- "I disabled Gmail Smart Compose ... I felt like it was putting words into my mouth" (babl-yc, HN 37546711,
  2023-09-17) [U]. Another user found the prediction arrives too late to help (mFixman, HN 35947769) [U].
- "Clippy failed because it interrupted." (victorbuilds, HN 46096096, 2025-11-30) [U]
- Counterpoint: Smart Compose's accept-or-ignore design was praised by kccqzy (HN 39108333) [U].

**11. Thinking, voice, authorship.**
- "What am I even here for if not to have my own ideas?" (gdulli, HN 49452010, 2026-08-26, "It's so hard to finish an
  idea that is not yours and is just suggested by AI", ssp.sh, 263 points) [U]
- Budgeting by hand has value: "I like manually planning and tracking ... The very act of doing this keeps us in sync
  about priorities". (jackvalentine, HN 50754663, 2026-12-04) [U]
- Study: Zhang, Bu and Dhillon, arXiv 2601.10236 (2026, N=176). Felt ownership fell 0.85–1.0 points on a 7-point
  scale with AI writing help. Personalising to the writer's style recovered 0.43. The paper recommends on-demand
  initiation, micro-suggestions, voice anchoring and point-of-decision provenance [S].
- The MIT "cognitive debt" paper (arXiv 2506.08872; HN 44286277, 391 points) is covered in `hci-research.md`.

**12. Useless.**
- SellCell 73% / 87% (§2.1).
- "useless AI features" was cited as a reason for abandoning notes apps (Leomuck, HN 47816517, 2026-04-18) [U].

**13. Black box.**
- lumb63 (above).
- On a local-AI budgeting app, a commenter asked for category review to be directly editable (robotresearcher, HN
  50080275 thread, 2026-10-13) [U].
- The Excel complaint that Copilot "can’t interact with or seemingly even see the contents of the spreadsheet that’s
  in focus" (transcriptase, HN 46196328, 2025-12-08) [U].

**14. Bloat.**
- "I offered to double my payment for an Evernote Classic with just the feature set of 2012 or so. No teams, no chat,
  definitely no AI. Just my notes on every device, searchable and silently synced." (largbae, HN 49673926,
  2026-09-12) [U]

**15. Reversals.**
- "Microsoft only lets you opt out of AI photo scanning 3x a year" (HN 45551504, 844 points) [R].
- iOS 18.3 turned Apple Intelligence on by default; a single report says 18.3.1 re-enabled it for some
  (`respected-patterns.md` E10) [R].

**16. Security.**
- Notion AI prompt-injection exfiltration demonstrations (HN, 2025-09 and 2026-01) and the Fireworks incident above.
  Covered in depth in `failure-harms.md`.

**17. Mascots and personas.**
- "Clippy was pretty universally hated back in it's day though." (amarant, HN 46090681, 2025-11-29) [U]
- In the "Be Like Clippy" movement (HN 46090172, 356 points, Nov 2025) people adopted Clippy as a protest avatar:
  "corporate bullshit shoving AI down our throats and enshittifying everything it touches, that's why I changed my
  profile picture to clippy." (archargelod, HN 46092697, 2025-11-30) [U]
- Microsoft's 2025 Copilot mascot, Mico, was dismissed as "just a Clippy variant" (newsomix9xl, HN 48714179,
  2026-06-29) [U].
- "LLMs launch into a whole reply that is 10x longer than actually needed (or wanted)", in a manner the same commenter
  called "Clippy-like" (insane_dreamer, HN 47042094, 2026-02-17) [U].

**18. Visual tells.**
- "Tools with sparkles button can go to hell." (aitchnyu, HN 44655983, 2025-07-23, Zed disable-AI thread) [U]
- One commenter called the icon a "sparkle-signal to the board" (keybored, HN 50744092, 2026-12-03) [U].
- In GitLab and Jira, sparkles are now the de facto "call the AI" button (Izkata, HN) [U].
- Jim Nielsen, "The AI Aesthetic" (blog.jim-nielsen.com, HN 49117099, 378 points, 2026-07-30) catalogues "beige/cream
  colors, orange accents, and serif typefaces", shimmering text and sparkles. Clutter and visual complaints were
  20% of that thread's comments.
- NN/g on sparkles is covered in `native/ambient-ux.md` [49].

**19. Slow, limits.**
- Play Store counts in §2.4.
- Smart Compose "late" (mFixman, above).

**20. Suspicion and detectors (writers).**
- "AI Detectors Get It Wrong. Writers Are Being Fired Anyway" (HN 40657238, 159 points, 2024-06-12) [R].
- Authors now preface essays with "I did not use AI to write this essay." (zxlk21e, HN 47678706, 2026-04-07) [U].
- "AI is destroying the trust between writers and readers" (The Atlantic, 2026-11; HN 50481870, 378 points) [R].
- One reader there: "I don't mind AI content at all when it's disclosed and I choose to participate. But I regard it
  as betrayal when I expect human effort on the other side" (npteljes, HN 50496248, 2026-11-14) [U].
- Some users of a local grammar checker fear that its edits would trigger AI-detector false flags (londons_explore,
  HN 44556684 thread, "Refine – A Local Alternative to Grammarly", 408 points, 2025-07) [U].

---

## 5. What people praise, use and would pay for

1. **Narrow, quiet jobs that "just work".** This was the largest single code in our sample (8.8%; ≥5% in 24 of 36
   threads).
   - ML "just did its job in the background without the underlying tech being shoved in your face" (nerdjon, HN
     48569520, 2026-06-17) [U].
   - The examples people name are spam filtering, OCR, search, transcription, translation, photo search and
     categorisation.
2. **Q&A and "related notes" over one's own notes.**
   - Notion AI's praised uses on HN are Q&A over workspace docs and meeting notes [U].
   - Obsidian: Smart Connections has 1.30M downloads and Copilot 4.55M.
   - Counterpoint: Reor's related-notes results were called "nonsensical" (HN 39372159, 2024) [U]. Quality decides
     whether this is a feature or slop.
3. **Formula help that produces a formula, not an answer.**
   - "Gemini in sheets is not that hot yet ... But if I ask Gemini to build be formulas and than just paste them into
     Google Sheets the results are pretty darn good." (subpixel, HN 46593169, 2026-01-12) [U]
   - By April 2026 some users praised Excel's Copilot. An Excel lead on HN conceded earlier versions were "genuinely
     limited" (brian-jones, HN 47794172, 2026-04-16) [C].
4. **Transaction categorisation.**
   - Actual Budget's top AI requests:
     - #4466 (+16, 2025-02-27): "I realise it's a little cliche and a bit of a fad right now". The requester still
       wanted automatic tagging.
     - #7128 (+11, 2026-03-04)
     - MCP access: #5009 (+14) and #9152 (+6)
   - Firefly III #9753 (+4/−1).
   - But: YNAB4 "was already quite capable of learning the categories for transaction, of course after you've
     provided them a few times. This still works good to this day, without LLMs". The same user warns that fully
     automated recognition "creates too much distance between you spending money (and the application just
     confirming that) and the wish for conforming to your predefined budget". (mrngm, HN 42604764, 2025-01-05) [U]
   - A budgeting-app developer says: "The only AI I built is opt-in and uses Jev AI to auto categorize transactions
     that are stripped of info." (joewhale, HN 50420552, 2026-11-09) [U]
5. **Asking questions of one's own money data.**
   - "AI financial advice is surprisingly good" (MIT Sloan; HN 49139102, 351 points / 395 comments, 2026-08-01)
     [R][U].
   - One user said an assistant legitimately gave good advice on organising budget categories and spotting
     long-term patterns (dmix, HN 49139182) [U].
   - Another uses natural-language queries such as "Review all recurring transactions" (KingMachiavelli, HN
     50372726) [U].
   - Counter-evidence: Kapadia et al. 2026 [S] (§3).
6. **Local grammar and dictation.**
   - "Refine – A Local Alternative to Grammarly" (HN 44556684, 408 points, 2025-07). Local/on-device praise was 10%
     of its comments and accepted narrow jobs 13%.
   - Local dictation apps recur in Show HN.
7. **Bring-your-own-agent access to my data (enthusiasts).**
   - "I have and will continue to switch from services that try and lock my agents out to ones that don't (or write
     my own)." (joshstrange, HN 50486627, 2026-11-13) [U]
   - Obsidian's API/CLI strategy (kepano) [C], Theo Notes' MCP server (Show HN 50720052) and Actual's MCP requests
     point the same way.

**Willingness to pay (thin evidence; flagged):**
- People pay for capability (Play Store "Access & Pricing" complaints exist because AI features sit behind paywalls
  that people want past).
- They resent paying for *bundled* AI (#7).
- At least one user offered to pay **double** for *no* AI (largbae).
- I found no reliable survey of willingness to pay for AI in notes or finance apps. That is an open question.

---

## 6. Segments

| Segment | Rough size (best available) | What they want | What sets them off | What wins them |
|---|---|---|---|---|
| **Enthusiasts** | Pew: 10% more excited than concerned; the trollbridge anecdote: 10%; Shift: 32% use AI daily (vendor) | Capability, agent access, choice of model, cloud quality | Lock-outs; weak local models; "toy" features | Real capability; open data (CLI/MCP/files); a power-user setting |
| **Pragmatists** | Pew: 38% equally excited and concerned; Harris/Quad: 74% open if they can ignore or turn off | Time saved on chores; accuracy | Wrong numbers; extra steps; nagging | Narrow, checkable features; preview and undo; silence when unsure |
| **Skeptics** | Pew: 50% more concerned than excited | Proof before trust | Hype, labels, sparkles, "AI" in marketing | No hype; features named by function; easy to ignore |
| **Ethical objectors** | Android Authority poll: about a third avoid AI (self-selected); Zed #6756's 309 upvotes; ethics ≥5% in 11 of 36 threads | Nothing generated, on principle (training data, energy, labour) | Any default AI; AI in their writing; being asked repeatedly | A product that is complete without AI; one clear "no"; never asked again |
| **Privacy-focused** | DuckDuckGo poll 90% "no AI" (self-selected); "local LLM" mentions ×2.9 since 2024 | Nothing leaves the device, provably | Phoning home; vendor breaches; claims they can't check | Network log; offline mode; no account; open model weights and licence |
| **Non-technical newcomers** | Datos: 21% use AI chat versus 86% search on desktop (via Weinberg; [X]); the SellCell "little or no value" figures | It works without learning anything | Being confused by AI prompts; wrong answers that look authoritative; the first impression | Invisible help in familiar UI (a formula appears; a category is suggested); no new concepts |

**Notes on segments:**
- The same person moves between segments by context. A finance pragmatist can be a writing objector.
  - "I like manually planning and tracking" (jackvalentine) came from someone happy to use AI elsewhere.
  - onaclov2000 objects to cloud LLMs for finance but is "not opposed" to private local ones.
- Design for the strictest context in each surface: writing and finance strict, filters and formulas relaxed.
- Newcomers are under-represented in every source here. Pew's 2026 "Why don't people use chatbots" (unverified)
  would fill this gap.

---

## 7. Reactions to local/on-device AI and to "off by default"

**Local: positive.**
- Local/on-device praise was 3.1% of all comments and ≥5% in 9 of 36 threads. It reached 21% in the Pulse Local
  thread and 14% in the Reor thread.
- "I love the idea of local only apps woth no network comms. I do wish macOS had some way you could enforce that ...
  Rather than trust the claims of the developer." (lathiat, HN 50081052, 2026-10-14) [U]. People want *proof*, not
  claims.
- The most-upvoted AI issues in Zed, AFFiNE and AppFlowy ask for local or Ollama models: Zed #15968 (+487), Zed
  #4424 (+246), AFFiNE #6872 (+23), AppFlowy #5374 (+14), AppFlowy #7686 (16 hearts).
- "I don't understand why you would want to remove well-balanced and relatively small local-inference models"
  (_pdp_, HN 49958389, 2026-10-04) [U].

**Local: negative or indifferent.**
- "“its private” is not a selling point, whats other differentiators does it have?" (yieldcrv, HN 50081366,
  2026-10-14) [U]
- The 3 GB objection (altmanaltman, above).
- The Apple Intelligence disk-removal tool was popular (775 points). Apple's model is largely local; people objected
  because it was *unasked-for*.
- Obsidian: only about 6% of AI-plugin downloads go to local-mentioning plugins. When people opt in, most choose
  cloud quality.
- Reor: a local LLM "locked up my system for minutes" (2024).
- The sibling `trust-privacy-resources.md` §1 establishes that "local is necessary but not sufficient": Recall was
  local and still the most criticised AI feature of 2024.

**Off by default: positive.**
- The Firefox threads asked for exactly this:
  - "Why not make them disabled by default" (jamesgill, HN 46316444) [U]
  - joduplessis and 999900000999, above.
- Shift: 22% want features off unless they opt in, and 32% want to be asked first.
- Harris/Quad: 73% want on/off control.
- dcre: "I just want to know what I'm sending them and when."

**Off by default: the uncomfortable part.**
- Most people never touch the switch. The Firefox kill switch was used by about 1% (single report).
- Off by default therefore means **most users will never discover the feature**. That is acceptable only if the
  product is complete without it.
- One honest, non-repeating mention at first run, or in an obvious Settings section, is the most discovery we can
  add without nagging (respected-patterns P21: "low use is not a target").

**Download-gated is the strongest form of opt-in.** Two conditions recur in the evidence:
1. The size and its cost must be visible before the click (contrast Chrome's silent 4 GB download).
2. Removal must actually free the space and must survive updates (contrast the Apple Intelligence re-enable
   reports).

---

## 8. Words and visuals that set people off

| Trigger | Evidence | Safer alternative |
|---|---|---|
| The word "AI" in feature names, buttons and marketing | Cicek 2024 [S]; Kickstarter −39.8% [S]; WP VIP 60% [P][X]; safety1st's rename anecdote [U]; lumb63 [U] | Name the action: "Write formula", "Suggest categories", "Filter by description" |
| "Copilot", "assistant", "agent", "magic", "smart", "powered by AI", "AI-first" | "Microslop" (1,182 points); bunderbunder's "strong signal that it isn't actually very useful"; renaming-not-removing backlash | Verbs and nouns of the task |
| Sparkle or wand icons | the_snooze; aitchnyu; keybored ("sparkle-signal to the board"); Izkata; "sparkle" + AI mentions ×7 since 2024; NN/g (sibling) | Reuse the existing icon of the feature (filter, function, tag) |
| Shimmer, glowing gradients, purple/indigo, pulsing "thinking" states | Jim Nielsen "The AI Aesthetic" (2026-07-30); `docs/DESIGN.md` §9 already bans purple/indigo gradients and glow | The app's normal progress pattern; a plain inline "Working…" |
| Beige or cream background with serif display and orange accents (the "AI aesthetic") | Nielsen; the repo already rejected a serif for this reason (`PROGRAMME-v3.md`) | Keep the house style |
| Mascots, avatars, named personas | Clippy everywhere; Mico "just a Clippy variant"; "Be Like Clippy" used Clippy as a *protest* symbol | No character; the output appears where it is used |
| Pop-ups, coach marks, "Try …" banners, upsell cards | saintfire; ToucanLoucan; clutter 18–20% of comments in the web-Copilot and AI Aesthetic threads | One Settings entry; one optional first-run mention |
| Chatty or over-positive tone ("Great question!", long preambles) | Kickstarter study: excessively positive tone backfired [S]; insane_dreamer on 10× long replies | One-line, factual copy; show the artefact |
| "Private AI" as the headline | yieldcrv; Obsidian's 6% local share | Lead with the job; privacy as a fact in Settings |
| Denial ("no AI here") while shipping a model | Nyilasy 2025: deceptive denial worse than honest negation [S]; AI-washing study [S] | Plain disclosure in Settings, the About page and the privacy page |

---

## 9. By category

### 9.1 Notes and knowledge apps (Notion, Obsidian, Evernote, Bear, Craft, Apple Notes, Logseq, Anytype)

- **Notion.**
  - The most-discussed example of AI added to a notes app. Complaints: no self-serve opt-out in 2024 (dcre; nunez
    said disabling took a support request), "generated garbage" (saejox), price tiers, prompt-injection
    exfiltration, and the 2026-11 third-party vendor incident.
  - Praise: Q&A over workspace documents and meeting notes.
  - Bundling AI into plans in May 2025 is covered in `backlash-cases.md`.
- **Obsidian.**
  - No built-in AI. Users opt in through plugins: 8.5% of downloads, Copilot #5. The CEO publicly contrasts this
    with competitors' "AI junk".
  - This is the clearest evidence that **opt-in AI in a notes app gets adopted without backlash**.
- **Evernote.** Bloat complaints include AI ("definitely no AI").
- **Anytype and Logseq.** Chosen by some *because* they are private, local-first and without built-in AI
  (staplers). Logseq AI plugins exist and get modest interest.
- **Bear, Craft and Apple Notes.** Too little AI-specific discussion on HN to say anything. Apple Notes users are
  affected by system-wide Writing Tools (Shank, _nothing: "I hate text predictions").
- **Open-source notes apps (AFFiNE, AppFlowy, Joplin, SiYuan, Outline).** Users ask for two things, both loudly:
  1. A **real off switch** that removes all AI UI.
  2. **Local models.**

  A request for database AI autofill (SiYuan #10833) drew only +3.

### 9.2 Spreadsheets (Excel Copilot / COPILOT(), Gemini in Sheets)

- **Fear.** Silent wrong numbers in consequential sheets ("global financial crisis"; Simon Willison's "Brenda"
  post). Non-reproducible AI cell functions are covered in `hci-research.md`, including Microsoft's own guidance
  that the COPILOT() function is not for tasks that need accuracy or reproducibility.
- **2025 experience.**
  - Copilot in Excel "quickly got into a loop of “that’s not possible… oh yea here is how you do that… oh you are
    right that didn’t work because it’s not possible”" (mathgeek, HN 46159984, 2025-12-05) [U].
  - It "can’t interact with or seemingly even see the contents of the spreadsheet that’s in focus" (transcriptase,
    HN 46196328, 2025-12-08) [U].
  - It gave a partner "a very poor impression" (tiangewu) [U].
- **2026.**
  - Improvements acknowledged (HN 47796388) [U]; brian-jones [C].
  - Gemini-written formulas pasted into Sheets are "pretty darn good" (subpixel) [U].
- **Reading.** Formula generation is welcome. AI that *produces values* in cells is feared.

### 9.3 Personal finance (YNAB, Monarch, Copilot Money, Quicken, Actual Budget)

- **Most wanted:**
  1. Auto-categorisation (Actual #4466, #7128; Firefly #9753).
  2. Natural-language questions over one's own transactions (KingMachiavelli, dmix).
  3. Agent or MCP access (Actual #5009, #9152; joshstrange).
- **Most feared:**
  1. Data going to a cloud LLM. onaclov2000; howunfortunate trusts Monarch's in-app AI "privacy-wise somewhat
     more than just hooking up Anthropic to Plaid" (HN 50754765) [U].
  2. Losing the reflective value of manual budgeting (jackvalentine).
  3. Wrong numbers.
- **Developer sentiment:** "more and more of these budget apps bring in LLMs which is such a bad idea" (joewhale).
- **Local-AI budgeting (Pulse Local, Show HN, 2026-10-13).**
  - Praised for being local (21% of comments).
  - Rejected by one prominent commenter for its ~3 GB size and for solving problems "already handled
    deterministically".
  - The request for editable category review.
- **No usable data** on Quicken's or Copilot Money's AI features from reachable sources. Monarch's AI is mentioned
  neutrally to positively.

### 9.4 Writing (Smart Compose, Grammarly-type tools, Apple Writing Tools, writers)

- **Users.** Ghost-text prediction is divisive:
  - "putting words into my mouth" (babl-yc)
  - "focus destroyer" (kibibu)
  - "I hate text predictions" (_nothing)
  - Defended for its accept-or-ignore design (kccqzy)
  - A parent found Smart Compose was on by default on their elementary-school child's school-issued Chromebook,
    which muddied whose words an assignment contained (bruckie, HN 47341211, 2026-03-11) [U]
- **Writers.**
  - The dominant 2026 feeling is broken trust between writers and readers (The Atlantic; HN 50481870).
  - Authors have to say they did not use AI.
  - Writers fear detectors.
- **Research (via `hci-research.md` and §4 #11).** Ownership drops with AI-written text. On-demand, small
  suggestions and visible provenance reduce the drop.
- **Reading.** In a writing surface, the default must be "the words are yours". Any generated text must be
  explicitly requested and traceable.

---

## 10. Evidence that cuts against the popular narrative

1. **AI is mass-market.**
   - Shift: 32% use AI daily.
   - An HN commenter noted ChatGPT is among the most visited sites (daishi55, HN 44478279 thread) [U].
   - A Microsoft paper says more than 30% of US working-age people use AI 90+ minutes a month (quoted in HN
     48527700) [X].
   - The "backlash" coexists with heavy use.
2. **Opt-in AI is adopted.** Obsidian: 14.6M AI-plugin downloads, Copilot #5.
3. **Off switches are rarely used.** Firefox: about 1% (single report). The switch is a promise. Its value is trust,
   not clicks.
4. **"No AI" as a growth strategy is unproven.**
   - LibreOffice's record was within normal variation.
   - DuckDuckGo's growth figures are relative only.
   - The repo's own `PROGRAMME-v3.md` warns: "Don't market 'no AI' as identity, either".
5. **The 90% polls are self-selected** (DuckDuckGo; Android Authority).
6. **Sentiment differs by country.** Gallup and Edelman titles suggest much higher optimism outside the US
   ([X]; unverified).
7. **Competence fixes some of the complaints.**
   - The Play Store study shows people in AI apps complain about wrong maths, poor answers and limits, not about AI
     existing.
   - Excel Copilot's reception improved in 2026 as it got better.
   - Many "useless" complaints are really "not good enough yet". This matters for a 1–2B model: **a weak AI feature
     earns the "slop" and "useless" complaints even if it is opt-in and local.**
8. **The privacy argument does not carry the product.** Local is necessary for our audience but is not a reason to
   download 1–3 GB (yieldcrv, altmanaltman).
9. **HN is not the market.** HN skews sceptical. Yet our likely early adopters (privacy-minded, local-first users)
   look a lot like HN. Its tone is a fair stress test for us, if not for everyone.

---

## 11. Source index (beyond inline links)

- **HN Algolia API:** `https://hn.algolia.com/api/v1/search_by_date` and `/items/<id>`, queried 2026-12-15. Threads
  coded (id, points, comments):
  - 49957116 (775/559), 47216047 (1182/548), 48569278 (1084/547), 46316409 (586/546), 48527700 (512/520)
  - 42710978 (336/459), 44286277 (391/426), 42431090 (351/397), 49139102 (351/395), 44478279 (458/392)
  - 47133313 (464/339), 45820872 (494/334), 45551504 (844/329), 46934404 (471/320), 41231731 (343/305)
  - 46854951 (210/285), 44660519 (577/269), 49610538 (722/237), 46090172 (356/217), 37870437 (583/209)
  - 44556684 (408/209), 50754549 (217/207), 50363461 (738/200), 49450898 (263/187), 49117099 (378/176)
  - 48675435 (381/173), 45848504 (260/164), 46380475 (251/152), 48359130 (309/130), 42120331 (99/127)
  - 50090799 (137/123), 39372159 (411/102), 50080275 (122/71), 45304816 (60/66), 50437106 (167/60)
  - 45762358 (134/45), 50481870 (378/239; read, not coded)
- **GitHub issues (via the search API, 2026-12-15):**
  - zed-industries/zed #6756, #15968, #4424
  - toeverything/AFFiNE #6920, #6872, #7511, #8989, #13276
  - AppFlowy-IO/AppFlowy #6968, #6751, #5374, #7686, #4981
  - laurent22/joplin #15924
  - outline/outline #9437
  - actualbudget/actual #4466, #7128, #5009, #9152
  - firefly-iii/firefly-iii #9753
  - siyuan-note/siyuan #10833
- **Obsidian:**
  `https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugin-stats.json` and
  `community-plugins.json`, fetched 2026-12-15.
- **arXiv:** 2506.10785, 2602.15698, 2410.03723, 2507.04352, 2608.09019, 2610.11788, 2605.00582, 2601.10236,
  2506.08872.
- **Journal:** Cicek, Gursoy and Lu 2024, DOI 10.1080/19368623.2024.2368040. Schilke and Reimann 2025, OBHDP (via
  sibling).
- **Surveys and press verified in sibling files:** Pew 2025-09-17; Shift (Mar and Sep 2026); Harris/Quad (2026);
  Android Authority poll (Feb 2026); TechSpot on the DuckDuckGo poll (Jan 2026); TechCrunch on DuckDuckGo
  (2026-06-01); TNW on Firefox (2026-06-12).
- **Scratch data and scripts:** `work-user-sentiment/` (scripts in `scripts/`, downloads in `dl/`).

---

## (a) Rules for us

Each rule is phrased so a test or review can check it. The evidence is summarised in brackets.

1. **No AI surface exists before opt-in.**
   - The rule: in a fresh profile with no model installed, the rendered app has zero AI entry points (buttons,
     chips, menu items, ghost text, empty-state hints, badges, tooltips). The only exceptions are one section in
     Settings and one command-palette entry that leads to it.
   - Test: a DOM and string audit across every route, run in e2e.
   - Evidence: Joplin #15924, AFFiNE #13276/#6920, AppFlowy #6968/#6751 and Outline #9437 all filed "visible while
     off" bugs; "down our throats" doubled in 2025; Firefox thread 586 points.
2. **One switch removes everything, and it persists.**
   - The rule: turning the master switch off hides every model feature (current and future), stops the model
     process, and offers to delete the model files, freeing ≥99% of the bytes they used. No update may turn it back
     on or re-download the model.
   - Test: toggle off, run the audit from rule 1, check disk, run the upgrade-migration test.
   - Evidence: Firefox 148 "Block AI enhancements" covers future features; Zed `disable_ai`; VS Code
     `chat.disableAIFeatures`; Apple Intelligence disk thread 775 points; re-enable and re-download reports (Apple
     18.3.1, Chrome).
3. **We never ask twice.**
   - The rule: at most one optional, skippable mention during first run, and none after it is dismissed. No banners,
     coach marks, "Try…" prompts, "New" badges or upsell cards for model features.
   - Test: in a 30-day simulated-use run with AI off, model features are mentioned exactly 0 times after first run.
   - Evidence: saintfire, ToucanLoucan, Clippy, the clutter code (4.1% weighted; 18–20% in some threads); Pew's
     6 in 10 want control.
4. **Name the function, never the technology, in the working UI.**
   - The rule: buttons and menus use task verbs ("Write formula", "Suggest categories", "Filter by description",
     "Continue sentence"). The strings "AI", "Copilot", "assistant", "agent", "magic", "smart" and "powered by" do
     not appear in feature UI.
   - Test: a copy-lint over `src/`, run in CI.
   - Evidence: Cicek 2024; Kickstarter −39.8%; Zhu 2024; safety1st's rename anecdote; lumb63; bunderbunder.
5. **Disclose plainly, never deny.**
   - The rule: Settings, the About page and the privacy page state in plain words that suggestions come from a
     language model running on this device. They name the model, its size, its licence and where its training data
     came from. Marketing never claims "no AI" or "AI-free".
   - Test: the disclosure exists in all three places; a marketing copy review.
   - Evidence: Nyilasy 2025 (deceptive denial is worse); the AI-washing study (AIES 2026); npteljes "disclosed and I
     choose to participate"; the PROGRAMME-v3 "Don't market 'no AI' as identity".
6. **No AI visual vocabulary.**
   - The rule: no sparkle, wand, star or brain icons, glow, shimmer, animated gradients, mascots, avatars or named
     personas for model features. Suggestions use the same neutral "suggested" style as non-model suggestions (for
     example, rule-based categories).
   - Test: icon and token audit; the `docs/DESIGN.md` §9 guard extended to these icons.
   - Evidence: the_snooze, aitchnyu, keybored, Izkata; Nielsen's "AI Aesthetic"; Clippy and Mico; NN/g (sibling).
7. **Produce programs, not answers.**
   - The rule: every natural-language feature outputs an artefact the non-AI UI can edit: a filter, a formula, a
     rule or a query. Our engine, not the model, computes every displayed result.
   - Test: for each feature, the output round-trips through the ordinary editor; a unit test confirms that result
     values come from the engine.
   - Evidence: Excel complaints (C03 14% in the Excel thread); subpixel's "pretty darn good" pasted formulas;
     altmanaltman's "handled deterministically"; Korman.
8. **The model never writes a number, amount, date or relation unconfirmed.**
   - The rule: no code path writes model-generated numeric, currency, date or relation values into a cell, field or
     transaction without an explicit accept on a preview.
   - Test: a code audit plus property tests on the write paths.
   - Evidence: Gmail "Monday 2am"; Copilot in Excel; Apple summaries that "flip the meaning"; Kapadia 2026; Play
     Store "Math Issues" 36,353.
9. **Preview, Confirm, single Undo, recorded provenance.**
   - The rule: every model-initiated change appears as a readable diff, applies only on Confirm, reverts as a whole
     with one Undo, and is recorded in history as "suggested", with the request that produced it.
   - Test: e2e for each change type; a history-inspection test.
   - Evidence: lumb63 "black box"; robotresearcher's editable review; Zhang/Bu/Dhillon 2026 point-of-decision
     provenance; respected-patterns P16.
10. **Zero network egress from model features, provably.**
    - The rule: model features make no network calls (including model updates, which happen only on an explicit
      click). The app shows a user-visible network log or offline indicator. A release test runs every model feature
      with networking disabled.
    - Test: an e2e run in a no-network sandbox; a test that the network log is empty.
    - Evidence: lathiat "Rather than trust the claims of the developer"; AFFiNE #6920 "phoning home"; Gemini-trains
      thread (privacy 22% of comments); the Notion/Fireworks incident.
11. **Lead with the job, not with privacy.**
    - The rule: the download screen and any release notes describe the concrete tasks the model enables, each with
      an example. "Private" or "on-device" appears as a fact, never as the headline.
    - Test: copy review.
    - Evidence: yieldcrv "“its private” is not a selling point"; altmanaltman; Obsidian local AI plugins about 6% of
      AI-plugin downloads.
12. **Download honesty.**
    - The rule: before download, show the exact size, the free disk space and what it enables. Download only on an
      explicit click; make it resumable and cancellable. Offer the smallest tier that does the listed jobs. "Remove
      model" frees the space and is one click.
    - Test: the stated size matches the bytes on disk within 1%; the remove test frees ≥99%.
    - Evidence: "not downloading ~3 gigs for a budget app"; the Apple Intelligence disk thread; Chrome's silent 4 GB
      (sibling).
13. **No idle compute; never block input.**
    - The rule: no inference while the user is idle or the app is in the background. The model loads on first use
      and unloads after a timeout. Typing latency with the model loaded stays within the existing editor budget.
    - Test: an idle-CPU check (0% attributable to the model over 10 minutes idle) and the typing-latency perf spec
      with the model loaded.
    - Evidence: Reor "locked up my system for minutes"; Firefox Inference CPU (sibling #31); resources 22% of the
      Apple thread.
14. **In writing, suggestions are requested, not ambient, by default.**
    - The rule: after the model is downloaded, inline continuation stays off until the user turns it on separately,
      or it appears only when the user presses a dedicated shortcut. The editor never inserts generated prose
      without an explicit request.
    - Test: check the default settings after download; e2e shows no ghost text without the request.
    - Evidence: babl-yc, kibibu, _nothing, gdulli; Zhang/Bu/Dhillon on-demand initiation; the writer-trust thread.
15. **Never steal a key that already means something.**
    - The rule: accepting a suggestion is never bound to Tab, Enter or Space in contexts where those keys indent,
      move cells, nest lists or confirm. The accept key is shown next to the suggestion.
    - Test: e2e in a list, table and code block with a suggestion visible. Tab still indents and Enter still makes a
      new line.
    - Evidence: diath (251-point thread), al_borland; `src/features/editor/extensions/keymap.ts` Tab indent
      (sibling `backlash-cases.md`).
16. **Silence when unsure.**
    - The rule: every suggestion type has a confidence threshold and abstains below it. Precision is measured on a
      held-out set before shipping, and the feature ships only above an agreed bar.
    - Test: an eval-set gate in CI for each feature (abstain rate and precision reported).
    - Evidence: the wrong/hallucinates code; Smart Reply shown on about 11% of messages by design (sibling); "slop"
      ×20.
17. **Deterministic first, model for the remainder, source shown.**
    - The rule: rules, history and exact matches run before the model, and work with no model installed. Each
      suggestion says where it came from ("from your rule", "from past transactions", "suggested").
    - Test: the categorisation pipeline's order is unit-tested; the no-model e2e passes.
    - Evidence: mrngm "without LLMs" (YNAB4); `src/backend/types.ts:1176` confidence rule/learned/none; joewhale;
      altmanaltman.
18. **The product is complete without the model.**
    - The rule: every non-generative feature works identically with AI off, and the whole e2e suite passes with the
      model absent.
    - Test: CI runs the suite in the AI-off configuration.
    - Evidence: Zed #6756's "ethical boundary" (+309, 87 hearts); Pew 50% concerned; about a third avoid AI
      (self-selected); Firefox: about 1% use the switch, so most never decide either way.
19. **No price for AI, ever.**
    - The rule: model features never sit behind a higher tier, and the base price never rises to pay for them.
    - Test: pricing review.
    - Evidence: seanvelasco; the Workspace thread (price 15% of comments); Notion AI tiering; Microsoft 365 and the
      ACCC (sibling).
20. **Short, factual model copy.**
    - The rule: model-generated UI text is at most one line, or a structured artefact. No greetings, no
      exclamation marks, no praise, no first-person persona.
    - Test: a copy-lint over model output templates; an eval check of output length.
    - Evidence: the Kickstarter study's "excessive positive tone" backfire; insane_dreamer's 10× long replies;
      Clippy.
21. **Measure trust, not usage, locally.**
    - The rule: success metrics are local and never transmitted: suggestions kept after 60 s, undo within 60 s,
      per-feature mutes. Acceptance rate and "AI usage" are never optimisation targets.
    - Test: the metrics view exists; no telemetry endpoints.
    - Evidence: respected-patterns P21; Firefox 1%; crystal_revenge on KPI-driven AI.
22. **Open data for people who bring their own AI (P1).**
    - The rule: workspace data stays exportable in open formats, and nothing blocks external tools the user runs.
      CLI or MCP access is a P1 option, not a v1 promise.
    - Test: the export round-trip tests that already exist.
    - Evidence: joshstrange; Actual #5009 (+14); Obsidian Copilot #5 and Obsidian's API/CLI strategy (kepano).

---

## (b) The current sketch, judged

| # | Sketch element | Verdict | Reason |
|---|---|---|---|
| 1 | Grey ghost-text completions in the editor, accepted with Tab | **Change** | The most divisive pattern in the evidence ("putting words into my mouth", "focus destroyer", "I hate text predictions"). Tab-to-accept is a named, upvoted pain (251-point thread) and conflicts with our editor's Tab indent. Keep the capability, but: (a) off by default even after download, as a separate opt-in or an on-request shortcut; (b) never Tab, Enter or Space; show the accept key; (c) only at the end of a block after a pause, at most one short clause; (d) dismissed by any other key; (e) never in tables, money or number contexts; (f) recorded as "suggested" in history. Rules 14, 15, 9, 16. |
| 2 | Suggested values for empty database fields | **Change** | Ambient fills across a table are the clutter and "wrong value" complaints in one feature, and demand for it is thin (SiYuan #10833: +3). Make it requested: a "Suggest values for empty cells" command that produces a previewed change set; or, on focus of a single empty text or select cell, one suggestion. Never for number, currency, date, relation or formula fields. Defaults, history and rules come first, and the source is shown. Rules 8, 9, 16, 17. |
| 3 | Plain language in the filter bar becomes a real, editable filter | **Keep** | It matches what people praise: narrow, checkable, programs not answers, no new concept. Conditions: show the parsed filter chips before or as they apply; the filter is fully editable in the normal UI; fall back to plain text search when unsure; no "AI" label or sparkle (the input is just the filter bar). Rules 4, 6, 7, 16. |
| 4 | A described calculation becomes a formula, with the engine-computed result previewed before insert | **Keep** | The strongest positive evidence in spreadsheets: formulas written by a model and checked by the engine are praised, while values from the model are feared (Excel complaints, Korman). Conditions: show the formula, highlight the referenced ranges, show the engine result and a one-line explanation, and insert an ordinary formula. Never a live AI cell function that recomputes non-deterministically. Abstain when ranges are ambiguous. Rules 7, 8, 16, 20. |
| 5 | Suggested categories for new transactions | **Change** | The most-requested AI feature in finance apps (Actual #4466, #7128; Firefly #9753), so keep the feature. But it already works without a model (`confidence: 'rule' \| 'learned' \| 'none'`) and users value deterministic learning ("without LLMs"). So: rules and history first; the model only for the remainder, shown in the import review with its source; batch-accept; inline editing; never auto-applied silently; offer "Always categorise X as Y" to turn a model suggestion into a rule. Respect people who budget by hand (jackvalentine): suggestions can be muted per account. Rules 8, 9, 17. |
| 6 | Bigger requests become an in-place, previewed change set with one Confirm and one Undo | **Change** | The pattern (preview, Confirm, single Undo) is right and matches what people ask for against "black box" AI. The risk is scope. Bigger requests are where a 1–2B model is weakest, so they invite the "wrong" and "slop" complaints. Make it user-invoked only, from a command, never proactive. No chat persona or avatar. Show a readable diff with counts. Cap the size of a change set. Exclude deletes, or require a separate confirm for them. Never touch money amounts or dates without per-item confirmation. Abstain with a plain "Can't do that reliably" rather than guess. Record provenance. Rules 8, 9, 16, 20. |
| 7 | Everything runs locally; nothing leaves the device | **Keep** | Local is the price of entry for our likely early adopters ("local LLM" ×2.9 since 2024; local models top the upvoted requests; onaclov2000 "private local I'm not opposed to"). But local is not sufficient (Recall was local), and "private" does not sell on its own (yieldcrv; only about 6% of Obsidian AI-plugin downloads are local). Back the claim with proof (a no-network test, a visible network log, offline mode), a resource budget (no idle compute) and job-first copy. Rules 10, 11, 13. |
| 8 | AI stays off until the user downloads the model (1–3 GB) | **Keep** | This is the opt-in people ask for ("I should have to manually install this AI stuff"; "enable-AI button, not the other way round"; Shift 22% / 32%; Harris 73%), and it avoids the default-on backlash entirely. Conditions: no AI UI at all before download; one Settings section and at most one skippable first-run mention; the exact size and the jobs listed before the click; the smallest tier that does the jobs; one-click removal that frees the space; settings and removal survive updates. Expect the 1–3 GB size itself to put some pragmatists off ("not downloading ~3 gigs for a budget app"), and expect few people to find it. That is acceptable only because rule 18 makes the product complete without it. Rules 1, 2, 3, 5, 12, 18. |

---

## Fact-check

Skeptical review, 2026-12-15. I tried to refute the claims the rules lean on most. Nothing above this heading was changed.

**What I could reach.**
- Reachable: the HN Algolia API (items and search), the arXiv export API and PDFs, GitHub issue search through `gh api search/issues`, and raw.githubusercontent.com.
- Not reachable:
  - WebSearch: the turn's shared budget was already used up when this check started.
  - `www.pewresearch.org`: DNS refused.
  - `blog.mozilla.org` and `thenextweb.com`: proxy 403.
- So press and poll figures could only be checked where HN commenters quote them.

**Labels.**
- [P]: primary text read today (paper PDF, issue body, plugin JSON).
- [HN]: read today through Algolia.
- [PK]: prior knowledge, not re-fetched today.

Scripts and downloads are in `work-user-sentiment/factcheck/`.

### Verdicts

| # | Claim (where) | Verdict | Evidence and correction |
|---|---|---|---|
| 1 | "down our throats" was 85/167/161 in 2024/25/26 and "doubled" (§0.1, §2.3, rules 1 and 3) | **Corrected** | **[HN]** The counts reproduce exactly, and 83/85, 100/100 and 99/100 of the sampled hits contain the phrase. But the phrase is not about AI. Comments that also name AI (AI, LLM, GPT, Copilot, Gemini, Recall, chatbot and so on) were **2 / 18 / 86 / 74** (2023–2026). For "shoved down" they were 5 / 13 / 60 / 71. So AI-specific complaints about imposition rose about **4.8×** from 2024 to 2025 (more than "doubled"), then fell about 14% in 2026 for "down our throats" while still rising for "shoved down". Read it as a plateau at a high level. |
| 2 | "disable AI" was 10/53/49 (§2.3, summary) | **Corrected** | **[HN]** Algolia counts tokens. Many 2025 hits are Zed's `"disable_ai": true` setting, the URL `zed.dev/blog/disable-ai-features`, `--disable-ai` flags and `Disable_AI` variable names. Hits that contain "disable AI" as prose: **7/10, 31/53, 40/49**. The trend still rises, but about 40% of the 2025 jump is talk about one product's config key. |
| 3 | "turn off AI" 7/12/29; "local LLM" 478/733/1,365; "kill switch" + AI 15/23/81 (§2.3) | **Confirmed** | **[HN]** Reproduced. True phrase matches were 7/7, 9/12, 29/29 for "turn off AI" and 97–100% for "local LLM". "kill switch" + AI is not a phrase. The 2026 count is the Firefox story, and 71/81 contain "kill switch". |
| 4 | "AI slop" 385/3,214/7,660 is "the fastest-growing complaint ... quality" about AI in apps (§0.2, §2.3, rule 16) | **Corrected** | **[HN]** The counts reproduce (7,662 on the day of this check). The meaning does not. In 275 sampled 2026 comments that contain the phrase, a crude keyword split gives: about **45%** about web content (articles, posts, videos, images, books), **13%** about code or PRs, and only **15%** naming a product feature, app or UI. "Slop" is mostly about content pollution, not about AI features inside apps. Part of the growth is the word itself catching on. [PK] Merriam-Webster named "slop" its 2025 word of the year. It still supports "don't generate prose people didn't ask for", but it is not evidence about filters, formulas or categories. |
| 5 | Firefox thread: 586 points and 546 comments on 2025-12-18; Firefox 148 kill switch, Feb 2026 (§2.3, rule 2) | **Confirmed** | **[HN]** Story 46316409: "Firefox will have an option to disable all AI features" (a Mastodon post by @firefoxwebdevs), 586 points and 546 comments, 2025-12-18. Firefox 148 shipped on 2026-02-24 (HN 47133313, 464 points). An HN commenter quotes Mozilla (47711018, 2026-04-09): "a centralized AI Controls panel in your browser settings including a single “Block AI Enhancements” switch that turns off every AI feature at once." That thread's top comment, joduplessis, quotes "We've been calling it the AI kill switch internally" from the linked post. |
| 6 | About 1% of Firefox users used the kill switch (§0.5, §10.3, rules 18 and 21) | **Unverifiable** | TNW and Mozilla are blocked, and I found no HN comment carrying the figure. This matches the sibling `respected-patterns.md` check #6. It stays a single, unconfirmed report. |
| 7 | Pew (9–15 Jun 2025, n=5,023): 50% / 10% / 38%; "about 6 in 10 want more control"; 57% rate the risks high (§2.1, rules 3 and 18) | **Confirmed (core)** | **[HN]** A commenter quotes Pew's first bullet (LastTrain, 46101200): "Americans are much more concerned than excited about the increased use of AI in daily life, with a majority saying they want more control over how AI is used in their lives." So "a majority want more control" is confirmed, but not the exact share. The 50/10/38 split was confirmed by the sibling `trust-privacy-resources.md` check #12. [PK] 61% and 57% match my memory of the report, but pewresearch.org did not resolve. |
| 8 | Shift Browser, "US, Sep 2026, n=1,005": 32% want to be asked first, 22% want AI off unless they opt in (§2.1, sketch verdict 8) | **Unverifiable; date inconsistent** | Both Shift rows cite the same source, and the sibling's link for it is `androidheadlines.com/2026/03/...`, which is dated March 2026, not September. Either the date is wrong or a second survey is uncited. It is a vendor poll, and nothing was reachable. |
| 9 | Harris Poll for Quad: 73% want on/off control and 74% are open to AI if they can ignore it (§2.1) | **Unverifiable** | No copy was reachable, and this matches the sibling check #13. It is a vendor poll. |
| 10 | Cicek, Gursoy and Lu 2024: six experiments; "AI" lowers purchase intent through emotional trust, more for high-risk products (§3, rule 4) | **Confirmed (via sibling)** | The sibling `respected-patterns.md` check #3 read the abstract. It was not re-fetched here. The caveat stands: it measured product descriptions, not labels inside an app. |
| 11 | Wang and Liang, arXiv 2602.15698: Kickstarter disclosure −39.8% funds and −23.9% backers; positive tone backfires (§3, rules 4 and 20) | **Confirmed** | **[P]** Abstract (v1, 2026-02-17, Ning Wang and Chen Liang): "funds raised decline by 39.8% and backer counts by 23.9% for AI-involved projects", and "excessive positive emotional tone ... backfires and exacerbates negative outcomes". It is a preprint using a natural experiment plus four online experiments. |
| 12 | Zhu et al., arXiv 2410.03723: "Human Generated" label preferred by more than 30%, even when the labels were swapped (§3) | **Confirmed** | **[P]** The abstract says raters favoured "Human Generated" content "by a preference score of over 30%", and "We observed the same pattern even when the labels were deliberately swapped". Raters could not tell the texts apart blind. |
| 13 | Nyilasy and Gangadharbatla, arXiv 2507.04352: "deceptively *denying* AI use is judged worse than honest disclosure" (§0.3, summary, rule 5) | **Corrected (material)** | **[P]** The paper's tested contrast is deceptive denial against **honest negation**, a firm that says it uses no AI and truly uses none. It does not compare denial with honest disclosure. Setting: a fictitious health insurer whose coverage turns out worse than hoped, N=401. Attitude means on a 7-point scale: honest negation **3.39**, honest affirmation (disclosed AI) **2.49**, deceptive boasting 2.44, deceptive denial **2.12**. Purchase intention: 3.06 / **2.04** / 2.22 / **1.95**. Honest disclosure scored almost as low as being caught hiding AI, and that gap was not tested. The study supports "never claim no AI while using it". It does **not** show that disclosure protects you. Both cost about the same against a firm with no AI. §3's table wording ("worse than honest negation") is right; §0.3 and the summary are not. |
| 14 | Kapadia et al., arXiv 2608.09019: expert-style advice beat AI-style on 9 of 10 outcomes "even without labels" (§3, rule 8) | **Corrected (minor)** | **[P]** With correct labels it was 9 of 10 outcomes (\|d\| 0.20–0.47). **Without** labels it was 8 of 10 (up to d=0.60). Mislabelling raised the ratings of AI advice for situational fit and quality (d=0.42 each). The useful reading for us is that the **style** of AI writing is penalised even unlabelled, which supports rule 20 more than rule 4. |
| 15 | AIES 2026, arXiv 2610.11788: "Consumers who had met exaggerated AI claims later withdrew trust" [S] (§3, rule 5) | **Corrected (downgrade)** | **[P]** The evidence is **53 written interviews with AI-literate professionals and graduate students, plus 10 oral interviews**. The authors write: "This is not a probability sample of German consumers, and we do not treat it as one", and they call the group comparisons "exploratory". It is a cross-sectional Likert difference, not a consumer study. |
| 16 | von Felten et al., FAccT 2026 (arXiv 2605.00582): AI placebo raises expectations, not performance (§3) | **Confirmed** | **[P]** A within-subjects Fitts' law study, N=28. It appears in the FAccT '26 proceedings, pp. 1120–1138. |
| 17 | Zhang, Bu and Dhillon, arXiv 2601.10236: ownership falls 0.85–1.0 points; style personalisation +0.43; five patterns (§4.11, rules 9 and 14) | **Confirmed** | **[P]** The abstract matches exactly (N=176). |
| 18 | Chhetri et al., arXiv 2506.10785: topic counts; "Math Issues 36,353" used as evidence that wrong numbers are the most damaging failures (§2.4, rule 8) | **Numbers confirmed; use corrected** | **[P]** The counts match Table III, and Productivity is 29.43% of reviews. But the topic is defined as "Math Issues: Inaccurate Math Solutions" in scan-to-solve homework apps. The paper says negative sentiment in **Education** "is driven by Math Issues, Scanner Issues, and Access & Pricing". In **Productivity** it "centers on Scanner Issues and Access & Pricing". This is not evidence about spreadsheet or finance values. Rule 8 should rest on Korman, the Excel threads and Kapadia, not on this figure. |
| 19 | Obsidian: 173.0M downloads; AI plugins about 8.5%; Copilot #5 (4.55M); Smart Connections #23; **only about 6% of AI-plugin downloads are local** (§2.4, §7, rule 11, sketch verdict 7) | **Totals confirmed; local share refuted** | **[P]** Re-fetched 2026-12-15: 173,019,122 downloads across 11,700 plugins. Copilot is #5 (4,548,990), Claudian #10 (3,002,642), Smart Connections #23 (1,296,590) and Text Generator #49. My own AI keyword regex gives 8.3% of downloads, close to the 8.5% above. **But Smart Connections' own description says "A local embedding model powers semantic search. Zero setup. No API key."** That plugin alone is about 9% of AI-plugin downloads. Adding plugins that offer Ollama, LM Studio or a built-in local model, and leaving out agent hosts such as Claudian (which runs cloud agents locally), gives about **2.2M, about 15%**. The most-downloaded *local* AI feature in Obsidian is **related notes and semantic search**, a narrow, quiet job. Copilot's description now reads "Run AI agents such as Claude Code, Codex, and OpenCode inside your vault", so its all-time count mixes eras. |
| 20 | "Off" bugs: Joplin #15924, AFFiNE #13276/#6920, AppFlowy #6968/#6751, Outline #9437 (§0.7, rule 1) | **Quotes confirmed; context added** | **[P]** Reaction counts and closure: <br>• Joplin #15924: +2. The body reads "With AI features disabled in the Options (default setting), the "Toggle AI Chat" button is visible." Closed 2026-09-25. <br>• AFFiNE #13276: +5, still open. <br>• AFFiNE #6920: +41 and 12 hearts, closed 2025-04-15. It is about AI *and telemetry*. <br>• AppFlowy #6968: +20, closed 2025-12-21. <br>• AppFlowy #6751: +3 and 9 hearts, closed 2025-12-18. It is about a self-hosted server with AI not configured, not a user toggle. <br>• Outline #9437: **0 reactions, closed about 3 hours after it was opened**, a single report. <br>The file does not say that most of these were closed, probably fixed. Apart from #6920 the reaction counts are small. The pattern recurs, but "most consistent bug class" rests on thin engagement. The rule is still cheap and right. Joplin's AI being **off by default** is itself a precedent the file could use. |
| 21 | Zed #6756 (+309, 87 hearts), #15968 (+487), #4424 (+246) (§4.8, §7, rule 18) | **Confirmed; resolution omitted** | **[P]** Counts and the "ethical boundary" quote are exact. #6756 closed 2025-11-11, after Zed shipped the `disable_ai` setting (the 2025 Zed blog post linked from HN). #4424 closed 2024-06-12 and #15968 closed 2026-02-04. These are demands that were **met**, which is precedent for rule 2. |
| 22 | Finance requests: Actual #4466 (+16), #7128 (+11), #5009 (+14); Firefly #9753 (+4/−1); SiYuan #10833 (+3, "demand is thin") (§5.4, sketch verdicts 2 and 5) | **Confirmed counts; inference on SiYuan weak** | **[P]** The counts are exact. Actual closes feature requests at once (#4466 was closed 16 seconds after opening), so "closed" is process, not rejection. SiYuan #10833 is a Chinese-language request in a repo where reactions are rare. +3 does not show thin demand for database autofill, a feature Notion itself sells [PK]. |
| 23 | About 45 HN quotes and attributions (throughout) | **Confirmed, with context** | **[HN]** Every quote I checked against Algolia matches word for word, with the right author and date. That covers all quotes used in the rules and many more. Context the file leaves out: <br>• trollbridge's comment opens: "We are adding AI features to our product and being very careful to disguise them and make it not “feel” like AI." The industry is already practising concealment, which bears on rule 5. <br>• victor106's "hated" is about an AI customer-service agent, not in-app features. <br>• safety1st's rename "kept the sparkle icon and everything", and the complaints stopped. The **word**, not the icon, drew them, which weakens the icon evidence for rule 6. <br>• the_snooze in the same comment proposes "Maybe have a one-time popup saying "Hey, there's this thing, here's a cool use case, go check it out on your own terms."" This supports rule 3. <br>• altmanaltman adds that "it's local but the data you're importing is already with a private organization on the cloud". <br>• yieldcrv goes on: "really the AI analysis and potential agentic aspect right?" <br>• bruckie's child, writing with default-on Google Docs Smart Compose, "said he didn't use any AI tools". |
| 24 | Korman: "Copilot in Excel is a global financial crisis waiting to happen" (§4.4) | **Confirmed as quoted** | **[HN]** teddyh, 45726711 (2025-10-27), quotes it with the X link. The X status ID decodes to **2025-10-05**, which is the post date. The X post itself was not opened. |
| 25 | Thread sizes: Apple Intelligence disk 775/559; WP VIP 1,084; Microslop 1,182; Willison 494; AI Aesthetic 378 (2026-07-30); Be Like Clippy 356; Tab thread 251; LibreOffice 722; Gemini-trains 738; Fireworks/Notion 167; Workspace 336/459; photo-scan 844 (throughout) | **Confirmed** | **[HN]** All match. Context: <br>• Nielsen's "beige/cream colors, orange accents, and serif typefaces" is his personal association ("my brain associates with AI", quoted by commenters 49122138 and 49119096), and the thread disputed it. felineflock: "There are no beige/cream colors, orange accents, and serif typefaces associated with AI." One designer says the look "predates the models". <br>• The Atlantic piece (HN 50481870) has the URL `/books/2026/11/ai-literary-scams-amazon/`. It is about AI book scams, not writing assistants. <br>• Whether the Willison "Brenda" text is his own words or a quotation he posted could not be checked. <br>• LibreOffice: yorwba wrote "The 26.8 peak is within the normal range of week-to-week variation". The Document Foundation claimed 1,031,162 first-week downloads (quoted by tzs). <br>• The DuckDuckGo vote existed (HN 46651155, 2026-01-16, duckduckgo.com/vote), but the 90% / 175,000 figures are unverified. |

### What this changes

1. **Rule 5's rationale needs rewording.**
   - Nyilasy shows that *denial while using AI* is punished.
   - It does not show that *disclosure* earns trust. Disclosure cost almost as much as being caught hiding AI.
   - [PK] Schilke and Reimann (OBHDP 2025) is consistent with this: disclosing lowers trust, and being exposed by others lowers it more.
   - Keep the rule, but justify it as **avoiding the exposure penalty and AI-washing**, not as a trust gain. Expect plain disclosure to cost some goodwill with skeptics regardless.
2. **The "slop" trend is not evidence about our feature types.** Rely on Korman, the Excel threads and Kapadia for "wrong values" (rules 7 and 8). Rely on Zhang et al. and the Smart Compose quotes for "generated prose" (rule 14).
3. **Local is more popular than stated.**
   - About 15% of Obsidian AI-plugin downloads are local, not 6%.
   - The top local feature is **related notes and semantic search** on a local embedding model.
   - This weakens rule 11's quantitative support.
   - It suggests a candidate feature absent from the sketch: related notes by meaning. It is narrow, quiet and checkable, and it produces links rather than prose.
4. **AI-specific imposition complaints peaked in 2025.** They rose about 4.8× from 2024 to 2025 and eased slightly in 2026. The argument holds. "Still rising" would be wrong.
5. **The Play Store "Math Issues" count should be dropped as finance or spreadsheet evidence** (rule 8 and §4 #4).

### Weak rules

- **Rule 4 (ban "AI", "assistant", "agent", "smart" and similar in feature UI).**
  - The evidence comes from marketing and content-label studies (Cicek, Kickstarter, Zhu) plus one anecdote. No study tests labels inside a productivity app; the file says so itself.
  - The same HN thread shows vendors "disguise" AI, and #13 shows concealment discovered later is penalised.
  - It may also conflict with EU AI Act Art. 50(1) for features where the user types a request to the model (see Missed).
  - It is safer to name the function **and** keep a small, consistent point-of-use disclosure: a tooltip or history entry such as "Suggested by the on-device model". Test both versions with users.
- **Rule 6, second half (model suggestions in the same style as rule-based ones).**
  - Visual sameness blurs provenance and pulls against rule 17's source labels.
  - The icon evidence is weak: safety1st kept the sparkle and complaints stopped once the word changed.
  - Keep the ban on shimmer and personas. Make sure every model suggestion still carries its text source tag.
- **Rule 11 (lead with the job, not privacy).**
  - It rests on one comment (yieldcrv) and the refuted 6% figure.
  - It is still sensible copy advice, but evidence for it is thin.
  - altmanaltman's point, that local adds little privacy when transactions already come from a cloud aggregator, is the stronger argument for it.
- **Rule 13 (no inference while idle or in the background).**
  - Taken literally, it forbids background indexing and embedding. That is exactly what powers the most-downloaded local AI feature (Smart Connections).
  - Reword it: no background inference **unless the user turned on a feature that needs an index**. Then show progress, allow pause, throttle to idle and AC power, and keep the idle-CPU test for everything else.
- **Rule 19 (never behind a higher tier).**
  - The evidence is against forced bundling and base-price rises.
  - The quoted user, seanvelasco, explicitly said "Gemini should be an add-on cost, not included in the base cost".
  - "Never raise the base price for AI" is supported. "Never sell it separately" is a business choice, not something the sentiment data shows.
- **Sketch verdict 2 ("demand is thin", SiYuan +3).** The recommendation (requested, not ambient; no numbers or dates) is sound. The demand claim is not supported.
- **Rule 1's evidence framing.** "The most consistent bug class" rests on issues with 0–20 reactions, most of them since closed. The rule is right because it is cheap and it guards trust, not because the data are strong.
- **Rules 18 and 21 and §10.3.** They lean on the unverified Firefox 1% figure. Keep the logic, but label the number as unconfirmed wherever a rule cites it.

### Missed

| Importance | Item | Why it matters |
|---|---|---|
| **major** | **VS Code added "Co-Authored-by: Copilot" to commits regardless of use** (v1.117). HN 47989883: "VS Code inserting 'Co-Authored-by Copilot' into commits regardless of usage", 1,513 points and 850 comments, 2026-05-02. Also "Tell HN: VS Code v1.117.0 automatically adds GitHub Copilot as your co author" (47958353, 2026-04-30) and Microsoft's update issue #314311 (HN 48031707). A Microsoft developer (dmitriv, HN 47991835) wrote that it "should never have been enabled when disableAIFeatures is on" and "should not add attribution to changes that were not done by AI", and said they would "revert default to off in 1.119". [HN] | This is the largest 2026 thread in this area, larger than any thread coded above. It breaks two of our promises at once: "off" was not off, and provenance was **wrong**, crediting a person's work to AI. Rule 9 ("recorded in history as suggested") needs a converse: **never mark user-authored content as model-generated**, with a test that edits made with the model off never carry a "suggested" tag. |
| **major** | **EU AI Act Art. 50 transparency obligations** [PK]. These apply from 2026-08-02. Art. 50(1): people must be informed when they interact directly with an AI system, unless that is obvious. Art. 50(2): providers of systems that generate synthetic text must mark outputs in a machine-readable way, except for "an assistive function for standard editing". Under Art. 2(12) the open-source exemption does not cover Art. 50. The 2025 "digital omnibus" proposals to delay parts of the Act were not checked. | This was not covered in any section. Our position as the provider of a model shipped in the app, combined with rule 4's word ban, needs a legal check. This matters especially for the free-text change-set requests (sketch 6) and generated prose (sketch 1). Provenance records (rule 9) may help meet 50(2). Verify against the official text before the rules are final. |
| **major** | **Smart Connections, local related notes** (Obsidian #23, 1.30M downloads; "A local embedding model powers semantic search. Zero setup. No API key.") [P] | This is the clearest revealed-preference evidence for a *local*, narrow, quiet feature in a notes app, and it is not in the sketch. It also corrects the "6% local" claim. |
| minor | Nyilasy's numbers show **honest disclosure ≈ deceptive denial** in purchase intent (2.04 against 1.95) [P]. [PK] Schilke and Reimann 2025 found that being exposed by others is worse than disclosing. | This sets expectations for rule 5: disclosure is a cost we accept to avoid a larger one. |
| minor | "Firefox's AI Kill Switch Is a Trap: How Mozilla Made AI Your Problem" (quippd.com, 2026-02-09; HN 47178062) [HN, title only] | A kill switch on default-on features shifts the burden to users. This supports our off-until-download design over "on, with a kill switch". |
| minor | A user who skipped it at setup is told to find it under "Preferences -> AI Controls" (HN 48020136, 2026-05-05) [HN]. This implies Firefox offers the AI choice during onboarding. | It is a precedent for rule 3's single first-run mention. Unverified detail. |
| minor | Merriam-Webster's 2025 word of the year was "slop" [PK]. | It explains part of the 2024→2026 "AI slop" growth as vocabulary rather than sentiment. |
| minor | bruckie (HN 47341211, 2026-03-11): a child using default-on Google Docs Smart Compose "said he didn't use any AI tools". [HN] | Inline completion is not perceived as AI. This supports rule 14 (off by default) and rule 9 (provenance kept for the user, not left to their perception). |
| minor | Aurornis in the LibreOffice thread (HN 49611408): "In a normal office environment I would guess most people actually want more AI features." [HN] | It is a counterweight to HN's tone within HN itself. It belongs in §10. |
| minor | The sibling `trust-privacy-resources.md` fact-check found Pew's "Americans and AI 2026" (2026-06-17): 16% expect a positive impact on society and 40% a negative one (as quoted on HN). | It is newer than the Pew 2025 figures used here. Cite it alongside them. |

### Still unverified after this pass

- The Firefox 1% and 3% figures.
- The Shift, Harris/Quad, Android Authority, SellCell and WP VIP figures, and Pew's exact 61% and 57%.
- The DuckDuckGo 90% / 175,000 figures.
- The 2026 Pew, Gallup, Edelman, Reuters Institute, YouGov and Ipsos reports.
- Whether Joplin, AppFlowy and AFFiNE actually fixed their "visible while off" bugs, since closure reasons were not read.
- The HN theme-coding shares (8.8% and similar). They depend on the critic's regexes and were not re-run.
- The exact text and 2026 status of EU AI Act Art. 50.

---

## Gap-fill

Added 2026-12-15. It answers the three **major** omissions in the Fact-check's "Missed" table. This section only adds
text; nothing above it was changed.

**What I could reach.**
- Reachable:
  - the HN Algolia API (items and search);
  - GitHub issue, pull-request and code search through `gh api search/...` (repository endpoints were refused);
  - raw.githubusercontent.com;
  - the Hugging Face model API;
  - the arXiv export API.
- Refused by the proxy or did not resolve: code.visualstudio.com, eur-lex.europa.eu, artificialintelligenceact.eu,
  digital-strategy.ec.europa.eu, smartconnections.app and theregister.com.
- WebSearch: the turn's shared budget was used up before this pass began. No search-engine results are used below.

**Labels.**
- As in the Fact-check:
  - **[P]** primary text read today;
  - **[HN]** read today through Algolia;
  - **[PK]** prior knowledge, not re-fetched.
- As in §1:
  - **[C]** company-stated;
  - **[R]** reputable press;
  - **[U]** individual user;
  - **[X]** not verified.
- New in this section: **[2nd]** a secondary copy or summary of an official text, read because the official host was
  refused.

Quotes are exact. In text extracted from PDFs, I removed stray spaces such as "non -binding". Scratch data and scripts
are in `work-user-sentiment/gapfill/`.

### G-1. VS Code credited people's commits to Copilot (April–May 2026, and again in Oct–Nov)

**What happened: Microsoft's own account [C][P].** Source: microsoft/vscode issue #314311, "Update on "Co-authored-by:
Copilot" in commit messages", opened 2026-05-05 by dmitrivMS (a repository collaborator).
- The setting:
  - "In 1.110, we added a setting to add Copilot as coauthor in commit messages". The setting is
    `git.addAICoAuthor`, with the values `off`, `chatAndAgent` and `all`.
  - "The default value of the setting was `off`."
- What 1.117 changed: "In 1.117 (public rollout started 4/22), we changed the setting default to `all`. There was a bug
  in the code that was not found in testing that attributed non-Copilot code completions to Copilot. This resulted in
  commit messages containing `Co-authored-by: Copilot copilot@github.com` even when the `disableAIfeatures` setting
  was turned on."
- 1.118 (rollout from 4/29) moved the default to `chatAndAgent`.
- The fix: "We reverted the default for the AI attribution feature back to `off`. We also ensure that the feature is
  disabled when `disableAIFeatures` is set to true no matter the value of `git.addAICoAuthor`." This was PR #313931,
  released in 1.119 (rollout from 5/6).
  - A user report from November confirms the default "is `off`, restored in 1.119" (#348208) [U].
- The commitments:
  - "The attribution is never applied for changes that are not AI-related."
  - "Before adding a commit trailer, the user will have to give consent, no matter the default value of the setting."
  - Review the trailer's wording, with "assisted-by" as a candidate (#313962).
  - Add model information (#297353).

**Two corrections to the Fact-check's entry.**
1. **The quoted words are not exact.** dmitriv's HN comment (47991835, 2026-05-03) does not contain "should never have
   been enabled". [HN]
   - It opens: "I am the person who approved this PR and would like to acknowledge and apologize for the mistake of
     turning this feature on by default without sufficient upfront validation."
   - The relevant sentences are: "Obviously, it should not be on when disableAIFeatures is on and it should not be
     reporting changes that were not done by AI. I'll work on fixing those and meanwhile revert default to off in 1.119
     update."
2. **There were two causes, not one.** The trailer appeared "regardless of usage" because a deliberate default change
   (to `all`) coincided with a provenance bug that counted completions not made by Copilot as Copilot's.

**Scale of the reaction [P][HN].**

| Item | Date | Engagement |
|---|---|---|
| HN 47989883, "VS Code inserting 'Co-Authored-by Copilot' into commits regardless of usage" (links PR #310226) | 2026-05-02 | 1,513 points, 850 comments |
| HN 47958353, "Tell HN: VS Code v1.117.0 automatically adds GitHub Copilot as your co author" | 2026-04-30 | 111 points, 41 comments |
| HN 48031707, linking Microsoft's update (#314311) | 2026-05-06 | 102 points, 66 comments |
| PR #310226, "Enabling ai co author by default" (opened 04-15, closed 04-16) | 2026-04-15 | 2 👍, **370 👎**, 30 😕 |
| PR #313725, "Default `git.addAICoAuthor` to `off`" (a community PR) | 2026-05-01 | 151 👍 |
| PR #313931, "Change default for git.addAICoAuthor to off" (Microsoft) | 2026-05-03 | 99 👍, 4 👎 |
| Issue #314311, Microsoft's update | 2026-05-05 | 31 👍, **245 👎**, 96 comments; still open on 2026-12-15 |
| Issue #313962, "Add `Assisted-by` instead of `Co-authored-by` for AI agents" (cites the Linux kernel's `Assisted-by` rule) | 2026-05-03 | 78 👍 |
| heise online, "WTF: Microsoft forces Co-Authored-by Copilot in commits" (HN 48025095) | 2026-05-05 | [R]; title and URL only [X] |

The opening Tell HN [U]: "I don’t even use copilot. ... it automatically appends Copilot as the co author for that
commit. ... I don’t even use your AI, this is code I have written myself. This just looks desperate." (adithyassekhar,
2026-04-30)

**What people objected to.**
- **Method.** I hand-read the top-level comments with the most replies, and keyword-counted 810 comments in HN
  47989883. Treat the percentages as relative sizes.

  | Theme | Share of comments |
  |---|---|
  | defaults, opt-out and settings | 8% |
  | false attribution or a falsified record | 6% |
  | legal, copyright or DCO | 5% |
  | switching editors | 5% |
  | suspected metric-juicing | 2% |
- **A commit is a record.** [U] "Git commits are legal and technical records. Falsifying who authored a piece of code
  just to pump up AI usage stats is a huge breach of trust ... I expect my IDE to record what happened, not what the
  marketing department wants people to think happened" (yankohr, 47990808, 2026-05-02)
- **Accurate marks are acceptable; inaccurate ones are not.** [U] "I personally don't mind if an AI inserts it's
  "Co-Authored by" tag into commits it has worked on - it's transparency ... But, just inserting the tag because it's
  being used for git commands - there's a line there." (awesome_dude, 47990473)
- **Even accurate marks for small help are resented.** [U] "I'm not sure that anyone wants the scarlet letter of an AI
  coauthor on their code just because they used something simple like next edit suggestions or AI autocomplete."
  (arcfour, 48032317, 2026-05-06)
- **Branding.** [U] "It’s today’s “Intel Inside” sticker." (junofan, 48031966)
- **The explanation did not land.** [U] "Are they apologizing? Was it a bug? Why did they make this decision and what's
  the end goal? It's so unclear from the message" (jwilliams, 48032182). The 245 downvotes on #314311 point the same
  way; that reading is my interpretation.
- **Counterpoint.** [U] flipthefrog (47990764) notes that agent tools such as Claude add such trailers by default. The
  anger was about attribution the user had not made or approved, not about trailers as such.

**It happened again, in a new subsystem [U][P].**
- **#340038 (2026-10-06, 7 👍, open).** In the VS Code 1.140 Agent Host, `includeCoAuthoredBy: false` was ignored. The
  reporter says the same setting is honoured by the standalone Copilot CLI.
- **#348208 (2026-11-13, 4 👍, open).** Its title: "Agent-host Copilot sessions add `Co-authored-by: Copilot` by default:
  silently introduced `chat.agentHost.copilot.includeCoAuthoredBy` defaults to on, overriding `git.addAICoAuthor:
  off`".
  - The setting "was added in 1.145.0 (#342213 / #339437) without a release-notes entry."
  - "The agent-host setting does neither. It is on by default, asks for no consent, and doesn't follow
    `git.addAICoAuthor`."
  - Here the agent did write the code, so the trailer is accurate. The complaint is that a new subsystem ignored the
    user's existing "off" and the May promise of consent.
  - Engagement is small, and I did not check for a Microsoft reply [X].

**Lessons for us.**
1. **Wrong provenance is a harm in itself.** This is the converse of rule 9. The worst part of the story was human work
   credited to AI.
2. **"Off" must cover side effects, not only visible features.** That means attribution, logging and indexing too.
   Rule 2 cites VS Code's `chat.disableAIFeatures` as a precedent, but in 1.117 and 1.118 that switch did not cover
   attribution. The precedent needs that qualification.
3. **An update that moves a default toward more AI is a trigger by itself.** 1.117 shows it. Rule 2 already forbids
   re-enabling AI in an update, and it should cover the default of every AI-related setting.
4. **New subsystems must inherit the user's current choice.** The November recurrence came from a new setting whose
   default ignored the old one.
5. **Marks that leave the app are the most sensitive.** A commit trailer is written into a shared, permanent record that
   other people read.
   - This bears on the sibling `respected-patterns.md` G1 proposal that, for Art. 50(2), provenance must "survive
     leaving the app" through exports and the clipboard.
   - Both positions can hold if four conditions are met:
     - the set of marked spans is kept as small as the law allows (G-2);
     - marks never reach user-written or merely autocompleted text;
     - the wording is "suggested" or "generated", never authorship;
     - the user can see what will carry a mark before exporting.

### G-2. EU AI Act Article 50: what the Commission's guidelines say about our kinds of feature

**What the siblings already cover.**
- `respected-patterns.md` G1 and `ux.md` §12 cover:
  - the scope traps (providers, Art. 2(10), Art. 2(12), fines);
  - the 2026-08-02 application date;
  - the Code of Practice;
  - the watermark backlash;
  - a table of the sketch's elements;
  - the gap for a second person using the same device.
- Neither could read the regulation or the guidelines. This pass read both from copies [2nd]:
  - **The Article text.** CommonAccord/Cmacc-Org's copy of Regulation (EU) 2024/1689
    (`Doc/G/EU/Artificial_Intelligence_Act/Sec/Article.md`, commit b60a25c). It matches my [PK] of the OJ text.
  - **The guidelines.** The annex to C(2026) 5054 final, Brussels, 20.7.2026: "Guidelines on the implementation of the
    transparency obligations for certain AI systems under Article 50 of Regulation (EU) 2024/1689".
    - I read the full text in a third-party repository: Klotzkette/claude-fuer-deutsches-recht, commit 704014a,
      `quality/ki-verordnung-2026-10-09/quellen/transparenz-leitlinien-2026.txt`.
    - The Commission's host was refused, so the copy is **not verified against the original**. It is internally
      consistent and matches the passages the sibling quotes.
    - The guidelines say of themselves: "These Guidelines are non-binding." (para 5)

**The duties, quoted [2nd].**
- **50(1):** "Providers shall ensure that AI systems intended to interact directly with natural persons are designed and
  developed in such a way that the natural persons concerned are informed that they are interacting with an AI system,
  unless this is obvious from the point of view of a natural person who is reasonably well-informed, observant and
  circumspect, taking into account the circumstances and the context of use."
- **50(2), final sentence:** "This obligation shall not apply to the extent the AI systems perform an assistive function
  for standard editing or do not substantially alter the input data provided by the deployer or the semantics thereof".
- **50(5):** "in a clear and distinguishable manner at the latest at the time of the first interaction or exposure".
- **2(12):** the open-source exclusion does not apply to systems placed on the market "as an AI system that falls under
  Article 5 or 50."
- **99(4)(g) with 99(6):** fines up to €15M or 3% of worldwide turnover. For SMEs it is "whichever thereof is lower".

**Status. This settles the sibling's open question on publication.**
- Article 50 has applied since 2026-08-02 (guidelines paras 2 and 153).
- **The omnibus is law.** Guidelines para 153: "Regulation amending the AI Act (the AI Omnibus), which has been recently
  adopted by the Union legislature, envisages a targeted grandfathering rule only with regard to the marking and
  detection obligations under Article 50(2) AI Act for generative AI systems placed on the market or put into service
  before 2 August 2026". It gives those systems until "2 December 2026".
  - Two secondary write-ups on GitHub identify it as **Regulation (EU) 2026/1744** of 8 July 2026, published in the OJ
    on 24 July 2026, which adds Art. 111(4) [2nd: atlas-ignota/Atlas-Research-Library;
    RDNordic/eu-ai-compliance-toolkit]. EUR-Lex was not reachable.
  - A third summary (the diShine-digital-agency wiki) says all of Article 50 moved to 2026-12-02. It appears to predate
    publication and contradicts the guidelines, so I disregard it.
- A feature we launch now must comply from its first day. Even the December grace period has passed.
- **We would be the provider** "whether for payment or free of charge" (para 10). The personal-use exclusion is for
  deployers only: "The system as such remains within the scope of the AI Act as regards the obligations of providers"
  (para 20).

**How the guidelines treat our kinds of feature [2nd; my reading, which counsel must confirm].**

*Article 50(1), "interaction":*
- **Broad definition.** Interaction is "a bidirectional exchange of information or actions between natural persons and
  the AI system with a genuine conversational or responsive character". It "may be a one-time exchange (e.g. single
  prompt followed with a single reply)" (para 30).
- **Explicitly outside 50(1)** (the examples after para 31):
  - "AI-enabled recommender systems, spam filters, automated translation or transcription tools";
  - "AI-enabled search and retrieval of information without generating or modifying content";
  - "AI-enabled text and code auto-completion techniques";
  - "backend decision-support systems where the user only sees the AI output without possibility for direct
    interaction with the system".
- **Agents.** "AI agents should also disclose themselves, to the persons instructing them at key steps (e.g. at the
  point of authorisation, reporting, validation etc., ...) and at every new interaction." (para 31)
- **Obviousness is read narrowly.**
  - "The exception should be interpreted restrictively".
  - It "should be limited to cases where there is almost no doubt left about the nature of the interaction". General
    awareness that AI exists "does not imply that they recognise them in interactions".
  - Where the general public, including persons "with lower AI literacy", can use the system, "the exception cannot be
    relied upon" (para 45).
  - The guidelines' example of an obvious case is code assistants "available only to professional developers".
- **Not enough on their own** (para 38):
  - "Disclosures contained only in terms and conditions, URLs, or documentation";
  - "Unclear or ambiguous signals (e.g. generic references to “assistant”)";
  - "statements solely referring to underlying technologies (e.g. “this system uses LLMs”) without explaining the
    function".
  - Para 142 adds that information is not clear if it is "hidden under layers of menu options".
- **How much disclosure.**
  - "A single, prominent notification before the first interaction of the AI system with a particular natural person
    is likely to suffice in most instances". Riskier contexts, "where there is an increased risk of users being misled
    (e.g. financial advice, insurance, legal assistance, health advice, and complaints handling)", need "periodic
    reminders and context-aware disclosures" (para 40).
  - "First interaction" also covers "any subsequent, first interaction with or exposure to (the output of) the AI system
    by any other natural person" (para 143).
- **Suggested form.** "Prominent, plain-language labels or banners (e.g. “You are interacting with an AI system”)",
  placed "close to the interaction interface (e.g. near the input/output field)" (para 37). Disclosures should avoid
  "banner blindness" (para 39). Icons are a complement, not a requirement (para 37).

*Article 50(2), "synthetic text":*
- **Standard editing.** It covers "small edits to improve readability and grammar, quality and format" and "does not
  involve generating new content" (para 90).
- **What is in scope:** "AI-generated summaries of text; paraphrasing or rewriting text that changes style, structure
  and meaning beyond mere grammatical and minor stylistic correction" (para 92).
- **Mixed content counts:** "Content that is mixed with human-created material also qualifies as synthetic content"
  (para 59).
- **Outside 50(2):**
  - "Outputs generated in the form of a short sequence of numbers, symbols or letters (e.g. single words, image
    captions, alt-text, UI labels and icon-scale graphics, image captions and other data labels)";
  - "Source code understood as content written in a programming, scripting, markup, query or configuration language
    that is intended to be interpreted, compiled or executed by a computing system" (para 68);
  - systems that "only select or rank existing content", and analytics "that extract and structure data, but do not
    summarise it" (para 65).
- **How to mark.**
  - Metadata, logging and fingerprints are listed as techniques. "providers are not required to record or keep a full
    provenance chain" (para 73).
  - Marking without a means of detection "will not suffice" (para 70).
  - Less robust metadata-only marking is accepted only in "narrowly defined cases" (para 86). Whether a local desktop
    app qualifies remains a question for counsel.

**Our kinds of feature under these readings.** This refines the sibling `respected-patterns.md` G1 table; the last
column marks where I differ.

| Feature | 50(1) | 50(2) | Difference from sibling G1 |
|---|---|---|---|
| Ghost text (multi-word) | Outside: auto-completion | **Likely in scope**: new content, and mixed content still counts | Same |
| Completing existing names (pages, tags, select options) | Outside | Outside: single words or labels, selected from existing ones | Same |
| Related notes by meaning (G-3) | Outside: retrieval or recommender | Outside: selects existing content | New row |
| Suggested categories and select values | Outside | Outside: data labels | Same |
| Plain-language filter bar | **Inside**: a typed prompt with a reply | Outside: the output is a query, not prose | G1 says "obvious from context". The guidelines read obviousness narrowly, so rely on para 40's single prominent notice plus an in-context note instead |
| Formula from a description | **Inside** | Formula: outside (code). A **model-written explanation** would be prose and in scope | New: render the explanation from the formula's structure instead |
| Change set from a request | **Inside**, as an agent: disclose at key steps such as Confirm (para 31) | Generated prose: in scope. Structure: outside | G1 said "arguable". The guidelines' agent section answers it |
| Typed requests on finance surfaces | Inside, and a riskier context: periodic or contextual reminders (para 40) | — | New |

**What this means for rules 4 and 5.**
- **Rule 4 cannot hold as written for the three typed-request features:** filter descriptions, formula descriptions and
  change-set requests.
  - A disclosure only in Settings, About or the privacy page (rule 5) is "not sufficient" on its own.
  - The guidelines call "assistant" an ambiguous signal, so the fix cannot be to say "assistant" instead.
- **A disclosure that still stays quiet.**
  - Buttons keep their task verbs.
  - Each person's first use of a typed-request feature shows one plain, factual line.
  - A small note stays next to the input, for example "Descriptions you type are read by the AI model on this
    computer".
  - Finance surfaces repeat it in context.
  - The change-set Confirm area says the on-device AI model proposed the changes.
  - No sparkle is needed.
- **The label-cost evidence in §3 still applies.** Disclosure should be one short factual line, never branding such as
  "AI-powered" or "smart".
- Features outside 50(1) need no 50(1) notice: ghost text, related notes and category suggestions. Their source tags
  (rule 17) stay.

**Adjacent, not researched [PK].** If we train and distribute our own model, separate duties for providers of
general-purpose AI models (Art. 53) may apply, depending on training compute. The Commission's 2025 guidelines on these
models used an indicative threshold of 10^23 FLOP. A model of 1.5B parameters trained on 10T tokens uses about 6 × N × D
≈ 9 × 10^22 FLOP, which is near that line. This is a question for counsel, outside this file.

### G-3. Smart Connections: local "related notes" is the clearest revealed preference

**The numbers [P].**
- **Data and method.**
  - The Obsidian community-plugin JSON was fetched 2026-12-15 (`factcheck/dl/obs/`).
  - I reclassified it with a wider "local" regex that also matches "local embedding", "no API key", "LM Studio",
    "transformers.js" and "on-device" (`gapfill/scripts/obs_local.py`, output in `gapfill/dl/obs_local.txt`).
- **AI plugins overall:** 1,310 plugins with AI keywords, 14.62M of 173.01M downloads (8.45%).
- **AI plugins that mention local use:**
  - With the old regex: 152 plugins, 0.85M downloads (5.8%).
  - With the new regex: 162 plugins, 2.16M downloads (**14.8%**).
  - This confirms the Fact-check's figure of about 15%. "About 6%" in §0.6, §7, rule 11 and sketch verdict 7 is wrong.
- **Smart Connections:** #23 overall, with 1,296,590 downloads. That is 8.9% of all AI-plugin downloads, and about 60%
  of the local total.
- **Related-notes and semantic-search plugins:** 74 plugins with 1.77M downloads (12.1% of AI-plugin downloads).
  - Plugins that mention local use take 1.45M of those, **about 82%**.
  - Others in the group:
    - Similar Notes (#621, 20.6K): "A built-in model on desktop".
    - Similarity (#1207, 9.2K): "a tiny AI running fully on-device: data never leaves your machine, no API keys
      needed".
    - Smart Related Notes (#1218, 9.1K).
  - The regex also catches a few unrelated "embedding" plugins, such as Embed HTML. They are small and cloud-free, and
    leaving them out would raise the local share slightly.
- **Reading:** local wins in *retrieval*, finding related notes. Cloud wins in *generation and chat* (Copilot,
  Claudian, Text Generator).

**Caveats.**
- **Mentioning local is not the same as using it locally.** Several plugins (ChatGPT MD, Tars) offer Ollama next to
  cloud models.
- **All-time downloads span different eras.** In 2023 Smart Connections sent embeddings to OpenAI by default.
  - Issue #302 (2023-08-03), "Unlock Local AI Processing in Obsidian (feature request)", quotes the plugin's code
    calling `https://api.openai.com/v1/embeddings`.
  - Local embeddings came with v2. mcbetz on HN (39373501, 2024-02-14): "Smart Connections in v2 (1) does also support
    local embeddings and shows related notes based on semantic similarity."
  - So part of the 1.30M predates the local default. The defensible range is **about 6% (strict) to about 15%**.
- **The population is self-selected.** Obsidian AI-plugin installers went looking for AI.

**What the product is and how it presents itself [C].**
- The manifest (v4.7.2, raw.githubusercontent.com): "AI link discovery copilot. See related notes as you write. Lookup
  using semantic (vector) search across your vault. Zero-setup local model for embeddings, no API keys, private."
- The README:
  - "✔️ Zero-setup: ships with a local embedding model that just works"
  - "🔐 Private and offline by default"
  - "Embeddings are created locally by default."
  - "Privacy should not be a premium feature."
- **Where results appear.** They appear in a Connections view. Suggestions inside the editor are a separate opt-in, in
  the paid tier: "Inline connections (Pro) | Trigger note suggestions while writing in the editor."
- **What was split off.** Chat moved to a separate plugin, and the API-based model integrations, cloud and local,
  moved to the paid Smart Chat Pro.
- **Two observations.**
  1. It leads with the job and states "local, no key, private" as facts in the same sentence. That is rule 11's
     pattern.
  2. It calls itself an "AI link discovery copilot". The most-downloaded local AI feature in a notes app uses words that
     rule 4 bans. Among people who went looking for AI plugins, I see no sign that those words hurt it [my
     interpretation].

**What its users complain about [U][P].**
- **Method.** The repository has 945 issues (search API, 2026-12-15). Searching for CPU, slow, freeze, memory, battery
  and lag found 101 distinct issues. The most discussed:
  - **#496** (2024-02-29, 111 comments), "Keeps re-creating my embeddings.": "My embeddings keep getting re-created,
    seemingly every day sometimes fully."
  - **#473** (2024-02-20), "This plug-in is freezing my obsidian": "I had to turn this off. My obsidian freezes at start
    up".
  - **#646** (2024-06-09), "Obsidian hangs when creating new files".
  - **#356** (2023-10-26), a vault of 16,000 notes: "the size of entire vault folder is 705 MB . 500 MB of that is the
    smart connections folder." The embedding had not finished after a few hours.
  - **#641** (2024-06-08, 5 👍), "Too many notifications": "Seriously! It's too distracting."
  - **#1244** (2025-11-02): "there is no way to actually SEE the index statistics after the indexing is done". The
    reporter later found the statistics dialog, and the sidebar stayed on "loading".
  - **#1269** (2025-12-12, 13 👍, 30 comments), "Thoughts on recent changes": "Updating the plugin seems to force usage
    of paid models, which feels inconsistent with the earlier decentralized approach." The complaint is that options
    for Ollama and local servers moved to the paid tier.
- **From HN:**
  - "I simply haven't gotten Smart Connections to index my vaults successfully" (gavmor, 44964344, 2025-08-20).
  - It is "not super great on bi/multi-lingual vaults (DE + EN in my case)" (mcbetz, 2024).
- **Praise on HN is about the job:**
  - "Obsidian already offers intelligent linking capabilities with the Smart Connections plugin" (niux, 37246164,
    2023-08-24).
  - "It does a really good job of indexing (with local or OpenAI embeddings)" (ydant, 42990343, 2025-02-09).
- **The pattern.** Failures are engineering failures: unreliable indexing, CPU load, hangs at startup, index size,
  notification noise and status you cannot see. Moving features behind a paywall later is a trust failure. None of it
  is about "AI being imposed".

**Size [P].** Hugging Face model API, 2026-12-15:

| Model | Full size (fp32) | Quantised ONNX |
|---|---|---|
| sentence-transformers/all-MiniLM-L6-v2 | 90.9 MB (`model.safetensors`) | 23.0 MB (int8) |
| TaylorAI/bge-micro-v2 | 34.8 MB | 17.4 MB |

That is one to two orders of magnitude smaller than the sketch's 1–3 GB generator. Multilingual embedding models are
larger [PK; not checked].

**Security.** The index is content.
- Morris, Kuleshov, Shmatikov and Rush, "Text Embeddings Reveal (Almost) As Much As Text", arXiv 2310.06816 (2023; EMNLP
  2023 [PK]). They recover "92% of 32-token text inputs exactly" [S][P].
- The sibling `native/ambient-ux.md` (point 5) already says to seal embeddings inside the encrypted workspace.
- That sibling also already sketches "Related pages" (E4: small embeddings reranking BM25). This section adds the
  user-sentiment evidence for it.

### G-4. What changes

**Rules for us.**

| Rule | Change | Evidence |
|---|---|---|
| 1 | None | — |
| 2 | **Strengthen.** The switch gates every model-related subsystem, including provenance writers, attribution and indexers, through one gate in code. No update moves any AI-related default toward more AI. New subsystems inherit the user's current choice. Tests: with the model off, list the subsystems and assert zero model marks, zero index activity and zero model-process time; an upgrade test starting from "off". Qualify the VS Code `chat.disableAIFeatures` precedent: it missed attribution in 1.117–1.118 | G-1 |
| 4 | **Amend.** Task-verb names stay. The three typed-request features (filter descriptions, formula descriptions, change-set requests) show one plain, factual, in-context line at each person's first use, and keep a small note at the input. The change-set Confirm says the on-device AI model proposed the changes. Finance surfaces repeat it in context. "Assistant", "copilot", "agent", "smart", "magic" and "powered by" stay banned, and "AI" is allowed only in that disclosure line. The copy-lint whitelists those strings | G-2, paras 31, 37, 38, 40, 143 |
| 5 | **Amend.** Settings, About and the privacy page keep the full disclosure, but it is not enough on its own for interactive features. The Fact-check's rationale stands: disclose to avoid the exposure penalty, not to gain trust | G-2, paras 38, 142 |
| 9 | **Add the converse (9b): never mark user work as model work.** A mark attaches only to a span inserted by an explicit accept of model output. Typed text, rule-based suggestions and anything produced with the model off never carry a model mark. The wording is "suggested" or "generated", never authorship. Tests: model off gives zero model marks; typing the same text as a pending suggestion without accepting it gives no mark; a rule-based category says "from your rule" | G-1 |
| 9 (export) | **Add (9c).** Marks that leave the app (exports, clipboard) are limited to what counsel says 50(2) requires. The user sees which spans will carry a mark before exporting. Single words, labels, formulas, filters and selections are never marked. This narrows the sibling's G1 mechanism | G-1 lesson 5, G-2 |
| 11 | **Keep, with corrected evidence.** Local is about 15% of Obsidian AI-plugin downloads, not 6%. Smart Connections shows the job-first pattern with privacy stated as a fact. The rule's numbers are weaker than written; its copy advice stands | G-3 |
| 12 | **Add.** A related-notes model is about 17–91 MB. Offer it as its own small download, separate from the generator | G-3 |
| 13 | **Reword** (as the Fact-check proposed), with Smart Connections' failure modes as tests. Background indexing runs only after the user turns on a feature that needs it. It is incremental, with no full rebuild on update, sync or restart. It never blocks startup, typing or creating a file. It is throttled and can be paused, shows its status on request, sends no stream of notifications and is stored inside the encrypted workspace. The index has a size budget relative to the workspace's text (the number is a proposal for engineering). The idle-CPU test stays for everything else | G-3: #496, #473, #646, #356, #641, #1244 |
| 19 | **Add.** Never move a working local capability behind a paywall later | G-3: #1269 |
| 23 (new) | **Ship gate.** Before a model feature ships, counsel signs off a per-feature Art. 50 assessment: does it interact, does it generate prose beyond standard editing, do the label or code exclusions apply? Order the roadmap to ship features outside 50(2) first | G-2 |

**Verdicts on the sketch.**

| # | Element | Before | After | Reason |
|---|---|---|---|---|
| 1 | Ghost text | Change | **Change; defer multi-word prose** | It is outside 50(1) but likely inside 50(2): it writes new content, and mixed content still counts. So accepted spans need machine-readable marks and a means of detection. Users call even accurate marks for autocomplete a "scarlet letter" (arcfour). It has the worst value-to-cost ratio in the sketch. In the first release, complete only existing names (pages, tags, select options): grounded, outside 50(2), and only a provenance tag |
| 2 | Suggested values for empty fields | Change | Change (as before) | Single words and select values are outside 50(2). Sentence-length values would be inside |
| 3 | Plain-language filter bar | Keep | **Keep, with a disclosure** | A typed prompt with a reply is "interaction". Add the first-use line and the note at the input. The output, a filter, is outside 50(2) |
| 4 | Formula from a description | Keep | **Keep, with a disclosure; the explanation is rendered from the formula, not written by the model** | The formula is code and outside 50(2). A model-written explanation would be prose. Rendering it from the formula also removes fabricated explanations (sibling `ux.md` point 7) |
| 5 | Suggested categories | Change | Change (as before) | Outside 50(1) and 50(2). Source tags stay |
| 6 | Change sets | Change | **Change, plus two conditions** | As an agent it is inside 50(1): disclose at Confirm. Generated prose is inside 50(2), so in the first release change sets create structure and use the user's own words, with no generated paragraphs |
| 7 | Local only | Keep | Keep | Local is no Art. 50 exemption (paras 10, 20). Retrieval is the one category where users choose local (G-3) |
| 8 | Off until download | Keep | **Keep, strengthened** | "Off" covers side effects (G-1). The download screen is the "single, prominent notification" for the person who enabled the model, not for anyone else on the same device (para 143). Offer the related-notes model as its own small download |
| new | **Related notes by meaning** | — | **Add, as a first-release candidate** | See the next paragraph |

**Why add related notes.** It is the strongest revealed-preference evidence for a local AI feature in a notes app:
Smart Connections is #23 with 1.30M downloads, and about 82% of related-notes downloads go to local plugins. It is
narrow, quiet and checkable, and it produces links rather than prose. It sits outside 50(1) and 50(2), and its model is
small. Conditions:
- Results appear in a side panel or an on-demand "Related" section. Nothing is inserted into the text by default;
  Smart Connections also makes in-editor suggestions opt-in.
- Rule 13's indexing conditions apply, and the index is sealed in the encrypted workspace.
- A quality gate covers multilingual vaults.
- Each result shows why it is related, such as the shared passage (my proposal).
- It is removed together with its model.
- The mechanism is already sketched in sibling `native/ambient-ux.md` (E4).

### Still open after this pass

- **Official texts.**
  - The EUR-Lex text of Regulation (EU) 2026/1744.
  - The guidelines from the Commission's own host; I read only a third-party copy.
  - The Code of Practice and the Commission's opinion that it is adequate; neither was read.
- Whether metadata-only marking counts as "detectable" for a local desktop app (para 86 suggests only narrow cases).
- **Microsoft's follow-through.** Did it ship the promised consent prompt for the Git UI, and did it answer #348208?
- **Smart Connections' timeline.**
  - The exact release that made local embeddings the default. HN dates it to v2, before 2024-02-14.
  - The share of its downloads after that date.
- The content of the heise article (title only).
- The duties for providers of general-purpose AI models (Art. 53) if we ship our own model [PK].
