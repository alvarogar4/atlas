# Structures

The 19 sentence and paragraph patterns. The linter catches a few stock phrasings of 9 and 34 and warns on some forms of 41 and 42; the rest live in the shape of the writing, which AI detectors read across the whole text (sentence length spread, paragraph uniformity, section symmetry, information density). Apply them while you write: 25 to 29 cannot be fixed afterwards without a rewrite.

### 3. Superficial analyses with -ing endings
**Words to watch:** highlighting/underscoring/emphasizing..., ensuring..., reflecting/symbolizing..., contributing to..., cultivating/fostering..., encompassing..., showcasing...

An -ing phrase tacked onto a sentence for fake depth. Rewrite it as a direct statement, with who said or did it.

> Before: The temple uses blue, green, and gold, symbolizing the bluebonnets and the Gulf, reflecting the community's deep connection to the land.
>
> After: The temple uses blue, green, and gold. The architect said they reference local bluebonnets and the Gulf coast.

### 6. Outline-like "challenges and future prospects" sections
**Words to watch:** Despite its... faces several challenges..., Despite these challenges, Challenges and Legacy, Future Outlook

Replace the formulaic section with what happened, with dates.

### 8. Avoidance of "is"/"are" (Copula avoidance)
**Words to watch:** serves as/stands as/functions as/marks/represents [a], boasts/features/offers [a]

Use "is", "are" or "has": "The gallery serves as the exhibition space and boasts four rooms" → "The gallery is the exhibition space and has four rooms."

### 9. Negative parallelisms
A sentence or pair that negates, then affirms in parallel. One of the strongest tells, and each variant looks different on the page, so treat it as a shape (negate, then reveal), not a list of phrases:

- "Not because X. Because Y." / "Not because X, but because Y."
- "[X] isn't the problem. [Y] is."
- "The answer isn't X. It's Y." / "The question isn't X. It's Y."
- "It feels like X. It's actually Y."
- "We weren't X. We were Y."
- "Not X. But Y." / "not X, it's Y" / "isn't X, it's Y" / "It's not this. It's that."
- "stops being X and starts being Y"
- "doesn't mean X, but actually Y"
- "is about X but not Y"
- "not just X but also Y" / "Not only...but..." / "It's not just about X, it's Y"

**Negative listing** is the multi-beat form: "Not a X... Not a Y... A Z.", "It wasn't X. It wasn't Y. It was Z."

State the affirmative and drop the negation. If the negated half carries real information, give it its own sentence and reason.

> Before: It's not merely a song, it's a statement. We weren't experimenting with the format. We were betting on it.
>
> After: We bet the whole record on the format.

### 10. Rule of three overuse
Ideas forced into groups of three to look complete ("innovation, inspiration, and industry insights"). Break the group up or cut it to two.

### 11. Elegant variation (Synonym cycling)
A new synonym for the same thing in each sentence (the protagonist, the main character, the hero). Pick one term and keep it.

### 12. False ranges
"From X to Y" where X and Y are not on a meaningful scale ("from the Big Bang to the dance of dark matter"). List the things.

### 25. Uniform paragraph lengths
**Detect:** four or more consecutive paragraphs within about 20% of the same word count. Vary them: a one-sentence paragraph next to a five-sentence one, a dense block followed by a short aside.

### 26. Uniform sentence lengths
**Detect:** most sentences in a section cluster around 15 to 20 words, with few short or long ones. Mix short ones (5 to 8 words) with long ones (25 and up).

The fix is variance, not staccato: stacked short sentences are pattern 42. Vary length by what each sentence carries.

> Before: The system processes incoming data in real time. It validates each record against the schema definition. Invalid records are sent to a dead letter queue.
>
> After: The system validates incoming records against the schema in real time and routes the invalid ones to a dead letter queue. That holds until someone changes the schema mid-stream.

### 27. Parallel section structures
**Detect:** sections that follow the same template (intro sentence, explanation, bullet list, summary), open the same way or use the same device. Give each section its own shape: a story, then a code walkthrough, then a short opinionated aside.

