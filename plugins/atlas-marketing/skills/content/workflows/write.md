# Workflow: Write

Run **Setup** from SKILL.md first, and stop and wait at every checkpoint. Write one channel's draft from the approved content brief.

## Process

1. **Determine the channel and the topic**: the topic by Topic determination in SKILL.md, the channel from the conversation.

2. **Find the content folder** as Content folder discovery in SKILL.md says: read `STRUCTURE.md` first, then run its `find` on `{CONTENT_DIR}` only, not across the whole brain or other projects. When several folders match, ask which one.

3. **Check that the content brief exists**: `{CONTENT_FOLDER}/2_plan.md`. If it is missing, say so and offer to create one.

4. **Read the channel's guidelines before you write**: `channels/{channel}.md`. They are what the draft is checked against: it meets every measurable requirement in them (character limits, keyword placement, word counts, structure rules, quality checklist items), and the pre-publish review blocks on one it misses.

   For a blog, that includes the GEO section: the answer capsule, the per-section leads, the self-containment rule and the FAQ shape the draft as it is written and cannot be bolted on afterwards, and the section-lead rule interacts with humanizer patterns 6, 25 and 27.

5. **Read `0_context.md`, `2_plan.md` and `1_research.md`** from `{CONTENT_FOLDER}`. The framing decisions, constraints and tone of `0_context.md` bind the draft: every sentence respects the angle, uses the approved terminology and avoids anything the constraints rule out.

6. **Read the writing rules and load the humanizer.** Read `reference/writing.md` (hooks, CTAs, ideas first, technical depth, trademarks) and follow its **Humanization** section: load the `atlas-writing:humanizer` skill and read its four reference files before you write, because its patterns apply while the text is written, not afterwards.

7. **Write the content**, following the channel guidelines, the writing rules and the humanizer:

- Follow the approved content brief exactly (its section for this channel), in a consistent brand voice and the channel's format, with citations and links where they apply and a clear call-to-action. An email draft is ready to send as plain text.
- Do not carry over formatting patterns from research documents (em dashes, list styles, etc.).
- After saving the draft, follow the humanizer's **Lint for a caller** section on `{DRAFT_PATH}`, the file you saved, and come back to this step with the report. The linter is in the humanizer skill, in another plugin: do not work out a path to it yourself or look for it in this plugin. Fix every blocking hit; warnings need your judgment, not automatic removal. After the last fix, lint the saved file again: the report you show is the one for the file as it stands. An em dash that the humanizer's locale file for the draft's language lists as intentional (in Spanish, dialogue or a transcriber's interruption) stays only with the user's explicit OK; content-review still blocks on it and names it as kept by the user. If the report is `NOT RUN`, tell the user, and do not present the draft as checked.
- Apply trademark symbols (®, ™) on the first mention of third-party products, per the project context's rules or the trademark usage guidelines on the product's official website.

8. **Save the draft immediately as `{DRAFT_PATH}`:** the path the user gave for it; otherwise the path `{CONTENT_FOLDER}/2_plan.md` already records for the channel under `drafts:` (a rewrite, Content folder discovery in SKILL.md); otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. When it is not `{CONTENT_FOLDER}/3_draft-{channel}.md`, also record it in the frontmatter of `{CONTENT_FOLDER}/2_plan.md`, under `drafts:` as `{channel}: "{DRAFT_PATH}"`, so that review, status and results find this draft and not an older `3_draft-{channel}.md`. When the user gave `{CONTENT_FOLDER}/3_draft-{channel}.md` itself as the path and the plan records another path for the channel, delete that channel's line under `drafts:` (and `drafts:` itself when no line is left), so review, status and results open this file and not the older one.

The user will review via `git diff`. Do not ask for acknowledgment before saving.

9. **Assess and make the images**, for every draft. After saving it, read **Image requirements** in `channels/{channel}.md`: every channel says how many images it needs and when to skip.

- Work out how many images are needed and what each is for (hero or social card, diagram, illustration).
- Make each asset as **Visual assets** in `reference/writing.md` says: with the `atlas-media` skill that fits, or an image brief when `atlas-media` is not available. Save prompts and generated assets to `{CONTENT_FOLDER}/resources/`.
- An image is a file: a prompt or a brief is not the image. When the channel needs an image and no tool here can turn a prompt into a picture, render the post's schema as a PNG with `atlas-media:diagrams` (if available) and use that. If there is still no image file, the image is **pending**: say so in the output, with the prompt or brief path.
- If the channel needs no images, skip this and note "No images required for this channel" in the output.
- **Reuse across channels.** `resources/` is shared: for a second channel on the same topic, check the existing assets first, and reuse or adapt the ones that fit.
- **Link, don't copy** an image that already lives in another content folder or project (`reference/writing.md` → Link images, don't copy them).

10. **Populate `related` in frontmatter** (see `reference/layout.md`): the siblings in the content folder, the calendar entry and any referenced theme or audience files.

Present the article in the chat too. Then say "Draft saved: {DRAFT_PATH}", report the images ("{N} image file(s) in {CONTENT_FOLDER}/resources/", or "pending: prompt or brief at {path}") and ask: "Ready for the pre-publish review (the `content-review` skill)?" **Stop and wait.**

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

The body follows the format the channel's guidelines define.
