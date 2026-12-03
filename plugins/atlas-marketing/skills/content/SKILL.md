---
name: content
description: The content pipeline for one piece (context, research, plan, write, results) for blog, LinkedIn, X/Twitter, email, Hacker News and other social channels, plus the pipeline status. Use for "write a post about X", "research or plan content for X", "record the results of the post", "what is in the content pipeline". The pre-publish check is the content-review skill.
---

# Content

The content pipeline for one piece: context, research, plan, write and results, for six channels, plus the status of everything in the pipeline. The check before publishing is the `content-review` skill.

**Brain level: project.**

<!-- BEGIN ATLAS BRAIN CONTRACT (identical in every Atlas skill; scripts/check-brain-contract.sh compares the copies) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line above says how this skill uses it. Do this before anything else in the skill:

1. **Level `none`**: this skill needs no brain. Do not look for one and do not load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits, and rule 6 still applies.
2. **Find the brain.** Use `ATLAS_BRAIN_PATH` if the conversation already gives it. Otherwise read that one key, never the whole config file: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then printf '%s\n' "$ATLAS_BRAIN_PATH"; elif [ ! -d "$cfg" ] && v="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null)"; then printf '%s\n' "$v" | tail -n 1 | tr -d '\r"' | tr -d "'"; elif [ -e "$cfg" ] || [ -L "$cfg" ]; then echo "CONFIG NOT READABLE: $cfg"; else echo; fi`. The command already drops quotes; expand a leading `~/`. Read any other `ATLAS_` key the same way, one key per command. Then:
   - `CONFIG NOT READABLE` came back: the config file is there but could not be read, so nobody knows whether a brain is configured. Stop. Show the path, and write nothing until the user fixes it or tells you where to work.
   - Nothing came back: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: a brain is configured but was not found. Stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), say so, and write nothing until the user fixes the path or tells you where to work.
   - An existing folder: that is the brain, written `{BRAIN_PATH}` in this skill's files.
3. **Level `lookup`**: no project is needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (the **Project** section of this skill). Then read, when they exist, `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md`, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as if it were the brain or the project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: that folder is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain carries a `related` list in its frontmatter: the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks, `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when this skill's template leaves the field out. With no brain configured, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task or to-do tool when they have one: their setup, rules or memory name it. If that tool exists but cannot be reached now, do not fall back: list the to-dos in your reply so the user can add them. With no tool at all, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (with no brain configured, `.todos/` in the current folder); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the to-do's notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: move the line to that date's file and add `moved from {YYYY-MM-DD}`, after reading both files, leaving their other lines as they are. A to-do has one live copy: change it where it is, never add a second. The open to-dos are the unticked lines in the files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch right away: once the step that saves it is done (and any wait the workflow sets is over), commit only the files this task changed and push. No feature branch and no pull request for brain notes. Resolve the repository first (`git -C {folder} rev-parse --show-toplevel`): a project can be its own repository inside the brain, with its own remote. If the checkout is on another branch, ask before committing. If the push is rejected, merge the remote branch in and push again; never force-push. A project's own `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. With no brain configured, rule 5 applies: no git.
10. **Shared brains get no private material.** A repository or knowledge source that other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, career, health and money, feedback about people, their view of the team, and anything they told you in confidence. Before you commit to a shared repository or write to a shared source, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask the user before you commit: git history keeps it even after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

<!-- BEGIN ATLAS PROJECT RESOLUTION (identical in every Atlas skill that has it; scripts/check-brain-contract.sh compares the copies) -->
## Project

There is no "active project" setting. Work out the project again for every task:

1. **The current request** names a project, or a file or folder inside one: that is the project. A name in this request beats the next two steps.
2. Otherwise **the working directory**: one of its path segments equals a folder name under `{BRAIN_PATH}/projects/` (list the names with `ls -1 "{BRAIN_PATH}/projects"`; never walk into the projects to find a project or a topic), or it is at or under the folder of an `ATLAS_PATH_<NAME>` key. List those keys, exported ones first, then the config file's: `{ env | grep '^ATLAS_PATH_[^=]*=.'; sed -nE 's/^[[:space:]]*(export[[:space:]]+)?(ATLAS_PATH_[A-Za-z0-9_]+)[[:space:]]*=[[:space:]]*/\2=/p' "${ATLAS_CONFIG:-$HOME/.config/atlas/.env}" 2>/dev/null | tr -d '\r' | while IFS= read -r l || [ -n "$l" ]; do k="${l%%=*}"; [ -n "$(printenv "$k")" ] || printf '%s\n' "$l"; done; } | sed 's/^ATLAS_PATH_//'`. `<NAME>` in lower case with `_` read as `-` is the project, and an exported key replaces every line of the same key in the file (the command leaves those lines out). The file may hold one key on several lines, one per folder the project is worked from.
3. Otherwise **the files the task reads or writes**: they sit under `{BRAIN_PATH}/projects/<name>/` or under an `ATLAS_PATH_<NAME>` folder.

`PROJECT_PATH` is the first of these that applies: the project folder the request gives by path (for a file it names, the `projects/<name>` or `ATLAS_PATH_<NAME>` folder that holds it); `{BRAIN_PATH}/projects/<name>` when that folder exists; the `ATLAS_PATH_<NAME>` folder. With no brain and none of these, it is `./projects/<name>` when the current folder has it, otherwise the current folder. A path the user gives for one output file places that file only: it does not move `PROJECT_PATH`.

Ask the user which project, before reading or writing anything, when nothing matches, when the working directory matches more than one project, when steps 2 and 3 point at different projects, or when the only hint is a project from an earlier, different task. Ask which folder is the project's root, before writing anything, when the brain has no folder for the project and its `ATLAS_PATH_<NAME>` lines name different folders. Never guess and never reuse a remembered project. Before you write a file, check that its path is inside `PROJECT_PATH` or is the path the user gave; if it is not, stop and ask.

Give every subagent, as absolute paths in its prompt, the resolved `PROJECT_PATH` and the folders it may read, and name the external knowledge source the project declares, if it declares one. A subagent never works these out again and never follows a link out of those folders.

A task that plainly belongs to no project (a diagram of the repository you are in, a one-off file) has none: skip the project files and work in the current folder or at the path the user gives.
<!-- END ATLAS PROJECT RESOLUTION -->

## What to read

| What the user wants | Read |
| --- | --- |
| Define the context, angle and constraints of a piece | `workflow/context.md` |
| Research a content topic | `workflow/research.md` |
| Plan the content structure | `workflow/plan.md` |
| Write content for a channel | `workflow/write.md` |
| Review a draft before publishing (mandatory) | Load the `content-review` skill and follow it |
| Record how a published piece performed | `workflow/results.md` |
| Content status, pipeline overview | `workflow/status.md` |
| The calendar, themes, post ideas | the `editorial` skill |
| Audiences, brand voice, visual identity | the `brand` skill |

## Setup

Run **Brain** and **Project** above. Then read the project's foundations when they exist: `{PROJECT_PATH}/context.md`, `{PROJECT_PATH}/strategy/strategy.md`, `{PROJECT_PATH}/marketing/brand-voice.md`, `{PROJECT_PATH}/marketing/visual-identity.md`. The project's files win over this plugin's defaults (channel templates, CTA patterns, formatting rules): load them before any work. The workflow files write `{PROJECT_PATH}` or `${PROJECT_PATH}` for the resolved project root and `{PROJECT}` for its name.

When a reply names a file or folder inside the brain, write its path relative to the brain root, with no leading `/` (`projects/acme-app/marketing/brand-voice.md`). Files outside the brain keep their absolute paths, and shell commands always use the full path.

## Content Lifecycle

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

### State Detection

Before starting any content workflow, check for existing work using the Content Folder Discovery pattern (see Shared Patterns below).

If folder found, check which files exist to determine current state:

- Has `0_context.md` → context defined
- Has `1_research.md` → research done
- Has `2_plan.md` → planning done
- Has `3_draft-{channel}.md`, or `2_plan.md` records a draft path for the channel under `drafts:` → draft exists for that channel
- Has `4_review-{channel}.md` → reviewed for that channel, with the status its `## Review Status:` line gives while the draft path and SHA-256 recorded under that line still match the current draft; otherwise it is changed since review (`workflow/status.md`). Only a PASS that matches is ready to publish
- Has `5_results-{channel}.md` → results recorded

