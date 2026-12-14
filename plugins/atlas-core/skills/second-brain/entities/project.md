# Entity: Project

How to create, list, link and show a project: one business or client, with its own context, strategy, competitors, brand and content. It lives at `{BRAIN_PATH}/projects/{name}/`, or in a folder outside the brain mapped by an `ATLAS_PATH_<NAME>` key. Names are kebab-case: lowercase letters, numbers and hyphens. Run **Brain** from SKILL.md first.

## Create

1. Check that the name is kebab-case and that `{BRAIN_PATH}/projects/{name}` does not exist (if it does, stop and say so). Then list the `ATLAS_PATH_<NAME>` keys as **Project** in SKILL.md shows. If one names this project, it already exists outside the brain: create nothing, tell the user its folder and use it as the project's root (when its lines name different folders, ask which one is).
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

Open dashboard.base in Obsidian for a live overview. Name this project in a
request, or work from its folder, to use it.

Next, in this order: context, strategy, competitors, brand voice, visual
identity, audiences. Want to start with the project context?
```

## List

1. List the folders in `{BRAIN_PATH}/projects/`, then the `ATLAS_PATH_<NAME>` keys as **Project** in SKILL.md shows, and add each key's project that has no folder in the brain.
2. For each project, count content topics and drafts by channel.
3. Output:

```
Projects:

    acme-app
    - Content topics: 8
    - Drafts: blog (3), linkedin (5), twitter (2)
    - Last activity: 2025-12-20

Name a project in your request to work on it.
```

## Link a folder

When the user works on a project from a folder whose path does not contain the project's name, offer to append one line to the config file, in the form `workflows/setup.md` → Config keys sets: `ATLAS_PATH_<NAME>=<absolute path>`, `<NAME>` being the project name in upper case with `-` as `_`. Leave any line that maps another folder to the same project. Write it only on a yes.

## Info

Resolve the project first (**Project** in SKILL.md).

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
