# Content status

An overview of every piece in the pipeline: how far each got, per channel, and what it needs next.

1. List the folders in `{CONTENT_DIR}`. For a date range, find the pieces in it through the calendar.
2. For each folder, read which pipeline files exist (SKILL.md → State), per channel for drafts, reviews and results. The stage is the latest step done.
3. A review file is not a pass by itself. Read its `## Review Status:` line and the `**Reviewed draft**` and `**Draft SHA-256**` lines under it, then hash the channel's current draft: the path `2_plan.md` records for the channel under `drafts:`, otherwise `3_draft-{channel}.md` (SKILL.md → Content folder discovery). A recorded file that is missing is never ready, and the check never falls back to `3_draft-{channel}.md` for it. Hash it with `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{draft}" | cut -d' ' -f1`. When the recorded path is that draft's absolute path and both hashes are the same non-empty value, report the saved status (PASS, NEEDS REVISION or BLOCKED). Otherwise report "changed since review": the reviewed file is not the current draft, or the draft changed after the review. The same goes for a review file with no path or hash line (a review that did not finish) and for a draft that could not be hashed. Only a PASS that matches is ready to publish.
4. Read the calendars that cover the current quarter's weeks and any later ones for entries scheduled but not started.

Show:

| Topic   | Date   | Stage                                          | Channels               | Next Step         |
| ------- | ------ | ---------------------------------------------- | ---------------------- | ----------------- |
| {topic} | {date} | {Context/Research/Plan/Draft/Review/Published/Results} | {channels with status} | {what to do next} |

**Summary statistics**:

- Total topics: {n}
- In research: {n}
- In planning: {n}
- Drafts ready: {n}
- Under review: {n}
- Published: {n}
- Results tracked: {n}

**Calendar gaps**: Content scheduled in the calendar but not yet started.
