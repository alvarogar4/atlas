---
name: editorial
description: Decides what to publish and when. Manages content themes, the content calendar (plan the next one, view the current one) and the pool of post ideas. Use for "plan the content calendar", "what is scheduled this week", "add a theme", "save these post ideas", "which ideas are open".
---

# Editorial

A project's publishing plan: its content themes, its content calendar and the pool of post ideas the calendar picks from.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| View the content calendar, what is scheduled | `entities/calendar.md` → View |
| Plan the next content calendar | `workflows/plan-calendar.md` and `entities/calendar.md` |
| Change a calendar: add, move or drop an entry | `entities/calendar.md` → Update |
| Create, list, edit, archive or restore a theme | `entities/theme.md` |
| Save, find or update post ideas | `entities/ideas.md` |
| Audiences, brand voice | the `brand` skill |
| Work on one piece of content | the `content` skill |

Themes say what to write about, calendars say when and why, and post ideas are the bench a calendar picks from. The `content` skill reads the themes and the calendar for every piece and never copies them, so a change made here reaches the next piece.

## Setup

Run **Brain** and **Project** above, then read the project's `context.md`, `strategy/strategy.md`, `marketing/brand-voice.md` and `marketing/visual-identity.md` where they exist: they win over any default in this plugin (a channel template, a CTA pattern, a formatting rule). `{PROJECT_PATH}` (also `${PROJECT_PATH}`) is the project root and `{PROJECT}` its name. To create a project or define its `context.md`, use `atlas-core:second-brain`. Without it, work in the current folder with the layout in `../content/reference/layout.md` or the repository's own, and when `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Where files go

| What | Path |
| --- | --- |
| Themes | `{PROJECT_PATH}/marketing/themes/{slug}.md`, archived ones in `themes/_archived/` |
| Calendars | `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`, named by the ISO weeks they cover |
| Post ideas | `{PROJECT_PATH}/marketing/ideas/{YYYY-MM-DD}-{topic}.md`, one file per session that produced ideas |

Folders, frontmatter and the `related` rules: `../content/reference/layout.md`.

## Outside Claude Code

Elsewhere, call a skill or agent by the part of its name after the colon (`humanizer` for `atlas-writing:humanizer`); a sibling skill of this plugin sits at `../<skill>/`. Ask the user one question at a time, with your question tool if you have one.
