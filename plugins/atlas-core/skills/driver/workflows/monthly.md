# Workflow: Monthly review
**Purpose**: Reflect on the month, assess progress, set direction.

**Setup**: run **Brain** from SKILL.md.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-MM}-monthly.md`. Template: `templates/monthly.md`.

## Process

1. **Get the month.** A month the user names wins ("last month", "November"); otherwise the current one: `date '+%Y-%m'`. Work out its last day and the day before its first; every step uses that calendar month.

2. **Gather the month with the `digest` agent** (named step, always, before the questions): it keeps the weekly reviews, any dailies it opens for a missing or thin week and the changed-files list out of this conversation. First:
   - List the project roots and check each for an external knowledge source (`workflows/periods.md` → Project roots). No results find: the weekly reviews hold the content numbers.
   - List the weeks with a day in the month (the week of its first day and of each Monday in it, as `workflows/periods.md` → The week works them out), each with its weekly review or "missing".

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

Wait for it: the questions build on its block (the "Recorded conclusions" and "Wins, learnings, goals and projects" tables, and the decision files under Files changed), so don't read the weekly reviews yourself. If the agent type is not available, start a fresh subagent with the body of `agents/digest.md` followed by the filled prompt.

3. **Walk through the questions:**

- **Accomplishments**: what got done, goal progress?
- **Learnings**: new knowledge, skills, insights?
- **Metrics**: how did key metrics perform?
- **Projects**: status updates, completions, starts?
- **Next Month**: goals, adjustments?

4. **Save** it with `templates/monthly.md`, at the path above.