### 28. Uniform information density
**Detect:** every paragraph equally packed with facts, with no reflection or opinion. Alternate: after a dense paragraph, say what a fact means or where it hurts.

> Before: Water comes from two rain tanks of 2,000 litres each, refilled by the city truck. Members must work four hours a month on the shared beds. The waiting list has 63 names and moves by about ten a year.
>
> After:
>
> Water comes from two rain tanks of 2,000 litres each, and the city truck refills them. That refill is the weak point: last August the truck came once in three weeks.
>
> Members owe four hours a month on the shared beds. The waiting list has 63 names and moves by about ten a year, so a name added today waits around six years.

### 29. Too-clean logical flow
**Detect:** a straight line from A to B to C, with no tangent, self-correction, aside or admitted doubt. Let the author double back or qualify.

> Before: First, choose your engine. Second, design your ORDER BY. Third, set your partition key. Following these steps ensures a well-designed schema.
>
> After: Start with the engine; that part is usually easy. ORDER BY is where it gets hard, and I'll come back to it, because it causes more incidents than the other choices combined. The partition key comes next, and for most tables `toYYYYMM(timestamp)` is the right answer.

### 34. Rhetorical setups
**Words to watch:** "What if [reframe]?", "What if I told you", "Here's what I mean:", "Think about it:", "And that's okay.", "Sound familiar?", "But wait."

Like 30 to 33, they announce insight instead of giving it: cut the setup, keep the content. A rhetorical question is allowed once per piece, and only if it stays unanswered for a paragraph; a question the next sentence answers is always banned.

### 38. False agency
Inanimate things given human verbs, which hides the actor.

| Pattern | What happened |
| --- | --- |
| "a complaint becomes a fix" | Someone fixed it |
| "the decision emerges" | Someone decides |
| "the culture shifts" | People change behavior |
| "the conversation moves toward" | Someone steers |
| "the data tells us" | Someone reads it and concludes |
| "the market rewards" | Buyers pay for things |
| "the architecture demands" | An engineer decided |

Name the person. If no specific person fits, use "you" and put the reader in the seat.

### 39. Passive voice and the hidden actor
"X was created", "It is believed that", "Mistakes were made", "The decision was reached", "Records are sent to": find the actor and put them first. Passive is fine when the actor is unknown or irrelevant, or the object is the real subject ("the table is partitioned by month").

### 40. Narrator-from-a-distance
**Words to watch:** "Nobody designed this.", "This happens because...", "This is why...", "People tend to...", "There's a reason...", "Teams often find..."

The lecturer voice, observing from orbit a situation the reader stands in. Put the reader in the room: "You don't sit down one day and decide to build a distributed system" beats "Nobody designed this."

### 41. Wh- sentence starters
A sentence that opens with What, When, Where, Which, Who, Why or How delays the subject: "What makes this hard is the sort key" becomes "The sort key is the hard part". The same goes for paragraphs that open with "So" and sentences that open with "Look,". Lead with the subject or the verb.

### 42. Dramatic fragmentation
Fragments for emphasis. One per section at most, never stacked, never ending a paragraph: detectors catch the paragraph-ending fragment because LLMs close almost every paragraph with one.

Banned at any budget: "That's it. That's the [thing].", "X. And Y. And Z.", "This unlocks something. [Word]." or any "[Noun]. [Single word].", "Not always. Not perfectly."

> Before: Speed. Quality. Cost. You can only pick two. That's it. That's the tradeoff.
>
> After: You get two of speed, quality, and cost.

### 43. Pull-quote sentences
A sentence written for a screenshot, not for its paragraph: aphorisms, chiasmus ("X isn't about Y, Y is about X"), any line that generalizes far beyond its evidence. **Detect:** read each sentence alone; if it works as a graphic with the author's name under it, rewrite it as a claim tied to the case in front of you.

> Before: Data doesn't lie, but the people reading it do.
>
> After: The dashboard showed a 40% lift because it filtered out the cohort that churned in week one.
