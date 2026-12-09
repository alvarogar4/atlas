---
name: video
description: Makes short animated videos and launch films, 8 to 15 second loops (MP4 and looping GIF) built with Remotion, and 20 to 60 second launch or feature films. Use for "animate this", "make a GIF or a video for the post", "launch video", "feature film".
---

# Video

A video that says one thing a viewer gets with the sound off, built from real sources and checked by a reviewer who has not seen the plan.

**Brain level: project.** A video that belongs to no project follows the last of the **Project** rules.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

`{SKILL_DIR}` in this skill's files is `${CLAUDE_SKILL_DIR}`. Where that is not filled in, use the folder this SKILL.md was loaded from.

## What to read

| What the user wants | Read |
| --- | --- |
| An animation or loop (MP4, GIF), one idea in 8 to 15 seconds | `tools/video-generation.md` |
| A launch or feature film, 20 to 60 seconds | `tools/launch-film.md` |

Screen recordings, talking heads, real footage and voice-over need a video editor.

## Canvas sizes

| Format | Size | Ratio |
| --- | --- | --- |
| Social video (X, LinkedIn, blog) | 1200x675 | 16:9 |
| Square | 1080x1080 | 1:1 |
| Story (vertical) | 1080x1920 | 9:16 |
| Film | 1920x1080 | 16:9 |

## Output location

A video for a piece of content goes in that content folder's `resources/`, numbered after the assets already there (diagrams included) and linked as `./resources/{filename}`:

```
{CONTENT_FOLDER}/resources/
├── {NN}-{name}-storyboard.md   # Says, beats, sources
├── {NN}-{name}.mp4             # Video (LinkedIn, blog)
├── {NN}-{name}.gif             # Looping GIF (X); a film has none
├── {NN}-{name}-{format}.mp4    # Other formats: -story, -square
└── {NN}-{name}-src/            # Source (+ audio/) to render it again
```

Otherwise use the path the user gives, or `./resources/` in the current folder, wherever the guides write `${CONTENT_FOLDER}/resources` or `resources/`. Use absolute paths, a relative one resolved against the folder the session started in, never against the assets folder.

## Visual identity

Colors, style and font files (`.woff2`) come from the project's visual identity, `{PROJECT_PATH}/marketing/visual-identity.md`. If it is missing, offer to define it with the `atlas-marketing:brand` skill when that is available; otherwise ask for the primary and secondary colors, the style and the mood, for this video only.

A video that belongs to no project gets no visual identity, no offer and no question about one: keep the template's tokens in `src/kit.tsx` or use the request's colors, and scaffold without fonts unless the user gives some (the text then uses system fonts). Say in one line that no project visual identity was used.

## Blind review

You see what you meant to draw. Hand the contact sheets your guide names to a fresh subagent that has not seen the storyboard or the source, with this prompt:

```
You are reviewing a short video, with sound off, from its contact sheet.
Contact sheet: {absolute path to a copy of each sheet}
Frames shown, left to right, top to bottom: {frames} ({FPS} fps). Canvas: {w}x{h}, viewed on {a phone / a laptop feed}.
Project root: {PROJECT_PATH as an absolute path, or "none"}. Knowledge source: {the one the project declares, or "none"}.
Read only the contact sheet files named in this prompt. Open no other file, under the project root or
anywhere else, follow no link, and do not search the knowledge source for this video's brief or code.

Read the image. Judge only what is rendered. You have not seen the brief or the code; do not look for them.
1. In one sentence, say what this video communicates to a viewer with sound off and no caption.
2. List the 3 largest defects, worst first. For each: the frame, the evidence (what you see and where
   on the canvas), and a local fix (what to change in that spot, not "redo the video").
Check readability at that size, text inside the safe area, awkward mid-transition states, where the
eye goes first, and one clear focus per frame. If fewer than 3 real defects exist, list fewer.
```

If its sentence doesn't match the storyboard's `Says:`, the story failed: fix that before any polish. Otherwise patch only the listed defects and render again the frames they touch. Two rounds at most; what is still open goes into the handoff.

## Handoff

List what still needs a human: defects left open, any `Sources:` line you could not verify, what your guide adds and, with sound, that nobody has listened to it. The video is done when that list is empty or the user accepts it, not when the render exits.

Outside Claude Code, a name such as `atlas-writing:humanizer` is the skill after the colon. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
