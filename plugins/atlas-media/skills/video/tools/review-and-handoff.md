# Review and handoff

The last checks of every video, a loop (`tools/video-generation.md`) or a film (`tools/launch-film.md`). The guide that sent you here says which contact sheets to hand over and what to add.

## Blind review (required)

The agent that built the video sees what it meant to draw. Hand the contact sheets your guide names to a fresh subagent that has not seen the storyboard or the source, with this prompt:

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

- If its sentence doesn't match the storyboard's `Says:`, the story failed. Fix that before any polish.
- Patch only the listed defects, then re-render the stills or the sheet for the frames they touch.
- Two review rounds at most. Defects still open after that go into the handoff, not into a third round.
- If the harness can't spawn subagents, review the sheet yourself without re-reading the storyboard or the source (`Scene.tsx`, or the HyperFrames project) first. That is a self-review, not an independent one: say so in the handoff.

## Handoff

Hand off with what still needs a human: defects left open after the review rounds, any `Sources:` line you could not verify, and, if the video has sound, that nobody has listened to it yet (an agent can't). Your guide may add items. The video is done when this list is empty or the user accepts it, not when the render command exits.
