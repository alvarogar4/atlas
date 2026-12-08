---
name: translator
description: Translates text into any language so it reads as written by a native speaker, with 22 quality patterns and locale files for Spanish and German. Use for translating any text between languages (English and Spanish from Spain by default) and for reviewing a translation.
---

# Translator: Native-quality translation patterns

Translate the idea the way a native speaker would put it, then review the draft against 22 quality patterns and the target language's locale files.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. A file you are given is just a file, and an output path the user gives wins.

## Defaults

- **Pair.** English and Spanish (Spain). With no target in the request, English input goes into es-ES and Spanish input into English. Detect the direction from the input, and ask if it is ambiguous.
- **Target locale.** From the request, kept as asked even without a file for it: es-MX stays es-MX. "Spanish" alone means es-ES and "German" alone means de-DE for now: say so in one line. Ask only when the region changes the result and nothing in the request settles it.
- **Register and address.** Match the source's relationship with its reader. The locale file sets the default address form (for Spanish, informal tú). Without a locale file, follow that relationship, the target language's conventions for that kind of text and the user's preference, and state the form you chose.
- **Glossary.** A glossary the user gives always wins over your own choices. Apply it flexibly to the grammar: inflect, add articles, adjust case and agreement.

## Load this first

Read `reference/patterns.md` whole before you translate or review a word: you cannot know you need a pattern you have not read.

Then the locale files of the target, in `reference/locales/`: the language file `<lang>.md`, then the region file `<lang>-<REGION>.md` when there is one (for es-ES, `es.md` and then `es-ES.md`). The region file lists only what differs. Read sections 1, 2, 5, 6 and 7 whole; in sections 3 and 4, read "Any source language" and the "From <language>" part for your source language. Locale files exist for `es.md`, `es-ES.md`, `de.md` and `de-DE.md`.

- **The region has no file** (es-MX, de-CH): read the language file and keep the requested locale. Its formats and register are a starting point: verify each regional convention you use (decimal and thousands separators, currency, address form) and say in the note which ones you could not verify.
- **The language has no file:** use the patterns alone, as detection heuristics, and state the assumed locale and register in one line ("Assumed: fr-FR, vous"). Work out the language-specific cases yourself (false friends, prepositions, idioms, punctuation, formats) and say in the note which conventions you assumed.
- **The source language has a file** (Spanish into English): also read its sections 3 and 4. The false friends and calques work in both directions (`actualmente` is not "actually").
- Do not write a locale file on the fly during a translation. A new one starts from the `TEMPLATE.md` in that folder and is its own change.

`"${CLAUDE_SKILL_DIR}/tools/check.sh" --self-check` checks that the patterns, the checklist and the locale files agree. If the command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place.

## Translating web pages for search

For a blog post, landing page or doc page in a new language, also read `reference/web-pages.md` before you translate: keywords, length limits, slugs, links and publishing.

## Workflow

1. **Analyze.** Read the whole source before you start. Note the register, the voice, the audience and the source's relationship with it, the purpose, the key terms (the user's glossary first) and the target locale.
2. **Translate** in paragraphs, not line by line: the idea, the way a native speaker would put it, with the locale file's conventions and the glossary. Leave the checklist for the review.
3. **Review.** Go through the checklist pattern by pattern: read its definition, then scan the whole translation for that pattern and its variant forms, with the source beside it. A read-through for what jumps out catches missing punctuation and obvious false friends, and misses calques, stiff vocabulary, borrowed structure, register drift and omissions. For a long text or anything that will be published, run the review as a separate pass, in a fresh subagent when you can start one: a fresh context judges a draft more critically than the one that wrote it, and catches what the translator normalized without noticing. Hand it the source and the translation word for word, or the absolute paths of both files, with the target locale, the register, the glossary and the absolute paths of the pattern file and the locale files (for a web page, also the absolute path of `reference/web-pages.md` and the slug map), and ask for findings only: pattern number, severity, location and fix.
4. **Polish.** Apply the findings by severity, until the translation reads aloud as something a native speaker would write. Your edits come after the review, so check the final text once: terminology is still consistent across the document, punctuation and formats follow the locale file, and every span you changed still matches the source in meaning, omissions and additions, numbers and formats, link targets (against the slug map on a web page) and placeholder bindings.

