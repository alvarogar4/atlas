---
name: strategy
description: Applies business strategy to a project or a question. Uses a framework (SWOT, Porter's Five Forces, PESTEL, Value Chain, Business Model Canvas, Lean Canvas, Blue Ocean, Jobs-to-be-Done, OKRs, competitive analysis, Eisenhower, ICE/RICE), researches a market or a competitor, defines a project's strategy (vision, goals), documents a decision with an independent critique, critiques a plan, and runs the quarterly or annual strategic review. Use for "analyze our position", "research the market", "should we do X or Y", "set OKRs", "log this decision", "poke holes in this plan", "review this plan", "quarterly review".
---

# Strategy

Strategic thinking for a project or a question, saved where the brain keeps it.

**Brain level: project.** A question that belongs to no project (a personal or area decision) works at level `lookup`.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Analyze a strategic question, understand a position | `workflows/analyze.md` |
| Document a decision, choose between options | `workflows/decision.md` |
| Define the project's strategy (vision, mission, goals) | `foundations/strategy.md` |
| Critique a plan, an internal proposal or a strategy document | **Critique on request** below (a proposal for a client goes to `atlas-customers:sales`) |
| Research a market or a competitor | `workflows/analyze.md` (its step 4 starts the `researcher` agent) |
| Quarterly or annual review ("Q1 review", "year in review", "yearly review"), "strategic review" | `workflows/strategic-review.md` |
| Daily, weekly or monthly review | the `driver` skill |
| Create or edit a competitor profile | the `second-brain` skill (`../second-brain/entities/competitor.md`) |

## Framework selection guide

| Situation | Framework | File |
| --- | --- | --- |
| Current position (annual planning, a new initiative, a pivot) | SWOT | `frameworks/swot.md` |
| Industry dynamics (market entry, investment evaluation, positioning) | Porter's Five Forces | `frameworks/porters.md` |
| Macro environment (international expansion, long-term planning, risk) | PESTEL | `frameworks/pestel.md` |
| Internal operations (cost reduction, process improvement, outsourcing) | Value Chain | `frameworks/value-chain.md` |
| Business model (a pivot, a new venture, explaining it to stakeholders) | Business Model Canvas | `frameworks/bmc.md` |
| Early-stage venture (MVP planning, rapid validation) | Lean Canvas | `frameworks/lean-canvas.md` |
| New market space (differentiation, innovation) | Blue Ocean | `frameworks/blue-ocean.md` |
| Customer needs (product development, messaging, customer research) | Jobs-to-be-Done | `frameworks/jtbd.md` |
| Set and track goals (quarterly planning, team alignment) | OKRs | `frameworks/okrs.md` |
| Competitors (positioning, competitive response, investment evaluation) | Competitive Analysis | `frameworks/competitive.md` |
| Prioritize tasks | Eisenhower matrix | `frameworks/eisenhower.md` |
| Score initiatives (ICE for quick internal calls, RICE when reach matters) | ICE/RICE scoring | `frameworks/ice-rice.md` |

Templates: `templates/decision.md` (decision logs and the pre-mortem, second-order, reversibility and decision review tools), `templates/analysis.md`, `templates/strategy.md`, `templates/strategic-review.md`.

## Critique on request

For "poke holes in this", "review this plan" or "what am I missing" on a plan, an internal proposal or a strategy document, start the `critic` agent with the document and the user's criteria, never your own opinion of it. It cannot see this conversation, so a pasted or unsaved document goes into the prompt whole:

```
subagent_type: atlas-core:critic
prompt: "Document to critique: {what it is, in one sentence}
Criteria and constraints: {what the user says it has to achieve; ask one question if they have not said}
The document:
{its full text, pasted, when the user pasted it or it is not saved as a file; otherwise 'see the first path below'}
Material to read (absolute paths): {the document when it is a file, then what it depends on; or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Critique block defined in your instructions. Do not create or change any file."
```

Relay its block in full, then add your own view, marked as yours. The critic, like the `researcher` and `digest` agents the workflows start, returns text and writes no file. Without the `atlas-core:critic` agent type, start a generic subagent whose prompt is the body of `agents/critic.md` followed by the filled prompt.

A proposal for a prospect or a client is a sales document: if `atlas-customers:sales` is available, review it with that skill instead; otherwise critique it here.

## Storage

Paths follow `../second-brain/reference/folder-structure.md`; this skill picks the scope:

1. **Project**: the task resolves to a project (**Project**) and the topic is about it: `{PROJECT_PATH}/strategy/...`.
2. **Area** (decisions only): the topic maps to an existing `{BRAIN_PATH}/areas/{area}/` folder: that area's `decisions/`.
3. **General**: neither: `resources/strategy/` or `areas/decisions/`.
4. **Unclear**: ask once whether it is about a named project, one of the user's areas, or a general question.

Analyses skip step 2: they go to the project or to `resources/strategy/`. A quarterly or annual review is project-scoped only when the task resolves to a project and the user confirms it; otherwise it is personal (`areas/reviews/`).

An outside source fails: retry once, then go on with the data you have and name the gap. Never make up a fact.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the skill or agent after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
