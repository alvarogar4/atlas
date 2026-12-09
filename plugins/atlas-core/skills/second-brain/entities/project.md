# Entity: Project

How to create, list, link and show a project. A project is a silo for one business or client, with its own context, strategy, competitors, brand and content. It lives at `{BRAIN_PATH}/projects/{name}/`, or in a folder outside the brain mapped by an `ATLAS_PATH_<NAME>` key; a project that needs its own git history can be a separate repository inside its folder (`reference/folder-structure.md` → Git isolation). Names are kebab-case: lowercase letters, numbers and hyphens.

## Create

Run **Brain** from SKILL.md first.

1. Check that the name is kebab-case and that the project does not exist: `{BRAIN_PATH}/projects/{name}` must not exist (if it does, stop and say so). Then list the `ATLAS_PATH_<NAME>` keys as **Project** in SKILL.md shows. If one names this project, it already exists outside the brain: stop here and run none of steps 2 to 5. Create nothing, tell the user its folder, and use it as the project's root (when its lines name different folders, ask which one is the root).
2. `mkdir -p {BRAIN_PATH}/projects/{name}`.
3. Write `README.md` from `templates/readme.md`.
4. Write `dashboard.base` from the default project dashboard in `reference/obsidian-bases.md` (Recent Activity, Content Pipeline, and Strategy & Competitors views).
5. Output:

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

Run **Brain** from SKILL.md first.

1. List the folders in `{BRAIN_PATH}/projects/`, then the `ATLAS_PATH_<NAME>` keys as **Project** in SKILL.md shows. A key whose project has no folder in the brain adds that project, with its folder; a key whose project has one adds nothing.
2. For each project, count content topics and drafts by channel.
3. Output:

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

## Link a folder

When the user works on a project from a folder whose path does not contain the project's name, offer to add one line to the config file: `ATLAS_PATH_<NAME>=<absolute path>`, with `<NAME>` the project name in upper case and `-` written as `_`. Append it as a new line in the form `workflows/setup.md` → Config keys sets, and leave any line that maps another folder to the same project. Write it only on a yes.

## Info

Run **Brain** and **Project** from SKILL.md first. The project is the one the user names, or the one the task resolves to; ask when there is none.

1. Read `README.md`, and `context.md` if it exists.
2. Count the content (topics, drafts by channel, audiences, competitors) and list the last 5 modified files.
3. Output:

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

## After creating

Its context is defined with `foundations/context.md`, its strategy with the `strategy` skill (`../strategy/foundations/strategy.md`), its brand voice and visual identity with `atlas-marketing:brand` when it is installed. Themes, competitors, audiences, calendars and content (`marketing/content/`) belong to the task's project.
