# What HCI research says about putting AI into a thinking tool

Critic angle: **hci-research**. Written 2026-12-15.

The app is a local-first, optionally encrypted desktop productivity app (documents, databases, spreadsheets, money, guided apps). Version 1.0 contains no AI. The planned AI would be optional, on-device and powered by a small (1-2B) model that we train. It must work natively inside the app rather than as a chat panel, and it must never give wrong data.

This file asks what the academic and industry research says about how AI should and should not enter work and thinking tools. It then judges the current sketch against that evidence. It is written to challenge the sketch, not to defend it.

---

## 0. Scope, method and limits

**Verification tags.** Every claim carries one of these tags:

| Tag | Meaning |
|---|---|
| **[P]** | Primary source read this session (full text of the PDF or page). |
| **[A]** | Official abstract read this session (arXiv `id_list` API or Hugging Face paper API). Body numbers not checked unless stated. |
| **[S]** | Known only from search-engine summaries or secondary reporting. Treat it as plausible but unchecked. |
| **[M]** | From the author's prior knowledge, **not verified this session**. Treat it as unverified until someone checks it. |

**Primary texts read this session:**
- Horvitz 1999
- Amershi et al. 2019
- Apple HIG: "Machine learning" and "Generative AI" pages (JSON from developer.apple.com)
- Google PAIR Guidebook (current site bundle)
- Simkute et al. 2024, "Ironies of Generative AI"
- Passi & Vorvoreanu 2022 (MSR-TR-2022-12)
- Passi, Dhanorkar & Vorvoreanu 2024, "Appropriate reliance on GenAI" synthesis
- Lee et al. CHI 2025
- Chen et al. CHI 2025 (proactive assistants)
- Pu et al. 2025 (proactive agent)
- Mozannar et al. CUPS (2022) and CDHF (2023)
- METR 2025 (arXiv 2507.09089)
- About 30 further arXiv abstracts

**Hosts that could not be used.** The network proxy refused metr.org, dl.acm.org, nngroup.com, crossref, semanticscholar, openalex, science.org, mitsloan.mit.edu and erichorvitz.com. The search budget, which is shared across agents, ran out part-way through. As a result:
- Several journal-only numbers are [S].
- The METR 2026 follow-up is known only from secondary reporting.
- A few classic interruption studies are [M].

Nothing in this file depends on a single [S] or [M] item. Where one matters, it is flagged.

**Sibling research this file does not repeat:**
- `research/ux.md` §3 already maps the Amershi G1-G18 guidelines and the 2024 Microsoft reliance synthesis onto an earlier side-panel assistant design. The owner has since rejected that design.
- `research/native/ambient-ux.md` §2.8 and §4 already cover the following and turn them into ten interaction principles:
  - Horvitz, Amershi, Passi & Vorvoreanu, and Parasuraman & Manzey
  - Mark 2008, and Iqbal & Bailey
  - The NN/g "sparkles" critique
  - The principles: invisible until useful; never blocks typing; propose, don't commit; one accept, one undo; numbers come from engines; show the source; interrupt only at breakpoints; conservative by default; private by construction; same verbs

This file goes underneath those principles. It covers effect sizes, study quality, where the evidence contradicts a principle, and the places where a principle as written is not enough. Product-backlash cases, respected product patterns, and trust and privacy are covered by the sibling critic angles (`work-backlash-cases`, `work-respected-patterns`, `work-trust-privacy-resources`). They are touched here only where a study bears on them.

---

## 1. Bottom line (unsentimental)

1. **The strongest finding in this field is not "AI helps" or "AI hurts". It is "people cannot tell which".**
   - In METR's 2025 trial, experienced developers forecast that AI would cut their time by 24%. Afterwards they believed it had cut their time by 20%. It actually made them 19% slower [P].
   - Lee et al. found that more confidence in AI goes with less critical thinking (β = -0.69) [P].
   - Explanations raise acceptance of wrong answers as well as right ones (Bansal 2021 [S], Passi & Vorvoreanu 2022 [P]).
   - Implication: a product that "never gives wrong data" cannot rely on users to catch the cases where it does. The structure of the feature has to catch them.
2. **Reliability makes the remaining errors more dangerous, not less.**
   - Complacency and automation bias grow with automation reliability. They appear in experts as well as novices, and neither training nor instructions remove them (Parasuraman & Manzey 2010 [S]; Bainbridge 1983 [M]; Simkute et al. 2024 [P]).
   - The better the small model gets, the less users will check it. The checks therefore have to be built into the artefact itself (for example a formula, a filter chip, or a quoted source span), not left to user vigilance.
3. **Verification is the actual job.**
   - In Copilot sessions, "verifying suggestion" was the largest single activity, at 22.4% of session time. AI-specific states took up 51.5% of the session (Mozannar et al., CUPS [P]).
   - Explanations help only when they make verification cheaper than doing the task yourself (Vasconcelos et al. 2023 [A]; Fok & Weld 2023 [A]).
   - Implication: choose features where checking is much cheaper than doing. Drop or narrow features where checking costs about as much as doing.
4. **Interruptions are the default cost of proactive AI, and that cost is measurable.**
   - Proactive help raised task success by 12-18% in one CHI 2025 study.
   - But when suggestions came too often, fewer than half of participants (47%) preferred having the assistant, and they called it "distracting" and "annoying" (Chen et al. [P]).
   - Apple's HIG says unrequested output gets "less tolerance for low-quality information" [P].
5. **Writing suggestions change what people write and what they think, and warnings do not stop it.**
   - Effects include opinion shifts (Jakesch 2023 [A]; Williams-Ceci et al. 2026 [S]), homogenisation (Padmakumar & He 2024 [A]; Agarwal et al. 2025 [A]; Doshi & Hauser 2024 [A]) and more predictable text (Arnold et al. 2020 [S]).
   - Ghost text is the riskiest element in the sketch.
6. **Productivity evidence is jagged.**
   - Large gains appear for novices and for tasks inside the model's competence: +34% for novice support agents [S], +40% speed on mid-level writing [S], 25% faster inside the "frontier" [S].
   - Losses appear for experts in familiar, complex contexts: METR +19% time [P]; 19 points less likely to be correct outside the frontier [S].
   - Population-level earnings and hours effects are near zero: Danish register data rule out effects above about 2% [S].
   - Our users are mostly experts in their own notes and money, so the sketch should be judged against the expert case.
7. **Skills erode when people delegate, but the evidence is more contested than headlines suggest.**
   - Shown so far: students who used unguarded GPT-4 did 17% worse once it was removed (Bastani et al. PNAS 2025 [S]). Learners using AI scored 17% lower on a quiz, with the largest gap in debugging (Anthropic RCT, 2026 [A]).
   - Contested: endoscopists' adenoma detection fell 6 points after AI exposure in an observational study (Budzyń et al. 2025 [S]), but a later prospective study reportedly found no change [S, unverified]. The famous "Your Brain on ChatGPT" EEG study is an unreviewed preprint with a formal methodological critique (Stanković et al. 2025 [A]).
8. **Good design for appropriate reliance is often unpopular.**
   - The designs that reduced over-reliance most were rated least favourably by users (Bucinca et al. 2021 [A]).
   - Do not let satisfaction scores or acceptance rates decide the design. Optimising suggestion acceptance has been shown to lower suggestion quality (Mozannar et al. CDHF [A]).

**Verdict on the sketch in one line:**
- Keep: the structured features (filter, formula, local-only, off-by-default).
- Keep and tighten: categories and the change set.
- Narrow sharply: suggested field values and ghost text.

See §13.

---

## 2. The design frameworks, and what each actually commits us to

### 2.1 Horvitz 1999: Principles of mixed-initiative user interfaces [P]

**Source.** CHI '99, pp. 159-166, DOI 10.1145/302979.303030. Read from Microsoft Research's hosted PDF.

**What it says.** Horvitz names three failure modes of agents:

> "poor guessing about the goals and needs of users, inadequate consideration of the costs and benefits of automated action, poor timing of action"

His formal core is decision-theoretic:
- Act only when the probability that the user has the goal, given the evidence, exceeds a threshold p*.
- p* is set by the utility of acting versus not acting under each outcome.
- The deeper the user's focus, the higher the cost of an unwanted action, and so the higher p* should be.

Principle 8 is the line most worth printing on a wall:

> "A preference for "doing less" but doing it correctly under uncertainty can provide user's with a valuable advance towards a solution and minimize the need for costly undoing or backtracking."

His LookOut prototype models how long a user needs before a service is welcome. In his data, the dwell time grows with message length along a sigmoid curve.

**Quality.** This is a design paper with one prototype. It contains no controlled user study of the principles themselves. It has been influential for 27 years, but influence is not validation.

**What it commits us to (beyond ambient-ux.md):**
- **A per-feature threshold, not a global one.** Each surface needs its own p*.
  - Ghost text interrupts deep focus, so it needs a very high p*.
  - An invoked filter that the user asked for needs a lower one.
- **"Doing less" is a design output, not a failure.** A change set that creates structure and leaves the uncertain parts blank is better than one that fills everything.
- **Dialog only for "key" uncertainties.** When the model cannot tell which of two readings was meant, offer the two readings as choices. Do not hedge in prose.

### 2.2 Amershi et al. CHI 2019: 18 guidelines, and what later evaluation found [P] [S]

**Source.** DOI 10.1145/3290605.3300233. More than 150 recommendations were condensed into 18 guidelines, grouped into four phases.

**How they were tested.** 49 practitioners applied the guidelines to 20 AI products and logged 785 instances:

| Rating | Count |
|---|---|
| Applications | 313 |
| Violations | 277 |
| Neutral | 89 |
| "Does not apply" | 106 |

**Where products fell short.** Guideline 11, "Make clear why the system did what it did", had "one of the highest number of violations" [P]. Guidelines 3 (time services based on context), 5 and 6 drew the most "does not apply" ratings. The authors read G3 as mattering mostly for products that act proactively, such as sending notifications [P].

**Later evaluation.** Li, Vorvoreanu, DeBellis & Amershi (ACM TOCHI, DOI 10.1145/3511605) ran factorial vignette surveys. Each survey crossed guideline applied versus violated with an optimal versus sub-optimal AI. Roughly 1,300 crowdworkers took part across 18 surveys. 16 surveys showed user-experience effects, and 2 failed manipulation checks [S]. I could not obtain per-guideline effect sizes.

**How practitioners use the guidance.** Yildirim et al. (CHI 2023, arXiv 2301.12243) interviewed 31 practitioners about the PAIR Guidebook [A]. They use such guidance mostly for education and for communicating across functions. They want help with early problem formulation, not with checklists.

**Quality.**
- The 2019 paper is a heuristic-evaluation validation. It shows that the guidelines are recognisable and actionable, not that following them improves outcomes.
- The TOCHI follow-up shows effects on perceived user experience in vignettes, not in real use.

**What it commits us to.** The research since 2019 complicates G11. Showing why can make people accept wrong outputs (§4). So for us, G11 should mean provenance ("from row 14", "same as 12 earlier payments to this payee"), not a model-written rationale.

### 2.3 Google PAIR People + AI Guidebook (now "third edition", with generative-AI labels) [P]

**Source.** First published 8 May 2019 and updated 18 May 2021. The current site carries generative-AI labelling. Chapters:
- User Needs + Defining Success
- Data Collection + Evaluation
- Mental Models + Expectations
- Trust + Explanations
- Feedback + Controls
- Errors + Graceful Failures

**Key lines, quoted exactly from the current bundle:**
- "Consider user trust and the stakes of the situation when determining how much to automate."
- "Be more proactive with automation when failure tolerance is higher."
- On augmentation versus automation: "When people enjoy a task, they don't often see it as a chore they want taken off their plate." PAIR also lists cases where people are held accountable, need to manage risk, or have complex personal needs as reasons to augment rather than automate.
- Anthropomorphic cues risk "overtrust from the user". PAIR recommends introducing capabilities "gradually".

**Quality.** Practitioner guidance distilled from Google products and literature. It is not empirically validated as a whole.

**What it commits us to.**
- Writing, money decisions and taxes are tasks people are accountable for, and writing is often a task people enjoy. Both point to **augmentation** (the user does it; AI checks, structures or fetches), not automation (AI does it; the user approves).
- That cuts directly against ghost text (automation of the enjoyable part) and against auto-filled field values (automation of the accountable part).

### 2.4 Apple Human Interface Guidelines: "Machine learning" and "Generative AI" [P]

**Status.** The Generative AI page is new as of 9 June 2025. A change-log entry dated 8 June 2026 added guidance on refining results and on feedback during generation. Both pages were fetched from developer.apple.com.

**Generative AI page, exact quotes:**
- "Generative AI is a powerful tool, but it's not the right solution for every situation."
- "When possible, consider offering a non-AI fallback."
- "Clearly identify when and where you use AI."
- "Avoid using AI-generated content in situations where a possible hallucination could misinform and harm someone."
- "Avoid automating destructive actions"
- "Generally, ask for confirmation before performing a significant action on someone's behalf."
- On progress text: "instead of "Processing…", say "Finding substitutions…"".
- "Always make providing feedback voluntary."
- "separate your model from your user experience"
- It also recommends putting Edit, Undo, Retry and Adjust controls near generated content.

**Machine learning page, exact quotes:**
- "Because people don't ask for the results that a proactive feature provides, they may have less tolerance for low-quality information."
- "Be especially careful to avoid mistakes in proactive features."
- "If you're not sure how your confidence values correlate with the quality of your results, it's not a good idea to convey confidence to people."
- Confidence should be translated "into concepts that people already understand".

**Quality.** Platform guidance with no published evidence base. It is nonetheless the most concrete industry guidance on proactive features and on confidence display. It also matches the research on confidence (§4.3).

**What it commits us to.**
- An asymmetric quality bar: proactive features must meet a higher bar than features the user invokes.
- No confidence display without measured calibration.
- A non-AI path for every AI feature.
- No destructive automation.

### 2.5 Shneiderman: Human-Centered AI [S]

**Source.** Ben Shneiderman, "Human-Centered Artificial Intelligence: Reliable, Safe & Trustworthy", International Journal of Human-Computer Interaction, 2020 (arXiv 2002.04087; DOI 10.1080/10447318.2020.1741118).

**What it says.** Shneiderman draws a two-dimensional framework and argues that high automation and high human control can coexist. He rejects the one-dimensional trade-off between automation and control.

**Quality.** A normative framework without experiments. Critics note it is easier to draw than to operationalise.

**What it commits us to.** The sketch's "one Confirm, one Undo" is the high-control, high-automation corner only if the user can see and steer each part of what will happen. A single opaque Confirm is high automation with low control dressed up as control (§9).

---

## 3. Automation bias, complacency and the ironies of automation

### 3.1 Parasuraman & Manzey 2010 [S]

**Source.** "Complacency and Bias in Human Use of Automation: An Attentional Integration", Human Factors 52(3):381-410, DOI 10.1177/0018720810376055.

**What it found.** This is an integrative review, not a single study.
- **Complacency** is found in experts and novices alike, and practice does not remove it.
- **Automation bias** shows up two ways:
  - Omission errors: missing problems the automation did not flag.
  - Commission errors: following wrong advice.
- Training and instructions do not prevent automation bias.
- Both depend on attention. When workload is high, people stop cross-checking.

**Quality.** High for a review. It draws mostly on aviation, process-control and medical-decision tasks with older, non-generative automation. It transfers to our setting by mechanism, not by measurement.

**Implication.** Telling the user "AI can make mistakes; please review" is a known non-fix. Williams-Ceci et al. 2026 found the same thing for writing (§6).

### 3.2 Bainbridge 1983, and Simkute et al. 2024, "Ironies of Generative AI" [M] [P]

**Bainbridge [M].** "Ironies of automation", Automatica 19(6):775-779, 1983. The classic ironies:
- The more you automate, the more critical the human's remaining role becomes.
- The less practice the human gets at it.
- Monitoring is a task humans do badly.

**Simkute et al. [P].** Simkute, Tankelevitch, Kewenig, Scott, Sellen and Rintel. International Journal of Human-Computer Interaction, published online 15 October 2024, DOI 10.1080/10447318.2024.2405782. They re-examine the ironies for generative AI and identify four ways productivity is lost:
1. **The production-to-evaluation shift.** Users move from making things to judging things, and judging is often harder.
2. **Unhelpful workflow restructuring,** including the loss of the feedback that came from doing the work.
3. **Task interruptions.** Copilot users described suggestions as "interrupting their thoughts", "intrusive" and "messing up thought process". Long multi-line suggestions broke flow in "acceleration" mode, and some users switched suggestions off.
4. **Task-complexity polarisation.** Easy tasks get easier while hard tasks get harder ("clumsy automation").

Their proposed mitigations:
- Continuous feedback.
- Personalisation.
- Ecological interface design.
- Task stabilisation.
- Interruption timing at breakpoints (citing Iqbal & Bailey 2008).
- Clear allocation of who does which task.

**Quality.** A conceptual synthesis drawing on studies and user reports, not a new experiment. It is still the clearest argument that productivity loss is the expected result unless the design works against it.

### 3.3 Automation bias with suggestive AI: the radiology example [M]

**Source.** Dratsch et al., "Automation Bias in Mammography", Radiology 2023 (DOI 10.1148/radiol.222176) [M; not verified this session].

**What it reported, as remembered.** Radiologists' accuracy fell steeply when the AI suggested the wrong BI-RADS category:
- Inexperienced readers fell from about 80% to about 20% correct.
- Very experienced readers fell from about 82% to about 45%.

**Treat with caution.** The numbers need checking before reuse. The direction matches the review literature: wrong suggestions pull experts too, only less.

### 3.4 What this means for "never gives wrong data"

There are two kinds of wrong output, and they need different defences.

1. **Wrong arithmetic or invented facts.**
   - These can be made structurally impossible: numbers come only from engines or verbatim source spans.
   - The ambient-ux principle "numbers come from engines" covers this.
2. **A correct computation of the wrong intent.**
   - Examples: a filter that reads "last month" as the last 30 days, or a SUMIF over the wrong column.
   - The engine computes the wrong thing perfectly. Automation-bias research predicts users will accept it, more so as the model gets better.
   - The only defences:
     - Make the meaning of the artefact visible in a form that is cheaper to check than to produce (Liu et al. 2023 grounded utterances, §8).
     - Highlight the parts the model inferred rather than read.
     - Ask, rather than guess, on known-ambiguous phrases.

**The promise should therefore be restated as two guarantees:**
- "The model never asserts a value."
- "Every structure the model proposes is shown in a form you can check at a glance before it takes effect."

"Never gives wrong data" is not a claim a 1-2B model can honour on open language input. A product that implies it will train users into exactly the complacency described in §3.1.

