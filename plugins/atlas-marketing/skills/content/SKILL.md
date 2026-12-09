---
name: content
description: Runs the content pipeline for one piece (context, research, plan, write, results) for blog, LinkedIn, X/Twitter, email, Hacker News and other social channels, and reports the pipeline status. Use for "write a post about X", "research or plan content for X", "record the results of the post", "what is in the content pipeline". Not for the pre-publish check (the content-review skill).
---

# Content

The content pipeline for one piece on six channels (context, research, plan, write, review and results) and the status of everything in it. The review before publishing belongs to the `content-review` skill.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Define the context, angle and constraints of a piece | `workflows/context.md` |
| Research a content topic | `workflows/research.md` |
| Plan the content structure | `workflows/plan.md` |
| Write content for a channel | `workflows/write.md` |
| Edit or rewrite content, in or outside the pipeline | `reference/writing.md` |
| Review a draft before publishing (mandatory) | Load the `content-review` skill and follow it |
| Record how a published piece performed | `workflows/results.md` |
| Content status, pipeline overview | `workflows/status.md` |
| A channel's rules: `blog`, `linkedin`, `twitter`, `email`, `hackernews`, `social` | `channels/{channel}.md` |
| The calendar, themes, post ideas | the `editorial` skill: `../editorial/entities/calendar.md` (and its View), `../editorial/workflows/plan-calendar.md`, `../editorial/entities/theme.md`, `../editorial/entities/ideas.md` |
| Audiences, brand voice, visual identity | the `brand` skill: `../brand/entities/audience.md`, `../brand/foundations/brand-voice.md`, `../brand/foundations/visual-identity.md` |
| Competitors, positioning | `{PROJECT_PATH}/competitors/*.md`: read them. To create or edit a profile, use `atlas-core:second-brain` when it is available; otherwise edit the file and keep its fields |

Before you touch the calendar, themes, ideas or brand files, read the file this table names for them instead of searching with glob or ls: it says where the data lives and how to query it. Any other channel name gets: "Invalid channel '{channel}'. Valid: blog, linkedin, twitter, email, hackernews, social".

**Read the workflow file of each step before you do it**, every time, also when one session runs several steps (for the review, the `content-review` skill's own). Its checkpoints, checklists and channel rules are there and nowhere else.

**A reply answers one checkpoint.** Where a workflow says to stop and wait, show what the step produced and end your turn. A reply, even a broad one ("go ahead", "sounds good, do it"), answers only the checkpoint it follows and approves only what the user has already seen. An approval inside a step lets you finish that step: save its file (and commit it when **Brain** says to), ask the question that ends the step, and stop. A go-ahead to that question starts the next step and nothing after it. No reply approves context, plan and drafts at once, and a deadline removes no checkpoint.

## Setup

Run **Brain** and **Project** above, then read the project's `context.md`, `strategy/strategy.md`, `marketing/brand-voice.md` and `marketing/visual-identity.md` where they exist: they win over any default in this plugin (a channel template, a CTA pattern, a formatting rule). `{PROJECT_PATH}` (also `${PROJECT_PATH}`) is the project root and `{PROJECT}` its name. To create a project or define its `context.md`, use `atlas-core:second-brain`. Without it, work in the current folder with the layout in `reference/layout.md` or the repository's own, and when `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

When a reply names a file inside the brain, write its path from the brain root with no leading `/` (`projects/acme-app/marketing/brand-voice.md`). Files outside the brain keep their absolute paths, and shell commands always use the full path.

## The pipeline

Each step writes one numbered file in the piece's folder, `{CONTENT_DIR}/{YYYY-MM-DD}_{topic}/`, next to a `resources/` folder for image prompts, briefs and assets (the tree is in `reference/layout.md`):

```
context (0_context.md) → research (1_research.md) → plan (2_plan.md) → write (3_draft-{channel}.md) → review (4_review-{channel}.md) → [publish] → results (5_results-{channel}.md)
```

- Steps run in that order: context before research, research before plan, plan before write, write before review. A request to write, research or plan a piece with no `0_context.md` starts at context. A request to review hands over to `content-review`; with no draft, say so and offer to write it. A missing step: name it and offer to start it.
- `0_context.md` is the single source of truth for the angle, constraints, tone, narrative structure and framing. It is made with the user before any research, and every later step reads it and checks against it.
- Themes say what to write about, calendars when and why, the brand voice how. Every piece reads all three and never copies them.

**State.** Before any step, find the piece's folder (Content folder discovery below) and tell the user what exists, and where they want to continue ("I found existing work on this topic: research done, blog draft in progress. Where would you like to continue?"):

- `0_context.md`, `1_research.md`, `2_plan.md`: context, research, plan done.
- `3_draft-{channel}.md`, or a draft path `2_plan.md` records for the channel under `drafts:`: a draft for that channel.
- `4_review-{channel}.md`: reviewed, with the status of its `## Review Status:` line only while the draft path and SHA-256 recorded under that line still match the current draft; otherwise changed since review (`workflows/status.md`). Only a PASS that matches is ready to publish.
- `5_results-{channel}.md`: results recorded.

## Content folder discovery

Resolve these once, before the other steps of a workflow, and use the same absolute paths to its end. They are values you write into commands, not shell variables: `${CONTENT_FOLDER}` in a workflow means the same path.

- `{CONTENT_DIR}` holds the project's content folders: `{PROJECT_PATH}/marketing/content`, unless the project's `STRUCTURE.md` places content elsewhere (for example `posts/`).
- `{CONTENT_FOLDER}` is the topic's folder in it. The topic comes from the conversation or the calendar ("write about X", "review the blog post about X"); show the user's wording, and slug it for the folder name:

  ```bash
  TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
  find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d -name "*${TOPIC_SLUG}*" 2>/dev/null | sort
  ```

  Run this `find` on `{CONTENT_DIR}` only, after reading `STRUCTURE.md`: never search the whole brain or other projects for the topic. One line: that is the folder. Several: show them and ask which one, never take the first. None: the workflow says what happens next.
- `{DRAFT_PATH}` is the draft a write or review step works on. A path the user gave is the draft, wherever it sits. Otherwise it is the path `{CONTENT_FOLDER}/2_plan.md` records for the channel under `drafts:` (a draft saved outside the folder, `workflows/write.md` step 4), and `{CONTENT_FOLDER}/3_draft-{channel}.md` when the plan records none. If the recorded file is missing, ask the user where the draft is; never fall back to `3_draft-{channel}.md`. Save, lint, review, fix and report on that one path.

## Outside Claude Code

Elsewhere, call a skill or agent by the part of its name after the colon (`humanizer` for `atlas-writing:humanizer`); a sibling skill of this plugin sits at `../<skill>/`. Ask the user one question at a time, with your question tool if you have one.
