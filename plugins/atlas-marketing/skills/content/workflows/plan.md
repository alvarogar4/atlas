# Plan

Turns the research into one content brief, with an outline for each target channel, inside the angle and constraints of `0_context.md`.

### 1. Check the earlier steps

Find the topic's folder (SKILL.md → Content folder discovery). No folder or no `0_context.md`: offer to start with the context. No `1_research.md`: offer to start with the research.

Read `0_context.md` and `1_research.md`. Propose no outline that conflicts with the context.

### 2. Channels

Find this topic's entry in the calendar that covers the current week or a later one. Audience files it references (`{PROJECT_PATH}/marketing/audiences/{name}.md`) suggest the channels (where the persona spends time) and the messaging.

Ask which channels to target: blog, linkedin, twitter, email, hackernews, social. **Stop and wait.**

Then read each chosen `channels/{channel}.md`: no outline option may break its measurable rules.

### 3. Outline

One brief, with these outlines for the chosen channels.

**Blog.** The GEO section of `channels/blog.md` shapes the outline itself (format, capsule, leads, FAQ), so decide it here:

```
- Title options (3)
- GEO format (standard | comparison | listicle | original-data) with rationale
- SEO: primary and secondary keywords, meta description
- Answer capsule draft (40-80 words, the question the article answers)
- Introduction (~150-200 words) with hook type
- 3-5 main sections (~300-500 words each): the question each answers and its
  lead form (claim/number/definition/verdict/contrast/concession), different
  between consecutive sections
- Conclusion with CTA (~150-200 words)
- FAQ: 4-8 real questions from search suggestions, sales calls, support
  tickets or forums, invented ones flagged
- Internal/external links
- Word count target
- Refresh passes: proposed dates for +2 weeks, +4-6 weeks, +8-12 weeks
```

Propose a comparison page or a ranked listicle for a head-to-head, an "alternatives to X" query or a tool choice, and an original-data post when the project holds its own data on the topic.

**LinkedIn.**

```
- Hook (first 140 characters, before "see more")
- Main message (3-5 key points)
- Story or example
- Closing thought or CTA (per brand voice)
- Carousel slides (if applicable)
```

**X/Twitter.**

```
- Thread hook (first tweet, must stand alone)
- Thread structure (7-12 tweets)
- Key points per tweet
- Media requirements
- Closing tweet: a takeaway, a question or a CTA (per brand voice)
```

**Email.**

```
- Subject line options (3)
- Preheader text
- Email type (newsletter, nurture, promotional, transactional, sales)
- Opening hook
- Body sections
- CTA placement and copy
- P.S. line (optional)
```

Hacker News and social take their outline from their channel file.

### 4. Present

Show the core angle and each channel's outline, and ask whether the structure works or what to change. **Stop and wait.** Adjust until the user approves.

### 5. Save

Only after the user approves the brief they saw, save `${CONTENT_FOLDER}/2_plan.md` with `status: approved` in the format below, filling `related` as `reference/layout.md` says. Reply with the path and ask which channel to write first. **Stop and wait.**

## Output format

```yaml
---
topic: "{topic}"
channels: [{selected channels}]
project: {project}
status: approved
created: {ISO timestamp}
approved: {ISO timestamp}
drafts:                               # only when a channel's draft is saved outside this folder (write step 4)
  {channel}: "{absolute path of that draft}"
---

# Content Brief: {Title}

## Core Angle
{shared thesis and key messages}

## Target Audience
{audience description}

## Channel: {Channel}
{that channel's outline}
```
