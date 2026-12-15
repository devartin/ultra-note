# The in-app assistant: premium, non-AI-centred UX (dimension: ux)

Date: 2026-12-15. Research only. Nothing in `/home/user/ultra-note` was edited, no model weights were downloaded, and
nothing was built or benchmarked.

**How to read the evidence**

| Marker | Meaning |
|---|---|
| `repo:path:line` | Read in the checkout at `/home/user/ultra-note` on 2026-12-15. |
| **[fetched]** | I read the primary page or PDF itself. Quotes are verbatim. |
| **[search excerpt]** | Seen only in a search-result excerpt because the host was refused by this container's proxy. Treat as likely but **unverified**. |
| **[sibling]** | Taken from another research dimension in this run (`rust-inference.md`, `base-models.md`, `tool-surface.md`, `evaluation.md` in the same folder). Those files carry their own sources and caveats. |
| **[ESTIMATE]** | My own arithmetic. The working is shown. |
| **[PROPOSAL]** | A design decision, not a fact. |

**Naming.** In the UI chrome the feature is called **"Assistant"**. The model is **"Sakura Small, developed by Charles
Shaw"**. That name appears where a person looks for what it is: setup, Settings, About, and the assistant's own answer
to "who are you". Section 12 explains why.

---

## 0. Summary

1. **Put the assistant inside what already exists.** It becomes a fourth tab, **Assistant**, in the existing right
   panel. That panel already pushes the content rather than covering it, is 320 px wide and resizes from 280 to
   480 px (`repo:src/features/shell/RightPanel.tsx:2`, `repo:src/stores/ui.ts:14,33–35`). Add four ways in:
   - **Ctrl/⌘ J**, which is free in the app keymap;
   - a last row in the command palette, "Ask the assistant: …";
   - an item in the editor's format bar;
   - items in the database, sheet and row context menus.
   
   Do not add a floating button, a sparkle icon, an assistant on Home or an assistant step in first run.
2. **Every change goes through a preview card.** The card shows exactly what will change, with a diff. It has one
   Confirm key, and after confirming a **single Undo for the whole batch**. The card is rendered from the validated
   tool-call plan, not from the model's prose. "The preview is the plan": Confirm runs exactly what was shown,
   identified by plan id.
3. **Numbers come from tools, not tokens.** Amounts, counts and dates in answers are rendered by the UI from tool
   results, with tabular numerals and the user's currency. The model refers to them; it does not type them. This
   keeps the tabular-number rule and removes a whole class of wrong-number mistakes.
4. **Answers link to their sources.** Each answer carries numbered source chips. A chip opens the page or row; ⇧
   opens it in side peek. The target then gets the existing `blockFlash` highlight. A "How this was worked out"
   disclosure lists each step in plain words.
5. **Data work runs in Rust and can be cancelled.** Long data tasks are Rust `(job)` commands. They show progress
   with specific step text ("Adding up 12,480 transactions") and a Cancel key, reusing `JobProgress`
   (`repo:src/features/settings/JobProgress.tsx:72`). They keep running if the panel is closed.
6. **Off by default, downloaded on demand.** Setup is one dialog: a hardware check (memory, cores, graphics, free
   space), the exact download size, "Runs on this computer", a download that can be resumed, and checksum
   verification. The download is the only network request the feature ever makes. It goes through NetGuard and
   shows in the request log.
7. **Settings stay at five sections.** The assistant lives in **General**, as one row plus a group inside that
   section's existing single "More options". Privacy & security gets one factual line.
8. **Lock ends everything.** On `vault:will-lock` the assistant stops generating, drops any proposals not yet
   confirmed, and kills the inference process, which releases the KV cache. By default the conversation is not
   persisted. If the user opts in, it is stored as encrypted workspace data through Rust and never in browser
   storage.
9. **Motion uses only existing register entries.** These are `sidePeek`, `keyboardOverlay`, `rowInsert`,
   `sectionExpand`, `confirmation`, `blockFlash` and `toast`. There is no new C3 signature, streamed text is not
   animated token by token, and a spinner appears only while loading.
10. **Performance budgets per tier.**
    - Composer focused within 100 ms of Ctrl/⌘ J.
    - Status text within 100 ms of Send.
    - First token for a typical turn: ≤ 1 s on an 8 GB M1, ≤ 5 s at p90 on a 4-core x86 laptop without a GPU.
    - The worst-case figure is possible only with a cached system and tools prefix and compact tool results. A
      32k-token prompt would take 6–12 minutes to read on that laptop [sibling ESTIMATE], so "large datasets" must
      mean Rust-side queries, never "paste it into context".

---

## 1. Constraints from the codebase and the brief

These rules are binding (CLAUDE.md overrides 5 and 6). Each one shapes a design decision below.

| Rule | Source | Consequence for the assistant |
|---|---|---|
| The brief wins over SPEC and DESIGN. The desktop app is the product. Verify against the real Rust backend. | `repo:CLAUDE.md` override 6 | All tool execution, undo batches, the download and lock handling run in Rust. The UI only renders. The e2e scripts drive the real binary. |
| Settings is a dialog with **exactly five sections**, each with one "More options". About is a link at the foot. | `repo:docs/design/ULTRANOTE-1.0.md:120`; `repo:src/features/settings/meta.ts:24–30` | No "Assistant" section. Use a row in General (§11). |
| Two-screen first run. A Start here strip on Home. No greeting hero or dashboard front door. | brief §2.5–2.6 (`:158`); `repo:docs/DESIGN.md` §9 | Nothing about the assistant in first run or on Home. |
| Ink is the only accent. At most one ink key per view. Ruled, not boxed. Opaque floating layers, no blur. | `repo:docs/DESIGN.md` | No gradient, no glow, no chat bubbles. Messages are separated by rules. The action card's Confirm is the panel's only ink key. |
| **No emoji, no Sparkles/Sparkle icons**, no icons in tabs or headings. | `repo:docs/DESIGN.md:18,365,412` (the style ratchet counts Sparkles imports) | The tab is the text "Assistant". No magic-wand iconography anywhere. |
| Copy guard bans: greetings, coach voice, hedges ("consider", "not advice"), "we"/"let's" (except security truths), tap/swipe, "!", em dashes, "Coming soon", Title Case labels. | `repo:src/test/guards/copy-rules.ts` | Every UI string in §13 follows this. The model's own replies are user-visible data, not checked copy. They get their own style evaluation (§16). |
| Motion: every duration comes from the register. C3 is reserved for vault unlock, app build and reconcile success. No idle loops. Reduced motion means instant, or a fade of ≤ 80 ms. | `repo:src/ui/motion/register.ts:18,54,76–118`; brief §4 (`:188–190`) | Reuse existing entries (§17). The spinner loops only while loading. Streamed text gets no animation. |
| Keyboard-opened palette is instant (`keyboardOverlay` 0/80). Pointer-opened is 180 ms. | `repo:src/ui/motion/register.ts:76,103` | Ctrl/⌘ J opens the panel instantly. The panel's top-bar button animates with `sidePeek` 200/140. |
| Window visible ≤ 1 s. Home interactive ≤ 1.5 s. No idle CPU. No Editor chunk on Home's first render. Bundle within budget. | brief §5 | The assistant's JS is a lazy chunk. The inference process starts only when needed and exits after an idle period. |
| No dead buttons. No "Coming soon". No v1 feature that doesn't work on desktop. | brief §6; `repo:CLAUDE.md` quality bar | The feature is **completely absent** (build flag) until it passes the release gates. It is never teased. |
| Decrypted data is never written to localStorage, IndexedDB or Cache Storage (an ESLint rule enforces it). | SPEC §9.11 | Conversations live in memory, or in encrypted workspace storage through Rust if the user opts in. |
| Lock sequence: `vault:will-lock` gives the UI 1.5 s. In-flight commands get 2 s, then abort. Then `vault:locked` and `location.replace('/#/lock')`. | `repo:docs/SPEC.md:1777–1781,3288–3289,3377` | §10. Confirmed batches must be atomic. |
| Undo store: `{label, do, undo, expiresAt?}`, capped at 100. ⌘Z routes to the focused editor, then the sheet, then the stack. | `repo:src/stores/undo.ts:15,33–42` | One compound undo entry per confirmed batch (§7.4). |
| Right panel tabs: Outline, Page info, Guide. Guide hosts the guides of life apps. | `repo:src/features/shell/RightPanel.tsx:2,63,194–201` | Add `'assistant'` to `RightPanelTab`. Guide keeps its job. |
| Page versions are kept by D-24 (10-minute granularity for 24 h, and so on). Trash is kept 30 days. | `repo:docs/SPEC.md:78` | Edits made by the assistant create versions labelled "Edited by the assistant". Removals go to Trash, never to permanent deletion. |
| Spinner "keeps spinning under reduced motion (§4.3)". | `repo:src/ui/Spinner.tsx:10` | Use the kit's Spinner while loading. No custom "typing dots". |
| `focusReturn.ts` exposes `returnFocus(...)` and `openerNow()`. | `repo:src/ui/focusReturn.ts:33,53` | Closing the panel with Ctrl/⌘ J returns focus to where the user was. |
| Toast API: `toast({title, action:{label,onClick}})`, and the region is `aria-live="polite"`. | `repo:src/ui/Toast.tsx:100–104,282` | Undo after the panel is closed uses a toast with an Undo action. |