Report state to user: "I found existing work on this topic: [research done, blog draft in progress]. Where would you like to continue?"

## Content Folder Structure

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

This is the default. A project's `STRUCTURE.md` can place its content folders elsewhere: the workflows use `{CONTENT_DIR}` (Content Folder Discovery below) and never assume this path.

## Layout

Folders, file names, frontmatter and the `related` rule are in `reference/layout.md`.

## Shared Patterns

### Content Folder Discovery

Resolve these once, before the other steps of a workflow, and use the same absolute paths to its end. They are values you write into the commands, not shell variables: where a workflow file writes `${CONTENT_FOLDER}`, it means the same path, and you put it in.

- `{CONTENT_DIR}` is the folder that holds the project's content folders. The project's `STRUCTURE.md` decides it when it places content somewhere else (for example `posts/`). Otherwise it is `{PROJECT_PATH}/marketing/content`.
- `{CONTENT_FOLDER}` is the topic's folder inside it. List the folders that match the topic:

  ```bash
  TOPIC_SLUG=$(echo "{topic}" | tr '[:upper:]' '[:lower:]' | tr ' ' '-' | tr -cd 'a-z0-9-')
  find "{CONTENT_DIR}" -mindepth 1 -maxdepth 1 -type d -name "*${TOPIC_SLUG}*" 2>/dev/null | sort
  ```

  Run this `find` on `{CONTENT_DIR}` only, after reading `STRUCTURE.md`: never search the whole brain or other projects for the topic. One line: that is the folder. Several: show them and ask which one, never take the first. None: the workflow you are in says what happens next.
