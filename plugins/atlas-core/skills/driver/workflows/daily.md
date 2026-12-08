# Workflow: Daily wrap-up
**Purpose**: Close the day in about 10 minutes with the user, so nothing stays as "I'll remember" and each day's lessons compound into the weekly review.

**Setup**: run **Brain** from SKILL.md.

**File**: the day's file the day plan opened, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` (path, ISO week and layout in `templates/daily.md`). A wrap-up after midnight still reviews the previous day. Each learning the user keeps gets its own file, `{BRAIN_PATH}/areas/learning/daily-learnings/{YYYY-MM-DD}-{learning-slug}.md` (layout in `templates/learning.md`).

## Process

Before step 1, read on your own:
- The user's task or time-block system (planned vs actual), their to-dos (rule 8 of **Brain**), tomorrow's calendar, and the day's file if a draft exists.
- The alert or monitoring sources (the ones the morning brief read, or the user's configured ones when there was no brief): alerts still firing and the entries since the brief (or over the reviewed day, with no brief). One line per incident, grouped by source, test entries skipped, urgent ones flagged. Read only: acknowledge nothing unless the user asks.

Ask only what those sources can't answer.

**Accounts.** Run the Account review as SKILL.md → Works with says (Daily), and put its lines under an `## Accounts` heading.

1. **Questions**: open or unclosed blocks, background work and its results, why something moved or didn't happen, and, when you can't read the day's agent sessions, the corrections the user had to make to them. One short message with only the questions: the read comes in step 3. **Stop and wait.**
2. **Verify**: check the day's file is complete (blocks with planned vs actual, per-topic notes, open items, tomorrow, to-do delta), then write the missing pieces.
   - In the user's task system, close only items of the reviewed day whose outcome the user confirmed, with what actually happened. Never close an item created during this review or dated after the reviewed day.
   - Each carry-over gets its new date, and a goal if it has none (proposed in step 1), where rule 8 of **Brain** says. The existing to-do gets the new date in place (in `.todos/`, its line moves). Create a new one only for a distinct remainder: never a second copy, and never in the review file (it holds context, not to-dos).
3. **Conclusions**: your read on the day: what moved, what slipped and why, patterns across days, risks for tomorrow, and every urgent or unresolved alert incident. Benchmark against the plan and the user's own rules, not an ideal day. The user corrects what's off and you discuss it.

   **Feedback**, with the read and benchmarked the same way: how the day was worked, not what got done, as a candid coach would say it. Give 2 to 4 things to improve and 1 or 2 that worked, each tied to evidence from the day: a block that ran over and by how much, a protected block that got interrupted, context switching, a finish past the planned end, review items piling up faster than they got cleared. Evidence wins over the count: on a thin day, give fewer. Don't soften it. Say whether each change still open held, with its evidence: those the last wrapped-up day (`status: final`) before the reviewed one proposed or marked not tried. End each improvement with one concrete change to try ("stop at the planned end and move the rest to the next day's first block", not "manage time better"). Agent mistakes count too: each correction the user had to make, wrong assumption or piece of rework an agent caused, with what it cost as the sessions or the user show it, never a guess. When step 1 asked the user for them, take them from the answers. The change for an agent mistake falls on the agent's instructions, never more checking for the user. Propose which items, if any, are worth keeping as learnings, numbered, each with its change to try, and ask which numbers to keep: agreeing the read picks none.

   **Stop and wait.** Send the read and feedback once the user answered step 1 (or right away if it had nothing to ask), short and shaped by those answers, even when the request sounds complete ("nothing else"): they are the user's to agree. Until then the day's file stays a draft: no "Read on the day", Feedback or learning file, no `git commit` or `git push`.
4. **Final**, only after the user agreed: write the agreed read into "Read on the day", the feedback into "Feedback", and one learning file per number picked, linked from "Feedback" (none picked, no file). Set `status: final` and save. Commit and push only when a brain is configured (rule 2 of **Brain** found its folder) and it is a git repository. With no brain configured, the file sits in the current folder (rule 5), the feedback and learnings stay in chat, and you run no git command there.

If the user shares notes during the day, keep the day's file as a draft; the wrap-up turns it into the final version.
