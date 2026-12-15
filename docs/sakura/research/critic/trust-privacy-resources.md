# Why people distrust AI features, apart from the UI: privacy, resources, ethics, pricing, law, accessibility (critic angle: trust-privacy-resources)

Date: 2026-12-15. Scope: the non-UI reasons people reject AI in apps, and the commitments that win trust back, applied to
optional, local, on-device AI in a local-first desktop app (notes, documents, sheets, databases, personal finance,
investments, taxes, tasks). Today's 1.0 contains no AI. **Nothing here is legal advice.** Section 6 summarises primary
texts and law-firm readings as of this date for planning only. A qualified lawyer in each market has to confirm it
before launch.

Related files (not repeated here): `../ux.md` (the earlier side-panel study; its sections 11, 14, 15 and 18 cover
setup, privacy copy, accessibility and latency budgets), `../native/ambient-ux.md` (non-chat integration and its "ten
rules"), `../base-models.md` (licences, RAM per model), `../training.md` (teacher licences: open-weight teachers only,
no closed-API outputs).

---

## 0. The answer in fifteen lines

1. **Local is necessary but not sufficient.** The most criticised AI feature of 2024, Microsoft Recall, was entirely
   local. Apple's Enhanced Visual Search used homomorphic encryption. Chrome's Gemini Nano and Firefox's tab grouping
   ran on the device. All four drew backlash. The causes were **defaults** (on without asking), **scope** (everything,
   all the time), **security of local stores** (Recall's database was readable), and **resource cost** (4 GB silent
   downloads, CPU spikes, battery drain) (§2.1, §3.1).
2. The 2023–2026 privacy controversies follow one pattern: **default on, opt-out buried, change applied retroactively,
   burden on the user.** Regulators pushed back on that pattern (Irish DPC, UK ICO, FTC), but rarely stopped it outright
   (§2.1, §6).
3. People do not reject AI as such. They reject AI they did not choose. Pew: 50% of US adults are more concerned than
   excited, and about 6 in 10 want more control over how AI is used in their lives. Vendor surveys put a strict
   "off unless I opt in" preference near 22%, plus 32% who want to be asked first (§4.1).
4. **The way to prove "nothing leaves your device" is layered:** an in-app network log and offline mode (the app
   already has both), an inference process that the OS forbids from using the network, open weights with a published
   hash, an open-source runner, and an external audit later. Words alone don't count (§2.4).
5. **The real resource risk is not the download.** It is how often the model runs. One suggestion costs little energy,
   but ghost text firing on every pause can cost a noticeable share of a laptop battery per hour [estimate, §3.3].
   Budgets must be per hour of use, not per call.
6. The research supports using **the smallest mechanism that works.** Generative multi-purpose models are "orders of
   magnitude" more energy-hungry than task-specific ones (FAccT 2024). Transaction categories and field values usually
   need rules or nearest-neighbour over the user's own history, not a 2B LLM (§3.2).
7. The ethical-objector segment is real and well organised. Mozilla had to ship a full AI off switch in Firefox 148
   (Feb 2026). VS Code (Sep 2025) and Zed both added a setting that turns off all AI features. Web publishers restricted
   28%+ of the most-maintained C4 sources from AI crawling in one year (§4).
8. **The chosen default base model (Qwen3.5-2B) publishes no training-data summary** in its Hugging Face repository.
   Fully open-data small models exist (Pleias 1.2B, SmolLM3, Apertus, OLMo 2, Comma). They are weaker. Pick one
   honestly and disclose the choice (§4.2).
9. **Pricing backlash is now a legal risk, not only a PR one.** The Australian regulator sued Microsoft (27 Oct 2025)
   over a Copilot price rise of 45% (Personal, A$109→159) that, it says, hid a cheaper "Classic" plan without AI.
   Local inference costs us nothing per use, so we have no reason to charge for AI or raise prices because of it (§5).
10. **EU AI Act Art. 50 applies from 2 Aug 2026.** A product launched after that date gets no grace period for the
    50(2) marking duty. The final Commission guidelines (20 July 2026) exempt "standard editing" (grammar, spelling,
    minor polishing, translation). **Ghost-text continuation that writes new sentences probably does not fall under
    that exemption.** The agentic change set is the kind of "AI agent" the 50(1) guidance discusses (§6.1).
11. Fine-tuning a 1–3B base model will almost certainly **not** make us a general-purpose AI model provider: the
    indicative test is more than one-third of the original model's training compute. Training our own model from
    scratch at more than about 10^23 FLOP would (§6.1).
12. **The EU Product Liability Directive applies to software, AI included, for products placed on the market after
    9 Dec 2026.** An agent that corrupts a user's finance data is the kind of harm that regime is meant to cover.
    Previews, checkpoints and undo matter legally as well as for UX (§6.2).
13. **Accessibility cuts against grey ghost text.** It is invisible to screen readers unless announced. It is low
    contrast by design, so it either fails people with low vision or looks like real text. Tab-to-accept collides with
    Tab for indentation and focus. WCAG 3.3.4 (financial data: reversible, checked or confirmed) backs the
    preview/confirm/undo pattern (§7).
14. Verdict on the sketch: **keep** the filter bar, formula-from-words, change sets, local-only and off-until-download.
    **Change** ghost text (off by default, not on battery, not Tab, announced, marked), field suggestions (on request,
    cite sources, never money) and categories (rules and history first, LLM last). **Drop** nothing outright. Drop the
    promise "never wrong data" as marketing: it cannot be substantiated (§11).
15. Twenty-five testable commitments and the resource budget are in §8 and §9; the rules are in §10.

---

## 1. Method, evidence levels and limits

Every claim carries a tag:

- **{F}** fetched primary text this session: paper abstracts through the Hugging Face papers API, model cards and file
  listings on Hugging Face, W3C and Microsoft and Zed source on GitHub, and this repository.
- **{X}** a primary source (regulator, company, court, statute) seen only through search-result excerpts, because its
  host was refused by this container's proxy.
- **{N}** reputable press or law-firm analysis seen through search excerpts.
- **{M}** from the model's background knowledge, **not re-verified this session**. Treat it as unverified; each one is
  listed in §12 for a follow-up check.
- **{E}** my own estimate or arithmetic.

Limits:

- This container's proxy refused eur-lex.europa.eu, arxiv.org, export.arxiv.org and hn.algolia.com. The web-fetch
  tool could not reach digital-strategy.ec.europa.eu or twobirds.com. I stopped probing other hosts after that, so
  regulator and press pages were read only as search excerpts. Hugging Face and GitHub worked.
- The shared web-search budget for this run (200 calls across all agents) ran out partway through. Sections 3.2, 4.3
  and 7 therefore rely more on fetched papers and {M} items than planned.
- Hacker News and Reddit sentiment was not sampled. Individual-user complaints appear only as reported in press
  coverage, and are marked as such.
- Quotations are exact copies of text seen in fetched pages or search excerpts. Paraphrases carry no quotation marks.

---

## 2. Privacy and data use

### 2.1 The controversies, 2023–2026

| When | Who | What happened | Reaction and outcome | Evidence |
|---|---|---|---|---|
| Aug 2023 | Zoom | Terms of service appeared to allow training AI on customer content. | Backlash; Zoom rewrote the terms within days to say it does not train on audio, video or chat without consent. | {M} |
| May 2024 | Slack | Its privacy principles said customer data trained "global models", and opting out required the workspace owner to email Slack. | Backlash; Slack clarified the wording. Opt-out-by-email stayed. | {M} |
| Jun 2024 | Adobe | A terms re-acceptance pop-up mentioned access to content "through both automated and manual methods". | Creative-community backlash; Adobe clarified it does not train on customer content. | {M} |
| May–Jun 2024 | Microsoft Recall (local) | Screenshots of everything stored locally; Kevin Beaumont showed the database was a plain SQLite file that other software on the machine could read. A proof-of-concept extractor ("TotalRecall") followed. | 7 Jun 2024: made opt-in at setup, encrypted, Windows Hello required. Launch delayed several times. | {N} [11] |
| May–Jul 2025 | Signal, Brave, AdGuard vs Recall | Signal Desktop turned on "Screen security" by default on Windows 11 (a DRM flag that blanks screenshots); Brave 1.81 and AdGuard blocked Recall by default. Coverage quotes Signal: "Microsoft has simply given us no other option". Signal noted it can interfere with accessibility software. | Other privacy apps now treat even a *local* AI feature as a threat to defend against. | {X}/{N} [12] |
| Jun 2024 → May 2025 | Meta (EU) | Planned to train on EU users' public posts on a legitimate-interest basis. | Paused in June 2024 at the Irish DPC's request. Resumed 27 May 2025 with an objection form after the DPC said Meta had implemented many of its recommendations (statement, 21 May 2025). noyb disputed the legal basis; a German appeals court declined to stop it. | {X}/{N} [1–5] |
| Aug 2024 | X / Grok (EU) | Trained Grok on EU users' posts by default. | The DPC went to the High Court; X agreed to suspend that processing. | {N} [6] |
| Sep 2024 → Nov 2025 | LinkedIn | Opted members in to generative-AI training by default (not in EU/EEA/CH/UK at first). | ICO statement (20 Sep 2024): LinkedIn suspended UK training after the ICO raised concerns. The ICO page update of 23 Sep 2025 says LinkedIn decided to resume. The DPC statement of 7 Nov 2025 describes LinkedIn narrowing the data and improving opt-out notices, and says the DPC has not approved the training or found it compliant. Open Rights Group called opt-out "wholly inadequate to protect our rights". | {X}/{N} [7–9] |
| Dec 2024 – Jan 2025 | Apple Enhanced Visual Search | Photos landmark matching, on by default, sending encrypted image-derived data to Apple. Apple used homomorphic encryption and differential privacy. | Discovered by a developer, not announced. Critics (Matthew Green, Bruce Schneier) objected to the missing consent, not mainly the cryptography. An opt-out after data has been sent is not an effective opt-out. | {N}/{X} [13] |
| Jan–Feb 2025 | Apple Intelligence | iOS 18.3 / macOS 15.3 turned it on automatically for compatible devices. Heise reported 18.3.1 re-enabling it for some users who had turned it off. | Coverage centred on storage use and default-on. | {N} [14] |
| May 2025 → | ChatGPT and court-ordered retention | A US court in *NYT v. OpenAI* ordered OpenAI to preserve user chats, including deleted ones. | Shows that a cloud provider's deletion promise can be overridden by a court. Purely local processing is not exposed to this kind of order. | {M} |
| Jul–Aug 2025 | Shared AI chats | ChatGPT shared links indexed by search engines (feature removed); Meta AI app's Discover feed showing prompts people did not realise were public. | Rapid removals. | {M} |
| Aug 2025 | Anthropic (consumer Claude) | New terms: chats used for training unless the user opts out; retention extended to five years for those who allow training (Anthropic: "We are also extending data retention to five years, if you allow us to use your data for model training."). Deadline 28 Sep 2025. | Press reported the training toggle shown "on" in the consent pop-up and called the control easy to miss. | {X}/{N} [10] |
| Aug 2025 | Firefox 141 local AI | The local "Inference" process (smart tab grouping) caused CPU spikes; one reporter saw it fluctuate between 0.05% and "an astronomical 130% CPU usage". | Bug 1982278, "Abnormal CPU spikes in Firefox 141", marked fixed for 143. Mozilla stressed the processing was private and on-device; users cared about the CPU. | {N}/{X} [15] |
| 2024 → May 2026 | Chrome Gemini Nano | A ~4 GB `weights.bin` downloaded in the background into `OptGuideOnDeviceModel`; deleting it led to re-download while features stayed on; the off toggle was missing for many users. Google says the model is removed when free disk space falls below a threshold. | Repeated "Chrome silently downloads 4 GB" coverage. | {N} [17] |
| Dec 2025 → Feb 2026 | Firefox AI direction | After Mozilla's leadership described an AI-centred direction, users objected. A Firefox developer: "Firefox will have an option to completely disable all AI features. We've been calling it the AI kill switch internally." The CEO: "A real kill switch is coming in Q1 of 2026." | Shipped in Firefox 148 (24 Feb 2026) as "Block AI Enhancements". The Register headline: "Firefox makes AI optional, like it probably should have been all along". Sceptics asked whether components are unloaded or only hidden. | {N} [16] |

### 2.2 The pattern in these cases

1. **Default on.** In every case the trigger was a feature or data use the person never chose (LinkedIn, Meta, X,
   Apple EVS, Apple Intelligence, Chrome Nano, Anthropic's toggle, Recall's first design).
2. **Retroactive scope.** The change covered data or devices that already existed (old posts, existing photo
   libraries, existing installs). The FTC said in Feb 2024 that quietly changing terms to permit AI training could be
   unfair or deceptive [31] {X}.
3. **The burden is on the user.** Opt-outs sit deep in settings (LinkedIn's "Data for Generative AI Improvement"),
   need an email (Slack {M}), or only cover future data (LinkedIn per [9]; Apple EVS per Heise [13]).
4. **Locally stored AI data is a new attack surface.** Recall's lesson: a database of derived data (screenshots, OCR
   text, embeddings) is a gift to malware unless it is encrypted and gated.
5. **Strong cryptography did not buy trust when consent was missing.** Apple EVS is the clearest case. Matthew Green's
   point, as reported, was about learning of a feature only after it was already active [13] {N}.
6. **Trust is lost per feature but punished per brand.** Users answered Firefox's tab-grouping CPU bug with demands
   to turn off *all* AI.

### 2.3 Does "local" change perception? Evidence on both sides

**For:**
- Signal, Brave and AdGuard built defences against *other* software's AI capture. People value control over where
  their data goes [12].
- Mozilla's own framing of the Inference process stressed private, on-device inference "like language translation for
  websites" [15] {N}. Firefox's local translation shipped years earlier without comparable backlash {M}.
- Craft's local tier and Apple's on-device pitch both use "none of your data is sent" as the headline (see `ux.md` §2).

**Against (popular narrative: "local = trusted"):**
- Recall (local), Chrome Nano (local), Firefox tab grouping (local) and Apple Intelligence (mostly local) were all
  criticised. The complaints were about consent, disk, CPU, battery and attack surface.
- Firefox users asked for a kill switch for features that were already local and private.
- Local processing does not remove the trust question about the **vendor's model**. Who trained it, on what data, and
  does the update channel phone home?

**Conclusion:** local processing removes one class of harm (our servers seeing content, court orders, breaches,
retention). It adds others (disk, RAM, battery, a local attack surface). It does nothing for consent, scope or
provenance. Users judge the whole bundle.

### 2.4 How an app can prove "nothing leaves your device": the ladder

| Level | Mechanism | Who can check | Status here |
|---|---|---|---|
| 0 | A sentence in the privacy policy | Nobody | Insufficient alone |
| 1 | In-app **network log** plus **offline mode** | Any user | **Exists.** `crates/emp-integrations/src/netguard/mod.rs` is "the single egress path for every integration", with a network log (last 1,000 entries, no query strings) and an offline mode that refuses every request "before any socket is opened". SPEC §9.18: "No telemetry. EMP sends no telemetry, ever." {F} [48] |
| 1b | Webview **CSP** forbids network from the UI | Technical users | **Exists.** `tauri.conf.json`: `connect-src` is IPC only; `img-src` allows no remote hosts. Model output rendered as Markdown therefore cannot exfiltrate through a remote image URL. {F} [48] |
| 2 | **OS-enforced no-network inference process**: a separate helper with no network capability (macOS App Sandbox without the outgoing-network entitlement; a Windows AppContainer without the internet capability; Linux seccomp/namespaces or Landlock network rules) | Users with Little Snitch, LuLu, OpenSnitch, Windows Firewall or Wireshark; reviewers can read entitlements | To build. API details are {M} and need confirming per OS |
| 3 | **Open weights plus a published SHA-256**, checked at every load. Weights in a data-only format (GGUF/safetensors), never a pickled checkpoint that can execute code on load | Anyone with `shasum` | To build; `ux.md` fact-check #10 proposes incremental hashing during download |
| 4 | **Open-source inference path** (llama.cpp is MIT), ideally a reproducible build of the helper | Developers | Partly available (runner); our glue code would need publishing |
| 5 | **Third-party audit** of the "no egress" claim and the model-update channel (precedents: Cure53 audits of local-first apps; Apple's Private Cloud Compute research environment and bounty) | Everyone, through the report | Later; costs money. {M} for the precedents |

The setup copy must be exact. **The download itself contacts a server**, which sees an IP address and learns that
this person downloaded the model. "Nothing ever leaves your device" is false for that one moment. The true sentence
is: *after the one-time download, the AI makes no network requests*, and the network log shows the download.

### 2.5 Training on user content, telemetry, feedback

- Today's position is the strongest possible: no telemetry, ever (SPEC). Keep it. Any "help improve the model"
  channel must be **export-only**: the user creates a file, reads what it contains, and sends it themselves, as
  `ux.md` §14 proposes. That is also the only route that does not make us a controller of content data under GDPR.
- Make the promise **durable**. Version the privacy statement, keep a public changelog, and state the rule for any
  future change: any new data use would be opt-in, prospective only, and announced before it starts. The FTC's Feb
  2024 warning names retroactive changes [31] {X}.
- The no-training promise has to cover **derived data** too (embeddings, caches, feedback, crash dumps). The
  Recall and Slack cases turned on exactly that ambiguity.

### 2.6 Security is a privacy issue: agents and injected instructions

- Indirect prompt injection: "LLM-Integrated Applications blur the line between data and instructions." Greshake et
  al. showed data theft and API misuse in real systems [42] {F}.
- Simon Willison's "lethal trifecta" (June 2025): private data, untrusted content, and a way to communicate out
  together enable exfiltration {M}. Reported 2025 cases include "EchoLeak", a zero-click exfiltration flaw in
  Microsoft 365 Copilot (June 2025, CVE-2025-32711), and researchers showing Notion 3.0 agents tricked by a document
  into sending workspace data out through a web-search tool (Sept 2025) {M}.
- **Our structural advantage:** no network tool, a CSP with no remote connections, and an inference process with no
  network. That removes the third leg. Injected text can still **corrupt** data (e.g. "set all categories to X"), so
  previews and confirmation stay mandatory for agent changes. Imported text (web clips, CSV memos, Google Docs) is
  always data, never instructions.
- **Recall's lesson applied:** any per-workspace AI cache (KV/prompt caches containing user text, embeddings,
  feedback) is encrypted with the workspace key, deleted on Remove, and dropped from memory when the workspace locks.
  (`ux.md` notes that the saved prefix state contains no user data; per-turn state does.)

---

## 3. Resource costs: disk, RAM, CPU, battery, heat

### 3.1 What people complained about

