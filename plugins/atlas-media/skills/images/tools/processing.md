# Image processing

`{SKILL_DIR}` in this file is the `images` skill's folder: the parent of this file's `tools/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

Four command-line tools crop, cut out, enhance and compress images. Run them from the assets folder, after a `bun install` there the first time:

```bash
cd {SKILL_DIR}/tools/processing-assets
```

The examples use short file names. In a real run, every input file, input folder and output path (`-o`, or the second file of `remove-bg`) is an absolute path in double quotes, resolved before the `cd` against the folder the session started in: after the `cd`, a relative path points inside this assets folder.

Each tool takes one image or a folder of them, and writes next to the input unless you name the output (single file only). A folder run skips the files named like that tool's own outputs.

## Crop

```bash
bun crop photo.png -r 16:9             # centered, as large as fits (--ratio)
bun crop photo.png --vertical 10       # 10% off the top and 10% off the bottom
bun crop photo.png --horizontal 5      # 5% off the left and 5% off the right
bun crop photo.png --top 15            # one edge only: --top, --bottom, --left, --right
bun crop photo.png -r 16:9 --top 5     # the ratio first, then the edges
bun crop photo.png -r 16:9 -o hero.png # custom output
bun crop ./images -r 4:3               # a folder
```

Writes `{name}-{ratio}.{ext}` with the ratio as `16x9` (`photo-16x9.png`), or `{name}-cropped.{ext}` without a ratio.

## Remove background

```bash
bun remove-bg photo.png                  # AI cutout, a PNG with transparency
bun remove-bg photo.png transparent.png  # custom output
bun remove-bg ./portraits                # a folder
```

Writes `{name}_nobg.png`. The first run downloads a model of about 30MB.

## Polish

```bash
bun polish photo.png --auto                      # normalize contrast and sharpen lightly
bun polish photo.png --brightness 1.1            # also --contrast, --saturation (-b, -c, -s)
bun polish photo.png --sharpen 1.5               # sigma
bun polish photo.png -b 1.1 -c 1.15 --sharpen 1  # combined
bun polish ./images --auto                       # a folder
```

Brightness, contrast and saturation are multipliers: 1.0 changes nothing, and the tool accepts 0.5 to 2.0 (saturation from 0, `--sharpen` from 0.5 to 5). Start small (1.05 to 1.15); `--auto` is safe for most photos. Writes `{name}-polished.{ext}`.

## Optimize

```bash
bun optimize photo.png                 # WebP at quality 80
bun optimize photo.png -q 60           # lower quality, smaller file
bun optimize photo.png --lossless      # lossless WebP
bun optimize photo.png --keep-format   # compress without changing the format
bun optimize ./images                  # a folder
```

Writes `{name}-{ext}-optimized.webp`, with the source extension as written (`hero.png` → `hero-png-optimized.webp`, `hero.webp` → `hero-webp-optimized.webp`, `hero.PNG` → `hero-PNG-optimized.webp`), or `{name}-optimized.{ext}` with `--keep-format`. A folder run skips every file whose name contains `-optimized` in any case, and a rerun overwrites its own earlier outputs. A file named like an output counts as one: a folder run skips it, and the run that writes that name overwrites it. Rename it if it is a source.

A `hero.webp` next to `hero.png` with no `-optimized` in its name, as older versions of this tool wrote, is an input like any other: a folder run optimizes it again. Delete it first if it was an export.

## Order

Remove the background → crop → polish → optimize, each step on the file the one before wrote. An image that goes on the web ends with optimize. `Read` the final image before you hand it over.

```bash
bun remove-bg portrait.jpg                    # portrait_nobg.png
bun crop portrait_nobg.png -r 1:1             # portrait_nobg-1x1.png
bun polish portrait_nobg-1x1.png --auto       # portrait_nobg-1x1-polished.png
bun optimize portrait_nobg-1x1-polished.png   # portrait_nobg-1x1-polished-png-optimized.webp
```

A blog hero from a photo: `bun crop photo.jpg -r 2:1`, `bun polish photo-2x1.jpg -b 1.05 -c 1.1 --sharpen 0.8`, `bun optimize photo-2x1-polished.jpg -q 85`.
