# Plan

Turns the research into one content brief, with an outline for each target channel, inside the angle and constraints of `0_context.md`.

### 1. Check the earlier steps

Find the topic's folder (SKILL.md → Content folder discovery; several match → ask which one). None: "I don't see a content folder for this topic. Want to start with context?" No `0_context.md`: "Context hasn't been defined yet for this topic. Let's start there to align on angle and constraints." No `1_research.md`: "Research hasn't been done yet for this topic. Want to start there?"

Read `0_context.md` and `1_research.md`. The brief serves the context's angle, constraints, tone and framing: propose no outline that conflicts with them.

### 2. Channels

Find this topic's entry in the calendar that covers the current week or a later one. When it references audience files (`{PROJECT_PATH}/marketing/audiences/{name}.md`), use them for the channels ("{Persona} hangs out on {platforms} → recommend {channels}") and for the messaging (tone, pain points, goals).

Ask which channels to target: blog, linkedin, twitter, email, hackernews, social. **Stop and wait.**

Then read each chosen channel's file, `channels/{channel}.md`. Its measurable rules (character limits, keyword placement, word counts, structure) hold in the outline: propose no option that breaks them.

### 3. Outline

One brief, with these outlines for the chosen channels.

**Blog.** Read the GEO section of `channels/blog.md` first: the format and the FAQ questions change the outline itself, so GEO is decided here, not in the draft.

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

For a head-to-head, an "alternatives to X" query or a tool choice, propose a comparison page or a ranked listicle instead of a standard article. When the project holds its own data on the topic (benchmarks, usage stats, survey results), propose an original-data post. The formats and the evidence for them are in the GEO section of `channels/blog.md`.

**LinkedIn.**

```
- Hook (first 140 characters - before "see more")
- Main message (3-5 key points)
- Story/example element
- Closing thought or CTA (per brand voice)
- Carousel slides (if applicable)
```

**X/Twitter.**

```
- Thread hook (first tweet - must stand alone)
- Thread structure (7-12 tweets)
- Key points per tweet
- Media requirements (images, videos)
- Final tweet CTA
```

**Email.**

```
- Subject line options (3)
- Preheader text
- Email type (newsletter, nurture, promotional, transactional)
- Opening hook
- Body sections
- CTA placement and copy
- P.S. line (optional)
```

### 4. Present

```
Based on research, I propose this content brief:

## Core Angle
{shared thesis}

## Per-Channel Outlines
{Show structure for each selected channel}

Does this structure work? Any sections to add/remove/adjust?
```

**Stop and wait.** Adjust and present again until the user approves.

### 5. Save

Only after the user approves the brief they saw, save `${CONTENT_FOLDER}/2_plan.md` with `status: approved`, in the format below. In `related` (`reference/layout.md`), list its siblings in the folder, the calendar entry and the theme and audience files it references. Then reply:

```
Content brief approved and saved: ${CONTENT_FOLDER}/2_plan.md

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
drafts:                               # only when a channel's draft is saved outside this folder (write step 4)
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
