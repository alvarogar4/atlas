---
name: images
description: Composes AI image-generation prompts (hero images, covers, social cards) and processes existing images (crop, remove a background, enhance, optimize). Use for "make a hero image", "write an image prompt", "crop this photo", "remove the background", "optimize this image".
---

# Images

Still images for content: a prompt for an AI image generator, or work on an existing image.

**Brain level: project.** An image that belongs to no project follows the last of the **Project** rules.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

`{SKILL_DIR}` in this skill's files is `${CLAUDE_SKILL_DIR}`. Where that is not filled in, use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Compose an AI image-generation prompt | `guides/ai-prompting.md` |
| Edit a photo (crop, background, enhance, optimize) | `tools/processing.md` |
| A diagram, schema or flowchart | the `diagrams` skill |
| An animation, a GIF or a film | the `video` skill |

The two chain: a blog hero is prompt → generate → crop to 2:1 → optimize, an OG card prompt → generate → crop to 1.91:1, a photo for social remove the background → crop to 1:1 → polish → optimize. Crop cuts to a ratio and never scales, so the pixel size depends on the source image.

## Canvas sizes

| Use case | Size | Ratio |
| --- | --- | --- |
| Blog header | 1200x600 | 2:1 |
| OG or social card | 1200x630 | 1.91:1 |
| Project card | 1200x900 | 4:3 |
| Square (Instagram, LinkedIn) | 1080x1080 | 1:1 |
| Story (vertical) | 1080x1920 | 9:16 |
| Hero background | 1920x1080 | 16:9 |
| Thumbnail | 400x300 | 4:3 |
| Icon or avatar | 400x400 | 1:1 |

Diagram and comparison canvases are in the `diagrams` skill.

## Output location

An image for a piece of content goes in that content folder's `resources/`, with its prompt (`hero-prompt.md`) and its web copy (`hero-png-optimized.webp`), linked as `./resources/{filename}`. Otherwise use the path the user gives, or `./resources/` in the current folder.

## Visual identity

Colors and style come from the project's visual identity, `{PROJECT_PATH}/marketing/visual-identity.md`. If it is missing, offer to define it with the `atlas-marketing:brand` skill when that is available; otherwise ask for the primary and secondary colors, the style and the mood, for this image only.

An image that belongs to no project gets no visual identity and no offer, and processing needs no colors. A prompt takes its colors and style from the request, asking the questions of `guides/ai-prompting.md` only for what it leaves open. Say in one line that no project visual identity was used.

Outside Claude Code, a name such as `atlas-marketing:brand` is the skill after the colon. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