| Case | Resource | Evidence |
|---|---|---|
| Chrome Gemini Nano | ~4 GB disk, downloaded silently, re-downloaded after deletion; removed by Chrome when disk runs low | {N} [17] |
| Apple Intelligence | MacRumors forum threads say about 7 GB per device; a later MacRumors how-to says up to 21 GB can be saved by disabling it. Turning it off did not immediately free space (TidBITS). | {N} [14]. Apple's own figure not seen this session |
| Firefox 141 | CPU spikes up to ~130% in the Inference process; battery drain; killing the process crashed Firefox (user report via press) | {N}/{X} [15] |
| Recall | Large reserved storage on Copilot+ PCs (Microsoft documents a minimum free-space requirement) | {M} |
| Chrome built-in AI hardware floor | 16 GB RAM and 4 cores on the CPU path, ~20–22 GB free disk | `ux.md` fact-check #22 (search excerpts only) |

These are mostly **consent** failures wearing resource clothes. Users accept large costs they chose (games, Xcode,
Photoshop). They punish costs imposed on them.

### 3.2 What studies say

- **On-device LLMs are memory-bound, and sustained use runs into energy and heat limits.** MELT (Laskaridis et al.,
  arXiv 2403.12844; published at MobiCom 2024 {M}) measured phones and Jetson boards: "the continuous execution of
  LLMs remains elusive, as both factors negatively affect user experience", the factors being energy footprint and
  thermal behaviour. It also found quantisation "drastically reduces memory requirements" at "a non-negligible
  accuracy cost" {F} [37]. These are phones; laptops have more thermal headroom but the direction holds.
- **Generative general-purpose models cost far more energy per task than task-specific models.** "Power Hungry
  Processing" (Luccioni, Jernite, Strubell; arXiv 2311.16863; ACM FAccT 2024 {M}): "multi-purpose, generative
  architectures are orders of magnitude more expensive than task-specific systems for a variety of tasks, even when
  controlling for the number of model parameters" {F} [38]. **Design consequence:** classification-shaped jobs
  (category for a transaction, a select value for a field) should use rules, nearest-neighbour over the user's own
  labelled history, or a tiny classifier. They need no generative model, and they keep working when the model is off.
- **Against the popular "every prompt boils a kettle" narrative:** Google measured its production serving and
  reported that "the median Gemini Apps text prompt consumes 0.24 Wh of energy - a figure substantially lower than
  many public estimates", with "a 33x reduction in energy consumption" over a year, and 0.26 mL of water (arXiv
  2508.15734, Aug 2025) {F} [39]. Caveats: company-reported; a median; excludes training; critics also questioned
  the emissions accounting {M}. For a local 2B model, one call costs less than that. **Frequency** is what matters.

### 3.3 Arithmetic for this app {E}

These are assumptions to be replaced by measurements on the real binary (`scripts/e2e` plus `powermetrics` on macOS,
RAPL on Intel/AMD Linux, and Windows energy estimation):

- **Package power while inferring:** about 10–15 W on Apple Silicon, about 25–35 W on a 4-core x86 laptop running all
  cores. Idle package power is about 1–3 W.
- **One ghost-text suggestion:** with KV reuse while typing, prefill about 50–150 new tokens and decode about 8–20
  tokens. That is about 0.3–1 s on Apple Silicon and 1–3 s on the worst-case x86 (using `ux.md` §18 rates).
  Energy ≈ 15 W × 0.5 s = 7.5 J (0.002 Wh) up to 30 W × 2.5 s = 75 J (0.02 Wh).
- **Triggers per hour of writing:** firing at every pause of ≥ 300 ms gives roughly 300–900 per hour.
- **Extra energy per hour of writing:** about 0.6–19 Wh. A 50–70 Wh laptop battery then loses **roughly 1% to 30% per
  hour** on top of normal use. The low end is invisible; the high end is the Firefox story again.
- **Transaction categories via an LLM:** negligible per transaction. On a 2,000-row import, though, an LLM-per-row
  approach at 1–3 s each takes 30–100 minutes of all-core CPU. Rules plus nearest-neighbour do it in milliseconds.
- **Agentic change sets:** rare and user-initiated. A few seconds of all-core load with visible progress is
  acceptable.
- **RAM:** the default Qwen3.5-2B needs about 1.8–2.1 GB resident at 8k–32k context (`base-models.md` §9.4). On an
  8 GB Windows laptop that is roughly a quarter of physical memory, and about 2.5–3.5 GB is left after Windows and the
  app. Apple raised base Mac memory to 16 GB in late 2024 {M}, but 8 GB x86 laptops remain common, and reports of a
  2026 DRAM price surge suggest budget machines will not grow quickly {M, low confidence}.
- **Disk:** 1.3–1.6 GB for the default at Q4–Q6 (`base-models.md` §7.2) is about 0.5–0.6% of a 256 GB SSD. It is not
  the issue if it is asked for, shown and removable.

**Conclusion:** budget by **duty cycle** (watts averaged over an hour of real use) and by **consent** (nothing runs or
downloads unasked). Do not budget by per-call cost.

---

## 4. Ethical objections to generative AI

### 4.1 How big the segment is

- **Pew (survey 9–15 Jun 2025, 5,023 US adults, published 17 Sep 2025):** 50% more concerned than excited about AI in
  daily life (37% in 2021); 10% more excited than concerned; 38% equally both. About six in ten want more control over
  how AI is used in their lives, versus 17% comfortable with their current control. 57% rate the societal risks as
  high versus 25% for the benefits. {X} [35]
- **Default-off preference (vendor surveys, weaker):** Shift Browser (US, Sep 2026, n=1,005): 32% want to be asked
  before new AI features are enabled and 22% want them off unless they opt in. A Harris Poll for Quad (US, Jul–Aug
  2026, n=2,004): 73% interested in being able to turn AI features on or off, and 74% open to AI recommendations if
  they can easily ignore or turn them off. An Android Authority reader poll (Feb 2026, about 6,600 self-selected
  votes): roughly a third said they actively avoid AI features. {N} [36]
- **Publishers withdrawing consent:** "Consent in Crisis" (Longpre et al., arXiv 2407.14933, 2024) audited 14,000
  domains. In one year, "~5%+ of all tokens in C4, or 28%+ of the most actively maintained, critical sources in C4"
  became fully restricted by robots.txt, and "a full 45% of C4" by terms of service {F} [41].
- **Products changing because of objectors:** Firefox's kill switch [16] {N}. VS Code 1.104 (11 Sep 2025) added
  `chat.disableAIFeatures` "for disabling and hiding built-in AI features provided by GitHub Copilot, including chat,
  code completions, and next edit suggestions" {F} [46]. Zed ships `"disable_ai": false` with the comment "Whether to
  disable all AI features in Zed." {F} [47]. Procreate pledged in Aug 2024 not to put generative AI in its app;
  Vivaldi said it would not build an LLM chatbot into its browser {M}.
- **Evidence that cuts the other way:** the same people use AI. Shift's March 2026 survey reported 32% of US
  respondents using AI every day {N} [36]. Most people want *control*, not *absence*. Only about a fifth say default
  off, a third avoid it, and half are concerned. A design built for the middle (opt-in, quiet, removable) serves all
  three groups.
- **Labelling cuts both ways:** studies report that putting "AI" in a product description lowered purchase intent
  through lower emotional trust (Cicek, Gursoy and Lu, *Journal of Hospitality Marketing & Management*, 2024) and that
  disclosing AI use lowered trust in the discloser (Schilke and Reimann, *Organizational Behavior and Human Decision
  Processes*, 2025) {M}. This is a reason to disclose plainly and factually, and never as marketing. It is not a reason
  to hide.

### 4.2 Training-data provenance and consent

- **The law is unsettled and differs by country** {M, all items}: *Bartz v. Anthropic* (US) ended in a reported
  $1.5B settlement in Sep 2025 after a ruling that treated training as fair use but pirated library copies
  differently; *Kadrey v. Meta* (US, Jun 2025) went for Meta on that record; *Thomson Reuters v. Ross* (US, Feb 2025)
  went against the AI developer; *GEMA v. OpenAI* (Munich Regional Court, Nov 2025) found memorised lyrics infringing;
  *Getty v. Stability AI* (UK High Court, Nov 2025) largely went for Stability.
- **Open-data small models exist {F} [44]:**
  - **Pleias-1.2b-Preview** (Apache-2.0, Common Corpus): "has only been trained on open data out of copyright (public
    domain) or under a permissible license"; its card also claims compliance with the European AI Act.
  - **Apertus** (Swiss AI, Apache-2.0): "trained while respecting opt-out consent of data owners (even retrospectivey
    [sic])". It publishes an EU public training-content summary and a Code of Practice document, gives privacy and
    copyright request addresses, and plans a PII output filter that it "strongly advise[s]" deployers to apply every
    six months. That last point shows how a base model's data can create downstream duties.
  - **SmolLM3-3B** (Apache-2.0): "Fully open model: open weights + full training details including public data
    mixture". It includes an "EU Summary of Public Content" using the Commission template.
  - **OLMo-2-0425-1B** (Apache-2.0, AI2).
  - **Comma v0.1** (7B, Apache-2.0), trained on the 8 TB **Common Pile** of openly licensed text. The authors report
    performance competitive with "Llama 1 and 2 7B" (arXiv 2506.05209) [40] {F}. That is 2023-level capability, which
    is the honest price of strict provenance today.
- **Our current default, `Qwen/Qwen3.5-2B`, is Apache-2.0, but its Hugging Face repository contains no training-data
  summary.** The file list is `.gitattributes, LICENSE, README.md, chat_template.jinja, config.json, merges.txt`,
  weights, preprocessor and tokenizer files, and the README does not describe pretraining data {F} [44]. `MiniCPM5-2B`
  is the same {F}. We therefore **cannot** tell objectors what the default model was trained on. Options:
  (a) disclose that plainly in About and the model card ("The base model's developer has not published its training
  data"); (b) offer an open-data model as an alternative download; (c) choose an open-data base and accept the
  capability cost.
- **Our own training data:** `training.md` already rules out closed-API teacher outputs and uses Apache/MIT
  open-weight teachers plus oracle programs. Publish that recipe as a data statement (sources, licences, synthetic
  share, no user data).

### 4.3 Environmental impact

- Most of the energy objection targets datacentre training and serving at scale (IEA projections {M}; Luccioni et al.
  [38]). Our footprint has two parts:
  1. **The fine-tune**, which we can measure and publish: GPU type, hours, grid region, estimated kWh and CO2e.
  2. **Inference on users' machines**, which their electricity pays for. The duty-cycle budget in §9 is the ethical
    answer: do not spend the user's battery and power on suggestions they did not ask for.
- Evidence against the strongest claims: Google's measured 0.24 Wh median per prompt [39] {F}, though company-reported.

### 4.4 What a respectful app owes this segment

1. A **full off switch that removes the model** and AI caches, and stops the process. Not merely hidden: Firefox was
   criticised for exactly that doubt [16].
2. **No AI-generated content in their documents without a clear action.** Nothing auto-fills and nothing writes in
   the background.
3. **Never asked twice** after "No thanks". There is no AI on Home, no AI badges, and no launch prompt.
4. **Transparency:** base model, licence, training-data statement (or its absence), our fine-tune data statement,
   compute and energy.
5. **No AI-justified price change** (§5), and the product never degrades for those who keep AI off: every action has a
   non-AI path. The brief already says the app is complete without AI.
6. **Respect for a household or team choice:** an admin or managed-device policy that prevents download.

---

## 5. Pricing and bundling backlash

| Case | What | Evidence |
|---|---|---|
| Microsoft 365 Personal/Family (Australia) | Prices rose with Copilot (Personal A$109→A$159, +45%; Family A$139→A$179, +29%). The ACCC alleges the cheaper "Classic" plan without Copilot was visible only to subscribers who started cancelling, and that about 2.7 million people may have been affected. ACCC chair: "We believe many Microsoft 365 customers would have opted for the Classic plan had they been aware of all the available options." Filed 27 Oct 2025; no outcome found as of this file. | {X} [18] |
| Google Workspace | 15 Jan 2025: Gemini folded in and the add-on dropped; Business Standard $12→$14, Business Plus $18→$22; existing customers from 17 Mar 2025. Against the backlash narrative: former add-on buyers paid less ($32→$14). PCWorld's headline: "Google couldn't sell AI for Workspace so it upped the price and bundled". | {N} [19] |
| Notion | 13 May 2025: full AI only on Business; Business $15→$20 per seat per month (first announced as $30, then corrected). | {N} [20] |
| Microsoft 365 commercial | Announced 4 Dec 2025, effective 1 Jul 2026: suite prices up roughly 9–25% (E3 $36→$39), citing Copilot Chat and security additions. | {X}/{N} [21] |

**Lessons:**

1. People object most to **paying for something they did not ask for** and to **having the non-AI option hidden**.
   The second is what turned a pricing complaint into consumer-law litigation.
2. Local inference gives us **zero marginal cost per use**. That removes the usual reasons for credits, limits,
   upsells and AI-justified price rises. Protect that: the absence of AI metering is a selling point.
3. Commit publicly: no price increase attributed to AI; if an AI add-on ever exists, the non-AI plan stays at the same
   price and is shown first.

---

## 6. Regulation and disclosure (EU, UK, US), 2026–2027. Not legal advice.

### 6.1 EU AI Act (Regulation (EU) 2024/1689)

**Our role.** Shipping an app with a built-in AI feature to EU users makes us the **provider of an AI system**. The
person using it is a deployer, but natural persons using AI in a purely personal, non-professional activity are
outside the deployer obligations (Art. 2(10) {M}). Freelancers and businesses using the app professionally are
deployers.

**Article 50 timeline.** Article 50 applies from **2 August 2026**. The Digital Omnibus on AI (provisional agreement
7 May 2026) gave generative systems **already on the market before 2 Aug 2026** a grace period to **2 Dec 2026** for
the 50(2) marking duty only. A system placed on the market after 2 Aug 2026 must comply from day one {N} [24]. Whether
the Omnibus is published in the Official Journal could not be confirmed (sources disagree) {N} [24].

**50(1), disclosure of interaction.** Systems intended to interact directly with people must tell them they are
interacting with AI unless that is obvious. The Commission's final Article 50 guidelines (C(2026) 5054, adopted
20 Jul 2026; OJ C/2026/6005) are non-binding and include a section on **AI agents** under 50(1) {N}/{X} [22]. I could
not read that section. Our multi-step change sets are agent-like; ghost text and the filter bar arguably are not
"interaction" in the chatbot sense. *Safe reading:* label every AI suggestion and change set at the point of use
("Suggested", plus "by the AI model on this computer" one hover away), and disclose at setup. `ux.md` fact-check #9
adds that 50(5) needs the information at the first interaction, which covers a second person using the same workspace.

**50(2), machine-readable marking of AI-generated text.** Providers of systems generating synthetic text must mark
outputs in a machine-readable, detectable way, unless the system performs "an assistive function for standard
editing" or does not substantially alter the input (Recital 133: the marking obligation "should not cover AI systems
performing primarily an assistive function for standard editing") {X} [22]. The final guidelines' examples of
standard editing: "Grammar correction and spellchecking, linguistic and minor stylistic polishing that do not change
the substance, meaning, style or messaging of text, AI-generated translations of text" {X} [22]. Bird & Bird reports
that the final text widened the exceptions compared with the draft {N} [22]. How this maps to our features is my
reading, to be confirmed by counsel:

| Feature | 50(2) reading | Confidence |
|---|---|---|
| Ghost-text **continuation** (new sentences) | Generates new content, so outside "standard editing". **Marking likely needed.** | Medium |
| Filter from plain language | Output is a filter (configuration), not content published as text. Probably outside 50(2). | Medium |
| Formula from description | Output is a formula, an instruction to the engine. Probably outside; arguable. | Low–medium |
| Suggested field values / categories | Short labels chosen from the user's own options. Probably minimal; arguable. | Low |
| Change set that creates pages with text | Generated text. **Marking likely needed** for generated prose. | Medium |

- **The Code of Practice on Transparency of AI-generated Content** (final 10 Jun 2026; Commission opinion 8 Jul 2026
  that it "adequately covers the obligations provided for in Articles 50(2), (4) and (5) AI Act") recommends combining
  metadata with imperceptible watermarking. It expects providers to keep a detection solution available, and supplies
  three EU icons {X}/{N} [23].
- **Practical mechanism for a local editor:** per-block provenance metadata (`origin: 'ai-suggested', accepted_by:
  user, model: <id>`) stored with the block, kept in native export, and surfaced by an in-app "show AI-written text"
  view. Text watermarking of a 2B model's output is unreliable for short spans; counsel must decide whether metadata
  is enough. This dovetails with `ambient-ux.md` §11's "provenance on writes" seam.
- **Retroactivity:** content generated before 2 Aug 2026 need not be marked {N} [22]. That does not matter to us, since
  we ship later.

**General-purpose AI (GPAI) model obligations** (Chapter V, applicable since 2 Aug 2025):

- Commission GPAI guidelines (18 Jul 2025): the indicative criterion for a GPAI model is training compute above
  **10^23 FLOP** for a model that can generate language. A **downstream modifier** becomes the provider of a GPAI
  model when its modification uses more than **one third** of the original model's training compute. If that compute
  is unknown, a fallback of one third of the threshold applies. The modifier's obligations then cover only the
  modification {X}/{N} [25].
- Arithmetic (6·N·D FLOP) {E}:
  - A fine-tune of a 2B model on 5B tokens is 6 × 2e9 × 5e9 = 6e19 FLOP, about 0.2% of the 3.3e22 fallback line.
  - Even 100B tokens of continued pretraining or distillation is 1.2e21 FLOP, under 4%.
  - Crossing the line takes about **2.8 trillion tokens** of training on a 2B model. Our fine-tuning will not make us a
    GPAI provider.
  - **If** the "small model that beats 20B models" ambition becomes training a 1–2B model from scratch on more than
    about 8–10T tokens (SmolLM2 used about 11T for 1.7B [43] {F}), we cross 10^23 and become a GPAI provider. We would
    then owe technical documentation, a copyright policy, and a public training-content summary on the Commission
    template. If we released the weights under a free and open-source licence, the documentation duties would be
    lighter, but the copyright policy and summary would remain {M on the exemption details}.
  - SmolLM3 and Apertus show the summary is doable for small teams [44] {F}.
  - Open question: whether teacher compute spent generating synthetic data counts towards "compute used for the
    modification".
- **High-risk:** Annex III lists creditworthiness evaluation of natural persons {M}. A personal-finance assistant for
  the user's own use is not that. Never build features that score people for third parties (lenders, landlords).
- **AI literacy (Art. 4)** has applied to providers and deployers since 2 Feb 2025. The Omnibus reportedly moved the
  emphasis onto Member States and the Commission {M}. Train our own team regardless.

### 6.2 EU Product Liability Directive (EU) 2024/2853

- Applies to products placed on the market or put into service **after 9 Dec 2026**. "Product" includes software,
  "applications or AI systems". Liability is strict (no fault needed). Updates and cybersecurity weaknesses can be
  defects. A substantial update to an older product can bring it under the new regime {N} [26].
