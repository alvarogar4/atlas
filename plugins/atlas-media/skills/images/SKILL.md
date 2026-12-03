---
name: images
description: Still images. Compose AI image-generation prompts (hero images, covers, social cards) and process existing images (crop, remove a background, enhance, optimize). Use for "make a hero image", "write an image prompt", "crop this photo", "remove the background", "optimize this image".
---

# Images

Still images for a project's content. The skill composes prompts for AI image generators and processes images that already exist: crop, background removal, polish and web optimization.

**Brain level: project.** An image that belongs to no project follows the last of the **Project** rules.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Compose an AI image-generation prompt | `guides/ai-prompting.md` |
| Edit a photo (crop, background, enhance, optimize) | `tools/processing.md` |
| A diagram, schema or flowchart | the `diagrams` skill |
| An animation, a GIF or a film | the `video` skill |

## Canvas Size Quick Reference

| Use Case                    | Size      | Ratio        |
| --------------------------- | --------- | ------------ |
| Blog header                 | 1200x600  | 2:1          |
| OG/Social card              | 1200x630  | 1.91:1       |
| Blog wide diagram           | 1200x800+ | varies       |
| Project card                | 1200x900  | 4:3          |
| Square (Instagram/LinkedIn) | 1080x1080 | 1:1          |
| Story (vertical)            | 1080x1920 | 9:16         |
| Hero background             | 1920x1080 | 16:9         |
| Thumbnail                   | 400x300   | 4:3          |
| Icon/avatar                 | 400x400   | 1:1          |
| Comparison (2 panels)       | 1200x660  | side-by-side |
| Comparison (detailed)       | 1456x1020 | more space   |

## Output Location

All visual assets go in the content's `resources/` folder:

```
${CONTENT_FOLDER}/resources/
├── hero-prompt.md              # AI prompt composition
├── hero.png                    # Generated/processed image
├── portrait_nobg.png           # Background removed
└── hero-processed.webp         # Optimized for web
```

Reference in content as: `./resources/{filename}`

With no content folder, save to the path the user gives, or to `./resources/` in the current folder. The processing guide runs its commands from its assets folder, so give it every input and output as an absolute path, resolved against the folder the session started in: a relative path there points inside the skill.

## Workflow Chaining

Visual tools compose together for common workflows:

| Scenario         | Chain                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| Blog hero image  | `guides/ai-prompting.md` → generate image → `tools/processing.md` (crop to 1200x600) → optimize |
| Photo for social | `tools/processing.md` (remove background → crop to 1080x1080 → polish → optimize)               |
| OG card          | `guides/ai-prompting.md` → generate → `tools/processing.md` (crop to 1200x630)                  |

A schema diagram is made with the `diagrams` skill, and a social animation or a launch film with the `video` skill.

Always read the project's visual identity first for brand colors and style defaults.

## Visual identity

Read the project's visual identity first and use its colours and style as defaults: `{PROJECT_PATH}/marketing/visual-identity.md`. If the file does not exist and the `atlas-marketing:brand` skill is available, offer to define it there first. Otherwise ask the user for the colours (primary and secondary), the style and the mood, and use the answers for this asset only.

An image that belongs to no project skips the paragraph above: read no visual identity and make no offer to define one. Processing needs no colours. For a prompt, take the colours and style from the request, and ask the colour, style, mood and rendering questions of `guides/ai-prompting.md` only for what it leaves open, as choices for this image alone. Tell the user in one line that no project visual identity was used.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
