# Entity: Audience persona

A persona describes one target segment: its demographics, goals, pain points and behavior. Personas inform channel selection, messaging and tone.

- **Path**: `{PROJECT_PATH}/marketing/audiences/{slug}.md`, one file per persona, several per project.
- **Slug**: lower case, spaces to hyphens, and no character other than letters, digits and hyphens.
- **Required to create**: a persona name (such as "Technical Tim"), demographics (role, company size or industry), 3 or more goals, 3 or more pain points, where they hang out online, buying triggers, and the messaging that works (topics, tone).

## Operations

- **Create**: read `{PROJECT_PATH}/context.md` first: it says who the target audience is. Gather the required fields with the user. If the slug exists, offer to overwrite or cancel. Create `marketing/audiences/` if needed and write the file with the template below. Fill `related` in the frontmatter with the themes that target this persona, related personas and `brand-voice.md`.
- **List**: read every `.md` file in the audiences folder and show a table: persona name, role, key goal, primary pain point.
- **Edit**: find the persona by name or slug, show its current values, ask which sections to update and leave the others as they are. Update the `modified` date, and `related` when its themes or personas changed.
- **Delete**: confirm with the user before you delete.

## Template

```yaml
---
project: {project_name}
captured: {ISO timestamp}
type: audience
tags: [audience, {persona-slug}]
status: active
---

# Persona: {Persona Name}

## Demographics
- **Role**: {Job title, function}
- **Company**: {Size, industry}

## Goals
1. {Goal 1}
2. {Goal 2}
3. {Goal 3}

## Pain Points
1. {Pain point 1}
2. {Pain point 2}
3. {Pain point 3}

## Where They Hang Out
- Online: {Platforms, communities}
- Publications: {What they read}

## Buying Triggers
- {What prompts action}

## Messaging That Works
- Topics: {Derived from goals/pain points}
- Tone: {Reference brand voice if exists}

> [!note] Key Insight
> {The single most important thing to understand about this persona — what drives their decisions.}
```
