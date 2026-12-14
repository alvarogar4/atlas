# Twitter/X writing guidelines

The rules for an X post or thread: the limits, the first tweet, the thread structure, the image, the close and the checklist.

## Limits

| Element | Limit |
| --- | --- |
| Tweet | 280 characters |
| Thread | 7-12 tweets; longer only with exceptional value |
| Image alt text | 1,000 characters |

## The first tweet

The first tweet stands alone: it hooks at once and makes sense without the thread. A bold or contrarian statement or question followed by "A thread:", or a numbered promise ending in a colon. Hook techniques: `reference/writing.md` → Hooks.

## Thread structure

1. **Hook**: the first tweet.
2. **Context** (tweets 2-3): the story or problem, and why the reader should care.
3. **Value** (tweets 4 to N-2): one point per tweet, numbered, with examples and specifics.
4. **Summary**: the key takeaway.
5. **Close**: per `brand-voice.md`, an action CTA for a product ("Try it free at [link]"), a genuine question about the content, or a takeaway with no CTA.

Each tweet holds one idea, reads on its own and earns the next. Cut every tweet that adds nothing.

## Image requirements

A thread gets at least 1 image, on its first tweet, usually an AI-generated image with a schema overlaid, made as part of the draft in `${CONTENT_FOLDER}/resources/`: 16:9 or 1:1, minimal text, alt text. Screenshots help a tutorial thread and charts a data thread; a quote tweet gets none.

## Frontmatter

```yaml
---
channel: "twitter"
topic: "{topic}"
project: { project }
status: draft
created: { ISO timestamp }
thread_length: { number of tweets }
first_tweet_preview: "{first tweet content}"
---
```

## Quality checklist

- [ ] First tweet hooks and works standalone
- [ ] Every tweet 280 characters or less, one idea each
- [ ] 7-12 tweets, no filler
- [ ] Specific examples, not generic advice
- [ ] Close follows the brand voice

## What to avoid

Tweets that only say "Let me explain:", "Thread time!" as a hook, too many emojis, padding to hit a number, vague advice, hashtags in threads, and engagement questions that don't serve the content.
