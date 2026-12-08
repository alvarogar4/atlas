# Entity: Content theme

A theme is one topic area of the project's content, with its target audience, channels, objective and guidelines. Calendar planning and the content workflows read the themes, and content writing uses a theme's tone and key messages.

- **Path**: `{PROJECT_PATH}/marketing/themes/{slug}.md`, one file per theme; archived ones in `{PROJECT_PATH}/marketing/themes/_archived/{slug}.md`.
- **Slug**: the name in lower case, spaces to hyphens, then only `a-z`, `0-9` and `-` kept.
- **Required to create**: an overview (1-2 sentences), the target audience, the channels (mark the primary one), the objective (awareness, leads, conversions or retention), and the content guidelines: tone, 3 key messages and a frequency target.

## Operations

- **Create**: gather the required fields with the user. If the slug exists, offer to overwrite or cancel. Create `marketing/themes/` if needed and write the file with the template below. Fill `related` in the frontmatter with the target audience files, `brand-voice.md` and the strategy docs. A price, a result or any other claim the project's files do not back is marked `[to confirm]`, never guessed. After saving, run the `atlas-writing:humanizer` lint on the theme file if that skill is available, and fix its blocking hits: posts copy a theme's wording.
- **List**: read every `.md` file in the themes folder, leaving out `_archived/`, and show a table: name, objective, frequency, channels.
- **Edit**: find the theme by name or slug (a fuzzy match), show its current values, ask which sections to update and leave the others as they are. Update the `modified` date, and `related` when the target audience or related entities changed.
- **Archive**: confirm with the user first, then move the file to `_archived/`. It is kept, only hidden from the active lists.
- **Restore**: move the file back from `_archived/` to the themes folder and restore its cross-references.

## Template

```yaml
---
project: {project_name}
created: {ISO timestamp}
updated: {ISO timestamp}
type: content-theme
theme: {theme-name}
status: active
---

# Theme: {Theme Name}

## Overview
{1-2 sentence description}

## Target Audience
{Who is this content for}

## Channels
- {Primary channel} (primary)
- {Secondary channel}

## Objective
{awareness | leads | conversions | retention}

## Content Guidelines

**Tone**: {Practical, authoritative, conversational, etc.}

**Key Messages**:
1. {Core message 1}
2. {Core message 2}
3. {Core message 3}

## Metrics

| Metric | Target |
|--------|--------|
| Frequency | {n}/month |
| Avg impressions | {n}+ |
| Engagement rate | {n}%+ |

```
