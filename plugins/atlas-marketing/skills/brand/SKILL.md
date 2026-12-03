---
name: brand
description: A project's brand foundations (brand voice and tone, visual identity, audience personas). Use to define, view or edit any of them, for example "define our brand voice", "set up the visual identity", "create a persona", "who are we writing for".
---

# Brand

A project's brand foundations: how it sounds, how it looks and who it writes for. Each one is a file in the project, and the other marketing skills read it before they produce anything.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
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

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md`, `{PROJECT_PATH}/marketing/brand-voice.md`, `{PROJECT_PATH}/marketing/visual-identity.md`. The project's files win over this plugin's defaults (channel templates, CTA patterns, formatting rules): load them before any work. The workflow files write `{PROJECT_PATH}` or `${PROJECT_PATH}` for the resolved project root and `{PROJECT}` for its name.

## Where files go

| File | Path |
| --- | --- |
| Brand voice | `{PROJECT_PATH}/marketing/brand-voice.md` |
| Visual identity | `{PROJECT_PATH}/marketing/visual-identity.md` |
| Audience personas | `{PROJECT_PATH}/marketing/audiences/{slug}.md`, one file per persona |

To view one, read its file. The layout of the marketing folder, the frontmatter and the `related` rules are in `../content/reference/layout.md`.

## The project wins

A project's `brand-voice.md`, `visual-identity.md`, `context.md` and `strategy/strategy.md` define the real voice, rules and constraints. They win over any default in this plugin, such as a channel template, a CTA pattern or a formatting rule. Load them before any work. If a default here contradicts one of them, follow the project's file.

## Works with

**Project and brain.** `atlas-core` owns the brain and its projects. If the `atlas-core:second-brain` skill is available, use it to create a project, to define its `context.md`, or to search the notes. If it is not, a configured brain is still used (**Brain** and **Project** above find it without `atlas-core`), and the current folder applies only when there is no brain; either way the layout is the one in `../content/reference/layout.md`. When `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
