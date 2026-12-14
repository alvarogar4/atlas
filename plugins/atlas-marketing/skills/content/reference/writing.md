# Writing rules

The rules for every draft and every edit on every channel, in the pipeline or outside it. The channel's file in `channels/` adds its own rules, and the project's brand voice wins over both.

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

One primary CTA per piece. Product content takes action CTAs ("Get", "Start", "Download"); personal brand content often ends better on a closing thought. Forced engagement questions ("Agree?") can read as performative, and some brands use no hashtags: the brand voice sets the style.

## Ideas first

Opinion, lessons-learned and founder-journey pieces are built on ideas, not a list of anecdotes:

- State the 2 or 3 ideas the reader should take away plainly, each followed by its example as one short line of proof.
- Never describe an identifiable person without their consent: a name, or a role plus a date, an event or a company that points to one person ("the investor I met at last week's meetup"). Describe it as a pattern instead ("people offered intros before asking for anything").
- Don't put feelings, motives or opinions in the author's mouth that the author hasn't stated. Ask.

## Technical depth

A technical piece is easy for an ordinary software engineer and still passes an expert's reading. Use the correct terms (embedding, recall, quantization) and make each clear from its sentence, never an analogy an expert would mock. Readability comes from short sentences, one idea per paragraph and concrete numbers. Lead with a result any engineer understands, then explain why.

## Trademarks

Any third-party product name may be a trademark. Follow its owner's usage guidelines (which symbol, how often, where), and the project's `context.md` where it has rules.

## Humanization

Load the `atlas-writing:humanizer` skill before you write or show any text, a full draft or a one-line edit. If it is not available, stop and tell the user to install `atlas-writing`: text written without it is not ready to show.

- Before the first word, read all four of its reference files (`reference/phrases.md`, `reference/structures.md`, `reference/style.md`, `reference/examples.md`), plus its locale file for Spanish or German content (`reference/locales/es-ES.md`, `reference/locales/de-DE.md`).
- Apply the 43 patterns while you write.
- Get its **Lint for a caller** report on the saved text before you show it. Never show AI-patterned text and ask the user to humanize it separately.

## Visual assets

Images, diagrams and videos belong to `atlas-media`. If its skills are available, load the one that fits: `atlas-media:images` (AI image prompts, cropping, optimizing), `atlas-media:diagrams` (schemas, flowcharts), `atlas-media:video` (animations, films). Without them, write an image brief instead, `{CONTENT_FOLDER}/resources/{NN}-{name}-brief.md`: purpose, size from the channel's image requirements, what it shows, colors and style from `visual-identity.md`, alt text. Say once that `atlas-media@atlas-marketplace` produces the asset.

An image that already lives in another content folder or project is linked from there, never copied: copies drift. `resources/` holds only assets that exist nowhere else.
