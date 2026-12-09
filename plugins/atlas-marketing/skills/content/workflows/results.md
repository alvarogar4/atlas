# Results

Records how a published piece performed and what it taught, so the next piece starts from it.

### 1. Read what was published

Take the topic and the channel from the conversation and find the folder (SKILL.md → Content folder discovery; several match → ask which one; none → "Content folder not found."). Read `{DRAFT_PATH}`, the channel's draft as Content folder discovery gives it.

### 2. Gather metrics and learnings

Ask for the channel's metrics and the learnings. **Stop and wait.**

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

Flag a due pass that is not recorded.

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

### 3. Save

Save `${CONTENT_FOLDER}/5_results-${channel}.md` in the format below, comparing the metrics that `reference/metrics.md` has benchmarks for. In `related` (`reference/layout.md`), list its siblings in the folder, the calendar entry, the post idea's file and the theme and audience files it references.

- **Post idea**: when the piece came from a post idea (`{date}#{n}` and its file, cited in the calendar or `0_context.md`), set that row's status in the cited file in `marketing/ideas/` to `Published: {content folder}` (`../editorial/entities/ideas.md`). When the citation names no file and more than one idea file of that date has row `#{n}`, ask which one.
- **Series**: when the piece belongs to a named series, add the series line at the end of the results file and update the previous entry's `next` link (`reference/layout.md` → Series navigation).

Then reply:

```
Results documented: ${CONTENT_FOLDER}/5_results-${channel}.md

Performance: {ABOVE_BENCHMARK / MEETS_BENCHMARK / BELOW_BENCHMARK}
Key learning: {one-sentence summary}
Suggested next action: {based on results}
```

## Output format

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
