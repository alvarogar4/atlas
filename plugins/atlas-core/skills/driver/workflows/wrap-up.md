# Daily wrap-up

Closes the day with the user in about 10 minutes, so nothing stays as "I'll remember" and the day's lessons feed the weekly review.

**Files**: the day's file, `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md` (`templates/daily.md`); a wrap-up after midnight still reviews the previous day. Each learning the user keeps gets its own file (`templates/learning.md`).

## Process

Before step 1, read on your own:

- The user's task or time-block system (planned vs actual), their to-dos (rule 8 of **Brain**), tomorrow's calendar, and the day's draft if there is one.
- The alert sources the day plan read, since the brief (or over the whole day), read only: alerts still firing or not yet acknowledged, and new entries, one line per incident by source, test entries skipped, urgent ones flagged. Never acknowledge, resolve, mute or mark seen unless the user asks.
- The Account review (SKILL.md → Works with, Daily), under an `## Accounts` heading.

1. **Questions**: one short message with only what those sources can't answer: open or unclosed blocks, background work and its results, why something moved or didn't happen, goals for carry-overs that lack one. The read comes in step 3. Ask them in your final reply and end it with them: no status line or sign-off after the last question. **Stop and wait.**
2. **Complete the day's file** (blocks planned vs actual, per-topic notes, open items, tomorrow, to-do delta):
   - In the task system, close only items of the reviewed day whose outcome the user confirmed, with what actually happened. Never close an item created during this review or dated after the reviewed day.
   - Give each carry-over its new date and goal in place on the existing to-do or task (rule 8 of **Brain**); a new one only for a distinct remainder, never in the review file.
   - Write the file's missing pieces from the changes that actually landed.
3. **Conclusions**: your read on the day: what moved, what slipped and why, patterns across days, risks for tomorrow, every urgent or unresolved alert, against the plan and the user's own rules.

   With it, **feedback**: a candid coach's take on how the day was worked, not what got done.
   - 2 to 4 things to improve and 1 or 2 that worked, each with evidence from the day (a block that ran over and by how much, an interrupted protected block, context switching). A thin day gets fewer.
   - Each improvement ends with one concrete change to try ("stop at the planned end and move the rest to the next day's first block", not "manage time better").
   - Say whether each change still open from the last final day held.
   - Number the learnings worth keeping and ask which to keep. Agreeing the read keeps none.

   **Stop and wait.** Send the read and feedback once step 1 is answered (right away if it asked nothing), short, even when the request sounds complete ("nothing else"). Until the user agrees both, the day's file stays a draft: no "Read on the day", Feedback or learning file, no `git commit` or `git push`.
4. **Final**, once both are agreed: write the read into "Read on the day", the feedback into "Feedback", and one learning file per number picked, linked from "Feedback". Set `status: final` and save. With no brain, feedback and learnings stay in chat.

Notes the user shares during the day keep the file a draft; the wrap-up finishes it.
