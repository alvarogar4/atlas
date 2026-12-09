# Entity: Content calendar

A calendar is the publishing plan for a few weeks: a phase objective, success criteria and the scheduled entries.

## Rules

- **Path**: `{PROJECT_PATH}/marketing/calendars/{G}-W{ww}-W{ww}.md`, one file per calendar, named by the ISO weeks it covers, whatever its length. `{G}` is the ISO week-numbering year and weeks have two digits (`date '+%G-W%V'`): `2026-W50-W53.md`. A calendar that crosses the year names both years: `2026-W52-2027-W03.md`.
- **Length**: agreed with the user for each calendar. A few weeks (around 4) usually works best: much shorter means planning all the time, and long ranges (12 weeks, a quarter) drift as priorities change.
- **No overlaps**: every week belongs to at most one calendar, even when one of them is finished. The next calendar starts the week after the current one ends. To change a week a calendar already covers, edit that calendar's own file: never create a second file for it.
- **Moving entries to a later calendar**: when a calendar ends early, or its last weeks' entries move to a new calendar, rename the old one to the weeks it really covered (`2026-W45-W49.md` → `2026-W45-W48.md`) and update every link to it in the brain.
- **Required to create**: the period (the weeks agreed with the user), a phase objective, 2-3 measurable success criteria, and the scheduled entries (week, date, title, type, theme, angle, data verdict, objective, references).
- **`{CONTENT_DIR}`** is the project's content folder: `{PROJECT_PATH}/marketing/content`, unless the project's `STRUCTURE.md` places content elsewhere (`../content/SKILL.md` → Content folder discovery).

## Columns

- **Angle**: the opinion the entry shares or the question it answers, in a sentence or two. An idea or a piece of data with no angle stays on the bench, never on a date.
- **Data verdict**: whether the data at hand answers the angle (enough; partly, with what is missing; or it doesn't fit), naming the evidence it rests on.
- **References**: the project files to load when working on that entry, as paths from the project root, separated by commas: `competitors/{name}.md` when the post involves differentiation or competitive positioning, `marketing/audiences/{name}.md` for the piece's ideal reader. Leave it empty when the entry needs no specific context. `strategy/strategy.md` is read during calendar planning, not per entry.

## Operations

- **Create**: follow `workflows/plan-calendar.md`.
- **Update**: edit the calendar's own file, and show the user the changes and wait for their OK before you save them. An entry added, moved or changed there goes through the angle checkpoint (step 3 of `workflows/plan-calendar.md`) and gets a data verdict; a refresh pass takes the angle of the post it refreshes.
- **List**: show every calendar file in week order with one line each: weeks, content count, phase objective.

## View

Show the calendar that covers the current week, with its theme balance. Run **Brain** and **Project** from SKILL.md first.

Find the `*-W*.md` file in `{PROJECT_PATH}/marketing/calendars/` whose week range contains the current ISO week (`date '+%G-W%V'`); create that folder if it is missing. Match the dates of the content folders in `{CONTENT_DIR}` against the calendar's weeks, read the themes (the first 20 `.md` files of `{PROJECT_PATH}/marketing/themes/`, in name order) and show this summary:

```
Marketing Calendar: {Project} - {G}-W{ww} to W{ww}

## Overview

| Week | Posts | Primary Theme |
|------|-------|---------------|
| W{ww} | {n} posts | {theme} |

## Theme Balance
{Theme 1}: ████████░░ 80% (target: 70%) ✓
{Theme 2}: ██░░░░░░░░ 20% (target: 30%) ⚠

## Upcoming (Next 30 Days)
- {date}: {type} - {title}

## Gaps
- Week {n}: No content planned
- {Theme}: Below target in this calendar
- Calendar ends W{ww}: next one planned? (if not, plan it this week)
```

## Template

```yaml
---
project: {project_name}
period: {G}-W{ww} to W{ww}
created: {ISO timestamp}
updated: {ISO timestamp}
type: content-calendar
---

# Content Calendar: {G}-W{ww} to W{ww} ({start date} - {end date})

## Phase Objective

**Goal**: {high-level goal}

**Success Criteria**:
- [ ] {measurable target 1}
- [ ] {measurable target 2}

## Scheduled Content

| Week | Date | Content | Type | Theme | Angle | Data verdict | Objective | References | Status |
|------|------|---------|------|-------|-------|--------------|-----------|------------|--------|
| W1 | {date} | {title} | Blog | {theme} | Opinion: {opinion} | {enough / partly: what is missing / doesn't fit}, from {evidence} | {objective} | competitors/acme.md | Planned |
| W2 | {date} | {title} | LinkedIn | {theme} | Question: {question} | {data verdict} | {objective} | marketing/audiences/technical-tim.md | Planned |
| W3 | {date} | {title} | Blog | {theme} | {opinion or question} | {data verdict} | {objective} | | Planned |

```
