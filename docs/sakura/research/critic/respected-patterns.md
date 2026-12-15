# Respected patterns: AI that people accept, and deliberate "no AI" positions

Research dimension: **respected-patterns** (critic workflow). Date: 2026-12-15. Status: research for planning. The
repository was read and never edited. No AI ships in 1.0; this file is about how optional, local AI could be added
later without forcing it on anyone.

**What this file adds to earlier research.** `research/native/ambient-ux.md` already covers how inline completion,
change sets, Linear's triage, Cursor's Tab model, Copilot's eagerness setting, Smart Reply's trigger model and Excel's
`COPILOT()` warning work. It is not repeated here. This file looks at **trust**: which kinds of machine learning
people accept without thinking about it, which "AI" launches earned goodwill or anger and why, what the "no AI"
positions actually promise, and which evidence does not fit the popular story.

**How to read the evidence labels.**

- **[co]** the company's own statement or documentation. **[press]** reputable press. **[study]** peer-reviewed or
  preregistered study. **[users]** forum posts, polls, social replies. **[repo]** this repository, `file:line`.
- **(S)** = I read it through a search-result summary because the primary page could not be fetched from this
  container. Short quotes marked (S) come from those summaries: they match across several outlets, but I did not see
  the page itself. Nothing in this file was fetched directly (see section 1).
- **(unverified)** = I could not confirm it at all; it is kept only as a lead.

---

## 0. The answer in fifteen lines

1. **The machine learning people trust most is the kind they never call AI**: spam filtering, autocorrect, text in
   photos, on-device translation, Flash Fill, one-line code completion. What these share: a narrow job, output the
   user can check in a glance, a cheap way to ignore or undo it, and a name that describes the job (section 2.A).
2. **The anger in 2024 to 2026 was rarely about the models themselves.** It was about **defaults, bundling, price and
   placement**: Recall on by default, Apple Intelligence switched on by an update, an unremovable AI plugin in
   JetBrains IDEs, Copilot features on GitHub that maintainers could not turn off, Microsoft 365's price rise tied to
   Copilot, Notion moving AI into a higher plan, Chrome downloading a 4 GB model without asking (section 2.E).
3. **Visible wrong output in an authoritative slot does the most damage**: Apple's false BBC headlines in the
   notification slot, Google's glue-on-pizza answer at the top of search (section 2.E).
4. **The fixes that worked were simple and boring**: one switch that blocks current and future AI features and hides
   their prompts (Firefox 148), a no-AI version of the product (DuckDuckGo), a toggle back to classic results (Google
   Photos), a single `disable_ai` setting offered during onboarding (Zed), removal of branding and entry points
   (Windows, 2026) (section 2.C).
5. **Uncomfortable counter-evidence: almost nobody uses the off switch.** Mozilla's CEO said about 1% of Firefox users
   turned on the kill switch and about 3% turned some features off (June 2026, single report). The switch buys
   **trust**, not usage. Do not read low switch use as approval of everything else, and do not read a loud poll
   (DuckDuckGo's 90% "No AI", self-selected) as the whole market (section 3).
6. **People do use quiet AI heavily when it is good**: Smart Reply wrote about 10% of mobile replies in Inbox in 2016;
   Copilot made developers 56% faster on one bounded task in a randomised trial. But **perceived help is not real help**:
   in METR's 2025 trial, experienced developers were 19% slower with AI while believing they were 20% faster (section 3).
7. **Saying "AI" costs trust, most of all for risky products such as financial services** (Cicek, Gursoy and Lu, 2024,
   six experiments). Apple said "machine learning" seven times and "artificial intelligence" zero times at WWDC 2023;
   Dell dropped "AI-first" messaging at CES 2026; Microsoft renamed Copilot in Notepad to "Writing tools" in 2026.
   **Name the job, disclose the mechanism once and plainly, never hype it** (pattern P1).
8. **"No AI" pledges are narrower than their headlines.** Procreate rejected *generative* AI, not machine learning.
   Vivaldi rejected chatbots, summaries and form-fill "until more rigorous ways" exist, and still ships machine
   translation. Clip Studio Paint dropped its image generator in three days because artists feared their own work
   would be suspected as AI-made. The lesson is about **authorship and craft**, not about all models (section 2.D).
9. **Local is not automatically innocent.** Firefox's on-device "Inference" process drew CPU and battery complaints in
   August 2025; Chrome's silent 4 GB Gemini Nano download angered users in May 2026. Local AI must cost nothing when
   off and ask before it takes disk, memory or battery (patterns P12, P13).
10. **Even invisible machine learning gets blamed when it regresses** (iOS 26 keyboard accuracy complaints from autumn
    2025, fixed quietly in iOS 26.4 in March 2026). Invisible is not immune.
11. **Predictable beats clever.** The Newton's handwriting recognition became a national joke ("Egg freckles", 1993);
    Palm's Graffiti won by being learnable and predictable. Flash Fill writes a small program from examples, and
    JetBrains' local model completes one line, never a block.
12. **Scope out what you cannot get right.** Google removed gendered pronouns from Smart Compose before launch after
    one bad suggestion ("Do you want to meet him?"); Apple paused news summaries; Vivaldi waits for rigour.
13. **For this app**: keep the program-producing features (plain-language filter, formula from a description, change
    sets) and keep "off until downloaded". Change ghost text (off by default, grounded, one line at most), field
    suggestions (rules first, chip on entry, never silent), and transaction categories (the existing rule and learned
    tiers already do this; a language model is optional and must never be required). Add what the sketch lacks: one
    master switch that also hides offers, zero cost when off, no AI in first run or Home, no AI in Taxes and
    Investments at first, no generated numbers or generated search answers (section 6).
14. **The test for every AI feature**: would we ship it if it were an ordinary rule-based feature with the same error
    rate, the same preview and the same undo? If not, it is not ready.
15. **Twenty-eight testable rules** are in section 6; the sketch verdict is in section 7.

---

## 1. Scope, method and limits

- **Asked:** examples of AI integration that users like or trust, deliberate "no AI" positioning, the patterns behind
  them, a pattern library mapped to this app's surfaces, testable rules, and a verdict on the current sketch.
- **Method:** about 60 web searches (generic queries only; no owner, product or model names were sent anywhere), plus
  read-only reading of `docs/design/ULTRANOTE-1.0.md`, `docs/DESIGN.md`, `docs/BRAINSTORM.md`,
  `docs/design/PROGRAMME-v3.md`, `src/backend/types.ts` and `src/backend/contract.ts`, and the earlier research files
  `research/ux.md` and `research/native/ambient-ux.md`.
- **Limits that matter:**
  - **WebFetch failed for every primary page tried** (blog.mozilla.org, procreate.com, theregister.com,
    thenextweb.com). The agent proxy also refused arxiv.org, aclanthology.org, pair.withgoogle.com, support.apple.com,
    hn.algolia.com and techradar.com. Every external fact below is therefore from search-result summaries **(S)**,
    cross-checked across outlets where possible. Retrying these fetches once the hosts are allowed would upgrade the
    evidence; the most valuable pages to fetch are listed in section 8.
  - **The session's shared web-search budget ran out** before I could check: the Stack Overflow 2025 survey's trust
    figures, the JetBrains full-line completion paper's acceptance numbers (arXiv 2405.08704), Linear's triage details
    (covered in ambient-ux.md) and Superhuman (covered in ambient-ux.md). These are cited from earlier research or
    marked unverified.
  - **Not found:** an official AI stance from Cultured Code (Things) or Shiny Frog (Bear); the current status of Gmail
    Smart Compose itself; a primary source for "Meta AI in WhatsApp cannot be turned off".

---

## 2. Case files

Each case answers: what it does, how it is invoked, defaults, how errors are handled, how people responded (with the
source type), and why it worked or failed.

### 2.A Quiet machine learning that nobody calls AI

#### A1. Gmail spam filtering
- **What and how:** a classifier decides what reaches the inbox; no invocation at all.
- **Defaults and errors:** always on. Errors are recoverable in the place they happen: a "Not spam" action and a spam
  folder the user can inspect. The user's correction is the training signal.
- **Evidence:** Google said in May 2017 that its machine learning blocked spam and phishing "with over 99.9%
  accuracy" [co, via press] [A1a] (S). In November 2023 Google said a new text vectoriser (RETVec) raised spam
  detection by 38% over the baseline and cut false positives by 19.4%, while using 83% less TPU time [co] [A1b] (S).
- **Why it works:** the task is narrow, the cost of a miss is low and visible, the fix is one click, and nobody is
  asked to admire the technology. Note that Google measured **false positives** as carefully as hits: the trust-
  breaking error (a real mail hidden) is the one it reports reducing.

#### A2. Autocorrect and the iPhone keyboard
- **What and how:** corrections and predictions while typing; no invocation.
- **Defaults and errors:** on; a single tap reverts a correction; the keyboard learns from what you keep.
- **Evidence:** at WWDC on 2023-06-05 Apple moved autocorrect to an on-device transformer language model and said it
  would learn the user's words. Craig Federighi's line: "In those moments where you just want to type a ducking word,
  well, the keyboard will learn it, too." [co, via NPR 2023-06-07] [A2a] (S).
- **Counter-evidence:** after iOS 26 (autumn 2025), users complained of missed keys and wrong corrections; a Reddit
  thread passed 600 comments [press, users] [A2b] (S). Apple did not acknowledge it publicly; iOS 26.4 (March 2026)
  listed "improved keyboard accuracy when typing quickly" in its release notes [co, via MacRumors 2026-03-18]
  [A2c] (S). **Lesson:** invisible machine learning is not immune; when it regresses, people blame the product, not
  "the AI", and a fix that ships quietly does not repair trust.

#### A3. Live Text and searching photos by their text
- **What and how:** text in photos becomes selectable; Spotlight finds a photo by words in it. Invoked by ordinary
  selection and search.
- **Defaults:** on; Apple's announcement (2021-06-07) called it "on-device intelligence" and gave plain examples
  (a handwritten recipe, a phone number on a storefront, a Wi-Fi password) [co] [A3] (S).
- **Why it works:** it adds a capability to an existing gesture (select, search) instead of adding a new surface, and
  its errors are obvious and harmless (a misread character the user can see).

#### A4. Handwriting: the Newton versus Graffiti
- **What happened:** the 1993 Newton MessagePad tried to learn each user's handwriting; training could take weeks.
  Doonesbury made it a national joke in August 1993 when "Catching on?" was read as "Egg freckles" [press, history]
  [A4a] (S). Palm's Graffiti did the opposite: a simple single-stroke alphabet the user learned once; designers
  "decided not to train their handheld to understand you; instead, they'd train you to understand it" (Computer
  History Museum, as summarised) [A4b] (S).
- **Lesson:** **predictability beats cleverness.** A system whose behaviour the user can predict earns more trust than
  a smarter one whose errors look random. This is the oldest evidence for "a program the user can read" over "an
  answer the user must believe".

#### A5. Gmail Smart Reply and Smart Compose
- **What and how:** Smart Reply offers three short replies under a message; Smart Compose shows grey text while you
  write, accepted with Tab. Mechanics are in ambient-ux.md [9][10][39].
- **Adoption:** in March 2016 Google said "10% of all your replies on mobile already use Smart Reply" in Inbox
  [co] [A5a] (S). Smart Reply appeared on only about 11% of messages because a separate model decided whether to show
  anything (ambient-ux.md [39]).
- **Scoping an error away:** in January 2018 a Google researcher typed "I am meeting an investor next week" and Smart
  Compose suggested "Do you want to meet him?". Google removed gendered pronouns from suggestions entirely before the
  May 2018 launch; the ban affected fewer than 1% of suggestions [co, via Reuters, NPR 2018-11-27] [A5b] (S).
- **Later fate:** Smart Replies became Gemini "contextual" replies in September 2024, which need "Smart features and
  personalization" turned on [co] [A5c] (S). In January 2026 Google put Gemini writing and reply features into Gmail
  **on by default**; turning them off means turning off Gmail's smart features altogether, which also removes inbox
  tabs and categories [press: The Register 2026-01-08] [A5d] (S). Smart features are off by default in the EEA,
  Japan, Switzerland and the UK [press] [A5e] (S). I could not confirm what happened to Smart Compose itself.
- **Lesson:** the original features were loved because they were short, optional and ignorable. The later bundling
  ("turn everything off or nothing") is the pattern people complain about.

#### A6. Excel Flash Fill (the gold standard of quiet help)
- **What and how:** type one or two examples of a transformation; Excel infers a small program and offers to fill the
  rest of the column. A grey preview appears as you type the second example; **Enter** accepts; Ctrl+E or
  Data > Flash Fill runs it on demand; "Automatically Flash Fill" can be switched off in Options
  [co docs and guides] [A6a] (S).
- **Origin:** Sumit Gulwani's programming-by-example work (POPL 2011; CACM Research Highlight 2012), shipped in Excel
  2013. The system learns the set of programs consistent with each example and intersects them [co, study] [A6b] (S).
- **Errors:** a wrong fill is visible in the column and undone with Ctrl+Z; the fix is to give a clearer example. A
  forum report describes automatic fill re-triggering and Undo not reverting everything [users] [A6c] (S).
- **Why it works:** it is triggered by the user's own action (typing examples), the output is a whole column the user
  can scan, it never speaks, and it is built on a *program*, not a guess per cell. **Weakness to avoid:** Flash Fill
  writes static values, so later edits to the source are not reflected (well-known behaviour; not re-verified here).
  Our version should insert a formula.

#### A7. Firefox's on-device translation
- **What and how:** full-page translation offered in the address bar; language models are downloaded per language.
- **Defaults:** shipped built-in in Firefox 118 (2023-09-26) after a 2022 add-on from the EU-funded Bergamot project.
  Mozilla says translation happens locally so the text "does not leave your machine" [co, via release notes] [A7a]
  (S). Nine languages at launch [press] [A7b] (S).
- **Why it works:** an obvious, bounded job; the original is one click away; privacy is a property of the design, not
  a promise. In 2026 translation is listed as one of the features Firefox's AI Controls can turn off separately, and
  commentators suggested many users keep it on [press] [C1b] (S).

#### A8. JetBrains full-line code completion (a small local model done right)
- **What and how:** a ~100 M-parameter model runs on the user's machine and completes **one line** of code; shipped
  free in 2024.1 IDEs (2024-04-04) [co] [A8a] (S). The arXiv paper (2405.08704) describes a 100 M GPT-2-style model in
  the first release and a LLaMA-like one later [study] [A8b] (S).
- **Defaults and limits:** runs locally, sends no code over the network; disabled automatically on CPUs without AVX2
  [co docs] [A8c] (S). A JetBrains lead said it is "really hard to work with large blocks of generated code", which
  is why it completes single lines [press: The New Stack] [A8d] (S).
- **Why it works:** small output that the user reviews at reading speed, no account, no cloud, no extra price.
- **Contrast in the same company:** see E5 (the bundled AI Assistant backlash).

### 2.B Opt-in and on-request AI

#### B1. Kagi: AI only when you ask
- **How:** ending a query with "?" or pressing **q** after results load triggers a Quick Answer; "Auto Quick Answer"
  can be switched off [co docs] [B1a] (S). Kagi's help pages describe AI as "opt-in and on-demand, similar to how we
  use JavaScript in Kagi, where search still works perfectly fine when JS is disabled" [co] [B1b] (S).
- **Response:** a Kagi feedback thread records a user objecting that Quick Answer was turned on by default for
  existing users, "many of whom left Google to escape quick answers" [users, staff reply] [B1c] (S).
- **Why it works:** the trigger is a deliberate signal the user already understands (a question mark); the
  deterministic product is complete without the AI. **Lesson from the complaint:** even a good on-request design
  angers people the moment a default flips for existing users.

#### B2. Raycast
- **How:** keyboard-first; Tab in the root search hands the typed text to Quick AI (ambient-ux.md [30][31]).
- **Defaults:** AI is part of a paid Pro tier; the manual says individuals can "completely disable AI" and Teams can
  switch it off for the whole organisation, which disables the AI section in members' settings [co docs] [B2] (S).
  On Mac v1 the "Ask AI" Tab hint can be hidden while Tab still works [co] [B2] (S).
- **Why it works:** AI is reached by a distinct key in a tool the user already drives by keyboard; it never appears
  uninvited.

#### B3. Proton Scribe (local writing assistant)
- **What:** an email-drafting assistant launched 2024-07-18 [press: TechCrunch] [B3a] (S).
- **Defaults:** optional; runs on Proton's servers by default, with an opt-in **local** mode that downloads a model of
  about 3.8 GB, English only at first [press, co] [B3a] (S). Business plans first, extra fee; later free on Duo and
  Family plans in nine languages [co] [B3b] (S).
- **Response:** mostly positive on privacy; Proton conceded drafts would be generic; community reaction mixed, with
  some arguing that critics were overreacting to an opt-in feature [press, users] [B3a][B3c] (S).
- **Lesson:** local mode plus explicit download is accepted; the remaining complaints were price and usefulness, not
  privacy.

#### B4. Zed: one setting turns all AI off
- **What:** an AI-forward code editor that, in July 2025, added `"disable_ai": true`, which turns off the agent panel,
  edit prediction and inline assistant, and offered the same choice as **one switch during onboarding**
  [co: zed.dev/blog/disable-ai-features] [B4a] (S). Coverage: "Please without AI" (heise), The Register 2025-07-30
  [press] [B4b] (S). A GitHub discussion asks for per-project control (not confirmed shipped) [users] [B4c] (S).
- **Why it matters:** even a company whose product is AI-centred found that a clean, global off switch was worth
  shipping, and put it where new users decide.

#### B5. iA Writer's Authorship
- **What:** since 2023 (iA Writer 7) users can mark text as their own, AI-written or reference; AI text is dimmed
  while "Writer will keep your own text the same color" [co] [B5a] (S). iA's position: "Don't hide what you have
  written with AI. Challenge it. Improve it. Write over it." [co] [B5a] (S). The Windows docs say it does **not**
  detect the source automatically; the user labels it [co] [B5a] (S).
- **On Apple's Writing Tools:** iA argued that Writing Tools replace the original text "you can't see the edits", and
  showed a Proofread pass that introduced a new typo and unneeded formatting changes [co, vendor test] [B5b] (S).
- **Lesson:** provenance that stays visible after acceptance respects authorship; a rewrite that replaces text
  without showing each change does not.

#### B6. Obsidian
- **What:** no built-in AI, no account required, no analytics; AI arrives only through community plugins or
  connectors the owner installs [press: BetaNews] [B6a] (S). The CEO's view that productivity tools need community
  more than AI is reported second-hand [B6b] (unverified wording).
- **Counter-point from this repo:** `docs/design/PROGRAMME-v3.md:592` notes Obsidian's opt-in AI plugins have
  "millions of downloads" and warns: "Don't market 'no AI' as identity, either" [repo]. Plugin demand proves people
  want AI **by choice**, not that they want none.

#### B7. Linear, Superhuman, Copilot inline completion
- Covered in ambient-ux.md: Linear shows triage suggestions inside the normal property controls with the reason on
  hover and marks auto-applied values ([30a][30b]); Superhuman saves Auto Drafts as ordinary drafts for review
  ([36][36b]); Copilot accepts with Tab and dismisses with Esc, and its "Low" eagerness setting produced 29% fewer
  dismissals ([1][3]). Not re-verified in this session.

### 2.C Control surfaces: switches, no-AI versions, ways back

#### C1. Firefox AI Controls and the "kill switch"
- **Trigger:** on 2025-12-16 Mozilla's new CEO, Anthony Enzor-DeMeo, said Firefox would become a "modern AI browser"
  [co, via press] [C1a] (S). The backlash was immediate. Mozilla engineer Jake Archibald replied that all AI features
  would be opt-in and that "We've been calling it the AI kill switch internally" [co, via press] [C1a] (S). Users
  argued that a kill switch implies opt-out [users] [C1a] (S).
- **What shipped:** Firefox 148 (2026-02-24) added **AI Controls** with a master toggle, **"Block AI enhancements"**,
  off by default; turning it on asks for confirmation. It blocks **existing and future** generative AI features and
  **hides pop-ups or prompts advertising them**; translation, PDF alt text, tab group suggestions and link previews
  can be managed separately; choices persist across updates [co, via PCWorld, Malwarebytes, The Register
  2026-02-03] [C1b] (S).
- **Usage:** in June 2026 the CEO said about **1%** of users had turned the switch on and another **3%** had turned
  off some features [press: TNW 2026-06-12; single report] [C1c] (S).
- **Lesson:** the switch is cheap to build and repairs trust, but **its value is the promise, not the click-through**.
  Note also the parts that matter: it covers future features, it suppresses promotion, it persists across updates.

#### C2. DuckDuckGo: AI as a choice, and a no-AI version
- **What:** `noai.duckduckgo.com` is search with every AI feature off and AI-generated images filtered out by default
  [co help page] [C2a] (S); publicised around 2026-01-23 [press] [C2a] (S). In late May 2026, after Google's AI
  search announcements, traffic to the no-AI page tripled and DuckDuckGo shipped browser extensions to make it the
  default [press: TechCrunch 2026-06-01; MacRumors 2026-05-29] [C2b] (S). Earlier (2025-09) its apps added a choice
  between search and Duck.ai on the home screen [press: gHacks 2025-09-25] [C2c] (S).
- **Poll:** "Yes AI or No AI", 2026-01-16 to 26: about **90% "No AI" of 175,354 votes** [co, via press] [C2d] (S).
  **Caveat:** open web poll, voters unverified, and DuckDuckGo's audience self-selects for privacy [press] [C2d] (S).
- **Lesson:** offering a whole no-AI mode is a credible signal. The poll shows the intensity of one audience, not the
  market.

#### C3. Google Photos: a way back to classic search
- **What:** "Ask Photos" replaced classic photo search with a Gemini-based one. Google paused its rollout on
  2025-06-03; the product lead cited problems with "speed, quality, and UX" [co, via press] [C3a] (S). It resumed in
  late June with classic search merged in for simple queries [press: TechCrunch 2025-06-26] [C3b] (S). In March 2026
  Google added a toggle so users can switch the AI results off and see classic results [press: TechCrunch
  2026-03-10, headline: "Google gives in to users' complaints"] [C3c] (S).
- **Lesson:** an AI replacement for a working deterministic feature must be at least as fast for simple cases, and
  the deterministic path must stay reachable.

#### C4. Gmail's all-or-nothing switch (an anti-pattern)
- See A5: the only way to remove Gemini features in Gmail is to turn off "smart features", which also removes
  long-standing non-generative conveniences (inbox tabs, categories) [press] [A5d][A5e] (S). Full opt-out needed two
  separate settings in Workspace [press: Malwarebytes, corrected Nov 2025] [C4] (S).
- **Lesson:** never couple the generative switch to older, loved features. Each surface needs its own switch, and the
  master switch must not take anything non-AI away.

### 2.D Deliberate "no AI" positions

#### D1. Procreate (2024-08-19)
- **Statement:** a page titled "AI is not our future" with three commitments: "No generative AI", "Your work belongs to
  you", "We take pride in privacy" [co, via TechCrunch, MacRumors, 9to5Mac 2024-08-19] [D1a] (S). Coverage notes the
  statement calls machine learning a technology with merit and rejects only generative AI [press] [D1a] (S). CEO
  James Cuda backed it in a video [co, via VentureBeat] [D1b] (S).
- **Response:** widely praised by artists [press: Creative Bloq, Laptop Mag] [D1c] (S). I found no later reversal.
- **Lesson:** the pledge is about **authorship and the user's data**, in a craft market. It does not forbid useful
  machine learning.

#### D2. Clip Studio Paint (2022-11-29 to 2022-12-02)
- Celsys announced an experimental Stable Diffusion "Image Generator palette" for version 1.13.0 and withdrew it three
  days later with an apology [co: clipstudio.net/en/news/202212/02_01] [D2] (S). Its Japanese statement listed user
  concerns, including that using the app might make people **suspect their work was AI-generated** [co] [D2] (S).
- **Lesson:** in craft tools the fear is reputational. For a notes and writing app, the parallel is writing that
  looks machine-made. This is why prose generation should not be a default (section 7).

#### D3. Vivaldi (2025-08-28/29)
- Vivaldi's CEO said it will "not add an LLM to add a chatbot, a summarization solution or a suggestion engine to fill
  up forms for you, until more rigorous ways to do those things are available" [co, via press] [D3] (S). It still uses
  pre-made models for translation and lets people use any LLM they want on the web [co] [D3] (S).
- **Lesson:** a credible "no" names specific features and a condition for revisiting them; it is not a ban on all
  machine learning.

#### D4. Dell at CES 2026
- Dell's head of product, Kevin Terwilliger: "I think AI probably confuses [people] more than it helps them", and
  "the message we delivered around our products was not AI-first"; every new system still has an NPU [co, via Tom's
  Guide, 9to5Mac 2026-01-07] [D4] (S). His claim about buyers is his own view, not published sales data.
- **Lesson:** capability without the label; describe what the machine does for you.

#### D5. Things and Bear (unverified stances)
- I found **no official AI statement** from either company. Things 3.24 (2026-09) integrated iOS 27's new Siri and
  Spotlight, which lets the operating system's assistant act on Things without Things building its own AI [press:
  MacRumors 2026-09-14] [D5a] (S). For Bear, only forum posts (users relieved there is no AI; others asking for it)
  and a rival's comparison page [users] [D5b] (S). **Do not cite either as a "no AI" stance.** The Things move suggests
  a pattern worth noting: **expose clean, typed actions and let the platform's assistant drive them**, which this app's
  planned typed action registry (ambient-ux.md section 11) would allow.

