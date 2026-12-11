# Phrases

The 18 word and phrase patterns. The linter has rules for most of them but matches only stock phrasings: read for intent, and look for variant forms as well as the words listed.

### 1. Undue emphasis on significance, legacy, and broader trends
**Words to watch:** stands/serves as, is a testament/reminder, a vital/significant/crucial/pivotal/key role/moment, underscores/highlights its importance/significance, reflects broader, symbolizing its ongoing/enduring/lasting, contributing to the, setting the stage for, marking/shaping the, represents/marks a shift, key turning point, landmark, evolving landscape, focal point, indelible mark, deeply rooted

A detail puffed up into a link with a broader trend. Remove the claim and state the fact.

> Before: The institute was officially established in 1989, marking a pivotal moment in the evolution of regional statistics.
>
> After: The institute was established in 1989 to publish regional statistics independently of the national office.

### 2. Undue emphasis on notability and media coverage
**Words to watch:** independent coverage, local/regional/national media outlets, written by a leading expert, active social media presence

A list of sources or followers with no context. Say what one source said, or cut the list.

### 4. Promotional and advertisement-like language
**Words to watch:** boasts a, vibrant, rich (figurative), profound, enhancing its, showcasing, exemplifies, commitment to, natural beauty, nestled, in the heart of, groundbreaking (figurative), renowned, breathtaking, must-visit, stunning

Remove the promotional words and say what the thing is and what it has.

### 5. Vague attributions and weasel words
**Words to watch:** Industry reports, Industry observers, Observers have cited, Experts argue, Some critics argue, several sources/publications (when few cited)

Name the source or cut the claim.

### 7. Overused "AI vocabulary" words
**Ban list:** Additionally, align with, crucial, delve, emphasizing, enduring, enhance, fostering, garner, highlight (verb), interplay, intricate/intricacies, key (adjective), landscape (abstract noun), pivotal, showcase, tapestry (abstract noun), testament, underscore (verb), valuable, vibrant

They cluster: where one appears, look for more. Replace each with the plain word.

**Pseudo-insight openers:** "the real unlock is", "the part nobody mentions is", "the bigger concern is", "here's the thing nobody talks about", "what most people miss is", "the real question is". Fine when real insight follows; slop when they frame a generic statement as hidden wisdom.

### 19. Collaborative communication artifacts
**Words to watch:** I hope this helps, Of course!, Certainly!, You're absolutely right!, Would you like..., let me know, here is a...

Chatbot correspondence pasted into content. Remove it. In outreach and follow-ups, the same reflex opens on the other person's silence ("Never got your side, so I'll go first", "Haven't heard back, so I'll start"): start at the content.

### 20. Knowledge-cutoff disclaimers
**Words to watch:** as of [date], Up to my last training update, While specific details are limited/scarce..., based on available information...

Remove the disclaimer and state what a source says.

### 21. Sycophantic/Servile tone
"Great question!", "That's an excellent point". Remove it and answer.

### 22. Filler phrases
- "In order to achieve this goal" → "To achieve this"
- "Due to the fact that it was raining" → "Because it was raining"
- "At this point in time" → "Now"
- "In the event that you need help" → "If you need help"
- "The system has the ability to process" → "The system can process"
- "It is important to note that the data shows" → "The data shows"

### 23. Excessive hedging
"It could potentially possibly be argued that the policy might have some effect" → "The policy may affect outcomes." One hedge at most, where the doubt is real.

### 24. Generic positive conclusions
"The future looks bright", "exciting times lie ahead", "a step in the right direction". End on a fact: "The company plans to open two more locations next year."

### 30. Business jargon
Consultant words that replace a plain verb with a longer one. Banned in the figurative sense: use the plain word.

