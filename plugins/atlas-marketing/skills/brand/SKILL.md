---
name: brand
description: Defines a project's brand foundations (brand voice and tone, visual identity, audience personas) and shows or edits them. Use for "define our brand voice", "set up the visual identity", "create a persona", "who are we writing for".
---

# Brand

A project's brand foundations: how it sounds, how it looks and who it writes for. Each is one file in the project, and the other marketing skills read them before they write anything.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Define or edit the brand voice | `foundations/brand-voice.md` (template: `templates/brand-voice.md`) |
| Define or edit the visual identity | `foundations/visual-identity.md` (template: `templates/visual-identity.md`) |
| Create, list, edit or delete an audience persona | `entities/audience.md` (template: `templates/audience.md`) |
| Themes, the calendar, post ideas | the `editorial` skill |
| Write or review a piece of content | the `content` and `content-review` skills |

## Setup

Run **Brain** and **Project** above, then read the project's `context.md`, `strategy/strategy.md`, `marketing/brand-voice.md` and `marketing/visual-identity.md` where they exist: they win over any default in this plugin (a channel template, a CTA pattern, a formatting rule). `{PROJECT_PATH}` (also `${PROJECT_PATH}`) is the project root and `{PROJECT}` its name. To create a project or define its `context.md`, use `atlas-core:second-brain`. Without it, work in the current folder with the layout in `../content/reference/layout.md` or the repository's own, and when `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Where files go

| File | Path |
| --- | --- |
| Brand voice | `{PROJECT_PATH}/marketing/brand-voice.md` |
| Visual identity | `{PROJECT_PATH}/marketing/visual-identity.md` |
| Audience personas | `{PROJECT_PATH}/marketing/audiences/{slug}.md`, one file per persona |

Folders, frontmatter and the `related` rules: `../content/reference/layout.md`.

## Outside Claude Code

Elsewhere, call a skill or agent by the part of its name after the colon (`humanizer` for `atlas-writing:humanizer`); a sibling skill of this plugin sits at `../<skill>/`. Ask the user one question at a time, with your question tool if you have one.
