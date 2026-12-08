# Foundation: Visual identity

Define the project's visual style and color palette with the user and save them as `{PROJECT_PATH}/marketing/visual-identity.md`.

- **Before you ask.** Run **Brain** and **Project** from SKILL.md. If `visual-identity.md` already exists, ask before you overwrite it.
- **Ask the user**, one question at a time, for:
  - the primary brand color (hex or name) and the secondary one;
  - the visual style (modern, classic, playful, minimal, bold) and the mood (energetic, calm, professional, creative);
  - for AI-generated images, the perspective (front-facing, bird's-eye, isometric, dramatic angle), the rendering style (flat vector, 3D with soft shadows, painterly, photorealistic) and any restrictions (such as no human faces or no text overlays);
  - for schema diagrams, the visual patterns (such as rounded cards, sharp edges, glassmorphism) and what they should convey (such as technical precision, approachable simplicity, data flow);
  - any design references or inspirations.
- **Derive the extended palette** from the primary and secondary colors: accent (a high-contrast variant for interactive states), surface (a light neutral, `#FFFFFF` or near-white), muted (a desaturated variant of the primary for subtle elements), border (a light gray derived from the surface), and error, warning, info and success colors that match the palette's look.
- **Save** with the template below, creating `{PROJECT_PATH}/marketing/` if needed.
- **Report** the file's path, the primary and secondary hex, the style and the mood.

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
