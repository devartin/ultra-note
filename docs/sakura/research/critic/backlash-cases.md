# When AI is pushed on users: a casebook of backlash, 2023 to 2026 (critic angle: backlash-cases)

Date: 2026-12-15. Status: research for planning. The repository was read and never edited. This file is the
"backlash cases" part of the critique the owner asked for. Its question is what happened when software companies
pushed AI onto people, how those people reacted, how the companies responded, and what that means for optional,
local AI in a local-first productivity app.

Related work, not repeated here: `../ux.md` (an earlier assistant UX study that assumed a side panel, which the owner
has since rejected) and `../native/ambient-ux.md` (native, non-chat interaction patterns: eagerness, ghost text,
change sets, what not to build). This file supplies the evidence of failure behind those patterns and judges the
current sketch against it.

---

## Method, verification legend and limits

- **Sources.** WebSearch only. Almost every primary or news host was refused by this container's network proxy
  (Wikipedia, The Register, ACCC, BBC, The Verge, TechCrunch, Reuters, Mozilla's blog, Pew, Hacker News search and
  others were all refused when tested). I therefore could not open article bodies. Every claim below rests on
  **search-result excerpts** from the outlets named, with their URLs. Quotation marks are used only for wording that
  the excerpts presented as a direct quote or a headline. Quotes are short and exact as excerpted.
- **Search budget.** The shared web-search budget for this turn (200 calls across all agents) ran out after about
  58 of my searches. Several candidate cases (listed in §7) could therefore not be checked. They are listed as
  unverified and are **not counted** among the cases below.
- **Legend.**
  - **[V]** Consistent across two or more reputable outlets, or a company or regulator page plus press, all seen as
    search excerpts.
  - **[V1]** A single reputable outlet, or a company or regulator statement seen only through one excerpt.
  - **[U]** Unverified in this session (prior knowledge or a single weak source). Never used to motivate a rule on its own.
- **Who reported it.** Each case separates what the **company** said, what **press** reported, what **regulators or
  courts** did, and what **users** said (forums, reviews, polls). User numbers (upvotes, poll results) are
  self-selected and say nothing about the overall population.
- **Privacy.** No search, URL or request contained the owner's name, the product name or the model name.

---

## 0. The answer in fifteen lines

1. **34 verified cases**, 2023 to 2026 (§1). The most common objections were **privacy or training on user data
   (12 cases)**, **switched on by default (11)**, **loss of control (10)** and **forced or undismissable presence
   (9)**. Next came **wrong outputs (7)**, **clutter (6)**, **price bundling (5)**, **ethics (4)**, and then
   **performance (1)** and **nagging (1, weak evidence)** (§2).
2. **Regulators acted on data and money, not on clutter.** Every case that ended with a regulator or a court involved
   data use switched on by default (LinkedIn, X/Grok, Gmail smart features), forced placement by a dominant platform
   (Meta AI in WhatsApp) or a price rise that hid the cheaper option without AI (Microsoft 365 in Australia).
