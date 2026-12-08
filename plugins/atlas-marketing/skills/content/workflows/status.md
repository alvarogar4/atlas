# Workflow: Content status

Run **Brain** and **Project** from SKILL.md first. This is the overview of every topic in the pipeline.

## Process

1. List all directories in `{CONTENT_DIR}` (Content folder discovery in SKILL.md). If the user asks for a range of dates, use the calendar to identify the content in that range.
2. For each directory, check which pipeline files exist: the Pipeline table in SKILL.md gives each file's state. Note which channels have a draft, a review and results.
3. **A `4_review-{channel}.md` existing is not a pass.** Read its `## Review Status:` line and the `**Reviewed draft**` and `**Draft SHA-256**` lines under it, then hash the channel's current draft. That is the path `2_plan.md` records for the channel under `drafts:` when it records one, otherwise `3_draft-{channel}.md`; a recorded file that is missing is never ready, and the check never falls back to `3_draft-{channel}.md` for it. Hash it with `if command -v shasum >/dev/null 2>&1; then shasum -a 256; else sha256sum; fi < "{draft}" | cut -d' ' -f1`. When the recorded path is that draft's absolute path and both hashes are the same non-empty value, report the saved status for the channel (PASS, NEEDS REVISION or BLOCKED). Otherwise report "changed since review": the reviewed file is not the current draft, or the draft changed after the review. The same goes for a report with no path or hash line (a review that did not finish) and for a draft that could not be hashed. Only a PASS that matches counts as ready to publish.
4. Determine the pipeline stage: the latest completed step.
5. Read the current quarter's calendar to identify content that is scheduled but not yet started.

### Output

Display a summary table:

| Topic | Date | Stage | Channels | Next step |
| --- | --- | --- | --- | --- |
| {topic} | {date} | {Context/Research/Plan/Draft/Review/Published/Results} | {channels with status} | {what to do next} |

**Summary statistics**: total topics, in research, in planning, drafts ready, under review, published, results tracked, each as {n}.

**Calendar gaps**: content scheduled in the calendar but not yet started.
