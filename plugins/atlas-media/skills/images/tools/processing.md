# Image processing

`{SKILL_DIR}` in this file is the `images` skill's folder, the parent of this `tools/` folder.

Four tools crop, cut out, enhance and compress images. Each takes one image or a folder, writes next to the input unless you name the output (single file only), and prints all its options when run with no arguments. Run them from the assets folder, after a `bun install` there the first time:

```bash
cd {SKILL_DIR}/tools/processing-assets
```

The examples use short names. In a real run, every input and output path is absolute and in double quotes, resolved against the folder the session started in before the `cd`: after it, a relative path points inside the skill.

## The tools

```bash
bun crop photo.png -r 16:9              # centered, as large as fits → photo-16x9.png
bun crop photo.png --vertical 10        # 10% off the top and 10% off the bottom → photo-cropped.png
bun crop photo.png --left 10            # one edge only: --top, --bottom, --left, --right; --horizontal for both sides
bun crop photo.png -r 16:9 --top 5 -o hero.png   # the ratio first, then the edges, to a named output
bun remove-bg photo.png                 # AI cutout with transparency → photo_nobg.png
bun polish photo.png --auto             # normalize contrast, sharpen lightly → photo-polished.png
bun polish photo.png -b 1.1 -c 1.15 --sharpen 1   # also -s for saturation
bun optimize photo.png                  # WebP at quality 80 → photo-png-optimized.webp
bun optimize photo.png -q 60            # lower quality, smaller file; also --lossless
bun optimize photo.png --keep-format    # same format → photo-optimized.png
```

- **remove-bg** downloads a model of about 30MB on its first run. Its second argument is the output file.
- **polish:** brightness, contrast and saturation are multipliers where 1.0 changes nothing; start at 1.05 to 1.15 and stay at or under 2.0. `--auto` is safe for most photos.
- **optimize** keeps the source extension as written in the name (`hero.webp` → `hero-webp-optimized.webp`, `hero.PNG` → `hero-PNG-optimized.webp`). A folder run skips every name that contains `-optimized` in any case, and a rerun overwrites its own earlier outputs, so a source named like an output gets skipped or overwritten: rename it. A `hero.webp` with no `-optimized`, as older versions wrote, is an input and gets optimized again: delete it first if it was an export.

## Order

Remove the background → crop → polish → optimize, each step on the file the one before wrote. An image for the web ends with optimize. `Read` the final image before you hand it over.

```bash
bun remove-bg portrait.jpg                    # portrait_nobg.png
bun crop portrait_nobg.png -r 1:1             # portrait_nobg-1x1.png
bun polish portrait_nobg-1x1.png --auto       # portrait_nobg-1x1-polished.png
bun optimize portrait_nobg-1x1-polished.png   # portrait_nobg-1x1-polished-png-optimized.webp
```
