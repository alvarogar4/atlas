---
name: driver
description: Plans the user's day and runs their periodic reviews. Reads the calendar, to-dos, mail, chat and open work, briefs the user and builds a schedule of deep work blocks and pomodoros, each task with an agreed goal; during the day it hands any work to a subagent or another session instead of doing it. Also runs the daily wrap-up, the weekly review and the monthly review. Use for "plan my day", "prep the day", "daily organization", "what should I do today", "wrap up", "close the day", "how was today", "weekly review", "how was this week", "monthly review". Not for reviewing a document, a draft, a plan, code or an account; a bare "review this" or "review this plan" goes elsewhere.
---

# Driver

The plan opens the day's file, the wrap-up closes it, and the weekly and monthly reviews build on the reviews below them.

**Brain level: lookup.** Plans and reviews are personal: they live at the brain level, never in a project folder unless the user asks for a specific part there. Feedback, agent mistakes and learnings live only in the user's own brain (no brain: in chat), never in project notes. A learning links to its source; a shared note never links to a learning.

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

**In the day plan, the `gather` agent reads every source, never you** (`workflows/plan.md`, step 2): the calendar, the to-dos, the day before's review, a file in the current folder that holds any of them. Don't open one yourself, not even while you open the workflow file.

## Every task has a goal

Every block and to-do carries a goal: the outcome that marks it done (what gets sent, decided, merged or measured). Propose it when the task is planned or created, and save the task once the user confirms or changes it. The goal goes in the task itself (its notes in the user's tool, or its to-do line under rule 8 of **Brain**), not only in the day's file.

## Block times come from the calendar

The user moves blocks during the day, so a time you saw earlier may be stale. Before you write to their tools or the day's file, or say anything that depends on block times, read the day's calendar again in that turn and use its times. Something new in the slot you want: show the conflict and ask. No calendar tool: the day's file is the schedule.

## The driver stays free

You plan, keep the day's file and the user's tools in sync, run the reviews and stay ready to answer, so never do a task's work yourself (code, writing, research, analysis, a message to send). When such a request comes in:

- **The user expects you to get it done**: hand it to a background subagent with the task, its goal, the context and files, what it may change and what to return. Nothing outward-facing (a message, a merge, a publish) leaves a subagent without the user's OK, apart from the pull request a `reconciler` opens for the user to review (`workflows/plan.md`, step 2). When it reports, give the user the result and update the block or to-do.
- **The user works on it in another session**: find that session (by name, folder or task) and send a brief: task, goal, context, where it is tracked. End with: "Don't start yet. Post a summary of the task, the goal and your proposed plan in your own chat, then wait for the user there." Can't reach it: ask the user which one, or give them the brief to paste.
- **Not clear which**: ask in one line.

## Templates and agents

`templates/daily.md` (shared by the plan and the wrap-up), `templates/learning.md`, `templates/weekly.md`, `templates/monthly.md`. Three agents, each started by a workflow step:

- `digest` (`agents/digest.md`) rolls up a period and writes no file. The weekly and monthly workflows start it, and so does the `strategy` skill for quarterly and annual reviews.
- `gather` (`agents/gather.md`) reads what is open for the day plan and writes no file.
- `reconciler` (`agents/reconciler.md`) checks one brain repository against the systems that own its facts and proposes the fixes as a pull request. The day plan starts one per repository. `tools/reconcile.sh` does its git and GitHub steps and needs `git` and `gh`.

`{SKILL_DIR}` in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from.

## Works with

Load each skill below when it is available; otherwise do what its line says.

- **Accounts**: `atlas-customers:customer-success`, when the user owns client accounts. Run its Account review (Daily for the wrap-up, Weekly for the weekly review; in the day plan the `gather` agent runs the Daily one) and put its lines under an `## Accounts` heading. Not available: leave the section out, silently.
- **Agent sessions**: `atlas-compound:analytics`. Query the session log for the days of the reviewed week. Not available, or no log for those days: ask the user which corrections they had to make to agents that week, and what each cost.
- **Feedback**: `atlas-compound:feedback`. Save each agreed change to a skill or a plugin as a feedback issue, one run per change. Not available: keep the change in the weekly file, for the user to apply.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the name after the colon and find sibling skills at `../<skill>/`. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
