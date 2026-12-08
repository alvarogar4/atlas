# Twitter/X writing guidelines

## Character limits

A tweet has 280 characters, image alt text 1,000. A thread can have unlimited tweets; the optimal thread has 5-15.

## The first tweet rule

The first tweet must stand alone: it hooks the reader immediately, makes sense without the thread, works as a standalone viral tweet and creates curiosity for the thread. Two formulas, each closing line after a blank line:

- A bold or contrarian statement or question, then "A thread:"
- A numbered promise, then "Here's what I learned:"

Hook techniques: contrarian, numbered list, question, story setup, bold claim, promise ("I'll explain compound interest in 60 seconds:"), achievement. Examples: `reference/writing.md` → Hook techniques.

## Thread structure (7-12 tweets)

```
Tweet 1: HOOK - the first tweet rule above
Tweets 2-3: CONTEXT - set up the story or problem: why should they care?
Tweets 4-N: VALUE - one point per tweet, numbered for scanability, with examples and specifics
Tweet N-1: SUMMARY - key takeaway, tie it together
Tweet N: CLOSE - strong closing thought, or a CTA adapted to brand voice
```

Each tweet reads on its own, flows into the next and earns it. Number the points of a list: `[NUMBER]. [POINT]`, a blank line, then a brief explanation or example.

Cut any tweet that adds no value, never pad a thread to hit a number, and end before the reader is bored. A thread longer than 15 tweets needs exceptional value.

## Single tweet formulas

Each part goes on its own line, with a blank line between parts.

| Formula | Parts |
| --- | --- |
| The observation | "I noticed something interesting about [topic]:", the observation with a specific detail, what it means |
| The tip | "[Topic] tip that changed my life:", the tip, why it works |
| The contrarian | "Unpopular opinion:", the contrarian take, "Here's why:" |

## Formatting tips

Use line breaks for rhythm: one short statement per line, not a paragraph of chained sentences.

Symbols: → for transitions and results, • for bullet lists, ↓ for "continue reading", 1/ for thread numbering.

Avoid hashtags in threads (they look spammy on most personal brands), "Thread time!" as a hook, a tweet that only says "Let me explain:", and too many emojis.

## Image requirements

At least 1 image per post for the first tweet in a thread. The typical approach is an AI-generated image with a schema overlay. Generate the image prompt and the schema as part of the draft and save them to `{CONTENT_FOLDER}/resources/`.

| Content type | Image? | Why |
| --- | --- | --- |
| Thread hook | Optional | Can increase engagement |
| Tutorial thread | Recommended | Screenshots help explain |
| Data or stats | Recommended | Charts are more shareable |
| Quote tweet | No | Focus on text |

Use 16:9 or 1:1 aspect ratios, keep text on images minimal, and add alt text for accessibility.

## CTA strategies

End the thread in the brand's voice: always check `brand-voice.md` for the project's preferred CTA style.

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