### 2.E Cautionary cases (what people mean by "shoved down our throats")

| # | Case | What went wrong | Evidence |
|---|---|---|---|
| E1 | **Clippy** (Office 97 to 2003) | A proactive persona interrupting work. Microsoft announced on 2001-04-11 that it would be **off by default** in Office XP and ran a campaign mocking it; product manager Lisa Gurry: "Office XP is so easy to use that Clippy is no longer necessary, or useful." Removed in Office 2007. | [co, press] [E1] (S) |
| E2 | **Apple notification summaries** (Dec 2024 to Jan 2025) | Generated text in the slot normally holding a publisher's headline, styled like it; false BBC alerts (e.g. a suspect "had shot himself"). Apple paused news and entertainment summaries in iOS 18.3, set the rest in italics and added a beta warning; RSF said this "doesn't fix the problem at all". Summaries returned in iOS 26 (beta 4, 2025-07-22) as **opt-in per category**, italic, labelled "Summarized by Apple Intelligence", with a report option. | [press: TechCrunch 2025-01-16; MacRumors 2025-07-22] [E2a][E2b] (S) |
| E3 | **Google AI Overviews** (May 2024) | Generated answers at the top of search: glue on pizza (from an 11-year-old joke post), eating rocks (from satire). Google's head of Search acknowledged "odd, inaccurate or unhelpful" results and limited forum and satire content. | [co, press] [E3] (S) |
| E4 | **Windows Recall** (2024) | Announced 2024-05-20 as on by default; a researcher showed its text was stored in a plain SQLite file. On 2024-06-07 Microsoft made it opt-in with Windows Hello, then pulled it from launch to Insiders. Brad Smith: "It's a great lesson". | [press] [E4] (S) |
| E5 | **JetBrains AI Assistant** (2024) and **Air** (2026) | AI Assistant arrived bundled and could not be removed cleanly; JetBrains unbundled it in March 2024 after protest; it is now not bundled and not enabled by default. In 2026.3 the agent product **Air** is bundled again: "You can disable it, but you cannot uninstall it." Early reactions are how-tos for disabling it. | [press: The Register 2024-02-01, DevClass 2024-03-11; co docs] [E5] (S) |
| E6 | **GitHub Copilot on repositories** (2025 to 2026) | The most-upvoted GitHub community discussion of the year asked to block Copilot-generated issues and pull requests (500+ upvotes in under a day, May 2025); the second asked to disable Copilot code review. GitHub added repository-level controls over who can open pull requests in February 2026 and over issues in June 2026. | [press: Socket 2025-05-20, The Register 2025-09-05 and 2026-02-03; Visual Studio Magazine 2026-06-30] [E6] (S) |
| E7 | **"Agentic OS" and the Windows rollback** (2025 to 2026) | On 2025-11-10 Windows' president posted that Windows is "evolving into an agentic OS"; hundreds of hostile replies, replies closed; he later said "we know we have a lot of work to do". In March 2026 Microsoft said it would cut "unnecessary Copilot entry points" in Snipping Tool, Photos, Widgets and Notepad; in Notepad the Copilot menu became **"Writing tools"** with a pen icon, features unchanged. | [press: The Register 2025-11-17, TechCrunch 2026-03-20, gHacks 2026-04-10] [E7] (S) |
| E8 | **Microsoft 365 price and Copilot** (2024 to 2025) | Australia's ACCC sued on 2025-10-27, alleging Microsoft told 2.7 million subscribers that keeping their plan meant accepting Copilot at a higher price (Personal AUD 109 to 159, +45%) while not disclosing a cheaper "Classic" plan without Copilot. No ruling found. | [regulator, press] [E8] (S) |
| E9 | **Notion AI bundling** (2025) | From 2025-05-13 AI was no longer sold as an add-on to new Free and Plus users; it moved into the Business plan. Fast Company reported backlash from long-time users "who never signed up for AI features". | [press] [E9] (S) |
| E10 | **Apple Intelligence on by default** (2025-01) | iOS 18.3 and macOS 15.3 switched Apple Intelligence on automatically after updating (previously opt-in). One outlet reported 18.3.1 re-enabling it for some who had turned it off (conflicting reports). | [press: 9to5Mac 2025-01-21; heise] [E10] (S) |
| E11 | **Chrome's silent 4 GB model** (May 2026) | Chrome downloaded Gemini Nano (~4 GB, `weights.bin`) without an explicit prompt; users found it while looking for disk space. Google says it downloads on first use of a built-in AI API and deletes it when disk is low; users report re-downloads after deletion (conflicting). | [press: gHacks 2026-05-06, Neowin, Android Authority; co docs] [E11] (S) |
| E12 | **Firefox "Inference" CPU** (Aug 2025) | After Firefox 141, users saw an on-device "Inference" process spike CPU and drain batteries; Mozilla's bug linked it to smart tab grouping and semantic history setup and closed it as no longer reproducible. Press attribution was later corrected. | [users, press, Bugzilla 1982278] [E12] (S) |
| E13 | **Meta AI in WhatsApp** | Italy's competition authority opened a probe in July 2025 into integrating Meta AI into WhatsApp; the EU opened a related antitrust case on 2025-12-04 about rival assistants' access. I could not verify the common claim that Meta AI cannot be switched off. | [regulator, press] [E13] (S, partly unverified) |

**What these share:** (1) a default that changed under the user (E4, E5, E10, A5, B1), (2) an AI entry point placed
where the user did not ask for it (E1, E6, E7), (3) generated text in a slot that normally holds authoritative text
(E2, E3), (4) AI tied to price or to losing other features (E8, E9, C4), (5) a cost the user did not agree to (E11,
E12). Only E2 and E3 are mainly about model quality. **Most of the anger was about consent, not capability.**

---

## 3. Evidence that cuts against the popular narrative

| Popular claim | What the evidence says | Source |
|---|---|---|
| "Users hate AI." | Half of US adults are more concerned than excited about AI in daily life (50%, up from 37% in 2021); only 10% more excited; 38% both. But Pew also finds people **more open to AI for heavy data analysis** than for personal matters, and most want **more control**, not none. | Pew, survey June 2025 (n = 5,023), published 2025-09-17 [F1] (S) |
| "Give people a kill switch and they will use it." | About 1% of Firefox users used the master switch, 3% turned off some features. | Mozilla CEO via TNW, 2026-06-12, single report [C1c] (S) |
| "90% of people want no AI." | One open web poll, unverified voters, privacy-minded audience; the same company's no-AI page still serves a minority of its traffic. | [C2d] (S) |
| "Invisible AI is safe AI." | The iOS 26 keyboard shows invisible machine learning still erodes trust when it regresses; Apple's quiet fix did not get credit. | [A2b][A2c] (S) |
| "Local AI is private, so it is fine." | Users objected to local AI that took CPU (Firefox, Aug 2025) and disk (Chrome, May 2026) without asking. Privacy is necessary, not sufficient. | [E11][E12] (S) |
| "Labels fix wrong output." | Apple's italics and beta warning did not satisfy RSF; Apple brought summaries back only with labels **plus** per-category opt-in. Labels help, but a wrong answer in the wrong slot is still wrong. | [E2a][E2b] (S) |
| "AI makes people faster." | Peng et al. (2023): 95 developers, one bounded task, **55.8% faster** with Copilot (CI 21 to 89%). METR (2025): 16 experienced developers, 246 real tasks, **19% slower** with AI, while believing they were **20% faster**. | arXiv 2302.06590 [F2]; arXiv 2507.09089, METR 2025-07-10 [F3] (S) |
| "Say 'AI' to sell it." | Mentioning "artificial intelligence" lowered purchase intention across six experiments; the effect was stronger for high-risk products such as financial services; emotional trust mediated it. | Cicek, Gursoy, Lu, *J. Hospitality Marketing & Management* 2024, DOI 10.1080/19368623.2024.2368040 [F4] (S) |
| "Hide the AI, then." | 76% of Americans say it is extremely or very important to be able to tell whether content was made by AI; 53% are not confident they can. Hiding the mechanism entirely would breach that expectation. | Pew 2025 [F1] (S) |
| "No AI is a winning identity." | This repo's own programme review warned against marketing "no AI" as identity, citing Obsidian's popular opt-in AI plugins; Procreate and Vivaldi pledges are narrow; even Vivaldi ships machine translation. | `docs/design/PROGRAMME-v3.md:592` [repo]; [D1][D3] (S) |
| "Opt-in solves it." | Opt-in features still drew anger when **bundled and unremovable** (JetBrains), **priced in** (Microsoft 365, Notion) or **promoted constantly** (GitHub, Windows). | [E5][E6][E7][E8][E9] (S) |
| "Acceptance rate measures quality." | Optimising acceptance alone can lower suggestion quality (Mozannar et al., AAAI 2024, via ambient-ux.md [7]); developers' sense of speed was wrong in METR. Measure retained edits and undo, not clicks. | [F3]; ambient-ux.md [7] |

**Net reading:** most people will neither turn AI off nor seek it out. They judge the product by whether it behaves
well when they are not paying attention: nothing changes without them, nothing costs them anything unasked, nothing
wrong lands where they expect truth. A small, vocal minority cares a great deal and will judge the whole product by
whether the off switch is real. Design for both.

---

## 4. Pattern library

Each pattern: the rule, why (evidence), the anti-pattern, and how to test it.

