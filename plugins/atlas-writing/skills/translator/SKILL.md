---
name: translator
description: Translates text into any language so it reads as written by a native speaker, with 22 patterns against literal translation, false friends, calques, omissions and broken formats, plus locale files for Spanish and German. Use for translating any text between languages (English and Spanish from Spain by default) and for reviewing a translation.
---

# Translator: Native-quality translation patterns

This skill translates the idea the way a native speaker would put it, then reviews the draft against 22 patterns and the target's locale files.

**Brain level: none.** Do not load `second-brain` for it. A file you are given is just a file, and an output path the user gives wins.

## Defaults

- **Pair:** English and Spanish (Spain). With no target in the request, English goes into es-ES and Spanish into English. Detect the direction from the input; ask if it is ambiguous.
- **Target locale:** as the request names it, even without a file for it: es-MX stays es-MX. "Spanish" alone means es-ES and "German" alone de-DE: say so in one line. Ask only when the region changes the result and nothing in the request settles it.
- **Register and address:** match the source's relationship with its reader. The locale file sets the default form (for Spanish, informal tú). Without one, follow that relationship, the target's conventions for that kind of text and the user's preference, and state the form you chose.
- **Glossary:** a glossary the user gives wins over your choices. Fit it to the grammar: inflect, add articles, adjust case and agreement.

## Load this first

Read `reference/patterns.md` whole before you translate or review a word.

Then the target's locale files in `reference/locales/`: the language file `<lang>.md`, then the region file `<lang>-<REGION>.md` when there is one (es-ES: `es.md`, then `es-ES.md`). Read sections 1, 2, 5, 6 and 7 whole; in sections 3 and 4, read "Any source language" and the part for your source language. Locale files exist for `es.md`, `es-ES.md`, `de.md` and `de-DE.md`.

- **The region has no file** (es-MX, de-CH): read the language file and keep the requested locale. Verify each regional convention you use (separators, currency, address form) and name in the note the ones you could not.
- **The language has no file:** use the patterns as detection heuristics, work out its false friends, prepositions, idioms, punctuation and formats yourself, state the assumed locale and register in one line ("Assumed: fr-FR, vous"), and name in the note the conventions you assumed.
- **The source language has a file** (Spanish into English): also read its sections 3 and 4. False friends work both ways (`actualmente` is not "actually").
- Do not write a locale file during a translation. A new one starts from `reference/locales/TEMPLATE.md` and is its own change.

`"${CLAUDE_SKILL_DIR}/tools/check.sh" --self-check` checks that the patterns, the checklist and the locale files agree. If the command still starts with a `${...}` placeholder, put the folder this SKILL.md was loaded from in its place.

## Translating web pages for search

For a blog post, landing page or doc page in a new language, also read `reference/web-pages.md` before you translate: keywords, length limits, slugs, links and publishing.

## Workflow

1. **Analyze.** Read the whole source first. Note the register, the voice, the audience, the purpose, the key terms (the user's glossary first) and the target locale.
2. **Translate** in paragraphs, not lines: the idea, with the locale file's conventions and the glossary. Leave the checklist for the review.
3. **Review.** Take the checklist pattern by pattern: read its definition, then scan the whole translation for it and its variants, with the source beside it. A read-through misses calques, stiff vocabulary, register drift and omissions. Run it in a fresh subagent when you can start one: a fresh context judges the draft more critically. Hand the subagent the source and the translation word for word (or the absolute paths of both), the target locale, the register, the glossary and the absolute paths of the pattern file and the locale files (for a web page, also `reference/web-pages.md` and the slug map), and ask for findings only: pattern number, severity, location and fix. For anything that will be published, the review is always a separate pass that reads the source and the translation side by side.
4. **Polish.** Apply the findings by severity, then read the translation aloud: it should sound like something a native speaker would write. Check the final text once: terminology consistent, punctuation and formats per the locale file, and every span you changed still matches the source in meaning, omissions and additions (a deleted clause included), numbers, formats, link targets (against the slug map on a web page) and placeholder bindings.

To review someone else's translation, skip step 2: return the corrected text and every finding (pattern, severity, location, fix), with the Minor ones you left unedited marked as such.

### Severity

| Severity | Meaning | What to do |
| --- | --- | --- |
| Critical | Changes the meaning in a way that can mislead or cause harm, or breaks the page or the software | Always fix |
| Major | Changes or blurs the meaning, or a native reader sees it as an error (a grammar error always is) | Always fix |
| Minor | Noticeable but changes neither meaning nor usability: style and fluency | Fix in your own draft; in a review of someone else's translation, list it in the findings and leave the text unless asked |

Raise a pattern's default severity when the instance does more damage: a "minor" connector that reverses a contrast is major.

## Zero-tolerance checklist

The review works through this table; the dimensions follow the MQM error typology. Patterns 5, 6, 8, 10, 11, 13 and 15 depend on the target's grammar (locale sections 3 and 4), 18 and 21 on its conventions (section 2), and 16 on its tech and business culture (section 6). The others work the same for every pair.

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

## Voice

Keep the author's voice: a casual, opinionated post stays casual and opinionated, a dry doc stays dry. Render an expression or a joke with the one a native speaker uses for the same feeling, not word for word. Short sentences stay short. Keep asides, tangents and unfinished thoughts: the translation is no "more correct" than the source. First person stays first person ("I think" never becomes "it could be argued").

## Fidelity and locale

These hold for every translation.

- **One locale throughout.** Keep the variant's spelling, numbers, currency and dates: €13.66 and 20 October 2026 in en-GB, 13,66 € and 20 de octubre de 2026 in es-ES.
- **Facts do not move.** Same numbers, dates, sources and caveats. A fact that is out of date gets fixed in the original first.
- **Quotes.** A quote the source had translated from the target language goes back to its original wording: open the cited page and copy it. A quote from a source-language source is translated faithfully and stays attributed.
- **Local names.** Institutions, laws and taxes keep their names, glossed on first mention: "Spain's data protection agency (AEPD)". UI that exists only in the source language keeps its label, with the meaning in brackets on first mention: «Enviar ahora» (Send now).

## Output

The translated text, then a short note on the hard choices (terms, adapted references, terms kept in the source language) and the locale and register you assumed. A review adds the findings list.
