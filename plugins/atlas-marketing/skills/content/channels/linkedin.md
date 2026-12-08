# LinkedIn writing guidelines

## The golden rule: Hook in 140 characters

The first 140 characters appear before "see more": they are your only chance to stop the scroll.

- **Formula**: a contrarian or surprising statement plus a promise of value. "I turned down a $500K salary. Best decision I ever made."
- **Techniques**: contrarian, confession ("I got fired from my dream job."), achievement, question, bold claim, number or stat, story opener, direct address. Examples: `reference/writing.md` → Hook techniques.

## Post structures

```
Standard post (short-form)
[HOOK - 140 chars max]
[blank line]
[BODY - 3-5 short paragraphs, one idea each, short sentences, generous line breaks]
[blank line]
[CLOSING THOUGHT or CTA, see brand voice]

Story post
[HOOK - sets up the story]
[CONTEXT - brief setup, 1-2 sentences]
[CONFLICT - what went wrong]
[TURNING POINT - the realization]
[RESOLUTION - what changed]
[LESSON - the takeaway]
[CLOSING THOUGHT or CTA, see brand voice]

List post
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

## Formatting rules

- LinkedIn compresses text, so use line breaks for white space: one short sentence or idea per line with a blank line between, never a wall of text.
- Emojis: 0-3 per post, at the start or to emphasize a key point, never as bullet points (it looks spammy).
- Hashtags depend on the brand voice: 3-5 relevant ones at the end, mixing broad and niche, or none (some brands skip them because they feel forced). Never more than 5. Check `brand-voice.md` for the project's preference.
- Tag only people you genuinely mention (they may engage), never at random for attention.

## Engagement and closing

Adapt the close to the brand voice:

- **Strong close**: a takeaway that stands on its own.
- **Genuine question**: only if it serves the content, not engagement farming.
- **Minimal CTA**: "Follow for more of this" or similar.
- **Action CTA** (product): a direct link or signup prompt.

Avoid generic engagement bait ("Comment YES if...", "Tag someone who...") unless the brand voice explicitly calls for it. Do not open with "I'm excited to announce...", and do not humble-brag without giving value.

## Carousel posts

Carousels get 3x+ the engagement of text posts. Use 8-12 slides:

```
Slide 1: HOOK SLIDE - Bold headline, visual hook, "Swipe to learn..." (it is your thumbnail)
Slides 2-N: CONTENT SLIDES - One idea per slide, large text readable on mobile
Final Slide: CTA SLIDE - Summary, follow CTA, save/share prompt
```

Keep brand colors and fonts consistent across slides.

## Content types by engagement

Personal stories get very high engagement (they build connection). Lessons learned (thought leadership) and contrarian takes (discussion) get high, how-to guides medium-high (value), industry news medium (staying relevant) and promotional posts low: use those sparingly.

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

Every LinkedIn post requires exactly 1 image. The typical approach is an AI-generated image with a schema overlay, which combines visual appeal with content value. As part of the draft, generate the image prompt and the schema with the generated image as its background, and save them to `{CONTENT_FOLDER}/resources/`.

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
