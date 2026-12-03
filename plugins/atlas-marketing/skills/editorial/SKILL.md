---
name: editorial
description: What to publish and when. Content themes, the content calendar (plan the next one, view the current one) and the pool of post ideas. Use for "plan the content calendar", "what is scheduled this week", "add a theme", "save these post ideas", "which ideas are open".
---

# Editorial

A project's publishing plan: its content themes, its content calendar and the pool of post ideas the calendar picks from.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| View the content calendar, what is scheduled | `calendar/view.md` and `entities/calendar.md` |
| Plan the next content calendar | `calendar/plan.md` and `entities/calendar.md` |
| Create, list, edit, archive or restore a theme | `entities/theme.md` |
| Save, find or update post ideas | `entities/ideas.md` |
| Audiences, brand voice | the `brand` skill |
| Work on one piece of content | the `content` skill |

## Setup

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md`, `{PROJECT_PATH}/marketing/brand-voice.md`, `{PROJECT_PATH}/marketing/visual-identity.md`. The project's files win over this plugin's defaults (channel templates, CTA patterns, formatting rules): load them before any work. The workflow files write `{PROJECT_PATH}` or `${PROJECT_PATH}` for the resolved project root and `{PROJECT}` for its name.

## How it fits

Themes say what to write about: topic areas with their audience, channels, key messages and target frequency. Calendars say when and why: a few weeks of scheduled entries under one phase objective, each entry with its own objective. Post ideas are the bench a calendar picks from.

The `content` skill reads the themes and the calendar for every piece and never copies them. Change a theme or a calendar here, and the next piece picks the change up.

## Where files go

| What | Path |
| --- | --- |
| Themes | `{PROJECT_PATH}/marketing/themes/{slug}.md`, archived ones in `themes/_archived/` |
| Calendars | `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`, named by the ISO weeks they cover |
| Post ideas | `{PROJECT_PATH}/marketing/ideas/{YYYY-MM-DD}-{topic}.md`, one file per session that produced ideas |

File names, frontmatter and the `related` rules are in `../content/reference/layout.md`.

## Works with

**Project and brain.** `atlas-core` owns the brain and its projects. If the `atlas-core:second-brain` skill is available, use it to create a project, to define its `context.md`, or to search the notes. If it is not, a configured brain is still used (**Brain** and **Project** above find it without `atlas-core`), and the current folder applies only when there is no brain; either way the layout is the one in `../content/reference/layout.md`. When `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
