---
name: content
description: Runs the content pipeline for one piece (context, research, plan, write, results) for blog, LinkedIn, X/Twitter, email, Hacker News and other social channels, and reports the pipeline status. Use for "write a post about X", "research or plan content for X", "record the results of the post", "what is in the content pipeline". Not for the pre-publish check (the content-review skill).
---

# Content

The content pipeline for one piece: context, research, plan, write and results, for six channels, plus the status of everything in the pipeline. The check before publishing is the `content-review` skill.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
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

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `${PROJECT_PATH}/context.md`, `${PROJECT_PATH}/strategy/strategy.md`, `${PROJECT_PATH}/marketing/brand-voice.md`, `${PROJECT_PATH}/marketing/visual-identity.md`. The project's files win over this plugin's defaults (channel templates, CTA patterns, formatting rules): load them before any work. The workflow files write `{PROJECT_PATH}` or `${PROJECT_PATH}` for the resolved project root and `{PROJECT}` for its name.

When a reply names a file or folder inside the brain, write its path relative to the brain root, with no leading `/` (`projects/acme-app/marketing/brand-voice.md`). Files outside the brain keep their absolute paths, and shell commands always use the full path.

## Content lifecycle

Content follows a strict pipeline. Each step produces a numbered file:

```
context (0_context.md) → research (1_research.md) → plan (2_plan.md) → write (3_draft-{channel}.md) → review (4_review-{channel}.md) → [publish] → results (5_results-{channel}.md)
```

- Themes say what to write about (topics, keywords, frequency).
- Calendars say when and why (phase objectives, per-post objectives).
- Brand voice says how (tone, key messages, what to say and what to avoid).
- This workflow reads all three for every piece and never copies them.

**Starting point detection**: When a user wants to create content, determine where to start:

- "I want to write about X" → Check if context exists. If not, start at context
- "Let's plan content for X" → Check if context exists. If not, start at context
- "Review my blog post about X" → hand over to the `content-review` skill; if no draft exists, say so and offer to write it
- Always enforce: context before research, research before plan, plan before write, write before review

**Context is compulsory**: The `0_context.md` file is the single source of truth for angle, constraints, tone, narrative structure, and framing decisions. It is created through a conversational intake with the user before any research begins. All downstream workflows read it and validate against it.

**Where the data lives.** When a task touches one of these, read the file named here first. Do not improvise with glob or ls patterns:

| The task touches... | Read first |
| --- | --- |
| Upcoming content, the schedule, calendar planning | the `editorial` skill: `../editorial/calendar/view.md`, `../editorial/calendar/plan.md`, `../editorial/entities/calendar.md` |
| Content themes, theme balance | `../editorial/entities/theme.md` |
| Post ideas | `../editorial/entities/ideas.md` |
| Target audience, personas | the `brand` skill: `../brand/entities/audience.md` |
| Brand voice, visual identity | `../brand/foundations/brand-voice.md`, `../brand/foundations/visual-identity.md` |
| Competitors, positioning, differentiation | `{PROJECT_PATH}/competitors/*.md` are plain files: read them. To create or edit a profile, use `atlas-core:second-brain` if it is available; otherwise edit the file and keep its fields |
| The project itself | `{PROJECT_PATH}/context.md`: read it. To create a project, use `atlas-core:second-brain` if it is available; otherwise work in the current folder |

Entity definitions tell you where the data lives, what structure it follows, and how to query it. Always follow the entity's documented process instead of searching manually.

### State detection

Before starting any content workflow, check for existing work using the Content folder discovery pattern (see Shared patterns below).

If folder found, check which files exist to determine current state:

- Has `0_context.md` → context defined
- Has `1_research.md` → research done
- Has `2_plan.md` → planning done
- Has `3_draft-{channel}.md`, or `2_plan.md` records a draft path for the channel under `drafts:` → draft exists for that channel
- Has `4_review-{channel}.md` → reviewed for that channel, with the status its `## Review Status:` line gives while the draft path and SHA-256 recorded under that line still match the current draft; otherwise it is changed since review (`workflows/status.md`). Only a PASS that matches is ready to publish
- Has `5_results-{channel}.md` → results recorded

Report state to user: "I found existing work on this topic: [research done, blog draft in progress]. Where would you like to continue?"

## Content folder structure

Content is organized topic-first with shared research/plan and channel-suffixed drafts:

```
${PROJECT_PATH}/marketing/content/
└── {date}_{topic}/
    ├── 0_context.md                # Angle, constraints, framing (context)
    ├── 1_research.md               # Research findings (research)
    ├── 2_plan.md                   # Content brief (plan)
    ├── 3_draft-{channel}.md        # Written content (write)
    ├── 4_review-{channel}.md       # Review results (review)
    ├── 5_results-{channel}.md      # Performance metrics (results)
    └── resources/                  # Image prompts and generated assets
```

