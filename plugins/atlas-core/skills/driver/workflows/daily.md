# Workflow: Daily wrap-up
**Purpose**: Close the day in about 10 minutes, together with the user, so nothing stays as "I'll remember" and each day's lessons compound into the weekly review.

**Setup**: run **Brain** from SKILL.md.

**File**: the day's file, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md`, the same file the day plan opens. Its path, the ISO week it sits under and its layout are in `templates/daily.md`. A wrap-up after midnight still reviews the previous day.

## Process

Before step 1, read on your own whatever the user keeps the day in: their task or time-block system (planned vs actual), their to-dos (rule 8 of **Brain**), the alert or monitoring sources (the ones the morning brief read, or the user's configured ones when there was no brief): the alerts still firing and the entries since the brief, or over the reviewed day when there was none, one per incident, grouped by source, test entries skipped, urgent ones flagged; read only, nothing acknowledged unless the user asks, tomorrow's calendar, and the day's file if a draft already exists. Ask only what those can't answer.

**Accounts.** Run the Account review as SKILL.md → Works with says (Daily), and put the lines it returns under an `## Accounts` heading.

1. **Questions**: ask the user everything you can't answer from those sources: open or unclosed blocks, background work and its results, why something moved or didn't happen, and, when you can't read the day's agent sessions, the corrections the user had to make to them. One message, short list.
2. **Verify**: check the day's file is complete (blocks with planned vs actual, per-topic notes, open items, tomorrow, to-do delta). In the user's task system, close only the items that belong to the reviewed day and whose outcome the user confirmed, with what actually happened. Never close an item created during this review or dated after the reviewed day. Give each carry-over its new date, and its goal if it has none yet (propose it in step 1), where rule 8 of **Brain** says: the existing to-do or task gets the new date in place (in `.todos/`, its line moves); create a new one only for a distinct remainder, never a second copy (and never in the review file: it holds context, not to-dos). Then write the missing pieces.
3. **Conclusions**: give your read on the day: what moved, what slipped and why, patterns across days, risks for tomorrow, and every urgent or unresolved alert incident. Benchmark against the plan and the user's own rules, not an ideal day. The user corrects what's off and you discuss it.

   **Feedback**, with the read and benchmarked the same way: how the day was worked, not what got done, the way a candid coach would say it. Give 2 to 4 things to improve and 1 or 2 that worked, each tied to evidence from the day: a block that ran over and by how much, a protected block that got interrupted, context switching, a finish past the planned end, review items piling up faster than they got cleared. Evidence wins over the count: on a thin day, give fewer. Don't soften it. End each improvement with one concrete change for tomorrow ("stop at the planned end and move the rest to tomorrow's first block", not "manage time better"). Agent mistakes count too: each correction the user had to make, wrong assumption or piece of rework an agent caused, with what it cost.

   **Stop and wait.** Send the questions of step 1 and the read and feedback of step 3, then wait for the user's answer. Do this even when the request sounds complete ("nothing else"): the read and the feedback are theirs to agree. Until they agree them, the day's file is at most a draft: write no "Read on the day" or "Feedback", and run no `git commit` or `git push`.
4. **Final**, only after the user agreed the read and the feedback: write the agreed conclusions into the file's "Read on the day" section and the agreed feedback into "Feedback", set `status: final`, and save. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and that folder is a git repository. With no brain configured the file sits in the current folder (rule 5): run no git command there.

Keep the day's file as a draft during the day if the user shares notes; the wrap-up turns it into the final version.
