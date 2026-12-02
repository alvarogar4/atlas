# Workflow: Content Status

**Purpose**: Cross-topic overview of all content in the pipeline.

## Setup

Run **Brain** and **Project** from SKILL.md.

## Process

1. List all directories in `{CONTENT_DIR}`. If user asks for a range of dates, use the calendar to identify the content in that range.
2. For each directory, check which pipeline files exist:
   - `0_context.md` -> Context defined
   - `1_research.md` -> Research complete
   - `2_plan.md` -> Planned
   - `3_draft-{channel}.md`, or a draft path that `2_plan.md` records for the channel under `drafts:` -> Draft complete (note which channels)
   - `4_review-{channel}.md` -> Reviewed (note which channels). The file existing is not a pass. Read its `## Review Status:` line and the `**Reviewed draft**` and `**Draft SHA-256**` lines under it, then hash the channel's current draft. That is the path `2_plan.md` records for the channel under `drafts:` when it records one, otherwise `3_draft-{channel}.md` (Content Folder Discovery in SKILL.md); a recorded file that is missing is never ready, and the check never falls back to `3_draft-{channel}.md` for it. Hash it with `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{draft}" | cut -d' ' -f1`. When the recorded path is that draft's absolute path and both hashes are the same non-empty value, report the saved status for the channel (PASS, NEEDS REVISION or BLOCKED). Otherwise report "changed since review": the reviewed file is not the current draft, or the draft changed after the review. The same goes for a report with no path or hash line (an Atlas 3.x report, or a review that did not finish) and for a draft that could not be hashed. Only a PASS that matches counts as ready to publish
   - `5_results-{channel}.md` -> Results tracked (note which channels)
3. Determine pipeline stage: the latest completed step
4. Read the current quarter's calendar to identify scheduled but not-yet-started content

### Output

Display a summary table:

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
