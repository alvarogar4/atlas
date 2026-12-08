# Workflow: Plan

Run **Setup** from SKILL.md first. **Stop and wait at every checkpoint.** The plan is one content brief, built from the research, that covers every target channel.

## Process

1. **Determine the topic** (Topic determination in SKILL.md).

2. **Find the content folder** (Content folder discovery in SKILL.md; when several folders match, ask which one). If not found → "I don't see a content folder for this topic. Want to start with context?"

3. **Check that `0_context.md` and `1_research.md` exist** in `{CONTENT_FOLDER}`.

If context missing → "Context hasn't been defined yet for this topic. Let's start there to align on angle and constraints."
If research missing → "Research hasn't been done yet for this topic. Want to start there?"

4. **Read `{CONTENT_FOLDER}/0_context.md`.** The content brief must serve its angle, constraints, tone and framing decisions: do not propose outlines that conflict with it.

5. **Load the calendar references for this topic.** Read the calendar that covers the current week and every later one, and find the entry that matches this topic. If the entry references audience files:

- Read the referenced personas from `{PROJECT_PATH}/marketing/audiences/{name}.md`
- Use them for channel selection (where they hang out) and messaging alignment (tone, pain points, goals)
- Present the channel recommendations they lead to: {Persona} hangs out on {platforms} → recommend {channels}

6. **Determine the target channels.** Ask the user:

```
Which channels do you want to target?
Options: blog, linkedin, twitter, email, hackernews, social
```

**Checkpoint: stop and wait.**

Then read the guidelines of each chosen channel (the channel table in SKILL.md). **Channel guidelines are hard constraints, not suggestions.** Every measurable requirement (character limits, keyword placement, word count targets, structure rules) must be satisfied in the outline. Do not propose options that violate the channel's own rules.

7. **Read `{CONTENT_FOLDER}/1_research.md`.**

8. **Create one content brief** with an outline per channel:

### Blog outline structure

Read the GEO section of `channels/blog.md` before outlining a blog post. GEO decisions belong in the brief, not in the draft, because format and FAQ questions change the outline itself.

```
- Title options (3)
- GEO format (standard | comparison | listicle | original-data) with rationale
- SEO Strategy (primary/secondary keywords, meta description)
- Answer capsule draft (40-80 words, the question the article answers)
- Introduction (~150-200 words) with hook type
- 3-5 main sections with briefs (~300-500 words each)
  - Per section: the question it answers, and the lead form (claim/number/
    definition/verdict/contrast/concession). Lead forms must differ between
    consecutive sections
- Conclusion with CTA (~150-200 words)
- FAQ: 4-8 real questions sourced from search suggestions, sales calls,
  support tickets, or forums. Flag any that are invented
- Internal/external links
- Word count target
- Refresh passes: proposed dates for +2 weeks, +4-6 weeks, +8-12 weeks
```

**Format selection**: if the topic is a head-to-head, an "alternatives to X" query, or a tool selection question, propose a comparison page or ranked listicle instead of a standard article. If the project holds proprietary data on the topic (benchmarks, usage stats, survey results), propose an original-data post. Format specs and the citation evidence are in the GEO section of `channels/blog.md`.

### LinkedIn outline structure

```
- Hook (first 140 characters - before "see more")
- Main message (3-5 key points)
- Story/example element
- Closing thought or CTA (per brand voice)
- Carousel slides (if applicable)
```

### Twitter outline structure

```
- Thread hook (first tweet - must stand alone)
- Thread structure (5-15 tweets)
- Key points per tweet
- Media requirements (images, videos)
- Final tweet CTA
```

### Email outline structure

```
- Subject line options (3)
- Preheader text
- Email type (newsletter, nurture, promotional, transactional)
- Opening hook
- Body sections
- CTA placement and copy
- P.S. line (optional)
```

9. **Checkpoint: stop and wait.** Present the content brief:

```
Based on research, I propose this content brief:

## Core Angle
{shared thesis}

## Per-Channel Outlines
{Show structure for each selected channel}

Does this structure work? Any sections to add/remove/adjust?
```

10. If the user requests changes, adjust and present it again.

11. **Only after the user approves the brief of step 9**, given after they saw it, save `{CONTENT_FOLDER}/2_plan.md` with `status: approved`. Until then, **Stop and wait.**

12. **Populate `related` in frontmatter** (see `reference/layout.md`): the siblings in the content folder, the calendar entry and any referenced theme or audience files.

### Confirmation

```
Content brief approved and saved: {CONTENT_FOLDER}/2_plan.md

Ready to write? Which channel should we start with?
```

**Stop and wait.**

## Output format

```yaml
---
topic: "{topic}"
channels: [{selected channels}]
project: {project}
status: approved
created: {ISO timestamp}
approved: {ISO timestamp}
drafts:                               # only when a channel's draft is saved outside this folder (write step 8)
  {channel}: "{absolute path of that draft}"
---

# Content Brief: {Title}

## Core Angle
{shared thesis and key messages}

## Target Audience
{audience description}

## Channel: Blog
{Blog-specific outline if selected}

## Channel: LinkedIn
{LinkedIn-specific outline if selected}

---

**Status**: Brief approved. Ready for writing.
```