| Avoid | Use instead |
| --- | --- |
| Navigate (challenges) | Handle, address |
| Unpack (analysis) | Explain, examine |
| Lean into | Accept, commit to |
| Landscape (context) | Situation, field |
| Game-changer | Significant |
| Double down | Commit, increase |
| Deep dive | Analysis |
| Take a step back | Reconsider |
| Moving forward | Next, from now |
| Circle back | Return to, revisit |
| On the same page | Aligned, agreed |
| Leverage (verb) | Use |
| Surface (verb) | Show, raise |

Dead metaphors for a decision or a boundary fail the same way, most of all in technical and one-to-one writing, where the reader expects the mechanism:

| Avoid | Use instead |
| --- | --- |
| Land on / where did you land (a choice) | Chose, picked, went with |
| Landed in / landing in (data placement) | Stored in, written to |
| Draw the line / where you draw the line | Name the boundary: freshness, merge delay, which store |
| Something to sit on (a foundation) | Name what it needs: real data to act on, a shared store |
| Caught my eye | Name what you saw |

### 31. Throat-clearing openers
**Words to watch:** "Here's the thing:", "The thing is,", "Here's what/why/how [X]", "The uncomfortable truth is", "It turns out", "The real [X] is", "Let me be clear", "The truth is,", "I'll say it again:", "I'm going to be honest", "Can we talk about", "Here's what I find interesting", "Here's the problem though", "What most people miss is", "The real question is", "The interesting part is", "The honest answer is", "In the end"

Any "here's what/this/that" announces a point before making it. **Test:** delete the opener. If the sentence still works, cut it.

> Before: Here's the thing about columnar storage: it turns out that the real win isn't compression. What most people miss is that column pruning does the heavy lifting.
>
> After: Column pruning does more for query speed than compression does.

### 32. Emphasis crutches
**Words to watch:** "Full stop.", "Period.", "Let that sink in.", "This matters because", "Make no mistake", "Here's why that matters", "I keep coming back to", "And I mean that"

They tell the reader the previous sentence was important. Cut them; if the sentence needs one, show its consequence instead.

### 33. Meta-commentary and self-referential asides
**Words to watch:** "Hint:", "Plot twist:", "Spoiler:", "You already know this, but", "But that's another post", "X is a feature, not a bug", "Dressed up as", "The rest of this essay explains...", "Let me walk you through...", "In this section, we'll...", "As we'll see...", "I want to explore...", "More on that later"

The text narrates its own structure instead of moving (pattern 19 is the chatbot version). Cut it and say the thing.

### 35. Adverbs and intensifiers
Default zero. Keep one only when it carries meaning no other word does ("the merge runs asynchronously" stays, "this is genuinely hard" does not).

**Ban list, no budget:** really, just, literally, genuinely, honestly, simply, actually, deeply, truly, fundamentally, inherently, inevitably, interestingly, importantly, crucially, incredibly, remarkably, notably

**Intensifiers on a noun:** "exactly these issues", "the very thing", "precisely this problem". Drop them; keep "exactly" only for a precise quantity ("exactly 8,192 rows").

**Filler openers:** "At its core", "In today's [X]", "It's worth noting", "At the end of the day", "When it comes to", "In a world where", "The reality is"

**Telling instead of showing:** "This is genuinely hard", "This is what leadership actually looks like". Replace the claim with what makes it true.

> Before: This is genuinely hard. The migration was really complex and honestly took much longer than we simply expected.
>
> After: The migration took eleven weeks. We had budgeted four.

### 36. Lazy extremes
**Words to watch:** every, always, never, everyone, everybody, nobody, all, none, any

An absolute claims authority one counterexample disproves, and often means "I did not check". Give the real scope: "Every team struggles with this" becomes "three of the four teams I have onboarded hit this in week one."

### 37. Vague declaratives
**Words to watch:** "The reasons are structural", "The implications are significant", "This is the deepest problem", "The stakes are high", "The consequences are real", "It runs deeper than that"

Pattern 1 at sentence scale: a claim of significance that names nothing. Cut it, or replace it with the thing.

> Before: The implications for the data team are significant.
>
> After: The data team loses its Monday to re-running failed backfills.
