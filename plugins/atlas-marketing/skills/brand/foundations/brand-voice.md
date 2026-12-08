# Foundation: Brand voice

Define the project's brand voice and tone with the user and save them as `{PROJECT_PATH}/marketing/brand-voice.md`.

- **Before you ask.** Run **Brain** and **Project** from SKILL.md. Read `{PROJECT_PATH}/context.md` to inform the questions; if it is missing, follow **Works with** in SKILL.md. If `brand-voice.md` already exists, ask before you overwrite it.
- **Ask the user**, one question at a time, for 3-5 adjectives that describe the brand personality, the tone content should have (formal, casual, technical, friendly), words or phrases to always use, words or phrases to never use, and a brand they admire as a style reference.
- **Save** with the template below, creating `{PROJECT_PATH}/marketing/` if needed. Derive the key messages from the context and the personality, and fill `related` in the frontmatter with the theme and audience files that exist.
- **Report** the file's path, the personality and the tone, and offer to define the visual identity next.

## Template

```yaml
---
project: {project_name}
created: {ISO timestamp}
updated: {ISO timestamp}
type: brand-voice
---

# Brand Voice: {Project Name}

## Personality
{Core brand personality}

## Tone
{Content tone}

## Key Messages
1. {Message 1}
2. {Message 2}
3. {Message 3}

## Language Guidelines

### Words to Use
- {Word/phrase that fits the brand}

### Words to Avoid
- {Word/phrase to avoid}

## Target Audience
{Brief audience description}

## Examples

### Good Example
> {Example text demonstrating the brand voice}

### Bad Example
> {Counter-example showing what NOT to do}

> [!warning] Voice Boundaries
> {Lines not to cross: topics to avoid, tones that are off-brand, common mistakes.}
```
