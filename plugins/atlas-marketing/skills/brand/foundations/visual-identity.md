# Foundation: Visual identity

A wizard that defines the project's visual style and color palette.

1. **Set up.** Run **Brain** and **Project** from SKILL.md. If `{PROJECT_PATH}/marketing/visual-identity.md` exists, ask before you overwrite it. Create `{PROJECT_PATH}/marketing/` if needed.
2. **Ask**, one question at a time, with a structured question tool such as AskUserQuestion if your harness has one:
   1. "What is your primary brand color?" (hex or name)
   2. "What is your secondary brand color?"
   3. "What visual style?" (modern, classic, playful, minimal, bold)
   4. "What mood/feeling?" (energetic, calm, professional, creative)
   5. "For AI-generated images: what perspective?" (front-facing, bird's-eye, isometric, dramatic angle)
   6. "For AI-generated images: what rendering style?" (flat vector, 3D with soft shadows, painterly, photorealistic)
   7. "For AI-generated images: any restrictions?" (e.g., no human faces, no text overlays)
   8. "For schema diagrams: what visual patterns?" (e.g., rounded cards, sharp edges, glassmorphism)
   9. "For schema diagrams: what should they convey?" (e.g., technical precision, approachable simplicity, data flow)
   10. "Any design references or inspirations?"
3. **Derive the extended palette** from the primary and secondary colors: accent (a high-contrast variant for interactive states), surface (a light neutral, `#FFFFFF` or near-white), muted (a desaturated variant of the primary for subtle elements), border (a light gray derived from the surface), and error, warning, info and success colors that match the palette's look.
4. **Save** `{PROJECT_PATH}/marketing/visual-identity.md` with the template below.
5. **Report:**

```
Visual identity defined: {PROJECT_PATH}/marketing/visual-identity.md

Primary: {hex}
Secondary: {hex}
Style: {aesthetic} | Mood: {mood}
```

## Template

```yaml
---
project: {project_name}
created: {ISO timestamp}
updated: {ISO timestamp}
type: visual-identity
---

# Visual Identity: {Project Name}

## Color Palette

### Primary Colors

| Name | Hex | Usage |
|------|-----|-------|
| Primary | {hex} | Main brand color, CTAs, headers |
| Secondary | {hex} | Supporting elements, accents |

### Extended Palette

| Name | Hex | Usage |
|------|-----|-------|
| Tertiary | {derived} | Highlights, decorative |
| Accent | {derived} | Interactive states |
| Surface | #FFFFFF | Backgrounds, cards |
| Muted | {derived} | Subtle elements |
| Border | {derived} | Dividers, outlines |

### Semantic Colors

| Name | Hex | Usage |
|------|-----|-------|
| Success | #10B981 | Positive states |
| Warning | #F59E0B | Caution states |
| Error | #EF4444 | Error states |
| Info | #3B82F6 | Informational |

## Visual Style

- **Aesthetic**: {style}
- **Mood**: {mood}
- **Rendering**: {rendering}

## AI Image Generation Guidelines

Defaults for AI-generated visuals (hero images, illustrations, conceptual art).

- **Perspective**: {perspective}
- **Rendering style**: {rendering style}
- **Composition**: {composition}
- **Lighting**: {lighting}
- **Restrictions**: {restrictions}

## AI Schema Diagram Guidelines

Defaults for schema diagrams (architecture, flows, comparisons).

- **Visual patterns**: {patterns, e.g., rounded cards, sharp edges, glassmorphism}
- **Conveys**: {what they should communicate, e.g., technical precision, approachable simplicity}
```
