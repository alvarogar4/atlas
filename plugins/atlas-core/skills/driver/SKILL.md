---
name: driver
description: Plans the user's day and runs their periodic reviews. Reads the calendar, to-dos, mail, chat and open work, briefs the user and builds a schedule of deep work blocks and pomodoros, each task with an agreed goal; during the day it hands any work to a subagent or another session instead of doing it. Also runs the daily wrap-up, the weekly review and the monthly review. Use for "plan my day", "prep the day", "daily organization", "what should I do today", "wrap up", "close the day", "how was today", "weekly review", "how was this week", "monthly review". Not for reviewing a document, a draft, a plan, code or an account; a bare "review this" or "review this plan" goes elsewhere.
---

# Driver

The user's day and periods: the morning plan, the daily wrap-up, the weekly review and the monthly review. The plan opens the day's file and the wrap-up closes it, together with the user; the weekly and monthly reviews are built from the reviews below them.

**Brain level: lookup.** Plans and reviews are personal and live at the brain level: never write one into a project folder unless the user asks for a specific part to go there.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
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

Every block and every to-do carries a goal: the outcome that marks it done (what gets sent, decided, merged or measured). Align it with the user when the task is planned (the day plan) or when it is created (during the day, in a review, from a call): propose the goal with the task, and save the task once the user confirms or changes it. The goal goes into the task itself (its notes in the user's tool, or the to-do's line under rule 8 of **Brain**), not only into the day's file. A task or to-do that arrives without a goal gets one proposed before it is saved.

## The driver stays free

A session running this skill is the user's driver for the day: it plans, keeps the day's file and the user's tools in sync, and runs the reviews. It stays ready to answer, so it never does a task's work itself (code, writing, research, analysis, a message to send). When a request for that kind of work comes in:

- **The user expects the driver to get it done**: hand it to a subagent that runs in the background, and stay free for the user. The subagent's brief holds the task, its agreed goal, the context and files it needs, what it may change, and what to return. Nothing outward-facing (a message, a merge, a publish) goes out from a subagent without the user's OK. When it reports back, give the user the result and update the block or the to-do.
- **The user works on it in another session they opened**: find that session (with your harness's tool for listing and messaging sessions, matched by its name, folder or task) and send it a brief: the task, its goal, the context, and where it is tracked. End the brief with: "Don't start yet. Post a summary of the task, the goal and your proposed plan in your own chat, then wait for the user there." If you can't find or reach the session, ask the user which one it is, or give them the brief to paste.
- **Not clear which**: ask in one line.

## Templates

- Daily review: `templates/daily.md`, the one layout the day plan and the wrap-up share (the day plan writes it as a draft)
- Weekly review: `templates/weekly.md`
- Monthly review: `templates/monthly.md`

## Agents

This skill has one agent, `digest` (`agents/digest.md`). Step 2 of `workflows/weekly.md` and of `workflows/monthly.md` starts it, and the `strategy` skill calls it for the quarterly and annual reviews. It rolls up one period from the reviews one level down (a week's dailies, a month's weekly reviews, a quarter's or a year's monthly reviews), plus the user's task, calendar and to-do sources when it has the tools, and returns the numbers plus the conclusion each review recorded. It writes no file.

## Works with

**Accounts.** If the `atlas-customers:customer-success` skill is available and the user owns client accounts, load it, run its Account review (Daily for the day plan and the wrap-up, Weekly for the weekly review) and put the lines it returns under an `## Accounts` heading. If it is not available, leave the section out and do not mention it.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
