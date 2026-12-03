# Writing rules

Read this before you write or edit any content: a full draft from `workflows/write.md`, a rewrite of a paragraph or a section in an existing draft, or any edit the user asks for, in the pipeline or outside it. They apply across all channels. The channel's own file in `channels/` adds its rules on top, and the project's brand voice wins over both.

## Hook techniques

| Technique      | Description                   | Example                                 |
| -------------- | ----------------------------- | --------------------------------------- |
| Contrarian     | Challenge conventional wisdom | "Everything you know about X is wrong." |
| Question       | Create curiosity gap          | "Why do 90% of startups fail?"          |
| Story          | Personal narrative opener     | "Last Tuesday, I almost quit."          |
| Stat/Number    | Lead with data                | "67% of blog posts get zero shares."    |
| Bold claim     | Make a strong assertion       | "Cold email is dead."                   |
| Direct address | Speak to the reader           | "If you're struggling with X..."        |
| Achievement    | Share a result                | "I went from $0 to $1M ARR."            |

## CTA best practices

- **One primary CTA per piece**: Multiple CTAs dilute action
- **Match the context**: Product content benefits from action CTAs ("Get", "Start", "Download"). Personal brand content often works best with a strong closing thought or a subtle follow prompt
- **Authenticity over formula**: Forced engagement questions ("Agree?", "What's your take?") can feel performative depending on voice. Check brand voice for guidance
- **Hashtags depend on channel and brand**: Some brands use them strategically, others avoid them entirely. Always defer to the project's brand voice
- **Read brand-voice.md** before writing any CTA: the project defines its own communication style

## Formatting rules

- Short paragraphs to increase readability
- Line breaks: Create visual breathing room
- One idea per section: Don't bundle multiple concepts
- Scannable structure: Subheadings, bullets, numbered lists
- Read aloud test: If it sounds unnatural, rewrite it

## Ideas first

Opinion, lessons-learned and founder-journey pieces are built on ideas, not on a list of anecdotes:

- Outline the 2-3 ideas the reader should take away before writing anything else, and state each one plainly.
- Examples come after the idea, as light proof: one short line or sentence each. A string of examples with no stated idea reads as a list and leaves the reader with nothing.
- Never describe an identifiable person without their consent. That covers names, and also a role plus a date, an event or a company that points to one person ("the investor I met at last week's meetup"). Describe what happened as a pattern ("people offered intros before asking for anything") instead.
- Don't put feelings, motives or opinions in the author's mouth that the author hasn't stated. Ask.

## Technical depth

Technical pieces should be easy to follow for an ordinary software engineer and still pass an expert's reading:

- Use the correct terms (embedding, approximate nearest neighbor, recall, quantization, sort key) and make each one clear from the sentence it appears in. Never swap a term for a simplified analogy that an expert would mock ("a list of numbers" for an embedding, "a graph that hops around" for an index).
- Readability comes from short sentences, one idea per paragraph and concrete numbers (rows, milliseconds, GB, recall), not from a smaller vocabulary.
- Lead with a result any engineer understands ("the index returned 0 of the 50 matching rows"), then explain why.

## Trademark and attribution

When referencing third-party products, technologies, or brands in any content:

- Every third-party product name is potentially trademarked. Check the product's official website for their trademark usage guidelines (frequency, symbol type, placement)
- Follow each brand's specific guidelines for how and when to use ® or ™ symbols
- The project's `context.md` may have specific rules for known products; check there too, but don't rely on it as the only source

## Pre-write quality checks

- [ ] Hook grabs attention in the first line
- [ ] Single primary CTA is clear
- [ ] Tone matches the channel and brand voice
- [ ] No filler or padding content
- [ ] Reads naturally (read aloud test passed)
- [ ] Frontmatter is complete with all required fields
- [ ] Third-party product names use correct trademark and symbols (if you are not sure, check the product's official website)

## Humanization (required)

Whenever you write or edit marketing content, load the `atlas-writing:humanizer` skill before writing or presenting any text to the user. This includes full drafts, rewrites of paragraphs or sections in existing drafts, and any content edit the user requests.

Read all four of its reference files (`reference/phrases.md`, `reference/structures.md`, `reference/style.md`, `reference/examples.md`) before the first word. For content in Spanish or German, also read its locale file (`reference/locales/es-ES.md` or `reference/locales/de-DE.md`) when the humanizer has one. Do not load them selectively: you cannot know you need a pattern you have not read. Apply the 43 patterns as generation-time constraints, not post-processing, including their variant forms: if a sentence would trigger a pattern, rewrite it before moving on. Ask the humanizer for its **Lint for a caller** report on the saved text before showing it. Never show the user AI-patterned text and ask them to humanize it separately. The humanizer pass is automatic and non-negotiable. If the humanizer skill is not available, stop and tell the user to install `atlas-writing`: content written without it is not ready to show.

## Visual assets

Images, diagrams and videos belong to `atlas-media`. If its skills are in your skills list, load the one that fits before any visual work: `atlas-media:images` (AI image prompts, cropping, optimizing), `atlas-media:diagrams` (schemas, flowcharts), `atlas-media:video` (animations, films). Do not improvise with ad-hoc scripts. If they are not available, do not make the asset: write an image brief instead, `{CONTENT_FOLDER}/resources/{NN}-{name}-brief.md`, with the purpose, the size from the channel's image requirements, what it must show, the colors and style from `visual-identity.md`, and the alt text. Say once that `atlas-media@atlas-marketplace` produces the asset.

## Link images, don't copy them

When a piece reuses an image that already lives in another content folder (a social companion to a blog post, a post in another project of the same brain), link to the existing file instead of copying it into this folder's `resources/`. Copies drift from the original and bloat the repo. Only create `resources/` files for assets that exist nowhere else, such as a restyled version of an image.