- Compensable damage includes **destruction or corruption of data not used for professional purposes** {M, verify the
  article text}. An agentic change set that silently rewrites a user's finance records is exactly this harm.
  Mitigations that also help the defence: preview before apply, automatic checkpoint, one-step undo, backups, and no
  background writes.
- Free and open-source software supplied outside a commercial activity is excluded {M}. Our commercial app is not.

### 6.3 Cyber Resilience Act (Regulation (EU) 2024/2847) {M}

Reporting duties apply from **11 Sep 2026**; most obligations from **11 Dec 2027**. A desktop app sold in the EU is a
product with digital elements. The model download and update channel is part of the product. That means signed
artefacts, vulnerability handling and an SBOM. CLAUDE.md lists SBOM as optional (P1); for EU sales after Dec 2027 it
will not be optional.

### 6.4 GDPR and ePrivacy

- **Household exemption (Art. 2(2)(c), Recital 18):** the user's own processing is outside the GDPR, but Recital 18
  continues: "this Regulation applies to controllers or processors which provide the means for processing personal
  data for such personal or household activities" {X} [27].
- **Is the app vendor a controller of purely local processing?** The conventional view is no, when the publisher has
  no access to the data and processing happens only on the device. Academic work (Dahi and Compagnucci; Chen, Edwards
  et al.) argues device and software makers can be controllers through their influence over purposes and means, even
  without receiving data {N} [29]. This is unsettled. Practical answer: apply data protection by design (Art. 25)
  anyway; write a short DPIA-style assessment; never receive content.
- **What we do process:** model-download server logs (IP addresses are personal data), any account or licence data,
  support emails, and any user-exported feedback files. Minimise and delete them.
- **ePrivacy Art. 5(3):** reading or storing information on the user's terminal needs consent unless strictly
  necessary for the service requested (EDPB Guidelines 2/2023, v2.0 adopted 7 Oct 2024) {X} [28]. Telemetry or
  "usage analytics" would need consent. Downloading the model **when the user clicks Download** is the requested
  service.
- **Personal data inside the base model:** the EDPB's Opinion 28/2024 says models trained on personal data are not
  automatically anonymous {M}. Apertus's planned PII output filter [44] {F} shows one developer treating this as a
  downstream duty. Our risk is low (output stays on the user's device), but mention it in the DPIA.
- **CNIL's mobile-app recommendation** (final version, amended March 2025) encourages architectures that work offline
  without collecting personal data {X} [30]. It is a good precedent to cite for our design.

### 6.5 UK

- UK GDPR and the Data (Use and Access) Act 2025 {M}.
- The ICO's LinkedIn statements show the regulator engages on AI-training defaults, but LinkedIn resumed anyway [7]
  {X}.
- The DMCC Act 2024 gave the CMA direct consumer-law fining powers (up to 10% of global turnover) from April 2025 {M}.
  Hidden cheaper plans and pressure tactics are the target.
- There is no AI Act.

### 6.6 US

- **FTC Act §5 (deception, unfairness):**
  - Feb 2024 FTC blog: changing terms quietly or retroactively to allow AI training may be unfair or deceptive [31]
    {X}.
  - The current FTC set aside its 2024 Rytr consent order on 22 Dec 2025, citing the AI Action Plan and noting that
    "consumers benefit from the invention and availability of new tools". It said it would keep policing companies
    that misrepresent AI capabilities [32] {N}.
  - **Lesson:** "nothing leaves your device", "never wrong" and "private" are factual claims the FTC can test. They
    must be literally true.
  - The FTC's 2022 dark-patterns report and the 2025 Amazon Prime settlement (reported at $2.5B) show defaults and
    cancellation flows are enforcement targets {M}.
- **California AI Transparency Act (SB 942, amended by AB 853):** operative 2 Aug 2026. It applies to "covered
  providers" of publicly accessible generative AI systems with over 1,000,000 monthly users, and its latent and
  manifest disclosure duties concern images, video and audio. SB 1000 would remove the user threshold; its status is
  unconfirmed {N} [34]. A text-only local feature looks out of scope today. Watch SB 1000.
- **Federal pre-emption push:** Executive order of 11 Dec 2025, "Ensuring a National Policy Framework for Artificial
  Intelligence", creating an AI Litigation Task Force against state AI laws. State laws stay in force unless struck
  down {X}/{N} [33]. Colorado's AI Act (high-risk consequential decisions, delayed to mid-2026 {M}) does not fit our
  features if we never make decisions about consumers for others.

### 6.7 DSA, DMA and dark patterns in the EU

- The DSA's dark-pattern article (Art. 25) binds **online platforms**. The DMA binds designated gatekeepers. A local
  desktop app with no hosting service is neither, so neither applies directly {M analysis}.
- Defaults and pressure tactics are governed by the **Unfair Commercial Practices Directive** and the **Consumer
  Rights Directive**. The Commission's planned **Digital Fairness Act** (dark patterns, subscription traps,
  personalisation) was expected as a proposal around late 2026 {M}. Its status is unknown here.
- Designing as if the DSA's dark-pattern standard applied costs nothing: no pre-ticked consent, no asymmetric buttons,
  no repeated nags.

### 6.8 Disclosure checklist (planning summary)

| Duty | Applies? | Our mechanism |
|---|---|---|
| AI Act 50(1) interaction disclosure | Likely, for agent change sets; safe to apply everywhere | "Suggested" label plus hover detail; setup statement; first-use line |
| AI Act 50(2) machine-readable marking | Likely for prose continuation and generated page text | Per-block provenance metadata kept in export; in-app viewer; counsel to confirm sufficiency |
| AI Act GPAI provider duties | No, for fine-tuning (≪ one-third compute); yes if we pretrain over ~10^23 FLOP | Keep a compute ledger; publish data statement anyway |
| PLD strict liability (after 9 Dec 2026) | Yes (software is a product) | Preview, checkpoint, undo, backups, no background writes |
| CRA | Yes from 2026/2027 | Signed model downloads, SBOM, vulnerability process |
| GDPR | For our servers (download logs, support) yes; for local content, unsettled | Never receive content; minimal logs; DPIA-style note |
| ePrivacy 5(3) | Telemetry would need consent | No telemetry (SPEC) |
| FTC §5 / UCPD / ACCC / CMA | Yes (claims, pricing, defaults) | Literal, testable claims; no hidden plans; no dark patterns |
| California SB 942 / AB 853 | Probably not (text, scale) | Monitor SB 1000 |

---

## 7. Accessibility

WCAG 2.2 text, fetched from the W3C repository {F} [45]:

- **3.3.4 Error Prevention (Legal, Financial, Data), AA:** "For web pages that cause legal commitments or financial
  transactions for the user to occur, that modify or delete user-controllable data in data storage systems ... at
  least one of the following is true: Reversible ... Checked ... Confirmed". An AI change set that modifies finance
  rows or deletes data must be reversible **and** confirmed. That is the sketch's Confirm plus Undo, which matches this
  criterion.
- **3.2.2 On Input, A:** "Changing the setting of any user interface component does not automatically cause a change
  of context unless the user has been advised of the behavior before using the component." Typing into the filter bar
  must not apply a filter that reorganises the view without notice. Show the parsed filter, then apply it on Enter.
- **4.1.3 Status Messages, AA:** status messages must be programmatically determinable "such that they can be presented
  to the user by assistive technologies without receiving focus". A suggestion's appearance, a "Suggested filter", and
  "Change set ready" need polite live-region announcements.
- **2.1.2 No Keyboard Trap, A** and **2.1.4 Character Key Shortcuts, A:** Tab is not a character key, so 2.1.4 does not
  strictly apply to Tab-accept. But Tab is the primary focus-navigation key and, in a block editor, the list-indent
  key. Overloading it with "accept suggestion" breaks a learned behaviour and can strand keyboard users. VS Code exposes
  inline completions through an **Accessible View** and **accessibility signals** that flag "inline suggestions" on a
  line {F} [46]. Copy that model.

Further problems with the sketch's ghost text:

- **Visual only.** Grey text is not in the accessibility tree unless we put it there. Screen-reader users miss it or,
  worse, have it read as document text.
- **Contrast trap.** If ghost text meets 4.5:1, sighted users can confuse it with real text. If it doesn't, people with
  low vision can't read it. Distinguish it by more than colour (e.g. italic plus a dotted underline) and still meet
  contrast.
- **Cognitive load.** Text appearing at the caret competes for attention. People with attention or reading
  difficulties may find it disruptive (W3C COGA guidance) {M}. That is one more reason for **off by default**.
- **Privacy protections can break assistive tech.** Signal's anti-Recall screen security "may also interfere with
  accessibility software" [12] {N}. Our own protections (screen-capture blocking, lock) must be tested with screen
  readers.

Accessibility can also be a reason **for** AI: plain-language filters and formulas from words lower barriers for
people who struggle with syntax or numbers {M; studies on disabled people's use of generative AI exist, e.g. Glazko et
al., ASSETS 2023}. So the on-demand features are the most defensible part of the sketch.

**Legal scope:** the European Accessibility Act (Directive 2019/882) has applied since 28 Jun 2025. It covers
e-commerce, consumer banking, e-books and consumer computers and operating systems; a standalone productivity app is
likely outside it {M}. Use EN 301 549 / WCAG 2.2 AA as the target regardless.

---

## 8. Commitments: what we promise and how a user can check it

Each commitment is written to be public, literal and testable. The "Internal test" column is what CI or `scripts/e2e`
asserts on the real desktop binary.

| # | Promise (user-facing wording, plain) | How a user can check | Internal test |
|---|---|---|---|
| C1 | AI is off until you turn it on. Nothing is downloaded until you click Download. | Fresh install: the data folder has no model file; Settings shows "Not installed"; the network log has no model host. | e2e: fresh profile, walk every route, assert no model file, no model-host entry in the network log, no inference process. |
| C2 | After the one-time download, the AI makes no network requests. | Network log; offline mode on and AI still works; firewall tools (Little Snitch, LuLu, OpenSnitch, Windows Firewall) show no connections from the AI helper. | e2e: run every AI feature under a deny-all egress proxy and assert zero attempts. The helper ships without network entitlements; a packaging check asserts this. |
| C3 | We never receive your notes, data or prompts. No telemetry, no analytics, no crash reports with content. We do not train on your data. | Network log; published source of the egress layer (NetGuard). | Static check: the inference helper links no HTTP client; the app's NetGuard has no AI connector except the download host. |
| C4 | If we ever change C3 it will be opt-in, never apply to past data, and be announced in the app before it starts. | Versioned privacy statement with changelog. | Release checklist item. |
| C5 | Off means off. Turning AI off stops the AI process and frees its memory within seconds. | Activity Monitor / Task Manager shows no AI helper. | e2e: toggle off; assert the process exits ≤ 5 s and RSS returns to baseline ± 50 MB. |
| C6 | Remove deletes the model and every AI cache. Settings shows exactly how much space it frees. | Folder gone; Settings shows 0 bytes; disk free rises by that amount. | e2e: install, use, Remove; assert no files under the model dir or workspace AI cache keys. |
| C7 | Nothing is written into your documents or data until you accept it. Every accepted change is one step you can undo. | Try it; ⌘Z; page history. | e2e for each surface: suggestion shown, Esc, assert no write; accept, undo, assert byte-identical restore. |
| C8 | Big changes are previewed first, and a restore point is saved before they apply. | The change-set preview; version history shows "Before AI changes". | e2e: change set creates a checkpoint before apply; undo restores it. |
| C9 | Numbers come from the app's calculations, never from the AI. | "Show math"; formulas visible; values update when data changes. | Unit: model tool outputs are formulas, filters or rules; any literal number must appear in the source (grounding check, `ambient-ux.md` rule 5). |
| C10 | AI suggestions are labelled. Text the AI wrote keeps a marker in the file and in exports. | Hover a suggestion; export and inspect metadata; "Show AI-written text" view. | Unit: accepted AI blocks carry provenance; export round-trip keeps it. |
| C11 | We publish what the model is: base model, version, licence, file hash, what we trained it on, how much compute and energy that took, and whether the base model's developer published its training data. | About → AI model; a public model card; `shasum -a 256` of the file. | Release checklist: card exists, hash matches the shipped file. |
| C12 | The model file is data, not a program, and is checked every time it loads. | Hash in About. | Unit: refuse to load on hash mismatch; refuse any non-GGUF/safetensors format. |
| C13 | AI never costs extra in 1.x, and prices never go up because of AI. If a paid AI option ever exists, the plan without it stays at the same price and is shown first. | Pricing page history. | Business rule, reviewed at each pricing change. |
| C14 | We won't nag. If you say no, we don't ask again. There's no AI prompt at launch, no badge, and nothing on Home. | Use the app. | e2e: after "No thanks", walk every route; assert no AI entry points except Settings. |
| C15 | AI never runs in the background without your permission, and never on battery saver. | Activity Monitor while idle. | e2e: idle 10 min with AI on, CPU of the helper = 0; simulated low-power mode stops ambient features. |
| C16 | The AI stays within the published limits for memory, disk, CPU and battery (§9), and Settings shows its live memory and disk use. | Settings row versus OS tools. | Perf spec on the real binary, every release, on the reference machines. |
| C17 | When your encrypted workspace locks, the AI stops and its memory is released. AI caches are encrypted with your workspace. | Lock, then check the process list. | e2e: lock; assert helper exit; inspect stored caches are ciphertext. |
| C18 | The app is complete without AI. Everything the AI can do, you can do without it. | Use with AI off. | Feature map: each AI action has a non-AI path (filter UI, formula bar, category picker, templates). |
| C19 | Imported or pasted content can never give the AI instructions to send data anywhere (it has no way to). | Reading the security note; the helper has no network. | Red-team suite: injected instructions in imported docs/CSV; assert no egress (C2) and no unconfirmed writes (C7). |
| C20 | Administrators and parents can switch AI off for a device and block the download. | Documented policy key / config file. | e2e: policy present → AI settings disabled with an explanation; download refused. |
| C21 | All AI features work with keyboard and screen readers; suggestions are announced and can be reviewed in a list. | VoiceOver/NVDA test script published. | Accessibility spec: live-region announcements; accessible review view; no Tab conflict in lists. |
| C22 | Model updates are offered, never forced: we show the size and you choose when. | Settings → AI model → "Update available (1.3 GB)". | e2e: no automatic model download after an app update. |
| C23 | Downloads respect metered connections. | Set a connection as metered; the download waits and asks. | Platform test per OS (Windows metered flag, macOS Low Data Mode {M}). |
| C24 | We tell you what the AI cannot be trusted to do: it can be wrong, so it proposes and you decide. | Setup and Settings copy. | Copy review: no "never wrong" or accuracy claims without a measured basis. |
| C25 | We keep the AI's footprint honest: our training energy and compute are published, and suggestions that cost battery are off by default. | Model card; default settings. | Release checklist. |

---

## 9. Resource budgets (proposal, to be measured on the real binary)

Reference machines are the brief's worst case (4-core x86, 8 GB RAM, no discrete GPU, Windows 11) and an 8 GB Apple
Silicon Mac. "Helper" means the separate AI process.

| State | Disk | RAM | CPU | Network | Battery / heat | Startup |
|---|---|---|---|---|---|---|
| **Off, not installed** (default) | 0 bytes for AI (code ships, no model) | 0 extra; the AI UI chunk is not loaded | 0 | 0 requests | 0 | No change to brief §5 targets (window ≤ 1 s, Home ≤ 1.5 s) |
| **Installed, off** | Model file only (≤ 1.6 GB default tier; ≤ 3 GB optional large tier) | 0 extra; no helper running | 0 | 0 | 0 | No change |
| **On, idle** | Model + caches ≤ 1.1 × model (caches capped at 256 MB, in the encrypted workspace) | Helper exits after 3 min idle (configurable 1–15 min), immediately on lock, and on OS low-power mode; RSS back to baseline ± 50 MB within 5 s of exit | 0% when no request is pending | 0 | 0 | Helper cold start ≤ 2 s (Mac), ≤ 5 s (x86), shown as a status (`ux.md` §18) |
| **On, ambient suggestions** (ghost text etc., only if the user enabled them) | — | Resident ≤ 2.2 GB at default context; refuse to load if available memory < model + 1 GB; never push the system into swap (shrink context or skip instead) | ≤ 2 threads, below-normal OS priority; cancelled by the next keystroke; never adds keystroke latency (p99 unchanged with AI on vs off) | 0 | Average added package power ≤ 1 W over an hour of active writing (≈ ≤ 2% of a 50 Wh battery per hour); paused on battery saver | — |
| **On, explicit action** (formula, filter, change set) | — | Same as above | Up to physical cores − 1 while the app is focused; below-normal priority; progress shown after 1 s; Cancel always available | 0 | All-core load only while a user-started action shows progress; ≤ 30 s typical; never sustained without a visible task | — |
| **Background work** (e.g. building an embeddings index) | Counted in the cache cap | — | **None without consent.** With consent: AC power only, user idle ≥ 2 min, ≤ 1 core, stops within 1 s of input, visible progress with Pause | 0 | Never on battery | — |
| **Download** | Model size + temporary ≤ model size | — | Hash while downloading (no separate verification pass) | One host, through NetGuard, in the network log; resumable; waits on metered connections | — | — |

Why these numbers:

- "Zero when off" follows from the brief's "no idle CPU" (`ULTRANOTE-1.0.md` §5) and the Chrome/Firefox cases.
- The 1 W ambient budget comes from §3.3: it keeps ghost text at the invisible end of the 1–30% per-hour range.
- The helper exit after idle follows `ux.md` §18 (5 min). I propose 3 min, plus immediate exit on lock and in low-power
  mode, because of the Recall and battery evidence.
- The memory rules follow `base-models.md` §9.4 (2.5–3.5 GB headroom on 8 GB Windows) and `ux.md`'s fact-check on
  reported versus nominal RAM.

---

## 10. Rules for us

Each rule is testable; the evidence that motivates it follows the dash.

**Consent and defaults**

1. **Do not download, install or start any AI component until the user clicks a button that states the size.** Test:
   fresh-profile e2e (C1). — Chrome's silent 4 GB [17]; Apple Intelligence default-on [14]; Pew: about 6 in 10 want
   more control [35].
2. **Do not turn on any AI feature, or change an AI default, through an app update.** Test: upgrade e2e from the
   previous version keeps every AI setting byte-identical. — Apple 18.3.1 re-enabling AI for people who had turned it
   off [14]; LinkedIn and Meta default changes [1–9].
3. **Do not show an AI prompt at launch, an AI badge, or any AI entry point on Home. After "No thanks", show no AI
   offer anywhere except Settings.** Test: route walk after decline (C14). — The Firefox backlash [16];
   Shift/Harris data on wanting to be asked or to ignore [36].
4. **Ambient features (ghost text, proactive suggestions) are off by default even after the model is installed. Each
   one is turned on separately.** Test: post-install settings snapshot. — The battery arithmetic (§3.3); only 22–32%
   want it off or asked first, but consent is what turns indifference into trust [36].
