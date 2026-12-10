# Writing rules

The rules for every draft and every edit on every channel: a full draft from `workflows/write.md`, a rewritten paragraph, or any change the user asks for, in the pipeline or outside it. The channel's file in `channels/` adds its own rules, and the project's brand voice wins over both.

## Hooks

| Technique | What it does | Example |
| --- | --- | --- |
| Contrarian | Challenges conventional wisdom | "Everything you know about X is wrong." |
| Question | Opens a curiosity gap | "Why do 90% of startups fail?" |
| Story | Opens on a personal moment | "Last Tuesday, I almost quit." |
| Stat or number | Leads with data | "67% of blog posts get zero shares." |
| Bold claim | Makes a strong assertion | "Cold email is dead." |
| Direct address | Speaks to the reader | "If you're struggling with X..." |
| Achievement | Shares a result | "I went from $0 to $1M ARR." |
| Confession | Admits a failure | "I got fired from my dream job." |
| Numbered promise | Says what the reader gets | "10 lessons from building a $10M company:" |
| Analogy | Frames the topic as something known | "Writing without structure is like driving without GPS." |
| Newsjack | Hangs the piece on current news | "After Google's latest update..." |
| Paint a picture | Shows the outcome | "Imagine waking up to 10,000 new subscribers..." |

## CTAs

- One primary CTA per piece: more dilute the action.
- Product content takes action CTAs ("Get", "Start", "Download"). Personal brand content often ends better on a strong closing thought or a light follow prompt.
- Forced engagement questions ("Agree?", "What's your take?") can read as performative, and some brands avoid hashtags entirely. Read `brand-voice.md` before writing any CTA: the project sets its own style.

## Ideas first

Opinion, lessons-learned and founder-journey pieces are built on ideas, not on a list of anecdotes:

- State the 2 or 3 ideas the reader should take away plainly. A string of examples with no stated idea reads as a list and leaves the reader with nothing.
- Each example comes after its idea, as light proof: one short line or sentence.
- Never describe an identifiable person without their consent. That covers names, and also a role plus a date, an event or a company that points to one person ("the investor I met at last week's meetup"). Describe what happened as a pattern instead ("people offered intros before asking for anything").
- Don't put feelings, motives or opinions in the author's mouth that the author hasn't stated. Ask.

## Technical depth

A technical piece is easy to follow for an ordinary software engineer and still passes an expert's reading:

- Use the correct terms (embedding, approximate nearest neighbor, recall, quantization, sort key) and make each one clear from its sentence. Never swap a term for an analogy an expert would mock ("a list of numbers" for an embedding).
- Readability comes from short sentences, one idea per paragraph and concrete numbers (rows, milliseconds, GB, recall), not from a smaller vocabulary.
- Lead with a result any engineer understands ("the index returned 0 of the 50 matching rows"), then explain why.

## Trademarks

Any third-party product name may be a trademark. For each one, check the brand's official website for its usage guidelines (which symbol, ® or ™, how often, where) and follow them. The project's `context.md` may have rules for known products: check it too, but not as the only source.

## Humanization

Load the `atlas-writing:humanizer` skill before you write or show any text: a full draft, a rewritten paragraph or section, or any edit the user asks for. If it is not available, stop and tell the user to install `atlas-writing`: content written without it is not ready to show.

- Read all four of its reference files (`reference/phrases.md`, `reference/structures.md`, `reference/style.md`, `reference/examples.md`) before the first word, and its locale file for content in Spanish or German (`reference/locales/es-ES.md`, `reference/locales/de-DE.md`) when it has one. Read them all: you cannot know you need a pattern you have not read.
- Apply the 43 patterns, variant forms included, while you write: a sentence that would trigger one is rewritten before you move on.
- Get the humanizer's **Lint for a caller** report on the saved text before you show it. Never show the user AI-patterned text and ask them to humanize it separately.

## Visual assets

Images, diagrams and videos belong to `atlas-media`. If its skills are in your skills list, load the one that fits before any visual work: `atlas-media:images` (AI image prompts, cropping, optimizing), `atlas-media:diagrams` (schemas, flowcharts), `atlas-media:video` (animations, films), and don't improvise with ad hoc scripts. Without them, don't make the asset: write an image brief, `{CONTENT_FOLDER}/resources/{NN}-{name}-brief.md`, with the purpose, the size from the channel's image requirements, what it must show, the colors and style from `visual-identity.md`, and the alt text. Say once that `atlas-media@atlas-marketplace` produces the asset.

## Link images, don't copy them

An image that already lives in another content folder or project (a social companion to a blog post, a post in another project of the same brain) is linked from where it is, never copied into this folder's `resources/`: copies drift from the original and bloat the repository. `resources/` holds only assets that exist nowhere else, such as a restyled version of an image.
