# Sound

Sound for a video built with the Remotion template of `tools/video-generation.md`. Off by default: X plays the GIF, which has no sound, and LinkedIn and the blog autoplay muted. Every video must work muted, so sound only adds to it. Add it only when the user asks or supplies a track, typically for a blog or LinkedIn video people will unmute.

1. **Get the files** into the scratch project's `public/audio/` (create it): a track the user supplies or licenses, or short cues you synthesize. Never download music without a license. A soft tick:

   ```bash
   ffmpeg -f lavfi -i "sine=frequency=1400:duration=0.04" -af "afade=t=out:st=0.01:d=0.03,volume=14dB" ${SCRATCH}/{NN}-{name}/public/audio/tick.wav
   ```

2. **Put them on the picture's timeline** in `src/Scene.tsx`: `TRACK` for a music bed, `CUES` for one-off sounds. Each cue's `at` is a beat constant (`{ at: BLOCK_START, file: 'tick.wav' }`), never a raw number, so retiming a beat moves its sound with it. The track fades in and out with `master`.
3. **With music, cut to its beat.** Ask for the BPM. One beat lasts `FPS * 60 / BPM` frames (24 fps at 120 BPM = 12 frames), so set the beat constants on multiples of it.
4. **Check the numbers `render` prints.** For a music bed, aim for -16 to -14 LUFS integrated. Cue-only audio reads low on LUFS, so check that its peak sits between -10 and -1 dB (above -1 clips on phone speakers).
5. **Say in the handoff that nobody has listened to it yet.** Ask the user to listen once with their eyes closed: if it has no shape without the picture, the sound isn't finished.
