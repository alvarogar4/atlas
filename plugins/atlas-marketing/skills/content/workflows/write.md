# Workflow: Write
**Purpose**: Generate channel-specific content from approved content brief.

## Channel-specific guidelines

**You must read the appropriate channel guidelines before writing.** See the channel table in SKILL.md.

## Checkpoint enforcement

**Stop and wait at every checkpoint.**

## Setup

Run **Setup** from SKILL.md (Brain, Project, then the project's foundations).

## Process

1. **Determine channel and topic**: Follow the Topic determination pattern from SKILL.md. Channel from conversation.

2. **Find content folder** (follow Content folder discovery from SKILL.md): Resolve `{CONTENT_DIR}` and `{CONTENT_FOLDER}` as Content folder discovery in SKILL.md says: read `STRUCTURE.md` first, then run its `find` on `{CONTENT_DIR}`. Do not search the whole brain or other projects for the topic. When several folders match, ask which one.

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

The `0_context.md` file contains the framing decisions, constraints, and tone for this piece. These are **hard constraints** during writing: every sentence must respect the angle, use the approved terminology, and avoid anything the constraints rule out.

6. **Read the writing rules and load the humanizer.** Read `reference/writing.md` (hooks, CTAs, ideas first, technical depth, trademarks) and follow its **Humanization** section: load the `atlas-writing:humanizer` skill and read all four of its reference files before you write a single word. These are hard constraints during generation, not post-processing.

7. **Write content following the channel guidelines, the writing rules and the humanizer:**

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
- Do not carry over formatting patterns from research documents (em dashes, list styles, etc.)
- Every sentence and paragraph must satisfy all 43 humanizer patterns as it is written. If you catch yourself generating a pattern, stop and rewrite that sentence before continuing. Do not plan to "fix it later."
- After saving the draft, get the humanizer's lint report and fix every blocking hit before moving on. The linter lives in the humanizer skill, which is in another plugin: never work out a path to it yourself, and never look for it in this plugin. With `atlas-writing:humanizer` loaded (step 6), follow its **Lint for a caller** section on `{DRAFT_PATH}`, the file you saved, and come back to this step with the report. After the last fix, lint the saved file once more: the report you show is the one for the file as it stands. A blocking hit is not a suggestion. An em dash that the humanizer's locale file for the draft's language lists as intentional (in Spanish, dialogue or a transcriber's interruption) stays only with the user's explicit OK; content-review still blocks on it and names it as kept by the user. Warnings need your judgement, not automatic removal. If the report is `NOT RUN`, tell the user, and do not present the draft as checked.
- Apply trademark symbols (®, ™) on first mention of third-party products per project context rules or check the product's official website for their trademark usage guidelines

8. **Save the draft immediately as `{DRAFT_PATH}`:** the path the user gave for it; otherwise the path `{CONTENT_FOLDER}/2_plan.md` already records for the channel under `drafts:` (a rewrite, Content folder discovery in SKILL.md); otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. When it is not `{CONTENT_FOLDER}/3_draft-{channel}.md`, also record it in the frontmatter of `{CONTENT_FOLDER}/2_plan.md`, under `drafts:` as `{channel}: "{DRAFT_PATH}"`, so that review, status and results find this draft and not an older `3_draft-{channel}.md`. When the user gave `{CONTENT_FOLDER}/3_draft-{channel}.md` itself as the path and the plan records another path for the channel, delete that channel's line under `drafts:` (and `drafts:` itself when no line is left), so review, status and results open this file and not the older one.

The user will review via `git diff`. Do not ask for acknowledgment before saving.

9. **Image assessment and generation (COMPULSORY):**

After saving the draft, check the channel guidelines (`channels/{channel}.md`) for **Image requirements**. Every channel defines how many images are needed and when to skip.

**Process:**

- Read the channel's image requirements section
- Determine how many images are needed and their purpose (hero/social card, diagram, illustration, etc.)
- Make each asset as **Visual assets** in `reference/writing.md` says: with the `atlas-media` skill that fits, or an image brief when `atlas-media` is not available
- Save prompts and any generated assets to `${CONTENT_FOLDER}/resources/`
- **An image is a file.** A prompt or a brief is not the image. When the channel needs an image and no tool here can turn a prompt into a picture, render the post's schema as a PNG with `atlas-media:diagrams` (if available) and use that. If there is still no image file, the image is **pending**: say so in the output, with the prompt or brief path.
- If the channel guidelines say no images are needed, skip and note "No images required for this channel" in the output
- **Reuse across channels**: Images in `resources/` are shared. When writing for a second channel on the same topic, check existing assets before generating new ones: if they fit for the use case, you can reuse or adapt across channels if they serve the purpose.
- **Link, don't copy**: an image that already lives in another content folder or project is linked from there, never copied into this folder's `resources/` (`reference/writing.md` → Link images, don't copy them).

10. **Populate `related` in frontmatter** (see `reference/layout.md`): Add vault-root paths to siblings in the content folder, calendar entry, and any referenced theme/audience files.

### Output

Present the article in the chat too

```
Draft saved: {DRAFT_PATH}
Images: {N} image file(s) in ${CONTENT_FOLDER}/resources/, or "pending: prompt or brief at {path}"

Ready for the pre-publish review (the `content-review` skill)?
```

**Stop and wait.**

## Output format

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
