# Loop

`{SKILL_DIR}` in this file is the `video` skill's folder, the parent of this `tools/` folder.

One idea in 8 to 15 seconds (a before/after, data moving through a system, a headline that builds word by word), written in React with [Remotion](https://www.remotion.dev) and checked as stills before the full render. A film that tells a story is `tools/launch-film.md`.

Run every command from `{SKILL_DIR}/tools/video-generation-assets`, with no `bun install`: `scaffold` installs Remotion in the build folder.

## Workflow

1. **Visual identity and fonts**, as **Visual identity** in SKILL.md says. They replace the template's dark defaults.

2. **Write the storyboard** as `resources/{NN}-{name}-storyboard.md`. Get the user's OK on it before animating if the post depends on the beats.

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
   - **States, not effects.** "B's data stopped at a wall" is a state; "zoom, then morph" is not.
   - **No invented facts.** Every number, product screen, query and logo traces to a line in `Sources:` (the post draft, a benchmark note, a real screenshot). If one is missing, stop and ask; never draw a plausible stand-in.
   - **Reference.** When the user gives a video, GIF or frame to match, look at it (`bun sheet ref.mp4` makes a contact sheet, one frame a second) and write what it teaches: palette (hex), type, pacing, motion. Copy nothing of its subjects, copy or logos.

3. **Scaffold** in the scratchpad, outside the brain and never in `resources/`. It copies the template and the fonts and installs the pinned Remotion and React:

   ```bash
   bun scaffold ${SCRATCH}/{NN}-{name} /path/to/brand/fonts
   ```

4. **Build.** Set the tokens in `src/kit.tsx` (colors in `T`, one `FONTS` entry per font file); its comments say what each helper does. Write the scene in `src/Scene.tsx`: `FPS`, `DURATION` and one named constant per beat at the top, then one `FORMATS` entry per format in the storyboard. For a larger scene, start from a `resources/*-src/` folder saved for an earlier post.

   Each format gets its own layout, never a crop or a scale of another: a story needs larger figures and labels, fewer elements side by side and a stacked flow (compare the starter's `Video` and `Story`). Add `Square` when a post needs it; remove the formats it doesn't use.

5. **Check stills before rendering.** Render one frame per beat plus the transition midpoint and `Read` the sheet. Then a strip every 2 frames around the fastest transition: labels and moving dots collide between beats, not on them. Fix the layout here, where a still takes seconds.

   ```bash
   bun stills ${SCRATCH}/{NN}-{name} 10 60 130 200
   bun stills ${SCRATCH}/{NN}-{name} 120 122 124 126 128 130
   COMP=Story bun stills ${SCRATCH}/{NN}-{name} 10 60 130 200   # every other format
   # each run → ${SCRATCH}/{NN}-{name}/out/stills.png, overwritten by the next: `Read` it, and copy each format's beat sheet for the blind review
   ```

6. **Blind review** (SKILL.md), with a copy of each format's beat sheet from step 5.

7. **Render**:

   ```bash
   bun render ${SCRATCH}/{NN}-{name} {NN}-{name}
   COMP=Story bun render ${SCRATCH}/{NN}-{name} {NN}-{name}-story   # other formats: -{format} suffix
   ```

   It writes `out/{NN}-{name}.mp4` and `.gif`, prints their sizes, the luma of the first and last GIF frame and, with sound, the loudness, and builds `out/gif-sheet.png` from 6 encoded frames. `Read` the sheet right after each format's render, since the next one overwrites it: the GIF palette can band gradients and drop faint dots and thin shapes. A failure there goes back through the stills and a new render.

8. **Save**:

   ```bash
   bun save "${SCRATCH}/{NN}-{name}" "${CONTENT_FOLDER}/resources" "{NN}-{name}"
   ```

   It copies every format's MP4 and GIF and `{NN}-{name}-src/` (source, `package.json`, audio, a re-render README), never `node_modules` or fonts.

9. **Alt text** in the draft next to the visual line: what each beat shows, in order.

10. **Handoff** (SKILL.md).

## Quality checks

The stills pass all of these before the full render, and each format's GIF sheet passes them again after it. The blind reviewer's sentence matches `Says:`.

- **Text.** The headline (`Words`) states the idea and labels name the parts; nothing else is text. Headline at least 40px, sub-headline 24px, labels 12px at 1200 wide; a 1080x1920 story about 80px, 40px and 30px. Labels stay clear of the moving dots along their whole path.
- **The before state** reads as a problem in the picture (a wall, a gap), not only in a label.
- **Motion.** Everything derives from `useCurrentFrame()`: no `Math.random()`, CSS transitions or `setTimeout`, which render differently per frame or worker. Entrances are staggered (`appear(frame, start + i * 5)`). Figures travel between beats (`travel` + `lerpP`) instead of cutting. Each beat holds still at least 2 s after its last entrance. `Bubbles` stop before the fade-out.
- **Loop.** It fades in from black and out to black (`master`), as the luma `render` prints confirms: a GIF autoplays on loop, and a hard cut shows as a glitch.
- **Look.** One accent color, for the thing the post is about. Solid filled figures (`fill={T.surface}` plus a stroke), since outline icons vanish in GIF compression. No emoji, and no third-party logos unless the brand guide allows them.

## Formats and limits

| Channel | File | Canvas | `FORMATS` id | Notes |
| --- | --- | --- | --- | --- |
| X | GIF | 1200x675 | `Video` | Autoplays and loops. Keep under 15 MB. Always silent. |
| LinkedIn | MP4 | 1200x675 or 1080x1080 | `Video` / `Square` | Plays inline, muted until tapped. Upload as video, not document. |
| Story/Reel | MP4 | 1080x1920 | `Story` | Keep text inside the middle 1080x1420, 60px+ from the sides. |
| Blog | MP4 | 1200x675 | `Video` | `<video autoplay muted loop playsinline>`, GIF as fallback. |

24 fps is enough and makes a smaller GIF than 30. A GIF over the limit: shorten the video, render with `GIF_NTH=3 bun render ...` (every 3rd frame), or shrink the dot grid and glow, the most expensive areas to encode.

## Sound

Off by default: every video works muted, and sound only adds to it. Add it only when the user asks or supplies a track.

1. **Files** go in the build folder's `public/audio/` (create it): a track the user supplies or licenses, or cues you synthesize. Never download music without a license. A soft tick:

   ```bash
   mkdir -p "${SCRATCH}/{NN}-{name}/public/audio" &&
   ffmpeg -f lavfi -i "sine=frequency=1400:duration=0.04" -af "afade=t=out:st=0.01:d=0.03,volume=14dB" "${SCRATCH}/{NN}-{name}/public/audio/tick.wav"
   ```

2. **Timeline.** In `src/Scene.tsx`, `TRACK` is the music bed and `CUES` the one-off sounds, each at a beat constant (`{ at: BLOCK_START, file: 'tick.wav' }`), never a raw number. With music, ask for the BPM and put the beat constants on multiples of `FPS * 60 / BPM` frames.
3. **Levels** from what `render` prints: a music bed at -16 to -14 LUFS integrated; cue-only audio with its peak between -10 and -1 dB.
4. **Handoff:** nobody has listened to it yet. Ask the user to listen once with their eyes closed: if it has no shape without the picture, it isn't finished.
