# LinkedIn writing guidelines

The rules for a LinkedIn post: the hook, the structures, the limits, the close, carousels, the image and the checklist.

## Limits

| Element | Limit |
| --- | --- |
| Post text | 3,000 characters |
| Hook (visible) | ~140 characters, before "see more" |
| Ideal length | 800-1,200 characters |
| Article title | 100 characters |

The hook decides whether anyone reads on: a contrarian or surprising statement plus a promise of value, within 140 characters (techniques: `reference/writing.md` → Hooks). One idea per paragraph, with line breaks between them; 0-3 emojis, never as bullets.

## Structures

- **Standard**: the hook, a blank line, 3-5 short paragraphs of one idea each in short sentences, then the close.
- **Story**: hook, context in 1-2 sentences, conflict, turning point, resolution, lesson, close.
- **List**: a "X things I learned about Y" hook, numbered points with a brief explanation each, close.

## Close and hashtags

Follow `brand-voice.md`. The close is a takeaway that stands on its own, a genuine question that serves the content, a minimal CTA ("Follow for more of this") or an action CTA for a product. Hashtags: 3-5 relevant ones at the end, broad and niche mixed, or none.

## Carousels

8-12 slides: a hook slide (it is the thumbnail), one idea per content slide in text large enough for a phone, and a final slide with the summary and the CTA. Brand colors and fonts stay consistent.

## Image requirements

Every LinkedIn post needs exactly 1 image, usually an AI-generated image with a schema overlaid: make the image prompt and the schema as part of the draft, in `${CONTENT_FOLDER}/resources/`.

## Frontmatter

```yaml
---
channel: "linkedin"
topic: "{topic}"
project: { project }
status: draft
created: { ISO timestamp }
hook_preview: "{first 140 chars}"
---
```

## Quality checklist

- [ ] Hook within 140 characters that stops the scroll
- [ ] One idea per paragraph, line breaks for rhythm, reads well on a phone
- [ ] A personal element or story
- [ ] Close matches the brand voice
- [ ] Authentic voice, not generic

## What to avoid

"I'm excited to announce...", walls of text, more than 5 hashtags (or any when the brand voice says none), engagement bait ("Comment YES if...", "Tag someone who..."), emoji bullets, humble bragging, and tagging people the post doesn't mention.