| # | Pattern | Evidence | Anti-pattern | Test |
|---|---|---|---|---|
| **P1** | **Name the job, disclose the mechanism once.** Features are named by what they do ("Plain-language filter", "Formula from a description", "Suggested category"). Settings and the setup dialog say plainly that a language model runs on this computer, what it reads, and that it can be wrong. | Apple WWDC 2023 [A3]; Cicek et al. [F4]; Dell [D4]; Notepad "Writing tools" [E7]; Pew 76% want to know [F1] | "AI" badges, sparkles, persona names, "agent", "intelligence" in labels | UI string scan: "AI"/"agent" appear only in Settings and help; every suggestion surface reads "Suggested" |
| **P2** | **Invisible until useful, triggered by the user's own action.** Help appears because the user did something that signals intent (typed a second example, typed a sentence in the filter bar, ended with "?", pressed the palette key). | Flash Fill [A6]; Kagi "?" [B1]; Smart Reply trigger model ~11% [A5] | Help appearing on page open, on hover, in empty states, in toasts | With AI on, a scripted session of ordinary editing shows no suggestion unless a trigger fired; per-surface show-rate logged locally |
| **P3** | **Generate on request; be proactive only for narrow, verifiable, low-stakes completions.** | Spam, autocorrect, Flash Fill preview are proactive and narrow [A1][A2][A6]; Clippy, agentic OS, Copilot issues were proactive and broad [E1][E6][E7] | Proactive summaries, "Want me to…?" prompts, auto-drafting prose | Inventory: every proactive feature has a one-glance verification and costs one keystroke to ignore |
| **P4** | **Output a program, not an answer.** Filters, formulas, rules and typed actions that a deterministic engine runs and the user can read and edit. | Flash Fill writes a program [A6b]; Graffiti predictability [A4]; Excel warns against `COPILOT()` for accuracy (ambient-ux [16][17]) | Model-written cell values, model-written totals, generated summaries with numbers | Every model output path ends in a schema-validated program or typed action; zero paths write model text into a number, date or money field |
| **P5** | **Small output.** One line, one chip, one filter, one formula. Bigger work is a reviewed change set. | JetBrains single line [A8d]; Smart Reply short [A5]; predictive text shortens and homogenises writing (ambient-ux [12][13]) | Paragraph completions, multi-block rewrites without per-change review | Ghost text ≤ one line; rewrite shows per-change diff |
| **P6** | **Preview, then one accept, then one undo.** | Flash Fill grey preview + Enter + Ctrl+Z [A6a]; iA's critique of Writing Tools hiding edits [B5b]; Cursor removal of review was resented (ambient-ux [37b]) | Silent replacement; "applied 14 changes" with no way to see or revert them | e2e: every AI write is preceded by a visible preview and reversed by exactly one Ctrl+Z |
| **P7** | **Scope out what you cannot get right.** Remove whole categories of output rather than ship a small rate of harmful errors. | Smart Compose pronouns [A5b]; Apple paused news summaries [E2a]; Vivaldi "until more rigorous ways" [D3] | Shipping a feature everywhere and patching errors after screenshots go viral [E3] | A written list of excluded categories per surface, enforced by tests |
| **P8** | **Never put generated text in an authoritative slot.** Model text is visually and structurally distinct from user and source text until the user accepts it. | Apple summaries in the headline slot [E2]; AI Overviews at the top of search [E3] | Generated text styled like the user's own, or like data | Suggestions use a distinct "suggested" style and are never persisted until accepted |
| **P9** | **Deterministic first, AI as a layer; everything works without it.** | Kagi's JavaScript analogy [B1b]; PAIR "fall back to non-AI" [F5]; DuckDuckGo no-AI [C2]; Photos classic toggle [C3] | An AI path that replaces a working deterministic one (Ask Photos before the fix) | Full e2e suite passes with AI never installed; with AI on, each surface still offers the manual control |
| **P10** | **One switch that blocks current and future AI and hides every offer; per-surface switches beneath it.** The switch never removes non-AI features. | Firefox "Block AI enhancements" [C1b]; Zed `disable_ai` [B4]; Raycast [B2]; Gmail's coupled switch as the anti-pattern [C4] | All-or-nothing switches that also remove ordinary features; switches that do not cover future features | Turning the master switch on removes every AI surface, prompt and hint; a new AI feature added later is off under it |
| **P11** | **Defaults never change under the user.** Off stays off across updates; opt-in stays opt-in. | Recall [E4]; Apple 18.3 [E10]; Kagi existing users [B1c]; Gmail 2026 [A5d] | "We turned it on for you" on update | Upgrade test: set every AI state, upgrade, states unchanged |
| **P12** | **Zero cost when off.** No weights on disk, no process or thread, no CPU, no memory, no network. "Remove" deletes everything. | Chrome 4 GB [E11]; Firefox Inference CPU [E12]; JetBrains unremovable [E5]; brief: no idle CPU (`ULTRANOTE-1.0.md` §4, §5) | Bundled weights, background warm-up, "disable but not uninstall" | Disk, process and idle-CPU measurements identical between "never installed" and "removed" |
| **P13** | **Ask before taking disk, memory or battery; say how much.** | Proton local 3.8 GB opt-in accepted [B3a]; Chrome silent download resented [E11]; Firefox lists on-device models with size and remove (ux.md section 2) | Silent download, silent re-download, silent model updates | Network log shows no model traffic until the user confirms a dialog stating size, location and memory |
| **P14** | **No promotion.** No AI in first run, Home, empty states, tips, toasts, badges or "What's new" pop-ups. | Clippy [E1]; GitHub [E6]; Windows rollback of entry points [E7]; Firefox hides AI prompts when blocked [C1b] | "Try AI" cards, sparkle buttons on every surface, nags after "Not now" | UI scan with AI never set up: the only entry is one row in Settings |
| **P15** | **AI never changes price or gates other features.** | ACCC v Microsoft [E8]; Notion bundling [E9] | Raising the base price for AI; moving AI into a higher plan that also carries unrelated features | Pricing review rule; no non-AI feature depends on AI being on |
| **P16** | **Provenance stays visible.** What was suggested, what was accepted, and when, is recorded in history; optional "show suggested text" view. | iA Authorship [B5a]; Apple "Summarized by Apple Intelligence" [E2b]; Linear marks auto-applied values (ambient-ux [30b]) | Accepted suggestions indistinguishable forever with no record | Undo label and page history name the suggestion; provenance field set on writes |
| **P17** | **Respect authorship and craft.** Do not write the user's prose for them by default; never imply their work is machine-made. | Clip Studio fears [D2]; Procreate [D1]; predictable, homogenised writing (ambient-ux [12][13]) | Default-on prose continuation; AI "drafts" appearing in documents | Prose continuation ships off even when the model is installed |
| **P18** | **Accept and reject cost one key; ignoring costs nothing.** Tab or Enter accepts only while a suggestion is visible; Esc dismisses; typing through discards; a dismissed suggestion does not come back for that spot. | Smart Compose Tab [A5]; Flash Fill Enter [A6]; Copilot Tab/Esc (ambient-ux [1]) | Modal dialogs, "Are you sure?", suggestions that reappear after Esc | e2e keyboard tests per surface |
| **P19** | **Earn trust on boring work, learn from corrections locally.** | Spam "Not spam" [A1]; autocorrect learns [A2]; the app's "Always categorise X as Y?" (`src/features/finance/MoneyHQ/Transactions.tsx:3,340`) [repo] | Training on user data off-device; ignoring corrections | Corrections change future suggestions on this device only |
| **P20** | **Use the simplest model that works; a rule beats a model when it is enough.** | Graffiti [A4]; FLAME 60 M beats larger models on formulas (ambient-ux [33]); `docs/BRAINSTORM.md:178` rule-based categorisation P0, Naive Bayes P1 [repo]; `FinanceImportPreviewRow.confidence: 'rule' \| 'learned' \| 'none'` (`src/backend/types.ts:1176`) [repo] | An LLM where a rule, a parser or a small classifier would do | Each AI feature's design note names the non-LLM baseline and its measured gap |
| **P21** | **Measure trust, not usage.** Primary signals: suggestions kept after 60 s, undo within 60 s, mutes. The off switch is a promise; low use is not a target and high use is a warning. | METR perception gap [F3]; Firefox 1% [C1c]; acceptance-only optimisation harms quality (ambient-ux [7]) | Shipping because acceptance went up | Local-only metrics view; release gate on undo rate |

---

## 5. Mapping the patterns to the app's surfaces

The brief fixes the shape: five settings sections, a two-screen first run, plain words, no "Coming soon", no idle
CPU, verify on the desktop app (`docs/design/ULTRANOTE-1.0.md` §1, §2.4, §2.5, §4, §5, §6). The mapping respects
those rules.

| Surface | What AI may do | What AI must not do | Patterns |
|---|---|---|---|
| **Editor** | On request: selection actions (tidy, shorten, fix spelling) shown as a per-change inline diff, one undo. Optional, off by default: one-line completions **grounded in the workspace** (a page link after `[[`, a person after `@`, a date, the next item in a list pattern), shown only after a pause. | Default-on prose continuation; paragraphs; ghost text during IME composition, at an empty list item or line start (Tab indents there); silent rewrites; any change without a visible diff | P2, P5, P6, P8, P16, P17, P18 |
| **Databases** | On request: a sentence in the filter bar becomes normal, editable filter chips with a row count before applying. At entry: one suggested value as a chip in the empty cell (select, relation, tag), from rules and past rows first. On request: "Fill empty Status for 40 rows" as a reviewed change set. | Background columns that rewrite data; suggesting numbers, money or dates unless they appear literally in the row; auto-applying | P2, P4, P6, P9, P20 |
| **Spreadsheets** | On request: a description becomes a **formula**; the preview shows the formula text, the ranges it reads (highlighted) and the engine-computed result; insert as a formula. By example: two typed examples propose a formula for the column (Flash Fill, but as a formula). | An `AI()` cell function; any model-written value in a cell; inserting when the description is ambiguous (ask or show nothing) | P4, P6, P7, P9 |
| **Money** | Category suggestions in the existing "suggested" tier (rule, learned, then optionally a small classifier); proposing a rule from repeated corrections ("Always categorise X as Y?" already exists). | Touching amounts, balances, dates or transfers; generated summaries with numbers; auto-applying to imports; anything in **Taxes** or **Investments** in the first AI release | P4, P7, P19, P20; Cicek high-risk effect [F4] |
| **Command palette** | When AI is on: after all exact command and page matches, one last row "Plan: …" that opens a reviewed change set. When AI is off: the palette is exactly as it is now. | Ranking AI rows above exact matches; opening a chat; a transcript | P2, P3, P6, P9 |
| **Search** | Ranking help (embeddings) and extractive highlights that quote the user's own pages. | Generated answers at the top of results (AI Overviews lesson) | P8, P9 |
| **Home and capture** | Capture already parses plain text deterministically; AI may help parse a sentence into a task with a visible preview chip. | Proactive "insights", greetings, summaries, a "Try AI" item in Start here or Getting Started | P3, P14 |
| **First run** | Nothing. The two screens stay as the brief defines them; no AI card under "What would you like to use it for?". | Any AI prompt, opt-in, or mention | P11, P14 |
| **Settings** (five sections, no sixth) | **Privacy & security**: one status line, e.g. "On-device suggestions: off" with one action ("Set up…") and, once set up, a master switch. **More options**: one switch per surface, model size on disk and its folder, memory use, **Remove**, and the existing network log showing that nothing was sent. | A sixth "AI" section; switches that also disable non-AI features; re-enabling on update | P1, P10, P11, P12, P13 |
| **Onboarding later (discovery)** | Exactly one quiet, dismissible line in a surface **after** the user attempted the thing AI would do and the deterministic path could not (e.g. a sentence in the filter bar the parser could not read: "Couldn't read that as a filter. Plain-language filters can be set up in Settings."). Shown at most once per surface, never again after dismissal or after "Not now" in Settings, and never when the master switch blocks AI. | Badges, banners, modal invitations, repeated hints | P2, P10, P14 |

---

## 6. Rules for us

Numbered, concrete and testable. Each names the evidence that motivates it.

**Consent and defaults**

1. **The installer contains no model weights and the app makes no model download until the user confirms a dialog
   that states the download size, the disk folder and the memory needed, with two choices of equal weight ("Download"
   and "Not now").** Test: network log and disk scan on a fresh install. Evidence: Chrome's silent 4 GB download
   [E11]; Proton's opt-in 3.8 GB local mode was accepted [B3a]; the brief's equal-weight choices (§2.5).
2. **No update ever changes an AI on/off state, re-downloads a removed model, or downloads new weights without a new
   confirmation that states the size.** Test: set states, upgrade, compare. Evidence: Apple 18.3 [E10]; Recall [E4];
   Kagi existing users [B1c]; Chrome re-download reports [E11].
3. **First run, Home's Start here strip, the Getting Started checklist, empty states, toasts and release notes
   contain no AI offer.** The only entry point while AI is not set up is one row in Settings > Privacy & security, plus
   rule 4's single hint. Test: UI string scan with AI never set up. Evidence: Clippy [E1]; GitHub [E6]; Windows rollback
   [E7]; Firefox hides prompts [C1b].
4. **A discovery hint appears only after the user tried something the deterministic path could not do, at most once
   per surface per workspace, never again after dismissal, and never when AI is blocked.** Test: e2e counts hint
   impressions. Evidence: P2, P14.

**Switches and cost**

5. **One master switch in Settings > Privacy & security turns off every current and future AI feature and hides every
   AI hint; per-surface switches sit under More options; neither removes any non-AI feature.** Test: toggling the
   master switch leaves the e2e suite for non-AI features unchanged. Evidence: Firefox [C1b]; Zed [B4]; Gmail's coupled
   switch [C4].
6. **With AI off or removed, the app has no inference thread or process, no model in memory, no model files on disk,
   and idle CPU equal to a never-installed baseline.** Test: process list, disk scan, idle CPU over 10 minutes.
   Evidence: Firefox Inference [E12]; JetBrains "cannot uninstall" [E5]; brief "no idle CPU" (§4, §5).
7. **"Remove" deletes all weights and caches and returns disk use to baseline; the app never re-downloads them on its
   own.** Test: disk before and after. Evidence: [E11], [E5].
8. **With AI on, typing latency, Home time to interactive and the brief's performance targets are unchanged; the
   model unloads after a set idle time and never runs while nothing is happening.** Test: perf spec with AI on vs off.
   Evidence: brief §5; [E12].
9. **AI never changes the price of the app or gates a non-AI feature.** Evidence: ACCC v Microsoft [E8]; Notion [E9].

**What the model may produce**

10. **Every model output that changes data is a typed, schema-validated program or action (filter, formula, rule,
    change set) executed by the Rust engines; the model never writes a number, amount, date or balance the user sees
    as data, unless that exact value appears in the source text being parsed.** Test: code review plus fuzzed outputs
    rejected by the schema. Evidence: Flash Fill [A6]; Graffiti [A4]; Excel's `COPILOT()` warning (ambient-ux [16]).
11. **Spreadsheet formulas are inserted as formulas; the preview shows the formula text, highlights every range it
    reads, and shows the engine's result before insert.** Ambiguous descriptions produce a question or nothing.
    Evidence: P4, P7.
12. **Database filters from a sentence appear as ordinary, editable filter chips with the matching row count before
    they apply; if the sentence cannot be mapped to existing properties, nothing generated is shown.** Evidence: P4,
    P9.
13. **No generated answers in search and no generated summaries anywhere that contain numbers.** Evidence: AI
    Overviews [E3]; Apple summaries [E2].
14. **Taxes and Investments get no generative features in the first AI release; Money gets only category and rule
    suggestions.** Evidence: Cicek et al., stronger distrust for high-risk products such as financial services [F4];
    automation bias (ambient-ux [46]).
15. **Each surface has a written list of excluded output categories enforced by tests** (at minimum: gendered
    pronouns about real people, legal, medical, tax or investment advice, and names, amounts or dates not present in
    the source). Evidence: Smart Compose [A5b]; Vivaldi [D3].

**Suggestions in the flow of work**

16. **Prose continuation in the editor ships off, even after the model is installed; when turned on it shows at most
    one line, only after a typing pause, never during IME composition, never at line start or in an empty list item,
    and never inside code blocks.** Evidence: P17, P5; ambient-ux [12][13]; Clip Studio [D2].
17. **Tab (or Enter, per surface) accepts only while a suggestion is visible; Esc dismisses; continuing to type
    discards; a dismissed suggestion does not reappear for the same spot in the same session.** Test: keyboard e2e.
    Evidence: Smart Compose, Flash Fill, Copilot [A5][A6].
18. **Every accepted suggestion or applied change set is exactly one undo step whose label says what changed, and
    multi-object change sets also create a restorable checkpoint.** Evidence: Flash Fill [A6]; Cursor (ambient-ux
    [37a][37b]).
19. **Selection rewrites show each change inline (original and new), with per-change keep or revert, before
    anything is replaced.** Evidence: iA on Writing Tools [B5b].
