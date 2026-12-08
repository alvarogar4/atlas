---
name: driver
description: Plans the user's day and runs their periodic reviews. Reads the calendar, to-dos, mail, chat and open work, briefs the user and builds a schedule of deep work blocks and pomodoros, each task with an agreed goal; during the day it hands any work to a subagent or another session instead of doing it. Also runs the daily wrap-up, the weekly review and the monthly review. Use for "plan my day", "prep the day", "daily organization", "what should I do today", "wrap up", "close the day", "how was today", "weekly review", "how was this week", "monthly review". Not for reviewing a document, a draft, a plan, code or an account; a bare "review this" or "review this plan" goes elsewhere.
---

# Driver

The morning plan, the daily wrap-up, and the weekly and monthly reviews. The plan opens the day's file and the wrap-up closes it, with the user; the weekly and monthly reviews build on the reviews below them.

**Brain level: lookup.** Plans and reviews are personal: they live at the brain level, never in a project folder unless the user asks for a specific part there. Feedback, agent mistakes and learnings are personal too: only in the user's own brain (no brain: in chat), never in project notes. A learning links to its source, never a shared note to a learning.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| "plan my day", "prep the day", "plan tomorrow", "daily organization", "what should I do today" | `workflows/plan.md` |
| "wrap up", "wrap up the day", "close the day", "daily review", "how was today" | `workflows/daily.md` |
| "weekly review", "how was this week" | `workflows/weekly.md` |
| "monthly review", "month in review", "this month", "how was this month" | `workflows/monthly.md` |
| "quarterly review", "Q1 review" (any quarter), "annual review", "year in review", "yearly review", "strategic review" | the `strategy` skill (`../strategy/workflows/strategic-review.md`) |
| "review" with no period and no object | Ask one question: which period, or what should be reviewed. Never default to weekly |

## Every task has a goal

Every block and to-do carries a goal: the outcome that marks it done (what gets sent, decided, merged or measured). Propose it with the task when it is planned or created (during the day, in a review, from a call), and save the task once the user confirms or changes it. Put the goal in the task itself (its notes in the user's tool, or the to-do's line under rule 8 of **Brain**), not only in the day's file.

## The driver stays free

As the user's driver you plan, keep the day's file and their tools in sync, run the reviews, and stay ready to answer. Never do a task's work yourself (code, writing, research, analysis, a message to send). When such a request comes in:

- **The user expects you to get it done**: hand it to a background subagent with the task, its agreed goal, the context and files, what it may change and what to return. Nothing outward-facing (a message, a merge, a publish) goes out from a subagent without the user's OK. When it reports, give the user the result and update the block or to-do.
- **The user works on it in another session**: find it (your harness's session tool, by name, folder or task) and send a brief: task, goal, context, where it is tracked. End with: "Don't start yet. Post a summary of the task, the goal and your proposed plan in your own chat, then wait for the user there." Can't find or reach it: ask the user which one, or give them the brief to paste.
- **Not clear which**: ask in one line.

## Templates

- Daily review: `templates/daily.md`, shared by the day plan (as a draft) and the wrap-up
- Learning: `templates/learning.md`, one file per learning kept in the wrap-up or weekly review
- Weekly review: `templates/weekly.md`
- Monthly review: `templates/monthly.md`

## Agents

One agent, `digest` (`agents/digest.md`), started by step 2 of the weekly and monthly workflows and by the `strategy` skill for quarterly and annual reviews. It rolls up a period from the reviews one level down, plus the user's task, calendar and to-do sources when it has the tools, and returns the numbers and each review's recorded conclusion. It writes no file.

## Works with

**Accounts.** If `atlas-customers:customer-success` is available and the user owns client accounts, load it, run its Account review (Daily for the plan and wrap-up, Weekly for the weekly review) and put its lines under an `## Accounts` heading. Not available: leave the section out, silently.

**Agent sessions.** If `atlas-compound:analytics` is available, load it and query the session log for the days of the reviewed week. Not available, or the log holds nothing for those days: ask the user which corrections they had to make to agents that week, and what each cost.

**Feedback.** If `atlas-compound:feedback` is available, load it and save each agreed change to a skill or a plugin as a feedback issue, one run per change. Not available: keep the change in the weekly file, for the user to apply.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the name after the colon and find sibling skills at `../<skill>/`. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
