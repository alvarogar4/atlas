# Workflow: Daily wrap-up
**Purpose**: Close the day in about 10 minutes with the user, so nothing stays as "I'll remember" and each day's lessons compound into the weekly review.

**Setup**: run **Brain** from SKILL.md.

**File**: the day's file, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md`, the one the day plan opens when there is one (path, ISO week and layout in `templates/daily.md`). A wrap-up after midnight still reviews the previous day. Each learning the user keeps gets its own file, `{BRAIN_PATH}/areas/learning/daily-learnings/{YYYY-MM-DD}-{learning-slug}.md` (layout in `templates/learning.md`).

## Process

Before step 1, read on your own:
- The user's task or time-block system (planned vs actual), their to-dos (rule 8 of **Brain**), tomorrow's calendar, and the day's file if a draft exists.
- The alert or monitoring sources (those the morning brief read, or the user's configured ones): alerts still firing and entries since the brief (or over the reviewed day, with no brief). Merge entries about the same incident into one, group by source, skip test entries, flag urgent ones. Read only: acknowledge nothing unless the user asks.

**Accounts.** Run the Account review as SKILL.md → Works with says (Daily), and put its lines under an `## Accounts` heading.

1. **Questions**: ask everything those sources can't answer: open or unclosed blocks, background work and its results, why something moved or didn't happen, goals for carry-overs that lack one, and, when you can't read the day's agent sessions, the corrections the user had to make to them. One message, a short list, only the questions: the read comes in step 3. **Stop and wait.**
2. **Verify**: check the day's file is complete (blocks with planned vs actual, per-topic notes, open items, tomorrow, to-do delta). Then:
   - In the user's task system, close only items of the reviewed day whose outcome the user confirmed, with what actually happened. Never close an item created during this review or dated after the reviewed day.
   - Give each carry-over its new date, and its goal from step 1, where rule 8 of **Brain** says: the existing to-do or task gets the new date in place (in `.todos/`, its line moves). Create a new one only for a distinct remainder: never a second copy, never in the review file.
   - Then write the missing pieces of the file, from the changes that actually landed.
3. **Conclusions**: give your read on the day: what moved, what slipped and why, patterns across days, risks for tomorrow, every urgent or unresolved alert incident. Benchmark against the plan and the user's own rules, not an ideal day. The user corrects what's off.

   **Feedback**, with the read: a candid coach's take on how the day was worked, not what got done. Don't soften it.
   - Give 2 to 4 things to improve and 1 or 2 that worked, each with evidence from the day: a block that ran over and by how much, an interrupted protected block, context switching, a late finish, reviews piling up. A thin day gets fewer.
   - End each improvement with one concrete change to try ("stop at the planned end and move the rest to the next day's first block", not "manage time better").
   - Say whether each change still open from the last final day held.
   - Agent mistakes: corrections the user had to make, wrong assumptions and rework, with their cost as shown, never a guess. Their fix goes into the agent's instructions, never more checking for the user.
   - Number the learnings worth keeping and ask which to keep. Agreeing the read keeps none.

   **Stop and wait.** Send the read and feedback once step 1 is answered (or right away if it had nothing to ask), short, even when the request sounds complete ("nothing else"). Until the user agrees both the read and the feedback, the day's file is at most a draft: no "Read on the day", Feedback or learning file, no `git commit` or `git push`.
4. **Final**, only once the user agreed the read and the feedback: write the agreed read into "Read on the day", the agreed feedback into "Feedback", and one learning file per number picked, linked from "Feedback" (none picked, no file). Set `status: final` and save. Commit and push only when a brain is configured (rule 2 of **Brain**) and it is a git repository. With no brain (rule 5), the file sits in the current folder, feedback and learnings stay in chat, and no git runs.

If the user shares notes during the day, keep the day's file as a draft; the wrap-up finishes it.