5. **Offer a single "Turn off and remove AI" action that stops the helper, deletes the model and all AI caches, and
   reports the bytes freed.** Test: C5 and C6. — Firefox kill switch and the doubt whether it only hides [16]; VS Code
   `chat.disableAIFeatures` [46]; Zed `disable_ai` [47].
6. **Support a managed policy that disables AI and blocks the download.** Test: C20. — Household and team choice;
   Chrome-style enterprise policies {M}.

**Data use and privacy**

7. **Never send content, prompts, outputs or usage data anywhere. Feedback leaves only as a file the user exports and
   reads first.** Test: deny-all egress e2e (C2, C3). — SPEC §9.18 "No telemetry"; ePrivacy 5(3) [28]; the Slack,
   LinkedIn and Anthropic training controversies [7–10].
8. **Never change a data-use promise retroactively. Any new use is opt-in, prospective, and announced in-app before it
   starts.** Test: release checklist and the privacy-statement changelog. — FTC Feb 2024 [31]; LinkedIn's opt-out
   covering only future data [9].
9. **Write copy that is literally true: "After the one-time download, the AI makes no network requests." Never "nothing
   ever leaves your device".** Test: copy review against C2. — FTC deception standard [32]; the download contacts a
   server (§2.4).

**Proof**

10. **Run inference in a separate helper process that the OS forbids from using the network, and ship a packaging test
    that fails if the helper gains a network entitlement or links an HTTP client.** — Recall's local store abuse [11];
    the lethal trifecta {M}; the evidence ladder (§2.4).
11. **Route the model download only through NetGuard, so it appears in the network log and obeys offline mode.** Test:
    e2e checks the log entry; offline mode blocks the download with a clear message. — The existing egress design
    [48].
12. **Publish the model's SHA-256 and verify it at every load. Load only GGUF or safetensors.** Test: unit (C12). —
    The integrity ladder (§2.4).

**Security**

13. **Give the model no tool that reaches the network, the clipboard, the file system outside the workspace, export,
    sharing, encryption settings or deletion of data.** Test: a tool-registry allowlist test. — Greshake et al. [42];
    EchoLeak and Notion 3.0 {M}.
14. **Treat all imported and pasted text as data. Never let it trigger a write without the user confirming a preview.**
    Test: red-team suite (C19). — Indirect prompt injection [42].
15. **Encrypt every AI cache containing user text with the workspace key, delete it on Remove, and exit the helper on
    lock.** Test: C17. — Recall's plaintext SQLite [11].

**Resources**

16. **Measure and publish AI resource use per release on the reference machines. Fail the release if §9 budgets are
    exceeded:** 0 CPU idle, ≤ 2.2 GB RSS, ≤ 1 W average ambient, no keystroke-latency regression. — Firefox 141 CPU
    spikes [15]; MELT on energy and heat [37].
17. **Pause ambient features on battery saver or low-power mode and when the battery is below 20%. Explicit actions
    still work.** Test: simulated power state. — MELT [37]; §3.3.
18. **Use the cheapest sufficient mechanism: rules, the user's own history, nearest-neighbour or a tiny classifier
    before a generative model. Categories and select values must work with the model off.** Test: feature works with
    AI removed. — "Orders of magnitude" energy gap [38].
19. **Do no background indexing, embedding or "smart" pre-computation without explicit consent, and then only on AC
    power while the user is idle.** Test: idle e2e with AI on (C15). — Chrome and Firefox background-cost complaints
    [15][17].
20. **Never re-download a removed model and never auto-update the model. Show the size and let the user choose.** Test:
    C22. — Chrome re-downloading `weights.bin` [17].

**Ethics and transparency**

21. **Ship a public model card at launch: base model and licence, whether the base developer publishes training data,
    our fine-tune data statement (sources, licences, synthetic share, "no user data"), and compute, kWh and CO2e of our
    training.** Test: release checklist (C11). — Qwen3.5-2B publishes no data summary [44]; SmolLM3/Apertus show it's
    feasible [44]; Pleias/Common Pile show open-data options [40][44].
22. **Evaluate at least one open-data base model (Pleias 1.2B, SmolLM3, OLMo 2 1B or Apertus) in the same bake-off as
    the default, and record the capability gap. Offer it as a choice if the gap is acceptable for the on-demand
    features.** — "Consent in Crisis" [41]; the provenance objection; the honest capability cost (Comma ≈ Llama 1/2 7B
    [40]).
23. **Generate no content into a document without an explicit user action on that document.** Test: C7. — Ethical
    objectors (§4.4); 50(2) marking scope [22].

**Pricing**

24. **Do not charge for, meter or limit local AI, and never attribute a price change to AI. If a paid AI option ever
    exists, show the plan without it first, at an unchanged price.** — ACCC v Microsoft [18]; Workspace and Notion
    bundling [19][20].

**Regulation and disclosure**

25. **Label every AI suggestion and change set at the point of use, and disclose at setup and in About that features
    use an AI model running on this computer.** Test: UI audit. — AI Act 50(1) and 50(5) [22]; `ux.md` fact-check #9.
26. **Store provenance metadata on every accepted AI-generated block and keep it in native exports. Get counsel's
    sign-off on whether that satisfies 50(2) before EU launch.** Test: export round-trip (C10). — AI Act 50(2), final
    guidelines and Code of Practice [22][23].
27. **Keep a training-compute ledger (FLOP per run, including any continued pretraining or distillation). Trigger a
    GPAI-provider legal review if cumulative modification compute exceeds 1e22 FLOP, or if we pretrain any model.** —
    GPAI guidelines' one-third and 10^23 criteria [25].
28. **Checkpoint before every multi-object AI change, and keep undo for at least the session.** Test: C8. — PLD data
    damage [26]; WCAG 3.3.4 [45].
29. **Do not build any feature that scores or decides about people for third parties (credit, tenancy, employment).**
    — Annex III high-risk categories {M}.
30. **Make no accuracy claim ("never wrong", "always right") in UI, marketing or the store listing without a published
    measurement.** — FTC deception focus on misrepresented AI capability [32]; ACCC and UCPD.

**Accessibility**

31. **Announce every suggestion and change set through a polite live region, provide a keyboard-reachable list to
    review them, and never bind accept to Tab inside lists or where Tab moves focus.** Test: screen-reader script
    (C21). — WCAG 4.1.3, 2.1.2 [45]; VS Code's Accessible View and signals [46].
32. **Distinguish ghost text by more than colour while meeting 4.5:1 contrast. Offer an "announce only" mode for
    screen-reader users.** Test: contrast check plus visual review. — WCAG 1.4.3 / 1.4.1 {M}; §7.
33. **Never apply a parsed filter or formula on keystroke. Show it, then apply on Enter or click.** Test: e2e. — WCAG
    3.2.2 [45].
34. **Test privacy protections (screen-capture blocking, lock) with screen readers before shipping.** — Signal's note
    that its Recall blocker can interfere with accessibility software [12].

---

## 11. The current sketch, judged

| Element | Verdict | Reasons (from this angle) |
|---|---|---|
| **Grey ghost-text completions while writing, accepted with Tab** | **Change** | Highest duty cycle, so the biggest battery and heat cost (§3.3, up to ~30% of a battery per hour at the high end). It generates new text, so EU 50(2) marking likely applies (§6.1). It is invisible to screen readers, creates a contrast dilemma, and Tab collides with indentation and focus (§7). Writing-quality risks are covered in `ambient-ux.md` §9. **Change to:** off by default, even after the model is installed; enabled per workspace; triggered after a longer pause or on demand (a shortcut); paused on battery saver; ≤ 2 threads; accept key not Tab inside lists (configurable, e.g. → at end of line); live-region announcement and review list; accepted text carries provenance metadata. |
| **Suggested values for empty database fields** | **Change** | Background bulk-fill would be the Notion/Coda "AI column" pattern people object to (`ambient-ux.md` §9) and a PLD data-damage exposure. **Change to:** only when the user opens or focuses an empty cell or asks for a column. Values come from the column's own options and the user's rows (nearest-neighbour first). The suggestion shows its source rows. Never for money, tax, dates of financial events, or anything sent off-device. It works with the model removed for select/category fields. |
| **Plain-language filter bar producing a real, editable filter** | **Keep** | User-initiated, so a low duty cycle. The output is a deterministic filter the user can inspect, not generated content, so it is probably outside 50(2). Accessible (text input). It helps people who find filter UIs hard. **Add:** apply on Enter, not on keystroke (WCAG 3.2.2); announce the parsed filter; keep the manual filter UI equal. |
| **Spreadsheet formula from a description, engine-computed result previewed before insert** | **Keep** | User-initiated; the engine computes the number (rule 9); the preview is the confirmation step; a formula is an instruction, not a value. **Add:** show the cells read and the formula text; never insert literal values; record provenance on the cell. |
| **Suggested categories for new transactions** | **Change** | This is classification. A 2B generative model is the wrong tool on energy grounds ([38]), and on a 2,000-row import it would mean tens of minutes of CPU (§3.3). Money is where "never wrong data" matters most (PLD, WCAG 3.3.4). **Change to:** rules plus nearest-neighbour over the user's own labelled history, working with AI off. Use the LLM only as an optional fallback for unseen payees, as a chip, never auto-applied, never altering amounts. |
| **Bigger requests produce an in-place, previewed change set with one Confirm and one Undo** | **Keep, with conditions** | It matches WCAG 3.3.4 (confirmed + reversible) and is the best defence under the PLD. The user initiates it, so the duty cycle is fine. **Add:** automatic checkpoint before apply; a tool allowlist with no network, export, delete-data or encryption tools (rule 13); imported text treated as data (rule 14); "Suggested by the AI model on this computer" disclosure (50(1)); provenance on generated pages (50(2)); visible progress and Cancel for any all-core run. |
| **Everything runs locally and nothing leaves the device** | **Keep, strengthen, and reword** | Necessary but not sufficient (§2.3). **Strengthen** with an OS-enforced no-network helper, NetGuard-routed download in the network log, a published hash, an open runner and, later, an audit (§2.4). **Reword** to "After the one-time download, the AI makes no network requests". The download itself contacts a server. |
| **AI stays off until the user chooses to download the model (1–3 GB)** | **Keep, with changes** | Opt-in is the single most important trust decision (§2.1–2.2). **Change:** default tier ≤ 1.6 GB (Qwen3.5-2B Q4–Q6 is 1.28–1.58 GB per `base-models.md`), with 3 GB only as an optional larger tier. No launch prompt, no badge, one discoverable entry in Settings; "No thanks" is permanent. A single Remove action deletes everything. No automatic model updates. Respect metered connections. Managed policy to block. Ambient features stay off after download until enabled one by one. |
| **Implied promise: "never giving wrong data"** | **Change (as a promise)** | A model cannot guarantee it, and an unsubstantiated accuracy claim is a deception risk (FTC, ACCC, UCPD) [18][32]. Promise the mechanism instead: numbers come from engines, nothing is written without your confirmation, everything can be undone. |

Nothing in the sketch needs to be dropped outright on trust, privacy or resource grounds. The highest-risk element is
ghost text, and it survives only as an opt-in.

---

## 12. Open questions, and items to verify

**Questions for the owner:**

1. Base model: accept Qwen3.5-2B's undisclosed training data with plain disclosure, or put an open-data base (Pleias,
   SmolLM3, OLMo 2, Apertus) through the bake-off as a possible default or alternative download?
2. Is ghost text worth shipping at all in the first AI release, given its battery, accessibility and AI Act costs?
   The on-demand features carry most of the value at a fraction of the risk.
3. Will we ever pretrain a model from scratch (the "1–2B beats 20B" ambition)? If so, budget for GPAI provider
   obligations from the start (rule 27).
4. Funding and timing for an external audit of the no-egress claim (ladder level 5).

**Questions for counsel (EU first):**

5. Does ghost-text continuation, once the user accepts it, fall under 50(2) marking? Is per-block metadata kept in
   exports sufficient without a watermark? What "detection solution" would a local app owe under the Code of Practice?
6. Do the Art. 50 guidelines' AI-agent passages cover a previewed change set that the user confirms?
7. Is the app publisher a controller of purely on-device processing (Recital 18 and the academic view in [29])?
8. Under the PLD, does an AI-generated change the user confirmed count as a defect of the product if it corrupts data?
9. Whether the Digital Omnibus is published in the Official Journal and its final Art. 4 and Art. 50 wording.

**{M} items to re-verify when search is available:**

- Zoom (2023), Slack (2024) and Adobe (2024) terms episodes.
- *NYT v. OpenAI* preservation order; ChatGPT shared-link indexing; Meta AI Discover feed.
- EchoLeak CVE-2025-32711; Notion 3.0 agent exfiltration; Willison's "lethal trifecta".
- *Bartz*, *Kadrey*, *Thomson Reuters v. Ross*, *GEMA v. OpenAI*, *Getty v. Stability*.
- Procreate and Vivaldi pledges; Cicek et al. 2024; Schilke & Reimann 2025.
- Apple's official Apple Intelligence storage figure; Recall storage requirements; Apple's 16 GB base memory; the 2026
  DRAM price surge.
- AI Act Art. 2(10) and Annex III wording; the Omnibus Art. 4 change; the GPAI open-source exemption details.
- PLD data-damage wording and FOSS exclusion; CRA dates; EAA scope; DMCC fines; the FTC Amazon settlement amount; the
  Colorado delay; Digital Fairness Act timing.
- EDPB Opinion 28/2024; OS sandbox network APIs; Windows/macOS metered-connection APIs; COGA guidance; Glazko et al.

---

## 13. Sources

Tags as in §1. All accessed 2026-12-15.

