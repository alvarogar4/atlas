# Writing rules

Read this before you write or edit any content, in the pipeline or outside it: a full draft from `workflows/write.md`, a rewrite of a paragraph or a section, any edit the user asks for. The rules apply to every channel. The channel's file in `channels/` adds its own on top, and the project's brand voice wins over both.

## Hook techniques

The hook grabs attention in the first line:

- Contrarian, challenging conventional wisdom: "Everything you know about X is wrong."
- Question that opens a curiosity gap: "Why do 90% of startups fail?"
- Story, a personal opener: "Last Tuesday, I almost quit."
- Stat or number: "67% of blog posts get zero shares."
- Bold claim: "Cold email is dead."
- Direct address: "If you're struggling with X..."
- Achievement, sharing a result: "I went from $0 to $1M ARR."

## CTA best practices

- Read `brand-voice.md` before writing any CTA: the project defines its own communication style.
- One primary CTA per piece: several dilute the action.
- Match the context: product content benefits from action CTAs ("Get", "Start", "Download"). Personal brand content often works best with a strong closing thought or a subtle follow prompt.
- Authenticity over formula: forced engagement questions ("Agree?", "What's your take?") can feel performative, depending on the voice.
- Hashtags depend on channel and brand: defer to the project's brand voice.

## Formatting rules

- Short paragraphs, with line breaks for visual breathing room, and no filler or padding
- One idea per section: do not bundle several concepts
- Scannable structure: subheadings, bullets, numbered lists
- Read-aloud test: if it sounds unnatural, rewrite it
- Tone that matches the channel and the brand voice
- Frontmatter with every field the channel's guidelines and `reference/layout.md` name

## Ideas first

Opinion, lessons-learned and founder-journey pieces are built on ideas, not on a list of anecdotes:

- Settle the 2-3 ideas the reader should take away before you write, and state each one plainly.
- Examples come after the idea, as light proof: one short line or sentence each. A string of examples with no stated idea reads as a list and leaves the reader with nothing.
- Do not describe an identifiable person without their consent. That covers names, and also a role plus a date, an event or a company that points to one person ("the investor I met at last week's meetup"). Describe what happened as a pattern ("people offered intros before asking for anything") instead.
- Don't put feelings, motives or opinions in the author's mouth that the author hasn't stated. Ask.

## Technical depth

A technical piece is easy to follow for an ordinary software engineer and still passes an expert's reading:

- Use the correct terms (embedding, approximate nearest neighbor, recall, quantization, sort key) and make each one clear from the sentence it appears in. Do not swap a term for a simplified analogy that an expert would mock ("a list of numbers" for an embedding, "a graph that hops around" for an index).
- Readability comes from short sentences, one idea per paragraph and concrete numbers (rows, milliseconds, GB, recall), not from a smaller vocabulary.
- Lead with a result any engineer understands ("the index returned 0 of the 50 matching rows"), then explain why.

## Trademark and attribution

Every third-party product, technology or brand name is potentially trademarked. Check the product's official website for its trademark usage guidelines (frequency, symbol type, placement), and follow them for how and when to use ® or ™. The project's `context.md` may have rules for known products: check there too, but do not rely on it as the only source.

## Humanization

Whenever you write or edit marketing content, load the `atlas-writing:humanizer` skill before you write or show any text.

Read all four of its reference files (`reference/phrases.md`, `reference/structures.md`, `reference/style.md`, `reference/examples.md`) before the first word, and for content in Spanish or German its locale file (`reference/locales/es-ES.md` or `reference/locales/de-DE.md`) when the humanizer has one: all of them, because you cannot know you need a pattern you have not read. The 43 patterns and their variant forms apply while you write, not afterwards: a sentence that would trigger one is rewritten before you move on. Ask the humanizer for its **Lint for a caller** report on the saved text before showing it. The humanizer pass is part of writing: do not show the user AI-patterned text and ask them to humanize it separately. If the humanizer skill is not available, stop and tell the user to install `atlas-writing`: content written without it is not ready to show.

## Visual assets

Images, diagrams and videos belong to `atlas-media`. If its skills are in your skills list, load the one that fits before any visual work: `atlas-media:images` (AI image prompts, cropping, optimizing), `atlas-media:diagrams` (schemas, flowcharts), `atlas-media:video` (animations, films). Do not improvise with ad-hoc scripts. If they are not available, do not make the asset: write an image brief instead, `{CONTENT_FOLDER}/resources/{NN}-{name}-brief.md`, with the purpose, the size from the channel's image requirements, what it must show, the colors and style from `visual-identity.md`, and the alt text. Say once that `atlas-media@atlas-marketplace` produces the asset.

## Link images, don't copy them

When a piece reuses an image that already lives in another content folder (a social companion to a blog post, a post in another project of the same brain), link to the existing file instead of copying it into this folder's `resources/`: copies drift from the original and bloat the repo. Create `resources/` files only for assets that exist nowhere else, such as a restyled version of an image.
