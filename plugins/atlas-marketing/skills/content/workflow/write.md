# Workflow: Write

**Purpose**: Generate channel-specific content from approved content brief.

## Channel-Specific Guidelines (CRITICAL)

**You MUST read the appropriate channel guidelines before writing.** See the channel table in SKILL.md.

## Checkpoint Enforcement (CRITICAL)

**STOP AND WAIT at every checkpoint.**

## Setup

Run **Setup** from SKILL.md (Brain, Project, then the project's foundations).

## Process

1. **Determine channel and topic**: Follow the Topic Determination pattern from SKILL.md. Channel from conversation.

2. **Find content folder** (follow Content Folder Discovery from SKILL.md): Resolve `{CONTENT_DIR}` and `{CONTENT_FOLDER}` as Content Folder Discovery in SKILL.md says: read `STRUCTURE.md` first, then run its `find` on `{CONTENT_DIR}`. Do not search the whole brain or other projects for the topic. When several folders match, ask which one.

3. **Verify content brief exists:**

```bash
test -f "${CONTENT_FOLDER}/2_plan.md"
```

If missing → "The content brief isn't ready yet. Want to create one?"

4. **Read channel-specific writing guidelines** from `channels/{channel}.md`. **These are hard constraints.** Every measurable requirement (character limits, keyword placement, word counts, structure rules, quality checklist items) must be satisfied in the draft. Do not produce content that violates the channel's own rules.

   **For blog: the GEO section is not optional.** The answer capsule, per-section leads, self-containment rule, and FAQ are structural requirements that have to be built during generation. They cannot be bolted on afterwards, and the section-lead rule interacts directly with humanizer patterns 6, 25, and 27, so read it before the first paragraph, not after the draft exists.

5. **Read context, content brief, and research into context:**

```bash
cat "${CONTENT_FOLDER}/0_context.md"
cat "${CONTENT_FOLDER}/2_plan.md"
cat "${CONTENT_FOLDER}/1_research.md"
```

The `0_context.md` file contains the framing decisions, constraints, and tone for this piece. These are **hard constraints** during writing — every sentence must respect the angle, use the approved terminology, and avoid anything the constraints rule out.

6. **Load the `atlas-writing:humanizer` skill and read all four reference files** (`reference/phrases.md`, `reference/structures.md`, `reference/style.md`, `reference/examples.md`). These are **generation constraints**, not post-processing. Do not load them selectively: you cannot know you need a pattern you have not read. Before writing a single word, you must know all 43 patterns well enough to avoid them during generation, including variant forms. The checklist exists because "internalizing" rules isn't enough. Treat each pattern as a hard constraint: if a sentence would trigger any pattern, rewrite it before moving on.

7. **Write content following the channel guidelines and humanizer rules:**

| Channel    | Key Requirements                                                                  |
| ---------- | --------------------------------------------------------------------------------- |
| blog       | Outline structure exactly, word count, inline sources, GEO structure per its GEO section |
| linkedin   | Hook in first 140 chars, use line breaks, personal stories, close per brand voice |
| twitter    | First tweet must hook alone, 280 char limit per tweet, close threads              |
| email      | Subject 30-50 chars, one clear CTA, conversational tone, plain text ready         |
| hackernews | Show HN title format, first comment structure, NO marketing language              |
| social     | Platform-appropriate length, engagement-focused, clear CTA                        |

Content guidelines:

- Follow the approved content brief exactly (use the channel-specific section)
- Maintain consistent brand voice
- Include proper citations/links where applicable
- Match format requirements for the channel
- Include clear call-to-action
- Do NOT carry over formatting patterns from research documents (em dashes, list styles, etc.)
- Every sentence and paragraph must satisfy all 43 humanizer patterns as it is written. If you catch yourself generating a pattern, stop and rewrite that sentence before continuing. Do not plan to "fix it later."
- After saving the draft, get the humanizer's lint report and fix every blocking hit before moving on. The linter lives in the humanizer skill, which is in another plugin: never work out a path to it yourself, and never look for it in this plugin. With `atlas-writing:humanizer` loaded (step 6), follow its **Lint for a caller** section on `{DRAFT_PATH}`, the file you saved, and come back to this step with the report. After the last fix, lint the saved file once more: the report you show is the one for the file as it stands. A blocking hit is not a suggestion. Warnings need your judgement, not automatic removal. If the report is `NOT RUN`, tell the user, and do not present the draft as checked.
- Apply trademark symbols (®, ™) on first mention of third-party products per project context rules or check the product's official website for their trademark usage guidelines

8. **Save the draft immediately as `{DRAFT_PATH}`:** the path the user gave for it; otherwise the path `{CONTENT_FOLDER}/2_plan.md` already records for the channel under `drafts:` (a rewrite, Content Folder Discovery in SKILL.md); otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. When it is not `{CONTENT_FOLDER}/3_draft-{channel}.md`, also record it in the frontmatter of `{CONTENT_FOLDER}/2_plan.md`, under `drafts:` as `{channel}: "{DRAFT_PATH}"`, so that review, status and results find this draft and not an older `3_draft-{channel}.md`. When the user gave `{CONTENT_FOLDER}/3_draft-{channel}.md` itself as the path and the plan records another path for the channel, delete that channel's line under `drafts:` (and `drafts:` itself when no line is left), so review, status and results open this file and not the older one.

The user will review via `git diff`. Do NOT ask for acknowledgment before saving.

9. **Image assessment and generation (COMPULSORY):**

After saving the draft, check the channel guidelines (`channels/{channel}.md`) for **Image Requirements**. Every channel defines how many images are needed and when to skip.

**Process:**

- Read the channel's image requirements section
- Determine how many images are needed and their purpose (hero/social card, diagram, illustration, etc.)
- **Visual assets.** Images, diagrams and videos belong to `atlas-media`. If its skills are in your skills list, load the one that fits before any visual work: `atlas-media:images` (AI image prompts, cropping, optimizing), `atlas-media:diagrams` (schemas, flowcharts), `atlas-media:video` (animations, films). Do not improvise with ad-hoc scripts. If they are not available, do not make the asset: write an image brief instead, `{CONTENT_FOLDER}/resources/{NN}-{name}-brief.md`, with the purpose, the size from the channel's image requirements, what it must show, the colours and style from `visual-identity.md`, and the alt text. Say once that `atlas-media@atlas-marketplace` produces the asset.
- Save prompts and any generated assets to `${CONTENT_FOLDER}/resources/`
- **An image is a file.** A prompt or a brief is not the image. When the channel needs an image and no tool here can turn a prompt into a picture, render the post's schema as a PNG with `atlas-media:diagrams` (if available) and use that. If there is still no image file, the image is **pending**: say so in the output, with the prompt or brief path.
- If the channel guidelines say no images are needed, skip and note "No images required for this channel" in the output
- **Reuse across channels**: Images in `resources/` are shared. When writing for a second channel on the same topic, check existing assets before generating new ones — if they fit for the use case, you can reuse or adapt across channels if they serve the purpose.
- **Link, don't copy**: an image that already lives in another content folder or project is linked from there, never copied into this folder's `resources/` (see SKILL.md → Visual assets).

10. **Populate `related` in frontmatter** (see `reference/layout.md`): Add vault-root paths to siblings in the content folder, calendar entry, and any referenced theme/audience files.

### Output

Present the article in the chat too

```
Draft saved: {DRAFT_PATH}
Images: {N} image file(s) in ${CONTENT_FOLDER}/resources/, or "pending: prompt or brief at {path}"

Ready for the pre-publish review (the `content-review` skill)?
```

## Output Format

```yaml
---
channel: "{channel}"
topic: "{topic}"
project: { project }
status: draft
created: { ISO timestamp }
---
```

Channel-specific body format defined in the writing guidelines.