20. **Suggestions are visually distinct ("Suggested", the app's own muted ink, no sparkles, no gradients) and are not
    persisted until accepted.** Evidence: P8; `docs/DESIGN.md` section 9 (the AI tells) [repo].
21. **Accepted model output is recorded in page or row history as suggested and accepted (provenance on writes).**
    Evidence: iA [B5a]; Linear (ambient-ux [30b]).
22. **Proactive suggestions are limited to narrow completions with one-glance verification (a chip in an empty field,
    a one-line completion); everything else is on request through the palette, the filter bar, the formula bar or a
    selection menu.** Evidence: P3; Clippy [E1].
23. **Deterministic matches always rank above AI rows in the palette, and the palette with AI off is byte-for-byte the
    same as today.** Evidence: P9; Raycast [B2].

**Words**

24. **UI labels name the job and never say "AI", "agent", "assistant" or "intelligence"; Settings and the setup dialog
    say once, plainly, that a language model runs on this computer, what it can read (never `secret` properties or
    locked pages, `docs/SPEC.md:1398`) and that it can be wrong.** Evidence: Cicek et al. [F4]; Apple [A3]; Dell [D4];
    Pew 76% [F1]; Notepad "Writing tools" [E7].
25. **Marketing does not lead with AI and does not claim "no AI" as identity.** Evidence: Dell [D4];
    `docs/design/PROGRAMME-v3.md:592` [repo]; Procreate's narrow pledge [D1].

**Quality gates**

26. **Each AI feature ships with a non-AI baseline (rule, parser or small classifier) and a measured gap; if the
    baseline is within a small margin, ship the baseline.** Evidence: P20; FLAME (ambient-ux [33]); existing rule and
    learned tiers (`src/backend/types.ts:1176`).
27. **Release gate per surface: retained-after-60-seconds and undo-within-60-seconds measured locally on the
    evaluation set and in dogfooding; acceptance rate alone is never the gate.** Evidence: METR [F3]; ambient-ux [7].
28. **The feature test: would we ship this as an ordinary rule-based feature with the same error rate, preview and
    undo? If not, it does not ship.** Evidence: Graffiti versus Newton [A4]; Flash Fill [A6].

---

## 7. The current sketch, judged

| Element of the sketch | Verdict | Reasons |
|---|---|---|
| Grey ghost-text completions in the editor, accepted with Tab | **Change** | Keep the mechanism, change the default and the scope. Free prose continuation is the least trusted form (shorter, more generic, homogenised writing; craft fears like Clip Studio's) and the most "shoved" one if it appears while people write. Make it off by default even after download; when on, prefer **grounded** completions (links, people, dates, list patterns), one line at most, only after a pause, with a trigger gate. Tab conflicts with list indentation in a block editor: never show ghost text at line start or in an empty list item, and make an accidental accept one Ctrl+Z. Evidence: [A5][A8][D2], ambient-ux [12][13], rules 16 to 18. |
| Suggested values for empty database fields | **Change** | Show at the moment of entry as one chip in the empty cell, from rules and past rows first and the model second; never auto-fill, never background "auto-update" columns, never numbers, money or dates unless literally present in the row. Bulk filling is an explicit change set. Evidence: Linear-style chips (ambient-ux [30a]); Notion autofill reliability reports (ambient-ux [40][41]); rules 10, 22. |
| Plain language in the database filter bar produces a real, editable filter | **Keep** | The best fit for the evidence: on request, outputs a program, previewable, editable with the normal controls, deterministic once produced. Add: a deterministic parser for common phrases ("this month", "overdue", property names) so it partly works with AI off; show the row count before applying; show nothing if it cannot map to real properties. Evidence: Flash Fill [A6]; Kagi [B1]; rules 12, 26. |
| Describing a spreadsheet calculation produces a formula whose engine-computed result is previewed before insert | **Keep** | Program, not answer; the engine computes the number. Add: highlight every range the formula reads, insert as a formula (not a value), ask or show nothing when ambiguous, and add Flash Fill-style "fill by example" that also produces a formula. Evidence: Flash Fill [A6]; Excel `COPILOT()` warning (ambient-ux [16][17]); FLAME (ambient-ux [33]); rule 11. |
| Suggested categories for new transactions | **Change** | Most of this already exists without a language model: imports carry `confidence: 'rule' \| 'learned' \| 'none'` (`src/backend/types.ts:1176`) and the ledger offers "Always categorise X as Y?" (`Transactions.tsx:340`). Ship it as part of Money regardless of AI, improve it with a small on-device classifier if it measurably helps, and keep the model optional. Never auto-apply to amounts or imports; show why (the rule or past payee). Do not call it AI. Evidence: P19, P20; Cicek high-risk [F4]; `docs/BRAINSTORM.md:178`. |
| Bigger requests ("set up a project with a budget sheet and a task list") produce an in-place, previewed set of changes with one Confirm and one Undo | **Keep, with changes** | On request only, from the palette; show an editable plan before the dry run; group the preview by object with counts; a separate confirmation for anything that deletes, touches money or exports; one undo plus a checkpoint; no transcript. Do not call it an "agent" in the UI (the Windows "agentic OS" reaction [E7]). Evidence: Magentic-UI and Cursor (ambient-ux [35][37a][37b]); rules 18, 22, 24. |
| Everything runs locally; nothing leaves the device | **Keep, with changes** | Necessary but not sufficient. Add explicit budgets for CPU, memory, battery and disk, unload when idle, no background inference, and make the existing network log in Privacy & security the visible proof. Evidence: Firefox Inference [E12]; Chrome 4 GB [E11]; brief §5; rules 6, 8. |
| AI stays off until the user chooses to download the model (1 to 3 GB) | **Keep, with changes** | The strongest trust signal in the sketch. Add: a setup dialog stating size, folder and memory, with equal-weight choices; never in the installer; a real Remove that frees the disk; no silent re-download or weight updates; state survives updates; a master switch that also hides every offer; no prompt in first run or Home. Evidence: Proton [B3]; Chrome [E11]; Apple 18.3 [E10]; Firefox [C1b]; rules 1 to 7. |
| (Missing from the sketch) one master switch plus per-surface switches, honoured forever | **Add** | Firefox and Zed show the shape; Gmail shows the anti-pattern. Rule 5. |
| (Missing) what AI will not touch | **Add** | Taxes and Investments, search answers, generated numbers, prose by default, and the excluded categories list. Rules 13 to 16. |
| (Missing) words and labelling | **Add** | Name jobs, label "Suggested", disclose the model once in Settings, no "AI" or "agent" in labels, no sparkles. Rules 20, 24, 25. |

---

## 8. Open questions

1. **Where the master switch lives.** This file recommends Settings > Privacy & security (it is a decision about what
   runs on this computer, and the network log is already there). ambient-ux.md left this open; the brief forbids a
   sixth section.
2. **Disclosure wording.** "Suggested" alone, or "Suggested on this device"? The Pew data favour telling people, the
   Cicek data warn against the word "AI". A short usability test with both would settle it.
3. **Provenance display.** Record accepted suggestions in history only, or also offer an iA-style "show suggested
   text" view in documents?
4. **Discovery hint (rule 4).** Is one hint per surface acceptable to the owner, or should the Settings row be the
   only entry point? The strict version is closer to Firefox's blocked state; the hint helps people who would want it.
5. **Category suggestions without a model.** Measure how far the existing rule and learned tiers get before deciding
   whether a classifier is worth its cost.
6. **Pages to fetch once hosts are allowed** (to upgrade (S) evidence): blog.mozilla.org (AI controls how-to),
   procreate.com/ai, help.kagi.com (AI philosophy), zed.dev/blog/disable-ai-features, ia.net/topics/see-what-ai-wrote
   and /how-to-stay-in-control-of-apples-ai-writing-tools, accc.gov.au media release (Microsoft 365), the TNW June
   2026 Firefox piece, arXiv 2405.08704 (JetBrains full-line completion), pair.withgoogle.com (Errors + Graceful
   Failure), and the Stack Overflow 2025 developer survey AI section.
7. **Things and Bear.** If their stances matter, ask the companies or read the Mac Power Users episode 863 transcript.

---

## 9. Sources

All external sources were read through search-result summaries (S); dates are publication dates where known.

**2.A Quiet machine learning**
- [A1a] TechCrunch, "Google says its machine learning tech now blocks 99.9% of Gmail spam and phishing messages",
  2017-05-31: https://techcrunch.com/2017/05/31/google-says-its-machine-learning-tech-now-blocks-99-9-of-gmail-spam-and-phishing-messages/
- [A1b] Google Security Blog, "Improving text classification resilience and efficiency with RETVec", 2023-11:
  https://security.googleblog.com/2023/11/improving-text-classification.html
- [A2a] NPR, "'What the duck' no more", 2023-06-07: https://www.npr.org/2023/06/07/1180791069/apple-autocorrect-ducking
- [A2b] TechRadar, "You're not bad at typing – iOS 26's autocorrect is broken", 2025/2026:
  https://www.techradar.com/phones/ios/youre-not-bad-at-typing-ios-26s-autocorrect-is-broken-and-theres-still-no-fix-in-ios-26-2
- [A2c] MacRumors, "iOS 26.4 fixes iPhone keyboard accuracy bug", 2026-03-18:
  https://www.macrumors.com/2026/03/18/ios-26-4-iphone-keyboard-bug-fix/
- [A3] Apple Newsroom, "iOS 15 brings powerful new features…", 2021-06-07:
  https://www.apple.com/newsroom/2021/06/ios-15-brings-powerful-new-features-to-stay-connected-focus-explore-and-more/ ;
  Engadget, "Where was all the AI at WWDC?", 2023-06: https://www.engadget.com/where-was-all-the-ai-at-wwdc-163048564.html ;
  CNBC via NBC Bay Area, "Apple's practical approach to A.I.: no bragging, just features", 2023-06:
  https://www.nbcbayarea.com/news/business/money-report/apples-practical-approach-to-a-i-no-bragging-just-features/3245145/
- [A4a] Make Tech Easier, "Apple Newton 'Egg Freckles' failure": https://maketecheasier.com/apple-newton-egg-freckles-failure/ ;
  Wikipedia, MessagePad: https://en.wikipedia.org/wiki/MessagePad
- [A4b] Computer History Museum, "The Pen is Mightier than the Keyboard?":
  https://www.computerhistory.org/revolution/mobile-computing/18/319 ; Graffiti (Palm OS):
  https://en.wikipedia.org/wiki/Graffiti_(Palm_OS)
- [A5a] Gmail Blog, "Smart Reply comes to Inbox by Gmail on the web", 2016-03-15:
  https://gmail.googleblog.com/2016/03/smart-reply-comes-to-inbox-by-gmail-on-the-web.html ; Kannan et al., KDD 2016:
  https://research.google/pubs/smart-reply-automated-response-suggestion-for-email/
- [A5b] NPR, "Google tweaks email program that assumed an investor was male", 2018-11-27:
  https://www.npr.org/2018/11/27/671223173/google-tweaks-email-program-that-assumed-an-investor-was-male ; Engadget,
  2018-11-27: https://www.engadget.com/2018/11/27/google-removes-gender-from-gmail-smart-compose/
- [A5c] Google Workspace Updates, "Gemini in Gmail will now provide contextual Smart Replies", 2024-09:
  https://workspaceupdates.googleblog.com/2024/09/contextual-smart-replies.html
- [A5d] The Register, "Google pushing Gemini into Gmail, but you can turn it off", 2026-01-08:
  https://www.theregister.com/2026/01/08/google_gemini_gmail/ ; Google, "Gmail is entering the Gemini era", 2026-01:
  https://blog.google/products-and-platforms/products/gmail/gmail-is-entering-the-gemini-era/
- [A5e] gHacks, "Gmail and Google Workspace smart features: what they do and how to turn them off", 2025-07-17:
  https://www.ghacks.net/2025/07/17/google-workspace-smart-features-are-rolling-to-gmail-users/
- [A6a] Microsoft Support, "Enable Flash Fill in Excel": https://support.microsoft.com/en-us/excel/enable-flash-fill-in-excel ;
  MrExcel, "Fill in a Flash": https://mrexcel.com/excel-tips/excel-2024-fill-in-a-flash
- [A6b] Microsoft Research, Flash Fill project: https://www.microsoft.com/en-us/research/project/flash-fill-excel-feature-office-2013/ ;
  Gulwani, Harris, Singh, "Spreadsheet data manipulation using examples", CACM 2012 (POPL 2011):
  https://people.csail.mit.edu/rishabh/papers/cacm12.pdf ; MSR blog: https://www.microsoft.com/en-us/research/blog/flash-fill-gives-excel-smart-charge/
- [A6c] Microsoft Tech Community forum, unexpected predictive behaviour (user report):
  https://techcommunity.microsoft.com/discussions/excelgeneral/excel-365-unexpected-predictive-behaviour-causing-retroactive-cell-changes-in-st/4525308
- [A7a] Mozilla, Firefox 118 release notes, 2023-09-26: https://www.mozilla.org/firefox/118.0/releasenotes ; TechCrunch,
  "Mozilla brings free, offline translation to Firefox", 2022-06-02:
  https://techcrunch.com/2022/06/02/mozilla-brings-free-offline-translation-to-firefox/
- [A7b] Liliputing, Firefox 118 local translation, 2023-09:
  https://liliputing.com/firefox-118-brings-browser-based-website-translation-no-cloud-servers-required-for-a-handful-of-supported-languages/
- [A8a] JetBrains blog, "Full Line Code Completion in JetBrains IDEs: all you need to know", 2024-04-04:
  https://blog.jetbrains.com/blog/2024/04/04/full-line-code-completion-in-jetbrains-ides-all-you-need-to-know/
- [A8b] Semenkin et al., "Full Line Code Completion: Bringing AI to Desktop", arXiv 2405.08704 (2024):
  https://arxiv.org/abs/2405.08704
- [A8c] JetBrains docs, Full Line code completion: https://www.jetbrains.com/help/idea/full-line-code-completion.html
- [A8d] The New Stack, "JetBrains launches AI code completion on local machines", 2024:
  https://thenewstack.io/jetbrains-launches-ai-code-completion-on-local-machines/

**2.B Opt-in and on-request**
- [B1a] Kagi help, Quick Answer: https://help.kagi.com/kagi/ai/quick-answer.html
- [B1b] Kagi help, AI philosophy: https://help.kagi.com/kagi/why-kagi/ai-philosophy.html ; Kagi blog, "Kagi's approach to
  AI in search", 2023-03-16: https://blog.kagi.com/kagi-ai-search
- [B1c] Kagi feedback forum thread (users and staff): https://kagifeedback.org/d/6834-interrogative-words-automatically-show-quick-answer
- [B2] Raycast manual, AI privacy and security: https://manual.raycast.com/raycast-ai-privacy-security ; organisation AI
  toggle: https://manual.raycast.com/teams/ai-toggle
- [B3a] TechCrunch, "Proton launches 'privacy-first' AI writing assistant for email that runs on-device", 2024-07-18:
  https://techcrunch.com/2024/07/18/proton-launches-privacy-first-ai-writing-assistant-for-email-that-runs-on-device
- [B3b] Proton blog, Proton Scribe: https://proton.me/blog/proton-scribe-writing-assistant
- [B3c] Lemmy thread with Proton team replies (users): https://lemm.ee/post/37372792
- [B4a] Zed blog, "You can now disable all AI features in Zed", 2025-07: https://zed.dev/blog/disable-ai-features ; Zed
  docs: https://zed.dev/docs/ai/configuration
- [B4b] The Register, 2025-07-30: https://www.theregister.com/2025/07/30/zed_without_llm_bot ; heise:
  https://heise.de/-10499661
- [B4c] GitHub discussion #16750 (users): https://github.com/zed-industries/zed/discussions/16750
- [B5a] iA, "See what AI wrote": https://ia.net/topics/see-what-ai-wrote ; iA Writer support, Authorship:
  https://ia.net/writer/support/editor/authorship
- [B5b] iA, "How to stay in control of Apple's AI writing tools" (vendor test):
  https://ia.net/topics/how-to-stay-in-control-of-apples-ai-writing-tools
- [B6a] BetaNews, Obsidian AI agent connectors: https://betanews.com/article/obsidian-ai-agent-connectors/
- [B6b] Boris Mann blog (second-hand summary of an interview): https://blog.bmannconsulting.com/3lxsrmot7ec2c

**2.C Control surfaces**
- [C1a] TechRadar, "Firefox responds to AI backlash by promising a 'kill switch'", 2025-12:
  https://www.techradar.com/computing/firefox-responds-to-ai-backlash-by-promising-a-kill-switch-for-turning-off-controversial-new-features ;
  TechPowerUp, 2025-12-18: https://www.techpowerup.com/344245/firefox-dev-clarifies-new-ai-feature-killswitch-i-hope-we-can-re-gain-your-trust-here ;
  Windows Central: https://www.windowscentral.com/artificial-intelligence/firefox-is-becoming-an-ai-powered-browser-but-mozilla-says-every-new-feature-will-come-with-a-full-off-switch-for-privacy-minded-users
- [C1b] Mozilla blog, "How to turn off AI features in Firefox, or choose the ones you want":
  https://blog.mozilla.org/en/firefox/how-to-use-ai-controls/ ; PCWorld: https://www.pcworld.com/article/3050934/finally-firefox-just-gave-you-an-ai-off-switch.html ;
  Malwarebytes, 2026-02: https://www.malwarebytes.com/blog/news/2026/02/firefox-is-giving-users-the-ai-off-switch ;
  The Register, 2026-02-03: https://www.theregister.com/2026/02/03/firefox_ai_kill_switch/
- [C1c] TNW, 2026-06-12: https://thenextweb.com/news/mozilla-firefox-ai-kill-switch-1-percent-smart-window-vpn ;
  PiunikaWeb, 2026-06-16: https://piunikaweb.com/2026/06/16/firefox-smart-window-ai-kill-switch/
- [C2a] DuckDuckGo help, About noai.duckduckgo.com: https://duckduckgo.com/duckduckgo-help-pages/ai-features/about-noaiduckduckgocom ;
  Windows Central: https://www.windowscentral.com/microsoft/bing/is-bing-search-minus-ai-better-than-google-duckduckgo-lets-us-test-the-theory
- [C2b] TechCrunch, 2026-06-01: https://techcrunch.com/2026/06/01/duckduckgo-makes-its-no-ai-search-engine-easier-to-access-as-its-traffic-booms/ ;
  MacRumors, 2026-05-29: https://www.macrumors.com/2026/05/29/duckduckgo-no-ai-search/
- [C2c] gHacks, 2025-09-25: https://www.ghacks.net/2025/09/25/duckduckgo-browser-now-lets-you-choose-whether-to-use-search-or-ai-on-its-homepage/
- [C2d] TweakTown: https://www.tweaktown.com/news/109898/ai-should-be-a-choice-heres-where-you-stand-90-percent-of-duckduckgo-users-vote-no-to-ai-in-poll/index.html ;
  TechSpot: https://www.techspot.com/news/111091-nine-out-ten-duckduckgo-users-dont-want-ai.html ; Slashdot/PCMag,
  2026-01-30: https://tech.slashdot.org/story/26/01/30/182230/
- [C3a] Engadget, "Google has 'paused' the Ask Photos rollout", 2025-06: https://www.engadget.com/ai/google-has-paused-the-ask-photos-rollout-182409437.html
- [C3b] TechCrunch, 2025-06-26: https://techcrunch.com/2025/06/26/google-photos-merges-classic-search-with-ai-to-speed-up-results
- [C3c] TechCrunch, 2026-03-10: https://techcrunch.com/2026/03/10/google-gives-in-to-users-complaints-over-ai-powered-ask-photos-search-feature/
- [C4] The Register, 2025-11-21: https://www.theregister.com/2025/11/21/google_workspace_smart_features/ ; Malwarebytes
  (with correction), 2025-11: https://www.malwarebytes.com/de/blog/news/2025/11/gmail-is-reading-your-emails-and-attachments-to-train-its-ai-unless-you-turn-it-off ;
  Engadget, "How to de-Gemini your Google apps": https://www.engadget.com/ai/how-to-de-gemini-your-google-apps-170000462.html

**2.D No-AI positions**
- [D1a] TechCrunch, 2024-08-19: https://techcrunch.com/2024/08/19/procreate-takes-a-stand-against-generative-ai-vows-to-never-incorporate-the-tech-into-its-products ;
  MacRumors: https://www.macrumors.com/2024/08/19/procreate-condemns-ai/ ; 9to5Mac:
  https://9to5mac.com/2024/08/19/ipad-app-procreate-rejects-ai-path-of-competitors-says-your-work-belongs-to-you/ ;
  statement: https://procreate.com/ai
- [D1b] VentureBeat: https://venturebeat.com/business/i-fking-hate-generative-ai-procreate-ceo-comes-out-swinging-against-new-tech
- [D1c] Creative Bloq: https://www.creativebloq.com/ai/procreate-comes-out-swinging-against-ai-and-creatives-are-on-board
- [D2] Celsys, "Clip Studio Paint will no longer implement an image generator function", 2022-12-02:
  https://clipstudio.net/en/news/202212/02_01 ; Japanese statement: https://www.clipstudio.net/ja/news/202212/02_01/ ;
  announcement 2022-11-29: https://clipstudio.net/en/news/202211/29_01
- [D3] Vivaldi blog, "Vivaldi takes a stand: keep browsing human", 2025-08: https://vivaldi.com/blog/keep-exploring/ ;
  gHacks, 2025-08-29: https://www.ghacks.net/2025/08/29/vivaldi-says-no-to-ai-features/
- [D4] Tom's Guide, "Dell's head of product: 'I think AI probably confuses more than it helps'", 2026-01:
  https://www.tomsguide.com/computing/laptops/dells-head-of-product-i-think-ai-probably-confuses-more-than-it-helps ;
  9to5Mac, 2026-01-07: https://9to5mac.com/2026/01/07/dell-admits-that-pc-buyers-dont-actually-care-about-ai/
- [D5a] MacRumors, "Things 3 updated for iOS 27 with Siri AI and Spotlight integration", 2026-09-14:
  https://macrumors.com/2026/09/14/things-3-updated-for-ios-27
- [D5b] Bear community forum (users): https://community.bear.app/t/apple-intelligence-and-ai-in-general/17279

**2.E Cautionary cases**
- [E1] Microsoft News, 2001-04: https://news.microsoft.com/?p=11621 ; Wikipedia, Office Assistant:
  https://en.wikipedia.org/wiki/Office_Assistant ; MSDN Magazine, "The power of the default", 2011-08:
  https://learn.microsoft.com/en-us/archive/msdn-magazine/2011/august/don-t-get-me-started-the-power-of-the-default
- [E2a] TechCrunch, 2025-01-16: https://techcrunch.com/2025/01/16/apple-pauses-ai-notification-summaries-for-news-after-generating-false-alerts ;
  MacRumors, 2025-01-16: https://www.macrumors.com/2025/01/16/ios-18-3-news-notifications-removed/
- [E2b] MacRumors, 2025-07-22: https://www.macrumors.com/2025/07/22/ios-26-beta-4-notification-summaries/ ; 9to5Mac,
  2025-07-24: https://9to5mac.com/2025/07/24/heres-what-apple-intelligence-summarized-news-notifications-look-like-on-ios-26
- [E3] TechCrunch, 2024-05-31: https://techcrunch.com/2024/05/31/google-admits-its-ai-overviews-need-work-but-were-all-helping-it-beta-test/ ;
  Engadget: https://www.engadget.com/google-is-putting-more-restrictions-on-ai-overviews-after-it-told-people-to-put-glue-on-pizza-011316780.html
- [E4] Malwarebytes, 2024-06: https://www.malwarebytes.com/blog/news/2024/06/microsoft-recall-delayed-after-privacy-and-security-concerns ;
  Computerworld: https://www.computerworld.com/article/2147736/microsoft-delays-recall-launch-amid-privacy-and-security-concerns.html ;
  Axios, 2024-06-14: https://www.axios.com/2024/06/14/microsoft-slows-recall-release-to-test-security-codebook
- [E5] The Register, 2024-02-01: https://www.theregister.com/2024/02/01/jetbrains_unremovable_ai_assistant/ ; DevClass,
  2024-03-11: https://devclass.com/2024/03/11/jetbrains-bows-to-user-pressure-and-unbundles-ai-assistant-in-new-intellij-idea-beta/ ;
  JetBrains docs, Disable Air in IDEs: https://www.jetbrains.com/help/air/air-in-ides-disable.html ; JetBrains blog,
  Air in IDEs EAP, 2026-10: https://blog.jetbrains.com/ai/2026/10/air-in-ides-eap/
- [E6] Socket, 2025-05-20: https://socket.dev/blog/oss-maintainers-demand-ability-to-block-copilot-generated-issues-and-prs ;
  The Register, 2025-09-05: https://www.theregister.com/2025/09/05/github_copilot_complaints/ ; The Register,
  2026-02-03: https://www.theregister.com/2026/02/03/github_kill_switch_pull_requests_ai ; Visual Studio Magazine,
  2026-06-30: https://visualstudiomagazine.com/articles/2026/06/30/github-extends-contribution-controls-from-prs-to-issues.aspx
- [E7] The Register, 2025-11-17: https://www.theregister.com/2025/11/17/windows_agentic_os_feedback/ ; Windows Central:
  https://www.windowscentral.com/microsoft/windows-11/windows-president-addresses-current-state-of-windows-11-after-ai-backlash-we-know-we-have-a-lot-of-work-to-do ;
  TechCrunch, 2026-03-20: https://techcrunch.com/2026/03/20/microsoft-rolls-back-some-of-its-copilot-ai-bloat-on-windows ;
  gHacks, 2026-04-10: https://www.ghacks.net/2026/04/10/microsoft-removes-copilot-branding-from-notepad-in-windows-11-replaces-it-with-new-writing-tools-menu/
- [E8] ACCC media release, 2025-10-27: https://www.accc.gov.au/media-release/microsoft-in-court-for-allegedly-misleading-millions-of-australians-over-microsoft-365-subscriptions ;
  Computerworld: https://www.computerworld.com/article/4079323/microsoft-sued-in-australia-over-alleged-deceptive-copilot-bundling.html
- [E9] Fast Company, "Notion's AI pivot is alienating the users who made it popular":
  https://fastcompany.com/91654035/notions-ai-pivot-is-alienating-the-users-who-made-it-popular
- [E10] 9to5Mac, 2025-01-21: https://9to5mac.com/2025/01/21/ios-18-3-automatically-enables-apple-intelligence-requires-opt-out-to-disable/ ;
  heise (18.3.1 report): https://heise.de/-10278842
- [E11] gHacks, 2026-05-06: https://www.ghacks.net/2026/05/06/google-chrome-is-silently-downloading-a-4gb-gemini-nano-ai-model-to-user-devices-without-consent/ ;
  Android Authority: https://www.androidauthority.com/google-chrome-ai-model-weights-download-explained-3664043/ ;
  Chrome docs, Model management: https://developer.chrome.com/docs/ai/understand-built-in-model-management
- [E12] The Register, 2025-08-13: https://www.theregister.com/2025/08/13/firefox_ai_scoffing_power/ ; Tom's Hardware:
  https://www.tomshardware.com/tech-industry/artificial-intelligence/new-local-ai-integration-into-firefox-spurs-complaints-of-cpu-going-nuts-chip-and-power-spikes-plague-new-version-141-x ;
  Mozilla Bugzilla 1982278: https://bugzilla.mozilla.org/show_bug.cgi?id=1982278
- [E13] European Commission, 2025-12-04: https://digital-strategy.ec.europa.eu/en/news/commission-opens-antitrust-investigation-metas-new-policy-regarding-ai-providers-access-whatsapp ;
  The Register, 2025-12-04: https://www.theregister.com/2025/12/04/eu_probes_meta_whatsapp_ai/

**Section 3 studies and surveys**
- [F1] Pew Research Center, "How Americans view AI and its impact on people and society", 2025-09-17 (survey June
  2025, n = 5,023): https://www.pewresearch.org/science/2025/09/17/how-americans-view-ai-and-its-impact-on-people-and-society/
- [F2] Peng, Kalliamvakou, Cihon, Demirer, "The Impact of AI on Developer Productivity: Evidence from GitHub Copilot",
  arXiv 2302.06590 (2023): https://arxiv.org/abs/2302.06590
- [F3] Becker et al. (METR), "Measuring the Impact of Early-2025 AI on Experienced Open-Source Developer Productivity",
  arXiv 2507.09089, 2025-07-10: https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/
- [F4] Cicek, Gursoy, Lu, "Adverse impacts of revealing the presence of 'Artificial Intelligence (AI)' technology in
  product and service descriptions on purchase intentions", *Journal of Hospitality Marketing & Management* (2024),
  DOI 10.1080/19368623.2024.2368040; WSU release 2024-07-30:
  https://news.wsu.edu/press-release/2024/07/30/using-the-term-artificial-intelligence-in-product-descriptions-reduces-purchase-intentions/
- [F5] Google PAIR, People + AI Guidebook (Errors + Graceful Failure; Feedback + Control; User Needs: automate versus
  augment): https://pair.withgoogle.com/chapter/People%20+%20AI%20Guidebook%20-%20Errors%20+%20Graceful%20Failure.pdf

**Repository (read only)**
- `docs/design/ULTRANOTE-1.0.md` §1, §2.4, §2.5, §2.6, §4, §5, §6
- `docs/DESIGN.md` section 9 "What not to do (the AI tells)" (lines 384 onward)
- `docs/design/PROGRAMME-v3.md:592` (S20 local AI killed; "Don't market 'no AI' as identity, either")
- `docs/BRAINSTORM.md:178,239,403` (rule-based categorisation P0; AI off by default, proposals only)
- `docs/SPEC.md:1398` (`secret` excluded from AI)
- `src/backend/types.ts:1176` (`confidence: 'rule' | 'learned' | 'none'`), `src/backend/contract.ts:422`
  (`finance_rules_apply` with `dryRun`), `src/features/finance/MoneyHQ/Transactions.tsx:3,340` ("Always categorise")
- Earlier research: `research/native/ambient-ux.md` (citations written as "ambient-ux [n]"), `research/ux.md`

---

## Notes for the main session (memory candidates; none saved)

- Web fetches of primary pages failed throughout this run, and the session's web-search budget (200 calls per turn,
  shared) ran out near the end. Evidence here is from search summaries; section 8 lists the pages to fetch later.
  (Learned from tool errors in this session.)
- The repo already has the non-AI half of transaction categorisation (`confidence: 'rule' | 'learned' | 'none'` and
  "Always categorise X as Y?"). (Learned from `src/backend/types.ts:1176` and `Transactions.tsx:340`.)
- `docs/design/PROGRAMME-v3.md:592` records an earlier unanimous decision to kill local AI for 1.0 and a warning not
  to market "no AI" as identity. (Learned from the repo.)
- No user memory notes bore on this task; the one stored note (1.0 pause status) was not relevant and was not opened.

---

## Fact-check

Added 2026-12-15 by a skeptical reviewer. Everything above this heading is the critic's text and was not changed.

**Method and limits.** The shared web-search budget was used up before this pass started, so **no new web searches
were run**. WebFetch to blog.mozilla.org, pewresearch.org and arxiv.org/abs failed, and the proxy refused most news
hosts. These sources were reachable and used: the arXiv export API and PDFs, the Semantic Scholar lookup by DOI,
raw.githubusercontent.com (Firefox's and Zed's own source files) and github.com through WebFetch. I also reused the
search summaries recorded the same day by the sibling backlash-cases run (`work-backlash-cases/prior.jsonl` and
`notes.md`) as independent second-hand evidence. No search engine, Hacker News search, reader, proxy or archive was used
to get around the budget.

Labels used here:
- **[P]** a primary source fetched in this pass.
- **[S2]** an independent search summary from the sibling run, which is second-hand.
- **[R]** my recollection, not re-fetched. Treat it as a lead and check it.

Working files are in `work-respected-patterns/` (`arx/`, `gh/`, `s2_cicek.json`, `prior_results.txt`).

### F1. Verdicts on the claims the rules depend on most

| # | Claim in the file | Verdict | What the sources say (and corrections) |
|---|---|---|---|
| 1 | METR: 16 developers, 246 tasks, 19% slower; forecast 24% faster; afterwards believed 20% faster [F3] | **Confirmed [P]** | The arXiv 2507.09089 abstract (v1 2025-07-12, v2 2025-07-25) says developers forecast that AI "will reduce completion time by 24%", estimated afterwards "that allowing AI reduced completion time by 20%", and "allowing AI actually increases completion time by 19%". Missing context: experts predicted 39% (economics) and 38% (ML) shorter times. The tools were "early 2025" ones, mainly Cursor Pro with Claude 3.5/3.7 Sonnet. I could not check whether METR published a later follow-up. |
| 2 | Peng et al.: 95 developers, 55.8% faster, CI 21–89% [F2] | **Confirmed [P]** | arXiv 2302.06590: "We recruited 95 professional programmers through Upwork"; "55.8% faster (95% confidence interval: 21-89%)". The test was one task (an HTTP server in JavaScript), run from May 2022 before Copilot was generally available. The authors include GitHub and Microsoft staff, which the file does not note. |
| 3 | Cicek, Gursoy, Lu 2024: six experiments; "AI" lowers purchase intention through emotional trust, "most of all for risky products such as financial services" [F4] | **Corrected** | **[P]** The abstract (via Semantic Scholar; published online 2024-06-19, J. Hospitality Marketing & Management, DOI 10.1080/19368623.2024.2368040) says: "We conducted six experiments". The effect through emotional trust "was stronger for high-risk products, compared to low-risk products." **"Financial services" does not appear in the abstract.** **[S2]** The WSU release (2024-07-30) gives "expensive electronics or medical devices" as examples, more than 1,000 US adults and eight product categories. The study measures whether people would buy a product after reading a marketing description. It does not measure in-app labels or use of a feature. Rules 14 and 24 extrapolate from it. |
| 4 | Pew 2025: 50% / 10% / 38%; 37% in 2021; n = 5,023; 76% say it is important to tell AI-made content apart [F1] | **Confirmed [S2]**, partly unverifiable | **[S2]** The figures match the sibling run's summary of Pew's 2025-09-17 report. **Unverifiable in this pass:** "53% not confident" and "more open to AI for heavy data analysis". The 76% item asks about telling whether "pictures, videos and text" were made by AI or by people. That is about the source of content, not about labels on features. |
| 5 | Firefox 148 "Block AI enhancements": off by default, asks for confirmation, blocks current and future features, hides prompts, other features managed separately, persists across updates [C1b] | **Confirmed with additions [P]** | Firefox's own en-US strings (`mozilla-firefox/firefox` main, `browser/locales/en-US/browser/preferences/preferences.ftl`, fetched 2026-12-15) say: "Blocking means you won’t see new or current AI enhancements in Firefox, or pop-ups about them." The switch opens a confirmation dialog, "Block AI enhancements?". Each feature has three states: **Available / Enabled / Blocked**. Blocked reads: "You won’t see and can’t use the feature. For on-device AI, any models already downloaded are removed." Also: "Blocking also affects extensions that use AI provided by Firefox." Translations **are** on the list of things blocked and can then be unblocked one by one. "Traditional machine learning features, like search suggestions and recommendations" are controlled elsewhere. **Correction:** each feature starts as "Available", meaning it is visible and usable. Firefox shows features by default and offers an off switch; it is not opt-in. The version and date (148, 2026-02-24) are [S2] only. "Persists across updates" is **unverifiable**. The strings are the current main-branch wording, which may differ from what 148 shipped. |
| 6 | Mozilla's CEO said about 1% used the switch and 3% turned off some features (TNW 2026-06-12) [C1c] | **Unverifiable** | I found no second source and could not search. Keep the "single report" label. Rule 21 and section 3 lean on this number. |
| 7 | Jake Archibald: "We've been calling it the AI kill switch internally" [C1a] | **Unverifiable (quote)** | **[S2]** The quote found from his December 2025 Mastodon post is that the switch "will absolutely remove all that stuff, and never show it in future". The quote in the file was not found. Use the verified one. |
| 8 | Zed added `disable_ai`, offered at onboarding (July 2025) [B4] | **Setting confirmed [P]**; date and onboarding unverifiable | Zed's `assets/settings/default.json` (main): "// Whether to disable all AI features in Zed." `"disable_ai": false`. The July 2025 date and the onboarding switch are still (S). |
| 9 | GitHub: the most-upvoted 2025 discussion asked to block Copilot issues and PRs; GitHub "added repository-level controls over who can open pull requests in February 2026 and over issues in June 2026" [E6] | **Corrected** | **[P]** WebFetch of discussion #159749: "Allow us to block Copilot-generated issues (and PRs) from our own repositories", by mcclure, created 2025-05-19 (Socket dates it 2025-05-20), 1,781 upvotes, still marked **"Unanswered"**. **[S2]** On 2026-02-03 The Register reported that GitHub "ponders" a kill switch for pull requests. That was a proposal, not a shipped control. The date PR controls shipped is unverified; the VSM headline of 2026-06-30 only implies they existed by June. These are general contribution controls aimed at low-quality AI contributions, not a Copilot block. **Missed:** a community member quoted GitHub (2025-06-02) as saying the Copilot logic on the new-issue page "is no longer there due to the concerns [GitHub] heard from open source maintainers". That was a partial rollback within two weeks. |
| 10 | ACCC sued Microsoft on 2025-10-27: 2.7 million subscribers, Personal A$109 to A$159 (+45%), cheaper Classic plan not disclosed; "no ruling found" [E8] | **Confirmed [S2]; later development missed** | The conduct dates from 2024-10-31. Family rose from A$139 to A$179 (+29%). The Classic plan appeared only in the cancellation flow. **Missed:** Microsoft apologised on 2025-11-06 and refunded the price difference to subscribers who switched to Classic by 2025-12-31. The case continued. **Counter-evidence:** Microsoft reported consumer Microsoft 365 revenue up 26% in FY26 Q3, driven by revenue per user. The bundling paid off despite the backlash, so the case against it is ethics and regulation, not market punishment. |
| 11 | iOS 18.3 switched Apple Intelligence on automatically; 18.3.1 re-enabled it for some [E10] | **Confirmed [S2]**; the re-enable report is single-source | iOS 18.3, iPadOS 18.3 and macOS 15.3 turn Apple Intelligence on during setup for new users and for people upgrading. Heise's report that 18.3.1 and 15.3.1 re-enabled it is still single-source. |
| 12 | Apple notification summaries: false BBC alert, paused in iOS 18.3, italics and a beta label; RSF said this "doesn't fix the problem at all"; back in iOS 26 beta 4, opt-in per category, labelled "Summarized by Apple Intelligence" [E2] | **Facts confirmed [S2]; quotes unverifiable** | The false Mangione summary appeared on 2024-12-13. On 2025-01-16 the iOS 18.3 beta disabled summaries for News & Entertainment, set the rest in italics and added a beta warning. RSF called for the feature to be removed. The RSF quote and the iOS 26 label text were **not verified**. |
| 13 | Notion moved AI into the Business plan from 2025-05-13; Fast Company reported a backlash [E9] | **Facts confirmed [S2]; backlash weak** | Notion AI is no longer sold as an add-on to new Free or Plus users and is bundled into Business and Enterprise. Price changes for existing customers apply from 2025-08-13. The sibling run found mostly blog commentary and no measured backlash. Downgrade E9 to weak evidence. |
| 14 | Windows "agentic OS" post; March 2026 cut in Copilot entry points; Notepad's Copilot menu renamed "Writing tools" [E7] | **Confirmed [S2]** | The post was made on 2025-11-10 and replies were disabled. Windows Latest counted 487 replies with none positive; Windows Central said most were negative. Microsoft's words: "we are reducing unnecessary Copilot entry points, starting with apps like Snipping Tool, Photos, Widgets and Notepad". Notepad's pen-icon "writing tools" is in **Insider** builds (gHacks 2026-04-10). Snipping Tool's Copilot was removed. Missed detail: Notepad's Rewrite uses AI credits (15 a month free, 60 with Microsoft 365), so price is tied in even after the rename. |
| 15 | Recall: on by default, made opt-in on 2024-06-07, pulled to Insiders; Brad Smith: "It's a great lesson" [E4] | **Facts confirmed [S2]; quote unverifiable** | Announced 2024-05-20. On 2024-06-07 it became opt-in with Windows Hello and an encrypted index. The 2024-06-18 launch moved to Insiders. The Brad Smith quote was not verified. Missed later fate [R]: Recall shipped as opt-in on Copilot+ PCs in 2025, and Signal turned on screen security by default to keep its windows out of Recall. One vendor's local AI made another app defend its users. |
| 16 | Firefox 141's "Inference" process spiked CPU; Bugzilla 1982278 [E12] | **Confirmed [S2]** | Users reported 0.05% to 130% CPU, tied to Smart Tab Grouping. A Mozilla spokesperson said the rollout was "reversed" and pointed to the `browser.ml.enable` pref. A developer later could not reproduce the bug. "Press attribution was later corrected" is **unverifiable**. |
| 17 | DuckDuckGo poll: about 90% "No AI" of 175,354 votes; open and self-selected; "the no-AI page still serves a minority of its traffic" [C2d, §3] | **Poll confirmed [S2]; traffic-share claim unsourced** | A DuckDuckGo representative confirmed the poll was open on the web with no way to tell DuckDuckGo users from other voters. A parallel X poll gave 85% of about 110,000 (one report). `noai.` and `yesai.` subdomains exist. The §3 claim about traffic share has **no source**: remove it or source it. |
| 18 | Procreate (2024-08-19): "No generative AI"; machine learning still has merit [D1] | **Confirmed [S2]** | CEO James Cuda: "we're not going to be introducing any generative AI into our products". Coverage notes the pledge covers only generative AI. |
| 19 | Vivaldi's CEO (2025-08) said it will "not add an LLM to add a chatbot, a summarization solution or a suggestion engine to fill up forms for you, until more rigorous ways to do those things are available" [D3] | **Corrected (attribution)** | **[S2]** The CEO's late-August 2025 post *reiterated* concerns that developer Julien Picalausa raised about a year earlier. **[R]** The quoted sentence most likely comes from Picalausa's earlier post, not the CEO's. Check on vivaldi.com before quoting. The machine-translation exception is confirmed [S2]. |
| 20 | Smart Reply wrote about 10% of mobile replies in Inbox [A5a] | **Confirmed [P]** | Kannan et al., KDD 2016, arXiv 1606.04870: "responsible for assisting with 10% of all mobile responses". |
| 21 | Optimising for acceptance can harm quality (Mozannar et al., AAAI 2024) [§3, rule 27] | **Confirmed [P]** | arXiv 2306.04930: "using suggestion acceptance as a reward signal for guiding the display of suggestions can lead to suggestions of reduced quality, indicating an unexpected pitfall". It was a retrospective study on data from 535 programmers. |
| 22 | JetBrains full-line completion: ~100M local model, one line; "a 100 M GPT-2-style model in the first release and a LLaMA-like one later" [A8] | **Corrected [P]** | Semenkin et al., ICSE 2025, arXiv 2405.08704 v3: "INT4-quantized LLaMA-like models with 100M parameters were used", run with llama.cpp for all languages. GPT-2-like models were only *compared* in mid-2023; the paper does not say a GPT-2 model shipped. **Omitted by the file:** the feature is "bundled into all JetBrains IDEs ... where it is enabled by default for various programming languages". In A/B tests it produced "1.3 times more Python code in the IDE being produced by code completion". On Tab: "Since this provokes usage conflicts, we implemented an option to change this shortcut", plus a "computation delay, so the developer does not accept a sudden code suggestion with the TAB keystroke while intending to increase indentation". Filters drop incorrect code ("Only 1% of valuable suggestions are lost"), secrets and profanity. On scope, the single-line limit "makes the feature controllable, meaning the relevance of the suggested line can be easily assessed by a developer". |
| 23 | Repository references (types.ts:1176, Transactions.tsx:3 and :340, BRAINSTORM.md:178, SPEC.md:1398, PROGRAMME-v3.md:592, ULTRANOTE-1.0.md §5) | **Confirmed [P], with one omission** | Every line says what the file says; "no idle CPU" is at `ULTRANOTE-1.0.md:202`. **Selective quote:** in full, `PROGRAMME-v3.md:592` says local AI was "Killed unanimously" because it "Contradicts "less AI-made", conflicts with the CSP, adds model weight. 35% of consumers reject AI on their devices (Circana)". The CSP conflict and the Circana figure bear on rules 1, 6 and 25 and should be stated next to the "no AI identity" half. |
| 24 | Smart Compose "Do you want to meet him?"; gendered pronouns removed before the May 2018 launch; under 1% of suggestions affected [A5b] | **Unverifiable in this pass** | [R] This matches the Reuters/NPR reporting of 2018-11-27 (found in January 2018; "fewer than 1 percent" of suggestions). The claim is kept. |
| 25 | Dell's Kevin Terwilliger: "I think AI probably confuses [people] more than it helps them" [D4] | **Unverifiable** | [R] The sentence appears to continue ("...helps them understand a specific outcome"). That does not change the point; check before quoting. |
| 26 | Chrome silently downloaded a ~4 GB Gemini Nano model [E11] | **Confirmed [S2]** | The sibling trust-privacy file says the same: `weights.bin` in `OptGuideOnDeviceModel`, re-downloaded after deletion, and removed by Chrome when disk space is low. |

### F2. Corrections to make in the body

1. **A8 and rule 16.** JetBrains' local model, the file's own best example, was **bundled and on by default**, and people
   accepted it. The consent backlash tracks *scope, cost and data use*, not defaults as such. A narrow, small, free, local
   feature that is on by default was tolerated. Add this nuance to section 0 point 2 and to P11. Also cite the paper's Tab
   and indentation finding as direct evidence for the editor rule (line start, empty list item).
2. **C1 and rule 5.** Quote Firefox's primary strings. Add that blocking **deletes downloaded on-device models**, which is
   direct precedent for rule 7, and that each feature starts as "Available", not opt-in.
3. **E6.** February 2026 was a GitHub *proposal*. The original discussion is still "Unanswered". Add the June 2025 removal
   of the Copilot prompt from the new-issue page.
4. **E8.** Add Microsoft's 2025-11-06 apology and refund offer, and note that bundling grew revenue.
5. **F4 and rule 14.** Drop "financial services" from the Cicek summary unless the paper body names it. Present the
   finance exclusion as an error-cost and automation-bias decision, not a label-trust finding.
6. **D3.** Attribute the "until more rigorous ways" sentence correctly, probably to Julien Picalausa's earlier post.
7. **§3 table.** Remove or source "the no-AI page still serves a minority of its traffic".
8. **C1a.** Replace the unverified Archibald quote with the verified one.
9. **E9.** Mark Notion as weak evidence of backlash.

### F3. Rules that are weakly supported or may not survive real users

- **Rule 14 (no generative AI in Taxes or Investments, categories only in Money).** The cited study is about buying
  products described as "AI", and its high-risk examples are electronics and medical devices. Keep the rule but ground it
  in error cost. Better evidence: the Washington Post test of TurboTax's and H&R Block's assistants (Geoffrey A. Fowler,
  March 2024). It found them unhelpful or wrong about half the time, and H&R Block's said wash-sale rules apply to crypto
  [S2].
- **Rule 16 (prose continuation ships off even after the model is downloaded).** It conflicts with the file's own
  examples: Smart Compose and JetBrains' completion shipped on by default and were accepted. Someone who downloaded 1–3 GB
  has already opted in. Hiding the feature under More options is likely to read as broken. Better: per-surface checkboxes
  in the setup dialog, with prose unchecked.
- **Rule 27 (release gate on "kept after 60 s" and "undone within 60 s").** The thresholds are invented. Ziegler et al.
  (MAPS 2022, arXiv 2205.06537, [P]) found that "the rate with which shown suggestions are accepted, rather than more
  specific metrics regarding the persistence of completions in the code over time, drives developers' perception of
  productivity". METR shows perception is not outcome. Neither paper supports 60-second retention as a quality gate.
  Gate on offline ground-truth evaluation (exact-match or execution checks) and timed tasks, and use retention and undo
  as secondary signals.
- **Rule 24 (never "AI", "assistant" or "intelligence" in UI labels).** The supporting study is about marketing copy, and
  Pew shows people want to know. EU AI Act Article 50 (below) may require disclosure or machine-readable marking for some
  generated content. Keep "name the job", allow a short provenance marker, and get a legal check.
- **Rule 1 (download dialog stating size, folder and memory).** The rule is sound for 1–3 GB but stricter than respected
  precedent. Firefox downloads its small on-device models "if you use the feature", and JetBrains bundles its model.
  Justify the rule by the size of the download, not by "what respected apps do".
- **Rule 4 (one discovery hint after a failed deterministic attempt).** No evidence either way; it is a plausible design
  that needs a usability test. Read together with the 1% kill-switch figure and the "Settings row only" rule, expect very
  low discovery. Decide whether that is acceptable.
- **Rule 15 ("gendered pronouns about real people").** "About real people" cannot be tested, because the model cannot
  know who is real. Use Google's blanket ban on gendered pronouns in completions. Add **secrets and credentials** to the
  excluded categories, as JetBrains' filter does.
- **Rule 13 (no generated summaries containing numbers anywhere).** It is stricter than rule 10, which allows values that
  appear in the source. Make the two consistent, so that extractive summaries quoting source numbers verbatim are allowed
  or banned in both.
- **Rule 28 (would we ship it as a rule-based feature?).** It is a good heuristic but not a test. Pair it with the
  baseline-gap measurement in rule 26.

### F4. Important cases, studies and counter-evidence the file missed

| Importance | Item | Why it matters |
|---|---|---|
| **major** | **EU AI Act, Regulation (EU) 2024/1689, Article 50 (transparency)**, applicable from 2026-08-02 [R]. Art. 50(2) requires providers of systems that generate synthetic text to mark outputs as artificially generated in a machine-readable way. There is an exception where the system "performs an assistive function for standard editing" or does not substantially alter the input. Check the current status given the EU's late-2025 "digital omnibus" proposals. | It bears directly on rules 20, 21 and 24 (labels and provenance). A blanket ban on saying "AI" could collide with a legal duty for some outputs. |
| **major** | **JetBrains full-line completion was bundled and on by default** (arXiv 2405.08704, [P]). | It refines the file's central "consent, not capability" claim. Defaults were accepted when the feature was narrow, small, local and free. |
| **major** | **Ziegler et al., MAPS 2022** (arXiv 2205.06537, [P]): acceptance rate, not persistence, predicts perceived productivity. | It is counter-evidence to rule 27's choice of metric. |
| **major** | **Pew Research Center, 2025-07-22** [R, verify]: in browsing data from about 900 US adults (March 2025), people clicked a traditional result on about 8% of visits that showed an AI summary, against about 15% without one. Only about 1% clicked a link inside the summary. | This is the strongest behavioural reason for rule 13. Generated summaries reduce checking of sources **even when correct**, not only when wrong. |
| minor | Wikipedia's "Simple Article Summaries" trial (Cohere Aya, mobile) was paused on 2025-06-11 after editors objected, including "immediate and irreversible harm to our readers and to our reputation" [S2]. | It is a clean case of generated text placed in an authoritative slot, alongside E2 and E3. |
| minor | Microsoft's apology and refunds (2025-11-06), and consumer revenue up 26% (FY26 Q3) [S2]. | It completes E8 and shows that bundling was profitable, which is why regulators and not markets acted. |
| minor | Firefox's Blocked state deletes downloaded on-device models, and the block also covers extensions that use Firefox-provided AI [P]. | It is primary precedent for rule 7 and for future plug-in or scripting surfaces. |
| minor | Google AI Overviews kept growing after the May 2024 failures (Google reported more than 2 billion monthly users in 2025 [R]). | Usage did not reject generated answers in an authoritative slot. Rule 13 is a risk choice, not a response to demand. Say so. |
| minor | Apple Intelligence advertising: US class actions (March 2025), and the National Advertising Division (BBB National Programs) recommended that Apple stop or change its "available now" claims (April 2025) [R]. | It supports rule 25: promising AI before it works carries legal risk. |
| minor | Dropbox's "third-party AI" toggle, on by default (December 2023). Werner Vogels apologised after misreading it; Dropbox's CEO said the toggle did not send data [S2]. | The wording of a switch can cause backlash by itself. Supports rule 24's plain-disclosure clause. |
| minor | Thele v. Google (N.D. Cal. 5:25-cv-09704, filed 2025-11-11) alleges that Gmail smart features were switched on around 2025-10-10. Reports on its status conflict [S2]. | It completes A5d and C4 on defaults flipped for existing users. |
| minor | Cursor's support bot invented a "one device" policy (April 2025) [S2]. | Generated text speaking for the product in an authoritative channel, relevant to rule 13. |

### F5. Pages to fetch first when hosts open

1. TNW 2026-06-12, or a Mozilla primary source, for the 1% and 3% figures.
2. The Firefox 148 release notes, for the default state and persistence across updates.
3. Vivaldi's 2024 developer post and its 2025-08 CEO post.
4. The WSU release or the Cicek paper's body, for "financial services".
5. Pew, 2025-07-22, on AI summaries and clicks.
6. The EU AI Act, Article 50, and the omnibus status.
7. The Register, 2026-02-03, and VSM, 2026-06-30, on GitHub's controls.
8. RSF's January 2025 statement.
9. Zed's July 2025 blog post (onboarding).
10. The Smart Compose reporting by Reuters and NPR, 2018-11-27.

---

## Gap-fill

Date: 2026-12-15. This section was added after the fact-check. It researches the four **major** gaps listed in F4 and
says plainly what they change. Nothing above this heading was edited. **Where this section and the body disagree, this
section wins.**

**Labels.** The body's labels ([co], [press], [study], [users], [repo], (S), (unverified)) keep their meanings. This
section adds three more:

- **(F)**: I read the full text in this pass, either as a PDF from arxiv.org or as JSON records from the Hacker News
  Algolia API.
- **(R)**: recalled or second-hand, because the primary page could not be fetched. Treat it as unverified until
  someone checks it.
- **(sib)**: taken from `critic/trust-privacy-resources.md` §6.1, which keeps its own labels ({X} is primary text seen
  through excerpts; {N} is press or a law firm).

### G0. Method and limits

**No web searches were run.** The shared search budget was already used up when this pass started.

**Hosts refused or not found from this container.** I stopped probing after the proxy refused these:

- pewresearch.org
- eur-lex.europa.eu
- artificialintelligenceact.eu
- ai-act-service-desk.ec.europa.eu
- jetbrains.com
- blog.jetbrains.com

**Sources read in full (F):**

- arXiv 2205.06537 (Ziegler et al.).
- arXiv 2405.08704v3 (JetBrains).
- arXiv 2609.09604 (watermarking and Article 50).
- Hacker News records for the Pew page, the JetBrains completion threads and AI Act posts, through the Algolia API.
- The Hugging Face card of a public AI Act corpus built from EUR-Lex.

**What this leaves unverified.**

- **The Pew figures and the wording of Article 50 are (R).**
- The Pew URL and date are confirmed by three HN submissions.
- The date Article 50 started to apply is confirmed by two independent documents (F).
- Items 5 and 6 of F5 still need doing.

### G1. EU AI Act Article 50: status on 2026-12-15

**What it requires (R unless marked).** I could not fetch the regulation's text, so these are paraphrases, not
quotations.

- **50(1).** Providers must design systems that interact directly with people so that people are told they are dealing
  with an AI system, unless that is obvious.
- **50(2).** Providers of systems that generate synthetic audio, image, video or **text** must make sure the outputs
  are marked in a machine-readable format and can be detected as artificially generated. This includes
  general-purpose systems.
  - The duty does not apply where the system performs an assistive function for standard editing.
  - It also does not apply where the system does not substantially alter the input data or its meaning.
  - Recital 133 (sib {X}): the marking obligation "should not cover AI systems performing primarily an assistive
    function for standard editing".
  - The Commission's final guidelines, C(2026) 5054 of 2026-07-20, list examples of standard editing (sib {X}):
    "Grammar correction and spellchecking, linguistic and minor stylistic polishing that do not change the substance,
    meaning, style or messaging of text, AI-generated translations of text".
- **50(4).** Deployers who publish generated text to inform the public on matters of public interest must disclose it.
  The exception is text that a human reviewed and that someone holds editorial responsibility for. Our users would be
  the deployers here, so our only job is to make disclosure easy.
- **50(5).** The information must be clear and distinguishable. It must be given at the first interaction or exposure
  at the latest, and it must meet accessibility requirements.

**Scope traps (R; my reading, to be confirmed by counsel).**

- The personal, non-professional exemption in Art. 2(10) covers deployers, not providers.
- The open-source carve-out in Art. 2(12) does not lift Article 50.
- A vendor that ships a local model inside its app, and puts the feature that generates text on the EU market, is most
  likely the provider of that AI system. That holds even when the weights are someone else's open model.
- Fines under Art. 99(4) reach €15 million or 3% of worldwide turnover.
- **Running locally and offline is not an exemption.**

**When it applies.** Article 50 has applied since **2026-08-02** (Art. 113). Three sources corroborate the date:

- (F) The abstract of arXiv 2609.09604 (v1, 2026-09-09): "On August 2, 2026, the obligations of Article 50 of the EU
  AI Act took effect".
- (F) The card of a public AI Act corpus on Hugging Face uses `2026-08-02` as the default application date. The corpus
  is built from the EUR-Lex consolidated text, CELEX `02024R1689-20240712`, "as fetched from EUR-Lex at build time
  (July 2026)". My inference: no amending act had been consolidated by July 2026.
- (sib) The sibling file gives the same date.

**The digital omnibus.**

- **The proposal.** COM(2025) 836, dated 2025-11-19 (R).
  - The Commission's "Digital Omnibus Regulation Proposal" page reached HN on 2025-11-20. EDRi and noyb criticism dated
    2025-11-19 appeared at the same time (F, titles only).
  - As I recall, the proposal gave generative systems **already on the market before 2026-08-02** until 2027-02-02 to
    meet 50(2) (R).
- **The agreement.** The sibling file reports a provisional agreement of 2026-05-07 that moves the date to
  **2026-12-02** (sib {N}).
- **Publication.** Whether the omnibus has been published in the Official Journal is **unconfirmed**.
- **None of this matters for this app.** Both grace periods cover only systems placed on the market before 2026-08-02.
  An AI feature launched after 1.0 must comply from its first day.

**The Code of Practice (sib).**

- The Code of Practice on transparency of AI-generated content was finalised on 2026-06-10.
- On 2026-07-08 the Commission found it adequate for 50(2), (4) and (5).
- It recommends three things:
  - machine-readable metadata combined with an imperceptible watermark;
  - a detection tool that the provider keeps available;
  - common EU icons.

**What happened after 2026-08-02.** This is new, and it is relevant to what people dislike.

**A preprint on the first watermarks (F; preprint, not peer reviewed).** Nemecek, Chaudhary and Ayday (Case Western
Reserve University), arXiv 2609.09604, v1, 2026-09-09, cs.CY.

- **The rollout it reports:** "Days later, Anthropic disclosed that every Claude model released after that date embeds
  a watermark based on SynthID-Text in all generated text, enabled by default with no user opt-out".
- **The user objections it records:**
  - that the watermark "degrades quality, particularly for code";
  - that "it secretly encodes identifying information";
  - "in mutual contradiction, that it is easily removable and inescapable".
- **What the authors measured:** they tested the open-source SynthID-Text on two open-weight models.
  - On prose, "the measured effect of the watermark does not exceed that of changing the sampling seed".
  - On code, "the cost is three points of correctness on one model and below measurement on the other".
- **Their thesis:** "this unverifiability, rather than watermarking itself, is the substantive governance failure".
- **Signatories:** the body of the paper says "approximately 190 organizations" had signed the Code.
- **Unverified:** I have **not** checked the vendor's disclosure or the press reports the preprint cites.

**Later headlines (users and press; titles only, unverified).**

- On 2026-10-05 HN carried "OpenAI TextGrain Watermarks ChatGPT Text Under EU AI Act" (Unite.AI).
- On 2026-10-06 it carried "OpenAI is adding text watermarking in ChatGPT and Codex" (The Verge).
- On 2026-12-06 a Show HN offered "EU AI Act Article 50(2) marking checks, run locally in the browser". This suggests
  that outside parties already check whether marking is present.

**Reading.** Large providers met 50(2) with statistical watermarks that were **on by default and could not be turned
off**. The watermark then became a grievance of its own: invisible, impossible for users to check, and with no
opt-out. It is the consent pattern of section 2.E again, this time driven by compliance.

**What Article 50 means for each element of the sketch.** This is my reading and refines the sibling's table. Counsel
must confirm it.

| Element | 50(1) disclosure | 50(2) marking | Design response |
|---|---|---|---|
| Grounded completions: `[[` page links, @ people, dates, list items that follow the page's own pattern | Not a conversation. Obvious from context once the setup dialog has said what the model does | Probably outside. The output is a choice among the user's own objects, or a parse, so it does not substantially alter the input | Provenance only (rule 21) |
| Free prose continuation | Same as above | **Likely in scope**: it generates new text | Mark every accepted span (rule 21). Off by default (rule 16) |
| Rewrite of a selection: spelling, grammar, minor polish | Same | **Exempt** as standard editing | Provenance only |
| Rewrite of a selection that changes meaning, tone or length | Same | **Likely in scope** | Mark |
| Plain-language filter; formula from a description | Same | Probably outside. The output is a program the engine runs, not published text | Provenance only |
| Suggested field values and categories | Same | Probably minimal. The output is a choice among existing options | Provenance only |
| Change set that creates pages, rows and text | **Arguable.** It behaves like an agent, and the guidelines have a section on agents under 50(1) that I could not read (sib) | Generated prose: **likely**. Structure (schema, empty pages, titles taken from the user's own words): probably not | A plain disclosure in the change-set preview. Mark the generated prose |
| Any generated summary, if one ever ships | Same | **Likely** | Mark it. See the new rule 13 |

**The mechanism: provenance metadata, not a hidden watermark.**

- Rule 21's provenance on writes is the natural machine-readable marking. Each block or span records:
  - its origin;
  - the model id;
  - its state: accepted, then edited.
- To count as marking, the record has to **survive leaving the app**:
  - native export;
  - HTML export, as a `data-` attribute;
  - Markdown export, as an HTML comment or front matter;
  - the HTML flavour of the clipboard.
- The user must be able to see it, through a "Show text written by the model" view.
- **Why not a watermark.**
  - A statistical watermark from a 1–2B model is unreliable on short spans (sib).
  - The preprint shows that outsiders cannot check watermark claims, and that watermarks attract backlash.
- **No hidden watermark without a separate, published decision.** If counsel says metadata is not enough, Settings
  says so in one plain sentence and people can see what is marked.
- **Open for counsel:** does metadata alone count as "detectable" for a local app? What detection tool does a small
  vendor owe?

### G2. JetBrains full-line completion: bundled and on by default

**The paper (F).** Semenkin et al., "Full Line Code Completion: Bringing AI to Desktop", arXiv 2405.08704v3
(2025-01-08), by JetBrains and JetBrains Research. The fact-check (F1 row 22) gives the venue as ICSE 2025 [P].

**On by default, bundled and local.**

- The feature is "bundled into all JetBrains IDEs: IntelliJ IDEA [21], PyCharm Pro [22], WebStorm [23], and others,
  where it is enabled by default for various programming languages".
- It has covered Python since 2023.3 and other languages since 2024.1 and 2024.2, "now serving millions of users".
- "It works fully locally".

**A small model.** INT4-quantized, LLaMA-like models with 100M parameters. Quantisation shrank the model "from almost
400 MB to slightly more than 100 MB".

**The stated goal.** "Do not disturb the developer with incorrect or unnecessary code suggestions."

**A validity filter.** Suggestions pass through filters in this order:

1. Safety: removes dangerous code, "secrets (emails, access keys, etc. [60])" and profanity.
2. Low-scored suggestions.
3. Incorrect code: unresolved references, type mismatches and the like.

"Suggestions with undefined correctness status are not shown to the user." The authors judge the cost negligible:
"Only 1% of valuable suggestions are lost".

**The Tab key.**

- The feature "reserves the TAB hotkey for accepting code completion by default (see Figure 1). Since this provokes
  usage conflicts, we implemented an option to change this shortcut."
- It also has a "computation delay, so the developer does not accept a sudden code suggestion with the TAB keystroke
  while intending to increase indentation".

**Metrics.**

- **Ratio of completed code.** This is "our main, golden star metric". For Python it rose 1.3 times, from 17% to 22%.
- **Acceptance rate.**
  - About 38% for this feature, against about 27% for standard completion. The authors add that "no conclusions can be
    made from this comparison due to significantly different lengths of suggestions".
  - The paper cites Ziegler [62] for acceptance tracking perceived quality.
  - It warns that acceptance rate "does not account for suggestion length or performance".
- **Persistence.** It is tracked as cancellation actions, "including Ctrl/Cmd+Z shortcuts, and various text deletion
  events". Finding: "We did not observe any statistically significant data that would show that users cancel
  completion selections or delete text more frequently when they are provided with FLCC."
- **Time to show.** 150 ms on average.

**How they decide.**

- First, a fixed offline pipeline: fixed repositories, files and caret positions, scored by "Matched ratio" and
  "Perfect lines".
- Then A/B tests on "anonymous logs" from Early Access Program users. The team pays "a lot more attention to online
  evaluation".
- The authors list bias from relying on EAP users as a threat to validity.

**How users received it.** These are Hacker News comments read through the Algolia API (users; F). They are
individual views, not a sample.

**Positive:**

- chuckadams, 2024-04-17: "this one works wonderfully out of the box".
- mike_hearn, 2024-04-18: "It won't show up unless it's more confident, which works better."
- A comment of 2024-06-07 in another thread: "It does not get in the way and usually gives me exactly what I want."
- A comment of 2024-04-25: "Completions show up faster, don't try to overpredict", and it "doesn't cost anything
  extra".
- microflash, 2025-07-23: "a lot more thoughtful and reliable".

**Negative:**

- motrm, 2024-04-17: "I wanted to like this but turned it off as I found it too distracting."
- rpigab: "I'd love to be able to summon this on-demand".
- orf, 2024-04-17: "If you press tab at the wrong time you complete something utterly wrong."
- atombender, 2025-12-22: "incomprehensibly bad, at least for Go".

**No organised backlash found.**

- The launch thread of 2024-04-17 (story 40063252) had 15 comments and no protest.
- Compare the thread of 2023-12-19, "JetBrains forces AI freemium plugin that cannot be completely removed into IDEs"
  (E5).
- HN is a skewed sample, and a lack of complaints on one forum is weak evidence.

**What this changes.** The fact-check was right: the body's thesis that the anger was about consent (§0 point 2, §2.E,
P11) is **incomplete**.

Two respected products shipped AI **on by default** without a backlash: JetBrains full-line completion (bundled, on by
default, local and free) and Gmail Smart Compose (A5). They shared five features:

1. Narrow output that can be checked at a glance.
2. No extra price and no account.
3. Small and local, or with a cost nobody notices.
4. A validity filter that shows nothing when unsure.
5. One key to dismiss, plus a setting to turn it off or remap it.

Each case of anger fails on at least one of these:

- price (E8, E9);
- size (E11);
- could not be removed (E5);
- an authoritative slot (E2, E3);
- a persona or a chat surface (E1, E7).

**Revised thesis: the anger was about consent where the scope or the cost was large. Narrow, validated, free and local
help was tolerated even when it was on by default.**

For us, the download is 1–3 GB, which fails point 3. Rule 1 (an explicit download) therefore **stands**. It is now
justified by size rather than by precedent. Once the model is downloaded, grounded and validated completions can be on
by default, surface by surface (the new rule 16).

### G3. Ziegler et al., MAPS 2022: what acceptance rate does and does not measure

**The paper (F).** Ziegler, Kalliamvakou, Simister, Sittampalam, Li, Rice, Rifkin and Aftandilian (GitHub),
"Productivity Assessment of Neural Code Completion". MAPS '22, an ACM SIGPLAN workshop, 2022-06-13. DOI
10.1145/3520312.3534864; arXiv 2205.06537v1 (2022-05-13).

**Method.**

- A survey was emailed to 17,420 users of the Copilot technical preview.
- 2,047 responses (2022-02-10 to 2022-03-06) were matched to the respondents' usage logs.
- The introduction says "We analyze 2,631 survey responses", which does not match the method section. The paper does
  not explain the difference.
- The survey was based on the SPACE framework.
- Persistence meant code still unchanged, or mostly unchanged, 30, 120, 300 and 600 seconds after acceptance.

**Findings (F; quoted).**

- "We find that acceptance rate of shown suggestions is a better predictor of perceived productivity than the
  alternative measures."
- "Of all usage measurements, acceptance rate correlates best with aggregate productivity (𝜌 = 0.24, 𝑃 < 0.0001)."
- "All persistence measures were less well correlated than acceptance rate." Shorter windows did better than longer
  ones. The authors explain that shorter windows sit closer to acceptance rate.
- The authors' explanation of the result: "A suggestion that serves as a useful template to tinker with may be as good
  or better than a perfectly correct (but obvious) line of code that only saves the user a few keystrokes."
- Copilot's overall acceptance rate in the study was 27%.

**The authors' own limits (F; quoted).**

- "User-perceived productivity is also not necessarily actual productivity".
- The correlation is 0.24, so "there is a considerable amount of unexplained variance remaining".
- On gaming the metric: "cutting code suggestions into half and suggesting both parts consecutively" would raise
  acceptance rate "without substantially increasing, and maybe even while decreasing, user benefit". Hence: "We can
  thus not recommend acceptance rate as singular and ultimate criterion of quality".
- On the Tab key: "a developer with a faulty tab-key that accidentally accepts 80% of suggestions without user
  intention will probably not be extra productive because of it".

**Read together with METR (F3 in the body) and JetBrains (G2).**

- Acceptance rate measures **how useful the feature feels**. That matters for trust, because "shoved down our throats"
  is a feeling.
- It does not measure correctness or outcome. METR shows that how fast people feel and how fast they actually are can
  point in opposite directions.
- JetBrains, which had telemetry, used three measures:
  - an outcome-like headline metric (the ratio of completed code);
  - acceptance as a secondary signal;
  - cancellations as a guardrail.
- **None of the three sources supports the body's fixed 60-second retention gate.** In Ziegler's data, short windows
  correlated best only because they behave most like acceptance rate.

**A constraint the papers do not have [repo].**

- `docs/SPEC.md:2034` says: "**No telemetry.** EMP sends no telemetry, ever."
- `docs/BRAINSTORM.md:427` lists among the things deliberately not done: "Telemetry of any kind, including "anonymous"
  stats."
- So the method JetBrains relied on most, A/B tests on anonymous logs, is not available to us.
- Gates must come from offline ground truth and from dogfooding. Counters on users' devices stay on the device and are
  shown only to that user.

### G4. Pew Research Center, 2025-07-22: summaries displace checking

**The study (F).**

- Title: "Google users are less likely to click on links when an AI summary appears in the results".
- A Pew Research Center short read, 2025-07-22:
  https://www.pewresearch.org/short-reads/2025/07/22/google-users-are-less-likely-to-click-on-links-when-an-ai-summary-appears-in-the-results/
- Three HN submissions link to it and confirm the URL and date:
  - 44647325, 2025-07-22: "AI summaries reduce user link clicks on Google search: Pew";
  - 44655655, 2025-07-23;
  - 44780511, 2025-08-03.
- The page itself was refused.

**Figures (R; check them before quoting outside this file).**

- Data: the browsing records of about 900 US adults who agreed to share them, for March 2025.
- **Clicks on ordinary results.** Where Google showed an AI summary, users clicked a traditional result on about
  **8%** of visits. Where it showed none, they did so on about **15%**.
- **Clicks inside the summary.** A link inside the summary was clicked on about **1%** of visits.
- **Ending the session.** Users ended their browsing session after a page with a summary about 26% of the time,
  against 16% without one.
- **How often summaries appeared.** About 18% of searches in that month produced a summary.
- **Google's response.** Google was reported to dispute the method (unverified).
- **HN reaction.** None of the comments I read quote the figures. One user summed it up (roywiggins, 2025-08-06):
  "Nobody clicks through, to a first approximation." (users)

**What it shows, and what it does not.**

- It is observational data about web search, not about notes or money. It cannot tell whether people were satisfied
  or misled.
- **It still shows two things that matter here:**
  - A generated summary placed **above** the sources roughly halves the rate at which people open a source.
  - People almost never use the links inside the summary. **Citing sources does not make a summary safe in practice.**
- This holds **even when the summary is correct**.
- It matches the over-reliance findings in `critic/hci-research.md`: Lee et al., CHI 2025, found that more confidence
  in AI goes with less critical thinking (β = −0.69), and that file's advice to "design for cheap verification".
- **Counter-evidence stays on record** (the minor row in F4): Google reported more than 2 billion monthly users of AI
  Overviews in 2025 (R). **Rule 13 is a choice about risk, not a reading of demand.**

**What it changes.** Rule 13 has the wrong shape. The risk is not only wrong numbers: any generated answer placed where
the user would otherwise look at their own data replaces that look. The new rule 13 below is both wider and more
precise:

- **Wider:** it covers every authoritative slot, whether or not the summary contains numbers.
- **More precise:**
  - Verbatim extracts are allowed.
  - Summaries on request are allowed as marked drafts.
  - Numbers appear only as verbatim quotes linked to their source.

This also removes the conflict with rule 10 that the fact-check flagged (F3).

### G5. Changes to the rules (section 6) and the patterns

**Summary.**

- **Replaced:** rules 13, 16, 24 and 27.
- **Amended:** rules 15, 17, 20 and 21, and pattern P21.
- **Added:** rules 29 and 30.
- **Rule 1:** the text is unchanged; the justification is new.
- **All other rules stand.**
- **The thesis** in §0 point 2, §2.E and P11 is amended as described in G2.

| Rule | Change | Why |
|---|---|---|
| §0 point 2, §2.E, P11 (the thesis) | **Amended** to "consent where the scope or the cost was large" | JetBrains and Smart Compose were on by default without a backlash (G2) |
| 1 (download dialog) | **Text unchanged; new justification:** the 1–3 GB size | JetBrains bundles a 100 MB model; precedent alone would not require a dialog (G2; F3) |
| 13 (no generated answers or numeric summaries) | **Replaced** | Pew: 8% against 15%, and 1% (G4); consistency with rule 10 (F3) |
| 15 (excluded categories) | **Amended.** Add secrets and credentials (emails, access keys, tokens, passwords). Ban gendered pronouns in completions outright, instead of only "about real people" | JetBrains' safety filter (G2); F3 |
| 16 (prose continuation off) | **Replaced** | G2; F3 |
| 17 (Tab accepts) | **Amended.** The accept key can be remapped. A newly shown suggestion cannot be accepted until a short delay has passed. Tab never accepts at line start or in list items | JetBrains' Tab conflict and computation delay (G2); Ziegler's "faulty tab-key" (G3) |
| 20 (suggestions look different and are not stored until accepted) | **Amended.** Once accepted, the text carries rule 21's marking | Art. 50(2) (G1) |
| 21 (provenance on writes) | **Strengthened** into the Art. 50(2) marking mechanism | G1 |
| 24 (no "AI" in labels) | **Replaced.** Name the job. Disclose plainly at setup, and at the point of use for generated prose and change sets | Art. 50(1) and (5) (G1); Pew's 76% (body, F1); F3 |
| 27 (60-second gate) | **Replaced** by a three-tier gate that needs no telemetry | Ziegler, METR, JetBrains, and the SPEC's ban on telemetry (G3) |
| P21 ("measure trust, not usage") | **Amended.** Measure correctness offline first, how useful it feels second, and regret as a guardrail | G3 |
| §3 counter-evidence table | **Row added:** "High acceptance means it works." Acceptance predicts only *perceived* productivity (ρ = 0.24), and it can be gamed | G3 |
| 29 (new) | **Added:** design for Article 50 | G1 |
| 30 (new) | **Added:** a validity check before anything is shown | JetBrains (G2); rule 12 generalised |

**The new text of every replaced, amended and added rule.**

**Rule 13 (replaced).** No generated summary or answer appears by default in an authoritative slot. Authoritative
slots are search results, Home, Money, Taxes, Investments, backlinks and notifications. This holds whether or not the
summary contains numbers.

- **Allowed by default:** verbatim extracts, meaning snippets with the match highlighted and a jump link, as today.
- **Allowed on request:** a summary of a page or a selection, delivered as a **draft that the user inserts**. The
  draft is marked under rule 21.
- **Numbers:** any number in generated text must be a verbatim quote from the source, linked to the row or cell it
  came from. Computed figures come from the engine, never from the model.
- **Database fields:** generated text is never written into a field as a fact.
- **Test:** string and DOM checks that no generated text appears in those slots with AI on, and that every run of
  digits in a generated draft matches a span in the source.
- **Evidence:** Pew, 2025-07-22 (G4); E2 and E3; Lee et al. (hci-research).

**Rule 15 (amended).** Add two items to the excluded output categories:

- **secrets and credentials**: emails, access keys, tokens and passwords;
- **all gendered pronouns in completions**, as in Google's blanket rule. This replaces "about real people", which
  cannot be tested.

Evidence: JetBrains' filter (G2); Smart Compose [A5b]; F3.

**Rule 16 (replaced).** The model setup dialog has one checkbox per surface.

- **Grounded completions are checked by default.** These are `[[` page links, @ people, dates, and list items that
  follow the page's own pattern. They are always validated against the workspace (rule 30).
- **Free prose continuation is unchecked, but listed** with one plain line saying what it does. It is never hidden
  behind "More options".
- **When any completion is on**, it:
  - shows at most one line;
  - appears only after a pause in typing;
  - never appears during IME composition;
  - never appears at the start of a line or in an empty list item;
  - never appears inside code blocks.
- **Every checkbox** also appears in Settings and falls under the master switch.
- **Evidence:** JetBrains' completion, on by default (G2); Smart Compose [A5]; ambient-ux [12][13]; Clip Studio [D2];
  F3.

**Rule 17 (amended).** Add to the existing text:

- The accept key can be remapped for each surface.
- A suggestion cannot be accepted until it has been visible for a short, tested delay. Start at 150 ms and tune it in
  dogfooding.
- A key press that would indent or move focus never accepts a suggestion.
- **Test:** keyboard end-to-end tests, including Tab in lists.
- **Evidence:** JetBrains' Tab conflict and computation delay (G2); Ziegler's faulty-Tab example (G3).

**Rule 20 (amended).** Add: once accepted, generated text keeps a marker under rule 21. "Not stored until accepted"
applies to the suggestion. It does not mean the text is unmarked once accepted.

**Rule 21 (strengthened).** Every accepted piece of model output records its provenance on the block or span: its
origin, the model id, and its state (accepted, then edited). This is the app's machine-readable marking under EU AI Act
Art. 50(2).

- **It survives export:**
  - native export;
  - HTML, as a `data-` attribute;
  - Markdown, as a comment or front matter;
  - the HTML clipboard.
- **It is visible:** a "Show text written by the model" view lets users see the marks, and clear them on text they
  have since rewritten.
- **No hidden statistical watermark** without a separate, published decision. If one is ever required, Settings says
  so in one sentence.
- **Counsel confirms** whether metadata alone is enough.
- **Evidence:** G1; iA Authorship [B5a]; arXiv 2609.09604 on the backlash against watermarks.

**Rule 24 (replaced).** UI labels name the job: "Plain-language filter", "Formula from a description", "Suggested".
There are no sparkles, no persona, and no "agent", "assistant" or "intelligence".

- **Once, in setup and Settings:** say plainly that an **AI model** runs on this computer. Say what it can read (never
  `secret` properties or locked pages, `docs/SPEC.md:1398`) and that it can be wrong.
- **At the point of use:** change-set previews and generated prose also carry a short, plain disclosure. An example,
  in one line and the app's own ink: "Drafted by the AI model on this computer". It must also reach a second person
  using the same workspace the first time they see it.
- **The words "AI model" are allowed in those places,** because the law and Pew's 76% both favour saying so.
- **Counsel checks the wording.**
- **Evidence:** Art. 50(1) and (5) (G1); Pew [F1]; the Dropbox wording case (minor row in F4); Notepad's "Writing
  tools" [E7].

**Rule 27 (replaced).** A surface ships only after a three-tier evaluation that needs no telemetry. (The SPEC says "No
telemetry ... ever".)

- **(a) Primary: correctness and outcome.**
  - Each surface has a fixed offline evaluation set with ground truth:
    - filters: exact match, or the same rows returned;
    - formulas: the same values on test sheets;
    - change sets: the same final workspace state;
    - categories: label accuracy against the history the user confirmed;
    - prose: blind pairwise ratings.
  - The surface must beat its non-AI baseline (rule 26) by a stated margin and stay under its ceiling for wrong
    output.
  - Add timed dogfooding tasks done with and without the feature. This is an outcome measure, like JetBrains' ratio
    of completed code.
- **(b) Secondary: how useful it feels.** Measure acceptance rate in dogfooding. Never use it alone, and check it for
  gaming, such as shorter or split suggestions.
- **(c) Guardrail: regret.**
  - Undo, revert or delete soon after acceptance must not rise above the baseline.
  - Count "edited after accepting" separately from "reverted after accepting".
  - There is no fixed 60-second window.
- **Local counters:** counters may exist on the device only for the user's own view in Settings. They are never sent.
- **Evidence:** Ziegler (G3); METR [F3]; JetBrains (G2); `docs/SPEC.md:2034` [repo].

**Rule 29 (new): design for Article 50.**

- Prefer outputs that fall outside 50(2):
  - programs the engine runs (filters, formulas);
  - choices among the user's own data (links, people, options, categories);
  - standard editing (spelling, grammar, minor polish).
- Where the output is new text, mark it (rule 21) and disclose it (rule 24) from the day the feature ships. New text
  includes prose continuation, rewrites that change meaning, generated page text in change sets, and summaries on
  request.
- No omnibus grace period applies to a feature launched after 2026-08-02.
- Record the reading for each surface in a table that counsel signs off.
- **Evidence:** G1.

**Rule 30 (new): validity gate.** A proactive suggestion is shown only after it passes a deterministic check against
the workspace:

- the link target exists;
- the person exists;
- the date parses;
- the option exists in the property;
- the formula parses and evaluates without error;
- the filter maps to real properties.

**If validity cannot be established, nothing is shown.**

- Prose continuation cannot be checked this way. That is the principled reason it is off by default (rule 16).
- **Evidence:** JetBrains, "Suggestions with undefined correctness status are not shown to the user", at a cost of
  "1% of valuable suggestions" (G2); rule 12.

**P21 (amended):** "Measure correctness first, perceived usefulness second, and regret as a guardrail. Never measure
usage alone, and never off the device."

### G6. Verdicts on the sketch (section 7), revisited

| Element | Before | After | What changes |
|---|---|---|---|
| Ghost-text completions accepted with Tab | Change | **Change (different details)** | Grounded completions are **on by default after the download**: checked in the setup dialog and validated (rule 30). Prose continuation is unchecked but visible (rule 16). The accept key can be remapped and there is an accept delay (rule 17). Accepted prose is marked (rules 21 and 29). This replaces "off by default even after download" for grounded completions |
| Suggested values for empty fields | Change | **Change (unchanged, better supported)** | Add the validity gate (rule 30). Under Art. 50 the duty is probably minimal, because the value is chosen from existing options |
| Plain-language filter | Keep | **Keep (strengthened)** | As a program, it is probably outside 50(2). Offline ground truth is easy (the same rows returned), so it is the best first surface for the rule 27 gate |
| Formula from a description, with a preview computed by the engine | Keep | **Keep (strengthened)** | As above. The engine computes every number, which fits the new rule 13 |
| Suggested transaction categories | Change | **Change (unchanged)** | Gate it on label accuracy against confirmed history, compared with the existing rule-based and learned tiers (rules 26 and 27) |
| Previewed change set with one Confirm and one Undo | Keep, with changes | **Keep, with more changes** | Add a plain disclosure line to the preview (rule 24). Mark generated page text (rules 21 and 29). Evaluate offline on the final workspace state (rule 27). This is on top of everything section 7 already lists |
| Everything runs locally | Keep, with changes | **Keep, with changes** | Add: running locally and offline does **not** exempt the app from Art. 50, and the vendor is likely the provider (G1) |
| Off until a 1–3 GB download | Keep, with changes | **Keep, with more changes** | The setup dialog has a checkbox per surface (rule 16). It says once that an AI model runs on this computer, and how its output is marked (rules 21 and 24). The rule is justified by the size of the download |
| (Add) a master switch | Add | **Add (unchanged)** | |
| (Add) what AI will not touch | Add | **Add (reworded)** | "Generated summaries or answers in authoritative slots" replaces "search answers, generated numbers" (rule 13) |
| (Add) words and labels | Add | **Add (changed)** | Name the job, with no sparkles, persona or "agent". **Do** say "AI model" in setup, in Settings and in disclosures at the point of use (rule 24) |
| (Add, new) marking of generated text in files and exports | none | **Add** | Rules 21 and 29: provenance that survives export, a view that shows it, and no hidden watermark |

### G7. New open questions

1. **For counsel.**
   - Is the app vendor the Art. 50 provider when it ships someone else's open weights?
   - Is per-span metadata that survives export enough for 50(2) without a watermark?
   - What detection tool does a local app owe?
   - Do change sets fall under the section on agents in the 50(1) guidelines?
   - Is the omnibus published in the Official Journal, and what is its final 50(2) wording? (Neither changes our duty
     from day one.)
2. **Build the evaluation sets first.** The offline sets with ground truth in rule 27(a) cover filters, formulas,
   change sets and categories. They are also the benchmark for the separate effort to make a 1–2B model match much
   larger models on these tasks. Build them before choosing a model, and score every candidate on them, large or
   small.
3. **Discovery when defaults are on.** If grounded completions are on after the download, does rule 4's single
   discovery hint still matter? A usability test should decide.
4. **Check Pew at the source.** Fetch the page once the host is reachable, and replace the (R) figures.

### G8. Sources for the gap-fill

- [GF1] Ziegler, A., Kalliamvakou, E., Simister, S., Sittampalam, G., Li, A., Rice, A., Rifkin, D. and Aftandilian, E.
  "Productivity Assessment of Neural Code Completion". MAPS '22, ACM, 2022-06-13. DOI 10.1145/3520312.3534864; arXiv
  2205.06537v1, 2022-05-13. https://arxiv.org/abs/2205.06537 [study] (F)
- [GF2] Semenkin, A., Bibaev, V., Sokolov, Y., et al. "Full Line Code Completion: Bringing AI to Desktop". arXiv
  2405.08704v3, 2025-01-08; ICSE 2025 according to the fact-check. https://arxiv.org/abs/2405.08704 [study, written by
  the vendor] (F)
- [GF3] Nemecek, A., Chaudhary, V. and Ayday, E. (Case Western Reserve University). Preprint on SynthID-Text
  watermarking under EU AI Act Article 50. arXiv 2609.09604v1, 2026-09-09, cs.CY. https://arxiv.org/abs/2609.09604
  [study; preprint, not peer reviewed] (F). The vendor and press claims it cites are unverified.
- [GF4] Pew Research Center. "Google users are less likely to click on links when an AI summary appears in the
  results". Short read, 2025-07-22.
  https://www.pewresearch.org/short-reads/2025/07/22/google-users-are-less-likely-to-click-on-links-when-an-ai-summary-appears-in-the-results/
  [study, observational]. The figures are (R). The URL and date are (F), confirmed through HN items 44647325, 44655655
  and 44780511.
- [GF5] Regulation (EU) 2024/1689 (the AI Act): Articles 2, 50, 99 and 113, and Recital 133.
  https://eur-lex.europa.eu/eli/reg/2024/1689/oj (R; the host was refused). GF3 and GF6 corroborate the application
  date.
- [GF6] The Hugging Face dataset card for a public AI Act retrieval corpus (F). It is built from EUR-Lex CELEX
  02024R1689-20240712, "as fetched from EUR-Lex at build time (July 2026)", and uses `2026-08-02` as the default
  application date.
- [GF7] European Commission documents, all through `critic/trust-privacy-resources.md` §6.1 and its sources [22] to
  [24] (sib):
  - the guidelines on Article 50, C(2026) 5054, 2026-07-20;
  - the Code of Practice on transparency of AI-generated content, 2026-06-10, and the Commission's opinion of
    2026-07-08;
  - the Digital Omnibus on AI: proposal COM(2025) 836 of 2025-11-19, and the provisional agreement of 2026-05-07.

  HN item 45990302 (2025-11-20), which links to digital-strategy.ec.europa.eu, confirms the date and page of the
  omnibus proposal (F).
- [GF8] Hacker News, through the Algolia API (F). [users; press titles unverified]
  - The JetBrains launch: story 40063252, "Full Line Code Completion in JetBrains IDEs", 2024-04-17, with comments
    40064906 (motrm), 40065151 (rpigab), 40064989 (chuckadams), 40074461 (mike_hearn) and 40070627 (orf).
  - Other comments on JetBrains completion: 40609486 (2024-06-07), 40161558 (2024-04-25), 44662062 (microflash,
    2025-07-23) and 46358073 (atombender, 2025-12-22).
  - Story 38702963 (2023-12-19).
  - The Pew comment 44817412 (roywiggins, 2025-08-06).
  - AI Act titles: 49968716 (2026-10-05), 49980602 (2026-10-06) and 50789060 (2026-12-06).
- [GF9] The repository: `docs/SPEC.md:2034` (no telemetry) and `docs/BRAINSTORM.md:427` (no telemetry, including
  "anonymous" stats) [repo].
- [GF10] `critic/hci-research.md` §5.1 (Lee et al., CHI 2025) and its advice to "design for cheap verification"
  (sib).

### G9. Notes for the main session (memory candidates; none saved)

- **No telemetry.** The SPEC forbids it outright (`docs/SPEC.md:2034`; `docs/BRAINSTORM.md:427`), so every AI quality
  gate must be offline or based on dogfooding. Learned from the repository.
- **Article 50.** EU AI Act Art. 50 has applied since 2026-08-02. An AI text feature launched after that date gets no
  omnibus grace. Provenance metadata that survives export is the proposed marking mechanism, pending counsel. Learned
  from arXiv 2609.09604, the dataset card and the sibling file.
- **Watermark backlash.** Large providers' statistical text watermarks, on by default from August to October 2026,
  drew a user backlash. Avoid hidden watermarks. Learned from arXiv 2609.09604 and HN titles; the vendor claims are
  unverified.
- **Reachable hosts.** From this container, arxiv.org PDFs, hn.algolia.com and huggingface.co were reachable.
  pewresearch.org, eur-lex, jetbrains.com and artificialintelligenceact.eu were refused. Learned from tool errors.
- **Memory.** No memory notes were used in this pass.