---

## 4. Over-reliance, explanations and trust calibration

### 4.1 Explanations increase reliance, including on wrong answers

| Study | Finding | Quality | Tag |
|---|---|---|---|
| Bansal et al. CHI 2021, "Does the Whole Exceed its Parts?" (arXiv 2006.14779; DOI 10.1145/3411764.3445717) | Explanations did not improve team performance over showing confidence alone. They increased acceptance of the AI's recommendation regardless of whether it was correct. | Multiple crowd experiments, text and logic tasks | [S] (abstract retrieved; body not read) |
| Zhang, Liao & Bellamy, FAT* 2020 (arXiv 2001.02114) | Confidence scores helped trust calibration but did not, by themselves, improve decision accuracy. Local explanations did not help calibration. | Crowd experiment, income prediction | [S]/[A] |
| Passi & Vorvoreanu 2022, MSR-TR-2022-12 (review of about 60 papers) | Explanations can increase reliance on all recommendations, including incorrect ones. Confidence displays can backfire. Cognitive forcing helps. Onboarding helps. | Literature review | [P] |
| Si et al. 2023, "LLMs help humans verify truthfulness, except when they are convincingly wrong" (arXiv 2310.12558) | 80 crowdworkers over-relied when the LLM's explanation was wrong. Contrastive explanations mitigated this but did not beat plain search. | Crowd experiment | [A] |
| Fok & Weld 2023, "In Search of Verifiability" (arXiv 2305.07722) | Explanations improve complementary performance only to the extent that they let people verify the answer, and most tasks do not allow easy verification. | Position / analysis paper | [A] |
| Eiband et al. CHI EA 2019 ("placebic explanations"; DOI 10.1145/3290607.3312787) | Reportedly, explanations with no real information produced trust similar to real explanations (N=30). | Small study | [S, unverified] |
| Steyvers et al., Nature Machine Intelligence 2025 (DOI 10.1038/s42256-024-00976-7; arXiv 2401.13835) | Default LLM explanations lead users to overestimate both the model's confidence and its accuracy. Wording that matches the model's internal confidence narrows the gap. Search summaries add that longer explanations raised confidence without raising accuracy. | Multiple-choice question experiments | [A] for the first two claims; [S] for the length claim |

**Design reading.** A model-written explanation is part of the model's output, so it is wrong exactly when the answer is wrong, and it is persuasive in both cases. For us:
- **Explanations must be computed from the artefact, not generated.**
- A filter's description should be rendered from the filter's abstract syntax tree.
- A formula's reading should be rendered from its parse tree.
- A category's reason should come from the ledger ("same as 12 earlier payments").
- The model may choose the structure. It must not narrate it.

### 4.2 What does reduce over-reliance, and at what cost

**Cognitive forcing functions.** Bucinca, Malaya & Gajos, CSCW 2021 (arXiv 2102.09692), N=199 [A].
- Design: users decide before seeing the AI, or must ask for the AI's answer, or face a wait.
- Result: over-reliance fell significantly compared with simple explainable-AI designs.
- Cost: "people assigned the least favorable subjective ratings to the designs that reduced the overreliance the most".
- The benefit was larger for people high in "need for cognition", which creates intervention-generated inequality.
- **Reading:** the most protective designs are disliked and help the already-careful most.

**The cost-benefit framework.** Vasconcelos et al., CSCW 2023 (arXiv 2212.06823; DOI 10.1145/3579605), 5 studies, N=731, maze task [A].
- People engage with explanations when the cost of verifying through the explanation is low relative to the cost of solving the task themselves.
- Explanations reduced over-reliance when the task was hard and the explanation made verification easy (a highlighted path).
- They had no effect when the task was easy.
- Higher bonuses for being right also reduced over-reliance.
- **Reading:** design for cheap verification. This is the single most useful result for us.

**First-person uncertainty.** Kim et al., FAccT 2024 (arXiv 2405.00623; DOI 10.1145/3630106.3658941), N=404, pre-registered, medical questions [A].
- First-person expressions ("I'm not sure, but…") decreased agreement with the system and increased accuracy.
- Over-reliance on incorrect answers was reduced "but not fully eliminated".
- General-perspective hedges ("It's not clear, but…") were weaker and not significant.
- The authors conclude "the precise language used matters".
- **Tension with PAIR**, which warns that anthropomorphic cues breed overtrust. Our resolution:
  - Do not hedge in prose at all.
  - When uncertain, show a concrete choice ("Last month = November, or the last 30 days?").
  - Horvitz's principle 5 is a better fit for a native UI than a voice that says "I".

**Highlighting uncertain spans.**
- Spatharioti et al. (arXiv 2307.03744) [A]. LLM-based search was faster and more satisfying, but people over-relied when it erred.
- The Microsoft 2024 synthesis says highlighting low-probability tokens "helped more than double users' accuracy" in that study when the LLM erred [P]. (The synthesis is quoting the study; I did not verify the number in the study itself.)
- Vasconcelos, Bansal, Fourney & Liao (arXiv 2302.07248), 30 programmers [A]:
  - Highlighting the tokens with the lowest generation probability gave "no benefit".
  - Highlighting the tokens most likely to be edited by a programmer gave faster completion and more targeted edits, and participants preferred it.
- **Reading:** uncertainty must be expressed in terms of what the user would change, not what the model found surprising. For structured outputs this is easy. Highlight the slots the model inferred (a date range, a column choice), not the ones the user typed.

**The Microsoft 2024 synthesis.** Passi, Dhanorkar & Vorvoreanu, "Appropriate Reliance on GenAI: Research Synthesis", March 2024 [P].
- Verification-focused explanations, first-person uncertainty and self-critique can help.
- But "these strategies can backfire".
- Users "often end up treating the fluency, length, and speed of GenAI outputs as proxies for their accuracy."
- For a small local model, this means output that is fast and fluent will be over-trusted by default.

### 4.3 Confidence displays

**The evidence on confidence:**
- Zhang et al. 2020: confidence helps calibration but not accuracy [S/A].
- Passi & Vorvoreanu 2022: confidence can backfire [P].
- Apple: do not show confidence if you do not know how it correlates with quality [P].

**Why this matters for us.** Small instruction-tuned models are often poorly calibrated. Our model's calibration on our tasks is unknown until measured.

**Rule.** No percentages and no "confidence bars". At most a binary state:
- "Needs your check": an inferred slot, or an ambiguous phrase.
- Otherwise nothing.

That binary state is driven by a measured classifier with a published offline precision and recall.

### 4.4 Being able to edit makes people accept imperfect AI [S]

**Source.** Dietvorst, Simmons & Massey 2018, Management Science 64(3):1155-1170.

**What it found.**
- People who would otherwise avoid an imperfect algorithm were much more willing to use it when they could modify its output, even slightly.
- The modifications themselves tended to make the forecasts less accurate.

**Reading.**
- Per-item editability in change sets and suggestions is worth having for adoption and sense of control.
- The editing UI should not let a user "fix" an engine-computed number into a wrong one without that being visible. For example, an overridden formula result becomes a literal value and is marked as such.

---

## 5. Critical thinking, skill and deskilling

### 5.1 Lee et al. CHI 2025: GenAI and critical thinking in knowledge work [P]

**Source.** Lee, Sarkar, Tankelevitch, Drosos, Rintel, Banks and Wilson (Microsoft Research and Carnegie Mellon). CHI 2025. Microsoft-hosted PDF read.

**Design.** A survey of 319 knowledge workers who shared 936 first-hand examples of using generative AI.

**Results.**
- Critical thinking was reported as enacted in about 60% of examples (555/936).
- Mixed-effects model:

| Predictor | Effect on enacting critical thinking | p |
|---|---|---|
| Confidence in AI | β = -0.69 | < 0.001 |
| Self-confidence | β = +0.26 | 0.026 |
| Confidence in evaluating the output | β = +0.31 | 0.046 |

- Abstract: "higher confidence in GenAI is associated with less critical thinking, while higher self-confidence is associated with more critical thinking."
- Critical effort shifts toward "information verification, response integration, and task stewardship."

**Quality.** Self-report, so participants may conflate effort with thinking. English-language only. The sample skews young and tech-skilled. The design is cross-sectional, so it shows association, not causation. The authors state these limits.

**Reading.**
- The finding supports designs that build the user's own confidence in evaluation, for example by showing the formula and reading it back to them.
- It argues against designs that build confidence in the AI: branding, fluency, "smart" language.
- A native, unbranded, artefact-first design is the right direction on this evidence.

### 5.2 Deskilling: what is shown and what is contested

**Colonoscopy, the most-cited deskilling result [S].** Budzyń et al., Lancet Gastroenterology & Hepatology 2025; 10(10):896-903 (ACCEPT trial sites, 4 Polish centres, 19 endoscopists).
- The adenoma detection rate in non-AI colonoscopies fell from 28.4% (226/795) to 22.4% (145/648) after AI was introduced into practice.
- That is -6.0 percentage points (95% CI -10.5 to -1.6).
- Limitations:
  - Observational and retrospective.
  - Colonoscopy volume rose 74% over the period, a plausible confounder (fatigue, case mix).
- **Counter-evidence.** A 2026 prospective Norwegian study (reportedly Pedersen et al., *Endoscopy*; 13 endoscopists, 5,013 colonoscopies; funded in part by ESGE and Medtronic) reportedly found no significant change after AI was withdrawn. **I could only find this via professional social-media posts. Unverified.**
- **Reading:** deskilling is plausible and was observed once, in a confounded design. It has not been established.

**Education [S].** Bastani et al., "Generative AI without guardrails can harm learning", PNAS 2025; 122(26):e2422633122. About 1,000 Turkish high-school maths students.
- "GPT Base" (an unguarded GPT-4) improved practice performance by about 48%.
- Exam performance once the AI was removed was about 17% worse than control.
- "GPT Tutor", with teacher-designed hints that did not give away answers, largely removed the harm.
- A widely quoted "+127% on practice" figure for the tutor arm is [S, unverified].
- **Reading:** the harm comes from *answer-giving*. Scaffolding that keeps the learner doing the work avoids most of it.

**Programming skill formation [A] [S].** Anthropic, "How AI Impacts Skill Formation", arXiv 2601.20245, 28 January 2026. A randomised experiment with 52 mostly junior engineers learning the Trio async library.
- With AI, quiz scores were about 50%. Without AI, about 67%.
- Cohen's d = 0.738, p = 0.01 [S].
- The company write-up describes this as "17% lower" [S].
- The largest gap was in debugging [S].
- The AI group was not significantly faster [A].
- Six interaction patterns were identified. Three of them, the ones involving "cognitive engagement", "preserve learning outcomes even when participants receive AI assistance" [A].
- **Quality.** A single company study of the vendor's own category of product, small N, a short-term quiz. In its favour, it reports a result against the vendor's commercial interest.

**The EEG study, "Your Brain on ChatGPT" [A].** Kosmyna et al., arXiv 2506.08872, June 2025.
- 54 participants in sessions 1-3. Only 18 completed session 4, the crossover.
- The LLM group showed the weakest EEG connectivity, the lowest sense of ownership, and trouble quoting their own essays.
- **Methods assessment:**
  - It is a preprint. I found no peer-reviewed version.
  - The crossover arm is tiny.
  - EEG "connectivity" during an essay task is not a validated measure of learning or capability.
  - The groups differed in the task itself: with an LLM you write less and read more.
  - Stanković, Hirche, Kollatzsch & Doetsch (arXiv 2601.00856, 29 December 2025) list concerns with study design and sample size, reproducibility, the EEG methods, inconsistencies in how results are reported, and transparency [A].
