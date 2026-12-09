# Write

Writes one channel's draft from the approved brief, with the channel's rules, the writing rules and the humanizer applied while writing, lints it, and makes its images.

### 1. Check the brief

Take the topic and the channel from the conversation (SKILL.md for an invalid channel). Find the topic's folder as SKILL.md → Content folder discovery says: read `STRUCTURE.md` first, then run its `find` on `{CONTENT_DIR}`, never on the whole brain or other projects; several match → ask which one. No `2_plan.md`: "The content brief isn't ready yet. Want to create one?"

### 2. Read the rules before the first word

- `channels/{channel}.md`. Its measurable rules (character limits, keyword placement, word counts, structure, quality checklist) all hold in the draft. For a blog, the GEO section is part of the structure: build the answer capsule, the section leads, the self-contained sections and the FAQ while you write, because they cannot be added afterwards, and the section-lead rule interacts with humanizer patterns 6, 25 and 27.
- `0_context.md`, `2_plan.md` and `1_research.md`. Every sentence respects the context's angle, uses its approved terms and avoids what its constraints rule out.
- `reference/writing.md`, and its **Humanization** section: load `atlas-writing:humanizer` and read all four of its reference files.

### 3. Write

Follow the brief's section for this channel exactly, in the brand voice. Don't carry formatting habits over from the research (em dashes, list styles). Every sentence meets all 43 humanizer patterns as you write it: when you catch a pattern, rewrite that sentence before going on, never "later".

### 4. Save and lint

Save the draft at once as `{DRAFT_PATH}`: the path the user gave; otherwise the path `{CONTENT_FOLDER}/2_plan.md` already records for the channel under `drafts:` (a rewrite); otherwise `{CONTENT_FOLDER}/3_draft-{channel}.md`. When it is not `{CONTENT_FOLDER}/3_draft-{channel}.md`, record it in the frontmatter of `2_plan.md`, under `drafts:` as `{channel}: "{DRAFT_PATH}"`, so review, status and results find this draft and not an older `3_draft-{channel}.md`. When the user gave `{CONTENT_FOLDER}/3_draft-{channel}.md` itself and the plan records another path for the channel, delete that channel's line under `drafts:` (and `drafts:` itself when no line is left). Don't ask before saving: the user reviews with `git diff`.

Then get the humanizer's lint report and fix every blocking hit. The linter belongs to the humanizer skill, in another plugin: never work out a path to it, and never look for it in this plugin. With `atlas-writing:humanizer` loaded, follow its **Lint for a caller** section on `{DRAFT_PATH}`. After the last fix, lint the saved file once more: the report you show is the one for the file as it stands. Warnings need your judgment, not automatic removal. An em dash that the humanizer's locale file for the draft's language lists as intentional (in Spanish, dialogue or a transcriber's interruption) stays only with the user's explicit OK, and `content-review` still blocks on it and names it as kept by the user. A `NOT RUN` report: tell the user, and don't present the draft as checked.

### 5. Images

Read the **Image requirements** of `channels/{channel}.md`: how many images, what for, and when none are needed.

- Make each asset as `reference/writing.md` → Visual assets says, with the `atlas-media` skill that fits, or an image brief without it. Prompts and assets go to `${CONTENT_FOLDER}/resources/`.
- An image is a file, and a prompt or a brief is not the image. When the channel needs one and no tool here turns a prompt into a picture, render the post's schema as a PNG with `atlas-media:diagrams` if it is available. Still no file: the image is pending, and the output says so with the prompt or brief path.
- No images needed: say "No images required for this channel".
- Assets in `resources/` serve every channel of the topic: check them before making new ones, and reuse or adapt what fits. An image from another content folder or project is linked, never copied (`reference/writing.md` → Link images, don't copy them).

### 6. Present

In `related` (`reference/layout.md`), list the draft's siblings in the folder, the calendar entry and the theme and audience files it references. Show the article in the chat too, then:

```
Draft saved: {DRAFT_PATH}
Images: {N} image file(s) in ${CONTENT_FOLDER}/resources/, or "pending: prompt or brief at {path}"

Ready for the pre-publish review (the `content-review` skill)?
```

**Stop and wait.**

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
