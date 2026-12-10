# AI image prompting

You write a prompt an AI image generator can follow without guessing, and save it as `{name}-prompt.md` in the output folder (**Output location** in SKILL.md).

## 1. Gather the requirements

Ask what the request leaves open:

- **Subject:** what the image depicts.
- **Purpose and size:** a use case from **Canvas sizes** in SKILL.md, or other dimensions.
- **Restrictions:** anything to avoid beyond the defaults in step 2. The visual identity's restrictions come first.

Colors, style, mood and rendering (illustrated or photorealistic, 2D flat or 3D depth) come from the visual identity, which wins over every default here. With none, they are the user's to choose: ask, unless the user is defining one now.

The values in this guide ("isometric", a hex code) show the structure, never a default style.

**Stop and wait** for the answers.

## 2. Compose the prompt

Write the prompt in these labeled sections, in this order. Leave out a section only when the image doesn't need it; `RESTRICTIONS:` is always there.

```
STYLE: {aesthetic based on user's style + mood}

PERSPECTIVE: {viewing angle - isometric, front, dramatic, etc.}

COMPOSITION: {layout - centered, rule of thirds, canvas fill percentage}

CANVAS: {width}x{height} pixels, {aspect ratio}.

BACKGROUND: {solid color, gradient, or scene description}

LIGHTING: {direction and quality}

COLORS: {palette with hex codes}

RENDERING: {vector-like, painterly, flat, 3D depth, etc.}

RESTRICTIONS: {what NOT to include}

SUBJECT: {main concept/scene}

ELEMENTS: {specific objects with colors and positions}
```

- Colors are hex codes with a name ("Primary #0077B6 (ocean blue)"), and each element names its palette color.
- Composition says how much of the canvas the subject fills (60%, 75%), where it sits, and leaves room for any planned text overlay.
- Restrictions: the visual identity's, the defaults wherever it is silent (no text, words, letters or numbers; no logos or brand names; no human faces unless the user wants them), and the user's.
- Fewer elements for a thumbnail, more detail for a hero.
