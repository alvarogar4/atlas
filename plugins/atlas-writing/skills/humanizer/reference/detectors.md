# AI detectors

Read this when the user asks why a text is flagged by an AI detector (GPTZero, Originality, Turnitin, Copyleaks and the like), or wants a text to pass one. The patterns in this skill make a text read better to people. They do not decide a detector's verdict.

## What a detector measures

Current commercial detectors are supervised classifiers. They are trained on text from many chat models, on paraphraser and "humanizer" output and on translation round trips, and they score the word choices themselves: how likely each next word was for a chat-tuned model. Surface style (sentence length, em dashes, first person, slang) carries little weight, and the vocabulary lists some detectors show are explanations, not inputs to the score.

What follows from that:

- A text a chat model wrote stays flagged after any style rewrite by a chat model, this skill's included. Conversational tone, lab-note fragments, deliberate non-native English, a translation round trip and rare word choices all kept a 100% AI verdict, in tests on one detector, for a text that started as model output.
- A human sentence lightly edited by a chat model is flagged again. Every word the model picks counts as its word.
- Scores are given per sentence and then for the document. A flagged sentence pulls its neighbors toward AI, so one model-written paragraph in a human text can flag the human sentences around it.

## What changes the verdict

The share of words a person chose. In a mix of human paragraphs and model paragraphs, measured on one detector:

| Human share of the words | Verdict |
| --- | --- |
| About 85% | Human; the model paragraph was absorbed |
| About 55% | Mixed, with about half the sentences flagged, some of them human ones next to model ones |
| None | AI |

So for a text that must read as written by a person:

1. **The author writes the parts that carry the voice**: the opening, the opinions, the story of what happened, the conclusions. In their own words, typed or dictated, not "fixed" by a model afterwards.
2. **The model helps where the author decides**: structure, fact checks, a list of what is missing, a dense reference table. Suggestions, not replacement sentences.
3. **Keep the model's words to a small share**, around 15% of the text, in the factual parts.
4. **Say how it was made** when the channel asks for it or the reader would care: "Written by the author, edited with AI help" is enough. Passing a detector hides which tool chose the words, not that a tool was used.

Paid "humanizer" services are in the detectors' training data and get caught, and the facts they rewrite drift. Do not suggest them.

## Checking a text with a detector

- **Calibrate first.** Before trusting any detector, run two texts of the same genre through it: one known to be human (a post from before 2022 by a named author) and one known to be model output. If it can't tell them apart, its verdict on your text means nothing. Small open-source detectors can fail this on technical prose, rating a model draft as more human than human posts.
- **Know what was scanned.** Free tiers scan only the first few thousand words or characters, and some show per-sentence highlights only on paid scans or on Mixed results. Scan the full text in parts when it is longer.
- **A verdict is not proof.** Detectors flag human text too, more often for technical writing, formulaic genres and non-native writers. Never present a score as evidence that a person used AI.
