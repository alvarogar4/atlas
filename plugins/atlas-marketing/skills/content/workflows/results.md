# Workflow: Results

Run **Setup** from SKILL.md first. **Stop and wait at every checkpoint.** Record a published piece's metrics and learnings, which closes the feedback loop.

## Process

1. **Determine the channel and the topic**: the topic by Topic determination in SKILL.md, the channel from the conversation.

2. **Find the content folder** (Content folder discovery in SKILL.md; when several folders match, ask which one). If not found → "Content folder not found."

3. **Read the draft to know what was published**: `{DRAFT_PATH}` as Content folder discovery in SKILL.md gives it for the channel (the path `2_plan.md` records under `drafts:`, otherwise `3_draft-{channel}.md` in the folder).

4. **Checkpoint: stop and wait.** Open with "Recording results for: {title}", then gather the channel's metrics and the learnings:

- **Blog** (leave blank if not available): page views, unique visitors, average time on page, bounce rate, social shares, comments, backlinks gained, search ranking for the target keyword, conversions (if applicable).
- **Blog GEO** (from Peec, Profound, Scrunch or manual prompt checks): cited by (ChatGPT / Claude / Perplexity / AI Mode / AI Overviews), prompts where the page surfaced, share of voice vs. named competitors, referral traffic from AI assistants.
- **LinkedIn**: impressions, reactions, comments, reposts, click-through rate, profile visits from the post, new followers, engagement rate.
- **Twitter**: impressions, likes, retweets, replies, quote tweets, link clicks, profile visits, new followers.
- **Email**: emails sent, delivered, open rate, click rate, unsubscribes, replies, conversions, revenue (if applicable).
- **Learnings**: What worked well? What didn't work? What would you do differently? The key insight for future content. Should this content be repurposed to other formats, updated or refreshed later, used as a template for similar content, or promoted further?

For a blog, also fill the refresh log (the refresh cadence in `channels/blog.md`). If a due pass is unrecorded, flag it: comparison and category pages hold citation frequency for 60-90 days before measurable decay.

```

| Pass | Due | Done | What changed | dateModified updated |
|------|-----|------|--------------|----------------------|
| 1 (+2w)     | | | | |
| 2 (+4-6w)   | | | | |
| 3 (+8-12w)  | | | | |

```

5. **Save** `{CONTENT_FOLDER}/5_results-{channel}.md`.

6. **Populate `related` in frontmatter** (see `reference/layout.md`): the siblings in the content folder, the calendar entry, the post idea's file and any referenced theme or audience files.

7. **Post idea**: if the content came from a post idea (`{date}#{n}` and its file, cited in the calendar or `0_context.md`), set that row's status in the cited file in `marketing/ideas/` (see `../editorial/entities/ideas.md`) to `Published: {content folder}`. When the citation names no file and more than one idea file of that date has row `#{n}`, ask which one.

8. **Series navigation** (if applicable): if this content belongs to a named series, add a series line at the end of the results file (see `reference/layout.md`), and update the previous entry's `next` link.

### Output

```
Results documented: {CONTENT_FOLDER}/5_results-{channel}.md

Performance: {ABOVE_BENCHMARK / MEETS_BENCHMARK / BELOW_BENCHMARK}
Key learning: {one-sentence summary}
Suggested next action: {based on results}
```

## Output format

Compare the results with the benchmarks in `reference/metrics.md`.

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
