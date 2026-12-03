# Workflow: Review
Periodic reviews at three cadences. Determine the period from the conversation:

- "wrap up", "daily review", "how was today" → Daily
- "weekly review", "how was this week" → Weekly
- "monthly review", "this month" → Monthly

All templates are in `templates/review.md`.

---

## Daily

**Purpose**: Close the day in about 10 minutes, together with the user, so nothing stays as "I'll remember" and each day's lessons compound into the weekly review.

**Setup**: run **Brain** from SKILL.md.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md`, where the week is the ISO week of the day being reviewed: `date -j -f %Y-%m-%d {YYYY-MM-DD} '+%G-W%V'` (macOS) or `date -d {YYYY-MM-DD} '+%G-W%V'` (GNU). A wrap-up after midnight still reviews the previous day. Template: Daily Review in `templates/review.md`.

### Process

Before step 1, read on your own whatever the user keeps the day in: their task or time-block system (planned vs actual), their to-dos (rule 8 of **Brain**), the alert or monitoring sources (the ones the morning brief read, or the user's configured ones when there was no brief): the alerts still firing and the entries since the brief, or over the reviewed day when there was none, one per incident, grouped by source, test entries skipped, urgent ones flagged; read only, nothing acknowledged unless the user asks, tomorrow's calendar, and the day's file if a draft already exists. Ask only what those can't answer.

**Accounts.** If the `atlas-customers:customer-success` skill is available and the user owns client accounts, load it, run its Account review (Daily for the wrap-up, Weekly for the weekly review) and put the lines it returns under an `## Accounts` heading. If it is not available, leave the section out and do not mention it.

1. **Questions**: ask the user everything you can't answer from those sources: open or unclosed blocks, background work and its results, why something moved or didn't happen. One message, short list.
2. **Verify**: check the day's file is complete (blocks with planned vs actual, per-topic notes, open items, tomorrow, to-do delta). In the user's task system, close only the items that belong to the reviewed day and whose outcome the user confirmed, with what actually happened. Never close an item created during this review or dated after the reviewed day. Give each carry-over its new date, and its goal if it has none yet (propose it in step 1), where rule 8 of **Brain** says: the existing to-do or task gets the new date in place (in `.todos/`, its line moves); create a new one only for a distinct remainder, never a second copy (and never in the review file: it holds context, not to-dos). Then write the missing pieces.
3. **Conclusions**: give your read on the day: what moved, what slipped and why, patterns across days, risks for tomorrow, and every urgent or unresolved alert incident. Benchmark against the plan and the user's own rules, not an ideal day. The user corrects what's off and you discuss it.

   **Stop and wait.** Send the questions of step 1 and the read of step 3, then wait for the user's answer. Do this even when the request sounds complete ("nothing else"): the read is theirs to agree. Until they agree it, the day's file is at most a draft: write no "Read on the day", and run no `git commit` or `git push`.
4. **Final**, only after the user agreed the read: write the agreed conclusions into the file's "Read on the day" section, set `status: final`, and save. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and that folder is a git repository. With no brain configured the file sits in the current folder (rule 5): run no git command there.

Keep the day's file as a draft during the day if the user shares notes; the wrap-up turns it into the final version.

---

## Weekly

**Purpose**: Reflect on week, plan next week.

**Setup**: run **Brain** from SKILL.md.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-WXX}-weekly.md`, in the same folder as the week's daily reviews. Template: Weekly Review in `templates/review.md`.

### Process

1. **Get the week.** A week the user names wins ("last week", "W48", a date inside it). Only when they name none is it the current one: `date '+%G-W%V'` (ISO week-numbering year, so the folder matches the dailies around New Year). Work out its Monday and its Sunday, and check the Monday: `date -j -f %Y-%m-%d {Monday} '+%G-W%V %u'` (macOS) or `date -d {Monday} '+%G-W%V %u'` (GNU) prints the week and `1`. Every step below, and the folder `areas/reviews/{YYYY-WXX}/`, uses that week and those two days, never today's.

2. **Gather the week with the `digest` agent** (named step, always, before the prep and the questions). It keeps the week's dailies and the tool output out of this conversation. The week, its first day and its last day are the ones from step 1, never today's. First list the project roots: every folder in `{BRAIN_PATH}/projects/`, plus the folder of each `ATLAS_PATH_<NAME>` key whose project has no folder there (list the keys as `../second-brain/SKILL.md` → **Project**, step 2, shows). In each root, list the content results written in that week, paths only: `find "{project root}" -name '5_results*.md' -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"` (macOS `/usr/bin/find` compares whole seconds, so these bounds keep a file saved at midnight in the week that starts then; GNU find and bfs, which Claude Code's shell runs as `find`, compare fractions of a second, so a file saved after 23:59:59 and before midnight lands in the week that starts at that midnight: when that matters, check the candidates from the adjacent week with `stat`). Check every root's `AGENTS.md` or `STRUCTURE.md` for an external knowledge source too, whether or not the find printed anything: a project can keep its results only in that source. Then:

