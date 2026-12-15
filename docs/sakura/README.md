# Sakura Small: research and planning (parked)

**Status:** parked until after Ultranote 1.0. On 2026-12-15 the owner decided that AI is for a later release.
Ultranote 1.0 ships with no AI, and nothing in this folder changes 1.0. No AI code is in the app.

Sakura Small is the planned optional on-device assistant model for Ultranote. It is meant to be fine-tuned from a
2026 open base model, not renamed, and to stay off until it passes pre-registered evaluation gates. This folder keeps
the research and planning written on 2026-12-15 so the work can resume later. The documents are drafts: they have
not been approved, and many figures in them are marked unverified or estimated.

## Where to start

| File | What it is | State |
|---|---|---|
| `plan/OWNER-ASKS.md` | The owner's requests in their own words, the standing constraints and the known tensions between them | Reference |
| `plan/AI-CHARTER.md` | Rules for how AI may appear in Ultranote: principles, hard rules, surfaces, consent and removal, accuracy model, privacy, resource budgets, naming, regulation, release checklist | v0.2, revised after three reviews; awaiting owner approval |
| `plan/INTELLIGENCE-PLAN.md` | How to get the most capability into a small model for Ultranote: tiers, training recipe, evaluation and certification, budgets, roadmap, kill criteria, open owner decisions | Revision 2, revised after four reviews; awaiting owner decisions |
| `plan/VERIFY-A.md`, `plan/VERIFY-B.md` | Fact-checks of the claims the two documents rely on | Done |
| `plan/review/` | The independent reviews of the charter (regulatory, usefulness, enforceability) and of the plan (ML rigour, benchmark integrity, product latency, cost and schedule) | Done |
| `plan/digest-*.md` | Fifteen digests of the research below, one per topic, with decisions, contradictions and unverified claims | Done |
| `research/` | The underlying research: 2026 base models (`base-models-2026.md` is the authoritative pick), runtime, training, evaluation, long context, tool surface, UX, native integration (`native/`), intelligence techniques (`intel/`), model deep dives (`models2026/`) and criticism of AI in apps (`critic/`) | Done |

## What was not finished

- The combined report and the persona reviews of the charter and plan were not written.
- Measurements: every speed, memory and coverage figure for real laptops and GPUs still has to be measured on
  reference hardware before any spend.
- Owner decisions listed at the end of both documents: who writes the human test items and the people budget,
  acceptable latency per tier, the false-action cost ratio, reference hardware, and whether weights are published.

## Notes

- Paths inside the documents were written in a session scratch folder. Links to `plan/` and `research/` were rewritten
  to this folder. Raw downloads (model cards, licences, papers, leaderboard pages) were not kept: re-fetch them from
  their sources when work resumes.
- Third-party model, benchmark and product names in these files are cited research, not endorsements or dependencies.
