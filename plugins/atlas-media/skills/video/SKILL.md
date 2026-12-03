---
name: video
description: Makes short animated videos and launch films, 8 to 15 second loops (MP4 and looping GIF) built with Remotion, and 20 to 60 second launch or feature films. Use for "animate this", "make a GIF or a video for the post", "launch video", "feature film".
---

# Video

A loop carries one idea in 8 to 15 seconds: React code written with Remotion, rendered to MP4 and a looping GIF. A film tells a launch or feature story in 20 to 60 seconds, built with HyperFrames or Remotion.

**Brain level: project.** A video that belongs to no project follows the last of the **Project** rules.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| An animation or loop (MP4, GIF), one idea in 8 to 15 seconds | `tools/video-generation.md` |
| A launch or feature film, 20 to 60 seconds | `tools/launch-film.md` |

## Canvas sizes

| Format | Size | Ratio |
| --- | --- | --- |
| Social video (X, LinkedIn, blog) | 1200x675 | 16:9 |
| Square | 1080x1080 | 1:1 |
| Story (vertical) | 1080x1920 | 9:16 |
| Film | 1920x1080 | 16:9 |

## Output location

A video made for a piece of content goes in that content folder's `resources/`:

```
{CONTENT_FOLDER}/resources/
├── {NN}-{name}.mp4     # Video (LinkedIn, blog)
├── {NN}-{name}.gif     # Looping GIF (X)
└── {NN}-{name}-src/    # Source to render it again
```

`{CONTENT_FOLDER}` is the content folder the video is for, as an absolute path: the one the content workflow is working in, or the one the user names. `{NN}` follows the numbering of the assets already in `resources/`, shared with diagrams. A film has no GIF. Reference the video in the content as `./resources/{filename}`.

With no content folder, save them to the path the user gives, or to `./resources/` in the current folder. The guides write `${CONTENT_FOLDER}/resources` and `resources/` in their steps: use the folder you chose in its place, as an absolute path. Resolve a relative one against the folder the session started in, never against the assets folder the guides run their commands from: a relative path there points inside the skill.

## Visual identity

Read the project's visual identity first and use its colors and style as defaults: `{PROJECT_PATH}/marketing/visual-identity.md`. If the file does not exist and the `atlas-marketing:brand` skill is available, offer to define it there first. Otherwise ask the user for the colors (primary and secondary), the style and the mood, and use the answers for this asset only.

A video that belongs to no project skips the paragraph above: read no visual identity, make no offer and ask no question about one. Keep the template's default tokens in `src/kit.tsx`, or use the colors the request gives, and scaffold without a fonts folder unless the user gives one (the text then uses system fonts). Tell the user in one line that no project visual identity was used.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
