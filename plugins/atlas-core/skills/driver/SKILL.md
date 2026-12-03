---
name: driver
description: Runs the user's day and periods. Plans the day ("plan my day", "prep the day", "daily organization", "what should I do today") by reading the calendar, to-dos, mail, chat and open work, briefing the user and building a schedule of deep work blocks and pomodoros, each task with an agreed goal. During the day it stays the user's driver and hands any work to a subagent or another session instead of doing it. Also the daily wrap-up ("wrap up", "close the day", "how was today"), the weekly review ("weekly review", "how was this week") and the monthly review. Never for reviewing a document, a draft, a plan, code or an account. A bare "review this" or "review this plan" is not for this skill.
---

# Driver

The user's day and periods: the morning plan, the daily wrap-up, the weekly review and the monthly review. The plan opens the day's file and the wrap-up closes it, together with the user; the weekly and monthly reviews are built from the reviews below them.

**Brain level: lookup.** Plans and reviews are personal and live at the brain level: never write one into a project folder unless the user asks for a specific part to go there.

<!-- BEGIN ATLAS BRAIN CONTRACT (identical in every Atlas skill; scripts/check-brain-contract.sh compares the copies) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line above says how this skill uses it. Do this before anything else in the skill:

1. **Level `none`**: this skill needs no brain. Do not look for one and do not load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits, and rule 6 still applies.
2. **Find the brain.** Use `ATLAS_BRAIN_PATH` if the conversation already gives it. Otherwise read that one key, never the whole config file: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then printf '%s\n' "$ATLAS_BRAIN_PATH"; elif [ ! -d "$cfg" ] && v="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null)"; then printf '%s\n' "$v" | tail -n 1 | tr -d '\r"' | tr -d "'"; elif [ -e "$cfg" ] || [ -L "$cfg" ]; then echo "CONFIG NOT READABLE: $cfg"; else echo; fi`. The command already drops quotes; expand a leading `~/`. Read any other `ATLAS_` key the same way, one key per command. Then:
   - `CONFIG NOT READABLE` came back: the config file is there but could not be read, so nobody knows whether a brain is configured. Stop. Show the path, and write nothing until the user fixes it or tells you where to work.
   - Nothing came back: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: a brain is configured but was not found. Stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), say so, and write nothing until the user fixes the path or tells you where to work.
   - An existing folder: that is the brain, written `{BRAIN_PATH}` in this skill's files.
3. **Level `lookup`**: no project is needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (the **Project** section of this skill). Then read, when they exist, `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md`, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as if it were the brain or the project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: that folder is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain carries a `related` list in its frontmatter: the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks, `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when this skill's template leaves the field out. With no brain configured, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task or to-do tool when they have one: their setup, rules or memory name it. If that tool exists but cannot be reached now, do not fall back: list the to-dos in your reply so the user can add them. With no tool at all, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (with no brain configured, `.todos/` in the current folder); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the to-do's notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: move the line to that date's file and add `moved from {YYYY-MM-DD}`, after reading both files, leaving their other lines as they are. A to-do has one live copy: change it where it is, never add a second. The open to-dos are the unticked lines in the files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch right away: once the step that saves it is done (and any wait the workflow sets is over), commit only the files this task changed and push. No feature branch and no pull request for brain notes. Resolve the repository first (`git -C {folder} rev-parse --show-toplevel`): a project can be its own repository inside the brain, with its own remote. If the checkout is on another branch, ask before committing. If the push is rejected, merge the remote branch in and push again; never force-push. A project's own `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. With no brain configured, rule 5 applies: no git.
10. **Shared brains get no private material.** A repository or knowledge source that other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, career, health and money, feedback about people, their view of the team, and anything they told you in confidence. Before you commit to a shared repository or write to a shared source, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask the user before you commit: git history keeps it even after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

## What to read

| What the user wants | Read |
| --- | --- |
| "plan my day", "prep the day", "plan tomorrow", "daily organization", "what should I do today" | `workflows/plan.md` |
| "wrap up", "wrap up the day", "close the day", "daily review", "how was today" | `workflows/review.md` → Daily |
| "weekly review", "how was this week" | `workflows/review.md` → Weekly |
| "monthly review", "month in review" | `workflows/review.md` → Monthly |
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

- Daily, Weekly and Monthly Review: `templates/review.md` (the day plan writes the Daily Review as a draft)

## Agents

This skill has one agent, `digest` (`agents/digest.md`). Step 2 of the Weekly and of the Monthly workflow starts it, and the `strategy` skill calls it for the quarterly and annual reviews. It rolls up one period from the reviews one level down (a week's dailies, a month's weekly reviews, a quarter's or a year's monthly reviews), plus the user's task, calendar and to-do sources when it has the tools, and returns the numbers plus the conclusion each review recorded. It writes no file.

## Works with

**Accounts.** If the `atlas-customers:customer-success` skill is available and the user owns client accounts, load it, run its Account review (Daily for the day plan and the wrap-up, Weekly for the weekly review) and put the lines it returns under an `## Accounts` heading. If it is not available, leave the section out and do not mention it.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
