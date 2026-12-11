# Workflow: Analyze

Turns a strategic question into a saved analysis with a recommendation, built on what the notes already hold and on dated outside facts.

### 1. Find existing knowledge

With a project, also read `{PROJECT_PATH}/strategy/strategy.md` and the competitor profiles the question touches (all of them for a competitive or positioning question). Search the brain (`../second-brain/SKILL.md` → Finding notes) for past analyses in `resources/strategy/`, decisions in `areas/` and the project's other strategy files, and read the 3 to 5 most relevant.

If more than about 10 files matter, hand the reading to one general-purpose subagent that creates no file and returns a briefing with file references. Give it the question, the absolute paths, the project root (or "none"), the only folders it may read (it opens no link out of them) and the project's external knowledge source, if one is declared.

### 2. Pick the framework

Use the Framework selection guide in SKILL.md. If the right one is not obvious, ask:

```
Which angle would be most useful?
- {relevant framework}: {brief description}
```

**Stop and wait** for the user to confirm the framework.

### 3. Research outside facts

When the framework needs facts from outside the notes (PESTEL, Porter's Five Forces, competitive analysis, market sizing, any claim about a competitor or a market), start the `researcher` agent, one per competitor or question, in parallel:

```
subagent_type: atlas-core:researcher
prompt: "Research question: {one question, or one competitor with its website}
Why: {the framework and the decision this feeds}
Existing notes to read first (absolute paths): {paths from step 1, or 'none'}
Project root: {PROJECT_PATH, or 'none'}
Knowledge source: {the external source the project's AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}

Return the Research block defined in your instructions, every finding with its URL and dates. Do not create or change any file."
```

Skip it when the notes hold what the framework needs (a SWOT from known facts, Eisenhower, ICE or RICE, OKRs). Without the agent type, start a subagent whose prompt is the body of `../second-brain/agents/researcher.md` followed by the filled prompt.

### 4. Apply the framework

Fill every section of `frameworks/{file}` with the notes and the research. Then give the key insights, the options with their trade-offs, a recommendation and the next steps. A gap in the data becomes an open question for the user, never a guess.

Some questions need more than one framework, in this order:

| Question | Frameworks, in order |
| --- | --- |
| Market entry | Porter's Five Forces, PESTEL, SWOT, then a go or no-go recommendation |
| Business model review | Business Model Canvas, then Blue Ocean |
| Competitive strategy | The competitor profiles, Porter's Five Forces, Value Chain |
| Startup validation | Lean Canvas, Jobs-to-be-Done, then the riskiest assumptions |
| Quarterly planning | Last quarter's OKRs, SWOT, then 3 to 5 objectives |
| Prioritization | Eisenhower, then ICE or RICE |

### 5. Save

Pick the scope with **Storage** in SKILL.md and save to `{topic}/{YYYY-MM-DD}-analysis.md` in that scope's strategy folder, with `templates/analysis.md`. Keep the `-analysis.md` ending whatever the framework: the decision workflow finds analyses by it.

### 6. Report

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
