# Results

Records how a published piece performed and what it taught, so the next piece starts from it.

### 1. Read what was published

Take the topic and the channel from the conversation and find the folder (SKILL.md → Content folder discovery; none → "Content folder not found."). Read the channel's `{DRAFT_PATH}`.

### 2. Gather metrics and learnings

Ask for the channel's metrics, any of which may be blank, and the learnings. **Stop and wait.**

- **Blog**: page views, unique visitors, average time on page, bounce rate, social shares, comments, backlinks gained, search ranking for the target keyword, conversions.
- **Blog GEO** (from Peec, Profound, Scrunch or manual prompt checks): cited by which assistants (ChatGPT, Claude, Perplexity, AI Mode, AI Overviews), prompts where the page surfaced, share of voice against named competitors, referral traffic from assistants. Also the refresh log: for each pass of `channels/blog.md` → Refresh cadence, its due date, whether it was done, what changed and whether `dateModified` moved. Flag a due pass that is not recorded.
- **LinkedIn**: impressions, reactions, comments, reposts, click-through rate, profile visits, new followers, engagement rate.
- **X/Twitter**: impressions, likes, reposts, replies, quote posts, link clicks, profile visits, new followers.
- **Email**: sent, delivered, open rate, click rate, unsubscribes, replies, conversions, revenue.
- **Learnings**: what worked, what didn't, what to do differently, the key insight, and whether to repurpose it, refresh it later, use it as a template or promote it further.

### 3. Save

Save `${CONTENT_FOLDER}/5_results-${channel}.md` in the format below, comparing the metrics that `reference/metrics.md` has benchmarks for, and fill `related` as `reference/layout.md` says.

- **Post idea**: when the piece came from a post idea (`{date}#{n}` and its file, cited in the calendar or `0_context.md`), set that row's status in its file to `Published: {content folder}` (`../editorial/entities/ideas.md`). When the citation names no file and several idea files of that date have row `#{n}`, ask which.
- **Series**: when the piece belongs to a named series, add the series line at the end and update the previous entry's `next` link (`reference/layout.md` → Series navigation).

Reply with the path, the performance against the benchmarks (above, meets or below), the key learning in one sentence and a suggested next action.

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

**Channel**: {channel} · **Published**: {date} · **URL**: {if any}

## Metrics

| Metric | Result | Benchmark | Status |
|--------|--------|-----------|--------|
| {metric} | {value} | {benchmark or none} | {above/meets/below} |

## What worked
1. {insight}

## What didn't work
1. {insight}

> [!note] Key Takeaway
> {one paragraph}

## Next
- [ ] {action for this piece: refresh, repurpose to another channel, promote}
- [ ] {pattern to repeat or avoid}
```
