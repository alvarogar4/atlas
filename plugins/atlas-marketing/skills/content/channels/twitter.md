# Twitter/X writing guidelines

## Character limits

| Element | Limit |
| --- | --- |
| Tweet | 280 characters |
| Thread | Unlimited tweets |
| Optimal thread | 5-15 tweets |
| Image alt text | 1,000 characters |

## The first tweet rule

The first tweet must stand alone: it hooks the reader immediately, makes sense without the thread, works as a standalone viral tweet and creates curiosity for the thread.

```
[Bold/Contrarian statement or question]

A thread:
```

or

```
[Numbered promise]

Here's what I learned:
```

Hook techniques: contrarian, numbered list, question, story setup, bold claim, promise ("I'll explain compound interest in 60 seconds:"), achievement. Examples: `reference/writing.md` → Hook techniques.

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

Each tweet reads on its own, flows into the next and earns it. Number the points of a list:

```
[NUMBER]. [POINT]

[Brief explanation or example]
```

Cut any tweet that adds no value and end before the reader is bored. A thread longer than 15 tweets needs exceptional value.

## Single tweet formulas

Each part goes on its own line, with a blank line between parts.

| Formula | Parts |
| --- | --- |
| The observation | "I noticed something interesting about [topic]:", the observation with a specific detail, what it means |
| The tip | "[Topic] tip that changed my life:", the tip, why it works |
| The contrarian | "Unpopular opinion:", the contrarian take, "Here's why:" |

## Formatting tips

Use line breaks for rhythm: one short statement per line, not a paragraph of chained sentences.

| Symbol | Use for |
| --- | --- |
| → | Transitions, results |
| • | Bullet lists |
| ↓ | Continue reading |
| 1/ | Thread numbering |

Avoid hashtags in threads (they look spammy on most personal brands), "Thread time!" as a hook, a tweet that only says "Let me explain:", and too many emojis.

## Image requirements

At least 1 image per post for the first tweet in a thread. The typical approach is an AI-generated image with a schema overlay, which combines visual appeal with content value. Generate the image prompt and the schema as part of the draft and save them to `{CONTENT_FOLDER}/resources/`.

| Content type | Image? | Why |
| --- | --- | --- |
| Thread hook | Optional | Can increase engagement |
| Tutorial thread | Recommended | Screenshots help explain |
| Data or stats | Recommended | Charts are more shareable |
| Quote tweet | No | Focus on text |

Use 16:9 or 1:1 aspect ratios, keep text on images minimal, and add alt text for accessibility.

## CTA strategies

End the thread in the brand's voice. Always check `brand-voice.md` for the project's preferred CTA style.

- **Action-oriented** (product): "Try it free at [link]"
- **Engagement** (community): a genuine question about the content, never a generic one that does not serve it
- **Strong close**: a takeaway that stands on its own, no CTA needed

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
- [ ] Clear CTA at the end
- [ ] Thread is 7-12 tweets (or justified if longer)
- [ ] No filler tweets
- [ ] Would you retweet this?
