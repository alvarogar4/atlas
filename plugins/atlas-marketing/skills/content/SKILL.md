---
name: content
description: Runs the content pipeline for one piece (context, research, plan, write, results) for blog, LinkedIn, X/Twitter, email, Hacker News and other social channels, and reports the pipeline status. Use for "write a post about X", "research or plan content for X", "record the results of the post", "what is in the content pipeline". Not for the pre-publish check (the content-review skill).
---

# Content

One piece through the pipeline (context, research, plan, write, results) for six channels, plus the pipeline's status. The check before publishing is the `content-review` skill.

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
| The calendar, themes, post ideas | the `editorial` skill |
| Audiences, brand voice, visual identity | the `brand` skill |

**Read the workflow file this table names before you do that step**, every time, also when one session runs several steps. For a skill, that is the workflow file the skill's own table names. Its checkpoints, checklists and channel rules are there and nowhere else: knowing the pipeline from this file is not enough.

**A reply answers one checkpoint.** Wherever a workflow file says to stop and wait, show what the step produced and end your turn. A reply, even a broad one ("go ahead", "sounds good, do it"), answers only the checkpoint it follows and approves only what the user has already seen. An approval inside a step lets you finish that step: save its file (and commit it when **Brain** says to), ask the question that ends the step, and stop. A go-ahead to that question starts the next step and nothing after it. No reply approves context, plan and drafts at once, and a deadline does not remove a checkpoint.

## Setup

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md`, `{PROJECT_PATH}/marketing/brand-voice.md` and `{PROJECT_PATH}/marketing/visual-identity.md`. Load them before any work: they win over every default in this plugin (channel templates, CTA patterns, formatting rules). In this skill's files, `{PROJECT_PATH}` is the resolved project root and `{PROJECT}` its name: values you write in, not shell variables.

When a reply names a file or folder inside the brain, write its path relative to the brain root, with no leading `/` (`projects/acme-app/marketing/brand-voice.md`). Files outside the brain keep their absolute paths, and shell commands always use the full path.

## Pipeline

Each step writes one numbered file into the piece's folder, `{CONTENT_FOLDER}` (by default `{PROJECT_PATH}/marketing/content/{date}_{topic}/`). Research and plan are shared by every channel; drafts, reviews and results carry their channel.

| Step | File | State when it exists |
| --- | --- | --- |
| context | `0_context.md` | Context defined |
| research | `1_research.md` | Research complete |
| plan | `2_plan.md` | Planned |
| write | `3_draft-{channel}.md`, or the draft path `2_plan.md` records for the channel under `drafts:` | Draft complete for that channel |
| review (the `content-review` skill) | `4_review-{channel}.md` | Reviewed for that channel, see State detection |
| results, after publishing | `5_results-{channel}.md` | Results tracked for that channel |

`resources/` in the same folder holds image prompts and generated assets. Folders, file names, frontmatter and the `related` rule are in `reference/layout.md`. A project's `STRUCTURE.md` can place its content folders elsewhere: the workflows use `{CONTENT_DIR}` (Content folder discovery below) and never assume the default path.

- **Order.** Always enforce context before research, research before plan, plan before write, write before review.
- **Context is compulsory.** `0_context.md` is the single source of truth for angle, constraints, tone, narrative structure and framing decisions. A conversational intake with the user creates it before any research begins, and every later workflow reads it and validates against it.
- **Themes, calendars, brand voice.** Themes say what to write about, calendars when and why, the brand voice how. Read all three for every piece and never copy them.
- **Where to start.** "I want to write about X" or "Let's plan content for X" → check whether context exists; if not, start at context. "Review my blog post about X" → hand over to the `content-review` skill; if no draft exists, say so and offer to write it.
- **State detection.** Before any content workflow, look for existing work with Content folder discovery: the files in the folder give the state. A `4_review-{channel}.md` counts with the status of its `## Review Status:` line only while the draft path and SHA-256 recorded under that line still match the current draft; otherwise the draft is changed since review (`workflows/status.md`). Only a PASS that matches is ready to publish. Report the state: "I found existing work on this topic: [research done, blog draft in progress]. Where would you like to continue?"

## Where the data lives

When a task touches one of these, read the file named here first and follow the process it documents. Do not improvise with glob or ls patterns, and do not search manually.

