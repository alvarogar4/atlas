# Review Templates

Templates for periodic business reviews at three cadences: daily, weekly, monthly.

## Storage

Paths: `areas/reviews/` in the brain (`../second-brain/reference/folder-structure.md` has the tree).

## Daily Review Template

**Path**: `{BRAIN_PATH}/areas/reviews/YYYY-WXX/YYYY-MM-DD.md` (ISO week of the day)

Drop sections that don't apply to the user (a day with no planned blocks → no blocks table; a planned day always keeps it). Add per-topic sections (one per client, project or area that moved that day) between Blocks and Open.

```yaml
---
created: {timestamp}
updated: {timestamp}
type: review
period: {YYYY-MM-DD}
status: draft | final
related:
  - "{previous day's review}"
---

# {Day} {YYYY-MM-DD}

{2-4 sentences: what the day was about, what got done, what moved and why.}

## Blocks

| When | Block | Type | Goal | Planned | Actual |
| --- | --- | --- | --- | --- | --- |
| {time} | {block} | {deep or light} | {the outcome that marks it done} | {planned} | {actual, or why it didn't happen} |

{Short note on what changed against the plan.}

## Brief

{From the day plan: meetings, what was overdue or due, what came in by mail and chat, alerts by source with the urgent ones flagged, flags, the sources checked and the ones that could not be reached.}

## {Topic}

{What happened, results, numbers, decisions.}

## Open
- {Unfinished item}: {why it is open}. To-do: {where it lives, e.g. `.todos/YYYY-MM-DD.md` or the user's tool}, due {date}

## Tomorrow
- {time}: {block or event}

## Read on the day
{Atlas's conclusions after the user corrected them: what moved, what slipped and why, patterns, risks for tomorrow.}

## To-do delta
- **Done:** {items}
- **Added:** {items}
```

## Weekly Review Template

**Path**: `{BRAIN_PATH}/areas/reviews/YYYY-WXX/YYYY-WXX-weekly.md` (next to the week's daily reviews)

In the prep version, fill every data-backed section and mark the user's parts with `> [!todo] {user}: ...` callouts; the session replaces them. The prep also drafts **Atlas's read and recommendations**; the session turns it into the agreed table. Anything from the review worth saving about one project or area (clarifications, decisions, recommendations, new facts) lives in that project's or area's notes; the weekly file lists it under Filed Elsewhere.

```yaml
---
captured: {timestamp}
type: review
period: {YYYY-WXX}
status: prep | final
---

# Weekly Review: {Week of Date}

## Summary
{1-2 sentence summary of the week}

## Wins
1. {Accomplishment 1}
2. {Accomplishment 2}

## Challenges
1. {Challenge 1}
   - Learning: {what you learned}

## Key Metrics

| Metric | This Week | Last Week | Trend |
|--------|-----------|-----------|-------|
| Planned vs actual time | {value} | {value} | {trend} |
| Unplanned (extra) work share | {value} | {value} | {trend} |
| {metric} | {value} | {value} | {trend} |

## What Slipped

| Item | Times moved | Why |
|------|-------------|-----|
| {item} | {n} | {reason} |

## Content Results

| Post | Channel | Result |
|------|---------|--------|
| {post} | {channel} | {numbers} |

## How the Week Felt
{The user's words: energy, focus, what shaped the week.}

## Atlas's Read and Recommendations
{Prep: 3-6 recommendations, each tied to a number or pattern from this week, ordered by expected impact. Skip anything the user already rejected in earlier weeks unless its reason changed.}

| Recommendation | {User} | Outcome |
|---|---|---|
| {recommendation and the evidence behind it} | {the user's answer, in their words} | {adopted / adopted with changes / not now, revisit when X / dropped} |

## Filed Elsewhere
{One line per thing worth saving from this review (clarification, decision, recommendation, new fact) that was saved in its project or area folder.}
- {what was decided or clarified}: `{path to the project or area note}`

## Open Loops
- [ ] {Unfinished item 1}
- [ ] {Unfinished item 2}

## Next Week Focus
### Top 3 Priorities
1. {Priority 1}
2. {Priority 2}
3. {Priority 3}

### Key Dates
- {date}: {event/deadline}
```

## Monthly Review Template

**Path**: `{BRAIN_PATH}/areas/reviews/YYYY-MM-monthly.md`

```yaml
---
captured: {timestamp}
type: review
period: {YYYY-MM}
---

# Monthly Review: {Month Year}

## Executive Summary
{3-4 sentence overview}

## Goals Review

| Goal | Status | Progress | Notes |
|------|--------|----------|-------|
| {goal} | {status} | {%} | {notes} |

## Key Accomplishments
1. {Major accomplishment 1}
2. {Major accomplishment 2}

## Metrics Dashboard

| Metric | Target | Actual | vs Last Month |
|--------|--------|--------|---------------|
| {metric} | {target} | {actual} | +/-% |

## Projects Update

| Project | Status | Progress | Next Milestone |
|---------|--------|----------|----------------|
| {project} | {status} | {%} | {milestone} |

## Learnings
1. **{Topic}**: {What you learned}

## Next Month
### Goals
1. {Goal 1}
2. {Goal 2}
```
