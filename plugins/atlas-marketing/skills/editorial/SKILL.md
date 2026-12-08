---
name: editorial
description: Decides what to publish and when. Manages content themes, the content calendar (plan the next one, view the current one) and the pool of post ideas. Use for "plan the content calendar", "what is scheduled this week", "add a theme", "save these post ideas", "which ideas are open".
---

# Editorial

A project's publishing plan. Themes say what to write about. Calendars say when and why: a few weeks of scheduled entries under one phase objective, each with its own angle (an opinion or a question) and objective. Post ideas are the bench a calendar picks from. The `content` skill reads the themes and the calendar for every piece and never copies them, so a change here reaches the next piece.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read | Its files |
| --- | --- | --- |
| View the content calendar, what is scheduled | `entities/calendar.md` → View | `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`, named by the ISO weeks they cover |
| Plan the next content calendar | `workflows/plan-calendar.md` and `entities/calendar.md` | The same |
| Create, list, edit, archive or restore a theme | `entities/theme.md` | `{PROJECT_PATH}/marketing/themes/{slug}.md`, archived ones in `themes/_archived/` |
| Save, find or update post ideas | `entities/ideas.md` | `{PROJECT_PATH}/marketing/ideas/{YYYY-MM-DD}-{topic}.md`, one file per session that produced ideas |
| Audiences, brand voice | the `brand` skill | |
| Work on one piece of content | the `content` skill | |

File names, frontmatter and the `related` rules are in `../content/reference/layout.md`.

## Setup

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md`, `{PROJECT_PATH}/marketing/brand-voice.md` and `{PROJECT_PATH}/marketing/visual-identity.md`. Load them before any work: they win over every default in this plugin (channel templates, CTA patterns, formatting rules). In this skill's files, `{PROJECT_PATH}` is the resolved project root and `{PROJECT}` its name: values you write in, not shell variables.

## Works with

`atlas-core` owns the brain and its projects. If the `atlas-core:second-brain` skill is available, use it to create a project, to define its `context.md` or to search the notes. If it is not, there is no brain (**Brain** above): work in the current folder with the layout in `../content/reference/layout.md`, or the repository's own. When `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the skill or agent after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
