# Workflow: Monthly review
**Purpose**: Reflect on month, assess progress, set direction.

**Setup**: run **Brain** from SKILL.md.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-MM}-monthly.md`. Template: `templates/monthly.md`.

## Process

1. **Get the month.** A month the user names wins ("last month", "November"). Only when they name none is it the current one: `date '+%Y-%m'`. Work out its last day and the day before its first day (the last day of the previous month); every step below uses that calendar month.

2. **Gather the month with the `digest` agent** (named step, always, before the questions). It keeps the month's weekly reviews, the dailies it opens for a missing or thin week and the list of changed files out of this conversation. The month, its first day and its last day are the ones from step 1. List the project roots and check each one's `AGENTS.md` or `STRUCTURE.md` for an external knowledge source, as `workflows/periods.md` → Project roots says (no results find: the weekly reviews hold the content numbers). List the weeks that have a day in the month (the week of its first day and of each Monday in it, worked out as `workflows/periods.md` → The week does) and, for each, its weekly review or "missing". Then:

```
subagent_type: atlas-core:digest
prompt: "Cadence: monthly. Period: {YYYY-MM}, {first day YYYY-MM-DD} to {last day YYYY-MM-DD}
Brain root: {BRAIN_PATH}
Units, one line per week that has a day in the month: {YYYY-WXX}: {BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-WXX}-weekly.md, or 'missing'
Previous review: {the previous month's {BRAIN_PATH}/areas/reviews/{YYYY-MM}-monthly.md, or 'none'}
Projects, one line per project that declares a knowledge source: {absolute project root}; knowledge source: {the external source its AGENTS.md or STRUCTURE.md declares, as that file names it}. Or 'none'.
Other sources to query: none
Decisions and analyses: none
Read scope: {BRAIN_PATH} and the project roots above. Changed files: under {BRAIN_PATH}/projects, {BRAIN_PATH}/areas, {BRAIN_PATH}/resources, {BRAIN_PATH}/inbox and {BRAIN_PATH}/archives.

Return the Digest block defined in your instructions. Do NOT create or change any file."
```

Wait for it: the questions are built on its block, the "Recorded conclusions" and "Wins, learnings, goals and projects" tables and the decision files it names under Files changed included, so do not read the weekly reviews yourself. If the agent type is not available, start a fresh subagent whose prompt is the body of `agents/digest.md` followed by the filled prompt above; if you cannot start one, follow that file yourself and keep its output format.

3. Walk through monthly questions:

- **Accomplishments**: What did you complete? Goal progress?
- **Learnings**: New knowledge or skills? Insights?
- **Metrics**: How did key metrics perform?
- **Projects**: Status updates? Completions or starts?
- **Next Month**: Goals? Adjustments needed?

4. Save it with `templates/monthly.md`, at the path above.
