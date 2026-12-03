# Image processing

`{SKILL_DIR}` in this file is the `images` skill's folder: the parent of this file's `tools/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

Process and enhance images for marketing content using CLI tools.

**Use this for**: Cropping photos, removing backgrounds, enhancing brightness/contrast, sharpening, and optimizing file size.

## Setup (First time only)

```bash
cd {SKILL_DIR}/tools/processing-assets
bun install
```

## Available tools

Run all commands from the assets directory:

```bash
cd {SKILL_DIR}/tools/processing-assets
```

The examples below use short file names. In a real run, every input file, input folder and output path (`-o`, or the second file of `remove-bg`) is an absolute path in double quotes, resolved before the `cd` against the folder the session started in: after the `cd`, a relative path points inside this assets folder.

### 1. Crop (`bun crop`)
Crop images by aspect ratio or edge percentages.

```bash
# Aspect ratio (centered, largest possible)
bun crop photo.png --ratio 16:9
bun crop photo.png -r 1:1              # Square

# Edge cropping (percentage from each side)
bun crop photo.png --vertical 10       # 10% from top AND bottom
bun crop photo.png --horizontal 5      # 5% from left AND right
bun crop photo.png --top 15            # 15% from top only
bun crop photo.png --bottom 10         # 10% from bottom only

# Combined
bun crop photo.png -r 16:9 --top 5     # Ratio + edge trim

# Batch processing
bun crop ./images --ratio 4:3

# Custom output
bun crop photo.png -r 16:9 -o hero.png
```

**Output naming**: `{name}-{ratio}.{ext}` or `{name}-cropped.{ext}`

### 2. Remove background (`bun remove-bg`)
AI-powered background removal. Outputs PNG with transparency.

```bash
# Single file
bun remove-bg photo.png
bun remove-bg photo.png transparent.png  # Custom output

# Batch processing
bun remove-bg ./portraits
```

**Note**: First run downloads ~30MB AI model.

**Output naming**: `{name}_nobg.png`

### 3. Polish (`bun polish`)
Enhance brightness, contrast, saturation, and sharpness.

```bash
# Individual adjustments (1.0 = no change)
bun polish photo.png --brightness 1.1    # 10% brighter
bun polish photo.png --contrast 1.2      # 20% more contrast
bun polish photo.png --saturation 1.3    # 30% more vibrant
bun polish photo.png --sharpen 1.5       # Sharpen (sigma 1.5)

# Auto-enhance (normalize + light sharpen)
bun polish photo.png --auto

# Combine adjustments
bun polish photo.png -b 1.1 -c 1.15 --sharpen 1

# Batch processing
bun polish ./images --auto
```

**Multiplier reference**: 0.5 = 50%, 1.0 = no change, 1.5 = 150%, 2.0 = maximum recommended

**Output naming**: `{name}-polished.{ext}`

### 4. Optimize (`bun optimize`)
Compress and convert images for web.

```bash
# Convert to WebP (default, best compression)
bun optimize photo.png
bun optimize photo.png -q 60             # Lower quality, smaller

# Lossless WebP
bun optimize photo.png --lossless

# Keep original format
bun optimize photo.png --keep-format

# Batch processing
bun optimize ./images
```

**Output naming**: `{name}-{ext}-optimized.webp`, with the source extension as written (`hero.png` → `hero-png-optimized.webp`, `hero.webp` → `hero-webp-optimized.webp`, `hero.PNG` → `hero-PNG-optimized.webp`), or `{name}-optimized.{ext}` with `--keep-format`. A folder run skips every file whose name contains `-optimized` in any case, and a rerun overwrites its own earlier outputs. A file named like an output counts as one: a folder run skips it, and the run that writes that name overwrites it. Rename it if it is a source.

**Outputs from the older version** (`hero.webp` next to `hero.png`, no `-optimized`) are inputs now and get optimized again. Delete them first if they were exports.

## Common workflows

### Prepare portrait for website

```bash
cd {SKILL_DIR}/tools/processing-assets

bun remove-bg portrait.jpg
bun crop portrait_nobg.png -r 1:1
bun polish portrait_nobg-1x1.png --auto
bun optimize portrait_nobg-1x1-polished.png
```

### Prepare blog hero image

```bash
bun crop photo.jpg -r 2:1
bun polish photo-2x1.jpg -b 1.05 -c 1.1 --sharpen 0.8
bun optimize photo-2x1-polished.jpg -q 85
```

## Tips

1. **Order matters**: Remove BG → Crop → Polish → Optimize
2. **Check results visually**: Use Read tool to view output images
3. **Be subtle with polish**: Start with small adjustments (1.05-1.15)
4. **Auto is safe**: `--auto` gives good results for most photos
5. **WebP for web**: Always optimize final images for smaller file sizes
