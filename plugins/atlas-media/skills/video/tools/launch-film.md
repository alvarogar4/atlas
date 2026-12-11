# Launch film

`{SKILL_DIR}` in this file is the `video` skill's folder, the parent of this `tools/` folder.

A 20 to 60 second film for a launch, a release or a promo, that makes someone want the product. It tells a story, one viewer doing one real task, not a list of features with a logo on it: every step below guards against good motion around no story. One idea in 8 to 15 seconds is a loop: `tools/video-generation.md`.

## Engine

- **HyperFrames**, preferred when installed (`bunx skills add heygen-com/hyperframes`): its `hyperframes` skill does the motion, the render and a measured review. Steps 1 to 4, 7 and 8 stay yours. Its review covers the dead stretches, first frame, read time and phone sheet of step 6; the `BANNED` and **Words alone** checks and the blind review stay yours, on sheets made from its MP4. Hand it the picked storyboard and the brand tokens, and tell it the story is decided so it skips its own storyline step. Paid items (voices, avatars, catalog music) only with the user's OK.
- **Remotion**, the fallback: the loop template with a `Film` entry in `FORMATS` (1920x1080) and `FPS = 30`, rendered as MP4 only with `GIF=0 COMP=Film bun render ...`, and grounds taken from the brand in place of the kit's `Backdrop`.

Run the helper commands from `{SKILL_DIR}/tools/video-generation-assets`.

## Workflow

1. **Sources and brand.** Collect the visual identity and the real material: the product's screens (screenshots or a recording, named per beat), the logo and fonts, the copy the user approved. Whatever claims to be the product is the product: a missing screen gets a labeled placeholder ("Screenshot: Settings → Members") and a request to the user, never a plausible dashboard.

2. **Reference.** When the user sends a reference film or picks one from a gallery of launch videos, download it to the scratchpad, run `bun sheet ${SCRATCH}/ref.mp4` (→ `ref-sheet-480.png`, one frame a second, plus frozen stretches), `Read` the sheet and write its beat map: time, act, what is on screen, how it moves on. Then the adherence lines, so the user can say how much to borrow:

   ```markdown
   Reference: {url}

   | Dimension   | Adherence           | Note                                   |
   | ----------- | ------------------- | -------------------------------------- |
   | Structure   | follow / adapt / no | e.g. problem → betrayal → reveal → ... |
   | Pacing      | follow / adapt / no | seconds per beat, holds                |
   | Transitions | follow / adapt / no | which kinds, what causes them          |
   | Look        | no                  | always the brand's                     |
   | Copy        | no                  | never; nor subjects or logos           |

   ```

   No reference: say so in the storyboard.

3. **Three storylines, in words**, three different films, not three titles for one. Each gives its device and, in two sentences, what the viewer sees and feels; the first 2 s exactly; its beats (`hook → … → end card`) and its sound, one line each.

   | Device | What the viewer sees |
   | --- | --- |
   | Before and after | the old way failing as a scene (the 45-step guide, the error), then the new way |
   | The result first | the finished output plays, then the camera pulls back to show where it came from |
   | A moment in someone's day | a person, a time, the message that creates the need ("the migration runs tonight") |
   | One object across tools | the thing being made travels from another tool into the product, which keeps working on it |
   | A number lands | one real number, earned by a scene, then made physical |
   | Type carries it | large kinetic type that cuts on the music, the product appearing in between |

   Make one of them the bold one. With a reference at "Structure: follow", one follows it and the other two don't. Save all three as `resources/{NN}-{name}-storylines.md`, recommend one with the reason in a clause. **Stop and wait** for the user's pick.