When the request is only to review someone else's translation, skip step 2: return the corrected text and the full findings list (pattern, severity, location, fix), with the Minor items you left unedited marked as such.

### Severity

| Severity | Meaning | What to do |
| --- | --- | --- |
| Critical | Changes the meaning in a way that can mislead or cause harm, or breaks the page or the software | Always fix |
| Major | Changes or blurs the meaning, or a native reader sees it as an error (a grammar error always is) | Always fix |
| Minor | Noticeable but changes neither meaning nor usability: style and fluency | Fix in your own draft; in a review of someone else's translation, list it in the findings and leave the text unless asked |

The checklist gives each pattern a default severity. Raise it when the instance does more damage than usual: a "minor" connector that reverses a contrast is major.

## Zero-tolerance checklist

The review works through this table. The definitions are in `reference/patterns.md`, and the dimensions follow the MQM error typology. Patterns 5, 6, 8, 10, 11, 13 and 15 depend on the target's grammar (the locale file's sections 3 and 4), patterns 18 and 21 are the target's conventions (section 2), and pattern 16 depends on its tech and business culture (section 6). The others work the same way for every pair.

| # | Pattern | Dimension | Severity |
| --- | --- | --- | --- |
| 19 | Omission or addition | Accuracy | Critical |
| 2 | False friends | Accuracy | Major |
| 12 | Missing idiomatic equivalents | Accuracy | Major |
| 20 | Untranslated text | Accuracy | Major |
| 3 | Calques (structural borrowing) | Linguistic conventions | Major |
| 8 | Verb form mapping | Linguistic conventions | Major |
| 11 | Articles and determiners | Linguistic conventions | Major |
| 15 | Preposition calques | Linguistic conventions | Major |
| 18 | Punctuation and formatting drift | Linguistic conventions | Major |
| 1 | Literal / word-for-word translation | Style | Major |
| 5 | Pronoun and subject use | Style | Major |
| 6 | Passive voice transfer | Style | Minor |
| 7 | Connector stiffness | Style | Minor |
| 9 | Stiff/dictionary vocabulary | Style | Minor |
| 10 | Word order mirroring | Style | Minor |
| 13 | Sentence structure mirroring | Style | Minor |
| 16 | Over-translation | Terminology | Minor |
| 17 | Inconsistent terminology | Terminology | Major |
| 21 | Locale formats | Locale conventions | Major |
| 4 | Register mismatch | Audience appropriateness | Major |
| 14 | Cultural reference opacity | Audience appropriateness | Major |
| 22 | Markup, placeholders and code | Design and markup | Critical |

## Voice preservation

The other half of the job is the author's voice: a casual, opinionated post stays casual and opinionated, and a dry technical doc stays dry. The voice got lost when a casual source reads like a textbook, the humor went flat, short punchy sentences turned wordy, natural first person turned awkward, or the words are "correct" and the personality is gone.

- **Match energy, not words.** Render an expression with the one a native speaker uses for the same feeling, never word for word.
- **Keep the rhythm.** Short sentences stay short. Long ones can adapt but keep their flow.
- **Preserve the mess.** Keep informal asides, tangents and incomplete thoughts. Do not make the translation "more correct" than the source.
- **First person stays first person.** "I think" stays a first-person verb, never an impersonal "it could be argued".

## Fidelity and locale

These hold for every translation, web page or not.

- **One locale, all the way through.** Pick the variant (en-GB or en-US, es-ES or es-MX) and keep its spelling, number, currency and date formats: €13.66 and 20 October 2026 in en-GB, 13,66 € and 20 de octubre de 2026 in es-ES.
- **Facts do not move.** Same numbers, dates, sources and caveats as the original. If a fact is out of date, fix the original first, then the translation.
- **Quotes.** A quote that the source text had translated from the target language goes back to its original wording: open the cited page and copy it. A quote from a source-language source is translated faithfully and stays attributed.
- **Local names.** Institutions, laws and taxes keep their names, with a short gloss on first mention: "Spain's data protection agency (AEPD)". Product UI that only exists in the source language keeps its label with the meaning in brackets on first mention: «Enviar ahora» (Send now).

## Output

1. The translated text.
2. A brief note on any difficult decisions (terminology choices, adapted cultural references, terms kept in the source language) and the locale and register you assumed.

For a review-only request, add the findings list.
