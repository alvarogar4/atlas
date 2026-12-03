# LinkedIn writing guidelines

## The golden rule: Hook in 140 characters
The first 140 characters appear before "see more" - this is your only chance to stop the scroll.

### Hook techniques

| Technique      | Example                                                |
| -------------- | ------------------------------------------------------ |
| Contrarian     | "Networking events are a waste of time."               |
| Confession     | "I got fired from my dream job."                       |
| Achievement    | "I just hit $1M ARR. Here's what actually worked:"     |
| Question       | "What's the worst career advice you've ever received?" |
| Bold claim     | "Cold email is dead. Here's what's replacing it."      |
| Number/stat    | "I spent 1,000 hours on this. Here's what I learned."  |
| Story opener   | "3 years ago, I almost gave up on my startup."         |
| Direct address | "If you're a founder struggling with hiring..."        |

### Hook formula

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

| Element        | Limit                         |
| -------------- | ----------------------------- |
| Post text      | 3,000 characters              |
| Hook (visible) | ~140 characters before "more" |
| Ideal length   | 800-1,200 characters          |
| Article title  | 100 characters                |

## Formatting rules

Use line breaks to create white space. LinkedIn compresses text.

**Bad:**

```
Here's what I learned about building a startup. First, you need to validate your idea. Then you need to find product-market fit. Finally, you need to scale.
```

**Good:**

```
Here's what I learned about building a startup.

First, validate your idea.

Then find product-market fit.

Finally, scale.

But here's what nobody tells you:

The order matters less than the speed.
```

### Emoji usage

- Use sparingly (0-3 per post)
- Never as bullet points (looks spammy)
- Best at start of post or to emphasize key points

## Hashtags

Depends on brand voice. Options:

- **Strategic use**: 3-5 relevant, placed at end. Mix broad + niche
- **None**: Some brands skip them entirely, they can feel forced

Check `brand-voice.md` for the project's preference.

## Engagement & closing

Adapt to brand voice. Common patterns:

- **Strong close**: End with a takeaway that stands on its own
- **Genuine question**: Only if it serves the content, not engagement farming
- **Minimal CTA**: "Follow for more of this" or similar
- **Action CTA** (product): Direct link or signup prompt

Avoid generic engagement bait ("Comment YES if...") unless the brand voice explicitly calls for it.

### Tag strategically

- Tag people you genuinely mention (they may engage)
- Don't tag randomly for attention

## Carousel posts

Carousels get 3x+ engagement vs text posts.

### Slide structure (8-12 slides)

```
Slide 1: HOOK SLIDE - Bold headline, visual hook, "Swipe to learn..."
Slides 2-N: CONTENT SLIDES - One idea per slide, large text, consistent design
Final Slide: CTA SLIDE - Summary, follow CTA, save/share prompt
```

- First slide must hook (it's your thumbnail)
- Use consistent brand colors/fonts
- Keep text large (readable on mobile)

## Content types by engagement

| Content Type     | Engagement  | Best For            |
| ---------------- | ----------- | ------------------- |
| Personal stories | Very High   | Building connection |
| Lessons learned  | High        | Thought leadership  |
| Contrarian takes | High        | Driving discussion  |
| How-to guides    | Medium-High | Providing value     |
| Industry news    | Medium      | Staying relevant    |
| Promotional      | Low         | Use sparingly       |

## Posting best practices

- Tuesday-Thursday, 8-10am local time
- 3-5 posts per week for growth
- Engage for 30 min after posting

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

Every LinkedIn post requires exactly 1 image. The typical approach is an AI-generated image with a schema overlay: combining visual appeal with content value. Generate the image prompt and schema with the generated image as background as part of the draft and save to `${CONTENT_FOLDER}/resources/`.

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

- Starting with "I'm excited to announce..."
- Walls of text without line breaks
- Hashtag overuse (more than 5, or any if brand voice says none)
- Generic engagement bait ("Comment YES if...", "Tag someone who...")
- Emoji bullet points
- Humble bragging without value
- Tagging people who aren't relevant
