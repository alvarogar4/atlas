# Learning template

The daily wrap-up and the weekly review write this file, one per learning the user agreed to keep. No learning agreed, no file.

**Path**: `{BRAIN_PATH}/areas/learning/daily-learnings/{YYYY-MM-DD}-{learning-slug}.md`, the day it was agreed (`2026-03-10-stop-at-planned-end.md`). A retry of the same review reuses its file or row; another learning with that name gets another slug: never overwrite a learning file. A new learning starts `open`.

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
