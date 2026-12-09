# Visual identity

Defines how the project looks, with the user, and saves it to `{PROJECT_PATH}/marketing/visual-identity.md` from `templates/visual-identity.md`. The `atlas-media` skills read it for every image, diagram and video.

1. **Check first.** If `visual-identity.md` exists, ask whether to overwrite it. **Stop and wait.**
2. **Ask, one question at a time**, what the request has not answered:
   1. Primary brand color (hex or name)?
   2. Secondary brand color?
   3. Visual style? (modern, classic, playful, minimal, bold)
   4. Mood? (energetic, calm, professional, creative)
   5. For AI images, the perspective? (front-facing, bird's-eye, isometric, dramatic angle)
   6. For AI images, the rendering style? (flat vector, 3D with soft shadows, painterly, photorealistic)
   7. For AI images, any restrictions? (for example no human faces, no text overlays)
   8. For schema diagrams, the visual patterns? (for example rounded cards, sharp edges, glassmorphism)
   9. For schema diagrams, what should they convey? (for example technical precision, approachable simplicity, data flow)
   10. Any design references or inspirations?
3. **Save.** Derive the rest of the palette from the two brand colors: an accent (a high-contrast variant for interactive states), a surface (white or near-white), a muted color (a desaturated primary), a border (a light gray from the surface), and error, warning, info and success colors that match the palette. Fill the template and reply:

```
Visual identity defined: {PROJECT_PATH}/marketing/visual-identity.md

Primary: {hex}
Secondary: {hex}
Style: {aesthetic} | Mood: {mood}
```
