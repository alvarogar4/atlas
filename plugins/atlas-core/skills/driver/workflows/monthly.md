# Monthly review

Reflects on the month with the user and sets the next month's direction.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-MM}-monthly.md` (`templates/monthly.md`).

## Process

1. **Get the month.** A month the user names wins ("last month", "November"); otherwise the current one, `date '+%Y-%m'`. Every step uses that calendar month.

2. **Gather the month with the `digest` agent**, always, before the questions: it keeps the weekly reviews and dailies out of this conversation. First list the project roots and their knowledge sources (`workflows/periods.md` → Project roots; no results find, the weekly reviews hold the content numbers), and the weeks with a day in the month (the week of its first day and of each Monday in it, as `workflows/periods.md` → The week works them out), each with its weekly review or "missing".

   Then:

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

Return the Digest block defined in your instructions. Do not create or change any file."
```

   Build the questions on its block ("Recorded conclusions", "Wins, learnings, goals and projects", the decision files under Files changed), without reading the weekly reviews yourself. If the agent type is not available, start a fresh subagent with the body of `agents/digest.md` followed by the filled prompt.

3. **Ask the questions**: accomplishments and goal progress, learnings, key metrics, project status, next month's goals and adjustments. **Stop and wait** for the answers.

4. **Save** it with `templates/monthly.md`, at the path above.