| The task touches... | Read first |
| --- | --- |
| Upcoming content, the schedule, calendar planning | the `editorial` skill: `../editorial/entities/calendar.md` (the entity and its View), `../editorial/workflows/plan-calendar.md` (planning) |
| Content themes, theme balance | `../editorial/entities/theme.md` |
| Post ideas | `../editorial/entities/ideas.md` |
| Target audience, personas | the `brand` skill: `../brand/entities/audience.md` |
| Brand voice, visual identity | `../brand/foundations/brand-voice.md`, `../brand/foundations/visual-identity.md` |
| Competitors, positioning, differentiation | `{PROJECT_PATH}/competitors/*.md` are plain files: read them. To create or edit a profile, use `atlas-core:second-brain` if it is available; otherwise edit the file and keep its fields |
| The project itself | `{PROJECT_PATH}/context.md`: read it. To create a project, use `atlas-core:second-brain` if it is available; otherwise work in the current folder |

## Shared patterns

### Content folder discovery

Resolve these once, before a workflow's other steps, and use the same absolute paths to its end. Like `{PROJECT_PATH}`, they are values you write into the commands.

- `{CONTENT_DIR}` is the folder that holds the project's content folders: the one the project's `STRUCTURE.md` names when it places content somewhere else (for example `posts/`), otherwise `{PROJECT_PATH}/marketing/content`.
- `{CONTENT_FOLDER}` is the topic's folder inside it. List the folders that match the topic:

  ```bash
  TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
  find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d -name "*${TOPIC_SLUG}*" 2>/dev/null | sort
  ```

  Run this `find` on `{CONTENT_DIR}` only, after reading `STRUCTURE.md`: never search the whole brain or other projects for the topic. One line: that is the folder. Several: show them and ask which one, never take the first. None: the workflow you are in says what happens next.
- `{DRAFT_PATH}` is the draft a write or review step works on. A path the user gave for the draft is the draft, wherever it sits. Otherwise it is the path that `{CONTENT_FOLDER}/2_plan.md` records for the channel under `drafts:` (a draft saved outside the folder, see `workflows/write.md` step 8), and `{CONTENT_FOLDER}/3_draft-{channel}.md` when the plan records none. If the recorded file is missing, ask the user where the draft is; never fall back to `3_draft-{channel}.md`. Save, lint, review, fix and report on that one path.

### Topic determination

Take the topic from the conversation or from the existing calendar: "Write about X", "Research X" and "Review the blog post about X" all make X the topic. Display the original topic text, and name folders with the slug from Content folder discovery.

### Channel validation

Valid channels: `blog`, `linkedin`, `twitter`, `email`, `hackernews`, `social`.

If invalid channel provided → "Invalid channel '{channel}'. Valid: blog, linkedin, twitter, email, hackernews, social"

### Channel guidelines

When planning, writing or reviewing, read the channel's own guidelines:

| Channel | File |
| --- | --- |
| blog | `channels/blog.md`. Its GEO section is a required read whenever you plan, write or review a blog post: the structure that gets a post cited by answer engines, and how answer-first section leads fit humanizer patterns 6, 25 and 27 |
| linkedin | `channels/linkedin.md` |
| twitter | `channels/twitter.md` |
| email | `channels/email.md` |
| hackernews | `channels/hackernews.md` |
| social | `channels/social.md` |

### Writing rules

Before you write or edit any content, read `reference/writing.md` and follow it: hooks, CTAs, ideas first (consent for identifiable people, the author's own approval of any opinion you attribute to them), technical depth, trademarks, the humanizer pass and visual assets. This holds for every draft and every edit, also an ad hoc rewrite outside the pipeline. `workflows/write.md` reads it at step 6.

## Agents

Content research uses the `atlas-core:researcher` agent when it is available (see `workflows/research.md`). The review agent belongs to the `content-review` skill.

## Error handling

- **Missing prerequisite**: tell the user which step comes first and offer to start it. "This topic needs context before we can research. Want me to start there?"
- **Content folder not found**: "I don't see any work on this topic yet. Want to start with context?"
- **Agent failure**: log the error, present partial results, offer to retry.
- **Checkpoint timeout**: save progress and allow a resume.

## Works with

`atlas-core` owns the brain and its projects. If the `atlas-core:second-brain` skill is available, use it to create a project, to define its `context.md` or to search the notes. If it is not, there is no brain (**Brain** above): work in the current folder with the layout in `reference/layout.md`, or the repository's own. When `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the skill or agent after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
