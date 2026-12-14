# Weekly review

Reflects on the week with the user, turns its patterns into agreed changes, and plans the next one.

**File**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-WXX}-weekly.md`, next to the week's dailies (`templates/weekly.md`).

## Process

1. **Get the week** (`workflows/periods.md` → The week). Every step uses that week and its Monday and Sunday, never today's.

2. **Gather the week with the `digest` agent**, always, before the prep and the questions: it keeps the dailies and tool output out of this conversation. First list the project roots and their knowledge sources (`workflows/periods.md` → Project roots), and in each root the week's content results, paths only: `find "{project root}" -name '5_results*.md' -newermt "{day before the first day} 23:59:59" ! -newermt "{last day} 23:59:59"`. A project with a knowledge source goes in even when the find printed nothing: it can keep its results only there. Then:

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

Return the Digest block defined in your instructions. Do not create or change any file."
```

   Build the next steps on its block, "Recorded conclusions" included, without reading the dailies yourself. If the agent type is not available, start a fresh subagent with the body of `agents/digest.md` followed by the filled prompt.

3. **Prepare before the session.** If the review is scheduled, write a prep version of the file first, from the Digest block: every data-backed section, with what only the user can write marked (wins they care about, learnings, how the week felt, top 3 priorities). Add the blocks closed late or not done from the user's task or time-block system to Key Metrics, and the Account review (SKILL.md → Works with, Weekly) under an `## Accounts` heading. The session finishes the same file.

   Also draft **Atlas's read and recommendations**: 3 to 6 concrete recommendations, ordered by expected impact, each tied to this week's evidence (a number, a pattern across dailies, a repeated slip) and the user's own constraints and rules.
   - Don't re-propose what the "Atlas's Read and Recommendations" tables of the last few weekly reviews show the user rejected or deferred, unless their reason no longer holds.
   - From the dailies' Feedback, as "Recorded conclusions" quotes it: the same improvement on 3 or more days, or a change to try that a later day records as not held, is a candidate, with those days as evidence.
   - Draft whether each open learning (`status: open` in `areas/learning/daily-learnings/`, agreed on or before the week's last day) held, from this week's evidence dated after it was agreed.

4. **Walk through the questions** with the user, from the prep version, one per template section: wins, challenges and learnings, key metrics against last week, what slipped and what that says about planning, how the week felt, open loops, next week's top 3 priorities and dates. Then:
   - **Atlas's read**: the recommendations, after the user's own answers. Record each answer (agreed, changed or rejected) in the table. Write adopted ones into the user's planning rules (or wherever they keep standing rules); rejected or deferred ones stay in the table so later reviews don't propose them again.
   - **Learnings**: the drafted result for each open learning, with evidence, and new learnings worth keeping, numbered, each with its change to try. The user agrees each result and picks the numbers; step 8 writes only those.

5. **File what belongs elsewhere.** The weekly file is a summary with pointers: one line per item, what was decided and the path where it lives. Clarifications, decisions, recommendations about one project or area, and facts the user states that the notes lack go into that project's or area's notes (never the feedback, agent mistakes or learnings behind them).

6. **Agent mistakes**: the corrections the user had to make to agents this week, the wrong assumptions and the rework, and what each cost. A prep version drafts them.
   - Read the week's agent sessions (SKILL.md → Works with, Agent sessions): prompts that correct an agent or have it redo work, calls the user stopped, failures that repeat in a session. The log keeps only the start of what the user typed, so each hit is a candidate the user confirms. Add the items a daily still records under Agent mistakes, as "Recorded conclusions" quotes them.
   - For each confirmed mistake: what happened, its cost as the sessions or the user show it, never a guess, and one change to the agent's instructions (the skill, the plugin or the user's rules for agents), never more checking for the user. Propose a change only for a mistake seen twice or more; a single one is recorded.

   Show the mistakes and the proposed changes. **Stop and wait.** Record each answer in the Agent Mistakes table. Write an agreed change to the user's rules for agents where they keep them; file an agreed change to a skill or a plugin as SKILL.md → Works with says (Feedback).

7. **Clean up agent memory.** Agent memory holds only corrections not yet approved as rules. If your harness keeps memory files the user can review, go entry by entry: show its exact text, the outcome you propose, where it would go and what would be removed, then **Stop and wait.** Each entry ends one of four ways, by the user's call:
   - **Keep unchanged**, at any age.
   - **Becomes a rule**: write it into the user's rules, wherever their setup keeps them.
   - **Moves to the brain**: project or account state goes into that project's or area's notes, as in step 5, only once you found that note in a configured brain or the user names the destination; never into the rule 5 fallback.
   - **Stale**: remove it.

   Remove an approved entry only after a fresh read shows its rule or note landed, and only that entry. Delete a file only when left empty and the user approved, and keep any memory index in step. No memory files: skip.

8. **Save** the finished version into the same file, and the step 5 notes where they belong.
   - Update the learnings as `templates/learning.md` says: each open learning's agreed result and status (`held`, `dropped`, or `open` while the user keeps trying it), and a file for each number picked, linked from the weekly file.
   - With no brain, feedback, agent mistakes and learnings stay in chat.
   - If the user keeps a recurring review slot, make sure next week's exists.