```
subagent_type: atlas-core:digest
prompt: "Cadence: weekly. Period: {YYYY-WXX}, {first day YYYY-MM-DD} to {last day YYYY-MM-DD}
Brain root: {BRAIN_PATH}
Units: the daily reviews in {BRAIN_PATH}/areas/reviews/{YYYY-WXX}/
Previous review: {the previous weekly review, absolute path, or 'none'}
Projects, one line per project that has results files or a knowledge source: {absolute project root}: {the absolute paths the find printed under it, or 'results: none'}; knowledge source: {the external source its AGENTS.md or STRUCTURE.md declares, as that file names it; or 'none'}. Or 'none'.
Other sources to query: {the user's task or time-block system, calendar and to-dos, as the brain or the user names them, or {BRAIN_PATH}/.todos/ when rule 8 of **Brain** puts them there; or 'none'}
Decisions and analyses: none
Read scope: {BRAIN_PATH} and the project roots above. Changed files: under {BRAIN_PATH}/projects, {BRAIN_PATH}/areas, {BRAIN_PATH}/resources, {BRAIN_PATH}/inbox and {BRAIN_PATH}/archives.

Return the Digest block defined in your instructions. Do NOT create or change any file."
```

Wait for it: the next steps are built on its block, the "Recorded conclusions" table included, so do not read the dailies yourself. If the agent type is not available, follow `agents/digest.md` yourself.

3. **Prepare before the session.** If the review is scheduled, write a prep version of the file before it starts: fill Key Metrics and every data-backed section from the Digest block of step 2, its "Recorded conclusions" table included, and mark the parts only the user can write (wins they care about, learnings, how the week felt, top 3 priorities). Do not read the dailies again here. The session then finishes the same file instead of starting from a blank page.

   Sources, in order (the digest of step 2 covers all but the last):
   - The week's daily reviews in `areas/reviews/{YYYY-WXX}/`: blocks, conclusions, what slipped.
   - The user's task or time-block system, if they track one: planned vs actual time, unplanned (extra) work share, time by topic, blocks closed late or not done.
   - Content results, if they publish: per-post numbers and audience growth week over week.
   - The to-do list: done this week, still open, overdue, due next week.
   - Items that slipped: how many times each moved, and why.
   - **Accounts.** If the `atlas-customers:customer-success` skill is available and the user owns client accounts, load it, run its Account review (Daily for the wrap-up, Weekly for the weekly review) and put the lines it returns under an `## Accounts` heading. If it is not available, leave the section out and do not mention it.

   Run that Account review for the week of step 1, not the current one.

   Also draft **Atlas's read and recommendations**: 3-6 concrete recommendations, ordered by expected impact, each tied to evidence from this week (a number, a pattern across dailies, a repeated slip). Before drafting, read the "Atlas's Read and Recommendations" tables of the last few weekly reviews: do not re-propose anything the user rejected or deferred unless the reason they gave no longer holds (for example "after the funding round" once it has closed). Benchmark against the user's own constraints and rules, not an ideal week.

4. Walk through review questions with user, starting from the prep version:

