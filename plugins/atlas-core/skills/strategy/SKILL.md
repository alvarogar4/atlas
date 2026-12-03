---
name: strategy
description: Applies business strategy to a project or a question. Uses a framework (SWOT, Porter's Five Forces, PESTEL, Value Chain, Business Model Canvas, Lean Canvas, Blue Ocean, Jobs-to-be-Done, OKRs, competitive analysis, Eisenhower, ICE/RICE), researches a market or a competitor, defines a project's strategy (vision, goals), documents a decision with an independent critique, critiques a plan, and runs the quarterly or annual strategic review. Use for "analyze our position", "research the market", "should we do X or Y", "set OKRs", "log this decision", "poke holes in this plan", "review this plan", "quarterly review".
---

# Strategy

Frameworks and patterns for strategic planning, business analysis and decisions. This skill applies a framework to a question, researches a market, defines a project's strategy, documents a decision with an independent critique, and runs the quarterly and annual reviews.

**Brain level: project.** A question that belongs to no project (a personal or area decision) works at level `lookup`.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Analyze a strategic question, understand a position | `workflows/analyze.md` |
| Document a decision, choose between options | `workflows/decision.md` |
| Define the project's strategy (vision, mission, goals) | `foundations/strategy.md` |
| Critique a plan, an internal proposal or a strategy document | `## Critique on request` below. A proposal written for a prospect or a client is not this row: the last paragraph of that section sends it to `atlas-customers:sales` when that skill is available |
| Research a market or a competitor | `workflows/analyze.md` (its step 4 starts the `researcher` agent) |
| Quarterly or annual review ("Q1 review", "year in review", "yearly review"), "strategic review" | `workflows/strategic-review.md` |
| Daily, weekly or monthly review | the `driver` skill |
| Create or edit a competitor profile | the `second-brain` skill (`../second-brain/entities/competitor.md`) |

## Framework selection guide

| Situation                   | Recommended Framework | File                        |
| --------------------------- | --------------------- | --------------------------- |
| Understand current position | SWOT                  | `frameworks/swot.md`        |
| Analyze industry dynamics   | Porter's Five Forces  | `frameworks/porters.md`     |
| Assess macro environment    | PESTEL                | `frameworks/pestel.md`      |
| Map internal operations     | Value Chain           | `frameworks/value-chain.md` |
| Design business model       | Business Model Canvas | `frameworks/bmc.md`         |
| Early-stage startup         | Lean Canvas           | `frameworks/lean-canvas.md` |
| Create new market space     | Blue Ocean            | `frameworks/blue-ocean.md`  |
| Understand customer needs   | Jobs-to-be-Done       | `frameworks/jtbd.md`        |
| Set and track goals         | OKRs                  | `frameworks/okrs.md`        |
| Understand competitors      | Competitive Analysis  | `frameworks/competitive.md` |
| Prioritize tasks            | Eisenhower matrix     | `frameworks/eisenhower.md`  |
| Score initiatives           | ICE/RICE scoring      | `frameworks/ice-rice.md`    |

## Templates

- Decision Log: `templates/decision.md`
- Analysis: `templates/analysis.md`
- Project Strategy: `templates/strategy.md`
- Quarterly and Annual Review: `templates/strategic-review.md`

## Critique on request

When the user asks for a plan, an internal proposal or a strategy document to be challenged ("poke holes in this", "review this plan", "what am I missing"), start the `critic` agent. Give it the document and the criteria the user cares about, not your own opinion of it. The critic starts with an empty context and cannot see this conversation, so a document the user pasted, or one that is not saved anywhere, goes into the prompt whole:

```
subagent_type: atlas-core:critic
prompt: "Document to critique: {what it is, in one sentence}
Criteria and constraints: {what the user says it has to achieve; ask one question if they have not said}
The document:
{its full text, pasted, when the user pasted it or it is not saved as a file; otherwise 'see the first path below'}
Material to read (absolute paths): {the document when it is a file, then what it depends on; or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Critique block defined in your instructions. Do NOT create or change any file."
```

Relay its block in full. Add your own view after it, marked as yours. If the `atlas-core:critic` agent type is not available, start a fresh generic subagent instead: its prompt is the body of `agents/critic.md` followed by the filled prompt above. Only when you cannot start any subagent, follow `agents/critic.md` yourself, on the document and the criteria only, before you form a view of your own, and title the result "Self-review (no independent critic available)", never an independent critique.

A proposal written for a prospect or a client is a sales document. If the `atlas-customers:sales` skill is available, load it and review the proposal with it instead: it checks the proposal against the sales principles. If it is not, critique it here as any other document.

## Agents

Three agents work for this skill. All three return text and write no file.

- `researcher` (`../second-brain/agents/researcher.md`) finds outside facts with dated sources. Step 4 of `workflows/analyze.md` starts it, one per competitor or question.
- `critic` (`agents/critic.md`) reads a decision, a plan or a strategy document without the author's conclusion and returns the strongest objections. Step 5 of `workflows/decision.md` starts it, and so does **Critique on request** above.
- `digest` (`../driver/agents/digest.md`) rolls up a quarter or a year from its monthly reviews and the strategy files and decisions of the period, and returns the numbers and what each review recorded. Step 4 of both cadences in `workflows/strategic-review.md` starts it.

## Storage

All paths follow `../second-brain/reference/folder-structure.md`. This skill decides the scope:

1. **Project**: the task resolves to a project (Project section) and the topic is about it. Use the project's paths (`{PROJECT_PATH}/strategy/...`).
2. **Area** (decisions only): the topic maps to an existing `{BRAIN_PATH}/areas/{area}/` folder. Use that area's `decisions/`.
3. **General**: neither. Use the brain-level paths (`resources/strategy/`, `areas/decisions/`).
4. **Unclear**: ask once whether this is about a named project, one of the user's areas, or a general question.

Analyses skip step 2: they are reference material and go to the project or to `resources/strategy/`. A quarterly or annual review is project-scoped only when the task resolves to a project and the user confirms it; otherwise it is personal (`areas/reviews/`).

## Error handling

- **No brain configured**: follow rule 5 of **Brain**. Work in the current folder with the same layout
- **Required file missing**: Explain what's needed and offer to create it
- **External service failure**: Retry once, continue with available data. Never fabricate information

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