1. Irish DPC, "DPC statement on Meta AI" (21 May 2025). https://www.dataprotection.ie/news-media/latest-news/dpc-statement-meta-ai {X}
2. The Register, "Irish privacy watchdog OKs Meta to train AI on EU folks' posts" (22 May 2025). https://www.theregister.com/2025/05/22/irish_data_protection_commission_gives/ {N}
3. The Register, "Meta's still violating GDPR rules with latest plan…, says noyb" (14 May 2025). https://www.theregister.com/2025/05/14/metas_still_violating_gdpr_rules {N}
4. Freshfields, "Higher Regional Court of Cologne backs Meta's AI training" (Dec 2025). https://www.freshfields.com/en/our-thinking/briefings/2025/12/higher-regional-court-of-cologne-backs-metas-ai-training-a-landmark-for-innovation-and-data-protection {N}
5. TechCrunch, "Meta pauses plans to train AI using European users' data" (14 Jun 2024). https://techcrunch.com/2024/06/14/meta-pauses-plans-to-train-ai-using-european-users-data-bowing-to-regulatory-pressure {N}
6. DLA Piper Privacy Matters, "X suspends training of AI chatbot with EU user data after Irish regulator issues High Court proceedings" (Aug 2024). https://privacymatters.dlapiper.com/2024/08/ireland-increased-regulatory-convergence-of-ai-and-data-protection-x-suspends-training-of-ai-chatbot-with-eu-user-data-after-irish-regulator-issues-high-court-proceedings/ {N}
7. UK ICO, "Our statement on changes to LinkedIn AI data policy" (20 Sep 2024; updated 23 Sep 2025). https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/2024/09/our-statement-on-changes-to-linkedin-ai-data-policy/ {X}
8. Irish DPC, "DPC statement on LinkedIn AI Training" (7 Nov 2025). https://dataprotection.ie/en/news-media/latest-news/dpc-statement-linkedin-ai-training {X}
9. Malwarebytes, "LinkedIn will use your data to train its AI unless you opt out now" (Sep 2025). https://www.malwarebytes.com/fr/blog/news/2025/09/linkedin-will-use-your-data-to-train-its-ai-unless-you-opt-out-now ; TechRadar, "LinkedIn set to start to train its AI on member profiles". https://www.techradar.com/pro/linkedin-set-to-start-to-train-its-ai-on-member-profiles {N}
10. Anthropic, "Updates to our consumer terms" (28 Aug 2025). https://www.anthropic.com/news/updates-to-our-consumer-terms {X}; TechCrunch (28 Aug 2025). https://www.techcrunch.com/2025/08/28/anthropic-users-face-a-new-choice-opt-out-or-share-your-data-for-ai-training/ {N}
11. The Register, Microsoft Recall changes (7 Jun 2024). https://www.theregister.com/2024/06/07/microsoft_recall_changes ; ITPro, "Microsoft delays roll-out of Windows Recall…". https://www.itpro.com/uk/security/microsoft-delays-roll-out-of-windows-recall-feature-after-pressure-from-security-community ; ghacks (30 Sep 2024). https://www.ghacks.net/2024/09/30/windows-recall-microsofts-second-launch-attempt-after-devastating-criticism/ {N}
12. Signal, "By Default, Signal Doesn't Recall" (May 2025). https://signal.org/blog/signal-doesnt-recall/ {X}; Engadget, "Brave and AdGuard now block Microsoft Recall by default" (Jul 2025). https://engadget.com/ai/brave-and-adguard-now-block-microsoft-recall-by-default-152601475.html ; Windows Central (May 2025). https://www.windowscentral.com/software-apps/microsoft-has-simply-given-us-no-other-option-signal-blocks-windows-recall-to-secure-your-messages {N}
13. The Register, Apple Enhanced Visual Search (3 Jan 2025). https://www.theregister.com/2025/01/03/apple_enhanced_visual_search/ ; Schneier (Jan 2025). https://www.schneier.com/blog/archives/2025/01/privacy-of-photos-apps-enhanced-visual-search.html ; heise. https://heise.de/-10222418 {N}; Apple ML Research, "Combining Machine Learning and Homomorphic Encryption in the Apple Ecosystem". https://machinelearning.apple.com/research/homomorphic-encryption {X}
14. 9to5Mac (21 Jan 2025). https://9to5mac.com/2025/01/21/ios-18-3-automatically-enables-apple-intelligence-requires-opt-out-to-disable/ ; heise on 18.3.1. https://heise.de/-10278842 ; TidBITS (24 Jan 2025). https://tidbits.com/2025/01/24/apple-intelligence-to-be-enabled-on-all-compatible-devices/ ; MacRumors how-to. https://macrumors.com/how-to/save-up-to-21gb-storage-disable-apple-intelligence {N}
15. Tom's Hardware, Firefox 141 CPU spikes (Aug 2025). https://www.tomshardware.com/tech-industry/artificial-intelligence/new-local-ai-integration-into-firefox-spurs-complaints-of-cpu-going-nuts-chip-and-power-spikes-plague-new-version-141-x ; The Register (13 Aug 2025). https://www.theregister.com/2025/08/13/firefox_ai_scoffing_power/ ; ghacks (11 Aug 2025). https://www.ghacks.net/2025/08/11/firefox-users-say-that-smart-tab-grouping-is-using-too-much-cpu-battery/ {N}; Mozilla Bugzilla 1982278. https://bugzilla.mozilla.org/show_bug.cgi?id=1982278 {X}
16. ghacks (22 Dec 2025). https://www.ghacks.net/2025/12/22/firefox-adds-ai-but-mozilla-promises-a-full-off-switch/ ; TechPowerUp (18 Dec 2025). https://www.techpowerup.com/344245/firefox-dev-clarifies-new-ai-feature-killswitch-i-hope-we-can-re-gain-your-trust-here ; The Register (3 Feb 2026). https://www.theregister.com/2026/02/03/firefox_ai_kill_switch/ ; Privacy Guides (27 Feb 2026). https://www.privacyguides.org/news/2026/02/27/firefox-148-releases-with-promised-ai-killswitch-feature {N}
17. PCWorld, "Chrome silently downloads a 4GB AI model". https://www.pcworld.com/article/3132803/chrome-silently-downloads-a-4gb-ai-model-heres-how-to-remove-it.html ; 9to5Google (6 May 2026). https://9to5google.com/2026/05/06/google-chrome-4gb-storage-ai-details/ ; Android Authority explainer. https://www.androidauthority.com/google-chrome-weights-bin-bin-ai-model-download-explained-3664043/ {N}
18. ACCC, "Microsoft in court for allegedly misleading millions of Australians over Microsoft 365 subscriptions" (27 Oct 2025). https://www.accc.gov.au/media-release/microsoft-in-court-for-allegedly-misleading-millions-of-australians-over-microsoft-365-subscriptions {X}
19. Computerworld (Jan 2025). https://www.computerworld.com/article/3804055/google-ups-workspace-price-makes-gemini-ai-features-available-for-free.html ; 9to5Google (15 Jan 2025). https://9to5google.com/2025/01/15/google-workspace-gemini-price/ ; PCWorld. https://www.pcworld.com/article/2578255/google-couldnt-sell-ai-for-workspace-so-it-upped-the-price-and-bundled.html {N}
20. Engadget, "Notion AI can transcribe conversations and write reports, but it'll cost you" (May 2025). https://www.engadget.com/ai/notion-ai-can-transcribe-conversations-and-write-reports-but-itll-cost-you-130018464.html {N}
21. Microsoft 365 Blog, "Advancing Microsoft 365: new capabilities and pricing update" (4 Dec 2025). https://microsoft.com/en-us/microsoft-365/blog/2025/12/04/advancing-microsoft-365-new-capabilities-and-pricing-update {X}; The Register (5 Dec 2025). https://www.theregister.com/2025/12/05/microsoft_365_prices_up_2026 {N}
22. European Commission, Guidelines on Article 50 (C(2026) 5054, 20 Jul 2026; OJ C/2026/6005). https://eur-lex.europa.eu/eli/C/2026/6005 ; annex copy. https://www.dimt.it/wp-content/uploads/2026/08/1784574483357-2.pdf {X}; Bird & Bird, "European Commission adopts final Guidelines on AI Act Article 50…" (2026). https://www.twobirds.com/en/insights/2026/european-commission-adopts-final-guidelines-on-ai-act-article-50-transparency-obligations-first-impr {N}; AI Act Recital 133. https://artificialintelligenceact.eu/recital/133/ {X}
23. European Commission, "Commission publishes Code of Practice on marking and labelling AI-generated content" (10 Jun 2026). https://digital-strategy.ec.europa.eu/en/news/commission-publishes-code-practice-marking-and-labelling-ai-generated-content ; Commission opinion (8 Jul 2026). https://digital-strategy.ec.europa.eu/en/library/commission-opinion-assessment-code-practice-transparency-ai-generated-content {X}; Jones Day (Jun 2026). https://www.jonesday.com/en/insights/2026/06/european-commission-publishes-final-code-of-practice-on-marking-and-labelling-aigenerated-content {N}
24. Lexology, "EU AI Act Omnibus Deal Reached…" (May 2026). https://www.lexology.com/library/detail.aspx?g=e4fc7b8c-e435-404a-a737-1d16892531e4 ; Usercentrics. https://usercentrics.com/knowledge-hub/eu-ai-act-high-risk-delay-article-50-transparency-consent/ ; Oikonomakis Law. https://oikonomakislaw.com/the-ai-act-after-the-digital-omnibus-what-applies-now-what-was-deferred-and-what-this-means-for-regulated-firms/ ; Winston Taylor. https://www.winstontaylor.com/insights/ai-act-rules-on-high-risk-ai-delayed-as-ai-digital-omnibus-agreed {N}
25. European Commission, FAQ on the GPAI guidelines. https://digital-strategy.ec.europa.eu/en/faqs/guidelines-obligations-gpai-providers {X}; DLA Piper (24 Jul 2025). https://www.dlapiper.com/en/insights/publications/ai-outlook/2025/european-commission-publishes-guidelines-for-general-purpose-ai-models-under-the-eu-ai-act ; artificialintelligenceact.eu overview. https://artificialintelligenceact.eu/gpai-guidelines-overview/ ; CMS. https://cms.law/en/swe/legal-updates/general-purpose-ai-models-obligations-and-roles-for-providers-and-downstream-modifiers-under-the-eu-ai-act {N}
26. CMS, "The new EU Product Liability Directive (EU) 2024/2853". https://cms.law/en/int/publication/the-new-eu-product-liability-directive-eu-2024-2853 ; Davis Wright Tremaine (Dec 2026). https://www.dwt.com/insights/2026/12/eu-revised-product-liability-directive-software-ai {N}
27. GDPR Recital 18 (text via gdpr-info.eu). https://gdpr-info.eu/recitals/no-18/ {X}
28. EDPB, Guidelines 2/2023 on Technical Scope of Art. 5(3) ePrivacy Directive, v2.0 (7 Oct 2024). https://edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf {X}
29. Dahi and Compagnucci, "Device Manufacturers as Controllers – Expanding the Concept of 'Controllership' in the GDPR". https://private-law-theory.org/?p=30811 ; Chen et al. (University of Nottingham repository). https://nottingham-repository.worktribe.com/output/4518311 {N}
30. CNIL, recommendation on mobile applications (amended 27 Mar 2025). https://cnil.fr/sites/cnil/files/2025-05/recommendation-mobiles-app.pdf {X}
31. FTC Technology Blog, "AI (and other) Companies: Quietly Changing Your Terms of Service Could Be Unfair or Deceptive" (13 Feb 2024), archive. https://www.ftc.gov/policy/advocacy-research/tech-at-ftc/2024/02 {X}; The Record. https://therecord.media/ftc-says-it-will-go-after-companies-that-change-privacy-policy-ai {N}
32. Inside Privacy (Covington), "FTC sets aside Rytr final order pursuant to White House AI Action Plan" (Dec 2025). https://www.insideprivacy.com/united-states/federal-trade-commission/ftc-sets-aside-rytr-final-order-pursuant-to-white-house-ai-action-plan/ ; Hogan Lovells. https://www.hoganlovells.com/en/publications/in-rare-move-ftc-sets-aside-rytr-order-for-burdening-ai-innovation-and-failing-to-plead-violations {N}
33. White House fact sheet (Dec 2025). https://whitehouse.gov/fact-sheets/2025/12/fact-sheet-president-donald-j-trump-ensures-a-national-policy-framework-for-artificial-intelligence {X}; NPR (11 Dec 2025). https://www.npr.org/2025/12/11/nx-s1-5638562/trump-ai-david-sacks-executive-order {N}
34. Morgan Lewis, "New California AI disclosure rules become operative" (Aug 2026). https://www.morganlewis.com/pubs/2026/08/new-california-ai-disclosure-rules-become-operative ; Mayer Brown (17 Oct 2025). https://mayerbrown.com/en/insights/publications/2025/10/new-obligations-under-the-california-ai-transparency-act-and-companion-chatbot-law-add-to-the-compliance-list {N}
35. Pew Research Center, "How Americans View AI and Its Impact on People and Society" (17 Sep 2025). https://www.pewresearch.org/science/2025/09/17/how-americans-view-ai-and-its-impact-on-people-and-society/ ; Pew key findings (12 Mar 2026). https://www.pewresearch.org/short-reads/2026/03/12/key-findings-about-how-americans-view-artificial-intelligence/ {X}
36. Android Headlines on the Shift survey (Mar 2026). https://www.androidheadlines.com/2026/03/ai-consumer-usage-survey-2026-control-trust.html ; AdWeek wire (Shift). https://www.adweek.com/adweek-wire/ai-adoption-is-surging-but-consumers-want-control-new-shift-ai-consumer-survey-finds/ ; ppc.land (Harris/Quad). https://ppc.land/81-of-consumers-fear-ai-data-access-but-daily-use-keeps-climbing/ ; Android Authority poll. https://www.androidauthority.com/use-ai-features-on-phone-poll-results-3640173/ {N}. These are vendor or self-selected samples; weaker than Pew.
37. Laskaridis, Katevas, Minto, Haddadi, "MELTing point: Mobile Evaluation of Language Transformers", arXiv:2403.12844 (2024). https://huggingface.co/papers/2403.12844 {F}
38. Luccioni, Jernite, Strubell, "Power Hungry Processing: Watts Driving the Cost of AI Deployment?", arXiv:2311.16863 (FAccT 2024 {M}). https://huggingface.co/papers/2311.16863 {F}
39. Elsworth et al. (Google), "Measuring the environmental impact of delivering AI at Google Scale", arXiv:2508.15734 (Aug 2025). https://huggingface.co/papers/2508.15734 {F}
40. Kandpal et al., "The Common Pile v0.1: An 8TB Dataset of Public Domain and Openly Licensed Text", arXiv:2506.05209 (Jun 2025). https://huggingface.co/papers/2506.05209 {F}
41. Longpre et al., "Consent in Crisis: The Rapid Decline of the AI Data Commons", arXiv:2407.14933 (2024). https://huggingface.co/papers/2407.14933 {F}
42. Greshake et al., "Not what you've signed up for: Compromising Real-World LLM-Integrated Applications with Indirect Prompt Injection", arXiv:2302.12173 (2023). https://huggingface.co/papers/2302.12173 {F}
43. Allal et al., "SmolLM2: When Smol Goes Big", arXiv:2502.02737 (2025). https://huggingface.co/papers/2502.02737 {F}
44. Model cards and file listings (Hugging Face API): PleIAs/Pleias-1.2b-Preview; swiss-ai/Apertus-8B-Instruct-2509; HuggingFaceTB/SmolLM3-3B; allenai/OLMo-2-0425-1B; common-pile/comma-v0.1-2t; Qwen/Qwen3.5-2B; openbmb/MiniCPM5-2B. https://huggingface.co/<repo> {F}
45. W3C WCAG 2.2 success criteria source (3.3.4, 3.2.2, 2.1.2, 2.1.4, 4.1.3), w3c/wcag on GitHub. https://github.com/w3c/wcag/tree/main/guidelines/sc {F}
46. VS Code 1.104 release notes (11 Sep 2025), "Hide and disable GitHub Copilot AI features". https://github.com/microsoft/vscode-docs/blob/main/release-notes/v1_104.md ; VS Code accessibility docs. https://github.com/microsoft/vscode-docs/blob/main/docs/configure/accessibility/accessibility.md {F}
47. Zed default settings (`disable_ai`). https://github.com/zed-industries/zed/blob/main/assets/settings/default.json {F}
48. This repository (read only): `crates/emp-integrations/src/netguard/mod.rs` (header), `docs/SPEC.md` §9.18, `src-tauri/tauri.conf.json` (CSP), `docs/design/ULTRANOTE-1.0.md` §2.4, §4, §5. {F}
49. Sibling research: `../ux.md` §11, §14, §15, §18 and fact-check; `../native/ambient-ux.md` §4, §9, §11, §13; `../base-models.md` §1, §5, §9.4; `../training.md` §5. {F}

---

## Notes for the main session (memory candidates)

All from this session's research, not from stored memory. No memory was read or relied on for this file.

- The app already has a single egress layer (NetGuard) with a network log, offline mode and "no telemetry, ever"
  (SPEC §9.18). The webview CSP allows no remote connections or images. This is the foundation for any
  "AI makes no network requests" claim.
- The default base-model candidate Qwen3.5-2B (and MiniCPM5-2B) publish no training-data summary in their Hugging Face
  repos. SmolLM3, Apertus, Pleias, OLMo 2 and Comma are the open-data or open-recipe alternatives.
- EU AI Act Art. 50 applies from 2 Aug 2026; products launched later get no 50(2) grace period. The final Art. 50
  guidelines (20 Jul 2026) exempt only standard editing. The Code of Practice on AI-generated content was finalised on
  10 Jun 2026.
- The EU PLD covers software and AI for products placed on the market after 9 Dec 2026.
- Fine-tuning stays far below the GPAI "one-third of original compute" line; pretraining a 2B model on more than about
  8–10T tokens would cross 10^23 FLOP.

---

## Fact-check

Skeptical review, 2026-12-15. I tried to refute the 24 claims the rules and sketch verdicts lean on most. Nothing above
this section was edited.

### How this was checked, and its limits

- **No web search was possible.** The shared search budget for this turn (200 calls) was already spent when this check
  started. The proxy also refused accc.gov.au, bugzilla.mozilla.org, signal.org, theregister.com, ftc.gov,
  9to5google.com, pewresearch.org, eur-lex.europa.eu, digital-strategy.ec.europa.eu, dataprotection.ie, ico.org.uk,
  heise.de, mozilla.org, w3.org, nvd.nist.gov and simonwillison.net. Probing stopped after that.
- **Primary sources fetched this session** (copies in `work-trust-privacy-resources/fc/`):
  - arXiv metadata and abstracts via export.arxiv.org.
  - Hugging Face model metadata, READMEs and dataset tags.
  - Raw GitHub: VS Code release notes and accessibility docs, Zed `default.json`, and W3C WCAG success-criterion and
    glossary source.
  - anthropic.com (consumer-terms post) and microsoft.com (the 4 Dec 2025 pricing post).
  - This repository, read only.
- **Hacker News (hn.algolia.com)** confirmed publication dates and headlines through submitted story titles and URLs.
  It also provided commenters' verbatim quotations of primary text. A commenter's quote is labelled "(quoted on HN)".
  It is individual-user evidence of what a page said, not the page itself.
- **[PK]** marks my own prior knowledge (cutoff mid-2026). It is used only to flag likely problems, never as
  confirmation.
- **Status legend.** *confirmed*: matches a primary page, or a primary text quoted independently. *corrected*: the core
  holds, but a detail, framing or later development is wrong or missing. *refuted*: wrong. *unverifiable*: could not
  be checked here.

### Verdicts

