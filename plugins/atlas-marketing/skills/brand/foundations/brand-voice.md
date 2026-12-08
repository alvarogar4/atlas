# Foundation: Brand voice

A wizard that defines the project's brand voice and tone.

1. **Set up.** Run **Brain** and **Project** from SKILL.md. Read `{PROJECT_PATH}/context.md` to inform the questions; if it is missing, follow **Works with** in SKILL.md. If `{PROJECT_PATH}/marketing/brand-voice.md` exists, ask before you overwrite it. Create `{PROJECT_PATH}/marketing/` if needed.
2. **Ask**, one question at a time, with a structured question tool such as AskUserQuestion if your harness has one:
   1. "What 3-5 adjectives describe your brand personality?"
   2. "What tone should content have?" (formal, casual, technical, friendly)
   3. "Any words/phrases to always use?"
   4. "Any words/phrases to never use?"
   5. "Example brand you admire?" (style reference)
3. **Save** `{PROJECT_PATH}/marketing/brand-voice.md` with the template below. Derive the key messages from the context and the personality, and fill `related` in the frontmatter with the theme and audience files that exist.
4. **Report:**

```
Brand voice defined: {PROJECT_PATH}/marketing/brand-voice.md

Personality: [adjectives]
Tone: [description]

Next: Want to define the visual identity?
```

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
