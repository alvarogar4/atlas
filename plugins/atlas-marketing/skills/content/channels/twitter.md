# Twitter/X writing guidelines

The rules for an X post or thread: the limits, the first tweet, the thread structure, the image, the close and the quality checklist.

## Character limits

| Element | Limit |
| --- | --- |
| Tweet | 280 characters |
| Thread | Unlimited tweets |
| Optimal thread | 7-12 tweets |
| Image alt text | 1,000 characters |

## The first tweet rule

The first tweet stands alone: it hooks at once and makes sense without the thread. Hook techniques are in `reference/writing.md` → Hooks.

```
[Bold/Contrarian statement or question]

A thread:
```

or

```
[Numbered promise]

Here's what I learned:
```

## Thread structure (7-12 tweets)

```
Tweet 1: HOOK
- Bold statement or promise
- Must work standalone
- "A thread:" or "Here's what I learned:"

Tweet 2-3: CONTEXT
- Set up the story/problem
- Why should they care?

Tweet 4-N: VALUE
- One point per tweet
- Numbered for scanability
- Examples and specifics

Tweet N-1: SUMMARY
- Key takeaway, tie it together

Tweet N: CLOSE
- Strong closing thought, or
- CTA adapted to brand voice
```

Each tweet has one main idea, reads on its own and earns the next. Cut every tweet that adds nothing.

## Image requirements

A thread gets at least 1 image, on its first tweet; screenshots help a tutorial thread and charts a data thread; a quote tweet gets none. The usual one is an AI-generated image with a schema overlaid on it: make the image prompt and the schema as part of the draft, in `${CONTENT_FOLDER}/resources/`. Use a 16:9 or 1:1 ratio, minimal text on the image, and alt text.

## How a thread ends

Follow `brand-voice.md`: an action CTA for a product ("Try it free at [link]"), a genuine question about the content for a community, or a takeaway that stands on its own with no CTA.

## Twitter post frontmatter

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

## Twitter quality checklist

- [ ] First tweet hooks and works standalone
- [ ] Each tweet is under 280 characters
- [ ] One main idea per tweet
- [ ] Thread flows logically
- [ ] Numbers/bullets for scanability
- [ ] Specific examples, not generic advice
- [ ] Closes on a CTA, a genuine question or a takeaway that stands alone, per brand voice
- [ ] Thread is 7-12 tweets (or justified if longer)
- [ ] No filler tweets

## What to avoid

A first tweet that needs the thread, tweets that only say "Let me explain:", too many emojis, padding to hit a number, vague advice, more than 15 tweets without exceptional value, "Thread time!" as a hook, hashtags in threads, and engagement questions that don't serve the content.
