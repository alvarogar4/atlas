# Daily review template

The day plan creates this file as a draft and the wrap-up finishes it.

**Path**: `{BRAIN_PATH}/areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md`, in the ISO week of that day (`workflows/periods.md` → The week).

Drop sections that don't apply (a planned day always keeps Blocks). Add one section per client, project or area that moved that day, between Brief and Open.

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

### Learnings kept
- [[areas/learning/daily-learnings/{YYYY-MM-DD}-{learning-slug}.md]]

## To-do delta
- **Done:** {items}
- **Added:** {items}
```
