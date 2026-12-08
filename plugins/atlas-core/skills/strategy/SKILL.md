---
name: strategy
description: Applies business strategy to a project or a question. Uses a framework (SWOT, Porter's Five Forces, PESTEL, Value Chain, Business Model Canvas, Lean Canvas, Blue Ocean, Jobs-to-be-Done, OKRs, competitive analysis, Eisenhower, ICE/RICE), researches a market or a competitor, defines a project's strategy (vision, goals), documents a decision with an independent critique, critiques a plan, and runs the quarterly or annual strategic review. Use for "analyze our position", "research the market", "should we do X or Y", "set OKRs", "log this decision", "poke holes in this plan", "review this plan", "quarterly review".
---

# Strategy

**Brain level: project.** A question that belongs to no project (a personal or area decision) works at level `lookup`.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Analyze a strategic question, understand a position | `workflows/analyze.md` |
| Research a market or a competitor | `workflows/analyze.md` (its step 4 starts the `researcher` agent) |
| Document a decision, choose between options | `workflows/decision.md` |
| Define the project's strategy (vision, mission, goals) | `foundations/strategy.md` |
| Critique a plan, an internal proposal or a strategy document ("poke holes in this", "review this plan", "what am I missing") | `workflows/critique.md`. A proposal written for a prospect or a client is not this row: the last paragraph of that file sends it to `atlas-customers:sales` when that skill is available |
| Quarterly or annual review ("Q1 review", "year in review", "yearly review"), "strategic review" | `workflows/strategic-review.md` |
| Daily, weekly or monthly review | The `driver` skill |
| Create or edit a competitor profile | The `second-brain` skill (`../second-brain/entities/competitor.md`) |

## Framework selection guide

| Situation | Recommended Framework | File |
| --- | --- | --- |
| Understand current position (annual planning, a new initiative, a pivot) | SWOT | `frameworks/swot.md` |
| Analyze industry dynamics (market entry, investment evaluation) | Porter's Five Forces | `frameworks/porters.md` |
| Assess macro environment (international expansion, long-term planning, risk) | PESTEL | `frameworks/pestel.md` |
| Map internal operations (cost reduction, process improvement, outsourcing) | Value Chain | `frameworks/value-chain.md` |
| Design business model (a pivot, a new venture, explaining the model to stakeholders) | Business Model Canvas | `frameworks/bmc.md` |
| Early-stage startup (MVP planning, rapid validation, pivot evaluation) | Lean Canvas | `frameworks/lean-canvas.md` |
| Create new market space (differentiation, innovation strategy) | Blue Ocean | `frameworks/blue-ocean.md` |
| Understand customer needs (product development, marketing messaging) | Jobs-to-be-Done | `frameworks/jtbd.md` |
| Set and track goals (quarterly planning, team alignment) | OKRs | `frameworks/okrs.md` |
| Understand competitors (positioning, competitive response, investment evaluation) | Competitive Analysis | `frameworks/competitive.md` |
| Prioritize tasks | Eisenhower matrix | `frameworks/eisenhower.md` |
| Score initiatives | ICE/RICE scoring | `frameworks/ice-rice.md` |

Templates: `templates/decision.md` with `templates/decision-tools.md` (pre-mortem, second-order thinking, reversibility, decision review), `templates/analysis.md`, `templates/strategy.md`, `templates/strategic-review.md`.

## Agents

Three agents work for this skill. All three return text and write no file.

- `researcher` (`../second-brain/agents/researcher.md`) finds outside facts with dated sources. Step 4 of `workflows/analyze.md` starts it, one per competitor or question.
- `critic` (`agents/critic.md`) reads a decision, a plan or a strategy document without the author's conclusion and returns the strongest objections. Step 5 of `workflows/decision.md` starts it, and so does `workflows/critique.md`.
- `digest` (`../driver/agents/digest.md`) rolls up a quarter or a year from its monthly reviews and the strategy files and decisions of the period, and returns the numbers and what each review recorded. Step 4 of `workflows/strategic-review.md` starts it.

## Storage

All paths follow `../second-brain/reference/folder-structure.md`. This skill decides the scope:

1. **Project**: the task resolves to a project (Project section) and the topic is about it. Use the project's paths (`{PROJECT_PATH}/strategy/...`).
2. **Area** (decisions only): the topic maps to an existing `{BRAIN_PATH}/areas/{area}/` folder. Use that area's `decisions/`.
3. **General**: neither. Use the brain-level paths (`resources/strategy/`, `areas/decisions/`).
4. **Unclear**: ask once whether this is about a named project, one of the user's areas, or a general question.

Analyses skip step 2: they are reference material and go to the project or to `resources/strategy/`. A quarterly or annual review is project-scoped only when the task resolves to a project and the user confirms it; otherwise it is personal (`areas/reviews/`).

## When something fails

- **A required file is missing**: explain what is needed and offer to create it.
- **An external service fails**: retry once, then continue with the data you have. Never fabricate information.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the skill or agent after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