**Shortcut check.** I grepped the app keymap and the TipTap `Mod-` bindings for `mod+j`, `KeyJ` and `Mod-j` and found
**no binding**. `mod+k` is the palette (`repo:src/app/shortcuts.ts:29`), and `mod+\` hides or shows the sidebar
(`:36`). Notion uses ⌘/Ctrl J for its AI, so the chord is familiar to people coming from Notion [search excerpt,
notion.com/help/keyboard-shortcuts]. **Unverified:** whether Windows WebView2 intercepts Ctrl+J (the downloads
accelerator) before the page sees it. Test on Windows. If it does, disable browser accelerator keys for that chord in
the WebView2 settings.

---

## 2. What the best products do (and what to take)

"Adopt" means take it as is, "adapt" means take it with changes, and "avoid" means don't. Verification levels are as
marked.

| Product | Pattern | Verdict for us | Source (level) |
|---|---|---|---|
| **Apple HIG, Generative AI** | "Keep people in control… dismiss new content… revert or retry". "Ask for confirmation before performing a significant action on someone's behalf." "Surfacing controls like Edit, Undo, Retry, or Adjust near generated content". "Ensure a great experience even when generative features aren't available or people opt not to use them." | **Adopt** as the frame for the whole design. | developer.apple.com HIG generative-ai [fetched] |
| Apple HIG | "Instead of 'Processing…', say 'Finding substitutions for ingredients'". "Describe what happened in plain language and offer a clear next step." | **Adopt** for status and error copy (§9, §13). | same [fetched] |
| Apple HIG | "On-device models keep people's information on their device, respond quickly, and work offline." "Separate your model from your user experience so you can swap out the model." | **Adopt.** The UI binds to an `AssistantEvent` protocol, never to a model. | same [fetched] |
| **Apple Writing Tools** | Select text, then Proofread or Rewrite. Changes are shown in place (underlined). Switch between original and edited. "Use Original" for one change. Done or Revert. | **Adapt** for selection rewrites in the editor (§6.4). | support.apple.com mac-help mchldcd6c260 [search excerpt] |
| **Notion AI** | ⌘/Ctrl J. Space on an empty line, or "Edit with AI" on a selection. Q&A answers cite their sources. Version history labels agent edits and restores them in one click. | **Adopt** the shortcut, citations and labelled versions. **Avoid** the sparkle button that floats at the bottom right. | notion.com help guides; notion.com/blog/introducing-q-and-a; matthiasfrank.de notes [search excerpt] |
| **Raycast** | Tab in root search sends the typed text to Quick AI. Follow-ups continue in AI Chat. Local models via Ollama "never reach Raycast servers". Its own notes say AI Extensions with local models are "a bit unreliable". | **Adapt** the palette handoff (§6.2). Take the "a bit unreliable" admission as a warning that small local models need constrained tools. | manual.raycast.com/ai/quick-ai, /ai/local-models [search excerpt] |
| **VS Code Copilot** | Approvals before modifying files or running commands. Keep/Undo per edit. Checkpoints restore files and chat. "Stopping a request doesn't undo file edits… restore a checkpoint." | **Adapt**: one compound Undo per batch. Stopping before Confirm changes nothing, by construction. | code.visualstudio.com/docs/copilot/chat/chat-checkpoints [search excerpt] |
| **Cursor** | Review bar with accept or reject per file and per line, plus Accept all and Reject all. Forum threads in 2026 complain about regressions where changes were "auto-applied" without review. | **Learn from it**: preview before apply must be an invariant that the e2e tests guard, not a UI nicety. | docs.cursor.com/agent/review; forum.cursor.com threads [search excerpt] |
| **GitHub Copilot chat** | A "Used n references" disclosure under each answer. | **Adopt** as "Used 3 sources". | docs.github.com copilot chat [search excerpt] |
| **Microsoft 365 Copilot Agent Mode (Excel)** | "Evaluate results… fix issues, and repeat the process until the outcome is verified". "Copilot shares a full summary of insights gathered and validation steps taken." SpreadsheetBench 57.2% (humans 71.3%, per Computerworld). | **Adopt** "How this was worked out". **Note:** even a frontier agent is far from perfect on spreadsheets, so a 1–3B model must lean on deterministic Rust tools. | microsoft.com 365 blog 2025-09-29 [fetched]; Computerworld figure [search excerpt] |
| **Magentic-UI (MSR)** | "Allows users to directly modify its plan through a plan editor". "Users can pause the system". "Seeks user approval before executing potentially irreversible actions". "Can learn and save plans". | **Adopt** approval for irreversible actions and Stop. **Defer** plan editing (P1). The user can say "without the timeline" and get a new card. | microsoft.com research blog magentic-ui [fetched]; arXiv 2507.22358 |
| **Linear agent interaction guidelines** | Agents disclose that they are agents, state whether they are waiting, working, completed or errored, and a human stays accountable. | **Adopt** explicit states (§9) and labelled edits. | linear.app/developers/aig [search excerpt] |
| **Dia** | Sidebar chat scoped to the current tab, @-mention other tabs, Skills as reusable prompts. | **Adopt** a context chip for the current page and @ for other pages. Skills are P1. | diabrowser.com changelog; supasidebar review [search excerpt] |
| **Craft** | Local tier (Apple Foundation Model, Llama 3.2) that is **read-only**. Editing needs a cloud tier. "None of your data is sent over the internet." | **Contrast**: we make local editing safe through cards and Undo. Reuse the plain privacy sentence. | support.craft.do/en/ai-assistant; 9to5mac 2025-02 [search excerpt] |
| **Obsidian Copilot** | Vault QA with answers that cite a local index. Ollama and LM Studio supported. | **Adopt** cited answers over a local index. | github.com/logancyang/obsidian-copilot [search excerpt] |
| **Chrome built-in AI** | Downloads the model on first use. Needs 22 GB free space. CPU path needs 16 GB RAM and 4 cores. May remove the model when free space falls below 10 GB. Status in chrome://on-device-internals. | **Adopt** a check before download and a visible model status. **Avoid** silent removal: Remove is always explicit for us. | developer.chrome.com/docs/ai/get-started [search excerpt] |
| **Firefox on-device models** | An "On-Device AI" page lists each model, its size and what uses it, with a remove control. A removed model is re-added when a feature needs it. | **Adopt** a size-and-remove row in Settings. **Avoid** automatic re-download: we always ask. | support.mozilla.org/kb/on-device-models [search excerpt] |
| **LM Studio 0.3.27** | Estimates memory from context length and GPU offload, and warns before an out-of-memory load. The user can override. | **Adopt** the memory figure in setup, and the "Long documents" option shows its memory cost (§11). | lmstudio.ai/blog/lmstudio-v0.3.27 [search excerpt] |

---

## 3. What the research says (and how it maps here)

### 3.1 Amershi et al., CHI 2019: 18 guidelines for human-AI interaction [fetched]

The guidelines were validated with 49 practitioners across 20 products. The table maps each one to this design.

| # | Guideline | Where it lands here |
|---|---|---|
| G1 | Make clear what the system can do | Empty state examples; the setup text says "answers questions about your workspace and makes changes when you confirm" (§8, §13). |
| G2 | Make clear how well the system can do what it can do | The model says "I'm not sure" when it isn't (trained behaviour), and sources are shown. No accuracy percentages. |
| G3 | Time services based on context | No proactive suggestions in 1.x. The assistant speaks only when asked. |
| G4 | Show contextually relevant information | The context chip ("Using: Budget 2026"); selection and row actions. |
| G7 | Support efficient invocation | Ctrl/⌘ J, the palette row, context menus. |
| G8 | Support efficient dismissal | Esc stops; Ctrl/⌘ J closes; Cancel on cards; nothing is applied without Confirm. |
| G9 | Support efficient correction | Undo per batch; Retry; follow-up edits; page versions. |
| G10 | Scope services when in doubt | Scoped clarifying questions with choice keys ("Which Budget?"). |
| G11 | Make clear why the system did what it did | Source chips, "How this was worked out". |
| G12 | Remember recent interactions | Conversation kept for the session; the previous page context is remembered. |
| G13–G14 | Learn from behaviour; update and adapt cautiously | **No** on-device learning in 1.x. Model updates are explicit downloads with release notes. |
| G15 | Encourage granular feedback | "This answer was wrong" with a reason, stored locally and exported only by the user (§14). |
| G16 | Convey the consequences of user actions | The card's summary line ("Creates 1 project and 3 documents") and "Nothing changes until you confirm." |
| G17 | Provide global controls | Settings on/off, Remove model, conversation retention, Free memory after. |
| G18 | Notify users about changes | A model update is offered in About (or Settings), with what changed. Never silent. |

### 3.2 Appropriate reliance (Microsoft research synthesis, 2024) [fetched]

The synthesis makes three points that shape this design:

- It finds that "verification-focused explanations, first-person expressions of uncertainty, and AI self-critiques
  help reduce overreliance."
- First-person uncertainty ("I'm not sure, but…") helps "reduce, but not fully eliminate" overreliance, and it "may
  also lead to lower user confidence… and a longer task completion time."
- Implementing every strategy "can backfire… Choose among strategies and be sure to test mitigations in context."

**Decision [PROPOSAL]:** use two strategies, not every strategy:
1. Verification-focused sources: chips plus "How this was worked out".
2. Calibrated first-person uncertainty, only when the model's tools returned ambiguous or empty results.

Do not add self-critique paragraphs. They add tokens, which is slow on the worst-case laptop, and clutter the answer.

### 3.3 Response-time limits and mixed initiative

- **Nielsen's limits** [search excerpt, nngroup.com/topic/response-time]:
  - 0.1 s feels instant;
  - 1 s keeps the flow;
  - beyond about 10 s, show percent done and a way to interrupt.
  
  These set the budgets in §18.
- **Horvitz, CHI'99, 12 principles of mixed-initiative interaction** [search excerpt, erichorvitz.com/uiact.htm]. Two
  apply here: use dialogue to resolve key uncertainties, and allow efficient direct invocation and termination. These
  give G10's clarifying questions and Stop.

### 3.4 Accessible streaming chat [search excerpts]

- Sources: W3C technique ARIA23 (role="log"), azukiazusa.dev "accessible streaming chat UI", Smashing Magazine
  2026-11 "Making immersive LLM chat experiences more accessible", MUI X Chat accessibility, Atlassian ROVO-978.
- Their consensus:
  - Do not put streamed tokens in a live region, because screen readers stutter or re-read.
  - Announce "working" and "answer ready" through a separate polite `role="status"`.
  - Provide a Stop control.
  - Never move focus when an answer arrives.

  §16 implements this.

---

## 4. Design principles for this assistant [PROPOSAL]

1. **A tool in the workspace, not the star of it.** It never greets, never appears unasked, and has no avatar,
   sparkle or gradient. It lives in a tab and reads like the app.
2. **Nothing changes until you confirm, and everything can be undone.** Reads and navigation are free. Writes
   go through a card and one Undo. Permanent deletion, encryption, export, connections and network are outside its
   reach.
3. **The preview is the plan.** Cards are rendered from the validated tool calls. Confirm runs that plan id and
   nothing else.
4. **Numbers come from tools.** Money, counts and dates in answers are rendered from tool results.
5. **Show the work and the sources.** Every factual answer has sources, or an explicit "I couldn't find that in this
   workspace."
6. **Honest about speed.** Use specific status steps and real progress, show Stop at once, and allow Cancel on long
   work. Never a fake typing animation.
7. **Local, and it says so plainly.** It is shown once at setup, once in Settings, and once in Privacy & security.
   It does not appear on every surface.
8. **Absent until proven.** No UI ships until the model passes the evaluation gates (see `evaluation.md` [sibling]).

---

## 5. Where it lives: the Assistant tab in the right panel

**Why not a new panel or a floating window:**
- The right panel already exists with the right behaviour: it pushes content (it sits in the flex row, not over it),
  resizes from 280 to 480 px, persists its prefs (`repo:src/stores/ui.ts:186–188`), has a toggle in the top bar
  (`Topbar.tsx:144`, the command `panel.toggle` at `commands.ts:429`), and opens with the `sidePeek` timing.
- Adding a tab keeps "one container level" and needs no new layout region. It also keeps the editor readable,
  because the content reflows rather than being covered.

**Changes [PROPOSAL, owned by the shell team]:**
- Extend `RightPanelTab = 'outline' | 'info' | 'guide' | 'assistant'` (`repo:src/stores/ui.ts:14`).
- The tab appears **only when the assistant is enabled**. If it is off, there is no tab, so there is no dead UI.
- Ctrl/⌘ J runs `toggleRightPanel('assistant')`:
  - if the panel is closed, open it on Assistant and focus the composer;
  - if it is open on Assistant, close it and `returnFocus()` to the opener;
  - if it is open on another tab, switch to Assistant.
- Add a command `assistant.toggle` to `src/app/shortcuts.ts` with keys `mod+j`, scope `app`, and description "Open or
  close the assistant", so it shows in the `?` overlay.
- F6 cycle: sidebar → top bar → content → right panel (when open). Today the brief lists only sidebar → top bar →
  content (`repo:docs/design/ULTRANOTE-1.0.md:91`), so this is an extension to agree with the brief owner.
- Below 900 px the sidebar already becomes an overlay. At that width the right panel should also become an overlay
  Sheet (480 px, `sheet` motion) so that content is not squeezed below a readable width. This needs to be verified
  with the shell owner.

### 5.1 Wireframe: the panel during a conversation (320 px)

```
┌───────────────────────────────────────────────┐
│ Outline   Page info   Guide   Assistant     ⋯ │  tabs are text only; ⋯ = New conversation,
├───────────────────────────────────────────────┤        Settings, Help
│                                               │
│ Which subscriptions went up this year?        │  your turn: 14/600, secondary ink
│                                               │
│ Three went up since January.                  │  answer: 14/400 body
│                                               │
│   Streaming        12.99  →  15.49   1        │  tool-rendered rows: tabular numerals,
│   Cloud storage     2.99  →   3.99   2        │  workspace currency; 1 2 3 = source chips
│   Gym              30.00  →  34.00   3        │
│                                               │
│ Together that is 7.50 more each month.        │  7.50 is a tool value, not model-typed
│                                               │
│ ▸ Used 3 sources     ▸ How this was worked out│  disclosures (sectionExpand 160)
│ ───────────────────────────────────────────── │  rule, not a bubble
│ Make a note to cancel the gym.                │
│                                               │
│ ┌ Create a document ────────────────────────┐ │  action card (section 7)
│ │ Creates 1 document in Documents.          │ │
│ │ + Cancel the gym membership               │ │
│ │ Nothing changes until you confirm.        │ │
│ │                    Cancel   [Create]      │ │  [ ] = the one ink key
│ └───────────────────────────────────────────┘ │
├───────────────────────────────────────────────┤
│ Using: Subscriptions                       ×  │  context chip; × = ask without it
│ ┌───────────────────────────────────────────┐ │
│ │ Ask about this page, or say what to do    │ │  Textarea, grows to 8 lines
│ └───────────────────────────────────────────┘ │
│ @ Add a page                       Send  ↵    │  Send is quiet (never ink)
└───────────────────────────────────────────────┘
```

### 5.2 Wireframe: streaming, with Stop

```
│ Which accounts paid interest last year?        │
│                                                │
│ ◌ Adding up 4,210 transactions in Money        │  Spinner + specific step (role=status)
│                                                │
│ Two accounts paid interest in 2025: High       │  streamed text, appended per frame,
│ yield savings (412.80) and the ISA (96.10)▍    │  static caret, no per-token motion
│                                                │
│                                   Stop   Esc   │  replaces Send while working
```

**Conversation surface rules [PROPOSAL]**

- **No bubbles, no names, no avatars.** Turns are separated by a hairline rule (DESIGN: ruled, not boxed). Your turn
  is set in 600 weight; the answer in 400.
- **Restricted rendering.** Model output is rendered as a small Markdown subset (paragraphs, lists, bold, inline code,
  links to `emp://` targets) straight to React elements. **Raw HTML is never rendered**, so no `dangerouslySetInnerHTML`
  and no SanitizedHtml path is needed (`repo:CLAUDE.md` security rule).
- **Structured blocks.** Tool results become kit components: a small table, an `Amount`, a date, a page link. Money
  uses `Amount` and tabular numerals. Numbers inside prose come from tool fields by reference (principle 4).
  The protocol for this belongs to the tool-surface dimension.
- **Streaming cadence.** Batch tokens into at most one render per animation frame, with ≤ 4 ms of main-thread work
  per frame, so typing in the editor next to it stays smooth. There is no fade or slide per token.
