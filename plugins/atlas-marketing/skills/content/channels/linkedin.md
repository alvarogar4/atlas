# LinkedIn writing guidelines

The rules for a LinkedIn post: the hook, the structures, the limits, the closing, carousels, the image and the quality checklist.

## The hook: 140 characters

The first 140 characters show before "see more" and decide whether anyone reads on. Hook techniques are in `reference/writing.md` → Hooks.

```
[Contrarian/Surprising statement] + [Promise of value]

Example:
"I turned down a $500K salary. Best decision I ever made."
```

## Post structures

### Standard post (Short-Form)

```
[HOOK - 140 chars max]

[SPACE - line break]

[BODY - 3-5 short paragraphs]
- One idea per paragraph
- Use line breaks generously
- Keep sentences short

[SPACE]

[CLOSING THOUGHT or CTA — see brand voice]
```

### Story post

```
[HOOK - sets up the story]
[CONTEXT - brief setup, 1-2 sentences]
[CONFLICT - what went wrong]
[TURNING POINT - the realization]
[RESOLUTION - what changed]
[LESSON - the takeaway]
[CLOSING THOUGHT or CTA — see brand voice]
```

### List post

```
[HOOK - "X things I learned about Y"]

1. [Point with brief explanation]
2. [Point with brief explanation]
3. [Point with brief explanation]

[CLOSING THOUGHT]
```

## Character limits

| Element | Limit |
| --- | --- |
| Post text | 3,000 characters |
| Hook (visible) | ~140 characters before "more" |
| Ideal length | 800-1,200 characters |
| Article title | 100 characters |

LinkedIn compresses text: one idea per paragraph, with line breaks between them. Emojis: 0-3 per post, never as bullet points.

## Hashtags and closing

Follow `brand-voice.md`. Hashtags are either 3-5 relevant ones at the end, broad and niche mixed, or none. The close is a takeaway that stands on its own, a genuine question that serves the content, a minimal CTA ("Follow for more of this"), or an action CTA for a product.

## Carousel posts

8-12 slides:

```
Slide 1: HOOK SLIDE - Bold headline, visual hook, "Swipe to learn..."
Slides 2-N: CONTENT SLIDES - One idea per slide, large text, consistent design
Final Slide: CTA SLIDE - Summary, follow CTA, save/share prompt
```

The first slide is the thumbnail and has to hook. Brand colors and fonts stay consistent across slides, and the text stays large enough to read on a phone.

## LinkedIn post frontmatter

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

## Image requirements

Every LinkedIn post needs exactly 1 image. The usual one is an AI-generated image with a schema overlaid on it: make the image prompt and the schema, with the generated image as background, as part of the draft, in `${CONTENT_FOLDER}/resources/`.

## LinkedIn quality checklist

- [ ] Hook is under 140 characters and stops the scroll
- [ ] First line creates curiosity or emotion
- [ ] Line breaks create visual rhythm
- [ ] One idea per paragraph
- [ ] Personal element or story included
- [ ] Closing matches brand voice (strong thought, question, or CTA)
- [ ] No excessive emojis
- [ ] Reads well on mobile
- [ ] Authentic to your voice (not generic)

## What to avoid

"I'm excited to announce...", walls of text, more than 5 hashtags (or any when the brand voice says none), engagement bait ("Comment YES if...", "Tag someone who..."), emoji bullets, humble bragging, and tagging people the post doesn't mention.
