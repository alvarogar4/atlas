---
name: brand
description: Defines a project's brand foundations (brand voice and tone, visual identity, audience personas) and shows or edits them. Use for "define our brand voice", "set up the visual identity", "create a persona", "who are we writing for".
---

# Brand

A project's brand foundations: how it sounds, how it looks and who it writes for. Each one is a file in the project, and the other marketing skills read it before they produce anything.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read | Its file |
| --- | --- | --- |
| Define or edit the brand voice | `foundations/brand-voice.md` | `{PROJECT_PATH}/marketing/brand-voice.md` |
| Define or edit the visual identity | `foundations/visual-identity.md` | `{PROJECT_PATH}/marketing/visual-identity.md` |
| Create, list, edit or delete an audience persona | `entities/audience.md` | `{PROJECT_PATH}/marketing/audiences/{slug}.md`, one file per persona |
| Themes, the calendar, post ideas | the `editorial` skill | |
| Write or review a piece of content | the `content` and `content-review` skills | |

To view one, read its file. The layout of the marketing folder, the frontmatter and the `related` rules are in `../content/reference/layout.md`.

## Setup

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md`, `{PROJECT_PATH}/marketing/brand-voice.md` and `{PROJECT_PATH}/marketing/visual-identity.md`. Load them before any work: they win over every default in this plugin (channel templates, CTA patterns, formatting rules). In this skill's files, `{PROJECT_PATH}` is the resolved project root and `{PROJECT}` its name: values you write in, not shell variables.

## Works with

`atlas-core` owns the brain and its projects. If the `atlas-core:second-brain` skill is available, use it to create a project, to define its `context.md` or to search the notes. If it is not, there is no brain (**Brain** above): work in the current folder with the layout in `../content/reference/layout.md`, or the repository's own. When `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the skill or agent after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
