# Workflow: Results

**Purpose**: Document content performance metrics and learnings after publishing. Closes the feedback loop.

## Checkpoint Enforcement (CRITICAL)

**STOP AND WAIT at every checkpoint.**

## Setup

Run **Setup** from SKILL.md (Brain, Project, then the project's foundations).

## Process

1. **Determine channel and topic**: Follow the Topic Determination pattern from SKILL.md. Channel from conversation.

2. **Find content folder:** Resolve `{CONTENT_DIR}` and `{CONTENT_FOLDER}` as Content Folder Discovery in SKILL.md says. When several folders match, ask which one.

If not found → "Content folder not found."

3. **Read draft to understand what was published.** The draft is `{DRAFT_PATH}` as Content Folder Discovery in SKILL.md gives it for the channel: the path `2_plan.md` records under `drafts:`, otherwise `3_draft-{channel}.md` in the folder.

```bash
cat "{DRAFT_PATH}"
```

4. **CHECKPOINT — STOP AND WAIT.** Gather metrics and learnings:

**Blog metrics** (leave blank if not available):

```
Recording results for: {title}

- Page views:
- Unique visitors:
- Avg. time on page:
- Bounce rate:
- Social shares:
- Comments:
- Backlinks gained:
- Search ranking for target keyword:
- Conversions (if applicable):
```

**Blog GEO metrics** (from Peec, Profound, Scrunch, or manual prompt checks):

```
- Cited by (ChatGPT / Claude / Perplexity / AI Mode / AI Overviews):
- Prompts where the page surfaced:
- Share of voice vs. named competitors:
- Referral traffic from AI assistants:
```

**Refresh log** (from the refresh cadence in `channels/blog.md`):

```

| Pass | Due | Done | What changed | dateModified updated |
|------|-----|------|--------------|----------------------|
| 1 (+2w)     | | | | |
| 2 (+4-6w)   | | | | |
| 3 (+8-12w)  | | | | |

```

If a due pass is unrecorded, flag it. Comparison and category pages hold citation frequency for 60-90 days before measurable decay.

**LinkedIn metrics:**

```
- Impressions:
- Reactions:
- Comments:
- Reposts:
- Click-through rate:
- Profile visits from post:
- New followers:
- Engagement rate:
```

**Twitter metrics:**

```
- Impressions:
- Likes:
- Retweets:
- Replies:
- Quote tweets:
- Link clicks:
- Profile visits:
- New followers:
```

**Email metrics:**

```
- Emails sent:
- Delivered:
- Open rate:
- Click rate:
- Unsubscribes:
- Replies:
- Conversions:
- Revenue (if applicable):
```

**Learnings:**

```
What worked well?
What didn't work?
What would you do differently?
Key insight for future content:

Should this content be:
[ ] Repurposed to other formats
[ ] Updated/refreshed later
[ ] Used as a template for similar content
[ ] Promoted further
```

5. **Save:** `${CONTENT_FOLDER}/5_results-${channel}.md`

6. **Populate `related` in frontmatter** (see `reference/layout.md`): Add vault-root paths to siblings in the content folder, calendar entry, the post idea's file, and any referenced theme/audience files.

7. **Post idea**: if the content came from a post idea (`{date}#{n}` and its file, cited in the calendar or `0_context.md`), set that row's status in the cited file in `marketing/ideas/` (see `../editorial/entities/ideas.md`) to `Published: {content folder}`. When the citation names no file and more than one idea file of that date has row `#{n}`, ask which one.

8. **Series navigation** (if applicable): If this content belongs to a named series, add a series line at the end of the results file (see `reference/layout.md`). Update the previous entry's `next` link.

### Output

```
Results documented: ${CONTENT_FOLDER}/5_results-${channel}.md

Performance: {ABOVE_BENCHMARK / MEETS_BENCHMARK / BELOW_BENCHMARK}
Key learning: {one-sentence summary}
Suggested next action: {based on results}
```

## Output Format

```yaml
---
channel: "{channel}"
topic: "{topic}"
project: {project}
published: {date}
recorded: {ISO timestamp}
performance: {above_benchmark|meets_benchmark|below_benchmark}
---

# Content Results: {Title}

## Content Summary
- **Channel**: {channel}
- **Topic**: {topic}
- **Published**: {date}
- **URL**: {if applicable}

## Performance Metrics
{Channel-specific metrics table}

### Benchmark Comparison

| Metric | Result | Benchmark | Status |
|--------|--------|-----------|--------|
| {metric} | {value} | {benchmark} | {above/meets/below} |

## Analysis

### What Worked
1. {insight}

### What Didn't Work
1. {insight}

### Key Learning

> [!note] Key Takeaway
> {One paragraph summary}

## Recommendations

### For This Content
- [ ] {action item}

### For Future Content
- [ ] {pattern to repeat}
- [ ] {pattern to avoid}

## Repurposing Opportunities

| Format | Status | Notes |
|--------|--------|-------|
| LinkedIn post | {done/planned/skip} | |
| Twitter thread | {done/planned/skip} | |
| Email newsletter | {done/planned/skip} | |

```

## Benchmarks by Channel

See `reference/metrics.md` for full benchmark tables. Use these when comparing content performance.