- **Reading:** the behavioural results (ownership, recall of one's own text) agree with the writing-assistance literature in §6. The neural claims should not be used to justify product decisions.

### 5.3 What this means for a productivity app

Our users are not students sitting an exam. Still, the mechanism transfers: when the tool produces the artefact, the user does not practise producing it. Two places matter most:
- **Spreadsheet formulas.** If the model writes every formula, users never learn SUMIFS. When the model is wrong, they cannot tell.
- **Financial categorisation and tax decisions.** If the app always decides, users lose their model of their own money.

The Bastani and Anthropic results both say the harm is avoidable when the interaction keeps the user cognitively engaged. Engagement should be cheap and visible: a formula shown as a formula, a plain-language reading, and an optional "explain the parts" view. It should not be forced, because §4.2 shows forced engagement is disliked.

---

## 6. Writing assistance: voice, opinion, sameness and ownership

This is the evidence that bears most directly on grey ghost text.

| Study | Design | Finding | Tag |
|---|---|---|---|
| Jakesch, Bhat, Buschek, Zalmanson & Naaman, CHI 2023, "Co-Writing with Opinionated Language Models Affects Users' Views" (arXiv 2302.00560) | 1,506 participants writing about social media's effect on society, with an assistant configured to favour one side | Writing with the opinionated assistant shifted the opinions expressed in the text and later survey attitudes. Most participants did not notice the bias. | [A] |
| Williams-Ceci, Jakesch, Naaman et al., Science Advances, 11 March 2026 | Two studies, more than 2,500 people, biased autocomplete | Attitudes shifted toward the suggestion's bias. Warning people about the bias before or after writing did not reduce the shift. Participants did not notice the bias. | [S] (Cornell news summary; paper not read) |
| Arnold, Chauncey & Gajos, IUI 2020, "Predictive text encourages predictable writing" | N=109, 1,308 image captions | With suggestions, captions were shorter, had fewer unpredicted words and fewer adjectives. Speed gains shrank for fast typists. | [S] |
| Padmakumar & He, ICLR 2024 (arXiv 2309.05196) | Essay co-writing with GPT-3 vs InstructGPT | Writing with InstructGPT, but not GPT-3, significantly reduced diversity across writers. The model's own contributions drove the effect. | [A] |
| Doshi & Hauser, Science Advances 2024; 10(28):eadn5290 (arXiv 2312.00506) | N=293 writers, short stories, AI ideas | Individual stories were rated more creative, better written and more enjoyable, especially for less creative writers. Collectively, AI-enabled stories were more similar to each other. | [A] |
| Agarwal, Naaman & Vashistha, CHI 2025 (arXiv 2409.11360) | 118 participants from India and the US | Suggestions homogenised writing toward Western styles and reduced cultural nuance. Indian participants accepted more suggestions (25% vs 19%) but modified them more, and gained less efficiency. | [A]/[S] |
| Bhat et al., IUI 2023, "Interacting with next-phrase suggestions" (arXiv 2208.00636) | 14 writers, think-aloud | Writers took on parts of suggestions even when they disagreed with them. Suggestions changed their plans and distracted them. | [A] |
| Dhillon et al. 2024, "Shaping Human-AI Collaboration" (arXiv 2402.11723) | N=131, three scaffolding levels | U-shaped result. Next-sentence suggestions gave no gain. Next-paragraph scaffolding improved quality and productivity, mostly for people who do not write regularly. Ownership and satisfaction fell moderately. | [A] |
| Draxler et al., "The AI Ghostwriter Effect" (arXiv 2303.03283) | n=30 and n=96 | Users did not feel they owned AI-generated text but still declared themselves its authors. More influence over the text increased ownership. | [A] |
| Hohenstein et al., Scientific Reports 2023 (arXiv 2102.05756) | n=1,036 | Smart replies made communication faster and more positive. But people suspected of using AI replies were judged more negatively. | [A] |
| Quinn & Zhai, CHI 2016, cost-benefit of word suggestions | Typing study | Suggestions can slow skilled typists even when users like them. | [M] |

**Quality overall.** The studies are mostly controlled crowd or lab studies with short tasks.
- **Strength:** several large, pre-registered studies (Jakesch, Williams-Ceci, Kim) point the same way.
- **Weakness:** the opinion studies used deliberately biased models. The unintended bias of an ordinary small model in personal notes has not been measured.

**What it means for ghost text:**
1. Inline completion of *claims, evaluations or opinions* will move the user's own text and views toward the model's priors. Disclosure does not fix this (Williams-Ceci [S]).
2. Even neutral completion makes text shorter, more predictable and more like everyone else's (Arnold; Padmakumar; Agarwal).
3. The gain at the sentence level is the smallest. Dhillon found no gain for next-sentence suggestions. Speed gains for fluent typists are small or negative (Arnold; Quinn & Zhai [M]).
4. Ownership falls (Draxler; Dhillon), which matters in a personal notes app whose value is that the notes are yours.
5. **What survives the evidence:** completions that insert *workspace facts the user is clearly reaching for*:
   - A page title after `[[`.
   - A person's name already in the workspace.
   - A date the user started typing.
   - Continuing a numbered list's pattern.

   These have one correct answer that can be checked in a glance and carry no opinion.

---

## 7. Interruption, proactivity and attention

### 7.1 Classic findings [M]

These are relied on by ambient-ux.md and were not re-verified here.
- **Mark, Gudith & Klocke, CHI 2008, "The cost of interrupted work: more speed and stress" [M].** Interrupted people finished tasks faster but with more stress, frustration and effort. The often-quoted "23 minutes 15 seconds to resume" figure comes from Mark's interviews and press coverage, not from that paper's experiment. Do not cite it as a measured result.
- **Iqbal & Horvitz, CHI 2007, "Disruption and recovery of computing tasks" [M].** After alerts, people often drifted to other applications before resuming the suspended task. Resumption took minutes, not seconds.
- **Iqbal & Bailey 2008 [M].** Interruptions at coarse task breakpoints cost less than interruptions mid-task. Simkute et al. cite this as a mitigation [P].

### 7.2 Proactive AI, measured in 2025

**Chen et al., "Need Help? Designing Proactive AI Assistants for Programming", CHI 2025 (arXiv 2410.04596) [P].** 65 students were recruited. Three proactive variants were compared with a baseline chat assistant.

| Variant | Test cases passed vs baseline | p |
|---|---|---|
| Suggest and Preview | +12.1% ± 5.1% | 0.01 |
| Suggest | +18% ± 5.8% | 0.002 |
| Persistent Suggest (shorter wait, more suggestions) | +11.6% ± 5.0% | 0.02 |

- In Persistent Suggest, fewer than half of participants (47%) preferred having the proactive assistant, a significant difference from the other two variants.
- Participants called it "distracting" and "annoying".
- With more frequent suggestions, people expanded more of them (9.5 vs 6.4 per task) but copied fewer (2.1 vs 3.1).
- **Reading:** proactivity can help, and *frequency* is the knob that turns help into nuisance.
- **Note:** this cuts against the reflexive "never be proactive" view.

**Pu et al., "Assistance or Disruption?" (arXiv 2502.18658, v4 September 2025) [P].** N=18, within-subjects.
- Conditions: PromptOnly, CodeGhost (proactive agent) and Codellaborator (proactive agent with a presence indicator and threaded context).
- Proactive interventions cut the time to interpret each AI action:

| Condition | Mean interpretation time |
|---|---|
| PromptOnly | 34.5 s |
| CodeGhost | 19.8 s |
| Codellaborator | 18.7 s |

  (ANOVA F(2,856) = 41.1, p < 0.001.)
- Participants also reported different levels of disruption across conditions (Friedman χ² = 22.1, p < 0.001).
- Automatic responses sometimes "disrupted their flow of thinking". Presence cues and contextual scoping reduced this.
- The authors report trade-offs in control, ownership and code understanding.
- **Quality:** small and single-session, but it measures the right things.

**Flores-Saviaga et al. 2025 (arXiv 2503.16491) [A].** Visually impaired developers using AI coding assistants. See §10.

**Apple HIG [P].** Proactive features get "less tolerance for low-quality information", so "Be especially careful to avoid mistakes in proactive features."

### 7.3 Design reading

- **Proactivity is a dial with an expensive end.** Rate, timing and presence cues decide whether it helps.
- **Our natural breakpoints:**
  - Opening a page.
  - Finishing an import.
  - Leaving a cell.
  - Pressing Enter on a filter.
  - A pause after a block is completed.

  Continuous typing is not a breakpoint.
- **A small local model adds two costs that cloud studies do not measure:**
  - Latency: suggestions arriving after the user has moved on are pure interruption.
  - Device load: fans, battery and contention with the user's other work.

  Both argue for *fewer, later, batched* proactive surfaces.

---

## 8. Verification burden in data and spreadsheet tasks

**Baseline error rates [M].** Spreadsheets were error-prone before AI. Panko's audits and experiments report non-trivial cell error rates and errors in most large operational spreadsheets. I could not re-verify the figures this session. The direction is long established in the field.

**Analysts verifying AI analyses [A].** Gu, Shang, Althoff & Wang, "How Do Analysts Understand and Verify AI-Assisted Data Analyses?", CHI 2024 (arXiv 2309.10947).
- 22 analysts used a probe with natural-language explanations, code, visualisations and interactive tables.
- AI outputs "can be misaligned with the analyst's intent or be seemingly correct but lead to incorrect conclusions".
- Analysts verified through procedure-oriented checks (reading code or steps) and data-oriented checks (inspecting intermediate tables).
- Which they relied on depended on their programming background.

**Grounded utterances [A].** Liu, Sarkar, Negreanu & Zorn, "What It Wants Me To Say", CHI 2023 (arXiv 2304.06597).
- Spreadsheet end users' natural-language queries were turned into Python, run, and shown.
- The "grounded" condition translated the code back into "a systematic and predictable naturalistic utterance".
- In a think-aloud study (n=24), this improved users' understanding of what the system could do and of the language needed to use it.
- **Reading:** this is the direct precedent for our filter and formula features. The read-back should be *systematic and generated from the structure*, so the user learns the system's real vocabulary.

**LLM-assisted programming for spreadsheet users [A].** Sarkar, Gordon, Negreanu, Poelitz et al., "What is it like to program with artificial intelligence?" (arXiv 2208.06213). Draws on a study of non-expert end users using LLM tools for spreadsheet data tasks. It identifies open problems with users who cannot read the generated code.

**Metacognitive demands [A].** Tankelevitch et al., "The Metacognitive Demands and Opportunities of Generative AI", CHI 2024 (arXiv 2312.10893). Generative AI imposes heavy metacognitive monitoring and control demands on users. The authors propose explainability and customisability as ways to reduce those demands.

**Coding telemetry as the closest quantitative proxy for checking AI output [P]:**
- CUPS (Mozannar et al., arXiv 2210.14306; 21 programmers):
  - "Verifying suggestion" was the single largest state, at 22.4% of session time.
  - All AI-specific states together averaged 51.5%.
  - Waiting for suggestions was 4.2%.
  - "Deferring thought for later" (accepting now, planning to check later) appeared as a distinct state.
- METR [P]:
  - Developers accepted fewer than 44% of generations.
  - The majority reported making major changes to clean up AI code.
  - 9% of time went to reviewing and cleaning AI output.

**Vendor guidance on LLM cells [M].** I recall that Microsoft's own documentation for Excel's 2025 `COPILOT()` worksheet function advises against using it for numerical calculations, or for tasks needing accuracy or reproducibility, and recommends native formulas instead. **Verify before citing.** If accurate, it is notable that the largest spreadsheet vendor tells users not to let the LLM compute.

**Design reading:**
1. **Verification cost is set at design time.**
   - A formula with a back-translation and a preview of a few rows is cheap to check.
   - A model-filled value in an empty cell is as expensive to check as finding the value yourself, so people will not check it (Vasconcelos cost-benefit).
2. **Show data-oriented checks, not only procedure.**
   - Preview the formula's result on several real rows, including edge rows: blank, zero, negative, text in a number column.
   - Preview the filter's matched-row count and the first few matches, plus a couple of near-misses ("excluded: 3 rows with no due date").
3. **"Deferring thought for later" is the failure to design against.**
   - Insert as a formula, never as a pasted value, so the check can happen later.
   - Keep a lightweight local record that a formula or filter was AI-proposed until the user edits it. This is metadata, not a sparkle.

---

## 9. One Confirm, one Undo: what research says about approving a batch

No study I found tests "one Confirm for a multi-part, AI-generated workspace change" directly. The closest evidence:
- **Automation bias and complacency (§3).**
  - A single approval of many items invites a commission error on any wrong item.
  - The more often previews have been right, the less carefully the next one is read.
- **Cognitive forcing (Bucinca).** Forcing a look before approval works but is disliked. Proportionate friction is the compromise: more friction only where the model inferred something.
- **Dietvorst.** Users accept more when they can edit parts.
- **Apple HIG.** Confirm significant actions, never automate destructive ones, and offer Undo near the generated content.
- **Horvitz.** "Doing less" under uncertainty, and minimise the cost of poor guesses.

**Reading.**
- One Confirm is acceptable when all of the following hold:
  - The change set is *additive*: it creates, never deletes or overwrites.
  - Every item is listed with a count.
  - The items the model *inferred*, rather than copied from the request, are visually marked and listed first.
  - Items can be deselected.
  - Any numbers (budget amounts) appear only if the user typed them. Otherwise the cells are left empty with a visible prompt.
- One Undo must restore the exact prior state, as a unit, and survive navigation.

---

## 10. Accessibility of AI interfaces

**Flores-Saviaga et al. 2025 (arXiv 2503.16491) [A].** Visually impaired developers found AI coding assistants beneficial, but the assistants also made existing barriers worse:
- They "overwhelmed users with an excessive number of suggestions, leading developers who are visually impaired to express a desire for "AI timeouts"".
- They made context switching harder.

**Ghost text is a visual-only affordance.** Low-contrast grey text that is not part of the document is:
- Invisible to screen readers unless announced.
- Hard to read for low-vision users. The contrast ratio is low by design.
- Confusing for users with cognitive or attention differences, who must tell "what I wrote" from "what it wants me to write" by colour alone.

**WCAG 2.2 success criteria that bite [M]** (normative text not re-fetched this session):
- 1.4.3 Contrast (Minimum).
- 2.1.1 Keyboard, and 2.1.2 No Keyboard Trap. Tab hijacking interferes with focus navigation and with Tab's meaning in lists and tables.
- 2.2.1 Timing Adjustable. Suggestions that vanish on a timer.
- 2.4.11 Focus Not Obscured. Popovers over the caret.
- 3.2.2 On Input. No unexpected change of context when the user types.
- 4.1.3 Status Messages. Announce "suggestion available" politely, without moving focus.

**Unequal benefit.** Cognitive forcing helped high "need for cognition" users more (Bucinca), and Indian writers gained less efficiency from suggestions (Agarwal). Benefits are unevenly distributed, so evaluate with diverse users, not just the team.

**Design reading:**
- Every AI surface needs:
  - A keyboard path that does not reuse a key with an existing meaning.
  - A polite live-region announcement.
  - A text alternative: a list of pending suggestions that can be reviewed.
  - A global "quiet" setting (the "AI timeout").
- Suggestions must never be distinguishable by colour alone. Use a text label or pattern as well.

---

## 11. Productivity: the evidence is jagged, and self-reports cannot be trusted

| Study | Population and task | Result | Quality | Tag |
|---|---|---|---|---|
| METR, Becker et al. 2025 (arXiv 2507.09089) | 16 experienced open-source developers, 246 real issues in their own large repositories (average about 10 years old, more than 1.1M lines of code); Cursor Pro with Claude 3.5/3.7, February-June 2025 | **Took 19% longer with AI.** Developers forecast -24% and estimated -20% afterwards. Experts forecast 38-39% shorter. 5 of 21 candidate factors were judged likely contributors: over-optimism, familiarity, large repositories, low AI reliability (accepted fewer than 44% of generations), and implicit context. | RCT at the level of tasks; small N of developers; their own repositories; high ecological validity | [P] |
| METR follow-up (reported 24 February 2026) | 57 developers, more than 800 tasks | Reported point estimates of -18% (CI -38% to +9%) for returning developers and -4% (CI -15% to +9%) for new ones. METR reportedly called these unreliable because developers declined to do tasks without AI, which creates selection, and said it is redesigning. A survey of 349 workers reported a median self-assessed 3x speed-up. | Self-described as unreliable | [S, secondary only; metr.org unreachable] |
| Dell'Acqua et al., "Navigating the Jagged Technological Frontier", HBS WP 24-013 (September 2023); Organization Science 37(2):403-423 (DOI 10.1287/orsc.2025.21838) | 758 BCG consultants | Inside the frontier: 12.2% more tasks, 25.1% faster, higher quality (often quoted as more than 40%; one HBS summary says about 32%; unresolved). Outside the frontier: 19 percentage points less likely to be correct (about 84.5% without AI vs about 60-70% with). | Pre-registered field experiment | [S] |
| Noy & Zhang, Science 2023; 381:187-192 (DOI 10.1126/science.adh2586) | 453 professionals, mid-level writing tasks | Time -40%, graded quality +18%. Inequality between workers fell. The authors note graders may prefer ChatGPT-style prose. | Online RCT, short tasks | [S] |
| Brynjolfsson, Li & Raymond, QJE 2025; 140(2):889-942 (arXiv 2304.11771) | 5,172 customer-support agents | Resolutions per hour +14% (QJE) or +15% (arXiv v2). Novices +34%. The most experienced and skilled saw "small gains in speed and small declines in quality". | Staggered rollout, natural experiment | [A] for the arXiv abstract; [S] for the QJE figures |
| Humlum & Vestergaard, NBER w33777 (2025) | About 25,000 Danish workers in exposed occupations, linked to registers | Precise null effects on earnings and hours, ruling out effects above about 2%. Self-reported average time savings about 3%. | Large administrative data | [S] |
| Cui et al., Management Science (DOI 10.1287/mnsc.2025.00535) | 4,867 developers across 3 field experiments | +26.08% completed tasks (SE 10.3%). Juniors +27-39%; seniors +8-13%. | Field RCTs | [S] |
| Peng et al. 2023 (arXiv 2302.06590) | Recruited developers, one HTTP-server task | 55.8% faster | Lab, single task | [A] |
| Paradis et al. (arXiv 2410.12944) | 96 Google engineers, one enterprise task | About 21% faster, "although our confidence interval is large" | RCT | [A] |
| Ziegler et al. (arXiv 2205.06537) | Copilot users, survey plus telemetry | Acceptance rate predicts *perceived* productivity better than other usage measures | Observational | [A] |

**Reading.**
1. **Gains concentrate where the user is weak and the task is well inside the model's competence.** Our core users are experts in their own data and editing their own notes, which is METR's profile, not the support agents'.
2. **Self-reports are unreliable in both directions.** METR's developers believed in a 20% speed-up while being 19% slower. Ziegler shows acceptance rate drives the *feeling* of productivity. We cannot evaluate features by asking users whether they feel faster, and we must not use acceptance rate as the success metric.
3. **Optimising acceptance damages quality [A].** Mozannar et al., "When to Show a Suggestion?" (arXiv 2306.04930):
   - Their CDHF method could hide 25.3% of shown suggestions while guaranteeing that 94.7% of the hidden ones would have been rejected [P].
   - With latency no concern, it could hide 52.9% (91.3% guarantee).
   - Using acceptance as a reward signal led to suggestions "of reduced quality", which the authors call an "unexpected pitfall" [A].

   **Reading:** a learned "should I show this?" gate is a good idea. The objective must be outcome-based (the suggestion is kept and not later edited away), not acceptance.

---

## 12. Evidence that cuts against the popular narratives

**Against the hype:**
- METR's slowdown [P].
- The Danish null on earnings and hours [S].
- Dell'Acqua's 19-point accuracy drop outside the frontier [S].
- Experts' small quality declines in Brynjolfsson [A].
- The Anthropic skill-formation result [A]: no significant speed-up and lower learning.
- Lee et al.'s confidence finding [P].

**Against the reflexive anti-AI narrative:**
- **Proactive help can work.** Chen et al. measured +12-18% task success with well-timed suggestions [P]. Pu et al. measured faster interpretation with proactive agents [P].
- **Scaffolding can help writing quality.** Dhillon's paragraph-level scaffolding improved quality for people who do not write regularly [A]. Doshi & Hauser found individual creativity rose [A].
- **AI can reduce inequality.** Noy & Zhang [S]; Brynjolfsson's novices [A].
- **Harm is design-dependent.** Bastani's tutor arm and Anthropic's three engaged patterns avoided most of the learning harm [S]/[A].
- **The famous deskilling and "brain rot" results are weaker than their headlines.** Budzyń is confounded and possibly contradicted [S]. Kosmyna is an unreviewed preprint with a published methods critique [A].
- **Critical thinking is not abandoned; it is redistributed.** In Lee et al., critical thinking was enacted in about 60% of examples, shifted toward verification and stewardship [P].
- **Interruptions are not purely bad.** Mark et al. found interrupted people *faster* (but more stressed) [M].

**What survives both sides.** Benefit depends on design, user expertise and task fit. The decisive design variables recur across studies:
- How cheap verification is.
- When and how often unrequested output appears.
- Whether the user keeps doing the cognitive work.
- Whether the artefact, not the model's prose, carries the meaning.

---

## 13. What this file adds to the existing research (deltas only)

| ambient-ux.md principle | Research nuance added here |
|---|---|
| "Show the source" | Sources and reasons must be computed from data, never written by the model. Model-written rationales raise acceptance of wrong outputs (§4.1). |
| "Numbers come from engines" | Necessary but not sufficient. Engines compute the wrong intent perfectly. Add deterministic read-back, highlighting of inferred slots, and asking on known-ambiguous phrases (§3.4, §8). |
| "Conservative by default", tracking "undone within 60 s" | Do not optimise acceptance. Use a learned show/hide gate with an outcome-based objective. Accept that safer designs score worse on satisfaction (§4.2, §11). |
| "Interrupt only at breakpoints" | Frequency is the dominant knob (Chen: 47% preference in Persistent Suggest). Local-model latency turns late suggestions into interruptions. Add a rate cap and automatic quieting (§7). |
| "One accept, one undo" | One Confirm is acceptable only for additive, itemised, deselectable change sets with inferred items marked. It is an automation-bias trap otherwise (§9). |
| (absent) | Writing suggestions move opinions and homogenise text, and warnings do not help. Restrict ghost text to workspace facts (§6). |
| (absent) | Skill preservation: formulas stay formulas, with a read-back and an optional "explain the parts" (§5). |
| (absent) | Accessibility: screen-reader announcements, a non-Tab accept key, no colour-only signals, and AI timeouts (§10). |
| (absent) | Calibration gate before any confidence signal (§4.3). |

---

## 14. Rules for us

Each rule is concrete and testable. The evidence that motivates it is in brackets, and section numbers refer to this file.

1. **The model never puts a number, amount, date or identifier into user data unless that exact value appears in the user's request or in a cited source span.**
   - *Test:* an automated check on every proposal. Any literal that cannot be found verbatim in the request or in a cited span blocks the proposal.
   - *Evidence:* Apple HIG "Avoid using AI-generated content in situations where a possible hallucination could misinform" [P]; fluency taken as a proxy for accuracy (Passi 2024 [P]); Dell'Acqua accuracy drop outside the frontier [S].
2. **Nothing the model produces changes stored data until the user performs an explicit accept action.** Nothing is applied while typing.
   - *Test:* an end-to-end test confirms the document revision is unchanged after any AI proposal until accept is pressed.
   - *Evidence:* Apple "ask for confirmation before performing a significant action" [P]; Horvitz principles 6-7 [P].
3. **Every explanation, reason or read-back is generated by deterministic code from the structured result (filter tree, formula parse tree, ledger history). The model never writes it.**
   - *Test:* the read-back functions are pure functions of the abstract syntax tree, with unit tests. No model call exists on that path.
   - *Evidence:* Bansal 2021 [S]; Si 2023 [A]; Steyvers 2025 [A]; Passi & Vorvoreanu 2022 [P]; Liu 2023 grounded utterances [A].
4. **No model-written "because…" rationales anywhere in the product.**
   - *Test:* a style and lint check over AI surface strings. A UI review rejects any rationale field fed by model text.
   - *Evidence:* explanations increase acceptance of wrong answers (§4.1); Eiband placebic explanations [S, unverified].
5. **No confidence percentages or bars.** A binary "needs your check" marker is allowed only when the classifier driving it has measured precision of at least 0.9 and recall of at least 0.8 on a held-out set of real tasks. *(These thresholds are our proposal.)*
   - *Test:* a release gate requires the calibration report.
   - *Evidence:* Apple "not a good idea to convey confidence" [P]; Zhang 2020 [S]; Passi 2022, confidence can backfire [P].
6. **On a known-ambiguous input, the system asks with two or three concrete options instead of guessing or hedging.** Known-ambiguous inputs include relative dates, an unclear column reference, and a unit or currency.
   - *Test:* an evaluation set of at least 200 ambiguous queries. The system must offer a choice on at least 90%, and silently pick a wrong reading on at most 2%.
   - *Evidence:* Horvitz principles 2, 5 and 8 [P]; Kim 2024, the precise wording of uncertainty matters [A].
7. **Highlight only the slots the model inferred, not the ones the user stated.** Examples: "Due < 30 Nov" was inferred from "this month"; column B was chosen for "amount".
   - *Test:* every proposal has an `inferred[]` list. The UI renders exactly those items as marked, with a text label, not by colour only.
   - *Evidence:* Vasconcelos et al. 2023, edit-likelihood highlighting helped and generation probability did not [A]; Spatharioti [A]/[P via synthesis].
8. **Proactive (unrequested) surfaces appear only at named breakpoints:** page open, import finished, cell exit, block completed followed by at least 2 s of inactivity. They never appear during continuous typing.
   - *Test:* an instrumented end-to-end test types continuously for 60 s and asserts zero proactive surfaces.
   - *Evidence:* Iqbal & Bailey [M via Simkute P]; Simkute interruptions [P]; Pu 2025 [P].
9. **Rate cap and automatic quieting.** At most one unrequested suggestion surface is visible at a time. After 3 consecutive dismissals of one type, that type goes quiet for the rest of the session. Re-enabling is one click.
   - *Test:* unit test on the suggestion scheduler.
   - *Evidence:* Chen 2025, Persistent Suggest preferred by 47% and called "annoying" [P]; Flores-Saviaga "AI timeouts" [A]; Horvitz principle 12 [P].
10. **Proactive features must meet a higher offline precision bar than invoked features.** *(Proposed: at least 0.95 for proactive, at least 0.85 for invoked.)* If a proactive feature misses its bar on the evaluation set, it ships invoke-only.
    - *Test:* evaluation gate per feature.
    - *Evidence:* Apple "less tolerance for low-quality information" [P]; Horvitz threshold p* [P].
11. **Never use acceptance rate as a success metric or training reward.** Use kept-after-24-hours (not undone and not substantially edited), task completion and time-to-correct-result from lab studies.
    - *Test:* metric definitions in the evaluation harness. No training objective references acceptance alone.
    - *Evidence:* Mozannar CDHF "unexpected pitfall" [A]; Ziegler, acceptance drives perceived productivity [A].
12. **Evaluate features by behaviour, not by self-reported speed or satisfaction.** Every feature gets a timed, task-based comparison against a non-AI condition, with expert users working on their own kind of data, before it ships.
    - *Test:* a written study protocol and result per feature.
    - *Evidence:* METR, perceived -20% versus actual +19% [P]; Bucinca, the best designs were rated worst [A].
13. **Ghost text never completes claims, evaluations or opinions.** It may only insert:
    - Workspace entities: page titles, people, tags.
    - A date or time the user has started typing.
    - Pattern continuations: list numbering, a repeated structure.
    - *Test:* a completion classifier plus an allowlist of completion kinds. Any free-prose completion is blocked.
    - *Evidence:* Jakesch 2023 [A]; Williams-Ceci 2026, warnings did not help [S]; Arnold 2020 [S]; Padmakumar & He 2024 [A]; Agarwal 2025 [A].
14. **Ghost text is off by default.** It is enabled in Settings, can be turned off per document, and is never on in money, tax or journal pages.
    - *Test:* settings defaults test; a page-type guard.
    - *Evidence:* PAIR augment-don't-automate for enjoyed and accountable tasks [P]; Simkute, users switched suggestions off [P]; Draxler and Dhillon, ownership loss [A].
15. **The accept key for inline suggestions is never a key that already has a meaning in that context.** Tab must still indent list items, move between table cells and move focus.
    - *Test:* keyboard end-to-end test. With a suggestion visible, Tab in a list item indents it and the suggestion is discarded.
    - *Evidence:* WCAG 2.1.1/2.1.2 [M]; Flores-Saviaga [A].
16. **Every AI surface has a screen-reader path:**
    - A polite live-region announcement when a suggestion becomes available.
    - A keyboard-reachable list of pending suggestions.
    - No colour-only distinction.
    - *Test:* an axe-core and screen-reader script per surface.
    - *Evidence:* WCAG 4.1.3 and 1.4.3 [M]; Flores-Saviaga [A].
17. **Every AI feature has a non-AI path to the same result** (filter builder, formula editor, category picker, templates), and the whole app passes its end-to-end suite with AI disabled.
    - *Test:* a CI run with AI off.
    - *Evidence:* Apple "consider offering a non-AI fallback" [P].
18. **AI change sets are additive only.** No deletes. No overwriting non-empty user content unless the user's request explicitly named it, in which case each overwritten item is listed with its before and after values.
    - *Test:* the change-set schema has no delete operation. A validator rejects overwrites that the request did not name.
    - *Evidence:* Apple "Avoid automating destructive actions" [P].
19. **A multi-item change set shows:**
    - A count by kind ("3 pages, 1 sheet, 12 rows").
    - Every item, deselectable.
    - The inferred items listed first and marked.

    One Confirm applies the selected items.
    - *Test:* a UI snapshot test.
    - *Evidence:* automation bias, Parasuraman & Manzey [S]; Dietvorst 2018 [S]; Bucinca proportionate friction [A].
20. **One Undo reverts the whole applied change set to a byte-identical prior state.** It stays available after navigating away and for the rest of the session.
    - *Test:* snapshot comparison before and after apply-then-undo, across navigation.
    - *Evidence:* Apple Undo near generated content [P]; Horvitz principle 7 [P].
21. **Suggested field values must carry a source span from the same row or page that contains the value.** No span, no suggestion.
    - *Test:* a validator compares each suggested value against its span.
    - *Evidence:* Vasconcelos cost-benefit, unsourced values are as costly to check as to find [A]; Apple on hallucination [P].
22. **AI-proposed formulas are inserted as formulas, never as values.**
    - They show a plain-language read-back built from the parse tree.
    - They show a preview on at least 3 real rows, including one edge row (blank, zero or negative) where one exists.
    - An optional "explain the parts" view is available.
    - *Test:* an end-to-end test on the insert path; a preview-content test.
    - *Evidence:* Liu 2023 [A]; Gu 2024 data-oriented checks [A]; Bastani 2025 [S]; Anthropic 2026 [A]; Lee 2025 [P].
23. **No persona.** No name, avatar, chat bubbles, or "I" voice on data surfaces. Product copy says what happened ("Filter from your words"), not who did it.
    - *Test:* a copy lint over AI surface strings.
    - *Evidence:* PAIR on anthropomorphism and overtrust [P]; Lee, confidence in AI reduces critical thinking [P]. (Kim 2024 found first-person hedges work better than impersonal ones. We avoid hedging prose entirely by asking concrete questions instead, per rule 6.)
24. **AI origin is labelled in plain text ("Suggested") until accepted, and after acceptance the content is simply the user's.** There is no Sparkles iconography, per the 1.0 brief.
    - *Test:* a UI test checks the label is present on pending items and absent after accept.
    - *Evidence:* Apple "Clearly identify when and where you use AI" [P]; Draxler ownership [A]; Hohenstein, the social penalty for perceived AI use [A].
25. **Transaction categorisation uses deterministic rules and payee history first. The model only handles payees with no history.**
    - Model-suggested categories are reviewed in a batch at import, separately from rule-based ones.
    - "Accept all" never includes model-only guesses on tax-relevant categories.
    - *Test:* an import end-to-end test with mixed known and unknown payees.
    - *Evidence:* automation bias rises with reliability [S]; PAIR on stakes [P]; Horvitz "doing less" [P].
26. **Tell users what the AI cannot do, once, where they enable it.** For example: "It can't see the internet; it can't do maths — the spreadsheet does; it can misread what you mean, so check the preview."
    - *Test:* an enable-flow snapshot.
    - *Evidence:* Amershi G1/G2 [P]; Apple HIG "Limitations" section [P]; Parasuraman & Manzey, warnings alone are insufficient, which is why rules 3, 7 and 19 carry the real weight [S].
27. **No nagging to enable or download the model.** There is one entry in Settings, at most one dismissible mention in context per install, no badges and no first-run promotion.
    - *Test:* a UI audit; a counter of prompts per install.
    - *Evidence:* the owner's brief against pushing AI on users; PAIR "gradually" [P]; Apple proactive tolerance [P].
28. **Measure expert impact explicitly.** A feature ships only if expert users on familiar tasks are not slower with it on (95% CI upper bound of slowdown no more than 5%, our proposal) and ignoring it costs nothing.
    - *Test:* a study gate.
    - *Evidence:* METR [P]; Brynjolfsson experts [A]; Cui, seniors gain least [S].

---

## 15. The current sketch, judged

### 1. Grey ghost-text completions in the editor, accepted with Tab: **CHANGE**, close to drop as specified

As sketched, this is the element most contradicted by the evidence:
- **Opinion and voice drift**, and warnings do not mitigate it: Jakesch; Williams-Ceci.
- **Homogenisation and predictability:** Padmakumar & He; Agarwal; Arnold; Doshi & Hauser.
- **Little or no gain at sentence granularity**, and slower typing for fluent typists: Dhillon; Arnold; Quinn & Zhai [M].
- **Interruption of thought**, with users switching it off: Simkute; Bhat.
- **Accessibility harm:** Flores-Saviaga; contrast; screen-reader invisibility.
- **Tab conflicts** with indentation, table navigation and focus.
- **A local small model adds latency**, so late suggestions become interruptions.

**Change to:**
- Off by default.
- Workspace-grounded completions only: entities, links, dates being typed, list patterns.
- No free-prose sentence completion.
- A non-Tab accept key.
- Live-region announcements.
- A per-document off switch.
- Never on money, tax or journal pages.

If the owner wants free-prose completion at all, it should be an *invoked* action ("continue this list", "draft from these notes") with a visible proposal, not ambient ghost text.

### 2. Suggested values for empty database fields: **CHANGE**

The danger: proactive guesses of facts the model cannot know become stored "data" through one keystroke. That violates the never-wrong-data goal directly and is where automation bias bites (§3).

The research supports only *extraction* with a source:
- Filling "Due" from a date written in the row's page body, with the quoted span shown.
- Picking a tag from the column's existing closed set, with the matching words shown.

**Change to:**
- Invoked per column ("Fill from page content") or offered at a breakpoint, such as after an import.
- Never for money or number fields unless the value is verbatim in the source.
- A source span shown for each value.
- Batch review with per-row deselect.
- Pending values labelled "Suggested" until accepted.

### 3. Plain language in a database filter bar produces a real, editable filter: **KEEP**, with additions

This is the best-supported element:
- Verification is cheap relative to building the filter yourself (Vasconcelos).
- The output is a structured artefact users can inspect and edit.
- Liu et al.'s grounded read-back directly supports it and teaches users the system's real vocabulary.

**Add:**
- Render the result as the app's existing filter chips.
- A deterministic read-back sentence built from the filter tree.
- The matched-row count and a short list of excluded near-misses (for example, rows with an empty date).
- Highlight inferred slots.
- On ambiguous phrases ("last month", "soon", "big"), ask with options.
- Apply on Enter, not on each keystroke.

### 4. Described spreadsheet calculation produces a formula, previewed with the engine-computed result: **KEEP**, with changes

Engine-computed results remove arithmetic hallucination, but not wrong intent (§3.4).

**Add:**
- A read-back from the parse tree ("Sum of Amount where Category is Food, rows 2-240").
- Highlight the referenced ranges on the grid.
- Preview results on several real rows, including edge rows.
- Mark inferred references (which column was taken as "amount").
- Insert as a formula, never as a value.
- An optional "explain the parts" view, for skill preservation (Bastani; Anthropic; Lee).
- Any constant the model introduces must be visible and named, not buried in the formula.

### 5. Suggested categories for new transactions: **KEEP**, with changes

Good fit on the evidence:
- Low stakes for most categories.
- Cheap verification, because the user knows what they bought.
- High frequency.
- Learnable from corrections (Horvitz principle 12).

The risk is automation bias growing with accuracy, which matters most for tax-relevant categories.

**Change to:**
- Rules and payee history first, with the model only for unknown payees.
- A deterministic reason ("same as 12 earlier payments to …"), not a model rationale.
- Batch review at import, as a breakpoint, not per-transaction pop-ups.
- Model-only guesses are visually separate from rule-based ones.
- No bulk-accept of model guesses on tax-relevant categories.
- Corrections turn into editable rules the user can see (Dietvorst).

### 6. Bigger requests produce an in-place, previewed change set with one Confirm and one Undo: **CHANGE**

The shape is right: preview, confirm, undo. As specified, though, one Confirm over a multi-part generated workspace is an automation-bias trap.

**Change to:**
- Additive only.
- Itemised with counts.
- Inferred items marked and listed first.
- Per-item deselect.
- No invented numbers: budget cells stay empty unless the user gave the amounts, with formulas pre-built so the totals compute once filled.
- Undo is atomic and byte-exact.
- Scope "doing less": build structure and leave content to the user.

The headline example ("a project with a budget sheet and a task list") can be largely served by templates plus parameter filling. That is safer and faster on a small model, and a template-backed plan is easier to verify.

### 7. Everything runs locally and nothing leaves the device: **KEEP**

HCI research does not argue against this. It removes a whole class of trust problems; the trust and privacy angle covers the details. Two research-driven caveats:
- **Smaller model, more errors.** Local inference means a smaller model and therefore more errors, so rules 1-7 matter more, not less.
- **Latency and device load are interruption costs.** Batch work at breakpoints, cap rates, and do not run the model while the user is typing continuously.

Also keep a local, user-visible log of what the AI proposed and what was applied. This makes behaviour auditable without telemetry.

### 8. AI stays off until the user downloads the model (1-3 GB): **KEEP**, with conditions

This aligns with:
- Apple's non-AI fallback guidance.
- PAIR's "introduce gradually".
- The owner's stance against pushing AI on users.

**Conditions:**
- One entry point in Settings.
- At most one dismissible contextual mention per install. No badges and no first-run promotion.
- A clear statement of limits at enable time (rule 26).
- A global off switch and per-feature switches.
- The whole app is fully functional, with end-to-end tests passing, with AI off.
- Deleting the model frees the space and returns the app to exactly the non-AI state.

### Missing from the sketch, recommended

These are not new features. They are controls the evidence implies:
- A global off switch and per-feature switches.
- A quiet mode ("AI timeout").
- A local log of proposals and what was applied.
- A calibration and precision gate per feature (rules 5 and 10).
- An outcome-based show/hide gate for any proactive surface (rule 11).
- A lab-study gate per feature with expert users (rules 12 and 28).

---

## Sources

Grouped by verification tag. Dates are publication dates; access dates are this session (2026-12-15).

**[P] Primary text read:**
- Horvitz, E. (1999). Principles of mixed-initiative user interfaces. CHI '99, 159-166. DOI 10.1145/302979.303030. Microsoft Research hosted PDF.
- Amershi, S. et al. (2019). Guidelines for Human-AI Interaction. CHI 2019. DOI 10.1145/3290605.3300233. PDF via research.microsoft.com.
- Apple Human Interface Guidelines, "Generative AI": https://developer.apple.com/design/human-interface-guidelines/generative-ai (new 2025-06-09; updated 2026-06-08).
- Apple Human Interface Guidelines, "Machine learning": https://developer.apple.com/design/human-interface-guidelines/machine-learning
- Google PAIR, People + AI Guidebook: https://pair.withgoogle.com/guidebook/ (first edition 2019-05-08; updated 2021-05-18; current site carries generative-AI labelling).
- Simkute, A., Tankelevitch, L., Kewenig, V., Scott, A. E., Sellen, A., Rintel, S. (2024). Ironies of Generative AI. IJHCI, online 2024-10-15. DOI 10.1080/10447318.2024.2405782. Microsoft Research hosted PDF.
- Passi, S. & Vorvoreanu, M. (2022). Overreliance on AI: Literature review. MSR-TR-2022-12. Microsoft Research PDF.
- Passi, S., Dhanorkar, S. & Vorvoreanu, M. (2024-03-21). Appropriate reliance on GenAI: Research synthesis. https://www.microsoft.com/en-us/research/uploads/prodnew/2024/03/GenAI_AppropriateReliance_Published2024-3-21.pdf
- Lee, H.-P., Sarkar, A., Tankelevitch, L., Drosos, I., Rintel, S., Banks, R., Wilson, N. (2025). The Impact of Generative AI on Critical Thinking: Self-Reported Reductions in Cognitive Effort and Confidence Effects From a Survey of Knowledge Workers. CHI 2025. Microsoft Research hosted PDF.
- Chen, V. et al. (2025). Need Help? Designing Proactive AI Assistants for Programming. CHI 2025. arXiv 2410.04596.
- Pu, K. et al. (2025). Assistance or Disruption? arXiv 2502.18658 (v4, September 2025).
- Mozannar, H. et al. (2022). Reading Between the Lines: Modeling User Behavior and Costs in AI-Assisted Programming (CUPS). arXiv 2210.14306.
- Mozannar, H. et al. (2023). When to Show a Suggestion? (CDHF). arXiv 2306.04930. Numbers from the PDF; the "unexpected pitfall" quote from the abstract.
- Becker, J. et al. / METR (2025). Measuring the Impact of Early-2025 AI on Experienced Open-Source Developer Productivity. arXiv 2507.09089.

**[A] Abstract read (arXiv or Hugging Face API):**
- Bucinca, Malaya & Gajos (2021). To Trust or to Think. CSCW. arXiv 2102.09692.
- Vasconcelos et al. (2023). Explanations Can Reduce Overreliance on AI Systems During Decision-Making. CSCW. arXiv 2212.06823; DOI 10.1145/3579605.
- Vasconcelos, Bansal, Fourney & Liao. Generation Probabilities Are Not Enough. arXiv 2302.07248.
- Kim, S. S. Y. et al. (2024). "I'm Not Sure, But...". FAccT 2024. arXiv 2405.00623; DOI 10.1145/3630106.3658941.
- Steyvers, M. et al. The Calibration Gap between Model and Human Confidence in LLMs. Nature Machine Intelligence 2025; arXiv 2401.13835.
- Spatharioti, S. et al. Comparing Traditional and LLM-based Search for Consumer Choice. arXiv 2307.03744.
- Si, C. et al. (2023). LLMs Help Humans Verify Truthfulness, Except When They Are Convincingly Wrong. arXiv 2310.12558.
- Fok, R. & Weld, D. In Search of Verifiability. arXiv 2305.07722.
- Bansal, G. et al. (2021). Does the Whole Exceed its Parts? CHI 2021. arXiv 2006.14779.
- Zhang, Y., Liao, Q. V., Bellamy, R. (2020). Effect of Confidence and Explanation on Accuracy and Trust Calibration. FAT* 2020. arXiv 2001.02114.
- Shneiderman, B. (2020). Human-Centered Artificial Intelligence: Reliable, Safe & Trustworthy. arXiv 2002.04087.
- Yildirim, N. et al. (2023). Investigating How Practitioners Use Human-AI Guidelines. CHI 2023. arXiv 2301.12243.
- Kosmyna, N. et al. (2025-06-10). Your Brain on ChatGPT. arXiv 2506.08872 (preprint).
- Stanković, M. et al. (2025-12-29). Comment on: Your Brain on ChatGPT. arXiv 2601.00856.
- Anthropic (2026-01-28). How AI Impacts Skill Formation. arXiv 2601.20245.
- Jakesch, M. et al. (2023). Co-Writing with Opinionated Language Models Affects Users' Views. CHI 2023. arXiv 2302.00560.
- Padmakumar, V. & He, H. (2024). Does Writing with Language Models Reduce Content Diversity? ICLR 2024. arXiv 2309.05196.
- Doshi, A. R. & Hauser, O. P. (2024). Generative AI enhances individual creativity but reduces the collective diversity of novel content. Science Advances 10(28):eadn5290. arXiv 2312.00506.
- Agarwal, D., Naaman, M., Vashistha, A. (2025). AI Suggestions Homogenize Writing Toward Western Styles. CHI 2025. arXiv 2409.11360.
- Bhat, A. et al. (2023). Interacting with next-phrase suggestions. IUI 2023. arXiv 2208.00636.
- Dhillon, P. S. et al. (2024). Shaping Human-AI Collaboration. arXiv 2402.11723.
- Draxler, F. et al. The AI Ghostwriter Effect. arXiv 2303.03283.
- Hohenstein, J. et al. (2023). Artificial intelligence in communication impacts language and social relationships. Scientific Reports. arXiv 2102.05756.
- Gu, K. et al. (2024). How Do Analysts Understand and Verify AI-Assisted Data Analyses? CHI 2024. arXiv 2309.10947.
- Liu, M. X., Sarkar, A., Negreanu, C., Zorn, B. (2023). "What It Wants Me To Say". CHI 2023. arXiv 2304.06597.
- Sarkar, A. et al. (2022). What is it like to program with artificial intelligence? arXiv 2208.06213.
- Tankelevitch, L. et al. (2024). The Metacognitive Demands and Opportunities of Generative AI. CHI 2024. arXiv 2312.10893.
- Flores-Saviaga, C. et al. (2025). The Impact of Generative AI Coding Assistants on Developers Who Are Visually Impaired. arXiv 2503.16491.
- Barke, S., James, M. B., Polikarpova, N. (2022). Grounded Copilot. arXiv 2206.15000.
- Ziegler, A. et al. (2022). Productivity Assessment of Neural Code Completion. arXiv 2205.06537.
- Peng, S. et al. (2023). The Impact of AI on Developer Productivity. arXiv 2302.06590.
- Paradis, E. et al. (2024). How much does AI impact development speed? arXiv 2410.12944.
- Brynjolfsson, E., Li, D., Raymond, L. Generative AI at Work. arXiv 2304.11771 (QJE 2025, 140(2):889-942).
- Weisz, J. et al. (2024). Design Principles for Generative AI Applications. arXiv 2401.14484.
- Sarkar, A. (2024). AI Should Challenge, Not Obey. arXiv 2411.02263.

**[S] Search summaries or secondary reporting only:**
- Parasuraman, R. & Manzey, D. (2010). Human Factors 52(3):381-410. DOI 10.1177/0018720810376055.
- Li, T., Vorvoreanu, M., DeBellis, D., Amershi, S. Assessing Human-AI Interaction Early through Factorial Surveys. ACM TOCHI. DOI 10.1145/3511605.
- Dietvorst, Simmons & Massey (2018). Management Science 64(3):1155-1170.
- Budzyń, K. et al. (2025). Lancet Gastroenterology & Hepatology 10(10):896-903.
- Norwegian prospective endoscopy study, 2026 (reportedly Pedersen et al., *Endoscopy*): **unverified**.
- Bastani, H. et al. (2025). PNAS 122(26):e2422633122.
- Williams-Ceci, S., Jakesch, M., Naaman, M. et al. (2026-03-11). Science Advances (via Cornell news).
- Arnold, K. C., Chauncey, K., Gajos, K. Z. (2020). Predictive text encourages predictable writing. IUI 2020.
- Dell'Acqua, F. et al. (2023/2026). HBS WP 24-013; Organization Science 37(2):403-423. DOI 10.1287/orsc.2025.21838.
- Noy, S. & Zhang, W. (2023). Science 381:187-192. DOI 10.1126/science.adh2586.
- Humlum, A. & Vestergaard, E. (2025). NBER w33777.
- Cui, Z. K. et al. Management Science. DOI 10.1287/mnsc.2025.00535.
- METR follow-up, February 2026 (secondary reporting only).
- Eiband, M. et al. (2019). CHI EA. DOI 10.1145/3290607.3312787: **results unverified**.

**[M] Not verified this session:**
- Bainbridge (1983), Automatica 19(6):775-779.
- Mark, Gudith & Klocke (2008), CHI.
- Iqbal & Horvitz (2007), CHI.
- Iqbal & Bailey (2008).
- Quinn & Zhai (2016), CHI.
- Dratsch et al. (2023), Radiology.
- Panko spreadsheet error research.
- Microsoft Excel `COPILOT()` function guidance (2025).
- WCAG 2.2 success criteria.
- Apple's January 2025 pause of notification summaries for news apps (covered by the backlash-cases angle).

---

## Notes for the orchestrator (not memory writes)

- **Apple HIG.** The "Generative AI" page is dated 2025-06-09, with a change-log entry dated 2026-06-08. developer.apple.com's JSON endpoints are reachable for the HIG.
- **PAIR.** The guidebook site is now the "third edition", with generative-AI labels.
- **Network.** Reachable this session: microsoft.com research PDFs, developer.apple.com, huggingface.co paper API, export.arxiv.org and arxiv.org PDFs (arxiv.org only on retry), and pair.withgoogle.com. Refused: metr.org, dl.acm.org, nngroup.com, crossref, semanticscholar, openalex, science.org, mitsloan.mit.edu and erichorvitz.com.
- **Search budget.** The WebSearch budget is shared across all agents (200 per turn) and ran out during this angle.

---

## Fact-check

Written 2026-12-15 by a separate, skeptical reviewer. This section is append-only: nothing above it was changed.

### How this check was done, and its limits

- **[P] claims.** Rechecked against the full texts the critic saved in `work-hci-research/`: the METR, Lee, Chen, Pu, CUPS and CDHF texts; Apple HIG JSON; the PAIR bundle; Horvitz; Amershi; Simkute; Passi 2022 and 2024.
- **[A] claims.** Rechecked against arXiv API abstracts: the saved `arx1.xml` and `arx2.xml`, plus a new fetch in `work-hci-research/fc/arx3.xml`.
- **Full texts fetched this session** through export.arxiv.org:
  - Jakesch et al. 2023 (PDF)
  - Agarwal et al. 2025 (HTML v3)
  - Shen & Tamkin / Anthropic 2026 (HTML v3)
- **Limits that matter for reading the verdicts:**
  - The WebSearch budget shared by all agents was already used up when this check began, so I ran no new searches.
  - The proxy refused arxiv.org (abstract pages), www.ebi.ac.uk (Europe PMC) and support.microsoft.com.
  - As a result, **no [S] item could be upgraded**. Each [S] item below is marked unverifiable rather than confirmed from memory.
  - Where a claim is confirmed, the confirmation comes from a document read this session.

### Verdicts on the claims the rules depend on most

| # | Claim as stated in the file | Verdict | What the source says / correction |
|---|---|---|---|
| 1 | METR 2025: developers forecast −24%, believed −20% afterwards, measured +19% time; experts forecast 38-39% shorter; acceptance under 44%; 9% of time reviewing AI output; 16 developers, 246 tasks | **Confirmed** | Every number matches arXiv 2507.09089 (Cursor Pro with Claude 3.5/3.7 Sonnet, February-June 2025): "developers estimate that allowing AI reduced completion time by 20%", "increases completion time by 19%", economics experts 39% and ML experts 38%, "Developers accept <44% of AI generations", "9% of time spent reviewing/cleaning AI outputs". Context the file omits: 136 issues were AI-allowed and 110 AI-disallowed. The authors also say several slowdown factors "are specific to the" setting (mature repositories the developers know well). |
| 2 | Lee et al. CHI 2025: 319 workers, 936 examples; β = −0.69 (confidence in AI), +0.26 (self-confidence), +0.31 (confidence in evaluation); critical thinking enacted in about 60% | **Confirmed** | The table gives −0.69*** (p < 0.001), 0.26* (p = 0.026) and 0.31* (p = 0.046), with 555/936 (59.29%). The abstract sentence "higher confidence in GenAI is associated with less critical thinking" is exact. Self-report and cross-sectional, as the file says. |
| 3 | Chen et al. CHI 2025: +12.1%, +18% and +11.6% test cases passed; 47% preferred Persistent Suggest; 9.5 vs 6.4 expanded; 2.1 vs 3.1 copied | **Confirmed, with context missing** | All numbers are exact. The 3.1 vs 2.1 comparison is Suggest against Persistent Suggest. **Missing context:** 90% (Suggest) and 80% (Suggest and Preview) preferred the proactive assistant, and the sample was 65 *students*. This is evidence that infrequent proactivity is welcomed by novices. It is not evidence about experts, who are the population the file says to judge the sketch against. |
| 4 | Pu et al. 2025: interpretation time 34.5 s vs 19.8 s vs 18.7 s; F(2,856) = 41.1; χ² = 22.1 | **Confirmed** | Exact in arXiv 2502.18658 v4. N = 18, within-subjects. |
| 5 | CUPS: "verifying suggestion" 22.4% of session time, AI-specific states 51.5%, waiting 4.2% | **Confirmed** | Exact in arXiv 2210.14306. N = 21. |
| 6 | CDHF: hide 25.3% of suggestions with 94.7% guarantee, or 52.9% with 91.3%; acceptance used as reward leads to "reduced quality", an "unexpected pitfall" | **Confirmed, with caveat** | Exact in arXiv 2306.04930. **Caveat:** this is a *retrospective* evaluation on logs from 535 programmers, not a live deployment. The "reduced quality" finding is a simulation result, so it supports "do not train on acceptance" less strongly than the file implies. |
| 7 | Apple HIG quotes: "consider offering a non-AI fallback", "Avoid automating destructive actions", "less tolerance for low-quality information", "it's not a good idea to convey confidence", and others; Generative AI page dated 2025-06-09, updated 2026-06-08 | **Confirmed** | All quotes appear verbatim in the saved JSON and text. The source uses a curly apostrophe ("it’s"). Both dates are present. |
| 8 | PAIR quotes: "Consider user trust and the stakes…", "Be more proactive with automation when failure tolerance is higher", "they don't often see it as a chore", "overtrust from the user"; now the third edition | **Confirmed** | All are present in `pair-main.js`, including "third edition". |
| 9 | Horvitz 1999, principle 8 quote ("doing less" but doing it correctly…) | **Confirmed** | Verbatim, including the original's "provide user's". |
| 10 | Amershi 2019: 785 instances (313 applications, 277 violations, 89 neutral, 106 does-not-apply); G11 "had one of the highest number of violations" | **Confirmed** | Exact. |
| 11 | Simkute et al. 2024: Copilot users called suggestions "interrupting their thoughts", "intrusive" and "messing up thought process", and some switched them off | **Corrected (attribution)** | The quotes are real, but Simkute is *citing other studies*, not reporting its own data. "Interrupting their thoughts" and switching off come from Sarkar et al. 2022. "Intrusive" and "messing up thought process" come from Prather et al. 2023. Disabling the tool entirely comes from Barke et al. 2023. Cite the primary studies, or write "as summarised by Simkute et al.". |
| 12 | Passi, Dhanorkar & Vorvoreanu 2024: "these strategies can backfire"; users treat "fluency, length, and speed" as "proxies" for accuracy | **Confirmed** | Exact in the saved synthesis. |
| 13 | Highlighting by generation probability gives no benefit (used as evidence for rule 7, and Spatharioti is cited in support) | **Corrected: the evidence is mixed** | Vasconcelos et al. (arXiv 2302.07248, 30 programmers) found it "does not provide any benefit". **But** Spatharioti et al. (arXiv 2307.03744, consumer product search) found "confidence-based highlighting substantially increases the rate at which users spot incorrect information". The 2024 Microsoft synthesis says such highlighting "helped more than double users' accuracy", then notes the conflicting code result. Spatharioti therefore supports confidence-based highlighting, the opposite of what it is cited for in rule 7. Rule 7 itself (highlight inferred slots) may still be right, but no study tests inferred-slot highlighting directly. |
| 14 | Jakesch et al. CHI 2023: N = 1,506; the opinionated assistant shifted written opinions and later attitudes; most participants did not notice the bias | **Confirmed** | From the full PDF: when the model agreed with the participant, "only 10% noticed that its suggestions were imbalanced". When it disagreed, 30% noticed. "The majority of participants were not aware of the model's effect on their writing." The attitude survey was taken after the writing task in the same session (short-term), and the model was deliberately opinionated. |
| 15 | Williams-Ceci et al., Science Advances, 11 March 2026: biased autocomplete shifted attitudes in more than 2,500 people, and warnings before or after writing did not reduce the shift | **Unverifiable this session** | I could not reach science.org or any search. **Rule 13 depends on this claim for "warnings do not help."** Jakesch (verified) shows that users do not notice the bias, but it did not test warnings. Do not cite "warnings do not help" as established until the paper is read. |
| 16 | Agarwal et al. CHI 2025: Indian participants accepted 25% of suggestions vs 19% for Americans; homogenisation toward Western styles; smaller efficiency gains for Indian participants | **Confirmed** | From the full HTML: "Indian participants accepted 25% (SD=19) … American participants accepted 19% (SD=19)", Mann-Whitney U = 10748.0, p < 0.001. The abstract states "greater efficiency gains for Americans". **Unmentioned and important:** the study interface was grey suggestions next to the text, accepted "by pressing the TAB key". This is the closest experimental analogue to the sketch's ghost text. |
| 17 | Dhillon et al. 2024: next-sentence suggestions gave no gain; next-paragraph improved quality and productivity, mostly for non-regular writers; ownership fell moderately | **Confirmed** | Abstract: "low scaffolding did not significantly improve writing quality or productivity". High scaffolding helped "especially … non-regular writers and less tech-savvy users", with "a moderate decrease in text ownership". |
| 18 | Anthropic 2026 skill formation: quiz about 50% with AI vs about 67% without; d = 0.738, p = 0.01; "17% lower"; N = 52; largest gap in debugging | **Corrected** | arXiv 2601.20245 is now **v3 (23 November 2026), with the comment "Corrected numerical issues"**. v3 reports "a reduction in the evaluation score by 15.4% or two grade points (Cohen's d = 0.738, p = 0.010)", which is "a 4.15 point difference" on "a 27-point quiz". Use **15.4%**, not 17%, and drop the 50%/67% figures unless they are re-read from v3. Other details from v3: n = 52 (26 per arm), recruited through a crowd-worker platform, more than one year of Python experience. The AI assistant was **GPT-4o**. Authors: Judy Hanwen Shen and Alex Tamkin (Anthropic Fellows Program). "Three of six patterns preserve learning" and "no significant speed-up" are confirmed. |
| 19 | Kosmyna et al. 2025, "Your Brain on ChatGPT": 54 participants, 18 in session 4; unreviewed preprint; Stanković et al. critique (arXiv 2601.00856) | **Confirmed** | arXiv metadata shows v2 updated 2025-12-31, with no journal reference as of 2026-12-15 (a peer-reviewed version elsewhere cannot be ruled out). The critique's five listed concerns match the file. |
| 20 | Bucinca et al. CSCW 2021, N = 199: "people assigned the least favorable subjective ratings to the designs that reduced the overreliance the most" | **Confirmed** | Exact in the abstract. |
| 21 | Vasconcelos et al. CSCW 2023: 5 studies, N = 731; explanations reduce over-reliance when they lower the cost of verifying | **Confirmed** | The abstract matches. |
| 22 | Kim et al. FAccT 2024: N = 404, pre-registered; first-person uncertainty reduced over-reliance "but not fully eliminated"; general hedges weaker and not significant | **Confirmed** | Exact in the abstract. |
| 23 | Brynjolfsson, Li & Raymond: +14-15% resolutions per hour; experts saw "small gains in speed and small declines in quality" | **Confirmed (arXiv)** | The arXiv v2 abstract says 15% and contains the expert quote. The QJE figure of 14% could not be checked. |
| 24 | Brynjolfsson novices +34% | **Unverifiable** | The figure is not in the arXiv abstract, and the QJE text was not reachable. |
| 25 | Ziegler et al. 2022: acceptance rate drives perceived productivity | **Confirmed, and it cuts against rule 11 as well** | Abstract: acceptance rate, "rather than more specific metrics regarding the persistence of completions in the code over time", drives perception. So a persistence metric like "kept after 24 hours" tracked perception *less* well in that study. Neither metric was validated against measured productivity. |
| 26 | Bastani et al. PNAS 2025: +48% on practice, −17% on the exam for GPT Base; the tutor arm mitigated the harm | **Unverifiable this session** | I could not reach PNAS, Europe PMC or any search. The direction is widely reported, but the numbers were not rechecked. |
| 27 | Budzyń et al. 2025: adenoma detection 28.4% → 22.4%; Norwegian prospective null in 2026 | **Unverifiable** | Neither the journal nor the follow-up could be reached. The file already flags the Norwegian study. |
| 28 | Parasuraman & Manzey 2010: automation bias is not prevented by training or instructions, and complacency grows with reliability | **Unverifiable (primary)** | Europe PMC was refused. Partial support from the verified Passi & Vorvoreanu 2022: "Over time users get complacent about AI systems" and "Easy tasks lead to complacency". The "grows with reliability" wording is not checked against the review itself. |
| 29 | Humlum & Vestergaard (NBER w33777): rules out earnings and hours effects above about 2%; self-reported time savings about 3% | **Unverifiable; check the bound** | The paper could not be reached. The reviewer's (unverified) recollection is that the working paper states a *tighter* bound, so check the 2% figure against the paper before quoting it. |
| 30 | Dell'Acqua et al., Organization Science 37(2):403-423; 25.1% faster and 12.2% more tasks inside the frontier; 19 points less likely to be correct outside it | **Unverifiable** | Not reachable. The file itself notes the 40% vs 32% quality discrepancy. |
| 31 | METR follow-up of 24 February 2026 (57 developers; estimates called unreliable) | **Unverifiable** | metr.org was refused, and I could not search. |
| 32 | Microsoft's Excel `COPILOT()` documentation advises against numerical, accuracy-critical or reproducible uses | **Unverifiable** | support.microsoft.com was refused. Do not cite until checked (the file already tags it [M]). |
| 33 | Flores-Saviaga et al. 2025: suggestions "overwhelmed" visually impaired developers, who asked for "AI timeouts" | **Confirmed** | Exact in the abstract of arXiv 2503.16491. |

**Overall reliability.**
- Every [P] number and quote I could test was accurate, including effect sizes, test statistics and page-level quotes.
- **Material corrections (three):**
  - The Anthropic figures are superseded by v3 (#18).
  - Spatharioti contradicts, rather than supports, the "generation probability does not help" premise (#13).
  - The Simkute quotes are secondary citations (#11).
- **The weakest load-bearing link** is "warnings do not stop opinion shift" (#15). It rests on one unread 2026 paper, yet it is the main reason rules 13 and 14 go beyond disclosure.

### Rules that are weakly supported or would not survive real users

1. **Rule 1 (no literal value unless verbatim) is too blunt as written.**
   - It would block deterministic resolution of relative dates ("due next Friday" → 2026-12-18), unit conversions and computed defaults, none of which appear verbatim in the request.
   - Fix: allow values produced by deterministic resolvers (date parser, formula engine) and show them in the read-back. Forbid only literals that the *model* produced.
2. **Rule 6 (ask on at least 90% of ambiguous queries; silently wrong at most 2%) cannot rest on the model.**
   - Even large LLMs are poor at detecting ambiguity. CLAMBER (ACL 2024) reports "limited practical utility of current LLMs in identifying and clarifying ambiguous user queries". AMBROSIA (NeurIPS 2024) finds "even the most advanced models struggle to identify and interpret ambiguity". A 1-2B model will do worse.
   - Asking every time someone types "last month" would itself be the frequency problem that Chen et al. measured.
   - Fix: detect ambiguity with a deterministic lexicon. Where a convention exists, apply a documented default shown as an editable chip in the read-back (for example "Last month = 1-30 Nov"). Ask only where no convention exists.
3. **Rule 7's evidence is mixed** (see #13). The rule may be right, but the file should say it is an inference, not a tested finding.
4. **Rule 8 conflicts with rules 13 and 14.**
   - The completions the file allows (page titles after `[[`, people, dates being typed) appear *during* continuous typing, so the 60-second test as written would fail them.
   - Fix: define trigger-character completions (`[[`, `@`, a recognised date prefix) as *invoked*, not proactive.
5. **Rules 13 and 14 amount to dropping AI ghost text without saying so.**
   - Every completion kind they allow (titles, people, tags, dates being typed, list numbering) is deterministic autocomplete that needs no language model.
   - The honest verdict is: drop AI ghost text, and ship deterministic autocomplete as an ordinary non-AI feature. That feature should not be off by default, labelled "Suggested", or gated behind the model download.
   - Rule 14's "off by default" then applies only to any future model-backed prose completion.
6. **Rule 15 (never a key with an existing meaning, read in the sketch verdict as "a non-Tab accept key") would not survive real users.**
   - Tab-to-accept is the dominant convention: Gmail Smart Compose, code assistants, and the Agarwal study interface itself.
   - The defensible part is narrower: Tab keeps its meaning where it has one (list indent, table cell move), and the suggestion is discarded there.
   - The WCAG 2.1.1/2.1.2 citation is [M], and a text editor that already captures Tab for indentation is not obviously a keyboard trap.
7. **Rules 12 and 28 (ship only if the 95% CI upper bound of expert slowdown is at most 5%) are not feasible as per-feature ship gates.**
   - METR needed 16 developers and 246 tasks to estimate one effect, and still reports a wide interval (exact bounds not rechecked here).
   - Showing non-inferiority within 5% would need hundreds of paired tasks per feature.
   - Keep it as an aspiration. Use a smaller, pre-registered non-inferiority study with a stated wider margin, plus structured dogfooding.
8. **Rule 11's replacement metric (kept after 24 hours) is unvalidated** (see #25). In a local-first app without telemetry it can only be collected through opt-in local export. State this as a lab-study metric, not a product metric.
9. **Rules 5 and 10 (precision and recall thresholds) are arbitrary.**
   - They are labelled as proposals, which is good.
   - Horvitz's p* depends on the cost of each error type, so a single precision number per feature without a cost model is weakly grounded.
10. **Rule 23 (no "I" voice) is a product choice, not an evidence-based rule.**
    - The only experiment cited (Kim 2024) favours first-person uncertainty.
    - PAIR's anthropomorphism warning is guidance without effect sizes.
    - Keep the rule, but label it a choice and test the concrete-question alternative.
11. **Rule 21 (source span or no suggestion) conflicts with the sketch verdict.** The verdict allows picking from a column's closed option set, where no verbatim span may exist. Reconcile the two: allow closed-set picks with the matched words shown.
12. **Rule 19 (itemised, deselectable change set)** is a reasonable design, but no evidence shows that itemisation prevents rubber-stamping. See missed item M6 on habituation.
13. **Rule 13's "warnings don't help" premise is unverified** (see #15).

### Important evidence the critic missed

| ID | Item | Importance | Why it matters |
|---|---|---|---|
| M1 | **LLMs fail to recognise ambiguity.** CLAMBER (Zhang et al., ACL 2024, arXiv 2405.12063, about 12K items); AMBROSIA (NeurIPS 2024 D&B, arXiv 2406.19073) | **Major** | The ask-don't-guess strategy (rule 6, filter and formula features) cannot rely on a small model noticing ambiguity. It needs deterministic detection and conventional defaults. |
| M2 | **Small specialised models can beat large ones on spreadsheet formulas.** FLAME (Microsoft, AAAI 2024, arXiv 2301.13779): 60M parameters "can outperform much larger models, such as the Davinci (175B) and Cushman (12B) variants of Codex … in 10 of 14 evaluation settings" (repair and completion), using a formula-specific tokenizer. Counterweight: SpreadsheetBench (NeurIPS 2024, arXiv 2406.14991; 912 real forum questions) shows "a substantial gap between the state-of-the-art (SOTA) models and human performance". Dataset: NL2Formula (EACL 2024, arXiv 2402.14853; 70,799 NL-formula pairs over 21,670 tables). | **Major** | Directly relevant to the owner's tiny-model goal. Single-formula synthesis with a preview is feasible at small scale with task-specific training. Multi-step spreadsheet manipulation is not reliable even for frontier models, which supports keeping the change-set scope small. |
| M3 | **On-device inline completion has shipped at scale.** JetBrains Full Line Code Completion (ICSE 2025, arXiv 2405.08704): works "fully locally", "bundled into all JetBrains IDEs where it is now used by millions of users", and "suggests only syntactically correct code". | **Major** | A counterexample to the file's untested claim that local-model latency turns inline suggestions into interruptions. Its "only syntactically correct" constraint parallels "only checkable completions". Latency should be measured, not assumed. |
| M4 | **Suggestions help some groups more.** Buschek et al. CHI 2021 (arXiv 2101.09157, N = 156): "non-native speakers benefit more from more suggestions". Dhillon 2024: scaffolding helps "non-regular writers and less tech-savvy users". Word prediction is established assistive technology for motor and language impairments (reviewer's knowledge, [M]). | **Major** | The file frames inline suggestions mainly as an accessibility harm. The evidence is two-sided, which argues for opt-in, user-controlled suggestions rather than treating them as near-banned. It also strengthens the equity point in §10. |
| M5 | **Gajos & Mamykina, IUI 2022** (arXiv 2202.05402): a recommendation plus explanation, shown before *or after* the user's own choice, improved decisions "but no learning". An explanation *without* a recommendation gave "both more accurate decisions and learning gains". | **Major** | The strongest direct evidence for the file's skill-preservation aim, and it implies a stronger design than read-backs. For formulas, an "explain the parts" mode where the user completes the step would preserve skill better than a finished formula plus explanation. |
| M6 | **Habituation to confirmation dialogs.** Security-warning research (for example Anderson, Vance, Kirwan et al., CHI 2015/2016, "polymorphic warnings"; Bravo-Lillo et al., SOUPS 2013), from the reviewer's knowledge, **not verified this session**. | **Major** | Repeated, same-looking Confirm steps get rubber-stamped whatever their content. That bears directly on "one Confirm" and on rule 19. Varying the presentation of inferred items, and requiring an interaction with them, should be tested. |
| M7 | **Gmail Smart Compose** (Chen et al., KDD 2019, arXiv 1906.00080): real-time, served-at-scale ghost text with Tab to accept. | Minor | Establishes the convention that rule 15 fights. It is also a deployed precedent for high-precision, short completions. |
| M8 | Agarwal et al.'s interface *was* grey ghost text accepted with Tab (see #16). | Minor | The study is cited in the file, but this detail makes it the most on-point evidence for the sketch's ghost text and should be stated. |
| M9 | The Chen et al. 2025 sample was students (see #3); the Anthropic v3 assistant was GPT-4o (see #18). | Minor | The proactivity benefit is a novice result. The skill-formation study's "against the vendor's interest" framing needs softening: it was run by Anthropic Fellows using a competitor's model, though its result still cuts against AI assistance generally. |

### Net effect on the file's sketch verdicts

- **Unchanged:**
  - Keep: filter, formula preview, local-only, off-until-download.
  - Tighten: categories.
  - Change: change set, field values.
- **Ghost text.** The evidence supports *dropping AI ghost text* and shipping deterministic autocomplete as a normal feature (rule 5 above), rather than "change, close to drop". If model-backed prose completion is ever reconsidered:
  - Offer it as an opt-in for users who want it (M4).
  - Keep Tab where Tab has no other meaning (rule 6 above).
  - Measure local latency (M3).
- **Filter and formula.** These need deterministic ambiguity handling with conventional defaults (M1, rule 2 above). For formulas, consider a task-specific small model or tokenizer (M2) and a user-completes-the-step learning mode (M5).

### Sources added by this check (accessed 2026-12-15)

- Shen, J. H. & Tamkin, A. (2026). How AI Impacts Skill Formation. arXiv 2601.20245 **v3, 23 November 2026** ("Corrected numerical issues"). Full HTML via export.arxiv.org.
- Jakesch, M. et al. (2023). Co-Writing with Opinionated Language Models Affects Users' Views. CHI 2023. arXiv 2302.00560 (full PDF, §4.4 and Figs. 9-10).
- Agarwal, D., Naaman, M., Vashistha, A. (2025). AI Suggestions Homogenize Writing Toward Western Styles… CHI 2025. arXiv 2409.11360 v3 (full HTML, §3.3.1 and acceptance-rate results).
- Spatharioti, S. et al. (2023). Comparing Traditional and LLM-based Search for Consumer Choice. arXiv 2307.03744 (abstract).
- Zhang, T. et al. (2024). CLAMBER. ACL 2024. arXiv 2405.12063 (abstract; author names from reviewer's knowledge).
- Saparina, I. & Lapata, M. (2024). AMBROSIA. NeurIPS 2024 Datasets & Benchmarks. arXiv 2406.19073 (abstract; author names from reviewer's knowledge).
- Joshi, H. et al. (2024). FLAME: A small language model for spreadsheet formulas. AAAI 2024. arXiv 2301.13779 (abstract; author names from reviewer's knowledge).
- Ma, Z. et al. (2024). SpreadsheetBench. NeurIPS 2024. arXiv 2406.14991 (abstract; author names from reviewer's knowledge).
- Zhao, W. et al. (2024). NL2Formula. EACL 2024. arXiv 2402.14853 (abstract; author names from reviewer's knowledge).
- Semenkin, A. et al. (2025). Full Line Code Completion: Bringing AI to Desktop. ICSE 2025. arXiv 2405.08704 (abstract; author names from reviewer's knowledge).
- Buschek, D., Zürn, M., Eiband, M. (2021). The Impact of Multiple Parallel Phrase Suggestions… CHI 2021. arXiv 2101.09157 (abstract).
- Gajos, K. Z. & Mamykina, L. (2022). Do People Engage Cognitively with AI? IUI 2022. arXiv 2202.05402 (abstract).
- Chen, M. X. et al. (2019). Gmail Smart Compose: Real-Time Assisted Writing. KDD 2019. arXiv 1906.00080 (abstract).
- Kosmyna, N. et al. arXiv 2506.08872, v2 metadata (updated 2025-12-31; no journal reference).
- Not verified this session: Williams-Ceci et al. 2026; Bastani et al. 2025; Budzyń et al. 2025; Parasuraman & Manzey 2010; Humlum & Vestergaard 2025; Dell'Acqua et al.; METR February 2026 follow-up; Dratsch et al. 2023; Excel `COPILOT()` documentation; habituation studies (M6).

## Gap-fill (2026-12-15)

**What this section is.**
- The fact-check above flagged six major omissions (M1-M6). This section researches each one from primary sources where they could be reached.
- Nothing above this heading was changed.
- Where a finding changes a rule in §14 or a verdict in §15, "What changes" at the end of this section says so, rule by rule.

**Method and limits.**
- **Sources.** Papers were read through export.arxiv.org: full PDFs converted to text, plus API abstracts with their venue comments. The source code of an open-source date parser was read through raw.githubusercontent.com. Everything was accessed 2026-12-15.
- **No new searches.** The shared WebSearch budget for this session was used up before this pass started. Venues come from each paper's own header or its arXiv comment.
- **Refused hosts.** This container's network proxy refused www.usenix.org and cups.cs.cmu.edu. So M6 (habituation) rests on prior knowledge and is tagged [M] throughout. Allowing www.usenix.org would let the SOUPS and USENIX papers be checked.
- **Tags.** Tags are as in §0:
  - [P]: primary text read this session.
  - [A]: abstract or arXiv metadata only.
  - [M]: the reviewer's prior knowledge, not verified.
- **Sibling files.** No sibling file was edited. Where a sibling already covers a point, this section points to it instead of repeating it. The siblings are native/data-accuracy.md, native/tiny-tier.md, native/ambient-ux.md, critic/failure-harms.md and critic/respected-patterns.md.

### Summary

| ID | Fact-check claim | What the sources show | Effect here |
|---|---|---|---|
| M1 | LLMs fail to recognise ambiguity | **Confirmed, and worse than stated.** Asked whether a query is ambiguous, 13-70B models and gpt-3.5 score near chance. Small models flag almost everything as ambiguous. Even GPT-4o produces every reading of an ambiguous database question in 0.4% of cases. A widely used date parser also shows that common phrases follow conventions people may not expect. | Rule 6 rewritten. Filter verdict amended. |
| M2 | A 60M model (FLAME) beats Codex on formulas | **Confirmed, with caveats.** FLAME repairs and completes formulas; it does not turn natural language into formulas. Its Codex baselines are 2021-22 models. A 60M natural-language-to-formula model (fCoder) beats few-shot GPT-3.5 on its own data, but falls to 6.7% exact match when the table moves by one cell. | New rule 29. Formula verdict amended. |
| M3 | Local inline completion has shipped at scale | **Confirmed.** JetBrains runs a 100M-parameter model locally, with an average time to show of 150 ms. It is on by default and used by millions, with no significant rise in undo or deletion. Tab conflicts were real: JetBrains added a remappable shortcut and an arming delay. | §7.3's latency premise replaced. Rule 15 narrowed. New rule 30. |
| M4 | Suggestions help some groups more | **Confirmed, with caveats.** Buschek's study used a suggestion list, not ghost text, and measured use, not quality. The authors ask whether non-native writers accept more because suggestions are "more helpful vs more difficult to spot problems". The strongest assistive gains are for severe motor impairment, using invoked abbreviation expansion. | Rules 13 and 14 get an opt-in path. The ghost-text verdict stays "drop as a default". |
| M5 | An explanation without a recommendation produces learning | **Confirmed.** A recommendation plus an explanation gave better decisions but no learning, even though the AI was always right. An explanation alone gave both. It helped people high in Need for Cognition more than others. | Rule 22's skill claim withdrawn. An opt-in "Build it with me" mode added. |
| M6 | People rubber-stamp repeated confirmations | **Plausible and widely cited, but not verified** this session. | Rules 19 and 20 re-weighted toward Undo. A lab test added. All of it marked [M]. |

### G1. Ambiguity: models do not notice it, and conventions differ (M1)

**CLAMBER.** Zhang, T., Qin, P., Deng, Y. et al. ACL 2024. arXiv 2405.12063. [P] full paper.
- **Data and models.** About 12K queries, sorted by a taxonomy of ambiguity types. GPT-4 built the data, so GPT-4 itself was not evaluated. The models tested were Vicuna-13B, Llama2-13B (chat and instruct), Llama2-70B-Chat and ChatGPT (gpt-3.5-turbo).
- **Task.** A yes/no judgement: is this query ambiguous?
- **Results are close to chance.**
  - ChatGPT averages 54.25% accuracy and 52.77 F1 across prompting schemes.
  - Llama2-70B, zero-shot without chain of thought: accuracy 50.37, F1 34.27.
- **Small models over-ask.** "Small-scale LLMs tend to classify most queries as ambiguous" (Figure 1 caption).
- **Prompting does not fix it.** Chain-of-thought and few-shot prompting "may result in overconfidence in LLMs and yield only marginal enhancements in identifying ambiguity".
- **Authors' summary.** "limited practical utility of current LLMs in identifying and clarifying ambiguous user queries". The clarifying questions the models wrote were also judged low quality.

**AMBROSIA.** Saparina, I. & Lapata, M. NeurIPS 2024 Datasets & Benchmarks (spotlight). arXiv 2406.19073. [P] full paper.
- **Data.** 846 databases and 4,242 questions with SQL queries. It covers three kinds of ambiguity:
  - scope ("each" vs "all");
  - attachment (which word a modifier belongs to);
  - vagueness.

  It is the benchmark closest to our filter and query features.
- **Zero-shot recall, ambiguous vs unambiguous questions** (Table 2, Prompt method):

  | Model | Ambiguous | Unambiguous |
  |---|---|---|
  | OpenChat-7B | 15.5 | 36.8 |
  | Llama3-8B | 18.0 | 45.4 |
  | CodeLlama-70B | 17.9 | 44.1 |
  | Llama3-70B (best) | 30.7 | 64.5 |
  | GPT-3.5 Turbo | 26.7 | 61.6 |
  | GPT-4o | 27.1 | 63.4 |
- **Producing every valid reading ("AllFound").** On ambiguous questions this is at most 1.9% (Llama3-70B). GPT-4o manages 0.4%.
- **Models pick one reading, and pick it consistently.**
  - "The distributive interpretation is preferred for scope ambiguity (in 80% of cases)".
  - "High attachment is chosen in more than 97% of cases for attachment ambiguity".
- **They also err the other way.** On unambiguous questions GPT-4o "predicts SQL queries when it should not".

**Other ambiguity results** [A]
- **AmbiEnt** (Liu, A. et al., EMNLP 2023, arXiv 2304.14399). GPT-4's "generated disambiguations are considered correct only 32% of the time in human evaluation, compared to 90% for disambiguations in our dataset".
- **AmbiQT** (Bhaskar, A. et al., EMNLP 2023, arXiv 2310.13659).
  - Text-to-SQL systems produce "unhelpful token-level diversity" among their top candidates.
  - A plan-based decoder (LogicalBeam) is up to 2.5 times more effective at producing all candidate SQL queries.
  - In other words, the candidates have to differ in their logic. Sampling more tokens does not make them differ.

**What works better: compare executed candidates, not the model's opinion** [A]
- **ClarifyGPT** (Mu, F. et al., arXiv 2310.10996, 2023).
  - It "detects whether a given requirement is ambiguous by performing a code consistency check". It generates several programs, runs them on the same inputs and asks only when they disagree.
  - With human answers, GPT-4 Pass@1 on MBPP-sanitized rose "from 70.96% to 80.80%".
- **Clarify When Necessary** (Zhang, M. J. Q. & Choi, E., arXiv 2311.09469, 2023).
  - Its intent-sim method estimates "the entropy over user intents".
  - "When only allowed to ask for clarification on 10% of examples, our system is able to double the performance gains over randomly selecting examples to clarify."
  - So a budgeted asking policy can be aimed at the cases that matter.
- **Already in our plans.** This is the execution-based voting already specified in native/data-accuracy.md (P4 and P5) and native/ambient-ux.md. The point for this file: the trigger to ask must be disagreement among executed results, or a deterministic rule. It must never be the model's own report that it is unsure.

**Training a model to ask** [A]
- **ACT** (Chen, M. et al., ICLR 2025, arXiv 2406.00222). Data-efficient, DPO-style tuning for deciding when to clarify. Its tasks include "AmbigSQL" and question answering over tables.
- **Zhang, M. J. Q., Knox, W. B. & Choi, E.** (ICLR 2025, arXiv 2410.13788). Labelling preferences by simulating the next turns of the conversation gave "a 5% improvement in F1". It also gave "a 3% improvement in accuracy" at judging when to clarify.
- **APA** (Kim, H. J. et al., EMNLP 2024, arXiv 2404.11972). Aligns models to detect and handle ambiguous queries.
- **HumanEvalComm** (Wu, J. J. & Fard, F. H., ACM TOSEM, January 2025, arXiv 2406.00215). A benchmark of whether code models ask clarifying questions.
- **Verdict on training.** These methods help, but by single-digit points, and the published results use models of 7B parameters or more. Nothing found shows a 1-2B model detecting ambiguity usefully. Treat any learned detector as one signal, not as the gate.

**Conventions: what one widely used parser does** [P, source code]
- **Source.** Duckling, Facebook's open-source date and time parser (facebook/duckling).
  - Test corpus: `Duckling/Time/EN/Corpus.hs`.
  - Reference time: `Duckling/Testing/Types.hs`.
  - Read 2026-12-15 via raw.githubusercontent.com.
- **Reference time** is Tuesday 12 February 2013, 04:30. With that, the corpus resolves:
  - "last month" → the calendar month starting 2013-01-01.
  - "last week", "past week", "previous week" → the calendar week starting Monday 2013-02-04. ("this week" → the week starting 2013-02-11.)
  - "last 2 weeks", "past 2 weeks" → the interval 2013-01-28 to 2013-02-11. That is two whole calendar weeks, *excluding* the current part-week.
- **Meaning.** A mature parser reads "past week" as last Monday to Sunday, while many people mean the last seven days. Neither reading is wrong, so the reading must be visible. [Inference: how often users' intent differs from the parser's convention was not measured here.]

**Implications** (the rule text is under "What changes", rule 6)
1. **A model cannot be the detector.** Rule 6's "ask on at least 90% of ambiguous queries" cannot be met by a model-based detector. At 1-2B parameters, the evidence predicts one of two failures:
   - over-asking (CLAMBER's small models);
   - confident single readings (AMBROSIA).
2. **Most of our ambiguity is known in advance**: relative dates, vague sizes, a word that matches two columns or two accounts. Handle it with a phrase list and the schema. Apply a documented convention and show it as an editable chip. That costs no question.
3. **Ask rarely, and on evidence.** Ask only when no convention exists, or when k candidates run on the user's data give different results. Set an explicit budget for questions.

### G2. Small, specialised formula models (M2)

**FLAME.** Joshi, H., Ebenezer, A., Cambronero, J., Gulwani, S., Kanade, A., Le, V., Radiček, I., Verbruggen, G. AAAI 2024. arXiv 2301.13779. [P] full paper.
- **Model.** A T5-style encoder-decoder with 60M parameters. It was trained only on Excel formulas: no surrounding table data and no natural language.
- **Tasks.**
  - Last-mile repair: fix a nearly correct formula.
  - Completion: finish a formula from its beginning.
  - Retrieval.

  **It does not turn natural language into formulas.**
- **Headline.** It can outperform "the Davinci (175B) and Cushman (12B) variants of Codex and CodeT5 (220M), in 10 of 14 evaluation settings for the repair and completion tasks". The Codex baselines are 2021-22 models used few-shot.
- **Repair** (Forum set, top-1 / top-5): FLAME roughly ties the large models.

  | Setting | FLAME | Codex Cushman | Davinci (few-shot) |
  |---|---|---|---|
  | Repair | 0.76 / 0.89 | 0.79 / 0.88 | 0.76 / 0.89 |
  | Zero-shot repair | 0.71 / 0.88 | 0.55 / 0.85 | 0.60 / 0.82 (zero-shot) |
- **Completion** is only useful once most of the formula is typed. Exact match within the top 5 suggestions, when 50 / 75 / 90% of the formula is given:
  - FLAME: 0.06 / 0.34 / 0.70.
  - Davinci: 0.03 / 0.31 / 0.64.
- **What drove the results.**
  - The formula-specific tokenizer was a large part of the gain. For example, completion with 75% of the formula given scored 0.16 without it and 0.34 with it.
  - How the training data were de-duplicated mattered a lot. FLAME removed duplicates within each workbook. Removing them across all workbooks instead cut scores: "Global deduplication reduces performance by up to 30 points."
  - FLAME and the 60M CodeT5 had the lowest measured CPU latency.

**NL2Formula.** Zhao, W. et al. EACL 2024 (arXiv comment "To appear at EACL 2024"). arXiv 2402.14853. [P] full paper.
- **Data.** 70,799 pairs of a natural-language request and a formula, over 21,670 tables, using 37 functions. The data were converted from the Spider SQL dataset, so every table starts at cell A1.
- **On its own data, small fine-tuned models beat a much larger few-shot model by a wide margin:**

  | Model | Exact match | Execution |
  |---|---|---|
  | fCoder-Small (60M) | 65.5% | 70.4% |
  | fCoder-Large (770M) | 70.6% | 77.1% |
  | GPT-3.5 (text-davinci-003, 10-shot) | 21.4% | 25.2% |
- **Robustness failure.** The authors moved the table one column right, one row down, or both. fCoder-Base then reached only "an average EM accuracy of 6.7%". In their words, "most of the errors are caused by the fact that our model fails to infer the cell index accurately."
- **Ambiguity.** The authors note that ambiguous requests yield several valid formulas (see G1).

**SpreadsheetBench.** Ma, Z. et al. NeurIPS 2024 (spotlight; track not checked). arXiv 2406.14991. [P] full paper.
- **Data.** 912 real questions from Excel forums, each with several test cases. 35.7% of the spreadsheets contain more than one table.
- **Overall accuracy** (soft restriction):
  - GPT-4o 18.35% (hard restriction 15.02%); GPT-4o with multiple rounds 16.96%.
  - Llama-3-70B 1.32%; DeepseekCoder-33B 2.60%; CodeQwen-7B 0.51%.
- **On smaller subsets:** SheetCopilot (GPT-4) 14.00% and Copilot in Excel 20.00%, both run by hand on a 5% sample. Four Excel experts scored 71.33% (hard restriction 62.00%) on 50 instructions.
- **Later results.** Newer, higher scores are in native/data-accuracy.md and native/ambient-ux.md and are not repeated: Excel Agent Mode 57.2%, and a best of 34.89% on SpreadsheetBench 2.

**SpreadsheetCoder.** Chen, X. et al. (Google). ICML 2021. arXiv 2106.15339. [A]
- It predicts a formula from the surrounding table (headers and data), with no natural language. Top-1 accuracy is 42.51%.
- "Compared to the rule-based system, SpreadsheetCoder assists 82% more users in composing formulas on Google Sheets."
- This is a deployed precedent for small formula suggestions driven by the table's context.

**Implications**
1. **Formula-bar repair and completion is the best first use of a small model.**
   - FLAME supports a small, task-specific model for this job.
   - The user invokes it by typing `=`. Our engine checks the syntax and evaluates the result before anything is shown.
   - This is the most checkable use of a model in the product, and it is not the feature the sketch proposed.
2. **Natural language to a *single* formula is feasible at small scale only with task-specific training, and it breaks when the layout changes.** Design around NL2Formula's failure: the model should emit column names or structured references, and the engine should bind them to ranges. [Inference; not tested in these papers.]
3. **Test by running formulas, not by matching text.** Evaluate by execution on held-out workbooks with:
   - the table moved;
   - extra title rows;
   - blank rows;
   - merged headers.

   Do not rely on exact match against the training layout.
4. **Multi-step spreadsheet work is unreliable even for frontier models** (18-57%, depending on the year and the harness). A 1-2B model will score far lower. This supports keeping change sets small and template-backed (§15 verdict 6).

### G3. Local inline completion at scale (M3)

**Full Line Code Completion.** Semenkin, A. et al. (JetBrains). ICSE 2025 (arXiv comment "Published at ICSE'25"). arXiv 2405.08704. [P] full paper.
- **Model and speed.**
  - "INT4-quantized LLaMA-like models with 100M parameters", run through llama.cpp. By late 2023, inference took "50 ms instead of 100 ms".
  - "The average time to show for FLCC is 150 ms". "the cache is used in over 90% of completion events, which makes a typical time to show even lower."
- **Filtering.**
  - It "suggests only syntactically correct code": filters drop unresolved references and similar errors.
  - "Only 1% of valuable suggestions are lost" to filtering.
- **Scale.** Bundled into JetBrains IDEs, on by default for several languages, and "used by millions of users". For Python, the ratio of completed code went up "1.3 times (from 17% to 22%)".
- **No measurable rise in undo.** "We did not observe any statistically significant data that would show that users cancel completion selections or delete text more frequently when they are provided with FLCC."
- **Tab conflicts were real.**
  - The grey text "reserves the TAB hotkey for accepting code completion by default (see Figure 1). Since this provokes usage conflicts, we implemented an option to change this shortcut."
  - They added a "computation delay, so the developer does not accept a sudden code suggestion with the TAB keystroke while intending to increase indentation".
  - They also added "seamless overtyping, i.e., making sure the suggested code does not blink when you type".
- **Limits.**
  - This is code, where a compiler can check suggestions. Prose has no such check.
  - None of the writing harms in §6 (opinion shift, homogenisation, ownership) were measured.
  - The model has 100M parameters, 10-20× fewer than a 1-2B model.
  - Online metrics come from early-access users; the authors list this as a source of bias.

**Related** [A]
- Apple's 2025 foundation-model report (arXiv 2507.13575) describes "a 3B-parameter on-device model".
- That model is not used for per-keystroke inline completion, so it does not change this conclusion.

**Combined with native/tiny-tier.md §4.** As-you-type suggestions on a laptop CPU point to a model of about 350M parameters with p95 under 150 ms. A 1-2B model is too slow for per-keystroke use on a 4-core laptop (that file's estimate).

**Implications**
1. **§7.3's premise is not an argument against inline completion in general.** The premise is that local latency makes suggestions late, and late suggestions interrupt. JetBrains shows inline completion can be fast and tolerated. Replace the premise with a measured latency budget.
2. **Copy the JetBrains mechanics wherever inline completion is used:**
   - a cache;
   - a syntax filter;
   - cancel on the next key;
   - no blinking;
   - an arming delay before Tab accepts;
   - a remappable accept key.
3. **The closest analogue in our product is formula-bar completion (G2).** An engine can check it; prose cannot be checked that way. That is where a small model's inline completion belongs first.

### G4. Who benefits from writing suggestions (M4)

**Buschek, Zürn & Eiband**, "The Impact of Multiple Parallel Phrase Suggestions on Email Input and Composition Behaviour of Native and Non-Native English Writers". CHI 2021. DOI 10.1145/3411764.3445372. arXiv 2101.09157. [P] full paper.
- **Setup.** 156 participants on Prolific wrote emails with 0, 1, 3 or 6 parallel GPT-2 phrase suggestions.
- **The interface was a suggestion list, not inline ghost text.** Tab confirmed the first suggestion; the arrows and Enter chose another.
- **Use.**
  - The mean acceptance rate was 14.80%, higher for non-native writers.
  - More parallel suggestions raised acceptance more for non-native writers: +36% with 3, +92% with 6.
  - Being a non-native writer was estimated to raise the number of suggested words per email by +51%.
- **Ownership cost.**
  - Non-native writers were "significantly more likely to perceive themselves as authors less when writing with suggestions" (odds ratio 0.42).
  - Across everyone, "people who accepted more suggestions also rated perceived authorship as lower" (Kendall's τ = −.28).
- **Influence and distraction.** 49.3% perceived an influence on wording and 41.3% on content. Eight people (5.1%) mentioned distraction.
- **"Benefit" means use, not quality.**
  - Non-native speakers, "based on these metrics gained relatively more".
  - The authors call for research into "why non-native speakers accept more suggestions (e.g. more helpful vs more difficult to spot problems)".
- **Limits.** Sessions were about 20 minutes, online. There may be a novelty effect, and text quality was not measured.

**Dhillon et al.** CHI 2024 (arXiv 2402.11723, N = 131). Already in §6 and confirmed by the fact-check (#17).
- High scaffolding helped "non-regular writers and less tech-savvy users".
- Low scaffolding did not help.

**Counterweight already in this file.** Agarwal et al. CHI 2025 (fact-check #16): Indian participants accepted more suggestions (25% vs 19%), had their writing pulled toward Western styles, and gained less efficiency. The groups that accept the most are the groups most exposed to these harms.

**Assistive use** [A]
- **SpeakFaster** (Cai, S. et al., Google, arXiv 2312.01532, 2023).
  - An LLM expands heavily abbreviated text. This saved "57% more motor actions than traditional predictive keyboards in offline simulation".
  - Two eye-gaze typists with ALS reached "text-entry rates 29-60% faster than traditional baselines".
  - This is *invoked* expansion of the user's own abbreviations, not ambient ghost text. (A journal version is believed to exist [M].)
- **LaMPost** (Goodman, S. M. et al., ASSETS 2022, DOI 10.1145/3517428.3544819, arXiv 2207.02308).
  - 19 adults with dyslexia tried an AI-assisted email prototype. The "rewrite" and "subject line" features were popular.
  - But "the current generation of LLMs may not surpass the accuracy and quality thresholds required to meet the needs of writers with dyslexia".
  - Knowing that AI was involved had no effect on participants' sense of autonomy or self-efficacy.
- **Classic word prediction** can *slow* some users, because scanning the list costs more than the keystrokes it saves (Koester & Levine, 1990s) [M].

**Implications**
1. **The evidence cuts both ways.** Treating inline suggestions only as an accessibility harm (§10) was one-sided. Treating them as an equity win would be one-sided in the other direction.
2. **A design that fits the evidence:**
   - Phrase suggestions are off by default. A user can turn them on in Settings (writing and accessibility).
   - An *invoked* "expand this" or "finish this sentence" command is also available. That fits the SpeakFaster evidence and rule 8.
   - Show the options as a list that screen readers announce (rule 16), not only as grey text.
3. **Keep the content limits even when opted in.** Rule 13's limits on claims, numbers and names still apply. The ownership and opinion effects (Buschek, Jakesch, Agarwal) do not go away because the user chose the feature.

### G5. Recommendations do not teach; explanations without answers do (M5)

**Gajos, K. Z. & Mamykina, L.**, "Do People Engage Cognitively with AI? Impact of AI Assistance on Incidental Learning". IUI 2022. DOI 10.1145/3490099.3511138. arXiv 2202.05402. [P] full paper.
- **Setup.**
  - The task was nutrition decisions (choosing the healthier meal swap).
  - The simulated AI was **always correct**, and its explanations were hand-written and contrastive.
  - Participants came from LabintheWild and MTurk.
- **Two measures**, both scored as improvement over a pre-test:
  - Immediate benefit: better answers now, with help.
  - Learning: better answers later, without help.
- **Experiment 1 (n = 251): an AI recommendation plus an explanation.**
  - It gave the largest immediate benefit: M = 0.341, against 0.158 for explanation feedback (given after answering) and 0.167 for minimal feedback.
  - Its learning was no better than minimal feedback (M = 0.206 vs 0.189) and worse than explanation feedback (M = 0.325, p = 0.0179).
- **Experiment 2 (n = 268): the "Update" design** (decide first, then see the AI recommendation).
  - Immediate decisions improved (M = 0.391).
  - But "participants did not learn more in the Update condition (M=0.121) than in the Minimal feedback condition" (M = 0.157, not significant).
- **Experiment 3 (n = 221): an AI explanation without a recommendation.**
  - It gave both immediate benefit (M = 0.422) and learning (M = 0.342 vs 0.138 for minimal feedback, p = 0.0007).
  - The learning was about the same as with explanation feedback (M = 0.320).
  - A replication confirmed it. Its sample is n = 270 in the results section but 300 in the introduction.
- **Unequal benefit.** In the explanation-only condition, people high in Need for Cognition learned more than those low in it (M = 0.388 vs 0.255, p = 0.02).
- **Cost.** The authors warn that such designs "may incur higher cognitive burden and slower task completion".
- **Limits.** Low-stakes, everyday decisions; an AI that was always correct; learning measured in the same session only.

**Related**
- **Kazemitabaar, M. et al.**, "Exploring the Design Space of Cognitive Engagement Techniques with AI-Generated Code for Enhanced Learning". arXiv 2410.08922 (2024); venue not checked. [P]
  - Seven techniques were compared: Study 1 had n = 82, Study 2 had n = 42.
  - In "Lead-and-Reveal", the learner predicts each step before it is revealed. It scored highest on the post-test (M = 58.3 vs 31.5 for Baseline; b = 26.8, p = .058, not significant). The authors estimate that n = 153 would be needed.
  - It took longer: 914 s vs 596 s for Baseline.
  - Study 2 found that people's perceived ability matched their actual ability better, without extra cognitive load.
- **Buçinca, Z. et al.**, CHI 2025 (DOI 10.1145/3706598.3713229, from the PDF header; arXiv 2410.04253; N = 628) [A].
  - Contrastive explanations explain how the AI's choice differs from a likely human choice.
  - They "significantly enhance users' independent decision-making skills compared to unilateral explanations, without sacrificing decision accuracy".
- **Buçinca, Z. et al.** (arXiv 2403.05911; N = 316 and 964) [A]. "human learning was more difficult to optimize than accuracy".
- **CodeAid** (Kazemitabaar, M. et al., CHI 2024, arXiv 2401.11314) [A]. Deployed to 700 students for 12 weeks. It gave pseudo-code and explanations instead of code solutions.
- **Miller, T.** (arXiv 2302.12389) [A]. Argues for decision support that lays out evidence for and against options, instead of recommending one.

**Implications**
1. **Read-backs are for verification, not skill.**
   - §5.3 and rule 22 imply that a formula read-back and an "explain the parts" option help keep users' skills.
   - Gajos and Mamykina's Experiment 1 contradicts that: even with an always-correct AI, a recommendation plus an explanation produced no learning.
   - Read-backs remain essential for **verification**, which is a different goal. Stop claiming they preserve skill.
2. **If skill matters, offer an opt-in "Build it with me" mode.** Skill does matter for budgets and taxes.
   - The app shows the structure: which function, which columns, which condition.
   - The user fills each slot.
   - The engine shows the rows where the user's draft and the candidate formula give different results. That contrast comes from the data, not from model-written text, so rule 3 stands.
   - [Design inference from Gajos Experiment 3, Lead-and-Reveal and contrastive explanations; not tested.]
3. **Make it optional and never the default.**
   - Expect it to be slower: Lead-and-Reveal took about 50% longer.
   - Expect it to help some people more than others.
   - Buçinca 2021 (in §4) found that people dislike the designs that reduce over-reliance most.

### G6. Habituation to repeated confirmations (M6): not verified

**Status.** The primary papers could not be reached:
- www.usenix.org and cups.cs.cmu.edu were refused by the proxy;
- the search budget was used up.

Everything in this subsection is [M], from the reviewer's prior knowledge. Do not quote numbers from it until they are checked.

**Sources (all [M])**
- **Anderson, B. B., Kirwan, C. B., Jenkins, J. L., Eargle, D., Howard, S., Vance, A.**, "How Polymorphic Warnings Reduce Habituation in the Brain: Insights from an fMRI Study". CHI 2015. Reported that the brain's visual processing of a warning drops sharply after repeated exposure. Warnings whose appearance varies ("polymorphic" warnings) slowed the drop.
- **Anderson, B. B. et al.**, "From Warning to Wallpaper: Why the Brain Habituates to Security Warnings and What Can Be Done About It". JMIS 2016.
- **Vance, A., Jenkins, J. L., Anderson, B. B., Bjornn, D. K., Kirwan, C. B.**, "Tuning Out Security Warnings: A Longitudinal Examination of Habituation Through fMRI, Eye Tracking, and Field Experiments". MIS Quarterly 42(2), 2018. Habituation built up over days and weeks and recovered only partly. Polymorphic warnings held up better in the field.
- **Bravo-Lillo, C. et al.**, "Your Attention Please: Designing Security-Decision UIs to Make Genuine Risks Harder to Ignore". SOUPS 2013. "Attractors" make the user interact with the key information, for example by typing or selecting the risky field. They increased attention.
- **Bravo-Lillo, C. et al.**, "Harder to Ignore? Revisiting Pop-Up Fatigue and Approaches to Prevent It". SOUPS 2014.
- **Akhawe, D. & Felt, A. P.**, "Alice in Warningland". USENIX Security 2013. High click-through of browser security warnings in the field (rates not re-checked).
- **Böhme, R. & Köpsell, S.**, "Trained to Accept? A Field Experiment on Consent Dialogs". CHI 2010.
- **Raskin, J.**, *The Humane Interface* (2000). Argues that confirmations become habitual and that universal Undo is the better safeguard.

**Verified evidence nearby, already in this file**
- Passi & Vorvoreanu (2022): "Over time users get complacent about AI systems" (fact-check #28).
- Buçinca et al. 2021: people disliked forcing functions (fact-check #20).

**Implications** [inference]
1. **Undo is the real safeguard.** Assume people will approve a single, same-looking Confirm out of habit after a few uses, whatever it contains. One Confirm is acceptable only because Undo (rule 20) is the real safeguard. So Undo must cover the whole change set in one step and stay available.
2. **Spend attention where it matters.**
   - Require an interaction only with items marked inferred or risky: an amount, a date, or a column the model chose. Selecting or confirming that chip is the "attractor".
   - Do not add friction to items that came verbatim from the user.
3. **Vary presentation only for those items.** They look different because they are different, not for decoration.
4. **Cap change-set size: one screen, no scrolling**, until a lab test says otherwise. This answers open question 2 in failure-harms.md §9, but only with a proposal.
5. **Test it.** In a repeated-session lab study, seed one known-wrong inferred item per session. Compare the catch rate in session 1 with session 5 or later.

### What changes

**Rules for us (§14).** Numbers are proposals unless a source is given.

- **Rule 6: rewritten (M1).** Replace it with:
  > Ambiguity is detected by the app. The model's own judgement is never the only trigger.
  > (a) **Phrase list.** Keep a maintained list of known-ambiguous phrases and schema clashes, each with a documented default convention. It covers:
  >   - relative periods ("last month", "past week");
  >   - vague sizes ("big", "expensive");
  >   - "recent";
  >   - "top" without a measure;
  >   - a word that matches two columns, people or accounts.
  >
  > (b) **Chip, not question.** Where a convention exists, apply it and show it as an editable chip in the read-back, with the alternatives one tap away. No question is asked. Example, on 15 December 2026: "Past week = Mon 7 – Sun 13 Dec ▾", with "last 7 days (8–14 Dec)" one tap away.
  > (c) **When to ask.** Ask only when no convention exists, or when k sampled candidates run on the user's data give different results (native/data-accuracy.md P4/P5). Offer 2-3 concrete options built from the data.
  > (d) **Gates (proposals):**
  >   - On a labelled set of at least 200 ambiguous requests, the ambiguity is surfaced (chip or question) in at least 90%.
  >   - On an unambiguous set, a question appears in at most 5%.
  >   - Questions appear in at most 5% of all requests.
  >   - Wrong and silent: at most 0.5% for filters and formulas over money (native/data-accuracy.md), at most 2% elsewhere.
  - The old target ("offer a choice ≥90%") becomes "surface ≥90%". A chip handles most ambiguity; a question is the exception.
  - native/data-accuracy.md sets "Ask recall ≥ 80%" on its own ambiguous slice. The two files need one owner. This file's view is that a chip counts as surfacing the ambiguity.
- **Rule 7: unchanged.** The inferred-value highlight is the same element as the convention chip in rule 6. The fact-check's note stands: rule 7 is an inference, not a tested finding.
- **Rules 13 and 14: refined (M3, M4).** The fact-check's conclusion stands for the default: no model-backed prose ghost text, and deterministic autocomplete ships as an ordinary feature. Add one exception path:
  - A user may turn on model-backed phrase suggestions in Settings (writing and accessibility). They are off by default.
  - An invoked "expand this" or "finish this sentence" command is allowed under rule 8.
  - The opt-in keeps rule 13's content limits: no claims, numbers or names that are not already in the workspace. It is never active in number fields on money or tax pages.
  - Before it ships, run a stance-shift check modelled on Jakesch et al. (§6).
- **Rule 15: narrowed (M3).** It becomes:
  > Tab accepts a suggestion only where Tab has no other meaning at the caret. In list items, tables and the grid, Tab keeps its meaning and the suggestion is dismissed. A suggestion cannot be accepted until it has been visible for a short arming delay, set by measurement (JetBrains uses a "computation delay"). The accept key is remappable.
  - This agrees with item 6 of the fact-check's weak-rules list and replaces the reading "a non-Tab accept key".
- **New rule 29: formula models (M2).**
  > Formula help follows a task-specific path:
  > (a) **First:** formula-bar repair and completion. It is invoked by typing `=`, and the engine parses and evaluates the model's output before it is shown.
  > (b) **Second:** natural language to a single formula. The model emits column names or structured references, never A1 addresses, and the engine binds them.
  > (c) **Evaluation** runs the formulas on held-out workbooks with moved tables, extra title rows, blank rows and merged headers. Proposal: accuracy on moved tables within 5 points of the unmoved set.
  > (d) **Training** uses a formula-aware tokenizer. Test workbooks never appear in the training data. The de-duplication strategy is chosen by measurement, because FLAME saw it swing scores by up to 30 points.
- **New rule 30: inline latency (M3).** This replaces §7.3's assumption:
  > Every inline suggestion has a measured budget on the reference laptop. It must:
  >   - appear within p95 150 ms of the pause (native/tiny-tier.md);
  >   - be cancelled on the next keystroke;
  >   - never appear after the caret has moved;
  >   - never shift the layout.
  >
  > If the budget is not met, the feature is off on that machine.
- **Rule 22: corrected (M5).**
  - Delete the claim that the read-back or "explain the parts" preserves skill. Keep both, for verification only.
  - Add an opt-in **"Build it with me"** mode (G5, implication 2). It is never the default and is expected to be slower. Evaluate it in a lab study for learning, not just accuracy.
- **Rules 19 and 20: re-weighted (M6, [M]).**
  - Undo is the primary safeguard. Undoing a whole change set takes one step and stays available.
  - The single Confirm stays, but it requires an interaction only with inferred or risky items.
  - Cap a change set at one screen with no scrolling (proposal).
  - Add a lab measure: the catch rate for a seeded wrong inferred item across repeated sessions.
  - The habituation evidence behind these changes is not verified this session.
- **Not changed by this gap-fill:** rules 1-5, 8-12, 16-18, 21 and 23-28. The fact-check's other notes on them stand.

**Verdicts on the sketch (§15)**

| # | Feature | Original verdict | After fact-check | After gap-fill |
|---|---|---|---|---|
| 1 | Ghost text | CHANGE (close to drop) | Drop AI ghost text; ship deterministic autocomplete | **Drop as a default.** Add a later, opt-in phrase-suggestion path under rules 13, 14 and 30. Not v1 work. |
| 2 | Field values | CHANGE | CHANGE | Unchanged. |
| 3 | Filter from words | KEEP with additions | Keep; deterministic ambiguity handling | **KEEP; ambiguity handling replaced** by rule 6 (phrase list, convention chips, disagreement between executed candidates). In the sketch's examples, "last month" becomes a chip (the previous calendar month), not a question. "Soon" and "big" become a question with options built from the data, or a threshold chip. |
| 4 | Formula from words | KEEP with changes | Keep; consider a task-specific model | **KEEP with changes:** formula-bar repair and completion first (rule 29a); natural language to a single formula second, with structured references and moved-table tests; read-back for verification only; "Build it with me" as an opt-in. |
| 5 | Categories | KEEP with changes | Tighten | Unchanged. |
| 6 | Change set | CHANGE | CHANGE | **CHANGE, strengthened:** a small, template-backed scope (SpreadsheetBench); Undo first; interaction only on inferred items; a size cap; a habituation test. |
| 7 | Local only | KEEP | KEEP | KEEP. JetBrains is a precedent for local, on-by-default inline completion, but at 100M parameters, not 1-2B. |
| 8 | Off until download | KEEP | KEEP | KEEP. JetBrains bundles its model, but ours is 10-20× larger. Deterministic features are never gated behind the download (item 5 of the fact-check's weak-rules list). |

**Corrections to the fact-check's own wording**
- **M1.** CLAMBER did not evaluate GPT-4, because GPT-4 built its data. The models tested ranged up to Llama2-70B and gpt-3.5.
- **M2.**
  - FLAME's "10 of 14" covers repair and completion against 2021-22 Codex models, not natural language to formula.
  - The evidence for small natural-language-to-formula models comes from NL2Formula's fCoder, with a severe robustness caveat.
- **M3.** JetBrains shows that local inline completion works at 100M parameters. It is a counterexample to "local means too slow", but not evidence that a 1-2B model can complete on every keystroke.
- **M4.** Buschek's interface was a suggestion list, and "benefit" was measured by use, not quality.
- **M5.** The summary is accurate. The replication sample is n = 270 in the results but 300 in the introduction.

### Sources (gap-fill; all accessed 2026-12-15)

**Ambiguity (G1)**
- Zhang, T., Qin, P., Deng, Y. et al. (2024). CLAMBER: A Benchmark of Identifying and Clarifying Ambiguous Information Needs in Large Language Models. ACL 2024. arXiv 2405.12063 v2. [P]
- Saparina, I. & Lapata, M. (2024). AMBROSIA: A Benchmark for Parsing Ambiguous Questions into Database Queries. NeurIPS 2024 Datasets & Benchmarks. arXiv 2406.19073 v2. [P]
- Liu, A. et al. (2023). We're Afraid Language Models Aren't Modeling Ambiguity. EMNLP 2023. arXiv 2304.14399. [A]
- Bhaskar, A. et al. (2023). Benchmarking and Improving Text-to-SQL Generation under Ambiguity. EMNLP 2023. arXiv 2310.13659. [A]
- Mu, F. et al. (2023). ClarifyGPT: Empowering LLM-based Code Generation with Intention Clarification. arXiv 2310.10996. [A]
- Zhang, M. J. Q. & Choi, E. (2023). Clarify When Necessary: Resolving Ambiguity Through Interaction with LMs. arXiv 2311.09469. [A]
- Chen, M. et al. (2025). Learning to Clarify: Multi-turn Conversations with Action-Based Contrastive Self-Training. ICLR 2025. arXiv 2406.00222. [A]
- Zhang, M. J. Q., Knox, W. B., Choi, E. (2025). Modeling Future Conversation Turns to Teach LLMs to Ask Clarifying Questions. ICLR 2025. arXiv 2410.13788. [A]
- Kim, H. J. et al. (2024). Aligning Language Models to Explicitly Handle Ambiguity. EMNLP 2024. arXiv 2404.11972. [A]
- Wu, J. J. & Fard, F. H. (2025). HumanEvalComm: Benchmarking the Communication Competence of Code Generation for LLMs and LLM Agent. ACM TOSEM, January 2025. arXiv 2406.00215. [A]
- facebook/duckling: `Duckling/Time/EN/Corpus.hs` and `Duckling/Testing/Types.hs`, default branch, read via raw.githubusercontent.com. [P]

**Formulas (G2)**
- Joshi, H. et al. (2024). FLAME: A Small Language Model for Spreadsheet Formulas. AAAI 2024. arXiv 2301.13779 v2. [P]
- Zhao, W. et al. (2024). NL2Formula: Generating Spreadsheet Formulas from Natural Language Queries. EACL 2024. arXiv 2402.14853. [P]
- Ma, Z. et al. (2024). SpreadsheetBench: Towards Challenging Real World Spreadsheet Manipulation. NeurIPS 2024 (spotlight). arXiv 2406.14991 v2. [P]
- Chen, X. et al. (2021). SpreadsheetCoder: Formula Prediction from Semi-structured Context. ICML 2021. arXiv 2106.15339. [A]

**Inline completion (G3)**
- Semenkin, A. et al. (2025). Full Line Code Completion: Bringing AI to Desktop. ICSE 2025. arXiv 2405.08704 v3. [P]
- Apple (2025). Apple Intelligence Foundation Language Models: Tech Report 2025. arXiv 2507.13575. [A]

**Writing suggestions and accessibility (G4)**
- Buschek, D., Zürn, M., Eiband, M. (2021). The Impact of Multiple Parallel Phrase Suggestions on Email Input and Composition Behaviour of Native and Non-Native English Writers. CHI 2021. DOI 10.1145/3411764.3445372. arXiv 2101.09157. [P]
- Dhillon, P. S. et al. (2024). Shaping Human-AI Collaboration: Varied Scaffolding Levels in Co-writing with Language Models. CHI 2024. arXiv 2402.11723. [A]
- Cai, S. et al. (2023). Using Large Language Models to Accelerate Communication for Users with Severe Motor Impairments. arXiv 2312.01532. [A]
- Goodman, S. M. et al. (2022). LaMPost: Design and Evaluation of an AI-assisted Email Writing Prototype for Adults with Dyslexia. ASSETS 2022. DOI 10.1145/3517428.3544819. arXiv 2207.02308. [A]

**Learning and explanations (G5)**
- Gajos, K. Z. & Mamykina, L. (2022). Do People Engage Cognitively with AI? Impact of AI Assistance on Incidental Learning. IUI 2022. DOI 10.1145/3490099.3511138. arXiv 2202.05402. [P]
- Kazemitabaar, M., Huang, O., Suh, S., Henley, A. Z., Grossman, T. (2024). Exploring the Design Space of Cognitive Engagement Techniques with AI-Generated Code for Enhanced Learning. arXiv 2410.08922. [P]
- Buçinca, Z., Swaroop, S., Paluch, A. E., Doshi-Velez, F., Gajos, K. Z. (2025). Contrastive Explanations That Anticipate Human Misconceptions Can Improve Human Decision-Making Skills. CHI 2025. DOI 10.1145/3706598.3713229. arXiv 2410.04253. [A]
- Buçinca, Z. et al. (2024). Towards Optimizing Human-Centric Objectives in AI-Assisted Decision-Making With Offline Reinforcement Learning. arXiv 2403.05911. [A]
- Kazemitabaar, M. et al. (2024). CodeAid: Evaluating a Classroom Deployment of an LLM-based Programming Assistant that Balances Student and Educator Needs. CHI 2024. arXiv 2401.11314. [A]
- Miller, T. (2023). Explainable AI is Dead, Long Live Explainable AI! Hypothesis-driven Decision Support. arXiv 2302.12389. [A]

**Habituation (G6)**
- All sources are [M] and were not reached this session.

### Notes for the orchestrator (gap-fill)
- **Conflicting targets.** Two sibling numbers disagree and need one owner:
  - rule 6 here: ask ≥90%, wrong and silent ≤2%;
  - native/data-accuracy.md: ask recall ≥80%, wrong and silent ≤0.5%.

  This section proposes "surfaced ≥90%", counting chips, with ≤0.5% for money.
- **Unverified load-bearing item.** Allowing www.usenix.org (and cups.cs.cmu.edu) would let G6 be checked. G6 is currently the only unverified evidence that rules 19 and 20 rest on.
- **Default conventions.** Duckling's conventions could be a ready default table for the rule 6 phrase list:
  - a calendar week starts on Monday;
  - "past 2 weeks" excludes the current week;
  - "last month" is the previous calendar month.

  Check the repository's own date parser first; it may already define these.
