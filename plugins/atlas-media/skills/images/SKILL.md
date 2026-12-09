---
name: images
description: Composes AI image-generation prompts (hero images, covers, social cards) and processes existing images (crop, remove a background, enhance, optimize). Use for "make a hero image", "write an image prompt", "crop this photo", "remove the background", "optimize this image".
---

# Images

**Brain level: project.** An image that belongs to no project follows the last of the **Project** rules.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Compose an AI image-generation prompt | `guides/ai-prompting.md` |
| Edit a photo (crop, background, enhance, optimize) | `tools/processing.md` |
| A diagram, schema or flowchart | the `diagrams` skill |
| An animation, a GIF or a film | the `video` skill |

The two guides chain: a blog hero image is prompt → generate → crop to 1200x600 → optimize, an OG card is prompt → generate → crop to 1200x630, and a photo for social is remove the background → crop to 1080x1080 → polish → optimize.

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

An image made for a piece of content goes in that content folder's `resources/`: the composed prompt (`hero-prompt.md`), the generated or processed image (`hero.png`, `portrait_nobg.png`) and the one optimized for the web (`hero-png-optimized.webp`). Reference it in the content as `./resources/{filename}`.

With no content folder, save to the path the user gives, or to `./resources/` in the current folder.

## Visual identity

Read the project's visual identity first and use its colors and style as defaults: `{PROJECT_PATH}/marketing/visual-identity.md`. If the file does not exist and the `atlas-marketing:brand` skill is available, offer to define it there first. Otherwise ask the user for the colors (primary and secondary), the style and the mood, and use the answers for this asset only.

An image that belongs to no project reads no visual identity and gets no offer to define one. Processing needs no colors. For a prompt, take the colors and style from the request, and ask the color, style, mood and rendering questions of `guides/ai-prompting.md` only for what it leaves open, as choices for this image alone. Tell the user in one line that no project visual identity was used.

Outside Claude Code, a name such as `atlas-marketing:brand` is the skill or agent after the colon. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