4. **Storyboard.** Write `resources/{NN}-{name}-storyboard.md` for the picked storyline and get the user's OK before building:

   ```markdown
   Says: {the one thing a viewer remembers, in their words, not the slogan}
   Spine: {one viewer} does {one real task}; {one piece of data} travels from hook to payoff
   Formats: Film (1920x1080, 30 fps) [, Square, Story]
   Engine: HyperFrames | Remotion
   Sound: {music bed source and license, or silent and why}

   | Time   | Beat    | Caption (≤ 6 words)        | On screen                     | Exit state → next beat     |
   | ------ | ------- | -------------------------- | ----------------------------- | -------------------------- |
   | 0-4s   | Hook    | AI assistants promised ... | prompt box, assistants' icons | icons fade, line resolves  |

   BANNED: {defaults below, plus anything this film must not become}
   Sources: {every screen, number, logo and quote → where it comes from}
   Reference: {adherence table from step 2, or "none"}
   ```

   The shape of a launch of about 35 s. Scale it to the story, never pad it:

   | Beat | Share | Job |
   | --- | --- | --- |
   | Hook | ~8% | the need, or the feature already working on something recognizable |
   | Tension | ~12% | the old way failing on screen |
   | Reveal | ~8% | the product named, 20-30% in ("Introducing" is fine after the pain) |
   | Proof | ~40% | the real task in the real UI as 3-6 verbs, one beat each |
   | Payoff | ~20% | the result arrives, at normal speed: the biggest moment, once |
   | Claim | ~8% | the one thing, in one line |
   | End card | ~8% | the mark lands, then the call to action holds 2-3 s |

   - **The spine:** the same person or data runs through the hook, the proof and the payoff. A feature buyers care about (privacy, permissions, cost) gets a proof beat that shows it working, not a card that claims it.
   - **Captions narrate**, so the film works on mute: one line at a time, at most 6 words, built word by word with one accent word, held 0.5 s plus 0.3 s a word (the last line at least 2 s).
   - **Grounds carry the plot:** a new ground, within the brand's palette, when the story turns, entered through something already on screen (the clicked icon opens into the next scene).
   - **Product on screen:** only the part the beat uses, rebuilt at 1.6 to 2× its real size, text at least 26 px at 1080p.
   - **The first frame is the thumbnail** on X and LinkedIn, so it shows the hook.
   - **Copy.** If the `atlas-writing:humanizer` skill is available, load it, write under its rules, run its **Lint for a caller** on the saved storyboard (absolute path), and fix every blocking hit in `Says:` and the captions before you ask for the OK; hits in other fields stay. Either way, the copy names what the film shows: no "unlock", "seamless" or "supercharge", which promise instead of showing, and "in seconds" only when measured.

5. **Build.** Hand off to HyperFrames, or build in Remotion with stills per beat as in the loop's step 5. Something new every 2 to 4 s (a demo may hold one framing for 7 to 10 s while the UI acts); a landed title holds still until it leaves, and exits take about half as long as entrances; titles enter in varied ways (word by word, blur in, gray to ink); 3 to 5 kinds of transition, each caused by something on screen (a click, a zoom through a button, a color flood).

6. **Review, measured then blind.** After the first full render:

   ```bash
   bun sheet ${SCRATCH}/{NN}-{name}/out/{NN}-{name}.mp4        # → {NN}-{name}-sheet-480.png, frozen stretches, first frame
   bun sheet ${SCRATCH}/{NN}-{name}/out/{NN}-{name}.mp4 360    # → {NN}-{name}-sheet-360.png, phone width: every caption still readable?
   ```

   | Check | Passes when |
   | --- | --- |
   | Dead stretches | `frozen 3 s+` is empty, or each stretch is a deliberate hold named in the storyboard |
   | First frame | no black warning, and frame 0 shows the hook |
   | Read time | every caption holds its read time from step 4 (check against the beat table) |
   | Phone sheet | every caption reads at 360 px wide |
   | Words alone | the captions, read in order as plain text, make the pitch to a stranger |
   | `BANNED` | no default from the list below appears; any new one found goes into `BANNED:` |

   Then the **Blind review** (SKILL.md) with both sheets, adding to the prompt: "Say which beat is the weakest and whether you would watch to the end."

7. **Save.** Remotion: `bun save`, as for loops. HyperFrames: the MP4 into `resources/`, the project without `node_modules` and `renders/` into `resources/{NN}-{name}-src/`.

8. **Handoff** (SKILL.md), plus the placeholders still waiting for a real screen.

## Banned by default

Generated films fall into these when nothing else is decided. Each is banned unless the visual identity or the reference uses it, and then only as they do:

- a small window or code panel floating in an empty canvas (the hero fills at least 40% of the frame);
- glow, orbs, particles or a dot grid as decoration;
- the logo as the opener, or docked in a corner during the film;
- a grid of feature cards, three cards in a row, a title over a dimmed screenshot;
- every element fading and sliding up; text moving while it is read;
- typing into a prompt box as the opener with nothing else on screen (a few seconds in, as a story step, it's fine);
- an invented screen, button or number.