| # | Claim (where) | Status | Evidence and correction |
|---|---|---|---|
| 1 | Recall: a plaintext local database other software could read; made opt-in, encrypted and gated by Windows Hello on 7 Jun 2024 (§2.1, rules 10 and 15) | **corrected** (later events missing) | The core is confirmed. TotalRecall (github.com/xaitax/TotalRecall) was posted on HN on 4 Jun 2024. BleepingComputer, "Microsoft makes Windows Recall opt-in, secures data with Windows Hello", was on HN on 10 Jun 2024. **Missing: the fix did not end the problem.** Tom's Hardware (12 Dec 2024) reported Recall "still storing credit card, social security numbers" even with its sensitive-information filter. The Register (1 Aug 2025): "Tested: Microsoft Recall can still capture credit cards and passwords". Press keeps re-testing privacy promises after a fix, which strengthens rule 15 and C17. |
| 2 | Signal (screen security on by default, "Microsoft has simply given us no other option"), Brave and AdGuard block Recall (§2.1) | confirmed (quote seen indirectly) | Signal, "By default, Signal doesn't recall", was on HN on 21 May 2025 (584 points). Brave, "Brave blocks Microsoft Recall by default", was on HN on 22–23 Jul 2025. The quote matches the Windows Central URL slug in ref [12]. signal.org was unreachable, so the accessibility caveat is not re-checked. |
| 3 | Chrome downloaded a ~4 GB Gemini Nano `weights.bin` silently, re-downloaded it after deletion, and many users had no off toggle (§2.1, §3.1, rules 1 and 20) | **corrected** | The download is confirmed and widely covered. The origin was a privacy blog, "Google Chrome silently installs a 4 GB AI model on your device without consent" (thatprivacyguy.com; HN 5 May 2026, 1,755 points). Android Authority followed on 6 May 2026 ("the truth behind the viral warnings") and on 7 May 2026 with a Google statement. Users report the re-download (individual reports). **Dated detail:** a commenter citing BleepingComputer and Chrome Help Center article 16961953 says a user-facing "Settings > System > On-device AI" toggle has existed in Canary since Jan 2026. There is also an enterprise policy, `GenAILocalFoundationalModelSettings`, that blocks the download. "Off toggle missing" describes 2025, not late 2026. The policy is a direct precedent for rule 6. |
| 4 | Firefox 141's local "Inference" process spiked to ~130% CPU; bug 1982278 was fixed for Firefox 143 (§2.1, §3.1, rules 16 and 19) | **corrected (disputed)** | The Register's story (13 Aug 2025) existed. Its author wrote on HN (15 Aug 2025): "Now a German site claims the story is all wrong", linking Sören Hentzschel's "Richtigstellung" (correction) on CPU use and tab groups. He added that Mozilla said the inference process also serves translation. Bugzilla was unreachable, so the bug title and fix version are unverified. Treat the 130% figure as one user report, contested. It is no longer firm evidence that local AI caused the spike. |
| 5 | Firefox's kill switch: "Firefox will have an option to completely disable all AI features. We've been calling it the AI kill switch internally."; shipped in 148 on 24 Feb 2026 as "Block AI Enhancements"; The Register: "Firefox makes AI optional…" (§2.1, rule 5) | confirmed; later evidence missing | The quote matches word for word (Mastodon @firefoxwebdevs, quoted on HN 18 Dec 2025 and 16 Jan 2026). Phoronix, "Firefox 148 Now Available with the New AI Controls / AI Kill Switches", was on HN on 24 Feb 2026, and Firefox's release notes headline is "Block all AI enhancements with one click". The Register headline is dated 3 Feb 2026. **Missing:** see Missed (kill-switch uptake of about 1%, and a Sep 2026 retest showing AI telemetry starts before the switch can be used). |
| 6 | Apple Enhanced Visual Search is one of the four "local" AI features that drew backlash (summary; §0.1) | **corrected (framing)** | It was on by default and criticised: The Register, "Apple auto-opts everyone into having their photos analyzed by AI for landmarks" (3 Jan 2025, on HN). **But it is not on-device AI.** It sends encrypted image-derived queries to Apple's servers, which is what the homomorphic encryption is for. It belongs with "strong cryptography did not buy consent" (§2.2 point 5), not with "local was not enough". The lesson survives on Recall, Chrome and Firefox alone. |
| 7 | iOS 18.3 / macOS 15.3 turned Apple Intelligence on automatically; 18.3.1 re-enabled it for some users who had turned it off (§2.1, rule 2) | confirmed / re-enable unverifiable | MacRumors, "macOS Sequoia 15.3 and iOS 18.3 Enable Apple Intelligence Automatically" (21 Jan 2025, on HN). The 18.3.1 re-enable rests on heise alone (unreachable), with no Apple statement. Rule 2 does not depend on it. |
| 8 | Meta paused EU training in Jun 2024 and resumed on 27 May 2025 after the DPC statement of 21 May 2025 (§2.1) | confirmed (DPC date unverifiable) | AP, "Meta says it will resume AI training with public content from European users" (14 Apr 2025, on HN). The announcement came in April and training started in May. The DPC page was unreachable. |
| 9 | LinkedIn: ICO suspension (20 Sep 2024), later resumed; DPC statement of 7 Nov 2025 (§2.1) | confirmed | The Register, "You have one week to opt out or become fodder for LinkedIn AI training" (27 Oct 2025, on HN). The Proton opt-out guide was on HN on 22 Sep 2025. ICO and DPC pages were unreachable. The sibling fact-check in `backlash-cases.md` (#13) agrees. |
| 10 | Anthropic consumer terms (28 Aug 2025): five-year retention quote; deadline 28 Sep 2025; toggle shown "on" (§2.1, rule 7) | **corrected (deadline)** | **Fetched anthropic.com:** dated Aug 28, 2025, and the quote is exact. The page now gives the deadline as **"October 8, 2025"**. HN commenters on 29 Aug 2025 quote Anthropic's original "until September 28, 2025", so the deadline was extended. Several HN users reported the toggle "on by default" (individual reports). The page itself does not state the default. |
| 11 | FTC Technology Blog, 13 Feb 2024: quietly or retroactively changing terms to allow AI training may be unfair or deceptive (§2.2, §2.5, rule 8) | unverifiable here | ftc.gov was refused. It matches [PK] (title "AI (and other) Companies: Quietly Changing Your Terms of Service Could Be Unfair or Deceptive"). |
| 12 | Pew (fielded 9–15 Jun 2025, n=5,023, published 17 Sep 2025): 50% more concerned than excited (37% in 2021), 10% more excited, 38% both; about 6 in 10 want more control; 57% rate the risks high vs 25% the benefits (§4.1, rule 1) | confirmed (core), with nuance | Pew text quoted on HN by two commenters: "50% say they're more concerned than excited about the increased use of AI in daily life, up from 37% in 2021. 10% are more excited than concerned. 38% say they're equally excited and concerned." Pew's 12 Mar 2026 key-findings page repeats this. The 6-in-10 control and 57/25 figures were not seen. **Nuance:** concern reached about this level by 2023 (a commenter cites ~50% in 2023; [PK] 52%), so it has plateaued since then, not kept rising. **Newer data missed:** Pew, "Americans and AI 2026" (17 Jun 2026): 16% expect a positive impact on society and 40% a negative one (quoted on HN). |
| 13 | Shift Browser (Sep 2026, n=1,005): 32% want to be asked first, 22% want AI off unless they opt in; Harris/Quad: 73% want on/off control (§4.1, rules 3 and 4) | unverifiable | No primary or independent copy was reachable. These are vendor surveys, and the critic already labels them weaker. |
| 14 | VS Code 1.104 (11 Sep 2025) added `chat.disableAIFeatures` "for disabling and hiding built-in AI features provided by GitHub Copilot, including chat, code completions, and next edit suggestions"; Zed: "Whether to disable all AI features in Zed." (§4.1, rule 5) | confirmed | Fetched raw GitHub. `v1_104.md` gives the release date September 11, 2025, and the quote is exact. Zed `default.json` has the comment exactly, with `"disable_ai": false`. |
| 15 | ACCC v Microsoft (27 Oct 2025): Personal A$109→159; ~2.7M people; Classic plan visible only when cancelling; chair's quote "We believe many…"; "no outcome found" (§5, rule 24) | **corrected** (later event missing) | The core is confirmed. HN comments from 27–28 Oct 2025 link the ACCC concise statement PDF of 27 October 2025 and quote the chair: "the ACCC alleges that Microsoft deliberately hit this third option, to retain the old plan at the old price, in order to increase the uptake of Copilot" (sic, "hit" for "hid" as quoted). A Jan 2025 user report says Classic was reachable "only via the cancellation screen". The critic's own chair quote was not seen. **Missing:** Microsoft apologised and offered refunds in Nov 2025, per the sibling `backlash-cases.md` fact-check (#2, from excerpts). Not re-verified here. No court outcome found. |
| 16 | Microsoft 365 commercial prices announced 4 Dec 2025, effective 1 Jul 2026, E3 $36→$39 (§5) | confirmed (dates) / unverifiable (amounts) | Fetched microsoft.com: published December 4, 2025 (updated March 18, 2026), effective July 1, 2026, "With these innovations, we will also update our commercial pricing." The per-plan prices are only in an image. |
| 17 | Power Hungry Processing: generative multi-purpose models are "orders of magnitude more expensive than task-specific systems … even when controlling for the number of model parameters"; FAccT 2024 (§3.2, rule 18) | confirmed | arXiv 2311.16863v3. Journal-ref: ACM FAccT '24, Rio de Janeiro, DOI 10.1145/3630106.3658542. The quote is exact. Scope: datacentre GPU measurements of 1,000 inferences on benchmark tasks. The direction transfers to on-device use. The size of the gap is not measured for laptops. |
| 18 | MELT: "the continuous execution of LLMs remains elusive, as both factors negatively affect user experience"; quantisation "drastically reduces memory requirements" at "a non-negligible accuracy cost"; MobiCom 2024 (§3.2) | confirmed | arXiv 2403.12844v4, comment "Accepted at … MobiCom 2024". The quotes are exact. It measured phones and Jetson boards, not laptops (the critic says so). |
| 19 | Google: median Gemini Apps text prompt 0.24 Wh, "a 33x reduction in energy consumption", 0.26 mL water (§3.2) | confirmed | arXiv 2508.15734v1 (21 Aug 2025). The quotes are exact. These are company-reported figures. |
| 20 | Consent in Crisis: "~5%+ of all tokens in C4, or 28%+ of the most actively maintained, critical sources in C4" restricted; "a full 45% of C4" by terms of service (§4.1) | confirmed | arXiv 2407.14933v2. Exact quotes; the window is "a single year (2023-2024)". |
| 21 | Qwen/Qwen3.5-2B publishes no training-data summary in its HF repository (§4.2, rules 21 and 22) | confirmed | HF API file list (created 2026-02-28): no data file. The README has no section on pretraining data and refers to the Qwen blog. One aside: the README describes a "Causal Language Model with Vision Encoder". |
| 22 | "`MiniCPM5-2B` is the same" (no training-data information); the summary and §4.2 treat both shortlisted bases as undisclosed | **refuted** | The fetched README says: "The training corpus is released alongside the model as Ultra-FineWeb, Ultra-FineWeb-L3, UltraX, UltraData-Code and UltraData-Math". It also releases its SFT, agent-SFT and RL data. The model card lists these datasets, and HF tags `openbmb/Ultra-FineWeb` and `openbmb/UltraX-Preview` as Apache-2.0. The critic's download folder holds no MiniCPM5 file, so the {F} tag was not earned. **Caveat:** this is *published* web-derived data (Ultra-FineWeb is filtered FineWeb, i.e. Common Crawl), not openly licensed or consent-cleared data like Pleias or the Common Pile. No EU training-content summary was seen. **Consequence:** the bake-off challenger (`base-models.md` §1.3) already answers the transparency objection better than Qwen. |
| 23 | Open-data alternatives: Pleias ("has only been trained on open data out of copyright (public domain) or under a permissible license"), Apertus ("…opt-out consent of data owners (even retrospectivey)"; PII filter "every six months"), SmolLM3 (EU Summary of Public Content), Comma ("Llama 1 and 2 7B") (§4.2) | confirmed | All quotes match the fetched READMEs and the arXiv 2506.05209 abstract. Comma's claim is qualified: competitive with Llama 1/2 7B "with similar computational budgets". The Apertus PII filter is not yet published: "Currently no output filter is provided." |
| 24 | EU AI Act Art. 50 timeline: applies 2 Aug 2026; Omnibus provisional agreement 7 May 2026 gives systems already on the market a 50(2) grace to 2 Dec 2026; final guidelines C(2026) 5054 of 20 Jul 2026 and their "standard editing" list; Code of Practice final 10 Jun 2026 (§6.1, rules 25 and 26) | unverifiable (EU hosts refused; partly after my cutoff) | Art. 50's 2 Aug 2026 date matches [PK]. A May 2026 HN post links the Commission's *draft* Art. 50 guidelines, which fits a July final. **Flag:** [PK] the Commission's Nov 2025 Omnibus *proposal* set the 50(2) transition for systems already on the market to 2 Feb 2027. 2 Dec 2026 may be the agreed date, but it needs a primary check. Either way, a product launched later gets no grace. |
| 25 | GPAI guidelines (18 Jul 2025): 10^23 FLOP indicative criterion; a modifier becomes a provider above one third of the original compute, with a fallback of one third of the threshold; arithmetic 6e19 ≈ 0.2%, ~2.8T tokens to cross, 8–10T to reach 10^23 (§6.1, rule 27) | thresholds unverifiable here; arithmetic confirmed | The thresholds match [PK]. Arithmetic: 6×2e9×5e9 = 6e19, 6e19/3.33e22 = 0.18%; 3.33e22/1.2e10 = 2.8e12 tokens; 1e23/1.2e10 = 8.3e12 tokens. SmolLM2 "~11 trillion tokens" is confirmed (arXiv 2502.02737), which puts SmolLM2 itself at about 1.1e23. **Nuance:** compute is only an *indicative* criterion. A model above it that performs only a narrow set of tasks may still fall outside GPAI [PK]. |
| 26 | EU PLD 2024/2853: software and AI are products; applies to products placed on the market after 9 Dec 2026; data damage is compensable (§6.2, rule 28) | partly supported | The date and software scope match the law-firm summaries in [26] and [PK]. Data damage: the European Parliamentary Research Service summary of the provisional text, quoted on HN (30 Dec 2023), lists "loss or corruption of data that is not used exclusively for professional purposes". The final article text was not seen. **"Exclusively" matters here:** freelancers keep mixed personal and business records in a finance app, and that data may still be covered. |
| 27 | WCAG: 3.3.4 means a change set "must be reversible **and** confirmed"; 3.2.2 requires parsed filters to apply on Enter, not per keystroke (§7, rules 28 and 33) | **corrected** | The criterion texts were fetched from w3c/wcag and the quotes are exact. **3.3.4 requires "at least one of" Reversible, Checked, Confirmed**, not two. Requiring both is a good design choice, not a WCAG requirement. **3.2.2:** the WCAG glossary says "A change of content is not always a change of context". "Significantly re-arranging the content of a page" counts as a change of context, but live filtering that users are told about beforehand is arguably allowed. Apply-on-Enter is still sensible, for cost and to avoid parse flicker, but WCAG does not mandate it. |
| 28 | VS Code exposes inline completions through an Accessible View and accessibility signals (§7, rule 31) | confirmed | The fetched `accessibility.md` says the Accessible View covers "inline completions", and the signals cover "inline suggestions". |
| 29 | Repository: NetGuard is "the single egress path for every integration", has a 1,000-entry log without query strings and an offline mode that refuses "before any socket is opened"; SPEC §9.18 "No telemetry … ever"; CSP `connect-src` is IPC only (§2.4, rules 7 and 11) | confirmed | Read only. `netguard/mod.rs` lines 1, 9 and 13; `NET_LOG_CAPACITY = 1_000`; SPEC line 2034 under "### 9.18 NetGuard (all egress)". `tauri.conf.json` has `connect-src` "ipc: http://ipc.localhost". The dev CSP also allows localhost:1420, which is dev only. `reqwest` appears only in `crates/emp-integrations`, so C3's static check ("helper links no HTTP client") is feasible. |
| 30 | Battery arithmetic: 0.6–19 Wh extra per hour of writing, "roughly 1% to 30%" of a 50–70 Wh battery (§3.3, §11, rule 4) | **corrected** | 19 Wh is 38% of a 50 Wh battery and 0.6 Wh is 0.9% of 70 Wh, so the range is **about 1–38%**. The high end (900 calls × 2.5 s at 30 W) means all cores at full load 62% of the hour. The critic's own ambient budget (≤ 2 threads, cancelled on the next keystroke) rules that out, so the top of the range describes a design nobody would ship. |
| 31 | EchoLeak (CVE-2025-32711, Jun 2025), Willison's "lethal trifecta" (Jun 2025), Notion 3.0 agent exfiltration via web search (Sep 2025): all tagged {M} (§2.6, rule 13) | confirmed (upgrade from {M}) | Aim Security's "EchoLeak – 0-Click AI Vulnerability Enabling Data Exfiltration from 365 Copilot" was on HN on 11 Jun 2025, and BleepingComputer the same day. A CISA bulletin SB25-167 and a forum thread title tie it to CVE-2025-32711 (quoted on HN). simonwillison.net, "The lethal trifecta" (16 Jun 2025, on HN). CodeIntegrity, "Hidden risk in Notion 3.0 AI agents: Web search tool abuse for data exfiltration" (19 Sep 2025, on HN). Greshake et al.'s quote is exact (arXiv 2302.12173v2). |
| 32 | US executive order of 11 Dec 2025, "Ensuring a National Policy Framework for Artificial Intelligence" (§6.6) | confirmed | whitehouse.gov page with that title, on HN on 11 Dec 2025 (187 points). The FTC's Rytr set-aside (22 Dec 2025) is unverifiable: only the Dec 2024 final order was found. |

### Corrections that change the conclusions

1. **Base-model provenance (#21, #22).** MiniCPM5-2B, the bake-off challenger, publishes its training corpora. Rule 21's
   model card and open question 1 should say so. Provenance is now a real tiebreaker between Qwen3.5-2B and
   MiniCPM5-2B. Rule 22 should separate **published data** (MiniCPM5, SmolLM3, OLMo 2, Apertus: transparent, but still
   web crawl) from **openly licensed data** (Pleias, the Common Pile: consent-clean). The two answer different
   objections.
2. **Firefox 141 is weak evidence (#4).** The 130% CPU story was publicly disputed within two days. Rules 16 and 19
   still stand on MELT, Chrome and the arithmetic, but they should not cite Firefox as proof that local AI drains
   batteries.
3. **Recall's fix did not close it (#1).** Rule 15 should add a test that the content filters actually work, like the
   press re-tests in Dec 2024 and Aug 2025. "We encrypted it" is not the end of that review.
4. **Battery range (#30).** Report "about 1–38%, the top end unrealistic under our own thread cap". The real decision
   is in the Weak rules below: on x86 the 1 W budget leaves almost no room for ghost text.
5. **WCAG basis (#27).** Keep Confirm plus Undo, but describe it as exceeding 3.3.4, not as required by it. Rule 33
   should rest on cost and predictability rather than on a 3.2.2 mandate.
6. **Chrome now has a toggle and an enterprise policy (#3).** The lesson moves from "no off switch" to "downloaded
   before anyone asked". Cite `GenAILocalFoundationalModelSettings` as precedent for rule 6.
7. **Apple EVS is a cloud feature (#6).** Move it out of the "local AI" list.

### Weak rules (would not survive contact with real users or real machines without changes)

- **Rule 16 / §9 "≤ 1 W average ambient power" plus the 4-core x86 reference machine.**
  - On the critic's own x86 figures (25–35 W while inferring, 1–3 s per suggestion), 1 W allows about 50 suggestions
    per hour.
  - That is a hidden decision to make ghost text nearly unusable on the worst-case machine. Make it explicitly, or
    allow ghost text only where measured power fits.
  - "p99 keystroke latency unchanged" needs a numeric tolerance (e.g. ≤ +5 ms), otherwise the test is untestable.
- **Rule 9 copy "After the one-time download…"** contradicts C22, which offers model updates. Suggested: "The model
  runs on this computer. Only downloading or updating it uses the internet, and only when you choose."
- **Rule 2 test "AI settings byte-identical across upgrade"** fails as soon as a release adds a new AI setting key.
  Rewrite: no existing AI setting changes value, and every new AI key defaults to off.
- **Rule 4 (ambient features off even after the user downloaded the model).**
  - The cited evidence (22% want strict opt-in) does not support a *second* opt-in after a deliberate 1.6 GB download.
  - Defaults are sticky ([PK] Johnson & Goldstein, *Science* 2003). Firefox's kill switch was used by about 1% (TNW,
    Jun 2026, via the sibling fact-check). Most people never change defaults either way, so this rule effectively
    ships ghost text unused.
  - It is defensible, but it is a product decision to test, not a finding. The sibling `backlash-cases.md` fact-check
    reached the same view.
- **Rule 12 (verify SHA-256 at *every* load).** Hashing 1.3–1.6 GB on a slow x86 SSD or HDD can take seconds. That
  collides with the helper cold-start budget (≤ 5 s) and the 3-minute idle exit. Verify at download, then re-verify
  when size or mtime changes or on a periodic schedule. Alternatively use a signed manifest.
- **Rule 33 and the filter-bar verdict:** WCAG does not require apply-on-Enter (#27). Keep the rule for cost and
  stability, and change its rationale.
- **Rule 10 (OS-enforced no-network helper)** is the right goal, but per-OS feasibility is unproven [PK].
  - A Windows AppContainer for an unpackaged sidecar is non-trivial.
  - Landlock network rules need recent kernels and cover only TCP bind and connect.
  - Ship it with a documented fallback (firewall rule plus static "no HTTP client" check). The fallback must not
    block release.
- **Rule 22 (evaluate "an open-data base")** mixes published-data and openly-licensed models; see correction 1.

### Missed cases, studies and counter-evidence

**Major**
- **MiniCPM5-2B releases its training data** (#22). This bears directly on the default-model choice and open question
  1.
- **Recall's filter kept failing after the June 2024 fix.**
  - Tom's Hardware, "Microsoft Recall still storing credit card, social security numbers" (12 Dec 2024, on HN).
  - The Register, "Tested: Microsoft Recall can still capture credit cards and passwords" (1 Aug 2025, on HN).
  - Fixes get re-tested; privacy promises need ongoing tests.
- **The Firefox 141 CPU story was disputed** (#4). The El Reg author's HN comment of 15 Aug 2025 points to Sören
  Hentzschel's correction. It weakens a pillar of the resource argument.
- **The kill switch as promise versus defaults.**
  - Firefox's switch was used by about 1% of users (TNW, 12 Jun 2026, single report via `backlash-cases.md`).
  - A Firefox 155 retest, "Firefox's AI Switch Is Off. Telemetry Isn't" (marius.blog, 2 Sep 2026, on HN), says
    AI-feature telemetry starts before a user can switch anything off.
  - A commenter quotes Mozilla's CEO: "Trust is earned. Consent is asked. AI skipped both" (aed.me, date unknown,
    single source).
  - Defaults and no telemetry matter more than the switch. This supports C3 and rule 7, and challenges rule 4.
- **OS-provided on-device models** remove the per-app download and duplicate RAM that §3 worries about.
  - Apple's Foundation Models framework (Jun 2025; HN "Show HN" apps from 13 Jun 2025 onward).
  - Windows Phi Silica APIs (learn.microsoft.com "Get Started with Phi Silica", on HN 9 Dec 2025).
  - Apple's announced Mac app for running local models (9to5Mac, 10 Nov 2026, on HN, 580 points).
  - They are not a replacement for a trained model. They are a possible zero-download tier or fallback, and a likely
    future comparison point: users will ask why each app ships its own 1.6 GB copy.

**Minor**
- Newer Pew data: "Americans and AI 2026" (17 Jun 2026); 16% expect a positive and 40% a negative impact on society
  (quoted on HN). Concern has plateaued at about 50% since 2023 rather than kept rising.
- Quinnipiac (2026, quoted on HN): 80% "very" or "somewhat" concerned about AI. Gallup: 71% oppose local AI
  datacentres. Single-comment citations, not checked.
- Microsoft's apology and refund offer after the ACCC suit (Nov 2025, via the sibling fact-check).
- Anthropic's deadline extension to 8 Oct 2025 (#10).
- Chrome's enterprise policy and user toggle (#3).
- Critique that a kill switch shifts the burden to users: "Firefox's AI Kill Switch Is a Trap: How Mozilla Made AI
  Your Problem" (quippd.com, 9 Feb 2026, on HN). An opinion piece that supports opt-in over opt-out.
- PLD "not used exclusively for professional purposes" wording and mixed-use data (#26).
- Default-effect literature (Johnson & Goldstein 2003) [PK, unverified].

### For a follow-up turn with search budget

- Read on primary hosts:
  - Bugzilla 1982278 and Hentzschel's correction.
  - The ACCC case docket and outcome.
  - The final Art. 50 guidelines and Omnibus text: the 2 Dec 2026 vs 2 Feb 2027 grace date, and the "standard
    editing" wording.
  - The GPAI guidelines' one-third and fallback wording.
  - PLD Art. 6(1)(c) final wording.
  - Pew's control and risk figures.
  - The Shift and Harris surveys.
  - The FTC Rytr set-aside.
  - Chrome Help Center 16961953.
  - TNW's 1% kill-switch figure.

### Notes for the main session (from this fact-check)

- Memory: not used. No memory note bore on this check, and none asked for any action.
- Learned this session (from tool results, not memory):
  - The WebSearch budget was exhausted before this agent started.
  - These hosts were reachable: export.arxiv.org, hn.algolia.com, huggingface.co (API, raw READMEs, dataset tags),
    raw.githubusercontent.com, anthropic.com and microsoft.com.
  - Most news, regulator and EU hosts were refused.
  - api.github.com content listings for other repositories are refused.
  - The HN Algolia API is a usable route to publication dates and to verbatim quotes that commenters copied from
    primary pages.
- Worth remembering for the model choice: MiniCPM5-2B's HF README releases its pretraining, SFT and RL datasets
  (Apache-2.0 tags). Qwen3.5-2B's repository does not describe its training data.

---

## Gap-fill

Added 15 Dec 2026. It covers the five **major** omissions the fact-check listed under "Missed cases, studies and
counter-evidence". The text above was not changed. Where this section disagrees with §0–§12, this section wins, in the
same way the fact-check's corrections do.

### How this was filled, and its limits

- **Tags.** The tags from §1 still apply. Two more are used here:
  - **{H}**: text seen only because a Hacker News comment quotes it from a page this container could not fetch. The
    quote is exact as the commenter posted it. The underlying page was not seen.
  - **{U}**: a statement by an individual user (an HN comment). It is unverified and may not be typical.
- **Search.** The shared web-search budget was already used up, so no general web search was run. Fetches went
  directly to known URLs on hosts that answered:
  - the HN Algolia API, for titles, dates, points and comment text;
  - export.arxiv.org, for abstracts and dates;
  - the Hugging Face API and raw READMEs, for dataset cards, tags, creation dates and gating;
  - developer.apple.com DocC JSON, for the Foundation Models reference, TN3193, the updates page and the acceptable-use
    requirements;
  - raw.githubusercontent.com, for Microsoft's Aion sample README.
- **Refused hosts.** The proxy refused these, so the press articles here are known only by HN title, date, URL and
  passages commenters copied:
  - news: theregister.com, tomshardware.com, neowin.net, thenextweb.com, 9to5mac.com, windowscentral.com;
  - Mozilla: bugzilla.mozilla.org, blog.mozilla.org;
  - blogs: soeren-hentzschel.at, marius.blog, aed.me;
  - Microsoft: learn.microsoft.com, blogs.windows.com;
  - Apple: apple.com, machinelearning.apple.com.
- **Privacy.** No request included the owner's name, the product name or the model name.

### G1. MiniCPM5-2B publishes its training data. What that answers, and what it does not

**What was found**

- **Model card** {F}: "The training corpus is released alongside the model as Ultra-FineWeb, Ultra-FineWeb-L3, UltraX,
  UltraData-Code and UltraData-Math". The card also releases its SFT, agent-SFT and RL sets.
  - Base and mid-training checkpoints are public: `openbmb/MiniCPM5-2B-Base` and `openbmb/MiniCPM5-2B-Midtrain` {F}.
  - The card gives neither the mixture proportions nor the total pretraining tokens {F, by absence}.
  - No EU public training-content summary (AI Act Art. 53(1)(d) template) was seen for MiniCPM5 or for Qwen3.5
    {F, by absence}.
- **Qwen3.5-2B, for comparison** {F}: `Qwen/Qwen3.5-2B-Base` (created 28 Feb 2026) has no dataset tags. Its README
  does not describe the training data.
- **The released datasets** {F}. Each is tagged `license:apache-2.0` on Hugging Face; dates are HF creation dates.

| Dataset (HF `openbmb/…`) | Created | What it is | Licence caveat on its own card |
|---|---|---|---|
| Ultra-FineWeb | 6 Mar 2025 | FineWeb and Chinese web corpora filtered by a fastText classifier. About 1T English and 120B Chinese tokens (arXiv 2505.05427, 8 May 2025). An L1 tier built from Common Crawl up to `CC-MAIN-2025-51` uses "sensitive-field replacement". | "users should check the **LICENSE of each dataset individually**" |
| Ultra-FineWeb-L3 | 7 Feb 2026 | Q&A pairs and rewrites of Ultra-FineWeb generated by MiniCPM4 and Qwen3 models. "400B+ English" and "200B+ Chinese" tokens. | Adds a "No unauthorized unchanged redistribution" clause |
| UltraX-Preview | 10 Jun 2026 | Programmatic edits of five corpora (FineWeb, RedPajama-V2, AICC, Ultra-FineWeb, FineWeb-ProX-Doc) (arXiv 2607.08646, 9 Jul 2026) | "users should check the **LICENSE of each source dataset** individually"; plus the redistribution clause |
| UltraData-Math | 14 Jan 2026 | "290B+ tokens". Synthetic tiers generated with Qwen2.5-72B-Instruct, Qwen3-32B and GLM-4.5. | — |
| UltraData-Code | 5 Sep 2026 | Built from "192 million public GitHub repositories" plus model-generated tasks | "Users must also comply with the **LICENSE of each source repository**. Apache 2.0 does not override those terms." and "Public availability of a repository is not a grant of redistribution, commercial use, or training rights." |
| UltraData-SFT-2605 | 21 May 2026 | Deep-thinking SFT set | Gated (automatic approval) |
| UltraData-SFT-Agent-2609 | 31 Aug 2026 | 483,661 agent trajectories in which "teacher models complete multi-turn interactions". The teachers are not named. | "aggregates upstream datasets, public repositories, web content, and model-generated trajectories; users must also comply with each upstream license." Also: "Some samples originate from publicly accessible course pages. Public access is not a grant of redistribution, commercial use, or training rights." |
| UltraData-RL-2609 | 31 Aug 2026 | 85,995 samples drawn from public sets such as DAPO, DeepScaleR, DeepMath, HotpotQA, Qasper, MuSiQue and OpenCodeReasoning | "Upstream datasets are licensed under MIT, CC BY 4.0, and CC BY-SA 4.0, which continue to apply to content derived from them. Apache 2.0 does not override those terms." |

- **The common upstream, FineWeb** {F}:
  - It is tagged `odc-by`, and "The use of this dataset is also subject to CommonCrawl's Terms of Use".
  - v1.3.0 (31 Jan 2025) "removed specific domains in response to a C&D notice" (Torstar, 22 Jan 2025).
  - It offers a PII removal form, because "it is very likely that some personable identifiable information (PII) will
    be present".
- **The data framework paper**: "Data Science and Technology Towards AGI Part I: Tiered Data Management", arXiv
  2602.09003 (9 Feb 2026) {F}.
- **A new study on web opt-outs**, which bears on what "filtered Common Crawl" respects: Lawenda, "Who sets the consent
  signal? Platform defaults and crawl coverage in measuring opt-outs from AI training", arXiv 2611.18213 (13 Nov 2026;
  preprint, not peer reviewed; dataset doi 10.5281/zenodo.23686009) {F, abstract only}.
  - It covers 3,445,751 Polish, Czech, Slovak, Hungarian and German sites, crawled in October 2026.
  - "Between 0.70% and 3.82% of the listed sites opt out."
  - "Platform and hosting defaults set 15% to 78% of the opt-outs."
  - "Lists derived from Common Crawl miss about a third of the Slovak opt-outs because they exclude sites that block
    its crawler."

**What it means**

- **Provenance has three tiers, not two:**
  1. **Undisclosed**: Qwen3.5-2B.
  2. **Published, but web-crawled and model-synthesised**: MiniCPM5-2B, SmolLM3, OLMo 2. Apertus belongs here too,
     although it also claims retroactive opt-out compliance.
  3. **Openly licensed**: Pleias, and Comma on the Common Pile.
- **Published data answers the transparency objection.** We can say what the model was trained on, and we can audit
  it:
  - search the corpora for our own evaluation items (decontamination);
  - spot-check for personal data.
- **It does not answer the consent objection.** The corpora are mostly Common Crawl plus text generated by other
  models (Qwen, GLM, MiniCPM4). Those models' own training data are mostly undisclosed. The Lawenda abstract also
  suggests that Common Crawl-based opt-out handling misses part of the opt-outs.
- **An Apache-2.0 tag on a compiled dataset is not the whole licence.** The cards themselves say upstream terms still
  apply, and several add a redistribution restriction. A model card that says "trained on Apache-2.0 data" would be
  misleading.
- **The base checkpoint shrinks our dependence on their data** {E}. If we post-train from `MiniCPM5-2B-Base` or
  `-Midtrain` rather than the instruct model, our own post-training data (`training.md`: open-weight teachers and
  oracle programs) replaces their SFT, agent and RL sets. Our data statement would then cover more of the pipeline.
  Whether the capability loss is acceptable is a question for the bake-off.
- **Correction to §4.2.** "`MiniCPM5-2B` is the same" is wrong (fact-check #22). Options (a)–(c) there apply to
  Qwen3.5-2B only.

### G2. Recall's sensitive-information filter was re-tested and kept failing

**Timeline**

- **Jun 2024.** Microsoft makes Recall opt-in, adds encryption and adds Windows Hello gating, as in §2.1 [11].
- **12 Dec 2024. Tom's Hardware**, "Microsoft Recall still storing credit card, social security numbers". On HN: 221
  points.
  - The reporter's test, quoted by a commenter {H}: "When I entered a credit card number and a random username /
    password into a Windows Notepad window, Recall captured it, despite the fact that I had text such as “Capital One
    Visa” right next to the numbers."
  - Microsoft's reply, as quoted {H}: "We’ve updated Recall to detect sensitive information like credit card details,
    passwords, and personal identification numbers."
  - A commenter objected that the test numbers were not valid card numbers. The submitter replied {U}: "FYI, seeing
    this comment, I went back and tested again with my actual credit card number and the situation was the same."
- **1 Aug 2025. The Register**, "Tested: Microsoft Recall can still capture credit cards and passwords". On HN: 69
  points {N, headline and date only}.
  - One commenter's reading of the article {U}: the filter hid Google Password Manager but not passwords in a plain
    Notepad file.
- **2 Feb 2026. Windows Central**, "Microsoft is walking back Windows 11's AI overload". On HN: 210 points. The URL
  slug reads "plans to reduce copilot integrations and evolve recall" {N, headline only}.

**What it means**

- **A sensitive-content filter is a classifier, and classifiers miss.** The press tested it with simple seeded data
  and published the misses. The vendor's general reassurance was answered with a re-test.
- **Our design captures no screens, so the direct parallel is small.** The general lesson still applies: any privacy
  property we claim, such as encrypted caches (rule 15, C17), deletion on Remove (C6) or no plaintext after lock, will
  be re-tested by outsiders. It must therefore be tested by us every release, with a script anyone can rerun.
- **We should not promise filtering.** If an AI feature ever stores derived text (summaries, embeddings), the promise
  is "encrypted with your workspace and deleted on Remove", not "sensitive data is filtered out".

### G3. The Firefox 141 CPU story: what was disputed, and what survives

**Timeline**

- **13 Aug 2025. The Register**, "Some users report their Firefox browser is scoffing CPU power" {N, headline via HN}.
  - An HN commenter says the original source was a Neowin article based on a Reddit report {U}.
- **13 Aug 2025. Neowin update**, quoted on HN {H}:
  - "Update (August 13, 2025, 03:57 GMT): While the community correctly identified a performance issue, their
    attribution of the cause was mistaken."
  - The Firefox spokesperson: "We're working to improve client-side matching in the address bar, which makes it
    possible for users to recall previously visited websites without remembering exact keywords in the URL or page
    title."
  - And: "We unintentionally shipped a performance bug during the phased rollout of this feature, which processes
    information privately on-device. After receiving reports of issues that hadn't come up in our testing, we reversed
    the rollout, and the performance issues should be resolved."
- **15 Aug 2025. The Register article's author on HN** {U, by the journalist}:
  - "Now a German site claims the story is all wrong", linking Sören Hentzschel's correction ("Richtigstellung").
  - "For me this means some uncertainty remains."
- **Unverified scope claim** {U}. A commenter says the rollout reached only English Firefox in Great Britain and Canada,
  on x64 with at least 8 GB RAM, in 141.0.2, and that the issue was fixed in Firefox 143.
- **Sibling evidence.** `respected-patterns.md` fact-check #16 records the same "reversed" rollout. It also records
  that a developer later could not reproduce the bug.

**What survives, and what does not**

- **Does not survive:** the claim that the tab-grouping LLM feature caused the CPU load. The high CPU figures in the
  first reports are individual users' reports.
- **Survives, on Mozilla's own word:** an on-device ML feature shipped a performance bug in a phased rollout, and the
  bug "hadn't come up in our testing". The feature is address-bar matching of past visits, which in practice means
  background embedding of browsing history. That is exactly what rule 19 is about.
- **The resource argument changes footing.** It moves from "AI is inherently costly" to "on-device ML regressions get
  past lab testing". It rests more on the arithmetic in §3.3 and the Chrome download case [17].
- **We cannot copy Mozilla's fix.** Mozilla "reversed the rollout" remotely. We have no telemetry, no remote flags and
  no staged rollout (C3), so we could not see or reverse such a regression. The answer is stricter local controls, not
  remote ones.

### G4. The kill switch is the wrong headline; defaults decide

**Evidence**

- **TNW, 12 Jun 2026** {N, single report, via `respected-patterns.md` [C1c]}: about 1% of Firefox users used the master
  AI switch, and about 3% used the per-feature switches.
- **marius.blog, "Firefox's AI Switch Is Off. Telemetry Isn't"**, a retest of Firefox 155 posted to HN on 2 Sep 2026
  (42 points; the host was refused).
  - From the post, as quoted by a commenter {H}: "To be clear, I know that the AI kill switch does not claim to disable
    telemetry or advertising."
  - Another commenter's summary {U}: "telemetry (about AI features) begins before the user can rush to disable either
    of them."
  - The same commenter calls it "a response to the Mozilla CEO saying[0] "Trust is earned. Consent is asked. AI skipped
    both,"" citing https://aed.me/articles/turn-it-off/. That source was refused, its date is unknown, and the
    attribution to the CEO is unverified. It is a single source.
- **Counter-evidence in the same thread** {U}:
  - One user says the telemetry opt-out is on the first welcome dialog. They add: "The AI controls are all set to
    Available but none are automatically used".
  - A second user (Firefox 153, Linux, new profile) did not get that dialog. They found "everything is default enabled
    except automatically sending crash reports".
  - A third defends anonymous usage telemetry as useful.
  - These are conflicting individual reports. First-run flows seem to differ by build or channel.
- **Default effects, measured** {F, preprint}: Lawenda (arXiv 2611.18213, 13 Nov 2026), on AI-training opt-out
  settings offered by web platforms: "Settings active by default reach 60% to 95% of a vendor's sites, while settings
  that owners switch on reach at most 2.1%." The population differs from ours, but the pattern matches the 1–3%
  kill-switch figure.
- **The classic literature** {M, not re-verified; DOIs from memory}:
  - Johnson & Goldstein, "Do defaults save lives?", *Science* 2003, doi 10.1126/science.1091721.
  - Mackay, "Triggers and barriers to customizing software", CHI '91, doi 10.1145/108844.108867: few users change
    settings.
  - Keller, Harlam, Loewenstein & Volpp, "Enhanced active choice", *J. Consumer Psychology* 21(4), 2011, doi
    10.1016/j.jcps.2011.06.003.
  - Jachimowicz et al., meta-analysis of default effects, *Behavioural Public Policy* 2019, doi 10.1017/bpp.2018.43.
  - CJEU *Planet49*, C-673/17 (1 Oct 2019): a pre-ticked box is not valid consent.

**What it means**

- **Almost nobody uses a kill switch.** What users actually live with is the default. Firefox's switch also did not
  stop AI-related telemetry, so people who switched AI off were still counted. Our "no telemetry at all" stance (SPEC
  §9.18, C3) is a stronger answer than any switch, but only if it holds from the first second of the first launch.
- **Rule 4 as written makes the decision for the user.** Ambient features need a second switch after download, so
  at 1–3% uptake ghost text would in practice never be turned on. That is safe for trust, but the outcome is set by
  our default rather than chosen by the user, and it makes the feature dead weight.
  - The better pattern is an **active choice**, asked at the one moment the user is already deciding about AI: the
    download screen they opened themselves.
  - Nothing is pre-ticked, so this is consistent with *Planet49*.
  - It is asked once, inside a flow the user started, so it is consistent with rule 3 and C14.
- **We cannot measure uptake, and should not try.** Adding an "anonymous AI usage ping" to find out whether anyone
  uses the features is exactly what Firefox is criticised for. Learn instead from feedback the user exports and
  reads first, from voluntary surveys and from support requests.

### G5. AI models built into the operating system

**Apple, Foundation Models framework** {F unless marked}

- **Platforms and availability**
  - The documentation lists iOS, iPadOS, macOS and visionOS 26.0 or later. The framework was announced in June 2025
    {M}.
  - "To use Apple Foundation Models, people need a device that supports Apple Intelligence."
  - The model can be unavailable for three reasons: "Apple Intelligence is not enabled on the system."; "The device does
    not support Apple Intelligence."; and "The models aren’t available on the user’s device." These are
    `appleIntelligenceNotEnabled`, `deviceNotEligible` and `modelNotReady`.
- **The model changes underneath apps**
  - "Apple periodically updates `SystemLanguageModel` in routine OS updates". There are currently three model
    versions.
  - Updates page, Feb 2026, on the 26.4 model: "Because the model changes when a person updates to … 26.4, test your
    prompts with the new model to verify your app’s behavior. If necessary, update and maintain prompts for each model
    version."
  - The same page also says: "Reduce the possibility of blocking benign content with improved guardrails". That is an
    admission that the guardrails produced false refusals.
  - Apple's tech report (arXiv 2507.13575) ties each adapter to one base version, per sibling `native/tiny-tier.md`
    §255 {M here}.
- **Limits**
  - TN3193: "Apple’s on-device foundation model has a context window of 4096 tokens per language model session."
  - TN3193 also advises: "Give the model a maximum of 3–5 tools to choose from."
- **Server models now come through the same framework.** Updates page, Jun 2026:
  - "Use `PrivateCloudComputeLanguageModel` to access more reasoning capabilities and a larger context size". This is
    a server model.
  - A `LanguageModel` protocol lets apps "use any large language model — server or on-device".
  - Apple also published a Python SDK in Mar 2026.
- **Acceptable-use requirements.** Among the uses they prohibit: "Provides inaccurate or dangerous outputs, or makes
  decisions without human supervision that have a material impact on individual rights, in high-risk domains,
  including in employment, medical, legal, or finance."
- **A Mac app for local models.** 9to5Mac, "Apple has new Mac app coming to make running local AI models easy", 10 Nov
  2026; on HN: 580 points {N, via HN}.
  - It is unreleased. A quoted passage {H} names it "Harbor" and describes pooling "unified memory" across
    Thunderbolt 5 Macs.
  - User reactions {U}: "I hope it will be optional." Another, about Apple's existing on-device AI download: "10Gb of
    stuff that they absolutely might not want."

**Microsoft, Phi Silica, followed by Aion**

- **Phi Silica** is exposed to apps on Copilot+ PCs. Microsoft's "Get Started with Phi Silica" page was on HN on 9 Dec
  2025 {N, title only}. Its Limited Access Feature status and package-identity requirement are {M}.
- **Aion 1.0 Instruct, 2.3B parameters** (Hugging Face, created 18 Nov 2026, MIT licence) {F}.
  - "A further optimized version of Aion Instruct, coupled with Microsoft’s content moderation model, will become the
    Windows OS SLM by the end of January 2027."
  - On data: "Our training data is an extension of the data used for training Phi Silica". The card describes those
    sources only in prose, as Qwen does.
- **Microsoft's Aion validation sample** {F}:
  - "There is no CPU fallback when a supported NPU provider is unavailable." The supported hardware is Snapdragon,
    Intel Lunar Lake and AMD Ryzen AI Copilot+ PCs.
  - "The new model stack uses invisible watermarking to support compliance with the EU AI Act. The watermark may become
    visible when model output is pasted into certain applications or locations."
  - "Phi Silica-compatible LoRAs are not compatible with Aion Instruct."
  - "Application developers must not rely on deterministic output."
  - "cross-prompt injection attacks and emotional inference are untested".

**Linux** has no operating-system model {E}.

**What it means for us**

- **Coverage**
  - The reference Windows machine (4-core x86, 8 GB, no NPU) is not a Copilot+ PC, so it gets no OS model.
  - On the 8 GB Apple Silicon Mac, the OS model is there only if the user turned Apple Intelligence on and the model
    has downloaded {M for the hardware eligibility}.
  - Linux has nothing.
  - So the OS model can only ever be an extra path. It cannot replace our model.
- **Benefits where it exists:** no extra download, no second copy in RAM, and the OS vendor's power management.
- **Costs**
  1. **Behaviour changes with OS updates.** Apple shipped three model versions in about a year, and Microsoft is moving
     from Phi Silica to Aion with incompatible LoRAs. Our prompts and adapters would break, and we cannot pin a
     version. That conflicts with C7 and C9's predictability and with rule 20's "no model updates you did not choose".
  2. **Small context and few tools:** 4,096 tokens and 3–5 tools.
  3. **Guardrails we cannot inspect**, with false refusals that Apple acknowledges.
  4. **Provenance no better than Qwen's** for the model card (rule 21).
  5. **Watermarks we do not control** may end up in text we insert (Aion).
  6. **The server option is one call away.** On Apple, a server model sits behind the same API, so the C2 promise and
     the rule 9 copy would need an enforced ban on `PrivateCloudComputeLanguageModel` and on any server
     `LanguageModel`.
  7. **Apple's acceptable-use terms name finance.** We would need a per-feature check that our finance and tax uses
     stay on the "proposes, you decide" side.
  8. **Engineering cost:** a Swift bridge on macOS and Windows App SDK bindings for Tauri/Rust {E}.
- **How to answer "my OS already has a model, why download 1.6 GB?"** In one place in setup and the FAQ:
  - ours works on every supported machine, including Linux and non-Copilot+ PCs;
  - it behaves the same after OS updates;
  - it is trained for our tasks (filters, formulas, change sets);
  - it has a published card and hash;
  - Remove deletes it completely.
  The HN reactions also show that OS AI downloads draw the same "I didn't ask for this" objection, so pointing users to
  the OS model is no consent shortcut.

### Changes to "Rules for us" (§10)

Yes, the findings change the rules. Seven rules change, two rules and one commitment are added, and no rule is
dropped. In detail:

- **Rule 4: replaced.**
  - **New text:** "Ambient features (ghost text, proactive suggestions) are never on by default. On the download screen
    the user opened, list each ambient feature, with what it does and its battery cost, as an unticked choice. The
    download proceeds whatever they choose. Ask this once only; afterwards the features are reachable only in
    Settings, one switch each."
  - **Test:**
    - a post-install snapshot with no choices made shows all ambient features off;
    - a snapshot after choices shows exactly the chosen set;
    - no ambient prompt appears anywhere else (C14).
  - **Evidence:** G4 (1–3% kill-switch use; 60–95% versus ≤ 2.1% default effect; *Planet49*; enhanced active choice
    {M}).
- **Rule 7: two tests added.**
  - (a) A fresh-profile first-launch e2e: **zero outbound connections before the first user action**, and none to any
    AI or analytics host at any time.
  - (b) After Remove, no AI counters, logs, scheduled jobs or caches remain.
  - **Evidence:** G4 (AI telemetry starting before the switch could be used).
- **Rule 15: a release-blocking canary-secret suite added.**
  1. Seed documents, sheets and imports with canaries: card numbers that pass the Luhn check, IBANs, passwords,
     SSN-format numbers and API-key formats.
  2. Run every AI feature.
  3. Scan every AI-owned file, cache, index, log and crash dump for canaries in plaintext.
  4. Repeat after lock and after Remove.
  5. Publish the corpus and the script.
  - **Evidence:** G2.
- **Rule 16: evidence changed, text unchanged.**
  - Replace "Firefox 141 CPU spikes [15]" with: "Mozilla's own statement (13 Aug 2025) that a phased rollout of
    on-device ML shipped a performance bug its testing missed; the original attribution to the tab-grouping AI was
    wrong (G3)".
  - Keep the budgets and the per-release measurement on the reference machines.
- **Rule 19: strengthened, and its evidence changed.** Add:
  - "Any consented background ML job shows in Settings while it runs, with Pause and Stop, a CPU cap of one core, and
    a time limit per session. We have no remote kill switch, so the local stop is the only stop."
  - Re-cite as G3. Mozilla's semantic history matching is the example.
- **Rule 21: model card extended.** Add:
  - a provenance tier (undisclosed, published, or openly licensed);
  - for a published base, links to its datasets, with their stated sources (Common Crawl, model-generated text and the
    generator models where named) and the upstream-licence caveats;
  - no "trained on Apache-2.0 data" wording;
  - if an OS model is ever used, its name and version, and a statement that its developer does not publish its
    training data.
  - **Evidence:** G1 and G5.
- **Rule 22: bake-off extended.**
  - Record the provenance tier next to capability.
  - Count MiniCPM5-2B as **published data, not open data**.
  - When capability is within measurement noise, prefer the more transparent base.
  - For any published base, check our evaluation sets against its corpora for contamination.
  - Include a run post-trained from `MiniCPM5-2B-Base` or `-Midtrain`.
  - **Evidence:** G1.
- **New rule 35: OS-model tier (P1; not for 1.x).** If we ever use an OS model, all of these apply:
  - only the on-device class (`SystemLanguageModel`, the Windows OS SLM);
  - never `PrivateCloudComputeLanguageModel` or any server `LanguageModel`, enforced by a static check;
  - only for on-demand features;
  - only after the same explicit user choice as our own model;
  - evaluated with our harness on each OS model version, and switched off automatically for a version that fails;
  - an OS-level "AI off" (`appleIntelligenceNotEnabled`) is the user's answer, and we never prompt them to turn it on;
  - provenance metadata as for our model (rule 26).
  - **Evidence:** G5.
- **New rule 36: "Every privacy or resource promise ships with a test anyone can run."** This covers the C2 no-egress,
  C3 no-telemetry, C6 Remove, C15 idle-CPU and C17 lock and encryption checks, published with each release.
  - **Evidence:** G2 (the press re-tests vendor claims) and G3 (lab testing missed a field regression).
  - Add a matching **C26**: "We publish the scripts behind C2, C3, C6, C15 and C17 so you can check them yourself."
- **Commitments updated**
  - C17 adds "tested every release with a published script".
  - C3 adds "from the first launch, before you click anything".
- **Unchanged:** rules 1–3, 5, 6, 8–14, 17, 18, 20 and 23–34.
  - Rule 5 ("Turn off and remove AI") stays. G4 shows it cannot carry the trust story alone: the defaults do.

### Changes to the verdicts on the sketch (§11)

Mostly no. No verdict changes category and nothing is dropped. Two rows change in detail:

- **Ghost text: still "Change".** "Off by default … enabled per workspace" becomes: offered as an unticked choice on
  the download screen; otherwise off; can be switched on later per workspace in Settings. Everything else in that row
  stands. Open question 2, whether to ship it at all in the first AI release, still stands.
- **"AI stays off until the user chooses to download the model": still "Keep, with changes".** Two additions:
  - the active choice for ambient features on that screen;
  - an OS-model path, if ever built (rule 35), is a zero-download option that still needs the same explicit choice. It
    is never a way to switch AI on without asking.
- **"Everything runs locally": still "Keep, strengthen, and reword".** Strengthen it further:
  - the first-launch zero-network test;
  - the published canary and no-egress scripts (rule 36).
  - With an OS model, the copy is true only if server models are blocked.
- **Unchanged:** suggested field values, the filter bar, formulas, transaction categories, change sets, and the "never
  wrong" promise.

### Effect on open questions (§12)

- **Q1 (base model)** becomes a three-way choice:
  1. Qwen3.5-2B: undisclosed data; disclose that plainly.
  2. MiniCPM5-2B: published data, but not consent-clean.
  3. An openly licensed base: costs capability.
  The recommendation is unchanged: decide on bake-off numbers. On a near-tie, the provenance tier now breaks it in
  MiniCPM5's favour {E}.
- **New owner question.** Build an OS-model tier at all? Suggested answer: not in 1.x. Revisit after Aion becomes the
  Windows OS SLM (planned for end of Jan 2027) and after Apple's 27-series model ships.
- **New counsel questions.**
  - If an OS model is used, who is the Art. 50(2) "provider" for its output?
  - Does an OS-inserted invisible watermark in text we place in documents interact with our own provenance metadata
    (rule 26)?

### Still unverified after this fill

- The TNW 1% and 3% figures: a single report, not fetched.
- The aed.me quote and its attribution to Mozilla's CEO.
- The marius.blog findings beyond the one sentence quoted.
- Neowin's update text: seen only as quoted on HN.
- Hentzschel's correction: not read.
- The scope of the Firefox rollout, and the fix landing in 143.
- The Recall articles' full test method and results; Windows Central's content beyond the headline.
- The Harbor app's name, scope and release.
- Apple Intelligence hardware eligibility and download size.
- Phi Silica's Limited Access Feature and package-identity requirements.
- The default-effect papers and their DOIs; *Planet49*.
- The Apple tech-report claim about adapters, which here rests on a sibling file.

### Sources for this gap-fill

- **G-a.** MiniCPM5-2B model card and checkpoints, and the Qwen3.5-2B-Base card. Hugging Face API and READMEs:
  https://huggingface.co/openbmb/MiniCPM5-2B, `openbmb/MiniCPM5-2B-Base`, `openbmb/MiniCPM5-2B-Midtrain`,
  https://huggingface.co/Qwen/Qwen3.5-2B-Base {F}
- **G-b.** Dataset cards: https://huggingface.co/datasets/openbmb/Ultra-FineWeb, `…/Ultra-FineWeb-L3`,
  `…/UltraX-Preview`, `…/UltraData-Math`, `…/UltraData-Code`, `…/UltraData-SFT-2605`, `…/UltraData-SFT-Agent-2609`,
  `…/UltraData-RL-2609` {F}
- **G-c.** FineWeb card: https://huggingface.co/datasets/HuggingFaceFW/fineweb {F}
- **G-d.** arXiv 2505.05427 (Ultra-FineWeb, 8 May 2025); arXiv 2602.09003 (Tiered Data Management, 9 Feb 2026); arXiv
  2607.08646 (UltraX, 9 Jul 2026). Abstracts via export.arxiv.org {F}
- **G-e.** Lawenda, M., "Who sets the consent signal? Platform defaults and crawl coverage in measuring opt-outs from AI
  training", arXiv 2611.18213, 13 Nov 2026, preprint; data doi 10.5281/zenodo.23686009 {F, abstract}
- **G-f.** Tom's Hardware, 12 Dec 2024:
  https://www.tomshardware.com/software/windows/microsoft-recall-screenshots-credit-cards-and-social-security-numbers-even-with-the-sensitive-information-filter-enabled
  HN thread https://news.ycombinator.com/item?id=42400935 {H}
- **G-g.** The Register, 1 Aug 2025: https://www.theregister.com/2025/08/01/microsoft_recall_captures_credit_card_info/
  HN https://news.ycombinator.com/item?id=44761576 {N, headline}
- **G-h.** Windows Central, 2 Feb 2026:
  https://www.windowscentral.com/microsoft/windows-11/microsoft-is-reevaluating-its-ai-efforts-on-windows-11-plans-to-reduce-copilot-integrations-and-evolve-recall
  HN https://news.ycombinator.com/item?id=46854951 {N, headline}
- **G-i.** The Register, 13 Aug 2025: https://www.theregister.com/2025/08/13/firefox_ai_scoffing_power/ — HN threads
  https://news.ycombinator.com/item?id=44887885 and https://news.ycombinator.com/item?id=44910719 (the author's comment
  is id 44913636; the Neowin update is quoted in 44912974) {H}
- **G-j.** Neowin: https://www.neowin.net/news/mozilla-under-fire-for-firefox-ai-bloat-that-blows-up-cpu-and-drains-battery/
  Hentzschel: https://www.soeren-hentzschel.at/firefox/richtigstellung-cpu-auslastung-tab-gruppen/ (both refused;
  known via G-i)
- **G-k.** marius.blog, "Firefox's AI Switch Is Off. Telemetry Isn't": https://marius.blog/firefox-155-ai-kill-switch-retest/
  HN https://news.ycombinator.com/item?id=49540397 (2 Sep 2026; comments 49540825, 49542329, 49544889, 49545748) {H}{U}
- **G-l.** aed.me, "Turn it off": https://aed.me/articles/turn-it-off/ (refused; date unknown; known via G-k)
- **G-m.** TNW, 12 Jun 2026: https://thenextweb.com/news/mozilla-firefox-ai-kill-switch-1-percent-smart-window-vpn (via
  `respected-patterns.md`; not fetched)
- **G-n.** Apple Developer documentation, Foundation Models (DocC JSON): the framework overview, `SystemLanguageModel`,
  `SystemLanguageModel.Availability.UnavailableReason`, TN3193 and "Foundation Models updates" (Feb, Mar and Jun 2026
  entries). https://developer.apple.com/documentation/foundationmodels {F}
- **G-o.** Apple, "Acceptable use requirements for the Foundation Models framework":
  https://developer.apple.com/support/terms/acceptable-use-requirements-for-the-foundation-models-framework {F}
- **G-p.** 9to5Mac, 10 Nov 2026: https://9to5mac.com/2026/11/10/apple-has-new-mac-app-coming-to-make-running-local-ai-models-easy/
  HN https://news.ycombinator.com/item?id=50446520 (comments 50447674, 50451424, 50487360) {H}{U}
- **G-q.** Microsoft Aion 1.0 Instruct 2.3B card: https://huggingface.co/microsoft/Aion-1.0-Instruct-2.3B (created 18
  Nov 2026) {F}. Aion validation sample README:
  https://raw.githubusercontent.com/microsoft/Aion-Instruct-Preview-Sample/main/README.md {F}
- **G-r.** "Get Started with Phi Silica" (learn.microsoft.com), on HN 9 Dec 2025, id 46208219 {N, title}
- **G-s.** Default-effect literature and *Planet49*, as cited in G4 {M}

### Notes for the main session (from this gap-fill)

- **Memory:** not used. The one memory note was not relevant, and none asked for any action.
- **Learned in this session (from tool results, not memory)**
  - **Reachable hosts:** developer.apple.com, which serves DocC JSON for the Foundation Models reference, technotes,
    updates and acceptable-use pages; export.arxiv.org; hn.algolia.com; huggingface.co; raw.githubusercontent.com.
  - **Refused hosts:** learn.microsoft.com, apple.com, machinelearning.apple.com, 9to5mac.com, windowscentral.com,
    theregister.com, tomshardware.com, neowin.net, thenextweb.com and the Mozilla hosts. The proxy asked agents not to
    probe hosts.
- **Worth remembering for the model and AI design**
  - MiniCPM5-2B publishes its pretraining, SFT, agent and RL data (G1). That data is web-crawled and model-synthesised,
    and its cards say upstream licences still apply. Base and Midtrain checkpoints exist.
  - Aion 1.0 Instruct (2.3B, MIT) is to become the Windows OS SLM by end of Jan 2027. It runs only on Copilot+ NPUs,
    with no CPU fallback, and it watermarks its output.
  - Apple's on-device model has a 4,096-token context and changes with OS updates; three versions exist so far. The
    same framework now also fronts a server model, `PrivateCloudComputeLanguageModel`.
  - The Firefox 141 CPU story's attribution was wrong. Mozilla did confirm an on-device ML performance bug, which it
    rolled back.
