# Workflow: Analyze
**Purpose**: Apply strategic frameworks to understand a situation.

## Process

1. **Understand the question**:
   - What are you trying to understand or decide?
   - What's the scope? (company, product, market, initiative)
   - What's driving this need for analysis?

2. **Find existing knowledge.** When the task has a project, first read `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md` and the competitor profiles in `{PROJECT_PATH}/competitors/` that the question touches (all of them for a competitive or positioning question). Then search the brain yourself with the routing in `../second-brain/reference/search-tools.md` for the rest: past analyses in `resources/strategy/`, decisions in `areas/`, and the other files in `{PROJECT_PATH}/strategy/`. Of those, read the 3 to 5 most relevant. If more than about 10 files matter, hand the reading to one general-purpose subagent: give it the absolute paths and the question, tell it not to create files, and ask for a briefing with file references. Its prompt also names, as absolute paths, the project root (or "none") and the only folders it may read, says that a link leading out of those folders is not opened, and names the project's external knowledge source to query as well, when the project declares one.

3. **Select appropriate framework** from the Framework selection guide in this skill's SKILL.md.

If the right framework isn't obvious from the question, ask the user:

```
Which angle would be most useful?
- {relevant framework}: {brief description}
```

**Stop and wait** for the user to confirm the framework choice.

4. **Research outside facts** (named step). When the framework needs facts from outside the notes (PESTEL, Porter's Five Forces, competitive analysis, market sizing, any claim about a competitor or a market), start the `researcher` agent, one per competitor or question, in parallel:

```
subagent_type: atlas-core:researcher
prompt: "Research question: {one question, or one competitor with its website}
Why: {the framework and the decision this feeds}
Existing notes to read first (absolute paths): {paths from step 2, or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Research block defined in your instructions, every finding with its URL and dates. Do NOT create or change any file."
```

Skip this step for a framework that only uses what the notes already hold (a SWOT from known facts, Eisenhower, ICE or RICE, OKRs). If the agent type is not available, start a fresh subagent whose prompt is the body of `../second-brain/agents/researcher.md` followed by the filled prompt above; if you cannot start one, follow that file yourself and keep its output format.

5. **Apply the framework yourself.** Read `frameworks/{file}` for the framework chosen in step 3 and work through every section of it with the project data, the existing knowledge from step 2 and the research from step 4. Then go beyond filling it in: give the key insights, the options with their trade-offs, a recommendation and the next steps. A gap in the data becomes an open question for the user, never a guess.

**Common combinations.** Some questions need more than one framework. Apply them in this order:

| Question | Frameworks, in order |
| --- | --- |
| Market entry | Porter's Five Forces, PESTEL, SWOT, then a go or no-go recommendation |
| Business model review | Business Model Canvas, then Blue Ocean |
| Competitive strategy | The competitor profiles, Porter's Five Forces, Value Chain |
| Startup validation | Lean Canvas, Jobs-to-be-Done, then the riskiest assumptions |
| Quarterly planning | Last quarter's OKRs, SWOT, then 3 to 5 objectives |
| Prioritization | Eisenhower, then ICE or RICE |

6. **Save**:

Resolve the scope with **Storage** in SKILL.md. The paths are in `../second-brain/reference/folder-structure.md`.

```bash
mkdir -p {resolved_path}
```

Save using the Strategic Analysis template from `templates/analysis.md`.

7. **Output summary**:

```
Strategic analysis complete: {path}

Framework: {framework used}

Key Insights:
1. {insight 1}
2. {insight 2}
3. {insight 3}

Recommendation: {brief recommendation}

Next: Review full analysis or document a decision about this topic.
```
