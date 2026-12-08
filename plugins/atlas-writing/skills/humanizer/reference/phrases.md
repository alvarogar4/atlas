# Phrases

Word and phrase patterns. `tools/lint.sh` catches about half of them; the rest need you to read for intent. Scan every paragraph for each pattern, and for its variant forms, not only the examples listed.

### 1. Undue emphasis on significance, legacy, and broader trends
**Words to watch:** stands/serves as, is a testament/reminder, a vital/significant/crucial/pivotal/key role/moment, underscores/highlights its importance/significance, reflects broader, symbolizing its ongoing/enduring/lasting, contributing to the, setting the stage for, marking/shaping the, represents/marks a shift, key turning point, landmark, evolving landscape, focal point, indelible mark, deeply rooted

LLM writing puffs up importance by saying how an arbitrary detail represents or contributes to a broader topic. Remove the claim and state the fact.

> Before: The Statistical Institute of Catalonia was officially established in 1989, marking a pivotal moment in the evolution of regional statistics in Spain.
>
> After: The Statistical Institute of Catalonia was established in 1989 to collect and publish regional statistics independently from Spain's national statistics office.

### 2. Undue emphasis on notability and media coverage
**Words to watch:** independent coverage, local/regional/national media outlets, written by a leading expert, active social media presence

Claims of notability, often a list of sources with no context. Say what one source said, or cut the list.

> Before: Her views have been cited in The New York Times, BBC, Financial Times, and The Hindu. She maintains an active social media presence with over 500,000 followers.
>
> After: In a 2024 New York Times interview, she argued that AI regulation should focus on outcomes rather than methods.

### 4. Promotional and advertisement-like language
**Words to watch:** boasts a, vibrant, rich (figurative), profound, enhancing its, showcasing, exemplifies, commitment to, natural beauty, nestled, in the heart of, groundbreaking (figurative), renowned, breathtaking, must-visit, stunning

LLMs struggle to keep a neutral tone, most of all on "cultural heritage" topics. Remove the promotional words and say what the thing is.

> Before: Nestled within the breathtaking region of Gonder in Ethiopia, Alamata Raya Kobo stands as a vibrant town with a rich cultural heritage and stunning natural beauty.
>
> After: Alamata Raya Kobo is a town in the Gonder region of Ethiopia, known for its weekly market and 18th-century church.

### 5. Vague attributions and weasel words
**Words to watch:** Industry reports, Industry observers, Observers have cited, Experts argue, Some critics argue, several sources/publications (when few cited)

Opinions attributed to vague authorities. Name the source or cut the claim.

> Before: Experts believe the Haolai River plays a crucial role in the regional ecosystem.
>
> After: The Haolai River supports several endemic fish species, according to a 2019 survey by the Chinese Academy of Sciences.

### 7. Overused "AI vocabulary" words
**Ban list, high-frequency AI words:** Additionally, align with, crucial, delve, emphasizing, enduring, enhance, fostering, garner, highlight (verb), interplay, intricate/intricacies, key (adjective), landscape (abstract noun), pivotal, showcase, tapestry (abstract noun), testament, underscore (verb), valuable, vibrant

**Pseudo-insight openers:** "the real unlock is", "the part nobody mentions is", "the bigger concern is", "here's the thing nobody talks about", "what most people miss is", "the real question is". Fine when actual insight or specific knowledge follows. Slop when they frame an obvious or generic statement as hidden wisdom.

These words appear far more often in text written after 2023, and they often come together. Replace each with the plain word.

> Before: Additionally, a distinctive feature of Somali cuisine is the incorporation of camel meat. An enduring testament to Italian colonial influence is the widespread adoption of pasta in the local culinary landscape, showcasing how these dishes have integrated into the traditional diet.
>
> After: Somali cuisine also includes camel meat, which is considered a delicacy. Pasta dishes, introduced during Italian colonization, remain common, especially in the south.

### 19. Collaborative communication artifacts
**Words to watch:** I hope this helps, Of course!, Certainly!, You're absolutely right!, Would you like..., let me know, here is a...

Chatbot correspondence pasted as content. Remove it.

**In outreach and follow-ups** the same reflex is the silence tie-back: "Never got your side, so I'll go first", "Haven't heard back, so I'll start". The message opens on the other person's silence. Start at the content.

> Before: Here is an overview of the French Revolution. I hope this helps! Let me know if you'd like me to expand on any section.
>
> After: The French Revolution began in 1789 when financial crisis and food shortages led to widespread unrest.

### 20. Knowledge-cutoff disclaimers
**Words to watch:** as of [date], Up to my last training update, While specific details are limited/scarce..., based on available information...

AI disclaimers about incomplete information, left in the text. Remove them and state what a source says.

> Before: While specific details about the company's founding are not extensively documented in readily available sources, it appears to have been established sometime in the 1990s.
>
> After: The company was founded in 1994, according to its registration documents.

### 21. Sycophantic/Servile tone
Overly positive, people-pleasing language. Remove it.

> Before: Great question! You're absolutely right that this is a complex topic. That's an excellent point about the economic factors.
>
> After: The economic factors you mentioned are relevant here.

### 22. Filler phrases
- "In order to achieve this goal" → "To achieve this"
- "Due to the fact that it was raining" → "Because it was raining"
- "At this point in time" → "Now"
- "In the event that you need help" → "If you need help"
- "The system has the ability to process" → "The system can process"
- "It is important to note that the data shows" → "The data shows"

### 23. Excessive hedging
Over-qualified statements. One hedge at most, where the doubt is real.

> Before: It could potentially possibly be argued that the policy might have some effect on outcomes.
>
> After: The policy may affect outcomes.

