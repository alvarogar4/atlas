# Content status

An overview of every piece in the pipeline: how far each got, per channel, and what it needs next.

1. List the folders in `{CONTENT_DIR}`. For a date range, find its pieces through the calendar.
2. For each folder, see which pipeline files exist (SKILL.md → State), per channel for drafts, reviews and results. The stage is the latest step done.
3. A review file is not a pass by itself. Read its `## Review Status:` line and the `**Reviewed draft**` and `**Draft SHA-256**` lines, then hash the channel's current draft (the path `2_plan.md` records under `drafts:`, otherwise `3_draft-{channel}.md`) with `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{draft}" | cut -d' ' -f1`. Report the saved status only when the recorded path is that draft's absolute path and both hashes are the same non-empty value. Otherwise, and for a review with no path or hash line, a recorded draft that is missing (never fall back to `3_draft-{channel}.md`) or a draft that could not be hashed, report "changed since review". Only a matching PASS is ready to publish.
4. Read the calendars covering the current quarter and later for entries scheduled but not started.

Show a table with each piece's topic, date, stage (Context, Research, Plan, Draft, Review, Published, Results), channels with their status and next step; then the counts per stage; then the calendar gaps, content scheduled but not started.
