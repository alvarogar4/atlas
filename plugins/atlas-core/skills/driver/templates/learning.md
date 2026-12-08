# Learning template

The daily wrap-up (`workflows/daily.md`, step 4) and the weekly review (`workflows/weekly.md`, step 8) write this file, one per learning the user agreed to keep there. No learning agreed, no file: never one file per day.

**Path**: `{BRAIN_PATH}/areas/learning/daily-learnings/{YYYY-MM-DD}-{learning-slug}.md`, the day it was agreed and a short slug for the learning (`2026-03-10-stop-at-planned-end.md`). If the same review already wrote this learning or its result (a retry after an interrupted save), reuse that file or row. Otherwise, if another learning already has that name, pick another slug: never overwrite a learning file. A new learning starts `open`. The folder is described in `../second-brain/reference/folder-structure.md`.

```yaml
---
created: {timestamp}
updated: {timestamp}
type: learning
status: open | held | dropped
related:
  - "[[areas/reviews/{YYYY-WXX}/{the review where it was agreed}.md]]"
---

# {The learning, in one line}

{What was learned, in one or two sentences.}

## Evidence
- {YYYY-MM-DD}: {what happened}, from {the review}

## Change to try
{One concrete change.}

## Result
- {YYYY-MM-DD}: held | didn't hold | not tried. {Evidence}, from {the review}
```
