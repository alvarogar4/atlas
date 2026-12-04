# Daily feedback template

The wrap-up writes this file once the user agrees the feedback (`workflows/daily.md`, step 4), one per day. It sits in the learning area with the user's other practice notes, and the day's review links it in one line.

**Path**: `{BRAIN_PATH}/areas/learning/daily-feedback/{YYYY-MM-DD}.md`. The folder is described in `../second-brain/reference/folder-structure.md`.

Drop a section that has nothing that day (no agent mistakes → no Agent mistakes section; no earlier feedback file → no Last changes section).

```yaml
---
created: {timestamp}
type: feedback
period: {YYYY-MM-DD}
related:
  - "[[areas/reviews/{YYYY-WXX}/{YYYY-MM-DD}.md]]"
  - "{previous feedback file}"
---

# Feedback {YYYY-MM-DD}

## Last changes
- {Change to try, from the previous feedback file}: held | didn't hold | not tried. {Evidence}

## Improve
- {What to improve}: {evidence from the day}. Change to try: {one concrete change}

## Worked
- {What worked}: {evidence from the day}

## Agent mistakes
- {Correction the user had to make, wrong assumption or rework}: {what it cost}. Change: {to the agent's instructions}
```
