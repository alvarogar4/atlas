# LinkedIn writing guidelines

## The golden rule: Hook in 140 characters

The first 140 characters appear before "see more": they are your only chance to stop the scroll.

- **Formula**: a contrarian or surprising statement plus a promise of value. "I turned down a $500K salary. Best decision I ever made."
- **Techniques**: contrarian, confession, achievement, question, bold claim, number or stat, story opener, direct address. Examples: `reference/writing.md` → Hook techniques.

## Post structures

- **Standard post** (short-form): hook (140 characters max), blank line, body (3-5 short paragraphs, one idea each, short sentences, generous line breaks), blank line, closing thought or CTA (see brand voice).
- **Story post**: hook that sets up the story, context (1-2 sentences), conflict (what went wrong), turning point (the realization), resolution (what changed), lesson (the takeaway), closing thought or CTA (see brand voice).
- **List post**: hook ("X things I learned about Y"), numbered points with a brief explanation each, closing thought.

## Character limits

Post text: 3,000 characters. Ideal length: 800-1,200 characters. Article title: 100 characters. Hook: the ~140 characters visible before "more".

## Formatting rules

- LinkedIn compresses text, so use line breaks for white space: one short sentence or idea per line with a blank line between, never a wall of text.
- Emojis: 0-3 per post, at the start or to emphasize a key point, never as bullet points (it looks spammy).
- Hashtags follow the brand voice (check `brand-voice.md` for the project's preference): 3-5 relevant ones at the end, mixing broad and niche, or none. Never more than 5.
- Tag only people you genuinely mention, never at random for attention.

## Engagement and closing

Adapt the close to the brand voice:

- **Strong close**: a takeaway that stands on its own.
- **Genuine question**: only if it serves the content, not engagement farming.
- **Minimal CTA**: "Follow for more of this" or similar.
- **Action CTA** (product): a direct link or signup prompt.

Avoid generic engagement bait ("Comment YES if...", "Tag someone who...") unless the brand voice explicitly calls for it. Do not open with "I'm excited to announce...", and do not humble-brag without giving value.

## Carousel posts

Carousels get 3x+ the engagement of text posts. Use 8-12 slides, with consistent brand colors and fonts:

- **Hook slide** (slide 1, your thumbnail): bold headline, visual hook, "Swipe to learn...".
- **Content slides**: one idea per slide, large text readable on mobile.
- **CTA slide** (last): summary, follow CTA, save/share prompt.

## Content types by engagement

Personal stories get very high engagement, lessons learned and contrarian takes high, how-to guides medium-high, industry news medium and promotional posts low: use those sparingly.

## Posting best practices

Post Tuesday to Thursday, 8-10am local time, 3-5 times a week for growth, and engage for 30 minutes after posting.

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

Every LinkedIn post requires exactly 1 image, typically an AI-generated image with a schema overlay. As part of the draft, generate the image prompt and the schema with the generated image as its background, and save them to `{CONTENT_FOLDER}/resources/`.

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
