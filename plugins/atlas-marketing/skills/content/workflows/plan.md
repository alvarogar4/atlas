# Workflow: Plan

Run **Setup** from SKILL.md first, and stop and wait at every checkpoint. The plan is one content brief, built from the research, that covers every target channel.

## Process

1. **Determine the topic** (Topic determination in SKILL.md).

2. **Find the content folder** (Content folder discovery in SKILL.md; when several folders match, ask which one). If none is found, say so and offer to start with context.

3. **Check that `0_context.md` and `1_research.md` exist** in `{CONTENT_FOLDER}`. If one is missing, say which and offer to start there, context first.

4. **Read `{CONTENT_FOLDER}/0_context.md`.** The content brief serves its angle, constraints, tone and framing decisions: propose no outline that conflicts with it.

5. **Load the calendar references for this topic.** Read the calendar that covers the current week and every later one, and find the entry that matches this topic. If it references audience files, read those personas (`{PROJECT_PATH}/marketing/audiences/{name}.md`), use them for channel selection (where they hang out) and messaging alignment (tone, pain points, goals), and present the channel recommendations they lead to: {Persona} hangs out on {platforms} → recommend {channels}.

6. **Determine the target channels.** Ask the user: "Which channels do you want to target? Options: blog, linkedin, twitter, email, hackernews, social". **Checkpoint: stop and wait.**

Then read the guidelines of each chosen channel (Channel guidelines in SKILL.md). The outline meets every measurable requirement in them (character limits, keyword placement, word count targets, structure rules), because the draft and the pre-publish review are held to the same file: propose no option that breaks a channel's own rules.

7. **Read `{CONTENT_FOLDER}/1_research.md`.**

8. **Create one content brief** with an outline per channel. Lengths and limits come from the channel's guidelines.

**Blog.** The GEO decisions (the GEO section of `channels/blog.md`) belong in the brief, not in the draft, because format and FAQ questions change the outline itself. The outline has:

- Title options (3)
- GEO format (standard | comparison | listicle | original-data) with its rationale
- SEO strategy: primary and secondary keywords, meta description
- A draft of the answer capsule, and the question the article answers
- Introduction, with its hook type
- Main sections, each with a brief, the question it answers and its lead form (claim, number, definition, verdict, contrast or concession). Consecutive sections take different lead forms
- Conclusion with its CTA
- FAQ: real questions sourced from search suggestions, sales calls, support tickets or forums. Flag any that are invented
- Internal and external links
- Word count target
- Refresh passes: proposed dates for +2 weeks, +4-6 weeks and +8-12 weeks

**Format selection**: if the topic is a head-to-head, an "alternatives to X" query, or a tool selection question, propose a comparison page or ranked listicle instead of a standard article. If the project holds proprietary data on the topic (benchmarks, usage stats, survey results), propose an original-data post. Format specs and the citation evidence are in the GEO section of `channels/blog.md`.

**LinkedIn.** The hook (the part shown before "see more"), the main message (3-5 key points), a story or example, the closing thought or CTA (per brand voice), and carousel slides if applicable.

**Twitter.** The thread hook (the first tweet, which stands alone), the thread structure (5-15 tweets), the key points per tweet, the media requirements (images, videos) and the final tweet's CTA.

**Email.** Subject line options (3), the preheader text, the email type (newsletter, nurture, promotional, transactional), the opening hook, the body sections, the CTA placement and copy, and an optional P.S. line.

9. **Checkpoint: stop and wait.** Present the content brief: the core angle (the shared thesis) and the outline of each selected channel. Ask: "Does this structure work? Any sections to add/remove/adjust?" If the user requests changes, adjust and present it again.

10. **Save `{CONTENT_FOLDER}/2_plan.md`** with `status: approved` only after the user approves the brief of step 9, given after they saw it. Until then, **Stop and wait.**

11. **Populate `related` in frontmatter** (see `reference/layout.md`): the siblings in the content folder, the calendar entry and any referenced theme or audience files.

Then say "Content brief approved and saved: {CONTENT_FOLDER}/2_plan.md" and ask: "Ready to write? Which channel should we start with?" **Stop and wait.**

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
