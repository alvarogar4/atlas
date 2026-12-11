---
name: content
description: Runs the content pipeline for one piece (context, research, plan, write, results) for blog, LinkedIn, X/Twitter, email, Hacker News and other social channels, and reports the pipeline status. Use for "write a post about X", "research or plan content for X", "edit the draft", "record the results of the post", "continue the X piece", "where did we leave the X piece", "what is in the content pipeline". Not for the pre-publish check (the content-review skill).
---

# Content

The content pipeline for one piece on six channels, and the status of everything in it.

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
| Review a draft before publishing | the `content-review` skill |
| Record how a published piece performed | `workflows/results.md` |
| Content status, pipeline overview | `workflows/status.md` |
| A channel's rules: `blog`, `linkedin`, `twitter`, `email`, `hackernews`, `social` | `channels/{channel}.md` |
| The calendar, themes, post ideas | the `editorial` skill: `../editorial/entities/calendar.md`, `../editorial/workflows/plan-calendar.md`, `../editorial/entities/theme.md`, `../editorial/entities/ideas.md` |
| Audiences, brand voice, visual identity | the `brand` skill: `../brand/entities/audience.md`, `../brand/foundations/brand-voice.md`, `../brand/foundations/visual-identity.md` |
| Competitors | `{PROJECT_PATH}/competitors/*.md`. To create or edit a profile, use `atlas-core:second-brain` when it is available; otherwise edit the file and keep its fields |

Read the file this table names before each step or edit, also when one session runs several: the checkpoints and channel rules are there and nowhere else. Any other channel name gets: "Invalid channel '{channel}'. Valid: blog, linkedin, twitter, email, hackernews, social".

**A reply answers one checkpoint.** Where a workflow says to stop and wait, show what the step produced and end your turn. A reply, even "go ahead", approves only what the user has seen at that checkpoint: it lets you finish that step (save its file, ask the question that ends it) and nothing after. No reply approves context, plan and drafts at once, and a deadline removes no checkpoint.

**No text goes out unreviewed.** Never hand over a draft as ready to publish or to paste unless its saved review is a PASS that matches the draft (State below). When the user asks to skip the review, the draft is final or time is short, say the review is required before publishing and offer to run it. Only a NEEDS REVISION review can be overridden by the user.

## Setup

Run **Brain** and **Project**, then read the project's `context.md`, `strategy/strategy.md`, `marketing/brand-voice.md` and `marketing/visual-identity.md` where they exist: they win over any default in this plugin. `{PROJECT_PATH}` is the project root and `{PROJECT}` its name. To create a project or its `context.md`, use `atlas-core:second-brain`. Without it, work in the current folder with the layout in `reference/layout.md` or the repository's own; when `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## The pipeline

Each step writes one file in the piece's folder, `{CONTENT_DIR}/{YYYY-MM-DD}_{topic}/`, next to `resources/` for image prompts, briefs and assets:

```
context (0_context.md) → research (1_research.md) → plan (2_plan.md) → write (3_draft-{channel}.md) → review (4_review-{channel}.md) → [publish] → results (5_results-{channel}.md)
```

- Steps run in order. A request to research, plan or write a piece with no `0_context.md` starts at context; a missing earlier step is named and offered. A request to review hands over to `content-review`.
- `0_context.md` holds the angle, constraints, tone, structure and framing. It is agreed with the user before any research, and every later step checks against it.
- Themes say what to write about, calendars when and why, the brand voice how. Every piece reads them and never copies them.

**State.** Find the piece's folder and see which files it holds. When the request names no step ("continue the X piece"), tell the user where the piece stands and ask where to continue:

- `0_context.md`, `1_research.md`, `2_plan.md`: context, research, plan done.
- `3_draft-{channel}.md`, or the draft path `2_plan.md` records for the channel under `drafts:`: a draft.
- `4_review-{channel}.md`: its saved status only while its recorded draft path and SHA-256 match the current draft, otherwise changed since review (`workflows/status.md` step 3). Only a matching PASS is ready to publish.
- `5_results-{channel}.md`: results recorded.

## Content folder discovery

Resolve these once per workflow and keep the same absolute paths to its end. They are values you write into commands; `${CONTENT_FOLDER}` means the same path.

- `{CONTENT_DIR}`: `{PROJECT_PATH}/marketing/content`, unless the project's `STRUCTURE.md` places content elsewhere.
- `{CONTENT_FOLDER}`: the topic's folder in it. Take the topic from the conversation or the calendar, slug it, and search `{CONTENT_DIR}` only, never the whole brain or other projects:

  ```bash
  TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
  find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d -name "*${TOPIC_SLUG}*" 2>/dev/null | sort
  ```

  One match is the folder. Several: show them and ask which, never take the first. None: the workflow says what happens.
- `{DRAFT_PATH}`: a path the user gave; otherwise the path `2_plan.md` records for the channel under `drafts:`; otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. If a recorded file is missing, ask where the draft is, never fall back. Save, lint, review and report on that one path.

## Outside Claude Code

Elsewhere, call a skill or agent by the part of its name after the colon (`humanizer` for `atlas-writing:humanizer`); a sibling skill of this plugin sits at `../<skill>/`. Ask the user one question at a time, with your question tool if you have one.
