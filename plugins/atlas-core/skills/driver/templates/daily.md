# Daily review template

The day plan creates this file as a draft (`workflows/plan.md`) and the wrap-up finishes it (`workflows/daily.md`): both use this one layout.

**Path**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md`, where the week is the ISO week of that day: `date -j -f %Y-%m-%d {YYYY-MM-DD} '+%G-W%V'` (macOS) or `date -d {YYYY-MM-DD} '+%G-W%V'` (GNU). The tree is in `../second-brain/reference/folder-structure.md`.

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

## Feedback

### Last changes
- {Change still open from the last wrapped-up day}: held | didn't hold | not tried. {Evidence}

### Improve
- {What to improve}: {evidence from the day}. Change to try: {one concrete change}

### Worked
- {What worked}: {evidence from the day}

### Agent mistakes
- {Correction the user had to make, wrong assumption or rework}: {what it cost}. Change: {to the agent's instructions}

### Learnings kept
- [[areas/learning/daily-learnings/{YYYY-MM-DD}-{learning-slug}.md]]

## To-do delta
- **Done:** {items}
- **Added:** {items}
```