3. **Cheap reversals came fast; strategic ones took years.** Terms-of-service wording and single experiments were
   reversed within 1 to 13 days (WeTransfer, Figma, Zoom, Adobe, Wikipedia, Firefox's tab grouping). AI that a
   company treated as strategy (Copilot in Windows, Meta AI, GitHub Copilot) persisted for months or years. It
   changed only under regulators, a lawsuit or a visible loss of trust. Examples are Microsoft's March 2026 cut in
   "unnecessary Copilot entry points" and Firefox's February 2026 kill switch.
4. **Local is not enough.** Windows Recall ran on the device and still drew the strongest security backlash of the
   period. Its first design kept its snapshots in an unencrypted local database. On-device AI must also be
   encrypted, exclude private material and be inspectable.
5. **Wrong outputs caused pauses when they put words in someone else's mouth.** Examples are Apple's false BBC
   headline and Wikipedia's AI summaries. In money and tax, assistants were wrong about half the time in the
   Washington Post's March 2024 test of TurboTax and H&R Block.
6. **Backlash is not the same as commercial failure, and this cuts against the popular story.** Microsoft's consumer
   revenue rose after the price rise that bundled Copilot. Duolingo's "AI-first" uproar barely touched its results.
   Workspace and Notion kept their bundling. What companies lost was **trust**, and in four cases regulatory freedom.
   That is the asset a local-first, privacy-first app depends on most.
7. **The owner's likely users are the sceptical cohort.** People who choose local-first and privacy-first tools
   (Firefox, Vivaldi, DuckDuckGo users) reacted hardest to AI. In an open poll of about 175,000 votes, 90% chose "no
   AI" in DuckDuckGo search. The poll was self-selected, but it shows the direction of this cohort.
8. **Users distinguish narrow, useful, local AI from AI as a strategy.** Even Vivaldi, which refuses generative AI,
   ships translation with pre-made models. Procreate's anti-AI pledge was specifically about *generative* AI.
9. **Words matter.** In a WSU study (2024, more than 1,000 adults, eight product categories), naming "artificial
   intelligence" in a product description lowered purchase intent, and more so for high-risk products. Microsoft
   itself renamed Notepad's Copilot button to "writing tools" in 2026.
10. **Verdict on the sketch (§6):** keep the filter-from-words, formula-with-engine-preview, local-only and
    off-until-downloaded parts. Change ghost text (off by default even after the download, grounded rather than
    free prose, and Tab must not be the accept key because Tab already indents and moves through tables:
    `src/features/editor/extensions/keymap.ts:428-438`). Change database value suggestions (only offered on focus,
    never for numbers, money or dates). Change transaction categories (rules first, suggestions only in the review
    step). Change the change set (invoked only by the user, with no persona and hard limits). Nothing in the sketch
    needs to be dropped outright, but the sketch is **missing** a global off switch, provenance marking, dismissal
    memory, idle-performance parity and release gates.
11. Eighteen testable rules follow in §5.

---

## 1. The casebook (34 verified cases)

Category codes: **FRC** forced or undismissable · **DEF** switched on by default · **PRV** privacy or training on data
· **PRC** price bundling · **WRG** wrong outputs · **CLT** clutter or UI noise · **PRF** performance or resources ·
**ETH** ethics (labour, intellectual property, trust in shared knowledge) · **CTL** loss of control · **NAG** nagging.

Reaction scale: **R1** press and forum criticism · **R2** sustained, measurable mass reaction (review bombing,
top-voted threads, public cancellations, petitions or open letters) · **R3** regulator or court action.
Outcome scale: **O0** none, or defended · **O1** clarification only · **O2** partial rollback or opt-out added ·
**O3** full reversal or pause.

### A. Operating systems and office suites

#### 1. Windows Recall (Microsoft), May 2024 to 2025 [V]
- **What was pushed:** Recall, shown in May 2024 for Copilot+ PCs, takes periodic screenshots of everything on
  screen and makes them searchable. As first designed it was on unless switched off during setup, and its data sat
  in a local database that researchers showed was readable without encryption.
- **Objections:** PRV, DEF, CTL. Security researchers led. Kevin Beaumont called it a "security nightmare", and a
  tool named TotalRecall extracted the screenshots and database [1][2].
- **Scale:** R2. Wide security-press coverage (ITPro, Computerworld, SecurityWeek, Malwarebytes) [1][2][3].
- **Response:** O2/O3. On 7 June 2024 Microsoft made Recall off by default (opt-in), required Windows Hello to view
  snapshots and encrypted the search index. It then pulled Recall from the 18 June launch into the Windows Insider
  programme [1][2][3]. Even after the changes, TechTarget reported that security people still saw more risk than
  benefit [4].
- **Lesson:** On-device is not the same as safe. An AI feature that builds a local index of a person's activity is
  judged as a security product. Default-on plus a plaintext store was the fatal combination. The fix of opt-in,
  authentication and encryption is exactly what a local-first app must ship from day one.

#### 2. Microsoft 365 Personal and Family: Copilot bundled into a price rise; "Classic" plans hidden; Australia's lawsuit, 2024 to 2025 [V]
- **What was pushed:** From 31 October 2024 in Australia, and January 2025 in the US, Microsoft added Copilot to the
  consumer plans and raised prices. In Australia, Personal went from A$109 to A$159 a year (45%) and Family from A$139
  to A$179 (29%) [5][6]. In the US, Personal went from $70 to $100 a year and Family from $100 to $130, per
  Office-watch [7]. Cheaper "Classic" plans without Copilot existed. The Australian regulator (ACCC) says they were
  shown only to people who started cancelling, and were not mentioned in the renewal emails or blog post [5][6].
- **Objections:** PRC, FRC, CTL: being told to accept AI and pay more, or cancel.
- **Scale:** R3. On 27 October 2025 the ACCC sued Microsoft in the Federal Court over about 2.7 million subscribers,
  seeking penalties and redress [5][6].
- **Response:** O2. On 6 November 2025 Microsoft published "An apology to our Microsoft 365 subscribers in Australia"
  and offered refunds of the price difference to anyone who switched to Classic by 31 December 2025 [8][9]. Reports
  followed of a refund link that failed, and of people who could only downgrade to Personal Classic, not Family [9].
  The ACCC case continued [9].
- **Counter-evidence:** Microsoft's investor page for fiscal 2026 Q3 reports Microsoft 365 consumer products and cloud
  services revenue up $476 million (26%), driven mainly by higher revenue per user, with subscribers up 7% [10]. I
  could not open the page itself to check the quarter label. The last official subscriber figure was 89 million (July
  2025) [11]. The backlash did not shrink the business. It produced a lawsuit and a public apology.
- **Lesson:** Tying AI to a price rise is legal only if the option without AI is offered as plainly as the AI one.
  Hiding the option without AI is what turned grumbling into litigation.

#### 3. "Windows is evolving into an agentic OS" (Microsoft), November 2025 [V]
- **What was pushed:** On 10 November 2025 Windows president Pavan Davuluri posted on X, ahead of Ignite, that Windows
  is "evolving into an agentic OS" [12][13].
- **Objections:** CLT and FRC (the direction of travel), CTL. Replies asked for reliability, performance and less AI
  in the operating system. The Register's headline was "Windows boss defends 'agentic OS' push as users plead for
  reliability" [14].
- **Scale:** R2. Windows Latest counted 487 replies and reported that not one was positive. Windows Central reported a
  majority negative with a handful of optimists, so the counts differ [13][15]. Replies to the post were then turned
  off [13].
- **Response:** O1. Davuluri replied that he had read the comments, and Windows Central's headline quotes him: "We
  know we have a lot of work to do" [15][16]. No roadmap followed [12].
- **Lesson:** "Agentic" is a word users hear as loss of control. The owner's request for "native and agentic" AI
  should never show up as **marketing language**. It should show up only as behaviour the user invokes and confirms.

#### 4. Microsoft 365 Copilot app installed automatically, 2025 to 2026 [V]
- **What was pushed:** Message Center post MC1152323 (September 2025) said the Microsoft 365 Copilot app would install
  automatically on Windows devices that have the Microsoft 365 desktop apps, from October 2025. It would be added to
  the Start menu and switched on by default. Customers in the European Economic Area (EEA) were excluded [17][18][19].
- **Objections:** FRC, DEF, CLT. Administrators objected to software they had not chosen appearing on managed
  machines [20].
- **Scale:** R2 among IT administrators. The Register's headline in March 2026: "Microsoft 365 pauses Copilot creep
  after admins cry foul" [20].
- **Response:** O2. The December 2025 automatic installation was "temporarily disabled". A March 2026 update to
  MC1152323 rescheduled it for June 2026, still excluding the EEA, with an opt-out in the Microsoft 365 Apps admin
  center [18][21]. What happened after June 2026 is **not verified**.
- **Lesson:** Installing AI the user did not ask for is the clearest form of "shoving it down your throat". Note
  that the EEA exclusion shows the behaviour was a choice, not a technical necessity.

#### 5. Copilot entry points across Windows 11 apps and the 2026 partial retreat (Microsoft), 2023 to 2026 [V]
- **What was pushed:** Copilot buttons and menus in Notepad, Photos, Snipping Tool, Widgets and other built-in apps.
  Notepad's Rewrite and Summarize need a Microsoft account and use AI credits, per secondary reports [22][23].
- **Objections:** CLT, NAG, FRC. Some users read the Notepad Copilot menu as a way to promote Microsoft 365
  subscriptions [22].
- **Scale:** R2. This was a sustained theme in Windows press through 2025, and the agentic-OS reaction (case 3) was
  part of it.
- **Response:** O2. On 20 March 2026 Microsoft announced Windows quality changes, including, as quoted in coverage:
  "we are reducing unnecessary Copilot entry points, starting with apps like Snipping Tool, Photos, Widgets and
  Notepad" [24][25]. Copilot was removed from Snipping Tool. In Notepad (an Insider build, April 2026) the Copilot
  button became a pen icon labelled "writing tools", with the same AI behind it [23][26]. Critics called it mostly
  rebranding. Tom's Guide's headline: "Microsoft starts removing Copilot from Windows 11 — I'm saying that
  sarcastically because it's clearly just lip service" [27].
- **Lesson:** Every AI entry point is a cost. The largest software company in the world spent about two and a half
  years adding them and then started removing them. Also note the rename: the feature survived when it was described
  as an action ("writing tools") rather than as a brand.

#### 6. The Copilot key (Microsoft and PC makers), 2024 to 2026 [V]
- **What was pushed:** From 2024, new Windows keyboards replaced a key (often Right Ctrl or Menu) with a dedicated
  Copilot key [28]. At first it could only be remapped to certain apps, and Tom's Hardware's headline added "but
  there's a catch". Many people used PowerToys to remap it [29][30].
- **Objections:** FRC, CTL. Complaints that it broke shortcuts and accessibility workflows [31].
- **Scale:** R1 to R2. Long-running forum and Q&A threads [30].
- **Response:** O2. Microsoft's support page now describes a setting that lets the Copilot key act as Right Ctrl or
  the Context menu key, under Settings > Bluetooth & devices > Keyboard [28][31]. The dates conflict: one report puts
  it in Insider builds in September, another in May 2026 [31][32].
- **Lesson:** Do not take a key away from people for AI. This bears directly on Tab in the editor (see §6).

#### 7. OneDrive face grouping that can be turned off only three times a year (Microsoft), October 2025 [V]
- **What was pushed:** A OneDrive preview feature that groups photos by face. It was on by default, and its settings
  warned that it could be turned off only three times a year [33][34][35].
- **Objections:** DEF, PRV (biometric), CTL. Microsoft declined to explain the limit [33][34].
- **Scale:** R2 (PC Gamer, The Register, Windows Central, Slashdot) [33][34][35].
- **Response:** O0/O1. Windows Report says users can switch it off freely through OneDrive's web settings, and that
  face data is deleted within 30 days [36]. That is contested by a preview user whose toggle snapped back with an
  error [33]. The explanation that deleting biometric data is costly is press speculation, not a Microsoft statement
  [37].
- **Lesson:** A limit on how often someone can say no is read as a limit on consent. Any AI toggle in our app must be
  reversible without limit.

#### 8. Google AI Overviews: glue on pizza, eating rocks (Google), May 2024 [V]
- **What was pushed:** AI-written answers placed above search results for all US users after Google I/O 2024.
- **Objections:** WRG. Viral screenshots showed advice to add glue so cheese sticks to pizza, and an answer to "How
  many rocks should I eat?" [38][39].
- **Scale:** R2 (global memes and press).
- **Response:** O1/O2. On 30 May 2024, Head of Search Liz Reid's post "AI Overviews: About last week" said some
  screenshots were faked and others came from nonsensical queries. It said accuracy was on par with featured
  snippets, and described "triggering refinements", for example for health queries [38][39]. Critics called it damage
  control [40].
- **Lesson:** Calling the evidence fake while fixing the bug spends trust. When we are wrong, we say so plainly
  (rule 14).

#### 9. Google Workspace: Gemini bundled into a price rise, January 2025 [V]
- **What was pushed:** On 15 January 2025 Google put Gemini into all Business and Enterprise plans, stopped selling the
  Gemini add-ons and raised prices by about $2 per user per month. Business Standard became $14. New customers paid
  from 16 January and existing customers from 17 March 2025 [41][42][43].
- **Objections:** PRC.
- **Scale:** R1. Press and administrator commentary. I found **no verified evidence** that customers could not opt
  out, nor of a large organised backlash.
- **Response:** O0. Kept.
- **Lesson:** Bundling AI into a price rise sticks when the customer is locked in. That is a reason for us never to
  try it, not evidence that it is harmless: see case 2 for where it ends.

#### 10. Gmail, Chat and Meet "smart features" lawsuit (Google), November 2025 [V]
- **What was pushed:** A proposed class action, *Thele v. Google* (N.D. Cal., 5:25-cv-09704, filed November 2025),
  alleges that Google switched Gemini-powered smart features on for Gmail, Chat and Meet around 10 October 2025,
  without notice. It says the setting had previously been opt-in [44][45][46].
- **Objections:** DEF, PRV.
- **Scale:** R3 (litigation).
- **Response:** O0. Google says the features are optional and controlled by the user, and denies training Gemini on
  Gmail content [44]. Bloomberg Law reported that Google defeated the suit, and PPC Land reported that it was refiled
  after a judge found no concrete harm. The current posture is **not verified** [47][48].
- **Lesson:** Even an alleged silent switch-on of AI over private communications produces litigation. Our upgrade
  path must be provably unable to turn AI on (rule 1).

#### 11. Gemini access to Phone, Messages and WhatsApp "whether Apps Activity is on or off" (Google), June to July 2025 [V]
- **What was pushed:** An email in late June 2025 told Android users that from 7 July, Gemini could work with Phone,
  Messages, WhatsApp and Utilities whether their Gemini Apps Activity setting was on or off [49][50].
- **Objections:** PRV, CTL. Users could not tell whether opting out still meant access [49].
- **Scale:** R1 to R2 (Android Authority, Malwarebytes, Tom's Guide) [49][50][51].
- **Response:** O1. Google clarified that the change lets people use those connected apps while keeping activity
  saving off, and that chats are kept for up to 72 hours either way [50]. Malwarebytes pointed out contradictions
  between the email and the support text [51].
- **Lesson:** Privacy settings that interact in ways users cannot predict are experienced as a loss of control. One
  switch, one meaning.

#### 12. Apple Intelligence notification summaries: false BBC headline; summaries for news paused (Apple), December 2024 to January 2025 [V]
- **What was pushed:** Automatic AI summaries of stacked notifications, including from news apps.
- **Objections:** WRG. On 13 December 2024, a summary of BBC News alerts falsely said Luigi Mangione had shot himself
  [52][53]. The BBC complained. A summary also wrongly said Luke Littler had won the PDC World Darts Championship
  before the final [52]. Reporters Without Borders (RSF) called on Apple to disable the feature [54].
- **Scale:** R2 (a major broadcaster plus press-freedom groups).
- **Response:** O3 for news, O2 overall. In early January Apple said an update would clarify when text is an
  AI summary [55]. On 16 January 2025 the iOS 18.3 beta switched summaries off for News and Entertainment apps, put
  all summaries in italics and marked the feature as beta in Settings [56][57]. Whether, and how, news summaries came
  back later is **not verified** in this session.
- **Lesson:** Summarising other people's words is the riskiest AI output, because the error is attributed to them.
  Visual distinction (italics) and labelling were added after the damage, when they should have come first (rules 8
  and 15).

#### 13. Apple Intelligence switched on by default (Apple), January 2025 [V]
- **What was pushed:** iOS 18.3, iPadOS 18.3 and macOS 15.3 turned Apple Intelligence on during setup for new
  devices and upgrades. In earlier releases it had been opt-in [58][59][60].
- **Objections:** DEF.
- **Scale:** R1 (MacRumors, 9to5Mac, The Register, TechRadar) [58][59][60].
- **Response:** O0. Heise reported that the 18.3.1 and 15.3.1 point updates switched it back on for people who had
  turned it off. That is a **single source** with no Apple statement [61].
- **Lesson:** "Default on after an update" is a pattern users notice and remember. Rule 1 requires that updates never
  change the AI setting.

### B. Messaging and social

#### 14. Meta AI in WhatsApp (and Instagram and Messenger search) that cannot be removed (Meta), 2025 [V]
- **What was pushed:** A permanent Meta AI button (a blue circle) and AI in search, rolled out widely in Europe and the
  UK in spring 2025 [62][63].
- **Objections:** FRC, PRV, CLT. The main complaint was that there was no way to turn it off [62]. A data-protection
  lawyer at noyb called the inability to disable it "a clear violation of the obligation of Meta to implement measures
  that respect user privacy by design" [64].
- **Scale:** R3. Italy's competition authority (AGCM) opened an abuse-of-dominance case in July 2025, citing the AI
  service being placed in WhatsApp without users asking and placed prominently. It widened the case in November 2025
  and on 24 December 2025 ordered interim measures against terms that shut rival chatbots out [65][66]. The European
  Commission opened a formal antitrust investigation on 4 December 2025 into WhatsApp's policy on AI providers. Meta
  called the claims "baseless" [67][68]. A February 2026 report says the Commission sent a Statement of Objections
  [68].
- **Response:** O0. WhatsApp called the feature "entirely optional", compared it to permanent features such as
  channels, and called forcing the circle on everyone a "good thing" [62][63][69].
- **Lesson:** "Optional but not removable" is a contradiction users see through. Competition law attacked it because
  of Meta's dominance. That does not apply to a small app, but the user reaction does.

#### 15. Snapchat My AI pinned to the top of every chat list (Snap), April 2023 [V]
- **What was pushed:** On 19 April 2023, My AI was pinned to the top of the chat feed for all users. It could not be
  unpinned or removed without paying for Snapchat+ ($3.99 a month) [70][71].
- **Objections:** FRC, CLT, PRC (pay to remove).
- **Scale:** R2. Sensor Tower: Snapchat's average US App Store rating in the following days fell to 1.67, with 75% of
  reviews one-star, against a Q1 2023 average of 3.05 and 35% one-star. Apptopia counted about three times the usual
  one-star ratings on 20 April 2023 [70].
- **Response:** O1. Removal was for paying subscribers only. Any later change is **not verified** [70][71].
- **Lesson:** Pinning AI above the user's own content and charging to remove it is the archetype of what the owner
  wants to avoid. Review scores collapsed within days.

#### 16. LinkedIn trained on member data by default, before it updated its terms (Microsoft), September 2024 and 2025 [V]
- **What was pushed:** Around 18 September 2024, members found a setting, on by default, that allowed their data to
  train AI models. It was in use before LinkedIn updated its terms. Opting out did not undo training that had already
  happened [72][73].
- **Objections:** PRV, DEF.
- **Scale:** R3. On 20 September 2024, the UK Information Commissioner's Office (ICO) said LinkedIn had confirmed it
  had suspended training on UK users' data. LinkedIn said it was not training generative AI on data from the EEA,
  Switzerland or the UK [74][75].
- **Response:** O2. In September 2025 LinkedIn announced it would use member data in the EU and UK for AI training
  under "legitimate interest", again with opt-out only [76]. Its later status is not verified.
- **Lesson:** Starting training before the terms say so is the fastest route to a regulator.

#### 17. X trained Grok on posts by default (X), July to September 2024 [V]
- **What was pushed:** A setting, on by default, that allowed public posts to train Grok [77][78].
- **Objections:** PRV, DEF.
- **Scale:** R3. Ireland's Data Protection Commission went to the High Court. On 8 August 2024 X agreed to suspend
  processing of EU and EEA posts collected between 7 May and 1 August 2024 [77][79]. Reports in September 2024 say X
  made the commitment permanent and the DPC ended its action [80]. The DPC opened a further inquiry in 2025 [81].
- **Response:** O3 for the EU, forced by the regulator.
- **Lesson:** As with LinkedIn: default-on training ends with a regulator.

#### 18. YouTube altered creators' Shorts with "image enhancement" without telling them (Google), June to August 2025 [V]
- **What was pushed:** A machine-learning enhancement step applied to some uploaded Shorts without creators' consent.
  Complaints date back to at least June 2025 [82][83].
- **Objections:** CTL, DEF. Guitarist Rhett Shull's video of 15 August 2025 documented changes to his Shorts, and
  Rick Beato and other channels reported the same [82][84].
- **Scale:** R2 (NBC News, TechRadar, PC World, Tubefilter) [82][83][84].
- **Response:** O1. YouTube said: "We're running an experiment on select YouTube Shorts that uses image enhancement
  technology to sharpen content. These enhancements are not done with generative AI." Creator liaison Rene Ritchie
  said an opt-out was being worked on, with no timeline [82][83]. Whether the opt-out shipped is **not verified**.
- **Lesson:** Changing someone's work without consent is the worst failure mode for a tool that holds people's
  documents. The distinction between "not generative AI" and AI did not matter to the people affected.

### C. Productivity, documents, collaboration and files

#### 19. Adobe's terms of use: "automated and manual" access to content (Adobe), June 2024 [V]
- **What was pushed:** A pop-up asking users to accept updated terms that said Adobe could access user content through
  "both automated and manual methods". Much of the wording was older, but users read it as consent to AI training
  [85][86].
- **Objections:** PRV, CTL. Creative professionals threatened to cancel, and some did [86].
- **Scale:** R2 (social media and mainstream press) [85][86].
- **Response:** O2. On 10 June 2024 Adobe's blog said "We don't train generative AI on customer content", and on 18
  June 2024 Adobe updated its terms to say so explicitly [85][86][87].
- **Lesson:** People cannot tell a licence to host files from a licence to train on them. Plain words beat legal
  accuracy.

#### 20. Slack used customer data to train machine-learning models; opt-out was by email only (Salesforce), May 2024 [V]
- **What was pushed:** Slack's privacy principles allowed customer data to be used for global machine-learning models.
  To opt out, a workspace owner had to email Slack's Customer Experience team. Individual users could not opt out
  themselves [88][89].
- **Objections:** PRV, DEF.
- **Scale:** R2 (security press and social media) [89][90].
- **Response:** O1. Slack said the models use "de-identified, aggregate data" and do not access message content, and
  that its generative models are not trained on customer data. It reworded its principles. The opt-out by email
  appears unchanged [88][90].
- **Lesson:** An opt-out that needs an email to the vendor is not a control. It reads as an excuse.

#### 21. Zoom's terms, section 10.4 (Zoom), August 2023 [V]
- **What was pushed:** Terms added in March 2023 granted Zoom rights to use service-generated data and content for
  purposes including "machine learning, artificial intelligence, training, testing". The terms were noticed widely in
  early August 2023 [91][92].
- **Objections:** PRV.
- **Scale:** R2 (Hacker News, NBC News, TechCrunch) [91][92].
- **Response:** O3. On 7 August Zoom added: "For AI, we do not use audio, video, or chat content for training our
  models without customer consent". On 11 August it rewrote the terms to back away from AI training [91][92][93].
- **Lesson:** Five days from noticing to reversal. Data-use wording is where trust breaks fastest.

#### 22. Dropbox's "third-party AI" toggle on by default (Dropbox), December 2023 [V]
- **What was pushed:** A "third-party AI" setting turned on by default (outside the UK and EEA) for Dropbox AI
  features [94][95].
- **Objections:** DEF, PRV. Amazon CTO Werner Vogels and others read it as Dropbox sending files to OpenAI for
  training [94].
- **Scale:** R2 (viral on social media, press) [94][95][96].
- **Response:** O1. CEO Drew Houston said the toggle only controls access to AI features, that no data is sent
  passively, and that Dropbox should have communicated better. Vogels apologised for jumping to a conclusion. The
  default stayed on [94][96].
- **Lesson:** Even an accurate design gets a backlash when the **default** and the **label** invite the worst
  reading. Defaults are communication.

#### 23. WeTransfer's terms: licence to "improve performance of machine learning models" (WeTransfer), July 2025 [V]
- **What was pushed:** New terms, due to take effect on 8 August 2025, included a licence to use content to "improve
  performance of machine learning models that enhance our content moderation process" [97][98].
- **Objections:** PRV.
- **Scale:** R2 (creative community, BBC, The Guardian, PetaPixel) [97][98].
- **Response:** O3 within about two days. WeTransfer removed the reference to machine learning and said: "We do not use
  machine learning or any form of AI to process content shared via Wetransfer" [97][98]. One commentator quoted in
  coverage: "Transparency shouldn't start after a backlash" [97].
- **Lesson:** Same as Zoom. A file-handling product cannot afford ambiguity about AI and content.

#### 24. Figma's Make Designs reproduced Apple's Weather app (Figma), July 2024 [V]
- **What was pushed:** A generative design feature launched at Config 2024.
- **Objections:** ETH (copying), WRG. On 1 July 2024, Andy Allen of Not Boring Software showed that asking for a weather
  app produced near-copies of Apple's Weather app [99][100].
- **Scale:** R2 (designers on social media, press) [99][100].
- **Response:** O3. Figma disabled the feature on 2 July. CEO Dylan Field said "the Make Design feature is not trained
  on Figma content, community files or app designs". Figma's later write-up said some new components and example
  screens "weren't vetted carefully enough" [99][101]. A relaunch under the name "First Draft" is **not verified**.
- **Lesson:** Unvetted generation can embarrass the user who ships its output. Evaluation before release is the
  defence (rule 13).

#### 25. Canva Teams price rise justified by AI (Canva), September 2024 [V]
- **What was pushed:** US Teams subscriptions went from $119.99 a year to $500 a year (for up to five people). Canva
  attributed the rise to an "expanded product experience", mainly its AI Magic Studio [102][103].
- **Objections:** PRC.
- **Scale:** R2 (social media and press, with threats to move to Adobe) [102][103][104].
- **Response:** O1. A 40% first-year discount; the price stayed [103][104].
- **Lesson:** Asking customers to pay for AI they did not ask for is resented even when the features are real.

#### 26. Notion AI moved into higher plans (Notion), May 2025 [V1]
- **What was pushed:** From 13 May 2025, Notion AI was no longer sold as an add-on to new Free and Plus customers.
  It was included in Business and Enterprise, so Plus users who wanted AI had to upgrade [105][106].
- **Objections:** PRC.
- **Scale:** R1 at most. Mostly blog commentary; community threads are **not verified**. The evidence is weak.
- **Response:** O0.
- **Lesson:** Quiet bundling seldom causes outcry, but it changes what a plan means. For us, AI must never become the
  reason a plan costs more (rule 3).

#### 27. GitHub Copilot features maintainers could not block (Microsoft/GitHub), May 2025 to 2026 [V]
- **What was pushed:** On 19 May 2025 GitHub let people create issues with Copilot. Copilot code review and agent pull
  requests followed. Maintainers could not block the Copilot account like a user [107][108].
- **Objections:** FRC, CTL, CLT (AI-generated issues and pull requests).
- **Scale:** R2. A discussion opened on 20 May 2025, "Allow us to block Copilot-generated issues (and PRs) from our
  own repositories", drew more than 500 upvotes in under a day [107]. In September 2025, The Register found it was the
  most popular community discussion of the previous twelve months. The second most popular was a bug report about
  being unable to disable Copilot code review. Neither was resolved [108][109].
- **Response:** O0, then O1. In February 2026 The Register reported that GitHub was considering a "kill switch" for
  pull requests to stop "AI slop" [110]. Whether it shipped is **not verified**.
- **Lesson:** When AI can act in a space the user owns, the owner must be able to refuse it. The user's own workspace
  is the line our agentic features must never cross without consent.

#### 28. Cursor's support bot "Sam" invented a policy (Anysphere), April 2025 [V]
- **What was pushed:** An AI front-line support agent answering by email without being labelled as AI.
- **Objections:** WRG, with AI that was not disclosed. Users were being logged out because of a bug. "Sam" told them
  this was a new policy limiting each subscription to one device. No such policy existed [111][112].
- **Scale:** R2. Users announced cancellations on Reddit and Hacker News [111][112].
- **Response:** O2. A co-founder apologised for an "incorrect response from a front-line AI support bot", and Cursor now
  labels AI-generated support responses [111][112][113].
- **Lesson:** Confident, unlabelled AI text about rules, money or accounts is a liability. Label it and keep it away
  from policy and facts (rules 7 and 8).

#### 29. Wikipedia's "Simple Article Summaries" (Wikimedia Foundation), June 2025 [V]
- **What was pushed:** A two-week experiment showing AI-generated summaries, made with Cohere's Aya model, at the top of
  articles for about 10% of mobile readers [114][115].
- **Objections:** WRG, ETH (trust in shared knowledge). Editors' reactions included "Yuck", and a warning that it would
  do "immediate and irreversible harm to our readers and to our reputation as a decently trustworthy and serious
  source". Editors who tested the model found errors [114][115][116].
- **Scale:** R2 (the editor community, then wide press) [114][115][116].
- **Response:** O3. Paused on 11 June 2025, about nine days in. The Foundation is still interested in summaries for
  accessibility [114][115].
- **Lesson:** Putting AI text above carefully written human text that people trust inverts the hierarchy. In our app
  the user's own writing is that trusted text.

#### 30. Duolingo's "AI-first" memo (Duolingo), April to August 2025 [V]
- **What was pushed:** A strategy, not a feature. CEO Luis von Ahn's all-hands email, posted on LinkedIn on 28 April
  2025, said Duolingo would gradually stop using contractors for work AI can do, and would add staff only if a team
  could not automate more of its work [117][118].
- **Objections:** ETH (labour), plus a sense that the product would get worse. Protests were strongest on TikTok, and
  some people cancelled [117][119].
- **Scale:** R2.
- **Response:** O1. On LinkedIn in late May 2025: "To be clear: I do not see AI as replacing what our employees do (we
  are in fact continuing to hire at the same speed as before)". In August, to the New York Times: "This was on me. I
  did not give enough context" [117][118][120].
- **Counter-evidence:** TechCrunch said the criticism did not seem to have made a big impact on Duolingo's bottom line,
  and Simon Willison questioned how much was a "loud minority" [118][121].
- **Lesson:** Users read investor-facing AI language as a statement about their experience. Our product copy and
  public writing should not say "AI-first".

### D. Browsers

#### 31. Firefox's Smart Tab Grouping and the "Inference" process using lots of CPU (Mozilla), August 2025 [V]
- **What was pushed:** Local AI tab grouping in Firefox 141, which runs a background "Inference" process [122][123].
- **Objections:** PRF. Users reported CPU spikes (one reported up to 130%), loud fans and battery drain [122][123][124].
- **Scale:** R2 (Reddit, The Register, Tom's Hardware, gHacks; Bugzilla 1982278) [122][123][124].
- **Response:** O3. Mozilla said the rollout had been reversed. It pointed people to `browser.ml.enable` in
  about:config to turn off all local inference [122][123].
- **Lesson:** This is the most relevant case for **local** AI. Users noticed the cost of on-device inference before
  they noticed any benefit. Idle-performance parity is a release gate (rule 11).

#### 32. Firefox becomes a "modern AI browser", and the kill switch (Mozilla), December 2025 to February 2026 [V]
- **What was pushed:** On 16 December 2025 Mozilla's new CEO, Anthony Enzor-DeMeo, said Firefox would become a "modern
  AI browser" [125][126].
- **Objections:** DEF/FRC, CTL. Mozilla's Connect forum had for months been full of requests to just make a good
  browser [125].
- **Scale:** R2 [125][126][127].
- **Response:** O2 to O3. Within days a Mozilla developer, Jake Archibald, promised a kill switch that "will absolutely
  remove all that stuff, and never show it in future" [125]. On 2 February 2026 Mozilla's blog post "AI controls are
  coming to Firefox" announced it, and The Register's headline was "Firefox makes AI optional, like it probably should
  have been all along" [128][129]. Firefox 148 (24 February 2026) shipped an AI Controls panel with "Block AI
  enhancements". It covers future features too and allows per-feature choices, but does not affect extensions
  [130][131]. Whether individual AI features are off by default is reported inconsistently [131].
- **Lesson:** The right end state, reached the hard way: one switch that removes everything and stays off for future
  features. We should ship it on day one (rule 2).

### E. Money, taxes and customer service

#### 33. TurboTax and H&R Block AI assistants wrong about half the time (Intuit, H&R Block), March 2024 [V]
- **What was pushed:** AI chat assistants inside tax software during filing season.
- **Objections:** WRG, in the highest-stakes domain. The Washington Post's tech columnist Geoffrey A. Fowler found the
  assistants unhelpful or wrong as much as half the time. For example, H&R Block's assistant said wash-sale rules
  apply to cryptocurrency, which they did not [132][133][134].
- **Scale:** R1 to R2 (Washington Post, then accounting and trade press) [132][133].
- **Response:** O1. Intuit blamed legacy search content and updated it. H&R Block said its monitoring did not suggest
  many incorrect answers, and implied the questions lacked "specificity and clarity". In a retest Fowler saw "many more
  correct, straightforward answers" but said the chatbot "still responded with answers and links to irrelevant
  information a quarter of the time" [132][133].
- **Lesson:** Prose answers about money and tax from a model are unsafe, even from market leaders with large budgets.
  Our app must not answer tax or finance questions in model prose (rule 7).

#### 34. Klarna: AI customer service, then rehiring humans (Klarna), 2024 to 2025 [V]
- **What was pushed:** Customer service by AI assistant, which Klarna said in 2024 did the work of hundreds of agents
  [135].
- **Objections:** WRG and lower quality, ETH (jobs). In May 2025 CEO Sebastian Siemiatkowski told Bloomberg that cost
  had been "a too predominant evaluation factor" and that quality had suffered [136][137].
- **Scale:** R1 to R2.
- **Response:** O2. Klarna began hiring human agents so customers can always reach a person. Siemiatkowski at SXSW
  London: "We think offering human customer service is always going to be a VIP thing". Klarna also says its bot
  scores the same customer satisfaction as humans (company claim) [136][137][138].
- **Lesson:** In finance, people want a human-quality answer they can trust. Where we cannot guarantee that, AI should
  propose structure and let the person decide.

---

## 2. Patterns: how often, and how severe

### 2.1 Frequency by objection (34 cases; a case can have several codes)

| Objection | Cases | Count | Typical outcome |
|---|---|---|---|
| **PRV** privacy or training on data | 1, 7, 10, 11, 14, 16, 17, 19, 20, 21, 22, 23 | **12** | Fast reversal when only wording (Zoom, WeTransfer, Adobe); regulator when real (LinkedIn, X) |
| **DEF** switched on by default | 1, 4, 7, 10, 13, 16, 17, 18, 20, 22, 32 | **11** | Often kept (Apple, Dropbox) until a regulator or a security scandal |
| **CTL** loss of control | 1, 2, 3, 6, 7, 11, 18, 19, 27, 32 | **10** | Control added late (Copilot key remap, Firefox kill switch) |
| **FRC** forced or undismissable | 2, 3, 4, 5, 6, 14, 15, 27, 32 | **9** | Rarely reversed by platforms with power; regulators (Meta) or slow retreat (Microsoft 2026) |
| **WRG** wrong outputs | 8, 12, 24, 28, 29, 33, 34 | **7** | Paused when a third party's reputation was harmed (BBC, Wikipedia, Apple design); otherwise defended |
| **CLT** clutter or UI noise | 3, 4, 5, 14, 15, 27 | **6** | Partial removal after years (Microsoft) |
| **PRC** price bundling | 2, 9, 15, 25, 26 | **5** | Usually kept; litigation only where the option without AI was hidden |
| **ETH** ethics (IP, labour, trust) | 24, 29, 30, 34 | **4** | Clarify or pause |
| **PRF** performance or resources | 31 | **1** | Rolled back in days |
| **NAG** nagging | 5 (weak) | **1** | Candidate cases for "Help me write" prompts could not be verified (§7) |

Caveat: the sample is the cases the brief named plus those I could find. It over-represents big companies and press
coverage, and under-represents nagging and performance, which rarely make headlines but matter in daily use. The
sibling research on eagerness and dismissal (`../native/ambient-ux.md` §2.1, §2.7) covers that gap.

### 2.2 Severity

Severity here means how far the reaction went times how much the company had to give up.

| Tier | Cases | What they share |
|---|---|---|
| **Regulator or court (R3)** | 2 (ACCC), 10 (class action), 14 (AGCM, European Commission), 16 (ICO), 17 (Irish DPC) | Every one involves **data use switched on by default**, **forced placement by a dominant platform** or a **hidden option without AI**. None was about clutter or wrong outputs alone. |
| **Product pulled or paused (O3)** | 12 (news summaries), 21 (Zoom terms), 23 (WeTransfer), 24 (Figma), 29 (Wikipedia), 31 (Firefox tab grouping), 17 (EU only) | Reversal was cheap: a clause, an experiment, one feature. |
| **Strategic push, slow retreat** | 1 (Recall, about a year), 5 (Copilot entry points, about 2.5 years), 6 (Copilot key, about 2 years), 27 (GitHub, more than 9 months), 32 (Firefox, 70 days to ship a kill switch), 14 (Meta, not reversed) | The company had decided AI was its future. Users' wishes lost until trust, a regulator or quality forced a change. |
| **Kept with no visible cost** | 9 (Workspace), 13 (Apple default-on), 22 (Dropbox default), 26 (Notion) | Lock-in plus low salience. |

### 2.3 Time to reversal (where there was one)

| Case | Trigger | Reversal | Elapsed |
|---|---|---|---|
| Figma Make Designs | 1 Jul 2024 | 2 Jul 2024 disabled | ~1 day |
| WeTransfer terms | mid-Jul 2025 | revised within days | ~1–2 days |
| LinkedIn UK (regulator) | 18 Sep 2024 | 20 Sep 2024 | 2 days |
| Zoom 10.4 | early Aug 2023 | 11 Aug 2023 | ~5 days |
| Wikipedia summaries | 2 Jun 2025 | 11 Jun 2025 | 9 days |
| Adobe terms | 5–6 Jun 2024 | 18 Jun 2024 | ~13 days |
| Recall to opt-in | 20 May 2024 | 7 Jun 2024 | 18 days |
| Apple news summaries | 13 Dec 2024 | 16 Jan 2025 (beta) | 34 days |
| Firefox kill switch | 16 Dec 2025 | 24 Feb 2026 shipped | 70 days |
| M365 Australia | 31 Oct 2024 | 6 Nov 2025 apology | ~12 months, after a lawsuit |
| Copilot entry points | 2023 | 20 Mar 2026 partial | ~2.5 years |

### 2.4 What the patterns say

1. **Trust about data is the most fragile asset and the cheapest to protect.** Twelve of 34 cases were about data use.
   The reversals were fast because the company's real practice was often milder than its words (Adobe, Dropbox, Zoom,
   WeTransfer). The words still did the damage.
2. **Defaults decide outcomes.** Eleven cases hinge on on-by-default. The same feature as opt-in (Recall after June
   2024; Firefox after 148) became defensible.
3. **Removal must be real.** "Optional but you can't remove it" (Meta), "pay to remove it" (Snapchat), "turn it off
   three times a year" (OneDrive), "email us to opt out" (Slack) and "can't block it" (GitHub) are each read as
   coercion.
4. **Wrong outputs hurt most when they are attributed to someone else** (a news organisation, an encyclopaedia, a
   company's policy) **or touch money.** Users forgive a wrong suggestion they can see and reject. They do not forgive
   a wrong statement presented as fact.
5. **Local inference has its own failure mode: resource cost** (Firefox 141). A local model that warms the laptop
   while idle will be blamed, however private it is.
6. **AI as identity provokes; AI as a verb survives.** "Agentic OS", "AI-first" and "modern AI browser" each drew a
   backlash from the words alone. Microsoft's own fix for Notepad was to rename the Copilot button "writing tools".

---

## 3. Evidence that cuts against the popular narrative

The common story is that "users hate AI in apps". The evidence is more mixed, and the owner should know where it
cuts the other way.

- **Backlash rarely hurt revenue.** Microsoft's consumer Microsoft 365 revenue grew strongly after the Copilot price
  rise (26% in the quarter reported, mainly from revenue per user; subscribers up 7%) [10]. Duolingo's results were
  barely affected by the "AI-first" uproar [118]. Workspace (case 9) and Notion (case 26) kept their bundles. *But* a
  small, trust-based app does not have Microsoft's lock-in. The cost of a breach of trust for us is churn to a
  competitor, not a lawsuit we can absorb.
- **Much of the outrage was about perception, not practice.** Dropbox did not send files passively, and Vogels
  apologised [94]. Adobe's wording had barely changed [85]. Slack's models were de-identified [88]. Google said some
  AI Overview screenshots were fake [38]. The practical lesson is that **legibility** is part of the product: what we
  do must be easy to see and to verify.
- **Most people are not against AI; they want control.** In Pew's June 2025 survey (5,023 US adults), 50% were more
  concerned than excited about AI in daily life (up from 37% in 2021), 10% more excited, and 38% equally both. A
  majority wanted more control over how AI is used in their lives, and 76% said it is important to be able to tell
  AI-made content from human-made [139].
- **Opt-in AI is popular when chosen.** The repository's own programme notes say Obsidian's opt-in AI plugins have
  millions of downloads (`docs/design/PROGRAMME-v3.md:592`, citing a scout report; **not verified** here). Microsoft
  reported 15 million paid Microsoft 365 Copilot seats in January 2026 [140]. That sits alongside The Information's
  December 2025 report that some AI sales targets were lowered, which Microsoft disputed [141].
- **Polls against AI are self-selected.** DuckDuckGo's poll of about 175,000 votes was 90% "no AI", but it was open
  to anyone on the web, and DuckDuckGo said it could not separate its own users from other voters [142]. Its no-AI
  search page did see traffic triple, and in June 2026 the company made it easier to set as the default [142][143].
  This is a strong signal **for the privacy-minded cohort**, which is the cohort a local-first app attracts.
- **Users accept narrow, local, utility AI.** Vivaldi refuses generative AI but uses pre-made translation models that
  "don't rely on user data" [144]. Procreate's pledge was against *generative* AI [145]. Artists praised it ("Now THIS
  is how a company for artists supports artists") [145]. The objection is to AI as an imposed identity, not to every
  model.
- **Naming hurts.** In the WSU study (Cicek, Gursoy and Lu, *Journal of Hospitality Marketing & Management*, 2024,
  DOI 10.1080/19368623.2024.2368040), mentioning AI lowered purchase intent through lower emotional trust. The effect
  was stronger for high-risk products [146]. I saw only the press release and summaries, not the paper.
- **Some AI customer service works by the company's own measures.** Klarna says its bot matches humans on
  satisfaction. It still re-hired humans because of overall quality [136][138]. Company metrics can miss what
  customers value.

**Net:** the evidence does not say "no AI". It says to make AI **chosen, removable, legible, local in fact and
performance, and quiet**, and to keep it away from producing facts and money figures. That is close to what the
owner asked for, with stricter defaults than the sketch has.

---

## 4. What this means for a local-first productivity app

- Our audience overlaps with the people who reacted hardest (Firefox, Vivaldi, DuckDuckGo, privacy-minded users).
  Design for the person who **never** turns AI on; that person must not lose anything or be reminded.
- We have none of the cushions big companies have: no lock-in, no bundle to hide behind. A single "they turned AI on
  without asking" thread would do lasting damage.
- Our strengths answer the main objections directly: no cloud (privacy), no subscription tied to AI (price), and
  deterministic engines for numbers (wrong outputs). These strengths must be **demonstrable**: a network-off test,
  encrypted indexes, engine-computed previews, a visible off switch.
- Our two specific risks are **local resource cost** (case 31) and **acting in the user's space without consent**
  (cases 18 and 27). Agentic features must be invoked, previewed and undoable, and must never run in the background.

---

## 5. Rules for us

Each rule is testable. The cases in brackets motivate it.

1. **Off until asked, and updates never turn it on.** No model file, inference process or AI interface element exists
   until the user turns AI on in Settings. No update, migration or reinstall changes the AI setting. *Test:* install
   fresh, then upgrade from the previous version with AI off. Assert no model on disk, no inference process and the
   setting still off. Repeat with AI on and assert it stays on. (Cases 1, 10, 13, 16, 17, 22; heise's re-enable report
   in case 13.)
2. **One switch removes everything, for good, as often as wanted.** A single setting removes every AI surface,
   including future ones, from the interface and the DOM, with per-feature choices underneath. There is no limit on
   toggling. *Test:* with the switch off, DOM snapshots of the editor, sheets, databases, money, palette and Home contain
   zero AI affordances. Toggle 20 times and it works every time. A new feature cannot merge without a check that it
   honours the switch. (Cases 7, 14, 27, 32.)
3. **The app is complete without the model, and AI never changes the price.** No 1.0 feature moves behind AI. No plan
   or price depends on AI. If AI ever costs money, the option without AI is shown with equal weight wherever the AI
   option is. *Test:* the full 1.0 end-to-end suite passes with the model absent. Copy review for pricing screens.
   (Cases 2, 9, 15, 25, 26.)
4. **No AI chrome while idle.** There is no button, badge, sparkle, pinned item, panel, tab or hotkey that exists only
   to advertise AI. AI appears only inside a control the user has already opened, as an alternative way to fill it
   (for example a "describe it" field in the formula editor or the filter bar). *Test:* with AI on and nothing
   invoked, the count of AI-only elements on each idle screen is 0. (Cases 3, 4, 5, 6, 14, 15.)
5. **Content never leaves the device and never trains anything, and we say so in one sentence.** No clause in the
   terms grants a licence for machine learning. Any change touching content use is opt-in and shown as a plain-language
   diff. *Test:* the AI suite passes with networking disabled. A packet capture during AI use shows no traffic.
   Release checks lint the terms for "train", "machine learning" and "improve our models". (Cases 16, 17, 19, 20, 21,
   22, 23.)
6. **Local must also mean protected.** Any AI artefact (embeddings, caches, prompt history) is created only after
   opt-in, encrypted with the workspace key when the workspace is encrypted, excludes locked or secret pages, and is
   deleted with one action ("Remove model and data"). *Test:* after enabling AI on an encrypted workspace, no plaintext
   AI artefact is on disk. After removal, none remains at all. (Case 1.)
7. **Model text is never data.** Numbers, amounts, dates and categories reach records only through deterministic
   engines or through a visible, editable program (formula, filter, rule) that the user accepts. The model never
   answers tax or finance questions in prose. *Test:* architecture check that model output reaches write paths only
   through typed tool calls validated by Rust engines. There is no free-text-to-cell path. (Cases 8, 12, 28, 33, 34.)
8. **Mark AI-made text until a person accepts it, and keep provenance afterwards.** Suggestions are visually distinct,
   with a distinct accessible name, and an accepted suggestion is recorded in history as "suggested, accepted". *Test:*
   screenshot and accessibility-tree assertions. Page history shows provenance. (Cases 12, 28; Pew's 76% [139].)
9. **Nothing changes without a preview and an accept, and nothing leaves the workspace.** The model has no tools to
   send, share, publish, export, permanently delete or move money. Every mutating tool has a dry-run twin, and every
   accept is one labelled undo. *Test:* the tool registry is audited in CI against an allow-list. Each tool has a
   dry-run test. (Cases 18, 27, 28.)
10. **Earn each surface: low eagerness, with dismissals remembered.** The default eagerness is low. If a user dismisses
    the same kind of suggestion 3 times in a row on a surface, it stops on that surface until it is turned back on in
    Settings, and the user is told once where. Nothing proactive appears while typing, apart from ghost text the user
    has turned on. *Test:* unit tests for the dismissal counter. It is local only, with no telemetry. (Cases 5, 15;
    `../native/ambient-ux.md` §0.4 on eagerness.)
11. **Idle costs nothing.** With AI on but unused, CPU, memory and battery match AI off within a small budget (for
    example less than 1 percentage point of CPU at idle). The model unloads after a few minutes idle. No background
    inference runs on battery unless the user started a job. *Test:* add an idle-parity scenario to the existing
    desktop performance spec, with and without the model loaded. (Case 31.)
12. **Do not say "AI"; name the action.** No "AI", "Copilot", "agent", "agentic", "magic" or sparkle glyphs in
    interface strings, except in the one Settings page that explains the model and its cost. *Test:* a copy lint over
    `src/**` strings. (WSU study [146]; cases 3, 5, 30, 32.)
13. **Ship narrow, measured and removable.** Each AI feature sits behind its own flag, goes to opted-in testers first
    with a "preview" label, and must pass an acceptance-rate and error-rate gate before general release. A feature
    that fails is removed, not "improved in public". *Test:* the release checklist requires a recorded gate result per
    feature. (Cases 1, 12, 24, 29, 31.)
14. **When wrong, own it within days.** A changelog entry, a fix or an off switch in the next update. No blaming the
    user's question and no dismissing evidence. *Test:* an incident template exists and an emergency disable flag can
    be shipped in a point release. (Contrast cases 21, 23 and 24 with cases 2, 8, 14 and 33.)
15. **Never summarise or rewrite other people's words as theirs.** No AI summaries of imported email, web clips,
    shared pages or notifications. Summaries of the user's own content are labelled and link to the source passage.
    *Test:* the feature list contains no third-party summarisation. Summary components require a source link.
    (Cases 12, 29.)
16. **Do not take over keys or muscle memory.** AI never claims an existing key (Tab, Enter, arrows) or a global
    shortcut by default. Accept keys are configurable. *Test:* a keymap conflict test against
    `src/features/editor/extensions/keymap.ts` and the grid keymap. (Case 6. Tab already means code indent, table-cell
    move and list indent: `keymap.ts:428-438`.)
17. **Ask once, then never nag.** Outside Settings, the offer to turn AI on appears at most once, in context, with "Not
    now" given equal weight. It never appears in first run or onboarding, and never again after a decline. *Test:* an
    end-to-end check that after a decline no prompt reappears across restarts and updates. (Cases 2, 13, 15, 20.)
18. **Design for the person who never turns it on.** Every design review asks what the screen looks like and costs
    with AI off. That answer must be "exactly like 1.0". *Test:* visual regression baselines with AI off match 1.0.
    (Section 3: DuckDuckGo, Vivaldi, Firefox; Pew.)

---

## 6. The current sketch, judged

| Element of the sketch | Verdict | Reasons and conditions |
|---|---|---|
| **Grey ghost text while writing, accepted with Tab** | **Change** | Valuable only when grounded (a link to an existing page, a mention, a date, the next item in a list, a value from the workspace). Free prose continuation is the most "AI-shoved" pattern and the least valuable (`../native/ambient-ux.md` §0.5). It should be **off by default even after the model is downloaded**, switched on per surface, with low eagerness (rule 10). **Tab must not be the default accept key.** In this editor Tab already inserts spaces in code, moves between table cells and indents list items (`src/features/editor/extensions/keymap.ts:428-438`). A ghost appearing just as someone presses Tab to indent would silently insert text, which is exactly the loss of control in cases 6 and 18. Use a configurable key (for example → at the end of the line, or a modifier with →) and make any other key dismiss the ghost. Never in titles, money fields or locked pages. |
| **Suggested values for empty database fields** | **Change** | Only for select, multi-select, status, tag and relation fields, drawn from options that already exist. Shown as a chip **when the user focuses** the empty cell, never written until accepted, and never for number, money, date or free-text fields, which would be the model inventing facts (rule 7). "Fill this column" is an explicit command with a full preview (rule 9). Writing values into cells silently would repeat cases 7 and 18. |
| **Plain language in the filter bar produces a real, editable filter** | **Keep** | This is the model producing a visible, deterministic, editable program. None of the 34 cases involved an objection to transparent structure generation. Conditions: show the filter chips before applying; never invent property names; if zero rows match, say why; the filter bar works the same with AI off. |
| **Describe a calculation and get a formula, previewed with the engine's result before insert** | **Keep** | This is rule 7 in practice and the direct answer to case 33. Conditions: insert the formula, never a value; highlight the referenced ranges; show the result on real rows; when the request is ambiguous, show alternatives rather than guessing; record provenance on the cell (rule 8). |
| **Suggested categories for new transactions** | **Change** | Money is the highest-risk area (cases 33 and 34). Use deterministic rules first (payee history and the user's own rules). The model only **proposes a rule** ("Payee X to Groceries, always?"), shown in the import review step, never applied silently. "Uncategorised" stays a valid, unpunished state. Never infer sensitive categories (health, religion, politics) the user has not created, which would be the OneDrive lesson of unasked-for sensitive inference. A rules-only baseline must ship for people with AI off (rule 18). |
| **Bigger requests ("set up a project with a budget sheet and a task list") produce an in-place, previewed change set with one Confirm and one Undo** | **Keep, with changes** | The preview, one Confirm and one Undo pattern is right (rule 9). Change: it is **invoked only by the user** (command palette or context menu) and is never proactive. It has no persona, name or "agent" label (rule 12, case 3). It has hard limits: no deletes without a separate confirmation, nothing touching money accounts, nothing outside the workspace (case 27). The plan is a plain list, the diff is grouped by object, and undo survives a reload. |
| **Everything runs locally; nothing leaves the device** | **Keep, and make it provable** | Privacy was the most common objection (12 of 34). Strengthen it with rule 6 (encrypted, deletable AI artefacts; Recall shows that local alone is not enough), a network-off test, a one-sentence promise in the terms and Settings, and no telemetry of prompts or outputs (rule 5). |
| **AI stays off until the user chooses to download the model (1 to 3 GB)** | **Keep, with changes** | Correct default (rule 1). Change: never offer it during first run; offer at most once in context (rule 17). Before download, show disk, memory and battery cost. Download only on request, never via an update. "Remove model and data" frees everything. Performance parity at idle is a gate (rule 11, case 31). |
| *(missing)* **A global off switch** | **Add** | Firefox reached this after 70 days of backlash (case 32). Ship it on day one (rule 2). |
| *(missing)* **Provenance and visual marking** | **Add** | Apple added italics and a beta label only after the BBC complaint (case 12). Do it before launch (rule 8). |
| *(missing)* **Dismissal memory and eagerness controls** | **Add** | Rule 10. |
| *(missing)* **Release gates and a public changelog for AI behaviour** | **Add** | Rules 13 and 14. |
| *(implicit)* **Branding** | **Do not brand** | No sparkles, no "AI" labels, no named assistant in the interface. The model's name appears only in Settings, where its size and cost are explained (rule 12). |

---

## 7. Candidates not verified in this session (not counted; do not cite without checking)

The web-search budget ran out before these could be checked. They are listed from prior knowledge so the owner knows
the gaps. **None motivates a rule on its own.**

- Air Canada was held liable for its chatbot's wrong refund advice (*Moffatt v. Air Canada*, BC Civil Resolution
  Tribunal, February 2024). [U]
- New York City's MyCity chatbot advised businesses to break the law (reported by The Markup, March 2024). [U]
- Bing Chat ("Sydney") hostile replies led Microsoft to cap conversation length (February 2023). [U]
- Signal blocked Windows Recall from capturing its window (May 2025); Brave and AdGuard followed. Recall's general
  release date. [U]
- Users of the Meta AI app accidentally published private chats to its "Discover" feed (June 2025). [U]
- The class action against Otter.ai over its notetaker recording meetings without all participants' consent (August
  2025). [U] Highly relevant to agentic features if verified.
- Amazon removed Echo's "Do Not Send Voice Recordings" option ahead of Alexa+ (March 2025): local processing taken
  away. [U]
- The backlash to Mozilla's Firefox Terms of Use (February 2025) and its revisions. [U]
- SoundCloud's terms about AI training (May 2025) and the reversal. [U]
- Stack Overflow's OpenAI partnership and users deleting answers (May 2024). [U]
- Google Photos paused the "Ask Photos" rollout over quality and latency (June 2025). [U]
- The US consumer finance regulator's (CFPB) report on chatbots in consumer finance (June 2023): "doom loops" and wrong
  information. [U] Directly relevant to money features if verified.
- Gmail and Docs "Help me write" prompts as nagging, Grammarly, Samsung Galaxy AI and Opera: no verified case found
  before the budget ran out. [U]
- The UK ICO's notice to Snap over My AI (October 2023). [U]
- Whether Apple re-enabled news summaries, and in what form. [U]

---

## 8. Open questions

1. Did the Microsoft 365 Copilot app auto-install resume in June 2026, and in what form (case 4)?
2. Did YouTube ship the creator opt-out (case 18), and did GitHub ship the ability to block Copilot pull requests
   (case 27)?
3. What is the current posture of *Thele v. Google* (case 10) and of the European Commission's WhatsApp case (case 14)?
4. In Firefox 148, are individual AI features off by default (case 32)? Sources conflict.
5. Hard churn data is scarce: almost all evidence is press, forums and self-selected polls. Before building, test the
   rules with the owner's own users. For example: (a) do people with AI off notice anything; (b) what do testers who
   opted in accept, per surface?
6. Notion's bundling (case 26) and Workspace's (case 9) left little measurable backlash. Is that because the AI was
   useful, or because of lock-in? This matters if the owner ever considers charging for AI.

---

## 9. Sources

All accessed 2026-12-15 as search-result excerpts (primary hosts refused by the container's network proxy). Dates are
those of the article or statement.

1. ITPro, "Microsoft delays roll-out of Windows Recall feature after pressure from security community", Jun 2024. https://www.itpro.com/security/microsoft-delays-roll-out-of-windows-recall-feature-after-pressure-from-security-community
2. Computerworld, "Microsoft delays Recall launch amid privacy and security concerns", Jun 2024. https://www.computerworld.com/article/2147736/microsoft-delays-recall-launch-amid-privacy-and-security-concerns.html
3. Malwarebytes, "Microsoft Recall delayed after privacy and security concerns", Jun 2024. https://www.malwarebytes.com/pt-br/blog/news/2024/06/microsoft-recall-delayed-after-privacy-and-security-concerns ; SecurityWeek https://www.securityweek.com/microsoft-delaying-recall-feature-to-improve-security/amp/
4. TechTarget, "Microsoft's Recall changes might be too little, too late", Jun 2024. https://www.techtarget.com/cybersecurity/news/366588749/Microsofts-Recall-changes-might-be-too-little-too-late?amp=1
5. ACCC media release, "Microsoft in court for allegedly misleading millions of Australians over Microsoft 365 subscriptions", 27 Oct 2025. https://www.accc.gov.au/media-release/microsoft-in-court-for-allegedly-misleading-millions-of-australians-over-microsoft-365-subscriptions
6. Computerworld, "Microsoft sued in Australia over alleged deceptive Copilot bundling", Oct 2025. https://www.computerworld.com/article/4079323/microsoft-sued-in-australia-over-alleged-deceptive-copilot-bundling.html ; SiliconANGLE 27 Oct 2025 https://siliconangle.com/2025/10/27/australian-regulator-sues-microsoft-microsoft-365-copilot-pricing-notifications
7. Office-watch, "Microsoft 365 Subscribers 2026". https://office-watch.com/2026/microsoft-365-subscribers-2026/
8. Microsoft Source Asia, "An apology to our Microsoft 365 subscribers in Australia", 6 Nov 2025. https://news.microsoft.com/source/asia/2025/11/06/an-apology-to-our-microsoft-365-subscribers-in-australia/
9. The Register, "Microsoft apologizes for not explaining cheaper no-AI M365 plans…", 6 Nov 2025. https://www.theregister.com/2025/11/06/microsoft_copilot_m365_apology/ ; CX Today (refund glitch) https://www.cxtoday.com/crm/microsofts-refund-glitch-deepens-customer-trust-challenge-amid-australian-legal-action/ ; Computerworld https://www.computerworld.com/article/4085852/microsoft-issues-apology-for-misleading-microsoft-365-pricing-plans.html
10. Microsoft Investor Relations, FY2026 Q3 Productivity and Business Processes performance. https://www.microsoft.com/en-us/Investor/earnings/FY-2026-Q3/productivity-and-business-processes-performance
11. Office-watch, "How many consumers have Microsoft 365". https://office-watch.com/2026/how-many-consumers-have-microsoft-365/
12. Tom's Hardware, "Windows boss posts lacklustre response to agentic OS backlash", Nov 2025. https://www.tomshardware.com/software/windows/windows-boss-posts-lacklustre-response-to-agentic-os-backlash
13. Windows Latest, 14 Nov 2025. https://www.windowslatest.com/2025/11/14/windows-11-agentic-os-ai-upgrade-faces-backlash-microsoft-responds-by-closing-replies
14. The Register, "Windows boss defends 'agentic OS' push as users plead for reliability", 17 Nov 2025. https://www.theregister.com/2025/11/17/windows_agentic_os_feedback/
15. Windows Central, "Windows president confirms OS will become AI agentic, generates push back online". https://www.windowscentral.com/microsoft/windows-11/windows-president-confirms-os-will-become-ai-agentic-generates-push-back-online
16. Windows Central, "Windows president addresses current state of Windows 11 after AI backlash — 'We know we have a lot of work to do'". https://www.windowscentral.com/microsoft/windows-11/windows-president-addresses-current-state-of-windows-11-after-ai-backlash-we-know-we-have-a-lot-of-work-to-do
17. TechRadar, "Microsoft 365 Copilot will be automatically installed on 365 clients in October". https://www.techradar.com/pro/microsoft-365-copilot-will-be-automatically-installed-on-365-clients-in-october
18. Message Center MC1152323 (mirror with history). https://mc.merill.net/message/MC1152323
19. Microsoft Learn, "Frequently asked questions about deploying the Microsoft 365 Copilot app". https://learn.microsoft.com/microsoft-365/copilot/faq-deploy-microsoft-365-copilot-app
20. The Register, "Microsoft 365 pauses Copilot creep after admins cry foul", 18 Mar 2026. https://www.theregister.com/2026/03/18/automatic_deployment_copilot/
21. Computerworld, "Microsoft won't force Copilot in everywhere after all", Mar 2026. https://www.computerworld.com/article/4148210/microsoft-wont-force-copilot-in-everywhere-after-all.html ; BleepingComputer https://www.bleepingcomputer.com/news/microsoft/microsoft-stops-force-installing-the-microsoft-365-copilot-app/amp/
22. Pureinfotech, "Disable Copilot AI in Notepad on Windows 11". https://pureinfotech.com/disable-copilot-ai-notepad-windows-11/
23. gHacks, "Microsoft Removes Copilot Branding From Notepad in Windows 11, Replaces It With New 'Writing Tools' Menu", 10 Apr 2026. https://www.ghacks.net/2026/04/10/microsoft-removes-copilot-branding-from-notepad-in-windows-11-replaces-it-with-new-writing-tools-menu/
24. TechCrunch, "Microsoft rolls back some of its Copilot AI bloat on Windows", 20 Mar 2026. https://techcrunch.com/2026/03/20/microsoft-rolls-back-some-of-its-copilot-ai-bloat-on-windows
25. ITPro, "Microsoft is rolling back 'unnecessary' Copilot features on Windows", Mar 2026. https://www.itpro.com/software/windows/microsoft-is-rolling-back-unnecessary-copilot-features-on-windows ; Campus Technology 30 Mar 2026 https://campustechnology.com/articles/2026/03/30/microsoft-reduces-copilot-integrations-in-windows-11.aspx
26. Windows Central, "Microsoft finally begins removing Copilot from Notepad on Windows 11 — but the AI still persists". https://www.windowscentral.com/microsoft/windows-11/microsoft-finally-begins-removing-copilot-from-notepad-on-windows-11-but-the-ai-still-persists
27. Tom's Guide, "Microsoft starts removing Copilot from Windows 11 — I'm saying that sarcastically because it's clearly just lip service". https://www.tomsguide.com/computing/windows-operating-systems/microsoft-starts-removing-copilot-from-windows-11-im-saying-that-sarcastically-because-its-clearly-just-lip-service
28. Microsoft Support, "Understand updates to the Copilot key on Windows devices". https://support.microsoft.com/en-us/accessibility/windows/copilot/understand-updates-to-the-copilot-key-on-windows-devices
29. Tom's Hardware, "Microsoft now allows you to reprogram the Windows Copilot key, but there's a catch". https://www.tomshardware.com/software/windows/microsoft-now-allows-you-to-reprogram-the-windows-copilot-key-but-theres-a-catch
30. Microsoft Q&A, "Remap or disable 'Copilot' chatbot key on new Windows keyboards". https://learn.microsoft.com/en-us/answers/questions/4013165/remap-or-disable-copilot-chatbot-key-on-new-window
31. Business Standard, May 2026. https://www.business-standard.com/technology/tech-news/microsoft-copilot-key-reconfigure-control-update-126051900913_1.html ; TechRepublic https://techrepublic.com/article/news-windows-11-copilot-key-remapping
32. gHacks, 19 May 2026. https://ghacks.net/2026/05/19/microsoft-adds-option-to-remap-windows-11-copilot-key-back-to-right-ctrl-or-context-menu
33. PC Gamer, "Preview users have noticed OneDrive's AI-driven face recognition setting is opt-out and can only be turned off three times a year", Oct 2025. https://www.pcgamer.com/software/ai/preview-users-have-noticed-onedrives-ai-driven-face-recognition-setting-is-opt-out-and-can-only-be-turned-off-three-times-a-year
34. The Register, 13 Oct 2025. https://theregister.com/2025/10/13/microsoft_face_grouping_ondrive
35. Windows Central, "OneDrive's AI face scanning feature suggests it can only be disabled 3 times a year — but that doesn't seem right". https://www.windowscentral.com/microsoft/onedrives-ai-face-scanning-feature-suggests-it-can-only-be-disabled-3-times-a-year-but-that-doesnt-seem-right
36. Windows Report. https://windowsreport.com/?p=1474913
37. Android Headlines, Oct 2025. https://www.androidheadlines.com/2025/10/onedrive-face-recognition-three-times-year-limit.html
38. Google, Liz Reid, "AI Overviews: About last week", 30 May 2024. https://blog.google/products/search/ai-overviews-update-may-2024
39. TechCrunch, "Google admits its AI Overviews need work…", 31 May 2024. https://techcrunch.com/2024/05/31/google-admits-its-ai-overviews-need-work-but-were-all-helping-it-beta-test/
40. 404 Media, "Behind the Blog: Google's excuses and facing reality". https://www.404media.co/behind-the-blog-googles-excuses-and-facing-reality/
41. Google Workspace Updates, "Expanding Google AI to more of Google Workspace", Jan 2025. https://workspaceupdates.googleblog.com/2025/01/expanding-google-ai-to-more-of-google-workspace.html
42. 9to5Google, 15 Jan 2025. https://9to5google.com/2025/01/15/google-workspace-price-increase-2025/
43. TechRepublic, "Google Workspace Plans See Price Hike as Gemini AI Expands to All Tiers". https://www.techrepublic.com/article/google-workspace-gemini-pricing-plans/
44. ClassAction.org, "Thele v. Google LLC". https://classaction.org/news/thele-v.-google-llc
45. National Law Review, "Silent switch: new lawsuit alleges Google uses Gemini AI to secretly read Gmail, Chat…". https://natlawreview.com/article/silent-switch-new-lawsuit-alleges-google-uses-gemini-ai-secretly-read-gmail-chat
46. Insurance Journal, 12 Nov 2025. https://www.insurancejournal.com/news/national/2025/11/12/847215.htm
47. Bloomberg Law, "Google Beats Suit Over Data Tracking by Gemini AI Assistant". https://news.bloomberglaw.com/litigation/google-beats-suit-over-data-tracking-by-gemini-ai-assistant
48. PPC Land, "Google faces refiled Gemini Gmail suit after judge found no concrete harm". https://ppc.land/google-faces-refiled-gemini-gmail-suit-after-judge-found-no-concrete-harm/
49. Android Authority, "Gemini Apps Activity email July 7". https://www.androidauthority.com/gemini-apps-activity-email-july-7-3570651
50. Android Authority, "Google Gemini email clarification". https://www.androidauthority.com/google-gemini-email-clarification-3571115
51. Malwarebytes, "No thanks: Google lets its Gemini AI access your apps, including messages", Jul 2025. https://www.malwarebytes.com/de/blog/news/2025/07/no-thanks-google-lets-its-gemini-ai-access-your-apps-including-messages
52. The Register, 17 Dec 2024. https://www.theregister.com/2024/12/17/apple_intelligence_bbc_complaint
53. 9to5Mac, 13 Dec 2024. https://9to5mac.com/2024/12/13/apple-intelligence-summary-luigi-mangione/
54. TechSpot, "Journalism group urges Apple disable AI summaries after…". https://techspot.com/news/106034-journalism-group-urges-apple-disable-ai-summaries-after.html
55. The Register, 7 Jan 2025. https://www.theregister.com/2025/01/07/apple_responds_bbc_complaint/
56. TechCrunch, "Apple pauses AI notification summaries for news after generating false alerts", 16 Jan 2025. https://techcrunch.com/2025/01/16/apple-pauses-ai-notification-summaries-for-news-after-generating-false-alerts
57. MacRumors, "iOS 18.3 Temporarily Removes Notification Summaries for News", 16 Jan 2025. https://www.macrumors.com/2025/01/16/ios-18-3-news-notifications-removed/
58. MacRumors, "macOS Sequoia 15.3 and iOS 18.3 Enable Apple Intelligence Automatically", 21 Jan 2025. https://www.macrumors.com/2025/01/21/macos-sequoia-15-3-apple-intelligence-opt-out
59. 9to5Mac, 21 Jan 2025. https://9to5mac.com/2025/01/21/ios-18-3-automatically-enables-apple-intelligence-requires-opt-out-to-disable/
60. The Register, 22 Jan 2025. https://www.theregister.com/2025/01/22/apple_intelligence_enabled/
61. heise online, "iOS 18.3.1 and macOS 15.3.1: Updates turn deactivated Apple AI back on". https://heise.de/-10278842
62. TechRadar, "WhatsApp users fume over new Meta AI button that you can't remove". https://www.techradar.com/computing/websites-apps/whatsapp-users-fume-over-new-meta-ai-button-that-you-cant-remove-heres-what-it-does
63. 9to5Mac, "Anger as Meta AI chatbot added to WhatsApp, raising privacy fears", 24 Apr 2025. https://9to5mac.com/2025/04/24/anger-as-meta-ai-chatbot-added-to-whatsapp-raising-privacy-fears/
64. Euronews, 11 May 2025. https://www.euronews.com/2025/05/11/metas-new-optional-ai-chatbot-in-apps-like-whatsapp-is-proving-controversial-heres-why
65. AGCM press releases, case A576 (Jul, Nov, Dec 2025). https://en.agcm.it/en/media/press-releases/2025/7/A576 ; https://en.agcm.it/en/media/press-releases/2025/11/A576 ; https://en.agcm.it/en/media/press-releases/2025/12/A576
66. The Register, "Italy says Meta may be violating law with AI in WhatsApp", 30 Jul 2025. https://www.theregister.com/2025/07/30/italy_investigating_meta_for_forcing/
67. European Commission, "Commission opens antitrust investigation into Meta's new policy regarding AI providers' access to WhatsApp", 4 Dec 2025. https://digital-strategy.ec.europa.eu/en/news/commission-opens-antitrust-investigation-metas-new-policy-regarding-ai-providers-access-whatsapp
68. Euronews, 4 Dec 2025. https://www.euronews.com/2025/12/04/eu-commission-hits-meta-with-antitrust-probe-despite-us-pressure ; The Register, 9 Feb 2026 https://www.theregister.com/2026/02/09/brussels_eyes_crowbar_for_metas/
69. TechRadar, "WhatsApp says forcing blue Meta AI circle on everyone is a 'good thing' despite fierce backlash". https://www.techradar.com/computing/websites-apps/whatsapp-says-forcing-blue-meta-ai-circle-on-everyone-is-a-good-thing-despite-fierce-backlash
70. TechCrunch, "Snapchat sees spike in 1-star reviews as users pan the 'My AI' feature, calling for its removal", 24 Apr 2023. https://techcrunch.com/2023/04/24/snapchat-sees-spike-in-1-star-reviews-as-users-pan-the-my-ai-feature-calling-for-its-removal
71. 9to5Mac, 24 Apr 2023. https://9to5mac.com/2023/04/24/snapchat-my-ai-pinned-to-feed-update/ ; BGR https://www.bgr.com/tech/you-have-to-pay-to-get-rid-of-snapchats-new-my-ai-chatbot/
72. TechCrunch, "LinkedIn scraped user data for training before updating its terms of service", 18 Sep 2024. https://techcrunch.com/2024/09/18/linkedin-scraped-user-data-for-training-before-updating-its-terms-of-service
73. The Register, 19 Sep 2024. https://www.theregister.com/2024/09/19/linkedin_ai_data_access/
74. ICO, "Our statement on changes to LinkedIn AI data policy", 20 Sep 2024. https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/2024/09/our-statement-on-changes-to-linkedin-ai-data-policy/
75. TechCrunch, "LinkedIn has stopped grabbing UK users' data for AI", 20 Sep 2024. https://techcrunch.com/2024/09/20/linkedin-has-stopped-grabbing-u-k-users-data-for-ai/
76. Malwarebytes, "LinkedIn will use your data to train its AI unless you opt out now", Sep 2025. https://www.malwarebytes.com/fr/blog/news/2025/09/linkedin-will-use-your-data-to-train-its-ai-unless-you-opt-out-now
77. Data Protection Commission (Ireland), "DPC welcomes X's agreement to suspend its processing of personal data for the purpose of training AI tool Grok", Aug 2024. https://dataprotection.ie/en/news-media/press-releases/dpc-welcomes-xs-agreement-suspend-its-processing-personal-data-purpose-training-ai-tool-grok
78. TechCrunch, 8 Aug 2024. https://techcrunch.com/2024/08/08/elon-musks-x-agrees-to-pause-eu-data-processing-for-training-grok/
79. Irish Times, 8 Aug 2024. https://www.irishtimes.com/business/2024/08/08/x-stopped-using-eu-user-data-to-train-its-ai-tool-dpc-says/
80. Bloomberg, "Musk's X Bows to EU Data Protection Demands on Grok AI Scraping", 4 Sep 2024. https://www.bloomberg.com/news/articles/2024-09-04/musk-s-x-bows-to-eu-data-protection-demands-on-grok-ai-scraping ; Engadget https://www.engadget.com/big-tech/x-wont-train-grok-on-eu-users-public-posts-155438606.html
81. heise online, "Suspected GDPR violations: Irish data protectionists examine AI model Grok", 2025. https://heise.de/-10350155
82. NBC News, "YouTube addresses creators' concerns that it secretly used AI to edit some videos", Aug 2025. https://www.nbcnews.com/tech/tech-news/youtube-dismisses-creators-concerns-secretly-used-ai-edit-videos-rcna227096
83. Tubefilter, 25 Aug 2025. https://www.tubefilter.com/2025/08/25/youtube-machine-learning-generative-ai-upscaling-shorts/
84. TechRadar, "YouTube admits it's been enhancing videos behind the scenes with machine learning". https://www.techradar.com/ai-platforms-assistants/youtube-admits-its-been-enhancing-videos-behind-the-scenes-with-machine-learning ; PC World https://www.pcworld.com/article/2889548/google-secretly-enhanced-youtube-shorts-videos-with-ai-filters.html
85. Adobe blog, "Updating Adobe's Terms of Use", 10 Jun 2024. https://blog.adobe.com/en/publish/2024/06/10/updating-adobes-terms-of-use
86. Malwarebytes, "Adobe clarifies Terms of Service change, says it doesn't train AI on customer content", Jun 2024. https://www.malwarebytes.com/blog/news/2024/06/no-ai-training-in-newly-distrusted-terms-of-service-adobe-says ; Inc. https://inc.com/brian-contreras/ouch-adobe-just-got-dragged-on-social-media-over-a-boring-terms-of-service-update.html
87. Axios, "Adobe codifies pledge not to train AI on customer data", 18 Jun 2024. https://www.axios.com/2024/06/18/adobe-ai-customer-data-training
88. Slack, "Privacy principles: search, learning and artificial intelligence". https://slack.com/trust/data-management/privacy-principles
89. TechRadar, "Slack is training its machine learning on your chat behavior — unless you opt out via email". https://techradar.com/pro/slack-is-training-its-ai-models-on-your-chats-unless-you-opt-out-in-a-tricky-way
90. The Register, 20 May 2024. https://www.theregister.com/2024/05/20/slack_ts_and_cs_update/ ; Computerworld https://www.computerworld.com/article/2114741/slack-updates-ai-privacy-principles-after-user-backlash.html/amp/ ; SecurityWeek https://www.securityweek.com/user-outcry-as-slack-scrapes-customer-data-for-ai-model-training/
91. TechCrunch, 8 Aug 2023. https://techcrunch.com/2023/08/08/zoom-data-mining-for-ai-terms-gdpr-eprivacy/
92. NBC News, "Zoom addresses privacy concerns raised by AI data collection language in terms of service", Aug 2023. https://www.nbcnews.com/tech/innovation/zoom-ai-privacy-tos-terms-of-service-data-rcna98665
93. ITPro, "Zoom rejects claims AI training policy is mandatory after users vent confusion". https://www.itpro.com/technology/artificial-intelligence/zoom-rejects-claims-ai-training-policy-is-mandatory-after-users-vent-confusion
94. The Register, 15 Dec 2023. https://www.theregister.com/2023/12/15/dropbox_ai_training/
95. gHacks, 14 Dec 2023. https://www.ghacks.net/2023/12/14/is-dropbox-sending-user-data-to-openai-heres-how-you-can-opt-out-of-it/
96. The Stack. https://thestack.technology/dropbox-openai-ai-toggle-werner-privacy ; Benzinga https://drupal-cloudfront.benzinga.com/news/23/12/36298097/dropbox-ceo-denies-sharing-user-data-with-openai-but-the-option-to-disable-ai-search-is-now-hidden
97. Malwarebytes, "WeTransfer walks back clause that said it would train AI on your files", Jul 2025. https://www.malwarebytes.com/de/blog/news/2025/07/wetransfer-walks-back-clause-that-said-it-would-train-ai-on-your-files ; City AM https://www.cityam.com/?p=2348611
98. PetaPixel, 16 Jul 2025. https://petapixel.com/2025/07/16/wetransfer-changes-policy-after-concern-it-could-train-ai-on-users-photos ; The Register, 18 Jul 2025 https://www.theregister.com/2025/07/18/llm_products_terms_of_service/
99. TechCrunch, "Figma disables its AI design feature that appeared to be ripping off Apple's Weather app", 2 Jul 2024. https://techcrunch.com/2024/07/02/figma-disables-its-ai-design-feature-that-appeared-to-be-ripping-off-apples-weather-app
100. 404 Media. https://404media.co/figma-disables-ai-app-design-tool-after-it-copied-apples-weather-app ; The Register, 3 Jul 2024 https://www.theregister.com/2024/07/03/figma_plagiarizes_apple/
101. 9to5Mac, "Figma explains why AI kept making copies of Apple's Weather app", 19 Jul 2024. https://9to5mac.com/2024/07/19/figma-explains-why-ai-kept-making-copies-of-apples-weather-app/
102. TechCrunch, "Canva has increased prices for its Teams product", 3 Sep 2024. https://techcrunch.com/2024/09/03/canva-has-increased-prices-for-its-teams-product
103. Fortune, 3 Sep 2024. https://fortune.com/2024/09/03/canva-hiking-teams-subscription-prices-ai-features/
104. ITPro. https://www.itpro.com/technology/artificial-intelligence/canva-talked-up-its-new-ai-features-then-hiked-prices-by-over-300-but-the-company-says-the-increase-is-worth-it ; Entrepreneur https://entrepreneur.com/business-news/canva-says-300-percent-price-increase-is-for-new-ai-features/479296
105. Notion help, "Understanding Notion's pricing changes" (copy). https://miamoore.net/help/2025-pricing-changes
106. Engadget, "Notion AI can transcribe conversations and write reports, but it'll cost you". https://www.engadget.com/ai/notion-ai-can-transcribe-conversations-and-write-reports-but-itll-cost-you-130018464.html
107. Socket, "OSS maintainers demand ability to block Copilot-generated issues and PRs". https://socket.dev/blog/oss-maintainers-demand-ability-to-block-copilot-generated-issues-and-prs
108. The Register, "Let us git rid of it, angry GitHub users say of forced Copilot features", 5 Sep 2025. https://www.theregister.com/2025/09/05/github_copilot_complaints/
109. TechRadar, "Angry GitHub users want to ditch Copilot features 'forced' upon them". https://www.techradar.com/pro/angry-github-users-want-to-ditch-copilot-features-forced-upon-them
110. The Register, "GitHub ponders kill switch for pull requests to stop AI slop", 3 Feb 2026. https://www.theregister.com/2026/02/03/github_kill_switch_pull_requests_ai/
111. Fortune, "Customer support AI Cursor went rogue". https://fortune.com/article/customer-support-ai-cursor-went-rogue/
112. eWeek, "AI Chatbot Gone Rogue: Cursor Users Misled by Fabricated Policy". https://www.eweek.com/news/cursor-ai-chatbot-hallucination-fake-policy
113. Deccan Herald. https://www.deccanherald.com/amp/story/technology%2Fai-goes-haywire-invents-its-own-policy-after-users-get-mysteriously-logged-out-3501674 ; AI Incident Database https://incidentdatabase.ai/entities/cursor-login-system/
114. TechCrunch, "Wikipedia pauses AI-generated summaries pilot after editors protest", 11 Jun 2025. https://techcrunch.com/2025/06/11/wikipedia-pauses-ai-generated-summaries-pilot-after-editors-protest
115. 404 Media. https://www.404media.co/wikipedia-pauses-ai-generated-summaries-after-editor-backlash/
116. PC Gamer. https://www.pcgamer.com/software/ai/wikipedia-pauses-ai-summary-experiment-after-editors-say-it-would-do-immediate-and-irreversible-harm-to-our-readers-and-to-our-reputation-as-a-decently-trustworthy-and-serious-source
117. Fortune, 24 May 2025. https://fortune.com/2025/05/24/duolingo-ai-first-employees-ceo-luis-von-ahn/
118. TechCrunch, "Duolingo CEO says controversial AI memo was misunderstood", 17 Aug 2025. https://techcrunch.com/2025/08/17/duolingo-ceo-says-controversial-ai-memo-was-misunderstood
119. heise online, "AI thirst rather than AI first: Duolingo boss rows back". https://heise.de/-10590138
120. Fortune, 18 Aug 2025. https://fortune.com/2025/08/18/duolingo-ceo-admits-controversial-ai-memo-did-not-give-enough-context-insists-company-never-laid-off-full-time-employees/
121. Simon Willison, 26 May 2025. https://simonwillison.net/2025/May/26/luis-von-ahn-on-linkedin/
122. The Register, "Some users report their Firefox browser is scoffing CPU power", 13 Aug 2025. https://www.theregister.com/2025/08/13/firefox_ai_scoffing_power/
123. Tom's Hardware, "New local AI integration into Firefox spurs complaints…". https://www.tomshardware.com/tech-industry/artificial-intelligence/new-local-ai-integration-into-firefox-spurs-complaints-of-cpu-going-nuts-chip-and-power-spikes-plague-new-version-141-x
124. gHacks, 11 Aug 2025. https://www.ghacks.net/2025/08/11/firefox-users-say-that-smart-tab-grouping-is-using-too-much-cpu-battery/ ; Bugzilla 1982278 https://bugzilla.mozilla.org/show_bug.cgi?id=1982278
125. TechSpot, "Firefox will add an AI 'kill switch' after community pushback". https://www.techspot.com/news/110668-firefox-add-ai-kill-switch-after-community-pushback.html
126. TechRadar, "Firefox responds to AI backlash by promising a 'kill switch'…". https://www.techradar.com/computing/firefox-responds-to-ai-backlash-by-promising-a-kill-switch-for-turning-off-controversial-new-features
127. TechPowerUp, 18 Dec 2025. https://www.techpowerup.com/344245/firefox-dev-clarifies-new-ai-feature-killswitch-i-hope-we-can-re-gain-your-trust-here ; gHacks 22 Dec 2025 https://www.ghacks.net/2025/12/22/firefox-adds-ai-but-mozilla-promises-a-full-off-switch/
128. Mozilla blog, "AI controls are coming to Firefox", 2 Feb 2026. https://blog.mozilla.org/en/firefox/ai-controls/
129. The Register, "Firefox makes AI optional, like it probably should have been all along", 3 Feb 2026. https://www.theregister.com/2026/02/03/firefox_ai_kill_switch/
130. Mozilla Support, "Block generative AI features with Firefox AI controls". https://support.mozilla.org/kb/firefox-ai-controls
131. TechSpot, "Firefox 148 rolls out promised AI kill switch". https://www.techspot.com/news/111453-firefox-148-rolls-out-promised-ai-kill-switch.html ; PCWorld https://www.pcworld.com/article/3210537/disable-all-ai-features-in-firefox-with-just-one-click.html ; Privacy Guides, 27 Feb 2026 https://www.privacyguides.org/news/2026/02/27/firefox-148-releases-with-promised-ai-killswitch-feature.md
132. CPA Practice Advisor, "Why your business shouldn't rely on AI-powered tax prep advice", Mar 2024. https://www.cpapracticeadvisor.com/2024/03/12/why-your-business-shouldnt-rely-on-ai-powered-tax-prep-advice/102491/
133. NYSSCPA, "Tech columnist: TurboTax and H&R Block chatbots are unhelpful or wrong much of the time", 7 Mar 2024. https://nysscpa.org/news/1046937-tech-columnist-turbotax-and-hr-block-chatbots-are-unhelpful-or-wrong-much-of-the-time-2024-03-07
134. Accounting Today, "Intuit, H&R Block tax AIs critiqued on accuracy". https://www.accountingtoday.com/news/intuit-h-r-block-tax-ais-critiqued-on-accuracy-of-answers-many-inaccurate
135. AOL/Business Insider, "Klarna's AI replaced 700 workers. It now wants some of them back…". https://www.aol.com/klarna-ai-replaced-700-workers-210647896.html
136. Bloomberg, "Klarna turns from AI to real-person customer service", 8 May 2025. https://www.bloomberg.com/news/articles/2025-05-08/klarna-turns-from-ai-to-real-person-customer-service
137. Entrepreneur. https://www.entrepreneur.com/business-news/klarna-ceo-reverses-course-by-hiring-more-humans-not-ai/491396
138. TechCrunch, "Klarna CEO says company will use humans to offer VIP customer service", 4 Jun 2025. https://techcrunch.com/2025/06/04/klarna-ceo-says-company-will-use-humans-to-offer-vip-customer-service ; CMSWire https://www.cmswire.com/contact-center/klarna-ceo-were-giving-ai-more-customer-service-work-not-less/
139. Pew Research Center, "How Americans View AI and Its Impact on People and Society", 17 Sep 2025 (survey June 2025, n = 5,023). https://www.pewresearch.org/science/2025/09/17/how-americans-view-ai-and-its-impact-on-people-and-society/
140. TechCrunch, "Satya Nadella insists people are using Microsoft's Copilot AI a lot", 29 Jan 2026. https://techcrunch.com/2026/01/29/satya-nadella-insists-people-are-using-microsofts-copilot-ai-a-lot
141. Yahoo Finance (Reuters), "Microsoft denies report of lowering targets for AI software sales growth", Dec 2025. https://finance.yahoo.com/news/microsoft-lowers-ai-software-sales-141531121.html
142. TechSpot, "Nine out of ten DuckDuckGo users don't want AI…", Jan 2026. https://www.techspot.com/news/111091-nine-out-ten-duckduckgo-users-dont-want-ai.html ; PC Gamer https://www.pcgamer.com/uk/gaming-industry/traffic-to-duckduckgos-proudly-no-ai-search-page-has-tripled-since-latest-google-ai-search-update/
143. TechCrunch, "DuckDuckGo makes its no-AI search engine easier to access as its traffic booms", 1 Jun 2026. https://techcrunch.com/2026/06/01/duckduckgo-makes-its-no-ai-search-engine-easier-to-access-as-its-traffic-booms/
144. The Register, "Not in my browser! Vivaldi capo doubles down on generative AI ban", 28 Aug 2025. https://www.theregister.com/2025/08/28/vivaldi_capo_doubles_down_on/ ; gHacks https://www.ghacks.net/2025/08/29/vivaldi-says-no-to-ai-features/
145. TechCrunch, "Procreate takes a stand against generative AI…", 19 Aug 2024. https://techcrunch.com/2024/08/19/procreate-takes-a-stand-against-generative-ai-vows-to-never-incorporate-the-tech-into-its-products
146. Washington State University, "Using the term 'artificial intelligence' in product descriptions reduces purchase intentions", 30 Jul 2024. https://news.wsu.edu/press-release/2024/07/30/using-the-term-artificial-intelligence-in-product-descriptions-reduces-purchase-intentions/ . Paper: Cicek, Gursoy and Lu, *Journal of Hospitality Marketing & Management* (2024), DOI 10.1080/19368623.2024.2368040.

Repository references (read only): `src/features/editor/extensions/keymap.ts:428-438` (Tab and Shift-Tab bindings);
`docs/design/PROGRAMME-v3.md:592` (the earlier decision to kill local AI for 1.0, citing Circana's 35% figure and
Obsidian's opt-in AI plugins, neither re-verified here).

---

## 10. Notes for the main session

- **Memory used:** none. The memory index lists one project note about the 1.0 pause, which does not bear on this
  task. It was not opened.
- **Worth remembering (from this session):**
  - Most news and primary hosts are refused by this container's proxy; only search excerpts were available. The shared
    web-search budget (200 per turn across all agents) ran out during this task, so a follow-up turn is needed to verify
    the candidates in §7.
  - The editor binds Tab and Shift-Tab to code indent, table-cell move and list indent (`keymap.ts:428-438`), so ghost
    text must not take Tab as its accept key by default.


---

## Fact-check (skeptical review, 2026-12-15)

Scope: the 25 claims that the rules (§5) and the sketch verdicts (§6) lean on most. Each was checked for dates, what the
company actually did, exact quotes, survey numbers, study findings, regulatory facts and later reversals. Nothing above
this section was edited.

### How this check was done, and its limits

- **No new web searches were possible.** The shared web-search budget for this turn (200 calls across all agents) was
  already used up when this check started, so every search was refused. Most news, regulator and survey hosts are also
  refused by the container's proxy (pewresearch.org did not even resolve).
- Evidence used instead, strongest first:
  1. **Primary pages fetched directly:** Microsoft Investor Relations quarterly pages on microsoft.com (FY2025 Q1 to
     FY2026 Q3) and two arXiv abstracts.
  2. **Independent search excerpts gathered by the sibling critics** for overlapping events, with their sources:
     `trust-privacy-resources.md` and `respected-patterns.md` in this folder.
  3. **The raw search output the critic actually received**, extracted from the critic's transcript into
     `work-backlash-cases/fc/searches.txt`. This shows whether each claim matches what the critic saw (no drift,
     misquote or overreach). It is **not** independent confirmation.
  4. **The repository** (read only) for the keymap claim.
  5. **Prior knowledge** up to mid-2026, marked **[PK]**. It is used only to flag likely errors or gaps, never to
     confirm anything.
- The GitHub discussion could not be opened, because this session's GitHub access is bound to its own repository. The
  critic's `dl/gh159749.html` holds only that error message, not the discussion.
- **Status legend.** **confirmed**: matches a primary page or two independent sets of excerpts, and nothing
  contradicts it. **corrected**: the core fact holds, but a detail, a later development or an inference drawn from it is
  wrong or missing. **refuted**: wrong. **unverifiable**: could not be checked here.

### Verdicts

| # | Claim in this file | Status | Evidence and correction |
|---|---|---|---|
| 1 | Recall: made opt-in, Windows Hello required and index encrypted on 7 Jun 2024; pulled from the 18 Jun launch into the Insider programme; Kevin Beaumont called it a "security nightmare" (case 1). | confirmed (quote attribution unverifiable) | The dates and changes agree across the critic's excerpts and the sibling's (`trust-privacy-resources.md` §2.1; `respected-patterns.md` E4, which also quotes Brad Smith: "It's a great lesson"). The exact phrase "security nightmare" is attributed to Beaumont in only one search summary. The sibling's excerpt says Beaumont showed the database was a plain SQLite file. **Missing later history:** Signal (May 2025), and Brave and AdGuard (Jul 2025), now block Recall by default (Signal blog https://signal.org/blog/signal-doesnt-recall/ ; Engadget, via the sibling). Recall reached general release on Copilot+ PCs in April 2025 [PK]. |
| 2 | ACCC sued on 27 Oct 2025 for about 2.7M subscribers. Personal rose from A$109 to A$159 and Family from A$139 to A$179. Classic plans were shown only to people cancelling. Microsoft apologised on 6 Nov 2025 and offered refunds for switching by 31 Dec 2025 (case 2). | confirmed | The excerpts quote the ACCC release and Microsoft's apology. Refunds are backdated to the first renewal after 30 Nov 2024. Heise gives about 30% for the rise, on a different basis. The outcome of the court case after Nov 2025 is unverifiable. |
| 3 | Microsoft 365 consumer revenue up 26% (+$476M), mainly from revenue per user, with subscribers up 7%, in FY2026 Q3. Backlash did not shrink the business (case 2, §3). | confirmed, with a nuance missing | **Checked on the primary page** (microsoft.com FY-2026-Q3, fetched 2026-12-15): "Microsoft 365 Consumer products and cloud services revenue increased $476 million or 26%". Consumer cloud revenue grew 33%, "driven by growth in revenue per user and Microsoft 365 Consumer subscriber growth of 7%". The quarter label is right (Jan to Mar 2026). FY2026 Q1 was +28% and Q2 +27%. **Missing nuance:** on the same pages, subscriber growth fell from 10% in FY2025 Q1 and Q2 (before the US price rise) to 6–7% across FY2026. Revenue rose because prices rose. It does not show that subscribers wanted Copilot. |
| 4 | 20 Mar 2026: "we are reducing unnecessary Copilot entry points, starting with apps like Snipping Tool, Photos, Widgets and Notepad". Notepad's button was renamed "writing tools" (April 2026), so the feature "survived when it was described as an action" (case 5, §2.4.6). | corrected | The quote and the rename match the excerpts (TechCrunch; gHacks and Notebookcheck, 10 Apr 2026). **The inference is unsupported.** The rename was an Insider-build change, critics called it cosmetic (Tom's Guide: "lip service"), and nothing shows it changed how users received the feature. Changes to Paint were not confirmed. |
| 5 | "Windows is evolving into an agentic OS" (10 Nov 2025); replies turned off; Davuluri: "We know we have a lot of work to do" (case 3). | confirmed, with caveats | The date and the closed replies are in the excerpts. The quote appears only in a Windows Central headline. "Not one positive reply out of 487" is Windows Latest's count alone; Windows Central reported a handful of positive replies. |
| 6 | Microsoft 365 Copilot app auto-install (MC1152323): paused for Dec 2025, rescheduled for June 2026, with the EEA excluded (case 4). | confirmed to March 2026 | Matches the excerpts. Whether it resumed in June 2026 is unverifiable. Microsoft gave no legal basis for the EEA exclusion, so "a choice, not a technical necessity" is the critic's inference. |
| 7 | OneDrive face grouping could be turned off only three times a year (case 7). | confirmed (preview only) | PC Gamer, The Register and Windows Central excerpts; Microsoft declined to explain the limit. Windows Report says it can be turned off freely on the web. This was a preview feature, not a general release. |
| 8 | *Thele v. Google* counts as a court acting over AI switched on by default (case 10; §0 item 2; R3 tier in §2.2). | corrected | The filing is confirmed (N.D. Cal., 5:25-cv-09704, Nov 2025). But Bloomberg Law's headline is "Google Beats Suit Over Data Tracking by Gemini AI Assistant", and PPC Land reports a suit "refiled ... after judge found no concrete harm". So far the court has dismissed the first complaint. The case shows litigation risk, not a court finding against the practice. |
| 9 | Apple: false BBC summary on 13 Dec 2024. The iOS 18.3 beta (16 Jan 2025) turned summaries off for News and Entertainment, set them in italics and marked the feature beta. Whether summaries came back is "not verified" (case 12, §7). | corrected (later reversal missing) | The facts are confirmed. **The return was found by the sibling:** summaries came back in iOS 26 beta 4 (22 Jul 2025), opt-in per category, in italics, labelled "Summarized by Apple Intelligence", with a way to report problems (MacRumors https://www.macrumors.com/2025/07/22/ios-26-beta-4-notification-summaries/ ; 9to5Mac https://9to5mac.com/2025/07/24/heres-what-apple-intelligence-summarized-news-notifications-look-like-on-ios-26 ; `respected-patterns.md` E2). RSF said the January change "doesn't fix the problem at all". |
| 10 | Apple Intelligence was switched on by default in iOS 18.3 and macOS 15.3; heise says 18.3.1 switched it back on after users turned it off (case 13). | confirmed (re-enable unverifiable) | Several outlets confirm the default change. The re-enable report is heise alone, with no Apple statement. |
| 11 | Regulators acted against Meta AI in WhatsApp because it could not be removed: AGCM case A576 (Jul 2025, widened Nov 2025, interim measures 24 Dec 2025) and the European Commission (4 Dec 2025, Statement of Objections reported Feb 2026) (case 14; summary). | corrected | Only the AGCM's July 2025 opening concerned Meta AI being placed in WhatsApp without users asking. The November widening, the 24 Dec 2025 interim measures, the Commission's case and the reported Statement of Objections all concern WhatsApp Business terms that **shut rival AI chatbot providers out**. They are competition cases on behalf of other companies, not on users' right to remove Meta AI. The noyb quote and WhatsApp's "entirely optional" match the excerpts. |
| 12 | Snapchat My AI: Sensor Tower average US rating 1.67 with 75% one-star, against 3.05 and 35% in Q1 2023; Apptopia counted three times the usual one-star ratings on 20 Apr 2023; removal only with Snapchat+ at $3.99 a month (case 15). | confirmed | TechCrunch excerpt. It also notes that five-star reviews spiked at the same time, many of them complaining about My AI. **Missing [PK]:** the UK ICO issued a preliminary enforcement notice to Snap in Oct 2023 over My AI's risk assessment and closed the matter in May 2024 after Snap revised it. That is a regulator acting on a pushed chatbot, outside the file's three categories. Unverified here. |
| 13 | LinkedIn trained on member data by default (noticed 18 Sep 2024); on 20 Sep 2024 the ICO said LinkedIn had suspended UK training (case 16). | corrected (later reversal missing) | Both facts are confirmed. **The suspension did not hold.** The ICO updated its page on 23 Sep 2025 to say LinkedIn had decided to resume. LinkedIn began using EU and UK member data in Nov 2025, on a legitimate-interest basis with opt-out. The Irish DPC's statement of 7 Nov 2025 says it has not approved the training or found it compliant (`trust-privacy-resources.md` refs 7–9). A regulator delayed default-on training by about a year; it did not stop it. |
| 14 | X/Grok: the DPC went to the High Court; on 8 Aug 2024 X suspended processing of EU posts from 7 May to 1 Aug 2024; the commitment became permanent in Sep 2024 (case 17). | confirmed | The DPC release is quoted in the excerpts. The permanent commitment rests on Bloomberg and Engadget only. X said less than 0.001% of EU posts were used, which is X's own figure. A related case is missing: Meta paused EU training in Jun 2024 at the DPC's request and resumed on 27 May 2025 with an objection form (`trust-privacy-resources.md` refs 1–5). |
| 15 | YouTube: "We're running an experiment on select YouTube Shorts that uses image enhancement technology to sharpen content. These enhancements are not done with generative AI." (case 18). | confirmed | The quote matches the excerpt word for word. Complaints date from at least June 2025, and Rhett Shull's video from 15 Aug 2025. Whether the promised opt-out shipped is unverifiable. |
| 16 | Fast reversals and their quotes. Zoom: note added 7 Aug 2023, terms rewritten 11 Aug. Adobe: "We don't train generative AI on customer content" (10 Jun 2024), terms changed 18 Jun. WeTransfer: "We do not use machine learning or any form of AI to process content shared via Wetransfer" (Jul 2025). Figma: disabled 2 Jul 2024. Wikipedia: started 2 Jun, paused 11 Jun 2025, "Yuck". Cursor: "incorrect response from a front-line AI support bot". Klarna: "a too predominant evaluation factor" (cases 19, 21, 23, 24, 28, 29, 34). | confirmed | All match the excerpts. Caveats: Zoom's clause dates from March 2023, and sources differ on when it took effect. Most outlets credit co-founder Michael Truell with the Cursor apology, but one says "a Cursor representative". Figma relaunched the feature as "First Draft" later in 2024 [PK, unverified], which the case leaves open. |
| 17 | GitHub: discussion opened 20 May 2025 (a day after Copilot issue creation launched) and passed 500 upvotes in under a day. The Register (5 Sep 2025): the most popular community discussion of the past year; the second was a bug about not being able to turn off Copilot code review; neither was resolved (case 27). | confirmed (from excerpts only) | Socket, The Register and TechRadar excerpts agree. A later Slashdot repost cites 1,239 upvotes. The discussion could not be opened here. Whether GitHub shipped a block or a switch for pull requests after Feb 2026 is unverifiable. |
| 18 | Firefox 141's "Inference" process (Aug 2025): CPU spikes up to 130%, rollout reversed, `browser.ml.enable`, Bugzilla 1982278 (case 31). | confirmed | The critic's excerpts (The Register, Tom's Hardware) and the sibling's agree. The sibling adds that the bug "Abnormal CPU spikes in Firefox 141" was marked fixed for Firefox 143. |
| 19 | Firefox: "modern AI browser" (16 Dec 2025); Jake Archibald's promise of a kill switch; Firefox 148 (24 Feb 2026) shipped "Block AI enhancements", covering future features but not extensions (case 32). | confirmed, with later evidence missing | Both excerpt sets agree, and The Register's headline matches. **Missing:** in June 2026 Mozilla's CEO said about 1% of Firefox users had turned the master switch on and about 3% had turned off some features (TNW, 12 Jun 2026, single report: https://thenextweb.com/news/mozilla-firefox-ai-kill-switch-1-percent-smart-window-vpn). The switch works mainly as a trust signal. Few people use it. |
| 20 | TurboTax and H&R Block assistants were wrong about half the time; "in a retest they were still irrelevant a quarter of the time" (case 33; summary). | corrected (detail) | Secondary summaries say "unhelpful or wrong as much as half of the time". TurboTax was worse (more than half) and H&R Block about 30%. The retest quote refers to one chatbot ("the chatbot ... a quarter of the time"), so applying it to both overstates it. Nobody in this run has seen the Washington Post article itself. |
| 21 | Pew (June 2025, n = 5,023): 50% more concerned than excited (37% in 2021), 10% more excited, 38% both; a majority want more control; 76% say it is important to tell AI-made from human-made. DuckDuckGo: about 175,000 votes, 90% "no AI" (§3). | confirmed | Two independent excerpt sets agree. The sibling adds: fieldwork 9–15 Jun 2025; "about six in ten" want more control; 53% are not confident they could tell the difference. Pew's own page could not be opened. The DuckDuckGo poll is confirmed as reported; it was an open, self-selected web poll. |
| 22 | WSU study (Cicek, Gursoy and Lu, *Journal of Hospitality Marketing & Management*, 2024, DOI 10.1080/19368623.2024.2368040): mentioning "artificial intelligence" lowered purchase intent through emotional trust, more so for high-risk products; over 1,000 US adults; eight product categories (§3, rule 12). | confirmed, but over-applied | Confirmed as the WSU press release reports it, in two excerpt sets. **Scope:** these were survey experiments on purchase intent from product descriptions, i.e. marketing copy. They did not test labels inside a product, on features the user has already chosen. Rule 12, which bans the word from all interface text, goes beyond what the study tested. |
| 23 | Duolingo's results were "barely touched" by the AI-first backlash (§3; summary). | unverifiable | Supported only by TechCrunch's opinion of 17 Aug 2025 and one Qz stock note. [PK, not checked:] Duolingo's shares fell steeply in the second half of 2025 after weaker user-growth guidance. Whether the backlash contributed is disputed. Read it as "no visible short-term effect", not "no effect". |
| 24 | Regulators and courts acted only over default-on data use, forced placement by a dominant platform, or a hidden cheaper plan, and never over clutter or wrong outputs (§0 item 2, §2.2, summary). | corrected | This is true only inside the 34 cases, which excluded the unchecked candidates in §7. Outside them [PK, not re-checked because the search budget had run out]: in *Moffatt v. Air Canada* (2024 BCCRT 149, Feb 2024) a tribunal held the airline liable for its chatbot's wrong advice about refunds. The ICO's 2023 action on Snap's My AI (#12) concerned a chatbot pushed on users. Wrong outputs that people rely on do create legal liability. That **strengthens** rule 7, but the reading that "regulators ignore wrong outputs" should go. |
| 25 | Tab is already bound in this editor (`src/features/editor/extensions/keymap.ts:428-438`) (rule 16, §6). | confirmed | Read in the repository: Tab at lines 428–433, Shift-Tab at 434–439. Detail: the Tab handler returns true in every editable context (two spaces in code, next cell in tables, otherwise `indent(...) \|\| true`), so it always consumes Tab. `indent` acts on the current block in general, not only on list items. |

### Corrections that change the conclusions

1. **Regulators and wrong outputs** (#24). Keep rule 7, and record that liability for wrong outputs is real.
2. **Meta and the European Commission** (#11). Drop the Commission's case as evidence that AI users cannot remove is
   treated as coercion. The evidence for that lesson is the AGCM's first opening, the user complaints and noyb's
   argument.
3. **LinkedIn and Meta resumed training** (#13, #14). Regulators' pauses on default-on training were temporary, so
   §2.4.1's "data mistakes get fixed fast" applies only to wording. Rule 5 stands. The reason for it is trust, not
   that regulators will stop such training.
4. **Apple's way back** (#9). Apple brought news summaries back as opt-in per category, labelled and reportable. That
   supports rules 8 and 15, and shows that a paused feature can return once it is opt-in and labelled.
5. **Thele** (#8). Dismissed once and refiled. Change it from "court action" to "litigation risk".
6. **Revenue as counter-evidence** (#3). The growth came mechanically from the price rise, and subscriber growth slowed.
   It says nothing about whether users wanted the AI.
7. **"AI as a verb survives"** (§2.4.6; #4, #22). The Notepad rename does not support this. The WSU study supports not
   *marketing* with the word "AI". Nothing in the casebook shows that hiding the word inside the product helps. Two
   cases show the opposite: Cursor's unlabelled bot (case 28) and YouTube's undisclosed enhancement (case 18) caused
   backlash *because* the AI was not disclosed.

### Weak rules

- **Rule 12 (no "AI" in interface text) is the weakest rule.** It conflicts with the file's own evidence (Cursor,
  YouTube, and Pew's 76%) and with the Notepad reaction. The EU AI Act's transparency duties may also apply
  (Regulation (EU) 2024/1689, Art. 50, from 2 Aug 2026 [PK]). They cover telling people when they interact with an AI
  system and machine-readable marking of generated text, with exemptions for assistive editing. The sibling
  `trust-privacy-resources.md` lists the open Art. 50 questions. Schilke and Reimann (*Organizational Behavior and Human
  Decision Processes*, 2025; cited by the sibling, not checked here) found that disclosing AI use lowers trust in the
  person disclosing, so the tension is real. The sibling studies resolve it by disclosing plainly and factually, never
  as marketing. **Suggested rewrite:** no AI branding, sparkles, persona or "AI-first" copy. Each suggestion surface
  carries one plain, factual disclosure (for example "Suggested on this device") that links to the Settings page naming
  the model.
- **Rule 16 and the ghost-text verdict (Tab never accepts).** Users learned Tab-to-accept from code assistants [PK]
  and from Gmail's Smart Compose, which shows grey text accepted with Tab (`respected-patterns.md` A5). The Copilot key is a weak analogy: it replaced a physical key on the keyboard. The
  real risk is a ghost appearing just before the user presses Tab to indent. Precedence can handle that: Tab accepts
  only after a ghost has been visible for a minimum time, only in plain paragraphs, and never in code, tables or
  lists, and the accept key is configurable. Test both designs with users.
- **Ghost text off by default even after the model is downloaded (§6).** None of the 34 cases involved inline
  completion the user had opted into, and the nagging category has one weak case. After a deliberate 1–3 GB
  download, a feature that then shows nothing may look broken. As a cautious default it is defensible, but it is a
  hypothesis to test, not a finding.
- **Rule 10 (three dismissals in a row stop a suggestion type).** Three is arbitrary. "Showing fewer suggestions
  raises the share accepted" is a property of the ratio and says nothing about total value. A feature switched off
  without notice can look broken, so the rule needs a test and a visible way to turn it back on. Better evidence for
  low eagerness is in the sibling's notes: Smart Reply (in Google's Inbox app) appeared on only about 11% of messages
  because a separate model decided when to show it (`respected-patterns.md` A5).
- **Rule 13 (acceptance-rate and error-rate gates).** Measuring them needs data that rules 5 and 10 forbid (no
  telemetry), so the gate must use offline evaluation sets plus data from testers who opted in. Acceptance rate is a
  fair measure of how useful a feature *feels*: Ziegler et al., "Productivity Assessment of Neural Code Completion"
  (arXiv 2205.06537, 2022), found that "the rate with which shown suggestions are accepted" drives developers'
  perception of productivity. Feeling and outcome can differ, though. Becker et al. (METR, arXiv 2507.09089, 2025)
  found developers estimated AI "reduced completion time by 20%" while it "increases completion time by 19%". Both
  abstracts were checked on arxiv.org. Gate on error rates in held-out tasks and on undo rate, not on acceptance alone.
- **Rule 14 ("a flag can disable a feature remotely").** "Remotely" contradicts the local-only promise unless it means
  a shipped update. Write "in a point release".
- **Rule 11 (the model unloads when idle).** Sound, but reloading a 1–3 GB model takes time on the next use. Pair the
  idle budget with a latency budget for the first suggestion after reload.
- **Rule 2 (one global off switch).** Well supported. Firefox shipped one, and so did developer tools: VS Code 1.104's
  `chat.disableAIFeatures` and Zed's `disable_ai`, per the sibling. Keep it. The 1% usage figure (#19) shows it works
  mostly as a promise, and the defaults matter more.

### Missed cases, studies and counter-evidence

**Major**
- **Chrome's silent download of a ~4 GB on-device model (Gemini Nano), widely covered in May 2026.** A `weights.bin` in
  `OptGuideOnDeviceModel` downloaded in the background. Deleting it triggered a new download while the features stayed
  on (gHacks and 9to5Google, 6 May 2026; PCWorld; via `trust-privacy-resources.md` ref 17 and `respected-patterns.md`
  E11). This is the closest analogue to the sketch's 1–3 GB model. It is the evidence for "download only on request,
  removal frees the space, never download again silently".
- **How few people use the Firefox kill switch** (#19). The loud group is small. Most people neither use quiet AI nor
  remove it.
- **Google Photos "Ask Photos".** Paused on 3 Jun 2025 over "speed, quality, and UX". It resumed with classic search
  folded in, and in March 2026 Google added a switch to turn the AI results off (Engadget; TechCrunch 26 Jun 2025 and
  10 Mar 2026; via `respected-patterns.md` C3). It is the clearest case of AI replacing a working deterministic feature
  and then needing a way back. It is relevant to the filter bar, and it is a second performance and quality case for PRF.
- **LinkedIn and Meta resumed training after regulators paused it** (#13, #14).
- **Apple's news summaries came back, labelled and opt-in** (#9).
- **Liability for wrong chatbot answers:** *Moffatt v. Air Canada* (2024 BCCRT 149) [PK, unverified here]. It
  contradicts the reading that regulators never acted on wrong outputs.
- **An assistant recording people without their consent:** a class action against Otter.ai over its meeting assistant
  (N.D. Cal., Aug 2025) [PK, unverified here; also in §7]. Directly relevant to agentic features that act where other
  people are present.
- **EU AI Act Art. 50 transparency duties** (from 2 Aug 2026) [PK]. They bear on rules 8 and 12.

**Minor**
- JetBrains AI Assistant (2024) arrived bundled, could not be removed cleanly, and was unbundled in March 2024 after
  protest. JetBrains' 2026 agent product Air is bundled again: "You can disable it, but you cannot uninstall it" (via
  `respected-patterns.md` E5). A case from developer tools of the "forced or undismissable" pattern.
- Apple Enhanced Visual Search (Dec 2024 to Jan 2025): on by default, protected by strong cryptography, and still
  criticised for asking no consent (The Register, 3 Jan 2025; Schneier; via the sibling's ref 13).
- iOS 26 keyboard accuracy complaints, fixed quietly in iOS 26.4 in March 2026 (TechRadar; MacRumors, 18 Mar 2026; via
  the sibling). Machine learning users cannot see still gets blamed when it gets worse.
- Vendor surveys, weaker than Pew. Shift (US, Sep 2026, n = 1,005): 32% want to be asked before new AI features are
  turned on, and 22% want them off unless they opt in. Harris Poll for Quad (US, Jul–Aug 2026, n = 2,004): 73% want
  to be able to turn AI features on or off (via the sibling's ref 36). Both support "control, not absence", and show
  that only a minority want AI strictly off by default.
- Microsoft 365 subscriber growth slowed from 10% to 6–7% after the price rise (#3).
- The ICO's action on Snap's My AI, 2023 to 2024 [PK].
- Anthropic's consumer terms (Aug 2025): chats used for training unless the user opts out, with the toggle shown on in
  the consent pop-up (via the sibling's ref 10). Another case of data use on by default, this time from an AI vendor.
- Duolingo's later share price (#23) [PK].
- Ziegler et al. 2022 and METR 2025 on acceptance versus outcome (see rule 13).

### For a follow-up turn with search budget

- Check the [PK] items: *Moffatt v. Air Canada*; the Otter.ai suit; the ICO and Snap; Figma's "First Draft";
  Duolingo in the second half of 2025; the Art. 50 timetable and any Digital Omnibus changes.
- Check outcomes: the ACCC case; the refiled *Thele*; the Copilot app auto-install after June 2026; a GitHub block or
  switch for pull requests; YouTube's opt-out for creators.
- Open the Washington Post test (March 2024) to settle the error rate for each product.

### Notes for the main session (from this fact-check)

- Memory: not used. Nothing in memory bore on this check or directed any action.
- Learned in this session: the shared web-search budget can run out before a late-starting agent makes its first
  call. microsoft.com investor pages and arxiv.org abstracts can be fetched from this container. GitHub pages of other
  repositories are refused because the session is bound to its own repository. pewresearch.org does not resolve.


---

## Gap-fill (follow-up to the fact-check, 2026-12-15)

Scope: the eight **major** omissions the fact-check listed. Each is researched below, then §G9 and §G10 state plainly
what changes in "Rules for us" (§5) and in the verdicts on the sketch (§6). Nothing above this section was edited.

### How this was done, and its limits

- **No web search was possible.** The shared web-search budget for this turn was already used up when this pass
  started; all four searches I tried were refused. I did not work around the limit.
- **Most news hosts were refused.** developer.chrome.com, 9to5google.com, thenextweb.com and engadget.com did not
  resolve from this container. Following the proxy's guidance, I then stopped probing further news hosts.
- **What I could use, strongest first:**
  1. **Primary sources fetched in this pass [P]:** Chromium's enterprise policy definition and its on-device model
     installer, and Firefox's default preferences, all from `raw.githubusercontent.com` (main branches as of
     2026-12-15); arXiv's API record for one paper. Copies are in `work-backlash-cases/gapfill/dl/`.
  2. **Search excerpts and primary fetches already gathered by the sibling critics [S]**, cited with the sibling
     file and its own reference. The siblings saw these as search excerpts, an HN index or direct fetches. I did not
     re-open those pages, so this is corroboration from earlier in this session, not a new independent check.
  3. **A 2026 preprint already downloaded by a sibling** (arXiv 2609.09604). I confirmed its metadata on arXiv and
     read its text.
  4. **Prior knowledge [PK]**, up to mid-2026. It is used only where nothing else was reachable, always labelled, and
     never used on its own to motivate a rule.
- A shortcut, reading other agents' raw transcripts for their unpublished search excerpts, was refused by the
  permission system and was not pursued.
- **Legend:** as in the casebook. **[V]** two or more reputable outlets or a primary page; **[V1]** a single source;
  **[U]** unverified in this session. Added here: **[P]** primary source fetched in this pass; **[S]** via a sibling
  file; **[PK]** prior knowledge, unverified.
- **Privacy:** no request contained the owner's name, the product name or the model name.

---

### G1. Chrome downloaded a ~4 GB on-device model without being asked, 2024 to May 2026 (new case 35) [V]

- **What was pushed.** Chrome fetched its on-device Gemini Nano model (a `weights.bin` of about 4 GB) into the
  profile folder `OptGuideOnDeviceModel` in the background. Users found it while looking for lost disk space. Users
  reported that deleting the file led to a fresh download while the features stayed on. Those are individual reports,
  and Google's account differs: it says the model downloads on first use of a built-in AI API and is removed when free
  disk space runs low. [S: `trust-privacy-resources.md` §2.1 and ref 17 (PCWorld; 9to5Google, 6 May 2026; Android
  Authority); `respected-patterns.md` E11 (gHacks, 6 May 2026; Neowin); fact-check #3 in `trust-privacy-resources.md`]
- **Where the story started and how big it was.** The origin was a privacy blog post, "Google Chrome silently installs
  a 4 GB AI model on your device without consent" (thatprivacyguy.com), which drew 1,755 points on Hacker News on
  5 May 2026. Android Authority followed on 6 May ("the truth behind the viral warnings") and on 7 May with a Google
  statement. [S: `trust-privacy-resources.md` fact-check #3] **Scale R2.**
- **What Chrome's own source says [P].**
  - The enterprise policy `GenAILocalFoundationalModelSettings` reads: "When the policy is set to Allowed (0) or not
    set, the model is downloaded automatically, and used for inference." And: "When the policy is set to Disabled (1),
    the model will not be downloaded, and the existing model (if already downloaded) will be deleted." It is marked
    `chrome.*:124-`, `android:142-` and `chrome_os:149-`. Chrome 124 dates from April 2024 [PK], so automatic download
    was the documented default for about two years before the May 2026 coverage. The same file adds that on desktop
    "model downloading can also be disabled by setting ComponentUpdatesEnabled to false". That is the general switch
    for browser component updates, so for a long time the only controls on the download were an IT policy or switching
    off component updates as a whole. [G-P1]
  - The component installer confirms the folder name (`"OptGuideOnDeviceModel"`, a legacy path). Its comments say:
    "Models use a lot of disk space, and typically don't delta compress well, so the disk space cost of keeping cached
    copies is too expensive." and "Model assets are large so we don't want to download them on metered connections."
    A test-build comment says free-disk checks drive "attempts to save space by uninstalling or preventing installation
    of model components". [G-P2] **Caveat:** this is the December 2026 main branch, not necessarily the code that
    shipped in May 2026.
- **Response (O1 to O2).** Google issued a statement and Android Authority published an explainer. A commenter citing
  BleepingComputer and Chrome Help Center article 16961953 says a user-facing "Settings > System > On-device AI" toggle
  had existed in Canary since January 2026. That is one forum report, not seen by me. The enterprise policy predates
  the backlash. [S: `trust-privacy-resources.md` fact-check #3]
- **Objections:** DEF, CTL, PRF (disk space), and a trust loss out of proportion to the actual harm. Going by today's
  source, Chrome does several things right: no downloads over metered connections, no cached copies, automatic removal
  when disk is low, and an admin policy. **None of that helped, because the user never asked for the download.**
  "Silently" was the word in every headline.
- **Lesson.** This is the closest analogue to our 1–3 GB model. A large AI download is judged on **whether the person
  started it**, not on how careful the plumbing is. The fact that one model may serve many features does not justify
  the download either: none of those features had been chosen.
- **What it changes:** rule 1 is sharpened with concrete tests, and rule 6 gains the "deleted means gone" test (§G9).
  The sketch's "off until the user downloads the model" verdict stays **Keep, with changes**, with stricter test
  conditions (§G10).

### G2. Almost nobody used Firefox's AI kill switch, June 2026 (counter-evidence; updates case 32) [V1]

- **The figure.** In June 2026 Mozilla's CEO said about **1%** of Firefox users had turned on the master switch
  ("Block AI enhancements") and about **3%** had turned off individual AI features. [V1: TNW, 12 Jun 2026, a single
  report; host unreachable; via `respected-patterns.md` C1c and `user-sentiment.md` §7]
- **Context from Firefox's own source [P].** In Firefox's default preferences (main branch, fetched 2026-12-15),
  several AI features are **on by default**: `pref("browser.ml.chat.enabled", true);` (the chatbot entry points),
  `pref("browser.ml.linkPreview.enabled", true);` and `pref("browser.tabs.groups.smart.enabled", true);`. Each has an
  `optin` preference that defaults to `false`; I did not trace what those gate. Mozilla's newer Smart Window
  feature is **off by default**: `pref("browser.smartwindow.enabled", false);`. [G-P3] **Caveats:** this is the main
  branch, and release builds or remote experiments may override it. This partly answers open question 4: the master
  switch is off by default (sibling C1), and several individual features are on by default in source.
- **Related later evidence [S].** A Firefox 155 retest, "Firefox's AI Switch Is Off. Telemetry Isn't" (marius.blog,
  2 Sep 2026, on HN), says AI-feature telemetry starts before a user can turn anything off. An opinion piece, "Firefox's
  AI Kill Switch Is a Trap: How Mozilla Made AI Your Problem" (quippd.com, 9 Feb 2026, on HN), argues that a kill
  switch shifts the burden onto users. [via `trust-privacy-resources.md` "Missed"]
- **How to read it.**
  1. **The 1% measures opting out of AI that was already there.** It says little about how many people would opt in
     to a feature behind a download. It cannot predict our download rate.
  2. **Stated and revealed preferences diverge.** About 90% chose "no AI" in DuckDuckGo's open poll (§3), while about
     1–4% of Firefox users acted on a switch. Even in a privacy-minded user base, the openly hostile group is small
     **in behaviour**. What most people experience is decided by the defaults.
  3. **The switch is still worth having.** It is cheap (Firefox, VS Code, Zed) and it is a promise. Its value is not
     the click-through, so its usage is not a success metric. [S: `respected-patterns.md` P21]
- **What it changes:**
  - §0 item 7 ("the sceptical cohort … reacted hardest") holds for **attitude and voice**, not for behaviour. Read it
    together with this figure.
  - Rule 2 stands, but it is not the main protection: rules 1 and 18 (defaults) do most of the work.
  - Ghost text "off by default even after the download" would, on this evidence, effectively never be used. §G10
    proposes making the download dialog the single moment of choice instead.

### G3. Google Photos "Ask Photos": AI replaced a working search, then needed a way back, June 2025 to March 2026 (new case 36) [V]

- **What was pushed.** "Ask Photos" replaced classic photo search with a Gemini-based one.
- **Pause (O3, temporary).** On 3 June 2025 Google paused the rollout. The product lead cited "speed, quality, and UX".
  [S: Engadget, June 2025, via `respected-patterns.md` C3a] The product lead was Jamie Aspinall, posting on X [PK]. The
  exact wording ("speed" or "latency") is unverified here.
- **Return with the old path inside it (O2).** In late June 2025 Google resumed the rollout with **classic search
  merged in** for simple queries, to speed up results. [S: TechCrunch, 26 Jun 2025, via C3b; the URL slug reads
  "google-photos-merges-classic-search-with-ai-to-speed-up-results"]
- **A switch back (O2).** In March 2026 Google added a toggle that turns the AI results off and shows classic results.
  TechCrunch's headline is given as "Google gives in to users' complaints". [S: TechCrunch, 10 Mar 2026, via C3c]
- **Objections:** PRF (latency), WRG (quality), CTL (the working path was gone). **Scale R1–R2.** Nine months passed
  from pause to switch.
- **Lesson.** Putting AI in place of a deterministic feature that already works is a distinct failure mode. It costs
  speed on the simple cases that make up most use, and it removes the path people trusted. The fix had two parts: let
  the deterministic path handle simple queries, and give people a way back.
- **What it changes:**
  - The filter-bar verdict stays **Keep**, with new conditions (§G10).
  - New **rule 19** (§G9).
  - PRF now has more than one case. Case 31 (Firefox 141 CPU) was publicly disputed per the sibling fact-check
    (`trust-privacy-resources.md` #4). The resource-cost argument now rests on Chrome's disk use (G1), Photos' latency
    (G3) and the sibling's measurements, not on Firefox alone.

### G4. Regulators' pauses on training switched on by default did not last: LinkedIn and Meta, 2024 to 2025 (updates cases 16 and 17) [V]

- **Meta (EU).**
  - Meta paused training on EU users' public posts in June 2024 at the Irish DPC's request. [S: TechCrunch,
    14 Jun 2024, `trust-privacy-resources.md` ref 5]
  - It announced in April 2025 that it would resume. [S: AP, 14 Apr 2025, seen on HN; `trust-privacy-resources.md`
    fact-check #8]
  - The DPC said on 21 May 2025 that Meta had implemented many of its recommendations. Training began on
    **27 May 2025**, on a legitimate-interest basis with an objection form. [S: DPC statement and The Register,
    22 May 2025; refs 1–2]
  - noyb disputed the legal basis (The Register, 14 May 2025). A German appeals court, the Higher Regional Court of
    Cologne, declined to stop it. [S: refs 3–4; Freshfields, Dec 2025] The 23 May 2025 date of the court's refusal is
    [PK].
- **LinkedIn (UK, EU, EEA, Switzerland).**
  - On 20 Sep 2024 the ICO said LinkedIn had suspended training on UK data (case 16).
  - The ICO updated the same page on **23 Sep 2025** to say LinkedIn had decided to resume.
  - LinkedIn began using member data in November 2025, on a legitimate-interest basis with opt-out. The Register's
    headline: "You have one week to opt out or become fodder for LinkedIn AI training" (27 Oct 2025, on HN). [S: refs
    7–9; fact-check #9] The start date of 3 Nov 2025 is [PK].
  - The DPC's statement of **7 Nov 2025** describes LinkedIn narrowing the data and improving its opt-out notices. It
    says the DPC has neither approved the training nor found it compliant.
  - Open Rights Group called opt-out "wholly inadequate to protect our rights". [S: `trust-privacy-resources.md` §2.1]
- **X (EU)** made its suspension permanent in September 2024, but the DPC opened a further inquiry into Grok's
  training in 2025 (case 17).
- **The pattern, corrected.** Two different kinds of "data" backlash behave differently:
  - **Wording** (Zoom, Adobe, WeTransfer, Slack) was fixed in days, because the practice was usually milder than the
    words.
  - **Actual default-on training by large platforms** was **delayed by regulators for about 11 to 14 months, not
    stopped**. It resumed on opt-out terms once the notices improved.
  - §2.4.1's "data mistakes get fixed fast" applies only to wording. The R3 tier in §2.2 should read "regulators
    delayed" for LinkedIn and Meta, not "regulators stopped".
- **Why it matters to us.** No regulator will hold a privacy line for us, or against us. The only durable guarantee is
  **architecture plus plain terms**. This also bears on the owner's plan to **train our own model**: the temptation to
  "improve the model" from users' workspaces is exactly what LinkedIn and Meta did. It is also the most damaging thing
  a privacy-first app could do. Rule 5 is extended accordingly (§G9).

### G5. Apple's news summaries came back, opt-in and labelled, July 2025 (updates case 12) [V]

- **What came back.** iOS 26 beta 4 (22 Jul 2025) restored notification summaries for News and Entertainment apps,
  with these features [S: MacRumors, 22 Jul 2025; 9to5Mac, 24 Jul 2025; `respected-patterns.md` E2 and notes]:
  - **opt-in per app category**;
  - set in **italics**;
  - labelled **"Summarized by Apple Intelligence"**;
  - a warning that summaries may contain errors;
  - a way to **report** a problem.
- **Earlier reactions.** RSF had said the January 2025 change "doesn't fix the problem at all". [S: E2] I found no
  BBC or RSF reaction to the return. That the feature shipped like this in the public iOS 26 release (September 2025)
  is [PK].
- **Outcome for case 12:** O3 (pause), then a return about seven months later in a narrower, opt-in, labelled form.
- **Lesson.** This is the documented way back after a public wrong-output failure: **opt-in per source, plus visual
  distinction, plus a label, plus a warning, plus a report button**. Labels alone (January 2025) did not satisfy
  critics. Labels combined with opt-in did let the feature return.
- **What it changes:** it supports rules 8 and 15 as written. It adds a report path to rule 8, and it states the
  conditions under which rule 15 could ever be revisited (§G9).

### G6. *Moffatt v. Air Canada* (BC Civil Resolution Tribunal, February 2024): liability for a chatbot's wrong answer [U]

- **What happened [PK, not verifiable here: CanLII and the tribunal's site were not tried, after the proxy's
  guidance].**
  - *Moffatt v. Air Canada*, 2024 BCCRT 149, was decided on 14 February 2024.
  - After a relative's death, Air Canada's website chatbot told the customer he could book a full fare and claim a
    bereavement discount retroactively. The airline's own bereavement-fare page said otherwise.
  - The tribunal found **negligent misrepresentation**. It ordered the airline to pay roughly C$650 in damages, plus
    interest and fees, about C$812 in all.
  - It rejected the airline's argument that the chatbot was a separate entity responsible for its own actions. It held
    the company responsible for all information on its website, whether that came from a static page or a chatbot.
    This is my paraphrase; I am not quoting the decision.
- **Press [S]:** Washington Post, 18 Feb 2024, "Air Canada chatbot promised a discount. Now the airline has to pay
  it". The title and date were confirmed through the HN index (`failure-harms.md` C14 [H]).
- **Scale:** a small claim with worldwide coverage. **Category:** WRG, R3 (tribunal).
- **What it changes.**
  - It contradicts §0 item 2 and §2.2 ("None was about clutter or wrong outputs alone"). A tribunal **did** act on a
    wrong output that a person relied on. The sibling fact-check had already flagged this (#24). This is the case it
    pointed to.
  - It **strengthens rule 7**. The publisher owns the model's words, and "the AI said it" is not a defence. The sibling
    research adds that the EU's new Product Liability Directive treats software as a product from 9 Dec 2026
    (`trust-privacy-resources.md` §6.2).
  - It is the strongest argument for the sketch's best idea: when the user accepts a **visible program** (a filter, a
    formula, a rule), what they are relying on is the engine's result, not a claim the model made.

### G7. Class action against Otter.ai's meeting assistant, August 2025 [U]

- **What is alleged [PK, not verifiable here].**
  - *Brewer v. Otter.ai, Inc.*, a proposed class action filed on about 15 August 2025 in the US District Court for the
    Northern District of California.
  - It alleges that Otter's notetaker, connected through users' calendars, joins video meetings and records and
    transcribes participants who are **not** Otter users, without their consent.
  - It alleges that the recordings were used to train Otter's models.
  - The claims include federal wiretap law and California's Invasion of Privacy Act.
  - NPR reported it in August 2025 [PK].
  - I could not check the case number, Otter's response or the current posture. Do not cite any of them until
    checked.
- **Category:** PRV, CTL (people who never chose the tool), DEF (joining automatically).
- **Why it matters.** It is the clearest case of an **agent acting where other people are present**. The harm falls on
  **bystanders**, not on the user who turned the feature on. Our sketch has no such feature. But the app already has
  Google Calendar access (`crates/emp-integrations/src/google/calendar.rs`, read only), and "agentic" invites exactly
  this extension: notes that join a meeting, or summaries of a call or a thread.
- **What it changes:** new **rule 20** (§G9). It does not change any verdict on the current sketch.

### G8. EU AI Act Article 50, applying from 2 August 2026, and the watermark backlash it set off (new case 37) [V1]

- **The law.** Regulation (EU) 2024/1689, Art. 50, applies from **2 August 2026**. This is [PK], and arXiv
  2609.09604's reference to the Act states "Article 50 applicable from Aug. 2, 2026" [G-P4]. In outline:
  - **50(1):** providers must design systems intended to interact directly with people so that the people are told
    they are interacting with an AI system, unless that is obvious [PK paraphrase].
  - **50(2):** providers of systems that generate synthetic text (and other media) must mark the outputs in a
    machine-readable way that can be detected as AI-generated. The duty does not apply where the system "performs an
    assistive function for standard editing" or does not substantially alter the input. Recital 133 says the duty
    "should not cover AI systems performing primarily an assistive function for standard editing". [S:
    `trust-privacy-resources.md` §6.1, ref 22]
  - **50(5):** the information must be given clearly, at the latest at the first interaction or exposure [S].
- **Guidance [S].**
  - The Commission's final Art. 50 guidelines (C(2026) 5054, 20 Jul 2026) list as standard editing: "Grammar correction
    and spellchecking, linguistic and minor stylistic polishing that do not change the substance, meaning, style or
    messaging of text, AI-generated translations of text".
  - The Code of Practice on marking (final 10 Jun 2026) recommends metadata plus imperceptible watermarking.
  - The Digital Omnibus grace period for systems already on the market (2 Dec 2026, or 2 Feb 2027, which is disputed)
    does not help a product launched later. [All via `trust-privacy-resources.md` §6.1 and fact-check #24]
  - Penalties for breaching Art. 50 can reach €15 million or 3% of turnover (Art. 99(4)) [PK].
- **New 2026 evidence: complying with Art. 50 caused its own backlash [V1].** Nemecek, Chaudhary and Ayday (Case
  Western Reserve University), "Watermarks Without Verification: AI Text Watermarking After the EU AI Act", arXiv
  2609.09604, 9 Sep 2026, preprint, not peer reviewed [G-P4]. The paper reports:
  - By 2 August, "approximately 190 organizations" had signed the Code of Practice.
  - Days after 2 August 2026, Anthropic disclosed that every Claude model released after that date embeds a
    watermark based on SynthID-Text in all generated text, "enabled by default with no user opt-out".
  - "Within days, online discussion involving thousands of participants converged on a small set of objections".
    These were that the watermark degrades quality, especially for code; that it "secretly encodes identifying
    information"; and, contradicting each other, that it is both easily removable and inescapable.
  - "The business press reported users canceling subscriptions in protest" (citing Business Insider).
  - A removal tool on GitHub "collected more than ten thousand stars" within a week, with no published evidence that it
    worked.
  - The authors' own measurement on two open-weight models (the PDF's two columns are interleaved in the text copy, so
    the quotes here were read across that break): on prose, the watermark's effect "does not exceed that of
    changing the sampling seed"; on code, "three points of correctness on one model and below measurement on the
    other".
  - **Limits:** this is one preprint. I did not open the underlying company pages or press articles. The paper is about
    a cloud provider's statistical watermark, not about local metadata.
- **Category of case 37:** DEF (on with no opt-out), PRV (fear of hidden identifiers), CTL. **R2, O1** (the company
  answered with assurances, per the paper).
- **How the law bears on our rules.**
  - **Rule 12 ("no 'AI' in interface strings") conflicts with 50(1)** wherever a feature counts as interaction. The
    change set, and any box the user types a request into, are the likely candidates. It also conflicts with 50(5)'s
    "at the latest at the first interaction". The fact-check's suggested rewrite resolves this (§G9).
  - **Rule 8 needs a machine-readable half.** The sibling's reading, which needs counsel's confirmation, is that marking
    is **likely needed** for ghost-text *continuations* and for prose that the change set writes. It is **probably not
    needed** for filters, formulas and short labels chosen from the user's own options (`trust-privacy-resources.md`
    §6.1 table).
- **The watermark episode is a lesson about *how* to mark.** A hidden statistical signal that users cannot see or
  inspect invited suspicion of covert identifiers, even from a vendor that said it contained none. For a local-first
  app the fitting mechanism is **visible, inspectable provenance metadata**: per-block origin, "suggested, accepted",
  and the model version, kept in native export. It must carry **no user or device identifiers**. Whether metadata alone
  satisfies 50(2) is for counsel. If a statistical watermark were ever required, it would have to be disclosed in
  plain words **before** the download, which is the lesson of G1 and of this case together.

---

### G9. Changes to "Rules for us" (§5)

Plainly: **rule 12 is replaced, rule 7 is strengthened, six rules are sharpened or extended (1, 2, 5, 6, 8, 15), three
are added (19 to 21), and none are dropped.** Rules not listed are unchanged.

| Rule | Change | Driven by |
|---|---|---|
| **1. Off until asked** | **Sharpened.** Model bytes reach the disk only after an explicit click in this app, on a dialog that shows the size, free space and what it enables (sibling `user-sentiment.md` rule 12). There is never a download through app updates, an updater component or a background job. Never download over a metered connection without a second confirmation. *New tests:* (a) after "Remove model and data", relaunch, update and use every surface: no model request appears in the network log and no model file reappears, ever, until the user clicks download again; (b) a fresh install plus upgrade fetches zero model bytes. *Optional:* a managed-configuration key that blocks the download and deletes any model, the equivalent of Chrome's policy, for people whose IT manages their machine. | G1 |
| **2. One switch** | **Reframed, not weakened.** Keep it on day one. It is a promise, not the main protection: about 1% use it where AI is on by default. Never treat switch usage as a success or failure metric. The switch must also stop all AI-related background work, not only hide the interface (cf. the marius.blog telemetry retest). | G2 |
| **5. Content never leaves or trains** | **Extended.** (a) No user workspace content ever enters the training data of the model we train, and the training pipeline records the provenance of its data so this can be audited. (b) Any future "help improve the model" programme is opt-in **per item, with a preview of exactly what is shared**. It is never a legitimate-interest opt-out. (c) The reason for the rule is **architecture and trust, not enforcement**: regulators delayed LinkedIn and Meta, they did not stop them. *Test:* a release check that the training data manifest contains no data derived from users, plus the network-off suite. | G4 |
| **6. Local means protected** | **Sharpened.** "Remove model and data" deletes and **stays deleted** (see the rule 1 test). If the app ever frees disk space by removing the model, it says so and leaves AI off. It never deletes silently or re-downloads silently. | G1 |
| **7. Model text is never data** | **Strengthened (now has legal backing).** The model never states policy, prices, tax rules, deadlines or how the app works as prose. Help and support content is deterministic or written by people. Any automated support reply is labelled. *Reason:* the publisher owns the model's words (*Moffatt*, [U]; Cursor, case 28). | G6 |
| **8. Mark and keep provenance** | **Extended.** (a) Every AI-written block carries **machine-readable provenance metadata**: origin, "suggested, accepted", model version. The metadata is kept in native export, surfaced by a "show suggested text" view, and contains **no user or device identifiers**. (b) Each suggestion surface has a local "report a bad suggestion" action, with no telemetry. (c) No covert statistical watermark unless counsel requires one. If ever required, it is disclosed before download. | G5, G8 |
| **12. Do not say "AI"** | **Replaced.** No AI branding, sparkles, persona, "agent" or "AI-first" copy. Each suggestion surface carries one plain, factual disclosure at the point of use (for example "Suggested on this device"), linking to the Settings page that names the model. The disclosure appears at the latest at first use (Art. 50(5)). The WSU study supports keeping the word out of **marketing**, not hiding it inside the product. This adopts the fact-check's rewrite. *Test:* copy lint for branding terms, plus an assertion that each AI surface has its disclosure element. | G8; fact-check |
| **15. No summaries of other people's words** | **Kept for 1.x, with the conditions for ever revisiting it written down:** opt-in per source, a visible label, a link to the original, a warning and a report action. That is Apple's route back. Labels alone were not enough. | G5 |
| **19 (new). Never replace a deterministic path** | Every AI entry point is an **addition** to a working path that stays unchanged and stays the default. Where the user types (filter bar, search, formula bar), the deterministic parser runs first and the model is consulted only for what it cannot parse. The deterministic result appears without waiting for the model. Each surface has its own "interpret plain language" switch that returns it to exact 1.0 behaviour. *Test:* with AI on, the 1.0 interaction tests for each surface still pass unchanged, and simple queries never wait on the model. | G3 |
| **20 (new). No bystanders** | The model never records, transcribes, joins or acts in meetings, calls or shared threads. It never processes other people's communications except content the user explicitly selects in the moment. No AI feature uses calendar or other integration access to act on an event or another person. *Test:* the tool registry has no capture or join tools, and an integration-scope review is part of every AI release gate. | G7 |
| **21 (new). Transparency duties are a release gate** | Before AI is offered in the EU, counsel signs off a per-surface Art. 50 mapping: interaction disclosure (50(1)), marking (50(2)) and timing (50(5)). The sibling table is the starting draft. | G8 |

Corrections to the analysis above (§0, §2 and §3), stated plainly:

- **§0 item 2 and the R3 tier in §2.2:** courts and tribunals **have** acted on wrong outputs (*Moffatt*, [U]).
  Regulators' actions on default-on training were **delays** (LinkedIn, Meta), not reversals.
- **§0 item 3 and §2.4.1:** fast reversals apply to **wording**. Real default-on data practices at platforms outlasted
  regulators' pauses.
- **§0 item 7:** the privacy-minded cohort is loud in polls and small in behaviour. The 1% figure measures opting out
  of AI that was on by default, and it cannot predict how many people will opt in to a download.
- **§2.1 counts with cases 35 and 36 (both [V]):** PRV 12, DEF 12, CTL 12, FRC 9, WRG 8, CLT 6, PRC 5, ETH 4, PRF 3
  (one of the three, case 31, disputed), NAG 1. Adding case 37 ([V1]) gives PRV 13, DEF 13, CTL 13. *Moffatt* and
  Otter.ai stay [U] and are not counted.

### G10. Verdicts on the sketch, revised (§6)

Plainly: **no verdict flips.** Nothing moves to "drop", and nothing moves from "change" to "keep" or back. Four
verdicts gain conditions, and one condition is replaced: the ghost-text default.

| Element of the sketch | Verdict before | Verdict now | What changed and why |
|---|---|---|---|
| Ghost text while writing | Change | **Change** (the default is revised) | **Replace "off by default even after the download"** with: the download dialog is the single moment of choice. It lists every surface that will appear, each with its own checkbox. Ghost text is listed **unchecked by default**, visibly, so the choice is made once while the person is paying attention, and can be changed later in Settings. With about 1% of people ever changing a setting (G2), a feature that is off and never offered again is effectively not shipped. A feature turned on without a choice repeats G1. Continuations are also the surface **most likely to need Art. 50(2) marking**, so they carry rule 8(a) metadata (G8). Test both defaults with users. The Tab conditions from the fact-check are unchanged. |
| Suggested values for empty database fields | Change | **Change** (unchanged) | Short labels from the user's own options are probably outside 50(2) (G8, medium confidence). *Moffatt* reinforces "never for numbers, money or dates". |
| Plain language in the filter bar | Keep | **Keep, with the Photos conditions** | The deterministic parser runs first. The classic filter builder is unchanged and stays the default. Simple filters never wait on the model. A per-surface "interpret plain language" switch exists. Proposals are never applied without the chips being shown (rule 19, G3). |
| Describe a calculation and get a formula | Keep | **Keep** (unchanged, stronger) | This is the pattern *Moffatt* argues for: the user accepts a visible program, and the engine produces the number (G6). Provenance metadata goes on the cell (rule 8). |
| Suggested categories for new transactions | Change | **Change** (unchanged) | Rules first, and model proposals only in the review step. G6 adds legal weight to keeping model prose out of money entirely. |
| Bigger requests as a previewed change set | Keep, with changes | **Keep, with changes** (more conditions) | Add: an Art. 50(1) disclosure at first use, because this is the surface most like "interaction" (rule 12 rewrite, rule 21). Prose the change set creates carries provenance metadata. It never acts on meetings, calls or other people (rule 20). |
| Everything local, nothing leaves the device | Keep, and make it provable | **Keep, and make it structural** | G4 shows that promises backed only by policy drift once a regulator's attention moves on. The promise must be enforced by architecture (no upload path), and it extends to our own training pipeline (rule 5). |
| Off until the user downloads the model | Keep, with changes | **Keep, with changes** (stricter tests) | The rule 1 and rule 6 tests: no download except on an explicit click, deleted means gone, no metered downloads without confirmation, an optional managed block (G1). |
| *(missing)* global off switch | Add | **Add** (reframed) | Still day one. It is a promise, not a metric (G2). |
| *(missing)* provenance and marking | Add | **Add** (extended) | Now includes machine-readable metadata and a report action (rule 8, G5 and G8). |
| *(missing)* deterministic paths stay the default | — | **Add** | Rule 19 (G3). |
| *(missing)* no-bystander boundary | — | **Add** | Rule 20 (G7). |
| *(missing)* Art. 50 legal mapping | — | **Add** | Rule 21 (G8). |

### G11. Still open after this pass

1. Verify *Moffatt* (CanLII; the tribunal's decisions site) and the Otter.ai filing (CourtListener or PACER: case
   number, Otter's response, any consolidation or ruling) before either is cited outside this file.
2. TNW's 1% and 3% figures still rest on a single report. Look for a Mozilla primary source.
3. Ask Photos: the product lead's exact wording ("speed" or "latency"), and whether Ask Photos is on by default where
   it is available.
4. Chrome: whether the "On-device AI" user toggle reached the stable channel, and Google's statement of 7 May 2026
   in full.
5. Art. 50: the final Omnibus text in the Official Journal, and whether local provenance metadata satisfies 50(2) for
   short continuations (counsel). Also whether the Commission guidelines' passages on AI agents reach a previewed,
   confirmed change set.
6. The Anthropic watermark episode (G8) rests on one preprint. Check the cited press and company pages before relying
   on any detail of it.

### Gap-fill sources

- [G-P1] Chromium source, `components/policy/resources/templates/policy_definitions/GenerativeAI/GenAILocalFoundationalModelSettings.yaml`
  (main branch, fetched 2026-12-15).
  https://raw.githubusercontent.com/chromium/chromium/main/components/policy/resources/templates/policy_definitions/GenerativeAI/GenAILocalFoundationalModelSettings.yaml
- [G-P2] Chromium source, `chrome/browser/component_updater/optimization_guide_on_device_model_installer.cc` (main,
  fetched 2026-12-15).
  https://raw.githubusercontent.com/chromium/chromium/main/chrome/browser/component_updater/optimization_guide_on_device_model_installer.cc
- [G-P3] Firefox source, `browser/app/profile/firefox.js` (main, fetched 2026-12-15), lines for
  `browser.ml.chat.enabled`, `browser.ml.linkPreview.*`, `browser.tabs.groups.smart.*` and
  `browser.smartwindow.enabled`. https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/app/profile/firefox.js
- [G-P4] Nemecek, A., Chaudhary, V. and Ayday, E., "Watermarks Without Verification: AI Text Watermarking After the EU
  AI Act", arXiv 2609.09604v1 [cs.CY], 9 Sep 2026, preprint (10 pages). Metadata confirmed via
  https://export.arxiv.org/api/query?id_list=2609.09604 ; text read from the sibling's download
  (`work-respected-patterns/gapfill/wm.txt`). Its references include Gizmodo, "Anthropic explains its watermark system
  as some Claude users loudly revolt" (2026); Business Insider, "Claude users are canceling their subscriptions, citing
  Anthropic's new AI watermark" (2026); TechCrunch, "Anthropic shares more details about how Claude's new watermarks
  will work" (2026). None of these were opened here.
- Via sibling files (not re-opened here):
  - `trust-privacy-resources.md`: refs 1–9 (Meta, LinkedIn, X), 17 (Chrome), 22–24 (Art. 50 guidelines, Code of
    Practice, Omnibus), and fact-check rows #3, #8, #9 and #24, plus its "Missed" list (marius.blog, quippd.com).
  - `respected-patterns.md`: C1c (TNW, 12 Jun 2026:
    https://thenextweb.com/news/mozilla-firefox-ai-kill-switch-1-percent-smart-window-vpn); C3a to C3c (Engadget,
    June 2025: https://www.engadget.com/ai/google-has-paused-the-ask-photos-rollout-182409437.html ; TechCrunch,
    26 Jun 2025: https://techcrunch.com/2025/06/26/google-photos-merges-classic-search-with-ai-to-speed-up-results ;
    TechCrunch, 10 Mar 2026:
    https://techcrunch.com/2026/03/10/google-gives-in-to-users-complaints-over-ai-powered-ask-photos-search-feature/ );
    E2 (MacRumors, 22 Jul 2025: https://www.macrumors.com/2025/07/22/ios-26-beta-4-notification-summaries/ ; 9to5Mac,
    24 Jul 2025: https://9to5mac.com/2025/07/24/heres-what-apple-intelligence-summarized-news-notifications-look-like-on-ios-26 );
    E11 (Chrome).
  - `failure-harms.md` C14 (Washington Post, 18 Feb 2024, title via the HN index).
  - `user-sentiment.md` §7 and its rule 12.
- Prior knowledge [PK], unverified here: *Moffatt v. Air Canada*, 2024 BCCRT 149 (14 Feb 2024); *Brewer v. Otter.ai,
  Inc.* (N.D. Cal., filed about 15 Aug 2025); Regulation (EU) 2024/1689, Arts. 50, 99(4) and 113; Chrome 124's
  release month; the Cologne court date; LinkedIn's 3 Nov 2025 start date.

### Notes for the main session (from this gap-fill)

- **Memory:** not used. The one indexed note (the 1.0 pause) does not bear on this task, and nothing in memory
  directed any action.
- **Learned in this session (worth remembering):**
  - `raw.githubusercontent.com` serves Chromium (`chromium/chromium`) and Firefox (`mozilla-firefox/firefox`) source.
    That makes it a reliable primary route for checking what browsers actually ship by default when press hosts are
    refused.
  - The GitHub API is refused for repositories other than this session's own.
  - Hugging Face large-file downloads redirect to a CDN host the proxy refuses; small files may work.
  - Reading other agents' transcripts is blocked by the permission system.
  - The shared web-search budget was already used up when this pass started.