- **Wins & Accomplishments**: What went well? What progress was made?
- **Challenges & Learnings**: What didn't go as planned? What did you learn?
- **Key Metrics**: planned vs actual, extra work, content results, anything else they track. Compare with last week.
- **What slipped**: which items moved, how many times, and what that says about planning.
- **How the week felt**: energy, focus, anything outside work that shaped it.
- **Open Loops**: What's unfinished? What needs follow-up?
- **Next Week Focus**: Top 3 priorities? Important dates?
- **Atlas's read**: present the recommendations after the user's own answers. The user agrees, changes or rejects each one; record every answer in the table with its outcome, adopted ones also go into the user's planning rules (or wherever they keep standing rules), and rejected or deferred ones stay in the table so later reviews don't propose them again.

5. **File what belongs elsewhere.** The weekly file is a summary of the week with pointers, not the place where project or area knowledge lives. During and after the session, anything worth saving that is about a specific project or area goes into that project's or area's folder, and the weekly file links to it. For example:
   - Clarifications and decisions about a project or area (a new plan, a changed approach, a scope call): into that project's or area's notes, as a new note or an update to the existing one.
   - Recommendations that are about one project or area (not about the week or the user's planning): into that project's or area's notes, with their own table of answers.
   - Facts the user states that a project's notes don't have yet (status, who owns what, what's left to do): into those notes.

   In the weekly file, keep one line per item: what was decided or clarified, plus the path to where it now lives. Reading the weekly file gives the week; following its links gives the detail. Without this, a project's context ends up split across a year of weekly files.

6. **Clean up agent memory.** Agent memory holds only the corrections the user has not yet approved as rules. If your harness keeps memory files the user can review, go through them entry by entry, not file by file. For each entry, show its exact text, the outcome you propose, where it would go and what would be removed, then **Stop and wait.** Each entry ends one of four ways, by the user's call:
   - **Keep unchanged**: open to any entry, of any age.
   - **Becomes a rule**: write it into the user's rules, wherever their setup keeps them.
   - **Moves to the brain**: project or account state (a status, who owns what, a client's preference) goes into that project's or area's notes, as step 5 does. Offer it only once you have found that note in a configured brain (rule 2 of **Brain** found its folder), or the user names the destination; never into the current-folder fallback of rule 5.
   - **Stale**: remove it.

   To remove an approved entry, check first that its rule or note write, if it has one, landed (a fresh read of the destination); if it did not, keep the source. Read the memory file again and remove only that entry. Delete a file only when it is left empty and the user approved its removal, and keep any index of the memory files in step with it. With no memory files, skip this step.

7. Save the finished version into the same file, and the notes from step 5 where they belong. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and that folder is a git repository. With no brain configured the file sits in the current folder (rule 5): run no git command there. If the user keeps a recurring review slot, make sure next week's exists.

---

## Monthly

**Purpose**: Reflect on month, assess progress, set direction.

**Setup**: run **Brain** from SKILL.md.

### Process

1. **Get the month.** A month the user names wins ("last month", "November"). Only when they name none is it the current one: `date '+%Y-%m'`. Work out its last day and the day before its first day (the last day of the previous month); every step below uses that calendar month.

2. **Gather the month with the `digest` agent** (named step, always, before the questions). It keeps the month's weekly reviews, the dailies it opens for a missing or thin week and the list of changed files out of this conversation. The month, its first day and its last day are the ones from step 1. List the project roots and check each one's `AGENTS.md` or `STRUCTURE.md` for an external knowledge source, as step 2 of Weekly does (no results find: the weekly reviews hold the content numbers). List the weeks that have a day in the month (the week of its first day and of each Monday in it, worked out as step 1 of Weekly does) and, for each, its weekly review or "missing". Then:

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

Wait for it: the questions are built on its block, the "Recorded conclusions" and "Wins, learnings, goals and projects" tables and the decision files it names under Files changed included, so do not read the weekly reviews yourself. If the agent type is not available, follow `agents/digest.md` yourself.

3. Walk through monthly questions:

- **Accomplishments**: What did you complete? Goal progress?
- **Learnings**: New knowledge or skills? Insights?
- **Metrics**: How did key metrics perform?
- **Projects**: Status updates? Completions or starts?
- **Next Month**: Goals? Adjustments needed?

4. Save using the Monthly Review template from `templates/review.md`. Path from `../second-brain/reference/folder-structure.md` (brain-level reviews).
