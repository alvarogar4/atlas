# Knowledge base folder structure

This is the default Atlas layout: the one map of the whole brain. A plugin that works without `atlas-core` carries only the part it owns.

> [!important] A project's `STRUCTURE.md` overrides this document.
> If the task's project has `{PROJECT_PATH}/STRUCTURE.md`, that file is authoritative for the project's folder layout, file naming, frontmatter and link style, and this document is only the fallback for what it leaves out. See `SKILL.md` → [Project structure spec](../SKILL.md#project-structure-spec).

## Brain root

```
{BRAIN_PATH}/
├── inbox/                      # Quick captures, unprocessed (default)
├── projects/                   # Active work with deadlines
│   └── {project-name}/         # See "Project structure" below
├── areas/                      # Ongoing responsibilities (no deadline)
│   ├── {area-name}/            # Topic areas (health, finances, career, etc.)
│   │   ├── context.md
│   │   ├── YYYY-MM-DD-{topic}.md
│   │   └── [decisions/]        # Area-scoped decisions (on-demand)
│   │       └── YYYY-MM-DD-{topic}.md
│   ├── decisions/              # General decision logs (not area-specific)
│   │   └── YYYY-MM-DD-{topic}.md
│   ├── learning/               # Deliberate practice (see "Learning area" below). Personal
│   │   ├── {practice}/         # One folder per thing practiced: its tries, feedback and lessons
│   │   │   └── YYYY-MM-DD-{topic}.md
│   │   └── daily-learnings/    # Learnings agreed in the daily wrap-up or the weekly review, one file each
│   │       └── YYYY-MM-DD-{learning}.md
│   └── reviews/                # Personal periodic reviews
│       ├── YYYY-WXX/           # One folder per ISO week (date '+%G-W%V')
│       │   ├── YYYY-MM-DD.md   # Daily reviews (nightly wrap-up), one per day
│       │   └── YYYY-WXX-weekly.md  # Weekly review, next to its dailies
│       ├── YYYY-MM-monthly.md
│       ├── YYYY-QX-quarterly.md
│       └── YYYY-annual.md
├── resources/                  # Reference material, learnings
│   ├── market/                 # Market intelligence
│   │   └── YYYY-MM-DD-{topic}.md
│   └── strategy/               # Strategic analyses (non-project)
│       └── {topic}/
│           └── YYYY-MM-DD-analysis.md
├── .rules/                     # The user's own setup facts and rules, read by agents on demand. Never a capture target
└── archives/                   # Completed/inactive items
```

## Who owns what

The templates and the definitions of how each file is created and managed live in the owning skill. The brain holds only the files made from them.

| Folder | Owner |
| --- | --- |
| `inbox/`, `areas/`, `resources/`, `archives/`, `projects/{name}/README.md`, `context.md`, `dashboard.base`, `competitors/` | `atlas-core:second-brain` |
| `areas/reviews/` | `atlas-core:driver` (day plan, daily, weekly, monthly) and `atlas-core:strategy` (quarterly, annual) |
| `areas/learning/daily-learnings/` | `atlas-core:driver` (daily wrap-up and weekly review) |
| `.todos/{YYYY-MM-DD}.md` | Every skill that creates a to-do, only when the user has no to-do tool (rule 8 of **Brain**) |
| `areas/decisions/`, `areas/{area}/decisions/`, `resources/strategy/`, `projects/{name}/strategy/` | `atlas-core:strategy` |
| `projects/{name}/marketing/brand-voice.md`, `visual-identity.md`, `audiences/` | `atlas-marketing:brand` |
| `projects/{name}/marketing/themes/`, `calendars/`, `ideas/` | `atlas-marketing:editorial` |
| `projects/{name}/marketing/content/` | `atlas-marketing:content` and `content-review`; `resources/` inside a content folder is filled by `atlas-media` |
| `.rules/` | The user. Agents read it on demand and never capture into it |

## Learning area

`areas/learning/` holds everything the user practices on purpose, all in one place: one subfolder per practice (for example `public-speaking/` with a note per talk and the feedback on it, `negotiation/` with a debrief per round, and `daily-learnings/`, one file per learning the user agreed to keep in the daily wrap-up or the weekly review, named by the day it was agreed and a short slug). Each subfolder tracks the tries, the feedback on each and what was learned, dated, so progress shows over time. A lesson about a practice goes into its subfolder, not into the area or project where it happened; it links to that note, never the reverse.

It is personal: it never goes to a shared repository or a team brain (rule 10 of **Brain**).

## Git isolation

A project that needs its own git history (a client project, open-source work) can be a separate repository inside its `projects/{name}/` folder. Add that folder to the brain's `.gitignore` (`projects/acme-app/`). It is managed like any other project: only the git tracking differs. Brain-level PARA (inbox, areas, resources, archives) always uses `ATLAS_BRAIN_PATH`, whatever project the task is about.

## Project structure

Each project under `projects/{project-name}/`:

```
{project-name}/
├── README.md                              # Project overview
├── dashboard.base                         # Obsidian Bases project dashboard
├── context.md                             # Project context
├── strategy/                              # Business strategy
│   ├── strategy.md                        # Main strategy document
│   ├── [plans/]                           # Specific plans (on-demand)
│   ├── [ideas/]                           # Ideas and explorations (on-demand)
│   ├── [{topic}/]                         # Topic folders (on-demand, from strategy workflows)
│   │   ├── YYYY-MM-DD-analysis.md         # Strategic analysis
│   │   └── YYYY-MM-DD-decision.md         # Decision about this topic
│   └── [reviews/]                         # Project-scoped reviews (on-demand)
│       ├── YYYY-QX-quarterly.md
│       └── YYYY-annual.md
├── competitors/                           # Competitor analysis
│   └── {competitor-slug}.md
└── marketing/
    ├── content/                           # Unified content workflow (topic-first)
    │   └── YYYY-MM-DD_{topic}/
    │       ├── 0_context.md               # Angle, constraints, framing
    │       ├── 1_research.md              # Shared research
    │       ├── 2_plan.md                  # Shared content brief
    │       ├── 3_draft-{channel}.md       # Channel-specific draft
    │       ├── 4_review-{channel}.md      # Channel-specific review
    │       ├── 5_results-{channel}.md     # Channel-specific results
    │       └── resources/                 # Shared images, prompts
    ├── calendars/                         # Content calendars, named by ISO week range
    │   └── {G}-W{ww}-W{ww}.md
    ├── ideas/                             # Post ideas, one file per session
    │   └── YYYY-MM-DD-{topic}.md
    ├── audiences/                         # Audience personas
    │   └── {persona-slug}.md
    ├── themes/                            # Content themes
    │   ├── {theme-slug}.md
    │   └── _archived/
    ├── brand-voice.md                     # Brand voice guidelines
    └── visual-identity.md                 # Visual identity
```

**Principle**: Business assets (context, strategy/, competitors/) at project root. Marketing assets inside `marketing/`.

Folders are created on demand (`mkdir -p`): the brain-level ones by `workflows/setup.md`, a project's as each aspect is defined.

## File naming convention

```
YYYY-MM-DD-{kebab-case-topic}.md
```

## Frontmatter template

```yaml
---
created: 2024-12-16
modified: 2024-12-16
tags: [marketing, idea]
project: project-name
related:
  - "[[projects/project-name/context.md]]"
---
```

Content pipeline files add `topic` (for example `topic: pricing-deep-dive`) to group the files of one piece. What to link in `related`, and the tag conventions: `reference/cross-referencing.md`.

## Categorization guide

| If it has...           | Put in...    |
| ---------------------- | ------------ |
| Deadline/deliverable   | `projects/`  |
| Ongoing responsibility | `areas/`     |
| Reference value        | `resources/` |
| Just captured          | `inbox/`     |
| Done/old               | `archives/`  |

## Operations

File operations always work. The Obsidian CLI adds links, tags and daily notes when its check passes (`reference/obsidian.md`). For search, pick the tool by the request: `reference/search-tools.md`.

```bash
# Recent activity: modified this week
find {BRAIN_PATH}/ -name "*.md" -mtime -7

# Move from the inbox to a project
mv {BRAIN_PATH}/inbox/{file}.md {BRAIN_PATH}/projects/{project}/{file}.md

# Archive what is done
mv {BRAIN_PATH}/projects/{project}/ {BRAIN_PATH}/archives/
```

After a move or a rename, update the `related` entries that name the old path (`reference/cross-referencing.md`).
