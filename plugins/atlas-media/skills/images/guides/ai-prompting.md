# AI image prompting

Compose a prompt for an AI image generator: a conceptual illustration, a hero image, a mood visual. Save it as `{name}-prompt.md` in the output folder (**Output location** in SKILL.md).

### 1. Gather the requirements

When the project has a visual identity, it is the source of truth for colors, style, mood and rendering, and it wins over every default below. **Visual identity** in SKILL.md says what to do when there is none.

Every prompt needs these three from the user. Ask for the ones the request does not settle:

- **Subject**: what the image depicts, the concept or the scene.
- **Purpose and size**: blog header (1200x600), social card (1200x630), square post (1080x1080), hero background (1920x1080), thumbnail or card (400x300), or other dimensions.
- **Restrictions**: anything to avoid. Default: no text, no logos, no human faces. The visual identity's own restrictions come first.

These four come from the visual identity. Only when none is defined and the user is not defining one now, ask for them before composing:

- **Colors**: which dominate, primary and secondary.
- **Style**: clean and minimal, dramatic and bold, futuristic, classic and elegant, playful, organic.
- **Mood**: professional, warm, energetic, calm, bold, sophisticated.
- **Rendering**: illustrated or photorealistic, 2D flat or 3D depth.

The values in this guide ("isometric", "3D depth", a hex code) show the prompt's structure. Never use one as a default style.

### 2. Compose the prompt

Include the sections the image needs:

```
STYLE: {aesthetic based on user's style + mood}

PERSPECTIVE: {viewing angle - isometric, front, dramatic, etc.}

COMPOSITION: {layout - centered, rule of thirds, canvas fill percentage}

CANVAS: {width}x{height} pixels, {aspect ratio}.

BACKGROUND: {solid color, gradient, or scene description}

LIGHTING: {direction and quality}

COLORS: {palette with hex codes}

RENDERING: {vector-like, painterly, flat, 3D depth, etc.}

RESTRICTIONS: {what to leave out}

SUBJECT: {main concept/scene}

ELEMENTS: {specific objects with colors and positions}
```

- **Colors are hex codes with a name:** "Primary #0077B6 (ocean blue)", not "blue tones". Each element names its palette color: "Central icon in Primary (#0077B6)".
- **Composition is explicit:** how much of the canvas the subject fills (60%, 75%), where it sits (centered, off-center), and room for a text overlay when one is planned.
- **Restrictions are always there:** the defaults (no text, words, letters or numbers; no logos or brand names; no human faces unless the user wants them) plus the visual identity's and the user's.
- **Complexity matches size:** fewer, simpler elements for a thumbnail, more detail for a hero.
- **Elements carry the concept:** growth as stairs, upward arrows or plants; connection as linked nodes, puzzle pieces or bridges; speed as motion lines and blur trails; security as shields and locks; data as charts, grids and flowing streams; creativity as lightbulbs, scattered shapes or color splashes; success as checkmarks, stars and peaks; communication as speech bubbles, envelopes or signals.