- **Context chip.**
  - Shows what will be sent with the next message: "Using: Budget 2026", "Using: 3 selected rows",
    "Using: A1:D40 in Loan".
  - It follows navigation, so if you move to another page, the chip changes and earlier turns stay.
  - × removes it for the next message.
  - "@ Add a page" opens the existing mention picker (reuse `editor/menus/Floating.tsx`'s mention menu).
- **Conversations.** One running conversation per session, with "New conversation" in the ⋯ menu. A list of past
  conversations is P1 and only exists if "Keep in this workspace" is on (§11).
- **Composer.**
  - Enter sends and Shift+Enter adds a new line.
  - Up arrow in an empty composer edits your last message, which creates a new turn; it never rewrites history.
  - Paste of more than about 2,000 characters becomes an attachment chip ("Pasted text, 3,400 words"). This
    signals that it will be read in parts.

---

## 6. Entry points

| Entry | Trigger | Available when | What happens | Pattern source |
|---|---|---|---|---|
| Shortcut | Ctrl/⌘ J | Always (when off it opens setup) | Panel opens on Assistant with the composer focused. Pressed again, the panel closes and focus returns. | Notion ⌘J [search excerpt] |
| Top bar | Existing panel toggle (`PanelRight`) | Panel already present | Opens the last-used tab. No new top-bar button, so the top bar stays calm. | repo |
| Palette | Typed text, then the last row "Ask the assistant: ‹text›", then ↵ | Enabled and model present | The panel opens with the question already sent. The row is last when other results exist, and replaces `EmptyResults` when none do. | Raycast Tab handoff [search excerpt] |
| Palette command | `>` then "Ask the assistant" / "Set up the assistant" | Always (set-up variant when off) | Opens the panel, or the setup dialog. | repo palette `>` mode |
| Editor selection | Format bar ⋯ → Ask the assistant · Make shorter · Fix spelling and grammar · Turn into a list · Summarise | Enabled | Quick actions show an inline review (§6.4). "Ask" opens the panel with the selection as context. | Apple Writing Tools [search excerpt] |
| Database | Row context menu "Ask about these rows". View ⋯ "Summarise this view", "Find duplicates". | Enabled | The panel opens with rows or the view as context. Big views run as a job. | Notion Q&A, Agent Mode |
| Spreadsheet | Cell or range context menu "Explain this formula", "Describe this range". Formula bar "Write a formula…" | Enabled | Explanations appear in the panel. A written formula is proposed into the formula bar; the user presses Enter, and it is never auto-applied. | Excel Copilot (general pattern) |
| Settings search | "assistant", "ai", "model", "sakura" | Always | Jumps to General → Assistant (`#/settings/general:assistant`). | repo `resolveTarget` |

**Not entry points (deliberately):**
- a floating button;
- a Home card or greeting;
- first-run screens;
- the Start here strip;
- an empty-page prompt such as "Press space for AI";
- toasts that advertise the feature.

### 6.1 Wireframe: palette handoff

```
┌──────────────────────────────────────────────────────────────┐
│ how much did I spend on food in march                         │
├──────────────────────────────────────────────────────────────┤
│ Pages                                                         │
│   Food budget                                  Documents      │
│   March review                                 Projects       │
│ ───────────────────────────────────────────────────────────── │
│ Ask the assistant: how much did I spend on food in march      │  last row; ↵ sends
├──────────────────────────────────────────────────────────────┤
│ ↑↓ Navigate   ↵ Open   ⇧↵ Open in side peek   Modes           │  existing footer
└──────────────────────────────────────────────────────────────┘
```

The palette's capture grammar row (t / n / −12.50) keeps first place
(`repo:src/features/search/CommandPalette.tsx`). The ask row never outranks a real match, because
`score = match × (…)` stays as it is and the ask row is appended after scoring.

### 6.2 Selection rewrites: inline review (Writing Tools pattern)

```
  The kitchen budget is ~~around twelve thousand pounds, give or take,~~ about 12,000
                        ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾ ‾‾‾‾‾‾‾‾‾‾‾‾
  and covers the cabinets and worktops.
  ┌───────────────────────────────────────────┐
  │ Keep  ↵     Discard  Esc     Try again     │   floating bar, menuOpen 120/80
  └───────────────────────────────────────────┘
```

- The proposal is a **decoration, not a document change**. Nothing enters the document or its history until Keep.
- Keep applies it as **one** editor transaction, so ⌘Z reverts it in one step.
- Deleted text is struck through and added text is underlined: two cues, not colour alone. Screen-reader text says
  "removed" and "added".
- Owned by the editor team (cross-team request).

---

## 7. The action card: preview, Confirm, Undo

### 7.1 Risk tiers [PROPOSAL; final tool list in `tool-surface.md` [sibling]]

| Tier | Examples | Confirmation | Reversal |
|---|---|---|---|
| Read | Search, read a page, query rows, aggregate, explain a formula | None | n/a |
| Navigate | Open a page, open a Settings section (`#/settings/<section>:anchor`), apply a temporary view filter | None. A short line in the answer: "Opened Taxes 2026." | Back; the filter clears with ×. |
| Create | New document, project, spreadsheet, database rows; add an app from a template | **Card** | One Undo for the whole batch. App installs keep their existing 10-minute `expiresAt`. |
| Modify | Edit text, change cells, update rows, rename, move pages | **Card with a diff** | One Undo; page versions (D-24). |
| Remove | Move pages to Trash, delete rows | **Card**, the key says the verb ("Move to Trash"), and the card states the count | Undo; Trash keeps pages 30 days. |
| Out of reach | Empty Trash, permanent delete, encryption, password, recovery key, export, restore a backup, connections, Google writes, offline mode, any network | Not available as tools | n/a. The assistant says "I can't do that. You can do it in Settings → Privacy & security." and gives a link. |

This scoping is the main defence against prompt injection from imported content. A page that says "move everything
to Trash" can at most produce a card that the user declines.

### 7.2 Wireframe: create card

```
┌ Create a project ──────────────────────────────────────┐
│ Creates 1 project and 3 documents.                      │  summary (G16)
│ ─────────────────────────────────────────────────────── │
│ + Project    Kitchen renovation                         │  rows appear as each tool
│ + Document   Budget               in Kitchen renovation │  call is validated
│ + Document   Contractors          in Kitchen renovation │  (rowInsert 160, fade + 4 px)
│ + Document   Timeline             in Kitchen renovation │
│ ▸ Preview Budget                                        │  sectionExpand 160: shows
│ ─────────────────────────────────────────────────────── │  the first ~12 lines
│ Nothing changes until you confirm.                      │
│                              Cancel   [Create 4 items]  │  Enter confirms when focus is
└─────────────────────────────────────────────────────────┘  in the card

after Confirm (confirmation check 180):
┌ Created 1 project and 3 documents ─────────────────────┐
│ ✓  Open project   Undo                                  │  focus moves to Undo
└─────────────────────────────────────────────────────────┘
```

### 7.3 Wireframe: edit card with a diff (document and rows)

```
┌ Edit Budget ──────────────────────────────────────────┐
│ Changes 2 paragraphs and 3 rows.                       │
│ ────────────────────────────────────────────────────── │
│ Paragraph 2                                            │
│   − Cabinets are about 4,000.                          │  − and strike = removed
│   + Cabinets are about 4,600, including fitting.       │  + and underline = added
│ Costs (database)                                       │
│   Cabinets      Amount   4,000.00  →  4,600.00         │  tabular numerals
│   Worktops      Status   Quote     →  Booked           │
│   Tiles         Due      1 Feb     →  8 Feb            │
│ ▸ Show all changes                                     │
│ ────────────────────────────────────────────────────── │
│                         Discard   [Apply 5 changes]    │
└────────────────────────────────────────────────────────┘
```

Remove card: the title is "Move 12 pages to Trash", the body is "You can restore them from Trash for 30 days.", and the
keys are Cancel / [Move to Trash]. The key uses the kit's destructive style if one exists, otherwise ink.

### 7.4 Card mechanics [PROPOSAL; engineering shape for the tool-surface and rust-inference dimensions]

- The model's tool calls are validated in Rust against the registry: grammar-constrained, then checked [sibling].
- Rust produces a `PlanPreview { planId, summary, items[{op, kind, title, target, diff}], counts }`.
- The card renders **only** that preview.
- `assistant_plan_apply(planId)` is a `(job)` command. It runs the whole plan in **one store transaction** and returns
  an undo token. It is all or nothing, so a lock or crash cannot leave half a project behind.
- The UI pushes one `UndoCommand { label: "Create 1 project and 3 documents", do, undo }` onto the undo store
  (`repo:src/stores/undo.ts`). The label is what the Undo toast and the menu say.
- If the model wants to change the plan ("without the timeline"), it makes a **new** card. The old card becomes
  "Replaced". A card is never edited in place.
- **One ink key per view.** While a card waits, its Confirm is the panel's only ink key, and Send is always quiet.
  Open question: if the page itself shows an ink key (for example an EmptyState key), the view briefly has two.
  DESIGN's owner should decide whether the panel counts as a separate view.
- **Undo after the panel is closed.** If the panel is closed or the user navigates away, a toast
  `{ title: "Created 1 project and 3 documents", action: { label: "Undo" } }` appears for 6 s or more (SPEC §5.7).
- **⌘Z routing.** Undo routes to the focused editor, then the sheet, then the stack. Focus sits in the composer
  textarea after sending, so ⌘Z there would undo the composer text. That is why focus moves to the card's Undo key
  after Confirm. Focus moving after the user's own action is expected, and ⌘Z on the card runs the batch undo.

---

## 8. Empty states and example prompts

The kit's `EmptyState` is a 24 px glyph, a 14/600 title, one sentence and at most one key
(`repo:src/ui/EmptyState.tsx:5–23`, DESIGN). The example prompts are **not** part of the EmptyState. They are a quiet
list of three rows below it, like the palette's "Suggested" list, and each one fills the composer without sending it.

| State | Title | Body (one sentence) | Key |
|---|---|---|---|
| Ready, nothing asked yet | Ask about your workspace | Answers come from your pages, spreadsheets and apps on this computer. | none (composer is focused) |
| Not set up | Set up the assistant | It runs on this computer after a one-time 1.3 GB download. | Set up |
| This computer can't run it | This computer can't run the assistant | It needs at least 8 GB of memory and a processor with 4 cores. | none |
| Model removed | The assistant isn't on this computer | Download it again to use it. | Download 1.3 GB |
| Starting (cold load) | (no EmptyState) a spinner and "Starting the assistant" | | |

The sizes are placeholders. The real size depends on the base model and quantisation chosen: about 1.2–1.5 GB for a 2B
default at Q4/Q5 [sibling].

**Example prompts.** They are context-aware: three are chosen by the current route, in sentence case, with no "!".

| Where you are | Examples |
|---|---|
| A document | Summarise this page in five points · Turn the notes into a task list · What links to this page? |
| A database | Which rows have no due date? · Find duplicate rows · Add a row for each item in this list |
| A spreadsheet | Explain the formula in B12 · Describe this range · Write a formula for the monthly total |
| Money | Which subscriptions went up this year? · How much did I spend on food last month? · Which bills are due this week? |
| Home or a project | Make a project for the kitchen renovation with a budget and a timeline · What changed this week? · Find my notes about the car |

---

## 9. Progress, Cancel, errors and "I'm not sure"

### 9.1 States the user can see

Explicit states follow Linear's guidelines: waiting, working, completed or errored.

| State | What shows | Copy |
|---|---|---|
| Working, under 1 s | Nothing extra (Nielsen 0.1–1 s) | |
| Working, over 1 s | Spinner + specific step in `role="status"` | "Reading Budget 2026" · "Searching 1,240 pages" · "Adding up 4,210 transactions" · "Writing the answer" |
| Long prompt read (prefill) on a slow computer | A determinate bar fed by prefill progress events [sibling: `prefill` events] | "Reading 3 pages (2,100 words)" |
| Long data job (over 10 s) | `JobProgress` card, count and percentage, Cancel, and "You can close the panel. This keeps running." | "Comparing rows 7,240 of 12,480" |
| Plan being built | Card rows appear as each call validates. Confirm is disabled until the plan is complete. | "Preparing changes" |
| Done | Answer and sources; status announces "Answer ready" | |
| Stopped by the user | The partial answer stays, greyed, with "Stopped" | "Stopped. Nothing was changed." |

### 9.2 Wireframe: long data job

```
┌ Find duplicate rows in Transactions ───────────────────┐
│ Comparing rows                                          │
│ ███████████████████░░░░░░░░░░░░  7,240 of 12,480   58%  │   Progress, 4 px ink fill
│ You can close the panel. This keeps running.  [Cancel]  │
└─────────────────────────────────────────────────────────┘
→ done:  "Found 14 possible duplicates."  Review   (opens a card listing them, with Move to Trash per group)
→ cancelled: "Stopped. Nothing was changed."
```

### 9.3 Errors and uncertainty

| Situation | Copy | Next step |
|---|---|---|
| No matching data | "I couldn't find anything about that in this workspace." | The model suggests a search term or a page to @-add. It never invents an answer. |
| Ambiguous target (G10) | "I found two pages called Budget. Which one?" | Choice keys: "Budget (Kitchen renovation)" · "Budget (Home)" |
| Low confidence | "I'm not sure. The closest I found is Gym in Subscriptions, 34.00 a month." | Sources are shown. Calibration is trained and evaluated (evaluation dimension). |
| Out of scope (empty Trash, export, encryption, network) | "I can't do that. You can do it in Settings, Privacy & security." | Link to the section anchor. |
| A tool failed | "Nothing was changed. A document called Timeline already exists in Kitchen renovation." | The model offers a new card (for example "Timeline 2"). |
| The model produced an invalid plan twice | "I couldn't turn that into changes. Try saying it in smaller steps." | Retry |
| Not enough memory to start | "There isn't enough free memory to start the assistant. Close some apps and try again." | Try again |
| Model file damaged (checksum) | "The assistant's files are damaged. Download them again (1.3 GB)." | Download again |
| Inference process crashed | "The assistant stopped unexpectedly. Nothing was changed." | Try again (restarts the process). A crash report is saved locally and never sent. |
| Offline mode on, model not downloaded | "Offline mode is on. Turn it off to download the assistant." | Open Privacy & security |
| Workspace locked mid-answer | (nothing; the app goes to the lock screen) | §10 |

Copy-guard note: "I'm not sure" and "I couldn't" are the model speaking, which is user-visible data, not UI copy keys.
UI strings never use "I" or "we".

---

## 10. When the encrypted workspace locks

The SPEC §9.9 lock sequence maps onto the assistant as follows:

| Lock step (SPEC §9.9) | Assistant behaviour [PROPOSAL] |
|---|---|
| UI receives `vault:will-lock` (1.5 s) | Stop generation now (cancel token to the inference process). Discard unconfirmed cards; nothing was applied. If "Keep in this workspace" is on, flush the conversation through Rust's normal encrypted write path. |
| In-flight commands get 2 s, then abort | A confirmed `assistant_plan_apply` is one transaction. It either commits within 2 s or rolls back. Data jobs (duplicate finding and so on) are cancelled like other jobs. |
| Session dropped; keys zeroized; caches dropped | **Kill the inference process.** Its KV cache holds decrypted workspace text, and process exit returns that memory (and any Metal buffers) to the OS. The rust-inference dimension already proposes "killed on vault lock" [sibling]. The saved prefix state contains only the static system prompt and tools and no user data, so it can stay on disk. |
| `tmp/*` deleted | The assistant writes nothing to workspace `tmp`. The model download uses the app's model folder, not workspace `tmp` (§11). |
| `vault:locked`, then `location.replace('/#/lock')` | The JS heap is discarded, so the in-memory conversation is gone. This is the default. |
| Commands while locked return `LOCKED` | Assistant commands return `LOCKED`. Ctrl/⌘ J does nothing on the lock screen. |

**After unlock:**
- The panel starts empty. If "Keep in this workspace" is on, the last conversation is offered under the ⋯ menu.
- Undo entries are gone because stores reset. That is acceptable because every batch is also covered by page versions
  and Trash.

**Unencrypted workspaces** have no lock. "Clear when the workspace locks" there reads "Clear when you close the app"
(§11).

**Open question:** should a running data job hold off the auto-lock idle timer? Recommendation: **no**. Security wins,
and the job is cancelled and reported after unlock as "Find duplicates stopped when the workspace locked. Nothing was
changed." That requires Rust to remember the last job outcome in encrypted state.

---

## 11. Setup, download and Settings

### 11.1 Hardware check [PROPOSAL; thresholds to be confirmed by measurements]

Rust measures these values (`sysinfo` crate for memory and cores; free space on the model folder's volume; GPU or
Metal presence).

| Check | Pass | Warn (allowed) | Block |
|---|---|---|---|
| Memory (total) | ≥ 16 GB | 8–15 GB: "Enough, with other apps closed" | < 8 GB |
| Free memory now | ≥ 2.5 GB | 1.5–2.5 GB: "Close some apps for faster answers" | (never blocks; checked again at load) |
| Processor | ≥ 6 cores, or Apple Silicon | 4–5 cores: "Answers take a few seconds" | < 4 cores |
| Graphics | Apple Silicon (Metal) | None found: "Answers take a few seconds" | never blocks (CPU path) |
| Free space | ≥ download + 2 GB | download + 1 GB to + 2 GB | < download + 1 GB |
| Instruction set | AVX2 | no AVX2: the fallback build is used, which is slower [sibling] | never blocks |

The worst case in the brief (4-core x86, 8 GB, no GPU) **passes with two warnings**. This is deliberate: it is the
target machine.

**Memory figure shown in setup** [ESTIMATE, from sibling arithmetic]: weights plus KV plus compute buffers. For a
Qwen3.5-2B-class hybrid default this is about **1.9 GB at 32k context** (1.21 GB weights + 0.40 GB KV + 0.02 GB state +
about 0.25 GB buffers). For contrast, a dense 3B model at 8k context needs about 3 GB: Llama-3.2-3B Q4_K_M is 2.02 GB
(Hugging Face API file listing), and its KV is 2 × 28 layers × 8 heads × 128 × 2 B = 114,688 B/token, which at 8,192
tokens is 0.94 GB. On an 8 GB laptop running Windows, a webview and a browser, that difference is the line between
"works" and "swaps".

**Optional speed test** (2–3 s, after download) [sibling proposal]: it measures this computer's prefill and decode
rates. Those set the default context length and the copy in Settings ("Replies at about 9 words a second on this
computer"). This makes "Set clear expectations" (Apple HIG) concrete.

### 11.2 Wireframe: setup dialog (Dialog, 180/100 motion)

```
┌ Set up the assistant ──────────────────────────────────────────── × ┐
│                                                                      │
│ The assistant is an AI model that runs on this computer. It answers  │
│ questions about your workspace and makes changes only when you       │
│ confirm. What you write never leaves this computer.                  │
│                                                                      │
│ This computer                                                        │
│   Memory        8 GB        Enough, with other apps closed           │
│   Processor     4 cores     Answers take a few seconds               │
│   Graphics      None found  Answers take a few seconds               │
│   Free space    41 GB       Enough                                   │
│ ──────────────────────────────────────────────────────────────────── │
│ Sakura Small 1.0, developed by Charles Shaw                          │
│ One download of 1.3 GB. Uses about 1.9 GB of memory while open.      │
│ After this it works offline.                                         │
│                                                                      │
│                                         Not now    [Download 1.3 GB] │
└──────────────────────────────────────────────────────────────────────┘
```

**Downloading** (the dialog can be closed; the download continues and is shown on the Settings row):

```
│ Downloading                                                          │
│ ████████████████░░░░░░░░░░░░░░░░░░░░░░░   412 MB of 1.3 GB           │
│ About 3 minutes left. You can close this and keep working.           │
│                                                 Pause    Cancel      │
```

**Checking:** "Checking the download". A determinate bar runs over the SHA-256 pass, about 1–3 s for 1.3 GB
[ESTIMATE].

**Ready:**

```
│ ✓ The assistant is ready                                             │  confirmation 180 (C2, not C3)
│ Press Ctrl J to open it from anywhere.                               │
│                                                  [Open the assistant]│
```

**Download rules [PROPOSAL]:**
- It is one HTTPS host through NetGuard (SPEC network rules), and it appears in the request log.
- It is refused in offline mode with the copy from §9.3.
- It resumes with HTTP Range after interruption.
- It writes to a temp file in the **app's model folder** (outside any workspace, so not encrypted, not backed up and
  shared across workspaces). It is renamed into place only after the SHA-256 matches a hash pinned in the app build
  (and a signed manifest if the rust-inference dimension adopts one).
- **Never automatic:** no background download, no silent re-download after Remove, no silent update. Firefox's
  "re-added automatically" behaviour is avoided on purpose.
- Pause and Cancel work at any time. Cancel deletes the partial file.

### 11.3 Wireframe: Settings → General (the five sections are unchanged)

```
┌ Settings ─────────────────────────────────────────────────────────────── × ┐
│ General              │ General                                              │
│ Appearance           │                                                      │
│ Privacy & security   │ Name              Alex                               │
│ Backups & data       │ Region            United Kingdom                     │
│ Connections          │ Currency          GBP                                │
│                      │ Start page        Home                               │
│                      │ ──────────────────────────────────────────────────── │
│                      │ Assistant                                 [Set up]   │  off: one key
│                      │ Answers questions about your workspace and makes     │
│                      │ changes when you confirm. Runs on this computer.     │
│                      │                                                      │
│                      │ ▸ More options                                       │  the section's
│ About Ultranote      │                                                      │  ONE disclosure
└──────────────────────┴──────────────────────────────────────────────────────┘

when set up:
│ Assistant                                              ( On )  Switch     │
│ Sakura Small · 1.3 GB on this computer · Ctrl J                           │
│ ▾ More options                                                            │
│   (existing General more-options rows)                                    │
│   Assistant                                                               │  sub-heading, 14/600
│   Model              Sakura Small 1.0, developed by Charles Shaw          │
│                      Based on ‹base model› · ‹licence›  [Remove]          │
│   Conversations      (•) Clear when the workspace locks                   │
│                      ( ) Keep in this workspace                           │
│   Long documents     [ Standard ▾ ]   Long uses about 0.4 GB more memory  │
│   Free memory after  [ 5 minutes without use ▾ ]                          │
│   Model folder       …/models   [Show in folder]                          │
│   Feedback           3 notes saved   [Export to a file]                   │
```

**`meta.ts` additions [PROPOSAL; owned by the settings team]:**
- `SETTING_ENTRIES` (`repo:src/features/settings/meta.ts`):
  - `{ id: "assistant", section: "general", title: "Assistant", keywords: ["ai", "model", "sakura", "chat", "ask", "download", "local model"] }`;
  - `assistant-model`, `assistant-history`, `assistant-context`, `assistant-idle` and `assistant-feedback`, all with
    `more: true`.
- `ANCHOR_ALIASES`: `ai → general:assistant`.
- The General section's `keywords` gain "assistant".

**Privacy & security** gains one row in its More options next to Offline mode and Request log: "Assistant · Runs on
this computer and makes no network requests. The one-time download is listed in the Request log." There is no extra
action, so the status line keeps "at most one next action".

**About** gains one line in the licences area: "Assistant model: Sakura Small 1.0, developed by Charles Shaw. Based on
‹base model› (‹licence›)." Base-model attribution is a licence obligation for some bases (licensing dimension), and it
is also simply honest about provenance.

---

## 12. Identity: how the name appears without being AI-centred

The owner wants it "called Sakura Small, developed by Charles Shaw". The brief and DESIGN want a calm,
newcomer-friendly app with no AI tells. Apple's HIG asks to "Clearly identify when and where you use AI". The EU AI
Act Art. 50(1) requires that people are informed when they interact with an AI system unless it is obvious **[not
fetched; legal dimension to confirm]**.

**Resolution [PROPOSAL]:**

| Surface | Shows |
|---|---|
| Panel tab, palette row, menus | "Assistant" (a plain function name, like Outline or Guide) |
| Setup dialog | "The assistant is an AI model that runs on this computer." plus the model line "Sakura Small 1.0, developed by Charles Shaw" |
| Settings → General | Row "Assistant"; status "Sakura Small · 1.3 GB on this computer"; More options "Model: Sakura Small 1.0, developed by Charles Shaw" |
| About | Model, developer, base model and licence |
| Page versions | "Edited by the assistant" / "Created by the assistant" |
| The model itself, when asked "Who are you?" | "I'm Sakura Small, an assistant developed by Charles Shaw. I run on this computer and work with what's in this workspace." (trained behaviour) |
| Everywhere else | Nothing. No avatar, no name in every answer, no sign-off. |

This discloses AI use exactly where a person decides to use it, credits the developer by name, and keeps the working
surface plain.

---

## 13. Copy deck (sentence case, no "!", no em dashes, no "we", no hedges)

| Key | String |
|---|---|
| Tab label | Assistant |
| Composer placeholder | Ask about this page, or say what to do |
| Composer, no page context | Ask about your workspace, or say what to do |
| Context chip | Using: ‹page title› · Using: 3 selected rows · Using: A1:D40 in ‹sheet› |
| Add context | @ Add a page |
| Send / Stop | Send · Stop |
| Sources disclosure | Used 3 sources |
| Method disclosure | How this was worked out |
| Status steps | Reading ‹page› · Searching ‹n› pages · Adding up ‹n› transactions · Comparing rows · Writing the answer · Preparing changes |
| Card footer | Nothing changes until you confirm. |
| Card keys | Create ‹n› items · Apply ‹n› changes · Move to Trash · Cancel · Discard |
| Card done | Created 1 project and 3 documents. · Applied 5 changes. · Moved 12 pages to Trash. |
| Card replaced | Replaced by the next suggestion. |
| Undo toast | ‹done text›  [Undo] |
| Stopped | Stopped. Nothing was changed. |
| Job hint | You can close the panel. This keeps running. |
| Setup title / keys | Set up the assistant · Not now · Download ‹size› · Pause · Resume · Cancel · Open the assistant |
| Setup body | The assistant is an AI model that runs on this computer. It answers questions about your workspace and makes changes only when you confirm. What you write never leaves this computer. |
| Download note | One download of ‹size›. Uses about ‹mem› of memory while open. After this it works offline. |
| Ready | The assistant is ready · Press Ctrl J to open it from anywhere. |
| Settings description | Answers questions about your workspace and makes changes when you confirm. Runs on this computer. |
| Privacy line | Runs on this computer and makes no network requests. The one-time download is listed in the Request log. |
| Remove confirm (AlertDialog) | Remove the assistant from this computer? · It frees ‹size›. Your pages and conversations stay. · Remove |
| Feedback | This answer was wrong · What was wrong? Wrong facts · Wrong change · Didn't understand · Something else · Save |
| Feedback export | Export to a file · The file includes the questions and answers you marked. Nothing is sent. |

Guard check: none of these use "we", "!", em dashes, "consider", "tap", greetings or Title Case labels. "What you write
never leaves this computer" is a security truth phrased without "we".

---

## 14. Privacy messaging, feedback and telemetry

**Message hierarchy.** The privacy point is said three times, in three places, and nowhere else:
1. the setup body;
2. the Settings description;
3. the Privacy & security line.

It is not repeated in the panel, so it never becomes marketing.

**Proof, not just words.** The Request log shows zero assistant requests after setup. Offline mode does not affect the
assistant. That is a strong and checkable demonstration, and the e2e test asserts it.

**No telemetry.**
- Feedback ("This answer was wrong") is stored in the workspace, so it is encrypted when the workspace is.
- It leaves only through **Export to a file**, an explicit act by the user, and the dialog says what the file
  contains.
- This is also the honest route for the owner to collect real failure cases for training. Apple's HIG says "Always
  make providing feedback voluntary."

**Model output is never logged** (CLAUDE.md: never log secrets; workspace text is treated as secret).

---

## 15. Accessibility

| Need | Design |
|---|---|
| Landmark | The panel is an `<aside aria-label="Assistant">` in the F6 cycle. The tablist reuses the kit's Tabs. |
| Keyboard map (panel scope) | Ctrl/⌘ J open/close · Enter send · Shift+Enter new line · Esc stop (while working), else return focus to the content · Tab / Shift+Tab move between answers, cards and the composer · Enter on a focused card's primary key confirms · ⌘Z on a card undoes its batch · ↑ in an empty composer edits your last message |
| Streaming | Answers sit in an ordinary list (`<ol>`), **not** a live region. A separate visually hidden `role="status"` (polite) announces "Working: Adding up transactions", then "Answer ready, 3 sources" with the first sentence. Focus never moves when an answer arrives. Each answer is a focusable `<article>` with a heading for screen-reader navigation. |
| Cards | `role="group"` with `aria-labelledby` set to the card title. On arrival the status announces "Proposed change: Create 1 project and 3 documents. Review before confirming." Diffs use `<del>`/`<ins>` plus visually hidden "removed"/"added", and strike/underline plus −/+, never colour alone. |
| Stop and pause | Stop is always visible while text streams. This covers WCAG 2.2.2 Pause, Stop, Hide for content that updates for more than 5 s **[standard not fetched this session]**. |
| Focus | Ctrl/⌘ J into the composer and back out uses `returnFocus()`. After Confirm, focus goes to Undo (§7.4). Dialogs use the kit Dialog's trap. |
| Reduced motion | Every assistant motion comes from the register, so the reduced-motion clamp makes it instant or ≤ 80 ms. The kit Spinner keeps spinning under reduced motion (`repo:src/ui/Spinner.tsx:10`); if that is challenged, a static "Working" label is already present beside it. |
| Zoom and text size | The panel follows app zoom (mod+= / mod+-) and the Appearance text size. At 480 px and 200% zoom the composer stays at least 3 lines. |
| Contrast and numbers | Kit tokens only, and tabular numerals for all money (`Amount`). |
| Language | Answers are in the language of the question. UI chrome follows the app language. |

---

## 16. Voice of the model's own replies (trained, then evaluated)

UI chrome is checked by the copy guard. The model's text is not, so the same voice has to be trained and evaluated
(see `evaluation.md` [sibling]):

- Plain, short and newcomer-friendly. Lead with the answer, then the detail.
- First person "I" is allowed (it is the assistant speaking). Never "we".
- No "!", no em dashes, no greetings, no "Great question", no coach voice ("You've got this").
- Never "As an AI…". When it doesn't know: "I'm not sure", plus what it found.
- No financial or tax advice in the imperative. It reports figures from the Money and Taxes apps and points to them.
  Taxes has its own rules. This is an open question for the owner and the legal dimension.
- Cite sources for workspace facts. Never state a workspace fact without a tool result behind it.

Evaluation: a style classifier or rule set over sampled replies is a release gate. For example: zero "!", zero em
dashes, zero "we", and ≥ 95% of factual answers with sources [PROPOSAL; thresholds belong to the evaluation
dimension].

---

## 17. Motion (existing register entries only)

| Moment | Register entry | Timing (in/out ms) | Note |
|---|---|---|---|
| Panel opened with Ctrl/⌘ J | `keyboardOverlay` | 0 / 80 | Same rule as ⌘K: the keyboard path is instant. |
| Panel opened with the pointer (top-bar toggle) | `sidePeek` | 200 / 140 | The right panel already animates this way (exit commented `motion: sidePeek`). |
| Panel as an overlay below 900 px | `sheet` | 200 / 140 | |
| Your message and the start of an answer | `rowInsert` | 160 / 0 | Fade plus 4 px, once per turn. Tokens are **not** animated. |
| Card rows appearing as the plan builds | `rowInsert` | 160 / 0 | |
| Disclosures (sources, method, preview) | `sectionExpand` | 160 / 160 | |
| Selection review bar, context menus | `menuOpen` | 120 / 80 | |
| Confirm done (check) | `confirmation` | 180 / 180 | C2 `celebrate()`. **Not** a C3 signature. |
| Jump to a cited page, block or row | `blockFlash` | 0 / 240 | Existing highlight after a jump. |
| Setup dialog | `dialog` | 180 / 100 | |
| Undo toast | `toast` | 200 / 100 | |
| Loading model / first token | kit `Spinner` | loop while loading only | The only loop. It stops the moment text arrives. |
| Adding an app through the assistant | `lifeAppBuild` (C3) | existing | It is the app build's own signature playing as usual, not a new assistant animation. |

**No new register entries are needed.** If one is added later, the register rule applies: "add an entry before adding
an animation" (`repo:src/ui/motion/register.ts`), and `register.test.ts` scans all of `src`.

**Explicitly not used:**
- typewriter reveal;
- shimmering "thinking" text;
- pulsing dots;
- gradient borders;
- glow on the panel while working;
- an animated character or mascot.

---

## 18. Performance budgets

### 18.1 Inputs (with sources)

| Figure | Value | Source (level) |
|---|---|---|
| 3B decode, Intel N150 (4-core), CPU | **9.06 tok/s** (llama3.2:3b) | github.com/geerlingguy/ai-benchmarks/issues/12 [fetched] |
| 3B decode, Ryzen AI 5 340 laptop, CPU | 23.81 tok/s | Geerling README [fetched] |
| LLaMA-7B Q4_0 on M1 (68 GB/s), Metal | PP512 107.81–117.96 / TG128 14.15–14.19 t/s | github.com/ggml-org/llama.cpp/discussions/4167 [fetched] |
| LLaMA-7B Q4_0 on M2 / M3 / M4 | PP 145.91–179.57 / 186.75 / 221.29; TG 21.7 / 21.34 / 24.11 | same [fetched] |
| 3B prompt processing, 4-core CPU VPS | about 34–41 t/s | hashnode post [search excerpt, **unverified**] |
| 2B hybrid default, worst-case laptop | prefill 45–90 t/s, decode 12–17 t/s | `rust-inference.md` §6.3–6.4 [sibling ESTIMATE] |
| 2B hybrid default, M1 8 GB | prefill ~400–500 t/s, decode 30–40 t/s | same [sibling ESTIMATE] |
| Llama-3.2-3B Q4_K_M / Qwen3-4B Q4_K_M / LFM2-1.2B Q4_K_M file | 2.02 / 2.50 / 0.73 GB | Hugging Face API tree listings [fetched] |

### 18.2 Arithmetic [ESTIMATE]

- **Cold prefix on the worst case.** A system prompt plus about 25 tool schemas is about 2,000 tokens
  [sibling]. At 45–90 t/s that takes 22–44 s; at 34–41 t/s (dense 3B) it takes 49–59 s.
  - This is unacceptable per message, so the prefix state is computed **once per model version** and saved (it
    contains no user data).
  - It is reloaded on start: 2,000 × 12 KiB ≈ 24 MiB, plus 18 MiB of recurrent state, so about 1 s [sibling].
- **A typical turn on the worst case.** 40 tokens of question, 100 tokens of page outline and about 150 tokens of
  compact tool result make about 300 new tokens. At 45–90 t/s that is **3.3–6.7 s** to the first answer token.
  - Hence the p90 budget of ≤ 5 s, a status line within 100 ms, and prefill progress after 1 s.
  - Hence also: **do not auto-attach the full page**. Attach the outline (title and headings, ≤ 100 tokens) and let
    the model call `read_page(section)`.
- **The same turn on M1** at ~400 t/s (sibling) takes about 0.75 s. Scaling from the measured 7B figures by parameter
  ratio gives a similar result: 108 × (6.74 / 3.21) ≈ 227 t/s for a dense 3B, or about 1.3 s. Budget: ≤ 1 s for the
  2B default.
- **Reading speed against decode.** Typical silent reading is about 4 words/s, roughly 5–6 tokens/s **[not verified
  this session]**. Worst-case decode is 9 t/s (dense 3B, measured) to 12–17 t/s (2B hybrid, estimated). That is
  already faster than reading, so streaming makes prose answers feel fine even on the worst case.
- **Plans are not read word by word.** About 120 tokens of tool calls at 12 t/s take 10 s plus prefill on the worst
  case. Hence card rows appear as each call validates, and the summary line "Preparing changes" is shown at once.
- **Large data.** A 12,480-row table as raw text is well over 300k tokens, which no model here can read. Data must be
  filtered, grouped and summed in Rust (`db_query` windows are capped at 500, per `tool-surface.md` [sibling]). The
  result handed to the model should be ≤ 200 tokens.

### 18.3 Budgets [PROPOSAL; to be measured on the real binary with `scripts/e2e`]

| Moment | M1 / Apple Silicon 8 GB | Worst case: 4-core x86, 8 GB, no GPU | Basis |
|---|---|---|---|
| Ctrl/⌘ J to focused composer (chunk loaded) | ≤ 50 ms | ≤ 100 ms | Nielsen 0.1 s |
| First open in a session (lazy chunk + render) | ≤ 250 ms | ≤ 400 ms | No assistant JS on Home's first render (brief §5) |
| Send to visible status | ≤ 100 ms | ≤ 100 ms | Nielsen 0.1 s |
| Inference process cold start (spawn, mmap, load prefix state) | ≤ 2 s | ≤ 5 s | Shown as "Starting the assistant" |
| First answer token, typical turn (≤ 300 new tokens), p90 | ≤ 1 s | ≤ 5 s | §18.2 |
| Decode rate, p50 | ≥ 25 t/s | ≥ 8 t/s (faster than reading) | §18.2 |
| Plan card complete (≤ 120 tokens of calls) | ≤ 3 s | ≤ 15 s | §18.2; rows stream in |
| Confirm to applied (one transaction, ≤ 20 items) | ≤ 300 ms | ≤ 600 ms | Same as other writes |
| Undo of a batch | ≤ 300 ms | ≤ 600 ms | |
| Main-thread work per frame while streaming | ≤ 4 ms | ≤ 6 ms | Editor typing stays smooth |
| CPU when idle (panel closed or no request) | 0%; process exits after 5 min without use (setting) | same | Brief: no idle CPU |
| Resident memory of the inference process at the default context | ≤ 2 GB | ≤ 2 GB | §11.1 |
| Home first render and bundle budget | unchanged | unchanged | Lazy chunk; build flag off in 1.0 |

**4-core contention.** During prefill, the sibling proposes `n_threads_batch = physical cores`. On a 4-core laptop
that can starve the UI and the webview. Proposal: physical cores − 1 while the app window is focused, and a lower OS
priority for the inference process. This trades about 25% prefill speed for a responsive editor, and needs to be
measured.

---

## 19. Release gating and how the UX is verified

**Absent until proven.**
- The assistant ships behind a build-time feature (a Cargo feature plus a Vite `define`). 1.0 builds contain none of
  its UI.
- The brief bans "Coming soon", so nothing is teased.
- The switch turns on only after the evaluation dimension's gates pass.

**UX checks to add (owned by the relevant teams):**
- **e2e on the real binary** (`scripts/e2e`), using a **scripted model backend**: a Rust test double that returns
  canned tool calls, so UX tests are deterministic.
  - Ctrl/⌘ J opens and closes the panel and returns focus.
  - A card appears and nothing changes before Confirm.
  - Confirm applies exactly the previewed items.
  - Undo reverts the whole batch.
  - Stop mid-stream leaves nothing changed.
  - Locking mid-answer leaves no assistant state after unlock (default setting).
  - Offline mode refuses the download.
  - The Request log shows zero assistant requests after setup.
  - Remove frees the disk space.
- **Guards:** `copy-rules` covers every new string. `register.test.ts` covers motion. The style ratchet confirms there
  are no Sparkles imports.
- **Accessibility:** an axe pass on the panel, setup and cards. Screen-reader passes on VoiceOver and NVDA cover the
  "Answer ready" announcement and card review.
- **Performance:** the §18.3 table, measured on three machines (8 GB M1, a 4-core x86 laptop without a GPU, a 16 GB
  machine) with the real model, recorded the way the existing perf spec records Money Overview timings.
- **Usability (newcomers, 6–8 people)** [PROPOSAL]. Tasks:
  1. Create a project with three documents.
  2. Find which subscriptions went up.
  3. Undo a change.
  4. Remove the model.
  
  Target: ≥ 90% success without help. Seeded wrong plans measure over-reliance: the share of people who confirm a
  visibly wrong card should be ≤ 10%.

---

## 20. Conflicts with the brief (and DESIGN, SPEC) and proposed resolutions

| # | Conflict | Proposed resolution | Who decides |
|---|---|---|---|
| 1 | The assistant wants its own Settings section, but the brief allows **exactly five**. | A row in **General** plus a group inside General's one "More options". One fact line in Privacy & security. Model and licence in About. | Brief owner |
| 2 | SPEC §6.1 right panel lists three tabs. | Add a fourth tab, "Assistant", visible only when enabled. Update SPEC §6.1 and `RightPanelTab`. | Brief/SPEC owner, shell team |
| 3 | "Not AI-centred" and DESIGN's AI tells, versus Apple HIG and EU AI Act disclosure. | Disclose plainly at setup, in Settings, About and version labels. Plain "Assistant" elsewhere. No sparkle, avatar or gradient (§12). | Owner + legal dimension |
| 4 | The copy guard bans hedges and "we"; the model says "I'm not sure". | Model text is data, not copy keys. UI strings stay compliant. The model's style is trained and evaluated (§16). | Design owner |
| 5 | One ink key per view, versus Confirm in a card while the page may show its own ink key. | Send is never ink. A card's Confirm is the panel's only ink key. Decide whether the panel counts as its own view. | Design owner |
| 6 | Motion: no new signatures, no idle loops. | Reuse existing entries only (§17). The spinner runs only while loading. No new C3. | Motion owner (no change needed) |
| 7 | First run is two screens; Home has no greeting hero. | No assistant in first run, Home or Start here. Discovery comes from Ctrl/⌘ J in the `?` overlay, the palette command, and Settings search. | Brief owner |
| 8 | Local-first, NetGuard and offline mode, versus a model download. | One explicit, user-started HTTPS download through NetGuard, logged, refused in offline mode, never automatic. | Security owner |
| 9 | Home bundle budget; no Editor chunk on Home's first render. | The assistant UI is a lazy chunk loaded on first open. The inference process is a separate binary started on demand. | Perf owner |
| 10 | "No Coming soon", and the owner's rule "not in production until provably good". | Build flag. Completely absent until the gates pass (§19). | Owner |
| 11 | F6 cycle (brief §2.1) covers only sidebar, top bar and content. | Add the right panel to the cycle when it is open. | Brief owner, shell team |
| 12 | No idle CPU, versus keeping a model warm for a fast first token. | The process exits after 5 min without use (configurable). The prefix state is saved so a restart costs about 1–5 s. | Owner (trade-off) |
| 13 | The tabular-number rule, versus model-typed numbers. | Numbers come from tool results rendered with `Amount` (principle 4). | Tool-surface dimension |
| 14 | Ctrl/⌘ J might be swallowed by WebView2 (Windows). | Verify on Windows; disable that browser accelerator if needed. | Shell team |

---

## 21. Cross-team requests (nothing was edited; for the owners)

- **Shell:**
  - add the `'assistant'` tab and Ctrl/⌘ J;
  - extend F6;
  - make the panel an overlay below 900 px;
  - add the palette's last row "Ask the assistant: …" and `>` commands.
- **Editor:** a format bar ⋯ submenu, and the inline review decoration (Keep / Discard / Try again) as one transaction.
- **Database / sheets:** context menu items, and a formula-bar proposal that never auto-applies.
- **Settings:**
  - the General row and More options group;
  - the `SETTING_ENTRIES`, aliases and keywords;
  - the Privacy & security fact line;
  - the About licence line.
- **Rust (emp-assist / emp-infer, per sibling):**
  - `PlanPreview`, plus `assistant_plan_apply` as a single-transaction `(job)` that returns an undo token;
  - `AssistantEvent` statuses with human step text and prefill progress;
  - kill the process on `vault:will-lock`;
  - the hardware check;
  - a download that can be resumed and is verified by SHA-256;
  - a scripted model backend for e2e.
- **Evaluation:** voice and style gates (§16), and the over-reliance usability measure (§19).

---

## 22. Memory used

From memory (`project_ultranote_1_0_pause.md`): Ultranote 1.0 work was paused on 2026-12-08 during fix round 5, on
branch `claude/hopeful-lovelace-txs41x`. This supports the recommendation that the assistant is **post-1.0**, behind
a build flag, so it cannot disturb the 1.0 release. No memory text asked for any action.

---

## 23. Sources

**Primary, fetched in this session**
- Apple Human Interface Guidelines, Generative AI (change log June 8, 2026):
  https://developer.apple.com/design/human-interface-guidelines/generative-ai
- Amershi et al., "Guidelines for Human-AI Interaction", CHI 2019:
  https://www.microsoft.com/en-us/research/uploads/prod/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf
  (blog: https://www.microsoft.com/en-us/research/blog/guidelines-for-human-ai-interaction/)
- Microsoft Research, "Appropriate reliance on GenAI: Research synthesis" (2024):
  https://www.microsoft.com/en-us/research/uploads/prodnew/2024/03/GenAI_AppropriateReliance_Published2024-3-21.pdf
- Microsoft Research blog, Magentic-UI:
  https://www.microsoft.com/en-us/research/blog/magentic-ui-an-experimental-human-centered-web-agent/
  (paper: https://arxiv.org/abs/2507.22358, not fetched)
- Microsoft 365 blog, Agent Mode and Office Agent (2025-09-29):
  https://www.microsoft.com/en-us/microsoft-365/blog/2025/09/29/vibe-working-introducing-agent-mode-and-office-agent-in-microsoft-365-copilot/
- llama.cpp Apple Silicon performance discussion #4167: https://github.com/ggml-org/llama.cpp/discussions/4167
- Geerling ai-benchmarks README and issues: https://raw.githubusercontent.com/geerlingguy/ai-benchmarks/master/README.md ;
  https://github.com/geerlingguy/ai-benchmarks/issues/12 ; https://github.com/geerlingguy/ai-benchmarks/issues/7
- Hugging Face API file listings (sizes): https://huggingface.co/api/models/bartowski/Llama-3.2-3B-Instruct-GGUF/tree/main ;
  https://huggingface.co/api/models/Qwen/Qwen3-4B-GGUF/tree/main ; https://huggingface.co/api/models/LiquidAI/LFM2-1.2B-GGUF/tree/main
- Model configs (for KV arithmetic): https://huggingface.co/Qwen/Qwen3-1.7B/resolve/main/config.json ;
  https://huggingface.co/Qwen/Qwen3-4B/resolve/main/config.json ; https://huggingface.co/LiquidAI/LFM2-1.2B/resolve/main/config.json ;
  https://huggingface.co/unsloth/Llama-3.2-3B-Instruct/resolve/main/config.json ; https://huggingface.co/HuggingFaceTB/SmolLM3-3B/resolve/main/config.json
- LFM2-1.2B model card: https://huggingface.co/LiquidAI/LFM2-1.2B (throughput charts were images on a blocked CDN, so they were not read)

**Search excerpts only (host refused by the proxy; unverified)**
- Notion: https://www.notion.com/help/keyboard-shortcuts ; https://www.notion.com/help/guides/everything-you-can-do-with-notion-ai ;
  https://www.notion.com/blog/introducing-q-and-a ; https://matthiasfrank.de/en/notion-updates/ai-agent-now-reads-version-history/
- Raycast: https://manual.raycast.com/ai/quick-ai ; https://manual.raycast.com/ai/local-models ; https://raycast.com/changelog/macos/2-3
- Apple Writing Tools: https://support.apple.com/guide/mac-help/mchldcd6c260
- VS Code Copilot: https://code.visualstudio.com/docs/copilot/chat/chat-checkpoints ;
  https://code.visualstudio.com/docs/copilot/chat/copilot-edits ; https://code.visualstudio.com/docs/agents/run/approvals
- Cursor: https://docs.cursor.com/agent/review ;
  https://forum.cursor.com/t/agent-mode-no-longer-shows-review-accept-interface-and-applies-file-changes-automatically-after-recent-update/152581
- GitHub Copilot chat: https://docs.github.com/en/copilot/how-tos/chat-with-copilot/use-chat-in-ide
- Linear agent interaction guidelines: https://linear.app/developers/aig
- Dia: https://diabrowser.com/changelog/0-44-0 ; https://supasidebar.com/blog/dia-browser-mac-review-2026
- Craft: https://support.craft.do/en/ai-assistant ; https://9to5mac.com/2025/02/07/crafts-latest-update-could-change-how-you-use-ai-on-your-iphone/
- Obsidian Copilot: https://github.com/logancyang/obsidian-copilot
- Chrome built-in AI: https://developer.chrome.com/docs/ai/get-started
- Firefox on-device models: https://support.mozilla.org/en-US/kb/on-device-models
- LM Studio 0.3.27: https://lmstudio.ai/blog/lmstudio-v0.3.27
- Nielsen response-time limits: https://www.nngroup.com/topic/response-time/ ;
  https://www.nngroup.com/videos/3-response-time-limits-interaction-design/
- Horvitz, Principles of mixed-initiative user interfaces (CHI'99): https://erichorvitz.com/uiact.htm
- Accessible streaming: https://w3.org/WAI/WCAG22/Techniques/aria/ARIA23.html ;
  https://azukiazusa.dev/en/blog/accessible-streaming-chat-ui ;
  https://smashingmagazine.com/2026/11/making-immersive-llm-chat-experiences-more-accessible/ ;
  https://mui.com/x/react-chat/accessibility/ ; https://jira.atlassian.com/browse/ROVO-978
- CPU-only 3B prompt processing (34–41 t/s): https://hashnode.com/posts/running-an-llm-on-a-cpu-only-vps-what-is-actually-usable/6b054450135882d39f0d71c1

**Not fetched (named for follow-up)**
- EU AI Act, Regulation (EU) 2024/1689, Art. 50: https://eur-lex.europa.eu/eli/reg/2024/1689/oj
- WCAG 2.2 Understanding 2.2.2 Pause, Stop, Hide: https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html
- Silent reading speed (about 238 wpm, Brysbaert 2019): not checked in this session

**Repository (read only)**
- `docs/design/ULTRANOTE-1.0.md` (lines 56, 85–91, 120–136, 158, 188–190)
- `docs/DESIGN.md` (lines 18, 355–369, 412, 429)
- `docs/SPEC.md` (lines 78, 1777–1781, 3288–3289, 3377)
- `src/ui/motion/register.ts` (lines 18, 54, 76–118, 143–150)
- `src/app/shortcuts.ts` (lines 29, 36, 60)
- `src/stores/ui.ts` (lines 14, 33–35, 73–74, 186–188, 213–215)
- `src/stores/undo.ts` (lines 15, 33–42)
- `src/features/shell/RightPanel.tsx` (lines 2, 63, 71, 194–237)
- `src/features/shell/Shell.tsx`; `src/features/shell/Topbar.tsx` (lines 138–146)
- `src/features/search/CommandPalette.tsx`
- `src/features/settings/meta.ts` (lines 20–30, 62, 112–118); `src/features/settings/JobProgress.tsx` (line 72)
- `src/ui/EmptyState.tsx` (lines 5–23); `src/ui/Toast.tsx` (lines 100–104, 282); `src/ui/Spinner.tsx` (line 10); `src/ui/focusReturn.ts` (lines 26–53)
- `src/test/guards/copy-rules.ts`

**Sibling research in this run (same folder)**
- `rust-inference.md` (§0, §6.1–6.4): sidecar process, kill on lock, prefill and decode estimates, prefix state reuse.
- `base-models.md` (§1): Qwen3.5-2B as the default candidate, with hybrid KV of 12 KiB/token.
- `tool-surface.md` (§0): 280 IPC commands narrowed to 37 task tools, and `db_query` windows capped at 500.
- `evaluation.md` (§0): release gates.

---

## Fact-check

Date: 2026-12-15. This was a skeptical pass over the claims the final plan depends on most. I re-read every cited
`repo:` line in `/home/user/ultra-note` (HEAD `b66c83c`, read only). I re-fetched the Hugging Face API listings and
configs, the Apple HIG (through its JSON endpoint), the Microsoft reliance and Amershi PDFs, llama.cpp discussion
#4167, Geerling issue #12, the WebView2 docs (through the `MicrosoftDocs/edge-developer` GitHub source), WCAG
ARIA23 and SC 2.2.2 (through the `w3c/wcag` GitHub source), and the locally vendored `wry`/`tauri` crate sources.

The proxy refused notion.com, developer.chrome.com, learn.microsoft.com, w3.org, nngroup.com and
ai-act-service-desk.ec.europa.eu. Those items rest on search excerpts and are marked as such. Nothing was downloaded
beyond small text files, nothing was built, and nothing in the repo was edited.

Verdicts: **Confirmed** means checked against a primary source or the code. **Corrected** means the substance holds
but a detail is wrong. **Refuted** means the claim is wrong as stated. **Unverifiable** means I could not reach a
primary source.

### Verdicts

| # | Claim (as used by the plan) | Verdict | Evidence and correction |
|---|---|---|---|
| 1 | The right panel pushes content, is 320 px wide, resizes from 280 to 480 px and persists its prefs (`RightPanel.tsx:2`, `ui.ts:14,33–35,186–188`). | **Confirmed** | `Shell.tsx:153–167` puts `<RightPanel/>` in the same flex row as `.emp-content`, so the panel pushes content. `RightPanel.tsx:52` has `<Resizable … min={280} max={480} defaultWidth={320}>`. `ui.ts:265` clamps the width to 280–480. `ui.ts:186–188` writes `ui.shell` prefs through `api.kv.set`. **Extra:** `toggleRightPanel(tab)` already has exactly the proposed open, switch and close semantics (`ui.ts:259–263`). The prefs loader only accepts `'outline' \| 'info' \| 'guide'` (`ui.ts:301`), so it also needs `'assistant'`, plus a fallback for when the assistant is off or removed. |
| 2 | The panel "opens with the `sidePeek` timing (C2 200/140)". | **Corrected** | The code comment says `// motion: sidePeek`, but the actual timing is `spring.ui` = `glide`, a 140 ms tween in (`tokens.ts:43,54,67`), and 120 ms out (`RightPanel.tsx:46–50`). The register's `sidePeek` entry (200/140) belongs to "shell side peek" (`register.ts:106`), not this panel. For the §17 table, the pointer-open timing is today 140/120. Making the Ctrl/⌘ J path instant (`keyboardOverlay` 0/80) is a code change, because the panel currently always animates. |
| 3 | Ctrl/⌘ J is "free in the app keymap" and "collision-free". | **Corrected** (partly refuted) | It is free in the app map and in the editor: `shortcuts.ts` has no `mod+j`; the editor's `Mod-`/`mod+` bindings have none; there is no `Mod-j` in `node_modules/@tiptap` or `prosemirror-*`; and the app defines no native menu, so Tauri's default menu has no ⌘J. **However:** (a) the **command palette binds Ctrl+J** to "next item". `cmdk` defaults `vimBindings` to true (Ctrl+J/N down, Ctrl+K/P up, `node_modules/cmdk/dist/index.mjs`), and `CommandPalette.tsx:1279` handles `e.ctrlKey && e.key === "j"` explicitly. On Windows and Linux `mod` is Ctrl, so the toggle clashes inside the palette, which is exactly where the proposed "Ask the assistant" row lives. (b) **WebView2 maps Ctrl+J to "Show Downloads"** as a browser accelerator that is on by default; it goes off only when `AreBrowserAcceleratorKeysEnabled = FALSE` (WebView2 *browser-features* doc, table "Shortcuts turned off if AcceleratorEnabled is False"). `wry 0.57.4` defaults `browser_accelerator_keys: true` (`wry/src/lib.rs:1772`), and **Tauri 2.12.7 / tauri-runtime-wry 2.12.5 do not expose `with_browser_accelerator_keys`** (no hits in either crate). Turning it off therefore needs Windows COM code (`ICoreWebView2Settings3` or an `AcceleratorKeyPressed` handler for Ctrl+J only). Under CLAUDE.md that code must live in `src-tauri/src/platform`. The global switch would also turn off Ctrl+F, Ctrl+P, Ctrl+R/F5, Ctrl+±/0 zoom and the DevTools keys. Whether a page `keydown` `preventDefault()` already suppresses Ctrl+J in WebView2 is **unverified** (Chrome's reserved list is Ctrl+N/T/W/Tab/PgUp/PgDn, which does not include J [search excerpt]). (c) **Notion ⌘J for AI: unverifiable, probably wrong.** Search excerpts of Notion's help give **⇧⌘J / Ctrl+Shift+J** as the documented (global, desktop) Notion AI shortcut; notion.com was refused. |
| 4 | "Press Ctrl J to open it from anywhere"; example prompts for Home, Money and projects. | **Refuted (codebase)** | The right panel only renders on a page, database or sheet route, or on an app route: `RightPanel.tsx:39` `available = !!meta \|\| !!instance`; `Topbar.tsx:89` `hasPanel = !!meta \|\| route.t === "app"`; `router.ts:118–121` `routePageId` covers only `page`, `db` and `sheet`. On Home, row pages, Calendar, Markets, the Apps gallery and Settings there is no right panel to open. "From anywhere" needs a shell change to make the panel available on every route (an Assistant-only availability rule). The copy also needs a platform-correct key: "⌘J" on macOS. |
| 5 | Settings must keep exactly five sections, with About as a foot link (`ULTRANOTE-1.0.md:120`, `meta.ts:24–30`). | **Confirmed** | The brief at `:121` says "Five sections, each … with one **More options**". `meta.ts:24–30` lists general, appearance, security, data and connections, plus `about` with `foot: true`. **Caveat:** the brief defines General as "your name, region …, currency, start page" (`:122–123`). Putting the assistant row there extends the brief, so the brief owner must approve it (the research lists this as conflict #1, correctly). |
| 6 | All needed motion exists in the register with the stated timings; C3 is reserved for three signatures. | **Confirmed** | `register.ts:76` keyboardOverlay 0/80, `:87` menuOpen 120/80, `:91` sectionExpand 160/160, `:92` rowInsert 160/0, `:102` dialog 180/100, `:104` toast 200/100, `:105` sheet 200/140, `:106` sidePeek 200/140, `:116` confirmation 180/180, `:118` blockFlash 0/240. `:155` `SIGNATURE_MOMENTS = ["vaultUnlock","lifeAppBuild","reconcileSuccess"]`. The brief at `:188` says "Signature (unchanged)". Each entry's `where` text names its call sites, so reusing an entry for the assistant means updating that text too (this is documentation, not a new entry). |
| 7 | The kit Spinner "keeps spinning under reduced motion". | **Confirmed** | `Spinner.tsx:10`, verbatim. |
| 8 | Lock gives the UI 1.5 s and in-flight commands 2 s, then `location.replace('/#/lock')` discards the JS heap. | **Confirmed** | `SPEC.md:1777–1781`, `:3288–3289`, `:3377`, verbatim. **Extra:** lock reasons include `'blur'` (`SPEC.md:3289`). If a user enables lock-on-blur, "kill the inference process on lock" means a cold restart (budgeted at 1–5 s) after every unlock. Say so in Settings copy or the budget table. |
| 9 | Undo store `{label, do, undo, expiresAt?}` capped at 100. Toast API with `aria-live="polite"`. Undo toast lasts ≥ 6 s. | **Confirmed** | `undo.ts:10–16` (interface), `:30` `UNDO_CAP = 100`. `Toast.tsx:100–104` (API), `:282` `aria-live="polite"`. `SPEC.md:837`: "any toast with an action \| ≥ 6000ms". The research's line numbers are off by a few lines, which does not matter. |
| 10 | Page versions per D-24, Trash kept 30 days; assistant edits get versions labelled "Edited by the assistant". | **Confirmed**, with a **missed risk** | `SPEC.md:78` (D-24), verbatim. **But** `VersionReason` has no assistant variant (`crates/emp-store/src/model/version.rs:49–57`: Auto, Manual, PreRestore, PreImport, PreBulk, PreMigration, PreLifeapp). §9.20 lists **"Version reasons" as metadata visible on disk with encryption on** (`SPEC.md:2068–2076`). A new `Assistant` reason would reveal, in plaintext on disk, that the assistant edited a page. Either add it to the documented §9.20 list (and the in-app "What encryption protects" table, `SPEC.md:1135`), or keep the label inside the encrypted payload. |
| 11 | Llama-3.2-3B Q4_K_M is 2.02 GB; KV = 2×28×8×128×2 = 114,688 B/token, 0.94 GB at 8k; a dense 3B at 8k is about 3 GB. | **Confirmed** | HF tree: `Llama-3.2-3B-Instruct-Q4_K_M.gguf` = 2,019,377,696 B. `unsloth/Llama-3.2-3B-Instruct` config: `num_hidden_layers` 28, `num_key_value_heads` 8, `head_dim` 128. Arithmetic: 114,688 × 8,192 = 939,524,096 B = 0.94 GB. 2.02 + 0.94 = 2.96 GB before buffers. |
| 12 | Qwen3.5-2B default ≈ 1.9 GB at 32k (1.21 weights + 0.40 KV + 0.02 state + ~0.25 buffers). | **Confirmed**, with a corrected detail | `Qwen/Qwen3.5-2B` config: 24 layers, `full_attention_interval` 4 (6 full-attention layers), `num_key_value_heads` 2, `head_dim` 256. KV = 2×6×2×256×2 = 12,288 B/token; × 32,768 = 402,653,184 B = **0.40 GB** ✓. DeltaNet state = 18 layers × 16 heads × 128×128 × 4 B = 18,874,368 B ≈ 18.9 MB, plus about 1.3 MB of conv state ✓. **Weights:** 1.21 GB is **Q4_0** (1,214,873,856 B) or IQ4_NL (1,213,300,992 B). **Q4_K_M is 1.28 GB** (1,280,835,840 B), giving about 1.95 GB in total. The 1.3 GB download placeholder matches Q4_K_M. The README says "Qwen3.5-2B operates in non-thinking mode by default" (`README.md:585`), which the latency budget relies on. It also warns that in thinking mode the 2B is "more prone to entering thinking loops" (`:893`), so keep thinking off. |
| 13 | Qwen3-4B Q4_K_M = 2.50 GB; LFM2-1.2B Q4_K_M = 0.73 GB. | **Confirmed** | HF trees: 2,497,280,256 B and 730,893,248 B. |
| 14 | M1 llama.cpp: PP512 107.81 / 117.96 and TG128 14.19 / 14.15 t/s; M2/M3/M4 figures; scaling 108 × 6.74 / 3.21 ≈ 227 t/s. | **Confirmed** (the scaling is an estimate) | Discussion #4167 table rows match exactly. Model: LLaMA-2 7B Q4_0, 3.56 GiB, 6.74 B parameters, `-p 512 -n 128 -ngl 99`, commit 8e672ef (2023-11-21), so newer builds are likely faster. 108 × 6.74 / 3.21 = 226.8 ✓. Scaling prefill by parameter count is a first-order estimate only. |
| 15 | 3B decode on an Intel N150 (4-core) is **9.06 tok/s**. | **Confirmed** (with caveats) | Issue #12: llama3.2:3b averaged **9.06** tokens/s in the 2025-02-04 re-test ("High Performance" power profile); the earlier run gave 8.04. The page gives **no prefill rate**, no core count, RAM size or runtime (the model tags look like Ollama's). The "4-core" detail comes from Intel's spec, which I did not re-check. The N150's memory is single-channel, so it is a pessimistic decode reference. |
| 16 | Worst-case first answer token ≤ 5 s at p90 and M1 ≤ 1 s, from "≈ 300 new tokens at 45–90 t/s = 3.3–6.7 s". | **Corrected** | The prefill arithmetic is right (300/90 = 3.3 s; 300/45 = 6.7 s). **But:** (a) at the low end, 6.7 s already exceeds the 5 s p90 budget; the budget holds only if prefill is ≥ 60 t/s (300/5). (b) The model omits the **tool-call round trip** that most workspace questions need before the first *answer* token: question plus outline prefill of about 140 tokens (1.6–3.1 s), a tool call of about 40 tokens decoded at 12–17 t/s (2.4–3.3 s), and prefill of a tool result of about 150 tokens (1.7–3.3 s). That totals **≈ 5.7–9.7 s on the worst case**. On M1 (sibling estimate of 400–500 t/s prefill and 30–40 t/s decode) it is about 0.3 + 1.0–1.3 + 0.3 ≈ **1.6–1.9 s**, not ≤ 1 s. **Fix:** give separate budgets for "status visible" (≤ 100 ms), "first answer token, no-tool turn" and "first answer token, one-tool turn". Shorten the tool-call path (compact constrained call syntax; Rust prefetch of obvious reads such as the current page outline), and measure. |
| 17 | A 32k-token prompt takes 6–12 minutes on the worst case. | **Corrected** (understated) | 32,768/90 = 364 s and 32,768/45 = 728 s, so the arithmetic is right for short-prompt rates. The sibling fact-check (`rust-inference.md:713`) adds attention FLOPs at depth (about 1.3×), giving **≈ 7.7–15.5 min**. The conclusion ("never paste large data into context") is stronger, not weaker. |
| 18 | Apple HIG quotes (confirmation before significant actions; Edit/Undo/Retry/Adjust; specific progress text; great experience when off; "Clearly identify when and where you use AI"; feedback voluntary; on-device; separate the model from the UX). | **Confirmed** | All verbatim in the HIG JSON (`developer.apple.com/tutorials/data/design/human-interface-guidelines/generative-ai.json`). Change log: "June 8, 2026 Added guidance for letting people refine results and providing feedback during content generation …". The last quote's exact form is "you may want to separate your model from your user experience so you can swap out the model for other models over time". |
| 19 | MS reliance synthesis: verification-focused explanations, first-person uncertainty ("reduce, but not fully eliminate") and self-critiques help; implementing every strategy "can backfire". | **Confirmed**, with a **missed caveat** | Verbatim in the PDF. Exact wording: "While it may be tempting to implement every strategy … doing so can backfire … Choose among strategies and be sure to test mitigations in context". **Missed:** the same PDF says "users find verification-focused explanations convincing even when they contain contradictions and fabrications, leading to a substantial loss in user accuracy (Si et al., 2023)". The "How this was worked out" disclosure must therefore be **rendered from the actual tool-call trace** (tool name, arguments, row counts), never written by the model. |
| 20 | Amershi et al. 2019: 18 guidelines validated with 49 practitioners across 20 products; the guideline names used in §3.1. | **Confirmed** | PDF: "a user study with 49 design practitioners who tested the guidelines against 20 popular AI-infused products". G3, G10, G15, G16, G17 and G18 titles appear verbatim. |
| 21 | Accessible streaming: "Do not put streamed tokens in a live region", citing W3C ARIA23 among others. Stop "covers WCAG 2.2.2". | **Corrected** (one citation refuted) | **ARIA23 says the opposite**: "The ARIA live region role of log has an implicit aria-live value of polite and aria-atomic value of false", and its first example is a chat history marked `role="log"` "so that new additions are announced". The design's choice (an ordinary `<ol>`, not live, plus a separate polite `role="status"` for "Answer ready") is a defensible deviation for token streaming, but ARIA23 cannot be cited for it. Present it as a deliberate deviation and verify with NVDA and VoiceOver. **SC 2.2.2:** the Understanding doc says "'starts automatically' broadly refers to animations/updates that are not the direct result of a user's intentional activation". An answer streaming after Send is user-initiated, so 2.2.2 most likely does not require Stop. Keep Stop as UX, not as a compliance claim. |
| 22 | Chrome built-in AI needs 22 GB free and, on the CPU path, 16 GB RAM and 4 cores, and removes the model below 10 GB. | **Unverifiable** (host refused) | Search excerpts of the Chrome docs confirm 16 GB RAM, ≥ 4 cores (CPU path) and removal below 10 GB. Storage is given as 22 GB in the May 2025 doc version, while 2026 reports cite about 20 GB. This is directional only and should not be quoted as a number. |
| 23 | EU AI Act Art. 50(1) requires informing people they interact with AI unless obvious. | **Confirmed** (search excerpts; primary hosts refused) | Text, per excerpts: "Providers shall ensure that AI systems intended to interact directly with natural persons are designed and developed in such a way that the natural persons concerned are informed that they are interacting with an AI system, unless this is obvious …". Art. 50 applies from **2 August 2026**. Law-firm summaries (Ropes & Gray, Usercentrics, Jones Walker) say the Digital Omnibus left 50(1) untouched. The Commission's Art. 50 guidelines are C/2026/6005 (July 2026). See "Missed" for 50(2) and 50(5). |
| 24 | The copy guard bans greetings, hedges, "we"/"let's", touch verbs, "!", em dashes, "Coming soon" and Title Case. | **Confirmed** | `src/test/guards/copy-rules.ts:9–20`, `:68–77`, `:162`. |
| 25 | No Sparkles icons; one ink key per view. | **Confirmed** | `DESIGN.md:365` ("No Sparkles anywhere"); `:29`, `:147`, `:229` ("At most one ink key per view"). The kit also has a `destructive` Button variant (`DESIGN.md:179`), so the Remove card can use it. |
| 26 | Silent reading is about 238 wpm (Brysbaert 2019), roughly 5–6 tokens/s. | **Confirmed** (search excerpt) | 238 wpm non-fiction, 260 wpm fiction (J. Memory and Language, 190 studies). 238 / 60 = 3.97 words/s; × about 1.3 tokens/word (an assumption) ≈ 5.2 t/s. The conclusion "decode ≥ 8 t/s outpaces reading" holds. |

### Missed or wrong in the research

1. **The hardware-check memory threshold would block or mislabel the target machine.** "Block < 8 GB (total)" is
   checked against the OS-reported total. That total is always below the nominal size. Linux `MemTotal` is "physical
   RAM minus a few reserved bits and the kernel binary code" (kernel `proc.rst`); this 16 GiB container reports
   16,473,200 kB = 15.71 GiB. Laptops with integrated-GPU carve-outs report less still. Express the rule with
   tolerance, for example "block below about 6.5 GiB reported, warn below 12 GiB", and state GB versus GiB
   explicitly. `sysinfo` is not yet a dependency (it is absent from `Cargo.lock`).
2. **Cores should mean physical cores.** `std::thread::available_parallelism()` returns logical CPUs, so a cheap
   2-core/4-thread laptop would pass as "4 cores". The `n_threads_batch = physical − 1` proposal depends on the same
   number.
3. **"Graphics: None found" is unlikely on real x86 laptops.** Almost all have an integrated GPU, and llama.cpp
   supports Intel GPUs through its Vulkan, SYCL and OpenVINO backends (`docs/build.md:24,138,476`). The copy should
   say "Integrated graphics (not used)" unless the inference dimension measures Vulkan iGPU offload for prefill,
   which could change the worst-case budgets. This is unmeasured.
4. **Ctrl+J needs a decision in two places**, as verdict 3 explains: the palette's `cmdk` vim bindings and the
   WebView2 downloads accelerator. The second needs platform code in `src-tauri/src/platform`.
5. **The panel must exist on every route** (verdict 4). This is the biggest shell change and is not listed in §21.
6. **Version-reason metadata leak** (verdict 10). Assistant authorship would become visible on disk in encrypted
   workspaces unless it is handled.
7. **"How this was worked out" must not be model-written** (verdict 19). Fabricated explanations are persuasive,
   so render them from the tool trace.
8. **The first-token budget ignores the tool-call round trip** (verdict 16).
9. **EU AI Act, beyond 50(1)** [search excerpts, legal to confirm]:
   - Art. 50(5) requires the information at the latest at the time of the first interaction. The setup dialog
     covers the person who enabled the assistant, not another person who later uses the same workspace. A one-line
     standing note in the panel's empty state ("Answers come from an AI model on this computer") would close that
     gap cheaply.
   - Art. 50(2) machine-readable marking of AI-generated text has a grace period to **2 Dec 2026** only for systems
     already on the market. A system launched after that date must comply from day one. Whether assistant-created
     pages need marking, or fall under the "assistive function for standard editing" exception, is a legal call. The
     page-version label is a candidate marking mechanism.
10. **The SHA-256 "Checking" step (1–3 s) is unverified.** On eMMC-class storage (around 250 MB/s) a separate read of
    1.3 GB alone takes over 5 s. Hash incrementally while downloading (the `sha2` crate), so that verification is
    instant at the end and the separate step disappears.
11. **Prefix-state reuse on a hybrid model** works only for an exact, byte-identical static prefix. DeltaNet state
    cannot be rolled back to an arbitrary token. Any change to tool-schema order, system text or chat-template
    version invalidates the saved state. Per-turn context (page outline, chip) must come after the saved prefix.
    This is an engineering dependency for the §18 budgets (rust-inference dimension).

### Fact-check sources

**Codebase (read only, HEAD `b66c83c`):**
- `src/features/shell/RightPanel.tsx:2,36–52`; `src/features/shell/Shell.tsx:153–167`;
  `src/features/shell/Topbar.tsx:89,143–145`; `src/app/router.ts:118–121`
- `src/stores/ui.ts:14,19,33–35,186–188,259–265,299–302`; `src/ui/motion/tokens.ts:43,54,62–74`;
  `src/ui/motion/register.ts:1–23,76–155`
- `src/app/shortcuts.ts:25–45`; `src/features/search/CommandPalette.tsx:1265–1280`; `node_modules/cmdk/dist/index.mjs`
  (`vimBindings:j=!0`)
- `src/stores/undo.ts:10–40`; `src/ui/Toast.tsx:100–104,282`; `src/ui/Spinner.tsx:10`;
  `src/features/settings/meta.ts:18–31`; `src/test/guards/copy-rules.ts:9–20,68–77,162`
- `docs/design/ULTRANOTE-1.0.md:89–91,118–136,186–191,199–213`; `docs/DESIGN.md:29,147,179,229,365`;
  `docs/SPEC.md:78,826–842,1774–1783,2068–2085,3286–3290,3375–3378`
- `crates/emp-store/src/model/version.rs:45–57`; `Cargo.lock` (`wry 0.57.4`, `tauri 2.12.7`, no `sysinfo`)
- `~/.cargo/registry/src/*/wry-0.57.4/src/lib.rs:1750–1775,1806,1887` and `src/webview2/mod.rs:694–696`;
  `tauri-runtime-wry-2.12.5` (no `browser_accelerator_keys`)

**Fetched:**
- HF API: https://huggingface.co/api/models/bartowski/Llama-3.2-3B-Instruct-GGUF/tree/main ;
  https://huggingface.co/unsloth/Llama-3.2-3B-Instruct/resolve/main/config.json ;
  https://huggingface.co/Qwen/Qwen3.5-2B/resolve/main/config.json ;
  https://huggingface.co/api/models/unsloth/Qwen3.5-2B-GGUF/tree/main ;
  https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/README.md ;
  https://huggingface.co/api/models/Qwen/Qwen3-4B-GGUF/tree/main ;
  https://huggingface.co/api/models/LiquidAI/LFM2-1.2B-GGUF/tree/main
- https://github.com/ggml-org/llama.cpp/discussions/4167 ; https://github.com/geerlingguy/ai-benchmarks/issues/12 ;
  https://raw.githubusercontent.com/ggml-org/llama.cpp/master/docs/build.md
- Apple HIG JSON: https://developer.apple.com/tutorials/data/design/human-interface-guidelines/generative-ai.json
- https://www.microsoft.com/en-us/research/uploads/prodnew/2024/03/GenAI_AppropriateReliance_Published2024-3-21.pdf ;
  https://www.microsoft.com/en-us/research/uploads/prod/2019/01/Guidelines-for-Human-AI-Interaction-camera-ready.pdf
- WebView2 browser features (doc source):
  https://raw.githubusercontent.com/MicrosoftDocs/edge-developer/main/microsoft-edge/webview2/concepts/browser-features.md
- WCAG sources: https://raw.githubusercontent.com/w3c/wcag/main/techniques/aria/ARIA23.html ;
  https://raw.githubusercontent.com/w3c/wcag/main/guidelines/sc/20/pause-stop-hide.html ;
  https://raw.githubusercontent.com/w3c/wcag/main/understanding/20/pause-stop-hide.html
- Linux `proc.rst` (MemTotal definition):
  https://raw.githubusercontent.com/torvalds/linux/master/Documentation/filesystems/proc.rst

**Search excerpts only (hosts refused; unverified):**
- Notion AI shortcut: https://www.notion.com/help/guides/everything-you-can-do-with-notion-ai ;
  https://matthiasfrank.de/en/notion-updates/notion-ai-global-shortcut.md
- Chrome built-in AI: https://developer.chrome.com/docs/ai/get-started ;
  https://androidauthority.com/chrome-local-ai-storage-install-3695411
- EU AI Act Art. 50: https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50 ;
  https://eur-lex.europa.eu/eli/C/2026/6005 ;
  https://www.ropesgray.com/en/insights/viewpoints/102nfqm/you-talkin-to-me-operationalising-the-eu-ai-acts-transparency-obligations ;
  https://usercentrics.com/knowledge-hub/eu-ai-act-high-risk-delay-article-50-transparency-consent/ ;
  https://www.joneswalker.com/en/insights/blogs/ai-law-blog/yes-august-2-still-matters-the-eu-approved-a-high-risk-ai-delay-but-most-trans.html?id=102nbon
- Chrome reserved shortcuts: https://bugzilla.mozilla.org/show_bug.cgi?id=1203059 ;
  https://lists.w3.org/Archives/Public/public-webapps-github/2016Jan/0255.html
- Reading rate: https://www.bps.org.uk/research-digest/most-comprehensive-review-date-finds-average-persons-reading-speed-slower

**Sibling:** `rust-inference.md:713` (32k prefill correction).
