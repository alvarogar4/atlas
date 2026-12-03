---
name: strategy
description: Business strategy for a project or a question. Apply a framework (SWOT, Porter's Five Forces, PESTEL, Value Chain, Business Model Canvas, Lean Canvas, Blue Ocean, Jobs-to-be-Done, OKRs, competitive analysis, Eisenhower, ICE/RICE), research a market or a competitor, define a project's strategy (vision, goals), document a decision with an independent critique, critique a plan, and run the quarterly or annual strategic review. Use for "analyze our position", "research the market", "should we do X or Y", "set OKRs", "log this decision", "poke holes in this plan", "quarterly review".
---

# Strategy

Frameworks and patterns for strategic planning, business analysis and decisions. This skill applies a framework to a question, researches a market, defines a project's strategy, documents a decision with an independent critique, and runs the quarterly and annual reviews.

**Brain level: project.** A question that belongs to no project (a personal or area decision) works at level `lookup`.

<!-- BEGIN ATLAS BRAIN CONTRACT (identical in every Atlas skill; scripts/check-brain-contract.sh compares the copies) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line above says how this skill uses it. Do this before anything else in the skill:

1. **Level `none`**: this skill needs no brain. Do not look for one and do not load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits, and rule 6 still applies.
2. **Find the brain.** Use `ATLAS_BRAIN_PATH` if the conversation already gives it. Otherwise read that one key, never the whole config file: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then printf '%s\n' "$ATLAS_BRAIN_PATH"; elif [ ! -d "$cfg" ] && v="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null)"; then printf '%s\n' "$v" | tail -n 1 | tr -d '\r"' | tr -d "'"; elif [ -e "$cfg" ] || [ -L "$cfg" ]; then echo "CONFIG NOT READABLE: $cfg"; else echo; fi`. The command already drops quotes; expand a leading `~/`. Read any other `ATLAS_` key the same way, one key per command. Then:
   - `CONFIG NOT READABLE` came back: the config file is there but could not be read, so nobody knows whether a brain is configured. Stop. Show the path, and write nothing until the user fixes it or tells you where to work.
   - Nothing came back: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: a brain is configured but was not found. Stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), say so, and write nothing until the user fixes the path or tells you where to work.
   - An existing folder: that is the brain, written `{BRAIN_PATH}` in this skill's files.
3. **Level `lookup`**: no project is needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (the **Project** section of this skill). Then read, when they exist, `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md`, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as if it were the brain or the project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: that folder is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain carries a `related` list in its frontmatter: the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks, `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when this skill's template leaves the field out. With no brain configured, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task or to-do tool when they have one: their setup, rules or memory name it. If that tool exists but cannot be reached now, do not fall back: list the to-dos in your reply so the user can add them. With no tool at all, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (with no brain configured, `.todos/` in the current folder); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the to-do's notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: move the line to that date's file and add `moved from {YYYY-MM-DD}`, after reading both files, leaving their other lines as they are. A to-do has one live copy: change it where it is, never add a second. The open to-dos are the unticked lines in the files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch right away: once the step that saves it is done (and any wait the workflow sets is over), commit only the files this task changed and push. No feature branch and no pull request for brain notes. Resolve the repository first (`git -C {folder} rev-parse --show-toplevel`): a project can be its own repository inside the brain, with its own remote. If the checkout is on another branch, ask before committing. If the push is rejected, merge the remote branch in and push again; never force-push. A project's own `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. With no brain configured, rule 5 applies: no git.
10. **Shared brains get no private material.** A repository or knowledge source that other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, career, health and money, feedback about people, their view of the team, and anything they told you in confidence. Before you commit to a shared repository or write to a shared source, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask the user before you commit: git history keeps it even after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

<!-- BEGIN ATLAS PROJECT RESOLUTION (identical in every Atlas skill that has it; scripts/check-brain-contract.sh compares the copies) -->
## Project

There is no "active project" setting. Work out the project again for every task:

1. **The current request** names a project, or a file or folder inside one: that is the project. A name in this request beats the next two steps.
2. Otherwise **the working directory**: one of its path segments equals a folder name under `{BRAIN_PATH}/projects/` (list the names with `ls -1 "{BRAIN_PATH}/projects"`; never walk into the projects to find a project or a topic), or it is at or under the folder of an `ATLAS_PATH_<NAME>` key. List those keys, exported ones first, then the config file's: `{ env | grep '^ATLAS_PATH_[^=]*=.'; sed -nE 's/^[[:space:]]*(export[[:space:]]+)?(ATLAS_PATH_[A-Za-z0-9_]+)[[:space:]]*=[[:space:]]*/\2=/p' "${ATLAS_CONFIG:-$HOME/.config/atlas/.env}" 2>/dev/null | tr -d '\r' | while IFS= read -r l || [ -n "$l" ]; do k="${l%%=*}"; [ -n "$(printenv "$k")" ] || printf '%s\n' "$l"; done; } | sed 's/^ATLAS_PATH_//'`. `<NAME>` in lower case with `_` read as `-` is the project, and an exported key replaces every line of the same key in the file (the command leaves those lines out). The file may hold one key on several lines, one per folder the project is worked from.
3. Otherwise **the files the task reads or writes**: they sit under `{BRAIN_PATH}/projects/<name>/` or under an `ATLAS_PATH_<NAME>` folder.

`PROJECT_PATH` is the first of these that applies: the project folder the request gives by path (for a file it names, the `projects/<name>` or `ATLAS_PATH_<NAME>` folder that holds it); `{BRAIN_PATH}/projects/<name>` when that folder exists; the `ATLAS_PATH_<NAME>` folder. With no brain and none of these, it is `./projects/<name>` when the current folder has it, otherwise the current folder. A path the user gives for one output file places that file only: it does not move `PROJECT_PATH`.

Ask the user which project, before reading or writing anything, when nothing matches, when the working directory matches more than one project, when steps 2 and 3 point at different projects, or when the only hint is a project from an earlier, different task. Ask which folder is the project's root, before writing anything, when the brain has no folder for the project and its `ATLAS_PATH_<NAME>` lines name different folders. Never guess and never reuse a remembered project. Before you write a file, check that its path is inside `PROJECT_PATH` or is the path the user gave; if it is not, stop and ask.

Give every subagent, as absolute paths in its prompt, the resolved `PROJECT_PATH` and the folders it may read, and name the external knowledge source the project declares, if it declares one. A subagent never works these out again and never follows a link out of those folders.

A task that plainly belongs to no project (a diagram of the repository you are in, a one-off file) has none: skip the project files and work in the current folder or at the path the user gives.
<!-- END ATLAS PROJECT RESOLUTION -->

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

## Framework Selection Guide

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
| Prioritize tasks            | Eisenhower Matrix     | `frameworks/eisenhower.md`  |
| Score initiatives           | ICE/RICE Scoring      | `frameworks/ice-rice.md`    |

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

## Error Handling

- **No brain configured**: follow rule 5 of **Brain**. Work in the current folder with the same layout
- **Required file missing**: Explain what's needed and offer to create it
- **External service failure**: Retry once, continue with available data. Never fabricate information

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
