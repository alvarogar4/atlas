# Workflow: Analyze

Turns a strategic question into a saved analysis with a recommendation, built on what the notes already hold and on dated outside facts.

### 1. Understand the question

What the user wants to understand or decide, its scope (company, product, market, initiative) and what is driving it.

### 2. Find existing knowledge

When the task has a project, read `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md` and the competitor profiles in `{PROJECT_PATH}/competitors/` the question touches (all of them for a competitive or positioning question). Then search the brain with the routing in `../second-brain/SKILL.md` → Finding notes for past analyses in `resources/strategy/`, decisions in `areas/` and the other files in `{PROJECT_PATH}/strategy/`, and read the 3 to 5 most relevant.

If more than about 10 files matter, hand the reading to one general-purpose subagent that creates no file and returns a briefing with file references. Its prompt gives the question, the absolute paths, the project root (or "none") and the only folders it may read, says that a link leading out of them is not opened, and names the project's external knowledge source for it to query as well, when it declares one.

### 3. Pick the framework

Use the Framework selection guide in SKILL.md. If the right one is not obvious, ask:

```
Which angle would be most useful?
- {relevant framework}: {brief description}
```

**Stop and wait** for the user to confirm the framework.

### 4. Research outside facts

When the framework needs facts from outside the notes (PESTEL, Porter's Five Forces, competitive analysis, market sizing, any claim about a competitor or a market), start the `researcher` agent, one per competitor or question, in parallel:

```
subagent_type: atlas-core:researcher
prompt: "Research question: {one question, or one competitor with its website}
Why: {the framework and the decision this feeds}
Existing notes to read first (absolute paths): {paths from step 2, or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Research block defined in your instructions, every finding with its URL and dates. Do not create or change any file."
```

Skip this step when the framework only uses what the notes hold (a SWOT from known facts, Eisenhower, ICE or RICE, OKRs). Without the agent type, start a subagent whose prompt is the body of `../second-brain/agents/researcher.md` followed by the filled prompt.

### 5. Apply the framework

Read `frameworks/{file}` and work through every section with the project data, step 2's notes and step 4's research. Then give the key insights, the options with their trade-offs, a recommendation and the next steps. A gap in the data becomes an open question for the user, never a guess.

Some questions need more than one framework, in this order:

| Question | Frameworks, in order |
| --- | --- |
| Market entry | Porter's Five Forces, PESTEL, SWOT, then a go or no-go recommendation |
| Business model review | Business Model Canvas, then Blue Ocean |
| Competitive strategy | The competitor profiles, Porter's Five Forces, Value Chain |
| Startup validation | Lean Canvas, Jobs-to-be-Done, then the riskiest assumptions |
| Quarterly planning | Last quarter's OKRs, SWOT, then 3 to 5 objectives |
| Prioritization | Eisenhower, then ICE or RICE |

### 6. Save

Pick the scope with **Storage** in SKILL.md and save to `{topic}/{YYYY-MM-DD}-analysis.md` in that scope's strategy folder (layout in `../second-brain/reference/folder-structure.md`), with the Strategic Analysis template in `templates/analysis.md`, creating the folder if needed. Keep the `-analysis.md` ending whatever the framework: the decision workflow finds analyses by it.

### 7. Report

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
