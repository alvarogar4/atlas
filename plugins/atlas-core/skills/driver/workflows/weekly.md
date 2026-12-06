# Workflow: Weekly review
**Purpose**: Reflect on week, plan next week.

**Setup**: run **Brain** from SKILL.md.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-WXX}-weekly.md`, in the same folder as the week's daily reviews. Template: `templates/weekly.md`.

## Process

1. **Get the week** as `workflows/periods.md` → The week says. Every step below, and the folder `areas/reviews/{YYYY-WXX}/`, uses that week and its Monday and Sunday, never today's.

2. **Gather the week with the `digest` agent** (named step, always, before the prep and the questions). It keeps the week's dailies and the tool output out of this conversation. The week, its first day and its last day are the ones from step 1, never today's. First list the project roots and check each one for an external knowledge source, as `workflows/periods.md` → Project roots says. In each root, list the content results written in that week, paths only: `find "{project root}" -name '5_results*.md' -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"` (macOS `/usr/bin/find` compares whole seconds, so these bounds keep a file saved at midnight in the week that starts then; GNU find and bfs, which Claude Code's shell runs as `find`, compare fractions of a second, so a file saved after 23:59:59 and before midnight lands in the week that starts at that midnight: when that matters, check the candidates from the adjacent week with `stat`). Check the knowledge source whether or not the find printed anything: a project can keep its results only in that source. Then:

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

Wait for it: the next steps are built on its block, the "Recorded conclusions" table included, so do not read the dailies yourself. If the agent type is not available, start a fresh subagent whose prompt is the body of `agents/digest.md` followed by the filled prompt above.

3. **Prepare before the session.** If the review is scheduled, write a prep version of the file before it starts: fill Key Metrics and every data-backed section from the Digest block of step 2, its "Recorded conclusions" table included, and mark the parts only the user can write (wins they care about, learnings, how the week felt, top 3 priorities). Do not read the dailies again here. The session then finishes the same file instead of starting from a blank page.

   Sources, in order (the digest of step 2 covers all but the last):
   - The week's daily reviews in `areas/reviews/{YYYY-WXX}/`: blocks, conclusions, what slipped.
   - The user's task or time-block system, if they track one: planned vs actual time, unplanned (extra) work share, time by topic, blocks closed late or not done.
   - Content results, if they publish: per-post numbers and audience growth week over week.
   - The to-do list: done this week, still open, overdue, due next week.
   - Items that slipped: how many times each moved, and why.
   - **Accounts.** Run the Account review as SKILL.md → Works with says (Weekly), and put the lines it returns under an `## Accounts` heading.

   Run that Account review for the week of step 1, not the current one.

   Also draft **Atlas's read and recommendations**: 3-6 concrete recommendations, ordered by expected impact, each tied to evidence from this week (a number, a pattern across dailies, a repeated slip). Before drafting, read the "Atlas's Read and Recommendations" tables of the last few weekly reviews: do not re-propose anything the user rejected or deferred unless the reason they gave no longer holds (for example "after the funding round" once it has closed). Benchmark against the user's own constraints and rules, not an ideal week. Look for patterns in the dailies' Feedback, as the "Recorded conclusions" table quotes it: the same improvement on 3 or more days, or a change to try that a later day records as not held, is a candidate recommendation with those days as evidence. An agent mistake that repeats is a candidate change to the skill or to the user's rules for agents, never more checking for the user. Then read the open learnings (`status: open`) in `areas/learning/daily-learnings/` agreed on or before the week's last day, and draft whether each one held from this week's evidence dated after it was agreed.

4. Walk through review questions with user, starting from the prep version:

- **Wins & Accomplishments**: What went well? What progress was made?
- **Challenges & Learnings**: What didn't go as planned? What did you learn?
- **Key Metrics**: planned vs actual, extra work, content results, anything else they track. Compare with last week.
- **What slipped**: which items moved, how many times, and what that says about planning.
- **How the week felt**: energy, focus, anything outside work that shaped it.
- **Open Loops**: What's unfinished? What needs follow-up?
- **Next Week Focus**: Top 3 priorities? Important dates?
- **Atlas's read**: present the recommendations after the user's own answers. The user agrees, changes or rejects each one; record every answer in the table with its outcome, adopted ones also go into the user's planning rules (or wherever they keep standing rules), and rejected or deferred ones stay in the table so later reviews don't propose them again.
- **Learnings**: the result drafted for each open learning, with its evidence, and the findings worth keeping as new learnings, numbered, each with its change to try. The user agrees each result and picks the numbers to keep; step 7 writes only those.

5. **File what belongs elsewhere.** The weekly file is a summary of the week with pointers, not the place where project or area knowledge lives. During and after the session, anything worth saving that is about a specific project or area goes into that project's or area's folder, and the weekly file links to it. For example:
   - Clarifications and decisions about a project or area (a new plan, a changed approach, a scope call): into that project's or area's notes, as a new note or an update to the existing one.
   - Recommendations that are about one project or area (not about the week or the user's planning): into that project's or area's notes, with their own table of answers, never the feedback, agent mistakes or learnings behind them.
   - Facts the user states that a project's notes don't have yet (status, who owns what, what's left to do): into those notes.

   In the weekly file, keep one line per item: what was decided or clarified, plus the path to where it now lives. Reading the weekly file gives the week; following its links gives the detail. Without this, a project's context ends up split across a year of weekly files.

6. **Clean up agent memory.** Agent memory holds only the corrections the user has not yet approved as rules. If your harness keeps memory files the user can review, go through them entry by entry, not file by file. For each entry, show its exact text, the outcome you propose, where it would go and what would be removed, then **Stop and wait.** Each entry ends one of four ways, by the user's call:
   - **Keep unchanged**: open to any entry, of any age.
   - **Becomes a rule**: write it into the user's rules, wherever their setup keeps them.
   - **Moves to the brain**: project or account state (a status, who owns what, a client's preference) goes into that project's or area's notes, as step 5 does. Offer it only once you have found that note in a configured brain (rule 2 of **Brain** found its folder), or the user names the destination; never into the current-folder fallback of rule 5.
   - **Stale**: remove it.

   To remove an approved entry, check first that its rule or note write, if it has one, landed (a fresh read of the destination); if it did not, keep the source. Read the memory file again and remove only that entry. Delete a file only when it is left empty and the user approved its removal, and keep any index of the memory files in step with it. With no memory files, skip this step.

7. Save the finished version into the same file, and the notes from step 5 where they belong. Update the learnings as `templates/learning.md` says: the agreed result and status of each open learning checked in step 3 (`held` or `dropped`, or `open` while the user keeps trying it), and a new file for each number the user picked, linked from the weekly file; none picked, no file. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and that folder is a git repository. With no brain configured the file sits in the current folder (rule 5), the feedback and the learnings stay in chat, and you run no git command there. If the user keeps a recurring review slot, make sure next week's exists.
