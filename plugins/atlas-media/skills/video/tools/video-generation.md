# Video generation

`{SKILL_DIR}` in this file is the `video` skill's folder: the parent of this file's `tools/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

A loop is one idea in 8 to 15 seconds, written as React code with [Remotion](https://www.remotion.dev) and checked as stills before the full render: a social-post animation, a before/after, data moving through a system, a headline that builds word by word.

Screen recordings, talking heads, real footage and voice-over need a video editor instead. A launch or feature film that tells a story is `tools/launch-film.md`. Sound is off by default: add it, with `tools/sound.md`, only when the user asks or supplies a track.

## Workflow

Run every command from the assets folder. It needs no `bun install`: `scaffold` installs Remotion in the working directory.

```bash
cd {SKILL_DIR}/tools/video-generation-assets
```

1. **Read the visual identity** (`${PROJECT_PATH}/marketing/visual-identity.md`, or **Visual identity** in SKILL.md when the file does not exist) and find the brand font files (`.woff2`). They replace the template's dark defaults.

2. **Write the storyboard first**, in the content folder as `resources/{NN}-{name}-storyboard.md`. Get the user's OK on it before animating if the post depends on the beats.

   ```markdown
   Says: {the one sentence a viewer should remember}
   Formats: Video (1200x675) [, Square, Story]

   | Time  | Beat   | Entry state         | Exit state                 | Why it exists           |
   | ----- | ------ | ------------------- | -------------------------- | ----------------------- |
   | 0-2s  | Hook   | empty canvas        | headline + source A        | names the problem       |
   | 2-5s  | Flow   | A idle              | A's data reaching the store | shows the normal path  |
   | 5-8s  | Block  | B idle              | B's data stopped at a wall | the point of the post   |

   Sources: {where every number, screen and logo comes from}
   Reference: {optional, see below}
   ```

   - **3 to 5 beats.** A before/after is two beats plus the transition. Cut a beat that can't fill "Why it exists".
   - **Write states, not effects.** "B's data stopped at a wall" is a state; "zoom, then morph" is not. Figures move between known states.
   - **Never invent facts.** Every number, product screen, query and logo in the video traces to a line in `Sources:` (the post draft, a benchmark note, a real screenshot). If one is missing, stop and ask. Never draw a plausible stand-in.
   - **Reference (optional).** When the user gives a video, GIF or frame to match, look at it (`bun sheet ref.mp4` makes a contact sheet of a video, one frame a second) and write what it teaches: palette (hex), type, pacing (seconds between changes), motion (snap, glide, overshoot, cut, hold). Copy nothing of its subjects, copy or logos.

3. **Scaffold outside the brain** (the scratchpad), never in `resources/`:

   ```bash
   bun scaffold ${SCRATCH}/{NN}-{name} /path/to/brand/fonts
   ```

   It copies the template and the fonts (into `public/fonts/`) and installs the versions of Remotion and React its `package.json` pins, with Bun.

4. **Set the tokens** in `src/kit.tsx`: colors in `T`, one `FONTS` entry per font file. Then write the scene in `src/Scene.tsx`: `FPS`, `DURATION` and one named constant per beat at the top, then one `FORMATS` entry per format in the storyboard. The comments in `src/kit.tsx` say what each helper does, and the starter scene uses most of them. For a larger scene, start from a `resources/*-src/` folder saved for an earlier post.

   Each format is its own composition with its own layout, never a crop or a scale of another. A 1080x1920 story needs larger figures and labels (`fig`, `label`), fewer elements side by side, a stacked flow and labels moved out of the dots' new path: the starter's `Video` and `Story` layouts show the difference. `Square` isn't in the starter: add it with its own layout when a post needs it. Remove the formats the post doesn't use.

5. **Check stills before rendering.** Render one frame per beat plus the transition midpoint, then `Read` the contact sheet. Then render a strip every 2 frames around the fastest transition: labels and moving dots collide between beats, not on them. Fix the layout here: a still takes seconds, a full render a minute.

   ```bash
   bun stills ${SCRATCH}/{NN}-{name} 10 60 130 200
   bun stills ${SCRATCH}/{NN}-{name} 120 122 124 126 128 130
   COMP=Story bun stills ${SCRATCH}/{NN}-{name} 10 60 130 200   # every other format
   # each run → ${SCRATCH}/{NN}-{name}/out/stills.png (overwritten: `Read` it before the next run)
   ```

6. **Blind review** (required). Follow **Blind review** in `tools/review-and-handoff.md`, with the beat contact sheet of each format from step 5 (a copy of `out/stills.png` for each).

7. **Render and check the encoded output**:

   ```bash
   bun render ${SCRATCH}/{NN}-{name} {NN}-{name}
   COMP=Story bun render ${SCRATCH}/{NN}-{name} {NN}-{name}-story   # other formats: -{format} suffix
   ```

   It writes `out/{NN}-{name}.mp4` (h264, crf 18) and `out/{NN}-{name}.gif` (every 2nd frame), prints their sizes and the luma of the first and last GIF frame, reports loudness when the scene has sound, and builds `out/gif-sheet.png` from 6 encoded frames. `Read` the sheet after each format's render: a GIF palette can band gradients and drop faint dots that looked fine in the stills.

8. **Save into the content folder**:

   ```bash
   bun save "${SCRATCH}/{NN}-{name}" "${CONTENT_FOLDER}/resources" "{NN}-{name}"
   ```

   It copies the MP4 and GIF of every format rendered under that name, plus `resources/{NN}-{name}-src/` (source, `package.json`, audio files if any, a re-render README). Never `node_modules` or fonts.

9. **Write alt text** in the draft next to the visual line: what each beat shows, in order.

10. **Hand off with what still needs a human**: follow **Handoff** in `tools/review-and-handoff.md`.

## Quality checks

The stills pass every item before the full render. After it, only what encoding can break is left to confirm: gradients, faint dots and thin shapes on each format's GIF sheet, and the black first and last frame in the luma `render` prints. If an item fails at either point: edit, re-run the stills, then render again.

- **One idea.** A viewer with sound off and no caption gets it in one loop: the blind reviewer's sentence matches `Says:`.
- **Storyboard.** Every beat has an entry state, an exit state and a reason. Every number, screen and logo matches a `Sources:` line.
- **Text.** The headline (`Words`) states the idea and labels name the parts. Nothing else on screen is text.
- **The before state** reads as a problem on its own (a blocked flow, a missing piece), shown in the picture (a wall, a gap) and not only in a label.
- **Frames.** Everything derives from `useCurrentFrame()`. No `Math.random()`, CSS transitions or `setTimeout`: they render differently per frame or per worker.
- **Motion.** Entrances are staggered (`appear(frame, start + i * 5)`), never everything at once. Figures travel between beats (`travel` + `lerpP`) instead of cutting, so the viewer can follow what moved. Each beat holds still for at least 2 s after its last entrance, so it can be read. Loops (`Bubbles`) stop before the fade-out begins.
- **Loop.** The video fades in from black and out to black (`master`): a GIF autoplays on loop and a hard cut shows as a glitch. `render` warns when the first or last GIF frame is not black.
- **Sizes.** Headline at least 40px, sub-headline 24px, labels 12px at 1200 wide. A 1080x1920 story needs about 80px, 40px and 30px: set them in its `FORMATS` layout, don't scale the wide one.
- **Clear paths.** Labels sit clear of moving dots along their whole path, not only in the still you checked.
- **One accent color**, used for the thing the post is about.
- **Figures** are solid filled shapes (`fill={T.surface}` plus a stroke): outline icons disappear in GIF compression. No emoji, and no logos of third parties unless the brand guide allows them.

## Formats and limits

| Channel | File | Canvas | `FORMATS` id | Notes |
| --- | --- | --- | --- | --- |
| X | GIF | 1200x675 | `Video` | Autoplays and loops. Keep under 15 MB. Always silent. |
| LinkedIn | MP4 | 1200x675 or 1080x1080 | `Video` / `Square` | Plays inline, muted until tapped. Upload as video, not document. |
| Story/Reel | MP4 | 1080x1920 | `Story` | Keep text inside the middle 1080x1420, 60px+ from the sides. |
| Blog | MP4 | 1200x675 | `Video` | `<video autoplay muted loop playsinline>`, GIF as fallback. |

24 fps is enough for diagram motion and halves the GIF size against 30. If a GIF goes over the limit: shorten the video, re-render with `GIF_NTH=3 bun render ...` (every 3rd frame), or shrink the dot-grid and glow areas, which are the most expensive to encode.
