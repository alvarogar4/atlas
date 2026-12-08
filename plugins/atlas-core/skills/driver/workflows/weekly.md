# Workflow: Weekly review
**Purpose**: Reflect on the week, plan the next.

**Setup**: run **Brain** from SKILL.md.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-WXX}-weekly.md`, next to the week's dailies. Template: `templates/weekly.md`.

## Process

1. **Get the week** as `workflows/periods.md` → The week says. Every step, and the folder `areas/reviews/{YYYY-WXX}/`, uses that week and its Monday and Sunday, never today's.

2. **Gather the week with the `digest` agent** (named step, always, before the prep and the questions): it keeps the dailies and tool output out of this conversation. First:
   - List the project roots and check each for an external knowledge source (`workflows/periods.md` → Project roots).
   - In each root, list the week's content results, paths only: `find "{project root}" -name '5_results*.md' -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"`. macOS `/usr/bin/find` compares whole seconds, so a file saved at midnight stays in the week that starts then; GNU find and bfs (Claude Code's `find`) compare fractions, so a file saved between 23:59:59 and midnight lands in the next week: when that matters, check the adjacent week's candidates with `stat`.
   - Check the knowledge source even when the find printed nothing: a project can keep its results only there.

   Then:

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

Wait for it: the next steps build on its block, "Recorded conclusions" included, so don't read the dailies yourself. If the agent type is not available, start a fresh subagent with the body of `agents/digest.md` followed by the filled prompt.

3. **Prepare before the session.** If the review is scheduled, write a prep version of the file first: fill Key Metrics and every data-backed section from the Digest block, "Recorded conclusions" included, and mark what only the user can write (wins they care about, learnings, how the week felt, top 3 priorities). Don't reread the dailies. The session finishes the same file.

   Sources, in order (the digest covers all but the last):
   - The week's dailies: blocks, conclusions, what slipped.
   - The user's task or time-block system, if tracked: planned vs actual, unplanned work share, time by topic, blocks closed late or not done.
   - Content results, if they publish: per-post numbers and audience growth week over week.
   - To-dos: done this week, open, overdue, due next week.
   - Slipped items: how many times each moved, and why.
   - **Accounts.** Run the Account review as SKILL.md → Works with says (Weekly, for the week of step 1), and put its lines under an `## Accounts` heading.

   Also draft **Atlas's read and recommendations**: 3-6 concrete recommendations, ordered by expected impact, each tied to this week's evidence (a number, a pattern across dailies, a repeated slip), benchmarked against the user's own constraints and rules, not an ideal week.
   - First read the "Atlas's Read and Recommendations" tables of the last few weekly reviews: don't re-propose what the user rejected or deferred unless their reason no longer holds.
   - Read the dailies' Feedback, as "Recorded conclusions" quotes it: the same improvement on 3 or more days, or a change to try that a later day records as not held, is a candidate, with those days as evidence.
   - Read the open learnings (`status: open`) in `areas/learning/daily-learnings/` agreed on or before the week's last day, and draft whether each held, from this week's evidence dated after it was agreed.

4. **Walk through the questions** with the user, starting from the prep version:

- **Wins & Accomplishments**: what went well, what progress?
- **Challenges & Learnings**: what didn't go as planned, what did you learn?
- **Key Metrics**: planned vs actual, extra work, content results, anything else tracked, against last week.
- **What slipped**: which items moved, how often, what that says about planning.
- **How the week felt**: energy, focus, anything outside work that shaped it.
- **Open Loops**: what's unfinished or needs follow-up?
- **Next Week Focus**: top 3 priorities, important dates.
- **Atlas's read**: present the recommendations after the user's own answers. Record each agreed, changed or rejected answer in the table. Write adopted ones into the user's planning rules (or wherever they keep standing rules); keep rejected or deferred ones in the table so later reviews don't propose them again.
- **Learnings**: the drafted result for each open learning, with evidence, and new learnings worth keeping, numbered, each with its change to try. The user agrees each result and picks the numbers; step 8 writes only those.

5. **File what belongs elsewhere.** The weekly file is a summary with pointers. Anything worth saving about a specific project or area goes into its folder (never the feedback, agent mistakes or learnings behind it), and the weekly file links to it:
   - Clarifications and decisions (a new plan, a changed approach, a scope call): a new or updated note.
   - Recommendations about one project or area: its notes, with their own table of answers.
   - Facts the user states that the notes lack (status, owners, what's left): those notes.

   In the weekly file, keep one line per item: what was decided, plus the path to where it lives.

6. **Agent mistakes.** Find the corrections the user had to make to agents this week, the wrong assumptions and the rework, and what each cost. A prep version (step 3) drafts them before the session.
   - Read the week's agent sessions as SKILL.md → Works with says (Agent sessions): the user's prompts that correct an agent or have it redo work, the calls the user stopped, and failures that repeat in a session. The log keeps only the start of what the user typed and never the replies, so each hit is a candidate the user confirms. Add the items a daily still records under an Agent mistakes section, as "Recorded conclusions" quotes them.
   - For each confirmed mistake, write what happened, its cost as the sessions or the user show it (turns, time, work redone), never a guess, and one change. The change goes into the agent's instructions (the skill, the plugin or the user's rules for agents), never more checking for the user.
   - The same mistake twice or more in the week is a pattern: propose its change, with the sessions or days as evidence. A single mistake is recorded, not proposed.

   Show the mistakes and the proposed changes. **Stop and wait.** Record each answer in the Agent Mistakes table. Write an agreed change to the user's rules for agents where they keep them, and file an agreed change to a skill or a plugin as SKILL.md → Works with says (Feedback).

7. **Clean up agent memory.** Agent memory holds only corrections not yet approved as rules. If your harness keeps memory files the user can review, go entry by entry: show its exact text, the outcome you propose, where it would go and what would be removed, then **Stop and wait.** Each entry ends one of four ways, by the user's call:
   - **Keep unchanged**: open to any entry, of any age.
   - **Becomes a rule**: write it into the user's rules, wherever their setup keeps them.
   - **Moves to the brain**: project or account state (a status, an owner, a client's preference) goes into that project's or area's notes, as step 5 does. Offer it only once you found that note in a configured brain (rule 2 of **Brain**) or the user names the destination; never into the rule 5 fallback.
   - **Stale**: remove it.

   Before removing an approved entry, check with a fresh read that its rule or note write landed; if not, keep it. Read the memory file again and remove only that entry. Delete a file only when left empty and the user approved, and keep any memory index in step. No memory files: skip.

8. **Save** the finished version into the same file, and the step 5 notes where they belong.
   - Update the learnings as `templates/learning.md` says: write each open learning's agreed result and status (`held`, `dropped`, or `open` while the user keeps trying it), and create a file for each number picked, linked from the weekly file (none picked, no file).
   - Commit and push only when a brain is configured (rule 2 of **Brain**) and it is a git repository. With no brain (rule 5), the file sits in the current folder, feedback, agent mistakes and learnings stay in chat, and no git runs.
   - If the user keeps a recurring review slot, make sure next week's exists.
