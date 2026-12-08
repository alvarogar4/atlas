# Entity: Project

A project is one business or client, with its own context, strategy, competitors, brand and content. It lives in `{BRAIN_PATH}/projects/{name}/` (kebab-case: lowercase letters, numbers and hyphens only), or in an outside folder an `ATLAS_PATH_<NAME>` key names. A project that needs its own git history can be a separate repository inside its folder, ignored by the brain's repository.

Run **Brain** from SKILL.md first, and **Project** too for Info.

## Create

1. Check that the name is kebab-case and that the project does not exist yet. A folder `{BRAIN_PATH}/projects/{name}` → say it exists and stop. Then list the `ATLAS_PATH_<NAME>` keys as the **Project** section of SKILL.md shows. If one of them names this project, it already exists outside the brain: stop here and run none of the next steps. Create nothing, tell the user its folder, and use that folder as the project's root (when its lines name different folders, ask which one is the root).
2. `mkdir -p {BRAIN_PATH}/projects/{name}`. Other folders are created on demand, as each aspect is defined.
3. Write `README.md` from `templates/readme.md`.
4. Write `dashboard.base` with the content of `templates/dashboard.base`: an Obsidian Bases view with Recent Activity, Content Pipeline and Strategy & Competitors tabs.
5. Report:

```
Project created: {name}

Structure:
  projects/{name}/
  ├── README.md
  └── dashboard.base

Folders are created on-demand as you define each aspect.
Open dashboard.base in Obsidian for a live project overview.

Name this project in a request, or work from its folder, to use it.

Next steps (recommended order):
  1. Define what this project is (context)
  2. Define project strategy
  3. Document competitors
  4. Define brand voice
  5. Define visual identity
  6. Define target audience

Want to start defining the project context?
```

## List

1. List the folders in `{BRAIN_PATH}/projects/`, then the `ATLAS_PATH_<NAME>` keys as the **Project** section of SKILL.md shows. A key whose project has no folder in the brain adds that project, with its folder; a key whose project has one adds nothing.
2. For each project, count the content topics and the drafts by channel, and find the last activity.
3. Show the list:

```
Projects:

    acme-app
    - Content topics: 8
    - Drafts: blog (3), linkedin (5), twitter (2)
    - Last activity: 2025-12-20

    another-project
    - Content topics: 0
    - Last activity: 2025-12-15

Name a project in your request to work on it.
```

## Info

`[name]` is optional: without it, use the project the task resolves to, and ask when there is none.

1. Read its `README.md`, and `context.md` if it exists.
2. Count the content (topics, drafts by channel, audiences, competitors) and take the last 5 modified files as the recent activity.
3. Show:

```
# Project: {name}

## Overview
[From README.md]

## Context
[From context.md or "Not defined yet — want to set up the project context?"]

## Stats
- Content topics: X
- Drafts: blog (Y), linkedin (Z)
- Audiences: X
- Competitors: X

## Recent Activity
- [timestamp] Created blog draft: topic
- [timestamp] Updated strategy
```

## Link a folder

When the user works on a project from a folder whose path does not contain the project's name, offer to add one line to the config file: `ATLAS_PATH_<NAME>=<absolute path>`, with `<NAME>` the project name in upper case and `-` written as `_`. Append it as a new line, in the form `workflows/setup.md` → Config keys sets, and leave any line that maps another folder to the same project. Write it only on a yes.

## What defines a project next

Its context (`foundations/context.md`), its strategy (the `strategy` skill, `../strategy/foundations/strategy.md`), its competitors (`entities/competitor.md`), and brand voice and visual identity (`atlas-marketing:brand`, when it is installed). Themes, competitors, audiences, calendars and content are scoped to the task's project, and content goes under its `marketing/content/`.