### 24. Generic positive conclusions
Vague upbeat endings: "the future looks bright", "exciting times lie ahead", "a step in the right direction". End on a fact.

> Before: The future looks bright for the company. Exciting times lie ahead as they continue their journey toward excellence.
>
> After: The company plans to open two more locations next year.

### 30. Business jargon
Consultant vocabulary that replaces a plain verb with a longer one. It signals effort and adds no meaning. Banned in the figurative sense: use the plain word.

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

**Dead metaphors for a decision or a boundary.** The same failure, shorter: a stock image stands in for the plain verb or the concrete thing. They read as slop in technical and 1:1 writing, where the reader expects the mechanism.

| Avoid | Use instead |
| --- | --- |
| Land on / where did you land (a choice) | Chose, picked, went with |
| Landed in / landing in (data placement) | Stored in, written to |
| Draw the line / where you draw the line | Name the boundary: freshness, merge delay, which store |
| Something to sit on (a foundation) | Name what it needs: real data to act on, a shared store |
| Caught my eye | Name what you saw |

> Before: As we navigate this landscape, let's unpack the tradeoffs and lean into what the data tells us.
>
> After: The tradeoffs are worth examining. Two of them decide the architecture.

### 31. Throat-clearing openers
**Words to watch:** "Here's the thing:", "The thing is,", "Here's what/why/how [X]", "The uncomfortable truth is", "It turns out", "The real [X] is", "Let me be clear", "The truth is,", "I'll say it again:", "I'm going to be honest", "Can we talk about", "Here's what I find interesting", "Here's the problem though", "What most people miss is", "The real question is", "The interesting part is", "The honest answer is", "In the end"

Any "here's what/this/that" construction announces a point before making it. The announcement carries no information and promises an insight the next sentence often fails to deliver.

**Test:** delete the opener. If the sentence still works, and it almost always does, the opener was throat-clearing.

> Before: Here's the thing about columnar storage: it turns out that the real win isn't compression. What most people miss is that column pruning does the heavy lifting.
>
> After: Column pruning does more for query speed than compression does. A query touching three columns of a 200-column table reads three columns.

### 32. Emphasis crutches
**Words to watch:** "Full stop.", "Period.", "Let that sink in.", "This matters because", "Make no mistake", "Here's why that matters", "I keep coming back to", "And I mean that"

These tell the reader to find the previous sentence important. A sentence that needs the instruction is not important enough to keep.

> Before: Queries dropped from 40 seconds to 200 milliseconds. Let that sink in. This matters because your users notice every one of those seconds.
>
> After: Queries dropped from 40 seconds to 200 milliseconds, which is the difference between a user waiting and a user not noticing.

### 33. Meta-commentary and self-referential asides
**Words to watch:** "Hint:", "Plot twist:", "Spoiler:", "You already know this, but", "But that's another post", "X is a feature, not a bug", "Dressed up as", "The rest of this essay explains...", "Let me walk you through...", "In this section, we'll...", "As we'll see...", "I want to explore...", "More on that later"

The piece narrates its own structure instead of moving. Pattern 19 is chatbot correspondence left in the text; this one is the essay talking about itself.

> Before: In this section, we'll walk through the merge process. Plot twist: it's not deterministic. More on that later.
>
> After: Merges run on a heuristic schedule. Part sizes and current load decide when, which means the same insert can settle in two seconds or in two hours.

### 35. Adverbs and intensifiers
**Rule:** default zero adverbs. Keep one only when it carries meaning no other word does ("the merge runs asynchronously" survives, "this is genuinely hard" does not).

**Ban list, no budget:** really, just, literally, genuinely, honestly, simply, actually, deeply, truly, fundamentally, inherently, inevitably, interestingly, importantly, crucially, incredibly, remarkably, notably

**Intensifiers on a noun count too:** "exactly these issues", "the very thing", "precisely this problem". Drop the intensifier. Keep "exactly" only for a precise quantity ("exactly 8,192 rows").

**Also cut these filler openers:** "At its core", "In today's [X]", "It's worth noting", "At the end of the day", "When it comes to", "In a world where", "The reality is"

Adverbs add emphasis instead of information. The confessional ones (genuinely, honestly, truly) are the worst, because they read as manufactured sincerity.

**Telling instead of showing** is the same failure: "This is genuinely hard", "This is what leadership actually looks like", "That actually matters". Replace the claim with the thing that makes it true.

> Before: This is genuinely hard. The migration was really complex and honestly took much longer than we simply expected.
>
> After: The migration took eleven weeks. We had budgeted four, and the gap was almost entirely schema rewrites nobody scoped.

### 36. Lazy extremes
**Words to watch:** every, always, never, everyone, everybody, nobody, all, none, any

Absolutes claim authority the writer has not earned, and one counterexample disproves them. They are also a hedge in disguise: "everyone knows" means "I did not check."

**Fix:** give the specific scope. "Every team struggles with this" becomes "three of the four teams I have onboarded hit this in week one."

> Before: Everyone struggles with this. Nobody gets partitioning right the first time and it always causes problems.
>
> After: Most teams I have onboarded get partitioning wrong on the first table. The usual failure is one partition per day on a table with three years of history.

### 37. Vague declaratives
**Words to watch:** "The reasons are structural", "The implications are significant", "This is the deepest problem", "The stakes are high", "The consequences are real", "It runs deeper than that"

The sentence announces that something is important, deep or structural without naming it: pattern 1 at sentence scale.

**Test:** a sentence that claims significance without naming the specific thing gets cut, or replaced with that thing.

> Before: The implications for the data team are significant. The reasons are structural and the stakes are high.
>
> After: The data team loses its Monday to re-running failed backfills. Two engineers, every week, on work that produces nothing new.