This is the default. A project's `STRUCTURE.md` can place its content folders elsewhere: the workflows use `{CONTENT_DIR}` (Content folder discovery below) and never assume this path.

## Layout

Folders, file names, frontmatter and the `related` rule are in `reference/layout.md`.

## Shared patterns

### Content folder discovery

Resolve these once, before the other steps of a workflow, and use the same absolute paths to its end. They are values you write into the commands, not shell variables: where a workflow file writes `${CONTENT_FOLDER}`, it means the same path, and you put it in.

- `{CONTENT_DIR}` is the folder that holds the project's content folders. The project's `STRUCTURE.md` decides it when it places content somewhere else (for example `posts/`). Otherwise it is `{PROJECT_PATH}/marketing/content`.
- `{CONTENT_FOLDER}` is the topic's folder inside it. List the folders that match the topic:

  ```bash
  TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
  find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d -name "*${TOPIC_SLUG}*" 2>/dev/null | sort
  ```

  Run this `find` on `{CONTENT_DIR}` only, after reading `STRUCTURE.md`: never search the whole brain or other projects for the topic. One line: that is the folder. Several: show them and ask which one, never take the first. None: the workflow you are in says what happens next.
- `{DRAFT_PATH}` is the draft a write or review step works on. A path the user gave for the draft is the draft, wherever it sits. Otherwise it is the path that `{CONTENT_FOLDER}/2_plan.md` records for the channel under `drafts:` (a draft saved outside the folder, see `workflows/write.md` step 8), and `{CONTENT_FOLDER}/3_draft-{channel}.md` when the plan records none. If the recorded file is missing, ask the user where the draft is; never fall back to `3_draft-{channel}.md`. Save, lint, review, fix and report on that one path.

### Topic determination

Extract the topic from the current conversation or the already existing calendar. The user typically provides it as:

- "Write about X" → topic is X
- "Research X" → topic is X
- "Review the blog post about X" → topic is X

Use the original topic text for display. For folder naming, use the slugification from Content folder discovery.

### Channel validation

Valid channels: `blog`, `linkedin`, `twitter`, `email`, `hackernews`, `social`

If invalid channel provided → "Invalid channel '{channel}'. Valid: blog, linkedin, twitter, email, hackernews, social"

### Channel writing guidelines

When planning, writing or reviewing, read the channel-specific guidelines:

| Channel    | File                     |
| ---------- | ------------------------ |
| blog       | `channels/blog.md`       |
| linkedin   | `channels/linkedin.md`   |
| twitter    | `channels/twitter.md`    |
| email      | `channels/email.md`      |
| hackernews | `channels/hackernews.md` |
| social     | `channels/social.md`     |

### GEO (Blog)

Blog content has a second set of structural requirements beyond SEO, aimed at getting cited by answer engines rather than ranked by search engines. They live in the **GEO section of `channels/blog.md`**, which is already a required read whenever you plan, write, or review a blog post.

It covers the answer capsule, per-section leads, self-containment, FAQ and JSON-LD, the GEO-native formats (comparison pages, ranked listicles, original-data posts), and the refresh cadence. It also documents how the answer-first section rule reconciles with humanizer patterns 6, 25, and 27, which is the one place these two rule sets pull against each other.

### Writing rules

Before you write or edit any content, read `reference/writing.md` and follow it: hooks, CTAs, ideas first (consent for identifiable people, the author's own approval of any opinion you attribute to them), technical depth, trademarks, the humanizer pass and visual assets. This holds for every draft and every edit, including an ad hoc rewrite the user asks for outside the pipeline. `workflows/write.md` reads it at step 6.

## Agents

Content research uses the `atlas-core:researcher` agent when it is available (see `workflows/research.md`). The review agent belongs to the `content-review` skill.

## Error handling

- **Missing prerequisite**: Tell user which step is needed first and offer to start it. Example: "This topic needs context before we can research. Want me to start there?"
- **Content folder not found**: "I don't see any work on this topic yet. Want to start with context?"
- **Agent failure**: Log error, present partial results, offer to retry
- **Checkpoint timeout**: Save progress, allow resume

## Works with

**Project and brain.** `atlas-core` owns the brain and its projects. If the `atlas-core:second-brain` skill is available, use it to create a project, to define its `context.md`, or to search the notes. If it is not, there is no brain (see **Brain** above): work in the current folder with the layout in `reference/layout.md`, or the repository's own. When `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
