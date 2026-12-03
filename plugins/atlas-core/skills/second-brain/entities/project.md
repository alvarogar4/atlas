# Entity: Project
## Purpose

Projects are isolated silos for different businesses or clients. Each project contains its own context, strategy, competitors, brand, and content. All projects live inside the brain under `projects/`. Projects that need their own git history can have a separate repo inside their folder (gitignored from the main brain repo).

## Storage

- **Path**: `{BRAIN_PATH}/projects/{name}/`, one directory per project
- **Type**: Collection (multiple per brain)
- **Name rule**: kebab-case (lowercase, hyphens, numbers only)

## Template

Use the Project README template from `templates/readme.md` when creating.

## Management

- **Create**: Validate name is kebab-case. Check project doesn't already exist, neither as a folder in `{BRAIN_PATH}/projects/` nor as an `ATLAS_PATH_<NAME>` key. Create directory and README.md using template.
- **List**: List all projects: the folders in `{BRAIN_PATH}/projects/` and the projects of the `ATLAS_PATH_<NAME>` keys. Show content stats.
- **Link a folder**: when the user works on a project from a folder whose path does not contain the project's name, offer to add one line to the config file: `ATLAS_PATH_<NAME>=<absolute path>`, with `<NAME>` the project name in upper case and `-` written as `_`. Append it as a new line, in the form `workflows/setup.md` → Config keys sets, and leave any line that maps another folder to the same project. Write it only on a yes.
- **Info**: Show project overview, context summary, content stats, and recent activity.

## Create flow

### Setup

Run **Brain** from SKILL.md.

### Process

1. Check project doesn't already exist:

   ```bash
   # If {BRAIN_PATH}/projects/{name} exists → error
   ```

   Then list the `ATLAS_PATH_<NAME>` keys as the **Project** section of SKILL.md shows. If one of them names this project, it already exists outside the brain: stop here and run none of steps 2 to 5. Create nothing, tell the user its folder, and use that folder as the project's root (when its lines name different folders, ask which one is the root).

2. Create minimal structure:

   ```bash
   mkdir -p {BRAIN_PATH}/projects/{name}
   ```

3. Generate README.md using template from `templates/readme.md`.

4. Generate `dashboard.base` using the Default project dashboard template from `reference/obsidian-bases.md`. This provides an Obsidian Bases view with Recent Activity, Content Pipeline, and Strategy & Competitors tabs.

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

## List flow

### Setup

Run **Brain** from SKILL.md.

### Process

1. List all directories in `{BRAIN_PATH}/projects/`, then the `ATLAS_PATH_<NAME>` keys as the **Project** section of SKILL.md shows. A key whose project has no folder in the brain adds that project, with its folder; a key whose project has one adds nothing
2. For each project, count content topics and drafts by channel
3. Display the list

### Output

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

## Info flow

### Setup

Run **Brain** and **Project** from SKILL.md.

### Arguments

`[name]` is optional. Uses the project the task resolves to (Project section); asks when there is none.

### Process

1. Determine project (the argument, or the one the task resolves to)
2. Read README.md
3. Read context.md if exists
4. Count content (topics, drafts by channel, audiences, competitors)
5. Show recent activity (last 5 modified files)

### Output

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

## Integration

- **Foundations**: After creating a project, foundations define it. Its context is defined here (`foundations/context.md`), its strategy in the `strategy` skill (`../strategy/foundations/strategy.md`)
- **Brand voice and visual identity**: defined with the `atlas-marketing:brand` skill, when it is installed
- **Entities**: Themes, competitors, audiences, and calendars are scoped to the task's project
- **Content workflows**: All content operations target the `marketing/content/` directory of the task's project