- `{DRAFT_PATH}` is the draft a write or review step works on. A path the user gave for the draft is the draft, wherever it sits. Otherwise it is the path that `{CONTENT_FOLDER}/2_plan.md` records for the channel under `drafts:` (a draft saved outside the folder, see `workflow/write.md` step 8), and `{CONTENT_FOLDER}/3_draft-{channel}.md` when the plan records none. If the recorded file is missing, ask the user where the draft is; never fall back to `3_draft-{channel}.md`. Save, lint, review, fix and report on that one path.

### Topic Determination

Extract the topic from the current conversation or the already existing calendar. The user typically provides it as:

- "Write about X" -> topic is X
- "Research X" -> topic is X
- "Review the blog post about X" -> topic is X

Use the original topic text for display. For folder naming, use the slugification from Content Folder Discovery.

### Channel Validation

Valid channels: `blog`, `linkedin`, `twitter`, `email`, `hackernews`, `social`

If invalid channel provided → "Invalid channel '{channel}'. Valid: blog, linkedin, twitter, email, hackernews, social"

### Channel Writing Guidelines

When writing or reviewing, read the channel-specific guidelines:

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

### Shared Writing Patterns

These apply across all channels:

**Hook Techniques:**

| Technique      | Description                   | Example                                 |
| -------------- | ----------------------------- | --------------------------------------- |
| Contrarian     | Challenge conventional wisdom | "Everything you know about X is wrong." |
| Question       | Create curiosity gap          | "Why do 90% of startups fail?"          |
| Story          | Personal narrative opener     | "Last Tuesday, I almost quit."          |
| Stat/Number    | Lead with data                | "67% of blog posts get zero shares."    |
| Bold claim     | Make a strong assertion       | "Cold email is dead."                   |
| Direct address | Speak to the reader           | "If you're struggling with X..."        |
| Achievement    | Share a result                | "I went from $0 to $1M ARR."            |

**CTA Best Practices:**

- **One primary CTA per piece** — Multiple CTAs dilute action
- **Match the context** — Product content benefits from action CTAs ("Get", "Start", "Download"). Personal brand content often works best with a strong closing thought or a subtle follow prompt
- **Authenticity over formula** — Forced engagement questions ("Agree?", "What's your take?") can feel performative depending on voice. Check brand voice for guidance
- **Hashtags depend on channel and brand** — Some brands use them strategically, others avoid them entirely. Always defer to the project's brand voice
- **Read brand-voice.md** before writing any CTA — the project defines its own communication style

**Formatting Rules:**

- Short paragraphs to increase readability
- Line breaks: Create visual breathing room
- One idea per section: Don't bundle multiple concepts
- Scannable structure: Subheadings, bullets, numbered lists
- Read aloud test: If it sounds unnatural, rewrite it

**Ideas First:**

Opinion, lessons-learned and founder-journey pieces are built on ideas, not on a list of anecdotes:

- Outline the 2-3 ideas the reader should take away before writing anything else, and state each one plainly.
- Examples come after the idea, as light proof: one short line or sentence each. A string of examples with no stated idea reads as a list and leaves the reader with nothing.
- Never describe an identifiable person without their consent. That covers names, and also a role plus a date, an event or a company that points to one person ("the investor I met at last week's meetup"). Describe what happened as a pattern ("people offered intros before asking for anything") instead.
- Don't put feelings, motives or opinions in the author's mouth that the author hasn't stated. Ask.

**Technical Depth:**

Technical pieces should be easy to follow for an ordinary software engineer and still pass an expert's reading:

- Use the correct terms (embedding, approximate nearest neighbour, recall, quantization, sort key) and make each one clear from the sentence it appears in. Never swap a term for a simplified analogy that an expert would mock ("a list of numbers" for an embedding, "a graph that hops around" for an index).
- Readability comes from short sentences, one idea per paragraph and concrete numbers (rows, milliseconds, GB, recall), not from a smaller vocabulary.
- Lead with a result any engineer understands ("the index returned 0 of the 50 matching rows"), then explain why.

**Trademark & Attribution:**

When referencing third-party products, technologies, or brands in any content:

- Every third-party product name is potentially trademarked. Check the product's official website for their trademark usage guidelines (frequency, symbol type, placement)
- Follow each brand's specific guidelines for how and when to use ® or ™ symbols
- The project's `context.md` may have specific rules for known products; check there too, but don't rely on it as the only source

**Pre-Write Quality Checks:**

- [ ] Hook grabs attention in the first line
- [ ] Single primary CTA is clear
- [ ] Tone matches the channel and brand voice
- [ ] No filler or padding content
- [ ] Reads naturally (read aloud test passed)
- [ ] Frontmatter is complete with all required fields
- [ ] Third-party product names use correct trademark and symbols (if you are not sure, check the product's official website)

**Humanization (MANDATORY cross-load):**

Whenever you write or edit marketing content, you MUST load the `atlas-writing:humanizer` skill BEFORE writing or presenting any text to the user. This includes:

- Full draft creation via `workflow/write.md`
- Rewriting paragraphs or sections in existing drafts
- Any content edit the user requests

Load the skill, read all four of its reference files, and apply the 43 anti-patterns as generation-time constraints (not post-processing). Ask the humanizer for its **Lint for a caller** report on the draft before showing it. Never show the user AI-patterned text and ask them to humanize it separately. The humanizer pass is automatic and non-negotiable. If the humanizer skill is not available, stop and tell the user to install `atlas-writing`: content written without it is not ready to show.

**Visual assets.** Images, diagrams and videos belong to `atlas-media`. If its skills are in your skills list, load the one that fits before any visual work: `atlas-media:images` (AI image prompts, cropping, optimizing), `atlas-media:diagrams` (schemas, flowcharts), `atlas-media:video` (animations, films). Do not improvise with ad-hoc scripts. If they are not available, do not make the asset: write an image brief instead, `{CONTENT_FOLDER}/resources/{NN}-{name}-brief.md`, with the purpose, the size from the channel's image requirements, what it must show, the colours and style from `visual-identity.md`, and the alt text. Say once that `atlas-media@atlas-marketplace` produces the asset.

**Link images, don't copy them:** when a piece reuses an image that already lives in another content folder (a social companion to a blog post, a post in another project of the same brain), link to the existing file instead of copying it into this folder's `resources/`. Copies drift from the original and bloat the repo. Only create `resources/` files for assets that exist nowhere else, such as a restyled version of an image.

## Agents

Content research uses the `atlas-core:researcher` agent when it is available (see `workflow/research.md`). The review agent belongs to the `content-review` skill.

## Error Handling

- **Missing prerequisite**: Tell user which step is needed first and offer to start it. Example: "This topic needs context before we can research. Want me to start there?"
- **Content folder not found**: "I don't see any work on this topic yet. Want to start with context?"
- **Agent failure**: Log error, present partial results, offer to retry
- **Checkpoint timeout**: Save progress, allow resume

## Works with

**Project and brain.** `atlas-core` owns the brain and its projects. If the `atlas-core:second-brain` skill is available, use it to create a project, to define its `context.md`, or to search the notes. If it is not, a configured brain is still used (**Brain** and **Project** above find it without `atlas-core`), and the current folder applies only when there is no brain; either way the layout is the one in `reference/layout.md`. When `context.md` is missing, ask the user for five lines (what it is, who it is for, what makes it different, the goal, the stage) and save them as `context.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
