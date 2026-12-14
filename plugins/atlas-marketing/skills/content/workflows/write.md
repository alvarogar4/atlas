# Write

Writes one channel's draft from the approved brief, with the channel's rules and the humanizer applied while writing, lints it, and makes its images.

### 1. Check the brief

Take the topic and the channel from the conversation and find the topic's folder (SKILL.md → Content folder discovery). No `2_plan.md`: "The content brief isn't ready yet. Want to create one?"

### 2. Read the rules before the first word

- `channels/{channel}.md`: its measurable rules all hold in the draft. For a blog, build the GEO structure (capsule, section leads, self-contained sections, FAQ) while you write: it cannot be added afterwards.
- `0_context.md`, `2_plan.md` and `1_research.md`: every sentence respects the context's angle, terms and constraints.
- `reference/writing.md`, with its **Humanization** section.

### 3. Write

Follow the brief's section for this channel, in the brand voice, applying the humanizer patterns as you go. Don't carry formatting habits over from the research (em dashes, list styles).

### 4. Save and lint

Save the draft at once, without asking (the user reviews the diff), as `{DRAFT_PATH}`: the path the user gave, else the path `2_plan.md` records for the channel under `drafts:`, else `{CONTENT_FOLDER}/3_draft-{channel}.md`. A path other than `3_draft-{channel}.md` goes into `2_plan.md` under `drafts:` as `{channel}: "{DRAFT_PATH}"`, so review, status and results find it. When the user gives `3_draft-{channel}.md` itself, delete the channel's line under `drafts:` (and `drafts:` when empty).

Then lint: with `atlas-writing:humanizer` loaded, follow its **Lint for a caller** on `{DRAFT_PATH}` (never work out a path to the linter or look for it in this plugin). Fix every blocking hit and lint the saved file again: the report you show is for the file as it stands. Warnings need judgment. A locale-allowed em dash (Spanish dialogue, a transcriber's interruption) stays only with the user's explicit OK, and `content-review` still blocks on it. A `NOT RUN` report: tell the user, and don't present the draft as checked.

### 5. Images

Read the **Image requirements** of `channels/{channel}.md`.

- Check `resources/` first: its assets serve every channel of the topic. An image from another content folder or project is linked, never copied.
- Make each new asset as `reference/writing.md` → Visual assets says, into `${CONTENT_FOLDER}/resources/`. A prompt or a brief is not the image: when no tool turns a prompt into a picture, render the post's schema as a PNG with `atlas-media:diagrams` if available; otherwise the image is pending, with the prompt or brief path.
- No images needed: say "No images required for this channel".

### 6. Present

Fill `related` as `reference/layout.md` says. Show the draft in the chat, then the saved path, the images (the files in `resources/`, or "pending: {prompt or brief path}"), and ask: "Ready for the pre-publish review (the `content-review` skill)?" **Stop and wait.**

## Output format

The body follows the channel file. The frontmatter:

```yaml
---
channel: "{channel}"
topic: "{topic}"
project: { project }
status: draft
created: { ISO timestamp }
---
```
